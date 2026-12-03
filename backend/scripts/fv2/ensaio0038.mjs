// ENSAIO EXECUTÁVEL DA 0038 — PostgreSQL ISOLADO. Duas bases de código sobre o MESMO banco: MAIN (o que está publicado) e
// CANDIDATA (#294 ou a integração #294+#295). Dados 100% sintéticos. Só usa o cluster local do ambiente.json de FV2_PG_DIR.
//
// Pré-requisito: o banco-modelo do cluster é o de PRODUÇÃO (migrações até a 0037) — crie-o com o checkout da main:
//   (na main)      FV2_PG_DIR=<pasta> FV2_PG_PORTA=<porta> node scripts/fv2-banco-teste.mjs iniciar
// Execução (de qualquer pasta):
//   FV2_PG_DIR=<pasta> MAIN=<checkout-da-main>/backend CAND=<checkout-candidato>/backend node <CAND>/scripts/fv2/ensaio0038.mjs
// Cenários: (1) main → 0038 → main → candidata (usuário antigo e novo) → main de novo → reversão RECUSA com dados;
//           (2) 0038 sem uso → reversão → schema idêntico ao da 0037 → main → reaplicar; (3) candidata SEM a 0038.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";

const [MAIN, CAND] = [process.env.MAIN, process.env.CAND];
if (!MAIN || !CAND || !process.env.FV2_PG_DIR) { console.error("uso: FV2_PG_DIR=<cluster> MAIN=<main>/backend CAND=<candidata>/backend node ensaio0038.mjs"); process.exit(2); }
const PG_DIR = process.env.FV2_PG_DIR;
const pg = createRequire(`${CAND}/package.json`)("pg");
const amb = JSON.parse(readFileSync(`${PG_DIR}/ambiente.json`, "utf8"));
const url = (base, banco) => { const u = new URL(base); u.pathname = `/${banco}`; return u.toString(); };
const imp = (base, rel) => import(`file:///${base}/${rel}`);
const log = (...a) => console.log(...a);
const resultados = [];
const etapa = async (nome, fn) => {
  try { const r = await fn(); resultados.push({ etapa: nome, ok: true, ...(r ? { obs: r } : {}) }); log(`OK   ${nome}${r ? ` — ${typeof r === "string" ? r : JSON.stringify(r)}` : ""}`); return r; }
  catch (e) { resultados.push({ etapa: nome, ok: false, erro: e?.message }); log(`FAIL ${nome} — ${e?.stack ?? e}`); return undefined; }
};

const ORG = "aaaaaaaa-0000-4000-8000-000000000001", UNI = "aaaaaaaa-0000-4000-8000-0000000000a1";
const U_ANTIGO = "cccccccc-0000-4000-8000-000000000001"; // usuário provisionado ANTES da 0038 (concessão sem a ação nova)
const U_NOVO = "cccccccc-0000-4000-8000-000000000003";   // usuário concedido DEPOIS da 0038 (com conferir_caixa_fisico)
const pools = [];
const abrir = (u, max = 4) => { const p = new pg.Pool({ connectionString: u, max }); pools.push(p); return p; };
const adm = abrir(amb.urlAdmin, 2);

async function novoBanco({ com0038 = false } = {}) {
  const banco = `fv2_teste_c38_${randomBytes(5).toString("hex")}`;
  await adm.query(`create database ${banco} template ${amb.bancoModelo}`);
  await adm.query(`comment on database ${banco} is 'FV2_ISOLADO_TESTE:${amb.marcador}'`);
  await adm.query(`alter database ${banco} set search_path = financeiro_v2, pg_catalog`);
  const dono = abrir(url(amb.urlAdmin, banco), 1);
  await dono.query("insert into fv2_escopo (organizacao_id, unidade_id, rotulo) values ($1, $2, 'Escopo sintético')", [ORG, UNI]);
  if (com0038) await aplicar0038(dono);
  return { banco, dono, app: abrir(url(amb.urlApp, banco)), autoridade: abrir(url(amb.urlAutoridade, banco)) };
}
async function aplicar0038(dono) {
  const sql = readFileSync(`${CAND}/../database/financeiro-v2/migracoes/0038_caixa_fisico_envelopes_cofre.sql`, "utf8");
  const c = await dono.connect();
  try { await c.query("begin"); await c.query("set local search_path = financeiro_v2"); await c.query(sql); await c.query("commit"); }
  catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
}
/** Concessão como a autoridade de produção faria no provisionamento inicial (fixture: grava pelo dono, com histórico). */
async function conceder(b, usuario, acoes) {
  await b.dono.query(`with nova as (insert into fv2_concessao (id, organizacao_id, unidade_id, versao, criado_em, criado_por, atualizado_em, atualizado_por,
      chave_idempotencia, impressao, extras, usuario_id, acoes, situacao, concedido_por, justificativa)
      values (gen_random_uuid(), $1::uuid, $2::uuid, 1, now(), $4::uuid, now(), $4::uuid, 'concessao:' || $3, null, '{}', $3::uuid, $5::jsonb, 'ATIVA', $4::uuid, 'Fixture do ensaio 0038.') returning *)
    insert into fv2_historico (id, organizacao_id, unidade_id, registro_tipo, registro_id, evento, antes, depois, justificativa, usuario_id, em)
    select gen_random_uuid(), organizacao_id, unidade_id, 'CONCESSAO', id, 'CRIACAO', null, jsonb_build_object('versao', 1, 'acoes', acoes, 'situacao', situacao), justificativa, concedido_por, now() from nova`,
  [ORG, UNI, usuario, "f1f1f1f1-0000-4000-8000-0000000000f1", JSON.stringify([...acoes].sort())]);
}
async function nucleoDe(base, b, relogio) {
  const fv2 = await imp(base, "src/modules/financeiro-v2/index.js");
  const sessoes = {
    emitir: async (e) => (await b.autoridade.query("select fv2_abrir_sessao($1::uuid, $2::uuid, $3::uuid, 3600, 'ensaio') as t", [e.usuarioId, e.organizacaoId, e.unidadeId])).rows[0].t,
    emitirProvisionamento: async () => { throw new Error("fora do ensaio"); },
  };
  const repositorio = fv2.criarRepositorioPostgres({ pool: b.app, sessoes });
  const n = fv2.criarNucleoFinanceiro({ repositorio, escoposAutorizados: [{ organizacaoId: ORG, unidadeId: UNI }], relogio: relogio ?? (() => new Date("2026-11-25T15:00:00Z")), cofre: fv2.criarCofreMemoria() });
  const { ESCRITAS } = await imp(base, "src/modules/fv2-integracao/escritas.js");
  const { CONSULTAS } = await imp(base, "src/modules/fv2-integracao/consultas.js");
  return { n, ACAO: fv2.ACAO, W: (k, corpo, c) => ESCRITAS[k].fazer(n, c, corpo), Q: (k, q, c) => CONSULTAS[k](n, c, q) };
}
const ctxDe = (ACAO, usuarioId) => ({ organizacaoId: ORG, unidadeId: UNI, usuarioId, permissoes: Object.values(ACAO) });

const { xlsx, faturamentoSaiposPdf } = await imp(CAND, "test/financeiro-v2/helpers/formatos.js");
const CAB = ["Vencimento", "Emissão", "Pagamento", "Conta", "Método de Pagamento", "Categoria", "Valor", "Pago", "Fornecedor", "Descrição"];
const planilha = (linhas) => Buffer.from(xlsx([{ nome: "Financeiro 01Nov-30Nov", linhas: [CAB, ...linhas] }])).toString("base64");
const retirada = (dia, valor) => [`${dia}/11/2026`, `${dia}/11/2026`, `${dia}/11/2026`, "Cofre", null, "Frente de Caixa", valor, "Sim", null, "Retirada de Frente de Caixa"];
const b64 = (bytes) => Buffer.from(bytes).toString("base64");

async function importarFaturamento(x, c, dias, periodo) {
  const r = await x.W("/importacao/receber", { tipoRelatorio: "SAIPOS_FATURAMENTO_POR_DIA", ...periodo, arquivoBase64: b64(faturamentoSaiposPdf(dias)), nomeArquivo: "faturamento.pdf" }, c);
  const conf = await x.W("/importacao/confirmar", { importacao: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: "Ensaio sintético." }, c);
  await x.n.gerarPropostas(c, { importacaoId: r.importacao.id });
  for (const p of await x.n.listarPropostas(c, { operacao: "VENDA_AGREGADA" })) if (p.situacao === "PENDENTE" || p.situacao === "PROPOSTA") { await x.n.aprovarProposta(c, { propostaId: p.id }); await x.n.aplicarProposta(c, { propostaId: p.id }); }
  return conf;
}
async function importarRetiradas(x, c, linhas, periodo = { periodoInicio: "2026-11-01", periodoFim: "2026-11-24" }) {
  const r = await x.W("/importacao/receber", { tipoRelatorio: "SAIPOS_MOVIMENTOS_CAIXA", ...periodo, arquivoBase64: planilha(linhas), nomeArquivo: "retiradas.xlsx" }, c);
  return x.W("/importacao/confirmar", { importacao: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: "Ensaio sintético." }, c);
}
const linhasDre = (d) => Object.fromEntries((d.linhas ?? []).map((l) => [l.codigo, l.valorCentavos]));
const tabelas = async (b) => (await b.dono.query("select count(*)::int n from information_schema.tables where table_schema='financeiro_v2'")).rows[0].n;
const restricao = async (b) => (await b.dono.query("select pg_get_constraintdef(oid) d from pg_constraint where conname='fv2_concessao_acoes_lista'")).rows[0].d;
const funcaoTipo = async (b) => (await b.dono.query("select pg_get_functiondef('financeiro_v2.fv2_tabela_do_tipo(text)'::regprocedure) d")).rows[0].d;

// ===================================================================================== CENÁRIO 1: caminho feliz completo
log("\n=== Cenário 1: main → 0038 → main → candidata → main → reversão recusada ===");
const b1 = await novoBanco();
const mainA = await nucleoDe(MAIN, b1);
await conceder(b1, U_ANTIGO, Object.values(mainA.ACAO));
const cA = ctxDe(mainA.ACAO, U_ANTIGO);
let dreAntes;
await etapa("1.1 schema do banco = produção (45 tabelas, sem a ação nova)", async () => { assert.equal(await tabelas(b1), 45); assert.ok(!(await restricao(b1)).includes("conferir_caixa_fisico")); });
await etapa("1.2 MAIN antes da 0038: configurar unidade, plano, faturamento SAIPOS, conta a pagar, retiradas (metodologia antiga)", async () => {
  await mainA.W("/configuracoes/unidade", { nomeExibicao: "Loja sintética", fundoFixoCaixa: "106,00", justificativa: "Ensaio." }, cA);
  await mainA.n.implantarPlanoDeContas(cA, { modelo: "ACAITERIA" });
  await importarFaturamento(mainA, cA, [{ data: "02/11/2026", valor: 185000, desconto: 7400 }, { data: "03/11/2026", valor: 99000, desconto: 0 }], { periodoInicio: "2026-11-02", periodoFim: "2026-11-03" });
  const f = await mainA.n.registrarContraparte(cA, { tipo: "FORNECEDOR", nome: "Fornecedor sintético" });
  await mainA.n.registrarObrigacao(cA, { contraparteId: f.id, valorOriginalCentavos: 30000, categoria: "INSUMOS", descricao: "Insumos (ensaio)", competencia: "2026-11", dataEmissao: "2026-11-05", vencimento: "2026-11-20" });
  const r = await importarRetiradas(mainA, cA, [retirada("19", 150), retirada("19", 15)]);
  dreAntes = linhasDre(await mainA.Q("/dre", { competencia: "2026-11" }, cA));
  return { retiradas: r.retiradasLancadasComoPagas, lancadas: r.retiradasLancadasComoPagas?.lancadas, bruto: dreAntes.FATURAMENTO_BRUTO_PROPRIO, resultado: dreAntes.RESULTADO_GERENCIAL };
});
await etapa("1.3 aplicar a 0038 (dono, uma transação)", async () => { await aplicar0038(b1.dono); assert.equal(await tabelas(b1), 48); return "48 tabelas"; });
await etapa("1.4 MAIN depois da 0038: mesma DRE; nova importação, conta a pagar e consultas principais funcionam", async () => {
  assert.deepEqual(linhasDre(await mainA.Q("/dre", { competencia: "2026-11" }, cA)), dreAntes);
  await importarFaturamento(mainA, cA, [{ data: "04/11/2026", valor: 50000, desconto: 0 }], { periodoInicio: "2026-11-04", periodoFim: "2026-11-04" });
  const ok = [];
  for (const k of ["/visao-geral", "/dre", "/contas-a-pagar", "/movimentos-caixa", "/importacoes", "/conferencias", "/pendencias"]) {
    if (!mainA.Q) break;
    try { await mainA.Q(k, { competencia: "2026-11", periodoInicio: "2026-11-01", periodoFim: "2026-11-30" }, cA); ok.push(k); } catch (e) { if (!/is not a function/.test(e.message)) throw new Error(`${k}: ${e.message}`); }
  }
  return `consultas ok: ${ok.join(" ")}`;
});
const cand = await nucleoDe(CAND, b1, () => new Date("2026-12-03T15:00:00Z"));
await conceder(b1, U_NOVO, Object.values(cand.ACAO));
const cAntigo = ctxDe(cand.ACAO, U_ANTIGO), cNovo = ctxDe(cand.ACAO, U_NOVO);
let dreCand;
await etapa("1.5 CANDIDATA lê os dados gravados pela main: DRE com os mesmos valores (+ integridade/resumo)", async () => {
  const d = await cand.Q("/dre", { competencia: "2026-11" }, cAntigo);
  dreCand = linhasDre(d);
  const dreMain = linhasDre(await mainA.Q("/dre", { competencia: "2026-11" }, cA));
  assert.deepEqual(dreCand, dreMain);
  assert.ok(d.integridade && d.resumo);
  return { estado: d.integridade.estado, revisar: d.integridade.contagem.REVISAR };
});
await etapa("1.6 usuário antigo (concessão sem a ação nova) NÃO confere envelope; usuário com a ação nova confere", async () => {
  await cand.n.definirFundoFixo(cAntigo, { valorCentavos: 10600, vigenteDesde: "2026-11-01", justificativa: "Fundo fixo (ensaio)." });
  await cand.n.registrarFechamentoManual(cAntigo, { data: "2026-12-01", caixa: "90000001", dinheiro: { informadoCentavos: 25400 } });
  const re = await cand.n.registrarEnvelopeDoFechamento(cAntigo, { data: "2026-12-01", caixa: "90000001" }); const envelope = re.envelope ?? re;
  let recusa = null;
  try { await cand.n.conferirEnvelope(cAntigo, { envelopeId: envelope.id, valorConferidoCentavos: envelope.declaradoCentavos }); } catch (e) { recusa = e.codigo ?? e.message; }
  assert.ok(recusa, "a ação nova precisa de concessão explícita");
  await cand.n.conferirEnvelope(cNovo, { envelopeId: envelope.id, valorConferidoCentavos: envelope.declaradoCentavos });
  const dep = await cand.n.registrarDeposito(cNovo, { chave: "dep-ensaio-0001", data: "2026-12-02", valorCentavos: envelope.declaradoCentavos, envelopeIds: [envelope.id] });
  return { recusaAntigo: recusa, envelope: envelope.declaradoCentavos, deposito: dep.movimento.situacao };
});
await etapa("1.7 CANDIDATA importa retiradas de dez: viram SANGRIAS pendentes (nenhuma despesa); reimportar não duplica", async () => {
  const p = { periodoInicio: "2026-12-01", periodoFim: "2026-12-02" };
  const lin = [[`01/12/2026`, `01/12/2026`, `01/12/2026`, "Cofre", null, "Frente de Caixa", 40, "Sim", null, "Retirada de Frente de Caixa"]];
  const r1 = await importarRetiradas(cand, cAntigo, lin, p);
  const r2 = await importarRetiradas(cand, cAntigo, lin, p).catch((e) => ({ erro: e.message }));
  const cf = await cand.n.consultarCaixaFisico(cAntigo, { periodoInicio: "2026-12-01", periodoFim: "2026-12-02" });
  if (r1.retiradasLancadasComoPagas.situacao !== "SANGRIAS_PENDENTES") throw new Error(JSON.stringify(r1.retiradasLancadasComoPagas));
  assert.equal(r1.retiradasLancadasComoPagas.lancadas, 0);
  return { r1: r1.retiradasLancadasComoPagas.registradas, r2: r2.retiradasLancadasComoPagas?.repetidas ?? r2.erro, sangriasNoCalendario: cf.dias.map((d) => d.sangriasCentavos) };
});
await etapa("1.7b classificar sangria: usuário antigo recusado pelo BANCO (mesmo com a aplicação deixando); com a ação nova, classifica; rota de recuperação é idempotente", async () => {
  const cf = await cand.n.consultarCaixaFisico(cNovo, { periodoInicio: "2026-12-01", periodoFim: "2026-12-01" });
  const s = (cf.sangrias ?? cf.dias?.[0]?.sangrias ?? []).find?.((x) => x.destino === "SANGRIA_DESTINO_NAO_IDENTIFICADO");
  const lista = s ? [s] : (await b1.dono.query("select id from fv2_sangria_caixa where destino = 'SANGRIA_DESTINO_NAO_IDENTIFICADO' limit 1")).rows;
  const sid = lista[0].id;
  let recusa = null;
  try { await cand.n.classificarSangria(cAntigo, { sangriaId: sid, destino: "RETIRADA_PATRIMONIAL", justificativa: "Ensaio: retirada do sócio." }); } catch (e) { recusa = e.codigo ?? e.message; }
  if (!recusa) throw new Error("usuário sem conferir_caixa_fisico classificou");
  await cand.n.classificarSangria(cNovo, { sangriaId: sid, destino: "RETIRADA_PATRIMONIAL", justificativa: "Ensaio: retirada do sócio." });
  const imp = (await b1.dono.query("select id from fv2_importacao where tipo_relatorio = 'SAIPOS_MOVIMENTOS_CAIXA' order by seq desc limit 1")).rows[0];
  const rec = await cand.W("/caixa-fisico/sangrias-do-relatorio", { importacao: imp.id }, cAntigo);
  return { recusaAntigo: recusa, recuperacao: { registradas: rec.registradas, repetidas: rec.repetidas } };
});
await etapa("1.8 MAIN depois de dados nas tabelas novas: DRE de nov inalterada, consultas e escrita seguem", async () => {
  const d = linhasDre(await mainA.Q("/dre", { competencia: "2026-11" }, cA));
  assert.deepEqual(d, dreCand);
  await mainA.Q("/dre", { competencia: "2026-12" }, cA);
  await mainA.Q("/visao-geral", { competencia: "2026-12" }, cA);
  await mainA.Q("/movimentos-caixa", { periodoInicio: "2026-12-01", periodoFim: "2026-12-31" }, cA);
  const f = await mainA.n.registrarContraparte(cA, { tipo: "FORNECEDOR", nome: "Fornecedor sintético 2" });
  await mainA.n.registrarObrigacao(cA, { contraparteId: f.id, valorOriginalCentavos: 1000, categoria: "INSUMOS", descricao: "Depois da 0038", competencia: "2026-12", dataEmissao: "2026-12-02", vencimento: "2026-12-10" });
  return "rollback de CÓDIGO (voltar ao deploy da main) é seguro com dados novos";
});
await etapa("1.9 reversão da 0038 RECUSA com dados nas tabelas novas (nada é apagado)", async () => {
  const { reversaoDa0038 } = await imp(CAND, "scripts/fv2/reversao0038.mjs");
  const c = await b1.dono.connect();
  try { await c.query("begin"); await assert.rejects(c.query(reversaoDa0038()), /nada foi feito/); } finally { await c.query("rollback"); c.release(); }
  assert.equal(await tabelas(b1), 48);
  const n = (await b1.dono.query("select (select count(*) from fv2_envelope_caixa)::int e, (select count(*) from fv2_sangria_caixa)::int s, (select count(*) from fv2_movimento_cofre)::int m")).rows[0];
  return n;
});

// ===================================================================================== CENÁRIO 2: reversão limpa
log("\n=== Cenário 2: 0038 aplicada sem uso → reversão → schema idêntico ao da 0037 → main funciona ===");
const b2 = await novoBanco();
const r37 = await restricao(b2), f37 = await funcaoTipo(b2);
await aplicar0038(b2.dono);
const main2 = await nucleoDe(MAIN, b2);
await conceder(b2, U_ANTIGO, Object.values(main2.ACAO));
const c2 = ctxDe(main2.ACAO, U_ANTIGO);
await etapa("2.1 candidata só lê (sem dado de caixa físico); reversão aplicada", async () => {
  const cd = await nucleoDe(CAND, b2);
  await cd.Q("/visao-geral", { competencia: "2026-11" }, ctxDe(cd.ACAO, U_ANTIGO));
  const { reversaoDa0038 } = await imp(CAND, "scripts/fv2/reversao0038.mjs");
  const c = await b2.dono.connect();
  try { await c.query("begin"); await c.query(reversaoDa0038()); await c.query("commit"); } finally { c.release(); }
  assert.equal(await tabelas(b2), 45);
  assert.equal(await restricao(b2), r37, "restrição de ações idêntica à da 0037");
  assert.equal(await funcaoTipo(b2), f37, "fv2_tabela_do_tipo idêntica à anterior");
  return "45 tabelas; restrição e função idênticas";
});
await etapa("2.2 MAIN depois da reversão: escrita e leitura normais", async () => {
  await main2.n.implantarPlanoDeContas(c2, { modelo: "ACAITERIA" });
  await importarFaturamento(main2, c2, [{ data: "02/11/2026", valor: 10000, desconto: 0 }], { periodoInicio: "2026-11-02", periodoFim: "2026-11-02" });
  return linhasDre(await main2.Q("/dre", { competencia: "2026-11" }, c2)).FATURAMENTO_BRUTO_PROPRIO;
});
await etapa("2.3 reaplicar a 0038 depois da reversão (ida-volta-ida)", async () => { await aplicar0038(b2.dono); assert.equal(await tabelas(b2), 48); });

// ===================================================================================== CENÁRIO 3: código novo ANTES da migração
log("\n=== Cenário 3: CANDIDATA publicada SEM a 0038 (ordem errada) ===");
const b3 = await novoBanco();
const cd3 = await nucleoDe(CAND, b3);
await conceder(b3, U_ANTIGO, Object.values(cd3.ACAO).filter((a) => a !== "financeiro_v2.conferir_caixa_fisico"));
const c3 = ctxDe(cd3.ACAO, U_ANTIGO);
await etapa("3.1 telas existentes da candidata sem a 0038 (visão geral, DRE, evolução)", async () => {
  await cd3.n.implantarPlanoDeContas(c3, { modelo: "ACAITERIA" });
  const out = {};
  for (const k of ["/visao-geral", "/dre", "/evolucao"]) { try { await cd3.Q(k, { competencia: "2026-11" }, c3); out[k] = "ok"; } catch (e) { out[k] = e.message.slice(0, 90); } }
  return out;
});
await etapa("3.2 importar retiradas SEM a 0038: o que acontece com as sangrias", async () => {
  try {
    const r = await importarRetiradas(cd3, c3, [retirada("19", 150)]);
    return { confirmada: r.importacao?.situacao ?? r.situacao, sangrias: r.retiradasLancadasComoPagas };
  } catch (e) { return { recusada: e.message.slice(0, 160) }; }
});

log("\n=== RESUMO ===");
for (const r of resultados) log(`${r.ok ? "OK  " : "FAIL"} ${r.etapa}${r.erro ? ` — ${r.erro}` : ""}`);
for (const p of pools) await p.end().catch(() => {});
const limp = new pg.Client({ connectionString: amb.urlAdmin }); await limp.connect();
for (const b of [b1, b2, b3]) await limp.query(`drop database if exists ${b.banco} with (force)`).catch((e) => log("não apagado", b.banco, e.message));
await limp.end();
process.exit(resultados.every((r) => r.ok) ? 0 : 1);
