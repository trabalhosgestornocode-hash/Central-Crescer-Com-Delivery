// MOVA 3.0 · Fase 2 · PR 1 — modelo de tarefa, persistência e histórico. Dados sintéticos (repositório público).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { criarOrquestrador } from "../../src/modules/mova-orquestrador/aplicacao/orquestrador.js";
import { criarRepositorioMemoria } from "../../src/modules/mova-orquestrador/infra/memoria.js";
import { criarRepositorioPostgres } from "../../src/modules/mova-orquestrador/infra/postgres.js";
import { CRITERIO, DECISAO, ESTADO, LIQUIDACAO, MODO, PAPEL, RESPONSAVEL, VINCULO, chaveDaTarefa } from "../../src/modules/mova-orquestrador/dominio/tarefa.js";
import { criarBancoMova, descartarBancoMova } from "../mova-financeiro/helpers/banco.js";

const ORG = "eeeeeeee-0000-4000-8000-0000000000f1", OUTRA = "eeeeeeee-0000-4000-8000-0000000000f2", UN = "eeeeeeee-0000-4000-8000-0000000000a1";
const HUMANO = { tipo: "HUMANO", ref: "gestor-sint" };
const prox = { responsavel: RESPONSAVEL.PESSOA, descricao: "Aguardar resposta" };
const base = (o = {}) => ({ organizacaoId: ORG, unidadeId: UN, origem: "MENSAGEM", ref: "msg-001", intencao: "COMPROVANTE_DESPESA", proximaAcao: prox, ...o });
const nova = (modo = MODO.PROPOR, repositorio = criarRepositorioMemoria()) => ({ o: criarOrquestrador({ repositorio, modo }), repositorio });
const criar = async (o, p = {}) => (await o.abrir(base(p))).tarefa;
const resultadoOk = { operacaoId: "op-1", obrigacaoId: "ob-1", movimentacaoId: "mv-1", liquidacao: LIQUIDACAO.CONCILIADA_NO_EXTRATO };

test("T-1 DESLIGADO: nenhuma leitura nem escrita (o repositório sequer é tocado)", async () => {
  const proibido = new Proxy({}, { get: () => () => { throw new Error("tocou no repositório"); } });
  const o = criarOrquestrador({ repositorio: proibido, modo: MODO.DESLIGADO });
  for (const r of [await o.abrir(base()), await o.vincular(ORG, "x", { tipo: "MENSAGEM", ref: "m", papel: PAPEL.ORIGEM }), await o.avancar(ORG, "x", { para: ESTADO.EM_ANALISE }), await o.falha(ORG, "x", { codigo: "E", recuperavel: true })]) {
    assert.equal(r.efeito, "NENHUM");
  }
});

test("T-2 EXECUTAR não existe nesta fase (recusado na criação) e modo inválido também", () => {
  assert.throws(() => criarOrquestrador({ repositorio: criarRepositorioMemoria(), modo: MODO.EXECUTAR }), { codigo: "MODO_INDISPONIVEL" });
  assert.throws(() => criarOrquestrador({ repositorio: criarRepositorioMemoria(), modo: "AUTO" }), { codigo: "MODO_INVALIDO" });
});

test("T-3 abrir é idempotente (mesma origem+ref+índice = mesma tarefa), inclusive em paralelo", async () => {
  const { o } = nova();
  const rs = await Promise.all(Array.from({ length: 12 }, () => o.abrir(base())));
  assert.equal(new Set(rs.map((r) => r.tarefa.id)).size, 1);
  assert.equal(rs.filter((r) => r.efeito === "CRIADA").length, 1);
  assert.equal((await o.listar(ORG)).length, 1);
});

test("T-4 uma mensagem gera VÁRIAS tarefas e uma tarefa recebe VÁRIAS mensagens/documentos; vínculos idempotentes; nem toda mensagem vira tarefa", async () => {
  const { o } = nova();
  const a = await criar(o, { indice: 0 }), b = await criar(o, { indice: 1 });
  assert.notEqual(a.id, b.id);
  for (const t of [a, b]) await o.vincular(ORG, t.id, { tipo: VINCULO.MENSAGEM, ref: "msg-001", papel: PAPEL.ORIGEM });
  await o.vincular(ORG, a.id, { tipo: VINCULO.MENSAGEM, ref: "msg-002", papel: PAPEL.RESPOSTA });
  await o.vincular(ORG, a.id, { tipo: VINCULO.DOCUMENTO, ref: "doc-9", papel: PAPEL.COMPLEMENTO });
  assert.equal((await o.vincular(ORG, a.id, { tipo: VINCULO.DOCUMENTO, ref: "doc-9", papel: PAPEL.COMPLEMENTO })).efeito, "JA_VINCULADO");
  assert.equal((await o.vinculos(ORG, a.id)).length, 3);
  assert.deepEqual((await o.porVinculo(ORG, VINCULO.MENSAGEM, "msg-001")).map((t) => t.id).sort(), [a.id, b.id].sort());
  assert.equal((await o.porVinculo(ORG, VINCULO.MENSAGEM, "msg-sem-tarefa")).length, 0);
});

test("T-5 enviar resposta ≠ concluir; proposta ≠ executada; baixa ≠ liquidação comprovada", async () => {
  const { o } = nova();
  const t = await criar(o);
  await assert.rejects(o.avancar(ORG, t.id, { para: ESTADO.CONCLUIDA, resultado: resultadoOk }), { codigo: "TRANSICAO_PROIBIDA" }); // NOVA → CONCLUIDA
  await o.avancar(ORG, t.id, { para: ESTADO.PROPOSTA_PRONTA, proximaAcao: { responsavel: RESPONSAVEL.GESTOR, descricao: "Confirmar proposta" } });
  await assert.rejects(o.avancar(ORG, t.id, { para: ESTADO.CONCLUIDA, resultado: resultadoOk }), { codigo: "TRANSICAO_PROIBIDA" }); // proposta não é execução
  await o.avancar(ORG, t.id, { para: ESTADO.EXECUTADA_A_VERIFICAR, proximaAcao: { responsavel: RESPONSAVEL.SISTEMA, descricao: "Conciliar no extrato" } });
  await assert.rejects(o.avancar(ORG, t.id, { para: ESTADO.CONCLUIDA }), { codigo: "RESULTADO_OBRIGATORIO" });
  await assert.rejects(o.avancar(ORG, t.id, { para: ESTADO.CONCLUIDA, resultado: { operacaoId: "op-1" } }), { codigo: "LIQUIDACAO_NAO_COMPROVADA" });
  await assert.rejects(o.avancar(ORG, t.id, { para: ESTADO.CONCLUIDA, resultado: { liquidacao: LIQUIDACAO.CONCILIADA_NO_EXTRATO } }), { codigo: "RESULTADO_SEM_REFERENCIA" });
  await assert.rejects(o.avancar(ORG, t.id, { para: ESTADO.CONCLUIDA, resultado: { operacaoId: "op-1", liquidacao: LIQUIDACAO.DISPENSADA_POR_DECISAO_HUMANA } }), { codigo: "DECISAO_HUMANA_SEM_RESPONSAVEL" });
  const fim = (await o.avancar(ORG, t.id, { para: ESTADO.CONCLUIDA, resultado: resultadoOk })).tarefa;
  assert.equal(fim.estado, ESTADO.CONCLUIDA); assert.equal(fim.proximaAcao, null); assert.equal(fim.resultado.verificavel, true);
});

test("T-6 encerrar exige humano + decisão formal; igualdade de VALOR nunca basta para 'resolvida manualmente'", async () => {
  const { o } = nova();
  const t = await criar(o);
  const decisao = (criterios) => ({ tipo: DECISAO.RESOLVIDA_MANUALMENTE, motivo: "Conta quitada fora da conversa", evidencias: [{ obrigacaoId: "ob-7", criterios }] });
  await assert.rejects(o.avancar(ORG, t.id, { para: ESTADO.ENCERRADA, por: { tipo: "SISTEMA", ref: "x" }, decisao: decisao([CRITERIO.VALOR, CRITERIO.DATA]) }), { codigo: "ENCERRAR_EXIGE_HUMANO" });
  await assert.rejects(o.avancar(ORG, t.id, { para: ESTADO.ENCERRADA, por: HUMANO, decisao: decisao([CRITERIO.VALOR]) }), { codigo: "EVIDENCIA_INSUFICIENTE" });
  await assert.rejects(o.avancar(ORG, t.id, { para: ESTADO.ENCERRADA, por: HUMANO, decisao: { tipo: DECISAO.RESOLVIDA_MANUALMENTE, motivo: "ok", evidencias: [] } }), { codigo: "DECISAO_SEM_EVIDENCIA" });
  await assert.rejects(o.avancar(ORG, t.id, { para: ESTADO.ENCERRADA, por: HUMANO }), { codigo: "DECISAO_OBRIGATORIA" });
  const f = (await o.avancar(ORG, t.id, { para: ESTADO.ENCERRADA, por: HUMANO, decisao: decisao([CRITERIO.VALOR, CRITERIO.DESCRICAO]) })).tarefa;
  assert.equal(f.estado, ESTADO.ENCERRADA); assert.equal(f.decisaoFormal.por, HUMANO.ref);
  // reabrir só com motivo; volta a ter próxima ação e perde a decisão
  await assert.rejects(o.avancar(ORG, t.id, { para: ESTADO.EM_ANALISE, por: HUMANO }), { codigo: "REABERTURA_SEM_MOTIVO" });
  const r = (await o.avancar(ORG, t.id, { para: ESTADO.EM_ANALISE, por: HUMANO, motivo: "A conta quitada era de outro fornecedor", proximaAcao: prox })).tarefa;
  assert.equal(r.decisaoFormal, null); assert.equal((await o.historico(ORG, t.id)).at(-1).tipo, "REABERTA");
});

test("T-7 OBSERVAR só registra: marcar proposta/decisão exige PROPOR; EXECUTADA_A_VERIFICAR observada é aceita", async () => {
  const obs = nova(MODO.OBSERVAR).o, t = await criar(obs);
  const r = await obs.avancar(ORG, t.id, { para: ESTADO.PROPOSTA_PRONTA, proximaAcao: prox });
  assert.equal(r.efeito, "IGNORADO_PELO_MODO");
  assert.equal((await obs.obter(ORG, t.id)).estado, ESTADO.NOVA);
  assert.equal((await obs.avancar(ORG, t.id, { para: ESTADO.EM_ANALISE, proximaAcao: prox })).efeito, "REGISTRADO");
});

test("T-8 isolamento por empresa: outra empresa não vê, não altera, não vincula e a mesma chave não colide", async () => {
  const { o } = nova(), t = await criar(o);
  assert.equal(await o.obter(OUTRA, t.id), null);
  assert.equal((await o.listar(OUTRA)).length, 0);
  assert.equal((await o.porVinculo(OUTRA, VINCULO.MENSAGEM, "msg-001")).length, 0);
  assert.equal((await o.avancar(OUTRA, t.id, { para: ESTADO.EM_ANALISE, proximaAcao: prox })).efeito, "FALHA_REGISTRADA");
  assert.equal((await o.vincular(OUTRA, t.id, { tipo: VINCULO.MENSAGEM, ref: "x", papel: PAPEL.ORIGEM })).efeito, "FALHA_REGISTRADA");
  const dela = await criar(o, { organizacaoId: OUTRA });
  assert.notEqual(dela.id, t.id);
  assert.equal((await o.obter(ORG, t.id)).estado, ESTADO.NOVA);
});

test("T-9 falha de persistência nunca derruba o chamador; falha recuperável conta e mantém; não recuperável BLOQUEIA (não descarta)", async () => {
  const quebrado = { ...criarRepositorioMemoria(), criar: async () => { throw new Error("banco fora"); } };
  const logs = [], o1 = criarOrquestrador({ repositorio: quebrado, modo: MODO.OBSERVAR, registrar: (l) => logs.push(l) });
  assert.equal((await o1.abrir(base())).efeito, "FALHA_REGISTRADA");
  assert.equal(logs.length, 1); assert.ok(!JSON.stringify(logs).includes("msg-001"), "o log não carrega referência de mensagem");
  const { o } = nova(), t = await criar(o);
  const a = (await o.falha(ORG, t.id, { codigo: "TIMEOUT", recuperavel: true })).tarefa;
  assert.deepEqual([a.estado, a.tentativas, a.falhas], [ESTADO.NOVA, 1, 1]);
  const b = (await o.falha(ORG, t.id, { codigo: "DOC_ILEGIVEL", recuperavel: false })).tarefa;
  assert.equal(b.estado, ESTADO.BLOQUEADA); assert.equal(b.proximaAcao.responsavel, RESPONSAVEL.GESTOR);
});

test("T-10 concorrência: duas instâncias na mesma tarefa — o compare-and-set resolve e nenhuma versão se perde", async () => {
  const repositorio = criarRepositorioMemoria();
  const a = criarOrquestrador({ repositorio, modo: MODO.PROPOR }), b = criarOrquestrador({ repositorio, modo: MODO.PROPOR });
  const t = await criar(a);
  const rs = await Promise.all([
    a.avancar(ORG, t.id, { para: ESTADO.AGUARDANDO_DOCUMENTO, proximaAcao: prox }),
    b.avancar(ORG, t.id, { para: ESTADO.AGUARDANDO_EXTRATO, proximaAcao: prox }),
    a.vincular(ORG, t.id, { tipo: VINCULO.DOCUMENTO, ref: "d1", papel: PAPEL.COMPLEMENTO }),
  ]);
  assert.ok(rs.every((r) => ["REGISTRADO", "VINCULADO"].includes(r.efeito)));
  const h = await a.historico(ORG, t.id);
  assert.deepEqual(h.map((e) => e.seq), h.map((_, i) => i + 1));
  assert.equal((await a.obter(ORG, t.id)).versao, 3);
  await assert.rejects(repositorio.salvar({ organizacaoId: ORG, id: t.id, versaoEsperada: 1, nova: t, entradas: [] }), { codigo: "CONFLITO_DE_VERSAO" });
});

test("T-11 transições proibidas, próxima ação obrigatória em tarefa aberta, chave só com origem válida", async () => {
  const { o } = nova(), t = await criar(o);
  await assert.rejects(o.avancar(ORG, t.id, { para: "INVENTADO" }), { codigo: "ESTADO_INVALIDO" });
  await assert.rejects(o.abrir(base({ ref: "r3", proximaAcao: { responsavel: "ROBO", descricao: "x" } })), { codigo: "PROXIMA_ACAO_RESPONSAVEL_INVALIDO" });
  await assert.rejects(o.abrir(base({ organizacaoId: "" , ref: "r4" })), { codigo: "ORGANIZACAO_OBRIGATORIA" });
  assert.throws(() => chaveDaTarefa({ origem: "XPTO", ref: "a" }), { codigo: "ORIGEM_INVALIDA" });
  assert.throws(() => chaveDaTarefa({ origem: "MENSAGEM", ref: "tem espaço e texto da mensagem" }), { codigo: "REFERENCIA_INVALIDA" });
  await o.avancar(ORG, t.id, { para: ESTADO.PROPOSTA_PRONTA, proximaAcao: prox });
  await assert.rejects(o.avancar(ORG, t.id, { para: ESTADO.NOVA, proximaAcao: prox }), { codigo: "TRANSICAO_PROIBIDA" });
});

// ---------------------------------------------------------------- PostgreSQL real (banco isolado, migração 0033)
const bancos = [];
after(async () => { for (const b of bancos.splice(0)) await descartarBancoMova(b).catch(() => {}); });
const novoBanco = async () => { const b = await criarBancoMova(); bancos.push(b); return b; };

test("P-1 PostgreSQL: persiste, sobrevive a 'reinício' (novo repositório lê o mesmo estado), histórico em ordem e imutável", async () => {
  const banco = await novoBanco();
  const o = criarOrquestrador({ repositorio: criarRepositorioPostgres({ pool: banco.pool }), modo: MODO.PROPOR });
  const t = await criar(o);
  await o.vincular(ORG, t.id, { tipo: VINCULO.MENSAGEM, ref: "msg-001", papel: PAPEL.ORIGEM });
  await o.avancar(ORG, t.id, { para: ESTADO.AGUARDANDO_INFORMACAO, proximaAcao: prox });
  const depois = criarOrquestrador({ repositorio: criarRepositorioPostgres({ pool: banco.pool }), modo: MODO.PROPOR }); // "reinício"
  const lida = await depois.obter(ORG, t.id);
  assert.equal(lida.estado, ESTADO.AGUARDANDO_INFORMACAO); assert.equal(lida.versao, 2);
  assert.deepEqual((await depois.historico(ORG, t.id)).map((e) => e.tipo), ["CRIADA", "VINCULO", "TRANSICAO"]);
  assert.equal((await depois.vinculos(ORG, t.id)).length, 1);
  await assert.rejects(banco.pool.query("update mova.tarefa_historico set motivo = 'x' where tarefa_id = $1", [t.id]), /somente inserção/);
  await assert.rejects(banco.pool.query("delete from mova.tarefa_vinculo where tarefa_id = $1", [t.id]), /somente inserção/);
});

test("P-2 PostgreSQL: criação idempotente em paralelo, CAS entre instâncias e isolamento por empresa", async () => {
  const banco = await novoBanco();
  const mk = () => criarOrquestrador({ repositorio: criarRepositorioPostgres({ pool: banco.pool }), modo: MODO.PROPOR });
  const rs = await Promise.all(Array.from({ length: 8 }, () => mk().abrir(base())));
  assert.equal(new Set(rs.map((r) => r.tarefa.id)).size, 1); assert.equal(rs.filter((r) => r.efeito === "CRIADA").length, 1);
  const id = rs[0].tarefa.id, repo = criarRepositorioPostgres({ pool: banco.pool });
  await assert.rejects(repo.salvar({ organizacaoId: ORG, id, versaoEsperada: 9, nova: rs[0].tarefa, entradas: [] }), { codigo: "CONFLITO_DE_VERSAO" });
  const [x, y] = await Promise.all([mk().avancar(ORG, id, { para: ESTADO.EM_ANALISE, proximaAcao: prox }), mk().avancar(ORG, id, { para: ESTADO.AGUARDANDO_EXTRATO, proximaAcao: prox })]);
  assert.ok([x, y].every((r) => r.efeito === "REGISTRADO"));
  assert.equal((await mk().obter(ORG, id)).versao, 3);
  assert.equal(await mk().obter(OUTRA, id), null);
  assert.equal((await mk().avancar(OUTRA, id, { para: ESTADO.EM_ANALISE, proximaAcao: prox })).efeito, "FALHA_REGISTRADA");
  assert.equal((await mk().listar(OUTRA)).length, 0);
});

test("P-3 PostgreSQL: o banco recusa o que o domínio recusa (concluída sem resultado, encerrada sem decisão, aberta sem próxima ação, empresa vazia)", async () => {
  const banco = await novoBanco();
  const ins = (estado, extra = {}) => banco.pool.query(
    `insert into mova.tarefa (id, chave, organizacao_id, origem, intencao, estado, proxima_acao, resultado, decisao_formal, modo_de_criacao, criada_em, atualizada_em)
     values (gen_random_uuid(), $1, $2, 'MENSAGEM', 'X', $3, $4, $5, $6, 'OBSERVAR', now(), now())`,
    [`MENSAGEM:${Math.random().toString(36).slice(2)}:0`, ORG, estado, extra.proxima ?? null, extra.resultado ?? null, extra.decisao ?? null]);
  await assert.rejects(ins("CONCLUIDA"), /check/i);
  await assert.rejects(ins("ENCERRADA"), /check/i);
  await assert.rejects(ins("NOVA"), /check/i);
  await assert.rejects(ins("EXPIRADA", { proxima: "{}" }), /check/i);
  await ins("CONCLUIDA", { resultado: '{"verificavel":true}' });
  await ins("NOVA", { proxima: '{"responsavel":"SISTEMA","descricao":"x"}' });
});
