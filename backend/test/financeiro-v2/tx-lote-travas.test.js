// Transação em lote: travas pedidas dentro de uma operação isolada que falha (ROLLBACK TO SAVEPOINT as libera no banco) não podem
// continuar "tomadas" no registro local — a operação seguinte as pede de novo. Base falsa; dados 100% sintéticos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { criarTxEmLote } from "../../src/modules/financeiro-v2/infra/postgres/txEmLote.js";

const ESCOPO = { organizacaoId: "00000000-0000-4000-8000-000000000001", unidadeId: "00000000-0000-4000-8000-000000000002" };
function baseFalsa() {
  const chamadas = [];
  return {
    chamadas,
    travar: async (_e, recurso, modo) => { chamadas.push(`travar ${recurso} ${modo}`); },
    abrirPontoDeRetorno: async () => {}, voltarAoPontoDeRetorno: async () => {}, liberarPontoDeRetorno: async () => {},
    inserirVarios: async () => {}, atualizarVarios: async () => {}, anexarHistoricos: async () => {},
  };
}

test("trava pedida dentro de uma operação que FALHA é pedida de novo depois do desfazer", async () => {
  const base = baseFalsa();
  const tx = criarTxEmLote(base);
  await tx.travar(ESCOPO, "antes", "EXCLUSIVA");
  const marca = await tx.marca();
  await tx.travar(ESCOPO, "dentro", "EXCLUSIVA");
  await tx.desfazerAte(marca); // a operação falhou: o banco liberou "dentro"
  await tx.travar(ESCOPO, "dentro", "EXCLUSIVA");
  await tx.travar(ESCOPO, "antes", "EXCLUSIVA");
  assert.deepEqual(base.chamadas, ["travar antes EXCLUSIVA", "travar dentro EXCLUSIVA", "travar dentro EXCLUSIVA"], "'dentro' volta ao banco; 'antes' (tomada antes da marca) não");
});

test("trava pedida dentro de uma operação que DÁ CERTO continua tomada (não volta ao banco)", async () => {
  const base = baseFalsa();
  const tx = criarTxEmLote(base);
  const marca = await tx.marca();
  await tx.travar(ESCOPO, "dentro", "EXCLUSIVA");
  await tx.liberarMarca(marca);
  await tx.travar(ESCOPO, "dentro", "EXCLUSIVA");
  assert.deepEqual(base.chamadas, ["travar dentro EXCLUSIVA"]);
});
