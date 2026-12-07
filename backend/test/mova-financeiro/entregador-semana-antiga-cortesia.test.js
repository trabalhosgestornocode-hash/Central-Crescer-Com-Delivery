// 07/12 — produção: a MOVA mostrou a semana 23/11 da Subway como se fosse a atual (a 30/11 ainda não tinha fechamento), repetiu o
// fechamento inteiro para "Agradeço"/"Por favor" e respondeu "envie o PDF" a áudios. Dados sintéticos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { INTENCAO, TEXTO_FIXO, interpretarPergunta } from "../../src/modules/mova-financeiro/dominio/consultaEntregador.js";
import { mensagemSemanaEmApuracao } from "../../src/modules/mova-financeiro/aplicacao/entregadoresMova.js";
import { pendenciaDeNota } from "../../src/modules/mova-financeiro/dominio/entregadores.js";

const ctx = { hoje: "2026-12-07", vinculos: [] };
test("SA-1 cortesias curtas não repetem o fechamento; perguntas continuam perguntas", () => {
  for (const t of ["Agradeço", "Por favor", "Confere", "ok", "Obrigado", "valeu", "tá certo", "beleza"]) assert.equal(interpretarPergunta(t, ctx).intencao, INTENCAO.CORTESIA, t);
  assert.equal(interpretarPergunta("Valor do subway tá certo?", ctx).intencao, INTENCAO.VALOR);
  assert.equal(interpretarPergunta("quanto deu minha semana", ctx).intencao, INTENCAO.VALOR);
  assert.ok(!/R\$/.test(TEXTO_FIXO.CORTESIA), "cortesia não traz valores");
});
test("SA-2 semana encerrada sem fechamento: diz que está em apuração, sem valores de semana anterior", () => {
  const m = mensagemSemanaEmApuracao("2026-11-30", { empresa: "Subway Saci" });
  assert.match(m, /30\/11\/2026 a 06\/12\/2026 da Subway Saci ainda está em apuração/);
  assert.ok(!/R\$/.test(m));
});
test("SA-3 áudio nunca é tratado como nota", () => {
  const r = pendenciaDeNota({ entregador: { chave: "e" }, fechamento: null, midia: { mime: "audio/ogg" } });
  assert.equal(r.motivo, "AUDIO_NAO_SUPORTADO");
});
