// 10/12 — UNIDADE NOVA SEM CONTA BANCÁRIA AINDA (dados SINTÉTICOS; caso da terceira loja). Enquanto a conta do banco não é cadastrada:
// contas a pagar ABERTAS podem ser registradas normalmente; nenhuma movimentação bancária pode ser criada numa conta inexistente nem
// numa conta de OUTRA unidade; o fundo fixo de caixa vale só a partir da vigência da implantação (nada retroage, nada é presumido).
import { test } from "node:test";
import assert from "node:assert/strict";
import { CODIGO } from "../../src/modules/financeiro-v2/index.js";
import { fundoFixoNaData } from "../../src/modules/financeiro-v2/aplicacao/movimentosDeCaixa.js";
import { ORG_A, UNI_A, ORG_B, UNI_B, ctx, montar, obrigacao, saida } from "./helpers/cenario.js";

const NOVA = () => ctx(ORG_A, UNI_A);
const OUTRA = () => ctx(ORG_B, UNI_B);

test("SC-1 sem conta bancária: conta a pagar aberta é registrada; saída em conta inexistente ou de outra unidade é recusada", async () => {
  const { nucleo: n } = montar();
  const forn = await n.registrarContraparte(NOVA(), { tipo: "FORNECEDOR", nome: "Fornecedor Sintético" });
  const ob = (await n.registrarObrigacao(NOVA(), obrigacao(forn.id, { valorOriginalCentavos: 77700 }))).obrigacoes[0];
  assert.equal(ob.situacao, "ABERTA");
  assert.equal((await n.consultarRegistros(NOVA(), { tipo: "CONTA" })).length, 0, "nenhuma conta inventada");
  await assert.rejects(n.registrarMovimentacao(NOVA(), saida("dddddddd-0000-4000-8000-00000000abcd", 77700)), (e) => [CODIGO.NAO_ENCONTRADO, CODIGO.ENTRADA_INVALIDA, CODIGO.OPERACAO_INVALIDA].includes(e.codigo));
  const bancoDaOutra = await n.configurarContaFinanceira(OUTRA(), { tipo: "BANCARIA", nome: "Banco da outra loja", instituicao: "Banco Teste" });
  await assert.rejects(n.registrarMovimentacao(NOVA(), saida(bancoDaOutra.id, 77700)), "a conta de outra unidade nunca substitui a conta que falta");
  assert.equal((await n.consultarRegistros(NOVA(), { tipo: "MOVIMENTACAO" })).length, 0);
  assert.equal((await n.consultarRegistros(NOVA(), { tipo: "OBRIGACAO" }))[0].saldoCentavos, 77700, "a conta segue em aberto até haver conta pagadora");
});

test("SC-2 fundo fixo de R$ 300 a partir da implantação, sem valor anterior: antes da vigência é nulo (nada presumido nem copiado de outra loja)", async () => {
  const { nucleo: n } = montar({ relogio: () => new Date("2026-12-15T15:00:00.000Z") });
  await n.configurarUnidade(NOVA(), { nomeExibicao: "Loja sintética nova", justificativa: "Cadastro (teste)." });
  await n.configurarUnidade(OUTRA(), { nomeExibicao: "Loja sintética antiga", fundoFixoCaixaCentavos: 10600, justificativa: "Legado da outra loja (teste)." });
  await n.definirFundoFixo(NOVA(), { valorCentavos: 30000, vigenteDesde: "2026-12-15", justificativa: "Decisão da gestão: R$ 300 a partir da implantação (teste)." });
  const cfg = (await n.consultarConfiguracoes(NOVA())).unidade;
  assert.deepEqual(cfg.fundoFixo.vigente, { valorCentavos: 30000, desde: "2026-12-15", origem: "UNIDADE" });
  const bruto = { fundoFixoCaixaCentavos: null, fundosFixos: [{ caixa: null, valorCentavos: 30000, vigenteDesde: "2026-12-15" }] };
  assert.equal(fundoFixoNaData(bruto, "2026-12-14"), null, "antes da implantação: sem fundo (nenhum fechamento retroativo)");
  assert.equal(fundoFixoNaData(bruto, "2026-12-15"), 30000);
  assert.equal((await n.consultarConfiguracoes(OUTRA())).unidade.fundoFixo.vigente.valorCentavos, 10600, "a outra loja continua com o seu");
});
