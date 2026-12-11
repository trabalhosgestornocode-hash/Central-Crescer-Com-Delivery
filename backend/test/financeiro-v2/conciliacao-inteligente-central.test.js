// 06/12/2026 — Central de Conciliação Bancária Inteligente 2.0 (aplicação): saldo inicial ANCORADO no saldo informado,
// indicadores, sugestões explicadas nos dois sentidos, combinações exatas, pares, prévia do calendário com a MESMA avaliação
// e nenhuma gravação nas consultas. Dados 100% SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONSULTAS } from "../../src/modules/fv2-integracao/consultas.js";
import { ORG_A, ORG_B, UNI_A, UNI_B, ctx, montar, montarComCadastros, obrigacao, saida } from "./helpers/cenario.js";
process.env.FV2_CONCILIACAO_INTELIGENTE = "1"; process.env.FV2_CONCILIACAO_INTELIGENTE_USUARIOS = "*"; process.env.FV2_CONCILIACAO_ESCRITAS = "1"; // recurso ligado só neste teste (padrão: desligado)
import { PERIODO_SETEMBRO, unicredExtrato } from "./helpers/arquivos.js";

const ACEITE = { aceitarPendencias: true, justificativa: "Pendências sintéticas aceitas no teste." };
const PER = { inicio: "2026-09-01", fim: "2026-09-30" };

async function cenario() {
  const m = await montarComCadastros();
  const { nucleo: n, c, banco } = m;
  await n.registrarSaldoDeConta(c, { contaId: banco.id, data: "2026-09-01", valorCentavos: 100000 });
  const cp = async (nome) => n.registrarContraparte(c, { tipo: "FORNECEDOR", nome });
  const energia = (await n.registrarObrigacao(c, obrigacao((await cp("Energia Sintética")).id, { valorOriginalCentavos: 4500, vencimento: "2026-09-18", descricao: "Conta de energia" }))).obrigacoes[0];
  const pap = await cp("Papelaria Sintética");
  const p1 = (await n.registrarObrigacao(c, obrigacao(pap.id, { valorOriginalCentavos: 1200, vencimento: "2026-09-19", descricao: "Papel" }))).obrigacoes[0];
  const p2 = (await n.registrarObrigacao(c, obrigacao(pap.id, { valorOriginalCentavos: 800, vencimento: "2026-09-19", descricao: "Caneta" }))).obrigacoes[0];
  const r = await n.receberArquivoParaImportacao(c, { fonte: "UNICRED", tipoRelatorio: "UNICRED_EXTRATO", tipoMime: "text/csv", ...PERIODO_SETEMBRO,
    conteudo: unicredExtrato({ saldoInicial: 100000, lancamentos: [
      { data: "18/09/2026", historico: "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / ENERGIA SINTETICA )", valor: -4500 },
      { data: "19/09/2026", historico: "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / PAPELARIA SINTETICA )", valor: -2000 },
      { data: "20/09/2026", historico: "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / CARTEIRA SINTETICA )", valor: -7700 },
      { data: "21/09/2026", historico: "CRED DEVOLUCAO PIX ( Doc.: PGTO PIX / CARTEIRA SINTETICA )", valor: 7700 },
      { data: "25/09/2026", historico: "TRANSFERENCIA ENTRE CONTAS", valor: -30000 },
    ] }) });
  const imp = (await n.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, ...(r.previa.totalDivergencias ? ACEITE : {}) })).importacao;
  await n.gerarPropostas(c, { importacaoId: imp.id, contaBancariaId: banco.id });
  const ps = await n.listarPropostas(c, { operacao: "MOVIMENTACAO_BANCARIA" });
  const de = (v, s) => ps.find((p) => Math.abs(p.valorCentavos) === v && (!s || p.comando.sentido === s));
  return { ...m, energia, p1, p2, de };
}
const contar = async (n, c) => Object.fromEntries(await Promise.all(["MOVIMENTACAO", "LIQUIDACAO", "LANCAMENTO", "OBRIGACAO"].map(async (t) => [t, (await n.consultarRegistros(c, { tipo: t })).length])));

test("CBI-1 saldo inicial registrado parte do saldo INFORMADO da conta (antes ficava de fora); indicadores e pares", async () => {
  const k = await cenario();
  const { nucleo: n, c, banco } = k;
  const r = await n.consultarConciliacaoBancaria(c, { contaId: banco.id, ...PER });
  assert.equal(r.saldos.inicialRegistradoCentavos, 100000, "abertura informada entra no saldo registrado");
  assert.equal(r.saldos.finalRegistradoCentavos, 100000, "nada registrado ainda além do saldo informado");
  assert.equal(r.saldos.origemDoSaldoRegistrado, "SALDO_INFORMADO_MAIS_MOVIMENTACOES");
  assert.equal(r.saldos.diferencaCentavos, r.saldos.finalOficialCentavos - 100000, "diferença = só as linhas ainda não registradas");
  assert.equal(r.indicadores.saidasCentavos, 4500 + 2000 + 7700 + 30000);
  assert.equal(r.indicadores.entradasCentavos, 7700);
  assert.equal(r.indicadores.pendentes.quantidade, 5);
  const est = r.transferenciasEEstornos.pares.find((p) => p.saida.valorCentavos === 7700);
  assert.equal(est.tipo, "ESTORNO_OU_DEVOLUCAO");
  assert.deepEqual(r.transferenciasEEstornos.transferenciasSemPar.map((t) => t.linha.valorCentavos), [30000], "transferência sem par: conta de destino não presumida");
});

test("CBI-2 extrato → financeiro: linha registrada sugere a conta em aberto (comprovada, com evidências) e a combinação exata; nada é gravado", async () => {
  const k = await cenario();
  const { nucleo: n, c } = k;
  for (const v of [4500, 2000]) await n.registrarLinhaDoExtrato(c, { propostaId: k.de(v).id, justificativa: "Saída conferida no extrato." });
  const antes = await contar(n, c);
  const det = await n.detalharLinhaDoExtrato(c, { propostaId: k.de(4500).id });
  assert.equal(det.linha.situacao, "REGISTRADA");
  assert.equal(det.inteligencia.titulos.nivel, "COMPROVADA");
  assert.equal(det.inteligencia.titulos.principalId, k.energia.id);
  assert.ok(det.inteligencia.titulos.sugestoes[0].favoraveis.some((e) => e.codigo === "FAVORECIDO"));
  assert.ok(det.inteligencia.acoes.some((a) => a.codigo === "BAIXAR_CONTA_ABERTA" && a.rota === "obrigacoes/vincular-extrato"));
  assert.equal(det.sugeridos.obrigacoes[0].id, k.energia.id, "a lista antiga segue a ordem do motor");
  const agr = await n.detalharLinhaDoExtrato(c, { propostaId: k.de(2000).id });
  assert.deepEqual(agr.inteligencia.combinacoes.combinacoes.map((x) => [...x.ids].sort()), [[k.p1.id, k.p2.id].sort()], "soma exata de duas contas do mesmo fornecedor");
  assert.notEqual(agr.inteligencia.titulos.nivel, "COMPROVADA", "nenhuma conta sozinha tem o valor: não comprova");
  assert.deepEqual(await contar(n, c), antes, "consultas não gravam nada");
});

test("CBI-3 financeiro → extrato: a conta a pagar encontra a linha; rota HTTP; prévia do calendário com a MESMA avaliação e sem pré-seleção", async () => {
  const k = await cenario();
  const { nucleo: n, c } = k;
  const s0 = await n.sugestoesDoTitulo(c, { tipo: "OBRIGACAO", id: k.energia.id });
  assert.equal(s0.nivel, "COMPROVADA");
  assert.equal(s0.principalId, k.de(4500).id, "a linha ainda não registrada também é encontrada");
  await n.registrarLinhaDoExtrato(c, { propostaId: k.de(4500).id, justificativa: "Saída conferida no extrato." });
  const s = await CONSULTAS["/conciliacao-bancaria/titulo"](n, c, { tipo: "OBRIGACAO", id: k.energia.id });
  assert.equal(s.principalId, k.de(4500).id);
  assert.ok(s.sugestoes[0].candidato.movimentacaoId, "linha registrada traz a movimentação para a baixa");
  const previa = await n.previaDoVinculoDoExtrato(c, { obrigacaoId: k.energia.id });
  assert.equal(previa.escolhida ?? null, null, "nada pré-selecionado");
  const melhor = [...previa.saidasElegiveis].sort((a, b) => b.avaliacao.pontuacao - a.avaliacao.pontuacao)[0];
  assert.equal(melhor.valorCentavos, 4500);
  assert.ok(melhor.avaliacao.favoraveis.length >= 2);
});

test("CBI-4 conta já quitada: a sugestão avisa que só cabe vincular, nunca baixar de novo", async () => {
  const k = await cenario();
  const { nucleo: n, c } = k;
  await n.registrarLinhaDoExtrato(c, { propostaId: k.de(4500).id, justificativa: "Saída conferida no extrato." });
  const det = await n.detalharLinhaDoExtrato(c, { propostaId: k.de(4500).id });
  const mov = det.linha.movimentacao;
  await n.registrarLiquidacao(c, { movimentacaoId: mov.id, alocacoes: [{ alvoTipo: "OBRIGACAO", alvoId: k.energia.id, valorCentavos: 4500 }] });
  const s = await n.sugestoesDoTitulo(c, { tipo: "OBRIGACAO", id: k.energia.id });
  assert.equal(s.quitado, true);
  assert.match(s.aviso, /nunca baixar de novo/);
});

test("CBI-STALE pagamento já conciliado com outra linha deixa de ser candidato (a correspondência gravada na importação não é a verdade de hoje)", async () => {
  const m = await montarComCadastros();
  const { nucleo: n, c, banco } = m;
  const cp = await n.registrarContraparte(c, { tipo: "FORNECEDOR", nome: "Atacado Sintético" });
  const conta = (await n.registrarObrigacao(c, obrigacao(cp.id, { valorOriginalCentavos: 5000, competencia: "2026-09", dataEmissao: "2026-09-01", vencimento: "2026-09-18", descricao: "Conta atacado" }))).obrigacoes[0];
  const mov = (await n.registrarMovimentacao(c, saida(banco.id, 5000, { dataEfetiva: "2026-09-18", descricao: "Pagamento atacado" }))).movimentacao;
  await n.registrarLiquidacao(c, { movimentacaoId: mov.id, alocacoes: [{ alvoTipo: "OBRIGACAO", alvoId: conta.id, valorCentavos: 5000 }] });
  const r = await n.receberArquivoParaImportacao(c, { fonte: "UNICRED", tipoRelatorio: "UNICRED_EXTRATO", tipoMime: "text/csv", ...PERIODO_SETEMBRO,
    conteudo: unicredExtrato({ saldoInicial: 100000, lancamentos: [
      { data: "18/09/2026", historico: "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / ATACADO SINTETICO )", valor: -5000 },
      { data: "19/09/2026", historico: "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / ATACADO SINTETICO )", valor: -5000 },
    ] }) });
  const imp = (await n.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, ...(r.previa.totalDivergencias ? ACEITE : {}) })).importacao;
  await n.gerarPropostas(c, { importacaoId: imp.id, contaBancariaId: banco.id });
  const antes = (await n.consultarConciliacaoBancaria(c, { contaId: banco.id, ...PER })).linhas;
  assert.deepEqual(antes.map((l) => [l.situacao, l.candidatos.length]), [["PENDENTE_VINCULO", 1], ["PENDENTE_VINCULO", 1]], "as duas linhas disputam o mesmo pagamento");
  await n.vincularLinhaAoPagamento(c, { propostaId: antes[0].propostaId, movimentacaoIds: [mov.id], justificativa: "Comprovante sintético confere com a primeira linha." });
  const depois = (await n.consultarConciliacaoBancaria(c, { contaId: banco.id, ...PER })).linhas;
  assert.equal(depois[0].situacao, "CONCILIADA");
  assert.equal(depois[1].candidatos.length, 0, "o pagamento já conciliado não aparece mais como sugestão da outra linha");
  assert.equal(depois[1].situacao, "PENDENTE_REGISTRO", "sem pagamento a conferir, a linha pede registro (não 'pagamento existente a conferir')");
});

test("CBI-IC crédito do reembolso entre empresas: a linha sugere a operação em aberto (valor+data = provável, nunca comprovada), só a empresa credora, sem gravar nada", async () => {
  const m = montar();
  const n = m.nucleo;
  const A = ctx(ORG_A, UNI_A); const B = ctx(ORG_B, UNI_B);
  const fornA = await n.registrarContraparte(A, { tipo: "FORNECEDOR", nome: "Distribuidora Sintética A" });
  await n.configurarContaFinanceira(A, { tipo: "BANCARIA", nome: "Banco A", instituicao: "Banco Teste" });
  const bancoB = await n.configurarContaFinanceira(B, { tipo: "BANCARIA", nome: "Banco B", instituicao: "Banco Teste" });
  const ob = (await n.registrarObrigacao(A, obrigacao(fornA.id, { valorOriginalCentavos: 649560, competencia: "2026-09", dataEmissao: "2026-09-05", vencimento: "2026-09-10", descricao: "Distribuidora (sintético)" }))).obrigacoes[0];
  await n.registrarPagamentoPorOutraEmpresa(A, B, { obrigacaoId: ob.id, valorCentavos: 649560, dataPagamento: "2026-09-10", descricao: "Distribuidora paga pela outra empresa (sintético)", nomeDevedora: "Açaí Sintético", nomeCredora: "Subway Sintética", chave: "MOVA:ic-central-1" });
  const r = await n.receberArquivoParaImportacao(B, { fonte: "UNICRED", tipoRelatorio: "UNICRED_EXTRATO", tipoMime: "text/csv", ...PERIODO_SETEMBRO,
    conteudo: unicredExtrato({ saldoInicial: 0, lancamentos: [
      { data: "16/09/2026", historico: "TRANSFERENCIA RECEBIDA ( Doc.: 93353 )", valor: 649560 },
      { data: "17/09/2026", historico: "CREDITO RECEBIMENTO DE PIX ( Doc.: CRED PIX / CLIENTE SINTETICO )", valor: 12000 },
    ] }) });
  const imp = (await n.confirmarImportacao(B, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, ...(r.previa.totalDivergencias ? ACEITE : {}) })).importacao;
  await n.gerarPropostas(B, { importacaoId: imp.id, contaBancariaId: bancoB.id });
  const linhas = (await n.consultarConciliacaoBancaria(B, { contaId: bancoB.id, ...PER })).linhas;
  const reembolso = linhas.find((l) => l.valorCentavos === 649560); const comum = linhas.find((l) => l.valorCentavos === 12000);
  const antes = (await n.consultarContasEntreEmpresas(B)).itens.map((i) => [i.saldoCentavos, i.situacao]);
  const d = await n.detalharLinhaDoExtrato(B, { propostaId: reembolso.propostaId });
  assert.equal(d.inteligencia.entreEmpresas?.nivel, "PROVAVEL", "valor + data sem identidade: provável, nunca comprovada");
  assert.ok(d.inteligencia.entreEmpresas.sugestoes[0].favoraveis.some((f) => f.codigo === "VALOR_IGUAL"));
  assert.ok(d.inteligencia.acoes.some((a) => a.codigo === "CONFERIR_REEMBOLSO_ENTRE_EMPRESAS" && a.rota === null), "só orienta: nada é registrado automaticamente");
  assert.ok(!d.inteligencia.acoes.some((a) => ["CONFERIR_RECEBIVEL", "PREPARAR_CONTA"].includes(a.codigo)), "não manda procurar recebível quando há operação entre empresas compatível");
  assert.equal((await n.detalharLinhaDoExtrato(B, { propostaId: comum.propostaId })).inteligencia.entreEmpresas, null, "crédito comum não sugere operação entre empresas");
  assert.deepEqual((await n.consultarContasEntreEmpresas(B)).itens.map((i) => [i.saldoCentavos, i.situacao]), antes, "consulta não grava");
  // Uma única operação em aberto → uma única sugestão.
  assert.equal(d.inteligencia.entreEmpresas.sugestoes.length, 1);
});
