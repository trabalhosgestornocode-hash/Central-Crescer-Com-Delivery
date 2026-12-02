// Camada PÚBLICA do site (Crescer com Delivery Experience) — páginas montadas no servidor, nenhuma rota de dados.
//
//   /                → landing (frontend/site/landing.html + conteúdo PUBLICADO do Site Institucional)
//   /casos/:slug     → estudo de caso publicado
//   /aplicacao       → formulário interno de aplicação (só quando ativado; senão vai para o formulário oficial)
//   /site/previa     → prévia ASSINADA de rascunhos (15 min, noindex, sem cache)
//   /entrar          → o sistema atual: o MESMO frontend/index.html, sem nenhuma alteração
//   /robots.txt, /sitemap.xml;  X-Robots-Tag: noindex nas páginas privadas
//
// Modo (fail-closed, ver modo.js): "previa" mostra marcações de conteúdo pendente e manda noindex; "publico" REMOVE do
// HTML todo bloco <!-- pendente:inicio -->…<!-- pendente:fim --> e todo conteúdo de demonstração.
// Slots: <!-- slot:x -->fallback<!-- /slot:x --> recebe a seção montada a partir do conteúdo publicado; sem conteúdo,
// fica o fallback (que no modo público é removido por estar dentro de "pendente"). <!-- se:x -->…<!-- /se:x --> só
// permanece se a seção x existir (publicada, ou o fallback no modo prévia).
// Domínio canônico: só o de APP_URL_PUBLICA. noindex não é segurança; o robots.txt NÃO bloqueia páginas com noindex.
import { Router } from "express";
import { readFileSync } from "node:fs";
import path from "node:path";
import { origemConfigurada } from "../../shared/urlPublica.js";
import { modoDoSite } from "./modo.js";
import * as pub from "../site-institucional/publicacao.js";

export { modoDoSite };

/** Prefixos que nunca devem aparecer em buscador (cabeçalho, não robots.txt). */
export const CAMINHOS_PRIVADOS = ["/entrar", "/index.html", "/convite-usuario.html", "/notificacoes/", "/financeiro-v2", "/api/", "/internal/", "/health", "/site/previa", "/aplicacao"];

export function ehCaminhoPrivado(caminho) {
  const p = String(caminho || "/");
  return CAMINHOS_PRIVADOS.some((c) => (c.endsWith("/") ? p.startsWith(c) : p === c || p.startsWith(`${c}/`)));
}

const BLOCO_PENDENTE = /<!--\s*pendente:inicio\s*-->[\s\S]*?<!--\s*pendente:fim\s*-->/g;
const escAttr = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const FORM_EXTERNO = "https://docs.google.com/forms/d/e/1FAIpQLSfw73v9xzh8ERnMbCEthBYavyA3IdZVAuycD6k2TCMUZ99dSg/viewform";

/** Seções montadas a partir do conteúdo (null = sem conteúdo → fica o fallback). */
function montarSecoes(dados) {
  const p = dados?.pacote;
  if (!p) return {};
  const m = dados.midias ?? {};
  const b = p.blocos ?? {};
  const txt = (v) => (v ? pub.esc(v) : null);
  return {
    historia: pub.secaoHistoria(p, m), resultados: pub.secaoResultados(p, m), eventos: pub.secaoEventos(p, m), depoimentos: pub.secaoDepoimentos(p, m),
    fases: pub.listaFases(p.fases), faq: pub.listaFaq(p.faq), contato: pub.rodapeContato(p),
    "hero-sub": txt(b.hero?.subtitulo), "metodo-intro": txt(b.metodologia?.texto), "eco-intro": txt(b.tecnologia?.texto),
    "final-titulo": txt(b.cta_final?.titulo), "final-sub": txt(b.cta_final?.subtitulo),
  };
}

/** CTAs do formulário (externo ou interno) e da Hotmart (só se configurada e com oferta vigente). */
function aplicarCtas(html, publicas) {
  const interno = publicas?.formulario?.destino === "interno";
  const destino = interno ? "/aplicacao" : (publicas?.formulario?.urlExterna || FORM_EXTERNO);
  html = html.replace(/<a ([^>]*?)data-cta="formulario"([^>]*)>/g, (tag) => {
    let t = tag.replace(/href="[^"]*"/, `href="${escAttr(destino)}"`);
    if (interno) t = t.replace(/\s*target="_blank"/, "").replace(/\s*rel="noopener"/, "");
    return t;
  });
  if (interno) html = html.replace(/<span class="so-leitor" data-nova-aba>[^<]*<\/span>/g, "").replace(/<p class="final-aviso">[^<]*<\/p>/, "");
  const h = publicas?.hotmart;
  if (h?.url) {
    html = html.replace(/<a class="btn-sec" href="#"([^>]*)data-cta="hotmart"([^>]*) hidden><\/a>/, (_t, a, b) => `<a class="btn-sec" href="${escAttr(h.url)}"${a}data-cta="hotmart"${b}>${pub.esc(h.rotulo)}<span class="so-leitor"> (abre a página da Hotmart em nova aba)</span></a>`);
    if (h.condicoes) html = html.replace("<!-- hotmart:condicoes -->", `<p class="final-condicoes">${pub.esc(h.condicoes)}</p>`);
  }
  return html;
}

function finalizar(html, { modo, origem, caminho = "/" }) {
  if (modo !== "previa") html = html.replace(BLOCO_PENDENTE, "");
  html = html.replace(/data-site-modo="[^"]*"/, `data-site-modo="${modo === "previa" ? "previa" : "publico"}"`);
  const seo = origem && modo !== "previa"
    ? [
      `<link rel="canonical" href="${escAttr(origem)}${caminho}" />`,
      `<meta property="og:url" content="${escAttr(origem)}${caminho}" />`,
      `<meta property="og:image" content="${escAttr(origem)}/assets/logo-crescer-central.jpeg" />`,   // wordmark oficial, sem o símbolo
    ].join("\n  ")
    : "";
  return html.replace("<!-- seo:absoluto -->", seo);
}

/** Monta o HTML final da landing. Função pura (testável sem servidor). `dados` = conteúdo publicado (ou null). */
export function renderizarLanding(modelo, { modo, origem, dados = null }) {
  const secoes = montarSecoes(dados);
  let html = String(modelo);
  html = html.replace(/<!--\s*slot:([a-z-]+)\s*-->([\s\S]*?)<!--\s*\/slot:\1\s*-->/g, (_t, nome, fallback) => secoes[nome] ?? fallback);
  html = html.replace(/<!--\s*se:([a-z-]+)\s*-->([\s\S]*?)<!--\s*\/se:\1\s*-->/g, (_t, nome, dentro) => (secoes[nome] || modo === "previa" ? dentro : ""));
  html = aplicarCtas(html, dados?.publicas);
  return finalizar(html, { modo, origem });
}

/** Página de estudo de caso: o modelo (caso.html) recebe o conteúdo e o título. */
export function renderizarCaso(modelo, { modo, origem, caso, midias, publicas }) {
  let html = String(modelo).replace("<!-- caso:conteudo -->", pub.paginaCaso(caso, midias))
    .replace(/<title>[^<]*<\/title>/, `<title>${pub.esc(caso.titulo)} — Estudo de caso | Crescer com Delivery</title>`)
    .replace(/<meta name="description" content="[^"]*"/, `<meta name="description" content="${escAttr(caso.resumo || `Estudo de caso: ${caso.titulo}`)}"`);
  html = aplicarCtas(html, publicas);
  return finalizar(html, { modo, origem, caminho: `/casos/${caso.slug}` });
}

export function textoRobots({ modo, origem }) {
  const linhas = ["User-agent: *", "Disallow: /api/", "Disallow: /internal/"];
  if (modo !== "previa" && origem) linhas.push("", `Sitemap: ${origem}/sitemap.xml`);
  return `${linhas.join("\n")}\n`;
}

export function textoSitemap(origem, casos = []) {
  const urls = [`${origem}/`, ...casos.map((c) => `${origem}/casos/${c.slug}`)];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${escAttr(u)}</loc></url>`).join("\n")}\n</urlset>\n`;
}

/**
 * Router da camada pública. Montar ANTES do express.static (o static serviria frontend/index.html em "/").
 * @param {{ frontendDir: string, env?: object, conteudo?: (o:{fonte:string}) => Promise<object>, conferirPrevia?: (t:string) => boolean }} p
 */
export function criarSitePublico({ frontendDir, env = process.env, conteudo = null, conferirPrevia = null }) {
  const router = Router();
  const modo = modoDoSite(env);
  const origem = origemConfigurada(env);
  const ler = (nome) => readFileSync(path.join(frontendDir, "site", nome), "utf8");
  const cacheModelos = new Map();
  const modelo = (nome) => { if (modo === "publico" && cacheModelos.has(nome)) return cacheModelos.get(nome); const t = ler(nome); cacheModelos.set(nome, t); return t; };
  const obter = async (fonte = "publicado") => { try { return conteudo ? await conteudo({ fonte }) : null; } catch { return null; } };
  const html = (res, corpo, { privado = false } = {}) => {
    res.setHeader("Cache-Control", privado ? "no-store" : "no-cache");
    if (modo === "previa" || privado) res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.type("html").send(corpo);
  };

  router.use((req, res, next) => {
    if (ehCaminhoPrivado(req.path)) res.setHeader("X-Robots-Tag", "noindex, nofollow");
    next();
  });

  // Os modelos crus nunca são servidos pelo static (trariam as marcações pendentes mesmo em produção).
  router.use((req, res, next) => (/^\/site\/[^/]*\.html$/i.test(req.path) || /^\/site\/?$/i.test(req.path) ? res.redirect(301, "/") : next()));

  // FLAG DA LANDING (retorno rápido à experiência anterior): sem SITE_PUBLICO_ATIVO=1 em produção, "/" entrega o sistema
  // EXATAMENTE como hoje (mesmo index.html, sem encaminhamento) e /casos fica fora do ar. /entrar funciona nos dois casos.
  // Na prévia (desenvolvimento/teste) vem ligada, salvo SITE_PUBLICO_ATIVO=0 explícito.
  const ativo = env.SITE_PUBLICO_ATIVO != null && String(env.SITE_PUBLICO_ATIVO).trim() !== "" ? String(env.SITE_PUBLICO_ATIVO).trim() === "1" : modo === "previa";
  router.get("/", async (_req, res) => {
    if (!ativo) { res.setHeader("Cache-Control", "no-cache"); res.sendFile(path.join(frontendDir, "index.html")); return; }
    html(res, renderizarLanding(modelo("landing.html"), { modo, origem, dados: await obter() }));
  });

  router.get("/site/previa", async (req, res) => {
    if (!conferirPrevia || !conferirPrevia(String(req.query.t ?? ""))) { res.status(403).type("text/plain").send("Prévia expirada ou inválida. Gere outra no Site Institucional."); return; }
    html(res, renderizarLanding(modelo("landing.html"), { modo: "previa", origem: null, dados: await obter("previa") }), { privado: true });
  });

  router.get(["/casos/:slug", "/site/previa/casos/:slug"], async (req, res, next) => {
    const previa = req.path.startsWith("/site/previa/");
    if (!previa && !ativo) return next();
    if (previa && (!conferirPrevia || !conferirPrevia(String(req.query.t ?? "")))) { res.status(403).type("text/plain").send("Prévia expirada ou inválida."); return; }
    const dados = await obter(previa ? "previa" : "publicado");
    const caso = dados?.pacote?.casos?.find((c) => c.slug === String(req.params.slug));
    if (!caso) return next();   // 404 do app
    html(res, renderizarCaso(modelo("caso.html"), { modo: previa ? "previa" : modo, origem: previa ? null : origem, caso, midias: dados.midias, publicas: dados.publicas }), { privado: previa });
  });

  router.get("/aplicacao", async (_req, res, next) => {
    if (!ativo) return next();   // landing desligada: rota inexistente, como antes
    const dados = await obter();
    const interno = modo === "previa" || dados?.publicas?.formulario?.destino === "interno";
    if (!interno) { res.redirect(302, dados?.publicas?.formulario?.urlExterna || FORM_EXTERNO); return; }
    html(res, finalizar(modelo("aplicacao.html"), { modo, origem: null }), { privado: true });
  });

  router.get("/entrar", (_req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(path.join(frontendDir, "index.html"));
  });

  router.get("/robots.txt", (_req, res, next) => (ativo ? res.type("text/plain").send(textoRobots({ modo, origem })) : next()));

  router.get("/sitemap.xml", async (_req, res, next) => {
    if (modo === "previa" || !origem || !ativo) return next();   // sem domínio confirmado (ou landing desligada) não há sitemap
    const dados = await obter();
    res.type("application/xml").send(textoSitemap(origem, dados?.pacote?.casos ?? []));
  });

  return router;
}
