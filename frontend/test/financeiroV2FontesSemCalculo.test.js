// Guarda de arquitetura (30/11/2026): as telas das fontes de faturamento NÃO calculam dinheiro, percentual, ticket nem comparação.
// Todo número financeiro chega pronto do servidor (`periodo`, `resumo`, `comparacao`, razões em centésimos de ponto); a tela só formata.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pasta = join(dirname(fileURLToPath(import.meta.url)), "..", "financeiro-v2");
const ARQUIVOS = ["telasFontePlataforma.js", "telasFonteSaipos.js", "telasFonteSwf.js", "telasFontes.js"];
// aritmética monetária/percentual proibida nas telas das fontes
const PROIBIDO = [
  [/\bBigInt\b/, "BigInt (aritmética de dinheiro)"], [/\.reduce\(/, ".reduce( (soma de valores)"], [/\bsomaSerie\b|\bsoma\(/, "soma de série"],
  [/\bproporcao\b/, "proporção/percentual calculado"], [/\bticket\(/, "ticket calculado"],
];

test("as telas das fontes não calculam valores financeiros: tudo vem pronto do servidor", () => {
  for (const arq of ARQUIVOS) {
    const linhas = readFileSync(join(pasta, arq), "utf8").split("\n");
    linhas.forEach((l, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(l)) return; // comentários explicam a regra, não a violam
      for (const [re, nome] of PROIBIDO) assert.ok(!re.test(l), `${arq}:${i + 1} usa ${nome}: ${l.trim().slice(0, 120)}`);
    });
  }
});

test("cascata e gráficos só usam números de apresentação (geometria); percentuais vêm de `centesimos`", () => {
  const src = readFileSync(join(pasta, "telasFontes.js"), "utf8");
  assert.match(src, /export const pc = /, "formatação de percentual já calculado");
  assert.ok(!/export function proporcao|export const pct/.test(src), "não há mais cálculo de percentual em tela");
});
