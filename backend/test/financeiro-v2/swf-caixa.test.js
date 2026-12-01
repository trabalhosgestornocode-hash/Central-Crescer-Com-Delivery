// Dinheiro do caixa no SWF (30/11/2026): fundo fixo configurado, dinheiro do relatório 03, sangrias importadas e a LIMITAÇÃO declarada.
// O sistema não monta saldo (o SWF não traz reforços nem contagem) e ausência nunca vira zero. Dados 100% SINTÉTICOS (cenário da demonstração).
import { test } from "node:test";
import assert from "node:assert/strict";
import cenarioSwf from "../../scripts/fv2/cenarioSwf.mjs";
import { ctx, montar, ORG_A, UNI_A2 } from "./helpers/cenario.js";

const AGORA = new Date("2026-11-28T15:00:00.000Z");
const preparar = async () => {
  const { nucleo } = montar({ relogio: () => AGORA });
  await nucleo.configurarUnidade(ctx(ORG_A, UNI_A2), { nomeExibicao: "Unidade sintética", justificativa: "Preparação do teste sintético." });
  await cenarioSwf({ nucleo, contexto: (unidadeId) => ctx(ORG_A, unidadeId), unidades: [{ id: "x" }, { id: UNI_A2 }] });
  return { nucleo, c: ctx(ORG_A, UNI_A2) };
};

test("caixa do SWF: fundo fixo, dinheiro do 03 (por forma, não 'OUTRA'), sangrias com cobertura; sem saldo inventado", async () => {
  const { nucleo, c } = await preparar();
  const r = await nucleo.consultarConferenciaSwf(c, { mes: "2026-11" });
  const k = r.caixa;
  assert.equal(k.fundoFixoCentavos, 10600, "R$ 106,00 configurado na unidade");
  assert.ok(k.dinheiroRecebidoCentavos > 0, "a forma DINHEIRO do relatório 03 é reconhecida (não cai em 'OUTRA')");
  assert.equal(k.sangrias.registros, 5);
  assert.equal(k.sangrias.totalCentavos, 36550);
  assert.deepEqual(k.sangrias.diasComSangria, ["2026-11-02", "2026-11-03"], "cobertura das sangrias: só 2 dias; os demais não viram 'sem retirada'");
  assert.equal(k.reforcos.disponivel, false);
  assert.equal(k.saldoEstimadoCentavos, null, "sem reforços e sem contagem: nenhum saldo é calculado");
  assert.match(k.limitacao, /não calcula o dinheiro que deveria estar no caixa/);
  const formas = r.periodos.flatMap((p) => Object.keys(p.formas.porForma));
  assert.ok(formas.includes("RECEBIDO_PELA_LOJA|DINHEIRO") && formas.includes("RECEBIDO_PELA_LOJA|DEBITO"));
});

test("caixa do SWF: sem relatório importado não há bloco (nada de zero)", async () => {
  const { nucleo } = montar({ relogio: () => AGORA });
  const r = await nucleo.consultarConferenciaSwf(ctx(ORG_A, UNI_A2), { mes: "2026-11" });
  assert.equal(r.caixa, null);
});
