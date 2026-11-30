// Estrutura VISUAL COMPARTILHADA das fontes de faturamento (iFood, SWF, SAIPOS, 99Food) — 30/11/2026.
// Só apresentação: os números vêm prontos do servidor. Aqui há somente soma/proporção de valores JÁ calculados (aritmética de
// inteiros, nunca ponto flutuante) para exibir indicadores do período filtrado. Ausência de informação NUNCA vira zero:
// dia sem dado aparece como "sem dado" e valor desconhecido aparece como "—" / "Não informado".
import { dataBR, esc, moeda, percentual } from "./formatar.js";

// ------------------------------------------------------------------------------------------------- aritmética de exibição
/** Percentual JÁ calculado pelo servidor (centésimos de ponto): aqui só se formata. Ausente → "—" (nunca 0%). */
export const pc = (centesimos) => (typeof centesimos === "number" ? percentual(centesimos) : "—");
/** Valor compacto para eixos de gráfico (apresentação). */
export function compacto(centavos) {
  const n = Math.abs(centavos) / 100;
  const t = n >= 1000 ? `${(n / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : n.toLocaleString("pt-BR", { maximumFractionDigits: 0 });
  return `${centavos < 0 ? "−" : ""}R$ ${t}`;
}
const dia2 = (iso) => iso.slice(8, 10);

// ------------------------------------------------------------------------------------------------- blocos simples
export const selo = (rotulo, classe, titulo = "") => `<span class="selo selo--${classe}"${titulo ? ` title="${esc(titulo)}"` : ""}>${esc(rotulo)}</span>`;
export const valor = (c, classe = "") => `<span class="valor${c === null || c === undefined ? " valor--desconhecido" : c < 0 ? " valor--negativo" : ""}${classe ? ` ${classe}` : ""}">${esc(c === null || c === undefined ? "Não informado" : moeda(c))}</span>`;

/** Cabeçalho contextual da fonte: título, o que a fonte é (uma linha), situação e competência. */
export function cabecalhoFonte({ titulo, subtitulo, selos = "" }) {
  return `<header class="cabecalho cabecalho--fonte"><div><h1>${esc(titulo)}</h1><p class="subtitulo">${subtitulo}</p></div>${selos ? `<div class="cabecalho-selos">${selos}</div>` : ""}</header>`;
}

/** Abas da fonte (todas usam data-aba-canal, tratado por um só ponto do app). */
export function abasFonte(abas, atual, nome) {
  return `<nav class="abas abas--botoes abas--fonte" aria-label="Seções de ${esc(nome)}">${abas.map(([k, t]) => `<button type="button" data-aba-canal="${k}"${k === atual ? ' aria-current="page"' : ""}>${esc(t)}</button>`).join("")}</nav>`;
}

/** Filtro de período GLOBAL da fonte: vale para todas as abas (a aba atual é preservada). Vazio = competência inteira. */
export function filtroDePeriodo(rota, aba, f, competencia) {
  const mes = /^\d{4}-\d{2}$/.test(competencia ?? "") ? competencia : "";
  const ult = mes ? `${mes}-${String(new Date(Number(mes.slice(0, 4)), Number(mes.slice(5)), 0).getDate()).padStart(2, "0")}` : "";
  return `<form class="filtros-locais filtros-locais--fonte" data-filtro-local="${esc(rota)}" aria-label="Período da fonte"><input type="hidden" name="aba" value="${esc(aba)}">
<label>De <input type="date" name="inicio" value="${esc(f.inicio ?? "")}"${mes ? ` min="${mes}-01" max="${ult}"` : ""}></label>
<label>Até <input type="date" name="fim" value="${esc(f.fim ?? "")}"${mes ? ` min="${mes}-01" max="${ult}"` : ""}></label>
<button type="submit" class="botao">Aplicar</button>${f.inicio || f.fim ? `<button type="button" class="botao-link" data-limpar-periodo>Mês inteiro</button>` : ""}</form>`;
}
/** Recorta a série diária ao período escolhido (apresentação). */
export const recortar = (serie, f) => serie.filter((x) => (!f.inicio || x.data >= f.inicio) && (!f.fim || x.data <= f.fim));

// ------------------------------------------------------------------------------------------------- indicadores
/**
 * Indicador compacto. `variacao` só aparece quando existe base comparável (`anterior` informado e diferente de zero);
 * sem base, não há seta nem percentual inventado.
 */
export function kpi({ rotulo, valor: v, nota = "", ajuda = "", destaque = false, variacao = null, bom = "alto" }) {
  let delta = "";
  if (variacao && typeof variacao.variacaoCentesimos === "number" && typeof variacao.diferencaCentavos === "number") {
    const dif = variacao.diferencaCentavos;
    const melhor = bom === "alto" ? dif > 0 : dif < 0;
    delta = `<span class="kpi-delta kpi-delta--${dif === 0 ? "neutro" : melhor ? "bom" : "ruim"}" title="${esc(variacao.titulo ?? "Variação em relação ao período de comparação")}">${dif > 0 ? "▲" : dif < 0 ? "▼" : "="} ${esc(percentual(Math.abs(variacao.variacaoCentesimos)))}</span>`;
  }
  const texto = typeof v === "number" ? moeda(v) : v;
  return `<div class="kpi${destaque ? " kpi--destaque" : ""}"><span class="kpi-rotulo">${esc(rotulo)}${ajuda ? ` <details class="explica explica--kpi"><summary aria-label="Explicação: ${esc(rotulo)}"><span aria-hidden="true">i</span></summary><p>${esc(ajuda)}</p></details>` : ""}</span>
<strong class="kpi-valor${typeof v === "number" && v < 0 ? " valor--negativo" : ""}">${typeof v === "number" || v === null || v === undefined ? (v === null || v === undefined ? '<span class="valor--desconhecido">Não informado</span>' : esc(texto)) : v}</strong>${delta}${nota ? `<span class="kpi-nota">${esc(nota)}</span>` : ""}</div>`;
}
export const faixaKpis = (lista, rotulo) => `<section class="kpis" aria-label="${esc(rotulo)}">${lista.join("")}</section>`;

// ------------------------------------------------------------------------------------------------- gráficos (SVG, sem biblioteca)
/**
 * Evolução diária em colunas. `serie` = [{ data, valor }] (valor null = SEM DADO: marca vazia, nunca coluna zero).
 * Cada coluna abre a gaveta do dia (data-gaveta-dia). Tabela equivalente fica em <details> (acessibilidade).
 */
export function graficoEvolucao({ titulo, descricao, serie, competencia, classe = "ifood", rotuloValor = "Valor", unidade = "moeda" }) {
  const fmt = unidade === "inteiro" ? (v) => String(v) : moeda;
  const fmtEixo = unidade === "inteiro" ? (v) => String(v) : compacto;
  const [ano, mes] = competencia.split("-").map(Number);
  const dias = new Date(ano, mes, 0).getDate();
  const W = 720, H = 220, mE = 88, mD = 8, mT = 10, mB = 26;
  const comValor = serie.filter((x) => x.valor !== null && x.valor !== undefined);
  if (!comValor.length) return semDados("Sem dados diários neste período", "Nenhum dia aplicado no período. Ausência de dado não significa faturamento zero.");
  const max = Math.max(...comValor.map((x) => x.valor), 1);
  const min = Math.min(0, ...comValor.map((x) => x.valor));
  const amp = max - min || 1;
  const larg = (W - mE - mD) / dias;
  const y = (v) => mT + (H - mT - mB) * (1 - (v - min) / amp);
  const grades = [0, 0.5, 1].map((t) => { const v = Math.round(min + amp * t); return `<g><line x1="${mE}" x2="${W - mD}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="graf-grade"/><text x="${mE - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" class="graf-eixo">${esc(fmtEixo(v))}</text></g>`; }).join("");
  const porDia = new Map(serie.map((x) => [x.data, x]));
  const colunas = [];
  for (let d = 1; d <= dias; d += 1) {
    const data = `${competencia}-${String(d).padStart(2, "0")}`;
    const x = mE + (d - 1) * larg;
    const p = porDia.get(data);
    const rot = d === 1 || d % 5 === 0 || d === dias ? `<text x="${(x + larg / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" class="graf-eixo">${d}</text>` : "";
    if (!p || p.valor === null || p.valor === undefined) {
      colunas.push(`<g><rect x="${(x + 1).toFixed(1)}" y="${y(0) - 3}" width="${Math.max(larg - 2, 1).toFixed(1)}" height="3" class="graf-sem-dado"><title>${esc(dataBR(data))}: sem dado (não significa zero)</title></rect>${rot}</g>`);
      continue;
    }
    const topo = y(Math.max(p.valor, 0)), base = y(0), h = Math.max(Math.abs(base - y(p.valor)), 1);
    colunas.push(`<g><rect x="${(x + 1).toFixed(1)}" y="${(p.valor >= 0 ? topo : base).toFixed(1)}" width="${Math.max(larg - 2, 1).toFixed(1)}" height="${h.toFixed(1)}" rx="1.5" class="graf-coluna graf-coluna--${classe}" tabindex="0" role="button" data-gaveta-dia="${esc(data)}" aria-label="${esc(dataBR(data))}: ${esc(fmt(p.valor))}. Abrir detalhe do dia"><title>${esc(dataBR(data))}: ${esc(fmt(p.valor))}</title></rect>${rot}</g>`);
  }
  const tabela = `<details class="graf-tabela"><summary>Ver como tabela</summary><div class="tabela-rolavel"><table class="tabela"><caption class="sr">${esc(titulo)}</caption><thead><tr><th scope="col">Dia</th><th scope="col">${esc(rotuloValor)}</th></tr></thead><tbody>${comValor.map((x) => `<tr><td>${esc(dataBR(x.data))}</td><td class="num">${esc(fmt(x.valor))}</td></tr>`).join("")}</tbody></table></div></details>`;
  return `<figure class="grafico"><figcaption><strong>${esc(titulo)}</strong>${descricao ? `<span class="nota">${esc(descricao)}</span>` : ""}</figcaption>
<svg viewBox="0 0 ${W} ${H}" class="graf-svg" role="group" aria-label="${esc(titulo)}">${grades}${colunas.join("")}</svg>
<p class="graf-legenda"><span class="graf-chave graf-chave--${classe}"></span>${esc(rotuloValor)} · <span class="graf-chave graf-chave--vazio"></span>dia sem dado</p>${tabela}</figure>`;
}

/**
 * Composição: barra horizontal empilhada + legenda com valor e % da base. `partes` = [{ rotulo, centavos, classe }]; partes sem
 * valor (null) entram na legenda como "não informado" e NÃO entram na barra.
 */
export function composicao({ titulo, base, partes, nota = "" }) {
  const com = partes.filter((p) => typeof p.centavos === "number" && p.centavos !== 0);
  const barra = com.length ? `<div class="comp-barra" role="img" aria-label="${esc(titulo)}: ${esc(com.map((p) => `${p.rotulo} ${pc(p.centesimos)}`).join("; "))}">${com.map((p, i) => `<span class="comp-seg comp-seg--${p.classe ?? i % 6}" data-peso="${Math.abs(p.centavos)}" title="${esc(p.rotulo)}: ${esc(moeda(p.centavos))}"></span>`).join("")}</div>` : "";
  const lista = partes.map((p, i) => `<li><span class="comp-chave comp-seg--${p.classe ?? com.indexOf(p) % 6}"></span><span class="comp-rotulo">${esc(p.rotulo)}</span><span class="comp-valor">${typeof p.centavos === "number" ? esc(moeda(p.centavos)) : '<span class="valor--desconhecido">Não informado</span>'}</span><span class="comp-pct">${esc(pc(p.centesimos))}</span></li>`).join("");
  return `<section class="card card--comp" aria-label="${esc(titulo)}"><h2>${esc(titulo)}</h2>${barra}<ul class="comp-lista">${lista}</ul>${nota ? `<p class="nota">${esc(nota)}</p>` : ""}</section>`;
}

/**
 * Do bruto ao líquido (cascata). `passos` = [{ rotulo, centavos, tipo: "total" | "menos" }]: o primeiro é o ponto de partida e
 * o último, o resultado informado pela FONTE. Cada passo "menos" mostra quanto do bruto ele consome. Não recalcula o líquido:
 * a diferença entre a soma dos passos e o líquido da fonte, se houver, aparece como "outros / não explicado".
 */
export function cascata({ titulo, passos, nota = "" }) {
  const inicio = passos[0]?.centavos;
  if (!inicio || inicio <= 0) return semDados(titulo, "Sem base de faturamento para demonstrar o caminho até o líquido.");
  let acumulado = 0;
  const linhas = passos.map((p) => {
    const c = Math.abs(p.centavos ?? 0);
    let antes = 0, tam = 0;
    if (p.tipo === "total") { antes = 0; tam = Math.max(Math.min(c, inicio), 0); acumulado = c; } else { antes = Math.max(acumulado - c, 0); tam = Math.min(c, acumulado); acumulado = antes; }
    const resto = Math.max(inicio - antes - tam, 0);
    return `<li class="casc-linha casc-linha--${p.tipo}"><span class="casc-rotulo">${esc(p.rotulo)}</span><span class="casc-trilho" aria-hidden="true"><span class="casc-vazio" data-peso="${antes}"></span><span class="casc-barra" data-peso="${tam || 1}"></span><span class="casc-vazio" data-peso="${resto}"></span></span><span class="casc-valor">${p.centavos === null || p.centavos === undefined ? '<span class="valor--desconhecido">Não informado</span>' : esc(`${p.tipo === "menos" ? "−" : ""}${moeda(Math.abs(p.centavos))}`)}</span><span class="casc-pct">${p.centavos === null || p.centavos === undefined ? "—" : esc(pc(p.centesimos))}</span></li>`;
  }).join("");
  return `<section class="card card--cascata" aria-label="${esc(titulo)}"><h2>${esc(titulo)}</h2><ol class="casc">${linhas}</ol>${nota ? `<p class="nota">${esc(nota)}</p>` : ""}</section>`;
}

// ------------------------------------------------------------------------------------------------- tabelas e listas
/**
 * Tabela analítica. colunas: [{ t, f(linha) → html, num?: true, cls? }]; `rodape` = linha de totais (html por coluna).
 * `gaveta(linha)` devolve o data-gaveta-dia do clique na linha (quando houver detalhe).
 */
export function tabela({ legenda, colunas, linhas, rodape = null, vazio = "Nenhum registro no período.", gaveta = null }) {
  if (!linhas.length) return semDados(legenda, vazio);
  const cab = colunas.map((c) => `<th scope="col" class="${c.num ? "num" : "esquerda"}">${esc(c.t)}</th>`).join("") + (gaveta ? '<th scope="col"><span class="sr">Detalhe</span></th>' : "");
  const corpo = linhas.map((l) => `<tr>${colunas.map((c) => `<td data-rotulo="${esc(c.t)}" class="${c.num ? "num" : "esquerda"}"><span class="cel">${c.f(l)}</span></td>`).join("")}${gaveta ? `<td data-rotulo="Detalhe"><button type="button" class="botao-link" data-gaveta-dia="${esc(gaveta(l))}">Detalhar</button></td>` : ""}</tr>`).join("");
  const pe = rodape ? `<tfoot><tr>${colunas.map((c, i) => `<td class="${c.num ? "num" : "esquerda"}">${rodape[i] ?? ""}</td>`).join("")}${gaveta ? "<td></td>" : ""}</tr></tfoot>` : "";
  return `<div class="tabela-rolavel"><table class="tabela tabela--analitica tabela--cartoes"><caption class="sr">${esc(legenda)}</caption><thead><tr>${cab}</tr></thead><tbody>${corpo}</tbody>${pe}</table></div>`;
}

/** Alertas DETERMINÍSTICOS: cada um nasce de um fato presente nos dados e diz onde resolver. Sem alerta = bloco não aparece. */
export function alertas(lista, titulo = "Pontos de atenção") {
  if (!lista.length) return "";
  const ordem = { erro: 0, alerta: 1, info: 2 };
  const ordenada = [...lista].sort((a, b) => ordem[a.nivel] - ordem[b.nivel]);
  return `<section class="card card--alertas-fonte" aria-label="${esc(titulo)}"><h2>${esc(titulo)}</h2><ul class="alertas-fonte">${ordenada.map((a) => `<li class="alerta-fonte alerta-fonte--${a.nivel}"><span class="alerta-fonte-icone" aria-hidden="true">${a.nivel === "erro" ? "!" : a.nivel === "alerta" ? "▲" : "i"}</span><span class="alerta-fonte-texto">${esc(a.texto)}${a.relatorio ? ` <span class="nota">Para resolver: ${esc(a.relatorio)}.</span>` : ""}</span>${a.aba ? `<button type="button" class="botao-link" data-aba-canal="${esc(a.aba)}">${esc(a.rotuloAcao ?? "Ver")}</button>` : ""}</li>`).join("")}</ul></section>`;
}

// ------------------------------------------------------------------------------------------------- estados
export const semDados = (titulo, texto, acao = "") => `<section class="estado estado--vazio" role="status"><h3>${esc(titulo)}</h3><p>${esc(texto)}</p>${acao}</section>`;
export const carregando = (texto = "Carregando…") => `<section class="estado estado--carregando" role="status" aria-live="polite"><p>${esc(texto)}</p></section>`;
export const erro = (texto) => `<section class="estado estado--erro" role="alert"><h3>Não foi possível carregar</h3><p>${esc(texto)}</p></section>`;
export const ausenciaDeCobertura = (texto, relatorio) => `<section class="estado estado--cobertura" role="status"><h3>Sem cobertura</h3><p>${esc(texto)}</p>${relatorio ? `<p class="nota">Relatório necessário: ${esc(relatorio)}.</p>` : ""}</section>`;

// ------------------------------------------------------------------------------------------------- gaveta lateral (conteúdo)
/** Conteúdo de uma gaveta: título, linhas rótulo/valor e rodapé. O contêiner (#painel) é o mesmo dos demais detalhes. */
export function gaveta({ titulo, subtitulo = "", linhas = [], notas = [] }) {
  return `<div class="painel-cabeca"><h2 id="painel-titulo">${esc(titulo)}</h2><button type="button" class="botao-fechar" data-fechar-painel aria-label="Fechar detalhe">×</button></div>
${subtitulo ? `<p class="nota">${esc(subtitulo)}</p>` : ""}<dl class="ficha gaveta-ficha">${linhas.map(([r, v, cls]) => `<dt>${esc(r)}</dt><dd${cls ? ` class="${cls}"` : ""}>${v}</dd>`).join("")}</dl>${notas.map((n) => `<p class="nota">${esc(n)}</p>`).join("")}`;
}

// ------------------------------------------------------------------------------------------------- comparação entre períodos
const ROTULO_CAMPO = Object.freeze({
  brutoCentavos: "Faturamento bruto", liquidoCentavos: "Líquido informado", pedidos: "Pedidos", comissoesCentavos: "Comissões", taxasCentavos: "Taxas", promocoesLojaCentavos: "Promoções da loja",
  resultadoPreliminarCentavos: "Resultado apurado", repasseInformadoCentavos: "Repasse informado", vendas: "Vendas", descontosCentavos: "Descontos",
  faturamentoTodosCanaisCentavos: "Faturamento (todos os canais)", produtosCentavos: "Produtos", entregasCentavos: "Entregas",
});
// campo em que SUBIR é ruim (deduções): a seta fica "ruim" quando aumenta
const SUBIR_E_RUIM = new Set(["comissoesCentavos", "taxasCentavos", "promocoesLojaCentavos", "descontosCentavos"]);
const VALOR_CAMPO = (campo, v) => (typeof v !== "number" ? '<span class="valor--desconhecido">—</span>' : campo.endsWith("Centavos") ? valor(v) : esc(String(v)));
function celulaVariacao(campo, x) {
  if (!x || typeof x.diferencaCentavos !== "number") return '<span class="nota">—</span>';
  const dif = x.diferencaCentavos;
  const bom = SUBIR_E_RUIM.has(campo) ? dif < 0 : dif > 0;
  const seta = dif === 0 ? "=" : dif > 0 ? "▲" : "▼";
  const pcto = typeof x.variacaoCentesimos === "number" ? ` ${esc(percentual(Math.abs(x.variacaoCentesimos)))}` : "";
  return `<span class="kpi-delta kpi-delta--${dif === 0 ? "neutro" : bom ? "bom" : "ruim"}" title="${esc(campo.endsWith("Centavos") ? moeda(dif) : String(dif))}">${seta}${pcto}</span>`;
}
/**
 * Comparação com outros períodos (período imediatamente anterior, mesmo período do mês anterior e do ano anterior). TUDO calculado no
 * servidor por dias pareados: dia sem dado nunca vira zero e, quando não dá para comparar, o MOTIVO aparece. `dados` = resposta
 * de `/comparacao-fonte`; `erro` isola a falha ao próprio cartão (o resto da Visão Geral continua).
 */
export function comparacaoFonte({ dados, erro: msg = null }) {
  if (msg) return `<section class="card card--comparacao" aria-label="Comparação com outros períodos"><h2>Comparação com outros períodos</h2>${erro(msg)}</section>`;
  if (!dados) return "";
  const blocos = (dados.comparacoes ?? []).map((c) => {
    if (!c.comparavel) return `<section class="comp-periodo comp-periodo--nao"><h3>${esc(c.rotulo)}</h3><p class="nota">Não comparável: ${esc(c.motivo)}</p></section>`;
    const linhas = dados.campos.map((campo) => ({ campo, ...c.variacoes[campo] }));
    return `<section class="comp-periodo"><h3>${esc(c.rotulo)}</h3>${c.motivo ? `<p class="nota">${esc(c.motivo)}</p>` : `<p class="nota">${c.diasPareados} dia(s) comparados.</p>`}${tabela({
      legenda: `Comparação — ${c.rotulo}`, linhas,
      colunas: [{ t: "Indicador", f: (l) => esc(ROTULO_CAMPO[l.campo] ?? l.campo) }, { t: "Período", num: true, f: (l) => VALOR_CAMPO(l.campo, l.atualCentavos) }, { t: "Referência", num: true, f: (l) => VALOR_CAMPO(l.campo, l.referenciaCentavos) }, { t: "Variação", num: true, f: (l) => celulaVariacao(l.campo, l) }],
    })}</section>`;
  }).join("");
  return `<section class="card card--comparacao" aria-label="Comparação com outros períodos"><h2>Comparação com outros períodos</h2><p class="nota">${esc(dados.observacao ?? "Só entram os dias que têm dado nos dois períodos; dia sem dado não é zero.")}</p><div class="grade-comparacao">${blocos}</div></section>`;
}
