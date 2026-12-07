// 06/12 — DESPESAS COMPARTILHADAS ENTRE EMPRESAS DO GRUPO (Financeiro 3.0, migração 0039). Dados SINTÉTICOS: nenhum nome, valor
// ou identificador real. A "Loja 1" (UNI_A) faz o papel da empresa que costuma pagar a cobrança inteira; a "Loja 2" (UNI_A2), o da
// outra participante; a organização B é uma empresa ALHEIA (nunca entra em relação nenhuma).
// Regras provadas: cada empresa só tem a SUA parte na DRE; a saída integral nunca vira despesa da pagadora; antecipação não cria
// obrigação entre empresas; reembolso posterior usa o Contas entre Empresas; residual fica pendente (nunca juro presumido);
// pagamento manual duplicado sai só no efeito bancário; reimportação e repetição não duplicam; isolamento por empresa.
// Roda em memória e, com FV2_REPOSITORIO=postgres, no PostgreSQL isolado (RLS, triggers e políticas da 0039).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ACAO, CODIGO } from "../../src/modules/financeiro-v2/index.js";
import { explicarSaidaCompartilhada, validarCobranca, validarRegra, dividirPelaRegra, regraVigente } from "../../src/modules/financeiro-v2/dominio/despesasCompartilhadas.js";
import { ORG_A, ORG_B, UNI_A, UNI_A2, UNI_B, ctx, montar, obrigacao, prepararHomologacao } from "./helpers/cenario.js";

const L1 = () => ctx(ORG_A, UNI_A);
const L2 = () => ctx(ORG_A, UNI_A2);
const FORA = () => ctx(ORG_B, UNI_B);
const P1 = { organizacaoId: ORG_A, unidadeId: UNI_A, nome: "Loja Sintética 1" };
const P2 = { organizacaoId: ORG_A, unidadeId: UNI_A2, nome: "Loja Sintética 2" };
const PFORA = { organizacaoId: ORG_B, unidadeId: UNI_B, nome: "Empresa Alheia" };
const COMP = "2026-10";
const pdf = () => new TextEncoder().encode(`%PDF-1.4\n% extrato sintetico ${randomUUID()}\n%%EOF\n`);

async function cenario() {
  const m = montar();
  const n = m.nucleo;
  const lado = async (c, nome) => {
    const banco = await n.configurarContaFinanceira(c, { tipo: "BANCARIA", nome: `Banco ${nome}`, instituicao: "Banco Teste" });
    const forn = await n.registrarContraparte(c, { tipo: "FORNECEDOR", nome: "Imobiliária Sintética" });
    const g = await m.cofre.guardar(c, { conteudo: pdf(), tipoMime: "application/pdf" });
    const doc = (await n.registrarDocumento(c, { origem: "MANUAL", arquivoId: g.arquivoId, hashSha256: g.hashSha256, tipo: "EXTRATO_BANCARIO", recebidoEm: "2026-10-14", descricao: `Extrato sintético ${nome}` })).documento;
    return { c, banco, forn, doc };
  };
  return { ...m, n, l1: await lado(L1(), "1"), l2: await lado(L2(), "2") };
}
/** Saída/entrada do EXTRATO importado (fonte do banco), com o extrato como documento. */
const doExtrato = (n, lado, sentido, valorCentavos, dataEfetiva, id = randomUUID().slice(0, 8)) => n.registrarMovimentacao(lado.c, {
  contaId: lado.banco.id, dataEfetiva, sentido, valorCentavos, natureza: sentido === "SAIDA" ? "PAGAMENTO" : "RECEBIMENTO", documentoId: lado.doc.id,
  descricao: `Linha do extrato ${id}`, fonte: { sistema: "UNICRED", idExterno: `EXT-${id}` },
});
const regra = (x = {}) => ({
  participantes: [{ ...P1, percentualBp: 7500 }, { ...P2, percentualBp: 2500 }], categoria: "INSUMOS", fornecedorNome: "Imobiliária Sintética",
  tipoDivisao: "PERCENTUAL_FIXO", pagadora: P1, formaPagamento: "BOLETO", formaAcerto: "CADA_UM_PAGA", vigenciaInicio: "2026-01-01",
  evidencias: [{ descricao: "Contrato sintético de locação" }], chave: `rel-${randomUUID().slice(0, 6)}`, ...x,
});
const variavel = (x = {}) => regra({ participantes: [P1, P2], tipoDivisao: "VARIAVEL_POR_COBRANCA", evidencias: [], fornecedorNome: "Energia Sintética", ...x });
const cobranca = (relacaoId, partes, x = {}) => ({
  relacaoId, descricao: "Cobrança sintética de outubro", competencia: COMP, dataEmissao: "2026-10-01", vencimento: "2026-10-10", chave: `cob-${randomUUID().slice(0, 6)}`,
  partes: partes.map(([p, valorCentavos, extra = {}]) => ({ organizacaoId: p.organizacaoId, unidadeId: p.unidadeId, valorCentavos, ...extra })), ...x,
});
const contaNova = (lado) => ({ contaNova: { contraparteId: lado.forn.id, categoria: "INSUMOS" } });
const resultado = async (n, c) => (await n.apurarCompetencia(c, { competencia: COMP })).indicadores.RESULTADO_GERENCIAL.valorCentavos;
const contar = async (n, c, tipo, f = () => true) => (await n.consultarRegistros(c, { tipo })).filter(f).length;

// ---------------------------------------------------------------------------------------------------------- domínio puro
test("DC-0 domínio: percentual fixo soma 100%, rateio sem perder centavo, variável sem percentual, evidência obrigatória na regra fixa", () => {
  const r = validarRegra(regra());
  assert.deepEqual(dividirPelaRegra(r, 100001).partes.map((p) => p.valorCentavos), [75001, 25000]);
  assert.throws(() => validarRegra(regra({ participantes: [{ ...P1, percentualBp: 7000 }, { ...P2, percentualBp: 2500 }] })), (e) => e.codigo === CODIGO.ENTRADA_INVALIDA);
  assert.throws(() => validarRegra(regra({ evidencias: [] })), (e) => e.codigo === CODIGO.EVIDENCIA_EXIGIDA);
  assert.throws(() => validarRegra(variavel({ participantes: [{ ...P1, percentualBp: 5000 }, P2] })), (e) => e.codigo === CODIGO.ENTRADA_INVALIDA, "variável não aceita percentual");
  assert.throws(() => validarRegra(regra({ formaAcerto: "ANTECIPACAO", pagadora: null })), (e) => e.codigo === CODIGO.ENTRADA_INVALIDA);
  assert.throws(() => validarRegra(regra({ participantes: [{ ...P1, percentualBp: 10000 }] })), (e) => e.codigo === CODIGO.ENTRADA_INVALIDA);
  const rv = validarRegra(variavel());
  assert.equal(dividirPelaRegra(rv, 5000), null, "variável: nenhuma divisão inventada");
  assert.throws(() => validarCobranca(rv, cobranca(randomUUID(), [[P1, 3000], [P2, 2000]], { valorIntegralCentavos: 5000 })), (e) => e.codigo === CODIGO.EVIDENCIA_EXIGIDA);
  // vigência: duas versões sem sobreposição
  const v1 = { ...r, id: "v1", vigenciaFim: "2026-06-30", situacao: "ENCERRADA" }; const v2 = { ...r, id: "v2", vigenciaInicio: "2026-07-01", situacao: "ATIVA" };
  assert.equal(regraVigente([v1, v2], "2026-03-01").id, "v1");
  assert.equal(regraVigente([v1, v2], "2026-10-01").id, "v2");
});

test("DC-0b domínio: explicação da saída integral — parte própria, antecipação, residual e pagamento manual duplicado", () => {
  const r = validarRegra(variavel({ formaAcerto: "ANTECIPACAO" }));
  const cob = validarCobranca(r, cobranca(randomUUID(), [[P1, 70000], [P2, 20000]], { valorIntegralCentavos: 91000, evidencias: [{ descricao: "Fatura sintética" }] }));
  assert.equal(cob.residualCentavos, 1000);
  const e = explicarSaidaCompartilhada({ cobranca: cob, escopo: P1, saidaCentavos: 91000, antecipacoes: [{ de: P2, valorCentavos: 20000 }], minhaConta: { saldoCentavos: 0 } });
  assert.deepEqual([e.pagadoraAqui, e.minhaParte.valorCentavos, e.outras[0].pendenteCentavos, e.residualCentavos, e.foraDaDreDestaEmpresaCentavos], [true, 70000, 0, 1000, 21000]);
  assert.ok(e.pendencias.some((p) => p.codigo === "DIFERENCA_RESIDUAL"));
  assert.ok(!e.pendencias.some((p) => p.codigo === "ANTECIPACAO_PENDENTE"));
  const d = explicarSaidaCompartilhada({ cobranca: cob, escopo: P1, saidaCentavos: 91000, pagamentoManual: { valorCentavos: 70000 } });
  assert.ok(d.acoes.some((a) => a.codigo === "SUBSTITUIR_PAGAMENTO_MANUAL"));
  assert.ok(d.pendencias.some((p) => p.codigo === "ANTECIPACAO_PENDENTE"));
});

// ---------------------------------------------------------------------------------------------------------- configuração
test("DC-1 configuração: grava nas DUAS participantes com o mesmo identificador, idempotente, versão nova encerra a anterior; empresa alheia nunca entra", async () => {
  const m = await cenario();
  const entrada = regra();
  const r = await m.n.configurarDespesaCompartilhada([L1(), L2()], entrada);
  assert.equal(r.repetido, false);
  assert.equal(r.regras.length, 2);
  assert.equal(new Set(r.regras.map((x) => x.relacaoId)).size, 1);
  assert.equal((await m.n.configurarDespesaCompartilhada([L1(), L2()], entrada)).repetido, true);
  // contextos ≠ participantes: recusado (nenhuma relação automática com outras empresas)
  await assert.rejects(m.n.configurarDespesaCompartilhada([L1(), FORA()], regra()), (e) => e.codigo === CODIGO.ESCOPO_NAO_AUTORIZADO);
  await assert.rejects(m.n.configurarDespesaCompartilhada([L1(), L2(), FORA()], regra()), (e) => e.codigo === CODIGO.ESCOPO_NAO_AUTORIZADO);
  // nova versão (percentual muda a partir de julho): a vigente é encerrada no dia anterior
  const alt = await m.n.alterarDespesaCompartilhada([L1(), L2()], { relacaoId: r.relacaoId, chave: "alt-1", justificativa: "Novo acordo sintético entre as lojas",
    regra: { ...regra(), chave: undefined, participantes: [{ ...P1, percentualBp: 8000 }, { ...P2, percentualBp: 2000 }], vigenciaInicio: "2026-07-01" } });
  assert.deepEqual(alt.regras.map((x) => x.versaoRegra), [2, 2]);
  const v = await m.n.consultarDespesasCompartilhadas(L2());
  assert.equal(v.relacoes.length, 1);
  assert.deepEqual(v.relacoes[0].versoes.map((x) => [x.versaoRegra, x.situacao, x.vigenciaFim]), [[1, "ENCERRADA", "2026-06-30"], [2, "ATIVA", null]]);
  assert.equal(v.relacoes[0].vigente.versaoRegra, 2);
  assert.deepEqual((await m.n.consultarDespesasCompartilhadas(FORA())).relacoes, [], "empresa alheia não vê nada");
  // permissão: sem a ação nova em uma das empresas, nada é gravado em nenhuma
  const sem = ctx(ORG_A, UNI_A2, [ACAO.VER, ACAO.REGISTRAR]);
  await assert.rejects(m.n.configurarDespesaCompartilhada([L1(), sem], regra()), (e) => e.codigo === CODIGO.PERMISSAO_INSUFICIENTE);
  assert.equal((await m.n.consultarDespesasCompartilhadas(L1())).relacoes.length, 1);
});

// ---------------------------------------------------------------------------------------------------------- cenários
test("DC-2 aluguel com pagamentos SEPARADOS (cada uma paga a sua): cada DRE só com a sua parte, nenhuma obrigação entre empresas", async () => {
  const m = await cenario();
  const rel = await m.n.configurarDespesaCompartilhada([L1(), L2()], regra());
  const [r1, r2] = [await resultado(m.n, L1()), await resultado(m.n, L2())];
  const cob = await m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 300000, contaNova(m.l1)], [P2, 100000, contaNova(m.l2)]], { valorIntegralCentavos: 400000 }));
  assert.deepEqual(cob.efeito.despesasPorEmpresa.map((x) => x.valorCentavos), [300000, 100000]);
  assert.equal(cob.efeito.intercompanyCriado, 0);
  assert.equal(r1 - await resultado(m.n, L1()), 300000);
  assert.equal(r2 - await resultado(m.n, L2()), 100000);
  const s1 = (await doExtrato(m.n, m.l1, "SAIDA", 300000, "2026-10-10")).movimentacao;
  const s2 = (await doExtrato(m.n, m.l2, "SAIDA", 100000, "2026-10-10")).movimentacao;
  const c1 = await m.n.conciliarCobrancaCompartilhada(L1(), { cobrancaId: cob.cobrancaId, movimentacaoId: s1.id, justificativa: "Boleto da parte da loja 1" });
  const c2 = await m.n.conciliarCobrancaCompartilhada(L2(), { cobrancaId: cob.cobrancaId, movimentacaoId: s2.id, justificativa: "Boleto da parte da loja 2" });
  assert.deepEqual([c1.cobranca.situacao, c1.cobranca.minhaParte.saldoCentavos, c2.cobranca.situacao, c2.cobranca.minhaParte.saldoCentavos], ["CONCILIADA", 0, "CONCILIADA", 0]);
  assert.equal(r1 - await resultado(m.n, L1()), 300000, "a baixa não muda a DRE");
  assert.equal(r2 - await resultado(m.n, L2()), 100000);
  assert.equal((await m.n.consultarContasEntreEmpresas(L1())).itens.length, 0);
  assert.equal((await m.n.consultarContasEntreEmpresas(L2())).itens.length, 0);
});

test("DC-3 água com parte ANTECIPADA: a pagadora liga a saída integral e a entrada; DRE dela só com a parte própria; sem obrigação entre empresas", async () => {
  const m = await cenario();
  const rel = await m.n.configurarDespesaCompartilhada([L1(), L2()], regra({ participantes: [{ ...P1, percentualBp: 8000 }, { ...P2, percentualBp: 2000 }], formaAcerto: "ANTECIPACAO", fornecedorNome: "Água Sintética" }));
  const [r1, r2] = [await resultado(m.n, L1()), await resultado(m.n, L2())];
  const cob = await m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 80000, contaNova(m.l1)], [P2, 20000, contaNova(m.l2)]], { valorIntegralCentavos: 100000, modalidade: "ANTECIPACAO" }));
  const antecip2 = (await doExtrato(m.n, m.l2, "SAIDA", 20000, "2026-10-05")).movimentacao; // loja 2 manda a parte dela antes
  const antecip1 = (await doExtrato(m.n, m.l1, "ENTRADA", 20000, "2026-10-05")).movimentacao;
  const integral = (await doExtrato(m.n, m.l1, "SAIDA", 100000, "2026-10-12")).movimentacao;
  const c1 = await m.n.conciliarCobrancaCompartilhada(L1(), { cobrancaId: cob.cobrancaId, movimentacaoId: integral.id, antecipacoes: [{ movimentacaoId: antecip1.id, organizacaoId: ORG_A, unidadeId: UNI_A2 }], justificativa: "Conta de água paga inteira, parte da loja 2 antecipada" });
  assert.equal(c1.cobranca.situacao, "CONCILIADA");
  assert.deepEqual([c1.cobranca.explicacao.foraDaDreDestaEmpresaCentavos, c1.cobranca.explicacao.residualCentavos, c1.cobranca.explicacao.pendencias.length], [20000, 0, 0]);
  assert.equal(c1.cobranca.saidaIntegral.valorCentavos, 100000);
  const c2 = await m.n.conciliarCobrancaCompartilhada(L2(), { cobrancaId: cob.cobrancaId, movimentacaoId: antecip2.id, justificativa: "Parte da loja 2 enviada à loja 1" });
  assert.equal(c2.cobranca.minhaParte.saldoCentavos, 0);
  assert.equal(r1 - await resultado(m.n, L1()), 80000, "a pagadora não reconhece os 1.000 inteiros");
  assert.equal(r2 - await resultado(m.n, L2()), 20000);
  assert.equal((await m.n.consultarContasEntreEmpresas(L1())).itens.length, 0, "antecipação não cria obrigação entre empresas");
  await assert.rejects(m.n.vincularReembolsoNaCobranca(L1(), { cobrancaId: cob.cobrancaId, vinculoId: randomUUID() }), (e) => e.codigo === CODIGO.OPERACAO_INVALIDA);
  // repetir não duplica nada
  const rep = await m.n.conciliarCobrancaCompartilhada(L1(), { cobrancaId: cob.cobrancaId, movimentacaoId: integral.id, antecipacoes: [{ movimentacaoId: antecip1.id, organizacaoId: ORG_A, unidadeId: UNI_A2 }], justificativa: "Conta de água paga inteira, parte da loja 2 antecipada" });
  assert.equal(rep.repetido, true);
  assert.equal(await contar(m.n, L1(), "LIQUIDACAO"), 1);
});

test("DC-4 energia com DIFERENÇA RESIDUAL: fica pendente e separada (nunca juro presumido), a cobrança não fecha", async () => {
  const m = await cenario();
  const rel = await m.n.configurarDespesaCompartilhada([L1(), L2()], variavel({ formaAcerto: "ANTECIPACAO" }));
  const r1 = await resultado(m.n, L1());
  const cob = await m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 65000, contaNova(m.l1)], [P2, 21700, contaNova(m.l2)]], { valorIntegralCentavos: 88510, modalidade: "ANTECIPACAO", evidencias: [{ descricao: "Faturas sintéticas por unidade" }] }));
  const ent = (await doExtrato(m.n, m.l1, "ENTRADA", 21700, "2026-10-11")).movimentacao;
  const integral = (await doExtrato(m.n, m.l1, "SAIDA", 88510, "2026-10-12")).movimentacao;
  const c = await m.n.conciliarCobrancaCompartilhada(L1(), { cobrancaId: cob.cobrancaId, movimentacaoId: integral.id, antecipacoes: [{ movimentacaoId: ent.id, organizacaoId: ORG_A, unidadeId: UNI_A2 }], justificativa: "Energia paga inteira; diferença sem fatura" });
  assert.equal(c.cobranca.residualCentavos, 1810);
  assert.equal(c.cobranca.situacao, "CONCILIADA_PARCIAL");
  assert.ok(c.cobranca.explicacao.pendencias.some((p) => p.codigo === "DIFERENCA_RESIDUAL" && p.valorCentavos === 1810));
  assert.equal(r1 - await resultado(m.n, L1()), 65000, "o residual não entra na DRE de ninguém");
  assert.equal(await contar(m.n, L1(), "AJUSTE"), 0, "nenhum juro/multa presumido");
});

test("DC-5 energia com PERCENTUAL VARIÁVEL: cada cobrança com a sua divisão e percentual observado; nenhuma regra fixa é aplicada", async () => {
  const m = await cenario();
  const rel = await m.n.configurarDespesaCompartilhada([L1(), L2()], variavel());
  const ev = { evidencias: [{ descricao: "Leitura sintética por medidor" }] };
  const a = await m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 60000, contaNova(m.l1)], [P2, 40000, contaNova(m.l2)]], { valorIntegralCentavos: 100000, ...ev }));
  const b = await m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 90000, contaNova(m.l1)], [P2, 10000, contaNova(m.l2)]], { valorIntegralCentavos: 100000, vencimento: "2026-10-11", ...ev }));
  const v = await m.n.consultarDespesasCompartilhadas(L1());
  const obs = (id) => v.cobrancas.find((x) => x.cobrancaId === id).partes.map((p) => p.percentualObservado);
  assert.deepEqual(obs(a.cobrancaId), ["60,00%", "40,00%"]);
  assert.deepEqual(obs(b.cobrancaId), ["90,00%", "10,00%"]);
  await assert.rejects(m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 50000], [P2, 50000]], { valorIntegralCentavos: 100000 })), (e) => e.codigo === CODIGO.EVIDENCIA_EXIGIDA);
  // regra FIXA: parte fora do percentual só com justificativa
  const fixa = await m.n.configurarDespesaCompartilhada([L1(), L2()], regra({ fornecedorNome: "Outro Sintético" }));
  await assert.rejects(m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(fixa.relacaoId, [[P1, 70000], [P2, 30000]], { valorIntegralCentavos: 100000 })), (e) => e.codigo === CODIGO.ENTRADA_INVALIDA);
});

test("DC-6 pagamento MANUAL duplicado × extrato oficial: só o efeito bancário em dobro sai; a despesa fica; exige confirmação e cancelar", async () => {
  const m = await cenario();
  const rel = await m.n.configurarDespesaCompartilhada([L1(), L2()], regra({ participantes: [{ ...P1, percentualBp: 8000 }, { ...P2, percentualBp: 2000 }], formaAcerto: "ANTECIPACAO" }));
  const cob = await m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 80000, contaNova(m.l1)], [P2, 20000, contaNova(m.l2)]], { valorIntegralCentavos: 100000, modalidade: "ANTECIPACAO" }));
  const minha = (await m.n.consultarCobrancaCompartilhada(L1(), { cobrancaId: cob.cobrancaId })).minhaParte.obrigacaoId;
  const manual = await m.n.pagarContaAPagar(L1(), { obrigacaoId: minha, contaId: m.l1.banco.id, dataEfetiva: "2026-10-11", valorCentavos: 80000 });
  const r1 = await resultado(m.n, L1());
  const integral = (await doExtrato(m.n, m.l1, "SAIDA", 100000, "2026-10-12")).movimentacao;
  await assert.rejects(m.n.conciliarCobrancaCompartilhada(L1(), { cobrancaId: cob.cobrancaId, movimentacaoId: integral.id, justificativa: "Pagamento integral pelo extrato" }), (e) => e.codigo === CODIGO.CONFIRMACAO_EXIGIDA && e.detalhes?.motivo === "PAGAMENTO_MANUAL_DUPLICADO");
  const semCancelar = ctx(ORG_A, UNI_A, [ACAO.VER, ACAO.REGISTRAR_DESPESA_COMPARTILHADA, ACAO.VINCULAR_PAGAMENTO]);
  await assert.rejects(m.n.conciliarCobrancaCompartilhada(semCancelar, { cobrancaId: cob.cobrancaId, movimentacaoId: integral.id, substituirPagamentoManualId: manual.movimentacao.id, justificativa: "Pagamento integral pelo extrato" }), (e) => e.codigo === CODIGO.PERMISSAO_INSUFICIENTE);
  const c = await m.n.conciliarCobrancaCompartilhada(L1(), { cobrancaId: cob.cobrancaId, movimentacaoId: integral.id, substituirPagamentoManualId: manual.movimentacao.id, justificativa: "Pagamento integral pelo extrato; o manual duplicava a saída" });
  assert.deepEqual(c.efeito.manualSubstituido, { movimentacaoId: manual.movimentacao.id, valorCentavos: 80000, data: "2026-10-11" });
  assert.equal(c.cobranca.minhaParte.saldoCentavos, 0);
  assert.equal(c.cobranca.pagamentos.length, 1);
  assert.equal(c.cobranca.pagamentos[0].movimentacaoId, integral.id);
  const movs = await m.n.consultarRegistros(L1(), { tipo: "MOVIMENTACAO" });
  assert.equal(movs.find((x) => x.id === manual.movimentacao.id).situacao, "ESTORNADA");
  assert.equal(movs.filter((x) => x.sentido === "SAIDA" && x.situacao === "VALIDA").length, 1, "uma só saída bancária válida");
  assert.equal(await resultado(m.n, L1()), r1, "a despesa legítima continua: DRE inalterada");
  assert.ok(c.cobranca.explicacao.pendencias.some((p) => p.codigo === "ANTECIPACAO_PENDENTE"), "a parte da loja 2 continua a explicar");
});

test("DC-7 despesa INDIVIDUAL paga pela outra empresa (ex.: guia individual): não é rateio — Contas entre Empresas, sem cobrança compartilhada", async () => {
  const m = await cenario();
  await m.n.configurarDespesaCompartilhada([L1(), L2()], regra());
  const guia = (await m.n.registrarObrigacao(L2(), obrigacao(m.l2.forn.id, { valorOriginalCentavos: 89000, competencia: COMP, dataEmissao: "2026-10-01", vencimento: "2026-10-10", descricao: "Guia individual sintética" }))).obrigacoes[0];
  const r2 = await resultado(m.n, L2());
  const r1 = await resultado(m.n, L1());
  const ic = await m.n.registrarPagamentoPorOutraEmpresa(L2(), L1(), { obrigacaoId: guia.id, valorCentavos: 89000, dataPagamento: "2026-10-10", descricao: "Guia da loja 2 recolhida pela loja 1", nomeDevedora: "Loja 2", nomeCredora: "Loja 1", chave: "guia-1" });
  assert.equal(ic.titulo.situacao, "QUITADA");
  assert.equal(await resultado(m.n, L2()), r2, "a despesa é só da loja 2, reconhecida uma vez");
  assert.equal(await resultado(m.n, L1()), r1, "nada vira despesa da loja 1");
  assert.equal((await m.n.consultarDespesasCompartilhadas(L1())).cobrancas.length, 0);
});

test("DC-8/9 REEMBOLSO POSTERIOR: ligado ao Contas entre Empresas; pendente até o reembolso; depois de reembolsado, nada pendente e nada duplicado", async () => {
  const m = await cenario();
  const rel = await m.n.configurarDespesaCompartilhada([L1(), L2()], regra({ formaAcerto: "REEMBOLSO_POSTERIOR" }));
  const cob = await m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 300000, contaNova(m.l1)], [P2, 100000, contaNova(m.l2)]], { valorIntegralCentavos: 400000, modalidade: "REEMBOLSO_POSTERIOR" }));
  const [r1, r2] = [await resultado(m.n, L1()), await resultado(m.n, L2())];
  const integral = (await doExtrato(m.n, m.l1, "SAIDA", 400000, "2026-10-10")).movimentacao;
  let c = await m.n.conciliarCobrancaCompartilhada(L1(), { cobrancaId: cob.cobrancaId, movimentacaoId: integral.id, justificativa: "Aluguel pago inteiro pela loja 1" });
  assert.ok(c.cobranca.explicacao.pendencias.some((p) => p.codigo === "REEMBOLSO_PENDENTE" && p.valorCentavos === 100000));
  assert.ok(c.cobranca.explicacao.acoes.some((a) => a.codigo === "REGISTRAR_PAGAMENTO_POR_OUTRA_EMPRESA"));
  const parte2 = (await m.n.consultarCobrancaCompartilhada(L2(), { cobrancaId: cob.cobrancaId })).minhaParte.obrigacaoId;
  const ic = await m.n.registrarPagamentoPorOutraEmpresa(L2(), L1(), { obrigacaoId: parte2, valorCentavos: 100000, dataPagamento: "2026-10-10", descricao: "Parte do aluguel da loja 2 paga pela loja 1", nomeDevedora: "Loja 2", nomeCredora: "Loja 1", chave: "alug-1" });
  c = (await m.n.vincularReembolsoNaCobranca(L1(), { cobrancaId: cob.cobrancaId, vinculoId: ic.vinculoId })).cobranca;
  assert.ok(c.explicacao.pendencias.some((p) => p.codigo === "REEMBOLSO_EM_ABERTO" && p.valorCentavos === 100000));
  assert.ok(!c.explicacao.pendencias.some((p) => p.codigo === "REEMBOLSO_PENDENTE"));
  await m.n.registrarReembolsoEntreEmpresas(L2(), L1(), { vinculoId: ic.vinculoId, valorCentavos: 100000, data: "2026-10-14", chave: "reemb-1" });
  c = await m.n.consultarCobrancaCompartilhada(L1(), { cobrancaId: cob.cobrancaId });
  assert.deepEqual(c.explicacao.pendencias, [], "reembolso já realizado: nada pendente");
  assert.equal((await m.n.vincularReembolsoNaCobranca(L1(), { cobrancaId: cob.cobrancaId, vinculoId: ic.vinculoId })).repetido, true);
  assert.equal(await resultado(m.n, L1()), r1, "baixa/reembolso não mudam a DRE");
  assert.equal(await resultado(m.n, L2()), r2, "reembolso não é receita nem despesa");
  assert.equal((await m.n.consultarContasEntreEmpresas(L1())).totais.aReceberCentavos, 0);
});

test("DC-9b reembolso DIRETO por transferência depois do pagamento: a entrada liga à cobrança e quita a pendência SEM obrigação entre empresas", async () => {
  const m = await cenario();
  const rel = await m.n.configurarDespesaCompartilhada([L1(), L2()], variavel({ formaAcerto: "REEMBOLSO_POSTERIOR" }));
  const cob = await m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 70000, contaNova(m.l1)], [P2, 30000, contaNova(m.l2)]], { valorIntegralCentavos: 100000, modalidade: "REEMBOLSO_POSTERIOR", evidencias: [{ descricao: "Faturas sintéticas" }] }));
  const integral = (await doExtrato(m.n, m.l1, "SAIDA", 100000, "2026-10-04")).movimentacao;
  const depois = (await doExtrato(m.n, m.l1, "ENTRADA", 30000, "2026-10-09")).movimentacao;
  const c = await m.n.conciliarCobrancaCompartilhada(L1(), { cobrancaId: cob.cobrancaId, movimentacaoId: integral.id, antecipacoes: [{ movimentacaoId: depois.id, organizacaoId: ORG_A, unidadeId: UNI_A2 }], justificativa: "Parte da loja 2 devolvida por transferência" });
  assert.deepEqual(c.cobranca.explicacao.pendencias, []);
  assert.equal(c.cobranca.situacao, "CONCILIADA");
  assert.equal((await m.n.consultarContasEntreEmpresas(L1())).itens.length, 0);
});

test("DC-10 REIMPORTAÇÃO do extrato: a mesma linha não vira segunda saída nem segunda baixa", async () => {
  const m = await cenario();
  const rel = await m.n.configurarDespesaCompartilhada([L1(), L2()], regra());
  const cob = await m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 300000, contaNova(m.l1)], [P2, 100000, contaNova(m.l2)]], { valorIntegralCentavos: 400000 }));
  const s = (await doExtrato(m.n, m.l1, "SAIDA", 300000, "2026-10-10", "fixo-1")).movimentacao;
  await m.n.conciliarCobrancaCompartilhada(L1(), { cobrancaId: cob.cobrancaId, movimentacaoId: s.id, justificativa: "Parte da loja 1" });
  const deNovo = await doExtrato(m.n, m.l1, "SAIDA", 300000, "2026-10-10", "fixo-1");
  assert.equal(deNovo.repetido, true);
  assert.equal(deNovo.movimentacao.id, s.id);
  assert.equal(await contar(m.n, L1(), "MOVIMENTACAO", (x) => x.sentido === "SAIDA"), 1);
  assert.equal(await contar(m.n, L1(), "LIQUIDACAO"), 1);
  assert.equal((await m.n.conciliarCobrancaCompartilhada(L1(), { cobrancaId: cob.cobrancaId, movimentacaoId: s.id, justificativa: "Parte da loja 1" })).repetido, true);
});

test("DC-11 ISOLAMENTO: cada empresa só vê a sua cópia; a empresa alheia não vê nem participa; movimento de uma empresa não existe na outra", async () => {
  const m = await cenario();
  const rel = await m.n.configurarDespesaCompartilhada([L1(), L2()], regra({ formaAcerto: "ANTECIPACAO" }));
  const cob = await m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 300000, contaNova(m.l1)], [P2, 100000, contaNova(m.l2)]], { valorIntegralCentavos: 400000, modalidade: "ANTECIPACAO" }));
  const s1 = (await doExtrato(m.n, m.l1, "SAIDA", 400000, "2026-10-10")).movimentacao;
  await assert.rejects(m.n.conciliarCobrancaCompartilhada(L2(), { cobrancaId: cob.cobrancaId, movimentacaoId: s1.id, justificativa: "Tentativa com a saída da outra loja" }), (e) => e.codigo === CODIGO.NAO_ENCONTRADO);
  await assert.rejects(m.n.conciliarCobrancaCompartilhada(FORA(), { cobrancaId: cob.cobrancaId, movimentacaoId: s1.id, justificativa: "Empresa alheia" }), (e) => e.codigo === CODIGO.NAO_ENCONTRADO);
  await assert.rejects(m.n.registrarCobrancaCompartilhada([L1(), FORA()], cobranca(rel.relacaoId, [[P1, 300000], [PFORA, 100000]], { valorIntegralCentavos: 400000 })), (e) => [CODIGO.NAO_ENCONTRADO, CODIGO.ESCOPO_NAO_AUTORIZADO].includes(e.codigo));
  const v2 = await m.n.consultarDespesasCompartilhadas(L2());
  assert.equal(v2.cobrancas.length, 1);
  assert.equal(v2.cobrancas[0].minhaParte.valorCentavos, 100000);
  assert.equal(v2.cobrancas[0].saidaIntegral, null, "a loja 2 não enxerga o banco da loja 1");
  assert.deepEqual((await m.n.consultarDespesasCompartilhadas(FORA())).cobrancas, []);
});

test("DC-12 proteção contra DUPLICIDADE: saída, entrada e conta explicam UMA cobrança; a saída integral não paga outras contas", async () => {
  const m = await cenario();
  const rel = await m.n.configurarDespesaCompartilhada([L1(), L2()], regra({ formaAcerto: "ANTECIPACAO" }));
  const nova = (x = {}) => m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 300000, contaNova(m.l1)], [P2, 100000, contaNova(m.l2)]], { valorIntegralCentavos: 400000, modalidade: "ANTECIPACAO", ...x }));
  const a = await nova(); const b = await nova({ vencimento: "2026-10-11" });
  const s = (await doExtrato(m.n, m.l1, "SAIDA", 400000, "2026-10-10")).movimentacao;
  const e = (await doExtrato(m.n, m.l1, "ENTRADA", 100000, "2026-10-09")).movimentacao;
  await m.n.conciliarCobrancaCompartilhada(L1(), { cobrancaId: a.cobrancaId, movimentacaoId: s.id, antecipacoes: [{ movimentacaoId: e.id, organizacaoId: ORG_A, unidadeId: UNI_A2 }], justificativa: "Primeira cobrança" });
  await assert.rejects(m.n.conciliarCobrancaCompartilhada(L1(), { cobrancaId: b.cobrancaId, movimentacaoId: s.id, justificativa: "Mesma saída de novo" }), (x) => x.codigo === CODIGO.CONFLITO_IDEMPOTENCIA);
  const s2 = (await doExtrato(m.n, m.l1, "SAIDA", 400000, "2026-10-11")).movimentacao;
  await assert.rejects(m.n.conciliarCobrancaCompartilhada(L1(), { cobrancaId: b.cobrancaId, movimentacaoId: s2.id, antecipacoes: [{ movimentacaoId: e.id, organizacaoId: ORG_A, unidadeId: UNI_A2 }], justificativa: "Mesma entrada de novo" }), (x) => x.codigo === CODIGO.CONFLITO_IDEMPOTENCIA);
  // a conta da parte já é de uma cobrança: não entra em outra
  const contaA = (await m.n.consultarCobrancaCompartilhada(L1(), { cobrancaId: a.cobrancaId })).minhaParte.obrigacaoId;
  await assert.rejects(m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 300000, { obrigacaoId: contaA }], [P2, 100000, contaNova(m.l2)]], { valorIntegralCentavos: 400000, modalidade: "ANTECIPACAO", vencimento: "2026-10-12" })), (x) => x.codigo === CODIGO.CONFLITO_IDEMPOTENCIA);
  // reserva: o que sobra da saída integral (parte da loja 2) não paga outra conta
  const outra = (await m.n.registrarObrigacao(L1(), obrigacao(m.l1.forn.id, { valorOriginalCentavos: 50000, competencia: COMP, dataEmissao: "2026-10-01", vencimento: "2026-10-10" }))).obrigacoes[0];
  const atual = (await m.n.consultarRegistros(L1(), { tipo: "MOVIMENTACAO" })).find((x) => x.id === s.id);
  await assert.rejects(m.n.vincularPagamentoDoExtrato(L1(), { movimentacaoId: s.id, versaoMovimentacao: atual.versao, alocacoes: [{ obrigacaoId: outra.id, valorCentavos: 50000 }], documentoId: m.l1.doc.id, justificativa: "Tentativa de usar o resto da saída", confirmar: true }), (x) => x.codigo === CODIGO.LIQUIDACAO_INCOMPATIVEL);
});

test("DC-13 PRESERVAÇÃO das DREs individuais e Central: bloco da linha explica a saída integral sem transformar em despesa da pagadora", async () => {
  const m = await cenario();
  const rel = await m.n.configurarDespesaCompartilhada([L1(), L2()], regra({ participantes: [{ ...P1, percentualBp: 8000 }, { ...P2, percentualBp: 2000 }], formaAcerto: "ANTECIPACAO" }));
  const [r1, r2] = [await resultado(m.n, L1()), await resultado(m.n, L2())];
  const cob = await m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 80000, contaNova(m.l1)], [P2, 20000, contaNova(m.l2)]], { valorIntegralCentavos: 100000, modalidade: "ANTECIPACAO" }));
  const integral = (await doExtrato(m.n, m.l1, "SAIDA", 100000, "2026-10-12")).movimentacao;
  await m.n.conciliarCobrancaCompartilhada(L1(), { cobrancaId: cob.cobrancaId, movimentacaoId: integral.id, justificativa: "Pagamento integral" });
  const v1 = await m.n.consultarDespesasCompartilhadas(L1(), { competencia: COMP });
  const v2 = await m.n.consultarDespesasCompartilhadas(L2(), { competencia: COMP });
  assert.deepEqual([v1.totais.despesaDestaEmpresaCentavos, v2.totais.despesaDestaEmpresaCentavos], [80000, 20000]);
  assert.equal(v1.totais.despesaDestaEmpresaCentavos + v2.totais.despesaDestaEmpresaCentavos, 100000, "soma das DREs = integral (nada duplicado, nada perdido)");
  assert.deepEqual([r1 - await resultado(m.n, L1()), r2 - await resultado(m.n, L2())], [80000, 20000]);
  const visao = await m.n.consultarCobrancaCompartilhada(L1(), { movimentacaoId: integral.id });
  assert.equal(visao.cobrancaId, cob.cobrancaId);
  assert.equal(visao.explicacao.foraDaDreDestaEmpresaCentavos, 20000);
});

// ---------------------------------------------------------------------------------------------------------- Central (PR #313)
import { montarComCadastros } from "./helpers/cenario.js";
import { PERIODO_SETEMBRO, unicredExtrato } from "./helpers/arquivos.js";

test("DC-14 Central: linha do extrato sugere a despesa compartilhada; depois de conciliada, explica integral, partes, antecipação e o que fica fora da DRE", async () => {
  const m = await montarComCadastros();
  const { nucleo: n, c, banco, cofre } = m;
  const l1 = { c, banco, forn: m.fornecedor };
  const c2 = L2();
  const banco2 = await n.configurarContaFinanceira(c2, { tipo: "BANCARIA", nome: "Banco 2", instituicao: "Banco Teste" });
  const forn2 = await n.registrarContraparte(c2, { tipo: "FORNECEDOR", nome: "Água Sintética" });
  void cofre; void banco2;
  const r = await n.receberArquivoParaImportacao(c, { fonte: "UNICRED", tipoRelatorio: "UNICRED_EXTRATO", tipoMime: "text/csv", ...PERIODO_SETEMBRO,
    conteudo: unicredExtrato({ saldoInicial: 500000, lancamentos: [
      { data: "05/09/2026", historico: "CRED TRANSFERENCIA ENTRE CONTAS ( Doc.: LOJA SINTETICA 2 )", valor: 20000 },
      { data: "12/09/2026", historico: "DEBITO ARRECADACAO DE CONVENIOS ( Doc.: AGUA SINTETICA )", valor: -100000 },
    ] }) });
  const imp = (await n.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, ...(r.previa.totalDivergencias ? { aceitarPendencias: true, justificativa: "Pendências sintéticas aceitas no teste." } : {}) })).importacao;
  await n.gerarPropostas(c, { importacaoId: imp.id, contaBancariaId: banco.id });
  const ps = await n.listarPropostas(c, { operacao: "MOVIMENTACAO_BANCARIA" });
  const linha = (v) => ps.find((p) => Math.abs(p.valorCentavos) === v);
  for (const v of [20000, 100000]) await n.registrarLinhaDoExtrato(c, { propostaId: linha(v).id, justificativa: "Linha conferida no extrato." });
  const rel = await n.configurarDespesaCompartilhada([c, c2], regra({ participantes: [{ ...P1, percentualBp: 8000 }, { ...P2, percentualBp: 2000 }], formaAcerto: "ANTECIPACAO", fornecedorNome: "Água Sintética", formaPagamento: "CONVENIO" }));
  const antes = await n.detalharLinhaDoExtrato(c, { propostaId: linha(100000).id });
  assert.equal(antes.despesaCompartilhada.situacao, "SUGESTAO");
  assert.equal(antes.despesaCompartilhada.relacoes[0].relacaoId, rel.relacaoId);
  const cob = await n.registrarCobrancaCompartilhada([c, c2], cobranca(rel.relacaoId, [[P1, 80000, { contaNova: { contraparteId: l1.forn.id, categoria: "INSUMOS" } }], [P2, 20000, { contaNova: { contraparteId: forn2.id, categoria: "INSUMOS" } }]],
    { valorIntegralCentavos: 100000, modalidade: "ANTECIPACAO", competencia: "2026-09", dataEmissao: "2026-09-01", vencimento: "2026-09-12" }));
  const sug = await n.detalharLinhaDoExtrato(c, { propostaId: linha(100000).id });
  assert.equal(sug.despesaCompartilhada.cobrancasEmAberto[0].valorCompativel, true);
  const mov = (v) => n.detalharLinhaDoExtrato(c, { propostaId: linha(v).id }).then((d) => d.linha.movimentacao.id);
  const lancAntes = await contar(n, c, "LANCAMENTO");
  await n.conciliarCobrancaCompartilhada(c, { cobrancaId: cob.cobrancaId, movimentacaoId: await mov(100000), antecipacoes: [{ movimentacaoId: await mov(20000), organizacaoId: ORG_A, unidadeId: UNI_A2 }], justificativa: "Água paga inteira; parte da loja 2 antecipada" });
  const det = await n.detalharLinhaDoExtrato(c, { propostaId: linha(100000).id });
  assert.equal(det.despesaCompartilhada.situacao, "LIGADA");
  assert.equal(det.despesaCompartilhada.papel, "SAIDA_INTEGRAL");
  const e = det.despesaCompartilhada.cobranca;
  assert.deepEqual([e.valorIntegralCentavos, e.minhaParte.valorCentavos, e.explicacao.foraDaDreDestaEmpresaCentavos, e.explicacao.residualCentavos, e.situacao], [100000, 80000, 20000, 0, "CONCILIADA"]);
  assert.deepEqual(e.partes.map((p) => p.percentualObservado), ["80,00%", "20,00%"]);
  const ent = await n.detalharLinhaDoExtrato(c, { propostaId: linha(20000).id });
  assert.equal(ent.despesaCompartilhada.papel, "ANTECIPACAO");
  assert.equal(await contar(n, c, "LANCAMENTO"), lancAntes, "conciliar não cria receita nem despesa");
  assert.equal(await contar(n, c2, "MOVIMENTACAO"), 0, "a outra empresa não ganha movimento nenhum");
});

// ------------------------------------------------------------------- regularização HISTÓRICA (contas já registradas e pagas)
const contaExistente = (n, lado, valor, x = {}) => n.registrarObrigacao(lado.c, obrigacao(lado.forn.id, { valorOriginalCentavos: valor, competencia: COMP, dataEmissao: "2026-10-01", vencimento: "2026-10-10", descricao: "Conta já lançada (sintética)", ...x })).then((r) => r.obrigacoes[0]);
const saldoBanco = async (n, lado) => (await n.consultarRegistros(lado.c, { tipo: "MOVIMENTACAO" })).filter((x) => x.contaId === lado.banco.id && x.situacao === "VALIDA")
  .reduce((s, x) => s + (x.sentido === "ENTRADA" ? x.valorCentavos : -x.valorCentavos), 0);

test("DC-16 histórico (aluguel): cobrança VINCULA as contas já registradas e pagas em dinheiro — nenhuma conta, movimento ou obrigação nova; IDs, pagamentos e DRE preservados", async () => {
  const m = await cenario();
  const caixa1 = await m.n.configurarContaFinanceira(L1(), { tipo: "CAIXA_FISICO", nome: "Caixa da loja 1" });
  const caixa2 = await m.n.configurarContaFinanceira(L2(), { tipo: "CAIXA_FISICO", nome: "Caixa da loja 2" });
  const o1 = await contaExistente(m.n, m.l1, 300010); const o2 = await contaExistente(m.n, m.l2, 100005);
  const p1 = await m.n.pagarContaAPagar(L1(), { obrigacaoId: o1.id, contaId: caixa1.id, dataEfetiva: "2026-10-10", valorCentavos: 300010 });
  const p2 = await m.n.pagarContaAPagar(L2(), { obrigacaoId: o2.id, contaId: caixa2.id, dataEfetiva: "2026-10-10", valorCentavos: 100005 });
  const antes = { r1: await resultado(m.n, L1()), r2: await resultado(m.n, L2()), ob1: await contar(m.n, L1(), "OBRIGACAO"), ob2: await contar(m.n, L2(), "OBRIGACAO"),
    mv1: await contar(m.n, L1(), "MOVIMENTACAO"), mv2: await contar(m.n, L2(), "MOVIMENTACAO"), v1: (await m.n.consultarRegistros(L1(), { tipo: "OBRIGACAO" })).find((x) => x.id === o1.id).versao };
  const rel = await m.n.configurarDespesaCompartilhada([L1(), L2()], regra());
  const cob = await m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 300010, { obrigacaoId: o1.id }], [P2, 100005, { obrigacaoId: o2.id }]], { valorIntegralCentavos: 400015 }));
  assert.equal(cob.repetido, false);
  assert.deepEqual([await contar(m.n, L1(), "OBRIGACAO"), await contar(m.n, L2(), "OBRIGACAO")], [antes.ob1, antes.ob2], "nenhuma conta nova");
  assert.deepEqual([await contar(m.n, L1(), "MOVIMENTACAO"), await contar(m.n, L2(), "MOVIMENTACAO")], [antes.mv1, antes.mv2], "nenhum movimento novo");
  assert.deepEqual([await resultado(m.n, L1()), await resultado(m.n, L2())], [antes.r1, antes.r2], "DREs intactas (as partes já estavam lá)");
  assert.equal((await m.n.consultarRegistros(L1(), { tipo: "OBRIGACAO" })).find((x) => x.id === o1.id).versao, antes.v1, "a conta não é reescrita");
  assert.equal((await m.n.consultarContasEntreEmpresas(L1())).itens.length, 0);
  const v1 = await m.n.consultarCobrancaCompartilhada(L1(), { obrigacaoId: o1.id });
  assert.deepEqual([v1.cobrancaId, v1.minhaParte.obrigacaoId, v1.minhaParte.situacaoConta, v1.pagamentos[0].movimentacaoId], [cob.cobrancaId, o1.id, "QUITADA", p1.movimentacao.id]);
  assert.equal((await m.n.consultarCobrancaCompartilhada(L2(), { obrigacaoId: o2.id })).pagamentos[0].movimentacaoId, p2.movimentacao.id);
  // valor real com arredondamento próprio (a regra daria 300011/100004): aceito, sem redividir
  assert.equal(v1.valorIntegralCentavos, 400015);
  // a mesma conta não entra em OUTRA cobrança (a despesa não se duplica)
  await assert.rejects(m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 300010, { obrigacaoId: o1.id }], [P2, 100005, { obrigacaoId: o2.id }]], { valorIntegralCentavos: 400015 })),
    (e) => e.codigo === CODIGO.CONFLITO_IDEMPOTENCIA && e.detalhes?.motivo === "CONTA_JA_LIGADA");
  // valor da conta diferente da parte: recusado (nada é redividido)
  const o3 = await contaExistente(m.n, m.l1, 300011);
  await assert.rejects(m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 300010, { obrigacaoId: o3.id }], [P2, 100005, contaNova(m.l2)]], { valorIntegralCentavos: 400015 })), (e) => e.codigo === CODIGO.ENTRADA_INVALIDA);
});

test("DC-17 histórico (água): contas existentes + pagamento MANUAL duplicado + antecipação já recebida → substituição atômica; saldo do sistema = extrato; DRE e despesa legítima preservadas; sem reembolso pendente", async () => {
  const m = await cenario();
  const o1 = await contaExistente(m.n, m.l1, 80040); const o2 = await contaExistente(m.n, m.l2, 20010);
  const antecip = (await doExtrato(m.n, m.l1, "ENTRADA", 20010, "2026-10-05")).movimentacao;
  await m.n.pagarContaAPagar(L2(), { obrigacaoId: o2.id, contaId: m.l2.banco.id, dataEfetiva: "2026-10-05", valorCentavos: 20010 }); // a TEF da loja 2 (parte dela, já paga)
  const manual = await m.n.pagarContaAPagar(L1(), { obrigacaoId: o1.id, contaId: m.l1.banco.id, dataEfetiva: "2026-10-12", valorCentavos: 80040 });
  const integral = (await doExtrato(m.n, m.l1, "SAIDA", 100050, "2026-10-12")).movimentacao;
  const extrato = 20010 - 100050; // o que o banco mostra na loja 1
  assert.equal(await saldoBanco(m.n, m.l1), extrato - 80040, "ANTES: o manual tira 800,40 que o banco não tirou");
  const r1 = await resultado(m.n, L1()); const r2 = await resultado(m.n, L2());
  const rel = await m.n.configurarDespesaCompartilhada([L1(), L2()], regra({ participantes: [{ ...P1, percentualBp: 8000 }, { ...P2, percentualBp: 2000 }], formaAcerto: "ANTECIPACAO" }));
  const cob = await m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 80040, { obrigacaoId: o1.id }], [P2, 20010, { obrigacaoId: o2.id }]], { valorIntegralCentavos: 100050, modalidade: "ANTECIPACAO" }));
  const c = await m.n.conciliarCobrancaCompartilhada(L1(), { cobrancaId: cob.cobrancaId, movimentacaoId: integral.id, substituirPagamentoManualId: manual.movimentacao.id,
    antecipacoes: [{ movimentacaoId: antecip.id, organizacaoId: ORG_A, unidadeId: UNI_A2 }], justificativa: "Integral pago pelo convênio; manual duplicava; parte da loja 2 antecipada" });
  assert.equal(await saldoBanco(m.n, m.l1), extrato, "DEPOIS: saldo do sistema = extrato");
  assert.deepEqual([await resultado(m.n, L1()), await resultado(m.n, L2())], [r1, r2], "DREs intactas: a despesa legítima continua");
  assert.equal(c.cobranca.minhaParte.obrigacaoId, o1.id, "mesma conta (ID preservado)");
  assert.equal(c.cobranca.minhaParte.saldoCentavos, 0);
  assert.deepEqual(c.cobranca.explicacao.pendencias, [], "antecipação cobre a parte da loja 2: nenhum reembolso pendente");
  assert.equal(c.cobranca.situacao, "CONCILIADA");
  assert.equal((await m.n.consultarContasEntreEmpresas(L1())).itens.length, 0);
  assert.equal((await m.n.consultarContasEntreEmpresas(L2())).itens.length, 0);
});

test("DC-18 histórico em competência HOMOLOGADA (ex.: FIT de outubro): vincular contas já lançadas é aceito e marcado como atualização posterior; DRE homologada intacta; conta NOVA ali é recusada", async () => {
  const m = await cenario();
  const o1 = await contaExistente(m.n, m.l1, 600030); const o2 = await contaExistente(m.n, m.l2, 200020);
  for (const c of [L1(), L2()]) {
    await prepararHomologacao(m.n, c, COMP);
    await m.n.alterarEstadoDaCompetencia(c, { competencia: COMP, novoEstado: "FECHAMENTO_HOMOLOGADO", metodologia: "Conferência sintética.", confirmar: true });
  }
  const antes = [await resultado(m.n, L1()), await resultado(m.n, L2())];
  const rel = await m.n.configurarDespesaCompartilhada([L1(), L2()], variavel({ formaAcerto: "ANTECIPACAO" }));
  // conta NOVA em competência homologada: recusada (lançaria na DRE fechada)
  await assert.rejects(m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 600030, contaNova(m.l1)], [P2, 200020, { obrigacaoId: o2.id }]],
    { valorIntegralCentavos: 816080, modalidade: "ANTECIPACAO", evidencias: [{ descricao: "Fatura sintética" }], justificativaDivergencia: "Diferença sem documento: fica pendente." })));
  const cob = await m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 600030, { obrigacaoId: o1.id }], [P2, 200020, { obrigacaoId: o2.id }]],
    { valorIntegralCentavos: 816080, modalidade: "ANTECIPACAO", evidencias: [{ descricao: "Fatura sintética" }], justificativaDivergencia: "Diferença sem documento: fica pendente." }));
  const v = await m.n.consultarCobrancaCompartilhada(L1(), { cobrancaId: cob.cobrancaId });
  assert.equal(v.residualCentavos, 16030, "residual fica pendente, explícito");
  assert.deepEqual([await resultado(m.n, L1()), await resultado(m.n, L2())], antes, "DREs homologadas intactas");
  const comp = await m.n.consultarCompetencia(L1(), { competencia: COMP });
  const hist = await m.n.consultarHistorico(L1(), { registroTipo: "COMPETENCIA", registroId: comp.id });
  assert.ok(hist.some((x) => x.evento === "ATUALIZACAO_POSTERIOR_AO_FECHAMENTO" && /despesa compartilhada/.test(x.depois.motivo)));
});

test("DC-19 CONCORRÊNCIA: duas conciliações ao mesmo tempo com a MESMA saída integral (cobranças diferentes) — só uma vence; nada duplicado", async () => {
  const m = await cenario();
  const rel = await m.n.configurarDespesaCompartilhada([L1(), L2()], variavel({ formaAcerto: "ANTECIPACAO" }));
  const nova = (chave) => m.n.registrarCobrancaCompartilhada([L1(), L2()], cobranca(rel.relacaoId, [[P1, 60000, contaNova(m.l1)], [P2, 40000, contaNova(m.l2)]],
    { valorIntegralCentavos: 100000, modalidade: "ANTECIPACAO", evidencias: [{ descricao: "Fatura sintética" }], chave }));
  const [a, b] = [await nova("conc-a"), await nova("conc-b")];
  const saida = (await doExtrato(m.n, m.l1, "SAIDA", 100000, "2026-10-12")).movimentacao;
  const r = await Promise.allSettled([a, b].map((c) => m.n.conciliarCobrancaCompartilhada(L1(), { cobrancaId: c.cobrancaId, movimentacaoId: saida.id, justificativa: "Concorrência sintética" })));
  assert.equal(r.filter((x) => x.status === "fulfilled").length, 1, "uma só vence");
  const liqs = (await m.n.consultarRegistros(L1(), { tipo: "LIQUIDACAO" })).filter((l) => l.movimentacaoId === saida.id && l.situacao !== "ESTORNADA");
  assert.equal(liqs.length, 1, "uma só baixa com a saída");
  const ligadas = (await m.n.consultarDespesasCompartilhadas(L1(), {})).cobrancas.filter((c) => c.movimentacaoIntegralId === saida.id || c.saidaIntegral?.movimentacaoId === saida.id || c.situacao !== "REGISTRADA");
  assert.equal(ligadas.length, 1, "a saída explica UMA cobrança");
});
