// DEMONSTRAÇÃO VISUAL do Centro de Importações 3.0 (05/12/2026): Chrome real, plataforma simulada com o núcleo REAL em memória,
// DADOS 100% SINTÉTICOS. Percorre os 10 momentos pedidos e tira fotos em desktop, notebook e celular:
//   1 seleção de 8 arquivos · 2 reconhecimento · 3 fila · 4 prévia unificada · 5 pendências · 6 aplicação segura · 7 resultado ·
//   8 histórico · 9 retomada depois de sair (com REINÍCIO do servidor: memória vazia, mesmo banco, mesmo armazenamento privado
//   simulado) · 10 recuperação depois de falha (a conexão cai na gravação de um arquivo; "Tentar de novo" conclui sem duplicar).
//   FV2_PLAYWRIGHT_PATH=<playwright-core> [FV2_CHROME_EXE=<chrome>] node scripts/fv2/navegadorCentro3.mjs <pastaFrontend> <pastaFotos>
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { iniciarPlataformaSimulada } from "./plataformaSimulada.mjs";
import { UNIDADES } from "./demoInterface.mjs";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.FV2_PLAYWRIGHT_PATH || "playwright-core");
const m = await import(new URL("../../src/modules/financeiro-v2/index.js", import.meta.url));
const { criarCofreTemporario } = await import(new URL("../../src/modules/fv2-integracao/cofreTemporario.js", import.meta.url));
const { criarArmazenamentoDuravelDeImportacoes, criarCofreDeImportacoes } = await import(new URL("../../src/modules/fv2-integracao/cofreImportacoes.js", import.meta.url));
const { xlsx } = await import(new URL("../../test/financeiro-v2/helpers/formatos.js", import.meta.url));
const { texto, unicredExtrato } = await import(new URL("../../test/financeiro-v2/helpers/arquivos.js", import.meta.url));

const [pasta, fotos] = process.argv.slice(2);
mkdirSync(fotos, { recursive: true });
const arquivos = join(fotos, "arquivos-sinteticos"); mkdirSync(arquivos, { recursive: true });

// ------------------------------------------------------------------ 8 arquivos SINTÉTICOS (nomes como vêm dos sistemas)
const LOJA = "SUBWAY LOJA SINTETICA";
const mil = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const BR = (c) => `${mil(Math.floor(c / 100))},${String(c % 100).padStart(2, "0")}`;
const Q = (n) => mil(n); // o SWF imprime a quantidade com separador de milhar
const R$ = (c) => `R$ ${BR(c)}`;
const dataBR = (d) => `${String(d).padStart(2, "0")}/11/2026`;
const DIAS = Array.from({ length: 30 }, (_, i) => i + 1);
const linhaDia = (d) => { const produtos = 380000 + (d % 5) * 9000, entregas = 4000 + (d % 3) * 500, descontos = 2500 + (d % 4) * 250; return { d, produtos, entregas, descontos, total: produtos + entregas - descontos }; };
const dias = DIAS.map(linhaDia);
const total = dias.reduce((s, x) => s + x.total, 0);
const r45 = xlsx([{ nome: "Analise_Faturamento", linhas: [
  ["", "ANÁLISE DE FATURAMENTO"], ["", LOJA], ["", "01/11/2026 a 30/11/2026", "", "", "Hora Inicial:00:00 a Hora Final:23:59"],
  ["", "Data", "Produtos    +", "", "Repiques    +", "Serviços    +", "Tx. Entregas +", "", "Créditos   -", "Descontos   -", "Combos    -", "Especiais    -", "Cortesias    -", "Assinadas   =", "Total        -", "Faturamento =", "", "Diferença"],
  ...dias.map((x) => ["", dataBR(x.d), BR(x.produtos), "", "0,00", "0,00", BR(x.entregas), "", "0,00", BR(x.descontos), "0,00", "0,00", "0,00", "0,00", BR(x.total), BR(x.total), "", "0,00"]),
  ["", ` (${dias.length})`, R$(dias.reduce((s, x) => s + x.produtos, 0)), "", "R$ 0,00", "R$ 0,00", R$(dias.reduce((s, x) => s + x.entregas, 0)), "", "R$ 0,00", R$(dias.reduce((s, x) => s + x.descontos, 0)), "R$ 0,00", "R$ 0,00", "R$ 0,00", "R$ 0,00", R$(total), R$(total), "", "R$ 0,00"],
  ["", "Ter, 01 dez 2026 10:00:00 ", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "Página 1 de", "", " 1"],
] }]);
const [ifq, ifv, nq, nv] = [900, Math.round(total * 0.37), 260, Math.round(total * 0.13)];
const [bq, bv] = [2100, total - ifv - nv];
const r76 = xlsx([{ nome: "Vendas_Canais_Lojas_XLS", linhas: [
  ["", "Delivery", "", "", "", "", "", "", "", "Salão", "", "", "", "", "Total", ""],
  ["", "99Food", "", "iFood", "", "Total Canal", "", "", "", "Balcão", "", "Total Canal", "", "", "", ""],
  [], ["", "Qtd", "Total", "Qtd", "Total", "Qtd", "", "Total", "", "Qtd", "Total", "Qtd", "Total", "", "Qtd", "Total"],
  [`9999 - ${LOJA}`, Q(nq), BR(nv), Q(ifq), BR(ifv), Q(ifq + nq), "", BR(ifv + nv), "", Q(bq), BR(bv), Q(bq), BR(bv), "", Q(bq + ifq + nq), BR(total)],
  [], ["Totais", Q(nq), BR(nv), Q(ifq), BR(ifv), Q(ifq + nq), "", BR(ifv + nv), "", Q(bq), BR(bv), Q(bq), BR(bv), "", Q(bq + ifq + nq), BR(total)],
] }]);
const formas = [["Dinheiro", Math.round(bv * 0.2)], ["Crédito", Math.round(bv * 0.45)], ["Débito", Math.round(bv * 0.25)]]; formas.push(["Pix", bv - formas.reduce((s, [, v]) => s + v, 0)]); formas.push(["iFood", ifv], ["99Food", nv]);
const r03 = xlsx([{ nome: "faturamentoPagamento", linhas: [
  [], ["", "", "", "FATURAMENTO POR TIPO DE PAGAMENTO"], ["", "", "", LOJA], [], ["", "01/11/2026 a 30/11/2026"], ["", "Forma de pagamento", "", "", "", "", "Valor"],
  ...formas.map(([n, v]) => ["", "", n, "", "", "", BR(v)]), ["", "", "", "", "", "", R$(formas.reduce((s, [, v]) => s + v, 0))], ["", "Ter, 01 dez 2026 10:00:00 ", "", "", "", "", "", "Página 1 de", " 1"],
] }]);
const COLUNAS = ["competencia", "fato_gerador", "tipo_lancamento", "descricao_lancamento", "valor", "base_calculo", "percentual_taxa", "pedido_associado_ifood", "pedido_associado_ifood_curto", "motivo_cancelamento", "data_criacao_pedido_associado", "data_repasse_esperada", "valor_transacao", "loja_id", "cnpj", "data_faturamento", "data_apuracao_inicio", "data_apuracao_fim", "valor_cesta_final", "responsavel_transacao", "impacto_no_repasse", "id_saldo", "metodo_pagamento"];
const ifoodLinha = (pedido, fat, loja, valor) => {
  const v = { competencia: fat.slice(0, 7), fato_gerador: "Venda", tipo_lancamento: "Entrada Financeira", descricao_lancamento: "Entrada Financeira", valor, base_calculo: 0, percentual_taxa: 0, pedido_associado_ifood: pedido, pedido_associado_ifood_curto: pedido.slice(0, 4), motivo_cancelamento: "", data_criacao_pedido_associado: fat,
    data_repasse_esperada: "2026-12-09", valor_transacao: 0, loja_id: loja, cnpj: "00000000000000", data_faturamento: fat, data_apuracao_inicio: "2026-11-01", data_apuracao_fim: "2026-11-30", valor_cesta_final: valor, responsavel_transacao: "IFOOD", impacto_no_repasse: "SIM", id_saldo: "S1", metodo_pagamento: "Pix" };
  return COLUNAS.map((k) => v[k]).join(";");
};
const ifood = (loja, n, mes = "11") => texto([COLUNAS.join(";"), ...Array.from({ length: n }, (_, i) => ifoodLinha(randomUUID(), `2026-${mes}-${String(1 + (i % 28)).padStart(2, "0")}T15:00:00.000000Z`, loja, 30 + (i % 7) * 5))].join("\n"));
const CAB99 = ["Data", "Nome do estabelecimento", "ID do loja", "Cidade", "Nome do signatário", "ID do signatário", "Vendas de itens", "Taxas de processamento de pagamento", "Despesas de comissão", "Total de vendas realizadas", "Valor médio dos pedidos", "Recompensas da plataforma", "Pedidos de oferta finalizados", "Valor do repasse", "Receita de pedidos em oferta", "Despesas de marketing"];
const r99 = xlsx([{ nome: "Sheet1", linhas: [CAB99, ...DIAS.slice(0, 10).map((d) => [`2026-11-${String(d).padStart(2, "0")}`, "Loja Sintética", "99-LOJA-SINT", "Cidade Sintética", "Pessoa Sintética", "SIG-1", "300,00", "6,00", "30,00", "6", "50,00", "0,00", "0", "250,00", "0,00", "14,00"])] }]);
const extrato = unicredExtrato({ saldoInicial: 1000000, lancamentos: [{ data: "03/11/2026", historico: "PIX RECEBIDO SINTETICO", valor: 125000 }, { data: "05/11/2026", historico: "TARIFA SINTETICA", valor: -2500 }, { data: "10/11/2026", historico: "REPASSE IFOOD SINTETICO", valor: 480000 }] });
const LOTE = [
  ["relatorio (45).xlsx", r45], ["Vendas_Canais_Lojas_XLS.xlsx", r76], ["faturamentoPagamento.xlsx", r03],
  ["conciliacao-financeira (1).csv", ifood("65123", 120)], ["conciliacao-financeira (2).csv", ifood("3827349", 40)],
  ["Dados da loja.xlsx", r99], ["extrato-novembro.csv", extrato], ["foto-comprovante.jpg", new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])],
].map(([nome, conteudo]) => { const p = join(arquivos, nome); writeFileSync(p, conteudo); return p; });

// ------------------------------------------------------------------ plataforma: mesmo banco e mesmo armazenamento privado no "reinício"
const objetos = new Map(); // armazenamento PRIVADO simulado (mesma API do Supabase Storage)
const storage = {
  async getBucket() { return { data: { public: false }, error: null }; },
  from: () => ({
    async list(p, { search } = {}) { return { data: [...objetos.entries()].filter(([k]) => k.startsWith(`${p}/`)).map(([k, v]) => ({ name: k.slice(p.length + 1), created_at: v.em })).filter((x) => !search || x.name.includes(search)), error: null }; },
    async upload(c, conteudo) { objetos.set(c, { conteudo: Uint8Array.from(conteudo), em: new Date().toISOString() }); return { error: null }; },
    async download(c) { const o = objetos.get(c); return o ? { data: { type: "application/octet-stream", arrayBuffer: async () => o.conteudo.buffer.slice(0) }, error: null } : { data: null, error: {} }; },
    async remove(l) { for (const c of l) objetos.delete(c); return { error: null }; },
  }),
};
const duravel = criarArmazenamentoDuravelDeImportacoes({ supabase: { storage }, bucket: "privado-simulado", prefixo: "fv2-importacoes" });
const unidade = UNIDADES[1].id;
const preparar = async ({ nucleo, contexto, unidades }) => {
  const c = contexto(unidades[1].id);
  await nucleo.configurarUnidade(c, { nomeExibicao: "Subway Saci (sintética)", justificativa: "demonstração" });
  await nucleo.configurarFontesDeFaturamento(c, { fontes: ["SWF", "IFOOD", "NOVENTA_E_NOVE_FOOD"], justificativa: "demonstração" });
  // Outubro já importado (as lojas já têm nome na configuração da unidade, como na produção).
  for (const loja of ["65123", "3827349"]) {
    const r = await nucleo.receberArquivoParaImportacao(c, { fonte: "IFOOD", tipoRelatorio: "IFOOD_CONCILIACAO", tipoMime: "text/csv", conteudo: ifood(loja, 6, "10"), periodoInicio: "2026-10-01", periodoFim: "2026-10-31" });
    await nucleo.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: "Outubro sintético." });
  }
  const nomes = { 65123: "Subway Sanduíches", 3827349: "Subway Saladas" };
  for (const [loja, nome] of Object.entries(nomes)) await nucleo.nomearLojaIfood(c, { loja, nome, justificativa: "Nomes comerciais das lojas." }).catch((e) => console.log("  (nome da loja)", e.message));
};
let repositorio = null;
let sal = null;
const PORTA = 47000 + Math.floor(Math.random() * 1000);
const subir = (primeira) => iniciarPlataformaSimulada({
  pasta, porta: PORTA, unidadeIndice: 1, relogio: () => new Date("2026-12-05T15:00:00Z"),
  atrasoPorAcao: { "importacao/identificar": 350, "importacao/receber": 900, "importacao/confirmar": 500 },
  ...(primeira ? { preparar } : {}),
  opcoesDaDemo: { repositorio, sal, carregar: primeira, cofre: criarCofreDeImportacoes({ temporario: criarCofreTemporario(), duravel }) },
});

const STUB = "window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:'t'}}}),refreshSession:async()=>({data:{session:{access_token:'t'}},error:null})}})};";
const browser = await chromium.launch(process.env.FV2_CHROME_EXE ? { executablePath: process.env.FV2_CHROME_EXE } : {});
const TELAS = { desktop: { width: 1440, height: 900 }, notebook: { width: 1280, height: 720 }, celular: { width: 390, height: 844, isMobile: true, deviceScaleFactor: 2 } };
const resultados = [];
const registrar = (nome, ok, detalhe = "") => { resultados.push(ok); console.log(`${ok ? "OK   " : "FALHA"} ${nome}${detalhe ? ` — ${detalhe}` : ""}`); };
const esperarAte = async (page, fn, arg, timeout = 60000) => page.waitForFunction(fn, arg, { timeout, polling: 100 });
const clicar = (page, sel) => page.evaluate((x) => { const b = document.querySelector(x); if (b) b.click(); return Boolean(b); }, sel); // botões redesenhados a cada passo
const textoDe = (page) => page.locator("[data-centro-unificado]").innerText();

for (const [tela, viewport] of Object.entries(TELAS)) {
  objetos.clear(); repositorio = m.criarRepositorioMemoria(); sal = randomUUID(); // cada tamanho de tela começa do zero
  let srv = await subir(true);
  const { isMobile, deviceScaleFactor, ...vp } = viewport;
  const ctx = await browser.newContext({ viewport: vp, locale: "pt-BR", ...(isMobile ? { isMobile, hasTouch: true, deviceScaleFactor } : {}) });
  await ctx.addInitScript(() => { try { sessionStorage.setItem("cd.contextToken", "contexto-simulado"); } catch { /* */ } });
  await ctx.route("**/*", (r) => { const u = r.request().url(); if (u.startsWith(`http://127.0.0.1:${PORTA}`)) return r.continue(); if (u.includes("cdn.jsdelivr.net")) return r.fulfill({ status: 200, contentType: "text/javascript", body: STUB }); return r.abort(); });
  let page = await ctx.newPage(); page.setDefaultTimeout(60000);
  page.on("pageerror", (e) => console.log("  pageerror:", e.message));
  // Fotos do que a pessoa VÊ: a tela (sem "página inteira", que repete o menu e o topo fixos no meio da imagem) e, quando há um
  // alvo, a seção inteira (a lista de arquivos, a prévia, as pendências).
  // rolar = a tela com o alvo no topo; secao = só a seção (inteira).
  const foto = async (n, nome, alvo = null, modo = "secao") => {
    const p = join(fotos, `${tela}-${String(n).padStart(2, "0")}-${nome}.png`);
    const el = alvo ? page.locator(alvo).first() : null;
    if (el && await el.count() && await el.isVisible().catch(() => false)) {
      if (modo === "secao") { await el.scrollIntoViewIfNeeded().catch(() => {}); return el.screenshot({ path: p }); }
      await el.evaluate((x) => { const topo = document.querySelector(".topo")?.getBoundingClientRect().height ?? 0; window.scrollTo(0, x.getBoundingClientRect().top + window.scrollY - topo - 12); });
      await page.waitForTimeout(80);
    }
    return page.screenshot({ path: p });
  };
  const abrir = async () => {
    await page.goto(`http://127.0.0.1:${PORTA}/financeiro-v2/?modo=plataforma#/centro-de-importacoes`);
    await page.locator("[data-centro-unificado] [data-zona]").waitFor({ timeout: 60000 });
  };
  console.log(`\n== ${tela} (${vp.width}×${vp.height})`);
  await abrir();
  await foto(0, "inicio");

  // 1 — seleção de 8 arquivos
  await page.locator("[data-centro-unificado] input[data-arquivos]").setInputFiles(LOTE);
  await page.waitForTimeout(150);
  await foto(1, "selecao-8-arquivos", "[data-arquivos-lista]", "rolar");
  registrar(`${tela}: 8 arquivos na lista`, (await page.locator("[data-arquivos-lista] tbody tr").count()) === 8);

  // 2 — reconhecimento (identificação pelo conteúdo) e 3 — fila (análise um por vez, com barra de progresso)
  await esperarAte(page, () => /Analisando/.test(document.querySelector("[data-progresso]")?.innerText ?? ""));
  await foto(2, "reconhecimento", "[data-progresso]", "rolar");
  const t2 = await textoDe(page);
  registrar(`${tela}: lojas com nome comercial`, /Subway Sanduíches/.test(t2) && /Subway Saladas/.test(t2), t2.match(/Loja: [^\n]+/g)?.join(" | "));
  registrar(`${tela}: arquivo sem formato reconhecido não trava o lote`, /Requer atenção/.test(t2));
  await esperarAte(page, () => document.querySelectorAll("[data-arquivos-lista] tbody tr").length && /de 7/.test(document.querySelector("[data-progresso]")?.innerText ?? "") && /— [23] de/.test(document.querySelector("[data-progresso]")?.innerText ?? ""));
  await foto(3, "fila", "[data-progresso]", "rolar");
  // Sair no meio: pede para parar depois do arquivo atual (o restante fica só no navegador).
  await clicar(page, "[data-parar]");
  await esperarAte(page, () => !document.querySelector("[data-parar]") && !/Parando/.test(document.querySelector("[data-progresso]")?.innerText ?? ""));
  const recebidosAntes = await page.evaluate(() => [...document.querySelectorAll("[data-arquivos-lista] tbody tr")].filter((tr) => /Recebido pelo servidor/.test(tr.innerText)).length);
  const soLocalAntes = await page.evaluate(() => [...document.querySelectorAll("[data-arquivos-lista] tbody tr")].filter((tr) => /Só neste navegador/.test(tr.innerText)).length);
  registrar(`${tela}: parou no meio — recebidos × só no navegador`, recebidosAntes > 0 && soLocalAntes > 0, `${recebidosAntes} recebidos, ${soLocalAntes} só no navegador`);
  await foto(4, "antes-de-sair", "[data-arquivos-lista]");

  // 9 — sair, REINICIAR o servidor (memória vazia; mesmo banco; mesmo armazenamento privado) e voltar
  await page.close();
  await srv.fechar();
  srv = await subir(false);
  page = await ctx.newPage(); page.setDefaultTimeout(60000); page.on("pageerror", (e) => console.log("  pageerror:", e.message));
  await abrir();
  await esperarAte(page, () => /continuam no servidor/.test(document.querySelector("[data-retomada]")?.innerText ?? ""));
  await page.waitForTimeout(300);
  await foto(9, "retomada-apos-reinicio", "[data-retomada]", "rolar");
  const t9 = await textoDe(page);
  registrar(`${tela}: retomada mostra o que o servidor recebeu`, /continuam no servidor/.test(t9));
  registrar(`${tela}: não enviado NÃO é prometido (pede o arquivo de novo)`, /escolha este arquivo de novo/.test(t9));
  // Escolhe de novo só o que não tinha sido enviado.
  const faltam = await page.evaluate(() => [...document.querySelectorAll("[data-arquivos-lista] tbody tr")].filter((tr) => /escolha este arquivo de novo/.test(tr.innerText)).map((tr) => tr.querySelector(".cimp-nome")?.textContent));
  await page.locator("[data-centro-unificado] input[data-arquivos]").setInputFiles(LOTE.filter((p) => faltam.some((n) => p.endsWith(n))));
  await esperarAte(page, () => !document.querySelector("[data-parar]") && /Atualizações seguras|Aplicar atualizações seguras|data-aplicar/.test(document.querySelector("[data-acoes]")?.innerHTML ?? ""), null, 120000).catch(() => {});
  for (const id of await page.evaluate(() => [...document.querySelectorAll("[data-remover]")].filter((b) => /escolha este arquivo de novo/.test(b.closest("tr")?.innerText ?? "")).map((b) => b.dataset.remover))) await clicar(page, `[data-remover="${id}"]`);

  // 4 — prévia unificada e 5 — pendências
  await foto(5, "previa-unificada", "[data-previa]");
  const tp = await page.locator("[data-previa]").innerText();
  registrar(`${tela}: prévia unificada com registros novos e cobertura`, /Registros novos/.test(tp) && /Cobertura/.test(tp));
  await foto(6, "pendencias", "[data-pendencias]");
  registrar(`${tela}: central de pendências explica o que fazer`, /o que fazer/i.test(await page.locator("[data-pendencias]").innerText().catch(() => "")));

  // 6 — aplicação segura (motivo + confirmação); a conexão cai na gravação do 1º arquivo
  await page.locator("[data-justificativa]").fill("Relatórios oficiais de novembro conferidos (demonstração sintética)");
  await page.locator("[data-confirmo]").check();
  await foto(7, "aplicacao-segura", "[data-acoes]");
  srv.falharAcao("importacao/confirmar", 1);
  await clicar(page, "[data-aplicar]");
  await esperarAte(page, () => !document.querySelector("[data-parar]") && !document.querySelector(".cimp-progresso:not(.cimp-progresso--fim)"), null, 120000);
  await page.waitForTimeout(200);
  // 10 — recuperação depois de falha
  const tf = await textoDe(page);
  registrar(`${tela}: falha aparece como recuperável`, /Falha recuperável/.test(tf));
  await foto(10, "falha-recuperavel", "[data-arquivos-lista]");
  if (await clicar(page, "[data-arquivos-lista] [data-tentar]")) {
    await page.waitForTimeout(100);
    await page.locator("[data-confirmo]").check();
    await clicar(page, "[data-aplicar]");
    await esperarAte(page, () => !document.querySelector("[data-parar]") && !document.querySelector(".cimp-progresso:not(.cimp-progresso--fim)"), null, 120000);
    await page.waitForTimeout(200);
  }
  // 7 — resultado
  const tr = await textoDe(page);
  registrar(`${tela}: sem falha depois de tentar de novo`, !/Falha recuperável/.test(tr));
  registrar(`${tela}: aplicados`, /Aplicado/.test(tr), (tr.match(/Aplicado[^\n]*/g) ?? []).slice(0, 4).join(" | "));
  await foto(11, "resultado", "[data-arquivos-lista]");
  // 8 — histórico
  await page.locator(".cimp-historico summary").click().catch(() => {});
  await foto(12, "historico", ".cimp-historico");
  // Sem duplicidade: o mesmo lote inteiro de novo cai nas MESMAS importações (nada novo).
  const antes = await page.evaluate(async () => (await (await fetch("/api/v1/financeiro-v2/api/centro-importacoes", { headers: { authorization: "Bearer t" } })).json().then((j) => (j.dados ?? j)?.historico?.length ?? null)));
  await clicar(page, "[data-limpar]");
  await page.locator("[data-centro-unificado] input[data-arquivos]").setInputFiles(LOTE);
  await esperarAte(page, () => !document.querySelector("[data-parar]") && document.querySelectorAll("[data-arquivos-lista] tbody tr").length === 8 && !document.querySelector(".cimp-progresso:not(.cimp-progresso--fim)"), null, 120000).catch(() => {});
  await page.waitForTimeout(300);
  const depois = await page.evaluate(async () => (await (await fetch("/api/v1/financeiro-v2/api/centro-importacoes", { headers: { authorization: "Bearer t" } })).json().then((j) => (j.dados ?? j)?.historico?.length ?? null)));
  registrar(`${tela}: reenviar o lote inteiro não cria importação nova`, antes !== null && antes === depois, `${antes} → ${depois}`);
  await foto(13, "reenvio-sem-duplicar", "[data-arquivos-lista]");
  await ctx.close();
  await srv.fechar();
}
await browser.close();
console.log(`\n${resultados.filter(Boolean).length}/${resultados.length} verificações OK · fotos em ${fotos}`);
process.exit(resultados.every(Boolean) ? 0 : 1);
