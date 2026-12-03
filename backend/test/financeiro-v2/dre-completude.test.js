// Financeiro 3.0 — completude da DRE (padrões achados na auditoria de 03/12/2026, com dados SINTÉTICOS).
import { test } from "node:test";
import assert from "node:assert/strict";
import { completudeDoMes } from "../../src/modules/financeiro-v2/dominio/completudeDre.js";

const rec = (canal, d, v = 1000) => ({ natureza: "RECEITA", classificacao: "RECEITA_OPERACIONAL", canal, dataOperacao: d, valorCentavos: v });
const cus = (d) => ({ natureza: "DESPESA", classificacao: "CUSTOS_OPERACIONAIS", dataOperacao: d, valorCentavos: 500 });
const desp = (d) => ({ natureza: "DESPESA", classificacao: "PESSOAL", dataOperacao: d, valorCentavos: 300 });

test("DC-1 canal com receita só até o dia 17 e outro até o 23, mês já encerrado: lacunas por canal; CMV e margem não confiáveis", () => {
  const c = completudeDoMes([rec("IFOOD", "2026-11-17"), rec("BALCAO", "2026-11-23"), rec("BALCAO", "2026-11-01"), cus("2026-11-05"), desp("2026-11-30")], "2026-11", "2026-12-03");
  assert.equal(c.situacao, "INCOMPLETA");
  assert.deepEqual(c.lacunas.map((x) => [x.tipo, x.canal, x.ate]), [["RECEITA_DO_CANAL_ATE", "BALCAO", "2026-11-23"], ["RECEITA_DO_CANAL_ATE", "IFOOD", "2026-11-17"]]);
  assert.equal(c.fimEsperado, "2026-11-30");
  assert.deepEqual([c.cmvConfiavel, c.margemConfiavel], [false, false]);
});

test("DC-2 receita sem nenhuma despesa nem custo (margem de ~100%): duas lacunas explícitas", () => {
  const c = completudeDoMes([rec("BALCAO", "2026-10-31")], "2026-10", "2026-12-03");
  assert.deepEqual(c.lacunas.map((x) => x.tipo).sort(), ["RECEITA_SEM_CUSTOS", "RECEITA_SEM_DESPESAS"]);
  assert.equal(c.margemConfiavel, false);
});

test("DC-3 mês corrente: o esperado é até ONTEM (não acusa o dia de hoje); mês completo sem lacunas", () => {
  const atual = completudeDoMes([rec("BALCAO", "2026-12-02"), cus("2026-12-01"), desp("2026-12-01")], "2026-12", "2026-12-03");
  assert.deepEqual([atual.situacao, atual.fimEsperado, atual.lacunas.length, atual.margemConfiavel], ["SEM_LACUNAS_DETECTADAS", "2026-12-02", 0, true]);
  const futuro = completudeDoMes([desp("2027-03-10")], "2027-03", "2026-12-03");
  assert.equal(futuro.situacao, "MES_FUTURO");
  assert.equal(completudeDoMes([], "2026-11", "2026-12-03").situacao, "SEM_DADOS");
  assert.equal(completudeDoMes([desp("2026-11-10")], "2026-11", "2026-12-03").lacunas[0].tipo, "DESPESAS_SEM_RECEITA");
});
