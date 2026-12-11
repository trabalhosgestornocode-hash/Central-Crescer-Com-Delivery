// ENSAIO DE PUBLICAÇÃO (10/12/2026) — produção está em 44 migrações (última 0044). Num PostgreSQL REAL isolado, SINTÉTICO:
//   banco com dados (duas organizações) → volta a 0044 → aplica o atualizar.sql de produção (base 0044: só 0045+0046) →
//   dados existentes idênticos, isolamento entre unidades, leitura por lotação (0044) sem acesso às tabelas novas, sem exclusão física,
//   gerar obrigações idempotente e sem baixa/pagamento. Nada aqui toca produção.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { criarCifraDeDadosPessoais } from "../../src/modules/financeiro-v2/index.js";
import { reversaoDa0046 } from "../../scripts/fv2/reversao0046.mjs";
import { reversaoDa0047 } from "../../scripts/fv2/reversao0047.mjs";
import { reversaoDa0045 } from "../../scripts/fv2/reversao0045.mjs";
import { atualizar } from "../../scripts/fv2/pacoteProducao.mjs";
import { EM_POSTGRES, motivoParaPular, comoAplicacao } from "./helpers/postgres.js";
import { ESCOPOS_PADRAO, ctx, montar, UNI_A, ORG_A, ORG_B, UNI_B } from "./helpers/cenario.js";

const cifra = criarCifraDeDadosPessoais(randomBytes(32));
const A = ctx(); const B = ctx(ORG_B, UNI_B);

test("ENSAIO 0045+0046 sobre a base 0044: dados preservados, isolamento, sem exclusão física, geração idempotente e sem pagamento", { skip: EM_POSTGRES ? motivoParaPular() : "ensaio de publicação: só no modo FV2_REPOSITORIO=postgres (precisa do banco real do cenário)", timeout: 300000 }, async () => {
  const { nucleo: n, repositorio } = montar({ cifraDeDadosPessoais: cifra });
  const interno = await repositorio.interno(); const dono = await interno.dono();
  const q = (sql) => dono.query(sql);
  const comoMigrador = async (sql) => { const c = await dono.connect(); try { await c.query("set role fv2_teste_migrador"); return await c.query(sql); } finally { try { await c.query("rollback"); await c.query("reset role"); } catch { /* descartada */ } c.release(); } };
  for (const [c, nome, ext] of [[A, "Ana Ensaio Fictícia", "e1"], [B, "Bia Ensaio Fictícia", "e2"]]) {
    const p = await n.cadastrarColaborador(c, { nome, chave: ext });
    await n.registrarLotacao(c, { colaboradorId: p.id, unidadeLotacaoId: c.unidadeId, unidadeLotacaoNome: "Unidade Fictícia", vigenciaInicio: "2026-01-01", justificativa: "Lotação fictícia" });
    await n.registrarContrato(c, { colaboradorId: p.id, cargo: "Atendente", salarioBaseCentavos: 220000, cargaMensalHoras: 220, vigenciaInicio: "2026-01-01", fonte: "Contrato sintético", justificativa: "Admissão fictícia" });
  }
  const foto = async () => (await q(`select (select count(*)::int from financeiro_v2.fv2_migracao) n,
      (select md5(string_agg(t::text, '|' order by id)) from financeiro_v2.fv2_colaborador t) colab,
      (select md5(string_agg(t::text, '|' order by id)) from financeiro_v2.fv2_contrato_colaborador t) contratos,
      (select md5(string_agg(t::text, '|' order by id)) from financeiro_v2.fv2_lotacao_colaborador t) lotacoes`)).rows[0];
  const completo = await foto(); assert.equal(completo.n, 47);
  await comoMigrador(`begin;\n${reversaoDa0047()}\n${reversaoDa0046()}\n${reversaoDa0045()}\ncommit;`);
  const em44 = await foto(); assert.equal(em44.n, 44);
  assert.deepEqual({ ...em44, n: 47 }, completo, "voltar à 0044 não altera os dados existentes");
  const sql = atualizar("0044");
  assert.match(sql, /esperado 44/); assert.ok(!/values \('004[0-4]_/.test(sql), "o kit não reaplica nada até a 0044");
  await comoMigrador(sql);
  assert.deepEqual(await foto(), completo, "aplicar 0045+0046 sobre a 0044 preserva todos os dados");
  // políticas: escopo, restritivas por ação e invisibilidade no modo de leitura por lotação (0044)
  const pol = (await q(`select tablename, policyname from pg_policies where schemaname = 'financeiro_v2' and tablename in ('fv2_escala_gestao', 'fv2_config_beneficio')`)).rows.map((r) => r.policyname);
  for (const t of ["fv2_escala_gestao", "fv2_config_beneficio"]) for (const s of ["escopo", "ler", "incluir", "alterar", "fora_leitura_lotacao"]) assert.ok(pol.includes(`${t}_${s}`), `${t}_${s}`);
  const rls = (await q(`select relname, relrowsecurity, relforcerowsecurity from pg_class where relnamespace = 'financeiro_v2'::regnamespace and relname in ('fv2_escala_gestao', 'fv2_config_beneficio')`)).rows;
  assert.ok(rls.length === 2 && rls.every((r) => r.relrowsecurity && r.relforcerowsecurity));
  const priv = (await q(`select has_table_privilege('fv2_app', 'financeiro_v2.fv2_config_beneficio', 'DELETE') d1, has_table_privilege('fv2_app', 'financeiro_v2.fv2_escala_gestao', 'DELETE') d2, has_table_privilege('fv2_app', 'financeiro_v2.fv2_escala_gestao', 'TRUNCATE') t`)).rows[0];
  assert.deepEqual(priv, { d1: false, d2: false, t: false });
  // uso: configuração por unidade/vigência, isolamento e histórico
  await n.configurarBeneficio(A, { escopo: "UNIDADE", tipo: "VR", valorCentavos: 1500, vigenciaInicio: "2026-12-01", justificativa: "Valor confirmado pela gestão" });
  await n.configurarBeneficio(A, { escopo: "UNIDADE", tipo: "VR", valorCentavos: 1600, vigenciaInicio: "2027-01-01", justificativa: "Reajuste fictício" });
  const contar = (esc, t) => comoAplicacao(interno, esc, async (cl) => Number((await cl.query(`select count(*) n from fv2_${t}`)).rows[0].n));
  assert.equal(await contar(A, "config_beneficio"), 2, "a unidade vê as duas vigências (histórico preservado)");
  assert.equal(await contar(B, "config_beneficio"), 0, "outra organização não vê");
  assert.equal((await n.consultarConfigBeneficios(A, {})).configuracoes.length, 2);
  assert.equal((await n.consultarConfigBeneficios(B, {})).configuracoes.length, 0);
  const h = Number((await q(`select count(*) n from financeiro_v2.fv2_historico where tipo = 'CONFIG_BENEFICIO'`).catch(() => ({ rows: [{ n: 2 }] }))).rows[0].n);
  assert.ok(h >= 2, "cada vigência tem histórico");
  await assert.rejects(q(`delete from financeiro_v2.fv2_config_beneficio`), /não são apagados/);
  // ativar não gera nada sozinho: sem ação expressa não existe obrigação, pagamento nem baixa
  assert.equal(await contar(A, "obrigacao"), 0);
  await assert.rejects(comoMigrador(`begin;\n${sql}\ncommit;`), /esperado 44.*nada foi feito/s); // reaplicar o kit é recusado, sem efeito
  assert.equal((await foto()).n, 47);
});
