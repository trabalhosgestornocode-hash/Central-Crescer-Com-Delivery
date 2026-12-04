// NÚCLEO MENTORADOS — gráficos do palco da apresentação (SVG/HTML puros, sem dependência, nítidos no PDF).
// Escala generosa para projetor: rótulos grandes, valores escritos nas marcas importantes, ausência = marca tracejada
// (nunca barra zero). Cores vêm de classes CSS (.gx-*), definidas em nucleoApresentacao.css.

import { escapeHtml as esc } from "./utils.js";
import { reais, reaisCompacto, pct, mesCurto, mesLongo, num } from "./nucleoFormato.js";

const nice = (max) => {
  if (!(max > 0)) return { topo: 1, passo: 1 };
  const bruto = max / 4, mag = 10 ** Math.floor(Math.log10(bruto));
  const passo = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((p) => p >= bruto);
  return { topo: Math.ceil(max / passo) * passo, passo };
};
export const fmtReaisCompacto = (v) => reaisCompacto(v);
export const fmtPct = (v) => (v == null ? "" : `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`);
export const fmtNum = (v) => (v == null ? "" : num(v));
const passoRotulo = (n) => (n > 18 ? 3 : n > 9 ? 2 : 1);
const mostra = (i, n) => i === n - 1 || (i % passoRotulo(n) === 0 && n - 1 - i >= passoRotulo(n));

function grade({ topo, passo, y, W, ml, mr, fmt }) {
  let h = "";
  for (let v = 0; v <= topo + 1e-9; v += passo) h += `<line x1="${ml}" x2="${W - mr}" y1="${y(v)}" y2="${y(v)}" class="gx-grade"/><text x="${ml - 12}" y="${y(v) + 7}" text-anchor="end" class="gx-eixo">${esc(fmt(v))}</text>`;
  return h;
}

/** Linha vertical tracejada no início de um mês, com rótulo (entrada na mentoria, mudança de modelo…). */
function marcosSvg(marcos, idxDoMes, xBorda, topo, base, W) {
  return (marcos ?? []).map((m, k) => {
    const i = idxDoMes(m.mes); if (i < 0) return "";
    const x = xBorda(i), dir = x > W * 0.72;
    return `<g class="gx-marco gx-marco--${esc(m.tipo ?? "evento")}"><line x1="${x}" x2="${x}" y1="${topo}" y2="${base}"/><text x="${dir ? x - 10 : x + 10}" y="${topo + 22 + (k % 2) * 28}" text-anchor="${dir ? "end" : "start"}">${esc(m.rotulo)}</text></g>`;
  }).join("");
}

/**
 * Barras mensais. pontos: [{mes, valor, grupo: 'antes'|'mentoria'|'fora'}]. medias: linhas tracejadas por grupo.
 * @param {{pontos: object[], titulo: string, fmt?: (v:number)=>string, marcos?: object[], medias?: boolean, altura?: number, rotuloTodas?: boolean}} p
 */
export function barrasMensais({ pontos, titulo, fmt = fmtReaisCompacto, marcos = [], medias = true, altura = 460, rotuloTodas = null, largura = 1400 }) {
  const W = largura, H = altura, ml = largura < 900 ? 92 : 118, mr = 20, mt = 30, mb = 58;
  const vals = pontos.map((p) => p.valor).filter((v) => v != null);
  const { topo, passo } = nice(Math.max(0, ...vals) * 1.08);
  const larg = (W - ml - mr) / Math.max(1, pontos.length);
  const barra = Math.max(8, Math.min(54, larg * 0.64));
  const y = (v) => mt + (H - mt - mb) * (1 - v / topo);
  const cx = (i) => ml + larg * i + larg / 2;
  const maior = vals.length ? Math.max(...vals) : null, menor = vals.length ? Math.min(...vals) : null;
  const todas = rotuloTodas ?? pontos.length <= 12;
  const marcas = pontos.map((p, i) => {
    const rot = `${mesLongo(p.mes)}: ${p.valor == null ? "não informado" : fmt(p.valor)}${p.grupo === "antes" ? " (antes da mentoria)" : p.grupo === "mentoria" ? " (mentoria)" : ""}`;
    const eixo = mostra(i, pontos.length) ? `<text x="${cx(i)}" y="${H - mb + 30}" text-anchor="middle" class="gx-eixo">${mesCurto(p.mes)}</text>` : "";
    if (p.valor == null) return `<g class="nm-g-ponto" tabindex="0" role="img" aria-label="${esc(rot)}" data-nm-dica="${esc(rot)}"><rect x="${cx(i) - barra / 2}" y="${y(0) - 26}" width="${barra}" height="26" class="gx-vazio"/>${eixo}</g>`;
    const h = Math.max(2, y(0) - y(p.valor)), x = cx(i) - barra / 2, t = y(p.valor), r = Math.min(6, barra / 2, h);
    const d = `M${x},${y(0)} V${t + r} Q${x},${t} ${x + r},${t} H${x + barra - r} Q${x + barra},${t} ${x + barra},${t + r} V${y(0)} Z`;
    const destaque = p.valor === maior ? "max" : p.valor === menor ? "min" : null;
    const alto = Math.min(t, ...[-2, -1, 1, 2].map((d) => pontos[i + d]?.valor).filter((v) => v != null).map((v) => y(v)));
    const valorTxt = todas || destaque ? `<text x="${cx(i)}" y="${(todas ? t : alto) - 10}" text-anchor="middle" class="gx-valor${destaque ? ` gx-valor--${destaque}` : ""}">${esc(fmt(p.valor))}</text>` : "";
    return `<g class="nm-g-ponto" tabindex="0" role="img" aria-label="${esc(rot)}" data-nm-dica="${esc(rot)}"><rect x="${cx(i) - larg / 2}" y="${mt}" width="${larg}" height="${H - mt - mb}" class="nm-g-alvo"/><path d="${d}" class="gx-barra gx-${p.grupo}"/>${valorTxt}${eixo}</g>`;
  }).join("");
  const linhas = [];
  if (medias) {
    for (const g of ["antes", "mentoria"]) {
      const idx = pontos.map((p, i) => (p.grupo === g && p.valor != null ? i : -1)).filter((i) => i >= 0);
      if (idx.length < 2) continue;
      const media = idx.reduce((s, i) => s + pontos[i].valor, 0) / idx.length;
      linhas.push(`<g class="gx-media gx-media--${g}"><line x1="${cx(idx[0]) - larg / 2}" x2="${cx(idx.at(-1)) + larg / 2}" y1="${y(media)}" y2="${y(media)}"/><text x="${cx(idx[0]) - larg / 2 + ([maior, menor].includes(pontos[idx[0]].valor) ? 84 : 6)}" y="${y(media) - 9}">média ${esc(fmt(Math.round(media)))}</text></g>`);
    }
  }
  const m = marcosSvg(marcos, (mes) => pontos.findIndex((p) => p.mes === mes), (i) => ml + larg * i, mt, H - mb, W);
  return `<figure class="gx"><svg viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(titulo)}" preserveAspectRatio="xMidYMid meet">${grade({ topo, passo, y, W, ml, mr, fmt })}<line x1="${ml}" x2="${W - mr}" y1="${y(0)}" y2="${y(0)}" class="gx-base"/>${marcas}${linhas.join("")}${m}</svg></figure>`;
}

/** Duas (ou três) barras grandes lado a lado: antes × durante, com o valor no topo e legenda embaixo. */
export function barrasPar({ itens, titulo, fmt = fmtReaisCompacto, altura = 440, larguraBarra = 190, largura = 760 }) {
  const W = largura, H = altura, mt = 70, mb = 64, n = itens.length;
  const max = Math.max(1, ...itens.map((i) => i.valor ?? 0));
  const y = (v) => mt + (H - mt - mb) * (1 - v / (max * 1.02));
  const slot = W / n;
  const g = itens.map((it, i) => {
    const x = slot * i + (slot - larguraBarra) / 2;
    if (it.valor == null) return `<g><rect x="${x}" y="${y(0) - 40}" width="${larguraBarra}" height="40" class="gx-vazio"/><text x="${x + larguraBarra / 2}" y="${H - 22}" text-anchor="middle" class="gx-rotulo-base">${esc(it.rotulo)}</text></g>`;
    const t = y(it.valor), r = 10, h = y(0) - t;
    const d = `M${x},${y(0)} V${t + r} Q${x},${t} ${x + r},${t} H${x + larguraBarra - r} Q${x + larguraBarra},${t} ${x + larguraBarra},${t + r} V${y(0)} Z`;
    return `<g class="nm-g-ponto" tabindex="0" role="img" aria-label="${esc(`${it.rotulo}: ${fmt(it.valor)}`)}" data-nm-dica="${esc(`${it.rotulo}: ${fmt(it.valor)}${it.sub ? ` · ${it.sub}` : ""}`)}"><path d="${d}" class="gx-barra gx-${it.grupo}" style="height:${h}px"/><text x="${x + larguraBarra / 2}" y="${t - 16}" text-anchor="middle" class="gx-valor gx-valor--grande">${esc(it.rotuloValor ?? fmt(it.valor))}</text><text x="${x + larguraBarra / 2}" y="${H - 34}" text-anchor="middle" class="gx-rotulo-base">${esc(it.rotulo)}</text>${it.sub ? `<text x="${x + larguraBarra / 2}" y="${H - 8}" text-anchor="middle" class="gx-eixo">${esc(it.sub)}</text>` : ""}</g>`;
  }).join("");
  return `<figure class="gx gx--par"><svg viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(titulo)}" preserveAspectRatio="xMidYMid meet"><line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" class="gx-base"/>${g}</svg></figure>`;
}

/**
 * Linha mensal (uma ou duas séries) com faixa/linha de meta e áreas de referência. Mês sem dado interrompe a linha.
 * series: [{classe: 'antes'|'mentoria'|'ref', pontos: [{mes, valor}]}] — todas com o MESMO eixo X (lista de meses).
 */
export function linhaMensal({ meses, series, titulo, fmt = fmtPct, meta = null, metaRotulo = "", marcos = [], altura = 400, faixa = null, destacar = true, largura = 1400 }) {
  const W = largura, H = altura, ml = largura < 900 ? 78 : 96, mr = 28, mt = 34, mb = 58;
  const todos = series.flatMap((s) => s.pontos.map((p) => p.valor)).filter((v) => v != null);
  const { topo, passo } = nice(Math.max(meta ?? 0, faixa?.max ?? 0, ...todos, 1) * 1.1);
  const px = (W - ml - mr) / Math.max(1, meses.length - 1);
  const x = (i) => ml + px * i, y = (v) => mt + (H - mt - mb) * (1 - v / topo);
  let corpo = "";
  if (faixa) corpo += `<rect x="${ml}" y="${y(faixa.max)}" width="${W - ml - mr}" height="${Math.max(2, y(faixa.min) - y(faixa.max))}" class="gx-faixa"/><text x="${ml + 10}" y="${y(faixa.max) - 10}" text-anchor="start" class="gx-faixa-rot">${esc(faixa.rotulo)}</text>`;
  if (meta != null) corpo += `<line x1="${ml}" x2="${W - mr}" y1="${y(meta)}" y2="${y(meta)}" class="gx-meta"/><text x="${ml + 8}" y="${y(meta) + (todos.filter((v) => v > meta).length > todos.length / 2 ? 28 : -10)}" class="gx-meta-rot">${esc(metaRotulo || `meta: até ${fmt(meta)}`)}</text>`;
  for (const s of series) {
    let d = "", aberto = false;
    s.pontos.forEach((p, i) => { if (p.valor == null) { aberto = false; return; } d += `${aberto ? "L" : "M"}${x(i)},${y(p.valor)} `; aberto = true; });
    const validos = s.pontos.map((p, i) => ({ ...p, i })).filter((p) => p.valor != null);
    const mx = destacar && validos.length ? validos.reduce((a, b) => (b.valor > a.valor ? b : a)) : null;
    const mn = destacar && validos.length ? validos.reduce((a, b) => (b.valor < a.valor ? b : a)) : null;
    corpo += `<path d="${d}" class="gx-linha gx-linha--${s.classe}"/>`;
    corpo += validos.map((p) => {
      const rot = `${mesLongo(p.mes)}: ${fmt(p.valor)}`;
      const dest = destacar && (p === mx || p === mn) && validos.length > 2;
      return `<g class="nm-g-ponto" tabindex="0" role="img" aria-label="${esc(rot)}" data-nm-dica="${esc(rot)}"><circle cx="${x(p.i)}" cy="${y(p.valor)}" r="${dest ? 8 : 6}" class="gx-ponto gx-ponto--${s.classe}"/>${dest ? `<text x="${x(p.i)}" y="${y(p.valor) + (p === mx ? -16 : 30)}" text-anchor="middle" class="gx-valor gx-valor--${p === mx ? "max" : "min"}">${esc(fmt(p.valor))}</text>` : ""}</g>`;
    }).join("");
  }
  const eixoX = meses.map((ym, i) => (mostra(i, meses.length) ? `<text x="${x(i)}" y="${H - mb + 32}" text-anchor="middle" class="gx-eixo">${mesCurto(ym)}</text>` : "")).join("");
  const m = marcosSvg(marcos, (mes) => meses.indexOf(mes), (i) => x(i) - px / 2, mt, H - mb, W);
  return `<figure class="gx"><svg viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(titulo)}" preserveAspectRatio="xMidYMid meet">${grade({ topo, passo, y, W, ml, mr, fmt })}${corpo}${eixoX}${m}</svg></figure>`;
}

/** Colunas pareadas mês × mesmo mês do ano anterior; a variação % de cada mês escrita acima do par. */
export function colunasAlinhadas({ pontos, titulo, fmt = fmtReaisCompacto, rotuloRef = "Ano anterior", rotuloAtual = "Ano atual", altura = 440, largura = 1400 }) {
  const W = largura, H = altura, ml = largura < 900 ? 92 : 118, mr = 20, mt = 56, mb = 58;
  const vals = pontos.flatMap((p) => [p.referencia, p.atual]).filter((v) => v != null);
  const { topo, passo } = nice(Math.max(0, ...vals) * 1.05);
  const larg = (W - ml - mr) / Math.max(1, pontos.length), b = Math.max(10, Math.min(46, larg * 0.36));
  const y = (v) => mt + (H - mt - mb) * (1 - v / topo);
  const g = pontos.map((p, i) => {
    const c = ml + larg * i + larg / 2;
    const barraSvg = (v, dx, cls, nome) => (v == null ? `<rect x="${c + dx}" y="${y(0) - 20}" width="${b}" height="20" class="gx-vazio"/>` : `<rect x="${c + dx}" y="${y(v)}" width="${b}" height="${Math.max(2, y(0) - y(v))}" rx="4" class="gx-barra ${cls}"/>`);
    const delta = p.referencia ? ((p.atual - p.referencia) / Math.abs(p.referencia)) * 100 : null;
    const rot = `${mesLongo(p.mesAtual)}: ${p.atual == null ? "não informado" : fmt(p.atual)} · ${mesLongo(p.mesReferencia)}: ${p.referencia == null ? "não informado" : fmt(p.referencia)}`;
    return `<g class="nm-g-ponto" tabindex="0" role="img" aria-label="${esc(rot)}" data-nm-dica="${esc(rot)}"><rect x="${c - larg / 2}" y="${mt - 30}" width="${larg}" height="${H - mt - mb + 30}" class="nm-g-alvo"/>${barraSvg(p.referencia, -b - 2, "gx-antes", rotuloRef)}${barraSvg(p.atual, 2, "gx-mentoria", rotuloAtual)}${delta != null && p.atual != null ? `<text x="${c}" y="${Math.min(y(p.referencia ?? 0), y(p.atual)) - 12}" text-anchor="middle" class="gx-delta ${delta >= 0 ? "gx-delta--sobe" : "gx-delta--desce"}">${delta >= 0 ? "+" : "−"}${Math.abs(delta).toLocaleString("pt-BR", { maximumFractionDigits: 0 })}%</text>` : ""}<text x="${c}" y="${H - mb + 30}" text-anchor="middle" class="gx-eixo">${mesCurto(p.mesAtual)}</text></g>`;
  }).join("");
  return `<figure class="gx"><svg viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(titulo)}" preserveAspectRatio="xMidYMid meet">${grade({ topo, passo, y, W, ml, mr, fmt })}<line x1="${ml}" x2="${W - mr}" y1="${y(0)}" y2="${y(0)}" class="gx-base"/>${g}</svg></figure>`;
}

/** Área acumulada (ex.: diferença de vendas acumulada contra o mesmo mês do ano anterior). */
export function areaAcumulada({ pontos, titulo, fmt = fmtReaisCompacto, altura = 380, largura = 1400 }) {
  const W = largura, H = altura, ml = largura < 900 ? 92 : 118, mr = 28, mt = 40, mb = 58;
  const vals = pontos.map((p) => p.valor);
  const { topo, passo } = nice(Math.max(1, ...vals) * 1.08);
  const px = (W - ml - mr) / Math.max(1, pontos.length - 1);
  const x = (i) => ml + px * i, y = (v) => mt + (H - mt - mb) * (1 - v / topo);
  const linha = pontos.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.valor)}`).join(" ");
  const area = `${linha} L${x(pontos.length - 1)},${y(0)} L${x(0)},${y(0)} Z`;
  const ult = pontos.at(-1);
  const pts = pontos.map((p, i) => { const rot = `${mesLongo(p.mes)}: ${fmt(p.valor)} acumulado`; return `<g class="nm-g-ponto" tabindex="0" role="img" aria-label="${esc(rot)}" data-nm-dica="${esc(rot)}"><circle cx="${x(i)}" cy="${y(p.valor)}" r="5.5" class="gx-ponto gx-ponto--mentoria"/></g>`; }).join("");
  const eixoX = pontos.map((p, i) => (mostra(i, pontos.length) ? `<text x="${x(i)}" y="${H - mb + 32}" text-anchor="middle" class="gx-eixo">${mesCurto(p.mes)}</text>` : "")).join("");
  return `<figure class="gx"><svg viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(titulo)}" preserveAspectRatio="xMidYMid meet">${grade({ topo, passo, y, W, ml, mr, fmt })}<path d="${area}" class="gx-area"/><path d="${linha}" class="gx-linha gx-linha--mentoria"/>${pts}${ult ? `<text x="${x(pontos.length - 1) - 8}" y="${y(ult.valor) - 18}" text-anchor="end" class="gx-valor gx-valor--max">${esc(fmt(ult.valor))}</text>` : ""}${eixoX}</svg></figure>`;
}

/** Sparkline discreta (capa e cartões): só a forma da curva, com o último ponto marcado. */
export function sparkline(pontos, { classe = "mentoria", largura = 560, altura = 120 } = {}) {
  const vals = pontos.filter((p) => p.valor != null);
  if (vals.length < 2) return "";
  const max = Math.max(...vals.map((p) => p.valor)), min = Math.min(...vals.map((p) => p.valor));
  const px = largura / Math.max(1, pontos.length - 1), pad = 10;
  const y = (v) => pad + (altura - 2 * pad) * (1 - (v - min) / Math.max(1, max - min));
  let d = "", aberto = false;
  pontos.forEach((p, i) => { if (p.valor == null) { aberto = false; return; } d += `${aberto ? "L" : "M"}${i * px},${y(p.valor)} `; aberto = true; });
  const u = vals.at(-1), iu = pontos.indexOf(u);
  return `<svg class="gx-spark" viewBox="0 0 ${largura} ${altura}" role="img" aria-label="Curva mensal de vendas" preserveAspectRatio="none"><path d="${d} L${(pontos.length - 1) * px},${altura} L0,${altura} Z" class="gx-spark-area gx-spark-area--${classe}"/><path d="${d}" class="gx-linha gx-linha--${classe}"/><circle cx="${iu * px}" cy="${y(u.valor)}" r="6" class="gx-ponto gx-ponto--${classe}"/></svg>`;
}

/** 100 quadradinhos: cada um representa R$ 1 de cada R$ 100 vendidos (arredondamento pelo maior resto). */
export function waffle(segmentos) {
  const brutos = segmentos.map((s) => s.valor);
  const base = brutos.map(Math.floor);
  let falta = 100 - base.reduce((a, b) => a + b, 0);
  brutos.map((v, i) => [v - Math.floor(v), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (falta > 0) { base[i]++; falta--; } });
  const celulas = segmentos.flatMap((s, i) => Array.from({ length: base[i] }, () => `<i class="wf-${esc(s.classe)}"></i>`)).join("");
  return `<div class="gx-waffle" role="img" aria-label="${esc(`Para cada R$ 100 vendidos: ${segmentos.map((s) => `${s.rotulo} R$ ${s.valor.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`).join("; ")}`)}">${celulas}</div>`;
}

/** Barra horizontal empilhada de largura 100% (HTML, imprime nítida). segmentos: [{valor (0..100), classe, rotulo, texto}] */
export function empilhada(segmentos, { alta = false } = {}) {
  return `<div class="gx-pilha${alta ? " gx-pilha--alta" : ""}" role="img" aria-label="${esc(segmentos.map((s) => `${s.rotulo}: ${pct(s.valor)}`).join("; "))}">${segmentos.map((s) => `<div class="gx-pilha__seg wf-${esc(s.classe)}" style="flex:${Math.max(s.valor, 0.0001)} 1 0"><span class="gx-pilha__txt">${s.valor >= 8.5 ? esc(s.texto ?? pct(s.valor)) : ""}</span></div>`).join("")}</div>`;
}

/** Trilha de meta: barra de 0 ao máximo do eixo, marca da meta e ponto do realizado. */
export function trilhaMeta({ meta, realizado, dentro, max }) {
  const topo = Math.max(max ?? 0, meta * 1.4, (realizado ?? 0) * 1.15, 1);
  const p = (v) => `${Math.min(100, (v / topo) * 100)}%`;
  return `<div class="gx-trilha${dentro === false ? " is-fora" : dentro ? " is-dentro" : ""}" aria-hidden="true">
    <div class="gx-trilha__zona" style="width:${p(meta)}"></div>
    ${realizado != null ? `<div class="gx-trilha__real" style="width:${p(realizado)}"></div><span class="gx-trilha__pino" style="left:${p(realizado)}"></span>` : ""}
    <span class="gx-trilha__meta" style="left:${p(meta)}"><em>meta ${esc(fmtPct(meta))}</em></span></div>`;
}

export const reaisDoCentavo = reais;
