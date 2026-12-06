// 06/12/2026 — Nome da loja do iFood salvo na Central não aparecia na Visão Geral: o faturamento diário guardava o mês numa
// memória própria (fdMeses) que nunca era esvaziada. Agora toda ação confirmada esvazia também essa guarda. Nenhum cálculo muda.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { aoInvalidarCache, criarConsultor, enviar, invalidarCache } from "../financeiro-v2/consulta.js";

const resposta = (corpo, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => corpo });

test("ação confirmada esvazia o cache de consultas E as guardas inscritas (meses da Visão Geral)", async () => {
  const guarda = new Map([["u|2026-11", { lojasIfood: [{ nome: "Loja principal" }] }]]);
  const sair = aoInvalidarCache(() => guarda.clear());
  let leituras = 0;
  const c = criarConsultor(async () => { leituras += 1; return resposta({ leitura: leituras }); });
  await c.consultar("/api/fv2/faturamento-diario?mes=2026-11");
  await c.consultar("/api/fv2/faturamento-diario?mes=2026-11");
  assert.equal(leituras, 1, "a mesma consulta, em seguida, vem do cache curto");
  const r = await enviar("/api/fv2/acoes/importacao/ifood-conciliacao/nomear-loja", { loja: "x", nome: "Subway Saladas" }, {}, async () => resposta({ ok: true }));
  assert.equal(r.ok, true);
  assert.equal(guarda.size, 0, "a guarda do mês foi esvaziada");
  await c.consultar("/api/fv2/faturamento-diario?mes=2026-11");
  assert.equal(leituras, 2, "depois da ação, relê do servidor");
  sair();
});

test("ação recusada não esvazia nada; uma guarda com falha não impede as demais", async () => {
  const guarda = new Map([["k", 1]]);
  const sair1 = aoInvalidarCache(() => { throw new Error("falha"); });
  const sair2 = aoInvalidarCache(() => guarda.clear());
  await enviar("/x", {}, {}, async () => resposta({ mensagem: "recusada" }, false));
  assert.equal(guarda.size, 1);
  invalidarCache();
  assert.equal(guarda.size, 0);
  sair1(); sair2();
});

test("a Visão Geral inscreve os meses do faturamento diário na invalidação", () => {
  const app = readFileSync(new URL("../financeiro-v2/app.js", import.meta.url), "utf8");
  assert.match(app, /aoInvalidarCache\(\(\) => fdMeses\.clear\(\)\)/);
});
