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
import * as v3 from "./produtosCmv3.js";
import * as painel from "./produtosCmv3Painel.js";
import * as qtd from "./produtosCmv2Quantidades.js";
import * as api from "./api.js";
import { CANAL, categoriaDe, htmlAnalise, variacaoDe, ilustracao, htmlTarifasBuffet } from "./produtosCmv2Catalogo.js";
import {
  AREAS, SITUACAO, CRITICIDADE_ROTULO, CONFIANCA_ROTULO, ETAPA_ROTULO, NATUREZA, moeda, numero, pct, unidadeRend,
  filtrarCausas, ajudaEtapa, progressoEtapas, leituraSimulacao, fichasComPendencia,
} from "./produtosCmv2Modelo.js";

const E = escapeHtml;
// Leituras presas ao contexto (empresa/unidade): se a troca acontecer com a requisição em voo, a resposta é descartada
// (RespostaDeOutroContexto) e nunca vira estado nem tela do contexto novo. As escritas seguem diretas — já saíram com o
// token do contexto em que o usuário agiu — e o que vem depois delas (recargas, recuperação) passa por estas leituras.
const [cmv2Saude, cmv2Pendencias, cmv2Rascunhos, cmv2Rascunho, cmv2Catalogo, cmv2Recuperacao, cmv2Simular, cmv2PreviaRendimentos,
  cmv2PreviaCustoZero, cmv2PreviaHomologacao, obterHistoricoProduto, listarInsumos, listarPreparacoes, cmv2ListaProducao, cmv2Composicao, cmv2Insumos] = [api.cmv2Saude, api.cmv2Pendencias,
  api.cmv2Rascunhos, api.cmv2Rascunho, api.cmv2Catalogo, api.cmv2Recuperacao, api.cmv2Simular, api.cmv2PreviaRendimentos, api.cmv2PreviaCustoZero,
  api.cmv2PreviaHomologacao, api.obterHistoricoProduto, api.listarInsumos, api.listarPreparacoes, api.cmv2ListaProducao, api.cmv2Composicao, api.cmv2Insumos].map(doContexto);
const { cmv2AplicarRendimentos, cmv2DefinirCustoZero, cmv2SalvarRascunho, cmv2HomologarLote, cmv2CriarFicha, cmv2DefinirPreco,
  cmv2ValidarAproveitamento, atualizarProduto, adicionarComponente } = api;
const guardado = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const guardar = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* modo privado */ } };
const filtrosIniciais = () => ({ busca: "", situacao: "todas", criticidade: "todas", codigo: "todos", categoria: "todas", ordem: "categoria" });
const telasIniciais = () => ({
  prod: { busca: "", categoria: "todas", modalidade: "todas", situacao: "todas", preco: "todos", meta: "todos" }, ordem: { chave: "nome", dir: 1 },
  fichas: { tipo: "final", busca: "", situacao: "todas" }, ins: { busca: "", situacao: "todas", ordem: "nome" },
  rent: { visao: null, ordem: "maior_margem", tarifa: 0 }, aberto: null, limite: 50,
});
const st = { area: "visao", saude: null, pend: null, cat: null, producao: null, v3: telasIniciais(), insumos: null, comps: new Map(), filtros: filtrosIniciais(), ficha: null, rascunhos: [], limite: 48, canalAnalise: null };
const PASSO = 48;
// Trocar de unidade não recarrega a página: sem isto, a Visão geral, o catálogo e a Central de pendências seguiam
// mostrando as fichas da EMPRESA ANTERIOR (o cache só recarregava com "forcar"). Ver contextoEscopo.js.
registrarResetDeContexto(() => {
  painel.fecharSemPerguntar();
  Object.assign(st, { area: "visao", saude: null, pend: null, cat: null, producao: null, v3: telasIniciais(), insumos: null, comps: new Map(), rascunhos: [], ficha: null, assist: null, erro: null, filtros: filtrosIniciais(), limite: PASSO, canalAnalise: null });
});
const podeEditar = () => pode("produtos.editar");
const podeHomologar = () => pode("configuracoes.gerenciar");

const chip = (situacao) => { const s = SITUACAO[situacao] ?? SITUACAO.rascunho; return `<span class="c2-chip c2-${s.tom}">${E(s.rotulo)}</span>`; };
const crit = (c) => `<span class="c2-crit c2-crit-${c}">${E(CRITICIDADE_ROTULO[c] ?? c)}</span>`;
const esqueleto = (n = 4) => `<div class="c2-esqueleto" aria-busy="true" aria-label="Carregando">${'<div class="c2-esq-linha"></div>'.repeat(n)}</div>`;
const erroHtml = (e) => ehRespostaDeOutroContexto(e) ? "" : `<div class="c2-erro" role="alert"><strong>Não foi possível carregar.</strong> ${E(e?.message ?? "")} <button class="c2-btn c2-btn-sec" data-acao="recarregar">Tentar de novo</button></div>`;

export async function renderProdutosCmv2() {
  const view = el("#view");
  view.innerHTML = `<div class="c2 c3" id="c2">
    <header class="c3-cab"><h1>Produtos e CMV</h1><nav class="c2-nav" aria-label="Áreas de Produtos e CMV">${abasVisiveis().map((a) => `<button class="c2-nav-item" data-area="${a.id}" aria-current="${a.id === abaDe(st.area) ? "page" : "false"}">${E(a.rotulo)}</button>`).join("")}</nav></header>
    <main class="c2-conteudo" id="c2-conteudo" tabindex="-1">${esqueleto(6)}</main>
  </div>`;
  view.querySelector(".c2-nav").addEventListener("click", (ev) => { const b = ev.target.closest("[data-area]"); if (b) irArea(b.dataset.area); });
  view.querySelector("#c2").addEventListener("click", (ev) => aoClicar(ev).catch(falhaAcao)); // #c2 é recriado a cada abertura: sem listeners duplicados
  // linhas de gráfico são itens de lista com papel de botão: Enter e espaço fazem o mesmo que o clique
  view.querySelector("#c2").addEventListener("keydown", (ev) => { if ((ev.key === "Enter" || ev.key === " ") && ev.target.matches?.('li[role="button"]')) { ev.preventDefault(); ev.target.click(); } });
  const g = geracaoContexto();
  await carregarBase();
  if (contextoMudou(g)) return; // trocou de unidade durante a carga: a tela nova faz a própria carga
  pintar();
}

const verCustos = () => pode("cmv.ver");
const abasVisiveis = () => v3.ABAS.filter((a) => !a.custos || verCustos());
/** Telas auxiliares (importar, pendências…) mantêm marcada a área de onde saíram. */
const abaDe = (area) => ({ importar: "produtos", revisao: "produtos", pendencias: "fichas", quantidades: "fichas", precificacao: "rentabilidade" })[area] ?? area;
const marcarAba = (area) => { for (const b of document.querySelectorAll(".c2-nav-item")) b.setAttribute("aria-current", b.dataset.area === abaDe(area) ? "page" : "false"); };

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
      pode("cmv.ver") ? api.cmv2Buffet().catch(() => null) : null,
      // Limite de CMV salvo na unidade (mesmo das Configurações). Sem permissão ou falha: fica a meta deste navegador.
      pode("cmv.ver") && pode("configuracoes.ver") ? api.obterMetasCmvUnidade().then((x) => x?.data ?? null).catch(() => null) : null]);
    if (contextoMudou(g)) return; // resposta da unidade anterior: descartada
    [st.saude, st.pend, st.rascunhos, st.cat, st.producao] = r;
    st.insumos = null; st.comps = new Map(); st.metaUnidade = r[6];
    const bf = r[5];
    if (bf?.faixas?.length && Array.isArray(st.cat?.itens)) {
      const porId = new Map(bf.itens.map((x) => [x.id, x.custo_kg]));
      for (const i of st.cat.itens) if (porId.has(i.id)) i.buffet = { custo_kg: porId.get(i.id), faixas: bf.faixas };
    }
    // Indicadores, gráficos e categorias olham só o cardápio ATIVO; `todos` guarda o catálogo completo para as listas.
    if (Array.isArray(st.cat?.itens)) st.cat = { ...st.cat, todos: st.cat.itens, itens: st.cat.itens.filter((i) => (i.disponibilidade ?? "ativo") === "ativo" || i.tipo === "submontagem" || !i.vendavel) };
    // Catálogo é complementar: resposta ausente ou fora do formato não derruba a tela (cai para situação e pendências).
    if (!Array.isArray(st.cat?.itens) || !st.cat?.indicadores) st.cat = null;
    st.erro = null;
  } catch (e) { if (!contextoMudou(g)) st.erro = e; }
}

function irArea(area) {
  if (area === "preparacoes") { st.v3.fichas.tipo = "preparacao"; area = "fichas"; }
  st.area = area; st.ficha = null; st.limite = PASSO; st.v3.limite = 50; st.v3.aberto = null;
  marcarAba(area);
  pintar();
  el("#c2-conteudo")?.focus({ preventScroll: true });
}

function pintar() {
  const c = el("#c2-conteudo"); if (!c) return;
  if (st.erro) { c.innerHTML = erroHtml(st.erro); return; }
  const fn = { visao: telaVisao, produtos: telaProdutos, fichas: telaFichas, insumos: telaInsumos, pendencias: telaPendencias, precificacao: telaPrecificacaoCompleta,
    rentabilidade: telaRentabilidade, importar: com.telaImportar, revisao: com.telaRevisao, quantidades: qtd.telaQuantidades }[st.area] ?? telaVisao;
  const r = fn();
  if (r instanceof Promise) {
    c.innerHTML = esqueleto(5);
    // Sem o catch, qualquer falha ao montar a tela deixava o esqueleto "carregando" para sempre.
    const g = geracaoContexto();
    r.then((html) => { if (html != null && !contextoMudou(g)) c.innerHTML = html; }).catch((e) => { if (contextoMudou(g) || ehRespostaDeOutroContexto(e)) return; console.error("[cmv2] falha ao montar a tela", st.area, e); c.innerHTML = erroHtml(e); });
  } else c.innerHTML = r;
}

// ================================================================== AS CINCO TELAS (apresentação em produtosCmv3.js)
const itensCatalogo = () => st.cat?.todos ?? st.cat?.itens ?? null;
// Meta de CMV: mesma preferência de antes (neste navegador, por empresa), para não perder o que já foi digitado.
const chaveMeta = () => `c2.catalogo.meta:${state.sessao?.empresa?.id ?? "-"}`;
// A meta compartilhada é o "CMV saudável" salvo nas Configurações da unidade; sem ele, vale a deste navegador.
const metaDaUnidade = () => (st.metaUnidade?.persistido && st.metaUnidade.cmvSaudavel > 0 ? Number(st.metaUnidade.cmvSaudavel) : null);
const metaCmv = () => metaDaUnidade() ?? (Number(guardado(chaveMeta(), "")) || null);
const vistaProdutos = () => (guardado("c2.catalogo.visao", "tabela") === "cards" ? "vitrine" : "tabela");
const opcoesMeta = () => ({ meta: metaCmv(), editarMeta: podeEditar(), metaDaUnidade: metaDaUnidade() != null });
/** Quem não vê custos (ex.: Cozinha) não recebe o catálogo com valores: usa a situação das fichas, sem nenhum número. */
function itensParaTela() {
  const c = itensCatalogo();
  if (c) return c;
  return (st.pend?.produtos ?? []).map((p) => ({ id: p.id, nome: p.nome, tipo: p.tipo, vendavel: p.tipo !== "submontagem", situacao: p.situacao, disponibilidade: "ativo", rendimento: 1, canais: [], principal: null, custo: null }));
}
const botaoNova = (natureza = "produto_final") => (podeEditar() && st.saude.perfil.recursos.assistente_receitas ? `<button class="c2-btn" data-acao="nova-ficha" data-natureza="${natureza}">${natureza === "preparacao" ? "Nova preparação" : "Nova ficha"}</button>` : "");

function telaVisao() { return v3.telaVisao({ itens: itensParaTela(), saude: st.saude, verCustos: verCustos(), ...opcoesMeta() }) + rascunhosHtml(false); }

function telaProdutos() {
  const itens = itensParaTela(); const mapa = new Map(itens.map((i) => [i.id, i]));
  const html = v3.telaProdutos({ ...opcoesMeta(), visao: vistaProdutos(), itens, filtros: st.v3.prod, ordem: st.v3.ordem, aberto: st.v3.aberto, limite: st.v3.limite, verCustos: verCustos(), novaFicha: botaoNova(),
    podeImportar: podeEditar() && verCustos(), controles: (i) => com.htmlControles({ id: i.id, nome: i.nome }, mapa), lote: (filtrados, vis) => com.htmlLote(filtrados, vis) });
  if (st.v3.aberto) queueMicrotask(() => carregarComposicao(st.v3.aberto, "[data-c3-comp]"));
  return html + (podeEditar() ? `<p class="c3-nota"><button type="button" class="c2-link" data-com="selecionar">Selecionar vários</button> para pausar ou reativar de uma vez.</p>` : "");
}

function telaFichas() {
  return v3.telaFichas({ itens: itensParaTela(), filtros: st.v3.fichas, limite: st.v3.limite, verCustos: verCustos(), admin: podeHomologar(), pendentes: fichasComPendencia(st.saude),
    novaFicha: botaoNova(st.v3.fichas.tipo === "preparacao" ? "preparacao" : "produto_final") });
}

async function telaInsumos() {
  if (!st.insumos) { try { st.insumos = (await cmv2Insumos()).itens; } catch (e) { return erroHtml(e); } }
  return v3.telaInsumos({ insumos: st.insumos, filtros: st.v3.ins, aberto: st.v3.aberto, limite: st.v3.limite, podeEditar: pode("insumos.editar") });
}

function telaRentabilidade() {
  const itens = itensCatalogo();
  if (!itens) return `<p class="c2-aviso">Os custos e margens não estão disponíveis para este acesso.</p>`;
  return v3.telaRentabilidade({ itens, estado: st.v3.rent, limite: st.v3.limite, ...opcoesMeta() });
}

/** Composição aberta de uma ficha, guardada até a próxima recarga. */
async function carregarComposicao(id, seletor) {
  const alvo = () => [...document.querySelectorAll(seletor)].find((x) => (x.dataset.c3Comp ?? id) === id);
  const a = alvo(); if (!a || !a.innerHTML.trim()) return;
  try {
    if (!st.comps.has(id)) st.comps.set(id, await cmv2Composicao(id));
    const b = alvo(); if (b) b.innerHTML = v3.htmlComposicao(st.comps.get(id));
  } catch (e) { const b = alvo(); if (b && !ehRespostaDeOutroContexto(e)) b.innerHTML = `<p class="c2-aviso">Não foi possível abrir a composição. ${E(e?.message ?? "")}</p>`; }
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
    <label class="c2-campo"><span>Meta de CMV (%)</span><input name="meta" inputmode="decimal" placeholder="ex.: 30" value="${metaCmv() != null ? E(String(metaCmv()).replace(".", ",")) : ""}" /></label>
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
    marcarAba("fichas");
    const lote = d.ingredientes.reduce((s, x) => s + (x.ativo !== false && x.custo_aplicado != null ? x.custo_aplicado : 0), 0);
    const semCusto = d.ingredientes.some((x) => x.custo_aplicado == null || (!x.custo_zero_declarado && x.tipo === "insumo" && !(x.custo_unitario_base > 0)));
    const usadoPor = st.pend.produtos.filter((p) => p.pendencias.some((x) => x.codigo === "preparacao_comprometida" && x.detalhe === id));
    // GET /produtos/:id/historico responde { data: { produto, pendente, alteracoes: [{ created_at, usuario_nome, mudancas[] }] } }.
    const h0 = hist?.data ?? hist;
    const histLista = (Array.isArray(h0) ? h0 : h0?.alteracoes ?? h0?.grupos ?? h0?.itens ?? []).slice(0, 20);
    // vendido por peso (buffet): custo e rendimento em kg, e o "sem preço de venda" não se aplica (o preço é a tarifa)
    const porPeso = !prep && ["g", "kg", "ml", "l"].includes(d.porcionamento.unidade_rendimento);
    const buffet = porPeso ? (st.cat?.todos ?? st.cat?.itens ?? []).find((x) => x.id === id)?.buffet : null;
    const pendencias = rec.etapas.flatMap((e) => e.pendencias).filter((x) => !(x.codigo === "sem_preco_venda" && (buffet || (st.cat?.todos ?? st.cat?.itens ?? []).find((y) => y.id === id)?.preco_referencia != null)));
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

    const arvore = verCustos && !temBruto; // com custos: composição aberta (preparações expansíveis) no lugar da tabela simples
    const painel = {
      composicao: () => `
        <section class="c2-secao"><div class="c2-secao-topo"><h2 class="c2-h2">Composição do lote</h2><p class="c2-dado-sec">${E(rendTxt)}</p></div>
          ${arvore ? `<div data-c3-comp="${E(id)}"><p class="c3-nd">Carregando composição…</p></div>` : `<div class="c2-tabela-envolve"><table class="c2-tabela c2-tabela-comp"><thead><tr><th scope="col">Componente</th><th scope="col">Quantidade</th>${temBruto ? `<th scope="col">Bruto → líquido</th>` : ""}${verCustos ? `<th scope="col">Custo por unidade</th><th scope="col">No lote</th><th scope="col"><span class="c2-sr">Participação no custo</span></th>` : ""}</tr></thead>
          <tbody>${d.ingredientes.map((x) => {
            const desconhecido = x.custo_unitario_base == null || (!x.custo_zero_declarado && x.tipo === "insumo" && !(x.custo_unitario_base > 0));
            const part = verCustos && !desconhecido && totalAtivo > 0 && x.ativo !== false ? (x.custo_aplicado / totalAtivo) * 100 : null;
            return `<tr class="${x.ativo === false ? "c2-inativa" : ""}"><td>${E(x.nome)}${x.tipo === "submontagem" ? ' <span class="c2-tag c2-tag-prep">preparação</span>' : ""}${verCustos && x.custo_zero_declarado ? ' <span class="c2-tag c2-tag-zero">zero declarado</span>' : ""}</td>
            <td data-rotulo="Quantidade">${numero(x.quantidade, 3)} ${E(x.unidade)}</td>
            ${temBruto ? `<td data-rotulo="Bruto → líquido">${x.peso_bruto ? `${numero(x.peso_bruto)} → ${numero(x.peso_liquido)} g <small class="c2-fc">FC ${numero(x.peso_bruto / x.peso_liquido, 2)} · aproveita ${pct((x.peso_liquido / x.peso_bruto) * 100, 0)}</small>` : '<span class="c2-dado-sec">—</span>'}</td>` : ""}
            ${verCustos ? `<td data-rotulo="Custo por unidade">${desconhecido ? '<span class="c2-tag c2-tag-bad">desconhecido</span>' : moeda(x.custo_unitario_base, { unidade: x.unidade_base })}</td><td data-rotulo="No lote">${desconhecido ? "—" : moeda(x.custo_aplicado)}</td>
            <td class="c2-part" data-rotulo="Participação">${part != null ? `<span class="c2-part-barra" style="--w:${Math.max(2, Math.min(100, part)).toFixed(1)}%"></span><span>${pct(part, 0)}</span>` : ""}</td>` : ""}</tr>`;
          }).join("")}</tbody>
          ${verCustos ? `<tfoot><tr><th scope="row">Total do lote</th><td></td>${temBruto ? "<td></td>" : ""}<td></td><td><strong>${moeda(lote)}</strong>${semCusto ? ' <span class="c2-tag c2-tag-bad">incompleto</span>' : ""}</td><td></td></tr></tfoot>` : ""}</table></div>`}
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

    const itemCat = (st.cat?.todos ?? st.cat?.itens ?? []).find((x) => x.id === id);
    const nums = principal ? { preco: principal.preco, origem: "vigente", cmv: principal.cmv_pct, margem: principal.margem_bruta, margemPct: principal.margem_bruta_pct }
      : itemCat ? v3.comercial(itemCat) : { preco: null, origem: null };

    c.innerHTML = `
    <nav class="c2-migalha"><button class="c2-link" data-area-ir="${prep ? "preparacoes" : "fichas"}">${prep ? "Preparações" : "Fichas técnicas"}</button><span aria-hidden="true">/</span><span>${E(rec.nome)}</span></nav>
    <header class="c2-ficha-cab">
      <div class="c2-ficha-foto ${foto ? "" : "c2-ficha-foto-vazia"}">${foto ? `<img src="${E(foto)}" alt="Foto oficial de ${E(rec.nome)}" />` : `<span aria-hidden="true">${E(String(rec.nome).trim().charAt(0))}</span><button class="c2-link c2-ficha-foto-add" data-aba="apresentacao">Adicionar foto</button>`}</div>
      <div class="c2-ficha-id"><p class="c2-ficha-nat">${E(NATUREZA[rec.natureza]?.rotulo ?? "")}${ci && !prep ? ` <span>${E(v3.categoriaDoItem(ci))}</span>` : ""}${variacao ? ` <span>${E(variacao)}</span>` : ""}</p><h1 class="c2-ficha-nome">${E(rec.nome)}</h1>
        <div class="c2-ficha-status">${ci ? (({ tom, rotulo }) => `<span class="c3-chip c3-chip-${tom}">${E(rotulo)}</span>`)(v3.situacaoDe(ci)) : chip(item?.situacao)}</div></div>
      <div class="c2-ficha-acoes">
        ${podeEditar() && st.saude.perfil.recursos.assistente_receitas && !pendencias.length ? `<button class="c2-btn c2-btn-sec" data-acao="recuperar" data-id="${E(id)}">Editar com o assistente</button>` : ""}
        <button class="c2-btn c2-btn-sec" data-op="producao">Visão de produção</button>
      </div>
    </header>
    <dl class="c2-numeros" aria-label="Números da ficha">
      ${verCustos ? `<div class="${custoConfiavel ? "c2-num-destaque" : "c2-num-pend"}"><dt>Custo por ${E(unidadeCusto)}</dt><dd>${custoConfiavel ? moeda(rec.custo_unitario) : "Indisponível"}</dd><small>${custoConfiavel ? (homolog === "homologada" ? "ficha oficial" : "calculado, não homologado") : "custo com pendência"}</small></div>
      ${prep ? `<div><dt>Custo do lote</dt><dd>${semCusto ? "Incompleto" : moeda(lote)}</dd><small>${((n) => `${n} componente${n === 1 ? "" : "s"}`)(d.ingredientes.filter((x) => x.ativo !== false).length)}</small></div>`
        : `<div><dt>${nums.origem === "referencia" ? "Preço de referência" : nums.origem === "buffet" ? `Buffet · ${E(nums.faixa)}` : `Preço${principal ? ` · ${E(CANAL[principal.canal] ?? principal.canal)}` : ""}`}</dt><dd>${nums.preco != null ? `${moeda(nums.preco)}${nums.origem === "buffet" ? "<span>/kg</span>" : ""}` : "—"}</dd><small>${nums.origem === "referencia" ? "escrito na ficha, não é o vigente" : nums.origem === "buffet" ? "tarifa por quilo" : principal ? (canais.length > 1 ? `+ ${canais.length - 1} canal${canais.length > 2 ? "is" : ""}` : "preço vigente") : "sem preço cadastrado"}</small></div>`}` : ""}
      ${prep || rendPend || Number(d.porcionamento.rendimento) !== 1 || !verCustos ? `<div class="${rendPend ? "c2-num-pend" : ""}"><dt>Rendimento</dt><dd>${numero(d.porcionamento.rendimento, 3)} <span>${E(prep || porPeso ? unidadeRend(d.porcionamento.unidade_rendimento, d.porcionamento.rendimento) : Number(d.porcionamento.rendimento) === 1 ? "porção" : "porções")}</span></dd><small>${rendPend ? "confira pesando o lote" : "por lote"}</small></div>` : ""}
      ${verCustos && !prep ? `<div><dt>CMV</dt><dd>${custoConfiavel && nums.cmv != null ? pct(nums.cmv, 1) : "—"}</dd><small>${nums.preco == null ? "sem preço de venda" : !custoConfiavel ? "aguarda custo confiável" : metaCmv() != null && nums.cmv != null ? `<b class="${nums.cmv > metaCmv() ? "c3-ruim" : ""}">${v3.textoMeta(nums.cmv - metaCmv())}</b> da meta de ${numero(metaCmv(), 1)}%` : nums.origem === "referencia" ? "sobre o preço de referência" : "custo ÷ preço"}</small></div>
      <div><dt>Margem bruta</dt><dd class="${nums.margem < 0 ? "c2-neg" : ""}">${custoConfiavel && nums.margem != null ? moeda(nums.margem) : "—"}</dd><small>${nums.margem != null && custoConfiavel ? `${pct(nums.margemPct, 1)} do preço, não é lucro` : "precisa de custo e preço"}</small></div>` : ""}
    </dl>
    ${verCustos && custoConfiavel ? htmlTarifasBuffet((st.cat?.todos ?? st.cat?.itens ?? []).find((x) => x.id === id)) : ""}
    ${pendencias.length ? `<section class="c2-falta ${pendencias.some((p) => ["critica", "alta"].includes(p.criticidade)) ? "" : "c2-falta-leve"}" aria-labelledby="c2-falta-t"><h2 id="c2-falta-t" class="c2-h3">O que falta nesta ficha</h2><ul>${pendencias.map((p) => `<li>${crit(p.criticidade)}<div><strong>${E(p.problema)}</strong>${p.textos?.length ? `<ul>${p.textos.map((t) => `<li>${E(t)}</li>`).join("")}</ul>` : ""}<p>${E(p.correcao)}${p.detalhe?.sugestao ? ` Valor provável: <strong>${numero(p.detalhe.sugestao, 0)} ${E(p.detalhe.unidade)}</strong> — confirme pesando o lote.` : ""}</p></div></li>`).join("")}</ul>
      ${podeEditar() && st.saude.perfil.recursos.assistente_receitas ? `<button class="c2-btn" data-acao="recuperar" data-id="${E(id)}">Corrigir agora</button>` : ""}</section>` : ""}
    <nav class="c2-abas" role="tablist" aria-label="Seções da ficha">${abas.map(([k, r]) => `<button role="tab" class="c2-aba" data-aba="${k}" aria-selected="${k === aba}" ${k === aba ? "" : 'tabindex="-1"'}>${r}</button>`).join("")}</nav>
    <div class="c2-aba-painel" role="tabpanel" id="c2-painel">${painel[aba]()}</div>
    ${["preparo", "producao", "apresentacao"].includes(aba) ? op.barraSalvar() : ""}`;
    if (aba === "composicao" && verCustos) {
      if (!arvore) el("#c2-painel").insertAdjacentHTML("beforeend", `<section class="c2-secao" aria-labelledby="c3-comp-t"><h2 id="c3-comp-t" class="c2-h2">Custos da ficha</h2><div data-c3-comp="${E(id)}"><p class="c3-nd">Carregando composição…</p></div></section>`);
      carregarComposicao(id, "[data-c3-comp]");
    }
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

/** Atalho de um indicador: abre a lista correspondente já filtrada. */
function irPara(destino) {
  const [tipo, ...resto] = destino.split(":"); const valor = resto.join(":");
  if (tipo === "fichas") { st.v3.fichas = { ...telasIniciais().fichas }; st.v3.limite = 50; irArea("fichas"); return; }
  st.v3.prod = { ...telasIniciais().prod, ...(tipo === "revisao" ? { situacao: "revisao" } : tipo === "preco" ? { preco: valor } : tipo === "categoria" ? { categoria: valor } : {}) };
  st.v3.limite = 50; irArea("produtos");
}

function aoClicarV3(ev) {
  const t = ev.target;
  const ord = t.closest("[data-c3-ordem]");
  if (ord) { const k = ord.dataset.c3Ordem; st.v3.ordem = { chave: k, dir: st.v3.ordem.chave === k ? -st.v3.ordem.dir : ["nome", "modalidade", "situacao"].includes(k) ? 1 : -1 }; pintar(); el(`[data-c3-ordem="${k}"]`)?.focus(); return true; }
  const tipo = t.closest("[data-c3-tipo]");
  if (tipo) { st.v3.fichas.tipo = tipo.dataset.c3Tipo; st.v3.limite = 50; pintar(); return true; }
  const vis = t.closest("[data-c3-visao]");
  if (vis) { st.v3.rent.visao = vis.dataset.c3Visao; st.v3.limite = 50; pintar(); return true; }
  const tar = t.closest("[data-c3-tarifa]");
  if (tar) { st.v3.rent.tarifa = Number(tar.dataset.c3Tarifa); pintar(); el(`[data-c3-tarifa="${st.v3.rent.tarifa}"]`)?.focus(); return true; }
  const modo = t.closest("[data-c3-modo-lista]");
  if (modo) { guardar("c2.catalogo.visao", modo.dataset.c3ModoLista === "vitrine" ? "cards" : "lista"); st.v3.aberto = null; pintar(); el(`[data-c3-modo-lista="${modo.dataset.c3ModoLista}"]`)?.focus(); return true; }
  const ir = t.closest("[data-c3-ir]");
  if (ir) { irPara(ir.dataset.c3Ir); return true; }
  const b = t.closest("[data-c3]");
  if (!b) return false;
  const a = b.dataset.c3;
  if (a === "expandir") { st.v3.aberto = st.v3.aberto === b.dataset.id ? null : b.dataset.id; const y = window.scrollY; const r = pintar(); window.scrollTo(0, y); el(`[data-c3="expandir"][data-id="${b.dataset.id}"]`)?.focus({ preventScroll: true }); return true; }
  if (a === "mais") { const y = window.scrollY; st.v3.limite += 50; pintar(); window.scrollTo(0, y); return true; }
  if (a === "limpar") { Object.assign(st.v3, { prod: telasIniciais().prod, fichas: { ...telasIniciais().fichas, tipo: st.v3.fichas.tipo }, ins: telasIniciais().ins, limite: 50 }); pintar(); return true; }
  if (a === "ver-revisao") { st.v3.prod = { ...telasIniciais().prod, situacao: "revisao" }; irArea("produtos"); return true; }
  return false;
}

// O painel do produto abre sobre a tela atual: filtros, ordenação e rolagem ficam como estavam.
const contextoPainel = () => ({
  raiz: el("#c2"), meta: metaCmv(),
  item: (id) => (st.cat?.todos ?? st.cat?.itens ?? []).find((i) => i.id === id),
  abrirFicha: (id) => abrirFicha(id),
  async aoSalvar() {
    const y = window.scrollY;
    await carregarBase(true);
    await pintar();
    window.scrollTo(0, y);
  },
});

async function aoClicar(ev) {
  const insumo = ev.target.closest("[data-c3-insumo]");
  if (insumo) { painel.abrirPainelInsumo(contextoPainel(), insumo.dataset.c3Insumo, insumo); return; }
  if (await qtd.aoClicarQuantidades(ev, ctxComercial)) return;
  if (await com.aoClicarComercial(ev, ctxComercial)) return;
  if (aoClicarV3(ev)) return;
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
    case "abrir-ficha":
      // nome do produto, linha de gráfico ou célula abrem o painel; botões "Abrir ficha" levam à ficha completa
      if (id && st.cat && st.area !== "fichas" && !el("#c2-conteudo .c2-abas") && b.matches(".c3-nome, .c3-link, .c3-cel, .c3-barras li")) painel.abrirPainel(contextoPainel(), id, { origem: b });
      else if (id) abrirFicha(id);
      break;
    case "editar-produto": if (id) {
      const origem = b.closest(".c2-menu") ? document.querySelector(`[data-com="menu"][data-id="${CSS.escape(id)}"]`) : b;
      document.querySelector(".c2-menu")?.remove();
      painel.abrirPainel(contextoPainel(), id, { aba: b.dataset.aba, origem });
    } break;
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
  if (ev.target.id === "c3-busca") {
    const alvo = st.area === "fichas" ? st.v3.fichas : st.area === "insumos" ? st.v3.ins : st.v3.prod;
    alvo.busca = ev.target.value; st.v3.limite = 50; const pos = ev.target.selectionStart; pintar();
    queueMicrotask(() => { const n = el("#c3-busca"); n?.focus(); n?.setSelectionRange(pos, pos); }); return;
  }
  if (ev.target.id === "c2-busca") { st.filtros.busca = ev.target.value; st.limite = PASSO; const pos = ev.target.selectionStart; pintar(); const n = el("#c2-busca"); n?.focus(); n?.setSelectionRange(pos, pos); return; }
  if (ev.target.id === "c2-sim-preco") { clearTimeout(st.simTimer); st.simTimer = setTimeout(atualizarAnalise, 280); return; }
  op.aoMudar(ev.target); // campos da ficha operacional (rascunho local até "Salvar ficha")
});
document.addEventListener("change", async (ev) => {
  if (!el("#c2")) return;
  try { if (await com.aoMudarComercial(ev, ctxComercial)) return; } catch (e) { falhaAcao(e); return; }
  if (ev.target.id === "c3-meta") {
    const txt = ev.target.value.trim(); const n = numBR(txt);
    if (txt && !(n > 0 && n < 100)) { toast("A meta de CMV é um percentual entre 0 e 100, como 30 ou 32,5."); ev.target.value = metaCmv() == null ? "" : String(metaCmv()).replace(".", ","); return; }
    guardar(chaveMeta(), txt ? String(n) : null); st.v3.limite = 50; pintar(); el("#c3-meta")?.focus(); return;
  }
  if (ev.target.dataset.c3Ordenar != null) { const [chave, dir] = ev.target.value.split(":"); st.v3.ordem = { chave, dir: Number(dir) }; pintar(); el("[data-c3-ordenar]")?.focus(); return; }
  const f3 = ev.target.dataset.c3Filtro;
  if (f3) {
    const alvo = st.area === "fichas" ? st.v3.fichas : st.area === "insumos" ? st.v3.ins : st.area === "rentabilidade" ? st.v3.rent : st.v3.prod;
    alvo[f3] = ev.target.value; st.v3.limite = 50; pintar(); el(`[data-c3-filtro="${f3}"]`)?.focus(); return;
  }
  const m = { "c2-sit": "situacao", "c2-crit": "criticidade", "c2-cod": "codigo", "c2-cat": "categoria", "c2-ordem": "ordem" }[ev.target.id];
  if (m) { st.filtros[m] = ev.target.value; st.limite = PASSO; pintar(); }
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