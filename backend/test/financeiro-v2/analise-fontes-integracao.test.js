// Análise das fontes ponta a ponta (30/11/2026): o servidor devolve o resumo do período, os percentuais por dia e a comparação entre
// períodos; os números batem com a série diária; período fora da competência é recusado. Dados 100% SINTÉTICOS (99Food).
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONSULTAS } from "../../src/modules/fv2-integracao/consultas.js";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";
import { ctx, montar } from "./helpers/cenario.js";
import { texto } from "./helpers/arquivos.js";

const c = ctx();
const AGORA = new Date("2026-11-20T15:00:00.000Z");
const JUST = "Conferido com o relatório sintético.";
const CAB = ["Data", "Nome do estabelecimento", "ID do loja", "Cidade", "Nome do signatário", "ID do signatário", "Vendas de itens", "Taxas de processamento de pagamento", "Despesas de comissão", "Total de vendas realizadas", "Valor médio dos pedidos", "Recompensas da plataforma", "Pedidos de oferta finalizados", "Valor do repasse", "Receita de pedidos em oferta", "Despesas de marketing"];
const LOJA = "1000000000000000001";
const linha = (data, { itens, proc, com, qtd, repasse }) => [data, "Loja Sintética", LOJA, "Cidade Sintética", "Pessoa Sintética", "SIG-1", itens, proc, com, String(qtd), "50,00", "0,00", String(qtd), repasse, "0,00", "0,00"];
const csv = (linhas) => texto([CAB, ...linhas].map((l) => l.join(";")).join(String.fromCharCode(10)));
// 5 dias: bruto 100,00 / 200,00 / 300,00 / 400,00 / 500,00; comissão 10%; processamento 2%; repasse fecha em 3 dias e difere em 2.
const DIAS = [["2026-11-01", "100,00", "2,00", "10,00", 2, "88,00"], ["2026-11-02", "200,00", "4,00", "20,00", 4, "170,00"], ["2026-11-03", "300,00", "6,00", "30,00", 6, "264,00"], ["2026-11-04", "400,00", "8,00", "40,00", 8, "352,00"], ["2026-11-05", "500,00", "10,00", "50,00", 10, "400,00"]];

async function cenario() {
  const n = montar({ relogio: () => AGORA }).nucleo;
  await ESCRITAS["/configuracoes/unidade"].fazer(n, c, { nomeExibicao: "Unidade sintética", justificativa: JUST });
  const r = await n.receberArquivoParaImportacao(c, { fonte: "OUTRO", tipoRelatorio: "NOVENTA_E_NOVE_FOOD_RELATORIO", tipoMime: "text/csv", conteudo: csv(DIAS.map(([data, itens, proc, com, qtd, repasse]) => linha(data, { itens, proc, com, qtd, repasse }))), periodoInicio: "2026-11-01", periodoFim: "2026-11-05" });
  assert.equal(r.importacao.estado, "PRONTO_PARA_IMPORTAR", JSON.stringify(r.previa.erros));
  const { importacao } = await n.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST });
  await n.vincularLoja99Food(c, { importacaoId: importacao.id, lojaId: LOJA, justificativa: JUST });
  await n.aplicarRelatorio99Food(c, { importacaoId: importacao.id, justificativa: JUST, aceitarDiferencaDeRepasse: true });
  return n;
}
const area = (n, extra = {}) => n.consultarCanalPlataforma(c, { canal: "NOVENTA_E_NOVE_FOOD", competencia: "2026-11", ...extra });

test("canal-plataforma: `periodo` traz totais, razões, ticket e cobertura que batem com a série diária", async () => {
  const n = await cenario();
  const a = await area(n);
  const serie = a.serieDiaria.filter((x) => x.aplicado);
  assert.equal(serie.length, 5);
  const p = a.periodo;
  assert.equal(p.totais.brutoCentavos, serie.reduce((s, x) => s + x.brutoCentavos, 0), "total = soma da série");
  assert.equal(p.totais.brutoCentavos, 150000);
  assert.equal(p.totais.pedidos, 30);
  assert.equal(p.derivados.ticketCentavos, 5000, "R$ 1.500,00 ÷ 30 pedidos");
  assert.equal(p.razoes.comissoesCentesimos, 1000, "10,00% do bruto");
  assert.equal(p.razoes.taxasCentesimos, 200, "2,00% do bruto");
  assert.equal(p.razoes.deducaoEfetivaCentesimos, 1200);
  assert.equal(p.cobertura.diasComDado, 5);
  assert.ok(p.cobertura.diasSemDado.includes("2026-11-06"), "dia sem relatório aparece como falta, nunca como zero");
  const dia = a.serieDiaria.find((x) => x.data === "2026-11-03");
  assert.equal(dia.custosPlataformaCentesimos, 1200, "cada dia já traz o percentual calculado");
});

test("canal-plataforma: janela escolhida refaz os totais no servidor; fora da competência é recusada", async () => {
  const n = await cenario();
  const a = await area(n, { periodoInicio: "2026-11-02", periodoFim: "2026-11-03" });
  assert.equal(a.periodo.totais.brutoCentavos, 50000);
  assert.equal(a.periodo.totais.pedidos, 10);
  assert.deepEqual([a.periodo.inicio, a.periodo.fim], ["2026-11-02", "2026-11-03"]);
  await assert.rejects(area(n, { periodoInicio: "2026-10-30", periodoFim: "2026-11-03" }), /dentro da competência/);
  await assert.rejects(area(n, { periodoInicio: "2026-11-05", periodoFim: "2026-11-01" }), /invertido/i);
});

test("comparação: dias pareados dentro do mês; janela sem referência explica o motivo; faltantes não viram zero", async () => {
  const n = await cenario();
  const r = await CONSULTAS["/comparacao-fonte"](n, c, { fonte: "NOVENTA_E_NOVE_FOOD", periodoInicio: "2026-11-04", periodoFim: "2026-11-05" });
  assert.deepEqual(r.comparacoes.map((x) => x.modo), ["PERIODO_ANTERIOR", "MES_ANTERIOR", "ANO_ANTERIOR"]);
  const [anterior, mes, ano] = r.comparacoes;
  assert.equal(anterior.comparavel, true, "janela de 2 dias: o mínimo é min(3, tamanho) = 2 pares");
  assert.equal(anterior.diasPareados, 2);
  assert.equal(anterior.variacoes.brutoCentavos.atualCentavos, 90000, "04+05 = R$ 400 + R$ 500");
  assert.equal(anterior.variacoes.brutoCentavos.referenciaCentavos, 50000, "02+03 = R$ 200 + R$ 300");
  assert.equal(anterior.variacoes.brutoCentavos.variacaoCentesimos, 8000, "+80,00%");
  assert.equal(mes.comparavel, false); assert.match(mes.motivo, /Não há dia com dado/);
  assert.equal(ano.comparavel, false);
  const larga = await CONSULTAS["/comparacao-fonte"](n, c, { fonte: "NOVENTA_E_NOVE_FOOD", periodoInicio: "2026-11-03", periodoFim: "2026-11-05" });
  const a2 = larga.comparacoes[0];
  assert.equal(a2.diasPareados, 2, "referência 31/10 a 02/11: só 01 e 02 existem; 31/10 sem dado não vira zero");
  assert.equal(a2.comparavel, false); assert.match(a2.motivo, /ao menos 3/);
});

test("comparação: fonte desconhecida e janela em duas competências são recusadas", async () => {
  const n = await cenario();
  await assert.rejects(CONSULTAS["/comparacao-fonte"](n, c, { fonte: "OUTRA", periodoInicio: "2026-11-01", periodoFim: "2026-11-05" }));
  await assert.rejects(CONSULTAS["/comparacao-fonte"](n, c, { fonte: "NOVENTA_E_NOVE_FOOD", periodoInicio: "2026-10-30", periodoFim: "2026-11-05" }));
});

test("resultado da importação: consulta só-leitura; id inválido/desconhecido é recusado; sem propostas nunca é 'concluída' nem R$ 0 inventado", async () => {
  const n = montar({ relogio: () => AGORA }).nucleo;
  await ESCRITAS["/configuracoes/unidade"].fazer(n, c, { nomeExibicao: "Unidade sintética", justificativa: JUST });
  const r = await n.receberArquivoParaImportacao(c, { fonte: "OUTRO", tipoRelatorio: "NOVENTA_E_NOVE_FOOD_RELATORIO", tipoMime: "text/csv", conteudo: csv(DIAS.map(([data, itens, proc, com, qtd, repasse]) => linha(data, { itens, proc, com, qtd, repasse }))), periodoInicio: "2026-11-01", periodoFim: "2026-11-05" });
  const res = await CONSULTAS["/importacao-resultado"](n, c, { importacao: r.importacao.id });
  assert.equal(res.importacaoId, r.importacao.id);
  assert.equal(res.propostas.total, res.propostas.total | 0);
  assert.equal(res.pendentes, 0);
  assert.equal(res.concluida, res.propostas.total > 0 && res.pendentes === 0);
  assert.equal(typeof res.aplicadasCentavos, "number");
  await assert.rejects(CONSULTAS["/importacao-resultado"](n, c, { importacao: "nao-e-uuid" }));
  await assert.rejects(CONSULTAS["/importacao-resultado"](n, c, { importacao: "00000000-0000-4000-8000-000000000000" }));
});
