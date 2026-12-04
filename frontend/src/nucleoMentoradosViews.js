// NÚCLEO MENTORADOS — construtores PUROS de HTML (sem DOM, sem rede): listagem, perfil (5 abas), slides da
// apresentação e gráficos SVG. Tudo o que é número já vem calculado pelo backend (centavos / % com 4 casas);
// aqui só se formata. Ausência de dado aparece como "não informado", nunca como 0.

import { escapeHtml as esc } from "./utils.js";
import { icon } from "./icons.js";
import { htmlHistoricoCorpo, htmlComparativoCorpo, estadoHistoricoPadrao, estadoComparativoPadrao } from "./nucleoHistoricoComparativo.js";
export { estadoHistoricoPadrao, estadoComparativoPadrao };
import { gruposDoHistorico, resolverComparativo, presetsDoComparativo } from "./nucleoHistoricoComparativo.js";
/** Grupos exibidos hoje no histórico (o controlador precisa deles para expandir/imprimir). */
export function gruposDoHistoricoDoPerfil(p, est) {
  const meses = (p.serie ?? []).filter((m) => m.valorVendas != null || m.qtdPedidos != null).map((m) => m.mes).sort();
  if (!meses.length) return { grupos: [] };
  return gruposDoHistorico(p, est, { primeiro: meses[0], ultimo: meses.at(-1) });
}
export const resolverComparativoDoPerfil = (p, est) => resolverComparativo(p, est, presetsDoComparativo(p));

// ---------------------------------------------------------------------------
// Formatação (movida para nucleoFormato.js; reexportada aqui para os chamadores existentes)
// ---------------------------------------------------------------------------
import { NA, reais, reaisSinal, reaisCompacto, pct, pctSinal, pp, num, numSinal, mesCurto, mesLongo, maiuscula, intervalo, dataBr, ou, mesesTxt, tempoMentoria, valorIndicador, diferencaIndicador } from "./nucleoFormato.js";
export { reais, reaisSinal, reaisCompacto, pct, pctSinal, pp, num, numSinal, mesCurto, mesLongo, maiuscula, intervalo, dataBr, mesesTxt, tempoMentoria, valorIndicador, diferencaIndicador };

const STATUS = { ativa: ["Ativa", "ok"], pausada: ["Pausada", "warn"], encerrada: ["Encerrada", "muted"] };
const DISPONIBILIDADE = { completa: ["Dados completos", "ok"], parcial: ["Dados parciais", "warn"], sem_dados: ["Sem dados", "muted"] };
const selo = ([rotulo, tom]) => `<span class="nm-selo nm-selo--${tom}">${esc(rotulo)}</span>`;
const leituraClasse = (l) => (l === "melhora" ? "nm-bom" : l === "piora" ? "nm-ruim" : "");

// ---------------------------------------------------------------------------
// Listagem
// ---------------------------------------------------------------------------
export const filtrosPadrao = () => ({ termo: "", mentor: "", status: "", renovacao: "", dados: "" });

const normalizar = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export const normalizarTexto = normalizar;

/** Aplica busca e filtros. `hojeIso` decide "renova em 90 dias". */
export function filtrar(itens, f, hojeIso) {
  const termo = normalizar(f.termo).trim();
  const hoje = Date.parse(hojeIso ?? new Date().toISOString().slice(0, 10));
  return itens.filter((m) => {
    if (termo && ![m.empresa, m.responsavel, m.mentor, m.cidade, m.uf].some((v) => normalizar(v).includes(termo))) return false;
    if (f.mentor && (m.mentor ?? "") !== f.mentor) return false;
    if (f.status && m.status !== f.status) return false;
    if (f.dados === "pendente" ? !m.pendencias?.length : f.dados && m.disponibilidade !== f.dados) return false;
    if (f.renovacao) {
      const dias = m.dataRenovacao ? Math.round((Date.parse(m.dataRenovacao) - hoje) / 864e5) : null;
      if (f.renovacao === "sem" && dias != null) return false;
      if (f.renovacao === "90" && !(dias != null && dias >= 0 && dias <= 90)) return false;
      if (f.renovacao === "vencida" && !(dias != null && dias < 0)) return false;
    }
    return true;
  });
}

function opcoes(lista, atual, rotuloTodos) {
  return `<option value="">${esc(rotuloTodos)}</option>` + lista.map(([v, r]) => `<option value="${esc(v)}"${v === atual ? " selected" : ""}>${esc(r)}</option>`).join("");
}

function variacaoCelula(m) {
  const v = m.variacaoVendas;
  if (!v) return `<span class="nm-na">sem ciclo</span>`;
  if (!v.comparavel) return `<span class="nm-na" title="${esc(v.motivo ?? "")}">não comparável</span>`;
  const cls = v.percentual > 0 ? "nm-bom" : v.percentual < 0 ? "nm-ruim" : "";
  const emCurso = m.cicloEmCurso ? `<span class="nm-sub">${esc(m.cicloEmCurso.rotulo.replace(" de mentoria", ""))} em curso (${mesesTxt(m.cicloEmCurso.meses)}): ${m.cicloEmCurso.comparavel ? pctSinal(m.cicloEmCurso.percentual) : "não comparável"}</span>` : "";
  return `<strong class="nm-num ${cls}">${pctSinal(v.percentual)}</strong>${m.cicloAtual?.parcial ? `<span class="nm-sub">parcial · ${mesesTxt(m.cicloAtual.meses)}</span>` : `<span class="nm-sub">${esc(m.cicloAtual?.rotulo ?? "")}</span>`}${emCurso}`;
}

export function htmlLista(d, f = filtrosPadrao()) {
  const todos = d?.mentorados ?? [];
  const mentores = [...new Set(todos.map((m) => m.mentor).filter(Boolean))].sort().map((x) => [x, x]);
  const lista = filtrar(todos, f, d?.hojeIso);
  const renovar90 = filtrar(todos, { ...filtrosPadrao(), renovacao: "90" }, d?.hojeIso).length;
  const resumo = `
    <div class="nm-resumo" role="list">
      <div role="listitem"><span class="nm-resumo__n">${todos.length}</span><span>empresas na mentoria</span></div>
      <div role="listitem"><span class="nm-resumo__n">${todos.filter((m) => m.status === "ativa").length}</span><span>ativas</span></div>
      <div role="listitem"><span class="nm-resumo__n">${renovar90}</span><span>renovam em até 90 dias</span></div>
      <div role="listitem"><span class="nm-resumo__n">${todos.filter((m) => m.pendencias?.length).length}</span><span>com cadastro pendente</span></div>
    </div>`;
  const linhas = lista.map((m) => {
    const alertas = (m.alertas ?? []).filter((a) => a.nivel === "atencao");
    return `<tr>
      <th scope="row"><button type="button" class="nm-link" data-nm-abrir="${esc(m.organizacaoId)}">${esc(m.empresa)}</button>
        <span class="nm-sub">${esc([m.responsavel, [m.cidade, m.uf].filter(Boolean).join("/")].filter(Boolean).join(" · ") || "—")}</span>
        <span class="nm-empresa-status">${selo(STATUS[m.status] ?? [m.status, "muted"])}</span></th>
      <td data-rotulo="Mentor">${ou(m.mentor)}</td>
      <td class="nm-contrato" data-rotulo="Contrato">${m.dataEntrada ? `<span class="nm-num">desde ${dataBr(m.dataEntrada)}</span><span class="nm-sub">${tempoMentoria(m.mesesDeMentoria)} · ${m.dataRenovacao ? `renova ${dataBr(m.dataRenovacao)}` : "renovação não informada"}</span>` : selo(["Entrada pendente", "warn"])}${m.pendencias?.length ? `<span class="nm-sub nm-alerta">pendente: ${esc(m.pendencias.join(", "))}</span>` : ""}</td>
      <td class="nm-num" data-rotulo="Vendas">${variacaoCelula(m)}</td>
      <td class="nm-num" data-rotulo="Custos iFood">${m.custosIfood?.comparavel ? `<span class="${m.custosIfood.pontosPercentuais < 0 ? "nm-bom" : m.custosIfood.pontosPercentuais > 0 ? "nm-ruim" : ""}">${pp(m.custosIfood.pontosPercentuais)}</span>` : `<span class="nm-na">—</span>`}</td>
      <td data-rotulo="Dados">${selo(DISPONIBILIDADE[m.disponibilidade] ?? ["—", "muted"])}${m.divergenciasPendentes ? `<span class="nm-sub nm-alerta">${icon("alert-triangle", { size: 12 })} ${m.divergenciasPendentes} mês(es) com divergência a analisar</span>` : ""}${alertas.length && !m.divergenciasPendentes ? `<span class="nm-sub nm-alerta">${icon("alert-triangle", { size: 12 })} ${esc(alertas[0].texto)}</span>` : ""}</td>
      <td class="nm-acoes"><button type="button" class="nm-btn" data-nm-apresentar="${esc(m.organizacaoId)}" aria-label="Apresentar resultados de ${esc(m.empresa)}">${icon("play", { size: 14 })}Apresentar</button></td>
    </tr>`;
  }).join("");
  return `
  <section class="nm" aria-labelledby="nm-titulo">
    <header class="nm-cab">
      <div><p class="nm-sobre">Painel Administrativo</p><h1 id="nm-titulo" class="nm-h1">Núcleo Mentorados</h1>
        <p class="nm-lead">Evolução de cada empresa antes e durante a mentoria, com fontes auditáveis.</p></div>
      <button type="button" class="nm-btn nm-btn--primario" data-nm-vincular>${icon("plus", { size: 16 })}Vincular empresas</button>
    </header>
    ${resumo}
    <div class="nm-filtros" role="search">
      <label class="nm-campo nm-campo--busca"><span class="nm-rotulo">Buscar</span>
        <input id="nm-busca" type="search" autocomplete="off" placeholder="Empresa, responsável, cidade…" value="${esc(f.termo)}" /></label>
      <label class="nm-campo"><span class="nm-rotulo">Mentor</span><select data-nm-filtro="mentor">${opcoes(mentores, f.mentor, "Todos")}</select></label>
      <label class="nm-campo"><span class="nm-rotulo">Status</span><select data-nm-filtro="status">${opcoes([["ativa", "Ativa"], ["pausada", "Pausada"], ["encerrada", "Encerrada"]], f.status, "Todos")}</select></label>
      <label class="nm-campo"><span class="nm-rotulo">Renovação</span><select data-nm-filtro="renovacao">${opcoes([["90", "Em até 90 dias"], ["vencida", "Vencida"], ["sem", "Sem data"]], f.renovacao, "Todas")}</select></label>
      <label class="nm-campo"><span class="nm-rotulo">Dados</span><select data-nm-filtro="dados">${opcoes([["completa", "Completos"], ["parcial", "Parciais"], ["sem_dados", "Sem dados"], ["pendente", "Cadastro pendente"]], f.dados, "Todos")}</select></label>
    </div>
    ${!todos.length ? vazio("Nenhuma empresa cadastrada na mentoria", "O Núcleo só mostra empresas vinculadas explicitamente — nenhuma empresa da plataforma entra automaticamente. Vincule as empresas que participam da mentoria.", `<button type="button" class="nm-btn nm-btn--primario" data-nm-vincular>Vincular empresas</button>`)
      : !lista.length ? vazio("Nenhuma empresa com esses filtros", "Ajuste a busca ou limpe os filtros.", `<button type="button" class="nm-btn" data-nm-limpar>Limpar filtros</button>`)
      : `<div class="nm-tabela-wrap"><table class="nm-tabela nm-tabela--lista">
        <caption class="nm-sr">Empresas participantes da mentoria (${lista.length})</caption>
        <thead><tr><th scope="col">Empresa</th><th scope="col">Mentor</th><th scope="col">Contrato</th>
          <th scope="col" class="nm-num" title="Vendas no iFood do ciclo em destaque × período equivalente anterior">Vendas</th><th scope="col" class="nm-num" title="Taxas, comissões, serviços e promoções sobre vendas, em pontos percentuais">Custos iFood</th><th scope="col">Dados</th><th scope="col"><span class="nm-sr">Ações</span></th></tr></thead>
        <tbody>${linhas}</tbody></table></div>`}
    <p class="nm-rodape">Vendas = valor das vendas no extrato do iFood (não é o faturamento total da empresa). Comparativos usam períodos de mesmo tamanho; meses sem dado ficam fora do cálculo.</p>
  </section>`;
}

export function vazio(titulo, texto, acao = "") {
  return `<div class="nm-vazio" role="status"><h2>${esc(titulo)}</h2><p>${esc(texto)}</p>${acao}</div>`;
}
export const carregandoNucleo = (texto = "Carregando…") => `<div class="nm nm-carregando" role="status" aria-live="polite"><div class="nm-esqueleto"></div><div class="nm-esqueleto nm-esqueleto--2"></div><p class="nm-sr">${esc(texto)}</p></div>`;
export function erroNucleo(e) {
  const instalado = e?.status !== 503;
  return `<div class="nm nm-erro" role="alert"><h2>${instalado ? "Não foi possível carregar o Núcleo Mentorados" : "Núcleo Mentorados ainda não instalado"}</h2>
    <p>${esc(instalado ? e?.message ?? "Erro desconhecido." : "A migration 162 ainda não foi aplicada neste ambiente. Nenhum dado foi alterado.")}</p>
    <p class="nm-cab__acoes" style="justify-content:center">${instalado ? `<button type="button" class="nm-btn" data-nm-recarregar>Tentar novamente</button>` : ""}<button type="button" class="nm-btn nm-btn--quieto" data-nm-voltar>Voltar à lista</button></p></div>`;
}

// ---------------------------------------------------------------------------
// Gráficos SVG (sem dependência; imprimem nítidos no PDF)
// ---------------------------------------------------------------------------
/** Rótulo do eixo X: a cada 3 meses em séries longas, sempre o último, nunca colado nele. */
export function mostraRotulo(i, n) {
  if (i === n - 1) return true;
  const passo = n > 18 ? 3 : n > 9 ? 2 : 1;
  return i % passo === 0 && n - 1 - i >= passo;
}

/** Linha vertical tracejada no início do mês do marco (ex.: mudança para Full Service), com rótulo curto. */
function svgMarcos(marcos, pontos, xInicio, topo, base) {
  return (marcos ?? []).map((m) => {
    const i = pontos.findIndex((p) => p.mes === m.mes);
    if (i < 0) return "";
    const x = xInicio(i);
    const aDireita = x > 960 * 0.7; // perto da borda direita o rótulo vai para a esquerda da linha
    return `<g class="nm-g-marco"><line x1="${x}" x2="${x}" y1="${topo}" y2="${base}"/><text x="${aDireita ? x - 6 : x + 6}" y="${topo + 12}" text-anchor="${aDireita ? "end" : "start"}">${esc(m.curto ?? m.rotulo)}</text></g>`;
  }).join("");
}
/** Marcos a partir das mudanças operacionais da análise. */
export const marcosDe = (mudancas = []) => mudancas.map((m) => ({ mes: m.mes, rotulo: m.texto, curto: `${ROTULO_MODELO_CURTO[m.para] ?? m.para} desde ${mesCurto(m.mes)}` }));
const ROTULO_MODELO_CURTO = { marketplace: "Marketplace", full_service: "Full Service", misto: "Misto", outro: "Outro modelo" };

function escalaNice(max) {
  if (!(max > 0)) return { max: 1, passo: 1 };
  const bruto = max / 4, mag = 10 ** Math.floor(Math.log10(bruto));
  const passo = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((p) => p >= bruto);
  return { max: Math.ceil(max / passo) * passo, passo };
}

/**
 * Barras mensais (uma série, cor pelo período: "antes" / "mentoria"). Mês sem dado = marcação tracejada, nunca barra zero.
 * @param {{pontos: Array<{mes: string, valor: number|null, grupo: 'antes'|'mentoria'|'fora'}>, rotuloEixo?: (v:number)=>string, titulo: string}} p
 */
export function graficoBarras({ pontos, titulo, rotuloEixo = (v) => reaisCompacto(v), marcos = [] }) {
  const W = 960, H = 340, ml = 64, mr = 12, mt = 16, mb = 40;
  const max = Math.max(0, ...pontos.map((p) => p.valor ?? 0));
  const { max: topo, passo } = escalaNice(max);
  const larg = (W - ml - mr) / Math.max(1, pontos.length);
  const barra = Math.max(4, Math.min(28, larg - 4));
  const y = (v) => mt + (H - mt - mb) * (1 - v / topo);
  const grade = [];
  for (let v = 0; v <= topo + 1e-9; v += passo) grade.push(`<line x1="${ml}" x2="${W - mr}" y1="${y(v)}" y2="${y(v)}" class="nm-g-grade"/><text x="${ml - 8}" y="${y(v) + 4}" text-anchor="end" class="nm-g-eixo">${esc(rotuloEixo(v))}</text>`);
  const marcas = pontos.map((p, i) => {
    const cx = ml + larg * i + larg / 2;
    const rot = mostraRotulo(i, pontos.length) ? `<text x="${cx}" y="${H - mb + 18}" text-anchor="middle" class="nm-g-eixo">${mesCurto(p.mes)}</text>` : "";
    const rotulo = `${mesLongo(p.mes)}: ${p.valor == null ? "não informado" : reais(p.valor)}${p.grupo === "antes" ? " (antes da mentoria)" : p.grupo === "mentoria" ? " (mentoria)" : ""}`;
    if (p.valor == null) return `<g class="nm-g-ponto" tabindex="0" role="img" aria-label="${esc(rotulo)}" data-nm-dica="${esc(rotulo)}"><rect x="${cx - barra / 2}" y="${y(0) - 18}" width="${barra}" height="18" class="nm-g-vazio"/>${rot}</g>`;
    const h = Math.max(1, y(0) - y(p.valor));
    // Barra com topo arredondado (4px) ancorada na linha de base.
    const x = cx - barra / 2, top = y(p.valor), r = Math.min(4, barra / 2, h);
    const d = `M${x},${y(0)} V${top + r} Q${x},${top} ${x + r},${top} H${x + barra - r} Q${x + barra},${top} ${x + barra},${top + r} V${y(0)} Z`;
    return `<g class="nm-g-ponto" tabindex="0" role="img" aria-label="${esc(rotulo)}" data-nm-dica="${esc(rotulo)}"><rect x="${cx - larg / 2}" y="${mt}" width="${larg}" height="${H - mt - mb}" class="nm-g-alvo"/><path d="${d}" class="nm-g-barra nm-g-${p.grupo}"/>${rot}</g>`;
  }).join("");
  const marcosSvg = svgMarcos(marcos, pontos, (i) => ml + larg * i, mt, H - mb);
  return `<figure class="nm-grafico"><svg viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(titulo)}${marcos.length ? `. ${esc(marcos.map((m) => m.rotulo).join("; "))}` : ""}" preserveAspectRatio="xMidYMid meet">${grade.join("")}<line x1="${ml}" x2="${W - mr}" y1="${y(0)}" y2="${y(0)}" class="nm-g-base"/>${marcas}${marcosSvg}</svg></figure>`;
}

/** Linha de % mensal com faixa de meta (máximo). Mês sem dado interrompe a linha (sem interpolar). */
export function graficoLinhaPct({ pontos, meta = null, titulo, marcos = [] }) {
  const W = 960, H = 300, ml = 52, mr = 16, mt = 16, mb = 40;
  const vals = pontos.map((p) => p.valor).filter((v) => v != null);
  const { max: topo, passo } = escalaNice(Math.max(meta ?? 0, ...vals, 1));
  const passoX = (W - ml - mr) / Math.max(1, pontos.length - 1);
  const x = (i) => ml + passoX * i, y = (v) => mt + (H - mt - mb) * (1 - v / topo);
  const grade = [];
  for (let v = 0; v <= topo + 1e-9; v += passo) grade.push(`<line x1="${ml}" x2="${W - mr}" y1="${y(v)}" y2="${y(v)}" class="nm-g-grade"/><text x="${ml - 8}" y="${y(v) + 4}" text-anchor="end" class="nm-g-eixo">${v.toLocaleString("pt-BR")}%</text>`);
  let caminho = "", aberto = false;
  pontos.forEach((p, i) => { if (p.valor == null) { aberto = false; return; } caminho += `${aberto ? "L" : "M"}${x(i)},${y(p.valor)} `; aberto = true; });
  const pts = pontos.map((p, i) => {
    const rot = `${mesLongo(p.mes)}: ${p.valor == null ? "não informado" : pct(p.valor)}`;
    const label = mostraRotulo(i, pontos.length) ? `<text x="${x(i)}" y="${H - mb + 18}" text-anchor="middle" class="nm-g-eixo">${mesCurto(p.mes)}</text>` : "";
    return `<g class="nm-g-ponto" tabindex="0" role="img" aria-label="${esc(rot)}" data-nm-dica="${esc(rot)}"><rect x="${x(i) - passoX / 2}" y="${mt}" width="${passoX}" height="${H - mt - mb}" class="nm-g-alvo"/>${p.valor == null ? "" : `<circle cx="${x(i)}" cy="${y(p.valor)}" r="4.5" class="nm-g-marcador nm-g-${p.grupo}"/>`}${label}</g>`;
  }).join("");
  const linhaMeta = meta != null ? `<line x1="${ml}" x2="${W - mr}" y1="${y(meta)}" y2="${y(meta)}" class="nm-g-meta"/><text x="${ml + 6}" y="${y(meta) - 6}" text-anchor="start" class="nm-g-meta-rot">meta: até ${pct(meta, 0)}</text>` : "";
  const marcosSvg = svgMarcos(marcos, pontos, (i) => x(i) - passoX / 2, mt, H - mb);
  return `<figure class="nm-grafico"><svg viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(titulo)}${marcos.length ? `. ${esc(marcos.map((m) => m.rotulo).join("; "))}` : ""}" preserveAspectRatio="xMidYMid meet">${grade.join("")}${linhaMeta}${marcosSvg}<path d="${caminho}" class="nm-g-linha"/>${pts}</svg></figure>`;
}

const legendaPeriodos = () => `<ul class="nm-legenda"><li><span class="nm-chave nm-g-antes"></span>Antes da mentoria</li><li><span class="nm-chave nm-g-mentoria"></span>Durante a mentoria</li><li><span class="nm-chave nm-chave--vazio"></span>Não informado</li></ul>`;

/** Grupo de cada mês em relação à entrada. */
export function grupoDoMes(ym, entrada) {
  const e = entrada.slice(0, 7);
  const antesInicio = `${Number(e.slice(0, 4)) - 1}${e.slice(4)}`;
  if (ym >= e) return "mentoria";
  if (ym >= antesInicio) return "antes";
  return "fora";
}

// ---------------------------------------------------------------------------
// Perfil — 5 abas
// ---------------------------------------------------------------------------
export const ABAS = [
  ["visao", "Visão geral"], ["historico", "Histórico financeiro"], ["comparativo", "Comparativo"],
  ["evolucao", "Evolução da mentoria"], ["apresentacoes", "Apresentações"],
];

const indicador = (comp, chave) => comp?.indicadores.find((i) => i.chave === chave) ?? null;

function kpi({ rotulo, valor, detalhe = "", tom = "", grande = false }) {
  return `<div class="nm-kpi${grande ? " nm-kpi--grande" : ""}"><span class="nm-kpi__rotulo">${esc(rotulo)}</span><span class="nm-kpi__valor nm-num ${tom}">${valor ?? NA}</span>${detalhe ? `<span class="nm-kpi__detalhe">${detalhe}</span>` : ""}</div>`;
}

function alertasHtml(alertas = []) {
  if (!alertas.length) return "";
  return `<ul class="nm-alertas">${alertas.map((a) => `<li class="nm-alertas__${a.nivel}">${icon(a.nivel === "atencao" ? "alert-triangle" : "info", { size: 14 })}<span>${esc(a.texto)}</span></li>`).join("")}</ul>`;
}

export function htmlPerfil(p, aba = "visao", est = {}) {
  const e = p.empresa ?? {}, part = p.participante ?? {};
  const comp = p.analise?.comparativos?.[p.analise?.comparativoPrincipal] ?? null;
  const cab = `
  <header class="nm-cab nm-cab--perfil">
    <div>
      <button type="button" class="nm-voltar" data-nm-voltar>${icon("arrow-left", { size: 14 })}Núcleo Mentorados</button>
      <h1 class="nm-h1">${esc(e.nome ?? "Empresa")}</h1>
      <p class="nm-lead">${[part.cidade && `${esc(part.cidade)}${part.uf ? `/${esc(part.uf)}` : ""}`, part.mentor_nome && `Mentor: ${esc(part.mentor_nome)}`, `Na mentoria desde ${mesLongo(part.data_entrada)} · ${tempoMentoria(p.analise?.periodos?.mesesDeMentoria)}`, part.data_renovacao ? `Renovação em ${dataBr(part.data_renovacao)}` : "Renovação não cadastrada"].filter(Boolean).join(" · ")}</p>
    </div>
    <div class="nm-cab__acoes">
      <button type="button" class="nm-btn" data-nm-editar>Editar cadastro</button>
      <button type="button" class="nm-btn nm-btn--primario" data-nm-apresentar="${esc(e.id)}">${icon("play", { size: 14 })}Modo apresentação</button>
    </div>
  </header>
  <nav class="nm-abas" role="tablist" aria-label="Seções do perfil">${ABAS.map(([id, r]) => `<button type="button" role="tab" id="nm-aba-${id}" aria-controls="nm-painel" aria-selected="${id === aba}" tabindex="${id === aba ? 0 : -1}" data-nm-aba="${id}">${esc(r)}</button>`).join("")}</nav>`;
  const corpo = { visao: abaVisao, historico: abaHistorico, comparativo: abaComparativo, evolucao: abaEvolucao, apresentacoes: abaApresentacoes }[aba] ?? abaVisao;
  return `<section class="nm nm-perfil">${cab}<div id="nm-painel" role="tabpanel" aria-labelledby="nm-aba-${aba}" class="nm-painel">${corpo(p, comp, est)}</div></section>`;
}

function abaVisao(p, comp) {
  const v = indicador(comp, "valorVendas"), c = indicador(comp, "pctTaxasMaisServicos"), mm = indicador(comp, "mediaMensalVendas");
  const fechado = (m) => !p.analise?.mesCorrente || m.mes < p.analise.mesCorrente;
  const ultimo = p.analise?.evolucao?.filter((x) => x.valorVendas != null && fechado(x)).at(-1);
  const sem = !p.serie?.some((m) => m.valorVendas != null);
  const mud = p.analise?.mudancas ?? [];
  if (sem) return vazio("Ainda não há dados de vendas", "Importe a planilha de histórico na aba Histórico financeiro ou aguarde os lançamentos do Dashboard iFood.") + alertasHtml(p.analise?.alertas);
  const pontos = (p.serie ?? []).filter(fechado).map((m) => ({ mes: m.mes, valor: m.valorVendas, grupo: grupoDoMes(m.mes, p.participante.data_entrada) })).filter((x) => x.grupo !== "fora");
  return `
  ${comp ? `<p class="nm-contexto">${esc(comp.ciclo.rotulo)} (${intervalo(comp.ciclo.inicio, comp.ciclo.fim)}${comp.ciclo.parcial ? `, parcial: ${comp.ciclo.meses} de 12 meses` : ""}) comparado a ${intervalo(comp.ciclo.referencia.inicio, comp.ciclo.referencia.fim)}.${emCursoTxt(p, comp)}</p>` : `<p class="nm-contexto">${p.participante?.data_entrada ? "Ainda não há mês de mentoria encerrado." : "Data de entrada na mentoria pendente: confirme-a em “Editar cadastro” para liberar os comparativos."}</p>`}
  ${mud.length ? `<p class="nm-contexto nm-contexto--mudanca">${icon("alert-triangle", { size: 14 })} ${esc(mud.map((m) => m.texto).join("; "))}. Custos de entregadores antes e depois não são comparáveis; a ausência dessa taxa não é economia.</p>` : ""}
  <div class="nm-kpis">
    ${kpi({ rotulo: "Crescimento das vendas no iFood", grande: true, valor: v?.comparavel ? pctSinal(v.variacaoPercentual) : null, tom: leituraClasse(v?.leitura), detalhe: v?.comparavel ? `${reais(v.referencia)} → ${reais(v.atual)}` : esc(v?.motivo ?? "Sem ciclo de mentoria encerrado.") })}
    ${kpi({ rotulo: "Custos iFood sobre vendas", valor: c?.comparavel ? `${pct(c.referencia)} → ${pct(c.atual)}` : null, tom: leituraClasse(c?.leitura), detalhe: c?.comparavel ? `${pp(c.pontosPercentuais)} · taxas, comissões, serviços e promoções` : esc(c?.motivo ?? "") })}
    ${kpi({ rotulo: "Média mensal de vendas", valor: mm?.atual != null ? reais(mm.atual) : null, detalhe: mm?.comparavel ? `antes: ${reais(mm.referencia)}` : "" })}
    ${kpi({ rotulo: `Último mês fechado (${mesCurto(ultimo?.mes)})`, valor: ultimo ? reais(ultimo.valorVendas) : null, detalhe: ultimo?.yoy?.percentual != null ? `${pctSinal(ultimo.yoy.percentual)} vs ${mesCurto(`${Number(ultimo.mes.slice(0, 4)) - 1}${ultimo.mes.slice(4)}`)}` : "sem mesmo mês do ano anterior" })}
  </div>
  <div class="nm-bloco"><div class="nm-bloco__cab"><h2>Evolução das vendas no iFood</h2>${legendaPeriodos()}</div>
    ${graficoBarras({ pontos, titulo: "Vendas mensais no iFood, antes e durante a mentoria", marcos: marcosDe(p.analise?.mudancas) })}<div class="nm-dica" role="status" aria-live="polite" hidden></div>
    ${p.analise?.mesCorrente ? `<p class="nm-sub">Meses fechados até ${mesCurto(pontos.at(-1)?.mes)}. O mês de ${mesLongo(p.analise.mesCorrente)} ainda está em andamento e aparece só no histórico.</p>` : ""}</div>
  ${metasHtml(p.analise?.metas)}
  <div class="nm-bloco"><h2>Alertas</h2>${alertasHtml(p.analise?.alertas) || "<p class=\"nm-muted\">Nenhum alerta.</p>"}</div>`;
}

function emCursoTxt(p, comp) {
  const c = p.analise?.comparativos?.at(-1);
  if (!c || c === comp) return "";
  const v = indicador(c, "valorVendas");
  return ` ${esc(c.ciclo.rotulo)} em curso: ${mesesTxt(c.ciclo.meses)}${v?.comparavel ? `, vendas ${pctSinal(v.variacaoPercentual)} vs os mesmos meses do ano anterior` : ""} (detalhes na aba Comparativo).`;
}

function metasHtml(metas = []) {
  if (!metas.length) return "";
  return `<div class="nm-bloco"><h2>Metas × realizado no ciclo em destaque</h2><table class="nm-tabela nm-tabela--compacta"><thead><tr><th scope="col">Indicador</th><th scope="col" class="nm-num">Meta (máximo)</th><th scope="col" class="nm-num">Realizado</th><th scope="col" class="nm-num">Diferença</th><th scope="col">Situação</th></tr></thead><tbody>
    ${metas.map((m) => `<tr><th scope="row">${esc(m.rotulo)}</th><td class="nm-num">${pct(m.meta, 0)}</td><td class="nm-num">${m.realizado == null ? NA : pct(m.realizado)}</td><td class="nm-num">${m.diferencaPp == null ? "—" : pp(m.diferencaPp)}</td><td>${m.contexto ? `${selo(["Não avaliável", "muted"])}<span class="nm-sub">${esc(m.contexto)}</span>` : m.dentro == null ? `<span class="nm-na">sem dado</span>` : m.dentro ? selo(["Dentro da meta", "ok"]) : selo(["Acima da meta", "bad"])}${m.realizado != null && !m.contexto ? `<span class="nm-sub">${m.meses} meses com dado</span>` : ""}</td></tr>`).join("")}
  </tbody></table></div>`;
}

const ROTULO_FONTE = { importacao: "Planilha", dashboard_ifood: "Dashboard iFood" };

function abaHistorico(p, _comp, est = {}) {
  const imps = (p.importacoes ?? []).slice().reverse();
  return `
  <div class="nm-bloco nm-bloco--linha"><div><h2>Histórico financeiro</h2>
    <p class="nm-muted">Fonte padrão: <strong>${esc(ROTULO_FONTE[p.fontes?.preferencial] ?? "—")}</strong>. A planilha complementa o histórico; quando um mês existe nas duas fontes, a outra aparece como divergência — nunca é somada — e um administrador pode escolher, com justificativa, qual vale por período e grupo. Os registros oficiais do Dashboard iFood nunca são alterados.</p></div>
    <span class="nm-cab__acoes"><button type="button" class="nm-btn" data-nm-escolher-fonte>Escolher fonte</button><button type="button" class="nm-btn nm-btn--primario" data-nm-importar>${icon("upload", { size: 14 })}Importar planilha</button></span></div>
  ${htmlHistoricoCorpo(p, est.hist ?? estadoHistoricoPadrao())}
  ${divergenciasPorMes(p)}
  ${htmlEscolhas(p.escolhasFonte)}
  <div class="nm-bloco"><h2>Importações</h2>${!imps.length ? '<p class="nm-muted">Nenhuma planilha importada.</p>' : `<ul class="nm-lista-fontes">${imps.map((i) => `<li><strong>${esc(i.arquivo_nome)}</strong><span>${intervalo(i.mes_inicio, i.mes_fim)} · ${i.meses} meses · leitor ${esc(i.leitor_versao)}</span><span class="nm-sub">importada em ${dataBr(i.created_at)}${i.importado_por_email ? ` por ${esc(i.importado_por_email)}` : ""} · SHA-256 ${esc(i.arquivo_sha256.slice(0, 12))}…</span></li>`).join("")}</ul>`}</div>`;
}

/** Meses com divergência entre planilha e Dashboard: botão que abre o detalhe (aberto ou resolvido). */
function divergenciasPorMes(p) {
  const por = new Map(); for (const d of p.divergencias ?? []) (por.get(d.mes) ?? por.set(d.mes, []).get(d.mes)).push(d);
  if (!por.size) return "";
  return `<div class="nm-bloco"><h2>Divergências entre fontes</h2><ul class="nm-lista-fontes nm-lista-fontes--div">${[...por].sort(([x], [y]) => x.localeCompare(y)).map(([mes, ds]) => {
    const abertas = ds.filter((d) => !d.resolvidaPor).length;
    return `<li><strong>${mesCurto(mes)}</strong><span class="nm-sub">${ds.length} campo(s) divergente(s)</span>${abertas ? `<button type="button" class="nm-sub nm-alerta nm-link" data-nm-divergencia="${esc(mes)}">${icon("alert-triangle", { size: 12 })} ${abertas} divergência(s) sem escolha</button>` : `<button type="button" class="nm-sub nm-link" data-nm-divergencia="${esc(mes)}">${icon("check-circle", { size: 12 })} divergência resolvida</button>`}</li>`; }).join("")}</ul></div>`;
}

const ROTULO_GRUPO = { financeiro: "Financeiro (vendas, taxas, serviços, entregadores)", desempenho: "Desempenho (pedidos, ticket, novos clientes)" };
export function htmlEscolhas(lista = []) {
  if (!lista?.length) return "";
  return `<div class="nm-bloco"><h2>Escolhas de fonte</h2><ul class="nm-lista-fontes">${lista.slice().reverse().map((e) => `<li${e.revogada_em ? ' class="nm-revogada"' : ""}>
    <strong>${intervalo(e.mes_inicio, e.mes_fim)} · ${esc(ROTULO_GRUPO[e.grupo] ?? e.grupo)} → ${esc(ROTULO_FONTE[e.fonte])}</strong>
    <span>“${esc(e.justificativa)}”</span>
    <span class="nm-sub">${e.criado_por_nome ? `${esc(e.criado_por_nome)} · ` : ""}${dataBr(e.created_at)}${e.revogada_em ? ` · revogada em ${dataBr(e.revogada_em)}: “${esc(e.motivo_revogacao)}”` : ""}</span>
    ${e.revogada_em ? "" : `<span class="nm-lista-fontes__acoes"><button type="button" class="nm-btn nm-btn--quieto" data-nm-revogar-fonte="${esc(e.id)}">Revogar</button></span>`}</li>`).join("")}</ul></div>`;
}

export function htmlDivergencias(lista = []) {
  return `<table class="nm-tabela nm-tabela--compacta"><thead><tr><th scope="col">Campo</th><th scope="col" class="nm-num">Usado</th><th scope="col" class="nm-num">Descartado</th><th scope="col" class="nm-num">Diferença</th></tr></thead><tbody>
  ${lista.map((d) => { const f = (v) => (v == null ? NA : d.tipo === "reais" ? reais(v) : num(v)); return `<tr><th scope="row">${esc(d.rotulo)}${d.resolvidaPor ? '<span class="nm-sub">resolvida por escolha registrada</span>' : ""}</th><td class="nm-num">${f(d.usado.valor)}<span class="nm-sub">${esc(ROTULO_FONTE[d.usado.fonte])}</span></td><td class="nm-num">${f(d.descartado.valor)}<span class="nm-sub">${esc(ROTULO_FONTE[d.descartado.fonte])}</span></td><td class="nm-num">${d.diferenca == null ? "—" : f(d.diferenca)}</td></tr>`; }).join("")}
  </tbody></table>`;
}

function abaComparativo(p, _comp, est = {}) {
  return `<p class="nm-contexto">Compare qualquer período com o equivalente anterior (mesmo número de meses). Percentuais agregados são ponderados pelos totais (Σ custos ÷ Σ vendas); indicadores percentuais variam em pontos percentuais (p.p.).</p>${htmlComparativoCorpo(p, est.comp ?? estadoComparativoPadrao())}`;
}

const ROTULO_INDICADOR = { taxasComissoes: "taxas e comissões", servicosPromocoes: "serviços e promoções", taxasMaisServicos: "taxas + serviços e promoções", taxasEntregadores: "entregadores", custosIfoodTotal: "total com entregadores", valorVendas: "vendas", ticketMedio: "ticket médio", qtdPedidos: "pedidos", novosClientes: "novos clientes" };
const TIPOS = { diagnostico: "Diagnóstico", estrategia: "Estratégia", meta: "Meta", evidencia: "Evidência", observacao: "Observação", mudanca_operacional: "Mudança operacional" };
function abaEvolucao(p) {
  const regs = p.registros ?? [];
  const grupo = (t) => regs.filter((r) => r.tipo === t);
  return `
  <div class="nm-bloco nm-bloco--linha"><div><h2>Linha do tempo da mentoria</h2><p class="nm-muted">Diagnóstico, estratégias, metas, evidências, mudanças operacionais e observações. Itens privados não aparecem nos slides (só nas notas do mentor).</p></div>
    <button type="button" class="nm-btn nm-btn--primario" data-nm-novo-registro>${icon("plus", { size: 14 })}Novo registro</button></div>
  ${!regs.length ? vazio("Nada registrado ainda", "Comece pelo diagnóstico inicial: o que foi encontrado antes da mentoria.") : `<ol class="nm-linha-tempo">${regs.map((r) => `<li class="nm-lt nm-lt--${esc(r.tipo)}">
    <div class="nm-lt__data nm-num">${dataBr(r.data_registro)}</div>
    <div class="nm-lt__corpo"><p class="nm-lt__tipo">${esc(TIPOS[r.tipo] ?? r.tipo)}${r.privado ? ' · <span class="nm-privado">privado</span>' : ""}</p>
      <h3>${esc(r.titulo)}</h3>${r.descricao ? `<p>${esc(r.descricao)}</p>` : ""}
      ${r.tipo === "meta" && r.meta_valor != null ? `<p class="nm-sub">Meta: ${esc(ROTULO_INDICADOR[r.meta_indicador] ?? r.meta_indicador ?? "")} ${r.meta_unidade === "percentual" ? pct(Number(r.meta_valor)) : r.meta_unidade === "reais" ? reais(Math.round(Number(r.meta_valor) * 100)) : num(Number(r.meta_valor))}</p>` : ""}
      ${r.indicadores?.length ? `<p class="nm-sub">Indicadores: ${r.indicadores.map(esc).join(", ")}</p>` : ""}
      ${r.tipo === "mudanca_operacional" ? `<p class="nm-sub">${esc(ROTULO_MODELO_CURTO[r.modelo_anterior] ?? "Modelo anterior não informado")} → ${esc(ROTULO_MODELO_CURTO[r.modelo_novo] ?? r.modelo_novo)} · a partir deste mês, custos de entregadores não são comparáveis com o período anterior.</p>` : ""}
      <p class="nm-lt__acoes"><button type="button" class="nm-link" data-nm-editar-registro="${esc(r.id)}">Editar</button><button type="button" class="nm-link nm-link--perigo" data-nm-remover-registro="${esc(r.id)}">Remover</button></p></div></li>`).join("")}</ol>`}
  <p class="nm-rodape">${grupo("estrategia").length} estratégia(s) · ${grupo("meta").length} meta(s) · ${grupo("evidencia").length} evidência(s). Registre evidências para sustentar qualquer relação entre ação e resultado.</p>`;
}

function abaApresentacoes(p) {
  const aps = p.apresentacoes ?? [];
  return `
  <div class="nm-bloco nm-bloco--linha"><div><h2>Apresentações</h2><p class="nm-muted">Cada versão guarda um retrato exato dos números usados (com hash). Reabrir uma versão antiga mostra os mesmos números de quando foi gerada.</p></div>
    <button type="button" class="nm-btn nm-btn--primario" data-nm-nova-apresentacao>${icon("plus", { size: 14 })}Gerar nova versão</button></div>
  ${!aps.length ? vazio("Nenhuma apresentação gerada", "Gere a primeira versão para abrir o modo apresentação e exportar em PDF.") : `<ul class="nm-lista-fontes">${aps.map((a) => `<li><strong>v${a.versao} · ${esc(a.titulo)}</strong><span>gerada em ${dataBr(a.created_at)}${a.criado_por_nome ? ` por ${esc(a.criado_por_nome)}` : ""} · SHA-256 ${esc(a.snapshot_sha256.slice(0, 12))}…</span>
    <span class="nm-lista-fontes__acoes"><button type="button" class="nm-btn" data-nm-abrir-apresentacao="${esc(a.id)}">${icon("play", { size: 14 })}Abrir</button><button type="button" class="nm-btn nm-btn--quieto" data-nm-pdf="${esc(a.id)}">Exportar PDF</button></span></li>`).join("")}</ul>`}
  <div class="nm-bloco nm-bloco--nota"><h2>Compartilhamento</h2><p class="nm-muted">Desativado. Um link externo exige uma política de autorização (quem pode ver, por quanto tempo, revogação) que ainda não foi definida. Por ora, exporte o PDF e envie por um canal seu.</p></div>`;
}

// ---------------------------------------------------------------------------
// Slides da apresentação: movidos para nucleoSlides.js (composições individuais por slide). Reexportados aqui.
// ---------------------------------------------------------------------------
export { SLIDES, IDS_SLIDES, INDICADORES_RESUMO, slides, catalogoDisponivel, contextoDosSlides } from "./nucleoSlides.js";
