// Central analítica do SWF — operação presencial da Subway (30/11/2026). Só apresentação sobre `/conferencia-swf` e `/sangrias-swf`.
// Regras: só o Balcão do relatório 76 é faturamento pelo SWF e vem como TOTAL DO PERÍODO (nunca repartido por dia); o relatório 45
// é controle diário de todos os canais (não é faturamento); iFood/99Food no SWF são só conferência. Ausência ≠ zero.
import { dataBR, esc, moeda } from "./formatar.js";
import { calendarioCanal } from "./telasCalendarioCanais.js";
import { coberturaDaFonte, importacoesDoCanal } from "./telasImportacoesCanais.js";
import { faixas } from "./telasFontePlataforma.js";
import {
  abasFonte, alertas, ausenciaDeCobertura, cabecalhoFonte, comparacaoFonte, composicao, faixaKpis, graficoEvolucao, kpi, pc, selo, tabela, valor,
} from "./telasFontes.js";

export const ABAS_SWF = Object.freeze([["visao", "Visão Geral"], ["presencial", "Faturamento Presencial"], ["formas", "Formas de Pagamento"], ["sangrias", "Sangrias e Reforços"], ["caixa", "Controle de Caixa"], ["conferencia", "Conferência de Canais"], ["importacoes", "Importações e Cobertura"]]);
const SITUACAO_BALCAO = Object.freeze({ APLICADO: ["Aplicado ao Financeiro", "ok"], PROPOSTA_ABERTA: ["Proposta aguardando aplicação", "alerta"], REJEITADO: ["Proposta rejeitada", "erro"], SEM_PROPOSTA: ["Sem proposta", "neutro"] });
const COMPARACAO = Object.freeze({ CONFERE: ["Confere", "ok"], PENDENTE_DE_INVESTIGACAO: ["Pendente de investigação", "alerta"] });
const GRUPO = Object.freeze({ RECEBIDO_PELA_LOJA: "Recebido pela loja", PLATAFORMA_IFOOD: "Pago no app do iFood", PLATAFORMA_99FOOD: "Pago no app da 99Food" });
const FORMA = Object.freeze({ DINHEIRO: "Dinheiro", PIX: "Pix", DEBITO: "Débito", CREDITO: "Crédito", VALE: "Vale / voucher", CARTAO_NAO_IDENTIFICADO: "Cartão (tipo não identificado)", OUTRA: "Outras formas" });
const REL = Object.freeze({ 76: "relatório 76 do SWF (vendas por canais)", 45: "relatório 45 do SWF (análise de faturamento por dia)", 3: "relatório 03 do SWF (faturamento por tipo de pagamento)" });

const periodo = (p) => `${dataBR(p.periodoInicio)} a ${dataBR(p.periodoFim)}`;
const aplicados = (d) => d.periodos.filter((p) => p.balcao.situacao === "APLICADO");
const diasDoMes = (mes) => new Date(Number(mes.slice(0, 4)), Number(mes.slice(5)), 0).getDate();

function alertasSwf(d, ctx) {
  const lista = [];
  if (!d.importado) return [{ nivel: "alerta", texto: "Nenhum relatório do SWF importado neste mês. Nada é presumido.", relatorio: REL[76], aba: "importacoes", rotuloAcao: "Ir para Importações" }];
  for (const p of d.periodos.filter((x) => x.balcao.situacao !== "APLICADO")) lista.push({ nivel: "alerta", texto: `Balcão de ${periodo(p)}: ${(SITUACAO_BALCAO[p.balcao.situacao] ?? [p.balcao.situacao])[0].toLowerCase()} (${moeda(p.balcao.valorCentavos)}). Não entra nos totais enquanto não for aplicado.`, aba: "presencial", rotuloAcao: "Ver" });
  const pend = d.periodos.flatMap((p) => p.comparacoes.filter((c) => c.situacao !== "CONFERE").map((c) => ({ ...c, periodo: periodo(p) })));
  if (pend.length) lista.push({ nivel: "alerta", texto: `${pend.length} conferência(s) entre relatórios com diferença pendente de investigação. A causa não é presumida.`, aba: "conferencia", rotuloAcao: "Ver conferências" });
  const faltam45 = d.periodos.filter((p) => p.diasDo45 < p.diasNoPeriodo);
  for (const p of faltam45) lista.push({ nivel: "info", texto: `Relatório 45 cobre ${p.diasDo45} de ${p.diasNoPeriodo} dia(s) de ${periodo(p)}: o controle diário está incompleto.`, relatorio: REL[45], aba: "importacoes", rotuloAcao: "Ver cobertura" });
  for (const p of d.periodos.filter((x) => !x.formas && !x.formasEmPeriodoMaior)) lista.push({ nivel: "info", texto: `Sem o ${REL[3]} de ${periodo(p)}: não há formas de pagamento para conferir o Balcão.`, relatorio: REL[3], aba: "importacoes", rotuloAcao: "Ver cobertura" });
  const dias = (d.dias ?? []).filter((x) => !x.fecha);
  if (dias.length) lista.push({ nivel: "alerta", texto: `${dias.length} dia(s) do relatório 45 em que a composição não fecha com o faturamento (${faixas(dias.map((x) => x.data)).slice(0, 3).join(", ")}).`, aba: "caixa", rotuloAcao: "Ver dias" });
  return lista;
}

function visao(d, ctx) {
  const ap = aplicados(d);
  const r = d.resumo ?? {}; // números do período calculados no servidor
  const balcao = r.balcaoAplicadoCentavos ?? null, total76 = r.total76Centavos ?? null, controle = r.controleDiarioCentavos ?? null;
  const dias = d.dias ?? [];
  const kpis = faixaKpis([
    kpi({ rotulo: "Faturamento do Balcão", valor: balcao, destaque: true, nota: ap.length ? `${ap.length} período(s) aplicado(s)` : "Nenhum período aplicado", ajuda: "Só o Balcão do relatório 76 é faturamento pelo SWF. É um total do período: o relatório não traz o valor de cada dia." }),
    kpi({ rotulo: "Total do relatório 76", valor: total76, nota: "Todos os canais do SWF (controle)", ajuda: "Soma de Balcão, iFood e 99Food no SWF. Só iFood/99Food oficiais são receita dessas plataformas." }),
    kpi({ rotulo: "Controle diário (45)", valor: controle, nota: `${dias.length} de ${diasDoMes(d.mes)} dia(s) do mês`, ajuda: "Total de todos os canais por dia do relatório 45. É controle, não faturamento." }),
    kpi({ rotulo: "Períodos importados", valor: String(d.periodos.length), nota: d.periodos.length ? `${ap.length} aplicado(s)` : "" }),
  ], "Indicadores do SWF");
  if (!d.importado) return `${alertas(alertasSwf(d, ctx))}${kpis}${ausenciaDeCobertura("Nenhum relatório do SWF importado neste mês. Ausência de dados não é faturamento zero.", REL[76])}`;
  const grafico = dias.length ? graficoEvolucao({ titulo: "Controle diário — todos os canais (relatório 45)", descricao: "Controle do dia, não faturamento. Toque numa coluna para detalhar.", serie: dias.map((x) => ({ data: x.data, valor: x.faturamentoTodosCanaisCentavos })), competencia: d.mes, classe: "swf", rotuloValor: "Todos os canais" }) : ausenciaDeCobertura("Relatório 45 não importado neste mês: sem controle diário.", REL[45]);
  const cc = r.composicao?.porCanalCentavos ?? {}, ct = r.composicao?.porCanalCentesimos ?? {};
  const comp = composicao({
    titulo: "Canais no relatório 76", base: total76, partes: [
      { rotulo: "Balcão (faturamento SWF)", centavos: cc.BALCAO ?? null, centesimos: ct.BALCAO, classe: 0 },
      { rotulo: "iFood no SWF (só conferência)", centavos: cc.IFOOD ?? null, centesimos: ct.IFOOD, classe: 1 }, { rotulo: "99Food no SWF (só conferência)", centavos: cc.NOVENTA_E_NOVE_FOOD ?? null, centesimos: ct.NOVENTA_E_NOVE_FOOD, classe: 3 }],
    nota: ap.length ? "Períodos aplicados." : "Nenhum período aplicado ainda: números do que foi importado.",
  });
  return `${alertas(alertasSwf(d, ctx))}${kpis}<div class="grade-2">${grafico}${comp}</div>${comparacaoFonte({ dados: ctx.comparacao, erro: ctx.comparacaoErro })}`;
}

function presencial(d, ctx) {
  if (!d.importado) return ausenciaDeCobertura("Nenhum relatório 76 importado neste mês.", REL[76]);
  const tab = tabela({
    legenda: "Balcão por período do relatório 76", linhas: d.periodos,
    colunas: [
      { t: "Período", f: (p) => `<strong>${esc(periodo(p))}</strong>` },
      { t: "Vendas", num: true, f: (p) => String(p.balcao.quantidade) },
      { t: "Balcão", num: true, f: (p) => valor(p.balcao.valorCentavos) },
      { t: "Ticket médio", num: true, f: (p) => valor(p.balcao.ticketCentavos ?? null) },
      { t: "Situação", f: (p) => { const [r, c] = SITUACAO_BALCAO[p.balcao.situacao] ?? [p.balcao.situacao, "neutro"]; return selo(r, c); } },
    ],
  });
  return `<p class="aviso">O Balcão vem do relatório 76 como <strong>total do período</strong>. O SWF não informa o valor de cada dia, então o Financeiro <strong>não reparte</strong> o período em dias: o controle diário (relatório 45) fica em Controle de Caixa e não é faturamento.</p>${tab}${calendarioCanal(ctx.calendario, { selecionado: ctx.calDia ?? null, erro: ctx.calendarioErro ?? null })}`;
}

function formas(d) {
  const com = d.periodos.filter((p) => p.formas);
  if (!com.length) return ausenciaDeCobertura("Nenhum relatório 03 (formas de pagamento) importado para os períodos do mês.", REL[3]);
  return com.map((p) => {
    const f = p.formas;
    const linhas = f.linhas ?? [];
    const tab = tabela({
      legenda: `Formas de pagamento de ${periodo(p)}`, linhas: linhas.length ? linhas : (f.grupos ?? []).map((g) => ({ ...g, forma: null })),
      colunas: [{ t: "Grupo", f: (x) => esc(GRUPO[x.grupo] ?? x.grupo) }, { t: "Forma", f: (x) => (x.forma ? esc(FORMA[x.forma] ?? x.forma) : "—") }, { t: "Valor", num: true, f: (x) => valor(x.valorCentavos) }, { t: "% do total", num: true, f: (x) => pc(x.percentualCentesimos) }],
      rodape: ["Total do relatório 03", "", valor(f.totalCentavos), f.totalCentavos ? "100%" : "—"],
    });
    return `<section class="card"><h2>${esc(periodo(p))}</h2>${composicao({ titulo: "Por grupo", base: f.totalCentavos, partes: (f.grupos ?? []).map((g, i) => ({ rotulo: GRUPO[g.grupo] ?? g.grupo, centavos: g.valorCentavos, centesimos: g.percentualCentesimos, classe: i })) })}${tab}<p class="nota">Formas da loja (cartão, dinheiro, Pix) também recebem pedidos de plataforma pagos na entrega: a loja não é só Balcão. Todos os canais juntos.</p></section>`;
  }).join("");
}

/** Dinheiro do caixa: cada componente com a sua cobertura; o servidor não monta saldo (limitação declarada) e a tela não calcula nada. */
function dinheiroDoCaixa(c) {
  if (!c) return "";
  const dias = c.sangrias.diasComSangria.length;
  const kpis = faixaKpis([
    kpi({ rotulo: "Fundo fixo do caixa", valor: c.fundoFixoCentavos, nota: c.fundoFixoCentavos === null ? "Não configurado na unidade" : "Troco que fica para o próximo expediente", ajuda: "Valor configurado para a unidade. Não é receita nem despesa." }),
    kpi({ rotulo: "Dinheiro recebido (relatório 03)", valor: c.dinheiroRecebidoCentavos, nota: c.periodosComFormas.length ? `${c.periodosComFormas.length} período(s) com formas de pagamento` : "Relatório 03 não aplicado", ajuda: "Forma DINHEIRO do relatório 03, nos períodos aplicados. Pode incluir pedidos de plataforma pagos na entrega." }),
    kpi({ rotulo: "Sangrias importadas", valor: c.sangrias.totalCentavos, nota: c.sangrias.registros ? `${c.sangrias.registros} retirada(s) em ${dias} dia(s)` : "Nenhuma sangria importada neste mês", ajuda: "Retiradas do caixa importadas do SWF. Importar não lança nada." }),
    kpi({ rotulo: "Reforços de caixa", valor: "Não informado", nota: "O SWF não traz reforços", ajuda: "Ausência de informação não é reforço zero." }),
  ], "Dinheiro e caixa do SWF");
  return `<section class="card" aria-labelledby="t-dinheiro-caixa"><h2 id="t-dinheiro-caixa">Dinheiro e caixa</h2>${kpis}<p class="aviso aviso--info" role="note"><strong>Limitação:</strong> ${esc(c.limitacao)}</p></section>`;
}

function caixa(d) {
  const dias = d.dias ?? [];
  const dinheiro = dinheiroDoCaixa(d.caixa);
  if (!dias.length) return dinheiro + ausenciaDeCobertura("Relatório 45 não importado neste mês: sem controle diário do caixa.", REL[45]);
  return dinheiro + `<p class="aviso">Controle diário de <strong>todos os canais juntos</strong> (relatório 45). Não é faturamento do Balcão e não é somado ao Financeiro. “Fecha” indica se a composição do dia bate com o total.</p>${tabela({
    legenda: "Controle diário do SWF", linhas: [...dias].reverse(),
    colunas: [
      { t: "Dia", f: (x) => `<strong>${esc(dataBR(x.data))}</strong>` }, { t: "Produtos", num: true, f: (x) => valor(x.produtosCentavos) }, { t: "Entregas", num: true, f: (x) => valor(x.entregasCentavos) },
      { t: "Combos", num: true, f: (x) => valor(x.combosCentavos) }, { t: "Descontos", num: true, f: (x) => valor(x.descontosCentavos) }, { t: "Total (todos os canais)", num: true, f: (x) => valor(x.faturamentoTodosCanaisCentavos) },
      { t: "Fecha", f: (x) => (x.fecha ? selo("Fecha", "ok") : selo("Não fecha", "erro")) },
    ],
    rodape: ["Total do mês", "", "", "", "", valor(d.resumo?.controleDiarioCentavos ?? null), ""],
  })}`;
}

function conferencia(d) {
  if (!d.importado) return ausenciaDeCobertura("Nenhum relatório do SWF importado neste mês.", REL[76]);
  const agregados = (d.agregados ?? []).map((a) => `<section class="card"><h2>${esc(periodo(a))} · 03 contra as fatias do 76</h2><p class="nota">O 03 é total do período. Aqui ele é conferido contra a soma das fatias do 76 já aplicadas (${a.fatias.map((f) => esc(periodo(f))).join("; ")}), sem lacuna nem sobreposição.</p>${tabela({
    legenda: `Conferência 76 × 03 de ${periodo(a)}`, linhas: a.comparacoes,
    colunas: [{ t: "Conferência", f: (c) => esc(c.descricao) }, { t: "Valor A", num: true, f: (c) => valor(c.aCentavos) }, { t: "Valor B", num: true, f: (c) => valor(c.bCentavos) }, { t: "Diferença", num: true, f: (c) => valor(c.diferencaCentavos) },
      { t: "Situação", f: (c) => { const [r, k] = COMPARACAO[c.situacao] ?? [c.situacao, "neutro"]; return selo(r, k); } }],
  })}</section>`).join("");
  return agregados + d.periodos.map((p) => `<section class="card"><h2>${esc(periodo(p))}</h2>${p.comparacoes.length ? tabela({
    legenda: `Conferência 76 × 03 × 45 de ${periodo(p)}`, linhas: p.comparacoes,
    colunas: [
      { t: "Conferência", f: (c) => `${esc(c.descricao)}${c.explicacao && c.situacao !== "CONFERE" ? `<br><span class="nota">${esc(c.explicacao)}</span>` : ""}` },
      { t: "Valor A", num: true, f: (c) => valor(c.aCentavos) }, { t: "Valor B", num: true, f: (c) => valor(c.bCentavos) }, { t: "Diferença", num: true, f: (c) => valor(c.diferencaCentavos) },
      { t: "Situação", f: (c) => { const [r, k] = COMPARACAO[c.situacao] ?? [c.situacao, "neutro"]; return selo(r, k); } },
    ],
  }) : '<p class="nota">Importe o 03 (formas de pagamento) e o 45 (análise por dia) do MESMO período para conferir o 76.</p>'}
<dl class="ficha ficha--compacta"><dt>iFood no SWF</dt><dd>${valor(p.porCanal.IFOOD.valorCentavos)} · ${p.porCanal.IFOOD.quantidade} pedido(s) · só conferência</dd><dt>99Food no SWF</dt><dd>${valor(p.porCanal.NOVENTA_E_NOVE_FOOD.valorCentavos)} · ${p.porCanal.NOVENTA_E_NOVE_FOOD.quantidade} pedido(s) · só conferência</dd></dl>
<p class="nota">iFood e 99Food do SWF nunca são receita: o faturamento vem dos relatórios oficiais das plataformas. Diferenças não são reclassificadas automaticamente.</p></section>`).join("");
}

export function swfNovo(d, ctx, aux) {
  const aba = ABAS_SWF.some(([k]) => k === ctx.aba) ? ctx.aba : "visao";
  const topo = (sub) => `${cabecalhoFonte({ titulo: "SWF", subtitulo: sub, selos: selo("Sistema de loja da Subway", "info") })}${abasFonte(ABAS_SWF, aba, "SWF")}`;
  if (aba === "sangrias") return `${topo("Sangrias do caixa · despesas pagas em dinheiro")}<div class="fonte-corpo" data-fonte="swf" data-aba="sangrias">${aux.sangriasSwf(d, ctx)}</div>`;
  if (!d.usaSwf) return `${cabecalhoFonte({ titulo: "SWF", subtitulo: "Sistema de loja da Subway" })}<p class="aviso">Esta unidade não usa o SWF como fonte de faturamento. As fontes da unidade ficam em Configurações → Fontes de faturamento.</p>`;
  let corpo;
  if (aba === "importacoes") corpo = `${calendarioCanal(ctx.calendario, { selecionado: ctx.calDia ?? null, erro: ctx.calendarioErro ?? null })}${coberturaDaFonte(ctx)}${importacoesDoCanal(ctx.importacoes, { erro: ctx.importacoesErro ?? null })}`;
  else if (aba === "presencial") corpo = presencial(d, ctx);
  else if (aba === "formas") corpo = formas(d);
  else if (aba === "caixa") corpo = caixa(d);
  else if (aba === "conferencia") corpo = conferencia(d);
  else corpo = visao(d, ctx);
  return `${topo(`Balcão pelo sistema de loja · ${esc(d.mes)}`)}<div class="fonte-corpo" data-fonte="swf" data-aba="${esc(aba)}">${corpo}</div>`;
}

/** Gaveta de um dia do controle do relatório 45 (todos os canais; nunca faturamento do Balcão). */
export function gavetaDiaSwf(d, data) {
  const x = (d.dias ?? []).find((s) => s.data === data);
  if (!x) return `<div class="painel-cabeca"><h2 id="painel-titulo">${esc(dataBR(data))}</h2><button type="button" class="botao-fechar" data-fechar-painel aria-label="Fechar detalhe">×</button></div><p class="nota">Sem controle diário deste dia. Ausência de dado não significa faturamento zero.</p>`;
  return `<div class="painel-cabeca"><h2 id="painel-titulo">SWF · ${esc(dataBR(data))}</h2><button type="button" class="botao-fechar" data-fechar-painel aria-label="Fechar detalhe">×</button></div>
<p class="nota">Controle de todos os canais juntos (relatório 45): não é faturamento do Balcão.</p><dl class="ficha gaveta-ficha"><dt>Produtos</dt><dd>${valor(x.produtosCentavos)}</dd><dt>Entregas</dt><dd>${valor(x.entregasCentavos)}</dd><dt>Combos</dt><dd>${valor(x.combosCentavos)}</dd><dt>Descontos</dt><dd>${valor(x.descontosCentavos)}</dd><dt>Total do dia</dt><dd>${valor(x.faturamentoTodosCanaisCentavos)}</dd><dt>Composição</dt><dd>${x.fecha ? "Fecha com o total" : "Não fecha com o total"}</dd></dl>`;
}
