// Encaminhamento da landing ("/") para o sistema ("/entrar"): roda o arquivo REAL (frontend/site/encaminhamento.js)
// num contexto vm com location/localStorage falsos. Cobre os cenários de sessão pedidos na homologação:
// ausente, corrompida, inválida (formato), expirada (access vencido + refresh), ativa, além de ?site, QR das fichas e
// atalhos do Financeiro v2. A validação de verdade (revogada/expirada no servidor) é do sistema em /entrar.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const CODIGO = readFileSync(new URL("../site/encaminhamento.js", import.meta.url), "utf8");
const SISTEMA = readFileSync(new URL("../index.html", import.meta.url), "utf8");

function storage(itens = {}) {
  const chaves = Object.keys(itens);
  return { length: chaves.length, key: (i) => chaves[i] ?? null, getItem: (k) => (k in itens ? itens[k] : null) };
}
const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.assinatura";
const sessao = (extra = {}) => JSON.stringify({
  access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
  refresh_token: "r-123", user: { id: "11111111-1111-4111-8111-111111111111" }, ...extra,
});

/** Executa o script como o navegador executaria; devolve para onde ele mandou (ou null). */
function rodar({ search = "", hash = "", pathname = "/", itens = {}, semStorage = false } = {}) {
  let destino = null;
  const atributos = {};
  const janela = {
    location: { pathname, search, hash, replace: (u) => { destino = u; } },
    document: { documentElement: { setAttribute: (k, v) => { atributos[k] = v; } } },
  };
  if (semStorage) Object.defineProperty(janela, "localStorage", { get() { throw new Error("SecurityError"); } });
  else janela.localStorage = storage(itens);
  vm.runInNewContext(CODIGO, janela);
  return { destino, escondeu: "data-encaminhando" in atributos, api: janela.CrescerEncaminhamento };
}

test("sem sessão: fica na landing", () => {
  assert.equal(rodar().destino, null);
});

test("sessão ativa: vai direto ao sistema e esconde a landing antes da pintura", () => {
  const r = rodar({ itens: { "sb-wiqqsxnysbzhcrzrrean-auth-token": sessao() } });
  assert.equal(r.destino, "/entrar");
  assert.equal(r.escondeu, true);
});

test("access token vencido mas com refresh token (TV que ficou desligada): vai ao sistema, que renova ou pede login", () => {
  const r = rodar({ itens: { "sb-abc-auth-token": sessao({ expires_at: Math.floor(Date.now() / 1000) - 86400 * 3 }) } });
  assert.equal(r.destino, "/entrar");
});

test("sessão corrompida ou sem formato de sessão: fica na landing", () => {
  for (const valor of ["{nao-e-json", "null", "\"texto\"", JSON.stringify({ access_token: jwt }), sessao({ refresh_token: "" }),
    sessao({ access_token: "sem-pontos" }), sessao({ user: null })]) {
    assert.equal(rodar({ itens: { "sb-abc-auth-token": valor } }).destino, null, valor);
  }
});

test("chaves parecidas que não são a sessão (PKCE, outros apps) não contam", () => {
  assert.equal(rodar({ itens: { "sb-abc-auth-token-code-verifier": sessao(), "crescer:tema": "escuro", "auth-token": sessao() } }).destino, null);
});

test("formato antigo do supabase-js (currentSession) é reconhecido", () => {
  assert.equal(rodar({ itens: { "sb-abc-auth-token": JSON.stringify({ currentSession: JSON.parse(sessao()) }) } }).destino, "/entrar");
});

test("?site mostra a landing mesmo logado", () => {
  assert.equal(rodar({ search: "?site", itens: { "sb-abc-auth-token": sessao() } }).destino, null);
  assert.equal(rodar({ search: "?utm_source=x&site=1", itens: { "sb-abc-auth-token": sessao() } }).destino, null);
});

test("QR impresso das fichas (?ficha=) e atalhos do Financeiro v2 (?setor=) vão ao sistema com a query intacta, logado ou não", () => {
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  assert.equal(rodar({ search: `?ficha=${id}` }).destino, `/entrar?ficha=${id}`);
  assert.equal(rodar({ search: "?setor=operacional" }).destino, "/entrar?setor=operacional");
  assert.equal(rodar({ search: "?setor=escolher", itens: { "sb-abc-auth-token": sessao() } }).destino, "/entrar?setor=escolher");
  assert.equal(rodar({ search: "?checklist=demonstracao", hash: "#x" }).destino, "/entrar?checklist=demonstracao#x");
});

test("favoritos do Painel Administrativo (#/painel-adm/…) vão ao sistema mesmo sem sessão; âncoras da landing não", () => {
  assert.equal(rodar({ hash: "#/painel-adm/nucleo-mentorados" }).destino, "/entrar#/painel-adm/nucleo-mentorados");
  assert.equal(rodar({ hash: "#metodologia" }).destino, null);
});

test("UTM e fragmento acompanham o encaminhamento de quem está logado", () => {
  assert.equal(rodar({ search: "?utm_source=insta", hash: "#tecnologia", itens: { "sb-abc-auth-token": sessao() } }).destino, "/entrar?utm_source=insta#tecnologia");
});

test("fora de '/' nunca redireciona (sem laço possível)", () => {
  assert.equal(rodar({ pathname: "/entrar", itens: { "sb-abc-auth-token": sessao() } }).destino, null);
});

test("navegador sem localStorage (bloqueado): fica na landing sem erro", () => {
  assert.equal(rodar({ semStorage: true }).destino, null);
});

test("o sistema (/entrar) não carrega o encaminhamento: não há volta para '/'", () => {
  assert.doesNotMatch(SISTEMA, /encaminhamento\.js/);
  assert.doesNotMatch(SISTEMA, /location\.(replace|assign)\(\s*["']\/["']/);
});
