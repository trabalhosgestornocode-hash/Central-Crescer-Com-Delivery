// 09/12/2026 (0044) — LEITURA POR LOTAÇÃO ENTRE ORGANIZAÇÕES, de ponta a ponta no caminho EFETIVO de produção (PostgreSQL REAL e isolado):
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
const COMP = "2026-11";
const TODAS_AS_ACOES = Object.values(ACAO);
let pessoaDeB; let pessoaSoDeA; let ceo;
async function semear() {
  // Cadastro na ORIGEM (A): uma pessoa empregada por A e LOTADA em B, e uma só de A. (semente pela autoridade de teste, nunca pela rota)
  const semente = criarRepositorioPostgres({ pool: amb.poolApp, sessoes: criarAutoridadeDeTeste({ urlAutoridade: amb.b.urlAutoridade, urlAdmin: amb.b.urlAdmin, espelharContexto: false }) });
  const n = criarNucleoFinanceiro({ repositorio: semente, escoposAutorizados: ESCOPOS });
  const cA = { organizacaoId: ORG_A, unidadeId: UNI_A, usuarioId: D.pessoa, permissoes: TODAS_AS_ACOES };
  pessoaDeB = await n.cadastrarColaborador(cA, { nome: "Pessoa Lotada em B Sintética", admissao: "2026-01-10", chave: "lp-b" });
  pessoaSoDeA = await n.cadastrarColaborador(cA, { nome: "Pessoa Só de A Sintética", admissao: "2026-01-10", chave: "lp-a" });
  ceo = await n.cadastrarColaborador(cA, { nome: "Gestora das Duas Lojas Sintética", admissao: "2026-01-10", chave: "lp-c" });
  await n.registrarContrato(cA, { colaboradorId: pessoaDeB.id, cargo: "Operador", salarioBaseCentavos: 167500, cargaMensalHoras: 220, vigenciaInicio: "2026-11-01", fonte: "Contrato sintético", justificativa: "Do documento sintético" });
  await n.registrarContrato(cA, { colaboradorId: ceo.id, cargo: "Supervisor", salarioBaseCentavos: 350000, cargaMensalHoras: 180, vigenciaInicio: "2026-11-01", fonte: "Contrato sintético", justificativa: "Do documento sintético" });
  await n.registrarLotacao(cA, { colaboradorId: ceo.id, unidadeLotacaoId: UNI_A, unidadeLotacaoNome: nomes[UNI_A], vigenciaInicio: "2026-11-01", justificativa: "Lotação sintética" });
  await n.registrarLotacao(cA, { colaboradorId: ceo.id, unidadeLotacaoId: UNI_B, unidadeLotacaoNome: nomes[UNI_B], principal: false, vigenciaInicio: "2026-11-01", justificativa: "Lotação sintética (sem rateio)" });
  await n.registrarLotacao(cA, { colaboradorId: pessoaDeB.id, unidadeLotacaoId: UNI_B, unidadeLotacaoNome: nomes[UNI_B], vigenciaInicio: "2026-11-01", justificativa: "Lotação sintética" });
  await n.registrarLotacao(cA, { colaboradorId: pessoaSoDeA.id, unidadeLotacaoId: UNI_A, unidadeLotacaoNome: nomes[UNI_A], vigenciaInicio: "2026-11-01", justificativa: "Lotação sintética" });
}
const nomes = { [UNI_A]: "Loja Sintética A", [UNI_B]: "Loja Sintética B" };
const auditorias = async () => Number((await amb.dono.query("select count(*)::int n from fv2_leitura_lotacao_auditoria")).rows[0].n);

test("LP-1 B consulta: vê quem trabalha em B mesmo cadastrado em A — a MESMA pessoa tem Financeiro nas duas; sem 2º fator; auditado", pular, async () => {
  const antes = await auditorias();
  const r = await get(`/colaboradores/de-outras-empresas?competencia=${COMP}`);
  assert.equal(r.status, 200, r.texto);
  const c = json(r);
  assert.equal(c.semAcesso, 0);
  assert.equal(c.origens.length, 1);
  assert.equal(c.origens[0].origemUnidadeId, UNI_A);
  const nomesVistos = c.origens[0].equipe.colaboradores.map((x) => x.nome);
  assert.deepEqual(nomesVistos.sort(), ["Gestora das Duas Lojas Sintética", "Pessoa Lotada em B Sintética"], "só quem tem lotação em B (inclusive a de lotação dupla); a pessoa só de A não vaza");
  assert.ok(!r.texto.includes("Pessoa Só de A"), "nenhum dado de quem não trabalha em B");
  assert.equal(await auditorias(), antes + 1, "a leitura entre organizações fica auditada");
  const aud = (await amb.dono.query("select usuario_id::text u, origem_unidade_id::text o, consulta_unidade_id::text c from fv2_leitura_lotacao_auditoria order by emitida_em desc limit 1")).rows[0];
  assert.deepEqual([aud.u, aud.o, aud.c], [D.pessoa, UNI_A, UNI_B]);
});

test("LP-2 gestor EXCLUSIVO da unidade B (nenhuma concessão nem acesso na origem A) vê quem trabalha em B, cadastrado pela AF — inclusive a de lotação dupla", pular, async () => {
  const antes = await auditorias();
  const r = await get(`/colaboradores/de-outras-empresas?competencia=${COMP}`, { quem: U });
  assert.equal(r.status, 200, r.texto);
  const c = json(r);
  assert.deepEqual([c.origens.length, c.semAcesso], [1, 0]);
  const equipe = c.origens[0].equipe.colaboradores.map((x) => x.nome).sort();
  assert.deepEqual(equipe, ["Gestora das Duas Lojas Sintética", "Pessoa Lotada em B Sintética"]);
  assert.ok(!r.texto.includes("Pessoa Só de A"), "nenhum dado de quem não trabalha em B");
  // acompanhamento salarial: salário para quem já o vê em B (herança do Financeiro); lotação dupla sem rateio = distribuição pendente, sem custo atribuído
  const ac = c.origens[0].acompanhamento.colaboradores;
  const dupla = ac.find((x) => x.nome.startsWith("Gestora"));
  assert.equal(dupla.presenca.distribuicaoPendente, true);
  assert.equal(dupla.presenca.fracaoBp, 0);
  assert.equal(ac.find((x) => x.nome.startsWith("Pessoa Lotada")).salarioContratualCentavos, 167500);
  assert.equal(ac.find((x) => x.nome.startsWith("Pessoa Lotada")).presenca.fracaoBp, 10000);
  // dados pessoais seguem mascarados (CPF/banco nunca vão nessa leitura)
  assert.ok(!/"documentoImpressao":"|"dadosBancarios":\{|"cpf":"/i.test(r.texto), "CPF e dados bancários não saem");
  assert.equal(await auditorias(), antes + 1, "a leitura fica auditada na sessão");
});

test("LP-2b sem Financeiro na unidade que CONSULTA: nada, mesmo com concessão na origem (a autorização é a da unidade consultada)", pular, async () => {
  const antes = await auditorias();
  const r = await get(`/colaboradores/de-outras-empresas?competencia=${COMP}`, { quem: V });
  assert.ok([401, 403].includes(r.status), `V não tem Financeiro em B: ${r.status} ${r.texto}`);
  assert.ok(!r.texto.includes("Pessoa Lotada em B"), "nada de A vaza");
  assert.equal(await auditorias(), antes, "nenhuma sessão de leitura foi aberta");
});

test("LP-3 perfil/ponto/jornada pela origem: só de quem tem lotação em B; origem inventada ou pessoa de A recusadas", pular, async () => {
  const ok = await get(`/colaboradores/ponto?colaborador=${pessoaDeB.id}&competencia=${COMP}&origem=${UNI_A}`, { quem: U });
  assert.equal(ok.status, 200, ok.texto);
  assert.equal(json(ok).colaborador.id, pessoaDeB.id);
  const fora = await get(`/colaboradores/ponto?colaborador=${pessoaSoDeA.id}&competencia=${COMP}&origem=${UNI_A}`, { quem: U });
  const perfil = await get(`/colaboradores/perfil?colaborador=${ceo.id}&competencia=${COMP}&origem=${UNI_A}`, { quem: U });
  assert.equal(perfil.status, 200, perfil.texto);
  assert.deepEqual([(json(perfil).pagamentos ?? []).length, (json(perfil).obrigacoes ?? []).length], [0, 0], "o financeiro da origem (pagamentos e obrigações) não aparece");
  assert.ok(perfil.texto.includes(ceo.id), "o perfil da pessoa de lotação dupla abre pela origem");
  assert.equal(fora.status, 404, "a pessoa só de A não abre por B");
  const inventada = await get(`/colaboradores/ponto?colaborador=${pessoaDeB.id}&competencia=${COMP}&origem=${UNI_C}`, { quem: U });
  assert.equal(inventada.status, 404, "origem que não tem gente lotada em B");
  const semOrigem = await get(`/colaboradores/ponto?colaborador=${pessoaDeB.id}&competencia=${COMP}`, { quem: U });
  assert.equal(semOrigem.status, 404, "sem a origem, B não encontra o cadastro de A");
  const jor = await get(`/colaboradores/jornada?colaborador=${pessoaSoDeA.id}&inicio=${COMP}-01&fim=${COMP}-30&origem=${UNI_A}`, { quem: U });
  assert.equal(jor.status, 404);
});

test("LP-4 sentido inverso: A consulta e não vê ninguém de B (B não tem gente lotada em A); isolamento preservado", pular, async () => {
  const r = await get(`/colaboradores/de-outras-empresas?competencia=${COMP}`, { org: ORG_A, uni: UNI_A });
  assert.equal(r.status, 200, r.texto);
  assert.deepEqual([json(r).origens.length, json(r).semAcesso], [0, 0]);
});

test("LP-5 MESMA lista em todas as telas: equipe, horas (adicionais), acompanhamento (gestão), benefícios e folha trazem quem trabalha em B e é de A, sem duplicar e sem vazar", pular, async () => {
  const esperados = ["Gestora das Duas Lojas Sintética", "Pessoa Lotada em B Sintética"];
  const nomesDe = (arr, k) => arr.map((x) => x[k]);
  const eq = json(await get(`/colaboradores?competencia=${COMP}`));
  const gest = json(await get(`/colaboradores/gestao?competencia=${COMP}`));
  const ad = json(await get(`/colaboradores/adicionais?competencia=${COMP}`));
  const ben = json(await get(`/colaboradores/beneficios?competencia=${COMP}`));
  const fol = json(await get(`/colaboradores/folha?competencia=${COMP}`));
  const naEquipe = eq.colaboradores.filter((x) => x.deOutraEmpresa).map((x) => x.nome).sort();
  assert.deepEqual(naEquipe, esperados, "equipe");
  assert.equal(eq.incluiOutrasEmpresas, true);
  assert.equal(new Set(eq.colaboradores.map((x) => x.id)).size, eq.colaboradores.length, "ninguém duplicado");
  const naGestao = gest.colaboradores.filter((x) => x.deOutraEmpresa).map((x) => x.nome).sort();
  for (const n of naGestao) assert.ok(esperados.includes(n), `gestão só traz quem trabalha em B: ${n}`);
  assert.ok(gest.colaboradores.every((x) => naEquipe.includes(x.nome) || !x.deOutraEmpresa), "o que a gestão mostra de outra empresa está na equipe");
  assert.equal(gest.totais.colaboradores, gest.colaboradores.length, "totais somam as mesmas linhas");
  for (const l of ad.linhas.filter((x) => x.deOutraEmpresa)) assert.ok(esperados.includes(l.nome));
  for (const l of ben.beneficios.filter((x) => x.deOutraEmpresa)) assert.ok(esperados.includes(l.nome));
  assert.ok(Array.isArray(fol.folhasDeOutrasEmpresas), "folha de outras empresas vem como resumo");
  for (const t of [eq, gest, ad, ben, fol]) assert.ok(!JSON.stringify(t).includes("Pessoa Só de A"), "nenhum dado de quem não trabalha em B");
  assert.ok(nomesDe(eq.colaboradores, "nome").length >= naEquipe.length);
});
