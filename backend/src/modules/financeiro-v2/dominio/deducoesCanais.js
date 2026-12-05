// DRE gerencial — DEDUÇÕES DO iFood POR LOJA (Financeiro 3.0, 05/12/2026). Puro.
// Os lançamentos do iFood são consolidados por UNIDADE (um por dia e componente); a separação por loja vem do mesmo relatório
// oficial, lido por loja (`lojasDaConciliacaoIfood`, só os dias aplicados). Aqui só se reorganiza o que já foi calculado lá:
// nenhum valor novo, nenhum lançamento. A diferença para o grupo iFood da DRE aparece explícita, nunca é distribuída.
import { centesimosArredondados } from "./apuracao.js";

const n = (v) => (Number.isSafeInteger(v) ? v : 0);

/**
 * @param {Array<object>} lojas `lojas` de /canal-plataforma?canal=IFOOD (totais positivos = custo)
 * @param {number|null} totalDaDreCentavos valor (positivo) do grupo iFood nas deduções da DRE
 */
export function deducoesIfoodPorLoja(lojas, totalDaDreCentavos = null) {
  const itens = (lojas ?? []).filter((l) => l.totais).map((l) => {
    const t = l.totais;
    const componentes = {
      promocoesCentavos: n(t.promocoesLojaCentavos), comissoesCentavos: n(t.comissoesCentavos), taxasCentavos: n(t.taxasCentavos),
      anunciosCentavos: n(t.anunciosCentavos), classificadosCentavos: n(t.ajustesClassificadosCentavos),
    };
    const total = Object.values(componentes).reduce((s, v) => s + v, 0);
    const bruto = n(t.brutoCentavos);
    return {
      loja: l.loja, nome: l.nome, principal: Boolean(l.principal), brutoCentavos: bruto, ...componentes, totalCentavos: total,
      receitaLiquidaGerencialCentavos: bruto - total, centesimosDoBruto: bruto > 0 ? centesimosArredondados(total, bruto) : null,
      // Fica fora das deduções (decisão do dono): entrega sob demanda; aparece só para conferência.
      entregaSobDemandaCentavos: n(t.entregaSobDemandaCentavos),
    };
  });
  const somaDasLojas = itens.reduce((s, x) => s + x.totalCentavos, 0);
  const diferenca = Number.isSafeInteger(totalDaDreCentavos) ? totalDaDreCentavos - somaDasLojas : null;
  return {
    lojas: itens, somaDasLojasCentavos: somaDasLojas, totalDaDreCentavos: Number.isSafeInteger(totalDaDreCentavos) ? totalDaDreCentavos : null, diferencaCentavos: diferenca,
    observacao: diferenca
      ? "A diferença entre a soma das lojas e o iFood da DRE vem de lançamentos do iFood sem loja no relatório (ex.: lançados fora da conciliação) ou de valores classificados que ficam fora das deduções (ex.: títulos anteriores). Ela não é distribuída entre as lojas."
      : "A soma das lojas fecha com o iFood da DRE.",
  };
}
