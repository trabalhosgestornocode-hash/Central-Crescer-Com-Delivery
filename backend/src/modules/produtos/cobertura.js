// Cobertura financeira das VENDAS pelas fichas (preparação da Fase 2.3) — puro, sem I/O. Ainda sem fonte de vendas por
// produto ligada: quando houver, cada linha de venda chega aqui com o custo da ficha vigente no instante da venda.
//
// Regras (nossa metodologia, compatível com o material de referência):
//   * custo desconhecido = null (nunca zero); custo ZERO DECLARADO é conhecido (custo_conhecido = true, custo 0).
//   * cobertura = receita das linhas com custo conhecido ÷ receita líquida total; receita 0 => indisponível (null).
//   * CMV dos itens cobertos = custo conhecido ÷ receita COBERTA. Nunca "custo conhecido ÷ receita total" (seria um
//     CMV artificialmente baixo) e nunca extrapolado para os itens sem ficha.
//   * CMV global só existe com cobertura de 100% (completo); caso contrário é PARCIAL e indisponível como global.
//   * venda duplicada (mesmo id) e quantidade/receita inválidas são recusadas; cancelada não entra na receita.

const MOTIVOS = ["SEM_MAPEAMENTO", "SEM_FICHA", "SEM_CUSTO"];

/**
 * @param {Array<{id: string, receita: number, quantidade: number, cancelada?: boolean,
 *   custo_unitario: number|null, motivo?: 'SEM_MAPEAMENTO'|'SEM_FICHA'|'SEM_CUSTO'|null, produto?: string}>} linhas
 */
export function coberturaVendas(linhas) {
  const vistos = new Set();
  let receita = 0; let receitaCoberta = 0; let custo = 0; let qtd = 0; let qtdCoberta = 0;
  const pendencias = { SEM_MAPEAMENTO: { linhas: 0, receita: 0 }, SEM_FICHA: { linhas: 0, receita: 0 }, SEM_CUSTO: { linhas: 0, receita: 0 } };
  for (const l of linhas ?? []) {
    if (!l?.id) throw new Error("Linha de venda sem identificador.");
    if (vistos.has(l.id)) throw new Error(`Venda duplicada: ${l.id}.`);
    vistos.add(l.id);
    const r = Number(l.receita); const q = Number(l.quantidade);
    if (!Number.isFinite(r) || r < 0 || !Number.isFinite(q) || q <= 0) throw new Error(`Venda ${l.id}: receita ou quantidade inválida.`);
    if (l.cancelada) continue;
    receita += r; qtd += q;
    if (l.custo_unitario == null || !Number.isFinite(Number(l.custo_unitario)) || Number(l.custo_unitario) < 0) {
      const m = MOTIVOS.includes(l.motivo) ? l.motivo : "SEM_CUSTO";
      pendencias[m].linhas += 1; pendencias[m].receita += r;
      continue;
    }
    receitaCoberta += r; qtdCoberta += q; custo += q * Number(l.custo_unitario);
  }
  const semCobertura = receita - receitaCoberta;
  const completa = receita > 0 && semCobertura === 0;
  return {
    receita_total: receita,
    receita_coberta: receitaCoberta,
    receita_sem_cobertura: semCobertura,
    custo_conhecido: custo,
    cobertura_pct: receita > 0 ? (receitaCoberta / receita) * 100 : null,
    cobertura_itens_pct: qtd > 0 ? (qtdCoberta / qtd) * 100 : null,
    cmv_itens_cobertos_pct: receitaCoberta > 0 ? (custo / receitaCoberta) * 100 : null,
    cmv_global_pct: completa ? (custo / receita) * 100 : null,
    cmv_parcial: !completa,
    pendencias,
    aviso: completa ? null : "CMV parcial: calculado só sobre as vendas com ficha e custo conhecidos. Não representa o CMV da empresa.",
  };
}
