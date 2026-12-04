// Núcleo Mentorados 2.0 — PDF: "Fontes e fórmulas" saem em páginas de anexo (não dentro do slide).
// Rodar: node --test frontend/test/nucleoAnexoFontes.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { montarAnexoFontes } from "../src/nucleoApresentacao.js";

function falsoDom(textos) {
  const inseridos = [];
  globalThis.document = { createElement: () => ({ className: "", innerHTML: "", setAttribute() {}, remove() {} }) };
  const slides = textos.map((t) => ({ querySelector: () => (t == null ? null : { textContent: `  ${t}  ` }) }));
  const palco = { appendChild: (n) => inseridos.push(n) };
  const raiz = { querySelectorAll: () => slides, querySelector: () => palco };
  return { raiz, inseridos };
}

test("uma entrada por slide com fonte, 6 por página, sem slide sem fonte", () => {
  const textos = Array.from({ length: 14 }, (_, i) => (i === 3 ? null : `fonte ${i + 1}`));
  const { raiz, inseridos } = falsoDom(textos);
  const lista = textos.map((_, i) => ({ titulo: `Título ${i + 1}` }));
  const nos = montarAnexoFontes(raiz, lista, { versao: 2, snapshot: { empresa: { nome: "Loja" } } });
  assert.equal(nos.length, 3); // 13 entradas → 6 + 6 + 1
  assert.equal(inseridos.length, 3);
  const html = nos.map((n) => n.innerHTML).join("");
  assert.equal((html.match(/<article>/g) || []).length, 13);
  assert.match(html, /Slide 1 · Título 1/);
  assert.doesNotMatch(html, /Slide 4 · /); // slide sem fonte não vira entrada vazia
  assert.match(html, /Anexo 3\/3/);
  assert.match(html, /Crescer com Delivery · v2/);
});

test("sem nenhuma fonte, não cria páginas de anexo", () => {
  const { raiz } = falsoDom([null, null]);
  assert.deepEqual(montarAnexoFontes(raiz, [{ titulo: "a" }, { titulo: "b" }], { versao: 1, snapshot: {} }), []);
});

test("texto da fonte é escapado (nada vira HTML)", () => {
  const { raiz } = falsoDom(["<img src=x onerror=alert(1)>"]);
  const [no] = montarAnexoFontes(raiz, [{ titulo: "<b>x</b>" }], { versao: 1, snapshot: {} });
  assert.doesNotMatch(no.innerHTML, /<img|<b>x/);
  assert.match(no.innerHTML, /&lt;img/);
});

test("CSS de impressão esconde a fonte do slide (o corpo mantém o espaço inteiro)", () => {
  const css = readFileSync(new URL("../src/nucleoApresentacao.css", import.meta.url), "utf8");
  assert.match(css, /body\.ap-imprimindo \.ap-fonte \{ display: none !important; \}/);
  assert.doesNotMatch(css, /body\.ap-imprimindo \.ap-fonte \{ position: static/);
  assert.match(css, /\.ap-fontes__grade/);
});
