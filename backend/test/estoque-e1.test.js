// Estoque 2.0 (E1/E2) — backend sem banco: regras puras, permissões rota a rota e portão do módulo.
// A consistência (atomicidade, concorrência, imutabilidade, custo médio) é provada no Postgres descartável
// (testes-seguros/catalogo-pg/run167.sh). Dados sintéticos.
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "x".repeat(40);
process.env.SUPABASE_ANON_KEY ??= "y".repeat(40);
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const R = await import("../src/modules/estoque/estoque.regras.js");
const { PERMISSOES: P, permissoesDoPapel } = await import("../src/shared/permissoes.js");
const { MODULOS, CATALOGO_MODULOS } = await import("../src/shared/modulos.js");
const { estoqueRouter } = await import("../src/modules/estoque/estoque.routes.js");
const { montarAppDeIsolamento, chamarStatus, rotasDoRouter } = await import("./helpers/rotas-tenant.js");
const { rotaPermitidaAoPerfilCozinha } = await import("../src/middlewares/perfilCozinha.js");
const aqui = dirname(fileURLToPath(import.meta.url));
const U = "11111111-1111-4111-8111-111111111111";
const base = { tipo: "entrada_fornecedor", insumo_id: U, local_id: U, quantidade: "1,5", unidade: "kg", custo_unitario: "34", chave: "form-abc12345" };

describe("estoque — validação de lançamento", () => {
  test("entrada de compra válida; número em formato brasileiro", () => {
    const m = R.validarMovimento(base, { podeAprovar: false });
    assert.equal(m.quantidade, 1.5); assert.equal(m.custo_unitario, 34); assert.equal(m.origem, "compra"); assert.equal(m.unidade, "kg");
  });
  test("frações e milhares", () => {
    assert.equal(R.numero("0,125"), 0.125); assert.equal(R.numero("1.234,5"), 1234.5); assert.equal(R.numero(2.5), 2.5); assert.ok(Number.isNaN(R.numero("abc")));
  });
  const erro = (body, re, ctx = { podeAprovar: false }) => assert.throws(() => R.validarMovimento({ ...base, ...body }, ctx), (e) => re.test(e.message));
  test("recusas", () => {
    erro({ tipo: "saida_venda" }, /Tipo de lançamento inválido/);          // baixa por venda NÃO entra pela API
    erro({ quantidade: "0" }, /quantidade/i);
    erro({ quantidade: "-1" }, /sempre positiva/);
    erro({ unidade: "xícara" }, /Unidade de medida inválida/);
    erro({ custo_unitario: "-1" }, /Custo unitário inválido/);
    erro({ tipo: "perda", custo_unitario: "3", justificativa: "Mofo" }, /custo médio/);
    erro({ tipo: "perda", custo_unitario: null, justificativa: "" }, /justificativa/);
    erro({ chave: "x" }, /identificador/);
    erro({ insumo_id: "abc" }, /insumo/);
    erro({ data_evento: new Date(Date.now() + 86400e3).toISOString() }, /futuro/);
  });
  test("ajuste manual exige a permissão de aprovar; com ela, aceita quantidade negativa", () => {
    assert.throws(() => R.validarMovimento({ ...base, tipo: "ajuste_manual", quantidade: "-2", custo_unitario: null, justificativa: "Correção" }, { podeAprovar: false }), (e) => e.statusCode === 403);
    assert.equal(R.validarMovimento({ ...base, tipo: "ajuste_manual", quantidade: "-2", custo_unitario: null, justificativa: "Correção" }, { podeAprovar: true }).quantidade, -2);
  });
  test("unidades compatíveis (mesma regra do banco)", () => {
    assert.ok(R.unidadeCompativel("g", "kg")); assert.ok(R.unidadeCompativel("l", "ml")); assert.ok(R.unidadeCompativel("un", "un"));
    assert.ok(!R.unidadeCompativel("kg", "ml")); assert.ok(!R.unidadeCompativel("un", "g")); assert.ok(!R.unidadeCompativel("fatia", "un"));
  });
});

describe("estoque — erros do banco", () => {
  test("códigos conhecidos viram mensagem clara e status certo", () => {
    const c = (m) => R.traduzirErroPg({ message: m });
    assert.equal(c("ESTOQUE_NEGATIVO: saldo ficaria -1").statusCode, 422);
    assert.equal(c("IDEMPOTENCIA_CONFLITO: x").statusCode, 409);
    assert.equal(c("INSUMO_DE_OUTRA_EMPRESA").statusCode, 403);
    assert.equal(c("INVENTARIO_SALDO_MUDOU: 2 item(ns)").statusCode, 409);
    assert.equal(c("ESTOQUE_SEM_INVENTARIO_INICIAL: o saldo...").details.codigo, "ESTOQUE_SEM_INVENTARIO_INICIAL");
  });
  test("erro desconhecido NÃO vaza detalhe técnico; função ausente = 503", () => {
    const e = R.traduzirErroPg({ message: 'duplicate key value violates unique constraint "uq_x" on table secreta' });
    assert.equal(e.statusCode, 500); assert.doesNotMatch(e.message, /secreta|constraint/);
    assert.equal(R.traduzirErroPg({ code: "42883", message: "function fn_estoque_movimentar does not exist" }).statusCode, 503);
  });
});

describe("estoque — contagem cega e resumo", () => {
  const itens = [
    { id: "a", situacao: "contado", quantidade_contada: 7, saldo_sistema: 9 },
    { id: "b", situacao: "zero_confirmado", quantidade_contada: 0, saldo_sistema: 0 },
    { id: "c", situacao: "nao_contado", quantidade_contada: null, saldo_sistema: 4 },
    { id: "d", situacao: "recontagem", quantidade_contada: null, saldo_sistema: 1 },
  ];
  test("em contagem cega, ninguém vê saldo do sistema nem divergência", () => {
    for (const podeAprovar of [true, false]) {
      const r = R.aplicarContagemCega({ contagem_cega: true, status: "em_contagem" }, itens, { podeAprovar });
      assert.ok(r.every((i) => i.saldo_sistema === null && i.divergencia === null && i.saldo_oculto));
    }
  });
  test("na revisão, quem aprova vê a divergência; quem só conta, não", () => {
    const apr = R.aplicarContagemCega({ contagem_cega: true, status: "em_revisao" }, itens, { podeAprovar: true });
    assert.equal(apr[0].divergencia, -2); assert.equal(apr[2].divergencia, null, "não contado não tem divergência (≠ zero)");
    const cont = R.aplicarContagemCega({ contagem_cega: true, status: "em_revisao" }, itens, { podeAprovar: false });
    assert.ok(cont.every((i) => i.saldo_sistema === null));
    assert.equal(itens[0].saldo_sistema, 9, "não muta a entrada");
  });
  test("resumo: não contado e zero confirmado contados à parte", () => {
    const r = R.resumoInventario(R.aplicarContagemCega({ contagem_cega: false, status: "em_revisao" }, itens, { podeAprovar: true }));
    assert.deepEqual({ ...r }, { total: 4, contados: 1, zero_confirmado: 1, nao_contados: 1, recontagem: 1, com_divergencia: 1, progresso_pct: 50 });
  });
  test("sem cmv.ver, nenhum valor em R$ sai", () => {
    const o = R.semValores({ itens: [{ nome: "Leite", quantidade: 6, custo_medio: 5, valor: 30 }], totais: { valor_estoque: 30, insumos: 1 }, custo_total: 1 });
    assert.deepEqual(o, { itens: [{ nome: "Leite", quantidade: 6 }], totais: { insumos: 1 } });
  });
  test("assistente de implantação com 7 etapas", () => {
    assert.equal(R.ETAPAS_ONBOARDING.length, 7); assert.deepEqual(R.ETAPAS_ONBOARDING.map((e) => e.n), [1, 2, 3, 4, 5, 6, 7]);
  });
});

describe("estoque — permissões e módulo", () => {
  test("módulo próprio (inventory_v2), separado do item antigo `inventory`", () => {
    assert.equal(MODULOS.INVENTORY_V2, "inventory_v2");
    assert.ok(CATALOGO_MODULOS.some((m) => m.id === "inventory_v2"));
    assert.match(readFileSync(join(aqui, "..", "src", "routes.js"), "utf8"), /tenant\.use\("\/estoque", requireModulo\(MODULOS\.INVENTORY_V2\), estoqueRouter\);/);
  });
  test("papéis: cozinha e exibição sem estoque; viewer/finance só veem; operations conta e movimenta; aprovar/configurar só gestão", () => {
    for (const p of ["kitchen", "kitchen_editor", "display_operator"]) assert.ok(!permissoesDoPapel(p).some((x) => x.startsWith("estoque.")), p);
    assert.deepEqual(permissoesDoPapel("viewer").filter((x) => x.startsWith("estoque.")), [P.ESTOQUE_VER]);
    assert.deepEqual(permissoesDoPapel("finance").filter((x) => x.startsWith("estoque.")), [P.ESTOQUE_VER]);
    assert.deepEqual(permissoesDoPapel("operations").filter((x) => x.startsWith("estoque.")).sort(), [P.ESTOQUE_INVENTARIAR, P.ESTOQUE_MOVIMENTAR, P.ESTOQUE_VER].sort());
    for (const p of ["unit_manager", "organization_admin"]) for (const x of [P.ESTOQUE_APROVAR, P.ESTOQUE_CONFIGURAR]) assert.ok(permissoesDoPapel(p).includes(x), `${p} ${x}`);
  });
  test("perfil cozinha não alcança nenhuma rota de estoque", () => {
    for (const r of rotasDoRouter(estoqueRouter, "/estoque")) assert.equal(rotaPermitidaAoPerfilCozinha(r.metodo, r.caminho), false, `${r.metodo} ${r.caminho}`);
  });
  test("nenhuma rota de baixa por vendas", () => {
    assert.ok(!rotasDoRouter(estoqueRouter, "/estoque").some((r) => /venda|baixa/i.test(r.caminho)));
  });

  // Matriz: para cada papel, cada rota de estoque responde 403 (sem permissão) ou passa da permissão.
  let servidores = {};
  before(async () => {
    for (const papel of ["viewer", "finance", "operations", "unit_manager", "kitchen", "display_operator"]) {
      const app = montarAppDeIsolamento({ papel });
      servidores[papel] = await new Promise((ok) => { const s = app.listen(0, "127.0.0.1", () => ok(s)); });
    }
  });
  after(async () => { for (const s of Object.values(servidores)) { s.closeAllConnections?.(); await new Promise((ok) => s.close(ok)); } });
  const exige = {
    "GET /estoque/resumo": [P.ESTOQUE_VER], "POST /estoque/ativar": [P.ESTOQUE_CONFIGURAR], "POST /estoque/locais": [P.ESTOQUE_CONFIGURAR],
    "PATCH /estoque/locais/:id": [P.ESTOQUE_CONFIGURAR], "GET /estoque/saldos": [P.ESTOQUE_VER], "GET /estoque/movimentacoes": [P.ESTOQUE_VER],
    "POST /estoque/movimentacoes": [P.ESTOQUE_MOVIMENTAR], "POST /estoque/movimentacoes/:id/estorno": [P.ESTOQUE_APROVAR],
    "POST /estoque/transferencias": [P.ESTOQUE_MOVIMENTAR], "GET /estoque/fornecedores": [P.ESTOQUE_MOVIMENTAR],
    "GET /estoque/inventarios": [P.ESTOQUE_VER], "POST /estoque/inventarios": [P.ESTOQUE_APROVAR], "GET /estoque/inventarios/:id": [P.ESTOQUE_INVENTARIAR],
    "POST /estoque/inventarios/:id/itens/:itemId/contagem": [P.ESTOQUE_INVENTARIAR], "POST /estoque/inventarios/:id/revisao": [P.ESTOQUE_INVENTARIAR],
    "POST /estoque/inventarios/:id/recontagem": [P.ESTOQUE_APROVAR], "POST /estoque/inventarios/:id/aprovar": [P.ESTOQUE_APROVAR],
    "POST /estoque/inventarios/:id/cancelar": [P.ESTOQUE_APROVAR], "GET /estoque/conciliacao": [P.ESTOQUE_APROVAR],
    "GET /estoque/cmv-real": [P.ESTOQUE_VER, P.CMV_VER], "GET /estoque/fechamentos": [P.ESTOQUE_VER, P.CMV_VER], "POST /estoque/fechamentos": [P.ESTOQUE_APROVAR, P.CMV_VER],
  };
  test("toda rota de estoque está na tabela de exigências (rota nova sem decisão faz falhar)", () => {
    assert.deepEqual(rotasDoRouter(estoqueRouter, "/estoque").map((r) => `${r.metodo} ${r.modelo}`).sort(), Object.keys(exige).sort());
  });
  test("matriz real: sem a permissão = 403; com a permissão passa da trava (≠ 403)", async () => {
    for (const [papel, srv] of Object.entries(servidores)) {
      const perms = permissoesDoPapel(papel);
      for (const r of rotasDoRouter(estoqueRouter, "/estoque")) {
        const st = await chamarStatus(srv, r, { prazoMs: 400 }); // 403 é síncrono; a rota liberada segue até o banco (fictício)
        const pode = exige[`${r.metodo} ${r.modelo}`].every((x) => perms.includes(x));
        if (pode) assert.notEqual(st, 403, `${papel} ${r.metodo} ${r.caminho} deveria passar (deu ${st})`);
        else assert.equal(st, 403, `${papel} ${r.metodo} ${r.caminho} deveria ser 403 (deu ${st})`);
      }
    }
  });
});

describe("estoque — portão do módulo (requireModulo real)", () => {
  test("sem inventory_v2 no contexto: 403 em qualquer rota de estoque", async () => {
    const { requireModulo } = await import("../src/middlewares/auth.js");
    const { errorHandler } = await import("../src/middlewares/errorHandler.js");
    const app = express(); app.use(express.json());
    app.use("/api/v1", (req, _r, next) => {
      req.user = { id: U, superadmin: false }; req.tenant = { organizacaoId: U, unidadeId: U };
      req.acesso = { papel: "organization_admin", permissoes: permissoesDoPapel("organization_admin"), modulos: Object.values(MODULOS).filter((m) => m !== "inventory_v2"), impersonando: false };
      next();
    });
    app.use("/api/v1/estoque", requireModulo(MODULOS.INVENTORY_V2), estoqueRouter);
    app.use(errorHandler);
    const srv = await new Promise((ok) => { const s = app.listen(0, "127.0.0.1", () => ok(s)); });
    try {
      for (const r of rotasDoRouter(estoqueRouter, "/estoque")) assert.equal(await chamarStatus(srv, r), 403, `${r.metodo} ${r.caminho}`);
    } finally { srv.closeAllConnections?.(); await new Promise((ok) => srv.close(ok)); }
  });
});

describe("estoque — custo só com cmv.ver (defesa no servidor, 07/12)", () => {
  test("lançamento/contagem com custo sem cmv.ver: 403; sem custo ou com cmv.ver: passa", async () => {
    const { exigirPermissaoDeCusto } = await import("../src/modules/estoque/estoque.controller.js");
    const req = (perms, body) => ({ acesso: { permissoes: perms }, body });
    assert.throws(() => exigirPermissaoDeCusto(req([P.ESTOQUE_MOVIMENTAR], { custo_unitario: "5" })), (e) => e.statusCode === 403);
    assert.doesNotThrow(() => exigirPermissaoDeCusto(req([P.ESTOQUE_MOVIMENTAR], { custo_unitario: "" })));
    assert.doesNotThrow(() => exigirPermissaoDeCusto(req([P.ESTOQUE_MOVIMENTAR], {})));
    assert.doesNotThrow(() => exigirPermissaoDeCusto(req([P.ESTOQUE_MOVIMENTAR, P.CMV_VER], { custo_unitario: "5" })));
  });
});
