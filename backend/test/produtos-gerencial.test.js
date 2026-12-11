import { test } from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL ??= "http://127.0.0.1:1";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "ficticio";
process.env.SUPABASE_ANON_KEY ??= "ficticio";
const { complementar, arvoreDaFicha, insumosComDependentes, origemDoPeso } = await import("../src/modules/produtos/gerencial.js");

// Dados 100% sintéticos.
function grafo() {
  const produtos = [{ id: "base", nome: "CREME", rendimento: 1000, unidade_rendimento: "g", vendavel: false, tipo: "submontagem" }, { id: "doce", nome: "DOCE", rendimento: 2, vendavel: true, tipo: "sobremesa" }, { id: "kg", nome: "PRATO PESO 200", rendimento: 0.2, unidade_rendimento: "kg", vendavel: true }];
  const insumoById = new Map([["leite", { id: "leite", nome: "LEITE", preco_unitario: 0.01, unidade_medida: "g" }], ["pote", { id: "pote", nome: "POTE", preco_unitario: 1.25, unidade_medida: "un", tipo: "embalagem", origem: "referencia_autorizada" }], ["sem", { id: "sem", nome: "SEM PRECO", preco_unitario: 0, unidade_medida: "g" }]]);
  const fichaByProd = new Map([["base", [{ insumo_id: "leite", quantidade: 1000 }]], ["doce", [{ subproduto_id: "base", quantidade: 200 }, { insumo_id: "pote", quantidade: 2 }]], ["kg", [{ insumo_id: "sem", quantidade: 200 }]]]);
  return { produtos, insumoById, fichaByProd, nomeProdById: new Map(produtos.map((p) => [p.id, p.nome])), unidadeRendimentoById: new Map(produtos.map((p) => [p.id, p.unidade_rendimento])), rendimentoById: new Map(produtos.map((p) => [p.id, p.rendimento])), homologacaoById: new Map() };
}
const mod = new Map([["base", [{ funcao: "cozinha", minutos: 10, custo_minuto: 0.5 }]]]);

test("árvore: abre a preparação, separa embalagem e herda a mão de obra na proporção", () => {
  const a = arvoreDaFicha("doce", grafo(), mod);
  assert.deepEqual(a.itens.map((x) => [x.nome, x.tipo, x.embalagem, x.custo]), [["CREME", "preparacao", false, 2], ["POTE", "insumo", true, 2.5]]);
  assert.equal(a.itens[0].filhos.itens[0].nome, "LEITE");
  assert.deepEqual([a.custo_lote, a.custo_unitario, a.custo_embalagem_lote], [4.5, 2.25, 2.5]);
  assert.equal(a.mao_de_obra.lote, 1); // 200 g de 1000 g × R$ 5
});
test("árvore: insumo sem preço deixa o custo desconhecido, nunca zero", () => {
  const a = arvoreDaFicha("kg", grafo(), new Map());
  assert.deepEqual([a.itens[0].custo, a.custo_lote, a.custo_unitario], [null, null, null]);
});
test("catálogo: preço da ficha só é referência quando não há preço comercial", () => {
  const origens = new Map([["doce", { referencia: { preco_venda_planilha: 10, margem_desejada_planilha: 0.75 }, pendencias: [] }]]);
  const base = { id: "doce", nome: "DOCE", vendavel: true, tipo: "sobremesa", custo: 2.25, canais: [], unidade_rendimento: null };
  const [semOficial] = complementar([base], { grafo: grafo(), maoDeObra: mod, origens });
  assert.deepEqual([semOficial.preco_referencia, semOficial.margem_referencia, semOficial.custo_referencia], [10, 7.75, true]);
  const [comOficial] = complementar([{ ...base, canais: [{ preco: 12 }] }], { grafo: grafo(), maoDeObra: mod, origens });
  assert.equal(comOficial.preco_referencia, null);
});
test("peso: nunca é 'medido'; diz se foi autorizado, declarado no nome ou lido da ficha", () => {
  assert.equal(origemDoPeso("PRATO PESO 168", "kg"), "declarado_no_nome");
  assert.equal(origemDoPeso("NIKUMAN", "kg", [{ codigo: "porcionamento_autorizado" }]), "autorizado");
  assert.equal(origemDoPeso("SASHIMI", "kg"), "ficha");
  assert.equal(origemDoPeso("WRAP", null), null);
});
test("insumos: dependentes diretos e por meio de preparações", () => {
  const l = insumosComDependentes(grafo()).find((i) => i.id === "leite");
  assert.deepEqual(l.fichas.map((f) => [f.nome, f.direto]), [["CREME", true], ["DOCE", false]]);
});

test("fotos: só assina o que é da própria empresa; sem foto fica sem foto", async () => {
  const { caminhoDaFoto, aplicarFotos } = await import("../src/modules/produtos/gerencial.js");
  assert.equal(caminhoDaFoto("storage:fichas-fotos/org1/p/a.jpg", "org1"), "org1/p/a.jpg");
  assert.equal(caminhoDaFoto("storage:fichas-fotos/org2/p/a.jpg", "org1"), null);
  assert.equal(caminhoDaFoto("storage:fichas-fotos/org1/../org2/a.jpg", "org1"), null);
  const r = aplicarFotos([{ imagem_url: "storage:fichas-fotos/org1/p/a.jpg" }, { imagem_url: "storage:fichas-fotos/org2/p/a.jpg" }, { imagem_url: "https://exemplo.test/a.png" }, { imagem_url: "javascript:alert(1)" }, {}],
    "org1", new Map([["org1/p/a.jpg", "https://assinada.test/a"], ["org2/p/a.jpg", "https://nao.test"]]));
  assert.deepEqual(r.map((i) => i.imagem_url), ["https://assinada.test/a", null, "https://exemplo.test/a.png", null, null]);
});

test("preço da ficha sem correspondência com o custo não vira CMV", () => {
  const origens = new Map([["doce", { referencia: { preco_venda_planilha: 124.99, margem_desejada_planilha: 0.6 }, pendencias: [] }]]);
  const base = { id: "doce", nome: "DOCE", vendavel: true, tipo: "outro", custo: 6.15, canais: [], unidade_rendimento: null };
  const um = (item, o = origens) => complementar([item], { grafo: grafo(), maoDeObra: mod, origens: o })[0];
  const caro = um(base);
  assert.deepEqual([caro.preco_referencia, caro.referencia_motivo, caro.cmv_referencia_pct, caro.margem_referencia], [124.99, "preco_nao_confere", null, null]);
  assert.equal(um({ ...base, unidade_rendimento: "kg" }).referencia_motivo, "unidade_do_preco");
  assert.equal(um(base, new Map([["doce", { referencia: { preco_venda_planilha: 15 }, pendencias: [] }]])).referencia_motivo, "ficha_sem_margem");
  const certo = um(base, new Map([["doce", { referencia: { preco_venda_planilha: 15.37, margem_desejada_planilha: 0.6 }, pendencias: [] }]]));
  assert.equal(certo.referencia_motivo, null);
  assert.ok(Math.abs(certo.cmv_referencia_pct - 40) < 0.1);
});
