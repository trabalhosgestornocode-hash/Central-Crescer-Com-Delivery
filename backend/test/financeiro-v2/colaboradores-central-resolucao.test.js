// Central de resolução da Conferência salarial: perguntas objetivas por dia, resposta da gestão por AJUSTE DE PONTO (marcação original
// preservada) e recálculo automático; habitualidade resolve o que não exige a gestão. Dados 100% FICTÍCIOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { criarCifraDeDadosPessoais } from "../../src/modules/financeiro-v2/index.js";
import { UNI_A, ctx, montar } from "./helpers/cenario.js";

const A = ctx();
const cifra = criarCifraDeDadosPessoais(randomBytes(32));
const dia = (d) => `2026-11-${String(d).padStart(2, "0")}`;
const normal = (d) => [`${dia(d)}T10:00:00-03:00`, `${dia(d)}T14:00:00-03:00`, `${dia(d)}T15:00:00-03:00`, `${dia(d)}T19:00:00-03:00`];

async function pessoa(n, nome, ext, marcas) {
  const p = await n.cadastrarColaborador(A, { nome, chave: ext });
  await n.vincularIdentificador(A, { colaboradorId: p.id, tipo: "PONTO_EXTERNO", fonte: "SINTETICO", valor: ext });
  await n.registrarLotacao(A, { colaboradorId: p.id, unidadeLotacaoId: UNI_A, unidadeLotacaoNome: "Loja Fictícia A", vigenciaInicio: "2026-01-01", justificativa: "Lotação fictícia" });
  await n.registrarContrato(A, { colaboradorId: p.id, cargo: "Atendente", salarioBaseCentavos: 200000, cargaMensalHoras: 220, vigenciaInicio: "2026-01-01", fonte: "Contrato sintético", justificativa: "Admissão fictícia" });
  await n.importarMarcacoes(A, { fonte: "SINTETICO", registros: marcas.map((t, i) => ({ idExterno: `${ext}-${i}`, colaboradorExterno: ext, momento: t, tipo: "INDEFINIDA", revisao: "1" })) });
  return p;
}
const linhaDe = async (n, id) => (await n.consultarConferenciaSalarial(A, { competencia: "2026-11" })).linhas.find((x) => x.colaboradorId === id);

test("batida faltando: pergunta objetiva com padrão da pessoa, valor/rubricas afetados e ação de incluir; a resposta recalcula e a pergunta some", async () => {
  const n = montar({ cifraDeDadosPessoais: cifra }).nucleo;
  const marcas = [2, 3, 5, 6, 9, 10].flatMap(normal).concat([`${dia(4)}T10:00:00-03:00`, `${dia(4)}T14:00:00-03:00`, `${dia(4)}T19:00:00-03:00`]);
  const p = await pessoa(n, "Duda Fictícia", "d1", marcas);
  const l = await linhaDe(n, p.id);
  const q = l.resolucao.questoes.find((x) => x.dia === dia(4));
  assert.ok(q, "pergunta do dia 04"); assert.equal(q.tipo, "BATIDA_FALTANTE");
  assert.equal(q.unidade, "Loja Fictícia A"); assert.equal(q.marcacoes.length, 3);
  assert.match(q.pergunta, /Duda Fictícia, dia 2026-11-04/); assert.match(q.pergunta, /retorno do intervalo/);
  assert.ok(q.evidencias.some((x) => x.startsWith("Padrão da pessoa")), "padrão da pessoa como evidência");
  const inc = q.acoes.find((a) => a.acao === "INCLUIR");
  assert.equal(inc.sugestaoHora, "15:00"); assert.equal(inc.tipoMarcacao, "ENTRADA");
  assert.ok(q.acoes.some((a) => a.acao === "DESCONSIDERAR"));
  assert.ok(l.calculo.horas.jornadasIncompletas >= 1);
  // resposta da gestão = ajuste de ponto; a marcação bruta continua lá
  await n.ajustarPonto(A, { colaboradorId: p.id, tipo: "INCLUIR", novoMomento: inc.sugestaoMomento, tipoMarcacao: "ENTRADA", justificativa: "Gestão informou o retorno às 15:00", chave: "t1" });
  const depois = await linhaDe(n, p.id);
  assert.equal(depois.resolucao.questoes.length, 0, "sem pergunta depois de resolvida");
  assert.equal(depois.calculo.horas.jornadasIncompletas, 0);
  assert.equal(depois.resolucao.historico.length, 1); assert.equal(depois.resolucao.historico[0].justificativa, "Gestão informou o retorno às 15:00");
  assert.equal((await n.consultarPonto(A, { colaboradorId: p.id, competencia: "2026-11" })).marcacoesBrutas.length, marcas.length, "marcações originais intactas");
});

test("jornada acima de 12 h fora do padrão: pergunta; confirmar (ajuste sobre o mesmo horário) conclui sem mexer na marcação", async () => {
  const n = montar({ cifraDeDadosPessoais: cifra }).nucleo;
  const longa = [`${dia(4)}T08:00:00-03:00`, `${dia(4)}T12:00:00-03:00`, `${dia(4)}T12:30:00-03:00`, `${dia(4)}T16:30:00-03:00`, `${dia(4)}T17:00:00-03:00`, `${dia(4)}T22:30:00-03:00`]; // 6 batidas (não são as quatro de uma jornada normal): depende de confirmação
  const p = await pessoa(n, "Eli Fictício", "e1", [2, 3, 5, 6, 9, 10].flatMap(normal).concat(longa));
  const l = await linhaDe(n, p.id);
  const q = l.resolucao.questoes.find((x) => x.dia === dia(4));
  assert.equal(q.tipo, "JORNADA_LONGA"); assert.match(q.pergunta, /somam 13h30 trabalhadas/);
  const conf = q.acoes.find((a) => a.acao === "CONFIRMAR");
  await n.ajustarPonto(A, { colaboradorId: p.id, tipo: "ALTERAR_HORARIO", marcacaoId: conf.marcacaoId, novoMomento: conf.momento, justificativa: "Confirmado pela gestão", chave: "t2" });
  const d = await linhaDe(n, p.id);
  assert.equal(d.resolucao.questoes.length, 0); assert.deepEqual(d.resolucao.conferidasPelaGestao, [dia(4)]);
  assert.equal(d.calculo.horas.jornadasIncompletas, 0);
});

test("habitualidade: plantão de 12 h recorrente dentro do padrão da própria pessoa é resolvido pelo sistema e não vira pergunta; fora do padrão continua perguntando", async () => {
  const n = montar({ cifraDeDadosPessoais: cifra }).nucleo;
  const plantao = (d) => [`${dia(d)}T12:00:00-03:00`, `${dia(d)}T16:00:00-03:00`, `${dia(d)}T16:30:00-03:00`, `${dia(d)}T20:30:00-03:00`, `${dia(d)}T21:00:00-03:00`, `${dia(d + 1)}T01:10:00-03:00`]; // 6 batidas, 12h10: só a habitualidade a resolve
  const p = await pessoa(n, "Fabi Fictícia", "f1", [1, 3, 5, 7, 9, 11].flatMap(plantao));
  const l = await linhaDe(n, p.id);
  assert.equal(l.resolucao.questoes.length, 0, "nada a perguntar");
  assert.equal(l.resolucao.inferidasPorHabitualidade.length, 6);
  assert.ok(l.resolucao.inferidasPorHabitualidade.every((x) => x.criterio === "HABITUALIDADE" && x.inferencia === true && x.referencias >= 5));
  // inferência não é comprovação: o valor que depende dela NUNCA é definitivo
  for (const r of l.calculo.rubricas.filter((x) => x.valorCentavos != null && x.parcelas.length)) { assert.notEqual(r.situacao, "CONFERIVEL", r.rubrica); assert.ok(r.motivos.includes("JORNADA_INFERIDA_POR_HABITUALIDADE"), r.rubrica); }
  // confirmar a jornada (ajuste sobre o mesmo horário) tira a inferência
  const j1 = l.resolucao.inferidasPorHabitualidade[0];
  await n.ajustarPonto(A, { colaboradorId: p.id, tipo: "ALTERAR_HORARIO", marcacaoId: j1.marcacoes[0].id, novoMomento: j1.marcacoes[0].momento, justificativa: "Confirmada pela gestão", chave: "t3" });
  const dep = await linhaDe(n, p.id);
  assert.equal(dep.resolucao.inferidasPorHabitualidade.length, 5); assert.ok(dep.resolucao.conferidasPelaGestao.includes(j1.dia));
  // um plantão que termina 3 h depois do habitual NÃO é habitual
  const q = await pessoa(n, "Gil Fictício", "g1", [1, 3, 5, 7, 9, 11].flatMap(plantao).slice(0, -4).concat([`${dia(11)}T12:00:00-03:00`, `${dia(11)}T16:00:00-03:00`, `${dia(11)}T16:30:00-03:00`, `${dia(11)}T20:30:00-03:00`, `${dia(11)}T21:00:00-03:00`, `${dia(12)}T03:30:00-03:00`]));
  const lg = await linhaDe(n, q.id);
  assert.equal(lg.resolucao.questoes.length, 1); assert.equal(lg.resolucao.questoes[0].dia, dia(11)); assert.equal(lg.resolucao.questoes[0].tipo, "JORNADA_LONGA");
});

test("quatro marcações coerentes acima de 12 h: trabalho extraordinário real; calcula normalmente, sem pergunta, e fica só o alerta de jornada excessiva", async () => {
  const n = montar({ cifraDeDadosPessoais: cifra }).nucleo;
  const longa = [`${dia(4)}T08:00:00-03:00`, `${dia(4)}T14:00:00-03:00`, `${dia(4)}T15:00:00-03:00`, `${dia(4)}T22:00:00-03:00`]; // 13h trabalhadas, intervalo de 1 h
  const p = await pessoa(n, "Ivo Fictício", "i1", [2, 3, 5, 6, 9, 10].flatMap(normal).concat(longa));
  const l = await linhaDe(n, p.id);
  assert.equal(l.resolucao.questoes.length, 0, "nada a perguntar");
  assert.equal(l.resolucao.inferidasPorHabitualidade.length, 0, "não é inferência: são marcações reais");
  assert.deepEqual(l.resolucao.alertasJornadaExcessiva.map((x) => [x.dia, x.trabalhadoSeg]), [[dia(4), 13 * 3600]]);
  for (const r of l.calculo.rubricas) assert.ok(!r.motivos.includes("JORNADA_COM_ASSOCIACAO_A_CONFERIR"), r.rubrica);
});
