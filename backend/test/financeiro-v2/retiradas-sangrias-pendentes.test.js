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
  const r = await u.importar([ret("19", 15), ret("19", 150), ret("21", 40)]);
  assert.deepEqual([r.retiradasLancadasComoPagas.situacao, r.retiradasLancadasComoPagas.registradas, r.retiradasLancadasComoPagas.lancadas], ["SANGRIAS_PENDENTES", 3, 0]);
  assert.equal((await u.contas()).length, 0, "nenhuma despesa automática");
  assert.equal((await u.saidas()).length, 0, "nenhuma saída de caixa automática");
  const s = await sangrias(u.n);
  assert.deepEqual(s.map((x) => [x.data, x.valorCentavos, x.destino, x.origem, x.caixa]).sort(), [
    ["2026-11-19", 1500, "SANGRIA_DESTINO_NAO_IDENTIFICADO", "RELATORIO_PDV", "NAO_IDENTIFICADA"], ["2026-11-19", 15000, "SANGRIA_DESTINO_NAO_IDENTIFICADO", "RELATORIO_PDV", "NAO_IDENTIFICADA"],
    ["2026-11-21", 4000, "SANGRIA_DESTINO_NAO_IDENTIFICADO", "RELATORIO_PDV", "NAO_IDENTIFICADA"],
  ]);
});

test("RP-2 SAIPOS: reimportar não duplica sangrias; a despesa só nasce pela ação EXPLÍCITA, que também não duplica o lançamento manual", async () => {
  const u = await saipos();
  const forn = await u.n.registrarContraparte(c, { tipo: "FORNECEDOR", nome: "Sangrias" });
  const manual = await u.n.registrarObrigacao(c, { contraparteId: forn.id, valorOriginalCentavos: 8600, categoria: "OUTRAS_DESPESAS", descricao: "espátula + chaves", competencia: "2026-11", dataEmissao: "2026-11-06", vencimento: "2026-11-06" });
  await u.n.pagarContaAPagar(c, { obrigacaoId: manual.obrigacoes[0].id, contaId: u.caixa.id, dataEfetiva: "2026-11-06", valorCentavos: 8600 });
  await u.importar([ret("06", 86), ret("19", 15)]);
  await u.importar([ret("06", 86), ret("19", 15)]).catch(() => null); // mesmo arquivo de novo
  assert.equal((await sangrias(u.n)).length, 2, "duas retiradas, duas sangrias (reimportar não duplica)");
  assert.equal((await u.contas()).length, 1, "só a conta manual");
  await u.n.lancarSangriasComoDespesa(c, { periodoInicio: "2026-11-01", periodoFim: "2026-11-24", confirmar: true });
  assert.equal((await u.contas()).length, 2, "ação explícita: a manual + só a de 19/11");
  assert.equal((await u.saidas()).length, 2, "nenhuma segunda saída de caixa");
});

test("RP-3 sem a permissão de registrar: a importação é confirmada e as retiradas não somem (ficam para registrar)", async () => {
  const sem = ctx(undefined, undefined, Object.values(ACAO).filter((a) => a !== ACAO.REGISTRAR));
  const { nucleo: n } = montar({ relogio: () => new Date("2026-11-25T15:00:00.000Z") });
  await ESCRITAS["/configuracoes/unidade"].fazer(n, c, { nomeExibicao: "U", justificativa: JUST });
  await n.configurarContaFinanceira(c, { tipo: "CAIXA_FISICO", nome: "Caixa da loja" });
  const r = await ESCRITAS["/importacao/receber"].fazer(n, sem, { tipoRelatorio: "SAIPOS_MOVIMENTOS_CAIXA", periodoInicio: "2026-11-01", periodoFim: "2026-11-24", arquivoBase64: b64(xlsx([{ nome: "F", linhas: [CAB, ret("19", 15)] }])), nomeArquivo: "r.xlsx" });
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
  await a.importar([ret("19", 15)]);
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
  await u.importar([ret("19", 15)]);
  await u.n.lancarSangriasComoDespesa(c, { periodoInicio: "2026-11-01", periodoFim: "2026-11-24", confirmar: true });
  const porta = { ler: (op, _e, a) => (op === "consultarSangriasSwf" ? Promise.reject(new Error("unidade sem SWF")) : u.n.previaSangriasComoDespesa(c, a)) };
  const r = await CATALOGO.sangrias_registradas.executar({ porta, escopo: {}, args: { inicio: "2026-11-01", fim: "2026-11-24" } });
  assert.equal(r.dados.pdv, "SAIPOS");
  const it = r.dados.itens.find((x) => x.valorCentavos === 1500);
  assert.deepEqual([it.data, it.paga, it.classificacaoProvisoria], ["2026-11-19", true, true]);
  assert.ok(r.fatos.some((f) => f.valorCentavos === 1500 && f.significado === "PAGO" && f.periodo === "2026-11-19"));
});

test("RP-7 retirada que SUMIU do relatório mais novo do mesmo período: a sangria continua (nunca cancelada sozinha) e ganha alerta", async () => {
  const u = await saipos();
  await u.importar([ret("19", 15), ret("19", 150), ret("21", 40)]);
  const r = await u.importar([ret("19", 15), ret("21", 40), ["22/11/2026", "22/11/2026", "22/11/2026", "Cofre", null, "Frente de Caixa", 7, "Sim", null, "Retirada de Frente de Caixa"]]);
  assert.equal(r.retiradasLancadasComoPagas.ausentesNoRelatorio, 1);
  const s = await sangrias(u.n);
  assert.equal(s.length, 4, "3 anteriores + 1 nova; nenhuma cancelada");
  const ausente = s.find((x) => x.valorCentavos === 15000);
  assert.equal(ausente.destino, "SANGRIA_DESTINO_NAO_IDENTIFICADO");
  assert.match(ausente.dados.alertas.at(-1), /não aparece no relatório mais recente/);
  assert.equal(s.filter((x) => x.dados?.ausenteNoRelatorio).length, 1, "só a ausente é marcada");

});
