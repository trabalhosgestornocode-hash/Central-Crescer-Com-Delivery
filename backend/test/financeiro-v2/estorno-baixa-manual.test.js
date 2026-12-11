// Estorno da baixa MANUAL de uma conta a pagar (botão "Estornar baixa" da ficha). Caso real: VT lançado por engano e pago pela tela
// "Pagar"; o dinheiro voltou; é preciso desfazer a baixa, anular a saída e cancelar a conta. Dados SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ACAO, CODIGO } from "../../src/modules/financeiro-v2/index.js";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";
import { ORG_A, TODAS, UNI_A2, ctx, montarComCadastros, obrigacao, rejeita, saida } from "./helpers/cenario.js";

const MOTIVO = "VT lançado por engano; a funcionária não recebe vale-transporte e devolveu o valor.";

async function cenario({ conta = "banco" } = {}) {
  const m = await montarComCadastros();
  const n = m.nucleo;
  const o = (await n.registrarObrigacao(m.c, obrigacao(m.fornecedor.id, { valorOriginalCentavos: 3200, competencia: "2026-10", dataEmissao: "2026-10-01", vencimento: "2026-10-01", descricao: "VT - Funcionária (sintético)" }))).obrigacoes[0];
  await n.pagarContaAPagar(m.c, { obrigacaoId: o.id, contaId: m[conta].id, dataEfetiva: "2026-10-01", valorCentavos: 3200 });
  const detalhe = await n.detalharContaAPagar(m.c, { id: o.id });
  const pag = detalhe.titulo.pagamentos[0];
  return { ...m, n, o, pag };
}
const estornar = (s, extra = {}) => s.n.estornarBaixaDaConta(s.c, { liquidacaoId: s.pag.liquidacaoId, justificativa: MOTIVO, confirmar: true, ...extra });
const movs = async (s) => s.n.consultarRegistros(s.c, { tipo: "MOVIMENTACAO" });
const estornos = async (s) => s.n.consultarRegistros(s.c, { tipo: "ESTORNO" });

test("o detalhe da conta marca a baixa feita à mão (e só ela)", async () => {
  const s = await cenario();
  assert.equal(s.pag.baixaManual, true);
  assert.equal(s.pag.valorCentavos, 3200);
});

test("só estornar a baixa: a conta volta a ficar em aberto e a saída continua valendo, com saldo a vincular", async () => {
  const s = await cenario();
  const r = await estornar(s);
  assert.deepEqual([r.saidaAnulada, r.contaCancelada, r.saldoCentavos], [false, false, 3200]);
  const d = await s.n.detalharContaAPagar(s.c, { id: s.o.id });
  assert.equal(d.titulo.pagoCentavos, 0);
  assert.notEqual(d.titulo.situacao, "CANCELADO");
  const mov = (await movs(s)).find((x) => x.id === s.pag.movimentacaoId);
  assert.deepEqual([mov.situacao, mov.alocadoCentavos], ["VALIDA", 0]);
  assert.equal((await estornos(s)).length, 1);
  // Estornar duas vezes a mesma baixa é recusado.
  await rejeita(estornar(s), CODIGO.OPERACAO_INVALIDA);
});

test("estornar, anular a saída (o dinheiro voltou) e cancelar a conta: tudo numa só operação, nada apagado", async () => {
  const s = await cenario({ conta: "caixa" });
  const antes = { lanc: (await s.n.consultarRegistros(s.c, { tipo: "LANCAMENTO" })).length, mov: (await movs(s)).length };
  const r = await estornar(s, { anularSaida: true, cancelarConta: true });
  assert.deepEqual([r.saidaAnulada, r.contaCancelada], [true, true]);
  const d = await s.n.detalharContaAPagar(s.c, { id: s.o.id });
  assert.equal(d.titulo.situacao, "CANCELADO");
  assert.equal(d.titulo.pagoCentavos, 0);
  const mov = (await movs(s)).find((x) => x.id === s.pag.movimentacaoId);
  assert.equal(mov.situacao, "ESTORNADA");
  const lanc = (await s.n.consultarRegistros(s.c, { tipo: "LANCAMENTO" })).find((x) => x.id === s.o.lancamentoId);
  assert.equal(lanc.situacao, "CANCELADO");
  // Nada foi apagado e nada novo de dinheiro nasceu: dois estornos (baixa + saída) e a mesma quantidade de saídas e lançamentos.
  assert.equal((await estornos(s)).length, 2);
  assert.deepEqual({ lanc: (await s.n.consultarRegistros(s.c, { tipo: "LANCAMENTO" })).length, mov: (await movs(s)).length }, antes);
  // A conta cancelada some do calendário/da lista de abertas e não se estorna de novo.
  await rejeita(estornar(s, { anularSaida: true, cancelarConta: true }), CODIGO.OPERACAO_INVALIDA);
});

test("atômico: se o cancelamento é recusado (outra parcela da compra está paga), NADA do estorno fica gravado", async () => {
  const m = await montarComCadastros();
  const n = m.nucleo;
  const compra = await n.registrarContaParcelada(m.c, { contraparteNova: { tipo: "FORNECEDOR", nome: "Parcelado Sintético" }, categoria: "INSUMOS", descricao: "Compra em 2x", competencia: "2026-10", dataEmissao: "2026-10-01", parcelas: [{ vencimento: "2026-10-05", valorCentavos: 1000 }, { vencimento: "2026-11-05", valorCentavos: 1000 }] });
  const parcelas = compra.obrigacoes;
  for (const p of parcelas) await n.pagarContaAPagar(m.c, { obrigacaoId: p.id, contaId: m.banco.id, dataEfetiva: "2026-10-06", valorCentavos: 1000 });
  const pag = (await n.detalharContaAPagar(m.c, { id: parcelas[0].id })).titulo.pagamentos[0];
  await assert.rejects(n.estornarBaixaDaConta(m.c, { liquidacaoId: pag.liquidacaoId, anularSaida: true, cancelarConta: true, justificativa: MOTIVO, confirmar: true }));
  const d = await n.detalharContaAPagar(m.c, { id: parcelas[0].id });
  assert.equal(d.titulo.pagoCentavos, 1000, "a baixa continua valendo");
  const mov = (await n.consultarRegistros(m.c, { tipo: "MOVIMENTACAO" })).find((x) => x.id === pag.movimentacaoId);
  assert.deepEqual([mov.situacao, mov.alocadoCentavos], ["VALIDA", 1000]);
  assert.equal((await n.consultarRegistros(m.c, { tipo: "ESTORNO" })).length, 0);
});

test("baixa vinda do extrato NÃO se estorna por aqui (tem reversão própria) e a baixa segue valendo", async () => {
  const m = await montarComCadastros();
  const n = m.nucleo;
  const contas = [];
  for (const v of [5000, 7000]) contas.push((await n.registrarObrigacao(m.c, obrigacao(m.fornecedor.id, { valorOriginalCentavos: v, competencia: "2026-10", dataEmissao: "2026-10-01", vencimento: "2026-10-05" }))).obrigacoes[0]);
  const mov = (await n.registrarMovimentacao(m.c, saida(m.banco.id, 12000, { dataEfetiva: "2026-10-05", fonte: { sistema: "UNICRED", idExterno: `EXT-${randomUUID().slice(0, 8)}` } }))).movimentacao;
  const g = await m.cofre.guardar(m.c, { conteudo: new TextEncoder().encode(`%PDF-1.4
% comprovante sintetico ${randomUUID()}
%%EOF
`), tipoMime: "application/pdf" });
  const doc = (await n.registrarDocumento(m.c, { origem: "MANUAL", arquivoId: g.arquivoId, hashSha256: g.hashSha256, tipo: "COMPROVANTE", recebidoEm: "2026-10-05", descricao: "Comprovante sintético" })).documento;
  await n.vincularPagamentoAgrupado(m.c, { movimentacaoId: mov.id, versaoMovimentacao: mov.versao, obrigacaoIds: contas.map((x) => x.id), documentoId: doc.id, justificativa: "VR pago num único PIX (sintético).", confirmar: true });
  const pag = (await n.detalharContaAPagar(m.c, { id: contas[0].id })).titulo.pagamentos[0];
  assert.equal(pag.baixaManual, false);
  await rejeita(n.estornarBaixaDaConta(m.c, { liquidacaoId: pag.liquidacaoId, anularSaida: true, justificativa: MOTIVO, confirmar: true }), CODIGO.OPERACAO_INVALIDA);
  assert.equal((await n.detalharContaAPagar(m.c, { id: contas[0].id })).titulo.pagoCentavos, 5000);
});

test("regras de entrada, permissão e escopo", async () => {
  const s = await cenario();
  await rejeita(estornar(s, { justificativa: "curta" }), CODIGO.ENTRADA_INVALIDA);
  await rejeita(estornar(s, { confirmar: false }), CODIGO.CONFIRMACAO_EXIGIDA);
  await rejeita(estornar(s, { campoDesconhecido: 1 }), CODIGO.ENTRADA_INVALIDA);
  const semCancelar = ctx(undefined, undefined, TODAS.filter((a) => a !== ACAO.CANCELAR));
  await assert.rejects(estornar({ ...s, c: semCancelar }));
  await rejeita(estornar({ ...s, c: ctx(ORG_A, UNI_A2) }), CODIGO.NAO_ENCONTRADO);
  // Nada mudou com as tentativas recusadas.
  assert.equal((await s.n.detalharContaAPagar(s.c, { id: s.o.id })).titulo.pagoCentavos, 3200);
  assert.equal((await estornos(s)).length, 0);
});

test("rota /obrigacoes/estornar-baixa: converte o corpo da tela (caixas marcadas) e grava", async () => {
  const s = await cenario();
  const rota = ESCRITAS["/obrigacoes/estornar-baixa"];
  assert.deepEqual([...rota.campos].sort(), ["anularSaida", "cancelarConta", "justificativa", "liquidacao", "origem"]);
  const r = await rota.fazer(s.n, s.c, { liquidacao: s.pag.liquidacaoId, anularSaida: "on", cancelarConta: "on", justificativa: MOTIVO });
  assert.deepEqual([r.saidaAnulada, r.contaCancelada], [true, true]);
});
