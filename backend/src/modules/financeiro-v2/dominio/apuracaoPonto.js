// APURAÇÃO DE JORNADA e CORRESPONDÊNCIA de colaboradores do ponto eletrônico (Colaboradores, fase 4 — AvanteOne). Regras PURAS:
// sem banco, rede, relógio ou ambiente. Só TEMPO (segundos inteiros) — nunca dinheiro: valores dependem de regras trabalhistas com
// fonte e da folha oficial (fases 2–3).
//
// Princípios:
//   * Marcação inválida, desabilitada ou não confirmada na origem NÃO entra no cálculo (fica contada como ignorada).
//   * A API não diz se a marcação é entrada ou saída: o pareamento é INFERIDO pela ordem e o dia fica sinalizado; número ímpar de
//     marcações é inconsistência (nenhuma saída é inventada) e o dia não tem excedente/déficit conclusivo.
//   * Dia sem escala ("unscheduled") NÃO é falta; excedente sobre a escala NÃO é automaticamente hora extra devida (é "excedente à
//     escala"; a classificação em faixas só existe com regra HORA_EXTRA vigente e com fonte).
//   * Hora noturna (relógio e reduzida) só com regra ADICIONAL_NOTURNO vigente; sem regra, fica null.
//   * Correspondência de colaboradores: nada é vinculado automaticamente por nome. Só um identificador já confirmado é CONFIRMADA.
import { minutosNaJanela, minutosProrrogados, normalizarNome, parearMarcacoes, regrasEm, SITUACAO_MARCACAO, somenteDigitos } from "./colaboradores.js";

const SEG_DIA = 86400;
const hhmmSeg = (s) => { const m = /^(\d{2}):(\d{2})$/.exec(String(s)); return m ? (Number(m[1]) * 60 + Number(m[2])) * 60 : null; };

/** Deslocamento (minutos) do fuso IANA numa data — America/Fortaleza = -180. Sem fuso reconhecível: null (o chamador decide). */
export function deslocamentoDoFuso(fuso, instanteIso) {
  try {
    const nome = new Intl.DateTimeFormat("en-US", { timeZone: fuso, timeZoneName: "shortOffset" }).formatToParts(new Date(instanteIso)).find((p) => p.type === "timeZoneName")?.value ?? "";
    if (nome === "GMT") return 0;
    const m = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(nome);
    if (!m) return null;
    return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
  } catch { return null; }
}

/** A marcação vale para o cálculo? (situação local VÁLIDA e, quando a origem informa, válida, habilitada e confirmada). */
export function marcacaoConsideradaNaOrigem(m) {
  if (m.situacao && m.situacao !== SITUACAO_MARCACAO.VALIDA) return { considerada: false, motivo: m.situacao };
  const o = m.origem ?? {};
  if (o.valida === false) return { considerada: false, motivo: "INVALIDA_NA_ORIGEM" };
  if (o.desabilitada === true) return { considerada: false, motivo: "DESABILITADA_NA_ORIGEM" };
  if (o.situacao != null && o.situacao !== "confirmed") return { considerada: false, motivo: `SITUACAO_NA_ORIGEM:${o.situacao}` };
  return { considerada: true, motivo: null };
}

const diaLocal = (iso, deslocamentoMin) => new Date(Date.parse(iso) + deslocamentoMin * 60000).toISOString().slice(0, 10);
const diasEntre = (inicio, fim) => { const d = []; for (let t = Date.parse(`${inicio}T12:00:00Z`); t <= Date.parse(`${fim}T12:00:00Z`); t += SEG_DIA * 1000) d.push(new Date(t).toISOString().slice(0, 10)); return d; };

/** Classe da escala do dia (tipos observados na API: work, day_off, unscheduled). Tipo desconhecido fica DESCONHECIDA (não se presume). */
export function classeDaEscala(e) {
  if (!e) return "SEM_ESCALA_RECEBIDA";
  if (e.tipo === "work") return "TRABALHO";
  if (e.tipo === "day_off") return "FOLGA";
  if (e.tipo === "unscheduled") return "SEM_ESCALA";
  return "DESCONHECIDA";
}
const inicioPrevisto = (e) => {
  const xs = (Array.isArray(e?.intervalos) ? e.intervalos : []).map((i) => Date.parse(i?.start_at)).filter(Number.isFinite);
  return xs.length ? Math.min(...xs) : null;
};

/** Pausa prevista na escala (s): soma das pausas informadas; sem elas, as lacunas entre os intervalos de trabalho. Sem dado: null. */
export function pausaDaEscalaSeg(e) {
  if (Array.isArray(e?.pausas) && e.pausas.length) return e.pausas.reduce((t, p) => t + (Number.isInteger(p?.duration_seconds) ? p.duration_seconds : 0), 0);
  const xs = (Array.isArray(e?.intervalos) ? e.intervalos : []).map((i) => [Date.parse(i?.start_at), Date.parse(i?.end_at)]).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b)).sort((x, y) => x[0] - y[0]);
  if (xs.length < 2) return Array.isArray(e?.pausas) ? 0 : null;
  let s = 0; for (let i = 1; i < xs.length; i += 1) s += Math.max(0, xs[i][0] - xs[i - 1][1]);
  return Math.round(s / 1000);
}

/**
 * Agrupa os pares (entrada→saída) em JORNADAS: um par que começa até 4 h depois do fim do anterior, sem a jornada passar do turno
 * máximo, é a volta do intervalo e pertence ao dia em que a jornada começou (plantão 18:00→06:00 com retorno após 00:00 não se divide).
 */
export function agruparJornadas(pares, { maxTurnoMin = 16 * 60, maxIntervaloMin = 4 * 60 } = {}) {
  const out = []; let inicioJornada = null; let anterior = null;
  for (const p of [...pares].sort((a, b) => a.inicioSeg - b.inicioSeg)) {
    if (anterior && p.inicioSeg - anterior.fimSeg <= maxIntervaloMin * 60 && p.fimSeg - inicioJornada.inicioSeg <= maxTurnoMin * 60) {
      out.push({ ...p, dia: inicioJornada.dia, diaDoRelogio: p.dia });
    } else { inicioJornada = p; out.push({ ...p }); }
    anterior = p;
  }
  return out;
}

/** Distribui o excedente do dia nas faixas da regra HORA_EXTRA (ateMinutos por faixa; a última pode ser ilimitada). */
export function excedentePorFaixa(excedenteSeg, regraHoraExtra) {
  if (!regraHoraExtra || !excedenteSeg) return null;
  let resto = excedenteSeg; const out = [];
  for (const f of regraHoraExtra.parametros.faixas) {
    const s = f.ateMinutos == null ? resto : Math.min(resto, f.ateMinutos * 60);
    if (s > 0) out.push({ percentualBp: f.percentualBp, segundos: s });
    resto -= s;
    if (resto <= 0) break;
  }
  return out;
}

/**
 * Apura a jornada de UM colaborador num período (inclusive), dia a dia, a partir das marcações e das escalas diárias.
 * marcacoes: [{ id, momento (ISO), situacao?, origem?: { valida, desabilitada, situacao, ajustada } }]
 * escalas:   [{ data, tipo, previstoSeg, intervalos?: [{ start_at, end_at, duration_seconds }], pausas? }]
 * inicioDoUso: 1º dia com marcação NO AMBIENTE (implantação do ponto); antes dele não há falta, déficit nem excedente conclusivos.
 * Devolve { dias: [...], totais, inconsistencias, sinalizacoes } — só tempo.
 */
export function apurarJornada({ marcacoes = [], escalas = [], regras = [], inicio, fim, deslocamentoMin = -180, maxTurnoMin = 16 * 60, inicioDoUso = null }) {
  const ignoradas = []; const validas = [];
  for (const m of marcacoes) { const c = marcacaoConsideradaNaOrigem(m); if (c.considerada) validas.push({ ...m, tipo: m.tipo ?? "INDEFINIDA" }); else ignoradas.push({ id: m.id, motivo: c.motivo, dia: diaLocal(m.momento, deslocamentoMin) }); }
  validas.sort((a, b) => Date.parse(a.momento) - Date.parse(b.momento));
  const pareado = parearMarcacoes(validas, { deslocamentoMin, maxTurnoMin });
  const pares = agruparJornadas(pareado.pares, { maxTurnoMin });
  const { inconsistencias } = pareado;
  const inferido = validas.some((m) => m.tipo === "INDEFINIDA");
  const escalaDoDia = new Map(escalas.map((e) => [e.data, e]));
  // A marcação pertence ao dia da JORNADA (o início do turno), não ao dia do relógio: a saída 06:00 de um plantão iniciado às 18:00
  // é do dia anterior; sem isso o plantão noturno aparecia dividido em dois dias.
  const diaDaMarcacao = new Map();
  for (const p of pares) { diaDaMarcacao.set(p.entradaId, p.dia); diaDaMarcacao.set(p.saidaId, p.dia); }
  const diaDe = (m) => diaDaMarcacao.get(m.id) ?? diaLocal(m.momento, deslocamentoMin);
  const primeiraDoDia = new Map();
  for (const m of validas) { const d = diaDe(m); if (!primeiraDoDia.has(d)) primeiraDoDia.set(d, Date.parse(m.momento)); }
  const marcasPorDia = new Map();
  for (const m of validas) { const d = diaDe(m); marcasPorDia.set(d, (marcasPorDia.get(d) ?? 0) + 1); }

  const dias = diasEntre(inicio, fim).map((dia) => {
    const ps = pares.filter((p) => p.dia === dia).sort((a, b) => a.inicioSeg - b.inicioSeg);
    const inc = inconsistencias.filter((i) => i.dia === dia);
    const e = escalaDoDia.get(dia) ?? null;
    const classe = classeDaEscala(e);
    const realizadoSeg = ps.reduce((t, p) => t + (p.fimSeg - p.inicioSeg), 0);
    let intervaloSeg = 0; for (let i = 1; i < ps.length; i += 1) intervaloSeg += Math.max(0, ps[i].inicioSeg - ps[i - 1].fimSeg);
    const rs = regrasEm(regras, dia);
    let noturnoRelogioSeg = null; let noturnoReduzidoSeg = null;
    if (rs.ADICIONAL_NOTURNO) {
      const { inicio: ji, fim: jf, prorrogacao, segundosHoraNoturna } = rs.ADICIONAL_NOTURNO.parametros;
      noturnoRelogioSeg = 0;
      for (const p of ps) {
        noturnoRelogioSeg += minutosNaJanela(p.inicioSeg, p.fimSeg, hhmmSeg(ji), hhmmSeg(jf), SEG_DIA);
        if (prorrogacao) noturnoRelogioSeg += minutosProrrogados(p.inicioSeg, p.fimSeg, hhmmSeg(ji), hhmmSeg(jf), SEG_DIA);
      }
      noturnoReduzidoSeg = Math.round((noturnoRelogioSeg * 3600) / segundosHoraNoturna);
    }
    const consistente = inc.length === 0;
    // Antes de o ponto entrar em uso no ambiente (1ª marcação registrada nele), ausência de marcação não diz nada.
    const antesDoUso = inicioDoUso != null && dia < inicioDoUso;
    const pausaPrevistaSeg = pausaDaEscalaSeg(e);
    // counts_breaks: o previsto do fornecedor inclui a pausa. O intervalo não é trabalho (regra da gestão) — o previsto comparável às
    // marcações é o previsto MENOS a pausa; sem isso cada dia mostrava ~1 h de "déficit" (e nenhuma hora fictícia é somada ao realizado).
    const previstoBruto = classe === "TRABALHO" ? e.previstoSeg ?? null : classe === "FOLGA" ? 0 : null;
    const previstoSeg = antesDoUso ? null : previstoBruto != null && classe === "TRABALHO" && e.contaPausas === true && pausaPrevistaSeg ? Math.max(0, previstoBruto - pausaPrevistaSeg) : previstoBruto;
    const conclusivo = consistente && previstoSeg != null;
    const excedenteSeg = conclusivo ? Math.max(0, realizadoSeg - previstoSeg) : null;
    const deficitSeg = conclusivo && classe === "TRABALHO" ? Math.max(0, previstoSeg - realizadoSeg) : null;
    const ini = inicioPrevisto(e);
    const atrasoSeg = classe === "TRABALHO" && ini != null && primeiraDoDia.has(dia) ? Math.max(0, Math.round((primeiraDoDia.get(dia) - ini) / 1000)) : null;
    const sinais = antesDoUso ? ["ANTES_DO_INICIO_DO_PONTO"] : [];
    if (inferido && (marcasPorDia.get(dia) ?? 0) > 0) sinais.push("PAREAMENTO_INFERIDO");
    if (!antesDoUso && classe === "TRABALHO" && (previstoSeg ?? 0) > 0 && !marcasPorDia.get(dia)) sinais.push("FALTA_A_CONFERIR");
    if (classe === "FOLGA" && realizadoSeg > 0) sinais.push("TRABALHO_EM_FOLGA");
    if ((classe === "SEM_ESCALA" || classe === "SEM_ESCALA_RECEBIDA") && (marcasPorDia.get(dia) ?? 0) > 0) sinais.push("TRABALHO_SEM_ESCALA");
    if (classe === "DESCONHECIDA") sinais.push(`TIPO_DE_ESCALA_DESCONHECIDO:${e.tipo}`);
    if (!consistente) sinais.push("MARCACOES_INCONSISTENTES");
    return {
      dia, escala: classe, tipoNaOrigem: e?.tipo ?? null, previstoSeg, previstoNaOrigemSeg: antesDoUso ? null : previstoBruto,
      pausaDescontadaDoPrevisto: previstoSeg != null && previstoBruto != null && previstoSeg !== previstoBruto, realizadoSeg, intervaloSeg, pausaPrevistaSeg,
      noturnoRelogioSeg, noturnoReduzidoSeg, excedenteSeg, deficitSeg, excedentePorFaixa: excedentePorFaixa(excedenteSeg, rs.HORA_EXTRA), atrasoSeg,
      marcacoes: marcasPorDia.get(dia) ?? 0, ignoradas: ignoradas.filter((x) => x.dia === dia).length, pares: ps.length, inconsistencias: inc, sinais,
    };
  });
  const soma = (k) => dias.reduce((t, d) => t + (d[k] ?? 0), 0);
  const somaOuNulo = (k) => (dias.every((d) => d[k] == null) ? null : soma(k));
  const faixas = {};
  for (const d of dias) for (const f of d.excedentePorFaixa ?? []) faixas[f.percentualBp] = (faixas[f.percentualBp] ?? 0) + f.segundos;
  const conta = (s) => dias.filter((d) => d.sinais.includes(s)).length;
  return {
    inicio, fim, dias,
    totais: {
      previstoSeg: soma("previstoSeg"), realizadoSeg: soma("realizadoSeg"), intervaloSeg: soma("intervaloSeg"), noturnoRelogioSeg: somaOuNulo("noturnoRelogioSeg"), noturnoReduzidoSeg: somaOuNulo("noturnoReduzidoSeg"),
      excedenteSeg: soma("excedenteSeg"), deficitSeg: soma("deficitSeg"), atrasoSeg: soma("atrasoSeg"),
      excedentePorFaixa: Object.keys(faixas).length ? Object.entries(faixas).map(([p, s]) => ({ percentualBp: Number(p), segundos: s })) : null,
      diasComMarcacao: dias.filter((d) => d.marcacoes > 0).length, diasDeTrabalhoPrevistos: dias.filter((d) => d.escala === "TRABALHO").length,
      faltasAConferir: conta("FALTA_A_CONFERIR"), diasAntesDoUso: conta("ANTES_DO_INICIO_DO_PONTO"), trabalhoEmFolga: conta("TRABALHO_EM_FOLGA"), trabalhoSemEscala: conta("TRABALHO_SEM_ESCALA"),
      diasInconsistentes: conta("MARCACOES_INCONSISTENTES"), diasInconclusivos: dias.filter((d) => d.marcacoes > 0 && d.excedenteSeg == null).length,
      marcacoesConsideradas: validas.length, marcacoesIgnoradas: ignoradas.length,
    },
    inconsistencias, ignoradas, pareamentoInferido: inferido,
  };
}

// ── Correspondência de colaboradores ────────────────────────────────────────────────────────────────────────────────────

export const CLASSE_CORRESPONDENCIA = Object.freeze({
  CONFIRMADA: "CONFIRMADA", PROVAVEL: "PROVAVEL", NOVO: "NOVO", IDENTIFICADOR_CONFLITANTE: "IDENTIFICADOR_CONFLITANTE",
  LOTACAO_DIVERGENTE: "LOTACAO_DIVERGENTE", VINCULO_PENDENTE: "VINCULO_PENDENTE", NAO_LOCALIZADO: "NAO_LOCALIZADO",
});
const matriculaNormalizada = (v) => { const d = somenteDigitos(v); return d ? d.replace(/^0+/, "") || "0" : null; };
const tokens = (n) => normalizarNome(n).split(" ").filter((t) => t.length > 2 && !["DOS", "DAS", "DE", "DA", "DO"].includes(t));

/**
 * Classifica cada colaborador EXTERNO contra os INTERNOS. Nada é vinculado aqui — o resultado é uma PRÉVIA para conferência humana.
 * externos: [{ fonte, idExterno, nome, matricula?, unidadeExterna?, ativo }]
 * internos: [{ colaboradorId, nome, matriculas?: [string], identificadores?: [{ fonte, valor }], fonteEsperada?: string (ambiente onde a
 *              gestão diz que ele trabalha), vinculoConfirmado?: boolean }]
 * Devolve { itens: [{ externo, classe, motivo, candidatos, alertas }], naoLocalizados: [interno], contagem }.
 */
export function classificarCorrespondencias({ externos = [], internos = [] }) {
  const porIdentificador = new Map();
  for (const i of internos) for (const id of i.identificadores ?? []) { const k = `${id.fonte}|${id.valor}`; porIdentificador.set(k, [...(porIdentificador.get(k) ?? []), i]); }
  const itens = []; const usados = new Set();
  for (const x of externos) {
    const ligados = porIdentificador.get(`${x.fonte}|${x.idExterno}`) ?? [];
    let classe; let motivo; let candidatos = [];
    if (ligados.length > 1) { classe = CLASSE_CORRESPONDENCIA.IDENTIFICADOR_CONFLITANTE; motivo = "MESMO_ID_EXTERNO_EM_MAIS_DE_UM_COLABORADOR"; candidatos = ligados; }
    else if (ligados.length === 1) { classe = CLASSE_CORRESPONDENCIA.CONFIRMADA; motivo = "IDENTIFICADOR_CONFIRMADO"; candidatos = ligados; }
    else {
      const mat = matriculaNormalizada(x.matricula);
      const porMatricula = mat ? internos.filter((i) => (i.matriculas ?? []).some((m) => matriculaNormalizada(m) === mat)) : [];
      const nome = normalizarNome(x.nome);
      const porNome = internos.filter((i) => normalizarNome(i.nome) === nome);
      const tx = tokens(x.nome);
      const parecidos = porNome.length ? [] : internos.filter((i) => { const ti = tokens(i.nome); return tx.length >= 2 && ti.length >= 2 && ti[0] === tx[0] && ti.at(-1) === tx.at(-1); });
      const base = porMatricula.length ? porMatricula : porNome.length ? porNome : parecidos;
      motivo = porMatricula.length ? "MATRICULA_IGUAL" : porNome.length ? "NOME_IDENTICO" : parecidos.length ? "NOME_SEMELHANTE" : null;
      // matrícula e nome apontando para pessoas diferentes → conflito
      if (porMatricula.length && porNome.length && !porNome.some((n) => porMatricula.includes(n))) { classe = CLASSE_CORRESPONDENCIA.IDENTIFICADOR_CONFLITANTE; motivo = "MATRICULA_E_NOME_DIVERGEM"; candidatos = [...porMatricula, ...porNome]; }
      else if (base.length) {
        candidatos = base;
        // o candidato já tem OUTRO id externo confirmado nesta mesma fonte → conflito
        const outro = base.filter((i) => (i.identificadores ?? []).some((id) => id.fonte === x.fonte && id.valor !== x.idExterno));
        classe = outro.length === base.length ? CLASSE_CORRESPONDENCIA.IDENTIFICADOR_CONFLITANTE : CLASSE_CORRESPONDENCIA.PROVAVEL;
        if (classe === CLASSE_CORRESPONDENCIA.IDENTIFICADOR_CONFLITANTE) motivo = "CANDIDATO_JA_TEM_OUTRO_ID_NESTA_FONTE";
      } else { classe = CLASSE_CORRESPONDENCIA.NOVO; motivo = "SEM_CORRESPONDENTE_INTERNO"; }
    }
    const alertas = [];
    if ([CLASSE_CORRESPONDENCIA.CONFIRMADA, CLASSE_CORRESPONDENCIA.PROVAVEL].includes(classe) && candidatos.length === 1) {
      const c = candidatos[0];
      usados.add(c.colaboradorId);
      if (c.fonteEsperada && c.fonteEsperada !== x.fonte) alertas.push(CLASSE_CORRESPONDENCIA.LOTACAO_DIVERGENTE);
      if (c.vinculoConfirmado !== true) alertas.push(CLASSE_CORRESPONDENCIA.VINCULO_PENDENTE);
    } else for (const c of candidatos) usados.add(c.colaboradorId);
    itens.push({ externo: x, classe, motivo, ambiguo: candidatos.length > 1, candidatos: candidatos.map((c) => ({ colaboradorId: c.colaboradorId, nome: c.nome })), alertas });
  }
  // Mesmo colaborador interno apontado por mais de um externo: em AMBIENTES diferentes é sinal (pode trabalhar nas duas lojas ou
  // ter cadastro duplicado); no MESMO ambiente é conflito de identificador.
  const porInterno = new Map();
  for (const it of itens) if (it.candidatos.length === 1 && [CLASSE_CORRESPONDENCIA.CONFIRMADA, CLASSE_CORRESPONDENCIA.PROVAVEL].includes(it.classe)) {
    const k = it.candidatos[0].colaboradorId; porInterno.set(k, [...(porInterno.get(k) ?? []), it]);
  }
  for (const grupo of porInterno.values()) {
    if (grupo.length < 2) continue;
    const fontes = new Set(grupo.map((g) => g.externo.fonte));
    for (const g of grupo) {
      if (fontes.size < grupo.length) { g.classe = CLASSE_CORRESPONDENCIA.IDENTIFICADOR_CONFLITANTE; g.motivo = "DOIS_IDS_EXTERNOS_NO_MESMO_AMBIENTE"; g.alertas = []; }
      else g.alertas.push("PRESENTE_EM_MAIS_DE_UM_AMBIENTE");
    }
  }
  // Nome sem correspondente interno que aparece em vários ambientes: provável conta técnica/compartilhada (quiosque, administrador,
  // suporte) — só um sinal para a conferência; nada é descartado.
  const nomesPorFonte = new Map();
  for (const x of externos) { const n = normalizarNome(x.nome); nomesPorFonte.set(n, new Set([...(nomesPorFonte.get(n) ?? []), x.fonte])); }
  for (const it of itens) if (it.classe === CLASSE_CORRESPONDENCIA.NOVO && (nomesPorFonte.get(normalizarNome(it.externo.nome))?.size ?? 0) > 1) it.alertas.push("POSSIVEL_CONTA_TECNICA_OU_COMPARTILHADA");
  const naoLocalizados = internos.filter((i) => !usados.has(i.colaboradorId));
  const contagem = Object.fromEntries(Object.values(CLASSE_CORRESPONDENCIA).map((k) => [k, 0]));
  for (const i of itens) { contagem[i.classe] += 1; for (const a of i.alertas) contagem[a] = (contagem[a] ?? 0) + 1; }
  contagem.NAO_LOCALIZADO = naoLocalizados.length;
  return { itens, naoLocalizados, contagem };
}
