// Colaboradores 3.0 — RECONHECIMENTO de VR/VT lançados à mão no Contas a Pagar (anti-duplicidade). Funções puras.
//
// Regras (decisão da gestão, 10/12/2026):
//   * A obrigação é a ORIGEM do dado: nada é recriado, alterado ou pago aqui. O reconhecimento só LÊ a descrição e o estado financeiro.
//   * Só os DIAS comprovadamente contemplados contam (lista da descrição, ou período inteiro quando a quantidade fecha com ele).
//     Quantidade sem dias identificáveis = CONFERÊNCIA (nunca se inventam datas).
//   * O NOME na descrição nunca confirma sozinho quando é um só nome: um nome sozinho é PROVÁVEL; nome composto único é confirmado por nome;
//     a gestão pode confirmar qualquer vínculo (fica registrado). Sem correspondência segura (ex.: grafia diferente) = nada é vinculado.
//   * Cancelada não conta. Aberta cobre os dias (impede duplicar) mas NUNCA aparece como paga. Parcialmente paga e quitada são estados próprios.
//   * Provável/ambíguo/sem dias BLOQUEIA a geração dos dias afetados das pessoas candidatas até a conferência.
import { diasDaCompetencia } from "./escalasGestao.js";

const STOP = new Set(["DE", "DA", "DO", "DOS", "DAS", "E"]);
export const semAcentoMaiusculo = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const tokens = (t) => semAcentoMaiusculo(t).split(" ").filter((x) => x && !STOP.has(x));
const somar = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const intervalo = (ini, fim) => { const r = []; for (let d = ini; d <= fim; d = somar(d, 1)) r.push(d); return r; };
const iso = (d, m, y) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

export const ESTADO_MANUAL = Object.freeze({ ABERTO: "REGISTRADO_EM_ABERTO", PARCIAL: "PARCIALMENTE_PAGO", QUITADO: "QUITADO", CANCELADO: "CANCELADO" });
export const VINCULO = Object.freeze({ POR_NOME: "CONFIRMADO_POR_NOME", GESTAO: "CONFIRMADO_PELA_GESTAO", PROVAVEL: "PROVAVEL", AMBIGUO: "AMBIGUO", SEM: "SEM_CORRESPONDENCIA" });

export function estadoFinanceiro(o) {
  if (o.situacao === "CANCELADA") return ESTADO_MANUAL.CANCELADO;
  const liq = Number(o.liquidadoCentavos ?? 0); const saldo = o.saldoCentavos == null ? null : Number(o.saldoCentavos);
  if (o.situacao === "QUITADA" || (saldo != null && saldo <= 0 && liq > 0)) return ESTADO_MANUAL.QUITADO;
  if (liq > 0) return ESTADO_MANUAL.PARCIAL;
  return ESTADO_MANUAL.ABERTO;
}

/** "VR - Anderson | Período: 08/12 a 14/12/2026 | Dias pagos: 09/12, 10/12 e 13/12 | 3 dias x R$ 19,00" → partes estruturadas (sem presumir nada). */
/** "19,00" → 1900, só com inteiros (nunca ponto flutuante em dinheiro). */
function centavosDoTexto(t) { const [r, c = ""] = String(t).replace(/\./g, "").split(","); return Number(`${r}${c.padEnd(2, "0").slice(0, 2)}`); }
export function interpretarDescricao(descricao, competencia) {
  const d = String(descricao ?? ""); const ano = competencia.slice(0, 4); const mes = competencia.slice(5, 7);
  const tipo = /^\s*(vr|vale.?refei)/i.test(d) ? "VR" : /^\s*(vt|vale.?transp)/i.test(d) ? "VT" : null;
  const nome = /^\s*(?:VR|VT|vale[- ]?(?:refei[cç][aã]o|transporte))\s*[-–:]\s*([^|]+?)\s*(?:\||$)/i.exec(d)?.[1]?.trim() ?? null;
  let periodo = null;
  const pm = /per[ií]odo:?\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\s*(?:a|à|até|-)\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/i.exec(d);
  if (pm) { const y = pm[6] ?? ano; const ini = iso(pm[1], pm[2], pm[3] ?? y); const fim = iso(pm[4], pm[5], y); if (ini <= fim) periodo = { inicio: ini, fim }; }
  let dias = null; let diasRotulo = null;
  const dm = /dias\s+(trabalhados|pagos|contemplados):?\s*([^|]*)/i.exec(d);
  if (dm) { diasRotulo = dm[1].toLowerCase(); const lista = [...dm[2].matchAll(/(\d{1,2})(?:\/(\d{1,2})(?:\/(\d{4}))?)?/g)].map((x) => iso(x[1], x[2] ?? mes, x[3] ?? ano)); dias = [...new Set(lista)].sort(); if (!dias.length) dias = null; }
  const qm = /(\d+)\s+dias?(?:\(s\))?\s*x\s*R\$\s*([\d.]+,\d{2})/i.exec(d) ?? /(\d+)\s+dia\(s\)/i.exec(d);
  const quantidade = qm ? Number(qm[1]) : null; const valorDiaCentavos = qm?.[2] ? centavosDoTexto(qm[2]) : null;
  return { tipo, nome, periodo, dias, diasRotulo, quantidade, valorDiaCentavos, mes: `${ano}-${mes}` };
}

/** Quais dias a descrição comprova. EXATOS | QUANTIDADE_SEM_DIAS | INCONSISTENTE | SEM_PERIODO. */
export function diasComprovados(p, competencia) {
  const doMes = new Set(diasDaCompetencia(competencia));
  if (p.dias) {
    if (p.dias.some((x) => !doMes.has(x))) return { status: "INCONSISTENTE", motivo: "Há dia fora da competência na descrição.", dias: [] };
    if (p.periodo && p.dias.some((x) => x < p.periodo.inicio || x > p.periodo.fim)) return { status: "INCONSISTENTE", motivo: "Há dia fora do período informado.", dias: [] };
    if (p.quantidade != null && p.quantidade !== p.dias.length) return { status: "INCONSISTENTE", motivo: `A descrição fala em ${p.quantidade} dia(s), mas lista ${p.dias.length}.`, dias: [] };
    return { status: "EXATOS", dias: p.dias };
  }
  if (!p.periodo) return { status: "SEM_PERIODO", motivo: "A descrição não informa o período nem os dias.", dias: [] };
  const todos = intervalo(p.periodo.inicio, p.periodo.fim);
  if (p.quantidade != null && p.quantidade === todos.length && todos.every((x) => doMes.has(x))) return { status: "EXATOS", dias: todos, deducao: "PERIODO_INTEIRO" };
  return { status: "QUANTIDADE_SEM_DIAS", motivo: p.quantidade != null ? `A descrição informa ${p.quantidade} dia(s) em ${todos.length} dias de período, sem dizer quais.` : "A descrição não informa quais dias.", dias: [], periodoDias: todos };
}

const editDist1 = (a, b) => { if (a === b) return true; if (Math.abs(a.length - b.length) > 1) return false; let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i += 1; if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1); return a.length > b.length ? a.slice(i + 1) === b.slice(i) : b.slice(i + 1) === a.slice(i); };

/**
 * Quem é a pessoa da descrição. `pessoas` = [{ id, nome, admissao?, desligamento? }] (cadastro desta unidade + lotadas aqui, inclusive desligadas no mês).
 * Vigência: pessoa admitida depois do último dia de benefício ou desligada antes do primeiro não é candidata.
 */
export function vincularPessoa({ nome, pessoas, janela = null }) {
  const tk = tokens(nome);
  if (!tk.length) return { situacao: VINCULO.SEM, candidatos: [], sugestoes: [], motivo: "Sem nome na descrição." };
  const vigente = (p) => !janela || ((!p.admissao || p.admissao <= janela.fim) && (!p.desligamento || p.desligamento >= janela.inicio));
  const cands = pessoas.filter((p) => { const t = new Set(tokens(p.nome)); return tk.every((x) => t.has(x)); });
  const vigentes = cands.filter(vigente);
  const lista = (vigentes.length ? vigentes : cands).map((p) => ({ id: p.id, nome: p.nome }));
  if (!lista.length) {
    const sug = pessoas.filter((p) => tk.length === 1 && tokens(p.nome).some((x) => tk[0].length >= 4 && x !== tk[0] && (editDist1(tk[0], x) || (x.length >= 5 && x.startsWith(tk[0])) || (tk[0].length >= 5 && tk[0].startsWith(x) && x.length >= 4)))).map((p) => ({ id: p.id, nome: p.nome }));
    return { situacao: VINCULO.SEM, candidatos: [], sugestoes: sug, motivo: sug.length ? "Grafia diferente do cadastro: confirme com a gestão." : "Não há colaborador com este nome no cadastro da competência." };
  }
  if (lista.length > 1) return { situacao: VINCULO.AMBIGUO, candidatos: lista, sugestoes: [], motivo: `${lista.length} pessoas combinam com o nome.` };
  if (tk.length >= 2) return { situacao: VINCULO.POR_NOME, colaboradorId: lista[0].id, candidatos: lista, sugestoes: [], motivo: "Nome composto único no cadastro." };
  return { situacao: VINCULO.PROVAVEL, colaboradorId: lista[0].id, candidatos: lista, sugestoes: [], motivo: "Só um nome na descrição: coincidência de primeiro nome não é confirmação definitiva." };
}

/**
 * @param obrigacoes [{ id, descricao, competencia, situacao, valorBaseCentavos, liquidadoCentavos, saldoCentavos, vencimento }]
 * @param vinculos   [{ obrigacaoId, colaboradorId, dias? }] confirmações da gestão (registro auditável)
 * @param configs    configuração de VR/VT da unidade (para conferir o valor do dia)
 */
export function reconhecerManuais({ obrigacoes, pessoas, competencia, vinculos = [], valorDaConfig = null, ignorarIds = [] }) {
  const porId = new Map(pessoas.map((p) => [p.id, p]));
  const confirmados = new Map(vinculos.map((v) => [v.obrigacaoId, v]));
  const itens = [];
  for (const o of obrigacoes) {
    if (o.competencia !== competencia || ignorarIds.includes(o.id)) continue;
    const p = interpretarDescricao(o.descricao, competencia); if (!p.tipo) continue;
    const estado = estadoFinanceiro(o); const prova = diasComprovados(p, competencia);
    const janela = prova.dias.length ? { inicio: prova.dias[0], fim: prova.dias.at(-1) } : (p.periodo ?? null);
    const conf = confirmados.get(o.id);
    let vinculo;
    if (conf && porId.has(conf.colaboradorId)) vinculo = { situacao: VINCULO.GESTAO, colaboradorId: conf.colaboradorId, candidatos: [{ id: conf.colaboradorId, nome: porId.get(conf.colaboradorId).nome }], sugestoes: [], motivo: "Confirmado pela gestão." };
    else vinculo = vincularPessoa({ nome: p.nome, pessoas, janela });
    let dias = prova.dias; let diasStatus = prova.status;
    if (conf?.dias?.length && prova.status !== "EXATOS") { dias = [...new Set(conf.dias)].sort(); diasStatus = p.quantidade == null || p.quantidade === dias.length ? "EXATOS_CONFIRMADOS_PELA_GESTAO" : "INCONSISTENTE"; }
    const exatos = diasStatus === "EXATOS" || diasStatus === "EXATOS_CONFIRMADOS_PELA_GESTAO";
    const valorEsperado = valorDaConfig?.(p.tipo, dias[0] ?? p.periodo?.inicio ?? null) ?? null;
    const evidencias = [
      p.valorDiaCentavos != null && valorEsperado != null ? { tipo: "VALOR_DO_DIA", confere: p.valorDiaCentavos === valorEsperado } : null,
      p.quantidade != null && exatos ? { tipo: "QUANTIDADE_DE_DIAS", confere: p.quantidade === dias.length } : null,
    ].filter(Boolean);
    const confirmado = vinculo.situacao === VINCULO.POR_NOME || vinculo.situacao === VINCULO.GESTAO;
    const cancelado = estado === ESTADO_MANUAL.CANCELADO;
    const item = { obrigacaoId: o.id, tipo: p.tipo, estado, valorCentavos: o.valorBaseCentavos ?? null, liquidadoCentavos: o.liquidadoCentavos ?? 0, saldoCentavos: o.saldoCentavos ?? null, vencimento: o.vencimento ?? null,
      nomeNaDescricao: p.nome, periodo: p.periodo, quantidade: p.quantidade, valorDiaCentavos: p.valorDiaCentavos, diasStatus, dias: exatos ? dias : [], motivoDias: prova.motivo ?? null, periodoDias: prova.periodoDias ?? null, vinculo, evidencias,
      cobre: !cancelado && confirmado && exatos, bloqueia: !cancelado && !(confirmado && exatos), descricao: String(o.descricao ?? "").slice(0, 200) };
    itens.push(item);
  }
  // Cobertura por dia (só quem está CONFIRMADO e com dias exatos) e bloqueio por dia (provável, ambíguo ou sem dias exatos).
  const cobertos = {}; const bloqueados = {}; const sobreposicoes = [];
  const marcar = (alvo, id, tipo, dias) => { const s = ((alvo[id] ??= { VR: new Set(), VT: new Set() })[tipo]); for (const d of dias) s.add(d); };
  const ativos = itens.filter((i) => i.estado !== ESTADO_MANUAL.CANCELADO);
  for (const i of ativos) {
    if (i.cobre) { marcar(cobertos, i.vinculo.colaboradorId, i.tipo, i.dias); continue; }
    // Sem correspondência segura: NÃO vincula e NÃO bloqueia ninguém sem motivo — só quem tem nome parecido (sugestão) fica com os dias do lançamento sob conferência.
    const afetadas = i.vinculo.situacao === VINCULO.SEM ? (i.vinculo.sugestoes ?? []).map((x) => x.id) : i.vinculo.candidatos.map((x) => x.id);
    const dias = i.dias.length ? i.dias : (i.periodoDias ?? (i.periodo ? intervalo(i.periodo.inicio, i.periodo.fim) : []));
    for (const id of afetadas) marcar(bloqueados, id, i.tipo, dias);
  }
  const cobrem = ativos.filter((i) => i.cobre);
  for (let a = 0; a < cobrem.length; a += 1) for (let z = a + 1; z < cobrem.length; z += 1) {
    const x = cobrem[a]; const y = cobrem[z]; if (x.vinculo.colaboradorId !== y.vinculo.colaboradorId || x.tipo !== y.tipo) continue;
    const comuns = x.dias.filter((d) => y.dias.includes(d)); if (comuns.length) sobreposicoes.push({ colaboradorId: x.vinculo.colaboradorId, tipo: x.tipo, obrigacaoIds: [x.obrigacaoId, y.obrigacaoId], dias: comuns, parcial: comuns.length < Math.min(x.dias.length, y.dias.length) });
  }
  const pendentes = ativos.filter((i) => !i.cobre).map((i) => ({ obrigacaoId: i.obrigacaoId, motivo: i.vinculo.situacao === VINCULO.SEM ? "Sem correspondência segura no cadastro." : i.vinculo.situacao === VINCULO.AMBIGUO ? "Nome ambíguo." : i.vinculo.situacao === VINCULO.PROVAVEL ? "Só o primeiro nome: confirme o colaborador." : (i.motivoDias ?? "Dias sem confirmação.") }));
  // Lista de conciliação: tudo que ainda não tem dono seguro, com quem fica sob conferência (se alguém) — nada é ignorado em silêncio.
  const conciliacao = ativos.filter((i) => !i.cobre).map((i) => {
    const cand = i.vinculo.situacao === VINCULO.SEM ? i.vinculo.sugestoes ?? [] : i.vinculo.candidatos ?? [];
    return { obrigacaoId: i.obrigacaoId, tipo: i.tipo, estado: i.estado, nomeNaDescricao: i.nomeNaDescricao, situacao: i.vinculo.situacao, periodo: i.periodo, dias: i.dias, diasStatus: i.diasStatus, valorCentavos: i.valorCentavos,
      candidatos: cand.map((x) => ({ id: x.id, nome: x.nome })), bloqueiaGeracaoDe: cand.map((x) => x.id), motivo: cand.length ? "Há pessoa(s) plausível(is): a geração dos dias deste lançamento fica em conferência para elas." : "Sem pessoa plausível no cadastro (inclui desligados): não bloqueia ninguém; confirme o dono ou arquive depois da conferência." };
  });
  const resumo = { total: itens.length, cancelados: itens.length - ativos.length, ativos: ativos.length, cobrem: cobrem.length, pendentes: pendentes.length, sobreposicoes: sobreposicoes.length,
    porEstado: Object.fromEntries(Object.values(ESTADO_MANUAL).map((e) => [e, { quantidade: itens.filter((i) => i.estado === e).length, valorCentavos: itens.filter((i) => i.estado === e).reduce((s, i) => s + (i.valorCentavos ?? 0), 0) }])) };
  return { itens, cobertos, bloqueados, sobreposicoes, pendentes, conciliacao, resumo };
}

/** Compatível com o formato antigo: `achadas` (com início/fim e dias exatos), `semPeriodo` (sem como interpretar) e `cobertos` (dia a dia). */
export function lancamentosManuais({ obrigacoes, pessoas, competencia, ignorarIds = [], vinculos = [], valorDaConfig = null }) {
  const r = reconhecerManuais({ obrigacoes, pessoas, competencia, vinculos, valorDaConfig, ignorarIds });
  const ativos = r.itens.filter((i) => i.estado !== ESTADO_MANUAL.CANCELADO);
  const achadas = ativos.filter((i) => i.cobre).map((i) => ({ obrigacaoId: i.obrigacaoId, colaboradorId: i.vinculo.colaboradorId, tipo: i.tipo, valorCentavos: i.valorCentavos, descricao: i.descricao, situacao: i.estado, inicio: i.dias[0], fim: i.dias.at(-1), dias: i.dias }));
  const semPeriodo = ativos.filter((i) => i.diasStatus === "SEM_PERIODO").map((i) => ({ obrigacaoId: i.obrigacaoId, colaboradorId: i.vinculo.colaboradorId ?? null, tipo: i.tipo, valorCentavos: i.valorCentavos, descricao: i.descricao, situacao: i.estado }));
  return { achadas, semPeriodo, cobertos: r.cobertos, bloqueados: r.bloqueados, itens: r.itens, pendentes: r.pendentes, sobreposicoes: r.sobreposicoes, resumo: r.resumo };
}
