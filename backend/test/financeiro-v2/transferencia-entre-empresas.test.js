// 10/12/2026 — movimento entre empresas (puro, sintético): sequência no próprio escopo, finalidade sem presumir dívida, espelho candidato.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ehTransferenciaDireta, parearTransferenciasEspelhadas, reconhecerMovimentoEntreEmpresas } from "../../src/modules/financeiro-v2/dominio/transferenciaEntreEmpresas.js";

const L = (o) => ({ propostaId: o.id, sentido: o.s, valorCentavos: o.v, data: o.d, historico: o.h, situacao: "REGISTRADA" });
const entrada = L({ id: "E", s: "ENTRADA", v: 1512165, d: "2026-11-25", h: "TRANSFERENCIA PESSOA SINTETICA - IB ( Doc.: 1 )" });
const saidaBnb = L({ id: "S", s: "SAIDA", v: 1512165, d: "2026-11-25", h: "LIQUIDACAO DE EMPRESTIMO SINTETICO - IB ( Doc.: 2 / BNB )" });

test("TE-1 entrada por transferência + saída igual: repasse para terceiro provável, dívida não presumida, nada criado", () => {
  const r = reconhecerMovimentoEntreEmpresas(entrada, [saidaBnb]);
  assert.equal(r.finalidades[0].codigo, "REPASSE_TERCEIRO");
  assert.equal(r.titularidade, "NAO_PRESUMIDA");
  assert.match(r.aviso, /não é presumida/);
  const s = reconhecerMovimentoEntreEmpresas(saidaBnb, [entrada]);
  assert.ok(s.sequencia.length === 2 && s.finalidades[0].confianca === "PROVAVEL");
});

test("TE-2 transferência sem sequência nem reembolso aberto: movimento sem finalidade comprovada", () => {
  const so = L({ id: "X", s: "SAIDA", v: 500000, d: "2026-11-25", h: "TRANSFERENCIA PESSOA SINTETICA - IB" });
  assert.equal(reconhecerMovimentoEntreEmpresas(so, []).finalidades[0].codigo, "SEM_FINALIDADE_COMPROVADA");
  const pix = L({ id: "P", s: "SAIDA", v: 100, d: "2026-11-25", h: "DEBITO PAGAMENTO PIX / FORNECEDOR" });
  assert.equal(reconhecerMovimentoEntreEmpresas(pix, []), null);
});

test("TE-3 reembolso: operação entre empresas em aberto do mesmo valor", () => {
  const e = L({ id: "R", s: "ENTRADA", v: 649560, d: "2026-11-30", h: "TRANSFERENCIA SUBWAY SACI LTDA - IB" });
  const r = reconhecerMovimentoEntreEmpresas(e, [], { intercompanyAbertas: [{ id: "IC1", papel: "CREDORA", saldoCentavos: 649560, contraparteNome: "Outra Empresa" }] });
  assert.ok(r.finalidades.some((f) => f.codigo === "REEMBOLSO"));
  const errado = reconhecerMovimentoEntreEmpresas(e, [], { intercompanyAbertas: [{ id: "IC1", papel: "DEVEDORA", saldoCentavos: 649560 }] });
  assert.ok(!errado.finalidades.some((f) => f.codigo === "REEMBOLSO"), "papel oposto não reembolsa");
});

test("TE-4 espelho: par único é candidato; dois candidatos viram ambíguo; só cada lista informada é lida", () => {
  const a = [L({ id: "A1", s: "SAIDA", v: 1512165, d: "2026-11-25", h: "TRANSFERENCIA X - IB" })];
  const b = [L({ id: "B1", s: "ENTRADA", v: 1512165, d: "2026-11-25", h: "TRANSFERENCIA X - IB" })];
  assert.equal(parearTransferenciasEspelhadas(a, b).pares[0].nivel, "PROVAVEL");
  const b2 = [...b, L({ id: "B2", s: "ENTRADA", v: 1512165, d: "2026-11-26", h: "TRANSFERENCIA X - IB" })];
  assert.equal(parearTransferenciasEspelhadas(a, b2).pares[0].nivel, "AMBIGUA");
  assert.equal(ehTransferenciaDireta("CREDITO RECEBIMENTO DE PIX"), false);
});

import { comporSaidaIntegral } from "../../src/modules/financeiro-v2/dominio/transferenciaEntreEmpresas.js";
test("TE-5 despesa dividida: água fecha exato; FIT deixa residual sem classificar; sem identidade não compõe", () => {
  const agua = L({ id: "AG", s: "SAIDA", v: 104312, d: "2026-11-12", h: "PAGAMENTO CONCESSIONARIA SINTETICA" });
  const ent = [L({ id: "EA", s: "ENTRADA", v: 20862, d: "2026-11-05", h: "TRANSFERENCIA OUTRA EMPRESA - IB" })];
  const contas = [{ id: "C1", valorCentavos: 83450, situacao: "QUITADA", contraparteNome: "Concessionária", identidade: true, pagamentosRegistrados: 1, liquidadoCentavos: 83450 }];
  const r = comporSaidaIntegral(agua, ent, contas);
  assert.equal(r.composicoes[0].residualCentavos, 0);
  assert.equal(r.composicoes[0].partePropria.pagamentosRegistrados, 1);
  const fit = L({ id: "F", s: "SAIDA", v: 885102, d: "2026-11-25", h: "PAGAMENTO ENERGIA SINTETICA" });
  const rf = comporSaidaIntegral(fit, [L({ id: "EF", s: "ENTRADA", v: 216795, d: "2026-11-25", h: "TRANSFERENCIA OUTRA EMPRESA - IB" })], [{ id: "C2", valorCentavos: 650386, situacao: "QUITADA", contraparteNome: "Energia", identidade: true }]);
  assert.equal(rf.composicoes[0].residualCentavos, 17921);
  assert.match(rf.composicoes[0].explicacao, /sem explicação/);
  assert.equal(comporSaidaIntegral(agua, ent, [{ ...contas[0], identidade: false }]).composicoes.length, 0, "soma sem o mesmo favorecido é coincidência");
});
