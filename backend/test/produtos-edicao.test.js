import test from "node:test";
import assert from "node:assert/strict";
import { aplicarMudancas, marcaDaReceita, impactoDaReceita, impactoDoInsumo, precoParaMeta } from "../src/modules/produtos/edicao.js";

const ins = (id, preco_caixa, rendimento = 1000, extra = {}) => ({ id, nome: id.toUpperCase(), unidade_medida: "g", preco_caixa, rendimento, preco_unitario: preco_caixa / rendimento, ativo: true, ...extra });
const linha = (id, produto_id, extra) => ({ id, produto_id, insumo_id: null, subproduto_id: null, ativo: true, ...extra });
function grafo() {
  const produtos = [
    { id: "base", nome: "BASE", tipo: "submontagem", rendimento: 1000, unidade_rendimento: "g" },
    { id: "bolo", nome: "BOLO", tipo: "outro", rendimento: 1, vendavel: true },
    { id: "torta", nome: "TORTA", tipo: "outro", rendimento: 2, vendavel: true },
  ];
  return {
    produtos,
    insumoById: new Map([["farinha", ins("farinha", 10)], ["leite", ins("leite", 5)], ["cacau", ins("cacau", 40)]]),
    nomeProdById: new Map(produtos.map((p) => [p.id, p.nome])),
    rendimentoById: new Map(produtos.map((p) => [p.id, p.rendimento])),
    unidadeRendimentoById: new Map(produtos.map((p) => [p.id, p.unidade_rendimento ?? null])),
    revendaById: new Map(),
    fichaByProd: new Map([
      ["base", [linha("l1", "base", { insumo_id: "farinha", quantidade: 1000 })]],
      ["bolo", [linha("l2", "bolo", { subproduto_id: "base", quantidade: 200 }), linha("l3", "bolo", { insumo_id: "leite", quantidade: 100 })]],
      ["torta", [linha("l4", "torta", { subproduto_id: "bolo", quantidade: 1 })]],
    ]),
  };
}
const precos = new Map([["bolo", 10], ["torta", 20]]);

test("prévia da receita calcula pelo motor oficial, em cascata, sem alterar o grafo", () => {
  const g = grafo(); const copia = JSON.stringify([...g.fichaByProd]);
  const r = impactoDaReceita(g, "bolo", [{ acao: "alterar", linha: "l3", quantidade: 0.3, unidade: "kg" }], precos);
  assert.equal(r.produto.antes.custo, 2.5);
  assert.equal(r.produto.depois.custo, 3.5);
  assert.equal(r.produto.depois.cmv_pct, 35);
  assert.deepEqual(r.outros.map((x) => [x.id, x.antes.custo, x.depois.custo]), [["torta", 1.25, 1.75]]);
  assert.equal(JSON.stringify([...g.fichaByProd]), copia);
});

test("substituir desativa a linha antiga e inclui a nova num só conjunto de linhas", () => {
  const { alteradas, historico } = aplicarMudancas(grafo(), "bolo", [{ acao: "substituir", linha: "l3", insumo_id: "cacau", quantidade: 10, unidade: "g" }]);
  assert.deepEqual(alteradas.map((f) => [f.insumo_id, f.ativo]), [["leite", false], ["cacau", true]]);
  assert.equal(historico.length, 2);
});

test("recusa ciclo, duplicidade, quantidade zero, unidade incompatível e item de outra empresa", () => {
  const g = grafo();
  const erra = (produto, m, re) => assert.throws(() => aplicarMudancas(g, produto, [m]), re);
  erra("base", { acao: "adicionar", subproduto_id: "torta", quantidade: 1 }, /ciclo/);
  erra("bolo", { acao: "adicionar", insumo_id: "leite", quantidade: 1 }, /já está/);
  erra("bolo", { acao: "alterar", linha: "l3", quantidade: 0 }, /maior que zero/);
  erra("bolo", { acao: "alterar", linha: "l3", quantidade: 1, unidade: "un" }, /incompatível/);
  erra("bolo", { acao: "adicionar", insumo_id: "de-outra-empresa", quantidade: 1 }, /não encontrado/);
  erra("bolo", { acao: "remover", linha: "l1" }, /não encontrado/);
});

test("readicionar um item removido reaproveita a mesma linha", () => {
  const g = grafo(); g.fichaByProd.get("bolo")[1].ativo = false;
  const { alteradas } = aplicarMudancas(g, "bolo", [{ acao: "adicionar", insumo_id: "leite", quantidade: 50 }]);
  assert.deepEqual(alteradas.map((f) => [f.id, f.quantidade, f.ativo]), [["l3", 50, true]]);
});

test("marca muda quando a receita muda", () => {
  const g = grafo(); const antes = marcaDaReceita("bolo", g);
  g.fichaByProd.get("bolo")[1].quantidade = 101;
  assert.notEqual(marcaDaReceita("bolo", g), antes);
});

test("novo preço de insumo: variação, fichas diretas e indiretas, sem gravar", () => {
  const g = grafo();
  const r = impactoDoInsumo(g, "farinha", { preco_caixa: 20 }, precos);
  assert.equal(r.variacao_pct, 100);
  assert.deepEqual([r.fichas_diretas, r.fichas_indiretas], [1, 2]);
  assert.deepEqual(r.afetados.map((x) => x.id).sort(), ["base", "bolo", "torta"]);
  assert.equal(g.insumoById.get("farinha").preco_caixa, 10);
  assert.equal(precoParaMeta(3, 30), 10);
  assert.equal(precoParaMeta(null, 30), null);
});

test("mão de obra: funções únicas, custo vazio continua desconhecido e a marca ignora a ordem", async () => {
  const { normalizarMaoDeObra, marcaDaMaoDeObra } = await import("../src/modules/produtos/edicao.js");
  const [a, b] = normalizarMaoDeObra([{ funcao: " Cozinha ", minutos: 5, custo_minuto: "" }, { funcao: "Montagem", minutos: "2", custo_minuto: 0.2 }]);
  assert.deepEqual([a.funcao, a.minutos, a.custo_minuto, b.minutos, b.custo_minuto], ["Cozinha", 5, null, 2, 0.2]);
  assert.equal(marcaDaMaoDeObra([a, b]), marcaDaMaoDeObra([b, a]));
  assert.notEqual(marcaDaMaoDeObra([a]), marcaDaMaoDeObra([{ ...a, minutos: 6 }]));
  assert.throws(() => normalizarMaoDeObra([{ funcao: "x", minutos: 1 }, { funcao: "X", minutos: 1 }]), /repetida/);
  assert.throws(() => normalizarMaoDeObra([{ funcao: "x", minutos: -1 }]));
  assert.throws(() => normalizarMaoDeObra([{ funcao: "", minutos: 1 }]), /função/);
});

test("peso e aproveitamento: quantidade cobrada é o peso bruto, na unidade-base, sem alterar o grafo", () => {
  const g = grafo();
  const { linhas } = aplicarMudancas(g, "bolo", [{ acao: "alterar", linha: "l3", quantidade: 100, unidade: "g", pesos: { bruto: 120, liquido: 100, coccao: null } }]);
  const l = linhas.find((x) => x.id === "l3");
  assert.deepEqual([l.quantidade, l.peso_bruto, l.peso_liquido, l.indice_coccao], [120, 120, 100, null]);
  assert.equal(g.fichaByProd.get("bolo").find((x) => x.id === "l3").quantidade, 100);
  assert.throws(() => aplicarMudancas(g, "bolo", [{ acao: "alterar", linha: "l3", quantidade: 1, unidade: "g", pesos: { bruto: 10, liquido: 12 } }]));
  assert.throws(() => aplicarMudancas(g, "bolo", [{ acao: "alterar", linha: "l2", quantidade: 1, unidade: "g", pesos: { bruto: 10 } }]), /insumos/);
});

test("prévia com outro rendimento recalcula o item e quem o usa, sem tocar no grafo", () => {
  const g = grafo();
  const r = impactoDaReceita(g, "base", [], precos, { valor: 500, unidade: "g" });
  assert.equal(r.produto.depois.custo, r.produto.antes.custo * 2);
  assert.ok(r.outros.some((o) => o.id === "bolo" && o.depois.custo > o.antes.custo));
  assert.equal(g.rendimentoById.get("base"), 1000);
});
