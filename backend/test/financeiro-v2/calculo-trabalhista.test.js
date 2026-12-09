// Motor de cálculo trabalhista: quantidades, valores em centavos, memória, cenários e pendências. Dados fictícios (público).
import test from "node:test";
import assert from "node:assert/strict";
import { marcacoesEfetivas, reconstruirJornadas } from "../../src/modules/financeiro-v2/dominio/colaboradores.js";
import { calcularCompetencia, compararComFolha, inferirRegime, RUBRICA, SITUACAO } from "../../src/modules/financeiro-v2/dominio/calculoTrabalhista.js";
import { CENARIOS, PACOTE_FORTALEZA, PACOTE_TERESINA } from "../../src/modules/financeiro-v2/dominio/pacoteRegrasTrabalhistas.js";

let n = 0;
const m = (t) => ({ id: `m${++n}`, colaboradorId: "c", momento: t, tipo: "INDEFINIDA", situacao: "VALIDA" });
const jornadasDe = (ts) => reconstruirJornadas(marcacoesEfetivas(ts.map(m), [])).jornadas;
const FER = [["2026-11-02", "Finados"], ["2026-11-15", "Proclamação"], ["2026-11-20", "Consciência Negra"]].map(([data, nome]) => ({ data, nome }));
const CT = { salarioBaseCentavos: 167500, divisor: 220, regime: "44H" };
const calc = (o) => calcularCompetencia({ competencia: "2026-11", pacote: PACOTE_TERESINA, feriados: FER, contrato: CT, ...o });
const rub = (r, k) => r.rubricas.find((x) => x.rubrica === k);
const dia8 = (d, ini = "10", fim = "18") => [`${d}T${ini}:00:00-03:00`, `${d}T${fim}:00:00-03:00`];

test("caso real (Maria): 15:03→00:11 com intervalo: 7h56 trabalhadas, 2h11 noturnas de relógio → 2h30 reduzidas, valor do adicional noturno a partir do salário e divisor", () => {
  const j = jornadasDe(["2026-11-10T15:03:00-03:00", "2026-11-10T18:00:00-03:00", "2026-11-10T19:12:00-03:00", "2026-11-11T00:11:35-03:00"]);
  const r = calc({ jornadas: j });
  assert.equal(r.memoria.jornadas.length, 1);
  assert.equal(r.horas.noturnasRelogioSeg, 2 * 3600 + 11 * 60 + 35);
  assert.equal(r.horas.noturnasReduzidasSeg, Math.round(7895 * 3600 / 3150));
  // 167500 × 9023 s × 20% ÷ (220 × 3600) = 381,6 → R$ 3,82
  assert.equal(rub(r, RUBRICA.AN).valorCentavos, 382);
  assert.equal(r.horaNormalCentavosArredondado, 761); // R$ 7,61 (informativo; o cálculo usa a fração exata)
});

test("feriado trabalhado: horas em dobro (critério da folha) × valor-hora; cenário ADICIONAL_100 paga só o adicional; COMPENSADO não paga", () => {
  const j = jornadasDe(dia8("2026-11-20"));
  assert.equal(rub(calc({ jornadas: j }), RUBRICA.HE100).valorCentavos, 12182); // 8h × 7,6136 × 2
  assert.equal(rub(calc({ jornadas: j, cenario: CENARIOS.FERIADO_ADICIONAL_100 }), RUBRICA.HE100).valorCentavos, 6091);
  const comp = calc({ jornadas: j, cenario: { ...CENARIOS.BASE, feriado: "COMPENSADO" } });
  assert.equal(rub(comp, RUBRICA.HE100).quantidadeSeg, 0); assert.ok(comp.pendencias.some((p) => p.codigo === "FERIADO_COMPENSADO"));
  assert.equal(rub(calc({ jornadas: j }), RUBRICA.HE100).situacao, SITUACAO.ESTIMATIVA, "critério de feriado nunca vira conferível sozinho");
});

test("HE 50% semanal 44h: 6 dias de 8 h = 48 h → 4 h; semana com feriado reduz o limite proporcionalmente (7h20 × dias úteis)", () => {
  const sem = (ini) => [0, 1, 2, 3, 4, 5].flatMap((i) => dia8(new Date(Date.parse(`${ini}T12:00:00Z`) + i * 86400000).toISOString().slice(0, 10)));
  const r = calc({ jornadas: jornadasDe([...sem("2026-11-09"), ...sem("2026-11-16")]), janelaCarregada: { inicio: "2026-11-02", fim: "2026-11-29" } });
  const he = rub(r, RUBRICA.HE50);
  const s1 = r.memoria.semanas.find((s) => s.semanaInicio === "2026-11-09"); const s2 = r.memoria.semanas.find((s) => s.semanaInicio === "2026-11-16");
  assert.equal(s1.excedenteSeg, 4 * 3600); // 48 − 44
  assert.equal(s2.diasUteis, 5); // sáb–seg sem o feriado de 20/11
  assert.equal(s2.trabalhadoSeg, 5 * 8 * 3600); // o feriado fica fora (é HE 100%)
  assert.equal(s2.excedenteSeg, 40 * 3600 - 5 * 26400);
  assert.equal(he.valorCentavos, he.parcelas.reduce((t, p) => t + p.valorCentavos, 0), "total = soma das parcelas");
  assert.equal(he.parcelas[0].valorCentavos, 4568);
});

test("semanas que cruzam a competência ou não carregadas ficam PENDENTES, nunca zeradas em silêncio; PELO_FECHAMENTO paga no mês em que a semana fecha", () => {
  const seis = (ini) => [0, 1, 2, 3, 4, 5].flatMap((i) => dia8(new Date(Date.parse(`${ini}T12:00:00Z`) + i * 86400000).toISOString().slice(0, 10)));
  const fim = jornadasDe(seis("2026-11-30")); const ini = jornadasDe(seis("2026-10-26")); const janela = { inicio: "2026-10-26", fim: "2026-12-06" };
  const base = calc({ jornadas: fim, janelaCarregada: janela });
  assert.equal(base.memoria.semanas.find((s) => s.semanaInicio === "2026-11-30").status, "PENDENTE_SEMANA_DE_BORDA");
  assert.ok(base.pendencias.some((p) => p.codigo === "SEMANA_DE_BORDA")); assert.equal(rub(base, RUBRICA.HE50).quantidadeSeg, 0);
  assert.ok(calc({ jornadas: fim, janelaCarregada: { inicio: "2026-11-01", fim: "2026-11-30" } }).pendencias.some((p) => p.codigo === "SEMANA_INCOMPLETA_NA_JANELA"));
  const cenFech = CENARIOS.SEMANA_DE_BORDA_NO_FECHAMENTO;
  assert.equal(rub(calc({ jornadas: ini, janelaCarregada: janela }), RUBRICA.HE50).quantidadeSeg, 0, "26/10–01/11: pendente no cenário base");
  assert.equal(rub(calc({ jornadas: ini, janelaCarregada: janela, cenario: cenFech }), RUBRICA.HE50).quantidadeSeg, 4 * 3600, "fecha em 01/11: paga em novembro");
  assert.equal(calc({ jornadas: fim, janelaCarregada: janela, cenario: cenFech }).memoria.semanas.find((s) => s.semanaInicio === "2026-11-30").status, "PAGA_NO_MES_SEGUINTE");
});

test("DSR = (HE50 + HE100 + AN) ÷ dias úteis do mês × (domingos + feriados no vínculo); proporcional ao vínculo", () => {
  const r = calc({ jornadas: jornadasDe(dia8("2026-11-20")) });
  assert.equal(r.dsr.diasUteisMes, 23); assert.equal(r.dsr.diasDeDsrNoMes.length, 7); // 5 domingos (1,8,15,22,29) + 2 e 20
  const base = rub(r, RUBRICA.HE100).valorCentavos + rub(r, RUBRICA.AN).valorCentavos + rub(r, RUBRICA.HE50).valorCentavos;
  assert.equal(r.dsr.baseCentavos, base);
  assert.equal(rub(r, RUBRICA.DSR).valorCentavos, Math.round(base * 7 / 23));
  const parcial = calc({ jornadas: jornadasDe(dia8("2026-11-20")), vinculo: { inicio: "2026-11-16" } });
  assert.equal(parcial.dsr.diasDeDsrNoVinculo.length, 3); // 22, 29 e 20
  assert.equal(rub(parcial, RUBRICA.DSR).valorCentavos, Math.round(base * 3 / 23));
});

test("sem salário/divisor: horas apuradas, valores PENDENTES (null, nunca zero), total nulo e pendência explícita", () => {
  const j = jornadasDe(dia8("2026-11-20"));
  const r = calc({ jornadas: j, contrato: { regime: "44H" } });
  assert.equal(r.horas.trabalhadasSeg, 8 * 3600); assert.equal(r.horas.feriadoSeg, 8 * 3600);
  assert.equal(rub(r, RUBRICA.HE100).valorCentavos, null); assert.equal(r.totalAdicionaisCentavos, null);
  assert.ok(r.pendencias.some((p) => p.codigo === "SEM_SALARIO")); assert.equal(rub(r, RUBRICA.HE100).situacao, SITUACAO.BLOQUEADO);
  const semDiv = calc({ jornadas: j, contrato: { salarioBaseCentavos: 167500, regime: "44H" } });
  assert.ok(semDiv.pendencias.some((p) => p.codigo === "SEM_DIVISOR")); assert.equal(semDiv.totalAdicionaisCentavos, null);
});

test("jornada incompleta fica fora do cálculo e é listada; a semana dela fica pendente", () => {
  const j = jornadasDe([...dia8("2026-11-10"), "2026-11-11T10:00:00-03:00"]);
  const r = calc({ jornadas: j, janelaCarregada: { inicio: "2026-11-02", fim: "2026-11-29" } });
  assert.equal(r.horas.jornadasCompletas, 1); assert.equal(r.horas.jornadasIncompletas, 1);
  assert.ok(r.pendencias.some((p) => p.codigo === "JORNADA_INCOMPLETA")); assert.ok(r.pendencias.some((p) => p.codigo === "SEMANA_COM_JORNADA_INCOMPLETA"));
});

test("12x36: plantão de 11 h não gera HE; acima da tolerância gera só o excesso; feriado no 12x36 compensado não gera HE100", () => {
  const ct = { ...CT, regime: "12X36" };
  const ok = calc({ contrato: ct, jornadas: jornadasDe(["2026-11-04T18:00:00-03:00", "2026-11-05T00:00:00-03:00", "2026-11-05T01:00:00-03:00", "2026-11-05T06:00:00-03:00"]) });
  assert.equal(rub(ok, RUBRICA.HE50).quantidadeSeg, 0);
  const exc = calc({ contrato: ct, jornadas: jornadasDe(["2026-11-04T18:00:00-03:00", "2026-11-05T00:00:00-03:00", "2026-11-05T01:00:00-03:00", "2026-11-05T06:20:00-03:00"]) });
  assert.equal(rub(exc, RUBRICA.HE50).quantidadeSeg, 20 * 60);
  const fer = jornadasDe(["2026-11-20T18:00:00-03:00", "2026-11-21T00:00:00-03:00", "2026-11-21T01:00:00-03:00", "2026-11-21T06:00:00-03:00"]);
  assert.ok(rub(calc({ contrato: ct, jornadas: fer }), RUBRICA.HE100).valorCentavos > 0);
  const comp = calc({ contrato: ct, jornadas: fer, cenario: CENARIOS.FERIADO_12X36_COMPENSADO });
  assert.equal(rub(comp, RUBRICA.HE100).valorCentavos, 0); assert.ok(comp.pendencias.some((p) => p.codigo === "FERIADO_COMPENSADO"));
  assert.ok(rub(comp, RUBRICA.AN).valorCentavos > 0, "adicional noturno continua devido");
});

test("critério do feriado por dia civil divide o plantão que atravessa a meia-noite", () => {
  const ct = { ...CT, regime: "12X36" };
  const fer = jornadasDe(["2026-11-19T18:00:00-03:00", "2026-11-20T00:00:00-03:00", "2026-11-20T01:00:00-03:00", "2026-11-20T06:00:00-03:00"]);
  const inicio = calc({ contrato: ct, jornadas: fer, cenario: CENARIOS.FERIADO_DIA_DE_INICIO }); const civil = calc({ contrato: ct, jornadas: fer }); // o critério do dono (09/12) é o BASE
  assert.equal(inicio.horas.feriadoSeg, 0); assert.equal(civil.horas.feriadoSeg, 5 * 3600); // 00:00–06:00 menos 1 h de intervalo = 5 h no dia 20
});

test("HE semanal sem duplicar: excedente diário é contado uma única vez dentro do semanal", () => {
  const sem = [0, 1, 2, 3, 4].flatMap((i) => dia8(new Date(Date.parse("2026-11-09T12:00:00Z") + i * 86400000).toISOString().slice(0, 10), "08", "18")); // 5 × 10 h
  const j = jornadasDe(sem); const janela = { inicio: "2026-11-02", fim: "2026-11-29" };
  const pro = calc({ jornadas: j, janelaCarregada: janela }); const sd = calc({ jornadas: j, janelaCarregada: janela, cenario: CENARIOS.SEMANAL_SEM_DUPLICAR });
  assert.equal(rub(pro, RUBRICA.HE50).quantidadeSeg, 6 * 3600); // 50 − 44
  const s = sd.memoria.semanas.find((x) => x.semanaInicio === "2026-11-09");
  assert.equal(s.excedenteSeg, 5 * (2 * 3600 - 600)); // 5 × (10 h − 8 h − tolerância 10 min)
  assert.ok(s.excedenteSeg < 5 * (2 * 3600 - 600) + 6 * 3600, "nunca soma o excedente diário e o semanal sobre as mesmas horas");
});

test("intervalo suprimido (indenizatório): 6h50 com 10 min de intervalo, mínimo 30 min da CCT → 20 min + 50%; cenário CLT usa 60 min; jornada sem 4 batidas não gera valor", () => {
  const j = jornadasDe(["2026-11-10T08:00:00-03:00", "2026-11-10T12:00:00-03:00", "2026-11-10T12:10:00-03:00", "2026-11-10T15:00:00-03:00"]);
  const base = rub(calc({ jornadas: j }), RUBRICA.INTERVALO);
  assert.equal(base.quantidadeSeg, 1200); assert.equal(base.valorCentavos, 381); assert.equal(base.natureza, "INDENIZATORIA");
  assert.equal(rub(calc({ jornadas: j, cenario: { ...CENARIOS.BASE, intervaloSuprimidoMinimo: "CLT" } }), RUBRICA.INTERVALO).quantidadeSeg, 3000);
  assert.equal(rub(calc({ jornadas: j, cenario: { ...CENARIOS.BASE, intervaloSuprimidoMinimo: "DESLIGADO" } }), RUBRICA.INTERVALO).quantidadeSeg, 0);
  assert.equal(rub(calc({ jornadas: jornadasDe(dia8("2026-11-10", "08", "16")) }), RUBRICA.INTERVALO).quantidadeSeg, 0, "2 batidas: não se sabe se houve intervalo");
  const r = calc({ jornadas: j }); assert.ok(!r.rubricas.find((x) => x.rubrica === RUBRICA.INTERVALO).parcelas.some((p) => p.valorCentavos == null));
});

test("atraso acima da tolerância conta inteiro; dentro dela não conta; só quantidade quando o cenário não desconta", () => {
  const j = jornadasDe([...dia8("2026-11-10", "10", "18"), ...dia8("2026-11-11", "10", "18")]);
  const ini = (d, h, mi = 0) => Date.parse(`${d}T${h}:${String(mi).padStart(2, "0")}:00-03:00`) / 1000 - 3 * 3600;
  const esc = [{ data: "2026-11-10", tipo: "work", previstoSeg: 28800, inicioPrevistoSeg: ini("2026-11-10", "09", 40) }, { data: "2026-11-11", tipo: "work", previstoSeg: 28800, inicioPrevistoSeg: ini("2026-11-11", "09", 55) }];
  const r = calc({ jornadas: j, escalas: esc });
  const a = rub(r, RUBRICA.ATRASO);
  assert.equal(a.quantidadeSeg, 20 * 60); assert.equal(a.valorCentavos, null);
  const d = calc({ jornadas: j, escalas: esc, cenario: { ...CENARIOS.BASE, atrasos: "DESCONTAR" } });
  assert.equal(rub(d, RUBRICA.ATRASO).valorCentavos, Math.round(167500 * 1200 / (220 * 3600)));
});

test("North/Fortaleza: usa SÓ a CCT de fast food CE001512/2026 (fonte, vigência, sem Teresina); fora da vigência ou sem regra, o valor fica PENDENTE e as horas continuam apuradas", () => {
  const noite = jornadasDe(["2026-11-10T22:00:00-03:00", "2026-11-11T06:00:00-03:00"]);
  const r = calcularCompetencia({ competencia: "2026-11", pacote: PACOTE_FORTALEZA, feriados: FER, contrato: CT, jornadas: noite });
  assert.equal(r.horas.trabalhadasSeg, 8 * 3600);
  assert.ok(r.horas.noturnasRelogioSeg > 0);
  const refs = JSON.stringify(PACOTE_FORTALEZA.regras);
  assert.ok(refs.includes("CE001512/2026") && !refs.includes("PI000023") && !refs.includes("Teresina"));
  assert.ok(PACOTE_FORTALEZA.regras.every((x) => x.id === "FER-NAC-2026" || x.id === "TOL-01" || x.vigenciaInicio >= "2026-07-01"));
  assert.equal(PACOTE_FORTALEZA.homologacao, "PENDENTE");
  const vazio = { id: "vazio", versao: "0", homologacao: "PENDENTE", regras: [] };
  const v = calcularCompetencia({ competencia: "2026-11", pacote: vazio, feriados: FER, contrato: CT, jornadas: jornadasDe(dia8("2026-11-20")) });
  assert.equal(v.horas.trabalhadasSeg, 8 * 3600);
  assert.ok(v.pendencias.some((p) => p.codigo === "SEM_REGRA_AN") && v.pendencias.some((p) => p.codigo === "SEM_REGRA_HE50"));
  assert.ok(v.rubricas.filter((x) => [RUBRICA.AN, RUBRICA.HE50].includes(x.rubrica)).every((x) => x.motivos.includes("SEM_REGRA_VIGENTE")));
  // antes de 01/07/2026 a CCT de Fortaleza não vigora: sem regra vigente
  const jun = calcularCompetencia({ competencia: "2026-06", pacote: PACOTE_FORTALEZA, feriados: [], contrato: CT, jornadas: jornadasDe(dia8("2026-06-10")) });
  assert.ok(jun.pendencias.some((p) => p.codigo === "SEM_REGRA_HE50"));
});

test("prorrogação noturna (Súm. 60 II): jornada mista que cobre 22h–05h TEM prorrogação (não se exclui pelo horário de entrada); cenário restritivo e jornada que não cobre a janela não têm", () => {
  const plantao = jornadasDe(["2026-11-10T18:00:00-03:00", "2026-11-11T00:00:00-03:00", "2026-11-11T01:00:00-03:00", "2026-11-11T06:00:00-03:00"]);
  assert.equal(calc({ jornadas: plantao }).memoria.jornadas[0].prorrogacaoSeg, 3600);
  assert.equal(calc({ jornadas: plantao, cenario: CENARIOS.PRORROGACAO_SO_ENTRADA_NO_NOTURNO }).memoria.jornadas[0].prorrogacaoSeg, 0);
  const curta = jornadasDe(["2026-11-10T18:00:00-03:00", "2026-11-11T02:00:00-03:00"]); // termina antes das 05h: nada a prorrogar
  assert.equal(calc({ jornadas: curta }).memoria.jornadas[0].prorrogacaoSeg, 0);
  const nao_cobre = jornadasDe(["2026-11-10T23:00:00-03:00", "2026-11-11T06:00:00-03:00"]); // começa dentro da janela: tem (Súm. 60 II)
  assert.equal(calc({ jornadas: nao_cobre }).memoria.jornadas[0].prorrogacaoSeg, 3600);
  const noite = jornadasDe(["2026-11-10T22:00:00-03:00", "2026-11-11T06:00:00-03:00"]);
  assert.equal(calc({ jornadas: noite }).memoria.jornadas[0].prorrogacaoSeg, 3600);
  assert.equal(calc({ jornadas: plantao, cenario: CENARIOS.PRORROGACAO_SEMPRE }).memoria.jornadas[0].prorrogacaoSeg, 3600);
});

test("12x36 pelo art. 59-A: cenário LEI_59A_12X36 considera compensadas a prorrogação noturna e o feriado; o BASE não (comparação lado a lado, nada aprovado sozinho)", () => {
  const plantao = jornadasDe(["2026-11-14T18:00:00-03:00", "2026-11-15T06:00:00-03:00"]); // 15/11 é feriado (início no dia 14)
  const ct = { salarioBaseCentavos: 150000, divisor: 180, regime: "12X36" };
  const base = calc({ jornadas: plantao, contrato: ct });
  const lei = calc({ jornadas: plantao, contrato: ct, cenario: CENARIOS.LEI_59A_12X36 });
  assert.equal(base.memoria.jornadas[0].prorrogacaoSeg, 3600);
  assert.equal(lei.memoria.jornadas[0].prorrogacaoSeg, 0);
  assert.ok(lei.totalAdicionaisCentavos <= base.totalAdicionaisCentavos);
  const feriado = jornadasDe(["2026-11-15T07:00:00-03:00", "2026-11-15T19:00:00-03:00"]); // plantão no feriado
  const f1 = calc({ jornadas: feriado, contrato: ct }); const f2 = calc({ jornadas: feriado, contrato: ct, cenario: CENARIOS.LEI_59A_12X36 });
  assert.ok((rub(f1, RUBRICA.HE100).valorCentavos ?? 0) > 0); assert.equal(rub(f2, RUBRICA.HE100).valorCentavos ?? 0, 0);
});

test("férias/afastamento: sem DSR nos dias de ausência e sem dia útil na semana; sem marcações na competência = PENDENTE (null), nunca zero", () => {
  const r = calc({ jornadas: jornadasDe(dia8("2026-11-02")), ausencias: [{ inicio: "2026-11-03", fim: "2026-12-02", tipo: "FERIAS" }] });
  assert.deepEqual(r.dsr.diasDeDsrNoVinculo, ["2026-11-01", "2026-11-02"]); // domingo e feriado antes das férias; os demais caem na ausência
  const vazio = calc({ jornadas: [] });
  assert.equal(vazio.totalAdicionaisCentavos, null); assert.ok(vazio.pendencias.some((p) => p.codigo === "SEM_MARCACOES_NA_COMPETENCIA"));
  assert.ok(vazio.rubricas.every((x) => x.valorCentavos === null && x.situacao === SITUACAO.BLOQUEADO));
});

test("situação: regra não homologada nunca vira definitiva; jornada ambígua rebaixa a rubrica a ESTIMATIVA", () => {
  const r = calc({ jornadas: jornadasDe(["2026-11-10T22:00:00-03:00", "2026-11-11T01:00:00-03:00", "2026-11-11T05:00:00-03:00", "2026-11-11T07:00:00-03:00"]) });
  const an = rub(r, RUBRICA.AN);
  assert.ok(an.motivos.includes("REGRAS_NAO_HOMOLOGADAS")); assert.ok(["CONFERIVEL", "ESTIMATIVA"].includes(an.situacao));
  assert.equal(r.pacote.homologacao, "PENDENTE");
});

test("totais reconciliam: soma das parcelas = rubrica; soma dos proventos = total; comparação com a folha por rubrica", () => {
  const r = calc({ jornadas: jornadasDe([...dia8("2026-11-20"), "2026-11-10T22:00:00-03:00", "2026-11-11T06:00:00-03:00"]) });
  for (const x of r.rubricas) if (x.valorCentavos != null && x.parcelas.length) assert.equal(x.valorCentavos, x.parcelas.reduce((t, p) => t + p.valorCentavos, 0));
  assert.equal(r.totalAdicionaisCentavos, r.rubricas.filter((x) => x.natureza === "PROVENTO").reduce((t, x) => t + x.valorCentavos, 0));
  const c = compararComFolha({ calculo: r, original: { HE50: 0, HE100: 10000, AN: 500, DSR: 400, INTERVALO: 0 } });
  assert.equal(c.diferencaTotalCentavos, c.linhas.reduce((t, l) => t + l.diferencaCentavos, 0));
  assert.equal(c.linhas.find((l) => l.rubrica === RUBRICA.HE100).diferencaCentavos, rub(r, RUBRICA.HE100).valorCentavos - 10000);
  const sem = compararComFolha({ calculo: r, original: null });
  assert.equal(sem.totalOriginalCentavos, null); assert.ok(sem.linhas.every((l) => l.diferencaCentavos === null));
});

test("regime inferido pelas escalas e determinismo do motor", () => {
  const w = (h) => ["2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"].map((data) => ({ data, tipo: "work", previstoSeg: h * 3600 }));
  assert.equal(inferirRegime(w(11)), "12X36"); assert.equal(inferirRegime(w(7.33)), "44H"); assert.equal(inferirRegime([]), null);
  const j = jornadasDe(dia8("2026-11-20"));
  assert.deepEqual(calc({ jornadas: j }), calc({ jornadas: j }));
});

test("admissão e desligamento durante a competência: DSR e dias úteis só dentro do vínculo; marcação fora do vínculo vira pendência e não entra", () => {
  const jn = jornadasDe(dia8("2026-11-20"));
  const adm = calc({ jornadas: jn, vinculo: { inicio: "2026-11-10" } });
  assert.deepEqual(adm.dsr.diasDeDsrNoVinculo, ["2026-11-15", "2026-11-20", "2026-11-22", "2026-11-29"]);
  const desl = calc({ jornadas: jn, vinculo: { fim: "2026-11-21" } });
  assert.deepEqual(desl.dsr.diasDeDsrNoVinculo, ["2026-11-01", "2026-11-02", "2026-11-08", "2026-11-15", "2026-11-20"]);
  const ambos = calc({ jornadas: jn, vinculo: { inicio: "2026-11-16", fim: "2026-11-23" } });
  assert.deepEqual(ambos.dsr.diasDeDsrNoVinculo, ["2026-11-20", "2026-11-22"]);
  // proporcional: menos dias de DSR no vínculo => DSR menor ou igual
  assert.ok(rub(ambos, RUBRICA.DSR).valorCentavos <= rub(adm, RUBRICA.DSR).valorCentavos);
});

test("folga trabalhada e feriado com marcação: dia de folga na escala sem DSR duplicado; feriado marcado paga pelo critério; sem escala não inventa folga", () => {
  const feriado = jornadasDe(dia8("2026-11-20"));
  const r = calc({ jornadas: feriado, escalas: [{ data: "2026-11-20", tipo: "off", previstoSeg: null }] });
  assert.equal(r.horas.trabalhadasSeg, 8 * 3600);
  assert.ok((rub(r, RUBRICA.HE100).quantidadeSeg ?? 0) > 0, "feriado marcado gera HE100 pelo critério da folha");
  const comp = calc({ jornadas: feriado, cenario: CENARIOS.FERIADO_ADICIONAL_100 });
  assert.ok(rub(comp, RUBRICA.HE100).valorCentavos < rub(r, RUBRICA.HE100).valorCentavos, "adicional de 100% vale menos que o dobro");
  const sem = calc({ jornadas: jornadasDe(dia8("2026-11-19")) });
  assert.equal(rub(sem, RUBRICA.HE100).quantidadeSeg ?? 0, 0);
});

test("feriado pela data civil: jornada iniciada na véspera conta só as horas dentro do feriado e a parte de fora NÃO vira HE100 nem some", () => {
  const ct = { ...CT, regime: "12X36" };
  const fer = jornadasDe(["2026-11-19T18:00:00-03:00", "2026-11-20T00:00:00-03:00", "2026-11-20T01:00:00-03:00", "2026-11-20T08:00:00-03:00"]); // 18h–24h + 01h–08h = 13 h; 7 h dentro do dia 20
  const c = calc({ contrato: ct, jornadas: fer });
  assert.equal(c.horas.feriadoSeg, 7 * 3600);
  const j = c.memoria.jornadas[0]; assert.equal(j.dia, "2026-11-19"); // continua agrupada no dia da entrada
  assert.deepEqual(j.segmentosFeriado.map((x) => [x.data, x.seg]), [["2026-11-20", 7 * 3600]]);
  assert.equal(j.naoFeriadoSeg, 6 * 3600);
  // sem duplicidade: o excedente do plantão (13 h − 12 h = 1 h) cai dentro do feriado, que já é HE100 — não gera HE50
  assert.equal(rub(c, RUBRICA.HE50).quantidadeSeg, 0); // o 2º h acima das 11 h do plantão cai dentro do feriado
  assert.equal(rub(c, RUBRICA.HE100).quantidadeSeg, 7 * 3600);
  assert.equal(c.horas.he50Seg + c.horas.he100Seg + c.horas.normaisSeg <= c.horas.trabalhadasSeg + 1, true);
});

test("feriado pela data civil: jornada iniciada NO feriado e que passa da meia-noite só paga HE100 até a meia-noite", () => {
  const fer = jornadasDe(["2026-11-20T12:00:00-03:00", "2026-11-20T18:00:00-03:00", "2026-11-20T19:00:00-03:00", "2026-11-21T01:00:00-03:00"]); // 6 h + 6 h; 5 h depois das 19h no dia 20 + 1 h no dia 21
  const c = calc({ contrato: { ...CT, regime: "12X36" }, jornadas: fer });
  assert.equal(c.horas.feriadoSeg, 11 * 3600); // 12h–18h (6 h) + 19h–24h (5 h)
  assert.equal(c.memoria.jornadas[0].naoFeriadoSeg, 1 * 3600);
});

test("DSR derivado de base em estimativa NUNCA é conferível (reflete a situação das bases)", () => {
  // 12x36 com feriado trabalhado: HE100 é estimativa (critério trabalhista a validar) → o DSR sobre ela também
  const fer = jornadasDe(["2026-11-20T08:00:00-03:00", "2026-11-20T13:00:00-03:00", "2026-11-20T14:00:00-03:00", "2026-11-20T19:00:00-03:00"]);
  const c = calc({ contrato: { ...CT, regime: "12X36" }, jornadas: fer });
  const dsr = rub(c, RUBRICA.DSR); const he100 = rub(c, RUBRICA.HE100);
  assert.ok(he100.valorCentavos > 0 && he100.situacao !== "CONFERIVEL");
  assert.ok(dsr.valorCentavos > 0); assert.notEqual(dsr.situacao, "CONFERIVEL"); assert.ok(dsr.motivos.includes("BASE_DO_DSR_EM_ESTIMATIVA"));
  assert.ok(dsr.dependeDe.some((d) => d.rubrica === RUBRICA.HE100));
  // sem base pendente, o DSR segue a própria situação
  const sem = calc({ contrato: { ...CT, regime: "12X36" }, jornadas: jornadasDe(["2026-11-09T08:00:00-03:00", "2026-11-09T12:00:00-03:00"]) });
  assert.ok(!rub(sem, RUBRICA.DSR).motivos.includes("BASE_DO_DSR_EM_ESTIMATIVA"));
});

test("diferença total existe mesmo sem 'intervalo' na folha original (só entram as rubricas que a folha tem)", () => {
  const c = calc({ contrato: { ...CT, regime: "12X36" }, jornadas: jornadasDe(["2026-11-20T08:00:00-03:00", "2026-11-20T13:00:00-03:00", "2026-11-20T14:00:00-03:00", "2026-11-20T19:00:00-03:00"]) });
  const cmp = compararComFolha({ calculo: c, original: { HE50: 0, HE100: 1000, AN: 0, DSR: 0 } });
  assert.notEqual(cmp.diferencaTotalCentavos, null);
  assert.equal(cmp.diferencaTotalCentavos, ["HE50", "HE100", "AN", "DSR"].reduce((t, k) => t + (cmp.linhas.find((l) => l.rubrica === ({ HE50: RUBRICA.HE50, HE100: RUBRICA.HE100, AN: RUBRICA.AN, DSR: RUBRICA.DSR })[k]).diferencaCentavos), 0));
  assert.equal(compararComFolha({ calculo: c, original: null }).diferencaTotalCentavos, null, "sem folha: sem diferença");
});
