// 04/12/2026 — Central iFood MULTILOJA: duas lojas da MESMA unidade (ex.: Sanduíches e Saladas, mesmo CNPJ) importadas em arquivos
// separados. Cada arquivo só é comparado com a(s) loja(s) que traz (id oficial, coluna loja_id): uma loja nunca gera ausentes,
// bloqueios, substituições ou cancelamentos na outra. A área de uma loja não confirma arquivo de outra. Dados 100% SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ESCRITAS, conferirLojaDoArquivo } from "../../src/modules/fv2-integracao/escritas.js";
import { ORG_A, UNI_A2, ctx, montar } from "./helpers/cenario.js";
import { texto } from "./helpers/arquivos.js";

const c = ctx();
const AGORA = new Date("2026-11-18T15:00:00.000Z");
const NOV = "2026-11";
const JUST = "Conferido com o relatório sintético.";
const COLUNAS = ["competencia", "fato_gerador", "tipo_lancamento", "descricao_lancamento", "valor", "base_calculo", "percentual_taxa", "pedido_associado_ifood", "pedido_associado_ifood_curto", "motivo_cancelamento", "data_criacao_pedido_associado", "data_repasse_esperada", "valor_transacao", "loja_id", "cnpj", "data_faturamento", "data_apuracao_inicio", "data_apuracao_fim", "valor_cesta_final", "responsavel_transacao", "impacto_no_repasse", "id_saldo", "metodo_pagamento"];
const LOJA_A = "LOJA-SINTETICA-A"; // ex.: Sanduíches
const LOJA_B = "LOJA-SINTETICA-B"; // ex.: Saladas

function linha(o) {
  const dia = o.dia ?? "2026-11-03";
  const v = { competencia: NOV, fato_gerador: o.fato ?? "Venda", tipo_lancamento: o.tipo ?? "Cobrança", descricao_lancamento: o.desc, valor: o.valor, base_calculo: 0, percentual_taxa: 0, pedido_associado_ifood: o.pedido ?? "", pedido_associado_ifood_curto: o.pedido ? o.pedido.slice(0, 4) : "", motivo_cancelamento: "", data_criacao_pedido_associado: o.pedido ? `${dia}T12:00:00.000Z` : "", data_repasse_esperada: o.repasse ?? "2026-12-02", valor_transacao: o.saldo, loja_id: o.loja ?? "LOJA-SINTETICA-A", cnpj: "00000000000000", data_faturamento: `${dia}T12:30:00.000Z`, data_apuracao_inicio: o.ini ?? "2026-11-02", data_apuracao_fim: o.fim ?? "2026-11-08", valor_cesta_final: o.cesta ?? 0, responsavel_transacao: "IFOOD", impacto_no_repasse: o.impacto ?? "SIM", id_saldo: o.idSaldo ?? "S1", metodo_pagamento: o.metodo ?? "Pix" };
  return COLUNAS.map((k) => v[k]).join(";");
}
const arquivo = (linhas) => texto([COLUNAS.join(";"), ...linhas].join(String.fromCharCode(10)));
// Pedido simples: itens = cesta, cliente paga a cesta (sem entrega, sem promoção), comissão sai do repasse.
const uid = (n) => `c0c0c0c0-0000-4000-8000-${String(n).padStart(12, "0")}`;
// Pedido: entrada (cesta) e comissão; o saldo de cada loja tem id próprio (o iFood paga cada loja separadamente).
const pedido = (n, { dia, loja, cesta, comissao, curto }) => [
  linha({ pedido: uid(n), dia, loja, tipo: "Entrada Financeira", desc: "Entrada Financeira", valor: cesta, cesta, saldo: 0, idSaldo: `S-${loja}` }),
  linha({ pedido: uid(n), dia, loja, desc: "Comissão do iFood (entrega própria da loja)", valor: -comissao, cesta, saldo: 0, idSaldo: `S-${loja}` }),
].map((l) => (curto ? l.replace(`;${uid(n).slice(0, 4)};`, `;${curto};`) : l));
const A1 = [...pedido(1, { dia: "2026-11-03", loja: LOJA_A, cesta: 60, comissao: 7 }), ...pedido(2, { dia: "2026-11-04", loja: LOJA_A, cesta: 40, comissao: 5 })];
const A2 = [...A1, ...pedido(3, { dia: "2026-11-05", loja: LOJA_A, cesta: 30, comissao: 4 })]; // cumulativo: + 05/11
const B1 = [...pedido(11, { dia: "2026-11-03", loja: LOJA_B, cesta: 25, comissao: 3 }), ...pedido(12, { dia: "2026-11-04", loja: LOJA_B, cesta: 15, comissao: 2 })];

const novo = () => montar({ relogio: () => AGORA }).nucleo;
const receber = (n, linhas, { contexto = c, fim = "2026-11-17", substitui } = {}) => n.receberArquivoParaImportacao(contexto, { fonte: "IFOOD", tipoRelatorio: "IFOOD_CONCILIACAO", tipoMime: "text/csv", conteudo: arquivo(linhas), periodoInicio: "2026-11-01", periodoFim: fim, ...(substitui ? { substituiImportacaoId: substitui } : {}) });
async function importar(n, linhas, o = {}) {
  const r = await receber(n, linhas, o);
  assert.equal(r.importacao.estado, "PRONTO_PARA_IMPORTAR", JSON.stringify(r.previa.erros));
  const conf = await n.confirmarImportacao(o.contexto ?? c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST });
  return { imp: conf.importacao, previa: r.previa };
}
const ativos = async (n, loja) => (await n.consultarRegistros(c, { tipo: "REGISTRO_FONTE" })).filter((r) => r.situacao === "ATIVO" && (!loja || r.dados?.estabelecimento === loja));
const naoTocaNaOutraLoja = (previa) => {
  assert.equal(previa.incremental.contagens.ausentes, 0, "nenhum registro da outra loja aparece como ausente");
  assert.deepEqual(previa.incremental.resumoDatas.comBloqueio, [], "nenhum dia bloqueado por registros da outra loja");
  assert.equal(previa.contagens.substituiriam, 0);
  assert.ok(!previa.divergencias.some((d) => d.codigo === "REGISTRO_AUSENTE_NO_ARQUIVO"));
};

for (const [nome, primeiro, segundo, lojaSegundo] of [["Sanduíches e depois Saladas", A1, B1, LOJA_B], ["Saladas e depois Sanduíches", B1, A1, LOJA_A]]) {
  test(`ML-1 ${nome}: a segunda loja só se compara consigo mesma; a primeira fica intacta`, async () => {
    const n = novo();
    await importar(n, primeiro);
    const antes = (await ativos(n)).map((r) => r.id).sort();
    const r = await receber(n, segundo);
    naoTocaNaOutraLoja(r.previa);
    assert.deepEqual(r.previa.lojasNoArquivo, [lojaSegundo]);
    assert.deepEqual(r.previa.incremental.resumoDatas.novas, ["2026-11-03", "2026-11-04"], "os dias são NOVOS para esta loja");
    await n.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST });
    const depois = await ativos(n);
    assert.ok(antes.every((id) => depois.some((x) => x.id === id)), "registros da primeira loja continuam ativos");
    assert.equal(depois.length, antes.length + 4);
  });
}

test("ML-2 reimportar os dois arquivos não duplica; relatório cumulativo de uma loja traz só o novo e não mexe na outra", async () => {
  const n = novo();
  await importar(n, A1);
  await importar(n, B1);
  const rA = await receber(n, A1);
  assert.equal(rA.repetido, true, "mesmo arquivo = mesma importação");
  assert.equal((await ativos(n)).length, 8);
  const cum = await receber(n, A2);
  naoTocaNaOutraLoja(cum.previa);
  assert.deepEqual([cum.previa.contagens.novos, cum.previa.contagens.jaImportados], [2, 4], "só o pedido de 05/11 é novo");
  await n.confirmarImportacao(c, { importacaoId: cum.importacao.id, impressaoPrevia: cum.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST });
  assert.equal((await ativos(n, LOJA_A)).length, 6);
  assert.equal((await ativos(n, LOJA_B)).length, 4, "Saladas intacta");
});

test("ML-3 pedidos com código curto igual em lojas diferentes são pedidos diferentes", async () => {
  const n = novo();
  await importar(n, pedido(21, { dia: "2026-11-06", loja: LOJA_A, cesta: 50, comissao: 6, curto: "7777" }));
  const r = await receber(n, pedido(22, { dia: "2026-11-06", loja: LOJA_B, cesta: 50, comissao: 6, curto: "7777" }));
  assert.equal(r.previa.contagens.novos, 2);
  assert.equal(r.previa.contagens.jaImportados, 0);
});

test("ML-4 versão corrigida de OUTRA loja é recusada (uma loja nunca substitui a outra)", async () => {
  const n = novo();
  const a = await importar(n, A1);
  const r = await receber(n, B1, { substitui: a.imp.id });
  assert.equal(r.importacao.estado, "REJEITADO");
  assert.ok(r.previa.erros.some((e) => e.codigo === "VERSAO_DE_OUTRA_LOJA"));
  assert.equal((await ativos(n, LOJA_A)).length, 4, "nada substituído");
});

test("ML-5 arquivo na aba errada: a prévia avisa e indica a loja certa; a confirmação pela aba errada é recusada", async () => {
  const n = novo();
  const W = (k, b) => ESCRITAS[k].fazer(n, c, b);
  const r = await W("/importacao/receber", { tipoRelatorio: "IFOOD_CONCILIACAO", periodoInicio: "2026-11-01", periodoFim: "2026-11-17", arquivoBase64: Buffer.from(arquivo(B1)).toString("base64"), nomeArquivo: "relatorio.csv", lojaIfood: LOJA_A });
  assert.deepEqual([r.conferenciaDaLoja.confere, r.conferenciaDaLoja.lojaSugerida], [false, LOJA_B]);
  await assert.rejects(W("/importacao/confirmar", { importacao: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST, lojaIfood: LOJA_A }), /não da loja desta aba/);
  assert.equal((await ativos(n)).length, 0, "nada importado na loja errada");
  const ok = await W("/importacao/confirmar", { importacao: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST, lojaIfood: LOJA_B });
  assert.ok(ok.importacao.estado.startsWith("IMPORTADO"));
  assert.equal((await ativos(n, LOJA_B)).length, 4);
  // Regras da conferência
  assert.equal(conferirLojaDoArquivo(LOJA_A, [LOJA_A]).confere, true);
  assert.equal(conferirLojaDoArquivo(LOJA_A, []).confere, false);
  assert.match(conferirLojaDoArquivo(LOJA_A, [LOJA_A, LOJA_B]).mensagem, /mais de uma loja/);
});

test("ML-6 Central iFood por loja: soma das lojas = consolidado; ticket consolidado = faturamento ÷ pedidos (não média dos tickets)", async () => {
  const n = novo();
  const a = await importar(n, A1);
  const b = await importar(n, [...B1, ...pedido(13, { dia: "2026-11-04", loja: LOJA_B, cesta: 20, comissao: 2 })]);
  await n.aplicarConciliacaoIfood(c, { importacaoId: b.imp.id, justificativa: JUST });
  const d = await n.consultarCanalPlataforma(c, { canal: "IFOOD", competencia: NOV });
  assert.equal(d.lojas.length, 2);
  const [la, lb] = [d.lojas.find((l) => l.loja === LOJA_A), d.lojas.find((l) => l.loja === LOJA_B)];
  assert.deepEqual([la.totais.brutoCentavos, la.totais.pedidos, lb.totais.brutoCentavos, lb.totais.pedidos], [10000, 2, 6000, 3]);
  assert.equal(la.totais.brutoCentavos + lb.totais.brutoCentavos, d.totais.brutoCentavos, "soma das lojas = consolidado");
  assert.equal(la.totais.pedidos + lb.totais.pedidos, d.totais.pedidos);
  assert.equal(la.totais.comissoesCentavos + lb.totais.comissoesCentavos, d.totais.comissoesCentavos);
  const ticketConsolidado = Math.round(d.totais.brutoCentavos / d.totais.pedidos);
  assert.equal(ticketConsolidado, 3200, "16.000 ÷ 5 pedidos");
  assert.notEqual(ticketConsolidado, Math.round((la.totais.ticketMedioCentavos + lb.totais.ticketMedioCentavos) / 2), "não é a média simples dos tickets");
  assert.ok(la.importacoes.some((i) => i.id === a.imp.id) && !la.importacoes.some((i) => i.id === b.imp.id), "histórico de importação por loja");
  assert.deepEqual(lb.cobertura.diasComDados, ["2026-11-03", "2026-11-04"]);
  assert.ok(lb.cobertura.diasSemDados.includes("2026-11-05"), "dia sem relatório: sem dados, não zero");
});

test("ML-8 aba da loja operacional: a pendência é da loja e do registro; classificar por ela libera só aquela loja", async () => {
  const n = novo();
  await ESCRITAS["/configuracoes/unidade"].fazer(n, c, { nomeExibicao: "Unidade sintética", justificativa: JUST });
  const a = await importar(n, A1);
  const mensalidade = linha({ loja: LOJA_B, dia: "2026-11-07", fato: "Fechamento", desc: "Mensalidade", valor: -10, saldo: 30, idSaldo: "S-MENS" });
  const b = await importar(n, [...B1, mensalidade]);
  const ler = () => n.consultarCanalPlataforma(c, { canal: "IFOOD", competencia: NOV });
  let d = await ler();
  const [la, lb] = [d.lojas.find((l) => l.loja === LOJA_A), d.lojas.find((l) => l.loja === LOJA_B)];
  assert.deepEqual(la.pendenciasDeClassificacao, [], "a outra loja não herda a pendência");
  assert.deepEqual(la.categoriasPermitidas, []);
  assert.equal(la.importacaoParaAplicar, a.imp.id);
  assert.equal(lb.importacaoParaAplicar, b.imp.id, "aplicar pela aba da loja usa a importação dela");
  assert.equal(lb.pendenciasDeClassificacao.length, 1);
  const [p] = lb.pendenciasDeClassificacao;
  assert.deepEqual([p.descricao, p.valorCentavos, p.idSaldo, p.data, p.cicloInicio, p.repassePrevisto], ["Mensalidade", -1000, "S-MENS", "2026-11-07", "2026-11-02", "2026-12-02"]);
  assert.match(p.chave, new RegExp(`^registro:${LOJA_B}\|S-MENS\|`), "chave por loja e id do saldo (classificação individual)");
  assert.ok(lb.categoriasPermitidas.some((x) => x.codigo === "MENSALIDADE_IFOOD"));
  await n.aplicarConciliacaoIfood(c, { importacaoId: b.imp.id, justificativa: JUST });
  d = await ler();
  assert.ok(d.lojas.find((l) => l.loja === LOJA_A).totais, "a loja sem pendência foi aplicada");
  await n.classificarLancamentoIfood(c, { chave: p.chave, categoria: "MENSALIDADE_IFOOD", justificativa: JUST });
  d = await ler();
  assert.deepEqual(d.lojas.find((l) => l.loja === LOJA_B).pendenciasDeClassificacao, [], "classificada, sai da lista da loja");
  assert.ok(d.lojas.every((l) => l.repasses.every((r) => r.diferencaCentavos === null || Number.isInteger(r.diferencaCentavos))));
});

test("ML-7 outra unidade não vê as lojas desta (escopo da empresa/unidade)", async () => {
  const n = novo();
  await importar(n, A1);
  const outra = ctx(ORG_A, UNI_A2);
  assert.equal((await n.consultarRegistros(outra, { tipo: "REGISTRO_FONTE" })).length, 0);
});
