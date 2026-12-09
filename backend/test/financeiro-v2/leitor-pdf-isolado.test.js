// 09/12/2026 — o leitor de PDF roda em worker descartável: várias leituras seguidas no MESMO processo funcionam (em produção a
// biblioteca falhava a partir da segunda), e entradas ruins são recusadas sem derrubar o processo. PDF de fixture do projeto.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { paginasDoPdf } from "../../src/modules/fv2-integracao/leitorDocumentosFolha.js";

/** PDF de fixture já versionado no projeto (relatório de teste do Visio; nada de folha nem de dado real). */
const pdfDeFixture = () => new Uint8Array(readFileSync(new URL("../fixtures/rel-fat.pdf", import.meta.url)));

test("leitor de PDF: leituras sucessivas no mesmo processo funcionam e dão o mesmo resultado", async () => {
  const bytes = pdfDeFixture();
  const a = await paginasDoPdf(bytes);
  const b = await paginasDoPdf(bytes);
  const c = await paginasDoPdf(bytes);
  assert.ok(a.length >= 1 && a[0].length > 5, "extrai texto com posição");
  assert.deepEqual(b, a);
  assert.deepEqual(c, a);
});

test("leitor de PDF: arquivo que não é PDF e PDF corrompido são recusados (ENTRADA_INVALIDA), sem derrubar o processo", async () => {
  await assert.rejects(paginasDoPdf(new Uint8Array([1, 2, 3, 4])), (e) => e.codigo === "FV2_ENTRADA_INVALIDA");
  await assert.rejects(paginasDoPdf(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x00, 0x01])), (e) => e.codigo === "FV2_ENTRADA_INVALIDA");
  // depois de uma recusa, uma leitura boa continua funcionando
  assert.ok((await paginasDoPdf(pdfDeFixture())).length >= 1);
});
