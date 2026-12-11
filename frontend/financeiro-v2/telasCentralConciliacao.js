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
    return { texto: `${ROT[l.classe] ?? "Conferir"}: ${quem} · ${moeda(c.valorCentavos)} · ${dataBR(c.data)}${dif}${mais}`, acao: null, nivel, motivo: false };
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

function cabecalho(d, ctx) {
  const i = d.indicadores; const total = d.totalLinhas ?? (d.linhas ?? []).length;
  const resolvidas = i ? total - i.pendentes.quantidade : 0;
  const pct = total ? Math.round((resolvidas / total) * 100) : 0;
  const mesmo = d.periodo.inicio.slice(0, 7) === d.periodo.fim.slice(0, 7);
  const meta = [ctx.unidadeNome, d.conta.nome, mesmo ? `competência ${d.periodo.inicio.slice(5, 7)}/${d.periodo.inicio.slice(0, 4)}` : null, `${dataBR(d.periodo.inicio)} a ${dataBR(d.periodo.fim)}`].filter(Boolean);
  const atualizado = d.atualizadoEm ? `atualizado ${dataBR(String(d.atualizadoEm).slice(0, 10))} ${String(d.atualizadoEm).slice(11, 16)}` : "";
  const MODOS = [["inteligente", "Inteligente"], ["guiado", "Guiado"], ["extrato", "Extrato"]];
  const haPend = (d.linhas ?? []).some(PENDENTE);
  return `<header class="cc-topo"><div class="cc-topo__titulo"><h1>Conciliação bancária</h1><p class="cc-meta">${meta.map(esc).join(" · ")}${atualizado ? ` · <span class="cc-atualizado">${esc(atualizado)}</span>` : ""}</p></div>
<form class="cc-periodo" data-filtro-local="conciliacao-bancaria" aria-label="Conta e período"><label>Conta <select name="conta">${(d.contas ?? []).map((c) => `<option value="${esc(c.id)}"${c.id === d.conta.id ? " selected" : ""}>${esc(c.nome)}</option>`).join("")}</select></label><label>De <input type="date" name="inicio" value="${esc(d.periodo.inicio)}" required></label><label>Até <input type="date" name="fim" value="${esc(d.periodo.fim)}" required></label><button type="submit" class="botao botao--pequeno">Aplicar</button></form>
<div class="cc-progresso" role="group" aria-label="Progresso da conciliação"><div class="cc-progresso__barra"><span style="width:${pct}%"></span></div><span class="cc-progresso__txt"><strong>${pct}%</strong> resolvidas · ${esc(String(resolvidas))} de ${esc(String(total))}</span></div>
<div class="cc-topo__acoes">
<div class="cc-modos" role="group" aria-label="Modo de visualização">${MODOS.map(([k, r]) => `<button type="button" class="cc-modo" data-cc-modo="${k}" aria-pressed="${ctx.modo === k}">${esc(r)}</button>`).join("")}</div>
${haPend ? `<button type="button" class="botao botao--primario" data-cc-guiada>Iniciar conciliação guiada</button><button type="button" class="botao" data-cb-proxima>Próxima pendência</button>` : ""}
<button type="button" class="botao" data-cb-exportar>Exportar</button>
<button type="button" class="botao" data-cc-recarregar title="Relê esta tela do servidor (descarta os dados guardados por alguns instantes)">Atualizar dados</button>
<span class="nota" role="status" aria-live="polite" data-cb-proxima-msg></span></div></header>`;
}

function faixaResumo(d, ctx) {
  const s = d.saldos; if (!s) return "";
  const i = d.indicadores; const total = d.totalLinhas ?? (d.linhas ?? []).length;
  const dif = s.diferencaCentavos;
  const t = (rot, conteudo, nota) => `<div class="cc-tile"><span class="cc-tile__rot">${esc(rot)}</span><span class="cc-tile__val">${conteudo}</span>${nota ? `<span class="cc-tile__nota">${esc(nota)}</span>` : ""}</div>`;
  return `<section class="cc-resumo" aria-label="Resumo financeiro da conta">
${t("Saldo inicial do extrato", s.inicialOficialCentavos === null ? "—" : valor(s.inicialOficialCentavos), `sistema: ${moeda(s.inicialRegistradoCentavos)}`)}
${t(`Saldo final do extrato${s.dataFinalOficial ? ` · ${dataBR(s.dataFinalOficial)}` : ""}`, s.finalOficialCentavos === null ? "—" : valor(s.finalOficialCentavos), "o que o banco mostra")}
${t("Saldo registrado no sistema", valor(s.finalRegistradoCentavos), s.origemDoSaldoRegistrado === "SALDO_INFORMADO_MAIS_MOVIMENTACOES" ? "saldo informado + movimentações" : "só movimentações")}
<button type="button" class="cc-tile cc-tile--dif cc-tile--${dif === 0 ? "ok" : dif === null ? "neutro" : "alerta"}" data-cc-diff aria-expanded="${ctx.compAberta ? "true" : "false"}"><span class="cc-tile__rot">Diferença a regularizar</span><span class="cc-tile__val">${dif === null ? "—" : valor(dif)}</span><span class="cc-tile__nota">${dif === 0 ? "o sistema reproduz o extrato" : "ver a composição"}</span></button>
${t("Linhas", `<strong>${esc(String(total))}</strong>`, i ? `${i.conciliadas.quantidade} conciliadas · ${i.pendentes.quantidade} pendentes` : "")}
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
  const item = (c) => {
    const x = fila[c.id];
    const vazia = !x.quantidade;
    return `<li><button type="button" class="cc-cat cc-cat--${c.tom}${ctx.cat === c.id ? " cc-cat--ativa" : ""}${vazia ? " cc-cat--vazia" : ""}" data-cc-cat="${c.id}" aria-pressed="${ctx.cat === c.id}" title="${esc(c.ajuda)}">
<span class="cc-cat__rot">${esc(c.rotulo)}${x.sobrepoe ? ' <span class="cc-cat__sob" title="Algumas linhas também aparecem em outra categoria">∩</span>' : ""}</span>
<span class="cc-cat__qtd">${esc(String(x.quantidade))}</span><span class="cc-cat__val">${esc(moeda(x.valorCentavos))}</span>${c.prioridade && x.quantidade ? `<span class="cc-cat__prio cc-cat__prio--${c.prioridade.toLowerCase()}">${esc(c.prioridade)}</span>` : ""}</button></li>`;
  };
  const grupo = (g) => {
    const aberto = grupoAberto(ctx, g, fila);
    const comItens = g.cats.filter((id) => fila[id]?.quantidade).length;
    return `<section class="cc-grupo" data-grupo="${g.id}"><button type="button" class="cc-grupo__cab" data-cc-grupo="${g.id}" aria-expanded="${aberto}"><span class="cc-grupo__seta" aria-hidden="true">${aberto ? "▾" : "▸"}</span><span>${esc(g.rotulo)}</span>${comItens ? `<span class="cc-grupo__marca" title="${comItens} categoria(s) com itens">${comItens}</span>` : ""}</button>${aberto ? `<ul>${g.cats.map((id) => item(categoriaPorId(id))).join("")}</ul>` : ""}</section>`;
  };
  return `<nav class="cc-fila" aria-label="Fila inteligente"><div class="cc-fila__topo"><h2>Fila inteligente</h2><button type="button" class="cc-fila__fechar" data-cc-fila aria-label="Recolher a fila">‹</button></div>
<ul class="cc-fila__visao">${item(categoriaPorId("visao"))}</ul>
${GRUPOS.map(grupo).join("")}
${algumaSobrepoe ? '<p class="cc-fila__nota"><span class="cc-cat__sob">∩</span> uma linha pode estar em mais de uma categoria: os totais não se somam.</p>' : ""}</nav>`;
}

function assistentePriorizacao(d, fila, ctx) {
  const o = orientacoes(d, fila, ctx);
  if (!o.length) return `<section class="cc-guia cc-guia--vazio"><strong>Nada urgente.</strong> Não há correspondências comprovadas, prováveis, duplicidades ou divergências aguardando.</section>`;
  const [primeiro, ...resto] = o;
  const curto = { prontas: "comprovada(s)", provaveis: "provável(is)", duplicidades: "duplicidade(s)", agrupadas: "agrupada(s)", divergencias: "divergência(s)", recebiveis: "recebível(is) sem cadastro" };
  const btn = (x) => (x.acao ? `<button type="button" class="botao botao--pequeno botao--primario" data-detalhe="${esc(x.acao.detalhe)}">${esc(x.acao.rotulo)}</button>` : `<button type="button" class="botao botao--pequeno botao--primario" data-cc-cat="${x.cat}">Ver</button>`);
  return `<section class="cc-guia cc-guia--${primeiro.tom}" aria-label="Próxima ação recomendada"><div class="cc-guia__prox"><span class="cc-guia__rot">Próxima ação recomendada</span><span class="cc-guia__txt">${esc(primeiro.texto)}</span>${btn(primeiro)}</div>
${resto.length ? `<div class="cc-guia__outras"><span class="nota">Depois:</span>${resto.map((x) => `<button type="button" class="cc-chip cc-chip--${x.tom}" data-cc-cat="${x.cat}" title="${esc(x.texto)}"><strong>${esc(String(fila[x.cat].quantidade))}</strong> ${esc(curto[x.cat] ?? x.cat)}</button>`).join("")}</div>` : ""}</section>`;
}

function linhaDaLista(l, ctx) {
  const s = sugestaoDaLinha(l);
  const sel = ctx.selecionada === l.propostaId;
  return `<li><button type="button" class="cc-row cc-row--${esc(l.situacao.toLowerCase())}${sel ? " cc-row--sel" : ""}${l.sentido === "SAIDA" ? " cc-row--saida" : " cc-row--entrada"}" data-detalhe="cb-linha:${esc(l.propostaId)}" data-cc-linha="${esc(l.propostaId)}" aria-label="Abrir ${esc(l.favorecido ?? historicoCurto(l))}, ${esc(dataBR(l.data))}, ${esc(moeda(l.valorCentavos))}">
<span class="cc-row__data">${esc(dataBR(l.data).slice(0, 5))}</span>
<span class="cc-row__quem"><strong>${esc(l.favorecido ?? historicoCurto(l))}</strong><span class="cc-row__hist">${esc(historicoCurto(l))}${l.sentido === "SAIDA" ? "" : ""}</span></span>
<span class="cc-row__valor">${valor(assinado(l))}<span class="cc-row__sent">${l.sentido === "SAIDA" ? "Saída" : "Entrada"}</span></span>
<span class="cc-row__sug${s.motivo ? " cc-row__sug--motivo" : ""}"><span class="cc-row__sugtxt">${esc(s.texto)}</span>${s.acao ? `<span class="cc-row__acao">${esc(s.acao)}</span>` : ""}</span>
<span class="cc-row__nivel">${selo(s.nivel[0], s.nivel[1])}<span class="cc-row__sit">${esc(l.rotuloSituacao ?? "")}</span></span></button></li>`;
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
  const limite = ctx.limite ?? 150;
  const corpo = c.especial === "duplicados" ? listaDeDuplicidades(d)
    : linhas.length ? `<ul class="cc-linhas" data-cc-lista>${linhas.slice(0, limite).map((l) => linhaDaLista(l, ctx)).join("")}</ul>${linhas.length > limite ? `<div class="cc-mais"><button type="button" class="botao" data-cc-mais>Mostrar mais ${Math.min(150, linhas.length - limite)} (de ${esc(String(linhas.length - limite))} restantes)</button></div>` : ""}`
      : `<p class="cc-vazio">${busca ? "Nenhuma linha com essa busca nesta categoria." : `Nenhuma linha em “${esc(c.rotulo)}”.`}</p>`;
  const n = c.especial ? (d.duplicados ?? []).length : linhas.length;
  return `<section class="cc-lista" aria-label="${esc(c.rotulo)}"><div class="cc-lista__topo"><div><h2>${esc(c.rotulo)}</h2><p class="nota">${esc(c.ajuda)}</p></div><div class="cc-lista__ferr"><span class="cc-lista__qtd">${esc(String(n))} ${c.especial ? "grupo(s)" : "linha(s)"}</span>
<label class="cc-busca"><span class="visualmente-oculto">Buscar favorecido ou histórico</span><input type="search" data-cc-busca value="${esc(ctx.busca ?? "")}" placeholder="Buscar favorecido ou histórico" autocomplete="off"></label></div></div>${corpo}</section>`;
}

/** MODO GUIADO: uma pendência por vez, com o progresso da sessão. Entrar aqui não executa nada. */
function painelGuiado(d, ctx) {
  const g = ctx.guia ?? { vistas: [], puladas: [] };
  const pend = ordenarLinhas((d.linhas ?? []).filter(PENDENTE), "situacao");
  const atual = pend.find((l) => l.propostaId === g.atual) ?? pend.find((l) => !g.puladas.includes(l.propostaId) && !g.vistas.includes(l.propostaId)) ?? pend[0] ?? null;
  const inicio = g.inicio ?? { conciliadas: 0, valorCentavos: 0 };
  const i = d.indicadores;
  const conciliadasAgora = (i?.conciliadas.quantidade ?? 0) - inicio.conciliadas;
  const valorAgora = (i?.conciliadas.valorCentavos ?? 0) - inicio.valorCentavos;
  const cont = (rot, n) => `<div class="cc-sessao__c"><strong>${esc(String(n))}</strong><span>${esc(rot)}</span></div>`;
  const escritas = d.recursos?.escritas === false;
  return `<section class="cc-guiado" aria-label="Conciliação guiada"><div class="cc-sessao">${cont("revisadas", g.vistas.length)}${cont("puladas", g.puladas.length)}${cont("restantes", pend.length)}${escritas ? "" : `${cont("conciliadas", Math.max(0, conciliadasAgora))}<div class="cc-sessao__c"><strong>${esc(moeda(Math.max(0, valorAgora)))}</strong><span>valor conciliado</span></div>`}${escritas ? '<span class="selo selo--neutro cc-sessao__ro">Somente leitura</span>' : ""}</div>
${escritas ? '<p class="cc-aviso"><strong>Modo somente leitura.</strong> Você pode navegar e revisar as sugestões; nenhuma ação financeira é executada por esta sessão.</p>' : ""}
${atual ? `<div class="cc-foco"><p class="nota">Pendência ${esc(String(pend.indexOf(atual) + 1))} de ${esc(String(pend.length))}</p><ul class="cc-linhas">${linhaDaLista(atual, { ...ctx, selecionada: atual.propostaId })}</ul>
<div class="cc-foco__acoes"><button type="button" class="botao" data-cc-guia-voltar ${g.pilha?.length ? "" : "disabled"}>‹ Voltar</button><button type="button" class="botao botao--primario" data-cc-guia-abrir="${esc(atual.propostaId)}" data-detalhe="cb-linha:${esc(atual.propostaId)}">Revisar esta pendência</button><button type="button" class="botao" data-cc-guia-proxima="${esc(atual.propostaId)}">Próxima ›</button><button type="button" class="botao" data-cc-guia-pular="${esc(atual.propostaId)}">Pular</button><button type="button" class="botao" data-cc-guia-encerrar>Encerrar sessão</button></div></div>`
    : '<p class="cc-vazio">Não há pendências neste conjunto. Sessão concluída.</p>'}</section>`;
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

function acoesDisponiveis(d, ctx) {
  const l = d.linha; const escritasOff = d.recursos?.escritas === false;
  const itens = [];
  if (pode(ctx, "conciliar") && l.situacao === "PENDENTE_VINCULO") itens.push("Conciliar com esta sugestão / vincular pagamento existente");
  if (pode(ctx, "aprovar") && l.situacao === "PENDENTE_REGISTRO") itens.push("Registrar movimentação");
  if (pode(ctx, "conciliar") && l.situacao !== "DESCARTADA") itens.push("Registrar divergência · classificar · associar comprovante");
  if (pode(ctx, "conciliar") && !escritasOff && PENDENTE(l)) itens.push("Não é este (rejeitar sugestão)");
  if (pode(ctx, "vincular_pagamento") && l.situacao === "REGISTRADA") itens.push("Baixar conta em aberto (com prévia)");
  return `<section class="cc-acoes"><div class="cc-acoes__nav"><button type="button" class="botao botao--primario botao--pequeno" data-cb-proxima>Próxima pendência</button>${l.situacao === "REGISTRADA_CONCILIADA" && l.movimentacao?.id ? `<button type="button" class="botao botao--pequeno" data-detalhe="pagamento:${esc(l.movimentacao.id)}">Ver o pagamento${escritasOff ? "" : " e reverter a baixa"}</button>` : ""}</div>
${escritasOff ? '<p class="cc-aviso"><strong>Modo somente leitura.</strong> Conciliar, rejeitar, classificar, registrar divergência, baixar e estornar estão desligados no servidor nesta fase; você pode revisar tudo.</p>' : `<details class="cc-acoes__det" open><summary>Ações disponíveis para você nesta linha</summary>${itens.length ? `<ul>${itens.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : '<p class="nota">Sem ações para o seu perfil nesta situação.</p>'}<p class="nota">Os formulários oficiais (com confirmação e validação do servidor) estão logo abaixo.</p></details>`}</section>`;
}

/** Bloco do assistente colocado no topo do painel acoplado (substitui o lado a lado antigo). */
export function assistenteDaLinha(d, ctx = {}) {
  const l = d.linha; const s = sugestaoDaLinha(l);
  return `<section class="cc-ass"><div class="cc-ass__sug"><span class="cc-ass__rot">Melhor sugestão do sistema</span><p class="cc-ass__txt">${esc(s.texto)}</p><p>${selo(s.nivel[0], s.nivel[1])}${s.acao ? ` <span class="nota">${esc(s.acao)}</span>` : ""}</p></div>
${comparacao(d)}${composicaoDoPagamento(d)}${evidencias(d)}<details class="cc-hist"><summary>Histórico bancário completo</summary><p>${esc(l.historico ?? "")}</p></details>${acoesDisponiveis(d, ctx)}</section><h3 class="cc-ass__todas">Todas as sugestões e ações oficiais</h3>`;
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
  const linha = q("[data-cc-linha]");
  if (linha) { st.cbSel = linha.dataset.ccLinha; for (const x of document.querySelectorAll(".cc-row--sel")) x.classList.remove("cc-row--sel"); linha.classList.add("cc-row--sel"); const g = st.cbGuia; if (g && !g.vistas.includes(st.cbSel)) g.vistas.push(st.cbSel); return false; }
  const cat = q("[data-cc-cat]");
  if (cat) { st.cbCat = cat.dataset.ccCat; st.cbLimite = 150; if (st.cbModo === "guiado") st.cbModo = "inteligente"; app.rerender(); return true; }
  const modo = q("[data-cc-modo]");
  if (modo) { st.cbModo = modo.dataset.ccModo; app.guardar("modo", st.cbModo); if (st.cbModo === "guiado") iniciarGuia(st); app.rerender(); return true; }
  if (q("[data-cc-guiada]")) { st.cbModo = "guiado"; iniciarGuia(st); app.guardar("modo", "guiado"); app.rerender(); return true; }
  if (q("[data-cc-diff]")) { st.cbCompAberta = !st.cbCompAberta; app.rerender(); return true; }
  if (q("[data-cc-mais]")) { st.cbLimite = (st.cbLimite ?? 150) + 150; app.rerender(); return true; }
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
  return { ...app.contexto(), modo: st.cbModo, cat: st.cbCat ?? "visao", limite: st.cbLimite ?? 150, busca: st.cbBusca ?? "", compAberta: Boolean(st.cbCompAberta), filaRecolhida: st.cbFilaRecolhida, grupos: st.cbGrupos, guia: st.cbGuia, selecionada: st.cbSel, ordem: f.ordem, aba: f.aba };
}
let ligado = false;
/** Página da Central: no modo extrato, a tela tabular de sempre (com o seletor de modo); nos outros, a estação de trabalho. */
export function desenharPagina(d, f, app) {
  if (!ligado && typeof document !== "undefined") { ligado = true; document.addEventListener("click", (e) => { if (app.estado.rota === "conciliacao-bancaria") tratarClique(e, app); }); document.addEventListener("input", (e) => { if (app.estado.rota === "conciliacao-bancaria") tratarBusca(e, app); }); }
  const ctx = contextoDaPagina(app, f);
  if (ctx.modo === "extrato" && d?.conta) {
    const barra = `<div class="cc-barra-extrato"><div class="cc-modos" role="group" aria-label="Modo de visualização">${[["inteligente", "Inteligente"], ["guiado", "Guiado"], ["extrato", "Extrato"]].map(([k, r]) => `<button type="button" class="cc-modo" data-cc-modo="${k}" aria-pressed="${ctx.modo === k}">${r}</button>`).join("")}</div><span class="nota">Modo extrato: a tabela completa para auditoria, com os mesmos dados e filtros.</span></div>`;
    return barra + conciliacaoBancaria(d, ctx);
  }
  return centralInteligente(d, ctx);
}
/** A busca é local (sem nova consulta): reescreve só a lista, preservando o foco no campo. */
export function tratarBusca(e, app) {
  const el = e.target.closest?.("[data-cc-busca]"); if (!el) return false;
  app.estado.cbBusca = el.value; app.estado.cbLimite = 150;
  const centro = document.querySelector("[data-cc-centro]"); if (!centro) return true;
  const d = app.estado.cbDados; const ctx = contextoDaPagina(app);
  const velha = centro.querySelector(".cc-lista"); if (velha) { const t = document.createElement("div"); t.innerHTML = listaCentral(d, ctx); velha.replaceWith(t.firstElementChild); const novo = centro.querySelector("[data-cc-busca]"); novo?.focus(); novo?.setSelectionRange?.(novo.value.length, novo.value.length); }
  return true;
}
