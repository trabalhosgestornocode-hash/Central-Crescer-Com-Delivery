// 10/12/2026 — Chaves da Central 2.0: desligada por padrão, restrita por usuário, experimental à parte. Sem banco (núcleo simulado).
import { test } from "node:test";
import assert from "node:assert/strict";
import { recursosDaCentral } from "../../src/modules/fv2-integracao/recursosConciliacao.js";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";
import { CONSULTAS } from "../../src/modules/fv2-integracao/consultas.js";

const U1 = "63d66676-f042-4197-9b51-076f5145c1b9", U2 = "11111111-1111-4111-8111-111111111111";
test("CBI-FLAG padrão: tudo desligado; ligada sem lista = ninguém; lista restringe; '*' libera; experimental só com o recurso", () => {
  assert.deepEqual({ ...recursosDaCentral(U1, {}) }, { inteligente: false, escritas: false, experimental: false });
  assert.equal(recursosDaCentral(U1, { FV2_CONCILIACAO_INTELIGENTE: "1" }).inteligente, false, "sem lista, ninguém");
  const env = { FV2_CONCILIACAO_INTELIGENTE: "1", FV2_CONCILIACAO_INTELIGENTE_USUARIOS: U1 };
  assert.equal(recursosDaCentral(U1, env).inteligente, true);
  assert.equal(recursosDaCentral(U2, env).inteligente, false, "outro usuário continua sem o recurso");
  assert.equal(recursosDaCentral(U2, { ...env, FV2_CONCILIACAO_INTELIGENTE_USUARIOS: "*" }).inteligente, true);
  assert.equal(recursosDaCentral(U1, { ...env, FV2_CONCILIACAO_EXPERIMENTAL: "1" }).experimental, true);
  assert.equal(recursosDaCentral(U1, env).escritas, false, "leitura liberada não libera escrita");
  assert.equal(recursosDaCentral(U1, { ...env, FV2_CONCILIACAO_ESCRITAS: "1" }).escritas, true);
  assert.equal(recursosDaCentral(U2, { ...env, FV2_CONCILIACAO_ESCRITAS: "1" }).escritas, false);
  assert.equal(recursosDaCentral(U1, { FV2_CONCILIACAO_ESCRITAS: "1" }).escritas, false, "escrita sozinha não liga nada");
  assert.equal(recursosDaCentral(U1, { FV2_CONCILIACAO_EXPERIMENTAL: "1" }).experimental, false, "experimental sozinho não liga nada");
  assert.equal(recursosDaCentral(undefined, { ...env, FV2_CONCILIACAO_INTELIGENTE_USUARIOS: "*" }).inteligente, true);
});
test("CBI-FLAG desligada: escritas novas recusadas e consultas sem o conteúdo novo; ligada para o usuário: passam", async () => {
  const guardado = { a: process.env.FV2_CONCILIACAO_INTELIGENTE, b: process.env.FV2_CONCILIACAO_INTELIGENTE_USUARIOS };
  try {
    delete process.env.FV2_CONCILIACAO_INTELIGENTE; delete process.env.FV2_CONCILIACAO_INTELIGENTE_USUARIOS;
    const n = { rejeitarSugestaoDaLinha: async () => ({ ok: 1 }), desfazerRejeicaoDeSugestao: async () => ({ ok: 1 }), confirmarTransferenciaDaLinha: async () => ({ ok: 1 }),
      detalharLinhaDoExtrato: async () => ({ linha: {}, inteligencia: { x: 1 } }), consultarConciliacaoBancaria: async () => ({ linhas: [], creditos: { x: 1 } }), consultarSugestoesRejeitadas: async () => ({}) };
    const c = { usuarioId: U1 };
    for (const rota of ["rejeitar-sugestao", "desfazer-rejeicao", "confirmar-transferencia"]) await assert.rejects(async () => ESCRITAS[`/conciliacao-bancaria/${rota}`].fazer(n, c, { proposta: U2, candidato: U2, rejeicao: U2, candidatoTipo: "PAGAMENTO", etapa: "BANCARIA" }), /não está liberada/);
    await assert.rejects(async () => CONSULTAS["/conciliacao-bancaria/rejeicoes"](n, c, { id: U2 }), /não está liberada/);
    const linha = await CONSULTAS["/conciliacao-bancaria/linha"](n, c, { id: U2 }); assert.equal(linha.inteligencia, null); assert.equal(linha.recursos.inteligente, false);
    assert.equal((await CONSULTAS["/conciliacao-bancaria"](n, c, {})).creditos, null);
    process.env.FV2_CONCILIACAO_INTELIGENTE = "1"; process.env.FV2_CONCILIACAO_INTELIGENTE_USUARIOS = U1;
    assert.ok((await CONSULTAS["/conciliacao-bancaria/linha"](n, c, { id: U2 })).inteligencia);
    for (const rota of ["rejeitar-sugestao", "desfazer-rejeicao", "confirmar-transferencia"]) await assert.rejects(async () => ESCRITAS[`/conciliacao-bancaria/${rota}`].fazer(n, c, { proposta: U2, candidato: U2, rejeicao: U2, candidatoTipo: "PAGAMENTO", etapa: "BANCARIA" }), /desligadas \(fase somente leitura\)/);
    process.env.FV2_CONCILIACAO_ESCRITAS = "1";
    assert.deepEqual(await ESCRITAS["/conciliacao-bancaria/rejeitar-sugestao"].fazer(n, c, { proposta: U2, candidato: U2, candidatoTipo: "PAGAMENTO" }), { ok: 1 });
    await assert.rejects(async () => ESCRITAS["/conciliacao-bancaria/rejeitar-sugestao"].fazer(n, { usuarioId: U2 }, { proposta: U2, candidato: U2, candidatoTipo: "PAGAMENTO" }), /não está liberada/);
  } finally { for (const [k, v] of [["FV2_CONCILIACAO_INTELIGENTE", guardado.a], ["FV2_CONCILIACAO_INTELIGENTE_USUARIOS", guardado.b], ["FV2_CONCILIACAO_ESCRITAS", undefined]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
});
