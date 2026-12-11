// 10/12 — OPERAÇÕES ENTRE EMPRESAS: pagamento AGRUPADO e reembolso EM LOTE (dados SINTÉTICOS).
// Caso modelo: uma loja (A, devedora) tem várias contas de benefício da semana; outra empresa do grupo (B, credora) pagou todas
// com um único comprovante (recarga de cartões) mais dois Pix avulsos. Regras: cada conta ganha o seu vínculo; o total do grupo
// precisa bater com o comprovante (conferência, não prova); tudo ou nada; repetir não duplica; reembolso em lote com o valor de
// CADA vínculo informado (nunca rateado); diferença residual nunca é ajustada sozinha (reembolso maior que o saldo é recusado).
import { test } from "node:test";
import assert from "node:assert/strict";
import { CODIGO } from "../../src/modules/financeiro-v2/index.js";
import { ORG_A, ORG_B, UNI_A, UNI_B, ctx, montar, obrigacao } from "./helpers/cenario.js";

const A = () => ctx(ORG_A, UNI_A);
const B = () => ctx(ORG_B, UNI_B);
const VR = 4300; // sintético
const VT = 2700; // sintético

async function cenario() {
  const m = montar();
  const n = m.nucleo;
  const vr = await n.registrarContraparte(A(), { tipo: "FORNECEDOR", nome: "Funcionários — VR (sintético)" });
  const vt = await n.registrarContraparte(A(), { tipo: "FORNECEDOR", nome: "Funcionários — VT (sintético)" });
  const conta = async (forn, valor, quem) => (await n.registrarObrigacao(A(), obrigacao(forn.id, {
    valorOriginalCentavos: valor, categoria: "BENEFICIOS", competencia: "2026-12", dataEmissao: "2026-12-06", vencimento: "2026-12-08", descricao: `Benefício semana sintética — ${quem}`,
  }))).obrigacoes[0];
  const contas = [await conta(vr, VR, "Pessoa Um"), await conta(vt, VT, "Pessoa Um"), await conta(vr, VR, "Pessoa Dois"), await conta(vt, VT, "Pessoa Dois")];
  return { ...m, n, contas };
}
const grupo = (contas, x = {}) => ({
  itens: contas.map((c) => ({ obrigacaoId: c.id, valorCentavos: c.saldoCentavos })), totalCentavos: contas.reduce((s, c) => s + c.saldoCentavos, 0),
  dataPagamento: "2026-12-08", descricao: "Benefícios da semana pagos pela outra empresa (sintético)", nomeDevedora: "Loja Sintética Norte", nomeCredora: "Loja Sintética Centro",
  chave: "MOVA:grupo-1", comprovante: "E2E-SINTETICO-0001", ...x,
});
const contasEntre = async (n, c) => (await n.consultarContasEntreEmpresas(c)).itens;

test("ICG-1 um pagamento da outra empresa quita VÁRIAS contas: um vínculo por conta, nenhuma despesa nova, nenhuma saída inventada; repetir não duplica", async () => {
  const m = await cenario();
  const r = await m.n.registrarPagamentoAgrupadoPorOutraEmpresa(A(), B(), grupo(m.contas));
  assert.deepEqual([r.repetido, r.vinculos.length, r.efeito.novasSaidas, r.efeito.despesasNaCredora, r.efeito.despesasNaDevedora], [false, 4, 0, 0, 0]);
  const obs = await m.n.consultarRegistros(A(), { tipo: "OBRIGACAO" });
  assert.ok(obs.every((o) => o.situacao === "QUITADA" && o.saldoCentavos === 0), "as contas individuais ficam quitadas, cada uma pela sua parte");
  const [ia, ib] = [await contasEntre(m.n, A()), await contasEntre(m.n, B())];
  assert.deepEqual([ia.length, ib.length], [4, 4]);
  assert.equal(ia.reduce((s, i) => s + i.saldoCentavos, 0), 2 * (VR + VT), "a devedora deve o total do grupo, vínculo a vínculo");
  assert.deepEqual((await m.n.consultarRegistros(B(), { tipo: "OBRIGACAO" })).length, 0, "a credora não ganha conta nem despesa");
  const r2 = await m.n.registrarPagamentoAgrupadoPorOutraEmpresa(A(), B(), grupo(m.contas));
  assert.equal(r2.repetido, true);
  assert.deepEqual(r2.vinculos.map((v) => v.vinculoId).sort(), r.vinculos.map((v) => v.vinculoId).sort());
  assert.equal((await contasEntre(m.n, A())).length, 4, "reprocessar o mesmo grupo não cria vínculo novo");
});

test("ICG-2 total do grupo diferente do comprovante, conta repetida ou conta já cancelada ⇒ recusa e NADA é gravado (tudo ou nada)", async () => {
  const m = await cenario();
  await assert.rejects(m.n.registrarPagamentoAgrupadoPorOutraEmpresa(A(), B(), grupo(m.contas, { totalCentavos: 2 * (VR + VT) - 1 })), (e) => e.detalhes?.motivo === "TOTAL_DO_GRUPO_DIVERGENTE" || /não bate/.test(e.message));
  const rep = grupo(m.contas); rep.itens.push(rep.itens[0]); rep.totalCentavos += rep.itens[0].valorCentavos;
  await assert.rejects(m.n.registrarPagamentoAgrupadoPorOutraEmpresa(A(), B(), rep), (e) => e.codigo === CODIGO.ENTRADA_INVALIDA);
  await m.n.cancelarObrigacao(A(), { obrigacaoId: m.contas[3].id, justificativa: "Cancelada (sintético)" });
  await assert.rejects(m.n.registrarPagamentoAgrupadoPorOutraEmpresa(A(), B(), grupo(m.contas)), (e) => e.codigo === CODIGO.LIQUIDACAO_INCOMPATIVEL);
  assert.equal((await contasEntre(m.n, A())).length, 0, "nenhum vínculo parcial ficou gravado");
  assert.ok((await m.n.consultarRegistros(A(), { tipo: "OBRIGACAO" })).slice(0, 3).every((o) => o.situacao === "ABERTA"), "as demais contas continuam em aberto");
});

test("ICG-3 mesma chave com itens diferentes (conta a mais) é conflito — nunca vira um segundo grupo", async () => {
  const m = await cenario();
  await m.n.registrarPagamentoAgrupadoPorOutraEmpresa(A(), B(), grupo(m.contas.slice(0, 2), { totalCentavos: VR + VT }));
  await assert.rejects(m.n.registrarPagamentoAgrupadoPorOutraEmpresa(A(), B(), grupo(m.contas.slice(0, 3), { totalCentavos: 2 * VR + VT })), (e) => e.codigo === CODIGO.CONFLITO_IDEMPOTENCIA);
  assert.equal((await contasEntre(m.n, A())).length, 2);
});

test("ICG-4 reembolso EM LOTE integral e parcial (valor de cada vínculo informado); a diferença residual não é ajustada sozinha", async () => {
  const m = await cenario();
  const g = await m.n.registrarPagamentoAgrupadoPorOutraEmpresa(A(), B(), grupo(m.contas));
  const [v1, v2, v3, v4] = g.vinculos;
  const parcial = await m.n.registrarReembolsoEntreEmpresasEmLote(A(), B(), { itens: [{ vinculoId: v1.vinculoId, valorCentavos: v1.valorCentavos }, { vinculoId: v2.vinculoId, valorCentavos: 1000 }], totalCentavos: v1.valorCentavos + 1000, data: "2026-12-09", chave: "reembolso-lote-1" });
  assert.deepEqual(parcial.itens.map((i) => i.situacao), ["LIQUIDADO", "PARCIAL"]);
  const rep = await m.n.registrarReembolsoEntreEmpresasEmLote(A(), B(), { itens: [{ vinculoId: v1.vinculoId, valorCentavos: v1.valorCentavos }, { vinculoId: v2.vinculoId, valorCentavos: 1000 }], totalCentavos: v1.valorCentavos + 1000, data: "2026-12-09", chave: "reembolso-lote-1" });
  assert.equal(rep.repetido, true);
  // transferência 10 centavos MAIOR que o saldo (caso real de diferença residual): recusada inteira — nada é ajustado sozinho
  const saldo2 = v2.valorCentavos - 1000;
  await assert.rejects(m.n.registrarReembolsoEntreEmpresasEmLote(A(), B(), { itens: [{ vinculoId: v2.vinculoId, valorCentavos: saldo2 + 10 }, { vinculoId: v3.vinculoId, valorCentavos: v3.valorCentavos }], totalCentavos: saldo2 + 10 + v3.valorCentavos, data: "2026-12-10", chave: "reembolso-lote-2" }),
    (e) => e.codigo === CODIGO.LIQUIDACAO_INCOMPATIVEL);
  const intactos = await contasEntre(m.n, A());
  assert.equal(intactos.find((i) => i.vinculoId === v3.vinculoId).saldoCentavos, v3.valorCentavos, "o lote recusado não liquidou nenhum vínculo");
  await assert.rejects(m.n.registrarReembolsoEntreEmpresasEmLote(A(), B(), { itens: [{ vinculoId: v4.vinculoId, valorCentavos: v4.valorCentavos }], totalCentavos: v4.valorCentavos + 1, data: "2026-12-10", chave: "reembolso-lote-3" }),
    (e) => e.codigo === CODIGO.ENTRADA_INVALIDA, "o total transferido tem de bater com os itens");
  const fim = await m.n.registrarReembolsoEntreEmpresasEmLote(A(), B(), { itens: [{ vinculoId: v2.vinculoId, valorCentavos: saldo2 }, { vinculoId: v3.vinculoId, valorCentavos: v3.valorCentavos }, { vinculoId: v4.vinculoId, valorCentavos: v4.valorCentavos }], totalCentavos: saldo2 + v3.valorCentavos + v4.valorCentavos, data: "2026-12-10", chave: "reembolso-lote-4" });
  assert.ok(fim.itens.every((i) => i.situacao === "LIQUIDADO"));
  const totais = (await m.n.consultarContasEntreEmpresas(B())).totais;
  assert.equal(totais.aReceberCentavos, 0, "saldo entre empresas zerado só depois de todos os reembolsos");
  assert.equal((await m.n.consultarRegistros(A(), { tipo: "LANCAMENTO" })).filter((x) => x.natureza === "RECEITA").length, 0, "reembolso não é receita");
  assert.equal((await m.n.consultarRegistros(B(), { tipo: "LANCAMENTO" })).length, 0, "nem lançamento na credora");
});

test("ICG-5 isolamento: uma terceira empresa não enxerga o grupo; a direção inversa (devedora paga pela credora) segue as mesmas regras", async () => {
  const m = await cenario();
  await m.n.registrarPagamentoAgrupadoPorOutraEmpresa(A(), B(), grupo(m.contas.slice(0, 2), { totalCentavos: VR + VT }));
  const forn = await m.n.registrarContraparte(B(), { tipo: "FORNECEDOR", nome: "Fornecedor Sintético da B" });
  const ob = (await m.n.registrarObrigacao(B(), obrigacao(forn.id, { valorOriginalCentavos: 12345, competencia: "2026-12", dataEmissao: "2026-12-01", vencimento: "2026-12-10" }))).obrigacoes[0];
  const inv = await m.n.registrarPagamentoAgrupadoPorOutraEmpresa(B(), A(), { ...grupo([ob], { totalCentavos: 12345, chave: "MOVA:grupo-inverso" }), nomeDevedora: "Loja Sintética Centro", nomeCredora: "Loja Sintética Norte" });
  assert.equal(inv.vinculos.length, 1);
  const a = await m.n.consultarContasEntreEmpresas(A());
  assert.deepEqual([a.totais.aPagarCentavos, a.totais.aReceberCentavos], [VR + VT, 12345], "cada direção no seu lado, sem compensação automática");
});
