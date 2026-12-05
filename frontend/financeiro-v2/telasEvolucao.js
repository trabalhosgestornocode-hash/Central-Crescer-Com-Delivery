// Financeiro 3.0 (rodada final, 03/12/2026) — evolução mensal, comparativo (análises vertical e horizontal), resumo executivo e
// PAINEL DE INTEGRIDADE da DRE. Funções PURAS: tudo chega pronto do servidor (/evolucao, /dre, /visao-geral) — valores, % do bruto,
// variações, margens e até a geometria do gráfico (milésimos). A tela não soma, não subtrai e não divide dinheiro.
import { competencia, esc, moeda, percentual, sistemaDeLoja } from "./formatar.js";

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
/** "2026-11" → "nov/26" (só texto). */
export const mesCurto = (c) => (typeof c === "string" && /^\d{4}-\d{2}$/.test(c) ? `${MESES[Number(c.slice(5, 7)) - 1]}/${c.slice(2, 4)}` : String(c ?? ""));
const valor = (c) => `<span class="${c === null || c === undefined ? "valor valor--desconhecido" : c < 0 ? "valor valor--negativo" : "valor"}">${esc(moeda(c))}</span>`;
/** Variação já calculada no servidor (centésimos de ponto): sinal explícito; sem base → "—". */
export function variacao(v, { inverter = false } = {}) {
  if (!v) return '<span class="var var--nd" title="Sem base de comparação">—</span>';
  const p = v.centesimosDePonto;
  const sobe = v.centavos > 0;
  const bom = v.centavos === 0 ? null : inverter ? !sobe : sobe;
  const texto = p === null ? `${sobe ? "+" : ""}${moeda(v.centavos)}` : `${p > 0 ? "+" : ""}${percentual(p)}`;
  return `<span class="var${bom === null ? "" : bom ? " var--bom" : " var--ruim"}" title="${esc(`Variação contra o mês anterior: ${v.centavos > 0 ? "+" : ""}${moeda(v.centavos)}`)}">${esc(texto)}</span>`;
}
// Linhas cujo aumento é RUIM (custos e deduções são negativos: "subir" = ficar menos negativo = bom; a cor segue o efeito no resultado).
const LINHAS_CURTAS = Object.freeze({
  FATURAMENTO_BRUTO_PROPRIO: "Faturamento bruto", DEDUCOES_COMERCIAIS: "Deduções dos canais e meios de pagamento", RECEITA_LIQUIDA_COMERCIAL: "Receita líquida gerencial",
  CUSTOS_OPERACIONAIS: "CMV / custos operacionais", RESULTADO_APOS_CUSTOS: "Lucro bruto gerencial", DESPESAS_OPERACIONAIS: "Despesas operacionais",
  RESULTADO_FINANCEIRO: "Resultado financeiro", DEMAIS_EFEITOS_GERENCIAIS: "Demais efeitos", RESULTADO_GERENCIAL: "Resultado líquido",
});
const SUBTOTAIS = new Set(["RECEITA_LIQUIDA_COMERCIAL", "RESULTADO_APOS_CUSTOS", "RESULTADO_GERENCIAL"]);
const ESTADO_MES = (m) => (m.indisponivel ? ["indisponível", "erro"] : m.semRegistros ? ["sem dados", "neutro"] : m.estadoDaCompetencia === "FECHAMENTO_HOMOLOGADO" ? ["homologada", "ok"] : (m.integridade?.revisar ?? 0) > 0 || m.completude?.margemConfiavel === false ? ["incompleta", "alerta"] : ["provisória", "info"]);

// ------------------------------------------------------------------------------------------- resumo executivo
/** Faixa de indicadores do topo (DRE e Visão Geral): valores e margens prontos do servidor; margem não confiável é marcada. */
export function resumoExecutivo(resumo, { compacto = false } = {}) {
  if (!resumo) return "";
  const I = Object.fromEntries(resumo.itens.map((i) => [i.codigo, i]));
  const provisoria = resumo.confiavel?.margem === false;
  const margem = (rotulo, c) => `<span class="re-margem${provisoria ? " re-margem--provisoria" : ""}">${esc(rotulo)} ${c === null || c === undefined ? "—" : esc(percentual(c))}</span>`;
  const card = (codigo, extra = "", destaque = false) => {
    const i = I[codigo];
    if (!i) return "";
    const tom = i.valorCentavos === null ? "desconhecido" : i.valorCentavos < 0 && ["LUCRO_BRUTO", "RESULTADO_OPERACIONAL", "RESULTADO_LIQUIDO"].includes(codigo) ? "ruim" : ["LUCRO_BRUTO", "RESULTADO_OPERACIONAL", "RESULTADO_LIQUIDO"].includes(codigo) ? "bom" : "neutro";
    return `<article class="kpi kpi--${tom}${destaque ? " kpi--destaque" : ""}" data-resumo="${esc(codigo)}"><p class="kpi-rotulo">${esc(i.nome)}</p><p class="kpi-valor">${valor(i.valorCentavos)}</p><p class="kpi-sub">${i.centesimosDoBruto === null ? "" : `${esc(percentual(i.centesimosDoBruto))} do bruto`}${extra}</p></article>`;
  };
  const itens = compacto
    ? ["RECEITA_BRUTA", "DEDUCOES", "RECEITA_LIQUIDA", "LUCRO_BRUTO", "RESULTADO_LIQUIDO"]
    : ["RECEITA_BRUTA", "DEDUCOES", "RECEITA_LIQUIDA", "CMV", "LUCRO_BRUTO", "DESPESAS_OPERACIONAIS", "RESULTADO_OPERACIONAL", "RESULTADO_LIQUIDO"];
  return `<section class="resumo-executivo" aria-labelledby="t-resumo-exec"><h2 class="sr" id="t-resumo-exec">Resumo executivo</h2>
<div class="kpis kpis--${compacto ? "5" : "8"}">${itens.map((c) => card(c, "", c === "RESULTADO_LIQUIDO")).join("")}</div>
<p class="re-margens">${margem("Margem bruta", resumo.margens.bruta)}${margem("Margem operacional", resumo.margens.operacional)}${margem("Margem líquida", resumo.margens.liquida)}${margem("CMV", resumo.margens.cmv)}${provisoria ? '<span class="selo selo--alerta">Margens provisórias: o mês tem dados incompletos</span>' : ""}</p>
</section>`;
}

// ------------------------------------------------------------------------------------------- gráfico de evolução
/** Barras por mês (bruto e resultado) com a geometria do servidor (milésimos). Tabela equivalente para leitores de tela. */
export function graficoEvolucao(ev, { titulo = "Evolução mensal" } = {}) {
  const meses = ev?.meses ?? [];
  if (!meses.length) return `<p class="nota">Sem meses para comparar.</p>`;
  const alturas = meses.flatMap((m) => [m.grafico?.bruto, m.grafico?.resultado]).filter((x) => typeof x === "number");
  const maxPos = Math.max(0, ...alturas);
  const maxNeg = Math.max(0, ...alturas.map((x) => -x));
  const escala = maxPos + maxNeg || 1;
  const H = 150; const topo = 14;
  const base = topo + Math.round((H * maxPos) / escala);
  const larg = 72;
  const barra = (x, mil, classe, rotulo) => {
    if (typeof mil !== "number") return `<rect x="${x}" y="${base - 2}" width="22" height="2" class="gr-vazio"><title>${esc(rotulo)}: sem dados</title></rect>`;
    const h = Math.max(1, Math.round((H * Math.abs(mil)) / escala));
    return `<rect x="${x}" y="${mil >= 0 ? base - h : base}" width="22" height="${h}" rx="3" class="${classe}"><title>${esc(rotulo)}</title></rect>`;
  };
  const L = (m, c) => (m.linhas ?? []).find((l) => l.codigo === c);
  const svg = `<svg class="grafico-evolucao" viewBox="0 0 ${larg * meses.length + 8} ${base + (H - (base - topo)) + 40}" role="img" aria-labelledby="t-gr-ev" preserveAspectRatio="xMidYMid meet">
<title id="t-gr-ev">${esc(titulo)}: faturamento bruto e resultado por mês</title>
<line x1="0" x2="${larg * meses.length + 8}" y1="${base}" y2="${base}" class="gr-eixo"/>
${meses.map((m, i) => {
    const x = 8 + i * larg;
    const [estado, tom] = ESTADO_MES(m);
    const fb = L(m, "FATURAMENTO_BRUTO_PROPRIO")?.valorCentavos ?? null;
    const rg = L(m, "RESULTADO_GERENCIAL")?.valorCentavos ?? null;
    return `<g class="gr-mes gr-mes--${tom}">${barra(x + 6, m.grafico?.bruto, "gr-bruto", `${mesCurto(m.competencia)} — faturamento bruto ${moeda(fb)}`)}${barra(x + 32, m.grafico?.resultado, typeof m.grafico?.resultado === "number" && m.grafico.resultado < 0 ? "gr-resultado gr-resultado--neg" : "gr-resultado", `${mesCurto(m.competencia)} — resultado ${moeda(rg)}`)}
<text x="${x + 30}" y="${base + (H - (base - topo)) + 18}" class="gr-rotulo" text-anchor="middle">${esc(mesCurto(m.competencia))}</text><text x="${x + 30}" y="${base + (H - (base - topo)) + 32}" class="gr-estado gr-estado--${tom}" text-anchor="middle">${esc(estado)}</text></g>`;
  }).join("")}
</svg>`;
  const tabela = `<details class="tecnico"><summary>Ver os números do gráfico</summary><div class="tabela-rolavel"><table class="tabela"><caption class="sr">${esc(titulo)}</caption><thead><tr><th scope="col">Mês</th><th scope="col">Faturamento bruto</th><th scope="col">Receita líquida</th><th scope="col">Resultado</th><th scope="col">Situação</th></tr></thead><tbody>${meses.map((m) => `<tr><th scope="row">${esc(competencia(m.competencia))}</th><td>${valor(L(m, "FATURAMENTO_BRUTO_PROPRIO")?.valorCentavos ?? null)}</td><td>${valor(L(m, "RECEITA_LIQUIDA_COMERCIAL")?.valorCentavos ?? null)}</td><td>${valor(L(m, "RESULTADO_GERENCIAL")?.valorCentavos ?? null)}</td><td>${esc(ESTADO_MES(m)[0])}</td></tr>`).join("")}</tbody></table></div></details>`;
  return `<div class="evolucao">${svg}<p class="gr-legenda"><span class="gr-chave gr-chave--bruto" aria-hidden="true"></span>Faturamento bruto <span class="gr-chave gr-chave--resultado" aria-hidden="true"></span>Resultado <span class="gr-chave gr-chave--neg" aria-hidden="true"></span>Prejuízo</p>${tabela}</div>`;
}

/** Comparativo do mês com o anterior (Visão Geral): variações do servidor. */
export function comparativoComAnterior(ev) {
  const meses = ev?.meses ?? [];
  const atual = meses[meses.length - 1];
  const ant = meses[meses.length - 2];
  if (!atual || !ant) return "";
  const linha = (c) => (atual.linhas ?? []).find((l) => l.codigo === c);
  const linhaAnt = (c) => (ant.linhas ?? []).find((l) => l.codigo === c);
  const itens = ["FATURAMENTO_BRUTO_PROPRIO", "RECEITA_LIQUIDA_COMERCIAL", "RESULTADO_APOS_CUSTOS", "RESULTADO_GERENCIAL"];
  return `<div class="comparativo-anterior"><h3>${esc(mesCurto(atual.competencia))} contra ${esc(mesCurto(ant.competencia))}</h3><ul class="lista-var">${itens.map((c) => `<li><span class="lv-nome">${esc(LINHAS_CURTAS[c])}</span><span class="lv-ant">${valor(linhaAnt(c)?.valorCentavos ?? null)}</span><span class="lv-atual">${valor(linha(c)?.valorCentavos ?? null)}</span>${variacao(linha(c)?.variacao ?? null)}</li>`).join("")}</ul>${ESTADO_MES(atual)[1] === "alerta" || ESTADO_MES(ant)[1] === "alerta" ? '<p class="nota">Há mês incompleto na comparação: a variação pode refletir dados faltando, não desempenho.</p>' : ""}</div>`;
}

// ------------------------------------------------------------------------------------------- comparativo mensal (DRE)
/** Tabela meses × linhas da DRE: valor, análise vertical (% do bruto) e horizontal (variação contra o mês anterior). */
export function comparativoMensal(ev) {
  const meses = ev?.meses ?? [];
  if (!meses.length) return '<p class="nota">Sem meses para comparar.</p>';
  const codigos = (meses.find((m) => (m.linhas ?? []).length)?.linhas ?? []).map((l) => l.codigo);
  if (!codigos.length) return '<p class="nota">Nenhum mês do período tem apuração disponível.</p>';
  const celula = (m, c) => {
    const l = (m.linhas ?? []).find((x) => x.codigo === c);
    if (!l) return '<td class="cm-cel"><span class="valor valor--desconhecido">—</span></td>';
    return `<td class="cm-cel"><span class="cm-valor">${valor(l.valorCentavos)}</span><span class="cm-av" title="Análise vertical: % do faturamento bruto">${l.percentualDoBruto === null ? "" : esc(percentual(l.percentualDoBruto))}</span>${l.semComparacao === "ESTRUTURA_DIFERENTE" ? '<span class="var var--nd" title="Mês homologado na estrutura anterior (custos das plataformas nas despesas): esta linha não é comparável; o resultado é.">estrutura anterior</span>' : variacao(l.variacao, {})}</td>`;
  };
  const margem = (m, k) => (m.resumo?.margens?.[k] === null || m.resumo?.margens?.[k] === undefined ? "—" : percentual(m.resumo.margens[k]));
  return `<div class="tabela-rolavel"><table class="tabela tabela--comparativo"><caption class="sr">DRE por mês: valor, % do bruto e variação contra o mês anterior</caption>
<thead><tr><th scope="col">Linha</th>${meses.map((m) => { const [e, t] = ESTADO_MES(m); return `<th scope="col"><span class="cm-mes">${esc(mesCurto(m.competencia))}</span><span class="selo selo--${t}">${esc(e)}</span></th>`; }).join("")}</tr></thead>
<tbody>${codigos.map((c) => `<tr class="${SUBTOTAIS.has(c) ? "cm-subtotal" : ""}${c === "RESULTADO_GERENCIAL" ? " cm-resultado" : ""}"><th scope="row">${esc(LINHAS_CURTAS[c] ?? c)}</th>${meses.map((m) => celula(m, c)).join("")}</tr>`).join("")}
<tr class="cm-margens"><th scope="row">Margem bruta</th>${meses.map((m) => `<td>${esc(margem(m, "bruta"))}</td>`).join("")}</tr>
<tr class="cm-margens"><th scope="row">Margem operacional</th>${meses.map((m) => `<td>${esc(margem(m, "operacional"))}</td>`).join("")}</tr>
<tr class="cm-margens"><th scope="row">Margem líquida</th>${meses.map((m) => `<td>${esc(margem(m, "liquida"))}</td>`).join("")}</tr>
</tbody></table></div>
<p class="nota">Cada célula: valor · % do faturamento bruto (análise vertical) · variação contra o mês anterior (análise horizontal). Mês incompleto ou provisório está marcado no cabeçalho: compare com cuidado.</p>`;
}

// ------------------------------------------------------------------------------------------- integridade
const SIT = Object.freeze({
  PRESENTE: ["Presente", "ok"], AUSENCIA_ESPERADA: ["Não se aplica", "neutro"], AUSENCIA_COMPROVADA: ["Ausência conferida", "ok"],
  INDISPONIVEL: ["Ainda indisponível", "info"], REVISAR: ["Revisar", "alerta"],
});
const GRUPOS = Object.freeze([["COBERTURA", "Cobertura do faturamento e dos relatórios"], ["CUSTOS", "CMV"], ["DESPESAS", "Despesas operacionais e pessoal"], ["FRANQUIA", "Franquia (royalties e AFSB)"], ["TRIBUTOS", "Tributos"], ["TAXAS", "Taxas e comissões"], ["QUALIDADE", "Lançamentos, classificação, conciliação e competência"]]);
export const ESTADO_DRE = Object.freeze({ PROVISORIA: ["DRE provisória", "alerta"], EM_REVISAO: ["DRE em revisão", "info"], HOMOLOGADA: ["DRE homologada", "ok"] });
export const seloEstadoDre = (integ) => { if (!integ) return ""; const [t, c] = ESTADO_DRE[integ.estado] ?? [integ.estado, "neutro"]; return `<span class="selo selo--${c} selo--estado-dre" data-estado-dre="${esc(integ.estado)}" title="${esc(integ.motivoDoEstado ?? "")}">${esc(t)}</span>`; };
/** A origem do Balcão é o sistema de loja da unidade: na unidade com SWF, a central do SWF (o servidor não sabe qual é). */
const rotaDaOrigem = (rota) => (sistemaDeLoja() === "SWF" ? String(rota).replace(/^#\/saipos/, "#/swf") : rota);
const itemIntegridade = (i) => {
  const [rot, tom] = SIT[i.situacao] ?? [i.situacao, "neutro"];
  const det = (i.detalhes ?? []).length ? `<details class="integ-det"><summary>Ver ${i.detalhes.length} lançamento(s)</summary><ul class="mini">${i.detalhes.map((d) => `<li>${esc(d.descricao ?? "")} · ${esc(moeda(d.valorCentavos))}${d.data ? ` · ${esc(d.data.split("-").reverse().join("/"))}` : ""}${d.lancamentoId ? ` <a class="botao-link" href="#/conferencias?revisar=LANCAMENTO:${esc(d.lancamentoId)}">Revisar</a>` : ""}</li>`).join("")}</ul></details>` : "";
  return `<li class="integ-item integ-item--${tom}" data-integridade="${esc(i.codigo)}" data-situacao="${esc(i.situacao)}"><span class="selo selo--${tom}">${esc(rot)}</span><div class="integ-corpo"><p class="integ-titulo">${esc(i.titulo)}${i.valorCentavos === null || i.valorCentavos === undefined ? "" : ` <span class="integ-valor">${esc(moeda(i.valorCentavos))}</span>`}</p><p class="integ-msg">${esc(i.mensagem)}</p>${det}</div>${i.origem ? `<a class="botao-link integ-origem" href="${esc(rotaDaOrigem(i.origem.rota))}">${esc(i.origem.rotulo)}</a>` : ""}</li>`;
};
/** Painel de integridade da DRE: o que falta, por grupo, com a situação de cada item e a ligação para a origem. */
export function painelIntegridade(integ) {
  if (!integ) return '<p class="nota">O painel de integridade não está disponível nesta versão do servidor.</p>';
  const c = integ.contagem ?? {};
  return `<section class="integridade" aria-labelledby="t-integridade" data-estado-dre="${esc(integ.estado)}">
<div class="integ-topo"><div><h2 id="t-integridade">Integridade da DRE</h2><p class="nota">${esc(integ.motivoDoEstado ?? "")}</p></div>${seloEstadoDre(integ)}</div>
<ul class="integ-contagem" aria-label="Resumo da integridade">${Object.entries(SIT).map(([k, [rot, tom]]) => `<li class="integ-cont integ-cont--${tom}"><strong>${esc(String(c[k] ?? 0))}</strong> ${esc(rot.toLowerCase())}</li>`).join("")}</ul>
${GRUPOS.map(([g, titulo]) => { const itens = integ.itens.filter((i) => i.grupo === g); return itens.length ? `<div class="integ-grupo"><h3>${esc(titulo)}</h3><ul class="integ-lista">${itens.map(itemIntegridade).join("")}</ul></div>` : ""; }).join("")}
<p class="nota">${esc(integ.observacao ?? "")}</p></section>`;
}
/** Central de atenção (Visão Geral): só os itens a revisar, com a origem. */
export function centralDeAtencao(integ, alertas = []) {
  const revisar = (integ?.itens ?? []).filter((i) => i.situacao === "REVISAR");
  const extras = alertas.filter((a) => !revisar.some((r) => r.mensagem === a.mensagem)).slice(0, 4);
  if (!revisar.length && !extras.length) return '<p class="nota">Nada pede atenção nesta competência.</p>';
  return `<ul class="integ-lista integ-lista--atencao">${revisar.map(itemIntegridade).join("")}${extras.map((a) => `<li class="integ-item integ-item--info"><span class="selo selo--info">Conferência</span><div class="integ-corpo"><p class="integ-msg">${esc(a.mensagem)}</p></div><a class="botao-link integ-origem" href="#/conferencias">Central de Conferências</a></li>`).join("")}</ul>`;
}
/** Cobertura das importações (Visão Geral): os itens de cobertura da integridade, por canal. */
export function coberturaDasImportacoes(integ) {
  const itens = (integ?.itens ?? []).filter((i) => i.grupo === "COBERTURA");
  if (!itens.length) return '<p class="nota">Cobertura indisponível nesta versão do servidor.</p>';
  return `<ul class="integ-lista integ-lista--cobertura">${itens.map(itemIntegridade).join("")}</ul>`;
}
