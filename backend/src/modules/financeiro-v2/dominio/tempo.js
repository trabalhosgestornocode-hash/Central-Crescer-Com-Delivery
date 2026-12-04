// Datas e competências. Datas são texto ISO "AAAA-MM-DD" (sem hora, sem fuso); competência é "AAAA-MM".
// Texto ISO compara corretamente com < e >, então nenhuma aritmética de Date vaza para as regras.
import { CODIGO, falhar } from "./erros.js";

const DATA = /^(\d{4})-(\d{2})-(\d{2})$/;
const COMPETENCIA = /^(\d{4})-(0[1-9]|1[0-2])$/;
const ANO_MIN = 2000;
const ANO_MAX = 2100;

export function ehData(v) {
  const m = typeof v === "string" ? DATA.exec(v) : null;
  if (!m) return false;
  const [a, me, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (a < ANO_MIN || a > ANO_MAX) return false;
  const dt = new Date(Date.UTC(a, me - 1, d));
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === me - 1 && dt.getUTCDate() === d;
}

export function exigirData(v, campo = "data") {
  if (!ehData(v)) falhar(CODIGO.DATA_INVALIDA, `${campo} deve ser uma data real no formato AAAA-MM-DD.`, { campo });
  return v;
}

export function ehCompetencia(v) {
  const m = typeof v === "string" ? COMPETENCIA.exec(v) : null;
  return !!m && Number(m[1]) >= ANO_MIN && Number(m[1]) <= ANO_MAX;
}

export function exigirCompetencia(v, campo = "competencia") {
  if (!ehCompetencia(v)) falhar(CODIGO.DATA_INVALIDA, `${campo} deve estar no formato AAAA-MM.`, { campo });
  return v;
}

export const competenciaDe = (data) => exigirData(data).slice(0, 7);

/** Soma meses preservando o dia quando possível (31/01 + 1 mês = 28 ou 29/02). */
export function somarMeses(data, meses) {
  exigirData(data);
  if (!Number.isSafeInteger(meses)) falhar(CODIGO.DATA_INVALIDA, "Quantidade de meses inválida.");
  const [a, m, d] = data.split("-").map(Number);
  const indice = a * 12 + (m - 1) + meses;
  const ano = Math.floor(indice / 12);
  const mes = indice % 12;
  const ultimoDia = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  const texto = `${String(ano).padStart(4, "0")}-${String(mes + 1).padStart(2, "0")}-${String(Math.min(d, ultimoDia)).padStart(2, "0")}`;
  return exigirData(texto, "data resultante");
}

/**
 * Um formatador por fuso, reaproveitado. Cada `new Intl.DateTimeFormat` reserva dezenas de KB de memória NATIVA (ICU) que só é
 * devolvida quando o laço de eventos volta a rodar: criado a cada linha de um relatório grande (conversão de fuso do iFood),
 * levava o processo a mais de 1,5 GB e o backend caía por falta de memória (incidente de 04/12).
 */
const formatadores = new Map();
function formatadorDoDia(fuso) {
  let f = formatadores.get(fuso);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit" });
    formatadores.set(fuso, f);
  }
  return f;
}

/** Data civil de hoje no fuso da operação (padrão: Brasília). */
export function hojeEm(instante = new Date(), fuso = "America/Sao_Paulo") {
  return formatadorDoDia(fuso).format(instante);
}

/** Fuso operacional padrão das unidades atuais (configurável por unidade em `fusoHorario`). */
export const FUSO_PADRAO_DA_UNIDADE = "America/Fortaleza";
/** Valida um nome de fuso IANA (ex.: America/Fortaleza). */
export function fusoValido(fuso) {
  if (typeof fuso !== "string" || !/^[A-Za-z_]+(\/[A-Za-z_+-]+){1,2}$/.test(fuso)) return false;
  try { new Intl.DateTimeFormat("en-CA", { timeZone: fuso }); return true; } catch { return false; }
}
/** Instante com fuso EXPLÍCITO (Z ou ±hh:mm): ex. 2026-11-30T23:59:59.123456Z. Texto sem fuso NÃO é instante UTC. */
const INSTANTE_COM_FUSO = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/;
/**
 * Data operacional de um carimbo de data/hora: SÓ converte quando o texto traz o fuso (Z/offset) — aí o dia é o do fuso da unidade.
 * Sem fuso (ex.: "2026-11-10T21:00:00") ou só data, fica a data escrita (não se presume UTC). Devolve também se houve conversão.
 */
export function diaOperacional(textoOriginal, fuso = FUSO_PADRAO_DA_UNIDADE) {
  const t = String(textoOriginal ?? "").trim();
  const m = INSTANTE_COM_FUSO.exec(t);
  if (!m) return { data: /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null, convertido: false };
  const ms = Date.parse(t.replace(/(\.\d{3})\d+/, "$1").replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  if (!Number.isFinite(ms)) return { data: null, convertido: false };
  return { data: hojeEm(new Date(ms), fuso), convertido: true, dataUtc: m[1] };
}

const partes = (data) => exigirData(data).split("-").map(Number);
const texto = (dt) => `${String(dt.getUTCFullYear()).padStart(4, "0")}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;

/** Soma dias corridos a uma data civil (aceita negativo). */
export function somarDias(data, dias) {
  if (!Number.isSafeInteger(dias)) falhar(CODIGO.DATA_INVALIDA, "Quantidade de dias inválida.");
  const [a, m, d] = partes(data);
  return exigirData(texto(new Date(Date.UTC(a, m - 1, d + dias))), "data resultante");
}

/** 0 = domingo ... 6 = sábado. */
export function diaDaSemana(data) {
  const [a, m, d] = partes(data);
  return new Date(Date.UTC(a, m - 1, d)).getUTCDay();
}

/** Segunda-feira da semana da data. */
export const inicioDaSemana = (data) => somarDias(data, -((diaDaSemana(data) + 6) % 7));

export const primeiroDiaDe = (competencia) => `${exigirCompetencia(competencia)}-01`;
export const ultimoDiaDe = (competencia) => somarDias(somarMeses(primeiroDiaDe(competencia), 1), -1);

/** Dia `dia` do mês da competência, limitado ao último dia existente (31 em fevereiro → 28/29). */
export function diaNoMes(competencia, dia) {
  const ultimo = ultimoDiaDe(competencia);
  const alvo = `${competencia}-${String(dia).padStart(2, "0")}`;
  return alvo > ultimo ? ultimo : exigirData(alvo);
}

/** Dias de `inicio` a `fim`, inclusive. */
export function diasEntre(inicio, fim) {
  const [a1, m1, d1] = partes(inicio);
  const [a2, m2, d2] = partes(fim);
  return Number((BigInt(Date.UTC(a2, m2 - 1, d2)) - BigInt(Date.UTC(a1, m1 - 1, d1))) / 86400000n);
}
