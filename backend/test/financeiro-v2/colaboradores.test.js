// Financeiro 3.0 — COLABORADORES (0040). Dados 100% SINTÉTICOS: nenhum nome, CPF, salário ou horário é real.
// Roda em memória (padrão) e no PostgreSQL isolado (FV2_REPOSITORIO=postgres).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ACAO, CODIGO, criarAdaptadorDePontoSintetico, criarCifraDeDadosPessoais, criarConectorDePonto } from "../../src/modules/financeiro-v2/index.js";
import { ORG_A, ORG_B, OUTRO_USUARIO, TODAS, UNI_A, UNI_A2, UNI_B, ctx, montar, rejeita } from "./helpers/cenario.js";

const cifra = criarCifraDeDadosPessoais(randomBytes(32));
const A = ctx();
const A_APROVADOR = ctx(ORG_A, UNI_A, TODAS, OUTRO_USUARIO);
const B = ctx(ORG_B, UNI_B);
// 08/12: com a herança (0043) quem tem o Financeiro tem o módulo; estes contextos tiram a herança de propósito (concessão explícita)
const SEM_SENSIVEL = { ...ctx(ORG_A, UNI_A, TODAS.filter((a) => a !== ACAO.COLABORADORES_SENSIVEL)), semHerancaDeColaboradores: true };
const SO_FINANCEIRO = { ...ctx(ORG_A, UNI_A, TODAS.filter((a) => !a.includes("colaboradores_"))), semHerancaDeColaboradores: true };

function gerarCpf(base9) {
  const d = String(base9).padStart(9, "0").split("").map(Number);
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i += 1) s += d[i] * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  d.push(dv(9)); d.push(dv(10));
  return d.join("");
}

async function cenarioBase() {
  const m = montar({ cifraDeDadosPessoais: cifra });
  const n = m.nucleo;
  const ana = await n.cadastrarColaborador(A, { nome: "Pessoa Sintética Um", documento: gerarCpf(123456789), admissao: "2026-01-10", chave: "c1" });
  const bia = await n.cadastrarColaborador(A, { nome: "Pessoa Sintética Dois", chave: "c2" });
  await n.registrarContrato(A, { colaboradorId: ana.id, cargo: "Atendente", salarioBaseCentavos: 220000, vigenciaInicio: "2026-01-10", fonte: "Contrato sintético", justificativa: "Admissão" });
  await n.registrarContrato(A, { colaboradorId: bia.id, cargo: "Atendente", salarioBaseCentavos: 198000, vigenciaInicio: "2026-01-01", fonte: "Contrato sintético", justificativa: "Admissão" });
  await n.vincularIdentificador(A, { colaboradorId: ana.id, tipo: "PONTO_EXTERNO", fonte: "SINTETICO", valor: "ext-1" });
  await n.vincularIdentificador(A, { colaboradorId: bia.id, tipo: "PONTO_EXTERNO", fonte: "SINTETICO", valor: "ext-2" });
  return { ...m, n, ana, bia };
}

const regraNoturna = (inicio = "2026-01-01", percentualBp = 2000, ref = "CCT sintética 2026 cláusula X") => ({
  tipo: "ADICIONAL_NOTURNO", fonte: { tipo: "CCT", referencia: ref }, vigenciaInicio: inicio,
  parametros: { inicio: "22:00", fim: "05:00", percentualBp, segundosHoraNoturna: 3150, prorrogacao: false },
});
const divisor = { tipo: "DIVISOR_HORAS", fonte: { tipo: "DP", referencia: "Ofício sintético do DP" }, vigenciaInicio: "2026-01-01", parametros: { divisor: 220 } };

test("isolamento entre empresas: o colaborador da empresa A não existe para a empresa B", async () => {
  const { n, ana } = await cenarioBase();
  await rejeita(n.consultarPonto(B, { competencia: "2026-11", colaboradorId: ana.id }), CODIGO.NAO_ENCONTRADO);
  const vB = await n.consultarColaboradores(B, { competencia: "2026-11" });
  assert.equal(vB.colaboradores.length, 0);
  const outraUnidade = await n.consultarColaboradores(ctx(ORG_A, UNI_A2), { competencia: "2026-11" });
  assert.equal(outraUnidade.colaboradores.length, 0, "outra unidade (empresa) da mesma organização também não vê");
  await rejeita(n.registrarContrato(B, { colaboradorId: ana.id, cargo: "X", salarioBaseCentavos: 1, vigenciaInicio: "2026-11-01", fonte: "x", justificativa: "x" }), CODIGO.NAO_ENCONTRADO);
});

test("CPF cifrado, mascarado sem a permissão sensível e duplicidade de CPF barrada", async () => {
  const { n, repositorio, ana } = await cenarioBase();
  const lista = await n.consultarColaboradores(SEM_SENSIVEL, { competencia: "2026-11" });
  const um = lista.colaboradores.find((c) => c.id === ana.id);
  assert.match(um.documentoMascarado, /^\*\*\*\.\d{3}\.\d{3}-\*\*$/);
  assert.equal(um.documentoCifrado, undefined);
  assert.equal(JSON.stringify(lista).includes(gerarCpf(123456789)), false, "CPF em claro nunca sai na lista");
  await rejeita(n.cadastrarColaborador(A, { nome: "Outro Nome", documento: gerarCpf(123456789), chave: "c9" }), CODIGO.POSSIVEL_DUPLICIDADE);
  const semCifra = montar();
  await rejeita(semCifra.nucleo.cadastrarColaborador(A, { nome: "X", documento: gerarCpf(111222333), chave: "z" }), CODIGO.OPERACAO_INVALIDA);
  void repositorio;
});

test("permissões: sem colaboradores_ver nada é lido; sensível só com a ação própria e cada consulta é registrada", async () => {
  const { n, ana } = await cenarioBase();
  await rejeita(n.consultarColaboradores(SO_FINANCEIRO, { competencia: "2026-11" }), CODIGO.PERMISSAO_INSUFICIENTE);
  await rejeita(n.cadastrarColaborador(SO_FINANCEIRO, { nome: "X", chave: "x" }), CODIGO.PERMISSAO_INSUFICIENTE);
  await rejeita(n.revelarDadosSensiveis(SEM_SENSIVEL, { colaboradorId: ana.id, motivo: "Conferência" }), CODIGO.PERMISSAO_INSUFICIENTE);
  await rejeita(n.revelarDadosSensiveis(A, { colaboradorId: ana.id }), CODIGO.ENTRADA_INVALIDA); // sem motivo
  const r = await n.revelarDadosSensiveis(A, { colaboradorId: ana.id, motivo: "Conferência da folha de novembro" });
  assert.equal(r.colaborador.documento, gerarCpf(123456789));
  assert.equal(r.contratos[0].salarioBaseCentavos, 220000);
  const semSens = await n.consultarFolhas(SEM_SENSIVEL, { competencia: "2026-11" });
  assert.deepEqual(semSens.folhas, []);
  await rejeita(n.registrarRegraTrabalhista({ ...ctx(ORG_A, UNI_A, TODAS.filter((a) => a !== ACAO.COLABORADORES_APROVAR_FOLHA)), semHerancaDeColaboradores: true }, regraNoturna()), CODIGO.PERMISSAO_INSUFICIENTE);
});

test("transferência de unidade e trabalho em mais de uma unidade: o vínculo fica na empregadora, a lotação muda por vigência", async () => {
  const { n, ana } = await cenarioBase();
  await n.registrarLotacao(A, { colaboradorId: ana.id, unidadeLotacaoId: UNI_A, unidadeLotacaoNome: "Unidade A", centroCusto: "LOJA-A", vigenciaInicio: "2026-01-10", justificativa: "Admissão" });
  await n.registrarLotacao(A, { colaboradorId: ana.id, unidadeLotacaoId: UNI_A2, unidadeLotacaoNome: "Unidade A2", centroCusto: "LOJA-A2", vigenciaInicio: "2026-11-16", justificativa: "Transferência" });
  await n.registrarLotacao(A, { colaboradorId: ana.id, unidadeLotacaoId: UNI_A, unidadeLotacaoNome: "Unidade A", principal: false, percentualRateioBp: 3000, vigenciaInicio: "2026-11-16", justificativa: "Cobre fins de semana na unidade A" });
  const out = await n.consultarColaboradores(A, { competencia: "2026-10" });
  assert.equal(out.colaboradores.find((c) => c.id === ana.id).lotacao.unidadeLotacaoId, UNI_A);
  const nov = await n.consultarColaboradores(A, { competencia: "2026-11" });
  const l = nov.colaboradores.find((c) => c.id === ana.id);
  assert.equal(l.lotacao.unidadeLotacaoId, UNI_A2);
  assert.deepEqual(l.outrasLotacoes.map((o) => o.unidadeLotacaoId), [UNI_A]);
  assert.equal((await n.consultarColaboradores(A, { competencia: "2026-11", unidadeLotacaoId: UNI_A })).colaboradores.length, 1, "aparece no filtro das duas unidades");
  await rejeita(n.registrarLotacao(A, { colaboradorId: ana.id, unidadeLotacaoId: UNI_A, vigenciaInicio: "2026-11-01", justificativa: "Por cima" }), CODIGO.OPERACAO_INVALIDA);
});

test("jornada que atravessa a meia-noite (e o fim do mês) pertence ao dia da entrada; hora noturna reduzida pela regra cadastrada", async () => {
  const { n, ana } = await cenarioBase();
  await n.importarMarcacoes(A, { fonte: "SINTETICO", registros: [
    { idExterno: "m1", colaboradorExterno: "ext-1", momento: "2026-11-10T22:00:00-03:00", tipo: "ENTRADA", revisao: "1" },
    { idExterno: "m2", colaboradorExterno: "ext-1", momento: "2026-11-11T03:00:00-03:00", tipo: "SAIDA", revisao: "1" },
    { idExterno: "m3", colaboradorExterno: "ext-1", momento: "2026-10-31T23:00:00-03:00", tipo: "ENTRADA", revisao: "1" },
    { idExterno: "m4", colaboradorExterno: "ext-1", momento: "2026-11-01T02:00:00-03:00", tipo: "SAIDA", revisao: "1" },
  ] });
  // Sem regra cadastrada: horas aparecem, adicional noturno não é presumido.
  let p = await n.consultarPonto(A, { competencia: "2026-11", colaboradorId: ana.id });
  assert.equal(p.consolidado.totais.trabalhadosMin, 300);
  assert.equal(p.consolidado.totais.noturnosRelogioMin, null);
  await n.registrarRegraTrabalhista(A, regraNoturna());
  p = await n.consultarPonto(A, { competencia: "2026-11", colaboradorId: ana.id });
  assert.deepEqual(p.consolidado.detalhe.map((d) => d.dia), ["2026-11-10"], "a jornada de 31/10 é de outubro");
  assert.equal(p.consolidado.totais.noturnosRelogioMin, 300);
  assert.equal(p.consolidado.totais.noturnosReduzidosSeg, Math.round((300 * 60 * 3600) / 3150));
  const out = await n.consultarPonto(A, { competencia: "2026-10", colaboradorId: ana.id });
  assert.equal(out.consolidado.totais.trabalhadosMin, 180);
});

test("alterações e exclusões de marcações na origem: revisão altera a mesma linha (com histórico), remoção não apaga", async () => {
  const { n, repositorio, ana } = await cenarioBase();
  const v1 = criarAdaptadorDePontoSintetico({ paginas: { MARCACOES: [
    { idExterno: "x1", colaboradorExterno: "ext-1", momento: "2026-11-05T08:00:00-03:00", tipo: "ENTRADA", revisao: "1" },
    { idExterno: "x2", colaboradorExterno: "ext-1", momento: "2026-11-05T16:00:00-03:00", tipo: "SAIDA", revisao: "1" },
    { idExterno: "x3", colaboradorExterno: "ext-1", momento: "2026-11-06T08:00:00-03:00", tipo: "ENTRADA", revisao: "1" },
    { idExterno: "x4", colaboradorExterno: "ext-1", momento: "2026-11-06T12:00:00-03:00", tipo: "SAIDA", revisao: "1" },
    { idExterno: "x5", colaboradorExterno: "ext-desconhecido", momento: "2026-11-06T12:00:00-03:00", tipo: "SAIDA", revisao: "1" },
    { idExterno: "x6", colaboradorExterno: "ext-1", momento: "2026-11-06 12:00", tipo: "SAIDA", revisao: "1" },
  ] } });
  const s1 = await n.sincronizarPonto(A, { conector: criarConectorDePonto({ habilitado: true, adaptador: v1 }), inicio: "2026-11-01", fim: "2026-11-30", chave: "s1" });
  assert.equal(s1.situacao, "CONCLUIDA_COM_ERROS");
  assert.equal(s1.resumo.novas, 4);
  assert.deepEqual(s1.erros.map((e) => e.motivo ?? e.campo).sort(), ["COLABORADOR_NAO_VINCULADO", "SEM_FUSO_OU_INVALIDO"].sort().map((m) => (m === "SEM_FUSO_OU_INVALIDO" ? "SEM_FUSO_OU_INVALIDO" : m)));
  assert.equal((await n.sincronizarPonto(A, { conector: criarConectorDePonto({ habilitado: true, adaptador: v1 }), inicio: "2026-11-01", fim: "2026-11-30", chave: "s1" })).id, s1.id, "mesma chave = mesma sincronização");
  const v2 = criarAdaptadorDePontoSintetico({ paginas: { MARCACOES: [
    { idExterno: "x1", colaboradorExterno: "ext-1", momento: "2026-11-05T08:00:00-03:00", tipo: "ENTRADA", revisao: "1" },
    { idExterno: "x2", colaboradorExterno: "ext-1", momento: "2026-11-05T17:30:00-03:00", tipo: "SAIDA", revisao: "2", motivoAlteracaoOrigem: "Esqueceu de bater" },
    { idExterno: "x3", colaboradorExterno: "ext-1", momento: "2026-11-06T08:00:00-03:00", tipo: "ENTRADA", revisao: "2", removida: true },
    { idExterno: "x4", colaboradorExterno: "ext-1", momento: "2026-11-06T12:00:00-03:00", tipo: "SAIDA", revisao: "2", removida: true },
  ] } });
  const s2 = await n.sincronizarPonto(A, { conector: criarConectorDePonto({ habilitado: true, adaptador: v2 }), inicio: "2026-11-01", fim: "2026-11-30", chave: "s2" });
  assert.deepEqual([s2.resumo.revisadas, s2.resumo.removidas, s2.resumo.iguais], [1, 2, 1]);
  const p = await n.consultarPonto(A, { competencia: "2026-11", colaboradorId: ana.id });
  assert.equal(p.marcacoesBrutas.length, 4, "nada se apaga");
  assert.equal(p.consolidado.totais.trabalhadosMin, 570);
  const x2 = p.marcacoesBrutas.find((m) => m.idExterno === "x2");
  assert.equal(x2.alteradaNaOrigem, true);
  assert.ok(x2.versao >= 2, "versão incrementada; a anterior fica no histórico");
  void repositorio;
});

test("ajuste de ponto exige justificativa, nunca apaga a bruta e é bloqueado com folha fechada", async () => {
  const { n, ana, bia } = await cenarioBase();
  await n.importarMarcacoes(A, { fonte: "SINTETICO", registros: [
    { idExterno: "a1", colaboradorExterno: "ext-1", momento: "2026-11-03T09:00:00-03:00", tipo: "ENTRADA", revisao: "1" },
  ] });
  let p = await n.consultarPonto(A, { competencia: "2026-11", colaboradorId: ana.id });
  assert.equal(p.consolidado.inconsistencias[0].codigo, "ENTRADA_SEM_SAIDA");
  await rejeita(n.ajustarPonto(A, { colaboradorId: ana.id, tipo: "INCLUIR", novoMomento: "2026-11-03T17:00:00-03:00", tipoMarcacao: "SAIDA", chave: "j1" }), CODIGO.ENTRADA_INVALIDA);
  await n.ajustarPonto(A, { colaboradorId: ana.id, tipo: "INCLUIR", novoMomento: "2026-11-03T17:00:00-03:00", tipoMarcacao: "SAIDA", justificativa: "Saída confirmada pelo gerente", chave: "j1" });
  p = await n.consultarPonto(A, { competencia: "2026-11", colaboradorId: ana.id });
  assert.equal(p.consolidado.totais.trabalhadosMin, 480);
  assert.equal(p.marcacoesBrutas.length, 1);
  // Folha de outubro aprovada → ajuste em outubro barrado.
  const f = (await n.importarFolha(A, { competencia: "2026-10", itens: [{ colaboradorId: bia.id, rubrica: "SALARIO", natureza: "PROVENTO", valorCentavos: 198000 }] })).folha;
  await n.conferirFolha(A, { competencia: "2026-10" });
  await n.aprovarFolha(A_APROVADOR, { folhaId: f.id });
  await rejeita(n.ajustarPonto(A, { colaboradorId: ana.id, tipo: "INCLUIR", novoMomento: "2026-10-03T17:00:00-03:00", tipoMarcacao: "SAIDA", justificativa: "x", chave: "j2" }), CODIGO.OPERACAO_INVALIDA);
});

test("reimportação da mesma competência: mesmo conteúdo é idempotente; conteúdo novo gera versão; folha aprovada exige justificativa", async () => {
  const { n, ana, bia } = await cenarioBase();
  const itens = [{ colaboradorId: ana.id, rubrica: "SALARIO", natureza: "PROVENTO", valorCentavos: 220000 }, { colaboradorId: ana.id, rubrica: "INSS", natureza: "DESCONTO", valorCentavos: 17000 }, { colaboradorId: ana.id, rubrica: "FGTS", natureza: "ENCARGO_PATRONAL", valorCentavos: 17600 }];
  const v1 = (await n.importarFolha(A, { competencia: "2026-11", itens, arquivoNome: "folha-sintetica.csv" })).folha;
  assert.equal((await n.importarFolha(A, { competencia: "2026-11", itens: [...itens].reverse() })).idempotente, true);
  const r2 = await n.importarFolha(A, { competencia: "2026-11", itens: [...itens, { colaboradorId: bia.id, rubrica: "SALARIO", natureza: "PROVENTO", valorCentavos: 198000 }] });
  assert.equal(r2.folha.versaoFolha, 2);
  assert.equal(r2.diferencas.length, 1);
  const folhas = await n.consultarFolhas(A, { competencia: "2026-11" });
  assert.deepEqual(folhas.folhas.map((f) => [f.versaoFolha, f.estado]), [[2, "IMPORTADA"], [1, "SUBSTITUIDA"]]);
  assert.equal(folhas.folhas[0].totais.encargosCentavos, 17600, "encargo patronal separado");
  assert.equal(folhas.folhas[0].totais.descontosCentavos, 17000, "desconto do empregado separado");
  await n.conferirFolha(A, { competencia: "2026-11" });
  await rejeita(n.aprovarFolha(A, { folhaId: r2.folha.id }), CODIGO.PERMISSAO_INSUFICIENTE); // quem importou não aprova
  await n.aprovarFolha(A_APROVADOR, { folhaId: r2.folha.id });
  await rejeita(n.importarFolha(A, { competencia: "2026-11", itens }), CODIGO.ENTRADA_INVALIDA); // fechada: sem justificativa, não
  const v3 = await n.importarFolha(A, { competencia: "2026-11", itens, justificativa: "DP retificou: colaborador 2 admitido em dezembro" });
  assert.equal(v3.folha.versaoFolha, 3);
  assert.equal((await n.consultarFolhas(A, { competencia: "2026-11" })).folhas.find((f) => f.versaoFolha === 2).estado, "APROVADA", "a aprovada só sai quando a nova for aprovada");
  void v1;
  // Fase 3 (0041): a contabilização existe no núcleo (a rota HTTP só com FV2_COLABORADORES_CONTABILIZACAO); folha não APROVADA é recusada.
  await rejeita(n.contabilizarFolha(A, { folhaId: v3.folha.id }), CODIGO.OPERACAO_INVALIDA);
});

test("conferência: marcações × ponto × DP × folha oficial; divergência com valor e origem; justificar leva a CONFERIDA", async () => {
  const { n, ana } = await cenarioBase();
  await n.registrarRegraTrabalhista(A, regraNoturna());
  await n.importarMarcacoes(A, { fonte: "SINTETICO", registros: [
    { idExterno: "n1", colaboradorExterno: "ext-1", momento: "2026-11-10T22:00:00-03:00", tipo: "ENTRADA", revisao: "1" },
    { idExterno: "n2", colaboradorExterno: "ext-1", momento: "2026-11-11T03:00:00-03:00", tipo: "SAIDA", revisao: "1" },
  ] });
  await n.consolidarCompetencia(A, { competencia: "2026-11" });
  await n.registrarTotaisDoPonto(A, { fonte: "SINTETICO", registros: [{ colaboradorExterno: "ext-1", competencia: "2026-11", noturnosReduzidosMin: 300, revisao: "r1" }] });
  await n.importarFolha(A, { competencia: "2026-11", origem: "DP", itens: [{ colaboradorId: ana.id, rubrica: "ADICIONAL_NOTURNO", natureza: "PROVENTO", valorCentavos: 9000, referencia: { minutos: 343 } }] });
  const f = (await n.importarFolha(A, { competencia: "2026-11", itens: [{ colaboradorId: ana.id, rubrica: "ADICIONAL_NOTURNO", natureza: "PROVENTO", valorCentavos: 7500, referencia: { minutos: 300 } }, { colaboradorId: ana.id, rubrica: "SALARIO", natureza: "PROVENTO", valorCentavos: 220000 }] })).folha;
  const r = await n.conferirFolha(A, { competencia: "2026-11" });
  assert.equal(r.folha.estado, "DIVERGENTE");
  const porOrigem = Object.fromEntries(r.divergencias.map((d) => [d.origem, d]));
  assert.equal(porOrigem.DP.diferencaCentavos, 1500);
  assert.equal(porOrigem.MARCACOES.diferencaMinutos, 43, "a folha pagou hora de relógio; as marcações dão hora reduzida");
  assert.equal(porOrigem.PONTO_EXTERNO, undefined, "o ponto informou 300 = folha");
  for (const d of r.divergencias) await n.justificarDivergencia(A, { folhaId: f.id, chave: d.chave, justificativa: "Será corrigido por ajuste retroativo em dezembro" });
  const fs = await n.consultarFolhas(A, { competencia: "2026-11" });
  assert.equal(fs.folhas.find((x) => x.id === f.id).estado, "CONFERIDA");
});

test("benefícios e adiantamentos já existentes não se duplicam; prévia de obrigações abate adiantamento e não grava nada", async () => {
  const { n, repositorio, ana } = await cenarioBase();
  await n.registrarBeneficio(A, { colaboradorId: ana.id, tipo: "ADIANTAMENTO", competencia: "2026-11", valorCentavos: 50000 });
  assert.ok(await n.registrarBeneficio(A, { colaboradorId: ana.id, tipo: "ADIANTAMENTO", competencia: "2026-11", valorCentavos: 50000 }), "repetir = o mesmo");
  await rejeita(n.registrarBeneficio(A, { colaboradorId: ana.id, tipo: "ADIANTAMENTO", competencia: "2026-11", valorCentavos: 60000 }), CODIGO.POSSIVEL_DUPLICIDADE);
  const f = (await n.importarFolha(A, { competencia: "2026-11", itens: [
    { colaboradorId: ana.id, rubrica: "SALARIO", natureza: "PROVENTO", valorCentavos: 220000 },
    { colaboradorId: ana.id, rubrica: "INSS", natureza: "DESCONTO", valorCentavos: 17000 },
    { colaboradorId: ana.id, rubrica: "FGTS", natureza: "ENCARGO_PATRONAL", valorCentavos: 17600 },
  ] })).folha;
  await rejeita(n.previaDeObrigacoesDaFolha(A, { folhaId: f.id }), CODIGO.OPERACAO_INVALIDA); // não aprovada
  await n.conferirFolha(A, { competencia: "2026-11" });
  await n.aprovarFolha(A_APROVADOR, { folhaId: f.id });
  const p = await n.previaDeObrigacoesDaFolha(A, { folhaId: f.id });
  assert.equal(p.gravaNada, true);
  const liq = p.propostas.find((x) => x.grupo === "LIQUIDO_COLABORADOR");
  assert.equal(liq.valorCentavos, 220000 - 17000 - 50000);
  assert.equal(liq.acao, "CRIAR");
  assert.equal(p.propostas.find((x) => x.grupo === "ENCARGO_PATRONAL").valorCentavos, 17600);
  void repositorio;
});

test("sem regra de hora extra/divisor nada é estimado; registrar regra exige fonte e não aceita percentual presumido", async () => {
  const { n } = await cenarioBase();
  await rejeita(n.registrarRegraTrabalhista(A, { ...regraNoturna(), fonte: { tipo: "CCT" } }), CODIGO.ENTRADA_INVALIDA);
  await rejeita(n.registrarRegraTrabalhista(A, { ...regraNoturna(), parametros: { inicio: "22:00", fim: "05:00", segundosHoraNoturna: 3150, prorrogacao: false } }), CODIGO.ENTRADA_INVALIDA);
  await n.registrarRegraTrabalhista(A, regraNoturna("2026-01-01", 2000));
  await n.registrarRegraTrabalhista(A, regraNoturna("2026-11-16", 2500, "CCT sintética 2026/2027 cláusula Y"));
  await n.registrarRegraTrabalhista(A, divisor);
  const ad = await n.consultarAdicionais(A, { competencia: "2026-11" });
  assert.deepEqual(ad.regrasVigentes.filter((r) => r.tipo === "ADICIONAL_NOTURNO").map((r) => [r.vigenciaInicio, r.vigenciaFim]), [["2026-01-01", "2026-11-15"], ["2026-11-16", null]]);
});

test("isolamento do mesmo identificador externo: um id do ponto não aponta para dois vínculos", async () => {
  const { n, bia } = await cenarioBase();
  await rejeita(n.vincularIdentificador(A, { colaboradorId: bia.id, tipo: "PONTO_EXTERNO", fonte: "SINTETICO", valor: "ext-1" }), CODIGO.POSSIVEL_DUPLICIDADE);
});
