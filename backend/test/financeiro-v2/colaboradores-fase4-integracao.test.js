// Financeiro 3.0 — COLABORADORES, FASE 4 (0042): integração AvanteOne de ponta a ponta no núcleo — conexão por unidade, teste,
// prévia de correspondência, confirmação humana, escalas, marcações, alterações observadas, idempotência, trava, falhas, isolamento,
// apuração e atualização das provisões. AvanteOne SIMULADO e dados 100% FICTÍCIOS. Roda em memória e no PostgreSQL isolado.
// Relógio do cenário: 15/10/2026 (helpers/cenario.js) — os períodos usam outubro.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ACAO, CODIGO, criarCifraDeDadosPessoais } from "../../src/modules/financeiro-v2/index.js";
import { clienteDaConexao, variavelDoToken } from "../../src/modules/fv2-integracao/pontoAvanteOne.js";
import { ORG_A, TODAS, UNI_A, UNI_A2, ctx, montar, rejeita } from "./helpers/cenario.js";

const cifra = criarCifraDeDadosPessoais(randomBytes(32));
const A = ctx();
const A2 = ctx(ORG_A, UNI_A2);
const SO_FINANCEIRO = { ...ctx(ORG_A, UNI_A, TODAS.filter((a) => !a.includes("colaboradores_"))), semHerancaDeColaboradores: true };
const SO_CONFERIR = { ...ctx(ORG_A, UNI_A, TODAS.filter((a) => a !== ACAO.COLABORADORES_GERIR)), semHerancaDeColaboradores: true };
const BASE = "https://loja-ficticia.avanteone.com";
const TOKEN = "tk-ficticio-integracao";
const ENV = { FV2_PONTO_HABILITADO: "1", FV2_AVANTEONE_AMBIENTES: `loja-ficticia=${BASE}`, [variavelDoToken("loja-ficticia")]: TOKEN };
const EM_PG = process.env.FV2_REPOSITORIO === "postgres";

/** AvanteOne simulado e mutável (para observar alterações na origem). */
function simulado() {
  const dados = {
    funcionarios: [
      { id: 7, name: "Pessoa Fictícia Um", registration_number: "1007", is_active: true, sector: { id: 1, name: "Geral" }, unit: { id: 1, name: "Unidade Fictícia" }, contracts: [] },
      { id: 8, name: "Pessoa Fictícia Dois", registration_number: null, is_active: true, sector: { id: 1, name: "Geral" }, unit: { id: 1, name: "Unidade Fictícia" }, contracts: [] },
      { id: 9, name: "Quiosque", registration_number: null, is_active: true, sector: { id: 1, name: "Geral" }, unit: { id: 1, name: "Unidade Fictícia" }, contracts: [] },
    ],
    marcacoes: {
      7: [
        { id: 101, employee_id: 7, unit_id: 1, original_at: "2026-10-05T08:00:00-03:00", effective_at: "2026-10-05T08:00:00-03:00", is_adjusted: false, timezone: "America/Fortaleza", source: "quiosque", status: "confirmed", is_valid: true, is_disabled: false },
        { id: 102, employee_id: 7, unit_id: 1, original_at: "2026-10-05T17:00:00-03:00", effective_at: "2026-10-05T17:00:00-03:00", is_adjusted: false, timezone: "America/Fortaleza", source: "quiosque", status: "confirmed", is_valid: true, is_disabled: false },
        { id: 103, employee_id: 7, unit_id: 1, original_at: "2026-10-06T08:00:00-03:00", effective_at: "2026-10-06T08:00:00-03:00", is_adjusted: false, timezone: "America/Fortaleza", source: "quiosque", status: "confirmed", is_valid: false, is_disabled: false },
      ],
      8: [{ id: 201, employee_id: 8, unit_id: 1, original_at: "2026-10-05T09:00:00-03:00", effective_at: "2026-10-05T09:00:00-03:00", is_adjusted: false, timezone: "America/Fortaleza", source: "quiosque", status: "confirmed", is_valid: true, is_disabled: false }],
    },
    escalas: {
      7: [
        { employee_id: 7, date: "2026-10-05", timezone: "America/Fortaleza", type: "work", scale_id: 3, scale_source: "published", intervals: [{ start_at: "2026-10-05T08:00:00-03:00", end_at: "2026-10-05T16:00:00-03:00", duration_seconds: 28800 }], breaks: [], work_interval_seconds: 28800, counts_breaks: false, planned_seconds: 28800 },
        { employee_id: 7, date: "2026-10-06", timezone: "America/Fortaleza", type: "unscheduled", scale_id: null, scale_source: null, intervals: [], breaks: [], work_interval_seconds: 0, counts_breaks: false, planned_seconds: 0 },
      ],
    },
    falharEmpresa: false, falharFuncionario: null, segurar: null,
  };
  const chamadas = [];
  const fetch = async (u, op = {}) => {
    const url = new URL(String(u));
    chamadas.push({ url: url.href, auth: op.headers?.authorization });
    const json = (status, corpo) => ({ status, headers: { get: () => null }, json: async () => corpo });
    if (op.headers?.authorization !== `Bearer ${TOKEN}`) return json(401, {});
    if (dados.segurar) await dados.segurar;
    const emp = url.searchParams.get("employee_id");
    if (dados.falharFuncionario && emp === dados.falharFuncionario) return json(500, {});
    const pg = (lista) => ({ count: lista.length, next: null, previous: null, results: lista });
    switch (url.pathname) {
      case "/api/rh/integrations/v1/company/": return dados.falharEmpresa ? json(503, {}) : json(200, { id: 1, name: "Empresa Fictícia", cnpj: "00.000.000/0001-91", timezone: "America/Fortaleza", units: [{ id: 1, name: "Unidade Fictícia", cnpj: null, disabled: false }] });
      case "/api/rh/integrations/v1/employees/": return json(200, pg(dados.funcionarios));
      case "/api/rh/integrations/v1/time-records/": return json(200, pg((dados.marcacoes[emp] ?? []).filter((m) => m.effective_at.slice(0, 10) >= url.searchParams.get("start_date") && m.effective_at.slice(0, 10) <= url.searchParams.get("end_date"))));
      case "/api/rh/integrations/v1/schedules/": return json(200, pg(dados.escalas[emp] ?? []));
      default: return json(404, {});
    }
  };
  return { dados, chamadas, cliente: (cx) => clienteDaConexao(cx, { env: ENV, fetch, esperar: async () => {} }) };
}

async function cenario() {
  const m = montar({ cifraDeDadosPessoais: cifra });
  const n = m.nucleo;
  const um = await n.cadastrarColaborador(A, { nome: "Pessoa Fictícia Um", admissao: "2026-01-10", chave: "p1" });
  const dois = await n.cadastrarColaborador(A, { nome: "Pessoa Ficticia Dois", admissao: "2026-01-10", chave: "p2" });
  await n.registrarContrato(A, { colaboradorId: um.id, cargo: "Atendente", salarioBaseCentavos: 180000, cargaMensalHoras: 220, vigenciaInicio: "2026-01-10", fonte: "Contrato fictício", justificativa: "Admissão" });
  const sim = simulado();
  const cx = await n.configurarConexaoDoPonto(A, { ambiente: "loja-ficticia", baseUrl: BASE });
  return { ...m, n, um, dois, sim, cx };
}

test("conexão por unidade: sem credencial gravada; endereço validado; idempotente; só quem gere configura", async () => {
  const { n, cx } = await cenario();
  assert.deepEqual([cx.fornecedor, cx.ambiente, cx.baseUrl, cx.situacao, cx.fonte], ["AVANTEONE", "loja-ficticia", BASE, "ATIVA", "AVANTEONE:LOJA-FICTICIA"]);
  assert.equal(JSON.stringify(cx).toLowerCase().includes("token"), false);
  assert.equal((await n.configurarConexaoDoPonto(A, { ambiente: "loja-ficticia", baseUrl: BASE })).id, cx.id, "repetir não cria outra");
  await rejeita(n.configurarConexaoDoPonto(A, { ambiente: "outra-loja", baseUrl: "https://evil.com" }), CODIGO.ENTRADA_INVALIDA);
  await rejeita(n.configurarConexaoDoPonto(A, { ambiente: "loja-ficticia", baseUrl: "https://outra.avanteone.com" }), CODIGO.OPERACAO_INVALIDA);
  await assert.rejects(n.configurarConexaoDoPonto(SO_CONFERIR, { ambiente: "x-loja", baseUrl: "https://x-loja.avanteone.com" }));
  await assert.rejects(n.consultarIntegracoesDoPonto(SO_FINANCEIRO));
  const tela = await n.consultarIntegracoesDoPonto(A, { conector: { habilitado: true, fornecedor: "AVANTEONE", motivo: null, ambientes: [{ ambiente: "loja-ficticia", baseUrl: BASE, comCredencial: true, token: TOKEN }] } });
  assert.deepEqual(tela.conector.ambientes, [{ ambiente: "loja-ficticia", baseUrl: BASE, comCredencial: true }], "a tela recebe os ambientes (mesmo nome de campo) e nada além");
  assert.equal(JSON.stringify(tela).includes(TOKEN), false);
  const outra = await n.consultarIntegracoesDoPonto(A2);
  assert.equal(outra.conexoes.length, 0, "outra unidade não vê a conexão");
});

test("testar conexão: empresa, CNPJ (informação da fonte), fuso e unidades; falha registrada sem avançar estado", async () => {
  const { n, cx, sim } = await cenario();
  const r = await n.testarConexaoDoPonto(A, { conexaoId: cx.id, cliente: sim.cliente, chave: "t1" });
  assert.equal(r.registro.situacao, "CONCLUIDA");
  assert.deepEqual([r.conexao.empresa.nome, r.conexao.empresa.cnpj, r.conexao.empresa.fuso, r.conexao.ultimoTeste.ok], ["Empresa Fictícia", "00.000.000/0001-91", "America/Fortaleza", true]);
  assert.deepEqual(r.conexao.ultimoTeste.colaboradoresPorUnidade, { 1: 3 });
  assert.ok(sim.chamadas.every((c) => c.auth === `Bearer ${TOKEN}` && c.url.startsWith(BASE)));
  sim.dados.falharEmpresa = true;
  const f = await n.testarConexaoDoPonto(A, { conexaoId: cx.id, cliente: sim.cliente, chave: "t2" });
  assert.deepEqual([f.registro.situacao, f.conexao.ultimoTeste.ok, f.conexao.emExecucao], ["FALHOU", false, null], "falha registrada e trava solta");
  assert.equal(f.conexao.ultimaSincronizacaoCompleta, null);
});

test("colaboradores: prévia classificada, nada vinculado por nome; confirmação humana exige justificativa e respeita conflitos", async () => {
  const { n, cx, sim, um, dois } = await cenario();
  const p = await n.sincronizarColaboradoresDoPonto(A, { conexaoId: cx.id, cliente: sim.cliente, chave: "c1" });
  assert.equal(p.registro.situacao, "CONCLUIDA");
  const de = (id) => p.previa.find((i) => i.externo.idExterno === id);
  assert.deepEqual([de("7").classe, de("8").classe, de("9").classe], ["PROVAVEL", "PROVAVEL", "NOVO"]);
  assert.equal(p.contagem.CONFIRMADA, 0, "nenhum vínculo automático");
  assert.equal((await n.consultarIntegracoesDoPonto(A)).conexoes[0].indicadores.colaboradoresVinculados, 0);
  await rejeita(n.confirmarCorrespondenciaDoPonto(A, { conexaoId: cx.id, idExterno: "7", colaboradorId: um.id, justificativa: "" }), CODIGO.ENTRADA_INVALIDA);
  await rejeita(n.confirmarCorrespondenciaDoPonto(A, { conexaoId: cx.id, idExterno: "777", colaboradorId: um.id, justificativa: "Conferido" }), CODIGO.OPERACAO_INVALIDA);
  await assert.rejects(n.confirmarCorrespondenciaDoPonto(SO_CONFERIR, { conexaoId: cx.id, idExterno: "7", colaboradorId: um.id, justificativa: "Conferido" }));
  const ok = await n.confirmarCorrespondenciaDoPonto(A, { conexaoId: cx.id, idExterno: "7", colaboradorId: um.id, justificativa: "Conferido com a gestão" });
  assert.deepEqual([ok.identificador.fonte, ok.identificador.valor, ok.identificador.tipo], ["AVANTEONE:LOJA-FICTICIA", "7", "PONTO_EXTERNO"]);
  assert.equal((await n.confirmarCorrespondenciaDoPonto(A, { conexaoId: cx.id, idExterno: "7", colaboradorId: um.id, justificativa: "de novo" })).repetida, true);
  await rejeita(n.confirmarCorrespondenciaDoPonto(A, { conexaoId: cx.id, idExterno: "8", colaboradorId: um.id, justificativa: "Errado" }), CODIGO.POSSIVEL_DUPLICIDADE);
  await rejeita(n.confirmarCorrespondenciaDoPonto(A, { conexaoId: cx.id, idExterno: "7", colaboradorId: dois.id, justificativa: "Errado" }), CODIGO.POSSIVEL_DUPLICIDADE);
  const p2 = await n.sincronizarColaboradoresDoPonto(A, { conexaoId: cx.id, cliente: sim.cliente, chave: "c2" });
  assert.equal(p2.previa.find((i) => i.externo.idExterno === "7").classe, "CONFIRMADA");
});

test("escalas e marcações: origem preservada, inválida fora do cálculo, sem vínculo vira pendência; horas e provisão atualizadas", async () => {
  const { n, cx, sim, um } = await cenario();
  await n.gerarProvisoes(A, { competencia: "2026-10" });
  const antes = (await n.consultarGestaoSalarial(A, { competencia: "2026-10" })).colaboradores.find((l) => l.colaboradorId === um.id);
  await n.sincronizarColaboradoresDoPonto(A, { conexaoId: cx.id, cliente: sim.cliente, chave: "c1" });
  // escalas ANTES do vínculo: ficam guardadas sem colaborador e são associadas na confirmação
  const e1 = await n.sincronizarEscalasDoPonto(A, { conexaoId: cx.id, cliente: sim.cliente, inicio: "2026-10-01", fim: "2026-10-14", chave: "e1" });
  assert.deepEqual([e1.registro.situacao, e1.registro.resumo.escalas.novas], ["CONCLUIDA", 2]);
  const conf = await n.confirmarCorrespondenciaDoPonto(A, { conexaoId: cx.id, idExterno: "7", colaboradorId: um.id, justificativa: "Conferido" });
  assert.equal(conf.escalasAssociadas, 2);
  const m1 = await n.sincronizarMarcacoesDoPonto(A, { conexaoId: cx.id, cliente: sim.cliente, inicio: "2026-10-01", fim: "2026-10-14", chave: "m1" });
  assert.deepEqual([m1.registro.situacao, m1.registro.resumo.marcacoes.novas], ["CONCLUIDA", 3], "só o vinculado é lido; as três dele gravadas (inclusive a inválida, guardada)");
  const out = m1.atualizacao.find((a) => a.competencia === "2026-10");
  assert.ok(out.consolidados >= 1, "horas reconsolidadas");
  assert.ok(out.provisoes.provisoes >= 1 && out.provisoes.atualizadas >= 1, "provisão EXISTENTE recalculada (versão nova)");
  const integ = (await n.consultarIntegracoesDoPonto(A)).conexoes[0];
  assert.deepEqual([integ.indicadores.marcacoesImportadas, integ.indicadores.marcacoesIgnoradasNaOrigem, integ.indicadores.escalasImportadas, integ.indicadores.colaboradoresVinculados], [3, 1, 2, 1]);
  assert.ok(integ.ultimaSincronizacaoCompleta.MARCACOES);
  // apuração: 05/10 trabalho 9h × previsto 8h (excedente 1h, não "hora extra devida"); 06/10 sem escala (não é falta); inválida fora
  const j = await n.consultarJornadaApurada(A, { colaboradorId: um.id, inicio: "2026-10-05", fim: "2026-10-06" });
  assert.deepEqual([j.dias[0].previstoSeg, j.dias[0].realizadoSeg, j.dias[0].excedenteSeg, j.dias[0].atrasoSeg, j.dias[1].sinais.includes("FALTA_A_CONFERIR"), j.totais.marcacoesIgnoradas, j.homologado], [28800, 32400, 3600, 0, false, 1, false]);
  // consolidado da competência usa a escala diária; a provisão existente foi recalculada (versão nova) e nada virou conta
  const depois = (await n.consultarGestaoSalarial(A, { competencia: "2026-10" })).colaboradores.find((l) => l.colaboradorId === um.id);
  assert.notDeepEqual(depois, antes);
  const contas = await n.listarObrigacoes?.(A).catch?.(() => null);
  assert.ok(!contas || !(contas.itens ?? contas).some?.((o) => String(o.fonte?.idExterno ?? "").startsWith("colaboradores:folha:")), "nenhuma conta a pagar gerada");
});

test("idempotência e alterações observadas: mesma chave não repete; conteúdo diferente vira versão; ausência não exclui", async () => {
  const { n, cx, sim, um } = await cenario();
  await n.sincronizarColaboradoresDoPonto(A, { conexaoId: cx.id, cliente: sim.cliente, chave: "c1" });
  await n.confirmarCorrespondenciaDoPonto(A, { conexaoId: cx.id, idExterno: "7", colaboradorId: um.id, justificativa: "Conferido" });
  const per = { conexaoId: cx.id, cliente: sim.cliente, inicio: "2026-10-01", fim: "2026-10-14" };
  await n.sincronizarMarcacoesDoPonto(A, { ...per, chave: "m1" });
  assert.equal((await n.sincronizarMarcacoesDoPonto(A, { ...per, chave: "m1" })).repetida, true, "mesma chave: devolve a execução anterior");
  const igual = await n.sincronizarMarcacoesDoPonto(A, { ...per, chave: "m2" });
  assert.deepEqual([igual.registro.resumo.marcacoes.novas, igual.registro.resumo.marcacoes.iguais], [0, 3]);
  // ajuste feito no AvanteOne (efetivo muda, original fica) e uma marcação some da consulta
  sim.dados.marcacoes[7][1] = { ...sim.dados.marcacoes[7][1], effective_at: "2026-10-05T18:00:00-03:00", is_adjusted: true };
  sim.dados.marcacoes[7].pop();
  const alt = await n.sincronizarMarcacoesDoPonto(A, { ...per, chave: "m3" });
  assert.deepEqual([alt.registro.resumo.marcacoes.alteradas, alt.registro.resumo.marcacoes.removidas], [1, 0], "ausência não é exclusão");
  const integ = (await n.consultarIntegracoesDoPonto(A)).conexoes[0];
  assert.deepEqual([integ.indicadores.marcacoesImportadas, integ.indicadores.marcacoesAlteradas], [3, 1]);
  const j = await n.consultarJornadaApurada(A, { colaboradorId: um.id, inicio: "2026-10-05", fim: "2026-10-05" });
  assert.equal(j.dias[0].realizadoSeg, 36000, "o cálculo usa o horário EFETIVO");
});

test("trava: uma sincronização por conexão; falha de um funcionário deixa a execução incompleta e o estado não avança", async () => {
  const { n, cx, sim, um, dois } = await cenario();
  await n.sincronizarColaboradoresDoPonto(A, { conexaoId: cx.id, cliente: sim.cliente, chave: "c1" });
  await n.confirmarCorrespondenciaDoPonto(A, { conexaoId: cx.id, idExterno: "7", colaboradorId: um.id, justificativa: "Conferido" });
  await n.confirmarCorrespondenciaDoPonto(A, { conexaoId: cx.id, idExterno: "8", colaboradorId: dois.id, justificativa: "Conferido" });
  let soltar; sim.dados.segurar = new Promise((r) => { soltar = r; });
  const primeira = n.sincronizarMarcacoesDoPonto(A, { conexaoId: cx.id, cliente: sim.cliente, inicio: "2026-10-01", fim: "2026-10-14", chave: "m1" });
  await new Promise((r) => setTimeout(r, EM_PG ? 300 : 30));
  await rejeita(n.sincronizarEscalasDoPonto(A, { conexaoId: cx.id, cliente: sim.cliente, inicio: "2026-10-01", fim: "2026-10-14", chave: "e1" }), CODIGO.OPERACAO_INVALIDA);
  soltar(); sim.dados.segurar = null;
  assert.equal((await primeira).registro.situacao, "CONCLUIDA");
  sim.dados.falharFuncionario = "8";
  const parcial = await n.sincronizarMarcacoesDoPonto(A, { conexaoId: cx.id, cliente: sim.cliente, inicio: "2026-10-01", fim: "2026-10-14", chave: "m2" });
  assert.equal(parcial.registro.situacao, "CONCLUIDA_COM_ERROS");
  assert.equal(parcial.registro.completo, false);
  const logs = await n.consultarLogsDoPonto(A, { conexaoId: cx.id });
  assert.ok(logs.some((l) => l.erros.some((e) => e.funcionario === "8")));
  const integ = (await n.consultarIntegracoesDoPonto(A)).conexoes[0];
  assert.equal(integ.ultimaSincronizacaoCompleta.MARCACOES.fim, "2026-10-14", "a última COMPLETA continua sendo a anterior");
  assert.equal(integ.emExecucao, null, "trava solta");
  await rejeita(n.sincronizarMarcacoesDoPonto(A, { conexaoId: cx.id, cliente: sim.cliente, inicio: "2026-10-01", fim: "2026-12-31", chave: "m3" }), CODIGO.ENTRADA_INVALIDA);
});

test("segregação no banco: o mesmo ambiente não pode ser ligado a duas unidades (PostgreSQL)", { skip: !EM_PG }, async () => {
  const { n } = await cenario();
  await assert.rejects(n.configurarConexaoDoPonto(A2, { ambiente: "loja-ficticia", baseUrl: BASE }));
});

test("agendador horário: desligado por padrão (falha fechada); ciclo idempotente na mesma hora; erro de uma conexão não para o resto", async () => {
  const { lerConfiguracaoDoAgendadorDoPonto, executarCicloDoPonto } = await import("../../src/modules/fv2-integracao/agendadorPonto.js");
  const { umaPorConexao } = await import("../../src/modules/fv2-integracao/pontoAvanteOne.js");
  assert.equal(lerConfiguracaoDoAgendadorDoPonto({}).habilitado, false);
  const base = { FV2_PONTO_AGENDADOR: "1", FV2_PONTO_HABILITADO: "1", FV2_COLABORADORES: "1", FV2_HABILITADO: "1", FV2_ESCRITA_HABILITADA: "1", FV2_AUTORIDADE_MODO: "local" };
  assert.equal(lerConfiguracaoDoAgendadorDoPonto({ ...base, FV2_PONTO_AGENDADOR_UNIDADES: "lixo" }).motivo, "UNIDADES_INVALIDAS");
  assert.equal(lerConfiguracaoDoAgendadorDoPonto({ ...base, FV2_ESCRITA_HABILITADA: "0", FV2_PONTO_AGENDADOR_UNIDADES: `${ORG_A}:${UNI_A}:${ORG_A}` }).motivo, "FINANCEIRO_SEM_ESCRITA");
  assert.equal(lerConfiguracaoDoAgendadorDoPonto({ ...base, FV2_PONTO_AGENDADOR_UNIDADES: `${ORG_A}:${UNI_A}:${ORG_A}` }).habilitado, true);

  const { n, cx, sim, um } = await cenario();
  await n.sincronizarColaboradoresDoPonto(A, { conexaoId: cx.id, cliente: sim.cliente, chave: "c1" });
  await n.confirmarCorrespondenciaDoPonto(A, { conexaoId: cx.id, idExterno: "7", colaboradorId: um.id, justificativa: "Conferido" });
  const ciclo = (agora) => executarCicloDoPonto({
    unidades: [{ organizacaoId: ORG_A, unidadeId: UNI_A, usuarioId: A.usuarioId }, { organizacaoId: ORG_A, unidadeId: UNI_A2, usuarioId: A.usuarioId }],
    criarNucleo: () => n, comAutomacao: (fn) => fn(), unidadeLiberada: async (u) => u.unidadeId === UNI_A, cliente: sim.cliente, umaPorConexao, agora: () => agora,
  });
  const r1 = await ciclo(new Date("2026-10-15T15:00:00Z"));
  assert.ok(r1.some((x) => x.unidadeId === UNI_A2 && x.ignorada === "ESCRITA_DA_UNIDADE_DESLIGADA"));
  const sincs = r1.filter((x) => x.conexaoId === cx.id);
  assert.ok(sincs.length >= 2 && sincs.every((x) => x.situacao === "CONCLUIDA" && !x.repetida), JSON.stringify(sincs));
  const r2 = await ciclo(new Date("2026-10-15T15:40:00Z"));
  assert.ok(r2.filter((x) => x.conexaoId === cx.id).every((x) => x.repetida), "mesma hora: nada repetido");
  sim.dados.falharFuncionario = "7";
  const r3 = await ciclo(new Date("2026-10-15T16:00:00Z"));
  assert.ok(r3.filter((x) => x.conexaoId === cx.id).every((x) => x.situacao === "CONCLUIDA_COM_ERROS" || x.situacao === "CONCLUIDA"));
});

test("0042 no banco: credencial nunca cabe nos extras; conexão e escala imutáveis no essencial; sem DELETE; RLS por ação (PostgreSQL)", { skip: !EM_PG }, async () => {
  const { n, cx, sim, repositorio } = await cenario();
  await n.sincronizarColaboradoresDoPonto(A, { conexaoId: cx.id, cliente: sim.cliente, chave: "c1" });
  await n.sincronizarEscalasDoPonto(A, { conexaoId: cx.id, cliente: sim.cliente, inicio: "2026-10-01", fim: "2026-10-14", chave: "e1" });
  const interno = await repositorio.interno();
  const { dono } = interno;
  const d = await dono();
  const erro = async (sql, params = []) => { try { await d.query(sql, params); return null; } catch (e) { return e.code; } };
  assert.equal(await erro("update financeiro_v2.fv2_conexao_ponto set versao = versao + 1, atualizado_em = now(), extras = extras || '{\"token\":\"x\"}' where id = $1", [cx.id]), "23514", "token nos extras: recusado pelo CHECK");
  assert.equal(await erro("update financeiro_v2.fv2_conexao_ponto set versao = versao + 1, atualizado_em = now(), extras = extras || '{\"senha\":\"x\"}' where id = $1", [cx.id]), "23514");
  assert.equal(await erro("update financeiro_v2.fv2_conexao_ponto set versao = versao + 1, atualizado_em = now(), base_url = 'https://outra.avanteone.com' where id = $1", [cx.id]), "FV010", "endereço não muda");
  assert.equal(await erro("update financeiro_v2.fv2_conexao_ponto set versao = versao + 1, atualizado_em = now(), base_url = 'https://evil.com' where id = $1", [cx.id]) !== null, true);
  assert.equal(await erro("update financeiro_v2.fv2_escala_ponto set versao = versao + 1, atualizado_em = now(), data = data + 1 where organizacao_id = $1", [ORG_A]), "FV010", "escala não muda de dia");
  assert.notEqual(await erro("delete from financeiro_v2.fv2_escala_ponto where organizacao_id = $1", [ORG_A]), null, "sem exclusão");
  assert.notEqual(await erro("delete from financeiro_v2.fv2_conexao_ponto where id = $1", [cx.id]), null, "sem exclusão");
  // como a APLICAÇÃO: só com colaboradores_gerir inclui conexão; sem colaboradores_ver não lê
  const { comoAplicacao } = await import("./helpers/postgres.js");
  let seq = 0; // cada conjunto de permissões com um usuário sintético próprio (a concessão-fixture é criada uma vez por usuário)
  const comoApp = (permissoes, sql, params = []) => { seq += 1; const usuarioId = `dddddddd-0000-4000-8000-${String(seq).padStart(12, "0")}`;
    return comoAplicacao(interno, { organizacaoId: ORG_A, unidadeId: UNI_A, usuarioId, permissoes }, async (cl) => (await cl.query(sql, params.map((x) => (x === "$USUARIO" ? usuarioId : x)))).rows).catch((e) => ({ code: e.code })); };
  // 08/12 (0043): as ações do módulo são HERDADAS das financeiras — "sem colaboradores" = sem as financeiras que as concedem
  const semVer = TODAS.filter((a) => ![ACAO.VER, ACAO.COLABORADORES_VER, ACAO.COLABORADORES_SENSIVEL, ACAO.COLABORADORES_GERIR, ACAO.COLABORADORES_CONFERIR].includes(a));
  const vistas = await comoApp(semVer, "select id from financeiro_v2.fv2_conexao_ponto", []);
  assert.deepEqual(vistas, [], "sem permissão de colaboradores não vê a conexão");
  const inclui = await comoApp(TODAS.filter((x) => x !== ACAO.COLABORADORES_GERIR && x !== ACAO.REGISTRAR), "insert into financeiro_v2.fv2_conexao_ponto (id, organizacao_id, unidade_id, versao, criado_em, criado_por, atualizado_em, atualizado_por, fornecedor, ambiente, base_url, situacao) values (gen_random_uuid(), $1, $2, 1, now(), $3, now(), $3, 'AVANTEONE', 'outra-loja', 'https://outra-loja.avanteone.com', 'ATIVA') returning id", [ORG_A, UNI_A, "$USUARIO"]);
  assert.equal(inclui.code, "42501", "sem colaboradores_gerir: RLS recusa a inclusão");
  const todas = await comoApp(TODAS, "select id from financeiro_v2.fv2_conexao_ponto", []);
  const escalas = await comoApp(TODAS.filter((x) => ![ACAO.COLABORADORES_CONFERIR, ACAO.REGISTRAR, ACAO.IMPORTAR].includes(x)), "update financeiro_v2.fv2_escala_ponto set versao = versao + 1, atualizado_em = now() where organizacao_id = $1 returning id", [ORG_A]);
  assert.ok(Array.isArray(escalas) ? escalas.length === 0 : escalas.code === "42501", "sem colaboradores_conferir: nenhuma escala alterada");
  assert.ok(Array.isArray(todas) && todas.length === 1, JSON.stringify(todas));
  const soVer = await comoApp([ACAO.VER], "select id from financeiro_v2.fv2_conexao_ponto", []);
  assert.ok(Array.isArray(soVer) && soVer.length === 1, "só com financeiro_v2.ver, a herança dá a leitura no banco");
  await d.end();
});
