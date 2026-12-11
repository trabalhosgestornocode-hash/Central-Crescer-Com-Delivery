// MOTOR DE CÁLCULO TRABALHISTA (Colaboradores). Função PURA e determinística: sem banco, rede, relógio ou ambiente.
// Entradas: jornadas reconstruídas (motor único), escalas, contrato (salário e divisor), calendário de feriados, pacote de regras e cenário.
// Saídas: horas (sempre que houver jornada completa), valores (só com salário E divisor documentados), memória de cálculo por dia/semana
// e a lista de pendências. Dinheiro em CENTAVOS inteiros (BigInt internamente; arredondamento MEIO-PARA-CIMA por PARCELA e o total da rubrica
// é a SOMA das parcelas — por isso totais e parcelas sempre reconciliam).
//
// Nada é presumido: sem regra vigente no pacote, sem salário ou sem divisor, a quantidade de horas continua apurada e o valor fica PENDENTE.
import { minutosNaJanela, minutosProrrogados } from "./colaboradores.js";
import { CENARIO_BASE, regraDoPacote } from "./pacoteRegrasTrabalhistas.js";

export const VERSAO_MOTOR = "calculo-trabalhista-1";
const DIA = 86400;
const hhmm = (s) => { const m = /^(\d{2}):(\d{2})$/.exec(String(s)); return m ? (Number(m[1]) * 60 + Number(m[2])) * 60 : null; };
const arred = (n, d) => { const q = n / d; return (n % d) * 2n >= d ? q + 1n : q; };
const dia = (seg) => new Date(seg * 1000).toISOString().slice(0, 10);
const somaDias = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * DIA * 1000).toISOString().slice(0, 10);
const diaDaSemana = (d) => new Date(`${d}T12:00:00Z`).getUTCDay(); // 0 = domingo
const segundaDe = (d) => somaDias(d, -((diaDaSemana(d) + 6) % 7));
export const hm = (seg) => { const m = Math.round(seg / 60); return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`; };

export const RUBRICA = Object.freeze({ HE50: "HORA_EXTRA_50", HE100: "HORA_EXTRA_100", AN: "ADICIONAL_NOTURNO", DSR: "DSR", ATRASO: "ATRASOS", INTERVALO: "INTERVALO_SUPRIMIDO" });
export const SITUACAO = Object.freeze({ CONFERIVEL: "CONFERIVEL", ESTIMATIVA: "ESTIMATIVA", BLOQUEADO: "BLOQUEADO" });
const NATUREZA = { [RUBRICA.INTERVALO]: "INDENIZATORIA", [RUBRICA.ATRASO]: "DESCONTO" };

export function diasDaCompetencia(comp) {
  const [a, m] = comp.split("-").map(Number); const n = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${comp}-${String(i + 1).padStart(2, "0")}`);
}

/**
 * Calcula UM colaborador numa competência.
 * jornadas: saída de reconstruirJornadas(...).jornadas (pode cobrir semanas vizinhas; janelaCarregada diz o que foi carregado).
 * escalas:  [{ data, tipo:'work'|'day_off'|'unscheduled', previstoSeg, inicioPrevistoSeg? }]   contrato: { salarioBaseCentavos, divisor, regime? }
 * vinculo:  { inicio?: 'YYYY-MM-DD', fim?: 'YYYY-MM-DD' }    ausencias: [{ inicio, fim, tipo }] (férias/afastamento: não geram DSR nem dia útil)    feriados: [{ data, nome }]
 */
export function calcularCompetencia({ competencia, colaborador = {}, jornadas = [], escalas = [], contrato = {}, vinculo = {}, ausencias = [], feriados = [], pacote, cenario = CENARIO_BASE, janelaCarregada = null }) {
  const cen = { ...CENARIO_BASE, ...cenario };
  const dias = diasDaCompetencia(competencia); const d0 = dias[0]; const dn = dias.at(-1);
  const emComp = (d) => d >= d0 && d <= dn;
  const pendencias = []; const nota = (codigo, texto, extra = {}) => pendencias.push({ codigo, texto, ...extra });
  const feriadoDe = new Map(feriados.map((f) => [f.data, f.nome]));
  const escalaDe = new Map(escalas.map((e) => [e.data, e]));
  const ausente = (d) => ausencias.some((a) => d >= a.inicio && d <= a.fim);
  const noVinculo = (d) => (!vinculo.inicio || d >= vinculo.inicio) && (!vinculo.fim || d <= vinculo.fim) && !ausente(d);
  const rAN = regraDoPacote(pacote, "AN-01", dn); const rHE50 = regraDoPacote(pacote, "HE-01", dn); const rHE100 = regraDoPacote(pacote, "HE-02", dn);
  const rJOR = regraDoPacote(pacote, "JOR-44", dn); const rTOL = regraDoPacote(pacote, "TOL-01", dn); const rINT = regraDoPacote(pacote, "INT-01", dn); const r12 = regraDoPacote(pacote, "12X36-01", dn);
  const rDSR = regraDoPacote(pacote, "DSR-01", dn);
  const fonteOk = (...rs) => rs.every((r) => r && r.situacaoFonte === "CONFERIDA_NA_FONTE");

  // ── Salário e divisor: só o que está documentado ────────────────────────────────────────────────
  const salario = Number.isInteger(contrato.salarioBaseCentavos) && contrato.salarioBaseCentavos > 0 ? BigInt(contrato.salarioBaseCentavos) : null;
  const divisor = Number.isInteger(contrato.divisor) && contrato.divisor >= 1 && contrato.divisor <= 400 ? BigInt(contrato.divisor) : null;
  if (!salario) nota("SEM_SALARIO", "Sem salário-base documentado: as horas são apuradas, os valores em reais ficam PENDENTES.");
  if (salario && !divisor) nota("SEM_DIVISOR", "Sem divisor documentado: o divisor não é presumido; valores PENDENTES.");
  const valoriza = salario != null && divisor != null;
  const horaNormalCentavosExato = valoriza ? { num: salario, den: divisor } : null; // R$/h = salario ÷ divisor
  const valorDe = (seg, multNum, multDen) => (valoriza ? Number(arred(salario * BigInt(seg) * BigInt(multNum), divisor * 3600n * BigInt(multDen))) : null);

  // ── Jornadas da competência ─────────────────────────────────────────────────────────────────────
  const todas = jornadas.filter((j) => !j.incompleta && j.marcacoes?.length);
  const incompletas = jornadas.filter((j) => j.incompleta && emComp(j.dia));
  for (const j of incompletas) nota("JORNADA_INCOMPLETA", `Jornada de ${j.dia} incompleta: não entra no cálculo de horas nem de valores até a conferência.`, { dia: j.dia });
  const regime = contrato.regime ?? inferirRegime(escalas) ?? null;
  const semMarcacoes = !jornadas.some((j) => emComp(j.dia) && j.marcacoes?.length);
  if (semMarcacoes) nota("SEM_MARCACOES_NA_COMPETENCIA", "Nenhuma marcação de ponto na competência: nada a calcular por ponto (não é zero — pode ser dispensa de ponto, ausência ou ponto em outra fonte).");
  const regimeInferido = !contrato.regime && regime != null;
  if (!regime) nota("REGIME_NAO_DEFINIDO", "Regime (44h, 12x36…) não definido nem inferível pelas escalas: hora extra PENDENTE.");

  const hhIni = rAN ? hhmm(rAN.parametros.inicio) : null; const hhFim = rAN ? hhmm(rAN.parametros.fim) : null;
  const jornadasInfo = todas.map((j, idx) => {
    const base = { idx: idx + 1, dia: j.dia, inicioSeg: j.inicioSeg, fimSeg: j.fimSeg, nMarcacoes: j.marcacoes.length, entrada: j.marcacoes[0].momento, saida: j.marcacoes.at(-1).momento, marcacoes: j.marcacoes.map((m) => `${m.hora}${m.mais1 ? "+1" : ""}`), trabalhadoSeg: j.trabalhadoSeg, intervaloSeg: j.intervaloSeg, atravessaMeiaNoite: j.atravessaMeiaNoite, sinais: j.sinais };
    let relogio = 0; let prorrog = 0;
    // Prorrogação (Súmula 60 II TST): quando o período noturno foi cumprido INTEGRALMENTE. SUMULA_60_INTEGRAL (restritivo) = só se a jornada começa na janela; JANELA_COBERTA = também jornada mista que cobre 22h–05h; 12x36: CLT 59-A parágrafo único considera compensada (cenário).
    const tdia = ((j.inicioSeg % DIA) + DIA) % DIA; const comecaNoNoturno = hhIni != null && (hhIni > hhFim ? tdia >= hhIni || tdia < hhFim : tdia >= hhIni && tdia < hhFim);
    // Jornada MISTA (começa antes das 22h) que cobre toda a janela noturna também cumpriu o período noturno integralmente: o direito à prorrogação não depende do horário de entrada.
    const cobreJanela = hhIni != null && rAN && (() => { const dur = (hhFim - hhIni + DIA) % DIA; const ini0 = j.inicioSeg - tdia; for (const off of [-1, 0, 1]) { const wIni = ini0 + off * DIA + hhIni; if (j.inicioSeg <= wIni && j.fimSeg >= wIni + dur) return true; } return false; })();
    const compensada12x36 = regime === "12X36" && cen.prorrogacao12x36 === "COMPENSADA";
    const admiteProrrog = rAN && rAN.parametros.prorrogacao && !compensada12x36 && (cen.prorrogacaoNoturna === "SEMPRE" || (cen.prorrogacaoNoturna === "SUMULA_60_INTEGRAL" && comecaNoNoturno) || (cen.prorrogacaoNoturna === "JANELA_COBERTA" && (comecaNoNoturno || cobreJanela)));
    if (rAN) for (const p of j.pares) { relogio += minutosNaJanela(p.inicioSeg, p.fimSeg, hhIni, hhFim, DIA); if (admiteProrrog) prorrog += minutosProrrogados(p.inicioSeg, p.fimSeg, hhIni, hhFim, DIA); }
    const relogioTot = rAN ? relogio + prorrog : null;
    const reduzido = rAN ? (cen.horaNoturnaReduzida ? Math.round((relogioTot * 3600) / rAN.parametros.segundosHoraNoturna) : relogioTot) : null;
    // feriado: por dia de início da jornada, ou por dia civil de cada par
    // Feriado: FATO (quanto se trabalhou dentro da data civil do feriado, por segmento) separado da REGRA FINANCEIRA (cenário). A jornada
    // continua agrupada no dia da entrada; cada segmento trabalhado (par entrada/saída, já sem o intervalo) é fatiado pela data efetiva.
    let feriadoSeg = 0; let feriadoNome = null; const segmentosPorData = {}; const pedacos = []; // pedacos: [inicio, fim, éFeriado] em ordem cronológica
    for (const p of j.pares) for (let s = p.inicioSeg; s < p.fimSeg;) { const d = dia(s); const fimDia = (Math.floor(s / DIA) + 1) * DIA; const fatia = Math.min(p.fimSeg, fimDia) - s; segmentosPorData[d] = (segmentosPorData[d] ?? 0) + fatia; pedacos.push([s, s + fatia, cen.feriadoCriterio === "DIA_CIVIL" ? feriadoDe.has(d) : feriadoDe.has(j.dia)]); s += fatia; }
    const segmentosFeriado = Object.entries(segmentosPorData).filter(([d]) => feriadoDe.has(d)).map(([d, seg]) => ({ data: d, nome: feriadoDe.get(d), seg }));
    if (cen.feriadoCriterio === "DIA_CIVIL") { feriadoSeg = segmentosFeriado.reduce((t, x) => t + x.seg, 0); feriadoNome = segmentosFeriado.at(-1)?.nome ?? null; }
    else if (feriadoDe.has(j.dia)) { feriadoSeg = j.trabalhadoSeg; feriadoNome = feriadoDe.get(j.dia); }
    const e = escalaDe.get(j.dia) ?? null;
    return { ...base, relogioNoturnoSeg: relogioTot, prorrogacaoSeg: rAN ? prorrog : null, reduzidoNoturnoSeg: reduzido, feriadoSeg, feriadoNome, segmentosFeriado, segmentosPorData, pedacos, naoFeriadoSeg: Math.max(0, j.trabalhadoSeg - feriadoSeg), previstoSeg: e?.tipo === "work" ? e.previstoSeg ?? null : null, escala: e?.tipo ?? null, he50Seg: 0, he100Seg: 0, atrasoSeg: 0, intervaloSuprimidoSeg: 0, origem: { sinais: j.sinais } };
  });
  const dosDaComp = jornadasInfo.filter((j) => emComp(j.dia));
  const ambiguas = new Set(dosDaComp.filter((j) => j.sinais.includes("ASSOCIACAO_A_CONFERIR")).map((j) => j.dia));

  // ── Hora extra 100% (feriado) ───────────────────────────────────────────────────────────────────
  const parcelas = { [RUBRICA.HE50]: [], [RUBRICA.HE100]: [], [RUBRICA.AN]: [], [RUBRICA.ATRASO]: [], [RUBRICA.INTERVALO]: [] };
  const feriadoCompensado = (j) => cen.feriado === "COMPENSADO" || (regime === "12X36" && cen.feriado12x36 === "COMPENSADO");
  for (const j of dosDaComp) {
    if (!j.feriadoSeg) continue;
    j.he100Seg = feriadoCompensado(j) ? 0 : j.feriadoSeg;
    if (feriadoCompensado(j)) { nota("FERIADO_COMPENSADO", `${j.dia} (${j.feriadoNome}): feriado tratado como compensado pelo cenário "${cen.id}" — sem adicional.`, { dia: j.dia }); continue; }
    const mult = cen.feriado === "ADICIONAL_100" ? [1, 1] : [2, 1];
    parcelas[RUBRICA.HE100].push({ ref: j.dia, dia: j.dia, seg: j.feriadoSeg, mult: `${mult[0]}`, valorCentavos: valorDe(j.feriadoSeg, mult[0], mult[1]), segmentos: j.segmentosFeriado, descricao: `Feriado ${j.feriadoNome}${j.segmentosFeriado.length && j.segmentosFeriado.some((x) => x.data !== j.dia) ? ` (horas dentro da data civil do feriado; jornada iniciada em ${j.dia})` : ""}: ${hm(j.feriadoSeg)} × valor-hora × ${mult[0]}${cen.feriado === "ADICIONAL_100" ? " (só o adicional; o dia já está no salário mensal)" : " (hora em dobro; orientação operacional da gestão, sujeita à validação)"}`, sinais: j.sinais });
  }

  // ── Hora extra 50% ──────────────────────────────────────────────────────────────────────────────
  const semanas = [];
  // O excedente de um plantão/dia ocupa o FINAL da jornada: o que cair dentro do feriado já é HE100 e não pode ser contado de novo como HE50.
  const excForaDoFeriado = (j, exc) => { let resta = exc; let fora = 0; for (const [i, f, fer] of [...j.pedacos].reverse()) { if (resta <= 0) break; const t = Math.min(resta, f - i); if (!fer) fora += t; resta -= t; } return fora; };
  const naoFeriado = dosDaComp.filter((j) => j.naoFeriadoSeg > 0); // hora de feriado é HE100 (nunca também HE50): só o que está FORA da data do feriado entra na HE 50%
  if (!rHE50) nota("SEM_REGRA_HE50", "Sem regra de hora extra vigente no pacote: quantidade de excedente apurada, rubrica PENDENTE.");
  if (regime === "12X36" && r12) {
    const tol = (rTOL?.parametros.maximoDiarioMinutos ?? 0) * 60;
    for (const j of naoFeriado) {
      const exc = excForaDoFeriado(j, j.trabalhadoSeg - r12.parametros.plantaoTrabalhadoSeg);
      if (exc > tol) { j.he50Seg = exc; parcelas[RUBRICA.HE50].push({ ref: j.dia, dia: j.dia, seg: exc, mult: "+50%", valorCentavos: valorDe(exc, 3, 2), descricao: `Plantão 12x36 de ${j.dia}: ${hm(j.trabalhadoSeg)} trabalhadas − limite ${hm(r12.parametros.plantaoTrabalhadoSeg)} = ${hm(exc)} (tolerância ${rTOL?.parametros.maximoDiarioMinutos ?? 0} min)`, sinais: j.sinais }); }
    }
  } else if (regime === "44H" && rJOR && cen.metodoHoraExtra44h !== "DIARIO_ESCALA") {
    const limiteSemanaPorDia = Math.round(rJOR.parametros.semanalSeg / rJOR.parametros.diasDeTrabalhoNaSemana);
    const semanasTocadas = [...new Set(dias.map(segundaDe))];
    for (const seg2 of semanasTocadas) {
      const fim = somaDias(seg2, 6); const dentro = (d) => d >= seg2 && d <= fim;
      const dentroDaCompleta = !janelaCarregada || (seg2 >= janelaCarregada.inicio && fim <= janelaCarregada.fim);
      const cruza = seg2 < d0 || fim > dn;
      const dsSemana = Array.from({ length: 7 }, (_, i) => somaDias(seg2, i));
      const uteis = dsSemana.filter((d) => diaDaSemana(d) !== 0 && !feriadoDe.has(d) && noVinculo(d)).length;
      const trabalhadas = jornadasInfo.filter((j) => dentro(j.dia) && j.naoFeriadoSeg > 0);
      const trabSeg = trabalhadas.reduce((t, j) => t + j.naoFeriadoSeg, 0);
      const incompletaNaSemana = jornadas.some((j) => j.incompleta && dentro(j.dia));
      const limite = limiteSemanaPorDia * uteis;
      let exc = Math.max(0, trabSeg - limite);
      let descontoDiario = 0;
      if (cen.metodoHoraExtra44h === "SEMANAL_SEM_DUPLICAR") {
        const diario = trabalhadas.reduce((t, j) => t + Math.max(0, j.naoFeriadoSeg - rJOR.parametros.diariaSeg - ((rTOL?.parametros.maximoDiarioMinutos ?? 0) * 60)), 0);
        descontoDiario = diario; exc = diario + Math.max(0, trabSeg - diario - limite);
      }
      const registro = { semanaInicio: seg2, semanaFim: fim, diasUteis: uteis, limiteSeg: limite, trabalhadoSeg: trabSeg, excedenteSeg: exc, cruzaCompetencia: cruza, status: "APURADA", jornadas: trabalhadas.map((j) => j.dia) };
      if (!dentroDaCompleta) { registro.status = "PENDENTE_SEMANA_FORA_DA_JANELA"; nota("SEMANA_INCOMPLETA_NA_JANELA", `Semana de ${seg2}: marcações da semana inteira não carregadas; HE 50% não apurada.`, { semana: seg2 }); }
      else if (incompletaNaSemana) { registro.status = "PENDENTE_JORNADA_INCOMPLETA"; nota("SEMANA_COM_JORNADA_INCOMPLETA", `Semana de ${seg2}: há jornada incompleta; HE 50% semanal não é conclusiva.`, { semana: seg2 }); }
      else if (cruza && cen.semanaDeBorda === "PENDENTE") { registro.status = "PENDENTE_SEMANA_DE_BORDA"; nota("SEMANA_DE_BORDA", `Semana de ${seg2} atravessa a competência (excedente ${hm(exc)}): critério de competência pendente (cenário "SEMANA_DE_BORDA_NO_FECHAMENTO" paga no mês em que fecha).`, { semana: seg2, excedenteSeg: exc }); }
      else if (cruza && cen.semanaDeBorda === "PELO_FECHAMENTO" && !emComp(fim)) registro.status = "PAGA_NO_MES_SEGUINTE";
      semanas.push(registro);
      if ((registro.status === "APURADA" || (cruza && cen.semanaDeBorda === "PELO_FECHAMENTO" && emComp(fim))) && exc > 0 && rHE50) {
        parcelas[RUBRICA.HE50].push({ ref: seg2, dia: fim, seg: exc, mult: "+50%", valorCentavos: valorDe(exc, 3, 2), semana: seg2,
          descricao: `Semana ${seg2}–${fim}: ${hm(trabSeg)} em dias não feriados − limite ${hm(limite)} (${hm(limiteSemanaPorDia)} × ${uteis} dias úteis)${descontoDiario ? ` (excedente diário de ${hm(descontoDiario)} incluído uma única vez)` : ""} = ${hm(exc)}`, sinais: [] });
      }
    }
  } else if (regime && cen.metodoHoraExtra44h === "DIARIO_ESCALA") {
    const tol = (rTOL?.parametros.maximoDiarioMinutos ?? 0) * 60;
    for (const j of naoFeriado) {
      if (j.previstoSeg == null) { nota("SEM_PREVISTO_NA_ESCALA", `${j.dia}: sem jornada prevista na escala — excedente diário não apurado.`, { dia: j.dia }); continue; }
      const exc = excForaDoFeriado(j, j.trabalhadoSeg - j.previstoSeg);
      if (exc > tol) { j.he50Seg = exc; parcelas[RUBRICA.HE50].push({ ref: j.dia, dia: j.dia, seg: exc, mult: "+50%", valorCentavos: valorDe(exc, 3, 2), descricao: `${j.dia}: ${hm(j.trabalhadoSeg)} − previsto ${hm(j.previstoSeg)} = ${hm(exc)}`, sinais: j.sinais }); }
    }
  }

  // ── Adicional noturno ───────────────────────────────────────────────────────────────────────────
  if (!rAN) nota("SEM_REGRA_AN", "Sem regra de adicional noturno vigente no pacote: horas noturnas e valor PENDENTES.");
  else for (const j of dosDaComp) {
    if (!j.reduzidoNoturnoSeg) continue;
    parcelas[RUBRICA.AN].push({ ref: j.dia, dia: j.dia, seg: j.reduzidoNoturnoSeg, mult: "+20%", valorCentavos: valorDe(j.reduzidoNoturnoSeg, rAN.parametros.percentualBp, 10000),
      descricao: `${j.dia}: ${hm(j.relogioNoturnoSeg)} de relógio${j.prorrogacaoSeg ? ` (inclui ${hm(j.prorrogacaoSeg)} de prorrogação)` : ""} → ${hm(j.reduzidoNoturnoSeg)} ${cen.horaNoturnaReduzida ? "reduzidas (52′30″)" : "sem redução"} × valor-hora × ${BigInt(rAN.parametros.percentualBp) / 100n}%`, sinais: j.sinais });
  }

  // ── Atrasos ─────────────────────────────────────────────────────────────────────────────────────
  const tolDia = (rTOL?.parametros.maximoDiarioMinutos ?? 0) * 60;
  for (const j of dosDaComp) {
    const e = escalaDe.get(j.dia);
    if (!e || e.tipo !== "work" || !Number.isFinite(e.inicioPrevistoSeg)) continue;
    const atraso = j.inicioSeg - e.inicioPrevistoSeg;
    if (atraso > tolDia) { j.atrasoSeg = atraso; parcelas[RUBRICA.ATRASO].push({ ref: j.dia, dia: j.dia, seg: atraso, mult: "1", valorCentavos: cen.atrasos === "DESCONTAR" ? valorDe(atraso, 1, 1) : null, descricao: `${j.dia}: entrada ${atraso >= 0 ? "" : "-"}${hm(Math.abs(atraso))} após o início previsto (tolerância ${tolDia / 60} min; acima dela conta o atraso inteiro)`, sinais: j.sinais }); }
  }

  // ── Intervalo suprimido (indenizatório) ─────────────────────────────────────────────────────────
  if (rINT && cen.intervaloSuprimidoMinimo !== "DESLIGADO") {
    const minSeg = (cen.intervaloSuprimidoMinimo === "CLT" ? rINT.parametros.clt71MinimoMin : rINT.parametros.acimaDe6hMinimoMin) * 60;
    for (const j of dosDaComp) {
      const quatro = j.nMarcacoes >= 4;
      if (j.trabalhadoSeg > 6 * 3600 && quatro && j.intervaloSeg < minSeg) {
        const falta = minSeg - j.intervaloSeg; j.intervaloSuprimidoSeg = falta;
        parcelas[RUBRICA.INTERVALO].push({ ref: j.dia, dia: j.dia, seg: falta, mult: "+50%", valorCentavos: valorDe(falta, 3, 2), descricao: `${j.dia}: intervalo ${hm(j.intervaloSeg)} < mínimo ${hm(minSeg)}; período suprimido ${hm(falta)} + ${BigInt(rINT.parametros.acrescimoBp) / 100n}% (CLT 71 §4º, indenizatório: sem INSS, FGTS ou DSR)`, sinais: j.sinais });
      }
    }
  }

  // ── DSR sobre HE e adicional noturno ────────────────────────────────────────────────────────────
  const dsrDiasNoMes = dias.filter((d) => diaDaSemana(d) === 0 || feriadoDe.has(d));
  const diasUteisMes = dias.length - dsrDiasNoMes.length;
  const dsrNoVinculo = dsrDiasNoMes.filter(noVinculo);
  const dsrParcial = dsrNoVinculo.length < dsrDiasNoMes.length;
  const soma = (k) => parcelas[k].reduce((t, p) => t + (p.valorCentavos ?? 0), 0);
  const baseDsr = soma(RUBRICA.HE50) + soma(RUBRICA.HE100) + soma(RUBRICA.AN);
  if (cen.dsr && rDSR) {
    const valor = valoriza ? Number(arred(BigInt(baseDsr) * BigInt(dsrNoVinculo.length), BigInt(diasUteisMes))) : null;
    parcelas[RUBRICA.DSR] = valoriza && baseDsr > 0 ? [{ ref: competencia, dia: dn, seg: null, mult: "", valorCentavos: valor, descricao: `(HE 50% + HE 100% + adicional noturno) ${baseDsr} ÷ ${diasUteisMes} dias úteis × ${dsrNoVinculo.length} dias de DSR (domingos e feriados no vínculo: ${dsrNoVinculo.join(", ")})`, sinais: [] }] : [];
  } else parcelas[RUBRICA.DSR] = [];

  // ── Rubricas, situação e totais ─────────────────────────────────────────────────────────────────
  const contaAmb = (k) => parcelas[k].some((p) => (p.sinais ?? []).includes("ASSOCIACAO_A_CONFERIR"));
  const contaInf = (k) => parcelas[k].some((p) => (p.sinais ?? []).includes("INFERIDA_POR_HABITUALIDADE"));
  const baseDoDsrInferida = [RUBRICA.HE50, RUBRICA.HE100, RUBRICA.AN].some(contaInf);
  const regraDe = { [RUBRICA.HE50]: [rHE50, rJOR ?? r12], [RUBRICA.HE100]: [rHE100], [RUBRICA.AN]: [rAN], [RUBRICA.DSR]: [rDSR], [RUBRICA.ATRASO]: [rTOL], [RUBRICA.INTERVALO]: [rINT] };
  const semanaPendente = semanas.some((s) => s.status.startsWith("PENDENTE"));
  const rubricas = Object.values(RUBRICA).map((k) => {
    const ps = parcelas[k]; const quantidadeSeg = k === RUBRICA.DSR ? null : ps.reduce((t, p) => t + p.seg, 0);
    const semValor = !valoriza || semMarcacoes || (k === RUBRICA.ATRASO && cen.atrasos !== "DESCONTAR");
    const valorCentavos = semValor ? null : ps.reduce((t, p) => t + (p.valorCentavos ?? 0), 0);
    const motivos = [];
    if (!valoriza) motivos.push("SEM_SALARIO_OU_DIVISOR");
    if (semMarcacoes) motivos.push("SEM_MARCACOES");
    if (incompletas.length) motivos.push("HA_JORNADA_INCOMPLETA");
    if (contaAmb(k)) motivos.push("JORNADA_COM_ASSOCIACAO_A_CONFERIR");
    if (contaInf(k) || (k === RUBRICA.DSR && baseDoDsrInferida)) motivos.push("JORNADA_INFERIDA_POR_HABITUALIDADE"); // inferência pelo padrão da pessoa não é marcação comprovada
    if (k === RUBRICA.HE50 && semanaPendente) motivos.push("SEMANA_PENDENTE");
    if (k === RUBRICA.HE50 && !regime) motivos.push("REGIME_NAO_DEFINIDO");
    if (regimeInferido && (k === RUBRICA.HE50)) motivos.push("REGIME_INFERIDO_DAS_ESCALAS");
    if (!(regraDe[k] ?? []).filter(Boolean).length) motivos.push("SEM_REGRA_VIGENTE");
    if (!fonteOk(...(regraDe[k] ?? []).filter(Boolean))) motivos.push("REGRA_NAO_CONFERIDA_NA_FONTE");
    if (pacote?.homologacao !== "HOMOLOGADA") motivos.push("REGRAS_NAO_HOMOLOGADAS");
    const comProrrogacao = dosDaComp.some((j) => (j.prorrogacaoSeg ?? 0) > 0);
    if ((k === RUBRICA.AN || k === RUBRICA.DSR) && comProrrogacao) motivos.push("PRORROGACAO_NOTURNA_A_VALIDAR"); // Súm. 60 II × jornada mista × CLT 59-A (12x36): escolha do DP
    if (k === RUBRICA.DSR && dsrParcial) motivos.push("DSR_PROPORCIONAL_A_VALIDAR"); // admissão, desligamento ou ausência: a folha original pode ter contado o mês inteiro
    if (k === RUBRICA.HE100) motivos.push("CRITERIO_DE_FERIADO_A_VALIDAR"); // decisão trabalhista pendente: sempre ESTIMATIVA até a validação
    const bloqueada = !valoriza || semMarcacoes || (k === RUBRICA.HE50 && (!regime || !rHE50));
    const situacao = bloqueada ? SITUACAO.BLOQUEADO : motivos.some((m) => !["REGRAS_NAO_HOMOLOGADAS"].includes(m)) ? SITUACAO.ESTIMATIVA : SITUACAO.CONFERIVEL;
    return { rubrica: k, natureza: NATUREZA[k] ?? "PROVENTO", quantidadeSeg, valorCentavos, situacao, motivos, parcelas: ps, regras: (regraDe[k] ?? []).filter(Boolean).map((r) => ({ id: r.id, referencia: r.referencia, situacaoFonte: r.situacaoFonte })) };
  });
  // O DSR é DERIVADO de HE 50%, HE 100% e adicional noturno: se alguma dessas bases (com valor) ainda é estimativa, o DSR também é — nunca "conferível" sobre base pendente.
  const dsrRub = rubricas.find((r) => r.rubrica === RUBRICA.DSR);
  if (dsrRub && dsrRub.valorCentavos != null && dsrRub.situacao !== SITUACAO.BLOQUEADO) {
    const bases = rubricas.filter((r) => [RUBRICA.HE50, RUBRICA.HE100, RUBRICA.AN].includes(r.rubrica) && (r.valorCentavos ?? 0) > 0 && r.situacao !== SITUACAO.CONFERIVEL);
    if (bases.length) {
      dsrRub.motivos = [...new Set([...dsrRub.motivos, "BASE_DO_DSR_EM_ESTIMATIVA"])];
      dsrRub.dependeDe = bases.map((r) => ({ rubrica: r.rubrica, situacao: r.situacao, motivos: r.motivos.filter((m) => m !== "REGRAS_NAO_HOMOLOGADAS") }));
      if (dsrRub.situacao === SITUACAO.CONFERIVEL) dsrRub.situacao = SITUACAO.ESTIMATIVA;
    }
  }
  const proventos = rubricas.filter((r) => r.natureza === "PROVENTO");
  const totalAdicionaisCentavos = valoriza && !semMarcacoes ? proventos.reduce((t, r) => t + (r.valorCentavos ?? 0), 0) : null;
  const totalPorSituacao = valoriza && !semMarcacoes ? Object.fromEntries(Object.values(SITUACAO).map((s) => [s, proventos.filter((r) => r.situacao === s).reduce((t, r) => t + (r.valorCentavos ?? 0), 0)])) : null;
  const trabalhadasSeg = dosDaComp.reduce((t, j) => t + j.trabalhadoSeg, 0);
  const q = (k) => rubricas.find((r) => r.rubrica === k).quantidadeSeg ?? 0;
  const he50Seg = q(RUBRICA.HE50);
  const horas = { trabalhadasSeg, feriadoSeg: dosDaComp.reduce((t, j) => t + j.feriadoSeg, 0), he50Seg, he100Seg: q(RUBRICA.HE100), noturnasRelogioSeg: rAN ? dosDaComp.reduce((t, j) => t + (j.relogioNoturnoSeg ?? 0), 0) : null,
    noturnasReduzidasSeg: rAN ? q(RUBRICA.AN) : null, atrasoSeg: q(RUBRICA.ATRASO), intervaloSuprimidoSeg: q(RUBRICA.INTERVALO), jornadasCompletas: dosDaComp.length, jornadasIncompletas: incompletas.length, jornadasAConferir: ambiguas.size };
  horas.normaisSeg = Math.max(0, trabalhadasSeg - he50Seg - horas.he100Seg);
  return {
    versaoMotor: VERSAO_MOTOR, competencia, colaboradorId: colaborador.id ?? null, nome: colaborador.nome ?? null, cenario: { id: cen.id, nome: cen.nome, parametros: cen }, pacote: { id: pacote?.id ?? null, versao: pacote?.versao ?? null, homologacao: pacote?.homologacao ?? null },
    regime, regimeInferido, salarioBaseCentavos: salario != null ? Number(salario) : null, divisor: divisor != null ? Number(divisor) : null,
    horaNormalCentavosArredondado: valoriza ? Number(arred(salario * 100n, divisor * 100n)) : null,
    horas, rubricas, totalAdicionaisCentavos, totalPorSituacao, dsr: { diasUteisMes, diasDeDsrNoMes: dsrDiasNoMes, diasDeDsrNoVinculo: dsrNoVinculo, baseCentavos: valoriza && !semMarcacoes ? baseDsr : null },
    memoria: { jornadas: dosDaComp.map(({ origem: _o, ...j }) => j), semanas }, pendencias,
  };
}

/** Regime inferido das escalas (nunca grava no cadastro): maioria dos dias de trabalho com previsto ≥ 10h30 → 12X36; senão 44H; sem escala: null. */
export function inferirRegime(escalas) {
  const w = (escalas ?? []).filter((e) => e.tipo === "work" && Number.isFinite(e.previstoSeg) && e.previstoSeg > 0);
  if (w.length < 3) return null;
  return w.filter((e) => e.previstoSeg >= 10.5 * 3600).length * 2 > w.length ? "12X36" : "44H";
}

/** Compara o recalculado com a folha original por rubrica (valores em centavos; ausência = null, nunca zero). */
export function compararComFolha({ calculo, original }) {
  const mapa = { [RUBRICA.HE50]: "HE50", [RUBRICA.HE100]: "HE100", [RUBRICA.AN]: "AN", [RUBRICA.DSR]: "DSR", [RUBRICA.INTERVALO]: "INTERVALO" };
  const linhas = Object.entries(mapa).map(([rub, k]) => {
    const r = calculo.rubricas.find((x) => x.rubrica === rub); const o = original?.[k] ?? null;
    return { rubrica: rub, originalCentavos: o, recalculadoCentavos: r.valorCentavos, diferencaCentavos: o != null && r.valorCentavos != null ? r.valorCentavos - o : null, situacao: r.situacao };
  });
  // Só entram na diferença as rubricas que a folha original TEM (original conhecido); intervalo indenizatório não existe na folha e não impede o total.
  const comOriginal = linhas.filter((l) => l.originalCentavos != null); const comTudo = comOriginal.filter((l) => l.diferencaCentavos != null);
  return { linhas, totalOriginalCentavos: original ? linhas.reduce((t, l) => t + (l.originalCentavos ?? 0), 0) : null, totalRecalculadoCentavos: calculo.totalAdicionaisCentavos, diferencaTotalCentavos: original && comOriginal.length && comTudo.length === comOriginal.length ? comTudo.reduce((t, l) => t + l.diferencaCentavos, 0) : null };
}
