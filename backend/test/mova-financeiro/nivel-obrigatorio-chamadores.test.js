// MOVA 3.0 — o nível de autonomia é OBRIGATÓRIO em todo caminho que executa escrita: varredura estática dos chamadores + guarda em tempo de execução.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src");
const arquivos = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? arquivos(join(d, e.name)) : /\.js$/.test(e.name) ? [join(d, e.name)] : []));

test("NIV-1 todo chamador de executarComReserva informa o nível, e só a CONFIRMAÇÃO humana ou a política decidem o valor (nunca literal AUTOMATICO)", () => {
  const chamadas = [];
  for (const f of arquivos(SRC)) {
    const s = readFileSync(f, "utf8");
    for (const m of s.matchAll(/(?<!function )executarComReserva\(\{/g)) {
      const trecho = s.slice(m.index, m.index + 400).split("passos")[0];
      chamadas.push({ f: f.replace(SRC, ""), trecho });
    }
  }
  assert.ok(chamadas.length >= 6, `esperava ≥ 6 chamadores, achei ${chamadas.length}`);
  for (const c of chamadas) {
    assert.match(c.trecho, /\bnivel\b/, `${c.f}: chamada sem nível`);
    assert.doesNotMatch(c.trecho, /nivel:\s*NIVEL\.APLICAR_AUTOMATICO/, `${c.f}: nível AUTOMÁTICO literal (deve vir da decisão da política)`);
  }
});

test("NIV-2 a assinatura não tem valor padrão para o nível", () => {
  const s = readFileSync(join(SRC, "modules/mova-financeiro/aplicacao/execucao.js"), "utf8");
  const assinatura = s.match(/async function executarComReserva\(\{([^}]*)\}\)/)?.[1] ?? "";
  assert.match(assinatura, /\bnivel\b/);
  assert.doesNotMatch(assinatura, /nivel\s*=/, "nível com valor padrão reintroduz o rótulo implícito");
});
