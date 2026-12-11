import { test } from "node:test";
import assert from "node:assert/strict";
import { ABAS, modalidade, situacaoDe, comercial, ordenarLinhas, filtrarLinhas, saborDe, visoesRentabilidade, telaVisao, telaProdutos, htmlComposicao, difMeta, textoMeta, resumoMeta, telaRentabilidade } from "../src/produtosCmv3.js";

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

const FILTROS = { busca: "", categoria: "todas", modalidade: "todas", situacao: "todas", preco: "todos", meta: "todos" };
const produtos = (extra) => telaProdutos({ filtros: FILTROS, ordem: { chave: "nome", dir: 1 }, aberto: null, limite: 10, verCustos: true, novaFicha: "", ...extra });

test("meta: diferença em pontos percentuais; vigente, referência e buffet nunca se somam", () => {
  assert.equal(textoMeta(difMeta(33.2, 30)), "+3,2 p.p.");
  assert.equal(textoMeta(difMeta(29, 30)), "−1 p.p.");
  assert.equal(difMeta(null, 30), null);
  const r = resumoMeta([{ origem: "vigente", cmv: 40 }, { origem: "referencia", cmv: 50 }, { origem: "buffet", cmv: 20 }, { origem: "vigente", cmv: null }], 30);
  assert.deepEqual([r.vigente.total, r.vigente.acima.length, r.referencia.acima.length, r.buffet.acima.length], [1, 1, 1, 0]);
});

test("meta: filtro acima da meta e campo só editável por quem pode", () => {
  const itens = [item({ id: "a", nome: "CARO", principal: { preco: 10, cmv_pct: 50, margem_bruta: 5, margem_bruta_pct: 50 } }), item({ id: "b", nome: "BARATO", principal: { preco: 100, cmv_pct: 5, margem_bruta: 95, margem_bruta_pct: 95 } })];
  const html = produtos({ itens, meta: 30, editarMeta: true, filtros: { ...FILTROS, meta: "acima" } });
  assert.match(html, /CARO/); assert.doesNotMatch(html, /BARATO/); assert.match(html, /\+20 p\.p\./); assert.match(html, /id="c3-meta"/);
  assert.doesNotMatch(produtos({ itens, meta: 30, editarMeta: false }), /id="c3-meta"/);
});

test("meta no buffet: cada tarifa tem a própria comparação", () => {
  const itens = [item({ unidade_rendimento: "kg", buffet: { custo_kg: 25, faixas } })];
  const em = (tarifa) => telaRentabilidade({ itens, estado: { visao: "buffet", ordem: "maior_cmv", tarifa }, limite: 10, meta: 30 });
  assert.match(em(0), /0 de 1 itens acima/);
  assert.match(em(1), /1 de 1 itens acima/);
});

test("vitrine: mesma lista da tabela, foto cadastrada ou placeholder, sem valores para quem não vê custo", () => {
  const itens = [item({ nome: "COM FOTO", imagem_url: "https://exemplo.test/f.jpg", principal: { preco: 9, cmv_pct: 50, margem_bruta: 4, margem_bruta_pct: 44 } }), item({ id: "y", nome: "SEM FOTO", custo: null })];
  const html = produtos({ itens, visao: "vitrine" });
  assert.match(html, /<img src="https:\/\/exemplo\.test\/f\.jpg"/); assert.match(html, /c3-sem-foto/); assert.doesNotMatch(html, /c3-tabela/);
  assert.doesNotMatch(produtos({ itens: [item({ nome: "X", custo: null })], visao: "vitrine", verCustos: false }), /R\$|CMV|Margem/);
});

