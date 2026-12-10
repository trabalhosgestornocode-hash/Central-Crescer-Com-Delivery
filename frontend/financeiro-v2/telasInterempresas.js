// 10/12 — INTEREMPRESAS (Tesouraria → Contas a pagar → Entre empresas). Funções PURAS: dados do servidor → HTML escapado.
// Nenhuma conta é feita aqui além de somar o que o servidor mandou para exibir: saldos, divergências e o demonstrativo chegam prontos.
// Regras repetidas para quem usa (e garantidas no servidor e no banco):
//   * pagamento por outra empresa e ressarcimento são PATRIMONIAIS: não são faturamento, receita nem despesa operacional;
//   * cada movimento do extrato é ligado UMA vez (fica consumido e some das listas de livres): nunca dois pagamentos com a mesma saída;
//   * diferença entre o banco e o devido NÃO é ajustada: exige justificativa e fica visível como divergência;
//   * gravar nas duas empresas pede o segundo fator e a autorização nas duas (autorização vinculada, presa à chave da operação).
import { dataBR, esc, moeda } from "./formatar.js";

const valor = (c) => `<span class="${c === null || c === undefined ? "valor valor--desconhecido" : c < 0 ? "valor valor--negativo" : "valor"}">${esc(c === null || c === undefined ? "—" : moeda(c))}</span>`;
const td = (rotulo, conteudo, classe = "") => `<td data-rotulo="${esc(rotulo)}"${classe ? ` class="${classe}"` : ""}>${conteudo}</td>`;
const pode = (ctx, p) => (ctx?.permissoes ?? []).includes(`financeiro_v2.${p}`);
const oculto = (nome, v) => `<input type="hidden" name="${esc(nome)}" value="${esc(v ?? "")}">`;
const opcao = (v, rotulo, atual = "") => `<option value="${esc(v)}"${v === atual ? " selected" : ""}>${esc(rotulo)}</option>`;
const chaveNova = (p) => `interempresas:${p}:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const nenhum = (texto) => `<p class="nota vazio-lista">${esc(texto)}</p>`;
const card = (titulo, conteudo, nota = "") => `<article class="card card--sec"><h3>${esc(titulo)}</h3><p>${conteudo}</p>${nota ? `<p class="nota">${esc(nota)}</p>` : ""}</article>`;
const abas = (atual) => `<nav class="abas" aria-label="Contas a pagar">${[["contas-a-pagar", "Lista"], ["calendario", "Calendário"], ["contas-entre-empresas", "Entre empresas"], ["despesas-compartilhadas", "Compartilhadas"]].map(([r, t]) => `<a href="#/${r}"${r === atual ? ' aria-current="page"' : ""}>${t}</a>`).join("")}</nav>`;

const SITUACAO = { ABERTO: ["Em aberto", "alerta"], PARCIAL: ["Ressarcimento parcial", "breve"], LIQUIDADO: ["Ressarcido", "ok"] };
const LEITURA = { A_RECEBER: "a outra empresa deve a esta", A_PAGAR: "esta empresa deve à outra", QUITADO: "quitado" };
const TIPO_LINHA = { PAGAMENTO_PELA_OUTRA_EMPRESA: "Pagamento por outra empresa", REEMBOLSO: "Ressarcimento" };

/** Movimento livre do extrato como opção (data · valor · descrição). */
const opcaoMov = (m) => opcao(m.id, `${dataBR(m.data)} · ${moeda(m.valorCentavos)} · ${m.descricao ?? "sem descrição"}`);
const selectMov = (nome, lista, rotulo, obrigatorio = false) => `<label>${esc(rotulo)} <select name="${esc(nome)}"${obrigatorio ? " required" : ""}>${obrigatorio ? "" : opcao("", "Ligar depois (não informar agora)")}${lista.map(opcaoMov).join("")}</select></label>`;

const formAcao = ({ url, titulo, campos, aviso, rotulo, id }) => `<details class="card card--recolhivel" id="${esc(id)}"><summary><h3>${esc(titulo)}</h3></summary>
<form class="acao" data-acao="${esc(url)}" data-recarregar="lista">${campos}
<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> ${esc(aviso)}</label>
<button type="submit" class="botao botao--primario">${esc(rotulo)}</button><p class="resultado-acao" role="status" aria-live="polite"></p></form></details>`;

/** Bloco da outra empresa: oculto quando já conhecida; campos manuais para a primeira operação com uma empresa nova. */
const camposOutra = (outra, nomeEsta) => (outra
  ? `${oculto("outraOrganizacao", outra.organizacaoId)}${oculto("outraUnidade", outra.unidadeId)}${oculto("nomeOutra", outra.nome ?? "")}${oculto("nomeEsta", nomeEsta)}`
  : `<fieldset><legend>Outra empresa do grupo</legend><p class="nota">Só empresas que você também administra; a autoridade do banco confere a concessão nas duas.</p>
<label>Esta empresa (nome) <input name="nomeEsta" required maxlength="200" value="${esc(nomeEsta)}"></label>
<label>Outra empresa (nome) <input name="nomeOutra" required maxlength="200"></label>
<label>Organização da outra (identificador) <input name="outraOrganizacao" required maxlength="36"></label>
<label>Unidade da outra (identificador) <input name="outraUnidade" required maxlength="36"></label></fieldset>`);

/** CSV do demonstrativo (separador ";", decimal com vírgula), como link de download — gerado do que o servidor já calculou. */
export function csvDoDemonstrativo(d) {
  const cel = (v) => `"${String(v ?? "").replaceAll('"', '""')}"`;
  const reais = (c) => (Number(c ?? 0) / 100).toFixed(2).replace(".", ",");
  const cab = ["Data", "Tipo", "Papel desta empresa", "Outra empresa", "Descrição", "Valor", "Efeito no saldo", "Saldo com a outra empresa", "Grupo", "Comprovante", "Extrato ligado"];
  const linhas = (d?.linhas ?? []).map((l) => [l.data, TIPO_LINHA[l.tipo] ?? l.tipo, l.papel === "CREDORA" ? "Pagou pela outra (a receber)" : "Teve conta paga pela outra (a pagar)", l.contraparteNome, l.descricao,
    reais(l.valorCentavos), reais(l.efeitoCentavos), reais(l.saldoComAEmpresaCentavos), l.grupo ?? "", l.comprovante ?? "", l.saidaDoExtratoLigada ? "sim" : "não"].map(cel).join(";"));
  const fim = (d?.saldosFinais ?? []).map((s) => ["", "Saldo final", "", s.contraparteNome, LEITURA[s.leitura] ?? s.leitura, "", "", reais(s.saldoCentavos), "", "", ""].map(cel).join(";"));
  return [cab.map(cel).join(";"), ...linhas, ...fim, cel(d?.observacao ?? "")].join("\r\n");
}

/** Tela #/contas-entre-empresas (Interempresas) da empresa da sessão. */
export function interempresas(r, ctx = {}) {
  const nomeEsta = ctx.unidadeNome ?? "Esta empresa";
  const itens = r?.itens ?? [];
  const porEmpresa = r?.porEmpresa ?? [];
  const divergencias = r?.divergencias ?? [];
  const saidas = r?.saidasLivres ?? [];
  const entradas = r?.entradasLivres ?? [];
  const contas = r?.contasAbertas ?? [];
  const dem = r?.demonstrativo ?? null;
  const registrar = pode(ctx, "registrar_intercompany");
  const liquido = (r?.totais?.aReceberCentavos ?? 0) - (r?.totais?.aPagarCentavos ?? 0);
  const outras = porEmpresa.filter((e) => e.contraparteUnidadeId).map((e) => {
    const i = itens.find((x) => x.contraparteUnidadeId === e.contraparteUnidadeId);
    return { organizacaoId: i?.contraparteOrganizacaoId ?? null, unidadeId: e.contraparteUnidadeId, nome: e.contraparteNome ?? "Outra empresa" };
  }).filter((o) => o.organizacaoId);

  // ---------------------------------------------------------------- saldos e origem
  const linhaEmpresa = (e) => `<tr>${td("Outra empresa", `<strong>${esc(e.contraparteNome ?? "—")}</strong>`, "esquerda")}${td("Esta empresa deve", valor(e.aPagarCentavos))}${td("A outra deve a esta", valor(e.aReceberCentavos))}
${td("Líquido", `${valor(e.liquidoCentavos)}<br><span class="nota">${esc(e.liquidoCentavos > 0 ? "a receber" : e.liquidoCentavos < 0 ? "a pagar" : "quitado")}</span>`)}${td("Em aberto", esc(String(e.abertos)))}</tr>`;
  const linhaOp = (i) => {
    const [rot, tom] = SITUACAO[i.situacao] ?? [i.situacao, "neutro"];
    const quem = i.papel === "CREDORA" ? `${esc(nomeEsta)} pagou por ${esc(i.contraparteNome ?? "outra empresa")}` : `${esc(i.contraparteNome ?? "Outra empresa")} pagou por ${esc(nomeEsta)}`;
    const grupo = i.pagamentoAgrupado ? `<br><span class="nota">Pagamento agrupado (${esc(String(i.pagamentoAgrupado.quantidade))} contas, ${esc(moeda(i.pagamentoAgrupado.totalCentavos))})${i.pagamentoAgrupado.comprovante ? ` · comprovante: ${esc(i.pagamentoAgrupado.comprovante)}` : ""}</span>` : "";
    const hist = (i.liquidacoes ?? []).length ? `<details><summary>${i.liquidacoes.length} ressarcimento(s)</summary><ul class="mini">${i.liquidacoes.map((l) => `<li>${esc(dataBR(l.data))}: ${valor(l.valorCentavos)}${l.observacao ? ` — ${esc(l.observacao)}` : ""} · extrato ${l.movimentoDoExtratoLigado ? "ligado" : "<strong>não ligado</strong>"}</li>`).join("")}</ul></details>` : '<span class="nota">Sem ressarcimento</span>';
    const extrato = i.papel === "CREDORA" ? (i.saidaDoExtratoLigada ? '<span class="selo selo--ok">Saída ligada</span>' : '<span class="selo selo--alerta">Saída não ligada</span>') : '<span class="nota">A saída é da outra empresa</span>';
    return `<tr>${td("Data", esc(dataBR(i.dataPagamento)))}${td("Origem", `${quem}<br><span class="nota">${esc(i.descricao ?? "—")}</span>${grupo}`, "esquerda")}
${td("Valor", valor(i.valorCentavos))}${td("Ressarcido", valor(i.reembolsadoCentavos))}${td("Saldo", valor(i.saldoCentavos))}${td("Situação", `<span class="selo selo--${tom}">${esc(rot)}</span>`)}
${td("Extrato", extrato)}${td("Histórico", hist)}</tr>`;
  };
  const linhaDiv = (d) => `<tr>${td("Outra empresa", esc(d.contraparteNome ?? "—"), "esquerda")}${td("Diferença", valor(d.valorCentavos))}${td("Justificativa", esc(d.justificativa ?? "—"), "esquerda")}${td("Ajustada", d.ajustada ? "sim" : "<strong>não</strong>")}</tr>`;

  // ---------------------------------------------------------------- demonstrativo
  const csv = dem ? `data:text/csv;charset=utf-8,${encodeURIComponent(`﻿${csvDoDemonstrativo(dem)}`)}` : null;
  const linhaDem = (l) => `<tr>${td("Data", esc(dataBR(l.data)))}${td("Tipo", esc(TIPO_LINHA[l.tipo] ?? l.tipo))}${td("Outra empresa", esc(l.contraparteNome ?? "—"), "esquerda")}${td("Descrição", esc(l.descricao ?? "—"), "esquerda")}
${td("Efeito", valor(l.efeitoCentavos))}${td("Saldo com a empresa", valor(l.saldoComAEmpresaCentavos))}</tr>`;
  const demonstrativo = `<section class="card" aria-labelledby="t-ie-dem"><h2 id="t-ie-dem">Demonstrativo</h2>
<p class="nota">Saldo positivo: a outra empresa deve a esta. Negativo: esta deve à outra. ${esc(dem?.observacao ?? "")}</p>
${(dem?.linhas ?? []).length ? `<div class="tabela-rolavel"><table class="tabela tabela--cartoes"><caption class="sr">Demonstrativo entre empresas</caption><thead><tr><th scope="col">Data</th><th scope="col">Tipo</th><th scope="col">Outra empresa</th><th scope="col">Descrição</th><th scope="col">Efeito</th><th scope="col">Saldo</th></tr></thead><tbody>
${dem.linhas.map(linhaDem).join("")}</tbody></table></div>` : nenhum("Sem movimentos entre empresas no período.")}
${csv ? `<p><a class="botao" href="${esc(csv)}" download="demonstrativo-interempresas.csv">Exportar demonstrativo (CSV)</a></p>` : ""}</section>`;

  // ---------------------------------------------------------------- ações (só com a permissão; o servidor recusa de todo jeito)
  const blocoAcoes = (outra) => {
    const sufixo = outra ? outra.unidadeId.slice(0, 8) : "nova";
    // empresa ainda sem histórico (outra = null): só os dois registros de pagamento; ressarcimento só existe sobre dívida conhecida
    const doLado = (papel) => (outra ? itens.filter((i) => i.papel === papel && i.saldoCentavos > 0 && i.contraparteUnidadeId === outra.unidadeId) : []);
    const devo = doLado("DEVEDORA"); const recebo = doLado("CREDORA");
    const marcaConta = (t) => `<label class="caixa-marcar"><input type="checkbox" name="contasMarcadas" data-multiplo value="${esc(`${t.id}:${t.saldoCentavos}`)}"> ${esc(t.descricao ?? t.fornecedor ?? "Conta")} · vence ${esc(dataBR(t.vencimento))} · ${esc(moeda(t.saldoCentavos))}</label>`;
    const marcaVinculo = (i) => `<label class="caixa-marcar"><input type="checkbox" name="vinculosMarcados" data-multiplo value="${esc(`${i.vinculoId}:${i.saldoCentavos}`)}"> ${esc(dataBR(i.dataPagamento))} · ${esc(i.descricao ?? "—")} · saldo ${esc(moeda(i.saldoCentavos))}</label>`;
    const formPagouPorEsta = contas.length ? formAcao({ id: `ie-agrupado-${sufixo}`, url: "/api/fv2/acoes/interempresas/pagamento-agrupado", titulo: `${outra ? `${outra.nome} pagou` : "A outra empresa pagou"} contas desta empresa`, rotulo: "Registrar nas duas empresas",
      aviso: "Confirmo: a outra empresa pagou estas contas. Elas ficam quitadas aqui e nasce a dívida com a outra empresa. Nada é pago agora e nenhum movimento bancário é criado.",
      campos: `${oculto("papel", "ESTA_DEVE")}${oculto("chave", chaveNova("agr"))}${camposOutra(outra, nomeEsta)}
<fieldset><legend>Contas desta empresa pagas pela outra (pelo saldo em aberto)</legend>${contas.map(marcaConta).join("")}</fieldset>
<label>Total da saída no banco da outra empresa (R$) <input name="total" required inputmode="decimal" placeholder="987,60"></label>
<label>Data do pagamento <input type="date" name="dataPagamento" required></label><label>Descrição <input name="descricao" required maxlength="300"></label>
<label>Comprovante (referência) <input name="comprovante" maxlength="200"></label><label>Combinado para ressarcir até (opcional) <input type="date" name="vencimentoReembolso"></label>
<p class="nota">A saída é do extrato da outra empresa: quem administra a outra empresa liga essa saída depois, na tela dela.</p>` }) : "";
    const formEstaPagou = formAcao({ id: `ie-pagou-${sufixo}`, url: "/api/fv2/acoes/interempresas/pagamento", titulo: `Esta empresa pagou uma conta ${outra ? `de ${outra.nome}` : "da outra empresa"}`, rotulo: "Registrar nas duas empresas",
      aviso: "Confirmo: esta empresa pagou a conta da outra. A saída escolhida fica consumida (não paga outra conta nem vira despesa daqui). Nada é pago agora.",
      campos: `${oculto("papel", "ESTA_PAGOU")}${oculto("chave", chaveNova("pag"))}${camposOutra(outra, nomeEsta)}
<label>Conta a pagar da outra empresa (identificador) <input name="conta" required maxlength="36"></label>
<label>Valor (R$) <input name="valor" required inputmode="decimal"></label><label>Data do pagamento <input type="date" name="dataPagamento" required></label>
<label>Descrição <input name="descricao" required maxlength="300"></label>${selectMov("saidaDoExtrato", saidas, "Saída do extrato desta empresa")}
<label>Combinado para ressarcir até (opcional) <input type="date" name="vencimentoReembolso"></label>` });
    const formDevolve = devo.length ? formAcao({ id: `ie-devolve-${sufixo}`, url: "/api/fv2/acoes/interempresas/reembolso", titulo: "Esta empresa ressarciu (integral, pelo saldo)", rotulo: "Registrar ressarcimento nas duas",
      aviso: "Confirmo o ressarcimento. Não é despesa nem receita; diferença com o banco não é ajustada.",
      campos: `${oculto("papel", "ESTA_DEVOLVE")}${oculto("chave", chaveNova("dev"))}${camposOutra(outra, nomeEsta)}<fieldset><legend>Dívidas desta empresa ressarcidas</legend>${devo.map(marcaVinculo).join("")}</fieldset>
<label>Total (R$) <input name="total" required inputmode="decimal"></label><label>Data <input type="date" name="data" required></label>${selectMov("movimentoDevedora", saidas, "Saída do extrato desta empresa")}
<label>Justificativa de diferença (se o banco for maior que o devido) <input name="justificativaDiferenca" maxlength="500"></label><label>Observação <input name="observacao" maxlength="500"></label>` }) : "";
    const formRecebe = recebo.length ? formAcao({ id: `ie-recebe-${sufixo}`, url: "/api/fv2/acoes/interempresas/reembolso", titulo: "Esta empresa recebeu o ressarcimento (integral, pelo saldo)", rotulo: "Registrar ressarcimento nas duas",
      aviso: "Confirmo o recebimento. NÃO é faturamento nem receita; diferença com o banco não é ajustada e fica visível.",
      campos: `${oculto("papel", "ESTA_RECEBE")}${oculto("chave", chaveNova("rec"))}${camposOutra(outra, nomeEsta)}<fieldset><legend>Valores a receber ressarcidos</legend>${recebo.map(marcaVinculo).join("")}</fieldset>
<label>Total (R$) <input name="total" required inputmode="decimal"></label><label>Data <input type="date" name="data" required></label>${selectMov("movimentoCredora", entradas, "Entrada do extrato desta empresa")}
<label>Justificativa de diferença (se o banco for maior que o devido) <input name="justificativaDiferenca" maxlength="500"></label><label>Observação <input name="observacao" maxlength="500"></label>` }) : "";
    const parciais = [...devo.map((i) => ["ESTA_DEVOLVE", i]), ...recebo.map((i) => ["ESTA_RECEBE", i])];
    const formParcial = parciais.length ? formAcao({ id: `ie-parcial-${sufixo}`, url: "/api/fv2/acoes/interempresas/reembolso", titulo: "Ressarcimento parcial de uma dívida", rotulo: "Registrar parcial nas duas",
      aviso: "Confirmo o ressarcimento parcial. O saldo restante continua em aberto.",
      campos: `${oculto("chave", chaveNova("par"))}${camposOutra(outra, nomeEsta)}
<label>Quem ressarciu <select name="papel" required>${devo.length ? opcao("ESTA_DEVOLVE", "Esta empresa devolveu") : ""}${recebo.length ? opcao("ESTA_RECEBE", "Esta empresa recebeu") : ""}</select></label>
<label>Dívida <select name="vinculo" required>${parciais.map(([p, i]) => opcao(i.vinculoId, `${p === "ESTA_DEVOLVE" ? "Esta deve" : "A outra deve"} · ${dataBR(i.dataPagamento)} · ${i.descricao ?? "—"} · saldo ${moeda(i.saldoCentavos)}`)).join("")}</select></label>
<label>Valor (R$) <input name="valor" required inputmode="decimal"></label><label>Data <input type="date" name="data" required></label><label>Observação <input name="observacao" maxlength="500"></label>
<p class="nota">O movimento do extrato de um parcial é ligado depois, em "Ligar extrato".</p>` }) : "";
    return `${formPagouPorEsta}${formEstaPagou}${formDevolve}${formRecebe}${formParcial}`;
  };
  const semSaida = itens.filter((i) => i.papel === "CREDORA" && !i.saidaDoExtratoLigada && !i.pagamentoAgrupado);
  const gruposSemSaida = [...new Map(itens.filter((i) => i.papel === "CREDORA" && i.pagamentoAgrupado && !i.saidaDoExtratoLigada).map((i) => [i.pagamentoAgrupado.chave, i.pagamentoAgrupado])).values()];
  const reembolsosSemMov = [...new Map(itens.flatMap((i) => (i.liquidacoes ?? []).filter((l) => !l.movimentoDoExtratoLigado).map((l) => [String(l.chave).split("#")[0], { chave: String(l.chave).split("#")[0], data: l.data, papel: i.papel }]))).values()];
  const ligar = registrar && (semSaida.length || gruposSemSaida.length || reembolsosSemMov.length) ? `<section class="card" aria-labelledby="t-ie-ligar"><h2 id="t-ie-ligar">Ligar extrato</h2>
<p class="nota">Liga o movimento do extrato DESTA empresa ao que já foi registrado. O movimento fica consumido: não serve para outra baixa, despesa ou receita.</p>
${semSaida.length ? formAcao({ id: "ie-ligar-saida", url: "/api/fv2/acoes/interempresas/vincular-saida", titulo: "Saída de um pagamento feito por esta empresa", rotulo: "Ligar saída",
    aviso: "Confirmo que esta saída é o pagamento registrado (mesmo valor).",
    campos: `<label>Pagamento <select name="operacao" required>${semSaida.map((i) => opcao(i.id, `${dataBR(i.dataPagamento)} · ${i.descricao ?? "—"} · ${moeda(i.valorCentavos)}`)).join("")}</select></label>${selectMov("movimentacao", saidas, "Saída do extrato", true)}` }) : ""}
${gruposSemSaida.length ? formAcao({ id: "ie-ligar-grupo", url: "/api/fv2/acoes/interempresas/vincular-saida-grupo", titulo: "Saída de um pagamento agrupado", rotulo: "Ligar saída ao grupo",
    aviso: "Confirmo que esta saída paga o grupo inteiro (mesmo total).",
    campos: `<label>Grupo <select name="grupo" required>${gruposSemSaida.map((g) => opcao(g.chave, `${g.quantidade} contas · ${moeda(g.totalCentavos)}${g.comprovante ? ` · ${g.comprovante}` : ""}`)).join("")}</select></label>${selectMov("movimentacao", saidas, "Saída do extrato", true)}` }) : ""}
${reembolsosSemMov.length ? formAcao({ id: "ie-ligar-reembolso", url: "/api/fv2/acoes/interempresas/vincular-movimento-reembolso", titulo: "Movimento de um ressarcimento", rotulo: "Ligar movimento",
    aviso: "Confirmo que este movimento é o ressarcimento registrado. Se o banco for maior, a diferença fica visível e não é ajustada.",
    campos: `<label>Ressarcimento <select name="chaveReembolso" required>${reembolsosSemMov.map((x) => opcao(x.chave, `${dataBR(x.data)} · ${x.papel === "CREDORA" ? "recebido (entrada)" : "devolvido (saída)"}`)).join("")}</select></label>
${selectMov("movimentacao", [...saidas, ...entradas], "Movimento do extrato", true)}<label>Justificativa de diferença <input name="justificativaDiferenca" maxlength="500"></label>` }) : ""}</section>` : "";

  const acoes = registrar ? `<section class="card" aria-labelledby="t-ie-acoes"><h2 id="t-ie-acoes">Registrar</h2>
<p class="nota">Gravar nas duas empresas pede o segundo fator e a sua autorização nas duas. Sem isso, nada é gravado em nenhuma.</p>
${outras.map((o) => `<h3>Com ${esc(o.nome)}</h3>${blocoAcoes(o)}`).join("")}<h3>Com outra empresa do grupo</h3>${blocoAcoes(null)}</section>` : '<p class="nota">Você vê os saldos; registrar operações entre empresas exige a permissão "registrar operação entre empresas" nas duas empresas.</p>';

  return `<header class="cabecalho"><div><h1>Interempresas</h1><p class="subtitulo">${esc(nomeEsta)} · quanto cada empresa do grupo deve à outra, a origem e o ressarcimento</p></div></header>
${abas("contas-entre-empresas")}
<p class="aviso">Pagamentos feitos por outra empresa e ressarcimentos são acertos entre empresas: não são faturamento, receita nem despesa operacional. A despesa fica uma vez só, na empresa dona da conta. Diferenças não são ajustadas automaticamente. Nada nesta tela paga, transfere ou cria movimento bancário.</p>
<section class="resumo resumo--status" aria-label="Totais entre empresas">
  <div class="resumo-item resumo-item--erro">${card("Esta empresa deve", valor(r?.totais?.aPagarCentavos ?? 0), "Soma do que outras empresas pagaram por esta e ainda não foi ressarcido.")}</div>
  <div class="resumo-item resumo-item--info">${card("Outras empresas devem a esta", valor(r?.totais?.aReceberCentavos ?? 0), "Soma do que esta empresa pagou por outras e ainda não recebeu.")}</div>
  <div class="resumo-item resumo-item--neutro">${card("Líquido indicativo", valor(liquido), "Só informativo: nada é compensado sem ressarcimento registrado.")}</div>
  <div class="resumo-item resumo-item--${divergencias.length ? "alerta" : "ok"}">${card("Divergências residuais", esc(String(divergencias.length)), "Diferenças entre o banco e o devido, com justificativa, sem ajuste.")}</div>
</section>
<section class="card" aria-labelledby="t-ie-emp"><h2 id="t-ie-emp">Saldo por empresa</h2>${porEmpresa.length ? `<div class="tabela-rolavel"><table class="tabela tabela--cartoes"><caption class="sr">Saldo com cada empresa</caption><thead><tr><th scope="col">Outra empresa</th><th scope="col">Esta deve</th><th scope="col">A outra deve</th><th scope="col">Líquido</th><th scope="col">Em aberto</th></tr></thead><tbody>
${porEmpresa.map(linhaEmpresa).join("")}</tbody></table></div>` : nenhum("Nenhuma operação entre empresas nesta unidade.")}</section>
${divergencias.length ? `<section class="card" aria-labelledby="t-ie-div"><h2 id="t-ie-div">Divergências residuais</h2><div class="tabela-rolavel"><table class="tabela tabela--cartoes"><caption class="sr">Divergências</caption><thead><tr><th scope="col">Outra empresa</th><th scope="col">Diferença</th><th scope="col">Justificativa</th><th scope="col">Ajustada</th></tr></thead><tbody>
${divergencias.map(linhaDiv).join("")}</tbody></table></div></section>` : ""}
<section class="card" aria-labelledby="t-ie-ops"><h2 id="t-ie-ops">Origem de cada dívida e histórico</h2>${itens.length ? `<div class="tabela-rolavel"><table class="tabela tabela--cartoes"><caption class="sr">Operações entre empresas</caption><thead><tr><th scope="col">Data</th><th scope="col">Origem</th><th scope="col">Valor</th><th scope="col">Ressarcido</th><th scope="col">Saldo</th><th scope="col">Situação</th><th scope="col">Extrato</th><th scope="col">Histórico</th></tr></thead><tbody>
${itens.map(linhaOp).join("")}</tbody></table></div>` : nenhum("Nenhuma operação registrada.")}</section>
${demonstrativo}${ligar}${acoes}`;
}
