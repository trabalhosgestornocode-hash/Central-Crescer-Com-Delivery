// 04/12/2026 — iFood: (1) dia operacional no fuso da unidade (instantes UTC "…Z" convertidos; texto sem fuso e datas puras como
// escritos; carimbo original preservado); (2) classificação de lançamento sem regra POR REGISTRO (identidade estável entre
// reimportações), não pela descrição. Dados 100% SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { diaOperacional, fusoValido } from "../../src/modules/financeiro-v2/dominio/tempo.js";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";
import { ctx, montar } from "./helpers/cenario.js";
import { texto } from "./helpers/arquivos.js";

const c = ctx();
const JUST = "Conferido com o relatório sintético.";
const COLUNAS = ["competencia", "fato_gerador", "tipo_lancamento", "descricao_lancamento", "valor", "base_calculo", "percentual_taxa", "pedido_associado_ifood", "pedido_associado_ifood_curto", "motivo_cancelamento", "data_criacao_pedido_associado", "data_repasse_esperada", "valor_transacao", "loja_id", "cnpj", "data_faturamento", "data_apuracao_inicio", "data_apuracao_fim", "valor_cesta_final", "responsavel_transacao", "impacto_no_repasse", "id_saldo", "metodo_pagamento"];
const linha = (o) => {
  const v = { competencia: o.comp ?? "2026-11", fato_gerador: o.fato ?? "Venda", tipo_lancamento: o.tipo ?? "Cobrança", descricao_lancamento: o.desc, valor: o.valor, base_calculo: 0, percentual_taxa: 0,
    pedido_associado_ifood: o.pedido ?? "", pedido_associado_ifood_curto: o.pedido ? o.pedido.slice(0, 4) : "", motivo_cancelamento: "", data_criacao_pedido_associado: o.pedido ? (o.criado ?? o.fat) : "",
    data_repasse_esperada: o.repasse ?? "2026-12-09", valor_transacao: o.saldo ?? 0, loja_id: "LOJA-SINTETICA", cnpj: "00000000000000", data_faturamento: o.fat, data_apuracao_inicio: o.ini ?? "2026-11-23",
    data_apuracao_fim: o.cfim ?? "2026-11-30", valor_cesta_final: o.cesta ?? 0, responsavel_transacao: "IFOOD", impacto_no_repasse: o.impacto ?? "SIM", id_saldo: o.idSaldo ?? "S1", metodo_pagamento: "Pix" };
  return COLUNAS.map((k) => v[k]).join(";");
};
const arquivo = (linhas) => texto([COLUNAS.join(";"), ...linhas].join(String.fromCharCode(10)));
const venda = (pedido, fat, valor = 50) => [
  linha({ pedido, fat, tipo: "Entrada Financeira", desc: "Entrada Financeira", valor, cesta: valor }),
  linha({ pedido, fat, desc: "Comissão do iFood (entrega própria da loja)", valor: -5, cesta: valor }),
];
const novo = () => montar({ relogio: () => new Date("2027-01-05T15:00:00.000Z") }).nucleo;
async function importar(n, linhas, { inicio = "2026-11-01", fim = "2027-01-03", substitui } = {}) {
  const r = await n.receberArquivoParaImportacao(c, { fonte: "IFOOD", tipoRelatorio: "IFOOD_CONCILIACAO", tipoMime: "text/csv", conteudo: arquivo(linhas), periodoInicio: inicio, periodoFim: fim, ...(substitui ? { substituiImportacaoId: substitui } : {}) });
  assert.ok(["PRONTO_PARA_IMPORTAR", "IMPORTADO_COM_PENDENCIAS"].includes(r.importacao.estado), JSON.stringify(r.previa.erros));
  const conf = await n.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST });
  return conf.importacao;
}
const configurar = (n, extra = {}) => ESCRITAS["/configuracoes/unidade"].fazer(n, c, { nomeExibicao: "Unidade sintética", justificativa: JUST, ...extra });
const registros = async (n, imp) => n.listarRegistrosImportados(c, { importacaoId: imp.id });

test("UTC-1 dia operacional: instante com fuso é convertido (21h–23h59, virada de dia, mês e ano); sem fuso e data pura ficam como escritos", () => {
  const F = "America/Fortaleza";
  assert.deepEqual(diaOperacional("2026-11-22T00:44:10.123456Z", F), { data: "2026-11-21", convertido: true, dataUtc: "2026-11-22" }, "21:44 do dia 21 no fuso da loja");
  assert.equal(diaOperacional("2026-11-23T02:59:59.999Z", F).data, "2026-11-22", "23:59:59");
  assert.equal(diaOperacional("2026-11-23T03:00:00.000000Z", F).data, "2026-11-23", "meia-noite local");
  assert.equal(diaOperacional("2026-12-01T02:30:00Z", F).data, "2026-11-30", "virada de mês");
  assert.equal(diaOperacional("2027-01-01T01:00:00Z", F).data, "2026-12-31", "virada de ano");
  assert.equal(diaOperacional("2026-11-30T15:00:00.000Z", F).data, "2026-11-30", "meio do dia não muda");
  assert.equal(diaOperacional("2026-12-01T00:30:00-03:00", F).data, "2026-12-01", "offset explícito");
  assert.deepEqual(diaOperacional("2026-11-10T21:00:00", F), { data: "2026-11-10", convertido: false }, "sem fuso: não se presume UTC");
  assert.deepEqual(diaOperacional("2026-12-09", F), { data: "2026-12-09", convertido: false }, "data pura (repasse/apuração)");
  assert.equal(diaOperacional("lixo", F).data, null);
  assert.equal(diaOperacional("2026-12-01T02:30:00Z", "America/Sao_Paulo").data, "2026-11-30", "outro fuso configurável");
  assert.ok(fusoValido("America/Fortaleza") && !fusoValido("Fortaleza") && !fusoValido("America/Nada_Existe"));
});

test("UTC-2 importação: pedidos das 21h–23h59 ficam no dia local; carimbo original preservado; totais do conjunto iguais; reimportar não duplica", async () => {
  const n = novo();
  await configurar(n);
  const linhas = [
    ...venda("a1a1a1a1-0000-4000-8000-000000000001", "2026-11-22T00:44:10.000000Z"), // 21:44 de 21/11
    ...venda("a2a2a2a2-0000-4000-8000-000000000002", "2026-11-21T15:00:00.000000Z"), // 12:00 de 21/11
    ...venda("a3a3a3a3-0000-4000-8000-000000000003", "2026-12-01T02:10:00.000000Z"), // 23:10 de 30/11 (virada de mês)
    linha({ fat: "2026-11-10T21:00:00", fato: "Ocorrência Avulsa", tipo: "Ocorrência", desc: "ocorrência de débito para contratação do pacote de anúncios por parte do parceiro.", valor: -10 }),
  ];
  const imp = await importar(n, linhas);
  const rs = await registros(n, imp);
  const dias = (p) => rs.filter((r) => r.dados.pedido === p).map((r) => r.dataReferencia);
  assert.deepEqual([...new Set(dias("a1a1a1a1-0000-4000-8000-000000000001"))], ["2026-11-21"]);
  assert.deepEqual([...new Set(dias("a3a3a3a3-0000-4000-8000-000000000003"))], ["2026-11-30"], "fica em novembro");
  const a1 = rs.find((r) => r.dados.pedido === "a1a1a1a1-0000-4000-8000-000000000001");
  assert.deepEqual([a1.dados.datas.faturamentoOriginal, a1.dados.datas.faturamentoConvertido, a1.dados.datas.faturamentoDiaUtc, a1.dados.datas.fuso], ["2026-11-22T00:44:10.000000Z", true, "2026-11-22", "America/Fortaleza"]);
  assert.deepEqual([a1.dados.datas.cicloInicio, a1.dados.datas.cicloFim, a1.dados.datas.repassePrevisto, a1.dados.datas.competenciaInformada], ["2026-11-23", "2026-11-30", "2026-12-09", "2026-11"], "ciclo e repasse: datas puras, sem conversão");
  const anuncio = rs.find((r) => r.dados.componente !== "ENTRADA" && !r.dados.pedido);
  assert.deepEqual([anuncio.dataReferencia, anuncio.dados.datas.faturamentoConvertido], ["2026-11-10", false]);
  const { consolidarConciliacaoIfood } = await import("../../src/modules/financeiro-v2/importacao/fontes/ifoodConciliacao.js");
  const { resumo } = consolidarConciliacaoIfood(rs, { conferirSaldos: false });
  assert.equal(resumo.dias.find((d) => d.data === "2026-11-21").pedidos, 2, "agrupamento diário: os dois pedidos do dia 21 juntos");
  assert.equal(resumo.dias.some((d) => d.data === "2026-11-22"), false, "nenhum pedido empurrado para o dia seguinte");
  assert.equal(resumo.dias.reduce((s, x) => s + x.liquidoCentavos, 0), 3 * 4500 - 1000, "o conjunto preserva o total");
  const p = await n.previaDaConciliacaoIfood(c, { importacaoId: imp.id });
  assert.deepEqual(p.porCompetencia.map((x) => x.competencia), ["2026-11"], "o pedido das 23h10 de 30/11 fica em novembro");
  // Nova exportação com as mesmas linhas + uma venda nova: as 7 já importadas são reconhecidas (identidade estável), só a nova entra.
  const r2 = await n.receberArquivoParaImportacao(c, { fonte: "IFOOD", tipoRelatorio: "IFOOD_CONCILIACAO", tipoMime: "text/csv", conteudo: arquivo([...linhas, ...venda("a4a4a4a4-0000-4000-8000-000000000004", "2026-11-25T15:00:00.000000Z")]), periodoInicio: "2026-11-01", periodoFim: "2027-01-03" });
  const conf = await n.confirmarImportacao(c, { importacaoId: r2.importacao.id, impressaoPrevia: r2.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST });
  assert.deepEqual([conf.relatorio.inseridos, conf.relatorio.jaImportados], [2, 7], "reimportar não duplica")
});

test("UTC-3 fuso configurado por unidade é respeitado; valor inválido é recusado", async () => {
  const n = novo();
  await assert.rejects(configurar(n, { fusoHorario: "Fortaleza" }), /Fuso/);
  await configurar(n, { fusoHorario: "America/Noronha" }); // pela rota HTTP de configuração // UTC−2: 00:44Z → 22:44 do dia anterior; 02:30Z → 00:30 do mesmo dia
  const imp = await importar(n, venda("a1a1a1a1-0000-4000-8000-000000000001", "2026-11-22T02:30:00.000000Z"));
  const rs = await registros(n, imp);
  assert.deepEqual([...new Set(rs.map((r) => r.dataReferencia))], ["2026-11-22"]);
  assert.equal(rs[0].dados.datas.fuso, "America/Noronha");
});

test("ADJ-1 classificação POR REGISTRO: dois ADJUSTMENT com a mesma descrição viram duas pendências; decidir um não decide o outro; a decisão sobrevive à reimportação", async () => {
  const n = novo();
  await configurar(n);
  const adj = (fat, valor, idSaldo) => linha({ fat, fato: "Ocorrência Avulsa", tipo: "Ocorrência", desc: "ADJUSTMENT", valor, idSaldo, comp: "2026-11" });
  const linhas = [...venda("a2a2a2a2-0000-4000-8000-000000000002", "2026-11-21T15:00:00.000000Z"), adj("2026-12-01T04:17:00.000000Z", 137, "S7"), adj("2026-11-12T15:00:00.000000Z", -30, "S3")];
  const imp = await importar(n, linhas);
  const p = await n.previaDaConciliacaoIfood(c, { importacaoId: imp.id });
  assert.equal(p.pendenciasDeClassificacao.length, 2, "uma pendência por registro, não uma por descrição");
  for (const x of p.pendenciasDeClassificacao) assert.match(x.chave, /^registro:LOJA-SINTETICA\|S[37]\|IFOOD\|MOVIMENTO_CONCILIACAO\|imp:/);
  const credito = p.pendenciasDeClassificacao.find((x) => x.valorCentavos === 13700);
  assert.deepEqual([credito.data, credito.competenciaInformada, credito.idSaldo, credito.cicloInicio, credito.repassePrevisto, credito.instanteOriginal], ["2026-12-01", "2026-11", "S7", "2026-11-23", "2026-12-09", "2026-12-01T04:17:00.000000Z"],
    "01/12 01:01 no fuso da loja: dia 01/12, competência informada 11/2026 — o conflito fica visível para a decisão");
  const debito = p.pendenciasDeClassificacao.find((x) => x.valorCentavos === -3000);
  await n.classificarLancamentoIfood(c, { chave: debito.chave, categoria: "OUTRAS_DESPESAS", justificativa: JUST });
  const p2 = await n.previaDaConciliacaoIfood(c, { importacaoId: imp.id });
  assert.deepEqual(p2.pendenciasDeClassificacao.map((x) => x.valorCentavos), [13700], "o outro ADJUSTMENT continua pendente");
  // Nova versão do relatório (substitui a anterior) com as mesmas linhas: a decisão continua valendo para o mesmo registro.
  const imp2 = await importar(n, linhas, { substitui: imp.id });
  const p3 = await n.previaDaConciliacaoIfood(c, { importacaoId: imp2.id });
  assert.deepEqual(p3.pendenciasDeClassificacao.map((x) => x.valorCentavos), [13700]);
});

test("ADJ-2 compatibilidade: decisão antiga por DESCRIÇÃO continua valendo (nada muda no que já foi decidido); nenhuma decisão nova nasce por descrição", async () => {
  const n = novo();
  await configurar(n);
  const linhas = [...venda("a2a2a2a2-0000-4000-8000-000000000002", "2026-11-21T15:00:00.000000Z"), linha({ fat: "2026-11-12T15:00:00.000000Z", fato: "Ocorrência Avulsa", tipo: "Ocorrência", desc: "Mensalidade avulsa sintética", valor: -10, idSaldo: "S3" })];
  const imp = await importar(n, linhas);
  const [cfg] = await n.consultarRegistros(c, { tipo: "CONFIGURACAO_UNIDADE" });
  // Estado anterior à mudança: decisão gravada com a chave por descrição (como em produção, se houver).
  await n.configurarUnidade(c, { nomeExibicao: cfg.nomeExibicao, justificativa: JUST });
  const p = await n.previaDaConciliacaoIfood(c, { importacaoId: imp.id });
  assert.equal(p.pendenciasDeClassificacao.length, 1);
  assert.match(p.pendenciasDeClassificacao[0].chave, /^registro:/);
  const { consolidarConciliacaoIfood, chaveDeDescricao } = await import("../../src/modules/financeiro-v2/importacao/fontes/ifoodConciliacao.js");
  const rs = await registros(n, imp);
  const comRegraAntiga = consolidarConciliacaoIfood(rs, { conferirSaldos: false, classificacoes: new Map([[chaveDeDescricao("Mensalidade avulsa sintética"), "MENSALIDADE_IFOOD"]]) });
  assert.equal(comRegraAntiga.resumo.pendenciasDeClassificacao.length, 0, "regra geral já decidida continua aplicada");
});
