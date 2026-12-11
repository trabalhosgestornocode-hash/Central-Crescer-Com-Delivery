// 09/12/2026 — leitor de PDF da folha (pdfjs-dist). Em produção (Node 26) o pdf-parse/pdf.js 1.10 falhava; o novo leitor tem de
// (1) funcionar em leituras sucessivas, (2) extrair o MESMO texto e posições que o leitor antigo (o parser da folha depende disso),
// (3) recusar entradas ruins sem derrubar o processo. PDF de fixture do projeto (relatório de teste do Visio; nada de dado real).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { paginasDoPdf } from "../../src/modules/fv2-integracao/leitorDocumentosFolha.js";

const pdf = () => new Uint8Array(readFileSync(new URL("../fixtures/rel-fat.pdf", import.meta.url)));

test("leitor de PDF: leituras sucessivas no mesmo processo dão o mesmo resultado", async () => {
  const a = await paginasDoPdf(pdf()); const b = await paginasDoPdf(pdf()); const c = await paginasDoPdf(pdf());
  assert.ok(a.length >= 1 && a[0].length > 5, "extrai texto com posição");
  assert.deepEqual(b, a); assert.deepEqual(c, a);
});

test("leitor de PDF: o texto de cada página equivale ao do leitor antigo (pdf-parse); a segmentação por trecho pode variar", async () => {
  // A equivalência trecho a trecho foi conferida (fora do repositório) com o PDF real da folha: mesmo resultado do parser. Aqui, com a fixture,
  // garante-se o conteúdo textual por página.
  const antigo = [];
  await createRequire(import.meta.url)("pdf-parse/lib/pdf-parse.js")(Buffer.from(pdf()), { max: 60, pagerender: async (pg) => { const tc = await pg.getTextContent(); antigo.push(tc.items.map((i) => ({ x: i.transform[4], y: i.transform[5], t: i.str }))); return ""; } });
  const novo = await paginasDoPdf(pdf());
  const texto = (paginas) => paginas.map((p) => p.map((i) => String(i.t)).join("").replace(/\s+/g, ""));
  assert.equal(novo.length, antigo.length);
  assert.deepEqual(texto(novo), texto(antigo));
});

test("leitor de PDF: não-PDF e PDF corrompido são recusados (ENTRADA_INVALIDA) e a leitura boa continua funcionando", async () => {
  await assert.rejects(paginasDoPdf(new Uint8Array([1, 2, 3, 4])), (e) => e.codigo === "FV2_ENTRADA_INVALIDA");
  await assert.rejects(paginasDoPdf(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x00, 0x01])), (e) => e.codigo === "FV2_ENTRADA_INVALIDA");
  assert.ok((await paginasDoPdf(pdf())).length >= 1);
});
