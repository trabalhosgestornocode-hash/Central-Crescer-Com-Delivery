// Página "Produção" (Produtos / CMV 2.1): fichas de PRODUÇÃO para a cozinha e a gestão.
//
// Sem custo, preço, margem, homologação ou fornecedor: a lista vem de GET /produtos/cmv/producao (colunas explícitas) e
// a ficha, da visão de produção (sem custo por construção). O perfil COZINHA só enxerga esta página (perfilExibicao.js)
// e o backend só lhe responde estas rotas (middlewares/perfilCozinha.js).
//   * consulta, impressão, escalonamento e etiqueta com QR: todos com a página;
//   * edição da parte operacional (modo de preparo, armazenamento, validade/alérgenos, fotos): só com `produtos.editar`
//     ou `ficha_operacional.editar` (papel "Cozinha (edita ficha operacional)").
// O QR (fichaQr.js) traz `?ficha=<id>`; depois do login, a ficha pedida abre aqui.
import { el, escapeHtml as E, toast } from "./utils.js";
import { cmv2ListaProducao, cmv2Producao, cmv2Escalar } from "./api.js";
import * as op from "./fichaOperacionalTela.js";
import { consumirFichaPedida } from "./fichaQr.js";
import { abrirEtiqueta } from "./etiquetaFicha.js";

const st = { itens: null, erro: null, busca: "", filtro: "todas", ficha: null, modo: "lista" };
const num = (v, c = 3) => (v == null || !Number.isFinite(Number(v)) ? "—" : Number(v).toLocaleString("pt-BR", { maximumFractionDigits: c }));
const numBR = (s) => { const t = String(s ?? "").trim(); if (!t) return null; const n = Number(t.replace(/\./g, "").replace(",", ".")); return Number.isFinite(n) ? n : NaN; };
const normal = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const esqueleto = () => `<div class="c2-esq" aria-busy="true">${'<div class="c2-esq-linha"></div>'.repeat(6)}</div>`;
const conteudo = () => el("#c2p-conteudo");

export async function renderProducao() {
  const view = el("#view");
  view.innerHTML = `<div class="c2 c2-producao" id="c2p"><main class="c2-conteudo" id="c2p-conteudo" tabindex="-1">${esqueleto()}</main></div>`;
  const raiz = view.querySelector("#c2p");
  raiz.addEventListener("click", aoClicar);
  raiz.addEventListener("input", aoDigitar);
  raiz.addEventListener("change", aoMudar);
  raiz.addEventListener("submit", aoEnviar);
  st.modo = "lista"; st.ficha = null;
  try { st.itens = (await cmv2ListaProducao()).itens ?? []; st.erro = null; } catch (e) { st.erro = e; }
  const pedida = consumirFichaPedida();
  if (pedida && !st.erro) {
    if (st.itens.some((i) => i.id === pedida)) { await abrir(pedida); return; }
    toast("A ficha do QR Code não pertence a esta unidade ou não está mais ativa.");
  }
  pintarLista();
}

function pintarLista() {
  const c = conteudo(); if (!c) return;
  st.modo = "lista";
  if (st.erro) {
    c.innerHTML = `<div class="c2-vazio"><h1 class="c2-h1">Produção</h1><p class="c2-aviso c2-aviso-bad">${E(st.erro.message ?? "Não foi possível abrir as fichas.")}</p></div>`;
    return;
  }
  const b = normal(st.busca);
  const lista = st.itens.filter((i) => (st.filtro === "todas" || i.natureza === st.filtro) && (!b || normal(i.nome).includes(b)));
  const total = st.itens.length;
  const comPreparo = st.itens.filter((i) => i.tem_modo_preparo).length;
  const filtros = [["todas", "Todas"], ["produto_final", "Produtos"], ["preparacao", "Preparações"]];
  c.innerHTML = `<header class="c2-cab"><div><p class="c2-ficha-nat">Cozinha</p><h1 class="c2-h1">Fichas de produção</h1>
      <p class="c2-dado-sec">${total} ficha(s) · ${comPreparo} com modo de preparo. Toque numa ficha para ver ingredientes, quantidades e o passo a passo.</p></div></header>
    <div class="c2-filtros" role="search">
      <label class="c2-campo c2-campo-larga"><span class="c2-sr">Buscar ficha</span><input type="search" data-busca value="${E(st.busca)}" placeholder="Buscar pelo nome" autocomplete="off" /></label>
      <div class="c2-seg" role="group" aria-label="Tipo de ficha">${filtros.map(([k, r]) => `<button type="button" data-filtro="${k}" aria-pressed="${st.filtro === k}">${r}</button>`).join("")}</div>
    </div>
    ${lista.length ? `<ul class="c2-prod-lista">${lista.map((i) => `<li><button type="button" class="c2-prod-item" data-abrir="${E(i.id)}">
        <span class="c2-prod-item-nome">${E(i.nome)}</span>
        <span class="c2-prod-item-meta"><span class="c2-tag">${i.natureza === "preparacao" ? "Preparação" : "Produto"}</span>${i.tem_modo_preparo ? '<span class="c2-tag c2-tag-ok">Modo de preparo</span>' : '<span class="c2-tag c2-tag-pend">Sem modo de preparo</span>'}</span>
      </button></li>`).join("")}</ul>` : `<p class="c2-aviso">${total ? "Nenhuma ficha encontrada com esse filtro." : "Ainda não há fichas cadastradas nesta unidade."}</p>`}`;
}

async function abrir(id, modo = "producao") {
  st.ficha = st.itens?.find((i) => i.id === id) ?? { id, nome: "Ficha" };
  st.modo = modo;
  const c = conteudo(); if (!c) return;
  c.innerHTML = esqueleto();
  try {
    if (modo === "editar") {
      await op.carregarOperacional(id);
      pintarEdicao();
    } else {
      const [html, p] = await Promise.all([op.htmlProducao(id, { voltar: "Voltar à lista" }), cmv2Producao(id).catch(() => null)]);
      c.innerHTML = html
        + (op.podeEditarOp() ? `<p class="c2-prod-editar"><button type="button" class="c2-btn c2-btn-sec" data-editar="${E(id)}">Editar modo de preparo e armazenamento</button></p>` : "")
        + blocoEscalar(id, p);
    }
    c.focus({ preventScroll: true });
    window.scrollTo?.({ top: 0 });
  } catch (e) {
    c.innerHTML = `<p class="c2-aviso c2-aviso-bad">${E(e.message)}</p><button type="button" class="c2-btn c2-btn-sec" data-op="fechar-producao">Voltar à lista</button>`;
  }
}

function blocoEscalar(id, p) {
  return `<section class="c2-op c2-prod-escalar" aria-labelledby="pe-t"><h2 id="pe-t" class="c2-h2">Calcular para outro lote</h2>
    <p class="c2-dado-sec">Simulação: a receita original não muda.${p ? ` A receita rende ${num(p.rendimento)} ${E(p.unidade_rendimento ?? "porção(ões)")}.` : ""}</p>
    <form class="c2-linha-form" id="pe-form" data-ficha="${E(id)}"><label class="c2-campo"><span>Calcular por</span><select name="tipo"><option value="fator">Multiplicar a receita</option><option value="porcoes">Quantidade de porções</option><option value="peso">Peso ou volume final</option></select></label>
      <label class="c2-campo"><span>Valor</span><input name="valor" inputmode="decimal" required placeholder="2" /></label>
      <label class="c2-campo"><span>Unidade (peso)</span><select name="unidade"><option value="">—</option><option>g</option><option>kg</option><option>ml</option><option>l</option></select></label>
      <button class="c2-btn c2-btn-sec">Calcular</button></form>
    <div id="pe-res" aria-live="polite"></div></section>`;
}

function pintarEdicao() {
  const c = conteudo(); const F = op.fichaAberta(); if (!c || !F) return;
  c.innerHTML = `<header class="c2-cab"><div><p class="c2-ficha-nat">Ficha operacional</p><h1 class="c2-h1">${E(F.d.produto.nome)}</h1></div>
      <div class="c2-prod-acoes"><button type="button" class="c2-btn c2-btn-sec" data-voltar-producao>Voltar à produção</button></div></header>
    ${op.faixaCompletudes()}
    ${op.secaoPreparo()}
    ${op.secaoApresentacao()}
    ${op.barraSalvar()}`;
}

async function aoClicar(ev) {
  const t = ev.target;
  const abrirB = t.closest("[data-abrir]"); if (abrirB) { await abrir(abrirB.dataset.abrir); return; }
  const filtro = t.closest("[data-filtro]"); if (filtro) { st.filtro = filtro.dataset.filtro; pintarLista(); return; }
  const ed = t.closest("[data-editar]"); if (ed) { await abrir(ed.dataset.editar, "editar"); return; }
  if (t.closest("[data-voltar-producao]")) {
    if (op.temAlteracoes() && !window.confirm("Há alterações não salvas. Sair mesmo assim?")) return;
    await abrir(st.ficha.id); return;
  }
  const o = t.closest("[data-op]"); if (!o) return;
  const acao = o.dataset.op;
  if (acao === "imprimir") { window.print(); return; }
  if (acao === "etiqueta") { abrirEtiqueta({ id: o.dataset.ficha, nome: o.dataset.nome, natureza: st.ficha?.natureza ?? null }); return; }
  if (acao === "fechar-producao") { st.ficha = null; pintarLista(); conteudo()?.focus({ preventScroll: true }); return; }
  if (st.modo !== "editar") return;
  if (acao === "salvar") { o.disabled = true; if (await op.salvar()) pintarEdicao(); else o.disabled = false; return; }
  if (op.acao(acao, Number(o.dataset.i))) pintarEdicao();
}

function aoDigitar(ev) {
  if (ev.target.matches("[data-busca]")) {
    st.busca = ev.target.value;
    const pos = ev.target.selectionStart;
    pintarLista();
    const i = el("#c2p [data-busca]"); if (i) { i.focus(); i.setSelectionRange(pos, pos); }
    return;
  }
  if (st.modo === "editar") op.aoMudar(ev.target);
}

async function aoMudar(ev) {
  if (st.modo !== "editar") return;
  if (ev.target.type === "file") { if (await op.enviarFoto(ev.target)) pintarEdicao(); return; }
  if (ev.target.dataset.confirmar || ev.target.tagName === "SELECT") op.aoMudar(ev.target);
}

async function aoEnviar(ev) {
  const f = ev.target;
  if (f.id !== "pe-form") return;
  ev.preventDefault();
  const fd = new FormData(f); const valor = numBR(fd.get("valor"));
  const out = el("#pe-res");
  if (!(valor > 0)) { out.innerHTML = `<p class="c2-aviso">Informe um valor maior que zero.</p>`; return; }
  try {
    const r = await cmv2Escalar(f.dataset.ficha, { tipo: fd.get("tipo"), valor, unidade: fd.get("unidade") || undefined });
    out.innerHTML = `<p class="c2-nota">Fator ${num(r.fator, 4)} → rende ${num(r.rendimento)} ${E(r.unidade_rendimento)}.</p>
      <table class="c2-tabela"><thead><tr><th scope="col">Ingrediente</th><th scope="col">Receita</th><th scope="col">Novo lote</th></tr></thead><tbody>${r.linhas.map((l) => `<tr><td>${E(l.nome)}</td><td data-rotulo="Receita">${num(l.quantidade_original)} ${E(l.unidade)}</td><td data-rotulo="Novo lote">${num(l.quantidade)} ${E(l.unidade)}${l.fracionada ? ' <span class="c2-tag c2-tag-bad">arredondar</span>' : ""}</td></tr>`).join("")}</tbody></table>
      ${r.avisos.map((a) => `<p class="c2-aviso">${E(a)}</p>`).join("")}`;
  } catch (e) { out.innerHTML = `<p class="c2-aviso c2-aviso-bad">${E(e.message)}</p>`; }
}
