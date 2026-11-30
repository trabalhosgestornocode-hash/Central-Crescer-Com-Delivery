// Central analítica da SAIPOS — Açaí no Grau (30/11/2026). Só apresentação sobre `/saipos` (totais e série diária calculados no
// servidor) e `/movimentos-caixa`. Faturamento = Presencial (BALCAO) + Anota Aí; iFood/99Food do relatório SAIPOS são só conferência.
// Ausência de dado nunca é zero: dia sem venda importada aparece como "sem informação".
import { dataBR, esc, moeda } from "./formatar.js";
import { calendarioCanal } from "./telasCalendarioCanais.js";
import { importacoesDoCanal } from "./telasImportacoesCanais.js";
import { diasSemInformacao, faixas } from "./telasFontePlataforma.js";
import {
  abasFonte, alertas, ausenciaDeCobertura, cabecalhoFonte, composicao, faixaKpis, filtroDePeriodo, gaveta, graficoEvolucao, kpi, pct, selo, semDados, soma, tabela, valor,
} from "./telasFontes.js";

export const ABAS_SAIPOS_NOVAS = Object.freeze([["visao", "Visão Geral"], ["diario", "Faturamento Diário"], ["canais", "Canais de Venda"], ["formas", "Formas de Pagamento"], ["operadoras", "Operadoras e Adquirentes"], ["sangrias", "Sangrias e Reforços"], ["conciliacao", "Conciliação"], ["importacoes", "Importações e Cobertura"], ["fechamento", "Fechamento manual"]]);
const CANAIS = Object.freeze([["BALCAO", "Presencial"], ["ANOTA_AI", "Anota Aí"]]);
const RELATORIO = "relatório de vendas da SAIPOS (Vendas / Pedidos do período)";
const ticket = (bruto, n) => (typeof bruto === "number" && n > 0 ? Number(BigInt(bruto) / BigInt(n)) : null);
const hojeSP = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

/** Totais do período a partir da série diária do servidor (somas inteiras; as vendas continuam sendo as do servidor). */
function totais(d) {
  const c = d.canais ?? {};
  const bruto = CANAIS.map(([k]) => c[k]?.brutoCentavos).filter((x) => typeof x === "number");
  return {
    bruto: bruto.length ? bruto.reduce((s, x) => s + x, 0) : null,
    vendas: soma(CANAIS, ([k]) => c[k]?.vendas ?? 0),
    descontos: soma(CANAIS, ([k]) => c[k]?.descontosCentavos ?? 0),
    semPagamento: soma(CANAIS, ([k]) => c[k]?.semPagamento?.vendas ?? 0),
    semPagamentoValor: soma(CANAIS, ([k]) => c[k]?.semPagamento?.valorCentavos ?? 0),
    provisorias: soma(CANAIS, ([k]) => c[k]?.provisorias?.vendas ?? 0),
    provisoriasValor: soma(CANAIS, ([k]) => c[k]?.provisorias?.valorCentavos ?? 0),
  };
}
const brutoDoDia = (x) => x.BALCAO.brutoCentavos + x.ANOTA_AI.brutoCentavos;
const vendasDoDia = (x) => x.BALCAO.vendas + x.ANOTA_AI.vendas;

function alertasSaipos(d, f, ctx, t) {
  const lista = [];
  const serie = d.serieDiaria ?? [];
  const faltam = diasSemInformacao(ctx.competencia, serie, ctx.hoje).filter((x) => (!f.inicio || x >= f.inicio) && (!f.fim || x <= f.fim));
  if (serie.length && faltam.length) lista.push({ nivel: "alerta", texto: `${faltam.length} dia(s) sem venda importada (${faixas(faltam).slice(0, 4).join(", ")}${faixas(faltam).length > 4 ? "…" : ""}). Ausência de dado não é faturamento zero.`, relatorio: RELATORIO, aba: "importacoes", rotuloAcao: "Ver cobertura" });
  if (t.semPagamento) lista.push({ nivel: "alerta", texto: `${t.semPagamento} venda(s) sem forma de pagamento identificada (${moeda(t.semPagamentoValor)}): ficam fora das formas de pagamento.`, aba: "conciliacao", rotuloAcao: "Ver conciliação" });
  if (t.provisorias) lista.push({ nivel: "info", texto: `${t.provisorias} venda(s) provisória(s) do fechamento manual (${moeda(t.provisoriasValor)}), aguardando o relatório da SAIPOS.`, aba: "fechamento", rotuloAcao: "Fechamento manual" });
  if (d.propostas?.abertas) lista.push({ nivel: "alerta", texto: `${d.propostas.abertas} proposta(s) de importação ainda não aplicada(s): não entram nos números desta tela.`, aba: "importacoes", rotuloAcao: "Ir para Importações" });
  for (const x of d.divergencias ?? []) lista.push({ nivel: "alerta", texto: `${x.codigo.replaceAll("_", " ").toLowerCase()}: ${x.quantidade} ocorrência(s). ${x.exemplo ?? ""}`, aba: "conciliacao", rotuloAcao: "Ver" });
  return lista;
}

function visao(d, f, ctx) {
  const t = totais(d);
  const serie = d.serieDiaria ?? [];
  const c = d.canais ?? {};
  const dias = serie.length;
  const kpis = faixaKpis([
    kpi({ rotulo: "Faturamento SAIPOS", valor: t.bruto, destaque: true, ajuda: "Presencial + Anota Aí, vendas ativas do período. iFood e 99Food do relatório SAIPOS não entram: o faturamento delas vem das fontes oficiais." }),
    kpi({ rotulo: "Presencial", valor: c.BALCAO?.brutoCentavos ?? null, nota: `${c.BALCAO?.vendas ?? 0} venda(s)` }),
    kpi({ rotulo: "Anota Aí", valor: c.ANOTA_AI?.brutoCentavos ?? null, nota: `${c.ANOTA_AI?.vendas ?? 0} venda(s)` }),
    kpi({ rotulo: "Ticket médio", valor: ticket(t.bruto, t.vendas), nota: "Bruto ÷ vendas do período" }),
    kpi({ rotulo: "Descontos concedidos", valor: t.vendas ? t.descontos : null, nota: t.bruto ? `${pct(t.descontos, t.bruto)} do bruto` : "" }),
    kpi({ rotulo: "Dias com vendas", valor: String(dias), nota: `${d.diasComImportacao ?? 0} vindo(s) de relatório importado` }),
  ], "Indicadores da SAIPOS");
  if (!dias) return `${alertas(alertasSaipos(d, f, ctx, t))}${ausenciaDeCobertura("Nenhuma venda da SAIPOS no período. Sem relatório importado não há faturamento — ausência de dados não é zero confirmado.", RELATORIO)}`;
  const grafico = graficoEvolucao({ titulo: "Faturamento por dia", descricao: "Presencial + Anota Aí. Toque numa coluna para detalhar o dia.", serie: serie.map((x) => ({ data: x.data, valor: brutoDoDia(x) })), competencia: ctx.competencia, classe: "saipos", rotuloValor: "Bruto" });
  const comp = composicao({ titulo: "Faturamento por canal", base: t.bruto, partes: CANAIS.map(([k, r], i) => ({ rotulo: r, centavos: c[k]?.brutoCentavos ?? null, classe: i })), nota: "Percentuais sobre o faturamento SAIPOS do período." });
  return `${alertas(alertasSaipos(d, f, ctx, t))}${kpis}<div class="grade-2">${grafico}${comp}</div>`;
}

function diario(d, f, ctx) {
  const serie = d.serieDiaria ?? [];
  if (!serie.length) return ausenciaDeCobertura("Nenhuma venda da SAIPOS no período.", RELATORIO);
  const t = totais(d);
  const faltam = diasSemInformacao(ctx.competencia, serie, ctx.hoje).filter((x) => (!f.inicio || x >= f.inicio) && (!f.fim || x <= f.fim));
  const tab = tabela({
    legenda: "Faturamento SAIPOS por dia", gaveta: (x) => x.data, linhas: [...serie].reverse(),
    colunas: [
      { t: "Dia", f: (x) => `<strong>${esc(dataBR(x.data))}</strong>` },
      { t: "Presencial", num: true, f: (x) => (x.BALCAO.vendas ? valor(x.BALCAO.brutoCentavos) : "—") },
      { t: "Anota Aí", num: true, f: (x) => (x.ANOTA_AI.vendas ? valor(x.ANOTA_AI.brutoCentavos) : "—") },
      { t: "Total", num: true, f: (x) => valor(brutoDoDia(x)) },
      { t: "Vendas", num: true, f: (x) => String(vendasDoDia(x)) },
      { t: "Ticket", num: true, f: (x) => valor(ticket(brutoDoDia(x), vendasDoDia(x))) },
      { t: "Origem", f: (x) => (x.importado ? selo("Relatório SAIPOS", "ok") : selo("Manual / provisório", "alerta")) + (x.semPagamento ? ` ${selo(`${x.semPagamento} sem pagamento`, "alerta")}` : "") },
    ],
    rodape: ["Total do período", valor(d.canais?.BALCAO?.brutoCentavos ?? null), valor(d.canais?.ANOTA_AI?.brutoCentavos ?? null), valor(t.bruto), String(t.vendas), valor(ticket(t.bruto, t.vendas)), ""],
  });
  const aviso = faltam.length ? `<p class="nota nota--periodo">Dia(s) sem informação: ${esc(faixas(faltam).join(", "))}. Não são zero: falta o ${esc(RELATORIO)}.</p>` : "";
  return `${aviso}${tab}`;
}

function canais(d, f, ctx) {
  const t = totais(d);
  const c = d.canais ?? {};
  const linhas = CANAIS.map(([k, r]) => ({ k, r, ...c[k] }));
  const tab = tabela({
    legenda: "Canais de venda da SAIPOS", linhas,
    colunas: [
      { t: "Canal", f: (x) => `<strong>${esc(x.r)}</strong>` },
      { t: "Vendas", num: true, f: (x) => String(x.vendas ?? 0) },
      { t: "Bruto", num: true, f: (x) => valor(x.brutoCentavos ?? null) },
      { t: "% do total", num: true, f: (x) => pct(x.brutoCentavos ?? 0, t.bruto) },
      { t: "Ticket médio", num: true, f: (x) => valor(ticket(x.brutoCentavos, x.vendas)) },
      { t: "Descontos", num: true, f: (x) => (x.vendas ? valor(x.descontosCentavos ?? 0) : "—") },
      { t: "Dias", num: true, f: (x) => String(x.dias ?? 0) },
      { t: "Origem", f: (x) => `${x.porOrigem?.SAIPOS ?? 0} SAIPOS · ${x.porOrigem?.MANUAL ?? 0} manual` },
    ],
    rodape: ["Total", String(t.vendas), valor(t.bruto), "100%", valor(ticket(t.bruto, t.vendas)), valor(t.vendas ? t.descontos : null), "", ""],
  });
  const conf = `<section class="card"><h2>Pedidos de plataformas no relatório SAIPOS</h2><p class="nota">Só conferência: o faturamento do iFood e da 99Food vem das fontes oficiais de cada plataforma e <strong>não</strong> é somado aqui.</p>
<ul class="lista-simples"><li><span>iFood</span><span>${d.soConferencia?.IFOOD?.pedidos ?? 0} pedido(s) · ${valor(d.soConferencia?.IFOOD?.totalCentavos ?? 0)}</span></li><li><span>99Food</span><span>${d.soConferencia?.NOVENTA_E_NOVE_FOOD?.pedidos ?? 0} pedido(s) · ${valor(d.soConferencia?.NOVENTA_E_NOVE_FOOD?.totalCentavos ?? 0)}</span></li></ul></section>`;
  return `${tab}${composicao({ titulo: "Participação dos canais", base: t.bruto, partes: CANAIS.map(([k, r], i) => ({ rotulo: r, centavos: c[k]?.brutoCentavos ?? null, classe: i })) })}${conf}`;
}

function formas(d, aux, f) {
  const nota = '<p class="aviso">"Pago Online via Pix" é o Pix da maquininha do iFood no balcão (taxa de 0,50%): aparece em Pix → Maquininha do iFood. Não é Stone nem o iFood marketplace. Taxas e líquido são estimativas.</p>';
  const secao = ([k, r]) => `<h2 class="subtitulo-secao">${esc(r)}</h2>${aux.cardsDoCanal(d.cards?.[k], { canal: k, inicio: f.inicio, fim: f.fim })}`;
  const mods = (k) => d.cards?.[k]?.modalidades ?? [];
  const todas = new Map();
  for (const [k] of CANAIS) for (const m of mods(k)) todas.set(m.modalidade, (todas.get(m.modalidade) ?? 0) + (m.brutoCentavos ?? 0));
  const comp = todas.size ? composicao({ titulo: "Formas de pagamento (bruto)", base: soma([...todas], ([, v]) => v), partes: [...todas].map(([m, v], i) => ({ rotulo: aux.nomeModalidade(m), centavos: v, classe: i % 6 })), nota: "Soma dos pagamentos das vendas ativas; vendas sem pagamento identificado ficam fora." }) : "";
  return `${nota}${comp}${CANAIS.map(secao).join("")}`;
}

function operadoras(d, aux) {
  const linhas = [];
  for (const [k, r] of CANAIS) for (const m of d.cards?.[k]?.modalidades ?? []) if (m.modalidade === "PIX") for (const b of m.bandeiras) linhas.push({ canal: r, ...b });
  const tab = tabela({
    legenda: "Pix por operadora", vazio: "Nenhum Pix por operadora no período.", linhas,
    colunas: [
      { t: "Operadora", f: (x) => `<strong>${esc(aux.nomeChave("PIX", x.bandeira))}</strong><br><span class="nota">${esc(x.canal)}</span>` },
      { t: "Pagamentos", num: true, f: (x) => String(x.quantidade) },
      { t: "Bruto", num: true, f: (x) => valor(x.brutoCentavos) },
      { t: "Taxa estimada", num: true, f: (x) => (x.situacao === "PENDENTE" ? '<span class="valor--desconhecido">Não configurada</span>' : x.situacao === "NAO_SE_APLICA" ? "—" : valor(x.taxaCentavos)) },
      { t: "Líquido esperado", num: true, f: (x) => (x.brutoCalculadoCentavos ? valor(x.liquidoEsperadoCentavos) : "—") },
      { t: "Recebido", num: true, f: (x) => (x.recebidoCentavos === null ? '<span class="nota">Não confirmado</span>' : valor(x.recebidoCentavos)) },
      { t: "Situação", f: (x) => aux.seloConf(x.situacaoConferencia) },
    ],
  });
  return `<p class="aviso">Aqui aparece o <strong>Pix por operadora</strong> (Stone, PagBank, Maquininha do iFood…). Os cartões são mostrados por bandeira em <em>Formas de Pagamento</em>; as taxas de cada operadora ficam em <a class="botao-link" href="#/operadoras-taxas">Operadoras e Taxas</a>. Origem de venda e operadora de pagamento são coisas diferentes.</p>${tab}`;
}

/** Sangrias e reforços: dados de `/movimentos-caixa`. Nunca faturamento; a retirada só vira despesa quando lançada. */
function sangrias(m, f) {
  if (!m || !m.dias) return semDados("Sangrias e Reforços", "Sem dados de movimentação de caixa carregados.");
  const t = m.totais ?? {};
  const b = (x) => (x?.quantidade ? `${x.quantidade} · ${moeda(x.totalCentavos)}` : "Nenhuma");
  const kpis = faixaKpis([
    kpi({ rotulo: "Retiradas (sangrias)", valor: t.retiradas?.quantidade ? t.retiradas.totalCentavos : null, nota: b(t.retiradas), ajuda: "Retirada de dinheiro do caixa: despesa paga em dinheiro, mas só vira conta quando for lançada." }),
    kpi({ rotulo: "Reforços", valor: t.reforcos?.quantidade ? t.reforcos.totalCentavos : null, nota: b(t.reforcos), ajuda: "Dinheiro colocado no caixa. Não é despesa nem faturamento." }),
    kpi({ rotulo: "Transferências", valor: t.transferencias?.quantidade ? t.transferencias.totalCentavos : null, nota: b(t.transferencias) }),
    kpi({ rotulo: "Fundo fixo", valor: m.fundoFixoCentavos ?? null, nota: m.fundoFixoCentavos === null || m.fundoFixoCentavos === undefined ? "Não configurado na unidade" : "Troco que fica no caixa" }),
  ], "Indicadores de caixa");
  const semClass = t.desconhecidas?.quantidade ? `<p class="aviso aviso--alerta">${t.desconhecidas.quantidade} movimentação(ões) sem classificação (${esc(moeda(t.desconhecidas.totalCentavos))}): nada é reclassificado automaticamente.</p>` : "";
  const tab = tabela({
    legenda: "Movimentações de caixa por dia", vazio: "Nenhuma movimentação no período.", linhas: [...m.dias].reverse(),
    colunas: [
      { t: "Dia", f: (x) => `<strong>${esc(dataBR(x.data))}</strong>` },
      { t: "Retiradas", num: true, f: (x) => (x.retiradas?.quantidade ? valor(x.retiradas.totalCentavos) : "—") },
      { t: "Reforços", num: true, f: (x) => (x.reforcos?.quantidade ? valor(x.reforcos.totalCentavos) : "—") },
      { t: "Transferências", num: true, f: (x) => (x.transferencias?.quantidade ? valor(x.transferencias.totalCentavos) : "—") },
      { t: "Itens", num: true, f: (x) => String(x.itens?.length ?? 0) },
    ],
  });
  return `${kpis}${semClass}<p class="nota">Retirada ≠ faturamento. O relatório não traz caixa, operador nem horário: o vínculo com a frente de caixa fica pendente, nunca inventado. Para lançar as retiradas como despesa use a Central de Conferências.</p>${tab}`;
}

function conciliacao(d) {
  const lista = (d.divergencias ?? []).length
    ? `<ul class="lista-simples">${d.divergencias.map((x) => `<li><span><strong>${esc(x.codigo.replaceAll("_", " ").toLowerCase())}</strong><br><span class="nota">${esc(x.exemplo ?? "")}</span></span><span>${x.quantidade} · ${valor(x.valorCentavos)}</span></li>`).join("")}</ul>`
    : '<p class="nota">Nenhuma pendência nas importações do período.</p>';
  const c = d.canais ?? {};
  const sem = soma(CANAIS, ([k]) => c[k]?.semPagamento?.vendas ?? 0);
  return `<section class="card"><h2>Pendências das importações</h2>${lista}<p class="nota">${d.propostas?.abertas ? `${d.propostas.abertas} proposta(s) ainda não aplicada(s).` : "Nenhuma proposta pendente."} <a class="botao-link" href="#/conferencias">Abrir a Central de Conferências</a></p></section>
<section class="card"><h2>Vendas × pagamentos</h2><p class="nota">${sem ? `${sem} venda(s) sem forma de pagamento identificada.` : "Todas as vendas do período têm forma de pagamento."}</p></section>
<section class="card"><h2>Fechamento manual × relatório</h2><p class="nota">A comparação dia a dia com o que a equipe digitou fica no <button type="button" class="botao-link" data-aba-canal="fechamento">Fechamento manual</button>.</p></section>`;
}

export function saiposNova(d, ctx, aux) {
  const f = ctx.periodo ?? {};
  const aba = ABAS_SAIPOS_NOVAS.some(([k]) => k === ctx.aba) ? ctx.aba : "visao";
  const contexto = { ...ctx, hoje: ctx.hoje ?? hojeSP() };
  const periodo = `${dataBR(f.inicio)} a ${dataBR(f.fim)}`;
  const topo = `${cabecalhoFonte({ titulo: "SAIPOS", subtitulo: `Presencial e Anota Aí · ${esc(periodo)}`, selos: selo("Fonte de faturamento do Açaí", "info") })}${abasFonte(ABAS_SAIPOS_NOVAS, aba, "SAIPOS")}`;
  const filtro = aba === "importacoes" ? "" : filtroDePeriodo("saipos", aba, f, null);
  let corpo;
  if (aba === "fechamento") return `${topo}${filtro}${aux.fechamentoManual(d, ctx)}`;
  if (aba === "sangrias") corpo = sangrias(ctx.movimentos, f);
  else if (aba === "importacoes") corpo = `${calendarioCanal(ctx.calendario, { selecionado: ctx.calDia ?? null, erro: ctx.calendarioErro ?? null })}${importacoesDoCanal(ctx.importacoes, { erro: ctx.importacoesErro ?? null, periodoPadrao: { inicio: f.inicio, fim: f.fim } })}`;
  else if (aba === "diario") corpo = diario(d, f, contexto);
  else if (aba === "canais") corpo = canais(d, f, contexto);
  else if (aba === "formas") corpo = formas(d, aux, f);
  else if (aba === "operadoras") corpo = operadoras(d, aux);
  else if (aba === "conciliacao") corpo = conciliacao(d);
  else corpo = visao(d, f, contexto);
  return `${topo}${filtro}<div class="fonte-corpo" data-fonte="saipos" data-aba="${esc(aba)}">${corpo}</div>`;
}

/** Gaveta lateral de um dia da SAIPOS. */
export function gavetaDiaSaipos(d, data) {
  const x = (d.serieDiaria ?? []).find((s) => s.data === data);
  if (!x) return gaveta({ titulo: dataBR(data), subtitulo: "Sem venda da SAIPOS neste dia.", notas: ["Ausência de dado não significa faturamento zero. Importe o relatório de vendas que cobre este dia."] });
  return gaveta({
    titulo: `SAIPOS · ${dataBR(data)}`, subtitulo: x.importado ? "Dia com vendas importadas do relatório SAIPOS." : "Dia só com vendas manuais/provisórias.",
    linhas: [["Presencial — vendas", String(x.BALCAO.vendas)], ["Presencial — bruto", valor(x.BALCAO.brutoCentavos)], ["Anota Aí — vendas", String(x.ANOTA_AI.vendas)], ["Anota Aí — bruto", valor(x.ANOTA_AI.brutoCentavos)],
      ["Faturamento do dia", valor(brutoDoDia(x))], ["Descontos", valor(x.BALCAO.descontosCentavos + x.ANOTA_AI.descontosCentavos)], ["Sem pagamento identificado", String(x.semPagamento)], ["Provisórias", String(x.provisorias)]],
    notas: ["Para ver as vendas e pagamentos deste dia, use Formas de Pagamento ou o calendário em Importações e Cobertura."],
  });
}
