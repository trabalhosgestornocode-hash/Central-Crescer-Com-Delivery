// NÚCLEO MENTORADOS — formatação pt-BR compartilhada (telas, gráficos e slides). Ausência de dado = null → "não informado",
// nunca "0".

import { escapeHtml as esc } from "./utils.js";

const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const NUM = new Intl.NumberFormat("pt-BR");
export const NA = '<span class="nm-na">não informado</span>';
const MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const MESES_LONGOS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

export const reais = (c) => (c == null ? null : BRL.format(c / 100));
export const reaisSinal = (c) => (c == null ? null : `${c > 0 ? "+" : c < 0 ? "−" : ""}${BRL.format(Math.abs(c) / 100)}`);
export function reaisCompacto(c) {
  if (c == null) return null;
  const v = c / 100, a = Math.abs(v);
  if (a >= 1e6) return `R$ ${(v / 1e6).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} mi`;
  if (a >= 1e3) return `R$ ${(v / 1e3).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil`;
  return BRL.format(v);
}
export const pct = (v, casas = 2) => (v == null ? null : `${v.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas })}%`);
export const pctSinal = (v, casas = 2) => (v == null ? null : `${v > 0 ? "+" : v < 0 ? "−" : ""}${pct(Math.abs(v), casas)}`);
export const pp = (v, casas = 2) => (v == null ? null : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas })} p.p.`);
export const num = (v) => (v == null ? null : NUM.format(v));
export const numSinal = (v) => (v == null ? null : `${v > 0 ? "+" : v < 0 ? "−" : ""}${NUM.format(Math.abs(v))}`);
export const mesCurto = (ym) => { if (!ym) return "—"; const [a, m] = ym.slice(0, 7).split("-"); return `${MESES_CURTOS[Number(m) - 1]}/${a.slice(2)}`; };
export const mesLongo = (ym) => { if (!ym) return "—"; const [a, m] = ym.slice(0, 7).split("-"); return `${MESES_LONGOS[Number(m) - 1]} de ${a}`; };
export const maiuscula = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
export const intervalo = (de, ate) => `${mesCurto(de)} – ${mesCurto(ate)}`;
export const dataBr = (iso) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "—");
export const ou = (v) => (v == null ? NA : esc(v));
export const mesesTxt = (n) => `${n} ${n === 1 ? "mês" : "meses"}`;
export const tempoMentoria = (meses) => (meses == null || meses <= 0 ? "início" : meses < 12 ? `${meses} ${meses === 1 ? "mês" : "meses"}` : `${Math.floor(meses / 12)} ${Math.floor(meses / 12) === 1 ? "ano" : "anos"}${meses % 12 ? ` e ${meses % 12} ${meses % 12 === 1 ? "mês" : "meses"}` : ""}`);

/** Valor de um indicador formatado pelo tipo ("reais" | "percentual" | "quantidade"). */
export function valorIndicador(tipo, v) {
  if (v == null) return null;
  if (tipo === "reais") return reais(v);
  if (tipo === "percentual") return pct(v);
  return num(v);
}

/** Valor com sinal (diferenças): R$ +1.000,00 · +1,5 p.p. · +300. */
export function diferencaIndicador(tipo, v) {
  if (v == null) return null;
  if (tipo === "reais") return reaisSinal(v);
  if (tipo === "percentual") return pp(v);
  return numSinal(v);
}
