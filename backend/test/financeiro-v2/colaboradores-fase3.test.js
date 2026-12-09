// Financeiro 3.0 — COLABORADORES, FASE 3: provisão salarial contínua, calendário de contas a pagar, contabilização da folha aprovada,
// fechamento para a contabilidade e painel. Dados 100% SINTÉTICOS. Roda em memória e no PostgreSQL isolado (FV2_REPOSITORIO=postgres).
// Relógio do cenário: 15/10/2026 (helpers/cenario.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { ACAO, CODIGO, criarCifraDeDadosPessoais } from "../../src/modules/financeiro-v2/index.js";
import { TIPO } from "../../src/modules/financeiro-v2/dominio/catalogos.js";
import { ORG_A, OUTRO_USUARIO, TODAS, UNI_A, UNI_A2, ctx, montar, rejeita, saida } from "./helpers/cenario.js";
import { bytesSinteticos, eventosSinteticos, folhaFortesSintetica, hm } from "./helpers/folhaSintetica.js";

const cifra = criarCifraDeDadosPessoais(randomBytes(32));
const A = ctx();
const A_APROVADOR = ctx(ORG_A, UNI_A, TODAS, OUTRO_USUARIO);
// 08/12: com a herança (0043) quem tem o Financeiro tem o módulo; estes contextos tiram a herança de propósito (concessão explícita)
const SEM_SENSIVEL = { ...ctx(ORG_A, UNI_A, TODAS.filter((a) => a !== ACAO.COLABORADORES_SENSIVEL)), semHerancaDeColaboradores: true };
const SO_FINANCEIRO = { ...ctx(ORG_A, UNI_A, TODAS.filter((a) => !a.includes("colaboradores_"))), semHerancaDeColaboradores: true };
const A2 = ctx(ORG_A, UNI_A2);
const LOJA_X = UNI_A; // 09/12: a loja de lotação é a própria unidade do Financeiro (a unidade mostra quem tem lotação nela)
const LOJA_Y = "aaaaaaaa-0000-4000-8000-00000000000b";
const fonteLei = { tipo: "LEI", referencia: "Regra sintética de teste" };

async function cenario() {
  const m = montar({ cifraDeDadosPessoais: cifra });
  const n = m.nucleo;
  const um = await n.cadastrarColaborador(A, { nome: "Pessoa Sintética Um", admissao: "2026-01-10", chave: "p1" });
  const dois = await n.cadastrarColaborador(A, { nome: "Pessoa Sintética Dois", admissao: "2026-11-24", chave: "p2" });
  const tres = await n.cadastrarColaborador(A, { nome: "Pessoa Sintética Três", admissao: "2026-02-01", chave: "p3" }); // sem salário cadastrado
  await n.registrarContrato(A, { colaboradorId: um.id, cargo: "Atendente", salarioBaseCentavos: 180000, cargaMensalHoras: 220, vigenciaInicio: "2026-01-10", fonte: "Contrato sintético", justificativa: "Admissão" });
  await n.registrarContrato(A, { colaboradorId: dois.id, cargo: "Operador", salarioBaseCentavos: 167500, cargaMensalHoras: 180, vigenciaInicio: "2026-11-24", fonte: "Contrato sintético", justificativa: "Admissão" });
  await n.registrarLotacao(A, { colaboradorId: um.id, unidadeLotacaoId: LOJA_X, unidadeLotacaoNome: "Loja Sintética X", vigenciaInicio: "2026-01-10", justificativa: "Lotação informada pela gestão" });
  await n.registrarLotacao(A, { colaboradorId: dois.id, unidadeLotacaoId: LOJA_Y, unidadeLotacaoNome: "Loja Sintética Y", vigenciaInicio: "2026-11-24", justificativa: "Lotação informada pela gestão" });
  await n.vincularIdentificador(A, { colaboradorId: um.id, tipo: "MATRICULA_DP", fonte: "FORTES_PESSOAL", valor: "900001" });
  return { ...m, n, um, dois, tres };
}
const linha = (r, id) => r.colaboradores.find((l) => l.colaboradorId === id);

test("rotina: provisão por vínculo vigente sem depender do ponto; idempotente; salário desconhecido e admissão no meio do mês", async () => {
  const { n, um, dois, tres } = await cenario();
  const r1 = await n.gerarProvisoes(A, { competencia: "2026-11" });
  assert.deepEqual([r1.criadas, r1.semSalario], [3, 1]);
  const r2 = await n.gerarProvisoes(A, { competencia: "2026-11" });
  assert.deepEqual([r2.criadas, r2.atualizadas, r2.iguais], [0, 0, 3], "segunda passada não cria nem versiona nada");
  const t = await n.consultarGestaoSalarial(A, { competencia: "2026-11" });
  assert.equal(linha(t, um.id).brutoPrevistoCentavos, 180000);
  // 09/12: lotada em OUTRA unidade não aparece na tabela desta unidade; pelo filtro explícito da lotação, aparece com o cálculo
  assert.equal(linha(t, dois.id), undefined, "lotação em outra unidade: fora da tabela desta unidade");
  assert.equal(linha(await n.consultarGestaoSalarial(A, { competencia: "2026-11", lotacao: LOJA_Y }), dois.id).brutoPrevistoCentavos, 39083, "7 dias de 1.675,00 (mês de 30)");
  assert.deepEqual([linha(t, tres.id).situacaoProvisao, linha(t, tres.id).brutoPrevistoCentavos], ["SEM_SALARIO", null]); // sem salário conhecido o valor é desconhecido, nunca zero
  assert.ok(linha(t, um.id).desconhecidos.includes("HORAS_VARIAVEIS"), "sem ponto: componente desconhecido, não zero");
  assert.deepEqual([linha(t, um.id).proximoVencimento, linha(t, um.id).statusFinanceiro], ["2026-12-05", "PREVISTO"]);
  assert.equal(linha(t, um.id).unidade.nome, "Loja Sintética X");
  // Desligamento antes da competência: a provisão é encerrada (não some).
  await n.alterarSituacaoDoColaborador(A, { colaboradorId: tres.id, situacao: "DESLIGADO", data: "2026-10-31", justificativa: "Desligamento sintético" });
  const r3 = await n.gerarProvisoes(A, { competencia: "2026-11" });
  assert.equal(r3.encerradas, 1);
  assert.equal(linha(await n.consultarGestaoSalarial(A, { competencia: "2026-11" }), tres.id), undefined);
});

test("previsão atualizada durante a competência: evento lançado atualiza a provisão já existente (com versão); férias saem do salário", async () => {
  const { n, um } = await cenario();
  await n.gerarProvisoes(A, { competencia: "2026-11" });
  await n.registrarEventoColaborador(A, { colaboradorId: um.id, tipo: "GRATIFICACAO", competencia: "2026-11", valorCentavos: 15000, descricao: "Meta sintética", chave: "g1" });
  const t = await n.consultarGestaoSalarial(A, { competencia: "2026-11" });
  assert.equal(linha(t, um.id).brutoPrevistoCentavos, 195000);
  const p = (await n.consultarPerfilColaborador(A, { colaboradorId: um.id, competencia: "2026-11" }));
  assert.equal(p.historicoMensal[0].brutoPrevistoCentavos, 195000, "a provisão gravada acompanhou o evento");
  await n.registrarEventoColaborador(A, { colaboradorId: um.id, tipo: "FERIAS", inicio: "2026-11-16", fim: "2026-12-15", chave: "f1" });
  const t2 = await n.consultarGestaoSalarial(A, { competencia: "2026-11" });
  assert.equal(linha(t2, um.id).brutoPrevistoCentavos, 90000 + 15000, "15 dias de salário + gratificação; férias à parte");
  await rejeita(n.registrarEventoColaborador(A, { colaboradorId: um.id, tipo: "QUEBRA_DE_CAIXA", competencia: "2026-11", chave: "q1" }), CODIGO.ENTRADA_INVALIDA);
});

test("empresa empregadora: o CNPJ do relatório de eventos e o da folha ficam PENDENTES lado a lado; só o documento individual confirma", async () => {
  const { n, um } = await cenario();
  await n.registrarVinculoInformado(A, { colaboradorId: um.id, cnpj: "11.111.111/0001-91", nome: "EMPRESA SINTETICA A", fonte: "RELATORIO_EVENTOS" });
  await n.registrarVinculoInformado(A, { colaboradorId: um.id, cnpj: "22222222000100", nome: "EMPRESA SINTETICA B", fonte: "FOLHA_FORTES" });
  let t = await n.consultarGestaoSalarial(A, { competencia: "2026-11" });
  assert.deepEqual([linha(t, um.id).empresa.situacao, linha(t, um.id).empresa.divergente, linha(t, um.id).empresa.informados.length], ["PENDENTE_CONFIRMACAO", true, 2]);
  await rejeita(n.confirmarVinculoEmpregaticio(A, { colaboradorId: um.id, cnpj: "22222222000100", nome: "EMPRESA SINTETICA B", vigenciaInicio: "2026-01-10", justificativa: "x" }), CODIGO.ENTRADA_INVALIDA);
  await n.confirmarVinculoEmpregaticio(A, { colaboradorId: um.id, cnpj: "22222222000100", nome: "EMPRESA SINTETICA B", vigenciaInicio: "2026-01-10", documentoReferencia: "Contrato de trabalho sintético", justificativa: "Conferido no contrato" });
  t = await n.consultarGestaoSalarial(A, { competencia: "2026-11" });
  assert.deepEqual([linha(t, um.id).empresa.situacao, linha(t, um.id).empresa.cnpj, linha(t, um.id).empresa.informados.length], ["CONFIRMADO", "22222222000100", 2], "a informação divergente continua registrada");
});

test("importações registram o CNPJ de cada fonte (Fortes e eventos) sem substituir um pelo outro", async () => {
  const m = montar({ cifraDeDadosPessoais: cifra });
  const n = m.nucleo;
  const p = await n.cadastrarColaborador(A, { nome: "PESSOA SINTETICA NOVA", admissao: "2026-11-24", chave: "x1" });
  await n.vincularIdentificador(A, { colaboradorId: p.id, tipo: "MATRICULA_DP", fonte: "FORTES_PESSOAL", valor: "900046" });
  const paginas = folhaFortesSintetica({ colaboradores: [{ codigo: "900046", nome: "PESSOA SINTETICA NOVA", admissao: "24/11/2026", cargaH: 210, salario: 167500, fgts: 3126, eventos: [{ codigo: "011", descricao: "Salário-Base", ref: "7 dia(s)", provento: 39083 }] }] });
  await n.confirmarFolhaFortes(A, { paginas, bytes: bytesSinteticos("fortes-x1"), cnpjConfirmado: "11111111000191", competenciaConfirmada: "2026-11" });
  const ev = [{ nome: "LOJA SINTETICA", linhas: eventosSinteticos({ empresa: "EMPRESA SINTETICA DO RELATORIO", cnpj: "22.222.222/0001-00", linhas: [{ nome: "PESSOA SINTETICA NOVA", normais: hm(8) }] }) }];
  await n.confirmarEventosDp(A, { abas: ev, bytes: bytesSinteticos("eventos-x1"), competenciaConfirmada: "2026-11", cnpjConfirmado: "22222222000100", confirmacoes: [{ chave: "PESSOA SINTETICA NOVA", colaboradorId: p.id }] });
  const perfil = await n.consultarPerfilColaborador(A, { colaboradorId: p.id, competencia: "2026-11" });
  assert.deepEqual(perfil.vinculosInformados.map((v) => [v.fonte, v.cnpj, v.situacao]).sort(), [["FOLHA_FORTES", "11111111000191", "INFORMADO"], ["RELATORIO_EVENTOS", "22222222000100", "INFORMADO"]]);
  assert.equal(perfil.empresa.situacao, "PENDENTE_CONFIRMACAO");
});

test("permissões: sem a ação sensível a tabela mostra horas e estados, nunca dinheiro; com ela, cada leitura fica registrada", async () => {
  const { n, um, repositorio } = await cenario();
  const sem = await n.consultarGestaoSalarial(SEM_SENSIVEL, { competencia: "2026-11" });
  const l = linha(sem, um.id);
  assert.deepEqual([l.salarioContratualCentavos, l.brutoPrevistoCentavos, l.liquidoPrevistoCentavos, l.valoresRestritos, sem.totais.brutoPrevistoCentavos], [null, null, null, true, null]);
  assert.equal(l.cargaMensalHoras, 220);
  await rejeita(n.consultarGestaoSalarial(SO_FINANCEIRO, { competencia: "2026-11" }), CODIGO.PERMISSAO_INSUFICIENTE);
  await rejeita(n.montarFechamento(SEM_SENSIVEL, { competencia: "2026-11" }), CODIGO.PERMISSAO_INSUFICIENTE);
  assert.equal(await n.agendaDaFolhaNoCalendario(SO_FINANCEIRO, { mes: "2026-12" }), null, "calendário de quem não vê Colaboradores não recebe a folha");
  await n.consultarGestaoSalarial(A, { competencia: "2026-11" });
  const consultas = await repositorio.transacao((tx) => tx.listar(A, TIPO.CONSULTA_SENSIVEL), { escopo: A });
  assert.ok(consultas.some((x) => x.motivo === "Gestão salarial — tabela da competência"));
});

test("calendário: FOLHA DE PAGAMENTO — COMPETÊNCIA 11/2026 no 5º dia útil, por empresa e unidade; previsão não é conta (não aceita baixa)", async () => {
  const { n, um, dois } = await cenario();
  await n.gerarProvisoes(A, { competencia: "2026-11" });
  const ag = await n.agendaDaFolhaNoCalendario(A, { mes: "2026-12" });
  const dia = ag.dias.find((d) => d.data === "2026-12-05");
  assert.equal(dia.titulo, "FOLHA DE PAGAMENTO — COMPETÊNCIA 11/2026");
  assert.equal(dia.estimativa, true);
  assert.deepEqual(dia.grupos.map((g) => g.unidade?.nome ?? "SEM_LOTACAO").sort(), ["Loja Sintética X", "Loja Sintética Y", "SEM_LOTACAO"], "quem não tem lotação nem salário também aparece (como pendência)");
  assert.equal(dia.grupos.flatMap((g) => g.itens).find((i) => i.colaboradorId === um.id).previstoCentavos, 180000);
  const oculto = await n.agendaDaFolhaNoCalendario(SEM_SENSIVEL, { mes: "2026-12" });
  assert.ok(oculto.dias[0].grupos.every((g) => g.itens.every((i) => i.previstoCentavos === null)));
  // A previsão não é título: o calendário financeiro e as contas a pagar não a contam.
  const cal = await n.consultarCalendarioFinanceiro(A, { mes: "2026-12" });
  assert.equal(cal.totais.titulos, 0);
  const prov = (await n.consultarPerfilColaborador(A, { colaboradorId: dois.id, competencia: "2026-11" })).historicoMensal[0];
  assert.equal(prov.estado, "PREVISTA");
});

async function folhaAprovada(n, um, dois, { competencia = "2026-11" } = {}) {
  const itens = [
    { colaboradorId: um.id, rubrica: "SALARIO_BASE", natureza: "PROVENTO", valorCentavos: 180000 }, { colaboradorId: um.id, rubrica: "INSS", natureza: "DESCONTO", valorCentavos: 14400 },
    { colaboradorId: um.id, rubrica: "FGTS", natureza: "ENCARGO_PATRONAL", valorCentavos: 14400 },
    { colaboradorId: dois.id, rubrica: "SALARIO_BASE", natureza: "PROVENTO", valorCentavos: 39083 }, { colaboradorId: dois.id, rubrica: "FGTS", natureza: "ENCARGO_PATRONAL", valorCentavos: 3127 },
  ];
  const f = (await n.importarFolha(A, { competencia, itens })).folha;
  await n.conferirFolha(A, { competencia });
  return n.aprovarFolha(A_APROVADOR, { folhaId: f.id });
}
const regrasDeGuias = [
  { tipo: "VENCIMENTO", fonte: fonteLei, vigenciaInicio: "2020-01-01", parametros: { codigo: "INSS", modo: "DIA_FIXO", dia: 20, ajuste: "ANTECIPAR", sabadoUtil: false } },
  { tipo: "VENCIMENTO", fonte: fonteLei, vigenciaInicio: "2020-01-01", parametros: { codigo: "FGTS", modo: "DIA_FIXO", dia: 20, ajuste: "ANTECIPAR", sabadoUtil: false } },
];

test("contabilização: folha aprovada vira contas reais pelo mecanismo existente; guias sem regra própria bloqueiam; idempotente", async () => {
  const { n, um, dois } = await cenario();
  await n.gerarProvisoes(A, { competencia: "2026-11" });
  const f = await folhaAprovada(n, um, dois);
  const pend = await n.contabilizarFolha(A_APROVADOR, { folhaId: f.id }).then(() => null, (e) => e);
  assert.equal(pend?.detalhes?.motivo ?? pend?.motivo ?? pend?.dados?.motivo, "PENDENCIAS_DA_CONTABILIZACAO");
  for (const r of regrasDeGuias) await n.registrarRegraTrabalhista(A, r);
  const r = await n.contabilizarFolha(A_APROVADOR, { folhaId: f.id });
  assert.equal(r.folha.estado, "CONTABILIZADA");
  const liq = r.contas.filter((x) => x.grupo === "LIQUIDO");
  assert.deepEqual(liq.map((x) => x.vencimento), ["2026-12-05", "2026-12-05"]);
  assert.deepEqual(liq.map((x) => x.colaboradorId).sort(), [um.id, dois.id].sort(), "cada conta de líquido ligada ao colaborador");
  assert.deepEqual(r.contas.filter((x) => x.grupo === "RECOLHER").map((x) => [x.codigo, x.vencimento, x.valorCentavos]), [["FGTS", "2026-12-18", 14400 + 3127], ["INSS", "2026-12-18", 14400]], "uma guia por código; dia 20 (domingo) antecipado; nunca o 5º dia útil");
  // DRE: custo por NATUREZA (não o líquido) e sem dupla contagem: salário bruto + FGTS; o INSS do empregado já está dentro do salário.
  assert.deepEqual(r.custos.map((k) => [k.classe, k.valorCentavos]), [["FGTS", 14400 + 3127], ["SALARIO", 180000 + 39083]]);
  assert.deepEqual([r.conciliacao.custoBate, r.conciliacao.obrigacoesBatem, r.conciliacao.custoNaDreCentavos, r.conciliacao.obrigacoesCentavos], [true, true, 180000 + 39083 + 14400 + 3127, 180000 + 39083 + 14400 + 3127]);
  const dre = await n.apurarCompetencia(A, { competencia: "2026-11" });
  assert.equal(JSON.stringify(dre.dre).includes("Obrigações trabalhistas"), false, "a conta a pagar (passivo) não entra no resultado");
  const contas = await n.consultarContasAPagar(A, {});
  const daFolha = contas.itens.filter((t) => /FOLHA DE PAGAMENTO — COMPETÊNCIA 11\/2026/.test(t.descricao));
  assert.equal(daFolha.length, 4);
  assert.ok(daFolha.every((t) => !/Sintética/.test(`${t.descricao} ${t.fornecedor?.nome ?? ""}`)), "nome da pessoa não vai para Contas a Pagar");
  assert.equal(daFolha.find((t) => t.valorOriginalCentavos === 180000 - 14400)?.categoria?.codigo, "OBRIGACOES_TRABALHISTAS_A_PAGAR");
  assert.ok(daFolha.every((t) => t.efeitoNaDre === "FORA_DO_RESULTADO"), "o custo entrou pelos lançamentos por natureza");
  assert.equal(daFolha.find((t) => t.valorOriginalCentavos === 180000 - 14400)?.colaboradorId, um.id, "vínculo estruturado com o colaborador (para telas autorizadas)");
  const t = await n.consultarGestaoSalarial(A, { competencia: "2026-11" });
  assert.deepEqual([linha(t, um.id).statusFinanceiro, linha(t, um.id).folhaOficialCentavos], ["OBRIGACAO_GERADA", 165600]);
  assert.equal((await n.consultarPerfilColaborador(A, { colaboradorId: um.id, competencia: "2026-11" })).historicoMensal[0].estado, "CONVERTIDA");
  const de_novo = await n.contabilizarFolha(A_APROVADOR, { folhaId: f.id });
  assert.equal(de_novo.idempotente, true);
  assert.equal((await n.consultarContasAPagar(A, {})).itens.filter((x) => /COMPETÊNCIA 11\/2026/.test(x.descricao)).length, 4, "nenhuma segunda conta");
  // A conta real aparece no calendário com o colaborador (para quem vê Colaboradores) e aceita baixa.
  const ag = await n.agendaDaFolhaNoCalendario(A, { mes: "2026-12" });
  const item = ag.dias.find((d) => d.data === "2026-12-05").grupos.flatMap((g) => g.itens).find((i) => i.colaboradorId === um.id);
  assert.deepEqual([item.status, item.saldoCentavos, item.aprovadoCentavos], ["OBRIGACAO_GERADA", 165600, 165600]);
});

test("contabilização: conta lançada à mão correspondente não ganha segunda; obrigação já paga aparece como paga; vencimento passado exige conciliação", async () => {
  const { n, um, dois } = await cenario();
  for (const r of regrasDeGuias) await n.registrarRegraTrabalhista(A, r);
  const banco = await n.configurarContaFinanceira(A, { tipo: "BANCARIA", nome: "Banco Sintético", instituicao: "Banco Teste" });
  const forn = await n.registrarContraparte(A, { tipo: "OUTRO", nome: "Pessoa Sintética Um" });
  const manual = (await n.registrarObrigacao(A, { contraparteId: forn.id, valorOriginalCentavos: 165600, categoria: "SALARIOS_E_ENCARGOS", descricao: "Pessoa Sintética Um salário novembro", competencia: "2026-11", dataEmissao: "2026-10-15", vencimento: "2026-12-05" })).obrigacoes[0];
  await n.gerarProvisoes(A, { competencia: "2026-11" });
  const f = await folhaAprovada(n, um, dois);
  const e = await n.contabilizarFolha(A_APROVADOR, { folhaId: f.id }).then(() => null, (x) => x);
  assert.ok(JSON.stringify(e).includes("CONTA_MANUAL_CORRESPONDENTE"), "suspeita de duplicidade bloqueia até a decisão");
  const r = await n.contabilizarFolha(A_APROVADOR, { folhaId: f.id, vinculos: [{ colaboradorId: um.id, obrigacaoId: manual.id }] });
  assert.ok(r.contas.some((x) => x.vinculada && x.obrigacaoId === manual.id));
  const salarios = (await n.consultarContasAPagar(A, {})).itens.filter((t) => t.valorOriginalCentavos === 165600 && t.situacao !== "CANCELADO");
  assert.equal(salarios.length, 1, "a conta manual é a conta: nenhuma segunda");
  const m = await n.registrarMovimentacao(A, saida(banco.id, 165600, { dataEfetiva: "2026-10-15" }));
  await n.registrarLiquidacao(A, { movimentacaoId: m.movimentacao.id, alocacoes: [{ alvoTipo: "OBRIGACAO", alvoId: manual.id, valorCentavos: 165600 }] });
  assert.equal(linha(await n.consultarGestaoSalarial(A, { competencia: "2026-11" }), um.id).statusFinanceiro, "PAGO");
  // Competência com vencimento já passado (agosto → 05/09/2026, antes de 15/10/2026): exige conciliar o histórico antes.
  const fa = await folhaAprovada(n, um, dois, { competencia: "2026-08" });
  await rejeita(n.contabilizarFolha(A_APROVADOR, { folhaId: fa.id }), CODIGO.OPERACAO_INVALIDA);
  const ok = await n.contabilizarFolha(A_APROVADOR, { folhaId: fa.id, historicoConciliado: true, justificativa: "Extratos de setembro conciliados" });
  assert.equal(ok.folha.estado, "CONTABILIZADA");
});

test("folha retificada depois de contabilizada vira ajuste retroativo (nunca altera a conta em silêncio)", async () => {
  const { n, um, dois } = await cenario();
  for (const r of regrasDeGuias) await n.registrarRegraTrabalhista(A, r);
  const f = await folhaAprovada(n, um, dois);
  await n.contabilizarFolha(A_APROVADOR, { folhaId: f.id });
  const r = await n.importarFolha(A, { competencia: "2026-11", itens: [{ colaboradorId: um.id, rubrica: "SALARIO_BASE", natureza: "PROVENTO", valorCentavos: 181000 }, { colaboradorId: um.id, rubrica: "INSS", natureza: "DESCONTO", valorCentavos: 14400 }, { colaboradorId: um.id, rubrica: "FGTS", natureza: "ENCARGO_PATRONAL", valorCentavos: 14400 }, { colaboradorId: dois.id, rubrica: "SALARIO_BASE", natureza: "PROVENTO", valorCentavos: 39083 }, { colaboradorId: dois.id, rubrica: "FGTS", natureza: "ENCARGO_PATRONAL", valorCentavos: 3127 }], justificativa: "DP retificou o salário" });
  assert.equal(r.ajustesRetroativos.length, 1);
  const perfil = await n.consultarPerfilColaborador(A, { colaboradorId: um.id, competencia: "2026-11" });
  assert.equal(perfil.regularizacoes[0].diferencaCentavos, 1000);
});

test("fechamento mensal: linhas por unidade e por CNPJ, pendências visíveis, modelo configurável e exportação versionada", async () => {
  const { n, um, dois } = await cenario();
  await n.registrarEventoColaborador(A, { colaboradorId: um.id, tipo: "QUEBRA_DE_CAIXA", competencia: "2026-11", valorCentavos: 8000, chave: "q1" });
  await n.registrarEventoColaborador(A, { colaboradorId: um.id, tipo: "FALTA", inicio: "2026-11-10", chave: "fa1" });
  await n.registrarEventoColaborador(A, { colaboradorId: um.id, tipo: "ATRASO", competencia: "2026-11", inicio: "2026-11-11", segundos: 1800, chave: "at1" });
  await n.registrarVinculoInformado(A, { colaboradorId: um.id, cnpj: "11111111000191", nome: "EMPRESA SINTETICA A", fonte: "GESTAO" });
  const x = await n.montarFechamento(A, { competencia: "2026-11", escopo: "UNIDADE", lotacao: LOJA_X });
  assert.equal(x.linhas.length, 1);
  assert.deepEqual([x.linhas[0].matricula, x.linhas[0].quebraDeCaixa, x.linhas[0].faltas, x.linhas[0].atrasos, x.linhas[0].salarioContratual], ["900001", 8000, 1, 1800, 180000]);
  assert.ok(x.pendencias.some((p) => p.motivo === "SEM_PONTO_IMPORTADO") && x.pendencias.some((p) => p.motivo === "EMPRESA_EMPREGADORA_PENDENTE"));
  const porCnpj = await n.montarFechamento(A, { competencia: "2026-11", escopo: "CNPJ", cnpj: "11111111000191" });
  assert.deepEqual(porCnpj.linhas.map((l) => l.colaboradorId), [um.id], "uma única fonte informa: entra no consolidado, com pendência de confirmação");
  assert.ok(porCnpj.pendencias.some((p) => p.colaboradorId === um.id && p.motivo === "EMPRESA_EMPREGADORA_PENDENTE"));
  await n.registrarVinculoInformado(A, { colaboradorId: um.id, cnpj: "22222222000100", nome: "EMPRESA SINTETICA B", fonte: "FOLHA_FORTES" });
  const divergente = await n.montarFechamento(A, { competencia: "2026-11", escopo: "CNPJ", cnpj: "11111111000191" });
  assert.deepEqual([divergente.linhas.length, divergente.pendencias.find((p) => p.colaboradorId === um.id)?.motivo], [0, "EMPRESA_EMPREGADORA_DIVERGENTE"], "fontes divergentes: fica de fora até a confirmação, e aparece como pendência");
  await n.salvarModeloDeExportacao(A, { nome: "Contabilidade sintética", colunas: [{ campo: "nome", rotulo: "Funcionário" }, { campo: "horasExtras50", rotulo: "HE 50" }], separadorCsv: ";" });
  await rejeita(n.salvarModeloDeExportacao(A, { nome: "ruim", colunas: [{ campo: "senha" }] }), CODIGO.ENTRADA_INVALIDA);
  const bytes = new TextEncoder().encode("Funcionário;HE 50\nPessoa Sintética Um;\n");
  const sha = createHash("sha256").update(bytes).digest("hex");
  const e1 = await n.registrarExportacao(A, { competencia: "2026-11", formato: "CSV", escopo: "UNIDADE", filtro: { lotacao: LOJA_X }, bytes, linhas: 1, sha256: sha });
  const e2 = await n.registrarExportacao(A, { competencia: "2026-11", formato: "CSV", escopo: "UNIDADE", filtro: { lotacao: LOJA_X }, bytes, linhas: 1, sha256: sha });
  assert.deepEqual([e1.exportacao.versaoExportacao, e2.repetida], [1, true]);
  const outra = new TextEncoder().encode("Funcionário;HE 50\n");
  const e3 = await n.registrarExportacao(A, { competencia: "2026-11", formato: "CSV", escopo: "UNIDADE", bytes: outra, linhas: 0, sha256: createHash("sha256").update(outra).digest("hex") });
  assert.equal(e3.exportacao.versaoExportacao, 2);
  const depois = await n.montarFechamento(A, { competencia: "2026-11", escopo: "UNIDADE" });
  assert.deepEqual(depois.exportacoes.map((x) => x.versao), [2, 1]);
  assert.equal(depois.modelos[0].colunas[0].rotulo, "Funcionário");
  void dois;
});

test("painel: estimado × realizado, ranking de horas extras, desembolso previsto e divergências pendentes", async () => {
  const { n, um, dois } = await cenario();
  await n.registrarRegraTrabalhista(A, { tipo: "DIVISOR_HORAS", fonte: { tipo: "DP", referencia: "Ofício sintético" }, vigenciaInicio: "2026-01-01", parametros: { divisor: 220 } });
  await n.vincularIdentificador(A, { colaboradorId: um.id, tipo: "PONTO_EXTERNO", fonte: "SINTETICO", valor: "e1" });
  await n.registrarTotaisDoPonto(A, { fonte: "SINTETICO", registros: [{ colaboradorExterno: "e1", competencia: "2026-11", trabalhadosSeg: 792000, extras: [{ percentualBp: 5000, segundos: 36000 }], revisao: "1" }] });
  await n.gerarProvisoes(A, { competencia: "2026-11" });
  const p = await n.consultarPainelDeColaboradores(A, { competencia: "2026-11", faturamentoCentavos: 10000000 });
  assert.equal(p.indicadores.folhaPrevista.natureza, "ESTIMADO");
  assert.equal(p.indicadores.folhaOficial.natureza, "PENDENTE");
  assert.equal(p.rankingHorasExtras[0].colaboradorId, um.id);
  assert.equal(p.indicadores.custoHorasExtras.valorCentavos, 12273, "1.800,00 ÷ 220h × 10h × 1,5 = 122,727… → 122,73");
  assert.ok(p.indicadores.custoSobreFaturamento.pontosBase > 0);
  assert.equal(p.desembolsoPrevisto[0].data, "2026-12-05");
  await folhaAprovada(n, um, dois);
  const depois = await n.consultarPainelDeColaboradores(A, { competencia: "2026-11" });
  assert.deepEqual([depois.indicadores.folhaOficial.natureza, depois.indicadores.custoTotalPessoal.natureza, depois.indicadores.custoSobreFaturamento.motivo], ["REALIZADO", "REALIZADO", "SEM_FATURAMENTO"]);
  const sem = await n.consultarPainelDeColaboradores(SEM_SENSIVEL, { competencia: "2026-11" });
  assert.equal(sem.indicadores.folhaPrevista.valorCentavos, null);
});

test("isolamento por unidade e concorrência: provisões de uma unidade não aparecem na outra; rotinas simultâneas não duplicam", async () => {
  const { n, um } = await cenario();
  await Promise.all([n.gerarProvisoes(A, { competencia: "2026-11" }), n.gerarProvisoes(A, { competencia: "2026-11" })].map((p) => p.catch((e) => e)));
  const t = await n.consultarGestaoSalarial(A, { competencia: "2026-11" });
  assert.equal(t.provisao.gravadas, 3, "uma provisão por colaborador, mesmo com duas rotinas ao mesmo tempo");
  const outra = await n.consultarGestaoSalarial(A2, { competencia: "2026-11" });
  assert.deepEqual([outra.colaboradores.length, outra.provisao.gravadas], [0, 0]);
  await rejeita(n.consultarPerfilColaborador(A2, { colaboradorId: um.id, competencia: "2026-11" }), CODIGO.NAO_ENCONTRADO);
});

// ── MOVA: nenhum dado salarial sem autorização específica ─────────────────────────────────────────────────────────────────
import { OPERACOES_PERMITIDAS, criarPortaFinanceira } from "../../src/modules/mova-financeiro/aplicacao/portaFinanceira.js";
import { ErroFinanceiro, comandos, criarConcessoesMemoria, planoDeContas } from "../../src/modules/financeiro-v2/index.js";

test("MOVA: não chama operação de Colaboradores e não recebe as contas da folha (dado salarial), mesmo lendo Contas a Pagar", async () => {
  assert.deepEqual(OPERACOES_PERMITIDAS.filter((op) => /olaborador|Folha|Provis|Salarial|montarFechamento|registrarExportacao|revelarDados/.test(op)), []);
  const { n, um, dois } = await cenario();
  for (const r of regrasDeGuias) await n.registrarRegraTrabalhista(A, r);
  const f = await folhaAprovada(n, um, dois);
  await n.contabilizarFolha(A_APROVADOR, { folhaId: f.id });
  const forn = await n.registrarContraparte(A, { tipo: "FORNECEDOR", nome: "Fornecedor Sintético" });
  await n.registrarObrigacao(A, { contraparteId: forn.id, valorOriginalCentavos: 5000, categoria: "INSUMOS", descricao: "Compra sintética", competencia: "2026-11", dataEmissao: "2026-10-15", vencimento: "2026-11-20" });
  const todas = (await n.consultarContasAPagar(A, {})).itens;
  assert.ok(todas.some((t) => t.restricao === "SALARIAL"), "na tela do Financeiro a conta da folha existe (marcada)");
  const porta = criarPortaFinanceira({ nucleo: n, concessoes: criarConcessoesMemoria(), financeiro: { ACAO, ErroFinanceiro, validarObrigacao: comandos.validarObrigacao, categoriaProvisoria: planoDeContas.CATEGORIA_DESPESA_A_CLASSIFICAR } });
  const escopo = { organizacaoId: ORG_A, unidadeId: UNI_A, usuarioId: A.usuarioId };
  const doMova = [...await porta.contasAPagarTodas(escopo), ...await porta.contasAPagarAbertas(escopo)];
  assert.ok(doMova.length > 0, "o MOVA continua vendo as demais contas");
  assert.deepEqual(doMova.filter((t) => t.restricao === "SALARIAL" || /FOLHA DE PAGAMENTO/.test(t.descricao)), []);
});

test("privacidade: sem dados sensíveis, Contas a Pagar/calendário mostram só o TOTAL consolidado da folha; conta e documento individuais não existem", async () => {
  const { n, um, dois } = await cenario();
  for (const r of regrasDeGuias) await n.registrarRegraTrabalhista(A, r);
  const f = await folhaAprovada(n, um, dois);
  const { contas } = await n.contabilizarFolha(A_APROVADOR, { folhaId: f.id });
  const ver = (await n.consultarContasAPagar(SEM_SENSIVEL, {})).itens.filter((t) => t.restricao === "SALARIAL");
  const consolidada = ver.find((t) => t.consolidadoSalarial);
  assert.ok(consolidada, "uma linha consolidada");
  assert.deepEqual([consolidada.consolidadoSalarial, consolidada.valorOriginalCentavos, consolidada.colaboradorId], [2, 165600 + 39083, undefined]);
  assert.equal(ver.filter((t) => t.colaboradorId).length, 0, "nenhuma conta individual de salário");
  const cal = await n.consultarCalendarioFinanceiro(SEM_SENSIVEL, { mes: "2026-12" });
  const totalSens = (await n.consultarCalendarioFinanceiro(A, { mes: "2026-12" })).totais.aVencerCentavos;
  assert.equal(cal.totais.aVencerCentavos, totalSens, "o total do mês é o mesmo (planejamento)");
  assert.ok(cal.dias.find((d) => d.data === "2026-12-05").titulos.every((t) => !t.colaboradorId));
  const individual = contas.find((x) => x.colaboradorId === um.id).obrigacaoId;
  await rejeita(n.detalharContaAPagar(SEM_SENSIVEL, { id: individual }), CODIGO.NAO_ENCONTRADO);
  // filtro por valor não revela um salário: só a linha consolidada existe na lista
  assert.equal((await n.consultarContasAPagar(SEM_SENSIVEL, {})).itens.some((t) => t.valorOriginalCentavos === 165600), false);
  // Salário pago pelo banco: o pagamento aponta para a linha consolidada; todas as telas de quem não tem acesso abrem (PostgreSQL inclusive).
  const banco = await n.configurarContaFinanceira(A, { tipo: "BANCARIA", nome: "Banco Sintético", instituicao: "Banco Teste" });
  const mov = await n.registrarMovimentacao(A, saida(banco.id, 165600, { dataEfetiva: "2026-10-15" }));
  await n.registrarLiquidacao(A, { movimentacaoId: mov.movimentacao.id, alocacoes: [{ alvoTipo: "OBRIGACAO", alvoId: individual, valorCentavos: 165600 }] });
  const visao = await n.apurarVisaoGeral(SEM_SENSIVEL, { competencia: "2026-11" });
  assert.ok(visao);
  await n.consultarResumoFinanceiro(SEM_SENSIVEL, { competencia: "2026-11" });
  const caixa = await n.consultarCaixaEBancos(SEM_SENSIVEL, { inicio: "2026-10-01", fim: "2026-12-31" });
  assert.equal(JSON.stringify(caixa).includes(individual), false, "o pagamento não aponta para a conta individual");
  await n.consultarFluxoDeCaixa(SEM_SENSIVEL, { inicio: "2026-10-01", fim: "2026-12-31" });
  const consol2 = (await n.consultarContasAPagar(SEM_SENSIVEL, {})).itens.find((t) => t.consolidadoSalarial);
  assert.deepEqual([consol2.pagoCentavos, consol2.saldoCentavos], [165600, 39083], "pago e saldo somados na linha consolidada");
});

test("auditoria em revisão (ex.: evento 060) bloqueia a geração das contas até a confirmação da contabilidade e do ponto; nada é corrigido", async () => {
  const m = montar({ cifraDeDadosPessoais: cifra });
  const n = m.nucleo;
  const p = await n.cadastrarColaborador(A, { nome: "PESSOA SINTETICA HE", admissao: "2026-09-01", chave: "he" });
  await n.vincularIdentificador(A, { colaboradorId: p.id, tipo: "MATRICULA_DP", fonte: "FORTES_PESSOAL", valor: "900041" });
  await n.registrarRegraTrabalhista(A, { tipo: "HORA_EXTRA", fonte: fonteLei, vigenciaInicio: "2026-01-01", parametros: { faixas: [{ percentualBp: 5000 }] } });
  for (const r of regrasDeGuias) await n.registrarRegraTrabalhista(A, r);
  const paginas = folhaFortesSintetica({ colaboradores: [{ codigo: "900041", nome: "PESSOA SINTETICA HE", admissao: "01/09/2026", cargaH: 180, salario: 167500, fgts: 13400, eventos: [{ codigo: "011", descricao: "Salário-Base", ref: "30 dia(s)", provento: 167500 }, { codigo: "060", descricao: "Hora Extra 50%", ref: "31h", provento: 432 }, { codigo: "310", descricao: "INSS", ref: "9%", desconto: 15000 }] }] });
  const { folha } = await n.confirmarFolhaFortes(A, { paginas, bytes: bytesSinteticos("aud"), cnpjConfirmado: "11111111000191", competenciaConfirmada: "2026-11" });
  assert.equal(folha.auditoriaDocumento.alertas.length, 1);
  await n.conferirFolha(A, { competencia: "2026-11" });
  await n.aprovarFolha(A_APROVADOR, { folhaId: folha.id });
  const e = await n.contabilizarFolha(A_APROVADOR, { folhaId: folha.id }).then(() => null, (x) => x);
  assert.ok(JSON.stringify(e?.detalhes).includes("AUDITORIA_EM_REVISAO") && JSON.stringify(e?.detalhes).includes("060"));
  await rejeita(n.resolverAlertaDeAuditoria(A_APROVADOR, { folhaId: folha.id, indice: 0, confirmacaoContabilidade: "", confirmacaoPonto: "x", justificativa: "x" }), CODIGO.ENTRADA_INVALIDA);
  await n.resolverAlertaDeAuditoria(A_APROVADOR, { folhaId: folha.id, indice: 0, confirmacaoContabilidade: "E-mail sintético da contabilidade de 10/12", confirmacaoPonto: "Relatório sintético do ponto 11/2026", justificativa: "Valor do Fortes confirmado pelas duas fontes" });
  const ok = await n.contabilizarFolha(A_APROVADOR, { folhaId: folha.id });
  assert.equal(ok.custos.find((k) => k.classe === "HORA_EXTRA").valorCentavos, 432, "o valor do documento é mantido (nenhuma correção automática)");
});

test("prévia da contabilização (sem gravar) e pendência objetiva de vencimento por código; adiantamento já lançado como despesa não é reconhecido duas vezes", async () => {
  const { n, um, dois } = await cenario();
  const forn = await n.registrarContraparte(A, { tipo: "OUTRO", nome: "Adiantamentos (sintético)" });
  const adi = (await n.registrarObrigacao(A, { contraparteId: forn.id, valorOriginalCentavos: 50000, categoria: "SALARIOS_E_ENCARGOS", descricao: "Adiantamento sintético", competencia: "2026-11", dataEmissao: "2026-10-15", vencimento: "2026-11-15" })).obrigacoes[0];
  await n.registrarBeneficio(A, { colaboradorId: um.id, tipo: "ADIANTAMENTO", competencia: "2026-11", valorCentavos: 50000, obrigacaoId: adi.id });
  const itens = [{ colaboradorId: um.id, rubrica: "SALARIO_BASE", natureza: "PROVENTO", valorCentavos: 180000 }, { colaboradorId: um.id, rubrica: "ADIANTAMENTO_SALARIAL", natureza: "DESCONTO", valorCentavos: 50000 }, { colaboradorId: um.id, rubrica: "IRRF", natureza: "DESCONTO", valorCentavos: 1000 }, { colaboradorId: dois.id, rubrica: "SALARIO_BASE", natureza: "PROVENTO", valorCentavos: 39083 }];
  const f = (await n.importarFolha(A, { competencia: "2026-11", itens })).folha;
  await n.conferirFolha(A, { competencia: "2026-11" });
  await n.aprovarFolha(A_APROVADOR, { folhaId: f.id });
  const pv = await n.previaDaContabilizacao(A_APROVADOR, { folhaId: f.id });
  assert.equal(pv.gravaNada, true);
  assert.ok(pv.pendencias.some((x) => x.motivo === "SEM_REGRA_DE_VENCIMENTO" && x.codigo === "IRRF" && x.rubricas.includes("IRRF")), "a pendência diz exatamente qual conta e rubrica dependem da regra");
  assert.equal(pv.custos.find((k) => k.classe === "SALARIO").valorCentavos, 180000 + 39083 - 50000, "o adiantamento já virou despesa na conta própria");
  assert.equal(pv.conciliacao.custoBate, true);
  assert.equal(pv.obrigacoes.find((o) => o.colaboradorId === um.id).valorCentavos, 180000 - 50000 - 1000);
  assert.equal((await n.consultarFolhas(A, { competencia: "2026-11" })).folhas[0].estado, "APROVADA", "a prévia não grava nada");
});

test("proporcionalidade configurável: dias corridos do mês (regra) em vez do mês comercial de 30 dias", async () => {
  const { n, dois } = await cenario();
  await n.registrarRegraTrabalhista(A, { tipo: "PROPORCIONALIDADE", fonte: { tipo: "DP", referencia: "Política sintética do DP" }, vigenciaInicio: "2026-01-01", parametros: { metodo: "DIAS_CORRIDOS" } });
  const p = await n.consultarPerfilColaborador(A, { colaboradorId: dois.id, competencia: "2026-11" });
  const sal = p.provisao.componentes.find((c) => c.codigo === "SALARIO");
  assert.equal(sal.valorCentavos, 39083, "novembro tem 30 dias: 7 dias iguais nos dois métodos");
  assert.match(sal.memoria, /dias corridos do mês/);
  const dez = await n.consultarPerfilColaborador(A, { colaboradorId: dois.id, competencia: "2026-12" });
  assert.equal(dez.provisao.componentes.find((c) => c.codigo === "SALARIO").valorCentavos, 167500, "mês cheio = salário cheio, mesmo com 31 dias");
});
