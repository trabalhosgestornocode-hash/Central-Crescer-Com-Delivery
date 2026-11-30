// 30/11 — PostgreSQL real: a nota substituída deixa de ser vigente (atômico, idempotente, histórico preservado).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { criarArmazenamentoPostgres } from "../../src/modules/mova-financeiro/infra/postgres.js";
import { criarBancoMova, descartarBancoMova } from "./helpers/banco.js";

const ORG = "eeeeeeee-0000-4000-8000-0000000000f1";
const ALFA = "eeeeeeee-0000-4000-8000-0000000000a1";
const criados = [];
after(async () => { for (const b of criados.splice(0)) await descartarBancoMova(b).catch(() => {}); });

test("PS1 substituir: só vale para nota ANEXADA, uma vez; a antiga fica RECUSADA/SUBSTITUIDA_POR e a nova segue ANEXADA", async () => {
  const banco = await criarBancoMova();
  criados.push(banco);
  const a = criarArmazenamentoPostgres({ pool: banco.pool });
  const reg = (sha) => a.notasEntregador.registrar({ organizacaoId: ORG, unidadeId: ALFA, entregador: "ent-sint", semanaInicio: "2026-11-23", sha256: sha.repeat(64), eventoId: `ev-${sha}` });
  const { nota: antiga } = await reg("1");
  await a.notasEntregador.concluir(antiga.id, { estado: "ANEXADA", situacaoDocumental: "NF_APROVADA" });
  const { nota: nova } = await reg("2");
  await a.notasEntregador.concluir(nova.id, { estado: "ANEXADA", situacaoDocumental: "NF_RECEBIDA" });
  assert.equal(await a.notasEntregador.substituir(antiga.id, nova.id), true);
  assert.equal(await a.notasEntregador.substituir(antiga.id, nova.id), false, "idempotente: a segunda chamada não altera nada");
  const lista = await a.notasEntregador.listar({ organizacaoId: ORG, unidadeId: ALFA });
  const porId = (id) => lista.find((n) => n.id === id);
  assert.equal(porId(antiga.id).estado, "RECUSADA");
  assert.equal(porId(antiga.id).motivo, `SUBSTITUIDA_POR:${nova.id}`);
  assert.equal(porId(nova.id).estado, "ANEXADA");
  assert.equal(await a.notasEntregador.substituir(nova.id, antiga.id) , true, "a vigente pode ser substituída por outra no futuro");
});
