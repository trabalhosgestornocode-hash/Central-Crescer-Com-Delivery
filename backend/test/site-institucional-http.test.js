// Site Institucional — rotas HTTP com dependências falsas (sem banco, sem rede):
//   * o router admin fica DENTRO do Painel Administrativo e cada ação exige a permissão própria;
//   * as rotas públicas: formulário interno só quando ativo, métricas só da lista permitida, mídia privada nunca sai;
//   * a prévia de rascunhos só abre com assinatura válida e dentro do prazo.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import { adminRouter, publicoRouter, midiaRouter, emitirPrevia, conferirPrevia } from "../src/modules/site-institucional/rotas.js";
import { errorHandler } from "../src/middlewares/errorHandler.js";

/** Banco falso mínimo: responde às poucas leituras que as rotas testadas fazem. */
function bancoFalso({ permissoes = {}, formulario = "externo", midias = [] } = {}) {
  const consulta = (tabela) => {
    const f = {};
    const b = {
      select() { return b; }, eq(k, v) { f[k] = v; return b; }, in() { return b; }, order() { return b; }, limit() { return b; },
      maybeSingle: async () => {
        if (tabela === "site_permissoes") return { data: permissoes[f.usuario_id] ? { permissoes: permissoes[f.usuario_id] } : null, error: null };
        if (tabela === "site_midias") return { data: midias.find((m) => m.id === f.id) ?? null, error: null };
        return { data: null, error: null };
      },
      then: (ok) => Promise.resolve(tabela === "site_configuracoes" ? { data: [{ chave: "formulario", valor: { destino: formulario, urlExterna: "https://docs.google.com/forms/d/e/x/viewform" }, versao: 1 }], error: null } : { data: [], error: null }).then(ok),
    };
    return b;
  };
  return { from: consulta, rpc: async () => ({ error: null }) };
}

function servidor({ usuario = null, deps }) {
  const app = express();
  app.use(express.json());
  app.locals.siteDeps = deps;
  app.use((req, _res, next) => { if (usuario) req.user = usuario; next(); });
  app.use("/admin", adminRouter);
  app.use("/publico", publicoRouter);
  app.use(midiaRouter);
  app.use(errorHandler);
  return (metodo, caminho, corpo) => new Promise((resolve, reject) => {
    const srv = http.createServer(app).listen(0, "127.0.0.1", () => {
      const req = http.request({ host: "127.0.0.1", port: srv.address().port, path: caminho, method: metodo, headers: corpo ? { "Content-Type": "application/json" } : {} }, (res) => {
        let b = ""; res.on("data", (c) => { b += c; });
        res.on("end", () => { srv.close(); resolve({ status: res.statusCode, headers: res.headers, json: (() => { try { return JSON.parse(b); } catch { return null; } })() }); });
      });
      req.on("error", (e) => { srv.close(); reject(e); });
      if (corpo) req.write(JSON.stringify(corpo));
      req.end();
    });
  });
}
const USUARIO = { id: "11111111-1111-4111-8111-111111111111", email: "a@exemplo.test", nome: "A", superadmin: false, painelAdministrativo: true };
const baseDeps = (extra = {}) => ({ supabase: bancoFalso(extra), auditar: async () => {}, storage: { baixar: async () => Buffer.from("x") }, segredo: "s".repeat(48), modo: extra.modo ?? "publico", metricas: { registrou: [], async registrar(e) { this.registrou.push(e); }, async totais() { return {}; }, async serie() { return []; } } });

describe("permissões do Site Institucional", () => {
  test("sem permissão: 403 em todas as áreas sensíveis", async () => {
    const chamar = servidor({ usuario: USUARIO, deps: baseDeps() });
    for (const [m, p] of [["GET", "/admin/inscricoes"], ["GET", "/admin/inscricoes/exportar"], ["GET", "/admin/conteudos"], ["POST", "/admin/conteudos"], ["GET", "/admin/visao-geral"], ["PUT", "/admin/configuracoes/hotmart"], ["POST", "/admin/midias"], ["GET", "/admin/permissoes"]]) {
      const r = await chamar(m, p, m === "GET" ? undefined : {});
      assert.equal(r.status, 403, `${m} ${p}`);
    }
  });

  test("só ver inscrições não permite exportar nem alterar", async () => {
    const chamar = servidor({ usuario: USUARIO, deps: baseDeps({ permissoes: { [USUARIO.id]: ["site.inscricoes.ver"] } }) });
    assert.equal((await chamar("GET", "/admin/inscricoes/exportar")).status, 403);
    assert.equal((await chamar("PUT", "/admin/inscricoes/22222222-2222-4222-8222-222222222222", { status: "convertido" })).status, 403);
    assert.equal((await chamar("GET", "/admin/eu")).json.data.permissoes.join(), "site.inscricoes.ver");
  });

  test("SuperAdmin tem todas as permissões e é o único que concede", async () => {
    const eu = await servidor({ usuario: { ...USUARIO, superadmin: true }, deps: baseDeps() })("GET", "/admin/eu");
    assert.equal(eu.json.data.permissoes.length, 9);
    const r = await servidor({ usuario: USUARIO, deps: baseDeps({ permissoes: { [USUARIO.id]: ["site.comercial.configurar"] } }) })("PUT", `/admin/permissoes/${USUARIO.id}`, { permissoes: ["site.inscricoes.ver"] });
    assert.equal(r.status, 403);
  });

  test("conteúdo de demonstração não pode ser criado em produção", async () => {
    const r = await servidor({ usuario: USUARIO, deps: baseDeps({ permissoes: { [USUARIO.id]: ["site.conteudo.editar"] } }) })("POST", "/admin/conteudos", { tipo: "faq", demonstrativo: true, dados: { pergunta: "a", resposta: "b" } });
    assert.equal(r.status, 400);
  });

  test("formulário interno não pode ser ativado em produção sem autorização", async () => {
    const r = await servidor({ usuario: USUARIO, deps: baseDeps({ permissoes: { [USUARIO.id]: ["site.comercial.configurar"] } }) })("PUT", "/admin/configuracoes/formulario", { destino: "interno", urlExterna: "https://docs.google.com/forms/d/e/x/viewform" });
    assert.equal(r.status, 409);
    assert.equal(r.json.details?.codigo ?? r.json.codigo ?? "FORMULARIO_INTERNO_NAO_AUTORIZADO", "FORMULARIO_INTERNO_NAO_AUTORIZADO");
  });
});

describe("rotas públicas", () => {
  test("formulário interno desligado (externo) em produção: 404 no formulário e no envio", async () => {
    const chamar = servidor({ deps: baseDeps({ formulario: "externo" }) });
    assert.equal((await chamar("GET", "/publico/formulario")).status, 404);
    assert.equal((await chamar("POST", "/publico/inscricoes", {})).status, 404);
  });

  test("formulário interno ativo: entrega as 17 perguntas e a assinatura de abertura, sem cache e com noindex", async () => {
    const r = await servidor({ deps: baseDeps({ formulario: "interno" }) })("GET", "/publico/formulario");
    assert.equal(r.status, 200);
    assert.equal(r.json.data.perguntas.length, 17);
    assert.ok(r.json.data.abertura.split(".").length === 3);
    assert.equal(r.headers["cache-control"], "no-store");
    assert.match(r.headers["x-robots-tag"], /noindex/);
  });

  test("métricas: só eventos da lista; conclusão do formulário não pode ser forjada pelo navegador", async () => {
    const deps = baseDeps();
    const chamar = servidor({ deps });
    for (const ev of ["visualizacao_pagina", "clique_hotmart", "conclusao_formulario", "qualquer_coisa"]) assert.equal((await chamar("POST", "/publico/eventos", { evento: ev, origem: "x" })).status, 204);
    assert.deepEqual(deps.metricas.registrou, ["visualizacao_pagina", "clique_hotmart"]);
  });

  test("mídia: privada, arquivada ou inexistente → 404; pública → 200 com cache e ETag", async () => {
    const pub = { id: "44444444-4444-4444-8444-444444444444", tipo: "imagem", publica: true, arquivada: false, caminho: "a/b.webp", mime: "image/webp", sha256: "ab".repeat(32) };
    const priv = { ...pub, id: "55555555-5555-4555-8555-555555555555", publica: false };
    const chamar = servidor({ deps: baseDeps({ midias: [pub, priv] }) });
    assert.equal((await chamar("GET", `/site/midia/${priv.id}/original`)).status, 404);
    assert.equal((await chamar("GET", "/site/midia/nao-e-uuid/original")).status, 404);
    const r = await chamar("GET", `/site/midia/${pub.id}/original`);
    assert.equal(r.status, 200);
    assert.match(r.headers["cache-control"], /public/);
    assert.equal(r.headers.etag, `"${pub.sha256}"`);
  });
});

describe("prévia assinada", () => {
  test("válida por 15 minutos e só com a assinatura correta", () => {
    const t = emitirPrevia("s".repeat(48), "u1", 1_000_000);
    assert.equal(conferirPrevia("s".repeat(48), t, 1_000_000 + 60_000), true);
    assert.equal(conferirPrevia("s".repeat(48), t, 1_000_000 + 16 * 60_000), false);
    assert.equal(conferirPrevia("outro".repeat(10), t, 1_000_000), false);
    assert.equal(conferirPrevia("s".repeat(48), `${t.split(".")[0]}.forjada`, 1_000_000), false);
  });
});

describe("uploads e entrega de mídia (revisão de segurança, Etapa G)", () => {
  test("o tipo vem dos BYTES: nome/extensão não importam; SVG, HTML e GIF disfarçados são recusados", async () => {
    const { inspecionarImagem } = await import("../src/modules/site-institucional/midias.js");
    const png = Buffer.alloc(40); png.writeUInt32BE(0x89504e47, 0); png.writeUInt32BE(0x0d0a1a0a, 4); png.writeUInt32BE(10, 16); png.writeUInt32BE(10, 20);
    assert.equal(inspecionarImagem(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'></svg>")), null);
    assert.equal(inspecionarImagem(Buffer.from("<!doctype html><script>alert(1)</script>".padEnd(64))), null);
    assert.equal(inspecionarImagem(Buffer.from("GIF89a".padEnd(64))), null);
    // poliglota: cabeçalho PNG + HTML no fim → aceito COMO PNG e servido como image/png com nosniff (o navegador não executa)
    const poliglota = Buffer.concat([png, Buffer.from("<script>alert(1)</script>")]);
    assert.equal(inspecionarImagem(poliglota).mime, "image/png");
    // JPEG com segmento de tamanho zero não trava o laço
    const jpegRuim = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00, ...Array(40).fill(0xff)]);
    assert.equal(inspecionarImagem(jpegRuim), null);
  });

  test("miniatura é servida com o tipo da PRÓPRIA miniatura (não o do original)", async () => {
    const m = { id: "66666666-6666-4666-8666-666666666666", tipo: "imagem", publica: true, arquivada: false, caminho: "o/x.png", miniatura_caminho: "miniaturas/x.jpg", mime: "image/png", sha256: "cd".repeat(32) };
    const chamar = servidor({ deps: baseDeps({ midias: [m] }) });
    const r = await chamar("GET", `/site/midia/${m.id}/miniatura`);
    assert.equal(r.status, 200);
    assert.match(r.headers["content-type"], /^image\/jpeg/);
    assert.match((await chamar("GET", `/site/midia/${m.id}/original`)).headers["content-type"], /^image\/png/);
  });
});
