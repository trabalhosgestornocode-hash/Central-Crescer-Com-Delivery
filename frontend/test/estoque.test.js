// Estoque 2.0 — frontend sem navegador: regras da tela e ligação com o menu (dados sintéticos).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const src = (f) => readFileSync(join(aqui, "..", "src", f), "utf8");

// estoque.js importa utils/sessao/api (que tocam o DOM só ao serem usados); stub mínimo de ambiente.
globalThis.window ??= { location: { origin: "http://x", search: "" }, addEventListener() {} };
globalThis.document ??= { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.sessionStorage ??= globalThis.localStorage;
let M;
try { M = await import("../src/estoque.js"); } catch (e) { M = { erro: e }; }

test("o módulo da tela carrega", () => assert.ok(!M.erro, String(M.erro)));

test("abas por permissão: consulta vê 4; sem cmv.ver não há Fechamento; configurar só com permissão", () => {
  const com = (...p) => (x) => p.includes(x);
  assert.deepEqual(M.abasVisiveis(com("estoque.ver")).map((a) => a.id), ["visao", "saldos", "movimentacoes", "inventarios"]);
  assert.ok(!M.abasVisiveis(com("estoque.ver", "estoque.movimentar")).some((a) => a.id === "fechamento"));
  assert.ok(M.abasVisiveis(com("estoque.ver", "cmv.ver")).some((a) => a.id === "fechamento"));
  assert.ok(!M.abasVisiveis(com("estoque.ver", "estoque.movimentar")).some((a) => a.id === "configuracoes"));
  assert.equal(M.abasVisiveis(com("estoque.ver", "estoque.movimentar", "estoque.inventariar", "estoque.aprovar", "estoque.configurar", "cmv.ver")).length, 8);
});

test("saldo indisponível e não inventariado nunca viram zero", () => {
  const n = (v) => String(v);
  assert.equal(M.textoSaldo({ situacao: "indisponivel", quantidade: null, unidade: "kg" }, n), "Indisponível");
  assert.equal(M.textoSaldo({ situacao: "nao_inventariado", quantidade: null, unidade: "kg" }, n), "Não inventariado");
  assert.equal(M.textoSaldo({ situacao: "ok", quantidade: 0, unidade: "un" }, n), "0 un");
});

test("resumo da contagem separa não contado de zero confirmado", () => {
  const r = M.recontarResumo([{ situacao: "contado" }, { situacao: "zero_confirmado" }, { situacao: "nao_contado" }, { situacao: "recontagem" }]);
  assert.deepEqual(r, { total: 4, contados: 1, zero_confirmado: 1, nao_contados: 1, recontagem: 1, progresso_pct: 50 });
});

test("chave de idempotência: formato aceito pelo backend e distinta a cada formulário", () => {
  const a = M.novaChave("lancar-entradas"); const b = M.novaChave("lancar-entradas");
  assert.match(a, /^[A-Za-z0-9:_.-]{8,120}$/); assert.notEqual(a, b);
});

test("ligação: menu usa inventory_v2 como transição; router só abre a tela nova com o módulo; CSS versionado", () => {
  assert.match(src("config.js"), /id: "estoque".*modulo: "inventory", moduloTransicao: "inventory_v2"/);
  assert.match(src("router.js"), /item\.id === "estoque" && temModulo\("inventory_v2"\)\) import\("\.\/estoque\.js"\)/);
  assert.match(readFileSync(join(aqui, "..", "index.html"), "utf8"), /\/src\/estoque\.css\?v=\d+/);
});

test("a tela não usa diálogos nativos e não fala com vendas/baixa", () => {
  const s = src("estoque.js");
  assert.doesNotMatch(s, /window\.(prompt|confirm|alert)\s*\(/);
  const a = src("api.js").split("// Estoque 2.0")[1] ?? "";
  assert.ok(a.length > 100); assert.doesNotMatch(a, /venda|baixa/i);
});

// ---- mobile (07/12): regras puras dos formulários novos
test("−/+ da contagem: decimal brasileiro, nunca negativo", () => {
  assert.equal(M.passoQuantidade("2,5", 1), "3,5");
  assert.equal(M.passoQuantidade("", 1), "1");
  assert.equal(M.passoQuantidade("0,4", -1), "0");
  assert.equal(M.passoQuantidade("1.234,5", 1), "1235,5");
});
test("motivos de saída viram os tipos do razão (sem tipo novo) e o motivo vai escrito", () => {
  assert.deepEqual(M.saidaDoMotivo("desperdicio", ""), { tipo: "perda", justificativa: "Desperdício" });
  assert.deepEqual(M.saidaDoMotivo("consumo_equipe", "almoço"), { tipo: "consumo_interno", justificativa: "Consumo da equipe: almoço" });
  assert.equal(M.saidaDoMotivo("vencimento").tipo, "vencimento");
  assert.throws(() => M.saidaDoMotivo("outra", ""), /Descreva/);
  assert.throws(() => M.saidaDoMotivo("venda", "x"), /motivo/);
  const tipos = new Set(M.MOTIVOS_SAIDA.map((m) => m.tipo));
  assert.deepEqual([...tipos].sort(), ["consumo_interno", "perda", "vencimento"], "nenhum motivo dá baixa por venda nem ajuste");
});
test("rascunho isolado por conta, perfil, empresa e unidade", () => {
  const a = M.escopoRascunho({ usuario: { id: "u" }, perfil: { id: "p" }, empresa: { id: "e" }, unidade: { id: "1" } });
  const b = M.escopoRascunho({ usuario: { id: "u" }, perfil: { id: "p" }, empresa: { id: "e" }, unidade: { id: "2" } });
  const c = M.escopoRascunho({ usuario: { id: "u" }, perfil: { id: "q" }, empresa: { id: "e" }, unidade: { id: "1" } });
  assert.notEqual(a, b); assert.notEqual(a, c);
});
test("falha de rede ≠ recusa do servidor", () => {
  assert.equal(M.falhaDeRede(new TypeError("Failed to fetch")), true);
  const recusa = Object.assign(new Error("O saldo ficaria negativo"), { status: 422 });
  assert.equal(M.falhaDeRede(recusa), false);
});
test("filtros da contagem: zero confirmado conta como contado; não contado ≠ zero", () => {
  const f = Object.fromEntries(M.FILTROS_INV.map((x) => [x.id, x.ok]));
  assert.equal(f.contados({ situacao: "zero_confirmado" }), true);
  assert.equal(f.nao_contados({ situacao: "zero_confirmado" }), false);
  assert.equal(f.recontar({ situacao: "recontagem" }), true);
});
