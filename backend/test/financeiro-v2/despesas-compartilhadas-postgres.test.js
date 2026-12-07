// 06/12 — DESPESAS COMPARTILHADAS (0039) num PostgreSQL REAL e isolado: autorização vinculada com a finalidade DESPESA_COMPARTILHADA
// (mesma pessoa, 2º fator recente, sessão ≤ 120 s presa à chave e restrita às ações da despesa compartilhada) e as barreiras do
// BANCO (fato imutável, vínculos só acrescentados, uma movimentação explica uma cobrança, sem exclusão). Dados SINTÉTICOS.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { ACAO, criarNucleoFinanceiro, criarRepositorioPostgres, criarVerificadorDeMfa, verificadorHs256 } from "../../src/modules/financeiro-v2/index.js";
import { criarAutoridadeCoLocalizada } from "../../src/modules/fv2-integracao/autoridadeCoLocalizada.js";
import { criarEmissorDeSessoes } from "../../src/modules/fv2-integracao/emissorDeSessoes.js";
import { comIdentidadeDaRequisicao } from "../../src/modules/fv2-integracao/clienteGateway.js";
import { AGORA, ORG_A, ORG_B, TODAS, UNI_A, UNI_B } from "./helpers/cenario.js";
import { abrirPool, criarBancoDeTeste, motivoParaPular } from "./helpers/postgres.js";

const PULAR = motivoParaPular();
const SEGREDO = "segredo-sintetico-de-teste-com-mais-de-32-caracteres";
const CONTA = "c0c0c0c0-0000-4000-8000-0000000000c1";
const PESSOA = "d0d0d0d0-0000-4000-8000-0000000000d1";
const CONTA_Q = "c0c0c0c0-0000-4000-8000-0000000000c2";
const PESSOA_Q = "d0d0d0d0-0000-4000-8000-0000000000d2";
const AUTOR = "f1f1f1f1-0000-4000-8000-0000000000f1";
const ESCOPOS = [{ organizacaoId: ORG_A, unidadeId: UNI_A }, { organizacaoId: ORG_B, unidadeId: UNI_B }];

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
function jwt({ sub = CONTA, aal = "aal2", fatorHaS = 60 } = {}) {
  const agora = Math.floor(Date.now() / 1000);
  const corpo = { sub, aal, iat: agora - 5, exp: agora + 3600, amr: aal === "aal2" ? [{ method: "totp", timestamp: agora - fatorHaS }] : [{ method: "password", timestamp: agora - 5 }] };
  const base = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(corpo)}`;
  return `${base}.${createHmac("sha256", SEGREDO).update(base).digest("base64url")}`;
}
const sessaoDaPlataforma = (organizacaoId, unidadeId, { conta = CONTA, pessoa = PESSOA } = {}) => ({
  user: { id: conta, ativo: true, senhaProvisoria: false },
  tenant: { organizacaoId, unidadeId },
  acesso: { sessionId: `s-${unidadeId.slice(-4)}`, expiraEm: new Date(Date.now() + 3600_000).toISOString(), perfilId: pessoa, papel: "FINANCEIRO", impersonando: false },
});
const ctx = (organizacaoId, unidadeId, pessoa = PESSOA) => ({ organizacaoId, unidadeId, usuarioId: pessoa, permissoes: TODAS });

let amb;
async function iniciar() {
  const { urlApp, urlAdmin, urlAutoridade } = await criarBancoDeTeste(ESCOPOS);
  const pool = await abrirPool(urlApp);
  const poolAutoridade = await abrirPool(urlAutoridade, { max: 4 });
  const dono = await abrirPool(urlAdmin, { max: 2 });
  const verificar = verificadorHs256(SEGREDO);
  const deps = { poolAutoridade, obterUsuario: async (t) => { const p = verificar(t); return p ? { id: p.sub } : null; }, mfa: criarVerificadorDeMfa({ verificarAssinatura: verificar }) };
  const repositorio = criarRepositorioPostgres({ pool, sessoes: criarAutoridadeCoLocalizada(deps) });
  const nucleo = criarNucleoFinanceiro({ repositorio, escoposAutorizados: ESCOPOS, relogio: () => AGORA, exigirConcessaoPersistida: true, despesasCompartilhadas: true });
  const conceder = (organizacaoId, unidadeId, usuarioId, acoes) => dono.query(`with nova as (
      insert into fv2_concessao (id, organizacao_id, unidade_id, versao, criado_em, criado_por, atualizado_em, atualizado_por,
                                 chave_idempotencia, impressao, extras, usuario_id, acoes, situacao, concedido_por, justificativa)
      values (gen_random_uuid(), $1::uuid, $2::uuid, 1, now(), $4::uuid, now(), $4::uuid, 'concessao:' || $3, null, '{}'::jsonb,
              $3::uuid, $5::jsonb, 'ATIVA', $4::uuid, 'Fixture sintética da autorização vinculada.') returning *)
    insert into fv2_historico (id, organizacao_id, unidade_id, registro_tipo, registro_id, evento, antes, depois, justificativa, usuario_id, em)
    select gen_random_uuid(), organizacao_id, unidade_id, 'CONCESSAO', id, 'CRIACAO', null, jsonb_build_object('versao', 1, 'acoes', acoes, 'situacao', situacao), justificativa, concedido_por, now() from nova`,
  [organizacaoId, unidadeId, usuarioId, AUTOR, JSON.stringify([...new Set(acoes)].sort())]);
  await conceder(ORG_A, UNI_A, PESSOA, TODAS);
  await conceder(ORG_B, UNI_B, PESSOA, TODAS);
  // Q: tudo em A; em B, aprova e aplica, mas SEM registrar_intercompany
  await conceder(ORG_A, UNI_A, PESSOA_Q, TODAS);
  await conceder(ORG_B, UNI_B, PESSOA_Q, TODAS.filter((a) => a !== ACAO.CONFIGURAR_DESPESA_COMPARTILHADA));
  // preparação: plano de contas em cada empresa (com a sessão da própria unidade, como a pessoa faria)
  for (const e of ESCOPOS) await comIdentidadeDaRequisicao({ tokenDeAcesso: jwt(), sessao: sessaoDaPlataforma(e.organizacaoId, e.unidadeId), contaPessoal: true, finalidade: "OPERACAO" },
    () => nucleo.implantarPlanoDeContas(ctx(e.organizacaoId, e.unidadeId), { modelo: "ACAITERIA" }));
  return { pool, poolAutoridade, dono, nucleo, emissor: criarEmissorDeSessoes(deps) };
}

/** Roda `fn` como a rota faria: identidade da requisição (sessão da unidade ativa) e, se houver, o vínculo da operação. */
const como = (sessao, fn, { token = jwt(), vinculo = null } = {}) =>
  comIdentidadeDaRequisicao({ tokenDeAcesso: token, sessao, contaPessoal: true, finalidade: "OPERACAO", ...(vinculo ? { vinculo } : {}) }, fn);

const PA = { organizacaoId: ORG_A, unidadeId: UNI_A, nome: "Loja Sintética A" };
const PB = { organizacaoId: ORG_B, unidadeId: UNI_B, nome: "Loja Sintética B" };
const regra = (chave, x = {}) => ({ participantes: [{ ...PA, percentualBp: 7500 }, { ...PB, percentualBp: 2500 }], categoria: "INSUMOS", fornecedorNome: "Imobiliária Sintética",
  tipoDivisao: "PERCENTUAL_FIXO", pagadora: PA, formaPagamento: "BOLETO", formaAcerto: "CADA_UM_PAGA", vigenciaInicio: "2026-01-01", evidencias: [{ descricao: "Contrato sintético" }], chave, ...x });
const vinc = (chave, finalidade = "DESPESA_COMPARTILHADA") => ({ organizacaoId: ORG_B, unidadeId: UNI_B, chave, finalidade });
const configurar = (chave, { vinculo, pessoa = PESSOA } = {}) => como(sessaoDaPlataforma(ORG_A, UNI_A, { pessoa }), () => amb.nucleo.configurarDespesaCompartilhada([ctx(ORG_A, UNI_A, pessoa), ctx(ORG_B, UNI_B, pessoa)], regra(chave)), { vinculo });
const relacoes = async (chave) => (await amb.dono.query("select organizacao_id::text o from fv2_relacao_compartilhada where chave_idempotencia like $1 order by organizacao_id", [`despesa-compartilhada:${chave}:%`])).rows.map((r) => r.o);

before(async () => { if (!PULAR) amb = await iniciar(); });

test("DCV-1 sem vínculo a sessão da A não alcança a B; com vínculo DESPESA_COMPARTILHADA grava as duas; sessão restrita e auditada", { skip: PULAR, timeout: 120000 }, async () => {
  await assert.rejects(configurar("DCV:0"));
  assert.deepEqual(await relacoes("DCV:0"), []);
  const r = await configurar("DCV:1", { vinculo: vinc("DCV:1") });
  assert.equal(r.regras.length, 2);
  assert.deepEqual(await relacoes("DCV:1"), [ORG_A, ORG_B].sort());
  const { rows: [a] } = await amb.dono.query("select * from fv2_autorizacao_vinculada where chave = 'DCV:1'");
  assert.deepEqual([a.finalidade, a.nivel_autenticacao, a.organizacao_id, a.principal_organizacao_id], ["DESPESA_COMPARTILHADA", "aal2", ORG_B, ORG_A]);
  const { rows: [s] } = await amb.dono.query("select acoes_autorizadas from fv2_sessao_banco where id = $1", [a.sessao_id]);
  assert.deepEqual(s.acoes_autorizadas, ["financeiro_v2.configurar_despesa_compartilhada", "financeiro_v2.registrar_despesa_compartilhada", "financeiro_v2.ver"]);
  assert.equal((await configurar("DCV:1", { vinculo: vinc("DCV:1") })).repetido, true);
});

test("DCV-2 vínculo de OUTRA finalidade (INTERCOMPANY) não grava despesa compartilhada; sem a ação na B o BANCO recusa a autorização", { skip: PULAR, timeout: 120000 }, async () => {
  await assert.rejects(configurar("DCV:2", { vinculo: vinc("DCV:2", "INTERCOMPANY") }));
  assert.deepEqual(await relacoes("DCV:2"), []);
  await assert.rejects(configurar("DCV:3", { vinculo: vinc("DCV:3"), pessoa: PESSOA_Q }));
  assert.deepEqual(await relacoes("DCV:3"), []);
});

test("DCV-3 a sessão DESPESA_COMPARTILHADA é estreita e presa à chave: não registra conta, intercompany nem relação de outra chave", { skip: PULAR, timeout: 120000 }, async () => {
  const r = await amb.emissor.emitirSessaoVinculada({ sessao: sessaoDaPlataforma(ORG_A, UNI_A), contaPessoal: true, token: jwt(),
    escopo: { organizacaoId: ORG_B, unidadeId: UNI_B, usuarioId: PESSOA }, vinculo: vinc("DCV:4") });
  assert.equal(r.ok, true);
  const cl = await amb.pool.connect();
  try {
    await cl.query("begin");
    await cl.query("select fv2_assumir_sessao($1)", [r.token]);
    const { rows: [v] } = await cl.query("select fv2_tem_acao(array['financeiro_v2.registrar']) amplo, fv2_tem_acao(array['financeiro_v2.registrar_intercompany']) ic, fv2_tem_acao(array['financeiro_v2.configurar_despesa_compartilhada']) dc, fv2__chave_vinculada() chave");
    assert.deepEqual([v.amplo, v.ic, v.dc, v.chave], [false, false, true, "DCV:4"]);
    await cl.query("savepoint s");
    await assert.rejects(cl.query(`insert into fv2_relacao_compartilhada (id, organizacao_id, unidade_id, versao, criado_em, criado_por, atualizado_em, atualizado_por, chave_idempotencia,
      relacao_id, versao_regra, participantes, categoria, fornecedor_nome, fornecedor_chave, tipo_divisao, forma_pagamento, forma_acerto, vigencia_inicio, situacao)
      values (gen_random_uuid(), $1, $2, 1, now(), $3, now(), $3, 'despesa-compartilhada:OUTRA:v1', gen_random_uuid(), 1, $4::jsonb, 'X', 'Y', 'y', 'VARIAVEL_POR_COBRANCA', 'PIX', 'CADA_UM_PAGA', '2026-01-01', 'ATIVA')`,
      [ORG_B, UNI_B, PESSOA, JSON.stringify([PA, PB])]), /não cobre/);
  } finally { await cl.query("rollback").catch(() => {}); cl.release(); }
});

test("DCV-4 barreiras do BANCO: regra e cobrança não se reescrevem nem se apagam; percentuais somam 100%", { skip: PULAR, timeout: 120000 }, async () => {
  await configurar("DCV:5", { vinculo: vinc("DCV:5") });
  await assert.rejects(amb.dono.query("update fv2_relacao_compartilhada set categoria = 'OUTRA', versao = versao + 1 where chave_idempotencia = 'despesa-compartilhada:DCV:5:v1'"), /não se reescreve/);
  await assert.rejects(amb.dono.query("delete from fv2_relacao_compartilhada where chave_idempotencia = 'despesa-compartilhada:DCV:5:v1'"));
  await assert.rejects(amb.dono.query(`insert into fv2_relacao_compartilhada (id, organizacao_id, unidade_id, versao, criado_em, criado_por, atualizado_em, atualizado_por, chave_idempotencia,
      relacao_id, versao_regra, participantes, categoria, fornecedor_nome, fornecedor_chave, tipo_divisao, forma_pagamento, forma_acerto, vigencia_inicio, situacao, evidencias)
      values (gen_random_uuid(), $1, $2, 1, now(), $3, now(), $3, 'x:100', gen_random_uuid(), 1, $4::jsonb, 'X', 'Y', 'y', 'PERCENTUAL_FIXO', 'PIX', 'CADA_UM_PAGA', '2026-01-01', 'ATIVA', '[{"descricao":"c"}]')`,
    [ORG_A, UNI_A, PESSOA, JSON.stringify([{ ...PA, percentualBp: 7000 }, { ...PB, percentualBp: 2500 }])]), /100,00%/);
});
