// Painel lateral do produto: ver, corrigir, conferir o impacto e salvar sem sair da lista.
// Nenhuma conta financeira é feita aqui: custo, CMV e margem vêm das prévias do servidor (que não gravam nada).
import { escapeHtml as E, toast, fmtDataHora } from "./utils.js";
import { pode } from "./sessao.js";
import { geracaoContexto, contextoMudou } from "./contextoEscopo.js";
import * as api from "./api.js";
import * as op from "./fichaOperacionalTela.js";
import { moeda, pct, numero } from "./produtosCmv2Modelo.js";
import { categoriaDoItem } from "./produtosCmv3.js";
import { SUGESTOES, categoriaComercial } from "./produtosCmv3Categorias.js";

let p = null; // estado do painel aberto

const verCmv = () => pode("cmv.ver");
const podeReceita = () => verCmv() && pode("produtos.editar");
const podeInsumo = () => verCmv() && pode("insumos.editar");
const podeHomologar = () => pode("configuracoes.gerenciar");
const din = (v) => (v == null ? "—" : moeda(v));
const unit = (v) => (v == null ? "sem custo" : moeda(v));
const perc = (v) => (v == null ? "—" : pct(v, 1));
const ler = (txt) => Number(String(txt).trim().replace(/\./g, (m, i, s) => (s.includes(",") ? "" : ".")).replace(",", "."));

// Rascunho de um produto: cada aba salva a sua parte; trocar de aba ou abrir uma preparação não perde nada.
const rascunhoNovo = () => ({ mudancas: new Map(), novas: [], precoDigitado: "", rendimento: null, mao: null, campos: {} });
const sujo = (r) => r.mudancas.size > 0 || r.novas.length > 0 || !!r.precoDigitado || !!r.rendimento || !!r.mao || Object.keys(r.campos).length > 0;
const preparoSujo = () => !!p?.operacional && op.fichaAberta()?.produtoId === p.id && op.temAlteracoes();
export const temPendencia = () => !!p && (sujo(p.r) || p.pilha.some((x) => sujo(x.r)) || !!p.insumo?.sujo || preparoSujo());

/** Atalhos do menu das listas e do painel; só aparecem os que a pessoa pode usar. */
export function acoesRapidas() {
  const l = [];
  if (podeReceita()) l.push(["composicao", "Editar composição"], ["rendimento", "Corrigir rendimento"]);
  if (verCmv() && pode("produtos.editar")) l.push(["precos", "Alterar preço"]);
  if (podeReceita() && podeInsumo()) l.push(["custo", "Atualizar custo de insumo"]);
  if (podeReceita()) l.push(["mao", "Editar mão de obra"]);
  if (pode("produtos.editar")) l.push(["categoria", "Alterar categoria"]);
  if (op.podeEditarOp()) l.push(["preparo", "Foto e modo de preparo"]);
  return l;
}

export function fecharSemPerguntar() {
  if (!p) return;
  if (p.operacional) op.descartar();
  const volta = p.origem; clearTimeout(p.timer); p.no.remove(); p = null;
  document.removeEventListener("keydown", teclado, true);
  if (volta?.isConnected) volta.focus({ preventScroll: true });
}

/** ctx: { raiz, item(id), meta, aoSalvar(), abrirFicha(id) } */
export function abrirPainel(ctx, id, { aba = "resumo", insumo = null, origem = document.activeElement } = {}) {
  fecharSemPerguntar();
  const no = document.createElement("div");
  no.className = "c3-painel-fundo";
  no.innerHTML = '<aside class="c3-painel" role="dialog" aria-modal="true" aria-labelledby="c3-painel-t" tabindex="-1"></aside>';
  ctx.raiz.appendChild(no);
  p = { ctx, no, origem, pilha: [], insumo: null, geracao: geracaoContexto(), categorias: null };
  no.addEventListener("click", (ev) => clique(ev).catch(falha));
  no.addEventListener("input", digitou);
  no.addEventListener("change", (ev) => mudou(ev).catch(falha));
  // cliques de dentro do painel não chegam à tela de trás
  for (const t of ["click", "input", "change"]) no.addEventListener(t, (ev) => ev.stopPropagation());
  document.addEventListener("keydown", teclado, true);
  iniciar(id, aba);
  if (insumo) abrirInsumo(insumo).catch(falha);
}

/** Abre o painel já no preço de compra de um insumo (a partir da lista de insumos). */
export function abrirPainelInsumo(ctx, insumo, origem = document.activeElement) {
  abrirPainel(ctx, null, { insumo, origem });
}

const NAVEGACAO = () => ({ editor: null, arvore: null, previa: null, canal: "balcao", revisando: false, historico: null, fechando: false, erro: null, trocando: null, peso: null, operacional: false, soInsumos: false, focar: null });
function iniciar(id, aba) {
  const atalho = aba === "custo" ? { aba: "composicao", soInsumos: true } : aba === "categoria" ? { aba: "resumo", focar: "cat" } : { aba };
  Object.assign(p, NAVEGACAO(), { id, r: rascunhoNovo() }, atalho);
  pintar();
  p.no.querySelector(".c3-painel").focus({ preventScroll: true });
  if (id) carregar().then(() => entrarNaAba()).catch(falha);
}

/** O que cada aba precisa buscar ao ser aberta. */
async function entrarNaAba() {
  if (!p?.id) return;
  const no = p.no; const id = p.id;
  if (p.aba === "historico" && !p.historico) { const r = await api.obterHistoricoProduto(id); if (!vivo(no) || p.id !== id) return; p.historico = r?.data?.alteracoes ?? []; }
  if (p.aba === "resumo" && !p.categorias && pode("produtos.editar")) { const r = await api.cmv2Categorias(); if (!vivo(no)) return; p.categorias = r?.itens ?? []; }
  if (p.aba === "preparo" && !p.operacional) { if (!(op.fichaAberta()?.produtoId === id && op.temAlteracoes())) await op.carregarOperacional(id); if (!vivo(no) || p.id !== id) return; p.operacional = true; }
  pintar();
  if (p.focar) { p.no.querySelector(`[data-foco="${p.focar}"]`)?.focus(); p.focar = null; }
  if (p.aba === "composicao" ? p.r.mudancas.size || p.r.novas.length : p.aba === "rendimento" ? p.r.rendimento : p.aba === "mao" ? p.r.mao : p.aba === "precos" ? p.r.precoDigitado : false) agendar();
}

const vivo = (alvo) => p && p.no === alvo && !contextoMudou(p.geracao);

async function carregar() {
  const no = p.no; const id = p.id;
  if (podeReceita()) {
    const ed = await api.cmv2Editor(id);
    if (!vivo(no) || p.id !== id) return;
    p.editor = ed;
  } else if (verCmv()) {
    const a = await api.cmv2Composicao(id);
    if (!vivo(no) || p.id !== id) return;
    p.arvore = a;
  }
  pintar();
}

function falha(e) {
  if (!p) return;
  p.erro = e?.message ?? "Não foi possível concluir. Tente de novo.";
  p.salvando = false;
  pintar();
}

function teclado(ev) {
  if (!p) return;
  if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); fechar(); return; }
  if (ev.key !== "Tab") return;
  const f = [...p.no.querySelectorAll("button, input, select, a[href]")].filter((x) => !x.disabled);
  if (!f.length) return;
  const i = f.indexOf(document.activeElement);
  if (ev.shiftKey && i <= 0) { ev.preventDefault(); f.at(-1).focus(); }
  else if (!ev.shiftKey && (i < 0 || i === f.length - 1)) { ev.preventDefault(); f[0].focus(); }
}

function fechar() {
  if (temPendencia() && !p.fechando) { p.fechando = true; pintar(); p.no.querySelector('[data-p="continuar"]')?.focus(); return; }
  fecharSemPerguntar();
}

// ------------------------------------------------------------------ desenho
const ABAS = () => [["resumo", "Resumo"], ...(verCmv() ? [["composicao", "Composição"], ["rendimento", "Rendimento"], ["mao", "Mão de obra"], ["precos", "Preços"]] : []), ["preparo", "Foto e preparo"], ...(verCmv() ? [["historico", "Histórico"]] : [])];
const abaSuja = (k) => (k === "composicao" ? p.r.mudancas.size || p.r.novas.length : k === "rendimento" ? p.r.rendimento : k === "mao" ? p.r.mao : k === "precos" ? p.r.precoDigitado : k === "resumo" ? Object.keys(p.r.campos).length : k === "preparo" ? preparoSujo() : false);

function pintar() {
  if (!p) return;
  const caixa = p.no.querySelector(".c3-painel");
  const foco = caixa.contains(document.activeElement) ? document.activeElement?.dataset?.foco : null;
  const rolagem = caixa.querySelector(".c3-painel-corpo")?.scrollTop ?? 0;
  const item = p.id ? p.ctx.item(p.id) : null;
  const nome = p.insumo ? p.insumo.nome : item?.nome ?? p.editor?.produto.nome ?? p.arvore?.nome ?? "Produto";
  caixa.innerHTML = `<header class="c3-painel-cab">
      ${p.insumo && p.id ? '<button type="button" class="c3-link" data-p="sair-insumo">Voltar à ficha</button>' : p.pilha.length ? '<button type="button" class="c3-link" data-p="voltar">Voltar</button>' : ""}
      <h2 id="c3-painel-t">${E(nome)}</h2>
      <button type="button" class="c2-btn c2-btn-sec" data-p="fechar">Fechar</button>
    </header>
    ${p.insumo ? "" : `<nav class="c3-painel-abas" aria-label="Seções do produto">${ABAS().map(([k, r]) => `<button type="button" data-p="aba" data-v="${k}" data-foco="aba-${k}" aria-current="${p.aba === k ? "page" : "false"}">${r}${abaSuja(k) ? '<span class="c3-nao-salvo" aria-label="não salvo"></span>' : ""}</button>`).join("")}</nav>`}
    ${p.fechando ? `<div class="c3-painel-aviso" role="alert"><b>Há alterações não salvas.</b><span><button type="button" class="c2-btn" data-p="continuar">Continuar editando</button><button type="button" class="c2-btn c2-btn-sec" data-p="descartar-fechar">Descartar e fechar</button></span></div>` : ""}
    ${p.erro ? `<div class="c3-painel-aviso c3-painel-erro" role="alert">${E(p.erro)}</div>` : ""}
    <div class="c3-painel-corpo">${p.insumo ? htmlInsumo() : { resumo: htmlResumo, composicao: htmlComposicaoEd, rendimento: htmlRendimento, mao: htmlMao, precos: htmlPrecos, preparo: htmlPreparo, historico: htmlHistorico }[p.aba](item)}</div>
    ${p.insumo ? rodapeInsumo() : ({ composicao: rodapeReceita, rendimento: rodapeRendimento, mao: rodapeMao }[p.aba]?.() ?? "")}`;
  const corpo = caixa.querySelector(".c3-painel-corpo"); corpo.scrollTop = rolagem;
  if (foco) { const alvo = caixa.querySelector(`[data-foco="${CSS.escape(foco)}"]`); alvo?.focus({ preventScroll: true }); if (alvo?.type === "text") alvo.setSelectionRange(alvo.value.length, alvo.value.length); }
}

const par = (r, v) => `<div><dt>${r}</dt><dd>${v}</dd></div>`;

function homologacaoDe(item) { return p.editor?.produto.homologacao ?? item?.homologacao ?? null; }

function htmlResumo(item) {
  if (!item) return '<p class="c3-nd">Este item não faz parte do catálogo ativo.</p><button type="button" class="c2-btn" data-p="ficha">Abrir ficha completa</button>';
  const preco = item.principal?.preco ?? null;
  const pend = [];
  if (verCmv() && item.sem_composicao && !item.revenda) pend.push(["Sem composição", "composicao", "Montar a receita"]);
  if (verCmv() && item.custo == null && !item.sem_composicao) pend.push(["Custo incompleto", "composicao", "Ver o que falta"]);
  if (verCmv() && preco == null && item.preco_referencia == null && !item.buffet) pend.push(["Sem preço de venda", "precos", "Definir preço"]);
  if (p.ctx.meta && item.principal?.cmv_pct > p.ctx.meta) pend.push([`CMV ${perc(item.principal.cmv_pct)}, acima da meta de ${numero(p.ctx.meta, 1)}%`, "precos", "Simular preço"]);
  if (!item.imagem_url && op.podeEditarOp()) pend.push(["Sem foto", "preparo", "Adicionar foto"]);
  const revisar = homologacaoDe(item) === "pendente";
  const editar = pode("produtos.editar");
  const campo = (k, atual) => E(p.r.campos[k] ?? atual ?? "");
  const sugerida = categoriaComercial(item);
  return `${revisar ? `<div class="c3-pendencias"><div class="c3-revisao"><span>Ficha em revisão</span>${podeHomologar() ? '<button type="button" class="c2-btn" data-p="homologar">Homologar ficha</button>' : "<small>Um administrador precisa homologar.</small>"}</div></div>` : ""}
    ${pend.length ? `<ul class="c3-pendencias">${pend.map(([x, aba, a]) => `<li><span>${E(x)}</span><button type="button" class="c2-btn c2-btn-sec" data-p="aba" data-v="${aba}">${a}</button></li>`).join("")}</ul>` : ""}
    <dl class="c3-dados">
      ${verCmv() ? par("Custo (ingredientes e embalagem)", din(item.custo)) + par("Preço vigente", din(preco)) + (preco == null && item.preco_referencia != null ? par("Preço escrito na ficha", `${moeda(item.preco_referencia)} <small>referência</small>`) : "") + par("CMV com preço vigente", perc(item.principal?.cmv_pct)) + par("Margem bruta", din(item.principal?.margem_bruta)) : ""}
      ${par("Rendimento", `${numero(item.rendimento, 3)} ${E(item.unidade_rendimento ?? "un")}`)}
      ${par("Categoria", `${E(categoriaDoItem(item))} <small>${item.categoria_cadastrada ? "cadastrada" : "sugerida pelo nome"}</small>`)}
    </dl>
    ${editar ? `<fieldset class="c3-comercial"><legend>Informações comerciais</legend>
      <div class="c3-painel-campos">
        <label class="c3-largo">Nome<input type="text" data-p="campo" data-campo-prod="nome" data-foco="nome" value="${campo("nome", item.nome)}" /></label>
        ${p.editor ? `<label>Tamanho<select data-p="campo" data-campo-prod="tamanho" data-foco="tam">${[["", "Sem tamanho"], ["unico", "Único"], ["15cm", "15 cm"], ["30cm", "30 cm"], ["salada", "Salada"]].map(([v, r]) => `<option value="${v}" ${(p.r.campos.tamanho ?? p.editor.produto.tamanho ?? "") === v ? "selected" : ""}>${r}</option>`).join("")}</select></label>` : ""}
        <label>Disponibilidade<select data-p="disponibilidade" data-foco="disp">${[["ativo", "Ativo"], ["pausado", "Pausado"], ["inativo", "Inativo"]].map(([v, r]) => `<option value="${v}" ${(item.disponibilidade ?? "ativo") === v ? "selected" : ""}>${r}</option>`).join("")}</select></label>
        <label class="c3-largo">Categoria${item.categoria_cadastrada ? "" : ` <small>ainda não cadastrada; sugestão: ${E(sugerida)}</small>`}<input type="text" list="c3-categorias" data-p="campo" data-campo-prod="categoria" data-foco="cat" value="${campo("categoria", item.categoria_cadastrada)}" placeholder="Escolha ou escreva uma categoria" /></label>
        <datalist id="c3-categorias">${[...new Set([...(p.categorias ?? []).map((c) => c.nome), ...SUGESTOES()])].map((c) => `<option value="${E(c)}"></option>`).join("")}</datalist>
      </div>
      <div class="c3-acoes">${item.categoria_cadastrada ? "" : `<button type="button" class="c2-btn c2-btn-sec" data-p="usar-sugerida" data-v="${E(sugerida)}">Usar a sugestão</button>`}
        ${Object.keys(p.r.campos).length ? '<button type="button" class="c2-btn" data-p="salvar-campos">Salvar informações</button><button type="button" class="c2-btn c2-btn-sec" data-p="descartar">Descartar</button>' : ""}</div>
      <p class="c3-nota">Nome, categoria, disponibilidade e foto não pedem nova homologação.</p></fieldset>` : ""}
    <h3 class="c3-h3">Ações rápidas</h3>
    <div class="c3-atalhos">${acoesRapidas().filter(([k]) => k !== "categoria").map(([k, r]) => `<button type="button" class="c2-btn c2-btn-sec" data-p="atalho" data-v="${k}">${r}</button>`).join("")}<button type="button" class="c2-btn c2-btn-sec" data-p="ficha">Abrir ficha completa</button></div>`;
}

const UNIDADES_RENDIMENTO = ["un", "g", "kg", "ml", "l"];
function htmlRendimento() {
  if (!podeReceita()) return '<p class="c3-nd">Você não tem permissão para alterar o rendimento.</p>';
  const ed = p.editor;
  if (!ed) return '<p class="c3-nd">Carregando…</p>';
  const atual = ed.produto; const r = p.r.rendimento;
  const unidade = r?.unidade ?? atual.unidade_rendimento ?? "un";
  const x = p.previa?.produto;
  return `<p class="c3-nota">É quanto o lote da receita rende: porções (un) ou peso e volume. O custo por unidade é o custo do lote dividido por ele.</p>
    <dl class="c3-dados">${par("Rendimento atual", `${numero(atual.rendimento, 4)} ${E(atual.unidade_rendimento ?? "un")}`)}</dl>
    <div class="c3-painel-campos">
      <label>Novo rendimento<input type="text" inputmode="decimal" data-p="rend" data-foco="rend" value="${E(r?.texto ?? texto(atual.rendimento))}" /></label>
      <label>Unidade<select data-p="rend-unidade" data-foco="rend-un">${UNIDADES_RENDIMENTO.map((u) => `<option ${u === unidade ? "selected" : ""}>${u}</option>`).join("")}</select></label>
    </div>
    ${ed.usado_em.length ? `<p class="c3-painel-info">${ed.usado_em.length} ficha(s) usam esta preparação. Mudar o rendimento muda o custo delas; a unidade não pode ser trocada enquanto houver uso.</p>` : ""}
    ${r && x ? impacto(x) + exemplos(p.previa.outros, p.previa.total_outros) : r ? '<p class="c3-nd">Calculando o impacto…</p>' : ""}`;
}
function rodapeRendimento() {
  if (!p.r.rendimento || !p.editor) return "";
  const pronto = p.previa && !p.salvando;
  const oficial = p.editor.produto.homologacao === "homologada";
  return `<footer class="c3-painel-pe">${oficial ? '<p class="c3-painel-info">Esta ficha é oficial. Ao salvar, ela volta para revisão; a versão homologada continua guardada.</p>' : ""}${avisoCascata()}
    <div class="c3-acoes"><button type="button" class="c2-btn" data-p="salvar-rend" ${pronto ? "" : "disabled"}>Salvar rendimento</button>${podeHomologar() ? `<button type="button" class="c2-btn c2-btn-sec" data-p="salvar-rend-homologar" ${pronto ? "" : "disabled"}>Salvar e homologar</button>` : ""}<button type="button" class="c2-btn c2-btn-sec" data-p="descartar">Descartar</button></div></footer>`;
}

const linhasMao = () => p.r.mao ?? p.editor.mao_de_obra.linhas.map((l) => ({ funcao: l.funcao, minutos: texto(Number(l.minutos)), custo_minuto: l.custo_minuto == null ? "" : texto(Number(l.custo_minuto)) }));
function htmlMao() {
  if (!podeReceita()) return '<p class="c3-nd">Você não tem permissão para alterar a mão de obra.</p>';
  if (!p.editor) return '<p class="c3-nd">Carregando…</p>';
  const l = linhasMao();
  const m = p.previa?.mao_de_obra;
  const rot = { funcao: "Função", minutos: "Minutos", custo_minuto: "Custo por minuto" };
  return `<p class="c3-nota">Minutos por lote e custo por minuto de cada função. É um indicador à parte do CMV de ingredientes e embalagem e não pede nova homologação.</p>
    <table class="c3-ed c3-ed-mao"><thead><tr><th>Função</th><th>Minutos por lote</th><th>Custo por minuto (R$)</th><th><span class="sr-only">Ações</span></th></tr></thead><tbody>
    ${l.map((x, i) => `<tr>${["funcao", "minutos", "custo_minuto"].map((k) => `<td><input type="text" ${k === "funcao" ? "" : 'inputmode="decimal"'} data-p="mao" data-i="${i}" data-k="${k}" data-foco="m-${i}-${k}" value="${E(x[k])}" aria-label="${rot[k]} da linha ${i + 1}" /></td>`).join("")}<td><button type="button" class="c3-link" data-p="tirar-mao" data-i="${i}">Remover</button></td></tr>`).join("")}
    </tbody></table>
    ${l.length ? "" : '<p class="c3-nd">Sem mão de obra registrada.</p>'}
    <button type="button" class="c2-btn c2-btn-sec" data-p="mais-mao">Adicionar função</button>
    <dl class="c3-impacto">${p.r.mao && m ? linhaImpacto("Mão de obra própria por unidade", m.antes, m.depois, unit) : par("Mão de obra própria por unidade", unit(p.editor.mao_de_obra.unitario))}</dl>`;
}
function rodapeMao() {
  if (!p.r.mao) return "";
  return `<footer class="c3-painel-pe"><div class="c3-acoes"><button type="button" class="c2-btn" data-p="salvar-mao" ${p.previa && !p.salvando ? "" : "disabled"}>Salvar mão de obra</button><button type="button" class="c2-btn c2-btn-sec" data-p="descartar">Descartar</button></div></footer>`;
}

// Foto e modo de preparo: o MESMO editor da ficha completa, com as mesmas validações e controle de versão.
function htmlPreparo() {
  if (!p.operacional) return '<p class="c3-nd">Carregando…</p>';
  return `<p class="c3-nota">Foto, armazenamento e observações não pedem nova homologação. Mudar tempos, equipamentos, etapas ou padrão de montagem devolve a ficha (e as que a usam) para revisão.</p><div class="c3-preparo">${op.secaoApresentacao()}${op.secaoPreparo()}${op.podeEditarOp() ? op.barraSalvar() : ""}</div>`;
}

const opcaoDe = (chave) => p.editor.opcoes.find((o) => (o.insumo_id ?? o.subproduto_id) === chave);

function listaDeOpcoes() {
  return `<datalist id="c3-opcoes">${p.editor.opcoes.map((o) => `<option value="${E(o.nome)}">${o.subproduto_id ? "preparação" : "insumo"}</option>`).join("")}</datalist>`;
}

function htmlLinha(l) {
  const m = p.r.mudancas.get(l.ficha_id) ?? {};
  const nova = m.acao === "substituir" ? opcaoDe(m.insumo_id ?? m.subproduto_id) : null;
  const removida = m.acao === "remover";
  const qtd = (m.pesos?.bruto || null) ?? m.texto ?? numero(l.quantidade, 4).replace(/\./g, "");
  const unidade = m.unidade ?? l.unidade;
  const unidades = nova ? nova.unidades : l.unidades;
  // custo da linha: o da prévia quando há mudança; senão o atual
  const prev = p.previa?.linhas?.find((x) => x.ficha_id === l.ficha_id || (nova && (x.insumo_id ?? x.subproduto_id) === (nova.insumo_id ?? nova.subproduto_id)));
  const custo = removida ? null : prev ? prev.custo_aplicado : m.acao ? null : l.custo_aplicado;
  return `<tr class="${removida ? "c3-linha-fora" : m.acao ? "c3-linha-mudou" : ""}">
    <th scope="row">${nova ? `<s>${E(l.nome)}</s> ${E(nova.nome)}` : E(l.nome)}${l.tipo === "submontagem" ? '<small>preparação</small>' : ""}${l.custo_aplicado == null && !m.acao ? '<small class="c3-ruim">sem custo</small>' : ""}</th>
    <td><span class="c3-qtd"><input type="text" inputmode="decimal" value="${E(qtd)}" data-p="qtd" data-linha="${E(l.ficha_id)}" data-foco="q-${E(l.ficha_id)}" aria-label="Quantidade de ${E(l.nome)}" ${removida ? "disabled" : ""} />
      <select data-p="unidade" data-linha="${E(l.ficha_id)}" data-foco="u-${E(l.ficha_id)}" aria-label="Unidade de ${E(l.nome)}" ${removida ? "disabled" : ""}>${unidades.map((u) => `<option ${u === unidade ? "selected" : ""}>${E(u)}</option>`).join("")}</select></span></td>
    <td class="c3-num">${din(custo)}</td>
    <td><div class="c3-linha-acoes">${m.acao
      ? `<button type="button" class="c3-link" data-p="desfazer" data-linha="${E(l.ficha_id)}">Desfazer</button>`
      : `<button type="button" class="c3-link" data-p="trocar" data-linha="${E(l.ficha_id)}">Substituir</button><button type="button" class="c3-link" data-p="remover" data-linha="${E(l.ficha_id)}">Remover</button>
         ${l.tipo === "insumo" && ["g", "kg", "ml", "l"].includes(l.unidade_base) ? `<button type="button" class="c3-link" data-p="peso" data-linha="${E(l.ficha_id)}" aria-expanded="${p.peso === l.ficha_id}">Peso</button>` : ""}
         ${l.tipo === "submontagem" ? `<button type="button" class="c3-link" data-p="abrir-prep" data-id="${E(l.subproduto_id)}">Abrir preparação</button>` : podeInsumo() ? `<button type="button" class="c3-link" data-p="insumo" data-id="${E(l.insumo_id)}">Preço do insumo</button>` : ""}`}</div></td>
  </tr>${p.peso === l.ficha_id ? htmlPeso(l, m) : ""}${p.trocando === l.ficha_id ? `<tr class="c3-linha-busca"><td colspan="4"><label>Trocar ${E(l.nome)} por<input type="text" list="c3-opcoes" data-p="substituto" data-linha="${E(l.ficha_id)}" data-foco="sub" placeholder="Digite o nome do insumo ou preparação" /></label></td></tr>` : ""}`;
}

/** Peso bruto, líquido e cocção na unidade da linha. A quantidade cobrada é o peso bruto. */
function pesosAtuais(l, m) {
  const unidade = m.unidade ?? l.unidade;
  const fator = unidade === l.unidade_base ? 1 : unidade === "kg" || unidade === "l" ? 1 / 1000 : 1000; // só para preencher o campo
  const v = (x) => (x == null ? "" : texto(+(x * fator).toFixed(6)));
  return m.pesos ?? { bruto: v(l.peso_bruto), liquido: v(l.peso_liquido), coccao: l.indice_coccao == null ? "" : texto(l.indice_coccao) };
}
function htmlPeso(l, m) {
  const x = pesosAtuais(l, m);
  const c = (k, r) => `<label>${r}<input type="text" inputmode="decimal" data-p="peso-v" data-linha="${E(l.ficha_id)}" data-k="${k}" data-foco="p-${E(l.ficha_id)}-${k}" value="${E(x[k])}" /></label>`;
  return `<tr class="c3-linha-busca"><td colspan="4"><div class="c3-painel-campos">${c("bruto", `Peso bruto (${E(m.unidade ?? l.unidade)})`)}${c("liquido", `Peso líquido (${E(m.unidade ?? l.unidade)})`)}${c("coccao", "Índice de cocção")}</div><p class="c3-nota">Com peso bruto informado, ele passa a ser a quantidade cobrada.</p></td></tr>`;
}

function htmlComposicaoEd() {
  if (!podeReceita()) {
    if (!p.arvore) return '<p class="c3-nd">Carregando a composição…</p>';
    return `<table class="c3-ed"><thead><tr><th>Item</th><th>Quantidade</th><th class="c3-num">Custo</th></tr></thead><tbody>${p.arvore.itens.map((x) => `<tr><th scope="row">${E(x.nome)}</th><td>${numero(x.quantidade, 4)} ${E(x.unidade)}</td><td class="c3-num">${din(x.custo)}</td></tr>`).join("")}</tbody></table>`;
  }
  const ed = p.editor;
  if (!ed) return '<p class="c3-nd">Carregando a composição…</p>';
  if (ed.produto.revenda) return '<p class="c3-nd">Produto de revenda: o custo é o de compra, não há receita.</p>';
  if (p.soInsumos) return `<p class="c3-nota">Escolha o insumo para atualizar o preço de compra. O impacto aparece antes de salvar.</p>
    <ul class="c3-pendencias">${ed.linhas.filter((l) => l.tipo === "insumo").map((l) => `<li><span>${E(l.nome)}</span><button type="button" class="c2-btn c2-btn-sec" data-p="insumo" data-id="${E(l.insumo_id)}">Atualizar preço</button></li>`).join("") || "<li>Esta ficha não usa insumos diretos.</li>"}</ul>
    <button type="button" class="c3-link" data-p="composicao-toda">Ver a composição completa</button>`;
  return `<p class="c3-nota">Alterar a quantidade aqui muda só esta ficha. O preço de um insumo vale para todas as fichas que o usam.</p>
    ${ed.usado_em.length ? `<p class="c3-painel-info">Esta ficha é usada por ${ed.usado_em.length} outra(s): mudar a receita muda o custo delas.</p>` : ""}
    <table class="c3-ed"><thead><tr><th>Item</th><th>Quantidade</th><th class="c3-num">Custo</th><th><span class="sr-only">Ações</span></th></tr></thead>
    <tbody>${ed.linhas.map(htmlLinha).join("")}
      ${p.r.novas.map((n, i) => { const o = opcaoDe(n.insumo_id ?? n.subproduto_id); const prev = p.previa?.linhas?.find((x) => (x.insumo_id ?? x.subproduto_id) === (n.insumo_id ?? n.subproduto_id)); return `<tr class="c3-linha-mudou"><th scope="row">${E(o.nome)}<small>novo</small></th>
        <td><span class="c3-qtd"><input type="text" inputmode="decimal" value="${E(n.texto ?? "")}" data-p="qtd-nova" data-i="${i}" data-foco="n-${i}" aria-label="Quantidade de ${E(o.nome)}" /><select data-p="unidade-nova" data-i="${i}" data-foco="nu-${i}" aria-label="Unidade de ${E(o.nome)}">${o.unidades.map((u) => `<option ${u === n.unidade ? "selected" : ""}>${E(u)}</option>`).join("")}</select></span></td>
        <td class="c3-num">${din(prev?.custo_aplicado)}</td><td><div class="c3-linha-acoes"><button type="button" class="c3-link" data-p="tirar-nova" data-i="${i}">Desfazer</button></div></td></tr>`; }).join("")}
    </tbody></table>
    ${!ed.linhas.length && !p.r.novas.length ? '<p class="c3-nd">Sem itens. Adicione o primeiro abaixo.</p>' : ""}
    <label class="c3-adicionar">Adicionar insumo, embalagem ou preparação<input type="text" list="c3-opcoes" data-p="adicionar" data-foco="add" placeholder="Digite o nome" /></label>
    ${listaDeOpcoes()}`;
}

/** Mudanças no formato do servidor; null enquanto houver quantidade incompleta. */
function mudancas() {
  const lista = [];
  for (const [linha, m] of p.r.mudancas) {
    if (m.acao === "remover") { lista.push({ acao: "remover", linha }); continue; }
    const atual = p.editor.linhas.find((l) => l.ficha_id === linha);
    let quantidade = m.texto == null ? atual.quantidade : ler(m.texto);
    const pesos = m.pesos ? Object.fromEntries(Object.entries(m.pesos).map(([k, v]) => [k, String(v).trim() === "" ? null : ler(v)])) : null;
    if (pesos?.bruto > 0) quantidade = pesos.bruto;
    if (!(quantidade > 0)) return null;
    lista.push({ acao: m.acao, linha, quantidade, unidade: m.unidade ?? atual.unidade, ...(pesos ? { pesos } : {}), ...(m.insumo_id ? { insumo_id: m.insumo_id } : {}), ...(m.subproduto_id ? { subproduto_id: m.subproduto_id } : {}) });
  }
  for (const n of p.r.novas) {
    const quantidade = ler(n.texto ?? "");
    if (!(quantidade > 0)) return null;
    lista.push({ acao: "adicionar", quantidade, unidade: n.unidade, ...(n.insumo_id ? { insumo_id: n.insumo_id } : { subproduto_id: n.subproduto_id }) });
  }
  return lista;
}

const linhaImpacto = (r, a, d, f) => `<div><dt>${r}</dt><dd><span>${f(a)}</span><span aria-hidden="true">→</span><b>${f(d)}</b></dd></div>`;
const impacto = (x) => `<dl class="c3-impacto">${linhaImpacto("Custo", x.antes.custo, x.depois.custo, din)}${x.antes.preco == null && x.depois.preco == null ? "" : linhaImpacto("CMV", x.antes.cmv_pct, x.depois.cmv_pct, perc) + linhaImpacto("Margem bruta", x.antes.margem, x.depois.margem, din)}</dl>${x.antes.preco == null && x.depois.preco == null ? '<p class="c3-nota">Sem preço vigente: CMV e margem não são calculados.</p>' : ""}`;
const exemplos = (lista, total) => (total ? `<p class="c3-nota">${total} outra(s) ficha(s) mudam. Maiores efeitos:</p><ul class="c3-usos">${lista.slice(0, 5).map((x) => `<li><span>${E(x.nome)}</span><small>custo ${din(x.antes.custo)} → ${din(x.depois.custo)}${x.antes.cmv_pct != null ? `, CMV ${perc(x.antes.cmv_pct)} → ${perc(x.depois.cmv_pct)}` : ""}</small></li>`).join("")}</ul>` : "");

/** Regra do banco: mudar uma preparação devolve para revisão toda ficha homologada que a usa, direta ou indiretamente. */
function avisoCascata() {
  const n = (p.editor?.usado_em ?? []).filter((x) => x.homologada).length;
  return n ? `<p class="c3-painel-info c3-cascata">${n} ficha(s) homologada(s) que usam este item voltarão para revisão. "Salvar e homologar" homologa só este; as demais precisam ser homologadas de novo.</p>` : "";
}

function rodapeReceita() {
  if (!podeReceita() || !p.editor || !(p.r.mudancas.size || p.r.novas.length)) return "";
  const pronto = mudancas() != null && p.previa && !p.salvando;
  const oficial = p.editor.produto.homologacao === "homologada";
  return `<footer class="c3-painel-pe">
    ${p.previa ? impacto(p.previa.produto) + (p.revisando ? exemplos(p.previa.outros, p.previa.total_outros) : "") : `<p class="c3-nd">${mudancas() == null ? "Informe a quantidade para ver o impacto." : "Calculando o impacto…"}</p>`}
    ${p.revisando && oficial ? '<p class="c3-painel-info">Esta ficha é oficial. Ao salvar, ela volta para revisão; a versão homologada continua guardada sem alteração.</p>' : ""}${avisoCascata()}
    <div class="c3-acoes">${p.revisando
      ? `<button type="button" class="c2-btn" data-p="salvar" ${pronto ? "" : "disabled"}>Salvar nesta ficha</button>${podeHomologar() ? `<button type="button" class="c2-btn c2-btn-sec" data-p="salvar-homologar" ${pronto ? "" : "disabled"}>Salvar e homologar</button>` : ""}<button type="button" class="c2-btn c2-btn-sec" data-p="voltar-edicao">Continuar editando</button>`
      : `<button type="button" class="c2-btn" data-p="revisar" ${pronto ? "" : "disabled"}>Revisar e salvar</button><button type="button" class="c2-btn c2-btn-sec" data-p="descartar">Descartar</button>`}</div>
  </footer>`;
}

function htmlPrecos(item) {
  if (!item) return '<p class="c3-nd">Item fora do catálogo ativo.</p>';
  if (item.tipo === "submontagem" || item.vendavel === false) return '<p class="c3-nd">Preparação não é vendida: não tem preço.</p>';
  const x = p.previa?.produto;
  return `<dl class="c3-dados">${par("Custo atual", din(item.custo))}${(item.canais ?? []).filter((c) => c.preco != null).map((c) => par(`Preço ${E(c.canal)}`, `${moeda(c.preco)} <small>CMV ${perc(c.cmv_pct)}</small>`)).join("")}${item.preco_referencia != null ? par("Preço escrito na ficha", `${moeda(item.preco_referencia)} <small>referência, não é o vigente</small>`) : ""}</dl>
    ${item.buffet && !item.principal ? '<p class="c3-painel-info">Vendido por quilo no buffet: o preço é a tarifa do buffet, que não é alterada aqui.</p>' : ""}
    <div class="c3-painel-campos">
      <label>Canal<select data-p="canal" data-foco="canal">${[["balcao", "Balcão"], ["ifood", "iFood"], ["app", "Delivery próprio"], ["uber", "Uber"], ["outro", "Outro"]].map(([v, r]) => `<option value="${v}" ${p.canal === v ? "selected" : ""}>${r}</option>`).join("")}</select></label>
      <label>Novo preço (R$)<input type="text" inputmode="decimal" data-p="preco" data-foco="preco" value="${E(p.r.precoDigitado)}" placeholder="0,00" /></label>
    </div>
    ${p.r.precoDigitado && x ? `${impacto(x)}${p.previa.preco_para_meta ? `<p class="c3-nota">Para CMV de ${numero(p.previa.meta, 1)}% o preço seria ${moeda(p.previa.preco_para_meta)}.</p>` : ""}<p class="c3-nota">Simulação: nada foi gravado.</p>
      ${pode("produtos.editar") ? '<div class="c3-acoes"><button type="button" class="c2-btn" data-p="salvar-preco">Salvar como preço vigente</button><button type="button" class="c2-btn c2-btn-sec" data-p="descartar">Descartar</button></div>' : ""}` : '<p class="c3-nota">Digite um preço para simular. Nada é gravado até salvar.</p>'}`;
}

function htmlHistorico() {
  if (!p.historico) return '<p class="c3-nd">Carregando o histórico…</p>';
  if (!p.historico.length) return '<p class="c3-nd">Nenhuma alteração registrada para este produto.</p>';
  return `<ol class="c3-historico">${p.historico.map((h) => `<li><b>${E(h.usuario_nome ?? h.usuario_email ?? "Sistema")}</b><time>${E(fmtDataHora(h.created_at))}</time><ul>${h.mudancas.map((m) => `<li>${E(m.rotulo ?? m.campo)}: <span>${E(m.valor_anterior ?? "—")}</span> → <b>${E(m.valor_novo ?? "—")}</b></li>`).join("")}</ul></li>`).join("")}</ol>
    <p class="c3-nota">Para recuperar uma versão homologada, abra a ficha completa.</p><button type="button" class="c2-btn c2-btn-sec" data-p="ficha">Abrir ficha completa</button>`;
}

// ------------------------------------------------------------------ insumo (alteração global)
function htmlInsumo() {
  const i = p.insumo; const r = i.previa;
  return `<p class="c3-painel-info">Alteração global: o novo preço vale para todas as fichas desta empresa que usam o insumo.</p>
    <div class="c3-painel-campos">
      <label>Preço de compra (R$)<input type="text" inputmode="decimal" data-p="ins-preco" data-foco="ins-preco" value="${E(i.preco)}" /></label>
      <label>Quantidade na embalagem (${E(i.unidade ?? "un")})<input type="text" inputmode="decimal" data-p="ins-qtd" data-foco="ins-qtd" value="${E(i.qtd)}" /></label>
    </div>
    ${r ? `<dl class="c3-impacto">${linhaImpacto("Preço de compra", r.antes.preco_caixa, r.depois.preco_caixa, din)}${linhaImpacto("Embalagem", r.antes.rendimento, r.depois.rendimento, (v) => (v == null ? "—" : `${numero(v, 2)} ${r.insumo.unidade}`))}${linhaImpacto(`Custo por ${E(r.insumo.unidade)}`, r.antes.custo_unitario, r.depois.custo_unitario, unit)}</dl>
      <p class="c3-nota">${r.variacao_pct == null ? "" : `Variação de ${r.variacao_pct > 0 ? "+" : ""}${numero(r.variacao_pct, 1)}%. `}${r.fichas_diretas} ficha(s) usam direto e ${r.fichas_indiretas} por meio de preparações.</p>${exemplos(r.afetados, r.total_afetados)}` : '<p class="c3-nd">Calculando o impacto…</p>'}`;
}
function rodapeInsumo() {
  if (!p.insumo?.sujo) return "";
  return `<footer class="c3-painel-pe"><div class="c3-acoes"><button type="button" class="c2-btn" data-p="salvar-insumo" ${p.insumo.previa && !p.salvando ? "" : "disabled"}>Salvar preço para todas as fichas</button><button type="button" class="c2-btn c2-btn-sec" data-p="descartar">Descartar</button></div></footer>`;
}

const texto = (v) => (v == null ? "" : String(v).replace(".", ","));
async function abrirInsumo(id) {
  const no = p.no;
  const r = await api.cmv2PreviaInsumo(id, {});
  if (!vivo(no)) return;
  p.insumo = { id, nome: r.insumo.nome, unidade: r.insumo.unidade, preco: texto(r.antes.preco_caixa), qtd: texto(r.antes.rendimento), base: r.antes, previa: r, sujo: false };
  pintar();
}

// ------------------------------------------------------------------ prévias (nada é gravado)
function linhasParaSalvar() {
  const l = linhasMao().map((x) => ({ funcao: x.funcao.trim(), minutos: ler(x.minutos), custo_minuto: String(x.custo_minuto).trim() === "" ? null : ler(x.custo_minuto) }));
  return l.every((x) => x.funcao && x.minutos >= 0 && (x.custo_minuto == null || x.custo_minuto >= 0)) ? l : null;
}
function corpoDaPrevia() {
  if (p.aba === "precos") { const preco = ler(p.r.precoDigitado); return preco > 0 ? { mudancas: [], preco } : null; }
  if (p.aba === "rendimento") { const r = p.r.rendimento; if (!r) return null; const valor = ler(r.texto); return valor > 0 ? { mudancas: [], rendimento: { valor, unidade: r.unidade } } : null; }
  if (p.aba === "mao") { const l = linhasParaSalvar(); return l ? { mudancas: [], mao_de_obra: l } : null; }
  const m = mudancas();
  return m ? { mudancas: m } : null;
}

function agendar() {
  clearTimeout(p.timer);
  p.previa = null; if (p.insumo) p.insumo.previa = null;
  const no = p.no; const vez = (p.vez = (p.vez ?? 0) + 1);
  p.timer = setTimeout(async () => {
    try {
      if (p.insumo) {
        const preco = ler(p.insumo.preco); const qtd = ler(p.insumo.qtd);
        if (!(preco >= 0) || !(qtd > 0)) return;
        const r = await api.cmv2PreviaInsumo(p.insumo.id, { preco_caixa: preco, rendimento: qtd });
        if (!vivo(no) || vez !== p.vez || !p.insumo) return;
        p.insumo.previa = r;
      } else {
        const corpo = corpoDaPrevia();
        if (!corpo) return;
        const r = await api.cmv2Previa(p.id, { ...corpo, meta: p.ctx.meta ?? null });
        if (!vivo(no) || vez !== p.vez) return;
        p.previa = r;
      }
      p.erro = null; pintar();
    } catch (e) { if (vivo(no) && vez === p.vez) falha(e); }
  }, 350);
}

function descartar() {
  Object.assign(p, { previa: null, revisando: false, trocando: null, peso: null, erro: null, fechando: false });
  if (p.insumo) { Object.assign(p.insumo, { preco: texto(p.insumo.base.preco_caixa), qtd: texto(p.insumo.base.rendimento), sujo: false }); agendar(); return; }
  if (p.aba === "composicao") { p.r.mudancas.clear(); p.r.novas = []; }
  else if (p.aba === "rendimento") p.r.rendimento = null;
  else if (p.aba === "mao") p.r.mao = null;
  else if (p.aba === "precos") p.r.precoDigitado = "";
  else if (p.aba === "resumo") p.r.campos = {};
}

// ------------------------------------------------------------------ eventos
// no modo de preparo não se redesenha a cada tecla (o campo perderia o cursor): só a marca de "não salvo" na aba
function marcarAbas() {
  const b = p.no.querySelector('[data-foco="aba-preparo"]');
  if (b && preparoSujo() && !b.querySelector(".c3-nao-salvo")) b.insertAdjacentHTML("beforeend", '<span class="c3-nao-salvo" aria-label="não salvo"></span>');
}

function digitou(ev) {
  const t = ev.target; const acao = t.dataset.p;
  if (p.aba === "preparo" && !p.insumo) { if (t.type !== "file" && op.aoMudar(t)) marcarAbas(); return; }
  if (acao === "qtd") { const m = p.r.mudancas.get(t.dataset.linha) ?? { acao: "alterar" }; m.texto = t.value; if (m.pesos) m.pesos.bruto = ""; p.r.mudancas.set(t.dataset.linha, m); p.revisando = false; }
  else if (acao === "qtd-nova") { p.r.novas[t.dataset.i].texto = t.value; p.revisando = false; }
  else if (acao === "peso-v") {
    const l = p.editor.linhas.find((x) => x.ficha_id === t.dataset.linha);
    const m = p.r.mudancas.get(t.dataset.linha) ?? { acao: "alterar" };
    m.pesos = { ...pesosAtuais(l, m), [t.dataset.k]: t.value }; p.r.mudancas.set(t.dataset.linha, m); p.revisando = false;
  }
  else if (acao === "rend") p.r.rendimento = { unidade: p.r.rendimento?.unidade ?? p.editor.produto.unidade_rendimento ?? "un", texto: t.value };
  else if (acao === "mao") { p.r.mao = linhasMao(); p.r.mao[t.dataset.i][t.dataset.k] = t.value; }
  else if (acao === "preco") p.r.precoDigitado = t.value;
  else if (acao === "ins-preco" || acao === "ins-qtd") { p.insumo[acao === "ins-preco" ? "preco" : "qtd"] = t.value; p.insumo.sujo = true; }
  else if (acao === "campo") { p.r.campos[t.dataset.campoProd] = t.value; pintar(); return; }
  else return;
  agendar(); pintar();
}

async function mudou(ev) {
  const t = ev.target; const acao = t.dataset.p;
  if (t.type === "file") {
    const no = p.no;
    if (await op.enviarFoto(t)) { await p.ctx.aoSalvar(); if (vivo(no)) pintar(); }
    return;
  }
  if (p.aba === "preparo" && !p.insumo) { if (op.aoMudar(t)) marcarAbas(); return; }
  if (acao === "unidade") { const m = p.r.mudancas.get(t.dataset.linha) ?? { acao: "alterar" }; m.unidade = t.value; p.r.mudancas.set(t.dataset.linha, m); agendar(); pintar(); }
  else if (acao === "unidade-nova") { p.r.novas[t.dataset.i].unidade = t.value; agendar(); pintar(); }
  else if (acao === "rend-unidade") { p.r.rendimento = { texto: p.r.rendimento?.texto ?? texto(p.editor.produto.rendimento), unidade: t.value }; agendar(); pintar(); }
  else if (acao === "canal") { p.canal = t.value; pintar(); }
  else if (acao === "adicionar" || acao === "substituto") {
    const o = p.editor.opcoes.find((x) => x.nome === t.value);
    if (!o) return;
    const chave = o.insumo_id ? { insumo_id: o.insumo_id } : { subproduto_id: o.subproduto_id };
    const repetido = p.editor.linhas.some((l) => (l.insumo_id ?? l.subproduto_id) === (o.insumo_id ?? o.subproduto_id) && p.r.mudancas.get(l.ficha_id)?.acao !== "remover")
      || p.r.novas.some((n) => (n.insumo_id ?? n.subproduto_id) === (o.insumo_id ?? o.subproduto_id));
    if (repetido) { p.erro = `"${o.nome}" já está na ficha. Altere a quantidade em vez de duplicar.`; t.value = ""; pintar(); return; }
    p.erro = null; p.revisando = false;
    if (acao === "adicionar") { p.r.novas.push({ ...chave, unidade: o.unidades[0], texto: "" }); agendar(); pintar(); p.no.querySelector(`[data-foco="n-${p.r.novas.length - 1}"]`)?.focus(); }
    else {
      const l = p.editor.linhas.find((x) => x.ficha_id === t.dataset.linha);
      // unidade incompatível (ex.: "un" por "g"): a quantidade antiga não vale e precisa ser informada de novo
      const mesma = o.unidades.includes(l.unidade);
      p.r.mudancas.set(l.ficha_id, { acao: "substituir", ...chave, unidade: mesma ? l.unidade : o.unidades[0], ...(mesma ? {} : { texto: "" }) });
      p.trocando = null; agendar(); pintar();
      if (!mesma) p.no.querySelector(`[data-foco="q-${CSS.escape(l.ficha_id)}"]`)?.focus();
    }
  } else if (acao === "disponibilidade") {
    const no = p.no;
    await api.cmv2Disponibilidade([p.id], t.value);
    toast("Disponibilidade atualizada.");
    await p.ctx.aoSalvar();
    if (vivo(no)) pintar();
  }
}

/** Atualiza a lista de trás e recarrega o produto, mantendo os rascunhos que não foram salvos. */
async function recarregar() {
  const no = p.no;
  await p.ctx.aoSalvar();
  if (!vivo(no)) return;
  Object.assign(p, { salvando: false, erro: null, editor: null, arvore: null, historico: null, previa: null, revisando: false, peso: null, trocando: null });
  pintar();
  if (p.id) { await carregar(); await entrarNaAba(); }
}

/** Homologação pelas validações oficiais. Recusa não desfaz o que foi salvo. */
async function homologar(salvou) {
  const no = p.no;
  try { await api.definirHomologacaoFicha(p.id, "homologar"); toast("Ficha homologada."); await recarregar(); }
  catch (e) {
    if (!vivo(no)) return;
    await recarregar();
    p.erro = `${salvou ? "A alteração foi salva e a ficha ficou em revisão. " : ""}Não foi homologada: ${e.message}`; pintar();
  }
}

async function salvarReceita(comHomologacao) {
  const lista = mudancas();
  if (!lista || p.salvando) return;
  p.salvando = true; pintar();
  const r = await api.cmv2SalvarComposicao(p.id, { marca: p.editor.marca, mudancas: lista });
  toast("Composição salva.");
  for (const a of r?.avisos ?? []) toast(a);
  p.r.mudancas.clear(); p.r.novas = [];
  if (comHomologacao) await homologar(true); else await recarregar();
}

async function salvarInsumo() {
  const i = p.insumo; if (p.salvando || !i.previa) return;
  p.salvando = true; pintar();
  const dados = { preco_caixa: ler(i.preco), rendimento: ler(i.qtd) };
  // outra pessoa pode ter mudado o preço enquanto o painel estava aberto
  const agora = await api.cmv2PreviaInsumo(i.id, {});
  if (agora.antes.preco_caixa !== i.base.preco_caixa || agora.antes.rendimento !== i.base.rendimento) {
    p.salvando = false; i.base = agora.antes; i.previa = null; p.erro = "O preço deste insumo mudou enquanto você editava. Confira o novo valor anterior antes de salvar."; agendar(); pintar(); return;
  }
  await api.atualizarInsumo(i.id, dados);
  toast("Preço do insumo atualizado.");
  i.base = { ...i.base, ...dados }; i.sujo = false; p.salvando = false;
  const id = i.id;
  if (p.id) { p.insumo = null; await recarregar(); return; }
  const no = p.no;
  await p.ctx.aoSalvar();
  if (vivo(no)) await abrirInsumo(id);
}

async function salvarRendimento(comHomologacao) {
  const r = p.r.rendimento; const valor = ler(r?.texto ?? "");
  if (!(valor > 0) || p.salvando) return;
  p.salvando = true; pintar();
  await api.cmv2SalvarRendimento(p.id, { marca: p.editor.marca, rendimento: valor, unidade_rendimento: r.unidade });
  toast("Rendimento salvo.");
  p.r.rendimento = null;
  if (comHomologacao) await homologar(true); else await recarregar();
}

async function salvarMao() {
  const linhas = linhasParaSalvar();
  if (!linhas || p.salvando) return;
  p.salvando = true; pintar();
  await api.cmv2SalvarMaoDeObra(p.id, { marca: p.editor.mao_de_obra.marca, linhas });
  toast("Mão de obra salva.");
  p.r.mao = null;
  await recarregar();
}

async function salvarCampos() {
  const c = p.r.campos; const id = p.id;
  if (p.salvando) return;
  p.salvando = true;
  const dados = {};
  if (c.nome !== undefined) dados.nome = c.nome.trim();
  if (c.tamanho !== undefined) dados.tamanho = c.tamanho.trim() || null;
  if (Object.keys(dados).length) await api.atualizarProduto(id, dados);
  if (c.categoria !== undefined) await api.cmv2SalvarCategoria(id, c.categoria);
  toast("Informações salvas.");
  p.r.campos = {}; p.categorias = null;
  await recarregar();
}

const GUARDADO = ["id", "aba", "r", "canal"];
async function clique(ev) {
  if (ev.target === p.no) { fechar(); return; }
  // ações do editor de preparo (o mesmo da ficha completa)
  const o = ev.target.closest("[data-op]");
  if (o) {
    if (o.dataset.op === "salvar") { o.disabled = true; if (await op.salvar()) await recarregar(); else o.disabled = false; }
    else if (op.acao(o.dataset.op, Number(o.dataset.i))) pintar();
    return;
  }
  const b = ev.target.closest("[data-p]");
  if (!b || b.tagName === "INPUT" || b.tagName === "SELECT") return;
  const a = b.dataset.p; const linha = b.dataset.linha;
  if (a === "fechar") fechar();
  else if (a === "continuar") { p.fechando = false; pintar(); }
  else if (a === "descartar-fechar") fecharSemPerguntar();
  else if (a === "descartar") { descartar(); pintar(); }
  else if (a === "aba" || a === "atalho") {
    const v = b.dataset.v;
    p.erro = null; p.previa = null; p.soInsumos = v === "custo"; p.aba = v === "custo" ? "composicao" : v; p.revisando = false;
    pintar(); await entrarNaAba();
  }
  else if (a === "composicao-toda") { p.soInsumos = false; pintar(); }
  else if (a === "ficha") { if (temPendencia()) { p.fechando = true; pintar(); return; } const id = p.id; const ctx = p.ctx; fecharSemPerguntar(); ctx.abrirFicha(id); }
  else if (a === "remover") { p.r.mudancas.set(linha, { acao: "remover" }); p.revisando = false; agendar(); pintar(); }
  else if (a === "desfazer") { p.r.mudancas.delete(linha); p.revisando = false; p.previa = null; if (p.r.mudancas.size || p.r.novas.length) agendar(); pintar(); }
  else if (a === "tirar-nova") { p.r.novas.splice(Number(b.dataset.i), 1); p.previa = null; if (p.r.mudancas.size || p.r.novas.length) agendar(); pintar(); }
  else if (a === "trocar") { p.trocando = linha; pintar(); p.no.querySelector('[data-foco="sub"]')?.focus(); }
  else if (a === "peso") { p.peso = p.peso === linha ? null : linha; pintar(); p.no.querySelector(`[data-foco="p-${CSS.escape(linha)}-bruto"]`)?.focus(); }
  else if (a === "abrir-prep") {
    if (preparoSujo()) { p.erro = "Salve o modo de preparo antes de abrir outra ficha."; pintar(); return; }
    p.pilha.push(Object.fromEntries(GUARDADO.map((k) => [k, p[k]])));
    iniciar(b.dataset.id, "composicao");
  }
  else if (a === "voltar") {
    if (sujo(p.r) || preparoSujo()) { p.erro = "Salve ou descarte as alterações desta preparação antes de voltar."; pintar(); return; }
    // volta ao produto com o que ainda não foi salvo; a ficha é relida porque a preparação pode ter mudado
    Object.assign(p, NAVEGACAO(), p.pilha.pop());
    pintar(); await carregar(); await entrarNaAba();
  }
  else if (a === "insumo") await abrirInsumo(b.dataset.id);
  else if (a === "sair-insumo") { if (p.insumo?.sujo) { p.erro = "Salve ou descarte o preço antes de voltar."; pintar(); return; } p.insumo = null; p.erro = null; pintar(); }
  else if (a === "mais-mao") { p.r.mao = [...linhasMao(), { funcao: "", minutos: "", custo_minuto: "" }]; p.previa = null; pintar(); p.no.querySelector(`[data-foco="m-${p.r.mao.length - 1}-funcao"]`)?.focus(); }
  else if (a === "tirar-mao") { p.r.mao = linhasMao().filter((_, i) => i !== Number(b.dataset.i)); agendar(); pintar(); }
  else if (a === "usar-sugerida") { p.r.campos.categoria = b.dataset.v; pintar(); }
  else if (a === "revisar") { p.revisando = true; pintar(); p.no.querySelector('[data-p="salvar"]')?.focus(); }
  else if (a === "voltar-edicao") { p.revisando = false; pintar(); }
  else if (a === "salvar") await salvarReceita(false);
  else if (a === "salvar-homologar") await salvarReceita(true);
  else if (a === "salvar-rend") await salvarRendimento(false);
  else if (a === "salvar-rend-homologar") await salvarRendimento(true);
  else if (a === "salvar-mao") await salvarMao();
  else if (a === "salvar-campos") await salvarCampos();
  else if (a === "homologar") await homologar(false);
  else if (a === "salvar-insumo") await salvarInsumo();
  else if (a === "salvar-preco") {
    const preco = ler(p.r.precoDigitado);
    if (!(preco > 0) || p.salvando) return;
    p.salvando = true;
    await api.cmv2DefinirPreco(p.id, { canal: p.canal, preco, origem: "edição no painel do produto" });
    toast("Preço salvo."); p.r.precoDigitado = "";
    await recarregar();
  }
}

window.addEventListener?.("beforeunload", (ev) => { if (temPendencia()) { ev.preventDefault(); ev.returnValue = ""; } });
