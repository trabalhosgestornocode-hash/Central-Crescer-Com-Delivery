// Produtos e CMV — as cinco telas (Visão geral, Produtos, Fichas técnicas, Insumos, CMV e rentabilidade).
// Só apresentação: recebe dados e devolve HTML. Nenhum custo é calculado aqui além de preço − custo já informado.
// Regras de leitura: desconhecido é "—" (nunca zero); preço de referência e custo de referência sempre marcados.
import { escapeHtml as E } from "./utils.js";
import { moeda, numero, pct, unidadeRend } from "./produtosCmv2Modelo.js";
import { categoriaDe, ilustracao } from "./produtosCmv2Catalogo.js";

export const ABAS = [
  { id: "visao", rotulo: "Visão geral" },
  { id: "produtos", rotulo: "Produtos" },
  { id: "fichas", rotulo: "Fichas técnicas" },
  { id: "insumos", rotulo: "Insumos", custos: true },
  { id: "rentabilidade", rotulo: "CMV e rentabilidade", custos: true },
];
const PESO = ["g", "kg", "ml", "l"];
const semAcento = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
const finais = (itens) => itens.filter((i) => i.vendavel && i.tipo !== "submontagem");
const ativos = (itens) => finais(itens).filter((i) => (i.disponibilidade ?? "ativo") === "ativo");
const ehBuffet = (i) => !!i.buffet && !i.principal;

/** Como o item é vendido. Buffet = custo por peso numa empresa com tarifa por quilo e sem preço próprio. */
export function modalidade(i) {
  const n = semAcento(i.nome);
  if (i.revenda) return "Revenda";
  if (/COMBO|COMBINADO/.test(n)) return "Combo";
  if (/DELIVERY|MARKUP|MKUP|\bBOX\b/.test(n)) return "Delivery";
  if (/PORCAO|PECAS|UNIDADE\b/.test(n)) return "Porção";
  if (ehBuffet(i)) return "Buffet (kg)";
  if (/\b(160|500) ?ML\b|1,3L|\b2L\b|VITRINE/.test(n)) return "Tamanho";
  if (PESO.includes(i.unidade_rendimento)) return "Por peso";
  return "Unidade";
}

/** Uma situação operacional por item (sem jargão de validação). */
export function situacaoDe(i) {
  if (i.disponibilidade === "pausado") return { chave: "pausado", rotulo: "Pausado", tom: "muted" };
  if (i.disponibilidade === "inativo") return { chave: "inativo", rotulo: "Inativo", tom: "muted" };
  if (i.sem_composicao) return { chave: "sem_receita", rotulo: "Sem receita", tom: "warn" };
  if (i.revenda) return i.custo == null ? { chave: "sem_custo", rotulo: "Sem custo", tom: "warn" } : { chave: "oficial", rotulo: "Revenda", tom: "ok" };
  if (i.situacao === "homologada" || i.situacao === "padronizada") return { chave: "oficial", rotulo: "Oficial", tom: "ok" };
  if (i.situacao === "aguardando_revisao" || i.situacao === "completa") return { chave: "a_homologar", rotulo: "A homologar", tom: "info" };
  return { chave: "revisao", rotulo: "Em revisão", tom: "warn" };
}

/** Os números comerciais do item: preço vigente, tarifa do buffet ou preço de referência (nesta ordem). */
export function comercial(i, tarifa = 0) {
  const base = { custo: i.custo, unidadeCusto: PESO.includes(i.unidade_rendimento) ? unidadeRend(i.unidade_rendimento, 1) : null };
  if (i.principal?.preco != null) {
    const p = i.principal.preco;
    return { ...base, preco: p, origem: "vigente", cmv: i.principal.cmv_pct ?? null, margem: i.principal.margem_bruta ?? null, margemPct: i.principal.margem_bruta_pct ?? null };
  }
  const faixa = ehBuffet(i) ? i.buffet.faixas[tarifa] ?? i.buffet.faixas[0] : null;
  if (faixa && i.buffet.custo_kg != null) {
    const kg = i.buffet.custo_kg;
    return { custo: kg, unidadeCusto: "kg", preco: faixa.preco_kg, origem: "buffet", faixa: faixa.rotulo, cmv: (kg / faixa.preco_kg) * 100, margem: faixa.preco_kg - kg, margemPct: (1 - kg / faixa.preco_kg) * 100 };
  }
  if (i.preco_referencia != null) {
    return { ...base, preco: i.preco_referencia, origem: "referencia", cmv: i.cmv_referencia_pct ?? null, margem: i.margem_referencia ?? null,
      margemPct: i.margem_referencia != null ? (i.margem_referencia / i.preco_referencia) * 100 : null };
  }
  return { ...base, preco: null, origem: null, cmv: null, margem: null, margemPct: null };
}

const media = (l) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : null);
const dado = (v, f) => (v == null || !Number.isFinite(Number(v)) ? '<span class="c3-nd">—</span>' : f(v));
const ORIGEM = { referencia: ["ref.", "Preço escrito na ficha técnica. Não é o preço vigente."], buffet: ["kg", "Tarifa do buffet por quilo"] };
const marca = (o) => (ORIGEM[o] ? ` <abbr class="c3-marca c3-marca-${o}" title="${E(ORIGEM[o][1])}">${ORIGEM[o][0]}</abbr>` : "");
const refCusto = (i) => (i.custo_referencia ? ` <abbr class="c3-marca c3-marca-referencia" title="Usa um custo de referência autorizado, não um preço de compra">ref.</abbr>` : "");
const custoTxt = (c) => dado(c.custo, (v) => `${moeda(v)}${c.unidadeCusto ? `<small>/${c.unidadeCusto}</small>` : ""}`);
const chip = (s) => `<span class="c3-chip c3-chip-${s.tom}">${E(s.rotulo)}</span>`;
const topo = (titulo, sub, acoes = "") => `<header class="c3-topo"><div><h2 class="c3-h2">${E(titulo)}</h2>${sub ? `<p>${E(sub)}</p>` : ""}</div>${acoes ? `<div class="c3-acoes">${acoes}</div>` : ""}</header>`;
const vazio = (titulo, texto, acao = "") => `<div class="c3-vazio"><strong>${E(titulo)}</strong><p>${E(texto)}</p>${acao}</div>`;
const opcoes = (lista, atual) => lista.map(([v, r]) => `<option value="${E(v)}" ${atual === v ? "selected" : ""}>${E(r)}</option>`).join("");
const campo = (rotulo, html) => `<label class="c3-campo"><span>${E(rotulo)}</span>${html}</label>`;

// ================================================================== meta de CMV (destaque; não bloqueia nada)
/** Diferença em pontos percentuais; null quando falta a meta ou o CMV. */
export const difMeta = (cmv, meta) => (meta == null || cmv == null ? null : cmv - meta);
export const textoMeta = (d) => (d == null ? "" : `${d > 0 ? "+" : d < 0 ? "−" : ""}${numero(Math.abs(d), 1)} p.p.`);
const marcaMeta = (cmv, meta) => { const d = difMeta(cmv, meta); return d == null ? "" : `<small class="c3-meta ${d > 0 ? "c3-meta-acima" : ""}" title="Diferença para a meta de CMV de ${numero(meta, 1)}%">${textoMeta(d)}</small>`; };
const campoMeta = (meta, editar) => (editar
  ? `<label class="c3-campo c3-campo-meta"><span>Meta de CMV (%)</span><input id="c3-meta" inputmode="decimal" autocomplete="off" value="${meta != null ? E(String(meta).replace(".", ",")) : ""}" placeholder="ex.: 30" /></label>`
  : meta != null ? `<p class="c3-meta-lida">Meta de CMV: <b>${numero(meta, 1)}%</b></p>` : "");
/** Acima da meta por tipo de preço. As três contas nunca se somam: são bases diferentes. */
export function resumoMeta(lista, meta) {
  if (meta == null) return null;
  const grupo = (origem) => { const l = lista.filter((c) => c.origem === origem && c.cmv != null); return { total: l.length, acima: l.filter((c) => c.cmv > meta).sort((a, b) => b.cmv - a.cmv) }; };
  return { vigente: grupo("vigente"), referencia: grupo("referencia"), buffet: grupo("buffet") };
}
function painelMeta(com, meta, editar) {
  const r = resumoMeta(com, meta);
  const parte = (g, rot) => (g.total ? `<div><dt>${rot}</dt><dd class="${g.acima.length ? "c3-ruim" : ""}">${g.acima.length}<em> de ${g.total}</em></dd><small>acima da meta</small></div>` : "");
  const lista = r ? r.vigente.acima.concat(r.buffet.acima).sort((a, b) => b.cmv - a.cmv).slice(0, 8) : [];
  return `<section class="c3-graf c3-painel-meta" aria-labelledby="c3-meta-t"><div class="c3-topo"><div><h3 id="c3-meta-t">CMV frente à meta</h3><p>${meta == null ? (editar ? "Informe a meta para destacar quem passa dela. Fica salva neste navegador, para esta empresa." : "Nenhuma meta definida neste navegador.") : "A meta só destaca; não bloqueia homologação nem venda."}</p></div>${campoMeta(meta, editar)}</div>
    ${r ? `<dl class="c3-meta-grupos">${parte(r.vigente, "Com preço vigente")}${parte(r.buffet, "Buffet, tarifa normal")}${parte(r.referencia, "Com preço de referência")}</dl>
    ${lista.length ? `<ul class="c3-usos">${lista.map((c) => `<li><button type="button" class="c3-link" data-acao="abrir-ficha" data-id="${E(c.i.id)}">${E(c.i.nome)}</button><small>CMV ${pct(c.cmv, 1)}, ${textoMeta(c.cmv - meta)}${c.origem === "buffet" ? " (buffet)" : ""}</small></li>`).join("")}</ul>` : '<p class="c3-nota">Nenhum produto com preço vigente ou buffet acima da meta.</p>'}` : ""}
  </section>`;
}

// ================================================================== gráficos (barras horizontais, uma medida por vez)
function barras(titulo, sub, linhas, { formato, max = null, vazioTxt = "Sem dados suficientes." }) {
  const topoV = max ?? Math.max(0, ...linhas.map((l) => Math.abs(l.valor)));
  return `<figure class="c3-graf"><figcaption><b>${E(titulo)}</b><span>${E(sub)}</span></figcaption>
    ${linhas.length ? `<ul class="c3-barras">${linhas.map((l) => `<li ${l.id ? `data-acao="abrir-ficha" data-id="${E(l.id)}" tabindex="0" role="button"` : ""} title="${E(`${l.rotulo}: ${formato(l.valor)}`)}">
      <span class="c3-barra-rot">${E(l.rotulo)}</span><span class="c3-barra-trilho"><span class="c3-barra ${l.valor < 0 ? "c3-barra-neg" : ""}" style="--w:${topoV ? Math.max(1, (Math.abs(l.valor) / topoV) * 100).toFixed(1) : 0}%"></span></span>
      <span class="c3-barra-v">${formato(l.valor)}${l.nota ? ` <small>${E(l.nota)}</small>` : ""}</span></li>`).join("")}</ul>` : `<p class="c3-graf-vazio">${E(vazioTxt)}</p>`}</figure>`;
}

const FAIXAS_CMV = [["até 20%", 0, 20], ["20 a 30%", 20, 30], ["30 a 40%", 30, 40], ["40 a 60%", 40, 60], ["acima de 60%", 60, Infinity]];
const SERIES = [["vigente", "Preço vigente"], ["buffet", "Buffet, tarifa normal"], ["referencia", "Preço de referência"]];
function distribuicaoCmv(lista) {
  const cont = FAIXAS_CMV.map(([r, a, b]) => ({ r, s: Object.fromEntries(SERIES.map(([k]) => [k, lista.filter((c) => c.origem === k && c.cmv != null && c.cmv > a && c.cmv <= b).length])) }));
  const max = Math.max(1, ...cont.map((c) => SERIES.reduce((t, [k]) => t + c.s[k], 0)));
  const usadas = SERIES.filter(([k]) => cont.some((c) => c.s[k]));
  return `<figure class="c3-graf"><figcaption><b>Distribuição de CMV</b><span>Quantidade de produtos em cada faixa de CMV</span></figcaption>
    ${usadas.length ? `<ul class="c3-barras">${cont.map((c) => { const t = usadas.reduce((x, [k]) => x + c.s[k], 0); return `<li title="${E(`${c.r}: ${usadas.map(([k, n]) => `${c.s[k]} ${n.toLowerCase()}`).join(", ")}`)}"><span class="c3-barra-rot">${E(c.r)}</span>
      <span class="c3-barra-trilho">${usadas.map(([k]) => (c.s[k] ? `<span class="c3-barra c3-s-${k}" style="--w:${((c.s[k] / max) * 100).toFixed(1)}%"></span>` : "")).join("")}</span><span class="c3-barra-v">${t}</span></li>`; }).join("")}</ul>
    <ul class="c3-legenda">${usadas.map(([k, n]) => `<li><span class="c3-ponto c3-s-${k}"></span>${n}</li>`).join("")}</ul>` : `<p class="c3-graf-vazio">Nenhum produto com custo e preço.</p>`}</figure>`;
}

// ================================================================== VISÃO GERAL
export function telaVisao({ itens, saude, verCustos, meta = null, editarMeta = false }) {
  const lista = ativos(itens ?? []);
  const fichas = (itens ?? []).filter((i) => !i.revenda && !i.sem_composicao && i.disponibilidade !== "inativo");
  const homologadas = fichas.filter((i) => i.situacao === "homologada" || i.situacao === "padronizada").length;
  const com = lista.map((i) => ({ i, ...comercial(i) }));
  const n = (f) => com.filter(f).length;
  const revisao = lista.filter((i) => ["revisao", "sem_receita", "sem_custo"].includes(situacaoDe(i).chave)).length;
  const kpi = (rot, valor, sub, ir = "") => `<div class="c3-kpi"><dt>${E(rot)}</dt><dd>${valor}</dd><small>${sub}</small>${ir}</div>`;
  if (!lista.length && !fichas.length) return topo("Visão geral", "") + vazio("Ainda não há produtos nesta unidade", "Cadastre a primeira ficha técnica para acompanhar custo, preço e CMV.");
  const cabecalho = topo("Visão geral", "Situação do cardápio ativo desta empresa.");
  const kpis = `<dl class="c3-kpis" aria-label="Indicadores do cardápio">
    ${kpi("Produtos ativos", lista.length, "no cardápio")}
    ${kpi("Fichas técnicas oficiais", `${homologadas}<em> de ${fichas.length}</em>`, "inclui preparações")}
    ${verCustos ? kpi("Com custo", `${n((c) => c.i.custo != null)}<em> de ${lista.length}</em>`, "produtos") : ""}
    ${verCustos ? kpi("Com preço vigente", n((c) => c.origem === "vigente"), `${n((c) => c.origem === "referencia")} só com referência`) : ""}
    ${verCustos ? kpi("CMV calculável", n((c) => c.cmv != null && c.origem !== "referencia"), `${n((c) => c.cmv != null && c.origem === "referencia")} a mais pela referência`) : ""}
    ${kpi("Em revisão", revisao, "produtos", revisao ? `<button class="c3-link" data-c3="ver-revisao">Ver lista</button>` : "")}
  </dl>`;
  if (!verCustos) return cabecalho + kpis;
  const firmes = com.filter((c) => c.cmv != null && c.origem !== "referencia");
  const porCategoria = [...new Set(firmes.map((c) => c.i.tipo))].map((t) => { const l = firmes.filter((c) => c.i.tipo === t); return { rotulo: categoriaDe(t), valor: media(l.map((c) => c.margemPct)), nota: `${l.length} prod.` }; }).sort((a, b) => b.valor - a.valor);
  const unit = com.filter((c) => c.custo != null && c.origem !== "buffet" && !c.unidadeCusto);
  const maiores = [...unit].sort((a, b) => b.custo - a.custo).slice(0, 7).map((c) => ({ rotulo: c.i.nome, valor: c.custo, id: c.i.id }));
  const menores = [...firmes].sort((a, b) => a.margemPct - b.margemPct).slice(0, 7).map((c) => ({ rotulo: c.i.nome, valor: c.margemPct, id: c.i.id, nota: c.origem === "buffet" ? "kg" : "" }));
  const cobertura = [
    { rotulo: "Custo", valor: n((c) => c.i.custo != null) }, { rotulo: "Preço vigente ou buffet", valor: n((c) => c.origem === "vigente" || c.origem === "buffet") },
    { rotulo: "Preço de referência", valor: n((c) => c.origem === "referencia") }, { rotulo: "CMV com preço firme", valor: firmes.length },
  ].map((x) => ({ ...x, nota: `${lista.length ? Math.round((x.valor / lista.length) * 100) : 0}%` }));
  return `${cabecalho}${kpis}
  ${painelMeta(com, meta, editarMeta)}
  <div class="c3-grade">
    ${distribuicaoCmv(com)}
    ${barras("Margem bruta média por categoria", "Média simples dos produtos com preço vigente ou buffet; não é lucro", porCategoria, { formato: (v) => pct(v, 1), max: 100 })}
    ${barras("Maiores custos por unidade", "Custo de uma unidade vendida", maiores, { formato: moeda })}
    ${barras("Menores margens", "Margem bruta sobre o preço vigente ou a tarifa normal", menores, { formato: (v) => pct(v, 1), max: 100 })}
    ${barras("Cobertura de informações", `Sobre ${lista.length} produtos ativos`, cobertura, { formato: (v) => String(v), max: lista.length })}
    ${saude?.ultima_atualizacao_custo ? `<p class="c3-nota">Último preço de insumo atualizado em ${E(new Date(saude.ultima_atualizacao_custo).toLocaleDateString("pt-BR"))}.</p>` : ""}
  </div>`;
}

// ================================================================== tabela de produtos
const COLUNAS = [["nome", "Produto"], ["modalidade", "Venda"], ["custo", "Custo", 1], ["preco", "Preço", 1], ["cmv", "CMV", 1], ["margem", "Margem R$", 1], ["margemPct", "Margem %", 1], ["situacao", "Situação"]];
const COM_VALORES = ["custo", "preco", "cmv", "margem", "margemPct"];
const valorDe = (l, k) => (k === "nome" ? l.i.nome : k === "modalidade" ? l.mod : k === "situacao" ? l.sit.rotulo : l.c[k]);
/** Ordenação estável: desconhecidos sempre no fim, qualquer que seja o sentido. */
export function ordenarLinhas(linhas, chave, dir = 1) {
  return [...linhas].sort((a, b) => {
    const x = valorDe(a, chave); const y = valorDe(b, chave);
    if (x == null || y == null) return x == null ? (y == null ? a.i.nome.localeCompare(b.i.nome, "pt-BR") : 1) : -1;
    return (typeof x === "string" ? x.localeCompare(y, "pt-BR") : x - y) * dir || a.i.nome.localeCompare(b.i.nome, "pt-BR");
  });
}
export function filtrarLinhas(linhas, f, meta = null) {
  const q = semAcento(f.busca).trim();
  return linhas.filter((l) => (!q || semAcento(l.i.nome).includes(q))
    && (f.categoria === "todas" || l.i.tipo === f.categoria)
    && (f.modalidade === "todas" || l.mod === f.modalidade)
    && (f.situacao === "todas" ? l.i.disponibilidade !== "inativo" : f.situacao === "revisao" ? ["revisao", "sem_receita", "sem_custo"].includes(l.sit.chave) : l.sit.chave === f.situacao)
    && (f.preco === "todos" || (f.preco === "sem" ? l.c.origem == null : l.c.origem === f.preco))
    && (meta == null || !f.meta || f.meta === "todos" || (l.c.cmv != null && (f.meta === "acima" ? l.c.cmv > meta : l.c.cmv <= meta))));
}
const linhasDe = (itens) => finais(itens).map((i) => ({ i, c: comercial(i), mod: modalidade(i), sit: situacaoDe(i) }));

export function telaProdutos({ itens, filtros: f, ordem, aberto, limite, verCustos, controles, lote, novaFicha, podeImportar, visao = "tabela", meta = null, editarMeta = false }) {
  const todas = linhasDe(itens);
  const m = verCustos ? meta : null;
  const linhas = ordenarLinhas(filtrarLinhas(todas, f, m), ordem.chave, ordem.dir);
  const vis = linhas.slice(0, limite);
  const cols = COLUNAS.filter(([k]) => verCustos || !COM_VALORES.includes(k));
  const cats = [...new Set(todas.map((l) => l.i.tipo))].map((t) => [t, categoriaDe(t)]).sort((a, b) => a[1].localeCompare(b[1], "pt-BR"));
  const mods = [...new Set(todas.map((l) => l.mod))].sort().map((m) => [m, m]);
  return `${topo("Produtos", "Custo, preço e margem de cada item do cardápio.", `${podeImportar ? `<button class="c2-btn c2-btn-sec" data-area-ir="importar">Importar preços</button><button class="c2-btn c2-btn-sec" data-area-ir="revisao">Revisão comercial</button>` : ""}${novaFicha}`)}
  <div class="c3-filtros" role="search">
    <label class="c3-campo c3-busca"><span>Buscar</span><input type="search" id="c3-busca" value="${E(f.busca)}" placeholder="Nome do produto" autocomplete="off" /></label>
    ${campo("Categoria", `<select data-c3-filtro="categoria"><option value="todas">Todas</option>${opcoes(cats, f.categoria)}</select>`)}
    ${campo("Venda", `<select data-c3-filtro="modalidade"><option value="todas">Todas</option>${opcoes(mods, f.modalidade)}</select>`)}
    ${campo("Situação", `<select data-c3-filtro="situacao">${opcoes([["todas", "Todas"], ["oficial", "Oficiais"], ["revisao", "Em revisão"], ["sem_receita", "Sem receita"], ["pausado", "Pausados"], ["inativo", "Inativos"]], f.situacao)}</select>`)}
    ${verCustos ? campo("Preço", `<select data-c3-filtro="preco">${opcoes([["todos", "Todos"], ["vigente", "Vigente"], ["referencia", "Só referência"], ["buffet", "Buffet"], ["sem", "Sem preço"]], f.preco)}</select>`) : ""}
    ${m != null ? campo("Meta", `<select data-c3-filtro="meta">${opcoes([["todos", "Todos"], ["acima", "Acima da meta"], ["dentro", "Dentro da meta"]], f.meta ?? "todos")}</select>`) : ""}
    ${visao === "vitrine" ? campo("Ordenar", `<select data-c3-ordenar>${opcoes(cols.filter(([k]) => k !== "modalidade").flatMap(([k, r]) => (COM_VALORES.includes(k) ? [[`${k}:-1`, `${r}, maior primeiro`], [`${k}:1`, `${r}, menor primeiro`]] : [[`${k}:1`, r]])), `${ordem.chave}:${ordem.dir}`)}</select>`) : ""}
    ${verCustos ? campoMeta(meta, editarMeta) : ""}
  </div>
  ${lote?.(linhas.map((l) => l.i), vis.map((l) => l.i)) ?? ""}
  <div class="c3-barra-lista">
  <p class="c3-contagem" aria-live="polite">${linhas.length} produto${linhas.length === 1 ? "" : "s"}${linhas.length !== todas.length ? ` de ${todas.length}` : ""}</p>
  <div class="c3-seg" role="group" aria-label="Visualização">${[["tabela", "Tabela"], ["vitrine", "Vitrine"]].map(([k, r]) => `<button type="button" data-c3-modo-lista="${k}" aria-pressed="${visao === k}">${r}</button>`).join("")}</div></div>
  ${!linhas.length ? vazio("Nenhum produto com esses filtros", "Limpe a busca ou troque os filtros.", `<button class="c2-btn c2-btn-sec" data-c3="limpar">Limpar filtros</button>`) : visao === "vitrine" ? vitrine(vis, { verCustos, controles, meta: m }) : `
  <div class="c3-envolve"><table class="c3-tabela"><thead><tr><th class="c3-col-x"><span class="c2-sr">Detalhes</span></th>
    ${cols.map(([k, r, num]) => `<th scope="col" class="${num ? "c3-num" : ""}" aria-sort="${ordem.chave === k ? (ordem.dir > 0 ? "ascending" : "descending") : "none"}"><button class="c3-ord" data-c3-ordem="${k}">${r}</button></th>`).join("")}
    <th class="c3-col-menu"><span class="c2-sr">Ações</span></th></tr></thead>
  <tbody>${vis.map((l) => { const { i, c } = l; const ab = aberto === i.id; return `
    <tr class="${ab ? "c3-aberta" : ""} ${i.disponibilidade && i.disponibilidade !== "ativo" ? "c3-apagada" : ""}">
      <td class="c3-col-x"><button class="c3-exp" data-c3="expandir" data-id="${E(i.id)}" aria-expanded="${ab}" aria-label="Detalhes de ${E(i.nome)}"></button></td>
      <th scope="row" data-rotulo="Produto"><button class="c3-nome" data-acao="abrir-ficha" data-id="${E(i.id)}">${E(i.nome)}</button><small>${E(categoriaDe(i.tipo))}</small></th>
      <td data-rotulo="Venda">${E(l.mod)}</td>
      ${verCustos ? `<td data-rotulo="Custo" class="c3-num">${custoTxt(c)}${refCusto(i)}</td>
      <td data-rotulo="Preço" class="c3-num ${c.origem === "referencia" ? "c3-ref" : ""}">${dado(c.preco, moeda)}${marca(c.origem)}</td>
      <td data-rotulo="CMV" class="c3-num ${c.origem === "referencia" ? "c3-ref" : ""} ${c.cmv > 100 ? "c3-ruim" : ""}">${dado(c.cmv, (v) => pct(v, 1))}${marcaMeta(c.cmv, m)}</td>
      <td data-rotulo="Margem R$" class="c3-num ${c.origem === "referencia" ? "c3-ref" : ""} ${c.margem < 0 ? "c3-ruim" : ""}">${dado(c.margem, moeda)}</td>
      <td data-rotulo="Margem %" class="c3-num ${c.origem === "referencia" ? "c3-ref" : ""} ${c.margem < 0 ? "c3-ruim" : ""}">${dado(c.margemPct, (v) => pct(v, 1))}</td>` : ""}
      <td data-rotulo="Situação">${chip(l.sit)}</td>
      <td class="c3-col-menu"><span class="c2-lin-ctl c3-ctl">${controles?.(i) ?? ""}</span></td></tr>
    ${ab ? `<tr class="c3-detalhe"><td colspan="${cols.length + 2}"><div id="c3-det-${E(i.id)}" class="c3-det">${detalhe(l, verCustos)}</div></td></tr>` : ""}`; }).join("")}</tbody></table></div>`}
  ${linhas.length > vis.length ? `<div class="c3-mais"><button class="c2-btn c2-btn-sec" data-c3="mais">Mostrar mais ${Math.min(50, linhas.length - vis.length)}</button></div>` : ""}`;
}

/** Vitrine: os mesmos itens, filtros e números da tabela, com a foto cadastrada. Sem foto, um desenho da categoria. */
function vitrine(linhas, { verCustos, controles, meta }) {
  const par = (r, v, cls = "") => `<div><dt>${r}</dt><dd class="${cls}">${v}</dd></div>`;
  return `<ul class="c3-vitrine">${linhas.map(({ i, c, mod, sit }) => { const ref = c.origem === "referencia" ? "c3-ref" : ""; return `<li class="c3-card ${i.disponibilidade && i.disponibilidade !== "ativo" ? "c3-apagada" : ""}">
    <div class="c3-foto ${i.imagem_url ? "" : "c3-sem-foto"}">${i.imagem_url ? `<img src="${E(i.imagem_url)}" alt="Foto de ${E(i.nome)}" loading="lazy" />` : `${ilustracao(i.tipo)}<small>Sem foto</small>`}</div>
    <span class="c2-lin-ctl c3-ctl c3-card-ctl">${controles?.(i) ?? ""}</span>
    <div class="c3-card-corpo">
      <p class="c3-card-cat">${E(categoriaDe(i.tipo))}<span>${E(mod)}</span></p>
      <h3><button type="button" class="c3-nome" data-acao="abrir-ficha" data-id="${E(i.id)}">${E(i.nome)}</button></h3>
      ${chip(sit)}
      ${verCustos ? `<p class="c3-card-preco ${ref}">${c.preco != null ? `${moeda(c.preco)}${marca(c.origem)}` : '<span class="c3-nd">Sem preço</span>'}</p>
      <dl>${par("Custo", `${custoTxt(c)}${refCusto(i)}`)}${par("CMV", `${dado(c.cmv, (v) => pct(v, 1))}${marcaMeta(c.cmv, meta)}`, `${ref} ${c.cmv > 100 ? "c3-ruim" : ""}`)}
        ${par("Margem R$", dado(c.margem, moeda), `${ref} ${c.margem < 0 ? "c3-ruim" : ""}`)}${par("Margem %", dado(c.margemPct, (v) => pct(v, 1)), `${ref} ${c.margem < 0 ? "c3-ruim" : ""}`)}</dl>` : ""}
    </div></li>`; }).join("")}</ul>`;
}

function detalhe({ i, c }, verCustos) {
  const par = (r, v) => `<div><dt>${r}</dt><dd>${v}</dd></div>`;
  return `<dl class="c3-pares">
    ${verCustos ? `${par("Preço vigente", dado(i.principal?.preco, moeda))}${par("Preço de referência", dado(i.preco_referencia, moeda))}
    ${par("Embalagem no custo", dado(i.custo_embalagem, moeda))}${par("Mão de obra (fora do CMV)", dado(i.mao_de_obra, moeda))}
    ${par("Saldo após custos diretos", dado(c.margem != null && i.mao_de_obra != null && c.origem !== "buffet" ? c.margem - i.mao_de_obra : null, moeda))}` : ""}
    ${par("Rendimento", `${numero(i.rendimento, 3)} ${E(unidadeRend(i.unidade_rendimento, i.rendimento) || "un")}`)}
  </dl>
  ${verCustos ? `<div class="c3-det-comp" data-c3-comp="${E(i.id)}">${i.sem_composicao || i.revenda ? "" : '<p class="c3-nd">Carregando composição…</p>'}</div>` : ""}
  <div class="c3-acoes"><button class="c2-btn" data-acao="abrir-ficha" data-id="${E(i.id)}">Abrir ficha</button></div>`;
}

// ================================================================== composição aberta (preparações expansíveis)
const qtdTxt = (x) => `${numero(x.quantidade, 3)} ${E(x.unidade === "un" ? "un" : x.unidade)}`;
function linhasArvore(itens, nivel, total) {
  return itens.map((x) => {
    const parte = x.custo != null && total > 0 ? (x.custo / total) * 100 : null;
    const cel = `<span class="c3-ar-nome">${E(x.nome)}${x.embalagem ? ' <small class="c3-etq">embalagem</small>' : ""}${x.custo_referencia ? ' <abbr class="c3-marca c3-marca-referencia" title="Custo de referência autorizado">ref.</abbr>' : ""}</span>
      <span class="c3-ar-q">${qtdTxt(x)}</span><span class="c3-ar-u">${dado(x.custo_unitario, (v) => `${moeda(v)}/${E(x.unidade)}`)}</span><span class="c3-ar-c">${dado(x.custo, moeda)}</span><span class="c3-ar-p">${parte == null ? "" : pct(parte, 0)}</span>`;
    if (x.filhos?.itens?.length) return `<li><details><summary class="c3-ar-linha" style="--n:${nivel}">${cel}</summary><p class="c3-ar-lote" style="--n:${nivel + 1}">O lote da preparação rende ${numero(x.filhos.rendimento, 3)} ${E(x.filhos.unidade_rendimento ?? "un")} e custa ${dado(x.filhos.custo_lote, moeda)}</p><ul>${linhasArvore(x.filhos.itens, nivel + 1, x.filhos.custo_lote)}</ul></details></li>`;
    return `<li><div class="c3-ar-linha c3-ar-folha" style="--n:${nivel}">${cel}</div></li>`;
  }).join("");
}
export function htmlComposicao(a) {
  if (!a?.itens?.length) return '<p class="c3-nd">Ficha sem ingredientes.</p>';
  const emb = a.custo_embalagem_lote; const ing = a.custo_lote == null ? null : a.custo_lote - emb;
  const mod = a.mao_de_obra?.lote ?? null;
  const porU = (v) => (v == null ? null : v / a.rendimento);
  const un = a.unidade_rendimento && PESO.includes(a.unidade_rendimento) ? a.unidade_rendimento : "unidade";
  const linha = (r, lote, destaque = false) => `<tr class="${destaque ? "c3-total" : ""}"><th scope="row">${r}</th><td class="c3-num">${dado(lote, moeda)}</td><td class="c3-num">${dado(porU(lote), moeda)}</td></tr>`;
  return `<div class="c3-arvore" role="group" aria-label="Composição da ficha">
    <div class="c3-ar-cab" aria-hidden="true"><span>Ingrediente ou preparação</span><span>Quantidade</span><span>Custo unitário</span><span>Custo</span><span>%</span></div>
    <ul>${linhasArvore(a.itens, 0, a.custo_lote)}</ul></div>
  <table class="c3-custos"><thead><tr><th scope="col">Custos</th><th scope="col" class="c3-num">Lote</th><th scope="col" class="c3-num">Por ${E(un)}</th></tr></thead><tbody>
    ${linha("Ingredientes", ing)}${linha("Embalagem", a.custo_lote == null ? null : emb)}${linha("Custo de ingredientes e embalagem (CMV)", a.custo_lote, true)}
    ${mod == null ? '<tr><th scope="row">Mão de obra</th><td class="c3-num" colspan="2"><span class="c3-nd">não informada</span></td></tr>' : `${linha("Mão de obra", mod)}${linha("Custo direto", a.custo_lote == null ? null : a.custo_lote + mod, true)}`}
  </tbody></table>`;
}

// ================================================================== FICHAS TÉCNICAS
export function telaFichas({ itens, filtros: f, limite, verCustos, novaFicha, admin, pendentes }) {
  const base = (itens ?? []).filter((i) => !i.revenda && i.disponibilidade !== "inativo");
  const prep = f.tipo === "preparacao";
  const daAba = base.filter((i) => (prep ? i.tipo === "submontagem" || !i.vendavel : i.vendavel && i.tipo !== "submontagem"));
  const q = semAcento(f.busca).trim();
  const l = daAba.filter((i) => (!q || semAcento(i.nome).includes(q)) && (f.situacao === "todas" || (f.situacao === "revisao" ? situacaoDe(i).tom === "warn" : situacaoDe(i).chave === f.situacao))).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  const vis = l.slice(0, limite);
  return `${topo("Fichas técnicas", "A receita de cada produto e das preparações feitas na casa.", `${admin ? `<button class="c2-btn c2-btn-sec" data-acao="homologacao">Homologar</button>` : ""}${pendentes ? `<button class="c2-btn c2-btn-sec" data-area-ir="pendencias">Pendências (${pendentes})</button>` : ""}${novaFicha}`)}
  <div class="c3-filtros" role="search">
    <div class="c3-seg" role="group" aria-label="Tipo de ficha">${[["final", "Produtos"], ["preparacao", "Preparações"]].map(([k, r]) => `<button type="button" data-c3-tipo="${k}" aria-pressed="${f.tipo === k}">${r}</button>`).join("")}</div>
    <label class="c3-campo c3-busca"><span>Buscar</span><input type="search" id="c3-busca" value="${E(f.busca)}" placeholder="Nome da ficha" autocomplete="off" /></label>
    ${campo("Situação", `<select data-c3-filtro="situacao">${opcoes([["todas", "Todas"], ["oficial", "Oficiais"], ["revisao", "Em revisão"], ["a_homologar", "A homologar"]], f.situacao)}</select>`)}
  </div>
  <p class="c3-contagem" aria-live="polite">${l.length} ficha${l.length === 1 ? "" : "s"}${l.length !== daAba.length ? ` de ${daAba.length}` : ""}</p>
  ${!l.length ? vazio("Nenhuma ficha com esses filtros", "Limpe a busca ou troque a situação.", `<button class="c2-btn c2-btn-sec" data-c3="limpar">Limpar filtros</button>`) : `<div class="c3-envolve"><table class="c3-tabela">
    <thead><tr><th scope="col">Ficha</th><th scope="col" class="c3-num">Rendimento</th>${verCustos ? '<th scope="col" class="c3-num">Custo do lote</th><th scope="col" class="c3-num">Custo por unidade</th>' : ""}<th scope="col">Situação</th></tr></thead>
    <tbody>${vis.map((i) => { const peso = PESO.includes(i.unidade_rendimento); return `<tr>
      <th scope="row" data-rotulo="Ficha"><button class="c3-nome" data-acao="abrir-ficha" data-id="${E(i.id)}">${E(i.nome)}</button><small>${E(categoriaDe(i.tipo))}</small></th>
      <td data-rotulo="Rendimento" class="c3-num">${numero(i.rendimento, 3)} ${E(unidadeRend(i.unidade_rendimento, i.rendimento) || "un")}</td>
      ${verCustos ? `<td data-rotulo="Custo do lote" class="c3-num">${dado(i.custo_lote, moeda)}</td><td data-rotulo="Custo por unidade" class="c3-num">${dado(i.custo, (v) => `${moeda(v)}${peso ? `<small>/${unidadeRend(i.unidade_rendimento, 1)}</small>` : ""}`)}${refCusto(i)}</td>` : ""}
      <td data-rotulo="Situação">${chip(situacaoDe(i))}</td></tr>`; }).join("")}</tbody></table></div>`}
  ${l.length > vis.length ? `<div class="c3-mais"><button class="c2-btn c2-btn-sec" data-c3="mais">Mostrar mais ${Math.min(50, l.length - vis.length)}</button></div>` : ""}`;
}

// ================================================================== INSUMOS
export function telaInsumos({ insumos, filtros: f, aberto, limite, podeEditar }) {
  const q = semAcento(f.busca).trim();
  const l = insumos.filter((i) => (!q || semAcento(i.nome).includes(q)) && (f.situacao === "todas" || (f.situacao === "sem_preco" ? i.custo_unitario == null : f.situacao === "embalagem" ? i.tipo === "embalagem" : f.situacao === "referencia" ? i.referencia : !i.fichas.length)))
    .sort((a, b) => (f.ordem === "fichas" ? b.fichas.length - a.fichas.length : 0) || a.nome.localeCompare(b.nome, "pt-BR"));
  const vis = l.slice(0, limite);
  return `${topo("Insumos", "Preço de compra, custo convertido e as fichas que dependem de cada um.", `<button class="c2-btn c2-btn-sec" data-acao="cadastro-insumos">${podeEditar ? "Atualizar preços no cadastro" : "Abrir cadastro"}</button>`)}
  <div class="c3-filtros" role="search">
    <label class="c3-campo c3-busca"><span>Buscar</span><input type="search" id="c3-busca" value="${E(f.busca)}" placeholder="Nome do insumo" autocomplete="off" /></label>
    ${campo("Mostrar", `<select data-c3-filtro="situacao">${opcoes([["todas", "Todos"], ["embalagem", "Embalagens"], ["sem_preco", "Sem preço"], ["referencia", "Custo de referência"], ["sem_uso", "Sem uso"]], f.situacao)}</select>`)}
    ${campo("Ordenar", `<select data-c3-filtro="ordem">${opcoes([["nome", "Nome"], ["fichas", "Mais usados"]], f.ordem)}</select>`)}
  </div>
  <p class="c3-contagem" aria-live="polite">${l.length} insumo${l.length === 1 ? "" : "s"}</p>
  ${!l.length ? vazio("Nenhum insumo com esses filtros", "Limpe a busca ou troque o filtro.", `<button class="c2-btn c2-btn-sec" data-c3="limpar">Limpar filtros</button>`) : `<div class="c3-envolve"><table class="c3-tabela">
    <thead><tr><th class="c3-col-x"><span class="c2-sr">Detalhes</span></th><th scope="col">Insumo</th><th scope="col">Unidade</th><th scope="col" class="c3-num">Qtde. na embalagem</th><th scope="col" class="c3-num">Preço de compra</th><th scope="col" class="c3-num">Custo convertido</th><th scope="col" class="c3-num">Atualizado</th><th scope="col" class="c3-num">Fichas</th></tr></thead>
    <tbody>${vis.map((i) => { const ab = aberto === i.id; return `<tr class="${ab ? "c3-aberta" : ""}">
      <td class="c3-col-x"><button class="c3-exp" data-c3="expandir" data-id="${E(i.id)}" aria-expanded="${ab}" aria-label="Fichas que usam ${E(i.nome)}"></button></td>
      <th scope="row" data-rotulo="Insumo"><span class="c3-nome-fixo">${E(i.nome)}</span>${i.tipo === "embalagem" ? "<small>Embalagem</small>" : ""}</th>
      <td data-rotulo="Unidade">${E(i.unidade ?? "—")}</td>
      <td data-rotulo="Qtde. na embalagem" class="c3-num">${dado(i.quantidade_embalagem, (v) => numero(v, 3))}</td>
      <td data-rotulo="Preço de compra" class="c3-num">${dado(i.preco_compra, moeda)}</td>
      <td data-rotulo="Custo convertido" class="c3-num">${i.custo_zero ? "zero declarado" : dado(i.custo_unitario, (v) => `${moeda(v)}/${E(i.unidade)}`)}${i.referencia ? ` <abbr class="c3-marca c3-marca-referencia" title="${E(i.observacao ?? "Custo de referência")}">ref.</abbr>` : ""}</td>
      <td data-rotulo="Atualizado" class="c3-num">${i.atualizado_em ? E(new Date(i.atualizado_em).toLocaleDateString("pt-BR")) : "—"}</td>
      <td data-rotulo="Fichas" class="c3-num">${i.fichas.length}</td></tr>
    ${ab ? `<tr class="c3-detalhe"><td colspan="8"><div class="c3-det">${i.referencia && i.observacao ? `<p class="c3-nota">${E(i.observacao)}</p>` : ""}
      ${i.fichas.length ? `<ul class="c3-usos">${i.fichas.map((x) => `<li><button class="c3-link" data-acao="abrir-ficha" data-id="${E(x.id)}">${E(x.nome)}</button><small>${x.vendavel ? "produto" : "preparação"}${x.direto ? "" : ", por uma preparação"}</small></li>`).join("")}</ul>` : '<p class="c3-nd">Nenhuma ficha usa este insumo.</p>'}
      ${i.custo_unitario == null || i.custo_zero ? `<div class="c3-acoes"><button class="c2-btn c2-btn-sec" data-acao="custo-zero" data-id="${E(i.id)}">${i.custo_zero ? "Revisar custo zero" : "Declarar custo zero"}</button></div>` : ""}</div></td></tr>` : ""}`; }).join("")}</tbody></table></div>`}
  ${l.length > vis.length ? `<div class="c3-mais"><button class="c2-btn c2-btn-sec" data-c3="mais">Mostrar mais ${Math.min(50, l.length - vis.length)}</button></div>` : ""}`;
}

// ================================================================== CMV E RENTABILIDADE
export const ORDENS_RENT = [["maior_margem", "Maior margem"], ["menor_margem", "Menor margem"], ["maior_cmv", "Maior CMV"], ["maior_custo", "Maior custo"], ["acima_meta", "Acima da meta de CMV"], ["negativa", "Margem negativa"], ["incompleta", "Informações incompletas"]];
const temSabores = (itens) => finais(itens).some((i) => /\b(160|500) ?ML\b/.test(semAcento(i.nome)) && !i.revenda);
export function visoesRentabilidade(itens) {
  const l = [["ranking", "Ranking"]];
  if (finais(itens).some(ehBuffet)) l.push(["buffet", "Buffet por quilo"]);
  if (temSabores(itens)) l.push(["sabores", "Sabores e tamanhos"]);
  return l;
}

export function telaRentabilidade({ itens, estado: s, limite, simulador, meta = null, editarMeta = false }) {
  const visoes = visoesRentabilidade(itens);
  const visao = visoes.some(([k]) => k === s.visao) ? s.visao : "ranking";
  const cab = `${topo("CMV e rentabilidade", "Margem bruta é preço menos ingredientes e embalagem. Não é lucro líquido: não desconta aluguel, folha nem impostos.", `<button class="c2-btn c2-btn-sec" data-area-ir="precificacao">Simular preço</button>`)}
    ${visoes.length > 1 ? `<div class="c3-seg" role="group" aria-label="Visão">${visoes.map(([k, r]) => `<button type="button" data-c3-visao="${k}" aria-pressed="${k === visao}">${r}</button>`).join("")}</div>` : ""}`;
  const metaHtml = campoMeta(meta, editarMeta);
  if (visao === "buffet") return `${cab}<div class="c3-filtros">${metaHtml}</div>${tabelaBuffet(itens, s, meta)}`;
  if (visao === "sabores") return `${cab}<div class="c3-filtros">${metaHtml}</div>${matrizSabores(itens, meta)}`;
  const linhas = linhasDe(itens).filter((l) => l.i.disponibilidade !== "inativo");
  const o = s.ordem === "acima_meta" && meta == null ? "maior_cmv" : s.ordem;
  const usa = o === "acima_meta" ? linhas.filter((l) => l.c.cmv != null && l.c.cmv > meta) : o === "incompleta" ? linhas.filter((l) => l.c.cmv == null) : o === "negativa" ? linhas.filter((l) => l.c.margem != null && l.c.margem < 0) : linhas.filter((l) => (o === "maior_custo" ? l.c.custo != null && !l.c.unidadeCusto : l.c.cmv != null));
  const chave = { maior_margem: ["margemPct", -1], menor_margem: ["margemPct", 1], maior_cmv: ["cmv", -1], acima_meta: ["cmv", -1], maior_custo: ["custo", -1], negativa: ["margem", 1], incompleta: ["nome", 1] }[o];
  const l = ordenarLinhas(usa, chave[0], chave[1]);
  const vis = l.slice(0, limite);
  const direto = (x) => (x.c.origem !== "buffet" && x.c.custo != null && x.i.mao_de_obra != null ? x.c.custo + x.i.mao_de_obra : null);
  return `${cab}<div class="c3-filtros">${campo("Classificar por", `<select data-c3-filtro="ordem">${opcoes(ORDENS_RENT.filter(([k]) => k !== "acima_meta" || meta != null), o)}</select>`)}${metaHtml}</div>
  <p class="c3-contagem">${l.length} produto${l.length === 1 ? "" : "s"}</p>
  ${!l.length ? vazio(o === "negativa" ? "Nenhum produto com margem negativa" : "Nada nesta classificação", o === "negativa" ? "Entre os produtos com custo e preço, todos deixam margem." : "Ainda não há dados suficientes.") : `<div class="c3-envolve"><table class="c3-tabela">
    <thead><tr><th scope="col">Produto</th><th scope="col" class="c3-num">Preço</th><th scope="col" class="c3-num">Ingredientes</th><th scope="col" class="c3-num">Embalagem</th><th scope="col" class="c3-num">CMV</th><th scope="col" class="c3-num">Margem bruta</th><th scope="col" class="c3-num">Mão de obra</th><th scope="col" class="c3-num">Custo direto</th><th scope="col" class="c3-num">Saldo após custos diretos</th></tr></thead>
    <tbody>${vis.map((x) => { const { i, c } = x; const emb = c.origem === "buffet" ? null : i.custo_embalagem; const d = direto(x); const r = c.origem === "referencia" ? "c3-ref" : "";
      return `<tr><th scope="row" data-rotulo="Produto"><button class="c3-nome" data-acao="abrir-ficha" data-id="${E(i.id)}">${E(i.nome)}</button><small>${E(o === "incompleta" ? (c.custo == null ? (i.sem_composicao ? "Falta a receita" : "Falta o custo") : "Falta o preço") : x.mod)}</small></th>
      <td data-rotulo="Preço" class="c3-num ${r}">${dado(c.preco, moeda)}${marca(c.origem)}</td>
      <td data-rotulo="Ingredientes" class="c3-num">${dado(c.custo == null ? null : c.custo - (emb ?? 0), moeda)}</td>
      <td data-rotulo="Embalagem" class="c3-num">${dado(c.custo == null ? null : emb, moeda)}</td>
      <td data-rotulo="CMV" class="c3-num ${r}">${dado(c.cmv, (v) => pct(v, 1))}${marcaMeta(c.cmv, meta)}</td>
      <td data-rotulo="Margem bruta" class="c3-num ${r} ${c.margem < 0 ? "c3-ruim" : ""}">${dado(c.margem, moeda)}<small>${c.margemPct != null ? ` ${pct(c.margemPct, 0)}` : ""}</small></td>
      <td data-rotulo="Mão de obra" class="c3-num">${dado(c.origem === "buffet" ? null : i.mao_de_obra, moeda)}</td>
      <td data-rotulo="Custo direto" class="c3-num">${dado(d, moeda)}</td>
      <td data-rotulo="Saldo após custos diretos" class="c3-num ${r}">${dado(d == null || c.preco == null ? null : c.preco - d, moeda)}</td></tr>`; }).join("")}</tbody></table></div>`}
  ${l.length > vis.length ? `<div class="c3-mais"><button class="c2-btn c2-btn-sec" data-c3="mais">Mostrar mais ${Math.min(50, l.length - vis.length)}</button></div>` : ""}
  ${simulador ?? ""}`;
}

const PESO_ORIGEM = { autorizado: "Autorizado", declarado_no_nome: "Declarado no nome", ficha: "Rendimento da ficha" };
function tabelaBuffet(itens, s, meta) {
  const l = finais(itens).filter((i) => ehBuffet(i) && i.disponibilidade !== "inativo");
  const faixas = l[0]?.buffet.faixas ?? [];
  const t = Math.min(s.tarifa, faixas.length - 1);
  const linhas = l.map((i) => ({ i, c: comercial(i, t) })).sort((a, b) => b.c.cmv - a.c.cmv);
  const acima = meta == null ? null : linhas.filter((x) => x.c.cmv > meta).length;
  return `<ul class="c3-tarifas" aria-label="Tarifa do buffet">${faixas.map((f, k) => `<li><button type="button" data-c3-tarifa="${k}" aria-pressed="${k === t}"><span>${E(f.rotulo)}</span><strong>${moeda(f.preco_kg)}<small>/kg</small></strong></button></li>`).join("")}</ul>
  <p class="c3-nota">Cada linha é a rentabilidade daquele item sozinho, se vendido na tarifa escolhida. Não é o resultado do buffet, que depende do que cada cliente serve. Nenhum peso desta lista foi conferido em balança pelo sistema.${acima == null ? "" : ` <b>${acima} de ${linhas.length} itens acima da meta nesta tarifa.</b>`}</p>
  <div class="c3-envolve"><table class="c3-tabela"><thead><tr><th scope="col">Item</th><th scope="col">Origem do peso</th><th scope="col" class="c3-num">Custo por kg</th><th scope="col" class="c3-num">CMV</th><th scope="col" class="c3-num">Margem por kg</th><th scope="col" class="c3-num">Margem %</th></tr></thead>
  <tbody>${linhas.map(({ i, c }) => `<tr><th scope="row" data-rotulo="Item"><button class="c3-nome" data-acao="abrir-ficha" data-id="${E(i.id)}">${E(i.nome)}</button></th>
    <td data-rotulo="Origem do peso">${E(PESO_ORIGEM[i.peso_origem] ?? "Rendimento da ficha")}</td><td data-rotulo="Custo por kg" class="c3-num">${moeda(c.custo)}${refCusto(i)}</td>
    <td data-rotulo="CMV" class="c3-num ${c.cmv > 100 ? "c3-ruim" : ""}">${pct(c.cmv, 1)}${marcaMeta(c.cmv, meta)}</td><td data-rotulo="Margem por kg" class="c3-num ${c.margem < 0 ? "c3-ruim" : ""}">${moeda(c.margem)}</td><td data-rotulo="Margem %" class="c3-num ${c.margem < 0 ? "c3-ruim" : ""}">${pct(c.margemPct, 1)}</td></tr>`).join("")}</tbody></table></div>`;
}

const SINONIMOS = [[/ RECEITA NOVA\b/, ""], [/^CHOCOLATE BELGA ZERO( ADICAO DE ACUCARES)?$/, "BELGA ZERO"], [/^CHEESE ?CAKE FRUTAS VERMELHAS$/, "CHEESE CAKE DE FRUTAS VERMELHAS"], [/^CHEESECAKE ZERO$/, "CHEESE CAKE ZERO"], [/^MARACUJA$/, "MARACUJA"], [/^CARMELO SALGADO$/, "CARAMELO SALGADO"], [/^FLOCOS DE NUTELA$/, "FLOCOS DE NUTELLA"]];
/** Sabor, tamanho e canal a partir do nome do item (só para organizar a tela). */
export function saborDe(nome) {
  let n = semAcento(nome).replace(/\s+/g, " ").trim();
  const canal = /DELIVERY/.test(n) ? "delivery" : "balcao";
  const tamanho = /\b160 ?ML\b|POTE 160/.test(n) ? "160" : /\b500 ?ML\b/.test(n) ? "500" : null;
  n = n.replace(/\bDELIVERY\b/g, "").replace(/\bPOTE\b/g, "").replace(/\b(160|500) ?ML\b/g, "").replace(/\b160\b/g, "").replace(/\s+/g, " ").trim();
  for (const [re, para] of SINONIMOS) n = n.replace(re, para).trim();
  return { sabor: n, tamanho, canal };
}
const COLS_SABOR = [["balcao", "160", "Balcão 160 ml"], ["balcao", "500", "Balcão 500 ml"], ["delivery", "160", "Delivery 160 ml"], ["delivery", "500", "Delivery 500 ml"]];
function matrizSabores(itens, meta) {
  const g = new Map();
  for (const i of finais(itens).filter((x) => x.disponibilidade !== "inativo" && !x.revenda)) {
    const s = saborDe(i.nome); const x = g.get(s.sabor) ?? { sabor: s.sabor, base: null, cel: {} };
    if (s.tamanho) x.cel[`${s.canal}-${s.tamanho}`] = i; else if (PESO.includes(i.unidade_rendimento)) x.base = i;
    g.set(s.sabor, x);
  }
  const linhas = [...g.values()].filter((x) => Object.keys(x.cel).length).sort((a, b) => a.sabor.localeCompare(b.sabor, "pt-BR"));
  const cel = (i) => { if (!i) return '<span class="c3-nd">—</span>'; const c = comercial(i);
    if (i.sem_composicao) return `<button class="c3-cel" data-acao="abrir-ficha" data-id="${E(i.id)}"><span class="c3-pend">peso pendente</span><small>${c.preco != null ? moeda(c.preco) : "sem preço"}</small></button>`;
    return `<button class="c3-cel" data-acao="abrir-ficha" data-id="${E(i.id)}"><span>${custoTxt(c)}${refCusto(i)}</span><small>${c.preco != null ? `${moeda(c.preco)}${c.origem === "referencia" ? " ref." : ""} · CMV ${c.cmv != null ? pct(c.cmv, 0) : "—"}` : "sem preço"}</small>${marcaMeta(c.cmv, meta)}</button>`; };
  return `<p class="c3-nota">Um sabor tem uma receita-base (custo por quilo) e potes por tamanho e canal. Onde falta o peso servido, o custo não é calculado.</p>
  <div class="c3-envolve"><table class="c3-tabela c3-matriz"><thead><tr><th scope="col">Sabor</th><th scope="col" class="c3-num">Receita-base</th>${COLS_SABOR.map(([, , r]) => `<th scope="col" class="c3-num">${r}</th>`).join("")}</tr></thead>
  <tbody>${linhas.map((x) => `<tr><th scope="row" data-rotulo="Sabor">${E(x.sabor)}</th><td data-rotulo="Receita-base" class="c3-num">${x.base ? `<button class="c3-cel" data-acao="abrir-ficha" data-id="${E(x.base.id)}"><span>${custoTxt(comercial(x.base))}</span></button>` : '<span class="c3-nd">—</span>'}</td>
    ${COLS_SABOR.map(([canal, tam, r]) => `<td data-rotulo="${r}" class="c3-num">${cel(x.cel[`${canal}-${tam}`])}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
