// MOVA 3.0 · Frente F — simulação da conferência das notas dos entregadores (pura, sem I/O, sem escrita).
// Separa, para cada nota, seis estados que NÃO são a mesma coisa (uma melhoria cadastral nunca aprova nota sozinha):
//   tomador identificado → documento conferido → nota anexada → nota aprovada → pagamento liberado → pagamento efetivamente realizado.
// A APROVAÇÃO é sempre humana (Central): a simulação nunca marca `notaAprovada`.
export const TOMADOR = Object.freeze({ IDENTIFICADO: "IDENTIFICADO", PENDENTE_CONFIRMACAO: "PENDENTE_CONFIRMACAO", NAO_LIDO: "NAO_LIDO", DIVERGENTE: "DIVERGENTE" });
export const ACAO = Object.freeze({
  APROVAR_NA_CENTRAL: "APROVAR_NA_CENTRAL",
  CONFIRMAR_TOMADOR_NA_CENTRAL: "CONFIRMAR_TOMADOR_NA_CENTRAL",
  PEDIR_NOTA_SUBSTITUTIVA: "PEDIR_NOTA_SUBSTITUTIVA",
  RECONFERIR_EMITENTE: "RECONFERIR_EMITENTE_COM_IDENTIDADE_FISCAL",
  REPROCESSAR_LEITURA: "REPROCESSAR_QUANDO_O_COFRE_ESTIVER_DISPONIVEL",
  PEDIR_NOVA_FOTO_DO_TOMADOR: "PEDIR_NOTA_LEGIVEL_COM_TOMADOR",
  AGUARDAR_DECISAO_HUMANA: "AGUARDAR_DECISAO_HUMANA",
});
const TOMADOR_MOTIVOS = new Set(["TOMADOR_NAO_CONFIRMADO", "TOMADOR_NAO_LIDO"]);
const REPETIVEL = /^FV2_(COFRE_INDISPONIVEL|INDISPONIVEL)|FINANCEIRO_INDISPONIVEL/;

/**
 * @param {object} n
 * @param {string} n.estado                 estado da nota no MOVA (ANEXADA, PENDENTE_ANEXO, RECUSADA…)
 * @param {string|null} [n.recusa]          motivo da recusa
 * @param {readonly string[]} n.motivos     motivos da conferência anterior
 * @param {string|null} n.tomadorLido       documento do tomador LIDO na nota (só dígitos) ou null
 * @param {readonly string[]} n.cadastrados CNPJs da unidade já cadastrados
 * @param {readonly string[]} [n.candidatos] CNPJs sugeridos e AINDA NÃO confirmados
 * @param {boolean} n.liberado              fechamento liberado para pagamento
 * @param {boolean} n.pago                  existe liquidação válida do valor da semana
 * @param {boolean} n.notificado            aviso de pagamento enviado (com baixa vinculada)
 */
export function classificarNota(n) {
  const digitos = (t) => String(t ?? "").replace(/\D/g, "");
  const lido = digitos(n.tomadorLido);
  const cad = (n.cadastrados ?? []).map(digitos), cand = (n.candidatos ?? []).map(digitos);
  let tomador;
  if (lido.length !== 14) tomador = TOMADOR.NAO_LIDO;
  else if (cad.includes(lido)) tomador = TOMADOR.IDENTIFICADO;
  else if (cad.length) tomador = TOMADOR.DIVERGENTE;
  else tomador = cand.includes(lido) ? TOMADOR.PENDENTE_CONFIRMACAO : TOMADOR.PENDENTE_CONFIRMACAO;
  const restantes = (n.motivos ?? []).filter((m) => !TOMADOR_MOTIVOS.has(m));
  if (tomador === TOMADOR.DIVERGENTE) restantes.push("TOMADOR_DIFERENTE");
  const repetivel = REPETIVEL.test(n.recusa ?? "");
  const documentoConferido = tomador === TOMADOR.IDENTIFICADO && restantes.length === 0 && !repetivel && n.estado !== "RECUSADA";
  let proximaAcao;
  if (repetivel) proximaAcao = ACAO.REPROCESSAR_LEITURA;
  else if (restantes.some((m) => /COMPETENCIA_DIVERGENTE|PERIODO_DIFERENTE|EMITIDA_ANTES_DA_SEMANA/.test(m))) proximaAcao = ACAO.PEDIR_NOTA_SUBSTITUTIVA;
  else if (restantes.includes("EMITENTE_NAO_E_O_ENTREGADOR")) proximaAcao = ACAO.RECONFERIR_EMITENTE;
  else if (restantes.length) proximaAcao = ACAO.AGUARDAR_DECISAO_HUMANA;
  else if (tomador === TOMADOR.NAO_LIDO) proximaAcao = ACAO.PEDIR_NOVA_FOTO_DO_TOMADOR;
  else if (tomador === TOMADOR.PENDENTE_CONFIRMACAO) proximaAcao = ACAO.CONFIRMAR_TOMADOR_NA_CENTRAL;
  else proximaAcao = ACAO.APROVAR_NA_CENTRAL;
  const alertas = [];
  if (n.pago && !documentoConferido) alertas.push("PAGAMENTO_REALIZADO_SEM_NOTA_CONFERIDA");
  if (n.notificado && !n.pago) alertas.push("AVISO_SEM_BAIXA_COMPROVADA");
  return Object.freeze({
    tomadorIdentificado: tomador, documentoConferido, notaAnexada: n.estado === "ANEXADA", notaAprovada: false, pagamentoLiberado: Boolean(n.liberado), pagamentoRealizado: Boolean(n.pago), avisoDePagamentoEnviado: Boolean(n.notificado),
    divergenciasRestantes: Object.freeze(restantes), situacaoAnterior: n.estado, proximaAcao, alertas: Object.freeze(alertas), simulacao: true, executaria: false,
  });
}
