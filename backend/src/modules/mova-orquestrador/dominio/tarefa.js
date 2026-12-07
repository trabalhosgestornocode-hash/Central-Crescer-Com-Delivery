// MOVA 3.0 · Fase 2 — TAREFA: a unidade de RESPONSABILIDADE do orquestrador (pura, sem I/O).
//
// Uma tarefa é "alguém pediu X e a MOVA assumiu acompanhar até um resultado verificável". Ela NÃO é a mensagem, NÃO é a proposta e NÃO é a operação:
//   • uma mensagem pode gerar várias tarefas e uma tarefa pode receber várias mensagens/documentos (vínculos); nem toda mensagem vira tarefa;
//   • criar uma PROPOSTA não executa nada (estado PROPOSTA_PRONTA); responder não conclui; processar um documento não o aprova;
//   • registrar uma baixa NÃO prova a liquidação bancária (EXECUTADA_A_VERIFICAR até haver conciliação ou decisão humana);
//   • só se CONCLUI com resultado verificável e só se ENCERRA com decisão formal + evidência; nada desaparece por expiração (não há prazo de validade).
// Este módulo só descreve estados, transições e regras. Persistência e modos de operação ficam em outras camadas; o motor financeiro não é tocado.
import { createHash } from "node:crypto";

export const MODO = Object.freeze({ DESLIGADO: "DESLIGADO", OBSERVAR: "OBSERVAR", PROPOR: "PROPOR", EXECUTAR: "EXECUTAR" });
/** EXECUTAR é uma capacidade futura: nesta fase NÃO está disponível para nenhuma ação operacional nova. */
export const MODOS_DISPONIVEIS = Object.freeze([MODO.DESLIGADO, MODO.OBSERVAR, MODO.PROPOR]);

export const ESTADO = Object.freeze({
  NOVA: "NOVA",
  AGUARDANDO_INFORMACAO: "AGUARDANDO_INFORMACAO",       // a MOVA fez uma pergunta e espera a resposta da pessoa
  AGUARDANDO_DOCUMENTO: "AGUARDANDO_DOCUMENTO",         // falta comprovante/nota/boleto legível
  AGUARDANDO_EXTRATO: "AGUARDANDO_EXTRATO",             // falta o extrato para provar o pagamento (identificador da transação, conciliação)
  EM_ANALISE: "EM_ANALISE",                             // a MOVA (ou a reavaliação) está confrontando evidências
  AGUARDANDO_DECISAO_HUMANA: "AGUARDANDO_DECISAO_HUMANA",
  PROPOSTA_PRONTA: "PROPOSTA_PRONTA",                   // há proposta; NADA foi executado
  EXECUTADA_A_VERIFICAR: "EXECUTADA_A_VERIFICAR",       // o motor registrou a operação; falta o resultado verificável (liquidação/conciliação)
  BLOQUEADA: "BLOQUEADA",                               // trava de segurança (duplicidade, política, estorno…) — não some sozinha
  CONCLUIDA: "CONCLUIDA",                               // terminal: resultado VERIFICÁVEL
  ENCERRADA: "ENCERRADA",                               // terminal: decisão FORMAL (obsoleta, duplicada, resolvida manualmente, recusada…)
});
export const TERMINAIS = Object.freeze([ESTADO.CONCLUIDA, ESTADO.ENCERRADA]);
const ABERTOS_DE_ESPERA = [ESTADO.AGUARDANDO_INFORMACAO, ESTADO.AGUARDANDO_DOCUMENTO, ESTADO.AGUARDANDO_EXTRATO];
const NAO_TERMINAIS = Object.values(ESTADO).filter((e) => !TERMINAIS.includes(e));

const T = (...x) => Object.freeze(x);
/** Transições permitidas (de → para). Qualquer outra é recusada. Reabrir um terminal é uma transição própria, com motivo e evidência nova. */
export const TRANSICOES = Object.freeze({
  [ESTADO.NOVA]: T(...ABERTOS_DE_ESPERA, ESTADO.EM_ANALISE, ESTADO.AGUARDANDO_DECISAO_HUMANA, ESTADO.PROPOSTA_PRONTA, ESTADO.BLOQUEADA, ESTADO.ENCERRADA),
  [ESTADO.AGUARDANDO_INFORMACAO]: T(ESTADO.AGUARDANDO_DOCUMENTO, ESTADO.AGUARDANDO_EXTRATO, ESTADO.EM_ANALISE, ESTADO.AGUARDANDO_DECISAO_HUMANA, ESTADO.PROPOSTA_PRONTA, ESTADO.BLOQUEADA, ESTADO.ENCERRADA),
  [ESTADO.AGUARDANDO_DOCUMENTO]: T(ESTADO.AGUARDANDO_INFORMACAO, ESTADO.AGUARDANDO_EXTRATO, ESTADO.EM_ANALISE, ESTADO.AGUARDANDO_DECISAO_HUMANA, ESTADO.PROPOSTA_PRONTA, ESTADO.BLOQUEADA, ESTADO.ENCERRADA),
  [ESTADO.AGUARDANDO_EXTRATO]: T(ESTADO.AGUARDANDO_INFORMACAO, ESTADO.AGUARDANDO_DOCUMENTO, ESTADO.EM_ANALISE, ESTADO.AGUARDANDO_DECISAO_HUMANA, ESTADO.PROPOSTA_PRONTA, ESTADO.BLOQUEADA, ESTADO.ENCERRADA),
  [ESTADO.EM_ANALISE]: T(...ABERTOS_DE_ESPERA, ESTADO.AGUARDANDO_DECISAO_HUMANA, ESTADO.PROPOSTA_PRONTA, ESTADO.BLOQUEADA, ESTADO.ENCERRADA),
  [ESTADO.AGUARDANDO_DECISAO_HUMANA]: T(ESTADO.EM_ANALISE, ESTADO.PROPOSTA_PRONTA, ESTADO.BLOQUEADA, ESTADO.ENCERRADA),
  [ESTADO.PROPOSTA_PRONTA]: T(ESTADO.EXECUTADA_A_VERIFICAR, ESTADO.AGUARDANDO_DECISAO_HUMANA, ESTADO.EM_ANALISE, ESTADO.BLOQUEADA, ESTADO.ENCERRADA),
  [ESTADO.EXECUTADA_A_VERIFICAR]: T(ESTADO.CONCLUIDA, ESTADO.AGUARDANDO_EXTRATO, ESTADO.EM_ANALISE, ESTADO.BLOQUEADA),
  [ESTADO.BLOQUEADA]: T(ESTADO.EM_ANALISE, ESTADO.AGUARDANDO_DECISAO_HUMANA, ESTADO.ENCERRADA),
  [ESTADO.CONCLUIDA]: T(ESTADO.EM_ANALISE),   // só por REABERTURA (ex.: estorno descoberto depois)
  [ESTADO.ENCERRADA]: T(ESTADO.EM_ANALISE),   // só por REABERTURA (ex.: a "resolução manual" era outra conta)
});

export const ORIGEM = Object.freeze({ MENSAGEM: "MENSAGEM", DOCUMENTO: "DOCUMENTO", ROTINA: "ROTINA", CENTRAL: "CENTRAL", REAVALIACAO: "REAVALIACAO" });
export const VINCULO = Object.freeze({
  MENSAGEM: "MENSAGEM", DOCUMENTO: "DOCUMENTO", PERGUNTA: "PERGUNTA", RESPOSTA: "RESPOSTA", PROPOSTA: "PROPOSTA", OPERACAO: "OPERACAO",
  OBRIGACAO: "OBRIGACAO", MOVIMENTACAO: "MOVIMENTACAO", EVIDENCIA: "EVIDENCIA",
});
export const PAPEL = Object.freeze({ ORIGEM: "ORIGEM", COMPLEMENTO: "COMPLEMENTO", PERGUNTA: "PERGUNTA", RESPOSTA: "RESPOSTA", EVIDENCIA: "EVIDENCIA", RESULTADO: "RESULTADO" });
export const RESPONSAVEL = Object.freeze({ PESSOA: "PESSOA", GESTOR: "GESTOR", SISTEMA: "SISTEMA" });
export const DECISAO = Object.freeze({
  OBSOLETA: "OBSOLETA", DUPLICADA: "DUPLICADA", RESOLVIDA_MANUALMENTE: "RESOLVIDA_MANUALMENTE", RECUSADA: "RECUSADA",
  NAO_FINANCEIRA: "NAO_FINANCEIRA", CANCELADA_PELO_SOLICITANTE: "CANCELADA_PELO_SOLICITANTE",
});
export const LIQUIDACAO = Object.freeze({ CONCILIADA_NO_EXTRATO: "CONCILIADA_NO_EXTRATO", DISPENSADA_POR_DECISAO_HUMANA: "DISPENSADA_POR_DECISAO_HUMANA" });
export const CRITERIO = Object.freeze({ VALOR: "VALOR", DATA: "DATA", DESCRICAO: "DESCRICAO", PARCELA: "PARCELA", FAVORECIDO: "FAVORECIDO", ID_TRANSACAO: "ID_TRANSACAO" });

export class ErroTarefa extends Error {
  constructor(codigo, mensagem, detalhes = null) { super(mensagem ?? codigo); this.name = "ErroTarefa"; this.codigo = codigo; this.detalhes = detalhes; }
}
const recusa = (codigo, m, d) => new ErroTarefa(codigo, m, d);
const texto = (v, max) => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const refOk = (v) => typeof v === "string" && /^[\w.:@|\-+/=]{1,200}$/.test(v);
const eh = (obj, valor) => Object.values(obj).includes(valor);

/** Chave determinística (idempotência da criação): a mesma origem+referência+índice dá sempre a mesma tarefa. Nada de conteúdo de mensagem. */
export function chaveDaTarefa({ origem, ref, indice = 0 }) {
  if (!eh(ORIGEM, origem)) throw recusa("ORIGEM_INVALIDA", "origem desconhecida");
  if (!refOk(ref)) throw recusa("REFERENCIA_INVALIDA", "referência inválida");
  if (!Number.isInteger(indice) || indice < 0 || indice > 99) throw recusa("INDICE_INVALIDO", "índice fora de 0..99");
  return `${origem}:${ref}:${indice}`;
}
export const impressaoDaChave = (chave) => createHash("sha256").update(String(chave)).digest("hex").slice(0, 16);

/** Toda tarefa NÃO terminal tem uma próxima ação registrada (quem faz o quê). Nunca é "nada": acompanhar é a responsabilidade. */
export function validarProximaAcao(p) {
  if (!p || typeof p !== "object") throw recusa("PROXIMA_ACAO_OBRIGATORIA", "toda tarefa aberta tem próxima ação");
  if (!eh(RESPONSAVEL, p.responsavel)) throw recusa("PROXIMA_ACAO_RESPONSAVEL_INVALIDO", "responsável da próxima ação inválido");
  if (!texto(p.descricao, 240)) throw recusa("PROXIMA_ACAO_DESCRICAO_INVALIDA", "descrição da próxima ação inválida");
  if (p.lembrarEm != null && Number.isNaN(Date.parse(p.lembrarEm))) throw recusa("PROXIMA_ACAO_DATA_INVALIDA", "data do lembrete inválida");
  return Object.freeze({ responsavel: p.responsavel, descricao: p.descricao.trim(), lembrarEm: p.lembrarEm ?? null, tentativa: Number.isInteger(p.tentativa) ? p.tentativa : 0 });
}

/**
 * Cria a tarefa (estado NOVA). `organizacaoId` é obrigatório (isolamento); `unidadeId` pode ser nulo enquanto a unidade NÃO foi identificada
 * (é exatamente o caso real das mensagens paradas em "de qual unidade?"). Nada aqui guarda o texto da mensagem: só referências.
 */
export function novaTarefa({ id, organizacaoId, unidadeId = null, origem, ref, indice = 0, intencao, descricao = null, solicitante = null, conversaChave = null, proximaAcao, modo, agora }) {
  if (!id || typeof id !== "string") throw recusa("ID_OBRIGATORIO", "id da tarefa");
  if (!organizacaoId || typeof organizacaoId !== "string") throw recusa("ORGANIZACAO_OBRIGATORIA", "empresa é obrigatória (isolamento)");
  if (!texto(intencao, 60)) throw recusa("INTENCAO_INVALIDA", "intenção inválida");
  if (descricao != null && !texto(descricao, 200)) throw recusa("DESCRICAO_INVALIDA", "descrição curta (≤200) ou nula");
  if (!eh(MODO, modo)) throw recusa("MODO_INVALIDO", "modo inválido");
  const chave = chaveDaTarefa({ origem, ref, indice });
  const em = (agora instanceof Date ? agora : new Date(agora)).toISOString();
  return Object.freeze({
    id, chave, organizacaoId, unidadeId: unidadeId ?? null, origem, intencao: intencao.trim(), descricao: descricao?.trim() ?? null,
    solicitante: solicitante ?? null, conversaChave: conversaChave ?? null, estado: ESTADO.NOVA, proximaAcao: validarProximaAcao(proximaAcao),
    tentativas: 0, falhas: 0, resultado: null, decisaoFormal: null, modoDeCriacao: modo, versao: 1, criadaEm: em, atualizadaEm: em, encerradaEm: null,
  });
}

/** Resultado VERIFICÁVEL de uma operação: referências reais + como a liquidação foi provada. Sem isso, não há CONCLUIDA. */
export function validarResultado(r) {
  if (!r || typeof r !== "object") throw recusa("RESULTADO_OBRIGATORIO", "concluir exige resultado verificável");
  const refs = ["operacaoId", "obrigacaoId", "movimentacaoId"].filter((k) => refOk(r[k]));
  if (!refs.length) throw recusa("RESULTADO_SEM_REFERENCIA", "o resultado precisa apontar a operação/obrigação/movimentação reais");
  if (!eh(LIQUIDACAO, r.liquidacao)) throw recusa("LIQUIDACAO_NAO_COMPROVADA", "registrar a baixa não prova a liquidação: exige conciliação no extrato ou decisão humana");
  if (r.liquidacao === LIQUIDACAO.DISPENSADA_POR_DECISAO_HUMANA && !texto(r.decididaPor, 160)) throw recusa("DECISAO_HUMANA_SEM_RESPONSAVEL", "a dispensa de conciliação precisa de quem decidiu");
  if (r.liquidacao === LIQUIDACAO.CONCILIADA_NO_EXTRATO && !refOk(r.movimentacaoId)) throw recusa("CONCILIACAO_SEM_MOVIMENTACAO", "conciliação exige a movimentação do extrato");
  return Object.freeze({ ...Object.fromEntries(refs.map((k) => [k, r[k]])), liquidacao: r.liquidacao, decididaPor: r.decididaPor ?? null, verificavel: true });
}

/**
 * Decisão formal de encerramento. Igualdade de VALOR nunca basta (regra do proprietário): "resolvida manualmente" precisa de uma obrigação/movimentação
 * real e de pelo menos DOIS critérios independentes confirmados, um deles diferente de VALOR (data, descrição, parcela, favorecido ou id da transação).
 */
export function validarDecisao(d) {
  if (!d || typeof d !== "object") throw recusa("DECISAO_OBRIGATORIA", "encerrar exige decisão formal");
  if (!eh(DECISAO, d.tipo)) throw recusa("DECISAO_INVALIDA", "tipo de decisão desconhecido");
  if (!texto(d.motivo, 400)) throw recusa("DECISAO_SEM_MOTIVO", "motivo obrigatório");
  if (!texto(d.por, 160)) throw recusa("DECISAO_SEM_RESPONSAVEL", "quem decidiu é obrigatório");
  const evidencias = Array.isArray(d.evidencias) ? d.evidencias : [];
  if (d.tipo === DECISAO.RESOLVIDA_MANUALMENTE || d.tipo === DECISAO.DUPLICADA) {
    const ref = evidencias.find((e) => e && (refOk(e.obrigacaoId) || refOk(e.movimentacaoId) || refOk(e.operacaoId)));
    if (!ref) throw recusa("DECISAO_SEM_EVIDENCIA", `${d.tipo} exige a obrigação/movimentação/operação que comprova`);
    const criterios = new Set((Array.isArray(ref.criterios) ? ref.criterios : []).filter((c) => eh(CRITERIO, c)));
    if (criterios.size < 2 || (criterios.size === 1 && criterios.has(CRITERIO.VALOR)) || ![...criterios].some((c) => c !== CRITERIO.VALOR)) {
      throw recusa("EVIDENCIA_INSUFICIENTE", "igualdade de valor não basta: são necessários ao menos 2 critérios confirmados, um deles além do valor");
    }
  }
  return Object.freeze({ tipo: d.tipo, motivo: d.motivo.trim(), por: d.por, evidencias: Object.freeze(evidencias.map((e) => Object.freeze({ ...e }))) });
}

/** Entrada imutável do histórico (append-only). Guarda referências e códigos, nunca o texto da conversa. */
export function entradaDeHistorico({ seq, tipo, de = null, para = null, por, motivo = null, dados = null, agora }) {
  return Object.freeze({ seq, tipo, de, para, por: por ?? { tipo: RESPONSAVEL.SISTEMA, ref: null }, motivo, dados: dados ?? null, em: (agora instanceof Date ? agora : new Date(agora)).toISOString() });
}

/**
 * Aplica UMA transição e devolve a nova tarefa + a entrada de histórico. Pura: não altera a entrada. A concorrência (versão) é decidida na persistência.
 * @param {object} tarefa
 * @param {{para:string, por:{tipo:string, ref?:string}, motivo?:string, proximaAcao?:object, resultado?:object, decisao?:object, agora:Date|string}} p
 */
export function transicionar(tarefa, { para, por, motivo = null, proximaAcao = null, resultado = null, decisao = null, agora }) {
  if (!eh(ESTADO, para)) throw recusa("ESTADO_INVALIDO", "estado desconhecido");
  const permitidas = TRANSICOES[tarefa.estado] ?? [];
  if (!permitidas.includes(para)) throw recusa("TRANSICAO_PROIBIDA", `${tarefa.estado} → ${para} não é permitida`, { de: tarefa.estado, para });
  const reabertura = TERMINAIS.includes(tarefa.estado);
  if (reabertura && !texto(motivo, 400)) throw recusa("REABERTURA_SEM_MOTIVO", "reabrir exige motivo (evidência nova)");
  if (!por || !texto(por.tipo, 20)) throw recusa("RESPONSAVEL_OBRIGATORIO", "quem fez a transição é obrigatório");
  const em = (agora instanceof Date ? agora : new Date(agora)).toISOString();
  let proxima = tarefa.proximaAcao, res = tarefa.resultado, dec = tarefa.decisaoFormal, encerradaEm = tarefa.encerradaEm;
  if (para === ESTADO.CONCLUIDA) { res = validarResultado(resultado); proxima = null; encerradaEm = em; }
  else if (para === ESTADO.ENCERRADA) {
    if (por.tipo !== "HUMANO") throw recusa("ENCERRAR_EXIGE_HUMANO", "encerrar por decisão formal exige um responsável humano");
    if (!decisao) throw recusa("DECISAO_OBRIGATORIA", "encerrar exige decisão formal");
    dec = validarDecisao({ ...decisao, por: decisao.por ?? por.ref }); proxima = null; encerradaEm = em;
  } else {
    proxima = validarProximaAcao(proximaAcao ?? tarefa.proximaAcao); // não terminal: sempre há próxima ação
    if (reabertura) { res = null; dec = null; encerradaEm = null; }
  }
  const nova = Object.freeze({ ...tarefa, estado: para, proximaAcao: proxima, resultado: res, decisaoFormal: dec, encerradaEm, versao: tarefa.versao + 1, atualizadaEm: em });
  return Object.freeze({ tarefa: nova, entrada: entradaDeHistorico({ seq: null, tipo: reabertura ? "REABERTA" : "TRANSICAO", de: tarefa.estado, para, por, motivo, dados: null, agora: em }) });
}

/** Falha RECUPERÁVEL é contada e a tarefa continua; falha NÃO recuperável bloqueia (nunca descarta). */
export function registrarFalha(tarefa, { codigo, recuperavel, por, agora, proximaAcao = null }) {
  if (TERMINAIS.includes(tarefa.estado)) throw recusa("TAREFA_TERMINAL", "tarefa terminal não recebe falha");
  if (!texto(codigo, 80)) throw recusa("FALHA_SEM_CODIGO", "código da falha");
  const em = (agora instanceof Date ? agora : new Date(agora)).toISOString();
  const base = { ...tarefa, tentativas: tarefa.tentativas + 1, falhas: tarefa.falhas + 1, versao: tarefa.versao + 1, atualizadaEm: em };
  const entrada = entradaDeHistorico({ seq: null, tipo: "FALHA", de: tarefa.estado, para: recuperavel ? tarefa.estado : ESTADO.BLOQUEADA, por, motivo: codigo, dados: { recuperavel: Boolean(recuperavel) }, agora: em });
  if (recuperavel) return Object.freeze({ tarefa: Object.freeze({ ...base, proximaAcao: proximaAcao ? validarProximaAcao(proximaAcao) : tarefa.proximaAcao }), entrada });
  if (!TRANSICOES[tarefa.estado].includes(ESTADO.BLOQUEADA)) throw recusa("TRANSICAO_PROIBIDA", `${tarefa.estado} → BLOQUEADA não é permitida`);
  return Object.freeze({ tarefa: Object.freeze({ ...base, estado: ESTADO.BLOQUEADA, proximaAcao: validarProximaAcao(proximaAcao ?? { responsavel: RESPONSAVEL.GESTOR, descricao: `Falha não recuperável (${codigo}): decidir o caminho` }) }), entrada });
}

export const ehTerminal = (t) => TERMINAIS.includes(t.estado);
export const NAO_TERMINAL = NAO_TERMINAIS;
