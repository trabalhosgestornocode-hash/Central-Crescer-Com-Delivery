// Gestão Crescer — REIMPORTAÇÃO contra Postgres LOCAL descartável com a migration 176 real (planilha SINTÉTICA).
// Cenários: mesmo arquivo; cabeçalho alterado; cliente alterado; valor e vencimento alterados; edição da equipe
// preservada; contratos semelhantes do mesmo cliente (ambíguo → pendência; "importar como novo"); registros excluídos
// nunca recriados; datas com ano deduzido.
//   CHECKLIST_PERFIL_PG_URL=postgresql://postgres@127.0.0.1:<porta>/postgres node --test test/gestao-crescer-reimportacao-pg.test.js
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { motivoPular, criarBancoDescartavel, sql } from "./helpers/pg-descartavel.js";
import { criarClientePg } from "./helpers/pg-supabase-mini.js";
import { planilhaSintetica } from "./helpers/gestaoCrescerPlanilha.js";
import XLSX from "xlsx";
import * as s from "../src/modules/gestao-crescer/service.js";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MIGRACAO = path.join(RAIZ, "database/migrations/176_gestao_crescer.sql");
const MIGRACAO_177 = path.join(RAIZ, "database/migrations/177_gestao_crescer_2.sql");
const U1 = "11111111-1111-4111-8111-111111111111";
const autor = { id: U1, nome: "Equipe Adm", email: "adm@exemplo.test" };
let banco, deps;

const corpo = (opcoes = {}, extra = {}) => ({ arquivoNome: "relatorio.xlsx", conteudoBase64: planilhaSintetica(opcoes).toString("base64"), ...extra });
// Arquivo com UM contrato novo cujas empresas já existem em outros contratos (sem data/valor/cronograma em comum).
function planilhaOutroContrato() {
  const buf = planilhaSintetica({ semContrato1: true, renovacao: true });
  return { arquivoNome: "outro.xlsx", conteudoBase64: alterarCabecalho(buf, "A21", "15/12/2026 - TERCEIRO CONTRATO NORTE - Contrato 2 lojas: R$30.000,00").toString("base64") };
}
function alterarCabecalho(buf, celula, texto) {
  const wb = XLSX.read(buf, { type: "buffer", cellFormula: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  ws[celula] = { t: "s", v: texto };
  for (const r of [23, 24, 27, 28]) ws[`C${r}`] = { t: "n", v: 7500 };
  for (const [r, v] of [[23, 46050], [24, 46081], [27, 46055], [28, 46086]]) ws[`B${r}`] = { t: "n", v };
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
}
async function previa(opcoes, extra) { return s.previaImportacao({ corpo: corpo(opcoes, extra) }, deps); }
async function aplicar(opcoes, extra) {
  const p = await previa(opcoes, extra);
  const r = await s.aplicarImportacao({ corpo: { ...corpo(opcoes, extra), arquivoSha256: p.arquivo.sha256 }, autor }, deps);
  return { p, r };
}
const contar = async () => { const d = await s.dados(deps); return { contratos: d.contratos.length, empresas: d.empresas.length, parcelas: d.parcelas.length, despesas: d.despesas.length, clientes: d.clientes.length, pendentes: d.conferencias.filter((c) => c.status === "pendente").length, d }; };
const zero = { clientes: 0, contratos: 0, empresas: 0, parcelas: 0, despesas: 0 };
const novos = (st) => Object.fromEntries(Object.entries(st).map(([k, v]) => [k, v.novo]));

describe("Gestão Crescer — reimportação (Postgres local + 176)", { skip: motivoPular }, () => {
  before(() => {
    banco = criarBancoDescartavel("gc176r");
    sql(banco.url, `create extension if not exists pgcrypto;
      do $$ begin create role anon; exception when duplicate_object then null; end $$;
      do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
      do $$ begin create role service_role; exception when duplicate_object then null; end $$;
      create table perfis (id uuid primary key, nome text, email text);
      create function set_updated_at() returns trigger language plpgsql as $f$ begin new.updated_at = now(); return new; end $f$;
      insert into perfis values ('${U1}', 'Equipe Adm', 'adm@exemplo.test');`);
    sql(banco.url, null, { arquivo: MIGRACAO });
    sql(banco.url, null, { arquivo: MIGRACAO_177 });
    deps = { supabase: criarClientePg(banco.url), auditar: async () => {} };
  });
  after(() => banco?.derrubar());

  test("1ª importação: tudo novo; datas com ano deduzido marcadas", async () => {
    const { p, r } = await aplicar();
    assert.deepEqual(novos(p.plano.status), { clientes: 2, contratos: 2, empresas: 3, parcelas: 8, despesas: 3 });
    assert.equal(r.criados.parcelas, 8);
    const { d } = await contar();
    const deduzida = d.parcelas.find((x) => x.origem.celula === "A11");
    assert.equal(deduzida.data_pagamento, "2026-11-17"); assert.equal(deduzida.data_pagamento_deduzida, true);
    assert.equal(d.parcelas.filter((x) => x.data_pagamento_deduzida).length, 1, "só a data sem ano é deduzida");
  });

  test("mesmo arquivo: tudo 'já existe', nada criado, nenhuma pendência nova", async () => {
    const antes = await contar();
    const { p, r } = await aplicar();
    assert.deepEqual(novos(p.plano.status), zero);
    assert.equal(p.plano.status.parcelas.existente, 8);
    assert.equal(r.criados.conferencias, 0);
    const depois = await contar();
    assert.deepEqual([depois.contratos, depois.parcelas, depois.pendentes], [antes.contratos, antes.parcelas, antes.pendentes]);
  });

  test("cabeçalho do contrato alterado: reconhecido pelas empresas + valor; não duplica; pendência informativa uma vez só", async () => {
    const op = { cabecalho1: "LOJAS EXEMPLO NORTE (NOVO NOME) - Contrato 2 lojas: R$18.000,00" };
    const antes = await contar();
    const { p, r } = await aplicar(op);
    assert.deepEqual(novos(p.plano.status), zero);
    assert.equal(p.plano.status.contratos.divergente, 1);
    assert.equal(r.criados.conferencias, 1);
    const depois = await contar();
    assert.equal(depois.contratos, antes.contratos);
    assert.ok(depois.d.contratos.some((k) => k.descricao === "LOJAS EXEMPLO NORTE - SR TESTE - Contrato 2 lojas: R$18.000,00"), "texto do sistema mantido");
    assert.equal((await aplicar(op)).r.criados.conferencias, 0, "a mesma divergência não gera outra pendência");
  });

  test("nome do cliente alterado: não cria cliente; divergência sinalizada", async () => {
    const antes = await contar();
    const { p } = await aplicar({ clienteNorte: "GRUPO NORTE RENOMEADO" });
    assert.equal(p.plano.status.clientes.novo, 0); assert.equal(p.plano.status.clientes.divergente, 1);
    assert.equal((await contar()).clientes, antes.clientes);
  });

  test("valor e vencimento alterados: sistema mantido, pendência criada; edição da equipe preservada sem pendência", async () => {
    const { p, r } = await aplicar({ valorAlfa3: 3200, vencAlfa3: "2026-12-12" });
    assert.equal(p.plano.status.parcelas.divergente, 1);
    assert.ok(p.plano.itens.some((i) => i.estado === "divergente" && /valor 3200 × 3000; vencimento 2026-12-12 × 2026-12-10/.test(i.descricao)));
    assert.ok(r.criados.conferencias >= 1);
    let { d } = await contar();
    const alfa3 = d.parcelas.find((x) => x.origem.celula === "A7");
    assert.equal(Number(alfa3.valor), 3000); assert.equal(alfa3.vencimento, "2026-12-10");
    // a equipe corrige no sistema; a planilha antiga não "desfaz" nem gera nova pendência
    await s.salvar({ entidade: "parcela", id: alfa3.id, corpo: { campos: { valor: 3200 }, versao: alfa3.versao }, autor }, deps);
    const p2 = await previa({ valorAlfa3: 3000 });
    assert.equal(p2.plano.status.parcelas.divergente, 0);
    ({ d } = await contar());
    assert.equal(Number(d.parcelas.find((x) => x.id === alfa3.id).valor), 3200);
  });

  test("contratos semelhantes do mesmo cliente: renovação no mesmo arquivo do original entra como NOVA, no mesmo cliente", async () => {
    const antes = await contar();
    const { p, r } = await aplicar({ renovacao: true });
    assert.equal(p.plano.status.contratos.novo, 1); assert.equal(p.plano.status.contratos.ambiguo, 0); assert.equal(r.criados.parcelas, 4);
    const depois = await contar();
    assert.equal(depois.contratos, antes.contratos + 1); assert.equal(depois.clientes, antes.clientes, "renovação no cliente já existente");
    const cli = depois.d.contratos.filter((k) => /NORTE/.test(k.descricao)).map((k) => k.cliente_id);
    assert.equal(new Set(cli).size, 1);
    const again = await previa({ renovacao: true });
    assert.deepEqual(novos(again.plano.status), zero); assert.equal(again.plano.status.contratos.ambiguo, 0);
    // com o cabeçalho do original reescrito, o valor/cronograma desempata entre os dois contratos semelhantes
    const ren = await previa({ renovacao: true, cabecalho1: "NORTE — TEXTO REESCRITO - Contrato 2 lojas: R$18.000,00" });
    assert.deepEqual([ren.plano.status.contratos.divergente, ren.plano.status.contratos.novo, ren.plano.status.contratos.ambiguo], [1, 0, 0]);
  });

  test("contrato parecido sem critério de desempate é AMBÍGUO: não importa, vira pendência; 'importar como novo' importa", async () => {
    // cabeçalho novo, mesmas empresas de contratos existentes, sem data/valor/cronograma em comum → não dá para saber
    const op = { semContrato1: true, renovacao: true };
    const dados0 = await contar();
    const renov = dados0.d.contratos.find((k) => /RENOVAÇÃO/.test(k.descricao));
    await s.salvar({ entidade: "contrato", id: renov.id, corpo: { campos: { descricao: "renovação renomeada no sistema" }, versao: renov.versao }, autor }, deps);
    // agora o arquivo traz a renovação com o texto antigo: a chave casa (o texto do SISTEMA é o editado) → existente
    assert.equal((await previa(op)).plano.status.contratos.ambiguo, 0);
    const outro = planilhaOutroContrato();
    const amb = await s.previaImportacao({ corpo: outro }, deps);
    assert.equal(amb.plano.status.contratos.ambiguo, 1);
    assert.match(amb.plano.ambiguos[0].motivo, /mesmas empresas|outro contrato/);
    const r1 = await s.aplicarImportacao({ corpo: { ...outro, arquivoSha256: amb.arquivo.sha256 }, autor }, deps);
    assert.equal(r1.criados.contratos, 0); assert.equal(r1.criados.parcelas, 0);
    assert.ok((await contar()).d.conferencias.some((c) => c.tipo === "reimportacao_ambigua"));
    const chave = amb.plano.ambiguos[0].chave;
    const comoNovo = { ...outro, importarComoNovos: [chave] };
    const p2 = await s.previaImportacao({ corpo: comoNovo }, deps);
    assert.equal(p2.plano.status.contratos.novo, 1);
    const r2 = await s.aplicarImportacao({ corpo: { ...comoNovo, arquivoSha256: p2.arquivo.sha256 }, autor }, deps);
    assert.equal(r2.criados.contratos, 1);
    assert.equal((await s.previaImportacao({ corpo: outro }, deps)).plano.status.contratos.novo, 0, "depois de importado, reconhecido pela chave");
  });

  test("registros excluídos: prévia mostra 'excluído anteriormente' e a aplicação não recria", async () => {
    let { d } = await contar();
    const gama = d.contratos.find((k) => /Fulano/.test(k.descricao));
    await s.excluir({ entidade: "contrato", id: gama.id, versao: gama.versao, autor }, deps);
    const beta3 = d.parcelas.find((x) => x.origem.celula === "A12");
    await s.excluir({ entidade: "parcela", id: beta3.id, versao: beta3.versao, autor }, deps);
    const desp = d.despesas.find((x) => x.descricao === "CONTADOR" && x.mes === "2026-12-01");
    await s.excluir({ entidade: "despesa", id: desp.id, versao: desp.versao, autor }, deps);
    const antes = await contar();
    const { p, r } = await aplicar({ renovacao: true });
    assert.equal(p.plano.status.contratos.excluido, 1);
    assert.equal(p.plano.status.parcelas.excluido, 3, "2 do contrato excluído + 1 parcela excluída");
    assert.equal(p.plano.status.despesas.excluido, 1);
    assert.deepEqual(novos(p.plano.status), zero);
    assert.equal(r.criados.parcelas, 0);
    const depois = await contar();
    assert.deepEqual([depois.contratos, depois.parcelas, depois.despesas], [antes.contratos, antes.parcelas, antes.despesas]);
  });

  test("data deduzida: confirmar e corrigir ficam no histórico; o banco não aceita 'deduzida' sem data", async () => {
    const { d } = await contar();
    const ded = d.parcelas.find((x) => x.data_pagamento_deduzida);
    const ok = await s.salvar({ entidade: "parcela", id: ded.id, corpo: { campos: { data_pagamento_deduzida: false }, versao: ded.versao }, autor }, deps);
    assert.equal(ok.data_pagamento_deduzida, false);
    const h = await s.historico({ entidade: "parcela", id: ded.id }, deps);
    assert.deepEqual([h[0].antes, h[0].depois], [{ data_pagamento_deduzida: true }, { data_pagamento_deduzida: false }]);
    const r = await deps.supabase.rpc("gc_salvar", { p_entidade: "parcela", p_id: ded.id, p_campos: { data_pagamento: null, data_pagamento_deduzida: true }, p_versao: ok.versao, p_ator: U1, p_ator_nome: "x" });
    assert.ok(r.error, "check ck_gc_parcelas_deduzida");
  });
});
