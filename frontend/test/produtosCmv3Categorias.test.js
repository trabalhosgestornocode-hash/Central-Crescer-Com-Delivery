import test from "node:test";
import assert from "node:assert/strict";
import { categoriaComercial as cat } from "../src/produtosCmv3Categorias.js";

test("categoria comercial: regra pelo nome, sem inventar quando não há evidência", () => {
  const casos = {
    "URAMAKI CALIFORNIA": "Uramakis", "HOSSOMAKI DE ATUM": "Hossomakis", "HOT HOSSOMAKI": "Hot rolls", "GUNKAN DE GELEIA": "Gunkans",
    "NIGUIRI DE KANI": "Niguiris", "SASHIMI 30GR": "Sashimis", "COMBINADO SALMÃO": "Combinados", "COMBO SIMPLES": "Combos",
    "TEMAKI COM COCA PROMOÇÃO": "Temakis", "SALMÃO GRELHADO": "Pratos quentes", "GUIOZA": "Porções", "CHOCOLATE BELGA 160 ML": "Potes 160 ml",
    "MORANGO 500 ML": "Potes 500 ml", "SOBREMESA BROWNIE": "Sobremesas", "TAPIOCA COM OVO": "Tapiocas, crepiocas e cuscuz",
    "CAPPUCCINO GELADO": "Cafés e bebidas quentes", "AÇAI EXPRESSO": "Outros", "BOLO NUVEM DE CHOCOLATE": "Bolos e tortas",
  };
  for (const [nome, esperada] of Object.entries(casos)) assert.equal(cat({ nome, tipo: "outro" }), esperada, nome);
  assert.equal(cat({ nome: "ÁGUA CRYSTAL COM GÁS 500ML", tipo: "outro", revenda: true }), "Sucos, shakes e geladas");
  assert.equal(cat({ nome: "ITEM MISTERIOSO", tipo: "outro" }), "Outros");
  assert.equal(cat({ nome: "SABOR EXEMPLO", tipo: "outro", categoria_ficha: "GELATO", unidade_rendimento: "kg" }), "Sabores de gelato");
});

test("a categoria cadastrada pela empresa prevalece sobre a sugestão", async () => {
  const { categoriaDoItem } = await import("../src/produtosCmv3.js");
  const item = { nome: "URAMAKI EXEMPLO", tipo: "outro" };
  assert.equal(categoriaDoItem(item), "Uramakis");
  assert.equal(categoriaDoItem({ ...item, categoria_cadastrada: "Especiais da casa" }), "Especiais da casa");
});
