// 04/12/2026 — Fechamento do mês (painel por unidade). Dados 100% SINTÉTICOS do ambiente demonstrativo; o motor calcula.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as fm from "../financeiro-v2/telasFechamentoMes.js";
import { criarDemo, UNIDADES } from "../../backend/scripts/fv2/demoInterface.mjs";

let demo;
const U1 = UNIDADES[0].id;
const arquivo = (nome) => readFileSync(fileURLToPath(new URL(`../financeiro-v2/${nome}`, import.meta.url)), "utf8");
before(async () => { demo = await criarDemo({ relogio: () => new Date("2026-12-04T15:00:00Z") }); });

test("FM-1 painel de novembro: 10 áreas com estado, motivo, contagem; nunca declara fechado com pendência", async () => {
  const r = await demo.responder("/api/fv2/fechamento-do-mes", { unidade: U1, competencia: "2026-11" }, "gestor");
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const d = r.corpo;
  assert.equal(d.areas.length, 10);
  assert.equal(d.podeDeclararFechado, false);
  const html = fm.fechamentoDoMes(d, { unidadeNome: "Unidade" });
  assert.ok(html.includes("O mês ainda não pode ser fechado"));
  for (const t of ["Faturamento", "Despesas e classificações", "Contas a pagar", "Contas a receber", "Extratos bancários", "Conciliações", "Sangrias", "Tributos", "Documentos faltantes", "Integridade da DRE"]) assert.ok(html.includes(t), t);
  assert.ok(html.indexOf("Pendente") < html.indexOf("Não aplicável"), "pendências primeiro");
  assert.ok(html.includes("#/conferencias?competencia=2026-11"), "cada área leva aos registros");
  assert.ok(!/\d{4}-\d{2}-\d{2}/.test(html.replace(/competencia=\d{4}-\d{2}/g, "")), "datas em formato brasileiro");
  assert.ok(!/style="/.test(html) && !/<script/i.test(html));
});

test("FM-2 mês completo (sintético): veredito positivo, e ainda assim a tela não fecha nada", () => {
  const areas = ["FATURAMENTO", "DRE"].map((codigo) => ({ codigo, titulo: codigo, estado: "COMPLETO", rotuloEstado: "Completo", resumo: "ok", itens: [], destino: null, bloqueia: false }));
  const html = fm.fechamentoDoMes({ competencia: "2026-10", dataBase: "2026-12-04", podeDeclararFechado: true, motivo: "Todas as áreas estão completas.", contagem: { COMPLETO: 2 }, areas });
  assert.ok(html.includes("O mês pode ser fechado"));
  assert.ok(!/data-acao=/.test(html), "nenhuma ação de gravação nesta tela");
});

test("FM-3 ligação: rota, menu e estilo", () => {
  assert.ok(arquivo("app.js").includes('"fechamento-do-mes"') && arquivo("app.js").includes("fm.fechamentoDoMes("));
  assert.ok(arquivo("index.html").includes('href="#/fechamento-do-mes"'));
  assert.ok(arquivo("fv2.css").includes(".fm-area"));
});
