// 10/12 — "Registrar no calendário": da mensagem do MOVA para o formulário de Contas a Pagar preenchido. Dados SINTÉTICOS.
// Rodar: node --test frontend/test/contaDaMensagem.test.js
import { test, before } from "node:test";
import assert from "node:assert/strict";
import * as tes from "../financeiro-v2/telasTesouraria.js";
import { CHAVE, contaDoItem, esquecerContaDaMensagem, filtroDeVizinhas, guardarContaDaMensagem, lerContaDaMensagem, podeIrParaOCalendario, possiveisDuplicatas, valorDoCampo } from "../financeiro-v2/contaDaMensagem.js";
import { criarDemo, UNIDADES } from "../../backend/scripts/fv2/demoInterface.mjs";

const memoria = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
const item = (x = {}, i = {}) => ({ eventoId: "bly:SINT1", recebidoEm: "2026-12-09T22:42:00.000Z", texto: "Agendar pagamento para loja alfa dia 15/12", proposta: null,
  dadosExtraidos: { tipoDocumento: "BOLETO", valorCentavos: 4370, vencimento: "2026-12-15", favorecido: "Fornecedor Sintético", identificadorDocumento: "700123", fonte: "PENDENCIA", ...x }, ...i });

test("CM-1 só mensagem SEM proposta, com valor e vencimento, e que não é comprovante vai para o calendário", () => {
  assert.equal(podeIrParaOCalendario(item()), true);
  assert.equal(podeIrParaOCalendario(item({ tipoDocumento: "COMPROVANTE_PAGAMENTO" })), false, "comprovante = já pago");
  assert.equal(podeIrParaOCalendario(item({ vencimento: null })), false);
  assert.equal(podeIrParaOCalendario(item({ valorCentavos: 0 })), false);
  assert.equal(podeIrParaOCalendario(item({}, { proposta: { id: "p", estado: "AGUARDANDO_REVISAO" } })), false, "com proposta, decide-se na proposta");
  assert.equal(podeIrParaOCalendario({ dadosExtraidos: null }), false);
});

test("CM-2 dados da conta: competência do vencimento quando não lida; emissão nunca depois do vencimento; nada pela URL", () => {
  const c = contaDoItem(item());
  assert.deepEqual(c, { valorCentavos: 4370, vencimento: "2026-12-15", favorecido: "Fornecedor Sintético", identificador: "700123", competencia: "2026-12", dataEmissao: "2026-12-09",
    descricao: "Agendar pagamento para loja alfa dia 15/12", eventoId: "bly:SINT1" });
  assert.equal(contaDoItem(item({ vencimento: "2026-12-01" })).dataEmissao, "2026-12-01", "mensagem depois do vencimento: emissão = vencimento");
  assert.equal(contaDoItem(item({ competencia: "2026-11" })).competencia, "2026-11");
  const a = memoria();
  assert.equal(guardarContaDaMensagem(a, c), true);
  assert.deepEqual(lerContaDaMensagem(a), c);
  assert.deepEqual(lerContaDaMensagem(a), c, "ler não apaga (a tela pode redesenhar)");
  esquecerContaDaMensagem(a);
  assert.equal(lerContaDaMensagem(a), null);
  a.setItem(CHAVE, "{quebrado"); assert.equal(lerContaDaMensagem(a), null);
  a.setItem(CHAVE, JSON.stringify({ valorCentavos: -1, vencimento: "2026-12-15" })); assert.equal(lerContaDaMensagem(a), null);
  assert.deepEqual(filtroDeVizinhas(c), { vencimentoDe: "2026-12-10", vencimentoAte: "2026-12-20" });
  assert.deepEqual([valorDoCampo(4370), valorDoCampo(123450), valorDoCampo(7)], ["43,70", "1234,50", "0,07"]);
});

let demo;
before(async () => { demo = await criarDemo(); });

test("CM-3 Contas a Pagar com a conta da mensagem: formulário ABERTO e preenchido, categoria a escolher, duplicatas em destaque", async () => {
  const r = (await demo.responder("/api/fv2/contas-a-pagar", { unidade: UNIDADES[0].id }, "gestor")).corpo;
  const ctx = { permissoes: ["financeiro_v2.registrar"] };
  assert.ok(r.opcoesDeRegistro, "a demonstração oferece o registro");
  const sem = tes.contasAPagar(r, {}, ctx);
  assert.doesNotMatch(sem, /data-conta-da-mensagem/);
  assert.doesNotMatch(sem, /card--recolhivel" open/);
  const alvo = r.itens.find((t) => t.situacao !== "CANCELADO");
  const m = { ...contaDoItem(item()), valorCentavos: alvo.valorOriginalCentavos };
  const html = tes.contasAPagar(r, {}, { ...ctx, contaDaMensagem: m });
  assert.match(html, /<details class="card card--recolhivel" open>/);
  assert.match(html, new RegExp(`name="valor"[^>]*value="${valorDoCampo(m.valorCentavos)}"`));
  assert.match(html, /name="vencimento" required value="2026-12-15"/);
  assert.match(html, /name="dataEmissao" required value="2026-12-09"/);
  assert.match(html, /name="competencia" value="2026-12"/);
  assert.match(html, /name="fornecedorNovo" maxlength="120" value="Fornecedor Sintético"/);
  assert.match(html, /<option value="" selected>— escolha a categoria —<\/option>/, "categoria nunca pré-escolhida");
  assert.match(html, /Conta vinda do MOVA/);
  assert.match(html, /Já existe conta de mesmo valor/);
  assert.ok(html.includes(`data-detalhe="pagar:${alvo.id}"`));
  assert.equal(possiveisDuplicatas(r.itens, m).length >= 1, true);
  const unica = tes.contasAPagar(r, {}, { ...ctx, contaDaMensagem: { ...m, valorCentavos: 1 } });
  assert.match(unica, /Nenhuma conta de mesmo valor/);
  // texto da mensagem é dado: escapado no HTML
  assert.doesNotMatch(tes.contasAPagar(r, {}, { ...ctx, contaDaMensagem: { ...m, descricao: "<img src=x onerror=alert(1)>" } }), /<img src=x/);
});
