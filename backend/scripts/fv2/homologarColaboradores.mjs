// Homologação visual do Colaboradores 3.0 no navegador real (Chrome via Playwright), plataforma SIMULADA, dados 100% SINTÉTICOS (dezembro/2026).
//   FV2_PLAYWRIGHT_PATH=<playwright-core> FV2_CHROME_EXE=<chrome.exe> node scripts/fv2/homologarColaboradores.mjs <pastaFrontend> <pastaSaida>
// Três cenários representam as três unidades (valores de VR/VT configurados POR ID da unidade): Subway Saci, Açaí no Grau Saci e Subway North Shopping.
// Nada é gravado fora da memória deste processo. Relatório JSON com erros de console, estouros de largura e resultados das interações.
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { iniciarPlataformaSimulada } from "./plataformaSimulada.mjs";
process.env.FV2_COLABORADORES = "1";
process.env.FV2_COLABORADORES_PROVISAO = "1";
const aqui = dirname(fileURLToPath(import.meta.url));
(await import(pathToFileURL(join(aqui, "avanteoneSimulado.mjs")))).ligarAvanteOneSimulado();
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.FV2_PLAYWRIGHT_PATH || "playwright-core");
const XLSX = require(join(aqui, "..", "..", "node_modules", "xlsx"));
const [pasta, saida] = process.argv.slice(2);
mkdirSync(saida, { recursive: true });
const AGORA = new Date("2026-12-10T15:00:00Z"); // 10/12 12:00 em Fortaleza/Teresina
const CENARIOS = [
  { id: "subway-saci", nome: "Subway Saci (demo)", vr: 1500, vt: 800, viewports: [[1920, 1080], [1440, 900], [1366, 768], [390, 844]] },
  { id: "acai-no-grau", nome: "Açaí no Grau Saci (demo)", vr: 1500, vt: 800, viewports: [[1440, 900], [390, 844]] },
  { id: "north-shopping", nome: "Subway North Shopping (demo)", vr: 1900, vt: 1080, viewports: [[1440, 900], [390, 844]] },
];
const NOMES = [["Ana Ribeiro", "Atendente"], ["Bruno Matos", "Atendente"], ["Carla Nunes", "Líder de turno"], ["Diego Prado", "Montador"], ["Elisa Moura", "Caixa"], ["Fábio Lima", "Montador"], ["Gabriela Sá", "Atendente"], ["Hugo Reis", "Atendente"], ["Irene Dias", "Atendente"]];
const trab = { tipo: "TRABALHO", entrada: "11:00", saidaIntervalo: "15:00", retornoIntervalo: "16:00", saida: "20:00" };
const noite = { tipo: "TRABALHO", entrada: "18:00", saidaIntervalo: "22:00", retornoIntervalo: "23:00", saida: "06:00" };
const dia = (d) => `2026-12-${String(d).padStart(2, "0")}`;
const domingo = (d) => new Date(`${dia(d)}T00:00:00Z`).getUTCDay() === 0;

const preparar = (cen) => async ({ nucleo: n, contexto, unidades }) => {
  const A = contexto(unidades[0].id); const ids = [];
  for (const [i, [nome, cargo]] of NOMES.entries()) {
    const col = await n.cadastrarColaborador(A, { nome: `${nome} (fictício)`, admissao: "2026-01-05", chave: `hom-${i}` }); ids.push(col.id);
    if (i !== 7) await n.registrarContrato(A, { colaboradorId: col.id, cargo, salarioBaseCentavos: 180000 + i * 5000, cargaMensalHoras: 220, vigenciaInicio: "2026-01-05", fonte: "Contrato fictício", justificativa: "Homologação" }); // Hugo sem salário (pendente)
    await n.registrarLotacao(A, { colaboradorId: col.id, unidadeLotacaoId: unidades[0].id, unidadeLotacaoNome: cen.nome, vigenciaInicio: "2026-01-05", justificativa: "Homologação" });
    await n.vincularIdentificador(A, { colaboradorId: col.id, tipo: "PONTO_EXTERNO", fonte: "SINTETICO", valor: `hom-ext-${i}` });
  }
  // escala de dezembro: 6x1 (domingo folga), Bruno em 12x36 noturno, Irene de férias 07–13
  const grade = {};
  ids.forEach((id, i) => { grade[id] = {}; for (let d = 1; d <= 31; d += 1) { if (i === 1) { if (d % 2 === 0) grade[id][dia(d)] = noite; else grade[id][dia(d)] = { tipo: "FOLGA" }; } else if (i === 8 && d >= 7 && d <= 13) grade[id][dia(d)] = { tipo: "FERIAS" }; else grade[id][dia(d)] = domingo(d) ? { tipo: "FOLGA" } : trab; } });
  const e = await n.criarEscalaGestao(A, { competencia: "2026-12", nome: "Escala de dezembro (homologação)", grade }); await n.aprovarEscalaGestao(A, { escalaId: e.id });
  // marcações até 09/12 + hoje (parcial)
  const regs = []; const m = (i, d, hm, extra = 0) => regs.push({ idExterno: `h-${i}-${d}-${hm}-${extra}`, colaboradorExterno: `hom-ext-${i}`, momento: `${d}T${hm}:00-03:00`, tipo: "INDEFINIDA", revisao: "1" });
  for (let d = 1; d <= 9; d += 1) ids.forEach((_, i) => {
    const g = grade[ids[i]][dia(d)]; if (g.tipo !== "TRABALHO") return;
    if (i === 3 && d === 4) return; // Diego faltou em 04/12 (escalado, sem marcação)
    if (i === 1) { m(i, dia(d), "18:00"); m(i, dia(d), "22:00"); m(i, dia(d), "23:00"); const nx = dia(d + 1); m(i, nx, "06:00"); return; }
    const ent = i === 2 && d === 3 ? "11:25" : "10:58"; m(i, dia(d), ent); m(i, dia(d), "15:00"); m(i, dia(d), "16:00"); m(i, dia(d), i === 0 && d % 2 === 0 ? "21:35" : "20:02");
  });
  m(4, dia(10), "10:59"); // hoje: Elisa em serviço; Fábio ainda sem entrada (atraso em curso); demais aguardando/em intervalo
  m(0, dia(10), "11:01"); m(0, dia(10), "12:00");
  await n.importarMarcacoes(A, { fonte: "SINTETICO", registros: regs });
  // VR/VT: configuração POR ID da unidade; VT só para quem tem elegibilidade configurada; Fábio sem direito
  await n.configurarBeneficio(A, { escopo: "UNIDADE", tipo: "VR", valorCentavos: cen.vr, vigenciaInicio: "2026-12-01", justificativa: "Valor confirmado pela gestão" });
  await n.configurarBeneficio(A, { escopo: "UNIDADE", tipo: "VT", valorCentavos: cen.vt, aplicaATodos: false, vigenciaInicio: "2026-12-01", justificativa: "Valor confirmado pela gestão" });
  for (const i of [0, 2, 3, 4, 6]) await n.configurarBeneficio(A, { escopo: "COLABORADOR", colaboradorId: ids[i], tipo: "VT", valorCentavos: cen.vt, vigenciaInicio: "2026-12-01", justificativa: "Pega ônibus (fictício)" });
  await n.configurarBeneficio(A, { escopo: "COLABORADOR", colaboradorId: ids[5], tipo: "VT", valorCentavos: cen.vt, elegivel: false, vigenciaInicio: "2026-12-01", justificativa: "Mora perto (fictício)" });
  // lançamento manual parcialmente coincidente: VR da Ana de 01 a 03/12 (padrão do formulário de sempre)
  await n.registrarObrigacao(A, { contraparteNova: { tipo: "OUTRO", nome: "Funcionários — Vale-refeição" }, valorOriginalCentavos: 3 * cen.vr, categoria: "VALE_REFEICAO", descricao: `VR - Ana Ribeiro (fictício) | Período: 01/12 a 03/12/2026 | Dias trabalhados: 1, 2, 3 | 3 dias x R$ ${(cen.vr / 100).toFixed(2).replace(".", ",")}`, competencia: "2026-12", dataEmissao: "2026-12-01", vencimento: "2026-12-01" });
};

const xlsx = (abas) => { const wb = XLSX.utils.book_new(); for (const [nm, rows] of abas) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), nm); return Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" })); };
const relatorio = { geradoEm: new Date().toISOString(), cenarios: [] };
const AREAS = [
  ["01-visao-geral", "#/colaboradores?secao=visao"], ["02-equipe", "#/colaboradores?secao=equipe"], ["03-escalas", "#/colaboradores?secao=escalas"], ["04-ponto-calendario", "#/colaboradores?secao=calendario"],
  ["05-ponto-horas", "#/colaboradores?secao=horas"], ["06-beneficios-vrvt", "#/colaboradores?secao=vrvt"], ["07-beneficios-registrados", "#/colaboradores?secao=beneficios"], ["08-fechamento-fluxo", "#/colaboradores?secao=fluxo"],
  ["09-fechamento-conferencia", "#/colaboradores?secao=conferencia"], ["10-fechamento-mes", "#/colaboradores?secao=fechamento"], ["11-integracoes", "#/colaboradores?secao=integracoes"],
];

for (const cen of CENARIOS) {
  const srv = await iniciarPlataformaSimulada({ pasta, relogio: () => AGORA, preparar: preparar(cen), atrasoPorRota: cen === CENARIOS[0] ? { "colaboradores/operacao-dia": 1500 } : {} });
  const browser = await chromium.launch(process.env.FV2_CHROME_EXE ? { executablePath: process.env.FV2_CHROME_EXE } : {});
  const rel = { cenario: cen.id, viewports: [], interacoes: [], erros: [] };
  for (const [w, h] of cen.viewports) {
    const vp = `${w}x${h}`; const dir = join(saida, cen.id, vp); mkdirSync(dir, { recursive: true });
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: "pt-BR", deviceScaleFactor: w < 800 ? 2 : 1 });
    await ctx.addInitScript(() => { try { sessionStorage.setItem("cd.contextToken", "contexto-simulado"); } catch { /* */ } });
    const STUB = "window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:'t'}}}),refreshSession:async()=>({data:{session:{access_token:'t'}},error:null})}})};";
    await ctx.route("**/*", (route) => { const u = route.request().url(); if (u.startsWith(srv.url)) return route.continue(); if (u.includes("cdn.jsdelivr.net")) return route.fulfill({ status: 200, contentType: "text/javascript", body: STUB }); if (u.includes("fonts.g")) return route.continue(); return route.abort(); });
    const page = await ctx.newPage(); const errosVp = [];
    page.on("pageerror", (e) => errosVp.push(`pageerror: ${e}`)); page.on("console", (m) => { if (m.type() === "error") errosVp.push(`console: ${m.text()}`); });
    page.on("response", (r) => { if (r.status() >= 500 && r.url().startsWith(srv.url)) errosVp.push(`HTTP ${r.status()} ${r.url().replace(srv.url, "")}`); });
    const pronto = async () => { await page.waitForTimeout(150); await page.waitForFunction(() => document.documentElement.dataset.dados && document.documentElement.dataset.dados !== "carregando", null, { timeout: 20000 }).catch(() => {}); await page.waitForTimeout(350); };
    await page.goto(`${srv.url}/financeiro-v2/?modo=plataforma#/colaboradores?secao=visao`);
    if (cen === CENARIOS[0] && w === 1920) { await page.waitForTimeout(500); await page.screenshot({ path: join(dir, "00-carregando.png") }); } // estado de carregamento (operação do dia atrasada de propósito)
    await pronto();
    const estouros = [];
    for (const [nome, hash] of AREAS) {
      await page.evaluate((h2) => { location.hash = h2; }, hash); await pronto();
      const larg = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
      if (larg.sw > larg.iw + 2) estouros.push({ area: nome, scrollWidth: larg.sw, viewport: larg.iw });
      await page.screenshot({ path: join(dir, `${nome}.png`), fullPage: true });
    }
    // perfil individual completo (todas as abas)
    await page.evaluate(() => { location.hash = "#/colaboradores?secao=equipe"; }); await pronto();
    const colab = await page.evaluate(() => document.querySelector('[data-secao-colab="perfil"][data-colaborador]')?.dataset.colaborador ?? document.querySelector("[data-colaborador]")?.dataset.colaborador ?? null);
    if (colab) {
      await page.evaluate((c) => { location.hash = `#/colaboradores?secao=perfil&colaborador=${c}`; }, colab); await pronto();
      const abas = await page.locator('.pf-abas [role="tab"]').all();
      for (const [i, aba] of abas.entries()) { await aba.click(); await page.waitForTimeout(250); const nomeAba = (await aba.textContent()).trim().toLowerCase().replace(/[^a-z0-9]+/g, "-"); await page.screenshot({ path: join(dir, `12-perfil-${String(i + 1).padStart(2, "0")}-${nomeAba}.png`), fullPage: true }); }
      rel.perfilAbas = abas.length;
      // competência compartilhada: anterior → vazio/estados; volta
      await page.locator('.pf-comp [data-mes="-1"]').click(); await pronto(); await page.screenshot({ path: join(dir, "13-perfil-competencia-anterior.png"), fullPage: true });
      await page.locator('.pf-comp [data-mes="1"]').click(); await pronto();
    } else rel.interacoes.push({ passo: "perfil", ok: false, nota: "nenhum colaborador encontrado na equipe" });
    // estado vazio: competência futura
    await page.evaluate(() => { location.hash = "#/colaboradores?secao=visao"; }); await pronto();
    await page.locator("#filtro-competencia").fill("2027-03").catch(() => {}); await page.locator("#filtro-competencia").dispatchEvent("change").catch(() => {}); await pronto();
    await page.screenshot({ path: join(dir, "14-estado-vazio-competencia-futura.png"), fullPage: true });
    await page.locator("#filtro-competencia").fill("2026-12").catch(() => {}); await page.locator("#filtro-competencia").dispatchEvent("change").catch(() => {}); await pronto();
    // interações completas só no maior viewport do primeiro cenário e no 1440 dos demais
    if (w === cen.viewports[0][0]) {
      const reg = (passo, ok, nota = "") => { rel.interacoes.push({ passo, ok, nota }); console.log(`${cen.id} ${passo}: ${ok ? "ok" : "FALHOU"} ${nota}`); };
      try {
        // Visão geral: expandir linha, memória de cálculo
        await page.evaluate(() => { location.hash = "#/colaboradores?secao=visao"; }); await pronto();
        await page.locator("[data-ac-exp]").first().click(); await page.locator("[data-ac-verba]").first().click(); await page.waitForTimeout(250);
        const mem = await page.locator(".ac-mem-alvo").first().textContent().catch(() => ""); reg("memória de cálculo abre ao clicar na verba", mem.length > 20 && !/Clique numa verba/.test(mem), mem.slice(0, 80));
        await page.locator(".ac-det").first().scrollIntoViewIfNeeded(); await page.screenshot({ path: join(dir, "20-memoria-de-calculo.png") });
        // Escalas: importar planilha com erro e depois correta
        await page.evaluate(() => { location.hash = "#/colaboradores?secao=escalas"; }); await pronto();
        await page.locator(".ea-imp summary").click();
        const ruim = xlsx([["Escala", [["Colaborador", "Data", "Tipo", "Entrada", "Saída intervalo", "Retorno", "Saída"], ["Ana Ribeiro (fictício)", "2026-12-14", "Trabalho", "18:00", null, null, "06:00"], ["Ana Ribeiro (fictício)", "2026-12-15", "Trabalho", "05:00", null, null, "10:00"], ["Fulana Inexistente", "2026-12-16", "Folga"], ["Bruno", "2026-12-17", "Folga"]]]]);
        await page.locator("[data-escala-arquivo]").setInputFiles({ name: "escala-com-erros.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: ruim }); await page.waitForTimeout(1200);
        const previa = await page.locator("[data-escala-previa]").textContent(); reg("planilha com erros: prévia lista problemas e bloqueia importação", /erro/i.test(previa) && await page.locator("[data-escala-confirmar-planilha][disabled]").count() === 1, previa.slice(0, 90));
        await page.locator(".ea-imp").scrollIntoViewIfNeeded(); await page.screenshot({ path: join(dir, "21-planilha-com-erros.png"), fullPage: true });
        const boa = xlsx([["Matriz", [["Colaborador", 14, 15, 16], ["Ana Ribeiro (fictício)", "11:00-20:00", "11:00-15:00/16:00-20:00", "Folga"], ["Carla Nunes (fictício)", "11:00-20:00", "11:00-20:00", "Folga"]]]]);
        await page.locator("[data-escala-arquivo]").setInputFiles({ name: "escala-correta.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: boa }); await page.waitForTimeout(1200);
        const dis = await page.locator("[data-escala-confirmar-planilha]").isDisabled(); reg("planilha correta habilita importação", !dis);
        if (!dis) { await page.locator("[data-escala-confirmar-planilha]").click(); await pronto(); reg("importação cria rascunho", /RASCUNHO|Rascunho/.test(await page.locator("body").textContent())); await page.screenshot({ path: join(dir, "22-planilha-importada-rascunho.png"), fullPage: true }); }
        // Benefícios: calcular quinzena, aprovar, prévia, gerar
        await page.evaluate(() => { location.hash = "#/colaboradores?secao=vrvt"; }); await pronto();
        await page.locator('[data-ben-form] [name="tipo"]').selectOption("QUINZENAL"); await page.locator('[data-ben-form] [name="quinzena"]').selectOption("1"); await page.locator('[data-ben-cmd="calcular"]').click(); await pronto();
        await page.locator("[data-ac-exp]").first().click(); await page.screenshot({ path: join(dir, "23-vrvt-quinzena-calculada.png"), fullPage: true });
        reg("VR/VT: lançamento manual parcial reconhecido", /Já lançado manualmente/.test(await page.locator("body").textContent()));
        await page.locator('[data-ben-aprovar] [name="justificativa"]').fill("Conferido pela gestão (homologação)"); await page.locator('[data-ben-cmd="aprovar"]').click(); await pronto();
        await page.screenshot({ path: join(dir, "24-vrvt-aprovado-previa-obrigacoes.png"), fullPage: true });
        const temPrevia = await page.locator("[data-obr] .ho-tab tbody tr").count(); reg("prévia das obrigações aparece após aprovar", temPrevia > 0, `${temPrevia} linha(s)`);
        await page.locator('[data-obr-form] [name="justificativa"]').fill("Autorizado (homologação isolada)"); await page.locator('[data-obr-form] [name="confirmo"]').check(); await page.locator("[data-obr-gerar]").click(); await pronto();
        reg("contas a pagar geradas (ambiente isolado)", /conta\(s\) a pagar gerada|Já gerada/.test(await page.locator("body").textContent()));
        await page.screenshot({ path: join(dir, "25-vrvt-contas-geradas.png"), fullPage: true });
        // Fechamento: exportação à contabilidade, se houver controle
        await page.evaluate(() => { location.hash = "#/colaboradores?secao=fechamento"; }); await pronto();
        await page.getByRole("button", { name: /Abrir exportação/ }).first().click().catch(() => {}); await pronto();
        const exp = page.locator('form[data-acao*="fechamento/exportar"] button[type="submit"]').first();
        if (await exp.count()) { await exp.evaluate((b) => { for (let d = b.closest("details"); d; d = d.parentElement?.closest("details")) d.open = true; }); await exp.click({ timeout: 8000 }); await pronto(); reg("exportação à contabilidade acionada", true, (await page.locator(".resultado-acao").first().textContent().catch(() => "")).slice(0, 120)); await page.screenshot({ path: join(dir, "26-exportacao.png"), fullPage: true }); } else reg("exportação à contabilidade: controle não encontrado na tela", false);
      } catch (e) { reg("interações", false, String(e).slice(0, 200)); }
    }
    rel.viewports.push({ viewport: vp, estouros, erros: [...new Set(errosVp)] }); rel.erros.push(...errosVp);
    await ctx.close();
  }
  await browser.close(); await srv.fechar(); relatorio.cenarios.push(rel);
}
writeFileSync(join(saida, "relatorio-homologacao.json"), JSON.stringify(relatorio, null, 2));
console.log(`pronto: ${saida}`);
