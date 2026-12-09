// Acompanhamento financeiro diário e VR/VT (Colaboradores 3.0). Dados 100% FICTÍCIOS. Um único motor (o da Conferência salarial).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { criarCifraDeDadosPessoais } from "../../src/modules/financeiro-v2/index.js";
import { calcularBeneficios, periodoDe, valoresDaUnidade } from "../../src/modules/financeiro-v2/dominio/beneficiosDiarios.js";
import { UNI_A, ctx, montar } from "./helpers/cenario.js";

const A = ctx(); const cifra = criarCifraDeDadosPessoais(randomBytes(32));
const P1 = "11111111-1111-4111-8111-111111111111"; const P2 = "22222222-2222-4222-8222-222222222222";
const trab = { tipo: "TRABALHO", entrada: "11:00", saida: "20:00" };

test("valores por unidade (Saci/Açaí 15/8; North 19/10,80) e períodos semanal, quinzenal, mensal e personalizado", () => {
  assert.deepEqual([valoresDaUnidade("Subway Saci").vrCentavos, valoresDaUnidade("Açaí no Grau Saci").vtCentavos], [1500, 800]);
  assert.deepEqual([valoresDaUnidade("Subway North Shopping").vrCentavos, valoresDaUnidade("Subway North Shopping").vtCentavos], [1900, 1080]);
  assert.equal(valoresDaUnidade("Outra", { vrCentavos: 2000, vtCentavos: 900 }).atribuicao, "INFORMADO");
  assert.deepEqual(periodoDe({ tipo: "SEMANAL", competencia: "2026-12", referencia: "2026-12-09" }), { tipo: "SEMANAL", inicio: "2026-12-07", fim: "2026-12-13", codigo: 2, rotulo: "2026-12-07 a 2026-12-13", marca: "[auto:2026-12-07..2026-12-13]" });
  assert.equal(periodoDe({ tipo: "SEMANAL", competencia: "2026-12", referencia: "2026-12-01" }).inicio, "2026-12-01"); // semana de borda recortada na competência
  assert.deepEqual([periodoDe({ tipo: "QUINZENAL", competencia: "2026-12", quinzena: 2 }).inicio, periodoDe({ tipo: "QUINZENAL", competencia: "2026-12", quinzena: 2 }).fim], ["2026-12-16", "2026-12-31"]);
  assert.equal(periodoDe({ tipo: "MENSAL", competencia: "2026-12" }).fim, "2026-12-31");
  assert.throws(() => periodoDe({ tipo: "PERSONALIZADO", competencia: "2026-12", inicio: "2026-11-30", fim: "2026-12-05" }), /dentro de/);
});

test("VR/VT: só dia de trabalho escalado; folga, férias, afastamento e sem escala não geram; ajuste da gestão e revisões; registrado não duplica", () => {
  const grade = { [P1]: { "2026-12-01": trab, "2026-12-02": { tipo: "FOLGA" }, "2026-12-03": trab, "2026-12-04": trab, "2026-12-05": { tipo: "FERIAS" }, "2026-12-07": { ...trab, troca: { com: P2 } } }, [P2]: { "2026-12-01": trab } };
  const periodo = periodoDe({ tipo: "MENSAL", competencia: "2026-12" });
  const r = calcularBeneficios({ grade, periodo, valores: valoresDaUnidade("Subway Saci"), pessoas: [{ id: P1, nome: "A" }, { id: P2, nome: "B" }], ausencias: [{ colaboradorId: P1, inicio: "2026-12-04", fim: "2026-12-04", tipo: "FERIAS" }], ajustes: [{ colaboradorId: P1, data: "2026-12-03", tipo: "VT", elegivel: false, motivo: "foi de carona" }], registrados: [{ colaboradorId: P2, tipo: "VR", valorCentavos: 1500, descricao: "manual" }] });
  const a = r.linhas[0]; const b = r.linhas[1];
  assert.equal(a.diasContemplados, 3); // 01, 03 (só VR), 07
  assert.equal(a.vrCentavos, 3 * 1500); assert.equal(a.vtCentavos, 2 * 800);
  assert.ok(a.revisoes.some((x) => /férias\/afastamento/.test(x.motivo))); assert.ok(a.revisoes.some((x) => /trocado/.test(x.motivo)));
  assert.equal(b.aGerarVrCentavos, 0); assert.equal(b.aGerarVtCentavos, 800); // VR já registrado manualmente: não regera
  assert.equal(r.totais.totalCentavos, a.totalCentavos + b.totalCentavos);
  const sem = calcularBeneficios({ grade: {}, periodo, valores: valoresDaUnidade("x"), pessoas: [{ id: P1, nome: "A" }] });
  assert.equal(sem.totais.totalCentavos, 0); assert.equal(sem.linhas[0].diasContemplados, 0);
});

async function pessoa(n, nome, ext, salario) {
  const p = await n.cadastrarColaborador(A, { nome, chave: ext });
  await n.vincularIdentificador(A, { colaboradorId: p.id, tipo: "PONTO_EXTERNO", fonte: "SINTETICO", valor: ext });
  await n.registrarLotacao(A, { colaboradorId: p.id, unidadeLotacaoId: UNI_A, unidadeLotacaoNome: "Subway Saci Fictícia", vigenciaInicio: "2026-01-01", justificativa: "Lotação fictícia" });
  if (salario) await n.registrarContrato(A, { colaboradorId: p.id, cargo: "Atendente", salarioBaseCentavos: salario, cargaMensalHoras: 220, vigenciaInicio: "2026-01-01", fonte: "Contrato sintético", justificativa: "Admissão fictícia" });
  return p;
}

test("aplicação: proposta pela escala aprovada, aprovação registra sem duplicar e sem gerar conta a pagar; sem escala aprovada nada é calculado", async () => {
  const n = montar({ cifraDeDadosPessoais: cifra }).nucleo;
  const p = await pessoa(n, "Pessoa Um Fictícia", "b1", 200000);
  const sem = await n.calcularBeneficiosDiarios(A, { competencia: "2026-12", periodo: { tipo: "MENSAL" } });
  assert.equal(sem.totais.totalCentavos, 0); assert.ok(sem.aviso);
  const e = await n.criarEscalaGestao(A, { competencia: "2026-12", grade: { [p.id]: { "2026-12-01": trab, "2026-12-02": trab, "2026-12-03": { tipo: "FOLGA" } } } });
  await n.aprovarEscalaGestao(A, { escalaId: e.id });
  const prop = await n.calcularBeneficiosDiarios(A, { competencia: "2026-12", periodo: { tipo: "QUINZENAL", quinzena: 1 } });
  assert.equal(prop.linhas[0].vrCentavos, 3000); assert.equal(prop.linhas[0].vtCentavos, 1600);
  const ap = await n.aprovarBeneficiosDiarios(A, { competencia: "2026-12", periodo: { tipo: "QUINZENAL", quinzena: 1 }, justificativa: "Conferido pela gestão" });
  assert.equal(ap.criados.length, 2); assert.equal(ap.totalCentavos, 4600); assert.equal(ap.contaAPagar.gerada, false);
  const de_novo = await n.aprovarBeneficiosDiarios(A, { competencia: "2026-12", periodo: { tipo: "QUINZENAL", quinzena: 1 }, justificativa: "Conferido pela gestão" });
  assert.equal(de_novo.criados.length, 0); // nada duplicado
  const ben = await n.consultarBeneficios(A, { competencia: "2026-12" });
  assert.equal((ben.beneficios ?? ben.itens ?? []).filter((x) => x.tipo === "VR").length, 1);
  await assert.rejects(() => n.aprovarBeneficiosDiarios(A, { competencia: "2026-12", periodo: { tipo: "MENSAL" }, justificativa: " " }), /justificativa/);
});

test("acompanhamento financeiro: usa o motor existente, salário ausente é pendente (não zero), VR/VT e projeção do mês", async () => {
  const n = montar({ cifraDeDadosPessoais: cifra }).nucleo;
  const a = await pessoa(n, "Com Salário Fictícia", "c1", 200000); const s = await pessoa(n, "Sem Salário Fictício", "c2", null);
  const e = await n.criarEscalaGestao(A, { competencia: "2026-12", grade: { [a.id]: { "2026-12-01": trab, "2026-12-02": trab }, [s.id]: { "2026-12-01": trab } } });
  await n.aprovarEscalaGestao(A, { escalaId: e.id });
  const r = await n.consultarAcompanhamentoFinanceiro(A, { competencia: "2026-12", agora: "2026-12-10T15:00:00Z" });
  const ra = r.linhas.find((l) => l.colaboradorId === a.id); const rs = r.linhas.find((l) => l.colaboradorId === s.id);
  assert.equal(ra.salarioBaseCentavos, 200000); assert.equal(rs.salarioBaseCentavos, null); assert.equal(rs.remuneracaoBrutaEstimadaCentavos, null);
  assert.equal(ra.beneficios.vrAcumuladoCentavos, 3000); assert.equal(rs.beneficios.vrAcumuladoCentavos, 1500);
  assert.equal(r.totais.semSalario, 1); assert.equal(r.totais.salariosBaseCentavos, 200000); assert.equal(r.diasDecorridos, 10); assert.equal(r.estimativa, true);
  assert.equal(ra.pagamentos.comprovadosCentavos, null);
  const semSens = { ...A, permissoes: A.permissoes.filter((x) => x !== "financeiro_v2.colaboradores_sensivel") };
  await assert.rejects(() => n.consultarAcompanhamentoFinanceiro(semSens, { competencia: "2026-12" }), /sens/i);
});

test("fluxo do fechamento: independente da folha oficial; etapas bloqueiam em ordem, nada é executado sozinho", async () => {
  const n = montar({ cifraDeDadosPessoais: cifra }).nucleo;
  const f0 = await n.consultarFluxoDoFechamento(A, { competencia: "2026-12", agora: "2026-12-10T15:00:00Z" });
  assert.equal(f0.independenteDaFolhaOficial, true); assert.deepEqual(f0.etapas.map((e) => e.id), ["APURACAO", "PENDENCIAS", "CONFERENCIA", "EXPORTACAO", "CONTABILIDADE", "FOLHA_OFICIAL", "PAGAMENTO"]);
  assert.equal(f0.etapas[0].estado, "SEM_DADOS"); assert.equal(f0.etapas.find((e) => e.id === "FOLHA_OFICIAL").estado, "AGUARDANDO_FOLHA"); assert.equal(f0.etapas.find((e) => e.id === "PAGAMENTO").estado, "AGUARDANDO_FOLHA");
  const p = await pessoa(n, "Fluxo Fictícia", "f1", 200000);
  await n.importarMarcacoes(A, { fonte: "SINTETICO", registros: [{ idExterno: "x1", colaboradorExterno: "f1", momento: "2026-12-02T11:00:00-03:00", tipo: "INDEFINIDA", revisao: "1" }] });
  const f1 = await n.consultarFluxoDoFechamento(A, { competencia: "2026-12", agora: "2026-12-10T15:00:00Z" });
  assert.equal(f1.etapas[0].estado, "EM_ANDAMENTO"); assert.notEqual(f1.etapas.find((e) => e.id === "EXPORTACAO").estado, "CONCLUIDA"); assert.ok(f1.etapaAtual);
});
