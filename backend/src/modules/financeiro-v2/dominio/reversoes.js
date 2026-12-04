// Financeiro 3.0 — REVERSÕES (créditos em categorias de despesa ou dedução), com regra explícita por tipo.
//
// Um crédito que devolve uma despesa (estorno da mensalidade, reembolso, reversão de taxa…) NÃO é receita: entra na MESMA
// categoria da despesa, com valor NEGATIVO, e reduz aquela linha da DRE. Nada vira faturamento.
// A validação de sinal continua: só passa o crédito que tiver um tipo desta lista, uma evidência escrita (o que está sendo
// revertido) e uma categoria compatível com o tipo. Sem isso, o valor continua bloqueado como antes.
import { NATUREZA_LANCAMENTO as N } from "./catalogos.js";

export const TIPO_REVERSAO = Object.freeze({
  ESTORNO_DE_DESPESA: "ESTORNO_DE_DESPESA",
  DEVOLUCAO: "DEVOLUCAO",
  REEMBOLSO: "REEMBOLSO",
  REVERSAO_DE_TAXA: "REVERSAO_DE_TAXA",
  AJUSTE_FINANCEIRO_COMPROVADO: "AJUSTE_FINANCEIRO_COMPROVADO",
});

export const ROTULO_REVERSAO = Object.freeze({
  ESTORNO_DE_DESPESA: "Estorno de despesa",
  DEVOLUCAO: "Devolução",
  REEMBOLSO: "Reembolso",
  REVERSAO_DE_TAXA: "Reversão de taxa",
  AJUSTE_FINANCEIRO_COMPROVADO: "Ajuste financeiro comprovado",
});

/** Classificações (do plano de contas) em que cada tipo pode reverter; natureza sempre DESPESA ou DEDUÇÃO. */
const REGRAS = Object.freeze({
  ESTORNO_DE_DESPESA: { naturezas: [N.DESPESA], descricao: "devolve uma despesa já lançada (ex.: mensalidade cobrada e estornada)" },
  REEMBOLSO: { naturezas: [N.DESPESA], descricao: "ressarce um gasto da loja" },
  REVERSAO_DE_TAXA: { naturezas: [N.DESPESA, N.DEDUCAO], classificacoes: ["DESPESAS_PLATAFORMAS", "DESPESAS_RECEBIMENTO_PROCESSAMENTO", "DESPESAS_COMERCIAIS", "DEDUCOES_COMERCIAIS"], descricao: "devolve taxa, comissão ou tarifa" },
  DEVOLUCAO: { naturezas: [N.DESPESA, N.DEDUCAO], descricao: "devolução de valor descontado da loja" },
  AJUSTE_FINANCEIRO_COMPROVADO: { naturezas: [N.DESPESA, N.DEDUCAO], exigeDocumento: true, descricao: "ajuste com documento que o comprove" },
});

/**
 * Confere uma reversão pedida. Devolve a lista de motivos de recusa (vazia = aceita). Nunca aceita categoria de receita.
 * @param {{tipo:string, evidencia:string, documentoId?:string|null}} reversao
 * @param {{natureza:string, classificacao:string, codigo:string}} categoria
 * @param {number} valorCentavos valor do relatório, com o sinal original (crédito > 0)
 */
export function motivosDeRecusaDaReversao(reversao, categoria, valorCentavos) {
  const motivos = [];
  const regra = REGRAS[reversao?.tipo];
  if (!regra) return [`Tipo de reversão desconhecido: use ${Object.keys(REGRAS).join(", ")}.`];
  if (!categoria) return ["Categoria inexistente."];
  if (categoria.natureza === N.RECEITA) motivos.push("Reversão nunca entra em categoria de receita: um crédito que devolve despesa não é faturamento.");
  else if (!regra.naturezas.includes(categoria.natureza)) motivos.push(`${ROTULO_REVERSAO[reversao.tipo]} só vale em categoria de ${regra.naturezas.join(" ou ").toLowerCase()}.`);
  if (regra.classificacoes && !regra.classificacoes.includes(categoria.classificacao)) motivos.push(`${ROTULO_REVERSAO[reversao.tipo]} só vale em taxas, comissões, tarifas e deduções (a categoria ${categoria.codigo} é de outro grupo).`);
  if (!Number.isSafeInteger(valorCentavos) || valorCentavos <= 0) motivos.push("Só um crédito (valor positivo no relatório) pode ser reversão.");
  if (!String(reversao.evidencia ?? "").trim() || String(reversao.evidencia).trim().length < 10) motivos.push("Descreva a evidência: qual cobrança está sendo revertida (data, valor e identificação).");
  if (regra.exigeDocumento && !reversao.documentoId) motivos.push("Ajuste financeiro comprovado exige um documento anexado.");
  return motivos;
}

/** Valor com que o lançamento é gravado: a reversão fica NEGATIVA na categoria da despesa (reduz a linha da DRE). */
export const valorLancadoDaReversao = (valorAbsolutoCentavos) => -Math.abs(valorAbsolutoCentavos);

/** Chave da classificação no consolidado do iFood: a reversão nunca se soma com uma classificação comum da mesma categoria. */
export const SEPARADOR_REVERSAO = "|REVERSAO:";
export const chaveClassificada = (categoria, reversao) => (reversao?.tipo ? `${categoria}${SEPARADOR_REVERSAO}${reversao.tipo}` : categoria);
export function lerChaveClassificada(chave) {
  const i = String(chave).indexOf(SEPARADOR_REVERSAO);
  return i < 0 ? { categoria: chave, reversao: null } : { categoria: chave.slice(0, i), reversao: chave.slice(i + SEPARADOR_REVERSAO.length) };
}
