// MOVA 0032 sobre o estado REAL do schema `mova` em produção (conferido só-leitura em 04/12/2026): 0001–0018, 0020, 0022–0029.
// Produção NÃO tem a 0019 nem a 0021 (e a 0030/0031 são só numerações reservadas por outros PRs, não aplicadas). A 0032 não
// depende de nenhuma delas: o pacote de atualização confere as 27 instaladas por nome e sha256 e aplica SÓ a 0032.
// Tudo sintético; PostgreSQL isolado (banco descartável marcado).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { abrirPool, ambiente, motivoParaPular } from "../financeiro-v2/helpers/postgres.js";
import { urlDoBanco } from "../../scripts/fv2/ambiente.mjs";
import { ADIADAS_EM_PRODUCAO, INSTALADAS_PARA_ATUALIZAR, gerarAtualizar, gerarInstalar, listarMigracoes } from "../../scripts/mova/pacoteProducao.mjs";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "database", "mova-financeiro");
const pular = motivoParaPular();
const t = (nome, fn) => test(nome, { skip: pular, timeout: 120_000 }, fn);

/** O registro de produção (só os nomes; os sha256 são os do Git e o pacote os confere). */
const PRODUCAO = ["0001", "0002", "0003", "0004", "0005", "0006", "0007", "0008", "0009", "0010", "0011", "0012", "0013", "0014", "0015",
  "0016", "0017", "0018", "0020", "0022", "0023", "0024", "0025", "0026", "0027", "0028", "0029"];
const TABELAS_0032 = ["fechamento_leitura", "fechamento_sessao", "fechamento_sessao_versao"];

let admin = null;
const bancos = [];
after(async () => {
  for (const b of bancos) { await b.pool.end().catch(() => {}); await admin?.query(`drop database if exists ${b.banco} with (force)`).catch(() => {}); }
  await admin?.end().catch(() => {});
});

async function bancoCom(migracoes) {
  const a = ambiente();
  admin ??= await abrirPool(a.urlAdmin, { max: 2 });
  const banco = `fv2_teste_mova_${randomBytes(6).toString("hex")}`;
  await admin.query(`create database ${banco} template template0`);
  await admin.query(`comment on database ${banco} is 'FV2_ISOLADO_TESTE:${a.marcador}'`);
  const pool = await abrirPool(urlDoBanco(a.urlAdmin, banco), { max: 1 });
  bancos.push({ pool, banco });
  // A conferência final do instalador lista as tabelas da instalação COMPLETA; no estado de produção (sem 0019/0021/0032) ela sai.
  const sql = gerarInstalar(migracoes).replace(/  select string_agg\(t, ', '\) into faltando[\s\S]*?tabelas ausentes: %', faltando; end if;\n/, "");
  await pool.query(`begin;\n${sql}\ncommit;`);
  return pool;
}

const estrutura = async (pool) => (await pool.query(`
  select c.table_name, c.column_name, c.data_type, c.is_nullable, c.column_default
    from information_schema.columns c where c.table_schema = 'mova' and c.table_name = any($1) order by 1, 2`, [TABELAS_0032])).rows;
const restricoes = async (pool) => (await pool.query(`
  select cl.relname, pg_get_constraintdef(co.oid) def from pg_constraint co join pg_class cl on cl.oid = co.conrelid
   join pg_namespace n on n.oid = cl.relnamespace where n.nspname = 'mova' and cl.relname = any($1) order by 1, 2`, [TABELAS_0032])).rows;
const indices = async (pool) => (await pool.query(`select tablename, indexdef from pg_indexes where schemaname = 'mova' and tablename = any($1) order by 1, 2`, [TABELAS_0032])).rows;
const privilegios = async (pool) => (await pool.query(`
  select t, has_table_privilege('mova_app', 'mova.' || t, 'SELECT') s, has_table_privilege('mova_app', 'mova.' || t, 'INSERT') i,
         has_table_privilege('mova_app', 'mova.' || t, 'UPDATE') u, has_table_privilege('mova_app', 'mova.' || t, 'DELETE') d
    from unnest($1::text[]) t order by 1`, [TABELAS_0032])).rows;

t("MP-1 sobre o estado REAL de produção (sem 0019, 0021, 0030, 0031): o pacote confere as 27 instaladas, aplica SÓ a 0032 e a estrutura é idêntica à da instalação completa", async () => {
  const todas = listarMigracoes();
  const prod = todas.filter((m) => PRODUCAO.includes(m.nome.slice(0, 4)));
  assert.equal(prod.length, 27);
  assert.ok(!todas.some((m) => /^0031_/.test(m.nome)), "0031 não existe neste ramo: é de outro PR");
  assert.deepEqual([...INSTALADAS_PARA_ATUALIZAR].sort(), [...PRODUCAO].sort(), "a base do pacote = o registro lido em produção");
  assert.deepEqual([...ADIADAS_EM_PRODUCAO], ["0019", "0021", "0030"]);
  const sql = readFileSync(join(RAIZ, "producao", "atualizar.sql"), "utf8");
  assert.equal(sql, gerarAtualizar(), "arquivo versionado = gerado");
  for (const m of prod) assert.ok(sql.includes(`nome = '${m.nome}' and sha256 = '${m.sha256}'`), `confere ${m.nome}`);
  for (const n of ["0019", "0021", "0030"]) assert.ok(!new RegExp(`nome = '${n}_`).test(sql), `não exige a ${n} (ausente em produção)`);

  const pool = await bancoCom(prod);
  await pool.query(`begin;\n${sql}\ncommit;`);
  const nomes = (await pool.query("select nome from mova.mova_migracao order by nome")).rows.map((x) => x.nome);
  assert.deepEqual(nomes, [...prod.map((m) => m.nome), "0032_mova_fechamento_saipos_persistente.sql"]);

  const completo = await bancoCom(todas);
  assert.deepEqual(await estrutura(pool), await estrutura(completo));
  assert.deepEqual(await restricoes(pool), await restricoes(completo));
  assert.deepEqual(await indices(pool), await indices(completo));
  assert.deepEqual(await privilegios(pool), await privilegios(completo));
  for (const p of await privilegios(pool)) assert.equal(p.d, false, `mova_app não apaga ${p.t}`);
  assert.equal((await pool.query("select has_table_privilege('mova_app', 'mova.fechamento_leitura', 'UPDATE') u")).rows[0].u, false, "leitura imutável");
});

t("MP-2 reaplicar aborta sem mudar nada; banco sem uma das 27 (ou com sha diferente) aborta; a reversão volta exatamente às 27", async () => {
  const prod = listarMigracoes().filter((m) => PRODUCAO.includes(m.nome.slice(0, 4)));
  const sql = readFileSync(join(RAIZ, "producao", "atualizar.sql"), "utf8");
  const pool = await bancoCom(prod);
  await pool.query(`begin;\n${sql}\ncommit;`);
  await assert.rejects(pool.query(`begin;\n${sql}\ncommit;`), /0032_mova_fechamento_saipos_persistente\.sql já aplicada/);
  await pool.query("rollback").catch(() => {});
  await pool.query(readFileSync(join(RAIZ, "recuperacao", "reverter-0032.sql"), "utf8"));
  assert.deepEqual((await pool.query("select nome from mova.mova_migracao order by nome")).rows.map((x) => x.nome), prod.map((m) => m.nome));
  assert.equal((await pool.query("select to_regclass('mova.fechamento_leitura') r")).rows[0].r, null);
  assert.ok((await pool.query("select to_regclass('mova.fechamento_leitura_revertida_0032') r")).rows[0].r, "preservada renomeada");

  const torto = await bancoCom(prod);
  await torto.query("update mova.mova_migracao set sha256 = repeat('0', 64) where nome like '0029%'");
  await assert.rejects(torto.query(`begin;\n${sql}\ncommit;`), /0029_mova_identidade_fiscal\.sql ausente ou com outro conteúdo/);
  await torto.query("rollback").catch(() => {});
  assert.equal((await torto.query("select to_regclass('mova.fechamento_leitura') r")).rows[0].r, null, "nada aplicado");
});
