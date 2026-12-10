// 10/12 — BOLETOS DO GRUPO DIRETO NO CALENDÁRIO.
//
// 1. "Agendar pagamento para <loja> dia 15/12" junto de um BOLETO/guia é o pedido de registrar a CONTA A PAGAR (para o calendário),
//    não uma ordem para o MOVA pagar. O MOVA nunca paga nada: a reinterpretação só troca PEDIR_PAGAMENTO por REGISTRAR_CONTA quando
//    há um DOCUMENTO DE COBRANÇA com valor. A data dita na legenda ("dia 15/12") é quando a conta vai ser paga, então é ela que vai
//    para o calendário; o vencimento impresso fica guardado na observação. Texto puro ("faça o pix") continua bloqueado.
// 2. CONTA JÁ REGISTRADA: antes de propor uma conta nova, procura na unidade a mesma conta (mesmo identificador do documento,
//    mesmo boleto pela linha digitável ou mesmo valor com vencimento a até 5 dias), aberta ou já quitada (inclusive quitada com
//    juros, quando o valor ORIGINAL é o do boleto). Determinístico; nunca escolhe entre várias para baixar: só evita duplicar.
import { boletoDaLinha } from "./documentos.js";
import { datasCitadas } from "./contaRelatada.js";

export const JANELA_CONTA_DUPLICADA_DIAS = 5;
/** Documentos de cobrança (conta a vencer). OUTRO só vale com linha digitável conferida (guia/DAR lida como "outro"). */
const COBRANCA = ["BOLETO", "NOTA_FISCAL"];
const AGENDAMENTO = /\b(agend\w*|program\w*|pag(ar|ue|a|amento))\b/i;

const dias = (d) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) ? Date.parse(`${d.slice(0, 10)}T00:00:00Z`) / 86400000 : null);
const digitos = (t) => String(t ?? "").replace(/\D/g, "");
const dataBr = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : null);

/** Data do agendamento dita na legenda ("dia 15/12", "para 15/12/2026", "em 15/12"). Só com a palavra de ligação: nunca adivinha. */
export function dataAgendadaDaLegenda(legenda, dataMensagem) {
  const t = String(legenda ?? "");
  if (!t || !dataMensagem || !AGENDAMENTO.test(t)) return null;
  const m = t.match(/\b(?:dia|para|em|no dia)\s+(\d{1,2}\/\d{1,2}(?:\/(?:\d{4}|\d{2}))?)\b/i);
  if (!m) return null;
  const { datas, invalida } = datasCitadas(m[1], dataMensagem);
  return !invalida && datas.length === 1 ? datas[0] : null;
}

/**
 * Documento de cobrança + "agendar/pagar" ⇒ REGISTRAR_CONTA (nunca pagamento). Devolve a leitura reinterpretada ou null.
 * @param {{saida:object, legenda:string|null, dataMensagem:string, comDocumento:boolean}} p
 */
export function reinterpretarAgendamento({ saida, legenda, dataMensagem, comDocumento }) {
  if (!comDocumento || saida?.intencao !== "PEDIR_PAGAMENTO") return null;
  if (!Number.isSafeInteger(saida.valorCentavos) || saida.valorCentavos <= 0) return null;
  const boleto = boletoDaLinha(saida.linhaDigitavel);
  const tipo = COBRANCA.includes(saida.tipoDocumento) ? saida.tipoDocumento : saida.tipoDocumento === "OUTRO" && boleto ? "BOLETO" : null;
  if (!tipo) return null;
  const vencimentoImpresso = saida.vencimento ?? boleto?.vencimento ?? null;
  const agendadoPara = dataAgendadaDaLegenda(legenda, dataMensagem);
  const vencimento = agendadoPara ?? vencimentoImpresso;
  return Object.freeze({
    ...saida, tipoDocumento: tipo, intencao: "REGISTRAR_CONTA", vencimento,
    agendamento: Object.freeze({ agendadoPara, vencimentoImpresso }),
    camposAusentes: (saida.camposAusentes ?? []).filter((c) => !(vencimento && c === "vencimento")),
  });
}

/** Observação da conta agendada: a data dita e o vencimento impresso (quando diferentes), para quem revisa. */
export function observacaoDoAgendamento(agendamento) {
  if (!agendamento?.agendadoPara) return null;
  const impresso = agendamento.vencimentoImpresso && agendamento.vencimentoImpresso !== agendamento.agendadoPara ? `; vencimento impresso ${dataBr(agendamento.vencimentoImpresso)}` : "";
  return `pagamento agendado no grupo para ${dataBr(agendamento.agendadoPara)}${impresso}`;
}

/**
 * Conta já registrada na unidade para o documento (aberta ou quitada; canceladas não contam).
 * @param {{todas:object[], valorCentavos:number, vencimento:string|null, identificador?:string|null, linhaDigitavel?:string|null,
 *          favorecido?:string|null, compativel:(t:object)=>boolean, vencimentosExtras?:string[]}} p
 * @returns {{conta:object, motivo:string}|null}
 */
export function contaJaRegistrada({ todas, valorCentavos, vencimento, identificador = null, linhaDigitavel = null, favorecido = null, compativel, vencimentosExtras = [] }) {
  const vivas = (todas ?? []).filter((t) => t && !["CANCELADO", "CANCELADA"].includes(t.situacao));
  // 1) mesmo número de documento (NF, boleto) dito na descrição/identificador da conta: 6+ dígitos, comparação exata por dígitos.
  const id = digitos(identificador);
  if (id.length >= 6) {
    const porId = vivas.find((t) => [t.identificador, t.descricao, t.fonteIdExterno].some((x) => digitos(x).includes(id)) && (!valorCentavos || t.valorOriginalCentavos === valorCentavos));
    if (porId) return { conta: porId, motivo: "MESMO_IDENTIFICADOR" };
  }
  const perto = (t, alvos) => alvos.some((a) => { const x = dias(t.vencimento); const y = dias(a); return x !== null && y !== null && Math.abs(x - y) <= JANELA_CONTA_DUPLICADA_DIAS; });
  // 2) mesmo boleto: valor nominal e vencimento do código de barras (dígitos verificadores conferidos em boletoDaLinha).
  const boleto = boletoDaLinha(linhaDigitavel);
  if (boleto?.valorNominalCentavos) {
    const alvos = [boleto.vencimento, vencimento, ...vencimentosExtras].filter(Boolean);
    const porLinha = vivas.find((t) => t.valorOriginalCentavos === boleto.valorNominalCentavos && (alvos.length ? perto(t, alvos) : compativel?.(t)));
    if (porLinha) return { conta: porLinha, motivo: "MESMA_LINHA_DIGITAVEL" };
  }
  // 3) mesmo valor ORIGINAL com vencimento a até 5 dias (o vencimento impresso ou a data agendada); com favorecido, só o compatível.
  const alvos = [vencimento, ...vencimentosExtras].filter(Boolean);
  if (!Number.isSafeInteger(valorCentavos) || !alvos.length) return null;
  const porValor = vivas.filter((t) => t.valorOriginalCentavos === valorCentavos && perto(t, alvos) && (!favorecido || compativel?.(t)));
  return porValor.length ? { conta: porValor[0], motivo: "MESMO_VALOR_E_VENCIMENTO_PROXIMO" } : null;
}

/**
 * Comprovante de uma conta JÁ QUITADA com encargo: o valor pago é o total liquidado (original + juros/multa) e é maior que o
 * original. Exige o fornecedor compatível OU o boleto (linha digitável) apontando o valor original — nunca só o valor.
 * @returns {{conta:object, motivo:string}|null}
 */
export function quitadaComEncargo({ todas, valorCentavos, linhaDigitavel = null, dataPagamento = null, compativel }) {
  const boleto = boletoDaLinha(linhaDigitavel, { referencia: dataPagamento });
  const alvo = dias(dataPagamento);
  const quitadas = (todas ?? []).filter((t) => t && !["CANCELADO", "CANCELADA"].includes(t.situacao) && (t.saldoCentavos === 0 || ["QUITADO", "QUITADA", "PAGO"].includes(t.situacao)));
  for (const t of quitadas) {
    const perto = alvo === null || dias(t.vencimento) === null || Math.abs(dias(t.vencimento) - alvo) <= 15;
    if (!perto) continue;
    const comEncargo = t.pagoCentavos === valorCentavos && valorCentavos > t.valorOriginalCentavos;
    const peloBoleto = boleto?.valorNominalCentavos && boleto.valorNominalCentavos === t.valorOriginalCentavos && (!boleto.vencimento || boleto.vencimento === t.vencimento);
    if (comEncargo && (compativel?.(t) || peloBoleto)) return { conta: t, motivo: "QUITADA_COM_ENCARGO" };
    if (peloBoleto && t.pagoCentavos === valorCentavos) return { conta: t, motivo: "QUITADA_PELO_BOLETO" };
  }
  return null;
}
