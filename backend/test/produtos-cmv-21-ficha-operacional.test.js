// Produtos / CMV 2.1 — ficha operacional, escalonamento, cobertura financeira e exemplos do material de referência
// (adaptados à nossa metodologia). Dados SINTÉTICOS. Código real dos serviços sobre banco em memória.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "x".repeat(40);
process.env.SUPABASE_ANON_KEY ??= "y".repeat(40);

import { normalizarFichaOperacional, completudeOperacional, projetarProducao, escalarReceita } from "../src/modules/produtos/fichaOperacional.js";
import { coberturaVendas } from "../src/modules/produtos/cobertura.js";
import { simularPreco } from "../src/modules/produtos/precificacao.js";
import { calcularAproveitamento } from "../src/modules/produtos/aproveitamento.js";

// O hook precisa ser registrado ANTES de qualquer módulo que importe config/supabase.js (custo.js inclusive).
register("./helpers/supabase-falso.hooks.mjs", import.meta.url);
const { custoTotalProduto } = await import("../src/modules/produtos/custo.js");
const quem = { id: "u1", nome: "Chef Teste", email: "chef@x.test" };
function grafo({ insumos = [], produtos = [], ficha = [] }) {
  const fichaByProd = new Map();
  for (const f of ficha) { if (!fichaByProd.has(f.produto_id)) fichaByProd.set(f.produto_id, []); fichaByProd.get(f.produto_id).push(f); }
  const m = (k) => new Map(produtos.map((p) => [p.id, p[k]]));
  return { insumoById: new Map(insumos.map((i) => [i.id, i])), nomeProdById: m("nome"), fichaByProd, produtos, rendimentoById: m("rendimento"),
    homologacaoById: m("homologacao"), homologadoCustoById: m("homologado_custo"), homologacaoMotivoById: m("homologacao_motivo"), unidadeRendimentoById: m("unidade_rendimento") };
}

// ------------------------------------------------------------------ exemplos do material de referência
test("referência: porção R$ 14,20 (carne 300 g úteis a 80% de aproveitamento = R$ 12; arroz R$ 1,20; legumes R$ 1)", () => {
  // Nossa metodologia: a quantidade COBRADA é o peso bruto (300 ÷ 0,8 = 375 g) — o aproveitamento vem dos pesos.
  const carne = calcularAproveitamento({ pesoLiquido: 300, aproveitamentoPct: 80 });
  assert.equal(carne.quantidade_cobrada, 375);
  const g = grafo({
    insumos: [{ id: "carne", unidade_medida: "kg", preco_unitario: 32 }, { id: "arroz", unidade_medida: "kg", preco_unitario: 6 }, { id: "leg", unidade_medida: "kg", preco_unitario: 10 }],
    produtos: [{ id: "prato", tipo: "outro", rendimento: 1 }],
    ficha: [{ produto_id: "prato", insumo_id: "carne", quantidade: carne.quantidade_cobrada / 1000 }, { produto_id: "prato", insumo_id: "arroz", quantidade: 0.2 }, { produto_id: "prato", insumo_id: "leg", quantidade: 0.1 }],
  });
  assert.ok(Math.abs(custoTotalProduto("prato", g) - 14.2) < 1e-9);
  assert.equal(calcularAproveitamento({ pesoLiquido: 300, aproveitamentoPct: 100 }).quantidade_cobrada * 32 / 1000, 9.6, "100% de aproveitamento = R$ 9,60");
});

test("referência: contribuição R$ 25,22 e CMV 28,46% com taxa 12%, tributo 6% e embalagem do canal R$ 1,50", () => {
  const r = simularPreco({ custo: 14.2, preco: 49.9, condicao: { comissao: 0.12, tributos: 0.06 }, embalagemCanal: 1.5 });
  assert.equal(Math.round(r.margem_contribuicao * 100), 2522);
  assert.equal(Math.round(r.cmv_pct * 100), 2846);
  assert.equal(r.deducoes_fixas, 1.5);
});

test("referência: cobertura 76,89%, R$ 150 sem cobertura e NÃO publica CMV global (21,88% seria errado)", () => {
  const c = coberturaVendas([
    { id: "s1", receita: 499, quantidade: 10, custo_unitario: 14.2 },
    { id: "s2", receita: 150, quantidade: 5, custo_unitario: null, motivo: "SEM_FICHA" },
  ]);
  assert.equal(c.receita_total, 649); assert.equal(c.receita_sem_cobertura, 150);
  assert.ok(Math.abs(c.custo_conhecido - 142) < 1e-9);
  assert.equal(Math.round(c.cobertura_pct * 100), 7689);
  assert.equal(c.cmv_global_pct, null, "CMV global indisponível com cobertura parcial");
  assert.ok(c.cmv_parcial);
  assert.ok(Math.abs(c.cmv_itens_cobertos_pct - (142 / 499) * 100) < 1e-9, "CMV só dos itens cobertos (28,46%), não 142/649");
  assert.equal(c.pendencias.SEM_FICHA.receita, 150);
});

test("cobertura: duplicada recusada, cancelada fora, receita zero indisponível, custo zero DECLARADO é conhecido", () => {
  assert.throws(() => coberturaVendas([{ id: "a", receita: 10, quantidade: 1, custo_unitario: 1 }, { id: "a", receita: 10, quantidade: 1, custo_unitario: 1 }]), /duplicada/);
  assert.equal(coberturaVendas([]).cobertura_pct, null);
  const c = coberturaVendas([{ id: "a", receita: 10, quantidade: 1, custo_unitario: 0 }, { id: "b", receita: 5, quantidade: 1, custo_unitario: 2, cancelada: true }]);
  assert.equal(c.receita_total, 10); assert.equal(c.cobertura_pct, 100); assert.equal(c.cmv_global_pct, 0);
  assert.throws(() => coberturaVendas([{ id: "x", receita: -1, quantidade: 1, custo_unitario: 1 }]), /inválida/);
});

// ------------------------------------------------------------------ ficha operacional (pura)
test("normalização: tempos, dificuldade, parâmetros e etapas validados; nada inventado", () => {
  const n = normalizarFichaOperacional({ tempo_preparo_ativo_min: 15, tempo_coccao_min: "0", dificuldade: "media", equipamentos: ["Forno", "Forno", " Batedeira "],
    parametros: [{ nome: "Forno", valor: "180", unidade: "°C" }], etapas: [{ texto: "Bater os ovos" }, { texto: "Assar", tempo_min: 40 }] }, null, quem);
  assert.equal(n.tempo_coccao_min, 0, "zero é válido"); assert.equal(n.tempo_descanso_min, null, "ausente fica null");
  assert.deepEqual(n.equipamentos, ["Forno", "Batedeira"]);
  assert.equal(n.etapas.length, 2); assert.ok(n.etapas[0].id);
  assert.equal(n.validade_texto, null); assert.equal(n.alergenos_verificados_por, null);
  assert.throws(() => normalizarFichaOperacional({ dificuldade: "extrema" }, null, quem), /Dificuldade/);
  assert.throws(() => normalizarFichaOperacional({ tempo_preparo_ativo_min: -1 }, null, quem), /minutos/);
  assert.throws(() => normalizarFichaOperacional({ parametros: [{ nome: "Forno" }] }, null, quem), /nome e valor/);
  assert.throws(() => normalizarFichaOperacional({ etapas: [{ texto: "  " }] }, null, quem), /descreva/);
});

test("validade e alérgenos: só contam como conferidos com confirmação explícita; mudar o conteúdo derruba a verificação", () => {
  const a = normalizarFichaOperacional({ validade_texto: "3 dias refrigerado", alergenos: ["Leite", "Ovo"], confirmar_validade: true, confirmar_alergenos: true }, null, quem);
  assert.equal(a.validade_validada_por, "Chef Teste"); assert.ok(a.validade_validada_em);
  assert.equal(a.alergenos_verificados_por, "Chef Teste");
  const mantido = normalizarFichaOperacional({ validade_texto: "3 dias refrigerado", alergenos: ["Ovo", "Leite"] }, a, quem);
  assert.equal(mantido.validade_validada_por, "Chef Teste", "mesmo texto mantém"); assert.equal(mantido.alergenos_verificados_por, "Chef Teste", "mesma lista (outra ordem) mantém");
  const mudou = normalizarFichaOperacional({ validade_texto: "5 dias refrigerado", alergenos: ["Ovo"] }, a, quem);
  assert.equal(mudou.validade_validada_por, null); assert.equal(mudou.alergenos_verificados_por, null);
  assert.throws(() => normalizarFichaOperacional({ confirmar_validade: true }, null, quem), /Informe a validade/);
});

test("etapas: reordenar preserva ids e fotos; foto não pode ser injetada pelo corpo", () => {
  const atual = [{ id: "11111111-1111-4111-8111-111111111111", texto: "A", foto: "org/p/etapa-a.jpg" }, { id: "22222222-2222-4222-8222-222222222222", texto: "B", foto: null }];
  const n = normalizarFichaOperacional({ etapas: [{ id: atual[1].id, texto: "B", foto: "org-alheia/x.jpg" }, { id: atual[0].id, texto: "A" }] }, { etapas: atual }, quem);
  assert.deepEqual(n.etapas.map((e) => e.texto), ["B", "A"]);
  assert.equal(n.etapas[0].foto, null, "foto do corpo ignorada");
  assert.equal(n.etapas[1].foto, "org/p/etapa-a.jpg", "foto acompanha a etapa reordenada");
});

test("completude OPERACIONAL é separada da financeira e varia pela natureza", () => {
  const vazio = completudeOperacional(null, { natureza: "produto_final", temFotoOficial: false });
  assert.equal(vazio.ok, 0); assert.equal(vazio.total, 7);
  const prep = completudeOperacional({ etapas: [{ texto: "x" }], tempo_preparo_ativo_min: 10, armazenamento: "geladeira", validade_texto: "2 dias", validade_validada_por: "Chef", alergenos_verificados_por: "Chef" }, { natureza: "preparacao", temFotoOficial: false });
  assert.equal(prep.total, 5, "preparação não exige foto oficial nem montagem"); assert.ok(prep.completa);
  const revenda = completudeOperacional({}, { natureza: "revenda", temFotoOficial: true });
  assert.ok(!revenda.itens.some((i) => i.chave === "etapas"), "revenda não tem modo de preparo");
});

test("visão de PRODUÇÃO não carrega custo, preço nem margem (por construção)", () => {
  const p = projetarProducao({ nome: "Bolo", natureza: "produto_final", rendimento: 12, unidade_rendimento: null },
    [{ nome: "Farinha", tipo: "insumo", quantidade: 500, unidade: "g", custo_unitario_base: 0.0054, custo_aplicado: 2.7, ativo: true }],
    { etapas: [{ id: "e1", texto: "Misturar", foto: "x" }], validade_texto: "3 dias", validade_validada_por: "Chef", validade_validada_em: "2026-11-28T10:00:00Z" }, { etapas: { e1: "https://assinada" } });
  const json = JSON.stringify(p);
  for (const proibido of ["custo", "preco", "margem", "cmv"]) assert.ok(!json.includes(proibido), `sem "${proibido}"`);
  assert.equal(p.etapas[0].foto, "https://assinada"); assert.ok(p.validade.conferida);
});

test("escalonamento: fator, porções e peso; massa↔volume recusado; frações sinalizadas; receita original intacta", () => {
  const comps = [{ nome: "Farinha", tipo: "insumo", quantidade: 500, unidade: "g" }, { nome: "Ovo", tipo: "insumo", quantidade: 3, unidade: "un" }];
  const copia = JSON.stringify(comps);
  const x2 = escalarReceita({ rendimento: 12, unidade_rendimento: null, componentes: comps }, { tipo: "fator", valor: 2 });
  assert.deepEqual(x2.linhas.map((l) => l.quantidade), [1000, 6]); assert.equal(x2.rendimento, 24); assert.ok(x2.simulacao);
  const p18 = escalarReceita({ rendimento: 12, unidade_rendimento: "un", componentes: comps }, { tipo: "porcoes", valor: 18 });
  assert.equal(p18.fator, 1.5); assert.ok(p18.linhas.find((l) => l.nome === "Ovo").fracionada); assert.ok(p18.avisos.some((a) => /fracionados/.test(a)));
  const peso = escalarReceita({ rendimento: 2600, unidade_rendimento: "g", componentes: comps }, { tipo: "peso", valor: 5.2, unidade: "kg" });
  assert.equal(peso.fator, 2);
  assert.throws(() => escalarReceita({ rendimento: 2600, unidade_rendimento: "g", componentes: comps }, { tipo: "peso", valor: 1, unidade: "l" }), /incompatível/);
  assert.throws(() => escalarReceita({ rendimento: 2600, unidade_rendimento: "g", componentes: comps }, { tipo: "porcoes", valor: 10 }), /peso\/volume/);
  assert.throws(() => escalarReceita({ rendimento: 0, componentes: comps }, { tipo: "fator", valor: 2 }), /rendimento válido/);
  assert.ok(x2.avisos[0].includes("confirmada pela cozinha"));
  assert.equal(JSON.stringify(comps), copia);
});

// ------------------------------------------------------------------ serviço (I/O) sobre banco em memória
function criarBanco(tabelas) {
  const log = []; const arquivos = new Map();
  const db = {
    tabelas, log, arquivos,
    rpc() { return Promise.resolve({ data: null, error: null }); },
    storage: { from: (b) => ({
      upload: async (caminho, buf) => { arquivos.set(`${b}/${caminho}`, buf); return { data: { path: caminho }, error: null }; },
      remove: async (l) => { for (const c of l) arquivos.delete(`${b}/${c}`); return { data: null, error: null }; },
      createSignedUrl: async (caminho) => ({ data: { signedUrl: `https://assinada/${b}/${caminho}` }, error: null }),
    }) },
    from(nome) {
      const f = []; let op = "select"; let payload = null; const ords = []; let faixa = null;
      const ok = (r) => f.every((x) => (x.op === "eq" ? r[x.col] === x.val : x.op === "in" ? x.val.includes(r[x.col]) : true));
      const exec = () => {
        const base = db.tabelas[nome] ?? [];
        log.push({ tabela: nome, op });
        if (op === "select") { let r = base.filter(ok).map((x) => structuredClone(x)); if (faixa) r = r.slice(faixa[0], faixa[1] + 1); return { data: r, error: null }; }
        if (op === "update") { const alvo = base.filter(ok); alvo.forEach((r) => Object.assign(r, payload)); return { data: alvo.map((x) => ({ ...x })), error: null }; }
        if (op === "insert") { const l = (Array.isArray(payload) ? payload : [payload]).map((x) => ({ ...x })); (db.tabelas[nome] ??= []).push(...l); return { data: l, error: null }; }
        return { data: null, error: null };
      };
      const q = {
        select() { return q; }, eq(c, v) { f.push({ op: "eq", col: c, val: v }); return q; }, neq() { return q; }, in(c, v) { f.push({ op: "in", col: c, val: v }); return q; },
        order(c) { ords.push(c); return q; }, range(a, b) { faixa = [a, b]; return q; }, limit() { return q; },
        update(p) { op = "update"; payload = p; return q; }, insert(p) { op = "insert"; payload = p; return q; },
        single() { const r = exec(); return Promise.resolve(r.data?.[0] ? { data: r.data[0], error: null } : { data: null, error: { message: "not found" } }); },
        maybeSingle() { const r = exec(); return Promise.resolve({ data: r.data?.[0] ?? null, error: null }); },
        then(a, b) { return Promise.resolve(exec()).then(a, b); },
      };
      return q;
    },
  };
  return db;
}
const svc = await import("../src/modules/produtos/fichaOperacional.service.js");
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"; const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const P = "00000000-0000-4000-8000-000000000001"; const I = "00000000-0000-4000-8000-000000000901";
const cenario = () => {
  const t = { insumos: [{ id: I, organizacao_id: A, nome: "Farinha", unidade_medida: "g", preco_unitario: 0.006, ativo: true }],
    produtos: [{ id: P, organizacao_id: A, nome: "Bolo", tipo: "outro", vendavel: true, ativo: true, rendimento: 12, unidade_rendimento: null, homologacao: "pendente", imagem_url: null }],
    ficha_tecnica: [{ id: "f1", produto_id: P, insumo_id: I, quantidade: 500, ativo: true }],
    catalogo_origem: [], ficha_operacional: [], produto_historico: [] };
  globalThis.__supabaseFalso = criarBanco(t); return t;
};
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString("base64");

test("serviço: salvar com versão, conflito 409 com versão velha, histórico registrado, outra empresa 404", async () => {
  const t = cenario();
  const r1 = await svc.salvarOperacional({ organizacaoId: A, produtoId: P, body: { versao: 0, etapas: [{ texto: "Misturar" }], tempo_preparo_ativo_min: 20 }, usuario: quem });
  assert.equal(r1.versao, 1);
  await assert.rejects(() => svc.salvarOperacional({ organizacaoId: A, produtoId: P, body: { versao: 0, etapas: [{ texto: "Outro" }] }, usuario: quem }), (e) => e.statusCode === 409);
  const idEtapa = t.ficha_operacional[0].etapas[0].id; // a tela sempre reenvia o id da etapa
  const r2 = await svc.salvarOperacional({ organizacaoId: A, produtoId: P, body: { versao: 1, etapas: [{ id: idEtapa, texto: "Misturar" }], tempo_preparo_ativo_min: 25 }, usuario: quem });
  assert.equal(r2.versao, 2); assert.deepEqual(r2.alterados, ["tempo_preparo_ativo_min"]);
  assert.equal(t.produto_historico.length, 2);
  await assert.rejects(() => svc.salvarOperacional({ organizacaoId: B, produtoId: P, body: { versao: 0 }, usuario: quem }), /não encontrado/i);
  await assert.rejects(() => svc.producao({ organizacaoId: B, produtoId: P }), /não encontrado/i);
});

test("serviço: fotos — tipo conferido pelos bytes, limite, foto de etapa só em etapa salva, foto oficial em imagem_url privada", async () => {
  const t = cenario();
  await assert.rejects(() => svc.enviarFoto({ organizacaoId: A, produtoId: P, body: { mime: "image/gif", base64: JPEG }, usuario: quem }), /JPEG, PNG ou WebP/);
  await assert.rejects(() => svc.enviarFoto({ organizacaoId: A, produtoId: P, body: { mime: "image/png", base64: JPEG }, usuario: quem }), /não é uma imagem/);
  await assert.rejects(() => svc.enviarFoto({ organizacaoId: A, produtoId: P, body: { mime: "image/jpeg", base64: Buffer.alloc(3 * 1024 * 1024 + 10, 0xff).toString("base64") }, usuario: quem }), /3 MB/);
  const of = await svc.enviarFoto({ organizacaoId: A, produtoId: P, body: { mime: "image/jpeg", base64: JPEG }, usuario: quem });
  assert.match(t.produtos[0].imagem_url, /^storage:fichas-fotos\/aaaaaaaa/); assert.match(of.url, /^https:\/\/assinada\//);
  await assert.rejects(() => svc.enviarFoto({ organizacaoId: A, produtoId: P, body: { mime: "image/jpeg", base64: JPEG, alvo: "etapa", etapa_id: "x" }, usuario: quem }), /Salve a etapa/);
  await svc.salvarOperacional({ organizacaoId: A, produtoId: P, body: { versao: 0, etapas: [{ texto: "Assar" }] }, usuario: quem });
  const etapaId = t.ficha_operacional[0].etapas[0].id;
  const fe = await svc.enviarFoto({ organizacaoId: A, produtoId: P, body: { mime: "image/jpeg", base64: JPEG, alvo: "etapa", etapa_id: etapaId }, usuario: quem });
  assert.equal(fe.versao, 2); assert.match(t.ficha_operacional[0].etapas[0].foto, /^aaaaaaaa.*etapa-/);
});

test("serviço: visão gerencial separa completudes e esconde custo sem cmv.ver; produção nunca tem custo", async () => {
  cenario();
  await svc.salvarOperacional({ organizacaoId: A, produtoId: P, body: { versao: 0, etapas: [{ texto: "Assar" }], armazenamento: "Temperatura ambiente, pote fechado" }, usuario: quem });
  const com = await svc.obterOperacional({ organizacaoId: A, produtoId: P, verCustos: true });
  assert.ok(com.completude_financeira.custo_confiavel); assert.ok(Math.abs(com.completude_financeira.custo_unitario - 0.25) < 1e-9);
  assert.equal(com.completude_operacional.completa, false, "financeira completa, operacional não");
  const sem = await svc.obterOperacional({ organizacaoId: A, produtoId: P, verCustos: false });
  // Sem cmv.ver (perfil cozinha) nem os MOTIVOS da completude financeira saem — só "custos não visíveis".
  assert.deepEqual(sem.completude_financeira, { custos_visiveis: false });
  assert.ok(!/custo_unitario|preco|margem|motivos/.test(JSON.stringify(sem)), "a resposta sem cmv.ver não carrega nada financeiro");
  const prod = await svc.producao({ organizacaoId: A, produtoId: P });
  assert.ok(!/custo|preco|margem/.test(JSON.stringify(prod)));
  const esc = await svc.escalar({ organizacaoId: A, produtoId: P, alvo: { tipo: "porcoes", valor: 24 } });
  assert.equal(esc.linhas[0].quantidade, 1000);
  assert.ok(!/custo|preco|margem/.test(JSON.stringify(esc)), "escalonamento sem custo");
});

test("serviço: lista de PRODUÇÃO — só identificação e modo de preparo; nada de custo, preço, homologação; isolada por empresa", async () => {
  const t = cenario();
  t.produtos.push({ id: "00000000-0000-4000-8000-000000000002", organizacao_id: A, nome: "Creme", tipo: "submontagem", vendavel: false, ativo: true, rendimento: 1, unidade_rendimento: "kg", homologacao: "pendente", custo_cache: 9.9 });
  t.produtos.push({ id: "00000000-0000-4000-8000-000000000003", organizacao_id: A, nome: "Inativo", tipo: "outro", vendavel: true, ativo: false });
  t.produtos.push({ id: "00000000-0000-4000-8000-000000000004", organizacao_id: B, nome: "De outra empresa", tipo: "outro", vendavel: true, ativo: true });
  t.produtos[0].custo_cache = 3.21;
  await svc.salvarOperacional({ organizacaoId: A, produtoId: P, body: { versao: 0, etapas: [{ texto: "Assar" }] }, usuario: quem });
  const r = await svc.listarProducao({ organizacaoId: A });
  assert.deepEqual(r.itens.map((i) => i.nome).sort(), ["Bolo", "Creme"]);
  assert.equal(r.itens.find((i) => i.nome === "Bolo").tem_modo_preparo, true);
  assert.equal(r.itens.find((i) => i.nome === "Creme").natureza, "preparacao");
  for (const i of r.itens) assert.deepEqual(Object.keys(i).sort(), ["id", "natureza", "nome", "tem_modo_preparo", "unidade_rendimento"]);
  assert.ok(!/custo|preco|margem|homolog|3\.21|9\.9/.test(JSON.stringify(r)));
});
