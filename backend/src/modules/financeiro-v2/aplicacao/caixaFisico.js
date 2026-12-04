// Financeiro 3.0 — Frente A + B: fechamento lido das imagens do MOVA, envelope diário, conferência física, cofre e depósitos.
//
// Reaproveita o que já existe:
//   - o FECHAMENTO DE CAIXA (fv2_fechamento_caixa, um por dia × frente): o print vira o MESMO registro do fechamento manual, com
//     origem MOVA_PRINT e a leitura completa em `dados.extraido` — nunca dois registros para a mesma sessão;
//   - o histórico versionado do núcleo (toda correção guarda a versão anterior) e a concorrência otimista (versão do registro);
//   - o motor oficial de baixa: pagamento de conta existente com dinheiro do cofre REFERENCIA a liquidação feita por ele (nunca cria
//     despesa nova aqui).
// Novo: ENVELOPE_CAIXA (um por dia × frente) e MOVIMENTO_COFRE (depósito ou pagamento em espécie, com alocação por envelope).
// Nada aqui cria receita, despesa ou lançamento de DRE.
import { CODIGO, falhar } from "../dominio/erros.js";
import { ALVO_LIQUIDACAO, EVENTO_HISTORICO, SENTIDO, SITUACAO_LIQUIDACAO, TIPO } from "../dominio/catalogos.js";
import { ACAO } from "../dominio/contexto.js";
import { competenciaDe, exigirData } from "../dominio/tempo.js";
import { exigirTexto, exigirUuid, semCamposDesconhecidos } from "../dominio/validacao.js";
import { calcularFechamento, validarFechamentoManual } from "../dominio/fechamentoManual.js";
import { SITUACAO_EXTRACAO, consolidarSessao, envelopeDeclarado, paraFechamentoManual } from "../dominio/fechamentoPorImagem.js";
import {
  DESTINO_SANGRIA, ROTULO_DESTINO_SANGRIA, SITUACAO_ENVELOPE, SITUACAO_MOVIMENTO_COFRE, TIPO_MOVIMENTO_COFRE, calendarioDoCaixaFisico, estadoDoEnvelope,
  fundoFixoVigente, planejarAlocacao, posicaoDoCofre, resumoDeSangrias, validarConferencia, validarDestinoDeSangria, validarNovaSangria, validarNovoFundoFixo,
} from "../dominio/caixaFisico.js";
import { diasDeFechamento } from "./fechamentoManual.js";
import { operacoesDeEvidencias } from "./evidencias.js";
import { chaveDaRetirada } from "./sangriasComoDespesa.js";
import { desconsideradasDaUnidade, estaDesconsiderada, identidadeDaRetirada, retiradasDesconsideradasDe } from "./movimentosDeCaixa.js";
import { baseNaTransacao } from "./base.js";
import { operacoesDeCaixa } from "./caixa.js";
import { operacoesEconomicas } from "./economico.js";

export const chaveDoFechamento = (data, caixa) => `fechamento-caixa:${data}:${caixa.trim().toUpperCase()}`;
const chaveDoEnvelope = (data, caixa) => `envelope:${data}:${caixa.trim().toUpperCase()}`;
const CHAVE = /^[A-Za-z0-9:_.-]{8,120}$/;
const exigirChave = (v) => (typeof v === "string" && CHAVE.test(v) ? v : falhar(CODIGO.ENTRADA_INVALIDA, "Informe a chave do pedido (8 a 120 caracteres: letras, números, : _ . -).", { campo: "chave" }));
const lista = (v, campo, max = 60) => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > max || v.some((x) => typeof x !== "string" || !x)) falhar(CODIGO.ENTRADA_INVALIDA, `${campo}: lista de identificadores.`, { campo });
  return [...new Set(v)];
};

async function configuracao(tx, cx) { return tx.buscarPorChave(cx, TIPO.CONFIGURACAO_UNIDADE, "unidade"); }
const fundosDe = (cfg) => (Array.isArray(cfg?.fundosFixos) ? cfg.fundosFixos : []);
async function fundoNaData(tx, cx, caixa, data) {
  const cfg = await configuracao(tx, cx);
  return fundoFixoVigente({ fundos: fundosDe(cfg), legado: Number.isInteger(cfg?.fundoFixoCaixaCentavos) ? cfg.fundoFixoCaixaCentavos : null }, { caixa, data });
}

export function operacoesDeCaixaFisico(b, { cofre = null } = {}) {
  const evidencias = operacoesDeEvidencias(b, { cofre });
  /** Cria (ou atualiza, se ainda não conferido) o envelope declarado do dia × frente. Envelope já conferido nunca é reescrito. */
  async function garantirEnvelope(tx, cx, { data, caixa, origem, fechamentoId, declaradoCentavos, esperadoCentavos, fundo, alertas = [] }) {
    const chave = chaveDoEnvelope(data, caixa);
    const atual = await tx.buscarPorChave(cx, TIPO.ENVELOPE_CAIXA, chave);
    const dados = { fundoFixo: fundo, alertas, origem };
    if (!atual) {
      return b.criar(tx, cx, TIPO.ENVELOPE_CAIXA, {
        data, caixa, origem, fechamentoId, declaradoCentavos, esperadoCentavos, conferidoCentavos: null, situacao: SITUACAO_ENVELOPE.A_CONFERIR,
        dados: { ...dados, conferencias: [] }, chaveIdempotencia: chave, impressao: null,
      });
    }
    if (atual.declaradoCentavos === declaradoCentavos && atual.esperadoCentavos === esperadoCentavos) return atual;
    if (atual.conferidoCentavos !== null) {
      // Já conferido: o declarado novo vira alerta (a conferência física prevalece; nada é reescrito).
      return b.alterar(tx, cx, TIPO.ENVELOPE_CAIXA, atual, { dados: { ...atual.dados, alertas: [...(atual.dados.alertas ?? []), `Fechamento corrigido depois da conferência: declarado passou de ${atual.declaradoCentavos} para ${declaradoCentavos} centavos.`] } }, EVENTO_HISTORICO.CORRECAO, "Fechamento corrigido depois da conferência física.");
    }
    return b.alterar(tx, cx, TIPO.ENVELOPE_CAIXA, atual, { declaradoCentavos, esperadoCentavos, fechamentoId, origem, dados: { ...atual.dados, ...dados } }, EVENTO_HISTORICO.CORRECAO, "Fechamento do caixa corrigido antes da conferência.");
  }

  async function envelopesEMovimentos(tx, cx) {
    const envelopes = await tx.listar(cx, TIPO.ENVELOPE_CAIXA);
    const movimentos = await tx.listar(cx, TIPO.MOVIMENTO_COFRE);
    return { envelopes, movimentos };
  }

  /** Depósito ou pagamento: alocação nos envelopes + "toque" de versão em cada envelope (duas operações simultâneas não usam o mesmo dinheiro). */
  async function movimentarCofre(ctx, tipo, e) {
    const chave = exigirChave(e.chave);
    const data = exigirData(e.data, "data");
    const envelopeIds = lista(e.envelopeIds, "envelopeIds");
    const documentoIds = lista(e.documentoIds, "documentoIds", 20);
    return b.executar(ctx, ACAO.CONFERIR_CAIXA_FISICO, async (cx, tx) => {
      b.exigirNaoFutura(data, "data");
      const impressao = JSON.stringify({ tipo, data, valorCentavos: e.valorCentavos, envelopeIds: [...envelopeIds].sort(), alocacoes: e.alocacoes ?? null, documentoIds: [...documentoIds].sort(), liquidacaoId: e.liquidacaoId ?? null, contaDestinoId: e.contaDestinoId ?? null });
      const ja = await tx.buscarPorChave(cx, TIPO.MOVIMENTO_COFRE, chave);
      if (ja) {
        if (ja.impressao === impressao) return { movimento: ja, repetido: true };
        falhar(CODIGO.OPERACAO_INVALIDA, "Esta chave já foi usada com outros dados.", { motivo: "CHAVE_REUTILIZADA" });
      }
      const { envelopes, movimentos } = await envelopesEMovimentos(tx, cx);
      const escolhidos = envelopeIds.map((id) => envelopes.find((x) => x.id === id) ?? falhar(CODIGO.NAO_ENCONTRADO, "Envelope não encontrado.", { envelopeId: id }));
      const estados = new Map(escolhidos.map((x) => [x.id, estadoDoEnvelope(x, movimentos)]));
      const alocacoes = planejarAlocacao({ valorCentavos: e.valorCentavos, envelopes: escolhidos, estados, alocacoesExplicitas: e.alocacoes ?? null });
      if (documentoIds.length) await b.exigirDocumentos(tx, cx, documentoIds);
      let liquidacaoId = null;
      let obrigacaoId = null;
      if (tipo === TIPO_MOVIMENTO_COFRE.PAGAMENTO_EM_ESPECIE && e.liquidacaoId) {
        const liq = await b.obterOuFalhar(tx, cx, TIPO.LIQUIDACAO, e.liquidacaoId, "Baixa da conta");
        if (liq.situacao === "ESTORNADA") falhar(CODIGO.OPERACAO_INVALIDA, "Esta baixa foi estornada.", { motivo: "BAIXA_ESTORNADA" });
        if (liq.valorCentavos - (liq.estornadoCentavos ?? 0) !== e.valorCentavos) falhar(CODIGO.VALOR_INVALIDO, "O valor pago em espécie precisa ser o mesmo da baixa feita pelo motor oficial.", { campo: "valorCentavos" });
        if (movimentos.some((m) => m.liquidacaoId === liq.id && m.situacao !== SITUACAO_MOVIMENTO_COFRE.ESTORNADO)) falhar(CODIGO.OPERACAO_INVALIDA, "Esta baixa já foi paga com dinheiro do cofre.", { motivo: "BAIXA_JA_VINCULADA" });
        liquidacaoId = liq.id; obrigacaoId = liq.alvoTipo === TIPO.OBRIGACAO ? liq.alvoId : null;
      }
      if (tipo === TIPO_MOVIMENTO_COFRE.DEPOSITO && e.contaDestinoId) {
        const conta = await b.obterOuFalhar(tx, cx, TIPO.CONTA, e.contaDestinoId, "Conta de destino");
        if (conta.tipo !== "BANCARIA") falhar(CODIGO.OPERACAO_INVALIDA, "Depósito vai para conta bancária.", { campo: "contaDestinoId" });
      }
      for (const a of alocacoes) {
        const env = escolhidos.find((x) => x.id === a.envelopeId);
        await b.alterar(tx, cx, TIPO.ENVELOPE_CAIXA, env, { dados: { ...env.dados, ultimoMovimentoEm: data } }, EVENTO_HISTORICO.OPERACAO_DE_CAIXA, tipo === TIPO_MOVIMENTO_COFRE.DEPOSITO ? "Depósito alocado ao envelope." : "Pagamento em espécie alocado ao envelope.");
      }
      const situacao = tipo === TIPO_MOVIMENTO_COFRE.PAGAMENTO_EM_ESPECIE ? SITUACAO_MOVIMENTO_COFRE.COMPROVADO
        : documentoIds.length ? SITUACAO_MOVIMENTO_COFRE.COMPROVADO : SITUACAO_MOVIMENTO_COFRE.EM_TRANSITO;
      const movimento = await b.criar(tx, cx, TIPO.MOVIMENTO_COFRE, {
        tipo, data, valorCentavos: e.valorCentavos, situacao, alocacoes, documentoIds, contaDestinoId: e.contaDestinoId ?? null, liquidacaoId, obrigacaoId,
        descricao: exigirTexto(e.descricao, "descricao", { max: 200, opcional: true }) ?? null,
        dados: { vinculoPendente: tipo === TIPO_MOVIMENTO_COFRE.PAGAMENTO_EM_ESPECIE && !liquidacaoId, comprovantePendente: tipo === TIPO_MOVIMENTO_COFRE.DEPOSITO && !documentoIds.length },
        chaveIdempotencia: chave, impressao,
      });
      return { movimento, repetido: false };
    });
  }

  /**
   * Grava UMA sangria com destino pendente. `chave` identifica a retirada na origem (linha do relatório, sessão do fechamento): a mesma
   * retirada com o mesmo valor nunca entra duas vezes; com outro valor (imagem/relatório corrigido) a ativa pendente é cancelada e a nova
   * é registrada; se a ativa já foi classificada, nada é trocado: fica um alerta para revisão.
   */
  async function gravarSangria(tx, cx, { chave, registroFonteId = null, descricao = null, documentoIds = [], sugestao = null, vinculos = null, ...e }) {
    const v = validarNovaSangria(e);
    const todas = await tx.listar(cx, TIPO.SANGRIA_CAIXA, { predicado: (x) => x.dados?.chaveBase === chave });
    const ativas = todas.filter((x) => x.destino !== "CANCELADA");
    const igual = ativas.find((x) => x.valorCentavos === v.valorCentavos && x.data === v.data && x.caixa === v.caixa);
    if (igual) return { sangria: igual, repetida: true };
    const classificada = ativas.find((x) => x.destino !== DESTINO_SANGRIA.SANGRIA_DESTINO_NAO_IDENTIFICADO);
    if (classificada) {
      const atual = await b.alterar(tx, cx, TIPO.SANGRIA_CAIXA, classificada, { dados: { ...classificada.dados, alertas: [...(classificada.dados.alertas ?? []), `A origem informou outro valor (${v.valorCentavos} centavos) depois da classificação.`] } }, EVENTO_HISTORICO.CORRECAO, "Valor da sangria divergente na origem.");
      return { sangria: atual, repetida: false, divergente: true };
    }
    for (const x of ativas) await b.alterar(tx, cx, TIPO.SANGRIA_CAIXA, x, { destino: "CANCELADA", dados: { ...x.dados, canceladaPor: "CORRECAO_NA_ORIGEM" } }, EVENTO_HISTORICO.CORRECAO, "Sangria substituída por valor corrigido na origem.");
    if (documentoIds.length) await b.exigirDocumentos(tx, cx, documentoIds);
    const sangria = await b.criar(tx, cx, TIPO.SANGRIA_CAIXA, {
      ...v, registroFonteId, envelopeId: null, lancamentoId: null, liquidacaoId: null, obrigacaoId: null, documentoIds,
      descricao: descricao ? String(descricao).slice(0, 200) : null, dados: { chaveBase: chave, registradaPor: cx.usuarioId, classificacoes: [], ...(sugestao ? { sugestao } : {}), ...(vinculos ? { vinculos } : {}) },
      chaveIdempotencia: `${chave}:${todas.length + 1}`.slice(0, 400), impressao: JSON.stringify({ ...v, registroFonteId }),
    });
    return { sangria, repetida: false, substituidas: ativas.length };
  }

  return {
    /** Nova vigência de fundo fixo (por unidade ou por frente de caixa). Append-only: as datas antigas continuam com o fundo antigo. */
    definirFundoFixo(ctx, e = {}) {
      semCamposDesconhecidos(e, ["caixa", "valorCentavos", "vigenteDesde", "justificativa"], "fundoFixo");
      const justificativa = exigirTexto(e.justificativa, "justificativa", { max: 500 });
      return b.executar(ctx, ACAO.CONFIGURAR, async (cx, tx) => {
        const atual = await configuracao(tx, cx);
        if (!atual) falhar(CODIGO.OPERACAO_INVALIDA, "Configure a unidade antes do fundo fixo.", { motivo: "UNIDADE_SEM_CONFIGURACAO" });
        const novo = { ...validarNovoFundoFixo(e, fundosDe(atual)), registradoPor: cx.usuarioId };
        return b.alterar(tx, cx, TIPO.CONFIGURACAO_UNIDADE, atual, { fundosFixos: [...fundosDe(atual), novo] }, EVENTO_HISTORICO.CONFIGURACAO, justificativa);
      });
    },

    /**
     * 04/12 — DESCONSIDERAR uma retirada do relatório do PDV por decisão registrada (ex.: digitada errada; a linha correta existe). Só a
     * DECISÃO: não cria, não estorna e não cancela nada financeiro. A partir dela a linha fica fora do caixa do dia, nunca vira despesa nova
     * nem sangria — também em reimportações (identidade estável da linha). O registro importado continua intacto (auditoria).
     * Os efeitos já gravados (conta paga pelo fluxo antigo) seguem pelo estorno próprio da baixa, que é outra ação, com outra autorização.
     */
    desconsiderarRetiradaDoRelatorio(ctx, e = {}) {
      semCamposDesconhecidos(e, ["registroId", "retiradaCorretaId", "justificativa", "confirmar"], "desconsiderarRetirada");
      const registroId = exigirUuid(e.registroId, "registroId");
      const corretaId = e.retiradaCorretaId === undefined || e.retiradaCorretaId === null || e.retiradaCorretaId === "" ? null : exigirUuid(e.retiradaCorretaId, "retiradaCorretaId");
      const justificativa = exigirTexto(e.justificativa, "justificativa", { max: 500 });
      if (justificativa.trim().length < 10) falhar(CODIGO.ENTRADA_INVALIDA, "Explique o motivo (mínimo 10 caracteres).", { campo: "justificativa" });
      if (corretaId === registroId) falhar(CODIGO.ENTRADA_INVALIDA, "A retirada correta tem de ser outra linha.", { campo: "retiradaCorretaId" });
      return b.executar(ctx, ACAO.CONFIGURAR, async (cx, tx) => {
        if (e.confirmar !== true) falhar(CODIGO.CONFIRMACAO_EXIGIDA, "Confira a retirada e confirme que ela deve ser desconsiderada.");
        const atual = await configuracao(tx, cx);
        if (!atual) falhar(CODIGO.OPERACAO_INVALIDA, "Configure a unidade antes.", { motivo: "UNIDADE_SEM_CONFIGURACAO" });
        const r = await b.obterOuFalhar(tx, cx, TIPO.REGISTRO_FONTE, registroId, "Retirada do relatório");
        const ehRetirada = (x) => x.situacao === "ATIVO" && identidadeDaRetirada(x) && (x.tipoRelatorio === "SWF_SANGRIAS" || (x.tipoRelatorio === "SAIPOS_MOVIMENTOS_CAIXA" && x.dados?.natureza === "SANGRIA"));
        if (!ehRetirada(r)) falhar(CODIGO.OPERACAO_INVALIDA, "Só uma retirada ativa de um relatório de caixa do PDV pode ser desconsiderada.", { motivo: "NAO_E_RETIRADA_ATIVA" });
        const existentes = retiradasDesconsideradasDe(atual);
        const identidade = identidadeDaRetirada(r);
        const ja = existentes.find((d) => d.identidade === identidade);
        if (ja) return { repetida: true, decisao: ja };
        await b.exigirCompetenciaEditavel(tx, cx, competenciaDe(r.dataReferencia));
        let correta = null;
        if (corretaId) {
          const c = await b.obterOuFalhar(tx, cx, TIPO.REGISTRO_FONTE, corretaId, "Retirada correta");
          if (!ehRetirada(c) || c.tipoRelatorio !== r.tipoRelatorio || c.dataReferencia !== r.dataReferencia) falhar(CODIGO.OPERACAO_INVALIDA, "A retirada correta tem de ser uma retirada ativa do mesmo relatório e do mesmo dia.", { motivo: "RETIRADA_CORRETA_INVALIDA" });
          if (existentes.some((d) => d.identidade === identidadeDaRetirada(c))) falhar(CODIGO.OPERACAO_INVALIDA, "A retirada indicada como correta também está desconsiderada.", { motivo: "RETIRADA_CORRETA_DESCONSIDERADA" });
          correta = { registroId: c.id, identidade: identidadeDaRetirada(c), valorCentavos: Math.abs(c.dados?.valorAbsolutoCentavos ?? c.valorCentavos ?? 0), descricao: c.dados?.descricaoOriginal ?? c.dados?.motivoOriginal ?? null };
        }
        const decisao = {
          identidade, fonte: r.fonte, tipoRelatorio: r.tipoRelatorio, chave: r.chaveIdempotencia, registroId: r.id, importacaoId: r.importacaoId,
          data: r.dataReferencia, valorCentavos: Math.abs(r.dados?.valorAbsolutoCentavos ?? r.valorCentavos ?? 0), descricao: r.dados?.descricaoOriginal ?? r.dados?.motivoOriginal ?? null,
          chaveDaDespesa: chaveDaRetirada(r), retiradaCorreta: correta, motivo: justificativa, decididoPor: cx.usuarioId, decididoEm: b.agora(),
        };
        await b.alterar(tx, cx, TIPO.CONFIGURACAO_UNIDADE, atual, { retiradasDesconsideradas: [...existentes, decisao] }, EVENTO_HISTORICO.CONFIGURACAO, `[Retirada desconsiderada] ${justificativa}`.slice(0, 500));
        const conta = (await tx.listar(cx, TIPO.OBRIGACAO)).find((o) => o.fonte?.idExterno === decisao.chaveDaDespesa && o.situacao !== "CANCELADA") ?? null;
        return {
          repetida: false, decisao, contaLancadaAtiva: conta ? { obrigacaoId: conta.id, situacao: conta.situacao } : null,
          observacao: conta ? "Decisão registrada. A conta já lançada para esta retirada continua ativa: o estorno da baixa e o cancelamento dela são outra ação." : "Decisão registrada. Nada financeiro foi criado ou alterado.",
        };
      });
    },

    /**
     * Fechamento lido das IMAGENS do grupo (MOVA). Consolida as leituras da sessão, grava/atualiza o fechamento da frente de caixa
     * (origem MOVA_PRINT; versão nova a cada imagem que muda algo) e o envelope declarado. Fechamento digitado à mão NUNCA é
     * sobrescrito por imagem: a leitura fica só como comparação.
     */
    registrarFechamentoPorImagem(ctx, e = {}) {
      semCamposDesconhecidos(e, ["leituras"], "fechamentoPorImagem");
      if (!Array.isArray(e.leituras) || !e.leituras.length || e.leituras.length > 20) falhar(CODIGO.ENTRADA_INVALIDA, "leituras: de 1 a 20 imagens.", { campo: "leituras" });
      const { sessao, ignoradas } = consolidarSessao(e.leituras);
      const entrada = paraFechamentoManual(sessao);
      const f = validarFechamentoManual(entrada);
      return b.executar(ctx, ACAO.REGISTRAR, async (cx, tx) => {
        b.exigirNaoFutura(f.data, "data");
        await b.exigirCompetenciaEditavel(tx, cx, competenciaDe(f.data));
        const chave = chaveDoFechamento(f.data, f.caixa);
        const { data, caixa, observacao, justificativa: _j, ...resto } = f;
        const dados = { ...resto, ...calcularFechamento(f), origem: "MOVA_PRINT", registradoPor: cx.usuarioId, extraido: sessao };
        const impressao = JSON.stringify({ data, caixa, ...resto, mensagens: sessao.mensagens.map((m) => m.hashImagem).sort() });
        const existente = await tx.buscarPorChave(cx, TIPO.FECHAMENTO_CAIXA, chave);
        let fechamento;
        let efeito;
        if (existente && existente.dados?.origem !== "MOVA_PRINT") {
          return { situacao: "FECHAMENTO_MANUAL_EXISTENTE", fechamento: existente, sessao, ignoradas, envelope: null,
            mensagem: "Este caixa já tem fechamento digitado: a leitura das imagens fica só para comparação (nada foi sobrescrito)." };
        }
        if (!existente) { fechamento = await b.criar(tx, cx, TIPO.FECHAMENTO_CAIXA, { data, caixa, situacao: "REGISTRADO", dados, observacao, chaveIdempotencia: chave, impressao }); efeito = "CRIADO"; }
        else if (existente.impressao === impressao) { fechamento = existente; efeito = "REPETIDO"; }
        else {
          fechamento = await b.alterar(tx, cx, TIPO.FECHAMENTO_CAIXA, existente, { dados: { ...dados, registradoPor: existente.dados.registradoPor }, observacao, impressao, situacao: "REGISTRADO" }, EVENTO_HISTORICO.CORRECAO,
            sessao.substituicoes.length ? `Imagem corrigida no grupo: ${sessao.substituicoes.map((s) => s.campo).join(", ")}.`.slice(0, 500) : "Imagem complementar recebida no grupo.");
          efeito = "ATUALIZADO";
        }
        // Envelope declarado: só com o dinheiro lido de forma coerente (leitura DIVERGENTE no dinheiro não gera envelope).
        let envelope = null;
        const dinheiroCoerente = sessao.validacao.situacao !== SITUACAO_EXTRACAO.DIVERGENTE;
        if (dinheiroCoerente && sessao.dinheiro.contadoCentavos !== null) {
          const fundo = await fundoNaData(tx, cx, caixa, data);
          const env = envelopeDeclarado(sessao, fundo.valorCentavos);
          if (env.pelaContagemCentavos !== null) {
            envelope = await garantirEnvelope(tx, cx, { data, caixa, origem: "MOVA_PRINT", fechamentoId: fechamento.id, declaradoCentavos: env.pelaContagemCentavos, esperadoCentavos: env.esperadoCentavos, fundo, alertas: [env.alerta].filter(Boolean) });
          }
        }
        // Sangrias da sessão: registradas com destino PENDENTE (o PDV já as descontou do dinheiro esperado: não entram de novo no envelope).
        let sangria = null;
        if (Number.isInteger(sessao.dinheiro.sangriasCentavos) && sessao.dinheiro.sangriasCentavos > 0) {
          ({ sangria } = await gravarSangria(tx, cx, { chave: `sangria:fechamento:${data}:${caixa.toUpperCase()}`, data, caixa, valorCentavos: sessao.dinheiro.sangriasCentavos, origem: "MOVA_PRINT", descricao: "Total de sangrias da sessão (lido das imagens)." }));
        }
        return { situacao: efeito, fechamento, envelope, sangria, sessao, ignoradas };
      });
    },

    /** Envelope a partir de um fechamento JÁ registrado (manual): mesmo cálculo, mesma chave (um por dia × frente). */
    registrarEnvelopeDoFechamento(ctx, e = {}) {
      semCamposDesconhecidos(e, ["data", "caixa"], "envelope");
      const data = exigirData(e.data, "data");
      const caixa = exigirTexto(e.caixa, "caixa", { max: 40 });
      return b.executar(ctx, ACAO.REGISTRAR, async (cx, tx) => {
        const f = await tx.buscarPorChave(cx, TIPO.FECHAMENTO_CAIXA, chaveDoFechamento(data, caixa));
        if (!f) falhar(CODIGO.NAO_ENCONTRADO, "Não há fechamento deste caixa nesta data.");
        const contado = f.dados?.dinheiro?.informadoCentavos;
        if (!Number.isInteger(contado)) falhar(CODIGO.OPERACAO_INVALIDA, "O fechamento não informa o dinheiro contado: sem contagem não há envelope declarado.", { motivo: "SEM_CONTAGEM" });
        const fundo = await fundoNaData(tx, cx, caixa, data);
        if (fundo.valorCentavos === null) falhar(CODIGO.OPERACAO_INVALIDA, "Sem fundo fixo vigente para esta frente nesta data.", { motivo: "SEM_FUNDO_FIXO" });
        const esperado = f.dados.dinheiro.esperadoCentavos;
        return garantirEnvelope(tx, cx, {
          data, caixa, origem: f.dados.origem ?? "MANUAL", fechamentoId: f.id, fundo,
          declaradoCentavos: Math.max(contado - fundo.valorCentavos, 0), esperadoCentavos: Number.isInteger(esperado) ? Math.max(esperado - fundo.valorCentavos, 0) : null,
          alertas: contado < fundo.valorCentavos ? [`Contado abaixo do fundo fixo: recompor ${fundo.valorCentavos - contado} centavos.`] : [],
        });
      });
    },

    /** Conferência física pela gerência: o valor conferido (só ele) entra no saldo confirmado do cofre. */
    conferirEnvelope(ctx, e = {}) {
      semCamposDesconhecidos(e, ["envelopeId", "valorConferidoCentavos", "justificativa"], "conferencia");
      return b.executar(ctx, ACAO.CONFERIR_CAIXA_FISICO, async (cx, tx) => {
        const env = await b.obterOuFalhar(tx, cx, TIPO.ENVELOPE_CAIXA, e.envelopeId, "Envelope");
        const movimentos = await tx.listar(cx, TIPO.MOVIMENTO_COFRE);
        const c = validarConferencia(env, e, movimentos);
        const registro = { porUsuario: cx.usuarioId, valorCentavos: c.valorConferidoCentavos, diferencaCentavos: c.diferencaCentavos, justificativa: c.justificativa, recontagem: c.recontagem };
        return b.alterar(tx, cx, TIPO.ENVELOPE_CAIXA, env, {
          conferidoCentavos: c.valorConferidoCentavos, situacao: SITUACAO_ENVELOPE.CONFERIDO,
          dados: { ...env.dados, conferencia: registro, conferencias: [...(env.dados.conferencias ?? []), registro] },
        }, EVENTO_HISTORICO.CONCILIACAO, c.justificativa);
      });
    },

    /** Depósito (agrupado e/ou parcial). Com comprovante = COMPROVADO; sem = EM_TRÂNSITO (não pinta o dia de verde). */
    registrarDeposito(ctx, e = {}) {
      semCamposDesconhecidos(e, ["chave", "data", "valorCentavos", "envelopeIds", "alocacoes", "contaDestinoId", "documentoIds", "descricao"], "deposito");
      return movimentarCofre(ctx, TIPO_MOVIMENTO_COFRE.DEPOSITO, e);
    },

    /** Comprovante de um depósito em trânsito chega depois. */
    comprovarDeposito(ctx, e = {}) {
      semCamposDesconhecidos(e, ["movimentoId", "documentoIds"], "comprovacao");
      const documentoIds = lista(e.documentoIds, "documentoIds", 20);
      if (!documentoIds.length) falhar(CODIGO.ENTRADA_INVALIDA, "Informe o comprovante do depósito.", { campo: "documentoIds" });
      return b.executar(ctx, ACAO.CONFERIR_CAIXA_FISICO, async (cx, tx) => {
        const m = await b.obterOuFalhar(tx, cx, TIPO.MOVIMENTO_COFRE, e.movimentoId, "Depósito");
        if (m.tipo !== TIPO_MOVIMENTO_COFRE.DEPOSITO || m.situacao !== SITUACAO_MOVIMENTO_COFRE.EM_TRANSITO) falhar(CODIGO.OPERACAO_INVALIDA, "Só um depósito em trânsito recebe comprovante.", { motivo: "NAO_EM_TRANSITO" });
        await b.exigirDocumentos(tx, cx, documentoIds);
        return b.alterar(tx, cx, TIPO.MOVIMENTO_COFRE, m, { situacao: SITUACAO_MOVIMENTO_COFRE.COMPROVADO, documentoIds: [...new Set([...(m.documentoIds ?? []), ...documentoIds])], dados: { ...m.dados, comprovantePendente: false } }, EVENTO_HISTORICO.CONCILIACAO, "Comprovante do depósito anexado.");
      });
    },

    /**
     * Comprovante (arquivo) de um movimento do cofre ou da prestação de contas de uma sangria: guarda no cofre documental privado
     * (formato conferido, hash lido de volta, idempotente pelo conteúdo), vincula ao registro e, se for depósito em trânsito, o
     * confirma. Exige as permissões de enviar documento e de conferir o dinheiro físico.
     */
    async anexarComprovanteDoCaixaFisico(ctx, e = {}) {
      semCamposDesconhecidos(e, ["movimentoId", "sangriaId", "arquivo", "descricao"], "comprovante");
      if (Boolean(e.movimentoId) === Boolean(e.sangriaId)) falhar(CODIGO.ENTRADA_INVALIDA, "Informe o movimento do cofre OU a sangria.", { campo: "movimentoId" });
      const alvo = e.movimentoId ? { registroTipo: TIPO.MOVIMENTO_COFRE, registroId: e.movimentoId } : { registroTipo: TIPO.SANGRIA_CAIXA, registroId: e.sangriaId };
      const registro = await b.consultar(ctx, async (cx, tx) => {
        if (!cx.permissoes.includes(ACAO.CONFERIR_CAIXA_FISICO)) falhar(CODIGO.PERMISSAO_INSUFICIENTE, "Anexar comprovante do caixa físico exige conferir o dinheiro físico.", { acao: ACAO.CONFERIR_CAIXA_FISICO });
        return b.obterOuFalhar(tx, cx, alvo.registroTipo, alvo.registroId, e.movimentoId ? "Movimento do cofre" : "Sangria");
      });
      const envio = await evidencias.enviarEvidencia(ctx, {
        arquivo: e.arquivo, tipo: "COMPROVANTE", descricao: exigirTexto(e.descricao, "descricao", { max: 200, opcional: true }) ?? (e.movimentoId ? "Comprovante de depósito / pagamento em espécie" : "Prestação de contas da sangria"),
        competencia: competenciaDe(registro.data), vinculo: alvo,
      });
      const documentoId = envio.documento.id;
      return b.executar(ctx, ACAO.CONFERIR_CAIXA_FISICO, async (cx, tx) => {
        const atual = await b.obterOuFalhar(tx, cx, alvo.registroTipo, alvo.registroId, "Registro");
        if ((atual.documentoIds ?? []).includes(documentoId)) return { registro: atual, documentoId, repetido: true };
        const documentoIds = [...(atual.documentoIds ?? []), documentoId];
        if (alvo.registroTipo === TIPO.MOVIMENTO_COFRE) {
          if (atual.situacao === SITUACAO_MOVIMENTO_COFRE.ESTORNADO) falhar(CODIGO.OPERACAO_INVALIDA, "Movimento estornado.", { motivo: "ESTORNADO" });
          const confirma = atual.tipo === TIPO_MOVIMENTO_COFRE.DEPOSITO && atual.situacao === SITUACAO_MOVIMENTO_COFRE.EM_TRANSITO;
          const r = await b.alterar(tx, cx, TIPO.MOVIMENTO_COFRE, atual, { documentoIds, ...(confirma ? { situacao: SITUACAO_MOVIMENTO_COFRE.COMPROVADO } : {}), dados: { ...atual.dados, comprovantePendente: false } },
            EVENTO_HISTORICO.CONCILIACAO, confirma ? "Comprovante do depósito anexado: depósito confirmado." : "Comprovante anexado.");
          return { registro: r, documentoId, depositoConfirmado: confirma, repetido: false };
        }
        const r = await b.alterar(tx, cx, TIPO.SANGRIA_CAIXA, atual, { documentoIds }, EVENTO_HISTORICO.CONCILIACAO, "Prestação de contas da sangria anexada.");
        return { registro: r, documentoId, repetido: false };
      });
    },

    /**
     * Pagamento feito com dinheiro do cofre. Para conta existente, informe a baixa já feita pelo motor oficial (`liquidacaoId`):
     * aqui só se registra de qual envelope saiu o dinheiro. Sem baixa, o vínculo fica pendente (nenhuma despesa é criada).
     */
    registrarPagamentoEmEspecie(ctx, e = {}) {
      semCamposDesconhecidos(e, ["chave", "data", "valorCentavos", "envelopeIds", "alocacoes", "liquidacaoId", "documentoIds", "descricao"], "pagamentoEmEspecie");
      return movimentarCofre(ctx, TIPO_MOVIMENTO_COFRE.PAGAMENTO_EM_ESPECIE, e);
    },

    /** Estorno de depósito/pagamento lançado errado: o dinheiro volta a ficar disponível no envelope. */
    estornarMovimentoDoCofre(ctx, e = {}) {
      semCamposDesconhecidos(e, ["movimentoId", "justificativa"], "estorno");
      const justificativa = exigirTexto(e.justificativa, "justificativa", { max: 500 });
      return b.executar(ctx, ACAO.CONFERIR_CAIXA_FISICO, async (cx, tx) => {
        const m = await b.obterOuFalhar(tx, cx, TIPO.MOVIMENTO_COFRE, e.movimentoId, "Movimento do cofre");
        if (m.situacao === SITUACAO_MOVIMENTO_COFRE.ESTORNADO) return m;
        return b.alterar(tx, cx, TIPO.MOVIMENTO_COFRE, m, { situacao: SITUACAO_MOVIMENTO_COFRE.ESTORNADO }, EVENTO_HISTORICO.ESTORNO, justificativa);
      });
    },

    /** Registra uma sangria (manual, do fechamento digitado ou de uma linha do relatório do PDV) sempre com destino PENDENTE. */
    registrarSangria(ctx, e = {}) {
      semCamposDesconhecidos(e, ["chave", "data", "caixa", "valorCentavos", "origem", "registroFonteId", "descricao", "documentoIds"], "sangria");
      const chave = exigirChave(e.chave);
      const documentoIds = lista(e.documentoIds, "documentoIds", 20);
      return b.executar(ctx, ACAO.REGISTRAR, async (cx, tx) => {
        b.exigirNaoFutura(exigirData(e.data, "data"), "data");
        if (e.registroFonteId) await b.obterOuFalhar(tx, cx, TIPO.REGISTRO_FONTE, e.registroFonteId, "Linha do relatório");
        return gravarSangria(tx, cx, { ...e, chave, documentoIds });
      });
    },

    /**
     * Sangrias de um relatório do PDV já importado (SAIPOS "Movimentações de Frente de Caixa" ou SWF "Sangrias"): cada retirada vira
     * uma sangria com destino PENDENTE (regra confirmada em 02/12/2026: sangria NÃO é despesa automática). Reimportar não duplica;
     * linha corrigida substitui a pendente. A sugestão do SWF (regras por motivo) fica só como SUGESTÃO para quem classificar.
     * O relatório não informa a frente de caixa: fica "NAO_IDENTIFICADA" (nunca inventada).
     */
    registrarSangriasDoRelatorio(ctx, e = {}) {
      semCamposDesconhecidos(e, ["importacaoId"], "sangriasDoRelatorio");
      return b.executar(ctx, ACAO.REGISTRAR, async (cx, tx) => {
        const imp = await b.obterOuFalhar(tx, cx, TIPO.IMPORTACAO, e.importacaoId, "Importação");
        if (!["SAIPOS_MOVIMENTOS_CAIXA", "SWF_SANGRIAS"].includes(imp.tipoRelatorio)) falhar(CODIGO.OPERACAO_INVALIDA, "Só relatórios de sangrias/movimentações de caixa.", { motivo: "RELATORIO_SEM_SANGRIAS" });
        const registros = (await tx.listar(cx, TIPO.REGISTRO_FONTE, { onde: { importacaoId: imp.id } })).filter((r) => r.situacao === "ATIVO");
        const retiradas = imp.tipoRelatorio === "SAIPOS_MOVIMENTOS_CAIXA" ? registros.filter((r) => r.dados?.natureza === "SANGRIA" && r.dados?.considerar) : registros;
        const resultado = { registradas: 0, repetidas: 0, substituidas: 0, divergentes: 0, ignoradas: registros.length - retiradas.length, jaLancadasComoDespesa: 0, desconsideradas: 0 };
        // 04/12: linha DESCONSIDERADA por decisão (ex.: valor digitado errado no PDV) nunca vira sangria — nem numa reimportação.
        const desconsideradas = await desconsideradasDaUnidade(tx, cx);
        // 03/12: retirada que o fluxo antigo já lançou como DESPESA paga (conta ativa com a fonte da retirada) NÃO vira sangria também — seria
        // o mesmo dinheiro duas vezes. Só depois de estornar a baixa e cancelar essa conta (histórico preservado) a retirada entra aqui, pendente.
        const despesasAtivas = new Set((await tx.listar(cx, TIPO.OBRIGACAO)).filter((o) => o.situacao !== "CANCELADA" && String(o.fonte?.idExterno ?? "").startsWith("sangria:")).map((o) => o.fonte.idExterno));
        for (const r of retiradas) {
          const valor = Math.abs(r.dados?.valorAbsolutoCentavos ?? r.valorCentavos ?? 0);
          if (!valor) { resultado.ignoradas += 1; continue; }
          if (estaDesconsiderada(desconsideradas, r)) { resultado.desconsideradas += 1; continue; }
          if (r.chaveIdempotencia && despesasAtivas.has(chaveDaRetirada(r))) { resultado.jaLancadasComoDespesa += 1; continue; }
          const sugestao = imp.tipoRelatorio === "SWF_SANGRIAS" ? { natureza: r.dados?.naturezaSugerida ?? null, categoria: r.dados?.categoriaSugerida ?? null, motivo: r.dados?.motivoDaSugestao ?? r.dados?.naturezaMotivo ?? null } : { natureza: r.dados?.natureza ?? null, motivo: r.dados?.naturezaMotivo ?? null };
          const g = await gravarSangria(tx, cx, {
            chave: `sangria:pdv:${r.chaveIdempotencia ?? r.id}`.slice(0, 380), data: r.dataReferencia, caixa: r.dados?.caixa ? String(r.dados.caixa) : "NAO_IDENTIFICADA",
            valorCentavos: valor, origem: "RELATORIO_PDV", registroFonteId: r.id, descricao: r.dados?.descricaoOriginal ?? r.dados?.motivoOriginal ?? null,
            // 03/12 (ensaio da 0038): a sugestão nasce JUNTO com a sangria. Antes era um UPDATE logo depois da inclusão — e a política do banco só
            // deixa classificar quem confere o caixa físico: quem só REGISTRA (todos os usuários de hoje) via a importação confirmada e as sangrias perdidas.
            sugestao: sugestao.natureza ? sugestao : null,
          });
          if (g.repetida) resultado.repetidas += 1; else if (g.divergente) resultado.divergentes += 1; else resultado.registradas += 1;
          resultado.substituidas += g.substituidas ?? 0;
        }
        // Retirada que SUMIU do relatório mais novo do mesmo período (registro de origem substituído e não reapresentado): a sangria
        // NUNCA é cancelada sozinha (ausência não é exclusão); ganha um alerta para a gerência conferir.
        const substituidos = new Set((await tx.listar(cx, TIPO.REGISTRO_FONTE, { onde: { tipoRelatorio: imp.tipoRelatorio, situacao: "SUBSTITUIDO" } })).map((r) => r.id));
        const reapresentadas = new Set(retiradas.map((r) => `sangria:pdv:${r.chaveIdempotencia ?? r.id}`.slice(0, 380)));
        resultado.ausentesNoRelatorio = 0;
        const doPeriodo = (d) => (!imp.periodoInicio || d >= imp.periodoInicio) && (!imp.periodoFim || d <= imp.periodoFim);
        for (const x of await tx.listar(cx, TIPO.SANGRIA_CAIXA, { predicado: (y) => y.origem === "RELATORIO_PDV" && y.destino !== "CANCELADA" && substituidos.has(y.registroFonteId) && doPeriodo(y.data) })) {
          if (reapresentadas.has(x.dados?.chaveBase) || x.dados?.ausenteNoRelatorio) continue;
          await b.alterar(tx, cx, TIPO.SANGRIA_CAIXA, x, { dados: { ...x.dados, ausenteNoRelatorio: imp.id, alertas: [...(x.dados?.alertas ?? []), "A retirada não aparece no relatório mais recente deste período: confira se foi excluída na origem (nada foi cancelado)."] } },
            EVENTO_HISTORICO.CORRECAO, "Retirada ausente no relatório mais recente.");
          resultado.ausentesNoRelatorio += 1;
        }
        return resultado;
      });
    },

    /**
     * Classifica (ou reclassifica) o destino de uma sangria. Só vínculos: lançamento de despesa JÁ registrado, baixa do motor oficial,
     * envelope, comprovantes. Uma baixa/lançamento justifica UMA sangria só. Histórico completo de classificações.
     */
    classificarSangria(ctx, e = {}) {
      semCamposDesconhecidos(e, ["sangriaId", "destino", "lancamentoId", "liquidacaoId", "envelopeId", "documentoIds", "justificativa"], "classificacao");
      const documentoIds = lista(e.documentoIds, "documentoIds", 20);
      return b.executar(ctx, ACAO.CONFERIR_CAIXA_FISICO, async (cx, tx) => {
        const s = await b.obterOuFalhar(tx, cx, TIPO.SANGRIA_CAIXA, e.sangriaId, "Sangria");
        if (s.destino === "CANCELADA") falhar(CODIGO.OPERACAO_INVALIDA, "Sangria cancelada.", { motivo: "SANGRIA_CANCELADA" });
        let obrigacaoId = null;
        if (e.liquidacaoId) {
          const liq = await b.obterOuFalhar(tx, cx, TIPO.LIQUIDACAO, e.liquidacaoId, "Baixa da conta");
          if (liq.situacao === "ESTORNADA") falhar(CODIGO.OPERACAO_INVALIDA, "Esta baixa foi estornada.", { motivo: "BAIXA_ESTORNADA" });
          obrigacaoId = liq.alvoTipo === TIPO.OBRIGACAO ? liq.alvoId : null;
          if (!obrigacaoId) falhar(CODIGO.OPERACAO_INVALIDA, "A baixa informada não é de uma conta a pagar.", { motivo: "BAIXA_SEM_CONTA" });
        }
        const d = validarDestinoDeSangria({ destino: e.destino, liquidacaoId: e.liquidacaoId ?? null, obrigacaoId, envelopeId: e.envelopeId ?? null, lancamentoId: e.lancamentoId ?? null, justificativa: e.justificativa ?? null });
        if (d.lancamentoId) {
          const l = await b.obterOuFalhar(tx, cx, TIPO.LANCAMENTO, d.lancamentoId, "Lançamento da despesa");
          if (l.natureza && l.natureza !== "DESPESA") falhar(CODIGO.OPERACAO_INVALIDA, "O lançamento informado não é uma despesa.", { motivo: "NAO_E_DESPESA" });
        }
        if (d.envelopeId) await b.obterOuFalhar(tx, cx, TIPO.ENVELOPE_CAIXA, d.envelopeId, "Envelope");
        const outras = await tx.listar(cx, TIPO.SANGRIA_CAIXA, { predicado: (x) => x.id !== s.id && x.destino !== "CANCELADA" });
        if (d.lancamentoId && outras.some((x) => x.lancamentoId === d.lancamentoId)) falhar(CODIGO.OPERACAO_INVALIDA, "Este lançamento já justifica outra sangria.", { motivo: "LANCAMENTO_JA_VINCULADO" });
        if (d.liquidacaoId && outras.some((x) => x.liquidacaoId === d.liquidacaoId)) falhar(CODIGO.OPERACAO_INVALIDA, "Esta baixa já justifica outra sangria.", { motivo: "BAIXA_JA_VINCULADA" });
        if (documentoIds.length) await b.exigirDocumentos(tx, cx, documentoIds);
        const registro = { destino: d.destino, porUsuario: cx.usuarioId, em: b.agora(), justificativa: d.justificativa };
        return b.alterar(tx, cx, TIPO.SANGRIA_CAIXA, s, {
          destino: d.destino, lancamentoId: d.lancamentoId, liquidacaoId: d.liquidacaoId, obrigacaoId: d.obrigacaoId, envelopeId: d.envelopeId,
          documentoIds: [...new Set([...(s.documentoIds ?? []), ...documentoIds])],
          dados: { ...s.dados, classificacoes: [...(s.dados.classificacoes ?? []), registro] },
        }, EVENTO_HISTORICO.CONCILIACAO, d.justificativa ?? `Sangria classificada: ${ROTULO_DESTINO_SANGRIA[d.destino]}.`);
      });
    },

    /**
     * 04/12 — CORREÇÃO INDIVIDUAL de uma retirada que o fluxo antigo lançou como DESPESA paga pelo caixa da loja (decisão do usuário):
     * a saída física do dinheiro aconteceu e FICA (não volta para a gaveta); só a classificação muda. Numa só transação:
     *  1. estorna a BAIXA da conta (a saída de caixa continua válida, agora sem conta: destino a identificar);
     *  2. cancela a conta e o lançamento de despesa (histórico preservado; a DRE deixa de ter a despesa);
     *  3. registra a sangria PENDENTE (destino não identificado; nada de cofre presumido), ligada à linha do relatório oficial e,
     *     em `dados.vinculos`, à saída preservada, à conta cancelada e à baixa estornada.
     * Uma conta por chamada (aprovação individual). Repetir devolve a mesma sangria. Qualquer recusa desfaz tudo.
     */
    converterDespesaEmSangria(ctx, e = {}) {
      semCamposDesconhecidos(e, ["obrigacaoId", "justificativa", "confirmar"], "despesaParaSangria");
      const obrigacaoId = exigirUuid(e.obrigacaoId, "obrigacaoId");
      const justificativa = exigirTexto(e.justificativa, "justificativa", { max: 500 });
      if (justificativa.trim().length < 10) falhar(CODIGO.ENTRADA_INVALIDA, "Explique a correção (mínimo 10 caracteres).", { campo: "justificativa" });
      return b.executar(ctx, ACAO.CANCELAR, async (cx, tx) => {
        if (e.confirmar !== true) falhar(CODIGO.CONFIRMACAO_EXIGIDA, "Confira a retirada e confirme a correção.");
        await tx.travar(cx, `obrigacao:${obrigacaoId}`, "EXCLUSIVA");
        const conta = await b.obterOuFalhar(tx, cx, TIPO.OBRIGACAO, obrigacaoId, "Conta");
        const fonte = String(conta.fonte?.idExterno ?? "");
        if (!fonte.startsWith("sangria:")) falhar(CODIGO.OPERACAO_INVALIDA, "Esta conta não veio de uma retirada do relatório de caixa.", { motivo: "CONTA_NAO_E_RETIRADA" });
        const registros = (await tx.listar(cx, TIPO.REGISTRO_FONTE, { onde: { tipoRelatorio: "SAIPOS_MOVIMENTOS_CAIXA" } }))
          .filter((r) => r.situacao === "ATIVO" && r.chaveIdempotencia && chaveDaRetirada(r) === fonte);
        if (registros.length !== 1) falhar(CODIGO.OPERACAO_INVALIDA, "A linha do relatório oficial desta retirada não foi encontrada (ou não é única).", { motivo: "RETIRADA_SEM_REGISTRO_OFICIAL", encontrados: registros.length });
        const r = registros[0];
        const chave = `sangria:pdv:${r.chaveIdempotencia}`.slice(0, 380);
        if (conta.situacao === "CANCELADA") {
          const feita = (await tx.listar(cx, TIPO.SANGRIA_CAIXA, { predicado: (x) => x.dados?.chaveBase === chave && x.destino !== "CANCELADA" && x.dados?.vinculos?.contaCancelada === conta.id }))[0];
          if (feita) return { repetida: true, sangriaId: feita.id, obrigacaoId: conta.id, valorCentavos: feita.valorCentavos, saidaPreservadaId: feita.dados.vinculos.saidaPreservada };
          falhar(CODIGO.OPERACAO_INVALIDA, "Esta conta já está cancelada.", { motivo: "CONTA_JA_CANCELADA" });
        }
        const valor = Math.abs(r.dados?.valorAbsolutoCentavos ?? r.valorCentavos ?? 0);
        const liqs = (await tx.listar(cx, TIPO.LIQUIDACAO, { predicado: (l) => l.alvoTipo === ALVO_LIQUIDACAO.OBRIGACAO && l.alvoId === conta.id }))
          .filter((l) => l.situacao !== SITUACAO_LIQUIDACAO.ESTORNADA && l.valorCentavos - (l.estornadoCentavos ?? 0) > 0);
        if (liqs.length !== 1 || !liqs[0].movimentacaoId) falhar(CODIGO.OPERACAO_INVALIDA, "A conta precisa ter exatamente um pagamento com saída de caixa.", { motivo: "PAGAMENTO_NAO_UNICO", pagamentos: liqs.length });
        const liq = liqs[0];
        if (liq.origemDoVinculo) falhar(CODIGO.OPERACAO_INVALIDA, "Este pagamento veio do extrato ou de comprovante: não é uma retirada do caixa da loja.", { motivo: "PAGAMENTO_NAO_MANUAL" });
        await tx.travar(cx, `movimentacao:${liq.movimentacaoId}`, "EXCLUSIVA");
        const mov = await b.obterOuFalhar(tx, cx, TIPO.MOVIMENTACAO, liq.movimentacaoId, "Saída");
        const contaDoCaixa = mov.contaId ? await tx.obter(cx, TIPO.CONTA, mov.contaId) : null;
        if (contaDoCaixa?.tipo !== "CAIXA_FISICO" || mov.sentido !== SENTIDO.SAIDA || mov.situacao !== "VALIDA") falhar(CODIGO.OPERACAO_INVALIDA, "A saída desta conta não é do caixa físico da loja.", { motivo: "SAIDA_FORA_DO_CAIXA" });
        if (mov.valorCentavos !== valor || conta.valorBaseCentavos !== valor || liq.valorCentavos !== valor) falhar(CODIGO.OPERACAO_INVALIDA, "Valores da retirada, da conta e da saída não batem.", { motivo: "VALOR_DIVERGENTE" });
        const outras = (await tx.listar(cx, TIPO.LIQUIDACAO, { predicado: (l) => l.movimentacaoId === mov.id && l.id !== liq.id && l.situacao !== SITUACAO_LIQUIDACAO.ESTORNADA }));
        if (outras.length) falhar(CODIGO.OPERACAO_INVALIDA, "A mesma saída pagou outras contas: corrija pela tela do pagamento.", { motivo: "SAIDA_COMPARTILHADA" });
        const motivo = `[Retirada não é despesa] ${justificativa}`.slice(0, 500);
        const bt = baseNaTransacao(b, tx, cx);
        const estorno = await operacoesDeCaixa(bt).estornarLiquidacao(cx, { liquidacaoId: liq.id, justificativa: motivo });
        await operacoesEconomicas(bt).cancelarObrigacao(cx, { obrigacaoId: conta.id, justificativa: motivo });
        const g = await gravarSangria(tx, cx, {
          chave, data: r.dataReferencia, caixa: r.dados?.caixa ? String(r.dados.caixa) : "NAO_IDENTIFICADA", valorCentavos: valor, origem: "RELATORIO_PDV",
          registroFonteId: r.id, descricao: r.dados?.descricaoOriginal ?? null,
          sugestao: r.dados?.natureza ? { natureza: r.dados.natureza, motivo: r.dados?.naturezaMotivo ?? null } : null,
          vinculos: { saidaPreservada: mov.id, contaCancelada: conta.id, lancamentoCancelado: conta.lancamentoId ?? null, baixaEstornada: liq.id, estornoId: estorno.estorno?.id ?? null, justificativa },
        });
        if (g.repetida || g.divergente) falhar(CODIGO.OPERACAO_INVALIDA, "Já existe uma sangria ativa para esta retirada: confira antes de corrigir.", { motivo: "SANGRIA_JA_EXISTE" });
        return { repetida: false, sangriaId: g.sangria.id, obrigacaoId: conta.id, valorCentavos: valor, saidaPreservadaId: mov.id, baixaEstornadaId: liq.id };
      });
    },

    /** Cancela uma sangria registrada por engano (com justificativa; nunca apaga). */
    cancelarSangria(ctx, e = {}) {
      semCamposDesconhecidos(e, ["sangriaId", "justificativa"], "cancelamento");
      const justificativa = exigirTexto(e.justificativa, "justificativa", { max: 500 });
      return b.executar(ctx, ACAO.CONFERIR_CAIXA_FISICO, async (cx, tx) => {
        const s = await b.obterOuFalhar(tx, cx, TIPO.SANGRIA_CAIXA, e.sangriaId, "Sangria");
        if (s.destino === "CANCELADA") return s;
        return b.alterar(tx, cx, TIPO.SANGRIA_CAIXA, s, { destino: "CANCELADA", dados: { ...s.dados, canceladaPor: cx.usuarioId } }, EVENTO_HISTORICO.ESTORNO, justificativa);
      });
    },

    /** Calendário do dinheiro físico + posição do cofre + detalhe de cada dia (vendas em dinheiro e sangrias do fechamento). */
    consultarCaixaFisico(ctx, e = {}) {
      semCamposDesconhecidos(e, ["periodoInicio", "periodoFim"], "consulta");
      const inicio = exigirData(e.periodoInicio, "periodoInicio");
      const fim = exigirData(e.periodoFim, "periodoFim");
      if (fim < inicio) falhar(CODIGO.ENTRADA_INVALIDA, "periodoFim antes de periodoInicio.");
      if ((Date.parse(fim) - Date.parse(inicio)) / 86_400_000 > 92) falhar(CODIGO.ENTRADA_INVALIDA, "Período de até 93 dias.");
      return b.consultar(ctx, async (cx, tx) => {
        const { envelopes, movimentos } = await envelopesEMovimentos(tx, cx);
        const dias = await diasDeFechamento(tx, cx, inicio, fim);
        const sangrias = (await tx.listar(cx, TIPO.SANGRIA_CAIXA)).filter((x) => x.data >= inicio && x.data <= fim);
        const cfg = await configuracao(tx, cx);
        const porDia = new Map(dias.map((d) => {
          const x = d.dinheiroDoDia;
          return [d.data, {
            vendasEmDinheiroCentavos: x?.vendasEmDinheiroCentavos ?? null, sangriasCentavos: x?.retiradasCentavos ?? null, reforcosCentavos: x?.reforcosCentavos ?? null,
            // Valores do PDV, sem recálculo: o esperado já desconta as sangrias (o envelope nunca as desconta de novo).
            dinheiro: x ? { aberturaCentavos: x.aberturaCentavos, origemDaAbertura: x.origemDaAbertura, transferenciasCentavos: x.transferenciasCentavos, esperadoCentavos: x.esperadoCentavos, informadoCentavos: x.informadoCentavos, diferencaCentavos: x.diferencaCentavos, situacao: x.situacao } : null,
            fechamentos: d.fechamentos.map((f) => ({ id: f.id, caixa: f.caixa, origem: f.dados?.origem ?? "MANUAL", registradoPor: f.dados?.registradoPor ?? null, mensagens: f.dados?.extraido?.mensagens?.length ?? null, situacaoLeitura: f.dados?.extraido?.validacao?.situacao ?? null })),
          }];
        }));
        for (const sg of sangrias) if (!porDia.has(sg.data)) porDia.set(sg.data, { vendasEmDinheiroCentavos: null, sangriasCentavos: null, reforcosCentavos: null, dinheiro: null, fechamentos: [] });
        const sangriasDoDia = (data) => sangrias.filter((x) => x.data === data);
        for (const [data, info] of porDia) {
          const lista = sangriasDoDia(data);
          const porCaixa = new Map();
          for (const x of lista.filter((y) => y.destino !== "CANCELADA")) { const k = x.caixa; porCaixa.set(k, new Set([...(porCaixa.get(k) ?? []), x.origem === "RELATORIO_PDV" ? "LINHA" : "TOTAL"])); }
          info.sangrias = {
            ...resumoDeSangrias(lista),
            itens: lista.map((x) => ({ id: x.id, caixa: x.caixa, valorCentavos: x.valorCentavos, origem: x.origem, destino: x.destino, rotuloDestino: ROTULO_DESTINO_SANGRIA[x.destino], descricao: x.descricao, documentoIds: x.documentoIds, lancamentoId: x.lancamentoId, liquidacaoId: x.liquidacaoId, envelopeId: x.envelopeId, classificacoes: x.dados?.classificacoes ?? [], alertas: x.dados?.alertas ?? [] })),
            // Total da sessão (imagem/fechamento) e linhas do relatório do PDV na MESMA frente: são a mesma retirada vista duas vezes.
            // O relatório do PDV não informa a frente ("NAO_IDENTIFICADA"): a linha dele pode ser a mesma retirada do total de QUALQUER frente.
            possivelDuplicidade: [...porCaixa.values()].some((t) => t.size > 1)
              || (porCaixa.get("NAO_IDENTIFICADA")?.has("LINHA") === true && [...porCaixa.entries()].some(([k, t]) => k !== "NAO_IDENTIFICADA" && t.has("TOTAL"))),
          };
        }
        const doPeriodo = envelopes.filter((x) => x.data >= inicio && x.data <= fim);
        const pendentes = (await tx.listar(cx, TIPO.SANGRIA_CAIXA)).filter((x) => x.destino === DESTINO_SANGRIA.SANGRIA_DESTINO_NAO_IDENTIFICADO);
        return {
          fundosFixos: { vigentes: fundosDe(cfg), legadoCentavos: Number.isInteger(cfg?.fundoFixoCaixaCentavos) ? cfg.fundoFixoCaixaCentavos : null },
          sangriasPendentes: { quantidade: pendentes.length, totalCentavos: pendentes.reduce((t, x) => t + x.valorCentavos, 0) },
          ...calendarioDoCaixaFisico({ inicio, fim, envelopes: doPeriodo, movimentos, porDia }),
          cofre: posicaoDoCofre(envelopes, movimentos),
          movimentos: movimentos.filter((m) => m.data >= inicio && m.data <= fim || m.situacao === SITUACAO_MOVIMENTO_COFRE.EM_TRANSITO).map((m) => ({ id: m.id, tipo: m.tipo, data: m.data, valorCentavos: m.valorCentavos, situacao: m.situacao, alocacoes: m.alocacoes, descricao: m.descricao, documentoIds: m.documentoIds ?? [], liquidacaoId: m.liquidacaoId, registradoPor: m.criadoPor ?? null, vinculoPendente: m.dados?.vinculoPendente ?? false, comprovantePendente: m.dados?.comprovantePendente ?? false })),
          observacao: "As vendas em dinheiro entram no faturamento normalmente; o que fica fora da DRE é só o dinheiro mudando de lugar (frente de caixa → envelope → cofre → banco, reforços e fundo fixo). Vermelho = à conferir; amarelo = conferido; verde = depósito comprovado do valor destinado ao banco.",
        };
      });
    },
  };
}
