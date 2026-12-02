// HOMOLOGAÇÃO LOCAL do Site Institucional — ponta a ponta sem tocar em nenhum banco remoto.
//
//   node scripts/homologacao/site-institucional-local.mjs <url-postgres-local> [porta]
//
// Sobe: o router REAL do módulo (admin + público + mídia) sobre um Postgres LOCAL com a migration 167 REAL, a landing,
// /casos, /aplicacao e uma página de homologação do Painel (/homologacao/painel) que carrega a MESMA tela do Painel
// Administrativo (siteInstitucional.js). A identidade é escolhida na própria página (Editora × Revisor) para exercitar
// a revisão independente. Recusa host não local e NODE_ENV=production. Não há login aqui: a autenticação real do
// Painel é homologada no app com o projeto de teste; este servidor só existe para a homologação visual e funcional.
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { psqlSync } from "../../test/helpers/pg-descartavel.js";
import { criarClientePg } from "../../test/helpers/pg-supabase-mini.js";
import { adminRouter, publicoRouter, midiaRouter, conferirPrevia } from "../../src/modules/site-institucional/rotas.js";
import { pacotePublicado } from "../../src/modules/site-institucional/dependencias.js";
import { criarMetricas } from "../../src/modules/site-institucional/metricas.js";
import { criarSitePublico } from "../../src/modules/site-publico/sitePublico.js";
import { errorHandler } from "../../src/middlewares/errorHandler.js";

const [urlAdmin, portaArg] = process.argv.slice(2);
if (process.env.NODE_ENV === "production") throw new Error("Recusado: homologação local nunca roda em produção.");
const u = new URL(urlAdmin ?? "");
if (!["127.0.0.1", "localhost", "::1"].includes(u.hostname)) throw new Error("Recusado: só Postgres LOCAL.");
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const FRONT = path.join(RAIZ, "frontend");
const BANCO = "site_homologacao";
const url = new URL(urlAdmin); url.pathname = `/${BANCO}`;
const URL_BANCO = url.toString();
const ARQUIVOS = path.join(process.env.TEMP ?? "/tmp", "site-homologacao-midias");
mkdirSync(ARQUIVOS, { recursive: true });

const sql = (alvo, texto, opts) => { const r = psqlSync(alvo, texto, opts); if (!r.ok) throw new Error(r.err); return r.out; };
const EDITORA = "aaaaaaaa-0000-4000-8000-000000000001", REVISOR = "aaaaaaaa-0000-4000-8000-000000000002";
if (!sql(urlAdmin, `select 1 from pg_database where datname = '${BANCO}'`)) {
  sql(urlAdmin, `create database ${BANCO}`);
  sql(URL_BANCO, `create extension if not exists pgcrypto;
    do $$ begin create role anon; exception when duplicate_object then null; end $$;
    do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
    create table perfis (id uuid primary key, nome text, email text);
    create table painel_administrativo_usuarios (usuario_id uuid primary key, ativo boolean default true);
    create function set_updated_at() returns trigger language plpgsql as $f$ begin new.updated_at = now(); return new; end $f$;
    insert into perfis values ('${EDITORA}', 'Editora (homologação)', 'editora@exemplo.test'), ('${REVISOR}', 'Revisor (homologação)', 'revisor@exemplo.test');
    insert into painel_administrativo_usuarios values ('${EDITORA}', true), ('${REVISOR}', true);`);
  sql(URL_BANCO, null, { arquivo: path.join(RAIZ, "database/migrations/167_site_institucional.sql") });
  sql(URL_BANCO, `insert into site_permissoes (usuario_id, permissoes) values
    ('${EDITORA}', array['site.conteudo.editar','site.midias.gerir','site.inscricoes.ver','site.inscricoes.gerir','site.inscricoes.exportar','site.indicadores.ver','site.comercial.configurar']),
    ('${REVISOR}', array['site.conteudo.revisar','site.conteudo.publicar','site.inscricoes.ver','site.indicadores.ver'])`);
  console.log(`banco ${BANCO} criado com a migration 167`);
}

const supabase = criarClientePg(URL_BANCO);
supabase.rpc = async (nome, a) => {   // o cliente de testes não tem rpc: só a função de métrica é usada aqui
  if (nome !== "site_metrica_incrementar") return { error: { message: "rpc não suportada" } };
  const r = psqlSync(URL_BANCO, `select site_metrica_incrementar('${a.p_dia}', '${a.p_evento}', '${a.p_origem.replace(/'/g, "")}')`);
  return r.ok ? { error: null } : { error: { message: r.err } };
};
const storage = {
  async enviar(caminho, buf) { const alvo = path.join(ARQUIVOS, caminho.replace(/\//g, "_")); if (!existsSync(alvo)) writeFileSync(alvo, buf); },
  async baixar(caminho) { return readFileSync(path.join(ARQUIVOS, caminho.replace(/\//g, "_"))); },
};
const auditoria = [];
const segredo = randomBytes(32).toString("hex");
const nucleo = { listar: async () => { throw new Error("relation mentoria_participantes does not exist"); }, perfil: async () => { throw new Error("relation mentoria_participantes does not exist"); } };
const baseDeps = { supabase, storage, segredo, modo: "previa", nucleo, auditar: async (e) => { auditoria.push({ ...e, em: new Date().toISOString() }); } };
const deps = { ...baseDeps, metricas: criarMetricas(baseDeps) };

const app = express();
app.disable("x-powered-by");
app.locals.siteDeps = deps;
app.use("/api/v1/administrativo/site-institucional/midias", express.json({ limit: "8mb" }));
app.use(express.json({ limit: "1mb" }));
app.use("/api/v1/administrativo/site-institucional", (req, _res, next) => {
  const quem = req.header("x-homologacao-usuario") === "revisor" ? REVISOR : EDITORA;
  req.user = { id: quem, email: quem === REVISOR ? "revisor@exemplo.test" : "editora@exemplo.test", nome: quem === REVISOR ? "Revisor (homologação)" : "Editora (homologação)", superadmin: req.header("x-homologacao-super") === "1", painelAdministrativo: true };
  next();
}, adminRouter);
app.get("/api/v1/administrativo/site-institucional-auditoria", (_req, res) => res.json({ data: auditoria.slice(-50) }));
app.use("/api/publico/site", publicoRouter);
app.use(midiaRouter);
app.use(criarSitePublico({ frontendDir: FRONT, env: { NODE_ENV: "development" }, conteudo: ({ fonte }) => pacotePublicado(deps, { fonte, ttlMs: 0 }), conferirPrevia: (t) => conferirPrevia(segredo, t) }));
app.get("/homologacao/painel", (_req, res) => res.type("html").send(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Homologação — Site Institucional (Painel)</title><link rel="stylesheet" href="/src/styles.css" /><link rel="stylesheet" href="/src/siteInstitucional.css" />
<style>body{background:var(--bg);margin:0;font-family:Inter,system-ui,sans-serif}.hb{display:flex;gap:12px;align-items:center;padding:10px 20px;background:#1b0a0d;color:#fff;font-size:13px;flex-wrap:wrap}.hb select{padding:4px 8px}main{padding:24px}</style></head>
<body><div class="hb"><strong>Homologação local do Painel → Site Institucional</strong><label>Identidade: <select id="quem"><option value="editora">Editora (editar, mídias, inscrições, comercial)</option><option value="revisor">Revisor (revisar, publicar)</option><option value="super">SuperAdmin</option></select></label><span>Banco: Postgres local · migration 167 real · nada remoto</span></div>
<main id="padm-view"></main><script type="module" src="/homologacao/painel.js"></script></body></html>`));
app.get("/homologacao/painel.js", (_req, res) => res.type("application/javascript").send(`
import { renderSiteInstitucional } from "/src/siteInstitucional.js";
const sel = document.querySelector("#quem");
sel.value = sessionStorage.getItem("homolog-quem") || "editora";
const cab = () => ({ "x-homologacao-usuario": sel.value === "revisor" ? "revisor" : "editora", ...(sel.value === "super" ? { "x-homologacao-super": "1" } : {}) });
const base = "/api/v1/administrativo/site-institucional";
const api = {
  async site(rota, { json, ...o } = {}) {
    const r = await fetch(base + rota, { ...o, headers: { ...cab(), ...(json !== undefined ? { "Content-Type": "application/json" } : {}) }, ...(json !== undefined ? { body: JSON.stringify(json) } : {}) });
    const c = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(typeof c.error === "string" ? c.error : (c.error?.message ?? r.status)); e.status = r.status; e.details = c.details; throw e; }
    return c.data ?? c;
  },
  async siteBruto(rota) { const r = await fetch(base + rota, { headers: cab() }); if (!r.ok) throw new Error(r.status); return r; },
};
sel.onchange = () => { sessionStorage.setItem("homolog-quem", sel.value); location.reload(); };
renderSiteInstitucional(document.querySelector("#padm-view"), api, () => {});
`));
app.use(express.static(FRONT));
app.use(errorHandler);
const porta = Number(portaArg || 4320);
app.listen(porta, "127.0.0.1", () => console.log(`homologação local: http://localhost:${porta}/homologacao/painel  ·  landing: http://localhost:${porta}/`));
