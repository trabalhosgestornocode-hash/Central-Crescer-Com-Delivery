// O navegador usa uma CÓPIA do motor de cálculo do servidor (nucleoCalc.js). Este teste garante que as duas versões
// são idênticas: Histórico, Comparativo e apresentações nunca divergem dos números oficiais.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ler = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("frontend/src/nucleoCalc.js é cópia idêntica de backend/.../nucleo-mentorados/calc.js", () => {
  const original = ler("../../backend/src/modules/nucleo-mentorados/calc.js");
  const copia = ler("../src/nucleoCalc.js");
  assert.equal(copia, original, "copie o calc.js do backend para frontend/src/nucleoCalc.js");
});
