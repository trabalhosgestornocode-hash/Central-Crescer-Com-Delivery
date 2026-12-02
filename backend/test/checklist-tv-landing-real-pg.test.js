// TV DO CHECKLIST × LANDING PÚBLICA em NAVEGADOR REAL contra o BACKEND REAL (createApp + Postgres local descartável +
// "Supabase" local). Com a landing ligada (SITE_PUBLICO_ATIVO=1), "/" passa a ser a página institucional; a TV precisa
// continuar chegando ao Checklist sozinha. Aqui a sessão do Supabase fica no localStorage (como no supabase-js real) e
// é ELA que a landing usa para encaminhar a "/entrar" — nenhum atalho de teste no meio.
//
//   CHECKLIST_PERFIL_PG_URL=postgresql://postgres@127.0.0.1:55420/postgres CHECKLIST_PLAYWRIGHT_PATH=<...>/playwright \
//   CHECKLIST_BROWSER_CHANNEL=chrome node --test test/checklist-tv-landing-real-pg.test.js     (sem banco/Playwright: PULADO)
//
// DEPENDE da correção fix/sessao-expirada-reentrada (4f9abbc): sem ela, o cenário "LOGIN DO SUPABASE VENCIDO" entra no laço
// de logout (medido 02/12: 759 chamadas a /sessao/encerrar em 3 s) — o mesmo defeito que existe hoje em produção.
//
// O que isto NÃO cobre: o aparelho físico (navegador/kiosk da TV, energia, Wi-Fi real). Isso continua pendente de
// homologação operacional na loja.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { motivoPular, criarBancoDescartavel, sql } from "./helpers/pg-descartavel.js";
import { iniciarSupabaseFalso } from "./helpers/supabase-falso-pg.js";
import { SCHEMA_BASE } from "./helpers/schema-perfil-exibicao.js";

let chromium;
try { ({ chromium } = createRequire(import.meta.url)(process.env.CHECKLIST_PLAYWRIGHT_PATH || process.env.PERFORMANCE_PLAYWRIGHT_PATH || "playwright")); } catch { /* pulado */ }
const PULAR = motivoPular || (!chromium && "Configure CHECKLIST_PLAYWRIGHT_PATH (Playwright) para rodar no navegador");
const CANAL = process.env.CHECKLIST_BROWSER_CHANNEL || process.env.PERFORMANCE_BROWSER_CHANNEL;

const MIG = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "database", "migrations");
const ORG = "a0000000-0000-4000-8000-00000000000a"; const UNI = "a1000000-0000-4000-8000-0000000000a1";
const MODULOS = ["dashboard", "products_cmv", "ingredients", "sales", "ifood", "ifood_dashboard", "monthly_bonus", "parser_food_delivery", "inteligencia", "agente_ia"];
const lit = (v) => `'${String(v).replace(/'/g, "''")}'`;
const CHAVE = "sb-teste-auth-token";
const USUARIOS = new Map();
let banco; let falso; let servidor; let BASE; let browser;

function contaTv(rotulo) {
  const id = randomUUID(); const email = `${rotulo}-${id.slice(0, 6)}@exemplo.test`;
  sql(banco.url, `insert into perfis (id, nome, email) values ('${id}', ${lit(rotulo)}, ${lit(email)});
    insert into perfis_operacionais (id, conta_id, nome) values ('${id}', '${id}', ${lit(rotulo)});
    insert into usuarios_unidades (usuario_id, perfil_id, unidade_id, papel) values ('${id}', '${id}', '${UNI}', 'display_operator');`);
  const jwt = `h.${Buffer.from(JSON.stringify({ sub: id, aal: "aal1", amr: [{ method: "password", timestamp: Math.floor(Date.now() / 1000) }], jti: randomUUID() })).toString("base64url")}.s`;
  USUARIOS.set(jwt, { id, email });
  return { id, email, jwt };
}
const vivas = (c) => Number(sql(banco.url, `select count(*) from sessoes_contexto where usuario_id = '${c.id}' and revogada_em is null and expira_em > now()`));
const totalSessoes = (c) => Number(sql(banco.url, `select count(*) from sessoes_contexto where usuario_id = '${c.id}'`));
const vencerContexto = (c) => sql(banco.url, `update sessoes_contexto set expira_em = now() - interval '1 minute' where usuario_id = '${c.id}'`);

/** supabase-js de mentira, mas com a sessão no localStorage (sobrevive a recarregar e a reiniciar o navegador). */
function stubSupabase() {
  const CH = "sb-teste-auth-token";
  const ler = () => { try { return JSON.parse(localStorage.getItem(CH)); } catch { return null; } };
  const canal = { on() { return canal; }, subscribe(cb) { try { cb?.("SUBSCRIBED"); } catch { /* */ } return canal; }, unsubscribe() {}, send() {} };
  window.__sinais = { signOut: 0 };
  window.supabase = { createClient: () => ({ auth: {
    getSession: async () => ({ data: { session: ler() } }),
    signOut: async () => { window.__sinais.signOut += 1; localStorage.removeItem(CH); return { error: null }; },
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), getUser: async () => ({ data: { user: ler()?.user ?? null } }) },
  realtime: { setAuth() {}, connect() {}, disconnect() {} }, channel: () => canal, removeChannel: async () => {} }) };
}

async function novoContexto({ estado } = {}) {
  const contexto = await browser.newContext({ viewport: { width: 1920, height: 1080 }, ...(estado ? { storageState: estado } : {}) });
  contexto.setDefaultTimeout(90_000);
  await contexto.route((url) => !url.href.startsWith(BASE), (r) => r.fulfill({ status: 200, contentType: "text/javascript", body: "" }));
  await contexto.addInitScript(stubSupabase);
  const encerrar = []; const erros = [];
  contexto.on("request", (rq) => { if (rq.url().includes("/sessao/encerrar")) encerrar.push(rq.url()); });
  contexto.on("page", (p) => p.on("pageerror", (e) => erros.push(e.message)));
  return { contexto, encerrar, erros };
}
/** "Faz o login": grava a sessão como o supabase-js gravaria (sem passar pela landing). */
async function gravarSessao(contexto, tv) {
  const p = await contexto.newPage();
  await p.goto(BASE + "/robots.txt");
  await p.evaluate(([k, v]) => localStorage.setItem(k, v), [CHAVE, JSON.stringify({ access_token: tv.jwt, refresh_token: "r-" + tv.id, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: tv.id, email: tv.email } })]);
  await p.close();
}
const naEscolhaDoChecklist = (p) => p.waitForFunction(() => document.querySelector("#app") && !document.querySelector("#app").hidden && document.querySelector("[data-ckm]"), null, { timeout: 90_000 });
const entrarNaTv = async (p) => { await naEscolhaDoChecklist(p); await p.locator('[data-acao="iniciar-modo"][data-modo="tv"]').click(); await p.locator(".cko--tv").waitFor(); await p.waitForFunction(() => document.querySelector("[data-cko] .cko-selo")); };
const caminho = (p) => new URL(p.url()).pathname + new URL(p.url()).search;
const rota = (p) => p.evaluate(async () => { const { state } = await import("/src/state.js"); return { rota: state.rota, papel: state.sessao.papel }; });
const naLanding = (p) => p.evaluate(() => !!document.querySelector("main#conteudo, .hero, [data-site]") && !document.querySelector("#login-screen"));

describe("TV do Checklist com a landing pública ligada — navegador real × backend real", { skip: PULAR, timeout: 900_000 }, () => {
  before(async () => {
    banco = criarBancoDescartavel("tv_landing");
    sql(banco.url, SCHEMA_BASE);
    sql(banco.url, "", { arquivo: join(MIG, "112_papel_operador_exibicao.sql") });
    sql(banco.url, "", { arquivo: join(MIG, "113_papel_exibicao_somente_unidade.sql") });
    sql(banco.url, `
      insert into organizacoes (id, nome) values ('${ORG}', 'Empresa A');
      insert into unidades (id, organizacao_id, nome) values ('${UNI}', '${ORG}', 'Unidade A1');
      insert into organizacao_modulos select '${ORG}'::uuid, m from unnest(array[${MODULOS.map(lit).join(",")}]) m;
      insert into unidade_modulos select '${UNI}'::uuid, m from unnest(array[${MODULOS.map(lit).join(",")}]) m;
      insert into ifood_pedidos (order_id, organizacao_id, unidade_id, display_id, status_oficial, status_oficial_em, order_type, delivery_by, order_created_at, placed_event_created_at, criado_em)
        values ('p1', '${ORG}', '${UNI}', '1111', 'CONFIRMED', now(), 'DELIVERY', 'IFOOD', now(), now(), now());`);
    falso = await iniciarSupabaseFalso({ pgUrl: banco.url, usuarios: USUARIOS });
    Object.assign(process.env, {
      SUPABASE_URL: falso.url, SUPABASE_SERVICE_ROLE_KEY: "chave-service-role-de-teste-".padEnd(48, "z"), SUPABASE_ANON_KEY: "chave-anon-de-teste-".padEnd(48, "a"),
      CONTEXT_TOKEN_SECRET: "segredo-do-token-de-contexto-de-teste-".padEnd(64, "k"), NODE_ENV: "test",
      RATE_LIMIT_API_MAX: "1000000", RATE_LIMIT_CONTEXTO_MAX: "1000000", SITE_PUBLICO_ATIVO: "1",
    });
    const { createApp } = await import("../src/app.js");
    servidor = await new Promise((r) => { const s = http.createServer(createApp()).listen(0, "127.0.0.1", () => r(s)); });
    servidor.unref();
    BASE = `http://127.0.0.1:${servidor.address().port}`;
    browser = await chromium.launch({ headless: true, ...(CANAL ? { channel: CANAL } : {}) });
  });
  after(async () => { await browser?.close(); if (servidor) await new Promise((r) => servidor.close(r)); await falso?.parar(); banco?.derrubar(); });

  test("PRIMEIRO ACESSO sem sessão: '/' mostra a landing; '/entrar' mostra o login e recarregar continua no login (nunca volta à landing)", async () => {
    const { contexto, encerrar, erros } = await novoContexto();
    try {
      const p = await contexto.newPage();
      await p.goto(BASE + "/");
      assert.equal(caminho(p), "/");
      assert.ok(await naLanding(p), "landing");
      assert.ok(await p.locator('a[href="/entrar"]').count(), "a landing tem o caminho para o sistema");
      await p.goto(BASE + "/entrar");
      await p.waitForFunction(() => !document.querySelector("#login-screen").hidden);
      await p.reload();
      await p.waitForFunction(() => !document.querySelector("#login-screen").hidden);
      assert.equal(caminho(p), "/entrar");
      assert.equal(encerrar.length, 0); assert.deepEqual(erros, []);
    } finally { await contexto.close(); }
  });

  test("SESSÃO PERSISTIDA, '/' direto: vai sozinha para /entrar e chega à escolha do Checklist; entra no Modo TV com os pedidos", async () => {
    const tv = contaTv("tv-direto");
    const { contexto, encerrar, erros } = await novoContexto();
    try {
      await gravarSessao(contexto, tv);
      const p = await contexto.newPage();
      await p.goto(BASE + "/");
      await entrarNaTv(p);
      assert.equal(caminho(p), "/entrar");
      assert.deepEqual(await rota(p), { rota: "checklist-operacional", papel: "display_operator" });
      await p.waitForFunction(() => /1111/.test(document.body.innerText), null, { timeout: 90_000 });
      assert.equal(encerrar.length, 0); assert.deepEqual(erros, []);
    } finally { await contexto.close(); }
  });

  test("ATALHO '/?checklist' e fragmento '#/…': sempre vão ao sistema com a query/fragmento intactos", async () => {
    const tv = contaTv("tv-atalho");
    const { contexto } = await novoContexto();
    try {
      await gravarSessao(contexto, tv);
      const p = await contexto.newPage();
      await p.goto(BASE + "/?checklist=1");
      await naEscolhaDoChecklist(p);
      assert.equal(caminho(p), "/entrar?checklist=1");
      const semSessao = await (await novoContexto()).contexto.newPage();
      await semSessao.goto(BASE + "/?checklist=1");
      await semSessao.waitForFunction(() => document.querySelector("#login-screen") && !document.querySelector("#login-screen").hidden);
      assert.equal(caminho(semSessao), "/entrar?checklist=1", "mesmo sem sessão o atalho do Checklist leva ao login, não à landing");
      await semSessao.context().close();
    } finally { await contexto.close(); }
  });

  test("RECARREGAR (F5) no Modo TV: continua em /entrar, na área do Checklist, com a mesma sessão de contexto", async () => {
    const tv = contaTv("tv-f5");
    const { contexto, encerrar, erros } = await novoContexto();
    try {
      await gravarSessao(contexto, tv);
      const p = await contexto.newPage();
      await p.goto(BASE + "/");
      await entrarNaTv(p);
      await p.reload();
      await p.waitForFunction(() => document.querySelector("[data-ckm]") || document.querySelector("[data-cko]"), null, { timeout: 90_000 });
      assert.equal(caminho(p), "/entrar");
      assert.equal((await rota(p)).rota, "checklist-operacional");
      assert.equal(vivas(tv), 1, "não abriu uma segunda sessão de contexto");
      assert.equal(encerrar.length, 0); assert.deepEqual(erros, []);
    } finally { await contexto.close(); }
  });

  test("REINÍCIO DO NAVEGADOR (localStorage fica, sessionStorage some) abrindo '/': volta ao Checklist sem pedir login", async () => {
    const tv = contaTv("tv-reinicio");
    const a = await novoContexto();
    await gravarSessao(a.contexto, tv);
    const p1 = await a.contexto.newPage(); await p1.goto(BASE + "/"); await entrarNaTv(p1);
    const estado = await a.contexto.storageState();   // só cookies + localStorage, como num reinício
    await a.contexto.close();
    const b = await novoContexto({ estado });
    try {
      const p = await b.contexto.newPage();
      await p.goto(BASE + "/");
      await naEscolhaDoChecklist(p);
      assert.equal(caminho(p), "/entrar");
      assert.equal((await rota(p)).rota, "checklist-operacional");
      assert.equal(b.encerrar.length, 0); assert.deepEqual(b.erros, []);
    } finally { await b.contexto.close(); }
  });

  test("DESLIGADA POR MUITO TEMPO (contexto vencido no servidor + navegador reiniciado): reentra sozinha pela política normal e volta ao Checklist", async () => {
    const tv = contaTv("tv-desligada");
    const a = await novoContexto();
    await gravarSessao(a.contexto, tv);
    const p1 = await a.contexto.newPage(); await p1.goto(BASE + "/"); await entrarNaTv(p1);
    const estado = await a.contexto.storageState();
    await a.contexto.close();
    vencerContexto(tv);
    assert.equal(vivas(tv), 0);
    const b = await novoContexto({ estado });
    try {
      const p = await b.contexto.newPage();
      await p.goto(BASE + "/");
      await naEscolhaDoChecklist(p);
      assert.equal(caminho(p), "/entrar");
      assert.equal(vivas(tv), 1, "uma sessão de contexto nova, pela seleção normal");
      assert.equal(b.encerrar.length, 0); assert.deepEqual(b.erros, []);
    } finally { await b.contexto.close(); }
  });

  test("LOGIN DO SUPABASE VENCIDO enquanto desligada: '/' leva a /entrar, mostra o LOGIN (sem laço), apaga a sessão local; depois disso '/' mostra a landing", async () => {
    const tv = contaTv("tv-login-vencido");
    const a = await novoContexto();
    await gravarSessao(a.contexto, tv);
    const p1 = await a.contexto.newPage(); await p1.goto(BASE + "/"); await entrarNaTv(p1);
    const estado = await a.contexto.storageState();
    await a.contexto.close();
    USUARIOS.delete(tv.jwt);   // o Supabase deixa de reconhecer o token (refresh vencido/revogado)
    const sessoesAntes = totalSessoes(tv);
    const b = await novoContexto({ estado });
    try {
      const p = await b.contexto.newPage();
      await p.goto(BASE + "/");
      await p.waitForFunction(() => document.querySelector("#login-screen") && !document.querySelector("#login-screen").hidden, null, { timeout: 90_000 });
      await p.waitForTimeout(3000);   // tempo para um eventual laço aparecer
      assert.equal(caminho(p), "/entrar");
      assert.ok(b.encerrar.length <= 1, `encerramentos: ${b.encerrar.length}`);
      assert.equal(await p.evaluate((k) => localStorage.getItem(k), CHAVE), null, "a sessão inválida não ficou guardada");
      // a sessão de contexto de antes continua até vencer: sem JWT válido ninguém consegue usá-la nem encerrá-la
      assert.equal(totalSessoes(tv), sessoesAntes, "nenhuma sessão de contexto nova sem autenticação");
      await p.reload();
      await p.waitForFunction(() => !document.querySelector("#login-screen").hidden);
      assert.equal(caminho(p), "/entrar", "recarregar continua no login");
      await p.goto(BASE + "/");
      assert.equal(caminho(p), "/"); assert.ok(await naLanding(p));
    } finally { await b.contexto.close(); }
  });

  test("FALHA DE REDE e RECONEXÃO no Modo TV: sem rede não sai do Checklist nem derruba a sessão; com a rede de volta continua mostrando os pedidos", async () => {
    const tv = contaTv("tv-rede");
    const { contexto, encerrar, erros } = await novoContexto();
    try {
      await gravarSessao(contexto, tv);
      const p = await contexto.newPage();
      await p.goto(BASE + "/");
      await entrarNaTv(p);
      await contexto.setOffline(true);
      await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await p.waitForTimeout(6000);
      assert.equal(caminho(p), "/entrar");
      assert.ok(await p.evaluate(() => document.querySelector("#login-screen").hidden), "sem rede não mandou para o login");
      assert.notEqual(await p.evaluate((k) => localStorage.getItem(k), CHAVE), null, "sem rede não apagou a sessão");
      await contexto.setOffline(false);
      await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await p.waitForFunction(() => /1111/.test(document.body.innerText), null, { timeout: 90_000 });
      assert.equal((await rota(p)).rota, "checklist-operacional");
      assert.equal(vivas(tv), 1);
      assert.equal(encerrar.length, 0); assert.deepEqual(erros, []);
    } finally { await contexto.close(); }
  });
});
