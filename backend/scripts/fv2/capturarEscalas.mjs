// Capturas do módulo Colaboradores (Chrome real via Playwright, plataforma simulada, cenário SINTÉTICO) — antes/depois do redesign.
//   FV2_PLAYWRIGHT_PATH=<playwright-core> node scripts/fv2/capturarEscalas.mjs <pastaFrontend> <pastaSaida> [largura] [altura]
// (fluxo fixo do editor de escalas)  plano.json: [{ "nome": "visao-geral", "passos": [{ "clicar": "[data-secao-colab=painel]" } | { "hash": "#/colaboradores" } | { "selecionar": ["select[name=colaborador]", 1] } | { "esperar": 300 }], "inteira": false }]
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { iniciarPlataformaSimulada } from "./plataformaSimulada.mjs";
process.env.FV2_COLABORADORES = "1";
process.env.FV2_COLABORADORES_PROVISAO = "1";
// Integração AvanteOne FICTÍCIA (fetch local; nada sai do computador) — mostra conexão, indicadores e histórico nas capturas.
(await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "avanteoneSimulado.mjs")))).ligarAvanteOneSimulado();
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.FV2_PLAYWRIGHT_PATH || "playwright-core");
const aqui = dirname(fileURLToPath(import.meta.url));
const [pasta, saida, largura = "1600", altura = "900", prefixo = ""] = process.argv.slice(2);
mkdirSync(saida, { recursive: true });
// Equipe 100% FICTÍCIA lotada na própria unidade da demonstração (nenhum dado real).
const NOMES = [["Ana Ribeiro", "Atendente"], ["Bruno Matos", "Atendente"], ["Carla Nunes", "Líder de turno"], ["Diego Prado", "Montador"], ["Elisa Moura", "Caixa"], ["Fábio Lima", "Montador"], ["Gabriela Sá", "Atendente"], ["Heitor Alves", "Gerente"]];
const preparar = async ({ nucleo: n, contexto, unidades }) => {
  const A = contexto(unidades[0].id);
  for (const [i, [nome, cargo]] of NOMES.entries()) {
    const col = await n.cadastrarColaborador(A, { nome: `${nome} (fictício)`, admissao: "2026-01-05", chave: `esc-demo-${i}` });
    await n.registrarContrato(A, { colaboradorId: col.id, cargo, salarioBaseCentavos: 180000, cargaMensalHoras: 220, vigenciaInicio: "2026-01-05", fonte: "Contrato fictício", justificativa: "Demonstração" });
    await n.registrarLotacao(A, { colaboradorId: col.id, unidadeLotacaoId: unidades[0].id, unidadeLotacaoNome: "Unidade Demonstração", vigenciaInicio: "2026-01-05", justificativa: "Demonstração" });
    await n.vincularIdentificador(A, { colaboradorId: col.id, tipo: "PONTO_EXTERNO", fonte: "SINTETICO", valor: `esc-ext-${i}` });
  }
  // Marcações FICTÍCIAS de hoje (horário local UTC−3): Carla bateu entrada e intervalo; Diego chegou atrasado; Bruno dormiu (nenhuma marcação).
  const hoje = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
  const m = (i, hm) => ({ idExterno: `hoje-${i}-${hm}`, colaboradorExterno: `esc-ext-${i}`, momento: `${hoje}T${hm}:00-03:00`, tipo: "INDEFINIDA", revisao: "1" });
  await n.importarMarcacoes(A, { fonte: "SINTETICO", registros: [m(2, "10:57"), m(2, "15:01"), m(2, "16:02"), m(3, "11:24"), m(3, "15:00"), m(5, "12:00")] });
};
const srv = await iniciarPlataformaSimulada({ pasta, preparar });
const browser = await chromium.launch(process.env.FV2_CHROME_EXE ? { executablePath: process.env.FV2_CHROME_EXE } : {});
const ctx = await browser.newContext({ viewport: { width: Number(largura), height: Number(altura) }, locale: "pt-BR", deviceScaleFactor: Number(largura) < 800 ? 2 : 1 });
await ctx.addInitScript(() => { try { sessionStorage.setItem("cd.contextToken", "contexto-simulado"); } catch { /* sem armazenamento */ } });
const STUB = "window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:'t'}}}),refreshSession:async()=>({data:{session:{access_token:'t'}},error:null})}})};";
await ctx.route("**/*", (route) => {
  const u = route.request().url();
  if (u.startsWith(srv.url)) return route.continue();
  if (u.includes("cdn.jsdelivr.net")) return route.fulfill({ status: 200, contentType: "text/javascript", body: STUB });
  if (u.includes("fonts.googleapis.com") || u.includes("fonts.gstatic.com")) return route.continue();
  return route.abort();
});
const page = await ctx.newPage();
const erros = [];
page.on("pageerror", (e) => erros.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") erros.push(m.text()); });
const pronto = async () => {
  await page.waitForTimeout(200);
  await page.waitForFunction(() => document.documentElement.dataset.dados && document.documentElement.dataset.dados !== "carregando", null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(250);
};
await page.goto(`${srv.url}/financeiro-v2/?modo=plataforma#/colaboradores?secao=escalas`);
await pronto();
const foto = async (nome, inteira = false) => { await page.evaluate(() => document.querySelector(".ea-rolagem")?.scrollIntoView({ block: "start" })); await page.screenshot({ path: join(saida, `${prefixo}${nome}.png`), fullPage: inteira }); };
const log = (m) => console.log(m);
const abrir = (i) => page.evaluate((k) => { document.querySelectorAll('[data-escala-form] details.ea-modelo')[k].open = true; }, i);
// competência de dezembro/2026
await page.locator('input[type="month"]').first().fill("2026-12").catch(() => {});
await page.locator('input[type="month"]').first().dispatchEvent("change").catch(() => {});
await pronto();
await foto("01-sem-escala");
await page.locator("[data-escala-novo]").click(); await pronto();
await foto("02-rascunho-vazio");
// 12x36 para as 3 primeiras pessoas, 6x1 para as demais da loja
const linhas = page.locator("[data-escala-linha]");
const n = await linhas.count(); log(`pessoas na grade: ${n}`);
await linhas.nth(0).click(); await linhas.nth(1).click({ modifiers: ["Control"] });
await abrir(0);
await page.locator('[name="modelo"]').selectOption("12X36");
await page.locator('[name="entrada"]').fill("18:00"); await page.locator('[name="saida"]').fill("06:00");
await page.locator('[name="saidaIntervalo"]').fill("22:00"); await page.locator('[name="retornoIntervalo"]').fill("23:00");
await page.locator('[name="inicioCiclo"]').fill("2026-12-01");
await page.locator('[data-escala-cmd="modelo"]').click(); await pronto();
await linhas.nth(2).click(); await linhas.nth(3).click({ modifiers: ["Control"] }); await abrir(0);
await page.locator('[name="modelo"]').selectOption("6X1");
await page.locator('[name="entrada"]').fill("11:00"); await page.locator('[name="saida"]').fill("20:00");
await page.locator('[name="saidaIntervalo"]').fill("15:00"); await page.locator('[name="retornoIntervalo"]').fill("16:00");
await page.locator('[name="folgaSemana"]').selectOption("0");
await page.locator('[data-escala-cmd="modelo"]').click(); await pronto();
// edição coletiva: férias de 14 a 18/12 para a 3ª pessoa; folga em 25/12 para as quatro
const cel = (i, d) => page.locator(`.ea-cel[data-dia="2026-12-${d}"]`).nth(i);
await cel(2, "14").click(); await cel(2, "18").click({ modifiers: ["Shift"] });
await page.locator('[data-escala-form] [name="tipo"]').selectOption("FERIAS");
await page.locator('[data-escala-cmd="aplicar"]').click(); await pronto();
await page.locator('[data-escala-coluna="2026-12-25"]').click();
await page.locator('[data-escala-form] [name="tipo"]').selectOption("FOLGA");
await page.locator('[data-escala-cmd="aplicar"]').click(); await pronto();
// troca de plantão: pessoa 0 (01/12) passa para a pessoa 1
await cel(0, "01").click(); await cel(1, "01").click({ modifiers: ["Control"] });
await abrir(1);
await page.locator('[name="motivoTroca"]').fill("Consulta médica (fictícia)");
await page.locator('[data-escala-cmd="troca"]').click(); await pronto();
await foto("03-rascunho-mensal");
await page.locator('[data-escala-vista="semana"]').click(); await foto("04-semanal");
await page.locator('[data-escala-vista="mes"]').click();
await page.locator("[data-escala-aprovar]").click(); await pronto();
await foto("05-aprovada");
await page.locator("[data-escala-duplicar]").click(); await pronto();
await foto("06-duplicada-rascunho");
await page.evaluate(() => { location.hash = "#/colaboradores?secao=visao"; }); await pronto(); await page.waitForTimeout(600);
await page.evaluate(() => document.querySelector(".ho")?.scrollIntoView({ block: "start" }));
await page.screenshot({ path: join(saida, `${prefixo}07-visao-geral-hoje.png`) });
const erro = await page.locator("[data-escala-resultado]").first().textContent().catch(() => "");
log(`resultado: ${erro}`);
if (erros.length) console.log("ERROS:\n" + erros.join("\n"));
await browser.close();
await srv.fechar();
console.log(`capturas em ${saida}`);
