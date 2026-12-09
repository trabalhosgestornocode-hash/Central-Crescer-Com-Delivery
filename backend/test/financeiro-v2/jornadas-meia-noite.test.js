// 09/12/2026 — MOTOR ÚNICO DE JORNADAS. Regressão do caso real (Subway Saci, novembro/2026: jornada 15:03 → 00:11 do dia seguinte, com as 4 batidas
// SEM tipo, como o AvanteOne entrega) e dos cenários de borda. Dados sintéticos (apenas os horários do caso real; nenhum dado pessoal).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as dom from "../../src/modules/financeiro-v2/dominio/colaboradores.js";
import { apurarJornada } from "../../src/modules/financeiro-v2/dominio/apuracaoPonto.js";

let seq = 0;
const m = (momento, extra = {}) => ({ id: `m${++seq}`, colaboradorId: "c", momento, tipo: "INDEFINIDA", situacao: "VALIDA", fonte: "AVANTEONE:SINTETICO", ...extra });
const NOTURNO = [{ id: "rn", tipo: "ADICIONAL_NOTURNO", vigenciaInicio: "2026-01-01", vigenciaFim: null, fonte: { tipo: "CCT", referencia: "sintética" }, parametros: { inicio: "22:00", fim: "05:00", percentualBp: 2000, segundosHoraNoturna: 3150, prorrogacao: false } }];
const horas = (h, mi = 0, s = 0) => h * 3600 + mi * 60 + s;
const jorn = (marcs, op = {}) => dom.reconstruirJornadas(dom.marcacoesEfetivas(marcs, []), op);

const MARIA = () => [m("2026-11-02T15:03:12-03:00"), m("2026-11-02T18:00:06-03:00"), m("2026-11-02T19:12:23-03:00"), m("2026-11-03T00:11:35-03:00")];

test("caso real (Maria, 02→03/11): UMA jornada completa no dia 02/11, 4 papéis, saída com +1, 7h56 trabalhadas, 1h12 de intervalo, 2h11 noturnas", () => {
  const { jornadas, inconsistencias } = jorn(MARIA());
  assert.equal(inconsistencias.length, 0);
  assert.equal(jornadas.length, 1);
  const j = jornadas[0];
  assert.equal(j.dia, "2026-11-02"); assert.equal(j.incompleta, false); assert.equal(j.atravessaMeiaNoite, true);
  assert.deepEqual(j.marcacoes.map((x) => [x.hora, x.papel, x.mais1, x.dia]), [["15:03", "ENTRADA", false, "2026-11-02"], ["18:00", "SAIDA_INTERVALO", false, "2026-11-02"], ["19:12", "RETORNO", false, "2026-11-02"], ["00:11", "SAIDA", true, "2026-11-03"]]);
  assert.equal(j.trabalhadoSeg, horas(7, 56, 6), "2:56:54 + 4:59:12");
  assert.equal(j.intervaloSeg, horas(1, 12, 17));
  assert.deepEqual(j.sinais, [], "intervalo de 1h12: sem ambiguidade");
  // consolidação (cálculos) e apuração (calendário) usam a MESMA reconstrução
  const cons = dom.consolidarHoras({ competencia: "2026-11", marcacoes: MARIA(), ajustes: [], regras: NOTURNO, jornadas: [] });
  assert.deepEqual(cons.detalhe.map((d) => [d.dia, d.trabalhadosSeg]), [["2026-11-02", horas(7, 56, 6)]]);
  assert.equal(cons.detalhe[0].noturnosRelogioSeg, horas(2, 11, 35), "22:00:00 → 00:11:35");
  const ap = apurarJornada({ marcacoes: MARIA(), escalas: [], regras: NOTURNO, inicio: "2026-11-01", fim: "2026-11-05" });
  const d2 = ap.dias.find((d) => d.dia === "2026-11-02"); const d3 = ap.dias.find((d) => d.dia === "2026-11-03");
  assert.equal(d2.realizadoSeg, horas(7, 56, 6)); assert.equal(d2.marcacoes, 4, "as 4 batidas pertencem ao dia da jornada");
  assert.equal(d3.marcacoes, 0, "03/11 não ganha a saída como se fosse uma entrada");
  assert.equal(d2.noturnoRelogioSeg, horas(2, 11, 35)); assert.equal(d2.pares, 2);
  assert.deepEqual(ap.totais.diasInconsistentes, 0);
});

test("entrada e saída no mesmo dia; duas jornadas distintas no mesmo dia (folga > 4 h)", () => {
  const a = jorn([m("2026-11-10T08:00:00-03:00"), m("2026-11-10T12:00:00-03:00"), m("2026-11-10T13:00:00-03:00"), m("2026-11-10T17:00:00-03:00")]);
  assert.equal(a.jornadas.length, 1); assert.equal(a.jornadas[0].trabalhadoSeg, horas(8)); assert.equal(a.jornadas[0].atravessaMeiaNoite, false);
  const b = jorn([m("2026-11-10T07:00:00-03:00"), m("2026-11-10T11:00:00-03:00"), m("2026-11-10T19:00:00-03:00"), m("2026-11-10T23:00:00-03:00")]);
  assert.equal(b.jornadas.length, 2, "gap de 8 h: são dois turnos");
  assert.deepEqual(b.jornadas.map((j) => [j.dia, j.trabalhadoSeg, j.sinais]), [["2026-11-10", horas(4), []], ["2026-11-10", horas(4), []]]);
});

test("jornada 18h–06h; intervalo depois da meia-noite continua no dia da entrada; 12x36 (folga de 36 h) separa os plantões", () => {
  const n = jorn([m("2026-11-04T18:00:00-03:00"), m("2026-11-05T00:00:00-03:00"), m("2026-11-05T01:00:00-03:00"), m("2026-11-05T06:00:00-03:00"),
    m("2026-11-06T18:00:00-03:00"), m("2026-11-07T06:00:00-03:00")]);
  assert.deepEqual(n.jornadas.map((j) => [j.dia, j.trabalhadoSeg, j.marcacoes.length]), [["2026-11-04", horas(11), 4], ["2026-11-06", horas(12), 2]]);
  const cons = dom.consolidarHoras({ competencia: "2026-11", marcacoes: [m("2026-11-04T18:00:00-03:00"), m("2026-11-05T00:00:00-03:00"), m("2026-11-05T01:00:00-03:00"), m("2026-11-05T06:00:00-03:00")], ajustes: [], regras: NOTURNO, jornadas: [] });
  assert.deepEqual(cons.detalhe.map((d) => d.dia), ["2026-11-04"], "o retorno de 01:00 NÃO vira um dia 05/11 separado (o motor antigo dividia)");
  assert.equal(cons.detalhe[0].trabalhadosSeg, horas(11));
  assert.equal(cons.detalhe[0].noturnosRelogioSeg, horas(6), "22:00→00:00 (2 h) + 01:00→05:00 (4 h)");
});

test("virada de mês: jornada iniciada em 30/11 e encerrada em 01/12 pertence a 30/11 (novembro), nunca a dezembro", () => {
  const marcs = [m("2026-11-30T19:00:00-03:00"), m("2026-11-30T23:00:00-03:00"), m("2026-12-01T00:30:00-03:00"), m("2026-12-01T04:30:00-03:00")];
  const nov = dom.consolidarHoras({ competencia: "2026-11", marcacoes: marcs, ajustes: [], regras: [], jornadas: [] });
  const dez = dom.consolidarHoras({ competencia: "2026-12", marcacoes: marcs, ajustes: [], regras: [], jornadas: [] });
  assert.deepEqual(nov.detalhe.map((d) => [d.dia, d.trabalhadosSeg]), [["2026-11-30", horas(8)]]);
  assert.equal(dez.detalhe.length, 0, "nada da jornada de 30/11 aparece em dezembro");
});

test("batida realmente ausente: cluster ímpar fica visível e INCOMPLETO; marcação solta nunca é emparelhada à força nem inventada", () => {
  const r = jorn([m("2026-11-12T08:00:00-03:00"), m("2026-11-12T12:00:00-03:00"), m("2026-11-12T13:00:00-03:00")]);
  assert.equal(r.inconsistencias.length, 1); assert.equal(r.inconsistencias[0].codigo, "ENTRADA_SEM_SAIDA");
  assert.equal(r.jornadas.filter((j) => j.marcacoes[0].papel === "SOLTA").length, 1);
  assert.equal(r.jornadas.find((j) => j.marcacoes[0].papel === "SOLTA").marcacoes[0].papel, "SOLTA");
  assert.equal(r.jornadas.find((j) => j.marcacoes[0].papel !== "SOLTA").trabalhadoSeg, horas(4));
  assert.ok(r.jornadas.every((j) => j.incompleta && j.sinais.includes("CLUSTER_COM_BATIDA_FALTANTE_OU_SOBRANDO")), "o cluster inteiro vai para conferência");
});

test("batida duplicada (mesmo segundo) fica fora do cálculo e é listada; batida ajustada usa o novo horário e preserva a original", () => {
  const a = m("2026-11-13T08:00:00-03:00"); const dup = m("2026-11-13T08:00:00-03:00"); const b = m("2026-11-13T12:00:00-03:00");
  const r = jorn([a, dup, b]);
  assert.equal(r.duplicadas.length, 1); assert.equal(r.duplicadas[0].marcacaoId, dup.id);
  assert.equal(r.jornadas.length, 1); assert.equal(r.jornadas[0].trabalhadoSeg, horas(4));
  const ef = dom.marcacoesEfetivas([a, b], [{ id: "aj", tipo: "ALTERAR_HORARIO", marcacaoId: b.id, novoMomento: "2026-11-13T13:00:00-03:00", situacao: "ATIVO" }]);
  const j = dom.reconstruirJornadas(ef).jornadas[0];
  assert.equal(j.trabalhadoSeg, horas(5)); assert.equal(j.marcacoes[1].ajustada, true);
  assert.equal(b.momento, "2026-11-13T12:00:00-03:00", "a marcação original não é alterada");
});

test("faixas ambíguas são sinalizadas para conferência (intervalo de 3 h junta; folga de 5 h separa) — nenhuma associação silenciosa", () => {
  const junta = jorn([m("2026-11-14T08:00:00-03:00"), m("2026-11-14T11:00:00-03:00"), m("2026-11-14T14:00:00-03:00"), m("2026-11-14T18:00:00-03:00")]);
  assert.equal(junta.jornadas.length, 1); assert.ok(junta.jornadas[0].sinais.includes("ASSOCIACAO_A_CONFERIR"));
  const separa = jorn([m("2026-11-15T08:00:00-03:00"), m("2026-11-15T11:00:00-03:00"), m("2026-11-15T16:00:00-03:00"), m("2026-11-15T20:00:00-03:00")]);
  assert.equal(separa.jornadas.length, 2); assert.ok(separa.jornadas.every((j) => j.sinais.includes("SEPARADA_POR_FOLGA_DE_4H_A_6H")));
});

test("nenhuma marcação é usada em duas jornadas; soma das jornadas = consolidado = apuração (motor único) em um mês misto", () => {
  const marcs = [...MARIA(), m("2026-11-04T18:00:00-03:00"), m("2026-11-05T00:00:00-03:00"), m("2026-11-05T01:00:00-03:00"), m("2026-11-05T06:00:00-03:00"),
    m("2026-11-06T08:00:00-03:00"), m("2026-11-06T12:00:00-03:00"), m("2026-11-30T19:00:00-03:00"), m("2026-12-01T03:00:00-03:00")];
  const r = jorn(marcs);
  const ids = r.jornadas.flatMap((j) => j.marcacoes.map((x) => x.id));
  assert.equal(new Set(ids).size, ids.length, "sem reuso");
  const cons = dom.consolidarHoras({ competencia: "2026-11", marcacoes: marcs, ajustes: [], regras: NOTURNO, jornadas: [] });
  const ap = apurarJornada({ marcacoes: marcs, escalas: [], regras: NOTURNO, inicio: "2026-11-01", fim: "2026-11-30" });
  const somaJ = r.jornadas.filter((j) => j.dia.startsWith("2026-11")).reduce((t, j) => t + j.trabalhadoSeg, 0);
  assert.equal(cons.totais.trabalhadosSeg, somaJ);
  assert.equal(ap.totais.realizadoSeg, somaJ);
  assert.equal(cons.totais.noturnosRelogioSeg, ap.totais.noturnoRelogioSeg);
  for (const d of cons.detalhe) assert.equal(ap.dias.find((x) => x.dia === d.dia).realizadoSeg, d.trabalhadosSeg, `dia ${d.dia}`);
});

test("erro de paridade fica CONTIDO no cluster: o dia 17 (3 batidas) é sinalizado e o dia 18 (4 batidas) continua completo; turno longo é sinalizado", () => {
  const marcs = [m("2026-11-17T16:04:00-03:00"), m("2026-11-17T16:04:00-03:00"), m("2026-11-17T19:09:42-03:00"), m("2026-11-17T19:30:00-03:00"),
    m("2026-11-18T10:24:38-03:00"), m("2026-11-18T16:02:41-03:00"), m("2026-11-18T17:03:35-03:00"), m("2026-11-18T19:00:00-03:00")];
  const r = jorn(marcs);
  assert.equal(r.duplicadas.length, 1);
  const d17 = r.jornadas.filter((j) => j.marcacoes.some((x) => x.dia === "2026-11-17")); const d18 = r.jornadas.filter((j) => j.dia === "2026-11-18");
  assert.ok(d17.every((j) => j.incompleta && j.sinais.includes("ASSOCIACAO_A_CONFERIR")));
  assert.equal(d18.length, 1); assert.equal(d18[0].incompleta, false); assert.deepEqual(d18[0].sinais, []);
  assert.equal(d18[0].trabalhadoSeg, horas(5, 38, 3) + horas(1, 56, 25));
  const longa = jorn([m("2026-11-17T19:09:42-03:00"), m("2026-11-18T07:24:38-03:00")]);
  assert.ok(longa.jornadas[0].sinais.includes("TRABALHO_ACIMA_DE_12H"));
});
