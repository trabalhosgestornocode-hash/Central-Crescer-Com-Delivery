// 30/11 — PostgreSQL real: autorização individual (unicidade, reserva atômica, revogação, consumo).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { criarArmazenamentoPostgres } from "../../src/modules/mova-financeiro/infra/postgres.js";
import { criarBancoMova, descartarBancoMova } from "./helpers/banco.js";

const ORG = "eeeeeeee-0000-4000-8000-0000000000f1";
const ALFA = "eeeeeeee-0000-4000-8000-0000000000a1";
const criados = [];
after(async () => { for (const b of criados.splice(0)) await descartarBancoMova(b).catch(() => {}); });
const AUT = { organizacaoId: ORG, unidadeId: ALFA, entregador: "ent-sint", semanaInicio: "2026-11-23", notasSha256: ["a".repeat(64)], valorMaximoCentavos: 75000,
  autorizadaPor: "gestor-sint", justificativa: "Autorização expressa de teste", validaAte: "2026-12-01T00:00:00Z" };

test("PL1 uma vigente por obrigação; reserva atômica (só uma ganha); devolver; concluir uma vez; revogar", async () => {
  const banco = await criarBancoMova();
  criados.push(banco);
  const a = criarArmazenamentoPostgres({ pool: banco.pool }).autorizacoesLiberacao;
  const x = await a.criar(AUT);
  assert.equal(x.estado, "VIGENTE");
  assert.equal(await a.criar(AUT), null, "segunda autorização vigente para a mesma obrigação é recusada pelo banco");
  const [r1, r2] = await Promise.all([a.reservar(x.id), a.reservar(x.id)]);
  assert.deepEqual([r1, r2].sort(), [false, true]);
  await a.devolver(x.id);
  assert.equal((await a.obter(x.id)).estado, "VIGENTE");
  assert.equal(await a.reservar(x.id), true);
  assert.equal(await a.concluir(x.id, { ok: true }), true);
  assert.equal(await a.concluir(x.id, { ok: true }), false);
  assert.equal(await a.revogar(x.id, "gestor-sint"), false, "consumida não se revoga");
  assert.equal((await a.obter(x.id)).estado, "CONSUMIDA");
  const y = await a.criar({ ...AUT, semanaInicio: "2026-11-30" });
  assert.equal(await a.revogar(y.id, "gestor-sint"), true);
  assert.equal(await a.reservar(y.id), false, "revogada não reserva");
  assert.equal((await a.listar({ organizacaoId: ORG, unidadeId: ALFA })).length, 2);
});

test("PL2 fase LIBERANDO preservada; reserva presa é recuperada só se antiga; concluir grava o resultado", async () => {
  const banco = await criarBancoMova();
  criados.push(banco);
  const a = criarArmazenamentoPostgres({ pool: banco.pool }).autorizacoesLiberacao;
  const x = await a.criar(AUT);
  assert.equal(await a.registrarFase(x.id, "LIBERANDO"), false, "só registra fase com a autorização reservada");
  assert.equal(await a.reservar(x.id), true);
  assert.equal(await a.registrarFase(x.id, "LIBERANDO"), true);
  assert.equal((await a.obter(x.id)).resultado.fase, "LIBERANDO");
  assert.deepEqual(await a.recuperarPresas(new Date(Date.now() - 3600_000).toISOString()), [], "reserva recente não é tocada");
  assert.deepEqual(await a.recuperarPresas(new Date(Date.now() + 3600_000).toISOString()), [x.id]);
  const depois = await a.obter(x.id);
  assert.equal(depois.estado, "VIGENTE");
  assert.equal(depois.resultado.fase, "LIBERANDO", "a fase sobrevive à recuperação (a retomada reconcilia)");
  assert.equal(await a.reservar(x.id), true);
  assert.equal(await a.concluir(x.id, { ok: true }), true);
});
