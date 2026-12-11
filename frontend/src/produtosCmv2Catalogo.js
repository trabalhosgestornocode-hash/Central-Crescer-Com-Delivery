// Produtos / CMV — nomes de canal e categoria, tarifas do buffet e a análise "para onde vai o preço".
// Só apresentação: os números vêm do motor no backend (GET /produtos/cmv/catalogo e /fichas/:id/simular).
// O que não é conhecido aparece como "—" ou com o motivo; nunca como zero.
import { escapeHtml } from "./utils.js";
import { moeda, pct } from "./produtosCmv2Modelo.js";

const E = escapeHtml;
export const CANAL = { balcao: "Balcão", ifood: "iFood", app: "App próprio", uber: "Uber Eats", outro: "Outro", sem_canal: "Sem canal" };
export const CATEGORIA = { japonesa: "Japonesa", confeitaria: "Confeitaria", hamburgueria: "Hamburgueria", gelateria: "Gelateria", sobremesa: "Sobremesa", bebida: "Bebida", sanduiche: "Sanduíche", salada: "Salada", adicional: "Adicional", chips: "Snack", submontagem: "Preparação", outro: "Outros" };
export const categoriaDe = (tipo) => CATEGORIA[tipo] ?? (tipo ? tipo.charAt(0).toUpperCase() + tipo.slice(1) : "Outros");
/** "15cm" → "15 cm"; valores genéricos (único, salada) não são variação. */
export const variacaoDe = (t) => (!t || ["unico", "único", "salada", "padrao", "padrão"].includes(String(t).toLowerCase()) ? null : String(t).replace(/(\d)(cm|ml|g|kg|l)\b/i, "$1 $2"));

// Ilustrações por categoria (traço fino): estado vazio da foto, nunca uma foto inventada do produto.
const TRACO = 'fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"';
const ILUSTRA = {
  bebida: `<path d="M17 14h22l-3 30a3 3 0 0 1-3 3H23a3 3 0 0 1-3-3z"/><path d="M18 22h20"/><path d="M30 14l4-8h5"/>`,
  sobremesa: `<path d="M10 40l36-14v14z"/><path d="M10 40h36"/><path d="M10 33l36-14"/><circle cx="40" cy="15" r="3"/>`,
  sanduiche: `<path d="M9 26c0-8 8-13 19-13s19 5 19 13z"/><path d="M8 31c4 3 8-3 12 0s8-3 12 0 8-3 12 0"/><path d="M10 37h36v3a4 4 0 0 1-4 4H14a4 4 0 0 1-4-4z"/>`,
  salada: `<path d="M8 28h40a20 20 0 0 1-40 0z"/><path d="M20 28c-1-7 4-12 9-12M30 28c0-6 5-10 10-9M24 22c3-2 4-7 2-10"/>`,
  submontagem: `<path d="M12 22h32v16a6 6 0 0 1-6 6H18a6 6 0 0 1-6-6z"/><path d="M8 22h40M22 16c0-3 2-3 2-6M30 16c0-3 2-3 2-6"/>`,
  adicional: `<path d="M12 27h32l-3.5 14a4 4 0 0 1-3.9 3H19.4a4 4 0 0 1-3.9-3z"/><path d="M18 21c2.5-4 6-6 10-6s7.5 2 10 6"/><path d="M24 33h8"/>`,
  outro: `<circle cx="28" cy="30" r="15"/><circle cx="28" cy="30" r="9"/><path d="M8 14v10a3 3 0 0 0 6 0V14M11 24v20M48 14c-4 0-5 5-5 10h5v20"/>`,
};
export const ilustracao = (tipo) => `<svg viewBox="0 0 56 56" aria-hidden="true" ${TRACO}>${ILUSTRA[tipo] ?? ILUSTRA[{ chips: "adicional", confeitaria: "sobremesa", gelateria: "sobremesa", hamburgueria: "sanduiche" }[tipo] ?? "outro"]}</svg>`;

/** Rentabilidade por quilo em cada tarifa do buffet. Só para ficha vendida por peso (sem preço unitário) com custo confiável. */
export function tarifasBuffet(ci) {
  const b = ci?.buffet;
  if (!b || ci.principal || b.custo_kg == null || !(Number(b.custo_kg) >= 0)) return [];
  return b.faixas.filter((f) => f.preco_kg > 0).map((f) => ({ rotulo: f.rotulo, preco_kg: f.preco_kg, cmv_pct: (b.custo_kg / f.preco_kg) * 100, margem_kg: f.preco_kg - b.custo_kg, margem_pct: (1 - b.custo_kg / f.preco_kg) * 100 }));
}
export function htmlTarifasBuffet(ci) {
  const l = tarifasBuffet(ci);
  if (!l.length) return "";
  const kg = ci.buffet.custo_kg;
  return `<table class="c2-bf-mini"><caption>Buffet · custo ${moeda(kg)}/kg · ${moeda(kg / 1000)}/g</caption>
    <thead><tr><th scope="col">Tarifa por kg</th><th scope="col">CMV</th><th scope="col">Margem/kg</th><th scope="col">Margem</th></tr></thead>
    <tbody>${l.map((t) => `<tr><th scope="row">${E(t.rotulo)} <small>${moeda(t.preco_kg)}</small></th><td>${pct(t.cmv_pct, 1)}</td><td class="${t.margem_kg < 0 ? "c2-neg" : ""}">${moeda(t.margem_kg)}</td><td>${pct(t.margem_pct, 1)}</td></tr>`).join("")}</tbody></table>`;
}

/**
 * Para onde vai cada real do preço (um canal). `c` = resultado de simularPreco; `embalagem` = custo das embalagens
 * da ficha (null = não separado). Não é lucro: despesas fixas não entram.
 */
export function htmlAnalise(c, { embalagem = null, simulado = false } = {}) {
  if (!c?.disponivel || !(c.preco > 0)) return `<p class="c2-aviso">${E(c?.motivo ?? "Informe ou simule um preço para ver a distribuição.")}</p>`;
  const P = c.preco; const cp = c.componentes_pct ?? {};
  const emb = embalagem != null && embalagem > 0 && embalagem <= c.custo ? embalagem : null;
  const conf = c.condicao_configurada;
  const partes = [
    { k: "ing", rot: emb != null ? "Ingredientes" : "Ingredientes e embalagens", v: emb != null ? c.custo - emb : c.custo },
    ...(emb != null ? [{ k: "emb", rot: "Embalagens", v: emb }] : []),
    ...(conf ? [
      { k: "canal", rot: "Taxas do canal", v: P * ((cp.comissao ?? 0) + (cp.taxas ?? 0) + (cp.promocao ?? 0)) },
      { k: "trib", rot: "Tributos", v: P * (cp.tributos ?? 0) },
      { k: "outras", rot: "Outras despesas variáveis", v: P * (cp.outras ?? 0) + (c.deducoes_fixas ?? 0) },
    ].filter((x) => x.v > 0.004) : []),
  ];
  const sobra = conf ? c.margem_contribuicao : c.margem_bruta;
  const rotSobra = conf ? "Margem de contribuição" : "Margem bruta";
  const base = Math.max(P, partes.reduce((s, x) => s + x.v, 0));
  const seg = (x) => `<span class="c2-dist-seg c2-dist-${x.k}" style="flex:${Math.max(0.001, x.v / base)}" title="${E(`${x.rot}: ${moeda(x.v)}`)}"></span>`;
  return `<div class="c2-analise">
    <div class="c2-analise-topo"><p class="c2-analise-preco"><small>${simulado ? "Preço simulado" : "Preço de venda"}</small><strong>${moeda(P)}</strong></p>
      <p class="c2-analise-res ${sobra < 0 ? "c2-neg" : ""}"><small>${rotSobra}</small><strong>${moeda(sobra)}</strong><span>${pct((sobra / P) * 100, 1)} do preço</span></p>
      <p class="c2-analise-res"><small>CMV</small><strong>${pct(c.cmv_pct, 1)}</strong><span>custo ${moeda(c.custo)}</span></p></div>
    <div class="c2-dist" role="img" aria-label="${E([...partes.map((x) => `${x.rot} ${moeda(x.v)}`), `${rotSobra} ${moeda(sobra)}`].join(", "))}">
      ${partes.map(seg).join("")}${sobra > 0 ? `<span class="c2-dist-seg c2-dist-sobra" style="flex:${sobra / base}"></span>` : ""}</div>
    <ul class="c2-dist-leg">${partes.map((x) => `<li><span class="c2-ponto c2-dist-${x.k}"></span><span>${E(x.rot)}</span><span class="c2-num">${moeda(x.v)}</span><span class="c2-num c2-dado-sec">${pct((x.v / P) * 100, 1)}</span></li>`).join("")}
      <li class="c2-dist-total ${sobra < 0 ? "c2-neg" : ""}"><span class="c2-ponto c2-dist-sobra"></span><span>${rotSobra}</span><span class="c2-num">${moeda(sobra)}</span><span class="c2-num">${pct((sobra / P) * 100, 1)}</span></li></ul>
    ${conf ? "" : `<p class="c2-nota">Taxas e tributos deste canal não estão configurados: o que sobra é a margem bruta, não a de contribuição.</p>`}
    ${sobra < 0 ? `<p class="c2-aviso">Neste preço, cada venda não cobre o custo e as despesas variáveis do canal.</p>` : ""}
  </div>`;
}
