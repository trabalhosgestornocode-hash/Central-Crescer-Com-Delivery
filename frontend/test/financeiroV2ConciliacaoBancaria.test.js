// 04/12/2026 — Central de Conciliação Bancária (Tesouraria → Conciliação Bancária).
// Dados 100% SINTÉTICOS do ambiente demonstrativo; o motor REAL calcula tudo.
// Rodar: node --test frontend/test/financeiroV2ConciliacaoBancaria.test.js
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as cb from "../financeiro-v2/telasConciliacaoBancaria.js";
import { criarDemo, UNIDADES } from "../../backend/scripts/fv2/demoInterface.mjs";

let demo;
const U1 = UNIDADES[0].id;
const PERIODO = { inicio: "2026-11-01", fim: "2026-11-30" };
const ok = async (caminho, params, perfil = "gestor") => { const r = await demo.responder(caminho, { unidade: U1, ...params }, perfil); assert.equal(r.status, 200, JSON.stringify(r.corpo)); return r.corpo; };
const csrf = async (perfil) => (await demo.responder("/api/fv2/sessao", {}, perfil)).corpo.csrf;
const agir = async (caminho, corpo, perfil = "administrador") => demo.agir(caminho, { unidade: U1, confirmar: true, ...corpo }, perfil, { csrf: await csrf(perfil) });
const arquivo = (nome) => readFileSync(fileURLToPath(new URL(`../financeiro-v2/${nome}`, import.meta.url)), "utf8");
const TODAS = ["conciliar", "aprovar", "vincular_pagamento"].map((p) => `financeiro_v2.${p}`);
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
// O extrato sintético de novembro vai até 20/11: a demonstração roda com data-base 25/11 (a mesma da plataforma simulada).
before(async () => { demo = await criarDemo({ relogio: () => new Date("2026-11-25T15:00:00Z") }); });

test("tela: saldos oficial × registrado, diferença sem ajuste, resumo por classe e linhas com situação", async () => {
  const d = await ok("/api/fv2/conciliacao-bancaria", PERIODO);
  const html = cb.conciliacaoBancaria(d, { permissoes: TODAS });
  assert.ok(html.includes("Saldo final do extrato") && html.includes("Saldo registrado no sistema") && html.includes("Diferença"));
  assert.ok(html.includes("Nada é ajustado para fechar"), "diferença explicada, nunca compensada");
  for (const rotulo of ["Comprovadas", "Prováveis", "Ambíguas", "Divergências", "Créditos sem classificação", "Débitos sem classificação"]) assert.ok(html.includes(rotulo), rotulo);
  assert.ok(html.includes("Possíveis registros em dobro"), "duplicidade do pagamento manual aparece");
  assert.ok(html.includes('data-detalhe="cb-linha:'), "cada linha abre o painel");
  assert.ok(html.includes('data-detalhe="cb-lote:'), "lote de comprovadas disponível a quem concilia");
  assert.ok(!cb.conciliacaoBancaria(d, { permissoes: [] }).includes("cb-lote:"), "sem permissão, sem botão de lote");
  assert.ok(!UUID.test(html.replace(/ref-[\w-]+/g, "")), "nenhum id interno exposto na demonstração");
  assert.ok(!/style="/.test(html), "sem estilo inline (CSP)");
  assert.ok(!/<script/i.test(html));
});

test("painel da linha ambígua: extrato e os dois pagamentos lado a lado, vínculo exige justificativa e nunca cria despesa", async () => {
  const d = await ok("/api/fv2/conciliacao-bancaria", { ...PERIODO, classe: "AMBIGUA" });
  assert.equal(d.linhas.length, 1);
  const det = await ok("/api/fv2/conciliacao-bancaria/linha", { id: d.linhas[0].propostaId });
  const html = cb.detalheDaLinha(det, { permissoes: TODAS });
  assert.ok(html.includes("cb-lado-a-lado") && html.includes("Linha do extrato"));
  assert.equal((html.match(/name="movimentacoes"/g) ?? []).length, 2, "dois candidatos para escolher");
  assert.ok(!/name="movimentacoes"[^>]*checked/.test(html), "ambígua nunca vem marcada");
  assert.ok(/name="justificativa" maxlength="500" required/.test(html), "justificativa obrigatória fora da comprovada");
  assert.ok(html.includes("Nenhuma saída, despesa ou baixa nova é criada"));
  assert.ok(html.includes("/propostas/marcar-nova"));
});

test("lote: prévia revalidada, só comprovadas entram; vincular pela ação; desfazer reabre a linha", async () => {
  const antes = await ok("/api/fv2/conciliacao-bancaria", PERIODO);
  const previa = await ok("/api/fv2/conciliacao-bancaria/previa-comprovadas", { conta: antes.conta.id, ...PERIODO });
  const html = cb.loteDeComprovadas(previa, { permissoes: TODAS });
  assert.ok(html.includes("Prévia revalidada agora, nada foi gravado"));
  const aptas = previa.itens.filter((i) => i.apta);
  assert.ok(aptas.length >= 1);
  const r = await agir("/api/fv2/acoes/conciliacao-bancaria/vincular-comprovadas", { conta: antes.conta.id, ...PERIODO, propostas: aptas.map((i) => i.propostaId).join(",") });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const depois = await ok("/api/fv2/conciliacao-bancaria", PERIODO);
  assert.equal(depois.resumo.conciliadas.quantidade, antes.resumo.conciliadas.quantidade + aptas.length);
  assert.equal(depois.saldos.finalRegistradoCentavos, antes.saldos.finalRegistradoCentavos, "vincular não cria movimentação: saldo registrado igual");
  // Desfazer uma conciliação: volta a pendente, auditável.
  const conc = depois.linhas.find((l) => l.situacao === "CONCILIADA");
  const det = await ok("/api/fv2/conciliacao-bancaria/linha", { id: conc.propostaId });
  assert.ok(cb.detalheDaLinha(det, { permissoes: TODAS }).includes("/conciliacao-bancaria/desfazer"));
  const des = await agir("/api/fv2/acoes/conciliacao-bancaria/desfazer", { proposta: conc.propostaId, justificativa: "Teste sintético de desfazer." });
  assert.equal(des.status, 200, JSON.stringify(des.corpo));
  const fim = await ok("/api/fv2/conciliacao-bancaria", PERIODO);
  assert.equal(fim.resumo.conciliadas.quantidade, depois.resumo.conciliadas.quantidade - 1);
});

test("ligação: rota, menu da Tesouraria, painéis e estilo próprio", () => {
  const app = arquivo("app.js");
  const index = arquivo("index.html");
  assert.ok(app.includes('"conciliacao-bancaria"') && app.includes("cb.conciliacaoBancaria(") && app.includes('"cb-linha": ["conciliacao-bancaria/linha"') && app.includes('tipo === "cb-lote"'));
  assert.ok(index.includes('href="#/conciliacao-bancaria"'));
  assert.ok(arquivo("fv2.css").includes(".cb-lado-a-lado"));
});
