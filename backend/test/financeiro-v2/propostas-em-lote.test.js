// Aprovar e aplicar propostas EM LOTE (30/11/2026): mesmo resultado financeiro que o caminho individual, com falha isolada por proposta.
// Dados 100% SINTÉTICOS; roda em memória e no PostgreSQL local (FV2_REPOSITORIO=postgres).
import { test } from "node:test";
import assert from "node:assert/strict";
import { ACAO, CODIGO } from "../../src/modules/financeiro-v2/index.js";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";
import { ORG_A, ORG_B, TODAS, UNI_A, UNI_B, ctx, montar, rejeita } from "./helpers/cenario.js";
import { xlsx } from "./helpers/formatos.js";

const c = ctx();
const CAB = ["Pedido", "Código da loja", "Nome da loja", "Tipo do pedido", "Turno", "Canal de venda", "Id do pedido no parceiro", "Número do pedido no parceiro",
  "Data da venda", "Consumidor", "Tem cupom", "Pagamento", "Está cancelado", "Motivo do cancelamento", "Itens", "Entrega", "Valor Entregador", "Entregador",
  "Bairro", "CEP", "Acréscimo", "Motivo de acréscimo", "Desconto", "Motivo do desconto", "Total", "Total taxa de serviço"];
const ficha = (quando, pagamento, itens) => ["Ficha", null, null, "F", "Dia", null, null, null, quando, "Consumidor não identificado", "N", pagamento, "N", null, itens, null, null, null, null, "", 0, "", 0, "", itens, 0];
const FORMAS = ["Débito Master", "Dinheiro", "Crédito Visa", "Pix"];
const LINHAS = Array.from({ length: 24 }, (_, i) => ficha(`0${1 + (i % 3)}/11/2026 12:${String(i).padStart(2, "0")}`, FORMAS[i % 4], 10 + (i % 7)));

async function cenario() {
  const m = montar({ relogio: () => new Date("2026-11-20T12:00:00Z") });
  const caixa = await m.nucleo.configurarContaFinanceira(c, { tipo: "CAIXA_FISICO", nome: "Caixa" });
  const r = await m.nucleo.receberArquivoParaImportacao(c, { fonte: "SAIPOS", tipoRelatorio: "SAIPOS_VENDAS", tipoMime: "application/octet-stream", conteudo: xlsx([{ nome: "Vendas por período", linhas: [CAB, ...LINHAS] }]), periodoInicio: "2026-11-01", periodoFim: "2026-11-03" });
  const imp = (await m.nucleo.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, ...(r.previa.totalDivergencias ? { aceitarPendencias: true, justificativa: "Sintético." } : {}) })).importacao;
  await m.nucleo.gerarPropostas(c, { importacaoId: imp.id, contaCaixaId: caixa.id });
  const propostas = await m.nucleo.listarPropostas(c, { importacaoId: imp.id, estado: "PROPOSTA" });
  return { ...m, imp, propostas };
}

/** Resumo financeiro normalizado (sem ids/instantes): serve para comparar caminhos diferentes. */
async function resumo(m) {
  const vendas = (await m.nucleo.consultarRegistros(c, { tipo: "VENDA" })).filter((v) => v.situacao === "ATIVA");
  const props = await m.nucleo.listarPropostas(c, { importacaoId: m.imp.id });
  const lancs = (await m.nucleo.consultarRegistros(c, { tipo: "LANCAMENTO" })).filter((l) => l.situacao === "ATIVO" || l.situacao === "ATIVA");
  return {
    vendas: vendas.map((v) => `${v.dataOperacao ?? v.data}|${v.brutoCentavos}`).sort(),
    propostas: props.map((p) => p.estado).sort(),
    lancamentos: lancs.map((l) => `${l.dataOperacao}|${l.valorCentavos}`).sort(),
  };
}

test("o lote chega ao mesmo resultado financeiro que aplicar uma a uma", async () => {
  const a = await cenario();
  for (const p of a.propostas) await a.nucleo.aprovarEAplicarProposta(c, { propostaId: p.id, justificativa: "Individual." });
  const b = await cenario();
  const r = await b.nucleo.aprovarEAplicarPropostasEmLote(c, { propostaIds: b.propostas.map((p) => p.id), justificativa: "Lote." });
  assert.equal(r.filter((x) => x.aplicada).length, b.propostas.length);
  assert.deepEqual(await resumo(b), await resumo(a));
});

test("repetir o lote não duplica nada (idempotente) e o histórico de cada proposta tem aprovação e aplicação", async () => {
  const m = await cenario();
  const ids = m.propostas.map((p) => p.id);
  await m.nucleo.aprovarEAplicarPropostasEmLote(c, { propostaIds: ids, justificativa: "Lote." });
  const antes = await resumo(m);
  const de_novo = await m.nucleo.aprovarEAplicarPropostasEmLote(c, { propostaIds: ids, justificativa: "Lote." });
  assert.ok(de_novo.every((x) => x.repetido || x.aplicada === false || x.aplicada));
  assert.deepEqual(await resumo(m), antes);
  const hist = await m.nucleo.consultarHistorico(c, { registroTipo: "PROPOSTA", registroId: ids[0] });
  assert.deepEqual(hist.filter((h) => h.evento === "MUDANCA_ESTADO").map((h) => h.depois.estado), ["APROVADA", "APLICADA"]);
});

test("uma proposta inexistente falha sozinha: as demais do lote são aplicadas", async () => {
  const m = await cenario();
  const ids = [m.propostas[0].id, "00000000-0000-4000-8000-00000000dead", ...m.propostas.slice(1).map((p) => p.id)];
  const r = await m.nucleo.aprovarEAplicarPropostasEmLote(c, { propostaIds: ids, justificativa: "Lote." });
  assert.equal(r.filter((x) => x.aplicada).length, m.propostas.length);
  assert.equal(r.filter((x) => !x.aplicada).length, 1);
  assert.equal((await m.nucleo.listarPropostas(c, { importacaoId: m.imp.id, estado: "PROPOSTA" })).length, 0);
});

test("exige APROVAR e APLICAR; limite de 500 propostas e lista vazia são recusados", async () => {
  const m = await cenario();
  const ids = [m.propostas[0].id];
  for (const sem of [ACAO.APROVAR, ACAO.APLICAR]) {
    await rejeita(m.nucleo.aprovarEAplicarPropostasEmLote(ctx(ORG_A, UNI_A, TODAS.filter((a) => a !== sem)), { propostaIds: ids }), CODIGO.PERMISSAO_INSUFICIENTE);
  }
  await rejeita(Promise.resolve().then(() => m.nucleo.aprovarEAplicarPropostasEmLote(c, { propostaIds: [] })), CODIGO.ENTRADA_INVALIDA);
  assert.equal((await m.nucleo.listarPropostas(c, { importacaoId: m.imp.id, estado: "PROPOSTA" })).length, m.propostas.length);
});

test("isolamento entre empresas: outra organização não enxerga nem aplica as propostas", async () => {
  const m = await cenario();
  const r = await m.nucleo.aprovarEAplicarPropostasEmLote(ctx(ORG_B, UNI_B), { propostaIds: m.propostas.map((p) => p.id), justificativa: "Lote." });
  assert.equal(r.filter((x) => x.aplicada).length, 0);
  assert.equal((await m.nucleo.listarPropostas(c, { importacaoId: m.imp.id, estado: "PROPOSTA" })).length, m.propostas.length);
});

test("dois lotes ao mesmo tempo sobre as mesmas propostas: nenhuma venda duplicada", async () => {
  const m = await cenario();
  const ids = m.propostas.map((p) => p.id);
  await Promise.allSettled([
    m.nucleo.aprovarEAplicarPropostasEmLote(c, { propostaIds: ids, justificativa: "A." }),
    m.nucleo.aprovarEAplicarPropostasEmLote(c, { propostaIds: ids, justificativa: "B." }),
  ]);
  const depois = await resumo(m);
  assert.equal(depois.vendas.length, m.propostas.length);
  assert.equal(new Set(depois.vendas).size >= 1, true);
  assert.equal(depois.propostas.every((e) => e === "APLICADA"), true);
});

test("rota: se o lote falha, volta ao caminho individual COM aviso na resposta (nunca silenciosa) e o mesmo resultado", async () => {
  const m = await cenario();
  const avisos = [];
  const original = console.warn;
  console.warn = (...a) => avisos.push(a.join(" "));
  try {
    const falho = { ...m.nucleo, aprovarEAplicarPropostasEmLote: async () => { throw new Error("falha simulada do lote"); } };
    const r = await ESCRITAS["/propostas/aprovar-e-aplicar-prontas"].fazer(falho, c, { importacao: m.imp.id });
    assert.equal(r.modo, "reserva-individual");
    assert.equal(r.reserva[0].motivo, "falha simulada do lote");
    assert.deepEqual([r.aplicadas, r.falhas.length], [m.propostas.length, 0]);
    assert.ok(avisos.some((a) => a.includes("caminho lento")));
  } finally { console.warn = original; }
  const b = await cenario();
  const ok = await ESCRITAS["/propostas/aprovar-e-aplicar-prontas"].fazer(b.nucleo, c, { importacao: b.imp.id });
  assert.equal(ok.modo, "lote");
  assert.deepEqual(await resumo(m), await resumo(b));
});

test("resposta AMBÍGUA do lote (gravou e depois falhou): a reserva individual não aplica de novo — sem venda, lançamento ou recebível duplicado", async () => {
  const m = await cenario();
  const original = console.warn; console.warn = () => {};
  try {
    // o lote GRAVA tudo e a resposta se perde (rede caiu depois do COMMIT): o chamador vê uma exceção
    const ambiguo = { ...m.nucleo, aprovarEAplicarPropostasEmLote: async (cx, e) => { await m.nucleo.aprovarEAplicarPropostasEmLote(cx, e); throw new Error("conexão perdida após o COMMIT"); } };
    const r = await ESCRITAS["/propostas/aprovar-e-aplicar-prontas"].fazer(ambiguo, c, { importacao: m.imp.id });
    assert.equal(r.modo, "reserva-individual");
    assert.equal(r.falhas.length, 0);
    const b = await cenario();
    await ESCRITAS["/propostas/aprovar-e-aplicar-prontas"].fazer(b.nucleo, c, { importacao: b.imp.id });
    assert.deepEqual(await resumo(m), await resumo(b), "mesmo resultado financeiro de uma aplicação normal: nada em dobro");
    const hist = await m.nucleo.consultarHistorico(c, { registroTipo: "PROPOSTA", registroId: m.propostas[0].id });
    assert.deepEqual(hist.filter((h) => h.evento === "MUDANCA_ESTADO").map((h) => h.depois.estado), ["APROVADA", "APLICADA"], "uma aprovação e uma aplicação apenas");
  } finally { console.warn = original; }
});

// Fechamento TARDIO: a competência estava aberta quando as propostas foram geradas e foi homologada antes da aplicação. O produto
// impede esse estado pelo caminho normal (homologar exige nenhuma operação importada pendente); aqui o fechamento é gravado direto
// no repositório em memória para provar que a GUARDA de escrita do lote recusa como a do caminho individual. Só em memória
// (no PostgreSQL a mudança de estado direto é barrada pelos gatilhos, e a trava COMPARTILHADA já impede a corrida real).
const EM_PG = process.env.FV2_REPOSITORIO === "postgres";
async function fecharTardiamente(m) {
  await m.nucleo.alterarEstadoDaCompetencia(c, { competencia: "2026-11", novoEstado: "FECHAMENTO_PRELIMINAR" });
  await m.repositorio.transacao(async (tx) => {
    const [comp] = await tx.listar(c, "COMPETENCIA", { onde: { competencia: "2026-11" } });
    await tx.atualizar("COMPETENCIA", { ...comp, estado: "FECHAMENTO_HOMOLOGADO", versao: comp.versao + 1 }, comp.versao);
  }, { escopo: c });
}

test("competência fechada DEPOIS de gerar as propostas: o lote recusa cada uma como o caminho individual — nada gravado", { skip: EM_PG && "fechamento direto só em memória" }, async () => {
  const lote = await cenario();
  const indiv = await cenario();
  assert.ok(lote.propostas.length > 0, "propostas geradas com a competência aberta");
  await fecharTardiamente(lote); await fecharTardiamente(indiv);
  const antes = await resumo(lote);
  const r = await lote.nucleo.aprovarEAplicarPropostasEmLote(c, { propostaIds: lote.propostas.map((p) => p.id), justificativa: "Lote." });
  assert.equal(r.filter((x) => x.aplicada).length, 0, "nenhuma aplicada em competência homologada");
  assert.deepEqual([...new Set(r.map((x) => x.erro?.codigo))], [CODIGO.COMPETENCIA_HOMOLOGADA]);
  await rejeita(indiv.nucleo.aprovarEAplicarProposta(c, { propostaId: indiv.propostas[0].id, justificativa: "Individual." }), CODIGO.COMPETENCIA_HOMOLOGADA);
  assert.deepEqual(await resumo(lote), antes, "nenhuma venda, lançamento ou mudança de estado ficou gravado");
  // pela rota (o que o usuário aciona): falha por proposta, nenhuma aplicada, e nada vira "aplicado" sem ter sido
  const rota = await ESCRITAS["/propostas/aprovar-e-aplicar-prontas"].fazer(lote.nucleo, c, { importacao: lote.imp.id });
  assert.equal(rota.aplicadas, 0);
  assert.equal(rota.falhas.length, lote.propostas.length);
  assert.equal(rota.modo, "lote", "recusa de domínio não aciona a reserva lenta");
});
