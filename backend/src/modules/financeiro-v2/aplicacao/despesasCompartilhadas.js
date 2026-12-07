// DESPESAS COMPARTILHADAS ENTRE EMPRESAS DO GRUPO — aplicação (Financeiro 3.0, 06/12/2026). Espelho da migração 0039.
//
// Reaproveita o que já existe — NÃO é um motor novo de conciliação:
//   * a despesa de cada empresa é a CONTA A PAGAR da sua parte (registrarObrigacao de sempre; uma por empresa);
//   * a baixa da parte própria com a saída do extrato é a baixa de sempre (baixarSaidaNaTransacao, mesmas travas e evidências);
//   * reembolso posterior é a OPERAÇÃO ENTRE EMPRESAS de sempre (intercompany.js), só REFERENCIADA aqui;
//   * a Central de Conciliação (PR #313) só ganha um bloco de explicação para a linha que paga uma cobrança compartilhada.
// O que é novo: a REGRA (relação compartilhada versionada) e a COBRANÇA dividida (o identificador comum que liga as contas das
// partes, a saída integral e as antecipações). Nada aqui cria receita, despesa ou saída bancária.
//
// Isolamento: cada empresa só lê a SUA cópia (RLS). Escritas nas duas empresas usam a transação entre escopos (mesma pessoa com a
// ação nas duas; no PostgreSQL, a sessão da outra empresa é a autorização vinculada DESPESA_COMPARTILHADA, presa à chave).
import { CODIGO, falhar } from "../dominio/erros.js";
import { ALVO_LIQUIDACAO, EVENTO_HISTORICO, SITUACAO_LIQUIDACAO, SITUACAO_MOVIMENTACAO, SITUACAO_TITULO, TIPO } from "../dominio/catalogos.js";
import { ACAO, autorizar } from "../dominio/contexto.js";
import { somarLista, subtrair } from "../dominio/dinheiro.js";
import { primeiroDiaDe, somarDias, exigirData } from "../dominio/tempo.js";
import { exigirTexto, exigirUuid, semCamposDesconhecidos } from "../dominio/validacao.js";
import {
  MODALIDADE, ROTULO_DIVISAO, ROTULO_MODALIDADE, TIPO_DIVISAO, chaveDoEscopo, dividirPelaRegra, explicarSaidaCompartilhada, formatarBp,
  linhaCasaComRelacao, percentualObservadoBp, regraVigente, validarCobranca, validarRegra,
} from "../dominio/despesasCompartilhadas.js";
import { baseNaTransacao } from "./base.js";
import { operacoesEconomicas } from "./economico.js";
import { operacoesDeCaixa } from "./caixa.js";
import { baixarSaidaNaTransacao } from "./baixaPorExtrato.js";

export const PREFIXO_CHAVE = "despesa-compartilhada";
/**
 * Leitura das tabelas da 0039 FORA das telas próprias (bloco da Central e reserva da baixa) só com a opção `despesasCompartilhadas`
 * do núcleo (a integração liga pela chave FV2_DESPESAS_COMPARTILHADAS=1): em produção a 0039 ainda não existe, e uma consulta a
 * tabela inexistente abortaria a transação da Central. As telas próprias falham claro.
 */
export const despesasCompartilhadasLigadas = (b) => b?.despesasCompartilhadas === true;
const chaveDe = (chave, sufixo) => `${PREFIXO_CHAVE}:${chave}:${sufixo}`;
const mesmo = (a, b) => chaveDoEscopo(a) === chaveDoEscopo(b);
/** Saída que veio do extrato importado (mesma régua da Central de Conciliação). */
export const ehDoExtrato = (m) => m?.fonte?.sistema === "UNICRED";
const liquidacaoValida = (l) => l.situacao !== SITUACAO_LIQUIDACAO.ESTORNADA && (l.valorCentavos - (l.estornadoCentavos ?? 0)) > 0;

function exigirContextosDosParticipantes(ctxs, participantes) {
  if (!Array.isArray(ctxs) || ctxs.length !== participantes.length || participantes.some((p) => ctxs.filter((c) => mesmo(c, p)).length !== 1)) {
    falhar(CODIGO.ESCOPO_NAO_AUTORIZADO, "A despesa compartilhada se grava nas empresas participantes, e só nelas (nenhuma relação automática com outras empresas).");
  }
}

/** Situação da cobrança no escopo: conciliada quando a parte própria está quitada e, na pagadora, as outras partes cobertas e sem residual. */
function situacaoDaCobranca(cob, explicacao, minhaContaQuitada) {
  if (!explicacao) return minhaContaQuitada ? "CONCILIADA" : "REGISTRADA";
  const pend = explicacao.pendencias.filter((p) => p.codigo !== "REEMBOLSO_EM_ABERTO");
  if (minhaContaQuitada && pend.length === 0) return "CONCILIADA";
  return cob.conciliacoes?.length || cob.movimentacaoIntegralId ? "CONCILIADA_PARCIAL" : "REGISTRADA";
}

export function operacoesDeDespesasCompartilhadas(b) {
  /** As versões da regra (no escopo) e a versão vigente numa data. */
  async function versoesDaRelacao(tx, cx, relacaoId) {
    return (await tx.listar(cx, TIPO.RELACAO_COMPARTILHADA, { onde: { relacaoId } })).sort((x, y) => x.versaoRegra - y.versaoRegra);
  }

  /** Antecipações e reembolsos ligados à cobrança, lidos no escopo (para a explicação). */
  async function vinculosDaCobranca(tx, cx, cob) {
    const antecipacoes = (cob.conciliacoes ?? []).flatMap((c) => c.antecipacoes ?? []);
    const reembolsos = [];
    for (const vinculoId of cob.intercompanyVinculoIds ?? []) {
      const r = (await tx.listar(cx, TIPO.INTERCOMPANY, { onde: { vinculoId } }))[0];
      if (r && r.papel === "CREDORA") reembolsos.push({ vinculoId, devedora: { organizacaoId: r.contraparteOrganizacaoId, unidadeId: r.contraparteUnidadeId }, valorCentavos: r.valorCentavos, saldoCentavos: r.saldoCentavos, situacao: r.situacao });
    }
    return { antecipacoes, reembolsos };
  }

  /** Pagamentos válidos da conta da parte própria (com a saída de cada um). */
  async function pagamentosDaConta(tx, cx, obrigacaoId) {
    const liqs = (await tx.listar(cx, TIPO.LIQUIDACAO, { onde: { alvoId: obrigacaoId } })).filter((l) => l.alvoTipo === ALVO_LIQUIDACAO.OBRIGACAO && liquidacaoValida(l));
    const r = [];
    for (const l of liqs) r.push({ liquidacao: l, movimentacao: l.movimentacaoId ? await tx.obter(cx, TIPO.MOVIMENTACAO, l.movimentacaoId) : null });
    return r;
  }

  /** Visão de UMA cobrança no escopo (sem dados da outra empresa além do que a própria cobrança registra). */
  async function visaoDaCobranca(tx, cx, cob) {
    const conta = cob.obrigacaoId ? await tx.obter(cx, TIPO.OBRIGACAO, cob.obrigacaoId) : null;
    const pagamentos = conta ? await pagamentosDaConta(tx, cx, conta.id) : [];
    const saida = cob.movimentacaoIntegralId ? await tx.obter(cx, TIPO.MOVIMENTACAO, cob.movimentacaoIntegralId) : null;
    const { antecipacoes, reembolsos } = await vinculosDaCobranca(tx, cx, cob);
    const manual = pagamentos.find((p) => p.movimentacao && !ehDoExtrato(p.movimentacao) && p.movimentacao.situacao === SITUACAO_MOVIMENTACAO.VALIDA && p.movimentacao.id !== saida?.id);
    const pagaPelaSaida = Boolean(saida && pagamentos.some((p) => p.movimentacao?.id === saida.id));
    const explicacao = saida ? explicarSaidaCompartilhada({
      cobranca: cob, escopo: cx, saidaCentavos: saida.valorCentavos, antecipacoes, reembolsos,
      minhaConta: conta ? { saldoCentavos: conta.saldoCentavos, pagaPor: pagaPelaSaida ? "ESTA_SAIDA" : pagamentos.length ? "OUTRO_PAGAMENTO" : null } : null,
      pagamentoManual: manual && pagaPelaSaida === false ? { valorCentavos: manual.liquidacao.valorCentavos, movimentacaoId: manual.movimentacao.id } : null,
    }) : null;
    return {
      id: cob.id, cobrancaId: cob.cobrancaId, relacaoId: cob.relacaoId, regraId: cob.regraId, descricao: cob.descricao, categoria: cob.categoria, fornecedorNome: cob.fornecedorNome,
      competencia: cob.competencia, vencimento: cob.vencimento, valorIntegralCentavos: cob.valorIntegralCentavos,
      partes: cob.partes.map((p) => ({ ...p, percentualObservado: formatarBp(p.percentualObservadoBp ?? percentualObservadoBp(p.valorCentavos, cob.valorIntegralCentavos)), estaEmpresa: mesmo(p, cx) })),
      residualCentavos: cob.residualCentavos, modalidade: cob.modalidade, rotuloModalidade: ROTULO_MODALIDADE[cob.modalidade], pagadora: cob.pagadora ?? null,
      pagadoraAqui: cob.pagadora ? mesmo(cob.pagadora, cx) : false, situacao: cob.situacao, divergencias: cob.divergencias ?? [], evidencias: cob.evidencias ?? [],
      minhaParte: { valorCentavos: cob.parteCentavos, obrigacaoId: cob.obrigacaoId ?? null, situacaoConta: conta?.situacao ?? null, saldoCentavos: conta?.saldoCentavos ?? null, competenciaDaConta: conta?.competencia ?? null },
      // DRE desta empresa: SÓ a parte própria (a conta). O integral, as partes das outras e o residual nunca entram aqui.
      dre: { despesaDestaEmpresaCentavos: conta && conta.situacao !== SITUACAO_TITULO.CANCELADA ? conta.valorBaseCentavos : 0, competencia: conta?.competencia ?? cob.competencia },
      saidaIntegral: saida ? { id: saida.id, data: saida.dataEfetiva, valorCentavos: saida.valorCentavos, doExtrato: ehDoExtrato(saida) } : null,
      pagamentos: pagamentos.map((p) => ({ liquidacaoId: p.liquidacao.id, valorCentavos: p.liquidacao.valorCentavos - (p.liquidacao.estornadoCentavos ?? 0), data: p.liquidacao.dataEfetiva, movimentacaoId: p.movimentacao?.id ?? null, doExtrato: ehDoExtrato(p.movimentacao), pagaPorOutraEmpresa: p.liquidacao.origemDoVinculo === "INTERCOMPANY" })),
      antecipacoes, reembolsos, conciliacoes: cob.conciliacoes ?? [], explicacao,
    };
  }

  /** Cria as contas das partes que ainda não existem (registrarObrigacao de sempre, no escopo de cada empresa). */
  async function contaDaParte(tx, cx, parte, v) {
    if (parte.valorCentavos === 0) return null;
    if (parte.obrigacaoId) {
      await tx.travar(cx, `obrigacao:${parte.obrigacaoId}`, "EXCLUSIVA");
      // 07/12 (hotfix): a conta é só CONFERIDA aqui (nunca alterada). Leitura simples, sem `for update`: na outra empresa a sessão
      // vinculada é restrita às ações da despesa compartilhada (não altera contas a pagar) e o PostgreSQL aplica as políticas de
      // ALTERAÇÃO a `select ... for update` — a conta existente "sumia" e a cobrança acusava "não encontrada". A serialização vem da
      // trava exclusiva acima, e o banco confere de novo no INSERT (gatilho: existe, não cancelada, do valor da parte).
      const o = (await tx.listar(cx, TIPO.OBRIGACAO, { onde: { id: parte.obrigacaoId } }))[0];
      if (!o) falhar(CODIGO.NAO_ENCONTRADO, "Conta a pagar da parte não encontrada nesta empresa.", { tipo: TIPO.OBRIGACAO, obrigacaoId: parte.obrigacaoId });
      if (o.situacao === SITUACAO_TITULO.CANCELADA) falhar(CODIGO.OPERACAO_INVALIDA, "A conta da parte está cancelada.", { obrigacaoId: o.id });
      if (o.valorBaseCentavos !== parte.valorCentavos) falhar(CODIGO.ENTRADA_INVALIDA, "A conta informada não tem o valor da parte desta empresa (nada é dividido de novo aqui).", { obrigacaoId: o.id, contaCentavos: o.valorBaseCentavos, parteCentavos: parte.valorCentavos });
      const ligada = (await tx.listar(cx, TIPO.COBRANCA_COMPARTILHADA, { onde: { obrigacaoId: o.id } }))[0];
      if (ligada) falhar(CODIGO.CONFLITO_IDEMPOTENCIA, "Esta conta já é a parte de outra cobrança compartilhada (a despesa não se duplica).", { motivo: "CONTA_JA_LIGADA", cobrancaId: ligada.cobrancaId });
      return o;
    }
    if (!parte.contaNova) falhar(CODIGO.ENTRADA_INVALIDA, "Informe a conta a pagar da parte (existente) ou os dados da conta nova.", { campo: "partes" });
    const n = operacoesEconomicas(baseNaTransacao(b, tx, cx));
    const r = await n.registrarObrigacao({ ...cx }, {
      ...parte.contaNova, valorOriginalCentavos: parte.valorCentavos, competencia: v.competencia, vencimento: v.vencimento, ...(v.dataEmissao ? { dataEmissao: v.dataEmissao } : {}),
      descricao: `${v.descricao} — parte desta empresa`.slice(0, 300),
    });
    if (r.obrigacoes.length !== 1) falhar(CODIGO.ENTRADA_INVALIDA, "A parte de uma cobrança compartilhada é uma conta de parcela única.");
    return r.obrigacoes[0];
  }

  return {
    // ------------------------------------------------------------------------------------------------------- regra
    /**
     * Configura a relação compartilhada (versão 1) nas empresas participantes, na mesma transação. Idempotente pela `chave`.
     * `ctxs` = contextos de TODAS as participantes (nenhuma a mais).
     */
    configurarDespesaCompartilhada(ctxs, entrada) {
      const chave = exigirTexto(entrada?.chave, "chave", { max: 200 });
      const regra = validarRegra(entrada);
      exigirContextosDosParticipantes(ctxs, regra.participantes);
      const impressao = JSON.stringify(regra);
      return b.executarEntreEscopos(ctxs, ACAO.CONFIGURAR_DESPESA_COMPARTILHADA, async (emEscopo) => {
        const relacaoId = b.gerarId();
        const lados = [];
        for (const p of regra.participantes) {
          lados.push(await emEscopo(ctxs.find((c) => mesmo(c, p)), async (cx, tx) => {
            await tx.travar(cx, `despesa-compartilhada:${chave}`, "EXCLUSIVA");
            const ja = await b.jaRegistrado(tx, cx, TIPO.RELACAO_COMPARTILHADA, chaveDe(chave, "v1"), impressao);
            if (ja) return { repetido: true, registro: ja };
            const registro = await b.criar(tx, cx, TIPO.RELACAO_COMPARTILHADA, {
              ...regra, relacaoId, versaoRegra: 1, regraAnteriorId: null, situacao: "ATIVA", chaveIdempotencia: chaveDe(chave, "v1"), impressao,
            }, `Despesa compartilhada configurada: ${regra.fornecedorNome} (${ROTULO_DIVISAO[regra.tipoDivisao]})`);
            return { repetido: false, registro };
          }));
        }
        if (new Set(lados.map((l) => l.repetido)).size !== 1 || new Set(lados.map((l) => l.registro.relacaoId)).size !== 1) falhar(CODIGO.CONFLITO_IDEMPOTENCIA, "Despesa compartilhada gravada só em parte das empresas: revisar.", { motivo: "RELACAO_INCOMPLETA" });
        return { repetido: lados[0].repetido, relacaoId: lados[0].registro.relacaoId, regras: lados.map((l) => l.registro) };
      });
    },

    /**
     * NOVA VERSÃO da regra (percentual, pagadora, acerto...): a versão vigente é ENCERRADA no dia anterior à nova vigência e a nova
     * nasce ligada a ela. O histórico nunca é reescrito; cobranças antigas continuam apontando a versão em que nasceram.
     */
    alterarDespesaCompartilhada(ctxs, entrada) {
      semCamposDesconhecidos(entrada ?? {}, ["relacaoId", "regra", "justificativa", "chave"], "alteracao");
      const relacaoId = exigirUuid(entrada.relacaoId, "relacaoId");
      const justificativa = exigirTexto(entrada.justificativa, "justificativa", { max: 500 });
      if (justificativa.length < 15) falhar(CODIGO.ENTRADA_INVALIDA, "Explique a mudança da regra (mínimo 15 caracteres).", { campo: "justificativa" });
      const chave = exigirTexto(entrada.chave, "chave", { max: 200 });
      const regra = validarRegra(entrada.regra);
      exigirContextosDosParticipantes(ctxs, regra.participantes);
      const impressao = JSON.stringify({ relacaoId, regra });
      return b.executarEntreEscopos(ctxs, ACAO.CONFIGURAR_DESPESA_COMPARTILHADA, async (emEscopo) => {
        const lados = [];
        for (const p of regra.participantes) {
          lados.push(await emEscopo(ctxs.find((c) => mesmo(c, p)), async (cx, tx) => {
            await tx.travar(cx, `relacao-compartilhada:${relacaoId}`, "EXCLUSIVA");
            const versoes = await versoesDaRelacao(tx, cx, relacaoId);
            if (!versoes.length) falhar(CODIGO.NAO_ENCONTRADO, "Despesa compartilhada não encontrada nesta empresa (empresa nova não entra por alteração: configure outra relação).");
            const atual = versoes.find((r) => r.situacao === "ATIVA");
            const ja = await b.jaRegistrado(tx, cx, TIPO.RELACAO_COMPARTILHADA, chaveDe(chave, "alteracao"), impressao);
            if (ja) return { repetido: true, registro: ja };
            if (!atual) falhar(CODIGO.OPERACAO_INVALIDA, "A despesa compartilhada está encerrada.");
            if (regra.vigenciaInicio <= atual.vigenciaInicio) falhar(CODIGO.DATA_INVALIDA, "A nova versão começa depois do início da versão atual.", { campo: "vigenciaInicio" });
            const fim = somarDias(regra.vigenciaInicio, -1);
            await b.alterar(tx, cx, TIPO.RELACAO_COMPARTILHADA, atual, { situacao: "ENCERRADA", vigenciaFim: fim }, EVENTO_HISTORICO.CONFIGURACAO, `Substituída pela versão ${atual.versaoRegra + 1}: ${justificativa}`.slice(0, 500));
            const registro = await b.criar(tx, cx, TIPO.RELACAO_COMPARTILHADA, {
              ...regra, relacaoId, versaoRegra: atual.versaoRegra + 1, regraAnteriorId: atual.id, situacao: "ATIVA", chaveIdempotencia: chaveDe(chave, "alteracao"), impressao,
            }, justificativa);
            return { repetido: false, registro };
          }));
        }
        return { repetido: lados[0].repetido, relacaoId, regras: lados.map((l) => l.registro) };
      });
    },

    /** Encerra a relação (fim de vigência). Cobranças já registradas não mudam. */
    encerrarDespesaCompartilhada(ctxs, entrada) {
      semCamposDesconhecidos(entrada ?? {}, ["relacaoId", "vigenciaFim", "justificativa"], "encerramento");
      const relacaoId = exigirUuid(entrada.relacaoId, "relacaoId");
      const vigenciaFim = exigirData(entrada.vigenciaFim, "vigenciaFim");
      const justificativa = exigirTexto(entrada.justificativa, "justificativa", { max: 500 });
      return b.executarEntreEscopos(ctxs, ACAO.CONFIGURAR_DESPESA_COMPARTILHADA, async (emEscopo) => {
        const r = [];
        for (const c of ctxs) {
          r.push(await emEscopo(c, async (cx, tx) => {
            await tx.travar(cx, `relacao-compartilhada:${relacaoId}`, "EXCLUSIVA");
            const versoes = await versoesDaRelacao(tx, cx, relacaoId);
            const atual = versoes.find((x) => x.situacao === "ATIVA");
            if (!versoes.length) falhar(CODIGO.NAO_ENCONTRADO, "Despesa compartilhada não encontrada nesta empresa.");
            exigirContextosDosParticipantes(ctxs, versoes[0].participantes);
            if (!atual) return { repetido: true, registro: versoes.at(-1) };
            if (vigenciaFim < atual.vigenciaInicio) falhar(CODIGO.DATA_INVALIDA, "O fim da vigência é anterior ao início da versão atual.", { campo: "vigenciaFim" });
            return { repetido: false, registro: await b.alterar(tx, cx, TIPO.RELACAO_COMPARTILHADA, atual, { situacao: "ENCERRADA", vigenciaFim }, EVENTO_HISTORICO.CONFIGURACAO, justificativa) };
          }));
        }
        return { relacaoId, regras: r.map((x) => x.registro) };
      });
    },

    // ---------------------------------------------------------------------------------------------------- cobrança
    /**
     * Prévia (sem gravar) da divisão de uma cobrança: regra vigente, partes calculadas × informadas, percentuais observados,
     * residual e divergências. Só lê o escopo da pessoa.
     */
    previaDaCobrancaCompartilhada(ctx, entrada) {
      return b.consultar(ctx, async (cx, tx) => {
        const relacaoId = exigirUuid(entrada?.relacaoId, "relacaoId");
        const versoes = await versoesDaRelacao(tx, cx, relacaoId);
        if (!versoes.length) falhar(CODIGO.NAO_ENCONTRADO, "Despesa compartilhada não encontrada nesta empresa.");
        const regra = regraVigente(versoes, primeiroDiaDe(String(entrada?.competencia ?? "")));
        if (!regra) falhar(CODIGO.OPERACAO_INVALIDA, "Nenhuma versão da regra vale para esta competência.", { motivo: "SEM_REGRA_VIGENTE" });
        const calculada = entrada?.valorIntegralCentavos > 0 ? dividirPelaRegra(regra, entrada.valorIntegralCentavos) : null;
        let cobranca = null; let erro = null;
        try {
          const partes = entrada?.partes ?? calculada?.partes.map((p) => ({ organizacaoId: p.organizacaoId, unidadeId: p.unidadeId, valorCentavos: p.valorCentavos }));
          cobranca = validarCobranca(regra, { ...entrada, partes, descricao: entrada?.descricao ?? "Prévia" });
        } catch (e) { erro = { codigo: e.codigo, mensagem: e.message, detalhes: e.detalhes ?? null }; }
        return { regra: { id: regra.id, versaoRegra: regra.versaoRegra, tipoDivisao: regra.tipoDivisao, rotuloDivisao: ROTULO_DIVISAO[regra.tipoDivisao], formaAcerto: regra.formaAcerto, pagadora: regra.pagadora }, calculada, cobranca, erro, gravou: false };
      });
    },

    /**
     * Registra a cobrança dividida em TODAS as participantes, na mesma transação. Em cada empresa: a conta a pagar da SUA parte
     * (existente — ligada — ou criada agora) e a cópia da cobrança com o identificador comum. Nunca cria obrigação entre
     * empresas (antecipação não gera reembolso; reembolso posterior é registrado à parte, no Contas entre Empresas).
     */
    registrarCobrancaCompartilhada(ctxs, entrada) {
      const chave = exigirTexto(entrada?.chave, "chave", { max: 200 });
      const relacaoId = exigirUuid(entrada?.relacaoId, "relacaoId");
      const contasNovas = new Map((entrada?.partes ?? []).map((p) => [chaveDoEscopo(p), p?.contaNova ?? null]));
      const entradaSemContas = { ...entrada, partes: (entrada?.partes ?? []).map(({ contaNova, ...p }) => p) };
      return b.executarEntreEscopos(ctxs, ACAO.REGISTRAR_DESPESA_COMPARTILHADA, async (emEscopo) => {
        const cobrancaId = b.gerarId();
        let v = null; let impressao = null;
        const lados = [];
        for (const c of ctxs) {
          lados.push(await emEscopo(c, async (cx, tx) => {
            await tx.travar(cx, `despesa-compartilhada:${chave}`, "EXCLUSIVA");
            const versoes = await versoesDaRelacao(tx, cx, relacaoId);
            if (!versoes.length) falhar(CODIGO.NAO_ENCONTRADO, "Despesa compartilhada não configurada nesta empresa.");
            const regra = regraVigente(versoes, primeiroDiaDe(String(entrada?.competencia ?? "")));
            if (!regra) falhar(CODIGO.OPERACAO_INVALIDA, "Nenhuma versão da regra vale para a competência da cobrança.", { motivo: "SEM_REGRA_VIGENTE" });
            exigirContextosDosParticipantes(ctxs, regra.participantes);
            const local = validarCobranca(regra, entradaSemContas);
            if (!v) { v = local; impressao = JSON.stringify({ relacaoId, v: local }); }
            else if (JSON.stringify({ relacaoId, v: local }) !== impressao) falhar(CODIGO.CONFLITO_IDEMPOTENCIA, "As empresas leem versões diferentes da regra: revisar.", { motivo: "REGRAS_DIVERGENTES" });
            const ja = await b.jaRegistrado(tx, cx, TIPO.COBRANCA_COMPARTILHADA, chaveDe(chave, `cobranca:${chaveDoEscopo(cx)}`), impressao);
            if (ja) return { repetido: true, registro: ja };
            const minha = v.partes.find((p) => mesmo(p, cx));
            // Conta NOVA lança na DRE: a competência precisa estar aberta. Vincular conta JÁ registrada (regularização histórica) não
            // lança nada: a competência é só referência — se já estiver fechada, o histórico marca "atualização posterior ao fechamento".
            const contaNovaAqui = minha.valorCentavos > 0 && !minha.obrigacaoId;
            await b.exigirCompetenciasDoVinculo(tx, cx, contaNovaAqui ? { gravadas: [v.competencia], referenciadas: [], motivo: "despesa compartilhada" }
              : { gravadas: [], referenciadas: [v.competencia], motivo: "despesa compartilhada (vínculo de contas já registradas)" });
            const conta = await contaDaParte(tx, cx, { ...minha, contaNova: contasNovas.get(chaveDoEscopo(cx)) }, v);
            const registro = await b.criar(tx, cx, TIPO.COBRANCA_COMPARTILHADA, {
              cobrancaId, relacaoId, regraId: regra.id, descricao: v.descricao, categoria: regra.categoria, fornecedorNome: regra.fornecedorNome,
              competencia: v.competencia, dataEmissao: v.dataEmissao, vencimento: v.vencimento, valorIntegralCentavos: v.valorIntegralCentavos,
              partes: v.partes.map(({ obrigacaoId, ...p }) => p), residualCentavos: v.residualCentavos, modalidade: v.modalidade, pagadora: v.pagadora,
              obrigacaoId: conta?.id ?? null, parteCentavos: minha.valorCentavos, movimentacaoIntegralId: null, antecipacaoIds: [], intercompanyVinculoIds: [],
              situacao: "REGISTRADA", evidencias: v.evidencias, divergencias: v.divergencias, conciliacoes: [], chaveIdempotencia: chaveDe(chave, `cobranca:${chaveDoEscopo(cx)}`), impressao,
            }, v.justificativaDivergencia ? `Cobrança compartilhada (divergência justificada: ${v.justificativaDivergencia})`.slice(0, 500) : "Cobrança compartilhada registrada");
            return { repetido: false, registro, contaCriada: Boolean(conta && !minha.obrigacaoId) };
          }));
        }
        if (new Set(lados.map((l) => l.repetido)).size !== 1 || new Set(lados.map((l) => l.registro.cobrancaId)).size !== 1) falhar(CODIGO.CONFLITO_IDEMPOTENCIA, "Cobrança compartilhada gravada só em parte das empresas: revisar.", { motivo: "COBRANCA_INCOMPLETA" });
        return {
          repetido: lados[0].repetido, cobrancaId: lados[0].registro.cobrancaId, registros: lados.map((l) => l.registro),
          efeito: { despesasPorEmpresa: lados.map((l) => ({ organizacaoId: l.registro.organizacaoId, unidadeId: l.registro.unidadeId, valorCentavos: l.registro.parteCentavos, contaCriada: l.contaCriada ?? false })), intercompanyCriado: 0, saidasCriadas: 0 },
        };
      });
    },

    /**
     * CONCILIA a cobrança com o extrato, no escopo de UMA empresa (a pessoa só vê a sua conta bancária):
     *   - pagadora: liga a SAÍDA INTEGRAL do extrato; dá baixa na conta da PARTE PRÓPRIA com ela (baixa de sempre); liga as
     *     ANTECIPAÇÕES (entradas vindas das outras empresas). O resto da saída fica explicado pela cobrança, nunca vira despesa;
     *   - não pagadora (cada uma paga a sua): a saída paga a própria parte (baixa de sempre) e fica registrada na cobrança;
     *   - `substituirPagamentoManualId`: a parte própria tinha sido baixada por um PAGAMENTO MANUAL sem linha do extrato (efeito
     *     bancário em dobro). Na MESMA transação: estorna essa liquidação, anula a saída manual (só se nada mais depende dela) e
     *     baixa a conta com a saída do extrato. A despesa continua a mesma (a conta não muda de valor nem de competência).
     * Exige a ação de despesa compartilhada e a de vincular pagamento; substituir o manual exige também cancelar.
     */
    conciliarCobrancaCompartilhada(ctx, entrada) {
      semCamposDesconhecidos(entrada ?? {}, ["cobrancaId", "movimentacaoId", "versaoMovimentacao", "antecipacoes", "substituirPagamentoManualId", "documentoId", "justificativa", "confirmar"], "conciliacao");
      const cobrancaId = exigirUuid(entrada.cobrancaId, "cobrancaId");
      const movimentacaoId = entrada.movimentacaoId ? exigirUuid(entrada.movimentacaoId, "movimentacaoId") : null;
      const manualId = entrada.substituirPagamentoManualId ? exigirUuid(entrada.substituirPagamentoManualId, "substituirPagamentoManualId") : null;
      const antecipacoesPedidas = (entrada.antecipacoes ?? []).map((a, i) => {
        semCamposDesconhecidos(a ?? {}, ["movimentacaoId", "organizacaoId", "unidadeId"], `antecipacoes[${i}]`);
        return { movimentacaoId: exigirUuid(a.movimentacaoId, `antecipacoes[${i}].movimentacaoId`), de: { organizacaoId: exigirUuid(a.organizacaoId, `antecipacoes[${i}].organizacaoId`), unidadeId: exigirUuid(a.unidadeId, `antecipacoes[${i}].unidadeId`) } };
      });
      const justificativa = exigirTexto(entrada.justificativa, "justificativa", { max: 500 });
      if (!movimentacaoId && !antecipacoesPedidas.length) falhar(CODIGO.ENTRADA_INVALIDA, "Informe a saída do extrato e/ou as antecipações a ligar.", { campo: "movimentacaoId" });
      return b.executar(ctx, ACAO.REGISTRAR_DESPESA_COMPARTILHADA, async (cx, tx) => {
        await tx.travar(cx, `cobranca-compartilhada:${cobrancaId}`, "EXCLUSIVA");
        let cob = (await tx.listar(cx, TIPO.COBRANCA_COMPARTILHADA, { onde: { cobrancaId } }))[0];
        if (!cob) falhar(CODIGO.NAO_ENCONTRADO, "Cobrança compartilhada não encontrada nesta empresa.");
        const pagadoraAqui = cob.pagadora ? mesmo(cob.pagadora, cx) : false;
        const efeito = { manualSubstituido: null, baixa: null, antecipacoesLigadas: 0, saidaLigada: false, novasSaidas: 0, novasDespesas: 0 };
        let conciliacao = { em: b.agora(), por: cx.usuarioId, justificativa, movimentacaoId, antecipacoes: [], manualSubstituido: null };
        // 1) Saída do extrato
        if (movimentacaoId) {
          await tx.travar(cx, `movimentacao:${movimentacaoId}`, "EXCLUSIVA");
          const mov = await b.obterOuFalhar(tx, cx, TIPO.MOVIMENTACAO, movimentacaoId, "Saída do extrato");
          if (mov.sentido !== "SAIDA" || mov.situacao !== SITUACAO_MOVIMENTACAO.VALIDA) falhar(CODIGO.OPERACAO_INVALIDA, "A cobrança compartilhada se concilia com uma SAÍDA válida.");
          if (!ehDoExtrato(mov)) falhar(CODIGO.EVIDENCIA_EXIGIDA, "Concilie com a saída do EXTRATO importado (pagamento manual não comprova o efeito bancário).", { motivo: "SAIDA_SEM_EXTRATO" });
          const outra = (await tx.listar(cx, TIPO.COBRANCA_COMPARTILHADA, { onde: { movimentacaoIntegralId: mov.id } }))[0]
            ?? (await tx.listar(cx, TIPO.COBRANCA_COMPARTILHADA)).find((c) => c.id !== cob.id && ((c.antecipacaoIds ?? []).includes(mov.id) || (c.conciliacoes ?? []).some((k) => k.movimentacaoId === mov.id)));
          const jaEsta = cob.movimentacaoIntegralId === mov.id || (cob.conciliacoes ?? []).some((k) => k.movimentacaoId === mov.id);
          if (outra && outra.id !== cob.id) falhar(CODIGO.CONFLITO_IDEMPOTENCIA, "Esta saída do extrato já explica outra cobrança compartilhada (nunca conta duas vezes).", { motivo: "SAIDA_JA_LIGADA", cobrancaId: outra.cobrancaId });
          if (pagadoraAqui && cob.movimentacaoIntegralId && cob.movimentacaoIntegralId !== mov.id) falhar(CODIGO.OPERACAO_INVALIDA, "A cobrança já está ligada a outra saída integral.", { motivo: "COBRANCA_JA_LIGADA" });
          const esperado = pagadoraAqui ? cob.valorIntegralCentavos : cob.parteCentavos;
          if (mov.valorCentavos !== esperado && !(entrada.justificativa && justificativa.length >= 20)) {
            falhar(CODIGO.ENTRADA_INVALIDA, "A saída difere do valor esperado (integral na pagadora, parte própria nas outras): explique (mínimo 20 caracteres); a diferença fica residual pendente.", { esperadoCentavos: esperado, saidaCentavos: mov.valorCentavos });
          }
          // 1a) parte própria baixada por pagamento manual sem extrato → substitui (estorno + anulação), na mesma transação
          if (cob.obrigacaoId) {
            const pagamentos = await pagamentosDaConta(tx, cx, cob.obrigacaoId);
            const manuais = pagamentos.filter((p) => p.movimentacao && !ehDoExtrato(p.movimentacao) && p.movimentacao.id !== mov.id);
            if (manuais.length && !manualId && !jaEsta) {
              falhar(CODIGO.CONFIRMACAO_EXIGIDA, "A parte desta empresa já foi baixada por um pagamento MANUAL sem linha do extrato: confirme a substituição (a despesa fica; só o efeito bancário em dobro sai).", { motivo: "PAGAMENTO_MANUAL_DUPLICADO", manuais: manuais.map((p) => ({ movimentacaoId: p.movimentacao.id, valorCentavos: p.liquidacao.valorCentavos, data: p.movimentacao.dataEfetiva })) });
            }
            if (manualId && !jaEsta) {
              const alvo = manuais.find((p) => p.movimentacao.id === manualId);
              if (!alvo) falhar(CODIGO.OPERACAO_INVALIDA, "O pagamento manual indicado não é um pagamento sem extrato desta conta.", { motivo: "MANUAL_NAO_E_DESTA_CONTA" });
              const m = alvo.movimentacao;
              if ((m.situacaoConciliacao ?? "NAO_CONCILIADA") !== "NAO_CONCILIADA") falhar(CODIGO.OPERACAO_INVALIDA, "O pagamento manual já está conciliado com o extrato: não é duplicidade.", { motivo: "MANUAL_CONCILIADO" });
              const outrasDaSaida = (await tx.listar(cx, TIPO.LIQUIDACAO, { onde: { movimentacaoId: m.id } })).filter((l) => liquidacaoValida(l) && l.alvoId !== cob.obrigacaoId);
              if (outrasDaSaida.length) falhar(CODIGO.OPERACAO_INVALIDA, "A saída manual também paga outras contas: revisar manualmente (nada foi alterado).", { motivo: "MANUAL_COMPARTILHADO" });
              autorizar(cx, ACAO.CANCELAR);
              await b.exigirConcessaoVigente(tx, cx, ACAO.CANCELAR);
              const caixa = operacoesDeCaixa(baseNaTransacao(b, tx, cx));
              const motivo = `Pagamento manual substituído pela saída do extrato de ${mov.dataEfetiva} (cobrança compartilhada): ${justificativa}`.slice(0, 500);
              await caixa.estornarLiquidacao(cx, { liquidacaoId: alvo.liquidacao.id, justificativa: motivo });
              await caixa.estornarMovimentacao(cx, { movimentacaoId: m.id, justificativa: motivo });
              efeito.manualSubstituido = { movimentacaoId: m.id, valorCentavos: alvo.liquidacao.valorCentavos, data: m.dataEfetiva };
              conciliacao.manualSubstituido = efeito.manualSubstituido;
            }
            // 1b) baixa da parte própria com a saída do extrato (baixa de sempre)
            const conta = await b.obterOuFalhar(tx, cx, TIPO.OBRIGACAO, cob.obrigacaoId, "Conta da parte");
            const pagaPorEsta = (await pagamentosDaConta(tx, cx, conta.id)).some((p) => p.movimentacao?.id === mov.id);
            if (!pagaPorEsta && conta.saldoCentavos > 0) {
              autorizar(cx, ACAO.VINCULAR_PAGAMENTO);
              await b.exigirConcessaoVigente(tx, cx, ACAO.VINCULAR_PAGAMENTO);
              const atual = await tx.obter(cx, TIPO.MOVIMENTACAO, mov.id);
              const valor = Math.min(conta.saldoCentavos, subtrair(atual.valorCentavos, atual.alocadoCentavos ?? 0));
              if (valor <= 0) falhar(CODIGO.LIQUIDACAO_EXCEDE_MOVIMENTACAO, "A saída do extrato já está toda vinculada a outros pagamentos: revisar.", { motivo: "SAIDA_SEM_SALDO" });
              const r = await baixarSaidaNaTransacao(b, tx, cx, {
                movimentacaoId: mov.id, versaoMovimentacao: atual.versao, alocacoes: [{ obrigacaoId: conta.id, valorCentavos: valor }],
                documentoId: entrada.documentoId ?? null, justificativa: `Parte desta empresa na cobrança compartilhada: ${justificativa}`.slice(0, 500), confirmar: true,
              }, { cobrancaCompartilhadaId: cob.id });
              efeito.baixa = { obrigacaoId: conta.id, valorCentavos: valor, liquidacaoId: r.liquidacoes?.[0]?.id ?? null };
            } else if (!pagaPorEsta && conta.saldoCentavos === 0 && !manualId) {
              const pagamentos = await pagamentosDaConta(tx, cx, conta.id);
              if (!pagamentos.some((p) => p.liquidacao.origemDoVinculo === "INTERCOMPANY")) falhar(CODIGO.OPERACAO_INVALIDA, "A parte desta empresa já foi paga por outra saída do extrato: a mesma conta não se paga duas vezes.", { motivo: "PARTE_JA_PAGA" });
            }
          }
          if (pagadoraAqui && !cob.movimentacaoIntegralId) {
            cob = await b.alterar(tx, cx, TIPO.COBRANCA_COMPARTILHADA, cob, { movimentacaoIntegralId: mov.id }, EVENTO_HISTORICO.CONCILIACAO, `Saída integral do extrato de ${mov.dataEfetiva}`);
            efeito.saidaLigada = true;
          }
        }
        // 2) Antecipações recebidas (só na pagadora; nunca criam obrigação entre empresas)
        if (antecipacoesPedidas.length) {
          // Antecipação (antes do pagamento) ou REEMBOLSO DIRETO por transferência (depois): a parte da outra empresa entrou na conta da
          // pagadora. Nas duas, nada de obrigação entre empresas — a entrada só explica a cobrança (não é receita).
          if (!pagadoraAqui || cob.modalidade === MODALIDADE.CADA_UM_PAGA) falhar(CODIGO.OPERACAO_INVALIDA, "A entrada da parte de outra empresa só se liga na empresa que paga a cobrança inteira.", { motivo: "SEM_ANTECIPACAO" });
          const todas = await tx.listar(cx, TIPO.COBRANCA_COMPARTILHADA);
          for (const a of antecipacoesPedidas) {
            if ((cob.antecipacaoIds ?? []).includes(a.movimentacaoId)) continue;
            const parte = cob.partes.find((p) => mesmo(p, a.de));
            if (!parte || mesmo(a.de, cx)) falhar(CODIGO.ENTRADA_INVALIDA, "A antecipação vem de OUTRA empresa participante da cobrança.", { campo: "antecipacoes" });
            const m = await b.obterOuFalhar(tx, cx, TIPO.MOVIMENTACAO, a.movimentacaoId, "Entrada da antecipação");
            if (m.sentido !== "ENTRADA" || m.situacao !== SITUACAO_MOVIMENTACAO.VALIDA) falhar(CODIGO.OPERACAO_INVALIDA, "Antecipação é uma ENTRADA válida desta empresa.");
            const usada = todas.find((c) => c.movimentacaoIntegralId === m.id || (c.id !== cob.id && (c.antecipacaoIds ?? []).includes(m.id)));
            if (usada) falhar(CODIGO.CONFLITO_IDEMPOTENCIA, "Esta entrada já explica outra cobrança compartilhada.", { motivo: "ENTRADA_JA_LIGADA", cobrancaId: usada.cobrancaId });
            const liquidada = (await tx.listar(cx, TIPO.LIQUIDACAO, { onde: { movimentacaoId: m.id } })).some(liquidacaoValida);
            if (liquidada) falhar(CODIGO.OPERACAO_INVALIDA, "Esta entrada já recebe outro título: não é antecipação de despesa compartilhada.", { motivo: "ENTRADA_COM_TITULO" });
            const jaAntecipado = somarLista((cob.conciliacoes ?? []).flatMap((k) => k.antecipacoes ?? []).filter((x) => mesmo(x.de, a.de)), (x) => x.valorCentavos);
            if (jaAntecipado + m.valorCentavos > parte.valorCentavos && !(justificativa.length >= 20)) falhar(CODIGO.ENTRADA_INVALIDA, "A antecipação passa da parte da outra empresa: explique (mínimo 20 caracteres).", { parteCentavos: parte.valorCentavos });
            conciliacao.antecipacoes.push({ movimentacaoId: m.id, valorCentavos: m.valorCentavos, data: m.dataEfetiva, de: { organizacaoId: a.de.organizacaoId, unidadeId: a.de.unidadeId, nome: parte.nome } });
          }
          if (conciliacao.antecipacoes.length) {
            cob = await b.alterar(tx, cx, TIPO.COBRANCA_COMPARTILHADA, cob, { antecipacaoIds: [...(cob.antecipacaoIds ?? []), ...conciliacao.antecipacoes.map((x) => x.movimentacaoId)] }, EVENTO_HISTORICO.CONCILIACAO, "Antecipação da parte de outra empresa");
            efeito.antecipacoesLigadas = conciliacao.antecipacoes.length;
          }
        }
        const nada = !efeito.saidaLigada && !efeito.baixa && !efeito.antecipacoesLigadas && !efeito.manualSubstituido;
        const jaRegistrada = movimentacaoId && ((cob.conciliacoes ?? []).some((k) => k.movimentacaoId === movimentacaoId) || (cob.movimentacaoIntegralId === movimentacaoId && !efeito.saidaLigada));
        if (nada && (jaRegistrada || !movimentacaoId)) return { repetido: true, cobranca: await visaoDaCobranca(tx, cx, cob), efeito };
        const visaoAntes = await visaoDaCobranca(tx, cx, { ...cob, conciliacoes: [...(cob.conciliacoes ?? []), conciliacao] });
        conciliacao = { ...conciliacao, residualCentavos: visaoAntes.explicacao?.residualCentavos ?? 0, pendencias: (visaoAntes.explicacao?.pendencias ?? []).map((p) => p.codigo) };
        const minhaQuitada = visaoAntes.minhaParte.saldoCentavos === 0 || visaoAntes.minhaParte.valorCentavos === 0;
        const situacao = situacaoDaCobranca(cob, visaoAntes.explicacao, minhaQuitada);
        cob = await b.alterar(tx, cx, TIPO.COBRANCA_COMPARTILHADA, cob, { conciliacoes: [...(cob.conciliacoes ?? []), conciliacao], situacao }, EVENTO_HISTORICO.CONCILIACAO, justificativa);
        return { repetido: false, cobranca: await visaoDaCobranca(tx, cx, cob), efeito };
      });
    },

    /** Liga uma operação entre empresas (reembolso posterior) já registrada no Contas entre Empresas à cobrança, no escopo. */
    vincularReembolsoNaCobranca(ctx, entrada) {
      semCamposDesconhecidos(entrada ?? {}, ["cobrancaId", "vinculoId"], "reembolso");
      const cobrancaId = exigirUuid(entrada.cobrancaId, "cobrancaId");
      const vinculoId = exigirUuid(entrada.vinculoId, "vinculoId");
      return b.executar(ctx, ACAO.REGISTRAR_DESPESA_COMPARTILHADA, async (cx, tx) => {
        await tx.travar(cx, `cobranca-compartilhada:${cobrancaId}`, "EXCLUSIVA");
        const cob = (await tx.listar(cx, TIPO.COBRANCA_COMPARTILHADA, { onde: { cobrancaId } }))[0];
        if (!cob) falhar(CODIGO.NAO_ENCONTRADO, "Cobrança compartilhada não encontrada nesta empresa.");
        if ((cob.intercompanyVinculoIds ?? []).includes(vinculoId)) return { repetido: true, cobranca: await visaoDaCobranca(tx, cx, cob) };
        if (cob.modalidade !== MODALIDADE.REEMBOLSO_POSTERIOR) falhar(CODIGO.OPERACAO_INVALIDA, "Esta cobrança não é de reembolso posterior (antecipação já cobre a parte: nada de obrigação entre empresas).", { motivo: "NAO_E_REEMBOLSO" });
        const r = (await tx.listar(cx, TIPO.INTERCOMPANY, { onde: { vinculoId } }))[0];
        if (!r) falhar(CODIGO.NAO_ENCONTRADO, "Operação entre empresas não encontrada nesta empresa.");
        const contra = { organizacaoId: r.contraparteOrganizacaoId, unidadeId: r.contraparteUnidadeId };
        if (!cob.partes.some((p) => mesmo(p, contra))) falhar(CODIGO.OPERACAO_INVALIDA, "A operação entre empresas é com uma empresa que não participa desta cobrança.");
        const outra = (await tx.listar(cx, TIPO.COBRANCA_COMPARTILHADA)).find((c) => c.id !== cob.id && (c.intercompanyVinculoIds ?? []).includes(vinculoId));
        if (outra) falhar(CODIGO.CONFLITO_IDEMPOTENCIA, "Esta operação entre empresas já explica outra cobrança compartilhada.", { motivo: "REEMBOLSO_JA_LIGADO" });
        const novo = await b.alterar(tx, cx, TIPO.COBRANCA_COMPARTILHADA, cob, { intercompanyVinculoIds: [...(cob.intercompanyVinculoIds ?? []), vinculoId] }, EVENTO_HISTORICO.CONCILIACAO, "Reembolso pelo Contas entre Empresas");
        return { repetido: false, cobranca: await visaoDaCobranca(tx, cx, novo) };
      });
    },

    // ---------------------------------------------------------------------------------------------------- consultas
    /** Relações (com versões/histórico) e cobranças da empresa, com divisão, situação e explicação. Somente leitura. */
    consultarDespesasCompartilhadas(ctx, { competencia = null } = {}) {
      return b.consultar(ctx, async (cx, tx) => {
        const regras = await tx.listar(cx, TIPO.RELACAO_COMPARTILHADA);
        const porRelacao = new Map();
        for (const r of regras) porRelacao.set(r.relacaoId, [...(porRelacao.get(r.relacaoId) ?? []), r]);
        const relacoes = [...porRelacao.entries()].map(([relacaoId, vs]) => {
          vs.sort((x, y) => x.versaoRegra - y.versaoRegra);
          const vigente = vs.find((r) => r.situacao === "ATIVA") ?? null;
          const ult = vs.at(-1);
          return {
            relacaoId, fornecedorNome: ult.fornecedorNome, categoria: ult.categoria, situacao: vigente ? "ATIVA" : "ENCERRADA",
            participantes: ult.participantes.map((p) => ({ ...p, estaEmpresa: mesmo(p, cx), percentual: p.percentualBp ? formatarBp(p.percentualBp) : null })),
            vigente: vigente ? { id: vigente.id, versaoRegra: vigente.versaoRegra, tipoDivisao: vigente.tipoDivisao, rotuloDivisao: ROTULO_DIVISAO[vigente.tipoDivisao], pagadora: vigente.pagadora, formaPagamento: vigente.formaPagamento, formaAcerto: vigente.formaAcerto, rotuloAcerto: ROTULO_MODALIDADE[vigente.formaAcerto], vigenciaInicio: vigente.vigenciaInicio, vigenciaFim: vigente.vigenciaFim, evidencias: vigente.evidencias } : null,
            versoes: vs.map((r) => ({ id: r.id, versaoRegra: r.versaoRegra, tipoDivisao: r.tipoDivisao, participantes: r.participantes, pagadora: r.pagadora, formaAcerto: r.formaAcerto, vigenciaInicio: r.vigenciaInicio, vigenciaFim: r.vigenciaFim, situacao: r.situacao, evidencias: r.evidencias, criadoEm: r.criadoEm, criadoPor: r.criadoPor })),
          };
        }).sort((a, b2) => a.fornecedorNome.localeCompare(b2.fornecedorNome));
        const cobs = (await tx.listar(cx, TIPO.COBRANCA_COMPARTILHADA)).filter((c) => !competencia || c.competencia === competencia);
        const cobrancas = [];
        for (const c of cobs.sort((x, y) => String(y.vencimento).localeCompare(String(x.vencimento)))) cobrancas.push(await visaoDaCobranca(tx, cx, c));
        const dre = cobrancas.reduce((s, c) => s + c.dre.despesaDestaEmpresaCentavos, 0);
        return { relacoes, cobrancas, totais: { despesaDestaEmpresaCentavos: dre, integralCentavos: cobrancas.reduce((s, c) => s + c.valorIntegralCentavos, 0), residualPendenteCentavos: cobrancas.reduce((s, c) => s + (c.explicacao?.residualCentavos ?? c.residualCentavos), 0) } };
      });
    },

    /** Uma cobrança (para o detalhe na Central e no Contas a Pagar). */
    consultarCobrancaCompartilhada(ctx, { cobrancaId = null, obrigacaoId = null, movimentacaoId = null } = {}) {
      return b.consultar(ctx, async (cx, tx) => {
        const lista = await tx.listar(cx, TIPO.COBRANCA_COMPARTILHADA);
        const cob = lista.find((c) => (cobrancaId && c.cobrancaId === cobrancaId) || (obrigacaoId && c.obrigacaoId === obrigacaoId)
          || (movimentacaoId && (c.movimentacaoIntegralId === movimentacaoId || (c.antecipacaoIds ?? []).includes(movimentacaoId) || (c.conciliacoes ?? []).some((k) => k.movimentacaoId === movimentacaoId))));
        return cob ? visaoDaCobranca(tx, cx, cob) : null;
      });
    },
  };
}

/**
 * BLOCO da Central de Conciliação (PR #313) para UMA linha do extrato, lido dentro da consulta da Central (mesma transação,
 * mesmo escopo). Linha já ligada a uma cobrança: a explicação completa. Linha ainda solta que parece de uma relação ativa
 * (fornecedor + sentido): sugestão de registrar/ligar a cobrança, com as cobranças em aberto da relação. Nada é gravado.
 */
export async function blocoDespesaCompartilhadaDaLinha(b, tx, cx, linha) {
  if (!despesasCompartilhadasLigadas(b)) return null;
  const cobs = await tx.listar(cx, TIPO.COBRANCA_COMPARTILHADA);
  const movIds = [linha.movimentacao?.id, ...(linha.vinculo?.movimentacaoIds ?? [])].filter(Boolean);
  const ligada = cobs.find((c) => movIds.some((id) => c.movimentacaoIntegralId === id || (c.antecipacaoIds ?? []).includes(id) || (c.conciliacoes ?? []).some((k) => k.movimentacaoId === id)));
  if (ligada) {
    const ops = operacoesDeDespesasCompartilhadas(baseNaTransacao(b, tx, cx));
    const visao = await ops.consultarCobrancaCompartilhada(cx, { cobrancaId: ligada.cobrancaId });
    const papel = movIds.includes(ligada.movimentacaoIntegralId) ? "SAIDA_INTEGRAL" : (ligada.antecipacaoIds ?? []).some((id) => movIds.includes(id)) ? "ANTECIPACAO" : "PARTE_PROPRIA";
    return { situacao: "LIGADA", papel, cobranca: visao };
  }
  const regras = (await tx.listar(cx, TIPO.RELACAO_COMPARTILHADA)).filter((r) => r.situacao === "ATIVA");
  const relacoes = regras.filter((r) => linhaCasaComRelacao(linha, r));
  if (!relacoes.length) return null;
  const abertas = cobs.filter((c) => relacoes.some((r) => r.relacaoId === c.relacaoId) && c.situacao !== "CONCILIADA");
  return {
    situacao: "SUGESTAO",
    relacoes: relacoes.map((r) => ({ relacaoId: r.relacaoId, fornecedorNome: r.fornecedorNome, categoria: r.categoria, tipoDivisao: r.tipoDivisao, formaAcerto: r.formaAcerto, pagadora: r.pagadora })),
    cobrancasEmAberto: abertas.map((c) => ({ cobrancaId: c.cobrancaId, descricao: c.descricao, competencia: c.competencia, valorIntegralCentavos: c.valorIntegralCentavos, parteCentavos: c.parteCentavos, pagadoraAqui: c.pagadora ? mesmo(c.pagadora, cx) : false,
      valorCompativel: linha.valorCentavos === (c.pagadora && mesmo(c.pagadora, cx) ? c.valorIntegralCentavos : c.parteCentavos) })),
    acao: linha.sentido === "SAIDA" ? "Esta saída parece de uma despesa compartilhada: concilie pela cobrança (a parte das outras empresas não entra na DRE desta)." : "Esta entrada pode ser a antecipação da parte de outra empresa: ligue-a à cobrança compartilhada (não é receita).",
  };
}

/** Reserva: a saída integral de uma cobrança só paga a conta da PARTE PRÓPRIA (o resto é das outras empresas e do residual). */
export async function exigirReservaDaCobranca(b, tx, cx, movimentacaoId, obrigacaoIds) {
  if (!despesasCompartilhadasLigadas(b)) return;
  const cob = (await tx.listar(cx, TIPO.COBRANCA_COMPARTILHADA, { onde: { movimentacaoIntegralId: movimentacaoId } }))[0];
  if (!cob) return;
  const alheias = obrigacaoIds.filter((id) => id !== cob.obrigacaoId);
  if (alheias.length) falhar(CODIGO.LIQUIDACAO_INCOMPATIVEL, "Esta saída paga uma cobrança compartilhada: além da parte desta empresa, o valor é das outras empresas (ou residual) e não paga outras contas.", { motivo: "SAIDA_DE_COBRANCA_COMPARTILHADA", cobrancaId: cob.cobrancaId });
}
export { TIPO_DIVISAO, MODALIDADE };
