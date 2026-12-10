// Retrato, comparação e variação financeira das versões — dados sintéticos.
import { test } from "node:test";
import assert from "node:assert/strict";
process.env.SUPABASE_URL ||= "http://127.0.0.1:1"; process.env.SUPABASE_SERVICE_ROLE_KEY ||= "ficticio"; process.env.SUPABASE_ANON_KEY ||= "ficticio";
const { montarRetrato, compararRetratos, variacaoFinanceira, temPreparo } = await import("../src/modules/produtos/versoes.js");

function grafo({ preco = 0.1, qtd = 100, rendimentoPrep = 100 } = {}) {
  const produtos = [{ id: "bolo", nome: "BOLO", tipo: "outro", vendavel: true, ativo: true, rendimento: 1, homologacao: "pendente" },
    { id: "creme", nome: "CREME", tipo: "submontagem", vendavel: false, ativo: true, rendimento: rendimentoPrep, unidade_rendimento: "g", homologacao: "pendente" }];
  const m = (k) => new Map(produtos.map((p) => [p.id, p[k]]));
  return { produtos, nomeProdById: m("nome"), rendimentoById: m("rendimento"), unidadeRendimentoById: m("unidade_rendimento"), homologacaoById: m("homologacao"), homologadoCustoById: m("homologado_custo"), homologacaoMotivoById: m("homologacao_motivo"),
    insumoById: new Map([["i", { id: "i", nome: "LEITE", unidade_medida: "g", preco_unitario: preco, fator_correcao: 1 }]]),
    fichaByProd: new Map([["creme", [{ id: "f1", produto_id: "creme", insumo_id: "i", quantidade: 100 }]], ["bolo", [{ id: "f2", produto_id: "bolo", subproduto_id: "creme", quantidade: qtd, peso_bruto: 12 }]]]) };
}

test("o retrato guarda os valores da aprovação: mudar o insumo depois não o altera", () => {
  const g = grafo();
  const r = montarRetrato("bolo", { grafo: g, maoDeObra: [{ funcao: "Confeiteiro", minutos: 10, custo_minuto: 0.5 }], categoria: "DOCES" });
  g.insumoById.get("i").preco_unitario = 9; g.insumoById.get("i").nome = "OUTRO";
  assert.equal(r.custos.unitario, 10);
  assert.deepEqual([r.componentes[0].nome, r.componentes[0].quantidade, r.componentes[0].unidade, r.componentes[0].custo, r.componentes[0].peso_bruto], ["CREME", 100, "g", 10, 12]);
  assert.deepEqual([r.produto.categoria, r.preparo, r.mao_de_obra[0].funcao, r.custos.mao_de_obra_unitario], ["DOCES", null, "Confeiteiro", 5]);
});

test("comparação separa receita, rendimento e preparo; custo sozinho não é mudança técnica", () => {
  const a = montarRetrato("bolo", { grafo: grafo() });
  assert.equal(compararRetratos(a, montarRetrato("bolo", { grafo: grafo({ preco: 0.5 }) })).sem_mudanca_tecnica, true);
  const b = montarRetrato("bolo", { grafo: grafo({ qtd: 150 }), operacional: { etapas: [{ id: "1", texto: "Misturar", tempo_min: 2, foto: "a.jpg" }] } });
  const d = compararRetratos(a, b);
  assert.deepEqual(d.componentes.map((c) => [c.mudanca, c.nome, c.de, c.para]), [["alterado", "CREME", 100, 150]]);
  assert.deepEqual([d.preparo.tinha, d.preparo.tem, d.preparo.depois], [false, true, ["Misturar"]]);
  const c = compararRetratos(a, montarRetrato("creme", { grafo: grafo({ rendimentoPrep: 200 }) }));
  assert.ok(c.rendimento && c.componentes.some((x) => x.mudanca === "removido") && c.componentes.some((x) => x.mudanca === "adicionado"));
});

test("só a foto da etapa não é mudança de preparo", () => {
  const op = (foto) => ({ etapas: [{ id: "1", texto: "Misturar", tempo_min: 2, foto }] });
  const g = grafo();
  assert.equal(compararRetratos(montarRetrato("bolo", { grafo: g, operacional: op("a.jpg") }), montarRetrato("bolo", { grafo: g, operacional: op("b.jpg") })).preparo, null);
  assert.equal(temPreparo({ etapas: [], observacoes: "x" }), false);
});

test("variação financeira: reais, percentual, CMV e margem; custo desconhecido não gera rentabilidade", () => {
  const v = variacaoFinanceira({ custoHomologado: 10, custo: 12, preco: 40 });
  assert.deepEqual([v.variacao, v.variacao_pct, v.cmv_pct, v.margem_bruta, v.pendencia_financeira], [2, 20, 30, 28, false]);
  const s = variacaoFinanceira({ custoHomologado: 10, custo: null, preco: 40 });
  assert.deepEqual([s.pendencia_financeira, s.variacao, s.cmv_pct, s.margem_bruta], [true, null, null, null]);
});
