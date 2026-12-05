// Financeiro 3.0 (rodada final, 03/12/2026) — RESUMO EXECUTIVO da DRE (topo da DRE e da Visão Geral; um por mês na evolução).
// Só reorganiza as linhas já apuradas (valores com sinal: deduções, custos e despesas negativos). O único subtotal novo é o
// Resultado Operacional = Resultado Após Custos + Despesas Operacionais (antes do financeiro e dos demais efeitos), calculado
// AQUI no servidor para a tela não fazer conta. Margens em centésimos de ponto do faturamento bruto (mesma base da análise vertical).
// Desconhecido continua desconhecido: qualquer parcela nula ⇒ subtotal nulo.

const ok = (v) => Number.isSafeInteger(v);
const pct = (v, bruto) => (ok(v) && ok(bruto) && bruto > 0 ? Number((BigInt(v) * 10000n) / BigInt(bruto)) : null);

/**
 * @param {Array<{codigo:string, valorCentavos:number|null}>} linhas linhas da DRE
 * @param {{margemConfiavel?:boolean, cmvConfiavel?:boolean}|null} completude
 */
export function resumoExecutivo(linhas, completude = null) {
  const L = Object.fromEntries((linhas ?? []).map((l) => [l.codigo, l.valorCentavos ?? null]));
  const bruto = L.FATURAMENTO_BRUTO_PROPRIO ?? null;
  const operacional = ok(L.RESULTADO_APOS_CUSTOS) && ok(L.DESPESAS_OPERACIONAIS) ? L.RESULTADO_APOS_CUSTOS + L.DESPESAS_OPERACIONAIS : null;
  const item = (codigo, nome, v) => ({ codigo, nome, valorCentavos: ok(v) ? v : null, centesimosDoBruto: pct(v, bruto) });
  const custos = ok(L.CUSTOS_OPERACIONAIS) ? -L.CUSTOS_OPERACIONAIS : null;
  return {
    itens: [
      item("RECEITA_BRUTA", "Receita bruta", bruto),
      item("DEDUCOES", "Deduções dos canais e meios de pagamento", L.DEDUCOES_COMERCIAIS),
      item("RECEITA_LIQUIDA", "Receita líquida gerencial", L.RECEITA_LIQUIDA_COMERCIAL),
      item("CMV", "CMV", L.CUSTOS_OPERACIONAIS),
      item("LUCRO_BRUTO", "Lucro bruto gerencial", L.RESULTADO_APOS_CUSTOS),
      item("DESPESAS_OPERACIONAIS", "Despesas operacionais", L.DESPESAS_OPERACIONAIS),
      item("RESULTADO_OPERACIONAL", "Resultado operacional", operacional),
      item("RESULTADO_LIQUIDO", "Resultado líquido", L.RESULTADO_GERENCIAL),
    ],
    margens: {
      bruta: pct(L.RESULTADO_APOS_CUSTOS, bruto), operacional: pct(operacional, bruto), liquida: pct(L.RESULTADO_GERENCIAL, bruto), cmv: pct(custos, bruto),
    },
    confiavel: { margem: completude ? Boolean(completude.margemConfiavel) : null, cmv: completude ? Boolean(completude.cmvConfiavel) : null },
    observacao: "Margens sobre o faturamento bruto. Receita líquida gerencial = receita bruta − deduções (comerciais e custos dos canais de venda); não é a receita líquida contábil. Resultado operacional = lucro bruto − despesas operacionais (antes do financeiro e dos demais efeitos). Resultado líquido = Resultado Gerencial sem ajuste de estoque.",
  };
}
