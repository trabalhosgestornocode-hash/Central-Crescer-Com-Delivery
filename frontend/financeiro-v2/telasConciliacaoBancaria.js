// 04/12/2026 — Central de Conciliação Bancária (Caixa e Bancos → Conciliação bancária). Funções PURAS: dados → HTML escapado.
// Nenhuma conta aqui: saldos, situações, classes e diferenças chegam prontos do backend. A tela separa sempre:
// registro bancário (a linha existe na conta) · conciliação (é o mesmo dinheiro de um pagamento) · classificação gerencial · DRE.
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
const acao = ({ url, campos, aviso, rotulo, classe = "" }) => `<form class="acao acao--embutida cb-acao ${classe}" data-acao="${esc(url)}" data-recarregar="lista">${campos}
<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> ${esc(aviso)}</label>
<button type="submit" class="botao botao--primario">${esc(rotulo)}</button><p class="resultado-acao" role="status" aria-live="polite"></p></form>`;
const oculto = (nome, v) => `<input type="hidden" name="${esc(nome)}" value="${esc(v)}">`;
const pode = (ctx, p) => (ctx?.permissoes ?? []).includes(`financeiro_v2.${p}`);

function filtros(d) {
  const f = d.filtros ?? {};
  const situacoes = [["", "Todas as situações"], ["PENDENTE_VINCULO", "Pagamento existente a conferir"], ["PENDENTE_REGISTRO", "A registrar"], ["REGISTRADA", "Registradas sem conciliação"], ["CONCILIADAS", "Conciliadas"], ["SEM_CLASSIFICACAO", "Sem classificação"]];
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
  <button type="submit" class="botao">Aplicar</button>
</form>`;
}

function saldos(s) {
  if (!s) return "";
  const dif = s.diferencaCentavos;
  return `<section class="cb-saldos" aria-label="Saldos da conta no período">
  <div class="cb-saldo"><span class="cb-saldo__rotulo">Saldo inicial do extrato</span>${valor(s.inicialOficialCentavos)}<span class="nota">registrado no sistema: ${esc(moeda(s.inicialRegistradoCentavos))}</span></div>
  <div class="cb-saldo"><span class="cb-saldo__rotulo">Saldo final do extrato${s.dataFinalOficial ? ` em ${esc(dataBR(s.dataFinalOficial))}` : ""}</span>${valor(s.finalOficialCentavos)}<span class="nota">o que o banco mostra</span></div>
  <div class="cb-saldo"><span class="cb-saldo__rotulo">Saldo registrado no sistema</span>${valor(s.finalRegistradoCentavos)}<span class="nota">soma das movimentações da conta</span></div>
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

function linhaDaTabela(l) {
  const classificacao = l.classificacao ? esc(l.rotuloClassificacao ?? l.classificacao.codigo) : `<span class="nota">sugestão: ${esc(l.rotuloSugestao ?? l.sugestaoClassificacao)}</span>`;
  return `<tr class="cb-linha cb-linha--${esc(l.situacao.toLowerCase())}">
  <td data-rotulo="Data">${esc(dataBR(l.data))}</td>
  <td data-rotulo="Extrato" class="esquerda cb-hist"><strong>${esc(l.favorecido ?? l.historico)}</strong>${l.favorecido ? `<span class="nota">${esc(l.historico)}</span>` : ""}${l.parDeEstorno ? '<span class="selo selo--neutro">estorno pareado</span>' : ""}${l.divergenciaRegistrada ? '<span class="selo selo--erro">divergência registrada</span>' : ""}</td>
  <td data-rotulo="Valor" class="num">${l.sentido === "SAIDA" ? valor(-l.valorCentavos) : valor(l.valorCentavos)}</td>
  <td class="esquerda" data-rotulo="Situação"><span class="selo selo--${TOM_SITUACAO[l.situacao] ?? "neutro"}">${esc(l.rotuloSituacao)}</span>${l.classe && l.situacao === "PENDENTE_VINCULO" ? ` <span class="selo selo--${TOM_CLASSE[l.classe] ?? "neutro"}">${esc(CLASSE_CURTA[l.classe] ?? l.classe)}</span>` : ""}</td>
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

/** Tela principal. */
export function conciliacaoBancaria(d, ctx = {}) {
  if (!d?.conta) {
    return `<header class="cabecalho"><div><h1>Conciliação bancária</h1><p class="subtitulo">Nenhuma conta bancária cadastrada nesta unidade.</p></div></header>`;
  }
  const linhas = d.linhas ?? [];
  const comprovadas = d.resumo?.porClasse?.COMPROVADA?.quantidade ?? 0;
  return `<header class="cabecalho"><div><h1>Conciliação bancária</h1><p class="subtitulo">${esc(d.conta.nome)} · ${esc(dataBR(d.periodo.inicio))} a ${esc(dataBR(d.periodo.fim))}</p></div>
${comprovadas && pode(ctx, "conciliar") ? `<button type="button" class="botao botao--primario" data-detalhe="cb-lote:${esc(d.conta.id)}|${esc(d.periodo.inicio)}|${esc(d.periodo.fim)}">Conferir lote de comprovadas (${esc(String(comprovadas))})</button>` : ""}</header>
${filtros(d)}
<p class="aviso cb-aviso">${esc(d.aviso ?? "")}</p>
${saldos(d.saldos)}
${resumo(d.resumo)}
<section class="card cb-tabela" aria-labelledby="cb-linhas-t"><h2 id="cb-linhas-t" class="cb-h2">Linhas do extrato <span class="nota">${esc(String(linhas.length))} de ${esc(String(d.totalLinhas ?? linhas.length))}</span></h2>
${linhas.length ? `<div class="tabela-rolavel"><table class="tabela"><thead><tr><th scope="col">Data</th><th scope="col" class="esquerda">Extrato</th><th scope="col" class="num">Valor</th><th scope="col" class="esquerda">Situação</th><th scope="col" class="esquerda">Classificação</th><th scope="col"><span class="visualmente-oculto">Ação</span></th></tr></thead>
<tbody>${linhas.map((l) => linhaDaTabela({ ...l, rotuloSugestao: d.classificacoes?.[l.sugestaoClassificacao], rotuloClassificacao: l.classificacao ? d.classificacoes?.[l.classificacao.codigo] : null })).join("")}</tbody></table></div>` : '<p class="nota vazio-lista">Nenhuma linha com estes filtros.</p>'}
</section>
${semLinha(d)}`;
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
  return `<div class="painel-cabeca"><h2 id="painel-titulo">Linha do extrato</h2><button type="button" class="botao-fechar" data-fechar-painel aria-label="Fechar detalhe">×</button></div>
<p class="cb-situacao"><span class="selo selo--${TOM_SITUACAO[l.situacao] ?? "neutro"}">${esc(l.rotuloSituacao)}</span>${l.rotuloClasse ? ` <span class="selo selo--${TOM_CLASSE[l.classe] ?? "neutro"}">${esc(l.rotuloClasse)}</span>` : ""}${l.evidencias?.length ? ` <span class="nota">Evidências: ${esc(l.evidencias.join(", ").toLowerCase().replaceAll("_", " "))}</span>` : ""}</p>
${l.parDeEstorno ? '<p class="aviso">Esta linha tem um par de pagamento e estorno no mesmo dia: o efeito líquido é zero e nada deve ser reconhecido como despesa.</p>' : ""}
${l.divergenciaRegistrada ? `<p class="aviso aviso--alerta">Divergência registrada: ${esc(l.divergenciaRegistrada.motivo)}${l.divergenciaRegistrada.documentoFaltante ? ` · falta ${esc(l.divergenciaRegistrada.documentoFaltante)}` : ""}</p>` : ""}
<div class="cb-lado-a-lado" role="group" aria-label="Extrato e pagamentos lado a lado">${lado}<span class="par-vinculo__liga" aria-hidden="true">⇄</span><div class="cb-candidatos"><span class="par-vinculo__rotulo">${esc(vinculados)}</span>${candidatos.length ? candidatos.map(cand).join("") : l.movimentacao ? cand(l.movimentacao) : '<p class="nota">Nenhum pagamento registrado corresponde a esta linha.</p>'}</div></div>
${l.acaoSugerida ? `<p class="cb-sugerida"><strong>Ação sugerida:</strong> ${esc(l.acaoSugerida)}</p>` : ""}
${blocoNaLinha(d.despesaCompartilhada, l, ctx)}
${blocos.join("\n")}`;
}

/** Lote das comprovadas: prévia revalidada (o que entra e o que fica fora, e por quê) e a confirmação. */
export function loteDeComprovadas(d, ctx = {}) {
  const itens = d.itens ?? [];
  const aptas = itens.filter((i) => i.apta);
  return `<div class="painel-cabeca"><h2 id="painel-titulo">Lote de correspondências comprovadas</h2><button type="button" class="botao-fechar" data-fechar-painel aria-label="Fechar detalhe">×</button></div>
<p class="nota">Prévia revalidada agora, nada foi gravado. Entram só linhas com favorecido e valor iguais a UM pagamento já registrado. Prováveis, ambíguas, agrupadas e divergentes ficam para a revisão individual.</p>
<p><strong>${esc(String(aptas.length))}</strong> aptas · ${esc(moeda(d.valorAptoCentavos ?? 0))}${itens.length > aptas.length ? ` · ${esc(String(itens.length - aptas.length))} fora do lote` : ""}</p>
<div class="tabela-rolavel"><table class="tabela"><thead><tr><th scope="col">Data</th><th scope="col" class="esquerda">Extrato</th><th scope="col" class="esquerda">Pagamento existente</th><th scope="col" class="num">Valor</th><th scope="col" class="esquerda">No lote</th></tr></thead><tbody>
${itens.map((i) => `<tr><td data-rotulo="Data">${esc(dataBR(i.data))}</td><td class="esquerda" data-rotulo="Extrato">${esc(i.favorecido ?? i.historico)}</td><td class="esquerda" data-rotulo="Pagamento">${i.pagamento ? pagamentoResumo(i.pagamento) : "—"}</td><td data-rotulo="Valor" class="num">${valor(i.valorCentavos)}</td><td class="esquerda" data-rotulo="No lote">${i.apta ? '<span class="selo selo--ok">Entra</span>' : `<span class="selo selo--alerta">Fica fora</span><br><span class="nota">${esc(i.motivo)}</span>`}</td></tr>`).join("")}
</tbody></table></div>
${aptas.length && pode(ctx, "conciliar") ? acao({ url: "/api/fv2/acoes/conciliacao-bancaria/vincular-comprovadas", rotulo: `Vincular ${aptas.length} comprovada(s)`, aviso: "Confirmo: revisei a prévia. O sistema revalida cada linha de novo antes de vincular.",
    campos: `${oculto("conta", d.conta.id)}${oculto("inicio", d.periodo.inicio)}${oculto("fim", d.periodo.fim)}${oculto("propostas", aptas.map((i) => i.propostaId).join(","))}` }) : ""}`;
}
