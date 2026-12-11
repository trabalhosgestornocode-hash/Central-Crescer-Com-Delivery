// Financeiro 3.0 — COLABORADORES, FASE 3 (regras puras): vencimento salarial, provisão por colaborador, empresa empregadora e agenda
// do calendário. Dados 100% SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gestaoSalarial as g } from "../../src/modules/financeiro-v2/index.js";

const fonte = { tipo: "LEI", referencia: "teste sintético" };
const regra = (tipo, parametros, extra = {}) => ({ id: `r-${tipo}-${parametros.codigo ?? ""}`, tipo, fonte, parametros, vigenciaInicio: "2020-01-01", vigenciaFim: null, situacao: "ATIVA", ...extra });
const col = (extra = {}) => ({ id: "c1", nome: "PESSOA SINTETICA", admissao: "2025-01-01", desligamento: null, situacao: "ATIVO", ...extra });
const contrato = (sal, ini = "2025-01-01", fim = null, id = `k${sal}`) => ({ id, colaboradorId: "c1", salarioBaseCentavos: sal, tipoSalario: "MENSAL", vigenciaInicio: ini, vigenciaFim: fim, situacao: "ATIVA" });
const comp = (p, codigo) => p.componentes.find((c) => c.codigo === codigo);
const hm = (h, m = 0) => (h * 60 + m) * 60;

test("feriados nacionais: Páscoa calculada, Sexta-feira da Paixão e Consciência Negra; Carnaval não é feriado nacional", () => {
  assert.equal(g.pascoa(2026), "2026-04-05");
  assert.equal(g.pascoa(2027), "2027-03-28");
  const f = g.feriadosNacionais(2026).map((x) => x.data);
  assert.ok(f.includes("2026-04-03") && f.includes("2026-11-20") && f.includes("2026-12-25"));
  assert.ok(!f.includes("2026-02-17"), "Carnaval só entra cadastrado como feriado local");
});

test("vencimento do salário: 5º dia útil do mês seguinte, sábado conta (padrão de lei) e é parametrizável", () => {
  const nov = g.vencimento({ competencia: "2026-11" });
  assert.deepEqual([nov.vencimentoLegal, nov.dataOperacional, nov.regra.padraoDeLei], ["2026-12-05", "2026-12-05", true], "1/12 é terça: 1,2,3,4 e o sábado 5");
  assert.match(nov.regra.fonte.referencia, /CLT art\. 459/);
  const semSabado = g.vencimento({ competencia: "2026-11", regras: [regra("VENCIMENTO", { codigo: "SALARIO", modo: "DIA_UTIL", n: 5, sabadoUtil: false })] });
  assert.deepEqual([semSabado.vencimentoLegal, semSabado.regra.padraoDeLei], ["2026-12-07", false]);
  const antecipado = g.vencimento({ competencia: "2026-11", regras: [regra("VENCIMENTO", { codigo: "SALARIO", modo: "DIA_UTIL", n: 5, sabadoUtil: true, antecedenciaOperacionalDiasUteis: 1 })] });
  assert.deepEqual([antecipado.vencimentoLegal, antecipado.dataOperacional], ["2026-12-05", "2026-12-04"], "vencimento legal e data operacional são distintos");
});

test("vencimento: feriado nacional móvel, feriado local cadastrado e virada de ano", () => {
  assert.equal(g.vencimento({ competencia: "2026-03" }).vencimentoLegal, "2026-04-07", "1,2 · 3 é Sexta da Paixão · 4 sáb · 6 · 7");
  const local = g.vencimento({ competencia: "2026-11", regras: [regra("FERIADO", { datas: [{ data: "2026-12-03", nome: "Feriado municipal sintético" }] })] });
  assert.equal(local.vencimentoLegal, "2026-12-07");
  assert.match(local.memoria, /Feriado municipal sintético/);
  const virada = g.vencimento({ competencia: "2026-12" });
  assert.equal(virada.vencimentoLegal, "2027-01-07", "1/1 feriado; 2 sáb; 4,5,6,7");
});

test("vencimento: encargos e descontos a recolher NÃO herdam o do salário; férias e rescisão seguem a lei", () => {
  assert.equal(g.vencimento({ competencia: "2026-11", codigo: "FGTS" }).pendente, "SEM_REGRA_DE_VENCIMENTO");
  const fgts = g.vencimento({ competencia: "2026-11", codigo: "FGTS", regras: [regra("VENCIMENTO", { codigo: "FGTS", modo: "DIA_FIXO", dia: 20, ajuste: "ANTECIPAR", sabadoUtil: false })] });
  assert.equal(fgts.vencimentoLegal, "2026-12-18", "20/12/2026 é domingo: antecipa para sexta");
  const ferias = g.vencimento({ competencia: "2026-11", codigo: "FERIAS", dataDoEvento: "2026-11-03" });
  assert.equal(ferias.vencimentoLegal, "2026-10-31", "2 dias antes = domingo 1/11 → antecipa para o sábado");
  assert.equal(g.vencimento({ competencia: "2026-11", codigo: "RESCISAO" }).pendente, "SEM_DATA_DO_EVENTO");
  assert.throws(() => g.validarParametrosDeVencimento({ codigo: "FGTS", modo: "DIA_FIXO", dia: 20, sabadoUtil: false }), /ANTECIPAR ou POSTERGAR/);
});

test("provisão: mês cheio, admissão no meio (mês de 30 dias), fevereiro e mudança de salário no mês", () => {
  const cheio = g.provisaoDoColaborador({ competencia: "2026-11", hoje: "2026-12-01", colaborador: col(), contratos: [contrato(167500)] });
  assert.deepEqual([comp(cheio, "SALARIO").valorCentavos, comp(cheio, "SALARIO").status, cheio.situacao], [167500, "CONFIRMADO", "PARCIAL"], "sem ponto: horas variáveis desconhecidas → parcial");
  assert.equal(comp(cheio, "HORAS_VARIAVEIS").valorCentavos, null, "desconhecido nunca vira zero");
  const novo = g.provisaoDoColaborador({ competencia: "2026-11", hoje: "2026-12-01", colaborador: col({ admissao: "2026-11-24" }), contratos: [contrato(167500, "2026-11-24")] });
  assert.equal(comp(novo, "SALARIO").valorCentavos, 39083, "7 dias × 1.675,00 ÷ 30 (igual à folha oficial)");
  const fev = g.provisaoDoColaborador({ competencia: "2026-02", hoje: "2026-03-01", colaborador: col(), contratos: [contrato(167500)] });
  assert.equal(comp(fev, "SALARIO").valorCentavos, 167500, "fevereiro inteiro = 30 dias comerciais");
  const muda = g.provisaoDoColaborador({ competencia: "2026-11", hoje: "2026-12-01", colaborador: col(), contratos: [contrato(150000, "2025-01-01", "2026-11-15", "a"), contrato(180000, "2026-11-16", null, "b")] });
  assert.equal(comp(muda, "SALARIO").valorCentavos, 165000);
  const deslig = g.provisaoDoColaborador({ competencia: "2026-11", hoje: "2026-12-01", colaborador: col({ desligamento: "2026-11-10", situacao: "DESLIGADO" }), contratos: [contrato(150000)] });
  assert.equal(comp(deslig, "SALARIO").valorCentavos, 50000);
  const fora = g.provisaoDoColaborador({ competencia: "2026-11", hoje: "2026-12-01", colaborador: col({ admissao: "2026-12-02" }), contratos: [contrato(150000)] });
  assert.equal(fora.situacao, "SEM_VINCULO");
  const semSalario = g.provisaoDoColaborador({ competencia: "2026-11", hoje: "2026-12-01", colaborador: col(), contratos: [] });
  assert.deepEqual([semSalario.situacao, comp(semSalario, "SALARIO").valorCentavos], ["SEM_SALARIO", null]);
});

test("provisão: férias fora do salário (estimativa à parte), faltas, adiantamento abatido e benefício separado do líquido", () => {
  const eventos = [
    { id: "e1", colaboradorId: "c1", tipo: "FERIAS", inicio: "2026-11-03", fim: "2026-12-02", situacao: "ATIVO" },
    { id: "e2", colaboradorId: "c1", tipo: "QUEBRA_DE_CAIXA", competencia: "2026-11", valorCentavos: 5000, situacao: "ATIVO" },
  ];
  const beneficios = [
    { id: "b1", colaboradorId: "c1", tipo: "ADIANTAMENTO", competencia: "2026-11", valorCentavos: 30000, situacao: "ATIVO" },
    { id: "b2", colaboradorId: "c1", tipo: "VR", competencia: "2026-11", valorCentavos: 40000, situacao: "ATIVO" },
  ];
  const p = g.provisaoDoColaborador({ competencia: "2026-11", hoje: "2026-12-01", colaborador: col(), contratos: [contrato(167500)], eventos, beneficios });
  assert.equal(comp(p, "SALARIO").valorCentavos, 11167, "2 dias fora das férias (igual à folha oficial)");
  assert.deepEqual([comp(p, "FERIAS").natureza, comp(p, "FERIAS").valorCentavos], ["INFORMATIVO", 208444], "28 dias × 1.675 ÷ 30 × 4/3, à parte");
  assert.equal(p.brutoPrevistoCentavos, 11167 + 5000);
  assert.equal(p.liquidoPrevistoCentavos, 11167 + 5000 - 30000);
  assert.equal(p.beneficiosCentavos, 40000);
  assert.ok(p.liquidoParcial, "INSS/IRRF do empregado vêm da folha oficial");
  const f = g.provisaoDoColaborador({ competencia: "2026-11", hoje: "2026-12-01", colaborador: col(), contratos: [contrato(150000)], eventos: [{ colaboradorId: "c1", tipo: "FALTA", inicio: "2026-11-10", fim: "2026-11-11", situacao: "ATIVO" }] });
  assert.deepEqual([comp(f, "FALTAS").valorCentavos, comp(f, "DSR_SOBRE_FALTAS").valorCentavos], [10000, null]);
});

test("provisão: horas do ponto por percentual (31h a 50% = 432,71 — o mesmo do caso auditado), noturno reduzido e acumulado do mês", () => {
  const regras = [regra("DIVISOR_HORAS", { divisor: 180 }), regra("ADICIONAL_NOTURNO", { inicio: "22:00", fim: "05:00", percentualBp: 2000, segundosHoraNoturna: 3150, prorrogacao: true }), regra("ENCARGO_PATRONAL", { codigo: "FGTS", aliquotaBp: 800 })];
  const consolidados = [{ colaboradorId: "c1", competencia: "2026-11", origem: "PONTO_EXTERNO", totais: { extras: [{ percentualBp: 5000, segundos: hm(31) }, { percentualBp: 10000, segundos: hm(22, 39) }], noturnosReduzidosSeg: hm(110), noturnosRelogioSeg: hm(96, 15) } }];
  const p = g.provisaoDoColaborador({ competencia: "2026-11", hoje: "2026-11-15", colaborador: col(), contratos: [contrato(167500)], consolidados, regras });
  assert.equal(comp(p, "HORA_EXTRA_50").valorCentavos, 43271);
  assert.equal(comp(p, "HORA_EXTRA_100").valorCentavos, 42154);
  assert.equal(comp(p, "ADICIONAL_NOTURNO").valorCentavos, 20472);
  assert.equal(comp(p, "DSR_SOBRE_VARIAVEIS").valorCentavos, null);
  assert.equal(p.adicionaisEstimadosCentavos, 43271 + 42154 + 20472);
  assert.equal(comp(p, "ENCARGO_FGTS").valorCentavos, Math.round((167500 + 43271 + 42154 + 20472) * 8 / 100));
  assert.equal(p.acumuladoAteHojeCentavos, 83750 + 43271 + 42154 + 20472, "15 dias de salário + variáveis já apuradas");
  const semDivisor = g.provisaoDoColaborador({ competencia: "2026-11", hoje: "2026-11-15", colaborador: col(), contratos: [contrato(167500)], consolidados, regras: [] });
  assert.equal(comp(semDivisor, "HORA_EXTRA_50").motivo, "SEM_DIVISOR_DE_HORAS");
  assert.equal(g.rubricaDeHoraExtra(5050), "HORA_EXTRA_50_50", "percentual com fração não colide com 50%");
});

test("empresa empregadora: fontes divergentes ficam PENDENTES (nenhuma substitui a outra); a confirmação por documento prevalece", () => {
  const v = [
    { colaboradorId: "c1", cnpj: "11111111000191", nome: "EMPRESA SINTETICA A", fonte: "RELATORIO_EVENTOS", situacao: "INFORMADO" },
    { colaboradorId: "c1", cnpj: "22222222000100", nome: "EMPRESA SINTETICA B", fonte: "FOLHA_FORTES", situacao: "INFORMADO" },
  ];
  const pend = g.empregadorDe(v, "2026-11-30");
  assert.deepEqual([pend.situacao, pend.cnpj, pend.divergente, pend.informados.length], ["PENDENTE_CONFIRMACAO", null, true, 2]);
  const conf = g.empregadorDe([...v, { colaboradorId: "c1", cnpj: "22222222000100", nome: "EMPRESA SINTETICA B", fonte: "DOCUMENTO_INDIVIDUAL", situacao: "CONFIRMADO", vigenciaInicio: "2026-01-01", documentoReferencia: "contrato de trabalho" }], "2026-11-30");
  assert.deepEqual([conf.situacao, conf.cnpj, conf.divergente], ["CONFIRMADO", "22222222000100", true], "a divergência continua visível");
});

test("agenda da folha no calendário: agrupa por empresa e unidade, previsão marcada como estimativa e valores ocultos sem permissão", () => {
  const linhas = [
    { colaboradorId: "c1", nome: "B SINTETICA", competencia: "2026-11", vencimento: "2026-12-05", status: "PREVISTO", previstoCentavos: 100000, empresa: { cnpj: "1", nome: "E1" }, unidade: { id: "u1", nome: "U1" } },
    { colaboradorId: "c2", nome: "A SINTETICA", competencia: "2026-11", vencimento: "2026-12-05", status: "PREVISTO", previstoCentavos: 200000, empresa: { cnpj: "1", nome: "E1" }, unidade: { id: "u1", nome: "U1" } },
    { colaboradorId: "c3", nome: "C SINTETICA", competencia: "2026-11", vencimento: "2026-12-05", status: "OBRIGACAO_GERADA", previstoCentavos: 50000, aprovadoCentavos: 52000, obrigacao: { id: "o3", pagoCentavos: 2000, saldoCentavos: 50000 }, empresa: { cnpj: "2", nome: "E2" }, unidade: { id: "u2", nome: "U2" } },
  ];
  const [dia] = g.agendaDaFolha({ linhas, sensivel: true });
  assert.equal(dia.titulo, "FOLHA DE PAGAMENTO — COMPETÊNCIA 11/2026");
  assert.equal(dia.estimativa, false, "há obrigação real em um dos itens");
  const e1 = dia.grupos.find((x) => x.empresa.cnpj === "1");
  assert.deepEqual([e1.colaboradores, e1.previstoCentavos, e1.itens[0].colaborador], [2, 300000, "A SINTETICA"]);
  assert.equal(dia.grupos.find((x) => x.empresa.cnpj === "2").itens[0].saldoCentavos, 50000);
  const [oculto] = g.agendaDaFolha({ linhas, sensivel: false });
  assert.ok(oculto.grupos.every((x) => x.previstoCentavos === null && x.itens.every((i) => i.previstoCentavos === null && i.saldoCentavos === null)));
});

// ── 08/12: confirmação do fornecedor do ponto e orientação da contabilidade (dados fictícios) ─────────────────────────────
test("divisor INDIVIDUAL: a carga mensal do contrato vale para cada pessoa; a regra da unidade só cobre contrato sem carga", () => {
  const regras = [regra("DIVISOR_HORAS", { divisor: 220 })];
  const consolidados = [{ colaboradorId: "c1", competencia: "2026-11", origem: "PONTO_EXTERNO", totais: { extras: [{ percentualBp: 5000, segundos: hm(10) }] } }];
  const com180 = g.provisaoDoColaborador({ competencia: "2026-11", hoje: "2026-12-01", colaborador: col(), contratos: [{ ...contrato(180000), cargaMensalHoras: 180 }], consolidados, regras });
  const semCarga = g.provisaoDoColaborador({ competencia: "2026-11", hoje: "2026-12-01", colaborador: col(), contratos: [contrato(180000)], consolidados, regras });
  assert.equal(comp(com180, "HORA_EXTRA_50").valorCentavos, 15000, "180.000 ÷ 180 h × 10 h × 1,5");
  assert.equal(comp(semCarga, "HORA_EXTRA_50").valorCentavos, Math.round(180000 / 220 * 10 * 1.5));
  assert.match(comp(com180, "HORA_EXTRA_50").memoria, /carga mensal do contrato/);
  assert.match(comp(semCarga, "HORA_EXTRA_50").memoria, /contrato sem carga mensal/);
  const nada = g.provisaoDoColaborador({ competencia: "2026-11", hoje: "2026-12-01", colaborador: col(), contratos: [contrato(180000)], consolidados, regras: [] });
  assert.deepEqual([comp(nada, "HORA_EXTRA_50").valorCentavos, comp(nada, "HORA_EXTRA_50").motivo], [null, "SEM_DIVISOR_DE_HORAS"], "sem divisor: pendente, nunca presumido");
});

test("50% × 100%: extras de dia comum na faixa; folga e feriado no percentual de descanso; sem ele, PENDENTE; feriado dentro da jornada a conferir", () => {
  const detalhe = [
    { dia: "2026-11-03", trabalhadosSeg: hm(9), previstaMin: 480, extrasSeg: hm(1) },  // dia comum: 1 h a 50%
    { dia: "2026-11-08", trabalhadosSeg: hm(6), previstaMin: 0, extrasSeg: hm(6) },    // folga: 6 h no percentual de descanso
    { dia: "2026-11-20", trabalhadosSeg: hm(9), previstaMin: 480, extrasSeg: hm(1) },  // feriado: 1 h extra (descanso) + 8 h na jornada a conferir
  ];
  const consolidados = [{ colaboradorId: "c1", competencia: "2026-11", origem: "MARCACOES", totais: { extrasSeg: hm(8) }, detalhe }];
  const feriado = regra("FERIADO", { datas: [{ data: "2026-11-20", nome: "Feriado sintético" }] });
  const base = [{ ...contrato(220000), cargaMensalHoras: 220 }];
  const com = g.provisaoDoColaborador({ competencia: "2026-11", hoje: "2026-12-01", colaborador: col(), contratos: base, consolidados,
    regras: [feriado, regra("HORA_EXTRA", { faixas: [{ percentualBp: 5000 }], percentualDescansoBp: 10000 })] });
  assert.deepEqual([comp(com, "HORA_EXTRA_50").segundos, comp(com, "HORA_EXTRA_100").segundos], [hm(1), hm(7)]);
  assert.deepEqual([comp(com, "HORA_EXTRA_50").valorCentavos, comp(com, "HORA_EXTRA_100").valorCentavos], [1500, 14000]);
  assert.deepEqual([comp(com, "TRABALHO_EM_FERIADO").segundos, comp(com, "TRABALHO_EM_FERIADO").valorCentavos, comp(com, "TRABALHO_EM_FERIADO").motivo], [hm(8), null, "FERIADO_A_CONFERIR"]);
  const sem = g.provisaoDoColaborador({ competencia: "2026-11", hoje: "2026-12-01", colaborador: col(), contratos: base, consolidados,
    regras: [feriado, regra("HORA_EXTRA", { faixas: [{ percentualBp: 5000 }] })] });
  assert.equal(comp(sem, "HORA_EXTRA_100"), undefined, "sem regra de descanso não se presume 100%");
  assert.deepEqual([comp(sem, "HORA_EXTRA_DESCANSO_FERIADO").segundos, comp(sem, "HORA_EXTRA_DESCANSO_FERIADO").valorCentavos], [hm(7), null]);
});

test("atraso descontado UMA vez: extras ficam BRUTAS (sem compensar atraso) e o atraso é um desconto à parte", () => {
  const consolidados = [{ colaboradorId: "c1", competencia: "2026-11", origem: "PONTO_EXTERNO", totais: { extras: [{ percentualBp: 5000, segundos: hm(4) }] } }];
  const contratos = [{ ...contrato(220000), cargaMensalHoras: 220 }];
  const eventos = [{ colaboradorId: "c1", tipo: "ATRASO", competencia: "2026-11", segundos: hm(1), situacao: "ATIVO" }];
  const p = g.provisaoDoColaborador({ competencia: "2026-11", hoje: "2026-12-01", colaborador: col(), contratos, consolidados, eventos, regras: [] });
  assert.equal(comp(p, "HORA_EXTRA_50").segundos, hm(4), "4 h brutas — nunca 3 h líquidas");
  assert.equal(comp(p, "HORA_EXTRA_50").valorCentavos, 6000);
  assert.equal(p.componentes.filter((c) => c.codigo === "ATRASOS").length, 1);
  assert.equal(comp(p, "ATRASOS").valorCentavos, 1000, "1 h × 220.000 ÷ 220");
});
