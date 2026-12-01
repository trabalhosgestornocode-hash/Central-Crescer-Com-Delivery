// Baixa AGRUPADA com as mesmas formas da baixa individual: já saiu no extrato / paguei pelo banco / paguei em dinheiro.
// Só a tela (HTML puro, dados fixos). O servidor é testado em backend/test/financeiro-v2/baixa-agrupada.test.js.
// Rodar: node --test frontend/test/financeiroV2BaixaAgrupadaFormas.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import * as tes from "../financeiro-v2/telasTesouraria.js";
import { auditarHtml } from "./acessibilidade/auditoria.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const conta = (id, saldo, desc) => ({ id, versao: 1, descricao: desc, contraparte: "Funcionários — Vale-refeição", competencia: "2026-12", vencimento: "2026-12-01", dataEmissao: "2026-12-01", valorOriginalCentavos: saldo, saldoCentavos: saldo, situacao: "ABERTA", bloqueios: [] });
const previa = (extra = {}) => ({
  contas: [conta(A, 5700, "VR - Sadia"), conta(B, 7600, "VR - Anderson")], somaCentavos: 13300,
  saidasElegiveis: [], escolhida: null,
  contasParaPagar: [{ id: "c0000001-0000-4000-8000-000000000001", nome: "Unicred", tipo: "BANCARIA" }, { id: "c0000002-0000-4000-8000-000000000002", nome: "Caixa da loja", tipo: "CAIXA_FISICO" }],
  permissaoExigida: "financeiro_v2.vincular_pagamento", voceTemPermissao: true, voceTemPermissaoDePagar: true, ...extra,
});
const TODAS = ["financeiro_v2.ver", "financeiro_v2.registrar", "financeiro_v2.vincular_pagamento"];

test("oferece as 3 formas da baixa individual; sem saída no extrato, 'banco' abre marcado e o formulário envia a soma exata", () => {
  const html = tes.detalheBaixaAgrupada(previa(), { permissoes: TODAS });
  assert.match(html, /Como estas contas foram pagas\?/);
  for (const t of ["Já saiu no extrato", "Paguei pelo banco", "Paguei em dinheiro"]) assert.match(html, new RegExp(t));
  assert.match(html, /Nenhuma saída disponível no extrato/);
  assert.match(html, /id="bx-extrato-[0-9a-f]{8}"[^>]*disabled/);
  assert.match(html, /id="bx-banco-[0-9a-f]{8}" checked/);
  assert.match(html, /Sai do caixa da loja/);
  assert.equal((html.match(/\/api\/fv2\/acoes\/obrigacoes\/pagar-agrupado/g) ?? []).length, 2, "um formulário no banco e outro no dinheiro");
  assert.match(html, /name="obrigacoes" value="11111111-1111-4111-8111-111111111111,22222222-2222-4222-8222-222222222222"/);
  assert.match(html, /data-soma-pagamento-agrupado="13300"/);
  assert.match(html, /Pague as contas uma a uma para lançar juros ou multa/);
  assert.match(html, /data-recarregar="lista"/);
  assert.deepEqual(auditarHtml(html), []);
});

test("com saída no extrato, 'extrato' vem marcado e continua com a escolha da saída", () => {
  const saida = { id: "33333333-3333-4333-8333-333333333333", versao: 1, data: "2026-12-01", conta: "Unicred", descricao: "PIX iFood Benefícios", valorCentavos: 13300, disponivelCentavos: 13300, igualASoma: true, competenciaAceitaBaixa: true };
  const html = tes.detalheBaixaAgrupada(previa({ saidasElegiveis: [saida] }), { permissoes: TODAS });
  assert.match(html, /id="bx-extrato-[0-9a-f]{8}" checked/);
  assert.match(html, /1 saída\(s\) no banco para escolher/);
  assert.match(html, /mesmo valor da soma/);
  assert.match(html, /Ver diferença e confirmar/);
  assert.deepEqual(auditarHtml(html), []);
});

test("sem permissão de registrar, só resta o extrato; conta cancelada/quitada bloqueia o pagamento novo; sem nada, explica", () => {
  const saida = { id: "33333333-3333-4333-8333-333333333333", versao: 1, data: "2026-12-01", conta: "Unicred", descricao: "PIX", valorCentavos: 13300, disponivelCentavos: 13300, igualASoma: true, competenciaAceitaBaixa: true };
  const semPagar = tes.detalheBaixaAgrupada(previa({ voceTemPermissaoDePagar: false, saidasElegiveis: [saida] }), { permissoes: ["financeiro_v2.vincular_pagamento"] });
  assert.ok(!/pagar-agrupado/.test(semPagar));
  assert.match(semPagar, /id="bx-banco-[0-9a-f]{8}"[^>]*disabled/);
  const bloqueada = previa({ contas: [{ ...conta(A, 5700, "VR - Sadia"), bloqueios: ["Conta já quitada."] }, conta(B, 7600, "VR - Anderson")] });
  const htmlB = tes.detalheBaixaAgrupada(bloqueada, { permissoes: TODAS });
  assert.ok(!/pagar-agrupado/.test(htmlB));
  assert.match(htmlB, /Há conta cancelada ou já quitada na seleção/);
  const nada = tes.detalheBaixaAgrupada(previa({ contasParaPagar: [], voceTemPermissaoDePagar: false, voceTemPermissao: false }), { permissoes: ["financeiro_v2.ver"] });
  assert.match(nada, /Você não tem permissão para baixar contas/);
});
