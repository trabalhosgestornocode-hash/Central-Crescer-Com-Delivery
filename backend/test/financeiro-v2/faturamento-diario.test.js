// 04/12/2026 — Faturamento diário (Visão Geral): bruto por canal, cobertura, ticket, participação e resumo do mês. Dados SINTÉTICOS.
// Hoje (relógio do teste) = 25/11/2026. Cada teste monta a unidade do zero.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CODIGO } from "../../src/modules/financeiro-v2/index.js";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";
import { CONSULTAS } from "../../src/modules/fv2-integracao/consultas.js";
import { ORG_B, UNI_B, ctx, montar, rejeita } from "./helpers/cenario.js";
import { xlsx } from "./helpers/formatos.js";

const c = ctx();
const HOJE = () => new Date("2026-11-25T15:00:00.000Z");
const MES = "2026-11";
const CAB = ["Pedido", "Código da loja", "Nome da loja", "Tipo do pedido", "Turno", "Canal de venda", "Id do pedido no parceiro", "Número do pedido no parceiro",
  "Data da venda", "Consumidor", "Tem cupom", "Pagamento", "Está cancelado", "Motivo do cancelamento", "Itens", "Entrega", "Valor Entregador", "Entregador",
  "Bairro", "CEP", "Acréscimo", "Motivo de acréscimo", "Desconto", "Motivo do desconto", "Total", "Total taxa de serviço"];
const ficha = (quando, pagamento, itens) => ["Ficha", null, null, "F", "Dia", null, null, null, quando, "Consumidor não identificado", "N", pagamento, "N", null, itens, null, null, null, null, "", 0, "", 0, "", itens, 0];
let seq = 0;
const pedido = (canal, quando, pagamento, itens, entrega = 0) => [(seq += 1), "loja-sintetica", "Loja Sintética", "D", "Dia", canal, `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`, String(1000 + seq), quando,
  "Cliente Sintético", "N", pagamento, "N", null, itens, entrega, 0, null, "Bairro Sintético", "00000-000", 0, null, 0, null, itens + entrega, 0];

async function unidade() {
  const { nucleo: n } = montar({ relogio: HOJE });
  const W = (k, b, x = c) => ESCRITAS[k].fazer(n, x, b);
  await W("/configuracoes/unidade", { nomeExibicao: "Unidade sintética", justificativa: "Teste." });
  const caixa = await n.configurarContaFinanceira(c, { tipo: "CAIXA_FISICO", nome: "Caixa" });
  const cal = async (canal, mes = MES, x = c) => CONSULTAS["/calendario-faturamento"](n, x, { canal, mes });
  const dia = (calendario, data) => calendario.dias.find((d) => d.data === data);
  const importar = async (linhas, inicio, fim, { aplicar = true } = {}) => {
    const r = await n.receberArquivoParaImportacao(c, { fonte: "SAIPOS", tipoRelatorio: "SAIPOS_VENDAS", tipoMime: "application/octet-stream", conteudo: xlsx([{ nome: "Vendas por período", linhas: [CAB, ...linhas] }]), periodoInicio: inicio, periodoFim: fim });
    assert.equal(r.importacao.estado, "PRONTO_PARA_IMPORTAR", JSON.stringify(r.previa.erros));
    const imp = (await n.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, ...(r.previa.totalDivergencias ? { aceitarPendencias: true, justificativa: "Pendências sintéticas aceitas." } : {}) })).importacao;
    await n.gerarPropostas(c, { importacaoId: imp.id, contaCaixaId: caixa.id });
    if (aplicar) await W("/propostas/aprovar-e-aplicar-prontas", { importacao: imp.id });
    return imp;
  };
  return { n, W, cal, dia, importar, caixa };
}
const fechamento = (extra = {}) => ({
  data: "2026-11-05", caixa: "1", responsavelAbertura: "Pessoa A", responsavelFechamento: "Pessoa B", din_abertura: "100,00", din_vendas: "50,00", din_retiradas: "30,00", din_reforcos: "10,00",
  din_informado: "128,00", ...extra,
});
import { COBERTURA_DIA, montarDia, resumirMes, valorDoCanalNoDia } from "../../src/modules/financeiro-v2/aplicacao/faturamentoDiario.js";

const fd = (n, mes = MES, x = c) => CONSULTAS["/faturamento-diario"](n, x, { mes });

test("FD-1 regras puras: total só do que tem valor; parcial quando falta canal; ausência nunca é zero; sem operação é zero confirmado", () => {
  const hoje = "2026-11-25";
  const completo = montarDia("2026-11-20", { BALCAO: { situacao: "DIARIO", brutoCentavos: 412300, pedidos: 91 }, IFOOD: { situacao: "DIARIO", brutoCentavos: 287650, pedidos: 77 }, NOVENTA_E_NOVE_FOOD: { situacao: "DIARIO", brutoCentavos: 150050, pedidos: 40 } }, { hoje });
  assert.deepEqual([completo.cobertura, completo.brutoCentavos, completo.pedidos, completo.ticketCentavos], [COBERTURA_DIA.COMPLETO, 850000, 208, Math.round(850000 / 208)]);
  assert.equal(completo.canais.find((x) => x.canal === "IFOOD").ticketCentavos, Math.round(287650 / 77));
  assert.ok(Math.abs(completo.canais.reduce((s, x) => s + x.participacao, 0) - 1) < 1e-9);
  const parcial = montarDia("2026-11-21", { BALCAO: { situacao: "DIARIO", brutoCentavos: 1000, pedidos: 2 }, IFOOD: { situacao: "SEM_DADOS" }, NOVENTA_E_NOVE_FOOD: { situacao: "PERIODO", periodos: [] } }, { hoje });
  assert.deepEqual([parcial.cobertura, parcial.brutoCentavos, parcial.faltando.map((f) => f.canal)], [COBERTURA_DIA.PARCIAL, 1000, ["IFOOD", "NOVENTA_E_NOVE_FOOD"]]);
  const vazio = montarDia("2026-11-22", { BALCAO: { situacao: "SEM_DADOS" }, IFOOD: { situacao: "SEM_DADOS" } }, { hoje });
  assert.deepEqual([vazio.cobertura, vazio.brutoCentavos, vazio.pedidos], [COBERTURA_DIA.SEM_DADOS, null, null], "sem dado nunca é R$ 0");
  const fechado = montarDia("2026-11-23", { BALCAO: { situacao: "SEM_OPERACAO", brutoCentavos: 0, pedidos: 0 }, IFOOD: { situacao: "SEM_OPERACAO", brutoCentavos: 0, pedidos: 0 } }, { hoje });
  assert.deepEqual([fechado.cobertura, fechado.brutoCentavos], [COBERTURA_DIA.SEM_OPERACAO, 0]);
  assert.equal(montarDia(hoje, { BALCAO: { situacao: "DIARIO", brutoCentavos: 5, pedidos: 1 } }, { hoje }).cobertura, COBERTURA_DIA.PARCIAL, "hoje está em andamento");
  // SWF 76: período de vários dias não é repartido; relatório de UM dia é valor do dia.
  const swfDia = { data: "2026-11-20", estados: ["IMPORTADO"], cobertura: { periodos: [{ periodoInicio: "2026-11-20", periodoFim: "2026-11-20", balcaoCentavos: 412300, vendas: 91 }] } };
  assert.deepEqual([valorDoCanalNoDia("BALCAO", swfDia).situacao, valorDoCanalNoDia("BALCAO", swfDia).brutoCentavos], ["DIARIO", 412300]);
  assert.equal(valorDoCanalNoDia("BALCAO", { ...swfDia, cobertura: { periodos: [{ periodoInicio: "2026-11-01", periodoFim: "2026-11-29", balcaoCentavos: 1, vendas: 1 }] } }).situacao, "PERIODO");
  const r = resumirMes([completo, parcial, vazio, fechado]);
  assert.deepEqual([r.acumuladoCentavos, r.dias.completos, r.dias.parciais, r.dias.semDados, r.dias.semOperacao, r.acumuladoIncompleto], [851000, 1, 1, 1, 1, true]);
  assert.deepEqual([r.melhorDia.data, r.piorDiaCompleto.data, r.mediaDiaCompletoCentavos], ["2026-11-20", "2026-11-20", 850000], "média e extremos só de dias completos");
});

test("FD-2 unidade SAIPOS: balcão do relatório vira valor do dia; iFood/99Food sem fonte oficial deixam o dia PARCIAL; marcar sem operação completa", async () => {
  const { n, W, importar } = await unidade();
  await importar([ficha("02/11/2026 12:00", "Dinheiro", 15), ficha("02/11/2026 12:10", "Débito Master", 25), pedido("Anota.ai", "03/11/2026 19:00", "Online Anotaai", 20, 5)], "2026-11-02", "2026-11-04");
  const r = await fd(n);
  const d2 = r.dias.find((d) => d.data === "2026-11-02");
  const balcao = d2.canais.find((x) => x.canal === "BALCAO");
  assert.deepEqual([balcao.situacao, balcao.brutoCentavos, balcao.pedidos, balcao.ticketCentavos], ["DIARIO", 4000, 2, 2000]);
  assert.equal(d2.cobertura, "PARCIAL", "iFood e 99Food sem relatório oficial");
  assert.equal(r.dias.find((d) => d.data === "2026-11-10").cobertura, "SEM_DADOS");
  assert.equal(r.dias.find((d) => d.data === "2026-11-10").brutoCentavos, null);
  assert.equal(r.dias.find((d) => d.data === "2026-11-28").cobertura, "FUTURO");
  for (const canal of ["IFOOD", "NOVENTA_E_NOVE_FOOD"]) await W("/calendario-faturamento/sem-operacao", { canal, data: "2026-11-02", justificativa: "Canal fechado neste dia (sintético)." });
  const r2 = await fd(n);
  const d2b = r2.dias.find((d) => d.data === "2026-11-02");
  assert.deepEqual([d2b.cobertura, d2b.brutoCentavos, d2b.pedidos], ["COMPLETO", 4000, 2]);
  assert.equal(r2.resumo.dias.completos >= 1, true);
  assert.equal(r2.resumo.acumuladoCentavos, 4000 + 2500, "balcão 02/11 + Anota AI 03/11");
  assert.equal(r2.anterior.mes, "2026-10");
  assert.equal(r2.resumo.acumuladoIncompleto, true);
});

test("FD-3 só leitura, permissão e isolamento: consultar não grava nada; outra unidade não enxerga; mês inválido recusado", async () => {
  const { n, importar } = await unidade();
  await importar([ficha("02/11/2026 12:00", "Dinheiro", 15)], "2026-11-02", "2026-11-02");
  const antes = (await n.consultarRegistros(c, { tipo: "LANCAMENTO" })).length;
  await fd(n);
  assert.equal((await n.consultarRegistros(c, { tipo: "LANCAMENTO" })).length, antes);
  await rejeita(fd(n, "2026-13"), CODIGO.DATA_INVALIDA);
  await rejeita(fd(n, MES, ctx(undefined, undefined, [])), CODIGO.PERMISSAO_INSUFICIENTE);
  const outra = await fd(n, MES, ctx(ORG_B, UNI_B)).catch((e) => e);
  assert.ok(outra instanceof Error || outra.resumo.acumuladoCentavos === 0, "outra unidade nunca vê o faturamento desta");
});
