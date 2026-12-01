// Etiqueta imprimível da ficha de produção, com QR Code INTERNO (fichaQr.js): nome da ficha, natureza, QR e a instrução
// "abre só com login da loja". Nenhum custo, preço, margem, código de fornecedor ou dado pessoal na etiqueta.
import { escapeHtml as E } from "./utils.js";
import { urlDaFicha, svgQr } from "./fichaQr.js";

/** HTML da etiqueta (puro: testável sem DOM). Tamanhos: "p" 50×30 mm, "m" 70×50 mm (padrão), "g" 100×70 mm. */
export function htmlEtiqueta({ id, nome, natureza = null, unidade = null, origem = globalThis.location?.origin, tamanho = "m" }) {
  const url = urlDaFicha(id, origem);
  const t = ["p", "m", "g"].includes(tamanho) ? tamanho : "m";
  return `<div class="c2-etq c2-etq-${t}" role="img" aria-label="Etiqueta da ficha ${E(nome)}">
    <div class="c2-etq-qr">${svgQr(url)}</div>
    <div class="c2-etq-txt">
      <p class="c2-etq-nat">${natureza === "preparacao" ? "Preparação" : "Ficha de produção"}</p>
      <p class="c2-etq-nome">${E(nome)}</p>
      ${unidade ? `<p class="c2-etq-uni">${E(unidade)}</p>` : ""}
      <p class="c2-etq-dica">Aponte a câmera. Abre só com o login da loja.</p>
    </div>
  </div>`;
}

/** Abre a pré-visualização da etiqueta (sobreposição) com impressão. */
export function abrirEtiqueta({ id, nome, natureza = null, unidade = null }) {
  document.getElementById("c2-etq-modal")?.remove();
  const box = document.createElement("div");
  box.id = "c2-etq-modal";
  box.className = "c2-etq-modal";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-label", "Etiqueta com QR Code");
  const desenhar = (tamanho) => {
    const opc = (v, r) => `<option value="${v}" ${tamanho === v ? "selected" : ""}>${r}</option>`;
    box.innerHTML = `<div class="c2-etq-painel">
      <header class="c2-etq-cab"><h2 class="c2-h2">Etiqueta com QR Code</h2>
        <p class="c2-dado-sec">O QR leva só o endereço interno desta ficha. Quem ler precisa entrar com o login da loja; sem acesso, nada é mostrado.</p></header>
      <div class="c2-etq-area">${htmlEtiqueta({ id, nome, natureza, unidade, tamanho })}</div>
      <div class="c2-etq-acoes">
        <label class="c2-campo"><span>Tamanho</span><select data-etq-tamanho>${opc("p", "Pequena (50 × 30 mm)")}${opc("m", "Média (70 × 50 mm)")}${opc("g", "Grande (100 × 70 mm)")}</select></label>
        <button type="button" class="c2-btn" data-etq="imprimir">Imprimir etiqueta</button>
        <button type="button" class="c2-btn c2-btn-sec" data-etq="fechar">Fechar</button>
      </div></div>`;
  };
  desenhar("m");
  box.addEventListener("change", (ev) => { if (ev.target.matches("[data-etq-tamanho]")) desenhar(ev.target.value); });
  box.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-etq]");
    if (ev.target === box || b?.dataset.etq === "fechar") { box.remove(); return; }
    if (b?.dataset.etq === "imprimir") {
      document.body.classList.add("c2-imprimindo-etq");
      window.print();
      document.body.classList.remove("c2-imprimindo-etq");
    }
  });
  box.addEventListener("keydown", (ev) => { if (ev.key === "Escape") box.remove(); });
  document.body.appendChild(box);
  box.querySelector("[data-etq='imprimir']")?.focus();
}
