// Buffet por quilo — contas puras. Sem rendimento em massa ou sem custo confiável, o indicador fica indisponível;
// nunca há média de "composição do prato", que não existe nos dados.

/** Custo por kg a partir do custo por unidade de rendimento (g ou kg). Outra unidade: null. */
export function custoPorKg(custoUnitario, unidadeRendimento) {
  if (custoUnitario == null || !Number.isFinite(Number(custoUnitario))) return null;
  const u = String(unidadeRendimento ?? "").toLowerCase();
  if (u === "g") return Number(custoUnitario) * 1000;
  if (u === "kg") return Number(custoUnitario);
  return null;
}

/** CMV %, margem bruta por kg e, opcionalmente, o prato de `gramas`. */
export function analisarPorPeso({ custoKg, precoKg, gramas = null }) {
  if (custoKg == null || !(precoKg > 0)) return { disponivel: false };
  const g = Number(gramas) > 0 ? Number(gramas) : null;
  return {
    disponivel: true, custo_kg: custoKg, preco_kg: precoKg, custo_g: custoKg / 1000,
    cmv_pct: (custoKg / precoKg) * 100, margem_bruta_kg: precoKg - custoKg,
    porcao: g ? { gramas: g, custo: (custoKg * g) / 1000, venda: (precoKg * g) / 1000, margem_bruta: ((precoKg - custoKg) * g) / 1000 } : null,
  };
}
