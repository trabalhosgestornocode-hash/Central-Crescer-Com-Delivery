// Retomada REAL do Centro de Importação (30/11/2026): Chrome real, plataforma simulada com o núcleo real em memória, dados SINTÉTICOS.
// Interrompe a aplicação no meio (a rede cai na 2ª chamada do lote), abre OUTRO navegador (contexto novo: sem sessionStorage) e confirma
// que a importação volta SÓ pelo servidor como "Aplicação incompleta", que nunca aparece como "Aplicado" e que continuar conclui sem duplicar.
//   FV2_PLAYWRIGHT_PATH=<playwright-core> [FV2_CHROME_EXE=<chrome>] node scripts/fv2/navegadorCentroRetomada.mjs <pastaFrontend> [pastaFotos]
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { iniciarPlataformaSimulada } from "./plataformaSimulada.mjs";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.FV2_PLAYWRIGHT_PATH || "playwright-core");
const aqui = dirname(fileURLToPath(import.meta.url));
const { xlsx } = await import(new URL("../../test/financeiro-v2/helpers/formatos.js", import.meta.url));
const [pasta, fotos = join(tmpdir(), "fv2-centro-retomada")] = process.argv.slice(2);
mkdirSync(fotos, { recursive: true });

const N = 450; // o lote aplica até 400 por chamada: a 2ª chamada é a que a "rede" derruba
const CAB = ["Pedido", "Código da loja", "Nome da loja", "Tipo do pedido", "Turno", "Canal de venda", "Id do pedido no parceiro", "Número do pedido no parceiro", "Data da venda", "Consumidor", "Tem cupom", "Pagamento", "Está cancelado", "Motivo do cancelamento", "Itens", "Entrega", "Valor Entregador", "Entregador", "Bairro", "CEP", "Acréscimo", "Motivo de acréscimo", "Desconto", "Motivo do desconto", "Total", "Total taxa de serviço"];
const formas = ["Débito Master", "Crédito Visa", "Pago Online via Pix", "Dinheiro", "Débito Elo"];
const linhas = []; let totalEsperado = 0;
for (let i = 0; i < N; i++) { const dia = String(1 + Math.floor(i / 100)).padStart(2, "0"); const m = i % 100; const v = 10 + (i % 40); totalEsperado += v; linhas.push(["Ficha", null, null, "F", "Dia", null, null, null, `${dia}/11/2026 ${String(10 + Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`, "Consumidor não identificado", "N", formas[i % 5], "N", null, v, null, null, null, null, "", 0, "", 0, "", v, 0]); }
const arquivo = join(fotos, "vendas-sinteticas.xlsx"); writeFileSync(arquivo, xlsx([{ nome: "Vendas por período", linhas: [CAB, ...linhas] }]));
const esperado = `R$ ${Math.floor(totalEsperado)},00`.replace(/\B(?=(\d{3})+(?!\d))/g, ".");

const resultados = [];
const registrar = (nome, ok, detalhe = "") => { resultados.push(ok); console.log(`${ok ? "OK   " : "FALHA"} ${nome}${detalhe ? ` — ${detalhe}` : ""}`); };
const STUB = "window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:'t'}}}),refreshSession:async()=>({data:{session:{access_token:'t'}},error:null})}})};";
const srv = await iniciarPlataformaSimulada({ pasta, unidadeIndice: 0, preparar: async (x) => { await x.nucleo.configurarContaFinanceira(x.contexto(x.unidades[0].id), { tipo: "CAIXA_FISICO", nome: "Caixa" }); } });
const browser = await chromium.launch(process.env.FV2_CHROME_EXE ? { executablePath: process.env.FV2_CHROME_EXE } : {});
async function novoNavegador() {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: "pt-BR" });
  await ctx.addInitScript(() => { try { sessionStorage.setItem("cd.contextToken", "contexto-simulado"); } catch { /* sem armazenamento */ } });
  await ctx.route("**/*", (r) => { const u = r.request().url(); if (u.startsWith(srv.url)) return r.continue(); if (u.includes("cdn.jsdelivr.net")) return r.fulfill({ status: 200, contentType: "text/javascript", body: STUB }); return r.abort(); });
  const page = await ctx.newPage(); page.setDefaultTimeout(30000);
  page.on("pageerror", (e) => console.log("  pageerror:", e.message));
  page.on("response", async (r) => { if (r.url().includes("importacao-resultado")) console.log("  resultado", r.status(), r.url().replace(srv.url, ""), (await r.text().catch(() => "")).slice(0, 300)); });
  return { ctx, page };
}
const abrirImportacoes = async (page) => {
  await page.goto(`${srv.url}/financeiro-v2/?modo=plataforma#/saipos`);
  await page.waitForFunction(() => document.documentElement.dataset.dados === "disponivel" && !document.querySelector(".esqueleto-pagina"), null, { timeout: 30000 });
  await page.locator('[data-aba-canal="importacoes"]').first().click();
  await page.locator("[data-centro-importacao]").first().waitFor();
  return page.locator("[data-centro-importacao]").first();
};

// ---------------------------------------------------------------- navegador 1: envia, confirma e começa a aplicar; a rede cai na 2ª chamada
const um = await novoNavegador();
let chamadasLote = 0;
await um.ctx.route("**/propostas/aprovar-e-aplicar-prontas", (r) => { chamadasLote += 1; return chamadasLote === 2 ? r.abort("connectionreset") : r.continue(); });
let centro = await abrirImportacoes(um.page);
await centro.locator("input[data-arquivos]").setInputFiles(arquivo);
const sel = centro.locator("select[data-campo=tipoRelatorio]").first();
if (!(await sel.inputValue())) await sel.selectOption("SAIPOS_VENDAS");
await centro.locator("input[data-campo=periodoInicio]").first().fill("2026-11-01");
await centro.locator("input[data-campo=periodoFim]").first().fill("2026-11-05");
await centro.locator("[data-enviar-fila]").click();
await centro.locator("[data-confirmar-fila]").waitFor({ timeout: 60000 });
await centro.locator("input[data-confirmo]").check();
if (await centro.locator("input[data-aceito-pendencias]").count()) { await centro.locator("input[data-aceito-pendencias]").check(); await centro.locator("input[data-justificativa]").fill("Teste sintético de retomada."); }
await centro.locator("[data-confirmar-fila]").click();
await centro.locator("[data-aplicar-fila]").waitFor({ timeout: 60000 });
await centro.locator("input[data-confirmo-aplicar]").check();
await centro.locator("[data-aplicar-fila]").click();
await um.page.waitForFunction(() => /Aplicação incompleta/.test(document.querySelector("[data-fila]")?.innerText ?? ""), null, { timeout: 90000 });
const filaUm = await centro.locator("[data-fila]").innerText();
registrar("rede cai no meio: a importação fica como 'Aplicação incompleta' (nunca 'Aplicado')", /Aplicação incompleta/.test(filaUm) && !/\bAplicado\b/.test(filaUm.replace("Aplicado ao Financeiro", "")));
await um.page.screenshot({ path: join(fotos, "1-interrompida.png"), fullPage: true });
await um.ctx.close(); // fecha o navegador: o estado do frontend desaparece por completo

// ---------------------------------------------------------------- navegador 2 (contexto limpo): só o servidor sabe
const dois = await novoNavegador();
centro = await abrirImportacoes(dois.page);
await dois.page.waitForFunction(() => /Aplicação incompleta/.test(document.querySelector("[data-fila]")?.innerText ?? ""), null, { timeout: 30000 }).catch(() => {});
const filaDois = await centro.locator("[data-fila]").innerText();
registrar("outro navegador (sem sessionStorage): a importação volta pelo SERVIDOR como incompleta", /Aplicação incompleta/.test(filaDois) && /Recuperada do servidor/.test(filaDois), filaDois.replace(/\s+/g, " ").slice(0, 160));
registrar("a importação incompleta NÃO aparece como concluída", !/Aplicado\s*$/m.test(filaDois));
await dois.page.screenshot({ path: join(fotos, "2-recuperada-outro-navegador.png"), fullPage: true });
await centro.locator("input[data-confirmo-aplicar]").check();
await centro.locator("[data-aplicar-fila]").click();
await dois.page.waitForFunction(() => [...document.querySelectorAll("[data-fila] .selo")].some((x) => x.innerText.trim() === "Aplicado"), null, { timeout: 120000 });
const fim = await centro.locator("[data-fila]").innerText();
registrar("continuar conclui: situação 'Aplicado' e nenhuma proposta pendente", /Aplicado/.test(fim) && !/Aplicação incompleta/.test(fim) && !/ainda não aplicada/.test(fim));
registrar(`resultado financeiro calculado no servidor (${esperado})`, fim.includes(esperado), (fim.match(/Aplicado ao Financeiro: (R\$ [\d.,]+)/) ?? [])[1] ?? "");
await dois.page.screenshot({ path: join(fotos, "3-concluida.png"), fullPage: true });
// recarregar: nada volta (não há mais o que retomar) e nada duplica
await dois.page.reload(); centro = await abrirImportacoes(dois.page); await dois.page.waitForTimeout(1500);
registrar("depois de concluída, recarregar não recupera nada", !/Aplicação incompleta/.test(await centro.locator("[data-fila]").innerText()));
await dois.ctx.close(); await browser.close(); await srv.fechar();
const falhas = resultados.filter((x) => !x).length;
console.log(`${resultados.length - falhas}/${resultados.length} verificações · capturas em ${fotos}`);
process.exitCode = falhas ? 1 : 0;
