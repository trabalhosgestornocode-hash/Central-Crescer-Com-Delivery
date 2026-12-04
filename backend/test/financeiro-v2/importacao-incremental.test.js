// Financeiro 3.0 — IMPORTAÇÃO INCREMENTAL: relatório acumulado (01–05, 01–10, 01–15), reimportação, alteração retroativa, cancelamento
// posterior, arquivo antigo, registro ausente, registro com efeito financeiro, calendário de cobertura, concorrência e isolamento.
// Relatório SAIPOS de vendas no layout real (id do pedido no parceiro = identidade estável). Dados 100% SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compararIncremental, registrosComEfeito } from "../../src/modules/financeiro-v2/importacao/incremental.js";
import { FONTES_PADRAO, criarRegistroDeFontes } from "../../src/modules/financeiro-v2/importacao/fontes/index.js";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";
import { ORG_B, UNI_B, ctx, montar } from "./helpers/cenario.js";
import { xlsx } from "./helpers/formatos.js";

const c = ctx();
const HOJE = () => new Date("2026-11-25T15:00:00.000Z");
const CAB = ["Pedido", "Código da loja", "Nome da loja", "Tipo do pedido", "Turno", "Canal de venda", "Id do pedido no parceiro", "Número do pedido no parceiro", "Data da venda", "Consumidor", "Tem cupom", "Pagamento", "Está cancelado", "Motivo do cancelamento", "Itens", "Entrega", "Valor Entregador", "Entregador", "Bairro", "CEP", "Acréscimo", "Motivo de acréscimo", "Desconto", "Motivo do desconto", "Total", "Total taxa de serviço"];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** Um pedido por dia (id = dia), valor 10,00 + dia; `mudar` altera valores/cancelamento de dias específicos. */
const pedido = (dia, { valor = 10 + dia, cancelado = false } = {}) => [dia, "loja", "Loja", "D", "Dia", "Anota.ai", uuid(dia), String(dia), `${String(dia).padStart(2, "0")}/11/2026 20:00`, "Cliente", "N", "Online Anotaai", cancelado ? "S" : "N", cancelado ? "Cliente desistiu" : null, valor, 0, 0, null, "B", "0", 0, null, 0, null, valor, 0];
const arquivo = (ate, mudar = {}, { de = 1, sem = [] } = {}) => {
  const linhas = [];
  for (let d = de; d <= ate; d++) if (!sem.includes(d)) linhas.push(pedido(d, mudar[d]));
  return xlsx([{ nome: "Vendas por período", linhas: [CAB, ...linhas] }]);
};
const dia = (d) => `2026-11-${String(d).padStart(2, "0")}`;
const comAplicacao = () => criarRegistroDeFontes(FONTES_PADRAO.map((f) => (f.tipoRelatorio === "SAIPOS_VENDAS" ? { ...f, incremental: { aplicarModificados: true } } : f)));

async function unidade({ aplicar = false } = {}) {
  const { nucleo: n } = montar({ relogio: HOJE, ...(aplicar ? { fontes: comAplicacao() } : {}) });
  await ESCRITAS["/configuracoes/unidade"].fazer(n, c, { nomeExibicao: "Unidade sintética", justificativa: "Teste." });
  const receber = (conteudo, ate, de = 1, x = c) => n.receberArquivoParaImportacao(x, { fonte: "SAIPOS", tipoRelatorio: "SAIPOS_VENDAS", tipoMime: "application/octet-stream", conteudo, periodoInicio: dia(de), periodoFim: dia(ate) });
  const confirmar = async (r, x = c) => (await n.confirmarImportacao(x, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, ...(r.previa.totalDivergencias ? { aceitarPendencias: true, justificativa: "Pendências sintéticas aceitas." } : {}) })).importacao;
  const ativos = async (x = c) => (await n.consultarRegistros(x, { tipo: "REGISTRO_FONTE" })).filter((r) => r.situacao === "ATIVO");
  return { n, receber, confirmar, ativos };
}

test("INC-1 acumulado 01–05 → 01–10 → 01–15: só o novo é gravado; dias anteriores reconhecidos; nada regravado", async () => {
  const u = await unidade();
  const a = await u.receber(arquivo(5), 5);
  assert.deepEqual(a.previa.incremental.resumoDatas.novas, [1, 2, 3, 4, 5].map(dia));
  await u.confirmar(a);
  const b = await u.receber(arquivo(10), 10);
  const inc = b.previa.incremental;
  assert.deepEqual([inc.contagens.novos, inc.contagens.inalterados, inc.contagens.modificados, inc.contagens.bloqueados], [5, 5, 0, 0]);
  assert.deepEqual(inc.resumoDatas.novas, [6, 7, 8, 9, 10].map(dia));
  assert.deepEqual(inc.resumoDatas.jaImportadas, [1, 2, 3, 4, 5].map(dia));
  assert.equal(inc.impacto.diferencaCentavos, [6, 7, 8, 9, 10].reduce((s, d) => s + (10 + d) * 100, 0));
  const ib = await u.confirmar(b);
  assert.deepEqual([ib.relatorio.inseridos, ib.relatorio.jaImportados], [5, 5]);
  const cc = await u.confirmar(await u.receber(arquivo(15), 15));
  assert.deepEqual([cc.relatorio.inseridos, cc.relatorio.jaImportados], [5, 10]);
  assert.equal((await u.ativos()).length, 15, "15 pedidos, nenhum em dobro");
});

test("INC-2 mesmo arquivo de novo: devolve a importação existente e nada muda", async () => {
  const u = await unidade();
  const conteudo = arquivo(5);
  const a = await u.receber(conteudo, 5);
  await u.confirmar(a);
  const r = await u.receber(conteudo, 5);
  assert.equal(r.importacao.id, a.importacao.id);
  assert.equal((await u.ativos()).length, 5);
});

test("INC-3 alteração retroativa e cancelamento posterior: SEM aplicação automática fica como hoje (conflito) mas a prévia mostra antes × depois", async () => {
  const u = await unidade();
  await u.confirmar(await u.receber(arquivo(10), 10));
  const r = await u.receber(arquivo(15, { 3: { valor: 99 }, 4: { cancelado: true } }), 15);
  const inc = r.previa.incremental;
  assert.equal(inc.aplicaModificados, false);
  assert.deepEqual([inc.contagens.novos, inc.contagens.inalterados, inc.contagens.modificados], [5, 8, 2]);
  assert.deepEqual(inc.resumoDatas.alteradasRetroativamente, [dia(3), dia(4)]);
  const d3 = inc.alterados.find((x) => x.data === dia(3));
  assert.deepEqual([d3.antesCentavos, d3.depoisCentavos, d3.diferencaCentavos], [1300, 9900, 8600]);
  assert.ok(inc.alterados.find((x) => x.data === dia(4)).camposAlterados.some((c2) => c2.campo === "cancelado"), "cancelamento aparece como campo alterado");
  assert.equal(r.previa.contagens.conflitos, 2, "comportamento atual preservado para fontes sem aplicação incremental");
});

test("INC-4 com aplicação incremental: só os registros alterados são substituídos (anterior preservado); total sem duplicidade", async () => {
  const u = await unidade({ aplicar: true });
  await u.confirmar(await u.receber(arquivo(10), 10));
  const r = await u.receber(arquivo(15, { 3: { valor: 99 }, 4: { cancelado: true } }), 15);
  assert.deepEqual([r.previa.contagens.modificados, r.previa.contagens.conflitos], [2, 0]);
  const imp = await u.confirmar(r);
  assert.deepEqual([imp.relatorio.inseridos, imp.relatorio.modificadosAplicados, imp.relatorio.registrosSubstituidos], [5, 2, 2]);
  const ativos = await u.ativos();
  assert.equal(ativos.length, 15);
  assert.equal(ativos.find((x) => x.dataReferencia === dia(3)).valorCentavos, 9900);
  const todos = await u.n.consultarRegistros(c, { tipo: "REGISTRO_FONTE" });
  assert.equal(todos.filter((x) => x.situacao === "SUBSTITUIDO").length, 2, "versões anteriores ficam (nunca apagadas)");
  assert.deepEqual(imp.relatorio.incremental.datasAlteradas, [dia(3), dia(4)]);
  // O MESMO arquivo de novo devolve a importação já aplicada; um recorte sobreposto (01–12) igual ao gravado: nada a aplicar.
  const de = await u.receber(arquivo(15, { 3: { valor: 99 }, 4: { cancelado: true } }), 15);
  assert.deepEqual([de.importacao.id, de.importacao.estado], [imp.id, "IMPORTADO"]);
  const recorte = await u.receber(arquivo(12, { 3: { valor: 99 }, 4: { cancelado: true } }), 12);
  assert.deepEqual([recorte.previa.incremental.arquivo.situacao, recorte.previa.contagens.novos, recorte.previa.incremental.contagens.inalterados], ["SEM_ALTERACOES", 0, 12]);
});

test("INC-5 arquivo mais ANTIGO não sobrescreve o mais novo; registro com efeito financeiro fica BLOQUEADO", async () => {
  const u = await unidade({ aplicar: true });
  await u.confirmar(await u.receber(arquivo(15), 15));
  const velho = await u.receber(arquivo(5, { 2: { valor: 50 } }), 5);
  assert.deepEqual(velho.previa.incremental.alterados.map((x) => [x.data, x.motivo]), [[dia(2), "ARQUIVO_MAIS_ANTIGO"]]);
  assert.equal(velho.previa.contagens.modificados, 0);
  // Efeito financeiro: a versão gravada já tem proposta viva.
  const g = { id: "g1", chaveIdempotencia: "k", impressao: "a", valorCentavos: 1, dataReferencia: dia(1), importacaoId: "i" };
  const efeito = registrosComEfeito({ propostas: [{ estado: "APLICADA", registroIds: ["g1"] }, { estado: "REJEITADA", registroIds: ["g2"] }] });
  const cmp = compararIncremental({ registros: [{ chave: "k", impressao: "b", data: dia(1), valorCentavos: 2, tipoRegistro: "PEDIDO" }], gravados: new Map([["k", g]]), comEfeito: efeito, periodo: { inicio: dia(1), fim: dia(1) } });
  assert.deepEqual([cmp.contagens.modificados, cmp.bloqueados[0].motivo], [0, "COM_EFEITO_FINANCEIRO"]);
});

test("INC-6 registro AUSENTE num arquivo posterior: sinalizado, nunca apagado", async () => {
  const u = await unidade({ aplicar: true });
  await u.confirmar(await u.receber(arquivo(10), 10));
  const r = await u.receber(arquivo(10, {}, { sem: [7] }), 10);
  assert.deepEqual(r.previa.incremental.ausentes.map((x) => x.data), [dia(7)]);
  assert.ok(r.previa.divergencias.some((d) => d.codigo === "REGISTRO_AUSENTE_NO_ARQUIVO"));
  await u.confirmar(r);
  assert.equal((await u.ativos()).length, 10, "o pedido do dia 07 continua gravado");
});

test("INC-7 calendário de cobertura: verde importado, azul novo da última, amarelo retroativo, cinza fora; dia sem venda coberto pelo período", async () => {
  const u = await unidade({ aplicar: true });
  await u.confirmar(await u.receber(arquivo(5), 5));
  await u.confirmar(await u.receber(arquivo(10, { 2: { valor: 77 } }, { sem: [8] }), 10));
  const cal = await u.n.consultarCoberturaDeImportacoes(c, { fonte: "SAIPOS", tipoRelatorio: "SAIPOS_VENDAS", periodoInicio: dia(1), periodoFim: dia(12) });
  const cor = Object.fromEntries(cal.dias.map((d) => [d.data.slice(8), d.cor]));
  assert.deepEqual(cor, { "01": "VERDE", "02": "AMARELO", "03": "VERDE", "04": "VERDE", "05": "VERDE", "06": "AZUL", "07": "AZUL", "08": "VERDE", "09": "AZUL", "10": "AZUL", "11": "CINZA", "12": "CINZA" });
  const d08 = cal.dias.find((d) => d.data === dia(8));
  assert.deepEqual([d08.coberta, d08.registros.quantidade], [true, 0], "sem venda, mas coberto pelo relatório");
  assert.equal(cal.dias.find((d) => d.data === dia(2)).historico.length, 2);
});

test("INC-8 concorrência e isolamento: duas confirmações simultâneas de arquivos sobrepostos não duplicam; outra empresa não vê nada", async () => {
  const u = await unidade();
  const a = await u.receber(arquivo(5), 5);
  const b = await u.receber(arquivo(7), 7);
  const r = await Promise.allSettled([u.confirmar(a), u.confirmar(b)]);
  assert.ok(r.some((x) => x.status === "fulfilled"));
  assert.equal((await u.ativos()).length, r.every((x) => x.status === "fulfilled") ? 7 : (r[0].status === "fulfilled" ? 5 : 7));
  const outra = ctx(ORG_B, UNI_B);
  assert.equal((await u.ativos(outra)).length, 0);
  const cal = await u.n.consultarCoberturaDeImportacoes(outra, { fonte: "SAIPOS", tipoRelatorio: "SAIPOS_VENDAS", periodoInicio: dia(1), periodoFim: dia(5) });
  assert.equal(cal.contagem.cinza, 5);
});
