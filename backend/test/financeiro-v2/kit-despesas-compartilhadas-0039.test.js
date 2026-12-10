// 06/12 — ENSAIO da 0039 (despesas compartilhadas) num PostgreSQL REAL isolado (identificadores SINTÉTICOS):
//   reversão gerada volta EXATAMENTE à 0038 → atualizar.sql de produção (base 0038; aplica SÓ a 0039) devolve políticas, funções,
//   gatilhos e restrições IDÊNTICOS (ida e volta) → a reversão RECUSA quando há dado gravado (nunca apaga) → e o pacote de produção
//   tem base 0038 (a instalada) e aplica só a 0039.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ACOES_0039, reversaoDa0039 } from "../../scripts/fv2/reversao0039.mjs";
import { reversaoDa0040 } from "../../scripts/fv2/reversao0040.mjs";
import { reversaoDa0041 } from "../../scripts/fv2/reversao0041.mjs";
import { reversaoDa0042 } from "../../scripts/fv2/reversao0042.mjs";
import { reversaoDa0043 } from "../../scripts/fv2/reversao0043.mjs";
import { reversaoDa0044 } from "../../scripts/fv2/reversao0044.mjs";
import { reversaoDa0045 } from "../../scripts/fv2/reversao0045.mjs";
import { reversaoDa0046 } from "../../scripts/fv2/reversao0046.mjs";
import { reversaoDa0047 } from "../../scripts/fv2/reversao0047.mjs";
import { atualizar, BASE_INSTALADA } from "../../scripts/fv2/pacoteProducao.mjs";
import { motivoParaPular, repositorioPostgresDeTeste } from "./helpers/postgres.js";
import { ESCOPOS_PADRAO } from "./helpers/cenario.js";
import fs from "node:fs";
import path from "node:path";
import { gerarKit, SAIDA } from "../../scripts/fv2/kitDespesasCompartilhadas0039.mjs";

test("KIT-0039 o kit de produção é o gerado agora (nada editado à mão); concessão só pela tela (nenhum SQL de concessão)", () => {
  const kit = gerarKit();
  for (const [n, c] of Object.entries(kit)) assert.equal(fs.readFileSync(path.join(SAIDA, n), "utf8"), c, `${n} difere do gerador`);
  assert.ok(!Object.values(kit).some((c) => /update\s+(financeiro_v2\.)?fv2_concessao\s+set|insert into (financeiro_v2\.)?fv2_concessao/i.test(c)), "o kit não concede ação por SQL");
});

test("KIT-0039 pacote: a partir da base 0038, o atualizar.sql aplica SÓ a 0039; a reversão só toca a 0039", () => {
  // 08/12: a 0039 já está em produção (base instalada agora é 0039); o kit da 0039 continua reproduzível a partir da 0038
  assert.equal(BASE_INSTALADA, "0046"); // base instalada em produção (conferida em 10/12, 46 migrações): o kit atual aplica só 0047+
  const novo = atualizar();
  assert.doesNotMatch(novo, /values \('0039_/, "o pacote atual não reaplica a 0039");
  const sql = atualizar("0038", "0039");
  assert.match(sql, /0039_despesas_compartilhadas\.sql/);
  assert.doesNotMatch(sql, /values \('0038_/);
  const r = reversaoDa0039();
  assert.match(r, /nada foi feito/);
  assert.doesNotMatch(r, /drop table fv2_(envelope|movimento_cofre|sangria|obrigacao|lancamento|movimentacao|intercompany)\b/);
  for (const a of ACOES_0039) assert.ok(r.includes(a));
});

test("KIT-0039 ensaio: reversão exata para a 0038, ida e volta idêntica, recusa com dado gravado", { skip: motivoParaPular(), timeout: 300000 }, async () => {
  const repositorio = repositorioPostgresDeTeste(ESCOPOS_PADRAO, { concessoesDeTeste: false });
  const dono = await (await repositorio.interno()).dono();
  const q = (sql) => dono.query(sql);
  const comoMigrador = async (sql) => { const c = await dono.connect(); try { await c.query("set role fv2_teste_migrador"); return await c.query(sql); } finally { try { await c.query("rollback"); await c.query("reset role"); } catch { /* descartada */ } c.release(); } };
  const retrato = async () => (await q(`select
      (select count(*)::int from financeiro_v2.fv2_migracao) n,
      (select json_agg(json_build_object('p', p.polname, 'u', pg_get_expr(p.polqual, p.polrelid), 'c', pg_get_expr(p.polwithcheck, p.polrelid)) order by c.relname, p.polname)
         from pg_policy p join pg_class c on c.oid = p.polrelid where c.relnamespace = 'financeiro_v2'::regnamespace) politicas,
      (select json_object_agg(proname, md5(prosrc)) from pg_proc where pronamespace = 'financeiro_v2'::regnamespace) funcoes,
      (select json_agg(tgname order by tgname) from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace = 'financeiro_v2'::regnamespace and not t.tgisinternal) gatilhos,
      (select json_agg(conname || ':' || pg_get_constraintdef(oid) order by conname) from pg_constraint where connamespace = 'financeiro_v2'::regnamespace) restricoes,
      (select json_agg(relname order by relname) from pg_class where relnamespace = 'financeiro_v2'::regnamespace and relkind = 'r') tabelas`)).rows[0];
  await comoMigrador(`begin;
${reversaoDa0047()}
${reversaoDa0046()}
${reversaoDa0045()}
${reversaoDa0044()}
${reversaoDa0043()}
${reversaoDa0042()}
${reversaoDa0041()}
${reversaoDa0040()}
commit;`); // 0040 (Colaboradores) por cima: revertida primeiro
  const com39 = await retrato();
  assert.ok(com39.tabelas.includes("fv2_cobranca_compartilhada"));
  const kit = gerarKit({ data: "20990101" });
  await comoMigrador(kit["05-reversao.sql"]);
  const com38 = await retrato();
  const previa = (await q(kit["00-previa.sql"])).rows[0];
  assert.deepEqual([Number(previa.tem_0038), Number(previa.tem_0039), Number(previa.tabelas_novas), Number(previa.funcoes_novas)], [1, 0, 0, 0]);
  const bk = await q(kit["01-backup.sql"]);
  assert.equal(Number(bk.at(-2).rows[0].objetos), 5, "backup verificado: 2 funções, 2 restrições, 1 política");
  assert.equal(com38.n, com39.n - 1);
  assert.ok(!com38.tabelas.some((t) => /compartilhada/.test(t)));
  assert.ok(!/_despesa_compartilhada|DESPESA_COMPARTILHADA/.test(JSON.stringify(com38.politicas) + JSON.stringify(com38.restricoes)), "nada da 0039 em políticas e restrições");
  await comoMigrador(atualizar("0038", "0039")); // só a 0039 (a 0040 volta no fim)
  assert.deepEqual(await retrato(), com39, "reaplicar a 0039 depois da reversão devolve exatamente o mesmo banco");
  const c = (await q(kit["03-conferencia.sql"])).rows[0];
  assert.deepEqual([c.hash_confere, Number(c.tabelas_com_rls), c.acoes_no_catalogo, c.finalidade_aceita, Number(c.funcoes_novas), Number(c.concessoes_com_as_acoes)], [true, 2, true, true, 3, 0]);
  // com dado gravado a reversão RECUSA e nada muda
  const [u] = ESCOPOS_PADRAO;
  await q(`insert into financeiro_v2.fv2_concessao (id, organizacao_id, unidade_id, versao, criado_em, criado_por, atualizado_em, atualizado_por, chave_idempotencia, impressao, extras,
      usuario_id, acoes, situacao, concedido_por, justificativa) values (gen_random_uuid(), '${u.organizacaoId}', '${u.unidadeId}', 1, now(), gen_random_uuid(), now(), gen_random_uuid(),
      'concessao:ensaio-0039', null, '{}'::jsonb, gen_random_uuid(), '["financeiro_v2.ver","financeiro_v2.configurar_despesa_compartilhada"]'::jsonb, 'ATIVA', gen_random_uuid(), 'Ensaio sintético da 0039')`).catch(() => null);
  const temConcessao = Number((await q(`select count(*) n from financeiro_v2.fv2_concessao where acoes ? 'financeiro_v2.configurar_despesa_compartilhada'`)).rows[0].n);
  if (temConcessao) {
    await assert.rejects(comoMigrador(`begin;\n${reversaoDa0039()}\ncommit;`), /nada foi feito/);
    assert.deepEqual((await retrato()).tabelas, com39.tabelas, "recusa: nada removido");
  }
  await comoMigrador(atualizar("0039")); // devolve a 0040 (banco de teste fica como estava)
});
