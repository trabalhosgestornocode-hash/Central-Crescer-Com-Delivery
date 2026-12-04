// 04/12/2026 — FATURAMENTO DIÁRIO (Visão Geral): faturamento BRUTO do dia por canal, pedidos, ticket e participação, com a
// cobertura de cada canal. Só leitura e sem fonte nova: compõe o calendário de faturamento de cada canal (mesmas fontes
// oficiais: SAIPOS/SWF no balcão, conciliação oficial do iFood, relatório oficial da 99Food).
// Regras:
//   - canal sem valor DIÁRIO no documento (ex.: SWF 76 de vários dias, demonstrativo do iFood por período) não é repartido:
//     o dia fica PARCIAL e o canal aparece "sem valor do dia";
//   - ausência de dado nunca vira zero: dia sem registro é SEM_DADOS, não "faturou R$ 0";
//   - só "sem operação" marcado (com justificativa) conta como zero confirmado;
//   - os totais somam apenas o que tem valor do dia; a cobertura diz o que falta.
import { exigirCompetencia, primeiroDiaDe, somarDias } from "../dominio/tempo.js";
import { semCamposDesconhecidos } from "../dominio/validacao.js";
import { CANAIS_DO_CALENDARIO, ESTADO_DIA } from "./calendarioFaturamento.js";

export const ROTULO_CANAL = Object.freeze({ BALCAO: "Balcão", ANOTA_AI: "Anota AI", IFOOD: "iFood", NOVENTA_E_NOVE_FOOD: "99Food" });
export const COBERTURA_DIA = Object.freeze({ COMPLETO: "COMPLETO", PARCIAL: "PARCIAL", SEM_DADOS: "SEM_DADOS", SEM_OPERACAO: "SEM_OPERACAO", FUTURO: "FUTURO", ANTES_DO_CONTROLE: "ANTES_DO_CONTROLE" });

/** Valor do dia de UM canal a partir do dia do calendário. */
export function valorDoCanalNoDia(canal, d) {
  if (d.futuro) return { situacao: "FUTURO" };
  if (d.semOperacao) return { situacao: "SEM_OPERACAO", brutoCentavos: 0, pedidos: 0 };
  if (canal === "IFOOD" && d.ifoodOficial) return { situacao: "DIARIO", brutoCentavos: d.ifoodOficial.faturamentoCentavos, pedidos: d.ifoodOficial.pedidos, fonte: "Conciliação oficial iFood", conferencia: d.ifoodOficial.situacaoConferencia, lojas: (d.ifoodOficial.lojas ?? []).map((l) => ({ loja: l.loja, nome: l.nome, nomeDefinido: l.nomeDefinido, principal: l.principal, brutoCentavos: l.faturamentoCentavos, pedidos: l.pedidos, ticketCentavos: ticket(l.faturamentoCentavos, l.pedidos) })) };
  if (canal === "NOVENTA_E_NOVE_FOOD" && d.noventaOficial) return { situacao: "DIARIO", brutoCentavos: d.noventaOficial.itensCentavos, pedidos: d.noventaOficial.quantidade, fonte: "Relatório oficial 99Food", conferencia: d.noventaOficial.situacaoConferencia };
  if (canal === "BALCAO" && d.cobertura?.periodos?.length) {
    // SWF 76: só um relatório de UM dia é valor do dia; período maior fica sem valor diário (nunca rateado).
    const doDia = d.cobertura.periodos.filter((p) => p.periodoInicio === d.data && p.periodoFim === d.data);
    if (doDia.length === 1) return { situacao: "DIARIO", brutoCentavos: doDia[0].balcaoCentavos, pedidos: doDia[0].vendas, fonte: "SWF 76 (dia)" };
    return { situacao: "PERIODO", periodos: d.cobertura.periodos.map((p) => ({ inicio: p.periodoInicio, fim: p.periodoFim })), fonte: "SWF 76 (período)" };
  }
  if (["IFOOD", "NOVENTA_E_NOVE_FOOD"].includes(canal)) {
    if (d.cobertura?.periodos?.length) return { situacao: "PERIODO", periodos: d.cobertura.periodos.map((p) => ({ inicio: p.periodoInicio, fim: p.periodoFim })), fonte: "Demonstrativo do período" };
    // Venda registrada sem relatório oficial não é faturamento oficial do canal: aparece como pendência, sem valor do dia.
    return { situacao: d.antesDoControle ? "ANTES_DO_CONTROLE" : "SEM_DADOS" };
  }
  if (d.registro && (d.registro.vendas || d.estados.includes(ESTADO_DIA.IMPORTADO))) {
    return { situacao: "DIARIO", brutoCentavos: d.registro.brutoCentavos, pedidos: d.registro.vendas, fonte: d.registro.origem?.SAIPOS ? "SAIPOS" : "Lançamento manual", provisorio: (d.registro.provisorias?.vendas ?? 0) > 0 };
  }
  if (d.estados.includes(ESTADO_DIA.SEM_MOVIMENTO_CONFIRMADO)) return { situacao: "SEM_OPERACAO", brutoCentavos: 0, pedidos: 0 };
  return { situacao: d.antesDoControle ? "ANTES_DO_CONTROLE" : "SEM_DADOS" };
}

const comValor = (v) => v.situacao === "DIARIO" || v.situacao === "SEM_OPERACAO";
const ticket = (bruto, pedidos) => (pedidos > 0 ? Math.round(bruto / pedidos) : null);

/** Junta os canais de um dia: totais só do que tem valor, cobertura explícita, participação e ticket por canal. */
export function montarDia(data, porCanal, { hoje }) {
  const canais = Object.entries(porCanal);
  const total = canais.filter(([, v]) => comValor(v)).reduce((s, [, v]) => s + v.brutoCentavos, 0);
  const pedidos = canais.filter(([, v]) => comValor(v)).reduce((s, [, v]) => s + v.pedidos, 0);
  const situacoes = canais.map(([, v]) => v.situacao);
  let cobertura;
  if (data > hoje || situacoes.every((s) => s === "FUTURO")) cobertura = COBERTURA_DIA.FUTURO;
  else if (situacoes.every((s) => s === "ANTES_DO_CONTROLE")) cobertura = COBERTURA_DIA.ANTES_DO_CONTROLE;
  else if (situacoes.every((s) => s === "SEM_OPERACAO")) cobertura = COBERTURA_DIA.SEM_OPERACAO;
  else if (situacoes.every((s) => s === "DIARIO" || s === "SEM_OPERACAO")) cobertura = data === hoje ? COBERTURA_DIA.PARCIAL : COBERTURA_DIA.COMPLETO;
  else if (situacoes.some((s) => s === "DIARIO")) cobertura = COBERTURA_DIA.PARCIAL;
  else cobertura = COBERTURA_DIA.SEM_DADOS;
  const faltando = canais.filter(([, v]) => !comValor(v) && v.situacao !== "FUTURO").map(([c, v]) => ({ canal: c, rotulo: ROTULO_CANAL[c], situacao: v.situacao }));
  return {
    data, cobertura, // Total conhecido só se algum canal tem valor do dia (ou todos estão sem operação): canal "sem operação" sozinho, com outros
    // sem dados, não transforma o dia em R$ 0.
    brutoCentavos: situacoes.some((s) => s === "DIARIO") ? total : cobertura === COBERTURA_DIA.SEM_OPERACAO ? 0 : null,
    pedidos: situacoes.some((s) => s === "DIARIO") ? pedidos : null, ticketCentavos: ticket(total, pedidos), faltando, emAndamento: data === hoje,
    canais: canais.map(([canal, v]) => ({
      canal, rotulo: ROTULO_CANAL[canal], ...v,
      ticketCentavos: v.situacao === "DIARIO" ? ticket(v.brutoCentavos, v.pedidos) : null,
      participacao: v.situacao === "DIARIO" && total > 0 ? v.brutoCentavos / total : null,
    })),
  };
}

/** Resumo do mês: acumulado do que tem valor, média e extremos só de dias COMPLETOS, contagem por cobertura. */
export function resumirMes(dias) {
  const conta = (c) => dias.filter((d) => d.cobertura === c).length;
  const completos = dias.filter((d) => d.cobertura === COBERTURA_DIA.COMPLETO && d.brutoCentavos > 0);
  const acumulado = dias.reduce((s, d) => s + (d.brutoCentavos ?? 0), 0);
  const pedidos = dias.reduce((s, d) => s + (d.pedidos ?? 0), 0);
  const ord = [...completos].sort((a, b) => b.brutoCentavos - a.brutoCentavos);
  // Melhor dia: entre todos os dias com valor (um parcial pode ser o melhor; fica marcado). Pior: só entre completos.
  const melhor = dias.filter((d) => (d.brutoCentavos ?? 0) > 0).sort((a, b) => b.brutoCentavos - a.brutoCentavos)[0] ?? null;
  const porCanal = {};
  for (const d of dias) for (const c of d.canais) if (c.situacao === "DIARIO") { const x = (porCanal[c.canal] ??= { canal: c.canal, rotulo: c.rotulo, brutoCentavos: 0, pedidos: 0, dias: 0 }); x.brutoCentavos += c.brutoCentavos; x.pedidos += c.pedidos; x.dias += 1; }
  // 04/12: iFood por loja no mês (só dias com valor oficial do dia); a soma das lojas é o iFood consolidado.
  const lojas = new Map();
  for (const d of dias) for (const c of d.canais) for (const l of c.situacao === "DIARIO" ? c.lojas ?? [] : []) {
    const x = lojas.get(l.loja) ?? { loja: l.loja, nome: l.nome, nomeDefinido: l.nomeDefinido, principal: l.principal, brutoCentavos: 0, pedidos: 0, dias: 0 };
    x.brutoCentavos += l.brutoCentavos; x.pedidos += l.pedidos; x.dias += 1; lojas.set(l.loja, x);
  }
  const ifoodMes = porCanal.IFOOD?.brutoCentavos ?? 0;
  return {
    acumuladoCentavos: acumulado, pedidos, ticketCentavos: ticket(acumulado, pedidos),
    mediaDiaCompletoCentavos: completos.length ? Math.round(completos.reduce((s, d) => s + d.brutoCentavos, 0) / completos.length) : null,
    melhorDia: melhor ? { data: melhor.data, brutoCentavos: melhor.brutoCentavos, cobertura: melhor.cobertura } : null,
    piorDiaCompleto: ord.at(-1) ? { data: ord.at(-1).data, brutoCentavos: ord.at(-1).brutoCentavos } : null,
    dias: { completos: conta(COBERTURA_DIA.COMPLETO), parciais: conta(COBERTURA_DIA.PARCIAL), semDados: conta(COBERTURA_DIA.SEM_DADOS), semOperacao: conta(COBERTURA_DIA.SEM_OPERACAO), futuros: conta(COBERTURA_DIA.FUTURO) },
    porCanal: Object.values(porCanal).map((x) => ({ ...x, ticketCentavos: ticket(x.brutoCentavos, x.pedidos), participacao: acumulado > 0 ? x.brutoCentavos / acumulado : null })),
    lojasIfood: [...lojas.values()].map((x) => ({ ...x, ticketCentavos: ticket(x.brutoCentavos, x.pedidos), participacaoNoIfood: ifoodMes > 0 ? x.brutoCentavos / ifoodMes : null })).sort((x, y) => Number(y.principal) - Number(x.principal) || x.nome.localeCompare(y.nome)),
    acumuladoIncompleto: dias.some((d) => [COBERTURA_DIA.PARCIAL, COBERTURA_DIA.SEM_DADOS].includes(d.cobertura)),
  };
}

const mesAnterior = (mes) => somarDias(primeiroDiaDe(mes), -1).slice(0, 7);

export function operacoesDoFaturamentoDiario(b, calendario) {
  async function mesDaUnidade(ctx, mes) {
    const cals = [];
    for (const canal of CANAIS_DO_CALENDARIO) cals.push(await calendario.consultarCalendarioDeFaturamento(ctx, { canal, mes }));
    const usados = cals.filter((c) => c.canalNaUnidade);
    const hoje = cals[0]?.hoje;
    const dias = usados[0].dias.map((_, i) => {
      const data = usados[0].dias[i].data;
      const porCanal = Object.fromEntries(usados.map((c) => [c.canal, valorDoCanalNoDia(c.canal, c.dias[i])]));
      return montarDia(data, porCanal, { hoje });
    });
    return { hoje, canais: usados.map((c) => ({ canal: c.canal, rotulo: ROTULO_CANAL[c.canal], observacoes: c.observacoes, granularidadeDiaria: c.granularidadeDiaria })), dias, sistemaDeLoja: cals[0]?.sistemaDeLoja ?? null };
  }
  return {
    /** Faturamento bruto diário do mês, por canal, com cobertura; e o resumo do mês anterior para comparação. */
    async consultarFaturamentoDiario(ctx, entrada = {}) {
      semCamposDesconhecidos(entrada, ["mes", "compararMesAnterior"], "consulta");
      const mes = exigirCompetencia(entrada.mes, "mes");
      const atual = await mesDaUnidade(ctx, mes);
      const resumo = resumirMes(atual.dias);
      let anterior = null;
      if (entrada.compararMesAnterior !== false) {
        const m = mesAnterior(mes);
        const r = resumirMes((await mesDaUnidade(ctx, m)).dias);
        anterior = { mes: m, acumuladoCentavos: r.acumuladoCentavos, pedidos: r.pedidos, diasCompletos: r.dias.completos, mediaDiaCompletoCentavos: r.mediaDiaCompletoCentavos, acumuladoIncompleto: r.acumuladoIncompleto };
      }
      return { mes, ...atual, resumo, anterior };
    },
  };
}
