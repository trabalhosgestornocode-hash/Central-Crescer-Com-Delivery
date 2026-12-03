// Financeiro 3.0 (02/12) — fichas presenciais da SAIPOS (layout real: "Pedido = Ficha", sem identificador, hora ao minuto).
// Sem identidade estável, a comparação de versões é por DIA COMPLETO e COMPROVADO. Dados 100% SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FONTES_PADRAO, criarRegistroDeFontes } from "../../src/modules/financeiro-v2/importacao/fontes/index.js";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";
import { ctx, montar } from "./helpers/cenario.js";
import { xlsx } from "./helpers/formatos.js";

const c = ctx();
const HOJE = () => new Date("2026-11-25T15:00:00.000Z"); // dias até 24/11 estão completos; 25/11 ainda não terminou
const CAB = ["Pedido", "Código da loja", "Nome da loja", "Tipo do pedido", "Turno", "Canal de venda", "Id do pedido no parceiro", "Número do pedido no parceiro", "Data da venda", "Consumidor", "Tem cupom", "Pagamento", "Está cancelado", "Motivo do cancelamento", "Itens", "Entrega", "Valor Entregador", "Entregador", "Bairro", "CEP", "Acréscimo", "Motivo de acréscimo", "Desconto", "Motivo do desconto", "Total", "Total taxa de serviço"];
const ficha = (dia, valor, hora = "13:22") => ["Ficha", "", "", "F", "Dia", "", "", "", `${dia}/11/2026 ${hora}`, "Consumidor não identificado", "N", "Crédito Master", "N", "", valor, "", "", "", "", "", 0, "", 0, "", valor, 0];
const arquivo = (linhas) => xlsx([{ nome: "Vendas por período", linhas: [CAB, ...linhas] }]);
const comAplicacao = () => criarRegistroDeFontes(FONTES_PADRAO.map((f) => (f.tipoRelatorio === "SAIPOS_VENDAS" ? { ...f, incremental: { ...f.incremental, aplicarModificados: true } } : f)));

async function unidade({ aplicar = true } = {}) {
  const { nucleo: n } = montar({ relogio: HOJE, ...(aplicar ? { fontes: comAplicacao() } : {}) });
  await ESCRITAS["/configuracoes/unidade"].fazer(n, c, { nomeExibicao: "Unidade sintética", justificativa: "Teste." });
  const receber = (linhas, de, ate) => n.receberArquivoParaImportacao(c, { fonte: "SAIPOS", tipoRelatorio: "SAIPOS_VENDAS", tipoMime: "application/octet-stream", conteudo: arquivo(linhas), periodoInicio: de, periodoFim: ate });
  const confirmar = async (r) => (await n.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: "Pendências sintéticas aceitas." })).importacao;
  const ativosDo = async (data) => (await n.consultarRegistros(c, { tipo: "REGISTRO_FONTE" })).filter((r) => r.situacao === "ATIVO" && r.dataReferencia === data);
  return { n, receber, confirmar, ativosDo };
}
const soma = (l) => l.reduce((t, r) => t + r.valorCentavos, 0);

test("FD-1 ficha com valor alterado num dia completo: o dia é trocado pela versão nova (3 fichas, não 4); a antiga fica no histórico", async () => {
  const u = await unidade();
  await u.confirmar(await u.receber([ficha("10", 15), ficha("10", 16), ficha("10", 17)], "2026-11-10", "2026-11-10"));
  const r = await u.receber([ficha("10", 15), ficha("10", 18), ficha("10", 17)], "2026-11-10", "2026-11-10");
  const [s] = r.previa.incremental.substituicoesDeDia;
  assert.deepEqual([s.data, s.saem, s.entram, s.diferencaCentavos, s.bloqueada, s.aplicada], ["2026-11-10", 1, 1, 200, false, true]);
  const imp = await u.confirmar(r);
  assert.deepEqual(imp.relatorio.diasSubstituidos, ["2026-11-10"]);
  const ativos = await u.ativosDo("2026-11-10");
  assert.equal(ativos.length, 3, "nenhuma ficha em dobro");
  assert.equal(soma(ativos), 5000);
  const historico = (await u.n.consultarRegistros(c, { tipo: "REGISTRO_FONTE" })).filter((x) => x.situacao === "SUBSTITUIDO");
  assert.deepEqual(historico.map((x) => x.valorCentavos), [1600], "a versão anterior é preservada, nunca apagada");
});

test("FD-2 fonte sem a aplicação ligada (produção hoje): só informa; nada é trocado", async () => {
  const u = await unidade({ aplicar: false });
  await u.confirmar(await u.receber([ficha("10", 15), ficha("10", 16)], "2026-11-10", "2026-11-10"));
  const r = await u.receber([ficha("10", 15), ficha("10", 18)], "2026-11-10", "2026-11-10");
  assert.equal(r.previa.incremental.substituicoesDeDia[0].aplicada, false);
  await u.confirmar(r);
  assert.equal((await u.ativosDo("2026-11-10")).length, 3, "comportamento atual preservado até a ativação");
});

test("FD-3 dia que ainda não terminou (arquivo tirado no meio do dia): nada é substituído", async () => {
  const u = await unidade();
  await u.confirmar(await u.receber([ficha("25", 15), ficha("25", 16)], "2026-11-25", "2026-11-25"));
  const r = await u.receber([ficha("25", 15), ficha("25", 18)], "2026-11-25", "2026-11-25");
  assert.equal(r.previa.incremental.substituicoesDeDia.length, 0);
  await u.confirmar(r);
  assert.equal((await u.ativosDo("2026-11-25")).length, 3);
});

test("FD-4 ficha com proposta: dia BLOQUEADO com procedimento; adotar a versão nova = desfazer o efeito + reavaliar antes de confirmar", async () => {
  const u = await unidade();
  const i1 = await u.confirmar(await u.receber([ficha("10", 15), ficha("10", 16)], "2026-11-10", "2026-11-10"));
  await u.n.gerarPropostas(c, { importacaoId: i1.id });
  const r = await u.receber([ficha("10", 15), ficha("10", 18)], "2026-11-10", "2026-11-10");
  const [s] = r.previa.incremental.substituicoesDeDia;
  assert.equal(s.bloqueada, true);
  assert.ok(r.previa.divergencias.some((d) => d.codigo === "DIA_ALTERADO_COM_EFEITO"));
  // Procedimento seguro mostrado à pessoa: o que prende o dia e as duas saídas (nada é feito sozinho).
  assert.ok(s.resolucao.efeitos.some((e) => e.tipo === "PROPOSTA"), JSON.stringify(s.resolucao));
  assert.deepEqual(s.resolucao.opcoes.map((o) => o.codigo), ["MANTER_VERSAO_ATUAL", "ADOTAR_VERSAO_NOVA"]);
  assert.match(s.resolucao.opcoes[1].descricao, /proposta/);
  // Adotar a versão nova: a pessoa rejeita a proposta ainda não aplicada e REAVALIA a importação antes de confirmar → o dia é trocado, com histórico.
  const prop = s.resolucao.efeitos.find((e) => e.tipo === "PROPOSTA");
  await u.n.rejeitarProposta(c, { propostaId: prop.id, justificativa: "Relatório corrigido do dia: adotar a versão nova." });
  const r2 = await u.n.reavaliarImportacao(c, { importacaoId: r.importacao.id });
  assert.equal(r2.mudou, true);
  const [s2] = r2.previa.incremental.substituicoesDeDia;
  assert.deepEqual([s2.bloqueada, s2.aplicada], [false, true]);
  await u.confirmar(r2);
  assert.deepEqual((await u.ativosDo("2026-11-10")).map((x) => x.valorCentavos).sort(), [1500, 1800]);
});

test("FD-4b manter a versão atual: confirmar com o dia bloqueado mantém a ficha com efeito; os outros dias entram", async () => {
  const u = await unidade();
  const i1 = await u.confirmar(await u.receber([ficha("10", 15), ficha("10", 16)], "2026-11-10", "2026-11-10"));
  await u.n.gerarPropostas(c, { importacaoId: i1.id });
  const r = await u.receber([ficha("10", 15), ficha("10", 18)], "2026-11-10", "2026-11-10");
  await u.confirmar(r);
  assert.equal((await u.ativosDo("2026-11-10")).filter((x) => x.valorCentavos === 1600).length, 1, "a ficha com efeito continua ativa");
});

test("FD-5 fichas idênticas repetidas e uma removida depois: sai só uma ocorrência; dias anteriores e posteriores intactos", async () => {
  const u = await unidade();
  await u.confirmar(await u.receber([ficha("09", 20), ficha("10", 15), ficha("10", 15), ficha("11", 30)], "2026-11-09", "2026-11-11"));
  const imp = await u.confirmar(await u.receber([ficha("09", 20), ficha("10", 15), ficha("11", 30)], "2026-11-09", "2026-11-11"));
  assert.deepEqual(imp.relatorio.diasSubstituidos, ["2026-11-10"]);
  assert.deepEqual([(await u.ativosDo("2026-11-09")).length, (await u.ativosDo("2026-11-10")).length, (await u.ativosDo("2026-11-11")).length], [1, 1, 1]);
});
