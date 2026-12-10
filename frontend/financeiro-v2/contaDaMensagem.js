// 10/12 — "REGISTRAR NO CALENDÁRIO": da mensagem do MOVA (boleto/conta com valor e vencimento lidos) para o formulário de
// Contas a Pagar já preenchido. Nada é gravado aqui: a pessoa confere, escolhe a categoria e confirma no formulário oficial.
// Os dados passam pela sessionStorage da aba (nunca pela URL) e a lista abre com as contas de vencimento próximo, para
// conferir se a conta já não existe antes de registrar.
export const CHAVE = "fv2:conta-da-mensagem";
export const JANELA_DIAS = 5;

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const somarDias = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** Mensagem da Caixa do MOVA que pode virar conta no calendário: valor + vencimento lidos e não é comprovante (já pago). */
export function podeIrParaOCalendario(item) {
  const x = item?.dadosExtraidos;
  if (!x || item?.proposta) return false;
  return Number.isSafeInteger(x.valorCentavos) && x.valorCentavos > 0 && DATA.test(String(x.vencimento ?? "")) && x.tipoDocumento !== "COMPROVANTE_PAGAMENTO";
}

/** Dados que vão para o formulário (só os da conta). */
export function contaDoItem(item) {
  const x = item.dadosExtraidos;
  const recebida = String(item.recebidoEm ?? "").slice(0, 10);
  return {
    valorCentavos: x.valorCentavos, vencimento: x.vencimento, favorecido: x.favorecido ?? null, identificador: x.identificadorDocumento ?? null,
    competencia: /^\d{4}-\d{2}$/.test(String(x.competencia ?? "")) ? x.competencia : x.vencimento.slice(0, 7),
    dataEmissao: DATA.test(String(x.dataEmissao ?? "")) && x.dataEmissao <= x.vencimento ? x.dataEmissao : DATA.test(recebida) && recebida <= x.vencimento ? recebida : x.vencimento,
    descricao: String(item.texto ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || null,
    eventoId: item.eventoId ?? null,
  };
}

export function guardarContaDaMensagem(armazenamento, conta) {
  try { armazenamento?.setItem(CHAVE, JSON.stringify(conta)); return true; } catch { return false; }
}

/** Lê (sem apagar: a tela pode ser redesenhada) e valida o que veio da mensagem. Inválido ⇒ null. */
export function lerContaDaMensagem(armazenamento) {
  let c;
  try { c = JSON.parse(armazenamento?.getItem(CHAVE) ?? "null"); } catch { return null; }
  if (!c || !Number.isSafeInteger(c.valorCentavos) || c.valorCentavos <= 0 || !DATA.test(String(c.vencimento ?? ""))) return null;
  return c;
}

export function esquecerContaDaMensagem(armazenamento) {
  try { armazenamento?.removeItem(CHAVE); } catch { /* sem armazenamento: nada a apagar */ }
}

/** Filtro da lista de Contas a Pagar: vencimentos a até 5 dias da conta (onde estaria a mesma conta já registrada). */
export const filtroDeVizinhas = (c) => ({ vencimentoDe: somarDias(c.vencimento, -JANELA_DIAS), vencimentoAte: somarDias(c.vencimento, JANELA_DIAS) });

/** Contas da lista com o MESMO valor original (dentro da janela do filtro): possíveis duplicatas a conferir antes de registrar. */
export const possiveisDuplicatas = (itens, c) => (itens ?? []).filter((t) => t.situacao !== "CANCELADO" && t.valorOriginalCentavos === c.valorCentavos);

/** "59,02" (formato do campo Valor do formulário). */
export const valorDoCampo = (centavos) => `${Math.trunc(centavos / 100)},${String(centavos % 100).padStart(2, "0")}`;
