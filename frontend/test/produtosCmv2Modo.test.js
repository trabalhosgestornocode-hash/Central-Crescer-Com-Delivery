// Modos Aprendizado × Gestão: maturidade em dimensões separadas, recomendação sem bloqueio, persistência sem regressão
// automática e indicadores por categoria (desconhecido = null, nunca zero).
import { test } from "node:test";
import assert from "node:assert/strict";
import { maturidade, modoRecomendado, resolverModo, chaveModo, indicadoresCategoria, alertasGestao, fichasComPendencia, AREAS_MODO, AREA_INICIAL,
  resumoMaturidade, coberturaRentabilidade } from "../src/produtosCmv2Modo.js";

const saude = ({ fichas = 10, confiavel = 10, homologadas = 0, com_preco = 0, vendaveis = 8, cond = false, por_situacao = {} } = {}) => ({
  resumo: { produtos_finais: vendaveis, preparacoes: fichas - vendaveis, homologadas, por_situacao },
  dimensoes: { custo_confiavel: confiavel }, precos: { com_preco, vendaveis, condicoes_configuradas: cond },
});

test("maturidade: cinco dimensões independentes; homologada não implica preço nem condições", () => {
  const m = maturidade(saude({ homologadas: 10, com_preco: 0 }), [{ tem_modo_preparo: true }, { tem_modo_preparo: false }]);
  const d = Object.fromEntries(m.dims.map((x) => [x.chave, x]));
  assert.equal(d.homologacao.pct, 100);
  assert.equal(d.precos.pct, 0);
  assert.equal(d.condicoes.n, 0);
  assert.equal(d.operacional.pct, 50);
});

test("maturidade: modo de preparo não carregado é desconhecido (null), não zero", () => {
  const d = maturidade(saude(), null).dims.find((x) => x.chave === "operacional");
  assert.equal(d.pct, null); assert.equal(d.n, null);
});

test("recomendação: Gestão só com custo confiável e preços; empresa vazia ou sem preço fica no Aprendizado", () => {
  assert.equal(modoRecomendado(maturidade(saude({ fichas: 0, confiavel: 0, vendaveis: 0 }))).modo, "aprendizado");
  assert.equal(modoRecomendado(maturidade(saude({ confiavel: 9, com_preco: 0 }))).modo, "aprendizado");
  assert.equal(modoRecomendado(maturidade(saude({ confiavel: 5, com_preco: 5 }))).modo, "aprendizado"); // custo e preços pela metade
  assert.equal(modoRecomendado(maturidade(saude({ confiavel: 5, com_preco: 8 }))).modo, "gestao"); // cardápio todo precificado: gestão com pendências
  assert.equal(modoRecomendado(maturidade(saude({ confiavel: 8, com_preco: 6 }))).modo, "gestao");
});

test("escolha do gestor sempre vence; sem escolha, quem chega à Gestão fica fixado (nova pendência não devolve ao Aprendizado)", () => {
  assert.deepEqual(resolverModo({ guardado: "gestao", recomendado: { modo: "aprendizado" } }), { modo: "gestao", fixar: false });
  assert.deepEqual(resolverModo({ guardado: "aprendizado", recomendado: { modo: "gestao" } }), { modo: "aprendizado", fixar: false });
  assert.deepEqual(resolverModo({ guardado: null, recomendado: { modo: "gestao" } }), { modo: "gestao", fixar: true });
  assert.deepEqual(resolverModo({ guardado: null, recomendado: { modo: "aprendizado" } }), { modo: "aprendizado", fixar: false });
  assert.deepEqual(resolverModo({ guardado: "lixo", recomendado: { modo: "aprendizado" } }), { modo: "aprendizado", fixar: false });
});

test("preferência separada por pessoa e por empresa", () => {
  assert.notEqual(chaveModo("u1", "e1"), chaveModo("u1", "e2"));
  assert.notEqual(chaveModo("u1", "e1"), chaveModo("u2", "e1"));
});

test("os dois modos têm Central de pendências e Guia/Aprender; Gestão abre no catálogo", () => {
  for (const m of ["aprendizado", "gestao"]) { const ids = AREAS_MODO[m].map((a) => a.id); assert.ok(ids.includes("pendencias")); assert.ok(ids.includes("aprender")); }
  assert.equal(AREA_INICIAL.gestao, "produtos"); assert.equal(AREA_INICIAL.aprendizado, "visao");
});

const item = (id, tipo, principal, canais = []) => ({ id, nome: id, tipo, vendavel: true, custo: principal?.custo ?? null, principal, canais });
test("indicadores por categoria: médias só sobre quem tem dado; sem amostra = null", () => {
  const itens = [
    item("a", "bebida", { preco: 10, custo: 3, cmv_pct: 30, margem_bruta: 7, margem_contribuicao: 5 }),
    item("b", "bebida", { preco: 10, custo: 4, cmv_pct: 40, margem_bruta: 6, margem_contribuicao: null }),
    item("c", "sobremesa", null),
    { id: "prep", tipo: "submontagem", vendavel: false, custo: 1, principal: null, canais: [] },
  ];
  const [beb, sob] = indicadoresCategoria(itens, 35).sort((x, y) => x.tipo.localeCompare(y.tipo));
  assert.equal(beb.produtos, 2); assert.equal(beb.cmv_medio, 35); assert.equal(beb.contribuicao_media, 5); assert.equal(beb.acima_meta, 1);
  assert.equal(sob.cmv_medio, null); assert.equal(sob.contribuicao_media, null); assert.equal(sob.com_preco, 0);
  assert.equal(indicadoresCategoria(itens, null)[0].acima_meta, null, "sem meta, 'acima da meta' é desconhecido");
});

test("alertas: sem meta não há lista de CMV acima; margem negativa pelo pior canal", () => {
  const itens = [item("x", "japonesa", { cmv_pct: 54 }, [{ canal: "balcao", margem_contribuicao: 3 }, { canal: "ifood", margem_contribuicao: -0.2 }]), item("y", "japonesa", { cmv_pct: 20 }, [{ canal: "balcao", margem_contribuicao: 9 }])];
  assert.equal(alertasGestao(itens, null).acimaMeta, null);
  assert.deepEqual(alertasGestao(itens, 30).acimaMeta.map((i) => i.id), ["x"]);
  const neg = alertasGestao(itens, 30).margemNegativa; assert.equal(neg.length, 1); assert.equal(neg[0].pior.canal, "ifood");
});

test("contador de pendências: técnicas e revisão; preço ausente não conta", () => {
  assert.equal(fichasComPendencia({ resumo: { por_situacao: { inconsistente: 2, incompleta: 1, necessita_revisao: 1, aguardando_revisao: 9, homologada: 3 } } }), 4);
  assert.equal(fichasComPendencia(null), 0);
});

const prod = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, tem_modo_preparo: true }));
const organizada = () => maturidade(saude({ fichas: 10, confiavel: 10, homologadas: 10, com_preco: 8, vendaveis: 8, cond: true }), prod(10));

test("faixa de maturidade: organizada nasce recolhida; pendência nova aparece no resumo e abre a faixa", () => {
  const r = resumoMaturidade(organizada(), 0);
  assert.equal(r.estado, "organizado"); assert.equal(r.titulo, "Cadastro organizado"); assert.equal(r.recolhida, true);
  const n = resumoMaturidade(organizada(), 2); // ex.: rendimento alterado devolveu a ficha (e quem a usa) à revisão
  assert.equal(n.estado, "pendencias"); assert.equal(n.titulo, "Cadastro com pendências"); assert.equal(n.recolhida, false);
  assert.equal(n.pendencias, 2); assert.match(n.detalhe, /2 fichas com pendência/);
});

test("faixa de maturidade: dimensão sem leitura não vira completa nem zero; cadastro no começo pede para continuar", () => {
  const semPreparo = maturidade(saude({ fichas: 10, confiavel: 10, homologadas: 10, com_preco: 8, vendaveis: 8, cond: true }), null);
  const r = resumoMaturidade(semPreparo, 0);
  assert.equal(r.estado, "organizado"); assert.match(r.detalhe, /sem leitura: modo de preparo/);
  const inicio = resumoMaturidade(maturidade(saude({ confiavel: 3 }), prod(10)), 4);
  assert.equal(inicio.titulo, "Continue organizando suas fichas"); assert.match(inicio.detalhe, /4 fichas com pendência/);
  assert.match(inicio.detalhe, /condições do canal não configuradas/);
  assert.equal(resumoMaturidade(maturidade(saude({ fichas: 0, vendaveis: 0, confiavel: 0 }), []), 0).estado, "organizando");
});

const itemR = (o) => ({ id: o.id ?? "x", tipo: o.tipo ?? "japonesa", vendavel: true, custo: o.custo ?? null, canais: o.canais ?? [], principal: o.canais?.[0] ?? null });
test("cobertura da rentabilidade: cada média diz de quantos produtos vem; ausência não é zero", () => {
  const itens = [
    itemR({ id: "a", custo: 10, canais: [{ canal: "balcao", preco: 30, cmv_pct: 33.3, margem_bruta: 20, margem_contribuicao: 15 }] }),
    itemR({ id: "b", custo: 5, canais: [{ canal: "balcao", preco: 10, cmv_pct: 50, margem_bruta: 5, margem_contribuicao: -1 }] }),
    itemR({ id: "c", custo: null, canais: [{ canal: "balcao", preco: 20, cmv_pct: null, margem_bruta: null, margem_contribuicao: null }] }), // custo desconhecido
    itemR({ id: "d", custo: 4 }), // sem preço
    { id: "prep", tipo: "submontagem", vendavel: false, custo: 1, canais: [], principal: null },
  ];
  const c = coberturaRentabilidade(itens, { condicoesConfiguradas: true });
  assert.equal(c.produtos, 4); assert.equal(c.custo_desconhecido, 1); assert.equal(c.sem_preco, 1);
  assert.equal(c.cmv_simples.n, 2); assert.equal(c.cmv_simples.media, (33.3 + 50) / 2);
  assert.equal(c.contribuicao.n, 2); assert.equal(c.margem_negativa, 1);
  assert.equal(c.cmv_ponderado, null, "sem vendas por item não há CMV ponderado");
  const semCond = coberturaRentabilidade(itens.map((i) => ({ ...i, canais: i.canais.map((k) => ({ ...k, margem_contribuicao: null })), principal: i.principal && { ...i.principal, margem_contribuicao: null } })), { condicoesConfiguradas: false });
  assert.equal(semCond.margem_negativa, null, "sem condições do canal, margem negativa é desconhecida");
  assert.equal(semCond.contribuicao.media, null); assert.equal(semCond.contribuicao.n, 0);
  const vazio = coberturaRentabilidade([], {});
  assert.equal(vazio.cmv_simples.media, null); assert.equal(vazio.margem_bruta.media, null);
});

test("categorias: cada média informa a própria amostra", () => {
  const [c] = indicadoresCategoria([
    itemR({ custo: 10, canais: [{ canal: "balcao", preco: 30, cmv_pct: 33, margem_bruta: 20, margem_contribuicao: null }] }),
    itemR({ custo: null, canais: [{ canal: "balcao", preco: 30, cmv_pct: null, margem_bruta: null, margem_contribuicao: null }] }),
  ]);
  assert.equal(c.produtos, 2); assert.equal(c.amostra_cmv, 1); assert.equal(c.amostra_margem_bruta, 1);
  assert.equal(c.amostra_contribuicao, 0); assert.equal(c.contribuicao_media, null);
});

test("recomendação: cardápio precificado segue na Gestão mesmo quando uma pendência derruba o custo confiável", () => {
  const m = maturidade(saude({ fichas: 13, confiavel: 5, homologadas: 3, com_preco: 10, vendaveis: 11, cond: true }), prod(13));
  assert.equal(modoRecomendado(m).modo, "gestao");
  const semPreco = maturidade(saude({ fichas: 13, confiavel: 5, com_preco: 4, vendaveis: 11 }), prod(13));
  assert.equal(modoRecomendado(semPreco).modo, "aprendizado", "sem preços, a recomendação continua sendo organizar");
});
