// Quantidades suspeitas de preparação — regra, evidência, decisões e bloqueio. Dados sintéticos.
import { test } from "node:test";
import assert from "node:assert/strict";
process.env.SUPABASE_URL ||= "http://127.0.0.1:1"; process.env.SUPABASE_SERVICE_ROLE_KEY ||= "ficticio"; process.env.SUPABASE_ANON_KEY ||= "ficticio";
const { suspeitaDaLinha, linhasSuspeitas, decisoesPorLinha } = await import("../src/modules/produtos/quantidades.js");
const { diagnosticarOrganizacao, elegibilidadeHomologacao } = await import("../src/modules/produtos/diagnostico.js");

function grafo({ qtd = 1, rend = 3000, planilha = 3, unidade = "g", decisoes = [], qtdInsumo = 0.2 } = {}) {
  const produtos = [{ id: "prato", nome: "PRATO", tipo: "outro", vendavel: true, ativo: true, rendimento: 1, homologacao: "pendente" },
    { id: "base", nome: "BASE", tipo: "submontagem", vendavel: false, ativo: true, rendimento: rend, unidade_rendimento: unidade, homologacao: "pendente" },
    { id: "combo", nome: "COMBO", tipo: "outro", vendavel: true, ativo: true, rendimento: 1, homologacao: "pendente" }];
  const m = (k) => new Map(produtos.map((p) => [p.id, p[k]]));
  const l = (id, pid, extra) => ({ id, produto_id: pid, ...extra });
  return { produtos, nomeProdById: m("nome"), rendimentoById: m("rendimento"), unidadeRendimentoById: m("unidade_rendimento"), homologacaoById: m("homologacao"), homologadoCustoById: m("homologado_custo"), homologacaoMotivoById: m("homologacao_motivo"),
    rendimentoPlanilhaById: new Map(planilha == null ? [] : [["base", planilha]]), decisaoPorLinha: decisoesPorLinha(decisoes),
    insumoById: new Map([["i", { id: "i", nome: "TEMPERO", unidade_medida: "g", preco_unitario: 0.1 }]]),
    fichaByProd: new Map([["base", [l("b1", "base", { insumo_id: "i", quantidade: rend })]], ["prato", [l("p1", "prato", { subproduto_id: "base", quantidade: qtd }), l("p2", "prato", { insumo_id: "i", quantidade: qtdInsumo })]], ["combo", [l("c1", "combo", { subproduto_id: "prato", quantidade: 1 })]]]) };
}
const linha = (g) => g.fichaByProd.get("prato")[0];

test("com documento (planilha em kg, sistema em g): sugere a conversão", () => {
  const s = suspeitaDaLinha(linha(grafo()), grafo());
  assert.deepEqual([s.evidencia, s.sugestao, s.quantidade, s.unidade], ["documento", 1000, 1, "g"]);
});
test("sem documento (planilha com o mesmo rendimento): suspeita sem sugestão", () => {
  const g = grafo({ qtd: 0.13, rend: 11500, planilha: 11500 });
  const s = suspeitaDaLinha(linha(g), g);
  assert.deepEqual([s.evidencia, s.sugestao], ["sem_documento", null]);
});
test("sem falso positivo: insumo em fração de grama, quantidade normal e preparação por unidade", () => {
  for (const g of [grafo({ qtd: 40, planilha: 3000, rend: 3000, qtdInsumo: 0.05 }), grafo({ qtd: 1, unidade: "un" }), grafo({ qtd: 1000 })]) assert.deepEqual(linhasSuspeitas(g), []);
});
test("rendimento convertido também pega 2 kg lançados como 2 g", () => {
  const g = grafo({ qtd: 2 });
  assert.equal(suspeitaDaLinha(linha(g), g).sugestao, 2000);
  const semDoc = grafo({ qtd: 2, planilha: null });
  assert.equal(suspeitaDaLinha(linha(semDoc), semDoc), null);
});
test("confirmar encerra só enquanto quantidade e rendimento não mudam; adiar continua pendente", () => {
  const dec = (tipo, quantidade = 1, rendimento = 3000) => [{ tipo, entidade_id: "p1", antes: { quantidade, rendimento }, created_at: "2026-12-10" }];
  assert.deepEqual(linhasSuspeitas(grafo({ decisoes: dec("quantidade_confirmar") })), []);
  assert.equal(linhasSuspeitas(grafo({ decisoes: dec("quantidade_confirmar", 0.5) })).length, 1);
  assert.equal(linhasSuspeitas(grafo({ decisoes: dec("quantidade_confirmar", 1, 3) })).length, 1);
  assert.equal(linhasSuspeitas(grafo({ decisoes: dec("quantidade_adiar") }))[0].adiada, true);
});
test("suspeita aberta bloqueia a ficha e quem depende dela", () => {
  const por = (g) => new Map(diagnosticarOrganizacao(g).produtos.map((p) => [p.id, p]));
  const d = por(grafo());
  for (const id of ["prato", "combo"]) assert.equal(elegibilidadeHomologacao(d.get(id)).elegivel, false, id);
  assert.equal(d.get("base").pendencias.length, 0, "a preparação de origem não é culpada");
  assert.equal(elegibilidadeHomologacao(por(grafo({ qtd: 1000 })).get("combo")).elegivel, true);
});
