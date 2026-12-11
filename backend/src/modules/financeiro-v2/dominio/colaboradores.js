// COLABORADORES — regras puras (Financeiro 3.0, migração 0040). Sem banco, rede, relógio ou ambiente.
//
// Princípios (pedido de 07/12/2026, divergências de adicional noturno nas folhas do Subway Saci, Subway North Shopping e Açaí Saci):
//   * Identidade INTERNA estável por vínculo (colaboradorId). Nome, CPF e o id do sistema de ponto são só IDENTIFICADORES — nunca a chave.
//   * Empresa empregadora (escopo do registro) ≠ unidade de lotação ≠ unidade onde a jornada ocorreu ≠ centro de custo.
//   * Nenhum percentual de convenção coletiva está embutido aqui: toda regra vem PARAMETRIZADA, com FONTE e VIGÊNCIA. Sem regra, o
//     sistema mostra horas, nunca valores. Valor calculado aqui é sempre ESTIMATIVA; a folha validada pelo DP é a referência.
//   * Encargo patronal (custo da empresa) nunca se mistura com desconto do empregado.
//   * Dinheiro em centavos inteiros (BigInt nas multiplicações), minutos inteiros para tempo.
import { CODIGO, falhar } from "./erros.js";
import { validarParametrosDeClassificacao, validarParametrosDeVencimento } from "./gestaoSalarial.js";

/** Agrupa por chave (Node 20 não tem Object.groupBy). */
export const agruparPor = (lista, chave) => lista.reduce((m, x) => { const k = chave(x); (m[k] ??= []).push(x); return m; }, {});
const enumerar = (...v) => Object.freeze(Object.fromEntries(v.map((x) => [x, x])));

export const SITUACAO_COLABORADOR = enumerar("ATIVO", "AFASTADO", "DESLIGADO");
export const TIPO_IDENTIFICADOR = enumerar("CPF", "PIS", "MATRICULA_DP", "PONTO_EXTERNO", "ESOCIAL", "NOME_NO_DOCUMENTO");
export const TIPO_MARCACAO = enumerar("ENTRADA", "SAIDA", "INDEFINIDA");
export const SITUACAO_MARCACAO = enumerar("VALIDA", "REMOVIDA_NA_ORIGEM", "SUBSTITUIDA");
export const TIPO_AJUSTE_PONTO = enumerar("INCLUIR", "DESCONSIDERAR", "ALTERAR_HORARIO", "ABONAR");
export const FONTE_REGRA = enumerar("CCT", "ACORDO_COLETIVO", "LEI", "POLITICA_INTERNA", "DP");
export const TIPO_REGRA = enumerar("ADICIONAL_NOTURNO", "HORA_EXTRA", "DSR", "FERIADO", "BANCO_DE_HORAS", "FALTA", "ENCARGO_PATRONAL", "DIVISOR_HORAS", "VENCIMENTO", "CLASSIFICACAO_CONTABIL", "PROPORCIONALIDADE");
export const NATUREZA_RUBRICA = enumerar("PROVENTO", "DESCONTO", "ENCARGO_PATRONAL", "INFORMATIVA");
export const ORIGEM_VALOR = enumerar("MARCACOES", "PONTO_EXTERNO", "DP", "FOLHA_OFICIAL", "FINANCEIRO", "ESTIMATIVA_SISTEMA");
export const ESTADO_FOLHA = enumerar("IMPORTADA", "PENDENTE_CONFERENCIA", "DIVERGENTE", "CONFERIDA", "APROVADA", "CONTABILIZADA", "SUBSTITUIDA");
export const TIPO_BENEFICIO = enumerar("VR", "VA", "VT", "ADIANTAMENTO", "PLANO_SAUDE", "OUTRO");
export const SITUACAO_SINCRONIZACAO = enumerar("EXECUTANDO", "CONCLUIDA", "CONCLUIDA_COM_ERROS", "FALHOU");

/** Transições permitidas da folha. CONTABILIZADA e SUBSTITUIDA são finais. */
export const TRANSICOES_FOLHA = Object.freeze({
  IMPORTADA: ["PENDENTE_CONFERENCIA", "SUBSTITUIDA"],
  PENDENTE_CONFERENCIA: ["DIVERGENTE", "CONFERIDA", "SUBSTITUIDA"],
  DIVERGENTE: ["PENDENTE_CONFERENCIA", "CONFERIDA", "SUBSTITUIDA"],
  CONFERIDA: ["APROVADA", "PENDENTE_CONFERENCIA", "SUBSTITUIDA"],
  APROVADA: ["CONTABILIZADA", "SUBSTITUIDA"],
  CONTABILIZADA: [],
  SUBSTITUIDA: [],
});
/** Estados em que a folha aceita edição dos itens (antes da conferência terminar). Depois: só nova versão ou ajuste retroativo. */
export const FOLHA_EDITAVEL = Object.freeze(["IMPORTADA", "PENDENTE_CONFERENCIA", "DIVERGENTE"]);
export const FOLHA_FECHADA = Object.freeze(["APROVADA", "CONTABILIZADA"]);

export function exigirTransicaoDaFolha(de, para) {
  if (!(TRANSICOES_FOLHA[de] ?? []).includes(para)) {
    falhar(CODIGO.OPERACAO_INVALIDA, `A folha não passa de ${de} para ${para}.`, { de, para, motivo: "TRANSICAO_DA_FOLHA" });
  }
}

// ── Identificadores e LGPD ──────────────────────────────────────────────────────────────────────────────────────────────

export const somenteDigitos = (v) => String(v ?? "").replace(/\D/g, "");

export function cpfValido(v) {
  const d = somenteDigitos(v);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i += 1) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

/** CPF mascarado para telas sem a permissão sensível: só os 6 dígitos do meio. */
export function mascararCpf(v) {
  const d = somenteDigitos(v);
  return d.length === 11 ? `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**` : "***";
}
export const mascararTexto = (v) => (v == null || v === "" ? v : "•••");

/** Nome normalizado para comparação (nunca é identidade). */
export const normalizarNome = (v) => String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toUpperCase();

/**
 * Mascara um colaborador (e seu contrato) para quem não tem `colaboradores_sensivel`. Campos sensíveis: salário, CPF, PIS,
 * dados bancários, documentos pessoais, data de nascimento.
 */
export function mascararColaborador(c, sensivel) {
  if (!c || sensivel) return c;
  const { documentoCifrado, dadosBancariosCifrados, nascimento, ...resto } = c;
  return { ...resto, documentoMascarado: c.documentoMascarado ?? "***", dadosBancarios: dadosBancariosCifrados ? "•••" : null, mascarado: true };
}
export function mascararContrato(k, sensivel) {
  if (!k || sensivel) return k;
  return { ...k, salarioBaseCentavos: null, mascarado: true };
}

// ── Vigência ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

const dataOk = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
export function exigirVigencia(inicio, fim) {
  if (!dataOk(inicio)) falhar(CODIGO.ENTRADA_INVALIDA, "Informe o início da vigência (AAAA-MM-DD).", { campo: "vigenciaInicio" });
  if (fim != null && (!dataOk(fim) || fim < inicio)) falhar(CODIGO.ENTRADA_INVALIDA, "O fim da vigência precisa ser uma data igual ou posterior ao início.", { campo: "vigenciaFim" });
}
/** Versão vigente numa data (início ≤ data ≤ fim, fim aberto = sem fim). Empate: a criada por último (maior `versaoRegistro`). */
export function vigenteEm(versoes, data) {
  return (versoes ?? [])
    .filter((v) => v.situacao !== "CANCELADA" && v.vigenciaInicio <= data && (v.vigenciaFim == null || v.vigenciaFim >= data))
    .sort((a, b) => (b.vigenciaInicio.localeCompare(a.vigenciaInicio)) || ((b.versaoRegistro ?? 0) - (a.versaoRegistro ?? 0)))[0] ?? null;
}
/** Dias de uma competência "AAAA-MM". */
export function diasDaCompetencia(competencia) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(competencia))) falhar(CODIGO.ENTRADA_INVALIDA, "Competência inválida (AAAA-MM).", { campo: "competencia" });
  const [a, m] = competencia.split("-").map(Number);
  const n = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${competencia}-${String(i + 1).padStart(2, "0")}`);
}
/**
 * Segmentos de vigência dentro da competência: quando o salário (ou a regra) muda no meio do mês, cada segmento usa a sua versão.
 * Devolve [{ inicio, fim, dias, versao }], só para os dias cobertos por alguma versão.
 */
export function segmentosNaCompetencia(versoes, competencia) {
  const seg = [];
  for (const dia of diasDaCompetencia(competencia)) {
    const v = vigenteEm(versoes, dia);
    const ult = seg[seg.length - 1];
    if (v && ult && ult.versao.id === v.id) { ult.fim = dia; ult.dias += 1; } else if (v) seg.push({ inicio: dia, fim: dia, dias: 1, versao: v });
  }
  return seg;
}

/** Lotação vigente numa data: a principal, e as demais (trabalho em mais de uma unidade). */
export function lotacaoEm(lotacoes, data) {
  const vig = (lotacoes ?? []).filter((l) => l.situacao !== "CANCELADA" && l.vigenciaInicio <= data && (l.vigenciaFim == null || l.vigenciaFim >= data));
  return { principal: vig.find((l) => l.principal) ?? vig[0] ?? null, todas: vig };
}

/**
 * 09/12/2026 — EM QUAL UNIDADE A PESSOA APARECE: pela LOTAÇÃO OPERACIONAL vigente na competência, nunca pela empresa empregadora.
 *   * aparece na unidade se tem QUALQUER lotação (principal ou não) que cubra algum dia da competência ali;
 *   * sem lotação na competência: aparece (marcada "sem lotação") — ninguém some sem aviso; custo fica onde está cadastrada;
 *   * CUSTO OPERACIONAL da unidade (fracaoBp, em pontos-base de 10.000):
 *       - todas as lotações da competência nesta unidade → 10.000 (tudo aqui);
 *       - lotações em mais de uma unidade COM rateio registrado (percentualRateioBp) → a fração registrada desta unidade;
 *       - em mais de uma unidade SEM rateio → 0 e `distribuicaoPendente` (nada é atribuído automaticamente à principal);
 *       - só em outras unidades → 0.
 * Só para as TELAS e indicadores: a origem contábil (folha, contabilização, empregadora) não muda.
 */
export function presencaNaUnidade(lotacoesDoColaborador, unidadeId, competencia) {
  const dias = diasDaCompetencia(competencia);
  const ini = dias[0]; const fim = dias.at(-1);
  const cobre = (lotacoesDoColaborador ?? []).filter((l) => l.situacao !== "CANCELADA" && l.vigenciaInicio <= fim && (l.vigenciaFim == null || l.vigenciaFim >= ini));
  if (!cobre.length) return { aparece: true, custoAqui: true, fracaoBp: 10000, distribuicaoPendente: false, semLotacao: true, compartilhado: false, unidades: [] };
  const unidades = [...new Set(cobre.map((l) => l.unidadeLotacaoId))];
  const aparece = unidades.includes(unidadeId);
  const compartilhado = unidades.length > 1;
  let fracaoBp = 0; let distribuicaoPendente = false;
  if (aparece && !compartilhado) fracaoBp = 10000;
  else if (aparece && compartilhado) {
    const aqui = cobre.filter((l) => l.unidadeLotacaoId === unidadeId && Number.isInteger(l.percentualRateioBp));
    const comRateio = unidades.every((u) => cobre.some((l) => l.unidadeLotacaoId === u && Number.isInteger(l.percentualRateioBp)));
    if (comRateio && aqui.length) fracaoBp = Math.max(...aqui.map((l) => l.percentualRateioBp));
    else distribuicaoPendente = true;
  }
  return { aparece, custoAqui: fracaoBp > 0, fracaoBp, distribuicaoPendente, semLotacao: false, compartilhado, unidades };
}

/** 09/12 (0044): a pessoa tem lotação em `unidadeId` em algum dia de [inicio, fim]? (trava da leitura entre organizações). */
export function lotadoNaUnidadeNoPeriodo(lotacoesDoColaborador, unidadeId, inicio, fim) {
  return (lotacoesDoColaborador ?? []).some((l) => l.situacao !== "CANCELADA" && l.unidadeLotacaoId === unidadeId && l.vigenciaInicio <= fim && (l.vigenciaFim == null || l.vigenciaFim >= inicio));
}

// ── Ponto: marcações → pares → minutos ────────────────────────────────────────────────────────────────────────────────────

const MIN_DIA = 24 * 60;
/** Minuto absoluto LOCAL (desde a época) de um instante ISO, com deslocamento fixo do fuso (Brasil sem horário de verão: -180). */
export function minutoLocal(instanteIso, deslocamentoMin = -180) {
  const t = Date.parse(instanteIso);
  if (!Number.isFinite(t)) falhar(CODIGO.ENTRADA_INVALIDA, "Marcação com horário inválido.", { campo: "momento", valor: instanteIso });
  return Math.floor(t / 60000) + deslocamentoMin;
}
/** Segundo absoluto LOCAL (precisão total da marcação; o minuto é só a forma de exibir). */
export function segundoLocal(instanteIso, deslocamentoMin = -180) {
  const t = Date.parse(instanteIso);
  if (!Number.isFinite(t)) falhar(CODIGO.ENTRADA_INVALIDA, "Marcação com horário inválido.", { campo: "momento", valor: instanteIso });
  return Math.floor(t / 1000) + deslocamentoMin * 60;
}
const SEG_DIA = 86400;
const diaDoMinuto = (m) => new Date(Math.floor(m / MIN_DIA) * MIN_DIA * 60000).toISOString().slice(0, 10);
const hhmm = (s) => { const m = /^(\d{2}):(\d{2})$/.exec(String(s)); if (!m) falhar(CODIGO.ENTRADA_INVALIDA, "Horário deve ser HH:MM.", { valor: s }); return Number(m[1]) * 60 + Number(m[2]); };

/**
 * Marcações efetivas: aplica os AJUSTES (histórico com justificativa) sobre as marcações brutas, ignorando as removidas na origem.
 * Ajustes nunca apagam a marcação bruta: DESCONSIDERAR a tira do cálculo; ALTERAR_HORARIO usa o novo instante; INCLUIR soma uma nova.
 */
export function marcacoesEfetivas(marcacoes, ajustes = []) {
  const ativos = (ajustes ?? []).filter((a) => a.situacao !== "CANCELADO");
  const desconsiderar = new Set(ativos.filter((a) => a.tipo === "DESCONSIDERAR").map((a) => a.marcacaoId));
  const alterar = new Map(ativos.filter((a) => a.tipo === "ALTERAR_HORARIO").map((a) => [a.marcacaoId, a.novoMomento]));
  const base = (marcacoes ?? [])
    // fase 4: marcação inválida, desabilitada ou não confirmada NA ORIGEM (AvanteOne) fica fora do cálculo — a linha bruta fica
    .filter((m) => m.situacao === SITUACAO_MARCACAO.VALIDA && !desconsiderar.has(m.id) && m.origem?.valida !== false && m.origem?.desabilitada !== true && (m.origem?.situacao == null || m.origem.situacao === "confirmed"))
    .map((m) => ({ ...m, momento: alterar.get(m.id) ?? m.momento, ajustada: alterar.has(m.id) }));
  const incluidas = ativos.filter((a) => a.tipo === "INCLUIR").map((a) => ({
    id: `ajuste:${a.id}`, colaboradorId: a.colaboradorId, momento: a.novoMomento, tipo: a.tipoMarcacao ?? TIPO_MARCACAO.INDEFINIDA,
    unidadeJornadaId: a.unidadeJornadaId ?? null, situacao: SITUACAO_MARCACAO.VALIDA, incluidaPorAjuste: true,
  }));
  return [...base, ...incluidas].sort((a, b) => Date.parse(a.momento) - Date.parse(b.momento));
}

/**
 * Pares entrada→saída. A jornada pertence ao DIA DA ENTRADA, mesmo quando a saída é depois da meia-noite. Marcação ímpar vira
 * INCONSISTÊNCIA (não se inventa saída). Intervalo maior que `maxTurnoMin` entre entrada e saída também é inconsistência.
 */
export function parearMarcacoes(efetivas, { deslocamentoMin = -180, maxTurnoMin = 16 * 60 } = {}) {
  const pares = [];
  const inconsistencias = [];
  let aberta = null;
  for (const m of efetivas) {
    const min = minutoLocal(m.momento, deslocamentoMin);
    const seg = segundoLocal(m.momento, deslocamentoMin);
    const ehEntrada = m.tipo === TIPO_MARCACAO.ENTRADA || (m.tipo === TIPO_MARCACAO.INDEFINIDA && !aberta);
    if (ehEntrada) {
      if (aberta) inconsistencias.push({ codigo: "ENTRADA_SEM_SAIDA", marcacaoId: aberta.m.id, dia: diaDoMinuto(aberta.min) });
      aberta = { m, min, seg };
      continue;
    }
    if (!aberta) { inconsistencias.push({ codigo: "SAIDA_SEM_ENTRADA", marcacaoId: m.id, dia: diaDoMinuto(min) }); continue; }
    // fase 4: marcação SEM tipo (AvanteOne) longe demais da aberta não a fecha — a aberta fica sem saída e esta abre outro turno
    // (sem isso, uma marcação esquecida deslocaria todos os pares seguintes).
    if (m.tipo === TIPO_MARCACAO.INDEFINIDA && seg - aberta.seg > maxTurnoMin * 60) {
      inconsistencias.push({ codigo: "ENTRADA_SEM_SAIDA", marcacaoId: aberta.m.id, dia: diaDoMinuto(aberta.min) });
      aberta = { m, min, seg };
      continue;
    }
    if (seg - aberta.seg > maxTurnoMin * 60 || seg <= aberta.seg) {
      inconsistencias.push({ codigo: "TURNO_IMPROVAVEL", marcacaoId: aberta.m.id, marcacaoSaidaId: m.id, dia: diaDoMinuto(aberta.min), minutos: min - aberta.min });
      aberta = null;
      continue;
    }
    pares.push({ inicio: aberta.min, fim: min, inicioSeg: aberta.seg, fimSeg: seg, dia: diaDoMinuto(aberta.min), entradaId: aberta.m.id, saidaId: m.id, unidadeJornadaId: aberta.m.unidadeJornadaId ?? m.unidadeJornadaId ?? null });
    aberta = null;
  }
  if (aberta) inconsistencias.push({ codigo: "ENTRADA_SEM_SAIDA", marcacaoId: aberta.m.id, dia: diaDoMinuto(aberta.min) });
  return { pares, inconsistencias };
}

/**
 * 09/12/2026 — MOTOR ÚNICO DE JORNADAS (calendário, detalhe diário, consolidação, acompanhamento e fechamento usam ESTA reconstrução).
 * Pares entrada→saída (parearMarcacoes) agrupados em JORNADAS: o intervalo entre pares de até `maxIntervaloMin` (4 h) e a duração total até
 * `maxTurnoMin` (16 h) mantêm o mesmo turno, mesmo atravessando a meia-noite. O DIA DE REFERÊNCIA da jornada é o dia civil da primeira entrada;
 * cada marcação guarda seu dia civil efetivo (`dia`) e `mais1` quando cai depois da meia-noite. Nada é agrupado só pela data civil.
 * Cada par recebe `jornada` (índice) e, quando entra numa jornada iniciada antes, `diaDoRelogio` (seu dia civil original).
 */
export function agruparJornadas(pares, { maxTurnoMin = 16 * 60, maxIntervaloMin = 4 * 60 } = {}) {
  const out = []; let inicioJornada = null; let anterior = null; let idx = -1;
  for (const p of [...pares].sort((a, b) => a.inicioSeg - b.inicioSeg)) {
    if (anterior && p.inicioSeg - anterior.fimSeg <= maxIntervaloMin * 60 && p.fimSeg - inicioJornada.inicioSeg <= maxTurnoMin * 60) {
      out.push({ ...p, dia: inicioJornada.dia, diaDoRelogio: p.dia, jornada: idx });
    } else { inicioJornada = p; idx += 1; out.push({ ...p, jornada: idx }); }
    anterior = p;
  }
  return out;
}

const DESCANSO_ENTRE_TURNOS_MIN = 13 * 60; // folga ≥ 13 h separa clusters (maior que qualquer bloco de trabalho de 12 h; 12x36 e interjornada comum passam disso)
const INTERVALO_LONGO_MIN = 2 * 60; // acima disso (e até maxIntervaloMin) o par fica na mesma jornada, mas SINALIZADO para conferência
const FAIXA_AMBIGUA_MAX_MIN = 6 * 60; // separação entre maxIntervaloMin e este valor também é sinalizada
const hhmmDeSeg = (seg) => `${String(Math.floor((seg % SEG_DIA) / 3600)).padStart(2, "0")}:${String(Math.floor((seg % 3600) / 60)).padStart(2, "0")}`;
const diaDeSeg = (seg) => new Date(seg * 1000).toISOString().slice(0, 10);

/**
 * Reconstrói as jornadas a partir das marcações EFETIVAS (já com ajustes). Devolve:
 *   { jornadas: [{ dia, inicioSeg, fimSeg, marcacoes:[{ id, momento, dia, hora, mais1, papel, tipo, alterada, ajustada, fonte }], pares, trabalhadoSeg,
 *                  intervaloSeg, atravessaMeiaNoite, incompleta, sinais }], pares, inconsistencias, duplicadas }
 * papel: ENTRADA | SAIDA_INTERVALO | RETORNO | SAIDA (inferido pela ordem; a API do ponto não informa o tipo). Marcações soltas (sem par) viram
 * jornada `incompleta` — nenhuma batida é inventada nem reutilizada em duas jornadas. Marcação com o MESMO instante (segundo) de outra é
 * duplicada: fica fora do cálculo e é listada. Faixas ambíguas (intervalo entre 2 h e 6 h) recebem o sinal ASSOCIACAO_A_CONFERIR.
 */
export function reconstruirJornadas(efetivas, { deslocamentoMin = -180, maxTurnoMin = 16 * 60, maxIntervaloMin = 4 * 60 } = {}) {
  const vistos = new Set(); const duplicadas = []; const unicas = [];
  for (const m of efetivas ?? []) {
    const chave = Math.floor(Date.parse(m.momento) / 1000);
    if (vistos.has(chave)) { duplicadas.push({ marcacaoId: m.id, momento: m.momento }); continue; }
    vistos.add(chave); unicas.push(m);
  }
  // CLUSTERS = batidas separadas por folga de ≥ 13 h. O pareamento é feito DENTRO de cada cluster: um erro de paridade
  // (batida faltante ou sobrando) fica contido no cluster e não desloca as saídas de todos os dias seguintes.
  const clusterDe = new Map(); const tamanho = new Map(); const porCluster = new Map(); let cid = 0; let ult = null;
  for (const mk of unicas) {
    const t = Date.parse(mk.momento) / 1000; if (ult != null && t - ult >= DESCANSO_ENTRE_TURNOS_MIN * 60) cid += 1;
    clusterDe.set(mk.id, cid); tamanho.set(cid, (tamanho.get(cid) ?? 0) + 1); (porCluster.get(cid) ?? porCluster.set(cid, []).get(cid)).push(mk); ult = t;
  }
  const crus = []; const inconsistencias = [];
  for (const grupo of porCluster.values()) { const r = parearMarcacoes(grupo, { deslocamentoMin, maxTurnoMin }); crus.push(...r.pares); inconsistencias.push(...r.inconsistencias); }
  const pares = agruparJornadas(crus, { maxTurnoMin, maxIntervaloMin });
  const porId = new Map(unicas.map((m) => [m.id, m]));
  const info = (m, diaRef, papel) => {
    const seg = segundoLocal(m.momento, deslocamentoMin); const dia = diaDeSeg(seg);
    return { id: m.id, momento: m.momento, dia, hora: hhmmDeSeg(seg), mais1: dia !== diaRef, papel, tipo: m.tipo ?? TIPO_MARCACAO.INDEFINIDA, alterada: Boolean(m.alteradaNaOrigem ?? m.origem?.ajustada), ajustada: Boolean(m.ajustada), fonte: m.fonte ?? null, revisao: m.revisao ?? null };
  };
  const grupos = new Map();
  for (const p of pares) { (grupos.get(p.jornada) ?? grupos.set(p.jornada, []).get(p.jornada)).push(p); }
  const jornadas = [];
  for (const ps of grupos.values()) {
    const diaRef = ps[0].dia; const marcacoes = []; let intervaloSeg = 0; const sinais = [];
    ps.forEach((p, k) => {
      marcacoes.push(info(porId.get(p.entradaId), diaRef, k === 0 ? "ENTRADA" : "RETORNO"));
      marcacoes.push(info(porId.get(p.saidaId), diaRef, k === ps.length - 1 ? "SAIDA" : "SAIDA_INTERVALO"));
      if (k > 0) { const gap = p.inicioSeg - ps[k - 1].fimSeg; intervaloSeg += gap; if (gap > INTERVALO_LONGO_MIN * 60) sinais.push("INTERVALO_ACIMA_DE_2H", "ASSOCIACAO_A_CONFERIR"); }
    });
    const inicioSeg = ps[0].inicioSeg; const fimSeg = ps.at(-1).fimSeg;
    jornadas.push({ dia: diaRef, inicioSeg, fimSeg, marcacoes, pares: ps, trabalhadoSeg: ps.reduce((t, p) => t + (p.fimSeg - p.inicioSeg), 0), intervaloSeg,
      atravessaMeiaNoite: diaDeSeg(fimSeg) !== diaDeSeg(inicioSeg), incompleta: false, sinais: [...new Set(sinais)] });
  }
  // separação ambígua: jornadas consecutivas com folga entre maxIntervaloMin e FAIXA_AMBIGUA_MAX_MIN
  for (let i = 1; i < jornadas.length; i += 1) {
    const gap = jornadas[i].inicioSeg - jornadas[i - 1].fimSeg;
    if (gap > maxIntervaloMin * 60 && gap <= FAIXA_AMBIGUA_MAX_MIN * 60) for (const j of [jornadas[i - 1], jornadas[i]]) if (!j.sinais.includes("ASSOCIACAO_A_CONFERIR")) j.sinais.push("ASSOCIACAO_A_CONFERIR", "SEPARADA_POR_FOLGA_DE_4H_A_6H");
  }
  // marcações soltas: ficam visíveis, em jornada incompleta; nunca emparelhadas à força
  const soltas = new Set(); for (const i of inconsistencias) { if (i.marcacaoId) soltas.add(i.marcacaoId); if (i.marcacaoSaidaId) soltas.add(i.marcacaoSaidaId); }
  for (const id of soltas) {
    const m = porId.get(id); if (!m) continue;
    const seg = segundoLocal(m.momento, deslocamentoMin); const dia = diaDeSeg(seg);
    jornadas.push({ dia, inicioSeg: seg, fimSeg: seg, marcacoes: [info(m, dia, "SOLTA")], pares: [], trabalhadoSeg: 0, intervaloSeg: 0, atravessaMeiaNoite: false, incompleta: true, sinais: ["MARCACAO_SEM_PAR", "ASSOCIACAO_A_CONFERIR"] });
  }
  // Cluster com número ÍMPAR de batidas = falta (ou sobra) uma batida em algum ponto: nada é descartado nem inventado; as jornadas do cluster
  // ficam INCOMPLETAS e marcadas para conferência. Mais de 12 h de trabalho numa jornada também é sinalizado (provável batida faltante).
  for (const j of jornadas) {
    const impar = j.marcacoes.some((x) => (tamanho.get(clusterDe.get(x.id)) ?? 0) % 2 === 1);
    if (impar) { if (!j.incompleta) j.incompleta = true; j.sinais.push("CLUSTER_COM_BATIDA_FALTANTE_OU_SOBRANDO", "ASSOCIACAO_A_CONFERIR"); }
    if (j.trabalhadoSeg > 12 * 3600) {
      // Quatro marcações coerentes (2 pares, intervalo normal, cluster par) = trabalho extraordinário REAL: calcula normalmente e fica só o ALERTA de jornada excessiva
      // (acompanhamento trabalhista). Qualquer outra forma (ímpar, intervalo longo, mais/menos de 4 batidas) continua dependendo de confirmação humana.
      const coerente = !j.incompleta && j.pares.length === 2 && j.marcacoes.length === 4 && !j.sinais.includes("INTERVALO_ACIMA_DE_2H") && !j.sinais.includes("SEPARADA_POR_FOLGA_DE_4H_A_6H");
      if (coerente) j.sinais.push("ALERTA_JORNADA_EXCESSIVA"); else j.sinais.push("TRABALHO_ACIMA_DE_12H", "ASSOCIACAO_A_CONFERIR");
    }
    j.sinais = [...new Set(j.sinais)];
  }
  jornadas.sort((a, b) => a.inicioSeg - b.inicioSeg);
  return { jornadas, pares, inconsistencias, duplicadas };
}

/** Minutos de [inicio, fim) dentro da janela noturna diária [jIni, jFim) (que pode atravessar a meia-noite). */
export function minutosNaJanela(inicio, fim, jIni, jFim, dia = MIN_DIA) {
  let total = 0;
  const primeiroDia = Math.floor(inicio / dia) - 1;
  const ultimoDia = Math.floor(fim / dia);
  for (let d = primeiroDia; d <= ultimoDia; d += 1) {
    const a = d * dia + jIni;
    const b = d * dia + (jFim > jIni ? jFim : jFim + dia);
    total += Math.max(0, Math.min(fim, b) - Math.max(inicio, a));
  }
  return total;
}

/** Prorrogação: minutos trabalhados em sequência DEPOIS do fim de uma janela noturna em que o turno esteve (até o fim do turno). */
export function minutosProrrogados(inicio, fim, jIni, jFim, dia = MIN_DIA) {
  for (let d = Math.floor(inicio / dia) - 1; d <= Math.floor(fim / dia); d += 1) {
    const a = d * dia + jIni;
    const b = d * dia + (jFim > jIni ? jFim : jFim + dia);
    if (inicio < b && fim > b && Math.min(fim, b) - Math.max(inicio, a) > 0) return fim - b;
  }
  return 0;
}

// ── Regras trabalhistas parametrizadas ────────────────────────────────────────────────────────────────────────────────────

/**
 * Valida uma versão de regra. Toda regra exige FONTE (tipo + referência do documento) e VIGÊNCIA; os parâmetros são exigidos por tipo
 * e NUNCA têm valor padrão (percentual de CCT não se presume).
 */
export function validarRegra(r) {
  if (!r || typeof r !== "object") falhar(CODIGO.ENTRADA_INVALIDA, "Regra ausente.");
  if (!TIPO_REGRA[r.tipo]) falhar(CODIGO.ENTRADA_INVALIDA, "Tipo de regra desconhecido.", { campo: "tipo" });
  if (!FONTE_REGRA[r.fonte?.tipo] || !String(r.fonte?.referencia ?? "").trim()) {
    falhar(CODIGO.ENTRADA_INVALIDA, "Toda regra precisa da fonte (CCT, acordo, lei, política ou DP) e da referência do documento.", { campo: "fonte" });
  }
  exigirVigencia(r.vigenciaInicio, r.vigenciaFim ?? null);
  const p = r.parametros ?? {};
  const bp = (v, campo) => { if (!Number.isInteger(v) || v < 0 || v > 100000) falhar(CODIGO.ENTRADA_INVALIDA, `Percentual em pontos-base (0 a 100000) obrigatório: ${campo}.`, { campo }); };
  switch (r.tipo) {
    case "ADICIONAL_NOTURNO":
      hhmm(p.inicio); hhmm(p.fim); bp(p.percentualBp, "percentualBp");
      if (!Number.isInteger(p.segundosHoraNoturna) || p.segundosHoraNoturna < 1800 || p.segundosHoraNoturna > 3600) falhar(CODIGO.ENTRADA_INVALIDA, "Informe a duração da hora noturna em segundos (ex.: hora reduzida).", { campo: "segundosHoraNoturna" });
      if (typeof p.prorrogacao !== "boolean") falhar(CODIGO.ENTRADA_INVALIDA, "Informe se a hora noturna se prorroga após o fim da janela.", { campo: "prorrogacao" });
      break;
    case "HORA_EXTRA":
      if (!Array.isArray(p.faixas) || !p.faixas.length) falhar(CODIGO.ENTRADA_INVALIDA, "Informe as faixas de hora extra.", { campo: "faixas" });
      if (p.percentualDescansoBp != null) bp(p.percentualDescansoBp, "percentualDescansoBp"); // 08/12: extras em folga/feriado (ex.: 10000 = 100%)
      p.faixas.forEach((f, i) => { bp(f.percentualBp, `faixas[${i}].percentualBp`); if (f.ateMinutos != null && !Number.isInteger(f.ateMinutos)) falhar(CODIGO.ENTRADA_INVALIDA, "Faixa sem limite inteiro.", { campo: `faixas[${i}].ateMinutos` }); });
      break;
    case "DIVISOR_HORAS":
      if (!Number.isInteger(p.divisor) || p.divisor < 1 || p.divisor > 400) falhar(CODIGO.ENTRADA_INVALIDA, "Divisor de horas mensal inválido.", { campo: "divisor" });
      break;
    case "ENCARGO_PATRONAL":
      if (!String(p.codigo ?? "").trim()) falhar(CODIGO.ENTRADA_INVALIDA, "Encargo sem código.", { campo: "codigo" });
      bp(p.aliquotaBp, "aliquotaBp");
      break;
    case "VENCIMENTO":
      validarParametrosDeVencimento(p);
      break;
    case "CLASSIFICACAO_CONTABIL":
      validarParametrosDeClassificacao(p);
      break;
    case "PROPORCIONALIDADE":
      if (!["MES_COMERCIAL_30", "DIAS_CORRIDOS"].includes(p.metodo)) falhar(CODIGO.ENTRADA_INVALIDA, "Proporcionalidade: MES_COMERCIAL_30 ou DIAS_CORRIDOS.", { campo: "metodo" });
      break;
    case "FERIADO":
      if (!Array.isArray(p.datas) || !p.datas.length || p.datas.some((f) => !dataOk(f?.data) || !String(f?.nome ?? "").trim())) falhar(CODIGO.ENTRADA_INVALIDA, "Feriados: lista de { data AAAA-MM-DD, nome }.", { campo: "datas" });
      break;
    case "DSR": case "BANCO_DE_HORAS": case "FALTA":
      if (!Object.keys(p).length) falhar(CODIGO.ENTRADA_INVALIDA, "Regra sem parâmetros.", { campo: "parametros" });
      break;
    default: break;
  }
  return r;
}

/** Regras vigentes numa data, por tipo. */
export function regrasEm(regras, data) {
  const porTipo = {};
  for (const tipo of Object.keys(TIPO_REGRA)) {
    const v = vigenteEm((regras ?? []).filter((r) => r.tipo === tipo && r.tipo !== "ENCARGO_PATRONAL"), data);
    if (v) porTipo[tipo] = v;
  }
  porTipo.ENCARGO_PATRONAL = Object.values(agruparPor((regras ?? []).filter((r) => r.tipo === "ENCARGO_PATRONAL"), (r) => r.parametros.codigo))
    .map((vs) => vigenteEm(vs, data)).filter(Boolean);
  return porTipo;
}

// ── Consolidação de horas ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Consolida a competência de UM colaborador a partir das marcações efetivas. Sem regra de adicional noturno vigente no dia, os minutos
 * noturnos ficam como null (não se presume janela). Jornada prevista vem das escalas (minutos por dia); sem escala, extra não é apurada.
 * Devolve totais e o detalhe por dia (com a unidade onde a jornada ocorreu).
 */
export function consolidarHoras({ competencia, marcacoes, ajustes, regras, jornadas, escalas = [], deslocamentoMin = -180 }) {
  const dias = new Set(diasDaCompetencia(competencia));
  const { pares, inconsistencias } = reconstruirJornadas(marcacoesEfetivas(marcacoes, ajustes), { deslocamentoMin });
  const porDia = new Map();
  for (const p of pares.filter((x) => dias.has(x.dia))) {
    const d = porDia.get(p.dia) ?? { dia: p.dia, trabalhadosMin: 0, trabalhadosSeg: 0, noturnosRelogioMin: null, noturnosRelogioSeg: null, noturnosReduzidosSeg: null, unidades: new Set(), pares: 0 };
    d.trabalhadosSeg += p.fimSeg - p.inicioSeg;
    d.trabalhadosMin = Math.floor(d.trabalhadosSeg / 60); // exibição; os cálculos usam os segundos
    d.pares += 1;
    if (p.unidadeJornadaId) d.unidades.add(p.unidadeJornadaId);
    const rn = regrasEm(regras, p.dia).ADICIONAL_NOTURNO;
    if (rn) {
      const { inicio, fim, prorrogacao, segundosHoraNoturna } = rn.parametros;
      // Em SEGUNDOS: hora real (relógio) e hora reduzida ficam separadas; o arredondamento é só o da conversão para hora reduzida.
      let relSeg = minutosNaJanela(p.inicioSeg, p.fimSeg, hhmm(inicio) * 60, hhmm(fim) * 60, SEG_DIA);
      if (prorrogacao) relSeg += minutosProrrogados(p.inicioSeg, p.fimSeg, hhmm(inicio) * 60, hhmm(fim) * 60, SEG_DIA);
      d.noturnosRelogioSeg = (d.noturnosRelogioSeg ?? 0) + relSeg;
      d.noturnosRelogioMin = Math.floor(d.noturnosRelogioSeg / 60);
      d.noturnosReduzidosSeg = (d.noturnosReduzidosSeg ?? 0) + Math.round((relSeg * 3600) / segundosHoraNoturna);
      d.regraNoturnaId = rn.id;
    }
    porDia.set(p.dia, d);
  }
  // fase 4: a ESCALA DIÁRIA recebida do ponto prevalece sobre a jornada semanal. work → previsto do dia; day_off → 0; unscheduled
  // (ou tipo desconhecido) → sem previsão (nunca falta presumida). Sem escala diária: jornada semanal, como antes.
  const escalaDoDia = new Map((escalas ?? []).map((e) => [e.data, e]));
  const previstaDoDia = (dia) => {
    const e = escalaDoDia.get(dia);
    if (e) return e.tipo === "work" && Number.isInteger(e.previstoSeg) ? Math.floor(e.previstoSeg / 60) : e.tipo === "day_off" ? 0 : null;
    return vigenteEm(jornadas ?? [], dia)?.minutosPorDiaSemana?.[new Date(`${dia}T12:00:00Z`).getUTCDay()] ?? null;
  };
  const detalhe = [...porDia.values()].sort((a, b) => a.dia.localeCompare(b.dia)).map((d) => {
    const prevista = previstaDoDia(d.dia);
    const extrasSeg = prevista == null ? null : Math.max(0, d.trabalhadosSeg - prevista * 60);
    return { ...d, unidades: [...d.unidades], previstaMin: prevista, extrasSeg, extrasMin: extrasSeg == null ? null : Math.floor(extrasSeg / 60) };
  });
  const soma = (k) => detalhe.some((d) => d[k] == null) ? (detalhe.every((d) => d[k] == null) ? null : detalhe.reduce((s, d) => s + (d[k] ?? 0), 0)) : detalhe.reduce((s, d) => s + d[k], 0);
  const faltas = [...dias].filter((dia) => (previstaDoDia(dia) ?? 0) > 0 && !porDia.has(dia));
  return {
    competencia,
    totais: {
      trabalhadosSeg: soma("trabalhadosSeg") ?? 0, noturnosRelogioSeg: soma("noturnosRelogioSeg"), noturnosReduzidosSeg: soma("noturnosReduzidosSeg"), extrasSeg: soma("extrasSeg"),
      // minutos: só exibição (truncados do total em segundos, nunca somados dia a dia já truncados)
      trabalhadosMin: Math.floor((soma("trabalhadosSeg") ?? 0) / 60), noturnosRelogioMin: soma("noturnosRelogioSeg") == null ? null : Math.floor(soma("noturnosRelogioSeg") / 60),
      extrasMin: soma("extrasSeg") == null ? null : Math.floor(soma("extrasSeg") / 60), diasTrabalhados: detalhe.length, diasFalta: faltas.length,
    },
    faltas, detalhe, inconsistencias,
    completo: inconsistencias.length === 0,
  };
}

// ── Estimativa de verbas (NUNCA homologada) ───────────────────────────────────────────────────────────────────────────────

const arred = (n, d) => { const q = n / d; const r = n % d; return (r * 2n >= d ? q + 1n : q); };

/**
 * Estimativa de adicional noturno e horas extras a partir do consolidado, do(s) contrato(s) vigente(s) e das regras com fonte.
 * Mudança de salário no mês: cada dia usa o salário vigente naquele dia. Sem divisor ou sem regra → item omitido com o motivo.
 * Resultado sempre marcado `natureza: "ESTIMATIVA"` e `origem: ESTIMATIVA_SISTEMA`.
 */
export function estimarVerbas({ consolidado, contratos, regras }) {
  const itens = [];
  const lacunas = [];
  let noturno = 0n; let extra = 0n;
  for (const d of consolidado.detalhe) {
    const k = vigenteEm(contratos, d.dia);
    const rs = regrasEm(regras, d.dia);
    if (!k?.salarioBaseCentavos) { lacunas.push({ dia: d.dia, motivo: "SEM_CONTRATO_VIGENTE" }); continue; }
    const divisor = Number.isInteger(k.cargaMensalHoras) && k.cargaMensalHoras >= 1 && k.cargaMensalHoras <= 400 ? k.cargaMensalHoras : rs.DIVISOR_HORAS?.parametros?.divisor; // 08/12: contrato primeiro
    if (!divisor) { lacunas.push({ dia: d.dia, motivo: "SEM_DIVISOR_DE_HORAS" }); continue; }
    const sal = BigInt(k.salarioBaseCentavos); const div = BigInt(divisor);
    if (rs.ADICIONAL_NOTURNO && d.noturnosReduzidosSeg) {
      noturno += arred(sal * BigInt(d.noturnosReduzidosSeg) * BigInt(rs.ADICIONAL_NOTURNO.parametros.percentualBp), div * 3600n * 10000n);
    } else if (d.noturnosRelogioMin == null) lacunas.push({ dia: d.dia, motivo: "SEM_REGRA_ADICIONAL_NOTURNO" });
    if (rs.HORA_EXTRA && d.extrasMin) {
      let resto = d.extrasMin;
      for (const f of rs.HORA_EXTRA.parametros.faixas) {
        const m = f.ateMinutos == null ? resto : Math.min(resto, f.ateMinutos);
        extra += arred(sal * BigInt(m) * BigInt(10000 + f.percentualBp), div * 60n * 10000n);
        resto -= m;
        if (resto <= 0) break;
      }
    } else if (d.extrasMin && !rs.HORA_EXTRA) lacunas.push({ dia: d.dia, motivo: "SEM_REGRA_HORA_EXTRA" });
  }
  if (noturno > 0n) itens.push({ rubrica: "ADICIONAL_NOTURNO", natureza: NATUREZA_RUBRICA.PROVENTO, valorCentavos: Number(noturno) });
  if (extra > 0n) itens.push({ rubrica: "HORA_EXTRA", natureza: NATUREZA_RUBRICA.PROVENTO, valorCentavos: Number(extra) });
  return { natureza: "ESTIMATIVA", origem: ORIGEM_VALOR.ESTIMATIVA_SISTEMA, homologado: false, itens, lacunas };
}

/** Encargos patronais estimados sobre a base informada (separados dos descontos do empregado). */
export function estimarEncargosPatronais(baseCentavos, regras, data) {
  return regrasEm(regras, data).ENCARGO_PATRONAL.map((r) => ({
    rubrica: `ENCARGO_${r.parametros.codigo}`, natureza: NATUREZA_RUBRICA.ENCARGO_PATRONAL, regraId: r.id,
    valorCentavos: Number(arred(BigInt(baseCentavos) * BigInt(r.parametros.aliquotaBp), 10000n)),
  }));
}

// ── Conferência entre fontes ─────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Compara, por colaborador e rubrica, os valores das fontes DISPONÍVEIS. Cada fonte: { origem, itens:[{colaboradorId, rubrica,
 * valorCentavos?, minutos?}] }. A referência é a FOLHA_OFICIAL quando existe, senão a do DP. Divergência = diferença ≠ 0 (ou acima
 * da tolerância informada). Fonte ausente não vira divergência: vira "não comparado".
 */
export function conferirFontes({ competencia, fontes, toleranciaCentavos = 0, toleranciaMinutos = 0 }) {
  const disponiveis = (fontes ?? []).filter((f) => Array.isArray(f.itens));
  const ref = disponiveis.find((f) => f.origem === ORIGEM_VALOR.FOLHA_OFICIAL) ?? disponiveis.find((f) => f.origem === ORIGEM_VALOR.DP) ?? disponiveis[0];
  const chave = (i) => `${i.colaboradorId}|${i.rubrica}`;
  const mapa = new Map();
  for (const f of disponiveis) for (const i of f.itens) {
    const k = chave(i);
    const e = mapa.get(k) ?? { colaboradorId: i.colaboradorId, rubrica: i.rubrica, valores: {} };
    const atual = e.valores[f.origem] ?? { valorCentavos: null, minutos: null };
    e.valores[f.origem] = {
      valorCentavos: i.valorCentavos == null ? atual.valorCentavos : (atual.valorCentavos ?? 0) + i.valorCentavos,
      minutos: i.minutos == null ? atual.minutos : (atual.minutos ?? 0) + i.minutos,
    };
    mapa.set(k, e);
  }
  const divergencias = [];
  const comparacoes = [];
  for (const e of mapa.values()) {
    const base = ref ? e.valores[ref.origem] : null;
    for (const [origem, v] of Object.entries(e.valores)) {
      if (!ref || origem === ref.origem) continue;
      if (!base) { comparacoes.push({ ...e, origem, situacao: "SEM_REFERENCIA" }); continue; }
      const dv = v.valorCentavos != null && base.valorCentavos != null ? v.valorCentavos - base.valorCentavos : null;
      const dm = v.minutos != null && base.minutos != null ? v.minutos - base.minutos : null;
      const diverge = (dv != null && Math.abs(dv) > toleranciaCentavos) || (dm != null && Math.abs(dm) > toleranciaMinutos);
      const c = { colaboradorId: e.colaboradorId, rubrica: e.rubrica, competencia, origem, referencia: ref.origem, valorCentavos: v.valorCentavos, referenciaCentavos: base.valorCentavos, diferencaCentavos: dv, minutos: v.minutos, referenciaMinutos: base.minutos, diferencaMinutos: dm };
      comparacoes.push({ ...c, situacao: dv == null && dm == null ? "NAO_COMPARAVEL" : diverge ? "DIVERGENTE" : "CONFERE" });
      if (diverge) divergencias.push({ ...c, chave: `${competencia}|${e.colaboradorId}|${e.rubrica}|${origem}` });
    }
  }
  return { competencia, referencia: ref?.origem ?? null, fontes: disponiveis.map((f) => f.origem), comparacoes, divergencias };
}

// ── Folha: itens, versões, retroativos ───────────────────────────────────────────────────────────────────────────────────

/** Valida e normaliza itens da folha. Desconto do empregado e encargo patronal são naturezas distintas e não se compensam. */
export function validarItensDaFolha(itens) {
  if (!Array.isArray(itens) || !itens.length) falhar(CODIGO.ENTRADA_INVALIDA, "A folha precisa de ao menos um item.", { campo: "itens" });
  return itens.map((i, n) => {
    if (typeof i.colaboradorId !== "string") falhar(CODIGO.ENTRADA_INVALIDA, "Item sem colaborador.", { campo: `itens[${n}].colaboradorId` });
    if (!String(i.rubrica ?? "").trim()) falhar(CODIGO.ENTRADA_INVALIDA, "Item sem rubrica.", { campo: `itens[${n}].rubrica` });
    if (!NATUREZA_RUBRICA[i.natureza]) falhar(CODIGO.ENTRADA_INVALIDA, "Natureza da rubrica inválida (PROVENTO, DESCONTO, ENCARGO_PATRONAL, INFORMATIVA).", { campo: `itens[${n}].natureza` });
    if (!Number.isInteger(i.valorCentavos) || i.valorCentavos < 0) falhar(CODIGO.ENTRADA_INVALIDA, "Valor do item em centavos inteiros, não negativo (a natureza diz o sinal).", { campo: `itens[${n}].valorCentavos` });
    return { colaboradorId: i.colaboradorId, rubrica: String(i.rubrica).trim().toUpperCase(), natureza: i.natureza, valorCentavos: i.valorCentavos, ...(i.referencia != null ? { referencia: i.referencia } : {}), ...(i.unidadeCustoId ? { unidadeCustoId: i.unidadeCustoId } : {}), ...(i.centroCusto ? { centroCusto: i.centroCusto } : {}) };
  });
}

/** Totais por colaborador: proventos, descontos, líquido e encargos patronais (custo empresa = proventos + encargos). */
export function totaisDaFolha(itens) {
  const por = new Map();
  for (const i of itens) {
    const t = por.get(i.colaboradorId) ?? { colaboradorId: i.colaboradorId, proventosCentavos: 0, descontosCentavos: 0, encargosCentavos: 0 };
    if (i.natureza === "PROVENTO") t.proventosCentavos += i.valorCentavos;
    if (i.natureza === "DESCONTO") t.descontosCentavos += i.valorCentavos;
    if (i.natureza === "ENCARGO_PATRONAL") t.encargosCentavos += i.valorCentavos;
    por.set(i.colaboradorId, t);
  }
  const lista = [...por.values()].map((t) => ({ ...t, liquidoCentavos: t.proventosCentavos - t.descontosCentavos, custoEmpresaCentavos: t.proventosCentavos + t.encargosCentavos }));
  const soma = (k) => lista.reduce((s, t) => s + t[k], 0);
  return { porColaborador: lista, proventosCentavos: soma("proventosCentavos"), descontosCentavos: soma("descontosCentavos"), liquidoCentavos: soma("liquidoCentavos"), encargosCentavos: soma("encargosCentavos"), custoEmpresaCentavos: soma("custoEmpresaCentavos") };
}

/** Impressão estável do conteúdo (reimportar o MESMO arquivo não cria versão nova). */
export function impressaoDosItens(itens) {
  // A referência (horas/dias/percentual) entra na impressão: relatório de eventos só tem horas (valor 0) e a mudança de horas é versão nova.
  const ref = (r) => (r ? [r.tipo ?? null, r.segundos ?? null, r.dias ?? null, r.pontosBase ?? null, r.codigoFornecedor ?? null] : null);
  return JSON.stringify([...itens].map((i) => [i.colaboradorId, i.rubrica, i.natureza, i.valorCentavos, ref(i.referencia)]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
}

/** Diferenças entre duas versões (para o ajuste retroativo): por colaborador+rubrica+natureza, só o que mudou. */
export function diferencasEntreVersoes(anteriores, novos) {
  const k = (i) => `${i.colaboradorId}|${i.rubrica}|${i.natureza}`;
  const soma = (lista) => lista.reduce((m, i) => m.set(k(i), (m.get(k(i)) ?? 0) + i.valorCentavos), new Map());
  const a = soma(anteriores); const b = soma(novos);
  return [...new Set([...a.keys(), ...b.keys()])].map((chave) => {
    const [colaboradorId, rubrica, natureza] = chave.split("|");
    return { colaboradorId, rubrica, natureza, antesCentavos: a.get(chave) ?? 0, depoisCentavos: b.get(chave) ?? 0, diferencaCentavos: (b.get(chave) ?? 0) - (a.get(chave) ?? 0) };
  }).filter((d) => d.diferencaCentavos !== 0);
}

// ── Prévia de obrigações (sem gravar nada) ───────────────────────────────────────────────────────────────────────────────

/** Grupos de obrigação gerados a partir da folha aprovada. Encargos viram obrigação da EMPRESA (guias), nunca desconto do empregado. */
export const GRUPO_OBRIGACAO = enumerar("LIQUIDO_COLABORADOR", "ENCARGO_PATRONAL", "DESCONTO_RECOLHER");
export const chaveDaObrigacaoDaFolha = (competencia, grupo, ref) => `colaboradores:folha:${competencia}:${grupo}:${ref}`;

/**
 * Prévia das obrigações da folha APROVADA, sem duplicidade:
 *   * chave determinística por competência+grupo+colaborador/código: obrigação já existente com a mesma chave = JA_EXISTE (atualizar
 *     só se o valor mudou, por ajuste — nunca uma segunda conta);
 *   * adiantamentos e benefícios já lançados (com obrigação vinculada) são abatidos/apontados, não pagos de novo;
 *   * obrigação SEM a chave, mesma competência e mesmo valor do mesmo favorecido (lançada à mão antes) = POSSIVEL_DUPLICIDADE (decisão humana).
 */
export function previaDeObrigacoes({ folha, itens, beneficios = [], obrigacoesExistentes = [], nomes = {} }) {
  if (!FOLHA_FECHADA.includes(folha.estado)) falhar(CODIGO.OPERACAO_INVALIDA, "Só a folha APROVADA gera prévia de obrigações.", { motivo: "FOLHA_NAO_APROVADA", estado: folha.estado });
  const t = totaisDaFolha(itens);
  const propostas = [];
  for (const c of t.porColaborador) {
    const adiantado = beneficios.filter((b) => b.colaboradorId === c.colaboradorId && b.tipo === "ADIANTAMENTO" && b.competencia === folha.competencia && b.situacao !== "CANCELADO")
      .reduce((s, b) => s + b.valorCentavos, 0);
    const descontaAdiantamento = itens.some((i) => i.colaboradorId === c.colaboradorId && i.natureza === "DESCONTO" && /ADIANTAMENTO/.test(i.rubrica));
    const valor = c.liquidoCentavos - (descontaAdiantamento ? 0 : adiantado);
    propostas.push({ grupo: GRUPO_OBRIGACAO.LIQUIDO_COLABORADOR, colaboradorId: c.colaboradorId, favorecido: nomes[c.colaboradorId] ?? c.colaboradorId, valorCentavos: valor,
      chave: chaveDaObrigacaoDaFolha(folha.competencia, "LIQUIDO", c.colaboradorId), observacoes: adiantado && !descontaAdiantamento ? [`Abatido adiantamento já lançado de ${adiantado} centavos (a folha não o descontou).`] : [] });
  }
  const encargos = agruparPor(itens.filter((i) => i.natureza === "ENCARGO_PATRONAL"), (i) => i.rubrica);
  for (const [rubrica, lista] of Object.entries(encargos)) {
    propostas.push({ grupo: GRUPO_OBRIGACAO.ENCARGO_PATRONAL, favorecido: rubrica, valorCentavos: lista.reduce((s, i) => s + i.valorCentavos, 0), chave: chaveDaObrigacaoDaFolha(folha.competencia, "ENCARGO", rubrica), observacoes: [] });
  }
  const porChave = new Map(obrigacoesExistentes.filter((o) => o.chaveIdempotencia).map((o) => [o.chaveIdempotencia, o]));
  const vrvtLancados = beneficios.filter((b) => ["VR", "VT", "VA"].includes(b.tipo) && b.competencia === folha.competencia && b.obrigacaoId);
  const resultado = propostas.map((p) => {
    const existente = porChave.get(p.chave);
    if (existente) return { ...p, acao: existente.valorBaseCentavos === p.valorCentavos ? "JA_EXISTE" : "ATUALIZAR_POR_AJUSTE", obrigacaoId: existente.id, valorAtualCentavos: existente.valorBaseCentavos };
    const suspeita = obrigacoesExistentes.find((o) => !String(o.chaveIdempotencia ?? "").startsWith("colaboradores:") && o.competencia === folha.competencia && o.valorBaseCentavos === p.valorCentavos && normalizarNome(o.contraparteNome ?? o.descricao) .includes(normalizarNome(p.favorecido).split(" ")[0] ?? "#"));
    if (suspeita) return { ...p, acao: "POSSIVEL_DUPLICIDADE", obrigacaoId: suspeita.id };
    return { ...p, acao: p.valorCentavos > 0 ? "CRIAR" : "NADA_A_PAGAR" };
  });
  return {
    competencia: folha.competencia, folhaId: folha.id, versaoFolha: folha.versaoFolha, gravaNada: true,
    propostas: resultado,
    beneficiosJaLancados: vrvtLancados.map((b) => ({ beneficioId: b.id, tipo: b.tipo, colaboradorId: b.colaboradorId, obrigacaoId: b.obrigacaoId, valorCentavos: b.valorCentavos })),
    totais: { criarCentavos: resultado.filter((r) => r.acao === "CRIAR").reduce((s, r) => s + r.valorCentavos, 0), jaExistem: resultado.filter((r) => r.acao === "JA_EXISTE").length, possiveisDuplicidades: resultado.filter((r) => r.acao === "POSSIVEL_DUPLICIDADE").length },
  };
}
