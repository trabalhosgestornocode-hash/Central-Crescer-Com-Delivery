// Estoque 2.0 (piloto, módulo `inventory_v2`). Só abre com o módulo — sem ele, o item "Estoque" segue "em construção".
//
// Abas: Visão geral · Saldos · Movimentações · Inventários · Entradas · Perdas e ajustes · Fechamento (CMV real) ·
// Configurações, mais o assistente de implantação em 7 etapas enquanto o inventário inicial não foi aprovado.
// Regras que a tela respeita (o banco garante de qualquer forma — migrations 167–170):
//   * antes do inventário inicial aprovado, saldo = "indisponível" (nunca zero);
//   * "não contado" ≠ "zero confirmado" (botão próprio para zero);
//   * contagem cega: quem conta não vê o saldo do sistema;
//   * cada envio leva uma chave de idempotência — reenviar (clique duplo, rede lenta) não duplica;
//   * nenhuma venda baixa estoque nesta entrega.
import { el, escapeHtml as E, toast, fmtMoeda, fmtDataHora } from "./utils.js";
import { pode } from "./sessao.js";
import { state } from "./state.js";
import * as api from "./api.js";

// ------------------------------------------------------------------ rascunhos locais (conexão instável)
// Só o que a pessoa DIGITOU e ainda não foi confirmado pelo servidor. Isolado por conta, perfil, empresa e unidade:
// trocar de unidade nunca mostra o rascunho de outra. Não é fila offline: nada é enviado sozinho, e só vira
// movimento quando o servidor responde OK (a chave de idempotência impede duplicar no reenvio).
const RASC = "est-rascunho:v1:";
export function escopoRascunho(s = state.sessao) {
  return [s.usuario?.id ?? "-", s.perfil?.id ?? "-", s.empresa?.id ?? "-", s.unidade?.id ?? "-"].join(":");
}
export function lerRascunho(nome) {
  try { return JSON.parse(localStorage.getItem(`${RASC}${escopoRascunho()}:${nome}`)) ?? null; } catch { return null; }
}
export function gravarRascunho(nome, valor) {
  try {
    const k = `${RASC}${escopoRascunho()}:${nome}`;
    if (valor == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(valor));
  } catch { /* armazenamento cheio ou bloqueado: segue sem rascunho */ }
}
/** Falha de rede (sem resposta do servidor) ≠ recusa do servidor (que tem status). */
export const falhaDeRede = (e) => (typeof navigator !== "undefined" && navigator.onLine === false) || e instanceof TypeError || (e && e.status == null && /fetch|network|rede|conex/i.test(e.message ?? ""));
/** "2,5" ± passo, nunca abaixo de zero; devolve no formato brasileiro. */
export function passoQuantidade(atual, passo) {
  const n = Number(String(atual ?? "").trim().replace(/\./g, "").replace(",", "."));
  const v = Math.max(0, (Number.isFinite(n) ? n : 0) + passo);
  return String(Math.round(v * 1000) / 1000).replace(".", ",");
}

export const ABAS = Object.freeze([
  { id: "visao", rotulo: "Visão geral", perm: "estoque.ver" },
  { id: "saldos", rotulo: "Saldos", perm: "estoque.ver" },
  { id: "movimentacoes", rotulo: "Movimentações", perm: "estoque.ver" },
  { id: "inventarios", rotulo: "Inventários", perm: "estoque.ver" },
  { id: "entradas", rotulo: "Recebimento", perm: "estoque.movimentar" },
  { id: "perdas", rotulo: "Saídas e perdas", perm: "estoque.movimentar" },
  { id: "fechamento", rotulo: "Fechamento (CMV real)", perm: ["estoque.ver", "cmv.ver"] },
  { id: "configuracoes", rotulo: "Configurações", perm: "estoque.configurar" },
]);
/** Abas que a pessoa enxerga (a API recusaria as demais de qualquer forma). */
export function abasVisiveis(temPerm) {
  return ABAS.filter((a) => [].concat(a.perm).every((p) => temPerm(p)));
}
export const ROTULO_TIPO = Object.freeze({
  inventario_inicial: "Inventário inicial", inventario: "Ajuste de inventário", entrada_fornecedor: "Entrada de compra", entrada_manual: "Entrada avulsa",
  perda: "Perda", vencimento: "Vencimento", consumo_interno: "Consumo interno", ajuste_manual: "Ajuste manual", estorno: "Estorno",
  transferencia_saida: "Transferência (saída)", transferencia_entrada: "Transferência (entrada)", saida_venda: "Venda", saida_producao: "Produção",
});
export const ROTULO_SITUACAO = Object.freeze({ nao_contado: "Não contado", contado: "Contado", zero_confirmado: "Zero confirmado", recontagem: "Recontar" });
export const ROTULO_STATUS_INV = Object.freeze({ em_contagem: "Em contagem", em_revisao: "Em revisão", aprovado: "Aprovado", cancelado: "Cancelado" });
/** Chave de idempotência por formulário (gerada ao abrir; o reenvio usa a mesma). */
export const novaChave = (p = "est") => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
/** Situação do saldo para a tela: o texto nunca transforma "indisponível" em zero. */
export function textoSaldo(item, num) {
  if (item.situacao === "indisponivel") return "Indisponível";
  if (item.situacao === "nao_inventariado") return "Não inventariado";
  return `${num(item.quantidade)} ${item.unidade}`;
}

const estadoLimpo = () => ({ aba: "visao", resumo: null, saldos: null, movs: null, invs: null, inv: null, fech: null, cmv: null, filtroMov: {}, filtroInv: "todos", busca: "", chaves: {}, erro: null, ocupado: false, pendentes: new Set(), escopo: null });
let st = estadoLimpo();
const num = (v, c = 3) => (v == null || !Number.isFinite(Number(v)) ? "—" : Number(v).toLocaleString("pt-BR", { maximumFractionDigits: c }));
const normal = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const chave = (form) => (st.chaves[form] ??= novaChave(form));
const girarChave = (form) => { delete st.chaves[form]; };
const conteudo = () => el("#est-conteudo");
const esqueleto = () => `<div class="c2-esqueleto" aria-busy="true">${'<div class="c2-esq-linha"></div>'.repeat(6)}</div>`;
const nomeInsumo = (id) => st.saldos?.itens.find((i) => i.insumo_id === id)?.nome ?? "—";
const nomeLocal = (id) => st.resumo?.locais.find((l) => l.id === id)?.nome ?? "—";
const UNIDADES = ["g", "kg", "ml", "l", "un", "fatia", "porcao", "folha"];

export async function renderEstoque() {
  // Troca de unidade/empresa remonta a rota: nada da unidade anterior (inventário aberto, saldos, chaves) sobrevive.
  if (st.escopo !== escopoRascunho()) st = estadoLimpo();
  st.escopo = escopoRascunho();
  st.inv = null; st.busca = "";
  const view = el("#view");
  view.innerHTML = `<div class="c2 est" id="est"><nav class="c2-nav" id="est-nav" aria-label="Estoque"></nav>
    <p class="est-offline" id="est-offline" role="status" ${navigator.onLine === false ? "" : "hidden"}>Sem conexão. Nada é confirmado até a conexão voltar; o que você digitar fica guardado neste aparelho.</p>
    <main class="c2-conteudo" id="est-conteudo" tabindex="-1">${esqueleto()}</main>
    <nav class="est-baixo" id="est-baixo" aria-label="Atalhos do estoque"></nav></div>`;
  if (!st.ouvindoRede) {
    st.ouvindoRede = true;
    const aviso = () => { const x = el("#est-offline"); if (x) x.hidden = navigator.onLine !== false; };
    window.addEventListener("online", aviso); window.addEventListener("offline", aviso);
  }
  const raiz = view.querySelector("#est");
  raiz.addEventListener("click", aoClicar);
  raiz.addEventListener("submit", aoEnviar);
  raiz.addEventListener("input", aoDigitar);
  raiz.addEventListener("change", aoMudar);
  await recarregar();
}

async function recarregar() {
  try {
    st.resumo = await api.estResumo();
    st.saldos = st.resumo.ativado ? await api.estSaldos() : null;
    st.erro = null;
  } catch (e) { st.erro = e; }
  if (!abasVisiveis(pode).some((a) => a.id === st.aba)) st.aba = "visao";
  pintar();
}

function pintarNav() {
  const nav = el("#est-nav"); if (!nav) return;
  const abas = st.resumo?.ativado && st.resumo.saldo_disponivel ? abasVisiveis(pode) : abasVisiveis(pode).filter((a) => ["visao", "inventarios", "configuracoes"].includes(a.id));
  nav.innerHTML = abas.map((a) => `<button type="button" class="c2-nav-item" data-aba="${a.id}" ${st.aba === a.id ? 'aria-current="page"' : ""}>${E(a.rotulo)}</button>`).join("");
  pintarBaixo(abas);
}
/** Barra inferior (celular): até 4 atalhos do que a pessoa pode fazer + "Mais" com o resto. Desktop usa as abas. */
export const ATALHOS_BAIXO = Object.freeze([
  { aba: "visao", rotulo: "Início", icone: "⌂" }, { aba: "inventarios", rotulo: "Contar", icone: "☑" },
  { aba: "entradas", rotulo: "Receber", icone: "↓" }, { aba: "perdas", rotulo: "Saída", icone: "↑" },
]);
function pintarBaixo(abas) {
  const b = el("#est-baixo"); if (!b) return;
  const ids = new Set(abas.map((a) => a.id));
  const atalhos = ATALHOS_BAIXO.filter((a) => ids.has(a.aba));
  const resto = abas.filter((a) => !atalhos.some((x) => x.aba === a.id));
  b.innerHTML = atalhos.map((a) => `<button type="button" data-aba="${a.aba}" ${st.aba === a.aba ? 'aria-current="page"' : ""}><span aria-hidden="true">${a.icone}</span>${E(a.rotulo)}</button>`).join("")
    + (resto.length ? `<button type="button" data-mais aria-expanded="false" ${resto.some((a) => a.id === st.aba) ? 'aria-current="page"' : ""}><span aria-hidden="true">⋯</span>Mais</button>
      <div class="est-mais" hidden>${resto.map((a) => `<button type="button" data-aba="${a.id}">${E(a.rotulo)}</button>`).join("")}</div>` : "");
}

async function pintar() {
  pintarNav();
  const c = conteudo(); if (!c) return;
  if (st.erro) { c.innerHTML = `<h1 class="c2-h1">Estoque</h1><p class="c2-aviso c2-aviso-bad">${E(st.erro.message ?? "Não foi possível abrir o estoque.")}</p>`; return; }
  if (st.inv) return pintarInventario();
  const fn = { visao: pintarVisao, saldos: pintarSaldos, movimentacoes: pintarMovs, inventarios: pintarInventarios, entradas: () => pintarLancamento("entrada"),
    perdas: () => pintarLancamento("perda"), fechamento: pintarFechamento, configuracoes: pintarConfig }[st.aba] ?? pintarVisao;
  await fn();
}

// ------------------------------------------------------------------ visão geral + assistente
function pintarVisao() {
  const r = st.resumo;
  const c = conteudo();
  const etapas = r.onboarding ?? [];
  const atual = etapas.find((e) => !e.concluida)?.n ?? 8;
  const assistente = `<section class="est-wizard" aria-label="Implantação do estoque"><h2 class="c2-h2">Implantação em 7 etapas</h2>
    <ol class="est-etapas">${etapas.map((e) => `<li class="${e.concluida ? "ok" : e.n === atual ? "atual" : ""}" ${e.n === atual ? 'aria-current="step"' : ""}>
      <span class="est-etapa-n">${e.concluida ? "✓" : e.n}</span><span>${E(e.titulo)}</span></li>`).join("")}</ol>
    ${acaoDaEtapa(atual)}</section>`;
  if (!r.ativado || !r.saldo_disponivel) {
    c.innerHTML = `<header class="c2-cab"><div><h1 class="c2-h1">Estoque</h1>
      <p class="c2-dado-sec">Saldo <strong>indisponível</strong> até o inventário inicial ser aprovado. Nenhuma venda baixa estoque nesta fase.</p></div></header>${assistente}`;
    return;
  }
  const t = st.saldos.totais;
  const contexto = `${state.sessao.empresa?.nome ?? ""}${state.sessao.unidade?.nome ? ` · ${state.sessao.unidade.nome}` : ""}`;
  const acoes = [
    pode("estoque.movimentar") && `<button type="button" class="est-acao" data-aba="entradas"><span aria-hidden="true">↓</span>Receber mercadoria</button>`,
    pode("estoque.movimentar") && `<button type="button" class="est-acao" data-aba="perdas"><span aria-hidden="true">↑</span>Registrar saída</button>`,
    r.inventario_aberto && pode("estoque.inventariar") ? `<button type="button" class="est-acao est-acao-p" data-abrir-inv="${E(r.inventario_aberto.id)}"><span aria-hidden="true">☑</span>Retomar contagem</button>`
      : pode("estoque.aprovar") && `<button type="button" class="est-acao" data-aba="inventarios"><span aria-hidden="true">☑</span>Contar estoque</button>`,
    `<button type="button" class="est-acao" data-aba="saldos"><span aria-hidden="true">≡</span>Ver saldos</button>`,
  ].filter(Boolean).join("");
  c.innerHTML = `${contexto ? `<p class="est-contexto">${E(contexto)}</p>` : ""}<div class="est-acoes-rapidas">${acoes}</div>
    <header class="c2-cab"><div><h1 class="c2-h1">Estoque</h1>
      <p class="c2-dado-sec">Saldo válido desde ${E(fmtDataHora(r.saldo_disponivel_desde))}. Baixa por vendas: <strong>desligada</strong>.</p></div></header>
    <dl class="est-kpis">
      <div><dt>Insumos inventariados</dt><dd>${t.inventariados} de ${t.insumos}</dd></div>
      <div><dt>Abaixo do mínimo</dt><dd class="${t.abaixo_minimo ? "est-alerta" : ""}">${t.abaixo_minimo}</dd></div>
      ${t.valor_estoque != null ? `<div><dt>Valor em estoque</dt><dd>${fmtMoeda(t.valor_estoque)}${t.valor_incompleto ? ' <small class="est-tag est-tag-warn">custo incompleto</small>' : ""}</dd></div>` : ""}
      ${r.inventario_aberto ? `<div><dt>Inventário aberto</dt><dd><button type="button" class="c2-btn c2-btn-p" data-abrir-inv="${E(r.inventario_aberto.id)}">Retomar</button></dd></div>` : ""}
    </dl>
    ${t.abaixo_minimo ? `<h2 class="c2-h2">Abaixo do mínimo</h2>${tabelaSaldos(st.saldos.itens.filter((i) => i.situacao === "abaixo_minimo"))}` : ""}
    ${pode("estoque.aprovar") ? `<p><button type="button" class="c2-btn c2-btn-sec c2-btn-p" data-conciliar>Conferir razão × saldo</button> <span id="est-conc" class="c2-nota"></span></p>` : ""}`;
}

function acaoDaEtapa(n) {
  const r = st.resumo;
  if (n === 1 || n === 2) {
    if (!pode("estoque.configurar")) return `<p class="c2-aviso">A ativação é feita pela gestão da unidade (permissão de configurar estoque).</p>`;
    return `<form data-form="ativar" class="est-form"><p class="c2-dado-sec">Informe onde os insumos ficam guardados (um por linha). Ex.: Estoque seco, Câmara fria, Freezer.</p>
      <div id="est-locais-lista">${linhaLocal("Estoque seco", "seco")}${linhaLocal("Câmara fria", "refrigerado")}${linhaLocal("Freezer", "congelado")}</div>
      <p><button type="button" class="c2-btn c2-btn-sec c2-btn-p" data-add-local>+ Local</button></p>
      <button class="c2-btn" type="submit">Ativar estoque nesta unidade</button></form>`;
  }
  if (n === 3) {
    const semUn = (st.saldos?.itens ?? []).filter((i) => !i.unidade).length;
    return `<p class="c2-dado-sec">${st.saldos?.itens.length ?? 0} insumo(s) ativo(s) entram na contagem${semUn ? `; ${semUn} sem unidade de medida` : ""}. Insumos e unidades se ajustam em <em>Insumos</em>; nada aqui altera ficha, custo ou preço.</p>
      ${pode("estoque.aprovar") ? `<button type="button" class="c2-btn" data-ir-inicial>Insumos conferidos: abrir o inventário inicial</button>` : ""}`;
  }
  if (n === 4) return pode("estoque.aprovar") ? `<button type="button" class="c2-btn" data-ir-inicial>Abrir o inventário inicial</button>` : `<p class="c2-aviso">Quem aprova o estoque abre o inventário inicial.</p>`;
  if (n === 5 || n === 6) return r.inventario_aberto ? `<button type="button" class="c2-btn" data-abrir-inv="${E(r.inventario_aberto.id)}">${n === 5 ? "Continuar a contagem" : "Revisar e aprovar"}</button>` : "";
  return "";
}
const linhaLocal = (nome = "", tipo = "seco") => `<div class="est-linha-local"><label class="c2-campo"><span>Local</span><input name="local_nome" value="${E(nome)}" maxlength="80" /></label>
  <label class="c2-campo"><span>Tipo</span><select name="local_tipo">${["seco", "refrigerado", "congelado", "producao", "outro"].map((t) => `<option ${t === tipo ? "selected" : ""}>${t}</option>`).join("")}</select></label></div>`;

// ------------------------------------------------------------------ saldos
function tabelaSaldos(itens) {
  const valores = itens.some((i) => "custo_medio" in i);
  return `<div class="c2-tabela-envolve"><table class="c2-tabela est-tabela"><thead><tr><th>Insumo</th><th>Saldo</th><th>Mínimo</th><th>Por local</th>${valores ? "<th>Custo médio</th><th>Valor</th>" : ""}</tr></thead><tbody>
    ${itens.map((i) => `<tr class="est-sit-${i.situacao}"><td>${E(i.nome)}</td><td data-rotulo="Saldo">${E(textoSaldo(i, num))}</td><td data-rotulo="Mínimo">${num(i.minimo)}</td>
      <td data-rotulo="Por local">${i.por_local.filter((l) => l.quantidade).map((l) => `${E(nomeLocal(l.local_id))}: ${num(l.quantidade)}`).join("<br>") || "—"}</td>
      ${valores ? `<td data-rotulo="Custo médio">${i.custo_medio == null ? '<span class="est-tag est-tag-warn">sem custo</span>' : fmtMoeda(i.custo_medio)}${i.custo_pendente ? ' <span class="est-tag est-tag-warn">pendente</span>' : ""}</td><td data-rotulo="Valor">${i.valor == null ? "—" : fmtMoeda(i.valor)}</td>` : ""}</tr>`).join("")}
  </tbody></table></div>`;
}
function pintarSaldos() {
  const b = normal(st.busca);
  const itens = st.saldos.itens.filter((i) => !b || normal(i.nome).includes(b));
  conteudo().innerHTML = `<header class="c2-cab"><div><h1 class="c2-h1">Saldos</h1><p class="c2-dado-sec">Saldo por insumo e por local. "Não inventariado" ≠ zero.</p></div>
    <button type="button" class="c2-btn c2-btn-sec c2-btn-p" data-imprimir>Imprimir</button></header>
    <label class="c2-campo c2-campo-larga"><span class="c2-sr">Buscar</span><input type="search" data-busca value="${E(st.busca)}" placeholder="Buscar insumo" autocomplete="off" /></label>
    ${tabelaSaldos(itens)}`;
}

// ------------------------------------------------------------------ movimentações
async function pintarMovs() {
  const c = conteudo();
  c.innerHTML = esqueleto();
  try { st.movs = await api.estMovimentacoes(st.filtroMov); } catch (e) { c.innerHTML = `<p class="c2-aviso c2-aviso-bad">${E(e.message)}</p>`; return; }
  const f = st.filtroMov;
  const estorna = pode("estoque.aprovar");
  c.innerHTML = `<header class="c2-cab"><div><h1 class="c2-h1">Movimentações</h1><p class="c2-dado-sec">O razão é imutável: correções entram como estorno, com justificativa.</p></div></header>
    <form data-form="filtro-mov" class="est-filtros">
      <label class="c2-campo"><span>Insumo</span><select name="insumo"><option value="">Todos</option>${st.saldos.itens.map((i) => `<option value="${E(i.insumo_id)}" ${f.insumo === i.insumo_id ? "selected" : ""}>${E(i.nome)}</option>`).join("")}</select></label>
      <label class="c2-campo"><span>Tipo</span><select name="tipo"><option value="">Todos</option>${Object.entries(ROTULO_TIPO).map(([k, v]) => `<option value="${k}" ${f.tipo === k ? "selected" : ""}>${E(v)}</option>`).join("")}</select></label>
      <label class="c2-campo"><span>De</span><input type="date" name="de" value="${E(f.de ?? "")}" /></label>
      <label class="c2-campo"><span>Até</span><input type="date" name="ate" value="${E(f.ate ?? "")}" /></label>
      <button class="c2-btn c2-btn-sec c2-btn-p" type="submit">Filtrar</button></form>
    ${st.movs.itens.length ? `<div class="c2-tabela-envolve"><table class="c2-tabela est-tabela"><thead><tr><th>#</th><th>Data</th><th>Tipo</th><th>Insumo</th><th>Local</th><th>Qtd.</th><th>Saldo após</th>${"custo_total" in st.movs.itens[0] ? "<th>Custo</th>" : ""}<th>Responsável</th><th></th></tr></thead><tbody>
      ${st.movs.itens.map((m) => `<tr class="${m.estornada ? "est-estornada" : ""}"><td data-rotulo="#">${m.seq}</td><td data-rotulo="Data">${E(fmtDataHora(m.data_evento))}</td><td data-rotulo="Tipo">${E(ROTULO_TIPO[m.tipo] ?? m.tipo)}${m.justificativa ? `<br><small>${E(m.justificativa)}</small>` : ""}</td>
        <td data-rotulo="Insumo">${E(nomeInsumo(m.insumo_id))}</td><td data-rotulo="Local">${E(nomeLocal(m.local_id))}</td><td data-rotulo="Quantidade">${num(m.quantidade)} ${E(m.unidade_medida ?? "")}${m.unidade_informada && m.unidade_informada !== m.unidade_medida ? `<br><small>(${num(m.quantidade_informada)} ${E(m.unidade_informada)})</small>` : ""}</td>
        <td data-rotulo="Saldo após">${num(m.saldo_apos)}</td>${"custo_total" in m ? `<td data-rotulo="Custo">${m.custo_total == null ? "—" : fmtMoeda(m.custo_total)}</td>` : ""}<td data-rotulo="Responsável">${E(m.responsavel_nome ?? "—")}</td>
        <td>${m.estornada ? '<span class="est-tag">estornado</span>' : estorna && !m.estorno_de && !m.tipo.startsWith("transferencia") && !m.tipo.startsWith("inventario") ? `<button type="button" class="c2-btn c2-btn-sec c2-btn-p" data-estornar="${E(m.id)}">Estornar</button>` : ""}</td></tr>`).join("")}
    </tbody></table></div>` : `<p class="c2-dado-sec">Nenhuma movimentação no filtro.</p>`}`;
}

// ------------------------------------------------------------------ entradas / perdas / transferência
function opcoesInsumo() { return st.saldos.itens.map((i) => `<option value="${E(i.insumo_id)}" data-un="${E(i.unidade)}">${E(i.nome)} (${E(i.unidade)})</option>`).join(""); }
function opcoesLocal() { return st.resumo.locais.filter((l) => l.ativo).map((l) => `<option value="${E(l.id)}">${E(l.nome)}</option>`).join(""); }
const opcoesUn = (sel = "") => `<option value="">unidade do insumo</option>${UNIDADES.map((u) => `<option ${u === sel ? "selected" : ""}>${u}</option>`).join("")}`;

// ---- recebimento: vários insumos num mesmo recebimento. Fornecedor → Insumos → Quantidades → Custos → Documento → Revisão → Confirmação.
// Cada linha vira UM lançamento com chave própria e estável (`<recebimento>.<n>`): se a conexão cair no meio, o reenvio
// manda de novo só o que faltou e o servidor devolve o mesmo lançamento para o que já tinha entrado (sem duplicar).
export const MOTIVOS_SAIDA = Object.freeze([
  { id: "consumo_interno", rotulo: "Consumo interno", tipo: "consumo_interno" },
  { id: "desperdicio", rotulo: "Desperdício", tipo: "perda" },
  { id: "avaria", rotulo: "Avaria", tipo: "perda" },
  { id: "vencimento", rotulo: "Vencimento", tipo: "vencimento" },
  { id: "consumo_equipe", rotulo: "Consumo da equipe", tipo: "consumo_interno" },
  { id: "teste", rotulo: "Teste operacional", tipo: "consumo_interno" },
  { id: "outra", rotulo: "Outra retirada", tipo: "perda", detalheObrigatorio: true },
]);
/** Motivo → tipo do razão + justificativa (o motivo sempre vai escrito; "outra" exige o detalhe). */
export function saidaDoMotivo(motivoId, detalhe) {
  const m = MOTIVOS_SAIDA.find((x) => x.id === motivoId);
  if (!m) throw new Error("Escolha o motivo da saída.");
  const d = String(detalhe ?? "").trim();
  if (m.detalheObrigatorio && d.length < 3) throw new Error("Descreva a retirada (mínimo 3 letras).");
  return { tipo: m.tipo, justificativa: d ? `${m.rotulo}: ${d}`.slice(0, 300) : m.rotulo };
}
const recebNovo = () => ({ chave: novaChave("receb"), tipo: "entrada_fornecedor", fornecedor_id: "", documento: "", data_evento: "", local_id: "", itens: [{ insumo_id: "", quantidade: "", unidade: "", custo_unitario: "" }], etapa: "editar" });
function recebAtual() { return (st.receb ??= lerRascunho("receb") ?? recebNovo()); }
function guardarReceb() { gravarRascunho("receb", st.receb); }
function lerFormReceb(f) {
  const r = recebAtual();
  for (const k of ["tipo", "fornecedor_id", "documento", "data_evento", "local_id"]) { const x = f.querySelector(`[name="${k}"]`); if (x) r[k] = x.value; }
  r.itens = [...f.querySelectorAll(".est-receb-item")].map((li, n) => ({ ...(r.itens[n] ?? {}),
    insumo_id: li.querySelector("[name=insumo_id]").value, quantidade: li.querySelector("[name=quantidade]").value.trim(),
    unidade: li.querySelector("[name=unidade]").value, custo_unitario: li.querySelector("[name=custo_unitario]")?.value.trim() ?? "" }));
  guardarReceb();
  return r;
}
const nomeForn = (forn, id) => forn.find((f) => f.id === id)?.nome ?? "—";
const custoNum = (v) => { const n = Number(String(v ?? "").replace(/\./g, "").replace(",", ".")); return String(v ?? "").trim() && Number.isFinite(n) ? n : null; };

async function pintarLancamento(modo) {
  const c = conteudo();
  if (modo === "entrada") {
    let forn = [];
    try { forn = await api.estFornecedores(); } catch { /* lista opcional */ }
    st.fornecedores = forn;
    return pintarRecebimento();
  }
  const ajuste = pode("estoque.aprovar");
  const m = st.motivo ?? "consumo_interno";
  c.innerHTML = `<header class="c2-cab"><div><h1 class="c2-h1">Saídas e perdas</h1><p class="c2-dado-sec">Valorizadas pelo custo médio. O saldo nunca fica negativo; correção é por estorno (gestão).</p></div></header>
    <form data-form="saida" class="est-form est-folha">
      <fieldset class="est-motivos"><legend>Motivo</legend>${MOTIVOS_SAIDA.map((x) => `<label class="est-motivo"><input type="radio" name="motivo" value="${x.id}" ${x.id === m ? "checked" : ""} /><span>${E(x.rotulo)}</span></label>`).join("")}</fieldset>
      <label class="c2-campo"><span>Insumo</span><select name="insumo_id" required><option value="">Escolha</option>${opcoesInsumo()}</select></label>
      <div class="est-par"><label class="c2-campo"><span>Quantidade</span><input name="quantidade" inputmode="decimal" enterkeyhint="done" required autocomplete="off" /></label>
        <label class="c2-campo"><span>Unidade</span><select name="unidade">${opcoesUn()}</select></label></div>
      <label class="c2-campo"><span>Local</span><select name="local_id" required>${opcoesLocal()}</select></label>
      <label class="c2-campo c2-campo-larga"><span>Detalhe${m === "outra" ? " (obrigatório)" : " (opcional)"}</span><input name="detalhe" maxlength="250" autocomplete="off" placeholder="ex.: caixa amassada na entrega" /></label>
      <div class="est-barra-acao"><button class="c2-btn est-btn-grande" type="submit">Registrar saída</button></div></form>
    ${ajuste ? `<details class="est-ajuste"><summary>Ajuste manual (gestão)</summary>
    <form data-form="lancar" class="est-form est-grade"><input type="hidden" name="tipo" value="ajuste_manual" />
      <label class="c2-campo"><span>Insumo</span><select name="insumo_id" required>${opcoesInsumo()}</select></label>
      <label class="c2-campo"><span>Local</span><select name="local_id" required>${opcoesLocal()}</select></label>
      <label class="c2-campo"><span>Quantidade (+ ou −)</span><input name="quantidade" inputmode="decimal" required /></label>
      <label class="c2-campo"><span>Unidade</span><select name="unidade">${opcoesUn()}</select></label>
      <label class="c2-campo c2-campo-larga"><span>Justificativa</span><input name="justificativa" required minlength="3" maxlength="300" /></label>
      <div class="est-acoes"><button class="c2-btn" type="submit">Registrar ajuste</button></div></form></details>` : ""}`;
}

function pintarRecebimento() {
  const c = conteudo(); const r = recebAtual(); const forn = st.fornecedores ?? [];
  const comCusto = pode("cmv.ver");
  const locais = st.resumo.locais.filter((l) => l.ativo);
  if (!r.local_id && locais[0]) r.local_id = locais[0].id;
  if (r.etapa === "revisar") {
    const total = r.itens.reduce((a, i) => a + (custoNum(i.custo_unitario) ?? 0) * (custoNum(i.quantidade) ?? 0), 0);
    const faltam = r.itens.filter((i) => i.estado !== "ok").length;
    c.innerHTML = `<header class="c2-cab"><div><h1 class="c2-h1">Revisar recebimento</h1><p class="c2-dado-sec">Confira antes de confirmar. Nada entra no estoque até o servidor responder.</p></div></header>
      <dl class="est-receb-resumo"><div><dt>Fornecedor</dt><dd>${E(nomeForn(forn, r.fornecedor_id))}</dd></div><div><dt>Documento</dt><dd>${E(r.documento || "—")}</dd></div>
        <div><dt>Local</dt><dd>${E(nomeLocal(r.local_id))}</dd></div><div><dt>Itens</dt><dd>${r.itens.length}</dd></div>${comCusto && total ? `<div><dt>Total informado</dt><dd>${fmtMoeda(total)}</dd></div>` : ""}</dl>
      <ul class="est-receb-lista">${r.itens.map((i) => `<li class="est-receb-rev est-receb-${i.estado ?? "novo"}"><span class="est-item-nome">${E(nomeInsumo(i.insumo_id))}</span>
        <span>${E(i.quantidade)} ${E(i.unidade || st.saldos.itens.find((x) => x.insumo_id === i.insumo_id)?.unidade || "")}${comCusto && custoNum(i.custo_unitario) != null ? ` · ${fmtMoeda(custoNum(i.custo_unitario))}/un` : ""}</span>
        <span class="est-tag ${i.estado === "ok" ? "est-tag-contado" : i.estado === "erro" ? "est-tag-warn" : ""}">${i.estado === "ok" ? "registrado" : i.estado === "erro" ? E(i.msg ?? "não enviado") : "a enviar"}</span></li>`).join("")}</ul>
      <div class="est-barra-acao">${faltam === r.itens.length ? `<button type="button" class="c2-btn c2-btn-sec" data-receb-voltar>Voltar e editar</button>` : ""}
        <button type="button" class="c2-btn est-btn-grande" data-receb-confirmar>${faltam === r.itens.length ? "Confirmar recebimento" : `Reenviar ${faltam} pendente(s)`}</button></div>`;
    return;
  }
  c.innerHTML = `<header class="c2-cab"><div><h1 class="c2-h1">Receber mercadoria</h1><p class="c2-dado-sec">Vários insumos no mesmo recebimento. O rascunho fica neste aparelho até você confirmar.</p></div>
      <button type="button" class="c2-btn c2-btn-sec c2-btn-p" data-receb-limpar>Novo recebimento</button></header>
    <form data-form="receb" class="est-form est-folha">
      <div class="est-par"><label class="c2-campo"><span>Fornecedor</span><select name="fornecedor_id"><option value="">Sem fornecedor</option>${forn.map((f) => `<option value="${E(f.id)}" ${f.id === r.fornecedor_id ? "selected" : ""}>${E(f.nome)}</option>`).join("")}</select></label>
        <label class="c2-campo"><span>Tipo</span><select name="tipo"><option value="entrada_fornecedor" ${r.tipo === "entrada_fornecedor" ? "selected" : ""}>Compra</option><option value="entrada_manual" ${r.tipo === "entrada_manual" ? "selected" : ""}>Avulsa</option></select></label></div>
      <h2 class="est-grupo">Insumos recebidos</h2>
      <ol class="est-receb-lista">${r.itens.map((i, n) => `<li class="est-receb-item">
        <label class="c2-campo"><span>Insumo ${n + 1}</span><select name="insumo_id" required><option value="">Escolha</option>${st.saldos.itens.map((x) => `<option value="${E(x.insumo_id)}" ${x.insumo_id === i.insumo_id ? "selected" : ""}>${E(x.nome)} (${E(x.unidade)})</option>`).join("")}</select></label>
        <div class="est-par${comCusto ? " est-trio" : ""}"><label class="c2-campo"><span>Quantidade</span><input name="quantidade" inputmode="decimal" enterkeyhint="next" required autocomplete="off" value="${E(i.quantidade)}" /></label>
          <label class="c2-campo"><span>Unidade</span><select name="unidade">${opcoesUn(i.unidade)}</select></label>
          ${comCusto ? `<label class="c2-campo"><span>Custo/un. (R$)</span><input name="custo_unitario" inputmode="decimal" autocomplete="off" placeholder="opcional" value="${E(i.custo_unitario)}" /></label>` : ""}</div>
        ${r.itens.length > 1 ? `<button type="button" class="est-remover" data-receb-remover="${n}" aria-label="Remover insumo ${n + 1}">Remover</button>` : ""}</li>`).join("")}</ol>
      <button type="button" class="c2-btn c2-btn-sec est-btn-grande" data-receb-add>+ Adicionar insumo</button>
      <h2 class="est-grupo">Documento</h2>
      <div class="est-par"><label class="c2-campo"><span>Nota / documento</span><input name="documento" maxlength="120" autocomplete="off" value="${E(r.documento)}" /></label>
        <label class="c2-campo"><span>Recebido em</span><input type="datetime-local" name="data_evento" value="${E(r.data_evento)}" /></label></div>
      <label class="c2-campo"><span>Guardar em</span><select name="local_id" required>${locais.map((l) => `<option value="${E(l.id)}" ${l.id === r.local_id ? "selected" : ""}>${E(l.nome)}</option>`).join("")}</select></label>
      <div class="est-barra-acao"><button class="c2-btn est-btn-grande" type="submit">Revisar recebimento</button></div></form>
    ${locais.length > 1 ? formTransferencia() : ""}`;
}

async function confirmarRecebimento() {
  const r = recebAtual();
  if (st.ocupado) return;
  st.ocupado = true;
  const base = { tipo: r.tipo, local_id: r.local_id, fornecedor_id: r.fornecedor_id || undefined, documento: r.documento || undefined,
    data_evento: r.data_evento ? new Date(r.data_evento).toISOString() : null };
  let caiu = false;
  try {
    for (const [n, i] of r.itens.entries()) {
      if (i.estado === "ok") continue;
      const body = { ...base, insumo_id: i.insumo_id, quantidade: i.quantidade, unidade: i.unidade || undefined, chave: `${r.chave}.${n + 1}` };
      if (custoNum(i.custo_unitario) != null) body.custo_unitario = i.custo_unitario;
      try { await api.estLancar(body); i.estado = "ok"; i.msg = null; }
      catch (e) { i.estado = "erro"; i.msg = falhaDeRede(e) ? "sem conexão" : (e.message ?? "recusado"); if (falhaDeRede(e)) { caiu = true; break; } }
      guardarReceb();
    }
  } finally { st.ocupado = false; guardarReceb(); }
  const pend = r.itens.filter((i) => i.estado !== "ok").length;
  if (!pend) {
    toast(`Recebimento registrado: ${r.itens.length} insumo(s).`);
    st.receb = null; gravarRascunho("receb", null);
    st.saldos = await api.estSaldos().catch(() => st.saldos);
  } else toast(caiu ? "Conexão caiu: o que faltou ficou guardado. Toque em Reenviar." : `${pend} item(ns) recusado(s): veja o motivo na lista.`);
  return pintarRecebimento();
}

const formTransferencia = () => `<details class="est-ajuste"><summary>Transferência entre locais</summary><form data-form="transferir" class="est-form est-grade">
  <label class="c2-campo"><span>Insumo</span><select name="insumo_id" required>${opcoesInsumo()}</select></label>
  <label class="c2-campo"><span>De</span><select name="origem_id" required>${opcoesLocal()}</select></label>
  <label class="c2-campo"><span>Para</span><select name="destino_id" required>${opcoesLocal()}</select></label>
  <label class="c2-campo"><span>Quantidade</span><input name="quantidade" inputmode="decimal" required /></label>
  <label class="c2-campo"><span>Unidade</span><select name="unidade">${opcoesUn()}</select></label>
  <div class="est-acoes"><button class="c2-btn c2-btn-sec" type="submit">Transferir</button></div></form></details>`;

// ------------------------------------------------------------------ inventários
async function pintarInventarios() {
  const c = conteudo();
  c.innerHTML = esqueleto();
  try { st.invs = await api.estInventarios(); } catch (e) { c.innerHTML = `<p class="c2-aviso c2-aviso-bad">${E(e.message)}</p>`; return; }
  const aberto = st.invs.find((i) => ["em_contagem", "em_revisao"].includes(i.status));
  const temInicial = st.invs.some((i) => i.tipo === "inicial" && i.status === "aprovado");
  const podeAbrir = pode("estoque.aprovar") && st.resumo.ativado && !aberto;
  c.innerHTML = `<header class="c2-cab"><div><h1 class="c2-h1">Inventários</h1><p class="c2-dado-sec">Inicial, completo ou parcial (por categoria ou local). Contagem cega por padrão.</p></div></header>
    ${podeAbrir ? `<form data-form="novo-inv" class="est-form est-grade">
      <label class="c2-campo"><span>Tipo</span><select name="tipo">${temInicial ? '<option value="completo">Completo</option><option value="parcial">Parcial</option>' : '<option value="inicial">Inicial</option>'}</select></label>
      <label class="c2-campo"><span>Local (parcial)</span><select name="local"><option value="">Todos</option>${opcoesLocal()}</select></label>
      <label class="c2-campo"><span>Tipo de insumo (parcial)</span><select name="tipo_insumo"><option value="">Todos</option><option value="insumo">Insumo</option><option value="embalagem">Embalagem</option></select></label>
      <label class="est-check"><input type="checkbox" name="cega" checked /> Contagem cega</label>
      <div class="est-acoes"><button class="c2-btn" type="submit">Abrir inventário</button></div></form>` : ""}
    ${st.invs.length ? `<div class="c2-tabela-envolve"><table class="c2-tabela est-tabela"><thead><tr><th>Aberto em</th><th>Tipo</th><th>Situação</th><th>Por</th><th>Aprovado</th><th></th></tr></thead><tbody>
      ${st.invs.map((i) => `<tr><td>${E(fmtDataHora(i.created_at))}</td><td data-rotulo="Tipo">${E(i.tipo)}${i.contagem_cega ? " · cega" : ""}</td><td data-rotulo="Situação">${E(ROTULO_STATUS_INV[i.status] ?? i.status)}</td><td data-rotulo="Por">${E(i.criado_por_nome ?? "—")}</td>
        <td data-rotulo="Aprovado">${i.aprovado_em ? `${E(fmtDataHora(i.aprovado_em))} · ${E(i.aprovado_por_nome ?? "")}` : "—"}</td>
        <td>${pode("estoque.inventariar") ? `<button type="button" class="c2-btn c2-btn-sec c2-btn-p" data-abrir-inv="${E(i.id)}">${["em_contagem", "em_revisao"].includes(i.status) ? "Abrir" : "Ver"}</button>` : ""}</td></tr>`).join("")}
    </tbody></table></div>` : `<p class="c2-dado-sec">Nenhum inventário ainda.</p>`}`;
}

async function abrirInventario(id) {
  const c = conteudo(); c.innerHTML = esqueleto();
  try { st.inv = await api.estInventario(id); } catch (e) { st.inv = null; c.innerHTML = `<p class="c2-aviso c2-aviso-bad">${E(e.message)}</p>`; return; }
  pintarInventario();
}

function pintarInventario() {
  const { inventario: inv, itens, resumo: r } = st.inv;
  const contando = inv.status === "em_contagem";
  const revisao = inv.status === "em_revisao";
  const aprova = pode("estoque.aprovar");
  const b = normal(st.busca);
  const rasc = lerRascunho(`inv-${inv.id}`) ?? {};
  const filtro = FILTROS_INV.find((f) => f.id === st.filtroInv) ?? FILTROS_INV[0];
  const lista = itens.filter((i) => (!b || normal(nomeInsumo(i.insumo_id)).includes(b)) && filtro.ok(i));
  const pendentes = Object.keys(rasc).filter((k) => itens.some((i) => i.id === k));
  // agrupado por local (quando há mais de um), na ordem dos locais
  const locais = [...new Set(lista.map((i) => i.local_id))];
  const grupos = locais.length > 1 ? locais.map((l) => ({ titulo: nomeLocal(l), itens: lista.filter((i) => i.local_id === l) })) : [{ titulo: null, itens: lista }];
  const conta = (f) => itens.filter(f.ok).length;
  conteudo().innerHTML = `<header class="c2-cab"><div><p class="c2-ficha-nat"><button type="button" class="est-voltar" data-voltar>← Inventários</button></p>
      <h1 class="c2-h1">Inventário ${E(inv.tipo)} · ${E(ROTULO_STATUS_INV[inv.status])}</h1>
      ${inv.contagem_cega && contando ? `<p class="c2-dado-sec">Esta é uma contagem cega: o saldo do sistema fica oculto.</p>` : ""}</div>
      <button type="button" class="c2-btn c2-btn-sec c2-btn-p est-so-desktop" data-imprimir>Imprimir folha</button></header>
    <div class="est-fixo">
      <p class="est-progresso" aria-live="polite"><strong>${r.contados + r.zero_confirmado} de ${r.total}</strong> · ${r.contados} contado(s) · ${r.zero_confirmado} zero confirmado · ${r.nao_contados} não contado(s)${r.recontagem ? ` · ${r.recontagem} a recontar` : ""} · ${r.progresso_pct}%</p>
      <div class="c2-barra" aria-hidden="true"><span class="c2-bg-ok" style="width:${r.progresso_pct}%"></span></div>
      <label class="c2-campo c2-campo-larga"><span class="c2-sr">Buscar</span><input type="search" data-busca value="${E(st.busca)}" placeholder="Buscar insumo" autocomplete="off" enterkeyhint="search" /></label>
      <div class="est-chips" role="group" aria-label="Filtrar itens">${FILTROS_INV.map((f) => `<button type="button" class="est-chip" data-filtro-inv="${f.id}" aria-pressed="${f.id === filtro.id}">${E(f.rotulo)} <span>${conta(f)}</span></button>`).join("")}</div>
    </div>
    ${pendentes.length && (contando || itens.some((i) => i.situacao === "recontagem")) ? `<p class="c2-aviso est-pendente-aviso" role="status">${pendentes.length} contagem(ns) digitada(s) e <strong>ainda não confirmada(s)</strong> pelo servidor. <button type="button" class="c2-btn c2-btn-p" data-enviar-pendentes>Enviar agora</button></p>` : ""}
    ${grupos.map((g) => `${g.titulo ? `<h2 class="est-grupo">${E(g.titulo)}</h2>` : ""}<ul class="est-contagem">${g.itens.map((i) => itemContagem(i, inv, contando || i.situacao === "recontagem", rasc[i.id])).join("")}</ul>`).join("")}
    ${lista.length ? "" : `<p class="c2-dado-sec">Nenhum item neste filtro.</p>`}
    <div class="est-acoes est-rodape">
      ${contando && pode("estoque.inventariar") ? `<button type="button" class="c2-btn" data-revisao ${r.contados + r.zero_confirmado === 0 ? "disabled" : ""}>Enviar para revisão</button>` : ""}
      ${revisao && aprova ? `<button type="button" class="c2-btn c2-btn-sec" data-recontar>Pedir recontagem dos marcados</button>
        <label class="c2-campo"><span>Justificativa (se houve movimento)</span><input id="est-just-apr" maxlength="300" /></label>
        <button type="button" class="c2-btn" data-aprovar>Aprovar e aplicar${inv.tipo === "inicial" ? " (o saldo passa a valer)" : ""}</button>` : ""}
      ${(contando || revisao) && aprova ? `<button type="button" class="c2-btn c2-btn-sec" data-cancelar-inv>Cancelar inventário</button>` : ""}
    </div>
    ${r.nao_contados && revisao ? `<p class="c2-aviso">${r.nao_contados} item(ns) não contado(s) ficam <strong>fora</strong> do ajuste${inv.tipo === "inicial" ? " e seguem como não inventariados" : ""}. Não contado não vira zero.</p>` : ""}`;
}

export const FILTROS_INV = Object.freeze([
  { id: "todos", rotulo: "Todos", ok: () => true },
  { id: "nao_contados", rotulo: "Não contados", ok: (i) => i.situacao === "nao_contado" },
  { id: "contados", rotulo: "Contados", ok: (i) => i.situacao === "contado" || i.situacao === "zero_confirmado" },
  { id: "recontar", rotulo: "Recontar", ok: (i) => i.situacao === "recontagem" },
]);

function itemContagem(i, inv, editavel, rasc) {
  const nome = nomeInsumo(i.insumo_id);
  const div = i.divergencia;
  const pendente = !!rasc;
  return `<li class="est-item est-sit-${i.situacao}${pendente ? " est-pendente" : ""}" data-item="${E(i.id)}">
    <div class="est-item-cab"><span class="est-item-nome">${E(nome)}</span>
      <span class="est-tag est-tag-${i.situacao}">${E(ROTULO_SITUACAO[i.situacao])}</span>
      ${pendente ? '<span class="est-tag est-tag-warn">não enviado</span>' : ""}
      ${inv.status === "em_revisao" && pode("estoque.aprovar") ? `<label class="est-check"><input type="checkbox" data-marcar="${E(i.id)}" /> recontar</label>` : ""}</div>
    <div class="est-item-dados">
      ${i.saldo_oculto ? "" : `<span>Sistema: ${num(i.saldo_sistema)} ${E(i.unidade_medida)}</span>`}
      ${i.quantidade_contada != null ? `<span>Contado: ${num(i.quantidade_contada)} ${E(i.unidade_medida)}</span>` : ""}
      ${div != null ? `<span class="${Math.abs(div) > 1e-9 ? "est-alerta" : ""}">Diferença: ${div > 0 ? "+" : ""}${num(div)}</span>` : ""}
      ${i.motivo_recontagem ? `<span class="est-alerta">Recontar: ${E(i.motivo_recontagem)}</span>` : ""}
      ${(i.contagens?.length ?? 0) > 1 ? `<span>${i.contagens.length} contagens registradas</span>` : ""}</div>
    ${editavel && pode("estoque.inventariar") ? `<form data-form="contar" data-item="${E(i.id)}" class="est-conta">
      <button type="button" class="est-passo" data-passo="-1" aria-label="Diminuir ${E(nome)}">−</button>
      <input name="quantidade" inputmode="decimal" enterkeyhint="next" autocomplete="off" aria-label="Quantidade de ${E(nome)}" value="${E(rasc?.q ?? "")}" placeholder="${i.quantidade_contada != null ? E(num(i.quantidade_contada)) : "qtd."}" />
      <button type="button" class="est-passo" data-passo="1" aria-label="Aumentar ${E(nome)}">+</button>
      <select name="unidade" class="est-un" aria-label="Unidade de ${E(nome)}">${opcoesUn(rasc?.u || i.unidade_medida)}</select>
      <button class="c2-btn est-ok" type="submit" aria-label="Salvar contagem de ${E(nome)}">Salvar</button>
      <button class="c2-btn c2-btn-sec est-zero" type="button" data-zero="${E(i.id)}" aria-label="Zero confirmado: ${E(nome)} não existe no estoque">Zero</button>
      ${inv.tipo === "inicial" && "custo_unitario" in i ? `<details class="est-custo"><summary>Custo (opcional)</summary><label class="c2-campo"><span>Custo unit. (R$)</span><input name="custo_unitario" inputmode="decimal" placeholder="opcional" /></label></details>` : ""}
    </form>` : ""}
  </li>`;
}

/** Guarda o que foi digitado na contagem até o servidor confirmar. */
function rascunharContagem(form) {
  if (!st.inv || !form?.dataset.item) return;
  const nome = `inv-${st.inv.inventario.id}`;
  const r = lerRascunho(nome) ?? {};
  const q = form.querySelector("[name=quantidade]")?.value?.trim();
  if (q) r[form.dataset.item] = { q, u: form.querySelector("[name=unidade]")?.value || "" }; else delete r[form.dataset.item];
  gravarRascunho(nome, Object.keys(r).length ? r : null);
}
function limparRascunhoItem(itemId) {
  if (!st.inv) return;
  const nome = `inv-${st.inv.inventario.id}`;
  const r = lerRascunho(nome) ?? {}; delete r[itemId];
  gravarRascunho(nome, Object.keys(r).length ? r : null);
}

/** Envia UMA contagem; só tira do rascunho quando o servidor confirma. */
async function enviarContagem(itemId, body) {
  const invId = st.inv.inventario.id;
  try {
    const r = await api.estContar(invId, itemId, body);
    limparRascunhoItem(itemId);
    const it = st.inv.itens.find((i) => i.id === itemId);
    Object.assign(it, { situacao: r.situacao, quantidade_contada: r.quantidade_contada });
    st.inv.resumo = recontarResumo(st.inv.itens);
    return true;
  } catch (e) {
    toast(falhaDeRede(e) ? "Sem conexão: a contagem ficou guardada neste aparelho e NÃO foi enviada. Tente de novo." : (e.message ?? "Não foi possível salvar."));
    return false;
  }
}

// ------------------------------------------------------------------ fechamento (E2)
async function pintarFechamento() {
  const c = conteudo(); c.innerHTML = esqueleto();
  try { st.fech = await api.estFechamentos(); } catch (e) { c.innerHTML = `<p class="c2-aviso c2-aviso-bad">${E(e.message)}</p>`; return; }
  const hoje = new Date(); const ini = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1); const fim = new Date(hoje.getFullYear(), hoje.getMonth(), 0);
  const iso = (d) => d.toISOString().slice(0, 10);
  const prev = st.cmv;
  c.innerHTML = `<header class="c2-cab"><div><h1 class="c2-h1">Fechamento — CMV real</h1>
      <p class="c2-dado-sec">CMV real = estoque inicial + compras + outras entradas − estoque final. Não altera a DRE nem o Financeiro: é o registro auditável do período.</p></div></header>
    <form data-form="cmv" class="est-form est-grade">
      <label class="c2-campo"><span>De</span><input type="date" name="inicio" value="${E(prev?.periodo_inicio ?? iso(ini))}" required /></label>
      <label class="c2-campo"><span>Até</span><input type="date" name="fim" value="${E(prev?.periodo_fim ?? iso(fim))}" required /></label>
      <div class="est-acoes"><button class="c2-btn c2-btn-sec" type="submit">Calcular prévia</button></div></form>
    ${prev ? `<dl class="est-kpis est-cmv">
      <div><dt>Estoque inicial</dt><dd>${fmtMoeda(prev.estoque_inicial_valor)}</dd></div><div><dt>Compras</dt><dd>${fmtMoeda(prev.compras_valor)}</dd></div>
      <div><dt>Outras entradas</dt><dd>${fmtMoeda(prev.outras_entradas_valor)}</dd></div><div><dt>Estoque final</dt><dd>${fmtMoeda(prev.estoque_final_valor)}</dd></div>
      <div><dt>CMV real</dt><dd><strong>${fmtMoeda(prev.cmv_real)}</strong></dd></div>
      <div><dt>Perdas (dentro do CMV)</dt><dd>${fmtMoeda(prev.perdas_valor)}</dd></div>
      <div><dt>Diferença de conferência</dt><dd class="${Math.abs(Number(prev.diferenca_conferencia ?? 0)) > 0.01 ? "est-alerta" : ""}">${fmtMoeda(prev.diferenca_conferencia)}</dd></div></dl>
      ${prev.incompleto ? `<p class="c2-aviso">Prévia incompleta: ${E((prev.motivos_incompleto ?? []).join("; "))}.</p>` : ""}
      ${pode("estoque.aprovar") ? `<button type="button" class="c2-btn" data-fechar>Fechar o período (imutável)</button>` : ""}` : ""}
    <h2 class="c2-h2">Períodos fechados</h2>
    ${st.fech.length ? `<div class="c2-tabela-envolve"><table class="c2-tabela est-tabela"><thead><tr><th>Período</th><th>CMV real</th><th>Compras</th><th>Perdas</th><th>Situação</th><th>Fechado por</th></tr></thead><tbody>
      ${st.fech.map((f) => `<tr><td>${E(f.periodo_inicio)} a ${E(f.periodo_fim)}</td><td>${fmtMoeda(f.cmv_real)}</td><td>${fmtMoeda(f.compras_valor)}</td><td>${fmtMoeda(f.perdas_valor)}</td>
        <td>${f.incompleto ? '<span class="est-tag est-tag-warn">incompleto</span>' : "completo"}</td><td>${E(f.fechado_por_nome ?? "—")} · ${E(fmtDataHora(f.fechado_em))}</td></tr>`).join("")}
    </tbody></table></div>` : `<p class="c2-dado-sec">Nenhum período fechado.</p>`}`;
}

// ------------------------------------------------------------------ configurações
function pintarConfig() {
  const r = st.resumo;
  if (!r.ativado) { st.aba = "visao"; return pintarVisao(); }
  conteudo().innerHTML = `<header class="c2-cab"><div><h1 class="c2-h1">Configurações do estoque</h1>
      <p class="c2-dado-sec">Saldo negativo: <strong>${r.permite_negativo ? "permitido" : "bloqueado"}</strong>. Baixa por vendas: <strong>desligada</strong> (não configurável nesta fase).</p></div></header>
    <h2 class="c2-h2">Locais de armazenamento</h2>
    <ul class="est-locais">${r.locais.map((l) => `<li><form data-form="local" data-local="${E(l.id)}" class="est-grade">
      <label class="c2-campo"><span>Nome</span><input name="nome" value="${E(l.nome)}" maxlength="80" required /></label>
      <label class="c2-campo"><span>Tipo</span><select name="tipo">${["seco", "refrigerado", "congelado", "producao", "outro"].map((t) => `<option ${t === l.tipo ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <label class="est-check"><input type="checkbox" name="ativo" ${l.ativo ? "checked" : ""} /> ativo</label>
      <button class="c2-btn c2-btn-sec c2-btn-p" type="submit">Salvar</button></form></li>`).join("")}</ul>
    <form data-form="local" class="est-grade"><label class="c2-campo"><span>Novo local</span><input name="nome" maxlength="80" required /></label>
      <label class="c2-campo"><span>Tipo</span><select name="tipo">${["seco", "refrigerado", "congelado", "producao", "outro"].map((t) => `<option>${t}</option>`).join("")}</select></label>
      <button class="c2-btn c2-btn-p" type="submit">Adicionar</button></form>`;
}

// ------------------------------------------------------------------ eventos
async function executar(fn, ok) {
  if (st.ocupado) return;
  st.ocupado = true;
  try { const r = await fn(); if (ok) toast(ok); return r; } catch (e) { toast(e.message ?? "Não foi possível concluir."); throw e; } finally { st.ocupado = false; }
}

async function aoClicar(ev) {
  const t = ev.target.closest("button"); if (!t) return;
  if (t.hasAttribute("data-mais")) { const m = t.parentElement.querySelector(".est-mais"); m.hidden = !m.hidden; t.setAttribute("aria-expanded", String(!m.hidden)); return; }
  if (t.dataset.aba) { window.scrollTo?.({ top: 0 }); st.aba = t.dataset.aba; st.inv = null; st.busca = ""; return pintar(); }
  if (t.dataset.abrirInv) { st.aba = "inventarios"; pintarNav(); st.busca = ""; return abrirInventario(t.dataset.abrirInv); }
  if (t.hasAttribute("data-voltar")) { st.inv = null; st.busca = ""; await recarregar(); return; }
  if (t.hasAttribute("data-imprimir")) return window.print();
  if (t.hasAttribute("data-add-local")) { el("#est-locais-lista").insertAdjacentHTML("beforeend", linhaLocal()); return; }
  if (t.hasAttribute("data-ir-inicial")) {
    await executar(() => api.estCriarInventario({ tipo: "inicial", contagem_cega: true }), "Inventário inicial aberto.").catch(() => null);
    await recarregar(); if (st.resumo?.inventario_aberto) return abrirInventario(st.resumo.inventario_aberto.id);
    return;
  }
  if (t.hasAttribute("data-conciliar")) {
    const r = await executar(() => api.estConciliar()).catch(() => null); if (!r) return;
    el("#est-conc").textContent = r.consistente ? "Razão e saldos conferem." : `${r.divergencias.length} divergência(s): verifique com o suporte.`;
    return;
  }
  if (t.dataset.estornar) {
    // sem diálogos nativos do navegador: o motivo é pedido num campo na própria linha
    const linha = t.closest("td");
    linha.innerHTML = `<form data-form="estorno" data-mov="${E(t.dataset.estornar)}" class="est-inline"><input name="justificativa" placeholder="Motivo do estorno" minlength="3" required /><button class="c2-btn c2-btn-p" type="submit">Confirmar</button></form>`;
    linha.querySelector("input").focus();
    return;
  }
  // recebimento
  const fr = t.closest('form[data-form="receb"]'); if (fr) lerFormReceb(fr);
  if (t.hasAttribute("data-receb-add")) { recebAtual().itens.push({ insumo_id: "", quantidade: "", unidade: "", custo_unitario: "" }); guardarReceb(); pintarRecebimento();
    const ult = [...document.querySelectorAll(".est-receb-item select[name=insumo_id]")].pop(); ult?.focus(); ult?.scrollIntoView({ block: "center" }); return; }
  if (t.dataset.recebRemover != null) { recebAtual().itens.splice(Number(t.dataset.recebRemover), 1); guardarReceb(); return pintarRecebimento(); }
  if (t.hasAttribute("data-receb-voltar")) { recebAtual().etapa = "editar"; guardarReceb(); return pintarRecebimento(); }
  if (t.hasAttribute("data-receb-confirmar")) return confirmarRecebimento();
  if (t.hasAttribute("data-receb-limpar")) {
    const r = recebAtual(); if (r.itens.some((i) => i.estado === "ok")) return toast("Parte deste recebimento já foi registrada: termine o reenvio.");
    st.receb = recebNovo(); guardarReceb(); return pintarRecebimento();
  }
  if (t.dataset.filtroInv) { st.filtroInv = t.dataset.filtroInv; return pintarInventario(); }
  if (t.dataset.passo) {
    const f = t.closest("form"); const campo = f?.querySelector("[name=quantidade]"); if (!campo) return;
    campo.value = passoQuantidade(campo.value || campo.placeholder.replace(/[^\d,.-]/g, ""), Number(t.dataset.passo));
    rascunharContagem(f); return;
  }
  const inv = st.inv?.inventario;
  if (t.hasAttribute("data-enviar-pendentes") && inv) {
    const rasc = lerRascunho(`inv-${inv.id}`) ?? {};
    if (st.ocupado) return;
    st.ocupado = true;
    let ok = 0;
    try {
      for (const [itemId, v] of Object.entries(rasc)) {
        if (!st.inv.itens.some((i) => i.id === itemId)) continue;
        if (!(await enviarContagem(itemId, { quantidade: v.q, unidade: v.u || null }))) break; // para no primeiro erro: o resto segue guardado
        ok += 1;
      }
    } finally { st.ocupado = false; }
    if (ok) toast(`${ok} contagem(ns) confirmada(s) pelo servidor.`);
    return pintarInventario();
  }
  if (t.dataset.zero && inv) {
    const r = await executar(() => api.estContar(inv.id, t.dataset.zero, { zero_confirmado: true }), "Zero confirmado.").catch(() => null);
    if (r) limparRascunhoItem(t.dataset.zero);
    return abrirInventario(inv.id);
  }
  if (t.hasAttribute("data-revisao") && inv) {
    await executar(() => api.estEnviarRevisao(inv.id, inv.versao), "Enviado para revisão.").catch(() => null);
    return abrirInventario(inv.id);
  }
  if (t.hasAttribute("data-recontar") && inv) {
    const itens = [...document.querySelectorAll("[data-marcar]:checked")].map((x) => x.dataset.marcar);
    if (!itens.length) return toast("Marque os itens para recontar.");
    await executar(() => api.estRecontagem(inv.id, itens, "Divergência na revisão"), "Recontagem pedida.").catch(() => null);
    return abrirInventario(inv.id);
  }
  if (t.hasAttribute("data-aprovar") && inv) {
    const justificativa = el("#est-just-apr")?.value?.trim() || null;
    try {
      await executar(() => api.estAprovar(inv.id, { versao: inv.versao, confirmar_movimentados: !!justificativa, justificativa }), "Inventário aprovado e aplicado.");
    } catch (e) {
      if ((e.codigo ?? e.details?.codigo) === "INVENTARIO_SALDO_MUDOU" || /movimento durante/.test(e.message ?? "")) el("#est-just-apr")?.focus();
      return;
    }
    gravarRascunho(`inv-${inv.id}`, null); st.inv = null; st.aba = "visao"; await recarregar(); return;
  }
  if (t.hasAttribute("data-cancelar-inv") && inv) {
    const motivo = el("#est-just-apr")?.value?.trim() || "Cancelado pela gestão";
    const ok = await executar(() => api.estCancelarInventario(inv.id, motivo), "Inventário cancelado.").catch(() => null);
    if (ok) gravarRascunho(`inv-${inv.id}`, null);
    st.inv = null; await recarregar(); return;
  }
  if (t.hasAttribute("data-fechar") && st.cmv) {
    await executar(() => api.estFechar({ inicio: st.cmv.periodo_inicio, fim: st.cmv.periodo_fim, chave: chave("fechar") }), "Período fechado.").catch(() => null);
    girarChave("fechar"); st.cmv = null; return pintarFechamento();
  }
}

function dadosForm(f) { return Object.fromEntries(new FormData(f).entries()); }

async function aoEnviar(ev) {
  const f = ev.target.closest("form[data-form]"); if (!f) return;
  ev.preventDefault();
  const d = dadosForm(f);
  const tipo = f.dataset.form;
  if (tipo === "ativar") {
    const nomes = [...f.querySelectorAll('[name="local_nome"]')].map((x) => x.value.trim());
    const tipos = [...f.querySelectorAll('[name="local_tipo"]')].map((x) => x.value);
    const locais = nomes.map((nome, i) => ({ nome, tipo: tipos[i] })).filter((l) => l.nome);
    await executar(() => api.estAtivar(locais), "Estoque ativado.").catch(() => null);
    return recarregar();
  }
  if (tipo === "lancar") {
    const body = { ...d, data_evento: d.data_evento ? new Date(d.data_evento).toISOString() : null, chave: chave(`lancar-${st.aba}`) };
    for (const k of ["custo_unitario", "fornecedor_id", "documento", "unidade", "justificativa"]) if (body[k] === "") delete body[k];
    const r = await executar(() => api.estLancar(body), "Lançamento registrado.").catch(() => null);
    if (r) { girarChave(`lancar-${st.aba}`); f.reset(); st.saldos = await api.estSaldos().catch(() => st.saldos); }
    return;
  }
  if (tipo === "transferir") {
    const r = await executar(() => api.estTransferir({ ...d, unidade: d.unidade || null, chave: chave("transferir") }), "Transferência registrada.").catch(() => null);
    if (r) { girarChave("transferir"); f.reset(); st.saldos = await api.estSaldos().catch(() => st.saldos); }
    return;
  }
  if (tipo === "estorno") {
    const r = await executar(() => api.estEstornar(f.dataset.mov, { justificativa: d.justificativa, chave: chave(`estorno-${f.dataset.mov}`) }), "Lançamento estornado.").catch(() => null);
    if (r) { girarChave(`estorno-${f.dataset.mov}`); st.saldos = await api.estSaldos().catch(() => st.saldos); return pintarMovs(); }
    return;
  }
  if (tipo === "receb") {
    const r = lerFormReceb(f);
    const ruim = r.itens.findIndex((i) => !i.insumo_id || !(custoNum(i.quantidade) > 0));
    if (ruim >= 0) { toast(`Insumo ${ruim + 1}: escolha o insumo e uma quantidade maior que zero.`); f.querySelectorAll(".est-receb-item")[ruim]?.querySelector(r.itens[ruim].insumo_id ? "[name=quantidade]" : "[name=insumo_id]")?.focus(); return; }
    if (!r.local_id) return toast("Escolha onde guardar.");
    r.etapa = "revisar"; guardarReceb(); pintarRecebimento(); conteudo()?.scrollIntoView({ block: "start" }); return;
  }
  if (tipo === "saida") {
    let s;
    try { s = saidaDoMotivo(d.motivo, d.detalhe); } catch (e) { toast(e.message); f.querySelector("[name=detalhe]")?.focus(); return; }
    const body = { tipo: s.tipo, justificativa: s.justificativa, insumo_id: d.insumo_id, local_id: d.local_id, quantidade: d.quantidade, unidade: d.unidade || undefined, chave: chave("saida") };
    const r = await executar(() => api.estLancar(body), "Saída registrada.").catch((e) => { if (falhaDeRede(e)) toast("Sem conexão: a saída NÃO foi registrada. Toque de novo quando voltar (não duplica)."); return null; });
    if (r) { girarChave("saida"); st.motivo = d.motivo; f.querySelector("[name=quantidade]").value = ""; f.querySelector("[name=detalhe]").value = ""; st.saldos = await api.estSaldos().catch(() => st.saldos); }
    return;
  }
  if (tipo === "filtro-mov") { st.filtroMov = Object.fromEntries(Object.entries(d).filter(([, v]) => v)); return pintarMovs(); }
  if (tipo === "novo-inv") {
    const escopo = {};
    if (d.local) escopo.locais = [d.local];
    if (d.tipo_insumo) escopo.tipos = [d.tipo_insumo];
    const r = await executar(() => api.estCriarInventario({ tipo: d.tipo, escopo, contagem_cega: !!d.cega }), "Inventário aberto.").catch(() => null);
    if (r?.id) { st.resumo = await api.estResumo().catch(() => st.resumo); return abrirInventario(r.id); }
    return;
  }
  if (tipo === "contar" && st.inv) {
    if (!String(d.quantidade ?? "").trim()) { f.querySelector("[name=quantidade]")?.focus(); return toast("Digite a quantidade ou use Zero."); }
    const body = { quantidade: d.quantidade, unidade: d.unidade || null };
    if (d.custo_unitario) body.custo_unitario = d.custo_unitario;
    rascunharContagem(f);
    if (st.ocupado) return;
    st.ocupado = true;
    const ok = await enviarContagem(f.dataset.item, body).finally(() => { st.ocupado = false; });
    pintarInventario();
    // foco no próximo item ainda não contado (contagem rápida no celular): sem modal, sem rolar à mão
    const alvo = ok ? document.querySelector(".est-sit-nao_contado:not(.est-pendente) input[name=quantidade], .est-sit-recontagem input[name=quantidade]")
      : document.querySelector(`.est-item[data-item="${f.dataset.item}"] input[name=quantidade]`);
    alvo?.focus({ preventScroll: true }); alvo?.scrollIntoView({ block: "center", behavior: "smooth" });
    return;
  }
  if (tipo === "cmv") { st.cmv = await executar(() => api.estCmvReal(d.inicio, d.fim)).catch(() => null); return pintarFechamento(); }
  if (tipo === "local") {
    const body = { nome: d.nome, tipo: d.tipo };
    if (f.dataset.local) body.ativo = !!d.ativo;
    const r = await executar(() => (f.dataset.local ? api.estEditarLocal(f.dataset.local, body) : api.estCriarLocal(body)), "Local salvo.").catch(() => null);
    if (r) { st.resumo = await api.estResumo(); pintarConfig(); }
  }
}

export function recontarResumo(itens) {
  const r = { total: itens.length, contados: 0, zero_confirmado: 0, nao_contados: 0, recontagem: 0 };
  for (const i of itens) {
    if (i.situacao === "contado") r.contados += 1; else if (i.situacao === "zero_confirmado") r.zero_confirmado += 1;
    else if (i.situacao === "recontagem") r.recontagem += 1; else r.nao_contados += 1;
  }
  r.progresso_pct = r.total ? Math.round(((r.contados + r.zero_confirmado) / r.total) * 100) : 0;
  return r;
}

function aoDigitar(ev) {
  if (ev.target.closest('form[data-form="contar"]')) return rascunharContagem(ev.target.closest("form"));
  if (ev.target.closest('form[data-form="receb"]')) return lerFormReceb(ev.target.closest("form"));
  if (!ev.target.matches("[data-busca]")) return;
  st.busca = ev.target.value;
  const pos = ev.target.selectionStart;
  if (st.inv) pintarInventario(); else if (st.aba === "saldos") pintarSaldos();
  const b = document.querySelector("[data-busca]"); if (b) { b.focus(); b.setSelectionRange(pos, pos); }
}
function aoMudar(ev) {
  if (ev.target.name === "motivo") { st.motivo = ev.target.value; const sp = ev.target.closest("form").querySelector("[name=detalhe]")?.closest("label")?.querySelector("span"); if (sp) sp.textContent = `Detalhe${st.motivo === "outra" ? " (obrigatório)" : " (opcional)"}`; return; }
  if (ev.target.closest('form[data-form="receb"]')) { lerFormReceb(ev.target.closest("form")); return; }
  if (ev.target.closest('form[data-form="contar"]')) rascunharContagem(ev.target.closest("form"));
}
