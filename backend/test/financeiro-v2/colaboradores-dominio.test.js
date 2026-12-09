// Regras puras de Colaboradores e o conector do ponto. Dados SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ErroDoConector, MOTIVO_CONECTOR, colaboradores as d, criarAdaptadorDePontoSintetico, criarConectorDePonto, criarTransporteDoPonto, normalizarRegistroDoPonto, semSegredos } from "../../src/modules/financeiro-v2/index.js";

const fonte = { tipo: "CCT", referencia: "CCT sintética" };
const regra = (tipo, vigenciaInicio, parametros, vigenciaFim = null, id = `${tipo}-${vigenciaInicio}`) => ({ id, tipo, fonte, vigenciaInicio, vigenciaFim, parametros, situacao: "ATIVA" });

test("minutos na janela noturna atravessando a meia-noite e prorrogação", () => {
  const dia = Date.UTC(2026, 10, 10) / 60000; // minuto local fictício do dia
  assert.equal(d.minutosNaJanela(dia + 21 * 60, dia + 24 * 60 + 6 * 60, 22 * 60, 5 * 60), 7 * 60);
  assert.equal(d.minutosNaJanela(dia + 8 * 60, dia + 17 * 60, 22 * 60, 5 * 60), 0);
  assert.equal(d.minutosProrrogados(dia + 23 * 60, dia + 24 * 60 + 7 * 60, 22 * 60, 5 * 60), 120);
});

test("mudança de salário e de regra no meio do mês: cada dia usa a versão vigente", () => {
  const contratos = [
    { id: "k1", vigenciaInicio: "2026-01-01", vigenciaFim: "2026-11-15", salarioBaseCentavos: 220000, situacao: "ATIVA" },
    { id: "k2", vigenciaInicio: "2026-11-16", vigenciaFim: null, salarioBaseCentavos: 264000, situacao: "ATIVA" },
  ];
  const seg = d.segmentosNaCompetencia(contratos, "2026-11");
  assert.deepEqual(seg.map((s) => [s.inicio, s.fim, s.dias, s.versao.id]), [["2026-11-01", "2026-11-15", 15, "k1"], ["2026-11-16", "2026-11-30", 15, "k2"]]);
  const regras = [
    regra("ADICIONAL_NOTURNO", "2026-01-01", { inicio: "22:00", fim: "05:00", percentualBp: 2000, segundosHoraNoturna: 3150, prorrogacao: false }, "2026-11-15"),
    regra("ADICIONAL_NOTURNO", "2026-11-16", { inicio: "22:00", fim: "05:00", percentualBp: 3000, segundosHoraNoturna: 3150, prorrogacao: false }),
    regra("DIVISOR_HORAS", "2026-01-01", { divisor: 220 }),
  ];
  const consolidado = { detalhe: [
    { dia: "2026-11-10", noturnosReduzidosSeg: 3600, noturnosRelogioMin: 52, extrasMin: 0 },
    { dia: "2026-11-20", noturnosReduzidosSeg: 3600, noturnosRelogioMin: 52, extrasMin: 0 },
  ] };
  const e = d.estimarVerbas({ consolidado, contratos, regras });
  // 1 h noturna: 220000/220*20% = 200 ; 264000/220*30% = 360
  assert.equal(e.itens.find((i) => i.rubrica === "ADICIONAL_NOTURNO").valorCentavos, 560);
  assert.equal(e.natureza, "ESTIMATIVA");
  assert.equal(e.homologado, false);
});

test("sem divisor ou sem regra, a estimativa aponta a lacuna em vez de presumir", () => {
  const e = d.estimarVerbas({ consolidado: { detalhe: [{ dia: "2026-11-10", noturnosReduzidosSeg: 3600, noturnosRelogioMin: 52, extrasMin: 30 }] }, contratos: [{ id: "k", vigenciaInicio: "2026-01-01", salarioBaseCentavos: 1, situacao: "ATIVA" }], regras: [] });
  assert.deepEqual(e.itens, []);
  assert.equal(e.lacunas[0].motivo, "SEM_DIVISOR_DE_HORAS");
});

test("encargo patronal nunca vira desconto do empregado", () => {
  const t = d.totaisDaFolha([
    { colaboradorId: "c", rubrica: "SALARIO", natureza: "PROVENTO", valorCentavos: 100000 },
    { colaboradorId: "c", rubrica: "INSS", natureza: "DESCONTO", valorCentavos: 7500 },
    { colaboradorId: "c", rubrica: "INSS_PATRONAL", natureza: "ENCARGO_PATRONAL", valorCentavos: 20000 },
  ]);
  assert.equal(t.liquidoCentavos, 92500);
  assert.equal(t.custoEmpresaCentavos, 120000);
  const enc = d.estimarEncargosPatronais(100000, [regra("ENCARGO_PATRONAL", "2026-01-01", { codigo: "FGTS", aliquotaBp: 800 })], "2026-11-10");
  assert.deepEqual(enc.map((x) => [x.natureza, x.valorCentavos]), [["ENCARGO_PATRONAL", 8000]]);
});

test("prevenção de contas duplicadas: chave existente, valor alterado e conta manual parecida", () => {
  const folha = { id: "f", competencia: "2026-11", estado: "APROVADA", versaoFolha: 1 };
  const itens = [
    { colaboradorId: "c1", rubrica: "SALARIO", natureza: "PROVENTO", valorCentavos: 100000 },
    { colaboradorId: "c2", rubrica: "SALARIO", natureza: "PROVENTO", valorCentavos: 90000 },
    { colaboradorId: "c3", rubrica: "SALARIO", natureza: "PROVENTO", valorCentavos: 80000 },
  ];
  const existentes = [
    { id: "o1", chaveIdempotencia: d.chaveDaObrigacaoDaFolha("2026-11", "LIQUIDO", "c1"), valorBaseCentavos: 100000, competencia: "2026-11" },
    { id: "o2", chaveIdempotencia: d.chaveDaObrigacaoDaFolha("2026-11", "LIQUIDO", "c2"), valorBaseCentavos: 85000, competencia: "2026-11" },
    { id: "o3", chaveIdempotencia: "manual:123", valorBaseCentavos: 80000, competencia: "2026-11", descricao: "Salário Sintético Três" },
  ];
  const p = d.previaDeObrigacoes({ folha, itens, obrigacoesExistentes: existentes, nomes: { c1: "Sintético Um", c2: "Sintético Dois", c3: "Sintético Três" } });
  assert.deepEqual(p.propostas.map((x) => x.acao), ["JA_EXISTE", "ATUALIZAR_POR_AJUSTE", "POSSIVEL_DUPLICIDADE"]);
  assert.equal(p.totais.criarCentavos, 0);
  assert.throws(() => d.previaDeObrigacoes({ folha: { ...folha, estado: "CONFERIDA" }, itens }), /APROVADA/);
});

test("VR/VT já lançados aparecem como já lançados na prévia; diferenças entre versões para ajuste retroativo", () => {
  const folha = { id: "f", competencia: "2026-11", estado: "APROVADA", versaoFolha: 1 };
  const p = d.previaDeObrigacoes({ folha, itens: [{ colaboradorId: "c1", rubrica: "SALARIO", natureza: "PROVENTO", valorCentavos: 1000 }], beneficios: [{ id: "b", tipo: "VR", competencia: "2026-11", colaboradorId: "c1", obrigacaoId: "o-vr", valorCentavos: 300 }] });
  assert.equal(p.beneficiosJaLancados[0].obrigacaoId, "o-vr");
  const dif = d.diferencasEntreVersoes(
    [{ colaboradorId: "c1", rubrica: "ADICIONAL_NOTURNO", natureza: "PROVENTO", valorCentavos: 7500 }],
    [{ colaboradorId: "c1", rubrica: "ADICIONAL_NOTURNO", natureza: "PROVENTO", valorCentavos: 9000 }, { colaboradorId: "c1", rubrica: "SALARIO", natureza: "PROVENTO", valorCentavos: 0 }],
  );
  assert.deepEqual(dif, [{ colaboradorId: "c1", rubrica: "ADICIONAL_NOTURNO", natureza: "PROVENTO", antesCentavos: 7500, depoisCentavos: 9000, diferencaCentavos: 1500 }]);
});

test("máquina de estados da folha: fechada não volta silenciosamente", () => {
  assert.throws(() => d.exigirTransicaoDaFolha("APROVADA", "PENDENTE_CONFERENCIA"));
  assert.throws(() => d.exigirTransicaoDaFolha("CONTABILIZADA", "SUBSTITUIDA"));
  assert.throws(() => d.exigirTransicaoDaFolha("DIVERGENTE", "APROVADA"));
  d.exigirTransicaoDaFolha("CONFERIDA", "APROVADA");
});

test("contrato do ponto: exige fuso, revisão e id; valores do fornecedor só informativos", () => {
  assert.equal(normalizarRegistroDoPonto("MARCACOES", { idExterno: "1", colaboradorExterno: "e", momento: "2026-11-01T08:00:00", revisao: "1" }).erro.motivo, "SEM_FUSO_OU_INVALIDO");
  assert.equal(normalizarRegistroDoPonto("MARCACOES", { idExterno: "1", colaboradorExterno: "e", momento: "2026-11-01T08:00:00-03:00" }).erro.campo, "revisao");
  assert.equal(normalizarRegistroDoPonto("MARCACOES", { idExterno: "1", colaboradorExterno: "e", momento: "2026-11-01T08:00:00-03:00", revisao: 3 }).registro.momento, "2026-11-01T11:00:00.000Z");
  const t = normalizarRegistroDoPonto("TOTAIS", { colaboradorExterno: "e", competencia: "2026-11", noturnosMin: 60, valorInformadoCentavos: 999, revisao: "1" }).registro;
  assert.equal(t.valorInformativo, true);
});

test("conector desligado por padrão; paginação; laço de cursor detectado", async () => {
  await assert.rejects(criarConectorDePonto().buscar("MARCACOES", {}), (e) => e instanceof ErroDoConector && e.motivo === MOTIVO_CONECTOR.DESLIGADO);
  await assert.rejects(criarConectorDePonto({ habilitado: true }).buscar("MARCACOES", {}), (e) => e.motivo === MOTIVO_CONECTOR.SEM_ADAPTADOR);
  const ad = criarAdaptadorDePontoSintetico({ tamanho: 2, paginas: { COLABORADORES: [1, 2, 3, 4, 5].map((i) => ({ idExterno: `e${i}`, nome: `Sintético ${i}` })) } });
  const r = await criarConectorDePonto({ habilitado: true, adaptador: ad }).buscar("COLABORADORES");
  assert.equal(r.registros.length, 5);
  assert.equal(r.paginas, 3);
  const laco = { nome: "LACO", listar: async () => ({ itens: [], proximoCursor: "mesmo" }) };
  await assert.rejects(criarConectorDePonto({ habilitado: true, adaptador: laco }).buscar("MARCACOES"), (e) => e.motivo === MOTIVO_CONECTOR.REPETICAO, "cursor repetido: motivo próprio (fase 4)");
});

test("transporte: retry limitado em 429/5xx, sem retry em 401, credencial nunca no log", async () => {
  const logs = []; const esperas = [];
  const respostas = [{ status: 503 }, { status: 429, headers: { get: () => "2" } }, { status: 200, json: async () => ({ ok: 1 }) }];
  const vistos = [];
  const f = async (url, init) => { vistos.push(init.headers); return respostas.shift(); };
  const t = criarTransporteDoPonto({ baseUrl: "https://ponto.exemplo.invalid", credenciais: async () => ({ cabecalhos: { authorization: "Bearer segredo-sintetico" } }), fetch: f, esperar: async (ms) => esperas.push(ms), log: (x) => logs.push(x) });
  assert.deepEqual(await t.requisitar("/x", { chaveIdempotencia: "k1" }), { ok: 1 });
  assert.deepEqual(esperas, [500, 2000]);
  assert.equal(vistos[0]["idempotency-key"], "k1");
  assert.equal(JSON.stringify(logs).includes("segredo-sintetico"), false);
  const t401 = criarTransporteDoPonto({ baseUrl: "https://ponto.exemplo.invalid", credenciais: async () => ({}), fetch: async () => ({ status: 401 }), esperar: async () => {} });
  await assert.rejects(t401.requisitar("/x"), (e) => e.motivo === MOTIVO_CONECTOR.AUTENTICACAO);
  const sempre = criarTransporteDoPonto({ baseUrl: "https://ponto.exemplo.invalid", credenciais: async () => ({}), fetch: async () => ({ status: 500 }), esperar: async () => {}, maxTentativas: 3 });
  await assert.rejects(sempre.requisitar("/x"), (e) => e.motivo === MOTIVO_CONECTOR.LIMITE && e.detalhes.tentativas === 3);
  assert.throws(() => criarTransporteDoPonto({ baseUrl: "http://sem-https.invalid", credenciais: async () => ({}) }));
  assert.deepEqual(semSegredos({ token: "x", a: { senha: "y", ok: "Bearer abc.def" } }), { token: "[protegido]", a: { senha: "[protegido]", ok: "Bearer [protegido]" } });
});

test("CPF: validação e máscara", () => {
  assert.equal(d.cpfValido("111.111.111-11"), false);
  assert.equal(d.mascararCpf("12345678909"), "***.456.789-**");
});
