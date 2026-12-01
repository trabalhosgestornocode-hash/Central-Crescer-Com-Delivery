// Perfil COZINHA (kitchen / kitchen_editor) — permissões e isolamento no backend (sem banco).
//
// A pergunta: a conta da cozinha alcança QUALQUER coisa além das fichas de produção (sem custo)? Medido rota por rota,
// com os routers REAIS do tenant (helpers/rotas-tenant.js), do mesmo jeito que o perfil de exibição.
//   * `restringirPerfilCozinha` nega tudo, exceto as 6 rotas da ficha de produção — inclusive rota futura;
//   * o CONTROLE prova que só a permissão não bastaria (rotas que exigem apenas módulo + contexto);
//   * escrita da ficha operacional: `kitchen` recebe 403; `kitchen_editor` (concessão explícita) passa;
//   * nenhum papel de cozinha tem cmv.ver, financeiro, insumos, vendas ou configurações.
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "x".repeat(40);
process.env.SUPABASE_ANON_KEY ??= "y".repeat(40);
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// Imports DINÂMICOS: o ambiente (Supabase apontando para porta fechada) precisa existir antes de carregar a config.
const { restringirPerfilCozinha, rotaPermitidaAoPerfilCozinha, ROTAS_PERFIL_COZINHA } = await import("../src/middlewares/perfilCozinha.js");
const { restringirPerfilExibicao } = await import("../src/middlewares/perfilExibicao.js");
const {
  PERMISSOES, permissoesDoPapel, PAPEIS_VINCULO, PAPEIS_UNIDADE, PAPEIS_DEDICADOS, PAPEL_COZINHA, PAPEL_COZINHA_EDITOR,
  ehPapelDedicado, rotuloPapel, papelValido, papelUnidadeValido,
} = await import("../src/shared/permissoes.js");
const { todasAsRotasDoTenant, montarAppDeIsolamento, chamarStatus } = await import("./helpers/rotas-tenant.js");

const aqui = dirname(fileURLToPath(import.meta.url));
const F = "11111111-1111-4111-8111-111111111111"; // o mesmo UUID que a matriz usa para preencher :id

describe("permissões dos papéis de cozinha", () => {
  test("cozinha: só produtos.ver; cozinha com edição: + ficha_operacional.editar. Nada financeiro", () => {
    assert.deepEqual(permissoesDoPapel(PAPEL_COZINHA), [PERMISSOES.PRODUTOS_VER]);
    assert.deepEqual(permissoesDoPapel(PAPEL_COZINHA_EDITOR), [PERMISSOES.PRODUTOS_VER, PERMISSOES.FICHA_OPERACIONAL_EDITAR]);
    for (const papel of [PAPEL_COZINHA, PAPEL_COZINHA_EDITOR]) {
      const p = permissoesDoPapel(papel);
      for (const proibida of [PERMISSOES.CMV_VER, PERMISSOES.FINANCEIRO_VER, PERMISSOES.INSUMOS_VER, PERMISSOES.INSUMOS_EDITAR, PERMISSOES.PRODUTOS_EDITAR,
        PERMISSOES.VENDAS_VER, PERMISSOES.DASHBOARD_VER, PERMISSOES.DASHBOARD_EXECUTIVO_VER, PERMISSOES.CONFIG_VER, PERMISSOES.USUARIOS_VER, PERMISSOES.INTEGRACOES_VER]) {
        assert.ok(!p.includes(proibida), `${papel} não pode ter ${proibida}`);
      }
    }
  });
  test("papéis de cozinha são só de UNIDADE (dedicados), nunca de empresa; rótulos em pt-BR", () => {
    assert.ok(!PAPEIS_VINCULO.includes(PAPEL_COZINHA) && !PAPEIS_VINCULO.includes(PAPEL_COZINHA_EDITOR));
    assert.ok(!papelValido(PAPEL_COZINHA) && papelUnidadeValido(PAPEL_COZINHA) && papelUnidadeValido(PAPEL_COZINHA_EDITOR));
    assert.ok(PAPEIS_UNIDADE.includes(PAPEL_COZINHA_EDITOR));
    assert.deepEqual([...PAPEIS_DEDICADOS], ["display_operator", "kitchen", "kitchen_editor"]);
    assert.ok(ehPapelDedicado("kitchen") && !ehPapelDedicado("viewer") && !ehPapelDedicado(null));
    assert.equal(rotuloPapel("kitchen"), "Cozinha");
    assert.match(rotuloPapel("kitchen_editor"), /edita ficha operacional/);
  });
  test("os papéis antigos não mudaram (cmv.ver continua em todos os operacionais; produtos.editar já edita a ficha operacional)", () => {
    for (const papel of ["organization_admin", "unit_manager", "finance", "operations", "viewer"]) assert.ok(permissoesDoPapel(papel).includes(PERMISSOES.CMV_VER), papel);
    assert.ok(permissoesDoPapel("organization_admin").includes(PERMISSOES.FICHA_OPERACIONAL_EDITAR));
    assert.ok(!permissoesDoPapel("viewer").includes(PERMISSOES.FICHA_OPERACIONAL_EDITAR));
    assert.deepEqual(permissoesDoPapel("display_operator"), [PERMISSOES.CHECKLIST_VISUALIZAR]);
  });
});

describe("bloqueio do perfil cozinha — função pura", () => {
  const casos = [
    ["GET", "/produtos/cmv/producao", true],
    ["GET", `/produtos/cmv/fichas/${F}/producao`, true],
    ["POST", `/produtos/cmv/fichas/${F}/escalar`, true],
    ["GET", `/produtos/cmv/fichas/${F}/operacional`, true],
    ["PUT", `/produtos/cmv/fichas/${F}/operacional`, true],
    ["POST", `/produtos/cmv/fichas/${F}/fotos`, true],
    ["HEAD", "/produtos/cmv/producao", true],
    ["GET", "/produtos/cmv/producao/", true],
    ["GET", `/PRODUTOS/CMV/FICHAS/${F.toUpperCase()}/PRODUCAO`, true],
    // métodos errados
    ["POST", "/produtos/cmv/producao", false],
    ["DELETE", `/produtos/cmv/fichas/${F}/operacional`, false],
    ["GET", `/produtos/cmv/fichas/${F}/escalar`, false],
    // id fora do formato / disfarces
    ["GET", "/produtos/cmv/fichas/abc/producao", false],
    ["GET", `/produtos/cmv/fichas/${F}x/producao`, false],
    ["GET", `/produtos/cmv/fichas/${F}/producao/extra`, false],
    ["GET", `/produtos/cmv/fichas/${F}/../../saude`, false],
    ["GET", `/produtos/cmv/fichas//${F}/producao`, false],
    ["GET", `/produtos/cmv/fichas/${F}/producao%2f..%2f..%2fsaude`, false],
    ["GET", "/x/produtos/cmv/producao", false],
    // o que tem custo, preço ou margem — NUNCA
    ["GET", "/produtos", false],
    ["GET", `/produtos/${F}`, false],
    ["GET", "/produtos/cmv/saude", false],
    ["GET", "/produtos/cmv/pendencias", false],
    ["GET", "/produtos/cmv/mentoria", false],
    ["POST", `/produtos/cmv/fichas/${F}/simular`, false],
    ["PUT", `/produtos/cmv/fichas/${F}/preco`, false],
    ["GET", `/produtos/cmv/fichas/${F}/recuperacao`, false],
    ["GET", "/produtos/cmv/homologacao/previa", false],
    ["GET", "/insumos", false],
    ["GET", "/cmv", false],
    ["GET", "/dashboard", false],
    ["GET", "/gestao-financeira/resumo", false],
    ["GET", "/financeiro-v2/status", false],
    ["GET", "/vendas/visao-geral", false],
    ["POST", "/agente/mensagem", false],
    ["GET", "/usuarios", false],
    ["POST", "/realtime/credencial", false],
    ["GET", "/checklist-operacional/resumo", false],
  ];
  for (const [metodo, caminho, esperado] of casos) {
    test(`${metodo} ${caminho} -> ${esperado ? "permitido" : "negado"}`, () => assert.equal(rotaPermitidaAoPerfilCozinha(metodo, caminho), esperado));
  }
  test("a lista é EXATAMENTE estas 6 rotas e está congelada", () => {
    assert.deepEqual(ROTAS_PERFIL_COZINHA.map((r) => `${r.metodo} ${r.padrao.source.replaceAll("\\/", "/")}`), [
      "GET ^/produtos/cmv/producao$",
      "GET ^/produtos/cmv/fichas/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/producao$",
      "POST ^/produtos/cmv/fichas/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/escalar$",
      "GET ^/produtos/cmv/fichas/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/operacional$",
      "PUT ^/produtos/cmv/fichas/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/operacional$",
      "POST ^/produtos/cmv/fichas/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/fotos$",
    ]);
    assert.ok(Object.isFrozen(ROTAS_PERFIL_COZINHA));
  });
});

describe("bloqueio do perfil cozinha — middleware", () => {
  const rodar = (papel, metodo, path) => {
    let r = "next";
    restringirPerfilCozinha({ acesso: papel ? { papel } : undefined, method: metodo, path }, {}, (e) => { if (e) r = e; });
    return r;
  };
  test("cozinha em rota não permitida: 403 genérico (não revela o motivo)", () => {
    for (const papel of [PAPEL_COZINHA, PAPEL_COZINHA_EDITOR]) {
      const e = rodar(papel, "GET", "/produtos/cmv/saude");
      assert.equal(e.statusCode, 403); assert.doesNotMatch(e.message, /cozinha|custo/i);
    }
  });
  test("os demais papéis (inclusive o de exibição) não são afetados por esta trava", () => {
    for (const papel of ["organization_admin", "unit_manager", "finance", "operations", "viewer", "display_operator"]) assert.equal(rodar(papel, "GET", "/produtos/cmv/saude"), "next");
    assert.equal(rodar(undefined, "GET", "/qualquer"), "next");
  });
  test("routes.js liga a trava logo depois da do perfil de exibição e ANTES de qualquer router de módulo", () => {
    const src = readFileSync(join(aqui, "..", "src", "routes.js"), "utf8");
    const iCtx = src.indexOf("tenant.use(requireContexto)");
    const iEx = src.indexOf("tenant.use(restringirPerfilExibicao)");
    const iCz = src.indexOf("tenant.use(restringirPerfilCozinha)");
    const iPrimeiro = src.indexOf('tenant.use("/produtos"');
    assert.ok(iCtx >= 0 && iEx > iCtx && iCz > iEx && iPrimeiro > iCz);
  });
});

describe("matriz de isolamento — routers REAIS do tenant", () => {
  const PERMITIDAS = new Set(["GET /produtos/cmv/producao", "GET /produtos/cmv/fichas/:id/producao", "POST /produtos/cmv/fichas/:id/escalar",
    "GET /produtos/cmv/fichas/:id/operacional", "PUT /produtos/cmv/fichas/:id/operacional", "POST /produtos/cmv/fichas/:id/fotos"]);
  const ouvir = (app) => new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });

  for (const papel of [PAPEL_COZINHA, PAPEL_COZINHA_EDITOR]) {
    describe(`com a trava ligada — ${papel}`, () => {
      let server;
      before(async () => { server = await ouvir(montarAppDeIsolamento({ papel, antes: [restringirPerfilExibicao, restringirPerfilCozinha] })); });
      after(() => server.close());

      test("TODA rota do tenant, exceto as 6 da ficha de produção, responde 403", async () => {
        const rotas = todasAsRotasDoTenant();
        const nao = rotas.filter((r) => !PERMITIDAS.has(`${r.metodo} ${r.modelo}`));
        assert.ok(nao.length >= 100);
        assert.equal(rotas.length - nao.length, 6, "as 6 rotas permitidas existem nos routers");
        const falhas = [];
        for (const r of nao) { const st = await chamarStatus(server, r); if (st !== 403) falhas.push(`${st} ${r.metodo} ${r.modelo}`); }
        assert.deepEqual(falhas, [], "rota alcançável pelo perfil cozinha");
      });

      test("as rotas de leitura passam do bloqueio (não são 403)", async () => {
        for (const r of [{ metodo: "GET", caminho: "/produtos/cmv/producao" }, { metodo: "GET", caminho: `/produtos/cmv/fichas/${F}/producao` },
          { metodo: "POST", caminho: `/produtos/cmv/fichas/${F}/escalar` }, { metodo: "GET", caminho: `/produtos/cmv/fichas/${F}/operacional` }]) {
          assert.notEqual(await chamarStatus(server, r), 403, `${r.metodo} ${r.caminho}`);
        }
      });

      test(papel === PAPEL_COZINHA ? "SEM concessão de edição: salvar ficha operacional e enviar foto = 403" : "COM concessão explícita: salvar ficha operacional e enviar foto passam do bloqueio", async () => {
        for (const r of [{ metodo: "PUT", caminho: `/produtos/cmv/fichas/${F}/operacional` }, { metodo: "POST", caminho: `/produtos/cmv/fichas/${F}/fotos` }]) {
          const st = await chamarStatus(server, r);
          if (papel === PAPEL_COZINHA) assert.equal(st, 403, `${r.metodo} ${r.caminho}`);
          else assert.notEqual(st, 403, `${r.metodo} ${r.caminho}`);
        }
      });
    });
  }

  test("CONTROLE — sem a trava, o papel cozinha alcançaria rotas que só exigem módulo + contexto", async () => {
    const s = await ouvir(montarAppDeIsolamento({ papel: PAPEL_COZINHA }));
    try {
      const alc = [];
      for (const r of [{ metodo: "GET", caminho: "/inteligencia/integracoes" }, { metodo: "POST", caminho: "/agente/mensagem" }, { metodo: "GET", caminho: "/produtos/cmv/saude" }]) {
        if ((await chamarStatus(s, r)) !== 403) alc.push(`${r.metodo} ${r.caminho}`);
      }
      assert.ok(alc.length >= 2, `só a permissão não bloqueia: ${alc.join(", ")}`);
    } finally { s.close(); }
  });

  test("gestão (unit_manager) continua editando a ficha operacional; viewer não", async () => {
    const [g, v] = await Promise.all([ouvir(montarAppDeIsolamento({ papel: "unit_manager", antes: restringirPerfilCozinha })), ouvir(montarAppDeIsolamento({ papel: "viewer", antes: restringirPerfilCozinha }))]);
    try {
      const r = { metodo: "PUT", caminho: `/produtos/cmv/fichas/${F}/operacional` };
      assert.notEqual(await chamarStatus(g, r), 403);
      assert.equal(await chamarStatus(v, r), 403);
    } finally { g.close(); v.close(); }
  });
});
