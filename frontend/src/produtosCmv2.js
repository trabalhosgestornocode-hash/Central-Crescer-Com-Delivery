// Produtos / CMV 2.0 — área de trabalho do módulo (Visão geral, Produtos, Preparações, Insumos, Central de pendências,
// Precificação) + página da ficha + assistente + revisão de rendimentos + custo zero + homologação em lote.
// Ativada por empresa/unidade pelo módulo `products_cmv_v2` (o legado segue intacto para quem não tem o módulo).
// Nenhum cálculo de custo aqui: tudo vem do motor no backend.

import { el, escapeHtml, toast, fmtDataHora } from "./utils.js";
import { pode } from "./sessao.js";
import { state } from "./state.js";
import { registrarResetDeContexto, geracaoContexto, contextoMudou, doContexto, ehRespostaDeOutroContexto } from "./contextoEscopo.js";
import * as op from "./fichaOperacionalTela.js";
import * as com from "./produtosCmv2Comercial.js";
import * as qtd from "./produtosCmv2Quantidades.js";
import * as api from "./api.js";
import { CANAL, categoriaDe, htmlIndicadores, htmlCard, htmlCardGestao, htmlLinhaTabela, cabecalhoTabela, htmlAnalise, htmlBarras, variacaoDe, ilustracao, ORDEM_CATEGORIA, htmlTarifasBuffet } from "./produtosCmv2Catalogo.js";
import {
  AREAS, SITUACAO, CRITICIDADE_ROTULO, CONFIANCA_ROTULO, ETAPA_ROTULO, NATUREZA, moeda, numero, pct, unidadeRend,
  segmentosSituacao, fraseSaude, filtrarProdutos, filtrarCausas, ajudaEtapa, progressoEtapas, leituraSimulacao,
} from "./produtosCmv2Modelo.js";
import { MODOS, AREAS_MODO, AREA_INICIAL, maturidade, modoRecomendado, chaveModo, resolverModo, indicadoresCategoria, alertasGestao, fichasComPendencia,
  resumoMaturidade, coberturaRentabilidade } from "./produtosCmv2Modo.js";

const E = escapeHtml;
// Leituras presas ao contexto (empresa/unidade): se a troca acontecer com a requisição em voo, a resposta é descartada
// (RespostaDeOutroContexto) e nunca vira estado nem tela do contexto novo. As escritas seguem diretas — já saíram com o
// token do contexto em que o usuário agiu — e o que vem depois delas (recargas, recuperação) passa por estas leituras.
const [cmv2Saude, cmv2Pendencias, cmv2Rascunhos, cmv2Rascunho, cmv2Catalogo, cmv2Recuperacao, cmv2Simular, cmv2PreviaRendimentos,
  cmv2PreviaCustoZero, cmv2PreviaHomologacao, obterHistoricoProduto, listarInsumos, listarPreparacoes, cmv2ListaProducao] = [api.cmv2Saude, api.cmv2Pendencias,
  api.cmv2Rascunhos, api.cmv2Rascunho, api.cmv2Catalogo, api.cmv2Recuperacao, api.cmv2Simular, api.cmv2PreviaRendimentos, api.cmv2PreviaCustoZero,
  api.cmv2PreviaHomologacao, api.obterHistoricoProduto, api.listarInsumos, api.listarPreparacoes, api.cmv2ListaProducao].map(doContexto);
const { cmv2AplicarRendimentos, cmv2DefinirCustoZero, cmv2SalvarRascunho, cmv2HomologarLote, cmv2CriarFicha, cmv2DefinirPreco,
  cmv2ValidarAproveitamento, atualizarProduto, adicionarComponente } = api;
const guardado = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const guardar = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* modo privado */ } };
const filtrosIniciais = () => ({ busca: "", situacao: "todas", criticidade: "todas", codigo: "todos", categoria: "todas", ordem: "categoria" });
const st = { area: "visao", saude: null, pend: null, cat: null, producao: null, modo: null, filtros: filtrosIniciais(), ficha: null, rascunhos: [],
  // Preferências do usuário (neste navegador): modo de visualização do catálogo e meta de CMV para destacar revisões.
  vis: guardado("c2.catalogo.visao", "cards"), meta: undefined, limite: 48, canalAnalise: null };
const PASSO = 48;
// Trocar de unidade não recarrega a página: sem isto, a Visão geral, o catálogo e a Central de pendências seguiam
// mostrando as fichas da EMPRESA ANTERIOR (o cache só recarregava com "forcar"). Ver contextoEscopo.js.
registrarResetDeContexto(() => {
  Object.assign(st, { area: "visao", saude: null, pend: null, cat: null, producao: null, modo: null, meta: undefined, matAberta: null, rascunhos: [], ficha: null, assist: null, erro: null, filtros: filtrosIniciais(), limite: PASSO, canalAnalise: null });
});
const podeEditar = () => pode("produtos.editar");
const podeHomologar = () => pode("configuracoes.gerenciar");

const chip = (situacao) => { const s = SITUACAO[situacao] ?? SITUACAO.rascunho; return `<span class="c2-chip c2-${s.tom}">${E(s.rotulo)}</span>`; };
const crit = (c) => `<span class="c2-crit c2-crit-${c}">${E(CRITICIDADE_ROTULO[c] ?? c)}</span>`;
const esqueleto = (n = 4) => `<div class="c2-esqueleto" aria-busy="true" aria-label="Carregando">${'<div class="c2-esq-linha"></div>'.repeat(n)}</div>`;
const erroHtml = (e) => ehRespostaDeOutroContexto(e) ? "" : `<div class="c2-erro" role="alert"><strong>Não foi possível carregar.</strong> ${E(e?.message ?? "")} <button class="c2-btn c2-btn-sec" data-acao="recarregar">Tentar de novo</button></div>`;

export async function renderProdutosCmv2() {
  const view = el("#view");
  view.innerHTML = `<div class="c2" id="c2">
    <nav class="c2-nav" aria-label="Áreas de Produtos / CMV"><div class="c2-nav-areas">${AREAS.map((a) => `<button class="c2-nav-item" data-area="${a.id}" aria-current="${a.id === st.area ? "page" : "false"}">${E(a.rotulo)}</button>`).join("")}</div></nav>
    <main class="c2-conteudo" id="c2-conteudo" tabindex="-1">${esqueleto(6)}</main>
  </div>`;
  view.querySelector(".c2-nav").addEventListener("click", (ev) => {
    const m = ev.target.closest("[data-modo]"); if (m) { trocarModo(m.dataset.modo); return; }
    const b = ev.target.closest("[data-area]"); if (b) irArea(b.dataset.area);
  });
  view.querySelector("#c2").addEventListener("click", (ev) => aoClicar(ev).catch(falhaAcao)); // #c2 é recriado a cada abertura: sem listeners duplicados
  const g = geracaoContexto();
  await carregarBase();
  if (contextoMudou(g)) return; // trocou de unidade durante a carga: a tela nova faz a própria carga
  definirModoInicial();
  pintarNav();
  pintar();
}

// ================================================================== MODOS (Aprendizado × Gestão)
// Quem não vê custos (ex.: Cozinha) não tem Modo Gestão: segue a navegação de sempre, sem valores.
const temGestao = () => pode("cmv.ver");
const chaveModoAtual = () => chaveModo(state.sessao?.usuario?.id, state.sessao?.empresa?.id);
// Meta de CMV é da EMPRESA: a de uma empresa não pode aparecer destacando produtos de outra.
const chaveMeta = () => `c2.catalogo.meta:${state.sessao?.empresa?.id ?? "-"}`;
const matAtual = () => maturidade(st.saude, st.producao);

function definirModoInicial() {
  if (st.meta === undefined) st.meta = Number(guardado(chaveMeta(), "")) || null;
  if (st.modo || !st.saude) return;
  if (!temGestao()) { st.modo = "aprendizado"; return; }
  const r = resolverModo({ guardado: guardado(chaveModoAtual(), null), recomendado: modoRecomendado(matAtual()) });
  st.modo = r.modo;
  if (r.fixar) guardar(chaveModoAtual(), r.modo); // chegou à Gestão: uma pendência nova não o devolve ao Aprendizado
  st.area = AREA_INICIAL[st.modo];
}

function trocarModo(modo) {
  if (!MODOS[modo] || !temGestao() || modo === st.modo) return;
  st.modo = modo; guardar(chaveModoAtual(), modo);
  st.ficha = null; st.limite = PASSO; st.area = AREA_INICIAL[modo];
  pintarNav(); pintar();
  el("#c2-conteudo")?.focus({ preventScroll: true });
}

function pintarNav() {
  const nav = el(".c2-nav"); if (!nav) return;
  const modo = st.modo ?? "aprendizado";
  const areas = temGestao() ? AREAS_MODO[modo] : AREAS;
  const nPend = fichasComPendencia(st.saude);
  nav.innerHTML = `${temGestao() ? `<div class="c2-modo" role="group" aria-label="Modo de uso">${Object.entries(MODOS).map(([k, m]) => `<button type="button" class="c2-modo-btn" data-modo="${k}" aria-pressed="${k === modo}" title="${E(m.descricao)}">${E(m.rotulo)}</button>`).join("")}</div>` : ""}
    <div class="c2-nav-areas">${areas.map((a) => `<button class="c2-nav-item" data-area="${a.id}" aria-current="${a.id === st.area ? "page" : "false"}">${E(a.rotulo)}${a.contador && nPend ? `<span class="c2-nav-n" aria-label="${nPend} fichas com pendência">${nPend}</span>` : ""}</button>`).join("")}</div>`;
}

/** Maturidade em dimensões separadas; desconhecido aparece como "—" (nunca 0%). */
function htmlMaturidade(mat, { compacto = false } = {}) {
  const valor = (d) => (d.booleana ? (d.n == null ? "—" : d.n ? "Configuradas" : "Não configuradas") : d.pct == null ? "—" : `${d.n} de ${d.de}`);
  return `<ul class="c2-mat ${compacto ? "c2-mat-compacta" : ""}" aria-label="Maturidade das fichas">${mat.dims.map((d) => `<li class="c2-mat-${d.pct == null ? "nd" : d.pct >= 100 ? "ok" : d.pct > 0 ? "parcial" : "zero"}">
    <span class="c2-mat-rot">${E(d.rotulo)}</span><strong class="c2-mat-val">${valor(d)}</strong>
    ${d.booleana ? "" : `<span class="c2-mat-trilho" aria-hidden="true"><span style="--w:${d.pct == null ? 0 : Math.max(2, d.pct).toFixed(1)}%"></span></span>`}
    ${compacto ? "" : `<small>${E(d.texto)}</small>`}</li>`).join("")}</ul>`;
}

/**
 * Faixa de maturidade do Modo Gestão: uma linha de resumo; as cinco dimensões abrem sob demanda.
 * Recolhida por padrão quando o cadastro está organizado e sempre no celular (os produtos vêm primeiro).
 * Pendências nunca ficam escondidas: o número e o atalho ficam na linha de resumo.
 */
function htmlFaixaMaturidade() {
  const mat = matAtual(); const r = resumoMaturidade(mat, fichasComPendencia(st.saude));
  const celular = typeof matchMedia === "function" && matchMedia("(max-width: 860px)").matches;
  const aberta = st.matAberta ?? (!r.recolhida && !celular);
  return `<section class="c2-faixa c2-faixa-${r.estado}" aria-label="Maturidade do cadastro">
    <div class="c2-faixa-linha">
      <span class="c2-faixa-ic" aria-hidden="true">${r.estado === "organizado" ? `<svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7"/></svg>` : `<svg viewBox="0 0 16 16"><path d="M8 4.5v4.2M8 11.2v.3"/></svg>`}</span>
      <p class="c2-faixa-txt"><strong>${E(r.titulo)}</strong><span>${E(r.detalhe)}</span></p>
      <span class="c2-faixa-acoes">${r.pendencias ? `<button type="button" class="c2-faixa-pend" data-area-ir="pendencias">Ver ${r.pendencias} pendência${r.pendencias === 1 ? "" : "s"}</button>` : ""}
      <button type="button" class="c2-faixa-tog" data-acao="faixa-maturidade" aria-expanded="${aberta}" aria-controls="c2-faixa-det">${aberta ? "Ocultar detalhes" : "Detalhes"}<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg></button></span>
    </div>
    <div id="c2-faixa-det" class="c2-faixa-det" ${aberta ? "" : "hidden"}>${htmlMaturidade(mat, { compacto: true })}</div>
  </section>`;
}

async function carregarBase(forcar = false) {
  if (st.saude && st.pend && !forcar) return;
  const g = geracaoContexto();
  try {
    const r = await Promise.all([cmv2Saude(), cmv2Pendencias(), cmv2Rascunhos().catch(() => []),
      // Custos, preços e margens do catálogo: só para quem vê CMV (sem isso o catálogo mostra só situação e pendências).
      pode("cmv.ver") ? cmv2Catalogo().catch(() => null) : null,
      // Modo de preparo por ficha (completude operacional). Falhou: a dimensão fica desconhecida, não zero.
      cmv2ListaProducao().then((x) => (Array.isArray(x?.itens) ? x.itens : null)).catch(() => null),
      // Empresa que vende por quilo: custo/kg por ficha e tarifas, para mostrar a rentabilidade no catálogo.
      pode("cmv.ver") ? api.cmv2Buffet().catch(() => null) : null]);
    if (contextoMudou(g)) return; // resposta da unidade anterior: descartada
    [st.saude, st.pend, st.rascunhos, st.cat, st.producao] = r;
    const bf = r[5];
    if (bf?.faixas?.length && Array.isArray(st.cat?.itens)) {
      const porId = new Map(bf.itens.map((x) => [x.id, x.custo_kg]));
      for (const i of st.cat.itens) if (porId.has(i.id)) i.buffet = { custo_kg: porId.get(i.id), faixas: bf.faixas };
    }
    // Indicadores, gráficos e categorias olham só o cardápio ATIVO; `todos` guarda o catálogo completo para as listas.
    if (Array.isArray(st.cat?.itens)) st.cat = { ...st.cat, todos: st.cat.itens, itens: st.cat.itens.filter((i) => (i.disponibilidade ?? "ativo") === "ativo" || i.tipo === "submontagem" || !i.vendavel) };
    if (st.modo) queueMicrotask(pintarNav); // recarga após uma correção: atualiza o contador de pendências
    // Catálogo é complementar: resposta ausente ou fora do formato não derruba a tela (cai para situação e pendências).
    if (!Array.isArray(st.cat?.itens) || !st.cat?.indicadores) st.cat = null;
    st.erro = null;
  } catch (e) { if (!contextoMudou(g)) st.erro = e; }
}

function irArea(area) {
  st.area = area; st.ficha = null; st.limite = PASSO;
  for (const b of document.querySelectorAll(".c2-nav-item")) b.setAttribute("aria-current", b.dataset.area === area ? "page" : "false");
  pintar();
  el("#c2-conteudo")?.focus({ preventScroll: true });
}

function pintar() {
  const c = el("#c2-conteudo"); if (!c) return;
  if (st.erro) { c.innerHTML = erroHtml(st.erro); return; }
  const fn = { visao: telaVisao, produtos: () => telaLista("final"), preparacoes: () => telaLista("preparacao"), insumos: telaInsumos, pendencias: telaPendencias, precificacao: telaPrecificacaoCompleta,
    rentabilidade: telaRentabilidade, aprender: telaAprender, importar: com.telaImportar, revisao: com.telaRevisao, quantidades: qtd.telaQuantidades }[st.area] ?? telaVisao;
  const r = fn();
  if (r instanceof Promise) {
    c.innerHTML = esqueleto(5);
    // Sem o catch, qualquer falha ao montar a tela deixava o esqueleto "carregando" para sempre.
    const g = geracaoContexto();
    r.then((html) => { if (html != null && !contextoMudou(g)) c.innerHTML = html; }).catch((e) => { if (contextoMudou(g) || ehRespostaDeOutroContexto(e)) return; console.error("[cmv2] falha ao montar a tela", st.area, e); c.innerHTML = erroHtml(e); });
  } else c.innerHTML = r;
}

// ================================================================== VISÃO GERAL
function telaVisao() {
  const s = st.saude; const r = s.resumo; const f = fraseSaude(s);
  const total = r.produtos_finais + r.preparacoes;
  if (!total) return estadoVazio(s.perfil);
  const seg = segmentosSituacao(r.por_situacao);
  const franquia = s.perfil.modelo === "franquia_padronizada";
  const dims = [
    ["Receita completa", s.dimensoes.receita_completa, "Todos os componentes e o rendimento informados."],
    ["Custo confiável", s.dimensoes.custo_confiavel, "Sem erro de unidade, insumo sem custo ou preparação comprometida."],
    ["Com preço comercial", s.precos.com_preco, "Preço praticado informado em ao menos um canal."],
    ["CMV % disponível", s.dimensoes.cmv_disponivel, "Custo confiável e preço comercial."],
    ["Rentabilidade disponível", s.dimensoes.rentabilidade_disponivel, "Exige também as condições comerciais do canal (comissões e taxas)."],
  ];
  const rec = temGestao() && st.modo === "aprendizado" ? modoRecomendado(matAtual()) : null;
  return `
  ${rec?.modo === "gestao" ? `<aside class="c2-reco" role="note"><div><strong>Suas fichas já sustentam a gestão do cardápio.</strong><span>${E(rec.motivo)} No Modo Gestão, o catálogo com custos, CMV e margens vem primeiro; as orientações continuam no Guia.</span></div><button type="button" class="c2-btn" data-modo="gestao">Abrir o Modo Gestão</button></aside>` : ""}
  <header class="c2-hero">
    <h1 class="c2-hero-titulo">${E(f.titulo)}</h1>
    <p class="c2-hero-sub">${E(f.sub)}</p>
    <div class="c2-barra" role="img" aria-label="${E(seg.map((x) => `${x.qtd} ${x.rotulo}`).join(", "))}">
      ${seg.map((x) => `<span class="c2-barra-seg c2-bg-${x.tom}" style="flex:${x.qtd}" title="${E(`${x.qtd} ${x.rotulo}`)}"></span>`).join("")}
    </div>
    <ul class="c2-legenda">${seg.map((x) => `<li><span class="c2-ponto c2-bg-${x.tom}"></span>${x.qtd} ${E(x.rotulo.toLocaleLowerCase("pt-BR"))}</li>`).join("")}</ul>
    ${franquia ? "" : `<p class="c2-nota">Sem pendências não significa homologada: ${r.homologadas} homologada(s) e ${r.elegiveis_homologacao} pronta(s) para revisão.</p>`}
  </header>

  ${secaoCardapio(franquia)}

  <section class="c2-secao" aria-labelledby="c2-dim">
    <h2 id="c2-dim" class="c2-h2">O que cada ficha já permite calcular</h2>
    <ol class="c2-escada">${dims.map(([t, n, d]) => `<li><span class="c2-escada-n">${n}</span><span class="c2-escada-t">${E(t)}</span><span class="c2-escada-d">${E(d)}</span></li>`).join("")}</ol>
    ${s.precos.com_preco === 0 && !franquia ? `<p class="c2-aviso">Nenhum preço de venda cadastrado nesta unidade. As fichas podem ser concluídas mesmo assim, mas o CMV % e as margens só aparecem depois que os preços praticados forem informados (Precificação).</p>` : ""}
  </section>

  ${s.causas_raiz.length ? `<section class="c2-secao" aria-labelledby="c2-causas">
    <div class="c2-secao-topo"><h2 id="c2-causas" class="c2-h2">Corrija uma vez, resolva vários produtos</h2><button class="c2-link" data-area-ir="pendencias">Ver todas as pendências</button></div>
    <ul class="c2-causas">${s.causas_raiz.slice(0, 5).map(linhaCausa).join("")}</ul>
  </section>` : `<section class="c2-secao"><p class="c2-ok-msg">Nenhuma causa-raiz pendente.${franquia ? (r.por_situacao.incompleta ? ` ${r.por_situacao.incompleta} item(ns) sem ficha cadastrada aparecem em Produtos.` : "") : " Revise as fichas e homologue para oficializar o CMV."}</p></section>`}

  <section class="c2-secao c2-duas">
    <div><h2 class="c2-h2">Insumos</h2><p class="c2-dado"><strong>${r.insumos}</strong> cadastrados · <strong>${r.insumos_sem_custo}</strong> sem custo · <strong>${r.insumos_custo_zero_declarado}</strong> com custo zero declarado</p>
      <p class="c2-dado-sec">Última atualização de preço: ${s.ultima_atualizacao_custo ? E(fmtDataHora(s.ultima_atualizacao_custo)) : "não registrada"}</p></div>
    <div><h2 class="c2-h2">Evolução das correções</h2>${s.evolucao_correcoes.length ? `<ul class="c2-evol">${s.evolucao_correcoes.map((m) => `<li><span>${E(m.mes)}</span><span class="c2-evol-barra" style="--w:${Math.min(100, m.correcoes * 5)}%"></span><span>${m.correcoes}</span></li>`).join("")}</ul>` : `<p class="c2-dado-sec">As correções feitas por aqui (rendimentos, custo zero) aparecem mês a mês.</p>`}</div>
  </section>
  ${!franquia && podeHomologar() ? `<section class="c2-secao"><button class="c2-btn" data-acao="homologacao">Revisar e homologar fichas</button> <button class="c2-btn c2-btn-sec" data-acao="nova-ficha">Nova ficha técnica</button></section>` : ""}`;
}

const PEND_CURTA = {
  insumo_sem_custo: "Insumo sem custo", rendimento_unidade_suspeita: "Rendimento em unidade suspeita", rendimento_expansao_alta: "Rende mais que os ingredientes",
  preparacao_comprometida: "Usa preparação com pendência", sem_componentes: "Ficha sem componentes", quantidade_invalida: "Quantidade inválida",
  rendimento_sem_unidade: "Rendimento sem unidade", insumo_inativo: "Insumo inativo", pendencia_carga: "Importação a conferir", quantidade_unidade_suspeita: "Quantidade a conferir",
};

/** Visão geral do cardápio: pendências, cobertura de custo/preço, CMV por categoria e quem precisa de revisão. */
function secaoCardapio(franquia) {
  const cat = st.cat; if (!cat) return "";
  const ind = cat.indicadores;
  const vend = cat.itens.filter((i) => i.vendavel && i.tipo !== "submontagem");
  // Distribuição das pendências técnicas (produto pode ter mais de um tipo).
  const cont = {};
  for (const p of st.pend.produtos) for (const k of new Set(p.pendencias.map((x) => x.codigo).filter((k) => k !== "sem_preco_venda"))) cont[k] = (cont[k] ?? 0) + 1;
  const pend = Object.entries(cont).sort((a, b) => b[1] - a[1]).slice(0, 6)
    .map(([k, n]) => ({ rotulo: PEND_CURTA[k] ?? st.pend.catalogo[k]?.problema?.slice(0, 48) ?? k, valor: n, tom: ["critica"].includes(st.pend.catalogo[k]?.criticidade) ? "c2-bv-crit" : "c2-bv-alerta" }));
  // Por categoria: CMV médio simples (com preço) ou, sem preços, a cobertura de custo conhecido.
  const grupos = new Map();
  for (const i of vend) { const g = grupos.get(i.tipo) ?? { n: 0, custo: 0, cmv: [] }; g.n++; if (i.custo != null) g.custo++; if (i.principal?.cmv_pct != null) g.cmv.push(i.principal.cmv_pct); grupos.set(i.tipo, g); }
  const comCmv = [...grupos].filter(([, g]) => g.cmv.length);
  const porCategoria = comCmv.length
    ? comCmv.map(([k, g]) => ({ rotulo: `${categoriaDe(k)} (${g.cmv.length})`, valor: g.cmv.reduce((a, b) => a + b, 0) / g.cmv.length, tom: st.meta != null && g.cmv.reduce((a, b) => a + b, 0) / g.cmv.length > st.meta ? "c2-bv-alerta" : "" })).sort((a, b) => b.valor - a.valor)
    : [...grupos].map(([k, g]) => ({ rotulo: `${categoriaDe(k)} (${g.n})`, valor: (g.custo / g.n) * 100 })).sort((a, b) => b.valor - a.valor);
  const comMargem = vend.filter((i) => i.principal?.margem_contribuicao != null || i.principal?.margem_bruta != null);
  const usaContrib = comMargem.some((i) => i.principal.margem_contribuicao != null);
  const margemDe = (i) => (usaContrib ? i.principal.margem_contribuicao : i.principal.margem_bruta);
  const top = [...comMargem].filter((i) => margemDe(i) != null).sort((a, b) => margemDe(b) - margemDe(a)).slice(0, 6);
  const revisar = vend.filter((i) => i.canais.some((c) => c.margem_contribuicao < 0) || (st.meta != null && i.principal?.cmv_pct > st.meta))
    .sort((a, b) => (b.principal?.cmv_pct ?? 0) - (a.principal?.cmv_pct ?? 0)).slice(0, 6);
  const maioresCmv = !revisar.length ? vend.filter((i) => i.principal?.cmv_pct != null).sort((a, b) => b.principal.cmv_pct - a.principal.cmv_pct).slice(0, 6) : [];
  const abrir = (i) => `data-acao="abrir-ficha" data-id="${E(i.id)}"`;
  const kpi = (rot, val, sub) => `<div><dt>${rot}</dt><dd>${val}</dd><small>${sub}</small></div>`;
  return `<section class="c2-secao" aria-labelledby="c2-card-t"><div class="c2-secao-topo"><h2 id="c2-card-t" class="c2-h2">Cardápio em números</h2><button class="c2-link" data-area-ir="produtos">Ver o catálogo</button></div>
    <dl class="c2-kpis">
      ${kpi("Custo conhecido", `${ind.custo_conhecido}<small> de ${ind.produtos}</small>`, "produtos com custo confiável")}
      ${kpi("Com preço", `${ind.com_preco}<small> de ${ind.produtos}</small>`, ind.com_preco ? "preço oficial cadastrado" : "nenhum preço cadastrado")}
      ${kpi("CMV médio", ind.cmv_medio_simples != null ? pct(ind.cmv_medio_simples, 1) : "—", ind.cmv_medio_simples != null ? `média simples de ${ind.cmv_medio_amostra} produtos` : "exige custo e preço")}
      ${kpi("CMV ponderado pelas vendas", "—", "exige vendas por item ligadas às fichas")}
      ${kpi("Margem negativa", ind.condicoes_configuradas ? ind.margem_negativa : "—", ind.condicoes_configuradas ? "após taxas do canal" : "taxas dos canais não configuradas")}
    </dl>
    ${ind.cmv_medio_simples != null ? `<p class="c2-nota">A média simples trata todos os produtos igualmente. O CMV da empresa depende de quanto se vende de cada um; ele aparece quando as vendas por item estiverem ligadas às fichas.</p>` : ""}
    <div class="c2-graficos">
      ${pend.length ? `<figure class="c2-grafico"><figcaption>Onde estão as pendências <small>produtos afetados por tipo</small></figcaption>${htmlBarras(pend)}</figure>` : ""}
      <figure class="c2-grafico"><figcaption>${comCmv.length ? "CMV por categoria <small>média simples dos produtos com preço</small>" : "Custo conhecido por categoria <small>% dos produtos de cada categoria</small>"}</figcaption>
        ${htmlBarras(porCategoria.slice(0, 8), { fmt: (v) => pct(v, comCmv.length ? 1 : 0) })}</figure>
      ${top.length ? `<figure class="c2-grafico"><figcaption>${usaContrib ? "Maiores margens de contribuição" : "Maiores margens brutas"} <small>por unidade vendida, canal principal</small></figcaption>
        ${htmlBarras(top.map((i) => ({ rotulo: i.nome, valor: margemDe(i), acao: abrir(i), tom: "c2-bv-ok" })), { fmt: (v) => moeda(v) })}</figure>` : ""}
      ${revisar.length || maioresCmv.length ? `<figure class="c2-grafico"><figcaption>${revisar.length ? `Precisam de revisão <small>${st.meta != null ? `CMV acima de ${pct(st.meta, 0)} ou margem negativa` : "margem de contribuição negativa"}</small>` : "Maior CMV <small>defina a meta de CMV no catálogo para destacar revisões</small>"}</figcaption>
        ${htmlBarras((revisar.length ? revisar : maioresCmv).map((i) => ({ rotulo: i.nome, valor: i.principal.cmv_pct, acao: abrir(i), tom: "c2-bv-alerta" })), { fmt: (v) => pct(v, 1) })}</figure>`
        : !ind.com_preco && !franquia ? `<figure class="c2-grafico c2-grafico-vazio"><figcaption>Margens e CMV</figcaption><p>Os gráficos de margem aparecem quando os preços praticados forem informados. O custo já calculado de ${ind.custo_conhecido} produtos fica pronto para isso.</p><button class="c2-btn c2-btn-sec" data-area-ir="precificacao">Ir para Precificação</button></figure>` : ""}
    </div>
  </section>`;
}

function linhaCausa(c) {
  const acao = c.codigo === "insumo_sem_custo" ? `<button class="c2-btn c2-btn-sec" data-acao="custo-zero" data-id="${E(c.alvo.id)}">Resolver insumo</button>`
    : c.codigo === "quantidade_unidade_suspeita" ? `<button class="c2-btn c2-btn-sec" data-area-ir="quantidades">Conferir quantidades</button>`
    : c.codigo.startsWith("rendimento") ? `<button class="c2-btn c2-btn-sec" data-acao="rendimentos">Revisar rendimento</button>`
      : `<button class="c2-btn c2-btn-sec" data-acao="abrir-ficha" data-id="${E(c.alvo?.id ?? "")}">Abrir ficha</button>`;
  // Rendimento: a frase concreta (valor cadastrado × massa) diz mais que a descrição genérica.
  const frase = c.detalhe?.rendimento != null
    ? `Rende ${numero(c.detalhe.rendimento, 3)} ${E(c.detalhe.unidade ?? "")} com ${numero(c.detalhe.massa_componentes, 0)} ${E(c.detalhe.unidade ?? "")} de ingredientes.${c.detalhe.sugestao ? ` Provável ${numero(c.detalhe.sugestao, 0)} ${E(c.detalhe.unidade)}.` : " Exige pesagem do lote."}`
    : E(c.problema);
  return `<li class="c2-causa">
    <div class="c2-causa-cab">${crit(c.criticidade)}<strong>${E(c.nome)}</strong><span class="c2-causa-imp">${c.qtd_impactados} produto(s) afetado(s)</span></div>
    <p class="c2-causa-p">${frase}</p>
    <details class="c2-detalhe"><summary>Por que importa e como corrigir</summary><p><strong>Impacto:</strong> ${E(c.impacto)}</p><p><strong>Como corrigir:</strong> ${E(c.correcao)}</p><p><strong>Onde:</strong> ${E(c.onde)}</p></details>
    <div class="c2-causa-acao">${acao}</div></li>`;
}

function estadoVazio(perfil) {
  return `<div class="c2-vazio">
    <h1 class="c2-hero-titulo">Esta unidade ainda não tem fichas técnicas</h1>
    <p class="c2-hero-sub">A ficha técnica diz quanto custa cada produto. Comece pelo que mais vende — ou pela preparação usada em mais produtos (massa, arroz, base).</p>
    <ol class="c2-passos">
      <li><strong>Cadastre os insumos</strong> com o preço e o tamanho da embalagem de compra (ex.: arroz 5 kg por R$ 32,90).</li>
      <li><strong>Monte as preparações</strong> e pese o lote pronto para informar o rendimento.</li>
      <li><strong>Monte os produtos</strong> usando insumos e preparações, e informe o preço de venda de cada canal.</li>
    </ol>
    ${perfil?.recursos?.assistente_receitas !== false && podeEditar() ? `<button class="c2-btn" data-acao="nova-ficha">Criar a primeira ficha</button>` : ""}
    <p class="c2-nota">Outra unidade da mesma empresa já tem catálogo? A cópia assistida entre unidades autorizadas pode ser feita pela equipe da mentoria — os custos e preços não são copiados automaticamente.</p>
  </div>`;
}

// ================================================================== CATÁLOGO (cards e lista)
const ORDENS = { categoria: "Categoria", nome: "Nome", pendencias: "Mais pendências", cmv: "Maior CMV", contribuicao: "Menor margem", custo: "Maior custo" };
function ordenar(itens, mapa, ordem) {
  const v = (p, f) => f(mapa?.get(p.id));
  const nulosFim = (a, b, f, dir) => { const x = v(a, f), y = v(b, f); if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return dir * (x - y); };
  const nPend = (p) => mapa?.get(p.id)?.pendencias ?? p.pendencias.filter((x) => x.codigo !== "sem_preco_venda").length;
  const rank = (p) => { const i = ORDEM_CATEGORIA.indexOf(mapa?.get(p.id)?.tipo ?? p.tipo); return i < 0 ? 50 : i; };
  const por = {
    categoria: (a, b) => rank(a) - rank(b),
    pendencias: (a, b) => nPend(b) - nPend(a),
    cmv: (a, b) => nulosFim(a, b, (c) => c?.principal?.cmv_pct, -1),
    contribuicao: (a, b) => nulosFim(a, b, (c) => c?.principal?.margem_contribuicao ?? c?.principal?.margem_bruta, 1),
    custo: (a, b) => nulosFim(a, b, (c) => c?.custo, -1),
  }[ordem] ?? (() => 0);
  return [...itens].sort((a, b) => por(a, b) || a.nome.localeCompare(b.nome, "pt-BR"));
}

function telaLista(tipo) {
  const prep = tipo === "preparacao";
  const mapa = st.cat ? new Map((st.cat.todos ?? st.cat.itens).map((i) => [i.id, i])) : null;
  const tipoDe = (p) => mapa?.get(p.id)?.tipo ?? p.tipo;
  const base = prep ? st.pend.produtos : com.comInativos(st.pend.produtos, st.cat);
  const todos = base.filter((p) => (prep ? p.tipo === "submontagem" : p.tipo !== "submontagem"));
  let itens = filtrarProdutos(base, { busca: st.filtros.busca, situacao: st.filtros.situacao, tipo });
  if (!prep) itens = com.filtrarPorDisponibilidade(itens, mapa);
  if (st.filtros.categoria !== "todas") itens = itens.filter((p) => tipoDe(p) === st.filtros.categoria);
  itens = ordenar(itens, mapa, st.filtros.ordem);
  const sits = [...new Set(todos.map((p) => p.situacao))];
  const cats = [...new Set(todos.map(tipoDe))].sort((a, b) => categoriaDe(a).localeCompare(categoriaDe(b), "pt-BR"));
  const meta = st.meta;
  // Acima da meta e ainda sem margem negativa (quem tem margem negativa já é contado à parte).
  const acima = !prep && mapa && meta != null ? st.cat.itens.filter((i) => i.vendavel && i.tipo !== "submontagem" && i.principal?.cmv_pct > meta && !i.canais.some((c) => c.margem_contribuicao < 0)).length : 0;
  const visiveis = itens.slice(0, st.limite);
  const vis = st.vis === "lista" ? "lista" : "cards";
  const ordens = Object.entries(ORDENS).filter(([k]) => (mapa || ["categoria", "nome", "pendencias"].includes(k)) && (!prep || !["cmv", "contribuicao"].includes(k)));
  const gestao = !prep && st.modo === "gestao";
  if (gestao) return telaCatalogoGestao({ itens, todos, visiveis, vis, ordens, sits, mapa, meta, tipoDe });
  return `
  <header class="c2-topo"><div><h1 class="c2-h1">${prep ? "Preparações intermediárias" : "Produtos"}</h1>
    <p class="c2-dado-sec">${prep ? "Massas, recheios, bases e molhos feitos na casa e usados em outros produtos. Não exigem preço de venda." : "Custo, preço e margem de cada item do cardápio. O que ainda não tem dado suficiente aparece como indisponível, nunca como zero."}</p></div>
    ${podeEditar() && st.saude.perfil.recursos.assistente_receitas ? `<button class="c2-btn" data-acao="nova-ficha" data-natureza="${prep ? "preparacao" : "produto_final"}">Nova ${prep ? "preparação" : "ficha"}</button>` : ""}
  </header>
  ${!prep && st.cat ? htmlIndicadores(st.cat.indicadores, { meta, acima }) : ""}
  <div class="c2-filtros c2-filtros-cat" role="search">
    <label class="c2-campo c2-campo-busca"><span>Buscar</span><input type="search" id="c2-busca" value="${E(st.filtros.busca)}" placeholder="Nome do ${prep ? "preparo" : "produto"}" /></label>
    <label class="c2-campo"><span>Situação</span><select id="c2-sit"><option value="todas">Todas (${todos.length})</option>${sits.map((s) => `<option value="${s}" ${st.filtros.situacao === s ? "selected" : ""}>${E(SITUACAO[s]?.rotulo ?? s)} (${todos.filter((p) => p.situacao === s).length})</option>`).join("")}</select></label>
    ${cats.length > 1 ? `<label class="c2-campo"><span>Categoria</span><select id="c2-cat"><option value="todas">Todas</option>${cats.map((k) => `<option value="${E(k)}" ${st.filtros.categoria === k ? "selected" : ""}>${E(categoriaDe(k))} (${todos.filter((p) => tipoDe(p) === k).length})</option>`).join("")}</select></label>` : ""}
    <label class="c2-campo"><span>Ordenar</span><select id="c2-ordem">${ordens.map(([k, r]) => `<option value="${k}" ${st.filtros.ordem === k ? "selected" : ""}>${r}</option>`).join("")}</select></label>
    ${!prep && mapa ? `<label class="c2-campo c2-campo-meta"><span>Meta de CMV (%)</span><input id="c2-meta" inputmode="decimal" value="${meta != null ? E(String(meta).replace(".", ",")) : ""}" placeholder="ex.: 30" /></label>` : ""}
    <div class="c2-vis" role="group" aria-label="Visualização">
      <button type="button" class="c2-vis-btn" data-vis="cards" aria-pressed="${vis === "cards"}"><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1"/><rect x="9" y="1.5" width="5.5" height="5.5" rx="1"/><rect x="1.5" y="9" width="5.5" height="5.5" rx="1"/><rect x="9" y="9" width="5.5" height="5.5" rx="1"/></svg>Cards</button>
      <button type="button" class="c2-vis-btn" data-vis="lista" aria-pressed="${vis === "lista"}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 3.5h12M2 8h12M2 12.5h12"/></svg>Lista</button>
    </div>
  </div>
  ${rascunhosHtml(prep)}
  ${prep ? "" : `${com.htmlFiltroDisponibilidade(todos, mapa)}${com.htmlLote(itens, visiveis)}`}
  <p class="c2-contagem" aria-live="polite">${itens.length} ${itens.length === 1 ? "item" : "itens"}${itens.length !== todos.length ? ` de ${todos.length}` : ""}</p>
  ${!itens.length ? `<p class="c2-vazio-curto">Nenhum item com esses filtros.</p>`
    : vis === "cards" ? `<ul class="c2-cards">${visiveis.map((p) => htmlCard(p, mapa?.get(p.id), { meta, controles: com.htmlControles(p, mapa) })).join("")}</ul>`
      : `<div class="c2-tabela-envolve"><table class="c2-tabela c2-tabela-cat">${cabecalhoTabela(prep, !!mapa, !!st.cat?.indicadores.com_preco)}<tbody>${visiveis.map((p) => htmlLinhaTabela(p, mapa?.get(p.id), { meta, comPreco: !!st.cat?.indicadores.com_preco, controles: com.htmlControles(p, mapa) })).join("")}</tbody></table></div>`}
  ${itens.length > visiveis.length ? `<div class="c2-mais"><button class="c2-btn c2-btn-sec" data-acao="mostrar-mais">Mostrar mais ${Math.min(PASSO, itens.length - visiveis.length)}</button><span class="c2-dado-sec">${visiveis.length} de ${itens.length}</span></div>` : ""}`;
}

// ================================================================== CATÁLOGO (Modo Gestão)
/**
 * O catálogo é o protagonista: cabeçalho de uma linha com o resumo do cardápio, faixa de maturidade recolhível,
 * categorias em chips (um clique filtra) e os filtros numa linha só. Os produtos aparecem logo na primeira tela.
 */
function telaCatalogoGestao({ itens, todos, visiveis, vis, ordens, sits, mapa, meta }) {
  const ind = st.cat?.indicadores;
  const cats = st.cat ? indicadoresCategoria(st.cat.itens, meta) : [];
  const resumo = ind ? `<dl class="c2-resumo" aria-label="Resumo do cardápio">
      <div><dt>Produtos</dt><dd>${ind.produtos}</dd></div>
      <div><dt>Com preço</dt><dd>${ind.com_preco}<small> de ${ind.produtos}</small></dd></div>
      <div title="Média simples entre os produtos com custo e preço; não é o CMV da empresa"><dt>CMV médio simples</dt><dd>${ind.cmv_medio_simples != null ? pct(ind.cmv_medio_simples, 1) : "—"}${ind.cmv_medio_amostra ? `<small> ${ind.cmv_medio_amostra} de ${ind.produtos}</small>` : ""}</dd></div>
      <div class="${ind.margem_negativa ? "c2-resumo-alerta" : ""}"><dt>Margem negativa</dt><dd>${ind.condicoes_configuradas ? ind.margem_negativa : "—"}</dd></div>
    </dl>` : "";
  return `
  <header class="c2-topo-cat">
    <h1 class="c2-h1">Catálogo</h1><p class="c2-dado-sec">Preço, custo, CMV e margens de cada item. Sem dado: “—”, nunca zero.</p>
    ${resumo}${podeEditar() && st.saude.perfil.recursos.assistente_receitas ? `<button class="c2-btn" data-acao="nova-ficha" data-natureza="produto_final">Nova ficha</button>` : ""}
  </header>
  ${htmlFaixaMaturidade()}
  ${cats.length > 1 ? htmlChipsCategoria(cats, todos.length) : ""}
  <div class="c2-filtros c2-filtros-gestao" role="search">
    <label class="c2-campo c2-campo-busca"><span class="c2-sr">Buscar</span><input type="search" id="c2-busca" value="${E(st.filtros.busca)}" placeholder="Buscar produto" /></label>
    <label class="c2-campo"><span class="c2-sr">Situação</span><select id="c2-sit"><option value="todas">Todas as situações</option>${sits.map((x) => `<option value="${x}" ${st.filtros.situacao === x ? "selected" : ""}>${E(SITUACAO[x]?.rotulo ?? x)} (${todos.filter((p) => p.situacao === x).length})</option>`).join("")}</select></label>
    <label class="c2-campo"><span class="c2-sr">Ordenar</span><select id="c2-ordem">${ordens.map(([k, r]) => `<option value="${k}" ${st.filtros.ordem === k ? "selected" : ""}>Ordenar: ${r}</option>`).join("")}</select></label>
    <div class="c2-vis" role="group" aria-label="Visualização">
      <button type="button" class="c2-vis-btn" data-vis="cards" aria-pressed="${vis === "cards"}" aria-label="Cards"><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1"/><rect x="9" y="1.5" width="5.5" height="5.5" rx="1"/><rect x="1.5" y="9" width="5.5" height="5.5" rx="1"/><rect x="9" y="9" width="5.5" height="5.5" rx="1"/></svg><span>Cards</span></button>
      <button type="button" class="c2-vis-btn" data-vis="lista" aria-pressed="${vis === "lista"}" aria-label="Lista"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 3.5h12M2 8h12M2 12.5h12"/></svg><span>Lista</span></button>
    </div>
  </div>
  ${rascunhosHtml(false)}
  ${com.htmlFiltroDisponibilidade(todos, mapa)}${com.htmlLote(itens, visiveis)}
  <p class="c2-contagem" aria-live="polite">${itens.length} ${itens.length === 1 ? "item" : "itens"}${itens.length !== todos.length ? ` de ${todos.length}` : ""}${meta != null ? ` · meta de CMV ${pct(meta, 0)}` : ""}</p>
  ${!itens.length ? `<p class="c2-vazio-curto">Nenhum item com esses filtros.</p>`
    : vis === "cards" ? `<ul class="c2-cards c2-cards-vitrine">${visiveis.map((p) => htmlCardGestao(p, mapa?.get(p.id), { meta, controles: com.htmlControles(p, mapa) })).join("")}</ul>`
      : `<div class="c2-tabela-envolve"><table class="c2-tabela c2-tabela-cat">${cabecalhoTabela(false, !!mapa, !!ind?.com_preco)}<tbody>${visiveis.map((p) => htmlLinhaTabela(p, mapa?.get(p.id), { meta, comPreco: !!ind?.com_preco, controles: com.htmlControles(p, mapa) })).join("")}</tbody></table></div>`}
  ${itens.length > visiveis.length ? `<div class="c2-mais"><button class="c2-btn c2-btn-sec" data-acao="mostrar-mais">Mostrar mais ${Math.min(PASSO, itens.length - visiveis.length)}</button><span class="c2-dado-sec">${visiveis.length} de ${itens.length}</span></div>` : ""}`;
}

/** Categorias em chips (Modo Gestão): nome, quantidade e CMV médio simples; um clique filtra o catálogo. */
function htmlChipsCategoria(cats, total) {
  const ativa = st.filtros.categoria;
  return `<ul class="c2-chips" aria-label="Categorias">
    <li><button type="button" class="c2-chip-cat" data-categoria="todas" aria-pressed="${ativa === "todas"}">Todas <small>${total}</small></button></li>
    ${cats.map((c) => `<li><button type="button" class="c2-chip-cat ${c.margem_negativa || c.acima_meta ? "c2-chip-cat-alerta" : ""}" data-categoria="${E(c.tipo)}" aria-pressed="${ativa === c.tipo}"
      title="${E(c.rotulo)}: CMV médio simples ${c.cmv_medio != null ? `${pct(c.cmv_medio, 1)} (${c.amostra_cmv} de ${c.produtos})` : "indisponível"}">${E(c.rotulo)} <small>${c.produtos}</small>${c.cmv_medio != null ? `<span class="c2-chip-cmv">CMV ${pct(c.cmv_medio, 0)}</span>` : ""}${c.margem_negativa ? `<span class="c2-chip-ponto" aria-label="${c.margem_negativa} com margem negativa"></span>` : ""}</button></li>`).join("")}
  </ul>`;
}

// ================================================================== RENTABILIDADE (Modo Gestão)
/**
 * Cada número diz de quantos produtos vem. CMV médio SIMPLES ≠ CMV da empresa (este exige vendas por item);
 * margem de contribuição ≠ lucro líquido; custo desconhecido e condições ausentes aparecem como tal, nunca como zero.
 */
function telaRentabilidade() {
  const topo = `<header class="c2-topo c2-topo-rent"><div><h1 class="c2-h1">Rentabilidade</h1>
    <p class="c2-dado-sec">O que cada produto e cada categoria deixa depois do custo e das despesas do canal. Margem de contribuição não é lucro líquido: aluguel, folha e outras despesas fixas ficam de fora.</p></div>
    <label class="c2-campo c2-campo-meta"><span>Meta de CMV (%)</span><input id="c2-meta" inputmode="decimal" value="${st.meta != null ? E(String(st.meta).replace(".", ",")) : ""}" placeholder="ex.: 30" /></label></header>`;
  if (!st.cat) return `${topo}<p class="c2-aviso">Os custos e margens não estão disponíveis para este acesso.</p>`;
  const ind = st.cat.indicadores;
  if (!ind.com_preco) return `${topo}${htmlFaixaMaturidade()}
    <div class="c2-vazio-gestao"><h2 class="c2-h2">Ainda não há preços de venda para comparar</h2><p class="c2-dado-sec">O custo de ${ind.custo_conhecido} de ${ind.produtos} produto(s) já está calculado. Informe os preços praticados em cada canal para ver CMV, margens e rentabilidade por categoria.</p>
    <button class="c2-btn" data-area-ir="precificacao">Ir para Precificação</button></div>`;
  const cob = coberturaRentabilidade(st.cat.itens, { condicoesConfiguradas: ind.condicoes_configuradas, cmvPonderado: ind.cmv_ponderado_vendas });
  const N = cob.produtos; const de = (n) => `${n} de ${N} produto${N === 1 ? "" : "s"}`;
  const cats = indicadoresCategoria(st.cat.itens, st.meta);
  const { acimaMeta, margemNegativa } = alertasGestao(st.cat.itens, st.meta);
  const abrir = (i) => `data-acao="abrir-ficha" data-id="${E(i.id)}"`;
  const linhaAlerta = (i, valor) => `<li><button class="c2-linha" ${abrir(i)}><span class="c2-linha-nome">${E(i.nome)}</span>${chip(i.situacao)}<span class="c2-linha-info">${valor}</span></button></li>`;
  const kpi = (rot, val, sub, cls = "") => `<div class="${cls}"><dt>${rot}</dt><dd>${val}</dd><small>${sub}</small></div>`;
  const comContrib = cob.contribuicao.n > 0;
  const vend = st.cat.itens.filter((i) => i.vendavel && i.tipo !== "submontagem");
  const valorItem = (i) => (comContrib ? i.principal?.margem_contribuicao : i.principal?.margem_bruta);
  const top = vend.filter((i) => valorItem(i) != null).sort((a, b) => valorItem(b) - valorItem(a)).slice(0, 6)
    .map((i) => ({ rotulo: i.nome, valor: valorItem(i), acao: abrir(i), tom: valorItem(i) < 0 ? "c2-bv-crit" : "" }));
  const barrasCat = cats.filter((c) => c.cmv_medio != null).map((c) => ({ rotulo: `${c.rotulo} (${c.amostra_cmv} de ${c.produtos})`, valor: c.cmv_medio, tom: st.meta != null && c.cmv_medio > st.meta ? "c2-bv-alerta" : "" }))
    .sort((a, b) => b.valor - a.valor);
  const media = (v, f) => (v != null ? f(v) : "—");
  const base = (n) => `${n} de ${N} produto${N === 1 ? "" : "s"}`;
  return `${topo}
  ${htmlFaixaMaturidade()}
  <section class="c2-secao" aria-labelledby="c2-rnum"><h2 id="c2-rnum" class="c2-h2">Cardápio em números</h2>
    <p class="c2-cobertura">Dados suficientes: <strong>CMV em ${de(cob.cmv_simples.n)}</strong> · contribuição em ${cob.condicoes_configuradas ? de(cob.contribuicao.n) : "nenhum (condições do canal não configuradas)"}${cob.custo_desconhecido ? ` · <span class="c2-neg">custo desconhecido em ${de(cob.custo_desconhecido)}</span>` : ""}${cob.sem_preco ? ` · sem preço em ${de(cob.sem_preco)}` : ""}</p>
    <dl class="c2-kpis c2-kpis-rent">
      ${kpi("CMV médio simples", media(cob.cmv_simples.media, (v) => pct(v, 1)), `${base(cob.cmv_simples.n)} · sem peso de vendas; não é o CMV da empresa`)}
      ${kpi("CMV ponderado pelas vendas", cob.cmv_ponderado != null ? pct(cob.cmv_ponderado, 1) : "—", cob.cmv_ponderado != null ? "pondera pelas vendas de cada item" : "exige as vendas por item ligadas às fichas")}
      ${kpi("Margem bruta média", media(cob.margem_bruta.media, moeda), `${base(cob.margem_bruta.n)} · preço − custo, por unidade`)}
      ${kpi("Margem de contribuição média", media(cob.contribuicao.media, moeda), cob.condicoes_configuradas ? `${base(cob.contribuicao.n)} · preço − custo − despesas do canal; não é lucro líquido` : "condições do canal não configuradas", cob.contribuicao.media < 0 ? "c2-kpi-alerta" : "")}
      ${kpi("Margem negativa", cob.margem_negativa ?? "—", cob.condicoes_configuradas ? (cob.margem_negativa ? "produtos que perdem dinheiro em algum canal" : "nenhum produto") : "sem condições do canal, não é calculada", cob.margem_negativa ? "c2-kpi-alerta" : "")}
      ${kpi("Custo desconhecido", `${cob.custo_desconhecido}<small> de ${N}</small>`, cob.custo_desconhecido ? "fora de todas as médias até a correção" : "todos com custo confiável", cob.custo_desconhecido ? "c2-kpi-alerta" : "")}
    </dl></section>
  <section class="c2-secao c2-duas">
    <div><h2 class="c2-h2">CMV médio simples por categoria</h2>${barrasCat.length ? htmlBarras(barrasCat, { fmt: (v) => pct(v, 1) }) : `<p class="c2-dado-sec">Nenhuma categoria com custo e preço.</p>`}
      <p class="c2-nota">Entre parênteses: produtos com dado / produtos da categoria.</p></div>
    <div><h2 class="c2-h2">${comContrib ? "Maior margem de contribuição por item" : "Maior margem bruta por item"}</h2>${top.length ? htmlBarras(top, { fmt: moeda }) : `<p class="c2-dado-sec">Sem margens calculáveis.</p>`}
      ${comContrib ? "" : `<p class="c2-nota">Sem condições do canal, a comparação usa a margem bruta (preço − custo).</p>`}</div>
  </section>
  <section class="c2-secao" aria-labelledby="c2-rcat"><h2 id="c2-rcat" class="c2-h2">Por categoria</h2>
    <div class="c2-tabela-envolve"><table class="c2-tabela c2-tabela-cat c2-tabela-rent"><thead><tr><th scope="col">Categoria</th><th scope="col" class="c2-num">Produtos</th><th scope="col" class="c2-num" title="Produtos com custo confiável">Com custo</th><th scope="col" class="c2-num">Com preço</th><th scope="col" class="c2-num" title="CMV médio simples">CMV médio</th><th scope="col" class="c2-num" title="Margem bruta média">M. bruta</th><th scope="col" class="c2-num" title="Margem de contribuição média">Contrib.</th><th scope="col" class="c2-num" title="Produtos acima da meta de CMV">Acima meta</th><th scope="col" class="c2-num" title="Produtos com margem de contribuição negativa">Marg. neg.</th></tr></thead>
    <tbody>${cats.map((c) => `<tr><th scope="row"><button class="c2-link" data-categoria="${E(c.tipo)}" data-area-ir="produtos">${E(c.rotulo)}</button></th>
      <td data-rotulo="Produtos" class="c2-num">${c.produtos}</td>
      <td data-rotulo="Com custo" class="c2-num ${c.com_custo < c.produtos ? "c2-neg" : ""}">${c.com_custo}</td>
      <td data-rotulo="Com preço" class="c2-num">${c.com_preco}</td>
      <td data-rotulo="CMV médio" class="c2-num ${st.meta != null && c.cmv_medio > st.meta ? "c2-neg" : ""}">${c.cmv_medio != null ? `${pct(c.cmv_medio, 1)} <small>${c.amostra_cmv}</small>` : "—"}</td>
      <td data-rotulo="M. bruta" class="c2-num">${c.margem_bruta_media != null ? `${moeda(c.margem_bruta_media)} <small>${c.amostra_margem_bruta}</small>` : "—"}</td>
      <td data-rotulo="Contrib." class="c2-num ${c.contribuicao_media < 0 ? "c2-neg" : ""}">${c.contribuicao_media != null ? `${moeda(c.contribuicao_media)} <small>${c.amostra_contribuicao}</small>` : "—"}</td>
      <td data-rotulo="Acima meta" class="c2-num">${c.acima_meta ?? "—"}</td><td data-rotulo="Marg. neg." class="c2-num">${ind.condicoes_configuradas ? c.margem_negativa : "—"}</td></tr>`).join("")}</tbody></table></div>
    <p class="c2-nota">Médias simples entre os produtos com dado (o número pequeno ao lado é quantos). Sem as vendas por item, nenhuma delas representa o CMV da empresa; a margem de contribuição não é lucro líquido.</p></section>
  <section class="c2-secao c2-duas c2-alertas">
    <div><h2 class="c2-h2">CMV acima da meta</h2>${acimaMeta == null ? `<p class="c2-dado-sec">Defina a meta de CMV acima para destacar os produtos que passam dela.</p>`
      : acimaMeta.length ? `<ul class="c2-lista">${acimaMeta.slice(0, 12).map((i) => linhaAlerta(i, `CMV ${pct(i.principal.cmv_pct, 1)}`)).join("")}</ul>` : `<p class="c2-ok-msg">Nenhum produto acima de ${pct(st.meta, 0)}.</p>`}</div>
    <div><h2 class="c2-h2">Margem de contribuição negativa</h2>${!ind.condicoes_configuradas ? `<p class="c2-dado-sec">As condições comerciais dos canais (comissões, taxas, tributos) não estão configuradas; sem elas, a margem de contribuição não é calculada.</p>`
      : margemNegativa.length ? `<ul class="c2-lista">${margemNegativa.slice(0, 12).map((i) => linhaAlerta(i, `${E(CANAL[i.pior.canal] ?? i.pior.canal)}: ${moeda(i.pior.margem_contribuicao)}`)).join("")}</ul>` : `<p class="c2-ok-msg">Nenhum produto com margem negativa nos canais configurados.</p>`}</div>
  </section>`;
}

// ================================================================== APRENDER / GUIA (sempre disponível)
const CONCEITOS = [
  ["CMV", "Custo da mercadoria vendida: quanto do preço vai para ingredientes e embalagens.", "CMV % = custo ÷ preço de venda. A meta é da empresa; o sistema destaca quem passa dela."],
  ["Rendimento", "Quanto o lote pronto pesa (ou quantas porções rende), medido na balança depois do preparo.", "Custo por grama = custo do lote ÷ rendimento. Rendimento errado distorce todas as fichas que usam a preparação."],
  ["Aproveitamento", "A parte do insumo que sobra depois de limpar (pescados, carnes, frutas).", "Aproveitamento = peso líquido ÷ peso bruto. Custo efetivo = preço pago ÷ aproveitamento."],
  ["Porcionamento", "Quanto vai em cada venda, por tamanho.", "Custo por porção = custo do lote ÷ rendimento × porção. Porção padronizada mantém o custo previsível."],
  ["Homologação", "A empresa revisa a ficha e aprova o custo como oficial.", "Homologar não preenche preço nem margem: são dimensões separadas. Mudou um insumo ou rendimento? A ficha pede nova revisão."],
  ["Margem de contribuição", "O que sobra do preço depois do custo e das despesas variáveis do canal.", "Preço − custo − comissões, taxas e tributos. Não é lucro: despesas fixas ficam de fora."],
];
function telaAprender() {
  const mat = matAtual(); const rec = modoRecomendado(mat);
  const pior = [...st.pend.produtos].filter((p) => p.pendencias.some((x) => x.codigo !== "sem_preco_venda")).sort((a, b) => b.pendencias.length - a.pendencias.length)[0];
  const ed = podeEditar() && st.saude.perfil?.recursos?.assistente_receitas !== false;
  return `<header class="c2-topo"><div><h1 class="c2-h1">${st.modo === "gestao" ? "Guia das fichas técnicas" : "Aprender"}</h1>
    <p class="c2-dado-sec">Os conceitos por trás de cada número e os próximos passos para organizar as fichas. O sistema mostra e sugere; quem confirma é a empresa.</p></div></header>
  <section class="c2-secao" aria-labelledby="c2-mat-t"><h2 id="c2-mat-t" class="c2-h2">Onde a empresa está</h2>${htmlMaturidade(mat)}
    <p class="c2-nota">${E(rec.motivo)}${temGestao() ? ` Modo sugerido: ${E(MODOS[rec.modo].rotulo)}. A escolha é sua e fica salva neste navegador.` : ""}</p></section>
  <section class="c2-secao" aria-labelledby="c2-pp"><h2 id="c2-pp" class="c2-h2">Próximos passos</h2>
    <div class="c2-guia-acoes">
      ${ed ? `<button class="c2-btn" data-acao="nova-ficha">Criar ficha com o assistente</button>` : ""}
      ${ed && pior ? `<button class="c2-btn c2-btn-sec" data-acao="recuperar" data-id="${E(pior.id)}">Recuperar “${E(pior.nome)}”</button>` : ""}
      <button class="c2-btn c2-btn-sec" data-area-ir="pendencias">Central de pendências</button>
      ${podeHomologar() ? `<button class="c2-btn c2-btn-sec" data-acao="homologacao">Revisar e homologar</button>` : ""}
    </div></section>
  <section class="c2-secao" aria-labelledby="c2-conc"><h2 id="c2-conc" class="c2-h2">Conceitos</h2>
    <ul class="c2-guia">${CONCEITOS.map(([t, d, f]) => `<li><h3 class="c2-h3">${E(t)}</h3><p>${E(d)}</p><p class="c2-guia-f">${E(f)}</p></li>`).join("")}</ul></section>`;
}

function rascunhosHtml(prep) {
  const rs = (st.rascunhos ?? []).filter((r) => !r.produto_id && (prep ? r.natureza === "preparacao" : r.natureza !== "preparacao"));
  if (!rs.length) return "";
  return `<div class="c2-rascunhos"><h2 class="c2-h3">Rascunhos para continuar</h2><ul>${rs.map((r) => `<li><button class="c2-link" data-acao="retomar" data-id="${E(r.id)}">${E(r.identificacao?.nome || "Sem nome")} — parou em ${E(ETAPA_ROTULO[r.etapa] ?? r.etapa)}</button></li>`).join("")}</ul></div>`;
}

// ================================================================== INSUMOS
/**
 * GET /api/v1/insumos responde { data: { itens, stats } } com custo_unitario / unidade_base / categoria.
 * Normaliza para os nomes usados nesta tela (preco_unitario / unidade_medida / tipo); aceita também lista direta.
 */
export function listaInsumos(resp) {
  const d = resp?.data ?? resp;
  const itens = Array.isArray(d) ? d : Array.isArray(d?.itens) ? d.itens : [];
  return itens.map((i) => ({
    ...i,
    preco_unitario: i.preco_unitario ?? i.custo_unitario ?? null,
    unidade_medida: i.unidade_medida ?? i.unidade_base ?? null,
    tipo: i.tipo ?? i.categoria ?? null,
    custo_zero_declarado: i.custo_zero_declarado === true,
  }));
}

async function telaInsumos() {
  let insumos;
  try { insumos = await listarInsumos({}); } catch (e) { return erroHtml(e); }
  const lista = listaInsumos(insumos);
  const raiz = new Map(st.pend.causas_raiz.filter((c) => c.codigo === "insumo_sem_custo").map((c) => [c.alvo.id, c]));
  const nat = (i) => (i.custo_zero_declarado ? "zero" : Number(i.preco_unitario) > 0 ? "ok" : "desconhecido");
  const ordenado = [...lista].sort((a, b) => (raiz.get(b.id)?.qtd_impactados ?? -1) - (raiz.get(a.id)?.qtd_impactados ?? -1) || String(a.nome).localeCompare(String(b.nome)));
  return `<header class="c2-topo"><div><h1 class="c2-h1">Insumos e embalagens</h1>
    <p class="c2-dado-sec">O custo de cada ficha nasce aqui: preço de compra ÷ quantidade da embalagem. Corrigir um insumo recalcula todos os produtos que o usam.</p></div>
    <button class="c2-btn c2-btn-sec" data-acao="cadastro-insumos">Abrir cadastro completo</button></header>
  <dl class="c2-legenda-custo"><div><dt><span class="c2-tag c2-tag-ok">Informado</span></dt><dd>preço de aquisição cadastrado</dd></div>
    <div><dt><span class="c2-tag c2-tag-zero">Zero declarado</span></dt><dd>decisão registrada, com motivo e responsável</dd></div>
    <div><dt><span class="c2-tag c2-tag-bad">Desconhecido</span></dt><dd>sem preço — a ficha fica incompleta (o sistema não presume zero)</dd></div></dl>
  <ul class="c2-lista">${ordenado.slice(0, 400).map((i) => {
    const r = raiz.get(i.id); const n = nat(i);
    return `<li class="c2-linha c2-linha-estatica"><span class="c2-linha-nome">${E(i.nome)}</span>
      <span class="c2-tag ${n === "ok" ? "c2-tag-ok" : n === "zero" ? "c2-tag-zero" : "c2-tag-bad"}">${n === "ok" ? moeda(i.preco_unitario, { unidade: i.unidade_medida }) : n === "zero" ? "Zero declarado" : "Desconhecido"}</span>
      <span class="c2-linha-info">${r ? `trava ${r.qtd_impactados} produto(s)` : i.tipo === "embalagem" ? "embalagem" : ""}</span>
      ${(n !== "ok" || i.custo_zero_declarado) ? `<button class="c2-btn c2-btn-sec c2-btn-p" data-acao="custo-zero" data-id="${E(i.id)}">${i.custo_zero_declarado ? "Revisar" : "Resolver"}</button>` : ""}</li>`;
  }).join("")}</ul>`;
}

// ================================================================== CENTRAL DE PENDÊNCIAS
function telaPendencias() {
  const causas = filtrarCausas(st.pend.causas_raiz, st.filtros);
  const codigos = [...new Set(st.pend.causas_raiz.map((c) => c.codigo))];
  const porProduto = st.pend.produtos.filter((p) => p.pendencias.some((x) => !["sem_preco_venda", "preparacao_comprometida"].includes(x.codigo)) && !st.pend.causas_raiz.some((c) => c.diretos?.includes?.(p.id)));
  const temRend = st.pend.causas_raiz.some((c) => c.codigo === "rendimento_unidade_suspeita");
  const temQtd = st.pend.causas_raiz.some((c) => c.codigo === "quantidade_unidade_suspeita");
  return `<header class="c2-topo"><div><h1 class="c2-h1">Central de pendências</h1>
    <p class="c2-dado-sec">Ordenadas pelo que destrava mais produtos. Cada correção recalcula automaticamente as fichas dependentes.</p></div>
    ${temRend ? `<button class="c2-btn" data-acao="rendimentos">Revisar rendimentos suspeitos</button>` : ""}${temQtd ? `<button class="c2-btn" data-area-ir="quantidades">Conferir quantidades</button>` : ""}</header>
  <div class="c2-filtros">
    <label class="c2-campo"><span>Criticidade</span><select id="c2-crit"><option value="todas">Todas</option>${["critica", "alta", "media"].map((k) => `<option value="${k}" ${st.filtros.criticidade === k ? "selected" : ""}>${CRITICIDADE_ROTULO[k]}</option>`).join("")}</select></label>
    <label class="c2-campo"><span>Tipo de problema</span><select id="c2-cod"><option value="todos">Todos</option>${codigos.map((k) => `<option value="${k}" ${st.filtros.codigo === k ? "selected" : ""}>${E(st.pend.catalogo[k]?.problema.slice(0, 60) ?? k)}</option>`).join("")}</select></label>
  </div>
  ${causas.length ? `<h2 class="c2-h2">Causas-raiz (${causas.length})</h2><ul class="c2-causas">${causas.map(linhaCausa).join("")}</ul>` : `<p class="c2-ok-msg">Nenhuma causa-raiz com esses filtros.</p>`}
  ${porProduto.length ? `<h2 class="c2-h2">Pendências próprias de cada ficha (${porProduto.length})</h2>
    <ul class="c2-lista">${porProduto.slice(0, 200).map((p) => `<li><button class="c2-linha" data-acao="abrir-ficha" data-id="${E(p.id)}"><span class="c2-linha-nome">${E(p.nome)}</span>${chip(p.situacao)}
      <span class="c2-linha-info">${E([...new Set(p.pendencias.filter((x) => x.codigo !== "sem_preco_venda").flatMap((x) => x.textos ?? [st.pend.catalogo[x.codigo]?.onde]))].join(" · "))}</span></button></li>`).join("")}</ul>` : ""}`;
}

// ================================================================== PRECIFICAÇÃO
function telaPrecificacao() {
  const vendaveis = st.pend.produtos.filter((p) => p.vendavel && p.tipo !== "submontagem").sort((a, b) => a.nome.localeCompare(b.nome));
  return `<header class="c2-topo"><div><h1 class="c2-h1">Precificação</h1>
    <p class="c2-dado-sec">Simule preço, meta de CMV e margem por canal. Nada aqui altera o preço real do cardápio.</p></div></header>
  <form class="c2-sim" id="c2-sim">
    <label class="c2-campo c2-campo-larga"><span>Produto</span><select name="produto" required><option value="">Escolha um produto</option>${vendaveis.map((p) => `<option value="${E(p.id)}">${E(p.nome)}${p.situacao === "inconsistente" ? " (custo não confiável)" : ""}</option>`).join("")}</select></label>
    <label class="c2-campo"><span>Preço a simular (R$)</span><input name="preco" inputmode="decimal" placeholder="usa o preço oficial" /></label>
    <label class="c2-campo"><span>Meta de CMV (%)</span><input name="meta" inputmode="decimal" placeholder="ex.: 30" /></label>
    <label class="c2-campo"><span>Margem de contribuição alvo (%)</span><input name="alvo" inputmode="decimal" placeholder="ex.: 25" /></label>
    <button class="c2-btn" type="submit">Simular</button>
  </form>
  <div id="c2-sim-res" aria-live="polite"></div>`;
}

/** Precificação por item + (se a empresa vende por peso) o buffet por quilo. */
async function telaPrecificacaoCompleta() { return telaPrecificacao() + await com.htmlBuffet(); }

const numBR = (s) => { const t = String(s ?? "").trim(); if (!t) return null; const n = Number(t.replace(/\./g, "").replace(",", ".")); return Number.isFinite(n) ? n : NaN; };

async function simular(form) {
  const fd = new FormData(form); const id = fd.get("produto"); if (!id) return;
  const preco = numBR(fd.get("preco")); const meta = numBR(fd.get("meta")); const alvo = numBR(fd.get("alvo"));
  if ([preco, meta, alvo].some((x) => Number.isNaN(x))) { toast("Use números no formato 12,90."); return; }
  const out = el("#c2-sim-res"); out.innerHTML = esqueleto(3);
  try {
    const r = await cmv2Simular(id, { preco, meta_cmv: meta != null ? meta / 100 : null, margem_contribuicao_alvo: alvo != null ? alvo / 100 : null });
    out.innerHTML = `<p class="c2-nota">${E(r.aviso)}</p>${r.canais.some((c) => c.canal === "sem_canal") ? `<p class="c2-aviso">Nenhum canal configurado nem preço cadastrado. Configure as condições comerciais (comissões, taxas) em Configurações para ver a margem de contribuição por canal.</p>` : ""}
    <div class="c2-sim-canais">${r.canais.map((c) => `<article class="c2-canal"><h3 class="c2-h3">${c.canal === "sem_canal" ? "Sem canal configurado" : E(CANAL[c.canal] ?? c.canal)}</h3>
      ${!c.disponivel ? `<p class="c2-aviso">${E(c.motivo)}</p>` : `
      <p class="c2-canal-preco">${c.preco ? moeda(c.preco) : "sem preço"}<small>${c.preco_oficial ? `oficial ${moeda(c.preco_oficial)}${c.origem_preco ? ` (${E(c.origem_preco)})` : ""}` : "sem preço oficial"}</small></p>
      <dl class="c2-dl">
        <div><dt>Custo (CMV unitário)</dt><dd>${moeda(c.custo)}</dd></div>
        <div><dt>CMV</dt><dd>${pct(c.cmv_pct, 1)}</dd></div>
        <div><dt>Margem bruta</dt><dd>${moeda(c.margem_bruta)} <small>${pct(c.margem_bruta_pct, 1)}</small></dd></div>
        <div><dt>Deduções do canal</dt><dd>${c.condicao_configurada ? `${pct(c.deducoes_pct * 100, 1)}${c.deducoes_fixas ? ` + ${moeda(c.deducoes_fixas)}/pedido` : ""}` : "não configuradas"}</dd></div>
        <div><dt>Margem de contribuição</dt><dd class="${c.margem_contribuicao < 0 ? "c2-neg" : ""}">${moeda(c.margem_contribuicao)} <small>${pct(c.margem_contribuicao_pct, 1)}</small></dd></div>
        <div><dt>Preço para a meta de CMV</dt><dd>${moeda(c.preco_para_meta_cmv)}</dd></div>
        <div><dt>Preço para a margem alvo</dt><dd>${moeda(c.preco_para_margem_alvo)}</dd></div>
      </dl><p class="c2-leitura">${E(leituraSimulacao(c))}</p>${c.avisos.map((a) => `<p class="c2-aviso">${E(a)}</p>`).join("")}`}
    </article>`).join("")}</div>`;
  } catch (e) { out.innerHTML = erroHtml(e); }
}

// ================================================================== PÁGINA DA FICHA
async function abrirFicha(id, aba = "composicao") {
  const c = el("#c2-conteudo"); c.innerHTML = esqueleto(8);
  try {
    const verCustos = pode("cmv.ver");
    const [rec, hist, , sim] = await Promise.all([cmv2Recuperacao(id), obterHistoricoProduto(id).catch(() => []),
      // Troca de aba com alterações não salvas mantém o rascunho (não recarrega do servidor).
      op.fichaAberta()?.produtoId === id && op.temAlteracoes() ? null : op.carregarOperacional(id),
      // Indicadores por canal com o preço OFICIAL (nada é simulado nem gravado aqui); só para quem vê custos.
      verCustos ? cmv2Simular(id, {}).catch(() => null) : null]);
    st.ficha = rec;
    const item = st.pend.produtos.find((p) => p.id === id);
    const prog = progressoEtapas(rec.etapas);
    const d = rec.dados; const prep = rec.natureza === "preparacao";
    for (const b of document.querySelectorAll(".c2-nav-item")) b.setAttribute("aria-current", b.dataset.area === (prep ? "preparacoes" : "produtos") ? "page" : "false");
    const lote = d.ingredientes.reduce((s, x) => s + (x.ativo !== false && x.custo_aplicado != null ? x.custo_aplicado : 0), 0);
    const semCusto = d.ingredientes.some((x) => x.custo_aplicado == null || (!x.custo_zero_declarado && x.tipo === "insumo" && !(x.custo_unitario_base > 0)));
    const usadoPor = st.pend.produtos.filter((p) => p.pendencias.some((x) => x.codigo === "preparacao_comprometida" && x.detalhe === id));
    // GET /produtos/:id/historico responde { data: { produto, pendente, alteracoes: [{ created_at, usuario_nome, mudancas[] }] } }.
    const h0 = hist?.data ?? hist;
    const histLista = (Array.isArray(h0) ? h0 : h0?.alteracoes ?? h0?.grupos ?? h0?.itens ?? []).slice(0, 20);
    // vendido por peso (buffet): custo e rendimento em kg, e o "sem preço de venda" não se aplica (o preço é a tarifa)
    const porPeso = !prep && ["g", "kg", "ml", "l"].includes(d.porcionamento.unidade_rendimento);
    const buffet = porPeso ? (st.cat?.todos ?? st.cat?.itens ?? []).find((x) => x.id === id)?.buffet : null;
    const pendencias = rec.etapas.flatMap((e) => e.pendencias).filter((x) => !(buffet && x.codigo === "sem_preco_venda"));
    // Em /pendencias, "homologacao" é a ELEGIBILIDADE ({ elegivel, motivos }); o estado da ficha vem em "situacao".
    const homolog = item?.situacao === "homologada" ? "homologada" : null;
    const rendTxt = prep || porPeso ? `O lote rende ${numero(d.porcionamento.rendimento, 3)} ${E(unidadeRend(d.porcionamento.unidade_rendimento, d.porcionamento.rendimento))}.` : `O lote rende ${numero(d.porcionamento.rendimento, 3)} ${Number(d.porcionamento.rendimento) === 1 ? "porção" : "porções"}.`;
    const abas = [["composicao", "Composição"], ["preparo", "Modo de preparo"], ["producao", "Rendimento e produção"], ...(verCustos ? [["custos", "Custos e rentabilidade"]] : []), ["apresentacao", "Apresentação"], ["historico", verCustos ? "Versões e histórico" : "Histórico"]];
    const ci = st.cat?.itens.find((x) => x.id === id) ?? null;
    const variacao = variacaoDe(ci?.tamanho);
    const custoConfiavel = !pendencias.some((p) => ["critica", "alta"].includes(p.criticidade)) && !semCusto;
    const canais = (sim?.canais ?? []).filter((c) => c.canal !== "sem_canal" && c.disponivel && c.preco);
    const principal = canais.find((c) => c.canal === "balcao") ?? canais[0] ?? null;
    const dadosOp = op.dadosOperacionais();
    const foto = dadosOp?.fotos?.oficial ?? null;
    const unidadeCusto = prep || porPeso ? unidadeRend(d.porcionamento.unidade_rendimento, 1) : "porção";
    const totalAtivo = lote || 0;
    const temBruto = d.ingredientes.some((x) => x.peso_bruto);
    // Análise de rentabilidade: canais que o motor consegue calcular (com ou sem preço cadastrado).
    const canaisAnalise = (sim?.canais ?? []).filter((c) => c.disponivel);
    if (!canaisAnalise.some((c) => c.canal === st.canalAnalise)) st.canalAnalise = principal?.canal ?? canaisAnalise[0]?.canal ?? null;
    st.analise = { id, canais: canaisAnalise, embalagem: ci?.custo_embalagem ?? null };
    const rendPend = pendencias.some((x) => x.codigo?.startsWith("rendimento"));

    const painel = {
      composicao: () => `
        <section class="c2-secao"><div class="c2-secao-topo"><h2 class="c2-h2">Composição do lote</h2><p class="c2-dado-sec">${E(rendTxt)}</p></div>
          <div class="c2-tabela-envolve"><table class="c2-tabela c2-tabela-comp"><thead><tr><th scope="col">Componente</th><th scope="col">Quantidade</th>${temBruto ? `<th scope="col">Bruto → líquido</th>` : ""}${verCustos ? `<th scope="col">Custo por unidade</th><th scope="col">No lote</th><th scope="col"><span class="c2-sr">Participação no custo</span></th>` : ""}</tr></thead>
          <tbody>${d.ingredientes.map((x) => {
            const desconhecido = x.custo_unitario_base == null || (!x.custo_zero_declarado && x.tipo === "insumo" && !(x.custo_unitario_base > 0));
            const part = verCustos && !desconhecido && totalAtivo > 0 && x.ativo !== false ? (x.custo_aplicado / totalAtivo) * 100 : null;
            return `<tr class="${x.ativo === false ? "c2-inativa" : ""}"><td>${E(x.nome)}${x.tipo === "submontagem" ? ' <span class="c2-tag c2-tag-prep">preparação</span>' : ""}${verCustos && x.custo_zero_declarado ? ' <span class="c2-tag c2-tag-zero">zero declarado</span>' : ""}</td>
            <td data-rotulo="Quantidade">${numero(x.quantidade, 3)} ${E(x.unidade)}</td>
            ${temBruto ? `<td data-rotulo="Bruto → líquido">${x.peso_bruto ? `${numero(x.peso_bruto)} → ${numero(x.peso_liquido)} g <small class="c2-fc">FC ${numero(x.peso_bruto / x.peso_liquido, 2)} · aproveita ${pct((x.peso_liquido / x.peso_bruto) * 100, 0)}</small>` : '<span class="c2-dado-sec">—</span>'}</td>` : ""}
            ${verCustos ? `<td data-rotulo="Custo por unidade">${desconhecido ? '<span class="c2-tag c2-tag-bad">desconhecido</span>' : moeda(x.custo_unitario_base, { unidade: x.unidade_base })}</td><td data-rotulo="No lote">${desconhecido ? "—" : moeda(x.custo_aplicado)}</td>
            <td class="c2-part" data-rotulo="Participação">${part != null ? `<span class="c2-part-barra" style="--w:${Math.max(2, Math.min(100, part)).toFixed(1)}%"></span><span>${pct(part, 0)}</span>` : ""}</td>` : ""}</tr>`;
          }).join("")}</tbody>
          ${verCustos ? `<tfoot><tr><th scope="row">Total do lote</th><td></td>${temBruto ? "<td></td>" : ""}<td></td><td><strong>${moeda(lote)}</strong>${semCusto ? ' <span class="c2-tag c2-tag-bad">incompleto</span>' : ""}</td><td></td></tr></tfoot>` : ""}</table></div>
        </section>
        <section class="c2-secao"><h2 class="c2-h2">Dependências</h2>${usadoPor.length ? `<p class="c2-dado-sec">Afeta ${usadoPor.length} produto(s) enquanto tiver pendência:</p><ul class="c2-mini">${usadoPor.slice(0, 15).map((p) => `<li><button class="c2-link" data-acao="abrir-ficha" data-id="${E(p.id)}">${E(p.nome)}</button></li>`).join("")}</ul>` : `<p class="c2-dado-sec">${prep ? "Nenhum produto comprometido por esta preparação." : "Usa as preparações listadas na composição."}</p>`}</section>`,
      preparo: () => op.secaoPreparo(),
      producao: () => op.secaoProducao(rendTxt),
      custos: () => `
        <section class="c2-regua" aria-label="Formação do custo unitário">
          <div class="c2-regua-termo"><span class="c2-regua-n">${moeda(lote)}</span><span class="c2-regua-r">custo do lote${semCusto ? " (incompleto)" : ""}</span></div>
          <span class="c2-regua-op" aria-hidden="true">÷</span>
          <div class="c2-regua-termo ${pendencias.some((x) => x.codigo?.startsWith("rendimento")) ? "c2-regua-alerta" : ""}"><span class="c2-regua-n">${numero(d.porcionamento.rendimento, 3)}</span><span class="c2-regua-r">${prep ? `rendimento em ${E(unidadeRend(d.porcionamento.unidade_rendimento, d.porcionamento.rendimento))}` : "porções do lote"}</span></div>
          <span class="c2-regua-op" aria-hidden="true">=</span>
          <div class="c2-regua-termo c2-regua-res"><span class="c2-regua-n">${moeda(rec.custo_unitario)}</span><span class="c2-regua-r">por ${prep ? E(unidadeRend(d.porcionamento.unidade_rendimento, 1)) : "unidade"}${homolog === "homologada" ? " · homologado" : semCusto ? " · estimado, incompleto" : " · calculado, não homologado"}</span></div>
        </section>
        ${!prep ? `<section class="c2-secao" aria-labelledby="c2-an-t"><div class="c2-secao-topo"><h2 id="c2-an-t" class="c2-h2">Para onde vai o preço</h2>
            ${canaisAnalise.length > 1 ? `<div class="c2-seg" role="group" aria-label="Canal">${canaisAnalise.map((c) => `<button type="button" class="c2-seg-btn" data-canal-analise="${E(c.canal)}" aria-pressed="${c.canal === st.canalAnalise}">${E(CANAL[c.canal] ?? c.canal)}</button>`).join("")}</div>` : ""}</div>
          ${!custoConfiavel || !canaisAnalise.length ? `<p class="c2-aviso">A distribuição do preço aparece quando o custo da ficha estiver confiável. Corrija as pendências acima.</p>` : `
          <div id="c2-analise-corpo">${htmlAnalise(canaisAnalise.find((c) => c.canal === st.canalAnalise), { embalagem: st.analise.embalagem })}</div>
          <form class="c2-sim-inline" id="c2-sim-inline" data-id="${E(id)}"><label class="c2-campo"><span>Simular outro preço (R$)</span><input name="preco" id="c2-sim-preco" inputmode="decimal" placeholder="${principal ? E(String(principal.preco).replace(".", ",")) : "ex.: 29,90"}" autocomplete="off" /></label>
            <p class="c2-dado-sec">O resultado muda na hora. Simulação: nenhum preço do cardápio é alterado.</p></form>`}
        </section>
        <section class="c2-secao"><div class="c2-secao-topo"><h2 class="c2-h2">Resultado por canal</h2><button class="c2-link" data-area-ir="precificacao">Simular outro preço</button></div>
          ${!custoConfiavel ? `<p class="c2-aviso">O custo desta ficha ainda não é confiável: CMV e margens ficam indisponíveis até corrigir as pendências. Nenhum número parcial é mostrado como resultado.</p>` : ""}
          ${canais.length ? `<div class="c2-tabela-envolve"><table class="c2-tabela c2-canais"><thead><tr><th scope="col">Canal</th><th scope="col">Preço</th><th scope="col">CMV</th><th scope="col">Margem bruta</th><th scope="col">Taxas do canal</th><th scope="col">Margem de contribuição</th></tr></thead><tbody>
            ${canais.map((c) => `<tr><th scope="row">${E(CANAL[c.canal] ?? c.canal)}</th><td data-rotulo="Preço">${moeda(c.preco)}</td>
              <td data-rotulo="CMV">${c.cmv_pct != null ? `<strong>${pct(c.cmv_pct, 1)}</strong>` : "—"}</td>
              <td data-rotulo="Margem bruta"><span>${moeda(c.margem_bruta)} <small>${pct(c.margem_bruta_pct, 1)}</small></span></td>
              <td data-rotulo="Taxas do canal">${c.condicao_configurada ? `${pct(c.deducoes_pct * 100, 1)}${c.deducoes_fixas ? ` + ${moeda(c.deducoes_fixas)}` : ""}` : '<span class="c2-dado-sec">não configuradas</span>'}</td>
              <td data-rotulo="Margem de contribuição" class="${c.margem_contribuicao < 0 ? "c2-neg" : ""}">${c.condicao_configurada && c.margem_contribuicao != null ? `<span><strong>${moeda(c.margem_contribuicao)}</strong> <small>${pct(c.margem_contribuicao_pct, 1)}</small></span>` : "—"}</td></tr>`).join("")}
          </tbody></table></div><p class="c2-nota">Preços oficiais cadastrados. Margem de contribuição = preço − CMV − taxas do canal; ainda não desconta despesas fixas (não é lucro).</p>`
            : `<p class="c2-aviso">Sem preço de venda cadastrado: a ficha pode ser concluída, mas CMV % e margens ficam indisponíveis. Informe o preço praticado em cada canal.</p>`}
          ${podeEditar() ? `<details class="c2-preco-det" ${canais.length ? "" : "open"}><summary>Informar preço praticado</summary><form class="c2-preco-form" data-form="preco" data-id="${E(id)}"><label class="c2-campo"><span>Canal</span><select name="canal">${["balcao", "ifood", "app", "uber", "outro"].map((k) => `<option value="${k}">${E(CANAL[k])}</option>`).join("")}</select></label><label class="c2-campo"><span>Preço praticado (R$)</span><input name="preco" inputmode="decimal" required placeholder="24,90" /></label><input type="hidden" name="origem" value="cardápio vigente" /><button class="c2-btn c2-btn-sec">Salvar preço</button></form></details>` : ""}
          </section>` : ""}`,
      apresentacao: () => op.secaoApresentacao(),
      historico: () => `${verCustos ? '<div id="c2-versoes"><p class="c2-dado-sec">Carregando versões…</p></div>' : ""}<section class="c2-secao"><h2 class="c2-h2">Histórico de alterações</h2>${histLista.length ? `<ul class="c2-hist">${histLista.map((h) => `<li><time>${E(fmtDataHora(h.created_at ?? h.quando ?? ""))}</time> ${E(h.usuario_nome ?? h.quem ?? "sistema")}: ${E((h.mudancas ?? [h]).map((m) => `${m.rotulo ?? m.campo} ${m.valor_anterior ?? ""} → ${m.valor_novo ?? ""}`).join("; "))}</li>`).join("")}</ul>` : `<p class="c2-dado-sec">Sem alterações registradas.</p>`}</section>`,
    };
    if (!painel[aba]) aba = "composicao";

    c.innerHTML = `
    <nav class="c2-migalha"><button class="c2-link" data-area-ir="${prep ? "preparacoes" : "produtos"}">${prep ? "Preparações" : "Produtos"}</button><span aria-hidden="true">/</span><span>${E(rec.nome)}</span></nav>
    <header class="c2-ficha-cab">
      <div class="c2-ficha-foto ${foto ? "" : "c2-ficha-foto-vazia"}">${foto ? `<img src="${E(foto)}" alt="Foto oficial de ${E(rec.nome)}" />` : `<span aria-hidden="true">${E(String(rec.nome).trim().charAt(0))}</span><button class="c2-link c2-ficha-foto-add" data-aba="apresentacao">Adicionar foto</button>`}</div>
      <div class="c2-ficha-id"><p class="c2-ficha-nat">${E(NATUREZA[rec.natureza]?.rotulo ?? "")}${ci && !prep ? ` <span>${E(categoriaDe(ci.tipo))}</span>` : ""}${variacao ? ` <span>${E(variacao)}</span>` : ""}</p><h1 class="c2-ficha-nome">${E(rec.nome)}</h1>
        <div class="c2-ficha-status">${chip(item?.situacao)}
          ${dadosOp && !dadosOp.operacional?.etapas?.length && !dadosOp.operacional?.padrao_montagem ? '<span class="c2-tag" title="A composição pode ser homologada; a operação não está completa">sem modo de preparo</span>' : ""}
          <span class="c2-prog" title="Cadastro da ficha"><span class="c2-prog-barra"><span style="--p:${prog.total ? Math.round((prog.ok / prog.total) * 100) : 0}%"></span></span>cadastro ${prog.ok} de ${prog.total}</span>
          ${dadosOp?.completude_operacional ? `<span class="c2-prog" title="Modo de preparo"><span class="c2-prog-barra"><span style="--p:${dadosOp.completude_operacional.total ? Math.round((dadosOp.completude_operacional.ok / dadosOp.completude_operacional.total) * 100) : 0}%"></span></span>preparo ${dadosOp.completude_operacional.ok} de ${dadosOp.completude_operacional.total}</span>` : ""}</div></div>
      <div class="c2-ficha-acoes">
        ${podeEditar() && st.saude.perfil.recursos.assistente_receitas && !pendencias.length ? `<button class="c2-btn c2-btn-sec" data-acao="recuperar" data-id="${E(id)}">Editar com o assistente</button>` : ""}
        <button class="c2-btn c2-btn-sec" data-op="producao">Visão de produção</button>
      </div>
    </header>
    <dl class="c2-numeros" aria-label="Números da ficha">
      ${verCustos ? `<div class="${custoConfiavel ? "c2-num-destaque" : "c2-num-pend"}"><dt>Custo por ${E(unidadeCusto)}</dt><dd>${custoConfiavel ? moeda(rec.custo_unitario) : "Indisponível"}</dd><small>${custoConfiavel ? (homolog === "homologada" ? "homologado" : "calculado, não homologado") : "custo com pendência"}</small></div>
      ${prep ? `<div><dt>Custo do lote</dt><dd>${semCusto ? "Incompleto" : moeda(lote)}</dd><small>${((n) => `${n} componente${n === 1 ? "" : "s"}`)(d.ingredientes.filter((x) => x.ativo !== false).length)}</small></div>`
        : `<div><dt>Preço${principal ? ` · ${E(CANAL[principal.canal] ?? principal.canal)}` : ""}</dt><dd>${principal ? moeda(principal.preco) : "—"}</dd><small>${principal ? (canais.length > 1 ? `+ ${canais.length - 1} canal${canais.length > 2 ? "is" : ""}` : "preço oficial") : "sem preço cadastrado"}</small></div>`}` : ""}
      ${prep || rendPend || Number(d.porcionamento.rendimento) !== 1 || !verCustos ? `<div class="${rendPend ? "c2-num-pend" : ""}"><dt>Rendimento</dt><dd>${numero(d.porcionamento.rendimento, 3)} <span>${E(prep || porPeso ? unidadeRend(d.porcionamento.unidade_rendimento, d.porcionamento.rendimento) : Number(d.porcionamento.rendimento) === 1 ? "porção" : "porções")}</span></dd><small>${rendPend ? "confira pesando o lote" : "por lote"}</small></div>` : ""}
      ${verCustos && !prep ? `<div><dt>CMV${principal ? ` · ${E(CANAL[principal.canal] ?? principal.canal)}` : ""}</dt><dd>${custoConfiavel && principal?.cmv_pct != null ? pct(principal.cmv_pct, 1) : "—"}</dd><small>${!principal ? "sem preço de venda" : !custoConfiavel ? "aguarda custo confiável" : "custo ÷ preço"}</small></div>
      <div><dt>Margem de contribuição</dt><dd class="${principal?.margem_contribuicao < 0 ? "c2-neg" : ""}">${custoConfiavel && principal?.condicao_configurada && principal.margem_contribuicao != null ? moeda(principal.margem_contribuicao) : "—"}</dd><small>${!principal ? "sem preço de venda" : !principal.condicao_configurada ? "taxas do canal não configuradas" : !custoConfiavel ? "aguarda custo confiável" : `${pct(principal.margem_contribuicao_pct, 1)} do preço`}</small></div>` : ""}
    </dl>
    ${verCustos && custoConfiavel ? htmlTarifasBuffet((st.cat?.todos ?? st.cat?.itens ?? []).find((x) => x.id === id)) : ""}
    ${pendencias.length ? `<section class="c2-falta ${pendencias.some((p) => ["critica", "alta"].includes(p.criticidade)) ? "" : "c2-falta-leve"}" aria-labelledby="c2-falta-t"><h2 id="c2-falta-t" class="c2-h3">O que falta nesta ficha</h2><ul>${pendencias.map((p) => `<li>${crit(p.criticidade)}<div><strong>${E(p.problema)}</strong>${p.textos?.length ? `<ul>${p.textos.map((t) => `<li>${E(t)}</li>`).join("")}</ul>` : ""}<p>${E(p.correcao)}${p.detalhe?.sugestao ? ` Valor provável: <strong>${numero(p.detalhe.sugestao, 0)} ${E(p.detalhe.unidade)}</strong> — confirme pesando o lote.` : ""}</p></div></li>`).join("")}</ul>
      ${podeEditar() && st.saude.perfil.recursos.assistente_receitas ? `<button class="c2-btn" data-acao="recuperar" data-id="${E(id)}">Corrigir agora</button>` : ""}</section>` : ""}
    <nav class="c2-abas" role="tablist" aria-label="Seções da ficha">${abas.map(([k, r]) => `<button role="tab" class="c2-aba" data-aba="${k}" aria-selected="${k === aba}" ${k === aba ? "" : 'tabindex="-1"'}>${r}</button>`).join("")}</nav>
    <div class="c2-aba-painel" role="tabpanel" id="c2-painel">${painel[aba]()}</div>
    ${["preparo", "producao", "apresentacao"].includes(aba) ? op.barraSalvar() : ""}`;
    if (aba === "historico" && verCustos) com.carregarVersoes(id);
    st.fichaAtual = { id, aba };
  } catch (e) { c.innerHTML = erroHtml(e); }
}

/** Atualiza só o bloco "Para onde vai o preço" (canal escolhido e/ou preço simulado pelo motor). */
async function atualizarAnalise() {
  const a = st.analise; const alvo = el("#c2-analise-corpo"); if (!a || !alvo) return;
  const preco = numBR(el("#c2-sim-preco")?.value);
  if (Number.isNaN(preco)) { alvo.innerHTML = `<p class="c2-aviso">Use números no formato 29,90.</p>`; return; }
  if (preco == null || preco <= 0) { alvo.innerHTML = htmlAnalise(a.canais.find((c) => c.canal === st.canalAnalise), { embalagem: a.embalagem }); return; }
  const seq = (st.simSeq = (st.simSeq ?? 0) + 1);
  try {
    const r = await cmv2Simular(a.id, { preco, canal: st.canalAnalise && st.canalAnalise !== "sem_canal" ? st.canalAnalise : undefined });
    if (seq !== st.simSeq) return; // resposta antiga: o usuário já digitou outro valor
    const c = r.canais.find((x) => x.canal === st.canalAnalise) ?? r.canais[0];
    alvo.innerHTML = htmlAnalise(c, { embalagem: a.embalagem, simulado: true });
  } catch (e) { alvo.innerHTML = erroHtml(e); }
}

// ================================================================== ASSISTENTE (nova ficha e recuperação)
const ETAPAS = {
  produto_final: ["identificacao", "ingredientes", "aproveitamento", "porcionamento", "complementares", "precos", "revisao"],
  preparacao: ["identificacao", "ingredientes", "aproveitamento", "porcionamento", "revisao"],
  revenda: ["identificacao", "complementares", "precos", "revisao"],
};

async function abrirAssistente({ natureza = "produto_final", recuperacao = null, rascunho = null } = {}) {
  const a = st.assist = {
    natureza: rascunho?.natureza ?? recuperacao?.natureza ?? natureza,
    etapa: rascunho?.etapa ?? recuperacao?.proxima_etapa ?? "identificacao",
    rascunhoId: rascunho?.id ?? recuperacao?.rascunho?.id ?? null,
    produtoId: recuperacao?.produto_id ?? rascunho?.produto_id ?? null,
    rec: recuperacao, dados: rascunho?.dados ?? recuperacao?.rascunho?.dados ?? { identificacao: { nome: recuperacao?.nome ?? "" } },
  };
  if (!a.rec && a.produtoId) a.rec = await cmv2Recuperacao(a.produtoId);
  pintarAssistente();
}

function pintarAssistente() {
  const a = st.assist; const c = el("#c2-conteudo");
  const etapas = ETAPAS[a.natureza]; const i = etapas.indexOf(a.etapa);
  const estado = (e) => a.rec?.etapas.find((x) => x.etapa === e)?.estado ?? (etapas.indexOf(e) < i ? "valida" : "aberta");
  const ajuda = ajudaEtapa(a.etapa, a.natureza);
  c.innerHTML = `<div class="c2-assist">
    <header class="c2-topo"><div><p class="c2-ficha-nat">${a.rec ? "Recuperação de ficha existente" : "Nova ficha técnica"}</p><h1 class="c2-h1">${E(a.dados.identificacao?.nome || a.rec?.nome || "Sem nome")}</h1>
      ${a.rec ? `<p class="c2-dado-sec">Os dados válidos foram mantidos. Só as etapas marcadas como pendentes precisam de atenção.</p>` : ""}</div>
      <button class="c2-btn c2-btn-sec" data-acao="assist-salvar">Salvar e continuar depois</button></header>
    <ol class="c2-etapas" aria-label="Etapas">${etapas.map((e, k) => `<li><button class="c2-etapa c2-etapa-${estado(e)}" data-etapa="${e}" aria-current="${e === a.etapa ? "step" : "false"}"><span class="c2-etapa-n">${k + 1}</span>${E(ETAPA_ROTULO[e])}${estado(e) === "pendente" ? '<span class="c2-sr"> (pendente)</span>' : ""}</button></li>`).join("")}</ol>
    <div class="c2-assist-corpo">
      <section class="c2-assist-form" aria-labelledby="c2-etapa-t"><h2 id="c2-etapa-t" class="c2-h2">${E(ETAPA_ROTULO[a.etapa])}</h2>${corpoEtapa(a)}</section>
      <aside class="c2-ajuda" aria-label="Como preencher"><h3 class="c2-h3">${E(ajuda.titulo)}</h3><ol>${ajuda.passos.map((p) => `<li>${E(p)}</li>`).join("")}</ol></aside>
    </div>
    <footer class="c2-assist-rodape">
      <button class="c2-btn c2-btn-sec" data-acao="assist-voltar" ${i === 0 ? "disabled" : ""}>Etapa anterior</button>
      ${a.etapa === "revisao" ? `<button class="c2-btn" data-acao="assist-concluir">${a.produtoId ? "Concluir revisão" : "Criar ficha"}</button>` : `<button class="c2-btn" data-acao="assist-avancar">Próxima etapa</button>`}
    </footer></div>`;
}

function corpoEtapa(a) {
  const d = a.rec?.dados; const pend = a.rec?.etapas.find((x) => x.etapa === a.etapa)?.pendencias ?? [];
  const avisos = pend.map((p) => `<p class="c2-aviso"><strong>${E(p.problema)}</strong> ${E(p.correcao)}</p>`).join("");
  switch (a.etapa) {
    case "identificacao": return `${avisos}
      <label class="c2-campo c2-campo-larga"><span>Nome</span><input data-campo="identificacao.nome" value="${E(a.dados.identificacao?.nome ?? "")}" ${a.produtoId ? "readonly" : ""} required /></label>
      <fieldset class="c2-natureza" ${a.produtoId ? "disabled" : ""}><legend>Tipo</legend>${Object.entries(NATUREZA).map(([k, n]) => `<label class="c2-opcao"><input type="radio" name="natureza" value="${k}" ${a.natureza === k ? "checked" : ""} /><span><strong>${E(n.rotulo)}</strong><br>${E(n.texto)}<br><small>${E(n.exemplo)}</small></span></label>`).join("")}</fieldset>`;
    case "ingredientes": return `${avisos}${d ? `<ul class="c2-mini">${d.ingredientes.map((x) => `<li>${E(x.nome)} — ${numero(x.quantidade, 3)} ${E(x.unidade)} ${x.custo_aplicado == null || (!x.custo_zero_declarado && x.tipo === "insumo" && !(x.custo_unitario_base > 0)) ? '<span class="c2-tag c2-tag-bad">sem custo</span>' : '<span class="c2-tag c2-tag-ok">ok</span>'}</li>`).join("")}</ul>` : ""}
      ${a.produtoId ? `<form class="c2-linha-form" data-form="componente"><label class="c2-campo"><span>Insumo ou preparação</span><select name="ref" id="c2-ref"><option value="">Carregando…</option></select></label><label class="c2-campo"><span>Quantidade</span><input name="quantidade" inputmode="decimal" required placeholder="250" /></label><label class="c2-campo"><span>Unidade</span><select name="unidade">${["g", "kg", "ml", "l", "un"].map((u) => `<option>${u}</option>`).join("")}</select></label><button class="c2-btn c2-btn-sec">Adicionar</button></form>`
        : `<p class="c2-dado-sec">Os ingredientes são adicionados assim que a ficha é criada (ao concluir), com conversão automática de unidades.</p>`}`;
    case "aproveitamento": return `${avisos}<p class="c2-dado-sec">Use quando o ingrediente perde peso na limpeza (peixe, carne, frutas). Opcional para os demais.</p>
      <form class="c2-linha-form" data-form="aproveitamento"><label class="c2-campo"><span>Peso bruto (g)</span><input name="bruto" inputmode="decimal" placeholder="3200" /></label><label class="c2-campo"><span>Peso líquido (g)</span><input name="liquido" inputmode="decimal" placeholder="2000" /></label><label class="c2-campo"><span>Índice de cocção (opcional)</span><input name="ic" inputmode="decimal" placeholder="0,85" /></label><button class="c2-btn c2-btn-sec">Calcular</button></form><div id="c2-aprov-res" aria-live="polite"></div>`;
    case "porcionamento": return `${avisos}
      <div class="c2-linha-form"><label class="c2-campo"><span>Rendimento do lote</span><input data-campo="porcionamento.rendimento" inputmode="decimal" value="${E(String(a.dados.porcionamento?.rendimento ?? d?.porcionamento.rendimento ?? "").replace(".", ","))}" /></label>
      ${a.natureza === "preparacao" ? `<label class="c2-campo"><span>Unidade</span><select data-campo="porcionamento.unidade_rendimento">${["g", "kg", "ml", "l", "un"].map((u) => `<option ${(a.dados.porcionamento?.unidade_rendimento ?? d?.porcionamento.unidade_rendimento) === u ? "selected" : ""}>${u}</option>`).join("")}</select></label>` : ""}</div>
      <p class="c2-dado-sec" id="c2-rend-eco"></p>
      ${pend.find((p) => p.detalhe?.sugestao) ? ((p) => `<div class="c2-sugestao"><p>Pela soma dos ingredientes, o valor provável é <strong>${numero(p.detalhe.sugestao, 0)} ${E(p.detalhe.unidade ?? "")}</strong>. Só use se a pesagem do lote confirmar.</p><button type="button" class="c2-btn c2-btn-sec" data-acao="usar-sugestao" data-valor="${E(String(p.detalhe.sugestao))}">Usar ${numero(p.detalhe.sugestao, 0)} ${E(p.detalhe.unidade ?? "")}</button></div>`)(pend.find((p) => p.detalhe?.sugestao)) : ""}`;
    case "complementares": if (a.natureza === "revenda" && a.produtoId) return `${avisos}<p class="c2-dado-sec">Produto de revenda: não tem receita. Informe quanto a unidade custa para comprar. Sem esse valor o custo fica desconhecido.</p>${podeEditar() ? `<form class="c2-preco-form" data-form="custo-revenda" data-id="${E(a.produtoId)}"><label class="c2-campo"><span>Custo de compra da unidade (R$)</span><input name="custo" inputmode="decimal" required value="${a.rec?.custo_aquisicao != null ? E(String(a.rec.custo_aquisicao).replace(".", ",")) : ""}" /></label><button class="c2-btn c2-btn-sec">Salvar custo</button></form>` : ""}`; return `${avisos}<p class="c2-dado-sec">Embalagens entram como insumo do tipo embalagem na etapa de ingredientes. Mão de obra é registrada à parte e não entra no CMV.</p>`;
    case "precos": return `${avisos}${d?.precos?.length ? `<ul class="c2-precos">${d.precos.map((p) => `<li><span>${E(p.canal)}</span><strong>${moeda(p.preco)}</strong></li>`).join("")}</ul>` : `<p class="c2-dado-sec">Nenhum preço informado. Você pode concluir sem preço e voltar depois.</p>`}
      ${a.produtoId && podeEditar() ? `<form class="c2-preco-form" data-form="preco" data-id="${E(a.produtoId)}"><label class="c2-campo"><span>Canal</span><select name="canal">${["balcao", "ifood", "app", "uber", "outro"].map((k) => `<option>${k}</option>`).join("")}</select></label><label class="c2-campo"><span>Preço praticado (R$)</span><input name="preco" inputmode="decimal" required /></label><input type="hidden" name="origem" value="assistente" /><button class="c2-btn c2-btn-sec">Salvar preço</button></form>` : ""}`;
    case "revisao": {
      const bloqueadas = a.rec?.etapas.filter((e) => e.estado === "pendente") ?? [];
      return bloqueadas.length ? `<p class="c2-aviso">Ainda há ${bloqueadas.length} etapa(s) pendente(s): ${bloqueadas.map((e) => E(ETAPA_ROTULO[e.etapa])).join(", ")}. Você pode salvar e voltar depois.</p>`
        : `<p class="c2-ok-msg">${a.produtoId ? "Ficha sem pendências técnicas. A homologação é feita por quem administra a unidade." : "Confira o nome e o tipo. Ao criar, você segue para adicionar ingredientes."}</p>`;
    }
    default: return "";
  }
}

function coletarCampos() {
  const a = st.assist;
  for (const inp of document.querySelectorAll("[data-campo]")) {
    const [g, k] = inp.dataset.campo.split(".");
    a.dados[g] = { ...(a.dados[g] ?? {}), [k]: inp.value };
  }
  const nat = document.querySelector('input[name="natureza"]:checked'); if (nat && !a.produtoId) a.natureza = nat.value;
}

async function salvarRascunho(silencioso = false) {
  const a = st.assist; coletarCampos();
  try {
    const r = await cmv2SalvarRascunho(a.rascunhoId, { natureza: a.natureza, etapa: a.etapa, dados: a.dados, produto_id: a.produtoId });
    a.rascunhoId = r.id; if (!silencioso) toast("Rascunho salvo. Você pode continuar depois.");
  } catch (e) { avisoErro(e); }
}

async function aplicarEtapa() {
  // Na recuperação, grava o que mudou nesta etapa usando os endpoints existentes (mesmas validações).
  const a = st.assist; coletarCampos();
  if (a.etapa === "porcionamento" && a.produtoId && a.dados.porcionamento?.rendimento != null) {
    const n = numBR(a.dados.porcionamento.rendimento);
    if (n == null || Number.isNaN(n) || n <= 0) { toast("Informe um rendimento maior que zero."); return false; }
    if (/^\d{1,3}\.\d{3}$/.test(String(a.dados.porcionamento.rendimento).trim()) || (a.natureza === "preparacao" && n < 10 && ["g", "ml"].includes(a.dados.porcionamento.unidade_rendimento ?? a.rec?.dados.porcionamento.unidade_rendimento))) {
      if (!confirmarInline(`Rendimento de ${numero(n, 3)} ${a.dados.porcionamento.unidade_rendimento ?? a.rec?.dados.porcionamento.unidade_rendimento} — é isso mesmo? Para 2,6 kg, digite 2600 g.`)) return false;
    }
    if (n !== Number(a.rec?.dados.porcionamento.rendimento)) {
      try { await atualizarProduto(a.produtoId, { rendimento: n, ...(a.dados.porcionamento.unidade_rendimento ? { unidade_rendimento: a.dados.porcionamento.unidade_rendimento } : {}) }); toast("Rendimento atualizado. Produtos dependentes recalculados."); }
      catch (e) { avisoErro(e); return false; }
    }
  }
  return true;
}

// Confirmação sem window.confirm (bloqueia automação): o 1º clique arma, o 2º confirma.
function confirmarInline(msg) {
  const a = st.assist; if (a.confirmado === msg) { a.confirmado = null; return true; }
  a.confirmado = msg; toast(msg + " Clique de novo para confirmar."); return false;
}

async function avancar(delta) {
  const a = st.assist; const etapas = ETAPAS[a.natureza];
  if (delta > 0 && !(await aplicarEtapa())) return;
  if (delta > 0 && a.etapa === "identificacao" && !String(a.dados.identificacao?.nome ?? "").trim()) { toast("Informe o nome."); return; }
  const i = Math.min(Math.max(etapas.indexOf(a.etapa) + delta, 0), etapas.length - 1);
  a.etapa = etapas[i];
  if (a.produtoId) a.rec = await cmv2Recuperacao(a.produtoId);
  await salvarRascunho(true);
  pintarAssistente(); posEtapa();
}

// Ações disparadas por clique/etapa: uma falha da API vira aviso na tela (antes ia só para o console e o clique "não fazia nada").
// Erro visível só se for do contexto atual; resposta de outra empresa/unidade é descartada em silêncio.
const avisoErro = (e, msg = e?.message) => { if (!ehRespostaDeOutroContexto(e)) toast(msg); };
// Leitura opcional: falha vira o valor padrão, mas resposta de outro contexto continua sendo descartada.
const semDado = (padrao) => (e) => { if (ehRespostaDeOutroContexto(e)) throw e; return padrao; };
function falhaAcao(e) { if (ehRespostaDeOutroContexto(e)) return; console.error("[cmv2] falha na ação", e); toast(`Não foi possível concluir: ${e?.message || "erro inesperado"}. Tente de novo.`); }
function posEtapa() { return posEtapaInterno().catch(falhaAcao); }

async function posEtapaInterno() {
  const a = st.assist;
  if (a.etapa === "ingredientes" && a.produtoId) {
    const [ins, preps] = await Promise.all([listarInsumos({}).catch(semDado([])), listarPreparacoes().catch(semDado([]))]);
    const lI = listaInsumos(ins); const lP = (Array.isArray(preps) ? preps : preps?.data ?? []).filter((p) => p.id !== a.produtoId);
    const sel = el("#c2-ref"); if (sel) sel.innerHTML = `<option value="">Escolha</option><optgroup label="Insumos">${lI.map((i) => `<option value="i:${E(i.id)}">${E(i.nome)} (${E(i.unidade_medida)})</option>`).join("")}</optgroup><optgroup label="Preparações">${lP.map((p) => `<option value="p:${E(p.id)}">${E(p.nome)}</option>`).join("")}</optgroup>`;
  }
  if (a.etapa === "porcionamento") {
    const inp = document.querySelector('[data-campo="porcionamento.rendimento"]'); const eco = el("#c2-rend-eco");
    const eco1 = () => { const n = numBR(inp.value); eco.textContent = n && !Number.isNaN(n) ? `Lido como ${numero(n, 3)} — ${n >= 1000 ? `${numero(n / 1000, 3)} mil` : "menos de mil"}.` : ""; };
    inp?.addEventListener("input", eco1); eco1();
  }
}

async function concluirAssistente() {
  const a = st.assist; coletarCampos();
  if (a.produtoId) { await salvarRascunho(true); toast("Revisão salva."); await carregarBase(true); abrirFicha(a.produtoId); return; }
  try {
    const rend = numBR(a.dados.porcionamento?.rendimento);
    const p = await cmv2CriarFicha({ natureza: a.natureza, nome: a.dados.identificacao?.nome, rendimento: rend, unidade_rendimento: a.dados.porcionamento?.unidade_rendimento, rascunho_id: a.rascunhoId });
    toast(`Ficha "${p.nome}" criada. Agora adicione os ingredientes.`);
    await carregarBase(true);
    st.assist = null; abrirAssistente({ recuperacao: await cmv2Recuperacao(p.id) }); st.assist.etapa = "ingredientes"; pintarAssistente(); posEtapa();
  } catch (e) { avisoErro(e); }
}

// ================================================================== FERRAMENTAS: rendimentos, custo zero, homologação
async function abrirRevisaoRendimentos(sobrescritas = {}) {
  const c = el("#c2-conteudo"); c.innerHTML = esqueleto(6);
  try {
    const { itens } = await cmv2PreviaRendimentos(sobrescritas);
    st.rend = { itens, sobrescritas };
    c.innerHTML = `<nav class="c2-migalha"><button class="c2-link" data-area-ir="pendencias">Central de pendências</button><span aria-hidden="true">/</span><span>Revisão de rendimentos</span></nav>
    <header class="c2-topo"><div><h1 class="c2-h1">Revisão de rendimentos suspeitos</h1>
      <p class="c2-dado-sec">O rendimento é muito pequeno para a massa dos ingredientes — quase sempre um valor em kg digitado na unidade g. Nada é aplicado sem sua seleção, uma justificativa e a revalidação no servidor.</p></div></header>
    ${itens.length ? `<form id="c2-rend-form"><p class="c2-dado">${itens.length} preparação(ões) · ${itens.filter((i) => i.sugestao != null).length} com sugestão fundamentada · ${itens.filter((i) => i.sugestao == null).length} exigem pesagem</p>
      <ul class="c2-revs">${itens.map((i) => `<li class="c2-rev" data-id="${E(i.produto_id)}">
        <label class="c2-rev-sel"><input type="checkbox" name="sel" value="${E(i.produto_id)}" /><span class="c2-sr">Selecionar ${E(i.nome)}</span></label>
        <div class="c2-rev-id"><strong>${E(i.nome)}</strong><span class="c2-conf c2-conf-${i.confianca}">${E(CONFIANCA_ROTULO[i.confianca])}</span>
          <p class="c2-rev-causa">${E(i.causa)}</p>
          <p class="c2-rev-origem">${i.origem?.arquivo ? `Origem: ${E(i.origem.arquivo)}, aba ${E(i.origem.aba ?? "?")} (planilha dizia ${numero(i.origem.rendimento_planilha, 3)})` : "Origem: cadastro manual"} · ingredientes somam ${numero(i.massa_ingredientes, 0)} ${E(i.unidade)} (${i.linhas_comparaveis} de ${i.linhas_total} linhas comparáveis)</p></div>
        <div class="c2-rev-valores">
          <div><span class="c2-rev-r">Rendimento</span><span>${numero(i.rendimento_atual, 3)} ${E(i.unidade)} → <input name="novo" inputmode="decimal" value="${i.rendimento_proposto != null ? E(String(i.rendimento_proposto)) : ""}" placeholder="pese o lote" aria-label="Novo rendimento de ${E(i.nome)} em ${E(i.unidade)}" /> ${E(i.unidade)}</span></div>
          <div><span class="c2-rev-r">Custo por ${E(i.unidade)}</span><span>${moeda(i.custo_unitario_antes)} → ${i.custo_unitario_depois != null ? `<strong>${moeda(i.custo_unitario_depois)}</strong>` : "—"}</span></div>
          <div><span class="c2-rev-r">Produtos dependentes</span><span>${i.dependentes}${i.reducao_custo_dependentes ? ` · custo deles cai ${moeda(i.reducao_custo_dependentes)} no total` : ""}</span></div>
        </div>
        <label class="c2-campo c2-rev-just"><span>Justificativa</span><input name="just" placeholder="ex.: lote pesado: 2.600 g" /></label>
      </li>`).join("")}</ul>
      <div class="c2-assist-rodape"><button type="button" class="c2-btn c2-btn-sec" data-acao="rend-recalcular">Atualizar prévia com os valores editados</button>
      ${podeHomologar() ? `<button class="c2-btn" type="submit">Aplicar selecionadas</button>` : `<p class="c2-dado-sec">Só administradores aplicam correções.</p>`}</div></form>` : `<p class="c2-ok-msg">Nenhum rendimento suspeito nesta unidade.</p>`}`;
  } catch (e) { c.innerHTML = erroHtml(e); }
}

function lerFormRendimentos() {
  const linhas = [...document.querySelectorAll("#c2-rend-form .c2-rev")];
  return linhas.map((tr) => ({ id: tr.dataset.id, sel: tr.querySelector('[name="sel"]').checked, novo: numBR(tr.querySelector('[name="novo"]').value), just: tr.querySelector('[name="just"]').value }));
}

async function aplicarRendimentos() {
  const l = lerFormRendimentos().filter((x) => x.sel);
  if (!l.length) { toast("Selecione ao menos uma preparação."); return; }
  const porId = new Map(st.rend.itens.map((i) => [i.produto_id, i]));
  try {
    const r = await cmv2AplicarRendimentos(l.map((x) => ({ produto_id: x.id, rendimento_atual: porId.get(x.id).rendimento_atual, rendimento_novo: x.novo, justificativa: x.just })));
    toast(`${r.corrigidos} rendimento(s) corrigido(s); ${r.recalculados} ficha(s) recalculada(s).`);
    await carregarBase(true); abrirRevisaoRendimentos();
  } catch (e) { avisoErro(e, e.details?.erros?.join(" ") ?? e.message); }
}

async function abrirCustoZero(insumoId) {
  const c = el("#c2-conteudo"); c.innerHTML = esqueleto(5);
  try {
    const p = await cmv2PreviaCustoZero(insumoId);
    const declarado = p.insumo.natureza_custo === "zero_declarado";
    c.innerHTML = `<nav class="c2-migalha"><button class="c2-link" data-area-ir="insumos">Insumos</button><span aria-hidden="true">/</span><span>${E(p.insumo.nome)}</span></nav>
    <header class="c2-topo"><div><h1 class="c2-h1">${E(p.insumo.nome)}</h1><p class="c2-dado-sec">${declarado ? "Custo zero declarado." : "Sem custo de aquisição: as fichas que o usam ficam incompletas."}</p></div></header>
    <section class="c2-secao c2-duas"><div><h2 class="c2-h2">Opção 1 — informar o preço de compra</h2><p class="c2-dado-sec">Se o item é comprado (ex.: água mineral, galão), cadastre preço e embalagem no cadastro de insumos.</p><button class="c2-btn c2-btn-sec" data-acao="cadastro-insumos">Abrir cadastro de insumos</button></div>
    <div><h2 class="c2-h2">Opção 2 — declarar custo zero no CMV</h2><p class="c2-dado-sec">${E(p.aviso)}</p>
    ${podeHomologar() ? `<form data-form="custo-zero" data-id="${E(insumoId)}" data-declarar="${declarado ? "0" : "1"}"><label class="c2-campo c2-campo-larga"><span>Motivo ${declarado ? "da revisão" : ""}</span><input name="motivo" required placeholder="${declarado ? "ex.: passamos a comprar água mineral" : "ex.: água da rede, absorvida nas despesas operacionais"}" /></label><button class="c2-btn">${declarado ? "Revogar custo zero" : "Declarar custo zero"}</button></form>` : `<p class="c2-dado-sec">Só administradores fazem essa declaração.</p>`}</div></section>
    <section class="c2-secao"><h2 class="c2-h2">Impacto previsto</h2>
      <p class="c2-dado">${p.afetados} ficha(s) usam este insumo. Depois da correção, <strong>${p.ficariam_sem_pendencia}</strong> ficariam sem pendência técnica e <strong>${p.continuariam_com_pendencia}</strong> continuariam com outras pendências.</p>
      <ul class="c2-lista">${p.itens.slice(0, 150).map((x) => `<li class="c2-linha c2-linha-estatica c2-linha-trans"><span class="c2-linha-nome">${E(x.nome)}</span><span class="c2-trans">${chip(x.situacao_antes)}<span aria-label="passa a">→</span>${chip(x.situacao_depois)}</span><span class="c2-linha-info">${x.pendencias_restantes.length ? `ainda: ${E([...new Set(x.pendencias_restantes.map((k) => st.pend.catalogo[k]?.onde ?? k))].join(", "))}` : ""}</span></li>`).join("")}</ul></section>`;
  } catch (e) { c.innerHTML = erroHtml(e); }
}

async function abrirHomologacao() {
  const c = el("#c2-conteudo"); c.innerHTML = esqueleto(6);
  try {
    const p = await cmv2PreviaHomologacao();
    c.innerHTML = `<header class="c2-topo"><div><h1 class="c2-h1">Homologação de fichas</h1>
      <p class="c2-dado-sec">Homologar torna o custo oficial. Só entram fichas sem pendência técnica (incluindo as preparações usadas por elas). Preço de venda não é exigido.</p></div></header>
    <p class="c2-aviso">Elegível significa que o sistema não achou pendência. Não substitui a conferência da receita por quem a conhece.</p>
    <p class="c2-dado">${p.elegiveis.filter((i) => i.sem_preparo).length} elegível(is) ainda sem modo de preparo (a composição é homologada; a operação segue incompleta).</p>
    <p class="c2-dado">${p.elegiveis.length} elegível(is) · ${p.bloqueadas.length} bloqueada(s) · ${p.homologadas} já homologada(s)${p.padronizadas ? ` · ${p.padronizadas} padronizada(s) da franquia, fora deste fluxo` : ""}</p>
    <form id="c2-hom-form"><div class="c2-hom-topo"><label class="c2-opcao-inline"><input type="checkbox" id="c2-hom-todas" /> Selecionar todas as elegíveis</label>
      ${podeHomologar() ? `<button class="c2-btn" type="submit">Homologar selecionadas</button>` : ""}</div>
      <div class="c2-filtros">
        <label class="c2-campo"><span>Tipo</span><select id="c2-hom-natureza"><option value="">Preparações e produtos</option><option value="preparacao">Só preparações</option><option value="produto_final">Só produtos finais</option></select></label>
        <label class="c2-campo"><span>Categoria</span><select id="c2-hom-categoria"><option value="">Todas</option>${[...new Set(p.elegiveis.map((i) => i.categoria).filter(Boolean))].sort().map((c) => `<option value="${E(c)}">${E(c)}</option>`).join("")}</select></label>
      </div>
      ${podeHomologar() ? `<div class="c2-hom-conf"><label class="c2-campo c2-campo-larga"><span>Observação da aprovação (opcional)</span><input name="observacao" maxlength="500" /></label><label class="c2-opcao-inline"><input type="checkbox" id="c2-hom-conferi" /> Conferi as fichas selecionadas</label></div>` : ""}
      <ul class="c2-lista">${p.elegiveis.map((i) => `<li class="c2-linha c2-linha-estatica" data-natureza="${E(i.natureza ?? "")}" data-cat="${E(i.categoria ?? "")}" data-deps="${E((i.depende_de ?? []).map((d) => d.id).join(" "))}"><label class="c2-opcao-inline"><input type="checkbox" name="hom" value="${E(i.id)}" /> <span class="c2-linha-nome">${E(i.nome)}</span></label>${chip(i.situacao)}${i.depende_de?.length ? `<span class="c2-linha-info">depende de: ${E(i.depende_de.map((d) => d.nome).join(", "))}</span>` : ""}${i.sem_preparo ? '<span class="c2-tag">sem preparo</span>' : ""}<button type="button" class="c2-link" data-acao="abrir-ficha" data-id="${E(i.id)}">Ver ficha</button></li>`).join("")}</ul></form>
    ${p.homologadas_inconsistentes?.length ? `<h2 class="c2-h2">Homologadas que precisam de nova revisão (${p.homologadas_inconsistentes.length})</h2><p class="c2-dado-sec">Foram homologadas antes e hoje não passariam na verificação. A homologação continua valendo até alguém revisar: nada é revogado automaticamente.</p><ul class="c2-lista">${p.homologadas_inconsistentes.map((i) => `<li class="c2-linha c2-linha-estatica"><span class="c2-linha-nome">${E(i.nome)}</span>${crit(i.criticidade)}<span class="c2-linha-info">${E(i.motivos.join(" "))}</span></li>`).join("")}</ul>` : ""}
    ${p.bloqueadas.length ? `<h2 class="c2-h2">Bloqueadas e por quê</h2><ul class="c2-lista">${p.bloqueadas.map((i) => `<li class="c2-linha c2-linha-estatica"><span class="c2-linha-nome">${E(i.nome)}</span>${chip(i.situacao)}<span class="c2-linha-info">${E(i.motivos.join(" "))}</span></li>`).join("")}</ul>` : ""}`;
  } catch (e) { c.innerHTML = erroHtml(e); }
}

// ================================================================== eventos
const ctxComercial = {
  repintar: () => { const y = window.scrollY; pintar(); window.scrollTo(0, y); },
  recarregar: async ({ manterArea = false } = {}) => { await carregarBase(true); if (!manterArea) ctxComercial.repintar(); },
  abrirFicha: (id, aba) => abrirFicha(id, aba),
  // Imprimir: abre a visão de PRODUÇÃO (sem custos) e chama a impressão do navegador.
  imprimir: async (id) => {
    await abrirFicha(id);
    const c = el("#c2-conteudo"); c.innerHTML = esqueleto(6);
    try { c.innerHTML = await op.htmlProducao(id); window.print(); } catch (e) { c.innerHTML = erroHtml(e); }
  },
};

async function aoClicar(ev) {
  if (await qtd.aoClicarQuantidades(ev, ctxComercial)) return;
  if (await com.aoClicarComercial(ev, ctxComercial)) return;
  const fx = ev.target.closest('[data-acao="faixa-maturidade"]');
  if (fx) { // abre/fecha sem repintar a tela (o catálogo não pisca nem perde a rolagem)
    st.matAberta = fx.getAttribute("aria-expanded") !== "true";
    fx.setAttribute("aria-expanded", String(st.matAberta)); fx.firstChild.textContent = st.matAberta ? "Ocultar detalhes" : "Detalhes";
    el("#c2-faixa-det").hidden = !st.matAberta; return;
  }
  const mo = ev.target.closest("[data-modo]"); if (mo) { trocarModo(mo.dataset.modo); return; }
  const cg = ev.target.closest("[data-categoria]");
  if (cg) { st.filtros.categoria = st.filtros.categoria === cg.dataset.categoria && !cg.dataset.areaIr ? "todas" : cg.dataset.categoria; st.limite = PASSO; if (cg.dataset.areaIr) irArea(cg.dataset.areaIr); else pintar(); return; }
  const ir = ev.target.closest("[data-area-ir]"); if (ir) { irArea(ir.dataset.areaIr); return; }
  const et = ev.target.closest("[data-etapa]"); if (et && st.assist) { coletarCampos(); st.assist.etapa = et.dataset.etapa; pintarAssistente(); posEtapa(); return; }
  // Ficha (2.1): abas e ações da parte operacional
  const aba = ev.target.closest("[data-aba]"); if (aba && st.fichaAtual) { abrirFicha(st.fichaAtual.id, aba.dataset.aba); return; }
  const o = ev.target.closest("[data-op]");
  if (o && st.fichaAtual) {
    const { id: fid, aba: faba } = st.fichaAtual;
    const acaoOp = o.dataset.op;
    if (acaoOp === "producao") { const c = el("#c2-conteudo"); c.innerHTML = esqueleto(6); try { c.innerHTML = await op.htmlProducao(fid); } catch (e) { c.innerHTML = erroHtml(e); } return; }
    if (acaoOp === "imprimir") { window.print(); return; }
    if (acaoOp === "etiqueta") { import("./etiquetaFicha.js").then((m) => m.abrirEtiqueta({ id: o.dataset.ficha, nome: o.dataset.nome })); return; }
    if (acaoOp === "fechar-producao") { abrirFicha(fid, faba); return; }
    if (acaoOp === "salvar") { o.disabled = true; if (await op.salvar()) abrirFicha(fid, faba); else o.disabled = false; return; }
    if (op.acao(acaoOp, Number(o.dataset.i))) { abrirFicha(fid, faba); return; }
  }
  const vb = ev.target.closest("[data-vis]"); if (vb) { st.vis = vb.dataset.vis; guardar("c2.catalogo.visao", st.vis); pintar(); return; }
  const ca = ev.target.closest("[data-canal-analise]");
  if (ca && st.analise) { st.canalAnalise = ca.dataset.canalAnalise; for (const x of document.querySelectorAll("[data-canal-analise]")) x.setAttribute("aria-pressed", String(x === ca)); atualizarAnalise(); return; }
  const b = ev.target.closest("[data-acao]"); if (!b) return;
  const id = b.dataset.id;
  switch (b.dataset.acao) {
    case "recarregar": await carregarBase(true); pintar(); break;
    case "mostrar-mais": { const y = window.scrollY; st.limite += PASSO; pintar(); window.scrollTo(0, y); break; }
    case "abrir-ficha": if (id) abrirFicha(id); break;
    case "rendimentos": abrirRevisaoRendimentos(); break;
    case "rend-recalcular": { const s = {}; for (const x of lerFormRendimentos()) if (x.novo > 0) s[x.id] = x.novo; abrirRevisaoRendimentos(s); break; }
    case "custo-zero": abrirCustoZero(id); break;
    case "homologacao": abrirHomologacao(); break;
    case "nova-ficha": abrirAssistente({ natureza: b.dataset.natureza ?? "produto_final" }); break;
    case "recuperar": abrirAssistente({ recuperacao: await cmv2Recuperacao(id) }); posEtapa(); break;
    case "retomar": abrirAssistente({ rascunho: await cmv2Rascunho(id) }); posEtapa(); break;
    case "assist-salvar": salvarRascunho(); break;
    case "assist-avancar": avancar(1); break;
    case "assist-voltar": avancar(-1); break;
    case "assist-concluir": concluirAssistente(); break;
    case "usar-sugestao": { const inp = document.querySelector('[data-campo="porcionamento.rendimento"]'); if (inp) { inp.value = String(b.dataset.valor).replace(".", ","); inp.dispatchEvent(new Event("input", { bubbles: true })); inp.focus(); toast("Valor preenchido. Confira com a pesagem e avance para gravar."); } break; }
    case "cadastro-insumos": (await import("./router.js")).irPara("insumos"); break;
    default: break;
  }
}

document.addEventListener("input", (ev) => {
  if (!el("#c2")) return;
  if (ev.target.id === "c2-busca") { st.filtros.busca = ev.target.value; st.limite = PASSO; const pos = ev.target.selectionStart; pintar(); const n = el("#c2-busca"); n?.focus(); n?.setSelectionRange(pos, pos); return; }
  if (ev.target.id === "c2-sim-preco") { clearTimeout(st.simTimer); st.simTimer = setTimeout(atualizarAnalise, 280); return; }
  op.aoMudar(ev.target); // campos da ficha operacional (rascunho local até "Salvar ficha")
});
document.addEventListener("change", async (ev) => {
  if (!el("#c2")) return;
  try { if (await com.aoMudarComercial(ev, ctxComercial)) return; } catch (e) { falhaAcao(e); return; }
  const m = { "c2-sit": "situacao", "c2-crit": "criticidade", "c2-cod": "codigo", "c2-cat": "categoria", "c2-ordem": "ordem" }[ev.target.id];
  if (m) { st.filtros[m] = ev.target.value; st.limite = PASSO; pintar(); }
  if (ev.target.id === "c2-meta") {
    const n = numBR(ev.target.value); st.meta = n > 0 && n < 100 ? n : null; guardar(chaveMeta(), st.meta == null ? null : String(st.meta));
    if (Number.isNaN(n)) toast("Use números no formato 30 ou 32,5."); pintar();
  }
  // "Selecionar todas" vale para o que está visível pelo filtro.
  if (ev.target.id === "c2-hom-todas") {
    for (const c of document.querySelectorAll('[name="hom"]')) c.checked = ev.target.checked && !c.closest("li").hidden;
    for (const c of [...document.querySelectorAll('[name="hom"]:checked')]) c.dispatchEvent(new Event("change", { bubbles: true }));
  }
  // Marcar um produto marca junto as preparações de que ele depende (mesmo as escondidas pelo filtro).
  if (ev.target.name === "hom" && ev.target.checked) {
    const marcar = (cx) => { for (const dep of (cx.closest("li").dataset.deps ?? "").split(" ").filter(Boolean)) { const d = document.querySelector(`#c2-hom-form [name="hom"][value="${dep}"]`); if (d && !d.checked) { d.checked = true; marcar(d); } } };
    marcar(ev.target);
  }
  if (ev.target.id === "c2-hom-natureza" || ev.target.id === "c2-hom-categoria") {
    const nat = el("#c2-hom-natureza").value; const cat = el("#c2-hom-categoria").value;
    for (const li of document.querySelectorAll("#c2-hom-form li[data-natureza]")) {
      li.hidden = (nat && li.dataset.natureza !== nat) || (cat && li.dataset.cat !== cat);
      if (li.hidden) li.querySelector('[name="hom"]').checked = false;
    }
    el("#c2-hom-todas").checked = false;
    return;
  }
  if (ev.target.dataset.confirmar || ev.target.tagName === "SELECT") op.aoMudar(ev.target);
  if ((ev.target.dataset.fotoEtapa || ev.target.dataset.fotoOficial !== undefined) && ev.target.type === "file" && st.fichaAtual) {
    if (await op.enviarFoto(ev.target)) abrirFicha(st.fichaAtual.id, st.fichaAtual.aba);
  }
});
document.addEventListener("submit", async (ev) => {
  if (!el("#c2")) return;
  const f = ev.target;
  if (f.id === "c2-sim") { ev.preventDefault(); simular(f); return; }
  if (f.id === "c2-sim-inline") { ev.preventDefault(); atualizarAnalise(); return; }
  if (f.id === "op-escalar") { ev.preventDefault(); op.escalar(f); return; }
  if (f.id === "c2-rend-form") { ev.preventDefault(); aplicarRendimentos(); return; }
  if (f.id === "c2-hom-form") {
    ev.preventDefault(); const ids = [...f.querySelectorAll('[name="hom"]:checked')].map((x) => x.value);
    if (!ids.length) { toast("Selecione ao menos uma ficha."); return; }
    if (!el("#c2-hom-conferi")?.checked) { toast("Marque que você conferiu as fichas selecionadas."); return; }
    if (!await com.confirmar(`Homologar ${ids.length} ficha(s)`, "O custo passa a ser o oficial. Preparações são processadas primeiro; as fichas continuam editáveis.", "Homologar")) return;
    try { const r = await cmv2HomologarLote(ids, f.querySelector('[name="observacao"]')?.value || null); toast(`${r.homologadas.length} homologada(s); ${r.recusadas.length} recusada(s).`); await carregarBase(true); abrirHomologacao(); } catch (e) { avisoErro(e); }
    return;
  }
  const tipo = f.dataset.form; if (!tipo) return; ev.preventDefault();
  const fd = new FormData(f);
  try {
    if (tipo === "custo-revenda") {
      const custo = numBR(fd.get("custo")); if (!(custo > 0)) { toast("Informe o custo no formato 2,50."); return; }
      await atualizarProduto(f.dataset.id, { custo });
      toast("Custo de compra salvo."); await carregarBase(true);
      if (st.assist) { st.assist.rec = await cmv2Recuperacao(st.assist.produtoId); pintarAssistente(); } else abrirFicha(f.dataset.id);
    } else if (tipo === "preco") {
      const preco = numBR(fd.get("preco")); if (!(preco > 0)) { toast("Informe o preço no formato 24,90."); return; }
      await cmv2DefinirPreco(f.dataset.id, { canal: fd.get("canal"), preco, origem: fd.get("origem") || "manual" });
      toast("Preço salvo com origem e data."); await carregarBase(true);
      if (st.assist) { st.assist.rec = await cmv2Recuperacao(st.assist.produtoId); pintarAssistente(); } else abrirFicha(f.dataset.id);
    } else if (tipo === "custo-zero") {
      const declarar = f.dataset.declarar === "1";
      const r = await cmv2DefinirCustoZero(f.dataset.id, declarar, fd.get("motivo"));
      toast(r.alterado ? `${declarar ? "Custo zero declarado" : "Declaração revogada"}; ${r.recalculados} ficha(s) recalculada(s).` : "Nada mudou.");
      await carregarBase(true); abrirCustoZero(f.dataset.id);
    } else if (tipo === "componente") {
      const [k, ref] = String(fd.get("ref")).split(":"); const q = numBR(fd.get("quantidade"));
      if (!ref || !(q > 0)) { toast("Escolha o componente e a quantidade."); return; }
      await adicionarComponente(st.assist.produtoId, { ...(k === "i" ? { insumo_id: ref } : { subproduto_id: ref }), quantidade: q, unidade: fd.get("unidade") });
      toast("Componente adicionado e custo recalculado."); st.assist.rec = await cmv2Recuperacao(st.assist.produtoId); pintarAssistente(); posEtapa();
    } else if (tipo === "aproveitamento") {
      const r = await cmv2ValidarAproveitamento(null, { pesoBruto: numBR(fd.get("bruto")), pesoLiquido: numBR(fd.get("liquido")), indiceCoccao: numBR(fd.get("ic")) });
      el("#c2-aprov-res").innerHTML = r.ok ? `<dl class="c2-dl"><div><dt>Fator de correção</dt><dd>${numero(r.fator_correcao, 3)}</dd></div><div><dt>Aproveitamento</dt><dd>${pct(r.aproveitamento_pct, 1)}</dd></div><div><dt>Perda na limpeza</dt><dd>${numero(r.perda_limpeza)} g</dd></div>${r.peso_pronto != null ? `<div><dt>Peso após preparo</dt><dd>${numero(r.peso_pronto)} g</dd></div>` : ""}<div><dt>Quantidade a lançar na ficha</dt><dd>${numero(r.quantidade_cobrada)} g (peso bruto)</dd></div></dl>${r.avisos.map((x) => `<p class="c2-aviso">${E(x)}</p>`).join("")}`
        : r.erros.map((x) => `<p class="c2-aviso c2-aviso-bad">${E(x)}</p>`).join("");
    }
  } catch (e) { avisoErro(e); }
});