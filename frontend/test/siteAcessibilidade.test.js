// Landing pública: o auditor de acessibilidade do projeto (sem dependências) sobre o HTML REAL, nos dois modos, mais
// hierarquia de títulos e contraste (WCAG 2.2 AA) dos pares de cor usados em texto.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { arvoreDeHtml, auditar } from "./acessibilidade/auditoria.js";
import { renderizarLanding } from "../../backend/src/modules/site-publico/sitePublico.js";

const MODELO = readFileSync(new URL("../site/landing.html", import.meta.url), "utf8");
const CSS = readFileSync(new URL("../site/site.css", import.meta.url), "utf8");
const MODOS = { publico: renderizarLanding(MODELO, { modo: "publico", origem: null }), previa: renderizarLanding(MODELO, { modo: "previa", origem: null }) };

for (const [modo, html] of Object.entries(MODOS)) {
  test(`auditor de acessibilidade sem problemas (${modo})`, () => {
    assert.deepEqual(auditar(arvoreDeHtml(html)), []);
  });

  test(`um único h1 e nenhum salto de nível de título (${modo})`, () => {
    const niveis = [...html.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]));
    assert.equal(niveis.filter((n) => n === 1).length, 1);
    for (let i = 1; i < niveis.length; i++) assert.ok(niveis[i] - niveis[i - 1] <= 1, `salto h${niveis[i - 1]} → h${niveis[i]}`);
  });

  test(`idioma, viewport e link para pular ao conteúdo (${modo})`, () => {
    assert.match(html, /<html lang="pt-BR"/);
    assert.match(html, /name="viewport"/);
    assert.match(html, /<a class="pular" href="#conteudo">/);
    assert.match(html, /<main id="conteudo">/);
  });

  test(`links que abrem nova aba avisam o leitor de tela (${modo})`, () => {
    const novaAba = [...html.matchAll(/<a [^>]*target="_blank"[^>]*>([\s\S]*?)<\/a>/g)];
    for (const [a, conteudo] of novaAba) {
      if (/hidden/.test(a)) continue;
      assert.match(conteudo + a, /nova aba|data-origem="(menu-movel|rodape)"/, a.slice(0, 120));
    }
  });
}

test("nenhum script de CDN e nenhum script inline (CSP sem 'unsafe-inline')", () => {
  const scripts = [...MODELO.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 2);
  for (const [, attrs, corpo] of scripts) {
    assert.match(attrs, /src="\/site\//);
    assert.equal(corpo.trim(), "");
  }
  assert.doesNotMatch(MODELO, /\son[a-z]+="/i);   // nenhum handler inline
});

// ---- contraste ----
const lum = (hex) => {
  const [r, g, b] = hex.match(/[0-9a-f]{2}/gi).map((h) => parseInt(h, 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contraste = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const token = (nome) => CSS.match(new RegExp(`--${nome}:\\s*(#[0-9A-Fa-f]{6})`))[1];

test("texto secundário e de apoio passa 4,5:1 sobre os fundos escuros", () => {
  for (const fundo of ["preto", "vinho"]) {
    for (const texto of ["gelo", "cinza", "cinza-2"]) {
      const c = contraste(token(texto), token(fundo));
      assert.ok(c >= 4.5, `${texto} sobre ${fundo}: ${c.toFixed(2)}:1`);
    }
  }
});

test("texto branco do botão principal passa 4,5:1 no vermelho da marca", () => {
  for (const fundo of ["vermelho", "brasa"]) assert.ok(contraste("#FFFFFF", token(fundo)) >= 4.5, fundo);
});
