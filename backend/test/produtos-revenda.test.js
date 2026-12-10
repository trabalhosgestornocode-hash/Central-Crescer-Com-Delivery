// Produto de revenda: sem receita, custo de aquisição, fora da homologação. Dados sintéticos.
import { test } from "node:test";
import assert from "node:assert/strict";
process.env.SUPABASE_URL ||= "http://127.0.0.1:1"; process.env.SUPABASE_SERVICE_ROLE_KEY ||= "ficticio"; process.env.SUPABASE_ANON_KEY ||= "ficticio";
const { custoTotalProduto, custoDesconhecido, resumoProduto, componentesDiretos } = await import("../src/modules/produtos/custo.js");
const { diagnosticarOrganizacao, elegibilidadeHomologacao, dimensoesDaFicha } = await import("../src/modules/produtos/diagnostico.js");

function grafo(custo) {
  const produtos = [{ id: "agua", nome: "AGUA 500ML", tipo: "bebida", vendavel: true, ativo: true, rendimento: 1, revenda: true, custo_manual: custo, homologacao: "nao_aplicavel" }];
  const m = (k) => new Map(produtos.map((p) => [p.id, p[k]]));
  return { produtos, nomeProdById: m("nome"), rendimentoById: m("rendimento"), homologacaoById: m("homologacao"), unidadeRendimentoById: m("unidade_rendimento"),
    insumoById: new Map(), fichaByProd: new Map(), revendaById: new Map([["agua", custo]]) };
}
const item = (g) => diagnosticarOrganizacao(g).produtos[0];

test("sem custo: não pede receita, custo fica indisponível e não homologa", () => {
  const i = item(grafo(null));
  assert.deepEqual(i.pendencias.map((p) => p.codigo), ["custo_aquisicao_desconhecido"]);
  assert.equal(dimensoesDaFicha(i, { temPreco: true, temCondicoesCanal: true }).cmv_disponivel, false);
  assert.equal(elegibilidadeHomologacao(i).elegivel, false);
});
test("com custo de compra: completo, custo igual ao informado, ainda fora da homologação", () => {
  const g = grafo(1.8); const i = item(g);
  assert.deepEqual(i.pendencias, []);
  assert.equal(custoTotalProduto("agua", g), 1.8);
  assert.equal(dimensoesDaFicha(i, { temPreco: true, temCondicoesCanal: true }).cmv_disponivel, true);
  assert.equal(elegibilidadeHomologacao(i).elegivel, false);
});

function combo(custo) {
  const g = grafo(custo);
  g.produtos.push({ id: "combo", nome: "COMBO", tipo: "outro", vendavel: true, ativo: true, rendimento: 1, homologacao: "pendente" });
  g.nomeProdById.set("combo", "COMBO"); g.homologacaoById.set("combo", "pendente");
  g.insumoById.set("pao", { id: "pao", nome: "PAO", unidade_medida: "g", preco_unitario: 0.02 });
  g.fichaByProd.set("combo", [{ id: "l1", produto_id: "combo", subproduto_id: "agua", quantidade: 1 }, { id: "l2", produto_id: "combo", insumo_id: "pao", quantidade: 100 }]);
  return g;
}
test("combo com revenda SEM custo: custo desconhecido (nunca soma zero), não homologa", () => {
  const g = combo(null);
  assert.equal(custoDesconhecido("combo", g), true);
  const r = resumoProduto({ produtoId: "combo", grafo: g, precoVenda: 20 });
  assert.deepEqual([r.custo, r.cmv_homologado_pct], [null, null]);
  assert.equal(componentesDiretos("combo", g).find((c) => c.tipo === "submontagem").custo_aplicado, null);
  const item = diagnosticarOrganizacao(g).produtos.find((p) => p.id === "combo");
  assert.equal(elegibilidadeHomologacao(item).elegivel, false);
  assert.equal(dimensoesDaFicha(item, { temPreco: true, temCondicoesCanal: true }).cmv_disponivel, false);
});
test("combo com revenda COM custo: soma normalmente", () => {
  const g = combo(1.5);
  assert.equal(custoDesconhecido("combo", g), false);
  assert.equal(resumoProduto({ produtoId: "combo", grafo: g, precoVenda: 20 }).custo, 3.5);
});
