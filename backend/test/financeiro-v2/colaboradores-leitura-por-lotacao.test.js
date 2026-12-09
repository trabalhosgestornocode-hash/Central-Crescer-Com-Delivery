// 09/12/2026 (0044) — LEITURA ENTRE ORGANIZAÇÕES POR LOTAÇÃO: quem tem o Financeiro (ver) nas duas unidades vê, na unidade onde
// trabalham, os colaboradores cadastrados em outra empresa. Sem concessão nova e sem 2º fator por consulta.
// Prova de isolamento NO BANCO (PostgreSQL isolado): índice só da unidade de destino; sessão SÓ de leitura, ≤ 60 s, auditada;
// recusa sem `ver` nas duas unidades, sem gente lotada, para a própria unidade; a aplicação não executa a função. Dados FICTÍCIOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { criarNucleoFinanceiro } from "../../src/modules/financeiro-v2/index.js";
import { AGORA, ESCOPOS_PADRAO, ORG_A, ORG_B, TODAS, UNI_A, UNI_B, USUARIO, ctx, montar, provisionarAdministrador } from "./helpers/cenario.js";
import { EM_POSTGRES, comoAplicacao, motivoParaPular, repositorioPostgresDeTeste } from "./helpers/postgres.js";

const A = { organizacaoId: ORG_A, unidadeId: UNI_A };
const B = { organizacaoId: ORG_B, unidadeId: UNI_B };
const ESTRANHO = "99999999-0000-4000-8000-000000000099";
const recusa = async (promessa, codigo) => assert.rejects(promessa, (e) => { if (codigo !== undefined) assert.equal(e.code ?? e.codigo, codigo, `${e.code ?? e.codigo}: ${e.message}`); return true; });

test("nucleo (memória e PG): o índice de origens traz só quem tem lotação NESTA unidade, em outra unidade", async () => {
  const m = montar();
  const n = m.nucleo;
  const origemA = ctx(ORG_A, UNI_A);
  const p = await n.cadastrarColaborador(origemA, { nome: "Pessoa de Outra Empresa Fictícia", chave: "x" });
  await n.registrarLotacao(origemA, { colaboradorId: p.id, unidadeLotacaoId: UNI_B, unidadeLotacaoNome: "Loja B", vigenciaInicio: "2026-11-01", justificativa: "Lotação fictícia" });
  const q = await n.cadastrarColaborador(origemA, { nome: "Pessoa Local Fictícia", chave: "y" });
  await n.registrarLotacao(origemA, { colaboradorId: q.id, unidadeLotacaoId: UNI_A, unidadeLotacaoNome: "Loja A", vigenciaInicio: "2026-11-01", justificativa: "Lotação fictícia" });
  assert.deepEqual((await n.consultarOrigensDeLotacao(ctx(ORG_B, UNI_B))).origens, [{ organizacaoId: ORG_A, unidadeId: UNI_A }], "B enxerga A como origem");
  assert.deepEqual((await n.consultarOrigensDeLotacao(origemA)).origens, [], "A não tem origens (a lotação local não conta)");
});

test("nucleo: perfil, ponto e jornada na origem só abrem para quem TEM lotação na unidade que consulta", async () => {
  const m = montar();
  const n = m.nucleo;
  const origemA = ctx(ORG_A, UNI_A);
  const aqui = await n.cadastrarColaborador(origemA, { nome: "Lotada em B Fictícia", chave: "a" });
  const fora = await n.cadastrarColaborador(origemA, { nome: "Só de A Fictícia", chave: "f" });
  await n.registrarLotacao(origemA, { colaboradorId: aqui.id, unidadeLotacaoId: UNI_B, vigenciaInicio: "2026-11-01", justificativa: "Lotação fictícia" });
  await n.registrarLotacao(origemA, { colaboradorId: fora.id, unidadeLotacaoId: UNI_A, vigenciaInicio: "2026-11-01", justificativa: "Lotação fictícia" });
  const ok = await n.consultarPonto(origemA, { competencia: "2026-11", colaboradorId: aqui.id, exigirLotacaoEm: UNI_B });
  assert.equal(ok.colaborador.id, aqui.id);
  await assert.rejects(n.consultarPonto(origemA, { competencia: "2026-11", colaboradorId: fora.id, exigirLotacaoEm: UNI_B }), (e) => e.codigo === "FV2_NAO_ENCONTRADO");
  await assert.rejects(n.consultarJornadaApurada(origemA, { colaboradorId: fora.id, inicio: "2026-11-01", fim: "2026-11-30", exigirLotacaoEm: UNI_B }), (e) => e.codigo === "FV2_NAO_ENCONTRADO");
  await assert.rejects(n.consultarPerfilColaborador(origemA, { colaboradorId: fora.id, competencia: "2026-11", exigirLotacaoEm: UNI_B }), (e) => e.codigo === "FV2_NAO_ENCONTRADO");
  // sem lotação ativa no período (lotação encerrada antes): também recusa
  const antiga = await n.cadastrarColaborador(origemA, { nome: "Lotação Antiga Fictícia", chave: "ant" });
  await n.registrarLotacao(origemA, { colaboradorId: antiga.id, unidadeLotacaoId: UNI_B, vigenciaInicio: "2026-01-01", vigenciaFim: "2026-03-31", justificativa: "Lotação fictícia" });
  await assert.rejects(n.consultarPonto(origemA, { competencia: "2026-11", colaboradorId: antiga.id, exigirLotacaoEm: UNI_B }), (e) => e.codigo === "FV2_NAO_ENCONTRADO");
});

async function cenarioPg() {
  const repositorio = repositorioPostgresDeTeste(ESCOPOS_PADRAO, { concessoesDeTeste: false });
  await provisionarAdministrador(repositorio, { ...A });
  await provisionarAdministrador(repositorio, { ...B });
  const m = montar({ repositorio, concessoesDeTeste: false });
  const n = criarNucleoFinanceiro({ repositorio, escoposAutorizados: ESCOPOS_PADRAO, relogio: () => AGORA, exigirConcessaoPersistida: true, cofre: m.cofre });
  const interno = await repositorio.interno();
  const autoridade = await interno.sessoes.autoridade();
  const dono = await interno.dono();
  const comToken = (t, fn) => comoAplicacao(interno, null, fn, { token: t });
  const token = (usuarioId, escopo) => interno.sessoes.emitir({ ...escopo, usuarioId });
  return { n, interno, autoridade, dono, comToken, token };
}

test("0044 no banco: índice só da unidade de destino; sessão de LEITURA curta, só leitura e auditada; recusas fechadas", { skip: !EM_POSTGRES || motivoParaPular() }, async () => {
  const { n, interno, autoridade, dono, comToken, token } = await cenarioPg();
  const origem = { ...ctx(ORG_A, UNI_A, TODAS), usuarioId: USUARIO };
  const p = await n.cadastrarColaborador(origem, { nome: "Pessoa Lotada em B Fictícia", chave: "p" });
  await n.registrarLotacao(origem, { colaboradorId: p.id, unidadeLotacaoId: UNI_B, unidadeLotacaoNome: "Loja B", vigenciaInicio: "2026-11-01", justificativa: "Lotação fictícia" });

  // 1) o gatilho gravou o índice (só ids)
  const idx = (await dono.query("select origem_organizacao_id, origem_unidade_id, unidade_lotacao_id from fv2_lotacao_externa")).rows;
  assert.deepEqual(idx.map((r) => [r.origem_organizacao_id, r.origem_unidade_id, r.unidade_lotacao_id]), [[ORG_A, UNI_A, UNI_B]]);
  // 2) a aplicação só enxerga a linha na unidade DESTINO (B); na origem (A) não vê nada
  const tB = await token(USUARIO, B); const tA = await token(USUARIO, A);
  assert.equal((await comToken(tB, (cl) => cl.query("select count(*)::int as n from fv2_lotacao_externa"))).rows[0].n, 1);
  assert.equal((await comToken(tA, (cl) => cl.query("select count(*)::int as n from fv2_lotacao_externa"))).rows[0].n, 0, "a origem não vê o índice");
  // 3) a aplicação não grava o índice nem executa a função de sessão
  await recusa(comToken(tB, (cl) => cl.query("insert into fv2_lotacao_externa (origem_organizacao_id, origem_unidade_id, unidade_lotacao_id) values ($1, $2, $3)", [ORG_A, UNI_A, UNI_B])), "42501");
  await recusa(comToken(tB, (cl) => cl.query("select fv2_abrir_sessao_leitura_lotacao($1, $2, $3, $4, $5, 30, 'k')", [USUARIO, ORG_B, UNI_B, ORG_A, UNI_A])), "42501");

  // 4) a autoridade abre a sessão de leitura em A para quem consulta de B (USUARIO tem `ver` nas duas)
  const aberta = (await autoridade.query("select fv2_abrir_sessao_leitura_lotacao($1, $2, $3, $4, $5, 30, $6) as t", [USUARIO, ORG_B, UNI_B, ORG_A, UNI_A, `chave-${randomUUID()}`])).rows[0].t;
  // lê o cadastro de A (colaboradores) com essa sessão — e SÓ lê
  assert.equal((await comToken(aberta, (cl) => cl.query("select count(*)::int as n from fv2_colaborador"))).rows[0].n, 1);
  await recusa(comToken(aberta, (cl) => cl.query("insert into fv2_colaborador (id, organizacao_id, unidade_id, versao, criado_em, criado_por, atualizado_em, atualizado_por, nome, situacao) values (gen_random_uuid(), $1, $2, 1, now(), $3, now(), $3, 'x', 'ATIVO')", [ORG_A, UNI_A, USUARIO])), "42501");
  // 5) auditoria imutável
  const aud = (await dono.query("select * from fv2_leitura_lotacao_auditoria")).rows;
  assert.equal(aud.length, 1);
  assert.deepEqual([aud[0].usuario_id, aud[0].origem_unidade_id, aud[0].consulta_unidade_id], [USUARIO, UNI_A, UNI_B]);
  await recusa(dono.query("update fv2_leitura_lotacao_auditoria set chave = 'x'"), "FV002");
  await recusa(dono.query("delete from fv2_leitura_lotacao_auditoria"));

  // 6) recusas fechadas
  const abrir = (u, c, o, seg = 30, chave = "k") => autoridade.query("select fv2_abrir_sessao_leitura_lotacao($1, $2, $3, $4, $5, $6, $7)", [u, c.organizacaoId, c.unidadeId, o.organizacaoId, o.unidadeId, seg, chave]);
  await recusa(abrir(ESTRANHO, B, A), "FV020"); // sem `ver` em nenhuma
  await recusa(abrir(USUARIO, B, A, 120), "22023"); // validade acima de 60 s
  await recusa(abrir(USUARIO, B, A, 30, ""), "22023"); // sem chave
  await recusa(abrir(USUARIO, A, A), "22023"); // a própria unidade
  await recusa(abrir(USUARIO, A, B), "FV020"); // B não tem ninguém lotado em A (sentido inverso)
  // sem `ver` na unidade que consulta: revoga o acesso de uma OUTRA pessoa de B (pelo caminho oficial) e tenta abrir para ela
  const OUTRA_PESSOA = "77777777-0000-4000-8000-000000000077";
  const admB = { ...ctx(ORG_B, UNI_B, TODAS), usuarioId: USUARIO };
  await n.concederAcesso(admB, { usuarioId: OUTRA_PESSOA, acoes: ["financeiro_v2.ver"], justificativa: "Leitura sintética em B." });
  await n.concederAcesso(origem, { usuarioId: OUTRA_PESSOA, acoes: ["financeiro_v2.ver"], justificativa: "Leitura sintética em A." });
  assert.ok((await abrir(OUTRA_PESSOA, B, A)).rows[0], "com `ver` nas duas, abre");
  await n.revogarAcesso(admB, { usuarioId: OUTRA_PESSOA, justificativa: "Saiu de B (sintético)." });
  await recusa(abrir(OUTRA_PESSOA, B, A), "FV020");
  // e sem `ver` na ORIGEM
  await n.revogarAcesso(origem, { usuarioId: OUTRA_PESSOA, justificativa: "Saiu de A (sintético)." });
  await n.concederAcesso(admB, { usuarioId: OUTRA_PESSOA, acoes: ["financeiro_v2.ver"], justificativa: "Volta em B (sintético)." });
  await recusa(abrir(OUTRA_PESSOA, B, A), "FV020");
});
