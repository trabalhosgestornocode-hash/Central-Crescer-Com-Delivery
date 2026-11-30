// Comparação entre períodos (30/11/2026): a tela só MOSTRA o que o servidor calculou — variação, motivo de não comparar, erro isolado.
import { test } from "node:test";
import assert from "node:assert/strict";
import { comparacaoFonte, kpi } from "../financeiro-v2/telasFontes.js";

const comp = (extra) => ({ modo: "PERIODO_ANTERIOR", rotulo: "Período imediatamente anterior", diasNaJanela: 7, diasPareados: 7, comparavel: true, completo: true, motivo: null, ...extra });
const DADOS = {
  fonte: "IFOOD", campos: ["brutoCentavos", "pedidos", "comissoesCentavos"], observacao: "Só entram dias aplicados ao Financeiro; dia sem dado não é tratado como zero.",
  comparacoes: [
    comp({ variacoes: { brutoCentavos: { atualCentavos: 200000, referenciaCentavos: 100000, diferencaCentavos: 100000, variacaoCentesimos: 10000 }, pedidos: { atualCentavos: 70, referenciaCentavos: 80, diferencaCentavos: -10, variacaoCentesimos: -1250 }, comissoesCentavos: { atualCentavos: 24000, referenciaCentavos: 12000, diferencaCentavos: 12000, variacaoCentesimos: 10000 } } }),
    comp({ modo: "MES_ANTERIOR", rotulo: "Mesmo período do mês anterior", comparavel: false, diasPareados: 0, motivo: "Não há dia com dado na janela atual e no dia equivalente do período de referência." }),
    comp({ modo: "ANO_ANTERIOR", rotulo: "Mesmo período do ano anterior", completo: false, diasPareados: 5, motivo: "Comparação só entre os 5 de 7 dia(s) que têm dado nos dois períodos; dia sem dado não é tratado como zero.", variacoes: { brutoCentavos: { atualCentavos: 1, referenciaCentavos: 0, diferencaCentavos: 1, variacaoCentesimos: null }, pedidos: { atualCentavos: null, referenciaCentavos: null, diferencaCentavos: null, variacaoCentesimos: null }, comissoesCentavos: { atualCentavos: 1, referenciaCentavos: 1, diferencaCentavos: 0, variacaoCentesimos: 0 } } }),
  ],
};

test("comparação: mostra as três janelas, variação formatada e o motivo quando não comparável", () => {
  const h = comparacaoFonte({ dados: DADOS });
  assert.match(h, /Período imediatamente anterior/); assert.match(h, /Mesmo período do mês anterior/); assert.match(h, /Mesmo período do ano anterior/);
  assert.match(h, /▲ 100,00%/, "variação calculada no servidor, só formatada");
  assert.match(h, /▼ 12,50%/);
  assert.match(h, /Não comparável: Não há dia com dado/);
  assert.match(h, /5 de 7 dia\(s\)/, "comparação parcial explica quantos dias entraram");
});

test("comparação: deduções que sobem são 'ruins'; referência zero não mostra percentual; sem dado é '—', nunca zero", () => {
  const h = comparacaoFonte({ dados: DADOS });
  assert.match(h, /kpi-delta--bom[^>]*>▲ 100,00%/, "faturamento subindo é bom");
  assert.match(h, /kpi-delta--ruim[^>]*>▲ 100,00%/, "comissão subindo é ruim");
  assert.match(h, /kpi-delta--bom[^>]*title="R\$ 0,01">▲<\/span>/, "referência zero: seta sem percentual inventado");
  assert.ok(!/NaN|undefined|Infinity/.test(h));
});

test("comparação: erro fica isolado no próprio cartão; sem dados não desenha nada", () => {
  const e = comparacaoFonte({ dados: null, erro: "Falha simulada." });
  assert.match(e, /Comparação com outros períodos/); assert.match(e, /Falha simulada/);
  assert.equal(comparacaoFonte({ dados: null }), "");
});

test("indicador mostra a variação recebida do servidor e não calcula nada sozinho", () => {
  const h = kpi({ rotulo: "Bruto", valor: 150000, variacao: { variacaoCentesimos: 5000, diferencaCentavos: 50000 } });
  assert.match(h, /▲ 50,00%/);
  assert.ok(!/kpi-delta/.test(kpi({ rotulo: "Bruto", valor: 150000 })), "sem base de comparação: sem seta");
  assert.ok(!/kpi-delta/.test(kpi({ rotulo: "Bruto", valor: 150000, variacao: { variacaoCentesimos: null, diferencaCentavos: null } })));
});
