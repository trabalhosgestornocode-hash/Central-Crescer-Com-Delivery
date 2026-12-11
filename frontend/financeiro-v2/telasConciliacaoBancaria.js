// 04/12/2026 — Central de Conciliação Bancária (Caixa e Bancos → Conciliação bancária). Funções PURAS: dados → HTML escapado.
// Nenhuma conta aqui: saldos, situações, classes e diferenças chegam prontos do backend. A tela separa sempre:
// registro bancário (a linha existe na conta) · conciliação (é o mesmo dinheiro de um pagamento) · classificação gerencial · DRE.
// 06/12/2026 — 2.0: cabeçalho com cobertura, indicadores com definição, abas internas (Visão Geral, Pagamentos, Recebimentos,
// Conciliação Agrupada, Transferências e Estornos, Histórico), ordenação, próxima pendência, exportação e, no painel, as
// sugestões EXPLICADAS do motor único (evidências a favor e contra, diferenças, restrições). A pontuação só ordena.
import { dataBR, esc, moeda } from "./formatar.js";
import { blocoNaLinha } from "./telasDespesasCompartilhadas.js";

const valor = (c) => `<span class="${c === null || c === undefined ? "valor valor--desconhecido" : c < 0 ? "valor valor--negativo" : "valor"}">${esc(c === null || c === undefined ? "—" : moeda(c))}</span>`;
const opcao = (v, rotulo, atual) => `<option value="${esc(v)}"${v === (atual ?? "") ? " selected" : ""}>${esc(rotulo)}</option>`;
const TOM_SITUACAO = { CONCILIADA: "ok", REGISTRADA_CONCILIADA: "ok", REGISTRADA: "info", PENDENTE_VINCULO: "alerta", PENDENTE_REGISTRO: "neutro", DESCARTADA: "neutro" };
const TOM_CLASSE = { COMPROVADA: "ok", PROVAVEL: "info", AMBIGUA: "alerta", AGRUPADA: "info", DIVERGENTE: "erro" };
const CLASSE_CURTA = { COMPROVADA: "Comprovada", PROVAVEL: "Provável", AMBIGUA: "Ambígua", AGRUPADA: "Agrupada", DIVERGENTE: "Divergente" };
const ORIGEM = { MANUAL: "Lançamento manual", MOVA: "MOVA", UNICRED: "Extrato" };

let seq = 0;
/** Formulário de AÇÃO: grava de verdade, exige a caixa de confirmação; o resultado é anunciado. */
const acao = ({ url, campos, aviso, rotulo, classe = "", recarregar = "lista" }) => `<form class="acao acao--embutida cb-acao ${classe}" data-acao="${esc(url)}" data-recarregar="${esc(recarregar)}">${campos}
<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> ${esc(aviso)}</label>
<button type="submit" class="botao botao--primario">${esc(rotulo)}</button><p class="resultado-acao" role="status" aria-live="polite"></p></form>`;
const oculto = (nome, v) => `<input type="hidden" name="${esc(nome)}" value="${esc(v)}">`;
const pode = (ctx, p) => (ctx?.permissoes ?? []).includes(`financeiro_v2.${p}`);

const ORDENS = [["data", "Data (mais antiga primeiro)"], ["data-desc", "Data (mais recente primeiro)"], ["valor-desc", "Maior valor"], ["valor", "Menor valor"], ["situacao", "Situação (pendentes primeiro)"]];
const PESO_SITUACAO = { PENDENTE_VINCULO: 0, REGISTRADA: 1, PENDENTE_REGISTRO: 2, CONCILIADA: 3, REGISTRADA_CONCILIADA: 3, DESCARTADA: 4 };
export function ordenarLinhas(linhas, ordem = "data") {
  const l = [...linhas];
  const porData = (a, b) => a.data.localeCompare(b.data) || (a.ordem ?? 0) - (b.ordem ?? 0);
  if (ordem === "data-desc") return l.sort((a, b) => -porData(a, b));
  if (ordem === "valor-desc") return l.sort((a, b) => b.valorCentavos - a.valorCentavos || porData(a, b));
  if (ordem === "valor") return l.sort((a, b) => a.valorCentavos - b.valorCentavos || porData(a, b));
  if (ordem === "situacao") return l.sort((a, b) => (PESO_SITUACAO[a.situacao] ?? 9) - (PESO_SITUACAO[b.situacao] ?? 9) || porData(a, b));
  return l.sort(porData);
}
/** Chave do conjunto na tela (empresa/conta + período): mudou o conjunto, a "linha atual" deixa de valer. */
export const chaveDoConjunto = (d) => `${d?.conta?.id ?? ""}|${d?.periodo?.inicio ?? ""}|${d?.periodo?.fim ?? ""}`;
/**
 * PRÓXIMA PENDÊNCIA depois da linha atual, no MESMO conjunto que a tela mostra (filtros do servidor + ordenação escolhida).
 * A posição é a da linha atual na lista ordenada; se ela já saiu do conjunto (foi conciliada e o filtro a esconde), vale o índice
 * que ela tinha (os seguintes sobem uma posição). Sem linha atual: a primeira pendente. Sem mais: { linha: null, fim: true }.
 */
export function proximaPendencia(d, ordem = "data", atual = null) {
  const lista = ordenarLinhas(d?.linhas ?? [], ordem);
  const valida = atual && atual.chave === chaveDoConjunto(d) ? atual : null;
  let inicio = 0;
  if (valida) { const i = lista.findIndex((l) => l.propostaId === valida.id); inicio = i >= 0 ? i + 1 : Math.min(valida.indice ?? 0, lista.length); }
  const linha = lista.slice(inicio).find(PENDENTE) ?? null;
  const restantes = lista.filter(PENDENTE).length;
  return { linha, indice: linha ? lista.indexOf(linha) : null, fim: !linha, restantes, mensagem: linha ? null : (restantes ? "Esta é a última pendência do conjunto selecionado (não há outras depois dela)." : "Não existem pendências no conjunto selecionado.") };
}
/** Pendência ANTERIOR à linha aberta (mesmo conjunto e ordem). Só navegação: nada é gravado. */
export function pendenciaAnterior(d, ordem = "data", atual = null) {
  const lista = ordenarLinhas(d?.linhas ?? [], ordem);
  const valida = atual && atual.chave === chaveDoConjunto(d) ? atual : null;
  const i = valida ? lista.findIndex((l) => l.propostaId === valida.id) : -1;
  const linha = [...lista.slice(0, i >= 0 ? i : lista.length)].reverse().find(PENDENTE) ?? null;
  return { linha, mensagem: linha ? null : "Esta é a primeira pendência do conjunto selecionado." };
}
/** "Pendência N de M" da linha aberta entre as pendentes do conjunto (null quando a linha não é pendente). */
export function posicaoNaFila(d, ordem = "data", propostaId = null) {
  const pend = ordenarLinhas(d?.linhas ?? [], ordem).filter(PENDENTE);
  const i = pend.findIndex((l) => l.propostaId === propostaId);
  return i < 0 ? null : { n: i + 1, total: pend.length };
}
/** Posição de uma linha na lista ordenada (para lembrar a linha atual). */
export const indiceNaLista = (d, ordem, propostaId) => ordenarLinhas(d?.linhas ?? [], ordem).findIndex((l) => l.propostaId === propostaId);
export const PENDENTE = (l) => ["PENDENTE_VINCULO", "PENDENTE_REGISTRO", "REGISTRADA"].includes(l.situacao) && !l.parDeEstorno;

function filtros(d, ctxOrdem = "data", ctxAba = "") {
  const f = d.filtros ?? {};
  const situacoes = [["", "Todas as situações"], ["PENDENTES", "Todas as pendentes"], ["PENDENTE_VINCULO", "Pagamento existente a conferir"], ["PENDENTE_REGISTRO", "A registrar"], ["REGISTRADA", "Registradas sem conciliação"], ["CONCILIADAS", "Conciliadas"], ["SEM_CLASSIFICACAO", "Sem classificação"]];
  const classes = [["", "Todas as correspondências"], ...Object.entries(CLASSE_CURTA)];
  return `<form class="filtros cb-filtros" data-filtro-local="conciliacao-bancaria" aria-label="Filtrar a conciliação">
  <label>Conta bancária <select name="conta">${(d.contas ?? []).map((c) => opcao(c.id, c.nome, d.conta?.id)).join("")}</select></label>
  <label>De <input type="date" name="inicio" value="${esc(d.periodo?.inicio ?? "")}" required></label>
  <label>Até <input type="date" name="fim" value="${esc(d.periodo?.fim ?? "")}" required></label>
  <label>Situação <select name="situacao">${situacoes.map(([v, r]) => opcao(v, r, f.situacao)).join("")}</select></label>
  <label>Correspondência <select name="classe">${classes.map(([v, r]) => opcao(v, r, f.classe)).join("")}</select></label>
  <label>Sentido <select name="sentido">${[["", "Entradas e saídas"], ["ENTRADA", "Só entradas"], ["SAIDA", "Só saídas"]].map(([v, r]) => opcao(v, r, f.sentido)).join("")}</select></label>
  <label>Classificação <select name="classificacao">${[["", "Qualquer"], ...Object.entries(d.classificacoes ?? {})].map(([v, r]) => opcao(v, r, f.classificacao)).join("")}</select></label>
  <label class="cb-filtros__busca">Favorecido ou histórico <input type="search" name="favorecido" value="${esc(f.favorecido ?? "")}" placeholder="Nome como está no extrato"></label>
  <label>Ordenar por <select name="ordem">${ORDENS.map(([v, r]) => opcao(v, r, f.ordem ?? ctxOrdem)).join("")}</select></label>
  ${f.aba || ctxAba ? `<input type="hidden" name="aba" value="${esc(f.aba ?? ctxAba)}">` : ""}
  <button type="submit" class="botao">Aplicar</button>
</form>`;
}

function saldos(s) {
  if (!s) return "";
  const dif = s.diferencaCentavos;
  return `<section class="cb-saldos" aria-label="Saldos da conta no período">
  <div class="cb-saldo"><span class="cb-saldo__rotulo">Saldo inicial do extrato</span>${valor(s.inicialOficialCentavos)}<span class="nota">registrado no sistema: ${esc(moeda(s.inicialRegistradoCentavos))}</span></div>
  <div class="cb-saldo"><span class="cb-saldo__rotulo">Saldo final do extrato${s.dataFinalOficial ? ` em ${esc(dataBR(s.dataFinalOficial))}` : ""}</span>${valor(s.finalOficialCentavos)}<span class="nota">o que o banco mostra</span></div>
  <div class="cb-saldo"><span class="cb-saldo__rotulo">Saldo registrado no sistema</span>${valor(s.finalRegistradoCentavos)}<span class="nota">${s.origemDoSaldoRegistrado === "SALDO_INFORMADO_MAIS_MOVIMENTACOES" ? "saldo informado da conta + movimentações registradas" : "soma das movimentações da conta"}</span></div>
  <div class="cb-saldo cb-saldo--${dif === 0 ? "ok" : "alerta"}"><span class="cb-saldo__rotulo">Diferença</span>${valor(dif)}<span class="nota">${dif === 0 ? "O sistema reproduz o extrato." : `Linhas ainda a registrar somam ${esc(moeda(s.explicacao?.aRegistrarCentavos ?? 0))}. O restante está nos pagamentos sem linha e nos registros em dobro abaixo. Nada é ajustado para fechar.`}</span></div>
</section>`;
}

function resumo(r) {
  if (!r) return "";
  const item = (rotulo, x, filtro, tom = "neutro") => `<li class="cb-resumo__item cb-resumo__item--${tom}"><span class="cb-resumo__qtd">${esc(String(x.quantidade))}</span><span class="cb-resumo__rotulo">${esc(rotulo)}</span><span class="cb-resumo__valor">${esc(moeda(x.valorCentavos))}</span>${filtro ? `<button type="button" class="link-botao" data-cb-filtrar="${esc(filtro)}">ver</button>` : ""}</li>`;
  return `<section class="card cb-resumo" aria-labelledby="cb-resumo-t"><h2 id="cb-resumo-t" class="cb-h2">Situação das linhas do extrato</h2>
<ul class="cb-resumo__lista">
${item("Linhas no período", r.linhas, "")}
${item("Conciliadas", r.conciliadas, "situacao=CONCILIADAS", "ok")}
${item("Registradas sem conciliação", r.registradasSemConciliacao, "situacao=REGISTRADA", "info")}
${item("A registrar", r.pendentesDeRegistro, "situacao=PENDENTE_REGISTRO")}
${item("Comprovadas", r.porClasse.COMPROVADA, "classe=COMPROVADA", "ok")}
${item("Prováveis", r.porClasse.PROVAVEL, "classe=PROVAVEL", "info")}
${item("Ambíguas", r.porClasse.AMBIGUA, "classe=AMBIGUA", "alerta")}
${item("Agrupadas", r.porClasse.AGRUPADA, "classe=AGRUPADA", "info")}
${item("Divergências", r.porClasse.DIVERGENTE, "classe=DIVERGENTE", "erro")}
${item("Créditos sem classificação", r.creditosSemClassificacao, "situacao=SEM_CLASSIFICACAO&sentido=ENTRADA")}
${item("Débitos sem classificação", r.debitosSemClassificacao, "situacao=SEM_CLASSIFICACAO&sentido=SAIDA")}
</ul>
${r.paresDeEstorno ? `<p class="nota">${esc(String(r.paresDeEstorno))} par(es) de pagamento e estorno no mesmo dia: efeito líquido zero, nada a reconhecer.</p>` : ""}
</section>`;
}

/** 10/12: a sugestão principal aparece NA LISTA (quem é o pagamento provável, quanto, quando) — sem abrir a linha. Só para linhas com pagamento a conferir. */
function sugestaoNaLista(l) {
  const cs = l.situacao === "PENDENTE_VINCULO" ? (l.candidatos ?? []) : [];
  if (!cs.length) return "";
  const c = cs[0];
  const quem = (c.pagamentos ?? []).map((p) => p.contraparte).filter(Boolean)[0] ?? c.descricao ?? "Pagamento registrado";
  const dif = c.diferencaCentavos ? ` · diferença ${moeda(Math.abs(c.diferencaCentavos))}` : "";
  const mais = cs.length > 1 ? ` · +${cs.length - 1} candidato(s)` : "";
  return `<span class="nota cb-sugestao">→ ${esc(quem)} · ${esc(moeda(c.valorCentavos))} · ${esc(dataBR(c.data))}${esc(dif)}${esc(mais)}</span>`;
}

function linhaDaTabela(l) {
  const classificacao = l.classificacao ? esc(l.rotuloClassificacao ?? l.classificacao.codigo) : `<span class="nota">sugestão: ${esc(l.rotuloSugestao ?? l.sugestaoClassificacao)}</span>`;
  return `<tr class="cb-linha cb-linha--${esc(l.situacao.toLowerCase())}">
  <td data-rotulo="Data">${esc(dataBR(l.data))}</td>
  <td data-rotulo="Extrato" class="esquerda cb-hist"><strong>${esc(l.favorecido ?? l.historico)}</strong>${l.favorecido ? `<span class="nota">${esc(l.historico)}</span>` : ""}${l.parDeEstorno ? '<span class="selo selo--neutro">estorno pareado</span>' : ""}${l.divergenciaRegistrada ? '<span class="selo selo--erro">divergência registrada</span>' : ""}</td>
  <td data-rotulo="Valor" class="num">${l.sentido === "SAIDA" ? valor(-l.valorCentavos) : valor(l.valorCentavos)}</td>
  <td class="esquerda" data-rotulo="Situação"><span class="selo selo--${TOM_SITUACAO[l.situacao] ?? "neutro"}">${esc(l.rotuloSituacao)}</span>${l.classe && l.situacao === "PENDENTE_VINCULO" ? ` <span class="selo selo--${TOM_CLASSE[l.classe] ?? "neutro"}">${esc(CLASSE_CURTA[l.classe] ?? l.classe)}</span>` : ""}${sugestaoNaLista(l)}</td>
  <td class="esquerda" data-rotulo="Classificação">${classificacao}</td>
  <td data-rotulo="Ação"><button type="button" class="botao botao--pequeno" data-detalhe="cb-linha:${esc(l.propostaId)}" aria-label="Abrir a linha de ${esc(dataBR(l.data))}, ${esc(moeda(l.valorCentavos))}">Abrir</button></td>
</tr>`;
}

function pagamentoResumo(c) {
  const pg = (c.pagamentos ?? []).map((p) => `${esc(p.contraparte ?? "Sem favorecido")} · ${esc(p.descricao ?? "")}${p.competencia ? ` · ${esc(p.competencia)}` : ""}`).join("<br>");
  return `${esc(dataBR(c.data))} · ${esc(moeda(c.valorCentavos))} · ${esc(ORIGEM[c.fonte] ?? c.fonte)}${pg ? `<br><span class="nota">${pg}</span>` : `<br><span class="nota">${esc(c.descricao)}</span>`}`;
}

function semLinha(d) {
  const sem = d.semLinha ?? [];
  const dup = d.duplicados ?? [];
  if (!sem.length && !dup.length) return "";
  return `<section class="card cb-orfaos" aria-labelledby="cb-orfaos-t"><h2 id="cb-orfaos-t" class="cb-h2">Registrados no sistema, sem linha correspondente</h2>
${dup.length ? `<h3>Possíveis registros em dobro</h3><p class="nota">O mesmo valor, na mesma data, registrado mais vezes do que aparece no extrato. Um deles pode ser duplicidade, inclusive na DRE: conferir o comprovante antes de cancelar qualquer um.</p>
<ul class="lista-simples">${dup.map((g) => `<li><span>${esc(dataBR(g.data))} · ${esc(moeda(g.valorCentavos))}: ${esc(String(g.registros.length))} registros para ${esc(String(g.linhasNoExtrato))} linha(s) no extrato</span><span class="nota">${g.registros.map(pagamentoResumo).join("<br>")}</span></li>`).join("")}</ul>` : ""}
${sem.length ? `<h3>Pagamentos sem linha no extrato do período</h3><p class="nota">Podem ter saído de outra conta, em outra data ou junto com outro pagamento. Não são apagados nem ajustados aqui.</p>
<ul class="lista-simples">${sem.map((c) => `<li><span>${pagamentoResumo(c)}</span></li>`).join("")}</ul>` : ""}
</section>`;
}

const ABAS = [["visao", "Visão Geral"], ["pagamentos", "Pagamentos"], ["recebimentos", "Recebimentos"], ["agrupada", "Conciliação Agrupada"], ["transferencias", "Transferências e Estornos"], ["historico", "Histórico"]];
/** Origem do crédito pelo histórico do extrato (só agrupa a leitura; não classifica nem reconhece receita). */
const ORIGENS = [["iFood", /IFOOD/i], ["99Food", /\b99\b|NOVENTA|99 ?FOOD|99TECNOLOGIA|99 TECNOLOGIA/i], ["FirstData / Fiserv", /FIRST ?DATA|FISERV|\bBIN\b/i], ["Mercado Pago", /MERCADO ?PAGO|MP ALIMENTOS|\bMP\b/i], ["Pix recebido", /PIX/i]];
export const origemDoCredito = (h) => (ORIGENS.find(([, re]) => re.test(h ?? "")) ?? ["Outros"])[0];

function indicadores(d) {
  const s = d.saldos ?? {}; const i = d.indicadores;
  if (!i) return "";
  const card = (rotulo, conteudo, nota, tom = "") => `<div class="cb-ind${tom ? ` cb-ind--${tom}` : ""}"><span class="cb-ind__rotulo">${esc(rotulo)}</span>${conteudo}${nota ? `<span class="nota">${esc(nota)}</span>` : ""}</div>`;
  const qtd = (n) => `<span class="cb-ind__qtd">${esc(String(n))}</span>`;
  return `<section class="cb-indicadores" aria-label="Indicadores da conta no período">
${card("Saldo inicial registrado", valor(s.inicialRegistradoCentavos), s.origemDoSaldoRegistrado === "SALDO_INFORMADO_MAIS_MOVIMENTACOES" ? "saldo informado da conta + movimentações" : "sem saldo informado: só movimentações")}
${card("Entradas no extrato", valor(i.entradasCentavos), "soma dos créditos do período")}
${card("Saídas no extrato", valor(-i.saidasCentavos), "soma dos débitos do período")}
${card("Conciliadas", `${qtd(i.conciliadas.quantidade)}${valor(i.conciliadas.valorCentavos)}`, i.definicoes?.conciliadas, "ok")}
${card("Pendentes", `${qtd(i.pendentes.quantidade)}${valor(i.pendentes.valorCentavos)}`, i.definicoes?.pendentes, i.pendentes.quantidade ? "alerta" : "ok")}
${card("Comprovadas a vincular", qtd(i.comprovadas), "identidade + valor + data, um único candidato", "ok")}
${card("Prováveis a conferir", qtd(i.provaveis), "faltam evidências de identidade: conferir o comprovante", "info")}
</section>`;
}

function cabecalho(d, ctx) {
  const linhas = d.totalLinhas ?? (d.linhas ?? []).length;
  const i = d.indicadores;
  const resolvidas = i ? linhas - i.pendentes.quantidade : null;
  const cobertura = linhas && resolvidas !== null ? Math.round((resolvidas / linhas) * 100) : null;
  const comprovadas = d.resumo?.porClasse?.COMPROVADA?.quantidade ?? 0;
  const haPendentes = (d.linhas ?? []).some(PENDENTE);
  const meta = [ctx.unidadeNome, d.conta.nome, d.periodo.inicio.slice(0, 7) === d.periodo.fim.slice(0, 7) ? `competência ${d.periodo.inicio.slice(5, 7)}/${d.periodo.inicio.slice(0, 4)}` : null,
    `${dataBR(d.periodo.inicio)} a ${dataBR(d.periodo.fim)}`, d.saldos?.dataFinalOficial ? `extrato até ${dataBR(d.saldos.dataFinalOficial)}` : null].filter(Boolean);
  return `<header class="cabecalho cb-cabecalho"><div><h1>Conciliação bancária</h1><p class="subtitulo">${meta.map(esc).join(" · ")}</p>
<p class="nota cb-cobertura">${cobertura === null ? "" : `${esc(String(resolvidas))} de ${esc(String(linhas))} linha(s) resolvidas (${esc(String(cobertura))}%)`}${d.atualizadoEm ? ` · atualizado ${esc(dataBR(String(d.atualizadoEm).slice(0, 10)))} ${esc(String(d.atualizadoEm).slice(11, 16))}` : ""}</p></div>
<div class="cb-cabecalho__acoes">
${haPendentes ? '<button type="button" class="botao" data-cb-proxima>Próxima pendência</button><span class="nota" role="status" aria-live="polite" data-cb-proxima-msg></span>' : ""}
<button type="button" class="botao" data-cb-exportar>Exportar CSV</button>
${comprovadas && pode(ctx, "conciliar") ? `<button type="button" class="botao botao--primario" data-detalhe="cb-lote:${esc(d.conta.id)}|${esc(d.periodo.inicio)}|${esc(d.periodo.fim)}">Conferir lote de comprovadas (${esc(String(comprovadas))})</button>` : ""}
</div></header>`;
}

function tabelaDeLinhas(d, linhas, { vazio = "Nenhuma linha com estes filtros." } = {}) {
  if (!linhas.length) return `<p class="nota vazio-lista">${esc(vazio)}</p>`;
  return `<div class="tabela-rolavel"><table class="tabela"><thead><tr><th scope="col">Data</th><th scope="col" class="esquerda">Extrato</th><th scope="col" class="num">Valor</th><th scope="col" class="esquerda">Situação</th><th scope="col" class="esquerda">Classificação</th><th scope="col"><span class="visualmente-oculto">Ação</span></th></tr></thead>
<tbody>${linhas.map((l) => linhaDaTabela({ ...l, rotuloSugestao: d.classificacoes?.[l.sugestaoClassificacao], rotuloClassificacao: l.classificacao ? d.classificacoes?.[l.classificacao.codigo] : null })).join("")}</tbody></table></div>`;
}

function recebimentosPorOrigem(linhas) {
  const grupos = new Map();
  for (const l of linhas.filter((x) => x.sentido === "ENTRADA")) {
    const o = origemDoCredito(l.historico);
    const g = grupos.get(o) ?? { quantidade: 0, valorCentavos: 0, pendentes: 0 };
    g.quantidade += 1; g.valorCentavos += l.valorCentavos; if (PENDENTE(l)) g.pendentes += 1;
    grupos.set(o, g);
  }
  if (!grupos.size) return "";
  return `<ul class="cb-origens">${[...grupos].sort((a, b) => b[1].valorCentavos - a[1].valorCentavos).map(([o, g]) => `<li><strong>${esc(o)}</strong><span>${esc(String(g.quantidade))} crédito(s) · ${esc(moeda(g.valorCentavos))}</span><span class="nota">${esc(String(g.pendentes))} pendente(s)</span></li>`).join("")}</ul>
<p class="nota">A origem é lida do histórico do extrato só para organizar. Repasse de plataforma liquida recebível (não é receita nova); taxa de processamento e juros de antecipação são conferidos no recebível, separadamente.</p>`;
}

function creditosPorSituacao(c) {
  if (!c?.categorias?.length) return "";
  const u = c.universo;
  return `<section class="card"><h2 class="cb-h2">Créditos por situação</h2>
<p class="nota">${esc(String(u.creditos))} crédito(s): ${esc(String(u.conciliados))} conciliado(s) e ${esc(String(u.pendentes))} pendente(s) — ${esc(String(u.pendentesComCandidato))} com recebível/pagamento candidato e ${esc(String(u.pendentesSemCandidato))} sem candidato (${esc(String(u.pendentesSemCandidatoQuePedemRecebivel))} pedem "conferir recebível"; os demais são transferência/devolução a conferir).</p>
<ul class="cb-origens">${c.categorias.map((g) => `<li><strong>${esc(g.rotulo)}</strong><span>${esc(String(g.quantidade))} crédito(s) · ${esc(moeda(g.valorCentavos))}</span><span class="nota">${esc(String(g.pendentes))} pendente(s)</span></li>`).join("")}</ul>
<p class="nota">${esc(c.aviso)}</p></section>`;
}

function transferencias(d) {
  const t = d.transferenciasEEstornos;
  if (!t) return '<p class="nota">Sem informação.</p>';
  const lado = (l, rot) => `<div class="cb-lado"><span class="par-vinculo__rotulo">${esc(rot)}</span><strong>${esc(l.favorecido ?? l.historico)}</strong><span class="nota">${esc(dataBR(l.data))} · ${esc(l.historico)}</span><span class="par-vinculo__valor">${valor(l.sentido === "SAIDA" ? -l.valorCentavos : l.valorCentavos)}</span><button type="button" class="link-botao" data-detalhe="cb-linha:${esc(l.propostaId)}">abrir</button></div>`;
  const TIPO = { ESTORNO_OU_DEVOLUCAO: "Estorno ou devolução", TRANSFERENCIA: "Transferência", MESMO_VALOR: "Mesmo valor" };
  return `<p class="aviso">${esc(t.aviso)}</p>
${t.pares.length ? `<ul class="cb-pares">${t.pares.map((p) => `<li class="cb-par cb-par--${esc(p.forca.toLowerCase())}"><p><span class="selo selo--${p.forca === "FRACO" ? "neutro" : "info"}">${esc(TIPO[p.tipo] ?? p.tipo)}</span>${p.forca === "FRACO" ? ' <span class="nota">indício fraco: só o valor coincide</span>' : ""} <span class="nota">${esc(p.evidencias.map((e) => e.toLowerCase().replaceAll("_", " ")).join(" · "))}${p.diferencaDias ? ` · ${esc(String(Math.abs(p.diferencaDias)))} dia(s) entre as linhas` : ""}</span></p>
<div class="cb-lado-a-lado">${lado(p.saida, "Saída")}<span class="par-vinculo__liga" aria-hidden="true">⇄</span>${lado(p.entrada, "Entrada")}</div></li>`).join("")}</ul>` : '<p class="nota">Nenhum par de mesmo valor e sentidos opostos no período.</p>'}
${t.transferenciasSemPar.length ? `<h3>Transferências sem par nesta conta</h3><p class="nota">A conta do outro lado não é presumida: confirmar com o extrato da outra conta ou com o comprovante.</p><ul class="lista-simples">${t.transferenciasSemPar.map((x) => `<li><span>${esc(dataBR(x.linha.data))} · ${esc(x.linha.historico)}</span>${valor(x.linha.sentido === "SAIDA" ? -x.linha.valorCentavos : x.linha.valorCentavos)}<button type="button" class="link-botao" data-detalhe="cb-linha:${esc(x.linha.propostaId)}">abrir</button></li>`).join("")}</ul>` : ""}`;
}

function historico(d, linhas) {
  const feitas = linhas.filter((l) => ["CONCILIADA", "REGISTRADA_CONCILIADA"].includes(l.situacao) || l.desfeito);
  if (!feitas.length) return '<p class="nota vazio-lista">Nenhuma conciliação neste período.</p>';
  return `<ul class="lista-simples cb-historico">${ordenarLinhas(feitas, "data-desc").map((l) => `<li><span><strong>${esc(l.favorecido ?? l.historico)}</strong> · ${esc(dataBR(l.data))}<br><span class="nota">${l.situacao === "CONCILIADA" ? `vinculada a pagamento já registrado${l.vinculo?.em ? ` em ${esc(dataBR(String(l.vinculo.em).slice(0, 10)))}` : ""}` : l.situacao === "REGISTRADA_CONCILIADA" ? "registrada e com baixa/liquidação" : ""}${l.desfeito ? ` · vínculo anterior desfeito em ${esc(dataBR(String(l.desfeito.em).slice(0, 10)))}: ${esc(l.desfeito.justificativa ?? "")}` : ""}</span></span>${valor(l.sentido === "SAIDA" ? -l.valorCentavos : l.valorCentavos)}<button type="button" class="link-botao" data-detalhe="cb-linha:${esc(l.propostaId)}">abrir</button></li>`).join("")}</ul>`;
}

/** CSV das linhas da tela (filtros aplicados). Sem ids internos além da referência da linha. */
export function csvDasLinhas(d) {
  const c = (v) => `"${String(v ?? "").replaceAll('"', '""')}"`;
  const reais = (n) => (n / 100).toFixed(2).replace(".", ",");
  const cab = ["Data", "Sentido", "Valor", "Favorecido", "Histórico", "Situação", "Correspondência", "Classificação", "Ação sugerida"];
  return [cab.map(c).join(";"), ...ordenarLinhas(d.linhas ?? [], "data").map((l) => [dataBR(l.data), l.sentido === "SAIDA" ? "Saída" : "Entrada", reais(l.sentido === "SAIDA" ? -l.valorCentavos : l.valorCentavos), l.favorecido, l.historico, l.rotuloSituacao, CLASSE_CURTA[l.classe] ?? "", l.classificacao?.codigo ?? "", l.acaoSugerida ?? ""].map(c).join(";"))].join("\r\n");
}

/** Tela principal. */
export function conciliacaoBancaria(d, ctx = {}) {
  if (!d?.conta) {
    return `<header class="cabecalho"><div><h1>Conciliação bancária</h1><p class="subtitulo">Nenhuma conta bancária cadastrada nesta unidade.</p></div></header>`;
  }
  const aba = ABAS.some(([k]) => k === ctx.aba) ? ctx.aba : "visao";
  const linhas = ordenarLinhas(d.linhas ?? [], ctx.ordem ?? "data");
  const painel = (k, conteudo) => `<section class="cb-painel" data-cb-painel="${k}" id="cb-painel-${k}" role="tabpanel" aria-labelledby="cb-aba-${k}"${k === aba ? "" : " hidden"}>${conteudo}</section>`;
  const tabela = (titulo, ls, vazio) => `<section class="card cb-tabela" aria-labelledby="cb-t-${titulo.length}"><h2 id="cb-t-${titulo.length}" class="cb-h2">${esc(titulo)} <span class="nota">${esc(String(ls.length))} de ${esc(String(d.totalLinhas ?? linhas.length))}</span></h2>${tabelaDeLinhas(d, ls, { vazio })}</section>`;
  return `${cabecalho(d, ctx)}
${filtros(d, ctx.ordem ?? "data", aba)}
<p class="aviso cb-aviso">${esc(d.aviso ?? "")}</p>
${saldos(d.saldos)}
${indicadores(d)}
<nav class="abas abas--botoes cb-abas" role="tablist" aria-label="Partes da conciliação">${ABAS.map(([k, r]) => `<button type="button" role="tab" id="cb-aba-${k}" aria-controls="cb-painel-${k}" data-cb-aba="${k}" aria-selected="${k === aba}"${k === aba ? ' aria-current="page"' : ""}>${esc(r)}</button>`).join("")}</nav>
${painel("visao", `${resumo(d.resumo)}
<section class="card cb-tabela" aria-labelledby="cb-linhas-t"><h2 id="cb-linhas-t" class="cb-h2">Linhas do extrato <span class="nota">${esc(String(linhas.length))} de ${esc(String(d.totalLinhas ?? linhas.length))}</span></h2>
${tabelaDeLinhas(d, linhas)}</section>
${semLinha(d)}`)}
${painel("pagamentos", tabela("Saídas do extrato", linhas.filter((l) => l.sentido === "SAIDA"), "Nenhuma saída com estes filtros."))}
${painel("recebimentos", `${creditosPorSituacao(d.creditos)}<section class="card"><h2 class="cb-h2">Créditos por origem</h2>${recebimentosPorOrigem(linhas) || '<p class="nota">Nenhum crédito no período.</p>'}</section>${tabela("Entradas do extrato", linhas.filter((l) => l.sentido === "ENTRADA"), "Nenhuma entrada com estes filtros.")}`)}
${painel("agrupada", `<p class="nota">Uma linha que paga várias contas (ou várias linhas para uma conta). Abra a linha para ver as combinações de soma EXATA sugeridas; diferença não explicada nunca é completada nem rateada.</p>${tabela("Agrupadas e divergentes", linhas.filter((l) => ["AGRUPADA", "DIVERGENTE"].includes(l.classe) || (l.situacao === "REGISTRADA" && l.sentido === "SAIDA")), "Nenhuma linha agrupada ou divergente.")}`)}
${painel("transferencias", `<section class="card">${transferencias(d)}</section>`)}
${painel("historico", `<section class="card"><h2 class="cb-h2">Conciliações do período</h2>${historico(d, linhas)}</section>`)}`;
}

/** Bloco das sugestões explicadas (motor único). */
function sugestoesExplicadas(titulo, s, { acaoDe, rejeitar = null } = {}) {
  if (!s) return "";
  const TOM_NIVEL = { COMPROVADA: "ok", PROVAVEL: "info", AMBIGUA: "alerta", DIVERGENTE: "erro", SEM_CORRESPONDENCIA: "neutro" };
  const ev = (lista, sinal) => lista.map((e) => `<li class="cb-ev cb-ev--${sinal}">${sinal === "a-favor" ? "✓" : "✗"} ${esc(e.texto)}</li>`).join("");
  const nome = (c) => c.contraparteNome ?? c.favorecido ?? (c.nomes ?? [])[0] ?? c.descricao ?? "Sem descrição";
  const cartao = (x) => `<li class="cb-sug${x.principal ? " cb-sug--principal" : ""}"><div class="cb-sug__topo"><strong>${esc(nome(x.candidato))}</strong>${valor(x.candidato.saldoCentavos ?? x.candidato.valorCentavos)}</div>
<span class="nota">${x.candidato.data ? esc(dataBR(x.candidato.data)) : ""}${x.candidato.descricao && x.candidato.descricao !== nome(x.candidato) ? ` · ${esc(x.candidato.descricao)}` : ""}${x.candidato.conta ? ` · ${esc(x.candidato.conta.nome)}` : ""}</span>
<span class="nota">Diferença de valor: ${esc(x.diferencaCentavos ? moeda(x.diferencaCentavos) : "nenhuma")} · ${x.diferencaDias === null ? "sem data" : x.diferencaDias === 0 ? "mesma data" : `${esc(String(Math.abs(x.diferencaDias)))} dia(s) de distância`} · pontuação ${esc(String(x.pontuacao))}</span>
<ul class="cb-evidencias">${ev(x.favoraveis, "a-favor")}${ev(x.contrarias, "contra")}</ul>${x.reapresentada ? `<p class="cb-voltou" role="note"><strong>Voltou a ser sugerida</strong> (rejeitada em ${esc(dataBR(String(x.reapresentada.rejeitadaEm ?? "").slice(0, 10)))}): ${esc(x.reapresentada.porque.join("; "))}.</p>` : ""}${acaoDe ? acaoDe(x) : ""}${rejeitar ? formRejeitar(rejeitar.propostaId, x) : ""}</li>`;
  return `<section class="cb-inteligencia" aria-label="${esc(titulo)}"><h3>${esc(titulo)}</h3>
<p class="cb-situacao"><span class="selo selo--${TOM_NIVEL[s.nivel] ?? "neutro"}">${esc(s.rotulo)}</span> <span>${esc(s.motivo)}</span></p>
${s.sugestoes.length ? `<ol class="cb-sugestoes">${s.sugestoes.map(cartao).join("")}</ol>` : ""}
${s.rejeitadasOcultas?.length ? `<p class="nota">${esc(String(s.rejeitadasOcultas.length))} sugestão(ões) rejeitada(s) por uma pessoa não aparece(m) aqui (veja "Sugestões rejeitadas" abaixo).</p>` : ""}
${s.outrosCandidatos ? `<p class="nota">Mais ${esc(String(s.outrosCandidatos))} candidato(s) com pontuação menor.</p>` : ""}
${s.bloqueados?.length ? `<details><summary>${esc(String(s.bloqueados.length))} candidato(s) bloqueado(s) por segurança</summary><ul class="lista-simples">${s.bloqueados.map((b) => `<li><span>${esc(nome(b.candidato))} · ${esc(moeda(b.candidato.saldoCentavos ?? b.candidato.valorCentavos))}<br><span class="nota">${esc(b.restricoes.map((r) => r.texto).join("; "))}</span></span></li>`).join("")}</ul></details>` : ""}
<p class="nota">${esc(s.aviso)}</p></section>`;
}

/** Rejeitar UMA sugestão desta linha (vale só para este candidato, nas mesmas condições; não bloqueia o fornecedor; dá para desfazer). */
const formRejeitar = (propostaId, x) => acao({ url: "/api/fv2/acoes/conciliacao-bancaria/rejeitar-sugestao", rotulo: "Não é este", classe: "cb-rejeitar cb-acao--secundaria", recarregar: `cb-linha:${propostaId}`,
  aviso: "Confirmo: esta sugestão não corresponde a esta linha. Ela deixa de aparecer nas mesmas condições (não cancela conta, não concilia, não baixa; posso desfazer).",
  campos: `${oculto("proposta", propostaId)}${oculto("candidato", x.id)}${oculto("candidatoTipo", x.tipo)}<label class="cb-rejeitar__motivo">Motivo (opcional) <input name="motivo" maxlength="300" placeholder="Por que não é este"></label>` });
function rejeitadas(d, ctx) {
  const r = d.inteligencia?.rejeicoes;
  if (!r || (!r.ativas.length && !r.historico.length)) return "";
  const l = d.linha;
  const item = (x, ativa) => `<li><span><strong>${esc(x.candidato?.contraparte ?? x.candidato?.descricao ?? "Candidato")}</strong> · ${esc(moeda(x.candidato?.saldoCentavos ?? x.candidato?.valorCentavos ?? 0))}<br><span class="nota">${ativa ? "Rejeitada" : x.desfeita ? "Rejeição desfeita" : "Substituída por rejeição mais recente"} em ${esc(dataBR(String(x.desfeita?.em ?? x.em).slice(0, 10)))}${x.motivo ? ` · motivo: ${esc(x.motivo)}` : ""}${x.desfeita?.justificativa ? ` · ${esc(x.desfeita.justificativa)}` : ""}</span></span>
${ativa && pode(ctx, "conciliar") && d.recursos?.escritas !== false ? acao({ url: "/api/fv2/acoes/conciliacao-bancaria/desfazer-rejeicao", rotulo: "Desfazer rejeição", classe: "cb-acao--secundaria", recarregar: `cb-linha:${l.propostaId}`, aviso: "Confirmo: desfazer esta rejeição (o histórico é mantido).", campos: `${oculto("proposta", l.propostaId)}${oculto("rejeicao", x.id)}` }) : ""}</li>`;
  return `<section class="cb-inteligencia" aria-label="Sugestões rejeitadas"><h3>Sugestões rejeitadas nesta linha</h3>
${r.ativas.length ? `<ul class="lista-simples">${r.ativas.map((x) => item(x, true)).join("")}</ul>` : '<p class="nota">Nenhuma rejeição ativa.</p>'}
${r.historico.length ? `<details><summary>Histórico (${esc(String(r.historico.length))})</summary><ul class="lista-simples">${r.historico.map((x) => item(x, false)).join("")}</ul></details>` : ""}
<p class="nota">Rejeitar não bloqueia o fornecedor: a sugestão volta, dizendo o motivo, se a versão, o saldo ou as evidências mudarem.</p></section>`;
}

const ROTULO_FINALIDADE = { TRANSFERENCIA_SIMPLES: "Transferência simples", ANTECIPACAO: "Antecipação", REEMBOLSO: "Reembolso", PAGAMENTO_POR_OUTRA_EMPRESA: "Pagamento por outra empresa", REPASSE_TERCEIRO: "Repasse para terceiro", DESPESA_COMPARTILHADA: "Despesa compartilhada", ENCARGO_TRABALHISTA: "Encargo trabalhista (ex.: FGTS)", SEM_FINALIDADE_COMPROVADA: "Sem finalidade comprovada" };
/** Duas confirmações separadas: (1) o dinheiro andou entre as contas; (2) para que serviu. Nenhuma cria lançamento, baixa ou conciliação. */
function confirmacoesDaTransferencia(d, ctx, me) {
  const t = d.inteligencia?.transferenciaConfirmada ?? {};
  const l = d.linha;
  const quando = (r) => dataBR(String(r.em).slice(0, 10));
  const pode_ = pode(ctx, "conciliar") && d.recursos?.escritas !== false; // fase somente leitura: sem botões (o servidor também recusa)
  const sugerida = me.finalidades?.[0]?.codigo;
  return `<div class="cb-confirmacoes"><h4>Confirmações (separadas)</h4>
<p><strong>1. Movimentação bancária:</strong> ${t.bancaria ? `confirmada em ${esc(quando(t.bancaria))}` : "não confirmada"}</p>
${!t.bancaria && pode_ ? acao({ url: "/api/fv2/acoes/conciliacao-bancaria/confirmar-transferencia", rotulo: "Confirmar que a transferência ocorreu", classe: "cb-acao--secundaria", recarregar: `cb-linha:${l.propostaId}`, aviso: "Confirmo: a movimentação bancária ocorreu entre as contas (não confirma a finalidade).", campos: `${oculto("proposta", l.propostaId)}${oculto("etapa", "BANCARIA")}` }) : ""}
<p><strong>2. Finalidade financeira:</strong> ${t.finalidade ? `${esc(ROTULO_FINALIDADE[t.finalidade.codigo] ?? t.finalidade.codigo)} · confirmada em ${esc(quando(t.finalidade))}` : "não confirmada"}</p>
${pode_ ? acao({ url: "/api/fv2/acoes/conciliacao-bancaria/confirmar-transferencia", rotulo: "Confirmar finalidade", classe: "cb-acao--secundaria", recarregar: `cb-linha:${l.propostaId}`, aviso: "Confirmo a finalidade escolhida (não cria empréstimo, receita, despesa, baixa nem conciliação).", campos: `${oculto("proposta", l.propostaId)}${oculto("etapa", "FINALIDADE")}<label>Finalidade <select name="finalidade">${(d.inteligencia?.finalidadesConfirmaveis ?? []).map((c) => `<option value="${esc(c)}"${c === sugerida ? " selected" : ""}>${esc(ROTULO_FINALIDADE[c] ?? c)}</option>`).join("")}</select></label>` }) : ""}
<p class="nota">Confirmar não cria empréstimo, receita, despesa, baixa nem conciliação, e não altera a outra empresa. Confirmar a transferência não confirma a finalidade (e vice-versa).</p></div>`;
}

/** Sugestões do motor único no painel da linha: pagamentos já registrados (vínculo), contas em aberto (baixa) e combinações. */
function inteligencia(d, ctx) {
  const ia = d.inteligencia;
  if (!ia) return "";
  const l = d.linha;
  const podeRejeitar = pode(ctx, "conciliar") && d.recursos?.escritas !== false && ["PENDENTE_VINCULO", "PENDENTE_REGISTRO", "REGISTRADA"].includes(l.situacao);
  const rej = podeRejeitar ? { propostaId: l.propostaId } : null;
  const baixa = l.situacao === "REGISTRADA" && l.sentido === "SAIDA" && l.movimentacao && pode(ctx, "vincular_pagamento");
  const EFEITO = { VINCULAR_PAGAMENTO_EXISTENTE: "Vincular ao pagamento já registrado", BAIXAR_CONTA_ABERTA: "Baixar conta em aberto", BAIXAR_AGRUPADO: "Baixa agrupada", REGISTRAR_LINHA: "Registrar a linha", PREPARAR_CONTA: "Preparar conta a pagar", CONFERIR_RECEBIVEL: "Conferir o recebível", CONFERIR_FINALIDADE_TRANSFERENCIA: "Conferir a finalidade da transferência", CONFERIR_REEMBOLSO_ENTRE_EMPRESAS: "Conferir em Contas entre Empresas", DESFAZER: "Desfazer vínculo" };
  const comb = ia.combinacoes?.combinacoes ?? [];
  const oc = ia.origemCredito;
  const origem = oc ? `<section class="cb-inteligencia"><h3>Origem provável do crédito: ${esc(oc.rotulo)}</h3><p class="nota">${esc(oc.aviso)}${oc.naoEFaturamento ? " Provavelmente não é faturamento novo." : ""}</p><p><strong>Documento que falta para conciliar:</strong> ${esc(oc.documentoNecessario)}</p></section>` : "";
  const me = ia.movimentoEntreEmpresas;
  const entreEmp = me ? `<section class="cb-inteligencia"><h3>Movimento entre empresas</h3><ol class="lista-simples">${me.sequencia.map((x) => `<li><strong>${esc(x.papel)}</strong> · ${esc(x.data)} · ${esc(moeda(x.valorCentavos))} <span class="nota">${esc(x.historico)}</span></li>`).join("")}</ol>${me.finalidades.map((f) => `<p><strong>${esc(f.texto)}</strong> <span class="nota">(${f.confianca === "PROVAVEL" ? "provável" : "não comprovada"})</span>${(f.detalhe ?? []).map((x) => x.conta ? ` — conta em aberto compatível: ${esc(x.conta)}` : "").join("")}</p>`).join("")}${me.evidencias.map((x) => `<p class="nota">${esc(x)}</p>`).join("")}<p class="nota">${esc(me.aviso)}</p>${confirmacoesDaTransferencia(d, ctx, me)}</section>` : "";
  const ci = ia.composicaoDaSaidaIntegral;
  const comp = ci ? `<section class="cb-inteligencia"><h3>Esta saída pode ser uma despesa dividida entre empresas (hipótese matemática — não é cobrança compartilhada confirmada)</h3><p class="nota">${esc(ci.aviso)}</p>${ci.composicoes.map((x) => `<ul class="lista-simples"><li>Saída integral: <strong>${esc(moeda(x.integralCentavos))}</strong></li><li>Parte desta empresa: ${esc(moeda(x.partePropria.valorCentavos))} — ${esc(x.partePropria.contraparteNome ?? x.partePropria.descricao ?? "conta")} (${esc(String(x.partePropria.situacao).toLowerCase())}, ${x.partePropria.pagamentosRegistrados} pagamento(s) registrado(s))</li><li>Recebido de outras empresas: ${esc(moeda(x.recebidoCentavos))} (${x.recebidoDeOutrasEmpresas.map((e) => `${esc(dataBR(e.data))} ${esc(moeda(e.valorCentavos))}`).join("; ")})</li><li>${x.residualCentavos === 0 ? "<strong>Fecha exatamente.</strong>" : `Residual sem explicação: <strong>${esc(moeda(x.residualCentavos))}</strong> (não classificado; precisa de documento)`}</li></ul>`).join("")}</section>` : "";
  return `<div class="cb-ia">
${rejeitadas(d, ctx)}
${comp}
${entreEmp}
${origem}
${sugestoesExplicadas("Pagamentos já registrados que podem ser esta linha", ia.pagamentos, { rejeitar: rej })}
${sugestoesExplicadas(l.sentido === "SAIDA" ? "Operação entre empresas em aberto que esta saída pode reembolsar" : "Operação entre empresas em aberto que este crédito pode reembolsar", ia.entreEmpresas, { rejeitar: rej })}
${sugestoesExplicadas(l.sentido === "SAIDA" ? "Contas a pagar em aberto que esta saída pode quitar" : "Recebíveis em aberto que este crédito pode liquidar", ia.titulos, {
    rejeitar: rej, acaoDe: (x) => (baixa && x.candidato.tipo === "OBRIGACAO" ? `<button type="button" class="botao botao--pequeno" data-detalhe="vinculo:${esc(x.id)}|${esc(l.movimentacao.id)}">${x.diferencaCentavos < 0 ? "Prévia da baixa parcial" : "Prévia da baixa"}</button>` : "") })}
${comb.length ? `<section class="cb-inteligencia"><h3>Combinações com soma exata</h3><p class="nota">Contas cuja soma é exatamente o valor da linha. Nada é rateado: só soma exata, e a baixa só acontece depois da prévia e da confirmação.</p>
${comb.map((c, i) => `<form class="cb-agrupada" aria-label="Combinação ${i + 1}"><ul class="lista-simples">${c.itens.map((t) => `<li><label class="caixa-marcar"><input type="checkbox" data-cb-agrupar value="${esc(t.id)}" checked> ${esc(t.contraparteNome ?? t.descricao ?? "")}${t.descricao && t.contraparteNome ? ` · ${esc(t.descricao)}` : ""}${t.vencimento ? ` · vence ${esc(dataBR(t.vencimento))}` : ""}</label>${valor(t.valorCentavos)}</li>`).join("")}</ul>${baixa ? `<button type="button" class="botao" data-cb-previa-agrupada="${esc(l.movimentacao.id)}">Prévia da baixa agrupada</button>` : ""}</form>`).join("")}
${ia.combinacoes.limiteAtingido ? '<p class="nota">A busca parou no limite de segurança: pode haver outras combinações.</p>' : ""}</section>` : ""}
${(ia.acoes ?? []).length ? `<section class="cb-inteligencia"><h3>O que pode ser feito com esta linha</h3><ul class="lista-simples">${ia.acoes.map((a) => `<li><span><strong>${esc(EFEITO[a.codigo] ?? a.codigo)}</strong><br><span class="nota">${esc(a.efeito)}</span></span></li>`).join("")}</ul></section>` : ""}
</div>`;
}

/** Painel de UMA linha: o extrato e o(s) pagamento(s) lado a lado, e as ações possíveis para a situação dela. */
export function detalheDaLinha(d, ctx = {}) {
  const l = d.linha;
  const cls = d.classificacoes ?? {};
  const lado = `<div class="par-vinculo__lado cb-lado"><span class="par-vinculo__rotulo">Linha do extrato</span><strong>${esc(l.favorecido ?? l.historico)}</strong><span class="nota">${esc(dataBR(l.data))} · ${esc(d.conta.nome)}</span><span class="nota">${esc(l.historico)}</span><span class="par-vinculo__valor">${l.sentido === "SAIDA" ? valor(-l.valorCentavos) : valor(l.valorCentavos)}</span></div>`;
  const cand = (c) => `<div class="par-vinculo__lado cb-lado"><span class="par-vinculo__rotulo">${esc(ORIGEM[c.fonte] ?? c.fonte)} · ${esc(c.situacaoConciliacao === "NAO_CONCILIADA" ? "não conciliado" : c.situacaoConciliacao.toLowerCase())}</span>
<strong>${esc((c.pagamentos ?? [])[0]?.contraparte ?? c.descricao)}</strong>
${(c.pagamentos ?? []).map((p) => `<span class="nota">${esc(p.descricao ?? "")}${p.competencia ? ` · competência ${esc(p.competencia)}` : ""}${p.categoria ? ` · ${esc(p.categoria)}` : ""}</span>`).join("")}
<span class="nota">${esc(dataBR(c.data))}${c.diferencaDias ? ` · ${esc(String(Math.abs(c.diferencaDias)))} dia(s) ${c.diferencaDias > 0 ? "antes do banco" : "depois do banco"}` : " · mesma data"}${c.diferencaCentavos ? ` · diferença ${esc(moeda(c.diferencaCentavos))}` : ""}</span>
<span class="par-vinculo__valor">${valor(c.valorCentavos)}</span></div>`;
  const candidatos = l.candidatos ?? [];
  const sel = (nome, opcoes, atual) => `<select name="${esc(nome)}" required>${opcoes.map(([v, r]) => opcao(v, r, atual)).join("")}</select>`;
  const blocos = [];
  if (l.situacao === "PENDENTE_VINCULO" && pode(ctx, "conciliar")) {
    const exige = l.classe !== "COMPROVADA";
    blocos.push(`<h3>Vincular ao pagamento existente</h3><p class="nota">${esc(l.acaoSugerida ?? "")} Nenhuma saída, despesa ou baixa nova é criada.</p>
${acao({ url: "/api/fv2/acoes/propostas/vincular-pagamento", rotulo: "Vincular", aviso: "Confirmo: esta linha do extrato é o mesmo dinheiro do(s) pagamento(s) marcado(s).",
    campos: `${oculto("proposta", l.propostaId)}<fieldset class="cb-escolha"><legend>Pagamento(s) que esta linha representa</legend>${candidatos.map((c, i) => `<label class="caixa-marcar"><input type="checkbox" name="movimentacoes" value="${esc(c.id)}" data-multiplo${candidatos.length === 1 && l.classe === "COMPROVADA" ? " checked" : ""}> ${esc(dataBR(c.data))} · ${esc(moeda(c.valorCentavos))} · ${esc((c.pagamentos ?? [])[0]?.contraparte ?? c.descricao)}${i === 0 && candidatos.length > 1 ? "" : ""}</label>`).join("")}</fieldset>
<label>Justificativa${exige ? "" : " (opcional)"} <input name="justificativa" maxlength="500"${exige ? ' required placeholder="O que comprova que é o mesmo dinheiro"' : ""}></label>` })}
${acao({ url: "/api/fv2/acoes/propostas/marcar-nova", rotulo: "Não é este pagamento", aviso: "Confirmo: conferi e esta linha NÃO é nenhum dos pagamentos acima; ela vira movimentação nova.", classe: "cb-acao--secundaria",
    campos: `${oculto("proposta", l.propostaId)}<label>Por quê <input name="justificativa" required maxlength="500"></label>` })}`);
  }
  if (l.situacao === "PENDENTE_REGISTRO" && pode(ctx, "aprovar")) {
    blocos.push(`<h3>Registrar a movimentação bancária</h3><p class="nota">A linha entra na conta como está no extrato. Sem receita, despesa, venda ou baixa: a classificação vem depois.</p>
${acao({ url: "/api/fv2/acoes/conciliacao-bancaria/registrar-linha", rotulo: "Registrar no banco", aviso: "Confirmo: esta linha não corresponde a pagamento já registrado.", campos: `${oculto("proposta", l.propostaId)}<label>Observação <input name="justificativa" required maxlength="500" value="Movimentação conforme o extrato"></label>` })}`);
  }
  if (l.situacao === "REGISTRADA" && l.movimentacao) {
    const sug = l.sentido === "SAIDA" ? d.sugeridos?.obrigacoes ?? [] : d.sugeridos?.recebiveis ?? [];
    blocos.push(`<h3>${l.sentido === "SAIDA" ? "Contas a pagar que esta saída pode quitar" : "Recebíveis que este crédito pode liquidar"}</h3>
${sug.length ? `<ul class="lista-simples cb-sugeridos">${sug.map((t) => `<li><span><strong>${esc(t.contraparte ?? t.descricao ?? (t.canal ? `Recebível ${t.canal}` : "Título sem descrição"))}</strong>${t.contraparte && t.descricao && t.descricao !== t.contraparte ? ` · ${esc(t.descricao)}` : ""}${t.competencia ? ` · ${esc(t.competencia)}` : ""}<br><span class="nota">${t.vencimento ? `vence ${esc(dataBR(t.vencimento))} · ` : ""}${esc(t.situacao.toLowerCase())}${t.diferencaCentavos ? ` · diferença ${esc(moeda(t.diferencaCentavos))}` : " · mesmo valor"}</span></span>${valor(t.valorCentavos)}${l.sentido === "SAIDA" && pode(ctx, "vincular_pagamento") ? `<button type="button" class="botao botao--pequeno" data-detalhe="vinculo:${esc(t.id)}|${esc(l.movimentacao.id)}">Prévia da baixa</button>` : ""}</li>`).join("")}</ul>
${l.sentido === "SAIDA" && pode(ctx, "vincular_pagamento") ? `<form class="cb-agrupada" data-previa-agrupada="" aria-label="Baixa de várias contas com esta saída"><p class="nota">Várias contas pagas por esta mesma saída (pagamento agrupado) ou parte dela (parcial): marque as contas e veja a prévia. A baixa só acontece depois de confirmar na prévia.</p>
${sug.map((t) => `<label class="caixa-marcar"><input type="checkbox" data-cb-agrupar value="${esc(t.id)}"> ${esc(t.contraparte ?? t.descricao ?? "")} · ${esc(moeda(t.valorCentavos))}</label>`).join("")}
<button type="button" class="botao" data-cb-previa-agrupada="${esc(l.movimentacao.id)}">Prévia da baixa agrupada</button></form>` : ""}` : '<p class="nota">Nenhum título em aberto parecido. Classifique a linha abaixo.</p>'}`);
  }
  if (l.situacao === "CONCILIADA" && pode(ctx, "conciliar")) {
    blocos.push(`<h3>Desfazer a conciliação</h3><p class="nota">A conciliação fica registrada como desfeita (quem, quando e por quê) e a linha volta para conferência. Nada é apagado.</p>
${acao({ url: "/api/fv2/acoes/conciliacao-bancaria/desfazer", rotulo: "Desfazer conciliação", aviso: "Confirmo: o vínculo desta linha estava errado.", classe: "cb-acao--secundaria", campos: `${oculto("proposta", l.propostaId)}<label>Motivo <input name="justificativa" required maxlength="500"></label>` })}`);
  }
  if (pode(ctx, "conciliar") && l.situacao !== "DESCARTADA") {
    blocos.push(`<details class="cb-mais"${l.semClassificacao ? " open" : ""}><summary>Classificar, registrar divergência ou associar comprovante</summary>
${acao({ url: "/api/fv2/acoes/conciliacao-bancaria/classificar", rotulo: "Salvar classificação", aviso: "Entendo que a classificação é gerencial: não cria receita nem despesa.",
    campos: `${oculto("proposta", l.propostaId)}<label>O que é esta linha ${sel("classificacao", Object.entries(cls), l.classificacao?.codigo ?? l.sugestaoClassificacao)}</label><p class="nota">Sugestão pelo histórico: ${esc(cls[l.sugestaoClassificacao] ?? l.sugestaoClassificacao)}. Transferência entre empresas é registrada em Contas entre Empresas, sem despesa duplicada.</p><label>Observação <input name="observacao" maxlength="300"></label>` })}
${acao({ url: "/api/fv2/acoes/conciliacao-bancaria/divergencia", rotulo: "Registrar divergência", aviso: "Confirmo: a diferença fica registrada até o documento chegar; nada é ajustado.", classe: "cb-acao--secundaria",
    campos: `${oculto("proposta", l.propostaId)}<label>Motivo <input name="motivo" required maxlength="500"></label><label>Documento que falta <input name="documentoFaltante" maxlength="200" placeholder="Ex.: comprovante do Pix, fatura, guia"></label>` })}
${(d.documentos ?? []).length ? acao({ url: "/api/fv2/acoes/conciliacao-bancaria/comprovante", rotulo: "Associar comprovante", aviso: "Confirmo: este documento comprova esta linha.", classe: "cb-acao--secundaria",
    campos: `${oculto("proposta", l.propostaId)}<label>Documento já guardado ${sel("documento", [["", "Escolha…"], ...d.documentos.map((x) => [x.id, `${x.tipo} · ${x.descricao ?? ""}`])], "")}</label>` }) : '<p class="nota">Nenhum documento guardado para associar. O envio de arquivo novo segue pelo cofre documental.</p>'}
</details>`);
  }
  const vinculados = l.situacao === "CONCILIADA" ? "Pagamento vinculado" : l.situacao === "REGISTRADA" ? "Movimentação registrada a partir desta linha" : "Pagamento(s) possível(is)";
  const aa = Boolean(ctx.assistente);
  const cabeca = aa && ctx.cabecaAssistente ? ctx.cabecaAssistente(d, ctx) : `<div class="painel-cabeca"><h2 id="painel-titulo">Linha do extrato</h2><button type="button" class="botao-fechar" data-fechar-painel aria-label="Fechar detalhe">×</button></div>`;
  const situacaoLegada = aa ? "" : `<p class="cb-situacao"><span class="selo selo--${TOM_SITUACAO[l.situacao] ?? "neutro"}">${esc(l.rotuloSituacao)}</span>${l.rotuloClasse ? ` <span class="selo selo--${TOM_CLASSE[l.classe] ?? "neutro"}">${esc(l.rotuloClasse)}</span>` : ""}${l.evidencias?.length ? ` <span class="nota">Evidências: ${esc(l.evidencias.join(", ").toLowerCase().replaceAll("_", " "))}</span>` : ""}</p>`;
  const oficial = `${l.acaoSugerida && !aa ? `<p class="cb-sugerida"><strong>Ação sugerida:</strong> ${esc(l.acaoSugerida)}</p>` : ""}
${blocoNaLinha(d.despesaCompartilhada, l, ctx)}
${inteligencia(d, ctx)}
${blocos.join("\n")}`;
  return `${cabeca}
${situacaoLegada}
${l.parDeEstorno ? '<p class="aviso">Esta linha tem um par de pagamento e estorno no mesmo dia: o efeito líquido é zero e nada deve ser reconhecido como despesa.</p>' : ""}
${l.divergenciaRegistrada ? `<p class="aviso aviso--alerta">Divergência registrada: ${esc(l.divergenciaRegistrada.motivo)}${l.divergenciaRegistrada.documentoFaltante ? ` · falta ${esc(l.divergenciaRegistrada.documentoFaltante)}` : ""}</p>` : ""}
${aa ? ctx.assistente(d, ctx) : ""}<div class="cb-lado-a-lado${aa ? " cb-lado-a-lado--recolhido" : ""}" role="group" aria-label="Extrato e pagamentos lado a lado">${lado}<span class="par-vinculo__liga" aria-hidden="true">⇄</span><div class="cb-candidatos"><span class="par-vinculo__rotulo">${esc(vinculados)}</span>${candidatos.length ? candidatos.map(cand).join("") : l.movimentacao ? cand(l.movimentacao) : '<p class="nota">Nenhum pagamento registrado corresponde a esta linha.</p>'}</div></div>
${aa ? `<details class="cc-oficial"${d.recursos?.escritas === false ? "" : " open"}><summary>Ações oficiais e sugestões completas</summary>${oficial}</details>` : oficial}
${aa && ctx.rodape ? ctx.rodape(d, ctx) : ""}`;
}

/** Lote das comprovadas: prévia revalidada (o que entra e o que fica fora, e por quê) e a confirmação. */
export function loteDeComprovadas(d, ctx = {}) {
  const itens = d.itens ?? [];
  const aptas = itens.filter((i) => i.apta);
  const fora = itens.filter((i) => !i.apta);
  const somenteLeitura = ctx.escritas === false;
  const cartao = (i) => `<li class="cc-lote__item${i.apta ? "" : " cc-lote__item--fora"}">${i.apta ? `<label class="cc-lote__sel"><input type="checkbox" data-cc-lote-sel value="${esc(i.propostaId)}" data-valor="${esc(String(i.valorCentavos))}" checked><span class="visualmente-oculto">Incluir no lote</span></label>` : '<span class="cc-lote__sel cc-lote__sel--fora" aria-hidden="true">—</span>'}
<div class="cc-lote__corpo"><div class="cc-lote__linha1"><strong>${esc(i.favorecido ?? i.historico)}</strong>${valor(i.valorCentavos)}</div>
<div class="cc-lote__linha2"><span>${esc(dataBR(i.data))} · extrato</span>${i.apta ? '<span class="selo selo--ok">Entra</span>' : '<span class="selo selo--alerta">Fica fora</span>'}</div>
<div class="cc-lote__pag nota">${i.pagamento ? pagamentoResumo(i.pagamento) : "sem pagamento correspondente"}</div>
${i.apta ? "" : `<div class="cc-lote__motivo">${esc(i.motivo)}</div>`}</div></li>`;
  return `<div class="painel-cabeca"><h2 id="painel-titulo">Revisar lote de comprovadas</h2><button type="button" class="botao-fechar" data-fechar-painel aria-label="Fechar detalhe">×</button></div>
<p class="nota">Prévia revalidada agora, nada foi gravado. Entram só linhas com favorecido e valor iguais a UM pagamento já registrado. Prováveis, ambíguas, agrupadas e divergentes ficam para a revisão individual.</p>
<div class="cc-lote__resumo"><div><strong data-cc-lote-qtd>${esc(String(aptas.length))}</strong><span>selecionadas</span></div><div><strong data-cc-lote-total>${esc(moeda(d.valorAptoCentavos ?? 0))}</strong><span>valor do lote</span></div><div><strong>${esc(String(fora.length))}</strong><span>fora do lote</span></div></div>
${aptas.length ? `<p class="nota"><button type="button" class="botao botao--pequeno" data-cc-lote-todas>Marcar/desmarcar todas</button> Desmarque o que não quiser vincular agora.</p>` : '<p class="cc-vazio">Nenhuma correspondência comprovada apta neste período.</p>'}
<ul class="cc-lote">${aptas.map(cartao).join("")}${fora.length ? `<li class="cc-lote__sep">Ficam fora do lote (${esc(String(fora.length))})</li>${fora.map(cartao).join("")}` : ""}</ul>
${somenteLeitura ? '<p class="cc-aviso">Modo somente leitura: a revisão está liberada, mas a execução do lote está desativada nesta fase.</p>' : aptas.length && pode(ctx, "conciliar") ? acao({ url: "/api/fv2/acoes/conciliacao-bancaria/vincular-comprovadas", rotulo: `Vincular ${aptas.length} comprovada(s)`, aviso: "Confirmo: revisei a prévia. O sistema revalida cada linha de novo antes de vincular.",
    campos: `${oculto("conta", d.conta.id)}${oculto("inicio", d.periodo.inicio)}${oculto("fim", d.periodo.fim)}${oculto("propostas", aptas.map((i) => i.propostaId).join(","))}` }) : ""}`;
}
