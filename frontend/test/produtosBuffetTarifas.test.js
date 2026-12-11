import { test } from "node:test";
import assert from "node:assert/strict";
import { tarifasBuffet, htmlTarifasBuffet, htmlCardGestao } from "../src/produtosCmv2Catalogo.js";

const faixas = [{ rotulo: "Dias normais", preco_kg: 100 }, { rotulo: "Quarta", preco_kg: 50 }];
const ci = { buffet: { custo_kg: 25, faixas }, principal: null, custo: 25, unidade_rendimento: "kg", pendencias: 0, canais: [] };

test("buffet: CMV e margem por quilo em cada tarifa, sem CMV global", () => {
  assert.deepEqual(tarifasBuffet(ci).map((t) => [t.rotulo, t.cmv_pct, t.margem_kg, t.margem_pct]), [["Dias normais", 25, 75, 75], ["Quarta", 50, 25, 50]]);
  const html = htmlCardGestao({ id: "x", nome: "SASHIMI", situacao: "homologada", pendencias: [] }, ci, { meta: null });
  assert.match(html, /c2-bf-mini/);
  assert.doesNotMatch(html, /Sem preço/);
});
test("buffet: produto com preço unitário ou sem custo não mostra tarifas", () => {
  assert.equal(htmlTarifasBuffet({ ...ci, principal: { preco: 8 } }), "");
  assert.equal(htmlTarifasBuffet({ ...ci, buffet: { custo_kg: null, faixas } }), "");
  assert.equal(htmlTarifasBuffet({ principal: null }), "");
});
