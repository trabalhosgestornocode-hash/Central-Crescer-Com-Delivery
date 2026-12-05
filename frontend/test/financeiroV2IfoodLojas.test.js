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

// 05/12 — a aba da loja deixa de ser só leitura: pendências da loja com classificação por registro, aplicar dali, calendário de
// cobertura e conferência dos repasses (previsto × recebido). Dados SINTÉTICOS.
const comPendencia = {
  ...D.lojas[1],
  cobertura: { diasComDados: ["2026-11-03", "2026-11-04"], diasSemDados: ["2026-11-05"], diasNaoAplicados: ["2026-11-04"] },
  serieDiaria: [{ data: "2026-11-03", pedidos: 3, cancelamentos: 1, brutoCentavos: 6000, liquidoCentavos: 5900, aplicado: true }, { data: "2026-11-04", pedidos: 2, cancelamentos: 0, brutoCentavos: 4000, liquidoCentavos: 3900, aplicado: false }],
  repasses: [{ apuracaoInicio: "2026-11-02", apuracaoFim: "2026-11-08", dataPrevista: "2026-11-12", previstoCentavos: 5000, realizadoCentavos: 4900, diferencaCentavos: -100, situacao: "PARCIAL" }],
  pendencias: [{ codigo: "LANCAMENTO_SEM_CLASSIFICACAO", mensagem: "1 lançamento(s) sem classificação (ex.: ajuste): ficam pendentes até decisão por registro." }],
  pendenciasDeClassificacao: [{ chave: "registro:LOJA-B|S9|k1", tipo: "LANCAMENTO_DESCONHECIDO", descricao: "Mensalidade", quantidade: 1, valorCentavos: -1000, data: "2026-11-04", idSaldo: "S9", cicloInicio: "2026-11-02", cicloFim: "2026-11-08", repassePrevisto: "2026-11-12" }],
  categoriasPermitidas: [{ codigo: "MENSALIDADE_IFOOD", nome: "Mensalidade iFood", natureza: "DESPESA" }, { codigo: "VENDA_IFOOD", nome: "Venda iFood", natureza: "RECEITA" }],
  importacaoParaAplicar: "imp-b",
};
const D2 = { ...D, lojas: [D.lojas[0], comPendencia] };

test("aba da loja: pendência por registro com formulário, aplicar dali, calendário e conferência dos repasses", () => {
  const h = plataformaNova(D2, { aba: "visao", loja: "LOJA-B", permissoes: ["financeiro_v2.configurar", "financeiro_v2.aplicar"] });
  assert.match(h, /Pendências de classificação — Loja Sintética B/);
  assert.match(h, /id do saldo S9 · ciclo 02\/11\/2026 a 08\/11\/2026 · retém o repasse de 12\/11\/2026/);
  assert.match(h, /name="chave" value="registro:LOJA-B\|S9\|k1"/, "a classificação é do registro, não da descrição");
  assert.match(h, /<option value="MENSALIDADE_IFOOD">Mensalidade iFood<\/option>/);
  assert.doesNotMatch(h, /<option value="VENDA_IFOOD">/, "débito não pode virar receita");
  assert.doesNotMatch(h, /1 lançamento\(s\) sem classificação \(ex\.: ajuste\)/, "o aviso genérico dá lugar à lista da loja");
  assert.match(h, /data-detalhe="conciliacao-ifood:imp-b">Conferir e aplicar ao Financeiro/);
  assert.match(h, /1 dia\(s\) importado\(s\) e ainda não aplicado\(s\)\. 1 lançamento\(s\) aguardando classificação ficam retidos\./);
  assert.match(h, /Cobertura — Loja Sintética B/);
  assert.match(h, /1 dia\(s\) aplicado\(s\) · 1 importado\(s\) e não aplicado\(s\) · 1 sem relatório desta loja/);
  assert.match(h, /data-cal-loja="2026-11-05"/);
  assert.match(h, /Conferência dos repasses do iFood para esta loja/);
  assert.match(h, /Diferença/);
  assert.match(h, /Histórico de arquivos desta loja/);
});

test("sem permissão, a loja mostra as pendências mas não oferece classificar nem aplicar", () => {
  const h = plataformaNova(D2, { aba: "visao", loja: "LOJA-B", permissoes: [] });
  assert.match(h, /Classificar exige a permissão "Configurar"/);
  assert.match(h, /Aplicar exige a permissão "Aplicar"/);
  assert.doesNotMatch(h, /data-detalhe="conciliacao-ifood:imp-b"/);
});
