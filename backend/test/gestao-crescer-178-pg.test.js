// Migration 178 (Gestão Crescer 2.1 — forma de pagamento da despesa) aplicada SOBRE uma base 176+177 importada e
// editada. Prova que nada existente muda e que a coluna nova grava com histórico e versão. Postgres LOCAL descartável;
// planilha SINTÉTICA.
//   CHECKLIST_PERFIL_PG_URL=postgresql://postgres@127.0.0.1:<porta>/postgres node --test test/gestao-crescer-178-pg.test.js
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { motivoPular, criarBancoDescartavel, sql } from "./helpers/pg-descartavel.js";
import { criarClientePg } from "./helpers/pg-supabase-mini.js";
import { planilhaSintetica } from "./helpers/gestaoCrescerPlanilha.js";
import * as s from "../src/modules/gestao-crescer/service.js";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const M = (n) => path.join(RAIZ, "database/migrations", n);
const U1 = "11111111-1111-4111-8111-111111111111";
const autor = { id: U1, nome: "Equipe Adm", email: "adm@exemplo.test" };
let banco, deps;
const corpo = () => ({ arquivoNome: "relatorio-teste.xlsx", conteudoBase64: planilhaSintetica().toString("base64") });
const foto = (url) => sql(url, `select md5(string_agg(x, '|' order by x)) from (
  select concat_ws(';', id, empresa_id, numero, total, vencimento, valor, situacao, data_pagamento, valor_pago, versao, excluido_em) x from gc_parcelas
  union all select concat_ws(';', id, mes, descricao, valor_estimado, valor_pago, situacao, observacao, tipo, categoria, vencimento, data_pagamento, versao, excluido_em) from gc_despesas
  union all select concat_ws(';', id, chave, rotulo, grupo_dre, ativo, versao) from gc_categorias
  union all select concat_ws(';', id, entidade, entidade_id, acao, antes::text, depois::text) from gc_historico) z`);

describe("Gestão Crescer — migration 178 sobre base existente", { skip: motivoPular }, () => {
  before(async () => {
    banco = criarBancoDescartavel("gc178");
    sql(banco.url, `create extension if not exists pgcrypto;
      do $$ begin create role anon; exception when duplicate_object then null; end $$;
      do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
      do $$ begin create role service_role; exception when duplicate_object then null; end $$;
      create table perfis (id uuid primary key, nome text, email text);
      create function set_updated_at() returns trigger language plpgsql as $f$ begin new.updated_at = now(); return new; end $f$;
      insert into perfis values ('${U1}', 'Equipe Adm', 'adm@exemplo.test');
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
      grant usage on schema public to anon, authenticated, service_role;`);
    sql(banco.url, null, { arquivo: M("176_gestao_crescer.sql") });
    sql(banco.url, null, { arquivo: M("177_gestao_crescer_2.sql") });
    deps = { supabase: criarClientePg(banco.url), auditar: async () => {} };
    const p = await s.previaImportacao({ corpo: corpo() }, deps);
    await s.aplicarImportacao({ corpo: { ...corpo(), arquivoSha256: p.arquivo.sha256 }, autor }, deps);
    const d = await s.dados(deps);
    await s.salvar({ entidade: "despesa", id: d.despesas[0].id, autor, corpo: { versao: d.despesas[0].versao, campos: { valor_pago: 5, situacao: "PAGO", categoria: "pro_labore" } } }, deps);
  });
  after(() => banco?.derrubar());

  test("aplicar (e reaplicar) a 178 não altera nenhum dado nem escreve histórico", () => {
    const antes = foto(banco.url);
    const nHist = sql(banco.url, "select count(*) from gc_historico");
    sql(banco.url, null, { arquivo: M("178_gestao_crescer_forma_pagamento.sql") });
    sql(banco.url, null, { arquivo: M("178_gestao_crescer_forma_pagamento.sql") });
    assert.equal(foto(banco.url), antes);
    assert.equal(sql(banco.url, "select count(*) from gc_historico"), nHist);
    assert.equal(sql(banco.url, "select count(*) from gc_despesas where forma_pagamento is not null"), "0");
  });

  test("forma de pagamento: grava com histórico e versão; limite de 60 caracteres; não cria registro novo", async () => {
    const d = await s.dados(deps);
    const n = d.despesas.length;
    const x = d.despesas[1];
    const salvo = await s.salvar({ entidade: "despesa", id: x.id, autor, corpo: { versao: x.versao, campos: { forma_pagamento: "PIX" } } }, deps);
    assert.equal(salvo.forma_pagamento, "PIX");
    assert.equal(salvo.versao, x.versao + 1);
    assert.equal(Number(salvo.valor_estimado), Number(x.valor_estimado), "nada além do campo editado muda");
    assert.equal(salvo.situacao, x.situacao);
    const h = await s.historico({ entidade: "despesa", id: x.id }, deps);
    assert.deepEqual(h[0].depois, { forma_pagamento: "PIX" });
    await assert.rejects(s.salvar({ entidade: "despesa", id: x.id, autor, corpo: { versao: salvo.versao, campos: { forma_pagamento: "x".repeat(61) } } }, deps), (e) => e.statusCode === 400);
    assert.equal((await s.dados(deps)).despesas.length, n);
  });

  test("rollback da 178 remove só a coluna nova", () => {
    sql(banco.url, null, { arquivo: M("178_rollback.sql") });
    assert.equal(sql(banco.url, "select count(*) from information_schema.columns where table_name = 'gc_despesas' and column_name = 'forma_pagamento'"), "0");
    assert.equal(sql(banco.url, "select array_position(gc_colunas_editaveis('despesa'), 'forma_pagamento') is null"), "t");
    sql(banco.url, null, { arquivo: M("178_gestao_crescer_forma_pagamento.sql") });
  });
});
