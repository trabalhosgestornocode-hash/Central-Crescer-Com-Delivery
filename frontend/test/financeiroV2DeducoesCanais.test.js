// DRE gerencial — deduções dos canais (05/12/2026): telas puras com dados SINTÉTICOS. A tela só apresenta o que o servidor entrega.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deducoesDosCanais, deducoesIfoodPorLoja } from "../financeiro-v2/telasDeducoes.js";
import { comparativoMensal, resumoExecutivo } from "../financeiro-v2/telasEvolucao.js";

const DG = {
  estrutura: { nome: "DEDUCOES_DOS_CANAIS_DE_VENDA", versao: 1 }, deducoesComerciaisCentavos: 9500, custosDosCanaisCentavos: 52500,
  porGrupo: [{ grupo: "IFOOD", nome: "iFood", valorCentavos: 49500, percentualDoBruto: 1269 }, { grupo: "NOVENTA_E_NOVE_FOOD", nome: "99Food", valorCentavos: 8500, percentualDoBruto: 218 }],
  observacao: "Receita líquida GERENCIAL…",
};

test("cartão de deduções: canal, valor e % do bruto; só o iFood abre por loja; retrato anterior explica sem inventar números", () => {
  const h = deducoesDosCanais(DG);
  assert.match(h, /Deduções dos canais/);
  assert.match(h, /data-grupo="IFOOD"[\s\S]*12,69%[\s\S]*data-deducoes-ifood/);
  assert.match(h, /data-grupo="NOVENTA_E_NOVE_FOOD"[\s\S]*2,18%/);
  assert.equal((h.match(/data-deducoes-ifood>/g) ?? []).length, 1);
  assert.match(h, /Entrega Sob Demanda continua nas despesas/);
  assert.doesNotMatch(deducoesDosCanais(DG, { compacto: true }), /data-deducoes-ifood>/);
  const ant = deducoesDosCanais(null);
  assert.match(ant, /estrutura anterior/);
  assert.doesNotMatch(ant, /R\$/);
});

test("iFood por loja: tabela com as lojas e a reconciliação com a DRE (diferença explícita)", () => {
  const d = { lojas: [{ loja: "A", nome: "Subway Teste A", brutoCentavos: 150000, promocoesCentavos: 6000, comissoesCentavos: 18000, taxasCentavos: 2200, anunciosCentavos: 1500, classificadosCentavos: 11000, totalCentavos: 38700, centesimosDoBruto: 2580, receitaLiquidaGerencialCentavos: 111300 }],
    somaDasLojasCentavos: 38700, totalDaDreCentavos: 40200, diferencaCentavos: 1500, observacao: "não é distribuída" };
  const h = deducoesIfoodPorLoja(d);
  assert.match(h, /Subway Teste A/);
  assert.match(h, /25,80%/);
  assert.match(h, /reconciliacao--limite/);
  assert.match(h, /diferença R\$\s?15,00/);
  assert.match(deducoesIfoodPorLoja({ lojas: [] }), /Sem lojas/);
});

test("resumo executivo compacto (Visão Geral) mostra receita bruta, deduções e receita líquida gerencial", () => {
  const itens = [["RECEITA_BRUTA", "Receita bruta", 39000000, 10000], ["DEDUCOES", "Deduções dos canais", -6200000, -1589], ["RECEITA_LIQUIDA", "Receita líquida gerencial", 32800000, 8410],
    ["LUCRO_BRUTO", "Lucro bruto gerencial", 23800000, 6102], ["RESULTADO_LIQUIDO", "Resultado líquido", 1000000, 256]].map(([codigo, nome, valorCentavos, centesimosDoBruto]) => ({ codigo, nome, valorCentavos, centesimosDoBruto }));
  const h = resumoExecutivo({ itens, margens: {}, confiavel: {} }, { compacto: true });
  assert.match(h, /data-resumo="RECEITA_BRUTA"[\s\S]*data-resumo="DEDUCOES"[\s\S]*data-resumo="RECEITA_LIQUIDA"/);
  assert.match(h, /Receita líquida gerencial/);
});

test("comparativo mensal: linha não comparável por estrutura diferente aparece como 'estrutura anterior', nunca como variação", () => {
  const linha = (codigo, valorCentavos, extra = {}) => ({ codigo, nome: codigo, valorCentavos, percentualDoBruto: null, variacao: null, ...extra });
  const ev = { meses: [
    { competencia: "2026-10", linhas: [linha("DEDUCOES_COMERCIAIS", -2000), linha("RESULTADO_GERENCIAL", 5000)] },
    { competencia: "2026-11", linhas: [linha("DEDUCOES_COMERCIAIS", -6000, { semComparacao: "ESTRUTURA_DIFERENTE" }), linha("RESULTADO_GERENCIAL", 5500, { variacao: { centavos: 500, centesimosDePonto: 1000 } })] },
  ] };
  const h = comparativoMensal(ev);
  assert.match(h, /estrutura anterior/);
});
