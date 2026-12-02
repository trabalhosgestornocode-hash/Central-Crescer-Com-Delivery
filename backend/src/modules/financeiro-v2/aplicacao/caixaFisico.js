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
import { EVENTO_HISTORICO, TIPO } from "../dominio/catalogos.js";
import { ACAO } from "../dominio/contexto.js";
import { competenciaDe, exigirData } from "../dominio/tempo.js";
import { exigirTexto, semCamposDesconhecidos } from "../dominio/validacao.js";
import { calcularFechamento, validarFechamentoManual } from "../dominio/fechamentoManual.js";
import { SITUACAO_EXTRACAO, consolidarSessao, envelopeDeclarado, paraFechamentoManual } from "../dominio/fechamentoPorImagem.js";
import {
  SITUACAO_ENVELOPE, SITUACAO_MOVIMENTO_COFRE, TIPO_MOVIMENTO_COFRE, calendarioDoCaixaFisico, estadoDoEnvelope, fundoFixoVigente,
  planejarAlocacao, posicaoDoCofre, validarConferencia, validarNovoFundoFixo,
} from "../dominio/caixaFisico.js";
import { diasDeFechamento } from "./fechamentoManual.js";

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

export function operacoesDeCaixaFisico(b) {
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
        return { situacao: efeito, fechamento, envelope, sessao, ignoradas };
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
        const porDia = new Map(dias.map((d) => [d.data, {
          vendasEmDinheiroCentavos: d.dinheiroDoDia?.vendasEmDinheiroCentavos ?? null, sangriasCentavos: d.dinheiroDoDia?.retiradasCentavos ?? null, reforcosCentavos: d.dinheiroDoDia?.reforcosCentavos ?? null,
        }]));
        const doPeriodo = envelopes.filter((x) => x.data >= inicio && x.data <= fim);
        return {
          ...calendarioDoCaixaFisico({ inicio, fim, envelopes: doPeriodo, movimentos, porDia }),
          cofre: posicaoDoCofre(envelopes, movimentos),
          movimentos: movimentos.filter((m) => m.data >= inicio && m.data <= fim).map((m) => ({ id: m.id, tipo: m.tipo, data: m.data, valorCentavos: m.valorCentavos, situacao: m.situacao, alocacoes: m.alocacoes, descricao: m.descricao, vinculoPendente: m.dados?.vinculoPendente ?? false, comprovantePendente: m.dados?.comprovantePendente ?? false })),
          observacao: "Dinheiro físico é patrimonial: envelope, cofre e depósito não entram na DRE. Vermelho = à conferir; amarelo = conferido; verde = depósito comprovado do valor destinado ao banco.",
        };
      });
    },
  };
}
