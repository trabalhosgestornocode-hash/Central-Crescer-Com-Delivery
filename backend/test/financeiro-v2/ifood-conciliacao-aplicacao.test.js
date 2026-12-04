// Aplicação do Relatório de Conciliação do iFood: DRE, calendário, repasses, idempotência e isolamento. Dados 100% SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CODIGO } from "../../src/modules/financeiro-v2/index.js";
import { CONSULTAS } from "../../src/modules/fv2-integracao/consultas.js";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";
import { ORG_B, UNI_A2, UNI_B, ORG_A, ctx, montar, rejeita } from "./helpers/cenario.js";
import { saiposVendas, texto } from "./helpers/arquivos.js";

const c = ctx();
const AGORA = new Date("2026-11-18T15:00:00.000Z");
const NOV = "2026-11";
const JUST = "Conferido com o relatório sintético.";
const COLUNAS = ["competencia", "fato_gerador", "tipo_lancamento", "descricao_lancamento", "valor", "base_calculo", "percentual_taxa", "pedido_associado_ifood", "pedido_associado_ifood_curto", "motivo_cancelamento", "data_criacao_pedido_associado", "data_repasse_esperada", "valor_transacao", "loja_id", "cnpj", "data_faturamento", "data_apuracao_inicio", "data_apuracao_fim", "valor_cesta_final", "responsavel_transacao", "impacto_no_repasse", "id_saldo", "metodo_pagamento"];
const P1 = "a1a1a1a1-0000-4000-8000-000000000001";
const P2 = "a2a2a2a2-0000-4000-8000-000000000002";
const P3 = "a3a3a3a3-0000-4000-8000-000000000003";

function linha(o) {
  const dia = o.dia ?? "2026-11-03";
  const v = { competencia: NOV, fato_gerador: o.fato ?? "Venda", tipo_lancamento: o.tipo ?? "Cobrança", descricao_lancamento: o.desc, valor: o.valor, base_calculo: 0, percentual_taxa: 0, pedido_associado_ifood: o.pedido ?? "", pedido_associado_ifood_curto: o.pedido ? o.pedido.slice(0, 4) : "", motivo_cancelamento: "", data_criacao_pedido_associado: o.pedido ? `${dia}T12:00:00.000Z` : "", data_repasse_esperada: o.repasse ?? "2026-12-02", valor_transacao: o.saldo, loja_id: "LOJA-SINTETICA", cnpj: "00000000000000", data_faturamento: `${dia}T12:30:00.000Z`, data_apuracao_inicio: o.ini ?? "2026-11-02", data_apuracao_fim: o.fim ?? "2026-11-08", valor_cesta_final: o.cesta ?? 0, responsavel_transacao: "IFOOD", impacto_no_repasse: o.impacto ?? "SIM", id_saldo: o.idSaldo ?? "S1", metodo_pagamento: o.metodo ?? "Pix" };
  return COLUNAS.map((k) => v[k]).join(";");
}
const arquivo = (linhas) => texto([COLUNAS.join(";"), ...linhas].join(String.fromCharCode(10)));

// P1: itens 50 + entrega 7 + taxa do cliente 1 − loja 5 − iFood 4 = cliente pagou 49. Repasse = 49 + 4 − 1 − 8 − 2,50 = 41,50.
const pedido1 = (saldo = 41.5) => [
  linha({ pedido: P1, tipo: "Entrada Financeira", desc: "Entrada Financeira", valor: 49, cesta: 50, saldo }),
  linha({ pedido: P1, tipo: "Subsídio", desc: "Promoção custeada pela loja", valor: -5, cesta: 50, impacto: "NÃO", saldo }),
  linha({ pedido: P1, tipo: "Subsídio", desc: "Promoção custeada pelo iFood", valor: 4, cesta: 50, saldo }),
  linha({ pedido: P1, tipo: "Retenção", desc: "Taxa de serviço iFood cobrada do cliente", valor: -1, cesta: 50, saldo }),
  linha({ pedido: P1, desc: "Comissão do iFood (entrega própria da loja)", valor: -8, cesta: 50, saldo }),
  linha({ pedido: P1, desc: "Taxa de transação", valor: -2.5, cesta: 50, saldo }),
];
// P2: pago direto à loja (dinheiro): 30 de produtos, fora do repasse; a comissão sai do repasse.
const pedido2 = [
  linha({ pedido: P2, dia: "2026-11-04", tipo: "Entrada Financeira", desc: "Entrada Financeira", valor: 30, cesta: 30, impacto: "NÃO", metodo: "Dinheiro", idSaldo: "S2", saldo: -13.6 }),
  linha({ pedido: P2, dia: "2026-11-04", desc: "Comissão do iFood (entrega própria da loja)", valor: -3.6, cesta: 30, idSaldo: "S2", saldo: -13.6 }),
  linha({ dia: "2026-11-04", fato: "Ocorrência Avulsa", tipo: "Ocorrência", desc: "ocorrência de débito para contratação do pacote de anúncios por parte do parceiro.", valor: -10, idSaldo: "S2", saldo: -13.6 }),
];
const base = () => [...pedido1(), ...pedido2];

async function importar(n, linhas, { contexto = c, fim = "2026-11-17", substitui } = {}) {
  const r = await n.receberArquivoParaImportacao(contexto, { fonte: "IFOOD", tipoRelatorio: "IFOOD_CONCILIACAO", tipoMime: "text/csv", conteudo: arquivo(linhas), periodoInicio: "2026-11-01", periodoFim: fim, ...(substitui ? { substituiImportacaoId: substitui } : {}) });
  assert.equal(r.importacao.estado, "PRONTO_PARA_IMPORTAR", JSON.stringify(r.previa.erros));
  const conf = await n.confirmarImportacao(contexto, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST });
  return { imp: conf.importacao, previa: r.previa, relatorio: conf.relatorio };
}
const novo = () => montar({ relogio: () => AGORA }).nucleo;
const aplicar = (n, imp, contexto = c) => n.aplicarConciliacaoIfood(contexto, { importacaoId: imp.id, justificativa: JUST });
const ativos = async (n, contexto = c) => (await n.consultarRegistros(contexto, { tipo: "LANCAMENTO" })).filter((l) => l.conciliacaoIfood && l.situacao === "ATIVO");
const valorDe = (lista, comp) => lista.filter((l) => l.conciliacaoIfood.componente === comp).reduce((s, l) => s + l.valorCentavos, 0);
const repasses = async (n, contexto = c) => (await n.consultarRegistros(contexto, { tipo: "RECEBIVEL" })).filter((r) => r.situacao !== "CANCELADA");

test("prévia não grava; aplicação separa produtos e entregas e preserva cada despesa na sua categoria", async () => {
  const n = novo();
  const { imp, relatorio } = await importar(n, base());
  assert.equal(relatorio.inseridos, 9, "todas as linhas ficam preservadas");
  assert.equal((await ativos(n)).length, 0, "importar não lança");
  const p = await n.previaDaConciliacaoIfood(c, { importacaoId: imp.id });
  assert.deepEqual([p.podeAplicar, p.lancamentos.criar, p.repasses.criar], [true, 8, 1]);
  assert.deepEqual([p.valores.produtosCentavos, p.valores.entregasCentavos, p.valores.faturamentoCentavos, p.valores.liquidoCentavos], [8000, 700, 8700, 5790]);
  assert.equal((await ativos(n)).length, 0, "a prévia não grava");
  await aplicar(n, imp);
  const l = await ativos(n);
  assert.deepEqual(["PRODUTOS", "ENTREGAS", "PROMOCOES_LOJA", "COMISSOES", "TAXA_TRANSACAO", "ANUNCIOS"].map((k) => valorDe(l, k)), [8000, 700, 500, 1160, 250, 1000]);
  const cat = (k) => l.find((x) => x.conciliacaoIfood.componente === k).categoria;
  assert.deepEqual([cat("PRODUTOS"), cat("ENTREGAS"), cat("PROMOCOES_LOJA"), cat("COMISSOES"), cat("TAXA_TRANSACAO"), cat("ANUNCIOS")], ["VENDA_IFOOD", "ENTREGAS_IFOOD", "PROMOCOES_SUBSIDIADAS", "COMISSOES_IFOOD", "TAXAS_DE_PROCESSAMENTO", "ANUNCIOS_IFOOD"]);
  assert.ok(l.every((x) => x.origem.tipo === "IMPORTACAO" && x.origem.id === imp.id && x.canal === "IFOOD"), "cada lançamento aponta para a importação");
  const mov = await CONSULTAS["/movimentos-conciliacao-ifood"](n, c, { data: "2026-11-03" });
  assert.equal(mov.length, 6, "o dia abre nas linhas originais do relatório");
});

test("DRE: faturamento discriminado, resultado igual ao líquido e pagamento direto sem receita adicional", async () => {
  const n = novo();
  const { imp } = await importar(n, base());
  await aplicar(n, imp);
  const a = await n.apurarCompetencia(c, { competencia: NOV });
  const fat = a.indicadores.FATURAMENTO_BRUTO_PROPRIO;
  assert.equal(fat.valorCentavos, 8700, "os R$ 30,00 pagos direto à loja já estão nos produtos");
  assert.equal(fat.porCanal.find((x) => x.canal === "IFOOD").valorCentavos, 8700);
  const nomes = JSON.stringify(a.dre ?? a.indicadores);
  assert.match(nomes, /Vendas pelo iFood/);
  assert.match(nomes, /Entregas da loja pelo iFood/);
  assert.equal(a.indicadores.RESULTADO_GERENCIAL.valorCentavos, 5790);
});

test("repasse é previsão por ciclo; pagamento direto não vira recebível nem movimentação", async () => {
  const n = novo();
  const linhas = [...pedido1(), linha({ pedido: P3, dia: "2026-11-10", tipo: "Entrada Financeira", desc: "Entrada Financeira", valor: 20, cesta: 20, ini: "2026-11-09", fim: "2026-11-15", repasse: "2026-12-09", idSaldo: "S3", saldo: 20 })];
  const { imp } = await importar(n, linhas);
  await aplicar(n, imp);
  const r = (await repasses(n)).sort((a, x) => a.dataPrevista.localeCompare(x.dataPrevista));
  assert.deepEqual(r.map((x) => [x.dataPrevista, x.saldoCentavos, x.liquidadoCentavos, x.processador]), [["2026-12-02", 4150, 0, "IFOOD"], ["2026-12-09", 2000, 0, "IFOOD"]]);
  assert.equal((await n.consultarRegistros(c, { tipo: "MOVIMENTACAO" })).length, 0, "data prevista não é recebimento");
  const { nucleo: m } = montar({ relogio: () => AGORA });
  const so = await importar(m, pedido2);
  const prev = await m.previaDaConciliacaoIfood(c, { importacaoId: so.imp.id });
  assert.equal(prev.valores.recebidoDiretoCentavos, 3000);
  await aplicar(m, so.imp);
  assert.equal((await repasses(m)).length, 0, "ciclo só com débito não gera valor a receber");
});

test("aplicar de novo e reenviar o mesmo arquivo não duplicam nada", async () => {
  const n = novo();
  const { imp } = await importar(n, base());
  await aplicar(n, imp);
  const antes = (await ativos(n)).map((l) => l.id).sort();
  const r = await aplicar(n, imp);
  assert.equal(r.repetido, true);
  assert.deepEqual((await ativos(n)).map((l) => l.id).sort(), antes);
  const reenvio = await n.receberArquivoParaImportacao(c, { fonte: "IFOOD", tipoRelatorio: "IFOOD_CONCILIACAO", tipoMime: "text/csv", conteudo: arquivo(base()), periodoInicio: "2026-11-01", periodoFim: "2026-11-17" });
  assert.equal(reenvio.repetido, true);
  assert.equal((await repasses(n)).length, 1);
});

test("relatório complementar: só o novo entra, o dia que mudou ganha nova versão e o anterior fica cancelado", async () => {
  const n = novo();
  const { imp } = await importar(n, pedido1());
  await aplicar(n, imp);
  const extra = linha({ pedido: P3, dia: "2026-11-05", tipo: "Entrada Financeira", desc: "Entrada Financeira", valor: 20, cesta: 20, saldo: 61.5 });
  const seg = await importar(n, [...pedido1(61.5), extra]);
  assert.deepEqual([seg.relatorio.inseridos, seg.relatorio.jaImportados, seg.relatorio.conflitosNaoGravados], [1, 6, 0], "o saldo do ciclo aberto mudou e isso não é conflito");
  await aplicar(n, seg.imp);
  assert.equal(valorDe(await ativos(n), "PRODUTOS"), 7000);
  const r = await repasses(n);
  assert.deepEqual(r.map((x) => x.saldoCentavos), [6150], "o repasse do ciclo é atualizado, sem somar duas vezes");
  const todos = (await n.consultarRegistros(c, { tipo: "RECEBIVEL" }));
  assert.deepEqual(todos.map((x) => x.situacao).sort(), ["ABERTA", "CANCELADA"].sort());
});

test("calendário: dia importado tem valores próprios; dia fora do arquivo fica sem registro; diferença com a SAIPOS fica pendente", async () => {
  const n = novo();
  const s = await n.receberArquivoParaImportacao(c, { fonte: "SAIPOS", tipoRelatorio: "SAIPOS_VENDAS", tipoMime: "text/csv", conteudo: saiposVendas([{ pedido: "1", data: "03/11/2026 12:00", canal: "iFood", forma: "Online", itens: 4800, total: 4800, parceiro: P1 }]), periodoInicio: "2026-11-03", periodoFim: "2026-11-03" });
  await n.confirmarImportacao(c, { importacaoId: s.importacao.id, impressaoPrevia: s.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST });
  const { imp } = await importar(n, base());
  const antes = await n.consultarCalendarioDeFaturamento(c, { canal: "IFOOD", mes: NOV });
  assert.ok(antes.dias.find((d) => d.data === "2026-11-03").pendencias.some((p) => p.codigo === "CONCILIACAO_NAO_APLICADA"));
  await aplicar(n, imp);
  const cal = await n.consultarCalendarioDeFaturamento(c, { canal: "IFOOD", mes: NOV });
  assert.equal(cal.granularidadeDiaria, true);
  const dia = cal.dias.find((d) => d.data === "2026-11-03");
  assert.deepEqual([dia.ifoodOficial.pedidos, dia.ifoodOficial.faturamentoCentavos, dia.ifoodOficial.produtosCentavos, dia.ifoodOficial.entregasCentavos, dia.ifoodOficial.comissoesCentavos, dia.ifoodOficial.taxasCentavos, dia.ifoodOficial.liquidoCentavos], [1, 5700, 5000, 700, 800, 250, 4150]);
  assert.ok(dia.estados.includes("IMPORTADO"));
  assert.ok(dia.estados.includes("DIVERGENCIA"), "SAIPOS 48,00 × produtos 50,00");
  assert.equal(dia.divergencias.find((x) => x.codigo === "DIFERENCA_SAIPOS_IFOOD").diferencaCentavos, -200);
  assert.ok(dia.pendencias.some((p) => p.codigo === "REPASSE_PREVISTO"), "repasse continua previsto");
  assert.ok(!dia.estados.includes("CONCILIADO"));
  const vazio = cal.dias.find((d) => d.data === "2026-11-06");
  assert.equal(vazio.ifoodOficial, undefined);
  assert.ok(vazio.estados.includes("SEM_REGISTRO") || vazio.antesDoControle, "mês parcial não aparece como completo");
  assert.equal((await n.consultarRegistros(c, { tipo: "VENDA" })).length, 0, "nenhuma venda criada a partir da SAIPOS");
  await rejeita(n.registrarDiaSemOperacao(c, { canal: "IFOOD", data: "2026-11-03", situacao: "SEM_OPERACAO", justificativa: JUST }), CODIGO.OPERACAO_INVALIDA);
});

test("uma fonte por canal: venda iFood ou demonstrativo no período bloqueiam, e o demonstrativo não entra depois", async () => {
  const n = novo();
  const dem = { periodoInicio: "2026-11-01", periodoFim: "2026-11-08", vendas: "100,00", comissoes: "0,00", taxaPagamento: "0,00", mensalidade: "0,00", servicosEPromocoes: "0,00", ajustes: "0,00", liquido: "100,00", origem: "Sintético", justificativa: JUST };
  await ESCRITAS["/vendas/demonstrativo-ifood"].fazer(n, c, dem);
  const { imp } = await importar(n, base());
  const p = await n.previaDaConciliacaoIfood(c, { importacaoId: imp.id });
  assert.equal(p.podeAplicar, false);
  assert.ok(p.bloqueios.some((b) => b.codigo === "DEMONSTRATIVO_NO_PERIODO"));
  await rejeita(aplicar(n, imp), CODIGO.OPERACAO_INVALIDA);
  assert.equal((await ativos(n)).length, 0, "a recusa não deixa nada pela metade");

  const m = novo();
  const seg = await importar(m, base());
  await aplicar(m, seg.imp);
  await rejeita(ESCRITAS["/vendas/demonstrativo-ifood"].fazer(m, c, dem), CODIGO.CONFLITO_IDEMPOTENCIA);
});

test("isolamento: outra unidade e outra empresa não veem nem recebem os lançamentos", async () => {
  const n = novo();
  const irma = ctx(ORG_A, UNI_A2);
  const fora = ctx(ORG_B, UNI_B);
  const { imp } = await importar(n, base());
  await aplicar(n, imp);
  assert.equal((await ativos(n, irma)).length, 0);
  assert.equal((await ativos(n, fora)).length, 0);
  assert.equal((await repasses(n, irma)).length, 0);
  await rejeita(n.previaDaConciliacaoIfood(irma, { importacaoId: imp.id }), CODIGO.NAO_ENCONTRADO);
  await rejeita(aplicar(n, imp, fora), CODIGO.NAO_ENCONTRADO);
  const cal = await n.consultarCalendarioDeFaturamento(irma, { canal: "IFOOD", mes: NOV });
  assert.ok(cal.dias.every((d) => !d.ifoodOficial));
});

test("permissão: quem só vê não aplica; rota de escrita e de prévia usam o mesmo núcleo", async () => {
  const n = novo();
  const { imp } = await importar(n, base());
  await rejeita(aplicar(n, imp, ctx(undefined, undefined, ["financeiro_v2.ver"])), CODIGO.PERMISSAO_INSUFICIENTE);
  const p = await CONSULTAS["/previa-conciliacao-ifood"](n, c, { importacao: imp.id });
  assert.equal(p.podeAplicar, true);
  const r = await ESCRITAS["/importacao/ifood-conciliacao/aplicar"].fazer(n, c, { importacao: imp.id, justificativa: JUST });
  assert.equal(r.lancamentos.criar, 8);
});

test("unidade que usa o SWF (Subway): a conferência com a SAIPOS não se aplica — nada de 'dias sem SAIPOS' pendentes; valores idênticos", async () => {
  const comSaipos = novo();
  const { imp: impA } = await importar(comSaipos, base());
  const a = await comSaipos.previaDaConciliacaoIfood(c, { importacaoId: impA.id });
  assert.equal(a.conferenciaSaipos.situacao, "PENDENTE_DE_CONFERENCIA", "unidade SAIPOS: segue como antes");
  const swf = novo();
  await ESCRITAS["/configuracoes/unidade"].fazer(swf, c, { nomeExibicao: "Subway sintética", justificativa: JUST });
  await swf.configurarFontesDeFaturamento(c, { fontes: ["SWF", "IFOOD", "NOVENTA_E_NOVE_FOOD"], justificativa: JUST });
  const { imp: impB } = await importar(swf, base());
  const b = await swf.previaDaConciliacaoIfood(c, { importacaoId: impB.id });
  assert.equal(b.conferenciaSaipos.situacao, "NAO_APLICAVEL");
  assert.deepEqual(b.conferenciaSaipos.diasSemSaipos, []);
  assert.deepEqual(b.valores, a.valores, "a conferência não muda nenhum valor");
});

test("Anota AI fora das opções operacionais da unidade SWF (Subway); unidade SAIPOS (Açaí) mantém", async () => {
  const saipos = novo();
  const cs = await saipos.consultarConfiguracoes(c);
  assert.ok(cs.canais.some((x) => x.codigo === "ANOTA_AI") && cs.processadores.some((x) => x.codigo === "ANOTA_AI"));
  const swf = novo();
  await ESCRITAS["/configuracoes/unidade"].fazer(swf, c, { nomeExibicao: "Subway sintética", justificativa: JUST });
  await swf.configurarFontesDeFaturamento(c, { fontes: ["SWF", "IFOOD", "NOVENTA_E_NOVE_FOOD"], justificativa: JUST });
  const cw = await swf.consultarConfiguracoes(c);
  assert.ok(!cw.canais.some((x) => x.codigo === "ANOTA_AI") && !cw.processadores.some((x) => x.codigo === "ANOTA_AI"));
  assert.ok(cw.canais.some((x) => x.codigo === "IFOOD"));
});

test("promoção custeada pela REDE: compõe a cesta como a do iFood (sem receita adicional, sem duplicar faturamento); entrega fecha", async () => {
  // Espelha um pedido real: cesta 32 + entrega da loja 6,99; cliente pagou 24,99 (+0,99 de taxa); iFood 4,50 e rede 7,00 + 3,49.
  const p3 = (desc, valor, extra = {}) => linha({ pedido: P3, tipo: extra.tipo ?? "Subsídio", desc, valor, cesta: 32, saldo: 35.28, ...extra });
  const n = novo();
  const { imp } = await importar(n, [
    p3("Entrada Financeira", 24.99, { tipo: "Entrada Financeira" }), p3("Promoção custeada pelo iFood", 4.5), p3("Promoção custeada pela rede", 7),
    p3("Promoção custeada pela rede no delivery", 3.49), p3("Taxa de serviço iFood cobrada do cliente", -0.99, { tipo: "Retenção" }),
    p3("Comissão do iFood", -2.85, { tipo: "Cobrança" }), p3("Taxa de transação", -0.86, { tipo: "Cobrança" }),
  ]);
  const p = await n.previaDaConciliacaoIfood(c, { importacaoId: imp.id });
  assert.equal(p.valores.produtosCentavos, 3200);
  assert.equal(p.valores.entregasCentavos, 699, "entrega da loja correta (antes: −3,50)");
  assert.equal(p.valores.faturamentoCentavos, 3899);
  assert.equal(p.valores.promocoesRedeCentavos, 1049, "subsídio da rede visível à parte, informativo");
  assert.equal(p.valores.liquidoCentavos, 3528, "líquido = o que o iFood paga");
  assert.equal(p.valores.semClassificacaoCentavos, 0);
  assert.deepEqual(p.pendenciasDeClassificacao, [], "a rede não vira pendência nem receita adicional");
  assert.ok(!p.bloqueios.some((b) => b.codigo === "LINHA_NAO_FECHA"));
  assert.deepEqual(p.porCompetencia.map((m) => [m.competencia, m.liquidoCentavos]), [["2026-11", 3528]]);
});

test("plano SUBWAY traz as categorias de decisão do iFood; o plano da açaiteria não muda", async () => {
  const { MODELO_DE_PLANO } = await import("../../src/modules/financeiro-v2/dominio/planoDeContas.js");
  const sub = MODELO_DE_PLANO.SUBWAY.map((x) => x.codigo);
  assert.ok(sub.includes("RESSARCIMENTOS") && sub.includes("AJUSTES_DE_CANCELAMENTOS_E_ESTORNOS"));
  const acai = MODELO_DE_PLANO.ACAITERIA.map((x) => x.codigo);
  assert.ok(!acai.includes("RESSARCIMENTOS") && !acai.includes("AJUSTES_DE_CANCELAMENTOS_E_ESTORNOS"));
});

test("promoção custeada pela INDÚSTRIA: compõe a cesta como a da rede/iFood (sem receita extra, sem pendência, sem entrega negativa); líquido fecha", async () => {
  // Espelha os pedidos reais 6305 (cesta 35) e 2805 (entrega do iFood: o cliente paga a taxa de entrega e a indústria cobre 12).
  const P4 = "a4a4a4a4-0000-4000-8000-000000000004";
  const P5 = "a5a5a5a5-0000-4000-8000-000000000005";
  const a = (desc, valor, extra = {}) => linha({ pedido: P4, tipo: extra.tipo ?? "Subsídio", desc, valor, cesta: 35, saldo: 29.57, ...extra });
  const b = (desc, valor, extra = {}) => linha({ pedido: P5, tipo: extra.tipo ?? "Subsídio", desc, valor, cesta: 28, saldo: 22.26, ...extra });
  const n = novo();
  const { imp } = await importar(n, [
    a("Entrada Financeira", 15.99, { tipo: "Entrada Financeira" }), a("Promoção custeada pelo iFood", 6.99), a("Promoção custeada pela loja", -8, { impacto: "NÃO" }), a("Promoção custeada pela Indústria", 12),
    a("Taxa de serviço iFood cobrada do cliente", -0.99, { tipo: "Retenção" }), a("Comissão do iFood", -3.4, { tipo: "Cobrança" }), a("Taxa de transação", -1.02, { tipo: "Cobrança" }),
    b("Entrada Financeira", 33.98, { tipo: "Entrada Financeira" }), b("Promoção custeada pela Indústria", 12), b("Taxa entrega iFood", -16.99, { tipo: "Retenção" }),
    b("Taxa de serviço iFood cobrada do cliente", -0.99, { tipo: "Retenção" }), b("Comissão do iFood (entrega iFood)", -4.9, { tipo: "Cobrança" }), b("Taxa de transação", -0.84, { tipo: "Cobrança" }),
  ]);
  const p = await n.previaDaConciliacaoIfood(c, { importacaoId: imp.id });
  assert.ok(!p.bloqueios.some((x) => x.codigo === "LINHA_NAO_FECHA"), "nenhuma entrega negativa");
  assert.ok(!p.bloqueios.some((x) => x.codigo === "VALOR_A_CLASSIFICAR"), "a indústria não vira lançamento a classificar");
  assert.deepEqual(p.pendenciasDeClassificacao, []);
  assert.equal(p.valores.produtosCentavos, 6300);
  assert.equal(p.valores.entregasCentavos, 699 + 0, "6305: 15,99−35+8+6,99+12−0,99 = 6,99; 2805: 33,98−28+12−17,98 = 0");
  assert.equal(p.valores.promocoesIndustriaCentavos, 2400, "subsídio da indústria visível à parte, informativo");
  assert.equal(p.valores.semClassificacaoCentavos, 0);
  assert.equal(p.valores.liquidoCentavos, 2957 + 2226, "líquido = o que o iFood repassa (nada é somado duas vezes)");
  assert.equal(p.valores.liquidoCentavos, p.valores.repassePrevistoCentavos);
});

test("registro já importado como NÃO_RECONHECIDO é relido pela regra atual (indústria) sem reimportar; reconhecidos não mudam", async () => {
  const { consolidarConciliacaoIfood } = await import("../../src/modules/financeiro-v2/importacao/fontes/ifoodConciliacao.js");
  const dados = (componente, descricaoOriginal, extra = {}) => ({ componente, descricaoOriginal, fatoGerador: "Venda", tipoLancamento: "Subsídio", competenciaInformada: NOV, pedido: "p-x", pedidoCurto: "1", dataPedido: "2026-11-03", cestaCentavos: 2800, baseCalculoCentavos: 0, impactaRepasse: true, idSaldo: "S", apuracaoInicio: "2026-11-01", apuracaoFim: "2026-11-07", repasseEsperado: "2026-12-02", estabelecimento: "L", ...extra });
  const reg = (linhaN, d, valor) => ({ linha: linhaN, data: "2026-11-03", competencia: NOV, valorCentavos: valor, dados: d, original: { valor_transacao: "0" } });
  const r = consolidarConciliacaoIfood([
    reg(1, dados("ENTRADA", "Entrada Financeira"), 1599), reg(2, dados("NAO_RECONHECIDO", "Promoção custeada pela Indústria"), 1200), reg(3, dados("PROMOCAO_IFOOD", "Promoção custeada pelo iFood"), 699),
  ], { conferirSaldos: false });
  assert.ok(!r.divergencias.some((d) => d.codigo === "LINHA_NAO_FECHA" || d.codigo === "VALOR_A_CLASSIFICAR"), JSON.stringify(r.divergencias));
  assert.equal(r.resumo.total.promocaoIndustriaCentavos, 1200);
  assert.equal(r.resumo.total.entregaLojaCentavos, 698, "1599 − 2800 + 699 + 1200");
  assert.equal(r.resumo.pendenciasDeClassificacao.length, 0);
});

// ------------------------------------------------------------------------------------------- testes controlados (03/12/2026)
// Mesmo pedido, relatório corrigido do mesmo período: cada componente muda sozinho. Só o relatório oficial é fonte (sem API).
const pedidoV = ({ promoLoja = -5, promoIfood = 4, comissao = -8, taxa = -2.5, entrada = 49, repasse = "2026-12-02" } = {}) => {
  const saldo = entrada + promoIfood - 1 + comissao + taxa;
  const o = { pedido: P1, cesta: 50, saldo, repasse };
  return [
    linha({ ...o, tipo: "Entrada Financeira", desc: "Entrada Financeira", valor: entrada }),
    linha({ ...o, tipo: "Subsídio", desc: "Promoção custeada pela loja", valor: promoLoja, impacto: "NÃO" }),
    linha({ ...o, tipo: "Subsídio", desc: "Promoção custeada pelo iFood", valor: promoIfood }),
    linha({ ...o, tipo: "Retenção", desc: "Taxa de serviço iFood cobrada do cliente", valor: -1 }),
    linha({ ...o, desc: "Comissão do iFood (entrega própria da loja)", valor: comissao }),
    linha({ ...o, desc: "Taxa de transação", valor: taxa }),
  ];
};
const COMP = ["PRODUTOS", "ENTREGAS", "PROMOCOES_LOJA", "COMISSOES", "TAXA_TRANSACAO"];
async function corrigir(n, v1, v2) {
  const a = await importar(n, v1); await aplicar(n, a.imp);
  const b = await importar(n, v2, { substitui: a.imp.id });
  const p = await n.previaDaConciliacaoIfood(c, { importacaoId: b.imp.id });
  if (p.podeAplicar) await aplicar(n, b.imp);
  const l = await ativos(n);
  const ap = await n.apurarCompetencia(c, { competencia: NOV });
  return { a, b, p, l, valores: COMP.map((k) => valorDe(l, k)), resultado: ap.indicadores.RESULTADO_GERENCIAL.valorCentavos, repasses: (await repasses(n)).map((r) => [r.dataPrevista, r.saldoCentavos]) };
}
for (const [nome, v2, esperado] of [
  ["IFC-1 comissão alterada", { comissao: -9 }, { valores: [5000, 700, 500, 900, 250], resultado: 4050 }],
  ["IFC-2 taxa de transação alterada", { taxa: -3 }, { valores: [5000, 700, 500, 800, 300], resultado: 4100 }],
  ["IFC-3 desconto da loja alterado", { promoLoja: -6, entrada: 48 }, { valores: [5000, 700, 600, 800, 250], resultado: 4050 }],
  ["IFC-4 incentivo do iFood alterado (cliente paga menos, iFood cobre mais)", { promoIfood: 5, entrada: 48 }, { valores: [5000, 700, 500, 800, 250], resultado: 4150, semMudanca: true }],
]) {
  test(`${nome}: só o componente muda (nova versão; a anterior cancelada com histórico); DRE = líquido novo; repasse previsto atualizado`, async () => {
    const n = novo();
    const r = await corrigir(n, pedidoV(), pedidoV(v2));
    assert.equal(r.p.podeAplicar, true, JSON.stringify(r.p.bloqueios));
    assert.deepEqual(r.valores, esperado.valores);
    assert.equal(r.resultado, esperado.resultado);
    assert.deepEqual(r.repasses, [["2026-12-02", esperado.resultado]]);
    const todos = (await n.consultarRegistros(c, { tipo: "LANCAMENTO" })).filter((l) => l.conciliacaoIfood);
    // Incentivo do iFood não é receita nem despesa da loja: se só ele muda (e o cliente paga a diferença), nada da loja muda.
    assert.equal(todos.some((l) => l.situacao === "CANCELADO"), !esperado.semMudanca, "a versão anterior fica cancelada (não apagada) quando algo da loja muda");
    assert.equal((await aplicar(n, r.b.imp)).repetido, true, "reaplicar não muda nada");
  });
}

test("IFC-5 repasse alterado (nova data prevista): previsão substituída; com recebimento vinculado a mudança é bloqueada", async () => {
  const n = novo();
  const r = await corrigir(n, pedidoV(), pedidoV({ repasse: "2026-12-09" }));
  assert.equal(r.p.podeAplicar, true, JSON.stringify(r.p.bloqueios));
  assert.deepEqual(r.repasses, [["2026-12-09", 4150]]);
  assert.equal(r.resultado, 4150, "mudar a data do repasse não muda a DRE");
});

test("IFC-6 ajuste retroativo em dia já aplicado + arquivo antigo depois do novo: o antigo não desfaz a correção", async () => {
  const n = novo();
  const v1 = await importar(n, pedidoV()); await aplicar(n, v1.imp);
  const v2 = await importar(n, pedidoV({ comissao: -9 }), { substitui: v1.imp.id }); await aplicar(n, v2.imp);
  const antigo = await n.receberArquivoParaImportacao(c, { fonte: "IFOOD", tipoRelatorio: "IFOOD_CONCILIACAO", tipoMime: "text/csv", conteudo: arquivo(pedidoV()), periodoInicio: "2026-11-01", periodoFim: "2026-11-17" });
  const estado = antigo.importacao.estado;
  if (estado === "PRONTO_PARA_IMPORTAR") await n.confirmarImportacao(c, { importacaoId: antigo.importacao.id, impressaoPrevia: antigo.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST }).catch(() => null);
  const l = await ativos(n);
  assert.equal(valorDe(l, "COMISSOES"), 900, `o arquivo antigo (estado ${estado}) não volta a comissão de 8,00`);
  assert.equal((await n.apurarCompetencia(c, { competencia: NOV })).indicadores.RESULTADO_GERENCIAL.valorCentavos, 4050);
});
