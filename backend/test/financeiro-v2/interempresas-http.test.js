// 10/12 — INTEREMPRESAS pela HTTP, de ponta a ponta no caminho EFETIVO de produção, num PostgreSQL REAL e isolado:
// rotas → adaptador da plataforma → concessões lidas como a pessoa → autoridade co-localizada → autorização vinculada (INTERCOMPANY).
// Confere: grava nas duas empresas ou em nenhuma; o movimento do extrato é consumido (nunca nova movimentação, nunca receita);
// diferença residual exige justificativa e não é ajustada; quem só tem acesso a uma empresa é recusado; valores só como texto.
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
  const b = await criarBancoDeTeste(ESCOPOS);
  const poolApp = await abrirPool(b.urlApp, { max: 6 });
  const poolAut = await abrirPool(b.urlAutoridade, { max: 3 });
  const dono = await abrirPool(b.urlAdmin, { max: 2 });
  const conceder = (org, uni, usuarioId, acoes) => dono.query(`with nova as (
      insert into fv2_concessao (id, organizacao_id, unidade_id, versao, criado_em, criado_por, atualizado_em, atualizado_por,
                                 chave_idempotencia, impressao, extras, usuario_id, acoes, situacao, concedido_por, justificativa)
      values (gen_random_uuid(), $1::uuid, $2::uuid, 1, now(), $4::uuid, now(), $4::uuid, 'concessao:' || $3, null, '{}'::jsonb,
              $3::uuid, $5::jsonb, 'ATIVA', $4::uuid, 'Fixture sintética do teste de interempresas.') returning *)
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
    for (const unidadeId of [null, e.unidadeId]) await alterarLiberacaoPostgres(poolAut, { organizacaoId: e.organizacaoId, unidadeId, ativa: true, atorContaId: ADMIN, justificativa: "Liberação sintética do teste de interempresas.", provaDeSegundoFator: prova });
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
  return { url: `http://127.0.0.1:${servidor.address().port}`, dono, repositorio, adaptador, deps, eventos, ns, TODAS };
}
before(async () => { if (!PULAR) amb = await montar(); });

async function post(caminho, corpo, { quem = D, org = ORG_A, uni = UNI_A, t = token(quem) } = {}) {
  const r = await fetch(`${amb.url}/fv2/acoes${caminho}`, { method: "POST", headers: { authorization: `Bearer ${t}`, "content-type": "application/json", "x-teste-sessao": JSON.stringify(sessao(quem, org, uni)) }, body: JSON.stringify(corpo) });
  return { status: r.status, corpo: await r.json() };
}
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

async function get(caminho, { quem = D, org = ORG_A, uni = UNI_A } = {}) {
  const r = await fetch(`${amb.url}/fv2/api${caminho}`, { headers: { authorization: `Bearer ${token(quem)}`, "x-teste-sessao": JSON.stringify(sessao(quem, org, uni)) } });
  return { status: r.status, corpo: await r.json() };
}
const ctxSemente = (org, uni) => ({ organizacaoId: org, unidadeId: uni, usuarioId: D.pessoa, permissoes: amb.TODAS });
let bancoB = null; let bancoA = null;
async function movimento(org, uni, sentido, valor, ext) {
  const c = ctxSemente(org, uni);
  if (org === ORG_B && !bancoB) bancoB = (await amb.ns.configurarContaFinanceira(c, { tipo: "BANCARIA", nome: "Banco Sintético B", instituicao: "Banco Teste" })).id;
  if (org === ORG_A && !bancoA) bancoA = (await amb.ns.configurarContaFinanceira(c, { tipo: "BANCARIA", nome: "Banco Sintético A", instituicao: "Banco Teste" })).id;
  const conta = org === ORG_B ? bancoB : bancoA;
  return (await amb.ns.registrarMovimentacao(c, { contaId: conta, dataEfetiva: "2026-10-17", sentido, valorCentavos: valor, natureza: sentido === "SAIDA" ? "PAGAMENTO" : "RECEBIMENTO", fonte: { sistema: "UNICRED", idExterno: ext } })).movimentacao.id;
}
const contar = async (tabela) => Number((await amb.dono.query(`select count(*) n from fv2_${tabela}`)).rows[0].n);
const posicao = async (movId) => { const r = (await amb.dono.query("select alocado_centavos a, coalesce((extras->>'entreEmpresasCentavos')::bigint, 0) e from fv2_movimentacao where id = $1", [movId])).rows[0]; return [Number(r.a), Number(r.e)]; };
const empresas = (papel, chave, outra = { outraOrganizacao: ORG_B, outraUnidade: UNI_B }) => ({ papel, ...outra, nomeEsta: "Loja Sintética A", nomeOutra: "Loja Sintética B", chave });

test("IH-1 A registra conta paga pela B com a saída do extrato da B: grava nas duas, consome a saída, sem movimentação nova; reenvio não duplica", pular, async () => {
  const conta = await contaExistente(ORG_A, UNI_A, 41000, "IH1");
  const saidaB = await movimento(ORG_B, UNI_B, "SAIDA", 41000, "IH1-S");
  const movs = await contar("movimentacao"); const lancs = await contar("lancamento");
  const corpo = { ...empresas("ESTA_DEVE", "interempresas:IH1:0001"), conta, valor: "410,00", dataPagamento: "2026-10-17", descricao: "Conta sintética paga pela B", saidaDoExtrato: saidaB };
  const r = await post("/interempresas/pagamento", corpo);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.deepEqual(await posicao(saidaB), [41000, 41000], "a saída da B fica consumida pela operação");
  const r2 = await post("/interempresas/pagamento", corpo);
  assert.equal(r2.status, 200, JSON.stringify(r2.corpo)); assert.equal(r2.corpo.repetido, true);
  assert.equal(await contar("movimentacao"), movs, "nenhuma movimentação bancária criada");
  assert.equal(await contar("lancamento"), lancs, "nenhum lançamento (despesa/receita) novo");
  const { rows } = await amb.dono.query("select organizacao_id::text o, extras->>'papel' p from fv2_intercompany where chave_idempotencia like '%IH1%' order by 1");
  assert.equal(rows.length, 2, JSON.stringify(rows));
  // a mesma saída não paga outra conta
  const outra = await contaExistente(ORG_A, UNI_A, 41000, "IH1b");
  const r3 = await post("/interempresas/pagamento", { ...corpo, conta: outra, chave: "interempresas:IH1:0002" });
  assert.notEqual(r3.status, 200, JSON.stringify(r3.corpo));
  const painelB = await get("/interempresas", { org: ORG_B, uni: UNI_B });
  assert.equal(painelB.status, 200, JSON.stringify(painelB.corpo));
  const livres = await get("/interempresas/movimentos-livres?sentido=SAIDA", { org: ORG_B, uni: UNI_B });
  assert.equal(livres.status, 200, JSON.stringify(livres.corpo));
  assert.ok(!JSON.stringify(livres.corpo).includes(saidaB), "a saída consumida não aparece como livre");
});

test("IH-2 ressarcimento recebido pela B com 10 centavos a mais: exige justificativa, não ajusta, não vira receita; painel mostra a divergência", pular, async () => {
  const conta = await contaExistente(ORG_A, UNI_A, 123452, "IH2");
  const p = await post("/interempresas/pagamento", { ...empresas("ESTA_DEVE", "interempresas:IH2:pag"), conta, valor: "1.234,52", dataPagamento: "2026-10-17", descricao: "Conta sintética IH2" });
  assert.equal(p.status, 200, JSON.stringify(p.corpo));
  const vinculo = p.corpo.vinculoId;
  const entradaB = await movimento(ORG_B, UNI_B, "ENTRADA", 123462, "IH2-E");
  const lancs = await contar("lancamento");
  const base = { papel: "ESTA_RECEBE", outraOrganizacao: ORG_A, outraUnidade: UNI_A, nomeEsta: "Loja Sintética B", nomeOutra: "Loja Sintética A",
    itens: [{ vinculo, valor: "1.234,52" }], total: "1.234,52", data: "2026-10-18", movimentoCredora: entradaB, chave: "interempresas:IH2:reemb" };
  const sem = await post("/interempresas/reembolso", base, { org: ORG_B, uni: UNI_B });
  assert.notEqual(sem.status, 200); assert.match(JSON.stringify(sem.corpo), /DIFERENCA_RESIDUAL|justific/i, JSON.stringify(sem.corpo));
  assert.deepEqual(await posicao(entradaB), [0, 0], "recusado: nada consumido");
  const com = await post("/interempresas/reembolso", { ...base, justificativaDiferenca: "Diferença de centavos sintética, a apurar com a outra empresa." }, { org: ORG_B, uni: UNI_B });
  assert.equal(com.status, 200, JSON.stringify(com.corpo));
  assert.deepEqual(await posicao(entradaB), [123452, 123452], "consome só o devido; a diferença fica visível no extrato");
  assert.equal(await contar("lancamento"), lancs, "ressarcimento não é receita nem faturamento");
  const painel = await get("/interempresas", { org: ORG_B, uni: UNI_B });
  assert.equal(painel.status, 200);
  assert.ok(painel.corpo.divergencias.some((d) => d.tipo === "DIFERENCA_RESIDUAL" && d.valorCentavos === 10 && d.ajustada === false), JSON.stringify(painel.corpo.divergencias));
  const dem = await get(`/interempresas/demonstrativo?contraparte=${UNI_A}`, { org: ORG_B, uni: UNI_B });
  assert.equal(dem.status, 200, JSON.stringify(dem.corpo));
});

test("IH-3 pessoa com acesso só à A: recusa e nada gravado em nenhuma empresa", pular, async () => {
  const conta = await contaExistente(ORG_A, UNI_A, 15000, "IH3");
  const antes = await contar("intercompany");
  const r = await post("/interempresas/pagamento", { ...empresas("ESTA_DEVE", "interempresas:IH3:0001"), conta, valor: "150,00", dataPagamento: "2026-10-17", descricao: "Conta sintética IH3" }, { quem: U });
  assert.equal(r.status, 403, JSON.stringify(r.corpo));
  assert.equal(await contar("intercompany"), antes);
});

test("IH-4 entrada inválida: valor numérico, campo desconhecido, a própria unidade como outra e papel inválido são recusados sem gravar", pular, async () => {
  const conta = await contaExistente(ORG_A, UNI_A, 10000, "IH4");
  const antes = await contar("intercompany");
  const ok = { ...empresas("ESTA_DEVE", "interempresas:IH4:0001"), conta, valor: "100,00", dataPagamento: "2026-10-17", descricao: "Conta sintética IH4" };
  for (const [corpo, esperado] of [[{ ...ok, valor: 10000 }, 400], [{ ...ok, extra: "x" }, 400], [{ ...ok, outraOrganizacao: ORG_A, outraUnidade: UNI_A }, 400], [{ ...ok, papel: "QUALQUER" }, 400]]) {
    const r = await post("/interempresas/pagamento", corpo);
    assert.equal(r.status, esperado, JSON.stringify(r.corpo));
  }
  assert.equal(await contar("intercompany"), antes);
});

test("IH-5 pagamento agrupado (2 contas, 1 saída da B) e ressarcimento em lote com os dois movimentos: tudo pela sessão vinculada, sem duplicar", pular, async () => {
  const c1 = await contaExistente(ORG_A, UNI_A, 7600, "IH5a"); const c2 = await contaExistente(ORG_A, UNI_A, 8400, "IH5b");
  const saidaB = await movimento(ORG_B, UNI_B, "SAIDA", 16000, "IH5-S");
  const g = await post("/interempresas/pagamento-agrupado", { ...empresas("ESTA_DEVE", "interempresas:IH5:grupo"), itens: [{ conta: c1, valor: "76,00" }, { conta: c2, valor: "84,00" }],
    total: "160,00", dataPagamento: "2026-10-17", descricao: "VR/VT sintético pago pela B", comprovante: "Comprovante sintético", saidaDoExtrato: saidaB });
  assert.equal(g.status, 200, JSON.stringify(g.corpo));
  assert.equal(g.corpo.saidaDoExtratoLigada, true);
  assert.deepEqual(await posicao(saidaB), [16000, 16000]);
  const g2 = await post("/interempresas/pagamento-agrupado", { ...empresas("ESTA_DEVE", "interempresas:IH5:grupo"), itens: [{ conta: c1, valor: "76,00" }, { conta: c2, valor: "84,00" }],
    total: "160,00", dataPagamento: "2026-10-17", descricao: "VR/VT sintético pago pela B", comprovante: "Comprovante sintético", saidaDoExtrato: saidaB });
  assert.equal(g2.status, 200, JSON.stringify(g2.corpo)); assert.deepEqual(await posicao(saidaB), [16000, 16000], "reenvio não consome de novo");
  const saidaA = await movimento(ORG_A, UNI_A, "SAIDA", 16000, "IH5-SA");
  const entradaB = await movimento(ORG_B, UNI_B, "ENTRADA", 16000, "IH5-EB");
  const r = await post("/interempresas/reembolso", { ...empresas("ESTA_DEVOLVE", "interempresas:IH5:reemb"), itens: g.corpo.vinculos.map((v) => ({ vinculo: v.vinculoId, valor: v.valorCentavos === 7600 ? "76,00" : "84,00" })),
    total: "160,00", data: "2026-10-20", movimentoDevedora: saidaA, movimentoCredora: entradaB });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.deepEqual(await posicao(saidaA), [16000, 16000]); assert.deepEqual(await posicao(entradaB), [16000, 16000]);
  const painel = await get("/interempresas");
  const saldo = painel.corpo.porEmpresa.find((e) => e.contraparteUnidadeId === UNI_B);
  assert.ok(saldo, JSON.stringify(painel.corpo.porEmpresa));
});

test("IH-6 a sessão vinculada de uma chave não registra item de outra chave (banco recusa); nada gravado", pular, async () => {
  const conta = await contaExistente(ORG_A, UNI_A, 5000, "IH6");
  const antes = await contar("intercompany");
  const autorizar = criarAutorizacaoVinculada({ obter: amb.deps });
  const id = { tokenDeAcesso: token(D), sessao: sessao(D, ORG_A, UNI_A), contaPessoal: true, finalidade: "OPERACAO" };
  await assert.rejects(comIdentidadeDaRequisicao(id, async () => {
    const c = await amb.adaptador.contexto(id.sessao);
    const v = await autorizar(id.sessao, id.tokenDeAcesso, c)({ organizacaoId: ORG_B, unidadeId: UNI_B, chave: "interempresas:IH6:X" });
    return v.executar(() => v.nucleo.registrarPagamentoPorOutraEmpresa(c.contexto, v.ctx, { obrigacaoId: conta, valorCentavos: 5000, dataPagamento: "2026-10-17", descricao: "Sintético", nomeDevedora: "A", nomeCredora: "B", chave: "interempresas:IH6:Y" }));
  }));
  assert.equal(await contar("intercompany"), antes);
});

test("IH-7 formas da tela: contas marcadas pelo saldo, ressarcimento parcial de um vínculo e painel com contas abertas, livres e demonstrativo", pular, async () => {
  const c1 = await contaExistente(ORG_A, UNI_A, 3000, "IH7a"); const c2 = await contaExistente(ORG_A, UNI_A, 4500, "IH7b");
  const painel0 = await get("/interempresas");
  assert.equal(painel0.status, 200, JSON.stringify(painel0.corpo));
  const abertas = painel0.corpo.contasAbertas.map((t) => t.id);
  assert.ok(abertas.includes(c1) && abertas.includes(c2), "as contas em aberto desta empresa aparecem para marcar");
  assert.ok(Array.isArray(painel0.corpo.saidasLivres) && Array.isArray(painel0.corpo.entradasLivres) && painel0.corpo.demonstrativo?.linhas);
  const g = await post("/interempresas/pagamento-agrupado", { ...empresas("ESTA_DEVE", "interempresas:IH7:grupo"), contasMarcadas: `${c1}:3000,${c2}:4500`, total: "75,00", dataPagamento: "2026-10-17", descricao: "Grupo sintético IH7" });
  assert.equal(g.status, 200, JSON.stringify(g.corpo));
  const errado = await post("/interempresas/pagamento-agrupado", { ...empresas("ESTA_DEVE", "interempresas:IH7:grupo2"), contasMarcadas: `${c1}:3000`, total: "75,00", dataPagamento: "2026-10-17", descricao: "Total que não fecha" });
  assert.notEqual(errado.status, 200, "total do banco diferente da soma: recusado");
  const v = g.corpo.vinculos.find((x) => x.obrigacaoId === c2).vinculoId;
  const p = await post("/interempresas/reembolso", { ...empresas("ESTA_DEVOLVE", "interempresas:IH7:parcial"), vinculo: v, valor: "20,00", data: "2026-10-21" });
  assert.equal(p.status, 200, JSON.stringify(p.corpo));
  const ambos = await post("/interempresas/reembolso", { ...empresas("ESTA_DEVOLVE", "interempresas:IH7:ambos"), vinculo: v, valor: "1,00", vinculosMarcados: `${v}:2500`, data: "2026-10-21" });
  assert.equal(ambos.status, 400, "duas formas no mesmo pedido: recusado");
  const painel = await get("/interempresas");
  const item = painel.corpo.itens.find((i) => i.vinculoId === v);
  assert.deepEqual([item.reembolsadoCentavos, item.saldoCentavos, item.situacao], [2000, 2500, "PARCIAL"]);
  assert.ok(!painel.corpo.contasAbertas.some((t) => t.id === c1 || t.id === c2), "as contas quitadas pela outra empresa saem da lista");
});
