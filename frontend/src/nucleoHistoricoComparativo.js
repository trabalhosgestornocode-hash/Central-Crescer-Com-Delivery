// NÚCLEO MENTORADOS 2.0 — abas "Histórico financeiro" e "Comparativo" (construtores PUROS de HTML, sem DOM nem rede).
// Todos os números saem do mesmo motor de cálculo dos slides (nucleoCalc.js, cópia byte a byte do calc.js do backend):
// a tela, a apresentação e o Excel não têm como divergir. Ausência de dado é "não informado", nunca zero; percentuais
// agregados são ponderados (Σ ÷ Σ); indicadores percentuais variam em p.p.; nada aqui chama algo de "bom" ou "ruim"
// por conta própria nem atribui o resultado à mentoria.

import { escapeHtml as esc } from "./utils.js";
import { icon } from "./icons.js";
import * as K from "./nucleoCalc.js";
import * as F from "./nucleoFormato.js";
import * as G from "./nucleoGraficosAp.js";
import { interpretar, textoEquivalente } from "./nucleoNarrativa.js";

const ROTULO_FONTE = { importacao: "Planilha", dashboard_ifood: "Dashboard iFood" };
const vazio = (titulo, texto) => `<div class="nm-vazio" role="status"><h2>${esc(titulo)}</h2><p>${esc(texto)}</p></div>`;

// ---------------------------------------------------------------------------
// Estado das abas (vive no controlador; aqui só os padrões e normalização)
// ---------------------------------------------------------------------------
export const estadoHistoricoPadrao = () => ({ agrup: "trimestre", visao: "calendario", metrica: "valorVendas", abertos: new Set() });
export const estadoComparativoPadrao = () => ({ preset: null, personalizado: false, atualInicio: "", atualFim: "", refInicio: "", refFim: "", indicadorMes: "valorVendas", erro: null });

const METRICAS_ORDEM = ["valorVendas", "taxasComissoes", "servicosPromocoes", "taxasEntregadores", "pctTaxasComissoes", "pctServicosPromocoes", "pctTaxasMaisServicos", "pctTaxasEntregadores", "pctCustosIfoodTotal", "qtdPedidos", "ticketMedio", "novosClientes"];
const META_DA_METRICA = { pctTaxasComissoes: "taxasComissoes", pctServicosPromocoes: "servicosPromocoes", pctTaxasMaisServicos: "taxasMaisServicos" };

const fmtMetrica = (tipo, v) => F.valorIndicador(tipo, v);
const fmtGrafico = (tipo) => (tipo === "percentual" ? G.fmtPct : tipo === "quantidade" ? G.fmtNum : G.fmtReaisCompacto);

/** Valor agregado de uma métrica num intervalo já agregado (resumoAgregado / agregar). */
export function valorAgregado(agg, chave) {
  if (!agg) return null;
  switch (chave) {
    case "valorVendas": case "taxasComissoes": case "servicosPromocoes": case "taxasEntregadores": case "qtdPedidos": case "novosClientes": return agg.totais?.[chave]?.total ?? null;
    case "ticketMedio": return agg.ticketMedio?.valor ?? null;
    case "pctTaxasComissoes": return agg.percentuais?.taxasComissoes?.pct ?? null;
    case "pctServicosPromocoes": return agg.percentuais?.servicosPromocoes?.pct ?? null;
    case "pctTaxasMaisServicos": return agg.percentuais?.taxasMaisServicos?.pct ?? null;
    case "pctTaxasEntregadores": return agg.percentuais?.taxasEntregadores?.pct ?? null;
    case "pctCustosIfoodTotal": return agg.percentuais?.custosIfoodTotal?.pct ?? null;
    default: return null;
  }
}
const mesesComDadoDaMetrica = (agg, chave) => {
  if (!agg) return 0;
  if (agg.totais?.[chave]) return agg.totais[chave].mesesComDado;
  if (chave === "ticketMedio") return agg.ticketMedio?.meses ?? 0;
  const mapa = { pctTaxasComissoes: "taxasComissoes", pctServicosPromocoes: "servicosPromocoes", pctTaxasMaisServicos: "taxasMaisServicos", pctTaxasEntregadores: "taxasEntregadores", pctCustosIfoodTotal: "custosIfoodTotal" };
  return agg.percentuais?.[mapa[chave]]?.meses ?? 0;
};
const ehAditiva = (chave) => ["valorVendas", "taxasComissoes", "servicosPromocoes", "taxasEntregadores", "qtdPedidos", "novosClientes"].includes(chave);

const mesAtualFechado = (p) => (p.analise?.mesCorrente ? K.somarMeses(p.analise.mesCorrente, -1) : null);
function faixaDaSerie(p) {
  const comDado = (p.serie ?? []).filter((m) => m.valorVendas != null || m.qtdPedidos != null).map((m) => m.mes).sort();
  if (!comDado.length) return null;
  return { primeiro: comDado[0], ultimo: comDado.at(-1) };
}
const grupoDoMes = (ym, entrada) => {
  if (!entrada) return "mentoria";
  const e = entrada.slice(0, 7);
  if (ym >= e) return "mentoria";
  if (ym >= K.somarMeses(e, -12)) return "antes";
  return "fora";
};

/** Marcos que aparecem nos gráficos: entrada e mudanças de modelo operacional. */
export function marcosDoPerfil(p, meses) {
  const marcos = [];
  const entrada = p.participante?.data_entrada?.slice(0, 7);
  if (entrada && meses.includes(entrada) && entrada !== meses[0]) marcos.push({ mes: entrada, rotulo: "Início da mentoria", tipo: "entrada" });
  for (const m of p.analise?.mudancas ?? []) if (meses.includes(m.mes)) marcos.push({ mes: m.mes, rotulo: `${K.ROTULO_MODELO[m.para] ?? m.para} desde ${F.mesCurto(m.mes)}`, tipo: "mudanca" });
  return marcos;
}

const segmentado = (rotulo, chave, opcoes, atual, extra = "") => `<div class="nm-ctrl" role="group" aria-label="${esc(rotulo)}"><span class="nm-ctrl__rot">${esc(rotulo)}</span><span class="nm-seg">${opcoes.map(([v, r]) => `<button type="button" class="nm-seg__b" data-${chave}="${esc(v)}" aria-pressed="${String(v === atual)}"${extra}>${esc(r)}</button>`).join("")}</span></div>`;
const celula = (valor, subtexto = "") => `<td class="nm-num">${valor ?? F.NA}${subtexto ? `<span class="nm-sub">${subtexto}</span>` : ""}</td>`;

// ---------------------------------------------------------------------------
// HISTÓRICO FINANCEIRO 2.0
// ---------------------------------------------------------------------------

/** Grupos exibidos na tabela: calendário (mês, trimestre, semestre, ano) ou os ciclos da mentoria. */
export function gruposDoHistorico(p, est, faixa) {
  const serie = p.serie ?? [];
  const fim = est.agrup === "mes" ? (faixa.ultimo) : (mesAtualFechado(p) && faixa.ultimo > mesAtualFechado(p) ? mesAtualFechado(p) : faixa.ultimo);
  if (est.visao === "ciclo") {
    const per = p.analise?.periodos;
    if (!per?.antes) return { grupos: [], aviso: "A data de entrada na mentoria ainda não foi confirmada: os ciclos da mentoria ficam disponíveis depois do cadastro." };
    const base = [{ id: "ciclo:antes", rotulo: "Antes da mentoria", inicio: per.antes.inicio, fim: per.antes.fim, parcial: false, tipoCiclo: "antes" }, ...per.ciclos.map((c) => ({ id: `ciclo:${c.id}`, rotulo: c.rotulo, inicio: c.inicio, fim: c.fim, parcial: c.parcial, tipoCiclo: "mentoria" }))];
    return { grupos: base.map((g) => ({ ...g, meses: K.distanciaMeses(g.inicio, g.fim), agregado: K.resumoAgregado(K.agregar(serie, g.inicio, g.fim)) })) };
  }
  return { grupos: K.agruparSerie(serie, { inicio: faixa.primeiro, fim, tipo: est.agrup }) };
}

function linhaDeDados(m) {
  // Valores de UM mês, no mesmo formato dos agregados.
  const v = (c) => K.valorDoMes(m, c);
  return {
    vendas: v("valorVendas"), media: v("valorVendas"), taxas: v("taxasComissoes"), pTaxas: v("pctTaxasComissoes"), serv: v("servicosPromocoes"), pServ: v("pctServicosPromocoes"),
    pTS: v("pctTaxasMaisServicos"), ent: v("taxasEntregadores"), pEnt: v("pctTaxasEntregadores"), ped: v("qtdPedidos"), ticket: v("ticketMedio"), novos: v("novosClientes"),
  };
}
function linhaDeAgregado(a) {
  return {
    vendas: a.totais.valorVendas.total, media: a.mediaMensalVendas, taxas: a.totais.taxasComissoes.total, pTaxas: a.percentuais.taxasComissoes.pct, serv: a.totais.servicosPromocoes.total, pServ: a.percentuais.servicosPromocoes.pct,
    pTS: a.percentuais.taxasMaisServicos.pct, ent: a.totais.taxasEntregadores.total, pEnt: a.percentuais.taxasEntregadores.pct, ped: a.totais.qtdPedidos.total, ticket: a.ticketMedio.valor, novos: a.totais.novosClientes.total,
  };
}

function colunasDaLinha(l, { metaTS, cobertura = null } = {}) {
  const acima = metaTS != null && l.pTS != null && l.pTS > metaTS;
  return `${celula(F.reais(l.vendas))}${celula(F.reais(l.media))}
    ${celula(F.reais(l.taxas), F.pct(l.pTaxas) ?? "")}${celula(F.reais(l.serv), F.pct(l.pServ) ?? "")}
    ${celula(F.pct(l.pTS), acima ? `<span class="nm-alerta">acima da meta de ${F.pct(metaTS, 0)}</span>` : "")}
    ${celula(F.reais(l.ent), F.pct(l.pEnt) ?? "")}${celula(F.num(l.ped), cobertura?.ped ?? "")}${celula(F.reais(l.ticket))}${celula(F.num(l.novos), cobertura?.novos ?? "")}`;
}

function origemTxt(f) {
  const partes = [];
  if (f.importacao) partes.push(`${f.importacao} planilha`);
  if (f.dashboard_ifood) partes.push(`${f.dashboard_ifood} Dashboard`);
  if (f.semDado) partes.push(`${f.semDado} sem dado`);
  return partes.join(" · ") || "sem dado";
}

function tabelaGrupos(p, est, grupos, faixa) {
  const serie = p.serie ?? [];
  const por = new Map(serie.map((m) => [m.mes, m]));
  const metaTS = p.metas?.maximos?.taxasMaisServicos ?? null;
  const linhas = [];
  grupos.forEach((g, i) => {
    const a = g.agregado, l = linhaDeAgregado(a);
    const ant = i > 0 ? grupos[i - 1].agregado : null;
    const vs = ant && a.mediaMensalVendas != null && ant.mediaMensalVendas != null ? K.variacao(a.mediaMensalVendas, ant.mediaMensalVendas).percentual : null;
    const comDado = a.totais.valorVendas.mesesComDado, esperados = g.meses;
    const incompleto = comDado < esperados;
    const aberto = est.abertos.has(g.id);
    const expansivel = g.meses > 1;
    const fontes = K.fontesDoIntervalo(serie, g.inicio, g.fim);
    const cobertura = { ped: a.totais.qtdPedidos.mesesComDado && a.totais.qtdPedidos.mesesComDado < esperados ? `${a.totais.qtdPedidos.mesesComDado} de ${esperados} meses` : "", novos: a.totais.novosClientes.mesesComDado && a.totais.novosClientes.mesesComDado < esperados ? `${a.totais.novosClientes.mesesComDado} de ${esperados} meses` : "" };
    const emAndamento = p.analise?.mesCorrente && g.fim >= p.analise.mesCorrente;
    linhas.push(`<tr class="nm-hist-grupo${g.tipoCiclo === "antes" ? " nm-hist-grupo--antes" : ""}">
      <th scope="row">${expansivel ? `<button type="button" class="nm-hist-abrir" data-nm-hist-abrir="${esc(g.id)}" aria-expanded="${aberto}"><span aria-hidden="true">${icon(aberto ? "chevron-down" : "chevron-right", { size: 14 })}</span><span class="nm-hist-abrir__r">${esc(g.rotulo)}</span></button>` : `<span class="nm-hist-abrir__r nm-hist-abrir__r--solo">${esc(g.rotulo)}</span>`}
        <span class="nm-sub">${F.intervalo(g.inicio, g.fim)} · ${F.mesesTxt(g.meses)}${g.parcial ? " · parcial" : ""}${emAndamento ? " · mês corrente em andamento" : ""}</span></th>
      ${colunasDaLinha(l, { metaTS, cobertura })}
      <td class="nm-num">${vs == null ? F.NA : F.pctSinal(vs)}<span class="nm-sub">média mensal vs grupo anterior</span></td>
      <td class="nm-cobertura-cel">${incompleto ? `<span class="nm-selo nm-selo--warn">incompleto · ${comDado}/${esperados}</span>` : `<span class="nm-selo nm-selo--ok">${comDado}/${esperados} meses</span>`}<span class="nm-sub">${esc(origemTxt(fontes))}</span></td>
    </tr>`);
    if (aberto && expansivel) {
      for (const ym of K.listaMeses(g.inicio, g.fim)) {
        const m = por.get(ym);
        const lm = linhaDeDados(m);
        const sem = m == null || m.valorVendas == null;
        const origem = m?.fontes?.financeiro ?? m?.fonte ?? null;
        linhas.push(`<tr class="nm-hist-mes"><th scope="row"><span class="nm-hist-mes__r">${F.mesCurto(ym)}</span>${p.analise?.mesCorrente && ym >= p.analise.mesCorrente ? '<span class="nm-sub">em andamento</span>' : ""}</th>
          ${colunasDaLinha(lm, { metaTS })}<td class="nm-num"></td><td>${sem ? '<span class="nm-selo nm-selo--muted">sem dado</span>' : `<span class="nm-sub">${esc(ROTULO_FONTE[origem] ?? origem ?? "—")}</span>`}</td></tr>`);
      }
    }
  });
  const total = K.resumoAgregado(K.agregar(serie, grupos[0].inicio, grupos.at(-1).fim));
  const lt = linhaDeAgregado(total);
  return `<div class="nm-tabela-wrap nm-tabela-wrap--hist"><table class="nm-tabela nm-tabela--densa nm-tabela--hist">
    <caption class="nm-sr">Histórico financeiro por ${esc(est.visao === "ciclo" ? "ciclo da mentoria" : K.AGRUPAMENTOS[est.agrup].toLowerCase())}</caption>
    <thead><tr><th scope="col">Período</th><th scope="col" class="nm-num">Vendas no iFood</th><th scope="col" class="nm-num">Média mensal</th><th scope="col" class="nm-num">Taxas e comissões <span class="nm-sub">R$ · % das vendas</span></th><th scope="col" class="nm-num">Serviços e promoções <span class="nm-sub">R$ · % das vendas</span></th><th scope="col" class="nm-num">Taxas + serviços <span class="nm-sub">% das vendas</span></th><th scope="col" class="nm-num">Entregadores <span class="nm-sub">R$ · % das vendas</span></th><th scope="col" class="nm-num">Pedidos</th><th scope="col" class="nm-num">Ticket médio</th><th scope="col" class="nm-num">Novos clientes</th><th scope="col" class="nm-num">Vs anterior</th><th scope="col">Cobertura e origem</th></tr></thead>
    <tbody>${linhas.join("")}</tbody>
    <tfoot><tr class="nm-hist-total"><th scope="row">Total do período exibido<span class="nm-sub">${F.intervalo(grupos[0].inicio, grupos.at(-1).fim)} · percentuais ponderados</span></th>${colunasDaLinha(lt, { metaTS })}<td class="nm-num"></td><td></td></tr></tfoot>
  </table></div>`;
}

function graficoDoHistorico(p, est, faixa) {
  const meta = K.METRICAS[est.metrica] ?? K.METRICAS.valorVendas;
  const fim = est.agrup === "mes" ? faixa.ultimo : (mesAtualFechado(p) && faixa.ultimo > mesAtualFechado(p) ? mesAtualFechado(p) : faixa.ultimo);
  const meses = K.listaMeses(faixa.primeiro, fim);
  const por = new Map((p.serie ?? []).map((m) => [m.mes, m]));
  const entrada = p.participante?.data_entrada ?? null;
  const pontos = meses.map((ym) => ({ mes: ym, valor: K.valorDoMes(por.get(ym), est.metrica), grupo: grupoDoMes(ym, entrada) }));
  const marcos = marcosDoPerfil(p, meses);
  const fmt = fmtGrafico(meta.tipo);
  const metaPct = META_DA_METRICA[est.metrica] ? p.metas?.maximos?.[META_DA_METRICA[est.metrica]] : null;
  if (!pontos.some((x) => x.valor != null)) return `<p class="nm-muted">Sem dados de “${esc(meta.rotulo)}” no período.</p>`;
  const grafico = meta.tipo === "percentual"
    ? G.linhaMensal({ meses, series: [{ classe: "mentoria", pontos }], titulo: `${meta.rotulo}, mês a mês`, fmt, meta: metaPct ?? null, metaRotulo: metaPct != null ? `meta: até ${F.pct(metaPct, 0)}` : "", marcos, altura: 420, largura: 1300 })
    : G.barrasMensais({ pontos, titulo: `${meta.rotulo}, mês a mês`, fmt, marcos, altura: 420, largura: 1300, medias: !!entrada && ehAditiva(est.metrica) });
  return grafico;
}

function cartoesDaMetrica(p, est, faixa) {
  const meta = K.METRICAS[est.metrica] ?? K.METRICAS.valorVendas;
  const fim = mesAtualFechado(p) && faixa.ultimo > mesAtualFechado(p) ? mesAtualFechado(p) : faixa.ultimo;
  const agg = K.resumoAgregado(K.agregar(p.serie ?? [], faixa.primeiro, fim));
  const total = valorAgregado(agg, est.metrica), n = mesesComDadoDaMetrica(agg, est.metrica);
  const rk = K.rankingMeses(p.serie ?? [], faixa.primeiro, fim, est.metrica);
  const media = ehAditiva(est.metrica) && total != null && n ? Math.round(total / n) : null;
  const f = (v) => fmtMetrica(meta.tipo, v);
  const rotuloTotal = ehAditiva(est.metrica) ? "Total no período" : meta.tipo === "percentual" ? "No período (ponderado)" : "No período";
  const item = (rot, valor, detalhe) => `<div class="nm-kpi"><span class="nm-kpi__rotulo">${esc(rot)}</span><span class="nm-kpi__valor nm-num">${valor ?? F.NA}</span>${detalhe ? `<span class="nm-kpi__detalhe">${detalhe}</span>` : ""}</div>`;
  const sentido = meta.melhor === "menor" ? "menor valor" : meta.melhor === "maior" ? "maior valor" : "maior valor";
  return `<div class="nm-kpis nm-kpis--hist">
    ${item(rotuloTotal, f(total), `${n} de ${K.listaMeses(faixa.primeiro, fim).length} meses com dado · ${F.intervalo(faixa.primeiro, fim)}`)}
    ${item("Média mensal", media != null ? f(media) : null, media != null ? "total ÷ meses com dado" : "não se aplica a esta métrica")}
    ${item("Melhor mês", rk.melhor ? f(rk.melhor.valor) : null, rk.melhor ? `${F.mesLongo(rk.melhor.mes)} · ${meta.melhor === "neutro" ? "maior valor" : sentido === "menor valor" ? "menor peso" : "maior valor"}` : "")}
    ${item("Pior mês", rk.pior ? f(rk.pior.valor) : null, rk.pior ? `${F.mesLongo(rk.pior.mes)} · ${meta.melhor === "neutro" ? "menor valor" : sentido === "menor valor" ? "maior peso" : "menor valor"}` : "")}
  </div>${meta.melhor === "neutro" ? `<p class="nm-sub">Para custos em reais, “melhor” e “pior” indicam apenas o menor e o maior valor: custo maior pode acompanhar vendas maiores. A leitura justa é o peso sobre as vendas.</p>` : ""}`;
}

function metasDoHistorico(p, faixa) {
  const maximos = p.metas?.maximos ?? {};
  const itens = [["pctTaxasComissoes", "taxasComissoes"], ["pctServicosPromocoes", "servicosPromocoes"], ["pctTaxasMaisServicos", "taxasMaisServicos"]].filter(([, m]) => maximos[m] != null);
  if (!itens.length) return "";
  const fim = mesAtualFechado(p) && faixa.ultimo > mesAtualFechado(p) ? mesAtualFechado(p) : faixa.ultimo;
  const meses = K.listaMeses(faixa.primeiro, fim);
  const por = new Map((p.serie ?? []).map((m) => [m.mes, m]));
  const agg = K.resumoAgregado(K.agregar(p.serie ?? [], faixa.primeiro, fim));
  return `<div class="nm-bloco"><h2>Metas × realizado no histórico</h2>
    <div class="nm-tabela-wrap"><table class="nm-tabela nm-tabela--compacta"><caption class="nm-sr">Metas de custo sobre as vendas</caption>
    <thead><tr><th scope="col">Indicador</th><th scope="col" class="nm-num">Meta (máximo)</th><th scope="col" class="nm-num">Realizado no período</th><th scope="col" class="nm-num">Meses acima da meta</th></tr></thead><tbody>
    ${itens.map(([chave, m]) => { const real = valorAgregado(agg, chave); const mv = meses.map((ym) => K.valorDoMes(por.get(ym), chave)).filter((v) => v != null); const acima = mv.filter((v) => v > maximos[m]).length;
      return `<tr><th scope="row">${esc(K.METRICAS[chave].rotulo)}</th>${celula(F.pct(maximos[m], 0))}${celula(F.pct(real), real == null ? "" : real > maximos[m] ? "acima da meta no total" : "dentro da meta no total")}${celula(mv.length ? `${acima} de ${mv.length}` : null)}</tr>`; }).join("")}
    </tbody></table></div><p class="nm-sub">Meta de custo é um teto: o realizado do período todo pode estar dentro dela com meses isolados acima, e vice-versa.</p></div>`;
}

function marcosDoHistorico(p) {
  const itens = [];
  if (p.participante?.data_entrada) itens.push({ data: p.participante.data_entrada, rotulo: "Entrada na mentoria", tipo: "Marco" });
  for (const m of p.analise?.mudancas ?? []) itens.push({ data: `${m.mes}-01`, rotulo: m.texto, tipo: "Mudança operacional" });
  for (const r of p.registros ?? []) if (!r.privado && ["estrategia", "diagnostico", "evidencia"].includes(r.tipo)) itens.push({ data: r.data_registro, rotulo: r.titulo, tipo: r.tipo === "estrategia" ? "Estratégia" : r.tipo === "diagnostico" ? "Diagnóstico" : "Evidência" });
  itens.sort((a, b) => a.data.localeCompare(b.data));
  if (!itens.length) return "";
  return `<div class="nm-bloco"><h2>Marcos e ações no período</h2><ol class="nm-marcos">${itens.map((x) => `<li><span class="nm-marcos__data nm-num">${F.dataBr(x.data)}</span><span class="nm-marcos__tipo">${esc(x.tipo)}</span><span>${esc(x.rotulo)}</span></li>`).join("")}</ol>
    <p class="nm-sub">Registros privados não aparecem aqui. Os marcos dão contexto temporal; não provam que uma ação causou a mudança nos números.</p></div>`;
}

function qualidadeDosDados(p, faixa) {
  const fim = mesAtualFechado(p) && faixa.ultimo > mesAtualFechado(p) ? mesAtualFechado(p) : faixa.ultimo;
  const meses = K.listaMeses(faixa.primeiro, fim);
  const por = new Map((p.serie ?? []).map((m) => [m.mes, m]));
  const semVendas = meses.filter((ym) => por.get(ym)?.valorVendas == null);
  const semCustos = meses.filter((ym) => por.get(ym)?.valorVendas != null && (por.get(ym).taxasComissoes == null || por.get(ym).servicosPromocoes == null));
  const semDesempenho = meses.filter((ym) => por.get(ym)?.qtdPedidos == null);
  const lista = (arr) => (arr.length > 8 ? `${arr.slice(0, 8).map(F.mesCurto).join(", ")} e mais ${arr.length - 8}` : arr.map(F.mesCurto).join(", "));
  const linhas = [];
  if (semVendas.length) linhas.push(`<li><strong>${semVendas.length} mês(es) sem vendas informadas:</strong> ${esc(lista(semVendas))}. Ficam fora dos totais e das médias; nunca valem zero.</li>`);
  if (semCustos.length) linhas.push(`<li><strong>${semCustos.length} mês(es) com vendas mas sem taxas ou serviços:</strong> ${esc(lista(semCustos))}. Os percentuais ponderados ignoram esses meses.</li>`);
  if (semDesempenho.length) linhas.push(`<li><strong>Pedidos, ticket médio e novos clientes</strong> existem em ${meses.length - semDesempenho.length} de ${meses.length} meses (aba Desempenho do iFood). Onde faltam, aparecem como “não informado”.</li>`);
  const div = (p.divergencias ?? []).filter((d) => !d.resolvidaPor).length;
  if (div) linhas.push(`<li><strong>${div} divergência(s) entre planilha e Dashboard iFood</strong> ainda sem escolha registrada (use “Escolher fonte”).</li>`);
  if (p.analise?.mesCorrente) linhas.push(`<li><strong>${F.mesLongo(p.analise.mesCorrente)} está em andamento:</strong> fica fora de trimestres, semestres, anos e ciclos; aparece apenas no agrupamento por mês.</li>`);
  if (!linhas.length) return `<div class="nm-bloco"><h2>Qualidade dos dados</h2><p class="nm-muted">Todos os meses do período têm vendas, custos e desempenho informados e não há divergências abertas.</p></div>`;
  return `<div class="nm-bloco"><h2>Qualidade dos dados</h2><ul class="nm-qualidade">${linhas.join("")}</ul></div>`;
}

function fontesEFormulas(p, faixa) {
  const fim = faixa.ultimo;
  const f = K.fontesDoIntervalo(p.serie ?? [], faixa.primeiro, fim);
  return `<details class="nm-bloco nm-detalhe"><summary>Fontes e fórmulas</summary>
    <p class="nm-muted">Meses por origem (grupo financeiro): ${esc(origemTxt(f))}. Fonte padrão: <strong>${esc(ROTULO_FONTE[p.fontes?.preferencial] ?? "—")}</strong>. “Vendas” é o valor das vendas no extrato financeiro do iFood — não é o faturamento total da empresa. Quando planilha e Dashboard divergem, só uma fonte vale por mês; nunca são somadas.</p>
    <dl class="nm-formulas">${METRICAS_ORDEM.map((k) => `<div><dt>${esc(K.METRICAS[k].rotulo)}</dt><dd>${esc(K.FORMULAS[k] ?? "")}</dd></div>`).join("")}</dl></details>`;
}

/** Corpo da aba Histórico financeiro (o cabeçalho de fontes, escolhas e importações fica a cargo de quem chama). */
export function htmlHistoricoCorpo(p, est = estadoHistoricoPadrao()) {
  const faixa = faixaDaSerie(p);
  if (!faixa) return vazio("Sem histórico", "Nenhum mês com dados ainda. Importe a planilha de histórico ou aguarde os lançamentos do Dashboard iFood.");
  const { grupos, aviso } = gruposDoHistorico(p, est, faixa);
  const meta = K.METRICAS[est.metrica] ?? K.METRICAS.valorVendas;
  const controles = `<div class="nm-controles" role="region" aria-label="Opções do histórico">
    ${segmentado("Visão", "nm-hist-visao", [["calendario", "Ano-calendário"], ["ciclo", "Ciclos da mentoria"]], est.visao)}
    ${est.visao === "calendario" ? segmentado("Agrupar por", "nm-hist-agrup", Object.entries(K.AGRUPAMENTOS), est.agrup) : ""}
    <div class="nm-ctrl"><label class="nm-ctrl__rot" for="nm-hist-metrica">Indicador do gráfico</label><select id="nm-hist-metrica" class="nm-select" data-nm-hist-metrica>${METRICAS_ORDEM.map((k) => `<option value="${k}"${k === est.metrica ? " selected" : ""}>${esc(K.METRICAS[k].rotulo)}</option>`).join("")}</select></div>
    <div class="nm-ctrl nm-ctrl--acoes"><button type="button" class="nm-btn nm-btn--quieto" data-nm-hist-abrir-todos>Expandir tudo</button><button type="button" class="nm-btn nm-btn--quieto" data-nm-hist-fechar-todos>Recolher tudo</button>
      <button type="button" class="nm-btn" data-nm-exportar-historico>${icon("download", { size: 14 })}Excel</button><button type="button" class="nm-btn" data-nm-pdf-historico>${icon("printer", { size: 14 })}PDF</button></div>
  </div>`;
  return `${controles}
  ${aviso ? `<p class="nm-contexto">${esc(aviso)}</p>` : ""}
  <div class="nm-bloco nm-gx"><div class="nm-bloco__cab"><h2>${esc(meta.rotulo)}, mês a mês</h2><ul class="nm-legenda"><li><span class="nm-chave nm-g-antes"></span>Antes da mentoria</li><li><span class="nm-chave nm-g-mentoria"></span>Durante a mentoria</li><li><span class="nm-chave nm-chave--vazio"></span>Não informado</li></ul></div>
    ${cartoesDaMetrica(p, est, faixa)}
    ${graficoDoHistorico(p, est, faixa)}<div class="nm-dica" role="status" aria-live="polite" hidden></div>
    <p class="nm-sub">Linhas tracejadas verticais: início da mentoria e mudanças de modelo operacional. Meses sem dado são marcações tracejadas, nunca barras zeradas.</p></div>
  ${grupos.length ? `<div class="nm-bloco nm-bloco--tabela"><div class="nm-bloco__cab"><h2>${est.visao === "ciclo" ? "Ciclos da mentoria" : `Por ${esc(K.AGRUPAMENTOS[est.agrup].toLowerCase())}`}</h2><span class="nm-sub">Use a seta de cada linha para abrir os meses. R$ e % das vendas aparecem lado a lado.</span></div>${tabelaGrupos(p, est, grupos, faixa)}</div>` : ""}
  ${metasDoHistorico(p, faixa)}
  ${marcosDoHistorico(p)}
  ${qualidadeDosDados(p, faixa)}
  ${fontesEFormulas(p, faixa)}`;
}

// ---------------------------------------------------------------------------
// COMPARATIVO 2.0
// ---------------------------------------------------------------------------
const mesValido = (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v ?? "");

/** Períodos oferecidos (12 meses antes, ano-calendário de entrada, ciclos, anos, últimos 12 meses). */
export function presetsDoComparativo(p) {
  const ultimo = p.analise?.ultimoMesComDado ?? mesAtualFechado(p);
  if (!ultimo) return [];
  return K.periodosPredefinidos({ dataEntrada: p.participante?.data_entrada ?? null, ultimoMesFechado: ultimo, serie: p.serie ?? [] });
}

/** Resolve a seleção (predefinida ou personalizada) em { atual, referencia, rotulo } ou { erro }. */
export function resolverComparativo(p, est, presets) {
  if (est.personalizado) {
    const { atualInicio, atualFim, refInicio, refFim } = est;
    if (![atualInicio, atualFim].every(mesValido)) return { erro: "Informe o início e o fim do período atual." };
    if (atualInicio > atualFim) return { erro: "No período atual, o início não pode ser depois do fim." };
    const atual = { inicio: atualInicio, fim: atualFim };
    const n = K.distanciaMeses(atualInicio, atualFim);
    if (n > 36) return { erro: "Compare no máximo 36 meses por vez." };
    let referencia;
    if (refInicio || refFim) {
      if (![refInicio, refFim].every(mesValido)) return { erro: "Informe o início e o fim da referência (ou deixe os dois em branco para usar o período equivalente anterior)." };
      if (K.distanciaMeses(refInicio, refFim) !== n || refInicio > refFim) return { erro: `A referência precisa ter o mesmo número de meses do período atual (${n}).` };
      referencia = { inicio: refInicio, fim: refFim };
    } else referencia = K.referenciaEquivalente(atual);
    if (referencia.fim >= atual.inicio) return { erro: "A referência precisa terminar antes do início do período atual." };
    return { atual, referencia, rotulo: "Período personalizado", automatica: !(refInicio || refFim) };
  }
  const padraoId = p.analise?.comparativos?.[p.analise?.comparativoPrincipal]?.ciclo?.id ?? presets[0]?.id;
  const sel = presets.find((x) => x.id === (est.preset ?? padraoId)) ?? presets[0];
  if (!sel) return { erro: "Ainda não há período com dados para comparar." };
  const referencia = sel.referencia ? { inicio: sel.referencia.inicio, fim: sel.referencia.fim } : K.referenciaEquivalente(sel);
  return { atual: { inicio: sel.inicio, fim: sel.fim }, referencia, rotulo: sel.rotulo, selecionado: sel.id };
}

const ORDEM_CARTOES = ["valorVendas", "mediaMensalVendas", "taxasComissoes", "servicosPromocoes", "pctTaxasMaisServicos", "taxasEntregadores", "pctCustosIfoodTotal", "qtdPedidos", "ticketMedio", "novosClientes"];
const GRUPO_CARTAO = { valorVendas: "Vendas", mediaMensalVendas: "Vendas", taxasComissoes: "Custos do iFood: reais × proporção", servicosPromocoes: "Custos do iFood: reais × proporção", pctTaxasMaisServicos: "Custos do iFood: reais × proporção", taxasEntregadores: "Entregadores (depende do modelo operacional)", pctCustosIfoodTotal: "Entregadores (depende do modelo operacional)", qtdPedidos: "Desempenho", ticketMedio: "Desempenho", novosClientes: "Desempenho" };

function miniGrafico(i, cmp) {
  if (!i.serieAlinhada?.length || !i.serieAlinhada.some((x) => x.atual != null || x.referencia != null)) return "";
  const meses = i.serieAlinhada.map((x) => x.mesAtual);
  return G.linhaMensal({
    meses,
    series: [{ classe: "antes", pontos: i.serieAlinhada.map((x) => ({ mes: x.mesReferencia, valor: x.referencia })) }, { classe: "mentoria", pontos: i.serieAlinhada.map((x) => ({ mes: x.mesAtual, valor: x.atual })) }],
    titulo: `${i.rotulo}: período de referência e período atual, mês a mês`, fmt: fmtGrafico(i.tipo), altura: 300, largura: 640, destacar: false,
  });
}

function origemDoIndicador(i) {
  const t = (f) => origemTxt(f);
  return `Referência: ${t(i.fontes.referencia)}. Período atual: ${t(i.fontes.atual)}.`;
}

function cartaoIndicador(i, ctx) {
  const { cmp, vendasAtual } = ctx;
  const ehPct = i.tipo === "percentual";
  const interp = interpretar(i, { meses: cmp.meses });
  const diffTxt = !i.comparavel ? null : ehPct ? F.pp(i.pontosPercentuais) : F.diferencaIndicador(i.tipo, i.variacaoAbsoluta);
  const prop = i.proporcional;
  const equiv = ehPct && i.comparavel ? textoEquivalente(i, { vendasAtual }) : null;
  const mm = i.mediaMensal;
  return `<article class="nm-ind nm-gx" aria-labelledby="ind-${esc(i.chave)}">
    <header class="nm-ind__cab"><h3 id="ind-${esc(i.chave)}">${esc(i.rotulo)}</h3>
      <span class="nm-selo ${i.cobertura.referencia === i.cobertura.esperados && i.cobertura.atual === i.cobertura.esperados ? "nm-selo--ok" : "nm-selo--warn"}" title="Meses com dado em cada período">cobertura ${i.cobertura.referencia}/${i.cobertura.esperados} · ${i.cobertura.atual}/${i.cobertura.esperados}</span></header>
    <div class="nm-ind__valores">
      <div><span class="nm-ind__rot">Período anterior</span><strong class="nm-num">${fmtMetrica(i.tipo, i.referencia) ?? F.NA}</strong></div>
      <span class="nm-ind__seta" aria-hidden="true">→</span>
      <div><span class="nm-ind__rot">Período atual</span><strong class="nm-num">${fmtMetrica(i.tipo, i.atual) ?? F.NA}</strong></div>
    </div>
    <dl class="nm-ind__dif">
      <div><dt>Diferença${ehPct ? " (pontos percentuais)" : ""}</dt><dd class="nm-num">${diffTxt ?? F.NA}</dd></div>
      ${ehPct ? "" : `<div><dt>Variação percentual</dt><dd class="nm-num">${i.comparavel ? F.pctSinal(i.variacaoPercentual) ?? F.NA : F.NA}</dd></div>`}
      ${mm && mm.referencia != null && mm.atual != null && i.chave !== "mediaMensalVendas" ? `<div><dt>Média mensal</dt><dd class="nm-num">${F.reais(mm.referencia)} → ${F.reais(mm.atual)}<span class="nm-sub">${F.reaisSinal(i.diferencaMedia)} por mês</span></dd></div>` : ""}
    </dl>
    ${prop ? `<div class="nm-ind__prop"><span class="nm-ind__rot">Sobre as vendas</span><strong class="nm-num">${prop.comparavel ? `${F.pct(prop.referencia)} → ${F.pct(prop.atual)} <span class="nm-ind__pp">${F.pp(prop.pontosPercentuais)}</span>` : F.NA}</strong></div>` : ""}
    ${miniGrafico(i, cmp)}
    <p class="nm-ind__leitura">${esc(interp.texto)}</p>
    ${equiv ? `<p class="nm-ind__equiv">${esc(equiv.texto)}</p>` : ""}
    <details class="nm-ind__fonte"><summary>Fonte, fórmula e cobertura</summary><p>${esc(origemDoIndicador(i))}</p>${i.formula ? `<p>${esc(i.formula)}</p>` : ""}${!i.comparavel && i.motivo ? `<p><strong>Por que não compara:</strong> ${esc(i.motivo)}</p>` : ""}</details>
  </article>`;
}

function blocoAbsolutoProporcional(cmp) {
  const linhas = ["taxasComissoes", "servicosPromocoes", "taxasEntregadores"].map((k) => cmp.indicadores.find((i) => i.chave === k)).filter((i) => i?.proporcional?.comparavel && i.comparavel);
  if (!linhas.length) return "";
  const rotuloContraste = { cresce_em_reais_cai_proporcao: "cresce em reais, pesa menos nas vendas", cresce_em_reais_e_proporcao: "cresce em reais e pesa mais nas vendas", cai_em_reais_e_proporcao: "cai em reais e pesa menos nas vendas", cai_em_reais_sobe_proporcao: "cai em reais, mas pesa mais nas vendas", estavel: "estável" };
  return `<div class="nm-bloco"><h2>Crescimento absoluto × proporcional</h2>
    <p class="nm-muted">Quando as vendas crescem, o custo em reais costuma crescer junto sem que isso seja piora: o que mostra se a operação ficou mais leve ou mais pesada é o peso do custo sobre as vendas. As duas leituras andam juntas aqui, lado a lado.</p>
    <div class="nm-tabela-wrap"><table class="nm-tabela nm-tabela--compacta"><caption class="nm-sr">Custos em reais e sobre as vendas</caption>
    <thead><tr><th scope="col">Custo</th><th scope="col" class="nm-num">Em reais (variação)</th><th scope="col" class="nm-num">Sobre as vendas (p.p.)</th><th scope="col">Leitura</th></tr></thead><tbody>
    ${linhas.map((i) => `<tr><th scope="row">${esc(i.rotulo)}</th><td class="nm-num">${F.reaisSinal(i.variacaoAbsoluta)}<span class="nm-sub">${F.pctSinal(i.variacaoPercentual)}</span></td><td class="nm-num">${F.pct(i.proporcional.referencia)} → ${F.pct(i.proporcional.atual)}<span class="nm-sub">${F.pp(i.proporcional.pontosPercentuais)}</span></td><td>${esc(rotuloContraste[i.proporcional.contraste] ?? "")}</td></tr>`).join("")}
    </tbody></table></div>
    <p class="nm-sub">Uma queda proporcional não é economia comprovada: ela diz como o custo se comportou frente às vendas, não que alguém deixou de gastar.</p></div>`;
}

function tabelaMesAMes(cmp, est) {
  const i = cmp.indicadores.find((x) => x.chave === est.indicadorMes) ?? cmp.indicadores[0];
  const opcoes = cmp.indicadores.filter((x) => x.serieAlinhada?.length);
  const f = (v) => fmtMetrica(i.tipo, v);
  const linhas = (i.serieAlinhada ?? []).map((x) => {
    const ok = x.atual != null && x.referencia != null;
    const d = ok ? (i.tipo === "percentual" ? F.pp(Math.round((x.atual - x.referencia) * 1e4) / 1e4) : F.diferencaIndicador(i.tipo, x.atual - x.referencia)) : null;
    const v = ok && i.tipo !== "percentual" ? K.variacao(x.atual, x.referencia).percentual : null;
    return `<tr><th scope="row">${x.pos}</th><td>${F.mesCurto(x.mesReferencia)}</td><td class="nm-num">${f(x.referencia) ?? F.NA}</td><td>${F.mesCurto(x.mesAtual)}</td><td class="nm-num">${f(x.atual) ?? F.NA}</td><td class="nm-num">${d ?? F.NA}</td><td class="nm-num">${i.tipo === "percentual" ? "—" : (F.pctSinal(v) ?? F.NA)}</td></tr>`;
  }).join("");
  return `<div class="nm-bloco"><div class="nm-bloco__cab"><h2>Mês contra mês, na mesma posição do período</h2>
    <div class="nm-ctrl"><label class="nm-ctrl__rot" for="nm-comp-ind">Indicador</label><select id="nm-comp-ind" class="nm-select" data-nm-comp-indicador>${opcoes.map((o) => `<option value="${esc(o.chave)}"${o.chave === i.chave ? " selected" : ""}>${esc(o.rotulo)}</option>`).join("")}</select></div></div>
    <div class="nm-tabela-wrap"><table class="nm-tabela nm-tabela--compacta"><caption class="nm-sr">${esc(i.rotulo)}, mês a mês</caption>
    <thead><tr><th scope="col">#</th><th scope="col">Mês de referência</th><th scope="col" class="nm-num">Referência</th><th scope="col">Mês atual</th><th scope="col" class="nm-num">Atual</th><th scope="col" class="nm-num">Diferença</th><th scope="col" class="nm-num">Variação</th></tr></thead><tbody>${linhas}</tbody></table></div></div>`;
}

/** Corpo da aba Comparativo. */
export function htmlComparativoCorpo(p, est = estadoComparativoPadrao()) {
  const serie = p.serie ?? [];
  if (!serie.some((m) => m.valorVendas != null)) return vazio("Sem comparativo ainda", "O comparativo aparece quando houver meses com vendas informadas. Importe a planilha ou aguarde o Dashboard iFood.");
  const presets = presetsDoComparativo(p);
  const sel = resolverComparativo(p, est, presets);
  const selecionadoId = est.personalizado ? null : sel.selecionado;
  const pills = presets.map((x) => `<button type="button" class="nm-pill" data-nm-comp-preset="${esc(x.id)}" aria-pressed="${String(x.id === selecionadoId)}" title="${esc(`${F.intervalo(x.inicio, x.fim)} · ${x.mesesComDado} de ${x.meses} meses com vendas`)}">${esc(x.rotulo)}${x.parcial && !/parcial/i.test(x.rotulo) ? ` <span class="nm-pill__nota">parcial</span>` : ""}</button>`).join("");
  const personalizado = `<details class="nm-pers"${est.personalizado ? " open" : ""}><summary>Período personalizado</summary>
    <form class="nm-pers__form" data-nm-comp-form novalidate>
      <fieldset><legend>Período atual</legend><label>Início<input type="month" name="atualInicio" value="${esc(est.atualInicio)}"></label><label>Fim<input type="month" name="atualFim" value="${esc(est.atualFim)}"></label></fieldset>
      <fieldset><legend>Referência (opcional)</legend><label>Início<input type="month" name="refInicio" value="${esc(est.refInicio)}"></label><label>Fim<input type="month" name="refFim" value="${esc(est.refFim)}"></label></fieldset>
      <div class="nm-pers__acao"><button type="submit" class="nm-btn nm-btn--primario">Comparar</button><p class="nm-sub">Os dois períodos precisam ter o mesmo número de meses. Sem referência, usa-se o período equivalente imediatamente anterior (12 meses antes).</p></div>
    </form>${est.erro ? `<p class="nm-erro-inline" role="alert">${esc(est.erro)}</p>` : ""}</details>`;
  const seletor = `<div class="nm-bloco nm-bloco--sel"><h2>O que comparar</h2><div class="nm-pills" role="group" aria-label="Períodos para comparar">${pills}</div>${personalizado}</div>`;
  if (sel.erro) return `${seletor}${vazio("Escolha o período", sel.erro)}`;
  const cmp = K.compararIntervalos(serie, sel.atual, sel.referencia, p.analise?.mudancas ?? []);
  const vendasAtual = cmp.atual.totais.valorVendas.total;
  const ctx = { cmp, vendasAtual };
  const porChave = new Map(cmp.indicadores.map((i) => [i.chave, i]));
  const grupos = [];
  for (const k of ORDEM_CARTOES) {
    const i = porChave.get(k); if (!i) continue;
    const rot = GRUPO_CARTAO[k];
    let g = grupos.find((x) => x.rotulo === rot); if (!g) { g = { rotulo: rot, itens: [] }; grupos.push(g); }
    g.itens.push(i);
  }
  const incompletos = cmp.indicadores.filter((i) => !i.comparavel);
  return `${seletor}
  <div class="nm-bloco nm-resumo-comp" aria-live="polite">
    <p class="nm-resumo-comp__linha"><strong>${esc(sel.rotulo)}</strong>: <span class="nm-num">${esc(cmp.atual.rotulo)}</span> comparado com <span class="nm-num">${esc(cmp.referencia.rotulo)}</span> · ${F.mesesTxt(cmp.meses)} em cada período${sel.automatica ? " · referência = período equivalente anterior" : ""}.</p>
    ${incompletos.length ? `<p class="nm-aviso-inline">${icon("alert-triangle", { size: 14 })} ${incompletos.length} indicador(es) sem comparação por dados incompletos (detalhe em cada cartão). Meses sem dado nunca valem zero.</p>` : ""}
    ${cmp.mudancasNoPeriodo.length ? `<p class="nm-aviso-inline">${icon("alert-triangle", { size: 14 })} ${esc(cmp.mudancasNoPeriodo.map((m) => m.texto).join("; "))} dentro do intervalo: custos de entregadores antes e depois não são comparáveis; a ausência dessa taxa não é economia.</p>` : ""}
    <p class="nm-sub">As cores dos gráficos distinguem os períodos (azul = referência, vermelho = atual), não bom ou ruim. “Bom” ou “ruim” depende do indicador e do contexto da loja.</p>
  </div>
  ${grupos.map((g) => `<section class="nm-bloco"><h2>${esc(g.rotulo)}</h2><div class="nm-inds">${g.itens.map((i) => cartaoIndicador(i, ctx)).join("")}</div></section>`).join("")}
  <div class="nm-dica" role="status" aria-live="polite" hidden></div>
  ${blocoAbsolutoProporcional(cmp)}
  ${tabelaMesAMes(cmp, est)}
  <p class="nm-rodape">Comparação temporal: mostra o que mudou entre dois períodos, não prova que uma ação (ou a mentoria sozinha) causou a mudança. O contexto das ações está na aba Evolução da mentoria. Vendas = extrato financeiro do iFood, não o faturamento total.</p>`;
}
