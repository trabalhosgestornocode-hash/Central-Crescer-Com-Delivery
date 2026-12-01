// NÚCLEO MENTORADOS — Modo Apresentação de Impacto.
//
// Palco 16:9 em tela cheia sobre o Painel. Os slides vêm do SNAPSHOT guardado da versão (nunca recalcula).
// Teclado: → / PageDown / Espaço avançam · ← / PageUp voltam · Home / End · N notas do mentor · F tela cheia ·
// I fontes e fórmulas · P exportar PDF · Esc fecha. As notas privadas só aparecem no painel do apresentador e
// nunca vão para o PDF.

import { escapeHtml as esc } from "./utils.js";
import { icon } from "./icons.js";
import { slides as montarSlides } from "./nucleoMentoradosViews.js";
import { ligarDicas } from "./nucleoMentoradosDicas.js";

let aberto = null;

/** Marcação de um slide no palco (usada pela apresentação e pela prévia do configurador). */
export function htmlSlide(s, i, total, empresa, versao, oculto = false) {
  return `<section class="ap-slide" data-slide="${esc(s.id)}" aria-roledescription="slide" aria-label="${i + 1} de ${total}: ${esc(s.titulo)}"${oculto ? " hidden" : ""}>${s.html}
        <footer class="ap-rodape"><span>${esc(empresa ?? "")}</span><span>Crescer com Delivery · ${esc(versao)}</span><span class="nm-num">${i + 1}/${total}</span></footer></section>`;
}

const POR_PAGINA_ANEXO = 6;

/** Páginas "Fontes e fórmulas" (só para impressão): uma entrada por slide que tem fonte. Devolve os nós inseridos. */
export function montarAnexoFontes(raiz, lista, apresentacao) {
  const entradas = [...raiz.querySelectorAll(".ap-slide")].map((s, i) => ({ n: i + 1, titulo: lista[i]?.titulo ?? "", texto: s.querySelector(".ap-fonte > p")?.textContent.trim() ?? "" })).filter((e) => e.texto);
  if (!entradas.length) return [];
  const paginas = Math.ceil(entradas.length / POR_PAGINA_ANEXO);
  const palco = raiz.querySelector(".ap-palco");
  const nome = apresentacao.snapshot?.empresa?.nome ?? "";
  const nos = [];
  for (let p = 0; p < paginas; p++) {
    const grupo = entradas.slice(p * POR_PAGINA_ANEXO, (p + 1) * POR_PAGINA_ANEXO);
    const sec = document.createElement("section");
    sec.className = "ap-slide ap-slide--fontes";
    sec.setAttribute("aria-label", `Fontes e fórmulas ${p + 1} de ${paginas}`);
    sec.innerHTML = `<header class="ap-cab"><p class="ap-sobre">Anexo</p><h2 class="ap-h2">Fontes e fórmulas</h2><p class="ap-resposta">De onde vêm os números de cada slide e como cada indicador é calculado.</p></header>
      <div class="ap-fontes__grade">${grupo.map((e) => `<article><h3>Slide ${e.n} · ${esc(e.titulo)}</h3><p>${esc(e.texto)}</p></article>`).join("")}</div>
      <footer class="ap-rodape"><span>${esc(nome)}</span><span>Crescer com Delivery · v${esc(apresentacao.versao)}</span><span class="nm-num">Anexo ${p + 1}/${paginas}</span></footer>`;
    palco.appendChild(sec);
    nos.push(sec);
  }
  return nos;
}

/**
 * @param {{apresentacao: object, aoExportar?: (id: string) => Promise<void>, imprimir?: boolean}} p
 */
export function abrirApresentacao({ apresentacao, aoExportar, imprimir = false, slideInicial = 1, aoMudarSlide = null, aoFechar = null }) {
  fecharApresentacao();
  const lista = montarSlides(apresentacao.snapshot, apresentacao.configuracao ?? {});
  if (!lista.length) return;
  const anterior = document.activeElement;
  const raiz = document.createElement("div");
  raiz.className = "ap";
  raiz.setAttribute("role", "dialog");
  raiz.setAttribute("aria-modal", "true");
  raiz.setAttribute("aria-label", `Apresentação: ${apresentacao.titulo} (versão ${apresentacao.versao})`);
  raiz.innerHTML = `
    <div class="ap-palco-wrap"><div class="ap-palco">
      ${lista.map((s, i) => htmlSlide(s, i, lista.length, apresentacao.snapshot.empresa?.nome, `v${apresentacao.versao}`, i > 0)).join("")}
    </div></div>
    <aside class="ap-notas" hidden aria-label="Notas do mentor (privadas)"><h2>Notas do mentor <span>privadas · não vão para o PDF</span></h2><div class="ap-notas__txt"></div></aside>
    <div class="ap-barra" role="toolbar" aria-label="Controles da apresentação">
      <button type="button" data-ap="anterior" aria-label="Slide anterior (←)">${icon("chevron-left", { size: 18 })}</button>
      <span class="ap-contador nm-num" aria-live="polite"></span>
      <button type="button" data-ap="proximo" aria-label="Próximo slide (→)">${icon("chevron-right", { size: 18 })}</button>
      <span class="ap-sep"></span>
      <button type="button" data-ap="notas" aria-pressed="false" title="Notas (N)">Notas</button>
      <button type="button" data-ap="tela" title="Tela cheia (F)">${icon("maximize", { size: 16 })}<span class="nm-sr">Tela cheia</span></button>
      <button type="button" data-ap="pdf" title="Exportar PDF (P)">PDF</button>
      <button type="button" data-ap="fechar" title="Fechar (Esc)">${icon("x", { size: 18 })}<span class="nm-sr">Fechar</span></button>
    </div>`;
  document.body.appendChild(raiz);
  document.body.classList.add("ap-aberta");
  const secoes = [...raiz.querySelectorAll(".ap-slide")];
  let atual = 0;
  const contador = raiz.querySelector(".ap-contador");
  const notasTxt = raiz.querySelector(".ap-notas__txt");
  const ir = (n) => {
    atual = Math.max(0, Math.min(lista.length - 1, n));
    secoes.forEach((s, i) => { s.hidden = i !== atual; });
    contador.textContent = `${atual + 1} / ${lista.length} · ${lista[atual].titulo}`;
    notasTxt.innerHTML = lista[atual].notas ? esc(lista[atual].notas).replace(/\n/g, "<br>") : '<p class="nm-muted">Sem notas para este slide.</p>';
    raiz.querySelector('[data-ap="anterior"]').disabled = atual === 0;
    raiz.querySelector('[data-ap="proximo"]').disabled = atual === lista.length - 1;
    aoMudarSlide?.(atual + 1);
  };
  const alternarNotas = () => {
    const n = raiz.querySelector(".ap-notas"); n.hidden = !n.hidden;
    raiz.querySelector('[data-ap="notas"]').setAttribute("aria-pressed", String(!n.hidden));
  };
  const telaCheia = () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else raiz.requestFullscreen?.().catch(() => {});
  };
  const pdf = async () => {
    document.body.classList.add("ap-imprimindo");
    secoes.forEach((s) => { s.hidden = false; });
    // No PDF, fontes e fórmulas saem em páginas de anexo ao final (o leitor não tem como clicar e, dentro do slide,
    // o texto longo disputaria espaço com o corpo).
    const anexo = montarAnexoFontes(raiz, lista, apresentacao);
    try { await aoExportar?.(apresentacao.id); } catch { /* registro de auditoria não bloqueia a exportação */ }
    window.print();
    anexo.forEach((n) => n.remove());
    document.body.classList.remove("ap-imprimindo");
    ir(atual);
  };
  const tecla = (e) => {
    if (e.target.closest?.("input, textarea, select")) return;
    const k = e.key;
    if (["ArrowRight", "PageDown", " "].includes(k)) { e.preventDefault(); ir(atual + 1); }
    else if (["ArrowLeft", "PageUp"].includes(k)) { e.preventDefault(); ir(atual - 1); }
    else if (k === "Home") { e.preventDefault(); ir(0); }
    else if (k === "End") { e.preventDefault(); ir(lista.length - 1); }
    else if (k === "n" || k === "N") alternarNotas();
    else if (k === "f" || k === "F") telaCheia();
    else if (k === "p" || k === "P") { e.preventDefault(); pdf(); }
    else if (k === "i" || k === "I") { const d = secoes[atual].querySelector(".ap-fonte"); if (d) d.open = !d.open; }
    else if (k === "Escape" && !document.fullscreenElement) fecharApresentacao();
  };
  raiz.addEventListener("click", (e) => {
    const b = e.target.closest("[data-ap]"); if (!b) return;
    ({ anterior: () => ir(atual - 1), proximo: () => ir(atual + 1), notas: alternarNotas, tela: telaCheia, pdf, fechar: fecharApresentacao })[b.dataset.ap]?.();
  });
  document.addEventListener("keydown", tecla);
  const desligarDicas = ligarDicas(raiz);
  aberto = { raiz, tecla, anterior, desligarDicas, aoFechar };
  ir(Math.max(0, Math.min(lista.length - 1, (slideInicial || 1) - 1)));
  raiz.querySelector('[data-ap="proximo"]').focus();
  if (imprimir) setTimeout(pdf, 50);
}

export function fecharApresentacao() {
  if (!aberto) return;
  const { raiz, tecla, anterior, desligarDicas, aoFechar } = aberto;
  aberto = null;
  document.removeEventListener("keydown", tecla);
  desligarDicas?.();
  if (document.fullscreenElement) document.exitFullscreen?.().catch?.(() => {});
  raiz.remove();
  document.body.classList.remove("ap-aberta", "ap-imprimindo");
  anterior?.focus?.();
  aoFechar?.();
}
