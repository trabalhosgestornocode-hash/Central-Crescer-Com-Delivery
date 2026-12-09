// Financeiro 3.0 — COLABORADORES, FASE 2: importação de documentos, auditoria referência × valor, multiunidade, contrato ponto-v2.
// Dados 100% SINTÉTICOS (nomes, códigos, CNPJ e valores inventados). Os documentos reais ficam fora do repositório.
// Roda em memória (padrão) e no PostgreSQL isolado (FV2_REPOSITORIO=postgres).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { CODIGO, criarAdaptadorDePontoSintetico, criarCifraDeDadosPessoais, criarConectorDePonto, colaboradores as dom, importacaoFolha as imp } from "../../src/modules/financeiro-v2/index.js";
import { normalizarRegistro } from "../../src/modules/financeiro-v2/integracao/ponto/contrato.js";
import { ORG_A, OUTRO_USUARIO, TODAS, UNI_A, ctx, montar, rejeita } from "./helpers/cenario.js";
import { bytesSinteticos, eventosSinteticos, folhaFortesSintetica, hm } from "./helpers/folhaSintetica.js";

const cifra = criarCifraDeDadosPessoais(randomBytes(32));
const A = ctx();
const A_APROVADOR = ctx(ORG_A, UNI_A, TODAS, OUTRO_USUARIO);
const UNI_X = "aaaaaaaa-0000-4000-8000-00000000000a";
const UNI_Y = "aaaaaaaa-0000-4000-8000-00000000000b";

// Caso de referência ANONIMIZADO (mesma aritmética do caso real da competência 11/2026: salário 1.675,00, carga 180h, HE 50% de 31h
// lançada por 4,32). Pessoas e códigos são inventados.
const pessoaHE = { codigo: "900041", nome: "PESSOA SINTETICA HE", admissao: "01/09/2026", cargaH: 180, salario: 167500, fgts: 19980, eventos: [
  { codigo: "011", descricao: "Salário-Base", ref: "30 dia(s)", provento: 167500 },
  { codigo: "036", descricao: "Contribuição Negocial Anual", ref: "3%", desconto: 5025 },
  { codigo: "049", descricao: "Descanso Semanal Remunerado", ref: "7 dia(s)", provento: 19192 },
  { codigo: "050", descricao: "Adicional Noturno 20%", ref: "110h", provento: 20472 },
  { codigo: "060", descricao: "Hora Extra 50%", ref: "31h", provento: 432 },
  { codigo: "061", descricao: "Hora Extra 100%", ref: "22h39min", provento: 42154 },
  { codigo: "073", descricao: "Abono Indenizado", provento: 1000 },
  { codigo: "310", descricao: "INSS", ref: "9%", desconto: 20045 },
] };
const pessoaFerias = { codigo: "900035", nome: "PESSOA SINTETICA FERIAS", ocorrenciaAntes: "Férias (03/11/2026 a 02/12/2026)", admissao: "01/10/2025", cargaH: 220, salario: 167500, fgts: 1817, eventos: [
  { codigo: "011", descricao: "Salário-Base", ref: "2 dia(s)", provento: 11167 },
  { codigo: "061", descricao: "Hora Extra 100%", ref: "6h52min", provento: 10456 },
  { codigo: "310", descricao: "INSS", ref: "9%", desconto: 2044 },
] };
const pessoaNova = { codigo: "900046", nome: "PESSOA SINTETICA NOVA", admissao: "24/11/2026", cargaH: 210, salario: 167500, fgts: 3126, eventos: [
  { codigo: "011", descricao: "Salário-Base", ref: "7 dia(s)", provento: 39083 },
  { codigo: "073", descricao: "Abono Indenizado", provento: 1000 },
  { codigo: "999", descricao: "Rubrica Sintética Desconhecida", provento: 0 },
] };
const fatoresLegais = { HORA_EXTRA_50: { numerador: 3, denominador: 2, fonte: "teste" }, HORA_EXTRA_100: { numerador: 2, denominador: 1, fonte: "teste" }, ADICIONAL_NOTURNO: { numerador: 1, denominador: 5, fonte: "teste" } };

test("Fortes: lê empresa, competência, emissão, colaboradores, rubricas, referências, rodapé e confere os totalizadores das linhas", () => {
  const paginas = folhaFortesSintetica({ colaboradores: [pessoaNova, pessoaFerias, pessoaHE], porPagina: 2 });
  const doc = imp.lerFolhaFortes(paginas);
  assert.deepEqual([doc.empresa.cnpj, doc.competencia, doc.emissao, doc.versaoSistema, doc.colaboradores.length], ["11111111000191", "2026-11", "2026-12-07", "8.30.1", 3]);
  const he = doc.colaboradores.find((c) => c.codigo === "900041");
  assert.deepEqual([he.salarioContratualCentavos, he.cargaMensalSegundos, he.admissao, he.liquidoCentavos], [167500, hm(180), "2026-09-01", 167500 + 19192 + 20472 + 432 + 42154 + 1000 - 5025 - 20045]);
  const e060 = he.eventos.find((e) => e.codigo === "060");
  assert.deepEqual([e060.rubrica, e060.referencia.tipo, e060.referencia.segundos, e060.proventoCentavos], ["HORA_EXTRA_50", "HORAS", hm(31), 432]);
  assert.deepEqual(he.eventos.find((e) => e.codigo === "036").referencia, { texto: "3%", tipo: "PERCENTUAL", pontosBase: 300 });
  // ocorrência impressa ACIMA do cabeçalho pertence ao empregado seguinte (não ao anterior)
  assert.deepEqual(doc.colaboradores.find((c) => c.codigo === "900046").ocorrencias, []);
  assert.deepEqual(doc.colaboradores.find((c) => c.codigo === "900035").ocorrencias, [{ descricao: "Férias", inicio: "2026-11-03", fim: "2026-12-02" }]);
  assert.ok(doc.alertas.some((a) => a.tipo === "RUBRICA_SEM_MAPEAMENTO" && a.codigo === "999"), "código desconhecido nunca vira rubrica universal");
  const conf = imp.conferirTotalizadoresFortes(doc);
  assert.equal(conf.confere, true, JSON.stringify(conf.checagens.filter((c) => !c.confere)));
});

test("Fortes: Total Geral divergente das linhas NÃO confere; diferença de 1 min por arredondamento de impressão confere com nota", () => {
  const ruim = imp.lerFolhaFortes(folhaFortesSintetica({ colaboradores: [pessoaHE, pessoaFerias], totalGeral: { proventos: 1 } }));
  const c1 = imp.conferirTotalizadoresFortes(ruim);
  assert.equal(c1.confere, false);
  assert.ok(c1.checagens.some((c) => c.nome === "Total Geral proventos" && !c.confere));
  const arred = imp.lerFolhaFortes(folhaFortesSintetica({ colaboradores: [pessoaHE, pessoaFerias], horasTotal: { "061": hm(22, 39) + hm(6, 52) + 60 } }));
  const c2 = imp.conferirTotalizadoresFortes(arred);
  assert.equal(c2.confere, true);
  assert.equal(c2.checagens.find((c) => c.nome === "Total Geral 061 horas").nota, "ARREDONDAMENTO_DE_IMPRESSAO");
  const longe = imp.lerFolhaFortes(folhaFortesSintetica({ colaboradores: [pessoaHE, pessoaFerias], horasTotal: { "061": hm(22, 39) + hm(6, 52) + 600 } }));
  assert.equal(imp.conferirTotalizadoresFortes(longe).confere, false, "10 min a mais não é arredondamento");
  const esperado = imp.conferirTotalizadoresFortes(imp.lerFolhaFortes(folhaFortesSintetica({ colaboradores: [pessoaHE] })), { empregados: 1, HORA_EXTRA_50: 432, proventos: 999 });
  assert.equal(esperado.checagens.find((c) => c.nome === "esperado proventos").confere, false, "total esperado informado também é conferido");
});

test("auditoria: HE 50% de 31h lançada por 4,32 gera alerta de 428,39, com memória, hipótese de conversão e reflexos — sem corrigir", () => {
  const doc = imp.lerFolhaFortes(folhaFortesSintetica({ colaboradores: [pessoaHE] }));
  const a = imp.auditarReferencias(doc, fatoresLegais);
  assert.equal(a.alertas.length, 1, "AN 110h e HE100 22h39min conferem; só a HE 50% diverge");
  const x = a.alertas[0];
  assert.deepEqual([x.tipo, x.rubrica, x.valorOriginalCentavos, x.valorRecalculadoCentavos, x.diferencaCentavos, x.correcaoAutomatica], ["REFERENCIA_INCOMPATIVEL_COM_VALOR", "HORA_EXTRA_50", 432, 43271, 42839, false]);
  assert.match(x.memoria, /1675,00 ÷ 180h00min × 3\/2 × 31h = 432,71/);
  assert.deepEqual(x.hipoteses.map((h) => h.codigo), ["REFERENCIA_CENTESIMAL"], "31h transmitida como 0,31 h reproduz exatamente 4,32");
  assert.ok(x.reflexosARevisar.includes("DSR") && x.reflexosARevisar.includes("FGTS"));
  assert.equal(a.conferidos.length, 2);
  // sem regra (fator) nada é auditado; sem salário/carga vira pendência
  assert.equal(imp.auditarReferencias(doc, {}).alertas.length, 0);
  const semCarga = structuredClone(doc); semCarga.colaboradores[0].cargaMensalSegundos = null;
  assert.equal(imp.auditarReferencias(semCarga, fatoresLegais).pendencias.length, 3);
});

test("eventos do DP: horas em fração de dia viram segundos exatos; vazio ≠ zero; totais das linhas; observações viram ocorrências e alertas", () => {
  const linhas = eventosSinteticos({ linhas: [
    { nome: "PESSOA EVENTO UM", he50: hm(3, 40), he100: hm(14, 33), noturno: hm(27, 47), quebra: 165.83, faltas: 0 },
    { nome: "PESSOA EVENTO DOIS", he50: 0, he100: hm(11), noturno: 0, quebra: 165.83, faltas: 0 },
    { nome: "PESSOA EVENTO TRES", he50: hm(2, 47), he100: hm(22, 20), noturno: hm(17, 21), quebra: 165.83, faltas: 0 },
    { nome: "PESSOA EVENTO QUATRO", he50: 0, he100: 0, noturno: 0, faltas: 0 },
    { nome: null, he50: hm(1), he100: 0, noturno: 0, faltas: 0 },
  ], observacoes: [
    ["PESSOA EVENTO TRES", "Falta no dia: 04/11/2026"],
    ["PESSOA EVENTO DOIS", "Atestado médico no dia: 23/11/26"],
    ["PESSOA EVENTO QUATRO", "Pessoa pediu desligamento dia 02/12/2026"],
  ] });
  const r = imp.lerEventosDp([{ nome: "UNIDADE SINTETICA", linhas }, { nome: "OUTRA", linhas: eventosSinteticos({ linhas: [{ nome: null, he50: hm(1) }] }) }, { nome: "FOLGAS", linhas: [["EMPRESA", "NOMES", "DATA"], ["X", "Y", 1]] }]);
  assert.deepEqual([r.competencia, r.competenciaDetectada, r.precisaConfirmarCompetencia], ["2026-11", "2026-11", true]);
  assert.deepEqual(r.alertas.map((a) => a.tipo).sort(), ["ABA_FORA_DO_FORMATO", "ABA_SEM_COLABORADORES_NOMEADOS"]);
  const aba = r.abas[0];
  assert.equal(aba.linhas.length, 4);
  assert.equal(aba.linhas[0].he50 ?? aba.linhas[0].horasExtras50, hm(3, 40));
  assert.equal(aba.linhas[0].horasNormais, null, "célula vazia continua vazia");
  assert.equal(aba.linhas[1].horasExtras50, 0, "zero expresso continua zero");
  assert.deepEqual([aba.totais.quebraDeCaixa.soma, aba.totais.quebraDeCaixa.linhasComValor], [49749, 3]);
  assert.equal(aba.totais.horasExtras100.soma, hm(14, 33) + hm(11) + hm(22, 20));
  const tipos = aba.alertas.map((a) => a.tipo);
  for (const t of ["LINHA_SEM_NOME_COM_VALORES", "FALTA_NA_OBSERVACAO_SEM_HORAS", "ATESTADO_NA_OBSERVACAO_SEM_DIAS", "PEDIDO_DE_DESLIGAMENTO_SEM_DATA_EFETIVA"]) assert.ok(tipos.includes(t), t);
  assert.deepEqual(aba.linhas[3].ocorrencias, [{ tipo: "PEDIDO_DE_DESLIGAMENTO", dataInformada: "2026-12-02", dataEfetivaConfirmada: false }]);
  // sem título: competência precisa ser confirmada; confirmada diferente da escrita gera alerta
  const semTitulo = imp.lerEventosDp([{ nome: "U", linhas: eventosSinteticos({ titulo: "EVENTOS", linhas: [{ nome: "P", he50: 0 }] }) }]);
  assert.equal(semTitulo.competencia, null);
  assert.ok(imp.lerEventosDp([{ nome: "U", linhas }], { competenciaConfirmada: "2026-10" }).alertas.some((a) => a.tipo === "COMPETENCIA_CONFIRMADA_DIFERENTE_DA_DETECTADA"));
  // tabela colada (tabulação) e CSV (;) entram pelo mesmo leitor
  const colada = imp.matrizDeTexto("NOMES\tHORAS NORMAIS\t50%\t70%\t100%\tADCIONAL NOTURNO\nPESSOA COLADA\t\t03:40\t\t14:33\t0");
  const lida = imp.lerEventosDp([{ nome: "colada", linhas: colada }], { competenciaConfirmada: "2026-11" });
  assert.deepEqual([lida.abas[0].linhas[0].horasExtras50, lida.abas[0].linhas[0].horasExtras70, lida.abas[0].linhas[0].adicionalNoturno], [hm(3, 40), null, 0]);
});

test("multiunidade: o consolidado da empregadora é distribuído pela lotação; rateio por pontos-base fecha no centavo; sem lotação fica pendente", () => {
  const d = imp.distribuirPorLotacao(
    [{ colaboradorId: "c1", centavos: 100001 }, { colaboradorId: "c2", centavos: 50000 }, { colaboradorId: "c3", centavos: 777 }, { colaboradorId: "c4", centavos: 300 }],
    [{ colaboradorId: "c1", unidadeLotacaoId: "X", percentualRateioBp: 3333 }, { colaboradorId: "c1", unidadeLotacaoId: "Y", percentualRateioBp: 6667 },
      { colaboradorId: "c2", unidadeLotacaoId: "X" }, { colaboradorId: "c3", unidadeLotacaoId: "Y", percentualRateioBp: 5000 }],
  );
  assert.equal(d.distribuidoCentavos + d.pendenteCentavos, d.consolidadoCentavos);
  assert.deepEqual(d.pendentes.map((p) => [p.colaboradorId, p.motivo]), [["c3", "RATEIO_NAO_FECHA_100"], ["c4", "SEM_LOTACAO_CONFIRMADA"]]);
  const x = d.unidades.find((u) => u.unidadeLotacaoId === "X"); const y = d.unidades.find((u) => u.unidadeLotacaoId === "Y");
  assert.equal(x.centavos + y.centavos, 150001);
  assert.equal(x.centavos, 50000 + 33330, "maior resto, sem divisão por igual");
});

test("contrato ponto-v2: durações em segundos; v1 em minutos converte exato; extras por percentual; percentual repetido recusa", () => {
  const t = normalizarRegistro("TOTAIS", { colaboradorExterno: "e1", competencia: "2026-11", trabalhadosSeg: 3601, noturnosRelogioSeg: 3599, noturnosReduzidosSeg: 4113, extras: [{ percentualBp: 5000, segundos: 61 }, { percentualBp: 10000, segundos: 7 }], revisao: "1", diaDeReferencia: "ENTRADA" });
  assert.deepEqual([t.registro.trabalhadosSeg, t.registro.noturnosRelogioSeg, t.registro.noturnosReduzidosSeg, t.registro.extras.length, t.registro.diaDeReferencia], [3601, 3599, 4113, 2, "ENTRADA"]);
  const v1 = normalizarRegistro("TOTAIS", { colaboradorExterno: "e1", competencia: "2026-11", trabalhadosMin: 61, extrasMin: 5, revisao: "1" });
  assert.deepEqual([v1.registro.trabalhadosSeg, v1.registro.extras], [3660, [{ percentualBp: null, segundos: 300 }]]);
  assert.equal(normalizarRegistro("TOTAIS", { colaboradorExterno: "e1", competencia: "2026-11", extras: [{ percentualBp: 5000, segundos: 1 }, { percentualBp: 5000, segundos: 2 }], revisao: "1" }).erro.motivo, "PERCENTUAL_REPETIDO");
  assert.equal(normalizarRegistro("EVENTOS", { idExterno: "v", colaboradorExterno: "e1", data: "2026-11-05", tipo: "ATRASO", segundos: 125, revisao: "1" }).registro.segundos, 125);
  const j = normalizarRegistro("JORNADAS", { idExterno: "j", colaboradorExterno: "e1", vigenciaInicio: "2026-11-01", segundosPorDiaSemana: [0, 26400, 26400, 26400, 26400, 26430, 0] });
  assert.equal(j.registro.minutosPorDiaSemana, null, "segundos que não fecham minuto não são arredondados para minuto");
});

test("ponto: segundos não se perdem; jornada que cruza a meia-noite da virada da competência fica no dia da entrada (regra configurável à parte)", () => {
  const marc = (id, momento, tipo) => ({ id, colaboradorId: "c", momento, tipo, situacao: "VALIDA" });
  const r = dom.consolidarHoras({ competencia: "2026-11", marcacoes: [
    marc("a", "2026-11-30T21:59:30-03:00", "ENTRADA"), marc("b", "2026-12-01T02:00:45-03:00", "SAIDA"),
    marc("c", "2026-11-10T08:00:10-03:00", "ENTRADA"), marc("d", "2026-11-10T12:00:59-03:00", "SAIDA"),
  ], ajustes: [], regras: [{ id: "rn", tipo: "ADICIONAL_NOTURNO", vigenciaInicio: "2026-01-01", fonte: { tipo: "CCT", referencia: "sintética" }, parametros: { inicio: "22:00", fim: "05:00", percentualBp: 2000, segundosHoraNoturna: 3150, prorrogacao: false } }], jornadas: [] });
  assert.equal(r.totais.trabalhadosSeg, (4 * 3600 + 75) + (4 * 3600 + 49), "4h01min15s + 4h00min49s");
  assert.equal(r.totais.noturnosRelogioSeg, 4 * 3600 + 45, "22:00:00–02:00:45 (o meio minuto antes das 22h não é noturno)");
  assert.equal(r.totais.noturnosReduzidosSeg, Math.round(((4 * 3600 + 45) * 3600) / 3150), "hora reduzida separada da real; um único arredondamento");
  assert.deepEqual(r.detalhe.map((d) => d.dia), ["2026-11-10", "2026-11-30"]);
});

async function cenarioImportacao() {
  const m = montar({ cifraDeDadosPessoais: cifra });
  const n = m.nucleo;
  const he = await n.cadastrarColaborador(A, { nome: "Pessoa Sintetica HE", chave: "k1" });
  const fe = await n.cadastrarColaborador(A, { nome: "PESSOA SINTETICA FERIAS", chave: "k2" });
  await n.vincularIdentificador(A, { colaboradorId: he.id, tipo: "MATRICULA_DP", fonte: "FORTES_PESSOAL", valor: "900041" });
  return { ...m, n, he, fe };
}
const confirmar = (n, c, paginas, bytes, extra = {}) => n.confirmarFolhaFortes(c, { paginas, bytes, arquivoNome: "folha-sintetica.pdf", cnpjConfirmado: "11.111.111/0001-91", competenciaConfirmada: "2026-11", ...extra });

test("importação Fortes: prévia sem gravar; confirmação exige CNPJ, competência e correspondência; idempotente; retificação exige justificativa", async () => {
  const { n, he, fe } = await cenarioImportacao();
  const paginas = folhaFortesSintetica({ colaboradores: [pessoaHE, pessoaFerias] });
  const bytes = bytesSinteticos("v1");
  const p = await n.previaFolhaFortes(A, { paginas, bytes });
  assert.deepEqual(p.colaboradores.map((c) => [c.codigo, c.situacao]), [["900041", "CONFIRMADA"], ["900035", "SUGERIDA"]], "nome igual é só sugestão");
  assert.equal(p.podeConfirmar, false);
  assert.equal(p.totalizadores.confere, true);
  assert.equal((await n.consultarFolhas(A, { competencia: "2026-11" })).folhas?.length ?? 0, 0, "prévia não grava");
  await rejeita(confirmar(n, A, paginas, bytes), CODIGO.OPERACAO_INVALIDA); // sem correspondência confirmada da 900035
  await rejeita(confirmar(n, A, paginas, bytes, { cnpjConfirmado: "22.222.222/0001-00", confirmacoes: [{ chave: "900035", colaboradorId: fe.id }] }), CODIGO.ENTRADA_INVALIDA);
  await rejeita(confirmar(n, A, paginas, bytes, { competenciaConfirmada: "2026-10", confirmacoes: [{ chave: "900035", colaboradorId: fe.id }] }), CODIGO.ENTRADA_INVALIDA);
  const r1 = await confirmar(n, A, paginas, bytes, { confirmacoes: [{ chave: "900035", colaboradorId: fe.id }] });
  assert.equal(r1.folha.estado, "IMPORTADA");
  assert.equal(r1.folha.origem, "FOLHA_OFICIAL");
  assert.equal(r1.folha.documento.empresaCnpj, "11111111000191");
  assert.equal(r1.folha.auditoriaDocumento.alertas.length, 0, "sem regra cadastrada nenhum fator é presumido (nada auditado)");
  assert.ok(r1.folha.itens.some((i) => i.colaboradorId === he.id && i.rubrica === "HORA_EXTRA_50" && i.referencia.segundos === hm(31)));
  assert.equal((await confirmar(n, A, paginas, bytes)).idempotente, true, "mesmo arquivo: nada muda (a confirmação virou identificador)");
  // documento retificado (outro arquivo): nova versão, com justificativa
  const pag2 = folhaFortesSintetica({ colaboradores: [{ ...pessoaHE, eventos: pessoaHE.eventos.map((e) => (e.codigo === "060" ? { ...e, provento: 43271 } : e)) }, pessoaFerias] });
  await rejeita(confirmar(n, A, pag2, bytesSinteticos("v2")), CODIGO.ENTRADA_INVALIDA);
  const r2 = await confirmar(n, A, pag2, bytesSinteticos("v2"), { justificativa: "Folha retificada pelo DP (HE 50%)" });
  assert.equal(r2.folha.versaoFolha, 2);
  assert.ok(r2.diferencas.some((d) => d.rubrica === "HORA_EXTRA_50" && d.diferencaCentavos === 43271 - 432));
});

test("importação Fortes com regras cadastradas: alerta de referência × valor vai para a folha; importador não aprova (segregação)", async () => {
  const { n, fe } = await cenarioImportacao();
  await n.registrarRegraTrabalhista(A, { tipo: "HORA_EXTRA", fonte: { tipo: "LEI", referencia: "Referência sintética de teste" }, vigenciaInicio: "2026-01-01", parametros: { faixas: [{ percentualBp: 5000 }, { percentualBp: 10000 }] } });
  const paginas = folhaFortesSintetica({ colaboradores: [pessoaHE, pessoaFerias] });
  const r = await confirmar(n, A, paginas, bytesSinteticos("r"), { confirmacoes: [{ chave: "900035", colaboradorId: fe.id }] });
  const al = r.folha.auditoriaDocumento.alertas;
  assert.equal(al.length, 1);
  assert.deepEqual([al[0].rubrica, al[0].diferencaCentavos], ["HORA_EXTRA_50", 42839]);
  await n.conferirFolha(A, { competencia: "2026-11" });
  const f = (await n.consultarFolhas(A, { competencia: "2026-11" }));
  void f;
  await rejeita(n.aprovarFolha(A, { folhaId: r.folha.id }), CODIGO.PERMISSAO_INSUFICIENTE);
});

test("importação de eventos do DP: competência confirmada; vazio não vira zero; reimportar o mesmo arquivo é idempotente", async () => {
  const m = montar({ cifraDeDadosPessoais: cifra });
  const n = m.nucleo;
  const um = await n.cadastrarColaborador(A, { nome: "Pessoa Evento Um", chave: "e1" });
  const linhas = eventosSinteticos({ linhas: [{ nome: "PESSOA EVENTO UM", he50: hm(3, 40), he100: 0, noturno: hm(1), quebra: 165.83, faltas: 0 }] });
  const abas = [{ nome: "UNIDADE SINTETICA", linhas }];
  const bytes = bytesSinteticos("eventos");
  const p = await n.previaEventosDp(A, { abas, bytes });
  assert.equal(p.abas[0].linhas[0].situacao, "SUGERIDA");
  await rejeita(n.confirmarEventosDp(A, { abas, bytes, cnpjConfirmado: "11111111000191", confirmacoes: [{ chave: "PESSOA EVENTO UM", colaboradorId: um.id }] }), CODIGO.ENTRADA_INVALIDA);
  const r = await n.confirmarEventosDp(A, { abas, bytes, competenciaConfirmada: "2026-11", cnpjConfirmado: "11111111000191", confirmacoes: [{ chave: "PESSOA EVENTO UM", colaboradorId: um.id }] });
  assert.equal(r.folha.origem, "DP");
  const rub = r.folha.itens.map((i) => i.rubrica).sort();
  assert.deepEqual(rub, ["ADICIONAL_NOTURNO", "FALTAS", "HORA_EXTRA_100", "HORA_EXTRA_50", "QUEBRA_DE_CAIXA"], "HORAS_NORMAIS/70%/gratificação/atestado vazios não viram itens");
  assert.equal(r.folha.itens.find((i) => i.rubrica === "QUEBRA_DE_CAIXA").valorCentavos, 16583);
  assert.equal((await n.confirmarEventosDp(A, { abas, bytes, competenciaConfirmada: "2026-11", cnpjConfirmado: "11111111000191" })).idempotente, true);
});

test("sincronização parcial (com erro de registro) NÃO avança o cursor incremental", async () => {
  const m = montar({ cifraDeDadosPessoais: cifra });
  const n = m.nucleo;
  const ana = await n.cadastrarColaborador(A, { nome: "Pessoa Cursor", chave: "cur" });
  await n.vincularIdentificador(A, { colaboradorId: ana.id, tipo: "PONTO_EXTERNO", fonte: "SINTETICO", valor: "ext-1" });
  const comErro = criarAdaptadorDePontoSintetico({ paginas: { MARCACOES: [
    { idExterno: "y1", colaboradorExterno: "ext-1", momento: "2026-11-05T08:00:00-03:00", tipo: "ENTRADA", revisao: "1" },
    { idExterno: "y2", colaboradorExterno: "ext-nao-vinculado", momento: "2026-11-05T16:00:00-03:00", tipo: "SAIDA", revisao: "1" },
  ] } });
  const s1 = await n.sincronizarPonto(A, { conector: criarConectorDePonto({ habilitado: true, adaptador: comErro }), inicio: "2026-11-01", fim: "2026-11-30", modo: "INCREMENTAL", chave: "i1" });
  assert.equal(s1.situacao, "CONCLUIDA_COM_ERROS");
  assert.equal(s1.marcaIncremental, null);
  assert.equal(s1.marcaLida, "sintetico:2");
  const ok = criarAdaptadorDePontoSintetico({ paginas: { MARCACOES: [{ idExterno: "y1", colaboradorExterno: "ext-1", momento: "2026-11-05T08:00:00-03:00", tipo: "ENTRADA", revisao: "1" }] } });
  await n.sincronizarPonto(A, { conector: criarConectorDePonto({ habilitado: true, adaptador: ok }), inicio: "2026-11-01", fim: "2026-11-30", modo: "INCREMENTAL", chave: "i2" });
  assert.equal(ok.chamadas[0].desde, undefined, "a incremental seguinte recomeça (não usa a marca da parcial)");
});

test("distribuição da folha por lotação exige a leitura sensível e fecha com o consolidado", async () => {
  const { n, he, fe } = await cenarioImportacao();
  await n.registrarLotacao(A, { colaboradorId: he.id, unidadeLotacaoId: UNI_X, unidadeLotacaoNome: "Unidade X", principal: true, percentualRateioBp: 6000, vigenciaInicio: "2026-09-01", justificativa: "Lotação confirmada (sintética)" });
  await n.registrarLotacao(A, { colaboradorId: he.id, unidadeLotacaoId: UNI_Y, unidadeLotacaoNome: "Unidade Y", principal: false, percentualRateioBp: 4000, vigenciaInicio: "2026-09-01", justificativa: "Compartilhada (sintética)" });
  await confirmar(n, A, folhaFortesSintetica({ colaboradores: [pessoaHE, pessoaFerias] }), bytesSinteticos("d"), { confirmacoes: [{ chave: "900035", colaboradorId: fe.id }] });
  const d = await n.distribuicaoDaFolha(A, { competencia: "2026-11" });
  assert.equal(d.distribuidoCentavos + d.pendenteCentavos, d.consolidadoCentavos);
  assert.deepEqual(d.pendentes.map((p) => p.colaboradorId), [fe.id], "sem lotação confirmada não é distribuída");
  assert.equal(d.unidades.length, 2);
  await rejeita(n.distribuicaoDaFolha({ ...ctx(ORG_A, UNI_A, TODAS.filter((a) => !a.endsWith("colaboradores_sensivel"))), semHerancaDeColaboradores: true }, { competencia: "2026-11" }), CODIGO.PERMISSAO_INSUFICIENTE);
  void A_APROVADOR;
});
