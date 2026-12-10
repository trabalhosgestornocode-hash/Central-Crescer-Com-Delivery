// Produtos / CMV 2.0 — catálogo visual (cards e lista), análise de rentabilidade e gráficos da visão geral.
// Só apresentação: os números vêm do motor no backend (GET /produtos/cmv/catalogo e /fichas/:id/simular).
// O que não é conhecido aparece como "—" ou com o motivo; nunca como zero.
import { escapeHtml } from "./utils.js";
import { SITUACAO, moeda, numero, pct, unidadeRend } from "./produtosCmv2Modelo.js";

const E = escapeHtml;
export const CANAL = { balcao: "Balcão", ifood: "iFood", app: "App próprio", uber: "Uber Eats", outro: "Outro", sem_canal: "Sem canal" };
export const CATEGORIA = { japonesa: "Japonesa", confeitaria: "Confeitaria", hamburgueria: "Hamburgueria", gelateria: "Gelateria", sobremesa: "Sobremesa", bebida: "Bebida", sanduiche: "Sanduíche", salada: "Salada", adicional: "Adicional", chips: "Snack", submontagem: "Preparação", outro: "Outros" };
// Ordem de exibição por categoria: o cardápio principal primeiro, complementos por último.
export const ORDEM_CATEGORIA = ["japonesa", "hamburgueria", "sanduiche", "salada", "confeitaria", "gelateria", "outro", "sobremesa", "bebida", "chips", "adicional", "submontagem"];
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

const chip = (situacao) => { const s = SITUACAO[situacao] ?? SITUACAO.rascunho; return `<span class="c2-chip c2-${s.tom}">${E(s.rotulo)}</span>`; };
// produto final custeado por peso/volume: o custo é por kg (ou l), não por unidade
const porPeso = (ci) => (["g", "kg", "ml", "l"].includes(ci?.unidade_rendimento) ? { unidade: unidadeRend(ci.unidade_rendimento, 1) } : {});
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

const acimaMeta = (c, meta) => meta != null && c?.cmv_pct != null && c.cmv_pct > meta;

/** Indicadores do topo do catálogo (só valores calculáveis; média simples identificada como tal). */
export function htmlIndicadores(ind, { meta, acima }) {
  const cel = (rot, val, sub, cls = "") => `<div class="${cls}"><dt>${rot}</dt><dd>${val}</dd><small>${sub}</small></div>`;
  return `<dl class="c2-kpis" aria-label="Indicadores do catálogo">
    ${cel("Produtos", ind.produtos, `${ind.preparacoes} ${ind.preparacoes === 1 ? "preparação" : "preparações"} à parte`)}
    ${cel("Fichas completas", ind.completas, ind.produtos ? `${pct((ind.completas / ind.produtos) * 100, 0)} dos produtos` : "—")}
    ${cel("Com pendência", ind.incompletas, ind.incompletas ? "precisam de correção" : "nenhuma", ind.incompletas ? "c2-kpi-alerta" : "")}
    ${cel("Com preço", ind.com_preco, ind.com_preco ? `de ${ind.produtos} produtos` : "nenhum preço cadastrado")}
    ${cel("CMV médio", ind.cmv_medio_simples != null ? pct(ind.cmv_medio_simples, 1) : "—", ind.cmv_medio_simples != null ? `média simples de ${ind.cmv_medio_amostra} produto${ind.cmv_medio_amostra === 1 ? "" : "s"}, sem peso de vendas` : "exige custo confiável e preço")}
    ${cel("Revisar margem", meta != null || ind.margem_negativa ? acima + ind.margem_negativa : "—", meta != null ? `CMV acima de ${pct(meta, 0)}${ind.margem_negativa ? ` ou margem negativa` : ""}` : ind.margem_negativa ? "margem de contribuição negativa" : "defina a meta de CMV abaixo", (acima || ind.margem_negativa) ? "c2-kpi-alerta" : "")}
  </dl>`;
}

/** Card de um produto (stretched link: o nome é o botão; o card inteiro é clicável). */
export function htmlCard(p, ci, { meta, controles = "" }) {
  const tipo = ci?.tipo ?? p.tipo; const prep = tipo === "submontagem";
  const variacao = variacaoDe(ci?.tamanho);
  const c = ci?.principal ?? null;
  const cust = ci?.custo;
  const foto = ci?.imagem_url;
  const pend = ci ? ci.pendencias : p.pendencias.filter((x) => x.codigo !== "sem_preco_venda").length;
  const valores = !!ci;
  return `<li><article class="c2-card c2-est-${ci?.disponibilidade ?? "ativo"} ${pend ? "c2-card-pend" : ""} ${acimaMeta(c, meta) ? "c2-card-meta" : ""}">${controles}
    <div class="c2-card-foto c2-cat-${E(tipo)}">${foto ? `<img src="${E(foto)}" alt="" loading="lazy" />` : ilustracao(tipo)}</div>
    <div class="c2-card-corpo">
      <p class="c2-card-cat">${E(categoriaDe(tipo))}${variacao ? ` <span>${E(variacao)}</span>` : ""}${ci?.revenda ? " <span>Revenda</span>" : ""}</p>
      <h3 class="c2-card-nome"><button class="c2-card-link" data-acao="abrir-ficha" data-id="${E(p.id)}">${E(p.nome)}</button></h3>
      <p class="c2-card-status">${chip(p.situacao)}${pend ? `<span class="c2-card-npend">${pend} pendência${pend === 1 ? "" : "s"}</span>` : ""}</p>
      ${!valores ? "" : prep ? `
      <div class="c2-card-preco"><small>Custo por ${E(unidadeRend(ci.unidade_rendimento, 1))}</small><strong>${cust != null ? moeda(cust) : "Indisponível"}</strong></div>
      <dl class="c2-card-num"><div><dt>Lote</dt><dd>${ci.custo_lote != null ? moeda(ci.custo_lote) : "—"}</dd></div><div><dt>Rende</dt><dd>${numero(ci.rendimento, 3)} ${E(unidadeRend(ci.unidade_rendimento, ci.rendimento))}</dd></div></dl>` : `
      <div class="c2-card-preco"><small>${c ? `Preço · ${E(CANAL[c.canal] ?? c.canal)}` : "Preço de venda"}</small><strong class="${c ? "" : "c2-card-sem"}">${c ? moeda(c.preco) : "Sem preço"}</strong></div>
      <dl class="c2-card-num">
        <div><dt>Custo</dt><dd>${cust != null ? moeda(cust) : "Indisponível"}</dd></div>
        <div class="${acimaMeta(c, meta) ? "c2-num-alerta" : ""}"><dt>CMV</dt><dd>${c?.cmv_pct != null ? pct(c.cmv_pct, 1) : "—"}</dd></div>
        <div><dt>Margem bruta</dt><dd>${c?.margem_bruta != null ? moeda(c.margem_bruta) : "—"}</dd></div>
        <div class="${c?.margem_contribuicao < 0 ? "c2-num-alerta" : ""}"><dt>Contribuição</dt><dd>${c?.margem_contribuicao != null ? moeda(c.margem_contribuicao) : "—"}</dd></div>
      </dl>`}
    </div></article></li>`;
}

/**
 * Card da vitrine do Modo Gestão: a foto e o preço vêm primeiro; CMV em destaque ao lado do preço; custo, margem bruta e
 * contribuição numa linha secundária. Selo de homologação sobre a foto. Valor desconhecido = "—", nunca zero.
 */
export function htmlCardGestao(p, ci, { meta, controles = "" }) {
  const tipo = ci?.tipo ?? p.tipo; const variacao = variacaoDe(ci?.tamanho);
  const c = ci?.principal ?? null; const cust = ci?.custo; const foto = ci?.imagem_url;
  const pend = ci ? ci.pendencias : p.pendencias.filter((x) => x.codigo !== "sem_preco_venda").length;
  const alerta = acimaMeta(c, meta); const neg = c?.margem_contribuicao != null && c.margem_contribuicao < 0;
  const s = SITUACAO[p.situacao] ?? SITUACAO.rascunho;
  // Pendência vem antes do selo: uma ficha homologada que perdeu um custo nunca aparece só como "Homologada".
  // Homologação é um estado à parte da situação técnica: ficha homologada com custo pendente mostra os dois.
  const homologada = ci?.homologacao === "homologada";
  const check = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>`;
  const selo = pend && homologada ? `<span class="c2-selo c2-selo-ok" title="Receita homologada">${check}Homologada · ${pend} pendência${pend === 1 ? "" : "s"}</span>`
    : pend ? `<span class="c2-selo ${p.situacao === "inconsistente" ? "c2-selo-bad" : "c2-selo-pend"}">${pend} pendência${pend === 1 ? "" : "s"}</span>`
    : homologada || p.situacao === "homologada" ? `<span class="c2-selo c2-selo-ok" title="Custo oficial aprovado pela empresa"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>Homologada</span>`
      : `<span class="c2-selo c2-selo-${s.tom}">${E(s.rotulo)}</span>`;
  return `<li><article class="c2-card c2-vitrine c2-est-${ci?.disponibilidade ?? "ativo"} ${pend ? "c2-card-pend" : ""} ${alerta || neg ? "c2-card-meta" : ""}">${controles}
    <div class="c2-card-foto c2-cat-${E(tipo)}">${foto ? `<img src="${E(foto)}" alt="" loading="lazy" />` : ilustracao(tipo)}${selo}</div>
    <div class="c2-card-corpo">
      <p class="c2-card-cat">${E(categoriaDe(tipo))}${variacao ? ` · <span>${E(variacao)}</span>` : ""}${ci?.revenda ? " · <span>Revenda</span>" : ""}</p>
      <h3 class="c2-card-nome"><button class="c2-card-link" data-acao="abrir-ficha" data-id="${E(p.id)}">${E(p.nome)}</button></h3>
      ${tarifasBuffet(ci).length ? htmlTarifasBuffet(ci) : `<div class="c2-vit-preco">
        <p><strong class="${c ? "" : "c2-card-sem"}">${c ? moeda(c.preco) : "Sem preço"}</strong>${c ? `<small>${E(CANAL[c.canal] ?? c.canal)}</small>` : ""}</p>
        <span class="c2-vit-cmv ${alerta ? "c2-vit-cmv-alerta" : ""}" title="CMV: custo ÷ preço"><small>CMV</small>${c?.cmv_pct != null ? pct(c.cmv_pct, 1) : "—"}</span>
      </div>
      <dl class="c2-vit-num">
        <div><dt>Custo</dt><dd>${cust != null ? moeda(cust, porPeso(ci)) : "—"}</dd></div>
        <div><dt>M. bruta</dt><dd>${c?.margem_bruta != null ? moeda(c.margem_bruta) : "—"}</dd></div>
        <div class="${neg ? "c2-num-alerta" : ""}"><dt>Contribuição</dt><dd>${c?.margem_contribuicao != null ? moeda(c.margem_contribuicao) : "—"}</dd></div>
      </dl>`}
    </div></article></li>`;
}

/** Linha da lista (tabela) — mesmas informações do card, em colunas. */
export function htmlLinhaTabela(p, ci, { meta, comPreco = true, controles = "" }) {
  const tipo = ci?.tipo ?? p.tipo; const prep = tipo === "submontagem"; const c = ci?.principal ?? null;
  const pend = ci ? ci.pendencias : p.pendencias.filter((x) => x.codigo !== "sem_preco_venda").length;
  const variacao = variacaoDe(ci?.tamanho);
  return `<tr class="c2-est-${ci?.disponibilidade ?? "ativo"}"><th scope="row"><span class="c2-lin"><span class="c2-lin-foto c2-cat-${E(tipo)}">${ci?.imagem_url ? `<img src="${E(ci.imagem_url)}" alt="" loading="lazy" />` : ilustracao(tipo)}</span>
      <span class="c2-lin-txt"><button class="c2-link c2-lin-nome" data-acao="abrir-ficha" data-id="${E(p.id)}">${E(p.nome)}</button><small>${E(categoriaDe(tipo))}${variacao ? ` · ${E(variacao)}` : ""}</small></span>${controles ? `<span class="c2-lin-ctl">${controles}</span>` : ""}</span></th>
    <td data-rotulo="Situação">${chip(p.situacao)}${pend ? ` <span class="c2-card-npend">${pend}</span>` : ""}</td>
    ${ci ? `<td data-rotulo="${prep ? "Custo por unidade" : "Custo"}" class="c2-num">${ci.custo != null ? moeda(ci.custo, prep ? { unidade: unidadeRend(ci.unidade_rendimento, 1) } : porPeso(ci)) : '<span class="c2-dado-sec">indisponível</span>'}</td>
    <td data-rotulo="${prep ? "Rendimento" : "Preço"}" class="c2-num">${prep ? `${numero(ci.rendimento, 3)} ${E(unidadeRend(ci.unidade_rendimento, ci.rendimento))}` : c ? `${moeda(c.preco)} <small>${E(CANAL[c.canal] ?? c.canal)}</small>` : '<span class="c2-dado-sec">sem preço</span>'}</td>
    ${!prep && comPreco && tarifasBuffet(ci).length ? `<td data-rotulo="Buffet" colspan="3" class="c2-bf-cel">${htmlTarifasBuffet(ci)}</td>` : prep || !comPreco ? "" : `<td data-rotulo="CMV" class="c2-num ${acimaMeta(c, meta) ? "c2-neg" : ""}">${c?.cmv_pct != null ? pct(c.cmv_pct, 1) : "—"}</td>
    <td data-rotulo="Margem bruta" class="c2-num">${c?.margem_bruta != null ? moeda(c.margem_bruta) : "—"}</td>
    <td data-rotulo="Contribuição" class="c2-num ${c?.margem_contribuicao < 0 ? "c2-neg" : ""}">${c?.margem_contribuicao != null ? moeda(c.margem_contribuicao) : "—"}</td>`}` : ""}</tr>`;
}

export function cabecalhoTabela(prep, comValores, comPreco = true) {
  return `<thead><tr><th scope="col">${prep ? "Preparação" : "Produto"}</th><th scope="col">Situação</th>${comValores ? (prep ? `<th scope="col" class="c2-num">Custo por unidade</th><th scope="col" class="c2-num">Rendimento</th>` : `<th scope="col" class="c2-num">Custo</th><th scope="col" class="c2-num">Preço</th>${comPreco ? `<th scope="col" class="c2-num">CMV</th><th scope="col" class="c2-num">Margem bruta</th><th scope="col" class="c2-num">Contribuição</th>` : ""}`) : ""}</tr></thead>`;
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

/** Barras horizontais simples (rótulo, valor, largura relativa ao maior). */
export function htmlBarras(linhas, { fmt = (v) => numero(v, 0), tom = "" } = {}) {
  const max = Math.max(...linhas.map((l) => Math.abs(l.valor)), 0) || 1;
  return `<ul class="c2-barras ${tom}">${linhas.map((l) => `<li>${l.acao ? `<button class="c2-link c2-barras-rot" ${l.acao}>${E(l.rotulo)}</button>` : `<span class="c2-barras-rot">${E(l.rotulo)}</span>`}
    <span class="c2-barras-trilho"><span class="c2-barras-v ${l.tom ?? ""}" style="--w:${Math.max(1.5, (Math.abs(l.valor) / max) * 100).toFixed(1)}%"></span></span><span class="c2-barras-n">${fmt(l.valor)}</span></li>`).join("")}</ul>`;
}
