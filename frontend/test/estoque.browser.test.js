// Estoque 2.0 no APP REAL, em navegador real, com API FALSA e dados SINTÉTICOS (mesma técnica de produtosCmv2.browser).
// Percorre o assistente: ativar → inventário inicial (cego) → contar / zero confirmado / não contado → revisão →
// aprovar → saldos → entrada → movimentações → prévia de CMV real. Sem Playwright o teste é PULADO.
//   CHECKLIST_PLAYWRIGHT_PATH=<...>/node_modules/playwright node --test frontend/test/estoque.browser.test.js
//   EST_SHOTS=<pasta> grava capturas desktop e mobile.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve, sep, extname } from "node:path";
import { fileURLToPath } from "node:url";

let chromium;
try { ({ chromium } = createRequire(import.meta.url)(process.env.CHECKLIST_PLAYWRIGHT_PATH || "playwright")); } catch { /* pulado */ }
const PULAR = !chromium && "Configure CHECKLIST_PLAYWRIGHT_PATH (Playwright) para rodar no navegador";
const RAIZ = resolve(fileURLToPath(new URL("..", import.meta.url)));
const UND = { id: "00000000-0000-4000-8000-0000000000c1", nome: "Loja Piloto" };
const CONTA = "00000000-0000-4000-8000-0000000000a1";
const MIME = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".html": "text/html; charset=utf-8", ".json": "application/json" };
const EST = ["estoque.ver", "estoque.movimentar", "estoque.inventariar", "estoque.aprovar", "estoque.configurar"];
const PAPEIS = {
  gestor: { papelRotulo: "Gerente", permissoes: ["dashboard.ver", "produtos.ver", "insumos.ver", "cmv.ver", ...EST] },
  viewer: { papelRotulo: "Consulta", permissoes: ["dashboard.ver", "produtos.ver", "insumos.ver", "estoque.ver"] },
};
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const INSUMOS = [
  { id: id(101), nome: "Leite integral", unidade: "l" }, { id: id(102), nome: "Açúcar", unidade: "kg" },
  { id: id(103), nome: "Copo 300 ml", unidade: "un" }, { id: id(104), nome: "Morango", unidade: "kg" },
];
const CUSTO = { [id(101)]: 5.2, [id(102)]: 4.8, [id(103)]: 0.35, [id(104)]: 18 };

function estadoInicial() { return { cfg: null, locais: [], inv: null, invs: [], saldo: new Map(), movs: [], seq: 0, chaves: new Set() }; }
const UND_B = { id: "00000000-0000-4000-8000-0000000000c2", nome: "Loja Dois" };
const api = { und: UND, falhar: null, chamadas: [], corpos: [], papel: "gestor", modulos: ["dashboard", "products_cmv", "ingredients", "inventory_v2"], e: estadoInicial() };
let servidor; let base; let browser;
const json = (res, status, corpo) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(corpo)); };
const lerCorpo = (req) => new Promise((ok) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { try { ok(b ? JSON.parse(b) : null); } catch { ok(null); } }); });

function resumo(e) {
  const etapa = !e.cfg ? 0 : e.cfg.saldo ? 7 : e.inv?.status === "em_revisao" ? 5 : e.inv ? 4 : 3;
  const tit = ["Ativar o estoque na unidade", "Cadastrar os locais de armazenamento", "Conferir insumos e unidades de medida", "Abrir o inventário inicial", "Contar (zero confirmado ≠ não contado)", "Revisar e aprovar: o saldo passa a valer", "Registrar entradas, perdas e transferências"];
  return { ativado: !!e.cfg, saldo_disponivel: !!e.cfg?.saldo, saldo_disponivel_desde: e.cfg?.saldo ?? null, permite_negativo: false, baixa_por_vendas: false, locais: e.locais,
    inventario_aberto: e.inv && ["em_contagem", "em_revisao"].includes(e.inv.status) ? { id: e.inv.id, tipo: "inicial", status: e.inv.status, versao: e.inv.versao } : null,
    onboarding: tit.map((t, i) => ({ n: i + 1, titulo: t, concluida: i + 1 <= etapa || (i === 6 && !!e.cfg?.saldo) })) };
}
function saldos(e, valores) {
  const itens = INSUMOS.map((i) => {
    const s = e.saldo.get(i.id);
    const disp = !!e.cfg?.saldo;
    const it = { insumo_id: i.id, nome: i.nome, unidade: i.unidade, tipo: i.unidade === "un" ? "embalagem" : "insumo", situacao: !disp ? "indisponivel" : s == null ? "nao_inventariado" : s <= 1 ? "abaixo_minimo" : "ok",
      quantidade: disp ? (s ?? null) : null, minimo: 1, por_local: disp && s != null ? [{ local_id: e.locais[0].id, quantidade: s }] : [] };
    if (valores) Object.assign(it, { custo_medio: s != null ? CUSTO[i.id] : null, custo_pendente: false, valor: disp && s != null ? Math.round(s * CUSTO[i.id] * 100) / 100 : null });
    return it;
  });
  const t = { insumos: itens.length, inventariados: itens.filter((i) => ["ok", "abaixo_minimo"].includes(i.situacao)).length, abaixo_minimo: itens.filter((i) => i.situacao === "abaixo_minimo").length };
  if (valores) Object.assign(t, { valor_estoque: itens.reduce((a, i) => a + (i.valor ?? 0), 0), valor_incompleto: false });
  return { saldo_disponivel: !!e.cfg?.saldo, itens, totais: t };
}
function invResp(e, valores) {
  const inv = e.inv; const oculto = inv.cega && inv.status === "em_contagem";
  const itens = inv.itens.map((i) => ({ ...i, saldo_sistema: oculto ? null : 0, divergencia: oculto || i.quantidade_contada == null ? null : i.quantidade_contada, saldo_oculto: oculto, ...(valores ? { custo_unitario: null } : {}) }));
  const r = { total: itens.length, contados: 0, zero_confirmado: 0, nao_contados: 0, recontagem: 0, com_divergencia: 0 };
  for (const i of itens) { if (i.situacao === "contado") r.contados++; else if (i.situacao === "zero_confirmado") r.zero_confirmado++; else if (i.situacao === "recontagem") r.recontagem++; else r.nao_contados++; }
  r.progresso_pct = Math.round(((r.contados + r.zero_confirmado) / r.total) * 100);
  return { inventario: { id: inv.id, tipo: "inicial", status: inv.status, contagem_cega: inv.cega, versao: inv.versao, created_at: "2026-11-30T10:00:00Z" }, itens, resumo: r };
}

before(async () => {
  if (PULAR) return;
  servidor = createServer(async (req, res) => {
    const u = new URL(req.url, "http://x"); const c = u.pathname; let m;
    if (c === "/api/config") return json(res, 200, { supabaseUrl: "http://127.0.0.1:9", supabaseAnonKey: "x" });
    if (c.startsWith("/api/v1/")) {
      const corpo = req.method === "GET" ? null : await lerCorpo(req);
      // queda de conexão simulada: a requisição morre sem resposta (o navegador vê falha de rede, não um status)
      if (api.falhar && api.falhar(req.method, c, corpo)) { req.socket.destroy(); return; }
      api.chamadas.push(`${req.method} ${c}`); if (corpo) api.corpos.push({ chamada: `${req.method} ${c}`, corpo });
      const papel = PAPEIS[api.papel]; const e = api.e; const valores = papel.permissoes.includes("cmv.ver");
      const ctx = () => ({ contextToken: "ctx", expiraEm: new Date(Date.now() + 8 * 3600e3).toISOString(), sessionId: "s", perfil: { id: CONTA, nome: "Conta" },
        empresa: { id: "org", nome: "Empresa Sintética", logoUrl: null, status: "ativa" }, unidade: api.und, papel: api.papel, papelRotulo: papel.papelRotulo, permissoes: papel.permissoes, modulos: api.modulos, impersonando: false });
      if (c === "/api/v1/me") return json(res, 200, { data: { id: CONTA, email: "conta@exemplo.test", nome: "Gestor", superadmin: false, painelAdministrativo: false, senhaProvisoria: false } });
      if (c === "/api/v1/sessao/perfis") return json(res, 200, { data: [{ id: CONTA, nome: "Gestor", ativo: true, temPin: false }] });
      if (c === "/api/v1/sessao/acessos") return json(res, 200, { data: { superadmin: false, painelAdministrativo: false, opcoes: [{ organizacaoId: "org", unidadeId: api.und.id, empresaNome: "Empresa Sintética", unidadeNome: api.und.nome, papel: api.papel, papelRotulo: papel.papelRotulo, acessivel: true, empresaStatus: "ativa" }] } });
      if (c === "/api/v1/sessao/selecionar") return json(res, 201, { data: ctx() });
      if (c === "/api/v1/sessao/atual") return json(res, 200, { data: ctx() });
      if (c === "/api/v1/sessao/unidades") return json(res, 200, { data: { unidades: [UND] } });
      if (c === "/api/v1/realtime/credencial") return json(res, 200, { data: { topicos: [], expiraEm: new Date(Date.now() + 300e3).toISOString(), validadeS: 300 } });
      // ---- estoque
      if (c === "/api/v1/estoque/resumo") return json(res, 200, { data: resumo(e) });
      if (c === "/api/v1/estoque/saldos") return json(res, 200, { data: saldos(e, valores) });
      if (c === "/api/v1/estoque/ativar") {
        e.cfg = { saldo: null }; e.locais = corpo.locais.map((l, i) => ({ id: id(201 + i), nome: l.nome, tipo: l.tipo, ativo: true, ordem: i }));
        return json(res, 201, { data: { locais: e.locais.length } });
      }
      if (c === "/api/v1/estoque/inventarios" && req.method === "POST") {
        if (e.inv && ["em_contagem", "em_revisao"].includes(e.inv.status)) return json(res, 409, { error: "Já há um inventário aberto nesta unidade. Retome-o ou cancele-o." });
        e.inv = { id: id(301), status: "em_contagem", cega: corpo.contagem_cega !== false, versao: 1,
          itens: INSUMOS.map((i, k) => ({ id: id(401 + k), insumo_id: i.id, local_id: e.locais[0].id, unidade_medida: i.unidade, situacao: "nao_contado", quantidade_contada: null, contagens: [] })) };
        e.invs = [{ id: e.inv.id, tipo: "inicial", status: "em_contagem", contagem_cega: e.inv.cega, created_at: "2026-11-30T10:00:00Z", criado_por_nome: "Gestor", versao: 1 }];
        return json(res, 201, { data: { id: e.inv.id, versao: 1 } });
      }
      if (c === "/api/v1/estoque/inventarios") return json(res, 200, { data: e.invs.map((i) => ({ ...i, status: e.inv?.id === i.id ? e.inv.status : i.status })) });
      if ((m = c.match(/^\/api\/v1\/estoque\/inventarios\/([^/]+)$/))) return json(res, 200, { data: invResp(e, valores) });
      if ((m = c.match(/^\/api\/v1\/estoque\/inventarios\/([^/]+)\/itens\/([^/]+)\/contagem$/))) {
        const it = e.inv.itens.find((i) => i.id === m[2]);
        const conv = corpo.unidade === "ml" && it.unidade_medida === "l" ? 0.001 : corpo.unidade === "g" && it.unidade_medida === "kg" ? 0.001 : 1;
        it.situacao = corpo.zero_confirmado ? "zero_confirmado" : "contado";
        it.quantidade_contada = corpo.zero_confirmado ? 0 : Number(String(corpo.quantidade).replace(",", ".")) * conv;
        it.contagens.push({ q: it.quantidade_contada }); // a contagem não muda a versão do inventário (igual a fn_inventario_contar)
        return json(res, 200, { data: { id: it.id, situacao: it.situacao, quantidade_contada: it.quantidade_contada } });
      }
      if ((m = c.match(/^\/api\/v1\/estoque\/inventarios\/([^/]+)\/revisao$/))) { e.inv.status = "em_revisao"; e.inv.versao++; return json(res, 200, { data: { status: "em_revisao", versao: e.inv.versao } }); }
      if ((m = c.match(/^\/api\/v1\/estoque\/inventarios\/([^/]+)\/recontagem$/))) {
        for (const it of e.inv.itens) if (corpo.itens.includes(it.id)) Object.assign(it, { situacao: "recontagem", quantidade_contada: null, motivo_recontagem: corpo.motivo });
        e.inv.versao++; return json(res, 200, { data: { itens: corpo.itens.length } });
      }
      if ((m = c.match(/^\/api\/v1\/estoque\/movimentacoes\/([^/]+)\/estorno$/))) {
        if (e.chaves.has(corpo.chave)) return json(res, 201, { data: { id: "repetido" } });
        e.chaves.add(corpo.chave);
        const o = e.movs.find((x) => x.id === m[1]);
        const novo = (e.saldo.get(o.insumo_id) ?? 0) - o.quantidade;
        if (novo < 0) { e.chaves.delete(corpo.chave); return json(res, 422, { error: "O saldo ficaria negativo. Confira a quantidade ou registre a entrada antes.", details: { codigo: "ESTOQUE_NEGATIVO" } }); }
        o.estornada = true; e.saldo.set(o.insumo_id, novo);
        e.movs.push({ ...o, id: id(500 + ++e.seq), seq: e.seq, tipo: "estorno", quantidade: -o.quantidade, saldo_apos: novo, justificativa: corpo.justificativa, estorno_de: o.id, estornada: false });
        return json(res, 201, { data: { id: id(500 + e.seq) } });
      }
      if ((m = c.match(/^\/api\/v1\/estoque\/inventarios\/([^/]+)\/aprovar$/))) {
        if (corpo.versao !== e.inv.versao) return json(res, 409, { error: "Alguém alterou este inventário. Recarregue para ver a versão atual." });
        e.inv.status = "aprovado"; e.cfg.saldo = "2026-11-30T12:00:00Z";
        for (const it of e.inv.itens) if (it.situacao !== "nao_contado") {
          e.saldo.set(it.insumo_id, it.quantidade_contada);
          e.movs.push({ id: id(500 + ++e.seq), seq: e.seq, tipo: "inventario_inicial", insumo_id: it.insumo_id, local_id: it.local_id, quantidade: it.quantidade_contada, unidade_medida: it.unidade_medida, saldo_apos: it.quantidade_contada, custo_total: null, responsavel_nome: "Gestor", data_evento: "2026-11-30T12:00:00Z", justificativa: null, estorno_de: null, estornada: false });
        }
        return json(res, 200, { data: { aplicados: e.movs.length } });
      }
      if (c === "/api/v1/estoque/movimentacoes" && req.method === "POST") {
        if (e.chaves.has(corpo.chave)) return json(res, 201, { data: { id: "repetido", saldo_apos: e.saldo.get(corpo.insumo_id) } }); // idempotente
        e.chaves.add(corpo.chave);
        const ins = INSUMOS.find((i) => i.id === corpo.insumo_id);
        const q = Number(String(corpo.quantidade).replace(",", "."));
        const sinal = ["perda", "vencimento", "consumo_interno"].includes(corpo.tipo) ? -1 : 1;
        const novo = (e.saldo.get(ins.id) ?? 0) + sinal * q;
        if (novo < 0) return json(res, 422, { error: "O saldo ficaria negativo. Confira a quantidade ou registre a entrada antes.", details: { codigo: "ESTOQUE_NEGATIVO" } });
        e.saldo.set(ins.id, novo);
        e.movs.push({ id: id(500 + ++e.seq), seq: e.seq, tipo: corpo.tipo, insumo_id: ins.id, local_id: corpo.local_id, quantidade: sinal * q, unidade_medida: ins.unidade, saldo_apos: novo,
          custo_total: corpo.custo_unitario ? q * Number(String(corpo.custo_unitario).replace(",", ".")) : null, responsavel_nome: "Gestor", data_evento: "2026-11-30T13:00:00Z", justificativa: corpo.justificativa ?? null, estorno_de: null, estornada: false });
        return json(res, 201, { data: { id: id(500 + e.seq), saldo_apos: novo } });
      }
      if (c === "/api/v1/estoque/movimentacoes") return json(res, 200, { data: { itens: [...e.movs].reverse().map((x) => (valores ? x : (({ custo_total, ...r }) => r)(x))), pagina: 1, limite: 50 } });
      if (c === "/api/v1/estoque/fornecedores") return json(res, 200, { data: [{ id: id(601), nome: "Laticínios Exemplo", tipo: "outros", cnpj: null, ativo: true }] });
      if (c === "/api/v1/estoque/fechamentos" && req.method === "GET") return json(res, 200, { data: [] });
      if (c === "/api/v1/estoque/cmv-real") return json(res, 200, { data: { periodo_inicio: u.searchParams.get("inicio"), periodo_fim: u.searchParams.get("fim"), estoque_inicial_valor: 120, compras_valor: 340.5, outras_entradas_valor: 0, consumo_valor: 0, perdas_valor: 12, ajustes_valor: 0, estoque_final_valor: 98.3, cmv_real: 362.2, diferenca_conferencia: 350.2, incompleto: true, motivos_incompleto: ["baixa por vendas desligada: consumo não registrado no razão"], itens: [] } });
      if (c === "/api/v1/estoque/conciliacao") return json(res, 200, { data: { consistente: true, divergencias: [] } });
      return json(res, 200, { data: [] });
    }
    const arq = resolve(RAIZ, "." + (c === "/" ? "/index.html" : c));
    if (!arq.startsWith(RAIZ + sep)) { res.writeHead(403).end(); return; }
    try { res.setHeader("Content-Type", MIME[extname(arq)] ?? "application/octet-stream"); res.end(readFileSync(arq)); } catch { res.writeHead(404).end(); }
  });
  await new Promise((r) => servidor.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${servidor.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHECKLIST_BROWSER_CHANNEL ? { channel: process.env.CHECKLIST_BROWSER_CHANNEL } : {}) });
});
after(async () => { await browser?.close(); if (servidor) await new Promise((r) => servidor.close(r)); });

async function abrirApp(viewport = { width: 1440, height: 900 }) {
  const contexto = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await contexto.route((url) => url.origin !== base, (r) => r.fulfill({ status: 200, contentType: "text/javascript", body: "" }));
  const pagina = await contexto.newPage();
  const erros = []; pagina.on("pageerror", (e) => erros.push(e.message));
  pagina.on("dialog", (d) => { erros.push("diálogo nativo: " + d.message()); d.dismiss(); });
  await pagina.addInitScript(({ conta }) => {
    window.__sessaoSupabase = { access_token: "jwt", user: { id: conta, email: "conta@exemplo.test" } };
    const canal = { on() { return canal; }, subscribe(cb) { try { cb?.("SUBSCRIBED"); } catch { /* */ } return canal; }, unsubscribe() {}, send() {} };
    window.supabase = { createClient: () => ({ auth: { getSession: async () => ({ data: { session: window.__sessaoSupabase } }), signOut: async () => ({ error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), getUser: async () => ({ data: { user: window.__sessaoSupabase.user } }) }, realtime: { setAuth() {}, connect() {}, disconnect() {} }, channel: () => canal, removeChannel: async () => {} }) };
  }, { conta: CONTA });
  await pagina.goto(base + "/");
  await pagina.waitForFunction(() => !document.querySelector("#app")?.hidden && document.querySelector("#menu li[data-rota]"));
  return { pagina, contexto, erros };
}
const SHOTS = process.env.EST_SHOTS;
const foto = async (pagina, nome) => { if (SHOTS) { await pagina.waitForTimeout(300); await pagina.screenshot({ path: resolve(SHOTS, nome + ".png"), fullPage: true }); } };
const pronto = (pagina) => pagina.waitForFunction(() => { const c = document.querySelector("#est-conteudo"); return c && c.firstElementChild && !c.querySelector(".c2-esqueleto"); });
const abrirEstoque = async (pagina) => { await pagina.click('#menu li[data-rota="estoque"]'); await pagina.waitForSelector("#est"); await pronto(pagina); };
const aba = async (pagina, a) => { await pagina.click(`.c2-nav-item[data-aba="${a}"]`); await pronto(pagina); };
const texto = (pagina) => pagina.evaluate(() => document.querySelector("#est-conteudo").innerText);

describe("Estoque 2.0 no navegador (dados sintéticos)", { skip: PULAR }, () => {
  test("sem o módulo inventory_v2: o item Estoque segue 'em construção' e nenhuma rota de estoque é chamada", async () => {
    const antes = api.modulos; api.modulos = ["dashboard", "products_cmv", "ingredients", "inventory"]; api.chamadas = [];
    const { pagina, contexto, erros } = await abrirApp();
    try {
      await pagina.click('#menu li[data-rota="estoque"]'); await pagina.waitForTimeout(400);
      assert.equal(await pagina.$("#est"), null);
      assert.equal(await pagina.locator('#menu li[data-rota="estoque"] .m-tag').count(), 1, "sem o piloto, segue 'em breve'");
      assert.ok(!api.chamadas.some((x) => x.includes("/estoque")), api.chamadas.join("\n"));
      assert.deepEqual(erros, []);
    } finally { api.modulos = antes; await contexto.close(); }
  });

  test("assistente completo: ativar → inventário inicial cego → contar → revisão → aprovar → saldos → entrada → CMV real", async () => {
    api.e = estadoInicial(); api.papel = "gestor"; api.chamadas = []; api.corpos = [];
    const { pagina, contexto, erros } = await abrirApp();
    try {
      await abrirEstoque(pagina);
      assert.equal(await pagina.locator('#menu li[data-rota="estoque"] .m-tag').count(), 0, "com o piloto, sem selo 'em breve'");
      let t = await texto(pagina);
      assert.match(t, /Saldo indisponível até o inventário inicial/i); assert.match(t, /Implantação em 7 etapas/);
      assert.equal(await pagina.locator(".est-etapas li").count(), 7);
      await foto(pagina, "01-assistente-inicio");
      await pagina.click("[data-add-local]");
      await pagina.locator('[name="local_nome"]').nth(3).fill("Prateleira de produção");
      await pagina.click('form[data-form="ativar"] button[type=submit]'); await pronto(pagina);
      assert.equal(api.corpos.find((x) => x.chamada === "POST /api/v1/estoque/ativar").corpo.locais.length, 4);
      t = await texto(pagina); assert.match(t, /Conferir insumos/);
      await foto(pagina, "02-assistente-ativado");
      await pagina.click("[data-ir-inicial]"); await pagina.waitForSelector(".est-contagem"); await pronto(pagina);
      t = await texto(pagina);
      assert.match(t, /contagem cega/); assert.doesNotMatch(t, /Sistema:/, "contagem cega não mostra o saldo do sistema");
      assert.match(t, /0 contado\(s\) · 0 zero confirmado · 4 não contado/);
      // Leite: 2500 ml (converte para 2,5 l); Açúcar: 3,2; Copo: zero confirmado; Morango: não contado
      const item = (n) => pagina.locator(".est-item").nth(n);
      await item(0).locator('input[name=quantidade]').fill("2500"); await item(0).locator('select[name=unidade]').selectOption("ml");
      await item(0).locator("button[type=submit]").click(); await pagina.waitForFunction(() => /1 contado/.test(document.querySelector("#est-conteudo").innerText));
      await item(1).locator('input[name=quantidade]').fill("3,2"); await item(1).locator("button[type=submit]").click();
      await pagina.waitForFunction(() => /2 contado/.test(document.querySelector("#est-conteudo").innerText));
      await item(2).locator("[data-zero]").click(); await pagina.waitForFunction(() => /1 zero confirmado/.test(document.querySelector("#est-conteudo").innerText));
      t = await texto(pagina);
      assert.match(t, /2 contado\(s\) · 1 zero confirmado · 1 não contado/);
      assert.equal(api.corpos.filter((x) => x.chamada.includes("/contagem"))[0].corpo.unidade, "ml");
      assert.equal(api.corpos.filter((x) => x.chamada.includes("/contagem"))[2].corpo.zero_confirmado, true);
      await foto(pagina, "03-contagem-cega");
      await pagina.click("[data-revisao]"); await pronto(pagina); await pagina.waitForSelector("[data-aprovar]");
      t = await texto(pagina);
      assert.match(t, /Sistema:/, "na revisão, quem aprova vê o saldo do sistema");
      assert.match(t, /1 item\(ns\) não contado\(s\) ficam fora do ajuste/); assert.match(t, /Não contado não vira zero/);
      await foto(pagina, "04-revisao");
      await pagina.click("[data-aprovar]"); await pronto(pagina);
      await pagina.waitForFunction(() => /Valor em estoque/.test(document.querySelector("#est-conteudo").innerText));
      t = await texto(pagina);
      assert.match(t, /Insumos inventariados\s*3 de 4/); assert.match(t, /Baixa por vendas: desligada/);
      await foto(pagina, "05-visao-geral");
      await aba(pagina, "saldos"); t = await texto(pagina);
      assert.match(t, /Morango\s+Não inventariado/); assert.match(t, /Copo 300 ml\s+0 un/); assert.match(t, /Leite integral\s+2,5 l/);
      await foto(pagina, "06-saldos");
      await aba(pagina, "entradas");
      // recebimento com DOIS insumos: fornecedor → insumos → quantidades → custo → documento → revisão → confirmação
      await pagina.selectOption('form[data-form="receb"] select[name=fornecedor_id]', id(601));
      await pagina.selectOption('.est-receb-item >> nth=0 >> select[name=insumo_id]', id(101));
      await pagina.fill('.est-receb-item >> nth=0 >> input[name=quantidade]', "12");
      await pagina.fill('.est-receb-item >> nth=0 >> input[name=custo_unitario]', "5,40");
      await pagina.click("[data-receb-add]");
      await pagina.selectOption('.est-receb-item >> nth=1 >> select[name=insumo_id]', id(102));
      await pagina.fill('.est-receb-item >> nth=1 >> input[name=quantidade]', "5");
      await pagina.fill('form[data-form="receb"] input[name=documento]', "NF 123");
      await foto(pagina, "07-entrada");
      await pagina.click('form[data-form="receb"] button[type=submit]'); await pagina.waitForSelector("[data-receb-confirmar]");
      t = await texto(pagina); assert.match(t, /Revisar recebimento/); assert.match(t, /Laticínios Exemplo/); assert.match(t, /NF 123/);
      assert.equal(api.corpos.filter((x) => x.chamada === "POST /api/v1/estoque/movimentacoes").length, 0, "nada entra antes de confirmar");
      await foto(pagina, "07b-entrada-revisao");
      await pagina.click("[data-receb-confirmar]"); await pagina.waitForSelector('form[data-form="receb"]');
      const ent = api.corpos.filter((x) => x.chamada === "POST /api/v1/estoque/movimentacoes");
      assert.equal(ent.length, 2);
      assert.match(ent[0].corpo.chave, /^receb-.+\.1$/); assert.equal(ent[1].corpo.chave, ent[0].corpo.chave.replace(/\.1$/, ".2"));
      assert.equal(ent[0].corpo.documento, "NF 123"); assert.equal(ent[1].corpo.fornecedor_id, id(601)); assert.equal(ent[0].corpo.custo_unitario, "5,40");
      // saída por motivo: Desperdício vira perda com o motivo escrito; maior que o saldo é recusada com mensagem clara
      await aba(pagina, "perdas");
      await pagina.click('.est-motivo:has(input[value="desperdicio"])');
      await pagina.selectOption('form[data-form="saida"] select[name=insumo_id]', id(102));
      await pagina.fill('form[data-form="saida"] input[name=quantidade]', "50"); await pagina.fill('form[data-form="saida"] input[name=detalhe]', "Embalagem rasgada");
      await pagina.click('form[data-form="saida"] button[type=submit]');
      await pagina.waitForFunction(() => /saldo ficaria negativo/i.test(document.body.innerText));
      const sai = api.corpos.filter((x) => x.chamada === "POST /api/v1/estoque/movimentacoes").at(-1).corpo;
      assert.equal(sai.tipo, "perda"); assert.equal(sai.justificativa, "Desperdício: Embalagem rasgada");
      await foto(pagina, "08-perda-recusada");
      await aba(pagina, "movimentacoes"); t = await texto(pagina);
      assert.match(t, /Entrada de compra/); assert.match(t, /Inventário inicial/);
      await foto(pagina, "09-movimentacoes");
      await aba(pagina, "fechamento");
      await pagina.click('form[data-form="cmv"] button[type=submit]'); await pagina.waitForSelector("[data-fechar]");
      t = await texto(pagina); assert.match(t, /CMV real/); assert.match(t, /Prévia incompleta/); assert.match(t, /Não altera a DRE nem o Financeiro/);
      await foto(pagina, "10-cmv-real");
      // nunca chamou nada de vendas/baixa
      assert.ok(!api.chamadas.some((x) => /venda|baixa/i.test(x)), api.chamadas.join("\n"));
      assert.deepEqual(erros, []);
    } finally { await contexto.close(); }
  });

  test("celular: contagem com campos grandes e abas roláveis", async () => {
    // reaproveita o estado aprovado; abre um inventário NOVO (completo) para fotografar a contagem no celular
    api.papel = "gestor";
    const { pagina, contexto, erros } = await abrirApp({ width: 390, height: 844 });
    try {
      await pagina.evaluate(() => document.querySelector('#menu li[data-rota="estoque"]').click());
      await pagina.waitForSelector("#est"); await pronto(pagina);
      await foto(pagina, "11-mobile-visao");
      api.e.invs = api.e.invs.map((i) => ({ ...i, status: "aprovado" })); api.e.inv = null;
      assert.equal(await pagina.locator(".c2-nav").isVisible(), false, "no celular as abas do topo dão lugar à barra inferior");
      await pagina.click('.est-baixo [data-aba="inventarios"]'); await pronto(pagina);
      await pagina.click('form[data-form="novo-inv"] button[type=submit]'); await pagina.waitForSelector(".est-contagem"); await pronto(pagina);
      const alt = await pagina.locator(".est-item input[name=quantidade]").first().evaluate((x) => x.getBoundingClientRect().height);
      assert.ok(alt >= 44, `campo de contagem com ${alt}px`);
      const larg = await pagina.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(larg <= 392, `sem rolagem horizontal (${larg}px)`);
      await foto(pagina, "12-mobile-contagem");
      assert.deepEqual(erros, []);
    } finally { await contexto.close(); }
  });

  test("perfil só de consulta: sem Entradas/Perdas/Configurações e sem valores em R$", async () => {
    api.papel = "viewer";
    const { pagina, contexto, erros } = await abrirApp();
    try {
      await abrirEstoque(pagina);
      const abas = await pagina.$$eval(".c2-nav-item", (b) => b.map((x) => x.dataset.aba));
      assert.deepEqual(abas, ["visao", "saldos", "movimentacoes", "inventarios"]);
      assert.doesNotMatch(await texto(pagina), /R\$|Valor em estoque/);
      await aba(pagina, "saldos"); assert.doesNotMatch(await texto(pagina), /R\$|Custo médio/);
      await foto(pagina, "13-consulta-saldos");
      assert.deepEqual(erros, []);
    } finally { api.papel = "gestor"; await contexto.close(); }
  });
  // ------------------------------------------------------------------ homologação mobile (07/12)
  const CEL = { width: 390, height: 844 };
  const baixo = async (pagina, a) => { await pagina.click(`.est-baixo [data-aba="${a}"]`); await pronto(pagina); };
  const semRolagemLateral = async (pagina, w) => {
    const x = await pagina.evaluate(() => document.documentElement.scrollWidth);
    if (x <= w + 1) return;
    const culpados = await pagina.evaluate((lim) => [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > lim + 1 && e.offsetParent)
      .map((e) => `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""}.${[...e.classList].join(".")} → ${Math.round(e.getBoundingClientRect().right)}`).slice(0, 8), w);
    assert.fail(`rolagem horizontal em ${w}px (${x}px): ${culpados.join(" | ")}`);
  };

  test("celular: contagem com Enter/−/+, recontagem pedida na revisão, aprovação, estorno e histórico", async () => {
    api.papel = "gestor"; api.corpos = [];
    const { pagina, contexto, erros } = await abrirApp(CEL);
    try {
      await pagina.evaluate(() => document.querySelector('#menu li[data-rota="estoque"]').click()); await pagina.waitForSelector("#est"); await pronto(pagina);
      await foto(pagina, "20-mobile-inicio-acoes");
      await pagina.click(".est-acao-p[data-abrir-inv]"); await pagina.waitForSelector(".est-conta");
      const linha = (n) => pagina.locator(".est-item").nth(n);
      await linha(0).locator("input[name=quantidade]").fill("4"); await linha(0).locator("input[name=quantidade]").press("Enter");
      await pagina.waitForFunction(() => /^1 de 4/.test(document.querySelector(".est-progresso").innerText));
      assert.equal(await pagina.evaluate(() => document.activeElement?.closest(".est-item")?.dataset.item), api.e.inv.itens[1].id, "Enter salva e leva ao próximo não contado");
      await linha(1).locator("input[name=quantidade]").fill("0,5"); await linha(1).locator("input[name=quantidade]").press("Enter");
      await pagina.waitForFunction(() => /^2 de 4/.test(document.querySelector(".est-progresso").innerText));
      await linha(2).locator("[data-zero]").click(); await pagina.waitForFunction(() => /^3 de 4/.test(document.querySelector(".est-progresso").innerText));
      await linha(3).locator('[data-passo="1"]').click(); await linha(3).locator('[data-passo="1"]').click(); await linha(3).locator('[data-passo="-1"]').click(); await linha(3).locator('[data-passo="1"]').click();
      assert.equal(await linha(3).locator("input[name=quantidade]").inputValue(), "2");
      await linha(3).locator("button[type=submit]").click(); await pagina.waitForFunction(() => /^4 de 4/.test(document.querySelector(".est-progresso").innerText));
      const cont = api.corpos.filter((x) => x.chamada.includes("/contagem")).map((x) => x.corpo);
      assert.deepEqual(cont.map((c) => c.zero_confirmado ? "zero" : c.quantidade), ["4", "0,5", "zero", "2"]);
      // filtros
      await pagina.click('[data-filtro-inv="nao_contados"]'); assert.equal(await pagina.locator(".est-item").count(), 0);
      await pagina.click('[data-filtro-inv="todos"]'); assert.equal(await pagina.locator(".est-item").count(), 4);
      await semRolagemLateral(pagina, 390);
      await pagina.click("[data-revisao]"); await pagina.waitForSelector("[data-aprovar]");
      await pagina.locator("[data-marcar]").first().check(); await pagina.click("[data-recontar]");
      await pagina.waitForFunction(() => /1 a recontar/.test(document.querySelector(".est-progresso").innerText));
      await foto(pagina, "21-mobile-recontagem");
      await pagina.click('[data-filtro-inv="recontar"]'); assert.equal(await pagina.locator(".est-item").count(), 1);
      await pagina.locator(".est-item input[name=quantidade]").fill("3"); await pagina.locator(".est-item button[type=submit]").click();
      await pagina.waitForFunction(() => !/a recontar/.test(document.querySelector(".est-progresso").innerText));
      await pagina.click("[data-aprovar]"); await pagina.waitForSelector(".est-acoes-rapidas");
      assert.equal(api.e.inv.status, "aprovado"); assert.equal(api.e.saldo.get(INSUMOS[0].id), 3, "vale a recontagem");
      // recebimento pelo celular e estorno dele pelo histórico (no celular a tabela vira lista com rótulos)
      await baixo(pagina, "entradas");
      await pagina.selectOption('.est-receb-item >> nth=0 >> select[name=insumo_id]', id(104)); await pagina.fill('.est-receb-item >> nth=0 >> input[name=quantidade]', "3");
      await pagina.click('form[data-form="receb"] button[type=submit]'); await pagina.click("[data-receb-confirmar]"); await pagina.waitForSelector('form[data-form="receb"]');
      await pagina.click('.est-baixo [data-mais]'); await pagina.click('.est-mais [data-aba="movimentacoes"]'); await pronto(pagina);
      await semRolagemLateral(pagina, 390);
      const antes = api.e.movs.length;
      await pagina.locator("tr", { hasText: "Morango" }).filter({ hasText: "Entrada de compra" }).locator("[data-estornar]").first().click(); await pagina.fill('form[data-form="estorno"] input', "Lançado em dobro");
      await pagina.click('form[data-form="estorno"] button[type=submit]'); await pagina.waitForFunction(() => /Estorno/.test(document.querySelector("#est-conteudo").innerText));
      assert.equal(api.e.movs.length, antes + 1); assert.equal(api.e.movs.at(-1).tipo, "estorno");
      await foto(pagina, "22-mobile-historico-estorno");
      assert.deepEqual(erros, []);
    } finally { await contexto.close(); }
  });

  test("conexão instável: contagem e recebimento só confirmam com resposta do servidor; rascunho sobrevive ao recarregar; reenvio não duplica", async () => {
    api.papel = "gestor"; api.corpos = [];
    // novo inventário aberto para contar
    api.e.invs = api.e.invs.map((i) => ({ ...i, status: "aprovado" })); api.e.inv = null;
    const { pagina, contexto, erros } = await abrirApp(CEL);
    try {
      await pagina.evaluate(() => document.querySelector('#menu li[data-rota="estoque"]').click()); await pagina.waitForSelector("#est"); await pronto(pagina);
      await baixo(pagina, "inventarios"); await pagina.click('form[data-form="novo-inv"] button[type=submit]'); await pagina.waitForSelector(".est-conta");
      api.falhar = (m, c) => c.endsWith("/contagem");
      await pagina.locator(".est-item").nth(0).locator("input[name=quantidade]").fill("7,25"); await pagina.locator(".est-item").nth(0).locator("button[type=submit]").click();
      await pagina.waitForSelector(".est-pendente"); await pagina.waitForSelector("[data-enviar-pendentes]");
      assert.equal(api.e.inv.itens[0].situacao, "nao_contado", "nada gravado no servidor");
      assert.match(await texto(pagina), /não confirmada/);
      await foto(pagina, "23-mobile-sem-conexao-contagem");
      // recarregar a página (aba fechada, celular reiniciado): o que foi digitado volta
      await pagina.reload(); await pagina.waitForFunction(() => document.querySelector('#menu li[data-rota="estoque"]'));
      await pagina.evaluate(() => document.querySelector('#menu li[data-rota="estoque"]').click()); await pagina.waitForSelector("#est"); await pronto(pagina);
      await baixo(pagina, "inventarios"); await pagina.locator("[data-abrir-inv]").first().click(); await pagina.waitForSelector(".est-conta");
      assert.equal(await pagina.locator(".est-item").nth(0).locator("input[name=quantidade]").inputValue(), "7,25");
      api.falhar = null;
      await pagina.click("[data-enviar-pendentes]"); await pagina.waitForFunction(() => !document.querySelector(".est-pendente"));
      assert.equal(api.e.inv.itens[0].quantidade_contada, 7.25);
      await pagina.click("[data-cancelar-inv]"); await pronto(pagina);
      // recebimento: a 2ª linha cai sem resposta; o reenvio manda só ela, com a MESMA chave
      await baixo(pagina, "entradas");
      await pagina.selectOption('.est-receb-item >> nth=0 >> select[name=insumo_id]', id(103)); await pagina.fill('.est-receb-item >> nth=0 >> input[name=quantidade]', "100");
      await pagina.click("[data-receb-add]");
      await pagina.selectOption('.est-receb-item >> nth=1 >> select[name=insumo_id]', id(104)); await pagina.fill('.est-receb-item >> nth=1 >> input[name=quantidade]', "2");
      await pagina.click('form[data-form="receb"] button[type=submit]'); await pagina.waitForSelector("[data-receb-confirmar]");
      // a linha 2 fica sem resposta enquanto a "rede" estiver caída (o navegador pode repetir sozinho; continua caindo)
      api.falhar = (m, c, corpo) => m === "POST" && c === "/api/v1/estoque/movimentacoes" && /\.2$/.test(corpo?.chave ?? "");
      const movsAntes = api.e.movs.length;
      await pagina.click("[data-receb-confirmar]"); await pagina.waitForFunction(() => /Reenviar 1 pendente/.test(document.body.innerText));
      assert.equal(api.e.movs.length, movsAntes + 1, "só a 1ª linha entrou");
      await foto(pagina, "24-mobile-recebimento-pendente");
      api.falhar = null;
      await pagina.click("[data-receb-confirmar]"); await pagina.waitForSelector('form[data-form="receb"]');
      api.falhar = null;
      assert.equal(api.e.movs.length, movsAntes + 2, "a 2ª entrou uma vez só");
      const chaves = api.corpos.filter((x) => x.chamada === "POST /api/v1/estoque/movimentacoes").map((x) => x.corpo.chave);
      assert.equal(new Set(chaves).size, 2);
      // saída: reenvio com a mesma chave depois de falha
      await baixo(pagina, "perdas");
      api.falhar = (m, c) => m === "POST" && c === "/api/v1/estoque/movimentacoes";
      await pagina.selectOption('form[data-form="saida"] select[name=insumo_id]', id(103)); await pagina.fill('form[data-form="saida"] input[name=quantidade]', "1");
      await pagina.click('form[data-form="saida"] button[type=submit]'); await pagina.waitForTimeout(400);
      api.falhar = null;
      await pagina.click('form[data-form="saida"] button[type=submit]'); await pagina.waitForTimeout(400);
      await pagina.click('form[data-form="saida"] button[type=submit]').catch(() => null); // campo foi limpo: não reenvia
      assert.equal(api.e.movs.filter((x) => x.tipo === "consumo_interno").length, 1);
      assert.deepEqual(erros, []);
    } finally { api.falhar = null; await contexto.close(); }
  });

  test("troca de unidade: rascunho e inventário da unidade anterior não aparecem", async () => {
    api.papel = "gestor"; api.e.invs = api.e.invs.map((i) => ({ ...i, status: "aprovado" })); api.e.inv = null;
    const { pagina, contexto, erros } = await abrirApp(CEL);
    try {
      await pagina.evaluate(() => document.querySelector('#menu li[data-rota="estoque"]').click()); await pagina.waitForSelector("#est"); await pronto(pagina);
      await baixo(pagina, "entradas");
      await pagina.selectOption('.est-receb-item >> nth=0 >> select[name=insumo_id]', id(101)); await pagina.fill('.est-receb-item >> nth=0 >> input[name=quantidade]', "9");
      api.und = UND_B;
      await pagina.reload(); await pagina.waitForFunction(() => document.querySelector('#menu li[data-rota="estoque"]'));
      await pagina.evaluate(() => document.querySelector('#menu li[data-rota="estoque"]').click()); await pagina.waitForSelector("#est"); await pronto(pagina);
      assert.match(await texto(pagina), /Loja Dois/);
      await baixo(pagina, "entradas");
      assert.equal(await pagina.locator('.est-receb-item >> nth=0 >> input[name=quantidade]').inputValue(), "", "rascunho da Loja Piloto não vaza para a Loja Dois");
      api.und = UND;
      await pagina.reload(); await pagina.waitForFunction(() => document.querySelector('#menu li[data-rota="estoque"]'));
      await pagina.evaluate(() => document.querySelector('#menu li[data-rota="estoque"]').click()); await pagina.waitForSelector("#est"); await pronto(pagina);
      await baixo(pagina, "entradas");
      assert.equal(await pagina.locator('.est-receb-item >> nth=0 >> input[name=quantidade]').inputValue(), "9", "de volta à Loja Piloto, o rascunho dela continua");
      await pagina.click("[data-receb-limpar]");
      assert.deepEqual(erros, []);
    } finally { api.und = UND; await contexto.close(); }
  });

  test("larguras 320–1920: sem rolagem horizontal em nenhuma aba; capturas das 8 abas", async () => {
    api.papel = "gestor"; api.e.invs = api.e.invs.map((i) => ({ ...i, status: "aprovado" })); api.e.inv = null;
    const LARG = [320, 360, 375, 390, 414, 430, 768, 1024, 1366, 1920];
    const ABAS = ["visao", "saldos", "movimentacoes", "inventarios", "entradas", "perdas", "fechamento", "configuracoes"];
    for (const w of LARG) {
      const { pagina, contexto, erros } = await abrirApp({ width: w, height: w < 768 ? 800 : 900 });
      try {
        await pagina.evaluate(() => document.querySelector('#menu li[data-rota="estoque"]').click()); await pagina.waitForSelector("#est"); await pronto(pagina);
        for (const a of ABAS) {
          await pagina.evaluate((x) => { const b = document.querySelector(`.est [data-aba="${x}"]`); b.click(); }, a); await pronto(pagina);
          await semRolagemLateral(pagina, w);
          if (w === 390 || w === 1366) await foto(pagina, `w${w}-${a}`);
          if (w <= 430) {
            const pequenos = await pagina.evaluate(() => [...document.querySelectorAll("#est-conteudo button, #est-baixo > button, #est-conteudo input:not([type=checkbox]):not([type=radio]):not([type=hidden]), #est-conteudo select")]
              .filter((x) => x.offsetParent && x.getBoundingClientRect().height < 36 && !x.closest(".est-ajuste:not([open]), details:not([open])"))
              .map((x) => `${x.tagName} ${(x.textContent || x.name || "").trim().slice(0, 30)} ${Math.round(x.getBoundingClientRect().height)}px`));
            assert.deepEqual(pequenos, [], `${w}px aba ${a}: controles pequenos demais para o dedo`);
          }
        }
        assert.equal(await pagina.locator(".est-baixo").isVisible(), w <= 760, `barra inferior só no celular (${w}px)`);
        assert.deepEqual(erros, []);
      } finally { await contexto.close(); }
    }
  });
});
