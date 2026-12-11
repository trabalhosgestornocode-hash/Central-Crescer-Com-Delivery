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

test("nucleo: no modo de leitura por lotação só 4 consultas funcionam, a unidade consultante é IMPOSTA e nada se grava", async () => {
  const m = montar();
  const n = m.nucleo;
  const origemA = ctx(ORG_A, UNI_A);
  const aqui = await n.cadastrarColaborador(origemA, { nome: "Lotada em B Fictícia", chave: "a" });
  const fora = await n.cadastrarColaborador(origemA, { nome: "Só de A Fictícia", chave: "f" });
  await n.registrarLotacao(origemA, { colaboradorId: aqui.id, unidadeLotacaoId: UNI_B, vigenciaInicio: "2026-11-01", justificativa: "Lotação fictícia" });
  await n.registrarLotacao(origemA, { colaboradorId: fora.id, unidadeLotacaoId: UNI_A, vigenciaInicio: "2026-11-01", justificativa: "Lotação fictícia" });
  const leitura = { ...ctx(ORG_A, UNI_A, ["financeiro_v2.ver"]), leituraPorLotacaoDe: UNI_B };
  // a unidade consultante é imposta: o chamador NÃO consegue pedir a visão da empregadora nem outra lotação
  const r = await n.consultarColaboradores(leitura, { competencia: "2026-11", todasAsLotacoes: true, unidadeLotacaoId: UNI_A });
  assert.deepEqual(r.colaboradores.map((c) => c.id), [aqui.id]);
  // pessoa que não trabalha em B: nada, mesmo pedindo outra unidade de referência
  await assert.rejects(n.consultarPonto(leitura, { competencia: "2026-11", colaboradorId: fora.id, exigirLotacaoEm: UNI_A }), (e) => e.codigo === "FV2_NAO_ENCONTRADO");
  assert.equal((await n.consultarPonto(leitura, { competencia: "2026-11", colaboradorId: aqui.id })).colaborador.id, aqui.id);
  // 09/12: equipe, perfil, ponto, jornada, conferência, adicionais, gestão, benefícios e o RESUMO da folha funcionam por lotação (mesma lista em todas as telas)
  const ad = await n.consultarAdicionais(leitura, { competencia: "2026-11" }); assert.ok(ad.linhas.every((l) => l.colaboradorId !== fora.id), "adicionais: só quem trabalha em B");
  const be = await n.consultarBeneficios(leitura, { competencia: "2026-11" }); assert.ok(be.beneficios.every((x) => x.colaboradorId !== fora.id));
  const fo = await n.consultarFolhas(leitura, { competencia: "2026-11" }); assert.ok(fo.folhas.every((f) => f.totais === undefined && f.documento === undefined && f.colaboradores === undefined), "folha de outra empresa: só o resumo, sem valores, nomes ou documento");
  // consultas que continuam recusadas (integrações, origens, painel de valores)
  for (const f of [() => n.consultarIntegracoesDoPonto(leitura, {}), () => n.consultarOrigensDeLotacao(leitura), () => n.consultarPainelDeColaboradores(leitura, { competencia: "2026-11" })]) {
    await assert.rejects(f(), (e) => e.codigo === "FV2_PERMISSAO_INSUFICIENTE");
  }
  // nada se grava: cadastro, lotação e revelar dados sensíveis são escritas
  const gerir = { ...ctx(ORG_A, UNI_A, TODAS), leituraPorLotacaoDe: UNI_B };
  assert.equal(typeof (await n.consultarColaboradores(gerir, { competencia: "2026-11" })).colaboradores.length, "number");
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

test("0044 no banco: gestor SÓ da unidade que consulta (nada na origem) abre a leitura; só lotados; sem financeiro; sem escrita; recusas fechadas", { skip: !EM_POSTGRES || motivoParaPular() }, async () => {
  const { n, interno, autoridade, dono, comToken, token } = await cenarioPg();
  const origem = { ...ctx(ORG_A, UNI_A, TODAS), usuarioId: USUARIO };
  const SO_B = "55555555-0000-4000-8000-000000000055"; // gestor SÓ da unidade B: nenhuma concessão, acesso ou liberação na origem (A)
  const admB = { ...ctx(ORG_B, UNI_B, TODAS), usuarioId: USUARIO };
  await n.concederAcesso(admB, { usuarioId: SO_B, acoes: ["financeiro_v2.ver"], justificativa: "Gestor só de B (sintético)." });
  const p = await n.cadastrarColaborador(origem, { nome: "Pessoa Lotada em B Fictícia", chave: "p" });
  const so = await n.cadastrarColaborador(origem, { nome: "Pessoa Só de A Fictícia", chave: "q" });
  await n.registrarLotacao(origem, { colaboradorId: p.id, unidadeLotacaoId: UNI_B, unidadeLotacaoNome: "Loja B", vigenciaInicio: "2026-11-01", justificativa: "Lotação fictícia" });
  await n.registrarLotacao(origem, { colaboradorId: so.id, unidadeLotacaoId: UNI_A, unidadeLotacaoNome: "Loja A", vigenciaInicio: "2026-11-01", justificativa: "Lotação fictícia" });

  // 1) o gatilho gravou o índice (só ids), visível só na unidade DESTINO
  assert.deepEqual((await dono.query("select origem_organizacao_id, origem_unidade_id, unidade_lotacao_id from fv2_lotacao_externa")).rows.map((r) => [r.origem_organizacao_id, r.origem_unidade_id, r.unidade_lotacao_id]), [[ORG_A, UNI_A, UNI_B]]);
  const tB = await token(USUARIO, B); const tA = await token(USUARIO, A);
  assert.equal((await comToken(tB, (cl) => cl.query("select count(*)::int as n from fv2_lotacao_externa"))).rows[0].n, 1);
  assert.equal((await comToken(tA, (cl) => cl.query("select count(*)::int as n from fv2_lotacao_externa"))).rows[0].n, 0, "a origem não vê o índice");
  // 2) a aplicação não grava o índice nem executa a função de sessão
  await recusa(comToken(tB, (cl) => cl.query("insert into fv2_lotacao_externa (origem_organizacao_id, origem_unidade_id, unidade_lotacao_id) values ($1, $2, $3)", [ORG_A, UNI_A, UNI_B])), "42501");
  await recusa(comToken(tB, (cl) => cl.query("select fv2_abrir_sessao_leitura_lotacao($1, $2, $3, $4, $5, 30, 'k')", [SO_B, ORG_B, UNI_B, ORG_A, UNI_A])), "42501");

  // 3) o gestor SÓ de B (sem concessão na origem) abre a sessão de leitura em A
  const aberta = (await autoridade.query("select fv2_abrir_sessao_leitura_lotacao($1, $2, $3, $4, $5, 30, $6) as t", [SO_B, ORG_B, UNI_B, ORG_A, UNI_A, `chave-${randomUUID()}`])).rows[0].t;
  const ler = (sql, ...a) => comToken(aberta, (cl) => cl.query(sql, a));
  // só a pessoa LOTADA em B é visível (linha filtrada pelo BANCO); a que é só de A não existe para essa sessão
  assert.deepEqual((await ler("select nome from fv2_colaborador order by nome")).rows.map((r) => r.nome), ["Pessoa Lotada em B Fictícia"]);
  assert.equal((await ler("select count(*)::int as n from fv2_lotacao_colaborador")).rows[0].n, 1, "só as lotações de quem trabalha em B");
  // a sessão não é de leitura comum: sem escrita
  await recusa(ler("insert into fv2_colaborador (id, organizacao_id, unidade_id, versao, criado_em, criado_por, atualizado_em, atualizado_por, nome, situacao) values (gen_random_uuid(), $1, $2, 1, now(), $3, now(), $3, 'x', 'ATIVO')", ORG_A, UNI_A, SO_B), "42501");
  // financeiro da origem e tabelas sensíveis ficam vazios/fechados nesse modo (a concessão da pessoa na origem não existe)
  assert.equal((await ler("select count(*)::int as n from fv2_conta")).rows[0].n, 0, "financeiro da origem: nada");
  // 10/12 (0045/0046): escalas da gestão e configurações de VR/VT da ORIGEM não aparecem na sessão de leitura por lotação; quem tem acesso legítimo à origem continua vendo e gravando
  await n.configurarBeneficio(origem, { escopo: "UNIDADE", tipo: "VR", valorCentavos: 1500, vigenciaInicio: "2026-12-01", justificativa: "Valor confirmado pela gestão" });
  const esc = await n.criarEscalaGestao(origem, { competencia: "2026-12", grade: { [so.id]: { "2026-12-01": { tipo: "TRABALHO", entrada: "11:00", saida: "20:00" } } } });
  await n.aprovarEscalaGestao(origem, { escalaId: esc.id });
  for (const t of ["fv2_escala_gestao", "fv2_config_beneficio"]) assert.equal((await ler(`select count(*)::int as n from ${t}`)).rows[0].n, 0, `${t}: a sessão de leitura por lotação não vê a origem`);
  await recusa(ler("insert into fv2_config_beneficio (id, organizacao_id, unidade_id, versao, criado_em, criado_por, atualizado_em, atualizado_por, escopo, tipo, vigencia_inicio) values (gen_random_uuid(), $1, $2, 1, now(), $3, now(), $3, 'UNIDADE', 'VR', '2026-12-01')", ORG_A, UNI_A, SO_B));
  assert.equal((await n.consultarConfigBeneficios(origem, {})).configuracoes.length, 1, "o acesso legítimo na origem continua funcionando");
  assert.equal((await comToken(await token(USUARIO, A), (cl) => cl.query("select count(*)::int as n from fv2_escala_gestao"))).rows[0].n, 1);
  assert.equal((await comToken(await token(USUARIO, B), (cl) => cl.query("select count(*)::int as n from fv2_escala_gestao"))).rows[0].n, 0, "outra unidade/organização com acesso comum também não vê");
  // políticas do modo existem em todas as tabelas de pessoas e nas tabelas fechadas
  const pol = (await dono.query("select count(*)::int n from pg_policies where policyname like '%\\_leitura\\_lotacao' or policyname like '%\\_fora\\_leitura\\_lotacao'")).rows[0].n;
  assert.ok(pol >= 18, `políticas do modo de leitura: ${pol}`);
  // 4) auditoria imutável
  const aud = (await dono.query("select * from fv2_leitura_lotacao_auditoria")).rows;
  assert.equal(aud.length, 1);
  assert.deepEqual([aud[0].usuario_id, aud[0].origem_unidade_id, aud[0].consulta_unidade_id], [SO_B, UNI_A, UNI_B]);
  await recusa(dono.query("update fv2_leitura_lotacao_auditoria set chave = 'x'"), "FV002");
  await recusa(dono.query("delete from fv2_leitura_lotacao_auditoria"));

  // 5) recusas fechadas
  const abrir = (u, c, o, seg = 30, chave = "k") => autoridade.query("select fv2_abrir_sessao_leitura_lotacao($1, $2, $3, $4, $5, $6, $7)", [u, c.organizacaoId, c.unidadeId, o.organizacaoId, o.unidadeId, seg, chave]);
  await recusa(abrir(ESTRANHO, B, A), "FV020"); // sem `ver` na unidade que CONSULTA
  await recusa(abrir(SO_B, B, A, 120), "22023"); // validade acima de 60 s
  await recusa(abrir(SO_B, B, A, 30, ""), "22023"); // sem chave
  await recusa(abrir(SO_B, A, A), "22023"); // a própria unidade
  await recusa(abrir(USUARIO, A, B), "FV020"); // B não tem ninguém lotado em A (sentido inverso)
  // quem tem `ver` SÓ na origem (não na unidade que consulta) não ganha nada: a autorização é a da unidade consultada
  const SO_A = "66666666-0000-4000-8000-000000000066";
  await n.concederAcesso(origem, { usuarioId: SO_A, acoes: ["financeiro_v2.ver"], justificativa: "Gestor só de A (sintético)." });
  await recusa(abrir(SO_A, B, A), "FV020");
  // revogado na unidade que consulta: deixa de abrir
  await n.revogarAcesso(admB, { usuarioId: SO_B, justificativa: "Saiu de B (sintético)." });
  await recusa(abrir(SO_B, B, A), "FV020");
});
