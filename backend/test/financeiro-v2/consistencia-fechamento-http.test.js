// 10/12/2026 — CONSISTÊNCIA DO FECHAMENTO DA EMPREGADORA com a unidade de LOTAÇÃO, de ponta a ponta (rotas HTTP, PostgreSQL REAL; derivado do teste da 0044),
// a mesma jornada no caminho EFETIVO de produção no caminho EFETIVO de produção (PostgreSQL REAL e isolado):
// rotas HTTP → adaptador da plataforma → concessões lidas COMO a pessoa → autoridade CO-LOCALIZADA → função guardada do banco
// (fv2_abrir_sessao_leitura_lotacao: Financeiro `ver` nas DUAS unidades, só leitura, ≤ 60 s, auditada). Sem 2º fator por consulta.
// Só os vínculos da PLATAFORMA são um mapa do teste. Dados e identidades SINTÉTICOS. Nada aqui toca produção.
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { ACAO, alterarLiberacaoPostgres, criarAdaptadorDaPlataforma, criarLiberacoesPostgres, criarNucleoFinanceiro, criarRepositorioPostgres, verificadorHs256 } from "../../src/modules/financeiro-v2/index.js";
import { criarAutorizacaoVinculada, criarRotasFinanceiroV2 } from "../../src/modules/fv2-integracao/rotas.js";
import { comIdentidadeDaRequisicao } from "../../src/modules/fv2-integracao/clienteGateway.js";
import { criarConcessoesDaSessao } from "../../src/modules/fv2-integracao/portasPlataforma.js";
import { criarMfaPeloProvedor } from "../../src/modules/fv2-integracao/mfaPeloProvedor.js";
import { criarAutoridadeCoLocalizada } from "../../src/modules/fv2-integracao/autoridadeCoLocalizada.js";
import { ORG_A, UNI_A, ORG_B, UNI_B, obrigacao } from "./helpers/cenario.js";
import { abrirPool, criarAutoridadeDeTeste, criarBancoDeTeste, motivoParaPular } from "./helpers/postgres.js";
import { SEGREDO_SINTETICO, tokenSintetico } from "./helpers/tokens.js";
const PULAR = motivoParaPular();
const pular = { skip: PULAR, timeout: 180000 };
const ORG_C = "cfcfcfcf-0000-4000-8000-000000000003";
const UNI_C = "cfcfcfcf-0000-4000-8000-0000000000c1";
const ESCOPOS = [{ organizacaoId: ORG_A, unidadeId: UNI_A }, { organizacaoId: ORG_B, unidadeId: UNI_B }, { organizacaoId: ORG_C, unidadeId: UNI_C }];
const ADMIN = "dcdcdcdc-0000-4000-8000-0000000000c9";
const AUTOR = "f1f1f1f1-0000-4000-8000-0000000000f1";
// D = dono (concessão nas DUAS); U = só na A (sem concessão na B); a terceira empresa C: D tem acesso na plataforma, sem concessão do v2.
const D = { conta: "dcdcdcdc-0000-4000-8000-0000000000c1", pessoa: "dadadada-0000-4000-8000-0000000000d1" };
const U = { conta: "dcdcdcdc-0000-4000-8000-0000000000c2", pessoa: "dadadada-0000-4000-8000-0000000000d2" };
// V: gestor da ORIGEM (A) que tem a unidade B na plataforma mas NENHUMA concessão do Financeiro em B.
const V = { conta: "dcdcdcdc-0000-4000-8000-0000000000c3", pessoa: "dadadada-0000-4000-8000-0000000000d3" };
const VINCULOS = {
  [D.pessoa]: { conta: D.conta, unidades: { [ORG_A]: [UNI_A], [ORG_B]: [UNI_B], [ORG_C]: [UNI_C] } },
  [U.pessoa]: { conta: U.conta, unidades: { [ORG_B]: [UNI_B] } }, // SÓ a unidade B: nada na origem (nem acesso na plataforma)
  [V.pessoa]: { conta: V.conta, unidades: { [ORG_A]: [UNI_A], [ORG_B]: [UNI_B] } },
};
const vinculos = {
  contaDoPerfil: async ({ perfilId }) => VINCULOS[perfilId]?.conta ?? null,
  perfisAtivosDaConta: async ({ contaId }) => Object.values(VINCULOS).filter((v) => v.conta === contaId).length,
  unidadesDoPerfil: async ({ perfilId, organizacaoId }) => VINCULOS[perfilId]?.unidades?.[organizacaoId] ?? [],
  empresaDaUnidadeDoPerfil: async ({ perfilId, unidadeId }) => Object.entries(VINCULOS[perfilId]?.unidades ?? {}).find(([, us]) => us.includes(unidadeId))?.[0] ?? null,
};
const provedor = verificadorHs256(SEGREDO_SINTETICO);
const obterUsuario = async (t) => { const p = provedor(t); return p && p.exp * 1000 > Date.now() ? { id: p.sub } : null; };
const sessao = (quem, org, uni) => ({
  user: { id: quem.conta, ativo: true, senhaProvisoria: false, aal: "aal2" },
  tenant: { organizacaoId: org, unidadeId: uni },
  acesso: { sessionId: `sessao-${quem.pessoa.slice(-2)}-${uni.slice(-2)}`, expiraEm: new Date(Date.now() + 3600_000).toISOString(), perfilId: quem.pessoa, papel: "finance", impersonando: false, impersonadoPor: null, empresa: { id: org }, unidade: { id: uni } },
});
const token = (quem, o = {}) => tokenSintetico({ agoraMs: Date.now(), conta: quem.conta, ...o });

let amb;
const fechar = [];
after(() => { for (const f of fechar) f(); });
async function montar() {
  process.env.FV2_COLABORADORES = "1"; process.env.FV2_COLABORADORES_PROVISAO = "1";
  const b = await criarBancoDeTeste(ESCOPOS);
  const poolApp = await abrirPool(b.urlApp, { max: 6 });
  const poolAut = await abrirPool(b.urlAutoridade, { max: 3 });
  const dono = await abrirPool(b.urlAdmin, { max: 2 });
  const conceder = (org, uni, usuarioId, acoes) => dono.query(`with nova as (
      insert into fv2_concessao (id, organizacao_id, unidade_id, versao, criado_em, criado_por, atualizado_em, atualizado_por,
                                 chave_idempotencia, impressao, extras, usuario_id, acoes, situacao, concedido_por, justificativa)
      values (gen_random_uuid(), $1::uuid, $2::uuid, 1, now(), $4::uuid, now(), $4::uuid, 'concessao:' || $3, null, '{}'::jsonb,
              $3::uuid, $5::jsonb, 'ATIVA', $4::uuid, 'Fixture sintética do hotfix da contraparte.') returning *)
    insert into fv2_historico (id, organizacao_id, unidade_id, registro_tipo, registro_id, evento, antes, depois, justificativa, usuario_id, em)
    select gen_random_uuid(), organizacao_id, unidade_id, 'CONCESSAO', id, 'CRIACAO', null, jsonb_build_object('versao', 1, 'acoes', acoes, 'situacao', situacao), justificativa, concedido_por, now() from nova`,
  [org, uni, usuarioId, AUTOR, JSON.stringify([...new Set(acoes)].sort())]);
  const TODAS = Object.values(ACAO);
  await conceder(ORG_A, UNI_A, D.pessoa, TODAS);
  await conceder(ORG_B, UNI_B, D.pessoa, TODAS);
  await conceder(ORG_B, UNI_B, U.pessoa, TODAS); // U: gestor SÓ da unidade que CONSULTA (B); sem concessão nem acesso na origem (A)
  await conceder(ORG_A, UNI_A, V.pessoa, TODAS); // V: só na origem (A); sem concessão em B
  // Liberação das três empresas (empresa + unidade + escrita individual), como a ativação faria
  const prova = { ok: true, contaId: ADMIN, segundoFatorEm: Date.now() - 60_000 };
  for (const e of ESCOPOS) {
    for (const unidadeId of [null, e.unidadeId]) await alterarLiberacaoPostgres(poolAut, { organizacaoId: e.organizacaoId, unidadeId, ativa: true, atorContaId: ADMIN, justificativa: "Liberação sintética do teste do hotfix da contraparte.", provaDeSegundoFator: prova });
    await dono.query("update fv2_liberacao set escrita_ativa = true where unidade_id = $1", [e.unidadeId]);
  }
  // PRODUÇÃO: autoridade co-localizada + MFA pelo provedor + concessões lidas como a pessoa + liberações do banco
  const mfa = criarMfaPeloProvedor({ obterUsuario });
  const eventos = [];
  const repositorio = criarRepositorioPostgres({ pool: poolApp, sessoes: criarAutoridadeCoLocalizada({ poolAutoridade: poolAut, obterUsuario, mfa, registrar: (e) => eventos.push(e) }) });
  const adaptador = criarAdaptadorDaPlataforma({ liberacoes: criarLiberacoesPostgres({ poolApp }), vinculos, concessoes: criarConcessoesDaSessao({ repositorio }), mfa });
  const deps = () => ({ repositorio, adaptador, vinculos });
  const app = express();
  app.use((req, _res, next) => { const s = JSON.parse(req.header("x-teste-sessao") ?? "null"); if (s) Object.assign(req, s); next(); });
  app.use("/fv2", criarRotasFinanceiroV2({ habilitado: true, escritaHabilitada: true, dependencias: deps }));
  const servidor = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  fechar.push(() => servidor.close());
  return { url: `http://127.0.0.1:${servidor.address().port}`, dono, repositorio, adaptador, deps, eventos, b, poolApp };
}
before(async () => { if (!PULAR) { amb = await montar(); await semear(); } });

const get = async (caminho, { quem = D, org = ORG_B, uni = UNI_B, t = token(quem, { aal: "aal1", metodo: null }) } = {}) => {
  const r = await fetch(`${amb.url}/fv2/api${caminho}`, { headers: { authorization: `Bearer ${t}`, "x-teste-sessao": JSON.stringify(sessao(quem, org, uni)) } });
  return { status: r.status, texto: await r.text() };
};
const json = (r) => JSON.parse(r.texto);
const COMP = "2026-12";
const TODAS_AS_ACOES = Object.values(ACAO);
let pessoaDeB;
const t = (d, h) => `2026-12-${d}T${h}:00-03:00`;
const trab = (entrada, saida) => ({ tipo: "TRABALHO", entrada, saida });
async function semear() {
  const semente = criarRepositorioPostgres({ pool: amb.poolApp, sessoes: criarAutoridadeDeTeste({ urlAutoridade: amb.b.urlAutoridade, urlAdmin: amb.b.urlAdmin, espelharContexto: false }) });
  const n = criarNucleoFinanceiro({ repositorio: semente, escoposAutorizados: ESCOPOS });
  const cA = { organizacaoId: ORG_A, unidadeId: UNI_A, usuarioId: D.pessoa, permissoes: TODAS_AS_ACOES };
  const cB = { organizacaoId: ORG_B, unidadeId: UNI_B, usuarioId: D.pessoa, permissoes: TODAS_AS_ACOES };
  const cfonte = { tipo: "CCT", referencia: "CCT sintética" };
  for (const c of [cA, cB]) {
    for (const r of [
      { tipo: "HORA_EXTRA", fonte: cfonte, vigenciaInicio: "2026-01-01", parametros: { faixas: [{ percentualBp: 5000 }], percentualDescansoBp: 10000 } },
      { tipo: "ADICIONAL_NOTURNO", fonte: cfonte, vigenciaInicio: "2026-01-01", parametros: { inicio: "22:00", fim: "05:00", percentualBp: 2000, segundosHoraNoturna: 3150, prorrogacao: false } },
      { tipo: "DIVISOR_HORAS", fonte: { tipo: "DP", referencia: "Ofício sintético" }, vigenciaInicio: "2026-01-01", parametros: { divisor: 220 } },
    ]) await n.registrarRegraTrabalhista(c, { ...r, justificativa: "Regra sintética" }).catch(() => {});
  }
  pessoaDeB = await n.cadastrarColaborador(cA, { nome: "Pessoa Lotada em B Sintética", admissao: "2026-01-10", chave: "lp-b" });
  await n.vincularIdentificador(cA, { colaboradorId: pessoaDeB.id, tipo: "PONTO_EXTERNO", fonte: "SINTETICO", valor: "pb1" });
  await n.registrarContrato(cA, { colaboradorId: pessoaDeB.id, cargo: "Operador", salarioBaseCentavos: 167500, cargaMensalHoras: 220, vigenciaInicio: "2026-01-10", fonte: "Contrato sintético", justificativa: "Do documento sintético" });
  await n.registrarLotacao(cA, { colaboradorId: pessoaDeB.id, unidadeLotacaoId: UNI_B, unidadeLotacaoNome: nomes[UNI_B], vigenciaInicio: "2026-12-01", justificativa: "Lotação sintética" });
  const ms = [t("02", "22:00"), t("03", "06:00"), t("04", "10:00"), t("04", "21:00"), t("05", "10:00"), t("05", "19:00")];
  await n.importarMarcacoes(cA, { fonte: "SINTETICO", registros: ms.map((m, i) => ({ idExterno: `pb1-${i}`, colaboradorExterno: "pb1", momento: m, tipo: "INDEFINIDA", revisao: "1" })) });
  const ea = await n.criarEscalaGestao(cA, { competencia: "2026-12", grade: { [pessoaDeB.id]: { "2026-12-04": { tipo: "FOLGA" } } } });
  await n.aprovarEscalaGestao(cA, { escalaId: ea.id, cienciaTrabalhista: "Ciência sintética" });
  const eb = await n.criarEscalaGestao(cB, { competencia: "2026-12", grade: { [pessoaDeB.id]: { "2026-12-02": trab("22:00", "06:00"), "2026-12-04": trab("10:00", "19:00"), "2026-12-05": trab("10:00", "19:00") } } });
  await n.aprovarEscalaGestao(cB, { escalaId: eb.id, cienciaTrabalhista: "Ciência sintética", externas: [{ id: pessoaDeB.id, nome: "Pessoa Lotada em B Sintética", situacao: "ATIVO" }] });
}
const nomes = { [UNI_A]: "Loja Sintética A", [UNI_B]: "Loja Sintética B" };
const auditorias = async () => Number((await amb.dono.query("select count(*)::int n from fv2_leitura_lotacao_auditoria")).rows[0].n);

const postar = async (caminho, corpo, { quem = D, org = ORG_A, uni = UNI_A, t = token(quem) } = {}) => {
  const r = await fetch(`${amb.url}/fv2/acoes${caminho}`, { method: "POST", headers: { authorization: `Bearer ${t}`, "content-type": "application/json", "x-teste-sessao": JSON.stringify(sessao(quem, org, uni)) }, body: JSON.stringify(corpo) });
  return { status: r.status, texto: await r.text() };
};
const totais = (r) => JSON.parse(r.texto).consolidados.find((x) => x.colaboradorId === pessoaDeB.id);

test("CF-1 empregadora (A) consolida COM a escala de B (mesma pessoa nas duas, 2º fator recente): o consolidado é o da lotação e o fechamento/exportação o repetem", pular, async () => {
  const viaB = json(await get(`/colaboradores/ponto?competencia=${COMP}&colaborador=${pessoaDeB.id}&origem=${UNI_A}`, { quem: D, org: ORG_B, uni: UNI_B }));
  assert.equal(viaB.consolidado.detalhe.find((d) => d.dia === "2026-12-04").previstaMin, 540, "a lotação usa a escala de B (a de A dizia folga)");
  const cons = await postar("/colaboradores/consolidar", { competencia: COMP });
  assert.equal(cons.status, 200, cons.texto);
  const g = totais(cons);
  assert.deepEqual(g.totais, viaB.consolidado.totais); assert.deepEqual(g.detalhe, viaB.consolidado.detalhe);
  assert.deepEqual((g.inconsistencias ?? []).filter((i) => i.tipo === "ESCALA_DA_LOTACAO_INDISPONIVEL"), []);
  const pA = json(await get(`/colaboradores/ponto?competencia=${COMP}&colaborador=${pessoaDeB.id}`, { quem: D, org: ORG_A, uni: UNI_A, t: token(D) }));
  assert.deepEqual(pA.consolidado, viaB.consolidado, "perfil/ponto da empregadora = lotação");
  const fech = json(await get(`/colaboradores/fechamento?competencia=${COMP}&escopo=EMPREGADORA`, { quem: D, org: ORG_A, uni: UNI_A, t: token(D) }));
  const linha = fech.linhas.find((l) => l.colaboradorId === pessoaDeB.id);
  assert.equal(linha.horasNormais, viaB.consolidado.totais.trabalhadosSeg - viaB.consolidado.totais.extrasSeg, "fechamento = mesmas horas do motor");
  assert.equal(linha.adicionalNoturno, viaB.consolidado.totais.noturnosReduzidosSeg ?? null);
});

test("CF-2 sem a autorização na lotação (pessoa SEM acesso a B, ou sem 2º fator recente) o processamento falha FECHADO: nunca cai na escala de A e registra a indisponibilidade", pular, async () => {
  for (const [rotulo, opc] of [["sem acesso a B", { quem: V }], ["sem 2º fator recente", { t: token(D, { aal: "aal1", metodo: null }) }]]) {
    const cons = await postar("/colaboradores/consolidar", { competencia: COMP }, opc);
    assert.equal(cons.status, 200, `${rotulo}: ${cons.texto}`);
    const g = totais(cons);
    assert.ok((g.inconsistencias ?? []).some((i) => i.tipo === "ESCALA_DA_LOTACAO_INDISPONIVEL" && i.unidadeLotacaoId === UNI_B), `${rotulo}: indisponibilidade registrada`);
    assert.equal(g.detalhe.find((d) => d.dia === "2026-12-04").previstaMin, null, `${rotulo}: a folga de A não vale para o dia de lotação em B`);
  }
  const ok = await postar("/colaboradores/consolidar", { competencia: COMP }); assert.equal(totais(ok).id !== undefined, true);
  assert.deepEqual((totais(ok).inconsistencias ?? []).filter((i) => i.tipo === "ESCALA_DA_LOTACAO_INDISPONIVEL"), [], "refeito com a autorização, a indisponibilidade some (mesmo registro)");
});
