import { test } from "node:test";
import assert from "node:assert/strict";
import { ABAS, modalidade, situacaoDe, comercial, ordenarLinhas, filtrarLinhas, saborDe, visoesRentabilidade, telaVisao, telaProdutos, htmlComposicao } from "../src/produtosCmv3.js";

const item = (x) => ({ id: "x", nome: "PRODUTO", tipo: "sobremesa", vendavel: true, disponibilidade: "ativo", situacao: "homologada", rendimento: 1, custo: 5, principal: null, ...x });
const faixas = [{ rotulo: "Normal", preco_kg: 100 }, { rotulo: "Quarta", preco_kg: 50 }];

test("as cinco áreas", () => {
  assert.deepEqual(ABAS.map((a) => a.rotulo), ["Visão geral", "Produtos", "Fichas técnicas", "Insumos", "CMV e rentabilidade"]);
});

test("preço: vigente vence a referência; referência fica marcada; desconhecido é nulo, nunca zero", () => {
  const vig = comercial(item({ principal: { preco: 20, cmv_pct: 25, margem_bruta: 15, margem_bruta_pct: 75 }, preco_referencia: 18 }));
  assert.deepEqual([vig.preco, vig.origem], [20, "vigente"]);
  const ref = comercial(item({ preco_referencia: 10, cmv_referencia_pct: 50, margem_referencia: 5 }));
  assert.deepEqual([ref.preco, ref.origem, ref.margemPct], [10, "referencia", 50]);
  const nada = comercial(item({ custo: null }));
  assert.deepEqual([nada.preco, nada.custo, nada.cmv, nada.margem], [null, null, null, null]);
});

test("buffet: custo por quilo na tarifa escolhida", () => {
  const i = item({ unidade_rendimento: "kg", buffet: { custo_kg: 25, faixas } });
  assert.equal(modalidade(i), "Buffet (kg)");
  assert.deepEqual([comercial(i).cmv, comercial(i).margem], [25, 75]);
  assert.deepEqual([comercial(i, 1).cmv, comercial(i, 1).margem], [50, 25]);
});

test("situação operacional em palavras simples", () => {
  assert.equal(situacaoDe(item({})).rotulo, "Oficial");
  assert.equal(situacaoDe(item({ sem_composicao: true })).rotulo, "Sem receita");
  assert.equal(situacaoDe(item({ situacao: "aguardando_revisao" })).rotulo, "A homologar");
  assert.equal(situacaoDe(item({ situacao: "incompleta" })).rotulo, "Em revisão");
  assert.equal(situacaoDe(item({ revenda: true, custo: null })).rotulo, "Sem custo");
});

test("ordenação deixa desconhecidos no fim nos dois sentidos; filtro por busca ignora acento", () => {
  const l = [3, null, 9].map((custo, k) => ({ i: item({ nome: `ÁGUA ${k}` }), c: { custo }, mod: "Unidade", sit: { rotulo: "Oficial", chave: "oficial" } }));
  assert.deepEqual(ordenarLinhas(l, "custo", 1).map((x) => x.c.custo), [3, 9, null]);
  assert.deepEqual(ordenarLinhas(l, "custo", -1).map((x) => x.c.custo), [9, 3, null]);
  assert.equal(filtrarLinhas(l, { busca: "agua", categoria: "todas", modalidade: "todas", situacao: "todas", preco: "todos" }).length, 3);
});

test("sabor, tamanho e canal pelo nome", () => {
  assert.deepEqual(saborDe("MARACUJÁ DELIVERY 500 ML"), { sabor: "MARACUJA", tamanho: "500", canal: "delivery" });
  assert.deepEqual(saborDe("COCO 160ML"), { sabor: "COCO", tamanho: "160", canal: "balcao" });
});

test("visões por empresa: só aparece o que existe nos dados", () => {
  assert.deepEqual(visoesRentabilidade([item({})]).map((v) => v[0]), ["ranking"]);
  assert.deepEqual(visoesRentabilidade([item({ buffet: { custo_kg: 1, faixas } }), item({ nome: "COCO 160ML" })]).map((v) => v[0]), ["ranking", "buffet", "sabores"]);
});

test("sem permissão de custos não há valor algum na tela", () => {
  const itens = [item({ nome: "BOLO", custo: null })];
  const filtros = { busca: "", categoria: "todas", modalidade: "todas", situacao: "todas", preco: "todos" };
  const html = telaProdutos({ itens, filtros, ordem: { chave: "nome", dir: 1 }, aberto: null, limite: 10, verCustos: false, novaFicha: "" }) + telaVisao({ itens, saude: null, verCustos: false });
  assert.doesNotMatch(html, /R\$|CMV|Margem/);
});

test("nenhum vocabulário de aprendizado nas telas", () => {
  const html = telaVisao({ itens: [item({})], saude: null, verCustos: true });
  assert.doesNotMatch(html, /aprendizado|maturidade|Modo Gestão|Aprender/i);
});

test("composição: custo desconhecido aparece como traço e nomes são escapados", () => {
  const html = htmlComposicao({ rendimento: 2, unidade_rendimento: "g", custo_lote: null, custo_embalagem_lote: 0, mao_de_obra: null, itens: [{ nome: "<b>x</b>", quantidade: 1, unidade: "g", custo: null, custo_unitario: null }] });
  assert.match(html, /&lt;b&gt;x/);
  assert.match(html, /c3-nd/);
  assert.doesNotMatch(html, /R\$ 0,00(?!<\/td><td class="c3-num">R\$ 0,00)/);
});
