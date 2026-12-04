// 04/12/2026 — iFood por LOJA no faturamento diário (id oficial do estabelecimento). Dados 100% SINTÉTICOS.
// Duas lojas na mesma unidade (ex.: Sanduíches e Saladas): cada dia mostra o iFood consolidado e cada loja; a soma das lojas
// é o consolidado; o nome vem da configuração (ação auditada); dado ausente nunca vira zero.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";
import { ctx, montar, rejeita } from "./helpers/cenario.js";
import { texto } from "./helpers/arquivos.js";

const c = ctx();
const AGORA = new Date("2026-11-18T15:00:00.000Z");
const NOV = "2026-11";
const JUST = "Conferido com o relatório sintético.";
const COLUNAS = ["competencia", "fato_gerador", "tipo_lancamento", "descricao_lancamento", "valor", "base_calculo", "percentual_taxa", "pedido_associado_ifood", "pedido_associado_ifood_curto", "motivo_cancelamento", "data_criacao_pedido_associado", "data_repasse_esperada", "valor_transacao", "loja_id", "cnpj", "data_faturamento", "data_apuracao_inicio", "data_apuracao_fim", "valor_cesta_final", "responsavel_transacao", "impacto_no_repasse", "id_saldo", "metodo_pagamento"];
const LOJA_A = "LOJA-SINTETICA-A";
const LOJA_B = "LOJA-SINTETICA-B";

function linha(o) {
  const dia = o.dia ?? "2026-11-03";
  const v = { competencia: NOV, fato_gerador: o.fato ?? "Venda", tipo_lancamento: o.tipo ?? "Cobrança", descricao_lancamento: o.desc, valor: o.valor, base_calculo: 0, percentual_taxa: 0, pedido_associado_ifood: o.pedido ?? "", pedido_associado_ifood_curto: o.pedido ? o.pedido.slice(0, 4) : "", motivo_cancelamento: "", data_criacao_pedido_associado: o.pedido ? `${dia}T12:00:00.000Z` : "", data_repasse_esperada: o.repasse ?? "2026-12-02", valor_transacao: o.saldo, loja_id: o.loja ?? "LOJA-SINTETICA-A", cnpj: "00000000000000", data_faturamento: `${dia}T12:30:00.000Z`, data_apuracao_inicio: o.ini ?? "2026-11-02", data_apuracao_fim: o.fim ?? "2026-11-08", valor_cesta_final: o.cesta ?? 0, responsavel_transacao: "IFOOD", impacto_no_repasse: o.impacto ?? "SIM", id_saldo: o.idSaldo ?? "S1", metodo_pagamento: o.metodo ?? "Pix" };
  return COLUNAS.map((k) => v[k]).join(";");
}
const arquivo = (linhas) => texto([COLUNAS.join(";"), ...linhas].join(String.fromCharCode(10)));
// Pedido simples: itens = cesta, cliente paga a cesta (sem entrega, sem promoção), comissão sai do repasse.
const pedido = (id, { dia, loja, cesta, comissao }) => [
  linha({ pedido: id, dia, loja, tipo: "Entrada Financeira", desc: "Entrada Financeira", valor: cesta, cesta, saldo: 0 }),
  linha({ pedido: id, dia, loja, desc: "Comissão do iFood (entrega própria da loja)", valor: -comissao, cesta, saldo: 0 }),
];
const uid = (n) => `b0b0b0b0-0000-4000-8000-${String(n).padStart(12, "0")}`;
const LINHAS = [
  ...pedido(uid(1), { dia: "2026-11-03", loja: LOJA_A, cesta: 60, comissao: 7 }),
  ...pedido(uid(2), { dia: "2026-11-03", loja: LOJA_A, cesta: 40, comissao: 5 }),
  ...pedido(uid(3), { dia: "2026-11-03", loja: LOJA_B, cesta: 25, comissao: 3 }),
  ...pedido(uid(4), { dia: "2026-11-04", loja: LOJA_B, cesta: 33, comissao: 4 }),
];

async function importar(n, linhas, { contexto = c, fim = "2026-11-17", substitui } = {}) {
  const r = await n.receberArquivoParaImportacao(contexto, { fonte: "IFOOD", tipoRelatorio: "IFOOD_CONCILIACAO", tipoMime: "text/csv", conteudo: arquivo(linhas), periodoInicio: "2026-11-01", periodoFim: fim, ...(substitui ? { substituiImportacaoId: substitui } : {}) });
  assert.equal(r.importacao.estado, "PRONTO_PARA_IMPORTAR", JSON.stringify(r.previa.erros));
  const conf = await n.confirmarImportacao(contexto, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST });
  return { imp: conf.importacao, previa: r.previa, relatorio: conf.relatorio };
}
const novo = () => montar({ relogio: () => AGORA }).nucleo;
const diaDe = (fd, data) => fd.dias.find((d) => d.data === data);
const ifoodDe = (dia) => dia.canais.find((x) => x.canal === "IFOOD");

test("dia com duas lojas: consolidado = soma das lojas; pedidos e ticket por loja; dia de uma loja só", async () => {
  const n = novo();
  await importar(n, LINHAS);
  const fd = await n.consultarFaturamentoDiario(c, { mes: NOV, compararMesAnterior: false });
  const d3 = ifoodDe(diaDe(fd, "2026-11-03"));
  assert.equal(d3.situacao, "DIARIO");
  assert.equal(d3.brutoCentavos, 12500);
  assert.equal(d3.lojas.length, 2);
  assert.equal(d3.lojas.reduce((s, l) => s + l.brutoCentavos, 0), d3.brutoCentavos, "soma das lojas = iFood consolidado");
  const a = d3.lojas.find((l) => l.loja === LOJA_A);
  assert.deepEqual([a.brutoCentavos, a.pedidos, a.ticketCentavos, a.principal, a.nome], [10000, 2, 5000, true, "Loja principal"]);
  const b = d3.lojas.find((l) => l.loja === LOJA_B);
  assert.deepEqual([b.brutoCentavos, b.pedidos, b.nomeDefinido], [2500, 1, false]);
  const d4 = ifoodDe(diaDe(fd, "2026-11-04"));
  assert.deepEqual(d4.lojas.map((l) => [l.loja, l.brutoCentavos]), [[LOJA_B, 3300]]);
  // Dia sem relatório: sem dados, nunca zero, e sem lojas inventadas.
  const d5 = ifoodDe(diaDe(fd, "2026-11-05"));
  assert.notEqual(d5.situacao, "DIARIO");
  assert.equal(d5.brutoCentavos, undefined);
  assert.equal(d5.lojas, undefined);
  // Mês: por loja, soma = iFood do mês.
  const m = fd.resumo.lojasIfood;
  assert.equal(m.reduce((s, l) => s + l.brutoCentavos, 0), fd.resumo.porCanal.find((x) => x.canal === "IFOOD").brutoCentavos);
  assert.deepEqual(m.find((l) => l.loja === LOJA_B), { ...m.find((l) => l.loja === LOJA_B), brutoCentavos: 5800, pedidos: 2, dias: 2 });
});

test("nomear loja: só id que aparece no relatório oficial; nome muda a exibição, nenhum valor muda; pela rota HTTP", async () => {
  const n = novo();
  await importar(n, LINHAS);
  await rejeita(n.nomearLojaIfood(c, { loja: LOJA_A, nome: "Sanduíches", justificativa: JUST }), "FV2_OPERACAO_INVALIDA"); // unidade sem configuração
  await n.configurarUnidade(c, { nomeExibicao: "Unidade sintética", justificativa: JUST });
  const antes = await n.consultarFaturamentoDiario(c, { mes: NOV, compararMesAnterior: false });
  await rejeita(n.nomearLojaIfood(c, { loja: "LOJA-QUE-NAO-EXISTE", nome: "Outra", justificativa: JUST }), "FV2_NAO_ENCONTRADO");
  await ESCRITAS["/importacao/ifood-conciliacao/nomear-loja"].fazer(n, c, { loja: LOJA_A, nome: "Sanduíches", justificativa: JUST });
  await n.nomearLojaIfood(c, { loja: LOJA_B, nome: "Saladas", justificativa: JUST });
  // Reconfigurar a unidade depois não apaga os nomes.
  await n.configurarUnidade(c, { nomeExibicao: "Unidade sintética 2", justificativa: JUST });
  const depois = await n.consultarFaturamentoDiario(c, { mes: NOV, compararMesAnterior: false });
  const d3 = ifoodDe(diaDe(depois, "2026-11-03"));
  assert.deepEqual(d3.lojas.map((l) => [l.nome, l.nomeDefinido]).sort(), [["Saladas", true], ["Sanduíches", true]]);
  assert.equal(depois.resumo.acumuladoCentavos, antes.resumo.acumuladoCentavos, "nome não muda valor");
  assert.equal(diaDe(depois, "2026-11-03").brutoCentavos, diaDe(antes, "2026-11-03").brutoCentavos);
});
