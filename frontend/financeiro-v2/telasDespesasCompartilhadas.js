// 06/12 — DESPESAS COMPARTILHADAS ENTRE EMPRESAS (Financeiro 3.0, migração 0039). Funções PURAS: dados da consulta → HTML escapado.
// Nenhuma conta é feita aqui: divisão, percentuais observados, residual, pendências e ações chegam prontos do backend.
// Regras que a tela repete para quem usa: cada empresa só tem a SUA parte na DRE; a saída integral não vira despesa de quem pagou;
// antecipação não cria obrigação entre empresas; reembolso posterior fica no Contas entre Empresas; residual fica pendente.
import { dataBR, esc, moeda } from "./formatar.js";

const valor = (c) => `<span class="${c === null || c === undefined ? "valor valor--desconhecido" : c < 0 ? "valor valor--negativo" : "valor"}">${esc(c === null || c === undefined ? "—" : moeda(c))}</span>`;
const td = (rotulo, conteudo, classe = "") => `<td data-rotulo="${esc(rotulo)}"${classe ? ` class="${classe}"` : ""}>${conteudo}</td>`;
const pode = (ctx, p) => (ctx?.permissoes ?? []).includes(`financeiro_v2.${p}`);
const oculto = (nome, v) => `<input type="hidden" name="${esc(nome)}" value="${esc(v ?? "")}">`;
const opcao = (v, rotulo, atual) => `<option value="${esc(v)}"${v === (atual ?? "") ? " selected" : ""}>${esc(rotulo)}</option>`;
const chaveNova = (p) => `${p}-${Date.now().toString(36)}`;
const SITUACAO = { REGISTRADA: ["Registrada", "info"], CONCILIADA_PARCIAL: ["Conciliada com pendência", "alerta"], CONCILIADA: ["Conciliada", "ok"] };
const PENDENCIA = {
  ANTECIPACAO_PENDENTE: "Antecipação da outra empresa ainda não ligada", REEMBOLSO_PENDENTE: "Reembolso ainda não registrado no Contas entre Empresas",
  REEMBOLSO_EM_ABERTO: "Reembolso registrado, aguardando pagamento", RECEBIDO_A_MAIS: "Recebido a mais da outra empresa", DIFERENCA_RESIDUAL: "Diferença residual (sem dono comprovado)",
  PAGAMENTO_MANUAL_DUPLICADO: "Pagamento manual duplica o efeito bancário", PARTE_PROPRIA_EM_ABERTO: "Parte desta empresa em aberto",
};
const DIVISAO = { PERCENTUAL_FIXO: "Percentual fixo", VALOR_FIXO: "Valor fixo", VARIAVEL_POR_COBRANCA: "Variável por cobrança" };
const ACERTO = { CADA_UM_PAGA: "Cada empresa paga a sua parte", ANTECIPACAO: "Uma paga tudo e recebe antes", REEMBOLSO_POSTERIOR: "Uma paga tudo e é reembolsada depois" };
const FORMAS = ["BOLETO", "CONVENIO", "PIX", "TRANSFERENCIA", "DINHEIRO", "CARTAO", "OUTRA"];

const formAcao = ({ url, titulo, campos, aviso, rotulo }) => `<details class="card card--recolhivel"><summary><h3>${esc(titulo)}</h3></summary>
<form class="acao" data-acao="${esc(url)}" data-recarregar="lista">${campos}
<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> ${esc(aviso)}</label>
<button type="submit" class="botao botao--primario">${esc(rotulo)}</button><p class="resultado-acao" role="status" aria-live="polite"></p></form></details>`;

const partes = (c) => `<ul class="mini">${(c.partes ?? []).map((p) => `<li>${p.estaEmpresa ? "<strong>" : ""}${esc(p.nome)}${p.estaEmpresa ? " (esta)</strong>" : ""}: ${valor(p.valorCentavos)} · ${esc(p.percentualObservado)}</li>`).join("")}${c.residualCentavos ? `<li>Residual: ${valor(c.residualCentavos)}</li>` : ""}</ul>`;

/** Explicação (pendências e ações) de UMA cobrança — usada na tela e no detalhe da linha da Central. */
export function explicacao(c) {
  const e = c?.explicacao;
  if (!e) return `<p class="nota">${c?.pagadoraAqui ? "A saída integral do extrato ainda não foi ligada a esta cobrança." : "Esta empresa só concilia a própria parte; a saída integral fica no extrato da empresa pagadora."}</p>`;
  const pend = e.pendencias.length ? `<ul class="mini">${e.pendencias.map((p) => `<li><span class="selo selo--alerta">${esc(PENDENCIA[p.codigo] ?? p.codigo)}</span>${p.empresa ? ` ${esc(p.empresa)}` : ""} · ${valor(p.valorCentavos)}</li>`).join("")}</ul>` : '<p class="nota">Nada pendente.</p>';
  const acoes = e.acoes.length ? `<ol class="mini">${e.acoes.map((a) => `<li>${esc(a.texto)}</li>`).join("")}</ol>` : "";
  return `<dl class="cb-dc">
<dt>Valor integral</dt><dd>${valor(e.valorIntegralCentavos)}</dd><dt>Saída do extrato</dt><dd>${valor(e.saidaCentavos)}</dd>
<dt>Parte desta empresa (DRE)</dt><dd>${valor(e.minhaParte?.valorCentavos ?? 0)}</dd>
<dt>Fora da DRE desta empresa</dt><dd>${valor(e.foraDaDreDestaEmpresaCentavos)} <span class="nota">(partes das outras empresas e residual)</span></dd>
${e.outras.map((o) => `<dt>${esc(o.nome)}</dt><dd>${valor(o.valorCentavos)} · antecipado ${valor(o.antecipadoCentavos)} · reembolso registrado ${valor(o.reembolsoRegistradoCentavos)} · pendente ${valor(o.pendenteCentavos)}</dd>`).join("")}
<dt>Diferença residual</dt><dd>${valor(e.residualCentavos)}</dd></dl>
<h4>Pendências</h4>${pend}${acoes ? `<h4>Ação recomendada</h4>${acoes}` : ""}`;
}

/** Tela #/despesas-compartilhadas da empresa da sessão. */
export function despesasCompartilhadas(r, ctx = {}) {
  const relacoes = r?.relacoes ?? [];
  const cobrancas = r?.cobrancas ?? [];
  const configurar = pode(ctx, "configurar_despesa_compartilhada");
  const registrar = pode(ctx, "registrar_despesa_compartilhada");
  const outraDe = (rel) => (rel?.participantes ?? []).find((p) => !p.estaEmpresa);
  const linhaRel = (rel) => {
    const v = rel.vigente;
    const hist = `<details><summary>${rel.versoes.length} versão(ões)</summary><ul class="mini">${rel.versoes.map((x) => `<li>v${x.versaoRegra} · ${esc(DIVISAO[x.tipoDivisao] ?? x.tipoDivisao)} · ${esc(dataBR(x.vigenciaInicio))} a ${x.vigenciaFim ? esc(dataBR(x.vigenciaFim)) : "sem fim"} · ${esc(x.situacao.toLowerCase())}${(x.evidencias ?? []).length ? ` · evidência: ${esc(x.evidencias.map((e) => e.descricao).join("; "))}` : ""}</li>`).join("")}</ul></details>`;
    return `<tr>${td("Fornecedor", `<strong>${esc(rel.fornecedorNome)}</strong><br><span class="nota">${esc(rel.categoria)}</span>`, "esquerda")}${td("Empresas", rel.participantes.map((p) => `${esc(p.nome)}${p.percentual ? ` ${esc(p.percentual)}` : ""}`).join("<br>"))}${td("Divisão", v ? esc(v.rotuloDivisao) : "—")}${td("Acerto", v ? `${esc(v.rotuloAcerto)}${v.pagadora ? `<br><span class="nota">paga: ${esc(rel.participantes.find((p) => p.unidadeId === v.pagadora.unidadeId)?.nome ?? "—")}</span>` : ""}` : "—")}${td("Vigência", v ? `${esc(dataBR(v.vigenciaInicio))}${v.vigenciaFim ? ` a ${esc(dataBR(v.vigenciaFim))}` : ""}` : "encerrada")}${td("Histórico", hist, "esquerda")}</tr>`;
  };
  const linhaCob = (c) => {
    const [rot, tom] = SITUACAO[c.situacao] ?? [c.situacao, "neutro"];
    return `<tr>${td("Cobrança", `<strong>${esc(c.descricao)}</strong><br><span class="nota">${esc(c.fornecedorNome)} · competência ${esc(c.competencia)} · vence ${esc(dataBR(c.vencimento))}</span>`, "esquerda")}${td("Integral", valor(c.valorIntegralCentavos))}${td("Divisão", partes(c), "esquerda")}${td("Acerto", `${esc(c.rotuloModalidade)}${c.pagadora ? `<br><span class="nota">paga: ${esc(c.partes.find((p) => p.unidadeId === c.pagadora.unidadeId)?.nome ?? "—")}</span>` : ""}`)}${td("Parte desta empresa", `${valor(c.minhaParte.valorCentavos)}<br><span class="nota">${c.minhaParte.situacaoConta ? `conta ${esc(c.minhaParte.situacaoConta.toLowerCase())}` : "sem conta"}</span>`)}${td("Situação", `<span class="selo selo--${tom}">${esc(rot)}</span>`)}${td("Explicação", `<details><summary>Ver</summary>${explicacao(c)}</details>`, "esquerda")}</tr>`;
  };
  const rel0 = relacoes.find((x) => x.situacao === "ATIVA");
  const outra = outraDe(rel0);
  const camposEmpresa = (o) => `<fieldset><legend>Outra empresa participante</legend><p class="nota">Só empresas do grupo que você também administra; a gravação pede o segundo fator e a autorização nas duas empresas. Nenhuma relação é criada com outras empresas.</p>
<label>Nome <input name="nomeOutra" required maxlength="200" value="${esc(o?.nome ?? "")}"></label>
<label>Organização (identificador) <input name="outraOrganizacao" required maxlength="36" value="${esc(o?.organizacaoId ?? "")}"></label>
<label>Unidade (identificador) <input name="outraUnidade" required maxlength="36" value="${esc(o?.unidadeId ?? "")}"></label></fieldset>`;
  const formConfigurar = configurar ? formAcao({ url: "/api/fv2/acoes/despesas-compartilhadas/configurar", titulo: "Configurar despesa compartilhada", rotulo: "Gravar nas duas empresas",
    aviso: "Confirmo a regra nas duas empresas. Percentual ou valor fixo só com evidência; sem ela, use variável por cobrança.",
    campos: `${oculto("chave", chaveNova("dc"))}<label>Esta empresa (nome) <input name="nomeEsta" required maxlength="200" value="${esc(ctx.unidadeNome ?? "")}"></label>${camposEmpresa(null)}
<label>Fornecedor <input name="fornecedorNome" required maxlength="200" placeholder="Como aparece na fatura/extrato"></label><label>Categoria (plano de contas) <input name="categoria" required maxlength="80"></label>
<label>Tipo de divisão <select name="tipoDivisao" required>${Object.entries(DIVISAO).map(([k, t]) => opcao(k, t, "VARIAVEL_POR_COBRANCA")).join("")}</select></label>
<label>% desta empresa (percentual fixo) <input name="percentualEsta" inputmode="decimal" placeholder="75,00"></label><label>% da outra <input name="percentualOutra" inputmode="decimal" placeholder="25,00"></label>
<label>Valor fixo desta (valor fixo) <input name="valorFixoEsta" inputmode="decimal"></label><label>Valor fixo da outra <input name="valorFixoOutra" inputmode="decimal"></label>
<label>Empresa que costuma pagar <select name="pagadora">${opcao("", "Cada uma paga a sua", "")}${opcao("ESTA", "Esta empresa", "")}${opcao("OUTRA", "A outra empresa", "")}</select></label>
<label>Forma de pagamento <select name="formaPagamento" required>${FORMAS.map((f) => opcao(f, f, "BOLETO")).join("")}</select></label>
<label>Acerto entre as empresas <select name="formaAcerto" required>${Object.entries(ACERTO).map(([k, t]) => opcao(k, t, "CADA_UM_PAGA")).join("")}</select></label>
<label>Vigência desde <input type="date" name="vigenciaInicio" required></label><label>Vigência até (opcional) <input type="date" name="vigenciaFim"></label>
<label>Evidência (contrato, acordo, histórico conferido) <input name="evidencia" maxlength="300"></label><label>Observação <input name="observacao" maxlength="500"></label>` }) : "";
  const formCobranca = registrar && rel0 ? formAcao({ url: "/api/fv2/acoes/despesas-compartilhadas/cobranca", titulo: "Registrar cobrança dividida", rotulo: "Registrar nas duas empresas",
    aviso: "Confirmo: cada empresa reconhece só a sua parte; nada é pago, nenhuma obrigação entre empresas é criada.",
    campos: `${oculto("chave", chaveNova("cob"))}<label>Despesa compartilhada <select name="relacao" required>${relacoes.filter((x) => x.situacao === "ATIVA").map((x) => opcao(x.relacaoId, `${x.fornecedorNome} · ${x.vigente?.rotuloDivisao ?? ""}`, rel0.relacaoId)).join("")}</select></label>
${oculto("outraOrganizacao", outra?.organizacaoId)}${oculto("outraUnidade", outra?.unidadeId)}
<label>Descrição <input name="descricao" required maxlength="300"></label><label>Competência <input type="month" name="competencia" required value="${esc(ctx.competencia ?? "")}"></label>
<label>Emissão <input type="date" name="dataEmissao"></label><label>Vencimento <input type="date" name="vencimento" required></label>
<label>Valor integral da cobrança <input name="valorIntegral" required inputmode="decimal"></label>
<label>Parte desta empresa <input name="parteEsta" required inputmode="decimal"></label><label>Parte de ${esc(outra?.nome ?? "outra empresa")} <input name="parteOutra" required inputmode="decimal"></label>
<label>Conta a pagar desta empresa (identificador, se já existe) <input name="contaEsta" maxlength="36"></label><label>Conta a pagar da outra (identificador) <input name="contaOutra" maxlength="36"></label>
<label>Acerto <select name="modalidade">${opcao("", "O da regra", "")}${Object.entries(ACERTO).map(([k, t]) => opcao(k, t, "")).join("")}</select></label>
<label>Quem pagou a cobrança inteira <select name="pagadora">${opcao("", "O da regra", "")}${opcao("ESTA", "Esta empresa", "")}${opcao("OUTRA", "A outra empresa", "")}</select></label>
<label>Evidência da divisão (fatura, recibo, comprovante) <input name="evidencia" maxlength="300"></label><label>Justificativa de divergência da regra <input name="justificativaDivergencia" maxlength="500"></label>` }) : "";
  if (r?.desligada) return `<header class="cabecalho"><div><h1>Despesas compartilhadas</h1></div></header><p class="aviso">Ainda não ativa neste ambiente: depende da migração 0039 e da liberação. Nada foi alterado.</p>`;
  return `<header class="cabecalho"><div><h1>Despesas compartilhadas</h1><p class="subtitulo">${esc(ctx.unidadeNome ?? "")} · cobranças divididas com outra empresa do grupo</p></div></header>
<p class="aviso">Cada empresa reconhece na DRE só a SUA parte. A saída integral paga por uma empresa não é despesa dela inteira: a parte da outra é antecipação recebida ou reembolso (Contas entre Empresas), e a diferença sem dono fica pendente. Nada aqui paga, cria receita ou obrigação automática.</p>
<section class="resumo resumo--status" aria-label="Totais"><div class="resumo-item resumo-item--info"><article class="card card--sec"><h3>Despesa desta empresa</h3><p>${valor(r?.totais?.despesaDestaEmpresaCentavos ?? 0)}</p></article></div>
<div class="resumo-item resumo-item--neutro"><article class="card card--sec"><h3>Valor integral das cobranças</h3><p>${valor(r?.totais?.integralCentavos ?? 0)}</p></article></div>
<div class="resumo-item resumo-item--alerta"><article class="card card--sec"><h3>Residual pendente</h3><p>${valor(r?.totais?.residualPendenteCentavos ?? 0)}</p></article></div></section>
<section class="card" aria-labelledby="t-dc-rel"><h2 id="t-dc-rel">Regras (relações)</h2>${relacoes.length ? `<div class="tabela-rolavel"><table class="tabela tabela--cartoes"><thead><tr><th scope="col">Fornecedor</th><th scope="col">Empresas</th><th scope="col">Divisão</th><th scope="col">Acerto</th><th scope="col">Vigência</th><th scope="col">Histórico</th></tr></thead><tbody>${relacoes.map(linhaRel).join("")}</tbody></table></div>` : '<p class="nota vazio-lista">Nenhuma despesa compartilhada configurada nesta empresa.</p>'}</section>
<section class="card" aria-labelledby="t-dc-cob"><h2 id="t-dc-cob">Cobranças</h2>${cobrancas.length ? `<div class="tabela-rolavel"><table class="tabela tabela--cartoes"><thead><tr><th scope="col">Cobrança</th><th scope="col">Integral</th><th scope="col">Divisão</th><th scope="col">Acerto</th><th scope="col">Parte desta</th><th scope="col">Situação</th><th scope="col">Explicação</th></tr></thead><tbody>${cobrancas.map(linhaCob).join("")}</tbody></table></div>` : '<p class="nota vazio-lista">Nenhuma cobrança compartilhada registrada.</p>'}</section>
${formConfigurar}${formCobranca}`;
}

/** Bloco no DETALHE DA LINHA da Central de Conciliação (PR #313). */
export function blocoNaLinha(dc, linha, ctx = {}) {
  if (!dc) return "";
  if (dc.situacao === "SUGESTAO") {
    return `<section class="cb-dc-bloco" aria-label="Despesa compartilhada"><h3>Despesa compartilhada?</h3><p class="nota">${esc(dc.acao)}</p>
<ul class="mini">${dc.relacoes.map((r) => `<li>${esc(r.fornecedorNome)} · ${esc(DIVISAO[r.tipoDivisao] ?? r.tipoDivisao)} · ${esc(ACERTO[r.formaAcerto] ?? r.formaAcerto)}</li>`).join("")}</ul>
${dc.cobrancasEmAberto.length ? `<p>Cobranças em aberto:</p><ul class="mini">${dc.cobrancasEmAberto.map((c) => `<li>${esc(c.descricao)} · ${esc(c.competencia)} · integral ${valor(c.valorIntegralCentavos)} · parte desta ${valor(c.parteCentavos)}${c.valorCompativel ? ' <span class="selo selo--ok">valor confere</span>' : ""}</li>`).join("")}</ul>
${linha?.movimentacao && pode(ctx, "registrar_despesa_compartilhada") ? `<form class="acao acao--embutida cb-acao" data-acao="/api/fv2/acoes/despesas-compartilhadas/conciliar" data-recarregar="lista">${oculto("movimentacao", linha.movimentacao.id)}
<label>Cobrança <select name="cobranca" required>${dc.cobrancasEmAberto.map((c) => opcao(c.cobrancaId, `${c.descricao} · ${moeda(c.valorIntegralCentavos)}`, dc.cobrancasEmAberto.find((x) => x.valorCompativel)?.cobrancaId ?? "")).join("")}</select></label>
<label>Justificativa <input name="justificativa" required maxlength="500" value="Saída do extrato da cobrança compartilhada"></label>
<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> Confirmo: esta linha paga a cobrança compartilhada; só a parte desta empresa é baixada (a das outras não vira despesa daqui).</label>
<button type="submit" class="botao botao--primario">Conciliar pela cobrança</button><p class="resultado-acao" role="status" aria-live="polite"></p></form>` : ""}` : '<p class="nota">Nenhuma cobrança registrada para esta relação: registre a cobrança em Despesas compartilhadas.</p>'}</section>`;
  }
  const c = dc.cobranca;
  const papel = { SAIDA_INTEGRAL: "saída integral da cobrança", ANTECIPACAO: "antecipação da parte de outra empresa", PARTE_PROPRIA: "pagamento da parte desta empresa" }[dc.papel] ?? dc.papel;
  return `<section class="cb-dc-bloco" aria-label="Despesa compartilhada"><h3>Despesa compartilhada · ${esc(papel)}</h3>
<p>${esc(c.descricao)} · ${esc(c.fornecedorNome)} · competência ${esc(c.competencia)} · ${esc(c.rotuloModalidade)}</p>${partes(c)}${explicacao(c)}</section>`;
}
