// Catálogo visual (cards/lista): indicadores por produto e da carteira, sem inventar valores.
import { test } from "node:test";
import assert from "node:assert/strict";
import { montarCatalogo } from "../src/modules/produtos/catalogoIndicadores.js";
import { diagnosticarOrganizacao } from "../src/modules/produtos/diagnostico.js";

const ins = (id, preco, tipo = "outro") => ({ id, nome: id, tipo, unidade_medida: "g", preco_unitario: preco, ativo: true, custo_zero_declarado: false });
const prod = (id, extra = {}) => ({ id, nome: id, tipo: "outro", vendavel: true, ativo: true, homologacao: "pendente", rendimento: 1, unidade_rendimento: null, tamanho: null, imagem_url: null, ...extra });
const linha = (produto_id, insumo_id, quantidade) => ({ produto_id, insumo_id, subproduto_id: null, quantidade, ativo: true });

function cenario({ condicoes = { configurado: false, canais: [] }, precos = [] } = {}) {
  const insumos = [ins("arroz", 0.02), ins("caixa", 0.5, "embalagem"), ins("agua", null)];
  const produtos = [prod("bom", { tamanho: "15cm" }), prod("sem_custo"), prod("sem_preco"), prod("base", { tipo: "submontagem", vendavel: false, rendimento: 1000, unidade_rendimento: "g" })];
  const ficha = [linha("bom", "arroz", 400), linha("bom", "caixa", 1), linha("sem_custo", "agua", 10), linha("sem_preco", "arroz", 100), linha("base", "arroz", 1000)];
  const fichaByProd = new Map(); for (const f of ficha) fichaByProd.set(f.produto_id, [...(fichaByProd.get(f.produto_id) ?? []), f]);
  const m = (k) => new Map(produtos.map((p) => [p.id, p[k]]));
  const grafo = { insumoById: new Map(insumos.map((i) => [i.id, i])), nomeProdById: m("nome"), fichaByProd, produtos, rendimentoById: m("rendimento"),
    homologacaoById: m("homologacao"), homologadoCustoById: new Map(), homologacaoMotivoById: new Map(), unidadeRendimentoById: m("unidade_rendimento") };
  const porProduto = new Map(); for (const l of precos) porProduto.set(l.produto_id, [...(porProduto.get(l.produto_id) ?? []), l]);
  const vigente = new Map([...porProduto].map(([id, ls]) => [id, Math.max(...ls.map((l) => l.preco))]));
  const diag = diagnosticarOrganizacao(grafo, { precoVendaPorProduto: vigente.size ? vigente : new Map([["__sem_tabela__", null]]) });
  return montarCatalogo({ grafo, precos: porProduto, condicoes, diag });
}

test("custo desconhecido não vira zero e não gera CMV", () => {
  const c = cenario({ precos: [{ produto_id: "sem_custo", canal: "balcao", preco: 10 }] });
  const i = c.itens.find((x) => x.id === "sem_custo");
  assert.equal(i.custo, null); assert.equal(i.custo_confiavel, false);
  assert.equal(i.principal.preco, 10); assert.equal(i.principal.cmv_pct, null); assert.equal(i.principal.margem_bruta, null);
});

test("um preço por canal (o primeiro, como a simulação), balcão como principal; embalagem separada", () => {
  const c = cenario({ precos: [{ produto_id: "bom", canal: "ifood", preco: 30 }, { produto_id: "bom", canal: "ifood", preco: 33 }, { produto_id: "bom", canal: "balcao", preco: 25 }] });
  const i = c.itens.find((x) => x.id === "bom");
  assert.deepEqual(i.canais.map((k) => [k.canal, k.preco]), [["balcao", 25], ["ifood", 30]]);
  assert.equal(i.custo, 8.5); assert.equal(i.custo_embalagem, 0.5);
  assert.equal(i.principal.cmv_pct.toFixed(2), "34.00");
  assert.equal(i.principal.margem_contribuicao, null, "sem condições do canal não há margem de contribuição");
  assert.equal(i.tamanho, "15cm");
});

test("margem de contribuição só com condições do canal; negativa é contada", () => {
  const condicoes = { configurado: true, canais: [{ canal: "ifood", comissao: 0.5, taxas: 0.3, promocao: null, tributos: 0, outras_deducoes: [] }] };
  const c = cenario({ condicoes, precos: [{ produto_id: "bom", canal: "ifood", preco: 20 }] });
  const k = c.itens.find((x) => x.id === "bom").principal;
  assert.ok(Math.abs(k.margem_contribuicao - (20 - 8.5 - 16)) < 1e-9);
  assert.equal(c.indicadores.margem_negativa, 1);
});

test("indicadores: média SIMPLES identificada, ponderado indisponível, preparação fora da contagem de produtos", () => {
  const c = cenario({ precos: [{ produto_id: "bom", canal: "balcao", preco: 25 }, { produto_id: "sem_preco", canal: "balcao", preco: 8 }] });
  const ind = c.indicadores;
  assert.equal(ind.produtos, 3); assert.equal(ind.preparacoes, 1);
  assert.equal(ind.com_preco, 2); assert.equal(ind.cmv_medio_amostra, 2);
  assert.ok(Math.abs(ind.cmv_medio_simples - (34 + 25) / 2) < 1e-9);
  assert.equal(ind.cmv_ponderado_vendas, null);
  const base = c.itens.find((x) => x.id === "base");
  assert.equal(base.custo, 0.02, "preparação: custo por unidade do rendimento"); assert.equal(base.custo_embalagem, null);
});

test("sem preço nenhum: CMV médio indisponível (não zero)", () => {
  const c = cenario();
  assert.equal(c.indicadores.com_preco, 0); assert.equal(c.indicadores.cmv_medio_simples, null);
  assert.ok(c.itens.every((i) => i.principal === null));
});
