// MOVA 3.0 · PR #321 — HOMOLOGAÇÃO da tela "Identidade da empresa" em NAVEGADOR REAL (Chromium via Playwright), contra as ROTAS REAIS do backend
// (`CONSULTAS_MOVA`/`ACOES_MOVA` + `criarIdentidadeEmpresarialAdmin`) com armazenamento em memória e dados SINTÉTICOS. Nada de produção, nenhum CNPJ real.
// Rodar: FIN_PLAYWRIGHT_PATH=<...>/node_modules/playwright-core FIN_CHROME_EXE=<chrome.exe> node --test frontend/test/identidadeEmpresarial.browser.test.js
// (FIN_SCREENSHOTS=<pasta> grava capturas). Sem Playwright o teste é pulado.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve, sep, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { criarIdentidadeEmpresarialAdmin } from "../../backend/src/modules/mova-financeiro/aplicacao/identidadeEmpresarialAdmin.js";
import { ACOES_MOVA, CONSULTAS_MOVA, executarAcaoMova } from "../../backend/src/modules/fv2-integracao/movaRotas.js";

let chromium;
try { ({ chromium } = createRequire(import.meta.url)(process.env.FIN_PLAYWRIGHT_PATH || "playwright")); } catch { /* sem Playwright: pulado */ }
const PULAR = !chromium && "Configure FIN_PLAYWRIGHT_PATH (Playwright) para rodar no navegador";
const CAPTURAS = process.env.FIN_SCREENSHOTS;
const RAIZ = resolve(fileURLToPath(new URL("..", import.meta.url)));
const MIME = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html; charset=utf-8" };
const iso = (m) => new Date(Date.now() - m * 60000).toISOString();

const CNPJ = "11222333000181", CNPJ_BETA = "45723174000110";
const ALFA = { unidadeId: "u-alfa", organizacaoId: "o1", nome: "Loja Alfa Teste", empresa: "Loja Alfa Teste", documentos: [], pagadores: { nomes: ["alfa alimentos ltda"], documentos: [] } };
const BETA = { unidadeId: "u-beta", organizacaoId: "o2", nome: "Loja Beta Teste", empresa: "Loja Beta Teste", documentos: [CNPJ_BETA], pagadores: { nomes: ["beta produtos ltda"], documentos: [] } };
const nota = (unidadeId, pagador, doc, estado = "PENDENTE_ANEXO", motivos = ["TOMADOR_NAO_CONFIRMADO"]) => ({ unidadeId, estado, leitura: { tipoDocumento: "NOTA_FISCAL", pagador, documentoDestinatario: doc, motivos } });

// estado do "servidor" de cada cenário
let S;
function novoCenario({ gravar = false, permissoes = ["financeiro_v2.ver", "financeiro_v2.configurar"], unidade = ALFA, unidades = [ALFA, BETA], notas = null } = {}) {
  const tomadores = new Map(), auditoria = [], escritas = [];
  const todasNotas = notas ?? [...Array(4)].map(() => nota("u-alfa", "ALFA ALIMENTOS LTDA", CNPJ)).concat([nota("u-alfa", "ALFA ALIMENTOS LTDA", CNPJ, "RECUSADA", ["TOMADOR_NAO_CONFIRMADO", "COMPETENCIA_DIVERGENTE"])]);
  const a = {
    notasEntregador: { listar: async (e) => todasNotas.filter((n) => n.unidadeId === e.unidadeId) },
    identidadesFiscais: { disponivel: async () => true, tomadorDaUnidade: async (u) => tomadores.get(u) ?? null, definirTomador: async (x) => { escritas.push(x); tomadores.set(x.unidadeId, x.documento ? { documento: x.documento, situacao: x.situacao } : null); } },
    auditoria: { registrar: async (x) => { auditoria.push(x); } },
  };
  const adm = criarIdentidadeEmpresarialAdmin({ cfg: { unidades }, armazenamento: a, gravar });
  S = { adm, tomadores, auditoria, escritas, permissoes, unidade, notas: todasNotas, posts: [] };
  return S;
}
const ctx = () => ({ organizacaoId: S.unidade.organizacaoId, unidadeId: S.unidade.unidadeId, usuarioId: "admin-teste", permissoes: S.permissoes });
const sessao = () => ({ modo: "DEMONSTRACAO", escritaHabilitada: true, dataBase: "2026-12-06", unidades: [{ id: S.unidade.unidadeId, nome: S.unidade.nome, permissoes: S.permissoes }] });
const ESTADO = { chaves: { modo: "OPERACAO", recebimento: true, ia: true, envio: true }, envioHabilitado: true, controle: { suspenso: false, recebimento: true, processamento: true, ia: true, envio: true }, fila: { porEstado: { CONCLUIDO: 412, PENDENTE: 0 }, pendenteMaisAntigo: null }, respostas: { ENVIADA: 388, PENDENTE: 0 }, worker: { rodando: true, ultimaFalha: null }, orcamentoIa: { chamadas: 14, limiteChamadas: 20, custoUsd: 0.42, limiteUsd: 10, tokensEntrada: 51234, tokensSaida: 6120 } };
const ESTATICAS = {
  "/api/fv2/fontes-faturamento": { fontes: ["SAIPOS"], sistemaDeLoja: "SAIPOS" },
  "/api/fv2/mova/estado": ESTADO, "/api/fv2/mova/visao-geral": { periodoDias: 7, geradoEm: iso(1), modo: "OPERACAO", autonomiaLigada: false, identidadeOperacional: false, entregadoresLigado: true, mensagens: { recebidas: 0 }, propostas: {}, fila: {}, respostas: {}, operacoes: {}, documentos: {} }, "/api/fv2/mova/caixa": { itens: [] },
  "/api/fv2/mova/entregadores": { ligado: true, cadastros: [], itens: [], notas: [], envios: [] },
  "/api/fv2/mova/entregadores-oficiais": { itens: [] },
};

let servidor, base, navegador;
before(async () => {
  if (PULAR) return;
  novoCenario();
  servidor = createServer(async (req, res) => {
    const u = new URL(req.url, "http://x");
    const json = (st, d) => { res.writeHead(st, { "content-type": "application/json" }); res.end(JSON.stringify(d)); };
    if (u.pathname.startsWith("/api/")) {
      if (u.pathname === "/api/fv2/sessao") return json(200, sessao());
      const m = u.pathname.match(/^\/api\/fv2\/acoes\/mova\/(.+)$/);
      if (req.method === "POST" && m) {
        let c = ""; req.on("data", (d) => { c += d; });
        req.on("end", async () => {
          const corpo = JSON.parse(c || "{}"); S.posts.push({ caminho: m[1], corpo });
          const acao = ACOES_MOVA[`/mova/${m[1]}`];
          if (!acao) return json(404, { codigo: "NAO_ENCONTRADO" });
          try { json(200, await executarAcaoMova(acao, { ctx: ctx(), mova: { identidadeEmpresarial: S.adm }, b: corpo })); }
          catch (e) { json(e.codigoHttp ?? e.status ?? 500, { codigo: e.codigo ?? "ERRO", mensagem: e.message }); }
        });
        return;
      }
      const g = u.pathname.match(/^\/api\/fv2\/mova\/identidade-empresarial$/);
      if (g) { try { return json(200, await CONSULTAS_MOVA["/mova/identidade-empresarial"]({ ctx: ctx(), mova: { identidadeEmpresarial: S.adm } })); } catch (e) { return json(e.codigoHttp ?? e.status ?? 500, { codigo: e.codigo ?? "ERRO", mensagem: e.message }); } }
      const d = ESTATICAS[u.pathname];
      return json(d ? 200 : 404, d ?? { codigo: "NAO_ENCONTRADO", mensagem: "Rota de teste inexistente." });
    }
    let arq = resolve(RAIZ, "." + decodeURIComponent(u.pathname));
    if (existsSync(arq) && statSync(arq).isDirectory()) arq = resolve(arq, "index.html");
    if (!arq.startsWith(RAIZ + sep) || !existsSync(arq)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": MIME[extname(arq)] ?? "application/octet-stream" }); res.end(readFileSync(arq));
  });
  await new Promise((r) => servidor.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${servidor.address().port}/financeiro-v2/index.html`;
  navegador = await chromium.launch(process.env.FIN_CHROME_EXE ? { executablePath: process.env.FIN_CHROME_EXE } : process.env.FIN_BROWSER_CHANNEL ? { channel: process.env.FIN_BROWSER_CHANNEL } : {});
});
after(async () => { await navegador?.close(); servidor?.close(); });

async function abrir({ largura = 1440, altura = 900 } = {}) {
  const pagina = await navegador.newPage({ viewport: { width: largura, height: altura } });
  const erros = [];
  pagina.on("pageerror", (e) => erros.push(String(e)));
  pagina.on("response", (r) => { if (process.env.DBG && r.status() >= 400) console.log("[HTTP]", r.status(), r.url()); });
  pagina.on("console", (m) => { if (process.env.DBG) console.log("[console]", m.text()); });
  await pagina.goto(`${base}#/mova/configuracoes?aba=entregadores`);
  try {
    await pagina.waitForSelector(".mova .mova-corpo > :not(.mova-esqueleto)", { timeout: 10_000 });
    await pagina.waitForSelector("text=Identidade da empresa", { timeout: 10_000 });
  } catch (e) { if (process.env.DBG) console.log("[DBG]", pagina.url(), erros, (await pagina.locator("body").innerText()).slice(0, 800)); throw e; }
  return { pagina, erros };
}
const capturar = async (pagina, nome) => { if (!CAPTURAS) return; mkdirSync(CAPTURAS, { recursive: true }); await pagina.screenshot({ path: join(CAPTURAS, `${nome}.png`), fullPage: true }); };
const cartao = (pagina) => pagina.locator(".mova section, .mova article, .mova div").filter({ hasText: "Identidade da empresa (CNPJ do tomador das notas)" }).last();
const preencher = async (pagina, valores) => { for (const [nome, v] of Object.entries(valores)) await pagina.locator(`dialog [name=${nome}], .mova-dialogo-form [name=${nome}]`).first().fill(v); };

test("BR-1 evidências na tela, documento SÓ mascarado (nem no HTML), gravação desligada por padrão: botão de confirmar desabilitado", { skip: PULAR }, async () => {
  novoCenario({ gravar: false });
  const { pagina, erros } = await abrir();
  const texto = await pagina.locator(".mova").innerText();
  for (const rotulo of ["Razão social identificada", "ALFA ALIMENTOS LTDA", "Documento candidato", "Titular bancário relacionado", "Aguardando confirmação", "Loja Alfa Teste", "5 de 5"]) assert.match(texto, new RegExp(rotulo));
  assert.match(texto, /\*\*\.\*\*\*\.333\/\*{4}-81/);
  assert.equal((await pagina.content()).includes(CNPJ), false, "o CNPJ completo não está na página");
  assert.equal(await pagina.getByRole("button", { name: /Confirmar \(gravação desligada\)/ }).isDisabled(), true);
  await capturar(pagina, "identidade-desktop");
  assert.deepEqual(erros, []); await pagina.close();
});

test("BR-2 prévia pela interface: efeito nas notas, nenhuma nota aprovada, nada gravado", { skip: PULAR }, async () => {
  novoCenario({ gravar: false });
  const { pagina } = await abrir();
  await pagina.getByRole("button", { name: "Ver prévia" }).click();
  await preencher(pagina, { documento: CNPJ });
  await pagina.getByRole("button", { name: "Ver prévia" }).last().click();
  await pagina.waitForSelector(".mova-toast");
  assert.match(await pagina.locator(".mova-toast").first().innerText(), /Nenhuma nota é aprovada/);
  assert.match(await pagina.locator(".mova-toast").first().innerText(), /Passam a conferir no tomador: 4; continuam por outra divergência: 1/);
  assert.equal(S.escritas.length, 0);
  assert.deepEqual(S.notas.map((n) => n.estado), ["PENDENTE_ANEXO", "PENDENTE_ANEXO", "PENDENTE_ANEXO", "PENDENTE_ANEXO", "RECUSADA"], "nenhuma nota mudou de estado");
  await pagina.close();
});

test("BR-3 gravação DESLIGADA: o servidor responde 409 GRAVACAO_DESLIGADA mesmo se a chamada for forçada pela página; nada escrito nem auditado", { skip: PULAR }, async () => {
  novoCenario({ gravar: false });
  const { pagina } = await abrir();
  const r = await pagina.evaluate(async (c) => { const x = await fetch("/api/fv2/acoes/mova/identidade-empresarial-confirmar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ documento: c, confirmacaoDigitada: c, justificativa: "tentativa forçada pela página" }) }); return [x.status, (await x.json()).codigo]; }, CNPJ);
  assert.deepEqual(r, [409, "GRAVACAO_DESLIGADA"]);
  assert.deepEqual([S.escritas.length, S.auditoria.length], [0, 0]);
  await pagina.close();
});

test("BR-4 gravação LIGADA (banco de teste): digitação dupla e justificativa obrigatórias; confirma, aparece 'Confirmado' mascarado, auditoria sem o CNPJ completo; revoga; notas não aprovadas", { skip: PULAR }, async () => {
  novoCenario({ gravar: true });
  const { pagina } = await abrir();
  await pagina.getByRole("button", { name: "Confirmar CNPJ" }).click();
  // justificativa curta: o formulário nativo bloqueia (minlength) e NADA é enviado
  await preencher(pagina, { documento: CNPJ, confirmacaoDigitada: CNPJ, justificativa: "curta" });
  await pagina.locator(".mova-dialogo-form [type=submit]").click();
  assert.equal(S.posts.filter((p) => p.caminho.endsWith("confirmar")).length, 0, "sem justificativa válida nada é enviado");
  // digitação dupla divergente: o servidor recusa e a tela avisa
  await preencher(pagina, { confirmacaoDigitada: "11222333000199", justificativa: "Conferido com o contrato social" });
  await pagina.locator(".mova-dialogo-form [type=submit]").click();
  await pagina.waitForSelector(".mova-toast--erro");
  assert.match(await pagina.locator(".mova-toast--erro").first().innerText(), /Digite o CNPJ novamente|CONFIRMACAO_DIVERGENTE/);
  assert.equal(S.escritas.length, 0);
  await pagina.waitForTimeout(300);
  await pagina.getByRole("button", { name: "Confirmar CNPJ" }).click();
  await preencher(pagina, { documento: CNPJ, confirmacaoDigitada: "11.222.333/0001-81", justificativa: "Conferido com o contrato social" });
  await pagina.locator(".mova-dialogo-form [type=submit]").click();
  await pagina.waitForSelector(".mova-toast--ok");
  await pagina.waitForSelector("text=Confirmado");
  assert.deepEqual([S.escritas.length, S.tomadores.get("u-alfa").situacao], [1, "CONFIGURADO"]);
  assert.equal((await pagina.content()).includes(CNPJ), false, "depois de confirmar o CNPJ completo continua fora da página");
  assert.equal(JSON.stringify(S.auditoria).includes(CNPJ), false);
  assert.deepEqual(S.notas.map((n) => n.estado), ["PENDENTE_ANEXO", "PENDENTE_ANEXO", "PENDENTE_ANEXO", "PENDENTE_ANEXO", "RECUSADA"], "confirmar o tomador NÃO aprova nota");
  await capturar(pagina, "identidade-confirmado");
  // reversão (API; a interface só confirma): volta a "sem confirmação"
  const rev = await pagina.evaluate(async () => { const x = await fetch("/api/fv2/acoes/mova/identidade-empresarial-revogar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ justificativa: "Confirmado por engano no teste" }) }); return [x.status, (await x.json()).resultado]; });
  assert.deepEqual(rev, [200, "REVOGADO"]);
  assert.equal(S.tomadores.get("u-alfa"), null);
  await pagina.close();
});

test("BR-5 permissões: só 'ver' mostra a evidência sem botões e o servidor recusa a confirmação (403); sem o cartão de ações o administrador só lê", { skip: PULAR }, async () => {
  novoCenario({ gravar: true, permissoes: ["financeiro_v2.ver"] });
  const { pagina } = await abrir();
  assert.equal(await pagina.getByRole("button", { name: /Confirmar/ }).count(), 0);
  assert.equal(await pagina.getByRole("button", { name: "Ver prévia" }).count(), 0);
  const r = await pagina.evaluate(async (c) => { const x = await fetch("/api/fv2/acoes/mova/identidade-empresarial-confirmar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ documento: c, confirmacaoDigitada: c, justificativa: "tentativa sem permissão" }) }); return x.status; }, CNPJ);
  assert.equal(r, 403);
  assert.equal(S.escritas.length, 0);
  await pagina.close();
});

test("BR-6 isolamento: a sessão da Beta vê SÓ a Beta, e um corpo com unidadeId da Alfa não escreve na Alfa", { skip: PULAR }, async () => {
  novoCenario({ gravar: true, unidade: BETA, permissoes: ["financeiro_v2.ver", "financeiro_v2.configurar"] });
  const { pagina } = await abrir();
  const texto = await pagina.locator(".mova").innerText();
  assert.match(texto, /Loja Beta Teste/);
  assert.doesNotMatch(texto, /ALFA ALIMENTOS/);
  const r = await pagina.evaluate(async (c) => { const x = await fetch("/api/fv2/acoes/mova/identidade-empresarial-confirmar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ unidadeId: "u-alfa", documento: c, confirmacaoDigitada: c, justificativa: "tentativa de escrever em outra unidade" }) }); return [x.status, (await x.json()).codigo]; }, CNPJ_BETA);
  assert.equal(S.tomadores.has("u-alfa"), false, "a Alfa nunca foi tocada");
  void r;
  await pagina.close();
});

test("BR-7 CNPJ que já pertence a OUTRA unidade: a tela avisa a divergência e a confirmação exige evidência adicional (409)", { skip: PULAR }, async () => {
  novoCenario({ gravar: true, unidades: [ALFA, { ...BETA, documentos: [CNPJ] }] });
  const { pagina } = await abrir();
  assert.match(await pagina.locator(".mova").innerText(), /DOCUMENTO_JA_USADO_POR_OUTRA_UNIDADE/);
  await pagina.getByRole("button", { name: "Confirmar CNPJ" }).click();
  await preencher(pagina, { documento: CNPJ, confirmacaoDigitada: CNPJ, justificativa: "Conferido com o contrato social" });
  await pagina.locator(".mova-dialogo-form [type=submit]").click();
  await pagina.waitForSelector(".mova-toast--erro");
  assert.match(await pagina.locator(".mova-toast--erro").first().innerText(), /outra unidade|DOCUMENTO_DE_OUTRA_UNIDADE/);
  assert.equal(S.escritas.length, 0);
  await pagina.close();
});

test("BR-8 celular (390×844) e desktop: o cartão cabe na tela sem rolagem horizontal e os botões ficam visíveis", { skip: PULAR }, async () => {
  novoCenario({ gravar: true });
  for (const [nome, largura, altura] of [["celular", 390, 844], ["tablet", 768, 1024], ["desktop", 1440, 900]]) {
    const { pagina, erros } = await abrir({ largura, altura });
    const overflow = await pagina.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `${nome}: rolagem horizontal de ${overflow}px`);
    const botao = pagina.getByRole("button", { name: "Confirmar CNPJ" });
    await botao.scrollIntoViewIfNeeded();
    assert.equal(await botao.isVisible(), true, `${nome}: botão visível`);
    const caixa = await botao.boundingBox();
    assert.ok(caixa.x >= 0 && caixa.x + caixa.width <= largura + 1, `${nome}: botão dentro da largura`);
    await capturar(pagina, `identidade-${nome}`);
    assert.deepEqual(erros, []); await pagina.close();
  }
});

test("BR-9 Subway North Shopping (sem evidência): aparece como sem evidência e não oferece documento candidato", { skip: PULAR }, async () => {
  const NORTH = { unidadeId: "u-north", organizacaoId: "o3", nome: "Loja North Teste", empresa: "Loja North Teste", documentos: [], pagadores: { nomes: [], documentos: [] } };
  novoCenario({ gravar: true, unidade: NORTH, unidades: [ALFA, BETA, NORTH], notas: [] });
  const { pagina } = await abrir();
  const texto = await pagina.locator(".mova").innerText();
  assert.match(texto, /Sem evidência/);
  assert.match(texto, /Documento candidato\s+—/);
  await pagina.close();
});
