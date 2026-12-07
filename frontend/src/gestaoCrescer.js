// GESTÃO CRESCER — aba do Painel Administrativo (mesmo shell, mesma API com Bearer, sem contexto de empresa).
// Substitui a planilha "Relatório Detalhado" da equipe administrativa: Visão Geral, Contratos e Parcelas, Cobranças do
// Mês e Despesas. Edição direto na tabela (salva ao sair do campo), com versão por registro e histórico no servidor.
// As situações são INFORMADAS pela equipe — nunca conciliação bancária. O servidor confere todas as permissões de novo.
import {
  CATEGORIAS, categoriaDe, indexar, arvore, cobrancasDoMes, despesasDoMes, visaoGeral, pendencias, situacoesUsadas,
  totaisContrato, subtotalEmpresa, fmtBRL, fmtNum, fmtData, fmtCnpj, fmtMes, MESES, deslocarMes, parseDinheiro,
} from "./gestaoCrescerModelo.js";
import {
  estadoParcela, saldoDe, saldoEmpresa, saldoContrato, saldoCliente, carteira, indicadoresComerciais, resultadoPeriodo,
  serieMensal, centralAtencao, ESTADOS_PARCELA, TIPOS_DESPESA, RECORRENCIAS, ESTADOS_DESPESA, estadoDespesa,
  despesasFiltradas, sugerirCategoria, GRUPOS_DRE, MODOS_DRE, periodo, periodoAnterior, dre, compararDre,
  analiseVertical, periodoDespesas, ordenarDespesas, PERSPECTIVAS,
} from "./gestaoCrescerFinanceiro.js";

let host = null, api = null, revogado = null, vivo = false;
const hojeIso = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const filtroDesp = () => ({ ym: "", de: "", ate: "", categoria: "", estado: "", busca: "", ordem: "padrao:asc", perspectiva: "projetado", vista: "compacta", analise: "1" });
const st = {
  eu: null, dados: null, idx: null, aba: "visao", ym: hojeIso().slice(0, 7), erro: null,
  filtros: {
    contratos: { busca: "", categoria: "", de: "", ate: "", estado: "", divergentes: "" },
    mes: { cliente: "", empresa: "", categoria: "", diaDe: "", diaAte: "" },
    "desp-fixa": filtroDesp(), "desp-administrativa": filtroDesp(),
  },
  dre: { tipo: "mes", de: "", ate: "", modo: "projetado", comparar: "" },
  abertos: new Set(),
  despAbertas: new Set(),
};
const ABAS = [
  { id: "visao", rotulo: "Visão Geral" },
  { id: "contratos", rotulo: "Contratos e Parcelas" },
  { id: "mes", rotulo: "Cobranças do Mês" },
  { id: "desp-fixa", rotulo: "Despesas Fixas", tipo: "fixa" },
  { id: "desp-administrativa", rotulo: "Despesas Administrativas", tipo: "administrativa" },
  { id: "dre", rotulo: "DRE" },
];
const tipoDaAba = (aba) => ABAS.find((a) => a.id === aba)?.tipo ?? null;

// Valor monetário que NUNCA transborda nem é cortado: "R$" e o número são blocos separados que podem quebrar de linha
// entre si quando o espaço acaba; o tamanho da fonte acompanha a largura do cartão (container query no CSS).
const nf2 = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const moeda = (v, { sinal = false } = {}) => {
  if (v == null || v === "") return `<span class="gc-valor">—</span>`;
  const n = Number(v);
  const s = n < 0 ? "−" : sinal && n > 0 ? "+" : "";
  return `<span class="gc-valor${n < 0 ? " gc-valor--neg" : ""}"><span class="gc-rs">${s}R$</span> <span class="gc-n">${nf2.format(Math.abs(n))}</span></span>`;
};
const fmtPct = (v) => (v == null || !Number.isFinite(Number(v)) ? "—" : `${Number(v).toFixed(2).replace(".", ",").replace("-", "−")}%`);
const barraProgresso = (pctV, rot) => `<span class="gc-prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pctV ?? 0)}" aria-label="${esc(rot)}"><span style="width:${Math.min(100, Math.max(0, pctV ?? 0))}%"></span></span>`;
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
    <div class="gc-aviso">Sua conta não tem acesso à Gestão Crescer. O acesso é automático para contas com o Painel Administrativo ativo; se o seu foi desativado, fale com um SuperAdmin.</div></div>`;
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
  const tipo = tipoDaAba(st.aba);
  const fn = tipo ? htmlDespesas : { visao: htmlVisao, contratos: htmlContratos, mes: htmlMes, dre: htmlDre }[st.aba];
  corpo.innerHTML = fn(tipo);
  if (st.aba === "contratos") { desenharListaContratos(); ligarFiltros(corpo, "contratos", desenharListaContratos); }
  if (st.aba === "mes") { desenharTabelaMes(); ligarFiltros(corpo, "mes", desenharTabelaMes); }
  if (tipo) { desenharTabelaDespesas(); ligarFiltros(corpo, st.aba, (campo) => (campo === "ym" ? desenharCorpo() : desenharTabelaDespesas())); }
  if (st.aba === "dre") { desenharDre(); ligarFiltrosDre(corpo); }
  const bolinha = host.querySelector('[data-aba="mes"] .gc-bolinha');
  const n = pendencias(st.dados, st.ym).length;
  if (bolinha) { if (n) bolinha.textContent = n; else bolinha.remove(); }
}

function ligarFiltros(corpo, grupo, redesenhar) {
  let t = null;
  corpo.querySelectorAll(`[data-filtro]`).forEach((inp) => {
    const ev = inp.tagName === "SELECT" || inp.type === "month" || inp.type === "number" || inp.type === "checkbox" ? "change" : "input";
    inp.addEventListener(ev, (e) => {
      e.stopPropagation();
      st.filtros[grupo][inp.dataset.filtro] = inp.type === "checkbox" ? (inp.checked ? "1" : "") : inp.value;
      clearTimeout(t); t = setTimeout(() => redesenhar(inp.dataset.filtro), ev === "input" ? 120 : 0);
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
  const hoje = hojeIso();
  const vazio = !st.dados.parcelas.length && !st.dados.despesas.length;
  const k = carteira(st.dados, hoje, st.idx);
  const ind = indicadoresComerciais(st.dados, st.ym, hoje, st.idx);
  const res = resultadoPeriodo(st.dados, st.ym, hoje);
  const av = analiseVertical(st.dados, { de: st.ym, ate: st.ym, perspectiva: "projetado" }, hoje, st.idx);
  const atencao = centralAtencao(st.dados, st.ym, hoje, st.idx);
  const kpi = (rot, val, sub = "", tom = "", destino = null) => `<div class="gc-kpi ${tom ? `gc-kpi--${tom}` : ""}${destino ? " gc-kpi--link" : ""}" ${destino ? `role="button" tabindex="0" data-acao="ir" data-destino='${esc(JSON.stringify(destino))}' title="Ver detalhes"` : ""}>
    <span class="gc-kpi-rot">${rot}</span><strong class="gc-kpi-val">${val}</strong>${sub ? `<span class="gc-kpi-sub">${sub}</span>` : ""}</div>`;
  const nomeMes = fmtMes(st.ym);
  return `<div class="gc-barra-topo">${seletorMes()}<span class="gc-espaco"></span>${botoesRelatorio()}</div>
  ${vazio ? `<div class="gc-aviso gc-aviso--info">Nenhum registro ainda. ${pode("gestao.importar") ? "Use <b>Importar planilha</b> para trazer o relatório atual, ou cadastre os contratos em <b>Contratos e Parcelas</b>." : ""}</div>` : ""}

  <section class="gc-secao" aria-labelledby="gc-a"><header class="gc-secao-cab"><h2 id="gc-a">Carteira</h2><span class="gc-etiqueta gc-etiqueta--acum">Acumulado · todas as datas</span></header>
    <div class="gc-kpis">
      ${kpi("Valor contratado", moeda(k.valorContratado), `${k.contratosSemValor ? `${k.contratosSemValor} contrato(s) sem valor informado` : "todos os contratos com valor"}`)}
      ${kpi("Soma das parcelas", moeda(k.somaParcelas), `${k.qtd} parcela(s) · ${k.diferencaContratadoParcelas ? `diferença de ${fmtBRL(Math.abs(k.diferencaContratadoParcelas))} × contratado` : "igual ao contratado"}`, "", { aba: "contratos", filtros: { divergentes: k.diferencaContratadoParcelas ? "1" : "" } })}
      ${kpi("Pago informado", moeda(k.pago), `${fmtPct(k.pctRecebido)} recebido · ${k.qtdPagas} paga(s)${k.qtdParciais ? ` · ${k.qtdParciais} parcial(is)` : ""}`, "ok", { aba: "contratos", filtros: { estado: "pago" } })}
      ${kpi("Saldo pendente", moeda(k.pendente), `${k.qtdPendentes} parcela(s) em aberto`, "destaque", { aba: "contratos", filtros: { estado: "pendente" } })}
      ${kpi("Vencido", moeda(k.vencido), `${fmtPct(k.pctVencido)} da carteira · ${k.qtdVencidas} parcela(s)`, k.vencido ? "bad" : "", { aba: "contratos", filtros: { estado: "vencido" } })}
      ${kpi("A vencer", moeda(k.aVencer), `${k.qtdAVencer} parcela(s)`, "", { aba: "contratos", filtros: { estado: "a_vencer" } })}
      ${kpi("Situação desconhecida", moeda(k.desconhecido), `${k.qtdDesconhecidas} vencida(s) sem situação informada — não é inadimplência confirmada`, k.desconhecido ? "warn" : "", { aba: "contratos", filtros: { estado: "desconhecido" } })}
    </div>
    <div class="gc-prog-linha">${barraProgresso(k.pctRecebido, "Percentual recebido da carteira")}<span>${fmtPct(k.pctRecebido)} recebido · ${fmtPct(k.pctVencido)} vencido</span></div>
  </section>

  <section class="gc-secao" aria-labelledby="gc-b"><header class="gc-secao-cab"><h2 id="gc-b">Indicadores comerciais</h2><span class="gc-etiqueta gc-etiqueta--acum">Acumulado</span></header>
    <div class="gc-kpis gc-kpis--compactos">
      ${kpi("Clientes", String(ind.clientes), `${ind.clientesComSaldo} com saldo em aberto`)}
      ${kpi("Contratos", String(ind.contratos), `${ind.contratosAtivosNoMes} com cobrança em ${nomeMes.toLowerCase()}`)}
      ${kpi("Empresas atendidas", String(ind.empresas), `${ind.parcelas} parcelas`)}
      ${kpi("Ticket médio por contrato", moeda(ind.ticketMedioContrato), "soma das parcelas ÷ contratos")}
      ${kpi("Ticket médio por parcela", moeda(ind.ticketMedioParcela))}
      ${kpi(`Novos contratos em ${MESES[Number(st.ym.slice(5, 7)) - 1].toLowerCase()}`, String(ind.novosContratos), ind.novosContratos ? `${fmtBRL(ind.novosContratosValor)} contratados` : "pela data do contrato")}
      ${kpi("Contratos encerrando", String(ind.contratosEncerrando), "última parcela nos próximos 2 meses")}
      ${kpi("Parcelas × contratado", String(ind.contratosDivergentes), "contratos com soma diferente", ind.contratosDivergentes ? "warn" : "", { aba: "contratos", filtros: { divergentes: "1" } })}
    </div>
  </section>

  <section class="gc-secao" aria-labelledby="gc-c"><header class="gc-secao-cab"><h2 id="gc-c">Resultado de ${nomeMes}</h2><span class="gc-etiqueta gc-etiqueta--mes">Mês</span></header>
    <div class="gc-grade-res">
      <div class="gc-res-col"><h3 class="gc-h3">Competência <small class="gc-muted">(vencimento das parcelas · mês das despesas)</small></h3>
        <dl class="gc-dl">
          <dt>Receita prevista <small class="gc-muted">(faturamento bruto previsto)</small></dt><dd>${moeda(res.receitaPrevista)}</dd>
          <dt>(−) Despesas fixas <small class="gc-muted" title="Despesas fixas previstas ÷ faturamento bruto previsto do mês — o mesmo % da aba Despesas Fixas e do DRE">${fmtPct(av.consolidado.fixas.pct)}</small></dt><dd>${moeda(-res.despesasFixas)}</dd>
          <dt>(−) Despesas administrativas <small class="gc-muted" title="Despesas administrativas previstas ÷ faturamento bruto previsto do mês">${fmtPct(av.consolidado.administrativas.pct)}</small></dt><dd>${moeda(-res.despesasAdministrativas)}</dd>
          <dt>Despesas ÷ faturamento bruto</dt><dd>${fmtPct(av.consolidado.total.pct)}</dd>
          <dt class="gc-dl-total">Resultado projetado</dt><dd class="gc-dl-total">${moeda(res.resultadoProjetado)}</dd>
          <dt>Margem projetada</dt><dd>${fmtPct(res.margemProjetada)}</dd>
          <dt>Já recebido das parcelas do mês</dt><dd>${moeda(res.recebidoDoMes)}</dd>
        </dl></div>
      <div class="gc-res-col"><h3 class="gc-h3">Caixa <small class="gc-muted">(data de pagamento informada)</small></h3>
        <dl class="gc-dl">
          <dt>Recebido no mês</dt><dd>${moeda(res.recebidoCaixa)}</dd>
          <dt>(−) Despesas pagas no mês</dt><dd>${moeda(-res.despesasPagasCaixa)}</dd>
          <dt class="gc-dl-total">Resultado realizado em caixa</dt><dd class="gc-dl-total">${moeda(res.resultadoCaixa)}</dd>
          <dt>Margem de caixa</dt><dd>${fmtPct(res.margemCaixa)}</dd>
        </dl>
        ${res.caixaIncompleto ? `<p class="gc-aviso gc-aviso--info gc-aviso--mini">Caixa incompleto: ${res.parcelasPagasSemData ? `${res.parcelasPagasSemData} parcela(s) do mês informadas como pagas sem data (${fmtBRL(res.valorPagoSemData)})` : ""}${res.parcelasPagasSemData && res.despesasPagasSemData ? " e " : ""}${res.despesasPagasSemData ? `${res.despesasPagasSemData} despesa(s) paga(s) sem data` : ""} ficam fora até a data ser informada.</p>` : ""}
      </div>
    </div>
    <p class="gc-sub">Projeção gerencial: não é saldo bancário nem lucro contábil. A receita por competência usa o mês do vencimento (regra provisória).</p>
  </section>

  <section class="gc-secao" aria-labelledby="gc-d"><header class="gc-secao-cab"><h2 id="gc-d">Gráficos</h2><span class="gc-etiqueta gc-etiqueta--mes">12 meses até ${nomeMes.toLowerCase()}</span></header>
    <div class="gc-grade2">
      <div class="gc-bloco gc-bloco--plano"><h3 class="gc-h3">Receita, despesas e resultado por mês</h3>${graficoMensal(serieMensal(st.dados, st.ym, 12, hoje))}</div>
      <div class="gc-bloco gc-bloco--plano"><h3 class="gc-h3">Composição da carteira</h3>${graficoCarteira(k)}</div>
    </div>
  </section>

  <section class="gc-secao" aria-labelledby="gc-e"><header class="gc-secao-cab"><h2 id="gc-e">Central de atenção</h2><span class="gc-muted">${atencao.length ? `${atencao.length} ponto(s)` : "nada pendente"}</span></header>
    ${atencao.length ? `<ul class="gc-atencao">${atencao.map((x) => `<li><button class="gc-atencao-item gc-atencao--${x.nivel}" data-acao="ir" data-destino='${esc(JSON.stringify(x.destino))}'>
      <span class="gc-atencao-tit">${esc(x.titulo)}</span><span class="gc-atencao-num">${x.qtd}</span>${x.valor != null ? `<span class="gc-atencao-val">${moeda(x.valor)}</span>` : ""}
      ${x.dica ? `<span class="gc-atencao-dica">${esc(x.dica)}</span>` : ""}<span class="gc-atencao-ir" aria-hidden="true">→</span></button></li>`).join("")}</ul>` : `<p class="gc-muted">Nenhum ponto de atenção.</p>`}
  </section>`;
}

/** Barras agrupadas por mês (receita prevista × despesas previstas) + linha do resultado. Clique no mês = vai para o mês. */
function graficoMensal(serie) {
  const W = 640, H = 240, ml = 8, mr = 8, mt = 14, mb = 30;
  const max = Math.max(1, ...serie.flatMap((s) => [s.receita, s.despesas, Math.abs(s.resultado)]));
  const min = Math.min(0, ...serie.map((s) => s.resultado));
  const esc2 = (v) => mt + ((max - v) / (max - min)) * (H - mt - mb);
  const larg = (W - ml - mr) / serie.length;
  const bw = Math.max(4, larg * 0.32);
  const y0 = esc2(0);
  const barras = serie.map((s, i) => {
    const x = ml + i * larg + larg / 2;
    const sel = s.ym === st.ym;
    const dica = `${fmtMes(s.ym)} — receita prevista ${fmtBRL(s.receita)} · recebido ${fmtBRL(s.recebido)} · despesas ${fmtBRL(s.despesas)} · resultado ${fmtBRL(s.resultado)}`;
    return `<g class="gc-g-mes${sel ? " gc-g-mes--sel" : ""}" data-acao="mes-ir" data-ym="${s.ym}" tabindex="0" role="button" aria-label="${esc(dica)}"><title>${esc(dica)}</title>
      <rect class="gc-g-fundo" x="${x - larg / 2}" y="${mt}" width="${larg}" height="${H - mt - mb}"></rect>
      <rect class="gc-g-receita" x="${x - bw - 1}" y="${esc2(s.receita)}" width="${bw}" height="${Math.max(0, y0 - esc2(s.receita))}" rx="2"></rect>
      <rect class="gc-g-recebido" x="${x - bw - 1}" y="${esc2(s.recebido)}" width="${bw}" height="${Math.max(0, y0 - esc2(s.recebido))}" rx="2"></rect>
      <rect class="gc-g-despesa" x="${x + 1}" y="${esc2(s.despesas)}" width="${bw}" height="${Math.max(0, y0 - esc2(s.despesas))}" rx="2"></rect>
      <text class="gc-g-rot" x="${x}" y="${H - 10}" text-anchor="middle">${MESES[Number(s.ym.slice(5, 7)) - 1].slice(0, 3)}${s.ym.slice(5, 7) === "01" ? `/${s.ym.slice(2, 4)}` : ""}</text></g>`;
  }).join("");
  const pts = serie.map((s, i) => `${ml + i * larg + larg / 2},${esc2(s.resultado)}`).join(" ");
  return `<div class="gc-grafico"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Receita prevista, recebido, despesas e resultado projetado por mês">
    <line class="gc-g-eixo" x1="${ml}" x2="${W - mr}" y1="${y0}" y2="${y0}"></line>${barras}
    <polyline class="gc-g-linha" points="${pts}"></polyline>
    ${serie.map((s, i) => `<circle class="gc-g-ponto${s.resultado < 0 ? " gc-g-ponto--neg" : ""}" cx="${ml + i * larg + larg / 2}" cy="${esc2(s.resultado)}" r="3"><title>${esc(`${fmtMes(s.ym)}: resultado projetado ${fmtBRL(s.resultado)}`)}</title></circle>`).join("")}
  </svg>
  <ul class="gc-legenda gc-legenda--linha"><li><span class="gc-ponto gc-g-receita-bg"></span>Receita prevista</li><li><span class="gc-ponto gc-g-recebido-bg"></span>Recebido (parcelas do mês)</li><li><span class="gc-ponto gc-g-despesa-bg"></span>Despesas previstas</li><li><span class="gc-ponto gc-g-linha-bg"></span>Resultado projetado</li></ul>
  <p class="gc-sub">Clique em um mês para abrir os indicadores dele.</p></div>`;
}

/** Composição da carteira (pago / vencido / a vencer / desconhecido) — cada fatia leva à lista filtrada. */
function graficoCarteira(k) {
  const partes = [["pago", "Pago informado", k.pago - k.excedente, "ok"], ["vencido", "Vencido", k.vencido, "bad"], ["a_vencer", "A vencer", k.aVencer, "info"], ["desconhecido", "Situação desconhecida", k.desconhecido, "warn"]];
  const tot = partes.reduce((s, p) => s + Math.max(0, p[2]), 0) || 1;
  let ac = 0;
  const R = 70, C = 2 * Math.PI * R;
  const fatias = partes.filter((p) => p[2] > 0).map(([chave, rot, v, cor]) => {
    const len = (v / tot) * C; const off = C - ac; ac += len;
    return `<circle class="gc-fatia gc-fatia--${cor}" r="${R}" cx="90" cy="90" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${off}" data-acao="ir" data-destino='${esc(JSON.stringify({ aba: "contratos", filtros: { estado: chave } }))}' tabindex="0" role="button" aria-label="${esc(`${rot}: ${fmtBRL(v)}`)}"><title>${esc(`${rot}: ${fmtBRL(v)} (${Math.round((v / tot) * 100)}%)`)}</title></circle>`;
  }).join("");
  return `<div class="gc-rosca"><svg viewBox="0 0 180 180" role="img" aria-label="Composição da carteira"><g transform="rotate(-90 90 90)">${fatias}</g></svg>
    <ul class="gc-legenda">${partes.map(([chave, rot, v, cor]) => `<li><button class="gc-link gc-link--leg" data-acao="ir" data-destino='${esc(JSON.stringify({ aba: "contratos", filtros: { estado: chave } }))}'><span class="gc-ponto gc-fatia-bg--${cor}"></span>${rot}</button> ${moeda(v)} <span class="gc-muted">(${Math.round((Math.max(0, v) / tot) * 100)}%)</span></li>`).join("")}</ul></div>`;
}

/** Drill-down: abre a aba de destino com os filtros dados (limpando os demais filtros daquela aba). */
function irPara(destino) {
  if (!destino?.aba) return;
  // Pontos de atenção de despesas: abre a aba (fixas/administrativas) que de fato tem itens.
  if (destino.abaAlt) {
    const t = tipoDaAba(destino.aba);
    const vazio = !despesasFiltradas(st.dados, t, { ...destino.filtros }, hojeIso()).linhas.length;
    if (vazio) destino = { ...destino, aba: destino.abaAlt };
    destino = { ...destino, filtros: { ym: "todos", ...destino.filtros } };
  }
  st.aba = destino.aba;
  if (st.filtros[destino.aba]) {
    const vazio = Object.fromEntries(Object.keys(st.filtros[destino.aba]).map((k) => [k, ""]));
    st.filtros[destino.aba] = { ...vazio, ...(destino.filtros ?? {}) };
  }
  desenhar();
  host.querySelector("#gc-corpo")?.scrollIntoView({ block: "start", behavior: "smooth" });
}
const chip = (p) => { const k = categoriaDe(p); return `<span class="gc-chip gc-cat--${k}" title="${CATEGORIAS[k]}">${esc(p.situacao?.trim() || "Não informado")}</span>`; };

// ---------------------------------------------------------------------------------------------------------------------
// CONTRATOS E PARCELAS
// ---------------------------------------------------------------------------------------------------------------------
function htmlContratos() {
  const f = st.filtros.contratos;
  return `<div class="gc-filtros">
    <input type="search" data-filtro="busca" value="${esc(f.busca)}" placeholder="Buscar cliente, empresa ou CNPJ" aria-label="Buscar cliente, empresa ou CNPJ" class="gc-busca">
    <select data-filtro="categoria" aria-label="Situação"><option value="">Todas as situações</option>${Object.entries(CATEGORIAS).map(([k, r]) => `<option value="${k}" ${f.categoria === k ? "selected" : ""}>${r}</option>`).join("")}<option value="deduzida" ${f.categoria === "deduzida" ? "selected" : ""}>Data de pagamento com ano deduzido</option></select>
    <select data-filtro="estado" aria-label="Saldo"><option value="">Todos os saldos</option>${[["pendente", "Com saldo pendente"], ...Object.entries(ESTADOS_PARCELA), ["parcial", "Pagamento parcial"]].map(([k, r]) => `<option value="${k}" ${f.estado === k ? "selected" : ""}>${r}</option>`).join("")}</select>
    <label class="gc-rot-inline">Vencimento de <input type="month" data-filtro="de" value="${esc(f.de)}"></label>
    <label class="gc-rot-inline">até <input type="month" data-filtro="ate" value="${esc(f.ate)}"></label>
    <label class="gc-check"><input type="checkbox" data-filtro="divergentes" ${f.divergentes ? "checked" : ""}> Parcelas ≠ contratado</label>
    <span class="gc-espaco"></span>
    <button class="gc-btn gc-btn--sm gc-btn--quieto" data-acao="expandir">Expandir tudo</button>
    <button class="gc-btn gc-btn--sm gc-btn--quieto" data-acao="recolher">Recolher tudo</button>
    <button class="gc-btn gc-btn--sm" data-acao="exportar-saldos">Exportar Excel</button>
    ${podeEditar() ? `<button class="gc-btn gc-btn--sm" data-acao="novo-cliente">+ Cliente</button><button class="gc-btn gc-btn--sm gc-btn--primario" data-acao="novo-contrato">+ Contrato</button>` : ""}
  </div>
  <p class="gc-contagem" id="gc-contagem"></p>
  <datalist id="gc-situacoes">${situacoesUsadas(st.dados).map((s) => `<option value="${esc(s)}">`).join("")}</datalist>
  <div id="gc-lista"></div>`;
}

/** Árvore com os filtros desta aba (situação, período, saldo, divergência). */
function arvoreContratos() {
  const f = st.filtros.contratos; const hoje = hojeIso();
  const predicado = f.estado ? (p) => {
    const e = estadoParcela(p, hoje);
    return f.estado === "pendente" ? e.estado !== "pago" : f.estado === "parcial" ? e.parcial : e.estado === f.estado;
  } : null;
  const contratoPredicado = f.divergentes ? (k) => { const t = totaisContrato(st.idx, k); return t.diferenca != null && t.diferenca !== 0; } : null;
  return arvore(st.dados, { ...f, predicado, contratoPredicado }, st.idx);
}
const filtrosContratosAtivos = () => { const f = st.filtros.contratos; return !!(f.busca || f.categoria || f.de || f.ate || f.estado || f.divergentes); };

function desenharListaContratos() {
  const alvo = host.querySelector("#gc-lista"); if (!alvo) return;
  const auto = filtrosContratosAtivos();
  const grupos = arvoreContratos();
  let nCtr = 0, nEmp = 0;
  const exibidas = [];
  for (const g of grupos) for (const k of g.contratos) { nCtr++; for (const e of k.empresas) { nEmp++; exibidas.push(...e.parcelas); } }
  const sf = saldoDe(exibidas, hojeIso());
  host.querySelector("#gc-contagem").innerHTML = `${grupos.length} cliente(s) · ${nCtr} contrato(s) · ${nEmp} empresa(s) · ${sf.qtd} parcela(s) ${auto ? "<b>filtradas</b>" : "exibidas"} · total ${fmtBRL(sf.total)} · pago ${fmtBRL(sf.pago)} · saldo ${fmtBRL(sf.pendente)}${auto ? ` <span class="gc-muted">— nos cabeçalhos, os valores são sempre do contrato/empresa INTEIRO; o “filtrado” aparece no rodapé de cada tabela.</span>` : ""}`;
  if (!grupos.length) { alvo.innerHTML = `<div class="gc-vazio">${st.dados.contratos.length ? "Nada encontrado com estes filtros." : "Nenhum contrato cadastrado ainda."}</div>`; return; }
  const ed = podeEditar();
  alvo.innerHTML = grupos.map((g) => `<section class="gc-cli">
    <div class="gc-cli-cab"><h3>${esc(g.cliente.nome)}</h3><span class="gc-muted">${g.contratos.length} contrato(s)</span>
      ${g.cliente.observacao ? `<span class="gc-obs">${esc(g.cliente.observacao)}</span>` : ""}
      <span class="gc-espaco"></span>${ed ? `<button class="gc-link" data-acao="editar-cliente" data-id="${g.cliente.id}">Editar cliente</button>` : ""}
      <button class="gc-link" data-acao="historico" data-ent="cliente" data-id="${g.cliente.id}">Histórico</button></div>
    <div class="gc-saldo-linha" data-tot="saldo-cli:${g.cliente.id}">${htmlSaldoLinha(saldoCliente(st.idx, g.cliente.id, hojeIso()), "do cliente")}</div>
    ${g.contratos.map((k) => htmlContrato(k, auto, ed)).join("") || `<p class="gc-muted gc-pad">Sem contratos.</p>`}
  </section>`).join("");
}

/** Linha-resumo de saldo (cliente, contrato, empresa): subtotal, pago, saldo e barra de progresso. */
function htmlSaldoLinha(s, de) {
  return `<span class="gc-saldo-it"><small>Subtotal</small>${moeda(s.total)}</span>
  <span class="gc-saldo-it gc-saldo-it--ok"><small>Pago informado</small>${moeda(s.pago)}</span>
  <span class="gc-saldo-it gc-saldo-it--destaque"><small>Saldo pendente</small>${moeda(s.pendente)}</span>
  <span class="gc-saldo-prog">${barraProgresso(s.pctRecebido, `Percentual recebido ${de}`)}<small>${fmtPct(s.pctRecebido)} recebido</small></span>`;
}
/** Detalhe visível ao expandir: vencido, a vencer, desconhecido e contagens. */
function htmlSaldoDetalhe(s) {
  return `<span><small>Saldo vencido</small>${moeda(s.vencido)}</span><span><small>A vencer</small>${moeda(s.aVencer)}</span>
  <span><small>Situação desconhecida</small>${moeda(s.desconhecido)}</span>
  <span class="gc-saldo-cont"><b>${s.qtdPagas}</b> paga(s) · <b>${s.qtdPendentes}</b> pendente(s) · <b>${s.qtdVencidas}</b> vencida(s)${s.qtdDesconhecidas ? ` · <b>${s.qtdDesconhecidas}</b> vencida(s) sem situação` : ""}${s.qtdParciais ? ` · <b>${s.qtdParciais}</b> com pagamento parcial` : ""}${s.excedente ? ` · <span class="gc-chip gc-chip--warn">pago a mais ${fmtBRL(s.excedente)}</span>` : ""}</span>`;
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
  const s = saldoContrato(st.idx, k, hojeIso());
  return `<details class="gc-ctr" data-key="${key}" ${auto || st.abertos.has(key) ? "open" : ""}>
    <summary><span class="gc-seta-exp" aria-hidden="true"></span>
      <div class="gc-ctr-tit"><strong>${esc(k.descricao)}</strong>
        <span class="gc-ctr-meta">${k.data_contrato ? `${fmtData(k.data_contrato)} · ` : ""}${k.qtd_lojas != null ? `${k.qtd_lojas} loja(s) · ` : ""}contratado <b>${fmtBRL(k.valor_contratado)}</b> · parcelas <b data-tot="ctr-soma:${k.id}">${fmtBRL(t.somaParcelas)}</b> · ${t.empresas} empresa(s)</span>
        <span class="gc-badges" data-tot="ctr-badges:${k.id}">${badgesContrato(k, t)}</span>
        <span class="gc-saldo-linha gc-saldo-linha--ctr" data-tot="saldo-ctr:${k.id}">${htmlSaldoLinha(s, "do contrato")}</span></div>
      <span class="gc-acoes-linha">${ed ? `<button class="gc-link" data-acao="editar-contrato" data-id="${k.id}">Editar</button><button class="gc-link" data-acao="nova-empresa" data-id="${k.id}">+ Empresa</button>` : ""}
        <button class="gc-link" data-acao="historico" data-ent="contrato" data-id="${k.id}">Histórico</button>
        ${ed ? `<button class="gc-link gc-link--perigo" data-acao="excluir" data-ent="contrato" data-id="${k.id}">Excluir</button>` : ""}</span>
    </summary>
    <div class="gc-saldo-det" data-tot="saldo-ctr-det:${k.id}">${htmlSaldoDetalhe(s)}</div>
    ${k.observacao ? `<p class="gc-obs gc-pad">${esc(k.observacao)}</p>` : ""}
    ${empresas.map((e) => htmlEmpresa(e, auto, ed)).join("") || `<p class="gc-muted gc-pad">Nenhuma empresa vinculada.${ed ? " Use “+ Empresa”." : ""}</p>`}
  </details>`;
}

function htmlEmpresa({ empresa: e, parcelas, subtotal }, auto, ed) {
  const key = `e:${e.id}`;
  const s = saldoEmpresa(st.idx, e.id, hojeIso());
  const filtrou = filtrosContratosAtivos() && parcelas.length !== (st.idx.parcelasPorEmpresa.get(e.id) ?? []).length;
  const sf = filtrou ? saldoDe(parcelas, hojeIso()) : null;
  return `<details class="gc-emp" data-key="${key}" ${auto || st.abertos.has(key) ? "open" : ""}>
    <summary><span class="gc-seta-exp" aria-hidden="true"></span>
      <div class="gc-emp-tit"><strong>${esc(e.razao_social)}</strong>
        <span class="gc-ctr-meta">${e.cnpj ? `CNPJ ${fmtCnpj(e.cnpj)}` : `<span class="gc-chip gc-chip--muted">sem CNPJ</span>`} · ${(st.idx.parcelasPorEmpresa.get(e.id) ?? []).length} parcela(s) · subtotal <b data-tot="emp:${e.id}">${fmtBRL(subtotal)}</b></span>
        <span class="gc-saldo-linha gc-saldo-linha--emp" data-tot="saldo-emp:${e.id}">${htmlSaldoLinha(s, "da empresa")}</span>
        ${e.observacao ? `<span class="gc-obs">${esc(e.observacao)}</span>` : ""}</div>
      <span class="gc-acoes-linha">${ed ? `<button class="gc-link" data-acao="editar-empresa" data-id="${e.id}">Editar</button><button class="gc-link" data-acao="cronograma" data-id="${e.id}">Gerar cronograma</button><button class="gc-link" data-acao="nova-parcela" data-id="${e.id}">+ Parcela</button>` : ""}
        <button class="gc-link" data-acao="historico" data-ent="empresa" data-id="${e.id}">Histórico</button>
        ${ed ? `<button class="gc-link gc-link--perigo" data-acao="excluir" data-ent="empresa" data-id="${e.id}">Excluir</button>` : ""}</span>
    </summary>
    <div class="gc-saldo-det" data-tot="saldo-emp-det:${e.id}">${htmlSaldoDetalhe(s)}</div>
    ${parcelas.length ? `<div class="gc-rolagem"><table class="gc-tab gc-tab--edit"><thead><tr>
      <th>Parcela</th><th>Vencimento</th><th class="gc-num">Valor</th><th title="Informada pela equipe — não é conciliação bancária">Situação informada</th><th class="gc-num" title="Preencha só quando o valor pago for diferente do valor da parcela (pagamento parcial)">Valor pago</th><th class="gc-num">Saldo</th><th>Data de pagamento</th><th>Observação</th><th aria-label="Ações"></th></tr></thead>
      <tbody>${parcelas.map((p) => linhaParcelaEdit(p, ed)).join("")}</tbody>
      <tfoot><tr><td colspan="2">Subtotal da empresa</td><td class="gc-num" data-tot="emp:${e.id}">${fmtBRL(subtotal)}</td><td></td><td class="gc-num" data-tot="emp-pago:${e.id}">${fmtBRL(s.pago)}</td><td class="gc-num" data-tot="emp-saldo:${e.id}">${fmtBRL(s.pendente)}</td><td colspan="3"></td></tr>
      ${sf ? `<tr class="gc-tfoot-filtro"><td colspan="2">Filtrado (${sf.qtd} parcela(s))</td><td class="gc-num">${fmtBRL(sf.total)}</td><td></td><td class="gc-num">${fmtBRL(sf.pago)}</td><td class="gc-num">${fmtBRL(sf.pendente)}</td><td colspan="3"></td></tr>` : ""}</tfoot></table></div>`
    : `<p class="gc-muted gc-pad">Nenhuma parcela${filtrosContratosAtivos() ? " com estes filtros" : ""}.${ed ? " Use “Gerar cronograma” ou “+ Parcela”." : ""}</p>`}
  </details>`;
}

const campo = (ent, reg, nome, valor, { tipo = "text", cls = "", attrs = "", ed = true, rotulo = nome } = {}) =>
  `<input class="gc-cel ${cls}" type="${tipo}" data-ent="${ent}" data-id="${reg.id}" data-campo="${nome}" value="${esc(valor ?? "")}" ${ed ? "" : "readonly"} ${attrs} aria-label="${esc(rotulo)}">`;

const celSaldo = (p) => { const e = estadoParcela(p, hojeIso()); return `<span class="gc-est gc-est--${e.estado}" title="${ESTADOS_PARCELA[e.estado]}">${e.pendente ? fmtBRL(e.pendente / 100) : "—"}</span>`; };

function linhaParcelaEdit(p, ed) {
  const origem = p.origem?.celula ? `Importado da planilha (célula ${p.origem.celula})` : "Cadastrado no sistema";
  return `<tr data-cat="${categoriaDe(p)}" data-linha="${p.id}">
    <td class="gc-parc" title="${esc(origem)}"><span class="gc-parc-num">${campo("parcela", p, "numero", p.numero, { tipo: "number", cls: "gc-cel--n", ed, attrs: 'min="0"', rotulo: "Número da parcela" })}/${campo("parcela", p, "total", p.total, { tipo: "number", cls: "gc-cel--n", ed, attrs: 'min="0"', rotulo: "Total de parcelas" })}</span></td>
    <td>${campo("parcela", p, "vencimento", p.vencimento, { tipo: "date", ed, rotulo: "Vencimento" })}${p.vencimento_texto ? `<span class="gc-orig" title="Texto original do vencimento">${esc(p.vencimento_texto)}</span>` : ""}</td>
    <td class="gc-num">${campo("parcela", p, "valor", fmtNum(p.valor), { cls: "gc-cel--valor", ed, attrs: 'inputmode="decimal"', rotulo: "Valor" })}</td>
    <td class="gc-sit">${campo("parcela", p, "situacao", p.situacao, { cls: "gc-cel--sit", ed, attrs: 'list="gc-situacoes" maxlength="200"', rotulo: "Situação informada" })}</td>
    <td class="gc-num">${campo("parcela", p, "valor_pago", fmtNum(p.valor_pago), { cls: "gc-cel--valor", ed, attrs: `inputmode="decimal" placeholder="${categoriaDe(p) === "pago" ? "integral" : "—"}"`, rotulo: "Valor pago (parcial)" })}</td>
    <td class="gc-num" data-tot="parc-saldo:${p.id}">${celSaldo(p)}</td>
    <td>${campo("parcela", p, "data_pagamento", p.data_pagamento, { tipo: "date", ed, cls: p.data_pagamento_deduzida ? "gc-cel--deduzida" : "", rotulo: "Data de pagamento" })}${p.data_pagamento_deduzida ? `<span class="gc-deduzida" title="A situação dizia só dia/mês; o ANO foi deduzido do vencimento. Não é dado comprovado.">ano deduzido${ed ? ` · <button class="gc-link" data-acao="confirmar-data" data-id="${p.id}">Confirmar</button>` : ""}</span>` : ""}</td>
    <td>${campo("parcela", p, "observacao", p.observacao, { ed, attrs: 'maxlength="2000"', rotulo: "Observação" })}</td>
    <td class="gc-acoes-cel"><button class="gc-ic" data-acao="historico" data-ent="parcela" data-id="${p.id}" title="Histórico" aria-label="Histórico da parcela">⟲</button>${ed ? `<button class="gc-ic gc-ic--perigo" data-acao="excluir" data-ent="parcela" data-id="${p.id}" title="Excluir parcela" aria-label="Excluir parcela">✕</button>` : ""}</td>
  </tr>`;
}

/** Excel do que está na tela: uma linha por parcela, com o saldo e os totais (contrato inteiro × filtrado). */
async function exportarSaldos(botao) {
  const hoje = hojeIso();
  const grupos = arvoreContratos();
  const linhas = [["Cliente", "Contrato", "Empresa", "CNPJ", "Parcela", "Vencimento", "Valor", "Situação informada", "Valor pago", "Saldo", "Estado", "Data de pagamento"]];
  const todas = [];
  for (const g of grupos) for (const k of g.contratos) for (const e of k.empresas) for (const p of e.parcelas) {
    const x = estadoParcela(p, hoje); todas.push(p);
    linhas.push([g.cliente.nome, k.contrato.descricao, e.empresa.razao_social, fmtCnpj(e.empresa.cnpj), `${p.numero ?? ""}/${p.total ?? ""}`, fmtData(p.vencimento), Number(p.valor), p.situacao ?? "", x.pago / 100, x.pendente / 100, ESTADOS_PARCELA[x.estado], p.data_pagamento ? fmtData(p.data_pagamento) + (p.data_pagamento_deduzida ? " (ano deduzido)" : "") : ""]);
  }
  const s = saldoDe(todas, hoje);
  linhas.push([], [filtrosContratosAtivos() ? "TOTAL FILTRADO" : "TOTAL", "", "", "", s.qtd, "", s.total, "", s.pago, s.pendente], ["Vencido", s.vencido], ["A vencer", s.aVencer], ["Situação desconhecida", s.desconhecido], ["Data-base", fmtData(hoje)], ["Observação", "Situações informadas pela equipe; não há conciliação bancária."]);
  const resumo = [["Contrato", "Cliente", "Contratado", "Soma das parcelas", "Pago informado", "Saldo pendente", "Vencido", "A vencer", "Desconhecido"]];
  for (const g of grupos) for (const k of g.contratos) { const sc = saldoContrato(st.idx, k.contrato, hoje); resumo.push([k.contrato.descricao, g.cliente.nome, k.contrato.valor_contratado == null ? "" : Number(k.contrato.valor_contratado), sc.total, sc.pago, sc.pendente, sc.vencido, sc.aVencer, sc.desconhecido]); }
  await baixarTabela(botao, `gestao-crescer-saldos-${hoje}`, [{ nome: "Parcelas", linhas, larguras: [22, 40, 40, 20, 8, 12, 14, 24, 14, 14, 20, 18] }, { nome: "Contratos (inteiros)", linhas: resumo, larguras: [44, 24, 14, 16, 16, 16, 14, 14, 14] }]);
}

// ---------------------------------------------------------------------------------------------------------------------
// COBRANÇAS DO MÊS
// ---------------------------------------------------------------------------------------------------------------------
function htmlMes() {
  const f = st.filtros.mes;
  return `<div class="gc-barra-topo">${seletorMes()}<span class="gc-muted">Gerado automaticamente dos cronogramas dos contratos — editar a situação aqui altera a própria parcela.</span><span class="gc-espaco"></span>${botoesRelatorio()}</div>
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
  const ROT = { quadro_sem_cronograma: "Quadro sem cronograma", quadro_divergente: "Quadro diverge do cronograma", cronograma_fora_do_quadro: "Fora do quadro da planilha", subtotal_divergente: "Total divergente", linha_nao_reconhecida: "Linha não reconhecida", reimportacao_divergente: "Reimportação: divergência", reimportacao_ambigua: "Reimportação: ambíguo" };
  alvo.innerHTML = `<section class="gc-bloco gc-bloco--aviso"><h2>Pendências de conferência (${lista.length})</h2>
    <p class="gc-sub">Encontradas na importação. Os dados originais da planilha estão preservados abaixo; nada foi corrigido nem duplicado.</p>
    <ul class="gc-pend">${lista.map((x) => `<li><span class="gc-chip gc-chip--warn">${ROT[x.tipo] ?? x.tipo}</span> ${esc(x.descricao)}
      <details><summary>Dados originais</summary><pre>${esc(JSON.stringify(x.dados, null, 2))}</pre></details>
      ${podeEditar() ? `<button class="gc-btn gc-btn--sm" data-acao="conferir" data-id="${x.id}">Marcar como conferida</button>` : ""}</li>`).join("")}</ul></section>`;
}

// ---------------------------------------------------------------------------------------------------------------------
// DESPESAS FIXAS e DESPESAS ADMINISTRATIVAS — a mesma tabela (gc_despesas.tipo): cada despesa conta uma única vez
// ---------------------------------------------------------------------------------------------------------------------
const categoriasAtivas = () => (st.dados.categorias ?? []).filter((k) => k.ativo !== false);
const rotuloCategoria = (chave) => (st.dados.categorias ?? []).find((k) => k.chave === chave)?.rotulo ?? chave;
/** Filtros efetivos: sem período escolhido = o mês do seletor (competência). */
function filtrosDespesaEfetivos(tipo) {
  const f = st.filtros[`desp-${tipo}`];
  const escopo = f.ym || "mes";
  return { ...f, ym: escopo === "mes" ? st.ym : "", de: escopo === "intervalo" ? f.de : "", ate: escopo === "intervalo" ? f.ate : "" };
}
const sugestoesPendentes = () => (st.dados.despesas ?? []).filter((d) => !d.categoria && !d.cancelada_em).map((d) => ({ d, sug: sugerirCategoria(d.descricao) })).filter((x) => x.sug && categoriasAtivas().some((k) => k.chave === x.sug));

const ORDENS_DESP = [["padrao:asc", "Competência (padrão)"], ["pct:desc", "% Fat. Bruto — maior primeiro"], ["pct:asc", "% Fat. Bruto — menor primeiro"], ["valor:desc", "Valor previsto — maior primeiro"], ["valor:asc", "Valor previsto — menor primeiro"], ["vencimento:asc", "Vencimento — mais próximo"], ["descricao:asc", "Descrição (A–Z)"]];
const FORMAS_PAGAMENTO = ["PIX", "Boleto", "Transferência", "Cartão de crédito", "Cartão de débito", "Débito automático", "Dinheiro"];
/** A coluna forma_pagamento só existe depois da migration 178 (o campo fica oculto antes dela). */
const temFormaPagamento = () => (st.dados?.despesas ?? []).some((d) => Object.prototype.hasOwnProperty.call(d, "forma_pagamento"));
const perspectivaDesp = (f) => (f.perspectiva === "realizado" ? "realizado" : "projetado");

/** Análise vertical da aba: as despesas da tabela (com os filtros) sobre o faturamento bruto do MESMO período e perspectiva do DRE. */
function analiseDaAba(tipo) {
  const f = st.filtros[`desp-${tipo}`]; const hoje = hojeIso();
  const q = despesasFiltradas(st.dados, tipo, filtrosDespesaEfetivos(tipo), hoje);
  const per = periodoDespesas(f.ym || "mes", st.ym, { de: f.de, ate: f.ate }, st.dados.despesas ?? []);
  const an = analiseVertical(st.dados, { ...per, perspectiva: perspectivaDesp(f), linhas: q.linhas }, hoje, st.idx);
  return { f, q, an, hoje, umMes: per.de === per.ate };
}
/** "28,31% do faturamento bruto previsto" — ou "—" com a explicação quando a base não existe. */
const pctSobre = (v, an, { curto = false } = {}) => (v == null
  ? `<span class="gc-pct gc-pct--na" title="${esc(an.base.motivo ?? "Percentual indisponível nesta perspectiva.")}">—${curto ? "" : ` <small>${an.base.disponivel ? "sem percentual nesta perspectiva" : "sem faturamento de referência"}</small>`}</span>`
  : `<span class="gc-pct" title="${esc(`${an.base.rotulo}: ${fmtBRL(an.base.valor)}. ${an.base.regra}`)}">${fmtPct(v)}${curto ? "" : ` <small>do ${PERSPECTIVAS[an.perspectiva].base}</small>`}</span>`);

function htmlDespesas(tipo) {
  const f = st.filtros[`desp-${tipo}`];
  const ed = podeEditar();
  const escopo = f.ym || "mes";
  const nSug = sugestoesPendentes().length;
  const sel = (nome, rot, opcoes, valor) => `<label class="gc-filtro"><span>${rot}</span><select data-filtro="${nome}" aria-label="${esc(rot)}">${opcoes.map(([k, r]) => `<option value="${esc(k)}" ${valor === k ? "selected" : ""}>${esc(r)}</option>`).join("")}</select></label>`;
  return `<div class="gc-barra-topo">${seletorMes()}<span class="gc-espaco"></span>
    <button class="gc-btn gc-btn--sm gc-btn--quieto" data-acao="imprimir-despesas">Imprimir</button><button class="gc-btn gc-btn--sm" data-acao="exportar-despesas">Exportar Excel</button>
    ${ed ? `<button class="gc-btn gc-btn--sm gc-btn--quieto" data-acao="categorias">Categorias</button>
      ${nSug ? `<button class="gc-btn gc-btn--sm" data-acao="sugestoes">Sugestões de categoria <span class="gc-bolinha gc-bolinha--info">${nSug}</span></button>` : ""}
      <button class="gc-btn gc-btn--sm" data-acao="copiar-despesas">Copiar de outro mês</button><button class="gc-btn gc-btn--sm gc-btn--primario" data-acao="nova-despesa">+ Despesa ${tipo === "fixa" ? "fixa" : "administrativa"}</button>` : ""}</div>
  <p class="gc-sub">${tipo === "fixa" ? "Despesas fixas da Crescer (as 10 da planilha original estão aqui)." : "Despesas administrativas da Crescer."} Competência = mês de referência. Uma despesa pode ser movida entre Fixas e Administrativas e continua sendo UMA só (no DRE entra uma vez, pela categoria).</p>
  <div class="gc-kpis gc-kpis--desp" id="gc-desp-cards"></div>
  <div id="gc-desp-analise"></div>
  <div class="gc-filtros gc-filtros--desp" role="search">
    ${sel("ym", "Competência", [["mes", fmtMes(st.ym)], ["todos", "Todas"], ["intervalo", "Intervalo…"]], escopo)}
    ${escopo === "intervalo" ? `<label class="gc-filtro"><span>De</span><input type="month" data-filtro="de" value="${esc(f.de)}"></label><label class="gc-filtro"><span>Até</span><input type="month" data-filtro="ate" value="${esc(f.ate)}"></label>` : ""}
    ${sel("categoria", "Categoria", [["", "Todas"], ["__sem", "Sem categoria (pendente)"], ...(st.dados.categorias ?? []).map((k) => [k.chave, `${k.rotulo}${k.ativo === false ? " (inativa)" : ""}`])], f.categoria)}
    ${sel("estado", "Situação", [["", "Todas"], ...Object.entries(ESTADOS_DESPESA)], f.estado)}
    <label class="gc-filtro gc-filtro--busca"><span>Pesquisa</span><input type="search" data-filtro="busca" value="${esc(f.busca)}" placeholder="Descrição, fornecedor…" title="Pesquisa em descrição, fornecedor, observação e situação informada" aria-label="Pesquisar despesas"></label>
    ${sel("ordem", "Ordenação", ORDENS_DESP, f.ordem || "padrao:asc")}
    ${sel("perspectiva", "Análise", [["projetado", "Projetado (competência)"], ["realizado", "Realizado (competência)"]], perspectivaDesp(f))}
    <div class="gc-filtro"><span>Visualização</span><div class="gc-seg" role="group" aria-label="Visualização da tabela">
      <button type="button" class="gc-seg-b ${f.vista !== "detalhada" ? "gc-seg-b--on" : ""}" data-acao="desp-vista" data-vista="compacta" aria-pressed="${f.vista !== "detalhada"}">Compacta</button>
      <button type="button" class="gc-seg-b ${f.vista === "detalhada" ? "gc-seg-b--on" : ""}" data-acao="desp-vista" data-vista="detalhada" aria-pressed="${f.vista === "detalhada"}">Detalhada</button></div></div>
  </div>
  <div id="gc-tabela-desp"></div>
  <datalist id="gc-fornecedores">${[...new Set((st.dados.despesas ?? []).map((d) => d.fornecedor).filter(Boolean))].sort().map((x) => `<option value="${esc(x)}">`).join("")}</datalist>
  <datalist id="gc-formas">${[...new Set([...FORMAS_PAGAMENTO, ...(st.dados.despesas ?? []).map((d) => d.forma_pagamento).filter(Boolean)])].map((x) => `<option value="${esc(x)}">`).join("")}</datalist>`;
}

function htmlCardsDespesas({ q, an }) {
  const t = an.totais; const prj = an.perspectiva === "projetado";
  const k = (rot, val, sub = "", tom = "", dica = "") => `<div class="gc-kpi ${tom ? `gc-kpi--${tom}` : ""}"${dica ? ` title="${esc(dica)}"` : ""}><span class="gc-kpi-rot">${rot}</span><strong class="gc-kpi-val">${val}</strong>${sub ? `<span class="gc-kpi-sub">${sub}</span>` : ""}</div>`;
  const semPct = `<span class="gc-pct gc-pct--na" title="Na análise realizada, só a despesa paga é comparada à receita realizada (não se misturam previsto e realizado).">— <small>só na análise projetada</small></span>`;
  return `${k("Faturamento bruto de referência", an.base.disponivel ? moeda(an.base.valor) : `<span class="gc-valor">—</span>`, an.base.disponivel ? esc(an.base.rotulo) : esc(an.base.motivo), "base", an.base.regra)}
    ${k("Despesas previstas", moeda(t.previsto), `${prj ? pctSobre(t.pctPrevisto, an) : semPct}<br>${t.qtd} despesa(s)`)}
    ${k("Pago informado", moeda(t.pago), `${pctSobre(t.pctPago, an)}<br>${q.qtdPagas} paga(s)${q.qtdPagasSemValor ? ` · ${q.qtdPagasSemValor} sem valor` : ""}`, "ok")}
    ${k("Saldo a pagar", moeda(t.saldo), prj ? pctSobre(t.pctSaldo, an) : semPct, "destaque")}
    ${k("Despesas vencidas", moeda(t.vencido), `${prj ? pctSobre(t.pctVencido, an) : semPct}<br>${t.qtdVencidas} despesa(s)`, t.vencido ? "bad" : "")}
    ${k("Impacto sobre o faturamento", t.pct == null ? `<span class="gc-valor">—</span>` : `<span class="gc-valor gc-valor--pct">${fmtPct(t.pct)}</span>`, t.pct == null ? esc(an.base.motivo ?? "") : prj ? "despesas previstas ÷ faturamento bruto previsto" : "despesas pagas ÷ faturamento bruto realizado", "impacto", an.base.regra)}
    <p class="gc-kpis-nota">${q.qtdSemCategoria ? `<button class="gc-link" data-acao="desp-sem-categoria">${q.qtdSemCategoria} sem categoria</button> (entram como “não classificadas” no DRE)` : "Todas categorizadas"} · ${q.qtdCanceladas ? `${q.qtdCanceladas} cancelada(s), ${fmtBRL(q.canceladoPrevisto)} fora dos totais` : "nenhuma cancelada"}</p>`;
}

/** Seção de análise (recolhível): ranking, categorias, previsto × pago e participação fixas × administrativas. */
function htmlAnaliseDespesas(an, aberta) {
  const barra = (v, max, cls = "") => `<span class="gc-hbar ${cls}"><span style="width:${max > 0 ? Math.max(1.5, Math.min(100, (Math.abs(v) / max) * 100)) : 0}%"></span></span>`;
  const top = an.ranking.slice(0, 6); const maxR = Math.max(0, ...top.map((x) => Math.abs(x.valor)));
  const cats = an.porCategoria.slice(0, 6); const maxC = Math.max(0, ...cats.map((x) => Math.abs(x.valor)));
  const t = an.totais; const cs = an.consolidado; const maxP = Math.max(t.previsto, t.pago, 0);
  const linhaBar = (rot, valor, pctV, max, cls) => `<li><span class="gc-an-rot" title="${esc(rot)}">${esc(rot)}</span>${barra(valor, max, cls)}<span class="gc-an-val">${fmtBRL(valor)}</span><span class="gc-an-pct">${pctSobre(pctV, an, { curto: true })}</span></li>`;
  const valorRot = an.perspectiva === "projetado" ? "previsto" : "pago";
  return `<details class="gc-bloco gc-analise" id="gc-analise-det" ${aberta ? "open" : ""}>
    <summary><span class="gc-analise-tit">Análise vertical das despesas</span> <span class="gc-chip gc-chip--info">${esc(PERSPECTIVAS[an.perspectiva].rotulo)}</span> <small class="gc-muted">base: ${an.base.disponivel ? `${esc(an.base.rotulo)} = ${fmtBRL(an.base.valor)}` : esc(an.base.motivo)}</small></summary>
    <div class="gc-analise-grade">
      <section><h3 class="gc-h3">Maiores despesas <small>(${valorRot}, % do faturamento)</small></h3>
        ${top.length ? `<ol class="gc-an-lista">${top.map((x) => linhaBar(x.descricao, x.valor, x.pct, maxR, "")).join("")}</ol>` : `<p class="gc-muted">Nenhuma despesa com estes filtros.</p>`}</section>
      <section><h3 class="gc-h3">Por categoria</h3>
        ${cats.length ? `<ul class="gc-an-lista">${cats.map((x) => linhaBar(`${x.rotulo} (${x.qtd})`, x.valor, x.pct, maxC, x.chave === "__sem" ? "gc-hbar--warn" : "gc-hbar--cat")).join("")}</ul>` : `<p class="gc-muted">—</p>`}</section>
      <section><h3 class="gc-h3">Previsto × pago</h3>
        <ul class="gc-an-lista">${linhaBar("Previsto", t.previsto, t.pctPrevisto, maxP, "gc-hbar--prev")}${linhaBar("Pago informado", t.pago, t.pctPago, maxP, "gc-hbar--ok")}${linhaBar("Saldo a pagar", t.saldo, t.pctSaldo, maxP, "gc-hbar--saldo")}</ul>
        ${an.perspectiva === "realizado" ? `<p class="gc-sub">Análise realizada: o percentual do previsto e do saldo não é calculado sobre a receita realizada.</p>` : `<p class="gc-sub">O pago está expresso sobre o <b>faturamento bruto previsto</b>.</p>`}</section>
      <section><h3 class="gc-h3">Participação no faturamento <small>(as duas abas)</small></h3>
        <ul class="gc-an-lista">${linhaBar("Despesas fixas", cs.fixas.valor, cs.fixas.pct, cs.total.valor, "gc-hbar--cat")}${linhaBar("Despesas administrativas", cs.administrativas.valor, cs.administrativas.pct, cs.total.valor, "gc-hbar--cat")}${linhaBar("Total consolidado", cs.total.valor, cs.total.pct, cs.total.valor, "gc-hbar--tot")}</ul>
        <p class="gc-sub">${cs.total.qtd} despesa(s) do período, cada uma contada uma única vez. É o mesmo total do DRE no mesmo período e perspectiva.</p></section>
    </div></details>`;
}

function desenharTabelaDespesas() {
  const tipo = tipoDaAba(st.aba); if (!tipo) return;
  const alvo = host.querySelector("#gc-tabela-desp"); if (!alvo) return;
  const ctx = analiseDaAba(tipo);
  host.querySelector("#gc-desp-cards").innerHTML = htmlCardsDespesas(ctx);
  const an = host.querySelector("#gc-desp-analise");
  if (an) { an.innerHTML = htmlAnaliseDespesas(ctx.an, ctx.f.analise !== "0"); an.querySelector("details")?.addEventListener("toggle", (ev) => { ctx.f.analise = ev.target.open ? "1" : "0"; }); }
  const [chave, dir] = (ctx.f.ordem || "padrao:asc").split(":");
  const linhas = ordenarDespesas(ctx.q.linhas, chave, dir, ctx.an.pctDe);
  alvo.innerHTML = ctx.f.vista === "detalhada" ? htmlTabelaDetalhada(tipo, linhas, ctx) : htmlTabelaCompacta(tipo, linhas, ctx);
  ligarHistoricos(alvo);
}
/** O histórico de cada despesa expandida é carregado do servidor só quando a seção é aberta. */
function ligarHistoricos(raiz) {
  raiz.querySelectorAll("details[data-hist]:not([data-ligado])").forEach((d) => {
    d.dataset.ligado = "1";
    d.addEventListener("toggle", () => { if (d.open) carregarHistorico(d.querySelector(".gc-det-hist-corpo"), "despesa", d.dataset.hist); });
  });
}

/** Visualização COMPACTA: o essencial na linha; todos os campos (editáveis) nos detalhes expansíveis. Sem rolagem horizontal. */
function htmlTabelaCompacta(tipo, linhas, ctx) {
  const { q, an, hoje, umMes } = ctx;
  const [chave, dir] = (ctx.f.ordem || "padrao:asc").split(":");
  const setaPct = chave === "pct" ? (dir === "asc" ? " ↑" : " ↓") : "";
  const basePct = `${an.base.rotulo}${an.base.disponivel ? ` = ${fmtBRL(an.base.valor)}` : ""}. ${an.perspectiva === "projetado" ? "Previsto" : "Pago"} ÷ faturamento bruto ${an.perspectiva === "projetado" ? "previsto" : "realizado"}.`;
  return `<div class="gc-despc-wrap"><table class="gc-tab gc-tab--despc">
    <caption class="gc-sr">Despesas ${tipo === "fixa" ? "fixas" : "administrativas"} — ${q.qtd} despesa(s)</caption>
    <thead><tr><th class="gc-c-exp"><span class="gc-sr">Detalhes</span></th><th class="gc-c-desc">Despesa</th><th class="gc-num gc-c-prev">Previsto</th>
      <th class="gc-num gc-c-pct" aria-sort="${chave === "pct" ? (dir === "asc" ? "ascending" : "descending") : "none"}"><button class="gc-th-ord" data-acao="ordenar-pct" title="${esc(basePct)}">% Fat. Bruto${setaPct}</button></th>
      <th class="gc-num gc-c-pago">Pago</th><th class="gc-num gc-c-saldo">Saldo</th><th class="gc-c-sit">Situação</th><th class="gc-c-acoes"><span class="gc-sr">Ações</span></th></tr></thead>
    <tbody>${linhas.map((x) => htmlLinhaCompacta(x, ctx)).join("") || `<tr><td colspan="8" class="gc-muted">Nenhuma despesa ${tipo === "fixa" ? "fixa" : "administrativa"} com estes filtros.</td></tr>`}</tbody>
    <tfoot><tr data-tot="desp-rodape">${htmlRodapeCompacto(ctx)}</tr></tfoot></table></div>
    ${umMes ? "" : `<p class="gc-sub">Várias competências: o percentual de cada despesa usa a base do período inteiro (${esc(an.base.rotulo)}).</p>`}`;
}
function htmlRodapeCompacto({ q, an }) {
  const t = an.totais;
  return `<td></td><td class="gc-c-desc"><b>Total</b> (sem canceladas) · ${q.qtd} despesa(s)<span class="gc-so-estreito"> · pago ${fmtBRL(t.pago)} · saldo ${fmtBRL(t.saldo)}</span></td>
    <td class="gc-num gc-c-prev"><b>${moeda(t.previsto)}</b></td><td class="gc-num gc-c-pct"><b>${pctSobre(t.pct, an, { curto: true })}</b></td>
    <td class="gc-num gc-c-pago"><b>${moeda(t.pago)}</b></td><td class="gc-num gc-c-saldo"><b>${moeda(t.saldo)}</b></td><td colspan="2"></td>`;
}

function htmlLinhaCompacta(x, ctx) {
  const aberta = st.despAbertas.has(x.id);
  return `<tr class="gc-despc-linha ${x.cancelada_em ? "gc-linha--cancelada" : ""} ${aberta ? "gc-despc-linha--aberta" : ""}" data-resumo="${x.id}">${htmlResumoDespesa(x, ctx)}</tr>
    <tr class="gc-despc-det" data-det="${x.id}" ${aberta ? "" : "hidden"}><td colspan="8">${aberta ? htmlDetalheDespesa(x) : ""}</td></tr>`;
}
function htmlResumoDespesa(x, { an, hoje, umMes }) {
  const e = estadoDespesa(x, hoje); const can = e.estado === "cancelada"; const ed = podeEditar() && !can;
  const aberta = st.despAbertas.has(x.id);
  const sug = !x.categoria && !can ? sugerirCategoria(x.descricao) : null;
  const pctV = an.pctDe(x.id);
  const meta = [
    x.categoria ? `<span class="gc-cat">${esc(rotuloCategoria(x.categoria))}</span>` : `<span class="gc-cat gc-cat--pend">Sem categoria</span>${sug && ed ? ` <button class="gc-link gc-sug" data-acao="aplicar-sugestao" data-id="${x.id}" data-sug="${esc(sug)}" title="Sugestão pela descrição — confirme para gravar">sugestão: ${esc(rotuloCategoria(sug))}</button>` : ""}`,
    x.vencimento ? `<span>vence ${fmtData(x.vencimento)}</span>` : "",
    umMes ? "" : `<span>comp. ${fmtMes(String(x.mes).slice(0, 7))}</span>`,
    x.fornecedor ? `<span class="gc-so-largo">${esc(x.fornecedor)}</span>` : "",
  ].filter(Boolean).join(`<span class="gc-sep" aria-hidden="true">·</span>`);
  return `<td class="gc-c-exp"><button class="gc-exp" data-acao="desp-exp" data-id="${x.id}" aria-expanded="${aberta}" aria-controls="gc-det-${x.id}" title="${aberta ? "Recolher" : "Ver e editar todos os campos"}"><span aria-hidden="true">${aberta ? "▾" : "▸"}</span><span class="gc-sr">Detalhes de ${esc(x.descricao)}</span></button></td>
    <td class="gc-c-desc"><div class="gc-despc-nome">${esc(x.descricao)}</div><div class="gc-despc-meta">${meta}</div>
      <div class="gc-despc-meta gc-so-estreito">pago ${fmtBRL(e.pago / 100)} · saldo ${fmtBRL(e.saldo / 100)}</div></td>
    <td class="gc-num gc-c-prev">${moeda(e.previsto / 100)}</td>
    <td class="gc-num gc-c-pct">${can ? `<span class="gc-pct gc-pct--na" title="Cancelada: fora dos totais e da análise">—</span>` : pctSobre(pctV, an, { curto: true })}</td>
    <td class="gc-num gc-c-pago">${x.valor_pago == null ? `<span class="gc-muted">—</span>` : moeda(e.pago / 100)}</td>
    <td class="gc-num gc-c-saldo">${moeda(e.saldo / 100)}</td>
    <td class="gc-c-sit" data-tot="desp-estado:${x.id}">${chipDespesa(x, e)}</td>
    <td class="gc-c-acoes">${ed ? `<button class="gc-btn gc-btn--sm" data-acao="pagar-despesa" data-id="${x.id}" ${e.saldo === 0 && e.estado !== "paga_sem_valor" ? "disabled" : ""}>Pagar</button>` : ""}</td>`;
}

/** Todos os campos da despesa, editáveis no próprio lugar (salvam ao sair do campo, com versão e histórico). */
function htmlDetalheDespesa(x) {
  const hoje = hojeIso(); const e = estadoDespesa(x, hoje); const can = e.estado === "cancelada";
  const ed = podeEditar(); const edx = ed && !can;
  const tipo = x.tipo ?? "fixa"; const outra = tipo === "fixa" ? "administrativa" : "fixa";
  const cats = st.dados.categorias ?? [];
  const sug = !x.categoria ? sugerirCategoria(x.descricao) : null;
  const f = (rot, html, cls = "") => `<div class="gc-det-campo ${cls}"><span class="gc-det-rot">${rot}</span>${html}</div>`;
  const temForma = Object.prototype.hasOwnProperty.call(x, "forma_pagamento");
  return `<div class="gc-det" id="gc-det-${x.id}">
    <div class="gc-det-grade">
      ${f("Descrição", campo("despesa", x, "descricao", x.descricao, { ed: edx, attrs: 'maxlength="300"', rotulo: "Descrição" }), "gc-det-campo--largo")}
      ${f("Categoria", `<select class="gc-cel gc-cel--sel" data-ent="despesa" data-id="${x.id}" data-campo="categoria" ${edx ? "" : "disabled"} aria-label="Categoria"><option value="">— pendente —</option>${cats.filter((k) => k.ativo !== false || k.chave === x.categoria).map((k) => `<option value="${esc(k.chave)}" ${x.categoria === k.chave ? "selected" : ""}>${esc(k.rotulo)}</option>`).join("")}</select>
        ${sug && edx ? `<button class="gc-link gc-sug" data-acao="aplicar-sugestao" data-id="${x.id}" data-sug="${esc(sug)}" title="Sugestão pela descrição — confirme">sugestão: ${esc(rotuloCategoria(sug))}</button>` : ""}`)}
      ${f("Fornecedor", campo("despesa", x, "fornecedor", x.fornecedor, { ed: edx, attrs: 'maxlength="200" list="gc-fornecedores"', rotulo: "Fornecedor" }))}
      ${f("Competência", campo("despesa", x, "mes", String(x.mes).slice(0, 7), { tipo: "month", ed: edx, rotulo: "Competência" }))}
      ${f("Vencimento", campo("despesa", x, "vencimento", x.vencimento, { tipo: "date", ed: edx, rotulo: "Vencimento" }))}
      ${f("Valor previsto", campo("despesa", x, "valor_estimado", fmtNum(x.valor_estimado), { cls: "gc-cel--valor", ed: edx, attrs: 'inputmode="decimal"', rotulo: "Valor previsto" }))}
      ${f("Valor pago", campo("despesa", x, "valor_pago", fmtNum(x.valor_pago), { cls: "gc-cel--valor", ed: edx, attrs: 'inputmode="decimal" placeholder="—"', rotulo: "Valor pago" }))}
      ${f("Saldo pendente", `<span class="gc-det-ro" data-tot="desp-saldo:${x.id}">${fmtBRL(e.saldo / 100)}</span>`)}
      ${f("Data de pagamento", campo("despesa", x, "data_pagamento", x.data_pagamento, { tipo: "date", ed: edx, rotulo: "Data de pagamento" }))}
      ${f("Forma de pagamento", temForma ? campo("despesa", x, "forma_pagamento", x.forma_pagamento, { ed: edx, attrs: 'maxlength="60" list="gc-formas" placeholder="PIX, boleto…"', rotulo: "Forma de pagamento" }) : `<span class="gc-det-ro gc-muted" title="Disponível depois da migration 178">indisponível</span>`)}
      ${f("Situação", `<span data-tot="desp-estado2:${x.id}">${chipDespesa(x, e)}</span>${x.situacao ? `<small class="gc-muted">informada: ${esc(x.situacao)} (preservada)</small>` : ""}`)}
      ${f("Recorrência", `<select class="gc-cel gc-cel--sel" data-ent="despesa" data-id="${x.id}" data-campo="recorrencia" ${edx ? "" : "disabled"} aria-label="Recorrência">${Object.entries(RECORRENCIAS).map(([k, r]) => `<option value="${k}" ${(x.recorrencia ?? "unica") === k ? "selected" : ""}>${r}</option>`).join("")}</select>`)}
      ${f("Comprovante", `${campo("despesa", x, "comprovante", x.comprovante, { ed: edx, attrs: 'maxlength="500" placeholder="link ou nº do documento"', rotulo: "Comprovante" })}${/^https:\/\//i.test(x.comprovante ?? "") ? `<a class="gc-link" href="${esc(x.comprovante)}" target="_blank" rel="noopener noreferrer">abrir comprovante</a>` : ""}`, "gc-det-campo--largo")}
      ${f("Observações", campo("despesa", x, "observacao", x.observacao, { ed: edx, attrs: 'maxlength="2000"', rotulo: "Observação" }), "gc-det-campo--largo")}
      ${f("Aba", esc(TIPOS_DESPESA[tipo]))}
      ${can ? f("Cancelamento", `${fmtData(x.cancelada_em)} · ${esc(x.motivo_cancelamento ?? "")}`, "gc-det-campo--largo") : ""}
    </div>
    <div class="gc-det-acoes">
      ${edx ? `<button class="gc-btn gc-btn--sm" data-acao="pagar-despesa" data-id="${x.id}" ${e.saldo === 0 && e.estado !== "paga_sem_valor" ? "disabled" : ""}>Registrar pagamento</button>
        <button class="gc-btn gc-btn--sm gc-btn--quieto" data-acao="mover-despesa" data-id="${x.id}" data-para="${outra}">Mover para ${TIPOS_DESPESA[outra]}</button>
        <button class="gc-btn gc-btn--sm gc-btn--quieto" data-acao="cancelar-despesa" data-id="${x.id}">Cancelar despesa</button>` : ""}
      ${ed && can ? `<button class="gc-btn gc-btn--sm" data-acao="reativar-despesa" data-id="${x.id}">Reativar</button>` : ""}
      ${ed ? `<button class="gc-btn gc-btn--sm gc-btn--perigo-quieto" data-acao="excluir" data-ent="despesa" data-id="${x.id}">Excluir</button>` : ""}
    </div>
    <details class="gc-det-hist" data-hist="${x.id}"><summary>Histórico de alterações</summary><div class="gc-det-hist-corpo"><p class="gc-muted">Carregando…</p></div></details>
  </div>`;
}

/** Visualização DETALHADA: a tabela completa da 2.0 (todos os campos na linha), agora com a coluna % Fat. Bruto. */
function htmlTabelaDetalhada(tipo, linhas, { q, an, hoje }) {
  const ed = podeEditar();
  const cats = st.dados.categorias ?? [];
  const outra = tipo === "fixa" ? "administrativa" : "fixa";
  return `<div class="gc-rolagem gc-rolagem--alta"><table class="gc-tab gc-tab--edit gc-tab--desp"><thead><tr>
    <th>Descrição</th><th>Categoria</th><th>Fornecedor</th><th>Competência</th><th>Vencimento</th><th class="gc-num">Previsto</th><th class="gc-num" title="${esc(an.base.rotulo)}">% Fat. Bruto</th><th class="gc-num">Pago</th><th>Data pgto.</th><th>Forma pgto.</th><th>Situação</th><th>Recorrência</th><th>Comprovante</th><th>Observação</th><th aria-label="Ações"></th></tr></thead>
    <tbody>${linhas.map((x) => {
      const e = estadoDespesa(x, hoje); const can = e.estado === "cancelada"; const edx = ed && !can;
      const sug = !x.categoria ? sugerirCategoria(x.descricao) : null;
      const temForma = Object.prototype.hasOwnProperty.call(x, "forma_pagamento");
      return `<tr data-linha="${x.id}" class="${can ? "gc-linha--cancelada" : ""}">
      <td>${campo("despesa", x, "descricao", x.descricao, { ed: edx, attrs: 'maxlength="300"', rotulo: "Descrição" })}</td>
      <td><select class="gc-cel gc-cel--sel" data-ent="despesa" data-id="${x.id}" data-campo="categoria" ${edx ? "" : "disabled"} aria-label="Categoria"><option value="">— pendente —</option>${cats.filter((k) => k.ativo !== false || k.chave === x.categoria).map((k) => `<option value="${esc(k.chave)}" ${x.categoria === k.chave ? "selected" : ""}>${esc(k.rotulo)}</option>`).join("")}</select>
        ${sug && edx ? `<button class="gc-link gc-sug" data-acao="aplicar-sugestao" data-id="${x.id}" data-sug="${esc(sug)}" title="Sugestão pela descrição — confirme">sugestão: ${esc(rotuloCategoria(sug))}</button>` : ""}</td>
      <td>${campo("despesa", x, "fornecedor", x.fornecedor, { ed: edx, attrs: 'maxlength="200" list="gc-fornecedores"', rotulo: "Fornecedor" })}</td>
      <td>${campo("despesa", x, "mes", String(x.mes).slice(0, 7), { tipo: "month", ed: edx, rotulo: "Competência" })}</td>
      <td>${campo("despesa", x, "vencimento", x.vencimento, { tipo: "date", ed: edx, rotulo: "Vencimento" })}</td>
      <td class="gc-num">${campo("despesa", x, "valor_estimado", fmtNum(x.valor_estimado), { cls: "gc-cel--valor", ed: edx, attrs: 'inputmode="decimal"', rotulo: "Valor previsto" })}</td>
      <td class="gc-num" data-tot="desp-pct:${x.id}">${can ? "—" : pctSobre(an.pctDe(x.id), an, { curto: true })}</td>
      <td class="gc-num">${campo("despesa", x, "valor_pago", fmtNum(x.valor_pago), { cls: "gc-cel--valor", ed: edx, attrs: 'inputmode="decimal" placeholder="—"', rotulo: "Valor pago" })}</td>
      <td>${campo("despesa", x, "data_pagamento", x.data_pagamento, { tipo: "date", ed: edx, rotulo: "Data de pagamento" })}</td>
      <td>${temForma ? campo("despesa", x, "forma_pagamento", x.forma_pagamento, { ed: edx, attrs: 'maxlength="60" list="gc-formas"', rotulo: "Forma de pagamento" }) : "—"}</td>
      <td data-tot="desp-estado:${x.id}">${chipDespesa(x, e)}</td>
      <td><select class="gc-cel gc-cel--sel" data-ent="despesa" data-id="${x.id}" data-campo="recorrencia" ${edx ? "" : "disabled"} aria-label="Recorrência">${Object.entries(RECORRENCIAS).map(([k, r]) => `<option value="${k}" ${(x.recorrencia ?? "unica") === k ? "selected" : ""}>${r}</option>`).join("")}</select></td>
      <td>${campo("despesa", x, "comprovante", x.comprovante, { ed: edx, attrs: 'maxlength="500" placeholder="link ou nº do documento"', rotulo: "Comprovante" })}${/^https:\/\//i.test(x.comprovante ?? "") ? `<a class="gc-link" href="${esc(x.comprovante)}" target="_blank" rel="noopener noreferrer">abrir</a>` : ""}</td>
      <td>${campo("despesa", x, "observacao", x.observacao, { ed: edx, attrs: 'maxlength="2000"', rotulo: "Observação" })}</td>
      <td class="gc-acoes-cel">
        ${edx ? `<button class="gc-btn gc-btn--sm" data-acao="pagar-despesa" data-id="${x.id}" ${e.saldo === 0 && e.estado !== "paga_sem_valor" ? "disabled" : ""}>Pagar</button>
          <button class="gc-ic" data-acao="mover-despesa" data-id="${x.id}" data-para="${outra}" title="Mover para ${TIPOS_DESPESA[outra]}" aria-label="Mover para ${TIPOS_DESPESA[outra]}">⇄</button>
          <button class="gc-ic" data-acao="cancelar-despesa" data-id="${x.id}" title="Cancelar despesa" aria-label="Cancelar despesa">⊘</button>` : ""}
        ${ed && can ? `<button class="gc-link" data-acao="reativar-despesa" data-id="${x.id}">Reativar</button>` : ""}
        <button class="gc-ic" data-acao="historico" data-ent="despesa" data-id="${x.id}" title="Histórico" aria-label="Histórico da despesa">⟲</button>
        ${ed ? `<button class="gc-ic gc-ic--perigo" data-acao="excluir" data-ent="despesa" data-id="${x.id}" title="Excluir despesa" aria-label="Excluir despesa">✕</button>` : ""}</td></tr>`;
    }).join("") || `<tr><td colspan="15" class="gc-muted">Nenhuma despesa ${tipo === "fixa" ? "fixa" : "administrativa"} com estes filtros.</td></tr>`}</tbody>
    <tfoot><tr data-tot="desp-rodape-det">${htmlRodapeDetalhado({ q, an })}</tr></tfoot></table></div>`;
}
const htmlRodapeDetalhado = ({ q, an }) => `<td colspan="5">Total (sem canceladas) · ${q.qtd} despesa(s)</td><td class="gc-num">${fmtBRL(q.previsto)}</td><td class="gc-num">${pctSobre(an.totais.pct, an, { curto: true })}</td><td class="gc-num">${fmtBRL(q.pago)}</td><td colspan="7">saldo a pagar ${fmtBRL(q.saldo)}</td>`;

function chipDespesa(x, e = estadoDespesa(x, hojeIso())) {
  const tom = { paga: "ok", parcial: "info", paga_sem_valor: "warn", vencida: "bad", a_pagar: "muted", cancelada: "muted" }[e.estado];
  return `<span class="gc-chip gc-chip--${tom}" title="${esc(x.situacao ? `Situação informada: ${x.situacao}` : "")}">${ESTADOS_DESPESA[e.estado]}</span>${e.estado === "cancelada" ? `<small class="gc-orig">${fmtData(x.cancelada_em)} · ${esc(x.motivo_cancelamento ?? "")}</small>` : x.situacao ? `<small class="gc-orig">${esc(x.situacao)}</small>` : ""}`;
}

function formDespesa(tipo = tipoDaAba(st.aba) ?? "fixa") {
  const cats = categoriasAtivas();
  dialogo({ titulo: `Nova despesa ${tipo === "fixa" ? "fixa" : "administrativa"}`, largo: true, html: `
    ${cmp("Descrição", "descricao", "", { req: true, attrs: 'maxlength="300"' })}
    <div class="gc-grade-campos">
      <label class="gc-campo"><span>Tipo</span><select name="tipo">${Object.entries(TIPOS_DESPESA).map(([k, r]) => `<option value="${k}" ${k === tipo ? "selected" : ""}>${r}</option>`).join("")}</select></label>
      <label class="gc-campo"><span>Categoria</span><select name="categoria"><option value="">— pendente —</option>${cats.map((k) => `<option value="${esc(k.chave)}">${esc(k.rotulo)}</option>`).join("")}</select></label>
      ${cmp("Fornecedor", "fornecedor", "", { attrs: 'maxlength="200" list="gc-fornecedores"' })}
      ${cmp("Competência", "mes", st.ym, { tipo: "month", req: true })}
      ${cmp("Vencimento", "vencimento", "", { tipo: "date" })}
      ${cmp("Valor previsto", "valor_estimado", "", { req: true, attrs: 'inputmode="decimal"' })}
      ${cmp("Valor pago (se já pago)", "valor_pago", "", { attrs: 'inputmode="decimal"' })}
      ${cmp("Data do pagamento", "data_pagamento", "", { tipo: "date" })}
      ${temFormaPagamento() ? cmp("Forma de pagamento", "forma_pagamento", "", { attrs: 'maxlength="60" list="gc-formas"' }) : ""}
      <label class="gc-campo"><span>Recorrência</span><select name="recorrencia">${Object.entries(RECORRENCIAS).map(([k, r]) => `<option value="${k}">${r}</option>`).join("")}</select></label>
    </div>
    ${cmp("Comprovante", "comprovante", "", { attrs: 'maxlength="500" placeholder="link (https://…) ou número do documento"', dica: "O arquivo fica onde a equipe já guarda (Drive, e-mail); aqui vai o link ou a referência." })}
    ${area("Observação", "observacao")}
    <p class="gc-sub">A recorrência é só informativa: nada é lançado automaticamente nos meses seguintes. Para repetir, use “Copiar de outro mês”.</p>`,
    aoAbrir: (d) => { const desc = d.querySelector('[name="descricao"]'); const sel = d.querySelector('[name="categoria"]'); desc.addEventListener("change", () => { if (!sel.value) { const s = sugerirCategoria(desc.value); if (s && cats.some((k) => k.chave === s)) sel.value = s; } }); },
    aoConfirmar: async (f) => {
      const v = fd(f);
      if (v.valor_pago && !v.data_pagamento) throw new Error("Informe a data do pagamento (sem ela o valor não entra no caixa).");
      await criarOuEditar("despesa", null, { descricao: v.descricao, tipo: v.tipo, categoria: v.categoria || null, fornecedor: v.fornecedor || null, mes: v.mes, vencimento: v.vencimento || null,
        valor_estimado: v.valor_estimado, valor_pago: v.valor_pago || null, data_pagamento: v.data_pagamento || null, recorrencia: v.recorrencia, comprovante: v.comprovante || null, observacao: v.observacao || null, ...(v.forma_pagamento ? { forma_pagamento: v.forma_pagamento } : {}) });
      if (v.tipo !== tipo) avisar(`Despesa criada em ${TIPOS_DESPESA[v.tipo]}.`); else avisar("Despesa adicionada.");
      desenharCorpo();
    } });
}

/** Pagamento total ou parcial: SOMA ao valor já pago (nunca substitui sem mostrar); a situação original não é tocada. */
function formPagarDespesa(id) {
  const x = achar("despesa", id); if (!x) return;
  const e = estadoDespesa(x, hojeIso());
  const saldo = e.estado === "paga_sem_valor" ? e.previsto : e.saldo;
  dialogo({ titulo: `Registrar pagamento — ${x.descricao}`, confirmar: "Registrar pagamento", html: `
    <dl class="gc-dl"><dt>Previsto</dt><dd>${moeda(x.valor_estimado)}</dd><dt>Já pago (informado)</dt><dd>${moeda(x.valor_pago ?? 0)}</dd><dt class="gc-dl-total">Saldo</dt><dd class="gc-dl-total">${moeda(saldo / 100)}</dd></dl>
    ${e.estado === "paga_sem_valor" ? `<p class="gc-aviso gc-aviso--mini">A situação diz “${esc(x.situacao)}”, mas o valor pago nunca foi informado. Informe-o para a despesa entrar no caixa.</p>` : ""}
    <div class="gc-grade-campos">
      <label class="gc-campo"><span>Pagamento</span><select name="modo"><option value="total">Total do saldo (${fmtBRL(saldo / 100)})</option><option value="parcial">Parcial</option></select></label>
      ${cmp("Valor pago agora", "valor", fmtNum(saldo / 100), { req: true, attrs: 'inputmode="decimal"' })}
      ${cmp("Data do pagamento", "data", hojeIso(), { tipo: "date", req: true })}
    </div>
    <div class="gc-grade-campos">${temFormaPagamento() ? cmp("Forma de pagamento", "forma", x.forma_pagamento ?? "", { attrs: 'maxlength="60" list="gc-formas" placeholder="PIX, boleto…"' }) : ""}${cmp("Comprovante", "comprovante", x.comprovante ?? "", { attrs: 'maxlength="500" placeholder="link ou número do documento"' })}</div>`,
    aoAbrir: (d) => { const m = d.querySelector('[name="modo"]'); const val = d.querySelector('[name="valor"]'); m.addEventListener("change", () => { if (m.value === "total") val.value = fmtNum(saldo / 100); else { val.value = ""; val.focus(); } }); },
    aoConfirmar: (f) => tentar(async () => {
      const v = fd(f);
      const valor = parseDinheiro(v.valor);
      if (!(valor > 0)) throw new Error("Informe um valor maior que zero.");
      if (Math.round(valor * 100) > saldo && !confirm(`O valor informado é maior que o saldo (${fmtBRL(saldo / 100)}). Registrar mesmo assim?`)) return false;
      const novoPago = Math.round((Number(x.valor_pago ?? 0) * 100) + Math.round(valor * 100)) / 100;
      await criarOuEditar("despesa", x, { valor_pago: novoPago, data_pagamento: v.data, comprovante: v.comprovante || null, ...(temFormaPagamento() && v.forma ? { forma_pagamento: v.forma } : {}) });
      desenharCorpo(); avisar(`Pagamento de ${fmtBRL(valor)} registrado. Total pago: ${fmtBRL(novoPago)}.`);
    }) });
}

function formCancelarDespesa(id) {
  const x = achar("despesa", id); if (!x) return;
  dialogo({ titulo: "Cancelar despesa", perigo: true, confirmar: "Cancelar despesa", html: `<p>Cancelar “${esc(x.descricao)}” (${fmtBRL(x.valor_estimado)}, competência ${fmtMes(String(x.mes).slice(0, 7))})?</p>
    ${cmp("Motivo", "motivo", "", { req: true, attrs: 'maxlength="500"' })}
    <p class="gc-sub">A despesa sai dos totais e do DRE, mas continua visível (riscada), com o histórico de quem cancelou e quando. Pode ser reativada.</p>`,
    aoConfirmar: (f) => tentar(async () => {
      const motivo = fd(f).motivo?.trim(); if (!motivo) throw new Error("Informe o motivo.");
      await criarOuEditar("despesa", x, { cancelada_em: hojeIso(), motivo_cancelamento: motivo });
      desenharCorpo(); avisar("Despesa cancelada. O histórico foi mantido.");
    }) });
}

async function moverDespesa(id, para) {
  const x = achar("despesa", id); if (!x) return;
  dialogo({ titulo: `Mover para ${TIPOS_DESPESA[para]}`, confirmar: "Mover", html: `<p>Mover “${esc(x.descricao)}” (${fmtBRL(x.valor_estimado)}) para <b>${TIPOS_DESPESA[para]}</b>?</p><p class="gc-sub">É a mesma despesa: valores, pagamentos e histórico continuam; ela só muda de aba. Nos totais e no DRE ela continua contando uma única vez.</p>`,
    aoConfirmar: () => tentar(async () => { await criarOuEditar("despesa", x, { tipo: para }); desenharCorpo(); avisar(`Despesa movida para ${TIPOS_DESPESA[para]}.`); }) });
}

function formSugestoes() {
  const lista = sugestoesPendentes();
  if (!lista.length) { avisar("Nenhuma sugestão pendente.", "info"); return; }
  dialogo({ titulo: "Sugestões de categoria", largo: true, confirmar: "Aplicar as marcadas", html: `<p class="gc-sub">Sugeridas pela descrição. Só as que você marcar são gravadas (com histórico). As despesas sem sugestão segura continuam pendentes.</p>
    <div class="gc-rolagem"><table class="gc-tab gc-tab--leitura"><thead><tr><th><input type="checkbox" data-todas checked aria-label="Marcar todas"></th><th>Despesa</th><th>Tipo</th><th>Competência</th><th class="gc-num">Previsto</th><th>Categoria sugerida</th></tr></thead>
    <tbody>${lista.map(({ d, sug }) => `<tr><td><input type="checkbox" name="s" value="${d.id}" checked aria-label="Aplicar"></td><td>${esc(d.descricao)}</td><td>${d.tipo === "administrativa" ? "Administrativa" : "Fixa"}</td><td>${fmtMes(String(d.mes).slice(0, 7))}</td><td class="gc-num">${fmtBRL(d.valor_estimado)}</td>
      <td><select name="c_${d.id}" aria-label="Categoria">${categoriasAtivas().map((k) => `<option value="${esc(k.chave)}" ${k.chave === sug ? "selected" : ""}>${esc(k.rotulo)}</option>`).join("")}</select></td></tr>`).join("")}</tbody></table></div>`,
    aoAbrir: (dlg) => dlg.querySelector("[data-todas]").addEventListener("change", (ev) => dlg.querySelectorAll('input[name="s"]').forEach((c) => { c.checked = ev.target.checked; })),
    aoConfirmar: async (f) => {
      const ids = [...f.querySelectorAll('input[name="s"]:checked')].map((c) => c.value);
      let n = 0;
      for (const id of ids) {
        const x = achar("despesa", id); const cat = f.querySelector(`[name="c_${id}"]`).value;
        try { await criarOuEditar("despesa", x, { categoria: cat }); n++; } catch (err) { if (err.status === 409) continue; throw err; }
      }
      desenharCorpo(); avisar(`${n} categoria(s) aplicada(s).`);
    } });
}

function abrirCategorias() {
  const desenharLista = () => `<table class="gc-tab gc-tab--leitura"><thead><tr><th>Categoria</th><th>Linha do DRE</th><th class="gc-num">Despesas</th><th>Ativa</th><th></th></tr></thead><tbody>
    ${(st.dados.categorias ?? []).map((k) => `<tr data-cat="${k.id}"><td>${esc(k.rotulo)}<br><small class="gc-muted">${esc(k.chave)}</small></td><td>${esc(GRUPOS_DRE[k.grupo_dre] ?? k.grupo_dre)}</td><td class="gc-num">${(st.dados.despesas ?? []).filter((d) => d.categoria === k.chave).length}</td>
      <td><input type="checkbox" data-ativo="${k.id}" ${k.ativo !== false ? "checked" : ""} aria-label="Categoria ativa"></td><td><button type="button" class="gc-link" data-editar-cat="${k.id}">Editar</button></td></tr>`).join("")}</tbody></table>`;
  const d = dialogo({ titulo: "Categorias gerenciais", largo: true, semRodape: true, html: `<p class="gc-sub">A linha do DRE define onde as despesas da categoria entram. Categorias não são excluídas — desative as que não usa mais (o histórico continua apontando para elas).</p>
    <div data-lista>${desenharLista()}</div>
    <h3 class="gc-h3">Nova categoria</h3>
    <div class="gc-grade-campos" data-nova>${cmp("Nome", "rotulo", "", { attrs: 'maxlength="80"' })}${cmp("Código", "chave", "", { attrs: 'maxlength="40" placeholder="ex.: seguros"', dica: "minúsculas, números e _" })}
      <label class="gc-campo"><span>Linha do DRE</span><select name="grupo_dre">${Object.entries(GRUPOS_DRE).filter(([g]) => g !== "sem_categoria").map(([g, r]) => `<option value="${g}">${esc(r)}</option>`).join("")}</select></label></div>
    <button type="button" class="gc-btn gc-btn--sm gc-btn--primario" data-criar>Adicionar categoria</button>` });
  const lista = d.querySelector("[data-lista]");
  const refazer = () => { lista.innerHTML = desenharLista(); };
  d.querySelector('[name="rotulo"]').addEventListener("input", (ev) => { const ch = d.querySelector('[name="chave"]'); if (!ch.dataset.mexeu) ch.value = String(ev.target.value).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40); });
  d.querySelector('[name="chave"]').addEventListener("input", (ev) => { ev.target.dataset.mexeu = "1"; });
  d.querySelector("[data-criar]").addEventListener("click", async () => {
    const v = Object.fromEntries([...d.querySelectorAll("[data-nova] [name]")].map((i) => [i.name, i.value]));
    try { await criarOuEditar("categoria", null, { rotulo: v.rotulo, chave: v.chave, grupo_dre: v.grupo_dre, ordem: (st.dados.categorias?.length ?? 0) * 10 + 10 }); refazer(); avisar("Categoria criada."); d.querySelectorAll("[data-nova] input").forEach((i) => { i.value = ""; delete i.dataset.mexeu; }); }
    catch (err) { avisar(err.message, "erro"); }
  });
  lista.addEventListener("change", async (ev) => {
    const id = ev.target.dataset.ativo; if (!id) return;
    const k = achar("categoria", id);
    try { await criarOuEditar("categoria", k, { ativo: ev.target.checked }); avisar(ev.target.checked ? "Categoria ativada." : "Categoria desativada."); }
    catch (err) { ev.target.checked = !ev.target.checked; avisar(err.message, "erro"); }
  });
  lista.addEventListener("click", async (ev) => {
    const id = ev.target.dataset?.editarCat; if (!id) return;
    const k = achar("categoria", id);
    const nome = prompt("Nome da categoria", k.rotulo); if (nome == null) return;
    const grupo = prompt(`Linha do DRE (${Object.keys(GRUPOS_DRE).filter((g) => g !== "sem_categoria").join(", ")})`, k.grupo_dre); if (grupo == null) return;
    try { await criarOuEditar("categoria", k, { rotulo: nome, grupo_dre: grupo.trim() }); refazer(); avisar("Categoria atualizada."); }
    catch (err) { avisar(err.message, "erro"); }
  });
  const fechar = () => { if (["desp-fixa", "desp-administrativa", "dre"].includes(st.aba)) desenharCorpo(); };
  d.addEventListener("close", fechar);
}

async function exportarDespesas(botao) {
  const tipo = tipoDaAba(st.aba); const hoje = hojeIso();
  const { q, an } = analiseDaAba(tipo);
  const linhas = [[`Base do % Fat. Bruto: ${an.base.rotulo} = ${an.base.disponivel ? fmtBRL(an.base.valor) : "indisponível"} (${PERSPECTIVAS[an.perspectiva].rotulo})`], [], ["Descrição", "Tipo", "Categoria", "Fornecedor", "Competência", "Vencimento", "Previsto", "% Fat. Bruto", "Pago", "Saldo", "Data pgto.", "Forma pgto.", "Situação", "Situação informada", "Recorrência", "Comprovante", "Observação", "Cancelada em", "Motivo"]];
  for (const x of q.linhas) {
    const e = estadoDespesa(x, hoje);
    linhas.push([x.descricao, TIPOS_DESPESA[x.tipo ?? "fixa"], x.categoria ? rotuloCategoria(x.categoria) : "(pendente)", x.fornecedor ?? "", fmtMes(String(x.mes).slice(0, 7)), x.vencimento ? fmtData(x.vencimento) : "", Number(x.valor_estimado), x.cancelada_em ? "" : (an.pctDe(x.id) ?? ""), x.valor_pago == null ? "" : Number(x.valor_pago), e.saldo / 100,
      x.data_pagamento ? fmtData(x.data_pagamento) : "", x.forma_pagamento ?? "", ESTADOS_DESPESA[e.estado], x.situacao ?? "", RECORRENCIAS[x.recorrencia ?? "unica"], x.comprovante ?? "", x.observacao ?? "", x.cancelada_em ? fmtData(x.cancelada_em) : "", x.motivo_cancelamento ?? ""]);
  }
  linhas.push([], ["TOTAL (sem canceladas)", "", "", "", "", "", q.previsto, an.totais.pct ?? "", q.pago, q.saldo], ["Vencido", q.vencido], ["Canceladas", q.qtdCanceladas, "", "", "", "", q.canceladoPrevisto]);
  await baixarTabela(botao, `gestao-crescer-despesas-${tipo}-${filtrosDespesaEfetivos(tipo).ym || "periodo"}`, [{ nome: tipo === "fixa" ? "Despesas fixas" : "Despesas administrativas", linhas, larguras: [36, 16, 22, 22, 16, 12, 14, 12, 14, 14, 12, 16, 18, 20, 12, 30, 30, 12, 30] }]);
}

// ---------------------------------------------------------------------------------------------------------------------
// DRE GERENCIAL
// ---------------------------------------------------------------------------------------------------------------------
function periodoDre() {
  const c2 = st.dre;
  return periodo(c2.tipo, st.ym, c2.de || st.ym, c2.ate || st.ym);
}
const fmtPeriodo = ({ de, ate }) => (de === ate ? fmtMes(de) : `${fmtMes(de)} a ${fmtMes(ate)}`);
function calcularDre() {
  const p = periodoDre(); const hoje = hojeIso();
  const atual = dre(st.dados, { ...p, modo: st.dre.modo }, hoje, st.idx);
  let comp = null, rotComp = "";
  if (st.dre.comparar === "anterior") { const pa = periodoAnterior(p); comp = dre(st.dados, { ...pa, modo: st.dre.modo }, hoje, st.idx); rotComp = fmtPeriodo(pa); }
  else if (st.dre.comparar === "projetado" && st.dre.modo !== "projetado") { comp = dre(st.dados, { ...p, modo: "projetado" }, hoje, st.idx); rotComp = "Projetado"; }
  else if (st.dre.comparar === "realizado" && st.dre.modo !== "realizado") { comp = dre(st.dados, { ...p, modo: "realizado" }, hoje, st.idx); rotComp = "Realizado"; }
  return { p, atual, comp, rotComp };
}

function htmlDre() {
  const c2 = st.dre;
  return `<div class="gc-barra-topo">${seletorMes()}<span class="gc-espaco"></span>
    <button class="gc-btn gc-btn--sm gc-btn--quieto" data-acao="imprimir-dre">Imprimir</button><button class="gc-btn gc-btn--sm" data-acao="exportar-dre">Exportar Excel</button></div>
  <div class="gc-filtros gc-filtros--dre">
    <label class="gc-rot-inline">Período <select data-dre="tipo">${[["mes", "Mês"], ["trimestre", "Trimestre"], ["semestre", "Semestre"], ["ano", "Ano"], ["personalizado", "Personalizado"]].map(([k, r]) => `<option value="${k}" ${c2.tipo === k ? "selected" : ""}>${r}</option>`).join("")}</select></label>
    ${c2.tipo === "personalizado" ? `<label class="gc-rot-inline">de <input type="month" data-dre="de" value="${esc(c2.de || st.ym)}"></label><label class="gc-rot-inline">até <input type="month" data-dre="ate" value="${esc(c2.ate || st.ym)}"></label>` : ""}
    <label class="gc-rot-inline">Visão <select data-dre="modo">${Object.entries(MODOS_DRE).map(([k, r]) => `<option value="${k}" ${c2.modo === k ? "selected" : ""}>${r}</option>`).join("")}</select></label>
    <label class="gc-rot-inline">Comparar com <select data-dre="comparar"><option value="">—</option><option value="anterior" ${c2.comparar === "anterior" ? "selected" : ""}>Período anterior</option>${c2.modo !== "projetado" ? `<option value="projetado" ${c2.comparar === "projetado" ? "selected" : ""}>Projetado</option>` : ""}${c2.modo !== "realizado" ? `<option value="realizado" ${c2.comparar === "realizado" ? "selected" : ""}>Realizado</option>` : ""}</select></label>
  </div>
  <div id="gc-dre"></div>`;
}
function ligarFiltrosDre(corpo) {
  corpo.querySelectorAll("[data-dre]").forEach((el) => el.addEventListener("change", (e) => {
    e.stopPropagation();
    st.dre[el.dataset.dre] = el.value;
    if (el.dataset.dre === "modo" && st.dre.comparar === el.value) st.dre.comparar = "";
    desenharCorpo();
  }));
}

function desenharDre() {
  const alvo = host.querySelector("#gc-dre"); if (!alvo) return;
  const { p, atual: a, comp, rotComp } = calcularDre();
  const linhasCmp = comp ? compararDre(a, comp) : null;
  const k = (rot, val, sub = "", tom = "") => `<div class="gc-kpi ${tom ? `gc-kpi--${tom}` : ""}"><span class="gc-kpi-rot">${rot}</span><strong class="gc-kpi-val">${val}</strong>${sub ? `<span class="gc-kpi-sub">${sub}</span>` : ""}</div>`;
  const caixa = st.dre.modo === "caixa";
  alvo.innerHTML = `<h2 class="gc-dre-tit">${caixa ? "Visão de caixa" : "DRE gerencial"} · ${esc(fmtPeriodo(p))} <span class="gc-etiqueta ${caixa ? "gc-etiqueta--caixa" : "gc-etiqueta--mes"}">${MODOS_DRE[st.dre.modo]}</span></h2>
  ${caixa ? `<p class="gc-sub">Entradas e saídas pela DATA DE PAGAMENTO informada. Não é DRE por competência nem saldo bancário.</p>` : ""}
  ${a.insuficiente ? `<div class="gc-aviso">Dados realizados insuficientes neste período: nenhum pagamento informado${caixa ? " com data" : ""}. O resultado abaixo NÃO representa o período.</div>` : ""}
  ${a.avisos.length ? `<ul class="gc-avisos-dre">${a.avisos.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
  <div class="gc-kpis gc-kpis--compactos">
    ${k(caixa ? "Entradas" : "Receita bruta", moeda(a.receita))}${k(caixa ? "Saídas" : "Despesas", moeda(-a.despesas), `${a.qtdDespesas} lançamento(s)`)}
    ${k("Resultado gerencial", moeda(a.resultado), "", a.resultado < 0 ? "bad" : "destaque")}
    ${k("Margem bruta", fmtPct(a.margens.bruta))}${k("Margem operacional", fmtPct(a.margens.operacional))}${k("Margem gerencial", fmtPct(a.margens.gerencial), "", a.margens.gerencial != null && a.margens.gerencial < 0 ? "bad" : "")}
  </div>
  <div class="gc-rolagem"><table class="gc-tab gc-tab--dre"><thead><tr><th>Linha</th><th class="gc-num">${esc(fmtPeriodo(p))}</th><th class="gc-num">% receita</th>${comp ? `<th class="gc-num">${esc(rotComp)}</th><th class="gc-num">Diferença</th><th class="gc-num">Variação</th>` : ""}</tr></thead>
  <tbody>${a.linhas.map((l, i) => {
    const cm = linhasCmp?.[i];
    const exp = l.itens?.length;
    return `<tr class="gc-dre-${l.tipo}${l.nivel ? " gc-dre-sub" : ""}">
      <td>${exp ? `<button class="gc-dre-exp" data-acao="dre-exp" data-chave="${l.chave}" aria-expanded="false">${esc(l.rotulo)} <small class="gc-muted">(${l.itens.length})</small></button>` : esc(l.rotulo)}</td>
      <td class="gc-num">${moeda(l.valor)}</td><td class="gc-num">${fmtPct(l.pct)}</td>
      ${cm ? `<td class="gc-num">${moeda(cm.b)}</td><td class="gc-num">${moeda(cm.diferenca, { sinal: true })}</td><td class="gc-num">${cm.variacao == null ? "—" : fmtPct(cm.variacao)}</td>` : ""}</tr>
      ${exp ? `<tr class="gc-dre-itens" data-itens="${l.chave}" hidden><td colspan="${comp ? 6 : 3}"><table class="gc-tab gc-tab--leitura"><thead><tr><th>Origem</th><th>${caixa ? "Pago em" : "Competência"}</th><th class="gc-num">Valor</th></tr></thead><tbody>
        ${l.itens.slice(0, 300).map((x) => `<tr><td>${esc(x.rotulo)}</td><td>${x.data ? (String(x.data).length === 10 && !/-01$/.test(x.data) || caixa ? fmtData(String(x.data)) : fmtMes(String(x.data).slice(0, 7))) : "—"}</td><td class="gc-num">${moeda(x.valor)}</td></tr>`).join("")}
        ${l.itens.length > 300 ? `<tr><td colspan="3" class="gc-muted">… e mais ${l.itens.length - 300} (todas no Excel)</td></tr>` : ""}</tbody></table></td></tr>` : ""}`;
  }).join("")}</tbody></table></div>
  <p class="gc-sub">Cada despesa entra uma única vez, pela categoria (fixa ou administrativa não muda a linha). Despesas canceladas ficam fora. Situações e pagamentos são os informados pela equipe — não há conciliação bancária.</p>`;
}

async function exportarDre(botao) {
  const { p, atual: a, comp, rotComp } = calcularDre();
  const cmp2 = comp ? compararDre(a, comp) : null;
  const cab = ["Linha", fmtPeriodo(p), "% receita", ...(comp ? [rotComp, "Diferença", "Variação %"] : [])];
  const linhas = [[`${st.dre.modo === "caixa" ? "Visão de caixa" : "DRE gerencial"} — ${fmtPeriodo(p)} — ${MODOS_DRE[st.dre.modo]}`], [], cab,
    ...a.linhas.map((l, i) => [l.rotulo, l.valor, l.pct ?? "", ...(cmp2 ? [cmp2[i].b, cmp2[i].diferenca, cmp2[i].variacao ?? ""] : [])]),
    [], ["Margem bruta %", a.margens.bruta ?? ""], ["Margem operacional %", a.margens.operacional ?? ""], ["Margem gerencial %", a.margens.gerencial ?? ""], [], ...a.avisos.map((x) => ["Aviso", x])];
  const origem = [["Linha", "Origem", "Data/competência", "Valor"]];
  for (const l of a.linhas) for (const x of l.itens ?? []) origem.push([l.rotulo, x.rotulo, x.data ?? "", x.valor]);
  await baixarTabela(botao, `gestao-crescer-dre-${st.dre.modo}-${p.de}${p.ate !== p.de ? `-a-${p.ate}` : ""}`, [{ nome: "DRE", linhas, larguras: [44, 18, 12, 18, 16, 12] }, { nome: "Origem", linhas: origem, larguras: [40, 70, 16, 16] }]);
}

/** Excel montado na tela e formatado no servidor (com permissão e auditoria, sem valores no log). */
async function baixarTabela(botao, nome, abas) {
  if (botao) botao.disabled = true;
  try {
    const r = await chamar("/exportacao/tabela", { method: "POST", json: { nome, abas } });
    const bytes = Uint8Array.from(atob(r.conteudoBase64), (ch) => ch.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const a2 = document.createElement("a"); a2.href = url; a2.download = r.arquivoNome; document.body.appendChild(a2); a2.click(); a2.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    avisar(`Excel gerado: ${r.arquivoNome}.`);
  } catch (err) { avisar(err.message, "erro"); }
  finally { if (botao) botao.disabled = false; }
}

// ---------------------------------------------------------------------------------------------------------------------
// Edição inline: salva ao sair do campo; versão por registro; totais refeitos sem redesenhar a tabela
// ---------------------------------------------------------------------------------------------------------------------
const COLECAO = { cliente: "clientes", contrato: "contratos", empresa: "empresas", parcela: "parcelas", despesa: "despesas", conferencia: "conferencias", categoria: "categorias" };
const achar = (ent, id) => (st.dados[COLECAO[ent]] ?? []).find((x) => x.id === id);
function substituir(ent, novo) {
  const lista = (st.dados[COLECAO[ent]] ??= []);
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
  const inp = e.target.closest?.("input.gc-cel, select.gc-cel");
  if (!inp || inp.readOnly || inp.disabled) return;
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
    const campos = { [campo]: campo === "mes" ? novo : (novo === "" ? null : novo) };
    if (ent === "parcela" && campo === "data_pagamento" && reg.data_pagamento_deduzida) campos.data_pagamento_deduzida = false;   // corrigir = deixa de ser deduzida
    const salvo = await chamar(`/registros/${ent}/${id}`, { method: "PUT", json: { campos, versao: reg.versao } });
    substituir(ent, salvo);
    marcar(inp, "salvo");
    if (["valor", "valor_estimado", "valor_pago"].includes(campo)) inp.value = fmtNum(salvo[campo]);
    const tr = inp.closest("tr[data-cat]");
    if (tr && ent === "parcela") tr.dataset.cat = categoriaDe(salvo);
    if (ent === "parcela" && campo === "data_pagamento" && reg.data_pagamento_deduzida) { inp.classList.remove("gc-cel--deduzida"); inp.parentElement.querySelector(".gc-deduzida")?.remove(); }
    atualizarTotais();
    // Despesa que muda de competência (sai do filtro) ou cujos valores/datas mudam o estado: redesenha a tabela da aba.
    if (ent === "despesa" && ["mes", "categoria"].includes(campo)) desenharCorpo();
    else if (ent === "despesa") atualizarDespesa(salvo);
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
  // Cartões, fatias e meses do gráfico (role=button sem ser <button>): Enter/Espaço = clique.
  const alvoBotao = e.target.closest?.('[role="button"][data-acao]');
  if (alvoBotao && alvoBotao.tagName !== "BUTTON" && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); alvoBotao.dispatchEvent(new MouseEvent("click", { bubbles: true })); return; }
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
    } else if (["saldo-cli", "saldo-ctr", "saldo-emp", "saldo-ctr-det", "saldo-emp-det", "emp-pago", "emp-saldo", "parc-saldo"].includes(tipo)) {
      const hoje = hojeIso();
      if (tipo === "parc-saldo") { const p = achar("parcela", id); if (p) el.innerHTML = celSaldo(p); return; }
      const s = tipo === "saldo-cli" ? saldoCliente(st.idx, id, hoje)
        : tipo.startsWith("saldo-ctr") ? (st.idx.contratos.get(id) ? saldoContrato(st.idx, st.idx.contratos.get(id), hoje) : null)
          : saldoEmpresa(st.idx, id, hoje);
      if (!s) return;
      if (tipo === "emp-pago") el.textContent = fmtBRL(s.pago);
      else if (tipo === "emp-saldo") el.textContent = fmtBRL(s.pendente);
      else if (tipo.endsWith("-det")) el.innerHTML = htmlSaldoDetalhe(s);
      else el.innerHTML = htmlSaldoLinha(s, "");
    }
  });
}
/**
 * Depois de editar uma despesa no lugar: refaz o resumo da linha, os % sobre o faturamento, os cartões, a análise e
 * os rodapés — sem redesenhar o painel de detalhes (o foco continua no campo seguinte).
 */
function atualizarDespesa(salvo) {
  const tipo = tipoDaAba(st.aba); if (!tipo) return;
  if ((salvo.tipo ?? "fixa") !== tipo) return desenharCorpo();
  const ctx = analiseDaAba(tipo);
  const e = estadoDespesa(salvo, ctx.hoje);
  host.querySelectorAll(`[data-tot="desp-estado:${salvo.id}"], [data-tot="desp-estado2:${salvo.id}"]`).forEach((el) => { el.innerHTML = chipDespesa(salvo, e); });
  const saldoEl = host.querySelector(`[data-tot="desp-saldo:${salvo.id}"]`); if (saldoEl) saldoEl.textContent = fmtBRL(e.saldo / 100);
  const resumo = host.querySelector(`[data-resumo="${salvo.id}"]`); if (resumo) resumo.innerHTML = htmlResumoDespesa(salvo, ctx);
  host.querySelectorAll('[data-tot^="desp-pct:"]').forEach((td) => { const id = td.dataset.tot.split(":")[1]; const x = achar("despesa", id); if (x) td.innerHTML = x.cancelada_em ? "—" : pctSobre(ctx.an.pctDe(id), ctx.an, { curto: true }); });
  const cards = host.querySelector("#gc-desp-cards"); if (cards) cards.innerHTML = htmlCardsDespesas(ctx);
  const an = host.querySelector("#gc-desp-analise");
  if (an) { an.innerHTML = htmlAnaliseDespesas(ctx.an, ctx.f.analise !== "0"); an.querySelector("details")?.addEventListener("toggle", (ev) => { ctx.f.analise = ev.target.open ? "1" : "0"; }); }
  const pc = host.querySelector('[data-tot="desp-rodape"]'); if (pc) pc.innerHTML = htmlRodapeCompacto(ctx);
  const pd = host.querySelector('[data-tot="desp-rodape-det"]'); if (pd) pd.innerHTML = htmlRodapeDetalhado(ctx);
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
  if (acao === "confirmar-data") {
    const reg = achar("parcela", id);
    try {
      const salvo = await chamar(`/registros/parcela/${id}`, { method: "PUT", json: { campos: { data_pagamento_deduzida: false }, versao: reg.versao } });
      substituir("parcela", salvo); b.closest(".gc-deduzida")?.parentElement?.querySelector(".gc-cel--deduzida")?.classList.remove("gc-cel--deduzida"); b.closest(".gc-deduzida")?.remove();
      avisar(`Data de pagamento ${fmtData(salvo.data_pagamento)} confirmada.`);
    } catch (err) { if (err.status === 409) await recarregar(err.message); else avisar(err.message, "erro"); }
    return;
  }
  if (acao === "imprimir") return imprimirMes();
  if (acao === "exportar") return exportarMes(b);
  if (acao === "ir") { try { return irPara(JSON.parse(b.dataset.destino)); } catch { return; } }
  if (acao === "mes-ir") { st.ym = b.dataset.ym; return desenharCorpo(); }
  if (acao === "exportar-saldos") return exportarSaldos(b);
  if (acao === "exportar-despesas") return exportarDespesas(b);
  if (acao === "imprimir-despesas") return imprimirDespesas();
  if (acao === "exportar-dre") return exportarDre(b);
  if (acao === "imprimir-dre") return imprimirDre();
  if (acao === "pagar-despesa") return formPagarDespesa(id);
  if (acao === "cancelar-despesa") return formCancelarDespesa(id);
  if (acao === "mover-despesa") return moverDespesa(id, b.dataset.para);
  if (acao === "desp-exp") {
    const det = host.querySelector(`[data-det="${id}"]`); const x = achar("despesa", id); if (!det || !x) return;
    const abrir = det.hidden;
    if (abrir) { st.despAbertas.add(id); det.firstElementChild.innerHTML = htmlDetalheDespesa(x); ligarHistoricos(det); } else st.despAbertas.delete(id);
    det.hidden = !abrir;
    host.querySelector(`[data-resumo="${id}"]`)?.classList.toggle("gc-despc-linha--aberta", abrir);
    b.setAttribute("aria-expanded", String(abrir)); b.querySelector('[aria-hidden="true"]').textContent = abrir ? "▾" : "▸";
    return;
  }
  if (acao === "desp-vista" || acao === "ordenar-pct" || acao === "desp-sem-categoria") {
    const f = st.filtros[st.aba]; if (!f) return;
    if (acao === "desp-vista") f.vista = b.dataset.vista;
    if (acao === "ordenar-pct") f.ordem = f.ordem === "pct:desc" ? "pct:asc" : "pct:desc";
    if (acao === "desp-sem-categoria") f.categoria = "__sem";
    return desenharCorpo();
  }
  if (acao === "categorias") return abrirCategorias();
  if (acao === "sugestoes") return formSugestoes();
  if (acao === "reativar-despesa" || acao === "aplicar-sugestao") {
    const reg = achar("despesa", id);
    const campos = acao === "reativar-despesa" ? { cancelada_em: null, motivo_cancelamento: null } : { categoria: b.dataset.sug };
    try { await criarOuEditar("despesa", reg, campos); desenharCorpo(); avisar(acao === "reativar-despesa" ? "Despesa reativada." : "Categoria aplicada."); }
    catch (err) { if (err.status === 409) await recarregar(err.message); else avisar(err.message, "erro"); }
    return;
  }
  if (acao === "dre-exp") {
    const linha = host.querySelector(`[data-itens="${b.dataset.chave}"]`); if (!linha) return;
    linha.hidden = !linha.hidden; b.setAttribute("aria-expanded", String(!linha.hidden));
    return;
  }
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

const ROTULO_CAMPO = { nome: "Nome", observacao: "Observação", descricao: "Descrição", data_contrato: "Data do contrato", qtd_lojas: "Lojas", valor_contratado: "Valor contratado", razao_social: "Razão social", cnpj: "CNPJ", ordem: "Ordem", numero: "Nº", total: "De", vencimento: "Vencimento", vencimento_texto: "Vencimento (texto)", valor: "Valor", situacao: "Situação", data_pagamento: "Data de pagamento", data_pagamento_deduzida: "Ano da data de pagamento deduzido", mes: "Mês", valor_estimado: "Valor estimado", valor_pago: "Valor pago", status: "Status", cliente_id: "Cliente", contrato_id: "Contrato", empresa_id: "Empresa" };
Object.assign(ROTULO_CAMPO, { tipo: "Aba (tipo)", categoria: "Categoria", fornecedor: "Fornecedor", recorrencia: "Recorrência", comprovante: "Comprovante", cancelada_em: "Cancelada em", motivo_cancelamento: "Motivo do cancelamento", forma_pagamento: "Forma de pagamento", rotulo: "Nome", grupo_dre: "Linha do DRE", ativo: "Ativa", chave: "Código" });
const fmtV = (k, v) => v == null || v === "" ? "—" : k === "tipo" ? (TIPOS_DESPESA[v] ?? v) : k === "categoria" ? rotuloCategoria(v) : k === "recorrencia" ? (RECORRENCIAS[v] ?? v) : k === "cancelada_em" ? fmtData(String(v)) : k === "data_pagamento_deduzida" ? (v ? "sim" : "não (confirmada)") : ["valor", "valor_contratado", "valor_estimado", "valor_pago"].includes(k) ? fmtBRL(v) : ["vencimento", "data_pagamento", "data_contrato"].includes(k) ? fmtData(String(v)) : k === "mes" ? fmtMes(String(v).slice(0, 7)) : k === "cnpj" ? fmtCnpj(v) : String(v);
async function abrirHistorico(ent, id) {
  const d = dialogo({ titulo: "Histórico de alterações", largo: true, semRodape: true, html: `<p class="gc-muted">Carregando…</p>` });
  await carregarHistorico(d.querySelector(".gc-dlg-corpo"), ent, id);
}
/** Histórico de um registro dentro de um elemento (diálogo ou detalhes expandidos da despesa). */
async function carregarHistorico(alvo, ent, id) {
  try {
    const linhas = await chamar(`/historico/${ent}/${id}`);
    const ACAO = { criado: "Criado", editado: "Editado", excluido: "Excluído", importado: "Importado" };
    alvo.innerHTML = linhas.length ? `<ol class="gc-hist">${linhas.map((h) => {
      const chaves = h.acao === "editado" ? Object.keys(h.depois ?? {}) : [];
      return `<li><div><b>${ACAO[h.acao] ?? h.acao}</b> · ${new Date(h.em).toLocaleString("pt-BR")} · ${esc(h.ator_nome ?? "—")}</div>
        ${chaves.length ? `<ul>${chaves.map((k) => `<li>${ROTULO_CAMPO[k] ?? k}: <s>${esc(fmtV(k, h.antes?.[k]))}</s> → <b>${esc(fmtV(k, h.depois?.[k]))}</b></li>`).join("")}</ul>` : ""}
        ${h.acao === "criado" && h.depois?.origem?.celula ? `<small class="gc-muted">Origem: planilha, célula ${esc(h.depois.origem.celula)}</small>` : ""}</li>`;
    }).join("")}</ol>` : `<p class="gc-muted">Sem alterações registradas${achar(ent, id)?.importacao_id ? " (registro importado da planilha e ainda não editado)" : ""}.</p>`;
  } catch (err) { alvo.innerHTML = `<p class="gc-aviso gc-aviso--erro">${esc(err.message)}</p>`; }
}

// ---------------------------------------------------------------------------------------------------------------------
// Importação da planilha (prévia → aplicação)
// ---------------------------------------------------------------------------------------------------------------------
const lerBase64 = (arquivo) => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] ?? ""); r.onerror = () => ko(new Error("Não foi possível ler o arquivo.")); r.readAsDataURL(arquivo); });
function abrirImportacao() {
  let previa = null; let corpo = null; const comoNovos = new Set();
  const d = dialogo({ titulo: "Importar planilha do relatório detalhado", largo: true, confirmar: "Aplicar importação", html: `
    <p class="gc-sub">Lê a planilha original (.xlsx) em blocos — contratos, empresas, parcelas, quadro do mês e despesas estimadas — e mostra a prévia. Nada é gravado antes de você confirmar. Reimportar o mesmo arquivo não duplica registros nem desfaz edições.</p>
    <div class="gc-grade-campos"><label class="gc-campo"><span>Arquivo .xlsx</span><input type="file" name="arquivo" accept=".xlsx"></label>
      ${cmp("Mês das despesas estimadas", "mesDespesas", "", { tipo: "month", dica: "Vazio = o mês do quadro (célula G1)." })}</div>
    <button type="button" class="gc-btn gc-btn--sm" data-gerar>Gerar prévia</button>
    <div data-previa></div>`,
    aoAbrir: (dlg) => {
      dlg.querySelector("[data-ok]").disabled = true;
      const alvo = dlg.querySelector("[data-previa]");
      const gerar = async (novoArquivo) => {
        const arq = dlg.querySelector('input[name="arquivo"]').files[0];
        if (!arq) { alvo.innerHTML = `<p class="gc-aviso gc-aviso--erro">Escolha o arquivo.</p>`; return; }
        alvo.innerHTML = `<p class="gc-muted">Lendo a planilha e comparando com o que já está no sistema…</p>`;
        dlg.querySelector("[data-ok]").disabled = true;
        try {
          if (novoArquivo || !corpo) { comoNovos.clear(); corpo = { arquivoNome: arq.name, conteudoBase64: await lerBase64(arq) }; }
          corpo = { ...corpo, mesDespesas: dlg.querySelector('input[name="mesDespesas"]').value || null, importarComoNovos: [...comoNovos] };
          previa = await chamar("/importacoes/previa", { method: "POST", json: corpo });
          alvo.innerHTML = htmlPrevia(previa, comoNovos);
          dlg.querySelector("[data-ok]").disabled = false;
        } catch (err) { previa = null; alvo.innerHTML = `<p class="gc-aviso gc-aviso--erro">${esc(err.message)}</p>`; }
      };
      dlg.querySelector("[data-gerar]").addEventListener("click", () => gerar(true));
      // Contrato ambíguo: a equipe decide, caso a caso, importar como contrato NOVO (a prévia é refeita na hora).
      alvo.addEventListener("change", (ev) => {
        const cx = ev.target.closest("[data-como-novo]"); if (!cx) return;
        if (cx.checked) comoNovos.add(cx.dataset.comoNovo); else comoNovos.delete(cx.dataset.comoNovo);
        gerar(false);
      });
    },
    aoConfirmar: async () => {
      if (!previa) throw new Error("Gere a prévia antes de aplicar.");
      const r = await chamar("/importacoes", { method: "POST", json: { ...corpo, arquivoSha256: previa.arquivo.sha256 } });
      await carregar(); desenhar();
      const c = r.criados;
      avisar(`Importação aplicada: ${c.clientes} cliente(s), ${c.contratos} contrato(s), ${c.empresas} empresa(s), ${c.parcelas} parcela(s), ${c.despesas} despesa(s) novas; ${c.conferencias} pendência(s) de conferência. Registros existentes, editados ou excluídos foram mantidos como estavam.`);
    } });
  return d;
}
const ESTADOS_PREVIA = [["novo", "Novo (será criado)"], ["existente", "Já existe"], ["excluido", "Excluído anteriormente (não volta)"], ["divergente", "Possível divergência (sistema mantido)"], ["ambiguo", "Ambíguo (não importado)"]];
function htmlPlano(pl, comoNovos) {
  const ents = [["clientes", "Clientes"], ["contratos", "Contratos"], ["empresas", "Empresas"], ["parcelas", "Parcelas"], ["despesas", "Despesas"]];
  const porEstado = (e) => pl.itens.filter((i) => i.estado === e);
  return `<h3 class="gc-h3">Comparação com o que já está no sistema</h3>
  <div class="gc-rolagem"><table class="gc-tab gc-tab--leitura gc-tab--plano"><thead><tr><th></th>${ESTADOS_PREVIA.map(([, r]) => `<th class="gc-num">${r}</th>`).join("")}</tr></thead>
  <tbody>${ents.map(([k, r]) => `<tr><td>${r}</td>${ESTADOS_PREVIA.map(([e]) => `<td class="gc-num ${pl.status[k][e] && e !== "novo" && e !== "existente" ? "gc-destaque-" + e : ""}">${pl.status[k][e]}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
  ${pl.ambiguos.length ? `<div class="gc-aviso gc-aviso--erro"><b>${pl.ambiguos.length} contrato(s) ambíguo(s)</b> — não serão importados; viram pendência de conferência. Marque “importar como novo” só se tiver certeza de que é outro contrato.<ul>${pl.ambiguos.map((a) => `<li><b>${esc(a.descricao)}</b> <small>(${esc(a.celula)})</small> — ${esc(a.motivo)}${a.candidatos.length ? `; no sistema: ${a.candidatos.map(esc).join(" | ")}` : ""}
    <label class="gc-check"><input type="checkbox" data-como-novo="${esc(a.chave)}" ${comoNovos.has(a.chave) ? "checked" : ""}> importar como contrato novo</label></li>`).join("")}</ul></div>` : ""}
  ${comoNovos.size ? `<p class="gc-aviso">${comoNovos.size} contrato(s) marcados para importar como novos.</p>` : ""}
  ${["divergente", "excluido"].map((e) => porEstado(e).length ? `<details ${e === "divergente" ? "open" : ""}><summary>${ESTADOS_PREVIA.find((x) => x[0] === e)[1]}: ${porEstado(e).length} item(ns)</summary><ul class="gc-lista-plano">${porEstado(e).map((i) => `<li>${esc(i.descricao)}</li>`).join("")}</ul></details>` : "").join("")}
  ${pl.totalItens > pl.itens.length ? `<p class="gc-sub">Mostrando ${pl.itens.length} de ${pl.totalItens} itens.</p>` : ""}
  <p class="gc-sub">Pendências de conferência que serão criadas: <b>${pl.pendenciasNovas}</b>. Nada existente é sobrescrito; edições da equipe são preservadas.</p>`;
}
function htmlPrevia(p, comoNovos = new Set()) {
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
  ${htmlPlano(p.plano, comoNovos)}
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
    corpo.innerHTML = `<p class="gc-sub">Toda conta com acesso ativo ao Painel Administrativo já consulta e edita a Gestão Crescer automaticamente. Aqui se concede o que vai além disso (importar a planilha).</p>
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
// Relatório mensal: impressão (folha própria, sem o resto do painel) e Excel (gerado no servidor, com permissão e auditoria)
// ---------------------------------------------------------------------------------------------------------------------
const botoesRelatorio = () => `<button class="gc-btn gc-btn--sm gc-btn--quieto" data-acao="imprimir" title="Imprimir o relatório de ${fmtMes(st.ym)}">Imprimir relatório do mês</button><button class="gc-btn gc-btn--sm" data-acao="exportar" title="Cobranças e despesas de ${fmtMes(st.ym)} em Excel">Exportar Excel</button>`;
function imprimirMes() {
  const v = visaoGeral(st.dados, st.ym, hojeIso(), st.idx);
  const q = cobrancasDoMes(st.dados, st.ym, {}, st.idx);
  const d = despesasDoMes(st.dados, st.ym);
  const folha = document.createElement("section");
  folha.id = "gc-impressao";
  folha.innerHTML = `<h1>Gestão Crescer — Relatório de ${fmtMes(st.ym)}</h1>
    <p class="gc-imp-sub">Emitido em ${new Date().toLocaleString("pt-BR")}. Situações informadas pela equipe; não há conciliação bancária. A diferença projetada não é lucro nem saldo bancário.</p>
    <table class="gc-imp-kpis"><tbody>
      <tr><td>Recebimentos previstos</td><td>${fmtBRL(v.recebimentosPrevistos)}</td><td>Cobranças do mês</td><td>${v.cobrancasMes}</td></tr>
      <tr><td>Pagamentos informados</td><td>${fmtBRL(v.pagamentosInformados)}</td><td>Parcelas com atraso identificado</td><td>${v.atrasoQtd} · ${fmtBRL(v.atrasoValor)}</td></tr>
      <tr><td>Despesas estimadas</td><td>${fmtBRL(v.despesasEstimadas)}</td><td>Despesas informadas como pagas</td><td>${fmtBRL(v.despesasPagas)}</td></tr>
      <tr><td><b>Diferença projetada</b></td><td><b>${fmtBRL(v.diferencaProjetada)}</b></td><td></td><td></td></tr></tbody></table>
    <h2>Cobranças do mês (${q.qtd})</h2>
    <table><thead><tr><th>Vencimento</th><th>Cliente</th><th>Razão social</th><th>CNPJ</th><th>Valor</th><th>Situação informada</th></tr></thead>
      <tbody>${q.linhas.map(({ parcela: p, empresa: e, cliente: c }) => `<tr><td>${fmtData(p.vencimento)}</td><td>${esc(c.nome)}</td><td>${esc(e.razao_social)}</td><td>${esc(fmtCnpj(e.cnpj)) || "—"}</td><td class="gc-num">${fmtBRL(p.valor)}</td><td>${esc(p.situacao ?? "—")}</td></tr>`).join("")}</tbody>
      <tfoot><tr><td colspan="4">Total</td><td class="gc-num">${fmtBRL(q.total)}</td><td></td></tr></tfoot></table>
    <h2>Despesas estimadas (${d.linhas.length}) — fixas e administrativas, sem as canceladas</h2>
    <table><thead><tr><th>Tipo</th><th>Descrição</th><th>Valor estimado</th><th>Valor pago (informado)</th><th>Situação</th></tr></thead>
      <tbody>${d.linhas.map((x) => `<tr><td>${x.tipo === "administrativa" ? "Administrativa" : "Fixa"}</td><td>${esc(x.descricao)}</td><td class="gc-num">${fmtBRL(x.valor_estimado)}</td><td class="gc-num">${e.estado === "cancelada" ? "—" : fmtPct(an.pctDe(x.id))}</td><td class="gc-num">${x.valor_pago == null ? "—" : fmtBRL(x.valor_pago)}</td><td>${esc(x.situacao ?? "")}</td></tr>`).join("")}</tbody>
      <tfoot><tr><td colspan="2">Total</td><td class="gc-num">${fmtBRL(d.estimado)}</td><td class="gc-num">${fmtBRL(d.pago)}</td><td></td></tr></tfoot></table>`;
  imprimirFolha(folha);
}
function imprimirDespesas() {
  const tipo = tipoDaAba(st.aba); const hoje = hojeIso(); const f = filtrosDespesaEfetivos(tipo);
  const { q, an } = analiseDaAba(tipo);
  const folha = document.createElement("section"); folha.id = "gc-impressao";
  folha.innerHTML = `<h1>Gestão Crescer — ${TIPOS_DESPESA[tipo]} · ${f.ym ? fmtMes(f.ym) : f.de ? `${fmtMes(f.de)} a ${fmtMes(f.ate || f.de)}` : "todas as competências"}</h1>
    <p class="gc-imp-sub">Emitido em ${new Date().toLocaleString("pt-BR")}. Previsto ${fmtBRL(q.previsto)} · pago ${fmtBRL(q.pago)} · saldo ${fmtBRL(q.saldo)} · vencido ${fmtBRL(q.vencido)}. Canceladas: ${q.qtdCanceladas} (fora dos totais).<br>% Fat. Bruto sobre ${esc(an.base.rotulo)}${an.base.disponivel ? ` = ${fmtBRL(an.base.valor)}` : " (indisponível)"} · ${esc(PERSPECTIVAS[an.perspectiva].rotulo)} · impacto total ${fmtPct(an.totais.pct)}.</p>
    <table><thead><tr><th>Descrição</th><th>Categoria</th><th>Fornecedor</th><th>Competência</th><th>Vencimento</th><th>Previsto</th><th>% Fat. Bruto</th><th>Pago</th><th>Situação</th></tr></thead>
    <tbody>${q.linhas.map((x) => { const e = estadoDespesa(x, hoje); return `<tr${e.estado === "cancelada" ? ' style="text-decoration:line-through;color:#777"' : ""}><td>${esc(x.descricao)}</td><td>${x.categoria ? esc(rotuloCategoria(x.categoria)) : "(pendente)"}</td><td>${esc(x.fornecedor ?? "")}</td><td>${fmtMes(String(x.mes).slice(0, 7))}</td><td>${x.vencimento ? fmtData(x.vencimento) : "—"}</td><td class="gc-num">${fmtBRL(x.valor_estimado)}</td><td class="gc-num">${x.valor_pago == null ? "—" : fmtBRL(x.valor_pago)}</td><td>${ESTADOS_DESPESA[e.estado]}</td></tr>`; }).join("")}</tbody>
    <tfoot><tr><td colspan="5">Total (sem canceladas)</td><td class="gc-num">${fmtBRL(q.previsto)}</td><td class="gc-num">${fmtPct(an.totais.pct)}</td><td class="gc-num">${fmtBRL(q.pago)}</td><td></td></tr></tfoot></table>`;
  imprimirFolha(folha);
}
function imprimirDre() {
  const { p, atual: a, comp, rotComp } = calcularDre();
  const cm = comp ? compararDre(a, comp) : null;
  const folha = document.createElement("section"); folha.id = "gc-impressao";
  folha.innerHTML = `<h1>Gestão Crescer — ${st.dre.modo === "caixa" ? "Visão de caixa" : "DRE gerencial"} · ${fmtPeriodo(p)}</h1>
    <p class="gc-imp-sub">${MODOS_DRE[st.dre.modo]}. Emitido em ${new Date().toLocaleString("pt-BR")}. ${a.avisos.map(esc).join(" ")}</p>
    <table><thead><tr><th>Linha</th><th>${esc(fmtPeriodo(p))}</th><th>% receita</th>${comp ? `<th>${esc(rotComp)}</th><th>Diferença</th>` : ""}</tr></thead>
    <tbody>${a.linhas.map((l, i) => `<tr${l.tipo !== "conta" ? ' style="font-weight:700"' : ""}><td>${esc(l.rotulo)}</td><td class="gc-num">${fmtBRL(l.valor)}</td><td class="gc-num">${fmtPct(l.pct)}</td>${cm ? `<td class="gc-num">${fmtBRL(cm[i].b)}</td><td class="gc-num">${fmtBRL(cm[i].diferenca)}</td>` : ""}</tr>`).join("")}</tbody></table>
    <p class="gc-imp-sub">Margem bruta ${fmtPct(a.margens.bruta)} · operacional ${fmtPct(a.margens.operacional)} · gerencial ${fmtPct(a.margens.gerencial)}.</p>`;
  imprimirFolha(folha);
}
function imprimirFolha(folha) {
  document.body.appendChild(folha);
  document.body.classList.add("gc-imprimindo");
  const fim = () => { document.body.classList.remove("gc-imprimindo"); folha.remove(); window.removeEventListener("afterprint", fim); };
  window.addEventListener("afterprint", fim);
  window.print();
  setTimeout(() => { if (!window.matchMedia?.("print").matches) fim(); }, 1000);
}
async function exportarMes(botao) {
  botao.disabled = true;
  try {
    const r = await chamar(`/exportacao?mes=${encodeURIComponent(st.ym)}`);
    const bytes = Uint8Array.from(atob(r.conteudoBase64), (ch) => ch.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const a = document.createElement("a"); a.href = url; a.download = r.arquivoNome; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    avisar(`Excel de ${fmtMes(st.ym)} gerado: ${r.cobrancas} cobrança(s) e ${r.despesas} despesa(s).`);
  } catch (err) { avisar(err.message, "erro"); }
  finally { botao.disabled = false; }
}

let toastT = null;
function avisar(texto, tom = "ok") {
  const t = host?.querySelector("#gc-toast"); if (!t) return;
  t.textContent = texto; t.className = `gc-toast gc-toast--${tom} gc-toast--on`;
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("gc-toast--on"), tom === "erro" ? 7000 : 3500);
}
