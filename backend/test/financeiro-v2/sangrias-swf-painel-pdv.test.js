// Painel de sangrias do PDV na Visão Geral: grupos exclusivos cuja soma fecha com o total do PDV. Dados SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resumoDeSangriasDoPdv } from "../../src/modules/financeiro-v2/aplicacao/sangriasSwf.js";

const item = (valorCentavos, naturezaSugerida, extra = {}) => ({ valorCentavos, naturezaSugerida, classificacaoProvisoria: false, situacao: "JA_LANCADA_PELA_IMPORTACAO", situacaoPagamento: "PAGO", ...extra });

test("sangrias do PDV separadas por destino; soma dos grupos = total do PDV; sem presumir despesa nem reforço", () => {
  const itens = [
    item(12000, "DESPESA"), item(3000, "DESPESA"), item(7500, "BENEFICIO"), item(50000, "TRANSFERENCIA", { situacao: "NOVA", situacaoPagamento: "A_CONFERIR" }),
    item(24000, "DESPESA", { classificacaoProvisoria: true }), item(600, "DESPESA", { classificacaoProvisoria: true }), item(10000, "ADIANTAMENTO", { situacao: "NOVA", situacaoPagamento: "A_CONFERIR" }),
    item(900, "A_CLASSIFICAR", { situacao: "NOVA", situacaoPagamento: "A_CONFERIR" }),
  ];
  const r = resumoDeSangriasDoPdv(itens);
  const total = itens.reduce((s, i) => s + i.valorCentavos, 0);
  assert.deepEqual(r.registradasNoPdv, { quantidade: 8, totalCentavos: total });
  assert.deepEqual(r.despesasPagasEmDinheiro, { quantidade: 2, totalCentavos: 15000 });
  assert.deepEqual(r.beneficios, { quantidade: 1, totalCentavos: 7500 });
  assert.deepEqual(r.transferenciasAoCofre, { quantidade: 1, totalCentavos: 50000 });
  assert.deepEqual(r.adiantamentos, { quantidade: 1, totalCentavos: 10000 });
  assert.deepEqual(r.aguardandoClassificacao, { quantidade: 3, totalCentavos: 24000 + 600 + 900 });
  const soma = ["despesasPagasEmDinheiro", "beneficios", "transferenciasAoCofre", "adiantamentos", "aguardandoClassificacao"].reduce((s, k) => s + r[k].totalCentavos, 0);
  assert.equal(soma, total, "grupos exclusivos fecham com o total do PDV");
  assert.equal(r.reforcosDeCaixa, null, "reforço não informado ≠ zero");
  assert.equal(r.fundoFixoCentavos, 10600);
  assert.deepEqual(r.aindaNaoLancadas, { quantidade: 3, totalCentavos: 50000 + 10000 + 900 });
});
