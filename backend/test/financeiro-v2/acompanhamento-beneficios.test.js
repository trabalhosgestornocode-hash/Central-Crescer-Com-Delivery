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

const configurar = (n, { vr = 1500, vt = 800, inicio = "2026-12-01", c = A } = {}) => Promise.all([
  n.configurarBeneficio(c, { escopo: "UNIDADE", tipo: "VR", valorCentavos: vr, vigenciaInicio: inicio, justificativa: "Valor confirmado pela gestão" }),
  n.configurarBeneficio(c, { escopo: "UNIDADE", tipo: "VT", valorCentavos: vt, aplicaATodos: true, vigenciaInicio: inicio, justificativa: "Valor confirmado pela gestão" }),
]);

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
  const naoConfig = await n.calcularBeneficiosDiarios(A, { competencia: "2026-12", periodo: { tipo: "MENSAL" } });
  assert.equal(naoConfig.configurado, false); assert.match(naoConfig.aviso, /Configure/);
  await configurar(n);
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
  const semCfg = await n.consultarAcompanhamentoFinanceiro(A, { competencia: "2026-12", agora: "2026-12-10T15:00:00Z" });
  assert.equal(semCfg.linhas[0].beneficios.vrAcumuladoCentavos, null); assert.equal(semCfg.linhas[0].custoAcumuladoCentavos, null); assert.equal(semCfg.totais.vrAcumuladoCentavos, null); // sem configuração: pendente, nunca zero
  await configurar(n);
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

test("configuração por ID da unidade: vigência com histórico, individual vence a da unidade, VT só para elegíveis, isolamento entre unidades", async () => {
  const n = montar({ cifraDeDadosPessoais: cifra }).nucleo;
  const a = await pessoa(n, "Ana VT Fictícia", "v1", 200000); const b = await pessoa(n, "Bia Sem VT Fictícia", "v2", 200000); const cc = await pessoa(n, "Cris Fictícia", "v3", 200000);
  await n.configurarBeneficio(A, { escopo: "UNIDADE", tipo: "VR", valorCentavos: 1500, vigenciaInicio: "2026-12-01", justificativa: "Valor da gestão" });
  await n.configurarBeneficio(A, { escopo: "UNIDADE", tipo: "VT", valorCentavos: 800, aplicaATodos: false, vigenciaInicio: "2026-12-01", justificativa: "Valor da gestão" });
  const g = (id) => ({ [id]: { "2026-12-01": trab, "2026-12-02": trab, "2026-12-15": trab, "2026-12-16": trab } });
  const e = await n.criarEscalaGestao(A, { competencia: "2026-12", grade: { ...g(a.id), ...g(b.id), ...g(cc.id) } }); await n.aprovarEscalaGestao(A, { escalaId: e.id });
  // VT sem elegibilidade configurada: não presume que todos têm direito
  let r = await n.calcularBeneficiosDiarios(A, { competencia: "2026-12", periodo: { tipo: "MENSAL" } });
  assert.equal(r.linhas[0].vtCentavos, 0); assert.ok(r.linhas[0].revisoes.some((x) => /elegibilidade ao VT/.test(x.motivo))); assert.equal(r.linhas[0].vrCentavos, 4 * 1500);
  // individual: Ana tem VT (R$ 8,00 próprio, 2 deslocamentos), Bia explicitamente sem direito
  await n.configurarBeneficio(A, { escopo: "COLABORADOR", colaboradorId: a.id, tipo: "VT", valorCentavos: 800, deslocamentosPorDia: 2, vigenciaInicio: "2026-12-01", justificativa: "Pega dois ônibus" });
  await n.configurarBeneficio(A, { escopo: "COLABORADOR", colaboradorId: b.id, tipo: "VT", valorCentavos: 800, elegivel: false, vigenciaInicio: "2026-12-01", justificativa: "Mora perto" });
  // vigência: a partir de 16/12 o VR da unidade muda; a anterior é encerrada em 15/12 e o histórico fica
  await n.configurarBeneficio(A, { escopo: "UNIDADE", tipo: "VR", valorCentavos: 1700, vigenciaInicio: "2026-12-16", justificativa: "Reajuste" });
  r = await n.calcularBeneficiosDiarios(A, { competencia: "2026-12", periodo: { tipo: "MENSAL" } });
  const L = (id) => r.linhas.find((x) => x.colaboradorId === id);
  assert.equal(L(a.id).vtCentavos, 4 * 1600); assert.equal(L(b.id).vtCentavos, 0); assert.ok(L(b.id).detalhe.some((d) => /Sem direito ao VT/.test(d.motivo)));
  assert.equal(L(a.id).vrCentavos, 3 * 1500 + 1700); // vigência por dia (15/12 ainda na antiga)
  const cfg = await n.consultarConfigBeneficios(A); const vr = cfg.configuracoes.filter((x) => x.escopo === "UNIDADE" && x.tipo === "VR");
  assert.equal(vr.length, 2); assert.equal(vr.find((x) => x.valorCentavos === 1500).vigenciaFim, "2026-12-15");
  await assert.rejects(() => n.configurarBeneficio(A, { escopo: "UNIDADE", tipo: "VR", valorCentavos: 1700, vigenciaInicio: "2026-12-16", justificativa: "x" }), /começando nesta data/);
  // outra unidade não enxerga nem herda: sem configuração própria, fica pendente
  const outra = ctx(undefined, "aaaaaaaa-0000-4000-8000-0000000000a2");
  assert.equal((await n.consultarConfigBeneficios(outra)).configuracoes.length, 0);
  const semPerm = { ...A, permissoes: A.permissoes.filter((x) => x !== "financeiro_v2.colaboradores_sensivel") };
  await assert.rejects(() => n.configurarBeneficio(semPerm, { escopo: "UNIDADE", tipo: "VT", valorCentavos: 100, vigenciaInicio: "2026-12-20", justificativa: "x" }));
  assert.equal((await n.consultarConfigBeneficios(semPerm)).configuracoes[0].valorCentavos, null); // valor oculto sem permissão salarial
});

test("Contas a Pagar: prévia sem gravar, geração tudo-ou-nada com permissão financeira, descrição com período e dias, idempotente; lançamento manual parcial não duplica", async () => {
  const n = montar({ cifraDeDadosPessoais: cifra }).nucleo;
  const a = await pessoa(n, "Ana Obrigação Fictícia", "o1", 200000); const b = await pessoa(n, "Bia Obrigação Fictícia", "o2", 200000);
  await configurar(n);
  const g = (id) => ({ [id]: Object.fromEntries(["01", "02", "03", "04", "05", "06"].map((d) => [`2026-12-${d}`, trab])) });
  const e = await n.criarEscalaGestao(A, { competencia: "2026-12", grade: { ...g(a.id), ...g(b.id) } }); await n.aprovarEscalaGestao(A, { escalaId: e.id });
  // a Bia já teve VR dos dias 01 a 03 lançado à mão (padrão do formulário) — parcialmente coincidente com a semana
  await n.registrarObrigacao(A, { contraparteNova: { tipo: "OUTRO", nome: "Funcionários — Vale-refeição" }, valorOriginalCentavos: 4500, categoria: "VALE_REFEICAO", descricao: "VR - Bia Obrigação Fictícia | Período: 01/12 a 03/12/2026 | Dias trabalhados: 1, 2, 3 | 3 dias x R$ 15,00", competencia: "2026-12", dataEmissao: "2026-12-01", vencimento: "2026-12-01" });
  const per = { tipo: "SEMANAL", referencia: "2026-12-01" };
  const prop = await n.calcularBeneficiosDiarios(A, { competencia: "2026-12", periodo: per });
  const Lb = prop.linhas.find((x) => x.colaboradorId === b.id); const La = prop.linhas.find((x) => x.colaboradorId === a.id);
  assert.equal(La.vrCentavos, 6 * 1500); assert.equal(Lb.vrCentavos, 3 * 1500, "só os dias 04–06 (01–03 já lançados à mão)"); assert.equal(Lb.vtCentavos, 6 * 800);
  assert.equal(prop.manuais.sobrepostos.length, 1);
  await n.aprovarBeneficiosDiarios(A, { competencia: "2026-12", periodo: per, justificativa: "Conferido pela gestão" });
  const previa = await n.previaObrigacoesBeneficios(A, { competencia: "2026-12", periodo: per });
  assert.equal(previa.geraRealmente, false); assert.equal(previa.pendencias.length, 0); assert.equal(previa.itens.filter((i) => i.acao === "CRIAR").length, 4); // 2 pessoas × (VR + VT)
  const iBiaVr = previa.itens.find((i) => i.colaboradorId === b.id && i.tipo === "VR"); assert.match(iBiaVr.descricao, /Período: 01\/12 a 06\/12\/2026/); assert.match(iBiaVr.descricao, /Dias contemplados: 04, 05, 06/); assert.equal(iBiaVr.valorCentavos, 4500);
  const semFin = { ...A, permissoes: A.permissoes.filter((x) => x !== "financeiro_v2.registrar") };
  await assert.rejects(() => n.gerarObrigacoesBeneficios(semFin, { competencia: "2026-12", periodo: per, justificativa: "x" }));
  const ger = await n.gerarObrigacoesBeneficios(A, { competencia: "2026-12", periodo: per, vencimento: "2026-12-08", justificativa: "Autorizado pela gestão" });
  assert.equal(ger.criadas.length, 4); assert.equal(ger.criadas.reduce((s, x) => s + x.valorCentavos, 0), 6 * 1500 + 4500 + 2 * 6 * 800);
  const de_novo = await n.gerarObrigacoesBeneficios(A, { competencia: "2026-12", periodo: per, justificativa: "Autorizado pela gestão" });
  assert.equal(de_novo.criadas.length, 0); assert.equal(de_novo.idempotente, true);
  // depois de gerar, recalcular o mesmo período não propõe nada de novo (as contas geradas contam como já lançadas)
  const apos = await n.calcularBeneficiosDiarios(A, { competencia: "2026-12", periodo: per });
  assert.equal(apos.totais.totalCentavos, 0);
});

test("anti-duplicidade: lançamento manual SEM período na descrição bloqueia aprovar; só mexe em dezembro/benefícios da unidade", async () => {
  const n = montar({ cifraDeDadosPessoais: cifra }).nucleo;
  const a = await pessoa(n, "Ana Manual Fictícia", "m1", 200000); await configurar(n);
  const e = await n.criarEscalaGestao(A, { competencia: "2026-12", grade: { [a.id]: { "2026-12-01": trab } } }); await n.aprovarEscalaGestao(A, { escalaId: e.id });
  await n.registrarObrigacao(A, { contraparteNova: { tipo: "OUTRO", nome: "Funcionários — Vale-transporte" }, valorOriginalCentavos: 800, categoria: "VALE_TRANSPORTE", descricao: "VT - Ana Manual Fictícia", competencia: "2026-12", dataEmissao: "2026-12-01", vencimento: "2026-12-01" });
  await assert.rejects(() => n.aprovarBeneficiosDiarios(A, { competencia: "2026-12", periodo: { tipo: "MENSAL" }, justificativa: "Conferido" }), /não informam o período/);
});

test("a escala APROVADA alimenta o motor trabalhista (HE e atraso mudam com a escala) e aprovar não altera as marcações originais", async () => {
  const { escalasDoMotor } = await import("../../src/modules/financeiro-v2/dominio/escalasGestao.js");
  assert.deepEqual(escalasDoMotor({ gestao: { "2026-12-01": trab, "2026-12-02": { tipo: "FOLGA" } }, ponto: [{ data: "2026-12-02", tipo: "work", previstoSeg: 1 }, { data: "2026-12-03", tipo: "work", previstoSeg: 28800 }] }).map((e) => [e.data, e.tipo, e.previstoSeg]), [["2026-12-01", "work", 9 * 3600], ["2026-12-02", "day_off", 0], ["2026-12-03", "work", 28800]]); // gestão prevalece por dia; o ponto segue valendo onde a gestão não escalou
  const n = montar({ cifraDeDadosPessoais: cifra }).nucleo;
  const p = await pessoa(n, "Motor Fictícia", "mm1", 220000);
  const marcas = [["2026-12-01", "08:45"], ["2026-12-01", "17:45"]]; // chegou 45 min depois do início que a gestão escalou (08:00)
  await n.importarMarcacoes(A, { fonte: "SINTETICO", registros: marcas.map(([d, h], i) => ({ idExterno: `mm-${i}`, colaboradorExterno: "mm1", momento: `${d}T${h}:00-03:00`, tipo: "INDEFINIDA", revisao: "1" })) });
  const antes = (await n.consultarConferenciaSalarial(A, { competencia: "2026-12", cenarios: ["BASE"] })).linhas[0];
  const marcacoesAntes = JSON.stringify(await n.consultarPontoDoColaborador?.(A, { colaboradorId: p.id, competencia: "2026-12" }) ?? null);
  const e = await n.criarEscalaGestao(A, { competencia: "2026-12", grade: { [p.id]: { "2026-12-01": { tipo: "TRABALHO", entrada: "08:00", saida: "17:00", saidaIntervalo: "12:00", retornoIntervalo: "13:00" } } } });
  await n.aprovarEscalaGestao(A, { escalaId: e.id });
  const depois = (await n.consultarConferenciaSalarial(A, { competencia: "2026-12", cenarios: ["BASE"] })).linhas[0];
  const jd = (l) => l.calculo.memoria.jornadas.find((j) => j.dia === "2026-12-01");
  assert.ok(jd(depois), "jornada apurada");
  assert.equal(antes.calculo.horas.atrasoSeg, 0); assert.ok(depois.calculo.horas.atrasoSeg >= 45 * 60, `atraso apurado contra a escala aprovada: ${depois.calculo.horas.atrasoSeg}`); assert.notDeepEqual(JSON.stringify(antes.calculo.horas), JSON.stringify(depois.calculo.horas), "a escala aprovada muda o previsto usado pelo cálculo (não é só exibição)");
  assert.equal(JSON.stringify(await n.consultarPontoDoColaborador?.(A, { colaboradorId: p.id, competencia: "2026-12" }) ?? null), marcacoesAntes); // marcações originais intactas
});
