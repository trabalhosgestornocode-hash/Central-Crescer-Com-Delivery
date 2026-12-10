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
    for (const d of datas) { if (v == null) nova[c] = omitirChave(nova[c], d); else nova[c][d] = structuredClone(v); }
  }
  return Object.fromEntries(Object.entries(nova).filter(([, v]) => Object.keys(v ?? {}).length));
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
  nova[a] = omitirChave(nova[a], dataA); if (recebeB) nova[b] = omitirChave(nova[b], dataB);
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
// sem escala do dia e sem marcação = "SEM ESCALA"; marcação sem escala = "MARCOU SEM ESCALA".
// Jornada em andamento NUNCA é "marcação faltante": só depois do fim previsto (+ margem configurável) uma jornada incompleta vira pendência.
// Plantão que atravessa a meia-noite: as marcações da madrugada seguinte pertencem ao dia da ESCALA (não ao dia civil em que ocorreram).
// Atraso OPERACIONAL (entrada depois da escala, limiar configurável, padrão 0) ≠ desconto TRABALHISTA (decidido pelo motor, pelo pacote de regras).
const OFFSET_MIN = -180;
export const localDe = (iso) => { const t = new Date(new Date(iso).getTime() + OFFSET_MIN * 60000); return { data: t.toISOString().slice(0, 10), min: t.getUTCHours() * 60 + t.getUTCMinutes() }; };
const diasEntre = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
/** Minutos corridos desde 00:00 do dia de referência (pode passar de 1440 ou ser negativo). */
const absDe = (iso, dia) => { const l = localDe(iso); return diasEntre(dia, l.data) * MIN_DIA + l.min; };

/**
 * @param dia   AAAA-MM-DD (dia da escala)
 * @param agora instante ISO
 * @param pessoas [{ id, nome, escala, escalaAnterior?, escalaFonte, marcacoes: [iso…] (do dia anterior ao seguinte) }]
 * @param regras { toleranciaOperacionalMin (padrão 0), margemEncerramentoMin (padrão 60), alertaJornadaLongaH (padrão 12) } — todas configuráveis e devolvidas na resposta
 */
export function situacaoDoDia({ dia, agora, pessoas, regras = {} }) {
  const R = { toleranciaOperacionalMin: regras.toleranciaOperacionalMin ?? 0, margemEncerramentoMin: regras.margemEncerramentoMin ?? 60, alertaJornadaLongaH: regras.alertaJornadaLongaH ?? 12 };
  const agoraAbs = absDe(agora, dia);
  const linhas = pessoas.map((p) => {
    const e = p.escala; const ant = p.escalaAnterior;
    // madrugada do plantão da véspera: pertence à véspera
    const fimAnt = ant?.tipo === TIPO_DIA.TRABALHO && minutos(ant.saida) <= minutos(ant.entrada) ? minutos(ant.saida) + R.margemEncerramentoMin + 120 : -1;
    const todas = (p.marcacoes ?? []).map((m) => absDe(m, dia)).sort((x, y) => x - y);
    const viraNoite = e?.tipo === TIPO_DIA.TRABALHO && minutos(e.saida) <= minutos(e.entrada);
    const ini = fimAnt >= 0 ? fimAnt + 1 : 0; const fim = viraNoite ? MIN_DIA + minutos(e.saida) + R.margemEncerramentoMin + 120 : MIN_DIA - 1;
    const marcas = todas.filter((m) => m >= ini && m <= fim);
    const n = marcas.length;
    let trabalhadoMin = 0;
    for (let i = 0; i < n; i += 2) trabalhadoMin += (i + 1 < n ? marcas[i + 1] : Math.max(agoraAbs, marcas[i])) - marcas[i];
    trabalhadoMin = Math.max(0, trabalhadoMin);
    const base = { colaboradorId: p.id, nome: p.nome, escalaFonte: p.escalaFonte ?? null, marcacoes: n, trabalhadoMin, primeiraMarcacao: n ? hhmm(marcas[0]) : null, alertaJornadaLonga: trabalhadoMin > R.alertaJornadaLongaH * 60 };
    if (!e) return { ...base, situacao: n ? "MARCOU_SEM_ESCALA" : "SEM_ESCALA" };
    if (e.tipo !== TIPO_DIA.TRABALHO) return { ...base, situacao: e.tipo, ...(n ? { aviso: "Há marcação em dia de folga/ausência na escala." } : {}) };
    const entrada = minutos(e.entrada); const saidaAbs = viraNoite ? MIN_DIA + minutos(e.saida) : minutos(e.saida);
    const encerraEm = saidaAbs + R.margemEncerramentoMin; const encerrada = agoraAbs >= encerraEm;
    const atrasoMin = n ? Math.max(0, marcas[0] - entrada) : 0;
    const comum = { ...base, entrada: e.entrada, saida: e.saida, viraNoite, atrasoMin: atrasoMin > R.toleranciaOperacionalMin ? atrasoMin : 0, previstoMin: cargaDoDia(e).liquidoMin };
    const completa = n >= 4 || (n === 2 && !e.saidaIntervalo);
    if (!n) {
      if (agoraAbs <= entrada + R.toleranciaOperacionalMin) return { ...comum, situacao: "AGUARDANDO" };
      if (!encerrada) return { ...comum, situacao: "SEM_ENTRADA", atrasoEmCursoMin: agoraAbs - entrada }; // em andamento: atraso operacional, NÃO marcação faltante
      return { ...comum, situacao: "SEM_MARCACAO" };
    }
    if (completa) return { ...comum, situacao: "FINALIZADO" };
    if (encerrada) return { ...comum, situacao: "MARCACAO_FALTANTE", aviso: n % 2 ? "Jornada encerrada sem a marcação de saída." : "Jornada encerrada sem a marcação de retorno/saída." };
    return { ...comum, situacao: n === 2 ? "NO_INTERVALO" : "EM_SERVICO" };
  });
  const c = (...k) => linhas.filter((l) => k.includes(l.situacao)).length;
  return {
    dia, regras: { ...R, origem: "PARAMETROS_DA_TELA", atrasoTrabalhista: "Decidido pelo motor trabalhista conforme o pacote de regras da unidade (tolerância e desconto próprios); não é este limiar." }, totais: {
      ativos: linhas.length, escalados: linhas.filter((l) => l.entrada).length, folgas: c("FOLGA"), ferias: c("FERIAS"), afastamentos: c("AFASTAMENTO"), semEscala: c("SEM_ESCALA"),
      presentes: linhas.filter((l) => l.marcacoes > 0 && l.entrada).length, emServico: c("EM_SERVICO"), noIntervalo: c("NO_INTERVALO"), finalizados: c("FINALIZADO"), aguardando: c("AGUARDANDO"), semEntrada: c("SEM_ENTRADA"),
      atrasos: linhas.filter((l) => l.atrasoMin > 0 || (l.atrasoEmCursoMin ?? 0) > R.toleranciaOperacionalMin).length, marcacaoFaltante: c("SEM_MARCACAO", "MARCACAO_FALTANTE"), marcouSemEscala: c("MARCOU_SEM_ESCALA"), jornadasLongas: linhas.filter((l) => l.alertaJornadaLonga).length, trabalhadoMin: linhas.reduce((s, l) => s + l.trabalhadoMin, 0),
    }, linhas,
  };
}

// ── Validação (conflitos, jornadas noturnas, vigências, cobertura) ─────────────────────────────────────────────
const absIni = (data, d) => diasEntre("1970-01-01", data) * MIN_DIA + minutos(d.entrada);
const absFim = (data, d) => { const e = minutos(d.entrada); const s = minutos(d.saida); return diasEntre("1970-01-01", data) * MIN_DIA + (s <= e ? MIN_DIA + s : s); };

/**
 * Valida a grade. Retorna { erros, avisos }: ERRO impede aprovar/importar; AVISO pede olhar. Nada é corrigido sozinho.
 * @param vigencias { [colaboradorId]: { admissao, desligamento } }  @param ausencias [{ colaboradorId, inicio, fim, tipo }]
 */
export function validarEscala(grade, competencia, { vigencias = {}, ausencias = [], coberturaMinima = 1, ativos = null, lotacoes = null, unidadeId = null } = {}) {
  const erros = []; const avisos = []; const dias = diasDaCompetencia(competencia);
  for (const [col, porDia] of Object.entries(grade ?? {})) {
    const trabalhos = dias.filter((d) => porDia[d]?.tipo === TIPO_DIA.TRABALHO);
    let seguidos = 0;
    for (const d of dias) {
      const x = porDia[d]; seguidos = x?.tipo === TIPO_DIA.TRABALHO ? seguidos + 1 : 0;
      if (seguidos === 7) avisos.push({ natureza: "TRABALHISTA", codigo: "MAIS_DE_6_DIAS_SEGUIDOS", colaboradorId: col, data: d, mensagem: "Sete dias seguidos de trabalho (descanso semanal): confira." });
      if (x?.tipo === TIPO_DIA.TRABALHO) {
        const v = vigencias[col];
        if (v?.admissao && d < v.admissao) erros.push({ codigo: "ANTES_DA_ADMISSAO", colaboradorId: col, data: d, mensagem: `Trabalho escalado antes da admissão (${v.admissao}).` });
        if (v?.desligamento && d > v.desligamento) erros.push({ codigo: "APOS_O_DESLIGAMENTO", colaboradorId: col, data: d, mensagem: `Trabalho escalado após o desligamento (${v.desligamento}).` });
        // Lotação operacional vigente NO DIA: quem tem lotações cadastradas e nenhuma cobre esta unidade neste dia não pode ser escalado aqui.
        const lo = lotacoes?.[col];
        if (unidadeId && lo?.length && !lo.some((l) => l.unidadeLotacaoId === unidadeId && l.vigenciaInicio <= d && (l.vigenciaFim == null || l.vigenciaFim >= d))) erros.push({ codigo: "FORA_DA_LOTACAO", colaboradorId: col, data: d, mensagem: `Trabalho escalado em ${d}, dia sem lotação operacional vigente nesta unidade.` });
        const aus = ausencias.find((a) => a.colaboradorId === col && a.inicio <= d && (a.fim ?? d) >= d);
        if (aus) avisos.push({ natureza: "OPERACIONAL", codigo: "TRABALHO_EM_AUSENCIA", colaboradorId: col, data: d, mensagem: `Escalado em dia de ${aus.tipo === "FERIAS" ? "férias" : "afastamento"} cadastrado(a).` });
        const dur = absFim(d, x) - absIni(d, x);
        if (dur > 12 * 60) avisos.push({ natureza: "TRABALHISTA", codigo: "JORNADA_ACIMA_DE_12H", colaboradorId: col, data: d, mensagem: `Jornada prevista de ${Math.floor(dur / 60)}h${String(dur % 60).padStart(2, "0")}: alerta (não é erro automático).` });
        if (dur < 60) erros.push({ codigo: "JORNADA_MUITO_CURTA", colaboradorId: col, data: d, mensagem: "Jornada prevista menor que 1 hora." });
      }
    }
    for (let i = 0; i < trabalhos.length - 1; i += 1) {
      const a = trabalhos[i]; const b = trabalhos[i + 1];
      const folgaMin = absIni(b, porDia[b]) - absFim(a, porDia[a]);
      if (folgaMin < 0) erros.push({ codigo: "SOBREPOSICAO_DE_TURNOS", colaboradorId: col, data: b, mensagem: `O turno de ${b} começa antes do fim do turno de ${a} (plantão que atravessa a meia-noite).` });
      else if (folgaMin < 11 * 60) avisos.push({ natureza: "TRABALHISTA", codigo: "INTERSTICIO_MENOR_QUE_11H", colaboradorId: col, data: b, mensagem: `Menos de 11h entre o fim do turno de ${a} e o início de ${b}.` });
    }
  }
  const ids = ativos ?? Object.keys(grade ?? {});
  for (const c of coberturaPorDia(grade, competencia, ids)) if (ids.length && c.trabalhando < coberturaMinima) avisos.push({ natureza: "OPERACIONAL", codigo: "DIA_SEM_COBERTURA", data: c.data, mensagem: `Cobertura de ${c.trabalhando} pessoa(s) em ${c.data} (mínimo ${coberturaMinima}).` });
  return { erros, avisos };
}

// ── Importação de planilha da gestão (.xlsx/.csv) ─────────────────────────────────────────────────────────────
const semAcento = (t) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\(.*?\)/g, " ").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const hora = (v) => {
  if (v == null || v === "") return null;
  if (typeof v === "number" && v >= 0 && v < 1) { const m = Math.round(v * 1440); return hhmm(m); } // fração de dia do Excel
  const t = String(v).trim().replace("h", ":").replace(/^(\d{1,2})$/, "$1:00").replace(/^(\d{1,2}):(\d)$/, "$1:0$2"); const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1].padStart(2, "0")}:${m[2]}` : undefined;
};
const dataIso = (v, competencia) => {
  if (typeof v === "number" && v > 40000) return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000).toISOString().slice(0, 10); // série do Excel
  const t = String(v ?? "").trim(); let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t); if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = /^(\d{1,2})\/(\d{1,2})$/.exec(t); if (m) return `${competencia.slice(0, 4)}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = /^(\d{1,2})$/.exec(t); if (m && Number(m[1]) >= 1 && Number(m[1]) <= 31) return `${competencia}-${m[1].padStart(2, "0")}`;
  return null;
};
const TIPOS = { trabalho: "TRABALHO", t: "TRABALHO", folga: "FOLGA", f: "FOLGA", ferias: "FERIAS", fer: "FERIAS", fe: "FERIAS", afastamento: "AFASTAMENTO", afast: "AFASTAMENTO", af: "AFASTAMENTO", atestado: "AFASTAMENTO" };
const tipoDe = (v) => TIPOS[semAcento(v).replace(/\./g, "")] ?? null;

/** Texto de célula → dia da escala. "11:00-20:00", "11-20", "18:00-06:00", "11:00-15:00/16:00-20:00" (dois trechos = intervalo), "Folga", "Férias"… ; vazio = sem escala. */
export function diaDeCelula(valor) {
  const t = String(valor ?? "").trim(); if (!t) return { vazio: true };
  const tp = tipoDe(t); if (tp && tp !== "TRABALHO") return { dia: { tipo: tp } };
  const trechos = t.split(/\s*[/+]\s*/).map((x) => /^(\d{1,2}(?::\d{2})?)\s*(?:-|–|às|as|a)\s*(\d{1,2}(?::\d{2})?)$/i.exec(x.trim()));
  if (!trechos.length || trechos.some((x) => !x) || trechos.length > 2) return { erro: `Não reconheci “${t}”. Use 11:00-20:00, 11:00-15:00/16:00-20:00, Folga, Férias ou Afastamento.` };
  const h = (x) => hora(x);
  const e = h(trechos[0][1]); const s = h(trechos.at(-1)[2]);
  if (!e || !s) return { erro: `Horário inválido em “${t}”.` };
  if (trechos.length === 2) { const si = h(trechos[0][2]); const re = h(trechos[1][1]); if (!si || !re) return { erro: `Horário de intervalo inválido em “${t}”.` }; return { dia: { tipo: "TRABALHO", entrada: e, saidaIntervalo: si, retornoIntervalo: re, saida: s } }; }
  return { dia: { tipo: "TRABALHO", entrada: e, saida: s } };
}

/** Lê abas (matriz de células) em formato LONGO (Colaborador | Data | Tipo | Entrada | Saída intervalo | Retorno | Saída) ou MATRIZ (nomes nas linhas, dias nas colunas). */
export function lerPlanilhaDeEscala({ abas, competencia, colaboradores, mapeamentos = {} }) {
  const erros = []; const avisos = []; const grade = {}; const naoEncontrados = new Set(); const parciais = {};
  const dias = new Set(diasDaCompetencia(competencia));
  const porNome = new Map(); for (const c of colaboradores) { const k = semAcento(c.nome); porNome.set(k, [...(porNome.get(k) ?? []), c]); }
  const achar = (nome) => {
    if (mapeamentos[nome]) return colaboradores.find((c) => c.id === mapeamentos[nome]) ?? null;
    const k = semAcento(nome); const ex = porNome.get(k); if (ex?.length === 1) return ex[0];
    if (ex?.length > 1) { erros.push({ mensagem: `O nome “${nome}” corresponde a mais de uma pessoa: informe o mapeamento.` }); return null; }
    const toks = k.split(" ").filter(Boolean); if (!toks.length) return null;
    const parc = colaboradores.filter((c) => { const n = semAcento(c.nome).split(" "); return toks.every((t) => n.includes(t)); });
    if (parc.length === 1) { parciais[nome] = { colaboradorId: parc[0].id, nome: parc[0].nome }; return null; }
    naoEncontrados.add(nome); return null;
  };
  const guardar = (col, data, dia, ref) => {
    if (!dias.has(data)) { erros.push({ ...ref, mensagem: `A data ${data} está fora de ${competencia}.` }); return; }
    if (grade[col.id]?.[data]) { erros.push({ ...ref, mensagem: `Há duas linhas para ${col.nome} em ${data}.` }); return; }
    try { (grade[col.id] ??= {})[data] = validarDia(dia, data); } catch (e) { erros.push({ ...ref, mensagem: String(e.message) }); }
  };
  let linhasLidas = 0;
  for (const aba of abas ?? []) {
    const L = aba.linhas ?? []; const cab = L.findIndex((r) => (r ?? []).some((c) => /colaborador|nome|funcionario/.test(semAcento(c))) && (r ?? []).some((c) => /^data$/.test(semAcento(c))));
    if (cab >= 0) { // formato longo
      const h = L[cab].map(semAcento); const ix = (re) => h.findIndex((x) => re.test(x));
      const iN = ix(/colaborador|nome|funcionario/); const iD = ix(/^data$/); const iT = ix(/^tipo|situacao/); const iE = ix(/^entrada$/); const iSI = ix(/(saida|ida).*(interv|almoco)|^saida intervalo/); const iR = ix(/retorno/); const iS = ix(/^saida( final)?$/);
      for (let i = cab + 1; i < L.length; i += 1) {
        const r = L[i] ?? []; if (!r.some((c) => c != null && String(c).trim() !== "")) continue; linhasLidas += 1;
        const ref = { aba: aba.nome, linha: i + 1 }; const nome = String(r[iN] ?? "").trim(); if (!nome) { erros.push({ ...ref, mensagem: "Linha sem colaborador." }); continue; }
        const col = achar(nome); if (!col) continue;
        const data = dataIso(r[iD], competencia); if (!data) { erros.push({ ...ref, mensagem: `Data inválida (“${r[iD]}”).` }); continue; }
        const e = hora(r[iE]); const s = hora(r[iS]); const si = iSI >= 0 ? hora(r[iSI]) : null; const re = iR >= 0 ? hora(r[iR]) : null;
        if (e === undefined || s === undefined || si === undefined || re === undefined) { erros.push({ ...ref, mensagem: "Horário inválido (use HH:MM)." }); continue; }
        const tp = iT >= 0 && r[iT] ? tipoDe(r[iT]) : (e && s ? "TRABALHO" : null);
        if (!tp) { erros.push({ ...ref, mensagem: "Informe o tipo (Trabalho, Folga, Férias, Afastamento) ou os horários." }); continue; }
        guardar(col, data, tp === "TRABALHO" ? { tipo: tp, entrada: e, saida: s, ...(si && re ? { saidaIntervalo: si, retornoIntervalo: re } : {}) } : { tipo: tp }, ref);
      }
      continue;
    }
    // formato matriz: linha de cabeçalho com dias (1..31, 01/12, AAAA-MM-DD)
    const hi = L.findIndex((r) => (r ?? []).filter((c) => dataIso(c, competencia) && dias.has(dataIso(c, competencia))).length >= 2);
    if (hi < 0) { avisos.push({ aba: aba.nome, mensagem: "Aba ignorada: não encontrei colunas de dias nem o formato Colaborador/Data." }); continue; }
    const colDia = L[hi].map((c) => dataIso(c, competencia));
    for (let i = hi + 1; i < L.length; i += 1) {
      const r = L[i] ?? []; const nome = String(r[0] ?? "").trim(); if (!nome || /^(cobertura|total|legenda)/i.test(semAcento(nome))) continue; linhasLidas += 1;
      const col = achar(nome); if (!col) continue;
      colDia.forEach((d, j) => { if (!d || j === 0) return; const x = diaDeCelula(r[j]); const ref = { aba: aba.nome, linha: i + 1, data: d };
        if (x.erro) erros.push({ ...ref, mensagem: x.erro }); else if (x.dia) guardar(col, d, x.dia, ref); });
    }
  }
  for (const n of naoEncontrados) erros.push({ mensagem: `“${n}” não corresponde a nenhum colaborador desta unidade (nada foi presumido).` });
  for (const [n, p] of Object.entries(parciais)) erros.push({ mensagem: `“${n}” pode ser ${p.nome}: confirme o mapeamento para usar.`, mapeamentoSugerido: { nome: n, colaboradorId: p.colaboradorId } });
  return { grade, erros, avisos, linhasLidas, pessoas: Object.keys(grade).length, dias: Object.values(grade).reduce((s, d) => s + Object.keys(d).length, 0), naoEncontrados: [...naoEncontrados], sugestoes: Object.entries(parciais).map(([nome, p]) => ({ nome, ...p })) };
}

/** Cópia do objeto sem a chave (a escala é um rascunho em memória; nada é apagado do banco). */
export const omitirChave = (o, k) => Object.fromEntries(Object.entries(o ?? {}).filter(([x]) => x !== k));

// ── Ligação com o motor trabalhista ────────────────────────────────────────────────────────────────────────────
/**
 * A escala APROVADA pela gestão vira a escala que o motor trabalhista lê (mesmo formato da escala do ponto: work | day_off, previsto líquido em segundos,
 * início previsto em instante com o fuso fixo −03:00). Por dia, a da gestão PREVALECE; dia sem escala da gestão mantém a do ponto (nada se perde).
 * Não altera marcações originais nem a escala original do AvanteOne: só decide qual referência o cálculo usa.
 */
export function escalasDoMotor({ gestao, ponto = [] }) {
  const porData = new Map(ponto.map((e) => [e.data, e]));
  for (const [data, d] of Object.entries(gestao ?? {})) {
    if (d.tipo === TIPO_DIA.TRABALHO) {
      const { liquidoMin } = cargaDoDia(d);
      porData.set(data, { data, tipo: "work", previstoSeg: liquidoMin * 60, intervalos: [{ start_at: `${data}T${d.entrada}:00-03:00` }], fonte: "GESTAO" });
    } else porData.set(data, { data, tipo: "day_off", previstoSeg: 0, fonte: "GESTAO", situacaoDia: d.tipo });
  }
  return [...porData.values()].sort((a, b) => (a.data < b.data ? -1 : 1));
}
