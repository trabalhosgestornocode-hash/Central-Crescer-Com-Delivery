// Análise das fontes (30/11/2026): resumo do período, razões e comparação entre períodos calculados no SERVIDOR. Dados SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compararJanelas, compararNosTresModos, MODO_COMPARACAO, razao, resumirPlataforma, resumirSaipos, somaCompleta, ticketMedio, totaisDaSerie } from "../../src/modules/financeiro-v2/aplicacao/analiseFontes.js";

const dia = (data, bruto, extra = {}) => ({ data, aplicado: true, pedidos: 10, cancelamentos: 1, brutoCentavos: bruto, comissoesCentavos: Math.round(bruto * 0.12), taxasCentavos: Math.round(bruto * 0.03), promocoesLojaCentavos: 0, liquidoCentavos: bruto, ...extra });
const diasDe = (de, ate, f) => { const r = []; for (let d = de; d <= ate; d = new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)) r.push(f(d)); return r; };

test("razão e ticket: inteiros, centésimos de ponto, nunca divisão por zero nem zero inventado", () => {
  assert.equal(razao(1234, 10000), 1234);
  assert.equal(razao(1, 3), 3333);
  assert.equal(razao(5, 0), null);
  assert.equal(razao(null, 100), null);
  assert.equal(ticketMedio(10001, 3), 3334);
  assert.equal(ticketMedio(100, 0), null);
  assert.equal(somaCompleta(1, 2, 3), 6);
  assert.equal(somaCompleta(1, null, 3), null, "parcela ausente torna o total desconhecido");
  assert.deepEqual(totaisDaSerie([{ a: 5 }, { a: 7 }, { b: 1 }], ["a", "b", "c"]), { a: 12, b: 1, c: null }, "campo que ninguém trouxe é null, não zero");
});

test("resumo do período do iFood: só dias aplicados, razões prontas e cobertura (dia sem dado ≠ zero)", () => {
  const serie = [dia("2026-11-01", 100000), dia("2026-11-02", 200000), dia("2026-11-04", 300000, { aplicado: false }), dia("2026-11-05", 50000)];
  const r = resumirPlataforma("IFOOD", serie, { inicio: "2026-11-01", fim: "2026-11-05", hoje: "2026-11-30" });
  assert.equal(r.totais.brutoCentavos, 350000);
  assert.equal(r.totais.pedidos, 30);
  assert.equal(r.derivados.ticketCentavos, 11667);
  assert.equal(r.derivados.deducoesCentavos, r.totais.comissoesCentavos + r.totais.taxasCentavos + r.totais.promocoesLojaCentavos);
  assert.equal(r.razoes.comissoesCentesimos, razao(r.totais.comissoesCentavos, 350000));
  assert.deepEqual(r.cobertura.diasSemDado, ["2026-11-03", "2026-11-04"], "03 não existe e 04 não foi aplicado");
  assert.equal(r.cobertura.diasComDado, 3);
  const vazio = resumirPlataforma("IFOOD", serie, { inicio: "2026-11-10", fim: "2026-11-12", hoje: "2026-11-30" });
  assert.equal(vazio.totais, null);
});

test("99Food: diferença absoluta e dias com diferença vêm do servidor", () => {
  const base = { aplicado: true, pedidos: 5, brutoCentavos: 1000, taxasCentavos: 0, comissoesCentavos: 145, marketingCentavos: 0, recompensasCentavos: 0, resultadoPreliminarCentavos: 855 };
  const s = [{ ...base, data: "2026-11-01", repasseInformadoCentavos: 800, diferencaRepasseCentavos: 55 }, { ...base, data: "2026-11-02", repasseInformadoCentavos: 900, diferencaRepasseCentavos: -45 }, { ...base, data: "2026-11-03", repasseInformadoCentavos: 855, diferencaRepasseCentavos: 0 }];
  const r = resumirPlataforma("NOVENTA_E_NOVE_FOOD", s, { inicio: "2026-11-01", fim: "2026-11-03", hoje: "2026-11-30" });
  assert.equal(r.derivados.diferencaAbsolutaCentavos, 100);
  assert.equal(r.derivados.diasComDiferenca, 2);
  assert.equal(r.razoes.comissoesCentesimos, 1450);
});

test("comparação por dias pareados: faltantes NUNCA viram zero; sem pares, o motivo aparece", () => {
  const atual = diasDe("2026-11-08", "2026-11-14", (d) => dia(d, 200000));
  const anterior = diasDe("2026-11-01", "2026-11-07", (d) => dia(d, 100000));
  const c = compararJanelas({ serieAtual: [...anterior, ...atual], serieReferencia: [...anterior, ...atual], inicio: "2026-11-08", fim: "2026-11-14", modo: MODO_COMPARACAO.ANTERIOR, campos: ["brutoCentavos", "pedidos"] });
  assert.equal(c.comparavel, true); assert.equal(c.completo, true); assert.equal(c.diasPareados, 7);
  assert.equal(c.variacoes.brutoCentavos.variacaoCentesimos, 10000, "dobrou: +100,00%");
  const furos = anterior.filter((x) => x.data !== "2026-11-03" && x.data !== "2026-11-04");
  const p = compararJanelas({ serieAtual: atual, serieReferencia: furos, inicio: "2026-11-08", fim: "2026-11-14", modo: MODO_COMPARACAO.ANTERIOR, campos: ["brutoCentavos"] });
  assert.equal(p.comparavel, true); assert.equal(p.completo, false); assert.equal(p.diasPareados, 5);
  assert.equal(p.variacoes.brutoCentavos.atualCentavos, 1000000, "só os 5 dias pareados da janela atual");
  assert.equal(p.variacoes.brutoCentavos.variacaoCentesimos, 10000);
  assert.match(p.motivo, /5 de 7/);
  const n = compararJanelas({ serieAtual: atual, serieReferencia: [], inicio: "2026-11-08", fim: "2026-11-14", modo: MODO_COMPARACAO.MES_ANTERIOR, campos: ["brutoCentavos"] });
  assert.equal(n.comparavel, false); assert.match(n.motivo, /Não há dia com dado/); assert.equal(n.variacoes, undefined);
  const poucos = compararJanelas({ serieAtual: atual, serieReferencia: anterior.slice(0, 1), inicio: "2026-11-08", fim: "2026-11-14", modo: MODO_COMPARACAO.ANTERIOR, campos: ["brutoCentavos"] });
  assert.equal(poucos.comparavel, false); assert.match(poucos.motivo, /ao menos 3/);
});

test("referência zero não gera percentual; mês sem o dia 31 não pareia o dia 31", () => {
  const atual = [dia("2026-12-31", 1000), dia("2026-12-30", 1000), dia("2026-12-29", 1000), dia("2026-12-28", 1000)];
  const ref = [dia("2026-11-30", 0), dia("2026-11-29", 0), dia("2026-11-28", 0)];
  const c = compararJanelas({ serieAtual: atual, serieReferencia: ref, inicio: "2026-12-28", fim: "2026-12-31", modo: MODO_COMPARACAO.MES_ANTERIOR, campos: ["brutoCentavos"] });
  assert.equal(c.diasPareados, 3, "31/12 não tem equivalente em 31/11");
  assert.equal(c.variacoes.brutoCentavos.variacaoCentesimos, null, "referência 0 de verdade: sem percentual");
  assert.equal(c.variacoes.brutoCentavos.diferencaCentavos, 3000);
});

test("três modos lendo só as competências necessárias (mês anterior e ano anterior)", async () => {
  const lidas = [];
  const base = { "2026-11": diasDe("2026-11-01", "2026-11-30", (d) => dia(d, 100000)), "2026-10": diasDe("2026-10-01", "2026-10-31", (d) => dia(d, 50000)), "2025-11": [] };
  const r = await compararNosTresModos({ inicio: "2026-11-05", fim: "2026-11-11", campos: ["brutoCentavos"], serieDe: async (c) => { lidas.push(c); return base[c] ?? []; } });
  assert.deepEqual(r.map((x) => x.modo), ["PERIODO_ANTERIOR", "MES_ANTERIOR", "ANO_ANTERIOR"]);
  assert.equal(r[0].variacoes.brutoCentavos.variacaoCentesimos, 2727, "29–31/10 a 50.000 e 01–04/11 a 100.000 contra 7 dias a 100.000");
  assert.equal(r[1].variacoes.brutoCentavos.variacaoCentesimos, 10000);
  assert.equal(r[2].comparavel, false, "sem dados de 2025: motivo, não zero");
  assert.deepEqual([...new Set(lidas)].sort(), ["2025-11", "2026-10", "2026-11"]);
});

test("SAIPOS: série total, ticket e participação dos canais calculados no servidor", () => {
  const z = { vendas: 0, brutoCentavos: 0, descontosCentavos: 0 };
  const { resumo } = resumirSaipos([{ data: "2026-11-01", BALCAO: { vendas: 8, brutoCentavos: 30000, descontosCentavos: 1000 }, ANOTA_AI: { vendas: 2, brutoCentavos: 10000, descontosCentavos: 0 }, semPagamento: 0, provisorias: 0, importado: true },
    { data: "2026-11-03", BALCAO: { vendas: 5, brutoCentavos: 20000, descontosCentavos: 0 }, ANOTA_AI: z, semPagamento: 0, provisorias: 0, importado: true }], { inicio: "2026-11-01", fim: "2026-11-05", hoje: "2026-11-30" });
  assert.equal(resumo.totais.brutoCentavos, 60000);
  assert.equal(resumo.derivados.ticketCentavos, 4000);
  assert.equal(resumo.razoes.anotaCentesimos, 1667);
  assert.deepEqual(resumo.cobertura.diasSemDado, ["2026-11-02", "2026-11-04", "2026-11-05"]);
});
