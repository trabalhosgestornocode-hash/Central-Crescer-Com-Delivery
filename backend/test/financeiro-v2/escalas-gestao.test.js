// Escala da gestão (Colaboradores 3.0): modelos, edição em massa, troca, versões/aprovação e comparação com a escala do ponto. Dados 100% FICTÍCIOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { criarCifraDeDadosPessoais } from "../../src/modules/financeiro-v2/index.js";
import { aplicarEmMassa, cargaDoDia, compararComPonto, coberturaPorDia, duplicarGrade, gerarModelo, resumoPorPessoa, trocarPlantao, validarGrade } from "../../src/modules/financeiro-v2/dominio/escalasGestao.js";
import { UNI_A, ctx, montar } from "./helpers/cenario.js";

const A = ctx();
const cifra = criarCifraDeDadosPessoais(randomBytes(32));
const C1 = "11111111-1111-4111-8111-111111111111"; const C2 = "22222222-2222-4222-8222-222222222222";
const turno12 = { entrada: "18:00", saidaIntervalo: "22:00", retornoIntervalo: "23:00", saida: "06:00" };
const turno = { entrada: "11:00", saidaIntervalo: "15:00", retornoIntervalo: "16:00", saida: "20:00" };

test("modelo 12x36: dias alternados a partir do primeiro plantão; folga no dia seguinte; carga atravessa a meia-noite", () => {
  const g = gerarModelo({ modelo: "12X36", competencia: "2026-12", turno: turno12, primeiroTrabalho: "2026-12-01" });
  assert.equal(g["2026-12-01"].tipo, "TRABALHO"); assert.equal(g["2026-12-02"].tipo, "FOLGA"); assert.equal(g["2026-12-03"].tipo, "TRABALHO"); assert.equal(g["2026-12-31"].tipo, "TRABALHO");
  assert.deepEqual(cargaDoDia(g["2026-12-01"]), { previstoMin: 720, liquidoMin: 660 });
});

test("modelo 6x1: folga fixa no dia da semana ou a cada 7 dias; personalizado com 7 posições", () => {
  const dom = gerarModelo({ modelo: "6X1", competencia: "2026-12", turno, folgaSemana: 0 });
  assert.equal(dom["2026-12-06"].tipo, "FOLGA"); assert.equal(dom["2026-12-07"].tipo, "TRABALHO"); // 06/12/2026 é domingo
  const ciclo = gerarModelo({ modelo: "6X1", competencia: "2026-12", turno, primeiraFolga: "2026-12-03" });
  assert.deepEqual(["2026-12-03", "2026-12-10", "2026-12-17"].map((d) => ciclo[d].tipo), ["FOLGA", "FOLGA", "FOLGA"]);
  const pers = gerarModelo({ modelo: "PERSONALIZADO", competencia: "2026-12", padraoSemana: [null, turno, turno, turno, turno, turno, null] });
  assert.equal(pers["2026-12-05"].tipo, "FOLGA"); assert.equal(pers["2026-12-07"].tipo, "TRABALHO");
  assert.throws(() => gerarModelo({ modelo: "PERSONALIZADO", competencia: "2026-12", padraoSemana: [null] }), /7 dias/);
});

test("validação: horário inválido, intervalo pela metade e data fora da competência são recusados; sem registro = sem escala (nada inferido)", () => {
  assert.throws(() => validarGrade({ [C1]: { "2026-12-01": { tipo: "TRABALHO", entrada: "25:00", saida: "10:00" } } }, "2026-12"), /entrada/);
  assert.throws(() => validarGrade({ [C1]: { "2026-12-01": { tipo: "TRABALHO", entrada: "10:00", saida: "19:00", saidaIntervalo: "14:00" } } }, "2026-12"), /juntos/);
  assert.throws(() => validarGrade({ [C1]: { "2027-01-01": { tipo: "FOLGA" } } }, "2026-12"), /fora da competência/);
  const g = validarGrade({ [C1]: { "2026-12-01": { tipo: "FOLGA" } } }, "2026-12");
  assert.equal(g[C1]["2026-12-02"], undefined);
});

test("edição em massa, troca de plantão, duplicação e cobertura por dia e turno", () => {
  let g = aplicarEmMassa({}, { colaboradores: [C1, C2], datas: ["2026-12-01", "2026-12-02"], dia: { tipo: "TRABALHO", ...turno } });
  g = aplicarEmMassa(g, { colaboradores: [C2], datas: ["2026-12-02"], dia: { tipo: "FERIAS" } });
  const cob = coberturaPorDia(g, "2026-12", [C1, C2]);
  assert.deepEqual([cob[0].trabalhando, cob[0].turnos.MANHA, cob[1].trabalhando, cob[1].ferias, cob[2].semEscala], [2, 2, 1, 1, 2]);
  const t = trocarPlantao(g, { a: C1, b: C2, dataA: "2026-12-01", dataB: null, motivo: "Consulta médica" });
  assert.equal(t[C1]["2026-12-01"], undefined); assert.equal(t[C2]["2026-12-01"].troca.motivo, "Consulta médica");
  assert.throws(() => trocarPlantao(g, { a: C1, b: C2, dataA: "2026-12-05" }), /escalada/);
  const mesmaData = trocarPlantao({ [C1]: { "2026-12-01": { tipo: "TRABALHO", ...turno } }, [C2]: { "2026-12-01": { tipo: "TRABALHO", ...turno12 } } }, { a: C1, b: C2, dataA: "2026-12-01", dataB: "2026-12-01" });
  assert.equal(mesmaData[C1]["2026-12-01"].entrada, "18:00"); assert.equal(mesmaData[C2]["2026-12-01"].entrada, "11:00"); // trocaram os plantões; ninguém ficou sem escala
  const dup = duplicarGrade(gerarModelo({ modelo: "6X1", competencia: "2026-12", turno, folgaSemana: 0 }) && { [C1]: gerarModelo({ modelo: "6X1", competencia: "2026-12", turno, folgaSemana: 0 }) }, { de: "2026-12", para: "2027-01" });
  assert.equal(dup[C1]["2027-01-03"].tipo, "FOLGA"); // domingo
  assert.deepEqual(resumoPorPessoa({ [C1]: { "2026-12-01": { tipo: "TRABALHO", ...turno }, "2026-12-02": { tipo: "FOLGA" } } }, "2026-12")[0].semEscala, 29);
});

test("comparação com a escala do AvanteOne: igual, horário diferente, só na gestão, só no ponto; sem escala nos dois não vira falta nem folga", () => {
  const g = { [C1]: { "2026-12-01": { tipo: "TRABALHO", ...turno }, "2026-12-02": { tipo: "TRABALHO", ...turno }, "2026-12-03": { tipo: "FOLGA" }, "2026-12-04": { tipo: "TRABALHO", ...turno } } };
  const ponto = { [C1]: { "2026-12-01": { tipo: "work", ...turno }, "2026-12-02": { tipo: "work", ...turno, entrada: "10:40" }, "2026-12-03": { tipo: "day_off" }, "2026-12-05": { tipo: "work", ...turno }, "2026-12-06": { tipo: "unscheduled" } } };
  const r = compararComPonto(g, ponto, "2026-12");
  assert.equal(r.total.IGUAL, 2); assert.equal(r.total.HORARIO_DIFERENTE, 1); assert.equal(r.total.SO_NA_GESTAO, 1); assert.equal(r.total.SO_NO_PONTO, 1);
  assert.equal(r.total.SEM_ESCALA_NOS_DOIS, 31 - 5);
});

test("aplicação: rascunho → edição → aprovação; aprovar substitui a anterior com histórico; aprovada não é editável; duplicar cria novo rascunho", async () => {
  const n = montar({ cifraDeDadosPessoais: cifra }).nucleo;
  const r = await n.criarEscalaGestao(A, { competencia: "2026-12", nome: "Dezembro Subway" });
  assert.equal(r.estado, "RASCUNHO"); assert.equal(r.numero, 1);
  const e1 = await n.editarEscalaGestao(A, { escalaId: r.id, acao: { tipo: "MODELO", colaboradores: [C1], modelo: { modelo: "12X36", turno: turno12, primeiroTrabalho: "2026-12-01" } } });
  assert.equal(e1.linhas.find((l) => l.colaboradorId === C1).dias["2026-12-01"].tipo, "TRABALHO");
  const e2 = await n.editarEscalaGestao(A, { escalaId: r.id, acao: { tipo: "MASSA", colaboradores: [C1], datas: ["2026-12-03"], dia: { tipo: "FERIAS" } } });
  assert.equal(e2.linhas.find((l) => l.colaboradorId === C1).dias["2026-12-03"].tipo, "FERIAS");
  await assert.rejects(() => n.editarEscalaGestao(A, { escalaId: r.id, acao: { tipo: "MASSA", colaboradores: [C1], datas: ["2027-01-01"], dia: { tipo: "FOLGA" } } }), /fora da competência/);
  const ap = await n.aprovarEscalaGestao(A, { escalaId: r.id });
  assert.equal(ap.estado, "APROVADA");
  await assert.rejects(() => n.editarEscalaGestao(A, { escalaId: r.id, acao: { tipo: "NOME", nome: "x" } }), /Só o rascunho/);
  const copia = await n.duplicarEscalaGestao(A, { escalaId: r.id, competenciaDestino: "2026-12", nome: "Ajuste" });
  assert.equal(copia.estado, "RASCUNHO"); assert.equal(copia.numero, 2);
  await n.aprovarEscalaGestao(A, { escalaId: copia.id, justificativa: "Troca de plantão aprovada" });
  const q = await n.consultarEscalasGestao(A, { competencia: "2026-12" });
  assert.deepEqual(q.versoes.map((v) => v.estado), ["SUBSTITUIDA", "APROVADA"]); assert.equal(q.aprovadaId, copia.id);
  assert.equal(q.cobertura.length, 31); assert.equal(q.temEscalaDoPonto, false);
  const vazia = await n.criarEscalaGestao(A, { competencia: "2027-01" });
  await assert.rejects(() => n.aprovarEscalaGestao(A, { escalaId: vazia.id }), /vazia/);
});

test("operação do dia: jornada em andamento nunca é marcação faltante; atraso operacional ≠ desconto; madrugada pertence ao plantão da véspera (UTC−3)", async () => {
  const { situacaoDoDia } = await import("../../src/modules/financeiro-v2/dominio/escalasGestao.js");
  const dia = "2026-12-09"; const t = (hm, d = dia) => `${d}T${hm}:00-03:00`;
  const trab = { tipo: "TRABALHO", entrada: "11:00", saidaIntervalo: "15:00", retornoIntervalo: "16:00", saida: "20:00" };
  const noite = { tipo: "TRABALHO", entrada: "18:00", saida: "06:00" };
  const r = situacaoDoDia({ dia, agora: t("16:30"), pessoas: [
    { id: "a", nome: "A", escala: trab, marcacoes: [t("10:58"), t("15:02"), t("16:00")] },
    { id: "b", nome: "B", escala: trab, marcacoes: [t("11:25"), t("15:00")] },
    { id: "c", nome: "C", escala: trab, marcacoes: [] },
    { id: "d", nome: "D", escala: { tipo: "FOLGA" }, marcacoes: [] },
    { id: "e", nome: "E", escala: null, marcacoes: [t("12:00")] },
    { id: "f", nome: "F", escala: { ...trab, entrada: "17:00", saida: "23:00", saidaIntervalo: undefined, retornoIntervalo: undefined }, marcacoes: [] },
    { id: "g", nome: "G", escala: trab, marcacoes: [t("11:00"), t("15:00"), t("16:00"), t("20:05")] },
    { id: "h", nome: "H", escala: trab, marcacoes: [t("11:00")] },
    { id: "n", nome: "N", escala: { tipo: "FOLGA" }, escalaAnterior: noite, marcacoes: [t("18:00", "2026-12-08"), t("05:58")] }, // saiu de madrugada: marcação da véspera, não de hoje
  ] });
  const s = Object.fromEntries(r.linhas.map((l) => [l.nome, l]));
  assert.equal(s.A.situacao, "EM_SERVICO"); assert.equal(s.A.trabalhadoMin, 244 + 30);
  assert.equal(s.B.situacao, "NO_INTERVALO"); assert.equal(s.B.atrasoMin, 25);
  assert.equal(s.C.situacao, "SEM_ENTRADA"); assert.equal(s.C.atrasoEmCursoMin, 330); // em andamento: NÃO é marcação faltante
  assert.equal(s.D.situacao, "FOLGA"); assert.equal(s.E.situacao, "MARCOU_SEM_ESCALA"); assert.equal(s.F.situacao, "AGUARDANDO"); assert.equal(s.G.situacao, "FINALIZADO"); assert.equal(s.H.situacao, "EM_SERVICO");
  assert.equal(s.N.marcacoes, 0); assert.equal(s.N.situacao, "FOLGA");
  assert.equal(r.totais.marcacaoFaltante, 0);
  assert.equal(r.regras.toleranciaOperacionalMin, 0); assert.match(r.regras.atrasoTrabalhista, /motor trabalhista/);
  // depois do fim previsto (+ margem), a jornada incompleta vira pendência real; limiar operacional configurável
  const tarde = situacaoDoDia({ dia, agora: t("21:30"), regras: { toleranciaOperacionalMin: 30 }, pessoas: [
    { id: "c", nome: "C", escala: trab, marcacoes: [] }, { id: "h", nome: "H", escala: trab, marcacoes: [t("11:00")] }, { id: "b", nome: "B", escala: trab, marcacoes: [t("11:25"), t("15:00"), t("16:00"), t("20:00")] } ] });
  const u = Object.fromEntries(tarde.linhas.map((l) => [l.nome, l]));
  assert.equal(u.C.situacao, "SEM_MARCACAO"); assert.equal(u.H.situacao, "MARCACAO_FALTANTE"); assert.equal(u.B.atrasoMin, 0); // 25 min < limiar de 30
  // plantão noturno em andamento passando da meia-noite
  const noiteI = { ...noite, saidaIntervalo: "22:00", retornoIntervalo: "23:00" };
  const madruga = situacaoDoDia({ dia, agora: `2026-12-10T02:00:00-03:00`, pessoas: [{ id: "n", nome: "N", escala: noiteI, marcacoes: [t("17:58"), t("22:01"), t("23:02")] }] });
  assert.equal(madruga.linhas[0].situacao, "EM_SERVICO"); assert.equal(madruga.linhas[0].viraNoite, true);
  const longa = situacaoDoDia({ dia, agora: `2026-12-10T08:00:00-03:00`, pessoas: [{ id: "n", nome: "N", escala: noite, marcacoes: [t("18:00"), t("22:00"), t("23:00"), `2026-12-10T07:30:00-03:00`] }] });
  assert.equal(longa.linhas[0].situacao, "FINALIZADO"); assert.equal(longa.linhas[0].alertaJornadaLonga, true); // 12h30: alerta, não erro
});

test("operação do dia (aplicação): usa a escala aprovada e marcações do dia; sem escala aprovada nem do ponto, ninguém vira falta", async () => {
  const n = montar({ cifraDeDadosPessoais: cifra }).nucleo;
  const p = await n.cadastrarColaborador(A, { nome: "Pessoa Fictícia", chave: "op-1" });
  await n.vincularIdentificador(A, { colaboradorId: p.id, tipo: "PONTO_EXTERNO", fonte: "SINTETICO", valor: "op-1" });
  await n.registrarLotacao(A, { colaboradorId: p.id, unidadeLotacaoId: UNI_A, unidadeLotacaoNome: "Loja Fictícia A", vigenciaInicio: "2026-01-01", justificativa: "Lotação fictícia" });
  await n.importarMarcacoes(A, { fonte: "SINTETICO", registros: [{ idExterno: "m1", colaboradorExterno: "op-1", momento: "2026-12-09T11:02:00-03:00", tipo: "INDEFINIDA", revisao: "1" }] });
  const sem = await n.consultarOperacaoDoDia(A, { dia: "2026-12-09", agora: "2026-12-09T12:00:00-03:00" });
  assert.equal(sem.linhas[0].situacao, "MARCOU_SEM_ESCALA"); assert.ok(sem.aviso); assert.ok(sem.ultimaSincronizacao);
  const e = await n.criarEscalaGestao(A, { competencia: "2026-12", grade: { [p.id]: { "2026-12-09": { tipo: "TRABALHO", entrada: "11:00", saida: "20:00" } } } });
  await n.aprovarEscalaGestao(A, { escalaId: e.id });
  const com = await n.consultarOperacaoDoDia(A, { dia: "2026-12-09", agora: "2026-12-09T12:00:00-03:00" });
  assert.equal(com.linhas[0].situacao, "EM_SERVICO"); assert.equal(com.linhas[0].escalaFonte, "GESTAO"); assert.equal(com.totais.presentes, 1);
});

test("validação: plantão noturno sobreposto, interstício < 11h, vigência, férias, jornada >12h como alerta e cobertura", async () => {
  const { validarEscala } = await import("../../src/modules/financeiro-v2/dominio/escalasGestao.js");
  const noite = { tipo: "TRABALHO", entrada: "18:00", saida: "06:00" };
  const g = { [C1]: { "2026-12-01": noite, "2026-12-02": { ...noite, entrada: "05:00", saida: "10:00" }, "2026-12-04": { tipo: "TRABALHO", entrada: "08:00", saida: "21:00" }, "2026-12-05": { tipo: "TRABALHO", entrada: "06:00", saida: "10:00" } } };
  const r = validarEscala(g, "2026-12", { vigencias: { [C1]: { admissao: "2026-12-03" } }, ausencias: [{ colaboradorId: C1, inicio: "2026-12-04", fim: "2026-12-04", tipo: "FERIAS" }], coberturaMinima: 1, ativos: [C1] });
  const cod = (x) => x.map((y) => y.codigo);
  assert.ok(cod(r.erros).includes("SOBREPOSICAO_DE_TURNOS")); assert.ok(cod(r.erros).includes("ANTES_DA_ADMISSAO"));
  assert.ok(cod(r.avisos).includes("INTERSTICIO_MENOR_QUE_11H")); assert.ok(cod(r.avisos).includes("TRABALHO_EM_AUSENCIA")); assert.ok(cod(r.avisos).includes("JORNADA_ACIMA_DE_12H")); assert.ok(cod(r.avisos).includes("DIA_SEM_COBERTURA"));
  assert.ok(!cod(r.erros).includes("JORNADA_ACIMA_DE_12H"), "jornada longa é alerta, nunca erro automático");
  const ok = validarEscala({ [C1]: { "2026-12-01": noite, "2026-12-03": noite } }, "2026-12", { ativos: [C1], coberturaMinima: 0 });
  assert.deepEqual(ok.erros, []); // 12x36 regular: sem conflito
});

test("planilha da gestão (.xlsx real): formato matriz e longo; nome parcial exige mapeamento; erros por linha; importa como rascunho; aprovação bloqueada por conflito", async () => {
  const XLSX = (await import("xlsx")).default ?? (await import("xlsx"));
  const { abasDaPlanilha } = await import("../../src/modules/fv2-integracao/leitorDocumentosFolha.js");
  const n = montar({ cifraDeDadosPessoais: cifra }).nucleo;
  const mk = async (nome) => { const p = await n.cadastrarColaborador(A, { nome, chave: nome, admissao: "2026-01-05" }); await n.registrarLotacao(A, { colaboradorId: p.id, unidadeLotacaoId: UNI_A, unidadeLotacaoNome: "Loja Fictícia A", vigenciaInicio: "2026-01-05", justificativa: "Lotação fictícia" }); return p; };
  const ana = await mk("Ana Souza Fictícia"); const bia = await mk("Bia Lima Fictícia");
  const xlsxDe = (abas) => { const wb = XLSX.utils.book_new(); for (const [nm, rows] of abas) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), nm); return new Uint8Array(XLSX.write(wb, { type: "buffer", bookType: "xlsx" })); };
  const matriz = xlsxDe([["Dezembro", [["Colaborador", 1, 2, 3, 4, 5], ["Ana Souza Fictícia", "11:00-20:00", "11-20", "Folga", "18:00-06:00", "Férias"], ["Bia", "11:00-15:00/16:00-20:00", "", "Folga", "Afast.", "11:00-20:00"]]].map((x) => x)]);
  const p1 = await n.previaPlanilhaDeEscala(A, { competencia: "2026-12", abas: abasDaPlanilha(matriz, "escala.xlsx") });
  assert.equal(p1.podeImportar, false); assert.ok(p1.erros.some((e) => /pode ser Bia Lima/.test(e.mensagem)), "nome parcial não é presumido");
  assert.equal(p1.sugestoes[0].colaboradorId, bia.id);
  const p2 = await n.previaPlanilhaDeEscala(A, { competencia: "2026-12", abas: abasDaPlanilha(matriz, "escala.xlsx"), mapeamentos: { Bia: bia.id } });
  assert.equal(p2.erros.length, 0); assert.equal(p2.pessoas, 2); assert.equal(p2.resumoPessoas.find((r) => r.colaboradorId === ana.id).diasTrabalho, 3);
  const r = await n.importarPlanilhaDeEscala(A, { competencia: "2026-12", abas: abasDaPlanilha(matriz, "escala.xlsx"), mapeamentos: { Bia: bia.id } });
  assert.equal(r.estado, "RASCUNHO"); assert.equal(r.origem, "IMPORTACAO");
  const longa = xlsxDe([["Escala", [["Colaborador", "Data", "Tipo", "Entrada", "Saída intervalo", "Retorno", "Saída"], ["Ana Souza Fictícia", "2026-12-10", "Trabalho", "11:00", "15:00", "16:00", "20:00"], ["Ana Souza Fictícia", "11/12/2026", "Folga", null, null, null, null], ["Ana Souza Fictícia", "2026-12-10", "Folga"], ["Fulana Inexistente", "2026-12-12", "Folga"], ["Bia Lima Fictícia", "2027-01-02", "Folga"], ["Bia Lima Fictícia", "2026-12-14", "Trabalho", "25:00", null, null, "20:00"]]]]);
  const pl = await n.previaPlanilhaDeEscala(A, { competencia: "2026-12", abas: abasDaPlanilha(longa, "longa.xlsx") });
  const msgs = pl.erros.map((e) => e.mensagem).join(" | ");
  assert.match(msgs, /duas linhas para Ana/); assert.match(msgs, /Fulana Inexistente/); assert.match(msgs, /fora de 2026-12/); assert.match(msgs, /Horário inválido/);
  await assert.rejects(() => n.importarPlanilhaDeEscala(A, { competencia: "2026-12", abas: abasDaPlanilha(longa, "longa.xlsx") }), /erro\(s\)/);
  // rascunho com sobreposição não aprova
  const c = await n.criarEscalaGestao(A, { competencia: "2026-12", grade: { [ana.id]: { "2026-12-01": { tipo: "TRABALHO", entrada: "18:00", saida: "06:00" }, "2026-12-02": { tipo: "TRABALHO", entrada: "05:00", saida: "10:00" } } } });
  await assert.rejects(() => n.aprovarEscalaGestao(A, { escalaId: c.id }), /conflito/);
  const v = await n.validarEscalaGestao(A, { escalaId: c.id }); assert.equal(v.erros[0].codigo, "SOBREPOSICAO_DE_TURNOS");
});

test("aprovação: cobertura é alerta e não bloqueia; alerta trabalhista (descanso < 11h) exige ciência registrada; conflito impede", async () => {
  const n = montar({ cifraDeDadosPessoais: cifra }).nucleo;
  const mk = async (nome) => { const p = await n.cadastrarColaborador(A, { nome, chave: nome, admissao: "2026-01-05" }); await n.registrarLotacao(A, { colaboradorId: p.id, unidadeLotacaoId: UNI_A, unidadeLotacaoNome: "Loja Fictícia A", vigenciaInicio: "2026-01-05", justificativa: "Lotação fictícia" }); return p; };
  const a = await mk("Ana Descanso Fictícia");
  const g = { [a.id]: { "2026-12-01": { tipo: "TRABALHO", entrada: "14:00", saida: "23:00" }, "2026-12-02": { tipo: "TRABALHO", entrada: "07:00", saida: "12:00" } } }; // 8h de descanso entre os turnos; quase todos os dias sem cobertura
  const e = await n.criarEscalaGestao(A, { competencia: "2026-12", grade: g });
  const v = await n.validarEscalaGestao(A, { escalaId: e.id });
  assert.ok(v.avisos.some((x) => x.codigo === "DIA_SEM_COBERTURA" && x.natureza === "OPERACIONAL")); assert.ok(v.avisos.some((x) => x.codigo === "INTERSTICIO_MENOR_QUE_11H" && x.natureza === "TRABALHISTA"));
  await assert.rejects(() => n.aprovarEscalaGestao(A, { escalaId: e.id }), /ciência/);
  const ok = await n.aprovarEscalaGestao(A, { escalaId: e.id, cienciaTrabalhista: "Plantão excepcional combinado com o colaborador" });
  assert.equal(ok.estado, "APROVADA");
  const h = await n.historico?.(A, { tipo: "ESCALA_GESTAO", id: e.id }).catch(() => null);
  if (h) assert.match(JSON.stringify(h), /Ciência dos alertas trabalhistas/);
});
