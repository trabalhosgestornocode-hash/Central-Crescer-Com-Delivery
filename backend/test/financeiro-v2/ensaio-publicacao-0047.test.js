// ENSAIO DE PUBLICAÇÃO da 0047 (10/12/2026) — produção está em 46 migrações (última 0046). Num PostgreSQL REAL isolado, SINTÉTICO:
//   banco com dados → volta a 0046 → aplica o atualizar.sql de produção (base 0046: só a 0047) → dados existentes idênticos;
//   depois, a operação entre empresas consome o movimento do extrato; a reversão passa a recusar; reaplicar o kit é recusado.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reversaoDa0047 } from "../../scripts/fv2/reversao0047.mjs";
import { atualizar } from "../../scripts/fv2/pacoteProducao.mjs";
import { motivoParaPular } from "./helpers/postgres.js";
import { ORG_A, ORG_B, UNI_A, UNI_B, ctx, montar, obrigacao, saida } from "./helpers/cenario.js";

test("ENSAIO 0047 sobre a base 0046: dados preservados, consumo do extrato, reversão recusada com consumo, kit não reaplica", { skip: motivoParaPular(), timeout: 300000 }, async () => {
  const { nucleo: n, repositorio } = montar({ relogio: () => new Date("2026-12-20T15:00:00.000Z") });
  const A = ctx(ORG_A, UNI_A); const B = ctx(ORG_B, UNI_B);
  const dono = await (await repositorio.interno()).dono();
  const q = (sql) => dono.query(sql);
  const comoMigrador = async (sql) => { const c = await dono.connect(); try { await c.query("set role fv2_teste_migrador"); return await c.query(sql); } finally { try { await c.query("rollback"); await c.query("reset role"); } catch { /* descartada */ } c.release(); } };
  const banco = await n.configurarContaFinanceira(B, { tipo: "BANCARIA", nome: "Banco Sintético", instituicao: "Banco Teste" });
  const mov = (await n.registrarMovimentacao(B, saida(banco.id, 1500, { dataEfetiva: "2026-12-08", fonte: { sistema: "UNICRED", idExterno: "ENS-0047" } }))).movimentacao;
  const f = await n.registrarContraparte(A, { tipo: "FORNECEDOR", nome: "Fornecedor Sintético" });
  const ob = (await n.registrarObrigacao(A, obrigacao(f.id, { valorOriginalCentavos: 1500, competencia: "2026-12", dataEmissao: "2026-12-01", vencimento: "2026-12-08" }))).obrigacoes[0];
  const foto = async () => (await q(`select (select count(*)::int from financeiro_v2.fv2_migracao) n,
      (select md5(string_agg(t::text, '|' order by id)) from financeiro_v2.fv2_movimentacao t) movs,
      (select md5(string_agg(t::text, '|' order by id)) from financeiro_v2.fv2_obrigacao t) obs`)).rows[0];
  const completo = await foto(); assert.equal(completo.n, 47);
  await comoMigrador(`begin;\n${reversaoDa0047()}\ncommit;`);
  const em46 = await foto(); assert.equal(em46.n, 46);
  assert.deepEqual({ ...em46, n: 47 }, completo, "voltar à 0046 não altera os dados");
  const sql = atualizar("0046");
  assert.match(sql, /esperado 46/); assert.ok(!/values \('004[0-6]_/.test(sql), "o kit não reaplica nada até a 0046");
  await comoMigrador(sql);
  assert.deepEqual(await foto(), completo, "aplicar a 0047 sobre a 0046 preserva todos os dados");
  await n.registrarPagamentoPorOutraEmpresa(A, B, { obrigacaoId: ob.id, valorCentavos: 1500, dataPagamento: "2026-12-08", descricao: "Sintético", nomeDevedora: "A", nomeCredora: "B", chave: "ens-0047", movimentacaoCredoraId: mov.id });
  const linha = (await q(`select alocado_centavos a, extras->>'entreEmpresasCentavos' e from financeiro_v2.fv2_movimentacao where id = '${mov.id}'`)).rows[0];
  assert.deepEqual([Number(linha.a), Number(linha.e)], [1500, 1500]);
  await assert.rejects(comoMigrador(`begin;\n${reversaoDa0047()}\ncommit;`), /consumido por operação entre empresas/);
  await assert.rejects(comoMigrador(`begin;\n${sql}\ncommit;`), /esperado 46.*nada foi feito/s);
});
