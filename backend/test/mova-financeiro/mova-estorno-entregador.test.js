// MOVA (28/11/2026, PR #254 — autorizado pelo proprietário): comunicação individual de ESTORNO / REVERSÃO de baixa ao entregador.
// O aviso de pagamento que ainda não saiu é CANCELADO (inclusive na fila); o entregador só recebe a correção se JÁ tinha recebido a
// confirmação; a gerência recebe um aviso com o tipo (bancário comprovado × reversão administrativa) e a situação atual; nada repete;
// novo pagamento depois do estorno é comunicado normalmente. Financeiro v2 real em memória, banco isolado do MOVA, Gateway simulado.
import assert from "node:assert/strict";
import { ALFA, t } from "./helpers/operacao.js";
import { GRUPO_ALFA, MAURICIO, S2, SEG, ativar, cenario } from "./helpers/cenarioEntregadores.js";

const textos = async (s, destino) => (await s.saida(destino)).map((x) => x.texto);
const liquidacao = async (s, semana = SEG) => (await s.real.consultarBaixasDeEntregadores(s.adm(ALFA), {})).itens.find((q) => q.semanaInicio === semana && q.entregador.chave === "mauricio");
const eventos = async (s) => (await s.banco.pool.query("select tipo, destino, estado, ultimo_erro from mova.notificacao_pagamento where unidade_id = $1 order by criado_em, id", [ALFA])).rows;
const depois = (s, min) => { s.estado.agora = new Date(Date.parse(s.estado.agora) + min * 60000).toISOString(); };

t("ET-1 estorno ANTES do envio: a confirmação na fila é cancelada (SUPRIMIDA), o entregador não recebe nada errado e a gerência sabe disso", async () => {
  const s = await cenario();
  await ativar(s);
  const o = await s.liberar(ALFA, SEG, "mauricio", "Mauricio Sintetico", 1500);
  await s.pagar(ALFA, o, 1500);
  await s.passada(); // confirmação enfileirada (ainda PENDENTE na fila)
  assert.equal((await s.saida(MAURICIO))[0].estado, "PENDENTE");
  depois(s, 5);
  await s.real.estornarLiquidacao(s.adm(ALFA), { liquidacaoId: (await liquidacao(s)).liquidacaoId, justificativa: "Baixa lançada por engano." });
  await s.passada(); await s.passada();
  const priv = await s.saida(MAURICIO);
  assert.deepEqual(priv.map((x) => x.estado), ["SUPRIMIDA"], "a confirmação nunca sai e nenhuma correção é enviada");
  const ev = await eventos(s);
  assert.ok(ev.some((e) => e.tipo === "PAGAMENTO" && e.estado === "CANCELADO" && e.ultimo_erro === "ESTORNO_DA_BAIXA"));
  assert.ok(ev.filter((e) => e.tipo === "AVISO_GRUPO").every((e) => e.estado === "CANCELADO"), "o aviso de pagamento da gerência também é cancelado");
  const g = await textos(s, GRUPO_ALFA);
  assert.equal(g.length, 1);
  assert.match(g[0], /↩️ Estorno de pagamento/);
  assert.match(g[0], /confirmação de pagamento que ainda não tinha saído foi cancelada/);
});

t("ET-2 estorno BANCÁRIO comprovado (documento registrado) depois da confirmação: correção ao entregador diz 'estornado pelo banco'; novo pagamento depois é avisado normalmente", async () => {
  const s = await cenario();
  await ativar(s);
  const o = await s.liberar(ALFA, SEG, "mauricio", "Mauricio Sintetico", 1500);
  await s.pagar(ALFA, o, 1500);
  await s.passada(); await s.marcar(MAURICIO, "ENVIADA"); await s.passada();
  depois(s, 5);
  const doc = (await s.real.detalharFechamentoDoEntregador(s.adm(ALFA), { inicio: SEG, entregador: "mauricio" })).documentos[0].id;
  await s.real.estornarLiquidacao(s.adm(ALFA), { liquidacaoId: (await liquidacao(s)).liquidacaoId, documentoId: doc, justificativa: "PIX devolvido pelo banco." });
  await s.passada(); await s.marcar(MAURICIO, "ENVIADA"); await s.passada(); await s.passada();
  const priv = await textos(s, MAURICIO);
  assert.equal(priv.length, 2);
  assert.match(priv[1], /O pagamento informado foi estornado pelo banco/);
  assert.match(priv[1], /Valor estornado: R\$ 15,00/);
  assert.match(priv[1], /Situação atual: pagamento pendente — saldo a pagar R\$ 15,00/);
  assert.match((await textos(s, GRUPO_ALFA)).find((x) => /Estorno/.test(x)), /estorno bancário confirmado/);
  // novo pagamento depois do estorno: comunicado como uma baixa normal (e só ela)
  depois(s, 5);
  await s.pagar(ALFA, o, 1500, "2026-11-18");
  await s.passada();
  const agora = await textos(s, MAURICIO);
  assert.equal(agora.length, 3);
  assert.match(agora[2], /Seu pagamento foi realizado com sucesso!/);
  assert.match(agora[2], /Valor pago: R\$ 15,00/);
});

t("ET-3 multi-semana: a confirmação agrupada ainda não enviada perde só a semana estornada; a semana válida é avisada de novo com o retrato atual", async () => {
  const s = await cenario();
  await ativar(s);
  const o1 = await s.liberar(ALFA, SEG, "mauricio", "Mauricio Sintetico", 1500);
  const o2 = await s.liberar(ALFA, S2, "mauricio", "Mauricio Sintetico", 600);
  const { movimentacao: mov } = await s.real.registrarMovimentacao(s.adm(ALFA), { contaId: s.contas[ALFA], dataEfetiva: "2026-11-18", sentido: "SAIDA", valorCentavos: 2100, natureza: "PAGAMENTO", descricao: "PIX agrupado sintetico" });
  const doc = (await s.real.detalharFechamentoDoEntregador(s.adm(ALFA), { inicio: SEG, entregador: "mauricio" })).documentos[0].id;
  await s.real.vincularPagamentoDoExtrato(s.adm(ALFA), { movimentacaoId: mov.id, versaoMovimentacao: mov.versao, alocacoes: [{ obrigacaoId: o1, valorCentavos: 1500 }, { obrigacaoId: o2, valorCentavos: 600 }], documentoId: doc, justificativa: "Baixa agrupada de teste.", confirmar: true });
  await s.passada();
  depois(s, 5);
  await s.real.estornarLiquidacao(s.adm(ALFA), { liquidacaoId: (await liquidacao(s, S2)).liquidacaoId, justificativa: "Semana 09/11 alocada por engano." });
  await s.passada(); await s.marcar(MAURICIO, "ENVIADA"); await s.passada();
  const priv = await s.saida(MAURICIO);
  assert.deepEqual(priv.map((x) => x.estado), ["SUPRIMIDA", "ENVIADA"]);
  assert.match(priv[1].texto, /Período: 02\/11\/2026 a 08\/11\/2026/);
  assert.match(priv[1].texto, /Valor pago: R\$ 15,00/);
  assert.doesNotMatch(priv[1].texto, /09\/11/);
  assert.equal((await s.banco.pool.query("select count(*)::int c from mova.auditoria where acao = 'NOTIFICACAO_PAGAMENTO_SUBSTITUIDA'")).rows[0].c, 1);
});

t("ET-4 confirmação com FALHA (aguardando resolução) e depois estorno: a falha antiga é cancelada (sai da lista crítica) e o entregador não recebe correção", async () => {
  const s = await cenario();
  await ativar(s);
  const o = await s.liberar(ALFA, SEG, "mauricio", "Mauricio Sintetico", 1500);
  await s.pagar(ALFA, o, 1500);
  await s.passada(); await s.marcar(MAURICIO, "FALHOU"); await s.passada();
  assert.equal((await s.mova.pagamentos.pendentesDeResolucao({ organizacaoId: s.adm(ALFA).organizacaoId, unidadeId: ALFA })).length, 1);
  depois(s, 5);
  await s.real.estornarLiquidacao(s.adm(ALFA), { liquidacaoId: (await liquidacao(s)).liquidacaoId, justificativa: "Pagamento não realizado." });
  await s.passada(); await s.passada();
  assert.equal((await s.mova.pagamentos.pendentesDeResolucao({ organizacaoId: s.adm(ALFA).organizacaoId, unidadeId: ALFA })).filter((x) => x.tipo !== "ESTORNO").length, 0, "a falha antiga não fica para reenvio com informação errada");
  assert.deepEqual((await s.saida(MAURICIO)).map((x) => x.estado), ["FALHOU"], "nenhuma correção: ele não viu a confirmação");
  assert.match((await textos(s, GRUPO_ALFA)).at(-1), /confirmação de pagamento que ainda não tinha saído foi cancelada/);
});

t("ET-5 idempotência: várias passadas e reinício do processo não duplicam a correção, o aviso da gerência nem os cancelamentos", async () => {
  const s = await cenario();
  await ativar(s);
  const o = await s.liberar(ALFA, SEG, "mauricio", "Mauricio Sintetico", 1500);
  await s.pagar(ALFA, o, 1500);
  await s.passada(); await s.marcar(MAURICIO, "ENVIADA"); await s.passada();
  depois(s, 5);
  await s.real.estornarLiquidacao(s.adm(ALFA), { liquidacaoId: (await liquidacao(s)).liquidacaoId, justificativa: "Correção de teste." });
  await s.passada();
  s.reiniciar();
  await s.passada(); await s.marcar(MAURICIO, "ENVIADA"); await s.passada();
  s.reiniciar();
  await s.passada(); await s.passada();
  assert.equal((await s.saida(MAURICIO)).length, 2, "confirmação + uma correção");
  assert.equal((await textos(s, GRUPO_ALFA)).filter((x) => /Estorno/.test(x)).length, 1);
  assert.equal((await eventos(s)).filter((e) => e.tipo === "ESTORNO").length, 2, "um evento ao entregador e um à gerência");
});
