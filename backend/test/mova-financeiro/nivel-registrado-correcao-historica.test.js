// MOVA 3.0 — prévia/aplicação/reversão da correção dos registros históricos de nível (banco isolado, dados sintéticos; nada de produção).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { criarBancoMova, descartarBancoMova, motivoParaPularMova } from "./helpers/banco.js";

const PASTA = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "database", "mova-financeiro", "correcoes");
const sql = (f) => readFileSync(join(PASTA, f), "utf8");
const [PREVIA, APLICAR, REVERTER] = ["PREVIA", "APLICAR", "REVERTER"].map((x) => sql(`0001_nivel_registrado_${x}.sql`));
const pular = motivoParaPularMova();
const ORG = "aaaaaaaa-0000-4000-8000-000000000001", UNI = "aaaaaaaa-0000-4000-8000-000000000002", EXE = "eeeeeeee-0000-4000-8000-0000000000c2";
let b, n = 0;
before(async () => { if (!pular) b = await criarBancoMova(); });
after(async () => { if (b) await descartarBancoMova(b).catch(() => {}); });

/** operação sintética: gravada como `gravado`, com decisão `decidido` na proposta. */
async function operacao(pool, gravado, decidido) {
  const k = ++n, ev = `ev-hist-${k}`, prop = randomUUID();
  await pool.query(`insert into mova.evento (evento_id, grupo_jid, mensagem_id, provedor, tipo, recebido_em) values ($1,'g@g.us',$1,'TESTE','TEXTO',now())`, [ev]);
  await pool.query(`insert into mova.proposta (id, organizacao_id, unidade_id, chave_idempotencia, tipo, estado, valor_centavos, evento_id, dados) values ($1,$2,$3,$4,'NOVA_OBRIGACAO','APLICADA',1000,$5,$6)`,
    [prop, ORG, UNI, `ch-${k}`, ev, JSON.stringify({ autonomia: { nivel: decidido } })]);
  const o = await pool.query(`insert into mova.operacao_executada (chave, proposta_id, organizacao_id, unidade_id, operacao, nivel, estado, valor_centavos, executada_por)
    values ($1,$2,$3,$4,'CONTA_A_PAGAR',$5,'EXECUTADA',1000,$6) returning id`, [`op-${k}`, prop, ORG, UNI, gravado, EXE]);
  return o.rows[0].id;
}
const efetivo = async (pool) => (await pool.query(PREVIA)).rows.map((r) => [r.operacao_executada_id, r.nivel_efetivo_nos_indicadores, r.ja_corrigida]);
const original = async (pool) => JSON.stringify((await pool.query("select id, nivel, estado, resultado from mova.operacao_executada order by id")).rows);

test("HIST-1 prévia só lista candidatas (AUTOMATICO gravado × COM_CONFIRMACAO decidido) e não escreve nada", { skip: pular }, async () => {
  const { pool } = b;
  const a = await operacao(pool, "APLICAR_AUTOMATICO", "APLICAR_COM_CONFIRMACAO");
  await operacao(pool, "APLICAR_AUTOMATICO", "APLICAR_AUTOMATICO");          // automática de verdade: fora
  await operacao(pool, "APLICAR_COM_CONFIRMACAO", "APLICAR_COM_CONFIRMACAO"); // já correta: fora
  const antes = await pool.query("select count(*)::int n from mova.auditoria");
  const linhas = (await pool.query(PREVIA)).rows;
  assert.deepEqual(linhas.map((r) => r.operacao_executada_id), [a]);
  assert.deepEqual([linhas[0].nivel_gravado, linhas[0].nivel_decidido, linhas[0].ja_corrigida, linhas[0].nivel_efetivo_nos_indicadores], ["APLICAR_AUTOMATICO", "APLICAR_COM_CONFIRMACAO", false, "APLICAR_AUTOMATICO"]);
  assert.equal((await pool.query("select count(*)::int n from mova.auditoria")).rows[0].n, antes.rows[0].n, "a prévia não escreve");
});

test("HIST-2 aplicar: idempotente, registro original intacto, só acrescenta na trilha e os indicadores passam a ler o nível decidido", { skip: pular }, async () => {
  const { pool } = b;
  const snapshot = await original(pool);
  const r1 = await pool.query(APLICAR, ["responsavel-teste"]);
  const aplicadas = r1.rowCount;
  assert.ok(aplicadas >= 1);
  assert.equal((await pool.query(APLICAR, ["responsavel-teste"])).rowCount, 0, "segunda execução não duplica");
  assert.equal(await original(pool), snapshot, "operacao_executada não é alterada");
  assert.ok((await efetivo(pool)).every(([, nivel, ja]) => ja && nivel === "APLICAR_COM_CONFIRMACAO"));
  const t = (await pool.query("select acao, ator_ref, dados from mova.auditoria where acao = 'REGISTRO_NIVEL_CORRIGIDO'")).rows;
  assert.equal(t.length, aplicadas);
  assert.equal(t[0].dados.nivelGravado, "APLICAR_AUTOMATICO");
  assert.equal(t[0].dados.nivelDecidido, "APLICAR_COM_CONFIRMACAO");
});

test("HIST-3 reverter: acrescenta linha (trilha append-only preservada), volta ao nível gravado, é idempotente e reaplicável", { skip: pular }, async () => {
  const { pool } = b;
  const corrigidas = (await pool.query("select count(*)::int n from mova.auditoria where acao = 'REGISTRO_NIVEL_CORRIGIDO'")).rows[0].n;
  const rev = await pool.query(REVERTER, ["responsavel-teste"]);
  assert.equal(rev.rowCount, corrigidas);
  assert.equal((await pool.query(REVERTER, ["responsavel-teste"])).rowCount, 0, "reverter de novo não faz nada");
  assert.equal((await pool.query("select count(*)::int n from mova.auditoria where acao = 'REGISTRO_NIVEL_CORRIGIDO'")).rows[0].n, corrigidas, "as linhas originais da correção permanecem");
  assert.ok((await efetivo(pool)).every(([, nivel, ja]) => !ja && nivel === "APLICAR_AUTOMATICO"), "indicadores voltam ao gravado");
  await assert.rejects(() => pool.query("delete from mova.auditoria where acao like 'REGISTRO_NIVEL_%'"), /somente|insert|append|inser/i, "a trilha não aceita apagar");
  assert.equal((await pool.query(APLICAR, ["responsavel-teste"])).rowCount, corrigidas, "depois de reverter, pode reaplicar (nova linha)");
});
