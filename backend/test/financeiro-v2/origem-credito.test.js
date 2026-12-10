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

import { resumirCreditos } from "../../src/modules/financeiro-v2/aplicacao/conciliacaoBancaria.js";
test("CBI-CRED créditos por situação: reconcilia o universo e separa recebível localizado, não cadastrado, antecipação, conta própria e sem origem", () => {
  const L = (historico, o = {}) => ({ sentido: "ENTRADA", valorCentavos: 1000, situacao: "PENDENTE_REGISTRO", candidatos: [], historico, ...o });
  const r = resumirCreditos([
    L("CRED ANTECIPACAO CARTAO"), L("CRED 99FOOD LTDA"), L("RECEBIMENTO DE PIX ( Doc.: X )"), L("RECEBIMENTO DE TED SUBWAY SACI"),
    L("CRED LIQUIDACAO DEBITO ELO"), L("CRED IFOOD", { candidatos: [{}], situacao: "PENDENTE_VINCULO" }), L("CRED IFOOD", { situacao: "CONCILIADA" }),
    { ...L("DEBITO PIX"), sentido: "SAIDA" },
  ]);
  const q = Object.fromEntries(r.categorias.map((g) => [g.codigo, g.quantidade]));
  assert.deepEqual(q, { RECEBIVEL_LOCALIZADO: 2, ANTECIPACAO: 1, RECEBIVEL_NAO_CADASTRADO: 2, SEM_ORIGEM: 1, CONTA_PROPRIA: 1 });
  assert.deepEqual(r.universo, { creditos: 7, conciliados: 1, pendentes: 6, pendentesComCandidato: 1, pendentesSemCandidato: 5, pendentesSemCandidatoQuePedemRecebivel: 3 });
});
