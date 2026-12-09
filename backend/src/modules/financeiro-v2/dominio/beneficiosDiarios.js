// Colaboradores 3.0 — VR/VT calculados a partir da ESCALA APROVADA e da elegibilidade individual. Funções puras, inteiros em centavos.
// Regra inicial (decisão da gestão, 10/12/2026): um VR por dia/plantão de trabalho escalado (inclusive feriado trabalhado); VT por dia de deslocamento
// elegível (valor DIÁRIO informado pela gestão). Folga, férias, afastamento e dia sem escala não geram benefício. Faltas, trocas e antecipações geram
// REVISÃO de diferença, nunca desconto automático. O que já foi registrado manualmente nunca é regravado.
import { TIPO_DIA, diasDaCompetencia } from "./escalasGestao.js";

/** Valores diários por unidade. Sem valor informado explicitamente, a atribuição é PELO NOME da unidade e fica marcada "a confirmar". */
export function valoresDaUnidade(nomeUnidade, informados = null) {
  if (informados && Number.isInteger(informados.vrCentavos) && Number.isInteger(informados.vtCentavos)) return { vrCentavos: informados.vrCentavos, vtCentavos: informados.vtCentavos, atribuicao: "INFORMADO" };
  if (/north|fortaleza/i.test(String(nomeUnidade ?? ""))) return { vrCentavos: 1900, vtCentavos: 1080, atribuicao: "PELO_NOME_DA_UNIDADE_A_CONFIRMAR", referencia: "Subway North Shopping" };
  return { vrCentavos: 1500, vtCentavos: 800, atribuicao: "PELO_NOME_DA_UNIDADE_A_CONFIRMAR", referencia: "Subway Saci / Açaí no Grau Saci" };
}

/** SUGESTÃO para preencher a configuração (valores confirmados pela gestão). Nunca é usada para calcular: o cálculo lê a configuração vinculada ao ID da unidade. */
export const sugestaoDeValores = valoresDaUnidade;

/**
 * Configuração vigente de um benefício num dia: a individual (colaborador) vence a da unidade; entre vigências, vale a que começou por último e ainda não terminou.
 * @param configs [{ escopo:'UNIDADE'|'COLABORADOR', colaboradorId, tipo, valorCentavos, elegivel, aplicaATodos, deslocamentosPorDia, vigenciaInicio, vigenciaFim }]
 */
export function resolverConfig(configs, { colaboradorId, tipo, dia }) {
  const vig = (x) => x.tipo === tipo && x.vigenciaInicio <= dia && (!x.vigenciaFim || x.vigenciaFim >= dia);
  const ultima = (l) => l.filter(vig).sort((a, b) => (a.vigenciaInicio < b.vigenciaInicio ? 1 : a.vigenciaInicio > b.vigenciaInicio ? -1 : String(b.criadoEm ?? "").localeCompare(String(a.criadoEm ?? ""))))[0] ?? null;
  const ind = ultima(configs.filter((x) => x.escopo === "COLABORADOR" && x.colaboradorId === colaboradorId));
  if (ind) return { ...ind, origem: "INDIVIDUAL" };
  const uni = ultima(configs.filter((x) => x.escopo === "UNIDADE"));
  return uni ? { ...uni, origem: "UNIDADE" } : null;
}

const somar = (data, n) => new Date(Date.parse(`${data}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const dow = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();

/** Período: SEMANAL (segunda a domingo da data de referência), QUINZENAL (1ª/2ª), MENSAL ou PERSONALIZADO — sempre dentro da competência. */
export function periodoDe({ tipo, competencia, referencia = null, quinzena = 1, inicio = null, fim = null }) {
  const dias = diasDaCompetencia(competencia); const ini = dias[0]; const f = dias.at(-1);
  let a; let z; let codigo;
  if (tipo === "MENSAL") { a = ini; z = f; codigo = 1; }
  else if (tipo === "QUINZENAL") { if (![1, 2].includes(Number(quinzena))) throw new Error("Quinzena 1 ou 2."); a = Number(quinzena) === 1 ? ini : `${competencia}-16`; z = Number(quinzena) === 1 ? `${competencia}-15` : f; codigo = Number(quinzena); }
  else if (tipo === "SEMANAL") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(referencia ?? ""))) throw new Error("Semanal: informe uma data de referência (AAAA-MM-DD).");
    const seg = somar(referencia, -((dow(referencia) + 6) % 7)); a = seg < ini ? ini : seg; const dom = somar(seg, 6); z = dom > f ? f : dom; codigo = Math.ceil(Number(z.slice(8)) / 7); // pelo FIM da semana (clipado): 1–5, sem colisão entre semanas do mês
  } else if (tipo === "PERSONALIZADO") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(inicio ?? "")) || !/^\d{4}-\d{2}-\d{2}$/.test(String(fim ?? "")) || inicio > fim) throw new Error("Personalizado: informe início e fim válidos (AAAA-MM-DD, início ≤ fim).");
    if (inicio < ini || fim > f) throw new Error(`O período precisa estar dentro de ${competencia}.`);
    a = inicio; z = fim; codigo = 0;
  } else throw new Error("Período: SEMANAL, QUINZENAL, MENSAL ou PERSONALIZADO.");
  if (a > z) throw new Error("A referência está fora da competência.");
  return { tipo, inicio: a, fim: z, codigo, rotulo: `${a} a ${z}`, marca: `[auto:${a}..${z}]` };
}

/**
 * @param grade     escala APROVADA { colaboradorId: { data: dia } }
 * @param pessoas   [{ id, nome, vr?: boolean, vt?: boolean }]  (elegibilidade individual; omitido = elegível)
 * @param ausencias [{ colaboradorId, inicio, fim, tipo }] férias/afastamentos/atestados do cadastro (dia coberto não gera benefício)
 * @param ajustes   [{ colaboradorId, data, tipo: 'VR'|'VT'|'AMBOS', elegivel: boolean, motivo }]
 * @param registrados [{ colaboradorId, tipo, valorCentavos, descricao }] benefícios já registrados na competência
 */
export function calcularBeneficios({ grade, periodo, valores, configs = null, cobertos = {}, pessoas, ausencias = [], ajustes = [], registrados = [], diasComMarcacaoAteAgora = null }) {
  const porConfig = Array.isArray(configs);
  const dias = []; for (let d = periodo.inicio; d <= periodo.fim; d = somar(d, 1)) dias.push(d);
  const linhas = pessoas.map((p) => {
    const g = grade?.[p.id] ?? {}; const detalhe = []; let vr = 0; let vt = 0; const revisoes = []; const origens = new Set();
    // Valor do dia: configuração por ID da unidade/colaborador (com vigência); sem configuração, o valor fica ausente (nunca presumido) e a linha pede revisão.
    const valorDo = (tipo, d) => {
      if (!porConfig) return { v: tipo === "VR" ? valores.vrCentavos : valores.vtCentavos, ok: true };
      const c = resolverConfig(configs, { colaboradorId: p.id, tipo, dia: d });
      if (!c) return { v: 0, ok: false, falta: "sem configuração" };
      origens.add(`${tipo}:${c.origem}`);
      if (tipo === "VT" && c.origem === "UNIDADE" && !c.aplicaATodos) return { v: 0, ok: false, falta: "elegibilidade ao VT não configurada para esta pessoa" };
      if (c.elegivel === false || c.valorCentavos == null) return { v: 0, ok: true, naoElegivel: true };
      return { v: c.valorCentavos * (tipo === "VT" ? (c.deslocamentosPorDia ?? 1) : 1), ok: true };
    };
    const faltas = new Set();
    for (const d of dias) {
      const dia = g[d]; if (!dia) continue;
      const aus = ausencias.find((a) => a.colaboradorId === p.id && a.inicio <= d && (a.fim ?? d) >= d);
      let vrOk = dia.tipo === TIPO_DIA.TRABALHO && p.vr !== false; let vtOk = dia.tipo === TIPO_DIA.TRABALHO && p.vt !== false; let motivo = dia.tipo === TIPO_DIA.TRABALHO ? "Dia escalado" : dia.tipo === TIPO_DIA.FOLGA ? "Folga" : dia.tipo === TIPO_DIA.FERIAS ? "Férias" : "Afastamento";
      if (aus && dia.tipo === TIPO_DIA.TRABALHO) { vrOk = false; vtOk = false; motivo = `${aus.tipo === "FERIAS" ? "Férias" : "Afastamento"} cadastrado(a)`; revisoes.push({ data: d, motivo: "Escala de trabalho em dia de férias/afastamento: confira a escala." }); }
      for (const a of ajustes.filter((x) => x.colaboradorId === p.id && x.data === d)) { if (a.tipo !== "VT") vrOk = a.elegivel; if (a.tipo !== "VR") vtOk = a.elegivel; motivo = `Ajuste da gestão: ${a.motivo ?? "sem motivo"}`; }
      if (dia.troca) revisoes.push({ data: d, motivo: "Plantão trocado: confira quem trabalhou." });
      if (dia.tipo === TIPO_DIA.TRABALHO && diasComMarcacaoAteAgora && d < diasComMarcacaoAteAgora.hoje && !(diasComMarcacaoAteAgora.porPessoa?.[p.id] ?? []).includes(d)) revisoes.push({ data: d, motivo: "Escalado sem marcação no dia: possível falta (revisar antes de aprovar)." });
      const vVr = valorDo("VR", d); const vVt = valorDo("VT", d);
      if (vrOk && !vVr.ok) faltas.add(`VR: ${vVr.falta}`); if (vtOk && !vVt.ok) faltas.add(`VT: ${vVt.falta}`);
      const jaVr = cobertos[p.id]?.VR?.has(d); const jaVt = cobertos[p.id]?.VT?.has(d);
      const vrDia = vrOk && !jaVr ? vVr.v : 0; const vtDia = vtOk && !jaVt ? vVt.v : 0;
      vr += vrDia; vt += vtDia;
      detalhe.push({ data: d, tipo: dia.tipo, vr: vrDia, vt: vtDia, motivo: (jaVr && vrOk) || (jaVt && vtOk) ? `Já lançado manualmente (${[jaVr && vrOk ? "VR" : null, jaVt && vtOk ? "VT" : null].filter(Boolean).join(" e ")}): não será gerado de novo` : vtOk && vVt.naoElegivel ? "Sem direito ao VT (configuração individual)" : motivo });
    }
    for (const f of faltas) revisoes.push({ data: null, motivo: `${f[0] === "V" ? f : f} — configure em Benefícios antes de aprovar.` });
    const diasContemplados = detalhe.filter((x) => x.vr > 0 || x.vt > 0).length;
    const reg = (t) => registrados.filter((r) => r.colaboradorId === p.id && r.tipo === t);
    const jaPeriodo = (t) => reg(t).filter((r) => String(r.descricao ?? "").includes(periodo.marca)).reduce((s, r) => s + r.valorCentavos, 0);
    const jaOutros = (t) => reg(t).filter((r) => !String(r.descricao ?? "").includes(periodo.marca)).reduce((s, r) => s + r.valorCentavos, 0);
    const outrosVr = jaOutros("VR"); const outrosVt = jaOutros("VT");
    const mensal = periodo.tipo === "MENSAL";
    const aGerar = (prev, jaP, outros) => Math.max(0, prev - jaP - (mensal ? outros : 0));
    if (!mensal && (outrosVr || outrosVt)) revisoes.push({ data: null, motivo: "Há benefício registrado na competência fora deste período: confira para não duplicar." });
    return { colaboradorId: p.id, nome: p.nome, diasContemplados, vrCentavos: vr, vtCentavos: vt, totalCentavos: vr + vt, registradoNoPeriodoCentavos: jaPeriodo("VR") + jaPeriodo("VT"), registradoForaDoPeriodoCentavos: outrosVr + outrosVt, aGerarVrCentavos: aGerar(vr, jaPeriodo("VR"), outrosVr), aGerarVtCentavos: aGerar(vt, jaPeriodo("VT"), outrosVt), revisoes, detalhe };
  });
  const t = (k) => linhas.reduce((s, l) => s + l[k], 0);
  return { periodo, valores, linhas, totais: { vrCentavos: t("vrCentavos"), vtCentavos: t("vtCentavos"), totalCentavos: t("totalCentavos"), aGerarCentavos: t("aGerarVrCentavos") + t("aGerarVtCentavos"), registradoNoPeriodoCentavos: t("registradoNoPeriodoCentavos"), pessoas: linhas.length, pessoasComRevisao: linhas.filter((l) => l.revisoes.length).length } };
}

// ── Lançamentos manuais já existentes (anti-duplicidade) ────────────────────────────────────────────────────────
const norm = (t) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
/** "Período: 01/12 a 07/12/2026" (padrão do formulário de sempre) → { inicio, fim } ou null. */
export function periodoDaDescricao(descricao, competencia) {
  const m = /per[ií]odo:?\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\s*(?:a|à|até|-)\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i.exec(String(descricao ?? ""));
  if (!m) return null;
  const ano = m[6]; const iso = (d, mo, y) => `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const ini = iso(m[1], m[2], m[3] ?? ano); const fim = iso(m[4], m[5], ano);
  return ini <= fim ? { inicio: ini, fim } : null;
}
/**
 * Contas a pagar de VR/VT que já existem na competência (lançadas à mão ou por esta integração), ligadas à pessoa pelo NOME na descrição.
 * Devolve, por pessoa+tipo, os dias já cobertos e o que não foi possível interpretar (sem período → bloqueia, nunca presume).
 */
export function lancamentosManuais({ obrigacoes, pessoas, competencia, ignorarIds = [] }) {
  const nomes = pessoas.map((p) => ({ id: p.id, n: norm(p.nome) })).filter((p) => p.n);
  const achadas = []; const semPeriodo = [];
  for (const o of obrigacoes) {
    if (o.situacao === "CANCELADA" || o.competencia !== competencia || ignorarIds.includes(o.id)) continue;
    const d = String(o.descricao ?? ""); const tipo = /^\s*(vr|vale.?refei)/i.test(d) ? "VR" : /^\s*(vt|vale.?transp)/i.test(d) ? "VT" : null; if (!tipo) continue;
    const nd = norm(d); const dono = nomes.filter((p) => nd.includes(p.n)).sort((a, b) => b.n.length - a.n.length)[0]; if (!dono) continue;
    const per = periodoDaDescricao(d, competencia); const item = { obrigacaoId: o.id, colaboradorId: dono.id, tipo, valorCentavos: o.valorBaseCentavos ?? null, descricao: d.slice(0, 160), situacao: o.situacao };
    if (!per) { semPeriodo.push(item); continue; }
    achadas.push({ ...item, inicio: per.inicio, fim: per.fim });
  }
  const cobertos = {}; // colaboradorId → { VR:Set, VT:Set }
  for (const a of achadas) { const s = ((cobertos[a.colaboradorId] ??= { VR: new Set(), VT: new Set() })[a.tipo]); for (let d = a.inicio; d <= a.fim; d = somar(d, 1)) s.add(d); }
  return { achadas, semPeriodo, cobertos };
}
