// Perfil COZINHA no frontend (apresentação) + QR Code interno da ficha. Quem autoriza é o backend
// (middlewares/perfilCozinha.js); aqui se prova que a interface só oferece a página Produção e que o QR nunca carrega
// credencial, token ou link público.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ehPerfilCozinha, ehPerfilDedicado, ehPerfilExibicao, itemPermitidoAoPerfil, rotaInicialDoPerfil, ROTAS_DO_PERFIL_COZINHA } from "../src/perfilExibicao.js";
import { urlDaFicha, capturarFichaPedida, fichaPedida, consumirFichaPedida, svgQr, ehIdFicha, VALIDADE_PEDIDO_MS } from "../src/fichaQr.js";

const aqui = dirname(fileURLToPath(import.meta.url));
const ler = (f) => readFileSync(join(aqui, "..", "src", f), "utf8");
const ID = "0f1e2d3c-4b5a-4968-8776-655443322110";

describe("perfil cozinha — menu e entrada", () => {
  test("cozinha e cozinha-com-edição são contas dedicadas; só a página Produção", () => {
    for (const papel of ["kitchen", "kitchen_editor"]) {
      const s = { papel };
      assert.ok(ehPerfilCozinha(s) && ehPerfilDedicado(s) && !ehPerfilExibicao(s));
      assert.equal(rotaInicialDoPerfil(s), "producao");
      assert.ok(itemPermitidoAoPerfil({ id: "producao" }, s));
      for (const id of ["dashboard", "produtos", "insumos", "estoque", "vendas", "checklist-operacional", "ia", "configuracoes"]) assert.ok(!itemPermitidoAoPerfil({ id }, s), id);
    }
    assert.deepEqual([...ROTAS_DO_PERFIL_COZINHA], ["producao"]);
  });
  test("os demais papéis não mudam; exibição segue só no Checklist", () => {
    assert.equal(rotaInicialDoPerfil({ papel: "viewer" }), null);
    assert.ok(itemPermitidoAoPerfil({ id: "dashboard" }, { papel: "viewer" }));
    assert.equal(rotaInicialDoPerfil({ papel: "display_operator" }), "checklist-operacional");
    assert.ok(!itemPermitidoAoPerfil({ id: "producao" }, { papel: "display_operator" }));
  });
  test("menu: item Produção exige o módulo piloto; router abre producao.js", () => {
    assert.match(ler("config.js"), /\{ id: "producao",\s+label: "Produção",[^}]*tipo: "producao",[^}]*modulo: "products_cmv_v2" \}/);
    assert.match(ler("router.js"), /case "producao":\s*\n\s*import\("\.\/producao\.js"\)\.then\(\(m\) => m\.renderProducao\(\)\);/);
  });
  test("a página Produção não chama nenhuma rota com custo (só a lista de produção, a visão de produção e o escalonamento)", () => {
    const src = ler("producao.js");
    const usadas = [...src.matchAll(/\b(cmv2[A-Za-z]+)\b/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(usadas)].sort(), ["cmv2Escalar", "cmv2ListaProducao", "cmv2Producao"]);
    const codigo = src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n"); // comentários explicam o que NÃO há
    assert.doesNotMatch(codigo, /custo|preco|margem/i);
  });
  test("edição operacional: só com produtos.editar ou ficha_operacional.editar", () => {
    assert.match(ler("fichaOperacionalTela.js"), /export const podeEditarOp = \(\) => pode\("produtos\.editar"\) \|\| pode\("ficha_operacional\.editar"\);/);
  });
});

describe("QR Code interno da ficha", () => {
  test("URL: só origem + ?ficha=<uuid>; nada de token, credencial ou caminho público", () => {
    const u = urlDaFicha(ID, "https://app.exemplo.com");
    assert.equal(u, `https://app.exemplo.com/?ficha=${ID}`);
    assert.doesNotMatch(u, /token|key|senha|sess|jwt|public|share|assin/i);
    assert.throws(() => urlDaFicha("abc", "https://app.exemplo.com"));
    assert.throws(() => urlDaFicha(`${ID}&token=1`, "https://app.exemplo.com"));
    assert.throws(() => urlDaFicha(ID, "javascript:alert(1)"));
    assert.throws(() => urlDaFicha(ID, "https://app.exemplo.com/caminho?x=1"));
  });
  test("SVG do QR: gerado localmente, sem script nem link externo", () => {
    const svg = svgQr(urlDaFicha(ID, "https://app.exemplo.com"));
    assert.match(svg, /^<svg [^>]*viewBox="0 0 \d+ \d+"/);
    assert.doesNotMatch(svg, /<script|href=|xlink|on\w+=/i);
  });
  const armazenamento = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k), m }; };
  const local = (href) => ({ href });
  test("captura: lê ?ficha= uma vez, limpa a URL e guarda na sessão; id inválido é ignorado", () => {
    const st = armazenamento(); const hist = { state: null, url: null, replaceState(_s, _t, u) { this.url = u; } };
    assert.equal(capturarFichaPedida(local(`https://app.x/?setor=operacional&ficha=${ID.toUpperCase()}#a`), hist, st, 1000), ID);
    assert.equal(hist.url, "/?setor=operacional#a", "o id sai da barra de endereço");
    assert.equal(fichaPedida(st, 2000), ID);
    const st2 = armazenamento(); const h2 = { replaceState(_s, _t, u) { this.url = u; } };
    assert.equal(capturarFichaPedida(local("https://app.x/?ficha=../../etc"), h2, st2), null);
    assert.equal(h2.url, "/"); assert.equal(st2.m.size, 0);
    assert.equal(capturarFichaPedida(local("https://app.x/"), h2, st2), null);
  });
  test("pedido expira em 30 min e é consumido uma única vez", () => {
    const st = armazenamento();
    capturarFichaPedida(local(`https://app.x/?ficha=${ID}`), { replaceState() {} }, st, 0);
    assert.equal(fichaPedida(st, VALIDADE_PEDIDO_MS - 1), ID);
    assert.equal(fichaPedida(st, VALIDADE_PEDIDO_MS), null);
    assert.equal(consumirFichaPedida(st, 10), ID);
    assert.equal(consumirFichaPedida(st, 10), null);
    assert.ok(ehIdFicha(ID) && !ehIdFicha("x"));
  });
  test("app.js captura o pedido no carregamento e entra na Produção depois do login", () => {
    const app = ler("app.js");
    assert.match(app, /^capturarFichaPedida\(\);/m);
    assert.match(app, /irPara\(rotaInicial \?\? \(fichaPedida\(\) \? "producao" : primeiraRotaAcessivel\(\)\)\);/);
  });
});
