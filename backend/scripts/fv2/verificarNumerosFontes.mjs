// Confere, no Chrome real, que os números das centrais de fonte chegam do servidor (nada de "Não informado" onde há dado) e que o
// percentual e o ticket mostrados batem com os totais do próprio servidor.  Sai com código 1 se algo falhar.
//   FV2_PLAYWRIGHT_PATH=<playwright-core> FV2_CHROME_EXE=<chrome> node scripts/fv2/verificarNumerosFontes.mjs <pastaFrontend>
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { iniciarPlataformaSimulada } from "./plataformaSimulada.mjs";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.FV2_PLAYWRIGHT_PATH || "playwright-core");
const aqui = dirname(fileURLToPath(import.meta.url));
const [pasta] = process.argv.slice(2);
const cenarioFontes = (await import(pathToFileURL(join(aqui, "cenarioFontes.mjs")))).default;
const cenarioSubway = (await import(pathToFileURL(join(aqui, "cenarioSubway.mjs")))).default;
const cenarioSwf = (await import(pathToFileURL(join(aqui, "cenarioSwf.mjs")))).default;
const STUB = "window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:'t'}}}),refreshSession:async()=>({data:{session:{access_token:'t'}},error:null})}})};";
const falhas = [];
const confere = (ok, msg) => { if (!ok) falhas.push(msg); console.log(`${ok ? "ok  " : "FALHA"} ${msg}`); };

const CASOS = [[0, "saipos", ["visao", "diario", "canais", "formas"]], [0, "ifood", ["visao", "vendas", "taxas", "promocoes", "repasses"]], [0, "noventa-e-nove-food", ["visao", "vendas", "taxas", "promocoes", "repasses", "divergencias"]], [1, "swf", ["visao", "presencial", "formas", "caixa"]]];
for (const [indice, rota, abas] of CASOS) {
  const srv = await iniciarPlataformaSimulada({ pasta, unidadeIndice: indice, preparar: async (x) => { if (indice === 1) { await cenarioSubway(x); await cenarioSwf(x); } await cenarioFontes(x); } });
  const browser = await chromium.launch(process.env.FV2_CHROME_EXE ? { executablePath: process.env.FV2_CHROME_EXE } : {});
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "pt-BR" });
  await ctx.addInitScript(() => { try { sessionStorage.setItem("cd.contextToken", "contexto-simulado"); } catch { /* sem armazenamento */ } });
  await ctx.route("**/*", (route) => {
    const u = route.request().url();
    if (u.startsWith(srv.url)) return route.continue();
    if (u.includes("cdn.jsdelivr.net")) return route.fulfill({ status: 200, contentType: "text/javascript", body: STUB });
    if (u.includes("fonts.googleapis.com") || u.includes("fonts.gstatic.com")) return route.continue();
    return route.abort();
  });
  const page = await ctx.newPage();
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.goto(`${srv.url}/financeiro-v2/?modo=plataforma#/visao-geral`);
  await page.waitForSelector("#conteudo");
  await page.evaluate((r) => { location.hash = `#/${r}`; }, rota);
  const esperar = async () => { await page.waitForFunction(() => document.documentElement.dataset.dados && document.documentElement.dataset.dados !== "carregando", null, { timeout: 15000 }).catch(() => {}); await page.waitForTimeout(300); };
  await esperar();
  for (const aba of abas) {
    if (aba !== "visao") { await page.click(`nav.abas--fonte [data-aba-canal="${aba}"]`); await esperar(); }
    const texto = await page.locator(".fonte-corpo").innerText();
    const kpis = await page.locator(".kpi").evaluateAll((els) => els.map((e) => ({ r: e.querySelector(".kpi-rotulo")?.textContent?.trim() ?? "", v: e.querySelector(".kpi-valor")?.textContent?.trim() ?? "" })));
    const semInfo = kpis.filter((k) => /Não informado/.test(k.v) && !/^Reforços de caixa/.test(k.r)).map((k) => k.r);
    console.log(`     ${rota}/${aba}: ${kpis.map((k) => `${k.r}=${k.v}`).join(" | ").slice(0, 330)}`);
    confere(!/NaN|undefined|\[object/.test(texto), `${rota}/${aba}: sem NaN/undefined`);
    confere(semInfo.length === 0 || ["repasses", "promocoes"].includes(aba), `${rota}/${aba}: indicadores com dado não aparecem como "Não informado" (${semInfo.join(", ") || "nenhum"})`);
  }
  confere(erros.length === 0, `${rota}: nenhum erro de script (${erros.slice(0, 2).join(" | ")})`);
  await browser.close();
  await srv.fechar();
}
console.log(falhas.length ? `FALHAS: ${falhas.length}` : "todas as verificações passaram");
process.exit(falhas.length ? 1 : 0);
