// 04/12/2026 — Central iFood multiloja (tela): seletor Consolidado/lojas, painel de uma loja, linha "Parcial" e área de importação
// por loja. Números prontos do servidor; dados 100% SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { plataformaNova, seletorDeLoja } from "../financeiro-v2/telasFontePlataforma.js";

const loja = (id, nome, bruto, pedidos, semDados = []) => ({
  loja: id, nome, principal: id === "LOJA-A", nomeDefinido: true,
  totais: { brutoCentavos: bruto, pedidos, cancelamentos: 0, ticketMedioCentavos: Math.round(bruto / pedidos), liquidoCentavos: bruto - 100, comissoesCentavos: 100, repassePrevistoCentavos: bruto - 100, repasseRealizadoCentavos: null },
  cobertura: { diasComDados: ["2026-11-03"], diasSemDados: semDados, diasNaoAplicados: [] },
  serieDiaria: [{ data: "2026-11-03", pedidos, cancelamentos: 0, brutoCentavos: bruto, liquidoCentavos: bruto - 100, aplicado: true }],
  repasses: [], importacoes: [{ id: "i1", periodoInicio: "2026-11-01", periodoFim: "2026-11-17", estado: "IMPORTADO", registros: 4 }], pendencias: [],
});
const D = {
  canal: "IFOOD", competencia: "2026-11", situacao: "CONFIRMADO", fonteOficial: "Relatório sintético",
  totais: { brutoCentavos: 16000, pedidos: 5, cancelamentos: 0, liquidoCentavos: 15800 }, serieDiaria: [], pendencias: [],
  lojas: [loja("LOJA-A", "Loja Sintética A", 10000, 2), loja("LOJA-B", "Loja Sintética B", 6000, 3, ["2026-11-05"])],
};

test("seletor aparece com duas lojas e marca a atual; uma loja só não tem seletor", () => {
  const h = seletorDeLoja(D, "LOJA-B");
  assert.match(h, /Consolidado/);
  assert.match(h, /data-loja-ifood="LOJA-B" aria-current="page"/);
  assert.equal(seletorDeLoja({ ...D, lojas: [D.lojas[0]] }, ""), "");
});

test("Consolidado lista as lojas e sinaliza a loja parcial (ausente não é zero)", () => {
  const h = plataformaNova(D, { aba: "visao" });
  assert.match(h, /Faturamento por loja/);
  assert.match(h, /Parcial: 1 dia\(s\) sem relatório/);
  assert.match(h, /faturamento ÷ pedidos \(não a média dos tickets\)/);
});

test("aba de uma loja mostra só os números dela e o caminho para importar", () => {
  const h = plataformaNova(D, { aba: "visao", loja: "LOJA-B" });
  assert.match(h, /Indicadores de Loja Sintética B/);
  assert.match(h, /sem dados, não zero/);
  assert.doesNotMatch(h, /Faturamento por loja/);
  const imp = plataformaNova(D, { aba: "importacoes", loja: "LOJA-B" });
  assert.match(imp, /conferidos com a loja <strong>Loja Sintética B<\/strong>/);
});
