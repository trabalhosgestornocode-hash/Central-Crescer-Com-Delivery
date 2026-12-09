// CONFERÊNCIA SALARIAL (Folha e Benefícios): o recalculo INDEPENDENTE do sistema ao lado da folha original da contabilidade.
// Pura: recebe dados já lidos (marcações, escalas, contrato, eventos, itens da folha) e devolve, por colaborador, as horas, os valores por
// rubrica, a memória de cálculo, a diferença com a folha original e a situação da conferência. A folha original NUNCA é alterada; valores
// desconhecidos são null (nunca R$ 0,00); o que depende de decisão trabalhista fica como ESTIMATIVA com cenários lado a lado.
import { marcacoesEfetivas, reconstruirJornadas } from "./colaboradores.js";
import { calcularCompetencia, compararComFolha, RUBRICA, SITUACAO } from "./calculoTrabalhista.js";
import { aplicarConferenciaDaGestao, aplicarHabitualidade, diagnosticoSemApuracao, questoesDeResolucao } from "./resolucaoPendencias.js";
import { CENARIOS, PACOTES, PACOTE_FORTALEZA, PACOTE_TERESINA, regraDoPacote } from "./pacoteRegrasTrabalhistas.js";

export const SITUACAO_CONFERENCIA = Object.freeze({ PRONTO: "PRONTO_PARA_CONTABILIDADE", COM_PENDENCIAS: "COM_PENDENCIAS", SEM_PONTO: "SEM_PONTO_NA_COMPETENCIA", BLOQUEADO: "BLOQUEADO_SEM_SALARIO_OU_DIVISOR" });
const RUBRICA_DA_FOLHA = Object.freeze({ HORA_EXTRA_50: "HE50", HORA_EXTRA_100: "HE100", ADICIONAL_NOTURNO: "AN", DSR: "DSR" });
const DIA = 86400;

/** Pacote de regras da unidade: Fortaleza só para o North (por nome); o restante usa Teresina. A atribuição é DEVOLVIDA para a tela confirmar. */
export function pacoteDaUnidade(nomeUnidade, pacoteExplicito = null) {
  if (pacoteExplicito && PACOTES[pacoteExplicito]) return { pacote: PACOTES[pacoteExplicito], atribuicao: "INFORMADO" };
  if (/north|fortaleza/i.test(String(nomeUnidade ?? ""))) return { pacote: PACOTE_FORTALEZA, atribuicao: "PELO_NOME_DA_UNIDADE_A_CONFIRMAR" };
  return { pacote: PACOTE_TERESINA, atribuicao: "PELO_NOME_DA_UNIDADE_A_CONFIRMAR" };
}

export function feriadosDoPacote(pacote, competencia) {
  const r = regraDoPacote(pacote, "FER-NAC-2026", `${competencia}-15`);
  return (r?.parametros.datas ?? []).filter((f) => f.data.startsWith(competencia));
}

const inicioPrevisto = (e, deslocamentoMin) => {
  const xs = (Array.isArray(e?.intervalos) ? e.intervalos : []).map((i) => Date.parse(i?.start_at)).filter(Number.isFinite);
  return xs.length ? Math.round(Math.min(...xs) / 1000) + deslocamentoMin * 60 : null;
};
const janelaDe = (competencia) => { const [a, m] = competencia.split("-").map(Number); const f = (d) => d.toISOString().slice(0, 10); return { inicio: f(new Date(Date.UTC(a, m - 1, 1 - 7))), fim: f(new Date(Date.UTC(a, m, 7))) }; };

/** Contrato: o CADASTRO primeiro; na falta, o que a folha original documenta (marcado como origem, para confirmar no contrato). */
export function contratoParaCalculo({ contrato, folhaLeitura }) {
  const k = contrato?.salarioBaseCentavos ? contrato : null;
  const div = Number.isInteger(k?.cargaMensalHoras) && k.cargaMensalHoras >= 1 ? k.cargaMensalHoras : null;
  const fSal = Number.isInteger(folhaLeitura?.salarioContratualCentavos) && folhaLeitura.salarioContratualCentavos > 0 ? folhaLeitura.salarioContratualCentavos : null;
  const fDiv = Number.isInteger(folhaLeitura?.cargaMensalSegundos) && folhaLeitura.cargaMensalSegundos > 0 ? Math.round(folhaLeitura.cargaMensalSegundos / 3600) : null;
  return {
    salarioBaseCentavos: k?.salarioBaseCentavos ?? fSal, divisor: div ?? fDiv, regime: k?.regime ?? null,
    origemSalario: k ? "CADASTRO" : fSal ? "FOLHA_ORIGINAL" : null, origemDivisor: div ? "CADASTRO" : fDiv ? "FOLHA_ORIGINAL" : null,
  };
}

/**
 * Conferência de UM colaborador. `folhaItens`: itens da folha oficial vigente do colaborador ({ rubrica, natureza, valorCentavos }) ou null (sem folha).
 * `cenarios`: ids a calcular lado a lado (o primeiro é o principal).
 */
export function conferirColaborador({ competencia, colaborador, contrato, folhaLeitura = null, marcacoes = [], ajustes = [], escalas = [], eventos = [], folhaItens = null, pacote, cenarios = ["BASE"], deslocamentoMin = -180, podeVerValores = true, unidadeNome = null, marcacoesPorMes = {}, marcacoesIntervalo = null }) {
  const efetivas = marcacoesEfetivas(marcacoes, ajustes);
  const rec0 = reconstruirJornadas(efetivas, { deslocamentoMin });
  const rec = { ...rec0, jornadas: aplicarHabitualidade(aplicarConferenciaDaGestao(rec0.jornadas)) };
  const esc = escalas.map((e) => ({ data: e.data, tipo: e.tipo, previstoSeg: e.previstoSeg ?? null, inicioPrevistoSeg: inicioPrevisto(e, deslocamentoMin) }));
  const ct = contratoParaCalculo({ contrato, folhaLeitura });
  const ausencias = eventos.filter((e) => ["FERIAS", "AFASTAMENTO"].includes(e.tipo) && e.inicio && e.fim).map((e) => ({ inicio: e.inicio, fim: e.fim, tipo: e.tipo }));
  const vinculo = { inicio: colaborador.admissao ?? folhaLeitura?.admissao ?? null, fim: colaborador.desligamento ?? null };
  const base = { competencia, colaborador: { id: colaborador.id, nome: colaborador.nome }, jornadas: rec.jornadas, escalas: esc, contrato: { salarioBaseCentavos: ct.salarioBaseCentavos, divisor: ct.divisor, regime: ct.regime }, vinculo, ausencias, feriados: feriadosDoPacote(pacote, competencia), pacote, janelaCarregada: janelaDe(competencia) };
  const porCenario = cenarios.map((id) => calcularCompetencia({ ...base, cenario: CENARIOS[id] ?? CENARIOS.BASE }));
  const principal = porCenario[0];
  const original = folhaItens ? Object.fromEntries(Object.values(RUBRICA_DA_FOLHA).map((k) => [k, 0])) : null;
  if (original) for (const i of folhaItens) { const k = RUBRICA_DA_FOLHA[i.rubrica]; if (k && i.natureza === "PROVENTO") original[k] += i.valorCentavos ?? 0; }
  const comparacao = compararComFolha({ calculo: principal, original });
  const motivosPendentes = principal.rubricas.flatMap((r) => r.motivos).filter((m) => !["REGRAS_NAO_HOMOLOGADAS"].includes(m));
  const situacao = principal.pendencias.some((p) => p.codigo === "SEM_MARCACOES_NA_COMPETENCIA") ? SITUACAO_CONFERENCIA.SEM_PONTO
    : principal.salarioBaseCentavos == null || principal.divisor == null ? SITUACAO_CONFERENCIA.BLOQUEADO
    : principal.rubricas.some((r) => r.situacao !== SITUACAO.CONFERIVEL && r.quantidadeSeg !== 0 && r.rubrica !== RUBRICA.ATRASO) || motivosPendentes.length ? SITUACAO_CONFERENCIA.COM_PENDENCIAS : SITUACAO_CONFERENCIA.PRONTO;
  const linha = {
    colaboradorId: colaborador.id, nome: colaborador.nome, situacaoColaborador: colaborador.situacao ?? null, desligamento: colaborador.desligamento ?? null,
    contrato: { origemSalario: ct.origemSalario, origemDivisor: ct.origemDivisor, divisor: ct.divisor, regime: principal.regime, regimeInferido: principal.regimeInferido, salarioBaseCentavos: ct.salarioBaseCentavos, horaNormalCentavos: principal.horaNormalCentavosArredondado },
    situacao, calculo: principal, comparacao, original,
    cenarios: porCenario.map((c) => ({ id: c.cenario.id, nome: c.cenario.nome, totalAdicionaisCentavos: c.totalAdicionaisCentavos, rubricas: c.rubricas.map((r) => ({ rubrica: r.rubrica, quantidadeSeg: r.quantidadeSeg, valorCentavos: r.valorCentavos })) })),
    resolucao: {
      questoes: questoesDeResolucao({ competencia, colaborador: { id: colaborador.id, nome: colaborador.nome }, unidade: unidadeNome, jornadas: rec.jornadas, escalas: esc, calculo: principal, duplicadas: rec.duplicadas ?? [] }),
      inferidasPorHabitualidade: rec.jornadas.filter((j) => j.conferidaPorPadrao && j.dia.startsWith(competencia)).map((j) => ({ dia: j.dia, criterio: "HABITUALIDADE", inferencia: true, ...j.conferidaPorPadrao, marcacoes: j.marcacoes.map((m) => ({ id: m.id, momento: m.momento, hora: m.hora, mais1: !!m.mais1 })), trabalhadoSeg: j.trabalhadoSeg })),
      alertasJornadaExcessiva: rec.jornadas.filter((j) => j.sinais.includes("ALERTA_JORNADA_EXCESSIVA") && j.dia.startsWith(competencia)).map((j) => ({ dia: j.dia, trabalhadoSeg: j.trabalhadoSeg, marcacoes: j.marcacoes.map((m) => ({ hora: m.hora, mais1: !!m.mais1 })) })),
      conferidasPelaGestao: rec.jornadas.filter((j) => j.conferidaPelaGestao && j.dia.startsWith(competencia)).map((j) => j.dia),
      historico: (ajustes ?? []).filter((a) => a.situacao !== "CANCELADO" && a.competencia === competencia).map((a) => ({ id: a.id, tipo: a.tipo, justificativa: a.justificativa, criadoEm: a.criadoEm ?? null, criadoPor: a.criadoPor ?? null, momento: a.novoMomento ?? null })),
    },
    jornadasIncompletas: rec.jornadas.filter((j) => j.incompleta && j.dia.startsWith(competencia)).map((j) => ({ dia: j.dia, sinais: j.sinais })),
    diagnostico: principal.totalAdicionaisCentavos == null ? diagnosticoSemApuracao({ competencia, colaborador, vinculo, contrato: ct, escalas: esc, marcacoesPorMes, marcacoesNaCompetencia: marcacoes.filter((m) => String(m.momento).slice(0, 7) === competencia).length, marcacoesIntervalo, folhaLeitura, original, salarioConhecido: ct.salarioBaseCentavos != null, divisorConhecido: ct.divisor != null }) : null,
    pagamentos: { comprovadosCentavos: null, motivo: "COMPROVANTES_NAO_INFORMADOS" },
    complemento: { brutoCentavos: comparacao.diferencaTotalCentavos, situacao: "PENDENTE_DE_VALIDACAO", observacao: "Diferença BRUTA de adicionais; o líquido depende de INSS/IRRF, comprovantes e validação da contabilidade." },
  };
  return podeVerValores ? linha : ocultarValores(linha);
}

/** Sem a permissão sensível: horas e situações continuam; dinheiro (salário, valores, diferenças) vira null. */
export function ocultarValores(l) {
  const z = (o, ks) => { for (const k of ks) if (k in o) o[k] = null; return o; };
  const c = structuredClone(l);
  z(c.contrato, ["salarioBaseCentavos", "horaNormalCentavos"]); c.original = null;
  z(c.calculo, ["totalAdicionaisCentavos", "totalPorSituacao", "salarioBaseCentavos", "horaNormalCentavosArredondado"]);
  c.calculo.dsr.baseCentavos = null;
  for (const r of c.calculo.rubricas) { r.valorCentavos = null; for (const p of r.parcelas) p.valorCentavos = null; }
  c.comparacao = { linhas: c.comparacao.linhas.map((x) => ({ ...x, originalCentavos: null, recalculadoCentavos: null, diferencaCentavos: null })), totalOriginalCentavos: null, totalRecalculadoCentavos: null, diferencaTotalCentavos: null };
  c.cenarios = c.cenarios.map((s) => ({ ...s, totalAdicionaisCentavos: null, rubricas: s.rubricas.map((r) => ({ ...r, valorCentavos: null })) }));
  for (const q of c.resolucao?.questoes ?? []) { q.valorDoDiaCentavos = null; for (const x of [...(q.rubricasDoDia ?? []), ...(q.valorBloqueadoPorEsta ?? [])]) x.valorCentavos = null; }
  c.complemento.brutoCentavos = null; c.valoresOcultos = true;
  return c;
}

/** Totais da tela: soma só o que tem valor; quem não tem entra em `pendentes` (nunca como zero). Separa conferível, estimativa e bloqueado. */
export function totaisDaConferencia(linhas) {
  const t = { colaboradores: linhas.length, porSituacao: {}, originalCentavos: 0, recalculadoCentavos: 0, diferencaCentavos: 0, comValor: 0, semValor: 0, porClasse: { CONFERIVEL: 0, ESTIMATIVA: 0, BLOQUEADO: 0 } };
  for (const l of linhas) {
    t.porSituacao[l.situacao] = (t.porSituacao[l.situacao] ?? 0) + 1;
    const r = l.calculo.totalAdicionaisCentavos;
    if (r == null) { t.semValor += 1; continue; }
    t.comValor += 1; t.recalculadoCentavos += r; t.originalCentavos += l.comparacao.totalOriginalCentavos ?? 0;
    for (const x of l.calculo.rubricas.filter((y) => y.natureza === "PROVENTO" && y.valorCentavos != null)) t.porClasse[x.situacao] += x.valorCentavos;
  }
  t.diferencaCentavos = t.recalculadoCentavos - t.originalCentavos;
  return t;
}
