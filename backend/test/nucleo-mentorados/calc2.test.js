// Núcleo Mentorados 2.0 — agrupamentos de calendário, ranking, comparação de períodos livres e composição de custos.
// Rodar: node --test test/nucleo-mentorados/calc2.test.js
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import * as C from "../../src/modules/nucleo-mentorados/calc.js";
import { serieReferencia } from "./fixtures.js";

const serie = serieReferencia();
const r$ = (c) => c / 100;

describe("grupos de calendário", () => {
  test("trimestres recortam a primeira e a última janela e marcam parcial", () => {
    const g = C.gruposCalendario("2024-10", "2025-09", "trimestre");
    assert.deepEqual(g.map((x) => x.rotulo), ["4º tri/24", "1º tri/25", "2º tri/25", "3º tri/25"]);
    assert.ok(g.every((x) => x.meses === 3 && !x.parcial));
    const p = C.gruposCalendario("2024-11", "2025-08", "trimestre");
    assert.deepEqual(p.map((x) => [x.rotulo, x.meses, x.parcial]), [["4º tri/24", 2, true], ["1º tri/25", 3, false], ["2º tri/25", 3, false], ["3º tri/25", 2, true]]);
  });
  test("semestres e anos", () => {
    assert.deepEqual(C.gruposCalendario("2024-10", "2026-09", "semestre").map((x) => x.rotulo), ["2º sem/24", "1º sem/25", "2º sem/25", "1º sem/26", "2º sem/26"]);
    const anos = C.gruposCalendario("2024-10", "2026-09", "ano");
    assert.deepEqual(anos.map((x) => [x.rotulo, x.meses, x.parcial]), [["2024", 3, true], ["2025", 12, false], ["2026", 9, true]]);
    assert.equal(C.gruposCalendario("2025-01", "2025-12", "mes").length, 12);
    assert.throws(() => C.gruposCalendario("2025-01", "2025-12", "quinzena"), RangeError);
  });
  test("a soma dos trimestres é igual ao total do intervalo (nada some nem duplica)", () => {
    const total = C.agregar(serie, "2024-10", "2025-09").totais.valorVendas.total;
    const soma = C.agruparSerie(serie, { inicio: "2024-10", fim: "2025-09", tipo: "trimestre" }).reduce((s, g) => s + g.agregado.totais.valorVendas.total, 0);
    assert.equal(soma, total);
    const ano = C.agruparSerie(serie, { inicio: "2024-10", fim: "2026-09", tipo: "ano" });
    assert.equal(ano.reduce((s, g) => s + g.agregado.totais.valorVendas.total, 0), C.agregar(serie, "2024-10", "2026-09").totais.valorVendas.total);
  });
});

describe("métricas por mês e ranking", () => {
  test("valorDoMes: percentuais e ticket; ausência nunca vira zero", () => {
    const m = serie.find((x) => x.mes === "2026-09");
    assert.equal(C.valorDoMes(m, "pctTaxasMaisServicos"), 18.5);
    assert.equal(C.valorDoMes(m, "ticketMedio"), Math.round(m.valorVendasDesempenho / m.qtdPedidos));
    assert.equal(C.valorDoMes(serie[0], "ticketMedio"), null);
    assert.equal(C.valorDoMes({ mes: "2025-01", valorVendas: 1000, taxasComissoes: null, servicosPromocoes: 10 }, "pctTaxasMaisServicos"), null);
    assert.equal(C.valorDoMes(null, "valorVendas"), null);
  });
  test("melhor e pior respeitam o sentido da métrica (custo: menor é melhor)", () => {
    const v = C.rankingMeses(serie, "2024-10", "2025-09", "valorVendas");
    assert.equal(v.melhor.mes, "2025-09"); assert.equal(v.pior.mes, "2024-10"); assert.equal(v.mesesComDado, 12);
    const custo = C.rankingMeses(serie, "2025-10", "2026-09", "pctTaxasMaisServicos");
    assert.equal(custo.melhor.valor, 18.5); // série sintética tem % constante: empate resolve pelo primeiro encontrado, sem inverter o sentido
    assert.equal(C.rankingMeses(serie, "2024-10", "2025-09", "qtdPedidos").melhor, null);
  });
});

describe("compararIntervalos", () => {
  const atual = { inicio: "2025-10", fim: "2026-09" }, ref = { inicio: "2024-10", fim: "2025-09" };
  const cmp = C.compararIntervalos(serie, atual, ref);
  const i = (k) => cmp.indicadores.find((x) => x.chave === k);

  test("reproduz os números do comparativo oficial (mesmas funções)", () => {
    const base = C.comparar(C.agregar(serie, atual.inicio, atual.fim), C.agregar(serie, ref.inicio, ref.fim));
    for (const b of base) {
      const n = i(b.chave);
      assert.equal(n.atual, b.atual); assert.equal(n.referencia, b.referencia); assert.equal(n.variacaoPercentual, b.variacaoPercentual); assert.equal(n.pontosPercentuais, b.pontosPercentuais);
    }
    assert.equal(r$(i("valorVendas").referencia), 786000); assert.equal(r$(i("valorVendas").atual), 1179000);
    assert.equal(i("valorVendas").variacaoPercentual, 50);
    assert.equal(i("pctTaxasMaisServicos").pontosPercentuais, -6.5);
  });
  test("média mensal e diferença; ticket e percentuais não têm média", () => {
    assert.equal(r$(i("valorVendas").mediaMensal.referencia), 65500);
    assert.equal(r$(i("valorVendas").mediaMensal.atual), 98250);
    assert.equal(r$(i("valorVendas").diferencaMedia), 32750);
    assert.equal(i("pctTaxasComissoes").mediaMensal, null);
    assert.equal(i("ticketMedio").mediaMensal, null);
  });
  test("custo em reais que CRESCE enquanto a proporção CAI é identificado e explicado pelo contraste", () => {
    const t = i("taxasComissoes");
    assert.ok(t.variacaoAbsoluta > 0);
    assert.equal(t.proporcional.contraste, "cresce_em_reais_cai_proporcao");
    assert.equal(t.proporcional.pontosPercentuais, -2.5);
    assert.equal(t.leitura, null, "custo absoluto é neutro: nunca é classificado automaticamente como bom ou ruim");
  });
  test("equivalente monetário da variação proporcional = p.p. × vendas do período atual (referência, não economia)", () => {
    // −6,5 p.p. × R$ 1.179.000,00 = −R$ 76.635,00
    assert.equal(r$(i("pctTaxasMaisServicos").efeitoProporcionalCentavos), -76635);
    assert.equal(i("valorVendas").efeitoProporcionalCentavos, null);
  });
  test("série alinhada: mês k do período atual × mês k da referência", () => {
    const s = i("valorVendas").serieAlinhada;
    assert.equal(s.length, 12);
    assert.deepEqual([s[0].mesAtual, s[0].mesReferencia], ["2025-10", "2024-10"]);
    assert.deepEqual([s[11].mesAtual, s[11].mesReferencia], ["2026-09", "2025-09"]);
    assert.equal(i("pctTaxasMaisServicos").serieAlinhada[0].atual, 18.5);
  });
  test("fonte e cobertura acompanham os dois períodos", () => {
    assert.equal(i("valorVendas").cobertura.esperados, 12);
    assert.equal(i("qtdPedidos").comparavel, false);
    assert.match(i("qtdPedidos").motivo, /incompletos/i);
    assert.equal(i("valorVendas").fontes.atual.importacao + i("valorVendas").fontes.atual.dashboard_ifood + i("valorVendas").fontes.atual.semDado, 12);
    assert.ok(i("valorVendas").formula.includes("extrato"));
  });
  test("mudança de modelo operacional bloqueia entregadores também na comparação livre", () => {
    const m = C.compararIntervalos(serie, atual, ref, [{ mes: "2026-08", de: "marketplace", para: "full_service" }]);
    const e = m.indicadores.find((x) => x.chave === "pctTaxasEntregadores");
    assert.equal(e.comparavel, false); assert.equal(e.estruturaMudou, true);
    assert.equal(m.mudancasNoPeriodo.length, 1);
  });
  test("períodos de tamanhos diferentes são recusados", () => {
    assert.throws(() => C.compararIntervalos(serie, { inicio: "2025-10", fim: "2026-03" }, ref), RangeError);
  });
  test("referência equivalente tem o mesmo tamanho e vem 12 meses antes (ou o próprio tamanho)", () => {
    assert.deepEqual(C.referenciaEquivalente({ inicio: "2025-10", fim: "2026-03" }), { inicio: "2024-10", fim: "2025-03", meses: 6 });
    assert.deepEqual(C.referenciaEquivalente({ inicio: "2024-01", fim: "2025-12" }), { inicio: "2022-01", fim: "2023-12", meses: 24 });
  });
});

describe("composição de custos", () => {
  test("taxas + serviços sobre vendas; o restante NÃO é chamado de lucro", () => {
    const c = C.composicaoCustos(C.agregar(serie, "2024-10", "2025-09"));
    assert.equal(r$(c.vendas), 786000); assert.equal(r$(c.taxas), 117900); assert.equal(r$(c.servicos), 78600); assert.equal(r$(c.total), 196500);
    assert.equal(c.pctTotal, 25); assert.equal(c.por100.total, 25); assert.equal(c.por100.taxas, 15);
    assert.equal(r$(c.restante), 589500);
    assert.equal(c.completo, true);
    assert.equal("lucro" in c, false);
  });
  test("mês sem serviços fica fora de todos os termos (nem numerador nem denominador)", () => {
    const s2 = serie.map((m) => (m.mes === "2025-03" ? { ...m, servicosPromocoes: null } : m));
    const c = C.composicaoCustos(C.agregar(s2, "2024-10", "2025-09"));
    assert.equal(c.meses, 11); assert.equal(c.completo, false);
    assert.equal(c.pctTotal, 25);
  });
  test("sem nenhum mês completo = null", () => assert.equal(C.composicaoCustos(C.agregar(serie, "2020-01", "2020-12")), null));
});

describe("períodos predefinidos", () => {
  test("antes, ano de entrada, ciclo, anos-calendário e últimos 12 meses", () => {
    const l = C.periodosPredefinidos({ dataEntrada: "2025-10-01", ultimoMesFechado: "2026-09", serie });
    assert.deepEqual(l.map((x) => x.id), ["antes", "anoEntrada", "ciclo1", "ano2024", "ano2025", "ano2026", "ultimos12"]);
    const a = l.find((x) => x.id === "anoEntrada");
    assert.deepEqual([a.inicio, a.fim, a.parcial], ["2025-01", "2025-12", false]);
    assert.equal(l.find((x) => x.id === "ano2026").parcial, true);
    assert.equal(l.find((x) => x.id === "ciclo1").mesesComDado, 12);
    assert.equal(l.find((x) => x.id === "ano2024").mesesComDado, 3);
  });
  test("sem data de entrada só há períodos de calendário", () => {
    const l = C.periodosPredefinidos({ dataEntrada: null, ultimoMesFechado: "2026-09", serie });
    assert.ok(l.every((x) => !["antes", "anoEntrada", "ciclo1"].includes(x.id)));
  });
});
