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
export function calcularBeneficios({ grade, periodo, valores, pessoas, ausencias = [], ajustes = [], registrados = [], diasComMarcacaoAteAgora = null }) {
  const dias = []; for (let d = periodo.inicio; d <= periodo.fim; d = somar(d, 1)) dias.push(d);
  const linhas = pessoas.map((p) => {
    const g = grade?.[p.id] ?? {}; const detalhe = []; let vr = 0; let vt = 0; const revisoes = [];
    for (const d of dias) {
      const dia = g[d]; if (!dia) continue;
      const aus = ausencias.find((a) => a.colaboradorId === p.id && a.inicio <= d && (a.fim ?? d) >= d);
      let vrOk = dia.tipo === TIPO_DIA.TRABALHO && p.vr !== false; let vtOk = dia.tipo === TIPO_DIA.TRABALHO && p.vt !== false; let motivo = dia.tipo === TIPO_DIA.TRABALHO ? "Dia escalado" : dia.tipo === TIPO_DIA.FOLGA ? "Folga" : dia.tipo === TIPO_DIA.FERIAS ? "Férias" : "Afastamento";
      if (aus && dia.tipo === TIPO_DIA.TRABALHO) { vrOk = false; vtOk = false; motivo = `${aus.tipo === "FERIAS" ? "Férias" : "Afastamento"} cadastrado(a)`; revisoes.push({ data: d, motivo: "Escala de trabalho em dia de férias/afastamento: confira a escala." }); }
      for (const a of ajustes.filter((x) => x.colaboradorId === p.id && x.data === d)) { if (a.tipo !== "VT") vrOk = a.elegivel; if (a.tipo !== "VR") vtOk = a.elegivel; motivo = `Ajuste da gestão: ${a.motivo ?? "sem motivo"}`; }
      if (dia.troca) revisoes.push({ data: d, motivo: "Plantão trocado: confira quem trabalhou." });
      if (dia.tipo === TIPO_DIA.TRABALHO && diasComMarcacaoAteAgora && d < diasComMarcacaoAteAgora.hoje && !(diasComMarcacaoAteAgora.porPessoa?.[p.id] ?? []).includes(d)) revisoes.push({ data: d, motivo: "Escalado sem marcação no dia: possível falta (revisar antes de aprovar)." });
      if (vrOk) vr += valores.vrCentavos; if (vtOk) vt += valores.vtCentavos;
      detalhe.push({ data: d, tipo: dia.tipo, vr: vrOk ? valores.vrCentavos : 0, vt: vtOk ? valores.vtCentavos : 0, motivo });
    }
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
