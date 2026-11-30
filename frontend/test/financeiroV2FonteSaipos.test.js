// Central analítica da SAIPOS (30/11/2026): série diária do servidor, abas, ausência ≠ zero e regras de origem. Dados SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as can from "../financeiro-v2/telasCanais.js";
import { ABAS_SAIPOS_NOVAS } from "../financeiro-v2/telasFonteSaipos.js";
import { CONSULTAS } from "../../backend/src/modules/fv2-integracao/consultas.js";
import { ESCRITAS } from "../../backend/src/modules/fv2-integracao/escritas.js";
import { ctx as ctxBackend, montar } from "../../backend/test/financeiro-v2/helpers/cenario.js";

const F = (aba) => ({ aba, inicio: "2026-11-01", fim: "2026-11-30" });
const CTX = { competencia: "2026-11", hoje: "2026-11-30", permissoes: [] };

test("payload REAL: a série diária fecha com o total do canal e as abas renderizam sem texto de erro", async () => {
  const c = ctxBackend();
  const { nucleo: n } = montar({ relogio: () => new Date("2026-11-25T15:00:00.000Z") });
  await ESCRITAS["/configuracoes/unidade"].fazer(n, c, { nomeExibicao: "Unidade sintética", justificativa: "Teste." });
  for (const [data, v] of [["2026-11-06", "50,00"], ["2026-11-07", "70,00"]]) {
    await ESCRITAS["/faturamento-manual/registrar"].fazer(n, c, { data, caixa: "1", canal: "BALCAO", justificativa: "Sem relatório ainda (sintético)", din_vendas: v });
  }
  const d = await CONSULTAS["/saipos"](n, c, { periodoInicio: "2026-11-01", periodoFim: "2026-11-30" });
  assert.ok(Array.isArray(d.serieDiaria));
  const soma = (canal) => d.serieDiaria.reduce((s, x) => s + x[canal].brutoCentavos, 0);
  for (const canal of ["BALCAO", "ANOTA_AI"]) assert.equal(soma(canal), d.canais[canal].brutoCentavos ?? 0, canal);
  assert.deepEqual(d.serieDiaria.map((x) => x.data), [...d.serieDiaria.map((x) => x.data)].sort());
  for (const [aba] of ABAS_SAIPOS_NOVAS.filter(([k]) => !["sangrias", "importacoes", "fechamento"].includes(k))) {
    const html = can.saipos(d, F(aba), CTX);
    assert.doesNotMatch(html, /undefined|NaN|\[object/, aba);
    assert.match(html, new RegExp(`data-aba="${aba}"`));
  }
  const diario = can.saipos(d, F("diario"), CTX);
  assert.match(diario, /06\/11\/2026/);
  assert.match(diario, /data-gaveta-dia="2026-11-06"/);
  assert.match(can.gavetaDiaFonte(d, "2026-11-06"), /SAIPOS · 06\/11\/2026/);
  assert.match(can.gavetaDiaFonte(d, "2026-11-20"), /Ausência de dado não significa faturamento zero/);
});

test("sem vendas: cobertura, nunca zero; iFood/99Food do relatório SAIPOS só como conferência", () => {
  const d = { canais: {}, serieDiaria: [], cards: {}, soConferencia: { IFOOD: { pedidos: 3, totalCentavos: 9000 }, NOVENTA_E_NOVE_FOOD: { pedidos: 0, totalCentavos: 0 } }, importacoes: [], propostas: { abertas: 0 }, divergencias: [] };
  assert.match(can.saipos(d, F("visao"), CTX), /não é zero confirmado/);
  const canais = can.saipos(d, F("canais"), CTX);
  assert.match(canais, /não é somado aqui|não\*\* é somado|<strong>não<\/strong> é somado aqui/);
  assert.match(can.saipos(d, F("formas"), CTX), /Pago Online via Pix/);
  assert.match(can.saipos(d, F("operadoras"), CTX), /Operadoras e Taxas/);
});

test("sangrias e reforços: separados, nunca faturamento; sem dados não vira zero", () => {
  const m = { dias: [{ data: "2026-11-02", retiradas: { quantidade: 1, totalCentavos: 5000 }, reforcos: { quantidade: 1, totalCentavos: 10000 }, transferencias: { quantidade: 0, totalCentavos: 0 }, itens: [{}, {}] }], totais: { retiradas: { quantidade: 1, totalCentavos: 5000 }, reforcos: { quantidade: 1, totalCentavos: 10000 }, transferencias: { quantidade: 0, totalCentavos: 0 }, desconhecidas: { quantidade: 0, totalCentavos: 0 } }, fundoFixoCentavos: 10600 };
  const html = can.saipos(m, F("sangrias"), { ...CTX, movimentos: m });
  assert.match(html, /Retiradas \(sangrias\)/);
  assert.match(html, /Retirada ≠ faturamento/);
  assert.match(html, /R\$\s*106,00/);
  assert.match(can.saipos(null, F("sangrias"), { ...CTX, movimentos: null }), /Sem dados de movimentação/);
});
