// 0047 (10/12) — regras do BANCO para o consumo entre empresas do movimento do extrato (PostgreSQL isolado; dados SINTÉTICOS).
// Mesmo com acesso direto à tabela: não nasce consumido, não diminui, não sobe sem subir o alocado, e o alocado continua conferido.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EM_POSTGRES, motivoParaPular } from "./helpers/postgres.js";
import { ORG_A, ORG_B, UNI_A, UNI_B, ctx, montar, obrigacao, saida } from "./helpers/cenario.js";

const pular = EM_POSTGRES ? motivoParaPular() : "regras do banco: só no modo FV2_REPOSITORIO=postgres";

test("0047 — consumo entre empresas: nasce 0, só aumenta, sobe junto com o alocado; alocado ≠ liquidações + consumo é recusado", { skip: pular, timeout: 120000 }, async () => {
  const { nucleo: n, repositorio } = montar({ relogio: () => new Date("2026-12-20T15:00:00.000Z") });
  const A = ctx(ORG_A, UNI_A);
  const B = ctx(ORG_B, UNI_B);
  const banco = await n.configurarContaFinanceira(B, { tipo: "BANCARIA", nome: "Banco B", instituicao: "Banco Teste" });
  const livre = (await n.registrarMovimentacao(B, saida(banco.id, 1000, { dataEfetiva: "2026-12-08", fonte: { sistema: "UNICRED", idExterno: "EXT-0047-a" } }))).movimentacao;
  const usada = (await n.registrarMovimentacao(B, saida(banco.id, 2000, { dataEfetiva: "2026-12-08", fonte: { sistema: "UNICRED", idExterno: "EXT-0047-b" } }))).movimentacao;
  const f = await n.registrarContraparte(A, { tipo: "FORNECEDOR", nome: "Fornecedor Sintético" });
  const ob = (await n.registrarObrigacao(A, obrigacao(f.id, { valorOriginalCentavos: 2000, competencia: "2026-12", dataEmissao: "2026-12-01", vencimento: "2026-12-08" }))).obrigacoes[0];
  await n.registrarPagamentoPorOutraEmpresa(A, B, { obrigacaoId: ob.id, valorCentavos: 2000, dataPagamento: "2026-12-08", descricao: "Sintético", nomeDevedora: "A", nomeCredora: "B", chave: "k-0047", movimentacaoCredoraId: usada.id });
  const dono = await (await repositorio.interno()).dono();
  const tentar = async (sql) => { const c = await dono.connect(); try { await c.query("begin"); await c.query("set local search_path = financeiro_v2, public"); await c.query(sql); await c.query("commit"); return "OK"; } catch (e) { await c.query("rollback").catch(() => {}); return e.code ?? e.message; } finally { c.release(); } };
  const linha = (await dono.query(`select alocado_centavos a, extras->>'entreEmpresasCentavos' e from financeiro_v2.fv2_movimentacao where id = $1`, [usada.id])).rows[0];
  assert.deepEqual([Number(linha.a), Number(linha.e)], [2000, 2000], "o app grava o consumo e o alocado juntos");
  const v = "versao = versao + 1";
  assert.equal(await tentar(`update fv2_movimentacao set ${v}, extras = extras || '{"entreEmpresasCentavos": 1000}' where id = '${livre.id}'`), "42501", "consumo sem subir o alocado");
  assert.equal(await tentar(`update fv2_movimentacao set ${v}, alocado_centavos = 0, extras = extras || '{"entreEmpresasCentavos": 0}' where id = '${usada.id}'`), "42501", "o consumo não é desfeito por atalho");
  assert.equal(await tentar(`update fv2_movimentacao set ${v}, alocado_centavos = 1000 where id = '${livre.id}'`), "FV007", "alocado sem liquidação nem consumo");
  const nova = `insert into fv2_movimentacao overriding system value select (jsonb_populate_record(m, jsonb_build_object('id', gen_random_uuid(), 'seq', 987654321, 'versao', 1, 'extras', '{"entreEmpresasCentavos": 5}'::jsonb))).* from fv2_movimentacao m where id = '${livre.id}'`;
  assert.equal(await tentar(nova), "42501", "movimento não nasce consumido");
});
