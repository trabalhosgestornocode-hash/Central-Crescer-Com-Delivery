// CENTRAL DE RESOLUÇÃO da Conferência salarial. Pura: transforma cada pendência de jornada em uma PERGUNTA OBJETIVA (colaborador, dia,
// marcações, escala, padrão da pessoa, rubrica e valor afetados, ações possíveis) e aplica a conferência da gestão sobre as jornadas.
// Nada aqui grava ou altera marcação: a resposta da gestão vira um AJUSTE DE PONTO (histórico com justificativa) e o recálculo é automático.
import { RUBRICA } from "./calculoTrabalhista.js";

/** Sinais que dizem "confira", não "falta dado". Jornada COMPLETA tocada pela gestão (ajuste de ponto) deixa de carregá-los. */
export const SINAIS_DE_CONFERENCIA = Object.freeze(["ASSOCIACAO_A_CONFERIR", "TRABALHO_ACIMA_DE_12H", "INTERVALO_ACIMA_DE_2H"]);

const ehAjuste = (m) => m.ajustada === true || String(m.id ?? "").startsWith("ajuste:");

/** Conferência da gestão: jornada completa com marcação ajustada/incluída/confirmada = conferida; deixa de ser "a conferir". Incompleta nunca. */
export function aplicarConferenciaDaGestao(jornadas) {
  return jornadas.map((j) => {
    if (j.incompleta || !j.marcacoes?.some(ehAjuste)) return j;
    const sinais = (j.sinais ?? []).filter((s) => !SINAIS_DE_CONFERENCIA.includes(s));
    return { ...j, sinais, conferidaPelaGestao: true };
  });
}

const minDe = (m) => { const [h, mi] = String(m.hora).split(":").map(Number); return h * 60 + mi + (m.mais1 ? 1440 : 0); };
const hhmm = (min) => `${String(Math.floor((min % 1440) / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const mediana = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const k = Math.floor(s.length / 2); return s.length % 2 ? s[k] : Math.round((s[k - 1] + s[k]) / 2); };
const hm = (seg) => `${Math.floor(seg / 3600)}h${String(Math.floor((seg % 3600) / 60)).padStart(2, "0")}`;
const somaDia = (rubricas, dia) => { let tem = false; let v = 0; const por = []; for (const r of rubricas) { const ps = (r.parcelas ?? []).filter((p) => p.dia === dia && p.valorCentavos != null); const s = ps.reduce((a, p) => a + p.valorCentavos, 0); if (ps.length) { tem = true; v += s; por.push({ rubrica: r.rubrica, valorCentavos: s }); } } return { valorCentavos: tem ? v : null, rubricas: por }; };
const diaSeguinte = (dia) => new Date(Date.parse(`${dia}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
const momentoLocal = (dia, hora) => { const [h, m] = hora.split(":").map(Number); const d = h >= 24 ? diaSeguinte(dia) : dia; return `${d}T${String(h % 24).padStart(2, "0")}:${String(m).padStart(2, "0")}:00-03:00`; };

/**
 * Critério de habitualidade (resolve sem a gestão): jornada longa só por passar de 12 h cujo início, fim e duração estão dentro de 45 min
 * do padrão da PRÓPRIA pessoa (mediana das outras jornadas completas dela) não indica batida esquecida; fica conferida pelo padrão.
 * Exige ao menos 5 outras jornadas completas. Fica visível como "resolvida pelo sistema" e a gestão pode corrigir por ajuste de ponto.
 */
export function aplicarHabitualidade(jornadas, { minReferencias = 5, toleranciaMin = 45 } = {}) {
  const completas = jornadas.filter((j) => !j.incompleta && j.marcacoes?.length >= 2);
  return jornadas.map((j) => {
    const sinais = j.sinais ?? [];
    if (j.incompleta || !sinais.includes("TRABALHO_ACIMA_DE_12H") || sinais.some((x) => !["TRABALHO_ACIMA_DE_12H", "ASSOCIACAO_A_CONFERIR"].includes(x))) return j;
    const refs = completas.filter((x) => x !== j);
    if (refs.length < minReferencias) return j;
    const ini = (x) => minDe(x.marcacoes[0]); const fim = (x) => minDe(x.marcacoes.at(-1)); const trab = (x) => Math.round(x.trabalhadoSeg / 60);
    const mi = mediana(refs.map(ini)); const mf = mediana(refs.map(fim)); const mt = mediana(refs.map(trab));
    const ok = Math.abs(ini(j) - mi) <= toleranciaMin && Math.abs(fim(j) - mf) <= toleranciaMin && Math.abs(trab(j) - mt) <= toleranciaMin && j.trabalhadoSeg <= 14 * 3600;
    if (!ok) return j;
    return { ...j, sinais: sinais.filter((x) => !SINAIS_DE_CONFERENCIA.includes(x)), conferidaPorPadrao: { entrada: hhmm(mi), saida: hhmm(mf), duracao: hm(mt * 60), referencias: refs.length, toleranciaMin } };
  });
}

/** Horário típico da pessoa, pelas jornadas limpas (sem sinais) da competência. */
export function padraoDaPessoa(jornadas) {
  const limpas = jornadas.filter((j) => !j.incompleta && !(j.sinais ?? []).length && j.marcacoes?.length >= 2);
  const por = { ENTRADA: [], SAIDA_INTERVALO: [], RETORNO: [], SAIDA: [] };
  for (const j of limpas) for (const m of j.marcacoes) if (por[m.papel]) por[m.papel].push(minDe(m));
  const p = (k) => { const v = mediana(por[k]); return v == null ? null : hhmm(v); };
  return { jornadasLimpas: limpas.length, entrada: p("ENTRADA"), saidaIntervalo: p("SAIDA_INTERVALO"), retorno: p("RETORNO"), saida: p("SAIDA") };
}

const TIPOS = Object.freeze({
  MARCACAO_ISOLADA: "MARCACAO_ISOLADA", BATIDA_FALTANTE: "BATIDA_FALTANTE", JORNADA_LONGA: "JORNADA_LONGA", INTERVALO_LONGO: "INTERVALO_LONGO", ASSOCIACAO_DUVIDOSA: "ASSOCIACAO_DUVIDOSA",
});
export const TIPO_QUESTAO = TIPOS;

const trabaIsolada = (folga) => (folga ? "Era um dia sem escala de trabalho: a pessoa trabalhou nesse dia? Se sim, qual foi o outro horário (entrada ou saída)? Se foi batida indevida, desconsidere." : "Ela é a saída ou a entrada de qual jornada, ou foi batida indevida?");
const lista = (ms) => ms.map((m) => `${m.hora}${m.mais1 ? " (+1 dia)" : ""}`).join(" · ");
const semSegundos = (m) => /:00(\.0+)?Z$/.test(String(m.momento ?? ""));

/**
 * Perguntas objetivas para a gestão, uma por dia/situação. `calculo` é o resultado do motor da pessoa (para o valor afetado).
 * Só entram jornadas da competência que realmente exigem confirmação (incompletas ou com sinal de conferência não resolvido).
 */
export function questoesDeResolucao({ competencia, colaborador, unidade = null, jornadas, escalas = [], calculo, duplicadas = [] }) {
  const padrao = padraoDaPessoa(jornadas);
  const esc = (dia) => { const e = escalas.find((x) => x.data === dia); return e ? { tipo: e.tipo, previstoSeg: e.previstoSeg ?? null } : null; };
  const textoEscala = (e) => (!e ? "sem escala cadastrada" : e.tipo === "work" ? `escala de trabalho${e.previstoSeg ? ` de ${hm(e.previstoSeg)}` : ""}` : e.tipo === "day_off" ? "folga na escala" : `escala: ${e.tipo}`);
  const bloqueadas = (codigo) => (calculo?.rubricas ?? []).filter((r) => (r.motivos ?? []).includes(codigo) && r.valorCentavos != null).map((r) => ({ rubrica: r.rubrica, valorCentavos: r.valorCentavos }));
  const itens = [];
  const porDia = new Map();
  for (const j of jornadas) {
    if (!j.dia?.startsWith(competencia)) continue;
    const sinais = j.sinais ?? [];
    if (!j.incompleta && !sinais.some((x) => SINAIS_DE_CONFERENCIA.includes(x))) continue;
    if (!porDia.has(j.dia)) porDia.set(j.dia, []);
    porDia.get(j.dia).push(j);
  }
  for (const [diaRef, js] of porDia) {
    const sinais = [...new Set(js.flatMap((j) => j.sinais ?? []))];
    const vistas = new Set();
    const ms = js.flatMap((j) => j.marcacoes ?? []).filter((m) => !vistas.has(m.id) && vistas.add(m.id)).sort((a, b) => Date.parse(a.momento) - Date.parse(b.momento))
      .map((m) => ({ id: m.id, momento: m.momento, dia: m.dia, hora: m.hora, mais1: !!m.mais1, papel: m.papel, ajustada: !!m.ajustada, semSegundos: semSegundos(m) }));
    const longa = js.find((j) => (j.sinais ?? []).includes("TRABALHO_ACIMA_DE_12H"));
    const e = esc(diaRef);
    const dia = somaDia(calculo?.rubricas ?? [], diaRef);
    const evid = [`Marcações: ${lista(ms) || "nenhuma"}`, `Escala: ${textoEscala(e)}`];
    const dups = duplicadas.filter((d) => String(d.momento ?? "").slice(0, 10) === diaRef || ms.some((m) => m.dia === String(d.momento ?? "").slice(0, 10)));
    if (dups.length) evid.push(`Marcação duplicada (mesmo segundo) ignorada: ${dups.map((d) => new Date(Date.parse(d.momento) - 180 * 60000).toISOString().slice(11, 16)).join(", ")}.`);
    if (padrao.jornadasLimpas >= 3) evid.push(`Padrão da pessoa (${padrao.jornadasLimpas} jornadas sem dúvida): entrada ${padrao.entrada ?? "—"}, intervalo ${padrao.saidaIntervalo ?? "—"}–${padrao.retorno ?? "—"}, saída ${padrao.saida ?? "—"}`);
    if (ms.some((m) => m.semSegundos)) evid.push("Há marcação com segundos zerados (padrão de lançamento ou ajuste manual na origem): vale confirmar com a gestão.");
    const base = { id: `${colaborador.id}:${diaRef}`, colaboradorId: colaborador.id, nome: colaborador.nome, unidade, dia: diaRef, marcacoes: ms, escala: e, padrao, motivos: sinais, evidencias: evid, valorDoDiaCentavos: dia.valorCentavos, rubricasDoDia: dia.rubricas };
    const ancora = ms[0];
    const confirmar = ancora ? { acao: "CONFIRMAR", rotulo: "Confirmar as marcações como estão", marcacaoId: ancora.id, momento: ancora.momento } : null;
    const alterar = (m, rotulo) => ({ acao: "ALTERAR_HORARIO", rotulo, marcacaoId: m.id, momento: m.momento, horaAtual: m.hora });
    const desconsiderar = (m) => ({ acao: "DESCONSIDERAR", rotulo: `Desconsiderar a marcação de ${m.hora}`, marcacaoId: m.id, horaAtual: m.hora });
    const incluir = (rotulo, hora, tipoMarcacao = null) => ({ acao: "INCLUIR", rotulo, tipoMarcacao, sugestaoHora: hora ?? null, sugestaoMomento: hora ? momentoLocal(diaRef, hora) : null, dia: diaRef });
    const trabalhaNaFolga = e?.tipo === "day_off" || e?.tipo === "unscheduled";

    if (!ms.length) continue;
    if (sinais.includes("MARCACAO_SEM_PAR") && ms.length === 1) {
      const m = ms[0];
      itens.push({ ...base, tipo: TIPOS.MARCACAO_ISOLADA, valorBloqueadoPorEsta: bloqueadas("HA_JORNADA_INCOMPLETA"),
        pergunta: `${colaborador.nome}, dia ${diaRef}: há uma marcação isolada às ${m.hora}${m.mais1 ? " (já na madrugada do dia seguinte)" : ""}, sem entrada ou saída correspondente (${textoEscala(e)}). ${trabaIsolada(trabalhaNaFolga)}`,
        informacaoNecessaria: "Dizer se a marcação é válida (e a que jornada pertence) ou se deve ser desconsiderada; se faltar a outra ponta, informar o horário real.",
        acoes: [desconsiderar(m), incluir("Informar a marcação que falta", null)] });
      continue;
    }
    if (sinais.includes("CLUSTER_COM_BATIDA_FALTANTE_OU_SOBRANDO") || sinais.includes("MARCACAO_SEM_PAR")) {
      const n = ms.length; let faltaTxt = "uma marcação a mais ou a menos"; let sug = null; let papelFalta = null;
      if (n === 3) {
        const gap2 = minDe(ms[2]) - minDe(ms[1]);
        if (gap2 <= 120) { papelFalta = "saída final"; sug = padrao.saida; faltaTxt = `provavelmente falta a saída final (${ms[1].hora}–${ms[2].hora} parece o intervalo)`; }
        else { papelFalta = "retorno do intervalo"; sug = padrao.retorno; faltaTxt = `provavelmente falta o retorno do intervalo (${hm(gap2 * 60)} entre ${ms[1].hora} e ${ms[2].hora})`; }
      }
      itens.push({ ...base, tipo: TIPOS.BATIDA_FALTANTE, valorBloqueadoPorEsta: bloqueadas("HA_JORNADA_INCOMPLETA"),
        pergunta: `${colaborador.nome}, dia ${diaRef}: temos ${n} marcações (${lista(ms)}) e ${textoEscala(e)}; ${faltaTxt}. Qual foi o horário efetivo${papelFalta ? ` do ${papelFalta}` : " que falta"}?`,
        informacaoNecessaria: papelFalta ? `Horário real do ${papelFalta} (ou dizer qual marcação deve ser desconsiderada).` : "Horário real que falta ou marcação a desconsiderar.",
        acoes: [incluir(papelFalta ? `Informar o ${papelFalta}` : "Informar a marcação que falta", sug, papelFalta === "retorno do intervalo" ? "ENTRADA" : papelFalta === "saída final" ? "SAIDA" : null), ...ms.map(desconsiderar)] });
      continue;
    }
    if (longa) {
      const ult = ms.at(-1);
      itens.push({ ...base, tipo: TIPOS.JORNADA_LONGA, valorBloqueadoPorEsta: bloqueadas("JORNADA_COM_ASSOCIACAO_A_CONFERIR"),
        pergunta: `${colaborador.nome}, dia ${diaRef}: as marcações (${lista(ms)}) somam ${hm(longa.trabalhadoSeg)} trabalhadas (${textoEscala(e)}). A saída às ${ult.hora}${ult.mais1 ? " do dia seguinte" : ""} está correta? Se não, qual foi o horário efetivo de saída?`,
        informacaoNecessaria: "Confirmar a jornada como está ou informar o horário efetivo de saída.",
        acoes: [confirmar, alterar(ult, `Corrigir a saída de ${ult.hora}`), desconsiderar(ult)].filter(Boolean) });
      continue;
    }
    if (sinais.includes("INTERVALO_ACIMA_DE_2H")) {
      itens.push({ ...base, tipo: TIPOS.INTERVALO_LONGO, valorBloqueadoPorEsta: bloqueadas("JORNADA_COM_ASSOCIACAO_A_CONFERIR"),
        pergunta: `${colaborador.nome}, dia ${diaRef}: o intervalo entre as marcações (${lista(ms)}) passa de 2 horas. É um único turno com intervalo longo, ou o retorno foi marcado fora de hora?`,
        informacaoNecessaria: "Confirmar o intervalo como está ou informar o horário correto do retorno.",
        acoes: [confirmar, ...(ms.length > 2 ? [alterar(ms[ms.length - 2], `Corrigir o retorno de ${ms[ms.length - 2].hora}`)] : [])].filter(Boolean) });
      continue;
    }
    itens.push({ ...base, tipo: TIPOS.ASSOCIACAO_DUVIDOSA, valorBloqueadoPorEsta: bloqueadas("JORNADA_COM_ASSOCIACAO_A_CONFERIR"),
      pergunta: `${colaborador.nome}, dia ${diaRef}: as marcações (${lista(ms)}) foram associadas em jornadas por uma folga curta entre elas (${textoEscala(e)}). A associação está correta?`,
      informacaoNecessaria: "Confirmar que as jornadas estão corretas ou corrigir o horário que está fora de lugar.",
      acoes: [confirmar].filter(Boolean) });
  }
  return itens;
}

const ROTULO_RUBRICA = { [RUBRICA.HE50]: "HE 50%", [RUBRICA.HE100]: "HE 100%", [RUBRICA.AN]: "Adicional noturno", [RUBRICA.DSR]: "DSR" };
export const rotuloRubrica = (r) => ROTULO_RUBRICA[r] ?? r;
