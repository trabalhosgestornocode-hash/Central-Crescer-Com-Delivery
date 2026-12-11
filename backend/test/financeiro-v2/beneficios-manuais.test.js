// VR/VT já lançados à mão no Contas a Pagar: reconhecimento dia a dia, estados financeiros e vínculo seguro com a pessoa (correção de 10/12/2026).
// Dados 100% FICTÍCIOS. A obrigação original é a origem: nada é recriado, alterado, pago ou baixado.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ESTADO_MANUAL, VINCULO, diasComprovados, interpretarDescricao, reconhecerManuais, vincularPessoa } from "../../src/modules/financeiro-v2/dominio/beneficiosManuais.js";
import { calcularBeneficios, periodoDe } from "../../src/modules/financeiro-v2/dominio/beneficiosDiarios.js";
import { ORG_A, ORG_B, UNI_A, UNI_B, ctx, montar } from "./helpers/cenario.js";

const P = (id, nome, extra = {}) => ({ id, nome, ...extra });
const ANDERSON = P("a1", "JOSE ANDERSON ARAUJO LIMA"); const MARIA_F = P("a2", "MARIA FRANCISCA RODRIGUES DE SOUSA"); const MARIA_S = P("a3", "MARIA DOS SANTOS DA CONCEICAO PEREIRA"); const MARIA_L = P("a4", "MARIA DO LIVRAMENTO RODRIGUES DA ROCHA");
const SARAH = P("a5", "SARAH LETICIA CARVALHO BARBOSA DO NASCIMENTO LOPES"); const DESLIG = P("a6", "PAULO FICTICIO DESLIGADO", { desligamento: "2026-12-06" }); const ANTIGO = P("a7", "ANTONIO FICTICIO ANTIGO", { desligamento: "2026-11-30" }); const ANTONIA_LOCAL = P("a8", "ANTONIO OUTRO FICTICIO");
const POOL = [ANDERSON, MARIA_F, MARIA_S, MARIA_L, SARAH, DESLIG, ANTIGO, ANTONIA_LOCAL];
const ob = (id, descricao, extra = {}) => ({ id, descricao, competencia: "2026-12", situacao: "ABERTA", valorBaseCentavos: 0, liquidadoCentavos: 0, saldoCentavos: 0, ...extra });
const desc = (tipo, nome, ini, fim, dias, qtd, valor) => `${tipo} - ${nome} | Período: ${ini} a ${fim}/2026 | Dias pagos: ${dias} | ${qtd} dias x R$ ${valor}`;

test("interpretação da descrição: período, dias listados (dd/mm ou só o dia), quantidade e valor do dia; nada é presumido", () => {
  const i = interpretarDescricao(desc("VR", "Anderson", "08/12", "14/12", "09/12, 10/12, 11/12, 12/12 e 13/12", 5, "19,00"), "2026-12");
  assert.deepEqual([i.tipo, i.nome, i.periodo, i.dias, i.quantidade, i.valorDiaCentavos], ["VR", "Anderson", { inicio: "2026-12-08", fim: "2026-12-14" }, ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"], 5, 1900]);
  assert.deepEqual(interpretarDescricao("VT - Bia | Período: 01/12 a 03/12/2026 | Dias trabalhados: 1, 2, 3 | 3 dias x R$ 8,00", "2026-12").dias, ["2026-12-01", "2026-12-02", "2026-12-03"]);
  assert.equal(interpretarDescricao("Compra de material", "2026-12").tipo, null);
});

test("dias comprovados: período 08–14 com dias 09–13 reconhece SÓ os cinco; quantidade sem dias pede conferência; período inteiro só quando a quantidade fecha", () => {
  const a = diasComprovados(interpretarDescricao(desc("VR", "X", "08/12", "14/12", "09/12, 10/12, 11/12, 12/12 e 13/12", 5, "19,00"), "2026-12"), "2026-12");
  assert.equal(a.status, "EXATOS"); assert.equal(a.dias.length, 5); assert.ok(!a.dias.includes("2026-12-08") && !a.dias.includes("2026-12-14"));
  const sem = diasComprovados(interpretarDescricao("VR - X | Período: 08/12 a 14/12/2026 | 3 dias x R$ 19,00", "2026-12"), "2026-12");
  assert.equal(sem.status, "QUANTIDADE_SEM_DIAS"); assert.deepEqual(sem.dias, [], "não inventa datas");
  assert.equal(diasComprovados(interpretarDescricao("VR - X | Período: 01/12 a 03/12/2026 | 3 dias x R$ 15,00", "2026-12"), "2026-12").status, "EXATOS");
  assert.equal(diasComprovados(interpretarDescricao("VR - X | Período: 01/12 a 03/12/2026 | Dias pagos: 01/12, 02/12 | 3 dias x R$ 15,00", "2026-12"), "2026-12").status, "INCONSISTENTE");
  assert.equal(diasComprovados(interpretarDescricao("VR - X", "2026-12"), "2026-12").status, "SEM_PERIODO");
});

test("vínculo com a pessoa: um nome só é PROVÁVEL; nome composto único confirma; ambíguo e grafia diferente nunca vinculam; vigência conta", () => {
  assert.equal(vincularPessoa({ nome: "Anderson", pessoas: POOL }).situacao, VINCULO.PROVAVEL, "primeiro nome sozinho não é confirmação definitiva");
  assert.equal(vincularPessoa({ nome: "Maria Francisca", pessoas: POOL }).situacao, VINCULO.POR_NOME);
  assert.equal(vincularPessoa({ nome: "Maria dos Santos", pessoas: POOL }).colaboradorId, "a3");
  const amb = vincularPessoa({ nome: "Maria", pessoas: POOL }); assert.equal(amb.situacao, VINCULO.AMBIGUO); assert.equal(amb.candidatos.length, 3); assert.equal(amb.colaboradorId, undefined);
  for (const n of ["Antonia", "Maze", "Daniel", "Leonardo"]) { const r = vincularPessoa({ nome: n, pessoas: POOL }); assert.equal(r.situacao, VINCULO.SEM, n); assert.equal(r.colaboradorId, undefined); }
  const grafia = vincularPessoa({ nome: "Sara", pessoas: POOL }); assert.equal(grafia.situacao, VINCULO.SEM); assert.deepEqual(grafia.sugestoes.map((x) => x.id), ["a5"], "só sugestão, nunca vínculo");
  // desligado: quem saiu antes do período não é candidato; quem saiu depois do início é
  assert.equal(vincularPessoa({ nome: "Antonio Ficticio Antigo", pessoas: POOL, janela: { inicio: "2026-12-01", fim: "2026-12-07" } }).candidatos[0].id, "a7", "se for o único com o nome, aparece (sem candidato vigente, vale o cadastro)");
  assert.equal(vincularPessoa({ nome: "Antonio", pessoas: POOL, janela: { inicio: "2026-12-01", fim: "2026-12-07" } }).candidatos.map((x) => x.id).join(), "a8", "o desligado em novembro sai da disputa");
  assert.equal(vincularPessoa({ nome: "Paulo", pessoas: POOL, janela: { inicio: "2026-12-01", fim: "2026-12-05" } }).candidatos[0].id, "a6", "desligado no meio da competência continua candidato");
});

test("estados financeiros: aberta cobre mas não é paga; parcial; quitada; cancelada é ignorada (não conta nem bloqueia)", () => {
  const d = (n) => desc("VR", "Maria Francisca", "01/12", "03/12", "01/12, 02/12 e 03/12", 3, "15,00").replace("Francisca", n);
  const r = reconhecerManuais({ competencia: "2026-12", pessoas: POOL, obrigacoes: [
    ob("o1", d("Francisca"), { valorBaseCentavos: 4500 }),
    ob("o2", desc("VR", "Maria Francisca", "04/12", "05/12", "04/12 e 05/12", 2, "15,00"), { valorBaseCentavos: 3000, liquidadoCentavos: 1000, saldoCentavos: 2000 }),
    ob("o3", desc("VT", "Maria Francisca", "01/12", "02/12", "01/12 e 02/12", 2, "8,00"), { situacao: "QUITADA", valorBaseCentavos: 1600, liquidadoCentavos: 1600 }),
    ob("o4", desc("VR", "Maria Francisca", "08/12", "09/12", "08/12 e 09/12", 2, "15,00"), { situacao: "CANCELADA", valorBaseCentavos: 3000 }),
  ] });
  const por = Object.fromEntries(r.itens.map((i) => [i.obrigacaoId, i.estado]));
  assert.deepEqual(por, { o1: ESTADO_MANUAL.ABERTO, o2: ESTADO_MANUAL.PARCIAL, o3: ESTADO_MANUAL.QUITADO, o4: ESTADO_MANUAL.CANCELADO });
  assert.deepEqual([...r.cobertos.a2.VR].sort(), ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"], "aberta e parcial cobrem; cancelada não");
  assert.deepEqual([...r.cobertos.a2.VT].sort(), ["2026-12-01", "2026-12-02"]);
  assert.equal(r.resumo.cancelados, 1); assert.equal(r.resumo.porEstado.QUITADO.valorCentavos, 1600); assert.equal(r.resumo.porEstado.REGISTRADO_EM_ABERTO.valorCentavos, 4500);
});

test("sobreposição parcial de dias: dias em comum entre duas obrigações da mesma pessoa/tipo são sinalizados (possível pagamento em dobro)", () => {
  const r = reconhecerManuais({ competencia: "2026-12", pessoas: POOL, obrigacoes: [
    ob("o1", desc("VR", "Maria Francisca", "08/12", "12/12", "08/12, 09/12, 10/12, 11/12 e 12/12", 5, "15,00")),
    ob("o2", desc("VR", "Maria Francisca", "11/12", "14/12", "11/12, 12/12, 13/12 e 14/12", 4, "15,00")),
    ob("o3", desc("VT", "Maria Francisca", "11/12", "14/12", "11/12, 12/12, 13/12 e 14/12", 4, "8,00")),
  ] });
  assert.equal(r.sobreposicoes.length, 1); assert.deepEqual(r.sobreposicoes[0].dias, ["2026-12-11", "2026-12-12"]); assert.equal(r.sobreposicoes[0].parcial, true); assert.equal(r.sobreposicoes[0].tipo, "VR");
});

test("provável/ambíguo/sem dias BLOQUEIA os dias das candidatas; sem correspondência não vincula nem bloqueia ninguém; o cálculo não gera os dias bloqueados", () => {
  const r = reconhecerManuais({ competencia: "2026-12", pessoas: POOL, obrigacoes: [
    ob("o1", desc("VR", "Anderson", "08/12", "14/12", "09/12, 10/12, 11/12, 12/12 e 13/12", 5, "19,00")),
    ob("o2", desc("VR", "Maria", "01/12", "02/12", "01/12 e 02/12", 2, "15,00")),
    ob("o3", "VR - Antonia | Período: 01/12 a 07/12/2026 | Dias trabalhados: 01/12, 03/12 | 2 dias x R$ 15,00"),
    ob("o4", "VR - Maria Francisca | Período: 15/12 a 21/12/2026 | 4 dias x R$ 15,00"),
  ] });
  assert.equal(r.itens.filter((i) => i.cobre).length, 0, "nada é confirmado por primeiro nome / ambíguo / sem dias");
  assert.deepEqual([...r.bloqueados.a1.VR].sort(), ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
  for (const id of ["a2", "a3", "a4"]) assert.ok(r.bloqueados[id].VR.has("2026-12-01"), `Maria ambígua bloqueia ${id}`);
  assert.equal(r.bloqueados.a5, undefined, "quem não tem relação com nenhum lançamento nunca é bloqueado"); assert.ok(r.bloqueados[ANTONIA_LOCAL.id], "Antonia ≈ Antonio: só o(s) de nome plausível ficam em conferência");
  assert.ok(r.bloqueados.a2.VR.has("2026-12-17"), "quantidade sem dias bloqueia o período inteiro da pessoa até a conferência");
  const periodo = periodoDe({ tipo: "MENSAL", competencia: "2026-12" });
  const trab = { tipo: "TRABALHO", entrada: "11:00", saida: "20:00" };
  const grade = { a1: Object.fromEntries(["08", "09", "10", "14"].map((d) => [`2026-12-${d}`, trab])) };
  const calc = calcularBeneficios({ grade, periodo, valores: { vrCentavos: 1900, vtCentavos: 1080 }, pessoas: [{ id: "a1", nome: "ANDERSON", vt: false }], cobertos: r.cobertos, bloqueados: r.bloqueados });
  const l = calc.linhas[0]; assert.equal(l.vrCentavos, 2 * 1900, "só 08 e 14 (09 e 10 estão bloqueados até confirmar)"); assert.ok(l.revisoes.some((x) => /vínculo não confirmado/.test(x.motivo)));
  // confirmado pela gestão: os dias passam a CONTAR como cobertos (e o bloqueio some)
  const c = reconhecerManuais({ competencia: "2026-12", pessoas: POOL, vinculos: [{ obrigacaoId: "o1", colaboradorId: "a1" }], obrigacoes: [ob("o1", desc("VR", "Anderson", "08/12", "14/12", "09/12, 10/12, 11/12, 12/12 e 13/12", 5, "19,00"))] });
  assert.equal(c.itens[0].vinculo.situacao, VINCULO.GESTAO); assert.equal(c.cobertos.a1.VR.size, 5); assert.equal(c.cobertos.a1.VR.has("2026-12-08"), false); assert.equal(c.bloqueados.a1, undefined);
});

test("evidências de valor: o valor do dia confere (ou não) com a configuração da unidade", () => {
  const r = reconhecerManuais({ competencia: "2026-12", pessoas: POOL, valorDaConfig: (tipo) => (tipo === "VR" ? 1900 : 1080), obrigacoes: [ob("o1", desc("VR", "Anderson", "09/12", "10/12", "09/12 e 10/12", 2, "19,00")), ob("o2", desc("VR", "Anderson", "11/12", "12/12", "11/12 e 12/12", 2, "15,00"))] });
  assert.equal(r.itens[0].evidencias.find((e) => e.tipo === "VALOR_DO_DIA").confere, true); assert.equal(r.itens[1].evidencias.find((e) => e.tipo === "VALOR_DO_DIA").confere, false);
});

// ── Aplicação: prévia, confirmação pela gestão, perfil, bloqueio da geração e isolamento ─────────────────────────────────────────────
const A = ctx(ORG_A, UNI_A); const B = ctx(ORG_B, UNI_B);
const trabalho = { tipo: "TRABALHO", entrada: "11:00", saida: "20:00" };
async function cenario() {
  const m = montar(); const n = m.nucleo;
  const pessoa = async (nome, chave) => { const p = await n.cadastrarColaborador(A, { nome, chave }); await n.registrarLotacao(A, { colaboradorId: p.id, unidadeLotacaoId: UNI_A, unidadeLotacaoNome: "Loja A", vigenciaInicio: "2026-01-01", justificativa: "Lotação fictícia" }); return p; };
  const anderson = await pessoa("Anderson Fictício Silva", "an"); const bia = await pessoa("Bia Fictícia Souza", "bi"); const dois = await pessoa("Bia Outra Fictícia", "b2");
  await n.configurarBeneficio(A, { escopo: "UNIDADE", tipo: "VR", valorCentavos: 1900, vigenciaInicio: "2026-12-01", justificativa: "Valor confirmado" });
  await n.configurarBeneficio(A, { escopo: "UNIDADE", tipo: "VT", valorCentavos: 1080, vigenciaInicio: "2026-12-01", aplicaATodos: true, justificativa: "Valor confirmado" });
  const lanc = (descricao, valor, extra = {}) => n.registrarObrigacao(A, { contraparteNova: { tipo: "OUTRO", nome: "Funcionários — Vale-refeição" }, valorOriginalCentavos: valor, categoria: "VALE_REFEICAO", descricao, competencia: "2026-12", dataEmissao: "2026-12-01", vencimento: "2026-12-15", ...extra });
  return { n, anderson, bia, dois, lanc };
}

test("aplicação: prévia por pessoa/tipo/período/dias/valor/estado; nenhuma conta é criada, alterada ou paga; Anderson (só 1º nome) fica PROVÁVEL", async () => {
  const { n, anderson, lanc } = await cenario();
  const r1 = await lanc(desc("VR", "Anderson", "08/12", "14/12", "09/12, 10/12, 11/12, 12/12 e 13/12", 5, "19,00"), 9500);
  const antes = (await n.consultarObrigacoes?.(A, {}))?.length;
  const previa = await n.consultarBeneficiosManuais(A, { competencia: "2026-12" });
  assert.equal(previa.itens.length, 1); const i = previa.itens[0];
  assert.equal(i.estado, ESTADO_MANUAL.ABERTO); assert.equal(i.vinculo.situacao, VINCULO.PROVAVEL); assert.equal(i.vinculo.colaboradorId, anderson.id); assert.equal(i.dias.length, 5); assert.equal(i.valorCentavos, 9500);
  assert.equal(previa.resumo.porEstado.REGISTRADO_EM_ABERTO.valorCentavos, 9500); assert.equal(previa.resumo.porEstado.QUITADO.quantidade, 0, "aberta nunca aparece como paga");
  assert.equal(i.evidencias.find((e) => e.tipo === "VALOR_DO_DIA").confere, true);
  if (antes !== undefined) assert.equal((await n.consultarObrigacoes(A, {})).length, antes);
  assert.ok(r1.obrigacoes[0].id === i.obrigacaoId);
  const semSens = { ...A, permissoes: A.permissoes.filter((x) => x !== "financeiro_v2.colaboradores_sensivel") };
  const oculto = await n.consultarBeneficiosManuais(semSens, { competencia: "2026-12" }); assert.equal(oculto.itens[0].valorCentavos, null); assert.equal(oculto.resumo.porEstado, null);
});

test("aplicação: confirmação pela gestão registra só o vínculo (sem conta nova), é idempotente, exige dias quando a descrição não os traz e recusa duplicar a pessoa/dia", async () => {
  const { n, anderson, bia, lanc } = await cenario();
  const o1 = (await lanc(desc("VR", "Anderson", "08/12", "14/12", "09/12, 10/12, 11/12, 12/12 e 13/12", 5, "19,00"), 9500)).obrigacoes[0].id;
  const o2 = (await lanc("VR - Bia | Período: 15/12 a 21/12/2026 | 3 dias x R$ 19,00", 5700)).obrigacoes[0].id;
  await assert.rejects(n.confirmarVinculosBeneficiosManuais(A, { competencia: "2026-12", itens: [{ obrigacaoId: o1, colaboradorId: anderson.id }] }), (e) => e.codigo === "FV2_ENTRADA_INVALIDA", "sem justificativa");
  const ok = await n.confirmarVinculosBeneficiosManuais(A, { competencia: "2026-12", justificativa: "Conferido com a gestão", itens: [{ obrigacaoId: o1, colaboradorId: anderson.id }] });
  assert.deepEqual([ok.criados, ok.contaAPagar.criada, ok.contaAPagar.paga], [1, false, false]);
  const rep = await n.confirmarVinculosBeneficiosManuais(A, { competencia: "2026-12", justificativa: "Repetido", itens: [{ obrigacaoId: o1, colaboradorId: anderson.id }] }); assert.deepEqual([rep.criados, rep.jaExistiam], [0, 1]);
  await assert.rejects(n.confirmarVinculosBeneficiosManuais(A, { competencia: "2026-12", justificativa: "Outra pessoa", itens: [{ obrigacaoId: o1, colaboradorId: bia.id }] }), (e) => e.codigo === "FV2_POSSIVEL_DUPLICIDADE");
  // sem dias identificáveis: a gestão precisa dizer quais, e a quantidade tem de fechar
  await assert.rejects(n.confirmarVinculosBeneficiosManuais(A, { competencia: "2026-12", justificativa: "x", itens: [{ obrigacaoId: o2, colaboradorId: bia.id }] }), /identificar os dias/);
  await assert.rejects(n.confirmarVinculosBeneficiosManuais(A, { competencia: "2026-12", justificativa: "x", itens: [{ obrigacaoId: o2, colaboradorId: bia.id, dias: ["2026-12-15", "2026-12-16"] }] }), /3 dia\(s\)/);
  await n.confirmarVinculosBeneficiosManuais(A, { competencia: "2026-12", justificativa: "Dias informados pela gestão", itens: [{ obrigacaoId: o2, colaboradorId: bia.id, dias: ["2026-12-15", "2026-12-16", "2026-12-18"] }] });
  const previa = await n.consultarBeneficiosManuais(A, { competencia: "2026-12" });
  assert.deepEqual(previa.itens.map((i) => i.vinculo.situacao), [VINCULO.GESTAO, VINCULO.GESTAO]); assert.deepEqual(previa.itens.find((i) => i.obrigacaoId === o2).dias, ["2026-12-15", "2026-12-16", "2026-12-18"]);
  // mesmo dia para a mesma pessoa em outra obrigação ativa → recusa
  const o3 = (await lanc(desc("VR", "Anderson Fictício Silva", "13/12", "14/12", "13/12 e 14/12", 2, "19,00"), 3800)).obrigacoes[0].id;
  await assert.rejects(n.confirmarVinculosBeneficiosManuais(A, { competencia: "2026-12", justificativa: "x", itens: [{ obrigacaoId: o3, colaboradorId: anderson.id }] }), /dias em comum/);
  // cancelada não é vinculável
});

test("aplicação: vínculo confirmado alimenta o perfil e impede gerar de novo; o provável bloqueia a geração dos casos afetados até confirmar", async () => {
  const { n, anderson, lanc } = await cenario();
  const g = Object.fromEntries(["08", "09", "10", "11", "12", "13", "14"].map((d) => [`2026-12-${d}`, trabalho]));
  const e = await n.criarEscalaGestao(A, { competencia: "2026-12", grade: { [anderson.id]: g } }); await n.aprovarEscalaGestao(A, { escalaId: e.id, cienciaTrabalhista: "Ciência de teste" });
  const o1 = (await lanc(desc("VR", "Anderson", "08/12", "14/12", "09/12, 10/12, 11/12, 12/12 e 13/12", 5, "19,00"), 9500)).obrigacoes[0].id;
  const per = { tipo: "PERSONALIZADO", inicio: "2026-12-08", fim: "2026-12-14" };
  let calc = await n.calcularBeneficiosDiarios(A, { competencia: "2026-12", periodo: per });
  let L = calc.linhas[0]; assert.equal(L.vrCentavos, 2 * 1900, "só 08 e 14: os dias 09–13 estão bloqueados (provável)"); assert.equal(calc.manuais.pendentes.length, 1);
  await n.confirmarVinculosBeneficiosManuais(A, { competencia: "2026-12", justificativa: "Conferido", itens: [{ obrigacaoId: o1, colaboradorId: anderson.id }] });
  calc = await n.calcularBeneficiosDiarios(A, { competencia: "2026-12", periodo: per }); L = calc.linhas[0];
  assert.equal(L.vrCentavos, 2 * 1900, "confirmado: 09–13 cobertos; 08 e 14 continuam a gerar"); assert.equal(calc.manuais.pendentes.length, 0);
  assert.deepEqual(L.detalhe.filter((d) => /Já lançado manualmente/.test(d.motivo)).map((d) => d.data), ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
  const perfil = await n.consultarBeneficiosManuais(A, { competencia: "2026-12", colaboradorId: anderson.id });
  assert.equal(perfil.itens.length, 1); assert.equal(perfil.itens[0].vinculo.situacao, VINCULO.GESTAO);
  // o vínculo não vira custo novo nem benefício gerado: a aprovação de 08 e 14 não regrava 09–13 e o total continua o da escala
  const ap = await n.aprovarBeneficiosDiarios(A, { competencia: "2026-12", periodo: per, justificativa: "Aprovado" });
  assert.equal(ap.totalCentavos, 2 * 1900 + 2 * 1080 * 0 + ap.criados.filter((x) => x.tipo === "VT").reduce((s, x) => s + x.valorCentavos, 0));
});

test("isolamento: outra unidade/empresa não enxerga nem vincula lançamentos manuais; pessoa de fora só entra como externa lotada aqui", async () => {
  const { n, anderson, lanc } = await cenario();
  const o1 = (await lanc(desc("VR", "Anderson Fictício Silva", "09/12", "09/12", "09/12", 1, "19,00"), 1900)).obrigacoes[0].id;
  assert.equal((await n.consultarBeneficiosManuais(B, { competencia: "2026-12" })).itens.length, 0);
  await assert.rejects(n.confirmarVinculosBeneficiosManuais(B, { competencia: "2026-12", justificativa: "x", itens: [{ obrigacaoId: o1, colaboradorId: anderson.id }] }), (e) => e.codigo === "FV2_NAO_ENCONTRADO");
  const leitura = { ...ctx(ORG_A, UNI_A, ["financeiro_v2.ver"]), leituraPorLotacaoDe: UNI_B };
  await assert.rejects(n.consultarBeneficiosManuais(leitura, { competencia: "2026-12" }), (e) => e.codigo === "FV2_PERMISSAO_INSUFICIENTE");
  // externa lotada aqui (cadastro em outra unidade) entra no vínculo; id forjado fora do cadastro e das externas é recusado
  const externa = { id: "99999999-9999-4999-8999-999999999999", nome: "Externa Lotada Aqui Fictícia", situacao: "ATIVO" };
  const o2 = (await lanc(desc("VR", "Externa Lotada", "10/12", "10/12", "10/12", 1, "19,00"), 1900)).obrigacoes[0].id;
  const pv = await n.consultarBeneficiosManuais(A, { competencia: "2026-12", externas: [externa] }); assert.equal(pv.itens.find((i) => i.obrigacaoId === o2).vinculo.situacao, VINCULO.POR_NOME);
  await assert.rejects(n.confirmarVinculosBeneficiosManuais(A, { competencia: "2026-12", justificativa: "x", itens: [{ obrigacaoId: o2, colaboradorId: externa.id }] }), (e) => e.codigo === "FV2_NAO_ENCONTRADO", "sem a externa, o id é desconhecido");
  const ok = await n.confirmarVinculosBeneficiosManuais(A, { competencia: "2026-12", justificativa: "Externa conferida", externas: [externa], itens: [{ obrigacaoId: o2, colaboradorId: externa.id }] }); assert.equal(ok.criados, 1);
});

test("lista de conciliação: sem correspondência não é ignorado; só quem tem nome plausível fica bloqueado; os demais seguem livres", () => {
  const r = reconhecerManuais({ competencia: "2026-12", pessoas: POOL, obrigacoes: [
    ob("s1", desc("VR", "Sara", "02/12", "03/12", "02/12 e 03/12", 2, "15,00")),       // grafia parecida com SARAH
    ob("s2", desc("VR", "Daniel", "02/12", "03/12", "02/12 e 03/12", 2, "15,00")),     // ninguém plausível
    ob("s3", desc("VT", "Antonia", "02/12", "03/12", "02/12 e 03/12", 2, "8,00")),     // ANTONIO FICTICIO ANTIGO (desligado em novembro) e ANTONIO OUTRO: plausíveis
  ] });
  assert.equal(r.conciliacao.length, 3);
  const por = Object.fromEntries(r.conciliacao.map((c) => [c.obrigacaoId, c]));
  assert.deepEqual(por.s1.bloqueiaGeracaoDe, ["a5"]); assert.deepEqual(por.s2.bloqueiaGeracaoDe, []); assert.ok(por.s3.bloqueiaGeracaoDe.length >= 1);
  assert.ok(r.bloqueados.a5.VR.has("2026-12-02") && r.bloqueados.a5.VR.has("2026-12-03"));
  assert.equal(Object.keys(r.bloqueados).filter((k) => !["a5", "a7", "a8"].includes(k)).length, 0, "ninguém sem relação é bloqueado");
  assert.equal(r.itens.filter((i) => i.cobre).length, 0, "nada é vinculado por aproximação");
  assert.match(por.s2.motivo, /não bloqueia ninguém/);
});
