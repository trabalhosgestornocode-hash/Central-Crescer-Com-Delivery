// Contrato de GET /produtos/cmv/pendencias: o frontend (Central de pendências) depende de causas_raiz[].diretos
// para não repetir, na lista "por produto", fichas já explicadas por uma causa-raiz.
import { test } from "node:test";
import assert from "node:assert/strict";
import { diagnosticarOrganizacao } from "../src/modules/produtos/diagnostico.js";
import { moldarCausa } from "../src/modules/produtos/produtosCmv.service.js";

function grafo({ insumos = [], produtos = [], ficha = [] }) {
  const fichaByProd = new Map();
  for (const f of ficha) { if (!fichaByProd.has(f.produto_id)) fichaByProd.set(f.produto_id, []); fichaByProd.get(f.produto_id).push(f); }
  const m = (k) => new Map(produtos.map((p) => [p.id, p[k]]));
  return { insumoById: new Map(insumos.map((i) => [i.id, i])), nomeProdById: m("nome"), fichaByProd, produtos,
    rendimentoById: m("rendimento"), homologacaoById: m("homologacao"), homologadoCustoById: m("homologado_custo"),
    homologacaoMotivoById: m("homologacao_motivo"), unidadeRendimentoById: m("unidade_rendimento") };
}

test("causa-raiz publicada inclui diretos (ids) coerente com qtd_diretos, além de impactados", () => {
  const g = grafo({
    insumos: [{ id: "agua", nome: "AGUA", unidade_medida: "ml", preco_unitario: 0 }, { id: "leite", nome: "LEITE", unidade_medida: "g", preco_unitario: 0.01 }],
    produtos: [{ id: "base", nome: "BASE", tipo: "submontagem", vendavel: false, rendimento: 1000, unidade_rendimento: "g" }, { id: "cafe", nome: "CAFE", tipo: "bebida" }, { id: "bolo", nome: "BOLO", tipo: "sobremesa" }],
    ficha: [
      { produto_id: "cafe", insumo_id: "agua", quantidade: 200 },
      { produto_id: "base", insumo_id: "agua", quantidade: 500 }, { produto_id: "base", insumo_id: "leite", quantidade: 500 },
      { produto_id: "bolo", subproduto_id: "base", quantidade: 100 },
    ],
  });
  const causa = diagnosticarOrganizacao(g).causasRaiz.find((c) => c.alvo.id === "agua");
  const pub = moldarCausa(causa);
  assert.ok(Array.isArray(pub.diretos), "diretos precisa ser publicado");
  assert.deepEqual([...pub.diretos].sort(), ["base", "cafe"]);
  assert.equal(pub.qtd_diretos, pub.diretos.length);
  assert.ok(pub.impactados.includes("bolo"), "impactados inclui quem herda pela preparação");
  assert.ok(!pub.diretos.includes("bolo"), "quem só herda não é direto");
});
