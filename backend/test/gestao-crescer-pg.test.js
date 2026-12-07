// Gestão Crescer contra um Postgres LOCAL e DESCARTÁVEL com a migration 176 REAL (funções, checks, histórico somente
// inserção, grants). Serviço real; planilha SINTÉTICA (nenhum dado real).
//   CHECKLIST_PERFIL_PG_URL=postgresql://postgres@127.0.0.1:<porta>/postgres node --test test/gestao-crescer-pg.test.js
// Sem a variável (ou com host não local) o arquivo é PULADO — não é falha.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { motivoPular, criarBancoDescartavel, sql, psqlSync } from "./helpers/pg-descartavel.js";
import { criarClientePg } from "./helpers/pg-supabase-mini.js";
import { planilhaSintetica } from "./helpers/gestaoCrescerPlanilha.js";
import * as s from "../src/modules/gestao-crescer/service.js";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MIGRACAO = path.join(RAIZ, "database/migrations/176_gestao_crescer.sql");
const MIGRACAO_177 = path.join(RAIZ, "database/migrations/177_gestao_crescer_2.sql");
const ROLLBACK = path.join(RAIZ, "database/migrations/176_rollback.sql");
const U1 = "11111111-1111-4111-8111-111111111111";
const autor = { id: U1, nome: "Equipe Adm", email: "adm@exemplo.test" };

let banco, deps, auditoria;
const corpoArquivo = () => ({ arquivoNome: "relatorio-teste.xlsx", conteudoBase64: planilhaSintetica().toString("base64") });

describe("Gestão Crescer (Postgres local + migration 176)", { skip: motivoPular }, () => {
  before(() => {
    banco = criarBancoDescartavel("gc176");
    sql(banco.url, `create extension if not exists pgcrypto;
      do $$ begin create role anon; exception when duplicate_object then null; end $$;
      do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
      do $$ begin create role service_role; exception when duplicate_object then null; end $$;
      create table perfis (id uuid primary key, nome text, email text);
      create table painel_administrativo_usuarios (usuario_id uuid primary key, ativo boolean default true);
      create function set_updated_at() returns trigger language plpgsql as $f$ begin new.updated_at = now(); return new; end $f$;
      insert into perfis values ('${U1}', 'Equipe Adm', 'adm@exemplo.test');
      -- Como no Supabase: tudo o que for criado em public nasce concedido a anon/authenticated (privilégio padrão).
      -- A 176 precisa REVOGAR isso explicitamente; o teste de grants abaixo prova que revoga.
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
      alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
      grant usage on schema public to anon, authenticated, service_role;`);
    sql(banco.url, null, { arquivo: MIGRACAO });
    sql(banco.url, null, { arquivo: MIGRACAO_177 });
    auditoria = [];
    deps = { supabase: criarClientePg(banco.url), auditar: async (e) => { auditoria.push(e); } };
  });
  after(() => banco?.derrubar());

  test("prévia não grava; aplicação grava tudo; reaplicar o mesmo arquivo não duplica", async () => {
    const previa = await s.previaImportacao({ corpo: corpoArquivo() }, deps);
    assert.equal(previa.resumo.contagens.parcelas, 8);
    assert.equal(previa.plano.status.parcelas.novo, 8);
    assert.equal(previa.jaImportado, null);
    assert.equal((await s.dados(deps)).parcelas.length, 0, "a prévia não grava nada");

    await assert.rejects(s.aplicarImportacao({ corpo: { ...corpoArquivo(), arquivoSha256: "0".repeat(64) }, autor }, deps), /mudou desde a prévia/);
    const r = await s.aplicarImportacao({ corpo: { ...corpoArquivo(), arquivoSha256: previa.arquivo.sha256 }, autor }, deps);
    assert.deepEqual(r.criados, { clientes: 2, contratos: 2, empresas: 3, parcelas: 8, despesas: 3, conferencias: 3 });
    assert.equal(auditoria.at(-1).acao, "gestao_crescer.importacao_aplicada");

    const d = await s.dados(deps);
    assert.equal(d.parcelas.length, 8); assert.equal(d.despesas.length, 3); assert.equal(d.conferencias.length, 3);
    const p = d.parcelas.find((x) => x.origem.celula === "A10");
    assert.equal(p.situacao, " PAGO 20/10/2026"); assert.equal(p.vencimento_texto, "Entrada 15/10/2026"); assert.equal(p.categoria, "pago");
    assert.ok(p.importacao_id, "origem do registro aponta para a importação");

    const previa2 = await s.previaImportacao({ corpo: corpoArquivo() }, deps);
    assert.ok(previa2.jaImportado, "avisa que o mesmo arquivo já foi importado");
    assert.equal(previa2.plano.status.parcelas.novo, 0); assert.equal(previa2.plano.status.parcelas.existente, 8);
    const r2 = await s.aplicarImportacao({ corpo: { ...corpoArquivo(), arquivoSha256: previa.arquivo.sha256 }, autor }, deps);
    assert.deepEqual(r2.criados, { clientes: 0, contratos: 0, empresas: 0, parcelas: 0, despesas: 0, conferencias: 0 });
    assert.equal((await s.dados(deps)).parcelas.length, 8, "nenhuma duplicata");
  });

  test("edição grava histórico (antes/depois, usuário, data) e respeita a versão", async () => {
    const d = await s.dados(deps);
    const p = d.parcelas.find((x) => x.origem.celula === "A7");
    const salvo = await s.salvar({ entidade: "parcela", id: p.id, corpo: { campos: { situacao: "BOLETO ENVIADO", valor: "3.050,00" }, versao: p.versao }, autor }, deps);
    assert.equal(salvo.versao, p.versao + 1); assert.equal(Number(salvo.valor), 3050); assert.equal(salvo.categoria, "enviado");
    const h = await s.historico({ entidade: "parcela", id: p.id }, deps);
    assert.equal(h[0].acao, "editado"); assert.equal(h[0].ator_nome, "Equipe Adm");
    assert.deepEqual(h[0].antes, { situacao: null, valor: 3000 }); assert.deepEqual(h[0].depois, { situacao: "BOLETO ENVIADO", valor: 3050 });
    await assert.rejects(s.salvar({ entidade: "parcela", id: p.id, corpo: { campos: { situacao: "X" }, versao: p.versao }, autor }, deps), (e) => e.statusCode === 409);
    // reimportar depois da edição não desfaz a edição
    await s.aplicarImportacao({ corpo: { ...corpoArquivo(), arquivoSha256: (await s.previaImportacao({ corpo: corpoArquivo() }, deps)).arquivo.sha256 }, autor }, deps);
    assert.equal((await s.dados(deps)).parcelas.find((x) => x.id === p.id).situacao, "BOLETO ENVIADO");
  });

  test("campos fora da lista e valores inválidos são recusados pelo banco também", async () => {
    const r = await deps.supabase.rpc("gc_salvar", { p_entidade: "parcela", p_id: null, p_campos: { origem_chave: "x" }, p_versao: null, p_ator: U1, p_ator_nome: "x" });
    assert.match(r.error.message, /GC_CAMPO_INVALIDO/);
    const e = (await s.dados(deps)).empresas[0];
    await assert.rejects(s.salvar({ entidade: "empresa", id: e.id, corpo: { campos: { cnpj: "123" }, versao: e.versao }, autor }, deps), /14 dígitos/);
  });

  test("cliente, contrato, empresa e cronograma novos; exclusão em cascata com histórico", async () => {
    const cli = await s.salvar({ entidade: "cliente", corpo: { campos: { nome: "Cliente Novo" } }, autor }, deps);
    const ctr = await s.salvar({ entidade: "contrato", corpo: { campos: { cliente_id: cli.id, descricao: "Contrato teste", valor_contratado: "12.000,00", qtd_lojas: 1 } }, autor }, deps);
    const emp = await s.salvar({ entidade: "empresa", corpo: { campos: { contrato_id: ctr.id, razao_social: "Empresa Nova LTDA", cnpj: "00.000.000/0001-91" } }, autor }, deps);
    const { parcelas } = await s.inserirParcelas({ empresaId: emp.id, corpo: { cronograma: { quantidade: 12, primeiroVencimento: "2026-12-05", valorTotal: 12000 } }, autor }, deps);
    assert.equal(parcelas.length, 12); assert.equal(parcelas[11].vencimento, "2027-11-05");
    assert.equal(Math.round(parcelas.reduce((s2, p) => s2 + Number(p.valor) * 100, 0)), 1200000);
    const x = await s.excluir({ entidade: "contrato", id: ctr.id, versao: ctr.versao, autor }, deps);
    assert.deepEqual(x.excluidos, { contratos: 0, empresas: 1, parcelas: 12 });
    const d = await s.dados(deps);
    assert.ok(!d.contratos.some((k) => k.id === ctr.id)); assert.ok(!d.parcelas.some((p) => p.empresa_id === emp.id));
    const h = await s.historico({ entidade: "contrato", id: ctr.id }, deps);
    assert.equal(h[0].acao, "excluido"); assert.equal(h[0].antes.descricao, "Contrato teste");
  });

  test("despesas: copiar mês não copia pagamento e não duplica", async () => {
    const r = await s.copiarDespesas({ corpo: { de: "2026-12", para: "2027-01" }, autor }, deps);
    assert.deepEqual(r, { copiadas: 3, ignoradas: 0 });
    assert.deepEqual(await s.copiarDespesas({ corpo: { de: "2026-12", para: "2027-01" }, autor }, deps), { copiadas: 0, ignoradas: 3 });
    const jan = (await s.dados(deps)).despesas.filter((x) => x.mes === "2027-01-01");
    assert.equal(jan.length, 3); assert.ok(jan.every((x) => x.valor_pago == null && x.situacao == null));
    const desp = jan[0];
    const ed = await s.salvar({ entidade: "despesa", id: desp.id, corpo: { campos: { valor_pago: "1.500,25", situacao: "PAGO" }, versao: desp.versao }, autor }, deps);
    assert.equal(Number(ed.valor_pago), 1500.25);
    await s.excluir({ entidade: "despesa", id: ed.id, versao: ed.versao, autor }, deps);
    assert.equal((await s.dados(deps)).despesas.filter((x) => x.mes === "2027-01-01").length, 2);
  });

  test("conferência: marcar como conferida; histórico é somente inserção", async () => {
    const c = (await s.dados(deps)).conferencias[0];
    const ok = await s.salvar({ entidade: "conferencia", id: c.id, corpo: { campos: { status: "conferida" }, versao: c.versao }, autor }, deps);
    assert.equal(ok.status, "conferida");
    assert.ok(!psqlSync(banco.url, "update gc_historico set ator_nome = 'x'").ok);
    assert.ok(!psqlSync(banco.url, "delete from gc_historico").ok);
  });

  test("banco: anon e authenticated não leem nem executam nada", () => {
    for (const papel of ["anon", "authenticated"]) {
      assert.ok(!psqlSync(banco.url, `set role ${papel}; select count(*) from gc_parcelas;`).ok, `${papel} select`);
      assert.ok(!psqlSync(banco.url, `set role ${papel}; select gc_dados();`).ok, `${papel} rpc`);
      assert.ok(!psqlSync(banco.url, `set role ${papel}; select gc_estado_importacao();`).ok, `${papel} estado`);
      assert.ok(!psqlSync(banco.url, `set role ${papel}; select gc_salvar('cliente', null, '{"nome":"x"}', null, null, 'x');`).ok, `${papel} escrita`);
      assert.ok(!psqlSync(banco.url, `set role ${papel}; insert into gc_clientes (nome) values ('x');`).ok, `${papel} insert direto`);
      for (const f of ["gc_aplicar_importacao('{}'::jsonb, null, null)", "gc_excluir('cliente', gen_random_uuid(), 1, null, null)", "gc_copiar_despesas('2026-01-01', '2026-02-01', null, null)"]) {
        assert.ok(!psqlSync(banco.url, `set role ${papel}; select ${f};`).ok, `${papel} ${f}`);
      }
      assert.ok(!psqlSync(banco.url, `set role ${papel}; select nextval('gc_historico_id_seq');`).ok, `${papel} sequência`);
    }
    assert.equal(sql(banco.url, "select bool_and(relrowsecurity) from pg_class where relname like 'gc\\_%' and relkind = 'r'"), "t");
    assert.equal(sql(banco.url, "select count(*) from pg_policies where tablename like 'gc\_%'"), "0", "sem policy: só o backend (service_role) acessa");
    assert.equal(sql(banco.url, "select count(*) from pg_proc where proname like 'gc\_%' and prosecdef"), "0", "nenhuma função security definer");
    assert.ok(psqlSync(banco.url, "set role service_role; select count(*) from gc_parcelas; select gc_dados();").ok, "service_role (backend) continua com acesso");
  });

  test("exportação Excel do mês: abas Resumo/Cobranças/Despesas com os totais das telas", async () => {
    const XLSX = (await import("xlsx")).default;
    const r = await s.exportarMes({ mes: "2026-12" }, deps);
    const wb = XLSX.read(Buffer.from(r.conteudoBase64, "base64"), { type: "buffer" });
    assert.deepEqual(wb.SheetNames, ["Resumo", "Cobranças", "Despesas"]);
    const cob = XLSX.utils.sheet_to_json(wb.Sheets["Cobranças"]);
    assert.equal(cob.at(-1).Vencimento, "TOTAL");
    const linhas = cob.slice(0, -1);
    assert.equal(linhas.length, r.cobrancas);
    assert.equal(Math.round(linhas.reduce((a, x) => a + x.Valor * 100, 0)) / 100, cob.at(-1).Valor);
    assert.ok(linhas.every((x) => x["Situação informada"] !== undefined));
    const desp = XLSX.utils.sheet_to_json(wb.Sheets["Despesas"]);
    assert.equal(desp.at(-1).Descrição, "TOTAL");
  });

  test("rollback (177 e depois 176) remove só o que as migrations criaram e elas reaplicam", () => {
    sql(banco.url, null, { arquivo: path.join(RAIZ, "database/migrations/177_rollback.sql") });
    assert.equal(sql(banco.url, "select count(*) from pg_class where relname = 'gc_categorias'"), "0");
    assert.equal(sql(banco.url, "select count(*) from information_schema.columns where table_name = 'gc_despesas' and column_name = 'tipo'"), "0");
    sql(banco.url, null, { arquivo: ROLLBACK });
    assert.equal(sql(banco.url, "select count(*) from pg_class where relname like 'gc\\_%' and relkind = 'r'"), "0");
    assert.equal(sql(banco.url, "select count(*) from perfis"), "1");
    sql(banco.url, null, { arquivo: MIGRACAO });
    sql(banco.url, null, { arquivo: MIGRACAO_177 });
  });
});
