// Capturas das páginas de FONTES (iFood, 99Food, SWF, SAIPOS) com o cenário sintético de novembro/2026 — Chrome real, plataforma simulada.
//   FV2_PLAYWRIGHT_PATH=<playwright-core> FV2_CHROME_EXE=<chrome> node scripts/fv2/capturarFontes.mjs <pastaFrontend> <pastaSaida> <acai|subway> <largura> <altura> <prefixo>
// Além das imagens, confere: nenhum erro de console, nenhuma rolagem horizontal na página e as abas esperadas por fonte.
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { iniciarPlataformaSimulada } from "./plataformaSimulada.mjs";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.FV2_PLAYWRIGHT_PATH || "playwright-core");
const aqui = dirname(fileURLToPath(import.meta.url));
const [pasta, saida, unidade = "acai", largura = "1440", altura = "900", prefixo = ""] = process.argv.slice(2);
mkdirSync(saida, { recursive: true });
const subway = unidade === "subway";
const cenarioFontes = (await import(pathToFileURL(join(aqui, "cenarioFontes.mjs")))).default;
const cenarioSubway = subway ? (await import(pathToFileURL(join(aqui, "cenarioSubway.mjs")))).default : null;
const cenarioSwf = subway ? (await import(pathToFileURL(join(aqui, "cenarioSwf.mjs")))).default : null;
const srv = await iniciarPlataformaSimulada({ pasta, unidadeIndice: subway ? 1 : 0, preparar: async (x) => { if (cenarioSubway) { await cenarioSubway(x); await cenarioSwf(x); } await cenarioFontes(x); } });
const browser = await chromium.launch(process.env.FV2_CHROME_EXE ? { executablePath: process.env.FV2_CHROME_EXE } : {});
const ctx = await browser.newContext({ viewport: { width: Number(largura), height: Number(altura) }, locale: "pt-BR" });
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
const problemas = [];
page.on("console", (m) => { if (m.type() === "error") problemas.push(`console: ${m.text()}`); });
page.on("pageerror", (e) => problemas.push(`pageerror: ${e.message}`));
page.on("response", (r) => { if (r.status() >= 400 && !r.url().includes("fonts.")) problemas.push(`http ${r.status()} ${new URL(r.url()).pathname}`); });
await page.goto(`${srv.url}/financeiro-v2/?modo=plataforma#/visao-geral`);
await page.waitForSelector("#conteudo");

const FONTES = subway ? ["swf", "ifood", "noventa-e-nove-food"] : ["saipos", "ifood", "noventa-e-nove-food"];
const esperar = async () => { await page.waitForFunction(() => document.documentElement.dataset.dados && document.documentElement.dataset.dados !== "carregando", null, { timeout: 15000 }).catch(() => {}); await page.waitForTimeout(250); };
for (const rota of FONTES) {
  await page.evaluate((r) => { location.hash = `#/${r}`; }, rota);
  await esperar();
  const abas = await page.$$eval("nav.abas--fonte [data-aba-canal]", (b) => b.map((x) => x.dataset.abaCanal));
  console.log(`${rota}: abas = ${abas.join(", ") || "(sem abas novas)"}`);
  for (const aba of abas.length ? abas : [null]) {
    if (aba) { await page.click(`nav.abas--fonte [data-aba-canal="${aba}"]`); await esperar(); }
    const rolagem = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (rolagem > 1) problemas.push(`${rota}/${aba}: rolagem horizontal de ${rolagem}px`);
    await page.screenshot({ path: join(saida, `${prefixo}${rota}${aba ? `-${aba}` : ""}.png`), fullPage: true });
  }
}
// comparação com período equivalente: janela 15–22/11 (iFood) tem o período anterior 07–14/11 com dados
await page.evaluate(() => { location.hash = "#/ifood"; }); await esperar();
await page.click('nav.abas--fonte [data-aba-canal="visao"]').catch(() => {}); await esperar();
if (await page.locator('form[data-filtro-local] input[name="inicio"]').count()) {
  await page.locator('form[data-filtro-local] input[name="inicio"]').fill("2026-11-15"); await esperar();
  await page.locator('form[data-filtro-local] input[name="fim"]').fill("2026-11-22"); await esperar();
  await page.locator('form[data-filtro-local] button[type="submit"]').click(); await esperar();
  await page.screenshot({ path: join(saida, `${prefixo}ifood-visao-comparavel.png`), fullPage: true });
  console.log("comparação com janela 15–22/11: capturada");
} else problemas.push("ifood: filtro de período não encontrado");
// gaveta do dia (iFood)
await page.evaluate((r) => { location.hash = `#/${r}`; }, FONTES[0] === "swf" ? "swf" : "saipos");
await esperar();
await page.click('nav.abas--fonte [data-aba-canal="visao"]').catch(() => {}); await esperar();
const coluna = await page.$("[data-gaveta-dia]");
if (coluna) { await coluna.click(); await page.waitForTimeout(300); await page.screenshot({ path: join(saida, `${prefixo}${FONTES[0]}-gaveta.png`) }); } else problemas.push(`${FONTES[0]}: nenhuma coluna de gráfico com gaveta`);
await browser.close();
await srv.fechar();
console.log(problemas.length ? `PROBLEMAS:\n${[...new Set(problemas)].join("\n")}` : "sem problemas de console/rede/rolagem");
console.log(`capturas em ${saida}`);
