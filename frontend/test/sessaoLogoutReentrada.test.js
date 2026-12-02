// Laço do logout (homologação 02/12): com a sessão recusada pelo servidor, logout() chamava POST /sessao/encerrar, o 401
// disparava app:sessao-expirada, o tratador chamava logout() de novo… — medido: 69–70 chamadas com sessão revogada e um
// laço SEM FIM depois da troca obrigatória de senha (o Admin API encerra todas as sessões da conta).
// Usa o sessao.js REAL com fetch/Supabase/DOM falsos.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const eventos = [];
globalThis.document = { dispatchEvent: (e) => { eventos.push(e.type); return true; }, addEventListener() {}, querySelector: () => null };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.window = globalThis;
const armazenamento = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear() }; };
globalThis.localStorage = armazenamento();
globalThis.sessionStorage = armazenamento();

let sessaoAtual = null;   // o que o supabase-js "tem guardado"
const logins = [];
globalThis.window.supabase = {
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: sessaoAtual } }),
      signOut: async () => { sessaoAtual = null; return { error: null }; },
      signInWithPassword: async ({ email, password }) => { logins.push({ email, password }); sessaoAtual = { access_token: "novo.token.ok", user: { id: "u1" } }; return { data: { session: sessaoAtual }, error: null }; },
    },
  }),
};

const chamadas = [];
let respostas = {};   // caminho -> status
const resp = (status, corpo = {}) => ({ status, ok: status >= 200 && status < 300, statusText: String(status), json: async () => corpo });
globalThis.fetch = async (url, opcoes = {}) => {
  const u = String(url);
  if (u.includes("/api/config")) return resp(200, { supabaseUrl: "https://x.example", supabaseAnonKey: "anon" });
  chamadas.push({ u, auth: opcoes.headers?.Authorization ?? null });
  const chave = Object.keys(respostas).find((k) => u.includes(k));
  const st = chave ? respostas[chave] : 401;
  return resp(st, st === 200 ? { data: { id: "u1", email: "a@exemplo.test", senhaProvisoria: false } } : { error: "Sessão inválida ou expirada." });
};

const sessao = await import("../src/sessao.js");
const { state } = await import("../src/state.js");

beforeEach(() => { eventos.length = 0; chamadas.length = 0; logins.length = 0; respostas = {}; });

test("logout com a sessão recusada pelo servidor: UMA chamada de encerramento e nenhum aviso de sessão expirada", async () => {
  sessaoAtual = { access_token: "revogado.mas.guardado", user: { id: "u1" } };
  await sessao.logout();
  assert.equal(chamadas.filter((c) => c.u.includes("/sessao/encerrar")).length, 1);
  assert.ok(!eventos.includes("app:sessao-expirada"), `eventos: ${eventos.join(",")}`);
  assert.ok(eventos.includes("app:logout"));
  assert.equal(sessaoAtual, null);
});

test("logout sem Access Token não chama a API", async () => {
  sessaoAtual = null;
  await sessao.logout();
  assert.equal(chamadas.length, 0);
  assert.ok(!eventos.includes("app:sessao-expirada"));
});

test("fora do logout, um 401 continua avisando app:sessao-expirada (o resto do sistema não muda)", async () => {
  sessaoAtual = { access_token: "a.b.c", user: { id: "u1" } };
  await assert.rejects(sessao.carregarIdentidade());
  assert.ok(eventos.includes("app:sessao-expirada"));
});

test("troca obrigatória de senha: entra de novo com a senha nova antes de recarregar a identidade", async () => {
  sessaoAtual = { access_token: "a.b.c", user: { id: "u1" } };
  state.sessao.usuario = { id: "u1", email: "a@exemplo.test", senhaProvisoria: true };
  respostas = { "/sessao/senha": 200, "/api/v1/me": 200 };
  await sessao.definirNovaSenha("NovaSenha123");
  assert.deepEqual(logins, [{ email: "a@exemplo.test", password: "NovaSenha123" }]);
  const me = chamadas.find((c) => c.u.includes("/api/v1/me"));
  assert.equal(me.auth, "Bearer novo.token.ok", "o /me já usa a sessão nova");
  assert.equal(state.sessao.usuario.senhaProvisoria, false);
  assert.ok(!eventos.includes("app:sessao-expirada"));
});

test("o tratador de app:sessao-expirada em app.js tem trava de reentrada", () => {
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  assert.match(app, /let encerrandoSessao = false;\s*document\.addEventListener\("app:sessao-expirada", async \(\) => \{\s*if \(encerrandoSessao\) return;/);
});
