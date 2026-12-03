// Financeiro 3.0 (auditoria da DRE, 03/12/2026) — COMPLETUDE do mês: lacunas de dados que distorcem margem e resultado.
//
// A auditoria em produção mostrou meses com receita só até o dia 17 ou 23 e despesas do mês inteiro, e meses com receita e
// nenhuma despesa (margem de 99,8%). Os números estão "certos" para o que foi lançado, mas a margem engana. Aqui só se
// INFORMA: nada é estimado nem lançado, e o resultado não muda. Fica fora da impressão da apuração (não afeta versões
// homologadas) e é apresentado na DRE e na Visão Geral como "dados incompletos".
import { CLASSIFICACAO as K, NATUREZA_LANCAMENTO as N } from "./catalogos.js";

const ROTULO_CANAL = { BALCAO: "Balcão", IFOOD: "iFood", NOVENTA_E_NOVE_FOOD: "99Food", ANOTA_AI: "Anota Aí", OUTRO: "Outros canais" };
const diaAnterior = (iso) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
const ultimoDia = (comp) => { const [a, m] = comp.split("-").map(Number); return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); };
const br = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/**
 * @param {object[]} ativos     lançamentos ATIVOS da competência ({ natureza, classificacao, canal, dataOperacao })
 * @param {string}   competencia AAAA-MM
 * @param {string}   hoje        AAAA-MM-DD (data da apuração, horário de Brasília)
 */
export function completudeDoMes(ativos, competencia, hoje) {
  const fimEsperado = hoje ? [ultimoDia(competencia), diaAnterior(hoje)].sort()[0] : ultimoDia(competencia);
  const lacunas = [];
  const receita = ativos.filter((l) => l.natureza === N.RECEITA && l.classificacao === K.RECEITA_OPERACIONAL);
  const custos = ativos.filter((l) => l.natureza === N.DESPESA && l.classificacao === K.CUSTOS_OPERACIONAIS);
  const despesas = ativos.filter((l) => l.natureza === N.DESPESA && l.classificacao !== K.CUSTOS_OPERACIONAIS);
  if (fimEsperado < `${competencia}-01`) return { situacao: "MES_FUTURO", fimEsperado: null, lacunas, cmvConfiavel: false, margemConfiavel: false };
  const ultimoPorCanal = new Map();
  for (const l of receita) {
    const canal = l.canal ?? "OUTRO";
    const d = l.dataOperacao ?? null;
    if (d && (!ultimoPorCanal.has(canal) || d > ultimoPorCanal.get(canal))) ultimoPorCanal.set(canal, d);
  }
  for (const [canal, ate] of [...ultimoPorCanal].sort()) {
    if (ate < fimEsperado) lacunas.push({ tipo: "RECEITA_DO_CANAL_ATE", canal, ate, mensagem: `${ROTULO_CANAL[canal] ?? canal}: receita lançada só até ${br(ate)} (o mês vai até ${br(fimEsperado)}).` });
  }
  if (receita.length && !custos.length) lacunas.push({ tipo: "RECEITA_SEM_CUSTOS", mensagem: "Há receita e nenhum custo operacional (CMV) lançado no mês." });
  if (receita.length && !despesas.length) lacunas.push({ tipo: "RECEITA_SEM_DESPESAS", mensagem: "Há receita e nenhuma despesa lançada no mês: a margem não é confiável." });
  if (!receita.length && (custos.length || despesas.length)) lacunas.push({ tipo: "DESPESAS_SEM_RECEITA", mensagem: "Há despesas e nenhuma receita lançada no mês." });
  const receitaParcial = lacunas.some((x) => x.tipo === "RECEITA_DO_CANAL_ATE");
  return {
    situacao: !ativos.length ? "SEM_DADOS" : lacunas.length ? "INCOMPLETA" : "SEM_LACUNAS_DETECTADAS",
    fimEsperado, lacunas,
    // CMV só é confiável com receita do mês inteiro e custos lançados; margem, com receita inteira, custos e despesas.
    cmvConfiavel: receita.length > 0 && custos.length > 0 && !receitaParcial,
    margemConfiavel: receita.length > 0 && custos.length > 0 && despesas.length > 0 && !receitaParcial,
    observacao: "Só detecta lacunas visíveis nos lançamentos (dias sem receita por canal, grupos sem lançamento). Despesas recorrentes que faltam (royalties de uma semana, tributo do mês) precisam da conferência das contas a pagar.",
  };
}
