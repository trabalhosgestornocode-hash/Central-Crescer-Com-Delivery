// Capturas do módulo Colaboradores (Chrome real via Playwright, plataforma simulada, cenário SINTÉTICO) — antes/depois do redesign.
//   FV2_PLAYWRIGHT_PATH=<playwright-core> node scripts/fv2/capturarColaboradores.mjs <pastaFrontend> <pastaSaida> <plano.json> [largura] [altura] [prefixo]
// plano.json: [{ "nome": "visao-geral", "passos": [{ "clicar": "[data-secao-colab=painel]" } | { "hash": "#/colaboradores" } | { "selecionar": ["select[name=colaborador]", 1] } | { "esperar": 300 }], "inteira": false }]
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
const [pasta, saida, planoArq, largura = "1920", altura = "1080", prefixo = ""] = process.argv.slice(2);
mkdirSync(saida, { recursive: true });
const plano = JSON.parse(readFileSync(planoArq, "utf8"));
const preparar = (await import(pathToFileURL(join(aqui, "cenarioColaboradores.mjs")))).default;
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
await page.goto(`${srv.url}/financeiro-v2/?modo=plataforma#/colaboradores`);
await pronto();
for (const item of plano) {
  for (const p of item.passos ?? []) {
    if (p.hash) await page.evaluate((h) => { location.hash = h; }, p.hash);
    if (p.clicar) await page.locator(p.clicar).first().click({ timeout: 8000 }).catch((e) => erros.push(`${item.nome}: ${p.clicar} — ${e.message.split("\n")[0]}`));
    if (p.selecionar) await page.locator(p.selecionar[0]).first().selectOption({ index: p.selecionar[1] }).catch((e) => erros.push(`${item.nome}: ${p.selecionar[0]} — ${e.message.split("\n")[0]}`));
    if (p.esperar) await page.waitForTimeout(p.esperar);
    await pronto();
  }
  await page.screenshot({ path: join(saida, `${prefixo}${item.nome}.png`), fullPage: item.inteira !== false });
}
if (erros.length) console.log("ERROS:\n" + erros.join("\n"));
await browser.close();
await srv.fechar();
console.log(`capturas em ${saida}`);
