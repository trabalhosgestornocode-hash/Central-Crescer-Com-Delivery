// 01/12/2026 — versão explícita do WhatsApp Web (o WhatsApp recusou a embutida no Baileys 6.7.24 com 405).
import { test } from "node:test";
import assert from "node:assert/strict";
import { WA_VERSAO_PADRAO, lerWaVersao, comVersaoWa } from "../src/waVersao.js";

test("ausente ou vazia usa o padrão do código", () => {
  assert.deepEqual(lerWaVersao(undefined), [...WA_VERSAO_PADRAO]);
  assert.deepEqual(lerWaVersao("   "), [...WA_VERSAO_PADRAO]);
});

test("aceita pontos ou vírgulas", () => {
  assert.deepEqual(lerWaVersao("2.3000.1056491763"), [2, 3000, 1056491763]);
  assert.deepEqual(lerWaVersao(" 2,3000,1999999999 "), [2, 3000, 1999999999]);
});

test("formato errado vira null (o boot recusa)", () => {
  for (const ruim of ["2.3000", "v2.3000.1", "2.3000.abc", "0.3000.1", "2.3000.1.4", "-2.3000.1"]) {
    assert.equal(lerWaVersao(ruim), null, ruim);
  }
});

test("o socket recebe sempre a versão configurada, mesmo se as opções trouxerem outra", () => {
  let recebido = null;
  const fabrica = comVersaoWa((opts) => { recebido = opts; return { ok: true }; }, [2, 3000, 42]);
  assert.deepEqual(fabrica({ auth: "a", version: [2, 2413, 1] }), { ok: true });
  assert.deepEqual(recebido, { auth: "a", version: [2, 3000, 42] });
});

test("validarConfig recusa WHATSAPP_WA_VERSAO inválida com o nome da env", async () => {
  const env = { WHATSAPP_GATEWAY_SECRET: "s".repeat(32), WHATSAPP_AUTH_ENCRYPTION_KEY: "k".repeat(32), WHATSAPP_BACKEND_URL: "http://backend.invalido", WHATSAPP_WA_VERSAO: "abc" };
  const antes = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  try {
    Object.assign(process.env, env);
    const mod = await import(`../src/config.js?wa=${Date.now()}`);
    assert.throws(() => mod.validarConfig(), /WHATSAPP_WA_VERSAO/);
  } finally {
    for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});
