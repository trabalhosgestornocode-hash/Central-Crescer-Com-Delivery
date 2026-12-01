// 01/12 — RECUPERAÇÃO DE NOTA DE ENTREGADOR: falha TÉCNICA do sistema (cofre fora do ar etc.) nunca é recusa da nota.
// Domínio puro. Caso real (30/11): FV2_COFRE_INDISPONIVEL gravou a nota como RECUSADA nas duas empresas.
//
// Estados lógicos (a coluna `estado` guarda PENDENTE_ANEXO | ANEXADA | RECUSADA | FALHA_TECNICA_TEMPORARIA | AGUARDANDO_REPROCESSAMENTO;
// INVALIDO e RECUSADA_POR_DIVERGENCIA são derivados do `motivo` de RECUSADA, para não quebrar quem já lê RECUSADA):
//   PROCESSADA ........... ANEXADA
//   INVALIDO ............. RECUSADA por arquivo/documento inválido (XML inseguro, rejeitado pelo Financeiro)
//   RECUSADA_POR_DIVERGENCIA  RECUSADA por competência/substitutiva que não confere
//   SUBSTITUIDA .......... RECUSADA com SUBSTITUIDA_POR:
//   FALHA_TECNICA_TEMPORARIA  falhou por culpa do sistema; nova tentativa AUTOMÁTICA agendada (backoff)
//   AGUARDANDO_REPROCESSAMENTO tentativas automáticas esgotadas (ou arquivo indisponível): a equipe/rotina reprocessa
export const ESTADO_LOGICO = Object.freeze({ PROCESSADA: "PROCESSADA", INVALIDO: "INVALIDO", RECUSADA_POR_DIVERGENCIA: "RECUSADA_POR_DIVERGENCIA", SUBSTITUIDA: "SUBSTITUIDA",
  FALHA_TECNICA_TEMPORARIA: "FALHA_TECNICA_TEMPORARIA", AGUARDANDO_REPROCESSAMENTO: "AGUARDANDO_REPROCESSAMENTO", EM_PROCESSAMENTO: "EM_PROCESSAMENTO" });

export const ESTADOS_RECUPERAVEIS = Object.freeze(["FALHA_TECNICA_TEMPORARIA", "AGUARDANDO_REPROCESSAMENTO"]);
/** Estados em que a nota ainda "está viva" (não foi recusada nem substituída): contam como recebida e impedem cobrança/duplicata. */
export const ESTADOS_VIVOS = Object.freeze(["PENDENTE_ANEXO", "ANEXADA", ...ESTADOS_RECUPERAVEIS]);
export const MAX_TENTATIVAS = 8;
const BACKOFF_MIN = [2, 5, 15, 60, 240, 720, 1440, 1440];

export function estadoLogico(n) {
  if (!n) return null;
  if (n.estado === "ANEXADA") return ESTADO_LOGICO.PROCESSADA;
  if (n.estado === "PENDENTE_ANEXO") return ESTADO_LOGICO.EM_PROCESSAMENTO;
  if (ESTADOS_RECUPERAVEIS.includes(n.estado)) return n.estado;
  const m = String(n.motivo ?? "");
  if (m.startsWith("SUBSTITUIDA_POR:")) return ESTADO_LOGICO.SUBSTITUIDA;
  if (/^(COMPETENCIA_DIVERGENTE|SUBSTITUTIVA_NAO_CONFERE)/.test(m)) return ESTADO_LOGICO.RECUSADA_POR_DIVERGENCIA;
  return ESTADO_LOGICO.INVALIDO;
}

const TECNICO = /INDISPONIVEL|TIMEOUT|TIMED_?OUT|ECONN|ETIMEDOUT|EAI_AGAIN|SOCKET|TRANSITORI|LIMITE_DE_TAXA|RATE_?LIMIT|NAO_CONFIGURADO|UNAVAILABLE|FETCH_FAILED/i;
/** Falha do SISTEMA (recuperável) × recusa de conteúdo (definitiva). Sem código identificável, é técnica: nunca recusa definitiva por erro desconhecido de infraestrutura. */
export function classificarFalhaDeAnexo(e) {
  const codigo = String(e?.codigo ?? e?.code ?? e?.name ?? "");
  const http = Number(e?.codigoHttp ?? e?.status ?? 0);
  if (/DOCUMENTO_INVALIDO|DOCUMENTO_ADULTERADO|PERMISSAO|NAO_AUTORIZ|ACAO_NAO_PERMITIDA|FORA_DO_ESCOPO/i.test(codigo)) return "DEFINITIVA";
  if (http >= 500 || e?.name === "ErroTransitorio" || TECNICO.test(codigo) || TECNICO.test(String(e?.message ?? ""))) return "TECNICA";
  if (http >= 400 && http < 500) return "DEFINITIVA";
  return codigo && codigo !== "Error" ? "DEFINITIVA" : "TECNICA";
}

/** Próxima tentativa (ISO) após a n-ésima falha (n ≥ 1), ou null se o limite foi atingido. */
export function proximaTentativa(tentativas, agora) {
  if (tentativas >= MAX_TENTATIVAS) return null;
  const min = BACKOFF_MIN[Math.max(0, Math.min(tentativas, BACKOFF_MIN.length) - 1)];
  return new Date(agora.getTime() + min * 60_000).toISOString();
}

const dataBr = (d) => String(d).split("-").reverse().join("/");
const periodo = (f) => `${dataBr(f.semanaInicio)} a ${dataBr(f.semanaFim ?? f.semanaInicio)}`;

/** Mensagens ao entregador (cada uma sai uma única vez por nota/semana — ver chaves em entregadoresMova). Nunca pedem reenvio salvo arquivoPerdido. */
export const TEXTO_NOTA = Object.freeze({
  emProcessamento: (f, { empresa } = {}) => `Recebi sua nota${empresa ? ` (${empresa})` : ""} referente a ${periodo(f)}. Ela está guardada e em processamento: não precisa enviar de novo. Aviso você aqui quando a conferência terminar. O pagamento só é liberado depois da conferência e eu nunca confirmo liberação antes de ela acontecer.`,
  processadaAposRecuperacao: (f, { empresa } = {}) => `Terminei de processar sua nota${empresa ? ` (${empresa})` : ""} de ${periodo(f)}: ela foi recebida e segue para conferência. Isso não é a liberação do pagamento; avisarei quando houver a liberação.`,
  esgotadas: (f) => `Sua nota de ${periodo(f)} continua guardada, mas o processamento ainda não terminou por um problema nosso. A equipe já foi acionada e você não precisa reenviar nada. Retorno aqui assim que for resolvido.`,
  arquivoPerdido: (f) => `Não consegui recuperar o arquivo da sua nota de ${periodo(f)} por um problema nosso. Só neste caso, pode reenviar o PDF por aqui, por favor? Peço desculpas pelo transtorno.`,
  liberado: (f, { empresa, nome } = {}) => `${nome ? `${nome}, ` : ""}o pagamento de ${periodo(f)}${empresa ? ` (${empresa})` : ""} foi LIBERADO pelo financeiro. Liberado não é pago: o pagamento ainda será feito e eu aviso aqui quando for realizado.`,
});

/** Só comunica "liberado" o que o Financeiro (fonte oficial: situacaoDocumental LIBERADO_PAGAMENTO) liberou e que ainda não foi pago. */
export function podeComunicarLiberacao(f, notasDaSemana = []) {
  if (!f || f.situacaoDocumental !== "LIBERADO_PAGAMENTO") return false;
  if (f.situacaoPagamento === "PAGO" || f.duplicidade) return false;
  if ((notasDaSemana ?? []).some((n) => n.estado === "ANEXADA" && (String(n.motivo ?? "").startsWith("COMPETENCIA_DIVERGENTE") || (n.leitura?.motivos ?? []).includes("COMPETENCIA_DIVERGENTE")))) return false;
  return true;
}
