// Montagem das seções públicas a partir do conteúdo PUBLICADO (retratos congelados). Todo texto é ESCAPADO; nenhum
// campo é interpretado como HTML. Imagens só aparecem se a mídia for pública (mapa `midias` já filtrado).
// Importação preguiçosa: a landing (e seus testes) não carregam o cliente do Supabase só por importar este arquivo.
export async function conteudoDoSite({ fonte = "publicado" } = {}) {
  try {
    const { depsPadrao, pacotePublicado } = await import("./dependencias.js");
    return await pacotePublicado(await depsPadrao(), { fonte });
  }
  catch { return { pacote: null, publicas: null, midias: {}, disponivel: false }; }
}

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const paragrafos = (t, classe = "") => (t ? String(t).split(/\n{2,}/).map((p) => `<p${classe ? ` class="${classe}"` : ""}>${esc(p).replace(/\n/g, "<br />")}</p>`).join("") : "");
const fmtNum = (v, unidade) => {
  if (v == null) return "—";
  if (unidade === "reais") return `R$ ${Number(v).toLocaleString("pt-BR", { minimumFractionDigits: v < 1000 ? 2 : 0, maximumFractionDigits: v < 1000 ? 2 : 0 })}`;
  if (unidade === "percentual") return `${Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
  return Math.round(v).toLocaleString("pt-BR");
};
const variacaoTexto = (i) => {
  if (i.pontosPercentuais != null) return `${i.pontosPercentuais > 0 ? "+" : "−"}${Math.abs(i.pontosPercentuais).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} p.p.`;
  if (i.variacaoPercentual != null) return `${i.variacaoPercentual > 0 ? "+" : "−"}${Math.abs(i.variacaoPercentual).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
  return "";
};
const melhorou = (i) => { const v = i.pontosPercentuais ?? i.variacaoPercentual; return v == null ? null : i.menorMelhor ? v < 0 : v > 0; };

export function imagem(midias, id, { classe = "", variante = "original", tamanhos = "" } = {}) {
  const m = id ? midias?.[id] : null;
  if (!m || m.tipo !== "imagem") return "";
  return `<img class="${classe}" src="/site/midia/${esc(m.id)}/${variante}" width="${m.largura}" height="${m.altura}" alt="${esc(m.alt)}" loading="lazy" decoding="async"${tamanhos ? ` sizes="${tamanhos}"` : ""} />`;
}
const video = (midias, id) => {
  const m = id ? midias?.[id] : null;
  if (!m || m.tipo !== "video_externo") return "";
  return `<a class="video-link" href="${esc(m.urlExterna)}" target="_blank" rel="noopener" data-evento="reproducao_video"><span class="video-link-play" aria-hidden="true"></span><span>${esc(m.alt)}<span class="so-leitor"> (abre o vídeo em nova aba)</span></span></a>`;
};

// ---------------------------------------------------------------------------
export function secaoHistoria({ blocos, marcos, pessoas }, midias) {
  const b = blocos.historia ?? {};
  if (!b.texto && !marcos.length && !pessoas.length) return null;
  const linha = marcos.length ? `<div class="linha-tempo" data-linha-tempo>
    <div class="lt-trilho" role="tablist" aria-label="Marcos da trajetória">${marcos.map((m, i) => `<button class="lt-marco" role="tab" id="lt-t${i}" aria-controls="lt-p${i}" aria-selected="${i === 0}"${i ? ' tabindex="-1"' : ""} type="button"><span class="lt-ano">${esc(m.ano)}</span><span class="lt-nome">${esc(m.titulo)}</span></button>`).join("")}</div>
    <div class="lt-paineis">${marcos.map((m, i) => `<div class="lt-painel" role="tabpanel" id="lt-p${i}" aria-labelledby="lt-t${i}"${i ? " hidden" : ""}>${imagem(midias, m.midiaId, { classe: "lt-img" })}${paragrafos(m.texto)}</div>`).join("")}</div></div>` : "";
  const gente = pessoas.length ? `<div class="pessoas">${pessoas.map((p) => `<figure class="pessoa">${imagem(midias, p.midiaId, { classe: "pessoa-foto" }) || '<div class="pessoa-sem-foto" aria-hidden="true"></div>'}<figcaption><strong>${esc(p.nome)}</strong>${p.papel ? `<span>${esc(p.papel)}</span>` : ""}${paragrafos(p.bio, "pessoa-bio")}</figcaption></figure>`).join("")}</div>` : "";
  return `<section class="historia" id="historia" aria-labelledby="historia-titulo"><div class="largura">
  <div class="historia-topo"><h2 id="historia-titulo" class="titulo-xl">${esc(b.titulo || "Todo crescimento tem uma história.")}</h2><div class="historia-intro">${paragrafos(b.subtitulo)}${paragrafos(b.texto)}</div></div>
  ${linha}${gente}</div></section>`;
}

export function secaoResultados({ blocos, casos }, midias) {
  if (!casos.length) return null;
  const b = blocos.resultados ?? {};
  const cartoes = casos.slice(0, 6).map((c) => {
    const ind = (c.indicadores?.itens ?? []).slice(0, 3);
    const capa = c.midias?.[0] ? imagem(midias, c.midias[0], { classe: "caso-card-capa" }) : "";
    return `<article class="caso-card">${capa}<div class="caso-card-corpo">
      <p class="caso-seg">${esc([c.segmento, [c.cidade, c.uf].filter(Boolean).join("/")].filter(Boolean).join(" · "))}</p>
      <h3 class="caso-card-titulo">${esc(c.titulo)}</h3><p class="caso-card-empresa">${esc(c.empresa)}</p>
      ${c.resumo ? `<p class="caso-card-resumo">${esc(c.resumo)}</p>` : ""}
      ${ind.length ? `<dl class="caso-card-kpis">${ind.map((i) => `<div><dt>${esc(i.rotulo)}</dt><dd class="${melhorou(i) ? "bom" : ""}">${esc(variacaoTexto(i))}</dd></div>`).join("")}</dl>` : ""}
      ${c.indicadores ? `<p class="caso-card-periodo">${esc(c.indicadores.periodoAntes?.rotulo)} → ${esc(c.indicadores.periodoDepois?.rotulo)}</p>` : ""}
      <a class="caso-card-link" href="/casos/${esc(c.slug)}" data-evento="visualizacao_caso">Ler o estudo completo<span class="so-leitor">: ${esc(c.titulo)}</span></a></div></article>`;
  }).join("");
  return `<section class="stories" id="resultados" aria-labelledby="stories-titulo"><div class="largura">
  <div class="stories-topo"><h2 id="stories-titulo" class="titulo-xl">${esc(b.titulo || "Não são promessas. São resultados.")}</h2>
  <p class="stories-nota">${esc(b.subtitulo || "Cada estudo mostra o período analisado, de onde vieram os números e como a comparação foi feita. Resultados variam de operação para operação.")}</p></div>
  <div class="casos-grade">${cartoes}</div>
  <p class="ressalva">Estudos publicados com autorização do mentorado. Nenhum resultado individual representa garantia de crescimento.</p></div></section>`;
}

export function listaFases(fases) {
  if (!fases.length) return null;
  return `<ol class="fases">${fases.map((f) => `<li class="fase" data-fase="${f.numero}"><span class="fase-n" aria-hidden="true">${f.numero}</span><h3>${esc(f.nome)}</h3>${f.descricaoOficial ? `<blockquote class="fase-oficial"><p>${esc(f.descricaoOficial)}</p></blockquote>` : ""}${paragrafos(f.descricao, "fase-texto")}</li>`).join("")}</ol>`;
}

export function secaoEventos({ blocos, eventos }, midias) {
  if (!eventos.length) return null;
  const b = blocos.eventos ?? {};
  const quadros = eventos.map((e) => {
    const fotos = [e.capaId, ...(e.midias ?? [])].filter((id, i, a) => id && a.indexOf(id) === i);
    const capa = fotos.map((id) => imagem(midias, id, { classe: "quadro-foto" })).find(Boolean) || '<div class="quadro-img" aria-hidden="true"></div>';
    const videos = (e.midias ?? []).map((id) => video(midias, id)).filter(Boolean).join("");
    const quando = [e.edicao, e.data ? new Date(`${e.data}T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }) : null, [e.cidade, e.local].filter(Boolean).join(", ")].filter(Boolean).join(" · ");
    return `<figure class="quadro quadro--largo">${capa}<figcaption><strong>${esc(e.nome)}</strong>${quando ? `<span>${esc(quando)}</span>` : ""}${e.participacao ? `<span>${esc(e.participacao)}</span>` : ""}${paragrafos(e.descricao, "quadro-texto")}${videos}${(e.links ?? []).map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.rotulo)}<span class="so-leitor"> (nova aba)</span></a>`).join("")}</figcaption></figure>`;
  }).join("");
  return `<section class="eventos" id="eventos" aria-labelledby="eventos-titulo">
  <div class="largura eventos-topo"><h2 id="eventos-titulo" class="titulo-xl">${esc(b.titulo || "Onde o futuro do delivery acontece.")}</h2><div>${paragrafos(b.texto, "eventos-intro")}<p class="ressalva">Nada nesta seção indica parceria, patrocínio ou chancela dos organizadores dos eventos.</p></div></div>
  <div class="filme" data-filme><div class="filme-trilho" tabindex="0" role="region" aria-label="Galeria de eventos (role para os lados)">${quadros}</div>
  <div class="filme-controles"><button type="button" class="seta" data-filme-ant aria-label="Anterior"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></button><button type="button" class="seta" data-filme-prox aria-label="Próximo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button></div></div></section>`;
}

export function secaoDepoimentos({ blocos, depoimentos }, midias) {
  if (!depoimentos.length) return null;
  const b = blocos.depoimentos ?? {};
  const ordem = [...depoimentos].sort((a, c) => Number(c.destaque) - Number(a.destaque) || a.ordem - c.ordem);
  const [principal, ...outros] = ordem;
  const cit = (d, grande) => `<figure class="citacao${grande ? "" : " citacao--menor"}">${grande ? '<span class="aspas" aria-hidden="true">“</span>' : ""}${d.texto ? `<blockquote>${paragrafos(d.texto)}</blockquote>` : ""}${video(midias, d.videoId)}<figcaption>${imagem(midias, d.fotoId, { classe: "citacao-foto" })}<strong>${esc(d.nome)}</strong><span>${esc([d.cargo, d.empresa].filter(Boolean).join(" · "))}</span></figcaption></figure>`;
  return `<section class="depo" id="depoimentos" aria-labelledby="depo-titulo"><div class="largura">
  <h2 id="depo-titulo" class="titulo-l">${esc(b.titulo || "Histórias de quem decidiu crescer.")}</h2>${cit(principal, true)}
  ${outros.length ? `<div class="depo-outros">${outros.slice(0, 6).map((d) => cit(d, false)).join("")}</div>` : ""}</div></section>`;
}

export function listaFaq(faq) {
  if (!faq.length) return null;
  return faq.map((f) => `<details><summary>${esc(f.pergunta)}</summary>${paragrafos(f.resposta)}</details>`).join("");
}

export function rodapeContato({ blocos }) {
  const c = blocos.contato, r = blocos.redes;
  if (!c && !r) return null;
  const itens = [];
  if (c?.whatsapp) itens.push(`<li>WhatsApp<br />${esc(c.whatsapp)}</li>`);
  if (c?.email) itens.push(`<li><a href="mailto:${esc(c.email)}">${esc(c.email)}</a></li>`);
  if (c?.endereco) itens.push(`<li>${esc(c.endereco)}</li>`);
  for (const [k, rot] of [["instagram", "Instagram"], ["youtube", "YouTube"], ["linkedin", "LinkedIn"], ["site", "Site"]]) if (r?.[k]) itens.push(`<li><a href="${esc(r[k])}" target="_blank" rel="noopener">${rot}<span class="so-leitor"> (nova aba)</span></a></li>`);
  return itens.length ? `<ul>${itens.join("")}</ul>` : null;
}

// ---------------------------------------------------------------------------
// Página individual do estudo de caso
// ---------------------------------------------------------------------------
function graficoSvg(i, absoluto) {
  const pts = (i.serie ?? []).map((p) => ({ ...p, v: absoluto ? p.valor : p.indice })).filter((p) => p.v != null);
  if (pts.length < 2) return "";
  const W = 640, H = 260, L = 52, R = 16, T = 20, B = 36;
  const vs = pts.map((p) => p.v), min = Math.min(...vs), max = Math.max(...vs), folga = (max - min) * 0.2 || 1;
  const y0 = min - folga, y1 = max + folga;
  const x = (k) => L + (k * (W - L - R)) / (pts.length - 1), y = (v) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const iCorte = pts.findIndex((p) => p.fase === "depois");
  const linha = (de, ate) => pts.slice(de, ate).map((p, k) => `${k ? "L" : "M"}${x(de + k).toFixed(1)} ${y(p.v).toFixed(1)}`).join(" ");
  const xm = iCorte > 0 ? (x(iCorte - 1) + x(iCorte)) / 2 : null;
  const rot = (v) => absoluto ? fmtNum(v, i.unidade) : `${Math.round(v)}`;
  const grade = [0, 1, 2, 3].map((k) => { const v = y0 + ((y1 - y0) * k) / 3; return `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="g-grade"/><text x="${L - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" class="g-rotulo">${esc(rot(v))}</text>`; }).join("");
  const meses = pts.map((p, k) => `<text x="${x(k).toFixed(1)}" y="${H - 12}" text-anchor="middle" class="g-rotulo">${esc(p.mes.slice(5))}/${esc(p.mes.slice(2, 4))}</text>`).join("");
  return `<svg class="grafico-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(i.rotulo)}: evolução mensal ${absoluto ? "" : "(índice, média do período anterior = 100)"}">${grade}${meses}
    ${xm ? `<line x1="${xm.toFixed(1)}" x2="${xm.toFixed(1)}" y1="${T - 6}" y2="${H - B}" class="g-marco"/><text x="${(xm + 8).toFixed(1)}" y="${T + 4}" class="g-marco-txt">Entrada na mentoria</text>` : ""}
    <path d="${linha(0, iCorte > 0 ? iCorte : pts.length)}" class="g-antes"/>${iCorte > 0 ? `<path d="${linha(iCorte - 1, pts.length)}" class="g-depois"/>` : ""}</svg>`;
}

export function paginaCaso(c, midias) {
  const ind = c.indicadores;
  const absoluto = !!c.exibir?.valoresAbsolutos;
  const itens = ind?.itens ?? [];
  const kpis = itens.map((i) => `<div class="kpi"><span class="kpi-nome">${esc(i.rotulo)}</span><div class="kpi-valores">${i.antes != null ? `<span class="kpi-antes">${esc(fmtNum(i.antes, i.unidade))}</span><span class="kpi-depois">${esc(fmtNum(i.depois, i.unidade))}</span>` : `<span class="kpi-depois">${esc(variacaoTexto(i))}</span><span class="kpi-so-variacao">valores em reais não divulgados</span>`}</div>${i.antes != null ? `<span class="kpi-delta${melhorou(i) ? "" : " kpi-delta--neutro"}">${esc(variacaoTexto(i))}</span>` : ""}</div>`).join("");
  const graficos = c.exibir?.graficos ? itens.filter((i) => (i.serie ?? []).length > 1).map((i, k) => `<figure class="grafico" data-caso-grafico="${esc(i.chave)}"${k ? " hidden" : ""}>${graficoSvg(i, absoluto || i.unidade !== "reais")}<figcaption class="grafico-legenda">${esc(i.rotulo)} — antes (cinza) e depois (vermelho) da entrada.${absoluto || i.unidade !== "reais" ? "" : " Índice: média mensal do período anterior = 100."}</figcaption></figure>`).join("") : "";
  const chips = graficos ? itens.filter((i) => (i.serie ?? []).length > 1).map((i, k) => `<button type="button" class="chip" aria-pressed="${k === 0}" data-caso-chip="${esc(i.chave)}">${esc(i.rotulo)}</button>`).join("") : "";
  const fotos = (c.midias ?? []).map((id) => imagem(midias, id, { classe: "caso-foto" })).filter(Boolean);
  const linha = (c.linhaTempo ?? []).length ? `<ol class="caso-linha">${c.linhaTempo.map((m) => `<li><span>${esc(m.quando)}</span><p>${esc(m.texto)}</p></li>`).join("")}</ol>` : "";
  const bloco = (titulo, t) => (t ? `<section class="caso-bloco"><h2 class="titulo-m">${titulo}</h2>${paragrafos(t)}</section>` : "");
  return `<article class="caso-pagina">
  <header class="caso-topo largura"><p class="caso-seg">${esc([c.segmento, [c.cidade, c.uf].filter(Boolean).join("/")].filter(Boolean).join(" · "))}</p>
    <h1 class="titulo-xl">${esc(c.titulo)}</h1><p class="caso-empresa">${esc(c.empresa)}</p>${c.resumo ? `<p class="caso-resumo">${esc(c.resumo)}</p>` : ""}</header>
  ${fotos.length ? `<div class="caso-galeria largura">${fotos.join("")}</div>` : ""}
  ${ind ? `<section class="caso-numeros largura" aria-labelledby="caso-numeros-t"><h2 id="caso-numeros-t" class="titulo-m">Antes e depois</h2>
    <p class="caso-periodo">${esc(ind.periodoAntes?.rotulo)} <span aria-hidden="true">→</span><span class="so-leitor"> comparado com </span> ${esc(ind.periodoDepois?.rotulo)}</p>
    <div class="caso-kpis">${kpis}</div>
    ${graficos ? `<div class="grafico-controles" role="group" aria-label="Indicador do gráfico">${chips}</div>${graficos}` : ""}
    <p class="ressalva"><strong>Como comparamos:</strong> ${esc(ind.metodo)} <strong>Fonte:</strong> ${esc(ind.fonte)}. Gerado em ${esc(new Date(ind.geradoEm).toLocaleDateString("pt-BR"))}. Resultados individuais não são garantia de crescimento.</p></section>` : ""}
  <div class="caso-texto largura">${bloco("Contexto inicial", c.contexto)}${bloco("Desafios", c.desafios)}${bloco("Estratégias adotadas", c.estrategias)}${linha ? `<section class="caso-bloco"><h2 class="titulo-m">Linha do tempo</h2>${linha}</section>` : ""}</div>
  ${video(midias, c.videoId) ? `<div class="largura caso-video">${video(midias, c.videoId)}</div>` : ""}
</article>`;
}
