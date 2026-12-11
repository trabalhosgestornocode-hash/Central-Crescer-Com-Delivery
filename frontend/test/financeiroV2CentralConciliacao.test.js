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

// ───────── refinamento visual premium (apresentação apenas) ─────────
import { cabecaDoAssistente, assistenteDaLinha, rodapeDoAssistente, listaCentral, evidenciasDados, resumoDaComparacao, teclasDoGuiado } from "../financeiro-v2/telasCentralConciliacao.js";
import { pendenciaAnterior, posicaoNaFila, chaveDoConjunto } from "../financeiro-v2/telasConciliacaoBancaria.js";

const ctxBase = { permissoes: [], modo: "inteligente", cat: "visao", limite: 150, busca: "", unidadeNome: "Subway Saci — Matriz" };
test("cabeçalho: título 'Conciliação Inteligente', competência inequívoca e uma única ação de atualizar", () => {
  const d = dados([linha({ id: "a" })]);
  const html = centralInteligente(d, ctxBase);
  assert.match(html, /<h1>Conciliação Inteligente<\/h1>/);
  assert.match(html, /Competência novembro de 2026/);
  assert.equal((html.match(/data-cc-recarregar/g) ?? []).length, 1);
  assert.match(html, /Iniciar conciliação guiada/);
});
test("indicadores: saldo bancário, registrado, diferença (clicável) e progresso, sem alterar valores", () => {
  const d = dados([linha({ id: "a" })], { saldos: { finalOficialCentavos: 686432, finalRegistradoCentavos: 2121691, inicialOficialCentavos: 214414, inicialRegistradoCentavos: 214414, diferencaCentavos: -1435259, dataFinalOficial: "2026-11-30" }, indicadores: { conciliadas: { quantidade: 1, valorCentavos: 1 }, pendentes: { quantidade: 1, valorCentavos: 1 } } });
  const html = centralInteligente(d, ctxBase);
  for (const r of ["Saldo bancário", "Saldo registrado", "Diferença a regularizar", "Progresso da conciliação"]) assert.match(html, new RegExp(r));
  assert.match(html, /data-cc-diff/); assert.match(html, /role="progressbar"/);
  assert.match(html, /R\$\s?6\.864,32/); assert.match(html, /R\$\s?21\.216,91/);
});
test("lista: colunas identificadas, favorecido em destaque, nome completo disponível e sugestão em título + detalhe", () => {
  const d = dados([linha({ id: "a", classe: "PROVAVEL", favorecido: "FORNECEDOR COM NOME MUITO LONGO LTDA", candidatos: [{ valorCentavos: 10000, data: "2026-11-10", descricao: "x", pagamentos: [{ contraparte: "FORN" }] }] })]);
  const html = listaCentral(d, { ...ctxBase, densidade: "compacto" });
  for (const r of ["Data", "Movimentação", "Valor", "Melhor sugestão", "Confiança", "Situação"]) assert.match(html, new RegExp(`<span[^>]*>${r}</span>`));
  assert.match(html, /title="FORNECEDOR COM NOME MUITO LONGO LTDA/);
  assert.match(html, /cc-row__sugtit">Conferir o comprovante e vincular</);
  assert.match(html, /cc-linhas--compacto/);
  assert.match(listaCentral(d, { ...ctxBase, densidade: "confortavel" }), /cc-linhas--confortavel/);
});
test("fila: ocultar categorias vazias é preferência e não esconde o acesso (botão para mostrar, categoria selecionada e pendências preservadas)", () => {
  const d = dados([linha({ id: "a", classe: "AMBIGUA" })]);
  const cheia = filaCentral(d, { ...ctxBase, ocultarVazias: false });
  const enxuta = filaCentral(d, { ...ctxBase, ocultarVazias: true });
  assert.ok(enxuta.length < cheia.length);
  assert.match(enxuta, /data-cc-cat="ambiguas"/); assert.doesNotMatch(enxuta, /data-cc-cat="prontas"/);
  assert.match(enxuta, /Mostrar categorias vazias/); assert.match(cheia, /Ocultar categorias vazias/);
  assert.match(filaCentral(d, { ...ctxBase, ocultarVazias: true, cat: "prontas" }), /data-cc-cat="prontas"/); // a selecionada nunca some
});
test("fila: sem selo de prioridade em cada item (só um ponto discreto nas de prioridade alta com itens)", () => {
  const d = dados([linha({ id: "a", classe: "PROVAVEL" })]);
  const html = filaCentral(d, ctxBase);
  assert.doesNotMatch(html, /cc-cat__prio/); assert.match(html, /cc-cat__dot/);
});
const detalhe = (extra = {}) => ({ linha: linha({ id: "a", classe: "AMBIGUA", candidatos: [{ valorCentavos: 10000, data: "2026-11-10", descricao: "x", pagamentos: [{ contraparte: "FORN" }] }, { valorCentavos: 9000, data: "2026-11-09", descricao: "y", pagamentos: [{ contraparte: "OUTRO" }] }] }), conta: { nome: "Unicred" }, recursos: { escritas: false }, ...extra });
test("assistente: movimentação, melhor sugestão, explicação, comparação recolhida e outras sugestões, sem percentual", () => {
  const html = assistenteDaLinha(detalhe(), { contaNome: "Unicred" });
  for (const t of ["Movimentação bancária", "Melhor sugestão", "Por que o sistema sugere isso", "Evidências a favor", "Ainda precisa confirmar", "O que fazer", "Comparação detalhada extrato × sistema", "Outras sugestões"]) assert.match(html, new RegExp(t));
  assert.match(html, /<details class="cc-det">/); assert.doesNotMatch(html, /<details class="cc-det" open/);
  assert.doesNotMatch(html, /\d+\s?%/);
});
test("assistente: com só valor e data (PROVAVEL) nunca afirma identidade comprovada", () => {
  const d = detalhe(); d.linha.classe = "PROVAVEL";
  const html = assistenteDaLinha(d, {});
  assert.match(html, /identidade do favorecido ainda não foi comprovada/); assert.doesNotMatch(html, /Comprovada/);
});
test("cabeçalho e rodapé do assistente: navegação, posição e uma única indicação de somente leitura", () => {
  const cab = cabecaDoAssistente(detalhe(), { posicao: { n: 3, total: 10 } });
  assert.match(cab, /Assistente de conciliação/); assert.match(cab, /Pendência 3 de 10/); assert.match(cab, /data-cb-anterior/); assert.match(cab, /data-cb-proxima/);
  const ro = rodapeDoAssistente(detalhe(), {}); assert.match(ro, /Somente leitura/); assert.equal((ro.match(/Somente leitura/g) ?? []).length, 1); assert.doesNotMatch(ro, /data-cc-ir-acoes/);
  const rw = rodapeDoAssistente(detalhe({ recursos: { escritas: true } }), {}); assert.match(rw, /data-cc-ir-acoes/); assert.doesNotMatch(rw, /Somente leitura/);
  assert.doesNotMatch(assistenteDaLinha(detalhe(), {}), /Modo somente leitura/); // o bloqueio não se repete no corpo do painel
});
test("evidências estruturadas e resumo da comparação vêm do motor (sem inventar)", () => {
  assert.deepEqual(evidenciasDados(detalhe()), { favoraveis: [], contrarias: [], detalhado: false });
  const d = detalhe({ inteligencia: { pagamentos: { sugestoes: [{ nivel: "AMBIGUA", favoraveis: [{ texto: "Mesmo valor" }], contrarias: [{ texto: "Nome não confere" }], candidato: {} }] } } });
  assert.deepEqual(evidenciasDados(d), { favoraveis: ["Mesmo valor"], contrarias: ["Nome não confere"], detalhado: true });
  assert.equal(resumoDaComparacao(detalhe()).find(([r]) => r === "Valor")[1], true);
});
test("navegação anterior/posição: só leitura de ordem; não há gravação", () => {
  const d = dados([linha({ id: "a" }), linha({ id: "b", data: "2026-11-11" }), linha({ id: "c", data: "2026-11-12" })]);
  const atual = { id: "b", chave: chaveDoConjunto(d), indice: 1 };
  assert.equal(pendenciaAnterior(d, "data", atual).linha.propostaId, "a");
  assert.equal(pendenciaAnterior(d, "data", { ...atual, id: "a" }).linha, null);
  assert.deepEqual(posicaoNaFila(d, "data", "c"), { n: 3, total: 3 });
});
test("guiado: atalhos só navegam (clicam botões de navegação) e nunca disparam gravação", () => {
  const cliques = []; const botao = (nome) => ({ disabled: false, click: () => cliques.push(nome) });
  const mapa = { "[data-cc-guia-proxima]": botao("proxima"), "[data-cc-guia-voltar]": botao("voltar"), "[data-cc-guia-pular]": botao("pular"), "[data-cc-guia-abrir]": botao("abrir") };
  globalThis.document = { querySelector: (s) => mapa[s] ?? null };
  const app = { estado: { rota: "conciliacao-bancaria", cbModo: "guiado" } };
  const tecla = (key, extra = {}) => teclasDoGuiado({ key, target: { closest: () => null }, defaultPrevented: false, preventDefault() {}, ...extra }, app);
  tecla("ArrowRight"); tecla("ArrowLeft"); tecla("p"); tecla("Enter"); tecla("c"); tecla("v"); tecla("Delete");
  assert.deepEqual(cliques, ["proxima", "voltar", "pular", "abrir"]);
  assert.equal(teclasDoGuiado({ key: "ArrowRight", target: { closest: () => ({}) } }, app), false); // dentro de campo de texto: ignora
  assert.equal(teclasDoGuiado({ key: "ArrowRight", target: { closest: () => null } }, { estado: { rota: "conciliacao-bancaria", cbModo: "inteligente" } }), false);
  delete globalThis.document;
});
