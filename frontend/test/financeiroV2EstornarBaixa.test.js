// Estornar a baixa MANUAL de uma conta pela ficha da conta (e já cancelar, se foi lançada por engano). Dados 100% SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { blocoEstornarBaixa, detalheAPagar } from "../financeiro-v2/telasTesouraria.js";

const LIQ = "bbbbbbbb-0000-4000-8000-0000000000b1";
const pag = (o = {}) => ({ liquidacaoId: LIQ, movimentacaoId: "cccccccc-0000-4000-8000-0000000000c1", data: "2026-12-01", valorCentavos: 3200, valorDaMovimentacaoCentavos: 3200, baixaManual: true, ...o });
const t = (o = {}) => ({ id: "aaaaaaaa-0000-4000-8000-000000000001", situacao: "QUITADA", pagoCentavos: 3200, saldoCentavos: 0, pagamentos: [pag()], ...o });
const PODE = { permissoes: ["financeiro_v2.ver", "financeiro_v2.cancelar"] };

test("aparece com a permissão de cancelar, para a baixa manual, com as duas escolhas e o motivo obrigatório", () => {
  const html = blocoEstornarBaixa(t(), PODE);
  assert.match(html, /\/api\/fv2\/acoes\/obrigacoes\/estornar-baixa/);
  assert.match(html, new RegExp(`name="liquidacao" value="${LIQ}"`));
  assert.match(html, /name="anularSaida" checked/, "anular a saída vem marcado: o dinheiro costuma voltar");
  assert.doesNotMatch(html, /name="cancelarConta" checked/, "cancelar a conta nunca vem marcado");
  assert.match(html, /name="justificativa"[^>]*minlength="10"[^>]*required/);
  assert.match(html, /name="confirmar"[^>]*required/);
  assert.match(html, /R\$\s?32,00/);
});

test("não aparece sem a permissão, sem baixa manual (extrato/comprovante), sem pagamento ou em conta cancelada", () => {
  assert.equal(blocoEstornarBaixa(t(), { permissoes: ["financeiro_v2.ver"] }), "", "sem permissão");
  assert.equal(blocoEstornarBaixa(t({ pagamentos: [pag({ baixaManual: false })] }), PODE), "", "baixa do extrato/comprovante");
  assert.equal(blocoEstornarBaixa(t({ pagamentos: [] }), PODE), "", "sem pagamento");
  assert.equal(blocoEstornarBaixa(t({ situacao: "CANCELADO" }), PODE), "", "já cancelada");
});

test("uma caixa por pagamento manual (conta paga em duas vezes)", () => {
  const html = blocoEstornarBaixa(t({ pagamentos: [pag(), pag({ liquidacaoId: "bbbbbbbb-0000-4000-8000-0000000000b2", valorCentavos: 100, valorDaMovimentacaoCentavos: 100 })] }), PODE);
  assert.equal((html.match(/name="liquidacao"/g) ?? []).length, 2);
});

test("a ficha da conta paga inclui o estorno só para quem pode", () => {
  const d = { titulo: { ...t(), fornecedor: { nome: "F" }, descricao: "VT - Teste", vencimento: "2026-12-01", valorOriginalCentavos: 3200, documentos: [], dataEmissao: "2026-12-01", competencia: "2026-12" }, parcelas: [], historico: [], fornecedores: [] };
  assert.match(detalheAPagar(d, PODE), /Estornar a baixa de/);
  assert.doesNotMatch(detalheAPagar(d, { permissoes: ["financeiro_v2.ver"] }), /Estornar a baixa de/);
});
