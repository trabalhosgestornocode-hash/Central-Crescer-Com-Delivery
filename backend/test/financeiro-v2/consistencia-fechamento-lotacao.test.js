// CONSISTÊNCIA da apuração entre a unidade de LOTAÇÃO (leitura por lotação) e a EMPREGADORA (conferência, ponto, consolidado/fechamento). Dados 100% FICTÍCIOS.
// A mesma jornada tem de produzir os mesmos eventos trabalhistas em todas as telas: o motor é um só e a escala é a da unidade onde a pessoa trabalha no dia.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ORG_A, ORG_B, UNI_A, UNI_B, ctx, montar } from "./helpers/cenario.js";

const OA = ctx(ORG_A, UNI_A); const OB = ctx(ORG_B, UNI_B);
const leitura = { ...ctx(ORG_A, UNI_A, ["financeiro_v2.ver"]), leituraPorLotacaoDe: UNI_B };
const t = (d, h) => `2026-12-${d}T${h}:00-03:00`;
const trab = (entrada, saida) => ({ tipo: "TRABALHO", entrada, saida });
const marcar = (n, ext, ts) => n.importarMarcacoes(OA, { fonte: "SINTETICO", registros: ts.map((m, i) => ({ idExterno: `${ext}-${i}`, colaboradorExterno: ext, momento: m, tipo: "INDEFINIDA", revisao: "1" })) });
const REF = { externas: undefined };

async function cenario({ lotacoes, nome = "Pessoa Fictícia Consistência", ext = "c1" } = {}) {
  const n = montar().nucleo;
  const p = await n.cadastrarColaborador(OA, { nome, chave: ext });
  await n.vincularIdentificador(OA, { colaboradorId: p.id, tipo: "PONTO_EXTERNO", fonte: "SINTETICO", valor: ext });
  for (const l of lotacoes ?? [{ unidadeLotacaoId: UNI_B, unidadeLotacaoNome: "Loja B", vigenciaInicio: "2026-12-01" }]) await n.registrarLotacao(OA, { colaboradorId: p.id, ...l, justificativa: "Lotação fictícia" });
  await n.registrarContrato(OA, { colaboradorId: p.id, cargo: "Atendente", salarioBaseCentavos: 220000, cargaMensalHoras: 220, vigenciaInicio: "2026-01-01", fonte: "Contrato sintético", justificativa: "Admissão fictícia" });
  return { n, p };
}
const aprovar = async (n, c, grade, extra = {}) => { const e = await n.criarEscalaGestao(c, { competencia: "2026-12", grade }); await n.aprovarEscalaGestao(c, { escalaId: e.id, cienciaTrabalhista: "Ciência de teste", ...extra }); return e; };
const sem = (x) => JSON.parse(JSON.stringify(x));

// Escalas DIFERENTES nas duas unidades: A (empregadora) manda trabalhar de manhã cedo; B (lotação) manda 10–19 e um plantão noturno.
const gradeA = (id) => ({ [id]: { "2026-12-02": trab("06:00", "15:00"), "2026-12-04": trab("06:00", "15:00"), "2026-12-06": { tipo: "FOLGA" } } });
const gradeB = (id) => ({ [id]: { "2026-12-02": trab("22:00", "06:00"), "2026-12-04": trab("10:00", "19:00"), "2026-12-05": trab("10:00", "19:00"), "2026-12-06": trab("10:00", "19:00") } });
const marcacoes = [t("02", "22:00"), t("03", "06:00"), t("04", "10:00"), t("04", "21:00"), t("05", "10:00"), t("05", "19:00"), t("06", "10:00"), t("06", "19:00")];

async function prepararCompleto(opcoes) {
  const { n, p } = await cenario(opcoes);
  await marcar(n, "c1", marcacoes);
  await aprovar(n, OA, gradeA(p.id));
  await aprovar(n, OB, gradeB(p.id), { externas: [{ id: p.id, nome: "Pessoa Fictícia Consistência", situacao: "ATIVO" }] });
  const grades = (await n.gradeAprovadaDaCompetencia(OB, { competencia: "2026-12" })).grade;
  const gradesDeLotacao = { [UNI_B]: grades };
  return { n, p, grades, gradesDeLotacao };
}

test("mesma jornada, mesmos eventos: lotação (B), ponto da empregadora, conferência e consolidado/fechamento coincidem; a escala de A nunca entra", async () => {
  const { n, p, grades, gradesDeLotacao } = await prepararCompleto();
  const pB = await n.consultarPonto(leitura, { competencia: "2026-12", colaboradorId: p.id, grades });
  const pA = await n.consultarPonto(OA, { competencia: "2026-12", colaboradorId: p.id, gradesDeLotacao });
  assert.deepEqual(sem(pA.consolidado), sem(pB.consolidado), "ponto e jornada: a empregadora vê o mesmo que a lotação");
  assert.ok(pB.consolidado.totais.trabalhadosMin > 0 && pB.consolidado.totais.extrasMin > 0, "há horas extras no cenário (as de adicional noturno/DSR estão na conferência abaixo)");
  assert.equal(pB.consolidado.detalhe.find((d) => d.dia === "2026-12-02").previstaMin, 480, "plantão noturno de B (22–06), e não o 06–15 de A");

  // consolidado armazenado (base do fechamento mensal e da exportação) = o mesmo motor
  const cons = await n.consolidarCompetencia(OA, { competencia: "2026-12", gradesDeLotacao });
  const g = cons.consolidados.find((x) => x.colaboradorId === p.id);
  assert.deepEqual(sem(g.totais), sem(pB.consolidado.totais)); assert.deepEqual(sem(g.detalhe), sem(pB.consolidado.detalhe));
  assert.deepEqual((g.inconsistencias ?? []).filter((i) => i.tipo === "ESCALA_DA_LOTACAO_INDISPONIVEL"), []);
  const adic = await n.consultarAdicionais(OA, { competencia: "2026-12", unidadeLotacaoId: UNI_B });
  assert.equal(adic.linhas.filter((l) => l.colaboradorId === p.id).length, 1, "uma linha por pessoa");
  assert.deepEqual(sem(adic.linhas.find((l) => l.colaboradorId === p.id).marcacoes), sem(pB.consolidado.totais));

  // conferência (inclui DSR, extras e noturno): empregadora × lotação, mesma pessoa, mesmas rubricas
  const cB = (await n.consultarConferenciaSalarial(leitura, { competencia: "2026-12", unidadeLotacaoId: UNI_B, grades })).linhas.find((l) => l.colaboradorId === p.id);
  const cA = (await n.consultarConferenciaSalarial(OA, { competencia: "2026-12", todasAsLotacoes: true, gradesDeLotacao })).linhas.find((l) => l.colaboradorId === p.id);
  assert.deepEqual(sem(cA.calculo), sem(cB.calculo), "conferência (HE, noturno, DSR) idêntica");
});

test("sem a escala da lotação o processamento da empregadora NÃO cai na escala dela: dia sem escala + indisponibilidade registrada; nada é duplicado ao refazer", async () => {
  const { n, p, grades, gradesDeLotacao } = await prepararCompleto();
  const semEscala = await n.consolidarCompetencia(OA, { competencia: "2026-12" });
  const g0 = semEscala.consolidados.find((x) => x.colaboradorId === p.id);
  assert.equal(g0.detalhe.find((d) => d.dia === "2026-12-04").previstaMin, null, "o 06–15 de A não vale para o dia de lotação em B");
  assert.ok(g0.inconsistencias.some((i) => i.tipo === "ESCALA_DA_LOTACAO_INDISPONIVEL" && i.unidadeLotacaoId === UNI_B));
  const refeito = await n.consolidarCompetencia(OA, { competencia: "2026-12", gradesDeLotacao });
  const g1 = refeito.consolidados.find((x) => x.colaboradorId === p.id);
  assert.equal(g1.id, g0.id, "o mesmo registro é atualizado (sem duplicar)"); assert.equal(refeito.consolidados.filter((x) => x.colaboradorId === p.id).length, 1);
  assert.equal(g1.detalhe.find((d) => d.dia === "2026-12-04").previstaMin, 540);
  const pB = await n.consultarPonto(leitura, { competencia: "2026-12", colaboradorId: p.id, grades });
  assert.deepEqual(sem(g1.totais), sem(pB.consolidado.totais));
  const mais = await n.consolidarCompetencia(OA, { competencia: "2026-12", gradesDeLotacao });
  assert.equal(mais.consolidados.find((x) => x.colaboradorId === p.id).id, g0.id);
});

test("mudança de lotação na competência: cada dia usa a escala da unidade onde a pessoa estava lotada naquele dia", async () => {
  const { n, p } = await cenario({ lotacoes: [
    { unidadeLotacaoId: UNI_A, unidadeLotacaoNome: "Loja A", vigenciaInicio: "2026-01-01", vigenciaFim: "2026-12-03" },
    { unidadeLotacaoId: UNI_B, unidadeLotacaoNome: "Loja B", vigenciaInicio: "2026-12-04" },
  ] });
  await marcar(n, "c1", marcacoes);
  await aprovar(n, OA, { [p.id]: { "2026-12-02": trab("06:00", "15:00") } });
  const gB = gradeB(p.id); delete gB[p.id]["2026-12-02"];
  await aprovar(n, OB, gB, { externas: [{ id: p.id, nome: "Pessoa Fictícia Consistência", situacao: "ATIVO" }] });
  const grades = (await n.gradeAprovadaDaCompetencia(OB, { competencia: "2026-12" })).grade;
  const r = await n.consultarPonto(OA, { competencia: "2026-12", colaboradorId: p.id, gradesDeLotacao: { [UNI_B]: grades } });
  const dia = (d) => r.consolidado.detalhe.find((x) => x.dia === d).previstaMin;
  assert.equal(dia("2026-12-02"), 540, "até 03/12 (lotada em A) vale a escala de A: 06–15");
  assert.equal(dia("2026-12-04"), 540, "a partir de 04/12 (lotada em B) vale a escala de B: 10–19");
  assert.equal(dia("2026-12-06"), 540, "o dia 06 é de B");
  const viaB = await n.consultarPonto(leitura, { competencia: "2026-12", colaboradorId: p.id, grades });
  for (const d of ["2026-12-04", "2026-12-05", "2026-12-06"]) assert.deepEqual(sem(r.consolidado.detalhe.find((x) => x.dia === d)), sem(viaB.consolidado.detalhe.find((x) => x.dia === d)), `dia ${d} igual nas duas visões`);
});

test("colaborador compartilhado (duas lotações): vale a PRINCIPAL; sem principal e com duas, o dia fica sem escala (pendência, nada presumido)", async () => {
  const { n, p, gradesDeLotacao } = await prepararCompleto({ lotacoes: [
    { unidadeLotacaoId: UNI_A, unidadeLotacaoNome: "Loja A", vigenciaInicio: "2026-01-01", principal: false },
    { unidadeLotacaoId: UNI_B, unidadeLotacaoNome: "Loja B", vigenciaInicio: "2026-12-01", principal: true },
  ] });
  const r = await n.consultarPonto(OA, { competencia: "2026-12", colaboradorId: p.id, gradesDeLotacao });
  assert.equal(r.consolidado.detalhe.find((d) => d.dia === "2026-12-04").previstaMin, 540, "principal = B");
  const amb = await prepararCompleto({ lotacoes: [
    { unidadeLotacaoId: UNI_A, unidadeLotacaoNome: "Loja A", vigenciaInicio: "2026-01-01", principal: false },
    { unidadeLotacaoId: UNI_B, unidadeLotacaoNome: "Loja B", vigenciaInicio: "2026-12-01", principal: false },
  ] });
  const ra = await amb.n.consultarPonto(OA, { competencia: "2026-12", colaboradorId: amb.p.id, gradesDeLotacao: amb.gradesDeLotacao });
  assert.equal(ra.consolidado.detalhe.find((d) => d.dia === "2026-12-04").previstaMin, null, "ambíguo: sem escala, o ponto original permanece");
  assert.equal(ra.marcacoesBrutas.length, marcacoes.length, "marcações originais intactas");
});

test("segurança: gradesDeLotacao é parâmetro do SERVIDOR; na leitura por lotação é ignorado; salário só para quem tem a permissão; destinos só para a empregadora", async () => {
  const { n, p, gradesDeLotacao } = await prepararCompleto();
  const forjada = await n.consultarPonto(leitura, { competencia: "2026-12", colaboradorId: p.id, gradesDeLotacao: { [UNI_B]: { [p.id]: { "2026-12-04": trab("01:00", "02:00") } } } });
  assert.equal(forjada.consolidado.detalhe.find((d) => d.dia === "2026-12-04").previstaMin, null, "leitura por lotação só aceita `grades`");
  await assert.rejects(n.consultarDestinosDeLotacao(leitura, { competencia: "2026-12" }), (e) => /FV2_/.test(e.codigo));
  const dest = await n.consultarDestinosDeLotacao(OA, { competencia: "2026-12" });
  assert.deepEqual(dest.destinos.map((d) => [d.unidadeLotacaoId, d.colaboradorIds]), [[UNI_B, [p.id]]]);
  // salário: quem enxerga o Financeiro enxerga os valores (herança documentada); quem NÃO tem a permissão financeira não lê a conferência nem os destinos
  const semFinanceiro = ctx(ORG_A, UNI_A, ["financeiro_v2.colaboradores_ver"]);
  await assert.rejects(n.consultarConferenciaSalarial(semFinanceiro, { competencia: "2026-12", gradesDeLotacao }), (e) => /FV2_PERMISSAO/.test(e.codigo));
  await assert.rejects(n.consultarPonto(ctx(ORG_A, UNI_A, []), { competencia: "2026-12", colaboradorId: p.id, gradesDeLotacao }), (e) => /FV2_PERMISSAO/.test(e.codigo));
  void REF;
});
