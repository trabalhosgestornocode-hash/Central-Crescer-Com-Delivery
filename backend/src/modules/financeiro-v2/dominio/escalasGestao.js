// Colaboradores 3.0 — ESCALA DA GESTÃO (referência operacional). Funções puras: modelos 12x36 / 6x1 / personalizado, validação,
// carga prevista, cobertura por dia e turno e comparação com a escala do ponto (AvanteOne), que é só fonte externa de comparação.
// Nunca inventa folga ou falta: dia sem registro na grade é "SEM ESCALA".

export const TIPO_DIA = Object.freeze({ TRABALHO: "TRABALHO", FOLGA: "FOLGA", FERIAS: "FERIAS", AFASTAMENTO: "AFASTAMENTO" });
export const ESTADO_ESCALA = Object.freeze({ RASCUNHO: "RASCUNHO", APROVADA: "APROVADA", SUBSTITUIDA: "SUBSTITUIDA" });
export const ORIGEM_ESCALA = Object.freeze({ EDITOR: "EDITOR", IMPORTACAO: "IMPORTACAO", DUPLICACAO: "DUPLICACAO" });
export const MODELOS = Object.freeze({ DOZE_POR_TRINTA_E_SEIS: "12X36", SEIS_POR_UM: "6X1", PERSONALIZADO: "PERSONALIZADO" });

const HORA = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const DATA = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;
const MIN_DIA = 1440;

export const minutos = (hhmm) => { const [h, m] = String(hhmm).split(":").map(Number); return h * 60 + m; };
export const hhmm = (min) => `${String(Math.floor(((min % MIN_DIA) + MIN_DIA) % MIN_DIA / 60)).padStart(2, "0")}:${String(((min % 60) + 60) % 60).padStart(2, "0")}`;

export function diasDaCompetencia(competencia) {
  if (!/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(String(competencia))) throw new Error("Competência inválida (AAAA-MM).");
  const [a, m] = competencia.split("-").map(Number);
  const n = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${competencia}-${String(i + 1).padStart(2, "0")}`);
}
export const diaDaSemana = (data) => new Date(`${data}T00:00:00Z`).getUTCDay(); // 0 = domingo

/** Carga: [entrada, saída] atravessa a meia-noite quando saída <= entrada. `previstoMin` inclui a pausa; `liquidoMin` não. */
export function cargaDoDia(d) {
  if (d?.tipo !== TIPO_DIA.TRABALHO) return { previstoMin: 0, liquidoMin: 0 };
  const e = minutos(d.entrada);
  const fim = (x) => { const v = minutos(x); return v <= e ? v + MIN_DIA : v; };
  const previstoMin = fim(d.saida) - e;
  let pausa = 0;
  if (d.saidaIntervalo && d.retornoIntervalo) { const si = fim(d.saidaIntervalo); const ret = fim(d.retornoIntervalo); pausa = Math.max(0, (ret < si ? ret + MIN_DIA : ret) - si); }
  return { previstoMin, liquidoMin: Math.max(0, previstoMin - pausa) };
}

export function validarDia(d, rotulo = "dia") {
  if (!d || typeof d !== "object") throw new Error(`Escala: ${rotulo} inválido.`);
  if (!TIPO_DIA[d.tipo]) throw new Error(`Escala: tipo de ${rotulo} inválido (${String(d.tipo)}).`);
  const limpo = { tipo: d.tipo };
  if (d.tipo === TIPO_DIA.TRABALHO) {
    for (const k of ["entrada", "saida"]) if (!HORA.test(String(d[k] ?? ""))) throw new Error(`Escala: ${k} obrigatória (HH:MM) em dia de trabalho (${rotulo}).`);
    const temSi = d.saidaIntervalo != null && d.saidaIntervalo !== ""; const temRet = d.retornoIntervalo != null && d.retornoIntervalo !== "";
    if (temSi !== temRet) throw new Error(`Escala: informe saída e retorno do intervalo juntos (${rotulo}).`);
    if (temSi && !(HORA.test(d.saidaIntervalo) && HORA.test(d.retornoIntervalo))) throw new Error(`Escala: intervalo inválido (${rotulo}).`);
    limpo.entrada = d.entrada; limpo.saida = d.saida;
    if (temSi) { limpo.saidaIntervalo = d.saidaIntervalo; limpo.retornoIntervalo = d.retornoIntervalo; }
    if (d.troca) { limpo.troca = { com: d.troca.com ? String(d.troca.com) : null, motivo: d.troca.motivo ? String(d.troca.motivo).slice(0, 200) : null }; }
  }
  if (d.observacao) limpo.observacao = String(d.observacao).slice(0, 200);
  return limpo;
}

/** grade: { [colaboradorId]: { [AAAA-MM-DD]: dia } } — só dias dentro da competência; vazio = sem escala (nada é inferido). */
export function validarGrade(grade, competencia) {
  if (!grade || typeof grade !== "object" || Array.isArray(grade)) throw new Error("Escala: grade inválida.");
  const dias = new Set(diasDaCompetencia(competencia));
  const saida = {};
  for (const [col, porDia] of Object.entries(grade)) {
    if (!/^[0-9a-f-]{36}$/i.test(col)) throw new Error("Escala: colaborador inválido na grade.");
    if (!porDia || typeof porDia !== "object") throw new Error("Escala: dias inválidos.");
    const linha = {};
    for (const [data, d] of Object.entries(porDia)) {
      if (!DATA.test(data) || !dias.has(data)) throw new Error(`Escala: a data ${data} está fora da competência ${competencia}.`);
      if (d == null) continue;
      linha[data] = validarDia(d, data);
    }
    if (Object.keys(linha).length) saida[col] = linha;
  }
  return saida;
}

/**
 * Modelos de jornada. `turno` = { entrada, saidaIntervalo?, retornoIntervalo?, saida }.
 *  - 12x36: dias alternados de trabalho/folga a partir de `primeiroTrabalho` (a folga é o dia seguinte).
 *  - 6x1: seis dias de trabalho e um de folga; a folga cai em `folgaSemana` (0 = domingo) ou, se não informada, a cada 7 dias a partir de `primeiraFolga`.
 *  - personalizado: `padraoSemana` = 7 posições (domingo a sábado), cada uma um turno ou null (folga).
 */
export function gerarModelo({ modelo, competencia, turno, primeiroTrabalho, primeiraFolga, folgaSemana, padraoSemana }) {
  const dias = diasDaCompetencia(competencia);
  const t = modelo === MODELOS.PERSONALIZADO ? null : validarDia({ tipo: TIPO_DIA.TRABALHO, ...turno }, "turno");
  const saida = {};
  const trabalho = () => ({ ...t });
  if (modelo === MODELOS.DOZE_POR_TRINTA_E_SEIS) {
    if (!DATA.test(String(primeiroTrabalho ?? ""))) throw new Error("12x36: informe o primeiro dia de trabalho (AAAA-MM-DD).");
    const base = Date.parse(`${primeiroTrabalho}T00:00:00Z`);
    for (const d of dias) { const dif = Math.round((Date.parse(`${d}T00:00:00Z`) - base) / 86400000); saida[d] = (((dif % 2) + 2) % 2 === 0) ? trabalho() : { tipo: TIPO_DIA.FOLGA }; }
  } else if (modelo === MODELOS.SEIS_POR_UM) {
    if (Number.isInteger(folgaSemana)) { for (const d of dias) saida[d] = diaDaSemana(d) === folgaSemana ? { tipo: TIPO_DIA.FOLGA } : trabalho(); }
    else {
      if (!DATA.test(String(primeiraFolga ?? ""))) throw new Error("6x1: informe o dia da semana da folga ou a primeira folga.");
      const base = Date.parse(`${primeiraFolga}T00:00:00Z`);
      for (const d of dias) { const dif = Math.round((Date.parse(`${d}T00:00:00Z`) - base) / 86400000); saida[d] = (((dif % 7) + 7) % 7 === 0) ? { tipo: TIPO_DIA.FOLGA } : trabalho(); }
    }
  } else if (modelo === MODELOS.PERSONALIZADO) {
    if (!Array.isArray(padraoSemana) || padraoSemana.length !== 7) throw new Error("Personalizado: informe os 7 dias da semana (domingo a sábado).");
    const pad = padraoSemana.map((p, i) => (p ? validarDia({ tipo: TIPO_DIA.TRABALHO, ...p }, `dia ${i}`) : { tipo: TIPO_DIA.FOLGA }));
    for (const d of dias) saida[d] = { ...pad[diaDaSemana(d)] };
  } else throw new Error("Modelo de jornada inválido.");
  return saida;
}

/** Aplica `dia` (ou null = limpar) a vários colaboradores × datas — edição coletiva. Não altera a grade original. */
export function aplicarEmMassa(grade, { colaboradores, datas, dia }) {
  const nova = structuredClone(grade ?? {});
  const v = dia == null ? null : validarDia(dia, "dia");
  for (const c of colaboradores) {
    nova[c] ??= {};
    for (const d of datas) { if (v == null) delete nova[c][d]; else nova[c][d] = structuredClone(v); }
    if (!Object.keys(nova[c]).length) delete nova[c];
  }
  return nova;
}

/** Troca de plantão: a pessoa A passa a ter o dia de B e vice-versa, nas datas informadas; registra a troca nos dois lados. */
export function trocarPlantao(grade, { a, b, dataA, dataB, motivo }) {
  const nova = structuredClone(grade ?? {});
  const diaA = nova[a]?.[dataA]; const diaB = dataB ? nova[b]?.[dataB] : null;
  if (diaA?.tipo !== TIPO_DIA.TRABALHO) throw new Error("Troca: a pessoa de origem precisa estar escalada para trabalhar na data informada.");
  nova[a] ??= {}; nova[b] ??= {};
  const troca = (com) => ({ com, motivo: motivo ?? null });
  const recebeB = diaB?.tipo === TIPO_DIA.TRABALHO;
  // remove os dois plantões antes de entregar (a mesma data nos dois lados é uma troca simples, sem um apagar o outro)
  delete nova[a][dataA]; if (recebeB) delete nova[b][dataB];
  nova[b][dataA] = { ...diaA, troca: troca(a) };
  if (recebeB) nova[a][dataB] = { ...diaB, troca: troca(b) };
  return nova;
}

/** Duplica a grade de uma competência para outra mantendo o dia da semana (a primeira semana é alinhada pelo dia da semana). */
export function duplicarGrade(grade, { de, para }) {
  const origem = diasDaCompetencia(de); const destino = diasDaCompetencia(para);
  const nova = {};
  for (const [col, porDia] of Object.entries(grade ?? {})) {
    const linha = {};
    for (const d of destino) {
      // procura na origem o dia mais próximo com o mesmo dia da semana na mesma posição de semana (4 semanas de ciclo não são presumidas)
      const alvo = origem.find((o) => diaDaSemana(o) === diaDaSemana(d) && Math.floor((Number(o.slice(8)) - 1) / 7) === Math.floor((Number(d.slice(8)) - 1) / 7)) ?? origem.find((o) => diaDaSemana(o) === diaDaSemana(d));
      if (alvo && porDia[alvo]) { const { troca, ...resto } = porDia[alvo]; linha[d] = resto; }
    }
    if (Object.keys(linha).length) nova[col] = linha;
  }
  return nova;
}

export const turnoDe = (entrada) => { const h = Math.floor(minutos(entrada) / 60); return h < 12 ? "MANHA" : h < 18 ? "TARDE" : "NOITE"; };

/** Cobertura por dia: quantos trabalham, em quais turnos, folgas, férias e afastamentos. `ativos` = ids considerados (para contar "sem escala"). */
export function coberturaPorDia(grade, competencia, ativos = null) {
  return diasDaCompetencia(competencia).map((data) => {
    const r = { data, trabalhando: 0, folga: 0, ferias: 0, afastamento: 0, semEscala: 0, turnos: { MANHA: 0, TARDE: 0, NOITE: 0 } };
    const ids = ativos ?? Object.keys(grade ?? {});
    for (const c of ids) {
      const d = grade?.[c]?.[data];
      if (!d) { r.semEscala += 1; continue; }
      if (d.tipo === TIPO_DIA.TRABALHO) { r.trabalhando += 1; r.turnos[turnoDe(d.entrada)] += 1; }
      else if (d.tipo === TIPO_DIA.FOLGA) r.folga += 1;
      else if (d.tipo === TIPO_DIA.FERIAS) r.ferias += 1;
      else r.afastamento += 1;
    }
    return r;
  });
}

/** Resumo por pessoa: dias de trabalho, folgas, carga prevista (minutos) — só do que está na grade. */
export function resumoPorPessoa(grade, competencia) {
  const dias = diasDaCompetencia(competencia);
  return Object.entries(grade ?? {}).map(([colaboradorId, porDia]) => {
    let trabalho = 0; let folgas = 0; let ausencias = 0; let previstoMin = 0; let liquidoMin = 0;
    for (const d of dias) {
      const x = porDia[d]; if (!x) continue;
      if (x.tipo === TIPO_DIA.TRABALHO) { trabalho += 1; const c = cargaDoDia(x); previstoMin += c.previstoMin; liquidoMin += c.liquidoMin; }
      else if (x.tipo === TIPO_DIA.FOLGA) folgas += 1; else ausencias += 1;
    }
    return { colaboradorId, diasTrabalho: trabalho, folgas, ausencias, semEscala: dias.length - trabalho - folgas - ausencias, previstoMin, liquidoMin };
  });
}

const horario = (d) => (d?.tipo === TIPO_DIA.TRABALHO ? [d.entrada, d.saidaIntervalo ?? null, d.retornoIntervalo ?? null, d.saida].join("|") : null);

/**
 * Compara a escala da gestão com a do ponto (AvanteOne) dia a dia. `ponto` = { [colaboradorId]: { [data]: { tipo: 'work'|'day_off'|'unscheduled', entrada, saidaIntervalo, retornoIntervalo, saida } } }.
 * Status: IGUAL, HORARIO_DIFERENTE, TIPO_DIFERENTE, SO_NA_GESTAO, SO_NO_PONTO, SEM_ESCALA_NOS_DOIS.
 */
export function compararComPonto(grade, ponto, competencia) {
  const tipoPonto = (p) => (!p || p.tipo === "unscheduled" ? null : p.tipo === "work" ? TIPO_DIA.TRABALHO : p.tipo === "day_off" ? TIPO_DIA.FOLGA : null);
  const ids = new Set([...Object.keys(grade ?? {}), ...Object.keys(ponto ?? {})]);
  const linhas = []; const total = { IGUAL: 0, HORARIO_DIFERENTE: 0, TIPO_DIFERENTE: 0, SO_NA_GESTAO: 0, SO_NO_PONTO: 0, SEM_ESCALA_NOS_DOIS: 0 };
  for (const colaboradorId of ids) for (const data of diasDaCompetencia(competencia)) {
    const g = grade?.[colaboradorId]?.[data] ?? null; const p = ponto?.[colaboradorId]?.[data] ?? null; const tp = tipoPonto(p);
    let status;
    if (!g && !tp) status = "SEM_ESCALA_NOS_DOIS";
    else if (g && !tp) status = "SO_NA_GESTAO";
    else if (!g && tp) status = "SO_NO_PONTO";
    else if (g.tipo !== tp && !(g.tipo !== TIPO_DIA.TRABALHO && tp === TIPO_DIA.FOLGA)) status = "TIPO_DIFERENTE";
    else if (g.tipo === TIPO_DIA.TRABALHO && horario(g) !== horario({ ...p, tipo: TIPO_DIA.TRABALHO })) status = "HORARIO_DIFERENTE";
    else status = "IGUAL";
    total[status] += 1;
    if (status !== "SEM_ESCALA_NOS_DOIS") linhas.push({ colaboradorId, data, status, gestao: g, ponto: p ? { tipo: p.tipo, entrada: p.entrada ?? null, saidaIntervalo: p.saidaIntervalo ?? null, retornoIntervalo: p.retornoIntervalo ?? null, saida: p.saida ?? null } : null });
  }
  return { total, linhas };
}

// ── Operação do dia (Visão geral) ───────────────────────────────────────────────────────────────────────────
// Escalado × marcado, em horário local da unidade (America/Fortaleza = UTC−3, sem horário de verão). Não inventa nada:
// sem escala do dia e sem marcação = "SEM ESCALA"; marcação sem escala = "MARCOU SEM ESCALA". Marcações após a meia-noite
// pertencem ao dia civil em que ocorreram (plantão noturno: a saída aparece no dia seguinte e é avisada, não adivinhada).
const OFFSET_MIN = -180;
export const localDe = (iso) => { const t = new Date(new Date(iso).getTime() + OFFSET_MIN * 60000); return { data: t.toISOString().slice(0, 10), min: t.getUTCHours() * 60 + t.getUTCMinutes() }; };

/**
 * @param dia   AAAA-MM-DD (dia civil local)
 * @param agora instante ISO "de agora" (para saber se já passou da entrada)
 * @param pessoas [{ id, nome, escala: dia|null, escalaFonte: 'GESTAO'|'AVANTEONE'|null, marcacoes: [iso…] }]
 */
export function situacaoDoDia({ dia, agora, pessoas, toleranciaMin = 10 }) {
  const ag = localDe(agora); const ehHoje = ag.data === dia; const agoraMin = ehHoje ? ag.min : (ag.data > dia ? MIN_DIA : -1);
  const linhas = pessoas.map((p) => {
    const marcas = (p.marcacoes ?? []).map(localDe).filter((m) => m.data === dia).map((m) => m.min).sort((x, y) => x - y);
    const e = p.escala; const n = marcas.length;
    let trabalhadoMin = 0;
    for (let i = 0; i < n; i += 2) trabalhadoMin += (i + 1 < n ? marcas[i + 1] : Math.max(agoraMin, marcas[i])) - marcas[i];
    const base = { colaboradorId: p.id, nome: p.nome, escalaFonte: p.escalaFonte ?? null, marcacoes: n, trabalhadoMin: Math.max(0, trabalhadoMin), primeiraMarcacao: n ? hhmm(marcas[0]) : null };
    if (!e) return { ...base, situacao: n ? "MARCOU_SEM_ESCALA" : "SEM_ESCALA" };
    if (e.tipo !== TIPO_DIA.TRABALHO) return { ...base, situacao: e.tipo, ...(n ? { aviso: "Há marcação em dia de folga/ausência na escala." } : {}) };
    const entrada = minutos(e.entrada); const saida = minutos(e.saida);
    const viraNoite = saida <= entrada; const atrasoMin = n ? Math.max(0, marcas[0] - entrada) : 0;
    const comum = { ...base, entrada: e.entrada, saida: e.saida, viraNoite, atrasoMin: atrasoMin > toleranciaMin ? atrasoMin : 0, previstoMin: cargaDoDia(e).liquidoMin };
    if (!n) return { ...comum, situacao: agoraMin < 0 || agoraMin <= entrada + toleranciaMin ? "AGUARDANDO" : "SEM_MARCACAO" };
    if (n >= 4 || (n === 2 && !e.saidaIntervalo)) return { ...comum, situacao: "FINALIZADO" };
    return { ...comum, situacao: n === 2 ? "NO_INTERVALO" : "EM_SERVICO" };
  });
  const c = (...k) => linhas.filter((l) => k.includes(l.situacao)).length;
  return {
    dia, totais: {
      ativos: linhas.length, escalados: linhas.filter((l) => l.entrada).length, folgas: c("FOLGA"), ferias: c("FERIAS"), afastamentos: c("AFASTAMENTO"), semEscala: c("SEM_ESCALA"),
      presentes: linhas.filter((l) => l.marcacoes > 0 && l.entrada).length, emServico: c("EM_SERVICO"), noIntervalo: c("NO_INTERVALO"), finalizados: c("FINALIZADO"), aguardando: c("AGUARDANDO"),
      atrasos: linhas.filter((l) => l.atrasoMin > 0).length, semMarcacao: c("SEM_MARCACAO"), marcouSemEscala: c("MARCOU_SEM_ESCALA"), trabalhadoMin: linhas.reduce((s, l) => s + l.trabalhadoMin, 0),
    }, linhas,
  };
}
