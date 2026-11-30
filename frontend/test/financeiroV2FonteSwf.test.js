// Central analítica do SWF (30/11/2026): Balcão é total do período (nunca por dia), 45 é controle, iFood/99Food no SWF só conferência. Dados SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as can from "../financeiro-v2/telasCanais.js";
import { ABAS_SWF } from "../financeiro-v2/telasFonteSwf.js";

const canal = (v, q) => ({ valorCentavos: v, quantidade: q });
const periodo = (extra = {}) => ({
  periodoInicio: "2026-11-01", periodoFim: "2026-11-15", totalCentavos: 900000, porCanal: { BALCAO: canal(600000, 60), IFOOD: canal(200000, 20), NOVENTA_E_NOVE_FOOD: canal(100000, 10) },
  balcao: { ...canal(600000, 60), ticketCentavos: 10000, situacao: "APLICADO" }, formas: { linhas: [{ grupo: "RECEBIDO_PELA_LOJA", forma: "PIX", valorCentavos: 400000, percentualCentesimos: 4444 }, { grupo: "RECEBIDO_PELA_LOJA", forma: "DINHEIRO", valorCentavos: 300000, percentualCentesimos: 3333 }, { grupo: "PLATAFORMA_IFOOD", forma: "OUTRA", valorCentavos: 200000, percentualCentesimos: 2222 }], grupos: [{ grupo: "RECEBIDO_PELA_LOJA", valorCentavos: 700000, percentualCentesimos: 7778 }, { grupo: "PLATAFORMA_IFOOD", valorCentavos: 200000, percentualCentesimos: 2222 }], porGrupo: { RECEBIDO_PELA_LOJA: 700000, PLATAFORMA_IFOOD: 200000 }, porForma: { "RECEBIDO_PELA_LOJA|PIX": 400000, "RECEBIDO_PELA_LOJA|DINHEIRO": 300000, "PLATAFORMA_IFOOD|OUTRA": 200000 }, totalCentavos: 900000 },
  diasDo45: 2, diasNoPeriodo: 15,
  comparacoes: [{ codigo: "TOTAL_76_X_03", descricao: "Total do 76 × total das formas (03)", aCentavos: 900000, bCentavos: 900000, diferencaCentavos: 0, situacao: "CONFERE", explicacao: null }, { codigo: "RECEBIDO_PELA_LOJA_X_BALCAO", descricao: "Formas da loja × Balcão", aCentavos: 700000, bCentavos: 600000, diferencaCentavos: 100000, situacao: "PENDENTE_DE_INVESTIGACAO", explicacao: "Pedidos pagos na entrega." }],
  ...extra,
});
const resumoSwf = { balcaoAplicadoCentavos: 600000, periodosAplicados: 1, total76Centavos: 900000, controleDiarioCentavos: 90000, diasComControle: 2, composicao: { baseAplicada: true, porCanalCentavos: { BALCAO: 600000, IFOOD: 200000, NOVENTA_E_NOVE_FOOD: 100000 }, porCanalCentesimos: { BALCAO: 6667, IFOOD: 2222, NOVENTA_E_NOVE_FOOD: 1111 } } };
const dados = (extra = {}) => ({ mes: "2026-11", usaSwf: true, importado: true, periodos: [periodo()], regras: [], resumo: resumoSwf, dias: [
  { data: "2026-11-02", faturamentoTodosCanaisCentavos: 50000, produtosCentavos: 45000, entregasCentavos: 5000, descontosCentavos: 0, combosCentavos: 0, fecha: true },
  { data: "2026-11-03", faturamentoTodosCanaisCentavos: 40000, produtosCentavos: 38000, entregasCentavos: 1000, descontosCentavos: 0, combosCentavos: 0, fecha: false }], ...extra });
const CTX = (aba) => ({ aba, permissoes: [] });

test("SWF: todas as abas renderizam sem texto de erro; Balcão é total do período, não por dia", () => {
  for (const [aba] of ABAS_SWF.filter(([k]) => k !== "sangrias")) {
    const h = can.swf(dados(), CTX(aba));
    assert.doesNotMatch(h, /undefined|NaN|\[object/, aba);
    assert.match(h, new RegExp(`data-aba="${aba}"`));
  }
  const pres = can.swf(dados(), CTX("presencial"));
  assert.match(pres, /total do período/);
  assert.match(pres, /não reparte/);
  assert.match(can.swf(dados(), CTX("visao")), /Faturamento do Balcão/);
  assert.match(can.swf(dados(), CTX("caixa")), /Não é faturamento do Balcão/);
});

test("SWF: iFood/99Food só conferência; diferença pendente não é presumida; formas por forma", () => {
  const conf = can.swf(dados(), CTX("conferencia"));
  assert.match(conf, /só conferência/);
  assert.match(conf, /Pendente de investigação/);
  assert.match(conf, /nunca são receita/);
  const f = can.swf(dados(), CTX("formas"));
  assert.match(f, /Pix/); assert.match(f, /Dinheiro/);
});

test("SWF: sem importação é cobertura, nunca zero; período não aplicado não entra no Balcão; gaveta do dia", () => {
  const vazio = can.swf(dados({ importado: false, periodos: [], dias: [] }), CTX("visao"));
  assert.match(vazio, /Ausência de dados não é faturamento zero/);
  const naoAplicado = can.swf(dados({ periodos: [periodo({ balcao: { ...canal(600000, 60), situacao: "PROPOSTA_ABERTA" } })] }), CTX("visao"));
  assert.match(naoAplicado, /Nenhum período aplicado/);
  assert.match(can.gavetaDiaFonte(dados(), "2026-11-03"), /Não fecha com o total/);
  assert.match(can.gavetaDiaFonte(dados(), "2026-11-20"), /Ausência de dado/);
  assert.match(can.swf({ usaSwf: false }, CTX("visao")), /não usa o SWF/);
});
