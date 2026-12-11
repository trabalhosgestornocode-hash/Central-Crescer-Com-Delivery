// 09/12 — COLABORADORES 2.0: peças visuais PURAS (dados → HTML/SVG escapado). Nada de cálculo trabalhista: só escala de
// desenho, agrupamento de marcações para EXIBIÇÃO e rótulos. Valor desconhecido nunca vira zero nem barra vazia — vira "pendente".
import { esc, moeda } from "./formatar.js";

/** Segundos → "7h20" (ou "—"). Sem arredondar para cima: o que o motor apurou, em horas e minutos. */
export const hhmm = (seg) => {
  if (seg === null || seg === undefined) return "—";
  const s = Math.abs(Math.round(Number(seg)));
  return `${seg < 0 ? "−" : ""}${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}`;
};
/** Moeda compacta para eixos e rótulos ("R$ 18,4 mil"). Só apresentação. */
export const moedaCurta = (c) => {
  if (c === null || c === undefined) return "—";
  const r = Number(c) / 100;
  if (Math.abs(r) >= 1000) return `R$ ${(r / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil`;
  return `R$ ${r.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}`;
};
export const iniciais = (nome) => String(nome ?? "").replace(/\(.*?\)/g, "").trim().split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase() || "?";

// Cores de série: a mesma paleta categórica validada do Financeiro (canais), sempre na MESMA ordem.
export const SERIES = ["var(--c-balcao)", "var(--c-ifood)", "var(--c-anota-ai)", "var(--c-outro)", "var(--c-sem-a)"];

/**
 * Barra horizontal segmentada (composição). itens: [{ rotulo, valor (centavos|null) }]. Itens sem valor NÃO entram na barra
 * e aparecem na legenda como "pendente". Legenda + lista de valores = a vista em tabela (identidade nunca só pela cor).
 */
export function barraSegmentada(itens, { titulo, total = null, restrito = false } = {}) {
  const conhecidos = itens.filter((i) => i.valor != null && i.valor > 0);
  const soma = conhecidos.reduce((s, i) => s + Number(i.valor), 0);
  const segs = soma > 0 ? conhecidos.map((i) => {
    const k = itens.indexOf(i);
    return `<span class="cv-seg" style="flex-grow:${Number(i.valor)};background:${SERIES[k % SERIES.length]}" title="${esc(`${i.rotulo}: ${moeda(i.valor)}`)}"></span>`;
  }).join("") : '<span class="cv-seg cv-seg--vazio"></span>';
  const legenda = itens.map((i, k) => `<li><span class="cv-chip" style="background:${SERIES[k % SERIES.length]}"></span><span class="cv-leg-rot">${esc(i.rotulo)}</span><span class="cv-leg-val">${restrito ? "•••" : i.valor == null ? '<span class="cv-pend">pendente</span>' : esc(moeda(i.valor))}</span>${!restrito && soma > 0 && i.valor != null ? `<span class="cv-leg-pct">${esc(((Number(i.valor) / soma) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 }))}%</span>` : '<span class="cv-leg-pct"></span>'}</li>`).join("");
  return `<figure class="cv-composicao" aria-label="${esc(titulo ?? "Composição")}">${restrito ? '<div class="cv-barra"><span class="cv-seg cv-seg--vazio"></span></div>' : `<div class="cv-barra" role="img" aria-label="${esc(titulo ?? "Composição")}">${segs}</div>`}
<ul class="cv-legenda">${legenda}</ul>${total != null && !restrito ? `<p class="cv-total"><span>Total conhecido</span><strong>${esc(moeda(total))}</strong></p>` : ""}</figure>`;
}

/**
 * Colunas mensais com até 2 séries (ex.: previsto × oficial). pontos: [{ rotulo, valores: [c1|null, c2|null] }].
 * Valor nulo = coluna tracejada "sem dado" (nunca zero). Um só eixo. <title> = dica ao passar o mouse.
 */
export function colunasMensais(pontos, { series, titulo, restrito = false, altura = 168 } = {}) {
  if (restrito) return `<div class="cv-restrito" role="img" aria-label="${esc(titulo)}">Valores ocultos para o seu perfil</div>`;
  if (!pontos.some((p) => p.valores.some((v) => v != null))) return `<p class="cx-vazio">Ainda sem meses com previsão gravada ou folha oficial para comparar.</p>`;
  const max = Math.max(1, ...pontos.flatMap((p) => p.valores.filter((v) => v != null).map(Number)));
  const largura = 100 / Math.max(1, pontos.length);
  const nS = series.length;
  const barras = pontos.map((p, i) => {
    const x0 = i * largura;
    const bw = Math.min(6, (largura * 0.62) / nS);
    return p.valores.map((v, s) => {
      const x = x0 + largura / 2 - (bw * nS) / 2 + s * bw + 0.15;
      if (v == null) return `<rect class="cv-col cv-col--vazia" x="${x}%" y="${altura - 22}" width="${bw - 0.3}%" height="20" rx="3"><title>${esc(`${p.rotulo} · ${series[s]}: sem dado`)}</title></rect>`;
      const h = Math.max(2, (Number(v) / max) * (altura - 28));
      return `<rect class="cv-col" x="${x}%" y="${altura - 2 - h}" width="${bw - 0.3}%" height="${h}" rx="3" style="fill:${SERIES[s]}"><title>${esc(`${p.rotulo} · ${series[s]}: ${moeda(v)}`)}</title></rect>`;
    }).join("");
  }).join("");
  const rotulos = pontos.map((p) => `<span>${esc(p.rotulo)}</span>`).join("");
  const legenda = nS > 1 ? `<ul class="cv-legenda cv-legenda--linha">${series.map((s, k) => `<li><span class="cv-chip" style="background:${SERIES[k]}"></span>${esc(s)}</li>`).join("")}<li><span class="cv-chip cv-chip--vazio"></span>sem dado</li></ul>` : "";
  return `<figure class="cv-colunas" aria-label="${esc(titulo)}">${legenda}
<svg class="cv-svg" viewBox="0 0 100 ${altura}" preserveAspectRatio="none" role="img" aria-label="${esc(titulo)}" style="height:${altura}px"><line class="cv-base" x1="0" x2="100" y1="${altura - 1}" y2="${altura - 1}"/><line class="cv-grade" x1="0" x2="100" y1="${altura / 2}" y2="${altura / 2}"/>${barras}</svg>
<div class="cv-eixo" style="grid-template-columns:repeat(${pontos.length},1fr)">${rotulos}</div><p class="cv-escala">Máximo do período: ${esc(moedaCurta(max))}</p></figure>`;
}

/** Barras horizontais de uma série (comparativo por unidade, ranking). itens: [{ rotulo, valor|null, nota? }]. */
export function barrasHorizontais(itens, { restrito = false, formato = moeda, vazio = "Sem dados." } = {}) {
  if (!itens.length) return `<p class="nota">${esc(vazio)}</p>`;
  const max = Math.max(1, ...itens.filter((i) => i.valor != null).map((i) => Number(i.valor)));
  return `<ul class="cv-hbar">${itens.map((i) => `<li><span class="cv-hbar-rot">${esc(i.rotulo)}${i.nota ? `<small>${esc(i.nota)}</small>` : ""}</span>
<span class="cv-hbar-trilho">${restrito ? "" : i.valor == null ? '<span class="cv-hbar-vazia"></span>' : `<span class="cv-hbar-barra" style="width:${Math.max(1.5, (Number(i.valor) / max) * 100)}%"></span>`}</span>
<span class="cv-hbar-val">${restrito ? "•••" : i.valor == null ? '<span class="cv-pend">pendente</span>' : esc(formato(i.valor))}</span></li>`).join("")}</ul>`;
}

/** Linha de acumulado (evolução diária no mês). pontos: [{ dia, valor }]. Uma série, sem legenda; último ponto rotulado. */
export function linhaAcumulada(pontos, { restrito = false, titulo = "Evolução no mês", altura = 120 } = {}) {
  if (restrito) return `<div class="cv-restrito">Valores ocultos para o seu perfil</div>`;
  const vals = pontos.filter((p) => p.valor != null);
  if (vals.length < 2) return '<p class="nota">Evolução disponível a partir do segundo dia com previsão.</p>';
  const max = Math.max(1, ...vals.map((p) => Number(p.valor)));
  const pt = vals.map((p, i) => [(i / (vals.length - 1)) * 100, altura - 6 - (Number(p.valor) / max) * (altura - 16)]);
  const d = pt.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
  const ultimo = vals.at(-1);
  return `<figure class="cv-linha" aria-label="${esc(titulo)}"><svg class="cv-svg" viewBox="0 0 100 ${altura}" preserveAspectRatio="none" style="height:${altura}px" role="img" aria-label="${esc(titulo)}">
<path class="cv-area" d="${d} L100,${altura} L0,${altura} Z"/><path class="cv-traco" d="${d}" vector-effect="non-scaling-stroke"/>
${pt.map(([x, y], i) => `<circle class="cv-ponto-alvo" cx="${x}" cy="${y}" r="3"><title>${esc(`${vals[i].dia.slice(8, 10)}/${vals[i].dia.slice(5, 7)}: ${moeda(vals[i].valor)}`)}</title></circle>`).join("")}</svg>
<figcaption><span>${esc(vals[0].dia.slice(8, 10))}/${esc(vals[0].dia.slice(5, 7))}</span><strong>${esc(moeda(ultimo.valor))} em ${esc(ultimo.dia.slice(8, 10))}/${esc(ultimo.dia.slice(5, 7))}</strong></figcaption></figure>`;
}

// ── Ponto: agrupamento das marcações em JORNADAS (exibição) ─────────────────────────────────────────────────────────────
/** Momento UTC → { dia, min } no horário local (deslocamento em minutos, ex.: −180). */
export function local(momento, deslocamentoMin = -180) {
  const t = Date.parse(momento);
  if (Number.isNaN(t)) return null;
  const d = new Date(t + deslocamentoMin * 60000);
  return { dia: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes(), iso: d.toISOString() };
}
/**
 * 09/12/2026 — jornadas RECONSTRUÍDAS PELO SERVIDOR (motor único) → forma usada pelas telas. A tela NÃO reagrupa marcações por data civil nem
 * por regra própria: só desenha o que o servidor entregou. Dia de referência = dia da primeira entrada; `mais1` = marcação depois da meia-noite.
 */
export function jornadasDoServidor(jornadas) {
  const mapa = new Map();
  for (const j of jornadas ?? []) {
    const marcas = (j.marcacoes ?? []).map((m) => {
      const [h, mi] = String(m.hora).split(":").map(Number);
      return { id: m.id, tipo: m.papel === "SAIDA" || m.papel === "SAIDA_INTERVALO" ? "SAIDA" : "ENTRADA", papel: m.papel, min: h * 60 + mi + (m.mais1 ? 1440 : 0), hora: m.hora, mais1: Boolean(m.mais1), alterada: Boolean(m.alterada), ajustada: Boolean(m.ajustada), fonte: m.fonte, revisao: m.revisao };
    });
    (mapa.get(j.dia) ?? mapa.set(j.dia, []).get(j.dia)).push({ dia: j.dia, marcas, sinais: j.sinais ?? [], incompleta: Boolean(j.incompleta), atravessaMeiaNoite: Boolean(j.atravessaMeiaNoite), trabalhadoSeg: j.trabalhadoSeg ?? 0, intervaloSeg: j.intervaloSeg ?? 0 });
  }
  return mapa;
}

/**
 * A ASSINATURA visual do módulo: a jornada desenhada sobre a régua do dia (04h → 04h do dia seguinte), com a faixa noturna
 * (22h–05h) sombreada, trabalho em blocos e o intervalo como vão. Marcação solta (sem par) aparece como ponto com alerta.
 */
export function reguaDaJornada(jornadas, { previsto = null, compacta = false } = {}) {
  const INI = 4 * 60, FIM = 28 * 60, span = FIM - INI;
  const pos = (min) => Math.min(100, Math.max(0, ((min < INI ? min + 1440 : min) - INI) / span * 100));
  const blocos = [];
  const soltas = [];
  for (const j of jornadas ?? []) {
    const ms = j.marcas;
    for (let k = 0; k < ms.length; k += 2) {
      const a = ms[k], b = ms[k + 1];
      if (a && b && a.tipo !== "SAIDA") blocos.push(`<span class="rj-bloco" style="left:${pos(a.min)}%;width:${Math.max(0.6, pos(b.min) - pos(a.min))}%" title="${esc(`${a.hora} – ${b.hora}${b.mais1 ? " (+1 dia)" : ""}`)}"></span>`);
      else if (a) soltas.push(`<span class="rj-solta" style="left:${pos(a.min)}%" title="${esc(`${a.hora} — marcação sem par`)}"></span>`);
    }
  }
  const prev = previsto ? `<span class="rj-previsto" style="left:${pos(previsto.ini)}%;width:${pos(previsto.fim) - pos(previsto.ini)}%"></span>` : "";
  const marcas = compacta ? "" : `<span class="rj-hora" style="left:${pos(360)}%">06</span><span class="rj-hora" style="left:${pos(720)}%">12</span><span class="rj-hora" style="left:${pos(1080)}%">18</span><span class="rj-hora" style="left:${pos(1440)}%">00</span>`;
  return `<div class="rj${compacta ? " rj--compacta" : ""}" aria-hidden="true"><span class="rj-noite" style="left:${pos(1320)}%;width:${pos(1740) - pos(1320)}%"></span>${prev}${blocos.join("")}${soltas.join("")}${marcas}</div>`;
}

/** As quatro marcações de uma jornada como "chips" (entrada, saída p/ intervalo, retorno, saída). Faltante = "—" com alerta. */
export function quatroMarcacoes(jornada) {
  const nomes = ["Entrada", "Saída para intervalo", "Retorno", "Saída"];
  const ms = jornada?.marcas ?? [];
  const PAPEL = { ENTRADA: "Entrada", SAIDA_INTERVALO: "Saída para intervalo", RETORNO: "Retorno", SAIDA: "Saída", SOLTA: "Marcação sem par" };
  if (ms.some((m) => m.papel)) return `<ol class="q4">${ms.map((m) => `<li class="q4-item${m.alterada ? " q4-item--alterada" : ""}${m.papel === "SOLTA" ? " q4-item--falta" : ""}"><span class="q4-rot">${esc(PAPEL[m.papel] ?? "Marcação")}</span><span class="q4-hora">${esc(m.hora)}${m.mais1 ? "<sup>+1</sup>" : ""}</span>${m.alterada ? '<span class="q4-nota">alterada na origem</span>' : ""}${m.ajustada ? '<span class="q4-nota">horário ajustado</span>' : ""}</li>`).join("")}</ol>`;
  const usar = ms.length <= 4 ? nomes : ms.map((_, k) => (k % 2 ? "Saída" : "Entrada"));
  const n = Math.max(4, ms.length);
  return `<ol class="q4">${Array.from({ length: n }, (_, k) => {
    const m = ms[k];
    const rot = ms.length === 2 && k === 1 ? "Saída" : usar[k] ?? (k % 2 ? "Saída" : "Entrada");
    if (ms.length === 2 && k >= 2) return `<li class="q4-item q4-item--nao-aplica"><span class="q4-rot">${esc(nomes[k])}</span><span class="q4-hora">sem intervalo</span></li>`;
    return m ? `<li class="q4-item${m.alterada ? " q4-item--alterada" : ""}"><span class="q4-rot">${esc(rot)}</span><span class="q4-hora">${esc(m.hora)}${m.mais1 ? "<sup>+1</sup>" : ""}</span>${m.alterada ? '<span class="q4-nota">alterada na origem</span>' : ""}</li>`
      : `<li class="q4-item q4-item--falta"><span class="q4-rot">${esc(rot)}</span><span class="q4-hora">—</span><span class="q4-nota">não registrada</span></li>`;
  }).join("")}</ol>`;
}
