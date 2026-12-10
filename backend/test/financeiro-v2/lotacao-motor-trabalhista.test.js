// Lotação operacional no MOTOR TRABALHISTA e na jornada (correção de 10/12/2026). Dados 100% FICTÍCIOS.
// Quem trabalha na unidade B com cadastro na unidade A (outra empresa): vale a escala aprovada de B (nunca a de A), a jornada é uma só e nada se duplica.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ACAO } from "../../src/modules/financeiro-v2/index.js";
import { ORG_A, ORG_B, TODAS, UNI_A, UNI_B, ctx, montar } from "./helpers/cenario.js";

const OA = ctx(ORG_A, UNI_A); const OB = ctx(ORG_B, UNI_B);
const leitura = { ...ctx(ORG_A, UNI_A, ["financeiro_v2.ver"]), leituraPorLotacaoDe: UNI_B };
const t = (d, h) => `2026-12-${d}T${h}:00-03:00`;
const trab = (entrada, saida) => ({ tipo: "TRABALHO", entrada, saida });
const marcar = (n, ext, ts) => n.importarMarcacoes(OA, { fonte: "SINTETICO", registros: ts.map((m, i) => ({ idExterno: `${ext}-${i}`, colaboradorExterno: ext, momento: m, tipo: "INDEFINIDA", revisao: "1" })) });

async function cenario({ lotacoes = [{ unidadeLotacaoId: UNI_B, unidadeLotacaoNome: "Loja B", vigenciaInicio: "2026-12-01" }] } = {}) {
  const n = montar().nucleo;
  const p = await n.cadastrarColaborador(OA, { nome: "Pessoa Fictícia Lotada", chave: "e1" });
  await n.vincularIdentificador(OA, { colaboradorId: p.id, tipo: "PONTO_EXTERNO", fonte: "SINTETICO", valor: "e1" });
  for (const l of lotacoes) await n.registrarLotacao(OA, { colaboradorId: p.id, ...l, justificativa: "Lotação fictícia" });
  await n.registrarContrato(OA, { colaboradorId: p.id, cargo: "Atendente", salarioBaseCentavos: 200000, cargaMensalHoras: 220, vigenciaInicio: "2026-01-01", fonte: "Contrato sintético", justificativa: "Admissão fictícia" });
  return { n, p };
}
const aprovar = async (n, c, grade, extra = {}) => { const e = await n.criarEscalaGestao(c, { competencia: "2026-12", grade }); await n.aprovarEscalaGestao(c, { escalaId: e.id, cienciaTrabalhista: "Ciência de teste", ...extra }); return e; };

test("escala da Matriz para quem tem cadastro no Açaí: o motor usa a escala aprovada de B e nunca a de A", async () => {
  const { n, p } = await cenario();
  await marcar(n, "e1", [t("01", "10:00"), t("01", "19:00")]);
  await aprovar(n, OA, { [p.id]: { "2026-12-01": { tipo: "FOLGA" } } });                 // escala da origem diz FOLGA
  await aprovar(n, OB, { [p.id]: { "2026-12-01": trab("10:00", "19:00") } }, { externas: [{ id: p.id, nome: "Pessoa Fictícia Lotada", situacao: "ATIVO" }] });
  const grades = (await n.gradeAprovadaDaCompetencia(OB, { competencia: "2026-12" })).grade;
  assert.deepEqual(Object.keys(grades), [p.id]);
  const sem = await n.consultarPonto(leitura, { competencia: "2026-12", colaboradorId: p.id });
  assert.equal(sem.consolidado.detalhe.find((d) => d.dia === "2026-12-01").previstaMin, null, "sem a escala de B, a de A NÃO vale (nem 'folga' nem previsto)");
  const com = await n.consultarPonto(leitura, { competencia: "2026-12", colaboradorId: p.id, grades });
  assert.equal(com.consolidado.detalhe.find((d) => d.dia === "2026-12-01").previstaMin, 540); assert.equal(com.consolidado.totais.trabalhadosMin, 540);
  // na própria origem a escala da empregadora também NÃO vale para dia de lotação em outra unidade (só a escala de B, quando autorizada)
  const propria = await n.consultarPonto(OA, { competencia: "2026-12", colaboradorId: p.id });
  assert.equal(propria.consolidado.detalhe.find((d) => d.dia === "2026-12-01").previstaMin, null, "a empregadora também não usa a escala dela para dia de lotação em B");
});

test("segurança: `grades` só vale em leitura por lotação; fora dela é ignorado, e a leitura não lê a escala de B", async () => {
  const { n, p } = await cenario();
  await marcar(n, "e1", [t("01", "10:00"), t("01", "19:00")]);
  const forjada = { [p.id]: { "2026-12-01": trab("10:00", "19:00") } };
  const propria = await n.consultarPonto(OA, { competencia: "2026-12", colaboradorId: p.id, grades: forjada });
  assert.equal(propria.consolidado.detalhe.find((d) => d.dia === "2026-12-01").previstaMin, null, "grades forjadas não entram fora da leitura por lotação");
  await assert.rejects(n.gradeAprovadaDaCompetencia(leitura, { competencia: "2026-12" }), (e) => e.codigo === "FV2_PERMISSAO_INSUFICIENTE");
  await assert.rejects(n.gradeAprovadaDaCompetencia(ctx(ORG_B, UNI_B, []), { competencia: "2026-12" }), (e) => /FV2_/.test(e.codigo));
  await aprovar(n, OB, { [p.id]: { "2026-12-01": trab("10:00", "19:00") } }, { externas: [{ id: p.id, nome: "Pessoa Fictícia Lotada", situacao: "ATIVO" }] });
  assert.deepEqual((await n.gradeAprovadaDaCompetencia(OA, { competencia: "2026-12" })).grade, {}, "A não enxerga a escala de B");
});

test("plantão que atravessa a meia-noite é UMA jornada (dia da entrada), com marcações em duas datas; o dia seguinte não vira falta nem sobra", async () => {
  const { n, p } = await cenario();
  await marcar(n, "e1", [t("02", "22:00"), t("03", "06:00")]);
  const grades = { [p.id]: { "2026-12-02": trab("22:00", "06:00") } };
  const r = await n.consultarPonto(leitura, { competencia: "2026-12", colaboradorId: p.id, grades });
  const d2 = r.consolidado.detalhe.find((d) => d.dia === "2026-12-02"); const d3 = r.consolidado.detalhe.find((d) => d.dia === "2026-12-03");
  assert.equal(d2.trabalhadosMin, 480); assert.equal(d2.pares, 1); assert.ok(!d3 || d3.trabalhadosMin === 0 || d3.trabalhadosMin == null, "nada no dia 03");
  assert.equal(r.consolidado.totais.diasTrabalhados, 1); assert.deepEqual(r.consolidado.inconsistencias ?? [], []);
});

test("marcações ambíguas (número ímpar) viram PENDÊNCIA com as marcações originais; nada é presumido nem completado", async () => {
  const { n, p } = await cenario();
  await marcar(n, "e1", [t("04", "11:00"), t("04", "16:00"), t("04", "17:00")]);
  const r = await n.consultarConferenciaSalarial(leitura, { competencia: "2026-12", unidadeLotacaoId: UNI_B, grades: { [p.id]: { "2026-12-04": trab("11:00", "20:00") } } });
  const l = r.linhas.find((x) => x.colaboradorId === p.id);
  assert.ok(l.calculo.memoria.inconsistencias?.length || l.calculo.pendencias.length, "há pendência");
  const ponto = await n.consultarPonto(leitura, { competencia: "2026-12", colaboradorId: p.id });
  assert.equal(ponto.marcacoesBrutas.length, 3, "as 3 marcações originais continuam intactas");
});

test("mudança de lotação na competência e múltiplas lotações: B só enxerga a SUA vigência; a pessoa não duplica; leitura não grava", async () => {
  const { n, p } = await cenario({ lotacoes: [
    { unidadeLotacaoId: UNI_A, unidadeLotacaoNome: "Loja A", vigenciaInicio: "2026-01-01", vigenciaFim: "2026-12-14" },
    { unidadeLotacaoId: UNI_B, unidadeLotacaoNome: "Loja B", vigenciaInicio: "2026-12-15" },
  ] });
  const r = await n.consultarColaboradores(leitura, { competencia: "2026-12" });
  assert.equal(r.colaboradores.length, 1); const v = r.colaboradores[0].vigenciasDeLotacao;
  assert.deepEqual(v.map((x) => [x.unidadeLotacaoId, x.vigenciaInicio]), [[UNI_B, "2026-12-15"]], "só a vigência de B");
  const dupla = await cenario({ lotacoes: [{ unidadeLotacaoId: UNI_A, unidadeLotacaoNome: "Loja A", vigenciaInicio: "2026-01-01" }, { unidadeLotacaoId: UNI_B, unidadeLotacaoNome: "Loja B", vigenciaInicio: "2026-12-01", principal: false }] });
  await marcar(dupla.n, "e1", [t("08", "10:00"), t("08", "19:00")]);
  const viaB = await dupla.n.consultarAdicionais(leitura, { competencia: "2026-12", unidadeLotacaoId: UNI_B, grades: {} });
  const viaA = await dupla.n.consultarAdicionais(OA, { competencia: "2026-12" });
  assert.ok(viaB.linhas.length <= 1 && viaA.linhas.length <= 1, "uma linha por pessoa em cada visão");
  const antes = (await dupla.n.consultarColaboradores(OA, { competencia: "2026-12" })).colaboradores.length;
  await dupla.n.consultarConferenciaSalarial(leitura, { competencia: "2026-12", unidadeLotacaoId: UNI_B, grades: {} });
  assert.equal((await dupla.n.consultarColaboradores(OA, { competencia: "2026-12" })).colaboradores.length, antes);
  void p;
});

test("reconciliação: a soma das classes de jornada bate com o total e as horas/adicionais entram uma única vez", async () => {
  const { n, p } = await cenario();
  await marcar(n, "e1", [
    t("01", "10:00"), t("01", "19:00"),                         // completa normal
    t("02", "22:00"), t("03", "06:00"),                         // completa noturna (1 jornada)
    t("05", "10:00"),                                           // isolada
    t("06", "11:00"), t("06", "16:00"), t("06", "17:00"),       // faltante (3)
  ]);
  const grades = { [p.id]: { "2026-12-01": trab("10:00", "19:00"), "2026-12-02": trab("22:00", "06:00") } };
  const r = await n.consultarPonto(leitura, { competencia: "2026-12", colaboradorId: p.id, grades });
  const det = r.consolidado.detalhe;
  const pares = det.reduce((s, d) => s + d.pares, 0); const incons = (r.consolidado.inconsistencias ?? []).length;
  assert.equal(pares, 3, "três jornadas pareadas (a noturna conta uma só vez; a 11–16 do dia 06 é pareada e a 17:00 sobra)");
  assert.equal(incons, 2, "uma marcação isolada (05) e uma sobrando (06): pendências para a gestão, nunca presumidas");
  assert.equal(pares * 2 + incons, r.marcacoesBrutas.length, "reconciliação: 2 por jornada + sobras = todas as marcações originais");
  const soma = det.reduce((s, d) => s + (d.trabalhadosMin ?? 0), 0);
  assert.equal(soma, r.consolidado.totais.trabalhadosMin, "o total é a soma das jornadas, sem duplicar");
  const ad = await n.consultarAdicionais(leitura, { competencia: "2026-12", unidadeLotacaoId: UNI_B, grades });
  assert.equal(ad.linhas.filter((x) => x.colaboradorId === p.id).length, 1);
  assert.equal(ad.linhas[0].marcacoes.trabalhadosMin ?? ad.linhas[0].marcacoes.trabalhadosSeg / 60, r.consolidado.totais.trabalhadosMin);
});
