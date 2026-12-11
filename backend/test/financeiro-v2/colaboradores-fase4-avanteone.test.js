// Financeiro 3.0 — COLABORADORES, FASE 4: ponto AvanteOne — adaptador, transporte, paginação, segurança, apuração e correspondência.
// Tudo com um AvanteOne SIMULADO e dados 100% FICTÍCIOS (nenhum nome, id ou horário real). Sem banco.
import { test } from "node:test";
import assert from "node:assert/strict";
import { criarConectorDePonto, criarTransporteDoPonto, criarAdaptadorAvanteOne, fonteDoAmbiente, validarBaseUrlAvanteOne, semSegredos, apuracaoPonto } from "../../src/modules/financeiro-v2/index.js";
import { lerAmbientesAvanteOne, clienteDaConexao, umaPorConexao, variavelDoToken } from "../../src/modules/fv2-integracao/pontoAvanteOne.js";

const { apurarJornada, classificarCorrespondencias, deslocamentoDoFuso } = apuracaoPonto;
const BASE = "https://loja-ficticia.avanteone.com";
const TOKEN = "tk-ficticio-0123456789";

/** AvanteOne simulado: rotas documentadas, paginação por `next` (com http://, como o real), token obrigatório. */
function avanteSimulado({ funcionarios = [], marcacoes = {}, escalas = {}, tamanho = 2, nextHttp = true, extra = {} } = {}) {
  const chamadas = [];
  const pagina = (url, lista) => {
    const p = Number(url.searchParams.get("page") ?? 1);
    const itens = lista.slice((p - 1) * tamanho, p * tamanho);
    const prox = p * tamanho < lista.length ? new URL(url.href) : null;
    if (prox) { prox.searchParams.set("page", String(p + 1)); if (nextHttp) prox.protocol = "http:"; }
    return { count: lista.length, next: prox?.href ?? null, previous: null, results: itens };
  };
  const fetch = async (u, op = {}) => {
    const url = new URL(String(u));
    chamadas.push({ url: url.href, auth: op.headers?.authorization ?? null, redirect: op.redirect });
    const json = (status, corpo, cab = {}) => ({ status, headers: { get: (k) => cab[k] ?? null }, json: async () => corpo });
    if (extra[url.pathname]) return extra[url.pathname](url, op);
    if (op.headers?.authorization !== `Bearer ${TOKEN}`) return json(401, { detail: "Token inválido." });
    if (!url.pathname.endsWith("/")) return json(301, null, { location: `${url.origin}${url.pathname}/` });
    if (url.pathname === "/api/rh/integrations/v1/company/") return json(200, { id: 1, name: "Empresa Fictícia", cnpj: "00.000.000/0001-91", timezone: "America/Fortaleza", units: [{ id: 1, name: "Unidade Fictícia", cnpj: null, disabled: false }] });
    if (url.pathname === "/api/rh/integrations/v1/employees/") return json(200, pagina(url, funcionarios));
    const emp = url.searchParams.get("employee_id");
    if (url.pathname === "/api/rh/integrations/v1/time-records/") return json(200, pagina(url, marcacoes[emp] ?? []));
    if (url.pathname === "/api/rh/integrations/v1/schedules/") {
      if (!emp || !url.searchParams.get("start_date")) return json(400, { employee_id: ["Este campo é obrigatório."] });
      return json(200, pagina(url, escalas[emp] ?? []));
    }
    return json(404, { detail: "Não encontrado." });
  };
  return { fetch, chamadas };
}
const func = (id, nome, extra = {}) => ({ id, name: nome, registration_number: null, is_active: true, sector: { id: 1, name: "Geral" }, unit: { id: 1, name: "Unidade Fictícia", cnpj: null, disabled: false }, contracts: [], ...extra });
const marc = (id, emp, quando, extra = {}) => ({ id, employee_id: emp, unit_id: 1, original_at: quando, effective_at: quando, is_adjusted: false, timezone: "America/Fortaleza", source: "quiosque", status: "confirmed", is_valid: true, is_disabled: false, ...extra });
const esc = (emp, data, tipo, prevSeg = 0, intervalos = []) => ({ employee_id: emp, date: data, timezone: "America/Fortaleza", type: tipo, scale_id: tipo === "work" ? 7 : null, scale_source: tipo === "work" ? "published" : null, intervals: intervalos, breaks: [], work_interval_seconds: prevSeg, counts_breaks: false, planned_seconds: prevSeg });

function montarConector(sim, { maxPaginas = 50, log = () => {} } = {}) {
  const transporte = criarTransporteDoPonto({ baseUrl: BASE, fetch: sim.fetch, credenciais: async () => ({ cabecalhos: { authorization: `Bearer ${TOKEN}` } }), esperar: async () => {}, maxTentativas: 3, log });
  const adaptador = criarAdaptadorAvanteOne({ ambiente: "loja-ficticia", baseUrl: BASE });
  return { transporte, adaptador, conector: criarConectorDePonto({ habilitado: true, adaptador, transporte, maxPaginas, log }) };
}

test("endereço do ambiente: só https://<ambiente>.avanteone.com, sem caminho, porta ou credencial embutida", () => {
  assert.equal(validarBaseUrlAvanteOne(`${BASE}/`), BASE);
  for (const ruim of ["http://loja.avanteone.com", "https://loja.avanteone.com.evil.com", "https://evil.com", "https://loja.avanteone.com/api", "https://u:p@loja.avanteone.com", "https://loja.avanteone.com:8443", "https://loja.avanteone.com/?x=1"]) {
    assert.throws(() => validarBaseUrlAvanteOne(ruim), /AvanteOne/, ruim);
  }
});

test("identidade externa inclui o AMBIENTE: o mesmo id numérico em dois ambientes são fontes diferentes", () => {
  assert.equal(fonteDoAmbiente("acai-ficticio"), "AVANTEONE:ACAI-FICTICIO");
  assert.notEqual(fonteDoAmbiente("loja-a"), fonteDoAmbiente("loja-b"));
  assert.equal(criarAdaptadorAvanteOne({ ambiente: "loja-a", baseUrl: "https://loja-a.avanteone.com" }).nome, "AVANTEONE:LOJA-A");
});

test("paginação: segue o `next` (http:// do mesmo host vira https), lê todas as páginas e confere o count", async () => {
  const sim = avanteSimulado({ funcionarios: [func(1, "Pessoa A"), func(2, "Pessoa B"), func(3, "Pessoa C"), func(4, "Pessoa D"), func(5, "Pessoa E")] });
  const { conector } = montarConector(sim);
  const l = await conector.buscar("COLABORADORES", { unidadeExterna: "1" });
  assert.deepEqual([l.registros.length, l.paginas, l.total, l.completo], [5, 3, 5, true]);
  assert.ok(sim.chamadas.every((c) => c.url.startsWith("https://loja-ficticia.avanteone.com/")), "nunca por http");
  assert.ok(sim.chamadas.every((c) => c.redirect === "manual"), "redirecionamento nunca é seguido");
  assert.deepEqual(new URL(sim.chamadas[0].url).searchParams.toString(), "status=all&unit_id=1&page_size=50", "só os parâmetros documentados — ativos E inativos (cobertura histórica)");
});

test("segurança: `next` para outro domínio é recusado e a credencial NÃO é enviada; redirecionamento 3xx não é seguido", async () => {
  const sim = avanteSimulado({ funcionarios: [func(1, "Pessoa A")], extra: {
    "/api/rh/integrations/v1/employees/": (url) => ({ status: 200, headers: { get: () => null }, json: async () => ({ count: 2, next: "https://coletor.exemplo.com/api/rh/integrations/v1/employees/?page=2", previous: null, results: [func(1, "Pessoa A")] }) }),
  } });
  const { conector } = montarConector(sim);
  await assert.rejects(conector.buscar("COLABORADORES", { unidadeExterna: "1" }), (e) => e.motivo === "DOMINIO_NAO_AUTORIZADO");
  assert.ok(sim.chamadas.every((c) => new URL(c.url).hostname === "loja-ficticia.avanteone.com"), "nenhuma chamada saiu do domínio");
  // endpoint diferente no next também é recusado
  const sim2 = avanteSimulado({ extra: { "/api/rh/integrations/v1/employees/": () => ({ status: 200, headers: { get: () => null }, json: async () => ({ count: 2, next: `${BASE}/api/rh/integrations/v1/outro/?page=2`, results: [func(1, "A")] }) }) } });
  await assert.rejects(montarConector(sim2).conector.buscar("COLABORADORES", { unidadeExterna: "1" }), /outro endpoint/);
  // transporte: URL absoluta de outro domínio nunca é requisitada; 301 vira erro
  const { transporte } = montarConector(sim);
  await assert.rejects(transporte.requisitar("https://coletor.exemplo.com/x"), (e) => e.motivo === "DOMINIO_NAO_AUTORIZADO");
  await assert.rejects(transporte.requisitar("/api/rh/integrations/v1/company"), (e) => e.motivo === "DOMINIO_NAO_AUTORIZADO" && e.detalhes.status === 301);
});

test("paginação: laço (next repetido), limite de páginas e count divergente deixam a leitura falha/incompleta", async () => {
  const laco = avanteSimulado({ extra: { "/api/rh/integrations/v1/employees/": (url) => ({ status: 200, headers: { get: () => null }, json: async () => ({ count: 9, next: `${BASE}/api/rh/integrations/v1/employees/?page=2`, results: [func(Number(url.searchParams.get("page") ?? 1), "X")] }) }) } });
  await assert.rejects(montarConector(laco).conector.buscar("COLABORADORES", { unidadeExterna: "1" }), (e) => e.motivo === "PAGINACAO_REPETIDA");
  const muitas = avanteSimulado({ funcionarios: Array.from({ length: 9 }, (_, i) => func(i + 1, `P${i}`)), tamanho: 1 });
  await assert.rejects(montarConector(muitas, { maxPaginas: 3 }).conector.buscar("COLABORADORES", { unidadeExterna: "1" }), (e) => e.motivo === "LIMITE_DE_PAGINAS");
  const curto = avanteSimulado({ extra: { "/api/rh/integrations/v1/employees/": () => ({ status: 200, headers: { get: () => null }, json: async () => ({ count: 3, next: null, results: [func(1, "A"), func(1, "A")] }) }) } });
  const l = await montarConector(curto).conector.buscar("COLABORADORES", { unidadeExterna: "1" });
  assert.deepEqual([l.registros.length, l.repetidos, l.contagemConfere, l.completo], [1, 1, false, false], "repetido descartado e leitura incompleta: estado não avança");
});

test("erros: 401 não repete; 429/500 repetem com espera (Retry-After); tempo esgotado vira limite de tentativas", async () => {
  const semToken = avanteSimulado();
  const t = criarTransporteDoPonto({ baseUrl: BASE, fetch: semToken.fetch, credenciais: async () => ({ cabecalhos: { authorization: "Bearer errado" } }), esperar: async () => {} });
  await assert.rejects(t.requisitar("/api/rh/integrations/v1/company/"), (e) => e.motivo === "FALHA_DE_AUTENTICACAO");
  assert.equal(semToken.chamadas.length, 1, "credencial recusada: sem nova tentativa");
  let n = 0; const esperas = [];
  const instavel = async () => { n += 1; return n < 3 ? { status: n === 1 ? 429 : 503, headers: { get: (k) => (k === "retry-after" ? "2" : null) }, json: async () => ({}) } : { status: 200, headers: { get: () => null }, json: async () => ({ ok: true }) }; };
  const t2 = criarTransporteDoPonto({ baseUrl: BASE, fetch: instavel, credenciais: async () => ({ cabecalhos: {} }), esperar: async (ms) => { esperas.push(ms); } });
  assert.deepEqual(await t2.requisitar("/x/"), { ok: true });
  assert.deepEqual(esperas, [2000, 2000]);
  const lento = async (u, op) => new Promise((_, rej) => op.signal.addEventListener("abort", () => rej(Object.assign(new Error("abort"), { name: "AbortError" }))));
  const t3 = criarTransporteDoPonto({ baseUrl: BASE, fetch: lento, credenciais: async () => ({ cabecalhos: {} }), esperar: async () => {}, tempoLimiteMs: 5, maxTentativas: 2 });
  await assert.rejects(t3.requisitar("/x/"), (e) => e.motivo === "LIMITE_DE_TENTATIVAS");
});

test("logs sem segredo: nenhum evento de log carrega o token", async () => {
  const eventos = [];
  const sim = avanteSimulado({ funcionarios: [func(1, "Pessoa A"), func(2, "Pessoa B"), func(3, "Pessoa C")] });
  await montarConector(sim, { log: (e) => eventos.push(JSON.stringify(e)) }).conector.buscar("COLABORADORES", { unidadeExterna: "1" });
  assert.ok(eventos.length >= 2);
  assert.ok(eventos.every((e) => !e.includes(TOKEN) && !/Bearer\s+\w/.test(e)));
  assert.equal(JSON.stringify(semSegredos({ authorization: `Bearer ${TOKEN}`, texto: `Bearer ${TOKEN}` })).includes(TOKEN), false);
});

test("marcações: campos da origem preservados; original × efetivo; revisão = impressão do conteúdo (sem revisão inventada)", async () => {
  const m1 = marc(800, 4, "2026-10-02T08:00:00.458525-03:00");
  const ajustada = marc(801, 4, "2026-10-02T17:05:00-03:00", { original_at: "2026-10-02T17:00:00-03:00", is_adjusted: true, source: "manual" });
  const sim = avanteSimulado({ marcacoes: { 4: [m1, ajustada, marc(802, 4, "2026-10-03T08:00:00-03:00", { is_disabled: true }), marc(803, 4, "2026-10-03T09:00:00-03:00", { is_valid: false })] } });
  const { conector } = montarConector(sim);
  const l = await conector.buscar("MARCACOES", { inicio: "2026-10-01", fim: "2026-10-31", colaboradorExterno: "4" });
  assert.equal(l.registros.length, 4);
  const [a, b, c, d] = l.registros;
  assert.equal(a.momento, "2026-10-02T11:00:00.458Z");
  assert.equal(a.origem.momentoEfetivoTexto, "2026-10-02T08:00:00.458525-03:00", "texto original (microssegundos) preservado");
  assert.deepEqual([b.origem.ajustada, b.origem.momentoOriginal, b.momento, b.origemMarcacao], [true, "2026-10-02T20:00:00.000Z", "2026-10-02T20:05:00.000Z", "manual"]);
  assert.deepEqual([c.origem.desabilitada, d.origem.valida], [true, false]);
  assert.match(a.revisao, /^conteudo:[0-9a-f]{32}$/);
  const de = (x) => criarAdaptadorAvanteOne({ ambiente: "loja-ficticia", baseUrl: BASE }).listar("MARCACOES", { inicio: "2026-10-01", fim: "2026-10-31", colaboradorExterno: "4" }, { requisitar: async () => ({ count: 1, next: null, results: [x] }) });
  assert.equal((await de(m1)).itens[0].revisao, a.revisao, "mesmo conteúdo ⇒ mesma revisão");
  assert.notEqual((await de({ ...m1, effective_at: "2026-10-02T08:01:00-03:00", is_adjusted: true })).itens[0].revisao, a.revisao, "conteúdo alterado ⇒ revisão nova (alteração observada)");
  assert.deepEqual(new URL(sim.chamadas[0].url).searchParams.toString(), "start_date=2026-10-01&end_date=2026-10-31&employee_id=4");
});

test("escalas: exigem funcionário e período; intervalos, pausas e segundos preservados", async () => {
  const intervalo = [{ start_at: "2026-10-02T08:00:00-03:00", end_at: "2026-10-02T12:00:00-03:00", duration_seconds: 14400 }];
  const sim = avanteSimulado({ escalas: { 4: [esc(4, "2026-10-02", "work", 28800, intervalo), esc(4, "2026-10-03", "day_off"), esc(4, "2026-10-04", "unscheduled")] } });
  const { conector, adaptador, transporte } = montarConector(sim);
  await assert.rejects(adaptador.listar("ESCALAS", {}, transporte), /funcionário|Período/);
  const l = await conector.buscar("ESCALAS", { inicio: "2026-10-01", fim: "2026-10-31", colaboradorExterno: "4" });
  assert.deepEqual(l.registros.map((e) => [e.data, e.tipo, e.previstoSeg]), [["2026-10-02", "work", 28800], ["2026-10-03", "day_off", 0], ["2026-10-04", "unscheduled", 0]]);
  assert.deepEqual(l.registros[0].intervalos, intervalo);
  assert.equal(l.registros[0].origemEscala, "published");
});

// ── Apuração (só tempo) ───────────────────────────────────────────────────────────────────────────────────────────────────
const M = (id, iso, origem = {}) => ({ id, momento: new Date(iso).toISOString(), situacao: "VALIDA", origem: { valida: true, desabilitada: false, situacao: "confirmed", ...origem } });
const E = (data, tipo, previstoSeg = 0, inicio = null) => ({ data, tipo, previstoSeg, intervalos: inicio ? [{ start_at: inicio, end_at: inicio, duration_seconds: 0 }] : [], pausas: [] });
const NOTURNO = [{ id: "r1", tipo: "ADICIONAL_NOTURNO", vigenciaInicio: "2026-01-01", vigenciaFim: null, parametros: { inicio: "22:00", fim: "05:00", percentualBp: 2000, segundosHoraNoturna: 3150, prorrogacao: false } }];
const EXTRA = [{ id: "r2", tipo: "HORA_EXTRA", vigenciaInicio: "2026-01-01", vigenciaFim: null, parametros: { faixas: [{ percentualBp: 5000, ateMinutos: 60 }, { percentualBp: 10000 }] } }];

test("apuração: previsto × realizado, intervalo, atraso pela escala, excedente por faixa só com regra; nada vira dinheiro", () => {
  const ap = apurarJornada({
    inicio: "2026-10-02", fim: "2026-10-02", regras: EXTRA,
    escalas: [E("2026-10-02", "work", 8 * 3600, "2026-10-02T08:00:00-03:00")],
    marcacoes: [M("a", "2026-10-02T08:10:00-03:00"), M("b", "2026-10-02T12:00:00-03:00"), M("c", "2026-10-02T13:00:00-03:00"), M("d", "2026-10-02T19:20:00-03:00")],
  });
  const d = ap.dias[0];
  assert.deepEqual([d.previstoSeg, d.realizadoSeg, d.intervaloSeg, d.atrasoSeg, d.excedenteSeg, d.deficitSeg], [28800, 3 * 3600 + 50 * 60 + 6 * 3600 + 20 * 60, 3600, 600, 7800, 0]);
  assert.deepEqual(d.excedentePorFaixa, [{ percentualBp: 5000, segundos: 3600 }, { percentualBp: 10000, segundos: 4200 }]);
  assert.ok(d.sinais.includes("PAREAMENTO_INFERIDO"), "a API não diz entrada/saída: pareamento sinalizado");
  assert.equal(d.noturnoRelogioSeg, null, "sem regra de adicional noturno: null, nunca zero presumido");
  assert.equal(Object.keys(d).some((k) => /centavos/i.test(k)), false);
  assert.equal(apurarJornada({ inicio: "2026-10-02", fim: "2026-10-02", escalas: [E("2026-10-02", "work", 3600)], marcacoes: [M("a", "2026-10-02T08:00:00-03:00"), M("b", "2026-10-02T10:00:00-03:00")] }).dias[0].excedentePorFaixa, null, "sem regra HORA_EXTRA não há faixa — só excedente à escala");
});

test("apuração: inválida/desabilitada/não confirmada fica fora; ímpar é inconsistente e inconclusivo; sem escala não é falta", () => {
  const ap = apurarJornada({
    inicio: "2026-10-02", fim: "2026-10-05",
    escalas: [E("2026-10-02", "work", 3600), E("2026-10-03", "unscheduled"), E("2026-10-04", "day_off"), E("2026-10-05", "work", 3600)],
    marcacoes: [
      M("a", "2026-10-02T08:00:00-03:00"), M("x", "2026-10-02T09:00:00-03:00", { valida: false }), M("y", "2026-10-02T09:30:00-03:00", { desabilitada: true }), M("z", "2026-10-02T09:40:00-03:00", { situacao: "pending" }),
      M("c", "2026-10-04T10:00:00-03:00"), M("d", "2026-10-04T12:00:00-03:00"),
    ],
  });
  const [d2, d3, d4, d5] = ap.dias;
  assert.equal(ap.totais.marcacoesIgnoradas, 3);
  assert.ok(d2.sinais.includes("MARCACOES_INCONSISTENTES"));
  assert.deepEqual([d2.excedenteSeg, d2.deficitSeg], [null, null], "dia inconsistente não conclui excedente nem déficit");
  assert.equal(d3.sinais.includes("FALTA_A_CONFERIR"), false, "dia sem escala não é falta");
  assert.ok(d4.sinais.includes("TRABALHO_EM_FOLGA"));
  assert.ok(d5.sinais.includes("FALTA_A_CONFERIR"), "escala de trabalho sem marcação: falta A CONFERIR (não lançada)");
  const antes = apurarJornada({ inicio: "2026-10-05", fim: "2026-10-05", escalas: [E("2026-10-05", "work", 3600)], marcacoes: [], inicioDoUso: "2026-10-10" });
  assert.deepEqual([antes.dias[0].sinais, antes.totais.faltasAConferir], [["ANTES_DO_INICIO_DO_PONTO"], 0], "antes da implantação do ponto não há falta");
});

test("apuração: hora noturna real e reduzida só com regra; turno que atravessa a meia-noite conta no dia da entrada", () => {
  const ap = apurarJornada({ inicio: "2026-10-02", fim: "2026-10-03", regras: NOTURNO, escalas: [E("2026-10-02", "work", 6 * 3600)], marcacoes: [M("a", "2026-10-02T20:00:00-03:00"), M("b", "2026-10-03T02:00:00-03:00")] });
  assert.deepEqual([ap.dias[0].realizadoSeg, ap.dias[0].noturnoRelogioSeg, ap.dias[0].noturnoReduzidoSeg, ap.dias[1].realizadoSeg], [21600, 14400, 16457, 0]);
  assert.equal(deslocamentoDoFuso("America/Fortaleza", "2026-10-02T12:00:00Z"), -180);
});

test("correspondência: nada é vinculado por nome; id confirmado; conflitos, vários ambientes, conta técnica e não localizados", () => {
  const F1 = "AVANTEONE:LOJA-A"; const F2 = "AVANTEONE:LOJA-B";
  const internos = [
    { colaboradorId: "c1", nome: "Pessoa Fictícia Um", identificadores: [{ fonte: F1, valor: "10" }], vinculoConfirmado: true },
    { colaboradorId: "c2", nome: "Pessoa Fictícia Dois", matriculas: ["000077"], vinculoConfirmado: false, fonteEsperada: F2 },
    { colaboradorId: "c3", nome: "Pessoa Fictícia Três" },
    { colaboradorId: "c4", nome: "Pessoa Fictícia Quatro", identificadores: [{ fonte: F1, valor: "40" }] },
    { colaboradorId: "c5", nome: "Pessoa Ausente" },
  ];
  const externos = [
    { fonte: F1, idExterno: "10", nome: "Nome Diferente Qualquer" },
    { fonte: F1, idExterno: "20", nome: "PESSOA FICTICIA DOIS", matricula: "77" },
    { fonte: F2, idExterno: "20", nome: "Pessoa Fictícia Dois" },
    { fonte: F1, idExterno: "30", nome: "Pessoa Ficticia Tres" },
    { fonte: F1, idExterno: "41", nome: "Pessoa Fictícia Quatro" },
    { fonte: F1, idExterno: "90", nome: "Quiosque Geral" }, { fonte: F2, idExterno: "90", nome: "Quiosque Geral" },
    { fonte: F1, idExterno: "99", nome: "Pessoa Nova" },
  ];
  const r = classificarCorrespondencias({ externos, internos });
  const de = (f, id) => r.itens.find((i) => i.externo.fonte === f && i.externo.idExterno === id);
  assert.deepEqual([de(F1, "10").classe, de(F1, "10").motivo], ["CONFIRMADA", "IDENTIFICADOR_CONFIRMADO"], "id confirmado vale mesmo com outro nome");
  assert.deepEqual([de(F1, "20").classe, de(F1, "20").motivo], ["PROVAVEL", "MATRICULA_IGUAL"]);
  assert.ok(de(F1, "20").alertas.includes("LOTACAO_DIVERGENTE") && de(F1, "20").alertas.includes("VINCULO_PENDENTE") && de(F1, "20").alertas.includes("PRESENTE_EM_MAIS_DE_UM_AMBIENTE"));
  assert.deepEqual([de(F1, "30").classe, de(F1, "30").motivo], ["PROVAVEL", "NOME_IDENTICO"], "nome igual é só provável (exige confirmação)");
  assert.deepEqual([de(F1, "41").classe, de(F1, "41").motivo], ["IDENTIFICADOR_CONFLITANTE", "CANDIDATO_JA_TEM_OUTRO_ID_NESTA_FONTE"]);
  assert.ok(de(F1, "90").alertas.includes("POSSIVEL_CONTA_TECNICA_OU_COMPARTILHADA"));
  assert.equal(de(F1, "99").classe, "NOVO");
  assert.deepEqual(r.naoLocalizados.map((x) => x.colaboradorId), ["c5"]);
  assert.equal(r.itens.filter((i) => i.classe === "CONFIRMADA").length, 1, "só o identificador confirmado é CONFIRMADA");
});

test("servidor: ambientes autorizados (falha fechada), endereço gravado precisa bater com o configurado, token só no cabeçalho", async () => {
  assert.equal(lerAmbientesAvanteOne({}).habilitado, false);
  assert.equal(lerAmbientesAvanteOne({ FV2_PONTO_HABILITADO: "1", FV2_AVANTEONE_AMBIENTES: "loja=https://evil.com" }).motivo, "AMBIENTES_INVALIDOS");
  assert.equal(lerAmbientesAvanteOne({ FV2_PONTO_HABILITADO: "1", FV2_AVANTEONE_AMBIENTES: `aaa=${BASE},bbb=${BASE}` }).motivo, "AMBIENTES_REPETIDOS");
  const env = { FV2_PONTO_HABILITADO: "1", FV2_AVANTEONE_AMBIENTES: `loja-ficticia=${BASE}`, [variavelDoToken("loja-ficticia")]: TOKEN };
  const cfg = lerAmbientesAvanteOne(env);
  assert.deepEqual(cfg.ambientes, [{ ambiente: "loja-ficticia", baseUrl: BASE, comCredencial: true }]);
  assert.equal(JSON.stringify(cfg).includes(TOKEN), false, "a configuração devolvida não traz o token");
  assert.throws(() => clienteDaConexao({ ambiente: "loja-ficticia", baseUrl: "https://outra.avanteone.com" }, { env }), (e) => e.motivo === "ENDERECO_DIVERGENTE");
  assert.throws(() => clienteDaConexao({ ambiente: "outra", baseUrl: BASE }, { env }), (e) => e.motivo === "AMBIENTE_NAO_AUTORIZADO");
  assert.throws(() => clienteDaConexao({ ambiente: "loja-ficticia", baseUrl: BASE }, { env: { ...env, [variavelDoToken("loja-ficticia")]: "" } }), (e) => e.motivo === "SEM_CREDENCIAL");
  const sim = avanteSimulado();
  const cli = clienteDaConexao({ ambiente: "loja-ficticia", baseUrl: BASE }, { env, fetch: sim.fetch });
  assert.equal((await cli.empresa()).cnpj, "00.000.000/0001-91");
  assert.equal(sim.chamadas[0].auth, `Bearer ${TOKEN}`);
  // uma execução por conexão no processo
  let solta; const primeira = umaPorConexao("cx1", () => new Promise((r) => { solta = r; }));
  await assert.rejects(umaPorConexao("cx1", async () => 1), (e) => e.motivo === "SINCRONIZACAO_EM_ANDAMENTO");
  solta(1); await primeira;
  assert.equal(await umaPorConexao("cx1", async () => 2), 2);
});

// ── Correções da auditoria de novembro/2026 (dados fictícios) ────────────────────────────────────────────────────────────
test("regressão: plantão noturno 12x36 (4 batidas) é UMA jornada no dia da entrada — retorno antes ou depois da meia-noite", () => {
  const casos = [
    // retorno antes da meia-noite (padrão 18:00–06:00 com intervalo 21:10–22:10)
    ["2026-10-02T18:04:00-03:00", "2026-10-02T21:14:00-03:00", "2026-10-02T22:14:00-03:00", "2026-10-03T06:02:00-03:00"],
    // intervalo que atravessa a meia-noite (antes era dividido em dois dias)
    ["2026-10-02T18:00:00-03:00", "2026-10-02T23:40:00-03:00", "2026-10-03T00:40:00-03:00", "2026-10-03T06:16:00-03:00"],
  ];
  for (const [i, f, r, s] of casos) {
    const ap = apurarJornada({ inicio: "2026-10-02", fim: "2026-10-03", regras: NOTURNO, escalas: [E("2026-10-02", "work", 11 * 3600), E("2026-10-03", "day_off")], marcacoes: [M("a", i), M("b", f), M("c", r), M("d", s)] });
    const [d1, d2] = ap.dias;
    const esperado = (Date.parse(f) - Date.parse(i) + Date.parse(s) - Date.parse(r)) / 1000;
    assert.equal(d1.realizadoSeg, esperado, "as duas metades somam no dia da entrada");
    assert.equal(d1.intervaloSeg, 3600, "o intervalo não é trabalho");
    assert.equal(d1.marcacoes, 4);
    assert.deepEqual([d2.realizadoSeg, d2.marcacoes, d2.sinais.includes("TRABALHO_EM_FOLGA")], [0, 0, false], "a manhã seguinte (folga) não recebe pedaço do plantão");
    assert.equal(d1.sinais.includes("MARCACOES_INCONSISTENTES"), false);
  }
});

test("regressão: duas jornadas no mesmo dia com mais de 4 h entre elas NÃO são unidas", () => {
  const ap = apurarJornada({ inicio: "2026-10-02", fim: "2026-10-03", escalas: [], marcacoes: [M("a", "2026-10-02T08:00:00-03:00"), M("b", "2026-10-02T10:00:00-03:00"), M("c", "2026-10-03T08:00:00-03:00"), M("d", "2026-10-03T10:00:00-03:00")] });
  assert.deepEqual(ap.dias.map((d) => d.realizadoSeg), [7200, 7200]);
});

test("counts_breaks: o previsto do fornecedor inclui a pausa — comparamos sem ela; nenhuma hora fictícia é somada", () => {
  const intervalos = [{ start_at: "2026-10-02T11:00:00-03:00", end_at: "2026-10-02T15:00:00-03:00" }, { start_at: "2026-10-02T16:00:00-03:00", end_at: "2026-10-02T19:00:00-03:00" }];
  const e = { data: "2026-10-02", tipo: "work", previstoSeg: 8 * 3600, intervalos, pausas: [{ duration_seconds: 3600 }], contaPausas: true };
  const marcs = [M("a", "2026-10-02T11:00:00-03:00"), M("b", "2026-10-02T15:00:00-03:00"), M("c", "2026-10-02T16:00:00-03:00"), M("d", "2026-10-02T19:00:00-03:00")];
  const d = apurarJornada({ inicio: "2026-10-02", fim: "2026-10-02", escalas: [e], marcacoes: marcs }).dias[0];
  assert.deepEqual([d.previstoNaOrigemSeg, d.previstoSeg, d.realizadoSeg, d.deficitSeg, d.excedenteSeg, d.pausaDescontadaDoPrevisto], [8 * 3600, 7 * 3600, 7 * 3600, 0, 0, true]);
  const semPausa = apurarJornada({ inicio: "2026-10-02", fim: "2026-10-02", escalas: [{ ...e, pausas: [] }], marcacoes: marcs }).dias[0];
  assert.equal(semPausa.previstoSeg, 7 * 3600, "sem pausas informadas, a lacuna entre os intervalos é a pausa");
  const naoConta = apurarJornada({ inicio: "2026-10-02", fim: "2026-10-02", escalas: [{ ...e, contaPausas: false, previstoSeg: 7 * 3600 }], marcacoes: marcs }).dias[0];
  assert.deepEqual([naoConta.previstoSeg, naoConta.pausaDescontadaDoPrevisto], [7 * 3600, false]);
});

test("apuração mensal do fornecedor (month-register): parâmetros documentados, competência conferida, preservada como REFERÊNCIA", async () => {
  const rel = { employee: { id: 4, name: "Pessoa Fictícia" }, period: { year: 2026, month: 10, start: "2026-10-01", end: "2026-10-31" }, report_calculate_night_hours: true,
    rows: [{ date: "2026-10-02", schedule_code: "00001", entry: "18:00", interval: "21:00 22:00", exit: "06:00*", delay_absence: "00:00", extra: "01:00", extra_holiday: "00:00", bonus: "00:00", reason_code: "", night_worked: "07:00:00" },
      { date: "2026-10-03", schedule_code: "", entry: "-- FALTA --", interval: "", exit: "", delay_absence: "11:00", extra: "00:00", extra_holiday: "00:00", bonus: "00:00", reason_code: "", record_review: "Conferir marcações" }],
    totals: { worked_total: "12:00", extra_50_total: "01:00", net_extra_50_total: "00:00", absences_total: 1 }, reason_items: [], schedule_items: [{ code: "00001", label: "18:00 21:00 22:00 06:00" }] };
  const sim = avanteSimulado({ extra: { "/api/rh/reports/month-register/": (url, op) => {
    const ok = op.headers?.authorization === `Bearer ${TOKEN}` && url.searchParams.get("employee_id") === "4";
    return { status: ok ? 200 : 400, headers: { get: () => null }, json: async () => (ok ? rel : { month: ["Este campo é obrigatório."] }) }; // sempre outubro: pedir setembro tem de ser recusado
  } } });
  const { adaptador, transporte } = montarConector(sim);
  const r = await adaptador.apuracaoMensal(transporte, { colaboradorExterno: "4", ano: 2026, mes: 10 });
  assert.deepEqual(new URL(sim.chamadas.at(-1).url).searchParams.toString(), "employee_id=4&month=10&year=2026", "só employee_id, month e year");
  assert.deepEqual([r.natureza, r.referencia, r.dias.length, r.dias[0].escala, r.dias[1].entrada, r.dias[1].conferir, r.totais.worked_total], ["APURACAO_DO_FORNECEDOR", true, 2, "18:00 21:00 22:00 06:00", "-- FALTA --", "Conferir marcações", "12:00"]);
  assert.deepEqual([r.eventosBrutos.extras50, r.eventosBrutos.trabalhadas, r.indicadoresAuxiliares.extras50Liquido], ["01:00", "12:00", "00:00"], "bruto separado do líquido (indicador)");
  await assert.rejects(adaptador.apuracaoMensal(transporte, { colaboradorExterno: "4", ano: 2026, mes: 9 }), /outra competência/);
  await assert.rejects(adaptador.apuracaoMensal(transporte, { colaboradorExterno: "4", ano: 2026, mes: 13 }), /Competência/);
  await assert.rejects(adaptador.apuracaoMensal(transporte, { colaboradorExterno: "4 or 1", ano: 2026, mes: 10 }), /funcionário/);
});
