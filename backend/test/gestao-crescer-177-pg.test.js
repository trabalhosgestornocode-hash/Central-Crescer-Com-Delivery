// Migration 177 (Gestão Crescer 2.0) aplicada SOBRE uma base 176 já importada e editada — como seria em produção.
// Prova que nada existente muda (valores, situações, pagamentos, vencimentos, histórico) e que os recursos novos
// gravam com histórico e versão. Postgres LOCAL descartável; planilha SINTÉTICA.
//   CHECKLIST_PERFIL_PG_URL=postgresql://postgres@127.0.0.1:<porta>/postgres node --test test/gestao-crescer-177-pg.test.js
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { motivoPular, criarBancoDescartavel, sql } from "./helpers/pg-descartavel.js";
import { criarClientePg } from "./helpers/pg-supabase-mini.js";
import { planilhaSintetica } from "./helpers/gestaoCrescerPlanilha.js";
import * as s from "../src/modules/gestao-crescer/service.js";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const M176 = path.join(RAIZ, "database/migrations/176_gestao_crescer.sql");
const M177 = path.join(RAIZ, "database/migrations/177_gestao_crescer_2.sql");
const U1 = "11111111-1111-4111-8111-111111111111";
const autor = { id: U1, nome: "Equipe Adm", email: "adm@exemplo.test" };
let banco, deps;
const corpo = () => ({ arquivoNome: "relatorio-teste.xlsx", conteudoBase64: planilhaSintetica().toString("base64") });
const foto = (url) => sql(url, `select md5(string_agg(x, '|' order by x)) from (
  select concat_ws(';', id, empresa_id, numero, total, vencimento, vencimento_texto, valor, situacao, data_pagamento, data_pagamento_deduzida, observacao, versao, excluido_em) x from gc_parcelas
  union all select concat_ws(';', id, mes, descricao, valor_estimado, valor_pago, situacao, observacao, versao, excluido_em) from gc_despesas
  union all select concat_ws(';', id, valor_contratado, descricao, versao) from gc_contratos
  union all select concat_ws(';', id, entidade, entidade_id, acao, antes::text, depois::text) from gc_historico) z`);

describe("Gestão Crescer — migration 177 sobre base existente", { skip: motivoPular }, () => {
  before(async () => {
    banco = criarBancoDescartavel("gc177");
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
    sql(banco.url, null, { arquivo: M176 });
    deps = { supabase: criarClientePg(banco.url), auditar: async () => {} };
    const p = await s.previaImportacao({ corpo: corpo() }, deps);
    await s.aplicarImportacao({ corpo: { ...corpo(), arquivoSha256: p.arquivo.sha256 }, autor }, deps);
    // Edições da equipe ANTES da 177 (devem sobreviver intactas)
    const d = await s.dados(deps);
    await s.salvar({ entidade: "despesa", id: d.despesas[0].id, autor, corpo: { versao: d.despesas[0].versao, campos: { valor_pago: 5, situacao: "PAGO" } } }, deps);
  });
  after(() => banco?.derrubar());

  test("aplicar a 177 não altera nenhum dado existente; despesas viram 'fixa' sem categoria", () => {
    const antes = foto(banco.url);
    const nHist = sql(banco.url, "select count(*) from gc_historico");
    sql(banco.url, null, { arquivo: M177 });
    assert.equal(foto(banco.url), antes, "parcelas, despesas, contratos e histórico idênticos");
    assert.equal(sql(banco.url, "select count(*) from gc_historico"), nHist, "a 177 não escreve histórico");
    assert.equal(sql(banco.url, "select count(*) from gc_despesas where tipo <> 'fixa' or categoria is not null or recorrencia <> 'unica' or cancelada_em is not null"), "0");
    assert.equal(sql(banco.url, "select count(*) from gc_parcelas where valor_pago is not null"), "0");
    assert.equal(sql(banco.url, "select count(*) from gc_categorias"), "17");
    // reaplicar é inofensivo
    sql(banco.url, null, { arquivo: M177 });
    assert.equal(foto(banco.url), antes);
    assert.equal(sql(banco.url, "select count(*) from gc_categorias"), "17");
  });

  test("segurança da tabela nova igual às gc_*", () => {
    assert.equal(sql(banco.url, "select relrowsecurity from pg_class where relname = 'gc_categorias'"), "t");
    assert.equal(sql(banco.url, "select has_table_privilege('anon','public.gc_categorias','select')"), "f");
    assert.equal(sql(banco.url, "select has_table_privilege('authenticated','public.gc_categorias','insert')"), "f");
    assert.equal(sql(banco.url, "select has_function_privilege('authenticated','public.gc_dados()','execute')"), "f");
    assert.equal(sql(banco.url, "select has_table_privilege('service_role','public.gc_categorias','select')"), "t");
  });

  test("despesa administrativa: criar, pagar em partes, mover de aba, cancelar com motivo — com histórico e versão", async () => {
    const nova = await s.salvar({ entidade: "despesa", autor, corpo: { campos: { mes: "2026-12", descricao: "Sistema", valor_estimado: 100, tipo: "administrativa", categoria: "tecnologia", fornecedor: "Fornecedor X", vencimento: "2026-12-10", recorrencia: "mensal" } } }, deps);
    assert.equal(nova.tipo, "administrativa");
    const p1 = await s.salvar({ entidade: "despesa", id: nova.id, autor, corpo: { versao: nova.versao, campos: { valor_pago: 40, data_pagamento: "2026-12-05" } } }, deps);
    const p2 = await s.salvar({ entidade: "despesa", id: nova.id, autor, corpo: { versao: p1.versao, campos: { valor_pago: 100, data_pagamento: "2026-12-09" } } }, deps);
    assert.equal(Number(p2.valor_pago), 100);
    const mov = await s.salvar({ entidade: "despesa", id: nova.id, autor, corpo: { versao: p2.versao, campos: { tipo: "fixa" } } }, deps);
    assert.equal(mov.tipo, "fixa");
    await assert.rejects(s.salvar({ entidade: "despesa", id: nova.id, autor, corpo: { versao: mov.versao, campos: { cancelada_em: "2026-12-11" } } }, deps), /motivo/);
    const can = await s.salvar({ entidade: "despesa", id: nova.id, autor, corpo: { versao: mov.versao, campos: { cancelada_em: "2026-12-11", motivo_cancelamento: "duplicada" } } }, deps);
    assert.equal(can.cancelada_em, "2026-12-11");
    const h = await s.historico({ entidade: "despesa", id: nova.id }, deps);
    assert.deepEqual(h.map((x) => x.acao), ["editado", "editado", "editado", "editado", "criado"]);
    assert.deepEqual(h[1].depois, { tipo: "fixa" });
    await assert.rejects(s.salvar({ entidade: "despesa", id: nova.id, autor, corpo: { versao: p1.versao, campos: { observacao: "velha" } } }, deps), (e) => e.statusCode === 409);
    // categoria inexistente: o banco recusa (FK)
    await assert.rejects(s.salvar({ entidade: "despesa", autor, corpo: { campos: { mes: "2026-12", descricao: "Y", valor_estimado: 1, categoria: "nao_existe" } } }, deps), (e) => e.statusCode === 400);
  });

  test("categorias configuráveis: criar, renomear, desativar; dados() devolve; não exclui", async () => {
    const k = await s.salvar({ entidade: "categoria", autor, corpo: { campos: { chave: "seguros", rotulo: "Seguros", grupo_dre: "administrativas" } } }, deps);
    const k2 = await s.salvar({ entidade: "categoria", id: k.id, autor, corpo: { versao: k.versao, campos: { rotulo: "Seguros e garantias", ativo: false } } }, deps);
    assert.equal(k2.ativo, false);
    const d = await s.dados(deps);
    assert.equal(d.categorias.length, 18);
    assert.ok(d.categorias.some((x) => x.chave === "seguros" && x.rotulo === "Seguros e garantias"));
    await assert.rejects(s.excluir({ entidade: "categoria", id: k.id, versao: k2.versao, autor }, deps), /desative/);
    assert.equal((await s.historico({ entidade: "categoria", id: k.id }, deps)).length, 2);
  });

  test("parcela: pagamento parcial informado sem tocar a situação original", async () => {
    const d = await s.dados(deps);
    const p = d.parcelas.find((x) => x.categoria !== "pago");
    const salvo = await s.salvar({ entidade: "parcela", id: p.id, autor, corpo: { versao: p.versao, campos: { valor_pago: "1,50", data_pagamento: "2026-12-01" } } }, deps);
    assert.equal(Number(salvo.valor_pago), 1.5);
    assert.equal(salvo.situacao, p.situacao, "situação original preservada");
    await assert.rejects(s.salvar({ entidade: "parcela", id: p.id, autor, corpo: { versao: salvo.versao, campos: { valor_pago: -1 } } }, deps), /negativo/);
  });

  test("cópia de mês leva tipo e categoria, nunca pagamento nem canceladas; exportação do mês ignora canceladas", async () => {
    await s.salvar({ entidade: "despesa", autor, corpo: { campos: { mes: "2027-01", descricao: "Contabilidade", valor_estimado: 50, tipo: "administrativa", categoria: "contabilidade", valor_pago: 50, data_pagamento: "2027-01-05" } } }, deps);
    const r = await s.copiarDespesas({ corpo: { de: "2027-01", para: "2027-02" }, autor }, deps);
    assert.equal(r.copiadas, 1);
    const fev = (await s.dados(deps)).despesas.filter((x) => x.mes === "2027-02-01");
    assert.equal(fev[0].tipo, "administrativa"); assert.equal(fev[0].categoria, "contabilidade"); assert.equal(fev[0].valor_pago, null); assert.equal(fev[0].data_pagamento, null);
    const x = await s.exportarMes({ mes: "2026-12" }, deps);
    const dez = (await s.dados(deps)).despesas.filter((y) => y.mes === "2026-12-01");
    assert.equal(x.despesas, dez.filter((y) => !y.cancelada_em).length);
  });
});
