// PACOTES DE REGRAS TRABALHISTAS versionados (Colaboradores — motor de cálculo). Dados PÚBLICOS (CCT registrada, CLT, EC 141/2026): nenhuma
// informação de pessoa, salário ou folha. Cada regra traz FONTE, VIGÊNCIA, ABRANGÊNCIA, VERSÃO e SITUAÇÃO DE VALIDAÇÃO — nada é aplicado
// sem o pacote da unidade e NENHUM pacote é aplicado a outra cidade: Teresina NÃO vale para Fortaleza (North) até a CCT do Ceará ser lida.
//
// situacaoFonte:  CONFERIDA_NA_FONTE | INFORMADA_NAO_CONFERIDA | CONFIRMADA_PELA_GESTAO | PENDENTE
// homologacao:    PENDENTE → HOMOLOGADA (só pela contabilidade/jurídico, fora do código). Valores calculados com regra não homologada são ESTIMATIVA.

export const SITUACAO_FONTE = Object.freeze({ CONFERIDA: "CONFERIDA_NA_FONTE", INFORMADA: "INFORMADA_NAO_CONFERIDA", GESTAO: "CONFIRMADA_PELA_GESTAO", PENDENTE: "PENDENTE" });

const FONTE_CCT = "CCT-PI000023/2025 (SINTSHOGASTROPI × SINDHAPI), registro MR005274/2025, vigência 01/01/2025–31/12/2026";

export const PACOTE_TERESINA = Object.freeze({
  id: "teresina", versao: "teresina-2026-12-09.1",
  abrangencia: Object.freeze({ cidade: "Teresina/PI", categoria: "Hotelaria e gastronomia (fast-food, lanchonete, sorveteria, restaurante, café)", instrumento: FONTE_CCT, unidades: ["acai-saci", "subway-saci"] }),
  homologacao: "PENDENTE",
  regras: Object.freeze([
    { id: "AN-01", tema: "Adicional noturno", referencia: `${FONTE_CCT} — cl. 10ª (20%, 22h–05h); CLT art. 73 §§1º–2º (hora de 52′30″)`, vigenciaInicio: "2025-01-01", vigenciaFim: "2026-12-31", situacaoFonte: SITUACAO_FONTE.CONFERIDA,
      parametros: { inicio: "22:00", fim: "05:00", percentualBp: 2000, segundosHoraNoturna: 3150, prorrogacao: true }, obs: "Prorrogação (Súmula 60 II TST) ainda não lida: cenário configurável; por padrão só quando a jornada começa dentro do período noturno." },
    { id: "HE-01", tema: "Hora extra — dias úteis", referencia: `${FONTE_CCT} — cl. 9ª; CLT art. 59 §1º`, vigenciaInicio: "2025-01-01", vigenciaFim: "2026-12-31", situacaoFonte: SITUACAO_FONTE.CONFERIDA, parametros: { percentualBp: 5000 } },
    { id: "HE-02", tema: "Hora extra — domingos e feriados", referencia: `${FONTE_CCT} — cl. 9ª e cl. 24ª §§5º–6º`, vigenciaInicio: "2025-01-01", vigenciaFim: "2026-12-31", situacaoFonte: SITUACAO_FONTE.CONFERIDA, parametros: { percentualBp: 10000 },
      obs: "Feriado em plantão 12x36: não se presume HE 100% (CLT 59-A p.ú. diz que a remuneração mensal já compensa feriados) — cenário configurável." },
    { id: "DSR-01", tema: "DSR sobre horas extras e adicional noturno", referencia: `${FONTE_CCT} — cl. 9ª §1º`, vigenciaInicio: "2025-01-01", vigenciaFim: "2026-12-31", situacaoFonte: SITUACAO_FONTE.CONFERIDA,
      parametros: { formula: "adicionais ÷ dias úteis do mês × (domingos + feriados no vínculo)" }, obs: "Fórmula é a da folha original (confirmar com a contabilidade)." },
    { id: "JOR-44", tema: "Jornada semanal", referencia: `${FONTE_CCT} — cl. 24ª; CF art. 7º XIII`, vigenciaInicio: "2025-01-01", vigenciaFim: "2026-12-15", situacaoFonte: SITUACAO_FONTE.CONFERIDA, parametros: { semanalSeg: 44 * 3600, diasDeTrabalhoNaSemana: 6, diariaSeg: 8 * 3600 },
      obs: "A EC 141/2026 reduz para 42 h a partir de 16/12/2026: competências posteriores exigem novo pacote." },
    { id: "TOL-01", tema: "Tolerância de marcação", referencia: "CLT art. 58 §1º; CCT cl. 25ª", vigenciaInicio: "2001-06-19", vigenciaFim: null, situacaoFonte: SITUACAO_FONTE.CONFERIDA, parametros: { minutosPorMarcacao: 5, maximoDiarioMinutos: 10 } },
    { id: "INT-01", tema: "Intervalo intrajornada", referencia: `${FONTE_CCT} — cl. 24ª (mín. 30 min); CLT art. 71 §4º`, vigenciaInicio: "2025-01-01", vigenciaFim: "2026-12-31", situacaoFonte: SITUACAO_FONTE.CONFERIDA, parametros: { acimaDe6hMinimoMin: 30, clt71MinimoMin: 60, acrescimoBp: 5000 } },
    { id: "12X36-01", tema: "Plantão 12x36", referencia: `${FONTE_CCT} — cl. 24ª §1º (12x36: 1 h de intervalo)`, vigenciaInicio: "2025-01-01", vigenciaFim: "2026-12-31", situacaoFonte: SITUACAO_FONTE.CONFERIDA, parametros: { plantaoTrabalhadoSeg: 11 * 3600, folgaMinimaSeg: 34 * 3600 } },
    { id: "FER-NAC-2026", tema: "Feriados nacionais 2026", referencia: "Lei 662/1949, Lei 6.802/1980, Lei 14.759/2023 (não lidas)", vigenciaInicio: "2026-01-01", vigenciaFim: "2026-12-31", situacaoFonte: SITUACAO_FONTE.INFORMADA,
      parametros: { datas: [["2026-01-01", "Confraternização"], ["2026-04-03", "Paixão de Cristo"], ["2026-04-21", "Tiradentes"], ["2026-05-01", "Dia do Trabalho"], ["2026-09-07", "Independência"], ["2026-10-12", "N. Sra. Aparecida"], ["2026-11-02", "Finados"], ["2026-11-15", "Proclamação da República"], ["2026-11-20", "Consciência Negra"], ["2026-12-25", "Natal"]].map(([data, nome]) => ({ data, nome })) },
      obs: "Feriados estaduais e municipais NÃO incluídos: dependem de lei/decreto verificável." },
  ]),
});

/** Fortaleza/CE (North Shopping): CCT de FAST FOOD CE001512/2026 (texto integral lido no Mediador em 09/12/2026). NÃO herda nada de Teresina e NÃO mistura com a CCT de restaurantes/lanchonetes (CE001453/2026, texto não lido, não aplicada). */
const FONTE_CE = "CCT 2026/2027 SINDIFAST FOOD-CE (Sind. dos Trabalhadores nas Empresas de Refeições Rápidas — Fast Food — de Fortaleza, CNPJ 22.229.233/0001-01) × SINDIREST-CE (CNPJ 07.577.039/0001-15), registro MTE CE001512/2026 (solicitação MR061863/2026, registrada em 29/09/2026), vigência 01/07/2026–30/06/2027, abrangência territorial Fortaleza/CE";
const VI = "2026-07-01"; const VF = "2027-06-30";
export const PACOTE_FORTALEZA = Object.freeze({
  id: "fortaleza", versao: "fortaleza-2026-12-09.1",
  abrangencia: Object.freeze({ cidade: "Fortaleza/CE", categoria: "Empresas de refeições rápidas (fast food)", instrumento: FONTE_CE, aplicabilidade: "A_CONFIRMAR: categoria e base territorial coincidem com a loja; falta confirmar o enquadramento (CNAE da empresa e representação patronal pelo SINDIREST-CE) com a contabilidade", naoMisturar: "CE001453/2026 (restaurantes e lanchonetes, SINDGASTRO-CE × SINDIREST-CE) é outro instrumento: não lido e não aplicado", unidades: ["subway-north"] }),
  homologacao: "PENDENTE",
  regras: Object.freeze([
    { id: "CCT-CE", tema: "Instrumento coletivo aplicável", referencia: FONTE_CE, vigenciaInicio: VI, vigenciaFim: VF, situacaoFonte: SITUACAO_FONTE.CONFERIDA, parametros: {}, obs: "Aplicabilidade à Subway North Shopping a confirmar (enquadramento)." },
    { id: "AN-01", tema: "Adicional noturno", referencia: `${FONTE_CE} — cl. 8ª (mínimo 20% sobre a hora normal, 22h–05h); hora reduzida e prorrogação: a CCT é omissa, vale a CLT art. 73 §§1º e 5º e a Súmula 60 II do TST`, vigenciaInicio: VI, vigenciaFim: VF, situacaoFonte: SITUACAO_FONTE.CONFERIDA,
      parametros: { inicio: "22:00", fim: "05:00", percentualBp: 2000, segundosHoraNoturna: 3150, prorrogacao: true }, obs: "Hora reduzida e prorrogação vêm da CLT/TST (CCT omissa): cenário configurável." },
    { id: "HE-01", tema: "Hora extra — dias úteis", referencia: `${FONTE_CE} — cl. 7ª (50% nos dias úteis)`, vigenciaInicio: VI, vigenciaFim: VF, situacaoFonte: SITUACAO_FONTE.CONFERIDA, parametros: { percentualBp: 5000 } },
    { id: "HE-02", tema: "Hora extra — domingos de folga, feriados e folgas não compensadas", referencia: `${FONTE_CE} — cl. 7ª (100%); cl. 20ª §3º (feriado trabalhado: dia em dobro OU folga compensatória em até 120 dias); cl. 43ª §3º`, vigenciaInicio: VI, vigenciaFim: VF, situacaoFonte: SITUACAO_FONTE.CONFERIDA, parametros: { percentualBp: 10000, compensacaoFeriadoDias: 120 },
      obs: "Feriado compensado por folga no prazo não gera o dobro: depende de saber se a folga foi dada (escala). 12x36: CCT omissa, vale o art. 59-A da CLT (cenário LEI_59A_12X36)." },
    { id: "JOR-44", tema: "Jornada semanal", referencia: `${FONTE_CE} — cl. 20ª (44 h semanais; excedente é hora extra); cl. 20ª §4º (10–12 h em até 2 dias por semana, excedente a 10 h compensado em 7 dias, em dobro); cl. 19ª (banco de horas individual não autorizado; exige acordo coletivo)`, vigenciaInicio: VI, vigenciaFim: "2026-12-15", situacaoFonte: SITUACAO_FONTE.CONFERIDA, parametros: { semanalSeg: 44 * 3600, diasDeTrabalhoNaSemana: 6, diariaSeg: 8 * 3600 },
      obs: "A EC 141/2026 reduz para 42 h a partir de 16/12/2026 (informado, não conferido): competências posteriores exigem novo pacote." },
    { id: "INT-01", tema: "Intervalo intrajornada", referencia: `${FONTE_CE} — cl. 20ª §1º (mínimo de 30 min se a refeição é no estabelecimento, em local apropriado; máximo de 4 h); CLT art. 71 §4º`, vigenciaInicio: VI, vigenciaFim: VF, situacaoFonte: SITUACAO_FONTE.CONFERIDA, parametros: { acimaDe6hMinimoMin: 30, clt71MinimoMin: 60, acrescimoBp: 5000 }, obs: "Redução a 30 min exige a refeição no estabelecimento (verificar)." },
    { id: "TOL-01", tema: "Tolerância de marcação", referencia: "CLT art. 58 §1º (a CCT não trata)", vigenciaInicio: "2001-06-19", vigenciaFim: null, situacaoFonte: SITUACAO_FONTE.INFORMADA, parametros: { minutosPorMarcacao: 5, maximoDiarioMinutos: 10 } },
    { id: "FER-NAC-2026", tema: "Feriados nacionais 2026", referencia: "Lei 662/1949, Lei 6.802/1980, Lei 14.759/2023 (não lidas)", vigenciaInicio: "2026-01-01", vigenciaFim: "2026-12-31", situacaoFonte: SITUACAO_FONTE.INFORMADA, parametros: PACOTE_TERESINA.regras.find((r) => r.id === "FER-NAC-2026").parametros,
      obs: "Feriados estaduais (25/03) e municipais de Fortaleza (13/08) não entram em novembro; dependem de lei verificável." },
  ]),
});

export const PACOTES = Object.freeze({ [PACOTE_TERESINA.id]: PACOTE_TERESINA, [PACOTE_FORTALEZA.id]: PACOTE_FORTALEZA });

/** Regra do pacote vigente na data (null se não existir ou não vigorar). */
export function regraDoPacote(pacote, id, data) {
  const r = (pacote?.regras ?? []).find((x) => x.id === id);
  if (!r) return null;
  if (data && ((r.vigenciaInicio && data < r.vigenciaInicio) || (r.vigenciaFim && data > r.vigenciaFim))) return null;
  return r;
}

/** CENÁRIOS configuráveis. Cada decisão trabalhista ainda não tomada é um parâmetro com a hipótese explícita; nada vira valor definitivo sozinho. */
export const CENARIO_BASE = Object.freeze({
  id: "BASE", nome: "Critério da gestão (HE 100% na data civil do feriado; demais extras HE 50%)",
  metodoHoraExtra44h: "SEMANAL_PRORATA",       // SEMANAL_PRORATA | SEMANAL_SEM_DUPLICAR | DIARIO_ESCALA
  metodoHoraExtra12x36: "EXCESSO_DO_PLANTAO",  // EXCESSO_DO_PLANTAO | DIARIO_ESCALA
  feriado: "HORAS_EM_DOBRO",                    // HORAS_EM_DOBRO (×2 sobre a hora, como a folha) | ADICIONAL_100 (×1 sobre o salário mensal) | COMPENSADO (sem adicional)
  feriado12x36: "IGUAL_AOS_DEMAIS",             // IGUAL_AOS_DEMAIS | COMPENSADO
  feriadoCriterio: "DIA_CIVIL",                 // DIA_CIVIL (decisão do dono, 09/12: só as horas dentro da data civil do feriado, mesmo em jornada iniciada na véspera) | DIA_DE_INICIO (legado)
  semanaDeBorda: "PENDENTE",                    // PENDENTE | PELO_FECHAMENTO
  horaNoturnaReduzida: true,
  prorrogacaoNoturna: "JANELA_COBERTA",        // JANELA_COBERTA (começa na janela OU jornada mista que cobre 22h–05h) | SUMULA_60_INTEGRAL (só se começa na janela) | SEMPRE | NENHUMA
  prorrogacao12x36: "IGUAL",                    // IGUAL | COMPENSADA (CLT 59-A, parágrafo único)
  dsr: true, intervaloSuprimidoMinimo: "CCT",   // CCT (30 min) | CLT (60 min) | DESLIGADO
  atrasos: "SO_QUANTIDADE",                     // SO_QUANTIDADE | DESCONTAR
});

export const CENARIOS = Object.freeze({
  BASE: CENARIO_BASE,
  FERIADO_DIA_DE_INICIO: Object.freeze({ ...CENARIO_BASE, id: "FERIADO_DIA_DE_INICIO", nome: "Feriado pelo dia da ENTRADA (critério anterior: a jornada inteira)", feriadoCriterio: "DIA_DE_INICIO" }),
  FERIADO_ADICIONAL_100: Object.freeze({ ...CENARIO_BASE, id: "FERIADO_ADICIONAL_100", nome: "Feriado: só o adicional de 100% (mensalista já recebe o dia)", feriado: "ADICIONAL_100" }),
  FERIADO_12X36_COMPENSADO: Object.freeze({ ...CENARIO_BASE, id: "FERIADO_12X36_COMPENSADO", nome: "Feriado no 12x36 compensado pela remuneração mensal", feriado12x36: "COMPENSADO" }),
  SEMANAL_SEM_DUPLICAR: Object.freeze({ ...CENARIO_BASE, id: "SEMANAL_SEM_DUPLICAR", nome: "Hora extra semanal sem duplicar o excedente diário", metodoHoraExtra44h: "SEMANAL_SEM_DUPLICAR" }),
  PRORROGACAO_SO_ENTRADA_NO_NOTURNO: Object.freeze({ ...CENARIO_BASE, id: "PRORROGACAO_SO_ENTRADA_NO_NOTURNO", nome: "Prorrogação só se a jornada começa dentro de 22h–05h (restritivo)", prorrogacaoNoturna: "SUMULA_60_INTEGRAL" }),
  LEI_59A_12X36: Object.freeze({ ...CENARIO_BASE, id: "LEI_59A_12X36", nome: "12x36 pelo art. 59-A da CLT: feriados e prorrogação noturna compensados pela remuneração mensal", feriado12x36: "COMPENSADO", prorrogacao12x36: "COMPENSADA" }),
  PRORROGACAO_SEMPRE: Object.freeze({ ...CENARIO_BASE, id: "PRORROGACAO_SEMPRE", nome: "Prorrogação noturna em toda jornada que passa das 5h", prorrogacaoNoturna: "SEMPRE" }),
  SEMANA_DE_BORDA_NO_FECHAMENTO: Object.freeze({ ...CENARIO_BASE, id: "SEMANA_DE_BORDA_NO_FECHAMENTO", nome: "Semana que cruza o mês paga no mês em que fecha", semanaDeBorda: "PELO_FECHAMENTO" }),
});

const TEMA_PARA_TIPO = Object.freeze({ "Adicional noturno": "ADICIONAL_NOTURNO", "Hora extra — dias úteis": "HORA_EXTRA", "Hora extra — domingos e feriados": "HORA_EXTRA", "Hora extra — domingos de folga, feriados e folgas não compensadas": "HORA_EXTRA", "Jornada semanal": "JORNADA", "Feriados nacionais 2026": "FERIADO" });
/**
 * UMA lista de regras para as telas e exportações: o que o motor aplica (pacote por cidade), de onde vem (fonte), se foi LIDO na fonte ou
 * apenas INFORMADO, se ESTÁ cadastrado no banco e se o pacote já foi HOMOLOGADO. Um mesmo vocabulário em todos os lugares:
 *   aplicada (usada no cálculo) · inferida (fonte informada e não conferida, ou aplicabilidade a confirmar) · aguardando homologação · cadastrada no banco.
 */
export function regrasUnificadas(regrasDoBanco = []) {
  const doBanco = (r) => regrasDoBanco.some((b) => b.situacao === "ATIVA" && (b.tipo === TEMA_PARA_TIPO[r.tema] || b.codigo === r.id));
  return Object.values(PACOTES).flatMap((p) => p.regras.map((r) => {
    const aplicabilidadeAConfirmar = /A_CONFIRMAR/.test(String(p.abrangencia?.aplicabilidade ?? ""));
    const inferida = r.situacaoFonte !== SITUACAO_FONTE.CONFERIDA || aplicabilidadeAConfirmar;
    const estados = ["APLICADA_NO_CALCULO", ...(inferida ? ["INFERIDA"] : []), ...(p.homologacao === "HOMOLOGADA" ? ["HOMOLOGADA"] : ["AGUARDANDO_HOMOLOGACAO"]), doBanco(r) ? "CADASTRADA_NO_BANCO" : "SO_NO_PACOTE_DO_MOTOR"];
    return { pacote: p.id, pacoteVersao: p.versao, cidade: p.abrangencia?.cidade ?? null, id: r.id, tema: r.tema, referencia: r.referencia, vigenciaInicio: r.vigenciaInicio ?? null, vigenciaFim: r.vigenciaFim ?? null, situacaoFonte: r.situacaoFonte, aplicabilidade: aplicabilidadeAConfirmar ? "A_CONFIRMAR" : "CONFIRMADA", estados, obs: r.obs ?? null };
  }));
}
