// Comportamento da landing pública. Sem dependências: só o que o HTML já declara.
// Nada aqui fala com a API do sistema nem lê dados de mentorados.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const reduzido = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
document.documentElement.classList.add("js");

/* ---------- Medição ANÔNIMA: contadores por dia/evento/origem no próprio servidor. Sem cookie, sem identificador de
   pessoa, sem dado de formulário. Os destinos dos CTAs (formulário externo/interno, Hotmart) já vêm do servidor. ---------- */
const MEDIDOS = new Set(["visualizacao_pagina", "visualizacao_caso", "clique_quero_crescer", "clique_entrar", "clique_hotmart", "reproducao_video"]);
const origemUtm = new URLSearchParams(location.search).get("utm_source") || undefined;
function registrar(nome, extra = {}) {
  document.dispatchEvent(new CustomEvent("crescer:evento", { detail: { nome, ...extra } }));
  if (!MEDIDOS.has(nome) || document.documentElement.dataset.siteModo === undefined) return;
  try {
    const corpo = JSON.stringify({ evento: nome, origem: origemUtm });
    if (!navigator.sendBeacon?.("/api/publico/site/eventos", new Blob([corpo], { type: "application/json" }))) {
      fetch("/api/publico/site/eventos", { method: "POST", headers: { "Content-Type": "application/json" }, body: corpo, keepalive: true }).catch(() => {});
    }
  } catch { /* medir nunca atrapalha a página */ }
}
registrar($("[data-pagina='caso']") ? "visualizacao_caso" : "visualizacao_pagina");
document.addEventListener("click", (e) => {
  const a = e.target.closest("[data-evento]");
  if (a) registrar(a.dataset.evento, { origem: a.dataset.origem || null });
});
$$("[data-ano]").forEach((n) => { n.textContent = String(new Date().getFullYear()); });

/* ---------- Página de estudo de caso: um gráfico por indicador ---------- */
$$("[data-caso-chip]").forEach((b) => b.addEventListener("click", () => {
  $$("[data-caso-chip]").forEach((o) => o.setAttribute("aria-pressed", String(o === b)));
  $$("[data-caso-grafico]").forEach((g) => { g.hidden = g.dataset.casoGrafico !== b.dataset.casoChip; });
}));

/* ---------- Navbar: estado rolado, menu móvel, seção atual ---------- */
const topo = $(".topo");
const botaoMenu = $(".nav-menu");
const menu = $("#menu-movel");
function fecharMenu(focar = false) {
  if (!menu || menu.hidden) return;
  menu.hidden = true;
  botaoMenu.setAttribute("aria-expanded", "false");
  botaoMenu.setAttribute("aria-label", "Abrir menu");
  if (focar) botaoMenu.focus();
}
botaoMenu?.addEventListener("click", () => {
  const abrir = menu.hidden;
  menu.hidden = !abrir;
  botaoMenu.setAttribute("aria-expanded", String(abrir));
  botaoMenu.setAttribute("aria-label", abrir ? "Fechar menu" : "Abrir menu");
  if (abrir) menu.querySelector("a")?.focus();
});
menu?.addEventListener("click", (e) => { if (e.target.closest("a")) fecharMenu(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") fecharMenu(true); });
matchMedia("(min-width: 1081px)").addEventListener("change", (m) => { if (m.matches) fecharMenu(); });

const fio = $(".fio-luz");
const marcos = [25, 50, 75, 100];
let ticando = false;
function aoRolar() {
  ticando = false;
  const y = scrollY;
  topo?.classList.toggle("rolado", y > 24);
  const total = document.documentElement.scrollHeight - innerHeight;
  const p = total > 0 ? Math.min(1, y / total) : 0;
  fio?.style.setProperty("--progresso", p.toFixed(4));
  while (marcos.length && p * 100 >= marcos[0] - 0.5) registrar("profundidade_rolagem", { percentual: marcos.shift() });
}
addEventListener("scroll", () => { if (!ticando) { ticando = true; requestAnimationFrame(aoRolar); } }, { passive: true });
aoRolar();

const linksNav = $$(".nav-links a");
const secoesNav = $$("main > section[id]");   // todas: fora das do menu, nenhum item fica marcado
if (linksNav.length && "IntersectionObserver" in window) {
  const io = new IntersectionObserver((entradas) => {
    for (const e of entradas) {
      if (!e.isIntersecting) continue;
      linksNav.forEach((a) => a.setAttribute("aria-current", String(a.getAttribute("href") === `#${e.target.id}`)));
    }
  }, { rootMargin: "-45% 0px -50% 0px" });
  secoesNav.forEach((s) => io.observe(s));
}

/* ---------- Visibilidade (gráficos, barras, contadores) ---------- */
function formatar(v, formato) {
  if (formato === "moeda") return `R$ ${Math.round(v).toLocaleString("pt-BR")}`;
  if (formato === "moeda2") return `R$ ${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (formato === "pct") return `${Math.round(v)}%`;
  if (formato === "mil") return `R$ ${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil`;
  if (formato === "pct1") return `${v.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
  return Math.round(v).toLocaleString("pt-BR");
}
function contar(el) {
  const alvo = Number(el.dataset.contar);
  const formato = el.dataset.formato;
  if (!Number.isFinite(alvo)) return;
  if (reduzido()) { el.textContent = formatar(alvo, formato); return; }
  const ini = performance.now(), dur = 1400;
  const passo = (t) => {
    const k = Math.min(1, (t - ini) / dur);
    const e = 1 - Math.pow(1 - k, 3);
    el.textContent = formatar(alvo * e, formato);
    if (k < 1) requestAnimationFrame(passo);
  };
  requestAnimationFrame(passo);
}
const observador = "IntersectionObserver" in window
  ? new IntersectionObserver((entradas, io) => {
    for (const e of entradas) {
      if (!e.isIntersecting) continue;
      e.target.classList.add("visivel");
      $$("[data-contar]", e.target).forEach(contar);
      if (e.target.matches("[data-contar]")) contar(e.target);
      io.unobserve(e.target);
    }
  }, { threshold: 0.25 })
  : null;
const observar = (el) => (observador ? observador.observe(el) : el.classList.add("visivel"));
$$(".tile, .passos, [data-revelar]").forEach(observar);

/* Brilho que segue o cursor nos blocos do bento (só com mouse). */
if (matchMedia("(hover: hover)").matches) {
  $$(".tile").forEach((t) => t.addEventListener("pointermove", (e) => {
    const r = t.getBoundingClientRect();
    t.style.setProperty("--mx", `${e.clientX - r.left}px`);
    t.style.setProperty("--my", `${e.clientY - r.top}px`);
  }));
}

/* ---------- Abas acessíveis (linha do tempo e estudos de caso) ---------- */
function abas(lista, aoAtivar) {
  const tabs = $$('[role="tab"]', lista);
  const ativar = (tab, focar) => {
    tabs.forEach((t) => {
      const sel = t === tab;
      t.setAttribute("aria-selected", String(sel));
      t.tabIndex = sel ? 0 : -1;
    });
    if (focar) tab.focus();
    aoAtivar(tab);
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => ativar(t, false));
    t.addEventListener("keydown", (e) => {
      const d = { ArrowRight: 1, ArrowLeft: -1, Home: -i, End: tabs.length - 1 - i }[e.key];
      if (d === undefined) return;
      e.preventDefault();
      ativar(tabs[(i + d + tabs.length) % tabs.length], true);
    });
  });
}
const lt = $("[data-linha-tempo]");
if (lt) {
  abas($(".lt-trilho", lt), (tab) => {
    $$(".lt-painel", lt).forEach((p) => { p.hidden = p.id !== tab.getAttribute("aria-controls"); });
  });
}

/* ---------- Crescer Stories: casos FICTÍCIOS de demonstração ---------- */
const CASOS = {
  a: {
    segmento: "Hamburgueria · iFood e entrega própria",
    titulo: "Mais pedidos com taxas sob controle",
    periodo: "6 meses antes e 6 meses depois da entrada (exemplo)",
    desafio: "Faturamento parado havia meses e taxas do canal consumindo a margem.",
    metodo: "Mesma fonte de dados nos dois períodos: relatório financeiro do canal.",
    series: {
      faturamento: [62, 60, 64, 61, 63, 62, 66, 71, 75, 79, 84, 88],
      taxas: [27, 27.5, 28, 27.8, 28.2, 28, 26.5, 25.4, 24.6, 23.9, 23.1, 22.8],
      despesas: [34, 35, 34.5, 35.2, 34.8, 35, 33.4, 32.1, 31.2, 30.4, 29.8, 29.1],
    },
  },
  b: {
    segmento: "Açaíteria · somente iFood",
    titulo: "Margem recuperada antes de crescer",
    periodo: "6 meses antes e 6 meses depois da entrada (exemplo)",
    desafio: "Vendas crescendo, mas o CMV e as promoções deixavam o mês no vermelho.",
    metodo: "Mesma fonte de dados nos dois períodos: DRE mensal da plataforma.",
    series: {
      faturamento: [41, 43, 42, 44, 45, 44, 45, 47, 50, 52, 53, 56],
      taxas: [25, 25.4, 26.1, 25.8, 26.5, 26.2, 25.1, 24.2, 23.8, 23.5, 23.1, 22.9],
      despesas: [41, 42.5, 41.8, 43, 42.2, 42.8, 39.5, 37.2, 35.9, 34.8, 34.1, 33.6],
    },
  },
};
const METRICAS = {
  faturamento: { nome: "Faturamento mensal", formato: "mil", menorMelhor: false, legenda: "Faturamento mensal em mil reais" },
  taxas: { nome: "Taxas do canal", formato: "pct1", menorMelhor: true, legenda: "Taxas do canal em % do faturamento" },
  despesas: { nome: "Despesas", formato: "pct1", menorMelhor: true, legenda: "Despesas em % do faturamento" },
};
const media = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const MESES = ["−6", "−5", "−4", "−3", "−2", "−1", "1", "2", "3", "4", "5", "6"];

const blocoCaso = $("[data-caso]");
if (blocoCaso) {
  let casoAtual = "a", metricaAtual = "faturamento";
  const svg = $(".grafico-svg", blocoCaso);
  const NS = "http://www.w3.org/2000/svg";
  const no = (tag, attrs, pai) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); pai?.appendChild(n); return n; };

  function desenhar(animar) {
    const caso = CASOS[casoAtual], m = METRICAS[metricaAtual], s = caso.series[metricaAtual];
    const W = 640, H = 300, L = 48, R = 16, T = 24, B = 40;
    const min = Math.min(...s), max = Math.max(...s), folga = (max - min) * 0.25 || 1;
    const y0 = min - folga, y1 = max + folga;
    const x = (i) => L + (i * (W - L - R)) / (s.length - 1);
    const y = (v) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
    svg.replaceChildren();
    const defs = no("defs", {}, svg);
    const g = no("linearGradient", { id: "g-area", x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    no("stop", { offset: 0, "stop-color": "#F42433", "stop-opacity": ".28" }, g);
    no("stop", { offset: 1, "stop-color": "#F42433", "stop-opacity": "0" }, g);
    for (let k = 0; k <= 3; k++) {
      const v = y0 + ((y1 - y0) * k) / 3, yy = y(v);
      no("line", { x1: L, x2: W - R, y1: yy, y2: yy, class: "g-grade" }, svg);
      no("text", { x: L - 10, y: yy + 4, "text-anchor": "end", class: "g-rotulo" }, svg).textContent = m.formato === "mil" ? Math.round(v) : `${Math.round(v)}%`;
    }
    MESES.forEach((r, i) => { no("text", { x: x(i), y: H - 14, "text-anchor": "middle", class: "g-rotulo" }, svg).textContent = r; });
    const xm = (x(5) + x(6)) / 2;
    no("line", { x1: xm, x2: xm, y1: T - 8, y2: H - B, class: "g-marco" }, svg);
    no("text", { x: xm + 8, y: T + 4, class: "g-marco-txt" }, svg).textContent = "Entrada na mentoria";
    const pts = s.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
    no("path", { d: `M${pts.slice(5).join(" L")} L${x(11)},${H - B} L${x(5)},${H - B} Z`, class: "g-area" }, svg);
    const antes = no("path", { d: `M${pts.slice(0, 6).join(" L")}`, class: "g-antes", pathLength: 100 }, svg);
    const depois = no("path", { d: `M${pts.slice(5).join(" L")}`, class: "g-depois", pathLength: 100 }, svg);
    no("circle", { cx: x(11), cy: y(s[11]), r: 5, class: "g-ponto" }, svg);
    if (animar && !reduzido()) {
      for (const [p, atraso] of [[antes, 0], [depois, 500]]) {
        p.style.strokeDasharray = "100"; p.style.strokeDashoffset = "100";
        p.getBoundingClientRect();
        p.style.transition = `stroke-dashoffset 1.1s cubic-bezier(.2,.7,.1,1) ${atraso}ms`;
        p.style.strokeDashoffset = "0";
      }
    }
    $(".grafico-legenda", blocoCaso).textContent = `${m.legenda}. Meses antes (cinza) e depois (vermelho) da entrada. Dados fictícios.`;
    const tabela = $("[data-grafico-tabela]", blocoCaso);
    tabela.innerHTML = `<caption>${m.nome}, ${caso.titulo} (dados fictícios)</caption><tr><th scope="col">Mês</th><th scope="col">Valor</th></tr>`
      + s.map((v, i) => `<tr><td>${MESES[i]}</td><td>${formatar(v, m.formato)}</td></tr>`).join("");
  }

  function kpis() {
    const caso = CASOS[casoAtual];
    const alvo = $("[data-kpis]", blocoCaso);
    alvo.innerHTML = Object.entries(METRICAS).map(([id, m]) => {
      const s = caso.series[id], a = media(s.slice(0, 6)), d = media(s.slice(6));
      const delta = m.formato === "mil" ? `${d >= a ? "+" : ""}${(((d - a) / a) * 100).toFixed(1).replace(".", ",")}%`
        : `${d - a <= 0 ? "−" : "+"}${Math.abs(d - a).toFixed(1).replace(".", ",")} p.p.`;
      return `<div class="kpi"><span class="kpi-nome">${m.nome} (média do período)</span>
        <div class="kpi-valores"><span class="kpi-antes">${formatar(a, m.formato)}</span>
        <span class="kpi-depois" data-contar="${d.toFixed(2)}" data-formato="${m.formato}">${formatar(d, m.formato)}</span></div>
        <span class="kpi-delta">${delta}</span></div>`;
    }).join("");
    if (alvo.classList.contains("visivel")) $$("[data-contar]", alvo).forEach(contar);
  }

  function preencher() {
    const caso = CASOS[casoAtual];
    $$("[data-campo]", blocoCaso).forEach((n) => { n.textContent = caso[n.dataset.campo]; });
    $("#caso-painel").setAttribute("aria-labelledby", `caso-tab-${casoAtual}`);
  }

  abas($(".caso-abas", blocoCaso), (tab) => { casoAtual = tab.dataset.casoId; preencher(); desenhar(true); kpis(); registrar("visualizacao_estudo_caso", { caso: casoAtual }); });
  $$("[data-metrica]", blocoCaso).forEach((b) => b.addEventListener("click", () => {
    metricaAtual = b.dataset.metrica;
    $$("[data-metrica]", blocoCaso).forEach((o) => o.setAttribute("aria-pressed", String(o === b)));
    desenhar(true);
  }));
  preencher(); desenhar(false); kpis();
  if (observador) {
    const io = new IntersectionObserver((ents) => {
      if (!ents.some((e) => e.isIntersecting)) return;
      desenhar(true);
      observar($("[data-kpis]", blocoCaso));
      io.disconnect();
    }, { threshold: 0.3 });
    io.observe($(".grafico", blocoCaso));
  } else $("[data-kpis]", blocoCaso).classList.add("visivel");
}

/* ---------- Metodologia: a luz percorre as quatro fases conforme a rolagem ---------- */
const metodo = $("[data-metodo]");
if (metodo) {
  const fases = $$(".fase", metodo);
  const nos = $$(".md-no", metodo);
  const orbita = $(".md-orbita-luz", metodo);
  const atual = $(".metodo-atual", metodo);
  let ativa = 0;
  const ativar = (n) => {
    if (n === ativa) return;
    ativa = n;
    fases.forEach((f) => f.classList.toggle("ativo", Number(f.dataset.fase) === n));
    nos.forEach((g) => { const k = Number(g.dataset.fase); g.classList.toggle("ativo", k === n); g.classList.toggle("passou", k < n); });
    orbita.style.setProperty("--arco", String(n * 25));
    $("[data-metodo-num]", metodo).textContent = String(n);
    $("[data-metodo-nome]", metodo).textContent = $("h3", fases[n - 1]).textContent;
    atual.classList.remove("troca"); void atual.offsetWidth; atual.classList.add("troca");
  };
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver((ents) => {
      for (const e of ents) if (e.isIntersecting) ativar(Number(e.target.dataset.fase));
    }, { rootMargin: "-42% 0px -42% 0px" });
    fases.forEach((f) => io.observe(f));
  }
  ativar(1);
}

/* ---------- Galeria de eventos ---------- */
const filme = $("[data-filme]");
if (filme) {
  const trilho = $(".filme-trilho", filme);
  const mover = (dir) => {
    const q = $(".quadro", trilho);
    trilho.scrollBy({ left: dir * ((q?.getBoundingClientRect().width ?? 300) + 16), behavior: reduzido() ? "auto" : "smooth" });
  };
  $("[data-filme-ant]", filme).addEventListener("click", () => mover(-1));
  $("[data-filme-prox]", filme).addEventListener("click", () => mover(1));
}

/* ---------- Vídeo sob demanda (só carrega no clique; nunca toca sozinho com som) ---------- */
$$("[data-video]").forEach((box) => {
  const src = box.dataset.videoSrc;
  const play = $("[data-video-play]", box);
  if (!src || !/^\/|^https:\/\//.test(src)) return;   // sem material: o botão segue desabilitado e diz por quê
  play.removeAttribute("aria-disabled");
  $(".so-leitor", play).textContent = "Assistir ao depoimento em vídeo";
  play.addEventListener("click", () => {
    const v = document.createElement("video");
    v.src = src; v.controls = true; v.playsInline = true; v.preload = "metadata";
    if (box.dataset.videoLegenda) {
      const t = document.createElement("track");
      Object.assign(t, { kind: "captions", srclang: "pt-BR", label: "Português", src: box.dataset.videoLegenda, default: true });
      v.appendChild(t);
    }
    box.replaceChildren(v);
    v.focus();
    v.play().catch(() => {});
    registrar("reproducao_video");
  }, { once: true });
});
