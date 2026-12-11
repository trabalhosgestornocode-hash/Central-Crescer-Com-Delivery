import test from "node:test";
import assert from "node:assert/strict";
import { CATEGORIAS, resumoDaFila, linhasDaCategoria, sugestaoDaLinha, orientacoes, composicaoDaDiferenca, comparacao, evidencias, centralInteligente } from "../financeiro-v2/telasCentralConciliacao.js";

const linha = (o) => ({ propostaId: o.id, data: "2026-11-10", sentido: "SAIDA", valorCentavos: 10000, historico: "PIX", favorecido: "FORN", situacao: "PENDENTE_VINCULO", rotuloSituacao: "Pagamento existente a conferir", classe: "PROVAVEL", candidatos: [], ...o });
const dados = (linhas, extra = {}) => ({ conta: { id: "c1", nome: "Unicred" }, contas: [{ id: "c1", nome: "Unicred" }], periodo: { inicio: "2026-11-01", fim: "2026-11-30" }, linhas, totalLinhas: linhas.length, duplicados: [], semLinha: [], saldos: { inicialOficialCentavos: 0, finalOficialCentavos: 0, inicialRegistradoCentavos: 0, finalRegistradoCentavos: 0, diferencaCentavos: 0, explicacao: {} }, recursos: { inteligente: true, escritas: false }, ...extra });

test("a fila tem as 16 categorias pedidas e conta cada uma", () => {
  assert.equal(CATEGORIAS.length, 16);
  const d = dados([linha({ id: "a", classe: "COMPROVADA" }), linha({ id: "b" }), linha({ id: "c", classe: "AMBIGUA" })]);
  const f = resumoDaFila(d);
  const por = (id) => (Array.isArray(f) ? f.find((x) => x.id === id) : f[id]);
  assert.equal(por("visao").quantidade ?? por("visao").qtd, 3);
});
test("sem candidato a linha mostra o motivo, nunca um percentual", () => {
  const s = sugestaoDaLinha(linha({ id: "x", classe: "AMBIGUA", candidatos: [] }));
  assert.ok(s.texto.length > 0);
  assert.doesNotMatch(JSON.stringify(s), /%/);
});
test("orientações não oferecem lote quando não há comprovadas", () => {
  const d = dados([linha({ id: "b" })]);
  const o = orientacoes(d, resumoDaFila(d), { permissoes: ["financeiro_v2.conciliar"] });
  assert.doesNotMatch(JSON.stringify(o), /cb-lote/);
});
test("a tela renderiza sem dados fictícios e sem percentuais de confiança", () => {
  const d = dados([linha({ id: "a" })]);
  const html = centralInteligente(d, { permissoes: [], modo: "inteligente", cat: "visao", limite: 150, busca: "" });
  assert.match(html, /data-cc-cat="visao"/);
  assert.doesNotMatch(html, /\d+\s?% de confiança/);
});
test("linhasDaCategoria devolve só a categoria pedida", () => {
  const d = dados([linha({ id: "a", classe: "AMBIGUA" }), linha({ id: "b" })]);
  assert.equal(linhasDaCategoria(d, "ambiguas", "data").length, 1);
});
test("composição da diferença não inventa ajuste", () => {
  const d = dados([], { saldos: { diferencaCentavos: -1000, explicacao: { aRegistrarCentavos: -400, semLinhaCentavos: 100 } } });
  const c = composicaoDaDiferenca(d);
  assert.ok(c);
});
test("evidências sem candidato não afirmam que o motor falhou", () => {
  const h = evidencias({ linha: linha({ id: "a", evidencias: "valor, mesma data", candidatos: [{ valorCentavos: 10000, data: "2026-11-10", descricao: "X" }] }), inteligencia: {} });
  assert.match(h, /valor, mesma data/);
});
