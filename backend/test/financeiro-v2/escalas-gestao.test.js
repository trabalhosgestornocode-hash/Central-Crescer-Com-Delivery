// Escala da gestão (Colaboradores 3.0): modelos, edição em massa, troca, versões/aprovação e comparação com a escala do ponto. Dados 100% FICTÍCIOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { criarCifraDeDadosPessoais } from "../../src/modules/financeiro-v2/index.js";
import { aplicarEmMassa, cargaDoDia, compararComPonto, coberturaPorDia, duplicarGrade, gerarModelo, resumoPorPessoa, trocarPlantao, validarGrade } from "../../src/modules/financeiro-v2/dominio/escalasGestao.js";
import { UNI_A, ctx, montar } from "./helpers/cenario.js";

const A = ctx();
const cifra = criarCifraDeDadosPessoais(randomBytes(32));
const C1 = "11111111-1111-4111-8111-111111111111"; const C2 = "22222222-2222-4222-8222-222222222222";
const turno12 = { entrada: "18:00", saidaIntervalo: "22:00", retornoIntervalo: "23:00", saida: "06:00" };
const turno = { entrada: "11:00", saidaIntervalo: "15:00", retornoIntervalo: "16:00", saida: "20:00" };

test("modelo 12x36: dias alternados a partir do primeiro plantão; folga no dia seguinte; carga atravessa a meia-noite", () => {
  const g = gerarModelo({ modelo: "12X36", competencia: "2026-12", turno: turno12, primeiroTrabalho: "2026-12-01" });
  assert.equal(g["2026-12-01"].tipo, "TRABALHO"); assert.equal(g["2026-12-02"].tipo, "FOLGA"); assert.equal(g["2026-12-03"].tipo, "TRABALHO"); assert.equal(g["2026-12-31"].tipo, "TRABALHO");
  assert.deepEqual(cargaDoDia(g["2026-12-01"]), { previstoMin: 720, liquidoMin: 660 });
});

test("modelo 6x1: folga fixa no dia da semana ou a cada 7 dias; personalizado com 7 posições", () => {
  const dom = gerarModelo({ modelo: "6X1", competencia: "2026-12", turno, folgaSemana: 0 });
  assert.equal(dom["2026-12-06"].tipo, "FOLGA"); assert.equal(dom["2026-12-07"].tipo, "TRABALHO"); // 06/12/2026 é domingo
  const ciclo = gerarModelo({ modelo: "6X1", competencia: "2026-12", turno, primeiraFolga: "2026-12-03" });
  assert.deepEqual(["2026-12-03", "2026-12-10", "2026-12-17"].map((d) => ciclo[d].tipo), ["FOLGA", "FOLGA", "FOLGA"]);
  const pers = gerarModelo({ modelo: "PERSONALIZADO", competencia: "2026-12", padraoSemana: [null, turno, turno, turno, turno, turno, null] });
  assert.equal(pers["2026-12-05"].tipo, "FOLGA"); assert.equal(pers["2026-12-07"].tipo, "TRABALHO");
  assert.throws(() => gerarModelo({ modelo: "PERSONALIZADO", competencia: "2026-12", padraoSemana: [null] }), /7 dias/);
});

test("validação: horário inválido, intervalo pela metade e data fora da competência são recusados; sem registro = sem escala (nada inferido)", () => {
  assert.throws(() => validarGrade({ [C1]: { "2026-12-01": { tipo: "TRABALHO", entrada: "25:00", saida: "10:00" } } }, "2026-12"), /entrada/);
  assert.throws(() => validarGrade({ [C1]: { "2026-12-01": { tipo: "TRABALHO", entrada: "10:00", saida: "19:00", saidaIntervalo: "14:00" } } }, "2026-12"), /juntos/);
  assert.throws(() => validarGrade({ [C1]: { "2027-01-01": { tipo: "FOLGA" } } }, "2026-12"), /fora da competência/);
  const g = validarGrade({ [C1]: { "2026-12-01": { tipo: "FOLGA" } } }, "2026-12");
  assert.equal(g[C1]["2026-12-02"], undefined);
});

test("edição em massa, troca de plantão, duplicação e cobertura por dia e turno", () => {
  let g = aplicarEmMassa({}, { colaboradores: [C1, C2], datas: ["2026-12-01", "2026-12-02"], dia: { tipo: "TRABALHO", ...turno } });
  g = aplicarEmMassa(g, { colaboradores: [C2], datas: ["2026-12-02"], dia: { tipo: "FERIAS" } });
  const cob = coberturaPorDia(g, "2026-12", [C1, C2]);
  assert.deepEqual([cob[0].trabalhando, cob[0].turnos.MANHA, cob[1].trabalhando, cob[1].ferias, cob[2].semEscala], [2, 2, 1, 1, 2]);
  const t = trocarPlantao(g, { a: C1, b: C2, dataA: "2026-12-01", dataB: null, motivo: "Consulta médica" });
  assert.equal(t[C1]["2026-12-01"], undefined); assert.equal(t[C2]["2026-12-01"].troca.motivo, "Consulta médica");
  assert.throws(() => trocarPlantao(g, { a: C1, b: C2, dataA: "2026-12-05" }), /escalada/);
  const dup = duplicarGrade(gerarModelo({ modelo: "6X1", competencia: "2026-12", turno, folgaSemana: 0 }) && { [C1]: gerarModelo({ modelo: "6X1", competencia: "2026-12", turno, folgaSemana: 0 }) }, { de: "2026-12", para: "2027-01" });
  assert.equal(dup[C1]["2027-01-03"].tipo, "FOLGA"); // domingo
  assert.deepEqual(resumoPorPessoa({ [C1]: { "2026-12-01": { tipo: "TRABALHO", ...turno }, "2026-12-02": { tipo: "FOLGA" } } }, "2026-12")[0].semEscala, 29);
});

test("comparação com a escala do AvanteOne: igual, horário diferente, só na gestão, só no ponto; sem escala nos dois não vira falta nem folga", () => {
  const g = { [C1]: { "2026-12-01": { tipo: "TRABALHO", ...turno }, "2026-12-02": { tipo: "TRABALHO", ...turno }, "2026-12-03": { tipo: "FOLGA" }, "2026-12-04": { tipo: "TRABALHO", ...turno } } };
  const ponto = { [C1]: { "2026-12-01": { tipo: "work", ...turno }, "2026-12-02": { tipo: "work", ...turno, entrada: "10:40" }, "2026-12-03": { tipo: "day_off" }, "2026-12-05": { tipo: "work", ...turno }, "2026-12-06": { tipo: "unscheduled" } } };
  const r = compararComPonto(g, ponto, "2026-12");
  assert.equal(r.total.IGUAL, 2); assert.equal(r.total.HORARIO_DIFERENTE, 1); assert.equal(r.total.SO_NA_GESTAO, 1); assert.equal(r.total.SO_NO_PONTO, 1);
  assert.equal(r.total.SEM_ESCALA_NOS_DOIS, 31 - 5);
});

test("aplicação: rascunho → edição → aprovação; aprovar substitui a anterior com histórico; aprovada não é editável; duplicar cria novo rascunho", async () => {
  const n = montar({ cifraDeDadosPessoais: cifra }).nucleo;
  const r = await n.criarEscalaGestao(A, { competencia: "2026-12", nome: "Dezembro Subway" });
  assert.equal(r.estado, "RASCUNHO"); assert.equal(r.numero, 1);
  const e1 = await n.editarEscalaGestao(A, { escalaId: r.id, acao: { tipo: "MODELO", colaboradores: [C1], modelo: { modelo: "12X36", turno: turno12, primeiroTrabalho: "2026-12-01" } } });
  assert.equal(e1.grade[C1]["2026-12-01"].tipo, "TRABALHO");
  const e2 = await n.editarEscalaGestao(A, { escalaId: r.id, acao: { tipo: "MASSA", colaboradores: [C1], datas: ["2026-12-03"], dia: { tipo: "FERIAS" } } });
  assert.equal(e2.grade[C1]["2026-12-03"].tipo, "FERIAS");
  await assert.rejects(() => n.editarEscalaGestao(A, { escalaId: r.id, acao: { tipo: "MASSA", colaboradores: [C1], datas: ["2027-01-01"], dia: { tipo: "FOLGA" } } }), /fora da competência/);
  const ap = await n.aprovarEscalaGestao(A, { escalaId: r.id });
  assert.equal(ap.estado, "APROVADA");
  await assert.rejects(() => n.editarEscalaGestao(A, { escalaId: r.id, acao: { tipo: "NOME", nome: "x" } }), /Só o rascunho/);
  const copia = await n.duplicarEscalaGestao(A, { escalaId: r.id, competenciaDestino: "2026-12", nome: "Ajuste" });
  assert.equal(copia.estado, "RASCUNHO"); assert.equal(copia.numero, 2);
  await n.aprovarEscalaGestao(A, { escalaId: copia.id, justificativa: "Troca de plantão aprovada" });
  const q = await n.consultarEscalasGestao(A, { competencia: "2026-12" });
  assert.deepEqual(q.versoes.map((v) => v.estado), ["SUBSTITUIDA", "APROVADA"]); assert.equal(q.aprovadaId, copia.id);
  assert.equal(q.cobertura.length, 31); assert.equal(q.temEscalaDoPonto, false);
  const vazia = await n.criarEscalaGestao(A, { competencia: "2027-01" });
  await assert.rejects(() => n.aprovarEscalaGestao(A, { escalaId: vazia.id }), /vazia/);
});
