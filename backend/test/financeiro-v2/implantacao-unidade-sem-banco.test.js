// 10/12 — ENSAIO DE IMPLANTAÇÃO de uma unidade de SHOPPING ainda sem conta bancária (perfil da North; dados SINTÉTICOS).
// Confere a ordem do pacote: configuração da unidade → categorias do shopping → fundo fixo com vigência (nunca retroativo) →
// contas a pagar funcionam sem banco; só o que depende de conta (baixa bancária) é recusado até a conta existir.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ORG_A, UNI_A, ctx, montar, obrigacao } from "./helpers/cenario.js";
import { fundoFixoNaData } from "../../src/modules/financeiro-v2/aplicacao/movimentosDeCaixa.js";

test("IMPL-1 unidade sem banco: categorias do shopping, fundo fixo de R$ 300,00 desde a implantação e contas a pagar sem depender de conta", { timeout: 120000 }, async () => {
  const { nucleo: n } = montar({ relogio: () => new Date("2026-12-20T15:00:00.000Z") });
  const c = ctx(ORG_A, UNI_A);
  await n.configurarUnidade(c, { nomeExibicao: "Loja Sintética de Shopping", justificativa: "Implantação sintética" });
  const contas = (await n.consultarRegistros(c, { tipo: "CONTA" })).filter((x) => x.tipo === "BANCARIA");
  assert.equal(contas.length, 0, "ensaio parte de uma unidade sem conta bancária");
  // categorias próprias de loja em shopping, ao lado das que o plano já traz (aluguel, energia)
  const cats = await n.consultarRegistros(c, { tipo: "CATEGORIA" });
  const aluguel = cats.find((x) => x.codigo === "ALUGUEL");
  const pai = cats.find((x) => x.id === aluguel?.paiId)?.codigo;
  assert.ok(pai, "as categorias do shopping ficam no mesmo grupo do aluguel");
  for (const [codigo, nome] of [["CONDOMINIO_SHOPPING", "Condomínio do shopping"], ["FUNDO_PROMOCAO_SHOPPING", "Fundo de promoção do shopping"], ["ALUGUEL_PERCENTUAL_SHOPPING", "Aluguel percentual do shopping"]]) {
    await n.registrarCategoria(c, { codigo, nome, paiCodigo: pai });
  }
  const depois = await n.consultarRegistros(c, { tipo: "CATEGORIA" });
  assert.ok(["CONDOMINIO_SHOPPING", "FUNDO_PROMOCAO_SHOPPING", "ALUGUEL_PERCENTUAL_SHOPPING"].every((k) => depois.some((x) => x.codigo === k)));
  // fundo fixo com vigência a partir da implantação: antes dela, NÃO existe fundo (nunca se presume para trás)
  await n.definirFundoFixo(c, { valorCentavos: 30000, vigenteDesde: "2026-12-15", justificativa: "Fundo fixo sintético definido na implantação" });
  const cfg = (await n.consultarRegistros(c, { tipo: "CONFIGURACAO_UNIDADE" }))[0];
  assert.equal(fundoFixoNaData(cfg, "2026-12-14"), null, "antes da vigência não há fundo");
  assert.equal(fundoFixoNaData(cfg, "2026-12-15"), 30000);
  assert.equal(fundoFixoNaData(cfg, "2026-12-31"), 30000);
  // conta a pagar sem banco: registra normalmente
  const f = await n.registrarContraparte(c, { tipo: "FORNECEDOR", nome: "Administradora Sintética de Shopping" });
  const ob = (await n.registrarObrigacao(c, obrigacao(f.id, { valorOriginalCentavos: 120000, categoria: "CONDOMINIO_SHOPPING", competencia: "2026-12", dataEmissao: "2026-12-01", vencimento: "2026-12-28" }))).obrigacoes[0];
  assert.equal(ob.saldoCentavos, 120000);
  // o que depende da conta bancária é recusado (e nada muda)
  await assert.rejects(n.pagarContaAPagar(c, { obrigacaoId: ob.id, contaId: "00000000-0000-4000-8000-0000000000ff", dataEfetiva: "2026-12-20", valorCentavos: 120000 }));
  const cp = await n.consultarContasAPagar(c, {});
  assert.equal(cp.itens.find((x) => x.id === ob.id).saldoCentavos, 120000, "sem conta, a conta a pagar continua em aberto");
});
