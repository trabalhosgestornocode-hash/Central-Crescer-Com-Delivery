// 04/12/2026 — Painel de fechamento mensal (por unidade). Dados 100% SINTÉTICOS.
// O painel só compõe consultas existentes: ausência de dado nunca vira "completo", o mês não pode ser declarado fechado com
// pendência relevante, e só categoria tributária conta como tributo (convênio bancário sem guia não).
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONSULTAS } from "../../src/modules/fv2-integracao/consultas.js";
import { ctx, montar } from "./helpers/cenario.js";

const c = ctx();
const DEZ = new Date("2026-12-04T15:00:00.000Z");
const novo = () => montar({ relogio: () => DEZ }).nucleo;
const ESTADOS = ["COMPLETO", "PARCIAL", "PENDENTE", "EM_CONFERENCIA", "NAO_APLICAVEL"];

test("unidade sem dados: nada aparece como completo por falta de informação e o mês não pode ser fechado", async () => {
  const n = novo();
  const p = await CONSULTAS["/fechamento-do-mes"](n, c, { competencia: "2026-11" });
  assert.equal(p.competencia, "2026-11");
  assert.equal(p.mesEncerrado, true);
  assert.equal(p.areas.length, 10);
  for (const a of p.areas) assert.ok(ESTADOS.includes(a.estado), a.estado);
  const area = (k) => p.areas.find((a) => a.codigo === k);
  assert.notEqual(area("FATURAMENTO").estado, "COMPLETO", "sem relatório de venda não é mês completo");
  assert.equal(area("TRIBUTOS").estado, "EM_CONFERENCIA", "sem tributo lançado: conferir, nunca 'zero de imposto'");
  assert.equal(p.podeDeclararFechado, false);
  assert.match(p.motivo, /não pode ser declarado fechado/);
  assert.deepEqual(Object.keys(p.contagem).sort(), [...ESTADOS].sort());
});

test("tributos: só categoria tributária conta; aberto ou sem guia fica pendente; despesa comum não vira tributo", async () => {
  const n = novo();
  const base = { contraparteNova: { tipo: "FORNECEDOR", nome: "Órgão Sintético" }, competencia: "2026-11", dataEmissao: "2026-11-05", vencimento: "2026-11-20" };
  await n.registrarObrigacao(c, { ...base, valorOriginalCentavos: 12345, categoria: "TRIBUTOS_SOBRE_VENDAS", descricao: "Guia sintética" });
  await n.registrarObrigacao(c, { ...base, contraparteNova: { tipo: "FORNECEDOR", nome: "Convênio Sintético" }, valorOriginalCentavos: 4500, categoria: "DESPESAS_A_CLASSIFICAR", descricao: "Arrecadação de convênio" });
  const p = await n.consultarPainelDeFechamento(c, { competencia: "2026-11" });
  const trib = p.areas.find((a) => a.codigo === "TRIBUTOS");
  assert.equal(trib.estado, "PENDENTE");
  assert.match(trib.resumo, /^1 tributo/);
  assert.equal(trib.itens.length, 1);
  assert.equal(trib.itens[0].valorCentavos, 12345);
  assert.match(trib.itens[0].detalhe, /^pagar:/);
  const pagar = p.areas.find((a) => a.codigo === "CONTAS_A_PAGAR");
  assert.equal(pagar.estado, "EM_CONFERENCIA", "vencidas em aberto");
  assert.equal(pagar.itens.length, 2);
  assert.equal(p.podeDeclararFechado, false);
});

test("competência inválida é recusada", async () => {
  const n = novo();
  await assert.rejects(n.consultarPainelDeFechamento(c, { competencia: "11/2026" }));
  await assert.rejects(n.consultarPainelDeFechamento(c, { competencia: "2026-11", outro: 1 }));
});
