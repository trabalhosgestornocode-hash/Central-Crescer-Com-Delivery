// MOVA — INTELIGÊNCIA CONTEXTUAL no MOTOR (01/12/2026): tipo de operação (sangria/cofre nunca viram despesa), cobrança em texto não é
// dado restrito e falas curtas sobre a operação em aberto. Financeiro v2 REAL em memória, banco do MOVA no PostgreSQL isolado, IA
// SIMULADA, Gateway simulado. Tudo sintético.
import assert from "node:assert/strict";
import { ALFA, FIN, ORG, base, cenario, gw, t } from "./helpers/operacao.js";

const texto = (intencao, extra = {}) => base({ intencao, tipoDocumento: "OUTRO", dataPagamento: "2026-10-10", competencia: "2026-10", ...extra });
const propostas = (s) => s.mova.armazenamento.propostas.listar({ organizacaoId: ORG, unidadeId: ALFA });

t("MI-1 sangria, recolhimento ao cofre e depósito bancário NUNCA viram proposta de despesa: orientação com o fundo fixo de R$ 106,00", async () => {
  const s = await cenario({ responder: () => texto("INFORMAR_PAGAMENTO", { valorCentavos: 50000 }) });
  for (const frase of ["sangria do caixa R$ 500,00 alfa", "recolhi R$ 500,00 ao cofre alfa", "depositei o dinheiro do caixa no Itaú R$ 500,00 alfa"]) {
    await s.enviar(gw({ texto: `Mova, ${frase}` }));
    const h = await s.ultima();
    assert.equal(h.decisao, "ORIENTACAO", `${frase}: ${JSON.stringify(h)}`);
    assert.match(h.motivo, /^MOVIMENTACAO_PATRIMONIAL_/, frase);
  }
  assert.match((await s.saida()).at(-1).texto, /não uma despesa.*não entra no resultado/s);
  assert.equal((await propostas(s)).length, 0, "nenhuma proposta de despesa");
  assert.equal(s.cliente.pedidos.length, 0, "decidido pelo texto: nenhuma chamada de IA");
  assert.equal((await s.m.nucleo.consultarRegistros(s.c(ORG, ALFA), { tipo: "OBRIGACAO" })).length, 0, "nada no Financeiro");
  await s.mova.armazenamento.historico.todos();
});

t("MI-2 cobrança colada em texto (com a chave Pix do fornecedor) não é bloqueada como DADO_RESTRITO; pedir a chave continua bloqueado", async () => {
  const s = await cenario({ responder: () => texto("OUTRA") });
  await s.enviar(gw({ texto: "Mova, Cobrança da Distribuidora Alfa: boleto de R$ 1.250,00 vence 10/12, pagar via chave pix 11.222.333/0001-44 alfa" }));
  assert.notEqual((await s.ultima()).motivo, "DADO_RESTRITO");
  await s.enviar(gw({ texto: "Mova, qual a chave pix do fornecedor? alfa" }));
  assert.equal((await s.ultima()).motivo, "DADO_RESTRITO");
});

t("MI-3 reembolso em texto vai para REVISÃO humana (solicitação), nunca despesa", async () => {
  const s = await cenario({ responder: () => texto("INFORMAR_PAGAMENTO", { valorCentavos: 4000 }) });
  await s.enviar(gw({ texto: "Mova, reembolso do Pedro R$ 40,00 alfa" }));
  const h = await s.ultima();
  assert.deepEqual([h.decisao, h.motivo], ["PROPOSTA", "SOLICITACAO_DE_REVISAO"], JSON.stringify(h));
  assert.match((await s.saida()).filter((r) => r.destino === FIN).at(-1).texto, /reembolso.*não lancei despesa/s);
  assert.ok((await propostas(s)).every((p) => p.tipo === "SOLICITACAO_DE_REVISAO"));
});

t("MI-4 fala contextual sem nenhuma operação em aberto: o fluxo normal segue, nada é inventado ('Já foi pago' não vira 'não há proposta')", async () => {
  const s = await cenario({ responder: () => texto("OUTRA") });
  await s.enviar(gw({ texto: "Mova, Já foi pago" }));
  assert.ok(!String((await s.ultima())?.motivo ?? "").startsWith("FALA_"), JSON.stringify(await s.ultima()));
  
});
