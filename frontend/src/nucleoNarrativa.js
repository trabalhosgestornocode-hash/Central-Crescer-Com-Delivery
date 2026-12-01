// NÚCLEO MENTORADOS — interpretação financeira em linguagem de negócio (texto puro, sem HTML).
// Regras: descreve o que os números mostram; nunca afirma causa (a mentoria sozinha), nunca chama de economia o que é
// só diferença proporcional, e não classifica custo em reais como bom/ruim sem olhar a proporção sobre as vendas.

import { reais, reaisSinal, pct, pctSinal, pp, num, numSinal, mesesTxt } from "./nucleoFormato.js";

const sobeCai = (v, sobe = "subiu", cai = "caiu", igual = "ficou estável") => (v > 0 ? sobe : v < 0 ? cai : igual);
const fmtV = { reais: (v) => reais(v), quantidade: (v) => num(v), percentual: (v) => pct(v) };

/** Frase por indicador comparado. Retorna { texto, tom: 'bom' | 'ruim' | 'neutro' | 'aviso' }. */
export function interpretar(i, { meses = null } = {}) {
  if (!i) return { texto: "", tom: "neutro" };
  if (!i.comparavel) {
    const atual = i.atual != null ? ` No período atual: ${fmtV[i.tipo](i.atual)}.` : "";
    return { texto: `${i.motivo ?? "Dados insuficientes para comparar."}${atual}`, tom: "aviso" };
  }
  const f = fmtV[i.tipo];
  const duracao = meses ? ` em ${mesesTxt(meses)}` : "";
  switch (i.chave) {
    case "valorVendas":
      return { texto: `As vendas no iFood ${sobeCai(i.variacaoAbsoluta)} de ${f(i.referencia)} para ${f(i.atual)}${duracao}: ${reaisSinal(i.variacaoAbsoluta)} (${pctSinal(i.variacaoPercentual)}). O valor é o do extrato do iFood, não o faturamento total da empresa.`, tom: i.leitura === "melhora" ? "bom" : i.leitura === "piora" ? "ruim" : "neutro" };
    case "mediaMensalVendas":
      return { texto: `A média mensal ${sobeCai(i.variacaoAbsoluta)} de ${f(i.referencia)} para ${f(i.atual)}: ${reaisSinal(i.variacaoAbsoluta)} por mês.`, tom: i.leitura === "melhora" ? "bom" : "neutro" };
    case "taxasComissoes": case "servicosPromocoes": case "taxasEntregadores": {
      const nome = i.rotulo.toLowerCase();
      const pr = i.proporcional;
      const base = `${i.rotulo} ${sobeCai(i.variacaoAbsoluta)} ${reais(Math.abs(i.variacaoAbsoluta))} (${pctSinal(i.variacaoPercentual)}) em reais`;
      if (!pr?.comparavel || pr.pontosPercentuais == null) return { texto: `${base}. Sem a proporção sobre as vendas não é possível dizer se o peso aumentou ou diminuiu.`, tom: "neutro" };
      const de = pct(pr.referencia), para = pct(pr.atual);
      switch (pr.contraste) {
        case "cresce_em_reais_cai_proporcao": return { texto: `${base}, mas o peso sobre as vendas caiu de ${de} para ${para} (${pp(pr.pontosPercentuais)}): o custo cresceu menos que as vendas, então cada R$ 100 vendidos carregam menos ${nome}.`, tom: "bom" };
        case "cresce_em_reais_e_proporcao": return { texto: `${base} e também pesam mais sobre as vendas: de ${de} para ${para} (${pp(pr.pontosPercentuais)}). Vale entender o que puxou essa alta.`, tom: "ruim" };
        case "cai_em_reais_e_proporcao": return { texto: `${base} e passaram a pesar menos sobre as vendas: de ${de} para ${para} (${pp(pr.pontosPercentuais)}).`, tom: "neutro" };
        case "cai_em_reais_sobe_proporcao": return { texto: `${base}, mas pesam mais sobre as vendas (${de} → ${para}, ${pp(pr.pontosPercentuais)}): as vendas caíram mais que o custo.`, tom: "ruim" };
        default: return { texto: `${base}; o peso sobre as vendas ficou estável em ${para}.`, tom: "neutro" };
      }
    }
    case "pctTaxasComissoes": case "pctServicosPromocoes": case "pctTaxasMaisServicos": case "pctTaxasEntregadores": case "pctCustosIfoodTotal": {
      const quem = i.chave === "pctTaxasComissoes" ? "taxas e comissões" : i.chave === "pctServicosPromocoes" ? "serviços e promoções" : i.chave === "pctTaxasEntregadores" ? "entregadores" : i.chave === "pctCustosIfoodTotal" ? "taxas, comissões, serviços, promoções e entregadores" : "taxas, comissões, serviços e promoções";
      return { texto: `A cada R$ 100 vendidos no iFood, R$ ${(i.referencia).toLocaleString("pt-BR", { minimumFractionDigits: 2 })} iam para ${quem}; agora são R$ ${i.atual.toLocaleString("pt-BR", { minimumFractionDigits: 2 })} (${pp(i.pontosPercentuais)}).`, tom: i.leitura === "melhora" ? "bom" : i.leitura === "piora" ? "ruim" : "neutro" };
    }
    case "qtdPedidos":
      return { texto: `Os pedidos ${sobeCai(i.variacaoAbsoluta)} de ${f(i.referencia)} para ${f(i.atual)} (${numSinal(i.variacaoAbsoluta)}, ${pctSinal(i.variacaoPercentual)}).`, tom: i.leitura === "melhora" ? "bom" : i.leitura === "piora" ? "ruim" : "neutro" };
    case "ticketMedio":
      return { texto: `O ticket médio ${sobeCai(i.variacaoAbsoluta)} de ${f(i.referencia)} para ${f(i.atual)} (${reaisSinal(i.variacaoAbsoluta)}, ${pctSinal(i.variacaoPercentual)}).`, tom: i.leitura === "melhora" ? "bom" : i.leitura === "piora" ? "ruim" : "neutro" };
    case "novosClientes":
      return { texto: `Os novos clientes ${sobeCai(i.variacaoAbsoluta)} de ${f(i.referencia)} para ${f(i.atual)} (${numSinal(i.variacaoAbsoluta)}, ${pctSinal(i.variacaoPercentual)}).`, tom: i.leitura === "melhora" ? "bom" : i.leitura === "piora" ? "ruim" : "neutro" };
    default:
      return { texto: `${i.rotulo}: ${f(i.referencia)} → ${f(i.atual)}.`, tom: "neutro" };
  }
}

/** Redução relativa de um percentual (ex.: 25,78% → 19,60% = −23,97%). null se a base é ausente/zero. */
export function reducaoRelativa(referencia, atual) {
  if (referencia == null || atual == null || referencia === 0) return null;
  return Math.round(((atual - referencia) / referencia) * 1e6) / 1e4;
}

/** Texto padrão do equivalente monetário de uma variação proporcional: simulação, não economia comprovada. */
export function textoEquivalente(i, { vendasAtual }) {
  if (i?.efeitoProporcionalCentavos == null || i.referencia == null || i.atual == null || vendasAtual == null) return null;
  const aMesmaTaxa = Math.round((i.referencia / 100) * vendasAtual);
  const realizado = Math.round((i.atual / 100) * vendasAtual);
  return {
    aMesmaTaxa, realizado, diferenca: aMesmaTaxa - realizado,
    texto: `Se o peso tivesse ficado em ${pct(i.referencia)}, as vendas do período (${reais(vendasAtual)}) carregariam ${reais(aMesmaTaxa)}; com ${pct(i.atual)}, carregaram ${reais(realizado)}. A diferença de ${reais(Math.abs(aMesmaTaxa - realizado))} é uma simulação proporcional — não é economia comprovada.`,
  };
}
