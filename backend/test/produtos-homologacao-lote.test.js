// Homologação em lote com dependências e estados independentes — dados sintéticos.
import { test } from "node:test";
import assert from "node:assert/strict";
process.env.SUPABASE_URL ||= "http://127.0.0.1:1"; process.env.SUPABASE_SERVICE_ROLE_KEY ||= "ficticio"; process.env.SUPABASE_ANON_KEY ||= "ficticio";
const { planejarHomologacao } = await import("../src/modules/produtos/homologacao.js");
const { diagnosticarOrganizacao } = await import("../src/modules/produtos/diagnostico.js");
const { montarCatalogo } = await import("../src/modules/produtos/catalogoIndicadores.js");

function grafo(produtos, linhas, precoInsumo = 0.1) {
  const m = (k) => new Map(produtos.map((p) => [p.id, p[k]]));
  const fichaByProd = new Map();
  linhas.forEach(([pid, ref, q = 10], n) => {
    if (!fichaByProd.has(pid)) fichaByProd.set(pid, []);
    fichaByProd.get(pid).push({ id: `f${n}`, produto_id: pid, quantidade: q, ...(ref === "i" ? { insumo_id: "i" } : { subproduto_id: ref }) });
  });
  return { insumoById: new Map([["i", { id: "i", nome: "I", unidade_medida: "g", preco_unitario: precoInsumo }]]), produtos, fichaByProd, nomeProdById: m("nome"),
    rendimentoById: m("rendimento"), homologacaoById: m("homologacao"), homologadoCustoById: m("homologado_custo"), homologacaoMotivoById: m("homologacao_motivo"), unidadeRendimentoById: m("unidade_rendimento") };
}
const P = (id, extra = {}) => ({ id, nome: id.toUpperCase(), tipo: "outro", vendavel: true, ativo: true, rendimento: 1, homologacao: "pendente", ...extra });
const PREP = (id, extra = {}) => P(id, { tipo: "submontagem", vendavel: false, rendimento: 100, unidade_rendimento: "g", ...extra });
const plano = (g) => planejarHomologacao(diagnosticarOrganizacao(g).produtos, g);

test("preparações entram antes dos produtos que as usam", () => {
  const g = grafo([P("bolo"), PREP("creme"), PREP("base")], [["bolo", "creme"], ["creme", "base", 100], ["base", "i", 100]]);
  const p = plano(g);
  assert.deepEqual(["base", "creme", "bolo"].map((i) => [p.get(i).elegivel, p.get(i).ordem]), [[true, 0], [true, 1], [true, 2]]);
});

test("preparação bloqueada bloqueia toda a cadeia, com o motivo", () => {
  const g = grafo([P("bolo"), PREP("creme")], [["bolo", "creme"]]); // creme sem componentes
  const p = plano(g);
  assert.equal(p.get("creme").elegivel, false);
  assert.equal(p.get("bolo").elegivel, false);
  assert.match(p.get("bolo").motivos.join(" "), /CREME/);
});

test("preparação homologada libera o produto; padronizada (franquia) fica fora do fluxo", () => {
  const g = grafo([P("bolo"), PREP("creme", { homologacao: "homologada" }), P("sub", { homologacao: "nao_aplicavel" })], [["bolo", "creme"], ["creme", "i", 100], ["sub", "i"]]);
  const p = plano(g);
  assert.deepEqual([p.get("bolo").elegivel, p.get("bolo").depende_de, p.get("sub").elegivel], [true, [], false]);
});

test("quatro estados independentes: homologada pausada, sem preço e com custo perdido", () => {
  const g = grafo([P("a", { homologacao: "homologada", pausado: true, homologado_custo: 1 }), P("b", { homologacao_motivo: "composicao_alterada" })], [["a", "i"], ["b", "i"]], 0);
  const r = montarCatalogo({ grafo: g, precos: new Map(), condicoes: { configurado: false, canais: [] }, diag: diagnosticarOrganizacao(g, { incluirInativos: true }) });
  const [a, b] = ["a", "b"].map((i) => r.itens.find((x) => x.id === i));
  assert.deepEqual([a.disponibilidade, a.homologacao, a.situacao_tecnica, a.custo_pendente, a.preco_validado], ["pausado", "homologada", "apta", true, false]);
  assert.deepEqual([b.disponibilidade, b.homologacao, b.situacao_tecnica], ["ativo", "pendente", "em_revisao"]);
});
