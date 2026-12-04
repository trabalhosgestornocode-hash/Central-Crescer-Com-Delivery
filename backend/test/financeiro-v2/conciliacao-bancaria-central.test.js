// 04/12/2026 — Central de Conciliação Bancária: saldos oficial × registrado, situações e classes, lote de comprovadas
// REVALIDADO, desfazer auditável (a linha reabre), classificação gerencial sem efeito financeiro, divergência registrada,
// registro em dobro detectado, estorno com efeito zero e as rotas HTTP. Dados 100% SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CODIGO } from "../../src/modules/financeiro-v2/index.js";
import { sugerirClassificacao } from "../../src/modules/financeiro-v2/aplicacao/conciliacaoBancaria.js";
import { CONSULTAS } from "../../src/modules/fv2-integracao/consultas.js";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";
import { montarComCadastros, obrigacao, rejeita, saida } from "./helpers/cenario.js";
import { PERIODO_SETEMBRO, unicredExtrato } from "./helpers/arquivos.js";

const ACEITE = { aceitarPendencias: true, justificativa: "Pendências sintéticas aceitas no teste." };
const PER = { inicio: "2026-09-01", fim: "2026-09-30" };

async function importar(n, c, conteudo) {
  const r = await n.receberArquivoParaImportacao(c, { fonte: "UNICRED", tipoRelatorio: "UNICRED_EXTRATO", tipoMime: "text/csv", conteudo, ...PERIODO_SETEMBRO });
  return (await n.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, ...(r.previa.totalDivergencias ? ACEITE : {}) })).importacao;
}
async function pagamentoManual(m, { valor, data, nome }) {
  const { nucleo: n, c, banco } = m;
  const cp = await n.registrarContraparte(c, { tipo: "FORNECEDOR", nome });
  const conta = (await n.registrarObrigacao(c, obrigacao(cp.id, { valorOriginalCentavos: valor, competencia: "2026-09", dataEmissao: "2026-09-01", vencimento: data, descricao: `Conta ${nome}` }))).obrigacoes[0];
  const mov = (await n.registrarMovimentacao(c, saida(banco.id, valor, { dataEfetiva: data, descricao: `Pagamento ${nome}` }))).movimentacao;
  await n.registrarLiquidacao(c, { movimentacaoId: mov.id, alocacoes: [{ alvoTipo: "OBRIGACAO", alvoId: conta.id, valorCentavos: valor }] });
  return { conta, mov };
}

async function cenario() {
  const m = await montarComCadastros();
  const { nucleo: n, c, banco } = m;
  const alfa = await pagamentoManual(m, { valor: 6450, data: "2026-09-10", nome: "Atacado Alfa Sintético" });
  const beta = await pagamentoManual(m, { valor: 3320, data: "2026-09-11", nome: "Gráfica Beta Sintética" });
  // Mesmo dinheiro lançado DUAS vezes (mesma conta, data e valor) para uma única linha do extrato.
  const d1 = await pagamentoManual(m, { valor: 2750, data: "2026-09-12", nome: "Bebidas Gama Sintética" });
  const d2 = await pagamentoManual(m, { valor: 2750, data: "2026-09-12", nome: "Bebidas Gama Sintética" });
  // Pagamento registrado sem linha no extrato.
  const orfao = await pagamentoManual(m, { valor: 1890, data: "2026-09-13", nome: "Serviço Delta Sintético" });
  const imp = await importar(n, c, unicredExtrato({ saldoInicial: 100000, lancamentos: [
    { data: "10/09/2026", historico: "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / ATACADO ALFA SINTETICO )", valor: -6450 },
    { data: "11/09/2026", historico: "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / GRAFICA BETA SINTETICA )", valor: -3320 },
    { data: "12/09/2026", historico: "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / BEBIDAS GAMA SINTETICA )", valor: -2750 },
    { data: "14/09/2026", historico: "CREDITO RECEBIMENTO DE PIX ( Doc.: CRED PIX / PLATAFORMA SINTETICA )", valor: 48000 },
    { data: "15/09/2026", historico: "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / CARTEIRA SINTETICA )", valor: -7700 },
    { data: "15/09/2026", historico: "ESTORNO PIX PAGO ( Doc.: PGTO PIX / CARTEIRA SINTETICA )", valor: 7700 },
    { data: "16/09/2026", historico: "TARIFA PACOTE DE SERVICOS", valor: -990 },
  ] }));
  await n.gerarPropostas(c, { importacaoId: imp.id, contaBancariaId: banco.id });
  const ps = await n.listarPropostas(c, { operacao: "MOVIMENTACAO_BANCARIA" });
  const de = (v, s) => ps.find((p) => Math.abs(p.valorCentavos) === v && (!s || p.comando.sentido === s));
  return { ...m, alfa, beta, d1, d2, orfao, de };
}

test("CB-1 central: saldos oficial × registrado, situações, classes, registro em dobro, pagamento sem linha e estorno com efeito zero", async () => {
  const k = await cenario();
  const { nucleo: n, c, banco } = k;
  const r = await n.consultarConciliacaoBancaria(c, { contaId: banco.id, ...PER });
  assert.equal(r.conta.id, banco.id);
  assert.equal(r.totalLinhas, 7);
  assert.equal(r.saldos.inicialOficialCentavos, 100000, "saldo inicial vem do próprio extrato");
  assert.equal(r.saldos.finalOficialCentavos, 100000 - 6450 - 3320 - 2750 + 48000 - 7700 + 7700 - 990);
  assert.equal(r.saldos.finalRegistradoCentavos, -(6450 + 3320 + 2750 + 2750 + 1890), "só o que está registrado; nada ajustado");
  assert.equal(r.saldos.diferencaCentavos, r.saldos.finalOficialCentavos - r.saldos.finalRegistradoCentavos);
  const l = (v, s) => r.linhas.find((x) => x.valorCentavos === v && (!s || x.sentido === s));
  assert.deepEqual([l(6450).situacao, l(6450).classe], ["PENDENTE_VINCULO", "COMPROVADA"]);
  assert.equal(l(2750).classe, "AMBIGUA", "dois registros do mesmo dinheiro: nunca vinculado sozinho");
  assert.equal(l(2750).candidatos.length, 2);
  assert.equal(l(48000).situacao, "PENDENTE_REGISTRO");
  assert.equal(l(48000).sugestaoClassificacao, "PIX_RECEBIDO");
  assert.equal(l(7700, "ENTRADA").parDeEstorno, l(7700, "SAIDA").propostaId, "estorno pareado: efeito líquido zero");
  assert.equal(r.resumo.paresDeEstorno, 1);
  assert.equal(r.duplicados.length, 1);
  assert.deepEqual([r.duplicados[0].valorCentavos, r.duplicados[0].registros.length, r.duplicados[0].linhasNoExtrato], [2750, 2, 1]);
  assert.deepEqual(r.semLinha.map((x) => x.valorCentavos), [1890], "pagamento registrado sem linha no extrato");
  assert.ok(r.semLinha[0].pagamentos[0].contraparte.includes("Delta"));
  assert.equal(r.resumo.porClasse.COMPROVADA.quantidade, 2);
  // Filtros.
  assert.deepEqual((await n.consultarConciliacaoBancaria(c, { ...PER, classe: "AMBIGUA" })).linhas.map((x) => x.valorCentavos), [2750]);
  assert.equal((await n.consultarConciliacaoBancaria(c, { ...PER, favorecido: "gráfica" })).linhas.length, 0, "o filtro é por texto do extrato");
  assert.equal((await n.consultarConciliacaoBancaria(c, { ...PER, favorecido: "GRAFICA" })).linhas.length, 1);
  assert.equal((await n.consultarConciliacaoBancaria(c, { ...PER, sentido: "ENTRADA" })).linhas.length, 2);
  await rejeita(n.consultarConciliacaoBancaria(c, { inicio: "2026-09-30", fim: "2026-09-01" }), CODIGO.ENTRADA_INVALIDA);
  // Detalhe: lado a lado com a conta paga.
  const det = await n.detalharLinhaDoExtrato(c, { propostaId: l(6450).propostaId });
  assert.equal(det.linha.candidatos[0].id, k.alfa.mov.id);
  assert.equal(det.linha.candidatos[0].pagamentos[0].alvoId, k.alfa.conta.id);
  assert.deepEqual([det.linha.candidatos[0].diferencaDias, det.linha.candidatos[0].diferencaCentavos], [0, 0]);
});

test("CB-2 lote de comprovadas: revalida antes; só o que segue comprovado entra; nenhuma saída, despesa ou baixa nova", async () => {
  const k = await cenario();
  const { nucleo: n, c, banco } = k;
  const previa = await n.previaDasComprovadas(c, { contaId: banco.id, ...PER });
  assert.equal(previa.aptas, 2);
  assert.equal(previa.valorAptoCentavos, 6450 + 3320);
  // Entre a prévia e o lote, a saída da Beta é conciliada por outro caminho → a revalidação a tira do lote.
  const beta = previa.itens.find((i) => i.valorCentavos === 3320);
  await n.vincularLinhaAoPagamento(c, { propostaId: beta.propostaId, movimentacaoIds: [k.beta.mov.id] });
  const antes = { movs: (await n.consultarRegistros(c, { tipo: "MOVIMENTACAO" })).length, liqs: (await n.consultarRegistros(c, { tipo: "LIQUIDACAO" })).length, obr: (await n.consultarRegistros(c, { tipo: "OBRIGACAO" })).length };
  const ambigua = k.de(2750);
  const r = await n.vincularComprovadasEmLote(c, { contaId: banco.id, ...PER, propostaIds: previa.itens.map((i) => i.propostaId).concat(ambigua.id) });
  assert.equal(r.vinculadas.length, 1);
  assert.equal(r.vinculadas[0].valorCentavos, 6450);
  assert.equal(r.recusadas.length, 2, "a já vinculada e a ambígua ficam de fora");
  const depois = { movs: (await n.consultarRegistros(c, { tipo: "MOVIMENTACAO" })).length, liqs: (await n.consultarRegistros(c, { tipo: "LIQUIDACAO" })).length, obr: (await n.consultarRegistros(c, { tipo: "OBRIGACAO" })).length };
  assert.deepEqual(depois, antes, "nada novo: só conciliação");
  const tela = await n.consultarConciliacaoBancaria(c, PER);
  assert.equal(tela.resumo.conciliadas.quantidade, 2);
  assert.deepEqual(await n.verificarConservacao(c), []);
});

test("CB-3 desfazer é auditável e reabre a linha; classificar não lança nada; divergência fica registrada; registrar linha cria só a movimentação", async () => {
  const k = await cenario();
  const { nucleo: n, c, banco } = k;
  const alfa = k.de(6450);
  await n.vincularLinhaAoPagamento(c, { propostaId: alfa.id, movimentacaoIds: [k.alfa.mov.id] });
  assert.equal((await n.consultarRegistros(c, { tipo: "MOVIMENTACAO" })).find((m) => m.id === k.alfa.mov.id).situacaoConciliacao, "CONCILIADA");
  await rejeita(n.desfazerVinculoDaLinha(c, { propostaId: alfa.id }), CODIGO.ENTRADA_INVALIDA);
  const d = await n.desfazerVinculoDaLinha(c, { propostaId: alfa.id, justificativa: "Vínculo conferido errado no teste." });
  assert.equal(d.reaberta.estado, "AGUARDANDO_REVISAO");
  assert.equal((await n.consultarRegistros(c, { tipo: "MOVIMENTACAO" })).find((m) => m.id === k.alfa.mov.id).situacaoConciliacao, "NAO_CONCILIADA");
  const corr = (await n.consultarRegistros(c, { tipo: "CORRESPONDENCIA" })).find((x) => x.id === d.correspondenciaId);
  assert.equal(corr.situacao, "REJEITADA");
  assert.equal(corr.desfeita.justificativa, "Vínculo conferido errado no teste.");
  await rejeita(n.desfazerVinculoDaLinha(c, { propostaId: alfa.id, justificativa: "De novo." }), CODIGO.TRANSICAO_INVALIDA);
  let tela = await n.consultarConciliacaoBancaria(c, PER);
  const linha = tela.linhas.find((x) => x.valorCentavos === 6450);
  assert.deepEqual([linha.situacao, linha.propostaId, linha.reabertaDe], ["PENDENTE_VINCULO", d.reaberta.id, alfa.id], "a linha volta, com a origem");
  assert.equal(tela.totalLinhas, 7, "a linha não aparece duas vezes");
  // Vincula de novo pela linha reaberta.
  await n.vincularLinhaAoPagamento(c, { propostaId: d.reaberta.id, movimentacaoIds: [k.alfa.mov.id] });

  // Classificação gerencial: nada de lançamento novo.
  const credito = k.de(48000, "ENTRADA");
  const lancAntes = (await n.consultarRegistros(c, { tipo: "LANCAMENTO" })).length;
  await rejeita(n.classificarLinhaDoExtrato(c, { propostaId: credito.id, classificacao: "VENDA_INVENTADA" }), CODIGO.ENTRADA_INVALIDA);
  await n.classificarLinhaDoExtrato(c, { propostaId: credito.id, classificacao: "REPASSE_PLATAFORMA", observacao: "Repasse sintético." });
  await n.registrarDivergenciaDaLinha(c, { propostaId: k.de(2750).id, motivo: "Dois registros para um só Pix.", documentoFaltante: "Comprovante do Pix" });
  assert.equal((await n.consultarRegistros(c, { tipo: "LANCAMENTO" })).length, lancAntes, "classificar e registrar divergência não lançam nada");
  tela = await n.consultarConciliacaoBancaria(c, PER);
  assert.equal(tela.linhas.find((x) => x.valorCentavos === 48000).classificacao.codigo, "REPASSE_PLATAFORMA");
  assert.equal(tela.linhas.find((x) => x.valorCentavos === 2750).divergenciaRegistrada.documentoFaltante, "Comprovante do Pix");

  // Registrar a linha (sem pagamento correspondente): só a movimentação, sem receita.
  const movAntes = (await n.consultarRegistros(c, { tipo: "MOVIMENTACAO" })).length;
  await n.registrarLinhaDoExtrato(c, { propostaId: credito.id, justificativa: "Crédito do extrato conferido." });
  assert.equal((await n.consultarRegistros(c, { tipo: "MOVIMENTACAO" })).length, movAntes + 1);
  assert.equal((await n.consultarRegistros(c, { tipo: "LANCAMENTO" })).length, lancAntes, "registro bancário não é receita");
  await rejeita(n.registrarLinhaDoExtrato(c, { propostaId: k.de(2750).id, justificativa: "Tentar registrar a ambígua." }), CODIGO.OPERACAO_INVALIDA);
  tela = await n.consultarConciliacaoBancaria(c, PER);
  assert.equal(tela.linhas.find((x) => x.valorCentavos === 48000).situacao, "REGISTRADA");
  assert.deepEqual(await n.verificarConservacao(c), []);
});

test("CB-4 sugestão de classificação é só sugestão: convênio nunca vira tributo; estorno, devolução, cartão, antecipação e repasse", () => {
  assert.equal(sugerirClassificacao("ARRECADACAO DE CONVENIOS ( Doc.: Convênio )", "SAIDA"), "CONVENIO_A_IDENTIFICAR");
  assert.equal(sugerirClassificacao("ESTORNO PIX PAGO ( Doc.: PGTO PIX / X )", "ENTRADA"), "ESTORNO");
  assert.equal(sugerirClassificacao("CREDITO RECEBIMENTO DE DEVOLUCAO ( Doc.: CRD DEVPIX / X )", "ENTRADA"), "DEVOLUCAO");
  assert.equal(sugerirClassificacao("CRED DOM ANTECIPACAO ( Doc.: 1 / ADQUIRENTE )", "ENTRADA"), "ANTECIPACAO_CARTAO");
  assert.equal(sugerirClassificacao("CRED DOM ARRANJO DEBITO ( Doc.: 1 / ADQUIRENTE )", "ENTRADA"), "RECEBIMENTO_CARTAO");
  assert.equal(sugerirClassificacao("CREDITO RECEBIMENTO DE PIX ( Doc.: CRED PIX / 99 FOOD SINT )", "ENTRADA"), "REPASSE_PLATAFORMA");
  assert.equal(sugerirClassificacao("TRANSFERENCIA ENTRE CONTAS - IB ( Doc.: 1 )", "ENTRADA"), "TRANSFERENCIA_PROPRIA");
  assert.equal(sugerirClassificacao("CREDITO SEM NOME", "ENTRADA"), "ORIGEM_NAO_IDENTIFICADA");
});

test("CB-5 rotas HTTP: consulta, detalhe, prévia e ações da central (mesmas regras do núcleo)", async () => {
  const k = await cenario();
  const { nucleo: n, c, banco } = k;
  const tela = await CONSULTAS["/conciliacao-bancaria"](n, c, { conta: banco.id, inicio: PER.inicio, fim: PER.fim, classe: "COMPROVADA" });
  assert.equal(tela.linhas.length, 2);
  const det = await CONSULTAS["/conciliacao-bancaria/linha"](n, c, { id: tela.linhas[0].propostaId });
  assert.equal(det.linha.propostaId, tela.linhas[0].propostaId);
  const previa = await CONSULTAS["/conciliacao-bancaria/previa-comprovadas"](n, c, { conta: banco.id, ...PER });
  const lote = await ESCRITAS["/conciliacao-bancaria/vincular-comprovadas"].fazer(n, c, { conta: banco.id, ...PER, propostas: previa.itens.map((i) => i.propostaId).join(",") });
  assert.equal(lote.vinculadas.length, 2);
  const alvo = lote.vinculadas[0].propostaId;
  const desfeito = await ESCRITAS["/conciliacao-bancaria/desfazer"].fazer(n, c, { proposta: alvo, justificativa: "Teste HTTP." });
  await ESCRITAS["/conciliacao-bancaria/classificar"].fazer(n, c, { proposta: k.de(990).id, classificacao: "TARIFA" });
  await ESCRITAS["/conciliacao-bancaria/divergencia"].fazer(n, c, { proposta: k.de(2750).id, motivo: "Registro em dobro." });
  // Vínculo manual com lista separada por vírgula (formulário da tela).
  const amb = k.de(2750);
  await ESCRITAS["/propostas/vincular-pagamento"].fazer(n, c, { proposta: amb.id, movimentacoes: `${k.d1.mov.id}`, justificativa: "Comprovante sintético confere com o primeiro registro." });
  const final = await CONSULTAS["/conciliacao-bancaria"](n, c, { conta: banco.id, ...PER });
  assert.equal(final.linhas.find((x) => x.propostaId === desfeito.reaberta.id).situacao, "PENDENTE_VINCULO");
  assert.equal(final.linhas.find((x) => x.valorCentavos === 2750).situacao, "CONCILIADA");
  assert.equal(final.duplicados.length, 1, "o segundo registro segue apontado como possível duplicidade até decisão");
});
