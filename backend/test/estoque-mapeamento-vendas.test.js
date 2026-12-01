// Mapeamento assistido venda → catálogo: nunca cria correspondência definitiva por nome (dados sintéticos).
import { test } from "node:test";
import assert from "node:assert/strict";
import { proporMapeamento, cobertura, similaridade, paraCsv } from "../scripts/estoque/mapeamentoVendas.mjs";

const catalogo = {
  produtos: [{ id: "p1", nome: "Sub Frango Teriyaki 15cm", sku: "SUB-FT15", codigo_pdv: "1001" }, { id: "p2", nome: "Cookie Chocolate", sku: null, codigo_pdv: "2001" },
    { id: "p3", nome: "Duplicado A", sku: "X9", codigo_pdv: null }, { id: "p4", nome: "Duplicado B", sku: "x9", codigo_pdv: null }],
  insumos: [{ id: "i1", nome: "Pão Italiano Branco", codigo: "PAO-IB" }, { id: "i2", nome: "Alface americana", codigo: null }],
};
const itens = [
  { nivel: "item", externalCode: "1001", nome: "Frango Teriyaki 15 cm", linhas: 50 },
  { nivel: "opcao", grupo: "Escolha seu pão", externalCode: "pao-ib", nome: "Italiano Branco", linhas: 40 },
  { nivel: "opcao", grupo: "Vegetais?", externalCode: "V77", nome: "Alface Americana", linhas: 30 },
  { nivel: "opcao", grupo: "Escolha temperatura", externalCode: "T1", nome: "Tostado", linhas: 20 },
  { nivel: "item", externalCode: "X9", nome: "Algo", linhas: 5 },
  { nivel: "item", externalCode: "ZZ", nome: "Inexistente", linhas: 5 },
];

test("código exato vira SUGESTÃO (não confirmada); maiúsculas/espaços não importam", () => {
  const p = proporMapeamento({ itens, catalogo });
  assert.equal(p[0].situacao, "sugerido_por_codigo"); assert.equal(p[0].alvo.id, "p1"); assert.equal(p[0].confirmado, false);
  assert.equal(p[1].situacao, "sugerido_por_codigo"); assert.equal(p[1].alvo.tipo, "insumo");
});
test("nome parecido NUNCA vira correspondência: só candidato", () => {
  const p = proporMapeamento({ itens, catalogo });
  assert.equal(p[2].situacao, "sem_correspondencia"); assert.equal(p[2].alvo, null);
  assert.equal(p[2].candidatos_por_nome[0].id, "i2");
  assert.ok(p.every((x) => x.confirmado === false));
});
test("temperatura → sem insumo (sugerido); código duplicado → ambíguo; sem nada → sem correspondência", () => {
  const p = proporMapeamento({ itens, catalogo });
  assert.equal(p[3].situacao, "sem_insumo_sugerido"); assert.equal(p[4].situacao, "ambiguo"); assert.equal(p[4].alvos_por_codigo.length, 2);
  assert.equal(p[5].situacao, "sem_correspondencia");
});
test("cobertura ponderada por linhas vendidas; CSV sai com confirmado = NAO", () => {
  const c = cobertura(proporMapeamento({ itens, catalogo }));
  assert.equal(c.sugerido_por_codigo.linhas, 90); assert.equal(c.sugerido_por_codigo.pct_linhas, 60);
  assert.ok(paraCsv(proporMapeamento({ itens, catalogo })).split("\n").slice(1).every((l) => l.endsWith('"NAO"')));
  assert.ok(similaridade("Alface Americana", "alface americana") === 1 && similaridade("x", "") === 0);
});
