// Falha isolada nas centrais de fonte (Chrome real, plataforma simulada): quando a consulta de UMA aba falha, cabeçalho, abas e filtro
// continuam disponíveis, só o corpo mostra o erro, e "Tentar novamente" refaz só aquela consulta. Sai com código 1 se algo falhar.
//   FV2_PLAYWRIGHT_PATH=<playwright-core> FV2_CHROME_EXE=<chrome> node scripts/fv2/testeFalhaIsolada.mjs <pastaFrontend>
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
const STUB = "window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:'t'}}}),refreshSession:async()=>({data:{session:{access_token:'t'}},error:null})}})};";
const falhas = [];
const confere = (ok, msg) => { if (!ok) falhas.push(msg); console.log(`${ok ? "ok  " : "FALHA"} ${msg}`); };

// [unidade, rota, trecho da consulta principal, aba para forçar a falha]
const CASOS = [[0, "saipos", "/api/saipos", "canais"], [0, "ifood", "/api/canal-plataforma", "taxas"], [0, "noventa-e-nove-food", "/api/canal-plataforma", "vendas"], [1, "swf", "/api/conferencia-swf", "formas"]];
for (const [indice, rota, trecho, aba] of CASOS) {
  const srv = await iniciarPlataformaSimulada({ pasta, unidadeIndice: indice, preparar: async (x) => { if (indice === 1) await cenarioSubway(x); await cenarioFontes(x); } });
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
  await page.goto(`${srv.url}/financeiro-v2/?modo=plataforma#/visao-geral`);
  await page.waitForSelector("#conteudo");
  await page.evaluate((r) => { location.hash = `#/${r}`; }, rota);
  const esperar = async () => { await page.waitForFunction(() => document.documentElement.dataset.dados && document.documentElement.dataset.dados !== "carregando", null, { timeout: 15000 }).catch(() => {}); await page.waitForTimeout(250); };
  await esperar();
  const nome = rota;
  // 1) a consulta principal passa a falhar (500) e a tela é relida ("Atualizar dados" limpa o cache curto)
  let chamadas = 0, falhar = true;
  await page.route(`**${trecho}*`, (route) => { chamadas += 1; return falhar ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ erro: "FALHA", mensagem: "Falha simulada na consulta." }) }) : route.continue(); });
  await page.click("#atualizar-dados");
  await esperar();
  confere(await page.locator("nav.abas--fonte [data-aba-canal]").count() > 3, `${nome}: abas continuam disponíveis com a consulta falhando`);
  confere(await page.locator('nav.abas--fonte [data-aba-canal="visao"][aria-current="page"]').count() === 1, `${nome}: a aba atual segue marcada`);
  confere(await page.locator("header.cabecalho--fonte h1").count() === 1, `${nome}: cabeçalho da fonte continua`);
  confere((await page.locator(".fonte-corpo").innerText()).includes("Falha simulada"), `${nome}: erro contextual aparece só no corpo da aba`);
  confere(await page.locator(".fonte-corpo [data-tentar-novamente]").count() >= 1, `${nome}: há "Tentar novamente"`);
  // 2) outra aba, cuja consulta (quando é a mesma fonte) também falha, mantém a casca; a de importações ainda carrega
  await page.click('nav.abas--fonte [data-aba-canal="importacoes"]');
  await esperar();
  confere(await page.locator("nav.abas--fonte [data-aba-canal]").count() > 3, `${nome}: a casca continua em outra aba durante a falha`);
  const imp = await page.locator(".fonte-corpo").innerText();
  confere(imp.includes("Falha simulada") && /Importa|Calend|Cobertura/i.test(imp), `${nome}: importações/calendário carregados são preservados ao lado do erro`);
  await page.click('nav.abas--fonte [data-aba-canal="visao"]');
  await esperar();
  // 3) a consulta volta a funcionar: UM clique em "Tentar novamente" refaz só ela
  falhar = false;
  const antes = chamadas;
  await page.click(".fonte-corpo [data-tentar-novamente]");
  await esperar();
  confere(chamadas === antes + 1, `${nome}: tentar novamente refez exatamente 1 consulta (${chamadas - antes})`);
  confere(!(await page.locator(".fonte-corpo").innerText()).includes("Falha simulada"), `${nome}: depois do retry o erro some`);
  await browser.close();
  await srv.fechar();
}
console.log(falhas.length ? `FALHAS: ${falhas.length}` : "todas as verificações passaram");
process.exit(falhas.length ? 1 : 0);
