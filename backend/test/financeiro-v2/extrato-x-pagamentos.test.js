// 04/12/2026 — extrato bancário × pagamentos JÁ registrados (manuais/MOVA). Importar o extrato nunca duplica uma saída que
// já existe: a linha correspondente fica em revisão e é VINCULADA (conciliação) ao pagamento existente.
// Dados 100% SINTÉTICOS. Roda em memória e, com FV2_REPOSITORIO=postgres, no PostgreSQL local isolado.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CODIGO } from "../../src/modules/financeiro-v2/index.js";
import { classificarExtrato, classificarLinhaDoExtrato, partesDoHistorico } from "../../src/modules/financeiro-v2/dominio/extratoXPagamentos.js";
import { montarComCadastros, obrigacao, rejeita, saida } from "./helpers/cenario.js";
import { PERIODO_SETEMBRO, unicredExtrato } from "./helpers/arquivos.js";

const ACEITE = { aceitarPendencias: true, justificativa: "Pendências sintéticas aceitas no teste." };

async function importar(n, c, conteudo) {
  const r = await n.receberArquivoParaImportacao(c, { fonte: "UNICRED", tipoRelatorio: "UNICRED_EXTRATO", tipoMime: "text/csv", conteudo, ...PERIODO_SETEMBRO });
  assert.equal(r.importacao.estado, "PRONTO_PARA_IMPORTAR", JSON.stringify(r.previa.erros));
  return (await n.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, ...(r.previa.totalDivergencias ? ACEITE : {}) })).importacao;
}

/** Pagamento MANUAL já registrado: conta do fornecedor + saída da conta bancária + baixa (como o lançamento rápido / MOVA). */
async function pagamentoManual(m, { valor, data, nome }) {
  const { nucleo: n, c, banco } = m;
  const cp = await n.registrarContraparte(c, { tipo: "FORNECEDOR", nome });
  const conta = (await n.registrarObrigacao(c, obrigacao(cp.id, { valorOriginalCentavos: valor, competencia: "2026-09", dataEmissao: "2026-09-01", vencimento: data, descricao: `Conta ${nome}` }))).obrigacoes[0];
  const mov = (await n.registrarMovimentacao(c, saida(banco.id, valor, { dataEfetiva: data, descricao: `Pagamento ${nome}` }))).movimentacao;
  await n.registrarLiquidacao(c, { movimentacaoId: mov.id, alocacoes: [{ alvoTipo: "OBRIGACAO", alvoId: conta.id, valorCentavos: valor }] });
  return { conta, mov };
}

test("UX-1 regras puras: favorecido + valor comprova; só valor é provável; dois candidatos é ambíguo; soma do mesmo favorecido é agrupada; nada é nova", () => {
  const l = (valor, hist, data = "2026-09-10") => ({ data, sentido: "SAIDA", valorCentavos: valor, historico: hist });
  const cand = [
    { id: "m1", dataEfetiva: "2026-09-10", sentido: "SAIDA", valorCentavos: 6450, nomes: ["Atacado Alfa Sintético"] },
    { id: "m2", dataEfetiva: "2026-09-09", sentido: "SAIDA", valorCentavos: 5000, nomes: [] },
    { id: "m3", dataEfetiva: "2026-09-08", sentido: "SAIDA", valorCentavos: 1200, nomes: ["Gráfica Beta"] },
    { id: "m4", dataEfetiva: "2026-09-08", sentido: "SAIDA", valorCentavos: 1200, nomes: ["Papelaria Gama"] },
    { id: "m5", dataEfetiva: "2026-09-07", sentido: "SAIDA", valorCentavos: 3000, nomes: ["Distribuidora Delta"] },
    { id: "m6", dataEfetiva: "2026-09-08", sentido: "SAIDA", valorCentavos: 4500, nomes: ["Distribuidora Delta"] },
  ];
  assert.deepEqual(partesDoHistorico("DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / ATACADO ALFA SINTETICO )"), { documento: "PGTO PIX", favorecido: "ATACADO ALFA SINTETICO", endToEndId: null });
  const r1 = classificarLinhaDoExtrato(l(6450, "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / ATACADO ALFA SINTETICO )"), cand);
  assert.deepEqual([r1.classe, r1.movimentacaoIds], ["COMPROVADA", ["m1"]]);
  const r2 = classificarLinhaDoExtrato(l(5000, "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / PESSOA QUALQUER )"), cand);
  assert.deepEqual([r2.classe, r2.movimentacaoIds], ["PROVAVEL", ["m2"]], "valor e data sozinhos nunca comprovam");
  assert.equal(classificarLinhaDoExtrato(l(1200, "DEBITO PIX ( Doc.: PGTO PIX / OUTRO NOME )"), cand).classe, "AMBIGUA");
  const r4 = classificarLinhaDoExtrato(l(7500, "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / DISTRIBUIDORA DELTA )"), cand);
  assert.deepEqual([r4.classe, r4.movimentacaoIds.sort()], ["AGRUPADA", ["m5", "m6"]]);
  assert.equal(classificarLinhaDoExtrato(l(9999, "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / DISTRIBUIDORA DELTA )"), cand).classe, "DIVERGENTE");
  assert.equal(classificarLinhaDoExtrato(l(4321, "TARIFA BANCARIA"), cand).classe, "NOVA");
  assert.equal(classificarLinhaDoExtrato(l(6450, "DEBITO PIX ( Doc.: PGTO PIX / ATACADO ALFA SINTETICO )", "2026-09-20"), cand).classe, "NOVA", "fora da janela de datas");
  assert.equal(classificarLinhaDoExtrato({ ...l(6450, "ATACADO ALFA"), sentido: "ENTRADA" }, cand).classe, "NOVA", "sentido diferente não casa");
  const dupla = classificarExtrato([l(5000, "PIX A"), l(5000, "PIX B")], cand);
  assert.deepEqual(dupla.map((x) => x.classe), ["AMBIGUA", "AMBIGUA"], "duas linhas disputando o mesmo pagamento: nenhuma leva");
});

test("UX-2 importar o extrato com pagamentos manuais: nada duplica; comprovada vincula e concilia; nova segue como antes; agrupado 1:N", async () => {
  const m = await montarComCadastros();
  const { nucleo: n, c, banco } = m;
  const a = await pagamentoManual(m, { valor: 6450, data: "2026-09-10", nome: "Atacado Alfa Sintético" });
  const d1 = await pagamentoManual(m, { valor: 3000, data: "2026-09-07", nome: "Distribuidora Delta" });
  const d2 = await pagamentoManual(m, { valor: 4500, data: "2026-09-08", nome: "Distribuidora Delta" });
  const p = await pagamentoManual(m, { valor: 5000, data: "2026-09-09", nome: "Fornecedor Pi" });
  const movsAntes = (await n.consultarRegistros(c, { tipo: "MOVIMENTACAO" })).length;
  const imp = await importar(n, c, unicredExtrato({ saldoInicial: 100000, lancamentos: [
    { data: "10/09/2026", historico: "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / ATACADO ALFA SINTETICO )", valor: -6450 },
    { data: "09/09/2026", historico: "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / DISTRIBUIDORA DELTA )", valor: -7500 },
    { data: "09/09/2026", historico: "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / NOME DIFERENTE )", valor: -5000 },
    { data: "11/09/2026", historico: "TARIFA PACOTE DE SERVICOS", valor: -990 },
  ] }));
  await n.gerarPropostas(c, { importacaoId: imp.id, contaBancariaId: banco.id });
  const ps = await n.listarPropostas(c, { operacao: "MOVIMENTACAO_BANCARIA" });
  const classe = (v) => ps.find((x) => x.valorCentavos === v);
  const cls = (x) => (x.extras ?? x).correspondenciaComPagamento?.classe ?? null;
  assert.deepEqual([6450, 7500, 5000, 990].map((v) => cls(classe(v))), ["COMPROVADA", "AGRUPADA", "PROVAVEL", "NOVA"]);
  for (const v of [6450, 7500, 5000]) assert.equal(classe(v).estado, "AGUARDANDO_REVISAO", `${v} não fica pronta para o lote`);
  assert.equal(classe(990).estado, "PROPOSTA");

  // Aplicar uma linha com pagamento existente é recusado (seria a mesma saída duas vezes).
  await n.aprovarProposta(c, { propostaId: classe(6450).id, justificativa: "Teste: tentar aplicar." });
  await rejeita(n.aplicarProposta(c, { propostaId: classe(6450).id }), CODIGO.OPERACAO_INVALIDA);
  assert.equal((await n.consultarRegistros(c, { tipo: "MOVIMENTACAO" })).length, movsAntes);

  // Comprovada: vincular → conciliação confirmada, saída existente CONCILIADA, proposta encerrada, nenhuma saída nova.
  const v1 = await n.vincularLinhaAoPagamento(c, { propostaId: classe(6450).id, movimentacaoIds: [a.mov.id] });
  assert.equal(v1.situacao, "CONFIRMADA");
  // Agrupada 1:N e provável exigem justificativa.
  await rejeita(n.vincularLinhaAoPagamento(c, { propostaId: classe(7500).id, movimentacaoIds: [d1.mov.id, d2.mov.id] }), CODIGO.OPERACAO_INVALIDA);
  await n.vincularLinhaAoPagamento(c, { propostaId: classe(7500).id, movimentacaoIds: [d1.mov.id, d2.mov.id], justificativa: "Débito único do banco para as duas contas da Delta (comprovante sintético)." });
  // Soma que não fecha é recusada.
  await rejeita(n.vincularLinhaAoPagamento(c, { propostaId: classe(5000).id, movimentacaoIds: [d1.mov.id], justificativa: "Teste de soma errada." }), CODIGO.CONCILIACAO_INVALIDA);
  await n.vincularLinhaAoPagamento(c, { propostaId: classe(5000).id, movimentacaoIds: [p.mov.id], justificativa: "Comprovante do Pix sintético confere favorecido." });
  // Nova: aplica normalmente (tarifa vira movimentação).
  await n.aprovarProposta(c, { propostaId: classe(990).id, justificativa: "Tarifa." });
  await n.aplicarProposta(c, { propostaId: classe(990).id });

  const movs = await n.consultarRegistros(c, { tipo: "MOVIMENTACAO" });
  assert.equal(movs.length, movsAntes + 1, "só a tarifa entrou como movimentação nova");
  for (const mv of [a.mov, d1.mov, d2.mov, p.mov]) assert.equal(movs.find((x) => x.id === mv.id).situacaoConciliacao, "CONCILIADA");
  const finais = await n.listarPropostas(c, { operacao: "MOVIMENTACAO_BANCARIA" });
  assert.deepEqual(finais.map((x) => x.estado).sort(), ["APLICADA", "REJEITADA", "REJEITADA", "REJEITADA"]);
  assert.equal((await n.consultarRegistros(c, { tipo: "LIQUIDACAO" })).length, 4, "nenhuma baixa nova");
  assert.equal((await n.consultarRegistros(c, { tipo: "OBRIGACAO" })).length, 4, "nenhuma despesa nova");
  assert.deepEqual(await n.verificarConservacao(c), []);

  // A mesma saída não pode ser vinculada a outra linha (conciliada acima do valor).
  const imp2 = await importar(n, c, unicredExtrato({ saldoInicial: 50000, lancamentos: [{ data: "10/09/2026", historico: "DEBITO PIX ( Doc.: PGTO PIX / ATACADO ALFA SINTETICO )", valor: -6450, documento: "X2" }] }));
  await n.gerarPropostas(c, { importacaoId: imp2.id, contaBancariaId: banco.id });
  const nova = (await n.listarPropostas(c, { operacao: "MOVIMENTACAO_BANCARIA" })).find((x) => !["APLICADA", "REJEITADA"].includes(x.estado));
  assert.equal(cls(nova), "NOVA", "saída já conciliada não é mais candidata");
});

test("UX-3 marcar como movimentação nova exige justificativa e libera a aplicação; ambígua nunca é vinculada sem a escolha da pessoa", async () => {
  const m = await montarComCadastros();
  const { nucleo: n, c, banco } = m;
  await pagamentoManual(m, { valor: 1200, data: "2026-09-08", nome: "Gráfica Beta" });
  await pagamentoManual(m, { valor: 1200, data: "2026-09-08", nome: "Papelaria Gama" });
  const imp = await importar(n, c, unicredExtrato({ saldoInicial: 10000, lancamentos: [{ data: "08/09/2026", historico: "DEBITO PIX ( Doc.: PGTO PIX / OUTRO NOME )", valor: -1200 }] }));
  await n.gerarPropostas(c, { importacaoId: imp.id, contaBancariaId: banco.id });
  const [p] = await n.listarPropostas(c, { operacao: "MOVIMENTACAO_BANCARIA" });
  assert.equal((p.extras ?? p).correspondenciaComPagamento.classe, "AMBIGUA");
  await rejeita(n.vincularLinhaAoPagamento(c, { propostaId: p.id, movimentacaoIds: (p.extras ?? p).correspondenciaComPagamento.movimentacaoIds }), CODIGO.OPERACAO_INVALIDA);
  await rejeita(n.marcarLinhaComoNova(c, { propostaId: p.id }), CODIGO.ENTRADA_INVALIDA);
  await n.marcarLinhaComoNova(c, { propostaId: p.id, justificativa: "Conferido: é um terceiro Pix, não as duas contas já pagas." });
  await n.aprovarProposta(c, { propostaId: p.id, justificativa: "Movimentação nova conferida." });
  const r = await n.aplicarProposta(c, { propostaId: p.id });
  assert.ok(r.efeitos.some((e) => e.tipo === "MOVIMENTACAO"));
});
