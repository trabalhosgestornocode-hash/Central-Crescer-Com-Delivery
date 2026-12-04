// Gestão Crescer — rotas HTTP pela cadeia REAL do Painel Administrativo (administrativoRouter), com banco falso:
//   * usuário de empresa (sem Painel) não alcança nada; * Painel sem gestao.* também não;
//   * gestao.ver só lê; gestao.editar escreve; gestao.importar importa; * permissões só por SuperAdmin.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import { administrativoRouter } from "../src/modules/administrativo/administrativo.routes.js";
import { errorHandler } from "../src/middlewares/errorHandler.js";

const VAZIO = { clientes: [], contratos: [], empresas: [], parcelas: [{ id: "p", situacao: "BOLETO PAGO", valor: 1, vencimento: "2026-12-10" }], despesas: [], conferencias: [], importacoes: [] };

function bancoFalso(permissoes = {}) {
  const rpcs = [];
  return {
    rpcs,
    from(tabela) {
      const f = {};
      const b = {
        select() { return b; }, eq(k, v) { f[k] = v; return b; }, in() { return b; }, order() { return b; }, limit() { return b; },
        upsert() { return b; },
        maybeSingle: async () => {
          if (tabela === "gc_permissoes") return { data: permissoes[f.usuario_id] ? { permissoes: permissoes[f.usuario_id] } : null, error: null };
          return { data: { usuario_id: f.usuario_id }, error: null };
        },
        then: (ok) => Promise.resolve({ data: tabela === "gc_historico" ? [] : [], error: null }).then(ok),
      };
      return b;
    },
    rpc: async (nome, params) => { rpcs.push([nome, params]); return nome === "gc_dados" ? { data: VAZIO, error: null } : { data: { id: "x", versao: 2, situacao: params?.p_campos?.situacao ?? null }, error: null }; },
  };
}

function servidor(usuario, db) {
  const app = express();
  app.use(express.json());
  app.locals.gestaoCrescerDeps = { supabase: db, auditar: async () => {} };
  app.use((req, _res, next) => { if (usuario) req.user = usuario; next(); });
  app.use("/adm", administrativoRouter);
  app.use(errorHandler);
  return (metodo, caminho, corpo) => new Promise((resolve, reject) => {
    const srv = http.createServer(app).listen(0, "127.0.0.1", () => {
      const req = http.request({ host: "127.0.0.1", port: srv.address().port, path: caminho, method: metodo, headers: corpo ? { "Content-Type": "application/json" } : {} }, (res) => {
        let b = ""; res.on("data", (c) => { b += c; });
        res.on("end", () => { srv.close(); resolve({ status: res.statusCode, json: (() => { try { return JSON.parse(b); } catch { return null; } })() }); });
      });
      req.on("error", (e) => { srv.close(); reject(e); });
      if (corpo) req.write(JSON.stringify(corpo));
      req.end();
    });
  });
}
const ID = "22222222-2222-4222-8222-222222222222";
const u = (id, extra = {}) => ({ id, email: `${id.slice(0, 4)}@exemplo.test`, nome: "Teste", superadmin: false, painelAdministrativo: true, ...extra });
const ROTAS_ESCRITA = [["POST", "/adm/gestao-crescer/registros/cliente", { campos: { nome: "X" } }], ["PUT", `/adm/gestao-crescer/registros/parcela/${ID}`, { campos: { situacao: "PG" }, versao: 1 }],
  ["DELETE", `/adm/gestao-crescer/registros/despesa/${ID}?versao=1`], ["POST", "/adm/gestao-crescer/despesas/copiar", { de: "2026-11", para: "2026-12" }]];

describe("Gestão Crescer — permissões efetivas no backend", () => {
  test("conta de empresa (sem Painel Administrativo) recebe 403 em tudo", async () => {
    const chamar = servidor(u(ID, { painelAdministrativo: false }), bancoFalso());
    for (const [m, p, c] of [["GET", "/adm/gestao-crescer/dados"], ["GET", "/adm/gestao-crescer/eu"], ...ROTAS_ESCRITA]) {
      const r = await chamar(m, p, c);
      assert.equal(r.status, 403, `${m} ${p}`);
    }
  });

  test("Painel sem permissão gestao.*: 403 nos dados, escrita, importação e permissões", async () => {
    const db = bancoFalso();
    const chamar = servidor(u(ID), db);
    assert.deepEqual((await chamar("GET", "/adm/gestao-crescer/eu")).json.data.permissoes, []);
    for (const [m, p, c] of [["GET", "/adm/gestao-crescer/dados"], ["GET", `/adm/gestao-crescer/historico/parcela/${ID}`], ...ROTAS_ESCRITA,
      ["POST", "/adm/gestao-crescer/importacoes/previa", { arquivoNome: "a.xlsx", conteudoBase64: "UEs=" }], ["GET", "/adm/gestao-crescer/permissoes"],
      ["GET", "/adm/gestao-crescer/exportacao?mes=2026-12"]]) {
      const r = await chamar(m, p, c);
      assert.equal(r.status, 403, `${m} ${p}`);
    }
    assert.equal(db.rpcs.length, 0, "nenhuma função do banco foi chamada");
  });

  test("gestao.ver lê, mas não escreve nem importa", async () => {
    const db = bancoFalso({ [ID]: ["gestao.ver"] });
    const chamar = servidor(u(ID), db);
    const r = await chamar("GET", "/adm/gestao-crescer/dados");
    assert.equal(r.status, 200);
    assert.equal(r.json.data.parcelas[0].categoria, "pago");
    for (const [m, p, c] of ROTAS_ESCRITA) assert.equal((await chamar(m, p, c)).status, 403, `${m} ${p}`);
    assert.equal((await chamar("POST", "/adm/gestao-crescer/importacoes", { arquivoNome: "a.xlsx", conteudoBase64: "UEs=" })).status, 403);
    const x = await chamar("GET", "/adm/gestao-crescer/exportacao?mes=2026-12");
    assert.equal(x.status, 200, "quem vê pode exportar o mês (auditado)");
    assert.equal(x.json.data.arquivoNome, "gestao-crescer-2026-12.xlsx");
    assert.equal((await chamar("GET", "/adm/gestao-crescer/exportacao?mes=dezembro")).status, 400);
  });

  test("gestao.editar escreve (e passa autor e versão ao banco)", async () => {
    const db = bancoFalso({ [ID]: ["gestao.editar"] });
    const chamar = servidor(u(ID), db);
    const r = await chamar("PUT", `/adm/gestao-crescer/registros/parcela/${ID}`, { campos: { situacao: "BOLETO PAGO" }, versao: 3 });
    assert.equal(r.status, 200);
    const [nome, params] = db.rpcs.at(-1);
    assert.equal(nome, "gc_salvar"); assert.equal(params.p_versao, 3); assert.equal(params.p_ator, ID);
    assert.equal((await chamar("GET", "/adm/gestao-crescer/dados")).status, 200, "editar implica ver");
    assert.equal((await chamar("PUT", `/adm/gestao-crescer/registros/organizacao/${ID}`, { campos: {}, versao: 1 })).status, 404);
  });

  test("permissões: só SuperAdmin lista e concede", async () => {
    const chamar = servidor(u(ID, { superadmin: true }), bancoFalso());
    assert.deepEqual((await chamar("GET", "/adm/gestao-crescer/eu")).json.data.permissoes.sort(), ["gestao.editar", "gestao.importar", "gestao.ver"]);
    assert.equal((await chamar("GET", "/adm/gestao-crescer/permissoes")).status, 200);
    const r = await chamar("PUT", `/adm/gestao-crescer/permissoes/${ID}`, { permissoes: ["gestao.ver", "site.qualquer"] });
    assert.equal(r.status, 200); assert.deepEqual(r.json.data.permissoes, ["gestao.ver"]);
  });
});
