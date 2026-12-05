// DRE gerencial — DEDUÇÕES DOS CANAIS DE VENDA (Financeiro 3.0, 05/12/2026). Funções PURAS: valores e percentuais chegam prontos
// do servidor (composição gerencial da linha de deduções e /deducoes-ifood-por-loja). A tela não soma, não subtrai e não divide.
import { esc, moeda, percentual } from "./formatar.js";

const valor = (c) => `<span class="${c === null || c === undefined ? "valor valor--desconhecido" : c < 0 ? "valor valor--negativo" : "valor"}">${esc(moeda(c))}</span>`;

/**
 * Cartão "Deduções dos canais": por canal, o valor e o % do faturamento bruto; o iFood abre por loja (carregado sob demanda).
 * @param {object|null} dg `composicaoGerencial` da linha DEDUCOES_COMERCIAIS (null = retrato homologado na estrutura anterior)
 */
export function deducoesDosCanais(dg, { compacto = false } = {}) {
  if (!dg) {
    return `<section class="card card--deducoes" aria-labelledby="t-deducoes" data-deducoes-canais="anterior"><div class="card-topo"><h2 id="t-deducoes">Deduções dos canais e meios de pagamento</h2></div>
<p class="nota">Esta competência foi homologada na estrutura anterior (custos das plataformas dentro das despesas operacionais). O resultado é o mesmo; a separação por canal aparece nas competências apuradas na estrutura atual.</p></section>`;
  }
  const grupos = dg.porGrupo ?? [];
  return `<section class="card card--deducoes" aria-labelledby="t-deducoes" data-deducoes-canais="${esc(dg.estrutura?.nome ?? "")}">
<div class="card-topo"><h2 id="t-deducoes">Deduções dos canais e meios de pagamento</h2><details class="explica"><summary aria-label="Como este valor é calculado: Deduções dos canais"><span aria-hidden="true">i</span></summary><p>Descontos e promoções custeados pela loja, cancelamentos, comissões, taxas de transação e de processamento, mensalidades e anúncios das plataformas. Repasses, transferências, antecipações e saldos não entram. A Entrega Sob Demanda continua nas despesas operacionais. Cada lançamento mantém a sua classificação original: só a apresentação muda.</p></details></div>
${grupos.length ? `<ul class="deducoes-grupos">${grupos.map((g) => `<li class="deducao-grupo" data-grupo="${esc(g.grupo)}">
  <span class="deducao-nome">${esc(g.nome)}</span>${valor(-g.valorCentavos)}<span class="no-pct">${esc(percentual(g.percentualDoBruto))}</span>
  ${g.grupo === "IFOOD" && !compacto ? `<details class="deducao-lojas" data-deducoes-ifood><summary>Ver por loja</summary><div data-deducoes-ifood-lojas aria-live="polite"><p class="nota">Abra para carregar as lojas do iFood.</p></div></details>` : ""}
</li>`).join("")}</ul>` : '<p class="nota">Nenhuma dedução registrada na competência.</p>'}
<p class="nota">Deduções comerciais ${esc(moeda(dg.deducoesComerciaisCentavos))} · custos dos canais de venda ${esc(moeda(dg.custosDosCanaisCentavos))}.</p>
${compacto ? "" : `<p class="aviso aviso--discreto">${esc(dg.observacao ?? "")}</p>`}
</section>`;
}

/** Deduções do iFood por loja (resposta de /deducoes-ifood-por-loja). A diferença para a DRE aparece explícita. */
export function deducoesIfoodPorLoja(d) {
  if (!d || !(d.lojas ?? []).length) return '<p class="nota">Sem lojas do iFood com dias aplicados nesta competência.</p>';
  const col = [["promocoesCentavos", "Promoções da loja"], ["comissoesCentavos", "Comissões"], ["taxasCentavos", "Taxas de transação"], ["anunciosCentavos", "Anúncios"], ["classificadosCentavos", "Mensalidades e demais classificados"]];
  return `<div class="tabela-rolavel"><table class="tabela tabela--cartoes"><caption class="sr">Deduções do iFood por loja</caption>
<thead><tr><th scope="col">Loja</th><th scope="col">Bruto</th>${col.map(([, t]) => `<th scope="col">${esc(t)}</th>`).join("")}<th scope="col">Deduções</th><th scope="col">% do bruto</th><th scope="col">Receita líquida gerencial</th></tr></thead>
<tbody>${d.lojas.map((l) => `<tr data-loja="${esc(l.loja ?? "")}"><th scope="row">${esc(l.nome)}</th><td data-rotulo="Bruto"><span class="cel">${valor(l.brutoCentavos)}</span></td>${col.map(([k, t]) => `<td data-rotulo="${esc(t)}"><span class="cel">${valor(l[k])}</span></td>`).join("")}<td class="coluna-destaque" data-rotulo="Deduções"><span class="cel">${valor(l.totalCentavos)}</span></td><td data-rotulo="% do bruto"><span class="cel">${esc(percentual(l.centesimosDoBruto))}</span></td><td data-rotulo="Receita líquida gerencial"><span class="cel">${valor(l.receitaLiquidaGerencialCentavos)}</span></td></tr>`).join("")}</tbody></table></div>
<p class="${d.diferencaCentavos ? "reconciliacao reconciliacao--limite" : "reconciliacao"}">Soma das lojas ${esc(moeda(d.somaDasLojasCentavos))} · iFood na DRE ${esc(moeda(d.totalDaDreCentavos))}${d.diferencaCentavos ? ` · diferença ${esc(moeda(d.diferencaCentavos))}` : " ✓"}</p>
<p class="nota">${esc(d.observacao ?? "")} A Entrega Sob Demanda de cada loja continua nas despesas operacionais.</p>`;
}
