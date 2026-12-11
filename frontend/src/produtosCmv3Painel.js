// Painel lateral do produto: ver, corrigir, conferir o impacto e salvar sem sair da lista.
// Nenhuma conta financeira é feita aqui: custo, CMV e margem vêm das prévias do servidor (que não gravam nada).
import { escapeHtml as E, toast, fmtDataHora } from "./utils.js";
import { pode } from "./sessao.js";
import { geracaoContexto, contextoMudou } from "./contextoEscopo.js";
import * as api from "./api.js";
import { CATEGORIA } from "./produtosCmv2Catalogo.js";
import { moeda, pct, numero } from "./produtosCmv2Modelo.js";

let p = null; // estado do painel aberto

const verCmv = () => pode("cmv.ver");
const podeReceita = () => verCmv() && pode("produtos.editar");
const podeInsumo = () => verCmv() && pode("insumos.editar");
const podeHomologar = () => pode("configuracoes.gerenciar");
const din = (v) => (v == null ? "—" : moeda(v));
const unit = (v) => (v == null ? "sem custo" : moeda(v));
const perc = (v) => (v == null ? "—" : pct(v, 1));
const ler = (txt) => Number(String(txt).trim().replace(/\./g, (m, i, s) => (s.includes(",") ? "" : ".")).replace(",", "."));

export const temPendencia = () => !!p && (p.mudancas.size > 0 || p.novas.length > 0 || !!p.precoDigitado || !!p.insumo?.sujo);
export function fecharSemPerguntar() {
  if (!p) return;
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
  p = { ctx, no, origem, pilha: [], insumo: null, geracao: geracaoContexto() };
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

function iniciar(id, aba) {
  Object.assign(p, { id, aba, editor: null, arvore: null, previa: null, mudancas: new Map(), novas: [], precoDigitado: "", canal: "balcao", revisando: false, historico: null, fechando: false, erro: null });
  pintar();
  p.no.querySelector(".c3-painel").focus({ preventScroll: true });
  if (id) carregar().catch(falha);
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
const ABAS = () => [["resumo", "Resumo"], ...(verCmv() ? [["composicao", "Composição"], ["precos", "Preços"], ["historico", "Histórico"]] : [])];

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
    ${p.insumo ? "" : `<nav class="c3-painel-abas" aria-label="Seções do produto">${ABAS().map(([k, r]) => `<button type="button" data-p="aba" data-v="${k}" data-foco="aba-${k}" aria-current="${p.aba === k ? "page" : "false"}">${r}</button>`).join("")}</nav>`}
    ${p.fechando ? `<div class="c3-painel-aviso" role="alert"><b>Há alterações não salvas.</b><span><button type="button" class="c2-btn" data-p="continuar">Continuar editando</button><button type="button" class="c2-btn c2-btn-sec" data-p="descartar-fechar">Descartar e fechar</button></span></div>` : ""}
    ${p.erro ? `<div class="c3-painel-aviso c3-painel-erro" role="alert">${E(p.erro)}</div>` : ""}
    <div class="c3-painel-corpo">${p.insumo ? htmlInsumo() : { resumo: htmlResumo, composicao: htmlComposicaoEd, precos: htmlPrecos, historico: htmlHistorico }[p.aba](item)}</div>
    ${p.insumo ? rodapeInsumo() : p.aba === "composicao" ? rodapeReceita() : ""}`;
  const corpo = caixa.querySelector(".c3-painel-corpo"); corpo.scrollTop = rolagem;
  if (foco) { const alvo = caixa.querySelector(`[data-foco="${CSS.escape(foco)}"]`); alvo?.focus({ preventScroll: true }); if (alvo?.type === "text") alvo.setSelectionRange(alvo.value.length, alvo.value.length); }
}

const par = (r, v) => `<div><dt>${r}</dt><dd>${v}</dd></div>`;

function htmlResumo(item) {
  if (!item) return '<p class="c3-nd">Este item não faz parte do catálogo ativo. Abra a ficha completa para ver os detalhes.</p><button type="button" class="c2-btn" data-p="ficha">Abrir ficha completa</button>';
  const preco = item.principal?.preco ?? null;
  const pend = [];
  if (verCmv() && item.sem_composicao && !item.revenda) pend.push(["Sem composição", "composicao", "Montar a receita"]);
  if (verCmv() && item.custo == null && !item.sem_composicao) pend.push(["Custo incompleto", "composicao", "Ver o que falta"]);
  if (verCmv() && preco == null && item.preco_referencia == null && !item.buffet) pend.push(["Sem preço de venda", "precos", "Definir preço"]);
  if (p.ctx.meta && item.principal?.cmv_pct > p.ctx.meta) pend.push([`CMV ${perc(item.principal.cmv_pct)}, acima da meta de ${numero(p.ctx.meta, 1)}%`, "precos", "Simular preço"]);
  return `${pend.length ? `<ul class="c3-pendencias">${pend.map(([t, aba, a]) => `<li><span>${E(t)}</span><button type="button" class="c2-btn c2-btn-sec" data-p="aba" data-v="${aba}">${a}</button></li>`).join("")}</ul>` : ""}
    <dl class="c3-dados">
      ${verCmv() ? par("Custo (ingredientes e embalagem)", din(item.custo)) + par("Preço vigente", din(preco)) + (preco == null && item.preco_referencia != null ? par("Preço escrito na ficha", `${moeda(item.preco_referencia)} <small>referência</small>`) : "") + par("CMV com preço vigente", perc(item.principal?.cmv_pct)) + par("Margem bruta", din(item.principal?.margem_bruta)) : ""}
      ${par("Rendimento", `${numero(item.rendimento, 3)} ${E(item.unidade_rendimento ?? "un")}`)}
    </dl>
    ${pode("produtos.editar") ? `<div class="c3-painel-campos">
      <label>Disponibilidade<select data-p="disponibilidade" data-foco="disp">${[["ativo", "Ativo"], ["pausado", "Pausado"], ["inativo", "Inativo"]].map(([v, r]) => `<option value="${v}" ${(item.disponibilidade ?? "ativo") === v ? "selected" : ""}>${r}</option>`).join("")}</select></label>
      ${item.tipo === "submontagem" ? "" : `<label>Categoria do cadastro<select data-p="categoria" data-foco="cat">${Object.entries(CATEGORIA).filter(([k]) => k !== "submontagem").map(([k, r]) => `<option value="${k}" ${item.tipo === k ? "selected" : ""}>${r}</option>`).join("")}</select></label>`}
    </div>` : ""}
    <button type="button" class="c2-btn c2-btn-sec" data-p="ficha">Abrir ficha completa (foto, preparo, rendimento e versões)</button>`;
}

const opcaoDe = (chave) => p.editor.opcoes.find((o) => (o.insumo_id ?? o.subproduto_id) === chave);

function listaDeOpcoes() {
  return `<datalist id="c3-opcoes">${p.editor.opcoes.map((o) => `<option value="${E(o.nome)}">${o.subproduto_id ? "preparação" : "insumo"}</option>`).join("")}</datalist>`;
}

function htmlLinha(l) {
  const m = p.mudancas.get(l.ficha_id) ?? {};
  const nova = m.acao === "substituir" ? opcaoDe(m.insumo_id ?? m.subproduto_id) : null;
  const removida = m.acao === "remover";
  const qtd = m.texto ?? numero(l.quantidade, 4).replace(/\./g, "");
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
         ${l.tipo === "submontagem" ? `<button type="button" class="c3-link" data-p="abrir-prep" data-id="${E(l.subproduto_id)}">Abrir preparação</button>` : podeInsumo() ? `<button type="button" class="c3-link" data-p="insumo" data-id="${E(l.insumo_id)}">Preço do insumo</button>` : ""}`}</div></td>
  </tr>${p.trocando === l.ficha_id ? `<tr class="c3-linha-busca"><td colspan="4"><label>Trocar ${E(l.nome)} por<input type="text" list="c3-opcoes" data-p="substituto" data-linha="${E(l.ficha_id)}" data-foco="sub" placeholder="Digite o nome do insumo ou preparação" /></label></td></tr>` : ""}`;
}

function htmlComposicaoEd() {
  if (!podeReceita()) {
    if (!p.arvore) return '<p class="c3-nd">Carregando a composição…</p>';
    return `<table class="c3-ed"><thead><tr><th>Item</th><th>Quantidade</th><th class="c3-num">Custo</th></tr></thead><tbody>${p.arvore.itens.map((x) => `<tr><th scope="row">${E(x.nome)}</th><td>${numero(x.quantidade, 4)} ${E(x.unidade)}</td><td class="c3-num">${din(x.custo)}</td></tr>`).join("")}</tbody></table>`;
  }
  const ed = p.editor;
  if (!ed) return '<p class="c3-nd">Carregando a composição…</p>';
  if (ed.produto.revenda) return '<p class="c3-nd">Produto de revenda: o custo é o de compra, não há receita.</p>';
  return `<p class="c3-nota">Alterar a quantidade aqui muda só esta ficha. O preço de um insumo vale para todas as fichas que o usam.</p>
    ${ed.usado_em.length ? `<p class="c3-painel-info">Esta ficha é usada por ${ed.usado_em.length} outra(s): mudar a receita muda o custo delas.</p>` : ""}
    <table class="c3-ed"><thead><tr><th>Item</th><th>Quantidade</th><th class="c3-num">Custo</th><th><span class="sr-only">Ações</span></th></tr></thead>
    <tbody>${ed.linhas.map(htmlLinha).join("")}
      ${p.novas.map((n, i) => { const o = opcaoDe(n.insumo_id ?? n.subproduto_id); const prev = p.previa?.linhas?.find((x) => (x.insumo_id ?? x.subproduto_id) === (n.insumo_id ?? n.subproduto_id)); return `<tr class="c3-linha-mudou"><th scope="row">${E(o.nome)}<small>novo</small></th>
        <td><span class="c3-qtd"><input type="text" inputmode="decimal" value="${E(n.texto ?? "")}" data-p="qtd-nova" data-i="${i}" data-foco="n-${i}" aria-label="Quantidade de ${E(o.nome)}" /><select data-p="unidade-nova" data-i="${i}" data-foco="nu-${i}" aria-label="Unidade de ${E(o.nome)}">${o.unidades.map((u) => `<option ${u === n.unidade ? "selected" : ""}>${E(u)}</option>`).join("")}</select></span></td>
        <td class="c3-num">${din(prev?.custo_aplicado)}</td><td><div class="c3-linha-acoes"><button type="button" class="c3-link" data-p="tirar-nova" data-i="${i}">Desfazer</button></div></td></tr>`; }).join("")}
    </tbody></table>
    ${!ed.linhas.length && !p.novas.length ? '<p class="c3-nd">Sem itens. Adicione o primeiro abaixo.</p>' : ""}
    <label class="c3-adicionar">Adicionar insumo, embalagem ou preparação<input type="text" list="c3-opcoes" data-p="adicionar" data-foco="add" placeholder="Digite o nome" /></label>
    ${listaDeOpcoes()}`;
}

/** Mudanças no formato do servidor; null enquanto houver quantidade incompleta. */
function mudancas() {
  const lista = [];
  for (const [linha, m] of p.mudancas) {
    if (m.acao === "remover") { lista.push({ acao: "remover", linha }); continue; }
    const atual = p.editor.linhas.find((l) => l.ficha_id === linha);
    const quantidade = m.texto == null ? atual.quantidade : ler(m.texto);
    if (!(quantidade > 0)) return null;
    lista.push({ acao: m.acao, linha, quantidade, unidade: m.unidade ?? atual.unidade, ...(m.insumo_id ? { insumo_id: m.insumo_id } : {}), ...(m.subproduto_id ? { subproduto_id: m.subproduto_id } : {}) });
  }
  for (const n of p.novas) {
    const quantidade = ler(n.texto ?? "");
    if (!(quantidade > 0)) return null;
    lista.push({ acao: "adicionar", quantidade, unidade: n.unidade, ...(n.insumo_id ? { insumo_id: n.insumo_id } : { subproduto_id: n.subproduto_id }) });
  }
  return lista;
}

const linhaImpacto = (r, a, d, f) => `<div><dt>${r}</dt><dd><span>${f(a)}</span><span aria-hidden="true">→</span><b>${f(d)}</b></dd></div>`;
const impacto = (x) => `<dl class="c3-impacto">${linhaImpacto("Custo", x.antes.custo, x.depois.custo, din)}${x.antes.preco == null && x.depois.preco == null ? "" : linhaImpacto("CMV", x.antes.cmv_pct, x.depois.cmv_pct, perc) + linhaImpacto("Margem bruta", x.antes.margem, x.depois.margem, din)}</dl>${x.antes.preco == null && x.depois.preco == null ? '<p class="c3-nota">Sem preço vigente: CMV e margem não são calculados.</p>' : ""}`;
const exemplos = (lista, total) => (total ? `<p class="c3-nota">${total} outra(s) ficha(s) mudam. Maiores efeitos:</p><ul class="c3-usos">${lista.slice(0, 5).map((x) => `<li><span>${E(x.nome)}</span><small>custo ${din(x.antes.custo)} → ${din(x.depois.custo)}${x.antes.cmv_pct != null ? `, CMV ${perc(x.antes.cmv_pct)} → ${perc(x.depois.cmv_pct)}` : ""}</small></li>`).join("")}</ul>` : "");

function rodapeReceita() {
  if (!podeReceita() || !p.editor || !(p.mudancas.size || p.novas.length)) return "";
  const pronto = mudancas() != null && p.previa && !p.salvando;
  const oficial = p.editor.produto.homologacao === "homologada";
  return `<footer class="c3-painel-pe">
    ${p.previa ? impacto(p.previa.produto) + (p.revisando ? exemplos(p.previa.outros, p.previa.total_outros) : "") : `<p class="c3-nd">${mudancas() == null ? "Informe a quantidade para ver o impacto." : "Calculando o impacto…"}</p>`}
    ${p.revisando && oficial ? '<p class="c3-painel-info">Esta ficha é oficial. Ao salvar, ela volta para revisão; a versão homologada continua guardada sem alteração.</p>' : ""}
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
      <label>Novo preço (R$)<input type="text" inputmode="decimal" data-p="preco" data-foco="preco" value="${E(p.precoDigitado)}" placeholder="0,00" /></label>
    </div>
    ${p.precoDigitado && x ? `${impacto(x)}${p.previa.preco_para_meta ? `<p class="c3-nota">Para CMV de ${numero(p.previa.meta, 1)}% o preço seria ${moeda(p.previa.preco_para_meta)}.</p>` : ""}<p class="c3-nota">Simulação: nada foi gravado.</p>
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
        const m = p.aba === "precos" ? [] : mudancas();
        const preco = p.aba === "precos" ? ler(p.precoDigitado) : null;
        if (!m || (p.aba === "precos" && !(preco > 0))) return;
        const r = await api.cmv2Previa(p.id, { mudancas: m, ...(preco ? { preco } : {}), meta: p.ctx.meta ?? null });
        if (!vivo(no) || vez !== p.vez) return;
        p.previa = r;
      }
      p.erro = null; pintar();
    } catch (e) { if (vivo(no) && vez === p.vez) falha(e); }
  }, 350);
}

function descartar() {
  p.mudancas.clear(); p.novas = []; p.precoDigitado = ""; p.previa = null; p.revisando = false; p.trocando = null; p.erro = null; p.fechando = false;
  if (p.insumo) Object.assign(p.insumo, { preco: texto(p.insumo.base.preco_caixa), qtd: texto(p.insumo.base.rendimento), sujo: false });
  if (p.insumo) agendar();
}

// ------------------------------------------------------------------ eventos
function digitou(ev) {
  const t = ev.target; const acao = t.dataset.p;
  if (acao === "qtd") { const m = p.mudancas.get(t.dataset.linha) ?? { acao: "alterar" }; m.texto = t.value; p.mudancas.set(t.dataset.linha, m); p.revisando = false; agendar(); pintar(); }
  else if (acao === "qtd-nova") { p.novas[t.dataset.i].texto = t.value; p.revisando = false; agendar(); pintar(); }
  else if (acao === "preco") { p.precoDigitado = t.value; agendar(); pintar(); }
  else if (acao === "ins-preco" || acao === "ins-qtd") { p.insumo[acao === "ins-preco" ? "preco" : "qtd"] = t.value; p.insumo.sujo = true; agendar(); pintar(); }
}

async function mudou(ev) {
  const t = ev.target; const acao = t.dataset.p;
  if (acao === "unidade") { const m = p.mudancas.get(t.dataset.linha) ?? { acao: "alterar" }; m.unidade = t.value; p.mudancas.set(t.dataset.linha, m); agendar(); pintar(); }
  else if (acao === "unidade-nova") { p.novas[t.dataset.i].unidade = t.value; agendar(); pintar(); }
  else if (acao === "canal") { p.canal = t.value; pintar(); }
  else if (acao === "adicionar" || acao === "substituto") {
    const o = p.editor.opcoes.find((x) => x.nome === t.value);
    if (!o) return;
    const chave = o.insumo_id ? { insumo_id: o.insumo_id } : { subproduto_id: o.subproduto_id };
    const repetido = p.editor.linhas.some((l) => (l.insumo_id ?? l.subproduto_id) === (o.insumo_id ?? o.subproduto_id) && p.mudancas.get(l.ficha_id)?.acao !== "remover")
      || p.novas.some((n) => (n.insumo_id ?? n.subproduto_id) === (o.insumo_id ?? o.subproduto_id));
    if (repetido) { p.erro = `"${o.nome}" já está na ficha. Altere a quantidade em vez de duplicar.`; t.value = ""; pintar(); return; }
    p.erro = null; p.revisando = false;
    if (acao === "adicionar") { p.novas.push({ ...chave, unidade: o.unidades[0], texto: "" }); agendar(); pintar(); p.no.querySelector(`[data-foco="n-${p.novas.length - 1}"]`)?.focus(); }
    else {
      const l = p.editor.linhas.find((x) => x.ficha_id === t.dataset.linha);
      // unidade incompatível (ex.: "un" por "g"): a quantidade antiga não vale e precisa ser informada de novo
      const mesma = o.unidades.includes(l.unidade);
      p.mudancas.set(l.ficha_id, { acao: "substituir", ...chave, unidade: mesma ? l.unidade : o.unidades[0], ...(mesma ? {} : { texto: "" }) });
      p.trocando = null; agendar(); pintar();
      if (!mesma) p.no.querySelector(`[data-foco="q-${CSS.escape(l.ficha_id)}"]`)?.focus();
    }
  } else if (acao === "disponibilidade" || acao === "categoria") {
    const id = p.id; const no = p.no;
    if (acao === "disponibilidade") await api.cmv2Disponibilidade([id], t.value); else await api.atualizarProduto(id, { tipo: t.value });
    toast(acao === "disponibilidade" ? "Disponibilidade atualizada." : "Categoria atualizada.");
    await p.ctx.aoSalvar();
    if (vivo(no)) pintar();
  }
}

async function recarregar() {
  const no = p.no;
  await p.ctx.aoSalvar();
  if (!vivo(no)) return;
  p.salvando = false; p.editor = null; p.arvore = null; p.historico = null; descartar(); pintar();
  if (p.id) await carregar();
}

async function salvarReceita(homologar) {
  const lista = mudancas();
  if (!lista || p.salvando) return;
  p.salvando = true; pintar();
  const id = p.id;
  const r = await api.cmv2SalvarComposicao(id, { marca: p.editor.marca, mudancas: lista });
  toast("Composição salva.");
  for (const a of r?.avisos ?? []) toast(a);
  if (homologar) {
    // Homologação pelas validações oficiais: se for recusada, a receita fica salva e em revisão.
    try { await api.definirHomologacaoFicha(id, "homologar"); toast("Ficha homologada."); }
    catch (e) { p.mudancas.clear(); p.novas = []; await recarregar(); p.erro = `A receita foi salva e ficou em revisão. Não foi homologada: ${e.message}`; pintar(); return; }
  }
  await recarregar();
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
  await p.ctx.aoSalvar();
  if (!p) return;
  if (p.id) { p.insumo = null; await recarregar(); } else await abrirInsumo(id);
}

async function clique(ev) {
  if (ev.target === p.no) { fechar(); return; }
  const b = ev.target.closest("[data-p]");
  if (!b || b.tagName === "INPUT" || b.tagName === "SELECT") return;
  const a = b.dataset.p; const linha = b.dataset.linha;
  if (a === "fechar") fechar();
  else if (a === "continuar") { p.fechando = false; pintar(); }
  else if (a === "descartar-fechar") fecharSemPerguntar();
  else if (a === "descartar") { descartar(); pintar(); }
  else if (a === "aba") {
    if (temPendencia() && b.dataset.v !== p.aba) { p.erro = "Salve ou descarte as alterações antes de trocar de seção."; pintar(); return; }
    p.aba = b.dataset.v; p.erro = null; p.previa = null; pintar();
    if (p.aba === "historico" && !p.historico) { const no = p.no; const r = await api.obterHistoricoProduto(p.id); if (vivo(no)) { p.historico = r?.data?.alteracoes ?? []; pintar(); } }
  }
  else if (a === "ficha") { if (temPendencia()) { fechar(); return; } const id = p.id; const ctx = p.ctx; fecharSemPerguntar(); ctx.abrirFicha(id); }
  else if (a === "remover") { p.mudancas.set(linha, { acao: "remover" }); p.revisando = false; agendar(); pintar(); }
  else if (a === "desfazer") { p.mudancas.delete(linha); p.revisando = false; p.previa = null; if (p.mudancas.size || p.novas.length) agendar(); pintar(); }
  else if (a === "tirar-nova") { p.novas.splice(Number(b.dataset.i), 1); p.previa = null; if (p.mudancas.size || p.novas.length) agendar(); pintar(); }
  else if (a === "trocar") { p.trocando = linha; pintar(); p.no.querySelector('[data-foco="sub"]')?.focus(); }
  else if (a === "abrir-prep") {
    if (temPendencia()) { p.erro = "Salve ou descarte as alterações antes de abrir a preparação."; pintar(); return; }
    p.pilha.push(p.id); iniciar(b.dataset.id, "composicao");
  }
  else if (a === "voltar") { if (temPendencia()) { p.erro = "Salve ou descarte as alterações antes de voltar."; pintar(); return; } iniciar(p.pilha.pop(), "composicao"); }
  else if (a === "insumo") {
    if (temPendencia()) { p.erro = "Salve ou descarte as alterações desta ficha antes de editar o insumo."; pintar(); return; }
    await abrirInsumo(b.dataset.id);
  }
  else if (a === "sair-insumo") { if (temPendencia()) { p.erro = "Salve ou descarte o preço antes de voltar."; pintar(); return; } p.insumo = null; p.erro = null; pintar(); }
  else if (a === "revisar") { p.revisando = true; pintar(); p.no.querySelector('[data-p="salvar"]')?.focus(); }
  else if (a === "voltar-edicao") { p.revisando = false; pintar(); }
  else if (a === "salvar") await salvarReceita(false);
  else if (a === "salvar-homologar") await salvarReceita(true);
  else if (a === "salvar-insumo") await salvarInsumo();
  else if (a === "salvar-preco") {
    const preco = ler(p.precoDigitado);
    if (!(preco > 0) || p.salvando) return;
    p.salvando = true;
    await api.cmv2DefinirPreco(p.id, { canal: p.canal, preco, origem: "edição no painel do produto" });
    toast("Preço salvo."); p.precoDigitado = "";
    await recarregar();
  }
}

window.addEventListener?.("beforeunload", (ev) => { if (temPendencia()) { ev.preventDefault(); ev.returnValue = ""; } });
