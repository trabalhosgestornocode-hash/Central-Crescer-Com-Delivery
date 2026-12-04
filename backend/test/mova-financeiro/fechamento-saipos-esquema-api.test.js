// Regressão (03/12/2026): o esquema da leitura do fechamento SAIPOS era RECUSADO pela API de saída estruturada (400 em toda
// imagem) — maxItems/minimum/maximum não são aceitos e há limite de 16 campos anuláveis. Os testes simulados não pegavam.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ESQUEMA_FECHAMENTO_SAIPOS, leituraDaIa } from "../../src/modules/mova-financeiro/ia/fechamentoSaipos.js";

const nos = (o, f) => { f(o); for (const v of Object.values(o ?? {})) if (v && typeof v === "object") nos(v, f); };

test("ESQ-1 esquema sem palavras não aceitas pela saída estruturada", () => {
  const proibidas = ["maxItems", "minItems", "minimum", "maximum", "maxLength", "minLength", "pattern"];
  nos(ESQUEMA_FECHAMENTO_SAIPOS, (n) => { for (const p of proibidas) assert.ok(!(n && typeof n === "object" && !Array.isArray(n) && p in n && typeof n[p] !== "object"), `esquema usa ${p}`); });
});

test("ESQ-2 no máximo 16 campos com tipo união (anuláveis)", () => {
  let unioes = 0; nos(ESQUEMA_FECHAMENTO_SAIPOS, (n) => { if (n && Array.isArray(n.type)) unioes++; if (n?.anyOf) unioes++; });
  assert.ok(unioes <= 16, `${unioes} campos com união`);
});

test("ESQ-3 \"\" (não visível) vira null e o campo nunca vira número; confiança limitada a 0..100", () => {
  const r = leituraDaIa({ ehFechamentoSaipos: true, legivel: true, cabecalho: { idFrenteCaixa: "123", data: "23/11/2026", horaAbertura: "11:00", horaFechamento: "", observacaoAbertura: "", observacaoFechamento: "" },
    dinheiro: { abertura: "106,00", vendas: "", sangrias: "-25,00", reforcos: "", transferencias: "", esperado: "", contado: "", diferenca: "" },
    modalidades: [{ nome: "Pix", esperado: "10,00", informado: "" }], totais: { esperado: "", informado: "", diferenca: "" }, fechamentoConfirmado: false, camposIlegiveis: [], confianca: { geral: 250 } },
    { mensagemId: "m", hashImagem: "h", recebidoEm: "2026-11-23T23:00:00.000Z", empresa: "E" });
  assert.equal(r.leitura.cabecalho.horaFechamento, null);
  assert.equal(r.leitura.dinheiro.vendasCentavos, null);
  assert.equal(r.leitura.dinheiro.sangriasCentavos, 2500);
  assert.equal(r.leitura.modalidades[0].informadoCentavos, null);
  assert.equal(r.leitura.totais, undefined);
  assert.deepEqual(r.ilegiveis, []);
  assert.equal(r.leitura.confianca["dinheiro.aberturaCentavos"], 100);
});
