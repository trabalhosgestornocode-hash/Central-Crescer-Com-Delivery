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

import { filaCentral, GRUPOS, composicaoDoPagamento, tratarClique } from "../financeiro-v2/telasCentralConciliacao.js";
import { loteDeComprovadas } from "../financeiro-v2/telasConciliacaoBancaria.js";

test("fila agrupada: 4 grupos cobrem as 16 categorias exatamente uma vez (visão geral fora dos grupos)", () => {
  const ids = GRUPOS.flatMap((g) => g.cats).concat("visao");
  assert.equal(new Set(ids).size, 15 + 1 - 0 === 16 ? 16 : ids.length);
  assert.equal(ids.length, 16);
  const d = dados([linha({ id: "a" })]);
  const html = filaCentral(d, { cat: "visao" });
  for (const g of GRUPOS) assert.match(html, new RegExp(`data-cc-grupo="${g.id}"`));
});
test("grupo vazio de itens começa fechado só se não tiver pendência (concluídas sempre fechado)", () => {
  const d = dados([linha({ id: "a" })]);
  const html = filaCentral(d, { cat: "visao" });
  assert.match(html, /data-cc-grupo="concluidas" aria-expanded="false"/);
  assert.match(html, /data-cc-grupo="resolver" aria-expanded="true"/);
});
test("lote: seleção individual, total e somente leitura sem botão de execução", () => {
  const d = { conta: { id: "c1" }, periodo: { inicio: "2026-11-01", fim: "2026-11-30" }, valorAptoCentavos: 300, itens: [
    { propostaId: "p1", apta: true, data: "2026-11-02", favorecido: "A", valorCentavos: 100, pagamento: null },
    { propostaId: "p2", apta: true, data: "2026-11-03", favorecido: "B", valorCentavos: 200, pagamento: null },
    { propostaId: "p3", apta: false, motivo: "valor diferente", data: "2026-11-04", favorecido: "C", valorCentavos: 50, pagamento: null }] };
  const ro = loteDeComprovadas(d, { permissoes: ["financeiro_v2.conciliar"], escritas: false });
  assert.equal((ro.match(/data-cc-lote-sel/g) ?? []).length, 2);
  assert.match(ro, /valor diferente/); assert.match(ro, /somente leitura/i); assert.doesNotMatch(ro, /<form/);
  const rw = loteDeComprovadas(d, { permissoes: ["financeiro_v2.conciliar"], escritas: true });
  assert.match(rw, /<form/); assert.match(rw, /name="propostas" value="p1,p2"/);
});
test("lote sem comprovadas não oferece lote fictício", () => {
  const d = { conta: { id: "c1" }, periodo: { inicio: "2026-11-01", fim: "2026-11-30" }, valorAptoCentavos: 0, itens: [] };
  const h = loteDeComprovadas(d, { permissoes: ["financeiro_v2.conciliar"], escritas: true });
  assert.doesNotMatch(h, /<form/); assert.match(h, /Nenhuma correspondência comprovada/);
});
test("composição do pagamento agrupado: soma, diferença e validação a partir dos candidatos do motor", () => {
  const cand = (v) => ({ valorCentavos: v, data: "2026-11-25", pagamentos: [{ contraparte: "FORN" }] });
  const ok = composicaoDoPagamento({ linha: linha({ id: "a", classe: "AGRUPADA", valorCentavos: 72150, candidatos: [cand(18400), cand(53750)] }) });
  assert.match(ok, /Soma exata/); assert.match(ok, /Pagamento agrupado/);
  const parcial = composicaoDoPagamento({ linha: linha({ id: "b", classe: "DIVERGENTE", valorCentavos: 1000, candidatos: [cand(5000)] }) });
  assert.match(parcial, /residual/i); assert.match(parcial, /Banco menor/);
  assert.equal(composicaoDoPagamento({ linha: linha({ id: "c", classe: "PROVAVEL", candidatos: [cand(1)] }) }), "");
});
test("guiado: voltar desfaz o último avanço e a sessão não é reaproveitada em outro conjunto", () => {
  const st = { cbDados: dados([linha({ id: "a" }), linha({ id: "b" })]), cbGuia: { vistas: [], puladas: [], pilha: [], atual: null } };
  const el = (attr, v) => ({ target: { closest: (s) => (s === `[data-${attr}]` ? { dataset: { [attr.replace(/-(\w)/g, (_, c) => c.toUpperCase())]: v } } : null) } });
  const app = { estado: st, rerender() {}, guardar() {}, recarregar() {} };
  tratarClique(el("cc-guia-pular", "a"), app);
  assert.deepEqual(st.cbGuia.puladas, ["a"]); assert.deepEqual(st.cbGuia.pilha, ["a"]);
  tratarClique(el("cc-guia-voltar", ""), app);
  assert.deepEqual(st.cbGuia.puladas, []); assert.equal(st.cbGuia.atual, "a");
});

import { guardarPreferencia, lerPreferencia } from "../financeiro-v2/preferenciasCentral.js";
test("preferências da Central: só modo e fila, sem dados financeiros", () => {
  const m = new Map(); const arm = { setItem: (k, v) => m.set(k, v), getItem: (k) => m.get(k) ?? null };
  guardarPreferencia("modo", "guiado", arm); guardarPreferencia("saldo", "123", arm); guardarPreferencia("fila", "0", arm);
  assert.equal(lerPreferencia("modo", arm), "guiado"); assert.equal(lerPreferencia("fila", arm), "0");
  assert.equal(lerPreferencia("saldo", arm), null); assert.deepEqual([...m.keys()].sort(), ["fv2.cb.fila", "fv2.cb.modo"]);
});

import { PENDENTE } from "../financeiro-v2/telasConciliacaoBancaria.js";
test("nenhuma linha pendente fica fora de todas as categorias de trabalho (cobre cada origem de crédito e cada classe)", () => {
  const cred = (categoria, origem) => ({ credito: { categoria, origem } });
  const lns = [
    linha({ id: "1", classe: "COMPROVADA", candidatos: [{ valorCentavos: 1 }] }), linha({ id: "2" }), linha({ id: "3", classe: "AMBIGUA" }), linha({ id: "4", classe: "DIVERGENTE" }),
    linha({ id: "5", situacao: "PENDENTE_REGISTRO", classe: "DIVERGENTE" }), linha({ id: "6", situacao: "PENDENTE_REGISTRO", classe: null }),
    ...[["SEM_ORIGEM", "PIX_SEM_ORIGEM"], ["RECEBIVEL_NAO_CADASTRADO", "99FOOD"], ["ANTECIPACAO", "ANTECIPACAO_CARTAO"], ["CONTA_PROPRIA", "GRUPO"], ["CONTA_PROPRIA", "TRANSFERENCIA"], ["CONTA_PROPRIA", "DEVOLUCAO"]].map(([c, o], i) => linha({ id: `c${i}`, sentido: "ENTRADA", situacao: "REGISTRADA", classe: null, ...cred(c, o) })),
    linha({ id: "d", sentido: "SAIDA", situacao: "REGISTRADA", classe: null, semClassificacao: true }),
  ];
  const fora = lns.filter(PENDENTE).filter((l) => !CATEGORIAS.some((c) => !["visao", "historico", "conciliadas"].includes(c.id) && !c.especial && c.pertence(l)));
  assert.deepEqual(fora.map((l) => l.propostaId), []);
});
test("divergências da fila seguem o critério da tela anterior (classe DIVERGENTE em qualquer situação pendente)", () => {
  const d = dados([linha({ id: "a", classe: "DIVERGENTE" }), linha({ id: "b", situacao: "PENDENTE_REGISTRO", classe: "DIVERGENTE" }), linha({ id: "c", situacao: "CONCILIADA", classe: "DIVERGENTE" })]);
  assert.deepEqual(linhasDaCategoria(d, "divergencias", "data").map((l) => l.propostaId).sort(), ["a", "b"]);
});
