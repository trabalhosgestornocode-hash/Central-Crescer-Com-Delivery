// Camada PÚBLICA do site (Crescer com Delivery Experience) — só HTML/arquivos estáticos, nenhuma rota de dados.
//
//   /            → landing (frontend/site/landing.html, montada aqui)
//   /entrar      → o sistema atual: o MESMO frontend/index.html, sem nenhuma alteração
//   /robots.txt, /sitemap.xml
//   X-Robots-Tag: noindex nas páginas privadas (login, convite, notificações, Financeiro v2, API)
//
// Modo do site (fail-closed, igual a urlPublica.js):
//   "previa"  → só com NODE_ENV=development|test ou SITE_PREVIA=1 explícito. Mostra as marcações de conteúdo pendente
//               e manda `noindex` também na landing (um ambiente de homologação nunca entra no Google).
//   "publico" → todo o resto (inclusive NODE_ENV ausente). O servidor REMOVE do HTML todo bloco entre
//               <!-- pendente:inicio --> e <!-- pendente:fim -->: conteúdo a confirmar não sai do servidor, nem escondido.
//
// Domínio canônico: só o de APP_URL_PUBLICA (origemConfigurada). Sem ele não há canonical, og:url nem sitemap — nunca
// se inventa domínio. noindex não é segurança (a API continua protegida por requireAuth) e o robots.txt NÃO bloqueia
// as páginas que levam noindex: se bloqueasse, o rastreador nunca leria o cabeçalho.
import { Router } from "express";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ambienteDeDesenvolvimento, origemConfigurada } from "../../shared/urlPublica.js";

/** Prefixos que nunca devem aparecer em buscador (cabeçalho, não robots.txt). */
export const CAMINHOS_PRIVADOS = ["/entrar", "/index.html", "/convite-usuario.html", "/notificacoes/", "/financeiro-v2", "/api/", "/internal/", "/health"];

export const modoDoSite = (env = process.env) =>
  ambienteDeDesenvolvimento(env) || String(env.SITE_PREVIA ?? "").trim() === "1" ? "previa" : "publico";

export function ehCaminhoPrivado(caminho) {
  const p = String(caminho || "/");
  return CAMINHOS_PRIVADOS.some((c) => (c.endsWith("/") ? p.startsWith(c) : p === c || p.startsWith(`${c}/`)));
}

const BLOCO_PENDENTE = /<!--\s*pendente:inicio\s*-->[\s\S]*?<!--\s*pendente:fim\s*-->/g;
const escAttr = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** Monta o HTML final da landing a partir do modelo. Função pura (testável sem servidor). */
export function renderizarLanding(modelo, { modo, origem }) {
  let html = String(modelo);
  if (modo !== "previa") html = html.replace(BLOCO_PENDENTE, "");
  html = html.replace(/data-site-modo="[^"]*"/, `data-site-modo="${modo === "previa" ? "previa" : "publico"}"`);
  const seo = origem && modo !== "previa"
    ? [
      `<link rel="canonical" href="${escAttr(origem)}/" />`,
      `<meta property="og:url" content="${escAttr(origem)}/" />`,
      `<meta property="og:image" content="${escAttr(origem)}/assets/logo-crescer-central.jpeg" />`,   // wordmark oficial, sem o símbolo
    ].join("\n  ")
    : "";
  return html.replace("<!-- seo:absoluto -->", seo);
}

export function textoRobots({ modo, origem }) {
  const linhas = ["User-agent: *", "Disallow: /api/", "Disallow: /internal/"];
  if (modo !== "previa" && origem) linhas.push("", `Sitemap: ${origem}/sitemap.xml`);
  return `${linhas.join("\n")}\n`;
}

export function textoSitemap(origem) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${escAttr(origem)}/</loc></url>\n</urlset>\n`;
}

/**
 * Router da camada pública. Montar ANTES do express.static (o static serviria frontend/index.html em "/").
 * @param {{ frontendDir: string, env?: object }} p
 */
export function criarSitePublico({ frontendDir, env = process.env }) {
  const router = Router();
  const modo = modoDoSite(env);
  const origem = origemConfigurada(env);
  const arquivoLanding = path.join(frontendDir, "site", "landing.html");
  const arquivoSistema = path.join(frontendDir, "index.html");
  let cacheLanding = null;
  const landing = () => {
    if (cacheLanding && modo === "publico") return cacheLanding;
    cacheLanding = renderizarLanding(readFileSync(arquivoLanding, "utf8"), { modo, origem });
    return cacheLanding;
  };

  router.use((req, res, next) => {
    if (ehCaminhoPrivado(req.path)) res.setHeader("X-Robots-Tag", "noindex, nofollow");
    next();
  });

  // O modelo cru nunca é servido pelo static (traria as marcações pendentes mesmo em produção).
  router.use((req, res, next) => (/^\/site\/[^/]*\.html$/i.test(req.path) || /^\/site\/?$/i.test(req.path) ? res.redirect(301, "/") : next()));

  router.get("/", (_req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    if (modo === "previa") res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.type("html").send(landing());
  });

  router.get("/entrar", (_req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(arquivoSistema);
  });

  router.get("/robots.txt", (_req, res) => res.type("text/plain").send(textoRobots({ modo, origem })));

  router.get("/sitemap.xml", (_req, res, next) => {
    if (modo === "previa" || !origem) return next();   // sem domínio confirmado não há sitemap (404 pelo notFound)
    res.type("application/xml").send(textoSitemap(origem));
  });

  return router;
}
