// Produto de revenda: sem receita, custo de aquisição, fora da homologação. Dados sintéticos.
import { test } from "node:test";
import assert from "node:assert/strict";
process.env.SUPABASE_URL ||= "http://127.0.0.1:1"; process.env.SUPABASE_SERVICE_ROLE_KEY ||= "ficticio"; process.env.SUPABASE_ANON_KEY ||= "ficticio";
const { custoTotalProduto } = await import("../src/modules/produtos/custo.js");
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
