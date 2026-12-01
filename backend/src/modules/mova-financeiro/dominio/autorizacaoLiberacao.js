// 30/11 — AUTORIZAÇÃO INDIVIDUAL de conferência documental + liberação de pagamento de entregador (domínio puro, sem I/O).
//
// Regra geral: qualquer dúvida BLOQUEIA. Não existe "liberar mesmo assim". Uma autorização vale para UMA obrigação (unidade + entregador +
// semana), uma única vez, até um teto de valor, para notas (hash) nomeadas. Não paga, não baixa, não gera Pix: o resultado máximo é a
// obrigação ficar "liberada para pagamento" no Financeiro.

export const BLOQUEIO = Object.freeze({
  SEM_AUTORIZACAO: "SEM_AUTORIZACAO", REVOGADA: "AUTORIZACAO_REVOGADA", EXPIRADA: "AUTORIZACAO_EXPIRADA", JA_CONSUMIDA: "AUTORIZACAO_JA_CONSUMIDA",
  EM_EXECUCAO: "AUTORIZACAO_EM_EXECUCAO", ESCOPO: "OBRIGACAO_FORA_DO_ESCOPO_AUTORIZADO", FECHAMENTO_AUSENTE: "FECHAMENTO_NAO_ENCONTRADO",
  JA_LIBERADO: "PAGAMENTO_JA_LIBERADO", PAGO: "PAGAMENTO_JA_REALIZADO", DUPLICIDADE: "SEMANA_COM_DUPLICIDADE", SITUACAO: "SITUACAO_DOCUMENTAL_NAO_PERMITE",
  SEM_NOTA: "SEM_NOTA_VIGENTE", NOTA_NAO_AUTORIZADA: "NOTA_NAO_AUTORIZADA", MAIS_DE_UMA_NOTA: "MAIS_DE_UMA_NOTA_VIGENTE", NAO_CONFERE: "NOTA_NAO_CONFERE",
  COMPETENCIA: "COMPETENCIA_DA_NOTA_DIVERGENTE", VALOR_NOTA: "VALOR_DA_NOTA_DIFERENTE_DO_FECHAMENTO", TETO: "VALOR_ACIMA_DO_LIMITE_AUTORIZADO",
  NOTA_FINANCEIRO_NAO_VERIFICAVEL: "NOTA_VIGENTE_NO_FINANCEIRO_NAO_VERIFICAVEL", NOTA_FINANCEIRO_DIFERENTE: "NOTA_VIGENTE_NO_FINANCEIRO_DIFERENTE_DA_CONFERIDA", VALOR_NOTA_FINANCEIRO: "VALOR_DA_NOTA_NO_FINANCEIRO_DIFERENTE_DO_FECHAMENTO",
});

const SITUACOES_QUE_ACEITAM = ["NF_RECEBIDA", "NF_EM_CONFERENCIA", "NF_APROVADA"]; // NF_APROVADA: retomada após falha entre conferir e liberar

/**
 * @param {{autorizacao:object|null, fechamento:object|null, notas:object[], agora:Date}} e
 *   notas = registros do MOVA (nota_entregador) desta obrigação; fechamento = retrato oficial do Financeiro.
 * @returns {{ok:boolean, bloqueios:string[], nota:object|null}}
 */
export function avaliarLiberacao({ autorizacao, fechamento, notas, agora }) {
  const b = [];
  if (!autorizacao) return Object.freeze({ ok: false, bloqueios: Object.freeze([BLOQUEIO.SEM_AUTORIZACAO]), nota: null });
  if (autorizacao.revogadaEm) b.push(BLOQUEIO.REVOGADA);
  if (autorizacao.estado === "CONSUMIDA") b.push(BLOQUEIO.JA_CONSUMIDA);
  if (new Date(autorizacao.validaAte).getTime() <= agora.getTime()) b.push(BLOQUEIO.EXPIRADA);
  if (!fechamento) b.push(BLOQUEIO.FECHAMENTO_AUSENTE);
  else {
    if (fechamento.entregador?.chave !== autorizacao.entregador || fechamento.semanaInicio !== autorizacao.semanaInicio) b.push(BLOQUEIO.ESCOPO);
    if (fechamento.situacaoPagamento === "PAGO") b.push(BLOQUEIO.PAGO);
    else if (fechamento.situacaoDocumental === "LIBERADO_PAGAMENTO") b.push(BLOQUEIO.JA_LIBERADO);
    else if (!SITUACOES_QUE_ACEITAM.includes(fechamento.situacaoDocumental)) b.push(BLOQUEIO.SITUACAO);
    if (fechamento.duplicidade) b.push(BLOQUEIO.DUPLICIDADE);
    if (fechamento.valorCentavos > autorizacao.valorMaximoCentavos) b.push(BLOQUEIO.TETO);
  }
  const vigentes = (notas ?? []).filter((n) => n.estado === "ANEXADA" && n.semanaInicio === autorizacao.semanaInicio);
  let nota = null;
  if (!vigentes.length) b.push(BLOQUEIO.SEM_NOTA);
  else if (vigentes.length > 1) b.push(BLOQUEIO.MAIS_DE_UMA_NOTA);
  else {
    nota = vigentes[0];
    if (!autorizacao.notasSha256.includes(nota.sha256)) b.push(BLOQUEIO.NOTA_NAO_AUTORIZADA);
    if (nota.conferencia !== "CONFERE") b.push(BLOQUEIO.NAO_CONFERE);
    // 01/12: aprovação documental ≠ autorização de pagamento; competência de outro mês nunca é liberada (nota de 2026-10 para semana de novembro)
    const mesesDaSemana = new Set([String(autorizacao.semanaInicio).slice(0, 7), String(fechamento?.semanaFim ?? autorizacao.semanaInicio).slice(0, 7)]);
    if ((nota.leitura?.motivos ?? []).includes("COMPETENCIA_DIVERGENTE") || (nota.leitura?.competencia && !mesesDaSemana.has(String(nota.leitura.competencia).slice(0, 7)))) b.push(BLOQUEIO.COMPETENCIA);
    if (fechamento && nota.leitura?.valorCentavos !== fechamento.valorCentavos) b.push(BLOQUEIO.VALOR_NOTA);
    // o documento EFETIVAMENTE vigente no Financeiro precisa ser o mesmo que o MOVA leu e conferiu (não basta o registro do MOVA)
    const v = fechamento?.notaVigente;
    if (fechamento) {
      if (!v || !v.documentoId || !nota.documentoId) b.push(BLOQUEIO.NOTA_FINANCEIRO_NAO_VERIFICAVEL);
      else {
        if (v.documentoId !== nota.documentoId) b.push(BLOQUEIO.NOTA_FINANCEIRO_DIFERENTE);
        if (v.valorCentavos !== fechamento.valorCentavos) b.push(BLOQUEIO.VALOR_NOTA_FINANCEIRO);
      }
    }
  }
  return Object.freeze({ ok: b.length === 0, bloqueios: Object.freeze(b), nota });
}

/** Justificativa gravada no Financeiro: deixa claro que NÃO foi uma conferência humana. */
export const justificativaAutomatizada = (autorizacao) =>
  `Conferência e liberação AUTOMATIZADAS pelo MOVA (identidade técnica), mediante autorização expressa do gestor ${autorizacao.autorizadaPor} (autorização ${autorizacao.id}): ${autorizacao.justificativa}`.slice(0, 500);
