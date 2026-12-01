// Cenário SINTÉTICO do SWF (só em memória; nenhum dado real, nenhum banco): a 2ª unidade da demonstração (Subway sintética) com
//   · relatório 76 de 01–17/11 (aplicado; confere com o 03 e o 45) e de 18–23/11 (aplicado; o 03 NÃO fecha com o 76: diferença pendente),
//   · relatório 03 (formas de pagamento) dos dois períodos, relatório 45 (controle diário) de 01–17/11 inteiro e só 18–21/11 do segundo,
//   · 24–30/11 sem nenhum relatório (lacuna de cobertura de propósito).
// Uso: preparar da plataforma simulada, depois de cenarioSubway.mjs (que liga a unidade ao SWF).
import { xlsx } from "../../test/financeiro-v2/helpers/formatos.js";

const LOJA = "SUBWAY LOJA SINTETICA";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const JUST = "Cenário sintético de demonstração do SWF.";
const BR = (centavos) => `${Math.floor(centavos / 100)},${String(centavos % 100).padStart(2, "0")}`;
const R$ = (centavos) => `R$ ${BR(centavos)}`;
const dia = (d) => `2026-11-${String(d).padStart(2, "0")}`;
const dataBR = (d) => `${String(d).padStart(2, "0")}/11/2026`;

const r76 = ({ balcao: [bq, bv], ifood: [iq, iv], n99: [nq, nv] }) => {
  const q = bq + iq + nq, v = bv + iv + nv;
  return xlsx([{ nome: "Vendas_Canais_Lojas_XLS", linhas: [
    ["", "Delivery", "", "", "", "", "", "", "", "Salão", "", "", "", "", "Total", ""],
    ["", "99Food", "", "iFood", "", "Total Canal", "", "", "", "Balcão", "", "Total Canal", "", "", "", ""],
    [], ["", "Qtd", "Total", "Qtd", "Total", "Qtd", "", "Total", "", "Qtd", "Total", "Qtd", "Total", "", "Qtd", "Total"],
    [`9999 - ${LOJA}`, String(nq), BR(nv), String(iq), BR(iv), String(iq + nq), "", BR(iv + nv), "", String(bq), BR(bv), String(bq), BR(bv), "", String(q), BR(v)],
    [], ["Totais", String(nq), BR(nv), String(iq), BR(iv), String(iq + nq), "", BR(iv + nv), "", String(bq), BR(bv), String(bq), BR(bv), "", String(q), BR(v)],
  ] }]);
};
const r03 = ({ periodo, formas }) => xlsx([{ nome: "faturamentoPagamento", linhas: [
  [], ["", "", "", "FATURAMENTO POR TIPO DE PAGAMENTO"], ["", "", "", LOJA], [], ["", periodo], ["", "Forma de pagamento", "", "", "", "", "Valor"],
  ...formas.map(([nome, valor]) => ["", "", nome, "", "", "", BR(valor)]),
  ["", "", "", "", "", "", R$(formas.reduce((s, [, v]) => s + v, 0))], ["", "Sex, 20 nov 2026 10:00:00 ", "", "", "", "", "", "Página 1 de", " 1"],
] }]);
const r45 = ({ periodo, dias }) => {
  const total = dias.reduce((s, x) => s + x.total, 0), prod = dias.reduce((s, x) => s + x.produtos, 0), ent = dias.reduce((s, x) => s + x.entregas, 0), desc = dias.reduce((s, x) => s + x.descontos, 0);
  return xlsx([{ nome: "Analise_Faturamento", linhas: [
    ["", "ANÁLISE DE FATURAMENTO"], ["", LOJA], ["", periodo, "", "", "Hora Inicial:00:00 a Hora Final:23:59"],
    ["", "Data", "Produtos    +", "", "Repiques    +", "Serviços    +", "Tx. Entregas +", "", "Créditos   -", "Descontos   -", "Combos    -", "Especiais    -", "Cortesias    -", "Assinadas   =", "Total        -", "Faturamento =", "", "Diferença"],
    ...dias.map((x) => ["", dataBR(x.d), BR(x.produtos), "", "0,00", "0,00", BR(x.entregas), "", "0,00", BR(x.descontos), "0,00", "0,00", "0,00", "0,00", BR(x.total), BR(x.total), "", "0,00"]),
    ["", ` (${dias.length})`, R$(prod), "", "R$ 0,00", "R$ 0,00", R$(ent), "", "R$ 0,00", R$(desc), "R$ 0,00", "R$ 0,00", "R$ 0,00", "R$ 0,00", R$(total), R$(total), "", "R$ 0,00"],
    ["", "Sex, 20 nov 2026 10:00:00 ", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "Página 1 de", "", " 1"],
  ] }]);
};
// um dia do controle (45): produtos + entregas − descontos = faturamento de todos os canais
const linhaDia = (d, base) => { const produtos = base + (d % 5) * 4000, entregas = 2000 + (d % 3) * 500, descontos = 1500 + (d % 4) * 250; return { d, produtos, entregas, descontos, total: produtos + entregas - descontos }; };

export default async ({ nucleo, contexto, unidades }) => {
  const c = contexto(unidades[1].id);
  await nucleo.configurarFontesDeFaturamento(c, { fontes: ["SWF", "IFOOD", "NOVENTA_E_NOVE_FOOD"], lojasSwf: [LOJA], justificativa: JUST });
  const receber = async (tipoRelatorio, conteudo, inicio, fim) => {
    const r = await nucleo.receberArquivoParaImportacao(c, { fonte: "OUTRO", tipoRelatorio, tipoMime: XLSX, conteudo, periodoInicio: inicio, periodoFim: fim });
    if (r.importacao.estado !== "PRONTO_PARA_IMPORTAR") throw new Error(`cenarioSwf: ${tipoRelatorio} ${inicio}: ${JSON.stringify(r.previa.erros)}`);
    return (await nucleo.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST })).importacao;
  };
  const dias1 = Array.from({ length: 17 }, (_, i) => linhaDia(i + 1, 90000));
  const dias2 = Array.from({ length: 4 }, (_, i) => linhaDia(i + 18, 85000));
  const total1 = dias1.reduce((s, x) => s + x.total, 0);
  const total2 = dias2.reduce((s, x) => s + x.total, 0);
  // Período 1 (01–17): 76 total = 45 total = 03 total (confere). Balcão 60%, iFood 25%, 99Food 15%.
  const b1 = Math.round(total1 * 0.6), i1 = Math.round(total1 * 0.25), n1 = total1 - b1 - i1;
  const f1 = [["DINHEIRO", Math.round(b1 * 0.3)], ["VISA DEBITO TEF", Math.round(b1 * 0.25)], ["MASTERCARD CRED TEF", b1 - Math.round(b1 * 0.3) - Math.round(b1 * 0.25)], ["IFOOD ONLINE", i1], ["99 ONLINE", n1]];
  // Período 2 (18–23): o 76 traz um total MAIOR que o 03 (diferença pendente de investigação) e o 45 só cobre 18–21.
  const t2 = Math.round(total2 * 1.6), b2 = Math.round(t2 * 0.62), i2 = Math.round(t2 * 0.23), n2 = t2 - b2 - i2;
  const f2 = [["DINHEIRO", Math.round(b2 * 0.28)], ["VISA DEBITO TEF", Math.round(b2 * 0.3)], ["IFOOD ONLINE", i2 - 15000], ["99 ONLINE", n2]];
  const q = (v) => Math.max(1, Math.round(v / 3900));
  const imp = [];
  imp.push(await receber("SWF_CANAIS", r76({ balcao: [q(b1), b1], ifood: [q(i1), i1], n99: [q(n1), n1] }), dia(1), dia(17)));
  imp.push(await receber("SWF_PAGAMENTOS", r03({ periodo: "  01/11/2026  a 17/11/2026", formas: f1 }), dia(1), dia(17)));
  imp.push(await receber("SWF_ANALISE_FATURAMENTO", r45({ periodo: "  01/11/2026  a 17/11/2026", dias: dias1 }), dia(1), dia(17)));
  imp.push(await receber("SWF_CANAIS", r76({ balcao: [q(b2), b2], ifood: [q(i2), i2], n99: [q(n2), n2] }), dia(18), dia(23)));
  imp.push(await receber("SWF_PAGAMENTOS", r03({ periodo: "  18/11/2026  a 23/11/2026", formas: f2 }), dia(18), dia(23)));
  imp.push(await receber("SWF_ANALISE_FATURAMENTO", r45({ periodo: "  18/11/2026  a 21/11/2026", dias: dias2 }), dia(18), dia(21)));
  // aplica o Balcão dos dois períodos (só o 76 vira faturamento)
  for (const i of imp.filter((x) => x.tipoRelatorio === "SWF_CANAIS")) {
    await nucleo.gerarPropostas(c, { importacaoId: i.id });
  }
  for (const p of await nucleo.listarPropostas(c, { operacao: "VENDA_AGREGADA" })) {
    await nucleo.aprovarProposta(c, { propostaId: p.id, justificativa: JUST });
    await nucleo.aplicarProposta(c, { propostaId: p.id });
  }
  // Fundo fixo do caixa (R$ 106,00) e sangrias importadas (só leitura: importar não lança nada). Layout sintético imita o arquivo impresso do SWF.
  await nucleo.configurarUnidade(c, { nomeExibicao: "Unidade Demonstração 2", fundoFixoCaixaCentavos: 10600, justificativa: JUST });
  const CAB = ["", "  Data/Hora", "", "    Motivo", "", "", "", "    Operador", "", "Valor "];
  const mov = (dh, motivo, valor) => ["", "", dh, motivo, "", "", "", " OPERADORA SINTETICA", "", valor];
  const sub = (n, v) => ["", "", ` (${n})`, "", "", "", "", "", "", `R$ ${v}`];
  await receber("SWF_SANGRIAS", xlsx([{ nome: "sangrias", linhas: [
    ["", "", "", "", "SANGRIAS"], ["", "", "", "", LOJA], ["", "  02/11/2026 a 03/11/2026"], CAB,
    ["", "  Seg, 02/11/2026"], mov("02/11/2026 16:28:15", "SEGURANCA", "60,00"), mov("02/11/2026 23:26:12", "DIARIA PESSOA A", "140,00"), sub(2, "200,00"),
    ["", "  Ter, 03/11/2026"], mov("03/11/2026 17:30:57", "COPO DESC.", "18,50"), mov("03/11/2026 23:37:56", "VR PESSOA B", "70,00"), mov("03/11/2026 23:38:11", "VT PESSOA B", "77,00"), sub(3, "165,50"),
    ["", " (5)", "", "", "", "", "", "", "", "R$ 365,50"],
  ] }]), dia(2), dia(3));
};
