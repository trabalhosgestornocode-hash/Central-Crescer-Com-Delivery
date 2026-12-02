// Financeiro 3.0 (02/12) — 76 do SWF (vendas por canal, SEM período impresso) recebido ACUMULADO e com período declarado errado.
// Prova do período pelo 45 (análise de faturamento por dia). Dados SINTÉTICOS (os reais ficam fora do repositório).
import { test } from "node:test";
import assert from "node:assert/strict";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";
import { ctx, montar } from "./helpers/cenario.js";
import { xlsx } from "./helpers/formatos.js";

const c = ctx();
const AGORA = new Date("2026-11-20T15:00:00.000Z");
const JUST = "Conferido com os relatórios sintéticos do SWF.";
const LOJA = "SUBWAY LOJA SINTETICA";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const brl = (c) => (c / 100).toFixed(2).replace(".", ",");
const r76 = ({ n, i, b }) => { const t = brl(n + i + b); const row = (rot) => [rot, "1", brl(n), "1", brl(i), "2", "", brl(n + i), "", "1", brl(b), "1", brl(b), "", "3", t]; return xlsx([{ nome: "Vendas_Canais_Lojas_XLS", linhas: [
  ["", "Delivery", "", "", "", "", "", "", "", "Salão", "", "", "", "", "Total", ""],
  ["", "99Food", "", "iFood", "", "Total Canal", "", "", "", "Balcão", "", "Total Canal", "", "", "", ""],
  [], ["", "Qtd", "Total", "Qtd", "Total", "Qtd", "", "Total", "", "Qtd", "Total", "Qtd", "Total", "", "Qtd", "Total"],
  row(`9999 - ${LOJA}`), [], row("Totais")] }]); };
const br = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const r45 = (dias) => xlsx([{ nome: "Analise_Faturamento", linhas: [
  ["", "ANÁLISE DE FATURAMENTO"], ["", LOJA], ["", `  ${br(dias[0][0])}  a ${br(dias.at(-1)[0])}`, "", "", "Hora Inicial:00:00 a Hora Final:23:59"],
  ["", "Data", "Produtos    +", "", "Repiques    +", "Serviços    +", "Tx. Entregas +", "", "Créditos   -", "Descontos   -", "Combos    -", "Especiais    -", "Cortesias    -", "Assinadas   =", "Total        -", "Faturamento =", "", "Diferença"],
  ...dias.map(([d, v]) => ["", br(d), brl(v), "", "0,00", "0,00", "0,00", "", "0,00", "0,00", "0,00", "0,00", "0,00", "0,00", brl(v), brl(v), "", "0,00"]),
  ["", ` (${dias.length})`, `R$ ${brl(dias.reduce((t, x) => t + x[1], 0))}`, "", "R$ 0,00", "R$ 0,00", "R$ 0,00", "", "R$ 0,00", "R$ 0,00", "R$ 0,00", "R$ 0,00", "R$ 0,00", "R$ 0,00", `R$ ${brl(dias.reduce((t, x) => t + x[1], 0))}`, `R$ ${brl(dias.reduce((t, x) => t + x[1], 0))}`, "", "R$ 0,00"],
] }]);
const DIAS = [["2026-11-01", 30000], ["2026-11-02", 30000], ["2026-11-03", 25000], ["2026-11-04", 35000]];

async function preparar({ com45 = true } = {}) {
  const n = montar({ relogio: () => AGORA }).nucleo;
  await ESCRITAS["/configuracoes/unidade"].fazer(n, c, { nomeExibicao: "Subway sintética", justificativa: JUST });
  await n.configurarFontesDeFaturamento(c, { fontes: ["SWF", "IFOOD", "NOVENTA_E_NOVE_FOOD"], lojasSwf: [LOJA], justificativa: JUST });
  if (com45) await importar(n, "SWF_ANALISE_FATURAMENTO", r45(DIAS), "2026-11-01", "2026-11-04");
  return n;
}
async function importar(n, tipo, conteudo, inicio, fim) {
  const r = await n.receberArquivoParaImportacao(c, { fonte: "OUTRO", tipoRelatorio: tipo, tipoMime: XLSX, conteudo, periodoInicio: inicio, periodoFim: fim });
  assert.equal(r.importacao.estado, "PRONTO_PARA_IMPORTAR", JSON.stringify(r.previa?.erros));
  return (await n.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST })).importacao;
}
const propostasDe = async (n, imp) => { await n.gerarPropostas(c, { importacaoId: imp.id }); return (await n.listarPropostas(c, { operacao: "VENDA_AGREGADA" })).filter((p) => p.importacaoId === imp.id || p.registroIds?.length); };
const aplicar = async (n, p) => { await n.aprovarProposta(c, { propostaId: p.id, justificativa: JUST }); return n.aplicarProposta(c, { propostaId: p.id }); };
const balcao = async (n) => (await n.consultarRegistros(c, { tipo: "LANCAMENTO" })).filter((l) => l.situacao === "ATIVO" && l.canal === "BALCAO");
const codigos = (p) => (p.divergencias ?? []).map((d) => d.codigo);

test("A76-1 acumulado 01–02 → 01–04: só a diferença dos dias novos entra; a receita anterior fica; nada duplica", async () => {
  const n = await preparar();
  const i1 = await importar(n, "SWF_CANAIS", r76({ n: 10000, i: 20000, b: 30000 }), "2026-11-01", "2026-11-02"); // 600,00 = 45 de 01–02
  await n.gerarPropostas(c, { importacaoId: i1.id });
  const [p1] = (await n.listarPropostas(c, { operacao: "VENDA_AGREGADA" }));
  assert.equal(p1.estado, "PROPOSTA");
  await aplicar(n, p1);
  const i2 = await importar(n, "SWF_CANAIS", r76({ n: 20000, i: 40000, b: 50000 }), "2026-11-01", "2026-11-04"); // 1.100,00 ≠ 45 (1.200,00)
  await n.gerarPropostas(c, { importacaoId: i2.id });
  const p2 = (await n.listarPropostas(c, { operacao: "VENDA_AGREGADA" })).find((p) => p.id !== p1.id);
  assert.deepEqual([p2.comando.periodoInicio, p2.comando.periodoFim, p2.comando.receitaBrutaCentavos], ["2026-11-03", "2026-11-04", 20000], "complemento = 500 − 300 dos dias 03–04");
  assert.ok(codigos(p2).includes("COMPLEMENTO_DE_PERIODO_ACUMULADO"));
  assert.equal(p2.comando.complementoDe.valorReconhecidoCentavos, 30000);
  // 76 01–04 = 1.100,00 ≠ 45 de 01–04 (1.200,00): o período não confere → revisão (protege contra arquivo/período errado).
  assert.ok(codigos(p2).includes("PERIODO_DECLARADO_NAO_CONFERE"));
  assert.equal(p2.estado, "AGUARDANDO_REVISAO");
});

test("A76-2 acumulado comprovado pelo 45: complemento aplicado; Balcão = valor acumulado; regerar não cria nada", async () => {
  const n = await preparar();
  const i1 = await importar(n, "SWF_CANAIS", r76({ n: 10000, i: 20000, b: 30000 }), "2026-11-01", "2026-11-02");
  await n.gerarPropostas(c, { importacaoId: i1.id });
  const [p1] = await n.listarPropostas(c, { operacao: "VENDA_AGREGADA" });
  assert.ok(!codigos(p1).includes("PERIODO_DECLARADO_NAO_CONFERE"));
  await aplicar(n, p1);
  const i2 = await importar(n, "SWF_CANAIS", r76({ n: 20000, i: 40000, b: 60000 }), "2026-11-01", "2026-11-04"); // 1.200,00 = 45 de 01–04
  await n.gerarPropostas(c, { importacaoId: i2.id });
  const p2 = (await n.listarPropostas(c, { operacao: "VENDA_AGREGADA" })).find((p) => p.id !== p1.id);
  assert.equal(p2.estado, "PROPOSTA", JSON.stringify(p2.divergencias));
  assert.deepEqual([p2.comando.periodoInicio, p2.comando.receitaBrutaCentavos], ["2026-11-03", 30000]);
  await aplicar(n, p2);
  const r = await balcao(n);
  assert.equal(r.length, 2, "a receita de 01–02 continua; a de 03–04 é nova");
  assert.equal(r.reduce((t, l) => t + l.valorCentavos, 0), 60000, "Balcão acumulado = 600,00, sem duplicar 01–02");
  assert.equal((await n.gerarPropostas(c, { importacaoId: i2.id })).criadas, 0);
});

test("A76-3 período declarado errado (arquivo de 4 dias declarado como 01–02) → revisão, nada aplicado sozinho", async () => {
  const n = await preparar();
  const i = await importar(n, "SWF_CANAIS", r76({ n: 20000, i: 40000, b: 60000 }), "2026-11-01", "2026-11-02");
  await n.gerarPropostas(c, { importacaoId: i.id });
  const [p] = await n.listarPropostas(c, { operacao: "VENDA_AGREGADA" });
  assert.equal(p.estado, "AGUARDANDO_REVISAO");
  assert.ok(codigos(p).includes("PERIODO_DECLARADO_NAO_CONFERE"));
});

test("A76-4 sem o 45 dos dias: segue como antes, com aviso de período não comprovado", async () => {
  const n = await preparar({ com45: false });
  const i = await importar(n, "SWF_CANAIS", r76({ n: 10000, i: 20000, b: 30000 }), "2026-11-01", "2026-11-02");
  await n.gerarPropostas(c, { importacaoId: i.id });
  const [p] = await n.listarPropostas(c, { operacao: "VENDA_AGREGADA" });
  assert.equal(p.estado, "PROPOSTA");
  assert.ok(codigos(p).includes("PERIODO_DECLARADO_NAO_COMPROVADO"));
});

test("A76-5 acumulado MENOR que o já reconhecido (alteração retroativa) → revisão; arquivo antigo depois do novo não aplica nada", async () => {
  const n = await preparar();
  const i1 = await importar(n, "SWF_CANAIS", r76({ n: 10000, i: 20000, b: 30000 }), "2026-11-01", "2026-11-02");
  await n.gerarPropostas(c, { importacaoId: i1.id });
  const [p1] = await n.listarPropostas(c, { operacao: "VENDA_AGREGADA" });
  await aplicar(n, p1);
  const i2 = await importar(n, "SWF_CANAIS", r76({ n: 50000, i: 50000, b: 20000 }), "2026-11-01", "2026-11-04"); // 1.200 total, Balcão 200 < 300
  await n.gerarPropostas(c, { importacaoId: i2.id });
  const p2 = (await n.listarPropostas(c, { operacao: "VENDA_AGREGADA" })).find((p) => p.id !== p1.id);
  assert.equal(p2.estado, "AGUARDANDO_REVISAO");
  assert.ok(codigos(p2).includes("ALTERACAO_RETROATIVA"));
  assert.equal((await balcao(n)).reduce((t, l) => t + l.valorCentavos, 0), 30000, "nada mudou sem decisão");
});
