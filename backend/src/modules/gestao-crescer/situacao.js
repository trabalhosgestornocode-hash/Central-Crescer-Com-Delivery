// Situação INFORMADA de uma parcela (texto livre da equipe) → categoria para cor, filtro e totais.
// O texto original nunca é alterado; a categoria é só uma leitura dele. "Pago" aqui significa "informado como pago
// pela equipe" — não é conciliação bancária.
// (Cópia idêntica em frontend/src/gestaoCrescerModelo.js; um teste garante que as duas concordam.)

export const CATEGORIAS = Object.freeze({
  pago: "Pago (informado)",
  enviado: "Boleto enviado",
  atrasado: "Atrasado",
  nao_informado: "Não informado",
  outro: "Outra observação",
});

export const norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();

export function categoriaSituacao(texto) {
  const t = norm(texto);
  if (!t) return "nao_informado";
  if (/ATRASAD/.test(t)) return "atrasado";
  if (/\b(PAGO|PAGA|PG|PAG|PAGAMENTO|QUITAD[OA])\b/.test(t)) return "pago";
  if (/ENVIAD/.test(t)) return "enviado";
  return "outro";
}

const iso = (a, m, d) => {
  const dt = new Date(Date.UTC(a, m - 1, d));
  if (dt.getUTCFullYear() !== a || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
};

/**
 * Data de pagamento escrita na situação ("PG PIX 22/07/26", "PAGO EM 15/04"). Sem ano, escolhe o ano mais próximo do
 * vencimento e marca `inferida`. Devolve null quando não há data (ex.: "BOLETO PAGO", "PG PIX EM 2X").
 */
export function dataPagamentoDaSituacao(texto, vencimentoIso = null) {
  const m = /(?:^|[^\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])/.exec(String(texto ?? ""));
  if (!m) return null;
  const d = Number(m[1]); const mes = Number(m[2]);
  if (m[3]) {
    const ano = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const data = iso(ano, mes, d);
    return data ? { data, inferida: false } : null;
  }
  const base = vencimentoIso ? Number(vencimentoIso.slice(0, 4)) : new Date().getUTCFullYear();
  const ref = vencimentoIso ? Date.parse(`${vencimentoIso}T00:00:00Z`) : Date.now();
  let melhor = null;
  for (const ano of [base - 1, base, base + 1]) {
    const data = iso(ano, mes, d);
    if (!data) continue;
    const dist = Math.abs(Date.parse(`${data}T00:00:00Z`) - ref);
    if (!melhor || dist < melhor.dist) melhor = { data, dist };
  }
  return melhor ? { data: melhor.data, inferida: true } : null;
}
