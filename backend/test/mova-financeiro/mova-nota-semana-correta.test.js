// MOVA (28/11/2026, PR #254): a nota do entregador vai para a SEMANA que ela comprova — não obrigatoriamente a mais antiga que aguarda
// nota. Uma correspondência inequívoca ⇒ anexa sozinha; mais de uma ⇒ pergunta numerada, a resposta fica na memória da conversa e a
// nota é processada de novo do zero (todas as validações). Nada de valor, fechamento ou competência é alterado para "caber".
// Domínio puro + Financeiro v2 real em memória, banco isolado do MOVA, notas sintéticas (PDF DANFSe, XML nacional, imagem), IA proibida.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ALFA, BETA, gw, t } from "./helpers/operacao.js";
import { ENTREGADORES, MAURICIO, S2, SEG } from "./helpers/cenarioEntregadores.js";
import { arquivoPdf, base, enviar, notas, auditoria, xmlNota, PREST_MAURICIO, TOM_ALFA, TOM_BETA } from "./helpers/notasSinteticas.js";
import { escolherSemanaDaNota, interpretarEscolhaDePeriodo, perguntaDePeriodoDaNota } from "../../src/modules/mova-financeiro/dominio/entregadores.js";

// ── domínio ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const U = { unidadeId: "u-alfa", nome: "Acai Alfa", empresa: "Acai Alfa Sintetico", apelidos: ["acai"] };
const V = { unidadeId: "u-beta", nome: "Subway Beta", empresa: "Subway Beta Sintetico", apelidos: ["subway"] };
const cand = (unidade, semanaInicio, valorCentavos, semanaFim = null) => ({ ent: { unidadeId: unidade.unidadeId, chave: "x" }, unidade, cnpj: null, fechamento: { semanaInicio, semanaFim, valorCentavos } });

test("NS-D1 mesmo valor em duas semanas ⇒ pergunta numerada exatamente no modelo; nunca presume a mais antiga", () => {
  const c = [cand(U, "2026-11-09", 35000), cand(U, "2026-11-16", 35000)];
  const leitura = { valorCentavos: 35000, competencia: "2026-11" };
  const e = escolherSemanaDaNota({ candidatos: c, leitura });
  assert.equal(e.ambigua, true);
  assert.equal(perguntaDePeriodoDaNota(e.opcoes, leitura), [
    "Recebi sua nota fiscal de R$ 350,00. Encontrei mais de um período compatível com esse valor.",
    "Você poderia me informar a qual semana essa nota se refere?", "", "1. 09/11 a 15/11", "2. 16/11 a 22/11"].join("\n"));
});

test("NS-D2 a semana ATUAL é escolhida pelo período/valor lido, mesmo com semanas anteriores pendentes", () => {
  const c = [cand(U, "2026-11-02", 15000), cand(U, "2026-11-09", 60000), cand(U, "2026-11-23", 140000)];
  assert.equal(escolherSemanaDaNota({ candidatos: c, leitura: { valorCentavos: 140000 } }).escolhida.fechamento.semanaInicio, "2026-11-23");
  assert.equal(escolherSemanaDaNota({ candidatos: c, leitura: { periodo: { inicio: "2026-11-23", fim: "2026-11-29" }, valorCentavos: 999 } }).escolhida.fechamento.semanaInicio, "2026-11-23", "período lido decide; o valor divergente fica para a conferência");
  assert.equal(escolherSemanaDaNota({ candidatos: c, legenda: "nota da semana 09/11" }).escolhida.fechamento.semanaInicio, "2026-11-09", "período citado na legenda");
  assert.equal(escolherSemanaDaNota({ candidatos: c }).precisaLeitura, true, "sem leitura e várias semanas: lê antes de decidir (nunca a mais antiga)");
  assert.equal(escolherSemanaDaNota({ candidatos: [c[0]] }).escolhida.fechamento.semanaInicio, "2026-11-02", "uma só aguardando: ela");
});

test("NS-D3 empresa + semana: legenda e tomador estreitam; período lido de semana que NÃO aguarda nota ⇒ explica, não anexa noutra", () => {
  const c = [cand(U, "2026-11-23", 140000), cand(V, "2026-11-23", 120000), cand(V, "2026-11-02", 50000)];
  c[1].cnpj = c[2].cnpj = "80000000000199";
  assert.equal(escolherSemanaDaNota({ candidatos: c, legenda: "subway", leitura: { valorCentavos: 120000 } }).escolhida.unidade.unidadeId, "u-beta");
  assert.equal(escolherSemanaDaNota({ candidatos: c, leitura: { documentoDestinatario: "80.000.000/0001-99", competencia: "2026-11-29" } }).ambigua, true, "tomador Beta, duas semanas Beta: pergunta");
  const fora = escolherSemanaDaNota({ candidatos: c, leitura: { periodo: { inicio: "2026-11-09", fim: "2026-11-15" } }, outras: [{ semanaInicio: "2026-11-09", semanaFim: "2026-11-15", situacaoDocumental: "LIBERADO_PAGAMENTO" }] });
  assert.equal(fora.foraDasPendentes.semanaInicio, "2026-11-09");
});

test("NS-D4 resposta à pergunta: número, ordinal, data, período e empresa; o que não é resposta segue para a consulta", () => {
  const op = [cand(U, "2026-11-09", 35000), cand(U, "2026-11-16", 35000)];
  for (const [texto, esperado] of [["1", 0], ["2", 1], ["opção 2", 1], ["a primeira", 0], ["a segunda", 1], ["16/11 a 22/11", 1], ["dia 10", 0], ["a de 16/11", 1], ["12", 0], ["última", 1]])
    assert.equal(interpretarEscolhaDePeriodo(texto, op).indice, esperado, texto);
  assert.equal(interpretarEscolhaDePeriodo("15/11 a 16/11", op).ambigua, true, "período que cruza duas opções: pergunta de novo");
  assert.equal(interpretarEscolhaDePeriodo("3", op).ambigua, true, "dia 3 não cabe em nenhuma");
  for (const texto of ["obrigado", "quando vou receber?", ""]) assert.equal(interpretarEscolhaDePeriodo(texto, op).naoE, true, texto);
  const emp = [cand(U, "2026-11-23", 140000), cand(V, "2026-11-23", 120000)];
  assert.equal(interpretarEscolhaDePeriodo("é do subway", emp).indice, 1);
});

// ── integração (Financeiro v2 real + banco isolado do MOVA) ──────────────────────────────────────────────────────────────────────
const S4 = "2026-11-23";
const SEGUNDA = "2026-11-30T13:05:00.000Z"; // segunda 30/11, 10:05 em Fortaleza
const novo = (o = {}) => base({ semanas: [SEG, S2, S4], agora: SEGUNDA, ...o });
const respostas = async (s) => (await s.saida(MAURICIO)).map((r) => r.texto);
const situacao = async (s, unidadeId, inicio) => (await s.real.detalharFechamentoDoEntregador(s.adm(unidadeId), { inicio, entregador: "mauricio" })).situacaoDocumental;
let ch = 60;
const chave = () => String(++ch).repeat(25).slice(0, 50);
const texto = async (s, msg) => { await s.mova.receptor.receber(gw({ texto: msg, de: MAURICIO, grupo: MAURICIO })); await s.mova.receptor.trabalhar(); };

t("NS-1 nota da semana ATUAL (23/11) com a de 09/11 ainda pendente: anexada na semana certa, conferida; a antiga segue aguardando", async () => {
  const s = await novo();
  assert.equal(await situacao(s, ALFA, S2), "AGUARDANDO_NF");
  await enviar(s, MAURICIO, arquivoPdf({ prestador: PREST_MAURICIO, tomador: TOM_ALFA, valor: 1400, chave: chave(), numero: "901", competencia: "29/11/2026", emissao: "30/11/2026", periodo: "23/11/2026 a 29/11/2026" }));
  const [n] = (await notas(s)).filter((x) => x.entregador === "mauricio");
  assert.equal(String(n.semana_inicio instanceof Date ? n.semana_inicio.toISOString().slice(0, 10) : n.semana_inicio).slice(0, 10), S4);
  assert.equal(n.conferencia, "CONFERE");
  assert.equal(n.estado, "ANEXADA");
  assert.equal(await situacao(s, ALFA, S2), "AGUARDANDO_NF", "a semana antiga não recebeu a nota da atual");
  assert.match((await respostas(s)).at(-1), /conferida com sucesso/);
  assert.match((await respostas(s)).at(-1), /23\/11\/2026 a 29\/11\/2026/);
});

t("NS-2 XML da semana antiga (09/11) com a atual também pendente: vai para 09/11 pelo período e valor lidos", async () => {
  const s = await novo();
  await enviar(s, MAURICIO, xmlNota({ prestador: PREST_MAURICIO, tomador: TOM_ALFA, valor: 600, chave: chave(), numero: "902" }), { mime: "application/xml", nomeArquivo: "nfse.xml" });
  const [n] = (await notas(s)).filter((x) => x.entregador === "mauricio");
  assert.equal(new Date(n.semana_inicio).toISOString().slice(0, 10), S2);
  assert.equal(n.conferencia, "CONFERE");
  assert.equal(await situacao(s, ALFA, S4), "AGUARDANDO_NF");
});

t("NS-3 sem evidência que decida: pergunta numerada; resposta ambígua repete; '2' refaz tudo e anexa em 23/11 (divergência de valor apontada, nada ajustado)", async () => {
  const s = await novo();
  await enviar(s, MAURICIO, arquivoPdf({ prestador: PREST_MAURICIO, tomador: TOM_ALFA, valor: 2000, chave: chave(), numero: "903", competencia: "30/11/2026", emissao: "30/11/2026", periodo: "do mes" }));
  assert.equal((await notas(s)).filter((x) => x.entregador === "mauricio").length, 0, "nada registrado antes da resposta");
  const p = (await respostas(s)).at(-1);
  assert.match(p, /Recebi sua nota fiscal de R\$ 20,00\. Encontrei mais de um período aguardando nota/);
  assert.match(p, /1\. 09\/11 a 15\/11\n2\. 23\/11 a 29\/11/);
  assert.equal(await auditoria(s, "NOTA_ENTREGADOR_PERIODO_AMBIGUO"), 1);
  await texto(s, "15/11 a 23/11");
  assert.match((await respostas(s)).at(-1), /Responda só com o número da opção/);
  await texto(s, "2");
  const [n] = (await notas(s)).filter((x) => x.entregador === "mauricio");
  assert.equal(new Date(n.semana_inicio).toISOString().slice(0, 10), S4);
  assert.equal(n.conferencia, "DIVERGENTE", "valor 20,00 ≠ 14,00: a conferência aponta, o fechamento não muda");
  assert.equal((await s.real.detalharFechamentoDoEntregador(s.adm(ALFA), { inicio: S4, entregador: "mauricio" })).valorCentavos, 1400);
  assert.equal(await situacao(s, ALFA, S2), "AGUARDANDO_NF");
  assert.equal(await auditoria(s, "NOTA_ENTREGADOR_PERIODO_INFORMADO"), 1);
  await texto(s, "2");
  assert.equal((await notas(s)).filter((x) => x.entregador === "mauricio").length, 1, "a pendência foi consumida: um segundo '2' não anexa de novo");
});

t("NS-4 legenda com o período decide sem perguntar", async () => {
  const s = await novo();
  await enviar(s, MAURICIO, arquivoPdf({ prestador: PREST_MAURICIO, tomador: TOM_ALFA, valor: 600, chave: chave(), numero: "904", competencia: "30/11/2026", emissao: "30/11/2026", periodo: "do mes" }), { texto: "nota da semana 09/11" });
  const [n] = (await notas(s)).filter((x) => x.entregador === "mauricio");
  assert.equal(new Date(n.semana_inicio).toISOString().slice(0, 10), S2);
  assert.equal(await auditoria(s, "NOTA_ENTREGADOR_PERIODO_AMBIGUO"), 0);
});

t("NS-5 FOTO da nota sem leitura (IA proibida) e duas semanas pendentes: pergunta; 'dia 25' resolve; anexada em 23/11 para revisão", async () => {
  const s = await novo({ entregadores: ENTREGADORES.filter((e) => e.unidadeId === ALFA) }); // só no Açaí: duas semanas, uma empresa
  const foto = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Buffer.from("foto sintetica da nota 905")]);
  await s.mova.receptor.receber(gw({ texto: null, de: MAURICIO, grupo: MAURICIO, imagem: foto })); await s.mova.receptor.trabalhar();
  assert.match((await respostas(s)).at(-1), /a qual semana essa nota se refere/);
  await texto(s, "dia 25");
  const [n] = (await notas(s)).filter((x) => x.entregador === "mauricio");
  assert.equal(new Date(n.semana_inicio).toISOString().slice(0, 10), S4);
  assert.equal(n.conferencia, "INCONCLUSIVA");
  assert.equal(await situacao(s, ALFA, S2), "AGUARDANDO_NF");
});

t("NS-6 a semana escolhida deixou de aguardar nota entre a pergunta e a resposta: explica e não anexa (revalida tudo)", async () => {
  const s = await novo();
  await enviar(s, MAURICIO, arquivoPdf({ prestador: PREST_MAURICIO, tomador: TOM_ALFA, valor: 2000, chave: chave(), numero: "906", competencia: "30/11/2026", emissao: "30/11/2026", periodo: "do mes" }));
  await s.real.anexarDocumentoDoEntregador(s.adm(ALFA), { inicio: S4, entregador: "mauricio", tipoAnexo: "NOTA_FISCAL", arquivo: { conteudo: new Uint8Array(arquivoPdf({ prestador: PREST_MAURICIO, tomador: TOM_ALFA, valor: 1400, chave: chave(), numero: "907" })), nome: "nf.pdf", tipoMime: "application/pdf" } });
  await texto(s, "2");
  assert.equal((await notas(s)).filter((x) => x.entregador === "mauricio").length, 0);
  assert.match((await respostas(s)).at(-1), /já tem nota fiscal recebida/);
});

t("NS-7 entregador nas DUAS empresas com várias semanas: tomador Beta + período/valor lidos ⇒ Subway 23/11, sem perguntar", async () => {
  const s = await novo();
  await enviar(s, MAURICIO, arquivoPdf({ prestador: PREST_MAURICIO, tomador: TOM_BETA, valor: 1200, chave: chave(), numero: "908", competencia: "29/11/2026", emissao: "30/11/2026", periodo: "23/11/2026 a 29/11/2026" }));
  const [n] = await notas(s);
  assert.equal(n.unidade_id, BETA);
  assert.equal(new Date(n.semana_inicio).toISOString().slice(0, 10), S4);
  assert.equal(await situacao(s, BETA, SEG), "AGUARDANDO_NF");
  assert.equal(await situacao(s, ALFA, S4), "AGUARDANDO_NF");
});
