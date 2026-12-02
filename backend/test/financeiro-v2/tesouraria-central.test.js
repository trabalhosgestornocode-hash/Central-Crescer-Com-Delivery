// Financeiro 3.0 — consulta /tesouraria e o bloco do Caixa Físico na /visao-geral. Dados SINTÉTICOS, em memória.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONSULTAS } from "../../src/modules/fv2-integracao/consultas.js";
import { ctx, montar } from "./helpers/cenario.js";

const c = ctx();
test("TC-1 /tesouraria e /visao-geral trazem o resumo do caixa físico (declarado × conferido × pendente), sem listas de dias", async () => {
  const { nucleo: n } = montar({ relogio: () => new Date("2026-11-25T15:00:00.000Z") });
  await n.configurarUnidade(c, { nomeExibicao: "Loja sintética", justificativa: "Teste sintético." });
  await n.definirFundoFixo(c, { valorCentavos: 10600, vigenteDesde: "2026-11-01", justificativa: "Fundo fixo sintético." });
  await n.registrarSangria(c, { chave: "s1", data: "2026-11-10", caixa: "1", valorCentavos: 5000, origem: "MANUAL", descricao: "sintética" }).catch(() => null);
  const t = await CONSULTAS["/tesouraria"](n, c, { competencia: "2026-11" });
  assert.equal(t.competencia, "2026-11");
  assert.ok(t.financeiro.saldoBancario);
  assert.deepEqual(Object.keys(t.caixaFisico).sort(), ["cofre", "contagem", "emTransito", "fundoFixoConfigurado", "periodo", "sangriasPendentes"]);
  assert.equal(t.caixaFisico.fundoFixoConfigurado, true);
  assert.deepEqual(t.caixaFisico.periodo, { inicio: "2026-11-01", fim: "2026-11-30" });
  const vg = await CONSULTAS["/visao-geral"](n, c, { competencia: "2026-11" });
  assert.deepEqual(vg.caixaFisico, t.caixaFisico);
});

test("TC-2 sem a consulta do caixa físico (núcleo antigo): a Visão Geral abre igual, sem o bloco", async () => {
  const { nucleo: n } = montar({ relogio: () => new Date("2026-11-25T15:00:00.000Z") });
  const semCf = { ...n, consultarCaixaFisico: undefined };
  const vg = await CONSULTAS["/visao-geral"](semCf, c, { competencia: "2026-11" });
  assert.equal(vg.caixaFisico, null);
  assert.ok(vg.financeiro);
});
