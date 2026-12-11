// 10/12 — INTEREMPRESAS NA TESOURARIA (dados SINTÉTICOS): o extrato concilia sem duplicar. A saída/entrada ligada a uma operação entre
// empresas fica CONSUMIDA (não baixa outra conta, não vira despesa nem receita); uma saída sustenta um pagamento agrupado inteiro; o
// reembolso liga a saída de quem devolve e a entrada de quem recebe; diferença residual exige justificativa e NUNCA é ajustada.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CODIGO } from "../../src/modules/financeiro-v2/index.js";
import { conciliacaoEfetiva } from "../../src/modules/financeiro-v2/dominio/tesouraria.js";
import { ORG_A, ORG_B, UNI_A, UNI_B, ctx, montar, obrigacao, saida, entrada } from "./helpers/cenario.js";

const A = () => ctx(ORG_A, UNI_A); // devedora (loja nova)
const B = () => ctx(ORG_B, UNI_B); // credora (pagou pela outra)
const DIA = "2026-12-08";

async function cenario() {
  const m = montar({ relogio: () => new Date("2026-12-20T15:00:00.000Z") });
  const n = m.nucleo;
  const forn = await n.registrarContraparte(A(), { tipo: "FORNECEDOR", nome: "Fornecedor Sintético" });
  const fornB = await n.registrarContraparte(B(), { tipo: "FORNECEDOR", nome: "Fornecedor da credora (sintético)" });
  const bancoA = await n.configurarContaFinanceira(A(), { tipo: "BANCARIA", nome: "Banco A", instituicao: "Banco Teste" });
  const bancoB = await n.configurarContaFinanceira(B(), { tipo: "BANCARIA", nome: "Banco B", instituicao: "Banco Teste" });
  const conta = async (valor, quem, c = A(), f = forn) => (await n.registrarObrigacao(c, obrigacao(f.id, { valorOriginalCentavos: valor, competencia: "2026-12", dataEmissao: "2026-12-01", vencimento: DIA, descricao: `Conta sintética ${quem}` }))).obrigacoes[0];
  const mov = async (c, banco, valor, sentido = "SAIDA", id = `EXT-${Math.random()}`) => (await n.registrarMovimentacao(c, (sentido === "SAIDA" ? saida : entrada)(banco.id, valor, { dataEfetiva: DIA, fonte: { sistema: "UNICRED", idExterno: id } }))).movimentacao;
  return { ...m, n, forn, fornB, bancoA, bancoB, conta, mov };
}
const pag = (x = {}) => ({ dataPagamento: DIA, descricao: "Pago pela outra empresa (sintético)", nomeDevedora: "Loja Sintética Norte", nomeCredora: "Loja Sintética Centro", ...x });
const obterMov = async (n, c, id) => (await n.consultarRegistros(c, { tipo: "MOVIMENTACAO" })).find((x) => x.id === id);

test("IE-1 saída ligada a uma operação entre empresas fica consumida: conciliada e indisponível para baixar outra conta da própria credora", async () => {
  const m = await cenario();
  const ob = await m.conta(50000, "um");
  const s = await m.mov(B(), m.bancoB, 50000);
  const r = await m.n.registrarPagamentoPorOutraEmpresa(A(), B(), pag({ obrigacaoId: ob.id, valorCentavos: 50000, chave: "ie-1", movimentacaoCredoraId: s.id }));
  const sm = await obterMov(m.n, B(), s.id);
  assert.deepEqual([sm.alocadoCentavos, conciliacaoEfetiva(sm)], [50000, "CONCILIADA"]);
  const daCredora = await m.conta(50000, "propria", B(), m.fornB);
  await assert.rejects(m.n.registrarLiquidacao(B(), { movimentacaoId: s.id, alocacoes: [{ alvoTipo: "OBRIGACAO", alvoId: daCredora.id, valorCentavos: 50000 }] }), (e) => e.codigo === CODIGO.LIQUIDACAO_EXCEDE_MOVIMENTACAO, "a mesma saída não paga duas coisas");
  assert.equal(r.efeito.despesasNaCredora, 0);
  assert.equal((await m.n.consultarContasEntreEmpresas(B())).itens[0].saidaDoExtratoLigada, true);
});

test("IE-2 saída que já baixou uma conta própria NÃO pode sustentar operação entre empresas (seria pagamento em dobro)", async () => {
  const m = await cenario();
  const propria = await m.conta(30000, "propria", B(), m.fornB);
  const s = await m.mov(B(), m.bancoB, 30000);
  await m.n.registrarLiquidacao(B(), { movimentacaoId: s.id, alocacoes: [{ alvoTipo: "OBRIGACAO", alvoId: propria.id, valorCentavos: 30000 }] });
  const ob = await m.conta(30000, "dois");
  await assert.rejects(m.n.registrarPagamentoPorOutraEmpresa(A(), B(), pag({ obrigacaoId: ob.id, valorCentavos: 30000, chave: "ie-2", movimentacaoCredoraId: s.id })), (e) => e.detalhes?.motivo === "SAIDA_JA_ALOCADA");
  assert.equal((await m.n.consultarContasEntreEmpresas(A())).itens.length, 0, "nada gravado (tudo ou nada)");
});

test("IE-3 UMA saída sustenta o pagamento AGRUPADO inteiro (total = saída); conta do grupo não aceita ligação avulsa; repetir não duplica", async () => {
  const m = await cenario();
  const contas = [await m.conta(4300, "a"), await m.conta(2700, "b"), await m.conta(4300, "c")];
  const grupo = { itens: contas.map((c) => ({ obrigacaoId: c.id, valorCentavos: c.saldoCentavos })), totalCentavos: 11300, chave: "grupo-ie3", comprovante: "E2E-SINTETICO-3", ...pag() };
  const r = await m.n.registrarPagamentoAgrupadoPorOutraEmpresa(A(), B(), grupo);
  assert.equal(r.saidaDoExtratoLigada, false);
  const errada = await m.mov(B(), m.bancoB, 24000);
  await assert.rejects(m.n.vincularSaidaAoPagamentoAgrupado(B(), { grupoChave: "grupo-ie3", movimentacaoId: errada.id }), (e) => e.detalhes?.motivo === "SAIDA_INCOMPATIVEL");
  const s = await m.mov(B(), m.bancoB, 11300);
  const credoras = (await m.n.consultarContasEntreEmpresas(B())).itens;
  await assert.rejects(m.n.vincularSaidaDaOperacaoEntreEmpresas(B(), { intercompanyId: credoras[0].id, movimentacaoId: s.id }), (e) => e.detalhes?.motivo === "USAR_VINCULO_DO_GRUPO");
  const v = await m.n.vincularSaidaAoPagamentoAgrupado(B(), { grupoChave: "grupo-ie3", movimentacaoId: s.id });
  assert.equal(v.registros.length, 3);
  assert.equal((await m.n.vincularSaidaAoPagamentoAgrupado(B(), { grupoChave: "grupo-ie3", movimentacaoId: s.id })).repetido, true);
  assert.equal((await obterMov(m.n, B(), s.id)).alocadoCentavos, 11300);
  assert.ok((await m.n.consultarContasEntreEmpresas(B())).itens.every((i) => i.saidaDoExtratoLigada && i.movimentacaoId === s.id));
  await assert.rejects(m.n.vincularSaidaAoPagamentoAgrupado(A(), { grupoChave: "grupo-ie3", movimentacaoId: s.id }), "na devedora o grupo não tem saída (ela não pagou)");
});

test("IE-3b pagamento agrupado já com a saída: liga na mesma transação; saída de valor diferente desfaz TUDO", async () => {
  const m = await cenario();
  const contas = [await m.conta(4300, "a"), await m.conta(2700, "b")];
  const base = (chave, movimentacaoCredoraId) => ({ itens: contas.map((c) => ({ obrigacaoId: c.id, valorCentavos: c.saldoCentavos })), totalCentavos: 7000, chave, movimentacaoCredoraId, ...pag() });
  const errada = await m.mov(B(), m.bancoB, 14800);
  await assert.rejects(m.n.registrarPagamentoAgrupadoPorOutraEmpresa(A(), B(), base("g-err", errada.id)));
  assert.equal((await m.n.consultarContasEntreEmpresas(A())).itens.length, 0, "nenhum vínculo sobra");
  assert.ok((await m.n.consultarRegistros(A(), { tipo: "OBRIGACAO" })).every((o) => o.saldoCentavos > 0), "nenhuma conta quitada");
  const certa = await m.mov(B(), m.bancoB, 7000);
  const r = await m.n.registrarPagamentoAgrupadoPorOutraEmpresa(A(), B(), base("g-ok", certa.id));
  assert.equal(r.saidaDoExtratoLigada, true);
});

test("IE-4 reembolso com os dois movimentos: diferença residual exige justificativa, NÃO é ajustada, não vira receita; saldo zera pelo valor devido", async () => {
  const m = await cenario();
  const ob = await m.conta(123452, "salario");
  const r = await m.n.registrarPagamentoPorOutraEmpresa(A(), B(), pag({ obrigacaoId: ob.id, valorCentavos: 123452, chave: "ie-4" }));
  const saidaA = await m.mov(A(), m.bancoA, 123462, "SAIDA");
  const entradaB = await m.mov(B(), m.bancoB, 123462, "ENTRADA");
  const reemb = { vinculoId: r.vinculoId, valorCentavos: 123452, data: "2026-12-09", chave: "reemb-ie4", movimentacaoDevedoraId: saidaA.id, movimentacaoCredoraId: entradaB.id };
  await assert.rejects(m.n.registrarReembolsoEntreEmpresas(A(), B(), reemb), (e) => e.detalhes?.motivo === "DIFERENCA_RESIDUAL" && e.detalhes.residualCentavos === 10);
  assert.equal((await m.n.consultarContasEntreEmpresas(A())).itens[0].reembolsadoCentavos, 0, "recusa desfaz o reembolso inteiro");
  const ok = await m.n.registrarReembolsoEntreEmpresas(A(), B(), { ...reemb, justificativaDiferenca: "Devolveu R$ 0,10 a mais; decisão da gestão pendente (sintético)" });
  assert.deepEqual([ok.residualDevedoraCentavos, ok.residualCredoraCentavos], [10, 10]);
  const [ia, ib] = [await m.n.consultarContasEntreEmpresas(A()), await m.n.consultarContasEntreEmpresas(B())];
  assert.deepEqual([ia.itens[0].saldoCentavos, ib.itens[0].saldoCentavos, ia.itens[0].situacao], [0, 0, "LIQUIDADO"]);
  assert.deepEqual(ia.divergencias.map((d) => [d.tipo, d.valorCentavos, d.ajustada]), [["DIFERENCA_RESIDUAL", 10, false]]);
  const eb = await obterMov(m.n, B(), entradaB.id);
  assert.deepEqual([eb.alocadoCentavos, eb.valorCentavos - eb.alocadoCentavos], [123452, 10], "os 10 centavos ficam visíveis, sem ajuste");
  assert.equal((await m.n.consultarRegistros(B(), { tipo: "LANCAMENTO" })).filter((l) => l.natureza === "RECEITA").length, 0, "reembolso nunca é faturamento");
  assert.equal((await m.n.registrarReembolsoEntreEmpresas(A(), B(), { ...reemb, justificativaDiferenca: "Devolveu R$ 0,10 a mais; decisão da gestão pendente (sintético)" })).repetido, true);
});

test("IE-5 movimento ligado depois, pela empresa da sessão; menor que o reembolso é recusado; já alocado é recusado", async () => {
  const m = await cenario();
  const ob = await m.conta(10000, "x");
  const r = await m.n.registrarPagamentoPorOutraEmpresa(A(), B(), pag({ obrigacaoId: ob.id, valorCentavos: 10000, chave: "ie-5" }));
  await m.n.registrarReembolsoEntreEmpresas(A(), B(), { vinculoId: r.vinculoId, valorCentavos: 6000, data: "2026-12-09", chave: "reemb-ie5" });
  const menor = await m.mov(B(), m.bancoB, 5000, "ENTRADA");
  await assert.rejects(m.n.vincularMovimentoDoReembolso(B(), { chave: "reemb-ie5", movimentacaoId: menor.id }), (e) => e.detalhes?.motivo === "MOVIMENTO_MENOR_QUE_REEMBOLSO");
  const saidaErrada = await m.mov(B(), m.bancoB, 6000, "SAIDA");
  await assert.rejects(m.n.vincularMovimentoDoReembolso(B(), { chave: "reemb-ie5", movimentacaoId: saidaErrada.id }), (e) => e.detalhes?.motivo === "MOVIMENTO_INCOMPATIVEL", "na credora o reembolso é ENTRADA");
  const certa = await m.mov(B(), m.bancoB, 6000, "ENTRADA");
  const v = await m.n.vincularMovimentoDoReembolso(B(), { chave: "reemb-ie5", movimentacaoId: certa.id });
  assert.equal(v.residualCentavos, 0);
  const outra = await m.mov(B(), m.bancoB, 6000, "ENTRADA");
  await assert.rejects(m.n.vincularMovimentoDoReembolso(B(), { chave: "reemb-ie5", movimentacaoId: outra.id }), (e) => e.detalhes?.motivo === "JA_LIGADA");
  const livres = (await m.n.movimentosLivresParaEntreEmpresas(B(), { sentido: "ENTRADA" })).itens.map((x) => x.id);
  assert.ok(!livres.includes(certa.id) && livres.includes(outra.id), "a lista de escolha só mostra movimentos livres");
});

test("IE-6 painel e demonstrativo: saldo por empresa, origem de cada dívida, histórico em ordem, isolamento (terceira empresa não vê)", async () => {
  const m = await cenario();
  const o1 = await m.conta(20000, "um");
  const o2 = await m.conta(5000, "dois");
  const r1 = await m.n.registrarPagamentoPorOutraEmpresa(A(), B(), pag({ obrigacaoId: o1.id, valorCentavos: 20000, chave: "ie-6a" }));
  await m.n.registrarPagamentoPorOutraEmpresa(A(), B(), pag({ obrigacaoId: o2.id, valorCentavos: 5000, chave: "ie-6b", dataPagamento: "2026-12-09" }));
  await m.n.registrarReembolsoEntreEmpresas(A(), B(), { vinculoId: r1.vinculoId, valorCentavos: 8000, data: "2026-12-10", chave: "re-6", observacao: "Pix parcial (sintético)" });
  const pa = await m.n.consultarContasEntreEmpresas(A());
  assert.deepEqual(pa.porEmpresa.map((e) => [e.contraparteNome, e.aPagarCentavos, e.aReceberCentavos, e.liquidoCentavos]), [["Loja Sintética Centro", 17000, 0, -17000]]);
  const pb = await m.n.consultarContasEntreEmpresas(B());
  assert.deepEqual(pb.porEmpresa.map((e) => [e.aReceberCentavos, e.liquidoCentavos]), [[17000, 17000]]);
  const d = await m.n.demonstrativoEntreEmpresas(B());
  assert.deepEqual(d.linhas.map((l) => [l.data, l.tipo, l.efeitoCentavos, l.saldoComAEmpresaCentavos]), [
    [DIA, "PAGAMENTO_PELA_OUTRA_EMPRESA", 20000, 20000], ["2026-12-09", "PAGAMENTO_PELA_OUTRA_EMPRESA", 5000, 25000], ["2026-12-10", "REEMBOLSO", -8000, 17000]]);
  assert.deepEqual(d.saldosFinais.map((s) => [s.saldoCentavos, s.leitura]), [[17000, "A_RECEBER"]]);
  assert.equal((await m.n.demonstrativoEntreEmpresas(B(), { inicio: "2026-12-10" })).linhas.length, 1, "filtro de período mantém o saldo acumulado correto");
  const C = ctx(ORG_A, "dddddddd-0000-4000-8000-0000000000c3");
  await assert.rejects(m.n.consultarContasEntreEmpresas(C).then((x) => { if (x.itens.length) throw new Error("vazou"); throw new Error("vazio"); }), /vazio|PERMISSAO|escopo/i);
});
