// Telas do Financeiro v2 como funções PURAS (dados do motor → HTML escapado). Nenhuma fórmula financeira aqui:
// valores, subtotais, percentuais e situações chegam prontos do backend e só são apresentados.
import { CLASSIFICACOES, LINHAS_DRE, competencia, dataBR, descricaoLegivel, esc, moeda, nomeCanal, percentual, situacao } from "./formatar.js";
import { cardsFinanceirosDaVisaoGeral, situacaoDoDinheiro } from "./telasTesouraria.js";
import { centralDeAtencao, coberturaDasImportacoes, painelIntegridade, resumoExecutivo, seloEstadoDre } from "./telasEvolucao.js";
import { deducoesDosCanais } from "./telasDeducoes.js";

const selo = (codigo) => { const s = situacao(codigo); return `<span class="selo selo--${s.classe}" title="${esc(s.explicacao)}">${esc(s.rotulo)}</span>`; };
const valorClasse = (c) => (c === null || c === undefined ? "valor valor--desconhecido" : c < 0 ? "valor valor--negativo" : "valor");
const valor = (c) => `<span class="${valorClasse(c)}">${esc(moeda(c))}</span>`;
const explicar = (titulo, texto) => `<details class="explica"><summary aria-label="Como este valor é calculado: ${esc(titulo)}"><span aria-hidden="true">i</span></summary><p>${esc(texto)}</p></details>`;
const botaoComposicao = (codigo) => `<button type="button" class="botao-link" data-composicao="${esc(codigo)}">Ver composição completa</button>`;
/** Chave da pendência na Central de Conferências (o mesmo fato), quando o registro é conhecido; senão, sem ligação. */
const chaveNaCentral = (p) => (p.lancamentoId ? `LANCAMENTO:${p.lancamentoId}` : p.movimentacaoId ? `MOVIMENTACAO:${p.movimentacaoId}` : p.propostaId ? `PROPOSTA:${p.propostaId}` : p.tipo === "SOBREPOSICAO_AGREGADO_PEDIDOS" && p.data ? `DIA:${p.data}` : null);
const revisarNaCentral = (p) => { const k = chaveNaCentral(p); return k ? ` <a class="botao-link" href="#/conferencias?revisar=${esc(k)}">Revisar</a>` : ""; };
const pendenciasCurtas = (lista = [], max = 3) => (lista.length ? `<ul class="pendencias">${lista.slice(0, max).map((p) => `<li>${esc(p.mensagem)}${p.valorCentavos !== undefined && p.valorCentavos !== null ? ` <strong>${esc(moeda(p.valorCentavos))}</strong>` : ""}${revisarNaCentral(p)}</li>`).join("")}${lista.length > max ? `<li>e mais ${lista.length - max} pendência(s).</li>` : ""}</ul>` : "");

// ------------------------------------------------------------------------------------------- estados
/**
 * Estados da área de conteúdo. Todos dizem o que houve e o que fazer; nenhum deixa a pessoa sem saída.
 * `acoes`: botões/links ({rotulo, href | tentar, primario}); `compacto`: esqueleto curto (painel lateral).
 */
export function estado(tipo, mensagem = "", { titulo = null, acoes = [], compacto = false } = {}) {
  const t = {
    carregando: ["Carregando dados da competência…", "carregando"], erro: ["Não foi possível carregar.", "erro"], negado: ["Acesso negado ao Crescer Com Delivery Financeiro nesta unidade.", "erro"],
    "sem-sessao": ["Sessão ausente ou expirada. Entre novamente para ver o financeiro.", "erro"], vazio: ["Sem dados para esta competência.", "info"],
    rede: ["Sem conexão com o servidor.", "erro"], "sem-contexto": ["Escolha a unidade para continuar.", "erro"],
  }[tipo] ?? ["", "info"];
  const esqueleto = compacto
    ? '<div class="esqueleto"></div><div class="esqueleto"></div>'
    : '<div class="esqueleto-pagina" aria-hidden="true"><div class="esq-cards"><i></i><i></i><i></i><i></i></div><div class="esq-bloco"></div><div class="esq-bloco esq-bloco--alto"></div></div>';
  const botoes = [...acoes, ...((tipo === "erro" || tipo === "rede") && !acoes.some((a) => a.tentar) ? [{ rotulo: "Tentar novamente", tentar: true }] : [])];
  const html = botoes.map((a) => (a.href
    ? `<a class="botao${a.primario ? " botao--primario" : ""}" href="${esc(a.href)}">${esc(a.rotulo)}</a>`
    : `<button type="button" class="botao${a.primario ? " botao--primario" : ""}" data-tentar-novamente>${esc(a.rotulo)}</button>`)).join("");
  return `<div class="estado estado--${t[1]}" role="${tipo === "carregando" ? "status" : "alert"}" ${tipo === "carregando" ? 'aria-busy="true"' : ""}><p>${esc(titulo ?? t[0])}</p>${mensagem ? `<p class="estado-detalhe">${esc(mensagem)}</p>` : ""}${html ? `<p class="estado-acoes">${html}</p>` : ""}${tipo === "carregando" ? esqueleto : ""}</div>`;
}

// ------------------------------------------------------------------------------------------- completude (auditoria 03/12)
/** Dados incompletos do mês (do servidor: `completude`). Diz o que falta e se CMV/margem são confiáveis; nada é estimado. */
export function bannerCompletude(c) {
  if (!c || !c.lacunas?.length) return "";
  return `<section class="aviso aviso--alerta completude" role="note" aria-labelledby="t-completude" data-completude="${esc(c.situacao)}">
<h2 id="t-completude">Dados incompletos neste mês</h2>
<ul class="lista-simples">${c.lacunas.map((l) => `<li>${esc(l.mensagem)}</li>`).join("")}</ul>
<p class="nota">${c.cmvConfiavel ? "" : "CMV não confiável enquanto o mês não estiver completo. "}${c.margemConfiavel ? "" : "Margens e resultado podem estar distorcidos: os números refletem só o que foi lançado. "}<a class="botao-link" href="#/conferencias">Abrir Importações e Conferências</a></p>
</section>`;
}

/** CSV (separador ;, vírgula decimal) da DRE: linhas e categorias de 1º nível, com % do bruto e situação. Só dados prontos do servidor. */
export function csvDaDre(r) {
  const cel = (t) => `"${String(t ?? "").replace(/"/g, '""')}"`;
  const num = (c) => { if (c === null || c === undefined) return ""; const d = String(Math.abs(c)).padStart(3, "0"); return `${c < 0 ? "-" : ""}${d.slice(0, -2)},${d.slice(-2)}`; };
  const pct = (p) => (p === null || p === undefined ? "" : String(p).replace(".", ","));
  const linhas = [["Linha", "Item", "Valor (R$)", "% do faturamento bruto", "Situação"].map(cel).join(";")];
  for (const l of r.dre.linhas) {
    linhas.push([l.nome, "", num(l.valorCentavos), pct(l.percentualDoBruto), situacao(l.situacao).rotulo].map(cel).join(";"));
    for (const c of l.componentes ?? []) linhas.push([l.nome, descricaoLegivel(c.nome), num(c.valorCentavos), pct(c.percentualDoBruto), ""].map(cel).join(";"));
  }
  return `\uFEFF${linhas.join("\r\n")}`;
}
const ESTADO_DA_COMPETENCIA = Object.freeze({ ABERTA: "Competência aberta", FECHAMENTO_PRELIMINAR: "Fechamento preliminar", FECHAMENTO_COM_PENDENCIAS: "Fechamento com pendências documentadas", FECHAMENTO_HOMOLOGADO: "Competência homologada" });

// ------------------------------------------------------------------------------------------- visão geral
/** Fase 08: origem de cada canal na Visão Geral e onde consultar a composição (SAIPOS até os lançamentos; plataformas pela fonte oficial). */
const ORIGEM_CANAL = Object.freeze({ BALCAO: "Presencial — SAIPOS", ANOTA_AI: "Anota Aí — SAIPOS", IFOOD: "iFood — fonte oficial", NOVENTA_E_NOVE_FOOD: "99Food — fonte oficial" });
const COMPOSICAO_CANAL = Object.freeze({ BALCAO: "#/saipos", ANOTA_AI: "#/saipos", IFOOD: "#/ifood", NOVENTA_E_NOVE_FOOD: "#/noventa-e-nove-food" });
/**
 * Canais que a unidade usa, derivados das FONTES DE FATURAMENTO configuradas no servidor (nunca do nome da unidade).
 * `fontes` = { sistemaDeLoja: "SAIPOS"|"SWF", plataformas: [...] }; null = ainda desconhecidas (não filtra nada).
 */
export function canalNaUnidade(canal, fontes) {
  if (!fontes) return true;
  if (canal === "ANOTA_AI") return fontes.sistemaDeLoja === "SAIPOS";
  if (canal === "IFOOD" || canal === "NOVENTA_E_NOVE_FOOD") return (fontes.plataformas ?? []).includes(canal);
  return true;
}
const rotuloCanal = (c, fontes = null) => (c === "BALCAO" && fontes?.sistemaDeLoja === "SWF" ? "SWF — Presencial / Balcão" : ORIGEM_CANAL[c] ?? nomeCanal(c));
const composicaoDoCanal = (c, fontes = null) => (c === "BALCAO" && fontes?.sistemaDeLoja === "SWF" ? "#/swf" : COMPOSICAO_CANAL[c]);
export function visaoGeral(vg, { unidadeNome = "", fontes = null } = {}) {
  const fb = vg.faturamentoBruto;
  const liq = vg.faturamentoLiquidoGerencial;
  const res = vg.resultadoGerencial;
  // Só os canais da unidade. Canal fora das fontes só aparece se TIVER valor ou registro (nenhum dinheiro some da tela).
  const canais = fb.porCanal.filter((c) => (c.canal !== "NAO_IDENTIFICADO" || (c.valorCentavos ?? 0) !== 0) && (canalNaUnidade(c.canal, fontes) || (c.valorCentavos ?? 0) !== 0 || (c.registros ?? []).length > 0));
  const zeroConfirmado = fb.valorCentavos === 0 && fb.situacao === "CONFIRMADO";
  const grupos = Object.fromEntries((vg.cadaCem?.grupos ?? []).map((g) => [g.codigo, g]));
  const rec = liq.reconciliacaoComDre;
  const rl = vg.receitaLiquidaComercial ?? null;
  const deducoes = vg.deducoesComerciaisCentavos ?? null;
  const custosEDespesas = vg.custosEDespesasCentavos ?? null;
  // Barra de participação por canal: os pesos são os percentuais que o motor já entregou (só largura visual).
  const comPeso = canais.filter((c) => (c.percentualDoBruto ?? 0) > 0);
  const alertas = [...(fb.pendencias ?? []), ...(res.pendencias ?? [])].filter((p, i, a) => a.findIndex((x) => x.mensagem === p.mensagem) === i);
  const revisar = vg.integridade?.contagem?.REVISAR ?? 0;
  return `
<header class="cabecalho"><div><h1>Visão Geral</h1><p class="subtitulo">${esc(competencia(vg.competencia))} · ${esc(unidadeNome)}</p></div><div class="cabecalho-selos">${seloEstadoDre(vg.integridade)}${vg.fechamento ? `<span class="selo selo--${vg.fechamento.estado === "FECHAMENTO_HOMOLOGADO" ? "ok" : vg.fechamento.estado === "ABERTA" ? "info" : "alerta"}" data-estado-competencia="${esc(vg.fechamento.estado)}">${esc(ESTADO_DA_COMPETENCIA[vg.fechamento.estado] ?? vg.fechamento.estado)}</span>` : ""}</div></header>
<nav class="ancoras" aria-label="Seções da Visão Geral"><a href="#vg-desempenho" data-ancora>Desempenho econômico</a><a href="#vg-financeiro" data-ancora>Situação financeira</a><a href="#vg-integridade" data-ancora>Integridade dos dados${revisar ? ` <span class="contador">${revisar}</span>` : ""}</a></nav>
${vg.integridade ? "" : bannerCompletude(vg.completude)}
<section class="dimensao" id="vg-desempenho" aria-labelledby="t-dim-desempenho"><div class="dimensao-cabeca"><h2 id="t-dim-desempenho">Desempenho econômico</h2><p class="nota">Pela competência, das mesmas linhas da DRE. ${vg.integridade?.estado === "HOMOLOGADA" ? "Competência homologada." : "Enquanto a competência não for homologada, os números são provisórios."}</p></div>
${resumoExecutivo(vg.resumo ?? null)}
<div class="dimensao-grade">
<div class="card card--receitas">
<section class="bloco bloco--bruto" id="card-faturamento-bruto" aria-labelledby="t-fb" data-ordem="1">
  <div class="card-topo"><h2 id="t-fb">Faturamento Bruto Próprio</h2>${selo(fb.situacao)}${explicar("Faturamento Bruto Próprio", "Soma das vendas pelo valor bruto próprio (produtos, acréscimos e serviços da loja), antes de descontos. Não é saldo bancário, depósito, total Stone nem soma de formas de pagamento.")}</div>
  <p class="numero-principal">${valor(fb.valorCentavos)}${zeroConfirmado ? '<span class="nota-zero">zero confirmado</span>' : ""}</p>
  ${comPeso.length ? `<div class="barra barra--canais" role="img" aria-label="Participação por canal: ${esc(comPeso.map((c) => `${nomeCanal(c.canal)} ${percentual(c.percentualDoBruto)}`).join(", "))}">${comPeso.map((c) => `<span class="segmento segmento--canal-${esc(classeCanal(c.canal))}" data-peso="${c.percentualDoBruto}" title="${esc(`${nomeCanal(c.canal)}: ${percentual(c.percentualDoBruto)}`)}"></span>`).join("")}</div>` : ""}
  <ul class="canais" aria-label="Faturamento bruto por canal">${canais.map((c) => { const semDados = !(c.registros ?? []).length; return `<li class="canal${c.comprovado && !semDados ? "" : " canal--sem"}"><span class="canal-nome"><span class="ponto segmento--canal-${esc(classeCanal(c.canal))}" aria-hidden="true"></span>${esc(rotuloCanal(c.canal, fontes))}</span>${semDados ? '<span class="valor valor--desconhecido">Sem dados</span>' : valor(c.valorCentavos)}<span class="canal-pct">${semDados ? "" : esc(percentual(c.percentualDoBruto))}</span>${semDados ? `<small>${c.canal === "IFOOD" || c.canal === "NOVENTA_E_NOVE_FOOD" ? "Sem relatório oficial da plataforma nesta competência (não é zero)." : "Sem vendas registradas nesta competência (não é zero confirmado)."}</small>` : c.comprovado ? "" : `<small>${esc(c.observacao ?? "Canal não comprovado.")}</small>`}${composicaoDoCanal(c.canal, fontes) ? `<a class="botao-link" href="${composicaoDoCanal(c.canal, fontes)}">Ver composição<span class="sr"> — ${esc(rotuloCanal(c.canal, fontes))}</span></a>` : ""}${!semDados ? `<a class="botao-link" href="#/vendas-e-recebimentos?aba=vendas&amp;canal=${esc(c.canal)}">Ver vendas<span class="sr"> — ${esc(nomeCanal(c.canal))}</span></a>` : ""}</li>`; }).join("")}</ul>
  ${pendenciasCurtas(fb.pendencias)}
  <div class="bloco-acoes">${botaoComposicao("FATURAMENTO_BRUTO_PROPRIO")}</div>
</section>
<section class="bloco bloco--liquido" id="card-faturamento-liquido" aria-labelledby="t-fl" data-ordem="2">
  <div class="card-topo"><h2 id="t-fl">Receita Líquida Gerencial</h2>${selo(rl?.situacao)}${explicar("Receita Líquida Gerencial", "Receita bruta − deduções dos canais (descontos e promoções custeados pela loja, cancelamentos, comissões, taxas, mensalidades e anúncios das plataformas). É o faturamento disponível antes do CMV e das despesas da operação. Não é a receita líquida contábil, nem lucro, nem depósito bancário.")}</div>
  <p class="numero-principal numero-principal--medio">${valor(rl ? rl.valorCentavos : null)}<span class="no-pct">${esc(percentual(rl?.percentualDoBruto))}</span></p>
  <p class="nota">Deduções dos canais: ${esc(moeda(deducoes))}.</p>
  ${vg.deducoesDosCanais ? `<ul class="mini">${vg.deducoesDosCanais.porGrupo.map((g) => `<li>${esc(g.nome)}: ${esc(moeda(g.valorCentavos))} (${esc(percentual(g.percentualDoBruto))})</li>`).join("")}</ul>` : ""}
  <p class="aviso aviso--discreto">Receita líquida gerencial não é o valor depositado no banco nem o lucro.</p>
</section>
<section class="bloco" id="card-custos-despesas" aria-labelledby="t-cd" data-ordem="3">
  <div class="card-topo"><h2 id="t-cd">Custos e despesas</h2>${explicar("Custos e despesas", "Custos operacionais (insumos, embalagens), despesas operacionais (pessoal, aluguel, administrativas, manutenção, royalties, entregadores, entrega sob demanda), resultado financeiro e demais efeitos, pela competência. Os custos das plataformas de venda já estão nas deduções.")}</div>
  <p class="numero-principal numero-principal--medio">${valor(custosEDespesas)}</p>
</section>
<section class="bloco" id="card-resultado" aria-labelledby="t-rg" data-ordem="4">
  <div class="card-topo"><h2 id="t-rg">Resultado Gerencial</h2>${selo(res.situacao)}${explicar("Resultado Gerencial", "Receita líquida gerencial − custos e despesas. Sem ajuste de estoque; não é lucro contábil auditado. Enquanto a competência não estiver homologada, é preliminar.")}</div>
  <p class="numero-principal numero-principal--medio">${valor(res.valorCentavos)}</p>
  ${vg.fechamento?.estado !== "FECHAMENTO_HOMOLOGADO" ? '<p class="aviso aviso--discreto">Preliminar: a competência não está homologada.</p>' : ""}
</section>
<section class="bloco bloco--canais-contribuicao" aria-labelledby="t-cc" data-ordem="5">
  <div class="card-topo"><h2 id="t-cc">Contribuição por canal</h2>${explicar("Contribuição por canal", "Por canal: bruto − deduções do canal (descontos, comissões, taxas, mensalidades e anúncios da plataforma) − demais despesas comprovadamente do canal (ex.: entrega sob demanda). O que não tem canal comprovado fica em \"Não atribuído\" — nada é rateado.")}</div>
  <div class="tabela-rolavel"><table class="tabela tabela--canais tabela--cartoes"><caption class="sr">Contribuição por canal</caption><thead><tr><th scope="col">Canal</th><th scope="col">Bruto</th><th scope="col">Deduções</th><th scope="col">Despesas do canal</th><th scope="col">Contribuição</th></tr></thead><tbody>
  ${liq.porCanal.filter((c) => c.registros.length).map((c) => `<tr><th scope="row"><span class="ponto segmento--canal-${esc(classeCanal(c.canal))}" aria-hidden="true"></span>${esc(nomeCanal(c.canal))}</th><td data-rotulo="Bruto"><span class="cel">${valor(c.brutoCentavos)}</span></td><td data-rotulo="Deduções"><span class="cel">${valor(c.deducoesGerenciaisCentavos ?? c.deducoesCentavos)}</span></td><td data-rotulo="Despesas do canal"><span class="cel">${valor(c.outrasDespesasDoCanalCentavos ?? c.despesasAtribuidasCentavos)}${c.deducoesGerenciaisCentavos === undefined && Object.keys(c.despesasPorClassificacao).length ? `<ul class="mini">${Object.entries(c.despesasPorClassificacao).map(([k, v]) => `<li>${esc(CLASSIFICACOES[k] ?? k)}: ${esc(moeda(v))}</li>`).join("")}</ul>` : ""}</span></td><td class="coluna-destaque" data-rotulo="Contribuição"><span class="cel">${valor(c.liquidoGerencialCentavos)}${c.outrasReceitasDoCanalCentavos ? `<span class="nota">inclui ${esc(moeda(c.outrasReceitasDoCanalCentavos))} de outros efeitos do canal (ressarcimentos)</span>` : ""}</span></td></tr>`).join("")}
  ${rec && rec.somaNaoAtribuidosCentavos ? `<tr class="linha--nao-atribuido"><th scope="row">Não atribuído a canal</th><td data-rotulo="Bruto"><span class="cel">—</span></td><td colspan="2" data-rotulo="Composição"><span class="cel"><ul class="mini">${Object.entries(rec.naoAtribuidos).map(([k, x]) => `<li>${esc(CLASSIFICACOES[k] ?? LINHAS_DRE[k] ?? k)}: ${esc(moeda(x.valorCentavos))}</li>`).join("")}</ul></span></td><td class="coluna-destaque" data-rotulo="Contribuição"><span class="cel">${valor(rec.somaNaoAtribuidosCentavos)}</span></td></tr>` : ""}
  </tbody></table></div>
  ${rec ? `<p class="reconciliacao ${rec.reconcilia ? "" : "reconciliacao--limite"}">Canais ${esc(moeda(rec.somaDosCanaisCentavos))} + não atribuído ${esc(moeda(rec.somaNaoAtribuidosCentavos))} = ${esc(moeda(rec.totalReconciliadoCentavos))} · Resultado Gerencial ${esc(moeda(rec.resultadoDaDreCentavos))} ${rec.reconcilia ? "✓ reconciliado" : "— a DRE prevalece"}</p>` : ""}
  <div class="bloco-acoes">${botaoComposicao("FATURAMENTO_LIQUIDO_GERENCIAL")}</div>
</section>
</div>
<section class="card card--fd" aria-labelledby="t-fd" data-faturamento-diario aria-live="polite"><div class="card-topo"><h2 id="t-fd">Faturamento do dia</h2></div><p class="nota">Carregando o faturamento diário…</p></section>
<section class="card card--fd-cal" aria-labelledby="t-fd-cal" data-faturamento-diario-cal></section>
<section class="card card--evolucao" aria-labelledby="t-evolucao"><div class="card-topo"><h2 id="t-evolucao">Evolução e comparativos</h2><a class="botao-link" href="#/dre" data-dre-ir="comparativo">Comparativo completo na DRE</a></div><div data-evolucao-alvo="visao-geral" aria-live="polite"><p class="nota carregando-evolucao">Carregando os meses anteriores…</p></div></section>
</div>
</section>
<section class="dimensao" id="vg-financeiro" aria-labelledby="t-dim-financeiro"><div class="dimensao-cabeca"><h2 id="t-dim-financeiro">Situação financeira</h2><p class="nota">Onde está o dinheiro: confirmado, previsto, declarado e pendente nunca se misturam.</p></div>
${situacaoDoDinheiro(vg.financeiro ?? null, vg.caixaFisico ?? null)}
<section class="grade-secundaria" aria-label="Indicadores secundários">
  <div class="faixa" aria-labelledby="t-resultado"><h2 class="faixa-titulo" id="t-resultado">Resultado da competência</h2><div class="indicadores">
  ${cardSec("Resultado Gerencial", valor(res.valorCentavos), selo(res.situacao), "RESULTADO_GERENCIAL", "Sem ajuste de estoque. Não é lucro contábil auditado.")}
  ${cardSec("Custos operacionais", valor(grupos.CUSTOS_OPERACIONAIS ? grupos.CUSTOS_OPERACIONAIS.valorCentavos : null), "", "CUSTOS_OPERACIONAIS")}
  ${cardSec("Despesas operacionais", valor(grupos.DESPESAS_OPERACIONAIS ? grupos.DESPESAS_OPERACIONAIS.valorCentavos : null), "", "DESPESAS_OPERACIONAIS")}
  </div></div>
  <div class="faixa" aria-labelledby="t-posicao"><h2 class="faixa-titulo" id="t-posicao">Posição financeira</h2><div class="indicadores">
  ${vg.financeiro ? cardsFinanceirosDaVisaoGeral(vg.financeiro) : ["Saldo bancário", "Caixa físico", "Contas a pagar", "Contas a receber", "Fluxo de caixa"].map((t) => `<article class="card card--sec card--indisponivel"><h3>${esc(t)}</h3><p class="valor valor--desconhecido">Indisponível</p><p class="nota">A consulta financeira não respondeu; nenhum valor é estimado.</p></article>`).join("")}
  </div></div>
  <article class="card card--alertas${alertas.length ? "" : " card--alertas-vazio"}"><div class="card-topo"><h2>Alertas de conferência</h2>${alertas.length ? `<span class="contador" aria-label="${alertas.length} alerta(s)">${alertas.length}</span>` : ""}</div>${pendenciasCurtas(alertas, 5) || '<p class="nota">Sem alertas nesta competência.</p>'}<a class="botao-link" href="#/conferencias">Abrir a Central de Conferências</a></article>
</section>
</section>
<section class="dimensao" id="vg-integridade" aria-labelledby="t-dim-integridade"><div class="dimensao-cabeca"><h2 id="t-dim-integridade">Integridade e atualização dos dados</h2><p class="nota">${esc(vg.integridade?.motivoDoEstado ?? "O que falta para os números do mês serem definitivos.")}</p></div>
<div class="dimensao-grade dimensao-grade--metades">
<section class="card" aria-labelledby="t-cobertura"><div class="card-topo"><h3 id="t-cobertura">Cobertura das importações</h3><a class="botao-link" href="#/conferencias">Importações e Conferências</a></div>${coberturaDasImportacoes(vg.integridade)}</section>
<section class="card card--atencao" aria-labelledby="t-atencao"><div class="card-topo"><h3 id="t-atencao">Central de atenção</h3>${revisar ? `<span class="contador" aria-label="${revisar} item(ns) a revisar">${revisar}</span>` : ""}</div>${centralDeAtencao(vg.integridade, alertas)}<a class="botao-link" href="#/dre" data-dre-ir="integridade">Painel de integridade completo</a></section>
</div>
</section>`;
}
const CLASSE_CANAL = { BALCAO: "balcao", IFOOD: "ifood", ANOTA_AI: "anota-ai", NOVENTA_E_NOVE_FOOD: "noventa-e-nove-food", OUTRO: "outro", NAO_IDENTIFICADO: "sem-canal" };
const classeCanal = (c) => CLASSE_CANAL[c] ?? "outro";
function cardSec(titulo, v, s, codigo, nota = "") {
  return `<article class="card card--sec"><h3>${esc(titulo)}</h3><p>${v}</p>${s}${nota ? `<p class="nota">${esc(nota)}</p>` : ""}${codigo ? botaoComposicao(codigo) : ""}</article>`;
}

// ------------------------------------------------------------------------------------------- árvore (composição)
let seqNo = 0;
// Quantidade de entregas da competência (rota /dre), mostrada entre o nome e o valor das linhas de entrega.
let entregasDaDre = null;
const LINHA_DE_ENTREGA = (no) => (["ENTREGADORES_PROPRIOS", "ENTREGAS_TERCEIRIZADAS"].includes(no.referencias?.categoria) ? no.referencias.categoria : no.referencias?.grupo === "ENTREGA_SOB_DEMANDA" ? "ENTREGA_SOB_DEMANDA" : null);
const FONTE_ENTREGAS = Object.freeze({ FOODY: "parser Foody", IFOOD_CONCILIACAO: "Conciliação Financeira do iFood", DESCRICAO_DOS_LANCAMENTOS: "quantidade informada na descrição de cada lançamento", SEMANAS_FECHADAS: "semanas fechadas dos entregadores" });
export function quantidadeDeEntregas(q) {
  if (!q) return "";
  const fonte = FONTE_ENTREGAS[q.fonte] ?? "";
  if (q.situacao === "COM_DADOS") {
    const n = Number(q.quantidade).toLocaleString("pt-BR");
    return `<span class="no-qtd" data-entregas="${esc(String(q.quantidade))}" title="Quantidade de entregas da competência (${esc(fonte)})${q.provisorio ? ". Há dia em aberto ou em revisão: número provisório" : ""}${q.parcial ? `. ${q.semQuantidade} lançamento(s) sem a quantidade de entregas: total parcial` : ""}.">${esc(n)} ${q.quantidade === 1 ? "entrega" : "entregas"}${q.provisorio ? " (provisório)" : ""}${q.parcial ? " (parcial)" : ""}</span>`;
  }
  const t = { SEM_DADOS: ["sem dados de entregas", `Nenhum dado de entregas importado nesta competência${fonte ? ` (${fonte})` : ""}.`], SEM_FONTE: ["quantidade sem fonte", "Não há fonte oficial integrada com a quantidade de entregas desta linha."], INDISPONIVEL: ["quantidade indisponível", `A fonte (${fonte}) não respondeu agora.`] }[q.situacao];
  return t ? `<span class="no-qtd no-qtd--vazia" data-entregas="${esc(q.situacao)}" title="${esc(t[1])}">${esc(t[0])}</span>` : "";
}
function noArvore(no, nivel = 0) {
  const temFilhos = (no.filhos ?? []).length > 0;
  const id = `no-${(seqNo += 1)}`;
  const docs = no.referencias?.documentoIds ?? [];
  const det = no.detalhe ?? null;
  const agregado = no.origem?.tipo === "PROPOSTA" && no.natureza === "RECEITA";
  const extras = [
    no.dataOperacao ? `<span>${esc(dataBR(no.dataOperacao))}</span>` : "",
    no.canal ? `<span>${esc(nomeCanal(no.canal))}</span>` : "",
    no.situacao === "PENDENTE_DE_CLASSIFICACAO" ? '<span class="selo selo--alerta">Classificação provisória</span>' : "",
    agregado ? '<span class="nota">Valor agregado do relatório diário: não há detalhe por pedido.</span>' : "",
    // Ligação com Vendas e Recebimentos: receita de venda (ou do agregado do dia) abre o detalhe da operação.
    no.natureza === "RECEITA" && no.origem?.tipo === "VENDA" ? `<button type="button" class="botao-link" data-detalhe="venda:${esc(no.origem.id)}">Ver venda</button>` : "",
    agregado && no.referencias?.registroId ? `<button type="button" class="botao-link" data-detalhe="venda:${esc(no.referencias.registroId)}">Ver total do dia</button>` : "",
  ].join("");
  const detalhes = [
    det?.obrigacoes ? `<ul class="mini">${det.obrigacoes.map((o) => `<li>${o.fornecedor ? `<strong>${esc(o.fornecedor)}</strong> · ` : ""}Reconhecido ${esc(moeda(o.valorReconhecidoCentavos))} · Pago ${esc(moeda(o.pagoCentavos))}${o.jurosCentavos ? ` (inclui ${esc(moeda(o.jurosCentavos))} de juros/multa, lançados em Juros e tarifas bancárias)` : ""} · Saldo ${esc(moeda(o.saldoCentavos))} · Vencimento ${esc(dataBR(o.vencimento))}</li>`).join("")}</ul>` : "",
    det?.pedidos ? `<p class="mini">Pedidos: ${esc(det.pedidos.join(", "))}${det.taxasRejeitadas?.length ? ` · Taxas rejeitadas: ${esc(det.taxasRejeitadas.join(", "))}` : ""}${det.canceladas?.length ? ` · Canceladas: ${esc(det.canceladas.join(", "))}` : ""}</p>` : "",
    det?.composicao ? `<p class="mini">Produtos ${esc(moeda(det.composicao.itensCentavos))} · Acréscimos ${esc(moeda(det.composicao.acrescimosCentavos))} · Serviços ${esc(moeda(det.composicao.servicosCentavos))}${det.composicao.descontos?.length ? ` · Descontos: ${det.composicao.descontos.map((d) => `${esc(moeda(d.valorCentavos))} (${esc(d.financiador.toLowerCase())})`).join(", ")}` : ""}</p>` : "",
    docs.length ? `<p class="mini docs">${docs.map((d) => `<span class="doc" title="Documento registrado, não acessível nesta versão">Documento ${esc(d.referencia ?? d)} — registrado, não acessível nesta versão</span>`).join(" ")}</p>` : "",
  ].join("");
  const legivel = descricaoLegivel(no.nome);
  const linhaEntrega = LINHA_DE_ENTREGA(no);
  const qtd = linhaEntrega && entregasDaDre ? quantidadeDeEntregas(entregasDaDre.linhas?.[linhaEntrega]) : "";
  const cabeca = `<span class="no-nome"${legivel !== no.nome ? ` title="Original: ${esc(no.nome)}"` : ""}>${esc(legivel)}${qtd}</span>${valor(no.valorCentavos)}<span class="no-pct">${esc(percentual(no.percentualDoBruto))}</span>`;
  return `<li class="no nivel-${Math.min(nivel, 5)}">${temFilhos ? `<button type="button" class="no-alternar" aria-expanded="false" aria-controls="${id}" data-alternar>${cabeca}</button>` : `<div class="no-folha">${cabeca}</div>`}${extras || detalhes ? `<div class="no-extra">${extras}${detalhes}</div>` : ""}${temFilhos ? `<ul id="${id}" class="nos" hidden>${no.filhos.map((f) => noArvore(f, nivel + 1)).join("")}</ul>` : ""}</li>`;
}
export const arvore = (componentes) => `<ul class="nos nos--raiz">${(componentes ?? []).map((n) => noArvore(n)).join("")}</ul>`;

// ------------------------------------------------------------------------------------------- DRE
/** Pendência da 99Food sempre visível na DRE: o resultado preliminar fica separado do repasse informado. */
function pendencia99Food(lista = []) {
  const p = lista.find((x) => x.tipo === "REPASSE_99FOOD_EM_CONFERENCIA");
  if (!p) return "";
  return `<section class="card card--alertas" data-pendencia-99food aria-labelledby="t-99food"><h2 id="t-99food">99Food: resultado gerencial preliminar</h2>
<dl class="ficha ficha--compacta"><dt>Resultado preliminar</dt><dd>${valor(p.resultadoPreliminarCentavos)}</dd><dt>Repasse informado</dt><dd>${valor(p.repasseInformadoCentavos)}</dd><dt>Diferença líquida</dt><dd>${valor(p.valorCentavos)}</dd><dt>Soma absoluta das diferenças</dt><dd>${valor(p.somaAbsolutaCentavos)}</dd><dt>Dias divergentes</dt><dd>${esc(String(p.diasDivergentes))}</dd><dt>Situação</dt><dd>Pendente de conferência</dd></dl>
<p class="nota">A diferença não é receita nem despesa e não gerou lançamento.</p></section>`;
}

/** Abas internas da DRE (troca no próprio navegador, sem nova consulta). */
export const ABAS_DRE = Object.freeze([["demonstrativo", "Demonstrativo"], ["comparativo", "Comparativo mensal"], ["evolucao", "Evolução"], ["integridade", "Integridade"]]);
export function dre(r, { unidadeNome = "", aba = "demonstrativo" } = {}) {
  // 06D: competência homologada cuja apuração atual NÃO reproduz o retrato → valores da versão homologada (sem expansões).
  const usarVersao = r.versaoHomologada && !r.versaoHomologada.reproduz;
  const linhas = usarVersao ? r.versaoHomologada.apuracao.dre.linhas.map((l) => ({ ...l, componentes: [], pendencias: [] })) : r.dre.linhas;
  const L = Object.fromEntries(linhas.map((l) => [l.codigo, l]));
  entregasDaDre = r.entregas ?? null;
  const subtotal = (c) => ["RECEITA_LIQUIDA_COMERCIAL", "RESULTADO_APOS_CUSTOS", "RESULTADO_GERENCIAL"].includes(c);
  const atual = ABAS_DRE.some(([k]) => k === aba) ? aba : "demonstrativo";
  const revisar = r.integridade?.contagem?.REVISAR ?? 0;
  const painel = (k, html) => `<div class="dre-painel" id="dre-painel-${k}" role="tabpanel" aria-labelledby="dre-aba-${k}" data-dre-painel="${k}"${k === atual ? "" : " hidden"}>${html}</div>`;
  return `
<header class="cabecalho"><div><h1>DRE Gerencial</h1><p class="subtitulo">${esc(competencia(r.competencia))} · ${esc(unidadeNome)}</p></div><div class="cabecalho-selos">${seloEstadoDre(r.integridade)}<span class="selo selo--${r.dre.estadoDaCompetencia === "FECHAMENTO_HOMOLOGADO" ? "ok" : "neutro"}">${esc(r.dre.estadoDaCompetencia === "FECHAMENTO_HOMOLOGADO" ? "Competência homologada" : "Competência não homologada")}</span></div></header>
${r.versaoHomologada ? `<p class="${r.versaoHomologada.reproduz ? "nota nota--homologada" : "aviso aviso--alerta"}" data-versao-homologada="${r.versaoHomologada.numero}">Versão homologada nº ${r.versaoHomologada.numero} (${esc(dataBR(r.versaoHomologada.decididoEm))}, metodologia ${esc(r.versaoHomologada.metodologiaVersao)}). ${r.versaoHomologada.reproduz ? "A apuração atual reproduz exatamente esta versão." : "A apuração atual difere da versão homologada: os valores abaixo são os da VERSÃO HOMOLOGADA; a diferença exige revisão formal."}</p>` : ""}
${r.resumo ? resumoExecutivo(usarVersao ? null : r.resumo) : `<section class="resumo" aria-label="Resumo">
  ${["FATURAMENTO_BRUTO_PROPRIO", "RECEITA_LIQUIDA_COMERCIAL", "RESULTADO_GERENCIAL"].map((c) => `<article class="card card--sec"><h3>${esc(L[c].nome.replace(/^\([^)]*\)\s*/, ""))}</h3><p>${valor(L[c].valorCentavos)}</p>${selo(L[c].situacao)}</article>`).join("")}
</section>`}
${r.integridade ? (revisar ? `<p class="faixa-integridade" role="note"><strong>${esc(String(revisar))} item(ns) a revisar</strong> antes de tratar este resultado como definitivo. <button type="button" class="botao-link" data-dre-aba="integridade">Abrir o painel de integridade</button></p>` : "") : bannerCompletude(r.completude)}
<nav class="abas abas--botoes" role="tablist" aria-label="Seções da DRE">${ABAS_DRE.map(([k, t]) => `<button type="button" role="tab" id="dre-aba-${k}" aria-controls="dre-painel-${k}" aria-selected="${k === atual}" data-dre-aba="${k}"${k === atual ? ' aria-current="page"' : ""}>${esc(t)}${k === "integridade" && revisar ? ` <span class="contador">${revisar}</span>` : ""}</button>`).join("")}</nav>
${painel("demonstrativo", `<div class="barra-ferramentas" role="toolbar" aria-label="Ações da DRE"><button type="button" class="botao" data-dre-expandir="1">Expandir tudo</button><button type="button" class="botao" data-dre-expandir="0">Recolher tudo</button><a class="botao" download="dre-${esc(r.competencia)}.csv" href="data:text/csv;charset=utf-8,${encodeURIComponent(csvDaDre({ dre: { linhas } }))}">Exportar CSV</a></div>
${usarVersao ? "" : pendencia99Food(r.pendencias)}
${usarVersao ? "" : deducoesDosCanais(L.DEDUCOES_COMERCIAIS?.composicaoGerencial ?? null)}
${barraCadaCem(r.cadaCem)}
<section class="card card--dre" aria-labelledby="t-dre"><div class="card-topo"><h2 id="t-dre">Demonstrativo</h2><p class="nota">Valor e análise vertical (% do faturamento bruto). Abra uma linha para ver os grupos, as categorias e cada lançamento.</p></div>
  <div class="dre-colunas" aria-hidden="true"><span>Linha</span><span>Valor</span><span>% do bruto</span><span>Situação</span></div>
  <ol class="dre">${linhas.map((l) => `<li class="dre-linha${subtotal(l.codigo) ? " dre-linha--subtotal" : ""}${l.codigo === "RESULTADO_GERENCIAL" ? " dre-linha--resultado" : ""}" data-codigo="${esc(l.codigo)}">
    ${l.componentes.length ? `<button type="button" class="no-alternar" aria-expanded="false" aria-controls="dre-${esc(l.codigo)}" data-alternar>` : '<div class="no-folha">'}
      <span class="no-nome">${esc(l.nome)}</span>${valor(l.valorCentavos)}<span class="no-pct">${esc(percentual(l.percentualDoBruto))}</span>${selo(l.situacao)}
    ${l.componentes.length ? "</button>" : "</div>"}
    ${l.componentes.length ? `<div id="dre-${esc(l.codigo)}" hidden>${arvore(l.componentes)}${botaoComposicao(l.codigo)}</div>` : ""}
    ${l.pendencias?.length ? pendenciasCurtas(l.pendencias, 2) : ""}
    ${l.codigo === "FATURAMENTO_BRUTO_PROPRIO" ? '<a class="botao-link" href="#/vendas-e-recebimentos?aba=vendas">Ver vendas da competência</a>' : l.codigo === "DEDUCOES_COMERCIAIS" ? '<a class="botao-link" href="#/vendas-e-recebimentos?aba=taxas">Ver descontos e taxas</a>' : ""}
  </li>`).join("")}</ol>
  <p class="rodape-dre">${esc(L.RESULTADO_GERENCIAL.observacao ?? "")} Metodologia ${esc(r.dre.metodologia.nome)} (${esc(r.dre.metodologia.versao)}) · apuração ${esc((r.impressao ?? "").slice(0, 12))}</p>
  ${r.dre.foraDoResultado?.patrimoniais?.length ? `<p class="nota">Fora do resultado (patrimonial): ${r.dre.foraDoResultado.patrimoniais.map((p) => esc(moeda(p.valorCentavos))).join(", ")}.</p>` : ""}
  ${r.dre.foraDoResultado?.aClassificar?.length ? `<p class="aviso aviso--alerta">Fora do resultado até classificar (natureza não comprovada): ${r.dre.foraDoResultado.aClassificar.map((p) => `${esc(p.descricao ?? "despesa")} ${esc(moeda(p.valorCentavos))}`).join(", ")}. Não é presumida despesa.</p>` : ""}
</section>`)}
${painel("comparativo", `<section class="card" aria-labelledby="t-comparativo"><div class="card-topo"><h2 id="t-comparativo">Comparativo mensal</h2><p class="nota">Últimos 6 meses pela mesma apuração: análise vertical e horizontal.</p></div><div data-evolucao-alvo="comparativo" aria-live="polite"><p class="nota carregando-evolucao">Carregando os meses anteriores…</p></div></section>`)}
${painel("evolucao", `<section class="card" aria-labelledby="t-evolucao-dre"><div class="card-topo"><h2 id="t-evolucao-dre">Evolução mensal</h2></div><div data-evolucao-alvo="grafico" aria-live="polite"><p class="nota carregando-evolucao">Carregando os meses anteriores…</p></div></section>`)}
${painel("integridade", `<div class="card">${painelIntegridade(r.integridade ?? null)}</div>`)}`;
}

const NOMES_GRUPO = { DEDUCOES_COMERCIAIS: "Deduções dos canais e meios de pagamento", CUSTOS_OPERACIONAIS: "Custos", DESPESAS_OPERACIONAIS: "Despesas", RESULTADO_FINANCEIRO: "Financeiro", DEMAIS_EFEITOS_GERENCIAIS: "Demais efeitos", RESULTADO_GERENCIAL: "Resultado" };
export function barraCadaCem(cc) {
  if (!cc || cc.limitacao) return `<section class="card barra-cem" aria-label="Para onde vai cada R$ 100"><h2>Para onde vai cada R$ 100 faturados?</h2><p class="nota">${esc(cc?.limitacao ?? "Sem faturamento calculável.")}</p></section>`;
  const positivos = cc.grupos.filter((g) => g.centesimosDePonto > 0);
  return `<section class="card barra-cem" aria-label="Para onde vai cada R$ 100">
  <h2>Para onde vai cada R$ 100 faturados?</h2>
  <div class="barra" role="img" aria-label="${esc(positivos.map((g) => `${NOMES_GRUPO[g.codigo]} ${percentual(g.centesimosDePonto)}`).join(", "))}">${positivos.map((g) => `<span class="segmento segmento--${esc(g.codigo.toLowerCase())}" data-peso="${g.centesimosDePonto}" title="${esc(`${NOMES_GRUPO[g.codigo]}: ${percentual(g.centesimosDePonto)}`)}"></span>`).join("")}</div>
  ${cc.prejuizo ? '<p class="aviso aviso--erro">Prejuízo: os componentes consomem mais que o faturamento; o resultado aparece como parte negativa.</p>' : ""}
  <ul class="legenda">${cc.grupos.map((g) => `<li${g.codigo === "RESULTADO_GERENCIAL" ? ' class="legenda-resultado"' : ""}><span class="ponto segmento--${esc(g.codigo.toLowerCase())}" aria-hidden="true"></span><span class="legenda-nome">${esc(NOMES_GRUPO[g.codigo])}</span><strong class="legenda-pct${g.centesimosDePonto < 0 ? " valor--negativo" : ""}">${esc(percentual(g.centesimosDePonto))}</strong><span class="legenda-valor">${esc(moeda(g.valorCentavos))}</span>${g.acimaDeCem ? '<span class="selo selo--alerta">acima de 100%</span>' : ""}</li>`).join("")}</ul>
  <details class="tecnico"><summary>Como os percentuais são arredondados</summary><p class="nota">${esc(cc.regra)}</p><ul class="mini">${cc.grupos.map((g) => `<li>${esc(NOMES_GRUPO[g.codigo])}: ajuste de arredondamento ${esc(String(g.diferencaDeArredondamentoMilionesimos ?? 0))} milionésimos de ponto</li>`).join("")}</ul></details>
</section>`;
}

// ------------------------------------------------------------------------------------------- composição completa
export function composicao(ind, { unidadeNome = "" } = {}) {
  return `<div class="painel-cabeca"><h2 id="painel-titulo">${esc(ind.nome)}</h2><button type="button" class="botao-fechar" data-fechar-painel aria-label="Fechar composição">×</button></div>
  <dl class="ficha">
    <dt>Valor</dt><dd>${valor(ind.valorCentavos)} ${selo(ind.situacao)}</dd>
    <dt>Fórmula</dt><dd>${esc(ind.formula)}</dd>
    <dt>Competência</dt><dd>${esc(competencia(ind.competencia))}</dd>
    <dt>Unidade</dt><dd>${esc(unidadeNome)}</dd>
    <dt>Metodologia</dt><dd>${esc(ind.metodologia?.nome)} (${esc(ind.metodologia?.versao)})</dd>
    <dt>Apurado em</dt><dd>${esc(dataBR(ind.apuradoEm))}</dd>
  </dl>
  ${ind.pendencias?.length ? `<h3>Pendências</h3>${pendenciasCurtas(ind.pendencias, 20)}` : ""}
  <h3>Composição</h3>
  ${ind.componentes?.length ? arvore(ind.componentes) : ind.porCanal ? `<ul class="nos">${ind.porCanal.filter((c) => (c.registros ?? []).length).map((c) => `<li class="no"><div class="no-folha"><span class="no-nome">${esc(nomeCanal(c.canal))}</span>${valor(c.liquidoGerencialCentavos ?? c.valorCentavos)}</div></li>`).join("")}</ul>` : '<p class="nota">Sem componentes registrados nesta competência.</p>'}`;
}
