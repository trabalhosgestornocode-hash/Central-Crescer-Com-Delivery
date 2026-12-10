// 10/12/2026 — origem provável do crédito (puro, sintético): nunca comprova, sempre diz o documento que falta.
import { test } from "node:test";
import assert from "node:assert/strict";
import { origemDoCredito } from "../../src/modules/financeiro-v2/dominio/origemCredito.js";

test("OC-1 classificação por texto, sempre não comprovada, com o documento que falta", () => {
  const casos = [
    ["CRED ABCD DOM  ARRANJO DEBITO ( Doc.: 123 )", "LIQUIDACAO_CARTAO"], ["CRED ABCD DOM ANTECIPACAO", "ANTECIPACAO_CARTAO"],
    ["CREDITO RECEBIMENTO DE PIX ( Doc.: PIX / 99FOOD ENTREGAS LTDA )", "99FOOD"], ["CREDITO RECEBIMENTO DE PIX ( Doc.: PIX / IFOOD PAGO )", "IFOOD_PAGO"],
    ["CREDITO RECEBIMENTO DE PIX ( Doc.: PIX / SUBWAY SACI LTDA )", "GRUPO"], ["CREDITO RECEBIMENTO DE PIX ( Doc.: PIX / FULANO DE TAL )", "PIX_SEM_ORIGEM"],
    ["RECEBIMENTO DE TED D FULANO", "TRANSFERENCIA"], ["CREDITO RECEBIMENTO DE DEVOLUCAO", "DEVOLUCAO"], ["ALGO SEM PADRAO", "DESCONHECIDA"],
  ];
  for (const [h, esperado] of casos) {
    const o = origemDoCredito(h);
    assert.equal(o.codigo, esperado, h);
    assert.equal(o.comprovada, false);
    assert.ok(o.documentoNecessario.length > 10);
  }
  assert.equal(origemDoCredito("CRED X ANTECIPACAO").naoEFaturamento, true);
  assert.equal(origemDoCredito("CREDITO RECEBIMENTO DE PIX / FULANO").naoEFaturamento, false);
});
