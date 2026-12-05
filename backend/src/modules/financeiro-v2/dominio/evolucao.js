// Financeiro 3.0 (rodada final, 03/12/2026) — EVOLUÇÃO MENSAL e ANÁLISE HORIZONTAL da DRE.
// Puro: recebe o retrato já apurado de cada mês (pela MESMA apuração da DRE) e só acrescenta a variação de cada linha em relação
// ao mês anterior. Nenhuma fórmula nova de resultado: valores e % do bruto (análise vertical) vêm da apuração.
// Mês sem registros = valor nulo (desconhecido), e variação contra desconhecido também é nula — nunca vira zero.

/** Competências AAAA-MM de `quantidade` meses terminando em `ate` (ordem cronológica). */
export function mesesAte(ate, quantidade) {
  const [a, m] = ate.split("-").map(Number);
  return Array.from({ length: quantidade }, (_, i) => {
    const d = new Date(Date.UTC(a, m - 1 - (quantidade - 1 - i), 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

/** Variação percentual em centésimos de ponto (10000 = 100%), truncada; base zero/nula ⇒ null. */
export function variacaoPercentual(atual, anterior) {
  if (!Number.isSafeInteger(atual) || !Number.isSafeInteger(anterior) || anterior === 0) return null;
  const diff = BigInt(atual) - BigInt(anterior);
  const base = BigInt(anterior < 0 ? -anterior : anterior);
  return Number((diff * 10000n) / base);
}

/**
 * @param {Array<{competencia:string, linhas:Array<{codigo:string, valorCentavos:number|null}>}>} meses em ordem cronológica
 * @returns os mesmos meses, cada linha com `variacao: { centavos, centesimosDePonto }` contra o mês anterior (null no primeiro)
 */
/** Linhas cuja apresentação depende da estrutura de deduções (05/12): as demais e o resultado são iguais nas duas. */
const LINHAS_DA_ESTRUTURA = new Set(["DEDUCOES_COMERCIAIS", "RECEITA_LIQUIDA_COMERCIAL", "RESULTADO_APOS_CUSTOS", "DESPESAS_OPERACIONAIS"]);
export function comAnaliseHorizontal(meses) {
  return meses.map((mes, i) => {
    const anterior = i > 0 ? new Map((meses[i - 1].linhas ?? []).map((l) => [l.codigo, l.valorCentavos])) : null;
    return {
      ...mes,
      linhas: (mes.linhas ?? []).map((l) => {
        const ant = anterior ? anterior.get(l.codigo) : undefined;
        // 05/12: mês homologado na estrutura ANTERIOR (retrato congelado, custos dos canais nas despesas) não se compara linha a
        // linha com a estrutura atual onde a apresentação mudou; o resultado (igual nas duas) continua comparável.
        const estruturasDiferentes = i > 0 && (meses[i - 1].estrutura ?? null) !== (mes.estrutura ?? null) && LINHAS_DA_ESTRUTURA.has(l.codigo);
        if (estruturasDiferentes) return { ...l, variacao: null, semComparacao: "ESTRUTURA_DIFERENTE" };
        const conhecido = anterior && Number.isSafeInteger(l.valorCentavos) && Number.isSafeInteger(ant);
        return { ...l, variacao: conhecido ? { centavos: l.valorCentavos - ant, centesimosDePonto: variacaoPercentual(l.valorCentavos, ant) } : null };
      }),
    };
  });
}

/**
 * Geometria do gráfico de evolução (só apresentação, calculada aqui para a tela não fazer conta): por mês, a altura em
 * milésimos (0–1000, com sinal) de faturamento bruto, receita líquida e resultado em relação ao MAIOR valor absoluto do período.
 * Mês desconhecido ⇒ null (a tela mostra "sem dados", nunca barra zero).
 */
export function comEscalaDoGrafico(meses) {
  const valor = (m, codigo) => (m.linhas ?? []).find((l) => l.codigo === codigo)?.valorCentavos ?? null;
  const series = { bruto: "FATURAMENTO_BRUTO_PROPRIO", liquida: "RECEITA_LIQUIDA_COMERCIAL", resultado: "RESULTADO_GERENCIAL" };
  let maximo = 0;
  for (const m of meses) for (const c of Object.values(series)) { const v = valor(m, c); if (Number.isSafeInteger(v) && Math.abs(v) > maximo) maximo = Math.abs(v); }
  const escala = (v) => (Number.isSafeInteger(v) && maximo > 0 ? Number((BigInt(v) * 1000n) / BigInt(maximo)) : null);
  return meses.map((m) => ({ ...m, grafico: Object.fromEntries(Object.entries(series).map(([k, c]) => [k, escala(valor(m, c))])) }));
}
