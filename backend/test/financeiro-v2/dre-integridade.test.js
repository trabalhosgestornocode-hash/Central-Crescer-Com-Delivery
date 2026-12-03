// Financeiro 3.0 (rodada final) — painel de integridade da DRE e evolução mensal. Dados SINTÉTICOS (padrões da auditoria de 03/12).
import { test } from "node:test";
import assert from "node:assert/strict";
import { completudeDoMes } from "../../src/modules/financeiro-v2/dominio/completudeDre.js";
import { integridadeDaDre } from "../../src/modules/financeiro-v2/dominio/integridadeDre.js";
import { comAnaliseHorizontal, mesesAte, variacaoPercentual } from "../../src/modules/financeiro-v2/dominio/evolucao.js";

let seq = 0;
const l = (x) => ({ id: `l${(seq += 1)}`, ...x });
const rec = (canal, d, v = 100000) => l({ natureza: "RECEITA", classificacao: "RECEITA_OPERACIONAL", categoria: "VENDAS", canal, dataOperacao: d, valorCentavos: v });
const desp = (classificacao, categoria, d, v = 5000, extra = {}) => l({ natureza: "DESPESA", classificacao, categoria, dataOperacao: d, valorCentavos: v, ...extra });
const PLANO_SUBWAY = new Set(["VENDAS", "ROYALTIES", "FUNDO_DE_PUBLICIDADE_AFSB", "SALARIOS", "INSUMOS"]);
const PLANO_ACAI = new Set(["VENDAS", "SALARIOS", "INSUMOS", "FRUTAS"]);
const integ = (ativos, { plano = PLANO_SUBWAY, comp = "2026-11", hoje = "2026-12-03", estado = "ABERTA", pendencias = [] } = {}) => {
  const completude = completudeDoMes(ativos, comp, hoje);
  const bruto = ativos.filter((x) => x.natureza === "RECEITA").reduce((s, x) => s + x.valorCentavos, 0);
  return integridadeDaDre({ ativos, competencia: comp, completude, codigosDoPlano: plano, estadoCompetencia: estado, pendencias, brutoCentavos: bruto });
};
const porCodigo = (r) => Object.fromEntries(r.itens.map((i) => [i.codigo, i]));

test("ID-1 franquia: royalties de só 2 semanas com receita no mês inteiro → REVISAR com as semanas faltantes; AFSB ausente → REVISAR", () => {
  const ativos = [
    ...["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"].map((d) => rec("BALCAO", d)),
    desp("CUSTOS_OPERACIONAIS", "INSUMOS", "2026-11-05"), desp("PESSOAL", "SALARIOS", "2026-11-05"),
    desp("DESPESAS_COMERCIAIS", "ROYALTIES", "2026-11-03"), desp("DESPESAS_COMERCIAIS", "ROYALTIES", "2026-11-10"),
  ];
  const r = porCodigo(integ(ativos));
  assert.equal(r.ROYALTIES.situacao, "REVISAR");
  assert.deepEqual(r.ROYALTIES.semanasSemLancamento, ["2026-11-16", "2026-11-23", "2026-11-30"]);
  assert.equal(r.FUNDO_DE_PUBLICIDADE_AFSB.situacao, "REVISAR");
  assert.equal(r.TRIBUTOS.situacao, "REVISAR");
  assert.equal(r.PESSOAL.situacao, "PRESENTE");
});

test("ID-2 empresa SEM franquia: royalties e AFSB são ausência esperada (não se aplica), nunca pendência", () => {
  const ativos = [rec("BALCAO", "2026-11-30"), desp("CUSTOS_OPERACIONAIS", "FRUTAS", "2026-11-05")];
  const r = integ(ativos, { plano: PLANO_ACAI });
  const c = porCodigo(r);
  assert.equal(c.ROYALTIES.situacao, "AUSENCIA_ESPERADA");
  assert.equal(c.FUNDO_DE_PUBLICIDADE_AFSB.situacao, "AUSENCIA_ESPERADA");
  assert.equal(c.ROYALTIES.origem, null);
});

test("ID-3 lançamento gigante com contrapartida negativa ('erro de digitação') → inconsistências; reversão tipada não é acusada", () => {
  const ativos = [
    rec("BALCAO", "2026-11-30", 50000000),
    desp("DESPESAS_COMERCIAIS", "ROYALTIES", "2026-11-10", 87654300), desp("DESPESAS_COMERCIAIS", "ROYALTIES", "2026-11-10", -86543200, { descricao: "Erro de digitação" }),
    desp("DESPESAS_PLATAFORMAS", "MENSALIDADE_IFOOD", "2026-11-10", -7300, { reversao: { tipo: "ESTORNO" } }),
  ];
  const c = porCodigo(integ(ativos));
  assert.equal(c.INCONSISTENCIAS.situacao, "REVISAR");
  assert.equal(c.INCONSISTENCIAS.quantidade, 2);
  assert.ok(c.INCONSISTENCIAS.detalhes.every((d) => d.categoria === "ROYALTIES"));
});

test("ID-4 canais: receita do iFood só até 17/11 → cobertura REVISAR; iFood sem comissão no canal → taxas REVISAR", () => {
  const ativos = [rec("BALCAO", "2026-11-30"), rec("IFOOD", "2026-11-17"), desp("CUSTOS_OPERACIONAIS", "INSUMOS", "2026-11-05")];
  const c = porCodigo(integ(ativos, { plano: PLANO_ACAI }));
  assert.equal(c.FATURAMENTO_IFOOD.situacao, "REVISAR");
  assert.equal(c.FATURAMENTO_IFOOD.ate, "2026-11-17");
  assert.equal(c.FATURAMENTO_IFOOD.origem.rota, "#/ifood?aba=importacoes");
  assert.equal(c.FATURAMENTO_BALCAO.situacao, "PRESENTE");
  assert.equal(c.TAXAS.situacao, "REVISAR");
});

test("ID-5 estados: homologada = ausências comprovadas e estado HOMOLOGADA; mês em curso = tributo/royalties indisponíveis; fechamento preliminar = EM_REVISAO", () => {
  const ativos = [rec("BALCAO", "2026-10-31"), desp("CUSTOS_OPERACIONAIS", "INSUMOS", "2026-10-05")];
  const h = integ(ativos, { comp: "2026-10", estado: "FECHAMENTO_HOMOLOGADO", plano: PLANO_ACAI });
  assert.equal(h.estado, "HOMOLOGADA");
  assert.equal(porCodigo(h).TRIBUTOS.situacao, "AUSENCIA_COMPROVADA");
  assert.equal(h.contagem.REVISAR, 0);
  const atual = integ([rec("BALCAO", "2026-12-02")], { comp: "2026-12", hoje: "2026-12-03" });
  assert.equal(atual.estado, "PROVISORIA");
  assert.equal(porCodigo(atual).TRIBUTOS.situacao, "INDISPONIVEL");
  assert.equal(porCodigo(atual).ROYALTIES.situacao, "INDISPONIVEL");
  assert.equal(integ(ativos, { comp: "2026-10", estado: "FECHAMENTO_PRELIMINAR" }).estado, "EM_REVISAO");
});

test("ID-6 competência e classificação: despesa com data do mês anterior e pendências de classificação aparecem com a origem", () => {
  const ativos = [rec("BALCAO", "2026-11-30"), desp("TRIBUTOS", "TRIBUTOS_DIVERSOS", "2026-10-20", 90000, { descricao: "DAS" })];
  const c = porCodigo(integ(ativos, { pendencias: [{ gravidade: "CLASSIFICACAO", valorCentavos: 1200 }, { gravidade: "PARCIAL" }] }));
  assert.equal(c.COMPETENCIAS.situacao, "REVISAR");
  assert.equal(c.COMPETENCIAS.detalhes[0].descricao, "DAS");
  assert.deepEqual([c.CLASSIFICACAO.quantidade, c.CONCILIACOES.quantidade], [1, 1]);
  assert.equal(c.CLASSIFICACAO.origem.rota, "#/conferencias");
});

test("EV-1 evolução: meses em ordem, variação contra o anterior; desconhecido e base zero sem variação", () => {
  assert.deepEqual(mesesAte("2026-02", 4), ["2025-11", "2025-12", "2026-01", "2026-02"]);
  const r = comAnaliseHorizontal([
    { competencia: "2026-09", linhas: [{ codigo: "A", valorCentavos: null }, { codigo: "B", valorCentavos: 0 }] },
    { competencia: "2026-10", linhas: [{ codigo: "A", valorCentavos: 1000 }, { codigo: "B", valorCentavos: 500 }] },
    { competencia: "2026-11", linhas: [{ codigo: "A", valorCentavos: 1500 }, { codigo: "B", valorCentavos: -500 }] },
  ]);
  assert.equal(r[0].linhas[0].variacao, null);
  assert.equal(r[1].linhas[0].variacao, null); // anterior desconhecido
  assert.deepEqual(r[1].linhas[1].variacao, { centavos: 500, centesimosDePonto: null }); // base zero
  assert.deepEqual(r[2].linhas[0].variacao, { centavos: 500, centesimosDePonto: 5000 });
  assert.deepEqual(r[2].linhas[1].variacao, { centavos: -1000, centesimosDePonto: -20000 });
  assert.equal(variacaoPercentual(-500, -1000), 5000); // prejuízo menor = melhora
});

import { resumoExecutivo } from "../../src/modules/financeiro-v2/dominio/resumoExecutivo.js";
test("RE-1 resumo executivo: lucro bruto, resultado operacional (servidor) e margens sobre o bruto; nulo propaga; confiabilidade da completude", () => {
  const linhas = [["FATURAMENTO_BRUTO_PROPRIO", 100000], ["DEDUCOES_COMERCIAIS", -5000], ["RECEITA_LIQUIDA_COMERCIAL", 95000], ["CUSTOS_OPERACIONAIS", -30000], ["RESULTADO_APOS_CUSTOS", 65000], ["DESPESAS_OPERACIONAIS", -40000], ["RESULTADO_FINANCEIRO", -1000], ["DEMAIS_EFEITOS_GERENCIAIS", 0], ["RESULTADO_GERENCIAL", 24000]].map(([codigo, valorCentavos]) => ({ codigo, valorCentavos }));
  const r = resumoExecutivo(linhas, { margemConfiavel: false, cmvConfiavel: true });
  const I = Object.fromEntries(r.itens.map((i) => [i.codigo, i]));
  assert.equal(I.RESULTADO_OPERACIONAL.valorCentavos, 25000);
  assert.deepEqual(r.margens, { bruta: 6500, operacional: 2500, liquida: 2400, cmv: 3000 });
  assert.deepEqual(r.confiavel, { margem: false, cmv: true });
  const vazio = resumoExecutivo(linhas.map((l) => ({ ...l, valorCentavos: null })));
  assert.ok(vazio.itens.every((i) => i.valorCentavos === null && i.centesimosDoBruto === null));
  assert.equal(vazio.confiavel.margem, null);
});

import { comEscalaDoGrafico } from "../../src/modules/financeiro-v2/dominio/evolucao.js";
test("EV-2 geometria do gráfico: milésimos do maior valor absoluto; desconhecido fica nulo", () => {
  const m = (b, r) => ({ linhas: [{ codigo: "FATURAMENTO_BRUTO_PROPRIO", valorCentavos: b }, { codigo: "RECEITA_LIQUIDA_COMERCIAL", valorCentavos: b }, { codigo: "RESULTADO_GERENCIAL", valorCentavos: r }] });
  const g = comEscalaDoGrafico([m(200000, -50000), m(100000, 20000), m(null, null)]).map((x) => x.grafico);
  assert.deepEqual(g, [{ bruto: 1000, liquida: 1000, resultado: -250 }, { bruto: 500, liquida: 500, resultado: 100 }, { bruto: null, liquida: null, resultado: null }]);
});
