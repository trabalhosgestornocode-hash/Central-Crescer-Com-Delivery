// 30/11 — Conferência documental + liberação de pagamento de entregador pela identidade técnica, mediante autorização individual do gestor.
// Tudo sintético. Nasce desligada; qualquer divergência bloqueia; nunca paga nem baixa.
import { test } from "node:test";
import assert from "node:assert/strict";
import { criarLiberacaoAutonoma } from "../../src/modules/mova-financeiro/aplicacao/liberacaoAutonoma.js";
import { avaliarLiberacao, BLOQUEIO } from "../../src/modules/mova-financeiro/dominio/autorizacaoLiberacao.js";
import { criarArmazenamentoMemoria } from "../../src/modules/mova-financeiro/infra/memoria.js";

const ORG = "eeeeeeee-0000-4000-8000-0000000000f1";
const ALFA = "eeeeeeee-0000-4000-8000-0000000000a1";
const BETA = "eeeeeeee-0000-4000-8000-0000000000b1";
const AGORA = new Date("2026-11-30T20:00:00Z");
const SHA = "a".repeat(64);
const FECH = (x = {}) => ({ semanaInicio: "2026-11-23", semanaFim: "2026-11-29", valorCentavos: 70000, entregas: 92, situacaoDocumental: "NF_RECEBIDA", situacaoPagamento: "A_VENCER", duplicidade: null, entregador: { chave: "ent-sint", nome: "Entregador Sintético" }, notaVigente: { documentoId: "doc-1", valorCentavos: x.valorCentavos ?? 70000 }, ...x });

async function montar({ falhaAuditoria = null, habilitada = true, fechamento = FECH(), nota = {}, notasExtras = [], auth = {}, executor = null } = {}) {
  const a = criarArmazenamentoMemoria({ relogio: () => AGORA });
  const { nota: n } = await a.notasEntregador.registrar({ organizacaoId: ORG, unidadeId: ALFA, entregador: "ent-sint", semanaInicio: "2026-11-23", sha256: SHA, eventoId: "ev" });
  await a.notasEntregador.registrarLeitura(n.id, { leitura: { competencia: "2026-11", valorCentavos: 70000, motivos: [], ...nota.leitura }, conferencia: nota.conferencia ?? "CONFERE" });
  await a.notasEntregador.concluir(n.id, { estado: "ANEXADA", documentoId: "doc-1" });
  for (const sha of notasExtras) { const r = await a.notasEntregador.registrar({ organizacaoId: ORG, unidadeId: ALFA, entregador: "ent-sint", semanaInicio: "2026-11-23", sha256: sha.repeat(64), eventoId: `e${sha}` }); await a.notasEntregador.concluir(r.nota.id, { estado: "ANEXADA", documentoId: "doc-x" }); }
  const criada = await a.autorizacoesLiberacao.criar({ organizacaoId: ORG, unidadeId: ALFA, entregador: "ent-sint", semanaInicio: "2026-11-23", notasSha256: [SHA], valorMaximoCentavos: 75000,
    autorizadaPor: "gestor-sint", justificativa: "Autorização expressa para regularizar a semana", validaAte: "2026-12-01T00:00:00Z", ...auth });
  const chamadas = [];
  const ex = executor ?? { async chamar(op, esc, args) { chamadas.push({ op, esc, args }); return {}; } };
  const estado = { fechamento };
  const a0 = a;
  const aud = falhaAuditoria ? { ...a.auditoria, registrar: async (e) => { if (e.acao === falhaAuditoria) throw Object.assign(new Error("x"), { code: "AUDITORIA_INDISPONIVEL" }); return a.auditoria.registrar(e); } } : a.auditoria;
  const lib = criarLiberacaoAutonoma({ armazenamento: { ...a, auditoria: aud }, executor: ex, lerFechamento: async (e) => (e.unidadeId === ALFA ? estado.fechamento : null), relogio: () => AGORA, habilitada });
  return { a, lib, chamadas, criada, estado, AGORA };
}
const acoes = async (a) => (await a.auditoria.listar()).map((x) => x.acao);

test("L1 nasce DESLIGADA: nada acontece e o executor nunca é chamado", async () => {
  const s = await montar({ habilitada: false });
  const r = await s.lib.executar(s.criada.id);
  assert.deepEqual([r.decisao, r.bloqueios], ["BLOQUEADO", ["FUNCIONALIDADE_DESABILITADA"]]);
  assert.equal(s.chamadas.length, 0);
});

test("L2 caminho feliz: confere e libera pela identidade técnica, registra a origem da autorização, consome a autorização", async () => {
  const s = await montar();
  const r = await s.lib.executar(s.criada.id);
  assert.equal(r.decisao, "EXECUTADO");
  assert.deepEqual(s.chamadas.map((c) => c.op), ["conferirNotaDoEntregador", "liberarPagamentoDoEntregador"]);
  for (const c of s.chamadas) { assert.match(c.args.justificativa, /AUTOMATIZADAS pelo MOVA/); assert.match(c.args.justificativa, /gestor-sint/); assert.deepEqual(c.esc, { organizacaoId: ORG, unidadeId: ALFA }); }
  assert.ok(!s.chamadas.some((c) => /pagar|baixa|pix/i.test(c.op)), "nunca paga, baixa nem Pix");
  assert.equal((await s.a.autorizacoesLiberacao.obter(s.criada.id)).estado, "CONSUMIDA");
  const au = await acoes(s.a);
  for (const x of ["NOTA_ENTREGADOR_CONFERIDA_AUTOMATIZADA", "PAGAMENTO_LIBERADO_AUTOMATIZADO"]) assert.ok(au.includes(x), x);
});

test("L3 idempotente: segunda execução devolve o resultado anterior e não chama o Financeiro de novo", async () => {
  const s = await montar();
  await s.lib.executar(s.criada.id);
  const r2 = await s.lib.executar(s.criada.id);
  assert.equal(r2.decisao, "JA_EXECUTADA");
  assert.equal(s.chamadas.length, 2);
});

test("L4 qualquer divergência BLOQUEIA (nada é chamado) e fica auditada", async () => {
  const casos = [
    ["pagamento já liberado", { fechamento: FECH({ situacaoDocumental: "LIBERADO_PAGAMENTO" }) }, BLOQUEIO.JA_LIBERADO],
    ["pagamento já pago", { fechamento: FECH({ situacaoPagamento: "PAGO" }) }, BLOQUEIO.PAGO],
    ["valor acima do teto", { auth: { valorMaximoCentavos: 69000 } }, BLOQUEIO.TETO],
    ["duplicidade na semana", { fechamento: FECH({ duplicidade: { x: 1 } }) }, BLOQUEIO.DUPLICIDADE],
    ["situação documental sem nota", { fechamento: FECH({ situacaoDocumental: "AGUARDANDO_NF" }) }, BLOQUEIO.SITUACAO],
    ["nota não confere", { nota: { conferencia: "DIVERGENTE" } }, BLOQUEIO.NAO_CONFERE],
    ["valor lido da nota diferente", { nota: { leitura: { valorCentavos: 69000 } } }, BLOQUEIO.VALOR_NOTA],
    ["nota não autorizada", { auth: { notasSha256: ["b".repeat(64)] } }, BLOQUEIO.NOTA_NAO_AUTORIZADA],
    ["duas notas vigentes", { notasExtras: ["c"] }, BLOQUEIO.MAIS_DE_UMA_NOTA],
    ["outro entregador", { fechamento: FECH({ entregador: { chave: "outro" } }) }, BLOQUEIO.ESCOPO],
    ["fechamento inexistente", { fechamento: null }, BLOQUEIO.FECHAMENTO_AUSENTE],
  ];
  for (const [nome, cfg, esperado] of casos) {
    const s = await montar(cfg);
    const r = await s.lib.executar(s.criada.id);
    assert.equal(r.decisao, "BLOQUEADO", nome);
    assert.ok(r.bloqueios.includes(esperado), `${nome}: ${r.bloqueios}`);
    assert.equal(s.chamadas.length, 0, nome);
    assert.ok((await acoes(s.a)).includes("LIBERACAO_AUTOMATIZADA_BLOQUEADA"), nome);
    assert.equal((await s.a.autorizacoesLiberacao.obter(s.criada.id)).estado, "VIGENTE", `${nome}: a autorização volta a vigente`);
  }
});

test("L5 autorização revogada ou expirada não executa; revogar vale na hora", async () => {
  const exp = await montar({ auth: { validaAte: "2026-11-30T19:00:00Z" } });
  assert.deepEqual((await exp.lib.executar(exp.criada.id)).bloqueios, [BLOQUEIO.EXPIRADA]);
  const rev = await montar();
  assert.equal(await rev.a.autorizacoesLiberacao.revogar(rev.criada.id, "gestor-sint"), true);
  assert.deepEqual((await rev.lib.executar(rev.criada.id)).bloqueios, [BLOQUEIO.REVOGADA]);
  assert.equal(rev.chamadas.length + exp.chamadas.length, 0);
});

test("L6 concorrência: duas execuções simultâneas liberam UMA vez", async () => {
  const s = await montar();
  const [r1, r2] = await Promise.all([s.lib.executar(s.criada.id), s.lib.executar(s.criada.id)]);
  assert.deepEqual([r1.decisao, r2.decisao].sort(), ["BLOQUEADO", "EXECUTADO"]);
  assert.equal(s.chamadas.filter((c) => c.op === "liberarPagamentoDoEntregador").length, 1);
});

test("L7 falha entre conferir e liberar: a autorização volta a vigente e a nova tentativa só libera (sem reconferir)", async () => {
  let falhar = true;
  const chamadas = [];
  const executor = { async chamar(op, esc, args) { chamadas.push(op); if (op === "liberarPagamentoDoEntregador" && falhar) throw Object.assign(new Error("x"), { codigo: "FV2_RECUSADO" }); return {}; } };
  const s = await montar({ executor });
  assert.equal((await s.lib.executar(s.criada.id)).decisao, "BLOQUEADO");
  assert.equal((await s.a.autorizacoesLiberacao.obter(s.criada.id)).estado, "VIGENTE");
  falhar = false; s.estado.fechamento = FECH({ situacaoDocumental: "NF_APROVADA" });
  assert.equal((await s.lib.executar(s.criada.id)).decisao, "EXECUTADO");
  assert.deepEqual(chamadas, ["conferirNotaDoEntregador", "liberarPagamentoDoEntregador", "liberarPagamentoDoEntregador"]);
});

test("L8 isolamento: autorização de uma unidade não alcança a obrigação de outra empresa/unidade", async () => {
  const s = await montar({ auth: { unidadeId: BETA } });
  const r = await s.lib.executar(s.criada.id);
  assert.equal(r.decisao, "BLOQUEADO");
  assert.equal(s.chamadas.length, 0);
});

test("L9 domínio: sem autorização, bloqueia", () => {
  assert.deepEqual(avaliarLiberacao({ autorizacao: null, fechamento: FECH(), notas: [], agora: AGORA }).bloqueios, [BLOQUEIO.SEM_AUTORIZACAO]);
});

test("L10 documento vigente no Financeiro diferente do conferido, ou valor da nota no Financeiro diferente, BLOQUEIA", async () => {
  for (const [nome, nv, esperado] of [["outro documento", { documentoId: "doc-2", valorCentavos: 70000 }, BLOQUEIO.NOTA_FINANCEIRO_DIFERENTE], ["valor diferente", { documentoId: "doc-1", valorCentavos: 1 }, BLOQUEIO.VALOR_NOTA_FINANCEIRO], ["sem verificação", null, BLOQUEIO.NOTA_FINANCEIRO_NAO_VERIFICAVEL]]) {
    const s = await montar({ fechamento: FECH({ notaVigente: nv }) });
    const r = await s.lib.executar(s.criada.id);
    assert.ok(r.bloqueios.includes(esperado), nome + ": " + r.bloqueios);
    assert.equal(s.chamadas.length, 0, nome);
  }
});

test("L11 revogação DURANTE a execução (depois de conferir) para antes de liberar", async () => {
  const chamadas = [];
  let s;
  const executor = { async chamar(op) { chamadas.push(op); if (op === "conferirNotaDoEntregador") { await s.a.autorizacoesLiberacao.revogar(s.criada.id, "gestor-sint"); s.estado.fechamento = FECH({ situacaoDocumental: "NF_APROVADA" }); } return {}; } };
  s = await montar({ executor });
  const r = await s.lib.executar(s.criada.id);
  assert.equal(r.decisao, "BLOQUEADO"); assert.ok(r.bloqueios.includes(BLOQUEIO.REVOGADA));
  assert.deepEqual(chamadas, ["conferirNotaDoEntregador"]);
  assert.ok((await acoes(s.a)).includes("LIBERACAO_AUTOMATIZADA_INTERROMPIDA"));
});

test("L12 chave desligada DURANTE a execução também para antes de liberar", async () => {
  const chamadas = []; let ligada = true; let s;
  const executor = { async chamar(op) { chamadas.push(op); if (op === "conferirNotaDoEntregador") { ligada = false; s.estado.fechamento = FECH({ situacaoDocumental: "NF_APROVADA" }); } return {}; } };
  s = await montar({ executor, habilitada: () => ligada });
  const r = await s.lib.executar(s.criada.id);
  assert.equal(r.decisao, "BLOQUEADO");
  assert.deepEqual(chamadas, ["conferirNotaDoEntregador"]);
});

test("L13 auditoria de intenção obrigatória: se não grava, NADA financeiro é feito", async () => {
  const s = await montar({ falhaAuditoria: "LIBERACAO_AUTOMATIZADA_INICIADA" });
  const r = await s.lib.executar(s.criada.id);
  assert.deepEqual([r.decisao, r.bloqueios], ["BLOQUEADO", ["AUDITORIA_INDISPONIVEL"]]);
  assert.equal(s.chamadas.length, 0);
  assert.equal((await s.a.autorizacoesLiberacao.obter(s.criada.id)).estado, "VIGENTE");
});

test("L14 auditoria posterior que falha não é silenciosa (aviso no resultado) e não desfaz a liberação", async () => {
  const s = await montar({ falhaAuditoria: "PAGAMENTO_LIBERADO_AUTOMATIZADO" });
  const r = await s.lib.executar(s.criada.id);
  assert.equal(r.decisao, "EXECUTADO"); assert.deepEqual(r.avisos, ["AUDITORIA_POSTERIOR_FALHOU"]);
});

test("L15 queda depois de liberar e antes de consumir: a retomada RECONCILIA sem liberar de novo", async () => {
  const chamadas = []; let s; let quebrar = true;
  const executor = { async chamar(op) { chamadas.push(op); if (op === "liberarPagamentoDoEntregador") { s.estado.fechamento = FECH({ situacaoDocumental: "LIBERADO_PAGAMENTO" }); if (quebrar) { quebrar = false; throw Object.assign(new Error("rede"), { codigo: "REDE" }); } } else s.estado.fechamento = FECH({ situacaoDocumental: "NF_APROVADA" }); return {}; } };
  s = await montar({ executor });
  const r1 = await s.lib.executar(s.criada.id);
  assert.equal(r1.decisao, "BLOQUEADO");
  assert.equal((await s.a.autorizacoesLiberacao.obter(s.criada.id)).estado, "EXECUTANDO", "não devolve: a fase LIBERANDO está gravada");
  const r2 = await s.lib.executar(s.criada.id);
  assert.equal(r2.decisao, "BLOQUEADO"); // EXECUTANDO ainda reservada
  const ids = await s.lib.recuperar({ idadeMaximaMs: -1 });
  assert.deepEqual(ids, [s.criada.id]);
  const r3 = await s.lib.executar(s.criada.id);
  assert.equal(r3.decisao, "EXECUTADO"); assert.equal(r3.resultado.reconciliada, true);
  assert.equal(chamadas.filter((c) => c === "liberarPagamentoDoEntregador").length, 1);
  assert.equal((await s.a.autorizacoesLiberacao.obter(s.criada.id)).estado, "CONSUMIDA");
});

test("L16 reserva presa em EXECUTANDO (reinício) é recuperada e a execução segue; reserva recente não é tocada", async () => {
  const s = await montar();
  assert.equal(await s.a.autorizacoesLiberacao.reservar(s.criada.id), true);
  assert.deepEqual(await s.lib.recuperar(), []);
  assert.deepEqual(await s.lib.recuperar({ idadeMaximaMs: -1 }), [s.criada.id]);
  assert.equal((await s.lib.executar(s.criada.id)).decisao, "EXECUTADO");
});

test("L17 o executor recebe o estado ESPERADO (valor e documento) e nenhuma operação além das duas", async () => {
  const s = await montar();
  await s.lib.executar(s.criada.id);
  for (const c of s.chamadas) assert.deepEqual(c.args.esperado, { valorCentavos: 70000, documentoId: "doc-1" });
  assert.deepEqual([...new Set(s.chamadas.map((c) => c.op))].sort(), ["conferirNotaDoEntregador", "liberarPagamentoDoEntregador"]);
});

test("L18 revogar() é auditado e vale na hora; nota substituída durante a espera bloqueia", async () => {
  const s = await montar();
  assert.equal(await s.lib.revogar(s.criada.id, "gestor-sint"), true);
  assert.ok((await acoes(s.a)).includes("LIBERACAO_AUTOMATIZADA_REVOGADA"));
  const t = await montar({ notasExtras: ["d"] });
  assert.ok((await t.lib.executar(t.criada.id)).bloqueios.includes(BLOQUEIO.MAIS_DE_UMA_NOTA));
});
