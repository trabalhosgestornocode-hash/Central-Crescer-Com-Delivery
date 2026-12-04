// Motor central de prevenção de duplicidade (Frente A, 01/12) — regras puras. Cenário sintético (R$ 345,67 e R$ 135,79).
import test from "node:test";
import assert from "node:assert/strict";
import { CLASSE, PROTECAO_POR_OPERACAO, VEREDITO, avaliarDuplicidade, revalidarProposta } from "../../src/modules/mova-financeiro/dominio/duplicidade.js";

const compat = (nome) => (t) => String(t.fornecedor?.nome ?? "").toLowerCase().includes(nome.toLowerCase());
const paga = (x = {}) => ({ id: "aaaa0001", situacao: "QUITADA", saldoCentavos: 0, valorOriginalCentavos: 34567, fornecedor: { nome: "Beatriz" }, competencia: "2026-11", vencimento: "2026-11-30", ...x });
const cand = (x = {}) => ({ valorCentavos: 34567, favorecido: "Beatriz", competencia: "2026-11", vencimento: "2026-11-30", ...x });

test("comprovante de conta JÁ PAGA (mesmo favorecido, valor, competência, vencimento) ⇒ JA_PAGA, nada novo", () => {
  const r = avaliarDuplicidade({ candidato: cand(), todas: [paga()], compativel: compat("beatriz") });
  assert.equal(r.veredito, VEREDITO.JA_PAGA); assert.equal(r.contas[0].id, "aaaa0001");
});
test("valor isolado nunca prova identidade: outro favorecido, mesmo valor ⇒ SO_SINAL (pergunta), não duplicidade", () => {
  const r = avaliarDuplicidade({ candidato: cand({ favorecido: "Outro" }), todas: [paga()], compativel: compat("outro") });
  assert.equal(r.veredito, VEREDITO.SO_SINAL);
});
test("contas diferentes com valores iguais: competência diferente ⇒ NENHUMA (mensalidades de meses distintos)", () => {
  const r = avaliarDuplicidade({ candidato: cand({ competencia: "2026-12", vencimento: "2026-12-30" }), todas: [paga()], compativel: compat("beatriz") });
  assert.equal(r.veredito, VEREDITO.NENHUMA);
});
test("mesmo favorecido e valor, vencimento diferente e sem competência de um lado ⇒ só sinal", () => {
  const r = avaliarDuplicidade({ candidato: cand({ competencia: null, vencimento: "2026-12-15" }), todas: [paga()], compativel: compat("beatriz") });
  assert.equal(r.veredito, VEREDITO.SO_SINAL);
});
test("identificador de transação igual ⇒ FORTE mesmo com nome diferente; ids diferentes ⇒ pagamentos distintos", () => {
  const t = paga({ idTransacao: "E123", fornecedor: { nome: "PIXPAG LTDA" } });
  assert.equal(avaliarDuplicidade({ candidato: cand({ idTransacao: "E123" }), todas: [t], compativel: compat("beatriz") }).veredito, VEREDITO.JA_PAGA);
  assert.equal(avaliarDuplicidade({ candidato: cand({ idTransacao: "E999" }), todas: [paga({ idTransacao: "E123" })], compativel: compat("beatriz") }).veredito, VEREDITO.NENHUMA);
});
test("boleto seguido de comprovante: conta ABERTA com o mesmo código de barras ⇒ ABERTA (vincular/baixar, nunca criar outra)", () => {
  const aberta = paga({ situacao: "ABERTA", saldoCentavos: 34567, codigoBarras: "34191.79001 01043.510047 91020.150008 1 99990000034567" });
  const r = avaliarDuplicidade({ candidato: cand({ codigoBarras: "34191790010104351004791020150008199990000034567", favorecido: "Pixpag" }), todas: [aberta], compativel: () => false });
  assert.equal(r.veredito, VEREDITO.ABERTA);
});
test("documento repetido (mesmo hash já anexado a uma obrigação) ⇒ FORTE", () => {
  const r = avaliarDuplicidade({ candidato: cand({ hashDocumento: "abc", favorecido: "Pixpag" }), todas: [paga({ documentos: [{ sha256: "abc" }] })], compativel: () => false });
  assert.equal(r.veredito, VEREDITO.JA_PAGA);
});
test("duas abertas equivalentes ⇒ VARIAS (pergunta objetiva); canceladas são ignoradas", () => {
  const a = (id) => paga({ id, situacao: "ABERTA", saldoCentavos: 34567 });
  assert.equal(avaliarDuplicidade({ candidato: cand(), todas: [a("1"), a("2")], compativel: compat("beatriz") }).veredito, VEREDITO.VARIAS);
  assert.equal(avaliarDuplicidade({ candidato: cand(), todas: [paga({ situacao: "CANCELADO" })], compativel: compat("beatriz") }).veredito, VEREDITO.NENHUMA);
});
test("proposta pendente equivalente (reenvio) ⇒ ABERTA com a proposta", () => {
  const p = { id: "p1", valorCentavos: 34567, datas: { competencia: "2026-11" }, leitura: { favorecido: "Beatriz" } };
  const r = avaliarDuplicidade({ candidato: cand(), propostasPendentes: [p], compativel: () => true });
  assert.equal(r.veredito, VEREDITO.ABERTA); assert.equal(r.propostas[0].id, "p1");
});
test("aprovação de proposta antiga depois de baixa manual ⇒ JA_RESOLVIDA", () => {
  const prop = { id: "p", tipo: "BAIXA_DE_OBRIGACAO", comando: { entrada: { obrigacaoId: "aaaa0001", valorCentavos: 34567 } } };
  const r = revalidarProposta({ proposta: prop, todas: [paga()] });
  assert.deepEqual([r.ok, r.motivo, r.detalhe], [false, "JA_RESOLVIDA", "OBRIGACAO_JA_PAGA"]);
  assert.equal(revalidarProposta({ proposta: prop, todas: [paga({ situacao: "ABERTA", saldoCentavos: 34567 })] }).ok, true);
});
test("aprovação de DESPESA_PAGA com equivalente já paga ⇒ JA_RESOLVIDA; sem equivalente ⇒ ok", () => {
  const prop = { id: "p", tipo: "DESPESA_PAGA", valorCentavos: 13579, leitura: { favorecido: "Beatriz" }, comando: { entrada: { valorOriginalCentavos: 13579, competencia: "2026-11", vencimento: "2026-11-30", contraparteNova: { nome: "Beatriz" } } } };
  const t = paga({ id: "aaaa0002", valorOriginalCentavos: 13579 });
  // coincidência combinada SEM identificador inequívoco NÃO torna a proposta obsoleta (decide o humano que aprova)
  assert.equal(revalidarProposta({ proposta: prop, todas: [t], compativel: compat("beatriz") }).ok, true);
  // com identificador inequívoco (identificador de transação conhecido da obrigação), sim
  const comId = { ...prop, leitura: { favorecido: "Beatriz", idTransacao: "E777" } };
  assert.equal(revalidarProposta({ proposta: comId, todas: [{ ...t, idTransacao: "E777" }], compativel: compat("beatriz") }).ok, false);
  assert.equal(revalidarProposta({ proposta: prop, todas: [], compativel: compat("beatriz") }).ok, true);
});

test("classes do veredito: combinada sem identificador = POSSIVEL_DUPLICIDADE (nunca definitiva); identificador inequívoco = DUPLICIDADE_CONFIRMADA", () => {
  const comb = avaliarDuplicidade({ candidato: cand(), todas: [paga()], compativel: compat("beatriz") });
  assert.deepEqual([comb.classe, comb.nivel], [CLASSE.POSSIVEL_DUPLICIDADE, "COMBINADA"]);
  const forte = avaliarDuplicidade({ candidato: cand({ idTransacao: "E1" }), todas: [paga({ idTransacao: "E1" })], compativel: compat("beatriz") });
  assert.deepEqual([forte.classe, forte.nivel], [CLASSE.DUPLICIDADE_CONFIRMADA, "FORTE"]);
  assert.equal(avaliarDuplicidade({ candidato: cand({ favorecido: "X" }), todas: [paga()], compativel: () => false }).classe, CLASSE.NOVA_OPERACAO_LEGITIMA);
  assert.equal(avaliarDuplicidade({ candidato: cand(), todas: [paga({ situacao: "ABERTA", saldoCentavos: 34567 })], compativel: compat("beatriz") }).classe, CLASSE.CONTA_EXISTENTE_ABERTA);
});
test("CONFLITO_DE_IDENTIDADE: o identificador aponta duas obrigações, ou uma cujo valor não confere", () => {
  const duas = avaliarDuplicidade({ candidato: cand({ hashDocumento: "h" }), todas: [paga({ id: "1", documentos: [{ sha256: "h" }] }), paga({ id: "2", documentos: [{ sha256: "h" }] })], compativel: compat("beatriz") });
  assert.equal(duas.classe, CLASSE.CONFLITO_DE_IDENTIDADE);
  const valor = avaliarDuplicidade({ candidato: cand({ hashDocumento: "h", valorCentavos: 999 }), todas: [paga({ documentos: [{ sha256: "h" }] })], compativel: compat("beatriz") });
  assert.equal(valor.classe, CLASSE.CONFLITO_DE_IDENTIDADE);
});
test("cobertura: todo tipo de operação do MOVA tem proteção declarada (sem regra única indiscriminada)", () => {
  for (const tipo of ["DESPESA_PAGA", "NOVA_OBRIGACAO", "BAIXA_DE_OBRIGACAO", "BAIXA_PARCIAL", "INTERCOMPANY", "CONTA_RELATADA", "VINCULO_DE_DOCUMENTO", "CORRECAO_DE_CONTA", "PRESTACAO_DE_SANGRIA", "SUBSTITUICAO_DE_DOCUMENTO", "TRANSFERENCIA_ENTRE_CONTAS", "REEMBOLSO", "EMPRESTIMO"]) {
    assert.ok(PROTECAO_POR_OPERACAO[tipo], tipo);
  }
  assert.equal(new Set(Object.values(PROTECAO_POR_OPERACAO)).size, Object.keys(PROTECAO_POR_OPERACAO).length, "cada uma com a sua natureza");
});
test("INTERCOMPANY: obrigação-alvo já quitada ⇒ JA_RESOLVIDA", () => {
  const p = { id: "p", tipo: "INTERCOMPANY", comando: { entrada: { obrigacaoId: "aaaa0001" } } };
  assert.equal(revalidarProposta({ proposta: p, todas: [paga()] }).ok, false);
  assert.equal(revalidarProposta({ proposta: p, todas: [paga({ situacao: "ABERTA", saldoCentavos: 1 })] }).ok, true);
});
