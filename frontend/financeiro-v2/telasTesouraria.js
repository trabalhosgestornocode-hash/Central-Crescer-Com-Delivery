// Telas de tesouraria do Financeiro v2 (Execução 06A) como funções PURAS: dados das consultas → HTML escapado.
// Nenhuma fórmula financeira: totais, saldos, situações e projeções chegam prontos do backend.
// Documentos aparecem como "registrado, não acessível nesta versão" — nunca há link, arquivo ou caminho.
import { blocoNaConta } from "./telasEntregadores.js";
import { CATEGORIAS_BANCARIAS, EVENTOS, MOTIVOS_PARCIAL, NATUREZAS_FLUXO, OPERACOES_CAIXA, SITUACOES_TITULO, TIPOS_DOCUMENTO, TIPOS_RECEBIVEL, competencia, dataBR, descricaoLegivel, esc, moeda, nomeCanal, nomeDevedor, situacaoTitulo, usaAnotaAi } from "./formatar.js";
import { formRecebivelDoPeriodo, formulariosDeCaixa } from "./telasAbertura.js";
import { possiveisDuplicatas, valorDoCampo } from "./contaDaMensagem.js";
const REFERENCIA_SALDO = { INICIO_DO_DIA: "início do dia", FIM_DO_DIA: "fim do dia" };

const valorClasse = (c) => (c === null || c === undefined ? "valor valor--desconhecido" : c < 0 ? "valor valor--negativo" : "valor");
const valor = (c) => `<span class="${valorClasse(c)}">${esc(moeda(c))}</span>`;
const selo = (codigo) => { const s = situacaoTitulo(codigo); return `<span class="selo selo--${s.classe}" title="${esc(s.explicacao)}">${esc(s.rotulo)}</span>`; };
const explicar = (titulo, texto) => `<details class="explica"><summary aria-label="Explicação: ${esc(titulo)}"><span aria-hidden="true">i</span></summary><p>${esc(texto)}</p></details>`;
const cabecalho = (titulo, subtitulo) => `<header class="cabecalho"><div><h1>${esc(titulo)}</h1><p class="subtitulo">${subtitulo}</p></div></header>`;
const card = (titulo, conteudo, explicacao = "", extra = "") => `<article class="card card--sec"><div class="card-topo"><h3>${esc(titulo)}</h3>${explicacao ? explicar(titulo, explicacao) : ""}</div><p>${conteudo}</p>${extra}</article>`;
const td = (rotulo, conteudo, classe = "") => `<td data-rotulo="${esc(rotulo)}"${classe ? ` class="${classe}"` : ""}>${conteudo}</td>`;
const opcao = (v, rotulo, atual) => `<option value="${esc(v)}"${v === (atual ?? "") ? " selected" : ""}>${esc(rotulo)}</option>`;
const nenhum = (texto) => `<p class="nota vazio-lista">${esc(texto)}</p>`;
/** 08D — formulário de AÇÃO (grava de verdade; exige confirmação; resultado anunciado). */
let seqForm = 0;
const formAcao = ({ url, titulo, campos, aviso, rotulo, recarregar = "lista", embutido = false, recolhivel = false, aberto = false }) => {
  const k = (seqForm += 1);
  if (embutido) {
    return `<form class="acao acao--embutida" data-acao="${esc(url)}" data-recarregar="${esc(recarregar)}">${campos}
<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> ${esc(aviso)}</label>
<button type="submit" class="botao botao--primario">${esc(rotulo)}</button><p class="resultado-acao" role="status" aria-live="polite"></p></form>`;
  }
  const corpo = `<form class="acao" data-acao="${esc(url)}" data-recarregar="${esc(recarregar)}">${campos}
<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> ${esc(aviso)}</label>
<button type="submit" class="botao botao--primario">${esc(rotulo)}</button><p class="resultado-acao" role="status" aria-live="polite"></p></form>`;
  if (recolhivel) return `<details class="card card--recolhivel"${aberto ? " open" : ""}><summary><h3 id="t-acao-${k}">${esc(titulo)}</h3></summary>${corpo}</details>`;
  return `<section class="card" aria-labelledby="t-acao-${k}"><h3 id="t-acao-${k}">${esc(titulo)}</h3>${corpo}</section>`;
};
const podeRegistrar = (ctx) => (ctx?.permissoes ?? []).includes("financeiro_v2.registrar");
const podeVincular = (ctx) => (ctx?.permissoes ?? []).includes("financeiro_v2.vincular_pagamento");

export function documentos(lista = []) {
  if (!lista.length) return '<p class="nota">Nenhum documento vinculado. A pendência fica visível; nenhum documento é presumido.</p>';
  return `<ul class="mini docs">${lista.map((d) => `<li><span class="doc">${esc(TIPOS_DOCUMENTO[d.tipo] ?? "Documento")}${d.descricao ? ` — ${esc(d.descricao)}` : ""} · ${esc(d.referencia)} · registrado, não acessível nesta versão</span></li>`).join("")}</ul>`;
}

export function paginacao(p, alvo) {
  if (!p || p.paginas <= 1) return p ? `<p class="nota">${p.total} registro(s).</p>` : "";
  return `<nav class="paginacao" aria-label="Paginação">
  <button type="button" class="botao" data-pagina="${p.pagina - 1}" data-alvo="${esc(alvo)}"${p.pagina <= 1 ? " disabled" : ""}>Anterior</button>
  <span>Página ${p.pagina} de ${p.paginas} · ${p.total} registro(s)</span>
  <button type="button" class="botao" data-pagina="${p.pagina + 1}" data-alvo="${esc(alvo)}"${p.pagina >= p.paginas ? " disabled" : ""}>Próxima</button></nav>`;
}

const abas = (atual) => `<nav class="abas" aria-label="Contas a pagar">${[["contas-a-pagar", "Lista"], ["calendario", "Calendário"], ["contas-entre-empresas", "Entre empresas"], ["despesas-compartilhadas", "Compartilhadas"]].map(([r, t]) => `<a href="#/${r}"${r === atual ? ' aria-current="page"' : ""}>${t}</a>`).join("")}</nav>`;
const historico = (lista = []) => (lista.length ? `<ol class="historico">${lista.map((h) => `<li><strong>${esc(EVENTOS[h.evento] ?? h.evento)}</strong> · ${esc(dataBR(h.em))}${h.saldoAntesCentavos !== null && h.saldoDepoisCentavos !== null && h.saldoAntesCentavos !== h.saldoDepoisCentavos ? ` · saldo ${esc(moeda(h.saldoAntesCentavos))} → ${esc(moeda(h.saldoDepoisCentavos))}` : ""}${h.situacaoDepois && h.situacaoAntes !== h.situacaoDepois && h.situacaoAntes ? ` · ${esc(h.situacaoAntes.toLowerCase())} → ${esc(h.situacaoDepois.toLowerCase())}` : ""}${h.vencimentoDepois ? ` · vencimento ${esc(dataBR(h.vencimentoAntes))} → ${esc(dataBR(h.vencimentoDepois))}` : ""}${h.justificativa ? ` — ${esc(h.justificativa)}` : ""}</li>`).join("")}</ol>` : nenhum("Sem histórico."));
const fechar = (titulo) => `<div class="painel-cabeca"><h2 id="painel-titulo">${esc(titulo)}</h2><button type="button" class="botao-fechar" data-fechar-painel aria-label="Fechar detalhe">×</button></div>`;

// ------------------------------------------------------------------------------------------------- contas a pagar
/** Etiqueta de data: dia em destaque, mês e ano pequenos. Texto completo para leitor de tela. */
const MES_CURTO = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const etiquetaDeData = (iso) => {
  if (!iso) return "—";
  const [a, m, d] = String(iso).split("-");
  return `<span class="data-etiqueta"><span class="sr">${esc(dataBR(iso))}</span><span aria-hidden="true" class="data-etiqueta__dia">${esc(d)}</span><span aria-hidden="true" class="data-etiqueta__mes">${esc(MES_CURTO[Number(m) - 1] ?? "")} ${esc(String(a).slice(2))}</span></span>`;
};
/** Barra de quanto da conta já foi paga (só exibição da razão pago/original; o dinheiro vem pronto do backend). */
const barraDePago = (x) => {
  if (!(x.pagoCentavos > 0) || !(x.valorOriginalCentavos > 0)) return "";
  const pct = Math.min(100, Math.round((x.pagoCentavos / x.valorOriginalCentavos) * 100));
  return `<progress class="barra-pago" max="100" value="${pct}" aria-label="${pct}% já pago">${pct}%</progress>`;
};
/* ===== Baixa AGRUPADA: várias contas × uma saída do extrato ===== */
/** Caixa de seleção de uma conta em aberto (lista e calendário). A soma é calculada no servidor, na prévia. */
function marcadorAgrupado(x, pode) {
  if (!pode || !(x.saldoCentavos > 0) || ["CANCELADO", "PAGO"].includes(x.situacao)) return "";
  return `<label class="marcar-agrupado"><input type="checkbox" data-selecao-agrupada value="${esc(x.id)}"><span class="sr">Selecionar ${esc(descricaoLegivel(x.descricao))}</span></label>`;
}
const barraAgrupada = (pode) => (pode ? `<div class="barra-agrupada" data-barra-agrupada hidden><span><strong data-qtd-agrupada>0</strong> conta(s) selecionada(s) · a soma e a diferença aparecem na prévia</span><button type="button" class="botao botao--primario" data-baixa-agrupada>Baixar juntas pelo extrato</button></div>` : "");

/** Pagamentos do dia agrupados pela saída: um pagamento único que quitou várias contas aparece uma vez, expansível. */
function pagamentosDoDia(d) {
  const linha = (g) => `<li><span>${esc(g.fornecedor ?? "")} · ${esc(descricaoLegivel(g.descricao))} · ${esc(g.conta ?? "")}</span>${valor(g.valorCentavos)}</li>`;
  if (!d.pagamentosAgrupados) return d.pagamentos.map(linha).join("");
  return d.pagamentosAgrupados.map((p) => (p.itens.length === 1 ? linha(p.itens[0])
    : `<li class="pagamento-agrupado"><details><summary><span>Pagamento único · ${p.itens.length} contas · ${esc(p.conta ?? "")}</span>${valor(p.valorCentavos)}</summary><ul class="lista-simples">${p.itens.map((g) => `<li><span>${esc(g.fornecedor ?? "")} · ${esc(descricaoLegivel(g.descricao))}</span>${valor(g.valorCentavos)}</li>`).join("")}</ul>${p.movimentacaoId ? `<button type="button" class="botao-link" data-detalhe="pagamento:${esc(p.movimentacaoId)}">Ver o pagamento</button>` : ""}</details></li>`)).join("");
}

/** Prévia da baixa agrupada: contas, soma, escolha da saída, diferença e confirmação. */
export function detalheBaixaAgrupada(d, ctx = {}) {
  const ids = d.contas.map((c) => c.id).join(",");
  const e = d.escolhida;
  const contas = `<table class="tabela tabela--compacta"><caption class="sr">Contas selecionadas</caption><thead><tr><th scope="col" class="esquerda">Conta</th><th scope="col">Vencimento</th><th scope="col">Saldo</th></tr></thead><tbody>${d.contas.map((c) => `<tr>${td("Conta", `<strong>${esc(c.contraparte ?? "Fornecedor não identificado")}</strong><br><span class="nota">${esc(descricaoLegivel(c.descricao))} · ${esc(competencia(c.competencia))}</span>${c.bloqueios.length ? ` <span class="selo selo--erro">${esc(c.bloqueios[0])}</span>` : ""}`, "esquerda")}${td("Vencimento", esc(dataBR(c.vencimento)))}${td("Saldo", valor(c.saldoCentavos))}</tr>`).join("")}</tbody><tfoot><tr><th scope="row" colspan="2">Soma das contas</th>${td("Soma", valor(d.somaCentavos))}</tr></tfoot></table>`;
  const linha = (x) => `<label class="saida${x.competenciaAceitaBaixa ? "" : " saida--bloqueada"}"><input type="radio" name="movimentacao" value="${esc(x.id)}"${e?.id === x.id ? " checked" : ""}${x.competenciaAceitaBaixa ? "" : " disabled"} required>
<span class="saida__corpo"><span class="saida__topo"><strong>${esc(nomeDaSaida(x.descricao))}</strong><span class="saida__valor">${esc(moeda(x.disponivelCentavos))}</span></span>
<span class="saida__meta">${esc(dataBR(x.data))} · ${esc(x.conta)}${x.igualASoma ? ' <span class="selo selo--ok">mesmo valor da soma</span>' : ""}${x.competenciaAceitaBaixa ? "" : ' <span class="selo selo--alerta">competência homologada</span>'}</span></span></label>`;
  const ordenadas = [...d.saidasElegiveis].sort((a, z) => Number(z.igualASoma) - Number(a.igualASoma));
  const escolher = `<form class="escolha-saida" data-previa-agrupada="${esc(ids)}" aria-label="Escolher a saída do extrato">
<p class="painel-guia">Escolha a ÚNICA linha do extrato que pagou estas contas. Ela já está no sistema: nada é lançado de novo.</p>
<div class="lista-saidas">${ordenadas.slice(0, 8).map(linha).join("")}${ordenadas.length > 8 ? `<details class="mais-saidas"><summary>Mostrar mais ${ordenadas.length - 8} saída(s)</summary>${ordenadas.slice(8).map(linha).join("")}</details>` : ""}</div>
<button type="submit" class="botao">Ver diferença e confirmar</button></form>`;
  let confirmar = "";
  if (e) {
    const dif = e.diferencaCentavos;
    const pode = d.voceTemPermissao && !e.bloqueios.length;
    confirmar = `<section class="card" aria-labelledby="t-conf-agrupada"><h3 id="t-conf-agrupada">Conferência</h3>
<dl class="ficha ficha--compacta"><dt>Saída escolhida</dt><dd>${esc(nomeDaSaida(e.descricao))} · ${esc(dataBR(e.data))} · ${esc(e.conta)}</dd><dt>Disponível na saída</dt><dd>${valor(e.disponivelCentavos)}</dd><dt>Soma das contas</dt><dd>${valor(d.somaCentavos)}</dd><dt>Diferença</dt><dd data-diferenca-agrupada="${esc(String(dif))}">${valor(dif)} ${dif === 0 ? '<span class="selo selo--ok">valores iguais</span>' : dif > 0 ? '<span class="selo selo--alerta">sobra na saída</span>' : '<span class="selo selo--erro">soma maior que a saída</span>'}</dd></dl>
${e.bloqueios.length ? `<ul class="aviso aviso--erro">${e.bloqueios.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}
<ul class="mini"><li>${esc(e.efeito.contas)}</li><li>${esc(e.efeito.banco)}</li><li>${esc(e.efeito.dre)}</li>${e.efeito.diferenca ? `<li>${esc(e.efeito.diferenca)}</li>` : ""}</ul>
${e.composicaoAtual.length ? `<p class="nota">Esta saída já quita ${e.composicaoAtual.length} conta(s): ${e.composicaoAtual.map((c) => esc(descricaoLegivel(c.descricao))).join("; ")}.</p>` : ""}
${pode ? formAcao({ embutido: true, url: "/api/fv2/acoes/obrigacoes/vincular-extrato-agrupado", rotulo: `Confirmar baixa de ${d.contas.length} contas`, recarregar: `pagamento:${e.id}`,
    aviso: "Confirmo que esta única saída pagou exatamente estas contas (contraparte, competência e valores conferidos).",
    campos: `<input type="hidden" name="obrigacoes" value="${esc(ids)}"><input type="hidden" name="movimentacao" value="${esc(e.id)}"><input type="hidden" name="versao" value="${esc(String(e.versao))}">
${e.exigeDocumento ? '<p class="aviso aviso--alerta">A saída não veio de extrato importado: anexe o comprovante na conta antes (o servidor recusa sem evidência).</p>' : ""}
<label>Justificativa <input name="justificativa" maxlength="300" required value="Pagamento único no extrato quita estas ${d.contas.length} contas."></label>` }) : !d.voceTemPermissao ? nenhum("Você não tem a permissão de vincular pagamentos do extrato.") : ""}</section>`;
  }
  // 03/12/2026: as MESMAS formas da baixa individual — já saiu no extrato, paguei pelo banco, paguei em dinheiro.
  const contasParaPagar = d.contasParaPagar ?? [];
  const bancos = contasParaPagar.filter((c) => c.tipo !== "CAIXA_FISICO");
  const caixas = contasParaPagar.filter((c) => c.tipo === "CAIXA_FISICO");
  const podePagar = d.voceTemPermissaoDePagar === true && !d.contas.some((c) => c.bloqueios.length);
  const formas = [
    { id: "extrato", titulo: "Já saiu no extrato", texto: d.saidasElegiveis.length ? `${d.saidasElegiveis.length} saída(s) no banco para escolher` : "Nenhuma saída disponível no extrato", ok: d.voceTemPermissao && d.saidasElegiveis.length > 0 },
    { id: "banco", titulo: "Paguei pelo banco", texto: "Ainda não está no extrato: registra UMA saída com a soma", ok: podePagar && bancos.length > 0 },
    { id: "dinheiro", titulo: "Paguei em dinheiro", texto: caixas.length ? `Sai do ${caixas[0].nome.toLowerCase()}` : "Sem caixa da loja cadastrado", ok: podePagar && caixas.length > 0 },
  ];
  const k = ids.split(",")[0].slice(0, 8);
  const inicial = (e && formas[0].ok ? formas[0] : formas.find((f) => f.ok))?.id;
  const formPagamento = (conta, rotulo) => formAcao({ embutido: true, url: "/api/fv2/acoes/obrigacoes/pagar-agrupado", rotulo, recarregar: "lista",
    aviso: `Confirmo o pagamento: uma única saída de ${moeda(d.somaCentavos)} quita estas ${d.contas.length} contas; pagar não cria despesa nova.`,
    campos: `<input type="hidden" name="obrigacoes" value="${esc(ids)}">${conta}
<div class="linha-campos"><label>Data do pagamento <input type="date" name="dataEfetiva" value="${esc(hojeISO())}" required></label></div>
<p class="nota">Valor do pagamento: <strong data-soma-pagamento-agrupado="${esc(String(d.somaCentavos))}">${esc(moeda(d.somaCentavos))}</strong> (a soma dos saldos). Pagou diferente? Pague as contas uma a uma para lançar juros ou multa.</p>` });
  const painelExtrato = `${escolher}
${confirmar}`;
  const bloqueioDePagar = d.contas.some((c) => c.bloqueios.length) ? '<p class="aviso aviso--erro">Há conta cancelada ou já quitada na seleção: retire-a para pagar.</p>' : "";
  const corpoDeBaixa = formas.some((f) => f.ok)
    ? `<section class="baixa" aria-labelledby="t-baixa-${k}">
<h3 id="t-baixa-${k}">Como estas contas foram pagas?</h3>
<div class="baixa-escolha" role="radiogroup" aria-labelledby="t-baixa-${k}">
${formas.map((f) => `<input type="radio" class="baixa-radio" name="forma-${k}" id="bx-${f.id}-${k}"${f.id === inicial ? " checked" : ""}${f.ok ? "" : " disabled"}><label class="baixa-tile${f.ok ? "" : " baixa-tile--off"}" for="bx-${f.id}-${k}"><span class="baixa-tile__icone">${ICONES_BAIXA[f.id]}</span><span class="baixa-tile__titulo">${esc(f.titulo)}</span><span class="baixa-tile__texto">${esc(f.texto)}</span></label>`).join("")}
<div class="baixa-painel baixa-painel--extrato">${painelExtrato}</div>
<div class="baixa-painel baixa-painel--banco">${podePagar && bancos.length ? formPagamento(seletorDeConta(bancos, "conta"), `Registrar pagamento de ${d.contas.length} contas`) : ""}</div>
<div class="baixa-painel baixa-painel--dinheiro">${podePagar && caixas.length ? formPagamento(seletorDeConta(caixas, "conta"), `Registrar pagamento de ${d.contas.length} contas em dinheiro`) : ""}</div>
</div></section>`
    : `${bloqueioDePagar}${!d.voceTemPermissao && !d.voceTemPermissaoDePagar ? nenhum("Você não tem permissão para baixar contas.") : nenhum("Nenhuma forma de baixa disponível: sem saída no extrato, conta bancária ou caixa da loja cadastrado.")}`;
  return `${fechar("Baixa agrupada")}
<p class="painel-guia">As contas continuam separadas (descrição, categoria e competência de cada uma). Só o pagamento é único.</p>
${contas}
${bloqueioDePagar && formas.some((f) => f.ok) ? bloqueioDePagar : ""}
${corpoDeBaixa}`;
}

/** Pagamento (saída) e as contas que ele quitou; reversão controlada do grupo. */
export function detalhePagamentoAgrupado(d, ctx = {}) {
  const m = d.movimentacao;
  const podeReverter = ["financeiro_v2.cancelar", "financeiro_v2.vincular_pagamento"].every((a) => (ctx?.permissoes ?? []).includes(a)) && d.contas.some((c) => c.viaExtrato);
  return `${fechar(d.agrupado ? "Pagamento agrupado" : "Pagamento")}
<header class="conta-hero"><p class="conta-hero__forn">${esc(nomeDaSaida(m.descricao))}</p><p class="conta-hero__desc">${esc(dataBR(m.data))} · saída de ${esc(moeda(m.valorCentavos))}</p>
<div class="conta-hero__linha"><div><span class="conta-hero__rotulo">Quitou ${d.contas.length} conta(s)</span><strong class="conta-hero__valor">${esc(moeda(d.totalCentavos))}</strong>${m.disponivelCentavos ? `<span class="conta-hero__nota">sobra sem vínculo ${esc(moeda(m.disponivelCentavos))}</span>` : ""}</div></div></header>
${d.contas.length ? `<ul class="lista-simples" data-composicao-pagamento>${d.contas.map((c) => `<li><span><strong>${esc(c.contraparte ?? "")}</strong> · ${esc(descricaoLegivel(c.descricao))} · ${esc(competencia(c.competencia))} <button type="button" class="botao-link" data-detalhe="pagar:${esc(c.obrigacaoId)}">Abrir conta</button></span>${valor(c.valorCentavos)}</li>`).join("")}</ul>` : nenhum("Nenhuma conta vinculada a esta saída.")}
${podeReverter ? `<details class="card cancelar-conta"><summary><h3 class="inline">Reverter esta baixa</h3></summary>
${formAcao({ url: "/api/fv2/acoes/obrigacoes/reverter-baixa-agrupada", titulo: "Reverter baixa", rotulo: `Reverter as ${d.contas.length} baixa(s)`, recarregar: `pagamento:${m.id}`,
    aviso: "Confirmo a reversão: todas as contas deste pagamento voltam a ficar em aberto e a saída volta a ter saldo. Nada é apagado; cada estorno fica no histórico.",
    campos: `<input type="hidden" name="movimentacao" value="${esc(m.id)}"><input type="hidden" name="versao" value="${esc(String(m.versao))}">
<label>Motivo (obrigatório, mínimo 10 caracteres) <input name="justificativa" minlength="10" maxlength="500" required></label>` })}</details>` : ""}`;
}

/**
 * 08/12 (Colaboradores, 0041): conta salarial — com acesso aos dados salariais, o NOME do colaborador; sem ele, a linha é o total
 * consolidado da folha (o servidor já não manda a conta individual).
 */
export function marcaSalarial(x) {
  if (x.colaborador?.nome) return ` <span class="selo selo--info">Colaborador: ${esc(x.colaborador.nome)}</span>`;
  if (x.consolidadoSalarial) return ` <span class="selo selo--neutro">Total de ${esc(String(x.consolidadoSalarial))} colaborador(es)</span>`;
  return "";
}

export function contasAPagar(r, f = {}, ctx = {}) {
  const t = r.totais;
  const o = r.opcoesDeRegistro;
  // 10/12: conta vinda de uma mensagem do MOVA ("Registrar no calendário"): formulário aberto e preenchido; a lista já está nos
  // vencimentos a até 5 dias, e as contas de MESMO valor aparecem em destaque antes de registrar (nada duplicado sem querer).
  const m = ctx.contaDaMensagem ?? null;
  const v = (campo) => (m && m[campo] != null ? ` value="${esc(String(m[campo]))}"` : "");
  const dup = m ? possiveisDuplicatas(r.itens, m) : [];
  const daMensagem = m ? `<div class="aviso ${dup.length ? "aviso--alerta" : "aviso--info"}" data-conta-da-mensagem role="status"><p><strong>Conta vinda do MOVA:</strong> ${esc(moeda(m.valorCentavos))} com vencimento ${esc(dataBR(m.vencimento))}. Confira os dados, escolha a categoria e confirme.</p>
${dup.length ? `<p>Já existe conta de mesmo valor com vencimento próximo: ${dup.map((x) => `<strong>${esc(x.fornecedor?.nome ?? "Fornecedor não identificado")}</strong> · ${esc(dataBR(x.vencimento))} · ${esc(situacaoTitulo(x.situacao).rotulo)} <button type="button" class="botao-link" data-detalhe="pagar:${esc(x.id)}">Abrir conta</button>`).join("; ")}. Se for a mesma, não registre de novo.</p>` : "<p>Nenhuma conta de mesmo valor com vencimento a até 5 dias nesta unidade.</p>"}</div>` : "";
  const registrar = podeRegistrar(ctx) && o ? formAcao({ url: "/api/fv2/acoes/obrigacoes/registrar", titulo: "Registrar conta a pagar", recolhivel: true, aberto: Boolean(m), rotulo: "Registrar conta", aviso: "Confirmo o registro da conta (a categoria decide a natureza; \"a classificar\" fica fora da DRE até haver evidência).",
    campos: `<input type="hidden" name="chave" value="${esc(globalThis.crypto?.randomUUID?.() ?? "")}">
<label>Fornecedor existente <select name="fornecedor">${opcao("", "— novo fornecedor —", "")}${o.fornecedores.map((x) => opcao(x.id, x.nome, "")).join("")}</select></label>
<label>Ou novo fornecedor <input name="fornecedorNovo" maxlength="120"${v("favorecido")}></label>
<label>Descrição <input name="descricao" maxlength="200" required${v("descricao")}></label>
<label>Nº do documento (NF, boleto) <input name="identificador" maxlength="60" placeholder="opcional: ajuda a baixar pelo extrato"${m?.identificador ? ` value="${esc(String(m.identificador).slice(0, 60))}"` : ""}></label>
<label>Valor (R$) <input name="valor" inputmode="decimal" pattern="[0-9.]{1,13}(,[0-9]{1,2})?" required${m ? ` value="${esc(valorDoCampo(m.valorCentavos))}"` : ""}></label>
<label>Categoria <select name="categoria" required>${m ? opcao("", "— escolha a categoria —", "") : ""}${o.categorias.map((x) => opcao(x.codigo, x.nome, "")).join("")}</select></label>
<label>Competência <input type="month" name="competencia" value="${esc(m?.competencia ?? f.competencia ?? "")}" required></label>
<label>Emissão <input type="date" name="dataEmissao" required${v("dataEmissao")}></label>
<label>Vencimento <input type="date" name="vencimento" required${v("vencimento")}></label>` }) : "";
  return `${cabecalho("Contas a Pagar", `Posição em ${esc(dataBR(r.dataBase))} · ${t.registros} conta(s) no filtro`)}
${abas("contas-a-pagar")}
${daMensagem}
${registrar}
<section class="resumo" aria-label="Resumo das contas a pagar">
  ${card("Em aberto", valor(t.saldoCentavos), "Saldo que ainda falta pagar (inclui vencidas). Pagamento parcial reduz o saldo; não cria despesa nova.")}
  ${card("Vencido", valor(t.vencidoCentavos), "Contas com vencimento passado e saldo em aberto. Vencer nunca marca a conta como paga.")}
  ${card("Já pago", valor(t.pagoCentavos), "Soma dos pagamentos vinculados às contas do filtro.")}
  ${card("Sem documento", `<span class="valor">${t.semDocumento}</span>`, "Contas em aberto sem boleto, nota ou comprovante vinculado.")}
</section>
<form class="filtros-locais" data-filtro-local="contas-a-pagar" aria-label="Filtros das contas a pagar">
  <label>Situação <select name="situacao">${opcao("", "Todas", f.situacao)}${["EM_ABERTO", "VENCIDO", "PARCIALMENTE_PAGO", "PAGO", "AGUARDANDO_CLASSIFICACAO_OU_EVIDENCIA", "CANCELADO"].map((s) => opcao(s, SITUACOES_TITULO[s].rotulo, f.situacao)).join("")}</select></label>
  <label>Fornecedor <select name="contraparteId">${opcao("", "Todos", f.contraparteId)}${r.filtros.fornecedores.map((x) => opcao(x.id, x.nome, f.contraparteId)).join("")}</select></label>
  <label>Categoria <select name="categoria">${opcao("", "Todas", f.categoria)}${r.filtros.categorias.map((x) => opcao(x.codigo, x.nome, f.categoria)).join("")}</select></label>
  <label>Vence de <input type="date" name="vencimentoDe" value="${esc(f.vencimentoDe ?? "")}"></label>
  <label>até <input type="date" name="vencimentoAte" value="${esc(f.vencimentoAte ?? "")}"></label>
  <label class="caixa-marcar"><input type="checkbox" name="soCompetencia"${f.soCompetencia ? " checked" : ""}> Só a competência selecionada</label>
</form>
${r.recorrenciasSemRegistro?.length ? `<p class="aviso aviso--alerta">Recorrência sem registro: ${r.recorrenciasSemRegistro.map((x) => `${esc(x.fornecedor ?? "")} · ${esc(descricaoLegivel(x.descricao))} (${esc(dataBR(x.data))})`).join("; ")}. Nada foi lançado automaticamente.</p>` : ""}
<section class="card" aria-labelledby="t-lista-pagar"><h2 id="t-lista-pagar" class="sr">Lista de contas a pagar</h2>
${r.itens.length ? `<div class="tabela-rolavel"><table class="tabela tabela--cartoes tabela--contas"><caption class="sr">Contas a pagar</caption><thead><tr><th scope="col"><span class="sr">Selecionar para baixa agrupada</span></th><th scope="col">Vencimento</th><th scope="col">Fornecedor e descrição</th><th scope="col">Original</th><th scope="col">Pago</th><th scope="col">Saldo</th><th scope="col">Situação</th><th scope="col"><span class="sr">Ações</span></th></tr></thead><tbody>
${r.itens.map((x) => `<tr class="linha-conta linha-conta--${esc(situacaoTitulo(x.situacao).classe)}">${td("Selecionar", marcadorAgrupado(x, podeVincular(ctx)), "col-marcar")}${td("Vencimento", etiquetaDeData(x.vencimento), "col-data")}${td("Fornecedor", `<strong>${esc(x.fornecedor?.nome ?? "Fornecedor não identificado")}</strong>${marcaSalarial(x)}<br><span class="nota">${esc(descricaoLegivel(x.descricao))}${x.parcela?.total > 1 ? ` · parcela ${x.parcela.numero}/${x.parcela.total}` : ""}${x.recorrencia ? " · recorrente" : ""} · ${esc(x.categoria?.nome ?? "sem categoria")} · ${esc(competencia(x.competencia))}${x.competenciaHomologada ? " (homologada)" : ""}</span>${x.pendencias.includes("SEM_DOCUMENTO") ? ` <span class="selo selo--alerta">sem documento</span> <a class="botao-link" href="#/conferencias?competencia=${esc(x.competencia)}&amp;revisar=OBRIGACAO:${esc(x.id)}:DOCUMENTO">Pendência</a>` : ""}${x.efeitoNaDre === "FORA_ATE_CLASSIFICAR" ? ' <span class="selo selo--alerta" title="A dívida existe, mas a natureza econômica não está comprovada: fica fora da DRE até ser classificada.">fora da DRE até classificar</span>' : ""}`, "esquerda")}${td("Original", valor(x.valorOriginalCentavos))}${td("Pago", `${valor(x.pagoCentavos)}${barraDePago(x)}`)}${td("Saldo", valor(x.saldoCentavos))}${td("Situação", selo(x.situacao))}${td("Ações", x.consolidadoSalarial ? '<span class="nota">Detalhe só com acesso a dados salariais</span>' : `<button type="button" class="botao-link" data-detalhe="pagar:${esc(x.id)}">Detalhar</button>`)}</tr>`).join("")}
</tbody></table></div>${barraAgrupada(podeVincular(ctx))}` : nenhum("Nenhuma conta a pagar com estes filtros.")}
${paginacao(r.paginacao, "contas-a-pagar")}
</section>
${r.porFornecedor.length ? `<details class="card"><summary><h2 class="inline">Por fornecedor</h2></summary><ul class="lista-simples">${r.porFornecedor.map((g) => `<li><span>${esc(g.fornecedor?.nome ?? "Fornecedor não identificado")} · ${g.quantidade} conta(s)</span><span>${valor(g.saldoCentavos)}${g.vencidoCentavos ? ` <small class="valor--negativo">vencido ${esc(moeda(g.vencidoCentavos))}</small>` : ""}</span></li>`).join("")}</ul></details>` : ""}`;
}

/* ===== NOVO: baixa de conta a pagar (escolha visual da forma de pagamento) ===== */
const nomeDaSaida = (txt) => String(txt ?? "").replace(/^.*Doc\.:\s*/, "").replace(/\s*\)\s*$/, "").replace(/^(DEB PIX|CRED PIX|PGTO PIX)\s*\/\s*/i, "").replace(/^\d+\s*\/\s*\d+\s*-\s*/, "").replace(/^\d{6,}\s+/, "").trim() || "Saída do extrato";
const hojeISO = () => { const h = new Date(); return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, "0")}-${String(h.getDate()).padStart(2, "0")}`; };
const inteiroEmMoeda = (c) => moeda(c).replace(/[^0-9.,]/g, "");

/** Cartão de seleção (radio) — a escolha mais importante da tela. */
const ICONES_BAIXA = {
  extrato: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l4 4v14H6z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M9 11h7M9 14.5h7M9 18h4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  banco: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9l9-5 9 5M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  dinheiro: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6.5" width="18" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="12" r="2.6" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
};

function seletorDeConta(contas, nome) {
  if (contas.length === 1) return `<input type="hidden" name="${nome}" value="${esc(contas[0].id)}"><p class="conta-fixa">Sai de <strong>${esc(contas[0].nome)}</strong></p>`;
  return `<fieldset class="escolha-chips"><legend>De qual conta saiu?</legend>${contas.map((c, i) => `<label class="chip-escolha"><input type="radio" name="${nome}" value="${esc(c.id)}"${i === 0 ? " checked" : ""} required><span>${esc(c.nome)}</span></label>`).join("")}</fieldset>`;
}

function listaDeSaidas(t, saidas) {
  const alvo = t.saldoCentavos;
  const dias = (a, b) => Math.abs((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86400000);
  // 06/12: primeiro a pontuação da MESMA avaliação da Central de Conciliação (identidade, valor, data); depois o critério anterior.
  // Só ordena: nenhuma saída vem marcada.
  const pont = (s) => s.avaliacao?.pontuacao ?? 0;
  const ordenadas = [...saidas].sort((x, y) => (pont(y) - pont(x)) || (Number(y.disponivelCentavos === alvo) - Number(x.disponivelCentavos === alvo)) || (dias(x.data, t.vencimento) - dias(y.data, t.vencimento)));
  const linha = (s) => `<label class="saida${s.competenciaAceitaBaixa ? "" : " saida--bloqueada"}"><input type="radio" name="movimentacao" value="${esc(s.id)}"${s.competenciaAceitaBaixa ? "" : " disabled"} required>
<span class="saida__corpo"><span class="saida__topo"><strong>${esc(nomeDaSaida(s.descricao))}</strong><span class="saida__valor">${esc(moeda(s.disponivelCentavos))}</span></span>
<span class="saida__meta">${esc(dataBR(s.data))} · ${esc(s.conta)}${s.disponivelCentavos === alvo ? ' <span class="selo selo--ok">mesmo valor da conta</span>' : ""}${s.alocadoCentavos ? ` <span class="selo selo--neutro">parte já usada</span>` : ""}${s.competenciaAceitaBaixa ? "" : ' <span class="selo selo--alerta">competência homologada</span>'}</span>${s.avaliacao?.favoraveis?.length ? `<span class="saida__meta nota">${s.avaliacao.identidade ? '<span class="selo selo--info">favorecido confere</span> ' : ""}${esc(s.avaliacao.favoraveis.join(" · "))}${s.avaliacao.contrarias?.length ? ` · contra: ${esc(s.avaliacao.contrarias.join(" · "))}` : ""}</span>` : ""}</span></label>`;
  const primeiras = ordenadas.slice(0, 6);
  const resto = ordenadas.slice(6);
  return `${primeiras.map(linha).join("")}${resto.length ? `<details class="mais-saidas"><summary>Mostrar mais ${resto.length} saída(s)</summary>${resto.map(linha).join("")}</details>` : ""}`;
}

function comoDarBaixa(d, ctx) {
  const t = d.titulo;
  if (!(t.saldoCentavos > 0) || t.situacao === "CANCELADO") return "";
  const saidas = d.vinculoExtrato?.saidasElegiveis ?? [];
  const contas = d.contasParaPagar ?? [];
  const bancos = contas.filter((c) => c.tipo !== "CAIXA_FISICO");
  const caixas = contas.filter((c) => c.tipo === "CAIXA_FISICO");
  const k = t.id.slice(0, 8);
  const formas = [
    { id: "extrato", titulo: "Já saiu no extrato", texto: saidas.length ? `${saidas.length} saída(s) no banco para escolher` : "Nenhuma saída disponível no extrato", ok: podeVincular(ctx) && d.vinculoExtrato && saidas.length > 0 },
    { id: "banco", titulo: "Paguei pelo banco", texto: "Ainda não está no extrato: registra a saída", ok: podeRegistrar(ctx) && bancos.length > 0 },
    { id: "dinheiro", titulo: "Paguei em dinheiro", texto: caixas.length ? `Sai do ${caixas[0].nome.toLowerCase()}` : "Sem caixa da loja cadastrado", ok: podeRegistrar(ctx) && caixas.length > 0 },
  ];
  if (!formas.some((f) => f.ok)) return "";
  const inicial = formas.find((f) => f.ok).id;
  const valorPadrao = inteiroEmMoeda(t.saldoCentavos);
  const formPagamento = (conta, rotulo) => formAcao({ embutido: true, url: "/api/fv2/acoes/obrigacoes/pagar", rotulo, recarregar: `pagar:${t.id}`,
    aviso: "Confirmo o pagamento: a saída e a baixa são gravadas juntas; pagar não cria despesa nova.",
    campos: `<input type="hidden" name="obrigacao" value="${esc(t.id)}">${conta}
<div class="linha-campos"><label>Data do pagamento <input type="date" name="dataEfetiva" value="${esc(hojeISO())}" required></label>
<label>Valor pago (R$) <input name="valor" inputmode="decimal" pattern="[0-9.]{1,13}(,[0-9]{1,2})?" value="${esc(valorPadrao)}" required></label></div>
<p class="nota">Pagou a mais que o saldo? Digite o valor real: a diferença vira juros/multa sozinha e a conta é quitada.</p>` });
  const painelExtrato = formas[0].ok
    ? `<form class="escolha-saida" data-previa-vinculo="${esc(t.id)}" aria-label="Escolher a saída do extrato">
<p class="painel-guia">Escolha a linha do extrato que pagou esta conta. Ela já está no sistema: nada é lançado de novo.</p>
<div class="lista-saidas">${listaDeSaidas(t, saidas)}</div>
<button type="submit" class="botao botao--primario">Continuar</button></form>`
    : nenhum("Nenhuma saída do extrato com valor disponível.");
  return `<section class="baixa" aria-labelledby="t-baixa-${k}">
<h3 id="t-baixa-${k}">Como esta conta foi paga?</h3>
<div class="baixa-escolha" role="radiogroup" aria-labelledby="t-baixa-${k}">
${formas.map((f) => `<input type="radio" class="baixa-radio" name="forma-${k}" id="bx-${f.id}-${k}"${f.id === inicial ? " checked" : ""}${f.ok ? "" : " disabled"}><label class="baixa-tile${f.ok ? "" : " baixa-tile--off"}" for="bx-${f.id}-${k}"><span class="baixa-tile__icone">${ICONES_BAIXA[f.id]}</span><span class="baixa-tile__titulo">${esc(f.titulo)}</span><span class="baixa-tile__texto">${esc(f.texto)}</span></label>`).join("")}
<div class="baixa-painel baixa-painel--extrato">${painelExtrato}</div>
<div class="baixa-painel baixa-painel--banco">${bancos.length ? formPagamento(seletorDeConta(bancos, "conta"), "Registrar pagamento") : ""}</div>
<div class="baixa-painel baixa-painel--dinheiro">${caixas.length ? formPagamento(seletorDeConta(caixas, "conta"), "Registrar pagamento em dinheiro") : ""}</div>
</div></section>`;
}

const heroDaConta = (t) => {
  const total = (t.valorOriginalCentavos ?? 0) + (t.ajustesCentavos ?? 0);
  return `<header class="conta-hero">
<p class="conta-hero__forn">${esc(t.fornecedor?.nome ?? "Fornecedor não identificado")}</p>
<p class="conta-hero__desc">${esc(descricaoLegivel(t.descricao))}</p>
<div class="conta-hero__linha"><div><span class="conta-hero__rotulo">${t.saldoCentavos > 0 ? "Falta pagar" : "Saldo"}</span><strong class="conta-hero__valor">${esc(moeda(t.saldoCentavos))}</strong>
${t.pagoCentavos ? `<span class="conta-hero__nota">de ${esc(moeda(total))} · já pago ${esc(moeda(t.pagoCentavos))}</span>` : ""}</div>
<dl class="conta-hero__meta"><div><dt>Vence em</dt><dd>${esc(dataBR(t.vencimento))}</dd></div><div><dt>Situação</dt><dd>${selo(t.situacao)}</dd></div><div><dt>Categoria</dt><dd>${esc(t.categoria?.nome ?? "—")}</dd></div></dl></div></header>`;
};

/**
 * Cancelar a conta (Lista e Calendário abrem esta mesma ficha). Só com a permissão de cancelar e sem pagamento vinculado — o
 * servidor confere de novo e recusa se houver. Nada é apagado: a conta e o lançamento ficam cancelados, com o motivo no histórico.
 */
export function blocoCancelar(t, d, ctx = {}) {
  const pode = (ctx?.permissoes ?? []).includes("financeiro_v2.cancelar") && t.situacao !== "CANCELADO" && !(t.pagoCentavos > 0);
  if (!pode) return "";
  const parcelas = (d?.parcelas ?? []).length;
  return `<details class="card cancelar-conta"><summary><h3 class="inline">Cancelar esta conta</h3></summary>
${formAcao({ url: "/api/fv2/acoes/obrigacoes/cancelar", titulo: "Cancelar conta lançada", rotulo: "Cancelar conta", recarregar: `pagar:${t.id}`,
    aviso: `Confirmo o cancelamento${parcelas > 1 ? ` das ${parcelas} parcelas desta conta` : ""}: ela sai do calendário, das contas em aberto e da DRE. Nada é apagado; o motivo fica no histórico.`,
    campos: `<input type="hidden" name="obrigacao" value="${esc(t.id)}">
<label>Motivo (obrigatório) <input name="justificativa" maxlength="500" required></label>` })}</details>`;
}

/**
 * Estornar a baixa MANUAL de uma conta (pagamento lançado pela tela "Pagar"): a conta volta a ficar em aberto; se o dinheiro voltou,
 * a saída de caixa também é anulada; e, se a conta foi lançada por engano, ela já pode ser cancelada no mesmo passo.
 * Só com a permissão de cancelar. Baixa do extrato/comprovante tem reversão própria. O servidor confere tudo de novo.
 */
export function blocoEstornarBaixa(t, ctx = {}) {
  const pode = (ctx?.permissoes ?? []).includes("financeiro_v2.cancelar") && t.situacao !== "CANCELADO";
  const manuais = (t.pagamentos ?? []).filter((g) => g.baixaManual && g.liquidacaoId);
  if (!pode || !manuais.length) return "";
  return manuais.map((g) => `<details class="card cancelar-conta"><summary><h3 class="inline">Estornar a baixa de ${esc(moeda(g.valorCentavos))} (${esc(dataBR(g.data))})</h3></summary>
${formAcao({ url: "/api/fv2/acoes/obrigacoes/estornar-baixa", titulo: "Estornar baixa", rotulo: "Estornar baixa", recarregar: `pagar:${t.id}`,
    aviso: "Confirmo o estorno: a conta volta a ficar em aberto. Nada é apagado; o estorno e o motivo ficam no histórico.",
    campos: `<input type="hidden" name="liquidacao" value="${esc(g.liquidacaoId)}">
<label class="caixa-marcar"><input type="checkbox" name="anularSaida" checked> O dinheiro voltou para a conta: anular também a saída de ${esc(moeda(g.valorDaMovimentacaoCentavos ?? g.valorCentavos))} do caixa</label>
<label class="caixa-marcar"><input type="checkbox" name="cancelarConta"> Cancelar também esta conta (foi lançada por engano): ela sai do calendário e da DRE</label>
<label>Motivo (obrigatório, mínimo 10 letras) <input name="justificativa" maxlength="500" minlength="10" required></label>` })}</details>`).join("");
}

export function detalheAPagar(d, ctx = {}) {
  const t = d.titulo;
  const corrigir = (ctx?.permissoes ?? []).includes("financeiro_v2.corrigir") && t.situacao !== "CANCELADO";
  const blocoCorrigir = corrigir ? `<details class="card corrigir"><summary><h3 class="inline">Corrigir descrição, vencimento, fornecedor ou valor</h3></summary>
${formAcao({ url: "/api/fv2/acoes/obrigacoes/corrigir", titulo: "Descrição, vencimento ou fornecedor", rotulo: "Salvar correção", recarregar: `pagar:${t.id}`,
    aviso: "Confirmo a correção: o antes e o depois ficam no histórico, com o motivo. Preencha só o que for mudar.",
    campos: `<input type="hidden" name="obrigacao" value="${esc(t.id)}">
<label>Nova descrição <input name="descricao" maxlength="200" value="${esc(descricaoLegivel(t.descricao))}"></label>
<label>Novo vencimento <input type="date" name="vencimento" value="${esc(t.vencimento ?? "")}"></label>
<label>Trocar o fornecedor para <select name="fornecedor">${opcao("", "Manter o atual", "")}${(d.fornecedores ?? []).map((x) => opcao(x.id, x.nome, "")).join("")}</select></label>
<label>Ou novo fornecedor (nome) <input name="novoFornecedor" maxlength="120"></label>
<label>Motivo (obrigatório) <input name="justificativa" maxlength="500" required></label>` })}
${d.lancamento ? formAcao({ url: "/api/fv2/acoes/obrigacoes/corrigir-valor", titulo: "Valor", rotulo: "Corrigir valor", recarregar: `pagar:${t.id}`,
    aviso: "Confirmo a correção: o valor antigo e o novo ficam no histórico, com o motivo.",
    campos: `<input type="hidden" name="obrigacao" value="${esc(t.id)}">
<label>Valor correto (R$) <input name="novoValor" inputmode="decimal" pattern="[0-9.]{1,13}(,[0-9]{1,2})?" value="${esc(inteiroEmMoeda(t.valorOriginalCentavos + (t.ajustesCentavos ?? 0)))}" required></label>
<label>Motivo (obrigatório) <input name="justificativa" maxlength="500" required></label>` }) : ""}</details>` : "";
  return `${fechar("Conta a pagar")}
${blocoNaConta(d.entregadorProprio)}
${heroDaConta(t)}
${d.despesaCompartilhada ? `<p class="aviso"><span class="selo selo--info">Despesa compartilhada</span> Esta conta é a parte desta empresa (${esc(moeda(d.despesaCompartilhada.minhaParte.valorCentavos))}) de uma cobrança de ${esc(moeda(d.despesaCompartilhada.valorIntegralCentavos))} — ${esc(d.despesaCompartilhada.descricao)}. <a href="#/despesas-compartilhadas">Ver a divisão</a></p>` : ""}
${comoDarBaixa(d, ctx)}
<h3>Pagamentos</h3>
${t.pagamentos.length ? `<ul class="lista-simples">${t.pagamentos.map((g, i) => `<li><span>${esc(dataBR(g.data))} · ${esc(g.conta ?? "conta não identificada")}${g.titulosNaMesmaMovimentacao > 1 ? ` · saída agrupada com ${g.titulosNaMesmaMovimentacao - 1} outra(s) conta(s) <button type="button" class="botao-link" data-detalhe="pagamento:${esc(g.movimentacaoId)}">Ver o pagamento</button>` : ""}${d.vinculoExtrato?.obrigacao?.pagamentos?.[i]?.viaExtrato ? ' · <span class="selo selo--info">vinculado do extrato</span>' : ""}</span><span>${valor(g.valorCentavos)}</span></li>`).join("")}</ul>` : nenhum("Nenhum pagamento vinculado.")}
${blocoEstornarBaixa(t, ctx)}
<details class="card dados-conta"><summary><h3 class="inline">Todos os dados da conta</h3></summary>
<dl class="ficha">
  <dt>Valor original</dt><dd>${valor(t.valorOriginalCentavos)}</dd>
  ${t.ajustesCentavos ? `<dt>Ajustes</dt><dd>${valor(t.ajustesCentavos)}</dd>` : ""}
  <dt>Pago</dt><dd>${valor(t.pagoCentavos)}</dd>
  <dt>Emissão</dt><dd>${esc(dataBR(t.dataEmissao))}</dd>
  <dt>Competência</dt><dd>${esc(competencia(t.competencia))}${t.competenciaHomologada ? " · homologada" : ""}</dd>
  <dt>Classificação econômica</dt><dd>${t.classificacaoEconomica === "PENDENTE_DE_CLASSIFICACAO" ? '<span class="selo selo--alerta">Pendente</span> fora da DRE até ser classificada' : t.classificacaoEconomica === "PATRIMONIAL" ? "Patrimonial (fora do resultado)" : "Confirmada"}</dd>
  ${t.parcela?.total > 1 ? `<dt>Parcela</dt><dd>${t.parcela.numero} de ${t.parcela.total}</dd>` : ""}
  ${t.recorrencia ? `<dt>Recorrência</dt><dd>Mensal, dia ${t.recorrencia.diaDoMes}</dd>` : ""}
  ${t.formaPagamentoInformada ? `<dt>Forma informada</dt><dd>${esc({ CARTAO: "Cartão", BOLETO: "Boleto", PIX: "Pix", DINHEIRO: "Dinheiro", TRANSFERENCIA: "Transferência" }[t.formaPagamentoInformada] ?? t.formaPagamentoInformada)}</dd>` : ""}
  ${t.observacao ? `<dt>Observações</dt><dd style="white-space:pre-line">${esc(t.observacao)}</dd>` : ""}
</dl>
${d.lancamento ? `<p class="nota">Efeito no resultado: <strong>um</strong> lançamento de ${esc(moeda(d.lancamento.valorCentavos))} em ${esc(competencia(d.lancamento.competencia))}${d.lancamento.natureza === "PATRIMONIAL" ? " (patrimonial: fora da DRE)" : ""}. Pagar ou antecipar parcelas não cria outra despesa.</p>` : ""}
<h3>Documentos</h3>${documentos(t.documentos)}
</details>
${d.parcelas.length > 1 ? `<h3>Parcelas</h3><ul class="lista-simples">${d.parcelas.map((p) => `<li${p.id === t.id ? ' class="atual"' : ""}><span>${p.parcela.numero}/${p.parcela.total} · vence ${esc(dataBR(p.vencimento))}</span><span>${valor(p.saldoCentavos)} ${selo(p.situacao)}</span></li>`).join("")}</ul>` : ""}
${blocoCorrigir}
${blocoCancelar(t, d, ctx)}
<h3>Histórico</h3>${historico(d.historico)}`;
}

/**
 * A saída é maior que a conta: a pessoa decide o que é a diferença. Nada vem marcado sozinho (valor igual não prova que é juro).
 * "Juros ou multa" vira ajuste da própria conta, na mesma gravação da baixa; "deixar" mantém a sobra como saída a classificar.
 */
function blocoDeJuros(e, saldoDaConta) {
  const j = e.juros;
  if (!j) return "";
  const sobra = moeda(j.sobraCentavos);
  if (!j.voceTemPermissao) return `<p class="aviso">A saída é ${esc(sobra)} maior que a conta. A diferença continua como saída a classificar. Para lançá-la como juros ou multa, a baixa exige também a permissão "corrigir contas".</p>`;
  const opcao = (valorDoCampo, titulo, texto) => `<label class="escolha-diferenca"><input type="radio" name="juros" value="${esc(valorDoCampo)}" required><span><strong>${esc(titulo)}</strong><span class="nota">${texto}</span></span></label>`;
  return `<fieldset class="diferenca-saida"><legend>A saída é ${esc(sobra)} maior que a conta. O que é essa diferença?</legend><div class="diferenca-saida__opcoes">
${opcao(inteiroEmMoeda(j.sobraCentavos), "Juros ou multa deste pagamento", `Entram ${esc(sobra)} em ${esc(j.categoria)} (despesas financeiras), em ${esc(competencia(j.competencia))}. A conta é quitada com ${esc(moeda(saldoDaConta + j.sobraCentavos))} e a despesa original não muda.${j.acimaDoLimite ? ` <strong>Passa de 10% do valor da conta:</strong> explique o motivo na observação (mínimo ${esc(String(j.justificativaMinima))} caracteres).` : ""}`)}
${opcao("0", "Deixar sem classificar por enquanto", `Os ${esc(sobra)} continuam como saída a classificar em Extratos Bancários. Nada é lançado como juros.`)}</div></fieldset>`;
}

/** Prévia + confirmação do vínculo de UMA saída do extrato com a conta (o comprovante é o próprio extrato). */
export function detalheVinculoExtrato(d, ctx = {}) {
  const o = d.obrigacao;
  const e = d.escolhida;
  if (!e) return `${fechar("Vincular pagamento do extrato")}${nenhum("Escolha uma saída para ver a prévia.")}`;
  const docs = e.documentosDisponiveis ?? [];
  const pode = podeVincular(ctx) && !e.bloqueios.length;
  const ant = e.antecipacao;
  const auto = e.evidencia.documentoAutomatico;
  const comprovante = ant
    ? `<p class="aviso">Pagamento antecipado: anexe o comprovante (ou contrato, nota fiscal, boleto) e explique em pelo menos ${esc(String(ant.justificativaMinima))} caracteres quem recebeu, por quê e como conferiu o valor. Conciliação ou valor parecido não bastam.</p>`
    : auto
    ? `<p class="comprovante-auto"><span class="comprovante-auto__marca" aria-hidden="true">✓</span><span><strong>Comprovante: ${esc(TIPOS_DOCUMENTO[auto.tipo] ?? "Documento")}</strong><br><span class="nota">${esc(auto.descricao ?? "Extrato importado")}${auto.periodoInicio ? ` · ${esc(dataBR(auto.periodoInicio))} a ${esc(dataBR(auto.periodoFim))}` : ""}. O sistema usa o extrato onde esta saída está registrada.</span></span></p>`
    : e.evidencia.conciliacaoConfirmadaComEvidencia
    ? '<p class="comprovante-auto"><span class="comprovante-auto__marca" aria-hidden="true">✓</span><span><strong>Comprovante: conciliação confirmada</strong><br><span class="nota">Há conciliação confirmada, com evidência, entre esta saída e esta conta.</span></span></p>'
    : '<p class="aviso">Escolha o documento que comprova este pagamento (comprovante ou boleto pago). Sem ele a baixa é recusada.</p>';
  const precisaEscolher = Boolean(ant) || (e.evidencia.exigeDocumento && !auto);
  const form = pode ? formAcao({ embutido: true, url: "/api/fv2/acoes/obrigacoes/vincular-extrato", rotulo: "Confirmar baixa", recarregar: `vinculo:${o.id}|${e.id}`,
    aviso: e.juros?.voceTemPermissao ? "Confirmo: a saída já registrada quita esta conta. Nenhuma saída nova é criada; só entra despesa nova se eu escolhi juros ou multa acima." : "Confirmo: a saída já registrada quita esta conta. Nenhuma saída nova e nenhuma despesa nova são criadas.",
    campos: `<input type="hidden" name="obrigacao" value="${esc(o.id)}"><input type="hidden" name="movimentacao" value="${esc(e.id)}"><input type="hidden" name="versao" value="${esc(String(e.versao))}">
${blocoDeJuros(e, e.efeito.obrigacao.saldoAntesCentavos)}
<label>Valor a vincular (R$) <input name="valor" inputmode="decimal" pattern="[0-9.]{1,13}(,[0-9]{1,2})?" value="${esc(inteiroEmMoeda(e.valorPropostoCentavos))}" required></label>
${precisaEscolher ? `<label>Documento que comprova o pagamento <select name="documento"${e.evidencia.exigeDocumento ? " required" : ""}><option value="">${e.evidencia.exigeDocumento ? "Escolha…" : "Usar a conciliação confirmada"}</option>${docs.filter((x) => !ant || (e.evidencia.tiposAceitos ?? []).includes(x.tipo)).map((x) => `<option value="${esc(x.id)}">${esc(TIPOS_DOCUMENTO[x.tipo] ?? "Documento")} — ${esc(x.descricao)}</option>`).join("")}</select></label>` : ""}
<label>Observação <input name="justificativa" required maxlength="500"${ant ? ` minlength="${esc(String(ant.justificativaMinima))}"` : ` value="Pago conforme o extrato de ${esc(dataBR(e.data))}"`}></label>
${ant ? `<label class="caixa-marcar"><input type="checkbox" name="pagamentoAntecipado" required> É pagamento ANTECIPADO de ${esc(ant.contraparte ?? "este beneficiário")}: conferi beneficiário e valor no comprovante (saída ${esc(dataBR(ant.dataSaida))}, ${esc(String(ant.dias))} dia(s) antes da emissão em ${esc(dataBR(ant.dataEmissao))}).</label>` : ""}` }) : "";
  const antes = e.efeito.obrigacao.saldoAntesCentavos;
  return `${fechar("Confirmar pagamento pelo extrato")}
<p class="nota">Prévia: nada foi gravado. Confira e confirme abaixo.</p>
<div class="par-vinculo" role="group" aria-label="Conta e saída que serão ligadas">
  <div class="par-vinculo__lado"><span class="par-vinculo__rotulo">A conta</span><strong>${esc(o.fornecedor?.nome ?? descricaoLegivel(o.descricao))}</strong><span class="nota">${esc(descricaoLegivel(o.descricao))} · vence ${esc(dataBR(o.vencimento))}</span><span class="par-vinculo__valor">${esc(moeda(antes))}</span></div>
  <span class="par-vinculo__liga" aria-hidden="true">⇄</span>
  <div class="par-vinculo__lado"><span class="par-vinculo__rotulo">A saída do extrato</span><strong>${esc(nomeDaSaida(e.descricao ?? ""))}</strong><span class="nota">${esc(dataBR(e.data))} · ${esc(e.conta)}</span><span class="par-vinculo__valor">${esc(moeda(e.disponivelCentavos))}</span></div>
</div>
<p class="resultado-vinculo"><span class="selo selo--${e.efeito.obrigacao.quitada ? "ok" : "info"}">${e.efeito.obrigacao.quitada ? "Conta quitada" : "Pagamento parcial"}</span> Saldo da conta: ${valor(antes)} → ${valor(e.efeito.obrigacao.saldoDepoisCentavos)}</p>
${ant ? `<p class="aviso aviso--alerta" role="alert"><strong>Atenção — saída anterior à emissão da conta.</strong> ${esc(ant.alerta)}</p>` : ""}
${e.bloqueios.length ? `<p class="aviso aviso--alerta" role="alert"><strong>Não disponível:</strong> ${e.bloqueios.map(esc).join(" ")}</p>` : ""}
${comprovante}
${form}
<details class="card dados-conta"><summary><h3 class="inline">O que muda em cada tela</h3></summary>
<ul class="mini">
  <li>Disponível na saída: ${valor(e.efeito.saida.disponivelAntesCentavos)} → ${valor(e.efeito.saida.disponivelDepoisCentavos)}.</li>
  <li>${esc(e.efeito.banco)}</li><li>${esc(e.efeito.dre)}</li><li>${esc(e.efeito.fluxo)}</li>
  ${e.efeito.diferenca ? (e.juros ? `<li>Sobra da saída: ${valor(e.juros.sobraCentavos)}. Você escolhe acima: lançar como juros ou multa da conta, ou deixar como saída a classificar. Nada é lançado como juros sem a sua escolha.</li>` : `<li>Sobra da saída: ${valor(e.efeito.saida.disponivelDepoisCentavos)} continua como saída a classificar — nada é lançado como taxa, juro ou desconto.</li>`) : ""}
</ul>
<h3>Histórico desta saída</h3>
${e.historico.liquidacoes.length ? `<ul class="lista-simples">${e.historico.liquidacoes.map((l) => `<li><span>${esc(dataBR(l.dataEfetiva))} · baixa de outra conta${l.viaExtrato ? " (vínculo do extrato)" : ""}</span>${valor(l.valorCentavos)}</li>`).join("")}</ul>` : nenhum("Nenhuma baixa anterior com esta saída.")}
${e.historico.conciliacoes.length ? `<ul class="mini">${e.historico.conciliacoes.map((c) => `<li>Conciliação ${esc(String(c.situacao).toLowerCase())}${c.evidencias ? ` · ${c.evidencias} evidência(s)` : ""}</li>`).join("")}</ul>` : ""}
</details>`;
}

/** Dia do calendário: cada conta é um cartão com a ação principal ao lado. */
/** Conta semanal de entregador: a nota fiscal já foi enviada? (campo calculado no servidor; outras contas não mostram nada) */
function notaDoEntregador(t) {
  if (!t.notaEntregador) return "";
  const ok = t.notaEntregador.enviada === true;
  return `<span class="nota-chip nota-chip--${ok ? "ok" : "pendente"}" title="${ok ? "A nota fiscal desta semana já foi enviada" : "A nota fiscal desta semana ainda não foi enviada"}">${ok ? "Nota enviada" : "Nota pendente"}</span>`;
}

const STATUS_FOLHA_CAL = { PREVISTO: "Previsto", AGUARDANDO_FOLHA_OFICIAL: "Aguardando folha oficial", FOLHA_EM_CONFERENCIA: "Folha em conferência", FOLHA_APROVADA: "Folha aprovada", OBRIGACAO_GERADA: "Conta gerada", PAGO_PARCIAL: "Pago em parte", PAGO: "Pago", VENCIDO: "Vencido", SEM_PREVISAO: "Sem previsão" };
/**
 * 08/12 (Colaboradores, 0041): "FOLHA DE PAGAMENTO — COMPETÊNCIA MM/AAAA" no vencimento, por empresa e unidade, com a lista por
 * colaborador. Previsão não é conta (não tem "Dar baixa"); valores por pessoa só para quem tem acesso a dados sensíveis.
 */
function folhaDoDia(f) {
  if (!f) return "";
  const v = (c) => (f.valoresVisiveis ? (c == null ? '<span class="nota">—</span>' : esc(moeda(c))) : '<span class="valor valor--desconhecido" title="Visível só com a permissão de dados sensíveis">•••</span>');
  const grupos = f.grupos.map((g) => `<details class="folha-grupo"><summary><strong>${esc(g.empresa?.nome ?? "Empresa a confirmar")}</strong>${g.empresa?.cnpj ? ` · ${esc(g.empresa.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5"))}` : ""}${g.empresa?.situacao !== "CONFIRMADO" ? ' <span class="selo selo--alerta">empresa a confirmar</span>' : ""} · ${esc(g.unidade?.nome ?? "sem lotação")} · ${g.colaboradores} colaborador(es)${f.valoresVisiveis && g.previstoCentavos != null ? ` · previsto ${esc(moeda(g.previstoCentavos))}` : ""}</summary>
<div class="tabela-rolagem"><table class="tabela"><thead><tr><th>Colaborador</th><th>Salário contratual</th><th>Previsto</th><th>Oficial</th><th>Aprovado</th><th>Pago</th><th>Saldo</th><th>Competência</th><th>Vencimento</th><th>Status</th></tr></thead><tbody>
${g.itens.map((i) => `<tr><td data-rotulo="Colaborador" class="esquerda">${esc(i.colaborador)}${i.parcial ? ' <span class="nota">(parcial)</span>' : ""}</td><td data-rotulo="Salário contratual">${v(i.salarioContratualCentavos)}</td><td data-rotulo="Previsto">${v(i.previstoCentavos)}</td><td data-rotulo="Oficial">${v(i.oficialCentavos)}</td><td data-rotulo="Aprovado">${v(i.aprovadoCentavos)}</td><td data-rotulo="Pago">${v(i.pagoCentavos)}</td><td data-rotulo="Saldo">${v(i.saldoCentavos)}</td><td data-rotulo="Competência">${esc(competencia(i.competencia))}</td><td data-rotulo="Vencimento">${esc(dataBR(i.vencimento))}${i.dataOperacional && i.dataOperacional !== i.vencimento ? `<br><span class="nota">pagar ${esc(dataBR(i.dataOperacional))}</span>` : ""}</td><td data-rotulo="Status">${esc(STATUS_FOLHA_CAL[i.status] ?? i.status)}</td></tr>`).join("")}
</tbody></table></div></details>`).join("");
  return `<section class="folha-do-dia"><h3>${esc(f.titulo)}</h3><p class="nota">${f.estimativa ? "Previsão salarial (não é conta a pagar: vira conta quando a folha oficial for aprovada)." : "Inclui contas geradas pela folha aprovada (a baixa é feita na conta, em Contas a Pagar)."} ${f.colaboradores} colaborador(es).</p>${grupos}</section>`;
}

export function diaDoCalendario(d, ctx = {}) {
  if (!d) return "";
  const dia = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d.data}T12:00:00Z`));
  // Total em aberto do dia: calculado no servidor (dia.emAbertoCentavos) — a tela não soma dinheiro.
  const totalAberto = d.emAbertoCentavos ?? null;
  const cartao = (t) => {
    const quitada = !(t.saldoCentavos > 0);
    return `<li class="conta-dia${quitada ? " conta-dia--quitada" : ""}"><div class="conta-dia__txt"><strong>${esc(t.fornecedor ?? "Fornecedor não identificado")}</strong><span>${esc(descricaoLegivel(t.descricao))}${t.parcela?.total > 1 ? ` (${t.parcela.numero}/${t.parcela.total})` : ""}${t.recorrente ? " · recorrente" : ""}</span></div>
<div class="conta-dia__val"><span class="conta-dia__valor">${esc(moeda(t.saldoCentavos))}</span>${selo(t.situacao)}</div>
<div class="conta-dia__acao">${t.consolidadoSalarial ? `<span class="nota">Total de ${esc(String(t.consolidadoSalarial))} colaborador(es) — detalhe só com acesso a dados salariais</span>` : `${marcadorAgrupado(t, podeVincular(ctx))}${notaDoEntregador(t)}<button type="button" class="botao${quitada ? "" : " botao--primario"}" data-detalhe="pagar:${esc(t.id)}">${quitada ? "Ver conta" : "Dar baixa"}</button>`}</div></li>`;
  };
  return `<div class="dia-cab"><h2>${esc(dia)}</h2>${d.titulos.length ? `<p class="dia-resumo">${d.titulos.length} conta(s) vencendo${totalAberto ? ` · <strong>${esc(moeda(totalAberto))}</strong> em aberto` : " · tudo pago"}</p>` : ""}</div>
${d.titulos.length ? `<ul class="contas-dia">${d.titulos.map(cartao).join("")}</ul>` : ""}
${d.titulos.filter((t) => t.saldoCentavos > 0).length > 1 ? barraAgrupada(podeVincular(ctx)) : ""}
${d.pagamentos.length ? `<h3>Pagamentos feitos no dia</h3><ul class="lista-simples">${pagamentosDoDia(d)}</ul>` : ""}
${folhaDoDia(d.folhaDePagamento)}
${d.recorrentes.length ? `<h3>Recorrências previstas (estimadas)</h3><ul class="lista-simples">${d.recorrentes.map((x) => `<li><span>${esc(x.fornecedor ?? "")} · ${esc(descricaoLegivel(x.descricao))}</span>${valor(x.valorCentavos)}</li>`).join("")}</ul>` : ""}
${d.titulos.length + d.pagamentos.length + d.recorrentes.length || d.folhaDePagamento ? "" : nenhum("Nada vence nem foi pago neste dia.")}`;
}

// ----------------------------------------------------------------------------------------------- contas a receber
export function contasAReceber(r, f = {}, ctx = {}) {
  const t = r.totais;
  return `${cabecalho("Contas a Receber", `Posição em ${esc(dataBR(r.dataBase))} · ${t.registros} título(s) no filtro`)}
<p class="aviso">${usaAnotaAi() ? "Stone, iFood e Anota AI" : "Stone e iFood"} são devedores, não contas bancárias: o valor só entra no saldo quando o crédito aparece na conta.</p>
${formRecebivelDoPeriodo(ctx)}
<section class="resumo" aria-label="Resumo das contas a receber">
  ${card("A receber", valor(t.saldoCentavos), "Saldo pendente de todos os títulos do filtro (esperado − recebido).")}
  ${card("Com previsão documentada", valor(t.comPrevisaoCentavos), "Só estes valores entram no fluxo previsto.")}
  ${card("Sem previsão confiável", valor(t.semPrevisaoCentavos), "Sem documento com data de pagamento. A data não é presumida; fica fora da projeção.")}
  ${card("Atrasado", valor(t.atrasadoCentavos), "A data prevista passou sem o crédito correspondente.")}
  ${card("Em divergência", valor(t.emDivergenciaCentavos), "O valor recebido não fechou com o esperado; a diferença está registrada para análise.")}
</section>
<form class="filtros-locais" data-filtro-local="contas-a-receber" aria-label="Filtros das contas a receber">
  <label>Situação <select name="situacao">${opcao("", "Todas", f.situacao)}${["A_RECEBER", "SEM_PREVISAO_CONFIAVEL", "ATRASADO", "PARCIALMENTE_RECEBIDO", "EM_DIVERGENCIA", "RECEBIDO", "CANCELADO"].map((s) => opcao(s, SITUACOES_TITULO[s].rotulo, f.situacao)).join("")}</select></label>
  <label>Tipo <select name="tipo">${opcao("", "Todos", f.tipo)}${Object.entries(TIPOS_RECEBIVEL).map(([k, v]) => opcao(k, v, f.tipo)).join("")}</select></label>
  <label>Processadora <select name="processador">${opcao("", "Todas", f.processador)}${["STONE", "IFOOD", "ANOTA_AI", "OPERADORA_BENEFICIOS"].filter((k) => k !== "ANOTA_AI" || usaAnotaAi()).map((k) => opcao(k, nomeDevedor({ tipo: "PROCESSADORA", nome: k }), f.processador)).join("")}</select></label>
  <label class="caixa-marcar"><input type="checkbox" name="soCompetencia"${f.soCompetencia ? " checked" : ""}> Só a competência selecionada</label>
</form>
<section class="card" aria-labelledby="t-lista-receber"><h2 id="t-lista-receber" class="sr">Lista de contas a receber</h2>
${r.itens.length ? `<div class="tabela-rolavel"><table class="tabela tabela--cartoes"><caption class="sr">Contas a receber</caption><thead><tr><th scope="col">Previsto</th><th scope="col">Devedor e origem</th><th scope="col">Esperado</th><th scope="col">Recebido</th><th scope="col">Saldo</th><th scope="col">Situação</th><th scope="col"><span class="sr">Ações</span></th></tr></thead><tbody>
${r.itens.map((x) => `<tr>${td("Previsto", x.vencimentoPrevisto ? esc(dataBR(x.vencimentoPrevisto)) : '<span class="valor--desconhecido">sem data</span>')}${td("Devedor", `<strong>${esc(nomeDevedor(x.devedor))}</strong><br><span class="nota">${esc(TIPOS_RECEBIVEL[x.tipo])}${x.canal ? ` · ${esc(nomeCanal(x.canal))}` : ""}${x.descricao ? ` · ${esc(descricaoLegivel(x.descricao))}` : ""} · ${esc(competencia(x.competencia))}</span>`, "esquerda")}${td("Esperado", `${valor(x.esperadoCentavos)}${x.deducoesCentavos ? `<br><span class="nota">bruto ${esc(moeda(x.valorOriginalCentavos))} − ${esc(moeda(x.deducoesCentavos))}</span>` : ""}`)}${td("Recebido", `${valor(x.recebidoCentavos)}${x.dataDeLiquidacao ? `<br><span class="nota">em ${esc(dataBR(x.dataDeLiquidacao))}</span>` : ""}`)}${td("Saldo", valor(x.saldoCentavos))}${td("Situação", selo(x.situacao))}${td("Ações", `<button type="button" class="botao-link" data-detalhe="receber:${esc(x.id)}">Detalhar</button>`)}</tr>`).join("")}
</tbody></table></div>` : nenhum("Nenhum título a receber com estes filtros.")}
${paginacao(r.paginacao, "contas-a-receber")}
</section>
${r.porDevedor.length ? `<details class="card"><summary><h2 class="inline">Por devedor</h2></summary><ul class="lista-simples">${r.porDevedor.map((g) => `<li><span>${esc(nomeDevedor(g.devedor))} · ${g.quantidade} título(s)</span>${valor(g.saldoCentavos)}</li>`).join("")}</ul></details>` : ""}`;
}

export function detalheAReceber(d) {
  const t = d.titulo;
  const c = t.composicao;
  return `${fechar(`${nomeDevedor(t.devedor)} · ${TIPOS_RECEBIVEL[t.tipo]}`)}
<dl class="ficha">
  <dt>Situação</dt><dd>${selo(t.situacao)}</dd>
  <dt>Origem</dt><dd>${t.origem === "VENDA" ? "Pagamento de venda" : "Lançamento avulso"}${t.canal ? ` · ${esc(nomeCanal(t.canal))}` : ""}</dd>
  <dt>Vencimento previsto</dt><dd>${t.vencimentoPrevisto ? esc(dataBR(t.vencimentoPrevisto)) : "Sem data documentada"}${t.vencimentoPrevisto && !t.previsaoConfiavel ? " (sem documento que a comprove)" : ""}</dd>
  <dt>Liquidação</dt><dd>${t.dataDeLiquidacao ? esc(dataBR(t.dataDeLiquidacao)) : "—"}</dd>
  <dt>Competência</dt><dd>${esc(competencia(t.competencia))}${t.competenciaHomologada ? " · homologada" : ""}</dd>
</dl>
<h3>Composição</h3>
<ul class="lista-simples">
  <li><span>Valor original</span>${valor(c.brutoCentavos)}</li>
  ${c.retencoes.map((x) => `<li><span>− ${esc(x.nome)} (retenção)</span>${valor(-x.valorCentavos)}</li>`).join("")}
  ${c.ajustes.map((x) => `<li><span>${x.valorCentavos < 0 ? "−" : "+"} ${esc(x.nome ?? descricaoLegivel(x.motivo))}</span>${valor(x.valorCentavos)}</li>`).join("")}
  <li class="total"><span>Valor esperado</span>${valor(c.esperadoCentavos)}</li>
  <li><span>Recebido</span>${valor(t.recebidoCentavos)}</li>
  <li class="total"><span>Saldo pendente</span>${valor(t.saldoCentavos)}</li>
</ul>
<h3>Recebimentos</h3>
${t.recebimentos.length ? `<ul class="lista-simples">${t.recebimentos.map((g) => `<li><span>${esc(dataBR(g.data))} · ${esc(g.conta ?? "conta não identificada")}${g.titulosNaMesmaMovimentacao > 1 ? ` · repasse agrupado (${g.titulosNaMesmaMovimentacao} títulos no mesmo crédito)` : ""}</span>${valor(g.valorCentavos)}</li>`).join("")}</ul>` : nenhum("Nenhum crédito vinculado ainda.")}
<h3>Evidências</h3>${documentos(t.documentos)}
<h3>Histórico</h3>${historico(d.historico)}
<p class="ligacoes"><button type="button" class="botao-link" data-detalhe="recebimento:${esc(t.id)}">Ver ciclo completo (repasse, crédito e conciliação)</button>${t.vendaId ? ` <button type="button" class="botao-link" data-detalhe="venda:${esc(t.vendaId)}">Ver venda de origem</button>` : ""}</p>`;
}

// ------------------------------------------------------------------------------------------------- caixa e bancos
function sessaoDeCaixa(s) {
  const fechada = s.situacao === "FECHADA";
  return `<li class="sessao"><div><strong>${fechada ? "Fechada" : "Aberta"}</strong> · ${esc(dataBR(s.dataAbertura))}${fechada ? ` a ${esc(dataBR(s.dataFechamento))}` : ""}</div>
  <dl class="ficha ficha--compacta">
    <dt>Abertura (contado)</dt><dd>${valor(s.saldoAberturaCentavos)}</dd>
    <dt>Entradas</dt><dd>${valor(s.entradasCentavos)}</dd><dt>Saídas</dt><dd>${valor(s.saidasCentavos)}</dd>
    ${fechada ? `<dt>Teórico</dt><dd>${valor(s.teoricoCentavos)}</dd><dt>Contado</dt><dd>${valor(s.contadoCentavos)}</dd><dt>Diferença</dt><dd>${valor(s.diferencaCentavos)}${s.diferencaCentavos ? ` — ${esc(s.justificativa ?? "")}` : " (sem diferença)"}</dd>` : `<dt>Teórico até agora</dt><dd>${valor(s.teoricoAtualCentavos)}</dd>`}
  </dl>
  ${s.operacoes.length ? `<ul class="mini">${s.operacoes.map((o) => `<li>${esc(dataBR(o.data))} · ${esc(OPERACOES_CAIXA[o.operacao] ?? o.operacao)}: ${esc(o.descricao)} · ${esc(moeda(o.valorCentavos))}${o.transferenciaId ? " (transferência interna)" : ""}</li>`).join("")}</ul>` : ""}
  ${s.alteradaAposFechamento ? '<p class="aviso aviso--alerta">Houve movimentação lançada depois do fechamento com data dentro da sessão: o teórico mudou e a contagem registrada foi preservada.</p>' : ""}</li>`;
}

function contaFinanceira(c) {
  return `<article class="card conta" aria-labelledby="conta-${esc(c.id)}">
  <div class="card-topo"><h3 id="conta-${esc(c.id)}">${esc(c.nome)}</h3><span class="selo selo--neutro">${c.tipo === "CAIXA_FISICO" ? "Caixa físico" : "Conta bancária"}</span></div>
  <dl class="ficha ficha--compacta">
    <dt>Saldo inicial</dt><dd>${valor(c.saldoInicialCentavos)}</dd>
    <dt>Entradas</dt><dd>${valor(c.entradasCentavos)}</dd>
    <dt>Saídas</dt><dd>${valor(c.saidasCentavos)}</dd>
    <dt>Saldo final</dt><dd><strong>${valor(c.saldoFinalCentavos)}</strong></dd>
    ${c.transferenciasRecebidasCentavos || c.transferenciasEnviadasCentavos ? `<dt>Transferências internas</dt><dd>recebidas ${esc(moeda(c.transferenciasRecebidasCentavos))} · enviadas ${esc(moeda(c.transferenciasEnviadasCentavos))}</dd>` : ""}
  </dl>
  ${c.situacaoDoSaldo === "DESCONHECIDO" ? '<p class="aviso aviso--alerta">Saldo desconhecido: falta um saldo informado (extrato ou contagem) até o fim do período. O saldo não é presumido como zero.</p>' : `<p class="nota">Ponto de partida: saldo informado em ${esc(dataBR(c.saldoInformado?.data))} (${esc(REFERENCIA_SALDO[c.saldoInformado?.referencia] ?? "início do dia")})${c.saldoInformado?.observacao ? ` — ${esc(c.saldoInformado.observacao)}` : ""}. Só movimentos posteriores à referência entram no saldo.</p>`}
  ${c.saldoInformado?.documentos?.length ? documentos(c.saldoInformado.documentos) : ""}
  ${c.conferenciasDeSaldo.length ? `<ul class="mini">${c.conferenciasDeSaldo.map((x) => `<li>Saldo informado em ${esc(dataBR(x.data))} (${esc(REFERENCIA_SALDO[x.referencia] ?? "")}): ${esc(moeda(x.informadoCentavos))} · calculado ${esc(moeda(x.calculadoCentavos))} · diferença <strong>${esc(moeda(x.diferencaCentavos))}</strong> ${x.situacao === "DIVERGENTE" ? '<span class="selo selo--erro">divergente</span>' : '<span class="selo selo--ok">confere</span>'}</li>`).join("")}</ul>` : ""}
  ${c.movimentosAnterioresAReferencia ? `<p class="nota">${c.movimentosAnterioresAReferencia} movimento(s) com data anterior ao saldo informado: já estão contidos nele e não são somados de novo.</p>` : ""}
  <p class="nota">Conciliação no período: ${c.conciliacao.conciliadas} conciliada(s), ${c.conciliacao.parciais} parcial(is), ${c.conciliacao.naoConciliadas} não conciliada(s).${c.pendencias.semVinculo ? ` <strong>${c.pendencias.semVinculo} movimento(s) sem vínculo</strong> (${esc(moeda(c.pendencias.semVinculoCentavos))}) aguardando classificação.` : ""}</p>
  ${c.diferencasDeCaixaNaoAjustadasCentavos ? `<p class="aviso aviso--alerta">Diferenças de contagem no período: ${esc(moeda(c.diferencasDeCaixaNaoAjustadasCentavos))}. Ficam registradas nas sessões; o saldo da conta não é ajustado automaticamente.</p>` : ""}
  ${c.tipo === "CAIXA_FISICO" ? `<h4>Sessões de caixa</h4>${c.sessoesDeCaixa.length ? `<ul class="sessoes">${c.sessoesDeCaixa.map(sessaoDeCaixa).join("")}</ul>` : nenhum("Nenhuma sessão de caixa no período.")}` : ""}
</article>`;
}

// ------------------------------------------------------------------------------------- receita manual (venda)
const FORMAS = { DINHEIRO: "Dinheiro", PIX: "Pix", DEBITO: "Débito", CREDITO: "Crédito", VALE: "Vale", OUTRA: "Outra forma" };
const PROCESSADORES = { STONE: "Stone", IFOOD: "iFood", ANOTA_AI: "Anota AI", OPERADORA_BENEFICIOS: "Operadora de benefícios", MAQUINA_TERCEIROS: "Máquina de terceiros", OUTRO: "Outro" };
const CANAIS_LANC = { BALCAO: "Balcão", IFOOD: "iFood", ANOTA_AI: "Anota AI", OUTRO: "Outro canal" };
const novaChave = () => (globalThis.crypto?.randomUUID?.() ?? "");
/** Lançamento manual de receita, sem depender de SAIPOS, iFood, Foody nem banco. A chave de envio impede duplicar. */
export function lancamentos(r, f = {}, ctx = {}) {
  const contas = r.contas ?? [];
  const pode = podeRegistrar(ctx);
  const form = pode ? formAcao({ url: "/api/fv2/acoes/vendas/registrar", titulo: "Registrar receita (venda)", rotulo: "Registrar venda", aviso: "Confirmo a venda e a forma de recebimento. Reenviar o mesmo formulário não duplica.",
    campos: `<input type="hidden" name="chave" value="${esc(novaChave())}">
<label>Canal <select name="canal">${Object.entries(CANAIS_LANC).filter(([k]) => k !== "ANOTA_AI" || usaAnotaAi()).map(([k, v]) => opcao(k, v, "BALCAO")).join("")}</select></label>
<label>Data da venda <input type="date" name="dataVenda" value="${esc(r.dataBase ?? "")}" required></label>
<label>Valor (R$) <input name="valor" inputmode="decimal" pattern="[0-9.]{1,13}(,[0-9]{1,2})?" placeholder="0,00" required></label>
<label>Forma de pagamento <select name="forma">${opcao("", "Ainda sem pagamento (a receber)", "")}${Object.entries(FORMAS).map(([k, v]) => opcao(k, v, "")).join("")}</select></label>
<label>Cai na conta (dinheiro, Pix) <select name="conta">${opcao("", "—", "")}${contas.map((x) => opcao(x.id, x.nome, "")).join("")}</select></label>
<label>Operadora (cartão, apps) <select name="processador">${opcao("", "—", "")}${Object.entries(PROCESSADORES).filter(([k]) => k !== "ANOTA_AI" || usaAnotaAi()).map(([k, v]) => opcao(k, v, "")).join("")}</select></label>
<label>Descrição <input name="descricao" maxlength="200"></label>` }) : nenhum("Você não tem permissão para lançar nesta unidade. Peça ao administrador financeiro.");
  return `${cabecalho("Lançamentos", "Receitas lançadas à mão, sem depender de integrações")}
<p class="aviso">Despesas e contas a pagar: <a href="#/contas-a-pagar">Contas a Pagar</a>. Saldos, contas e caixa: <a href="#/tesouraria">Caixa e Bancos</a> e Configurações › Abertura. Nada é lançado sem a sua confirmação.</p>
${form}`;
}

export function caixaEBancos(r, f = {}, ctx = {}) {
  const k = r.consolidado;
  const saldo = podeRegistrar(ctx) && r.contas?.length ? formAcao({ url: "/api/fv2/acoes/saldos/registrar", titulo: "Informar saldo de conta (extrato)", recolhivel: true, rotulo: "Registrar saldo informado",
    aviso: "Confirmo o saldo informado: ele não corrige nada — se não conferir com o calculado, a diferença aparece como divergência.",
    campos: `<label>Conta <select name="conta" required>${r.contas.map((x) => opcao(x.id, x.nome, "")).join("")}</select></label>
<label>Data <input type="date" name="data" required></label>
<label>Referência <select name="referencia">${opcao("FIM_DO_DIA", "Fim do dia (depois dos movimentos)", "FIM_DO_DIA")}${opcao("INICIO_DO_DIA", "Início do dia", "")}</select></label>
<label>Saldo (R$) <input name="valor" inputmode="decimal" pattern="-?[0-9.]{1,13}(,[0-9]{1,2})?" required></label>
<label>Observação <input name="observacao" maxlength="300"></label>` }) : "";
  return `${cabecalho("Extratos Bancários", `${esc(dataBR(r.periodo.inicio))} a ${esc(dataBR(r.periodo.fim))} · posição em ${esc(dataBR(r.dataBase))}`)}
<p class="aviso">Saldo bancário não é faturamento. Entradas e saídas sem vínculo ficam pendentes: nada vira receita ou despesa pelo sinal do valor.</p>
${saldo}
${formulariosDeCaixa(r.contas, ctx)}
<form class="filtros-locais" data-filtro-local="caixa-e-bancos" aria-label="Período e conta">
  <label>De <input type="date" name="inicio" value="${esc(r.periodo.inicio)}"></label>
  <label>Até <input type="date" name="fim" value="${esc(r.periodo.fim)}"></label>
  <label>Conta <select name="contaId">${opcao("", "Todas", f.contaId)}${(f.contas ?? r.contas).map((c) => opcao(c.id, c.nome, f.contaId)).join("")}</select></label>
</form>
<section class="resumo" aria-label="Consolidado">
  ${card("Saldo bancário", valor(k.saldoBancarioCentavos), "Soma das contas bancárias no fim do período: saldo informado mais movimentações registradas.")}
  ${card("Caixa físico", valor(k.saldoCaixaFisicoCentavos), "Saldo calculado da gaveta. A contagem de cada sessão é comparada com o teórico, sem ajuste automático.")}
  ${card("Entradas no período", valor(k.entradasCentavos), "Sem transferências internas entre as contas consolidadas.")}
  ${card("Saídas no período", valor(k.saidasCentavos), "Sem transferências internas entre as contas consolidadas.")}
  ${k.transferenciasInternasCentavos !== null ? card("Transferências internas", valor(k.transferenciasInternasCentavos), "Dinheiro que só mudou de conta (ex.: depósito do caixa no banco). No consolidado, saída e entrada se anulam.") : ""}
</section>
${k.contasSemSaldoInformado.length ? `<p class="aviso aviso--alerta">Sem saldo informado: ${k.contasSemSaldoInformado.map(esc).join(", ")}. Saldo exibido como desconhecido.</p>` : ""}
<section class="contas" aria-label="Contas">${r.contas.map(contaFinanceira).join("")}</section>
<section class="card" aria-labelledby="t-movs"><h2 id="t-movs">Movimentações</h2>
${r.movimentos.length ? `<div class="tabela-rolavel"><table class="tabela tabela--cartoes"><caption class="sr">Movimentações do período</caption><thead><tr><th scope="col">Data</th><th scope="col">Descrição</th><th scope="col">Conta</th><th scope="col">Entrada</th><th scope="col">Saída</th><th scope="col">Conciliação</th></tr></thead><tbody>
${r.movimentos.map((m) => `<tr${m.situacao === "ESTORNADA" ? ' class="estornada"' : ""}>${td("Data", esc(dataBR(m.data)))}${td("Descrição", `<strong>${esc(m.titulo)}</strong>${m.descricaoOriginal ? `<br><span class="nota" title="Descrição original do extrato/registro">Original: ${esc(m.descricaoOriginal)}</span>` : ""}${m.pendencias.includes("SEM_VINCULO") ? ` <span class="selo selo--alerta" title="Sem vínculo: pendente de classificação e fora da DRE.">sem vínculo · a classificar</span> <a class="botao-link" href="#/conferencias?competencia=${esc(String(m.data).slice(0, 7))}&amp;revisar=MOVIMENTACAO:${esc(m.id)}">Revisar origem</a>` : ""}${m.categoriaBancariaSugerida ? `<br><span class="nota" title="Sugestão pelo histórico do extrato; não é classificação econômica.">Sugestão do banco: ${esc(CATEGORIAS_BANCARIAS[m.categoriaBancariaSugerida] ?? m.categoriaBancariaSugerida)} (não confirmada)</span>` : ""}${m.vinculo.tipo === "RECEBIMENTO_DE_TITULO" ? m.vinculo.titulos.map((x) => ` <button type="button" class="botao-link" data-detalhe="recebimento:${esc(x.id)}">Ver recebimento${m.vinculo.titulos.length > 1 ? ` (${esc(x.parte ?? "")})` : ""}</button>`).join("") : ""}${m.pendencias.includes("PARCIALMENTE_VINCULADO") ? ` <span class="selo selo--alerta">${esc(moeda(m.naoVinculadoCentavos))} sem vínculo</span>` : ""}${m.situacao === "ESTORNADA" ? ' <span class="selo selo--neutro">estornada</span>' : ""}${m.vinculo.titulos?.length > 1 ? `<ul class="mini">${m.vinculo.titulos.map((x) => `<li>${esc(x.parte ?? "")} ${x.descricao ? `· ${esc(descricaoLegivel(x.descricao))}` : ""}: ${esc(moeda(x.valorCentavos))}</li>`).join("")}</ul>` : ""}`, "esquerda")}${td("Conta", esc(m.conta?.nome ?? "—"))}${td("Entrada", m.sentido === "ENTRADA" ? valor(m.valorCentavos) : "")}${td("Saída", m.sentido === "SAIDA" ? valor(m.valorCentavos) : "")}${td("Conciliação", esc(({ CONCILIADA: "Conciliada", PARCIAL: "Parcial", NAO_CONCILIADA: "Não conciliada" })[m.situacaoConciliacao] ?? "—"))}</tr>`).join("")}
</tbody></table></div>` : nenhum("Nenhuma movimentação no período.")}
${paginacao(r.paginacao, "caixa-e-bancos")}
</section>
<p class="nota">Abertura, operações e fechamento de caixa exigem a permissão "registrar", confirmação e ficam no histórico.</p>`;
}

// --------------------------------------------------------------------------------------------- contas entre empresas
const SITUACAO_ENTRE = { ABERTO: ["Em aberto", "alerta"], PARCIAL: ["Reembolso parcial", "breve"], LIQUIDADO: ["Reembolsado", "ok"] };
/**
 * 26/11 — contas ENTRE EMPRESAS do grupo (uma pagou pela outra): passivo da devedora × ativo da credora. Não são despesa
 * operacional nem entram nos totais por fornecedor; reembolso (parcial ou total) não é receita nem despesa. Nada é compensado
 * automaticamente: o líquido é só indicativo. Vencimento só o registrado (sem vencimento ⇒ "não informado").
 */
export function contasEntreEmpresas(r, { unidadeNome = "Esta unidade" } = {}) {
  const itens = r?.itens ?? [];
  const nome = (lado) => esc(lado?.nome ?? unidadeNome);
  const liquido = (r?.totais?.aReceberCentavos ?? 0) - (r?.totais?.aPagarCentavos ?? 0);
  const linha = (i) => {
    const [rotulo, classe] = SITUACAO_ENTRE[i.situacao] ?? [i.situacao, "neutro"];
    const hist = (i.liquidacoes ?? []).length ? `<ul class="mini">${i.liquidacoes.map((l) => `<li>${esc(dataBR(l.data))}: ${esc(moeda(l.valorCentavos))} reembolsado${l.observacao ? ` — ${esc(l.observacao)}` : ""}</li>`).join("")}</ul>` : '<span class="nota">Sem reembolso</span>';
    return `<tr>${td("Devedora", nome(i.devedora))}${td("Credora", nome(i.credora))}${td("Descrição", esc(i.descricao ?? "—"), "esquerda")}${td("Data", esc(dataBR(i.dataPagamento)))}${td("Valor", valor(i.valorCentavos))}${td("Reembolsado", valor(i.reembolsadoCentavos))}${td("Saldo", valor(i.saldoCentavos))}${td("Vencimento", i.vencimento ? etiquetaDeData(i.vencimento) : '<span class="nota">não informado</span>')}${td("Histórico", hist, "esquerda")}${td("Situação", `<span class="selo selo--${classe}">${esc(rotulo)}</span>`)}</tr>`;
  };
  return `${cabecalho("Contas entre empresas", `${esc(unidadeNome)} · pagamentos feitos por uma empresa do grupo pela outra`)}
${abas("contas-entre-empresas")}
<p class="aviso">Não é despesa operacional nem entra nos totais por fornecedor: a despesa fica uma vez só, na empresa devedora. O reembolso (parcial ou total) não é receita nem despesa. Nada é compensado automaticamente.</p>
<section class="resumo resumo--status" aria-label="Totais entre empresas">
  <div class="resumo-item resumo-item--erro">${card("A pagar a outras empresas", valor(r?.totais?.aPagarCentavos ?? 0), "Saldo do que esta unidade deve a outras empresas do grupo (passivo).")}</div>
  <div class="resumo-item resumo-item--info">${card("A receber de outras empresas", valor(r?.totais?.aReceberCentavos ?? 0), "Saldo do que outras empresas do grupo devem a esta unidade (ativo).")}</div>
  <div class="resumo-item resumo-item--neutro">${card("Líquido indicativo", valor(liquido), "A receber menos a pagar. Só informativo: nenhuma compensação é feita sem um reembolso registrado.")}</div>
</section>
<section class="card" aria-labelledby="t-entre"><h2 id="t-entre">Operações</h2>
${itens.length ? `<div class="tabela-rolavel"><table class="tabela tabela--cartoes"><caption class="sr">Contas entre empresas</caption><thead><tr><th scope="col">Devedora</th><th scope="col">Credora</th><th scope="col">Descrição</th><th scope="col">Data</th><th scope="col">Valor</th><th scope="col">Reembolsado</th><th scope="col">Saldo</th><th scope="col">Vencimento</th><th scope="col">Histórico</th><th scope="col">Situação</th></tr></thead><tbody>
${itens.map(linha).join("")}
</tbody></table></div>` : nenhum("Nenhuma conta entre empresas registrada nesta unidade.")}
</section>`;
}

// ----------------------------------------------------------------------------------------------------- calendário
const SEMANA =["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
/** Vencendo (amarelo, piscando): vence de hoje até 2 dias à frente. Mais longe que isso: azul (a vencer). Vencida: vermelho, piscando. */
export const JANELA_VENCENDO_DIAS = 2;
const diasEntre = (de, ate) => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000);
export function calendario(cal, { selecionado = null, ctx = {} } = {}) {
  const deslocamento = (cal.dias[0].diaDaSemana + 6) % 7;
  // Marcador compacto: ponto de status + quantidade (o rótulo completo vai no title e no aria-label da célula).
  const marca = (n, classe, rotulo) => (n ? `<span class="cal-chip cal-chip--${classe}" title="${esc(`${n} ${rotulo}`)}"><i aria-hidden="true"></i>${n}</span>` : "");
  // Situação principal do dia: o que mais pede atenção define a faixa lateral.
  const situacaoDoDia = (d, vencendo) => (d.vencidas.quantidade ? "erro" : vencendo ? "breve" : d.aVencer.quantidade ? "info" : d.pagas.quantidade ? "ok" : d.recorrentesPrevistas.quantidade ? "neutro" : "livre");
  const rotuloLegenda = (classe, texto) => `<li><span class="cal-chip cal-chip--${classe}"><i aria-hidden="true"></i></span>${texto}</li>`;
  return `${cabecalho("Calendário financeiro", `${esc(competencia(cal.mes))} · posição em ${esc(dataBR(cal.dataBase))}`)}
${abas("calendario")}
<div class="cal-nav"><button type="button" class="botao" data-mes="-1" aria-label="Mês anterior">‹ Anterior</button><strong>${esc(competencia(cal.mes))}</strong><button type="button" class="botao" data-mes="1" aria-label="Próximo mês">Próximo ›</button></div>
<section class="resumo resumo--status" aria-label="Totais do mês">
  <div class="resumo-item resumo-item--info">${card("A vencer", valor(cal.totais.aVencerCentavos))}</div><div class="resumo-item resumo-item--erro">${card("Vencido em aberto", valor(cal.totais.vencidoCentavos))}</div><div class="resumo-item resumo-item--ok">${card("Pago no mês", valor(cal.totais.pagoCentavos))}</div><div class="resumo-item resumo-item--neutro">${card("Recorrências previstas", valor(cal.totais.recorrentePrevistoCentavos), "Estimadas pelo último valor da série; não são contas lançadas.")}</div>
</section>
<div class="cal-layout">
<div class="cal-bloco">
<ul class="legenda legenda--cal">${rotuloLegenda("breve", `vencendo (até ${JANELA_VENCENDO_DIAS} dias)`)}${rotuloLegenda("erro", "vencidas")}${rotuloLegenda("info", `a vencer (mais de ${JANELA_VENCENDO_DIAS} dias)`)}${rotuloLegenda("ok", "pagamentos")}${rotuloLegenda("neutro", "recorrentes previstas")}${cal.dias.some((d) => d.entreEmpresas?.quantidade) ? rotuloLegenda("entre", "entre empresas (reembolso)") : ""}${cal.dias.some((d) => d.folhaDePagamento) ? rotuloLegenda("folha", "folha de pagamento (colaboradores)") : ""}</ul>
<div class="calendario" role="grid" aria-label="Dias de ${esc(competencia(cal.mes))}">
  ${SEMANA.map((s, i) => `<div class="cal-cab${i > 4 ? " cal-cab--fim" : ""}" role="columnheader">${s}</div>`).join("")}
  ${'<div class="cal-vazio" aria-hidden="true"></div>'.repeat(deslocamento)}
  ${cal.dias.map((d) => {
    const algo = d.titulos.length + d.pagamentos.length + d.recorrentes.length + (d.folhaDePagamento?.colaboradores ?? 0);
    const fimDeSemana = d.diaDaSemana === 0 || d.diaDaSemana === 6;
    const faltam = diasEntre(cal.dataBase, d.data);
    const vencendo = faltam >= 0 && faltam <= JANELA_VENCENDO_DIAS ? d.aVencer.quantidade : 0;
    const longe = d.aVencer.quantidade - vencendo;
    const rotuloVencendo = faltam === 0 ? "vence hoje" : `vence em ${faltam} dia(s)`;
    return `<button type="button" role="gridcell" class="cal-dia${d.hoje ? " cal-dia--hoje" : ""}${algo ? ` cal-dia--${situacaoDoDia(d, vencendo)}` : " cal-dia--livre"}${fimDeSemana ? " cal-dia--fim" : ""}${d.data === selecionado ? " cal-dia--sel" : ""}" data-dia="${esc(d.data)}" aria-pressed="${d.data === selecionado}" aria-label="${esc(dataBR(d.data))}${d.hoje ? " (hoje)" : ""}: ${d.aVencer.quantidade} vencendo, ${d.vencidas.quantidade} vencida(s), ${d.pagas.quantidade} pagamento(s), ${d.recorrentesPrevistas.quantidade} recorrente(s)${d.emAbertoCentavos ? `, em aberto ${moeda(d.emAbertoCentavos)}` : ""}${vencendo ? `; atenção: ${rotuloVencendo}` : ""}">
      <span class="cal-num">${Number(d.data.slice(8))}</span>
      ${d.emAbertoCentavos ? `<span class="cal-valor">${esc(moeda(d.emAbertoCentavos))}</span>` : ""}
      <span class="cal-marcas">${marca(d.vencidas.quantidade, "erro", "vencida(s)")}${marca(vencendo, "breve", `vencendo · ${rotuloVencendo}`)}${marca(longe, "info", "a vencer")}${marca(d.pagas.quantidade, "ok", "pagamento(s)")}${marca(d.recorrentesPrevistas.quantidade, "neutro", "recorrente(s) prevista(s)")}${marca(d.entreEmpresas?.quantidade ?? 0, "entre", "conta(s) entre empresas (reembolso)")}${marca(d.folhaDePagamento?.colaboradores ?? 0, "folha", d.folhaDePagamento?.estimativa ? "colaborador(es) na folha prevista" : "colaborador(es) na folha de pagamento")}</span>
    </button>`;
  }).join("")}
</div>
</div>
<section id="dia-detalhe" class="card cal-painel" aria-live="polite">${selecionado ? diaDoCalendario(cal.dias.find((d) => d.data === selecionado), ctx) : '<p class="cal-painel__vazio"><strong>Escolha um dia</strong>Toque em um dia do calendário para ver as contas e dar baixa.</p>'}</section>
</div>`;
}

// ------------------------------------------------------------------------------------------------- fluxo de caixa
export function fluxoDeCaixa(fl, f = {}) {
  const p = fl.projecao;
  const tipoPeriodo = { REALIZADO: "Realizado", ATUAL: "Atual", PREVISTO: "Previsto" };
  const rotuloPeriodo = (s) => (fl.periodo.granularidade === "DIA" ? dataBR(s.inicio) : `${dataBR(s.inicio)} a ${dataBR(s.fim)}`);
  return `${cabecalho("Fluxo de Caixa", `${esc(dataBR(fl.periodo.inicio))} a ${esc(dataBR(fl.periodo.fim))} · hoje ${esc(dataBR(fl.dataBase))}`)}
<form class="filtros-locais" data-filtro-local="fluxo-de-caixa" aria-label="Período do fluxo">
  <label>Período <select name="preset">${[["competencia", "Mês da competência"], ["30", "Próximos 30 dias"], ["90", "Próximos 90 dias"], ["personalizado", "Personalizado"]].map(([v, t]) => opcao(v, t, f.preset ?? "competencia")).join("")}</select></label>
  <label>De <input type="date" name="inicio" value="${esc(fl.periodo.inicio)}"></label>
  <label>Até <input type="date" name="fim" value="${esc(fl.periodo.fim)}"></label>
  <label>Agrupar por <select name="granularidade">${[["DIA", "Dia"], ["SEMANA", "Semana"], ["MES", "Mês"]].map(([v, t]) => opcao(v, t, fl.periodo.granularidade)).join("")}</select></label>
</form>
<section class="resumo" aria-label="Resumo do fluxo">
  ${card("Saldo no início", valor(fl.saldoInicialCentavos), "Saldo das contas no início do período (saldo informado + movimentos).")}
  ${card("Realizado", `${valor(fl.realizado.variacaoCentavos)}`, "Entradas − saídas efetivas até hoje. Transferências internas se anulam.", `<p class="nota">Entradas ${esc(moeda(fl.realizado.entradasCentavos))} · Saídas ${esc(moeda(fl.realizado.saidasCentavos))}</p>`)}
  ${card("Disponível hoje", valor(fl.saldoAtualCentavos), "Dinheiro já nas contas. Previsões nunca entram aqui.")}
  ${p.aplicavel ? card("Previsto", valor(fl.previsto.variacaoCentavos), "Saldo em aberto de contas a pagar e de recebíveis com data documentada, mais recorrências estimadas.", `<p class="nota">Entradas ${esc(moeda(fl.previsto.entradasCentavos))} · Saídas ${esc(moeda(fl.previsto.saidasCentavos))}</p>`) : ""}
  ${p.aplicavel ? card("Saldo projetado", `${valor(p.saldoProjetadoCentavos)}${p.parcial ? ' <span class="selo selo--alerta">projeção parcial</span>' : ""}`, "Disponível hoje + entradas previstas − saídas previstas. O que já foi pago ou recebido não é contado de novo.", `<p class="nota">até ${esc(dataBR(p.ate))}</p>`) : ""}
</section>
${p.parcial ? `<ul class="pendencias" aria-label="Por que a projeção é parcial">${p.motivos.map((m) => `<li>${esc(MOTIVOS_PARCIAL[m] ?? m)}</li>`).join("")}</ul>` : ""}
<section class="card" aria-labelledby="t-serie"><h2 id="t-serie">Por ${esc(({ DIA: "dia", SEMANA: "semana", MES: "mês" })[fl.periodo.granularidade])}</h2>
<div class="tabela-rolavel"><table class="tabela tabela--cartoes"><caption class="sr">Fluxo de caixa por período</caption><thead><tr><th scope="col">Período</th><th scope="col">Realizado: entradas</th><th scope="col">Realizado: saídas</th><th scope="col">Previsto: entradas</th><th scope="col">Previsto: saídas</th><th scope="col">Saldo disponível</th><th scope="col">Saldo projetado</th></tr></thead><tbody>
${fl.serie.map((s) => `<tr class="periodo--${s.tipo.toLowerCase()}">${td("Período", `${esc(rotuloPeriodo(s))} <span class="nota">${tipoPeriodo[s.tipo]}</span>`, "esquerda")}${td("Realizado: entradas", valor(s.realizado.entradasCentavos))}${td("Realizado: saídas", valor(s.realizado.saidasCentavos))}${td("Previsto: entradas", s.tipo === "REALIZADO" ? "—" : valor(s.previsto.entradasCentavos))}${td("Previsto: saídas", s.tipo === "REALIZADO" ? "—" : valor(s.previsto.saidasCentavos))}${td("Saldo disponível", s.saldoRealizadoCentavos === null && s.tipo === "PREVISTO" ? "—" : valor(s.saldoRealizadoCentavos))}${td("Saldo projetado", s.tipo === "REALIZADO" ? "—" : valor(s.saldoProjetadoCentavos))}</tr>`).join("")}
</tbody></table></div></section>
${p.aplicavel ? `<section class="card" aria-labelledby="t-prev"><h2 id="t-prev">Valores previstos</h2>${fl.previsto.itens.length ? `<ul class="lista-simples">${fl.previsto.itens.map((i) => `<li><span>${esc(dataBR(i.data))} · ${esc(NATUREZAS_FLUXO[i.natureza] ?? i.natureza)} · ${esc(descricaoLegivel(i.titulo))}${i.vencimentoOriginal ? ` (venceu em ${esc(dataBR(i.vencimentoOriginal))})` : ""}</span>${valor(i.sentido === "SAIDA" ? -i.valorCentavos : i.valorCentavos)}</li>`).join("")}</ul>` : nenhum("Nada previsto no período.")}</section>` : ""}
${fl.semPrevisao.quantidade ? `<section class="card" aria-labelledby="t-semprev"><h2 id="t-semprev">Fora da projeção: sem previsão confiável</h2><p class="nota">${esc(moeda(fl.semPrevisao.saldoCentavos))} a receber sem data documentada. A data de repasse não é presumida.</p><ul class="lista-simples">${fl.semPrevisao.itens.map((i) => `<li><span>${esc(nomeDevedor({ tipo: "PROCESSADORA", nome: i.devedor }))} · ${esc(situacaoTitulo(i.situacao).rotulo)}</span>${valor(i.saldoCentavos)}</li>`).join("")}</ul></section>` : ""}
<section class="card" aria-labelledby="t-nat"><h2 id="t-nat">Realizado por natureza</h2>${Object.keys(fl.realizado.porNatureza).length ? `<ul class="lista-simples">${Object.entries(fl.realizado.porNatureza).map(([k, v]) => `<li><span>${esc(NATUREZAS_FLUXO[k] ?? k)}</span>${valor(v)}</li>`).join("")}</ul>` : nenhum("Nenhuma movimentação realizada no período.")}
<p class="nota">Transferências internas no período (anuladas): ${esc(moeda(fl.realizado.transferenciasInternasAnuladasCentavos))}.</p></section>`;
}

// ------------------------------------------------------------------------------------- cards da Visão Geral (06A)
/**
 * Dinheiro em espécie (doc 33): forma de pagamento, não canal. Recebido no caixa × vendas em dinheiro × saídas do caixa,
 * pela data do pagamento/movimento. Sem registros fica "sem registros" (nunca R$ 0,00 confirmado).
 */
function cardDinheiroEmEspecie(d, link) {
  if (!d) return "";
  const linha = (rotulo, v, nota = "") => `<li><span>${esc(rotulo)}</span> <strong>${esc(moeda(v))}</strong>${nota ? ` <span class="nota">${esc(nota)}</span>` : ""}</li>`;
  const corpo = d.situacao === "SEM_REGISTROS"
    ? '<p><span class="valor valor--desconhecido">Sem registros em dinheiro</span></p>'
    : `<p>${valor(d.recebidoNoCaixaCentavos)}</p><p class="nota">Entrou no caixa físico pelas vendas em dinheiro na competência.</p>
  <ul class="mini">${linha("Vendas pagas em dinheiro", d.vendasEmDinheiroCentavos, "pela data do pagamento")}${linha("Depositado no banco", d.depositosNoBancoCentavos, "transferência interna, não é receita")}${linha("Sangrias e retiradas", d.sangriasERetiradasCentavos)}${linha("Pagamentos em espécie", d.pagamentosEmEspecieCentavos)}${d.suprimentosCentavos || d.outrasEntradasCentavos ? linha("Suprimentos e outras entradas", d.suprimentosCentavos + d.outrasEntradasCentavos, "não são venda") : ""}</ul>
  ${d.semEntradaNoCaixa.quantidade ? `<p class="nota"><span class="valor--negativo">${esc(String(d.semEntradaNoCaixa.quantidade))} venda(s) em dinheiro sem entrada no caixa: ${esc(moeda(d.semEntradaNoCaixa.valorCentavos))}</span> — conferir com a contagem.</p>` : ""}`;
  return `<article class="card card--sec" data-financeiro="dinheiro-em-especie"><h3>Dinheiro em espécie recebido</h3>${corpo}<p class="nota">Dinheiro é forma de pagamento: já está no faturamento do canal, não é canal a mais.</p>${link("caixa-e-bancos", "Ver caixa por dia")}</article>`;
}
/** Cards financeiros da Visão Geral a partir do resumo central. Desconhecido nunca vira R$ 0,00. */
/** Sangrias que o PDV registrou, por destino (a soma fecha com o total do PDV). Só aparece quando a unidade usa o SWF. */
function cardSangriasDoPdv(s) {
  if (!s || !s.registradasNoPdv?.quantidade) return "";
  const q = (g) => `${g.quantidade} · ${moeda(g.totalCentavos)}`;
  const linha = (rotulo, g, nota = "") => (g.quantidade ? `<li><span>${esc(rotulo)}</span> <strong>${esc(q(g))}</strong>${nota ? ` <span class="nota">${esc(nota)}</span>` : ""}</li>` : "");
  return `<article class="card card--sec" data-financeiro="sangrias-pdv"><h3>Sangrias do PDV (SWF)</h3><p>${esc(moeda(s.registradasNoPdv.totalCentavos))}</p><p class="nota">${esc(String(s.registradasNoPdv.quantidade))} retirada(s) registrada(s) no PDV na competência.</p>
  <ul class="mini">${linha("Despesas pagas em dinheiro", s.despesasPagasEmDinheiro)}${linha("Benefícios (VR/VT)", s.beneficios)}${linha("Transferências ao cofre", s.transferenciasAoCofre, "dinheiro que muda de lugar")}${linha("Adiantamentos", s.adiantamentos)}${linha("Aguardando classificação", s.aguardandoClassificacao, "categoria provisória até definir a finalidade")}<li><span>Reforços de caixa</span> <strong>não informado</strong> <span class="nota">o relatório de sangrias não traz reforços</span></li></ul>
  <p class="nota">Já contabilizadas como pagas em dinheiro: ${esc(q(s.jaContabilizadas))}. Fundo fixo do caixa: ${esc(moeda(s.fundoFixoCentavos))}. Não são canal nem receita.</p><a class="botao-link" href="#/swf">Ver sangrias do caixa</a></article>`;
}

export function cardsFinanceirosDaVisaoGeral(fin) {
  const motivoSaldo = (s) => (s.situacao === "SEM_CONTA" ? "Nenhuma conta deste tipo cadastrada." : s.situacao === "DESCONHECIDO" ? "Falta saldo informado (extrato ou contagem)." : `Posição em ${dataBR(fin.dataBase)}.`);
  const semRegistros = (x) => x.situacao === "SEM_REGISTROS";
  const link = (rota, texto) => `<a class="botao-link" href="#/${rota}">${esc(texto)}</a>`;
  const f = fin.fluxoDeCaixa;
  return [
    `<article class="card card--sec" data-financeiro="saldo-bancario"><h3>Saldo bancário</h3><p>${valor(fin.saldoBancario.valorCentavos)}</p><p class="nota">${esc(motivoSaldo(fin.saldoBancario))} Não é faturamento.</p>${link("caixa-e-bancos", "Ver contas")}</article>`,
    `<article class="card card--sec" data-financeiro="caixa-fisico"><h3>Caixa físico</h3><p>${valor(fin.saldoCaixaFisico.valorCentavos)}</p><p class="nota">${esc(motivoSaldo(fin.saldoCaixaFisico))}</p>${link("caixa-e-bancos", "Ver caixa")}</article>`,
    cardDinheiroEmEspecie(fin.dinheiroEmEspecie, link),
    cardSangriasDoPdv(fin.sangriasPdv),
    `<article class="card card--sec" data-financeiro="contas-a-pagar"><h3>Contas a pagar</h3><p>${semRegistros(fin.contasAPagar) ? '<span class="valor valor--desconhecido">Sem contas registradas</span>' : valor(fin.contasAPagar.saldoCentavos)}</p>${!semRegistros(fin.contasAPagar) && fin.contasAPagar.vencidoCentavos ? `<p class="nota"><span class="valor--negativo">Vencido ${esc(moeda(fin.contasAPagar.vencidoCentavos))}</span></p>` : ""}${link("contas-a-pagar", "Ver contas a pagar")}</article>`,
    `<article class="card card--sec" data-financeiro="contas-a-receber"><h3>Contas a receber</h3><p>${semRegistros(fin.contasAReceber) ? '<span class="valor valor--desconhecido">Sem títulos registrados</span>' : valor(fin.contasAReceber.saldoCentavos)}</p>${!semRegistros(fin.contasAReceber) && fin.contasAReceber.semPrevisaoCentavos ? `<p class="nota">Sem previsão confiável: ${esc(moeda(fin.contasAReceber.semPrevisaoCentavos))}</p>` : ""}${link("contas-a-receber", "Ver contas a receber")}</article>`,
    `<article class="card card--sec" data-financeiro="fluxo-de-caixa"><h3>Fluxo de caixa</h3><p>${f.realizadoNaCompetencia.movimentacoes ? valor(f.realizadoNaCompetencia.variacaoCentavos) : '<span class="valor valor--desconhecido">Sem movimentações registradas</span>'}</p><p class="nota">Realizado na competência (até ${esc(dataBR(f.realizadoNaCompetencia.ate))}). Saldo projetado em 30 dias: ${esc(moeda(f.saldoProjetado30DiasCentavos))}${f.parcial ? " (parcial)" : ""}.</p>${link("fluxo-de-caixa", "Ver fluxo")}</article>`,
  ].join("");
}

/**
 * Financeiro 3.0 — SITUAÇÃO DO DINHEIRO em quatro colunas que nunca se misturam:
 *   Confirmado (extrato/contagem conferida/comprovante) · Previsto (a receber/a pagar em aberto, próximos 30 dias) ·
 *   Declarado (informado mas ainda não conferido: envelopes à conferir) · Pendente (o que exige ação: sangrias sem destino,
 *   depósitos sem comprovante, movimentações sem vínculo). Só números prontos do backend; nada é somado entre colunas.
 */
export function situacaoDoDinheiro(fin, cf) {
  const linha = (rotulo, conteudo, nota = "", rota = null) => `<li><span class="sd-rotulo">${rota ? `<a href="#/${esc(rota)}">${esc(rotulo)}</a>` : esc(rotulo)}</span><span class="sd-valor">${conteudo}</span>${nota ? `<span class="sd-nota">${esc(nota)}</span>` : ""}</li>`;
  const qtd = (n, s, p) => `${n} ${n === 1 ? s : p}`;
  const cofre = cf?.cofre ?? null;
  const confirmado = [
    fin ? linha("Saldo bancário", valor(fin.saldoBancario?.valorCentavos ?? null), fin.saldoBancario?.situacao === "SEM_CONTA" ? "Nenhuma conta bancária cadastrada." : "", "caixa-e-bancos") : "",
    cofre ? linha("Dinheiro conferido no cofre", valor(cofre.saldoConfirmadoCentavos), "Envelopes contados pela gerência, menos depósitos e pagamentos em espécie.", "caixa-fisico") : "",
    cofre ? linha("Depositado com comprovante", valor(cofre.depositadoCentavos), "", "caixa-fisico") : "",
    fin?.fluxoDeCaixa ? linha("Entradas realizadas no mês", valor(fin.fluxoDeCaixa.realizadoNaCompetencia?.entradasCentavos ?? null), "", "fluxo-de-caixa") : "",
  ];
  const previsto = [
    fin?.contasAReceber ? linha("A receber em aberto", fin.contasAReceber.situacao === "SEM_REGISTROS" ? '<span class="valor valor--desconhecido">Sem títulos</span>' : valor(fin.contasAReceber.saldoCentavos), "", "contas-a-receber") : "",
    fin?.contasAPagar ? linha("A pagar em aberto", fin.contasAPagar.situacao === "SEM_REGISTROS" ? '<span class="valor valor--desconhecido">Sem contas</span>' : valor(fin.contasAPagar.saldoCentavos), "", "contas-a-pagar") : "",
    fin?.previsto30Dias ? linha("Próximos 30 dias", `${valor(fin.previsto30Dias.entradasCentavos)} entram · ${valor(fin.previsto30Dias.saidasCentavos)} saem`, fin.previsto30Dias.parcial ? "Projeção parcial: há títulos sem data prevista." : "", "fluxo-de-caixa") : "",
  ];
  const declarado = [
    cofre ? linha("Envelopes à conferir", valor(cofre.envelopesEmTransitoCentavos), `${qtd(cofre.envelopesEmTransitoQuantidade ?? 0, "envelope declarado", "envelopes declarados")} (contado − fundo fixo); só vale depois da conferência.`, "caixa-fisico") : "",
    cofre ? linha("Pendente de depósito", valor(cofre.pendenteDeDepositoCentavos), "Conferido e ainda não destinado a depósito ou pagamento.", "caixa-fisico") : "",
  ];
  const pendente = [
    cf?.sangriasPendentes ? linha("Sangrias sem destino", valor(cf.sangriasPendentes.totalCentavos), `${qtd(cf.sangriasPendentes.quantidade, "sangria", "sangrias")}: não são despesa até alguém classificar.`, "caixa-fisico") : "",
    cofre ? linha("Depósitos sem comprovante", valor(cofre.depositosEmTransitoCentavos), cf.emTransito ? `${qtd(cf.emTransito, "depósito em trânsito", "depósitos em trânsito")}.` : "", "caixa-fisico") : "",
    fin?.pendencias ? linha("Movimentações sem vínculo", esc(String(fin.pendencias.movimentacoesSemVinculo ?? 0)), "Extrato sem conta ou recebível ligado.", "caixa-e-bancos") : "",
    cf && !cf.fundoFixoConfigurado ? linha("Fundo fixo", '<span class="valor valor--desconhecido">Não configurado</span>', "Sem fundo fixo o envelope do dia não é calculado.", "caixa-fisico") : "",
  ];
  const coluna = (id, titulo, explicacao, itens) => {
    const corpo = itens.filter(Boolean).join("");
    return `<article class="card card--sec sd-coluna sd-coluna--${id}" aria-labelledby="sd-${id}"><div class="card-topo"><h3 id="sd-${id}">${esc(titulo)}</h3>${explicar(titulo, explicacao)}</div>${corpo ? `<ul class="sd-lista">${corpo}</ul>` : nenhum("Nada a mostrar.")}</article>`;
  };
  if (!fin && !cf) return "";
  return `<section class="faixa situacao-dinheiro" aria-labelledby="t-situacao-dinheiro"><h2 class="faixa-titulo" id="t-situacao-dinheiro">Situação do dinheiro</h2>
<p class="nota">Quatro situações separadas: um valor declarado ou previsto nunca aparece como confirmado. As vendas em dinheiro já estão no faturamento; aqui é só onde o dinheiro está.</p>
<div class="indicadores sd-grade">
${coluna("confirmado", "Confirmado", "Comprovado por extrato, contagem conferida pela gerência ou comprovante de depósito.", confirmado)}
${coluna("previsto", "Previsto", "Títulos em aberto e projeção: ainda não aconteceu.", previsto)}
${coluna("declarado", "Declarado", "Informado (fechamento do caixa, prints do PDV) e ainda não conferido.", declarado)}
${coluna("pendente", "Pendente", "Precisa de uma ação para ser resolvido.", pendente)}
</div></section>`;
}

/** Financeiro 3.0 — central "Caixa e Bancos" (rota interna "tesouraria", mantida por compatibilidade): um painel com a situação do dinheiro e o acesso às telas (as rotas antigas continuam). */
export function tesouraria(dados, { unidadeNome = "" } = {}) {
  const atalho = (rota, titulo, texto) => `<a class="card card--sec tes-atalho" href="#/${esc(rota)}"><h3>${esc(titulo)}</h3><p class="nota">${esc(texto)}</p></a>`;
  return `${cabecalho("Caixa e Bancos", `${esc(competencia(dados.competencia))}${unidadeNome ? ` · ${esc(unidadeNome)}` : ""}`)}
${situacaoDoDinheiro(dados.financeiro, dados.caixaFisico) || nenhum("Sem dados de caixa e bancos para esta competência.")}
<section class="faixa" aria-labelledby="t-tes-telas"><h2 class="faixa-titulo" id="t-tes-telas">O que você quer ver</h2><div class="indicadores tes-atalhos">
${atalho("caixa-fisico", "Caixa Físico", "Fechamento do PDV por dia, sangrias e fundo fixo.")}
${atalho("caixa-fisico?visao=lista", "Envelopes e Cofre", "Envelopes declarados e conferidos, cofre, depósitos e pagamentos em espécie.")}
${atalho("caixa-e-bancos", "Extratos Bancários", "Saldos por conta, movimentações do extrato e vínculos.")}
${atalho("conciliacao-bancaria", "Conciliação Bancária", "Extrato oficial × o que está registrado no sistema.")}
${atalho("fluxo-de-caixa", "Fluxo de Caixa", "Realizado e previsto por dia, semana ou mês.")}
${atalho("contas-entre-empresas", "Contas entre Empresas", "Pagamentos feitos por uma empresa do grupo pela outra.")}
${atalho("contas-a-pagar", "Contas a Pagar", "Vencimentos, baixas e comprovantes.")}
${atalho("contas-a-receber", "Contas a Receber", "Repasses e recebíveis por operadora e canal.")}
</div></section>`;
}
