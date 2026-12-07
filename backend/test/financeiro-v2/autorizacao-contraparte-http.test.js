// 07/12 — HOTFIX da AUTORIZAÇÃO ENTRE EMPRESAS, de ponta a ponta no caminho EFETIVO de produção, num PostgreSQL REAL e isolado:
// rotas HTTP → adaptador da plataforma → concessões lidas COMO a pessoa (criarConcessoesDaSessao, a porta de produção) →
// autoridade CO-LOCALIZADA (o modo do único serviço do Render) → funções guardadas do banco (RLS, sessão vinculada, auditoria).
// Só os vínculos da PLATAFORMA (tabelas do Supabase: pessoa → conta → unidades) são um mapa do teste; o resto é o código real.
//
// Defeito reproduzido (produção, 07/12): a leitura das concessões da OUTRA empresa usava a unidade ATIVA da sessão
// (organização da contraparte + unidade da sessão) → a autoridade recusava ESCOPO_DIFERENTE_DA_SESSAO → "falha fechada" e
// NENHUMA operação entre empresas passava, nem com o segundo fator recente. Os testes anteriores simulavam essa leitura.
// Dados e identidades SINTÉTICOS. Nada aqui toca produção.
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
const VINCULOS = {
  [D.pessoa]: { conta: D.conta, unidades: { [ORG_A]: [UNI_A], [ORG_B]: [UNI_B], [ORG_C]: [UNI_C] } },
  [U.pessoa]: { conta: U.conta, unidades: { [ORG_A]: [UNI_A], [ORG_B]: [UNI_B] } },
};
const vinculos = {
  contaDoPerfil: async ({ perfilId }) => VINCULOS[perfilId]?.conta ?? null,
  perfisAtivosDaConta: async ({ contaId }) => Object.values(VINCULOS).filter((v) => v.conta === contaId).length,
  unidadesDoPerfil: async ({ perfilId, organizacaoId }) => VINCULOS[perfilId]?.unidades?.[organizacaoId] ?? [],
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
  process.env.FV2_DESPESAS_COMPARTILHADAS = "1";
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
  await conceder(ORG_A, UNI_A, U.pessoa, TODAS);
  // Liberação das três empresas (empresa + unidade + escrita individual), como a ativação faria
  const prova = { ok: true, contaId: ADMIN, segundoFatorEm: Date.now() - 60_000 };
  for (const e of ESCOPOS) {
    for (const unidadeId of [null, e.unidadeId]) await alterarLiberacaoPostgres(poolAut, { organizacaoId: e.organizacaoId, unidadeId, ativa: true, atorContaId: ADMIN, justificativa: "Liberação sintética do teste do hotfix da contraparte.", provaDeSegundoFator: prova });
    await dono.query("update fv2_liberacao set escrita_ativa = true where unidade_id = $1", [e.unidadeId]);
  }
  // Plano de contas nas duas (carga sintética pela autoridade de teste, nunca pela rota)
  const semente = criarRepositorioPostgres({ pool: poolApp, sessoes: criarAutoridadeDeTeste({ urlAutoridade: b.urlAutoridade, urlAdmin: b.urlAdmin, espelharContexto: false }) });
  const ns = criarNucleoFinanceiro({ repositorio: semente, escoposAutorizados: ESCOPOS });
  for (const e of ESCOPOS.slice(0, 2)) await ns.implantarPlanoDeContas({ ...e, usuarioId: D.pessoa, permissoes: TODAS }, { modelo: "ACAITERIA" });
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
  return { url: `http://127.0.0.1:${servidor.address().port}`, dono, repositorio, adaptador, deps, eventos };
}
before(async () => { if (!PULAR) amb = await montar(); });

async function post(caminho, corpo, { quem = D, org = ORG_A, uni = UNI_A, t = token(quem) } = {}) {
  const r = await fetch(`${amb.url}/fv2/acoes${caminho}`, { method: "POST", headers: { authorization: `Bearer ${t}`, "content-type": "application/json", "x-teste-sessao": JSON.stringify(sessao(quem, org, uni)) }, body: JSON.stringify(corpo) });
  return { status: r.status, corpo: await r.json() };
}
const nomes = { [UNI_A]: "Loja Sintética A", [UNI_B]: "Loja Sintética B", [UNI_C]: "Loja Sintética C" };
const regra = (chave, { org = ORG_A, uni = UNI_A, outraOrg = ORG_B, outraUni = UNI_B } = {}) => ({ outraOrganizacao: outraOrg, outraUnidade: outraUni, nomeEsta: nomes[uni], nomeOutra: nomes[outraUni],
  categoria: "INSUMOS", fornecedorNome: "Locador Sintético", tipoDivisao: "VARIAVEL_POR_COBRANCA", pagadora: "", formaPagamento: "PIX", formaAcerto: "CADA_UM_PAGA",
  vigenciaInicio: "2026-10-01", vigenciaFim: "2026-10-31", evidencia: "Contrato sintético", chave, ...(org ? {} : {}) });
/** Conta a pagar já existente numa empresa (registrada pela sessão da própria unidade). */
async function contaExistente(org, uni, valor, sufixo) {
  const id = { tokenDeAcesso: token(D), sessao: sessao(D, org, uni), contaPessoal: true, finalidade: "OPERACAO" };
  return comIdentidadeDaRequisicao(id, async () => {
    const c = await amb.adaptador.contexto(id.sessao);
    const n = criarNucleoFinanceiro({ repositorio: amb.repositorio, escoposAutorizados: [{ organizacaoId: org, unidadeId: uni }], exigirConcessaoPersistida: true });
    const f = await n.registrarContraparte(c.contexto, { tipo: "FORNECEDOR", nome: "Locador Sintético " + sufixo });
    return (await n.registrarObrigacao(c.contexto, obrigacao(f.id, { valorOriginalCentavos: valor, competencia: "2026-10", dataEmissao: "2026-10-01", vencimento: "2026-10-16", descricao: "Conta sintética " + sufixo, fonte: { sistema: "MANUAL", idExterno: "HX:" + sufixo } }))).obrigacoes[0].id;
  });
}
const relacoes = async (chave) => (await amb.dono.query("select organizacao_id::text o from fv2_relacao_compartilhada where chave_idempotencia like $1 order by organizacao_id", [`despesa-compartilhada:${chave}:%`])).rows.map((r) => r.o);
const autorizacoes = async (chave) => (await amb.dono.query("select organizacao_id::text o, principal_organizacao_id::text p, finalidade, nivel_autenticacao n, usuario_id::text u from fv2_autorizacao_vinculada where chave = $1 order by emitida_em", [chave])).rows;

test("HX-1 Subway→Açaí: a sessão da A grava a regra nas DUAS empresas (antes: ESCOPO_DIFERENTE_DA_SESSAO → falha fechada)", pular, async () => {
  const r = await post("/despesas-compartilhadas/configurar", regra("HX:1"));
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.deepEqual(await relacoes("HX:1"), [ORG_A, ORG_B].sort());
  const a = await autorizacoes("HX:1");
  assert.ok(a.length >= 1 && a.every((x) => x.o === ORG_B && x.p === ORG_A && x.finalidade === "DESPESA_COMPARTILHADA" && x.n === "aal2" && x.u === D.pessoa), JSON.stringify(a));
  assert.ok(!amb.eventos.some((e) => e.motivo === "ESCOPO_DIFERENTE_DA_SESSAO"), "a leitura da contraparte não pede mais sessão com escopo misturado");
  // reexecução com a mesma chave: nada duplicado
  const r2 = await post("/despesas-compartilhadas/configurar", regra("HX:1"));
  assert.equal(r2.status, 200, JSON.stringify(r2.corpo));
  assert.equal(r2.corpo.repetido, true);
  assert.deepEqual(await relacoes("HX:1"), [ORG_A, ORG_B].sort());
});

test("HX-2 Açaí→Subway: a direção inversa também grava, e a cobrança vincula as duas partes sem duplicar", pular, async () => {
  const r = await post("/despesas-compartilhadas/configurar", regra("HX:2", { outraOrg: ORG_A, outraUni: UNI_A }), { org: ORG_B, uni: UNI_B });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.deepEqual(await relacoes("HX:2"), [ORG_A, ORG_B].sort());
  const relacao = r.corpo.regras.find((x) => x.organizacaoId === ORG_B).relacaoId;
  // contas a pagar JÁ existentes em cada empresa (como em produção: a cobrança só as vincula, não cria outras)
  const contaB = await contaExistente(ORG_B, UNI_B, 100005, "HX2B");
  const contaA = await contaExistente(ORG_A, UNI_A, 300005, "HX2A");
  const cob = { relacao, outraOrganizacao: ORG_A, outraUnidade: UNI_A, descricao: "Aluguel sintético de outubro", competencia: "2026-10", vencimento: "2026-10-16",
    valorIntegral: "4000,10", parteEsta: "1000,05", parteOutra: "3000,05", contaEsta: contaB, contaOutra: contaA, modalidade: "CADA_UM_PAGA", evidencia: "Fatura sintética", chave: "HX:2:cob" };
  const c1 = await post("/despesas-compartilhadas/cobranca", cob, { org: ORG_B, uni: UNI_B });
  assert.equal(c1.status, 200, JSON.stringify(c1.corpo));
  const c2 = await post("/despesas-compartilhadas/cobranca", cob, { org: ORG_B, uni: UNI_B });
  assert.equal(c2.status, 200, JSON.stringify(c2.corpo));
  const { rows: [n] } = await amb.dono.query("select count(*)::int n from fv2_cobranca_compartilhada where chave_idempotencia like '%HX:2:cob%'");
  assert.equal(n.n, 2, "uma linha por empresa, mesmo reenviando");
  const { rows: [o] } = await amb.dono.query("select count(*)::int n from fv2_obrigacao where descricao like 'Conta sintética HX2%'");
  assert.equal(o.n, 2, "nenhuma conta a pagar nova: só as duas que já existiam");
});

test("HX-3 pessoa autorizada só numa empresa: recusa (sem concessão na outra) e NADA gravado em nenhuma", pular, async () => {
  const r = await post("/despesas-compartilhadas/configurar", regra("HX:3"), { quem: U });
  assert.equal(r.status, 403, JSON.stringify(r.corpo));
  assert.deepEqual(await relacoes("HX:3"), []);
  assert.deepEqual(await autorizacoes("HX:3"), [], "o banco nem emite a sessão vinculada sem a concessão nas duas");
});

test("HX-4 segundo fator expirado (11 min) ou ausente: recusa com o motivo do 2º fator; nada gravado; nenhuma sessão vinculada", pular, async () => {
  const antigo = await post("/despesas-compartilhadas/configurar", regra("HX:4"), { t: token(D, { fatorHaS: 11 * 60 }) });
  assert.equal(antigo.status, 403);
  assert.match(antigo.corpo.mensagem, /segundo fator/i, JSON.stringify(antigo.corpo));
  const sem = await post("/despesas-compartilhadas/configurar", regra("HX:4"), { t: token(D, { aal: "aal1", metodo: null }) });
  assert.equal(sem.status, 403);
  assert.deepEqual(await relacoes("HX:4"), []);
  assert.deepEqual(await autorizacoes("HX:4"), []);
});

test("HX-5 terceira empresa (acesso na plataforma, sem concessão do v2) e empresa/unidade incompatíveis: recusa, nada gravado", pular, async () => {
  const terceira = await post("/despesas-compartilhadas/configurar", regra("HX:5", { outraOrg: ORG_C, outraUni: UNI_C }));
  assert.equal(terceira.status, 403, JSON.stringify(terceira.corpo));
  assert.deepEqual(await relacoes("HX:5"), []);
  assert.deepEqual(await autorizacoes("HX:5"), []);
  // organização da B com a unidade da C (par que não existe na plataforma da pessoa)
  const misturado = await post("/despesas-compartilhadas/configurar", regra("HX:6", { outraOrg: ORG_B, outraUni: UNI_C }));
  assert.equal(misturado.status, 403, JSON.stringify(misturado.corpo));
  assert.deepEqual(await relacoes("HX:6"), []);
  assert.deepEqual(await autorizacoes("HX:6"), []);
  // a unidade da PRÓPRIA sessão como "outra"
  const propria = await post("/despesas-compartilhadas/configurar", regra("HX:7", { outraOrg: ORG_A, outraUni: UNI_A }));
  assert.ok([400, 403].includes(propria.status), JSON.stringify(propria.corpo));
  assert.deepEqual(await relacoes("HX:7"), []);
});

test("HX-6 a leitura das concessões de OUTRA unidade sem a autorização vinculada continua fechada (porta de produção)", pular, async () => {
  const porta = criarConcessoesDaSessao({ repositorio: amb.repositorio });
  const id = { tokenDeAcesso: token(D), sessao: sessao(D, ORG_A, UNI_A), contaPessoal: true, finalidade: "OPERACAO" };
  // a da própria sessão: lê
  const propria = await comIdentidadeDaRequisicao(id, () => porta.listar({ organizacaoId: ORG_A, unidadeId: UNI_A, usuarioId: D.pessoa }));
  assert.equal(propria.length, 1);
  // a da outra empresa SEM vínculo: nunca lê (nem tenta emitir sessão com escopo misturado)
  await assert.rejects(comIdentidadeDaRequisicao(id, () => porta.listar({ organizacaoId: ORG_B, unidadeId: UNI_B, usuarioId: D.pessoa })));
  // vínculo de OUTRA unidade não serve para esta
  const vinculo = { organizacaoId: ORG_C, unidadeId: UNI_C, chave: "HX:8", finalidade: "DESPESA_COMPARTILHADA" };
  await assert.rejects(comIdentidadeDaRequisicao({ ...id, vinculo }, () => porta.listar({ organizacaoId: ORG_B, unidadeId: UNI_B, usuarioId: D.pessoa })));
});

test("HX-7 reutilização: a autorização da chave X não grava a operação Y; concorrência na mesma chave grava UMA vez", pular, async () => {
  const autorizar = criarAutorizacaoVinculada({ obter: amb.deps });
  const id = { tokenDeAcesso: token(D), sessao: sessao(D, ORG_A, UNI_A), contaPessoal: true, finalidade: "OPERACAO" };
  const c = await comIdentidadeDaRequisicao(id, () => amb.adaptador.contexto(id.sessao));
  const v = await comIdentidadeDaRequisicao(id, () => autorizar(id.sessao, id.tokenDeAcesso, c)({ organizacaoId: ORG_B, unidadeId: UNI_B, chave: "HX:9", finalidade: "DESPESA_COMPARTILHADA" }));
  const { regra: r } = { regra: { participantes: [{ organizacaoId: ORG_A, unidadeId: UNI_A, nome: "A" }, { organizacaoId: ORG_B, unidadeId: UNI_B, nome: "B" }], categoria: "INSUMOS", fornecedorNome: "Locador Sintético",
    tipoDivisao: "VARIAVEL_POR_COBRANCA", pagadora: null, formaPagamento: "PIX", formaAcerto: "CADA_UM_PAGA", vigenciaInicio: "2026-10-01", evidencias: [{ descricao: "Contrato" }] } };
  await assert.rejects(comIdentidadeDaRequisicao(id, () => v.executar(() => v.nucleo.configurarDespesaCompartilhada([c.contexto, v.ctx], { ...r, chave: "HX:OUTRA" }))));
  assert.deepEqual(await relacoes("HX:OUTRA"), []);
  // concorrência: 4 envios simultâneos da MESMA chave pela rota → uma relação por empresa
  const rs = await Promise.all([1, 2, 3, 4].map(() => post("/despesas-compartilhadas/configurar", regra("HX:10"))));
  assert.ok(rs.some((x) => x.status === 200), JSON.stringify(rs.map((x) => x.corpo)));
  assert.deepEqual(await relacoes("HX:10"), [ORG_A, ORG_B].sort());
});

test("HX-8 CONTAS ENTRE EMPRESAS (intercompany) pelo mesmo caminho da rota: grava os dois lados; sem concessão na credora, nada", pular, async () => {
  const autorizar = criarAutorizacaoVinculada({ obter: amb.deps });
  const idA = (quem) => ({ tokenDeAcesso: token(quem), sessao: sessao(quem, ORG_A, UNI_A), contaPessoal: true, finalidade: "OPERACAO" });
  const id = idA(D);
  const c = await comIdentidadeDaRequisicao(id, () => amb.adaptador.contexto(id.sessao));
  const ob = await comIdentidadeDaRequisicao(id, async () => {
    const n = criarNucleoFinanceiro({ repositorio: amb.repositorio, escoposAutorizados: [{ organizacaoId: ORG_A, unidadeId: UNI_A }], exigirConcessaoPersistida: true });
    const f = await n.registrarContraparte(c.contexto, { tipo: "FORNECEDOR", nome: "Distribuidora Sintética HX" });
    return (await n.registrarObrigacao(c.contexto, obrigacao(f.id, { valorOriginalCentavos: 50010, competencia: "2026-10", dataEmissao: "2026-10-05", vencimento: "2026-10-10", descricao: "Compra sintética HX", fonte: { sistema: "MANUAL", idExterno: "HX:IC" } }))).obrigacoes[0];
  });
  const entrada = { obrigacaoId: ob.id, chave: "HX:IC:1", valorCentavos: 50010, dataPagamento: "2026-10-10", descricao: "Paga pela outra empresa (sintético)", nomeDevedora: "A", nomeCredora: "B" };
  const v = await comIdentidadeDaRequisicao(id, () => autorizar(id.sessao, id.tokenDeAcesso, c)({ organizacaoId: ORG_B, unidadeId: UNI_B, chave: "HX:IC:1", finalidade: "INTERCOMPANY" }));
  const r = await comIdentidadeDaRequisicao(id, () => v.executar(() => v.nucleo.registrarPagamentoPorOutraEmpresa(c.contexto, v.ctx, entrada)));
  assert.equal(r.titulo.situacao, "QUITADA");
  const { rows } = await amb.dono.query("select organizacao_id::text o, papel from fv2_intercompany where chave_idempotencia like 'intercompany:HX:IC:1:%' order by papel");
  assert.deepEqual(rows.map((x) => [x.o, x.papel]), [[ORG_B, "CREDORA"], [ORG_A, "DEVEDORA"]]);
  // U (sem concessão na B): a autorização é recusada antes de qualquer gravação
  const idU = idA(U);
  const cU = await comIdentidadeDaRequisicao(idU, () => amb.adaptador.contexto(idU.sessao));
  await assert.rejects(comIdentidadeDaRequisicao(idU, () => autorizar(idU.sessao, idU.tokenDeAcesso, cU)({ organizacaoId: ORG_B, unidadeId: UNI_B, chave: "HX:IC:2", finalidade: "INTERCOMPANY" })));
  assert.deepEqual(await autorizacoes("HX:IC:2"), []);
});
