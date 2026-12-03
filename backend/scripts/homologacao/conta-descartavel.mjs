// Conta DESCARTÁVEL para homologar a autenticação no projeto Supabase de TESTE — nunca em produção.
//
//   node --env-file=<.env.test-integracao> scripts/homologacao/conta-descartavel.mjs criar   <arquivo-local.json>
//   node --env-file=<.env.test-integracao> scripts/homologacao/conta-descartavel.mjs revogar  <arquivo-local.json>
//   node --env-file=<.env.test-integracao> scripts/homologacao/conta-descartavel.mjs remover  <arquivo-local.json>
//
// Trava: só roda se SUPABASE_URL for exatamente o projeto em HOMOLOGACAO_PROJETO_TESTE (ref) e diferente do de produção
// (HOMOLOGACAO_PROJETO_PRODUCAO, se informado). As senhas são geradas aqui e gravadas SÓ no arquivo local indicado (fora
// do repositório); nada de credencial vai para o console, para o Git ou para relatório.
//
// O que cria (tudo marcado "homologacao-site" e removido por `remover`):
//   - 2 empresas de teste (status "teste") com 1 unidade cada → a conta vê a tela de seleção de empresa;
//   - conta principal: senha PROVISÓRIA (força a troca obrigatória), perfil operacional único, vínculo com as 2 empresas
//     e acesso ao Painel Administrativo;
//   - conta "convidada" + um convite real de usuário (token com hash, e-mail cifrado), e o link no formato do e-mail do
//     Supabase (#t=…&access_token=…&refresh_token=…) para homologar o aceite sem enviar e-mail nenhum.
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import ws from "ws";
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const [comando, arquivo] = process.argv.slice(2);
if (!["criar", "revogar", "remover"].includes(comando) || !arquivo) {
  console.error("uso: conta-descartavel.mjs criar|revogar|remover <arquivo-local.json>");
  process.exit(2);
}
const url = String(process.env.SUPABASE_URL ?? "");
const ref = String(process.env.HOMOLOGACAO_PROJETO_TESTE ?? "");
const refProd = String(process.env.HOMOLOGACAO_PROJETO_PRODUCAO ?? "");
const host = (() => { try { return new URL(url).hostname; } catch { return ""; } })();
if (!ref || host !== `${ref}.supabase.co` || (refProd && host.startsWith(`${refProd}.`))) {
  console.error("RECUSADO: SUPABASE_URL não é o projeto de teste declarado em HOMOLOGACAO_PROJETO_TESTE.");
  process.exit(3);
}
const OPCOES = { auth: { persistSession: false, autoRefreshToken: false }, realtime: { transport: ws } };   // Node 20 sem WebSocket nativo
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, OPCOES);
const publico = () => createClient(url, process.env.SUPABASE_ANON_KEY, OPCOES);
const senha = () => `Hs-${randomBytes(12).toString("base64url")}-9a`;
const falhar = (onde, error) => { if (error) { console.error(`falha em ${onde}: ${error.message}`); process.exit(1); } };

async function criar() {
  if (existsSync(arquivo)) { console.error("o arquivo já existe: remova a conta anterior antes"); process.exit(1); }
  const tag = randomBytes(3).toString("hex");
  const reg = { tag, criadoEm: new Date().toISOString(), orgs: [], unidades: [], usuarios: [] };
  const salvar = () => writeFileSync(arquivo, JSON.stringify(reg, null, 2), { mode: 0o600 });
  salvar();

  for (const n of [1, 2]) {
    const { data: o, error } = await admin.from("organizacoes")
      .insert({ nome: `Homologação Site ${tag} — Empresa ${n}`, status: "teste", ativo: true, observacoes: "homologacao-site: descartável" })
      .select("id").single();
    falhar("organizacao", error); reg.orgs.push(o.id); salvar();
    const { data: u, error: eu } = await admin.from("unidades")
      .insert({ organizacao_id: o.id, nome: `Unidade ${n} (${tag})`, ativo: true, eh_teste: true, cidade: "Teresina", estado: "PI" })
      .select("id").single();
    falhar("unidade", eu); reg.unidades.push(u.id); salvar();
  }

  const principal = { email: `homolog-site-${tag}@exemplo.test`, senhaProvisoria: senha(), senhaDefinitiva: senha() };
  const { data: cu, error: ecu } = await admin.auth.admin.createUser({ email: principal.email, password: principal.senhaProvisoria, email_confirm: true, user_metadata: { nome: "Homologação Site" } });
  falhar("conta principal", ecu); principal.id = cu.user.id; reg.usuarios.push(cu.user.id); reg.principal = principal; salvar();
  falhar("perfil", (await admin.from("perfis").insert({ id: principal.id, nome: `Homologação Site ${tag}`, email: principal.email, ativo: true, senha_provisoria: true })).error);
  falhar("perfil operacional", (await admin.from("perfis_operacionais").insert({ id: principal.id, conta_id: principal.id, nome: `Homologação Site ${tag}`, ativo: true })).error);
  for (const orgId of reg.orgs) {
    falhar("vínculo empresa", (await admin.from("usuarios_organizacoes").insert({ usuario_id: principal.id, perfil_id: principal.id, organizacao_id: orgId, papel: "organization_admin", ativo: true })).error);
  }
  falhar("painel administrativo", (await admin.from("painel_administrativo_usuarios").insert({ usuario_id: principal.id, ativo: true, observacao: "homologacao-site: descartável" })).error);

  // Convite real: o MESMO formato que usuarios.convites.js grava; o link imita o e-mail do Supabase (nada é enviado).
  const convidado = { email: `homolog-convite-${tag}@exemplo.test`, senhaInicial: senha(), senhaNova: senha() };
  const { data: cc, error: ecc } = await admin.auth.admin.createUser({ email: convidado.email, password: convidado.senhaInicial, email_confirm: true });
  falhar("conta convidada", ecc); convidado.id = cc.user.id; reg.usuarios.push(cc.user.id); reg.convidado = convidado; salvar();
  try {
    const { gerarToken, hashToken } = await import("../../src/modules/notificacoes/notificacoes.basico.js");
    const seg = await import("../../src/modules/notificacoes/notificacoes.segredos.js");
    const { mascararEmail } = await import("../../src/modules/usuarios/usuarios.convites.js");
    if (!seg.segredosDisponiveis()) throw new Error("segredos de notificação ausentes no ambiente de teste");
    const token = gerarToken();
    const { data: cv, error: ecv } = await admin.from("usuarios_convites").insert({
      token_hash: hashToken(token), organizacao_id: reg.orgs[0], unidade_alvo_id: null, papel: "viewer", nome: "Convidado Homologação",
      email_hmac: seg.hmacEmail(convidado.email), email_cifrado: seg.cifrarEmail(convidado.email), email_mascarado: mascararEmail(convidado.email),
      chave_versao: seg.VERSAO_CHAVE_ATUAL, criado_por: principal.id, expira_em: new Date(Date.now() + 3_600_000).toISOString(),
    }).select("id").single();
    falhar("convite", ecv); reg.conviteId = cv.id;
    const { data: s, error: es } = await publico().auth.signInWithPassword({ email: convidado.email, password: convidado.senhaInicial });
    falhar("sessão do convidado", es);
    convidado.linkConvite = `/convite-usuario.html#t=${token}&access_token=${s.session.access_token}&refresh_token=${s.session.refresh_token}`;
  } catch (e) {
    reg.conviteIndisponivel = e.message;
  }
  salvar();
  console.log(`criado: tag ${tag}, 2 empresas, conta principal (senha provisória), conta convidada${reg.conviteIndisponivel ? " (convite indisponível: " + reg.conviteIndisponivel + ")" : " + convite"}. Credenciais só em arquivo local.`);
}

async function revogar() {
  const reg = JSON.parse(readFileSync(arquivo, "utf8"));
  // Revoga TODAS as sessões da conta principal no Auth (refresh tokens deixam de valer; o access token é recusado pelo getUser).
  const { data, error } = await publico().auth.signInWithPassword({ email: reg.principal.email, password: reg.principal.senhaDefinitiva });
  falhar("login para revogar", error);
  const { error: e2 } = await admin.auth.admin.signOut(data.session.access_token, "global");
  falhar("revogação global", e2);
  console.log("sessões da conta principal revogadas (global).");
}

/** Reconstrói o registro de uma conta descartável pela TAG (se o arquivo local se perdeu). Só casa o padrão exato
 *  criado por este script: e-mails homolog-*-<tag>@exemplo.test e empresas "Homologação Site <tag> — Empresa N". */
async function registroPorTag(tag) {
  if (!/^[0-9a-f]{6}$/.test(tag)) throw new Error("tag inválida");
  const usuarios = [];
  for (let pagina = 1; pagina < 50; pagina++) {
    const { data } = await admin.auth.admin.listUsers({ page: pagina, perPage: 200 });
    const lista = data?.users ?? [];
    for (const u of lista) if (new RegExp(`^homolog-[a-z]+-${tag}@exemplo\\.test$`).test(u.email ?? "")) usuarios.push(u.id);
    if (lista.length < 200) break;
  }
  const { data: orgs } = await admin.from("organizacoes").select("id, nome").like("nome", `Homologação Site ${tag} — Empresa %`);
  return { tag, usuarios, orgs: (orgs ?? []).map((o) => o.id) };
}

async function remover() {
  const reg = arquivo.startsWith("tag:") ? await registroPorTag(arquivo.slice(4)) : JSON.parse(readFileSync(arquivo, "utf8"));
  if (arquivo.startsWith("tag:")) console.log(`encontrado pela tag: ${reg.usuarios.length} conta(s), ${reg.orgs.length} empresa(s)`);
  const r = [];
  if (reg.conviteId) r.push(["convite", await admin.from("usuarios_convites").delete().eq("id", reg.conviteId)]);
  for (const u of reg.usuarios) {
    r.push(["sessões de contexto", await admin.from("sessoes_contexto").delete().eq("usuario_id", u)]);
    r.push(["painel", await admin.from("painel_administrativo_usuarios").delete().eq("usuario_id", u)]);
    r.push(["vínculos unidade", await admin.from("usuarios_unidades").delete().eq("usuario_id", u)]);
    r.push(["vínculos empresa", await admin.from("usuarios_organizacoes").delete().eq("usuario_id", u)]);
    r.push(["perfis operacionais", await admin.from("perfis_operacionais").delete().eq("conta_id", u)]);
    r.push(["perfil", await admin.from("perfis").delete().eq("id", u)]);
    const { error } = await admin.auth.admin.deleteUser(u);
    r.push(["conta Auth", { error }]);
  }
  for (const o of reg.orgs) {
    r.push(["unidades", await admin.from("unidades").delete().eq("organizacao_id", o)]);
    r.push(["empresa", await admin.from("organizacoes").delete().eq("id", o)]);
  }
  const falhas = r.filter(([, x]) => x?.error).map(([n, x]) => `${n}: ${x.error.message}`);
  if (!arquivo.startsWith("tag:")) writeFileSync(arquivo,JSON.stringify({ tag: reg.tag, removidoEm: new Date().toISOString(), falhas }, null, 2));
  console.log(falhas.length ? `remoção com pendências:\n${falhas.join("\n")}` : `removido: tag ${reg.tag} (contas, vínculos, empresas, unidades e convite). Credenciais apagadas do arquivo local.`);
}

await ({ criar, revogar, remover })[comando]();
