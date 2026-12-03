// GESTÃO CRESCER — aba do Painel Administrativo (mesmo shell, mesma API com Bearer, sem contexto de empresa).
// Substitui a planilha "Relatório Detalhado" da equipe administrativa: Visão Geral, Contratos e Parcelas, Cobranças do
// Mês e Despesas. Edição direto na tabela (salva ao sair do campo), com versão por registro e histórico no servidor.
// As situações são INFORMADAS pela equipe — nunca conciliação bancária. O servidor confere todas as permissões de novo.
import {
  CATEGORIAS, categoriaDe, indexar, arvore, cobrancasDoMes, despesasDoMes, visaoGeral, pendencias, situacoesUsadas,
  totaisContrato, subtotalEmpresa, fmtBRL, fmtNum, fmtData, fmtCnpj, fmtMes, MESES, deslocarMes, parseDinheiro,
} from "./gestaoCrescerModelo.js";

let host = null, api = null, revogado = null, vivo = false;
const hojeIso = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const st = {
  eu: null, dados: null, idx: null, aba: "visao", ym: hojeIso().slice(0, 7), erro: null,
  filtros: { contratos: { busca: "", categoria: "", de: "", ate: "" }, mes: { cliente: "", empresa: "", categoria: "", diaDe: "", diaAte: "" } },
  abertos: new Set(),
};
const ABAS = [
  { id: "visao", rotulo: "Visão Geral" },
  { id: "contratos", rotulo: "Contratos e Parcelas" },
  { id: "mes", rotulo: "Cobranças do Mês" },
  { id: "despesas", rotulo: "Despesas" },
];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pode = (p) => !!st.eu?.permissoes?.includes(p);
const podeEditar = () => pode("gestao.editar");

async function chamar(rota, opcoes = {}) {
  try { return await api.gestao(rota, opcoes); }
  catch (e) {
    if (e.status === 403 && /Painel/i.test(e.message)) revogado?.();
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Entrada / saída
// ---------------------------------------------------------------------------------------------------------------------
export async function renderGestaoCrescer(alvo, apiPainel, aoRevogar) {
  host = alvo; api = apiPainel; revogado = aoRevogar; vivo = true;
  host.innerHTML = `<div class="gc"><p class="gc-carregando">Carregando a Gestão Crescer…</p></div>`;
  try {
    st.eu = await chamar("/eu");
    if (!pode("gestao.ver")) { desenharSemPermissao(); return; }
    await carregar();
  } catch (e) {
    host.innerHTML = `<div class="gc"><div class="gc-aviso gc-aviso--erro" role="alert">${esc(e.message)}</div></div>`;
    return;
  }
  desenhar();
}
export function sairGestaoCrescer() { vivo = false; fecharDialogo(); }

async function carregar() {
  st.dados = await chamar("/dados");
  st.idx = indexar(st.dados);
}
async function recarregar(msg) {
  try { await carregar(); } catch (e) { avisar(e.message, "erro"); return; }
  desenharCorpo();
  if (msg) avisar(msg, "info");
}

function desenharSemPermissao() {
  host.innerHTML = `<div class="gc">${cabecalho(false)}
    <div class="gc-aviso">Você tem acesso ao Painel Administrativo, mas não à Gestão Crescer. Os contratos e valores da Crescer só aparecem para quem recebeu a permissão de um SuperAdmin.</div></div>`;
  ligarCabecalho();
}

function cabecalho(comAcoes = true) {
  return `<header class="gc-cab">
    <div><h1 class="gc-h1">Gestão Crescer</h1>
      <p class="gc-lead">Contratos, parcelas, cobranças e despesas da Crescer com Delivery. As situações de pagamento são <b>informadas pela equipe</b> — não há conciliação bancária.</p></div>
    <div class="gc-acoes">
      ${comAcoes && pode("gestao.importar") ? `<button class="gc-btn" data-acao="importar">Importar planilha</button>` : ""}
      ${st.eu?.superadmin ? `<button class="gc-btn gc-btn--quieto" data-acao="permissoes">Permissões</button>` : ""}
    </div></header>`;
}

function desenhar() {
  if (!vivo) return;
  host.innerHTML = `<div class="gc">${cabecalho()}
    <nav class="gc-abas" role="tablist" aria-label="Áreas da Gestão Crescer">
      ${ABAS.map((a) => `<button class="gc-aba" role="tab" data-aba="${a.id}" aria-selected="${st.aba === a.id}">${a.rotulo}${a.id === "mes" && pendencias(st.dados, st.ym).length ? ` <span class="gc-bolinha" title="Pendências de conferência">${pendencias(st.dados, st.ym).length}</span>` : ""}</button>`).join("")}
    </nav>
    <div id="gc-corpo"></div>
    <div class="gc-toast" id="gc-toast" role="status" aria-live="polite"></div></div>`;
  ligarCabecalho();
  host.querySelectorAll("[data-aba]").forEach((b) => b.addEventListener("click", () => { st.aba = b.dataset.aba; desenhar(); }));
  const corpo = host.querySelector("#gc-corpo");
  corpo.addEventListener("change", aoMudarCampo);
  corpo.addEventListener("click", aoClicar);
  corpo.addEventListener("keydown", aoTeclar);
  corpo.addEventListener("toggle", (e) => {
    const k = e.target?.dataset?.key; if (!k) return;
    if (e.target.open) st.abertos.add(k); else st.abertos.delete(k);
  }, true);
  desenharCorpo();
}
function ligarCabecalho() {
  host.querySelector('[data-acao="importar"]')?.addEventListener("click", abrirImportacao);
  host.querySelector('[data-acao="permissoes"]')?.addEventListener("click", abrirPermissoes);
}

function desenharCorpo() {
  const corpo = host?.querySelector("#gc-corpo");
  if (!corpo) return;
  const fn = { visao: htmlVisao, contratos: htmlContratos, mes: htmlMes, despesas: htmlDespesas }[st.aba];
  corpo.innerHTML = fn();
  if (st.aba === "contratos") { desenharListaContratos(); ligarFiltros(corpo, "contratos", desenharListaContratos); }
  if (st.aba === "mes") { desenharTabelaMes(); ligarFiltros(corpo, "mes", desenharTabelaMes); }
  const bolinha = host.querySelector('[data-aba="mes"] .gc-bolinha');
  const n = pendencias(st.dados, st.ym).length;
  if (bolinha) { if (n) bolinha.textContent = n; else bolinha.remove(); }
}

function ligarFiltros(corpo, grupo, redesenhar) {
  let t = null;
  corpo.querySelectorAll(`[data-filtro]`).forEach((inp) => {
    const ev = inp.tagName === "SELECT" || inp.type === "month" || inp.type === "number" ? "change" : "input";
    inp.addEventListener(ev, (e) => {
      e.stopPropagation();
      st.filtros[grupo][inp.dataset.filtro] = inp.value;
      clearTimeout(t); t = setTimeout(redesenhar, ev === "input" ? 120 : 0);
    });
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Seletor de mês (do módulo: permite meses futuros — cobranças de janeiro aparecem antes de janeiro)
// ---------------------------------------------------------------------------------------------------------------------
function seletorMes() {
  const [a, m] = st.ym.split("-").map(Number);
  const anoHoje = Number(hojeIso().slice(0, 4));
  const anos = []; for (let x = Math.min(a, anoHoje) - 2; x <= Math.max(a, anoHoje) + 2; x++) anos.push(x);
  return `<div class="gc-mes" role="group" aria-label="Mês de referência">
    <button class="gc-seta" data-acao="mes-ant" aria-label="Mês anterior">‹</button>
    <select data-mes="m" aria-label="Mês">${MESES.map((n, i) => `<option value="${i + 1}" ${i + 1 === m ? "selected" : ""}>${n}</option>`).join("")}</select>
    <select data-mes="a" aria-label="Ano">${anos.map((x) => `<option ${x === a ? "selected" : ""}>${x}</option>`).join("")}</select>
    <button class="gc-seta" data-acao="mes-prox" aria-label="Próximo mês">›</button>
    ${st.ym !== hojeIso().slice(0, 7) ? `<button class="gc-btn gc-btn--sm gc-btn--quieto" data-acao="mes-hoje">Mês atual</button>` : ""}
  </div>`;
}
function irMes(ym) { st.ym = ym; desenharCorpo(); }

// ---------------------------------------------------------------------------------------------------------------------
// VISÃO GERAL
// ---------------------------------------------------------------------------------------------------------------------
function htmlVisao() {
  const v = visaoGeral(st.dados, st.ym, hojeIso(), st.idx);
  const kpi = (rot, val, sub = "", tom = "") => `<div class="gc-kpi ${tom ? `gc-kpi--${tom}` : ""}"><span class="gc-kpi-rot">${rot}</span><strong class="gc-kpi-val">${val}</strong>${sub ? `<span class="gc-kpi-sub">${sub}</span>` : ""}</div>`;
  const vazio = !st.dados.parcelas.length && !st.dados.despesas.length;
  const cats = ["pago", "enviado", "atrasado", "nao_informado", "outro"].filter((k) => v.porCategoria[k].qtd);
  const totCat = v.recebimentosPrevistos || 1;
  const maxBarra = Math.max(v.recebimentosPrevistos, v.pagamentosInformados, v.despesasEstimadas, v.despesasPagas, 1);
  const barra = (rot, val, cls) => `<div class="gc-barra-linha" title="${esc(rot)}: ${fmtBRL(val)}"><span class="gc-barra-rot">${rot}</span>
    <span class="gc-barra-trilho"><span class="gc-barra ${cls}" style="width:${Math.max(val > 0 ? 1 : 0, (val / maxBarra) * 100).toFixed(2)}%"></span></span><span class="gc-barra-val">${fmtBRL(val)}</span></div>`;
  const linhaParcela = (x, extra = "") => `<tr><td>${fmtData(x.parcela.vencimento)}</td><td>${esc(x.cliente.nome)}</td><td>${esc(x.empresa.razao_social)}</td><td class="gc-num">${fmtBRL(x.parcela.valor)}</td><td>${chip(x.parcela)}</td>${extra}</tr>`;
  return `<div class="gc-barra-topo">${seletorMes()}<span class="gc-muted">Indicadores de ${fmtMes(st.ym)}</span></div>
  ${vazio ? `<div class="gc-aviso gc-aviso--info">Nenhum registro ainda. ${pode("gestao.importar") ? "Use <b>Importar planilha</b> para trazer o relatório atual, ou cadastre os contratos em <b>Contratos e Parcelas</b>." : ""}</div>` : ""}
  <div class="gc-kpis">
    ${kpi("Recebimentos previstos no mês", fmtBRL(v.recebimentosPrevistos), `${v.cobrancasMes} cobrança(s) dos cronogramas`)}
    ${kpi("Pagamentos informados no mês", fmtBRL(v.pagamentosInformados), `${v.qtdPagamentosInformados} parcela(s) informadas como pagas`, "ok")}
    ${kpi("Parcelas com atraso identificado", String(v.atrasoQtd), `${fmtBRL(v.atrasoValor)} · situação "atrasado" (todas as datas)`, v.atrasoQtd ? "bad" : "")}
    ${kpi("Cobranças do mês", String(v.cobrancasMes), fmtMes(st.ym))}
    ${kpi("Despesas estimadas", fmtBRL(v.despesasEstimadas), fmtMes(st.ym))}
    ${kpi("Despesas informadas como pagas", fmtBRL(v.despesasPagas), "valor pago preenchido")}
    ${kpi("Diferença projetada", fmtBRL(v.diferencaProjetada), "recebimentos previstos − despesas estimadas. Não é lucro nem saldo bancário.", v.diferencaProjetada < 0 ? "bad" : "destaque")}
  </div>
  <div class="gc-grade2">
    <section class="gc-bloco"><h2>Composição financeira do mês</h2>
      ${barra("Recebimentos previstos", v.recebimentosPrevistos, "gc-barra--receb")}
      ${barra("Pagamentos informados", v.pagamentosInformados, "gc-barra--ok")}
      ${barra("Despesas estimadas", v.despesasEstimadas, "gc-barra--desp")}
      ${barra("Despesas pagas (informadas)", v.despesasPagas, "gc-barra--desp-pg")}
      <h3 class="gc-h3">Cobranças do mês por situação informada</h3>
      ${cats.length ? `<div class="gc-empilhada" role="img" aria-label="Distribuição das cobranças do mês por situação">${cats.map((k) => `<span class="gc-seg gc-cat--${k}" style="flex-grow:${v.porCategoria[k].valor || 0.0001}" title="${CATEGORIAS[k]}: ${v.porCategoria[k].qtd} · ${fmtBRL(v.porCategoria[k].valor)}"></span>`).join("")}</div>
      <ul class="gc-legenda">${cats.map((k) => `<li><span class="gc-ponto gc-cat--${k}"></span>${CATEGORIAS[k]} <b>${v.porCategoria[k].qtd}</b> · ${fmtBRL(v.porCategoria[k].valor)} <span class="gc-muted">(${Math.round((v.porCategoria[k].valor / totCat) * 100)}%)</span></li>`).join("")}</ul>` : `<p class="gc-muted">Nenhuma cobrança neste mês.</p>`}
    </section>
    <section class="gc-bloco"><h2>Próximas cobranças</h2><p class="gc-sub">A partir de hoje, ainda não informadas como pagas.</p>
      ${v.proximas.length ? `<div class="gc-rolagem"><table class="gc-tab gc-tab--leitura"><thead><tr><th>Vencimento</th><th>Cliente</th><th>Empresa</th><th class="gc-num">Valor</th><th>Situação</th></tr></thead><tbody>${v.proximas.map((x) => linhaParcela(x)).join("")}</tbody></table></div>` : `<p class="gc-muted">Nada a vencer.</p>`}
    </section>
  </div>
  <section class="gc-bloco"><h2>Parcelas com atraso identificado <span class="gc-muted">(${v.atrasoQtd} · ${fmtBRL(v.atrasoValor)})</span></h2>
    ${v.atrasadas.length ? `<div class="gc-rolagem"><table class="gc-tab gc-tab--leitura"><thead><tr><th>Vencimento</th><th>Cliente</th><th>Empresa</th><th class="gc-num">Valor</th><th>Situação</th><th>Parcela</th></tr></thead><tbody>${v.atrasadas.map((x) => linhaParcela(x, `<td>${x.parcela.numero ?? "—"}/${x.parcela.total ?? "—"}</td>`)).join("")}</tbody></table></div>` : `<p class="gc-muted">Nenhuma parcela informada como atrasada.</p>`}
  </section>
  <section class="gc-bloco"><h2>Resumo por cliente</h2>
    <div class="gc-rolagem"><table class="gc-tab gc-tab--leitura"><thead><tr><th>Cliente</th><th class="gc-num">Contratos</th><th class="gc-num">Valor contratado</th><th class="gc-num">Parcelas (total)</th><th class="gc-num">Pago (informado)</th><th class="gc-num">Atrasado</th><th class="gc-num">Previsto em ${MESES[Number(st.ym.slice(5, 7)) - 1].toLowerCase()}</th></tr></thead>
    <tbody>${v.resumoClientes.map((x) => `<tr><td>${esc(x.cliente.nome)}</td><td class="gc-num">${x.contratos}</td><td class="gc-num">${fmtBRL(x.contratado)}</td><td class="gc-num">${fmtBRL(x.parcelas)}</td><td class="gc-num">${fmtBRL(x.pagoInformado)}</td><td class="gc-num">${x.atrasado ? fmtBRL(x.atrasado) : "—"}</td><td class="gc-num">${x.previstoMes ? fmtBRL(x.previstoMes) : "—"}</td></tr>`).join("") || `<tr><td colspan="7" class="gc-muted">Sem clientes.</td></tr>`}</tbody></table></div>
  </section>`;
}
const chip = (p) => { const k = categoriaDe(p); return `<span class="gc-chip gc-cat--${k}" title="${CATEGORIAS[k]}">${esc(p.situacao?.trim() || "Não informado")}</span>`; };

// ---------------------------------------------------------------------------------------------------------------------
// CONTRATOS E PARCELAS
// ---------------------------------------------------------------------------------------------------------------------
function htmlContratos() {
  const f = st.filtros.contratos;
  return `<div class="gc-filtros">
    <input type="search" data-filtro="busca" value="${esc(f.busca)}" placeholder="Buscar cliente, empresa ou CNPJ" aria-label="Buscar cliente, empresa ou CNPJ" class="gc-busca">
    <select data-filtro="categoria" aria-label="Situação"><option value="">Todas as situações</option>${Object.entries(CATEGORIAS).map(([k, r]) => `<option value="${k}" ${f.categoria === k ? "selected" : ""}>${r}</option>`).join("")}</select>
    <label class="gc-rot-inline">Vencimento de <input type="month" data-filtro="de" value="${esc(f.de)}"></label>
    <label class="gc-rot-inline">até <input type="month" data-filtro="ate" value="${esc(f.ate)}"></label>
    <span class="gc-espaco"></span>
    <button class="gc-btn gc-btn--sm gc-btn--quieto" data-acao="expandir">Expandir tudo</button>
    <button class="gc-btn gc-btn--sm gc-btn--quieto" data-acao="recolher">Recolher tudo</button>
    ${podeEditar() ? `<button class="gc-btn gc-btn--sm" data-acao="novo-cliente">+ Cliente</button><button class="gc-btn gc-btn--sm gc-btn--primario" data-acao="novo-contrato">+ Contrato</button>` : ""}
  </div>
  <p class="gc-contagem" id="gc-contagem"></p>
  <datalist id="gc-situacoes">${situacoesUsadas(st.dados).map((s) => `<option value="${esc(s)}">`).join("")}</datalist>
  <div id="gc-lista"></div>`;
}

function desenharListaContratos() {
  const alvo = host.querySelector("#gc-lista"); if (!alvo) return;
  const f = st.filtros.contratos;
  const auto = !!(f.busca || f.categoria || f.de || f.ate);
  const grupos = arvore(st.dados, f, st.idx);
  let nCtr = 0, nEmp = 0, nPar = 0, soma = 0;
  for (const g of grupos) for (const k of g.contratos) { nCtr++; for (const e of k.empresas) { nEmp++; nPar += e.parcelas.length; soma += Math.round(e.subtotalFiltrado * 100); } }
  host.querySelector("#gc-contagem").textContent = `${grupos.length} cliente(s) · ${nCtr} contrato(s) · ${nEmp} empresa(s) · ${nPar} parcela(s) exibidas · ${fmtBRL(soma / 100)}`;
  if (!grupos.length) { alvo.innerHTML = `<div class="gc-vazio">${st.dados.contratos.length ? "Nada encontrado com estes filtros." : "Nenhum contrato cadastrado ainda."}</div>`; return; }
  const ed = podeEditar();
  alvo.innerHTML = grupos.map((g) => `<section class="gc-cli">
    <div class="gc-cli-cab"><h3>${esc(g.cliente.nome)}</h3><span class="gc-muted">${g.contratos.length} contrato(s)</span>
      ${g.cliente.observacao ? `<span class="gc-obs">${esc(g.cliente.observacao)}</span>` : ""}
      <span class="gc-espaco"></span>${ed ? `<button class="gc-link" data-acao="editar-cliente" data-id="${g.cliente.id}">Editar cliente</button>` : ""}
      <button class="gc-link" data-acao="historico" data-ent="cliente" data-id="${g.cliente.id}">Histórico</button></div>
    ${g.contratos.map((k) => htmlContrato(k, auto, ed)).join("") || `<p class="gc-muted gc-pad">Sem contratos.</p>`}
  </section>`).join("");
}

function badgesContrato(k, t) {
  const b = [];
  if (k.valor_contratado == null) b.push(`<span class="gc-chip gc-chip--muted">Valor contratado não informado</span>`);
  else if (t.diferenca !== 0) b.push(`<span class="gc-chip gc-chip--warn" title="A soma das parcelas não é igual ao valor contratado. Nada foi corrigido automaticamente.">Parcelas ${t.diferenca > 0 ? "+" : "−"}${fmtBRL(Math.abs(t.diferenca))} × contratado</span>`);
  else b.push(`<span class="gc-chip gc-chip--ok">Parcelas = contratado</span>`);
  if (t.lojasDivergem) b.push(`<span class="gc-chip gc-chip--info" title="Quantidade de lojas do contrato × empresas vinculadas">${k.qtd_lojas} loja(s) × ${t.empresas} empresa(s)</span>`);
  return b.join("");
}

function htmlContrato({ contrato: k, empresas, totais: t }, auto, ed) {
  const key = `k:${k.id}`;
  return `<details class="gc-ctr" data-key="${key}" ${auto || st.abertos.has(key) ? "open" : ""}>
    <summary><span class="gc-seta-exp" aria-hidden="true"></span>
      <div class="gc-ctr-tit"><strong>${esc(k.descricao)}</strong>
        <span class="gc-ctr-meta">${k.data_contrato ? `${fmtData(k.data_contrato)} · ` : ""}${k.qtd_lojas != null ? `${k.qtd_lojas} loja(s) · ` : ""}contratado <b>${fmtBRL(k.valor_contratado)}</b> · parcelas <b data-tot="ctr-soma:${k.id}">${fmtBRL(t.somaParcelas)}</b> · ${t.empresas} empresa(s)</span>
        <span class="gc-badges" data-tot="ctr-badges:${k.id}">${badgesContrato(k, t)}</span></div>
      <span class="gc-acoes-linha">${ed ? `<button class="gc-link" data-acao="editar-contrato" data-id="${k.id}">Editar</button><button class="gc-link" data-acao="nova-empresa" data-id="${k.id}">+ Empresa</button>` : ""}
        <button class="gc-link" data-acao="historico" data-ent="contrato" data-id="${k.id}">Histórico</button>
        ${ed ? `<button class="gc-link gc-link--perigo" data-acao="excluir" data-ent="contrato" data-id="${k.id}">Excluir</button>` : ""}</span>
    </summary>
    ${k.observacao ? `<p class="gc-obs gc-pad">${esc(k.observacao)}</p>` : ""}
    ${empresas.map((e) => htmlEmpresa(e, auto, ed)).join("") || `<p class="gc-muted gc-pad">Nenhuma empresa vinculada.${ed ? " Use “+ Empresa”." : ""}</p>`}
  </details>`;
}

function htmlEmpresa({ empresa: e, parcelas, subtotal }, auto, ed) {
  const key = `e:${e.id}`;
  return `<details class="gc-emp" data-key="${key}" ${auto || st.abertos.has(key) ? "open" : ""}>
    <summary><span class="gc-seta-exp" aria-hidden="true"></span>
      <div class="gc-emp-tit"><strong>${esc(e.razao_social)}</strong>
        <span class="gc-ctr-meta">${e.cnpj ? `CNPJ ${fmtCnpj(e.cnpj)}` : `<span class="gc-chip gc-chip--muted">sem CNPJ</span>`} · ${(st.idx.parcelasPorEmpresa.get(e.id) ?? []).length} parcela(s) · subtotal <b data-tot="emp:${e.id}">${fmtBRL(subtotal)}</b></span>
        ${e.observacao ? `<span class="gc-obs">${esc(e.observacao)}</span>` : ""}</div>
      <span class="gc-acoes-linha">${ed ? `<button class="gc-link" data-acao="editar-empresa" data-id="${e.id}">Editar</button><button class="gc-link" data-acao="cronograma" data-id="${e.id}">Gerar cronograma</button><button class="gc-link" data-acao="nova-parcela" data-id="${e.id}">+ Parcela</button>` : ""}
        <button class="gc-link" data-acao="historico" data-ent="empresa" data-id="${e.id}">Histórico</button>
        ${ed ? `<button class="gc-link gc-link--perigo" data-acao="excluir" data-ent="empresa" data-id="${e.id}">Excluir</button>` : ""}</span>
    </summary>
    ${parcelas.length ? `<div class="gc-rolagem"><table class="gc-tab gc-tab--edit"><thead><tr>
      <th>Parcela</th><th>Vencimento</th><th class="gc-num">Valor</th><th title="Informada pela equipe — não é conciliação bancária">Situação informada</th><th>Data de pagamento</th><th>Observação</th><th aria-label="Ações"></th></tr></thead>
      <tbody>${parcelas.map((p) => linhaParcelaEdit(p, ed)).join("")}</tbody>
      <tfoot><tr><td colspan="2">Subtotal da empresa</td><td class="gc-num" data-tot="emp:${e.id}">${fmtBRL(subtotal)}</td><td colspan="4"></td></tr></tfoot></table></div>`
    : `<p class="gc-muted gc-pad">Nenhuma parcela${st.filtros.contratos.categoria || st.filtros.contratos.de || st.filtros.contratos.ate ? " com estes filtros" : ""}.${ed ? " Use “Gerar cronograma” ou “+ Parcela”." : ""}</p>`}
  </details>`;
}

const campo = (ent, reg, nome, valor, { tipo = "text", cls = "", attrs = "", ed = true } = {}) =>
  `<input class="gc-cel ${cls}" type="${tipo}" data-ent="${ent}" data-id="${reg.id}" data-campo="${nome}" value="${esc(valor ?? "")}" ${ed ? "" : "readonly"} ${attrs} aria-label="${nome}">`;

function linhaParcelaEdit(p, ed) {
  const origem = p.origem?.celula ? `Importado da planilha (célula ${p.origem.celula})` : "Cadastrado no sistema";
  return `<tr data-cat="${categoriaDe(p)}" data-linha="${p.id}">
    <td class="gc-parc" title="${esc(origem)}"><span class="gc-parc-num">${campo("parcela", p, "numero", p.numero, { tipo: "number", cls: "gc-cel--n", ed, attrs: 'min="0"' })}/${campo("parcela", p, "total", p.total, { tipo: "number", cls: "gc-cel--n", ed, attrs: 'min="0"' })}</span></td>
    <td>${campo("parcela", p, "vencimento", p.vencimento, { tipo: "date", ed })}${p.vencimento_texto ? `<span class="gc-orig" title="Texto original do vencimento">${esc(p.vencimento_texto)}</span>` : ""}</td>
    <td class="gc-num">${campo("parcela", p, "valor", fmtNum(p.valor), { cls: "gc-cel--valor", ed, attrs: 'inputmode="decimal"' })}</td>
    <td class="gc-sit">${campo("parcela", p, "situacao", p.situacao, { cls: "gc-cel--sit", ed, attrs: 'list="gc-situacoes" maxlength="200"' })}</td>
    <td>${campo("parcela", p, "data_pagamento", p.data_pagamento, { tipo: "date", ed })}${p.origem?.dataPagamentoInferida ? `<span class="gc-orig" title="O texto da situação não tinha ano; o ano foi deduzido do vencimento">ano deduzido</span>` : ""}</td>
    <td>${campo("parcela", p, "observacao", p.observacao, { ed, attrs: 'maxlength="2000"' })}</td>
    <td class="gc-acoes-cel"><button class="gc-ic" data-acao="historico" data-ent="parcela" data-id="${p.id}" title="Histórico" aria-label="Histórico da parcela">⟲</button>${ed ? `<button class="gc-ic gc-ic--perigo" data-acao="excluir" data-ent="parcela" data-id="${p.id}" title="Excluir parcela" aria-label="Excluir parcela">✕</button>` : ""}</td>
  </tr>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// COBRANÇAS DO MÊS
// ---------------------------------------------------------------------------------------------------------------------
function htmlMes() {
  const f = st.filtros.mes;
  return `<div class="gc-barra-topo">${seletorMes()}<span class="gc-muted">Gerado automaticamente dos cronogramas dos contratos — editar a situação aqui altera a própria parcela.</span></div>
  <div class="gc-filtros">
    <input type="search" data-filtro="cliente" value="${esc(f.cliente)}" placeholder="Cliente" aria-label="Filtrar por cliente">
    <input type="search" data-filtro="empresa" value="${esc(f.empresa)}" placeholder="Empresa ou CNPJ" aria-label="Filtrar por empresa ou CNPJ">
    <select data-filtro="categoria" aria-label="Situação"><option value="">Todas as situações</option>${Object.entries(CATEGORIAS).map(([k, r]) => `<option value="${k}" ${f.categoria === k ? "selected" : ""}>${r}</option>`).join("")}</select>
    <label class="gc-rot-inline">Vencimento do dia <input type="number" min="1" max="31" data-filtro="diaDe" value="${esc(f.diaDe)}" class="gc-dia"></label>
    <label class="gc-rot-inline">ao dia <input type="number" min="1" max="31" data-filtro="diaAte" value="${esc(f.diaAte)}" class="gc-dia"></label>
  </div>
  <datalist id="gc-situacoes">${situacoesUsadas(st.dados).map((s) => `<option value="${esc(s)}">`).join("")}</datalist>
  <div id="gc-tabela-mes"></div>
  <div id="gc-pendencias"></div>`;
}

function desenharTabelaMes() {
  const alvo = host.querySelector("#gc-tabela-mes"); if (!alvo) return;
  const q = cobrancasDoMes(st.dados, st.ym, st.filtros.mes, st.idx);
  const ed = podeEditar();
  alvo.innerHTML = `<div class="gc-rolagem gc-rolagem--alta"><table class="gc-tab gc-tab--edit gc-tab--mes"><thead><tr>
    <th>Vencimento</th><th>Cliente</th><th>Razão social</th><th>CNPJ</th><th class="gc-num">Valor</th><th title="Informada pela equipe — não é conciliação bancária">Situação informada</th><th>Parcela</th></tr></thead>
    <tbody>${q.linhas.map(({ parcela: p, empresa: e, cliente: c }) => `<tr data-cat="${categoriaDe(p)}" data-linha="${p.id}">
      <td>${fmtData(p.vencimento)}</td><td>${esc(c.nome)}</td><td>${esc(e.razao_social)}</td><td class="gc-nowrap">${esc(fmtCnpj(e.cnpj)) || "—"}</td>
      <td class="gc-num">${fmtBRL(p.valor)}</td>
      <td class="gc-sit">${campo("parcela", p, "situacao", p.situacao, { cls: "gc-cel--sit", ed, attrs: 'list="gc-situacoes" maxlength="200"' })}</td>
      <td>${p.numero ?? "—"}/${p.total ?? "—"}</td></tr>`).join("") || `<tr><td colspan="7" class="gc-muted">Nenhuma cobrança em ${fmtMes(st.ym)}${Object.values(st.filtros.mes).some(Boolean) ? " com estes filtros" : ""}.</td></tr>`}</tbody>
    <tfoot><tr><td colspan="4">Total do mês · <span data-tot="mes-qtd">${q.qtd}</span> cobrança(s)</td><td class="gc-num" data-tot="mes-total">${fmtBRL(q.total)}</td><td colspan="2"></td></tr></tfoot></table></div>`;
  desenharPendencias();
}

function desenharPendencias() {
  const alvo = host.querySelector("#gc-pendencias"); if (!alvo) return;
  const lista = pendencias(st.dados, st.ym);
  if (!lista.length) { alvo.innerHTML = ""; return; }
  const ROT = { quadro_sem_cronograma: "Quadro sem cronograma", quadro_divergente: "Quadro diverge do cronograma", cronograma_fora_do_quadro: "Fora do quadro da planilha", subtotal_divergente: "Total divergente", linha_nao_reconhecida: "Linha não reconhecida" };
  alvo.innerHTML = `<section class="gc-bloco gc-bloco--aviso"><h2>Pendências de conferência (${lista.length})</h2>
    <p class="gc-sub">Encontradas na importação. Os dados originais da planilha estão preservados abaixo; nada foi corrigido nem duplicado.</p>
    <ul class="gc-pend">${lista.map((x) => `<li><span class="gc-chip gc-chip--warn">${ROT[x.tipo] ?? x.tipo}</span> ${esc(x.descricao)}
      <details><summary>Dados originais</summary><pre>${esc(JSON.stringify(x.dados, null, 2))}</pre></details>
      ${podeEditar() ? `<button class="gc-btn gc-btn--sm" data-acao="conferir" data-id="${x.id}">Marcar como conferida</button>` : ""}</li>`).join("")}</ul></section>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// DESPESAS
// ---------------------------------------------------------------------------------------------------------------------
function htmlDespesas() {
  const d = despesasDoMes(st.dados, st.ym);
  const ed = podeEditar();
  return `<div class="gc-barra-topo">${seletorMes()}
    <span class="gc-espaco"></span>
    ${ed ? `<button class="gc-btn gc-btn--sm" data-acao="copiar-despesas">Copiar de outro mês</button><button class="gc-btn gc-btn--sm gc-btn--primario" data-acao="nova-despesa">+ Despesa</button>` : ""}</div>
  <p class="gc-sub">Despesas estimadas da Crescer em ${fmtMes(st.ym)}. Nenhuma despesa é tratada como recorrente: para repetir, use “Copiar de outro mês” e ajuste os valores.</p>
  <div class="gc-rolagem gc-rolagem--alta"><table class="gc-tab gc-tab--edit"><thead><tr>
    <th>Descrição</th><th class="gc-num">Valor estimado</th><th>Mês de referência</th><th class="gc-num">Valor pago (informado)</th><th>Situação</th><th>Observação</th><th aria-label="Ações"></th></tr></thead>
    <tbody>${d.linhas.map((x) => `<tr data-linha="${x.id}">
      <td>${campo("despesa", x, "descricao", x.descricao, { ed, attrs: 'maxlength="300"' })}</td>
      <td class="gc-num">${campo("despesa", x, "valor_estimado", fmtNum(x.valor_estimado), { cls: "gc-cel--valor", ed, attrs: 'inputmode="decimal"' })}</td>
      <td>${campo("despesa", x, "mes", String(x.mes).slice(0, 7), { tipo: "month", ed })}</td>
      <td class="gc-num">${campo("despesa", x, "valor_pago", fmtNum(x.valor_pago), { cls: "gc-cel--valor", ed, attrs: 'inputmode="decimal" placeholder="—"' })}</td>
      <td>${campo("despesa", x, "situacao", x.situacao, { ed, attrs: 'maxlength="200" list="gc-sit-desp"' })}</td>
      <td>${campo("despesa", x, "observacao", x.observacao, { ed, attrs: 'maxlength="2000"' })}</td>
      <td class="gc-acoes-cel"><button class="gc-ic" data-acao="historico" data-ent="despesa" data-id="${x.id}" title="Histórico" aria-label="Histórico da despesa">⟲</button>${ed ? `<button class="gc-ic gc-ic--perigo" data-acao="excluir" data-ent="despesa" data-id="${x.id}" title="Excluir despesa" aria-label="Excluir despesa">✕</button>` : ""}</td></tr>`).join("") || `<tr><td colspan="7" class="gc-muted">Nenhuma despesa em ${fmtMes(st.ym)}.</td></tr>`}</tbody>
    <tfoot><tr><td>Total</td><td class="gc-num" data-tot="desp-est">${fmtBRL(d.estimado)}</td><td></td><td class="gc-num" data-tot="desp-pg">${fmtBRL(d.pago)}</td><td colspan="3"></td></tr></tfoot></table></div>
  <datalist id="gc-sit-desp"><option value="PAGO"><option value="A PAGAR"><option value="AGENDADO"></datalist>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Edição inline: salva ao sair do campo; versão por registro; totais refeitos sem redesenhar a tabela
// ---------------------------------------------------------------------------------------------------------------------
const COLECAO = { cliente: "clientes", contrato: "contratos", empresa: "empresas", parcela: "parcelas", despesa: "despesas", conferencia: "conferencias" };
const achar = (ent, id) => st.dados[COLECAO[ent]].find((x) => x.id === id);
function substituir(ent, novo) {
  const lista = st.dados[COLECAO[ent]];
  const i = lista.findIndex((x) => x.id === novo.id);
  if (i >= 0) lista[i] = novo; else lista.push(novo);
  st.idx = indexar(st.dados);
}
function remover(ent, id) {
  st.dados[COLECAO[ent]] = st.dados[COLECAO[ent]].filter((x) => x.id !== id);
  st.idx = indexar(st.dados);
}

const valorAtual = (reg, campo) => {
  const v = reg[campo];
  if (campo === "mes") return String(v ?? "").slice(0, 7);
  if (["valor", "valor_estimado", "valor_pago"].includes(campo)) return v == null ? null : Number(v);
  if (["numero", "total"].includes(campo)) return v == null ? null : Number(v);
  return v ?? "";
};
const valorDoInput = (inp) => {
  const c = inp.dataset.campo;
  if (["valor", "valor_estimado", "valor_pago"].includes(c)) return parseDinheiro(inp.value);
  if (["numero", "total"].includes(c)) return inp.value === "" ? null : Number(inp.value);
  return inp.value;
};

async function aoMudarCampo(e) {
  if (e.target.dataset?.mes) {
    const sel = (k) => host.querySelector(`[data-mes="${k}"]`).value;
    return irMes(`${sel("a")}-${String(sel("m")).padStart(2, "0")}`);
  }
  const inp = e.target.closest?.("input.gc-cel");
  if (!inp || inp.readOnly) return;
  const { ent, id, campo } = inp.dataset;
  const reg = achar(ent, id); if (!reg) return;
  const novo = valorDoInput(inp);
  if (Number.isNaN(novo)) { marcar(inp, "erro", "Valor inválido. Use, por exemplo, 2.000,00"); return; }
  const antes = valorAtual(reg, campo);
  if ((novo ?? "") === (antes ?? "")) return;
  if (campo === "valor" && novo == null) { marcar(inp, "erro", "O valor da parcela é obrigatório."); return; }
  if (ent === "despesa" && ["valor_estimado", "descricao"].includes(campo) && (novo == null || novo === "")) { marcar(inp, "erro", "Campo obrigatório."); return; }
  marcar(inp, "salvando");
  try {
    const salvo = await chamar(`/registros/${ent}/${id}`, { method: "PUT", json: { campos: { [campo]: campo === "mes" ? novo : (novo === "" ? null : novo) }, versao: reg.versao } });
    substituir(ent, salvo);
    marcar(inp, "salvo");
    if (["valor", "valor_estimado", "valor_pago"].includes(campo)) inp.value = fmtNum(salvo[campo]);
    const tr = inp.closest("tr[data-cat]");
    if (tr && ent === "parcela") tr.dataset.cat = categoriaDe(salvo);
    atualizarTotais();
    if (ent === "despesa" && campo === "mes") desenharCorpo();
  } catch (err) {
    if (err.status === 409 || err.status === 404) { await recarregar(err.message); return; }
    marcar(inp, "erro", err.message);
    avisar(err.message, "erro");
  }
}
function marcar(inp, estado, msg = "") {
  inp.classList.remove("gc-cel--salvando", "gc-cel--salvo", "gc-cel--erro");
  inp.classList.add(`gc-cel--${estado}`);
  inp.title = estado === "erro" ? msg : estado === "salvo" ? "Salvo" : "";
  if (estado === "erro") inp.setAttribute("aria-invalid", "true"); else inp.removeAttribute("aria-invalid");
  if (estado === "salvo") setTimeout(() => inp.classList.remove("gc-cel--salvo"), 1400);
}
function aoTeclar(e) {
  const inp = e.target.closest?.("input.gc-cel");
  if (!inp) return;
  if (e.key === "Enter") {   // Enter desce para a mesma coluna da próxima linha, como na planilha
    e.preventDefault();
    const td = inp.closest("td"); const tr = inp.closest("tr");
    const col = [...tr.children].indexOf(td);
    const prox = tr.nextElementSibling?.children[col]?.querySelector("input.gc-cel");
    inp.blur();
    prox?.focus(); prox?.select?.();
  } else if (e.key === "Escape") {
    const reg = achar(inp.dataset.ent, inp.dataset.id);
    if (reg) { const v = reg[inp.dataset.campo]; inp.value = ["valor", "valor_estimado", "valor_pago"].includes(inp.dataset.campo) ? fmtNum(v) : inp.dataset.campo === "mes" ? String(v).slice(0, 7) : (v ?? ""); }
    inp.blur();
  }
}
function atualizarTotais() {
  host.querySelectorAll("[data-tot]").forEach((el) => {
    const [tipo, id] = el.dataset.tot.split(":");
    if (tipo === "emp") el.textContent = fmtBRL(subtotalEmpresa(st.idx, id));
    else if (tipo === "ctr-soma" || tipo === "ctr-badges") {
      const k = st.idx.contratos.get(id); if (!k) return;
      const t = totaisContrato(st.idx, k);
      if (tipo === "ctr-soma") el.textContent = fmtBRL(t.somaParcelas); else el.innerHTML = badgesContrato(k, t);
    } else if (tipo === "mes-total" || tipo === "mes-qtd") {
      const q = cobrancasDoMes(st.dados, st.ym, st.filtros.mes, st.idx);
      el.textContent = tipo === "mes-total" ? fmtBRL(q.total) : String(q.qtd);
    } else if (tipo === "desp-est" || tipo === "desp-pg") {
      const d = despesasDoMes(st.dados, st.ym);
      el.textContent = fmtBRL(tipo === "desp-est" ? d.estimado : d.pago);
    }
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Ações (cliques)
// ---------------------------------------------------------------------------------------------------------------------
async function aoClicar(e) {
  const b = e.target.closest?.("[data-acao]");
  if (!b) return;
  if (b.closest("summary")) e.preventDefault();          // botões no cabeçalho do grupo não abrem/fecham o grupo
  const { acao, id, ent } = b.dataset;
  const ym = st.ym;
  if (acao === "mes-ant") return irMes(deslocarMes(ym, -1));
  if (acao === "mes-prox") return irMes(deslocarMes(ym, 1));
  if (acao === "mes-hoje") return irMes(hojeIso().slice(0, 7));
  if (acao === "expandir" || acao === "recolher") {
    for (const k of st.dados.contratos) acao === "expandir" ? st.abertos.add(`k:${k.id}`) : st.abertos.delete(`k:${k.id}`);
    for (const x of st.dados.empresas) acao === "expandir" ? st.abertos.add(`e:${x.id}`) : st.abertos.delete(`e:${x.id}`);
    return desenharListaContratos();
  }
  if (acao === "historico") return abrirHistorico(ent, id);
  if (acao === "excluir") return confirmarExclusao(ent, id);
  if (acao === "novo-cliente") return formCliente();
  if (acao === "editar-cliente") return formCliente(achar("cliente", id));
  if (acao === "novo-contrato") return formContrato();
  if (acao === "editar-contrato") return formContrato(achar("contrato", id));
  if (acao === "nova-empresa") return formEmpresa(null, id);
  if (acao === "editar-empresa") return formEmpresa(achar("empresa", id));
  if (acao === "nova-parcela") return formParcela(id);
  if (acao === "cronograma") return formCronograma(id);
  if (acao === "nova-despesa") return formDespesa();
  if (acao === "copiar-despesas") return formCopiarDespesas();
  if (acao === "conferir") {
    const reg = achar("conferencia", id);
    try { substituir("conferencia", await chamar(`/registros/conferencia/${id}`, { method: "PUT", json: { campos: { status: "conferida" }, versao: reg.versao } })); desenharPendencias(); desenharCorpoBolinha(); avisar("Pendência marcada como conferida."); }
    catch (err) { avisar(err.message, "erro"); }
  }
}
function desenharCorpoBolinha() {
  const n = pendencias(st.dados, st.ym).length;
  const bol = host.querySelector('[data-aba="mes"] .gc-bolinha');
  if (bol) { if (n) bol.textContent = n; else bol.remove(); }
}

// ---------------------------------------------------------------------------------------------------------------------
// Diálogos
// ---------------------------------------------------------------------------------------------------------------------
let dlgAtual = null;
function fecharDialogo() { dlgAtual?.close(); dlgAtual?.remove(); dlgAtual = null; }
/** Diálogo modal com formulário. `aoConfirmar(form)` pode lançar: a mensagem aparece no diálogo, que continua aberto. */
function dialogo({ titulo, html, confirmar = "Salvar", perigo = false, largo = false, aoConfirmar, semRodape = false, aoAbrir }) {
  fecharDialogo();
  const d = document.createElement("dialog");
  d.className = `gc-dlg ${largo ? "gc-dlg--largo" : ""}`;
  d.innerHTML = `<form method="dialog" class="gc-dlg-form" novalidate>
    <header class="gc-dlg-cab"><h2>${esc(titulo)}</h2><button type="button" class="gc-ic" data-fechar aria-label="Fechar">✕</button></header>
    <div class="gc-dlg-corpo">${html}</div>
    <p class="gc-aviso gc-aviso--erro" data-erro hidden role="alert"></p>
    ${semRodape ? "" : `<footer class="gc-dlg-rod"><button type="button" class="gc-btn" data-fechar>Cancelar</button><button type="submit" class="gc-btn ${perigo ? "gc-btn--perigo-cheio" : "gc-btn--primario"}" data-ok>${esc(confirmar)}</button></footer>`}
  </form>`;
  document.body.appendChild(d);
  dlgAtual = d;
  d.querySelectorAll("[data-fechar]").forEach((x) => x.addEventListener("click", fecharDialogo));
  d.addEventListener("cancel", (ev) => { ev.preventDefault(); fecharDialogo(); });
  const form = d.querySelector("form");
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!aoConfirmar) return fecharDialogo();
    const ok = d.querySelector("[data-ok]"); const erro = d.querySelector("[data-erro]");
    ok.disabled = true; erro.hidden = true;
    try { const fim = await aoConfirmar(form); if (fim !== false) fecharDialogo(); }
    catch (err) { erro.textContent = err.message; erro.hidden = false; }
    finally { if (ok.isConnected) ok.disabled = false; }
  });
  d.showModal();
  aoAbrir?.(d);
  d.querySelector("input:not([type=hidden]),select,textarea")?.focus();
  return d;
}
const fd = (form) => Object.fromEntries(new FormData(form).entries());
const cmp = (rot, nome, valor = "", { tipo = "text", req = false, attrs = "", dica = "" } = {}) =>
  `<label class="gc-campo"><span>${rot}${req ? " *" : ""}</span><input type="${tipo}" name="${nome}" value="${esc(valor ?? "")}" ${req ? "required" : ""} ${attrs}>${dica ? `<small class="gc-muted">${dica}</small>` : ""}</label>`;
const area = (rot, nome, valor = "") => `<label class="gc-campo"><span>${rot}</span><textarea name="${nome}" maxlength="2000">${esc(valor ?? "")}</textarea></label>`;

async function criarOuEditar(ent, reg, campos) {
  const salvo = reg
    ? await chamar(`/registros/${ent}/${reg.id}`, { method: "PUT", json: { campos, versao: reg.versao } })
    : await chamar(`/registros/${ent}`, { method: "POST", json: { campos } });
  substituir(ent, salvo);
  return salvo;
}
async function tentar(fn) {
  try { return await fn(); }
  catch (err) { if (err.status === 409) { fecharDialogo(); await recarregar(err.message); return false; } throw err; }
}

function formCliente(reg = null) {
  dialogo({ titulo: reg ? "Editar cliente" : "Novo cliente", html: `${cmp("Nome do cliente ou grupo", "nome", reg?.nome, { req: true, attrs: 'maxlength="200"' })}${area("Observação", "observacao", reg?.observacao)}`,
    aoConfirmar: (f) => tentar(async () => { const v = fd(f); await criarOuEditar("cliente", reg, { nome: v.nome, observacao: v.observacao }); desenharCorpo(); avisar("Cliente salvo."); }) });
}

function formContrato(reg = null) {
  const clientes = [...st.idx.clientes.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  if (!clientes.length) { avisar("Cadastre o cliente primeiro (+ Cliente).", "erro"); return; }
  dialogo({ titulo: reg ? "Editar contrato" : "Novo contrato", html: `
    <label class="gc-campo"><span>Cliente *</span><select name="cliente_id" required>${clientes.map((c) => `<option value="${c.id}" ${reg?.cliente_id === c.id ? "selected" : ""}>${esc(c.nome)}</option>`).join("")}</select></label>
    ${cmp("Descrição do contrato", "descricao", reg?.descricao, { req: true, attrs: 'maxlength="500"', dica: "Ex.: 23/09/2026 - Fulano (Subway Centro) - Contrato 1 loja" })}
    <div class="gc-grade-campos">${cmp("Data do contrato", "data_contrato", reg?.data_contrato, { tipo: "date" })}${cmp("Quantidade de lojas", "qtd_lojas", reg?.qtd_lojas, { tipo: "number", attrs: 'min="0"' })}${cmp("Valor total contratado", "valor_contratado", fmtNum(reg?.valor_contratado), { attrs: 'inputmode="decimal" placeholder="36.000,00"' })}</div>
    ${area("Observações", "observacao", reg?.observacao)}`,
    aoConfirmar: (f) => tentar(async () => {
      const v = fd(f);
      const salvo = await criarOuEditar("contrato", reg, { cliente_id: v.cliente_id, descricao: v.descricao, data_contrato: v.data_contrato || null, qtd_lojas: v.qtd_lojas === "" ? null : v.qtd_lojas, valor_contratado: v.valor_contratado || null, observacao: v.observacao });
      st.abertos.add(`k:${salvo.id}`); if (st.aba === "contratos") desenharCorpo(); avisar("Contrato salvo.");
    }) });
}

function formEmpresa(reg = null, contratoId = null) {
  dialogo({ titulo: reg ? "Editar empresa" : "Vincular empresa ao contrato", html: `
    ${cmp("Razão social", "razao_social", reg?.razao_social, { req: true, attrs: 'maxlength="300"' })}
    ${cmp("CNPJ", "cnpj", fmtCnpj(reg?.cnpj), { attrs: 'inputmode="numeric" placeholder="00.000.000/0000-00"' })}
    ${reg?.rotulo_original ? `<p class="gc-sub">Texto original na planilha: “${esc(reg.rotulo_original)}”</p>` : ""}
    ${area("Observação", "observacao", reg?.observacao)}`,
    aoConfirmar: (f) => tentar(async () => {
      const v = fd(f);
      const campos = { razao_social: v.razao_social, cnpj: v.cnpj || null, observacao: v.observacao };
      if (!reg) { campos.contrato_id = contratoId; campos.ordem = (st.idx.empresasPorContrato.get(contratoId) ?? []).length; }
      const salvo = await criarOuEditar("empresa", reg, campos);
      st.abertos.add(`k:${salvo.contrato_id}`); st.abertos.add(`e:${salvo.id}`); desenharCorpo(); avisar("Empresa salva.");
    }) });
}

function formParcela(empresaId) {
  const existentes = st.idx.parcelasPorEmpresa.get(empresaId) ?? [];
  const ult = existentes[existentes.length - 1];
  dialogo({ titulo: "Adicionar parcela", html: `<div class="gc-grade-campos">
    ${cmp("Número", "numero", ult?.numero != null ? ult.numero + 1 : 1, { tipo: "number", attrs: 'min="0"' })}${cmp("De (total)", "total", ult?.total ?? "", { tipo: "number", attrs: 'min="0"' })}
    ${cmp("Vencimento", "vencimento", "", { tipo: "date" })}${cmp("Valor", "valor", ult ? fmtNum(ult.valor) : "", { req: true, attrs: 'inputmode="decimal"' })}</div>
    ${cmp("Situação informada", "situacao", "", { attrs: 'list="gc-situacoes" maxlength="200"' })}${cmp("Observação", "observacao", "", { attrs: 'maxlength="2000"' })}`,
    aoConfirmar: async (f) => {
      const v = fd(f);
      const r = await chamar(`/empresas/${empresaId}/parcelas`, { method: "POST", json: { parcelas: [{ numero: v.numero || null, total: v.total || null, vencimento: v.vencimento || null, valor: v.valor, situacao: v.situacao || null, observacao: v.observacao || null }] } });
      r.parcelas.forEach((p) => substituir("parcela", p)); st.abertos.add(`e:${empresaId}`); desenharCorpo(); avisar("Parcela adicionada.");
    } });
}

function formCronograma(empresaId) {
  const e = achar("empresa", empresaId);
  const existentes = (st.idx.parcelasPorEmpresa.get(empresaId) ?? []).length;
  dialogo({ titulo: `Gerar cronograma — ${e?.razao_social ?? ""}`, largo: true, confirmar: "Criar parcelas", html: `
    ${existentes ? `<p class="gc-aviso">Esta empresa já tem ${existentes} parcela(s). As novas serão ACRESCENTADAS (nada é apagado).</p>` : ""}
    <div class="gc-grade-campos">
      ${cmp("Quantidade de parcelas", "quantidade", 12, { tipo: "number", req: true, attrs: 'min="1" max="240"' })}
      ${cmp("Primeiro vencimento", "primeiroVencimento", "", { tipo: "date", req: true, dica: "As seguintes vencem no mesmo dia dos meses seguintes." })}
      <label class="gc-campo"><span>Informar</span><select name="modo"><option value="parcela">Valor de cada parcela</option><option value="total">Valor total (dividido)</option></select></label>
      ${cmp("Valor", "valor", "", { req: true, attrs: 'inputmode="decimal" placeholder="3.000,00"' })}
      ${cmp("Numerar a partir de", "numeroInicial", existentes + 1, { tipo: "number", attrs: 'min="1"' })}
      ${cmp("Total de parcelas do contrato", "totalParcelas", "", { tipo: "number", attrs: 'min="1"', dica: "Vazio = última parcela gerada." })}
    </div>
    <button type="button" class="gc-btn gc-btn--sm" data-previa>Ver prévia</button>
    <div data-lista class="gc-previa-cron"></div>`,
    aoAbrir: (d) => d.querySelector("[data-previa]").addEventListener("click", async () => {
      const lista = d.querySelector("[data-lista]");
      try { const ps = await chamar("/cronograma/previsto", { method: "POST", json: cronogramaDoForm(d.querySelector("form")) }); lista.innerHTML = tabelaCron(ps); }
      catch (err) { lista.innerHTML = `<p class="gc-aviso gc-aviso--erro">${esc(err.message)}</p>`; }
    }),
    aoConfirmar: async (f) => {
      const r = await chamar(`/empresas/${empresaId}/parcelas`, { method: "POST", json: { cronograma: cronogramaDoForm(f) } });
      r.parcelas.forEach((p) => substituir("parcela", p)); st.abertos.add(`e:${empresaId}`); desenharCorpo(); avisar(`${r.parcelas.length} parcela(s) criadas.`);
    } });
}
function cronogramaDoForm(f) {
  const v = fd(f);
  return { quantidade: v.quantidade, primeiroVencimento: v.primeiroVencimento, [v.modo === "total" ? "valorTotal" : "valorParcela"]: v.valor, numeroInicial: v.numeroInicial || null, totalParcelas: v.totalParcelas || null };
}
const tabelaCron = (ps) => `<table class="gc-tab gc-tab--leitura"><thead><tr><th>Parcela</th><th>Vencimento</th><th class="gc-num">Valor</th></tr></thead><tbody>${ps.map((p) => `<tr><td>${p.numero}/${p.total}</td><td>${fmtData(p.vencimento)}</td><td class="gc-num">${fmtBRL(p.valor)}</td></tr>`).join("")}</tbody><tfoot><tr><td colspan="2">Total</td><td class="gc-num">${fmtBRL(ps.reduce((s, p) => s + Math.round(p.valor * 100), 0) / 100)}</td></tr></tfoot></table>`;

function formDespesa() {
  dialogo({ titulo: "Nova despesa", html: `
    ${cmp("Descrição", "descricao", "", { req: true, attrs: 'maxlength="300"' })}
    <div class="gc-grade-campos">${cmp("Valor estimado", "valor_estimado", "", { req: true, attrs: 'inputmode="decimal"' })}${cmp("Mês de referência", "mes", st.ym, { tipo: "month", req: true })}${cmp("Valor pago (se informado)", "valor_pago", "", { attrs: 'inputmode="decimal"' })}</div>
    ${cmp("Situação", "situacao", "", { attrs: 'maxlength="200"' })}${cmp("Observação", "observacao", "", { attrs: 'maxlength="2000"' })}`,
    aoConfirmar: async (f) => {
      const v = fd(f);
      await criarOuEditar("despesa", null, { descricao: v.descricao, valor_estimado: v.valor_estimado, mes: v.mes, valor_pago: v.valor_pago || null, situacao: v.situacao || null, observacao: v.observacao || null });
      desenharCorpo(); avisar("Despesa adicionada.");
    } });
}

function formCopiarDespesas() {
  const meses = [...new Set(st.dados.despesas.map((d) => String(d.mes).slice(0, 7)))].filter((m) => m !== st.ym).sort().reverse();
  if (!meses.length) { avisar("Não há despesas em outros meses para copiar.", "erro"); return; }
  dialogo({ titulo: `Copiar despesas para ${fmtMes(st.ym)}`, confirmar: "Copiar", html: `
    <label class="gc-campo"><span>Copiar do mês</span><select name="de">${meses.map((m) => `<option value="${m}">${fmtMes(m)} (${st.dados.despesas.filter((d) => String(d.mes).startsWith(m)).length})</option>`).join("")}</select></label>
    <p class="gc-sub">Copia descrição, valor estimado e observação. Valor pago e situação ficam em branco. Despesas com a mesma descrição que já existem em ${fmtMes(st.ym)} não são copiadas de novo. Os valores continuam editáveis.</p>`,
    aoConfirmar: async (f) => {
      const r = await chamar("/despesas/copiar", { method: "POST", json: { de: fd(f).de, para: st.ym } });
      await carregar(); desenharCorpo(); avisar(`${r.copiadas} despesa(s) copiadas${r.ignoradas ? `; ${r.ignoradas} já existiam` : ""}.`);
    } });
}

function confirmarExclusao(ent, id) {
  const reg = achar(ent, id); if (!reg) return;
  let alvo = ""; let junto = "";
  if (ent === "parcela") { const e = achar("empresa", reg.empresa_id); alvo = `a parcela ${reg.numero ?? "—"}/${reg.total ?? "—"} (${fmtBRL(reg.valor)}, venc. ${fmtData(reg.vencimento)}) de ${e?.razao_social ?? ""}`; }
  if (ent === "despesa") alvo = `a despesa “${reg.descricao}” (${fmtBRL(reg.valor_estimado)})`;
  if (ent === "empresa") { const n = (st.idx.parcelasPorEmpresa.get(id) ?? []).length; alvo = `a empresa ${reg.razao_social}`; junto = n ? ` e as ${n} parcela(s) dela` : ""; }
  if (ent === "contrato") { const es = st.idx.empresasPorContrato.get(id) ?? []; const n = es.reduce((s, e) => s + (st.idx.parcelasPorEmpresa.get(e.id) ?? []).length, 0); alvo = `o contrato “${reg.descricao}”`; junto = es.length ? `, ${es.length} empresa(s) e ${n} parcela(s)` : ""; }
  dialogo({ titulo: "Confirmar exclusão", perigo: true, confirmar: "Excluir", html: `<p>Excluir ${esc(alvo)}${esc(junto)}?</p><p class="gc-sub">O registro sai das telas e dos totais, mas continua no histórico de alterações (quem excluiu, quando e o conteúdo anterior).</p>`,
    aoConfirmar: () => tentar(async () => {
      await chamar(`/registros/${ent}/${id}?versao=${reg.versao}`, { method: "DELETE" });
      if (["contrato", "empresa"].includes(ent)) await carregar(); else remover(ent, id);
      desenharCorpo(); avisar("Excluído. O histórico foi mantido.");
    }) });
}

const ROTULO_CAMPO = { nome: "Nome", observacao: "Observação", descricao: "Descrição", data_contrato: "Data do contrato", qtd_lojas: "Lojas", valor_contratado: "Valor contratado", razao_social: "Razão social", cnpj: "CNPJ", ordem: "Ordem", numero: "Nº", total: "De", vencimento: "Vencimento", vencimento_texto: "Vencimento (texto)", valor: "Valor", situacao: "Situação", data_pagamento: "Data de pagamento", mes: "Mês", valor_estimado: "Valor estimado", valor_pago: "Valor pago", status: "Status", cliente_id: "Cliente", contrato_id: "Contrato", empresa_id: "Empresa" };
const fmtV = (k, v) => v == null || v === "" ? "—" : ["valor", "valor_contratado", "valor_estimado", "valor_pago"].includes(k) ? fmtBRL(v) : ["vencimento", "data_pagamento", "data_contrato"].includes(k) ? fmtData(String(v)) : k === "mes" ? fmtMes(String(v).slice(0, 7)) : k === "cnpj" ? fmtCnpj(v) : String(v);
async function abrirHistorico(ent, id) {
  const d = dialogo({ titulo: "Histórico de alterações", largo: true, semRodape: true, html: `<p class="gc-muted">Carregando…</p>` });
  try {
    const linhas = await chamar(`/historico/${ent}/${id}`);
    const ACAO = { criado: "Criado", editado: "Editado", excluido: "Excluído", importado: "Importado" };
    d.querySelector(".gc-dlg-corpo").innerHTML = linhas.length ? `<ol class="gc-hist">${linhas.map((h) => {
      const chaves = h.acao === "editado" ? Object.keys(h.depois ?? {}) : [];
      return `<li><div><b>${ACAO[h.acao] ?? h.acao}</b> · ${new Date(h.em).toLocaleString("pt-BR")} · ${esc(h.ator_nome ?? "—")}</div>
        ${chaves.length ? `<ul>${chaves.map((k) => `<li>${ROTULO_CAMPO[k] ?? k}: <s>${esc(fmtV(k, h.antes?.[k]))}</s> → <b>${esc(fmtV(k, h.depois?.[k]))}</b></li>`).join("")}</ul>` : ""}
        ${h.acao === "criado" && h.depois?.origem?.celula ? `<small class="gc-muted">Origem: planilha, célula ${esc(h.depois.origem.celula)}</small>` : ""}</li>`;
    }).join("")}</ol>` : `<p class="gc-muted">Sem alterações registradas${achar(ent, id)?.importacao_id ? " (registro importado da planilha e ainda não editado)" : ""}.</p>`;
  } catch (err) { d.querySelector(".gc-dlg-corpo").innerHTML = `<p class="gc-aviso gc-aviso--erro">${esc(err.message)}</p>`; }
}

// ---------------------------------------------------------------------------------------------------------------------
// Importação da planilha (prévia → aplicação)
// ---------------------------------------------------------------------------------------------------------------------
const lerBase64 = (arquivo) => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] ?? ""); r.onerror = () => ko(new Error("Não foi possível ler o arquivo.")); r.readAsDataURL(arquivo); });
function abrirImportacao() {
  let previa = null; let corpo = null;
  const d = dialogo({ titulo: "Importar planilha do relatório detalhado", largo: true, confirmar: "Aplicar importação", html: `
    <p class="gc-sub">Lê a planilha original (.xlsx) em blocos — contratos, empresas, parcelas, quadro do mês e despesas estimadas — e mostra a prévia. Nada é gravado antes de você confirmar. Reimportar o mesmo arquivo não duplica registros nem desfaz edições.</p>
    <div class="gc-grade-campos"><label class="gc-campo"><span>Arquivo .xlsx</span><input type="file" name="arquivo" accept=".xlsx"></label>
      ${cmp("Mês das despesas estimadas", "mesDespesas", "", { tipo: "month", dica: "Vazio = o mês do quadro (célula G1)." })}</div>
    <button type="button" class="gc-btn gc-btn--sm" data-gerar>Gerar prévia</button>
    <div data-previa></div>`,
    aoAbrir: (dlg) => {
      dlg.querySelector("[data-ok]").disabled = true;
      dlg.querySelector("[data-gerar]").addEventListener("click", async () => {
        const alvo = dlg.querySelector("[data-previa]");
        const arq = dlg.querySelector('input[name="arquivo"]').files[0];
        if (!arq) { alvo.innerHTML = `<p class="gc-aviso gc-aviso--erro">Escolha o arquivo.</p>`; return; }
        alvo.innerHTML = `<p class="gc-muted">Lendo a planilha…</p>`;
        try {
          corpo = { arquivoNome: arq.name, conteudoBase64: await lerBase64(arq), mesDespesas: dlg.querySelector('input[name="mesDespesas"]').value || null };
          previa = await chamar("/importacoes/previa", { method: "POST", json: corpo });
          alvo.innerHTML = htmlPrevia(previa);
          dlg.querySelector("[data-ok]").disabled = false;
        } catch (err) { previa = null; alvo.innerHTML = `<p class="gc-aviso gc-aviso--erro">${esc(err.message)}</p>`; dlg.querySelector("[data-ok]").disabled = true; }
      });
    },
    aoConfirmar: async () => {
      if (!previa) throw new Error("Gere a prévia antes de aplicar.");
      const r = await chamar("/importacoes", { method: "POST", json: { ...corpo, arquivoSha256: previa.arquivo.sha256 } });
      await carregar(); desenhar();
      const c = r.criados;
      avisar(`Importação aplicada: ${c.clientes} cliente(s), ${c.contratos} contrato(s), ${c.empresas} empresa(s), ${c.parcelas} parcela(s), ${c.despesas} despesa(s) novas${Object.values(r.jaExistiam).some(Boolean) ? "; registros já existentes foram mantidos como estavam" : ""}.`);
    } });
  return d;
}
function htmlPrevia(p) {
  const t = p.resumo.totais; const k = p.resumo.contagens; const q = p.resumo.conferenciaQuadro;
  const linha = (rot, v) => `<tr><td>${rot}</td><td class="gc-num">${v}</td></tr>`;
  return `${p.jaImportado ? `<p class="gc-aviso">Este mesmo arquivo já foi importado em ${new Date(p.jaImportado.em).toLocaleString("pt-BR")}${p.jaImportado.por ? ` por ${esc(p.jaImportado.por)}` : ""}. Aplicar de novo só acrescenta o que ainda não existe.</p>` : ""}
  <div class="gc-grade2">
    <table class="gc-tab gc-tab--leitura"><thead><tr><th>Extraído do arquivo</th><th class="gc-num">Qtd</th></tr></thead><tbody>
      ${linha("Clientes", k.clientes)}${linha("Contratos", k.contratos)}${linha("Empresas", k.empresas)}${linha("Parcelas", k.parcelas)}${linha("Despesas estimadas", k.despesas)}${linha("Linhas do quadro mensal", k.linhasQuadro)}</tbody></table>
    <table class="gc-tab gc-tab--leitura"><thead><tr><th>Valores recalculados do arquivo</th><th class="gc-num">Valor</th></tr></thead><tbody>
      ${linha("Total de todas as parcelas", fmtBRL(t.parcelasValor))}
      ${linha(`Cobranças previstas em ${fmtMes(t.mesQuadro)} (cronogramas)`, `${t.cronogramaMesQtd} · ${fmtBRL(t.cronogramaMesValor)}`)}
      ${linha("Quadro mensal da planilha (G–J)", `${t.quadroQtd} · ${fmtBRL(t.quadroValor)}`)}
      ${linha(`Despesas estimadas (${fmtMes(t.mesDespesas)})`, fmtBRL(t.despesasValor))}
      ${linha("Diferença projetada", fmtBRL(t.diferencaProjetada))}</tbody></table>
  </div>
  <p class="gc-sub">Quadro mensal × cronogramas: <b>${q.conferidas}</b> conferidas, <b>${q.divergentes}</b> divergentes, <b>${q.semCronograma}</b> sem cronograma, <b>${q.foraDoQuadro}</b> fora do quadro. Situações distintas preservadas: ${p.resumo.situacoesDistintas}. Datas de pagamento lidas da situação: ${p.resumo.datasPagamento.extraidas} (${p.resumo.datasPagamento.inferidasSemAno} sem ano, deduzido do vencimento).</p>
  <p class="gc-sub">Novos nesta aplicação: ${Object.entries(p.novos).map(([x, n]) => `${n} ${x}`).join(" · ")}.</p>
  ${p.avisos.length ? `<div class="gc-aviso"><b>Avisos</b><ul>${p.avisos.map((a) => `<li>${esc(a)}</li>`).join("")}</ul></div>` : ""}
  ${p.conferencias.length ? `<div class="gc-aviso"><b>${p.conferencias.length} pendência(s) de conferência</b> (viram itens em Cobranças do Mês):<ul>${p.conferencias.map((c) => `<li>${esc(c.descricao)}</li>`).join("")}</ul></div>` : `<p class="gc-aviso gc-aviso--ok">Nenhuma divergência entre o quadro mensal e os cronogramas.</p>`}
  ${p.resumo.contratosDiferenca.length ? `<div class="gc-aviso gc-aviso--info"><b>Contratos com soma das parcelas diferente do valor contratado</b> (sinalizado, não corrigido):<ul>${p.resumo.contratosDiferenca.map((c) => `<li>${esc(c.descricao)} — ${c.valorContratado == null ? "valor contratado não informado" : `contratado ${fmtBRL(c.valorContratado)}, parcelas ${fmtBRL(c.somaParcelas)} (${c.diferenca > 0 ? "+" : ""}${fmtBRL(c.diferenca)})`}${c.lojas != null && c.lojas !== c.empresas ? ` · ${c.lojas} loja(s) × ${c.empresas} empresa(s)` : ""}</li>`).join("")}</ul></div>` : ""}
  <details><summary>Contratos lidos (${p.contratos.length})</summary><div class="gc-rolagem"><table class="gc-tab gc-tab--leitura"><thead><tr><th>Cliente</th><th>Contrato</th><th>Empresas</th><th class="gc-num">Contratado</th></tr></thead><tbody>
    ${p.contratos.map((c) => `<tr><td>${esc(c.cliente)}</td><td>${esc(c.descricao)} <small class="gc-muted">${c.celula}</small></td><td>${c.empresas.map((e) => `${esc(e.razaoSocial)}${e.cnpj ? ` (${fmtCnpj(e.cnpj)})` : ""} — ${e.parcelas} parc. · ${fmtBRL(e.soma)}`).join("<br>")}</td><td class="gc-num">${fmtBRL(c.valorContratado)}</td></tr>`).join("")}</tbody></table></div></details>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Permissões (só SuperAdmin)
// ---------------------------------------------------------------------------------------------------------------------
async function abrirPermissoes() {
  const d = dialogo({ titulo: "Permissões da Gestão Crescer", largo: true, semRodape: true, html: `<p class="gc-muted">Carregando…</p>` });
  try {
    const r = await chamar("/permissoes");
    const corpo = d.querySelector(".gc-dlg-corpo");
    corpo.innerHTML = `<p class="gc-sub">Somente contas com acesso ativo ao Painel Administrativo. Ter o Painel não dá acesso à Gestão Crescer.</p>
      <table class="gc-tab gc-tab--leitura"><thead><tr><th>Conta</th>${Object.values(r.catalogo).map((x) => `<th>${esc(x)}</th>`).join("")}</tr></thead><tbody>
      ${r.usuarios.map((u) => `<tr data-u="${u.id}"><td>${esc(u.nome ?? "—")}<br><small class="gc-muted">${esc(u.email ?? "")}</small></td>${Object.keys(r.catalogo).map((p) => `<td><input type="checkbox" data-p="${p}" ${u.permissoes.includes(p) ? "checked" : ""} aria-label="${esc(r.catalogo[p])}"></td>`).join("")}</tr>`).join("") || `<tr><td colspan="4" class="gc-muted">Nenhuma conta com Painel Administrativo.</td></tr>`}</tbody></table>`;
    corpo.addEventListener("change", async (ev) => {
      const tr = ev.target.closest("tr[data-u]"); if (!tr) return;
      const permissoes = [...tr.querySelectorAll("input[data-p]:checked")].map((x) => x.dataset.p);
      try { await chamar(`/permissoes/${tr.dataset.u}`, { method: "PUT", json: { permissoes } }); avisar("Permissões salvas."); }
      catch (err) { avisar(err.message, "erro"); }
    });
  } catch (err) { d.querySelector(".gc-dlg-corpo").innerHTML = `<p class="gc-aviso gc-aviso--erro">${esc(err.message)}</p>`; }
}

// ---------------------------------------------------------------------------------------------------------------------
let toastT = null;
function avisar(texto, tom = "ok") {
  const t = host?.querySelector("#gc-toast"); if (!t) return;
  t.textContent = texto; t.className = `gc-toast gc-toast--${tom} gc-toast--on`;
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("gc-toast--on"), tom === "erro" ? 7000 : 3500);
}
