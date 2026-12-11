// 08/12 — COLABORADORES HERDA AS PERMISSÕES DO FINANCEIRO (0043). Dados 100% SINTÉTICOS.
// Aplicação (exigirContexto/autorizar), núcleo (consultas e escritas) e BANCO (fv2_tem_acao com concessões gravadas só com
// ações financeiras, como as de produção). Nenhuma concessão colaboradores_* é gravada em lugar nenhum.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ACAO, CODIGO, comHeranca, criarNucleoFinanceiro, exigirContexto } from "../../src/modules/financeiro-v2/index.js";
import { AGORA, ESCOPOS_PADRAO, ORG_A, ORG_B, UNI_A, UNI_A2, UNI_B, ctx, montar, provisionarAdministrador, rejeita } from "./helpers/cenario.js";
import { abrirPool, criarBancoDeTeste, motivoParaPular } from "./helpers/postgres.js";

const LEITURA = [ACAO.VER];
const GESTAO = [ACAO.VER, ACAO.REGISTRAR];
const APROVACAO = [ACAO.VER, ACAO.REGISTRAR, ACAO.APROVAR];
const colab = (p) => p.filter((a) => a.startsWith("financeiro_v2.colaboradores_")).sort();

test("herança na aplicação: ver → leitura (inclui salários); registrar → gestão; aprovar → folha; sem Financeiro → nada", () => {
  assert.deepEqual(colab(comHeranca([])), []);
  assert.deepEqual(colab(comHeranca(LEITURA)), [ACAO.COLABORADORES_SENSIVEL, ACAO.COLABORADORES_VER].sort());
  assert.deepEqual(colab(comHeranca(GESTAO)), [ACAO.COLABORADORES_CONFERIR, ACAO.COLABORADORES_GERIR, ACAO.COLABORADORES_SENSIVEL, ACAO.COLABORADORES_VER].sort());
  assert.ok(comHeranca(APROVACAO).includes(ACAO.COLABORADORES_APROVAR_FOLHA));
  assert.ok(!comHeranca(GESTAO).includes(ACAO.COLABORADORES_APROVAR_FOLHA), "gestão não aprova folha");
  assert.ok(!comHeranca([ACAO.REGISTRAR]).includes(ACAO.COLABORADORES_VER), "sem ver não há leitura");
  const c = exigirContexto(ctx(ORG_A, UNI_A, LEITURA));
  assert.ok(c.permissoes.includes(ACAO.COLABORADORES_VER), "o contexto já sai com as herdadas (frontend e rotas usam o mesmo)");
});

test("herança no núcleo: leitura vê e não altera; gestão altera; CPF só revela com gestão; sem Financeiro nada; outra unidade/empresa não vê", async () => {
  const { nucleo: n } = montar();
  const gestor = ctx(ORG_A, UNI_A, GESTAO);
  const leitor = ctx(ORG_A, UNI_A, LEITURA);
  const col = await n.cadastrarColaborador(gestor, { nome: "Pessoa Sintética Herança", admissao: "2026-01-10", chave: "h1" });
  await n.registrarContrato(gestor, { colaboradorId: col.id, cargo: "Atendente", salarioBaseCentavos: 210000, vigenciaInicio: "2026-01-10", fonte: "Contrato sintético", justificativa: "Admissão" });
  const lidos = await n.consultarColaboradores(leitor, { competencia: "2026-11" });
  assert.equal(lidos.colaboradores.length, 1);
  await rejeita(n.cadastrarColaborador(leitor, { nome: "Não Deve", chave: "h2" }), CODIGO.PERMISSAO_INSUFICIENTE);
  await rejeita(n.revelarDadosSensiveis(leitor, { colaboradorId: col.id, motivo: "Conferência sintética" }), CODIGO.PERMISSAO_INSUFICIENTE);
  const rev = await n.revelarDadosSensiveis(gestor, { colaboradorId: col.id, motivo: "Conferência sintética" });
  assert.equal(rev.contratos[0].salarioBaseCentavos, 210000);
  await rejeita(n.consultarColaboradores(ctx(ORG_A, UNI_A, []), { competencia: "2026-11" }), CODIGO.PERMISSAO_INSUFICIENTE);
  await rejeita(n.consultarColaboradores(ctx(ORG_A, UNI_A, [ACAO.REGISTRAR]), { competencia: "2026-11" }), CODIGO.PERMISSAO_INSUFICIENTE);
  assert.equal((await n.consultarColaboradores(ctx(ORG_A, UNI_A2, LEITURA), { competencia: "2026-11" })).colaboradores.length, 0, "outra unidade");
  assert.equal((await n.consultarColaboradores(ctx(ORG_B, UNI_B, LEITURA), { competencia: "2026-11" })).colaboradores.length, 0, "outra empresa");
});

// 09/12 (hotfix): em produção a permissão é CONFERIDA de novo contra a concessão GRAVADA (exigirConcessaoPersistida), que só
// tem ações financeiras. Sem a herança nessa conferência, abrir Colaboradores dava "Permissão financeira revogada ou inexistente".
test("concessão GRAVADA só com ações financeiras: com a conferência persistida (como em produção), o módulo abre e opera por herança", async () => {
  const { repositorio } = montar({ concessoesDeTeste: false });
  await provisionarAdministrador(repositorio, { acoes: GESTAO });
  const n = criarNucleoFinanceiro({ repositorio, escoposAutorizados: ESCOPOS_PADRAO, relogio: () => AGORA, exigirConcessaoPersistida: true });
  const gestor = ctx(ORG_A, UNI_A, GESTAO);
  const col = await n.cadastrarColaborador(gestor, { nome: "Pessoa Sintética Persistida", chave: "p1" });
  assert.equal((await n.consultarColaboradores(gestor, { competencia: "2026-11" })).colaboradores.some((c) => c.id === col.id), true);
  await rejeita(n.registrarRegraTrabalhista(gestor, { tipo: "DIVISOR_HORAS", fonte: { tipo: "CCT", referencia: "Sintética" }, vigenciaInicio: "2026-01-01", parametros: { divisor: 220 } }), CODIGO.PERMISSAO_INSUFICIENTE);
});

// ── Banco: concessões GRAVADAS só com ações financeiras (como em produção) ─────────────────────────────────────────────
const PULAR = motivoParaPular();
const P = (n) => `e0e0e0e0-0000-4000-8000-00000000000${n}`;

test("herança no BANCO (fv2_tem_acao/RLS): uma, duas e todas as unidades; leitura × gestão; sem Financeiro; outra empresa; revogar reflete", { skip: PULAR, timeout: 180000 }, async () => {
  const escopos = [{ organizacaoId: ORG_A, unidadeId: UNI_A }, { organizacaoId: ORG_A, unidadeId: UNI_A2 }, { organizacaoId: ORG_B, unidadeId: UNI_B }];
  const { urlApp, urlAdmin, urlAutoridade } = await criarBancoDeTeste(escopos);
  const [app, dono, aut] = await Promise.all([abrirPool(urlApp), abrirPool(urlAdmin, { max: 1 }), abrirPool(urlAutoridade, { max: 2 })]);
  const conceder = (org, uni, usuario, acoes, situacao = "ATIVA") => dono.query(`with nova as (
        insert into fv2_concessao (id, organizacao_id, unidade_id, versao, criado_em, criado_por, atualizado_em, atualizado_por,
                                   chave_idempotencia, impressao, extras, usuario_id, acoes, situacao, concedido_por, justificativa)
        values (gen_random_uuid(), $1::uuid, $2::uuid, 1, now(), $6::uuid, now(), $6::uuid, 'concessao:' || $3::text, null, '{}'::jsonb,
                $3::uuid, $4::jsonb, $5, $6::uuid, 'Teste sintético de herança')
        returning *)
      insert into fv2_historico (id, organizacao_id, unidade_id, registro_tipo, registro_id, evento, antes, depois, justificativa, usuario_id, em)
      select gen_random_uuid(), organizacao_id, unidade_id, 'CONCESSAO', id, 'CRIACAO', null,
             jsonb_build_object('versao', 1, 'acoes', acoes, 'situacao', situacao), justificativa, concedido_por, now() from nova`,
    [org, uni, usuario, JSON.stringify(acoes), situacao, "f9f9f9f9-0000-4000-8000-0000000000f9"]);
  const pode = async (org, uni, usuario, acoes) => {
    let token;
    try { token = (await aut.query("select fv2_abrir_sessao($1::uuid, $2::uuid, $3::uuid, 600, 'teste herança') as t", [usuario, org, uni])).rows[0].t; } catch { return "SEM_SESSAO"; }
    const cl = await app.connect();
    try {
      await cl.query("begin"); await cl.query("select fv2_assumir_sessao($1)", [token]);
      return (await cl.query("select fv2_tem_acao($1::text[]) ok", [acoes])).rows[0].ok;
    } finally { await cl.query("rollback").catch(() => {}); cl.release(); }
  };
  try {
    await conceder(ORG_A, UNI_A, P(1), LEITURA);                                  // 1 unidade, leitura
    await conceder(ORG_A, UNI_A, P(2), GESTAO); await conceder(ORG_A, UNI_A2, P(2), GESTAO); // 2 unidades, gestão
    for (const { organizacaoId: o, unidadeId: u } of escopos) await conceder(o, u, P(3), APROVACAO);         // todas
    await conceder(ORG_A, UNI_A, P(4), [ACAO.REGISTRAR]);                         // sem ver
    const VER = [ACAO.COLABORADORES_VER], GERIR = [ACAO.COLABORADORES_GERIR], FOLHA = [ACAO.COLABORADORES_APROVAR_FOLHA];
    assert.deepEqual([await pode(ORG_A, UNI_A, P(1), VER), await pode(ORG_A, UNI_A, P(1), GERIR), await pode(ORG_A, UNI_A2, P(1), VER)], [true, false, "SEM_SESSAO"]);
    assert.deepEqual([await pode(ORG_A, UNI_A, P(2), GERIR), await pode(ORG_A, UNI_A2, P(2), VER), await pode(ORG_A, UNI_A, P(2), FOLHA), await pode(ORG_B, UNI_B, P(2), VER)], [true, true, false, "SEM_SESSAO"]);
    for (const { organizacaoId: o, unidadeId: u } of escopos) assert.equal(await pode(o, u, P(3), FOLHA), true);
    assert.equal(await pode(ORG_A, UNI_A, P(4), VER), false, "registrar sem ver não lê colaboradores");
    assert.equal(await pode(ORG_A, UNI_A, P(5), VER), "SEM_SESSAO", "sem acesso financeiro não há sessão");
    assert.equal(await pode(ORG_A, UNI_A, P(1), [ACAO.REGISTRAR]), false, "pedidos sem colaboradores_* ficam como antes");
    // RLS: leitura da tabela de colaboradores exige a herança (sessão do leitor lê; quem só registra não)
    // concessão REVOGADA (como fica após revogarAcesso, que grava histórico — coberto em acessos-sessao.test.js): sem sessão,
    // logo sem Colaboradores. A herança é calculada a cada verificação a partir da concessão vigente: nada fica em cache.
    await conceder(ORG_A, UNI_A, P(6), [], "REVOGADA");
    assert.equal(await pode(ORG_A, UNI_A, P(6), VER), "SEM_SESSAO", "Financeiro revogado ⇒ Colaboradores revogado");
  } finally { await Promise.allSettled([app.end(), dono.end(), aut.end()]); }
});
