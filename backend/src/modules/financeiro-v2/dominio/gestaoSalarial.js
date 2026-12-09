// COLABORADORES — FASE 3: GESTÃO SALARIAL CONTÍNUA (regras puras, sem banco).
//
//   * Vencimento: calculado por REGRA (parametrizada, com fonte e vigência), separado da data OPERACIONAL de pagamento. Padrões só
//     onde a LEI fixa o prazo (salário: 5º dia útil do mês seguinte; férias: 2 dias antes do início; rescisão: 10 dias do término).
//     Encargos, descontos a recolher e benefícios NUNCA herdam o vencimento do salário: sem regra própria → pendência.
//   * Provisão: o que cada colaborador está acumulando na competência. Cada componente diz se é CONFIRMADO (cadastro/informado),
//     ESTIMADO (calculado por regra cadastrada) ou DESCONHECIDO (falta dado/regra) — desconhecido nunca vira zero.
//   * Dinheiro só em centavos inteiros (BigInt nas multiplicações; arredondamento meio-para-cima só no fim).
import { CODIGO, falhar } from "./erros.js";
import { agruparPor, diasDaCompetencia, estimarEncargosPatronais, regrasEm, vigenteEm } from "./colaboradores.js";
import { diaDaSemana, somarDias, somarMeses } from "./tempo.js";

const enumerar = (...v) => Object.freeze(Object.fromEntries(v.map((x) => [x, x])));
const arred = (n, d) => { const q = n / d; return (n % d) * 2n >= d ? q + 1n : q; };
const DIAS_DO_MES_COMERCIAL = 30;
const PONTOS_BASE = 10000n;
const SEG_HORA = 3600n;
/** Rubrica da hora extra pelo percentual em pontos-base: 5000 → HORA_EXTRA_50; 5050 → HORA_EXTRA_50_50 (fração nunca colide). */
export function rubricaDeHoraExtra(percentualBp) {
  const s = String(percentualBp).padStart(3, "0");
  const [inteiro, fracao] = [s.slice(0, -2), s.slice(-2)];
  return `HORA_EXTRA_${inteiro}${fracao === "00" ? "" : `_${fracao}`}`;
}

export const STATUS_COMPONENTE = enumerar("CONFIRMADO", "ESTIMADO", "DESCONHECIDO");
export const NATUREZA_COMPONENTE = enumerar("PROVENTO", "DESCONTO", "ENCARGO_PATRONAL", "BENEFICIO", "INFORMATIVO");
export const SITUACAO_PROVISAO = enumerar("COMPLETA", "PARCIAL", "SEM_SALARIO", "SEM_VINCULO");
export const TIPO_EVENTO_COLABORADOR = enumerar("FERIAS", "AFASTAMENTO", "ATESTADO", "FALTA", "ATRASO", "QUEBRA_DE_CAIXA", "GRATIFICACAO", "BONIFICACAO", "OBSERVACAO");
/** Eventos que são VALOR (provento informado pela gestão) × eventos que são TEMPO (período, dias ou segundos). */
export const EVENTO_COM_VALOR = Object.freeze(["QUEBRA_DE_CAIXA", "GRATIFICACAO", "BONIFICACAO"]);
export const EVENTO_COM_PERIODO = Object.freeze(["FERIAS", "AFASTAMENTO", "ATESTADO", "FALTA"]);
export const MODO_VENCIMENTO = enumerar("DIA_UTIL", "DIA_FIXO", "ANTES_DO_EVENTO", "APOS_EVENTO");
export const AJUSTE_DIA_NAO_UTIL = enumerar("ANTECIPAR", "POSTERGAR");

// ── Calendário de dias úteis ─────────────────────────────────────────────────────────────────────────────────────────────

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher, calendário gregoriano). */
export function pascoa(ano) {
  const SECULO = 100; const a = ano % 19; const b = Math.trunc(ano / SECULO); const c = ano % SECULO; const d = Math.trunc(b / 4); const e = b % 4;
  const f = Math.trunc((b + 8) / 25); const g = Math.trunc((b - f + 1) / 3); const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.trunc(c / 4); const k = c % 4; const l = (32 + 2 * e + 2 * i - h - k) % 7; const m = Math.trunc((a + 11 * h + 22 * l) / 451);
  const mes = Math.trunc((h + l - 7 * m + 114) / 31); const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

/**
 * Feriados NACIONAIS de lei (Lei 662/1949, 6.802/1980, 10.607/2002, 14.759/2023 e a Sexta-feira da Paixão). Carnaval e Corpus Christi
 * NÃO são feriados nacionais (ponto facultativo): entram só se cadastrados como feriado local (regra FERIADO).
 */
export function feriadosNacionais(ano) {
  const fixos = [["01-01", "Confraternização Universal"], ["04-21", "Tiradentes"], ["05-01", "Dia do Trabalho"], ["09-07", "Independência"],
    ["10-12", "Nossa Senhora Aparecida"], ["11-02", "Finados"], ["11-15", "Proclamação da República"], ["12-25", "Natal"]];
  if (ano >= 2024) fixos.push(["11-20", "Dia Nacional de Zumbi e da Consciência Negra"]);
  return [...fixos.map(([md, nome]) => ({ data: `${ano}-${md}`, nome, abrangencia: "NACIONAL" })), { data: somarDias(pascoa(ano), -2), nome: "Sexta-feira da Paixão", abrangencia: "NACIONAL" }]
    .sort((x, y) => x.data.localeCompare(y.data));
}

/** Feriados cadastrados (regra FERIADO: parametros.datas = [{ data, nome, abrangencia }]) cuja vigência cobre a data. */
export function feriadosCadastrados(regras, inicio, fim) {
  const saida = [];
  for (const r of (regras ?? []).filter((x) => x.tipo === "FERIADO" && x.situacao !== "CANCELADA")) {
    for (const f of r.parametros?.datas ?? []) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(f.data)) || f.data < inicio || f.data > fim) continue;
      if (r.vigenciaInicio > f.data || (r.vigenciaFim && r.vigenciaFim < f.data)) continue;
      saida.push({ data: f.data, nome: String(f.nome ?? "Feriado"), abrangencia: f.abrangencia ?? "LOCAL", regraId: r.id ?? null, fonte: r.fonte ?? null });
    }
  }
  return saida;
}

function calendarioDeFeriados(regras, inicio, fim) {
  const anos = [];
  for (let a = Number(inicio.slice(0, 4)); a <= Number(fim.slice(0, 4)); a += 1) anos.push(a);
  const todos = [...anos.flatMap(feriadosNacionais), ...feriadosCadastrados(regras, inicio, fim)].filter((f) => f.data >= inicio && f.data <= fim);
  return { datas: new Set(todos.map((f) => f.data)), lista: todos };
}

/** Dia útil para pagamento de salário: segunda a sexta e, por padrão, SÁBADO (Instrução Normativa MTb 1/1989); nunca domingo/feriado. */
export function ehDiaUtil(data, { sabadoUtil = true, feriados = new Set() } = {}) {
  const ds = diaDaSemana(data);
  if (ds === 0) return false;
  if (ds === 6 && !sabadoUtil) return false;
  return !feriados.has(data);
}

/** N-ésimo dia útil de um mês. */
export function enesimoDiaUtil(competencia, n, opcoes) {
  if (!Number.isInteger(n) || n < 1 || n > 23) falhar(CODIGO.ENTRADA_INVALIDA, "Dia útil entre 1 e 23.", { campo: "n" });
  let d = `${competencia}-01`; let conta = 0; const pulados = [];
  for (let i = 0; i < 40; i += 1) {
    if (ehDiaUtil(d, opcoes)) { conta += 1; if (conta === n) return { data: d, pulados }; } else pulados.push(d);
    d = somarDias(d, 1);
  }
  falhar(CODIGO.ERRO_INTERNO ?? CODIGO.OPERACAO_INVALIDA, "Dia útil não encontrado.");
}

export function ajustarDiaUtil(data, ajuste, opcoes) {
  let d = data; const passo = ajuste === AJUSTE_DIA_NAO_UTIL.POSTERGAR ? 1 : -1;
  for (let i = 0; i < 15 && !ehDiaUtil(d, opcoes); i += 1) d = somarDias(d, passo);
  return d;
}

/** Recua N dias úteis (data operacional anterior ao vencimento legal). */
export function recuarDiasUteis(data, n, opcoes) {
  let d = data;
  for (let i = 0; i < n; i += 1) { d = somarDias(d, -1); while (!ehDiaUtil(d, opcoes)) d = somarDias(d, -1); }
  return d;
}

// ── Regras de vencimento ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Padrões de LEI (sobrescrevíveis por regra VENCIMENTO cadastrada para o mesmo código). Nada além disso tem padrão. */
export const VENCIMENTO_PADRAO_DE_LEI = Object.freeze({
  SALARIO: Object.freeze({ codigo: "SALARIO", modo: "DIA_UTIL", n: 5, sabadoUtil: true, antecedenciaOperacionalDiasUteis: 0, fonte: Object.freeze({ tipo: "LEI", referencia: "CLT art. 459 §1º — até o 5º dia útil do mês subsequente ao vencido; sábado conta como dia útil (IN MTb 1/1989)" }) }),
  FERIAS: Object.freeze({ codigo: "FERIAS", modo: "ANTES_DO_EVENTO", dias: 2, ajuste: "ANTECIPAR", sabadoUtil: true, antecedenciaOperacionalDiasUteis: 0, fonte: Object.freeze({ tipo: "LEI", referencia: "CLT art. 145 — pagamento até 2 dias antes do início das férias" }) }),
  RESCISAO: Object.freeze({ codigo: "RESCISAO", modo: "APOS_EVENTO", dias: 10, ajuste: "ANTECIPAR", sabadoUtil: true, antecedenciaOperacionalDiasUteis: 0, fonte: Object.freeze({ tipo: "LEI", referencia: "CLT art. 477 §6º — até 10 dias contados do término do contrato" }) }),
});

/** Valida os parâmetros de uma regra VENCIMENTO (chamado pela validação de regras). */
export function validarParametrosDeVencimento(p) {
  if (!/^[A-Z][A-Z0-9_]{1,39}$/.test(String(p?.codigo ?? ""))) falhar(CODIGO.ENTRADA_INVALIDA, "Código do vencimento (ex.: SALARIO, FGTS, INSS, IRRF, CONTRIBUICAO_NEGOCIAL).", { campo: "codigo" });
  if (!MODO_VENCIMENTO[p.modo]) falhar(CODIGO.ENTRADA_INVALIDA, "Modo: DIA_UTIL, DIA_FIXO, ANTES_DO_EVENTO ou APOS_EVENTO.", { campo: "modo" });
  if (p.modo === "DIA_UTIL" && (!Number.isInteger(p.n) || p.n < 1 || p.n > 23)) falhar(CODIGO.ENTRADA_INVALIDA, "Informe o n-ésimo dia útil (1 a 23).", { campo: "n" });
  if (p.modo === "DIA_FIXO" && (!Number.isInteger(p.dia) || p.dia < 1 || p.dia > 31)) falhar(CODIGO.ENTRADA_INVALIDA, "Informe o dia do mês (1 a 31).", { campo: "dia" });
  if (["ANTES_DO_EVENTO", "APOS_EVENTO"].includes(p.modo) && (!Number.isInteger(p.dias) || p.dias < 0 || p.dias > 60)) falhar(CODIGO.ENTRADA_INVALIDA, "Informe os dias em relação ao evento (0 a 60).", { campo: "dias" });
  if (p.modo !== "DIA_UTIL" && !AJUSTE_DIA_NAO_UTIL[p.ajuste]) falhar(CODIGO.ENTRADA_INVALIDA, "Se cair em dia não útil: ANTECIPAR ou POSTERGAR.", { campo: "ajuste" });
  if (typeof p.sabadoUtil !== "boolean") falhar(CODIGO.ENTRADA_INVALIDA, "Informe se o sábado conta como dia útil.", { campo: "sabadoUtil" });
  if (p.antecedenciaOperacionalDiasUteis != null && (!Number.isInteger(p.antecedenciaOperacionalDiasUteis) || p.antecedenciaOperacionalDiasUteis < 0 || p.antecedenciaOperacionalDiasUteis > 10)) falhar(CODIGO.ENTRADA_INVALIDA, "Antecedência operacional entre 0 e 10 dias úteis.", { campo: "antecedenciaOperacionalDiasUteis" });
  return p;
}

/** Regra VENCIMENTO vigente para o código na data de referência; sem regra, o padrão de lei (quando existe). */
export function regraDeVencimento(regras, codigo, dataReferencia) {
  const cadastradas = (regras ?? []).filter((r) => r.tipo === "VENCIMENTO" && r.parametros?.codigo === codigo);
  const r = vigenteEm(cadastradas, dataReferencia);
  if (r) return { ...r.parametros, fonte: r.fonte, regraId: r.id ?? null, padrao: false };
  const p = VENCIMENTO_PADRAO_DE_LEI[codigo];
  return p ? { ...p, regraId: null, padrao: true } : null;
}

/**
 * Vencimento LEGAL e data OPERACIONAL. `competencia` = mês trabalhado (o pagamento é no mês seguinte); `dataDoEvento` = início das
 * férias ou término do contrato (modos relativos). Sem regra (nem padrão de lei) → { pendente: "SEM_REGRA_DE_VENCIMENTO" }.
 */
export function vencimento({ competencia, codigo = "SALARIO", regras = [], dataDoEvento = null }) {
  diasDaCompetencia(competencia);
  const mesPagamento = somarMeses(`${competencia}-01`, 1).slice(0, 7);
  const r = regraDeVencimento(regras, codigo, `${mesPagamento}-01`);
  if (!r) return { codigo, competencia, pendente: "SEM_REGRA_DE_VENCIMENTO", vencimentoLegal: null, dataOperacional: null };
  const ini = `${Number(competencia.slice(0, 4)) - 1}-01-01`; const fim = `${Number(competencia.slice(0, 4)) + 1}-12-31`;
  const { datas, lista } = calendarioDeFeriados(regras, ini, fim);
  const opcoes = { sabadoUtil: r.sabadoUtil !== false, feriados: datas };
  let legal; let memoria;
  if (r.modo === "DIA_UTIL") {
    const x = enesimoDiaUtil(mesPagamento, r.n, opcoes);
    legal = x.data;
    const pulados = x.pulados.map((d) => { const f = lista.find((y) => y.data === d); return f ? `${d} (${f.nome})` : `${d} (${diaDaSemana(d) === 0 ? "domingo" : "sábado"})`; });
    memoria = `${r.n}º dia útil de ${mesPagamento}${r.sabadoUtil !== false ? ", sábado conta" : ", sábado não conta"}${pulados.length ? `; não úteis: ${pulados.join(", ")}` : ""}`;
  } else if (r.modo === "DIA_FIXO") {
    const ultimo = Number(diasDaCompetencia(mesPagamento).at(-1).slice(8));
    const base = `${mesPagamento}-${String(Math.min(r.dia, ultimo)).padStart(2, "0")}`;
    legal = ajustarDiaUtil(base, r.ajuste, opcoes);
    memoria = `dia ${r.dia} de ${mesPagamento}${legal !== base ? ` → ${legal} (${r.ajuste === "POSTERGAR" ? "posterga" : "antecipa"} por dia não útil)` : ""}`;
  } else {
    if (!dataDoEvento) return { codigo, competencia, pendente: "SEM_DATA_DO_EVENTO", vencimentoLegal: null, dataOperacional: null };
    const base = somarDias(dataDoEvento, r.modo === "ANTES_DO_EVENTO" ? -r.dias : r.dias);
    legal = ajustarDiaUtil(base, r.ajuste, opcoes);
    memoria = `${r.dias} dia(s) ${r.modo === "ANTES_DO_EVENTO" ? "antes" : "depois"} de ${dataDoEvento}${legal !== base ? ` → ${legal} (dia não útil)` : ""}`;
  }
  const ant = r.antecedenciaOperacionalDiasUteis ?? 0;
  const operacional = ant ? recuarDiasUteis(legal, ant, opcoes) : legal;
  return {
    codigo, competencia, vencimentoLegal: legal, dataOperacional: operacional, pendente: null,
    regra: { padraoDeLei: r.padrao, regraId: r.regraId, fonte: r.fonte, modo: r.modo, n: r.n ?? null, dia: r.dia ?? null, dias: r.dias ?? null, sabadoUtil: r.sabadoUtil !== false, antecedenciaOperacionalDiasUteis: ant },
    memoria: ant ? `${memoria}; pagamento operacional ${ant} dia(s) útil(eis) antes: ${operacional}` : memoria,
  };
}

// ── Provisão por colaborador ─────────────────────────────────────────────────────────────────────────────────────────────

const dentro = (d, ini, fim) => d >= ini && (!fim || d <= fim);
const diasDoEvento = (ev, dias) => dias.filter((d) => dentro(d, ev.inicio, ev.fim ?? ev.inicio));

/**
 * Dias COMERCIAIS do mês (mês de 30 dias, CLT): conta os dias de calendário 1..30 no período; o dia 31 não conta; vínculo que cobre o
 * mês INTEIRO soma 30 mesmo em fevereiro (os dias que faltam vão para o último dia do mês). Devolve a lista de dias contados (com
 * repetição do último dia em fevereiro), para que cada dia use o contrato vigente naquele dia.
 */
export function diasComerciais(competencia, periodo) {
  const dias = diasDaCompetencia(competencia);
  const no = dias.filter((d) => periodo(d));
  const contados = no.filter((d) => Number(d.slice(8)) <= DIAS_DO_MES_COMERCIAL);
  if (no.length === dias.length && dias.length < DIAS_DO_MES_COMERCIAL) for (let i = dias.length; i < DIAS_DO_MES_COMERCIAL; i += 1) contados.push(dias.at(-1));
  return contados;
}

/** Valor de N dias pelo salário vigente em cada dia (salário ÷ divisor por dia — 30 no mês comercial; arredondado só no total). */
function valorDosDias(dias, contratos, divisor = DIAS_DO_MES_COMERCIAL) {
  let num = 0n; const semContrato = []; const horista = [];
  for (const d of dias) {
    const k = vigenteEm(contratos, d);
    if (!k?.salarioBaseCentavos) { semContrato.push(d); continue; }
    if ((k.tipoSalario ?? "MENSAL") !== "MENSAL") { horista.push(d); continue; }
    num += BigInt(k.salarioBaseCentavos);
  }
  return { centavos: Number(arred(num, BigInt(divisor))), semContrato, horista };
}

/**
 * 08/12 — DIVISOR INDIVIDUAL: a carga mensal do CONTRATO de cada pessoa (ex.: 220, 180, 150…). Só sem ela vale a regra DIVISOR_HORAS
 * cadastrada (com fonte) — e a memória diz qual foi usada. Sem nenhuma das duas: pendente (nunca um divisor presumido).
 */
export function divisorDoContrato(k, rs) {
  const c = k?.cargaMensalHoras;
  if (Number.isInteger(c) && c >= 1 && c <= 400) return { div: c, fonte: "carga mensal do contrato" };
  const r = rs?.DIVISOR_HORAS?.parametros?.divisor;
  return r ? { div: r, fonte: `regra ${rs.DIVISOR_HORAS.fonte?.referencia ?? "?"} (contrato sem carga mensal)` } : null;
}
/** Dia de descanso ou feriado: escala de folga (previsto 0) ou data na regra FERIADO vigente. */
const ehFeriado = (regras, dia) => regrasEm(regras, dia).FERIADO?.parametros?.datas?.some((f) => f.data === dia) === true;

/** Componentes das horas variáveis do ponto (PONTO_EXTERNO preferido; MARCACOES pelo detalhe diário). */
function variaveisDoPonto({ consolidados, contratos, regras, ultimoDia }) {
  const externo = consolidados.find((x) => x.origem === "PONTO_EXTERNO");
  const marc = consolidados.find((x) => x.origem === "MARCACOES");
  const fonte = externo ?? marc;
  if (!fonte) return [{ codigo: "HORAS_VARIAVEIS", natureza: "PROVENTO", valorCentavos: null, status: "DESCONHECIDO", origem: null, motivo: "SEM_PONTO_IMPORTADO", memoria: "Sem marcações nem totais do ponto na competência: horas extras e adicional noturno ainda não apurados." }];
  const rs = regrasEm(regras, ultimoDia);
  const k = vigenteEm(contratos, ultimoDia);
  const t = fonte.totais ?? {};
  const out = [];
  const dv = divisorDoContrato(k, rs);
  const div = dv?.div;
  const semBase = !k?.salarioBaseCentavos ? "SEM_CONTRATO_VIGENTE" : !div ? "SEM_DIVISOR_DE_HORAS" : null;
  const valorHoras = (seg, fatorBp) => Number(arred(BigInt(k.salarioBaseCentavos) * BigInt(seg) * BigInt(fatorBp), BigInt(div) * SEG_HORA * PONTOS_BASE));
  const horasTxt = (seg) => `${Math.trunc(seg / 3600)}h${String(Math.trunc((seg % 3600) / 60)).padStart(2, "0")}min`;
  // Horas extras: por percentual quando o ponto discrimina; pelas faixas da regra quando vêm das marcações.
  const extras = Array.isArray(t.extras) && t.extras.length ? t.extras : null;
  if (extras) {
    for (const e of extras) {
      const codigo = e.percentualBp == null ? "HORA_EXTRA" : rubricaDeHoraExtra(e.percentualBp);
      if (e.percentualBp == null) { out.push({ codigo, natureza: "PROVENTO", valorCentavos: null, status: "DESCONHECIDO", origem: fonte.origem, segundos: e.segundos, motivo: "PERCENTUAL_NAO_INFORMADO", memoria: `${horasTxt(e.segundos)} sem percentual informado pelo ponto.` }); continue; }
      if (semBase) { out.push({ codigo, natureza: "PROVENTO", valorCentavos: null, status: "DESCONHECIDO", origem: fonte.origem, segundos: e.segundos, motivo: semBase }); continue; }
      out.push({ codigo, natureza: "PROVENTO", valorCentavos: valorHoras(e.segundos, 10000 + e.percentualBp), status: "ESTIMADO", origem: fonte.origem, segundos: e.segundos, percentualBp: e.percentualBp,
        memoria: `salário ÷ ${div}h (${dv.fonte}) × ${horasTxt(e.segundos)} × (1 + ${e.percentualBp}/10000)` });
    }
  } else if (t.extrasSeg) {
    const he = rs.HORA_EXTRA;
    if (semBase || !he) out.push({ codigo: "HORA_EXTRA", natureza: "PROVENTO", valorCentavos: null, status: "DESCONHECIDO", origem: fonte.origem, segundos: t.extrasSeg, motivo: semBase ?? "SEM_REGRA_HORA_EXTRA" });
    else {
      // Faixas por dia (a regra diz até quantos minutos por dia vale cada percentual). 08/12: extras em FOLGA (previsto 0) ou FERIADO
      // vão para o percentual de descanso/feriado da regra (percentualDescansoBp, ex.: 100%) — sem ele, ficam PENDENTES. Trabalho DENTRO
      // da jornada num feriado não é valorado aqui: fica "a conferir" (critério do feriado/plantão ainda em confirmação).
      const porPercentual = new Map();
      let descansoSemRegra = 0; let feriadoNaJornada = 0;
      for (const d of fonte.detalhe ?? []) {
        let resto = d.extrasSeg ?? 0;
        const feriado = ehFeriado(regras, d.dia);
        if (feriado && d.previstaMin > 0) feriadoNaJornada += Math.min(d.trabalhadosSeg ?? 0, d.previstaMin * 60);
        if (resto > 0 && (feriado || d.previstaMin === 0)) {
          const bp = he.parametros.percentualDescansoBp;
          if (Number.isInteger(bp)) porPercentual.set(bp, (porPercentual.get(bp) ?? 0) + resto); else descansoSemRegra += resto;
          continue;
        }
        for (const f of he.parametros.faixas) {
          if (resto <= 0) break;
          const s = f.ateMinutos == null ? resto : Math.min(resto, f.ateMinutos * 60);
          porPercentual.set(f.percentualBp, (porPercentual.get(f.percentualBp) ?? 0) + s); resto -= s;
        }
      }
      for (const [bp, seg] of [...porPercentual.entries()].sort((a, b) => a[0] - b[0])) {
        out.push({ codigo: rubricaDeHoraExtra(bp), natureza: "PROVENTO", valorCentavos: valorHoras(seg, 10000 + bp), status: "ESTIMADO", origem: fonte.origem, segundos: seg, percentualBp: bp,
          memoria: `salário ÷ ${div}h (${dv.fonte}) × ${horasTxt(seg)} × (1 + ${bp}/10000) — regra ${he.fonte?.referencia ?? "?"}` });
      }
      if (descansoSemRegra) out.push({ codigo: "HORA_EXTRA_DESCANSO_FERIADO", natureza: "PROVENTO", valorCentavos: null, status: "DESCONHECIDO", origem: fonte.origem, segundos: descansoSemRegra, motivo: "SEM_PERCENTUAL_DE_DESCANSO_FERIADO", memoria: `${horasTxt(descansoSemRegra)} em folga/feriado: o percentual (ex.: 100%) depende da regra cadastrada.` });
      if (feriadoNaJornada) out.push({ codigo: "TRABALHO_EM_FERIADO", natureza: "PROVENTO", valorCentavos: null, status: "DESCONHECIDO", origem: fonte.origem, segundos: feriadoNaJornada, motivo: "FERIADO_A_CONFERIR", memoria: `${horasTxt(feriadoNaJornada)} dentro da jornada em feriado: critério (folga compensatória × pagamento em dobro, plantão que atravessa o feriado) a conferir.` });
    }
  }
  // Adicional noturno: horas REDUZIDAS × percentual da regra.
  const red = t.noturnosReduzidosSeg;
  if (red) {
    const an = rs.ADICIONAL_NOTURNO;
    if (semBase || !an) out.push({ codigo: "ADICIONAL_NOTURNO", natureza: "PROVENTO", valorCentavos: null, status: "DESCONHECIDO", origem: fonte.origem, segundos: red, segundosRelogio: t.noturnosRelogioSeg ?? null, motivo: semBase ?? "SEM_REGRA_ADICIONAL_NOTURNO" });
    else out.push({ codigo: "ADICIONAL_NOTURNO", natureza: "PROVENTO", valorCentavos: valorHoras(red, an.parametros.percentualBp), status: "ESTIMADO", origem: fonte.origem, segundos: red, segundosRelogio: t.noturnosRelogioSeg ?? null, percentualBp: an.parametros.percentualBp,
      memoria: `salário ÷ ${div}h (${dv.fonte}) × ${horasTxt(red)} reduzidas × ${an.parametros.percentualBp}/10000 — regra ${an.fonte?.referencia ?? "?"}` });
  }
  if (out.some((c) => c.natureza === "PROVENTO" && c.codigo !== "HORAS_VARIAVEIS")) {
    out.push({ codigo: "DSR_SOBRE_VARIAVEIS", natureza: "PROVENTO", valorCentavos: null, status: "DESCONHECIDO", origem: null, motivo: "REFLEXO_DEPENDE_DA_REGRA_DE_DSR", memoria: "Reflexo do DSR sobre horas extras e adicional noturno: depende da regra da convenção (não presumida)." });
  }
  return out;
}

/**
 * Provisão de UM colaborador na competência. `hoje` define o acumulado até agora. `folhaOficial` (opcional): totais oficiais do
 * colaborador (proventos/descontos/líquido) para comparar. Nada aqui grava; a aplicação persiste o resultado.
 */
export function provisaoDoColaborador({ competencia, hoje, colaborador, contratos = [], eventos = [], beneficios = [], consolidados = [], regras = [], folhaOficial = null }) {
  const dias = diasDaCompetencia(competencia);
  const [primeiro, ultimo] = [dias[0], dias.at(-1)];
  const admissao = colaborador.admissao ?? null; const desligamento = colaborador.desligamento ?? null;
  const vinculado = (d) => (!admissao || d >= admissao) && (!desligamento || d <= desligamento);
  if (!dias.some(vinculado)) return { colaboradorId: colaborador.id, competencia, situacao: SITUACAO_PROVISAO.SEM_VINCULO, componentes: [], brutoPrevistoCentavos: 0, descontosConhecidosCentavos: 0, liquidoPrevistoCentavos: 0, desconhecidos: [], acumuladoAteHojeCentavos: 0 };
  // Proporcionalidade: regra PROPORCIONALIDADE (mês comercial de 30 dias ou dias corridos do mês) — o padrão é configurável, não universal.
  const met = metodoDeProporcionalidade(regras, ultimo);
  const corridos = met.metodo === "DIAS_CORRIDOS";
  const diasDe = (periodo) => (corridos ? dias.filter(periodo) : diasComerciais(competencia, periodo));
  const div = corridos ? dias.length : DIAS_DO_MES_COMERCIAL;
  const valorDe = (ds) => valorDosDias(ds, contratos, div);
  const ativos = eventos.filter((e) => e.situacao !== "CANCELADO" && e.colaboradorId === colaborador.id);
  const evComp = ativos.filter((e) => (e.competencia === competencia) || (e.inicio && e.inicio <= ultimo && (e.fim ?? e.inicio) >= primeiro));
  const ferias = evComp.filter((e) => e.tipo === "FERIAS");
  const afast = evComp.filter((e) => e.tipo === "AFASTAMENTO");
  const fora = new Set([...ferias, ...afast].flatMap((e) => diasDoEvento(e, dias)));
  const comps = [];

  // 1) Salário dos dias trabalháveis (fora férias/afastamento), mês comercial de 30 dias.
  const periodoSalario = (d) => vinculado(d) && !fora.has(d);
  const diasSalario = diasDe(periodoSalario);
  const sal = valorDe(diasSalario);
  const memoriaSal = `${diasSalario.length} dia(s) × salário vigente ÷ ${div} (${corridos ? "dias corridos do mês" : "mês comercial de 30 dias"}${met.padrao ? ", padrão configurável" : `, regra ${met.fonte?.referencia ?? ""}`})${fora.size ? ` (fora ${fora.size} dia(s) de férias/afastamento)` : ""}${admissao && admissao > primeiro ? `; admissão ${admissao}` : ""}${desligamento && desligamento < ultimo ? `; desligamento ${desligamento}` : ""}`;
  if (sal.semContrato.length === diasSalario.length && diasSalario.length) comps.push({ codigo: "SALARIO", natureza: "PROVENTO", valorCentavos: null, status: "DESCONHECIDO", origem: "CONTRATO", motivo: "SEM_SALARIO_CONTRATUAL", memoria: "Salário contratual não cadastrado (ou não confirmado)." });
  else if (sal.horista.length) comps.push({ codigo: "SALARIO", natureza: "PROVENTO", valorCentavos: null, status: "DESCONHECIDO", origem: "CONTRATO", motivo: "SALARIO_NAO_MENSAL", memoria: "Salário por hora/dia: depende das horas apuradas." });
  else {
    comps.push({ codigo: "SALARIO", natureza: "PROVENTO", valorCentavos: sal.centavos, status: "CONFIRMADO", origem: "CONTRATO", dias: diasSalario.length, memoria: memoriaSal });
    if (sal.semContrato.length) comps.push({ codigo: "SALARIO_DIAS_SEM_CONTRATO", natureza: "PROVENTO", valorCentavos: null, status: "DESCONHECIDO", origem: "CONTRATO", motivo: "DIAS_SEM_CONTRATO", memoria: `${sal.semContrato.length} dia(s) sem contrato vigente.` });
  }
  // 2) Afastamento: quem paga depende do tipo (empresa até 15 dias, depois INSS) — não se presume.
  for (const e of afast) comps.push({ codigo: "AFASTAMENTO", natureza: "PROVENTO", valorCentavos: null, status: "DESCONHECIDO", origem: "EVENTO", motivo: "AFASTAMENTO_DEPENDE_DO_TIPO", memoria: `Afastamento ${e.inicio} a ${e.fim ?? e.inicio}: remuneração conforme o tipo (DP).`, eventoId: e.id ?? null });
  // 3) Férias: pagas à parte (outro vencimento); estimativa informativa = salário dos dias × 4/3 (1/3 constitucional).
  for (const e of ferias) {
    const dFer = diasDe((d) => vinculado(d) && dentro(d, e.inicio, e.fim ?? e.inicio));
    const v = valorDe(dFer);
    comps.push({ codigo: "FERIAS", natureza: "INFORMATIVO", valorCentavos: v.semContrato.length || v.horista.length ? null : Number(arred(BigInt(v.centavos) * 4n, 3n)), status: v.semContrato.length || v.horista.length ? "DESCONHECIDO" : "ESTIMADO", origem: "EVENTO",
      memoria: `Férias ${e.inicio} a ${e.fim ?? e.inicio} nesta competência (${dFer.length} dia(s) × salário ÷ ${div} × 4/3); pagas até 2 dias antes do início — fora do vencimento do salário.`, eventoId: e.id ?? null, inicio: e.inicio });
  }
  // 4) Faltas e atrasos informados.
  const faltas = evComp.filter((e) => e.tipo === "FALTA");
  const diasFalta = [...new Set(faltas.flatMap((e) => diasDoEvento(e, dias)))].filter(vinculado);
  if (diasFalta.length) {
    const v = valorDe(diasFalta);
    comps.push({ codigo: "FALTAS", natureza: "DESCONTO", valorCentavos: v.semContrato.length || v.horista.length ? null : v.centavos, status: v.semContrato.length ? "DESCONHECIDO" : "ESTIMADO", origem: "EVENTO", dias: diasFalta.length, memoria: `${diasFalta.length} falta(s) × salário ÷ ${div}` });
    comps.push({ codigo: "DSR_SOBRE_FALTAS", natureza: "DESCONTO", valorCentavos: null, status: "DESCONHECIDO", origem: null, motivo: "REFLEXO_DEPENDE_DA_REGRA_DE_DSR", memoria: "Perda do DSR pelas faltas: depende da regra (não presumida)." });
  }
  const atrasoSeg = evComp.filter((e) => e.tipo === "ATRASO").reduce((s, e) => s + (e.segundos ?? 0), 0);
  if (atrasoSeg) {
    const k = vigenteEm(contratos, ultimo); const div = divisorDoContrato(k, regrasEm(regras, ultimo))?.div;
    comps.push(div && k?.salarioBaseCentavos ? { codigo: "ATRASOS", natureza: "DESCONTO", valorCentavos: Number(arred(BigInt(k.salarioBaseCentavos) * BigInt(atrasoSeg), BigInt(div) * SEG_HORA)), status: "ESTIMADO", origem: "EVENTO", segundos: atrasoSeg, memoria: `salário ÷ ${div}h × ${atrasoSeg}s` }
      : { codigo: "ATRASOS", natureza: "DESCONTO", valorCentavos: null, status: "DESCONHECIDO", origem: "EVENTO", segundos: atrasoSeg, motivo: div ? "SEM_CONTRATO_VIGENTE" : "SEM_DIVISOR_DE_HORAS" });
  }
  // 5) Horas variáveis do ponto.
  comps.push(...variaveisDoPonto({ consolidados: consolidados.filter((x) => x.colaboradorId === colaborador.id && x.competencia === competencia), contratos, regras, ultimoDia: ultimo }));
  // 6) Proventos informados pela gestão (quebra de caixa, gratificação, bonificação).
  for (const e of evComp.filter((x) => EVENTO_COM_VALOR.includes(x.tipo))) comps.push({ codigo: e.tipo, natureza: "PROVENTO", valorCentavos: e.valorCentavos ?? null, status: e.valorCentavos == null ? "DESCONHECIDO" : "CONFIRMADO", origem: "EVENTO", memoria: e.descricao ?? null, eventoId: e.id ?? null, data: e.inicio ?? null });
  // 7) Benefícios e adiantamentos.
  for (const b of beneficios.filter((x) => x.colaboradorId === colaborador.id && x.competencia === competencia && x.situacao !== "CANCELADO")) {
    if (b.tipo === "ADIANTAMENTO") comps.push({ codigo: "ADIANTAMENTO", natureza: "DESCONTO", valorCentavos: b.valorCentavos, status: "CONFIRMADO", origem: "BENEFICIO", beneficioId: b.id ?? null, obrigacaoId: b.obrigacaoId ?? null, memoria: "Adiantamento já lançado: abatido do líquido." });
    else comps.push({ codigo: b.tipo, natureza: "BENEFICIO", valorCentavos: b.valorCentavos, status: "CONFIRMADO", origem: "BENEFICIO", beneficioId: b.id ?? null, obrigacaoId: b.obrigacaoId ?? null, memoria: "Benefício: conta a pagar própria (não entra no líquido do salário)." });
  }
  // 8) Descontos legais do empregado: não presumidos.
  comps.push({ codigo: "INSS_IRRF_EMPREGADO", natureza: "DESCONTO", valorCentavos: null, status: "DESCONHECIDO", origem: null, motivo: "DESCONTOS_LEGAIS_CALCULADOS_PELO_DP", memoria: "INSS e IRRF do empregado: calculados pelo DP na folha oficial (o sistema não presume tabela)." });

  const conhecido = (c) => c.valorCentavos != null;
  const soma = (nat) => comps.filter((c) => c.natureza === nat && conhecido(c)).reduce((s, c) => s + c.valorCentavos, 0);
  const bruto = soma("PROVENTO"); const descontos = soma("DESCONTO");
  // 9) Encargos patronais estimados sobre o bruto conhecido (só com regra ENCARGO_PATRONAL cadastrada).
  const encargos = estimarEncargosPatronais(bruto, regras, ultimo);
  if (encargos.length) for (const e of encargos) comps.push({ codigo: e.rubrica, natureza: "ENCARGO_PATRONAL", valorCentavos: e.valorCentavos, status: "ESTIMADO", origem: "REGRA", memoria: "Sobre o bruto conhecido (custo da empresa, não desconto)." });
  else comps.push({ codigo: "ENCARGOS_PATRONAIS", natureza: "ENCARGO_PATRONAL", valorCentavos: null, status: "DESCONHECIDO", origem: null, motivo: "SEM_REGRA_DE_ENCARGO" });

  const desconhecidos = comps.filter((c) => !conhecido(c) && c.natureza !== "INFORMATIVO" && c.natureza !== "ENCARGO_PATRONAL").map((c) => c.codigo);
  const salario = comps.find((c) => c.codigo === "SALARIO");
  // A situação fala do BRUTO (o que o colaborador está ganhando); o líquido tem marca própria, porque INSS/IRRF do empregado só
  // existem na folha oficial — senão "parcial" valeria para todos, sempre, e deixaria de avisar alguma coisa.
  const brutoDesconhecido = comps.filter((c) => !conhecido(c) && c.natureza === "PROVENTO").map((c) => c.codigo);
  const situacao = !conhecido(salario) ? SITUACAO_PROVISAO.SEM_SALARIO : brutoDesconhecido.length ? SITUACAO_PROVISAO.PARCIAL : SITUACAO_PROVISAO.COMPLETA;

  // 10) Acumulado até hoje: salário dos dias já decorridos + variáveis e eventos já ocorridos (o ponto só traz o que já aconteceu).
  let acumulado = 0;
  if (hoje >= ultimo) acumulado = bruto;
  else if (hoje >= primeiro) {
    const ate = valorDe(diasDe((d) => periodoSalario(d) && d <= hoje));
    acumulado = (conhecido(salario) ? ate.centavos : 0)
      + comps.filter((c) => c.natureza === "PROVENTO" && conhecido(c) && c.codigo !== "SALARIO" && (c.data == null || c.data <= hoje)).reduce((s, c) => s + c.valorCentavos, 0);
  }
  const encargosConhecidos = comps.filter((c) => c.natureza === "ENCARGO_PATRONAL" && conhecido(c)).reduce((s, c) => s + c.valorCentavos, 0);
  return {
    colaboradorId: colaborador.id, competencia, situacao, componentes: comps,
    brutoPrevistoCentavos: bruto, descontosConhecidosCentavos: descontos, liquidoPrevistoCentavos: bruto - descontos,
    encargosEstimadosCentavos: encargosConhecidos, beneficiosCentavos: soma("BENEFICIO"),
    adicionaisEstimadosCentavos: comps.filter((c) => c.natureza === "PROVENTO" && conhecido(c) && /^(HORA_EXTRA|ADICIONAL_NOTURNO)/.test(c.codigo)).reduce((s, c) => s + c.valorCentavos, 0),
    desconhecidos, brutoDesconhecido, liquidoParcial: comps.some((c) => !conhecido(c) && c.natureza === "DESCONTO") || brutoDesconhecido.length > 0, acumuladoAteHojeCentavos: acumulado,
    oficial: folhaOficial ? { proventosCentavos: folhaOficial.proventosCentavos, descontosCentavos: folhaOficial.descontosCentavos, liquidoCentavos: folhaOficial.liquidoCentavos, encargosCentavos: folhaOficial.encargosCentavos, diferencaLiquidoCentavos: folhaOficial.liquidoCentavos - (bruto - descontos) } : null,
  };
}

/** Impressão estável da provisão (a rotina só grava versão nova quando algo mudou). */
export function impressaoDaProvisao(p) {
  return JSON.stringify([p.situacao, p.brutoPrevistoCentavos, p.descontosConhecidosCentavos, p.liquidoPrevistoCentavos, p.encargosEstimadosCentavos, p.desconhecidos,
    p.componentes.map((c) => [c.codigo, c.natureza, c.valorCentavos, c.status, c.segundos ?? null]), p.oficial?.liquidoCentavos ?? null, p.vencimento?.vencimentoLegal ?? null, p.empregador?.cnpj ?? null, p.lotacao?.unidadeLotacaoId ?? null]);
}

// ── Empresa empregadora ──────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Empresa empregadora a exibir: a CONFIRMADA (documento individual) vigente; senão, PENDENTE com todas as informadas pelas fontes
 * (nunca escolhe uma no lugar da outra). Divergência = mais de um CNPJ informado sem confirmação.
 */
export function empregadorDe(vinculos, data) {
  const ativos = (vinculos ?? []).filter((v) => v.situacao !== "DESCARTADO" && (!v.vigenciaInicio || v.vigenciaInicio <= data) && (!v.vigenciaFim || v.vigenciaFim >= data));
  const confirmado = ativos.filter((v) => v.situacao === "CONFIRMADO").sort((a, b) => String(b.vigenciaInicio ?? "").localeCompare(String(a.vigenciaInicio ?? "")))[0];
  const informados = Object.values(agruparPor(ativos.filter((v) => v.situacao === "INFORMADO"), (v) => v.cnpj)).map((g) => ({ cnpj: g[0].cnpj, nome: g[0].nome, fontes: g.map((v) => v.fonte) }));
  if (confirmado) return { situacao: "CONFIRMADO", cnpj: confirmado.cnpj, nome: confirmado.nome, fonte: confirmado.fonte, documento: confirmado.documentoReferencia ?? null, informados, divergente: informados.some((i) => i.cnpj !== confirmado.cnpj) };
  if (!informados.length) return { situacao: "NAO_INFORMADO", cnpj: null, nome: null, informados: [], divergente: false };
  return { situacao: "PENDENTE_CONFIRMACAO", cnpj: informados.length === 1 ? informados[0].cnpj : null, nome: informados.length === 1 ? informados[0].nome : null, informados, divergente: informados.length > 1 };
}

// ── Status financeiro e calendário ───────────────────────────────────────────────────────────────────────────────────────

export const STATUS_FINANCEIRO = enumerar("SEM_PREVISAO", "PREVISTO", "AGUARDANDO_FOLHA_OFICIAL", "FOLHA_EM_CONFERENCIA", "FOLHA_APROVADA", "OBRIGACAO_GERADA", "PAGO_PARCIAL", "PAGO", "VENCIDO");

/** Status financeiro de um colaborador na competência, do previsto ao pago. */
export function statusFinanceiro({ provisao, folha, obrigacao, hoje }) {
  if (obrigacao) {
    if (obrigacao.saldoCentavos === 0) return STATUS_FINANCEIRO.PAGO;
    if (obrigacao.vencimento < hoje) return STATUS_FINANCEIRO.VENCIDO;
    return obrigacao.pagoCentavos > 0 ? STATUS_FINANCEIRO.PAGO_PARCIAL : STATUS_FINANCEIRO.OBRIGACAO_GERADA;
  }
  if (folha && ["APROVADA", "CONTABILIZADA"].includes(folha.estado)) return STATUS_FINANCEIRO.FOLHA_APROVADA;
  if (folha) return STATUS_FINANCEIRO.FOLHA_EM_CONFERENCIA;
  if (!provisao) return STATUS_FINANCEIRO.SEM_PREVISAO;
  return provisao.competencia < hoje.slice(0, 7) ? STATUS_FINANCEIRO.AGUARDANDO_FOLHA_OFICIAL : STATUS_FINANCEIRO.PREVISTO;
}

const tituloDaFolha = (competencia) => `FOLHA DE PAGAMENTO — COMPETÊNCIA ${competencia.slice(5)}/${competencia.slice(0, 4)}`;
export { tituloDaFolha };

/**
 * Agenda da folha para o calendário de contas a pagar: um bloco por dia de vencimento, agrupado por empresa empregadora e unidade,
 * com os itens por colaborador. Previsão NUNCA é obrigação: o item só vira "conta" quando há `obrigacao` (gerada após a aprovação).
 * `sensivel=false` → valores por colaborador ficam ocultos (só contagens; nem o total do grupo, que revelaria salário de grupo de um).
 */
export function agendaDaFolha({ linhas, sensivel }) {
  const porDia = agruparPor(linhas.filter((l) => l.vencimento), (l) => l.vencimento);
  return Object.entries(porDia).sort(([a], [b]) => a.localeCompare(b)).map(([data, ls]) => {
    const competencias = [...new Set(ls.map((l) => l.competencia))].sort();
    const grupos = Object.values(agruparPor(ls, (l) => `${l.empresa?.cnpj ?? l.empresa?.situacao ?? "?"}|${l.unidade?.id ?? "?"}`)).map((g) => {
      const itens = g.map((l) => ({
        colaboradorId: l.colaboradorId, colaborador: l.nome, competencia: l.competencia, vencimento: l.vencimento, dataOperacional: l.dataOperacional ?? null, status: l.status, obrigacaoId: l.obrigacao?.id ?? null,
        salarioContratualCentavos: sensivel ? l.salarioContratualCentavos ?? null : null,
        previstoCentavos: sensivel ? l.previstoCentavos : null, oficialCentavos: sensivel ? l.oficialCentavos ?? null : null, aprovadoCentavos: sensivel ? l.aprovadoCentavos ?? null : null,
        pagoCentavos: sensivel ? l.obrigacao?.pagoCentavos ?? 0 : null, saldoCentavos: sensivel ? (l.obrigacao ? l.obrigacao.saldoCentavos : l.aprovadoCentavos ?? l.oficialCentavos ?? l.previstoCentavos) : null,
        parcial: l.parcial === true,
      }));
      const soma = (k) => (sensivel && g.length > 1 ? itens.reduce((s, i) => s + (i[k] ?? 0), 0) : sensivel ? itens[0][k] ?? null : null);
      return { empresa: g[0].empresa, unidade: g[0].unidade, colaboradores: g.length, previstoCentavos: soma("previstoCentavos"), saldoCentavos: soma("saldoCentavos"), itens: itens.sort((x, y) => String(x.colaborador).localeCompare(String(y.colaborador))) };
    });
    return { data, titulo: competencias.map(tituloDaFolha).join(" · "), competencias, estimativa: ls.every((l) => !l.obrigacao), colaboradores: ls.length, grupos, valoresVisiveis: sensivel };
  });
}

// ── Classificação contábil da folha aprovada (custo por natureza × obrigações a pagar) ───────────────────────────────────

/** Naturezas de custo que o módulo distingue (a DRE recebe cada uma na categoria configurada da unidade). */
export const CLASSE_CUSTO = enumerar("SALARIO", "HORA_EXTRA", "ADICIONAL_NOTURNO", "DSR_E_REFLEXOS", "BONIFICACAO", "GRATIFICACAO", "QUEBRA_DE_CAIXA",
  "FERIAS", "DECIMO_TERCEIRO", "RESCISAO", "BENEFICIO", "OUTROS_PROVENTOS", "FGTS", "INSS_PATRONAL", "OUTROS_ENCARGOS");
/**
 * Categoria PADRÃO de cada natureza — só categorias que já existem no plano da unidade (a primeira que existir). Uma regra
 * CLASSIFICACAO_CONTABIL (alvo CLASSE) troca a categoria de uma natureza por outra categoria existente da unidade.
 */
export const CATEGORIA_PADRAO_DA_CLASSE = Object.freeze({
  FERIAS: ["FERIAS_E_RESCISOES", "SALARIOS_E_ENCARGOS"], DECIMO_TERCEIRO: ["FERIAS_E_RESCISOES", "SALARIOS_E_ENCARGOS"], RESCISAO: ["FERIAS_E_RESCISOES", "SALARIOS_E_ENCARGOS"],
  BENEFICIO: ["BENEFICIOS", "SALARIOS_E_ENCARGOS"],
});
/** Categoria de PASSIVO (patrimonial, fora do resultado) das contas a pagar da folha: o custo vai pelos lançamentos por natureza. */
export const CATEGORIA_OBRIGACOES_TRABALHISTAS = "OBRIGACOES_TRABALHISTAS_A_PAGAR";

/** Natureza de custo de uma rubrica de PROVENTO ou ENCARGO pelo nome (as rubricas do Fortes já chegam normalizadas). */
export function classeDaRubrica(rubrica, natureza) {
  const r = String(rubrica ?? "").toUpperCase();
  if (natureza === "ENCARGO_PATRONAL") return /FGTS/.test(r) ? "FGTS" : /INSS|PREVIDENC|RAT|TERCEIROS/.test(r) ? "INSS_PATRONAL" : "OUTROS_ENCARGOS";
  if (/^HORA_EXTRA|HORAS?_EXTRA/.test(r)) return "HORA_EXTRA";
  if (/ADICIONAL_NOTURNO|NOTURNO/.test(r)) return "ADICIONAL_NOTURNO";
  if (/DSR|DESCANSO|REFLEXO/.test(r)) return "DSR_E_REFLEXOS";
  if (/BONIFICA|PREMIO|PRÊMIO/.test(r)) return "BONIFICACAO";
  if (/GRATIFICA/.test(r)) return "GRATIFICACAO";
  if (/QUEBRA/.test(r)) return "QUEBRA_DE_CAIXA";
  if (/DECIMO|13/.test(r)) return "DECIMO_TERCEIRO";
  if (/FERIAS|FÉRIAS|TERCO/.test(r)) return "FERIAS";
  if (/RESCIS|AVISO_PREVIO|AVISO/.test(r)) return "RESCISAO";
  if (/VALE|BENEFIC|AUXILIO|AUXÍLIO/.test(r)) return "BENEFICIO";
  if (/SALARIO|SALÁRIO|SALDO_DE_SALARIO/.test(r)) return "SALARIO";
  return "OUTROS_PROVENTOS";
}

/**
 * Destino de um DESCONTO do empregado: RETENCAO (recolhida a terceiro: INSS, IRRF, contribuição, pensão — vira conta a pagar no
 * vencimento do código de recolhimento), ADIANTAMENTO (já pago antes: só reduz o líquido) ou RECUPERACAO (reduz o custo de uma
 * natureza, ex.: coparticipação do vale). Desconto sem destino conhecido nem regra → pendência (nunca vira encargo patronal).
 */
export function destinoDoDesconto(rubrica, regras = []) {
  const r = String(rubrica ?? "").toUpperCase();
  const regra = (regras ?? []).filter((x) => x.tipo === "CLASSIFICACAO_CONTABIL" && x.situacao !== "CANCELADA" && x.parametros?.alvo === "DESCONTO" && String(x.parametros?.rubrica ?? "").toUpperCase() === r)
    .sort((a, b) => String(b.vigenciaInicio).localeCompare(String(a.vigenciaInicio)))[0];
  if (regra) return { destino: regra.parametros.destino, codigo: regra.parametros.codigoRecolhimento ?? r, classe: regra.parametros.classe ?? null, fonte: regra.fonte ?? null };
  if (/ADIANTAMENTO/.test(r)) return { destino: "ADIANTAMENTO", codigo: null };
  if (/^INSS|PREVIDENC/.test(r)) return { destino: "RETENCAO", codigo: "INSS" };
  if (/IRRF|IMPOSTO_DE_RENDA|^IR$/.test(r)) return { destino: "RETENCAO", codigo: "IRRF" };
  if (/CONTRIBUICAO|SINDIC|NEGOCIAL|ASSISTENCIAL/.test(r)) return { destino: "RETENCAO", codigo: "CONTRIBUICAO_SINDICAL" };
  if (/PENSAO|PENSÃO/.test(r)) return { destino: "RETENCAO", codigo: "PENSAO_ALIMENTICIA" };
  return { destino: null, codigo: null };
}

export function validarParametrosDeClassificacao(p) {
  if (!["CLASSE", "DESCONTO"].includes(p?.alvo)) falhar(CODIGO.ENTRADA_INVALIDA, "Classificação: alvo CLASSE (natureza → categoria) ou DESCONTO (rubrica → destino).", { campo: "alvo" });
  if (p.alvo === "CLASSE") {
    if (!CLASSE_CUSTO[p.classe]) falhar(CODIGO.ENTRADA_INVALIDA, "Natureza de custo desconhecida.", { campo: "classe" });
    if (!/^[A-Z][A-Z0-9_]{1,79}$/.test(String(p.categoria ?? ""))) falhar(CODIGO.ENTRADA_INVALIDA, "Código da categoria do plano de contas da unidade.", { campo: "categoria" });
  } else {
    if (!String(p.rubrica ?? "").trim()) falhar(CODIGO.ENTRADA_INVALIDA, "Rubrica do desconto.", { campo: "rubrica" });
    if (!["RETENCAO", "ADIANTAMENTO", "RECUPERACAO"].includes(p.destino)) falhar(CODIGO.ENTRADA_INVALIDA, "Destino: RETENCAO, ADIANTAMENTO ou RECUPERACAO.", { campo: "destino" });
    if (p.destino === "RETENCAO" && !/^[A-Z][A-Z0-9_]{1,39}$/.test(String(p.codigoRecolhimento ?? ""))) falhar(CODIGO.ENTRADA_INVALIDA, "Código de recolhimento (é o código do vencimento).", { campo: "codigoRecolhimento" });
    if (p.destino === "RECUPERACAO" && !CLASSE_CUSTO[p.classe]) falhar(CODIGO.ENTRADA_INVALIDA, "Natureza de custo que a recuperação reduz.", { campo: "classe" });
  }
  return p;
}

/** Categoria da natureza: regra da unidade (se existir no plano) ou a padrão (primeira que existir no plano da unidade). */
export function categoriaDaClasse(classe, regras, categoriasDaUnidade) {
  const existe = (c) => categoriasDaUnidade.has(c);
  const regra = (regras ?? []).filter((x) => x.tipo === "CLASSIFICACAO_CONTABIL" && x.situacao !== "CANCELADA" && x.parametros?.alvo === "CLASSE" && x.parametros?.classe === classe)
    .sort((a, b) => String(b.vigenciaInicio).localeCompare(String(a.vigenciaInicio)))[0];
  if (regra) return existe(regra.parametros.categoria) ? { categoria: regra.parametros.categoria, origem: "REGRA" } : { categoria: null, pendente: `CATEGORIA_DA_REGRA_INEXISTENTE:${regra.parametros.categoria}` };
  const c = (CATEGORIA_PADRAO_DA_CLASSE[classe] ?? ["SALARIOS_E_ENCARGOS"]).find(existe);
  return c ? { categoria: c, origem: "PADRAO" } : { categoria: null, pendente: "SEM_CATEGORIA_DE_PESSOAL" };
}

/**
 * Plano contábil da folha APROVADA. Devolve:
 *   custos      — um lançamento por natureza (soma de todos os colaboradores; nenhum valor individual na DRE);
 *   obrigacoes  — líquido por colaborador + uma conta por código de recolhimento (retenções do empregado + encargo do mesmo código,
 *                 ex.: INSS do empregado e patronal na mesma guia);
 *   conciliacao — proventos + encargos = custo; custo = líquidos + retenções + encargos + adiantamentos (já pagos) + recuperações;
 *   pendencias  — tudo que impede gravar, com a rubrica/obrigação exata.
 * `adiantamentosReconhecidos`: valor de adiantamento descontado cuja conta própria JÁ entrou como despesa (reduz o custo do salário,
 * para não reconhecer duas vezes). `fechado` só quando as duas igualdades batem centavo a centavo.
 */
export function planoContabilDaFolha({ itens, regras = [], categoriasDaUnidade = new Set(), adiantamentosReconhecidos = 0 }) {
  const pendencias = []; const custos = new Map(); const porColab = new Map(); const recolher = new Map();
  let proventos = 0; let encargos = 0; let adiantamentos = 0; let recuperacoes = 0; let retencoes = 0;
  const somarCusto = (classe, valor, rubrica) => { const x = custos.get(classe) ?? { classe, valorCentavos: 0, rubricas: new Set(), colaboradores: new Set() }; x.valorCentavos += valor; x.rubricas.add(rubrica); custos.set(classe, x); return x; };
  for (const i of itens) {
    const p = porColab.get(i.colaboradorId) ?? { colaboradorId: i.colaboradorId, proventos: 0, descontos: 0 };
    if (i.natureza === "PROVENTO") { proventos += i.valorCentavos; p.proventos += i.valorCentavos; somarCusto(classeDaRubrica(i.rubrica, i.natureza), i.valorCentavos, i.rubrica).colaboradores.add(i.colaboradorId); }
    if (i.natureza === "ENCARGO_PATRONAL") {
      encargos += i.valorCentavos; const classe = classeDaRubrica(i.rubrica, i.natureza); somarCusto(classe, i.valorCentavos, i.rubrica);
      const codigo = classe === "FGTS" ? "FGTS" : classe === "INSS_PATRONAL" ? "INSS" : i.rubrica;
      const g = recolher.get(codigo) ?? { codigo, valorCentavos: 0, rubricas: new Set() }; g.valorCentavos += i.valorCentavos; g.rubricas.add(i.rubrica); recolher.set(codigo, g);
    }
    if (i.natureza === "DESCONTO") {
      p.descontos += i.valorCentavos;
      const d = destinoDoDesconto(i.rubrica, regras);
      if (d.destino === "ADIANTAMENTO") adiantamentos += i.valorCentavos;
      else if (d.destino === "RETENCAO") { retencoes += i.valorCentavos; const g = recolher.get(d.codigo) ?? { codigo: d.codigo, valorCentavos: 0, rubricas: new Set() }; g.valorCentavos += i.valorCentavos; g.rubricas.add(i.rubrica); recolher.set(d.codigo, g); }
      else if (d.destino === "RECUPERACAO") { recuperacoes += i.valorCentavos; somarCusto(d.classe, -i.valorCentavos, i.rubrica); }
      else pendencias.push({ motivo: "DESCONTO_SEM_CLASSIFICACAO", rubrica: i.rubrica, mensagem: `Desconto ${i.rubrica}: diga se é retenção (e o código de recolhimento), adiantamento já pago ou recuperação de custo (regra CLASSIFICACAO_CONTABIL).` });
    }
    porColab.set(i.colaboradorId, p);
  }
  if (adiantamentosReconhecidos) somarCusto("SALARIO", -adiantamentosReconhecidos, "ADIANTAMENTO_JA_RECONHECIDO");
  const listaCustos = [...custos.values()].filter((c) => c.valorCentavos !== 0).map((c) => {
    const cat = categoriaDaClasse(c.classe, regras, categoriasDaUnidade);
    if (!cat.categoria) pendencias.push({ motivo: cat.pendente, classe: c.classe, mensagem: `Natureza ${c.classe}: categoria do plano de contas não encontrada (${cat.pendente}).` });
    return { classe: c.classe, categoria: cat.categoria, origemCategoria: cat.origem ?? null, valorCentavos: c.valorCentavos, rubricas: [...c.rubricas].sort(), colaboradores: c.colaboradores.size };
  }).sort((a, b) => a.classe.localeCompare(b.classe));
  const liquidos = [...porColab.values()].map((p) => ({ grupo: "LIQUIDO", colaboradorId: p.colaboradorId, valorCentavos: p.proventos - p.descontos }));
  for (const l of liquidos.filter((x) => x.valorCentavos < 0)) pendencias.push({ motivo: "LIQUIDO_NEGATIVO", colaboradorId: l.colaboradorId, mensagem: "Líquido negativo: confira a folha com o DP." });
  const guias = [...recolher.values()].map((g) => ({ grupo: "RECOLHER", codigo: g.codigo, valorCentavos: g.valorCentavos, rubricas: [...g.rubricas].sort() })).sort((a, b) => a.codigo.localeCompare(b.codigo));
  const custoTotal = listaCustos.reduce((s, c) => s + c.valorCentavos, 0);
  const obrigacoesTotal = [...liquidos, ...guias].reduce((s, o) => s + o.valorCentavos, 0);
  const conciliacao = {
    proventosCentavos: proventos, encargosCentavos: encargos, retencoesCentavos: retencoes, adiantamentosCentavos: adiantamentos, recuperacoesCentavos: recuperacoes, adiantamentosReconhecidosCentavos: adiantamentosReconhecidos,
    custoNaDreCentavos: custoTotal, obrigacoesCentavos: obrigacoesTotal,
    custoBate: custoTotal + recuperacoes + adiantamentosReconhecidos === proventos + encargos,
    obrigacoesBatem: obrigacoesTotal + adiantamentos + recuperacoes === proventos + encargos - (pendencias.some((p) => p.motivo === "DESCONTO_SEM_CLASSIFICACAO") ? itens.filter((i) => i.natureza === "DESCONTO" && !destinoDoDesconto(i.rubrica, regras).destino).reduce((s, i) => s + i.valorCentavos, 0) : 0),
  };
  conciliacao.fechado = conciliacao.custoBate && conciliacao.obrigacoesBatem && !pendencias.length;
  return { custos: listaCustos, obrigacoes: [...liquidos, ...guias], conciliacao, pendencias };
}

/** Método de proporcionalidade do salário (regra PROPORCIONALIDADE): MES_COMERCIAL_30 ou DIAS_CORRIDOS. */
export function metodoDeProporcionalidade(regras, data) {
  const r = vigenteEm((regras ?? []).filter((x) => x.tipo === "PROPORCIONALIDADE"), data);
  return r ? { metodo: r.parametros.metodo, fonte: r.fonte, padrao: false } : { metodo: "MES_COMERCIAL_30", fonte: null, padrao: true };
}
