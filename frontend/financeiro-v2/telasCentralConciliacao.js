// 11/12/2026 — Central de Conciliação Inteligente 3.0: a MESMA inteligência do motor (PR #313), apresentada como estação de trabalho.
// Funções PURAS: dados do servidor → HTML escapado. Nenhuma conta financeira nova aqui: valores, situações, níveis e evidências chegam
// prontos do backend. A tela só ORGANIZA (fila por categoria, sugestão na linha, comparação lado a lado) e nunca grava por conta própria:
// toda ação continua sendo o formulário oficial do painel (confirmação, CSRF, permissões e flags do servidor).
import { dataBR, esc, moeda } from "./formatar.js";
import { conciliacaoBancaria, ordenarLinhas, PENDENTE } from "./telasConciliacaoBancaria.js";

export const NIVEL = { COMPROVADA: ["Comprovada", "ok"], PROVAVEL: ["Provável", "info"], AMBIGUA: ["Ambígua", "alerta"], AGRUPADA: ["Agrupada", "info"], DIVERGENTE: ["Divergente", "erro"] };
const SEM_CORRESP = ["Sem correspondência", "neutro"];
const CONCILIADA = (l) => ["CONCILIADA", "REGISTRADA_CONCILIADA"].includes(l.situacao);
const PEND_VINC = (l) => l.situacao === "PENDENTE_VINCULO";
const CREDITO_PLATAFORMA = new Set(["RECEBIVEL_NAO_CADASTRADO", "REPASSE_PLATAFORMA", "ANTECIPACAO"]);
const valor = (c) => `<span class="${c < 0 ? "valor valor--negativo" : "valor"}">${esc(moeda(c))}</span>`;
const assinado = (l) => (l.sentido === "SAIDA" ? -l.valorCentavos : l.valorCentavos);
const pode = (ctx, p) => (ctx?.permissoes ?? []).includes(`financeiro_v2.${p}`);

/** Descrição bancária curta: tira o "( Doc.: … )" e o prefixo repetido do favorecido; o texto completo continua no painel. */
export function historicoCurto(l) {
  const h = String(l.historico ?? "").replace(/\s*\(\s*Doc\.?:.*$/i, "").replace(/\s+/g, " ").trim();
  return h.length > 58 ? `${h.slice(0, 57)}…` : h;
}

/**
 * Categorias da fila. Cada uma é um FILTRO real sobre as linhas do motor (nada é recalculado). Uma linha pode estar em mais de uma
 * categoria (ex.: "parciais" são divergências); por isso a fila nunca soma categorias e avisa quando há sobreposição.
 */
export const CATEGORIAS = [
  { id: "visao", rotulo: "Visão geral", tom: "neutro", prioridade: null, ajuda: "Todas as linhas do extrato no período.", pertence: (l) => l.situacao !== "DESCARTADA" },
  { id: "prontas", rotulo: "Prontas para conciliar", tom: "ok", prioridade: "Alta", ajuda: "Favorecido e valor iguais a UM pagamento já registrado. Podem entrar no lote.", pertence: (l) => PEND_VINC(l) && l.classe === "COMPROVADA" },
  { id: "provaveis", rotulo: "Correspondências prováveis", tom: "info", prioridade: "Alta", ajuda: "Faltam evidências de identidade: conferir o comprovante.", pertence: (l) => PEND_VINC(l) && l.classe === "PROVAVEL" },
  { id: "agrupadas", rotulo: "Conciliações agrupadas", tom: "info", prioridade: "Média", ajuda: "Uma linha que paga várias contas (ou o contrário), com soma exata.", pertence: (l) => PEND_VINC(l) && l.classe === "AGRUPADA" },
  { id: "parciais", rotulo: "Pagamentos parciais", tom: "alerta", prioridade: "Média", ajuda: "Mesmo favorecido, valor do banco menor que o saldo da conta registrada.", pertence: (l) => PEND_VINC(l) && l.classe === "DIVERGENTE" && (l.candidatos?.[0]?.diferencaCentavos ?? 0) < 0 },
  { id: "ambiguas", rotulo: "Correspondências ambíguas", tom: "alerta", prioridade: "Média", ajuda: "Mais de um pagamento compatível: escolher qual é.", pertence: (l) => PEND_VINC(l) && l.classe === "AMBIGUA" },
  { id: "divergencias", rotulo: "Divergências", tom: "erro", prioridade: "Média", ajuda: "Mesmo favorecido com valor diferente (mesmo critério da tela anterior), ou divergência já registrada.", pertence: (l) => l.situacao !== "DESCARTADA" && !CONCILIADA(l) && (l.classe === "DIVERGENTE" || Boolean(l.divergenciaRegistrada)) },
  { id: "duplicidades", rotulo: "Possíveis duplicidades", tom: "erro", prioridade: "Alta", ajuda: "Registros no sistema além do que o extrato mostra (podem afetar o saldo). Conferir o comprovante antes de cancelar.", especial: "duplicados" },
  { id: "transferencias", rotulo: "Transferências entre contas", tom: "info", prioridade: "Baixa", ajuda: "Pela leitura do histórico: movimentação entre contas da mesma empresa.", pertence: (l) => ((l.classificacao?.codigo ?? l.sugestaoClassificacao) === "TRANSFERENCIA_PROPRIA" || l.credito?.origem === "TRANSFERENCIA") && l.situacao !== "DESCARTADA" },
  { id: "entreEmpresas", rotulo: "Operações entre empresas", tom: "info", prioridade: "Média", ajuda: "Pela leitura do histórico: movimentação entre empresas do grupo. A finalidade só vale quando confirmada.", pertence: (l) => ((l.classificacao?.codigo ?? l.sugestaoClassificacao) === "ENTRE_EMPRESAS" || l.credito?.origem === "GRUPO") && l.situacao !== "DESCARTADA" },
  { id: "recebiveis", rotulo: "Recebíveis não localizados", tom: "alerta", prioridade: "Média", ajuda: "Crédito de plataforma/adquirente sem recebível cadastrado. Falta o relatório oficial.", pertence: (l) => Boolean(l.credito) && !CONCILIADA(l) && CREDITO_PLATAFORMA.has(l.credito.categoria) },
  { id: "semOrigem", rotulo: "Créditos sem origem comprovada", tom: "alerta", prioridade: "Média", ajuda: "Crédito pendente cuja origem o texto do extrato não comprova (inclui devoluções a confirmar).", pertence: (l) => Boolean(l.credito) && !CONCILIADA(l) && (["SEM_ORIGEM", "ORIGEM_PROVAVEL"].includes(l.credito.categoria) || l.credito.origem === "DEVOLUCAO") },
  { id: "debitosSemClass", rotulo: "Débitos sem classificação", tom: "neutro", prioridade: "Baixa", ajuda: "Saídas registradas ou a registrar que ainda não têm classificação gerencial.", pertence: (l) => Boolean(l.semClassificacao) && l.sentido === "SAIDA" },
  { id: "aRegistrar", rotulo: "Movimentações a registrar", tom: "neutro", prioridade: "Média", ajuda: "Linha do extrato que ainda não existe como movimentação bancária.", pertence: (l) => l.situacao === "PENDENTE_REGISTRO" },
  { id: "conciliadas", rotulo: "Conciliadas", tom: "ok", prioridade: null, ajuda: "Já ligadas a um pagamento/recebimento registrado.", pertence: CONCILIADA },
  { id: "historico", rotulo: "Histórico", tom: "neutro", prioridade: null, ajuda: "Conciliações do período e vínculos desfeitos.", pertence: (l) => CONCILIADA(l) || Boolean(l.desfeito) },
];
export const categoriaPorId = (id) => CATEGORIAS.find((c) => c.id === id) ?? CATEGORIAS[0];

/** Quantidade e valor de cada categoria (sem somar categorias entre si) + quais se sobrepõem a outra. */
export function resumoDaFila(d) {
  const linhas = d.linhas ?? [];
  const noMax = new Map(); // propostaId → quantas categorias (exceto visão/histórico) a contêm
  const membros = {};
  for (const c of CATEGORIAS) {
    if (c.especial) continue;
    membros[c.id] = linhas.filter(c.pertence);
    if (!["visao", "historico"].includes(c.id)) for (const l of membros[c.id]) noMax.set(l.propostaId, (noMax.get(l.propostaId) ?? 0) + 1);
  }
  const out = {};
  for (const c of CATEGORIAS) {
    if (c.especial === "duplicados") {
      const g = d.duplicados ?? [];
      out[c.id] = { quantidade: g.length, valorCentavos: g.reduce((t, x) => t + x.valorCentavos * Math.max(0, x.registros.length - x.linhasNoExtrato), 0), sobrepoe: false, unidade: "grupo(s)" };
      continue;
    }
    const m = membros[c.id];
    out[c.id] = { quantidade: m.length, valorCentavos: m.reduce((t, l) => t + l.valorCentavos, 0), sobrepoe: !["visao", "historico", "conciliadas"].includes(c.id) && m.some((l) => (noMax.get(l.propostaId) ?? 0) > 1), unidade: "linha(s)" };
  }
  return out;
}

/** O MOTIVO de não haver candidato (nunca um texto genérico): vem do crédito/classificação/divergência que o motor já calculou. */
export function sugestaoDaLinha(l) {
  const nivel = l.classe && NIVEL[l.classe] ? NIVEL[l.classe] : SEM_CORRESP;
  if (CONCILIADA(l)) return { texto: l.situacao === "CONCILIADA" ? "Vinculada a pagamento já registrado." : "Registrada, com baixa/liquidação.", acao: null, nivel: ["Conciliada", "ok"], motivo: false };
  if (l.situacao === "DESCARTADA") return { texto: "Descartada.", acao: null, nivel: ["Descartada", "neutro"], motivo: false };
  if (l.parDeEstorno) return { texto: "Par de pagamento e estorno no mesmo dia: efeito líquido zero.", acao: "Nada a reconhecer.", nivel: ["Estorno pareado", "neutro"], motivo: false };
  if (PEND_VINC(l) && l.candidatos?.length) {
    const c = l.candidatos[0];
    const quem = (c.pagamentos ?? []).map((p) => p.contraparte).filter(Boolean)[0] ?? c.descricao ?? "pagamento registrado";
    const dif = c.diferencaCentavos ? ` · diferença ${moeda(Math.abs(c.diferencaCentavos))}` : "";
    const mais = l.candidatos.length > 1 ? ` · +${l.candidatos.length - 1} candidato(s)` : "";
    const ROT = { COMPROVADA: "Vincular ao pagamento existente", PROVAVEL: "Conferir o comprovante e vincular", AMBIGUA: "Escolher qual pagamento é este", AGRUPADA: "Conferir a soma e vincular", DIVERGENTE: "Conferir a diferença de valor" };
    return { texto: `${ROT[l.classe] ?? "Conferir"}: ${quem} · ${moeda(c.valorCentavos)} · ${dataBR(c.data)}${dif}${mais}`, titulo: ROT[l.classe] ?? "Conferir", detalhe: `${quem} · ${moeda(c.valorCentavos)} · ${dataBR(c.data).slice(0, 5)}${dif}${mais}`, acao: null, nivel, motivo: false };
  }
  if (l.divergenciaRegistrada) return { texto: `Divergência registrada: ${l.divergenciaRegistrada.motivo}`, acao: l.divergenciaRegistrada.documentoFaltante ? `Falta ${l.divergenciaRegistrada.documentoFaltante}` : "Aguardando documento.", nivel: ["Divergente", "erro"], motivo: true };
  const cls = l.classificacao?.codigo ?? l.sugestaoClassificacao;
  if (l.credito && !CONCILIADA(l)) {
    const c = l.credito;
    const MOTIVO = {
      RECEBIVEL_NAO_CADASTRADO: "Recebível ainda não cadastrado", REPASSE_PLATAFORMA: "Repasse de plataforma: recebível correspondente não localizado", ANTECIPACAO: "Antecipação provável: agenda de recebíveis necessária",
      CONTA_PROPRIA: "Possível transferência bancária de conta própria ou entre empresas", ORIGEM_PROVAVEL: "Origem provável, ainda sem documento", SEM_ORIGEM: "Identidade do favorecido não confirmada",
    };
    return { texto: MOTIVO[c.categoria] ?? c.rotulo, acao: c.documentoNecessario ? `Documento necessário: ${c.documentoNecessario}` : "Conferir o extrato da conta de origem.", nivel: SEM_CORRESP, motivo: true };
  }
  if (cls === "TRANSFERENCIA_PROPRIA" || cls === "ENTRE_EMPRESAS") return { texto: "Possível transferência bancária", acao: cls === "ENTRE_EMPRESAS" ? "Confirmar a finalidade (só vale confirmada)." : "Confirmar no extrato da outra conta.", nivel: SEM_CORRESP, motivo: true };
  if (l.situacao === "REGISTRADA" && l.sentido === "SAIDA") return { texto: "Registrada no banco: conferir se alguma conta a pagar é esta saída", acao: l.acaoSugerida ?? null, nivel: SEM_CORRESP, motivo: true };
  if (l.sentido === "SAIDA") return { texto: "Nenhuma obrigação compatível encontrada", acao: l.acaoSugerida ?? "Registrar a movimentação e classificar.", nivel: SEM_CORRESP, motivo: true };
  return { texto: "Nenhum candidato com valor e identidade compatíveis", acao: l.acaoSugerida ?? null, nivel: SEM_CORRESP, motivo: true };
}

/** O que fazer primeiro: calculado das contagens reais; nada aparece quando a quantidade é zero. */
export function orientacoes(d, fila, ctx = {}) {
  const lista = [];
  const q = (id) => fila[id]?.quantidade ?? 0;
  const v = (id) => fila[id]?.valorCentavos ?? 0;
  const lote = pode(ctx, "conciliar");
  if (q("prontas")) lista.push({ cat: "prontas", tom: "ok", texto: `${q("prontas")} correspondência(s) comprovada(s) aguardando revisão (${moeda(v("prontas"))}).`, acao: lote ? { rotulo: "Revisar lote", detalhe: `cb-lote:${d.conta.id}|${d.periodo.inicio}|${d.periodo.fim}` } : null });
  if (q("provaveis")) lista.push({ cat: "provaveis", tom: "info", texto: `${q("provaveis")} pagamento(s) provável(is) precisam de confirmação (${moeda(v("provaveis"))}).` });
  if (q("duplicidades")) lista.push({ cat: "duplicidades", tom: "erro", texto: `${q("duplicidades")} possível(is) duplicidade(s) podem afetar o saldo registrado (${moeda(v("duplicidades"))} além do extrato).` });
  if (q("agrupadas")) lista.push({ cat: "agrupadas", tom: "info", texto: `${q("agrupadas")} conciliação(ões) agrupada(s) para conferir a soma.` });
  if (q("divergencias")) lista.push({ cat: "divergencias", tom: "erro", texto: `${q("divergencias")} divergência(s) de valor ou de documento.` });
  if (q("recebiveis")) lista.push({ cat: "recebiveis", tom: "alerta", texto: `${q("recebiveis")} crédito(s) de plataforma/adquirente sem recebível cadastrado: falta documentação oficial (${moeda(v("recebiveis"))}).` });
  return lista;
}

/** Composição da diferença: só o que o backend sabe (nada é ajustado). O "restante" é a conta que sobra, nunca um ajuste. */
export function composicaoDaDiferenca(d) {
  const s = d.saldos; if (!s || s.diferencaCentavos === null || s.diferencaCentavos === undefined) return null;
  const e = s.explicacao ?? {};
  const aRegistrar = e.aRegistrarCentavos ?? 0;
  const semLinha = -(e.semLinhaCentavos ?? 0); // efeito de um registro sem linha no extrato sobre (extrato − sistema)
  const restante = s.diferencaCentavos - aRegistrar - semLinha;
  const divergentes = (d.linhas ?? []).filter((l) => PEND_VINC(l) && l.classe === "DIVERGENTE");
  const sem = (d.transferenciasEEstornos?.transferenciasSemPar ?? []);
  return { diferenca: s.diferencaCentavos, aRegistrar, semLinha, restante, qtdSemLinha: e.quantidadeSemLinha ?? 0, qtdDuplicidades: e.quantidadeDuplicidades ?? 0, duplicidadeCentavos: e.duplicidadesCentavos ?? 0,
    divergentes: { quantidade: divergentes.length, valorCentavos: divergentes.reduce((t, l) => t + l.valorCentavos, 0) }, transferenciasSemPar: sem.length };
}

// ───────────────────────── HTML ─────────────────────────
const selo = (rotulo, tom) => `<span class="selo selo--${tom}">${esc(rotulo)}</span>`;
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
/** Ícones de traço (24×24, currentColor): conjunto único e discreto; nenhum emoji. */
const ICONES = {
  resolver: '<path d="M20 6 9 17l-5-5"/>', investigar: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  fluxos: '<path d="M7 7h13m0 0-3-3m3 3-3 3M17 17H4m0 0 3-3m-3 3 3 3"/>', concluidas: '<path d="M4 7h16M6 7v11a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7M9 11h6M9 4h6"/>',
  guiada: '<path d="M5 12h14m0 0-5-5m5 5-5 5"/>', mais: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  esq: '<path d="m15 6-6 6 6 6"/>', dir: '<path d="m9 6 6 6-6 6"/>', cadeado: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>', olho: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/>',
};
const ico = (n) => `<svg class="ico" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONES[n] ?? ""}</svg>`;
const textoCompetencia = (d) => {
  const [a, m] = d.periodo.inicio.split("-"); const mesmo = d.periodo.inicio.slice(0, 7) === d.periodo.fim.slice(0, 7);
  return mesmo ? `${MESES[Number(m) - 1]} de ${a}` : `${dataBR(d.periodo.inicio)} a ${dataBR(d.periodo.fim)}`;
};

function cabecalho(d, ctx) {
  const atualizado = d.atualizadoEm ? `Atualizado em ${dataBR(String(d.atualizadoEm).slice(0, 10))} às ${String(d.atualizadoEm).slice(11, 16)}` : "";
  const MODOS = [["inteligente", "Inteligente"], ["guiado", "Guiado"], ["extrato", "Extrato"]];
  const haPend = (d.linhas ?? []).some(PENDENTE);
  const somenteLeitura = d.recursos?.escritas === false;
  const emAndamento = Boolean(ctx.guia && (ctx.guia.vistas.length || ctx.guia.puladas.length));
  const principal = haPend && ctx.modo !== "guiado" ? `<button type="button" class="botao botao--primario cc-principal" data-cc-guiada>${ico("guiada")}${emAndamento ? "Continuar conciliação guiada" : "Iniciar conciliação guiada"}</button>` : "";
  return `<header class="cc-cab"><div class="cc-cab__id"><h1>Conciliação Inteligente</h1>
<ul class="cc-ctx" aria-label="Contexto desta conciliação">${ctx.unidadeNome ? `<li class="cc-ctx__forte">${esc(ctx.unidadeNome)}</li>` : ""}<li>${esc(d.conta.nome)}</li><li class="cc-ctx__comp" title="Período conciliado: ${esc(dataBR(d.periodo.inicio))} a ${esc(dataBR(d.periodo.fim))}">Competência ${esc(textoCompetencia(d))}</li>${atualizado ? `<li class="cc-ctx__att">${esc(atualizado)}</li>` : ""}</ul></div>
<form class="cc-periodo" data-filtro-local="conciliacao-bancaria" aria-label="Conta e período"><label>Conta <select name="conta">${(d.contas ?? []).map((c) => `<option value="${esc(c.id)}"${c.id === d.conta.id ? " selected" : ""}>${esc(c.nome)}</option>`).join("")}</select></label><label>De <input type="date" name="inicio" value="${esc(d.periodo.inicio)}" required></label><label>Até <input type="date" name="fim" value="${esc(d.periodo.fim)}" required></label><button type="submit" class="botao botao--pequeno">Aplicar</button></form>
<div class="cc-barra"><div class="cc-modos" role="group" aria-label="Modo de visualização">${MODOS.map(([k, r]) => `<button type="button" class="cc-modo" data-cc-modo="${k}" aria-pressed="${ctx.modo === k}">${esc(r)}</button>`).join("")}</div>
<div class="cc-barra__acoes">${somenteLeitura ? `<span class="cc-ro" title="As escritas estão desligadas no servidor nesta fase: você pode revisar tudo, mas nada é gravado.">${ico("cadeado")}Somente leitura</span>` : ""}${principal}
<details class="cc-menu"><summary class="botao cc-menu__btn" aria-label="Mais ações" title="Mais ações">${ico("mais")}</summary><div class="cc-menu__lista">${haPend ? '<button type="button" data-cb-proxima>Próxima pendência</button>' : ""}<button type="button" data-cb-exportar>Exportar CSV</button><button type="button" data-cc-recarregar title="Relê esta tela do servidor (descarta os dados guardados por alguns instantes)">Atualizar dados</button></div></details>
<span class="nota" role="status" aria-live="polite" data-cb-proxima-msg></span></div></header>`;
}

function faixaResumo(d, ctx) {
  const s = d.saldos; if (!s) return "";
  const i = d.indicadores; const total = d.totalLinhas ?? (d.linhas ?? []).length;
  const dif = s.diferencaCentavos;
  const resolvidas = i ? total - i.pendentes.quantidade : 0;
  const pct = total ? Math.round((resolvidas / total) * 100) : 0;
  const tomDif = dif === 0 ? "ok" : dif === null ? "neutro" : "alerta";
  return `<section class="cc-resumo" aria-label="Resumo financeiro da conta">
<div class="cc-kpi"><span class="cc-kpi__rot">Saldo bancário</span><span class="cc-kpi__val">${s.finalOficialCentavos === null ? "—" : valor(s.finalOficialCentavos)}</span><span class="cc-kpi__sub">no extrato${s.dataFinalOficial ? ` em ${esc(dataBR(s.dataFinalOficial))}` : ""}${s.inicialOficialCentavos === null ? "" : ` · inicial ${esc(moeda(s.inicialOficialCentavos))}`}</span></div>
<div class="cc-kpi"><span class="cc-kpi__rot">Saldo registrado</span><span class="cc-kpi__val">${valor(s.finalRegistradoCentavos)}</span><span class="cc-kpi__sub">${s.origemDoSaldoRegistrado === "SALDO_INFORMADO_MAIS_MOVIMENTACOES" ? "saldo informado + movimentações" : "só movimentações"} · inicial ${esc(moeda(s.inicialRegistradoCentavos))}</span></div>
<button type="button" class="cc-kpi cc-kpi--dif cc-kpi--${tomDif}" data-cc-diff aria-expanded="${ctx.compAberta ? "true" : "false"}"><span class="cc-kpi__rot">Diferença a regularizar</span><span class="cc-kpi__val">${dif === null ? "—" : valor(dif)}</span><span class="cc-kpi__sub">${dif === 0 ? "o sistema reproduz o extrato" : "ver a composição"} ${ico("chevron")}</span></button>
<div class="cc-kpi cc-kpi--prog" role="group" aria-label="Progresso da conciliação"><span class="cc-kpi__rot">Progresso da conciliação</span><span class="cc-kpi__val"><strong>${pct}%</strong><span class="cc-prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></span></span><span class="cc-kpi__sub">${i ? `${esc(String(i.conciliadas.quantidade))} conciliadas · ${esc(String(i.pendentes.quantidade))} pendentes` : ""} · ${esc(String(total))} movimentações</span></div>
</section>${ctx.compAberta ? composicao(d) : ""}`;
}

function composicao(d) {
  const c = composicaoDaDiferenca(d); if (!c) return "";
  const lin = (rot, v, nota) => `<li><span>${esc(rot)}${nota ? `<span class="nota">${esc(nota)}</span>` : ""}</span>${v === null ? "<span>—</span>" : valor(v)}</li>`;
  return `<section class="cc-comp" aria-label="Composição da diferença"><h2>De onde vem a diferença de ${esc(moeda(c.diferenca))}</h2>
<ul>${lin("Movimentações do extrato ainda não registradas", c.aRegistrar, "efeito direto na diferença")}
${lin("Pagamentos registrados sem linha no extrato", c.semLinha, `${c.qtdSemLinha} registro(s), inclusive pagamentos manuais`)}
${lin("Restante ainda não explicado", c.restante, "saldo inicial, outras contas, datas fora do período ou itens não identificados")}</ul>
<p class="nota">Indícios (não entram na conta acima, pois podem se sobrepor): ${esc(String(c.qtdDuplicidades))} possível(is) duplicidade(s) (${esc(moeda(c.duplicidadeCentavos))}) · ${esc(String(c.divergentes.quantidade))} divergência(s) de valor (${esc(moeda(c.divergentes.valorCentavos))}) · ${esc(String(c.transferenciasSemPar))} transferência(s) sem par nesta conta.</p>
<p class="nota">Nada é ajustado para fechar o saldo.</p></section>`;
}

/** Grupos da fila (nenhum soma categorias: cada linha mostra a própria quantidade e o próprio valor reais). */
export const GRUPOS = [
  { id: "resolver", rotulo: "Resolver agora", cats: ["prontas", "provaveis", "agrupadas", "parciais"] },
  { id: "investigar", rotulo: "Investigar", cats: ["ambiguas", "divergencias", "duplicidades", "aRegistrar"] },
  { id: "fluxos", rotulo: "Recebimentos e transferências", cats: ["recebiveis", "semOrigem", "debitosSemClass", "transferencias", "entreEmpresas"] },
  { id: "concluidas", rotulo: "Concluídas e histórico", cats: ["conciliadas", "historico"] },
];
export function grupoAberto(ctx, g, fila) {
  const x = ctx.grupos?.[g.id]; if (typeof x === "boolean") return x;
  return g.id !== "concluidas" && g.cats.some((c) => fila[c]?.quantidade) || g.cats.includes(ctx.cat);
}
export function filaCentral(d, ctx) {
  const fila = resumoDaFila(d);
  const algumaSobrepoe = Object.values(fila).some((x) => x.sobrepoe);
  const ocultar = Boolean(ctx.ocultarVazias);
  const visivel = (c) => !ocultar || fila[c.id].quantidade > 0 || ctx.cat === c.id;
  const item = (c) => {
    const x = fila[c.id];
    const vazia = !x.quantidade;
    return `<li><button type="button" class="cc-cat${ctx.cat === c.id ? " cc-cat--ativa" : ""}${vazia ? " cc-cat--vazia" : ""}" data-cc-cat="${c.id}" aria-pressed="${ctx.cat === c.id}" title="${esc(c.ajuda)}">
<span class="cc-cat__rot">${esc(c.rotulo)}${c.prioridade === "Alta" && !vazia ? ` <span class="cc-cat__dot" role="img" aria-label="prioridade alta" title="Prioridade alta"></span>` : ""}${x.sobrepoe ? ' <span class="cc-cat__sob" title="Algumas linhas também aparecem em outra categoria">∩</span>' : ""}</span>
<span class="cc-cat__qtd">${esc(String(x.quantidade))}</span>${vazia ? "" : `<span class="cc-cat__val">${esc(moeda(x.valorCentavos))}</span>`}</button></li>`;
  };
  const ocultas = ocultar ? CATEGORIAS.filter((c) => c.id !== "visao" && !visivel(c)).length : 0;
  const grupo = (g) => {
    const aberto = grupoAberto(ctx, g, fila);
    const comItens = g.cats.filter((id) => fila[id]?.quantidade).length;
    const cats = g.cats.map(categoriaPorId).filter(visivel);
    if (!cats.length) return "";
    return `<section class="cc-grupo" data-grupo="${g.id}"><button type="button" class="cc-grupo__cab" data-cc-grupo="${g.id}" aria-expanded="${aberto}">${ico(g.id)}<span class="cc-grupo__rot">${esc(g.rotulo)}</span>${comItens ? `<span class="cc-grupo__marca" title="${comItens} categoria(s) com itens">${comItens}</span>` : ""}<span class="cc-grupo__seta" aria-hidden="true">${ico("chevron")}</span></button>${aberto ? `<ul>${cats.map((c) => item(c)).join("")}</ul>` : ""}</section>`;
  };
  const vazias = CATEGORIAS.filter((c) => c.id !== "visao" && !fila[c.id].quantidade).length;
  return `<nav class="cc-fila" aria-label="Fila inteligente"><div class="cc-fila__topo"><h2>Fila inteligente</h2><button type="button" class="cc-fila__fechar" data-cc-fila aria-label="Recolher a fila" title="Recolher a fila">${ico("esq")}</button></div>
<ul class="cc-fila__visao">${item(categoriaPorId("visao"))}</ul>
${GRUPOS.map(grupo).join("")}
<button type="button" class="cc-fila__vazias" data-cc-vazias aria-pressed="${ocultar}" title="Preferência guardada neste navegador. As categorias vazias continuam acessíveis.">${ocultar ? `Mostrar categorias vazias${ocultas ? ` (${ocultas})` : ""}` : `Ocultar categorias vazias${vazias ? ` (${vazias})` : ""}`}</button>
${algumaSobrepoe ? '<p class="cc-fila__nota"><span class="cc-cat__sob">∩</span> uma linha pode estar em mais de uma categoria: os totais não se somam.</p>' : ""}</nav>`;
}

function assistentePriorizacao(d, fila, ctx) {
  const o = orientacoes(d, fila, ctx);
  if (!o.length) return `<section class="cc-guia cc-guia--vazio"><strong>Nada urgente.</strong> Não há correspondências comprovadas, prováveis, duplicidades ou divergências aguardando.</section>`;
  const [primeiro, ...resto] = o;
  const curto = { prontas: "comprovada(s)", provaveis: "provável(is)", duplicidades: "duplicidade(s)", agrupadas: "agrupada(s)", divergencias: "divergência(s)", recebiveis: "recebível(is) sem cadastro" };
  const btn = (x) => (x.acao ? `<button type="button" class="botao botao--pequeno botao--primario" data-detalhe="${esc(x.acao.detalhe)}">${esc(x.acao.rotulo)}</button>` : `<button type="button" class="botao botao--pequeno" data-cc-cat="${x.cat}">Ver</button>`);
  return `<section class="cc-guia cc-guia--${primeiro.tom}" aria-label="Próxima ação recomendada"><div class="cc-guia__prox"><span class="cc-guia__rot">Recomendado</span><span class="cc-guia__txt">${esc(primeiro.texto)}</span>${btn(primeiro)}</div>
${resto.length ? `<div class="cc-guia__outras"><span class="nota">Depois:</span>${resto.map((x) => `<button type="button" class="cc-chip" data-cc-cat="${x.cat}" title="${esc(x.texto)}"><strong>${esc(String(fila[x.cat].quantidade))}</strong> ${esc(curto[x.cat] ?? x.cat)}</button>`).join("")}</div>` : ""}</section>`;
}

/** Em telas estreitas a lista começa curta (páginas de 40) para a página não virar um rolo de milhares de pixels. */
const passoDaLista = () => (typeof innerWidth === "number" && innerWidth < 1100 ? 40 : 150);
const nomeCompleto = (l) => l.favorecido ?? l.historico ?? "";
function linhaDaLista(l, ctx) {
  const s = sugestaoDaLinha(l);
  const sel = ctx.selecionada === l.propostaId;
  const titulo = s.titulo ?? s.texto; const detalhe = s.detalhe ?? s.acao ?? "";
  const completo = [nomeCompleto(l), l.historico && l.historico !== nomeCompleto(l) ? l.historico : ""].filter(Boolean).join(" — ");
  return `<li><button type="button" class="cc-row cc-row--${esc(l.situacao.toLowerCase())}${sel ? " cc-row--sel" : ""}${l.sentido === "SAIDA" ? " cc-row--saida" : " cc-row--entrada"}" data-detalhe="cb-linha:${esc(l.propostaId)}" data-cc-linha="${esc(l.propostaId)}" aria-label="Abrir ${esc(nomeCompleto(l))}, ${esc(dataBR(l.data))}, ${esc(moeda(l.valorCentavos))}">
<span class="cc-row__data">${esc(dataBR(l.data).slice(0, 5))}</span>
<span class="cc-row__quem" title="${esc(completo)}"><strong>${esc(l.favorecido ?? historicoCurto(l))}</strong><span class="cc-row__hist">${esc(historicoCurto(l))}</span></span>
<span class="cc-row__valor">${valor(assinado(l))}</span>
<span class="cc-row__sug${s.motivo ? " cc-row__sug--motivo" : ""}" title="${esc([titulo, detalhe].filter(Boolean).join(" — "))}"><span class="cc-row__sugtit">${esc(titulo)}</span>${detalhe ? `<span class="cc-row__sugdet">${esc(detalhe)}</span>` : ""}</span>
<span class="cc-row__conf">${selo(s.nivel[0], s.nivel[1])}</span>
<span class="cc-row__sit">${esc(l.rotuloSituacao ?? "")}</span></button></li>`;
}

function listaDeDuplicidades(d) {
  const g = d.duplicados ?? [];
  if (!g.length) return '<p class="cc-vazio">Nenhuma possível duplicidade neste período.</p>';
  return `<p class="nota cc-nota-lista">O mesmo valor, na mesma data e sentido, registrado mais vezes do que o extrato mostra. Um deles pode ser duplicidade — conferir o comprovante antes de cancelar qualquer um. Nada é alterado aqui.</p>
<ul class="cc-dups">${g.map((x) => `<li class="cc-dup"><div class="cc-dup__topo"><strong>${esc(dataBR(x.data))} · ${esc(moeda(x.valorCentavos))}</strong>${selo(`${x.registros.length} registros · ${x.linhasNoExtrato} no extrato`, "erro")}</div>
<ul>${x.registros.map((r) => `<li><span>${esc((r.pagamentos ?? [])[0]?.contraparte ?? r.descricao)}<span class="nota"> · ${esc(r.fonte === "MANUAL" ? "lançamento manual" : r.fonte)}${r.pagamentos?.[0]?.descricao ? ` · ${esc(r.pagamentos[0].descricao)}` : ""}</span></span>${valor(r.valorCentavos)}</li>`).join("")}</ul></li>`).join("")}</ul>`;
}

export function linhasDaCategoria(d, catId, ordem = "data") {
  const c = categoriaPorId(catId);
  if (c.especial) return [];
  const base = (d.linhas ?? []).filter(c.pertence);
  if (catId === "historico" || catId === "conciliadas") return ordenarLinhas(base, "data-desc");
  return ordenarLinhas(base, ordem === "data" ? "situacao" : ordem);
}

export function listaCentral(d, ctx) {
  const c = categoriaPorId(ctx.cat);
  const busca = String(ctx.busca ?? "").trim().toUpperCase();
  let linhas = linhasDaCategoria(d, c.id, ctx.ordem);
  if (busca) linhas = linhas.filter((l) => `${l.favorecido ?? ""} ${l.historico}`.toUpperCase().includes(busca));
  const limite = ctx.limite ?? passoDaLista();
  const dens = ctx.densidade === "compacto" ? "compacto" : "confortavel";
  const cabCols = '<div class="cc-cols" aria-hidden="true"><span>Data</span><span>Movimentação</span><span class="cc-cols__r">Valor</span><span>Melhor sugestão</span><span>Confiança</span><span>Situação</span></div>';
  const corpo = c.especial === "duplicados" ? listaDeDuplicidades(d)
    : linhas.length ? `<ul class="cc-linhas cc-linhas--${dens}" data-cc-lista>${linhas.slice(0, limite).map((l) => linhaDaLista(l, ctx)).join("")}</ul>${linhas.length > limite ? `<div class="cc-mais"><button type="button" class="botao" data-cc-mais>Mostrar mais ${Math.min(passoDaLista(), linhas.length - limite)} (${esc(String(linhas.length - limite))} restantes)</button></div>` : ""}`
      : `<p class="cc-vazio">${busca ? "Nenhuma linha com essa busca nesta categoria." : `Nenhuma linha em “${esc(c.rotulo)}”.`}</p>`;
  const n = c.especial ? (d.duplicados ?? []).length : linhas.length;
  const densidade = c.especial ? "" : `<div class="cc-dens" role="group" aria-label="Densidade da lista">${[["compacto", "Compacto"], ["confortavel", "Confortável"]].map(([k, r]) => `<button type="button" data-cc-dens="${k}" aria-pressed="${dens === k}">${r}</button>`).join("")}</div>`;
  return `<section class="cc-lista" aria-label="${esc(c.rotulo)}"><div class="cc-lista__topo"><div class="cc-lista__tit"><h2>${esc(c.rotulo)} <span class="cc-lista__qtd">${esc(String(n))} ${c.especial ? "grupo(s)" : "linha(s)"}</span></h2><p class="nota">${esc(c.ajuda)}</p></div><div class="cc-lista__ferr">${densidade}
<label class="cc-busca"><span class="visualmente-oculto">Buscar favorecido ou histórico</span><input type="search" data-cc-busca value="${esc(ctx.busca ?? "")}" placeholder="Buscar favorecido ou histórico" autocomplete="off"></label></div>${linhas.length && !c.especial ? cabCols : ""}</div>${corpo}</section>`;
}

/** MODO GUIADO: uma pendência por vez, com o progresso da sessão. Entrar aqui não executa nada. */
const listaDeEvidencias = (l) => (Array.isArray(l.evidencias) ? l.evidencias : String(l.evidencias ?? "").split(",")).map((x) => String(x).trim().toLowerCase().replaceAll("_", " ")).filter(Boolean);
const FRASE_NIVEL = { COMPROVADA: "Favorecido e valor coincidem com um pagamento já registrado.", PROVAVEL: "Valor e data coincidem, mas a identidade do favorecido ainda não foi comprovada.", AMBIGUA: "Mais de um pagamento é compatível: é preciso escolher qual é.", AGRUPADA: "Vários registros somam exatamente o valor do banco.", DIVERGENTE: "O favorecido coincide, mas o valor do banco é diferente do registrado." };
function painelGuiado(d, ctx) {
  const g = ctx.guia ?? { vistas: [], puladas: [] };
  const pend = ordenarLinhas((d.linhas ?? []).filter(PENDENTE), "situacao");
  const atual = pend.find((l) => l.propostaId === g.atual) ?? pend.find((l) => !g.puladas.includes(l.propostaId) && !g.vistas.includes(l.propostaId)) ?? pend[0] ?? null;
  if (!atual) return '<section class="cc-guiado"><p class="cc-vazio">Não há pendências neste conjunto. Sessão concluída.</p><p class="cc-vazio"><button type="button" class="botao" data-cc-guia-encerrar>Voltar à visão inteligente</button></p></section>';
  const inicio = g.inicio ?? { conciliadas: 0, valorCentavos: 0 };
  const i = d.indicadores;
  const conciliadasAgora = Math.max(0, (i?.conciliadas.quantidade ?? 0) - inicio.conciliadas);
  const escritas = d.recursos?.escritas === false;
  const s = sugestaoDaLinha(atual);
  const pos = pend.indexOf(atual) + 1;
  const feitas = g.vistas.length + g.puladas.length; const baseSessao = feitas + pend.length; const pct = baseSessao ? Math.round((feitas / baseSessao) * 100) : 0;
  const evid = listaDeEvidencias(atual);
  const docs = [atual.credito?.documentoNecessario, atual.divergenciaRegistrada?.documentoFaltante, atual.semClassificacao && atual.sentido === "SAIDA" ? "classificação gerencial da saída" : null].filter(Boolean);
  const cont = (rot, n) => `<div class="cc-g-c"><strong>${esc(String(n))}</strong><span>${esc(rot)}</span></div>`;
  return `<section class="cc-guiado" aria-label="Conciliação guiada">
<div class="cc-g-topo"><div class="cc-g-pos"><span class="cc-g-rot">Conciliação guiada</span><strong>Pendência ${esc(String(pos))} de ${esc(String(pend.length))}</strong></div>
<div class="cc-g-prog"><span class="cc-prog" role="progressbar" aria-label="Progresso da sessão" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></span><span class="nota">${pct}% da sessão</span></div>
<div class="cc-g-conts">${cont("revisadas", g.vistas.length)}${cont("puladas", g.puladas.length)}${escritas ? "" : cont("conciliadas", conciliadasAgora)}</div></div>
<div class="cc-g-grade">
<article class="cc-g-mov" aria-label="Movimentação analisada"><span class="cc-g-rot">Movimentação analisada</span><span class="cc-g-valor">${valor(assinado(atual))}</span><strong class="cc-g-fav" title="${esc(nomeCompleto(atual))}">${esc(nomeCompleto(atual))}</strong><p class="cc-g-meta">${esc(dataBR(atual.data))} · ${atual.sentido === "SAIDA" ? "Saída" : "Entrada"} · ${esc(d.conta.nome)}</p><p class="cc-g-hist">${esc(historicoCurto(atual))}</p></article>
<article class="cc-g-sug cc-g-sug--${esc(s.nivel[1])}" aria-label="Melhor sugestão"><div class="cc-g-sug__topo"><span class="cc-g-rot">Melhor sugestão</span>${selo(s.nivel[0], s.nivel[1])}</div><strong class="cc-g-sug__tit">${esc(s.titulo ?? s.texto)}</strong>${s.detalhe || s.acao ? `<p class="cc-g-sug__det">${esc(s.detalhe ?? s.acao)}</p>` : ""}<p class="cc-g-sug__sit">${esc(atual.rotuloSituacao ?? "")}</p>
${FRASE_NIVEL[atual.classe] && PEND_VINC(atual) ? `<p class="cc-g-sug__por">${esc(FRASE_NIVEL[atual.classe])}</p>` : ""}</article></div>
<div class="cc-g-listas"><section><h3>Evidências</h3>${evid.length ? `<ul class="cc-g-chips">${evid.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>` : '<p class="nota">Sem evidências detalhadas para esta linha; abra a revisão para ver o comparativo.</p>'}</section>
<section><h3>Pendências documentais</h3>${docs.length ? `<ul class="cc-g-docs">${docs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : '<p class="nota">Nenhum documento pendente apontado.</p>'}</section>
<section><h3>Próxima ação</h3><p>${esc(s.acao ?? s.titulo ?? s.texto)}</p></section></div>
<div class="cc-g-nav"><button type="button" class="botao" data-cc-guia-voltar ${g.pilha?.length ? "" : "disabled"}>${ico("esq")}Anterior</button><button type="button" class="botao" data-cc-guia-pular="${esc(atual.propostaId)}">Pular</button><button type="button" class="botao" data-cc-guia-proxima="${esc(atual.propostaId)}">Próxima${ico("dir")}</button><span class="cc-g-esp"></span><button type="button" class="botao" data-cc-guia-encerrar>Encerrar sessão</button><button type="button" class="botao botao--primario" data-cc-guia-abrir="${esc(atual.propostaId)}" data-detalhe="cb-linha:${esc(atual.propostaId)}">Revisar esta pendência</button></div>
<p class="cc-g-teclas nota">Teclado: <kbd>←</kbd> anterior · <kbd>→</kbd> próxima · <kbd>P</kbd> pular · <kbd>Enter</kbd> abrir a revisão. Os atalhos só navegam; nenhuma gravação é feita sem a confirmação oficial.</p></section>`;
}

function semExtratoHtml(d) {
  return `<section class="cc-vazio-grande" role="status"><h2>Sem movimentações de extrato neste período</h2><p>A conta <strong>${esc(d.conta.nome)}</strong> não tem linhas de extrato entre ${esc(dataBR(d.periodo.inicio))} e ${esc(dataBR(d.periodo.fim))}. Escolha outro período acima ou importe o extrato desta conta.</p><p><a class="botao botao--pequeno" href="#/caixa-e-bancos">Ir para Extratos Bancários</a></p></section>`;
}

/** Tela principal (modos inteligente e guiado). O modo extrato continua sendo a tela tabular de sempre. */
export function centralInteligente(d, ctx = {}) {
  if (!d?.conta) return `<header class="cabecalho"><div><h1>Conciliação bancária</h1><p class="subtitulo">Nenhuma conta bancária cadastrada nesta unidade.</p></div></header>`;
  const fila = resumoDaFila(d);
  const c = { ...ctx, cat: ctx.cat ?? "visao", modo: ctx.modo ?? "inteligente" };
  const guiado = c.modo === "guiado";
  const semExtrato = (d.linhas ?? []).length === 0 && !(d.duplicados ?? []).length;
  return `<div class="cc cc--${esc(c.modo)}${ctx.filaRecolhida ? " cc--sem-fila" : ""}">
${cabecalho(d, c)}
${faixaResumo(d, c)}
<div class="cc-corpo">
<aside class="cc-col cc-col--fila">${filaCentral(d, c)}</aside>
<main class="cc-col cc-col--centro" data-cc-centro>${semExtrato ? semExtratoHtml(d) : guiado ? painelGuiado(d, c) : `${assistentePriorizacao(d, fila, c)}${listaCentral(d, c)}`}</main>
</div>
<button type="button" class="cc-fila-reabrir" data-cc-fila aria-label="Abrir a fila inteligente">Fila ›</button>
<p class="nota cc-rodape">${esc(d.aviso ?? "")}</p></div>`;
}

// ───────────────────── Assistente lateral (painel acoplado) ─────────────────────
const norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
const palavras = (s) => norm(s).split(/[^A-Z0-9]+/).filter((w) => w.length >= 4);
const docDoHistorico = (h) => /Doc\.?:\s*([^/)]+?)\s*(?:\/|\))/i.exec(String(h ?? ""))?.[1]?.trim() || null;

/** Candidato que o assistente compara: pagamento existente (vínculo) ou, na falta dele, a melhor conta em aberto do motor. */
export function melhorCandidato(d) {
  const l = d.linha;
  if (l.classe === "AGRUPADA" && l.candidatos?.length > 1) {
    const cs = l.candidatos; const datas = new Set(cs.map((c) => c.data)); const nomes = [...new Set(cs.map((c) => c.pagamentos?.[0]?.contraparte).filter(Boolean))];
    return { tipo: "AGRUPADO", valorCentavos: cs.reduce((t, c) => t + c.valorCentavos, 0), data: datas.size === 1 ? cs[0].data : null, favorecido: nomes.length === 1 ? nomes[0] : null, descricao: `${cs.length} pagamentos somados`, competencia: cs[0].pagamentos?.[0]?.competencia ?? null, categoria: null, situacao: "Registrados, não conciliados", documento: null, vencimento: null, fonte: cs[0].fonte };
  }
  if (l.candidatos?.length) { const c = l.candidatos[0]; const p = c.pagamentos?.[0]; return { tipo: "PAGAMENTO", valorCentavos: c.valorCentavos, data: c.data, favorecido: p?.contraparte ?? null, descricao: c.descricao, competencia: p?.competencia ?? null, categoria: p?.categoria ?? null, situacao: c.situacaoConciliacao === "NAO_CONCILIADA" ? "Registrado, não conciliado" : String(c.situacaoConciliacao ?? "").toLowerCase(), documento: null, vencimento: null, fonte: c.fonte }; }
  const s = d.inteligencia?.titulos?.sugestoes?.[0];
  if (s) { const c = s.candidato; return { tipo: "OBRIGACAO", valorCentavos: c.saldoCentavos ?? c.valorCentavos, valorOriginalCentavos: c.valorCentavos ?? null, data: c.vencimento ?? c.data ?? null, favorecido: c.contraparteNome ?? c.favorecido ?? null, descricao: c.descricao ?? null, competencia: c.competencia ?? null, categoria: c.categoria ?? null, situacao: "Em aberto", documento: null, vencimento: c.vencimento ?? null, nivel: s.nivel }; }
  return null;
}

export function comparacao(d) {
  const l = d.linha; const c = melhorCandidato(d);
  const doc = docDoHistorico(l.historico);
  const sinal = (ok) => (ok === null ? "desconhecido" : ok ? "igual" : "diferente");
  const campo = (rot, ext, sis, ok) => `<tr class="cc-cmp--${sinal(ok)}"><th scope="row">${esc(rot)}</th><td>${ext ?? '<span class="cc-nd">não informado</span>'}</td><td>${sis ?? '<span class="cc-nd">não informado</span>'}</td><td class="cc-cmp__flag" aria-label="${esc(sinal(ok))}">${ok === null ? "?" : ok ? "✓" : "≠"}</td></tr>`;
  if (!c) return `<section class="cc-cmp"><h3>Extrato × sistema</h3><div class="cc-cmp__vazio"><strong>Nenhum lançamento do sistema corresponde a esta linha.</strong><span class="nota">${esc(sugestaoDaLinha(l).texto)}</span></div></section>`;
  const difValor = c.valorCentavos === null ? null : l.valorCentavos - c.valorCentavos;
  const dias = c.data ? Math.round((Date.parse(l.data) - Date.parse(c.data)) / 86400000) : null;
  const pa = palavras(l.favorecido ?? l.historico); const pb = palavras(c.favorecido ?? "");
  const mesmoNome = !c.favorecido || !pa.length ? null : pb.some((w) => pa.includes(w));
  const comp = c.competencia ? String(c.competencia).slice(0, 7) : null;
  const mesmaComp = comp ? comp === l.data.slice(0, 7) : null;
  return `<section class="cc-cmp" aria-label="Comparação entre o extrato e o sistema"><h3>Extrato × sistema</h3>
<table class="cc-cmp__tab"><thead><tr><th></th><th scope="col">Extrato bancário</th><th scope="col">${c.tipo === "OBRIGACAO" ? "Conta em aberto (sugestão)" : "Sistema financeiro"}</th><th></th></tr></thead><tbody>
${campo("Valor", valor(assinado(l)), c.valorCentavos === null ? null : valor(l.sentido === "SAIDA" ? -c.valorCentavos : c.valorCentavos), difValor === null ? null : difValor === 0)}
${campo("Data", esc(dataBR(l.data)), c.data ? `${esc(dataBR(c.data))}${c.tipo === "OBRIGACAO" ? " (vencimento)" : ""}` : null, dias === null ? null : dias === 0)}
${campo("Favorecido", esc(l.favorecido ?? "—"), c.favorecido ? esc(c.favorecido) : null, mesmoNome)}
${campo("Documento", doc ? esc(doc) : null, c.documento ? esc(c.documento) : null, null)}
${campo("Competência", esc(`${l.data.slice(5, 7)}/${l.data.slice(0, 4)}`), comp ? esc(`${comp.slice(5, 7)}/${comp.slice(0, 4)}`) : null, mesmaComp)}
${campo("Saldo", l.saldoAposCentavos === null || l.saldoAposCentavos === undefined ? null : `${esc(moeda(l.saldoAposCentavos))} após`, c.tipo === "OBRIGACAO" && c.valorOriginalCentavos ? `original ${esc(moeda(c.valorOriginalCentavos))}` : null, null)}
${campo("Situação", esc(l.rotuloSituacao ?? ""), esc(c.situacao ?? ""), null)}
</tbody></table>
${difValor === null || difValor === 0 ? "" : `<p class="cc-cmp__dif">Diferença de valor: <strong>${esc(moeda(Math.abs(difValor)))}</strong> ${difValor < 0 ? "(o banco pagou menos que o registrado: possível pagamento parcial)" : "(o banco pagou mais que o registrado)"}</p>`}
<p class="cc-cmp__leg"><span class="cc-lg cc-lg--igual">✓ igual</span><span class="cc-lg cc-lg--diferente">≠ diferente</span><span class="cc-lg cc-lg--desconhecido">? desconhecido</span></p></section>`;
}

/** Composição do pagamento (agrupado ou parcial): só os valores que o motor já trouxe; a diferença é conta simples banco − soma. */
export function composicaoDoPagamento(d) {
  const l = d.linha; const cs = l.candidatos ?? [];
  if (!cs.length || !["AGRUPADA", "DIVERGENTE"].includes(l.classe)) return "";
  const soma = cs.reduce((t, c) => t + c.valorCentavos, 0);
  const itens = l.classe === "AGRUPADA" ? cs : cs.slice(0, 1);
  const somaItens = itens.reduce((t, c) => t + c.valorCentavos, 0);
  const dif = l.valorCentavos - somaItens;
  const entrada = l.sentido === "ENTRADA";
  const titulo = l.classe === "AGRUPADA" ? (entrada ? "Recebimento agrupado" : "Pagamento agrupado") : "Pagamento parcial ou com diferença";
  const linhas = itens.map((c) => `<li><span>${esc(c.pagamentos?.[0]?.contraparte ?? c.descricao ?? "registro")}<span class="nota"> · ${esc(dataBR(c.data))}</span></span>${valor(c.valorCentavos)}</li>`).join("");
  const valida = dif === 0 ? '<span class="selo selo--ok">Soma exata</span>' : `<span class="selo selo--${l.classe === "DIVERGENTE" && dif > 0 ? "alerta" : "erro"}">${dif > 0 ? "Banco maior que o registrado" : "Banco menor que o registrado"}</span>`;
  return `<section class="cc-agr" aria-label="Composição do pagamento"><h3>${esc(titulo)}</h3><ul class="cc-agr__itens">${linhas}</ul>
<dl class="cc-agr__tot"><div><dt>Valor no banco</dt><dd>${valor(assinado(l))}</dd></div><div><dt>Soma dos registros</dt><dd>${valor(l.sentido === "SAIDA" ? -somaItens : somaItens)}</dd></div><div><dt>${dif === 0 ? "Diferença" : "Diferença (residual)"}</dt><dd>${valor(dif)}</dd></div></dl>
<p class="cc-agr__val">${valida}${l.classe === "AGRUPADA" ? ' <span class="nota">A composição vem do motor; montar outra combinação livremente ainda não é suportado nesta tela.</span>' : ' <span class="nota">O residual só é baixado pelo fluxo oficial de pagamento parcial, com confirmação.</span>'}</p></section>`;
}

/** Evidências a favor e pontos de atenção da melhor sugestão (textos do motor; a pontuação não é exibida como probabilidade). */
export function evidencias(d) {
  const ia = d.inteligencia; const l = d.linha;
  const grupos = [ia?.pagamentos, ia?.titulos, ia?.entreEmpresas].filter(Boolean);
  const principal = grupos.map((g) => g.sugestoes?.[0]).find(Boolean);
  if (!principal) {
    const s = sugestaoDaLinha(l);
    const base = l.evidencias ? `Evidências da leitura: ${esc(String(l.evidencias).split(",").map((x) => x.trim().toLowerCase().replaceAll("_", " ")).filter(Boolean).join(", "))}.` : "";
    return `<section class="cc-evid"><h3>Evidências</h3><p class="nota">${s.motivo ? `Sem candidato: ${esc(s.texto)}.` : `${base || "Sem detalhamento adicional do motor."} Os pontos a favor e de atenção não foram detalhados para esta linha.`}</p></section>`;
  }
  const li = (e, a) => `<li class="cc-ev cc-ev--${a}"><span aria-hidden="true">${a === "a-favor" ? "✓" : "!"}</span> ${esc(e.texto)}</li>`;
  return `<section class="cc-evid"><h3>Evidências a favor</h3>${principal.favoraveis.length ? `<ul>${principal.favoraveis.map((e) => li(e, "a-favor")).join("")}</ul>` : '<p class="nota">Nenhuma evidência forte.</p>'}
<h3>Pontos de atenção</h3>${principal.contrarias.length ? `<ul>${principal.contrarias.map((e) => li(e, "contra")).join("")}</ul>` : '<p class="nota">Nenhum ponto de atenção apontado pelo motor.</p>'}</section>`;
}

/** Resumo (valor, data, favorecido, competência) da melhor correspondência: o que o operador vê ANTES da tabela completa. */
export function resumoDaComparacao(d) {
  const l = d.linha; const c = melhorCandidato(d); if (!c) return [];
  const pa = palavras(l.favorecido ?? l.historico); const pb = palavras(c.favorecido ?? "");
  const comp = c.competencia ? String(c.competencia).slice(0, 7) : null;
  const dias = c.data ? Math.round((Date.parse(l.data) - Date.parse(c.data)) / 86400000) : null;
  return [["Valor", c.valorCentavos === null || c.valorCentavos === undefined ? null : l.valorCentavos === c.valorCentavos],
    ["Data", dias === null ? null : dias === 0], ["Favorecido", !c.favorecido || !pa.length ? null : pb.some((w) => pa.includes(w))], ["Competência", comp ? comp === l.data.slice(0, 7) : null]];
}
/** Evidências estruturadas (para o assistente): a favor, pontos de atenção e se o motor detalhou. */
export function evidenciasDados(d) {
  const ia = d.inteligencia;
  const principal = [ia?.pagamentos, ia?.titulos, ia?.entreEmpresas].filter(Boolean).map((g) => g.sugestoes?.[0]).find(Boolean);
  if (!principal) return { favoraveis: [], contrarias: [], detalhado: false };
  return { favoraveis: (principal.favoraveis ?? []).map((e) => e.texto), contrarias: (principal.contrarias ?? []).map((e) => e.texto), detalhado: true };
}
const PASSOS = {
  COMPROVADA: ["Confirme valor e favorecido no comprovante.", "Vincule ao pagamento já registrado."],
  PROVAVEL: ["Abra o comprovante e confirme o favorecido.", "Se conferir, vincule ao pagamento; se não, escolha outra opção."],
  AMBIGUA: ["Compare os candidatos de \"Outras sugestões\".", "Escolha o pagamento correto ou marque que não é este."],
  AGRUPADA: ["Confira se a soma dos registros fecha com o banco.", "Vincule o conjunto pelo fluxo oficial de baixa agrupada."],
  DIVERGENTE: ["Confira a diferença entre o banco e o registrado.", "Registre o pagamento parcial ou a divergência, com documento."],
};
const nomeDoCandidato = (c) => c.contraparteNome ?? c.favorecido ?? c.pagamentos?.[0]?.contraparte ?? c.descricao ?? "registro";
function outrasSugestoes(d) {
  const l = d.linha; const ia = d.inteligencia; const itens = [];
  const grupos = [ia?.pagamentos, ia?.titulos, ia?.entreEmpresas].filter(Boolean);
  const principal = grupos.map((g) => g.sugestoes?.[0]).find(Boolean);
  const chave = (x) => `${x.nome}|${x.valor}|${x.data}`;
  const cand = (c) => ({ nome: nomeDoCandidato(c), valor: c.saldoCentavos ?? c.valorCentavos, data: c.vencimento ?? c.data });
  const melhor = melhorCandidato(d);
  const vistos = new Set(melhor ? [chave({ nome: melhor.favorecido ?? melhor.descricao ?? "registro", valor: melhor.valorCentavos, data: melhor.data })] : []);
  if (principal?.candidato) vistos.add(chave(cand(principal.candidato)));
  (l.candidatos ?? []).slice(1).forEach((c) => itens.push({ ...cand(c), nivel: null }));
  for (const g of grupos) for (const sg of g.sugestoes ?? []) { if (sg === principal) continue; itens.push({ ...cand(sg.candidato ?? {}), nivel: sg.nivel && NIVEL[sg.nivel] ? NIVEL[sg.nivel] : null }); }
  return itens.filter((x) => { const k = chave(x); if (vistos.has(k)) return false; vistos.add(k); return true; }).slice(0, 6);
}

/** Cabeçalho do painel: título, identificação da movimentação, posição na fila e navegação anterior/próxima. */
export function cabecaDoAssistente(d, ctx = {}) {
  const l = d.linha; const p = ctx.posicao;
  return `<div class="painel-cabeca cc-ass-cab"><div class="cc-ass-cab__t"><h2 id="painel-titulo">Assistente de conciliação</h2><p class="cc-ass-cab__id">${p ? `<strong>Pendência ${esc(String(p.n))} de ${esc(String(p.total))}</strong> · ` : ""}${esc(dataBR(l.data))} · ${esc(l.favorecido ?? historicoCurto(l))}</p></div>
<div class="cc-ass-nav"><button type="button" class="botao-icone" data-cb-anterior aria-label="Pendência anterior" title="Pendência anterior">${ico("esq")}</button><button type="button" class="botao-icone" data-cb-proxima aria-label="Próxima pendência" title="Próxima pendência">${ico("dir")}</button><button type="button" class="botao-fechar" data-fechar-painel aria-label="Fechar detalhe">×</button></div></div>`;
}

/** Corpo do assistente: movimentação → melhor sugestão → explicação → comparação (recolhida) → composição → outras sugestões. */
export function assistenteDaLinha(d, ctx = {}) {
  const l = d.linha; const s = sugestaoDaLinha(l); const c = melhorCandidato(d); const ev = evidenciasDados(d);
  const nivelTxt = s.nivel[0];
  const dif = c && c.valorCentavos !== null && c.valorCentavos !== undefined ? l.valorCentavos - c.valorCentavos : null;
  const mov = `<section class="cc-mov" aria-label="Movimentação bancária"><span class="cc-mov__rot">Movimentação bancária</span><span class="cc-mov__valor">${valor(assinado(l))}</span><strong class="cc-mov__fav" title="${esc(l.favorecido ?? l.historico)}">${esc(l.favorecido ?? historicoCurto(l))}</strong>
<dl class="cc-mov__meta"><div><dt>Data</dt><dd>${esc(dataBR(l.data))}</dd></div><div><dt>Sentido</dt><dd>${l.sentido === "SAIDA" ? "Saída" : "Entrada"}</dd></div><div><dt>Conta</dt><dd>${esc(ctx.contaNome ?? d.conta?.nome ?? "—")}</dd></div></dl></section>`;
  const melhor = c ? `<section class="cc-best cc-best--${esc(s.nivel[1])}" aria-label="Melhor sugestão"><div class="cc-best__topo"><span class="cc-best__rot">Melhor sugestão</span>${selo(nivelTxt, s.nivel[1])}</div>
<strong class="cc-best__tit">${esc(c.favorecido ?? c.descricao ?? "Registro do sistema")}</strong><p class="cc-best__sub">${esc(s.titulo ?? s.texto)}</p>
<dl class="cc-best__fatos"><div><dt>${c.tipo === "OBRIGACAO" ? "Saldo em aberto" : "Valor sugerido"}</dt><dd>${c.valorCentavos === null || c.valorCentavos === undefined ? "—" : valor(l.sentido === "SAIDA" ? -c.valorCentavos : c.valorCentavos)}</dd></div><div><dt>Diferença</dt><dd class="${dif ? "cc-neg" : ""}">${dif === null ? "—" : dif === 0 ? "Sem diferença" : esc(moeda(Math.abs(dif)))}</dd></div><div><dt>Situação</dt><dd>${esc(c.situacao ?? "—")}</dd></div></dl>
<p class="cc-best__acao"><span>Ação recomendada</span>${esc((PASSOS[l.classe] ?? [])[1] ?? s.acao ?? s.titulo ?? "Revise os dados abaixo.")}</p></section>`
    : `<section class="cc-best cc-best--neutro" aria-label="Melhor sugestão"><div class="cc-best__topo"><span class="cc-best__rot">Melhor sugestão</span>${selo(nivelTxt, s.nivel[1])}</div><strong class="cc-best__tit">${esc(s.titulo ?? s.texto)}</strong>${s.acao ? `<p class="cc-best__acao"><span>Ação recomendada</span>${esc(s.acao)}</p>` : ""}</section>`;
  const passos = PASSOS[l.classe] ?? (s.acao ? [s.acao] : []);
  const frase = PEND_VINC(l) ? (FRASE_NIVEL[l.classe] ?? null) : null;
  const expl = `<section class="cc-expl" aria-label="Explicação inteligente"><h3>Por que o sistema sugere isso</h3>${frase ? `<p class="cc-expl__frase">${esc(frase)}</p>` : s.motivo ? `<p class="cc-expl__frase">${esc(s.texto)}</p>` : ""}
<div class="cc-expl__cols"><div><h4>Evidências a favor</h4>${ev.favoraveis.length ? `<ul class="cc-ev-lista">${ev.favoraveis.map((t) => `<li class="cc-ev cc-ev--a-favor"><span aria-hidden="true">✓</span>${esc(t)}</li>`).join("")}</ul>` : `<p class="nota">${ev.detalhado ? "Nenhuma evidência forte." : "O motor não detalhou evidências para esta linha."}</p>`}</div>
<div><h4>Ainda precisa confirmar</h4>${ev.contrarias.length ? `<ul class="cc-ev-lista">${ev.contrarias.map((t) => `<li class="cc-ev cc-ev--contra"><span aria-hidden="true">!</span>${esc(t)}</li>`).join("")}</ul>` : `<p class="nota">${ev.detalhado ? "Nenhum ponto de atenção apontado." : "—"}</p>`}</div></div>
${passos.length ? `<div class="cc-expl__fazer"><h4>O que fazer</h4><ol>${passos.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></div>` : ""}</section>`;
  const resumo = resumoDaComparacao(d);
  const comp = `<details class="cc-det"><summary><span>Comparação detalhada extrato × sistema</span>${resumo.length ? `<span class="cc-det__chips">${resumo.map(([r, ok]) => `<span class="cc-cmp-chip cc-cmp-chip--${ok === null ? "desconhecido" : ok ? "igual" : "diferente"}" title="${esc(r)}: ${ok === null ? "desconhecido" : ok ? "igual" : "diferente"}">${esc(r)} ${ok === null ? "?" : ok ? "✓" : "≠"}</span>`).join("")}</span>` : ""}</summary>${comparacao(d)}</details>`;
  const outras = outrasSugestoes(d);
  const alt = outras.length ? `<section class="cc-outras" aria-label="Outras sugestões"><h3>Outras sugestões <span class="nota">${outras.length}</span></h3><ul>${outras.map((x) => `<li><span class="cc-outras__q"><strong>${esc(x.nome)}</strong><span class="nota">${x.data ? esc(dataBR(x.data)) : ""}</span></span><span class="cc-outras__v">${x.valor === null || x.valor === undefined ? "—" : valor(l.sentido === "SAIDA" ? -x.valor : x.valor)}${x.valor === null || x.valor === undefined ? "" : `<span class="nota">${x.valor === l.valorCentavos ? "mesmo valor" : `dif. ${esc(moeda(Math.abs(l.valorCentavos - x.valor)))}`}</span>`}</span>${x.nivel ? selo(x.nivel[0], x.nivel[1]) : ""}</li>`).join("")}</ul></section>` : "";
  return `<div class="cc-ass">${mov}${melhor}${expl}${comp}${composicaoDoPagamento(d)}${alt}<details class="cc-hist"><summary>Histórico bancário completo</summary><p>${esc(l.historico ?? "")}</p></details></div>`;
}

/** Rodapé fixo do painel: próxima ação sempre à vista. Em somente leitura, uma única indicação compacta. */
export function rodapeDoAssistente(d, ctx = {}) {
  const l = d.linha; const off = d.recursos?.escritas === false;
  const pagamento = l.situacao === "REGISTRADA_CONCILIADA" && l.movimentacao?.id ? `<button type="button" class="botao botao--pequeno" data-detalhe="pagamento:${esc(l.movimentacao.id)}">${off ? "Ver o pagamento" : "Ver o pagamento e reverter a baixa"}</button>` : "";
  return `<footer class="cc-ass-rod" aria-label="Ações do assistente"><div class="cc-ass-rod__esq">${off ? `<span class="cc-ro" title="Conciliar, rejeitar, classificar, registrar divergência, baixar e estornar estão desligados no servidor nesta fase.">${ico("cadeado")}Somente leitura</span>` : '<button type="button" class="botao botao--primario" data-cc-ir-acoes>Ir para as ações</button>'}${pagamento}</div>
<div class="cc-ass-rod__dir"><span class="nota" role="status" aria-live="polite" data-cb-proxima-msg></span><button type="button" class="botao${off ? " botao--primario" : ""}" data-cb-proxima>Próxima pendência${ico("dir")}</button></div></footer>`;
}

// ───────────────────── Eventos (delegação) ─────────────────────
/**
 * Trata os cliques próprios da Central 3.0. `ctx` traz o estado da página e os ganchos da aplicação (rerender/abrir). Devolve true quando
 * consumiu o evento. Nenhuma ação financeira passa por aqui: abrir linha, filtrar, trocar modo e navegar são só apresentação.
 */
export function tratarClique(e, app) {
  const t = e.target;
  const q = (s) => t.closest?.(s);
  const st = app.estado;
  const menu = q(".cc-menu__lista button"); if (menu) menu.closest("details").open = false;
  const vazias = q("[data-cc-vazias]");
  if (vazias) { st.cbOcultarVazias = !st.cbOcultarVazias; app.guardar("vazias", st.cbOcultarVazias ? "1" : "0"); app.rerender(); return true; }
  const dens = q("[data-cc-dens]");
  if (dens) { st.cbDensidade = dens.dataset.ccDens; app.guardar("densidade", st.cbDensidade); app.rerender(); return true; }
  const ir = q("[data-cc-ir-acoes]");
  if (ir) { const det = document.querySelector("#painel .cc-oficial"); if (det) { det.open = true; det.scrollIntoView({ behavior: "smooth", block: "start" }); } return true; }
  const linha = q("[data-cc-linha]");
  if (linha) { st.cbSel = linha.dataset.ccLinha; for (const x of document.querySelectorAll(".cc-row--sel")) x.classList.remove("cc-row--sel"); linha.classList.add("cc-row--sel"); const g = st.cbGuia; if (g && !g.vistas.includes(st.cbSel)) g.vistas.push(st.cbSel); return false; }
  const cat = q("[data-cc-cat]");
  if (cat) { st.cbCat = cat.dataset.ccCat; st.cbLimite = undefined; if (st.cbModo === "guiado") st.cbModo = "inteligente"; app.rerender(); return true; }
  const modo = q("[data-cc-modo]");
  if (modo) { st.cbModo = modo.dataset.ccModo; app.guardar("modo", st.cbModo); if (st.cbModo === "guiado") iniciarGuia(st); app.rerender(); return true; }
  if (q("[data-cc-guiada]")) { st.cbModo = "guiado"; iniciarGuia(st); app.guardar("modo", "guiado"); app.rerender(); return true; }
  if (q("[data-cc-diff]")) { st.cbCompAberta = !st.cbCompAberta; app.rerender(); return true; }
  if (q("[data-cc-mais]")) { st.cbLimite = (st.cbLimite ?? passoDaLista()) + passoDaLista(); app.rerender(); return true; }
  if (q("[data-cc-fila]")) { st.cbFilaRecolhida = !st.cbFilaRecolhida; app.guardar("fila", st.cbFilaRecolhida ? "0" : "1"); app.rerender(); return true; }
  if (q("[data-cc-recarregar]")) { app.recarregar(); return true; }
  const gr = q("[data-cc-grupo]");
  if (gr) { const id = gr.dataset.ccGrupo; const g = GRUPOS.find((x) => x.id === id); st.cbGrupos = { ...(st.cbGrupos ?? {}), [id]: !grupoAberto({ grupos: st.cbGrupos, cat: st.cbCat }, g, resumoDaFila(st.cbDados)) }; app.rerender(); return true; }
  const ant = q("[data-cc-guia-voltar]");
  if (ant) { const g = st.cbGuia ?? iniciarGuia(st); const volta = g.pilha.pop(); if (volta) { g.puladas = g.puladas.filter((x) => x !== volta); g.vistas = g.vistas.filter((x) => x !== volta); g.atual = volta; } app.rerender(); return true; }
  const prox = q("[data-cc-guia-proxima]");
  if (prox) { const g = st.cbGuia ?? iniciarGuia(st); const id = prox.dataset.ccGuiaProxima; g.pilha.push(id); if (!g.vistas.includes(id)) g.vistas.push(id); g.atual = null; app.rerender(); return true; }
  const lsel = q("[data-cc-lote-sel]"), ltodas = q("[data-cc-lote-todas]");
  if (lsel || ltodas) { const painel = t.closest("#painel") ?? document; if (ltodas) { const cx = [...painel.querySelectorAll("[data-cc-lote-sel]")]; const tudo = cx.every((c) => c.checked); for (const c of cx) c.checked = !tudo; } atualizarLote(painel); return false; }
  const pular = q("[data-cc-guia-pular]");
  if (pular) { const g = st.cbGuia ?? iniciarGuia(st); if (!g.puladas.includes(pular.dataset.ccGuiaPular)) g.puladas.push(pular.dataset.ccGuiaPular); g.pilha.push(pular.dataset.ccGuiaPular); g.atual = null; app.rerender(); return true; }
  if (q("[data-cc-guia-encerrar]")) { st.cbModo = "inteligente"; app.guardar("modo", "inteligente"); app.rerender(); return true; }
  return false;
}
/** Revisão de lote: recalcula quantidade, total e o campo que o formulário oficial envia, conforme as marcações. */
export function atualizarLote(raiz) {
  const marcadas = [...raiz.querySelectorAll("[data-cc-lote-sel]")].filter((c) => c.checked);
  const total = marcadas.reduce((t, c) => t + Number(c.dataset.valor || 0), 0);
  const q = raiz.querySelector("[data-cc-lote-qtd]"); if (q) q.textContent = String(marcadas.length);
  const v = raiz.querySelector("[data-cc-lote-total]"); if (v) v.textContent = moeda(total);
  const campo = raiz.querySelector('form [name="propostas"]'); if (campo) campo.value = marcadas.map((c) => c.value).join(",");
  const b = raiz.querySelector("form.cb-acao button[type=submit]"); if (b) { b.textContent = `Vincular ${marcadas.length} comprovada(s)`; b.disabled = marcadas.length === 0; }
}
export function iniciarGuia(st) {
  const i = st.cbDados?.indicadores;
  if (!st.cbGuia) st.cbGuia = { chave: st.cbDados?.conta ? `${st.cbDados.conta.id}|${st.cbDados.periodo.inicio}|${st.cbDados.periodo.fim}|${st.unidade ?? ""}` : null, vistas: [], puladas: [], pilha: [], atual: null, inicio: { conciliadas: i?.conciliadas.quantidade ?? 0, valorCentavos: i?.conciliadas.valorCentavos ?? 0 } };
  return st.cbGuia;
}
/** Contexto de desenho a partir do estado da página (modo, categoria, busca, sessão guiada e preferências do usuário). */
export function contextoDaPagina(app, f = {}) {
  const st = app.estado;
  st.cbModo ??= ["inteligente", "guiado", "extrato"].includes(app.preferencia?.("modo")) ? app.preferencia("modo") : "inteligente";
  const chave = st.cbDados?.conta ? `${st.cbDados.conta.id}|${st.cbDados.periodo.inicio}|${st.cbDados.periodo.fim}|${st.unidade ?? ""}` : null;
  if (st.cbGuia && st.cbGuia.chave !== chave) { st.cbGuia = null; st.cbSel = null; } // a sessão só vale para o mesmo conjunto (conta, período e unidade)
  if (st.cbModo === "guiado" && !st.cbGuia) iniciarGuia(st);
  st.cbFilaRecolhida ??= app.preferencia?.("fila") === "0";
  st.cbOcultarVazias ??= app.preferencia?.("vazias") === "1";
  st.cbDensidade ??= ["compacto", "confortavel"].includes(app.preferencia?.("densidade")) ? app.preferencia("densidade") : (typeof innerHeight === "number" && innerHeight <= 900 ? "compacto" : "confortavel");
  return { ...app.contexto(), modo: st.cbModo, cat: st.cbCat ?? "visao", limite: st.cbLimite ?? passoDaLista(), busca: st.cbBusca ?? "", compAberta: Boolean(st.cbCompAberta), filaRecolhida: st.cbFilaRecolhida, ocultarVazias: st.cbOcultarVazias, densidade: st.cbDensidade, grupos: st.cbGrupos, guia: st.cbGuia, selecionada: st.cbSel, ordem: f.ordem, aba: f.aba };
}
let ligado = false;
/** Página da Central: no modo extrato, a tela tabular de sempre (com o seletor de modo); nos outros, a estação de trabalho. */
export function desenharPagina(d, f, app) {
  if (!ligado && typeof document !== "undefined") { ligado = true; document.addEventListener("click", (e) => { if (app.estado.rota === "conciliacao-bancaria") tratarClique(e, app); }); document.addEventListener("input", (e) => { if (app.estado.rota === "conciliacao-bancaria") tratarBusca(e, app); }); document.addEventListener("keydown", (e) => teclasDoGuiado(e, app)); }
  const ctx = contextoDaPagina(app, f);
  if (ctx.modo === "extrato" && d?.conta) {
    const barra = `<div class="cc-barra-extrato"><div class="cc-modos" role="group" aria-label="Modo de visualização">${[["inteligente", "Inteligente"], ["guiado", "Guiado"], ["extrato", "Extrato"]].map(([k, r]) => `<button type="button" class="cc-modo" data-cc-modo="${k}" aria-pressed="${ctx.modo === k}">${r}</button>`).join("")}</div><span class="nota">Modo extrato: a tabela completa para auditoria, com os mesmos dados e filtros.</span></div>`;
    return barra + conciliacaoBancaria(d, ctx);
  }
  return centralInteligente(d, ctx);
}
/** Atalhos do modo guiado: SÓ navegam (anterior, próxima, pular, abrir a revisão). Nenhum atalho grava; a gravação exige o formulário oficial. */
export function teclasDoGuiado(e, app) {
  if (app.estado.rota !== "conciliacao-bancaria" || app.estado.cbModo !== "guiado") return false;
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return false;
  const alvo = e.target; if (alvo?.closest?.("input, textarea, select, [contenteditable], dialog, #painel:not([hidden])")) return false;
  const clicar = (sel) => { const b = document.querySelector(sel); if (b && !b.disabled) { e.preventDefault(); b.click(); return true; } return false; };
  if (e.key === "ArrowRight") return clicar("[data-cc-guia-proxima]");
  if (e.key === "ArrowLeft") return clicar("[data-cc-guia-voltar]");
  if (e.key === "p" || e.key === "P") return clicar("[data-cc-guia-pular]");
  if (e.key === "Enter" && !alvo?.closest?.("button, a, summary")) return clicar("[data-cc-guia-abrir]");
  return false;
}
/** A busca é local (sem nova consulta): reescreve só a lista, preservando o foco no campo. */
export function tratarBusca(e, app) {
  const el = e.target.closest?.("[data-cc-busca]"); if (!el) return false;
  app.estado.cbBusca = el.value; app.estado.cbLimite = undefined;
  const centro = document.querySelector("[data-cc-centro]"); if (!centro) return true;
  const d = app.estado.cbDados; const ctx = contextoDaPagina(app);
  const velha = centro.querySelector(".cc-lista"); if (velha) { const t = document.createElement("div"); t.innerHTML = listaCentral(d, ctx); velha.replaceWith(t.firstElementChild); const novo = centro.querySelector("[data-cc-busca]"); novo?.focus(); novo?.setSelectionRange?.(novo.value.length, novo.value.length); }
  return true;
}
