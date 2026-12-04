// doContexto: resposta (ou erro) que chega depois de trocar de empresa/unidade nunca chega a quem pediu.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { doContexto, ehRespostaDeOutroContexto, resetarEscopoDeContexto, invalidarGeracaoDeContexto } from "../src/contextoEscopo.js";

const adiada = () => { let ok, falha; const p = new Promise((a, b) => { ok = a; falha = b; }); return { p, ok, falha }; };

describe("doContexto", () => {
  test("sem troca, a resposta chega como veio", async () => {
    const ler = doContexto(async (x) => ({ eco: x }));
    assert.deepEqual(await ler(7), { eco: 7 });
  });

  test("troca de contexto com a requisição em voo: a resposta é descartada", async () => {
    const d = adiada(); const ler = doContexto(() => d.p);
    const pedido = ler();
    resetarEscopoDeContexto();
    d.ok({ empresa: "anterior" });
    await assert.rejects(pedido, (e) => ehRespostaDeOutroContexto(e));
  });

  test("erro de um contexto anterior também é descartado (não vira aviso na empresa nova)", async () => {
    const d = adiada(); const ler = doContexto(() => d.p);
    const pedido = ler();
    invalidarGeracaoDeContexto(); // instante em que a sessão troca de identidade, antes de montar a tela nova
    d.falha(new Error("404 Produto não encontrado nesta unidade."));
    await assert.rejects(pedido, (e) => ehRespostaDeOutroContexto(e));
  });

  test("erro do contexto atual continua chegando a quem pediu", async () => {
    const ler = doContexto(async () => { throw new Error("falha real"); });
    await assert.rejects(ler(), /falha real/);
  });

  test("trocas rápidas e seguidas: só a resposta pedida no contexto atual é aceita", async () => {
    const a = adiada(); const b = adiada(); const ler = doContexto((d) => d.p);
    const pa = ler(a); resetarEscopoDeContexto();
    const pb = ler(b); resetarEscopoDeContexto();
    const pc = ler({ p: Promise.resolve("atual") });
    b.ok("B"); a.ok("A"); // chegam fora de ordem, depois da última troca
    await assert.rejects(pa, ehRespostaDeOutroContexto);
    await assert.rejects(pb, ehRespostaDeOutroContexto);
    assert.equal(await pc, "atual");
  });
});
