// Análise das FONTES de faturamento (iFood, 99Food, SAIPOS, SWF): resumo de um período, razões e COMPARAÇÃO entre períodos.
// Toda conta de dinheiro das centrais acontece AQUI (aritmética inteira do domínio monetário): a tela só apresenta.
//   - valores em centavos; razões em centésimos de ponto percentual (10000 = 100%), arredondamento do domínio (METADE_PARA_CIMA);
//   - ausência de dado NUNCA é zero: campo sem nenhuma parcela = null; dia sem registro não entra em soma nem em comparação;
//   - comparação só entre dias PAREADOS (o dia da janela atual e o dia equivalente da janela de referência, ambos com dado);
//     sem pares suficientes, a resposta diz o motivo e não traz variação.
import { proporcao, somar, subtrair } from "../dominio/dinheiro.js";

/** a ÷ b em centésimos de ponto percentual; null se faltar valor ou se o denominador não for positivo. */
export const razao = (a, b) => (Number.isSafeInteger(a) && Number.isSafeInteger(b) && b > 0 ? proporcao(a, 10000, b) : null);
/** Ticket médio (centavos por unidade); null sem unidades. */
export const ticketMedio = (total, quantidade) => (Number.isSafeInteger(total) && Number.isSafeInteger(quantidade) && quantidade > 0 ? proporcao(total, 1, quantidade) : null);
/** Soma só se TODAS as parcelas forem números; qualquer ausência torna o resultado desconhecido (null). */
export const somaCompleta = (...partes) => (partes.every((p) => Number.isSafeInteger(p)) ? somar(...partes) : null);

const dataMais = (data, dias) => { const d = new Date(`${data}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + dias); return d.toISOString().slice(0, 10); };
const diasEntre = (inicio, fim) => Math.round((Date.parse(`${fim}T00:00:00Z`) - Date.parse(`${inicio}T00:00:00Z`)) / 86400000) + 1;
const ultimoDiaDoMes = (a, m) => new Date(Date.UTC(a, m, 0)).getUTCDate();
/** Mesmo dia um mês/ano atrás (meses[-1], -12); dia inexistente no mês de destino (ex.: 31) → null. */
function deslocarMeses(data, meses) {
  const [a, m, d] = data.split("-").map(Number);
  const alvo = new Date(Date.UTC(a, m - 1 + meses, 1));
  const ano = alvo.getUTCFullYear(), mes = alvo.getUTCMonth() + 1;
  if (d > ultimoDiaDoMes(ano, mes)) return null;
  return `${ano}-${String(mes).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export const MODO_COMPARACAO = Object.freeze({ ANTERIOR: "PERIODO_ANTERIOR", MES_ANTERIOR: "MES_ANTERIOR", ANO_ANTERIOR: "ANO_ANTERIOR" });
const ROTULO = Object.freeze({ PERIODO_ANTERIOR: "Período imediatamente anterior", MES_ANTERIOR: "Mesmo período do mês anterior", ANO_ANTERIOR: "Mesmo período do ano anterior" });

/** Data de referência equivalente de `data` no modo escolhido (ou null). `tamanho` = dias da janela atual. */
const equivalente = (modo, data, tamanho) => (modo === MODO_COMPARACAO.ANTERIOR ? dataMais(data, -tamanho) : deslocarMeses(data, modo === MODO_COMPARACAO.MES_ANTERIOR ? -1 : -12));

/** Soma cada campo (null se nenhuma linha trouxe o campo). */
export function totaisDaSerie(serie, campos) {
  const r = {};
  for (const c of campos) {
    const valores = serie.map((x) => x[c]).filter((v) => Number.isSafeInteger(v));
    r[c] = valores.length ? somar(...valores) : null;
  }
  return r;
}

/** Datas (YYYY-MM-DD) de `inicio` a `fim` que NÃO têm linha com dado na série. */
export function diasSemDado(serie, inicio, fim, hoje) {
  const tem = new Set(serie.map((x) => x.data));
  const faltam = [];
  for (let d = inicio; d <= fim; d = dataMais(d, 1)) { if (hoje && d > hoje) break; if (!tem.has(d)) faltam.push(d); }
  return faltam;
}

/**
 * Comparação entre janelas por dias pareados.
 * @param {object} p { serieAtual, serieReferencia (série onde estão os dias equivalentes; pode ser a mesma ou de outro mês), inicio, fim, modo, campos, minimoDePares }
 */
export function compararJanelas({ serieAtual, serieReferencia, inicio, fim, modo, campos, minimoDePares = 3 }) {
  const tamanho = diasEntre(inicio, fim);
  const ref = new Map(serieReferencia.map((x) => [x.data, x]));
  const pares = [];
  for (const x of serieAtual) {
    if (x.data < inicio || x.data > fim) continue;
    const eq = equivalente(modo, x.data, tamanho);
    const y = eq ? ref.get(eq) : null;
    if (y) pares.push([x, y]);
  }
  const base = { modo, rotulo: ROTULO[modo], diasNaJanela: tamanho, diasPareados: pares.length };
  if (!pares.length) return { ...base, comparavel: false, motivo: "Não há dia com dado na janela atual e no dia equivalente do período de referência." };
  if (pares.length < Math.min(minimoDePares, tamanho)) return { ...base, comparavel: false, motivo: `Só ${pares.length} dia(s) têm dado nos dois períodos; são necessários ao menos ${Math.min(minimoDePares, tamanho)} para comparar.` };
  const atual = totaisDaSerie(pares.map(([a]) => a), campos);
  const referencia = totaisDaSerie(pares.map(([, b]) => b), campos);
  const variacoes = {};
  for (const c of campos) {
    const a = atual[c], b = referencia[c];
    variacoes[c] = a === null || b === null ? { atualCentavos: a, referenciaCentavos: b, diferencaCentavos: null, variacaoCentesimos: null }
      : { atualCentavos: a, referenciaCentavos: b, diferencaCentavos: subtrair(a, b), variacaoCentesimos: b === 0 ? null : proporcao(subtrair(a, b), 10000, Math.abs(b)) };
  }
  const completo = pares.length === tamanho;
  return { ...base, comparavel: true, completo, motivo: completo ? null : `Comparação só entre os ${pares.length} de ${tamanho} dia(s) que têm dado nos dois períodos; dia sem dado não é tratado como zero.`, variacoes };
}

/**
 * Comparação nos três modos. `serieDe(competencia)` devolve a série diária (com dado) da competência pedida — o chamador lê só as
 * competências necessárias. Campos de contagem (pedidos, vendas) também entram: a unidade é a do campo.
 */
export async function compararNosTresModos({ inicio, fim, campos, serieDe }) {
  const competenciaDe = (d) => d.slice(0, 7);
  const tamanho = diasEntre(inicio, fim);
  const cache = new Map();
  const carregar = async (c) => { if (!cache.has(c)) cache.set(c, await serieDe(c)); return cache.get(c); };
  const atual = await carregar(competenciaDe(inicio));
  const atualTudo = competenciaDe(fim) === competenciaDe(inicio) ? atual : [...atual, ...(await carregar(competenciaDe(fim)))];
  const saida = [];
  for (const modo of Object.values(MODO_COMPARACAO)) {
    const comps = new Set();
    for (let d = inicio; d <= fim; d = dataMais(d, 1)) { const e = equivalente(modo, d, tamanho); if (e) comps.add(competenciaDe(e)); }
    const referencia = [];
    for (const c of comps) referencia.push(...(await carregar(c)));
    saida.push(compararJanelas({ serieAtual: atualTudo, serieReferencia: referencia, inicio, fim, modo, campos }));
  }
  return saida;
}

// ------------------------------------------------------------------------------------------------- resumos por fonte
const CAMPOS_IFOOD = Object.freeze(["pedidos", "cancelamentos", "brutoCentavos", "produtosCentavos", "entregasCentavos", "promocoesLojaCentavos", "promocoesIfoodCentavos", "promocoesRedeCentavos", "comissoesCentavos", "taxasCentavos", "entregaSobDemandaCentavos", "anunciosCentavos", "classificadosCentavos", "liquidoCentavos"]);
const CAMPOS_99 = Object.freeze(["pedidos", "brutoCentavos", "taxasCentavos", "comissoesCentavos", "marketingCentavos", "recompensasCentavos", "resultadoPreliminarCentavos", "repasseInformadoCentavos", "diferencaRepasseCentavos"]);
export const CAMPOS_DA_COMPARACAO = Object.freeze({
  IFOOD: ["brutoCentavos", "liquidoCentavos", "pedidos", "comissoesCentavos", "taxasCentavos", "promocoesLojaCentavos"],
  NOVENTA_E_NOVE_FOOD: ["brutoCentavos", "resultadoPreliminarCentavos", "pedidos", "comissoesCentavos", "taxasCentavos", "repasseInformadoCentavos"],
  SAIPOS: ["brutoCentavos", "vendas", "descontosCentavos"],
  SWF: ["faturamentoTodosCanaisCentavos", "produtosCentavos", "entregasCentavos"],
});
const janela = (inicio, fim, serie) => serie.filter((x) => x.data >= inicio && x.data <= fim);
const cobertura = (serieComDado, inicio, fim, hoje) => {
  const faltam = diasSemDado(serieComDado, inicio, fim, hoje);
  return { diasNoPeriodo: diasEntre(inicio, fim), diasComDado: serieComDado.filter((x) => x.data >= inicio && x.data <= fim).length, diasSemDado: faltam };
};

/** Resumo do período de iFood/99Food (só dias aplicados ao Financeiro). `serie` = serieDiaria da resposta. */
export function resumirPlataforma(canal, serie, { inicio, fim, hoje }) {
  const ifood = canal === "IFOOD";
  const aplic = janela(inicio, fim, serie.filter((x) => x.aplicado));
  const campos = ifood ? CAMPOS_IFOOD : CAMPOS_99;
  const totais = aplic.length ? totaisDaSerie(aplic, campos) : null;
  const base = { inicio, fim, cobertura: cobertura(serie.filter((x) => x.aplicado), inicio, fim, hoje), totais, razoes: null, derivados: null };
  if (!totais) return base;
  const bruto = totais.brutoCentavos;
  if (ifood) {
    const deducoes = somaCompleta(totais.comissoesCentavos, totais.taxasCentavos, totais.promocoesLojaCentavos);
    const custos = somaCompleta(totais.comissoesCentavos, totais.taxasCentavos, totais.entregaSobDemandaCentavos, totais.anunciosCentavos);
    return { ...base,
      derivados: { ticketCentavos: ticketMedio(bruto, totais.pedidos), deducoesCentavos: deducoes, custosPlataformaCentavos: custos },
      razoes: { deducaoEfetivaCentesimos: razao(deducoes, bruto), custosPlataformaCentesimos: razao(custos, bruto), comissoesCentesimos: razao(totais.comissoesCentavos, bruto), taxasCentesimos: razao(totais.taxasCentavos, bruto), promocoesLojaCentesimos: razao(totais.promocoesLojaCentavos, bruto), entregaSobDemandaCentesimos: razao(totais.entregaSobDemandaCentavos, bruto), anunciosCentesimos: razao(totais.anunciosCentavos, bruto), classificadosCentesimos: razao(totais.classificadosCentavos, bruto), liquidoCentesimos: razao(totais.liquidoCentavos, bruto) } };
  }
  const deducoes = somaCompleta(totais.taxasCentavos, totais.comissoesCentavos, totais.marketingCentavos);
  const custos = somaCompleta(totais.comissoesCentavos, totais.taxasCentavos);
  const absDif = aplic.every((x) => Number.isSafeInteger(x.diferencaRepasseCentavos)) ? somar(...aplic.map((x) => Math.abs(x.diferencaRepasseCentavos))) : null;
  return { ...base,
    derivados: { ticketCentavos: ticketMedio(bruto, totais.pedidos), deducoesCentavos: deducoes, custosPlataformaCentavos: custos, diferencaAbsolutaCentavos: absDif, diasComDiferenca: aplic.filter((x) => x.diferencaRepasseCentavos).length },
    razoes: { deducaoEfetivaCentesimos: razao(deducoes, bruto), custosPlataformaCentesimos: razao(custos, bruto), comissoesCentesimos: razao(totais.comissoesCentavos, bruto), taxasCentesimos: razao(totais.taxasCentavos, bruto), marketingCentesimos: razao(totais.marketingCentavos, bruto), resultadoCentesimos: razao(totais.resultadoPreliminarCentavos, bruto) } };
}

/** Resumo do período da SAIPOS: série diária total (Presencial + Anota Aí) e participação dos canais. */
export function resumirSaipos(serieBruta, { inicio, fim, hoje }) {
  const serie = serieBruta.map((x) => ({ data: x.data, brutoCentavos: somar(x.BALCAO.brutoCentavos, x.ANOTA_AI.brutoCentavos), vendas: x.BALCAO.vendas + x.ANOTA_AI.vendas, descontosCentavos: somar(x.BALCAO.descontosCentavos, x.ANOTA_AI.descontosCentavos), balcaoCentavos: x.BALCAO.brutoCentavos, anotaCentavos: x.ANOTA_AI.brutoCentavos }));
  const noPeriodo = janela(inicio, fim, serie);
  const totais = noPeriodo.length ? totaisDaSerie(noPeriodo, ["brutoCentavos", "vendas", "descontosCentavos", "balcaoCentavos", "anotaCentavos"]) : null;
  return { serie, resumo: { inicio, fim, cobertura: cobertura(serie, inicio, fim, hoje), totais,
    derivados: totais ? { ticketCentavos: ticketMedio(totais.brutoCentavos, totais.vendas) } : null,
    razoes: totais ? { descontosCentesimos: razao(totais.descontosCentavos, totais.brutoCentavos), balcaoCentesimos: razao(totais.balcaoCentavos, totais.brutoCentavos), anotaCentesimos: razao(totais.anotaCentavos, totais.brutoCentavos) } : null } };
}

/** Período do SWF com os números que a tela mostra já calculados (ticket do Balcão e percentual de cada forma de pagamento). */
export function enriquecerPeriodoSwf(p) {
  const f = p.formas;
  const linhas = f ? Object.entries(f.porForma ?? {}).map(([k, v]) => { const [grupo, forma] = k.split("|"); return { grupo, forma, valorCentavos: v, percentualCentesimos: razao(v, f.totalCentavos) }; }).sort((a, b) => b.valorCentavos - a.valorCentavos) : [];
  const grupos = f ? Object.entries(f.porGrupo).map(([grupo, v]) => ({ grupo, valorCentavos: v, percentualCentesimos: razao(v, f.totalCentavos) })) : [];
  return { ...p, balcao: { ...p.balcao, ticketCentavos: ticketMedio(p.balcao.valorCentavos, p.balcao.quantidade) }, formas: f ? { ...f, linhas, grupos } : null };
}

/** Resumo do mês do SWF: Balcão aplicado, total do 76, controle diário (45) e a composição por canal do 76. */
export function resumirSwf(periodos, dias) {
  const ap = periodos.filter((p) => p.balcao.situacao === "APLICADO");
  const soma = (lista, f) => (lista.length ? somar(...lista.map(f)) : null);
  const base = ap.length ? ap : periodos;
  const total76 = soma(periodos, (p) => p.totalCentavos);
  const porCanal = { BALCAO: soma(base, (p) => p.porCanal.BALCAO.valorCentavos), IFOOD: soma(base, (p) => p.porCanal.IFOOD.valorCentavos), NOVENTA_E_NOVE_FOOD: soma(base, (p) => p.porCanal.NOVENTA_E_NOVE_FOOD.valorCentavos) };
  const totalBase = soma(base, (p) => p.totalCentavos);
  return {
    balcaoAplicadoCentavos: soma(ap, (p) => p.balcao.valorCentavos), periodosAplicados: ap.length, total76Centavos: total76,
    controleDiarioCentavos: soma(dias, (x) => x.faturamentoTodosCanaisCentavos), diasComControle: dias.length,
    composicao: { baseAplicada: ap.length > 0, porCanalCentavos: porCanal, porCanalCentesimos: Object.fromEntries(Object.entries(porCanal).map(([k, v]) => [k, razao(v, totalBase)])) },
  };
}

/** Cada dia da plataforma com os percentuais que a tabela mostra (centésimos de ponto) já calculados: a tela só formata. */
export function enriquecerDiaPlataforma(canal, x) {
  const bruto = x.brutoCentavos;
  const custos = canal === "IFOOD" ? somaCompleta(x.comissoesCentavos, x.taxasCentavos, x.entregaSobDemandaCentavos, x.anunciosCentavos) : somaCompleta(x.comissoesCentavos, x.taxasCentavos);
  return { ...x, custosPlataformaCentesimos: razao(custos, bruto), promocoesLojaCentesimos: canal === "IFOOD" ? razao(x.promocoesLojaCentavos, bruto) : null };
}

/** Complementos do resumo da SAIPOS: pendências do período, ticket e participação de cada canal, e a série com total/ticket por dia. */
export function complementarSaipos(resp) {
  const c = resp.canais ?? {};
  const canais = Object.keys(c);
  const soma = (f) => somar(...canais.map((k) => f(c[k]) ?? 0));
  const r = resp.resumo ?? {};
  const bruto = r.totais?.brutoCentavos ?? null;
  const resumo = { ...r,
    totais: r.totais ? { ...r.totais, semPagamentoVendas: soma((x) => x.semPagamento?.vendas), semPagamentoValorCentavos: soma((x) => x.semPagamento?.valorCentavos), provisoriasVendas: soma((x) => x.provisorias?.vendas), provisoriasValorCentavos: soma((x) => x.provisorias?.valorCentavos) } : null,
    canais: Object.fromEntries(canais.map((k) => [k, { ticketCentavos: ticketMedio(c[k].brutoCentavos, c[k].vendas), participacaoCentesimos: razao(c[k].brutoCentavos, bruto) }])) };
  const serieDiaria = (resp.serieDiaria ?? []).map((x) => { const vendas = x.BALCAO.vendas + x.ANOTA_AI.vendas; const total = somar(x.BALCAO.brutoCentavos, x.ANOTA_AI.brutoCentavos); return { ...x, totalCentavos: total, descontosTotalCentavos: somar(x.BALCAO.descontosCentavos, x.ANOTA_AI.descontosCentavos), vendasTotal: vendas, ticketCentavos: ticketMedio(total, vendas) }; });
  return { ...resp, resumo, serieDiaria };
}

/** Formas de pagamento da SAIPOS somadas entre os canais, com a participação de cada uma (centésimos de ponto). */
export function resumirFormasSaipos(cards) {
  const porModalidade = new Map();
  for (const canal of Object.values(cards ?? {})) for (const m of canal?.modalidades ?? []) porModalidade.set(m.modalidade, somar(porModalidade.get(m.modalidade) ?? 0, m.brutoCentavos ?? 0));
  const total = porModalidade.size ? somar(...porModalidade.values()) : null;
  return { totalCentavos: total, porModalidade: [...porModalidade].map(([modalidade, brutoCentavos]) => ({ modalidade, brutoCentavos, centesimos: razao(brutoCentavos, total) })) };
}
