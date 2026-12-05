// Central analítica das plataformas de entrega: iFood e 99Food (30/11/2026). Só apresentação sobre `/canal-plataforma`
// (totais e série diária já calculados no servidor). Nada é presumido: o que a fonte não informa aparece como "Não informado".
import { dataBR, esc, moeda } from "./formatar.js";
import { calendarioCanal } from "./telasCalendarioCanais.js";
import { coberturaDaFonte, formularioDeClassificacao, importacoesDoCanal } from "./telasImportacoesCanais.js";
import { calendarioSimples } from "./telasCaixaFisico.js";
import {
  abasFonte, alertas, ausenciaDeCobertura, cabecalhoFonte, cascata, composicao, faixaKpis, filtroDePeriodo, gaveta, comparacaoFonte, graficoEvolucao, kpi, pc, recortar, selo, semDados, tabela, valor,
} from "./telasFontes.js";

export const ABAS_IFOOD = Object.freeze([["visao", "Visão Geral"], ["vendas", "Vendas e Pedidos"], ["taxas", "Taxas e Comissões"], ["promocoes", "Promoções e Marketing"], ["repasses", "Repasses e Recebíveis"], ["conciliacao", "Conciliação"], ["importacoes", "Importações e Cobertura"]]);
export const ABAS_99FOOD = Object.freeze([["visao", "Visão Geral"], ["vendas", "Vendas"], ["taxas", "Taxas e Comissões"], ["promocoes", "Promoções e Marketing"], ["repasses", "Repasses Informados"], ["divergencias", "Divergências"], ["importacoes", "Importações e Cobertura"]]);

const SITUACAO = Object.freeze({
  SEM_FONTE_OFICIAL: ["Sem relatório oficial", "alerta"], PRELIMINAR: ["Preliminar — sem demonstrativo oficial", "alerta"], CONFIRMADO: ["Confirmado", "ok"], CONFIRMADO_COM_REPASSE_PENDENTE: ["Confirmado · repasse pendente", "info"],
  IMPORTADO: ["Importado · ainda não aplicado", "alerta"], AGUARDANDO_CONFERENCIA: ["Aguardando conferência", "info"], DIVERGENTE: ["Divergente", "erro"], CONCILIADO: ["Conciliado", "ok"],
});
const REPASSE = Object.freeze({ SEM_CICLO: ["Aguardando identificação", "alerta"], RECEBIDO: ["Recebido", "ok"], PARCIAL: ["Parcial", "alerta"], PREVISTO: ["Previsto", "info"], ATRASADO: ["Atrasado", "erro"], SEM_RECEBIVEL: ["Sem recebível", "neutro"] });
const NIVEL_PENDENCIA = Object.freeze({ REPASSE_ATRASADO: "erro", DIFERENCA_SAIPOS_IFOOD: "alerta", DIFERENCA_SAIPOS_99FOOD: "alerta", REPASSE_99FOOD_EM_CONFERENCIA: "alerta", RECEITA_IFOOD_FORA_DA_FONTE_OFICIAL: "alerta", CONCILIACAO_NAO_APLICADA: "alerta", RELATORIO_NAO_APLICADO: "alerta", DEMONSTRATIVO_AUSENTE: "info", RELATORIO_OFICIAL_AUSENTE: "info" });
const RELATORIO = Object.freeze({ IFOOD: "Relatório de Conciliação Financeira do iFood", NOVENTA_E_NOVE_FOOD: "relatório Dados da loja da 99Food" });
const tem = (perm, acao) => (perm ?? []).includes(acao);
const hojeSP = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const resumo = (d) => ({ t: d.periodo?.totais ?? null, dv: d.periodo?.derivados ?? {}, rz: d.periodo?.razoes ?? {} });
const celulaSituacao = (s) => { const [r, c] = SITUACAO[s] ?? [s, "neutro"]; return selo(r, c); };

/** Dias da competência até hoje (ou o fim do mês) que NÃO têm registro na fonte: cobertura, nunca zero. */
export function diasSemInformacao(competencia, serie, hoje = hojeSP()) {
  if (!/^\d{4}-\d{2}$/.test(competencia ?? "")) return [];
  const [a, m] = competencia.split("-").map(Number);
  const ultimo = new Date(a, m, 0).getDate();
  const tem = new Set(serie.map((x) => x.data));
  const faltam = [];
  for (let d = 1; d <= ultimo; d += 1) {
    const data = `${competencia}-${String(d).padStart(2, "0")}`;
    if (data > hoje) break; // dia futuro não é falta
    if (!tem.has(data)) faltam.push(data);
  }
  return faltam;
}
/** Agrupa datas consecutivas em faixas legíveis ("01/11 a 04/11"). */
export function faixas(datas) {
  const fx = [];
  for (const d of [...datas].sort()) {
    const ult = fx.at(-1);
    const prox = ult ? new Date(`${ult.fim}T00:00:00Z`) : null;
    if (prox) prox.setUTCDate(prox.getUTCDate() + 1);
    if (ult && prox.toISOString().slice(0, 10) === d) ult.fim = d; else fx.push({ inicio: d, fim: d });
  }
  return fx.map((x) => (x.inicio === x.fim ? dataBR(x.inicio) : `${dataBR(x.inicio)} a ${dataBR(x.fim)}`));
}

// ------------------------------------------------------------------------------------------------- iFood

function alertasIfood(d, serie, ctx) {
  const lista = [];
  const imp = d.conciliacao?.diasImportados ?? 0, apl = d.conciliacao?.diasAplicados ?? 0;
  if (imp > apl) lista.push({ nivel: "alerta", texto: `${imp - apl} dia(s) importado(s) e ainda não aplicado(s) ao Financeiro: ficam fora dos números desta tela.`, aba: "importacoes", rotuloAcao: "Ir para Importações" });
  const faltam = diasSemInformacao(d.competencia, d.serieDiaria ?? [], ctx.hoje);
  if (faltam.length && (d.serieDiaria ?? []).length) lista.push({ nivel: "alerta", texto: `${faltam.length} dia(s) sem informação do relatório oficial (${faixas(faltam).slice(0, 4).join(", ")}${faixas(faltam).length > 4 ? "…" : ""}). Ausência de dado não é faturamento zero.`, relatorio: RELATORIO.IFOOD, aba: "importacoes", rotuloAcao: "Ver cobertura" });
  const div = serie.filter((x) => x.situacao === "DIVERGENTE");
  if (div.length) lista.push({ nivel: "erro", texto: `${div.length} dia(s) com divergência de conferência (SAIPOS ou repasse).`, aba: "conciliacao", rotuloAcao: "Ver divergências" });
  for (const p of d.pendencias ?? []) {
    if (["CONCILIACAO_NAO_APLICADA", "DEMONSTRATIVO_AUSENTE"].includes(p.codigo) && lista.some((l) => l.aba === "importacoes")) continue;
    if (p.codigo === "DIFERENCA_SAIPOS_IFOOD" && div.length) continue; // já aparece como dia(s) divergente(s)
    lista.push({ nivel: NIVEL_PENDENCIA[p.codigo] ?? "info", texto: p.mensagem, aba: "conciliacao", rotuloAcao: "Ver" });
  }
  return lista;
}

function visaoIfood(d, f, ctx) {
  const t = d.totais; // repasses (competência inteira)
  const { t: pt, dv, rz } = resumo(d);
  const filtrado = !!(f.inicio || f.fim);
  const serie = recortar(d.serieDiaria ?? [], f).filter((x) => x.aplicado);
  const bruto = pt?.brutoCentavos ?? null, liquido = pt?.liquidoCentavos ?? null, pedidos = pt?.pedidos ?? null, cancel = pt?.cancelamentos ?? null;
  const comissoes = pt?.comissoesCentavos ?? null, taxas = pt?.taxasCentavos ?? null, promoLoja = pt?.promocoesLojaCentavos ?? null;
  const sobDemanda = pt?.entregaSobDemandaCentavos ?? null, anuncios = pt?.anunciosCentavos ?? null, classificados = pt?.classificadosCentavos ?? null;
  const deducoes = dv.deducoesCentavos ?? null;
  const kpis = faixaKpis([
    kpi({ rotulo: "Faturamento bruto", valor: bruto, destaque: true, ajuda: "Produtos + entrega paga pela loja, pelo relatório oficial. Promoções do iFood e da rede não entram nem saem daqui." }),
    kpi({ rotulo: "Líquido informado", valor: liquido, ajuda: "Resultado do relatório oficial depois de todos os componentes." }),
    kpi({ rotulo: "Pedidos", valor: pedidos === null ? null : String(pedidos), nota: cancel === null ? "" : `${cancel} cancelado(s)` }),
    kpi({ rotulo: "Ticket médio", valor: dv.ticketCentavos ?? null, nota: "Bruto ÷ pedidos do período", ajuda: "Calculado só quando há pedidos aplicados." }),
    kpi({ rotulo: "Deduções efetivas", valor: deducoes === null ? null : pc(rz.deducaoEfetivaCentesimos), nota: deducoes === null ? "" : `${moeda(deducoes)} em comissões, taxas e promoções da loja`, ajuda: "Comissões + taxa de transação + promoções custeadas pela loja, sobre o bruto." }),
    kpi({ rotulo: "Repasse a receber", valor: t?.saldoAReceberCentavos ?? null, nota: t?.repassePrevistoCentavos === undefined ? "" : `Previsto ${moeda(t.repassePrevistoCentavos)} · recebido ${moeda(t.repasseRecebidoCentavos ?? 0)}`, ajuda: "Saldo dos repasses previstos que ainda não entraram na conta. Só o que o extrato confirmou conta como recebido." }),
  ], "Indicadores do iFood");
  const aviso = filtrado ? '<p class="nota nota--periodo">Período filtrado: somam só os dias aplicados dentro dele. Repasses seguem a competência inteira.</p>' : "";
  const sec = `<div class="grade-2">${graficoEvolucao({ titulo: "Faturamento bruto por dia", descricao: "Toque numa coluna para detalhar o dia.", serie: serie.map((x) => ({ data: x.data, valor: x.brutoCentavos })), competencia: d.competencia, classe: "ifood", rotuloValor: "Bruto" })}
${typeof bruto === "number" && bruto > 0 ? cascata({
    titulo: "Do faturamento bruto ao líquido", passos: [
      { rotulo: "Faturamento bruto", centavos: bruto, centesimos: 10000, tipo: "total" }, { rotulo: "Promoções da loja", centavos: promoLoja, centesimos: rz.promocoesLojaCentesimos, tipo: "menos" }, { rotulo: "Comissões", centavos: comissoes, centesimos: rz.comissoesCentesimos, tipo: "menos" }, { rotulo: "Taxa de transação", centavos: taxas, centesimos: rz.taxasCentesimos, tipo: "menos" },
      ...(sobDemanda || anuncios || classificados ? [{ rotulo: "Entrega sob demanda", centavos: sobDemanda, centesimos: rz.entregaSobDemandaCentesimos, tipo: "menos" }, { rotulo: "Anúncios", centavos: anuncios, centesimos: rz.anunciosCentesimos, tipo: "menos" }, { rotulo: "Outros classificados", centavos: classificados, centesimos: rz.classificadosCentesimos, tipo: "menos" }] : []),
      { rotulo: "Líquido informado pela fonte", centavos: liquido, centesimos: rz.liquidoCentesimos, tipo: "total" }],
    nota: "A barra de cada linha mostra quanto do bruto ela consome. Promoções do iFood e da rede são subsídio de terceiros: não reduzem o resultado da loja.",
  }) : semDados("Do bruto ao líquido", "Sem faturamento aplicado no período.")}</div>`;
  const comp = composicao({
    titulo: "Para onde vai o bruto", base: bruto, partes: [
      { rotulo: "Comissões", centavos: comissoes, centesimos: rz.comissoesCentesimos, classe: 0 }, { rotulo: "Taxa de transação", centavos: taxas, centesimos: rz.taxasCentesimos, classe: 1 }, { rotulo: "Promoções da loja", centavos: promoLoja, centesimos: rz.promocoesLojaCentesimos, classe: 2 },
      { rotulo: "Entrega sob demanda", centavos: sobDemanda, centesimos: rz.entregaSobDemandaCentesimos, classe: 3 }, { rotulo: "Anúncios", centavos: anuncios, centesimos: rz.anunciosCentesimos, classe: 4 }],
    nota: "Percentuais sobre o faturamento bruto do período.",
  });
  return `${alertas(alertasIfood(d, serie, ctx))}${aviso}${kpis}${sec}${comp}${comparacaoFonte({ dados: ctx.comparacao, erro: ctx.comparacaoErro })}`;
}

function vendasIfood(d, f) {
  const serie = recortar(d.serieDiaria ?? [], f);
  const aplic = serie.filter((x) => x.aplicado);
  const { t, dv } = resumo(d);
  const txt = (n) => (typeof n === "number" ? String(n) : null);
  return `${faixaKpis([
    kpi({ rotulo: "Pedidos (válidos)", valor: txt(t?.pedidos) }), kpi({ rotulo: "Cancelamentos", valor: txt(t?.cancelamentos) }),
    kpi({ rotulo: "Ticket médio", valor: dv.ticketCentavos ?? null }), kpi({ rotulo: "Produtos", valor: t?.produtosCentavos ?? null }), kpi({ rotulo: "Entrega (paga pela loja)", valor: t?.entregasCentavos ?? null }),
  ], "Indicadores de vendas")}
${graficoEvolucao({ titulo: "Pedidos por dia", serie: aplic.map((x) => ({ data: x.data, valor: x.pedidos })), competencia: d.competencia, classe: "pedidos", rotuloValor: "Pedidos", unidade: "inteiro" })}
<section class="card"><h2>Vendas por dia</h2>${tabela({
    legenda: "Vendas diárias do iFood", linhas: serie, gaveta: (l) => l.data, vazio: "Nenhum dia do relatório oficial neste período.",
    colunas: [{ t: "Dia", f: (l) => esc(dataBR(l.data)) }, { t: "Pedidos", num: true, f: (l) => String(l.pedidos) }, { t: "Cancel.", num: true, f: (l) => String(l.cancelamentos) }, { t: "Produtos", num: true, f: (l) => valor(l.produtosCentavos) }, { t: "Entrega", num: true, f: (l) => valor(l.entregasCentavos) }, { t: "Bruto", num: true, f: (l) => valor(l.brutoCentavos) }, { t: "Situação", f: (l) => celulaSituacao(l.situacao) }],
    rodape: ["Total (aplicados)", txt(t?.pedidos) ?? "—", txt(t?.cancelamentos) ?? "—", valor(t?.produtosCentavos ?? null), valor(t?.entregasCentavos ?? null), valor(t?.brutoCentavos ?? null), ""],
  })}</section>`;
}

function taxasIfood(d, f) {
  const serie = recortar(d.serieDiaria ?? [], f).filter((x) => x.aplicado);
  const { t, rz } = resumo(d);
  const bruto = t?.brutoCentavos ?? null, com = t?.comissoesCentavos ?? null, tx = t?.taxasCentavos ?? null, sd = t?.entregaSobDemandaCentavos ?? null, an = t?.anunciosCentavos ?? null;
  const mensal = d.totais?.mensalidadesCentavos;
  return `${faixaKpis([
    kpi({ rotulo: "Comissões", valor: com, nota: `${pc(rz.comissoesCentesimos)} do bruto` }), kpi({ rotulo: "Taxa de transação", valor: tx, nota: `${pc(rz.taxasCentesimos)} do bruto` }),
    kpi({ rotulo: "Entrega sob demanda", valor: sd }), kpi({ rotulo: "Anúncios", valor: an }), kpi({ rotulo: "Mensalidade", valor: mensal ?? null, nota: mensal === undefined ? "" : "Do demonstrativo oficial" }),
  ], "Indicadores de taxas")}
${composicao({ titulo: "Composição das taxas e comissões", base: bruto, partes: [{ rotulo: "Comissões", centavos: com, centesimos: rz.comissoesCentesimos, classe: 0 }, { rotulo: "Taxa de transação", centavos: tx, centesimos: rz.taxasCentesimos, classe: 1 }, { rotulo: "Entrega sob demanda", centavos: sd, centesimos: rz.entregaSobDemandaCentesimos, classe: 3 }, { rotulo: "Anúncios", centavos: an, centesimos: rz.anunciosCentesimos, classe: 4 }] })}
<section class="card"><h2>Taxas por dia</h2>${tabela({
    legenda: "Taxas diárias do iFood", linhas: serie, gaveta: (l) => l.data, vazio: "Sem dias aplicados neste período.",
    colunas: [{ t: "Dia", f: (l) => esc(dataBR(l.data)) }, { t: "Bruto", num: true, f: (l) => valor(l.brutoCentavos) }, { t: "Comissões", num: true, f: (l) => valor(l.comissoesCentavos) }, { t: "Transação", num: true, f: (l) => valor(l.taxasCentavos) }, { t: "Sob demanda", num: true, f: (l) => valor(l.entregaSobDemandaCentavos) }, { t: "Anúncios", num: true, f: (l) => valor(l.anunciosCentavos) }, { t: "% do bruto", num: true, f: (l) => esc(pc(l.custosPlataformaCentesimos)) }],
    rodape: ["Total", valor(bruto), valor(com), valor(tx), valor(sd), valor(an), esc(pc(rz.custosPlataformaCentesimos))],
  })}</section>`;
}

function promocoesIfood(d, f) {
  const serie = recortar(d.serieDiaria ?? [], f).filter((x) => x.aplicado);
  const { t, rz } = resumo(d);
  const loja = t?.promocoesLojaCentavos ?? null, ifood = t?.promocoesIfoodCentavos ?? null, rede = t?.promocoesRedeCentavos ?? null, an = t?.anunciosCentavos ?? null;
  return `${faixaKpis([
    kpi({ rotulo: "Promoções custeadas pela loja", valor: loja, destaque: true, ajuda: "Reduzem o resultado da loja (dedução do bruto)." }),
    kpi({ rotulo: "Promoções custeadas pelo iFood", valor: ifood, ajuda: "Subsídio do iFood: informativo, não reduz o resultado da loja." }),
    kpi({ rotulo: "Subsídios da rede", valor: rede, ajuda: "Subsídio da rede: informativo, não reduz o resultado desta loja." }), kpi({ rotulo: "Anúncios", valor: an, ajuda: "Marketing pago ao iFood (dedução)." }),
  ], "Indicadores de promoções")}
<p class="nota">Só as promoções da loja e os anúncios saem do resultado. Subsídios do iFood e da rede aparecem para análise e <strong>não</strong> são somados nem subtraídos do faturamento (nada é contado duas vezes).</p>
<section class="card"><h2>Promoções por dia</h2>${tabela({
    legenda: "Promoções diárias do iFood", linhas: serie, gaveta: (l) => l.data, vazio: "Sem dias aplicados neste período.",
    colunas: [{ t: "Dia", f: (l) => esc(dataBR(l.data)) }, { t: "Loja", num: true, f: (l) => valor(l.promocoesLojaCentavos) }, { t: "iFood", num: true, f: (l) => valor(l.promocoesIfoodCentavos) }, { t: "Rede", num: true, f: (l) => valor(l.promocoesRedeCentavos) }, { t: "Anúncios", num: true, f: (l) => valor(l.anunciosCentavos) }, { t: "Loja % do bruto", num: true, f: (l) => esc(pc(l.promocoesLojaCentesimos)) }],
    rodape: ["Total", valor(loja), valor(ifood), valor(rede), valor(an), esc(pc(rz.promocoesLojaCentesimos))],
  })}</section>`;
}

function repassesPlataforma(d, ifood, ctx = {}) {
  const t = d.totais;
  const hist = d.historico ?? [];
  const ciclos = d.conciliacao?.repasses ?? [];
  return `${faixaKpis([
    kpi({ rotulo: ifood ? "Repasse previsto" : "Repasse informado", valor: t?.repassePrevistoCentavos ?? null, ajuda: ifood ? "Líquido a receber segundo o relatório oficial (recebível). Não é depósito." : "Valor informado pela 99Food, sem data de pagamento. Não é recebível nem crédito bancário." }),
    kpi({ rotulo: "Recebido (confirmado no extrato)", valor: t ? t.repasseRecebidoCentavos ?? 0 : null, ajuda: "Só o que entrou na conta e foi vinculado ao repasse." }),
    ...(ifood ? [kpi({ rotulo: "Saldo a receber", valor: t?.saldoAReceberCentavos ?? null })] : []),
  ], "Indicadores de repasses")}
${ciclos.length ? `<section class="card"><h2>Ciclos de repasse</h2>${tabela({
    legenda: "Ciclos de repasse do iFood", linhas: ciclos, colunas: [{ t: "Apuração", f: (l) => `${esc(dataBR(l.apuracaoInicio))} a ${esc(dataBR(l.apuracaoFim))}` }, { t: "Previsto para", f: (l) => esc(dataBR(l.dataPrevista)) }, { t: "Previsto", num: true, f: (l) => valor(l.previstoCentavos) }],
  })}</section>` : ""}
<section class="card"><div class="card-topo"><h2>Histórico de importações e demonstrativos</h2>${ifood && tem(ctx.permissoes, "financeiro_v2.registrar") ? '<button type="button" class="botao-link" data-aba-canal="importacoes">Registrar demonstrativo (aba Importações)</button>' : ""}</div>${hist.length ? tabela({
    legenda: "Demonstrativos oficiais registrados", linhas: hist, colunas: [{ t: "Período", f: (x) => `${esc(dataBR(x.periodoInicio))} a ${esc(dataBR(x.periodoFim))}` }, { t: "Bruto", num: true, f: (x) => valor(x.brutoCentavos) }, { t: "Repasse previsto", num: true, f: (x) => valor(x.repassePrevistoCentavos) }, { t: "Recebido", num: true, f: (x) => valor(x.repasseRecebidoCentavos) }, { t: "Repasse", f: (x) => { const [r, c] = REPASSE[x.situacaoRepasse] ?? [x.situacaoRepasse, "neutro"]; return selo(r, c); } }],
  }) : semDados(ifood ? "Nenhum demonstrativo oficial registrado" : "Nenhum relatório oficial importado", "Os repasses aparecem aqui quando o relatório oficial é aplicado.")}</section>`;
}

function conciliacaoPlataforma(d, ctx, ifood, nome) {
  const cs2 = d.conferenciaSaipos;
  const pode = tem(ctx.permissoes, "financeiro_v2.conciliar");
  return `${d.pendencias?.length ? `<section class="card card--alertas"><h2>Pendências de conciliação</h2><ul class="lista-simples">${d.pendencias.map((p) => `<li><span>${esc(p.mensagem)}</span>${p.valorCentavos ? valor(p.valorCentavos) : ""}</li>`).join("")}</ul></section>` : semDados("Sem pendências de conciliação", "Nada pendente neste mês com os dados já importados.")}
${ifood && d.conciliacao && pode ? `<section class="card"><h2>Repasses × extrato</h2><p class="nota">Procura, nos créditos que já estão na conta, os que podem ser estes repasses. Nada é baixado aqui: a confirmação é feita em Importações e Conferências.</p>
<form class="acao" data-acao="/api/fv2/acoes/conciliacoes/gerar-repasses-ifood" data-recarregar="lista"><label class="caixa-marcar"><input type="checkbox" name="confirmar" required> Quero procurar os créditos no extrato.</label><button type="submit" class="botao">Procurar créditos no extrato</button><p class="resultado-acao" role="status" aria-live="polite"></p></form></section>` : ""}
${d.outrasOrigens?.lancamentos ? `<section class="card"><h2>Receita de outras origens</h2><p class="nota">${d.outrasOrigens.lancamentos} lançamento(s) de receita ${esc(nome)} que não vieram do relatório oficial (${esc(moeda(d.outrasOrigens.valorCentavos))}). Reveja antes de aplicar o relatório oficial.</p></section>` : ""}
${ctx.semSaipos ? "" : `<section class="card"><h2>Pedidos no relatório SAIPOS — só conferência</h2><p class="nota">${cs2 ? `${cs2.pedidos} pedido(s) · ${cs2.cancelados} cancelado(s) · ${esc(moeda(cs2.totalCentavos))}` : "—"}. Não entram no faturamento: a SAIPOS não é fonte oficial ${ifood ? "do iFood" : "da 99Food"}.</p></section>`}`;
}

function importacoesPlataforma(d, ctx, nome) {
  return `${calendarioCanal(ctx.calendario, { selecionado: ctx.calDia ?? null, erro: ctx.calendarioErro ?? null })}
${coberturaDaFonte(ctx)}${importacoesDoCanal(ctx.importacoes, { erro: ctx.importacoesErro ?? null })}
${d.dependeDeRelatorioOficial ? ausenciaDeCobertura(`Ainda não há relatório oficial da ${nome} nesta competência, e nenhum número é presumido.`, RELATORIO[d.canal]) : ""}`;
}

// ------------------------------------------------------------------------------------------------- 99Food
function alertas99(d, serie, ctx) {
  const lista = [];
  const faltam = diasSemInformacao(d.competencia, d.serieDiaria ?? [], ctx.hoje);
  if (faltam.length && (d.serieDiaria ?? []).length) lista.push({ nivel: "alerta", texto: `${faltam.length} dia(s) sem informação do relatório oficial (${faixas(faltam).slice(0, 4).join(", ")}${faixas(faltam).length > 4 ? "…" : ""}). Ausência de dado não é faturamento zero.`, relatorio: RELATORIO.NOVENTA_E_NOVE_FOOD, aba: "importacoes", rotuloAcao: "Ver cobertura" });
  const div = serie.filter((x) => x.diferencaRepasseCentavos);
  if (div.length) lista.push({ nivel: "alerta", texto: `${div.length} dia(s) em que o resultado apurado não fecha com o repasse informado.`, aba: "divergencias", rotuloAcao: "Ver composição" });
  for (const p of d.pendencias ?? []) if (!["REPASSE_99FOOD_EM_CONFERENCIA"].includes(p.codigo)) lista.push({ nivel: NIVEL_PENDENCIA[p.codigo] ?? "info", texto: p.mensagem, aba: "divergencias", rotuloAcao: "Ver" });
  return lista;
}
function visao99(d, f, ctx) {
  const filtrado = !!(f.inicio || f.fim);
  const serie = recortar(d.serieDiaria ?? [], f).filter((x) => x.aplicado);
  const { t: pt, dv, rz } = resumo(d);
  const bruto = pt?.brutoCentavos ?? null, com = pt?.comissoesCentavos ?? null, tx = pt?.taxasCentavos ?? null, mk = pt?.marketingCentavos ?? null;
  const res = pt?.resultadoPreliminarCentavos ?? null, rep = pt?.repasseInformadoCentavos ?? null, rec = pt?.recompensasCentavos ?? null;
  const pedidos = pt?.pedidos ?? null;
  const deducoes = dv.deducoesCentavos ?? null;
  return `${alertas(alertas99(d, serie, ctx))}${filtrado ? '<p class="nota nota--periodo">Período filtrado: somam só os dias aplicados dentro dele.</p>' : ""}${faixaKpis([
    kpi({ rotulo: "Vendas de itens (bruto)", valor: bruto, destaque: true }), kpi({ rotulo: "Resultado apurado", valor: res, ajuda: "Vendas − taxas de processamento − comissões − marketing. Preliminar: pode mudar quando a diferença para o repasse for explicada." }),
    kpi({ rotulo: "Pedidos", valor: typeof pedidos === "number" ? String(pedidos) : null }), kpi({ rotulo: "Ticket médio", valor: dv.ticketCentavos ?? null, nota: "Vendas ÷ pedidos" }),
    kpi({ rotulo: "Deduções efetivas", valor: deducoes === null ? null : pc(rz.deducaoEfetivaCentesimos), nota: deducoes === null ? "" : `${moeda(deducoes)} em taxas, comissões e marketing` }),
    kpi({ rotulo: "Repasse informado", valor: rep, ajuda: "Informado pela 99Food, sem data de pagamento: não é recebível confirmado nem crédito bancário." }),
  ], "Indicadores da 99Food")}
<div class="grade-2">${graficoEvolucao({ titulo: "Vendas por dia", descricao: "Toque numa coluna para detalhar o dia.", serie: serie.map((x) => ({ data: x.data, valor: x.brutoCentavos })), competencia: d.competencia, classe: "noventa", rotuloValor: "Vendas" })}
${typeof bruto === "number" && bruto > 0 ? cascata({ titulo: "Das vendas ao resultado apurado", passos: [{ rotulo: "Vendas de itens", centavos: bruto, centesimos: 10000, tipo: "total" }, { rotulo: "Taxa de processamento", centavos: tx, centesimos: rz.taxasCentesimos, tipo: "menos" }, { rotulo: "Comissões", centavos: com, centesimos: rz.comissoesCentesimos, tipo: "menos" }, { rotulo: "Marketing", centavos: mk, centesimos: rz.marketingCentesimos, tipo: "menos" }, { rotulo: "Resultado apurado", centavos: res, centesimos: rz.resultadoCentesimos, tipo: "total" }], nota: `Recompensas (${typeof rec === "number" ? moeda(rec) : "não informadas"}) ficam em conferência: só entram aqui quando se confirmar como compõem as vendas ou o repasse.` }) : semDados("Das vendas ao resultado", "Sem vendas aplicadas no período.")}</div>${comparacaoFonte({ dados: ctx.comparacao, erro: ctx.comparacaoErro })}`;
}
function vendas99(d, f) {
  const serie = recortar(d.serieDiaria ?? [], f);
  const ap = serie.filter((x) => x.aplicado);
  const { t, dv } = resumo(d);
  const pedidos = typeof t?.pedidos === "number" ? String(t.pedidos) : null;
  return `${faixaKpis([kpi({ rotulo: "Pedidos", valor: pedidos }), kpi({ rotulo: "Vendas de itens", valor: t?.brutoCentavos ?? null }), kpi({ rotulo: "Ticket médio", valor: dv.ticketCentavos ?? null })], "Indicadores de vendas")}
<section class="card"><h2>Vendas por dia</h2>${tabela({ legenda: "Vendas diárias da 99Food", linhas: serie, gaveta: (l) => l.data, vazio: "Nenhum dia do relatório oficial neste período.",
    colunas: [{ t: "Dia", f: (l) => esc(dataBR(l.data)) }, { t: "Pedidos", num: true, f: (l) => String(l.pedidos) }, { t: "Vendas", num: true, f: (l) => valor(l.brutoCentavos) }, { t: "Situação", f: (l) => celulaSituacao(l.situacao) }],
    rodape: ["Total (aplicados)", pedidos ?? "—", valor(t?.brutoCentavos ?? null), ""] })}</section>`;
}
function taxas99(d, f) {
  const serie = recortar(d.serieDiaria ?? [], f).filter((x) => x.aplicado);
  const { t, rz } = resumo(d);
  const bruto = t?.brutoCentavos ?? null, com = t?.comissoesCentavos ?? null, tx = t?.taxasCentavos ?? null;
  return `${faixaKpis([kpi({ rotulo: "Comissões", valor: com, nota: `${pc(rz.comissoesCentesimos)} das vendas` }), kpi({ rotulo: "Taxa de processamento", valor: tx, nota: `${pc(rz.taxasCentesimos)} das vendas` })], "Indicadores de taxas")}
<section class="card"><h2>Taxas por dia</h2>${tabela({ legenda: "Taxas diárias da 99Food", linhas: serie, gaveta: (l) => l.data, vazio: "Sem dias aplicados neste período.",
    colunas: [{ t: "Dia", f: (l) => esc(dataBR(l.data)) }, { t: "Vendas", num: true, f: (l) => valor(l.brutoCentavos) }, { t: "Comissões", num: true, f: (l) => valor(l.comissoesCentavos) }, { t: "Processamento", num: true, f: (l) => valor(l.taxasCentavos) }, { t: "% das vendas", num: true, f: (l) => esc(pc(l.custosPlataformaCentesimos)) }],
    rodape: ["Total", valor(bruto), valor(com), valor(tx), esc(pc(rz.custosPlataformaCentesimos))] })}</section>`;
}
function promocoes99(d, f) {
  const serie = recortar(d.serieDiaria ?? [], f).filter((x) => x.aplicado);
  const mk = d.periodo?.totais?.marketingCentavos ?? null, rec = d.periodo?.totais?.recompensasCentavos ?? null;
  return `${faixaKpis([kpi({ rotulo: "Marketing", valor: mk, ajuda: "Despesa de marketing informada pela 99Food (dedução do resultado apurado)." }), kpi({ rotulo: "Recompensas (em conferência)", valor: rec, ajuda: "Informadas pela plataforma. Não entram na DRE até confirmar como compõem as vendas ou o repasse." })], "Indicadores de marketing")}
<p class="nota">O relatório da 99Food não separa promoções custeadas pela loja das custeadas pela plataforma: essa abertura <strong>depende de um relatório que ainda não é importado</strong>.</p>
<section class="card"><h2>Marketing e recompensas por dia</h2>${tabela({ legenda: "Marketing diário da 99Food", linhas: serie, gaveta: (l) => l.data, vazio: "Sem dias aplicados neste período.",
    colunas: [{ t: "Dia", f: (l) => esc(dataBR(l.data)) }, { t: "Marketing", num: true, f: (l) => valor(l.marketingCentavos) }, { t: "Recompensas", num: true, f: (l) => valor(l.recompensasCentavos) }], rodape: ["Total", valor(mk), valor(rec)] })}</section>`;
}
function repasses99(d, f) {
  const serie = recortar(d.serieDiaria ?? [], f).filter((x) => x.aplicado);
  return `${faixaKpis([kpi({ rotulo: "Repasse informado", valor: d.periodo?.totais?.repasseInformadoCentavos ?? null, ajuda: "Sem data de pagamento no relatório: não é recebível nem depósito." }), kpi({ rotulo: "Resultado apurado", valor: d.periodo?.totais?.resultadoPreliminarCentavos ?? null })], "Indicadores de repasses")}
<p class="nota">A 99Food informa o repasse por dia, mas não a data do pagamento nem o ciclo. Por isso nada aqui é tratado como <strong>a receber</strong> ou <strong>recebido</strong> até haver evidência no extrato.</p>
<section class="card"><h2>Repasse por dia</h2>${tabela({ legenda: "Repasse informado por dia", linhas: serie, gaveta: (l) => l.data, vazio: "Sem dias aplicados neste período.",
    colunas: [{ t: "Dia", f: (l) => esc(dataBR(l.data)) }, { t: "Resultado apurado", num: true, f: (l) => valor(l.resultadoPreliminarCentavos) }, { t: "Repasse informado", num: true, f: (l) => valor(l.repasseInformadoCentavos) }], rodape: ["Total", valor(d.periodo?.totais?.resultadoPreliminarCentavos ?? null), valor(d.periodo?.totais?.repasseInformadoCentavos ?? null)] })}</section>`;
}
function divergencias99(d, f) {
  const serie = recortar(d.serieDiaria ?? [], f).filter((x) => x.aplicado && x.diferencaRepasseCentavos);
  const dv = d.periodo?.derivados ?? {};
  return `${faixaKpis([kpi({ rotulo: "Dias com diferença", valor: typeof dv.diasComDiferenca === "number" ? String(dv.diasComDiferenca) : null }), kpi({ rotulo: "Soma absoluta das diferenças", valor: dv.diferencaAbsolutaCentavos ?? null, ajuda: "Soma dos módulos das diferenças diárias. Não é receita nem despesa." })], "Indicadores de divergência")}
<p class="nota">Diferença = resultado apurado (vendas − processamento − comissões − marketing) − repasse informado. É só <strong>conferência</strong>: nenhum lançamento compensatório é criado.</p>
<section class="card"><h2>Composição por dia</h2>${tabela({ legenda: "Dias com diferença de repasse da 99Food", linhas: serie, gaveta: (l) => l.data, vazio: "Nenhum dia com diferença no período: o repasse informado fecha com o resultado apurado.",
    colunas: [{ t: "Dia", f: (l) => esc(dataBR(l.data)) }, { t: "Vendas", num: true, f: (l) => valor(l.brutoCentavos) }, { t: "− Processamento", num: true, f: (l) => valor(l.taxasCentavos) }, { t: "− Comissões", num: true, f: (l) => valor(l.comissoesCentavos) }, { t: "− Marketing", num: true, f: (l) => valor(l.marketingCentavos) }, { t: "= Apurado", num: true, f: (l) => valor(l.resultadoPreliminarCentavos) }, { t: "Repasse informado", num: true, f: (l) => valor(l.repasseInformadoCentavos) }, { t: "Diferença", num: true, f: (l) => valor(l.diferencaRepasseCentavos) }] })}</section>
${(d.pendencias ?? []).length ? `<section class="card card--alertas"><h2>Pendências</h2><ul class="lista-simples">${d.pendencias.map((p) => `<li><span>${esc(p.mensagem)}</span>${p.valorCentavos ? valor(p.valorCentavos) : ""}</li>`).join("")}</ul></section>` : ""}`;
}

// ------------------------------------------------------------------------------------------------- composição da página
// 04/12 — Central iFood MULTILOJA: a unidade pode ter mais de uma loja no iFood (ex.: Sanduíches e Saladas). Os números de cada
// loja vêm prontos do servidor (id oficial da loja no relatório); o Consolidado é a soma. Dia sem relatório da loja = sem dados (nunca zero).
const lojasIfood = (d) => (d.canal === "IFOOD" && Array.isArray(d.lojas) ? d.lojas.filter((l) => l.loja) : []);
const rotuloDaLoja = (l) => l.nome ?? l.loja;
export function seletorDeLoja(d, atual) {
  const lojas = lojasIfood(d);
  if (lojas.length < 2) return "";
  const botao = (k, t) => `<button type="button" data-loja-ifood="${esc(k)}"${k === (atual ?? "") ? ' aria-current="page"' : ""}>${esc(t)}</button>`;
  return `<nav class="abas abas--botoes abas--lojas" aria-label="Lojas do iFood">${botao("", "Consolidado")}${lojas.map((l) => botao(l.loja, rotuloDaLoja(l))).join("")}</nav>`;
}
/** Consolidado: uma linha por loja; loja sem relatório em algum dia aparece como PARCIAL (ausente não é zero). */
function porLojaIfood(d) {
  const lojas = lojasIfood(d);
  if (lojas.length < 2) return "";
  const parcial = (l) => (l.cobertura?.diasSemDados?.length ? `<span class="selo selo--alerta">Parcial: ${l.cobertura.diasSemDados.length} dia(s) sem relatório</span>` : '<span class="selo selo--ok">Completa</span>');
  return `<section class="card"><div class="card-topo"><h2>Faturamento por loja</h2></div>${tabela({
    legenda: "Faturamento por loja", vazio: "Sem lojas com relatório no período.",
    colunas: [
      { t: "Loja", f: (l) => `<button type="button" class="botao-link" data-loja-ifood="${esc(l.loja)}">${esc(rotuloDaLoja(l))}</button>` },
      { t: "Faturamento", num: true, f: (l) => valor(l.totais?.brutoCentavos ?? null) },
      { t: "Pedidos", num: true, f: (l) => (l.totais ? String(l.totais.pedidos) : "Sem dados") },
      { t: "Ticket médio", num: true, f: (l) => valor(l.totais?.ticketMedioCentavos ?? null) },
      { t: "Líquido", num: true, f: (l) => valor(l.totais?.liquidoCentavos ?? null) },
      { t: "Cobertura", f: parcial },
    ],
    linhas: lojas,
  })}<p class="nota">O Consolidado é a soma das lojas. Ticket médio consolidado = faturamento ÷ pedidos (não a média dos tickets). Repasse não é faturamento.</p></section>`;
}
// Calendário de cobertura da loja: o mês inteiro, dia a dia. Sem relatório = sem dados (nunca zero).
const COBERTURA_DA_LOJA = Object.freeze({
  VERDE: { glifo: "✓", rotulo: "Aplicado ao Financeiro", classe: "ok" },
  AZUL: { glifo: "✚", rotulo: "Importado, ainda não aplicado", classe: "info" },
  CINZA: { glifo: "○", rotulo: "Sem relatório desta loja", classe: "neutro" },
});
function calendarioDaLoja(l) {
  const c = l.cobertura ?? {};
  const naoAplicados = new Set(c.diasNaoAplicados ?? []);
  const comDados = new Set(c.diasComDados ?? []);
  const serie = new Map((l.serieDiaria ?? []).map((x) => [x.data, x]));
  const dias = [...new Set([...(c.diasComDados ?? []), ...(c.diasSemDados ?? [])])].sort()
    .map((data) => ({ data, cor: !comDados.has(data) ? "CINZA" : naoAplicados.has(data) ? "AZUL" : "VERDE", pedidos: serie.get(data)?.pedidos ?? null }));
  if (!dias.length) return "";
  const n = (cor) => dias.filter((d) => d.cor === cor).length;
  const titulo = `Cobertura — ${rotuloDaLoja(l)}`;
  return `<section class="card cobertura" aria-label="${esc(titulo)}"><h3>${esc(titulo)}</h3>
<p class="nota">${n("VERDE")} dia(s) aplicado(s) · ${n("AZUL")} importado(s) e não aplicado(s) · ${n("CINZA")} sem relatório desta loja.</p>
${calendarioSimples({ dias, mapa: COBERTURA_DA_LOJA, titulo, atributo: "data-cal-loja", rotuloDoDia: (d) => `${dataBR(d.data)}: ${COBERTURA_DA_LOJA[d.cor].rotulo}${d.pedidos === null ? "" : `; ${d.pedidos} pedido(s)`}`, conteudoDoDia: (d) => (d.pedidos === null ? "" : `<span class="cal-valor">${d.pedidos}</span>`) })}</section>`;
}

/** Pendências de classificação DESTA loja, uma por registro (loja + id do saldo), com o ciclo de repasse que cada uma retém. */
function pendenciasDaLoja(l, ctx) {
  const lista = l.pendenciasDeClassificacao ?? [];
  if (!lista.length) return "";
  const pode = tem(ctx.permissoes, "financeiro_v2.configurar");
  const item = (x) => `<li class="pendencia-loja"><p class="nota">${x.data ? esc(dataBR(x.data)) : "Sem data"}${x.idSaldo ? ` · id do saldo ${esc(x.idSaldo)}` : ""}${x.cicloInicio ? ` · ciclo ${esc(dataBR(x.cicloInicio))} a ${esc(dataBR(x.cicloFim ?? x.cicloInicio))}` : ""}${x.repassePrevisto ? ` · retém o repasse de ${esc(dataBR(x.repassePrevisto))}` : ""}</p>${formularioDeClassificacao(x, l.categoriasPermitidas ?? [], pode)}</li>`;
  return `<section class="card"><div class="card-topo"><h2>Pendências de classificação — ${esc(rotuloDaLoja(l))}</h2></div>
<p class="nota">Cada lançamento é classificado individualmente (registro desta loja). Enquanto não for, ele e o ciclo de repasse de que depende ficam retidos; o resto da loja e as outras lojas são aplicados normalmente.</p>
<ul class="lista-simples">${lista.map(item).join("")}</ul></section>`;
}

/** Aplicar dali mesmo: abre a prévia oficial da conciliação (a mesma da aba Importações), que diz o que entra e o que fica retido. */
function aplicacaoDaLoja(l, ctx) {
  const naoAplicados = l.cobertura?.diasNaoAplicados?.length ?? 0;
  const pendentes = l.pendenciasDeClassificacao?.length ?? 0;
  const situacao = naoAplicados ? `${naoAplicados} dia(s) importado(s) e ainda não aplicado(s).` : "Todos os dias importados desta loja estão aplicados.";
  const botao = l.importacaoParaAplicar && tem(ctx.permissoes, "financeiro_v2.aplicar")
    ? `<button type="button" class="botao" data-detalhe="conciliacao-ifood:${esc(l.importacaoParaAplicar)}">Conferir e aplicar ao Financeiro</button>`
    : l.importacaoParaAplicar ? '<p class="nota">Aplicar exige a permissão "Aplicar".</p>' : "";
  return `<section class="card"><div class="card-topo"><h2>Aplicação ao Financeiro</h2></div><p>${esc(situacao)}${pendentes ? ` ${pendentes} lançamento(s) aguardando classificação ficam retidos.` : ""}</p>
<p class="nota">A prévia mostra, loja por loja, o que entra e o que fica retido. Nada é aplicado sem conferir.</p>${botao}</section>`;
}

/** Visão de UMA loja: os mesmos indicadores do Consolidado, só com os registros desta loja, e as ações da loja. */
function painelDaLoja(l, ctx) {
  const t = l.totais;
  const avisos = [
    ...(l.cobertura?.diasSemDados?.length ? [{ nivel: "alerta", texto: `${l.cobertura.diasSemDados.length} dia(s) sem relatório desta loja (${faixas(l.cobertura.diasSemDados).slice(0, 4).join(", ")}): sem dados, não zero.` }] : []),
    ...(l.cobertura?.diasNaoAplicados?.length ? [{ nivel: "alerta", texto: `${l.cobertura.diasNaoAplicados.length} dia(s) importado(s) e ainda não aplicado(s): fora dos totais abaixo.` }] : []),
    ...(l.pendencias ?? []).filter((p) => p.codigo !== "LANCAMENTO_SEM_CLASSIFICACAO" || !(l.pendenciasDeClassificacao ?? []).length).map((p) => ({ nivel: "info", texto: p.mensagem })),
  ];
  const kpis = faixaKpis([
    kpi({ rotulo: "Faturamento bruto do mês", valor: t?.brutoCentavos ?? null, destaque: true, ajuda: "Produtos + entrega paga pela loja, pelo relatório oficial desta loja (dias aplicados da competência)." }),
    kpi({ rotulo: "Líquido informado", valor: t?.liquidoCentavos ?? null }),
    kpi({ rotulo: "Pedidos", valor: t ? String(t.pedidos) : null, nota: t ? `${t.cancelamentos} cancelado(s)` : "" }),
    kpi({ rotulo: "Ticket médio", valor: t?.ticketMedioCentavos ?? null, nota: "Faturamento ÷ pedidos da loja" }),
    kpi({ rotulo: "Comissões", valor: t?.comissoesCentavos ?? null }),
    kpi({ rotulo: "Repasse previsto", valor: t?.repassePrevistoCentavos ?? null, nota: t?.repasseRealizadoCentavos === null || t?.repasseRealizadoCentavos === undefined ? "Recebido: sem registro" : `Recebido ${moeda(t.repasseRealizadoCentavos)}` }),
  ], `Indicadores de ${rotuloDaLoja(l)}`);
  const serie = tabela({
    legenda: `Vendas e pedidos por dia — ${rotuloDaLoja(l)}`, vazio: "Sem relatório desta loja na competência.",
    colunas: [{ t: "Dia", f: (x) => esc(dataBR(x.data)) }, { t: "Pedidos", num: true, f: (x) => String(x.pedidos) }, { t: "Cancelados", num: true, f: (x) => String(x.cancelamentos ?? 0) }, { t: "Faturamento", num: true, f: (x) => valor(x.brutoCentavos) }, { t: "Líquido", num: true, f: (x) => valor(x.liquidoCentavos) }, { t: "Situação", f: (x) => (x.aplicado ? "Aplicado" : "Importado, não aplicado") }],
    linhas: l.serieDiaria ?? [],
  });
  const repasses = tabela({
    legenda: "Conferência dos repasses do iFood para esta loja", vazio: "Nenhum repasse desta loja no período.",
    colunas: [{ t: "Apuração", f: (r) => `${esc(dataBR(r.apuracaoInicio))} a ${esc(dataBR(r.apuracaoFim))}` }, { t: "Previsto para", f: (r) => esc(dataBR(r.dataPrevista)) }, { t: "Previsto", num: true, f: (r) => valor(r.previstoCentavos) }, { t: "Recebido", num: true, f: (r) => (r.realizadoCentavos === null ? "Sem registro" : valor(r.realizadoCentavos)) }, { t: "Diferença", num: true, f: (r) => (r.diferencaCentavos === null || r.diferencaCentavos === undefined ? "—" : valor(r.diferencaCentavos)) }, { t: "Situação", f: (r) => esc(r.situacao) }],
    linhas: l.repasses ?? [],
  });
  const historico = tabela({
    legenda: "Histórico de arquivos desta loja", vazio: "Nenhuma importação desta loja.",
    colunas: [{ t: "Período", f: (i) => `${esc(dataBR(i.periodoInicio))} a ${esc(dataBR(i.periodoFim))}` }, { t: "Registros", num: true, f: (i) => String(i.registros) }, { t: "Situação", f: (i) => esc(i.estado) }],
    linhas: l.importacoes ?? [],
  });
  return `${alertas(avisos)}${kpis}${aplicacaoDaLoja(l, ctx)}${pendenciasDaLoja(l, ctx)}${calendarioDaLoja(l)}${serie}${repasses}${historico}<p><button type="button" class="botao" data-aba-canal="importacoes">Importar relatório desta loja</button></p>`;
}

export function plataformaNova(d, ctx = {}) {
  const ifood = d.canal === "IFOOD";
  const nome = ifood ? "iFood" : "99Food";
  const rota = ifood ? "ifood" : "noventa-e-nove-food";
  const abas = ifood ? ABAS_IFOOD : ABAS_99FOOD;
  const aba = abas.some(([k]) => k === ctx.aba) ? ctx.aba : "visao";
  const f = ctx.periodo ?? {};
  const [rs, cs] = SITUACAO[d.situacao] ?? [d.situacao, "neutro"];
  const contexto = { ...ctx, hoje: ctx.hoje ?? hojeSP() };
  const semFonte = d.dependeDeRelatorioOficial || (!d.totais && !(d.serieDiaria ?? []).length);
  const lojaAtual = ifood ? lojasIfood(d).find((l) => l.loja === ctx.loja) ?? null : null;
  let corpo;
  if (aba === "importacoes") corpo = `${lojaAtual ? `<p class="nota">Arquivos enviados aqui são conferidos com a loja <strong>${esc(rotuloDaLoja(lojaAtual))}</strong> pelo conteúdo (loja do relatório). Arquivo de outra loja é recusado, com indicação da aba certa.</p>` : lojasIfood(d).length > 1 ? '<p class="nota">A loja de cada arquivo é identificada pelo conteúdo do relatório, nunca pelo nome do arquivo.</p>' : ""}${importacoesPlataforma(d, contexto, nome)}`;
  else if (lojaAtual && aba !== "conciliacao") corpo = painelDaLoja(lojaAtual, contexto);
  else if (aba === "conciliacao" && ifood) corpo = conciliacaoPlataforma(d, contexto, ifood, nome);
  else if (aba === "repasses") corpo = repassesPlataforma(d, ifood, contexto);
  else if (semFonte && aba !== "repasses") corpo = `${alertas((d.pendencias ?? []).map((p) => ({ nivel: NIVEL_PENDENCIA[p.codigo] ?? "info", texto: p.mensagem })))}${ausenciaDeCobertura(`Ainda não há dados oficiais ${ifood ? "do iFood" : "da 99Food"} aplicados nesta competência. Nenhum número é presumido.`, RELATORIO[d.canal])}<p><button type="button" class="botao" data-aba-canal="importacoes">Ir para Importações e Cobertura</button></p>`;
  else if (aba === "vendas") corpo = ifood ? vendasIfood(d, f) : vendas99(d, f);
  else if (aba === "taxas") corpo = ifood ? taxasIfood(d, f) : taxas99(d, f);
  else if (aba === "promocoes") corpo = ifood ? promocoesIfood(d, f) : promocoes99(d, f);
  else if (aba === "divergencias") corpo = divergencias99(d, f);
  else corpo = ifood ? `${visaoIfood(d, f, contexto)}${porLojaIfood(d)}` : visao99(d, f, contexto);
  const filtro = aba === "importacoes" || aba === "conciliacao" ? "" : filtroDePeriodo(rota, aba, f, d.competencia);
  return `${cabecalhoFonte({ titulo: nome, subtitulo: `${esc(d.fonteOficial ?? "Fonte oficial")} · ${esc(d.competencia ?? "")}`, selos: selo(rs, cs) })}
${ifood ? seletorDeLoja(d, lojaAtual?.loja ?? "") : ""}${abasFonte(abas, aba, nome)}${filtro}<div class="fonte-corpo" data-fonte="${esc(rota)}" data-aba="${esc(aba)}">${corpo}</div>`;
}

/** Gaveta lateral de um dia (iFood ou 99Food): todos os componentes do dia, como vieram do relatório oficial. */
export function gavetaDiaPlataforma(d, data) {
  const x = (d.serieDiaria ?? []).find((s) => s.data === data);
  if (!x) return gaveta({ titulo: dataBR(data), subtitulo: "Sem registro deste dia na fonte oficial.", notas: ["Ausência de dado não significa faturamento zero. Importe o relatório oficial que cobre este dia."] });
  const ifood = d.canal === "IFOOD";
  const v = (c) => valor(c);
  const linhas = ifood ? [
    ["Pedidos", String(x.pedidos)], ["Cancelamentos", String(x.cancelamentos)], ["Produtos", v(x.produtosCentavos)], ["Entrega (paga pela loja)", v(x.entregasCentavos)], ["Faturamento bruto", v(x.brutoCentavos)],
    ["Promoções da loja", v(x.promocoesLojaCentavos)], ["Promoções do iFood (informativo)", v(x.promocoesIfoodCentavos)], ["Subsídios da rede (informativo)", v(x.promocoesRedeCentavos)], ["Subsídios da indústria (informativo)", v(x.promocoesIndustriaCentavos)], ["Comissões", v(x.comissoesCentavos)], ["Taxa de transação", v(x.taxasCentavos)],
    ["Entrega sob demanda", v(x.entregaSobDemandaCentavos)], ["Anúncios", v(x.anunciosCentavos)], ["Outros classificados", v(x.classificadosCentavos)], ["Líquido informado", v(x.liquidoCentavos)], ["Situação", celulaSituacao(x.situacao)],
  ] : [
    ["Pedidos", String(x.pedidos)], ["Vendas de itens", v(x.brutoCentavos)], ["Taxa de processamento", v(x.taxasCentavos)], ["Comissões", v(x.comissoesCentavos)], ["Marketing", v(x.marketingCentavos)], ["Recompensas (em conferência)", v(x.recompensasCentavos)],
    ["Resultado apurado", v(x.resultadoPreliminarCentavos)], ["Repasse informado", v(x.repasseInformadoCentavos)], ["Diferença", v(x.diferencaRepasseCentavos)], ["Situação", celulaSituacao(x.situacao)],
  ];
  return gaveta({ titulo: `${ifood ? "iFood" : "99Food"} · ${dataBR(data)}`, subtitulo: x.aplicado ? "Dia aplicado ao Financeiro." : "Dia importado e ainda NÃO aplicado: não entra nos totais.", linhas, notas: ["Valores do relatório oficial; o detalhamento por pedido depende do arquivo original já importado."] });
}
