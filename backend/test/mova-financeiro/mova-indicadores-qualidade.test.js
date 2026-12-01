// MOVA (01/12/2026) — indicadores de qualidade: composição pura (sem banco) e a regra de honestidade (o que não é medido diz que não é).
import assert from "node:assert/strict";
import test from "node:test";
import { consultarIndicadores, montarIndicadores } from "../../src/modules/mova-financeiro/aplicacao/indicadoresQualidade.js";

const BRUTOS = {
  eventos: { recebidos: 40, comDecisao: 37 },
  decisoes: [{ decisao: "CONSULTA", motivo: "SALDO", n: 12 }, { decisao: "PROPOSTA", motivo: "BAIXA", n: 8 }, { decisao: "EXECUTADO", motivo: "AUTONOMIA", n: 5 }, { decisao: "DUPLICADO", motivo: "MESMO_DOC", n: 3 },
    { decisao: "PEDIR_INFORMACAO", motivo: "VALOR_AUSENTE", n: 4 }, { decisao: "PEDIR_INFORMACAO", motivo: "PENDENCIA_EXPIRADA", n: 2 }, { decisao: "FALHOU", motivo: "LEITURA", n: 1 }],
  propostas: [{ estado: "APLICADA", n: 6 }, { estado: "REJEITADA", n: 2 }, { estado: "AGUARDANDO_REVISAO", n: 3 }],
  aguardando: { total: 3, antigas: 1 },
  metricas: [{ via: "DETERMINISTICA", intencao: "SALDO", n: 10 }, { via: "IA", intencao: "OUTRA", n: 4 }, { via: "FALHA", intencao: "X", n: 2 }],
  respostas: [{ categoria: "RESPOSTA", estado: "ENVIADA", n: 20 }, { categoria: "PROATIVA", estado: "ENVIADA", n: 5 }, { categoria: "PROATIVA", estado: "EXPIRADA", n: 2 }, { categoria: "RESPOSTA", estado: "FALHOU", n: 1 }],
  notificacoes: [{ estado: "ENVIADO", n: 4 }, { estado: "FALHOU", n: 1 }],
  aprovacoes: [{ acao: "APLICADA", n: 6 }, { acao: "REJEITADA", n: 2 }], filaTecnica: { falhou: 2 }, reenviosSemEntrega: 1,
};

test("IQ-1 cada etapa é um número próprio; o que não é medido declara medido=false e não inventa valor", () => {
  const i = montarIndicadores(BRUTOS, { desde: "2026-11-24", ate: "2026-12-01" });
  assert.equal(i.recebida.total, 40); assert.equal(i.processada.total, 37); assert.equal(i.processada.semDecisao, 3);
  assert.equal(i.operacaoExecutada.total, 5);
  assert.equal(i.aguardandoRevisao.total, 3); assert.equal(i.aguardandoRevisao.maisDe7Dias, 1);
  assert.equal(i.duplicidadeEvitada.total, 3);
  assert.equal(i.falhaDeInterpretacao.total, 3, "2 via FALHA + 1 decisão FALHOU");
  assert.deepEqual([i.falhaTecnica.filaFalhou, i.falhaTecnica.envioFalhou, i.falhaTecnica.envioExpirado], [2, 1, 2]);
  assert.equal(i.notificacaoEnviada.total, 25); assert.equal(i.notificacaoEnviada.notificacoesDePagamento, 4);
  assert.equal(i.notificacaoEntregue.medido, false); assert.equal(i.notificacaoEntregue.total, null, "sem recibo do Gateway: não há 'entregue'");
  assert.equal(i.notificacaoEntregue.semEntregaReportada, 1);
  assert.equal(i.intencaoCorreta.medido, false); assert.equal(i.intencaoCorreta.proxy.taxaDeRejeicao, 0.25);
  assert.equal(i.perguntaDesnecessaria.medido, false); assert.equal(i.perguntaDesnecessaria.perguntasFeitas, 6); assert.equal(i.perguntaDesnecessaria.porMotivo.VALOR_AUSENTE, 4);
  assert.equal(i.propostaObsoleta.total, 1); assert.equal(i.propostaObsoleta.pendenciasExpiradas, 2);
  assert.equal(i.intervencaoHumana.total, 8);
  assert.deepEqual(i.atendimento.porVia, { DETERMINISTICA: 10, IA: 4, FALHA: 2 });
});

test("IQ-2 sem dados não quebra e a consulta é somente leitura (sem armazenamento de leitura ⇒ indisponível; só chama coletar)", async () => {
  const vazio = montarIndicadores({});
  assert.equal(vazio.processada.total, 0); assert.equal(vazio.intencaoCorreta.proxy.taxaDeRejeicao, null);
  assert.deepEqual(await consultarIndicadores({ armazenamento: {} }), { disponivel: false, motivo: "SEM_LEITURA_DE_INDICADORES" });
  const chamadas = [];
  const r = await consultarIndicadores({ armazenamento: { indicadores: { coletar: async (p) => { chamadas.push(p); return BRUTOS; } } }, organizacaoId: "o", unidadeId: "u", desde: "a", ate: "b", geral: false });
  assert.equal(r.disponivel, true); assert.equal(r.escopo, "UNIDADE"); assert.deepEqual(chamadas, [{ organizacaoId: "o", unidadeId: "u", desde: "a", ate: "b", geral: false }]);
  assert.ok(!JSON.stringify(r).match(/@s\.whatsapp|@g\.us/), "nenhum identificador de conversa");
});
