// Camada pública do site: "/" = landing, "/entrar" = o sistema intacto, robots/sitemap/noindex e o modo prévia × público.
// Sem banco e sem rede: monta só o router da camada pública sobre o frontend real do repositório.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { criarSitePublico, renderizarLanding, modoDoSite, ehCaminhoPrivado, textoRobots } from "../src/modules/site-publico/sitePublico.js";

const FRONT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../frontend");
const MODELO = readFileSync(path.join(FRONT, "site", "landing.html"), "utf8");
const SISTEMA = readFileSync(path.join(FRONT, "index.html"), "utf8");

function servir(env) {
  const app = express();
  app.use(criarSitePublico({ frontendDir: FRONT, env }));
  app.use(express.static(FRONT));
  return (caminho) => new Promise((resolve, reject) => {
    const srv = http.createServer(app).listen(0, "127.0.0.1", () => {
      http.get({ host: "127.0.0.1", port: srv.address().port, path: caminho }, (res) => {
        let corpo = ""; res.setEncoding("utf8");
        res.on("data", (c) => { corpo += c; });
        res.on("end", () => { srv.close(); resolve({ status: res.statusCode, headers: res.headers, corpo }); });
      }).on("error", (e) => { srv.close(); reject(e); });
    });
  });
}
const PRODUCAO = { NODE_ENV: "production", SITE_PUBLICO_ATIVO: "1" };
const PRODUCAO_SEM_FLAG = { NODE_ENV: "production" };
const PREVIA = { NODE_ENV: "development" };

describe("flag da landing (SITE_PUBLICO_ATIVO)", () => {
  test("produção sem a flag: '/' entrega o sistema EXATAMENTE como hoje, sem encaminhamento, e /casos fica fora", async () => {
    const get = servir(PRODUCAO_SEM_FLAG);
    const r = await get("/");
    assert.equal(r.status, 200);
    assert.equal(r.corpo, SISTEMA);
    assert.doesNotMatch(r.corpo, /encaminhamento\.js/);
    assert.equal((await get("/casos/qualquer")).status, 404);
    assert.equal((await get("/entrar")).corpo, SISTEMA, "/entrar continua funcionando");
    assert.equal((await servir({ ...PRODUCAO_SEM_FLAG, APP_URL_PUBLICA: "https://exemplo.test" })("/sitemap.xml")).status, 404);
    assert.equal((await get("/robots.txt")).status, 404, "como antes: não havia robots.txt");
    assert.equal((await get("/aplicacao")).status, 404, "como antes: rota inexistente");
  });
  test("flag '0' desliga até na prévia; '1' liga em produção", async () => {
    assert.equal((await servir({ ...PREVIA, SITE_PUBLICO_ATIVO: "0" })("/")).corpo, SISTEMA);
    assert.match((await servir(PRODUCAO)("/")).corpo, /data-site-modo="publico"/);
  });
});

describe("modo do site (fail-closed)", () => {
  test("sem NODE_ENV, ou em produção, é público", () => {
    assert.equal(modoDoSite({}), "publico");
    assert.equal(modoDoSite(PRODUCAO), "publico");
  });
  test("prévia só com desenvolvimento/teste explícito ou SITE_PREVIA=1", () => {
    assert.equal(modoDoSite(PREVIA), "previa");
    assert.equal(modoDoSite({ NODE_ENV: "test" }), "previa");
    assert.equal(modoDoSite({ NODE_ENV: "production", SITE_PREVIA: "1" }), "previa");
    assert.equal(modoDoSite({ NODE_ENV: "production", SITE_PREVIA: "true" }), "publico");
  });
});

describe("conteúdo pendente nunca sai no modo público", () => {
  const publico = renderizarLanding(MODELO, { modo: "publico", origem: null });
  const previa = renderizarLanding(MODELO, { modo: "previa", origem: null });

  test("marcadores do modelo estão balanceados", () => {
    const ini = MODELO.match(/<!--\s*pendente:inicio\s*-->/g)?.length ?? 0;
    const fim = MODELO.match(/<!--\s*pendente:fim\s*-->/g)?.length ?? 0;
    assert.ok(ini > 0);
    assert.equal(ini, fim);
  });

  test("público: sem marcação pendente, aviso de prévia nem casos fictícios", () => {
    for (const proibido of ['class="pendente', "pendente-tag", "aviso-previa", "a confirmar", "aguardando", "Operação A", "Nenhum mentorado real", 'id="historia"', 'id="resultados"', 'id="eventos"', 'id="depoimentos"']) {
      assert.ok(!publico.includes(proibido), `não deveria conter: ${proibido}`);
    }
    assert.match(publico, /data-site-modo="publico"/);
  });

  test("público: toda âncora interna aponta para um id que existe (nada leva a seção removida)", () => {
    const ids = new Set([...publico.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
    const ancoras = [...publico.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
    assert.ok(ancoras.length > 0);
    for (const a of ancoras) assert.ok(ids.has(a), `âncora sem destino: #${a}`);
  });

  test("público: a página continua inteira (hero, metodologia, tecnologia, FAQ, CTA final e rodapé)", () => {
    for (const id of ["inicio", "metodologia", "tecnologia", "jornada", "perguntas", "inscricao"]) assert.match(publico, new RegExp(`id="${id}"`));
    assert.match(publico, /<\/main>[\s\S]*<\/footer>[\s\S]*<\/html>/);
  });

  test("prévia: mantém as marcações e identifica o modo", () => {
    assert.match(previa, /data-site-modo="previa"/);
    assert.match(previa, /class="pendente/);
    assert.match(previa, /id="resultados"/);
  });

  test("todos os CTAs de inscrição apontam para o formulário oficial e abrem em nova aba com rel=noopener", () => {
    const ctas = [...publico.matchAll(/<a [^>]*data-cta="formulario"[^>]*>/g)].map((m) => m[0]);
    assert.ok(ctas.length >= 4);
    for (const a of ctas) {
      assert.match(a, /href="https:\/\/docs\.google\.com\/forms\/d\/e\/1FAIpQLSfw73v9xzh8ERnMbCEthBYavyA3IdZVAuycD6k2TCMUZ99dSg\/viewform"/);
      assert.match(a, /target="_blank"/); assert.match(a, /rel="noopener"/);
    }
  });

  test("identidade pública: só o wordmark — nenhum uso do símbolo do C com a coroa", () => {
    for (const html of [publico, previa]) assert.doesNotMatch(html, /marca-96|marca-600|logo-crescercomdeliverylogin|coroa/i);
    assert.match(publico, /rel="icon"[^>]*logo-crescer-central\.jpeg/);
    assert.match(renderizarLanding(MODELO, { modo: "publico", origem: "https://exemplo.test" }), /og:image" content="https:\/\/exemplo\.test\/assets\/logo-crescer-central\.jpeg"/);
  });

  test("Hotmart: o CTA nasce oculto e sem preço/parcelas/garantia em lugar nenhum", () => {
    assert.match(publico, /data-cta="hotmart"[^>]*hidden/);
    assert.doesNotMatch(publico, /R\$\s?3\.000|310,27|garantia de 15/i);
  });
});

describe("SEO: canonical só com domínio confirmado", () => {
  test("sem APP_URL_PUBLICA não há canonical nem og:url", () => {
    const html = renderizarLanding(MODELO, { modo: "publico", origem: null });
    assert.doesNotMatch(html, /rel="canonical"|og:url/);
  });
  test("com a origem configurada, canonical e og:url usam só ela", () => {
    const html = renderizarLanding(MODELO, { modo: "publico", origem: "https://exemplo.test" });
    assert.match(html, /<link rel="canonical" href="https:\/\/exemplo\.test\/" \/>/);
    assert.match(html, /og:url" content="https:\/\/exemplo\.test\/"/);
  });
  test("prévia nunca declara canonical", () => {
    assert.doesNotMatch(renderizarLanding(MODELO, { modo: "previa", origem: "https://exemplo.test" }), /rel="canonical"/);
  });
  test("robots.txt não bloqueia páginas com noindex (o rastreador precisa ler o cabeçalho)", () => {
    const r = textoRobots({ modo: "publico", origem: "https://exemplo.test" });
    assert.doesNotMatch(r, /Disallow: \/(entrar|convite|notificacoes|financeiro-v2)/);
    assert.match(r, /Disallow: \/api\//);
    assert.match(r, /Sitemap: https:\/\/exemplo\.test\/sitemap\.xml/);
    assert.doesNotMatch(textoRobots({ modo: "publico", origem: null }), /Sitemap/);
  });
});

describe("caminhos privados recebem noindex", () => {
  test("classificação", () => {
    for (const p of ["/entrar", "/entrar/", "/index.html", "/convite-usuario.html", "/notificacoes/convite.html", "/financeiro-v2", "/financeiro-v2/", "/api/v1/me", "/api/config", "/internal/mova/x", "/health", "/health/mova"]) assert.equal(ehCaminhoPrivado(p), true, p);
    for (const p of ["/", "/site/site.css", "/assets/logo-mono.svg", "/entrarx", "/robots.txt", "/sitemap.xml"]) assert.equal(ehCaminhoPrivado(p), false, p);
  });
});

describe("HTTP", () => {
  test("/ em produção: landing pública, sem noindex, com o encaminhamento no <head>", async () => {
    const r = await servir(PRODUCAO)("/");
    assert.equal(r.status, 200);
    assert.match(r.headers["content-type"], /text\/html/);
    assert.equal(r.headers["x-robots-tag"], undefined);
    assert.match(r.corpo, /<head>[\s\S]*<script src="\/site\/encaminhamento\.js"><\/script>[\s\S]*<\/head>/);
    assert.doesNotMatch(r.corpo, /pendente-tag/);
  });

  test("/ em prévia: noindex também na landing", async () => {
    const r = await servir(PREVIA)("/");
    assert.equal(r.status, 200);
    assert.match(r.headers["x-robots-tag"], /noindex/);
    assert.match(r.corpo, /pendente-tag/);
  });

  test("/entrar entrega o sistema EXATAMENTE como está (mesmo index.html), com noindex e sem cache", async () => {
    const r = await servir(PRODUCAO)("/entrar");
    assert.equal(r.status, 200);
    assert.equal(r.corpo, SISTEMA);
    assert.match(r.headers["x-robots-tag"], /noindex/);
    assert.equal(r.headers["cache-control"], "no-cache");
  });

  test("/entrar preserva a query (QR das fichas, ?setor=)", async () => {
    const r = await servir(PRODUCAO)("/entrar?ficha=0f8fad5b-d9cb-469f-a165-70867728950e");
    assert.equal(r.status, 200);
    assert.equal(r.corpo, SISTEMA);
  });

  test("o modelo cru da landing nunca é servido pelo static", async () => {
    const get = servir(PRODUCAO);
    for (const p of ["/site/landing.html", "/site/", "/site"]) {
      const r = await get(p);
      assert.equal(r.status, 301, p);
      assert.equal(r.headers.location, "/");
    }
  });

  test("arquivos da landing (css/js/imagens) continuam servidos", async () => {
    const get = servir(PRODUCAO);
    for (const p of ["/site/site.css", "/site/site.js", "/site/encaminhamento.js", "/site/aplicacao.js", "/assets/logo-crescer-central.jpeg"]) assert.equal((await get(p)).status, 200, p);
  });

  test("páginas privadas servidas pelo static levam noindex", async () => {
    const get = servir(PRODUCAO);
    for (const p of ["/index.html", "/convite-usuario.html", "/notificacoes/convite.html"]) {
      const r = await get(p);
      assert.equal(r.status, 200, p);
      assert.match(r.headers["x-robots-tag"], /noindex/, p);
    }
  });

  test("sitemap só existe com domínio confirmado e no modo público", async () => {
    assert.equal((await servir(PRODUCAO)("/sitemap.xml")).status, 404);
    assert.equal((await servir({ ...PREVIA, APP_URL_PUBLICA: "http://localhost:4310" })("/sitemap.xml")).status, 404);
    const r = await servir({ ...PRODUCAO, APP_URL_PUBLICA: "https://exemplo.test" })("/sitemap.xml");
    assert.equal(r.status, 200);
    assert.match(r.corpo, /<loc>https:\/\/exemplo\.test\/<\/loc>/);
    assert.doesNotMatch(r.corpo, /entrar|financeiro|convite/);
  });

  test("robots.txt responde texto puro", async () => {
    const r = await servir(PRODUCAO)("/robots.txt");
    assert.equal(r.status, 200);
    assert.match(r.headers["content-type"], /text\/plain/);
  });
});
