// 02/12/2026 (decisão do dono, substitui a metodologia de 25/11): sangria NÃO é despesa automática. Confirmar o relatório de sangrias do
// PDV (SAIPOS ou SWF) registra cada retirada como SANGRIA com destino pendente no Caixa Físico: nenhuma conta, nenhum pagamento, nada na
// DRE. Lançar como despesa continua possível, só pela ação EXPLÍCITA. Nada duplica. Dados SINTÉTICOS, em memória.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ESCRITAS, lancarRetiradasImportadas } from "../../src/modules/fv2-integracao/escritas.js";
import { CATALOGO } from "../../src/modules/mova-core/catalogo.js";
import { ACAO } from "../../src/modules/financeiro-v2/dominio/contexto.js";
import { ORG_A, UNI_A2, ctx, montar } from "./helpers/cenario.js";
import { xlsx } from "./helpers/formatos.js";

const c = ctx();
const JUST = "Teste sintético.";
const b64 = (bytes) => Buffer.from(bytes).toString("base64");

// ------------------------------------------------------------------ SAIPOS
const CAB = ["Vencimento", "Emissão", "Pagamento", "Conta", "Método de Pagamento", "Categoria", "Valor", "Pago", "Fornecedor", "Descrição"];
const ret = (dia, valor) => [`${dia}/11/2026`, `${dia}/11/2026`, `${dia}/11/2026`, "Cofre", null, "Frente de Caixa", valor, "Sim", null, "Retirada de Frente de Caixa"];
async function saipos(x = c, n0 = null) {
  const n = n0 ?? montar({ relogio: () => new Date("2026-11-25T15:00:00.000Z") }).nucleo;
  const W = (k, b) => ESCRITAS[k].fazer(n, x, b);
  await W("/configuracoes/unidade", { nomeExibicao: "Açaí sintético", justificativa: JUST });
  const caixa = await n.configurarContaFinanceira(x, { tipo: "CAIXA_FISICO", nome: "Caixa da loja" });
  const importar = async (linhas) => {
    const r = await W("/importacao/receber", { tipoRelatorio: "SAIPOS_MOVIMENTOS_CAIXA", periodoInicio: "2026-11-01", periodoFim: "2026-11-24", arquivoBase64: b64(xlsx([{ nome: "Financeiro", linhas: [CAB, ...linhas] }])), nomeArquivo: "retiradas.xlsx" });
    return W("/importacao/confirmar", { importacao: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST });
  };
  const contas = async () => (await n.consultarRegistros(x, { tipo: "OBRIGACAO" })).filter((o) => o.situacao !== "CANCELADA");
  const saidas = async () => (await n.consultarRegistros(x, { tipo: "MOVIMENTACAO" })).filter((m) => m.situacao !== "ESTORNADA" && m.sentido === "SAIDA");
  return { n, W, caixa, importar, contas, saidas };
}

const sangrias = async (n, x = c) => (await n.consultarRegistros(x, { tipo: "SANGRIA_CAIXA" })).filter((y) => y.destino !== "CANCELADA");

test("RP-1 SAIPOS: confirmar registra cada retirada como SANGRIA PENDENTE; nenhuma conta, nenhuma saída de caixa, nada na DRE", async () => {
  const u = await saipos();
  const r = await u.importar([ret("13", 23), ret("13", 170), ret("14", 45)]);
  assert.deepEqual([r.retiradasLancadasComoPagas.situacao, r.retiradasLancadasComoPagas.registradas, r.retiradasLancadasComoPagas.lancadas], ["SANGRIAS_PENDENTES", 3, 0]);
  assert.equal((await u.contas()).length, 0, "nenhuma despesa automática");
  assert.equal((await u.saidas()).length, 0, "nenhuma saída de caixa automática");
  const s = await sangrias(u.n);
  assert.deepEqual(s.map((x) => [x.data, x.valorCentavos, x.destino, x.origem, x.caixa]).sort(), [
    ["2026-11-13", 17000, "SANGRIA_DESTINO_NAO_IDENTIFICADO", "RELATORIO_PDV", "NAO_IDENTIFICADA"], ["2026-11-13", 2300, "SANGRIA_DESTINO_NAO_IDENTIFICADO", "RELATORIO_PDV", "NAO_IDENTIFICADA"],
    ["2026-11-14", 4500, "SANGRIA_DESTINO_NAO_IDENTIFICADO", "RELATORIO_PDV", "NAO_IDENTIFICADA"],
  ]);
});

test("RP-2 SAIPOS: reimportar não duplica sangrias; a despesa só nasce pela ação EXPLÍCITA, que também não duplica o lançamento manual", async () => {
  const u = await saipos();
  const forn = await u.n.registrarContraparte(c, { tipo: "FORNECEDOR", nome: "Sangrias" });
  const manual = await u.n.registrarObrigacao(c, { contraparteId: forn.id, valorOriginalCentavos: 7300, categoria: "OUTRAS_DESPESAS", descricao: "material de limpeza sintético", competencia: "2026-11", dataEmissao: "2026-11-07", vencimento: "2026-11-07" });
  await u.n.pagarContaAPagar(c, { obrigacaoId: manual.obrigacoes[0].id, contaId: u.caixa.id, dataEfetiva: "2026-11-07", valorCentavos: 7300 });
  await u.importar([ret("07", 73), ret("13", 23)]);
  await u.importar([ret("07", 73), ret("13", 23)]).catch(() => null); // mesmo arquivo de novo
  assert.equal((await sangrias(u.n)).length, 2, "duas retiradas, duas sangrias (reimportar não duplica)");
  assert.equal((await u.contas()).length, 1, "só a conta manual");
  await u.n.lancarSangriasComoDespesa(c, { periodoInicio: "2026-11-01", periodoFim: "2026-11-24", confirmar: true });
  assert.equal((await u.contas()).length, 2, "ação explícita: a manual + só a de 13/11");
  assert.equal((await u.saidas()).length, 2, "nenhuma segunda saída de caixa");
});

test("RP-3 sem a permissão de registrar: a importação é confirmada e as retiradas não somem (ficam para registrar)", async () => {
  const sem = ctx(undefined, undefined, Object.values(ACAO).filter((a) => a !== ACAO.REGISTRAR));
  const { nucleo: n } = montar({ relogio: () => new Date("2026-11-25T15:00:00.000Z") });
  await ESCRITAS["/configuracoes/unidade"].fazer(n, c, { nomeExibicao: "U", justificativa: JUST });
  await n.configurarContaFinanceira(c, { tipo: "CAIXA_FISICO", nome: "Caixa da loja" });
  const r = await ESCRITAS["/importacao/receber"].fazer(n, sem, { tipoRelatorio: "SAIPOS_MOVIMENTOS_CAIXA", periodoInicio: "2026-11-01", periodoFim: "2026-11-24", arquivoBase64: b64(xlsx([{ nome: "F", linhas: [CAB, ret("13", 23)] }])), nomeArquivo: "r.xlsx" });
  const conf = await ESCRITAS["/importacao/confirmar"].fazer(n, sem, { importacao: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST });
  assert.equal(conf.importacao.estado.startsWith("IMPORTADO"), true);
  assert.equal(conf.retiradasLancadasComoPagas.situacao, "NAO_REGISTRADAS");
  assert.equal((await n.consultarRegistros(c, { tipo: "OBRIGACAO" })).length, 0);
  assert.equal((await sangrias(n)).length, 0);
  const depois = await n.registrarSangriasDoRelatorio(c, { importacaoId: conf.importacao.id }); // quem tem a permissão registra depois
  assert.equal(depois.registradas, 1);
  assert.equal(await lancarRetiradasImportadas(n, c, { id: conf.importacao.id, tipoRelatorio: "SAIPOS_VENDAS" }), null, "outros relatórios não registram nada");
});

test("RP-4 isolamento: sangrias da unidade A não aparecem na unidade A2", async () => {
  const { nucleo: n } = montar({ relogio: () => new Date("2026-11-25T15:00:00.000Z") });
  const a = await saipos(c, n);
  await a.importar([ret("13", 23)]);
  const a2 = ctx(ORG_A, UNI_A2);
  await ESCRITAS["/configuracoes/unidade"].fazer(n, a2, { nomeExibicao: "Outra", justificativa: JUST });
  assert.equal((await sangrias(n, a2)).length, 0);
  assert.equal((await n.consultarRegistros(a2, { tipo: "OBRIGACAO" })).length, 0);
  assert.equal((await sangrias(n)).length, 1);
});

// ------------------------------------------------------------------ SWF
const LOJA = "SUBWAY LOJA SINTETICA";
const CABS = ["", "  Data/Hora", "", "    Motivo", "", "", "", "    Operador", "", "Valor "];
const mov = (dh, motivo, valor) => ["", "", dh, motivo, "", "", "", " OPERADORA SINTETICA", "", valor];
const sub = (q, v) => ["", "", ` (${q})`, "", "", "", "", "", "", `R$ ${v}`];
const arquivoSwf = () => xlsx([{ nome: "sangrias", linhas: [
  ["", "", "", "", "SANGRIAS"], ["", "", "", "", LOJA], ["", "  02/11/2026 a 02/11/2026"], CABS,
  ["", "  Seg, 02/11/2026"], mov("02/11/2026 16:28:15", "SEGURANCA", "60,00"), mov("02/11/2026 17:00:00", "XPTO QUALQUER COISA", "15,00"), mov("02/11/2026 18:00:00", "ADIANTAMENTO PESSOA A", "50,00"), sub(3, "125,00"),
  ["", " (3)", "", "", "", "", "", "", "", "R$ 125,00"],
] }]);

test("RP-5 SWF: confirmar registra as 3 retiradas como sangrias pendentes; a regra do SWF vira só SUGESTÃO; lançar continua explícito", async () => {
  const { nucleo: n } = montar({ relogio: () => new Date("2026-11-20T15:00:00.000Z") });
  const W = (k, b) => ESCRITAS[k].fazer(n, c, b);
  await W("/configuracoes/unidade", { nomeExibicao: "Subway sintética", justificativa: JUST });
  await n.configurarFontesDeFaturamento(c, { fontes: ["SWF", "IFOOD", "NOVENTA_E_NOVE_FOOD"], lojasSwf: [LOJA], justificativa: JUST });
  await n.configurarContaFinanceira(c, { tipo: "CAIXA_FISICO", nome: "Caixa da loja" });
  const r = await n.receberArquivoParaImportacao(c, { fonte: "OUTRO", tipoRelatorio: "SWF_SANGRIAS", tipoMime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", conteudo: arquivoSwf(), periodoInicio: "2026-11-02", periodoFim: "2026-11-02" });
  const conf = await W("/importacao/confirmar", { importacao: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST });
  assert.equal(conf.retiradasLancadasComoPagas.registradas, 3, JSON.stringify(conf.retiradasLancadasComoPagas));
  assert.equal((await n.consultarRegistros(c, { tipo: "OBRIGACAO" })).length, 0, "nenhuma despesa automática (nem a de segurança)");
  const s = await sangrias(n);
  assert.deepEqual(s.map((x) => x.valorCentavos).sort((a, b) => a - b), [1500, 5000, 6000]);
  assert.ok(s.every((x) => x.destino === "SANGRIA_DESTINO_NAO_IDENTIFICADO"));
  // A prévia do SWF continua disponível para o lançamento explícito (com a sugestão das regras).
  const prev = await n.previaSangriasSwf(c, { periodoInicio: "2026-11-01", periodoFim: "2026-11-20" });
  assert.equal(prev.itens.find((i) => i.valorCentavos === 1500).classificacaoProvisoria, true);
});

test("RP-6 MOVA (sangrias_registradas): depois do lançamento EXPLÍCITO, localiza a retirada paga no dia com valor e categoria; provisória sinalizada", async () => {
  const u = await saipos();
  await u.importar([ret("13", 23)]);
  await u.n.lancarSangriasComoDespesa(c, { periodoInicio: "2026-11-01", periodoFim: "2026-11-24", confirmar: true });
  const porta = { ler: (op, _e, a) => (op === "consultarSangriasSwf" ? Promise.reject(new Error("unidade sem SWF")) : u.n.previaSangriasComoDespesa(c, a)) };
  const r = await CATALOGO.sangrias_registradas.executar({ porta, escopo: {}, args: { inicio: "2026-11-01", fim: "2026-11-24" } });
  assert.equal(r.dados.pdv, "SAIPOS");
  const it = r.dados.itens.find((x) => x.valorCentavos === 2300);
  assert.deepEqual([it.data, it.paga, it.classificacaoProvisoria], ["2026-11-13", true, true]);
  assert.ok(r.fatos.some((f) => f.valorCentavos === 2300 && f.significado === "PAGO" && f.periodo === "2026-11-13"));
});

test("RP-7 retirada que SUMIU do relatório mais novo do mesmo período: a sangria continua (nunca cancelada sozinha) e ganha alerta", async () => {
  const u = await saipos();
  await u.importar([ret("13", 23), ret("13", 170), ret("14", 45)]);
  const r = await u.importar([ret("13", 23), ret("14", 45), ["22/11/2026", "22/11/2026", "22/11/2026", "Cofre", null, "Frente de Caixa", 7, "Sim", null, "Retirada de Frente de Caixa"]]);
  assert.equal(r.retiradasLancadasComoPagas.ausentesNoRelatorio, 1);
  const s = await sangrias(u.n);
  assert.equal(s.length, 4, "3 anteriores + 1 nova; nenhuma cancelada");
  const ausente = s.find((x) => x.valorCentavos === 17000);
  assert.equal(ausente.destino, "SANGRIA_DESTINO_NAO_IDENTIFICADO");
  assert.match(ausente.dados.alertas.at(-1), /não aparece no relatório mais recente/);
  assert.equal(s.filter((x) => x.dados?.ausenteNoRelatorio).length, 1, "só a ausente é marcada");

});

// ------------------------------------------------------------------ ensaio executável da 0038 (03/12/2026)
// Os usuários de produção têm concessão SEM financeiro_v2.conferir_caixa_fisico (ação nova da 0038). Antes da correção, a sugestão do
// SWF e o alerta de retirada ausente eram UPDATEs que a política do banco só deixava para quem confere o caixa físico: a importação era
// confirmada e as sangrias ficavam NAO_REGISTRADAS. Em PostgreSQL a concessão gravada é a do contexto da PRIMEIRA operação do usuário.
import { EM_POSTGRES } from "./helpers/postgres.js";
import { exigirCaixaFisicoParaSangrias } from "../../src/modules/fv2-integracao/escritas.js";
const SO_REGISTRA = Object.values(ACAO).filter((a) => a !== ACAO.CONFERIR_CAIXA_FISICO);
const REGISTRANTE = "cccccccc-0000-4500-8000-0000000000e1";

test("RP-8 quem só REGISTRA (concessão anterior à 0038): sugestão do SWF, reimportação, retirada ausente e correção na origem gravam; classificar exige a ação nova (também no banco)", async () => {
  const reg = ctx(ORG_A, undefined, SO_REGISTRA, REGISTRANTE);
  const { nucleo: n } = montar({ relogio: () => new Date("2026-11-25T15:00:00.000Z") });
  await ESCRITAS["/configuracoes/unidade"].fazer(n, c, { nomeExibicao: "Loja sintética", justificativa: JUST });
  await n.configurarFontesDeFaturamento(c, { fontes: ["SWF", "IFOOD", "NOVENTA_E_NOVE_FOOD"], lojasSwf: [LOJA], justificativa: JUST });
  await n.configurarContaFinanceira(c, { tipo: "CAIXA_FISICO", nome: "Caixa da loja" });
  await n.listarPropostas(reg, {}); // primeira operação do usuário: em PostgreSQL grava a concessão SEM a ação nova
  const swf = await n.receberArquivoParaImportacao(reg, { fonte: "OUTRO", tipoRelatorio: "SWF_SANGRIAS", tipoMime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", conteudo: arquivoSwf(), periodoInicio: "2026-11-02", periodoFim: "2026-11-02" });
  const r1 = await ESCRITAS["/importacao/confirmar"].fazer(n, reg, { importacao: swf.importacao.id, impressaoPrevia: swf.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST });
  assert.equal(r1.retiradasLancadasComoPagas.situacao, "SANGRIAS_PENDENTES", JSON.stringify(r1.retiradasLancadasComoPagas));
  assert.equal(r1.retiradasLancadasComoPagas.registradas, 3);
  assert.ok((await sangrias(n)).some((s) => s.dados?.sugestao), "a sugestão do SWF nasce com a sangria");
  // SAIPOS (outra unidade): importar, reimportar com uma retirada a menos (alerta = UPDATE) — tudo por quem só registra.
  const c2 = ctx(ORG_A, UNI_A2); const reg2 = ctx(ORG_A, UNI_A2, SO_REGISTRA, REGISTRANTE);
  await ESCRITAS["/configuracoes/unidade"].fazer(n, c2, { nomeExibicao: "Açaí sintético", justificativa: JUST });
  await n.configurarContaFinanceira(c2, { tipo: "CAIXA_FISICO", nome: "Caixa da loja" });
  await n.listarPropostas(reg2, {});
  const importar = async (linhas) => {
    const r = await ESCRITAS["/importacao/receber"].fazer(n, reg2, { tipoRelatorio: "SAIPOS_MOVIMENTOS_CAIXA", periodoInicio: "2026-11-01", periodoFim: "2026-11-24", arquivoBase64: b64(xlsx([{ nome: "Financeiro", linhas: [CAB, ...linhas] }])), nomeArquivo: "retiradas.xlsx" });
    return ESCRITAS["/importacao/confirmar"].fazer(n, reg2, { importacao: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST });
  };
  assert.equal((await importar([ret("13", 23), ret("13", 170)])).retiradasLancadasComoPagas.registradas, 2);
  const r3 = await importar([ret("13", 23)]);
  assert.equal(r3.retiradasLancadasComoPagas.situacao, "SANGRIAS_PENDENTES", JSON.stringify(r3.retiradasLancadasComoPagas));
  assert.equal(r3.retiradasLancadasComoPagas.ausentesNoRelatorio, 1);
  // Classificar: a aplicação recusa sem a ação; em PostgreSQL o BANCO recusa mesmo que a aplicação deixe (contexto forjado).
  const alvo = (await sangrias(n, c2)).find((s) => s.valorCentavos === 2300 && s.origem === "RELATORIO_PDV");
  await assert.rejects(n.classificarSangria(reg2, { sangriaId: alvo.id, destino: "RETIRADA_PATRIMONIAL", justificativa: JUST }));
  if (EM_POSTGRES) {
    const forjado = ctx(ORG_A, UNI_A2, Object.values(ACAO), REGISTRANTE);
    await assert.rejects(n.classificarSangria(forjado, { sangriaId: alvo.id, destino: "RETIRADA_PATRIMONIAL", justificativa: JUST }), (e) => e.codigo === "FV2_INTEGRIDADE_VIOLADA" || e.codigo === "FV2_PERMISSAO_INSUFICIENTE");
  }
  const cl = await n.classificarSangria(c2, { sangriaId: alvo.id, destino: "RETIRADA_PATRIMONIAL", justificativa: JUST });
  assert.equal(cl.sangria?.destino ?? cl.destino, "RETIRADA_PATRIMONIAL");
});

test("RP-9 Caixa Físico indisponível (0038 ausente): o relatório de sangrias NÃO é confirmado — nada fica sem destino", async () => {
  let confirmou = false;
  const n = {
    consultarImportacao: async () => ({ id: "x", tipoRelatorio: "SAIPOS_MOVIMENTOS_CAIXA", periodoInicio: "2026-11-01", periodoFim: "2026-11-24" }),
    consultarCaixaFisico: async () => { throw new Error('relation "fv2_sangria_caixa" does not exist'); },
    confirmarImportacao: async () => { confirmou = true; return {}; },
  };
  const id = "aaaaaaaa-0000-4500-8000-00000000ffff";
  await assert.rejects(ESCRITAS["/importacao/confirmar"].fazer(n, c, { importacao: id, impressaoPrevia: "p" }), (e) => e.codigo === "CAIXA_FISICO_INDISPONIVEL" && e.codigoHttp === 503);
  assert.equal(confirmou, false);
  // Outros relatórios seguem sem consultar o Caixa Físico.
  n.consultarImportacao = async () => ({ id: "x", tipoRelatorio: "SAIPOS_VENDAS" });
  await ESCRITAS["/importacao/confirmar"].fazer(n, c, { importacao: id, impressaoPrevia: "p" });
  assert.equal(confirmou, true);
  await exigirCaixaFisicoParaSangrias({ consultarImportacao: async () => { throw new Error("não encontrada"); } }, c, id); // o confirmar responde
});

test("RP-10 retirada já lançada como DESPESA pelo fluxo antigo não vira sangria também; depois de estornar e cancelar a despesa entra PENDENTE, ligada ao relatório", async () => {
  const u = await saipos();
  const conf = await u.importar([ret("13", 23), ret("13", 170), ret("14", 45)]);
  const importacaoId = conf.importacao?.id ?? conf.id;
  // Estado de produção antes do Caixa Físico: as retiradas viraram despesas pagas pela conta "Caixa da loja" (sem sangria).
  for (const s of await sangrias(u.n)) await u.n.cancelarSangria(c, { sangriaId: s.id, justificativa: "reproduz o estado anterior ao Caixa Físico" });
  await u.n.lancarSangriasComoDespesa(c, { periodoInicio: "2026-11-01", periodoFim: "2026-11-24", confirmar: true });
  assert.equal((await u.contas()).length, 3);
  const dre = async () => Object.fromEntries((await u.n.apurarCompetencia(c, { competencia: "2026-11" })).dre.linhas.map((l) => [l.codigo, l.valorCentavos]));
  const antes = await dre();

  const r1 = await u.n.registrarSangriasDoRelatorio(c, { importacaoId });
  assert.deepEqual([r1.registradas, r1.jaLancadasComoDespesa], [0, 3], "nenhuma sangria em cima de despesa ativa");
  assert.equal((await sangrias(u.n)).length, 0);

  // Correção preparada para UMA retirada (13/11, R$ 23): estorno da baixa + cancelamento da conta (histórico preservado).
  const conta = (await u.contas()).find((o) => o.valorOriginalCentavos === 2300 || o.valorBaseCentavos === 2300);
  const liq = (await u.n.consultarRegistros(c, { tipo: "LIQUIDACAO" })).find((l) => l.alvoId === conta.id);
  await u.n.estornarBaixaDaConta(c, { liquidacaoId: liq.id, anularSaida: true, cancelarConta: true, justificativa: "Retirada é sangria, não despesa (regra de 02/12).", confirmar: true });
  const r2 = await u.n.registrarSangriasDoRelatorio(c, { importacaoId });
  assert.deepEqual([r2.registradas, r2.jaLancadasComoDespesa], [1, 2]);
  const [s] = await sangrias(u.n);
  assert.deepEqual([s.data, s.valorCentavos, s.destino, s.origem], ["2026-11-13", 2300, "SANGRIA_DESTINO_NAO_IDENTIFICADO", "RELATORIO_PDV"]);
  assert.ok(s.registroFonteId, "vínculo com a linha do relatório oficial");
  const r3 = await u.n.registrarSangriasDoRelatorio(c, { importacaoId });
  assert.deepEqual([r3.registradas, r3.repetidas], [0, 1], "repetir não duplica");
  const depois = await dre();
  assert.equal(depois.RESULTADO_GERENCIAL - antes.RESULTADO_GERENCIAL, 2300, "a DRE deixa de ter a despesa de R$ 23 (sangria não é despesa)");
  assert.equal((await u.n.consultarRegistros(c, { tipo: "OBRIGACAO" })).filter((o) => o.situacao === "CANCELADA").length, 1, "conta cancelada, não apagada");
  const cal = await u.n.consultarCaixaFisico(c, { periodoInicio: "2026-11-13", periodoFim: "2026-11-13" });
  assert.equal(cal.dias[0].sangrias.totalCentavos, 2300, "aparece no calendário do Caixa Físico");
});

test("RP-11 (04/12) correção INDIVIDUAL despesa → sangria pendente: a saída física fica (não volta à gaveta), a despesa sai da DRE, nada de cofre, nenhuma segunda saída; atômica e idempotente", async () => {
  const u = await saipos();
  const conf = await u.importar([ret("13", 23), ret("13", 170), ret("14", 45)]);
  const importacaoId = conf.importacao?.id ?? conf.id;
  for (const s of await sangrias(u.n)) await u.n.cancelarSangria(c, { sangriaId: s.id, justificativa: "reproduz o estado anterior ao Caixa Físico" });
  await u.n.lancarSangriasComoDespesa(c, { periodoInicio: "2026-11-01", periodoFim: "2026-11-24", confirmar: true });
  const dre = async () => Object.fromEntries((await u.n.apurarCompetencia(c, { competencia: "2026-11" })).dre.linhas.map((l) => [l.codigo, l.valorCentavos]));
  const movs = async () => (await u.n.consultarRegistros(c, { tipo: "MOVIMENTACAO" })).map((m) => [m.id, m.situacao, m.sentido, m.valorCentavos]).sort();
  const conta = (await u.contas()).find((o) => o.valorBaseCentavos === 2300 || o.valorOriginalCentavos === 2300);
  const liq = (await u.n.consultarRegistros(c, { tipo: "LIQUIDACAO" })).find((l) => l.alvoId === conta.id);

  // Recusas não mudam nada.
  await assert.rejects(u.n.converterDespesaEmSangria(c, { obrigacaoId: conta.id, justificativa: "Retirada é sangria, não despesa." }), /confirme/i);
  const forn = await u.n.registrarContraparte(c, { tipo: "FORNECEDOR", nome: "Outro" });
  const outra = await u.n.registrarObrigacao(c, { contraparteId: forn.id, valorOriginalCentavos: 900, categoria: "OUTRAS_DESPESAS", descricao: "compra comum", competencia: "2026-11", dataEmissao: "2026-11-13", vencimento: "2026-11-13" });
  await assert.rejects(u.n.converterDespesaEmSangria(c, { obrigacaoId: outra.obrigacoes[0].id, justificativa: "Tentativa indevida em conta comum.", confirmar: true }), (e) => e.detalhes?.motivo === "CONTA_NAO_E_RETIRADA");
  assert.equal((await sangrias(u.n)).length, 0);
  const antesDre = await dre();
  const antesMovs = await movs();

  const r = await u.n.converterDespesaEmSangria(c, { obrigacaoId: conta.id, justificativa: "Retirada é sangria, não despesa (decisão de 04/12).", confirmar: true });
  assert.equal(r.repetida, false);
  assert.equal(r.saidaPreservadaId, liq.movimentacaoId);
  assert.deepEqual(await movs(), antesMovs, "nenhuma movimentação nova e nenhuma anulada: o dinheiro saiu da gaveta e continua fora");
  const [s] = await sangrias(u.n);
  assert.deepEqual([s.data, s.valorCentavos, s.destino, s.origem], ["2026-11-13", 2300, "SANGRIA_DESTINO_NAO_IDENTIFICADO", "RELATORIO_PDV"]);
  assert.ok(s.registroFonteId, "ligada à linha do relatório oficial");
  assert.deepEqual([s.dados.vinculos.saidaPreservada, s.dados.vinculos.contaCancelada, s.dados.vinculos.baixaEstornada], [liq.movimentacaoId, conta.id, liq.id]);
  assert.equal((await u.n.consultarRegistros(c, { tipo: "OBRIGACAO" })).find((o) => o.id === conta.id).situacao, "CANCELADA", "conta cancelada, não apagada");
  assert.equal((await u.n.consultarRegistros(c, { tipo: "LIQUIDACAO" })).find((l) => l.id === liq.id).situacao, "ESTORNADA");
  assert.equal((await u.n.consultarRegistros(c, { tipo: "MOVIMENTO_COFRE" })).length, 0, "nada reconhecido no cofre");
  const depoisDre = await dre();
  assert.equal(depoisDre.RESULTADO_GERENCIAL - antesDre.RESULTADO_GERENCIAL, 2300, "a despesa sai da DRE");

  // Repetir devolve a mesma; a rota do relatório não cria outra; as duas outras despesas seguem intactas.
  const r2 = await u.n.converterDespesaEmSangria(c, { obrigacaoId: conta.id, justificativa: "Retirada é sangria, não despesa (decisão de 04/12).", confirmar: true });
  assert.deepEqual([r2.repetida, r2.sangriaId], [true, r.sangriaId]);
  const rel = await u.n.registrarSangriasDoRelatorio(c, { importacaoId });
  assert.deepEqual([rel.registradas, rel.repetidas, rel.jaLancadasComoDespesa], [0, 1, 2]);
  assert.equal((await sangrias(u.n)).length, 1);
  assert.equal((await u.contas()).filter((o) => o.id !== outra.obrigacoes[0].id).length, 2, "as outras retiradas continuam como estavam até a aprovação individual");
  const cal = await u.n.consultarCaixaFisico(c, { periodoInicio: "2026-11-13", periodoFim: "2026-11-13" });
  assert.equal(cal.dias[0].sangrias.totalCentavos, 2300, "aparece no calendário do Caixa Físico");

  // Depois, a classificação continua livre (ex.: destino identificado com justificativa) — nada foi presumido.
  assert.equal(s.dados.classificacoes.length, 0);
});
