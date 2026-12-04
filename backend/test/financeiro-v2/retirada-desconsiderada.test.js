// 04/12/2026 — Retirada do relatório do PDV DESCONSIDERADA por decisão (ex.: valor digitado com um zero a mais; a linha correta existe).
// A decisão fica presa à identidade estável da linha (fonte + relatório + chave do registro): nem a reimportação (cumulativa, incremental
// ou versão corrigida), nem "lançar retiradas como despesa", nem o registro de sangrias a reativam. Nunca é regra por valor: outra retirada
// de mesmo valor continua normal. A decisão não estorna nada: o estorno da baixa é a ação própria. Dados SINTÉTICOS, em memória.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";
import { ACAO } from "../../src/modules/financeiro-v2/dominio/contexto.js";
import { CODIGO } from "../../src/modules/financeiro-v2/index.js";
import { estaDesconsiderada, identidadeDaRetirada } from "../../src/modules/financeiro-v2/aplicacao/movimentosDeCaixa.js";
import { ctx, montar, rejeita } from "./helpers/cenario.js";
import { xlsx } from "./helpers/formatos.js";

const c = ctx();
// Quem importa sem "registrar" (como antes do Caixa Físico): as retiradas não viram sangria na confirmação — o estado das unidades
// que lançaram as retiradas pelo fluxo antigo de despesa.
const semRegistrar = ctx(undefined, undefined, Object.values(ACAO).filter((a) => a !== ACAO.REGISTRAR));
const JUST = "Teste sintético.";
const MOTIVO = "Valor digitado errado no PDV (sintético); a retirada correta é a de menor valor do mesmo dia.";
const b64 = (bytes) => Buffer.from(bytes).toString("base64");
const CAB = ["Vencimento", "Emissão", "Pagamento", "Conta", "Método de Pagamento", "Categoria", "Valor", "Pago", "Fornecedor", "Descrição"];
const ret = (dia, valor, desc = "") => [`${dia}/11/2026`, `${dia}/11/2026`, `${dia}/11/2026`, "Cofre", null, "Frente de Caixa", valor, "Sim", null, `Retirada de Frente de Caixa${desc ? ` - ${desc}` : ""}`];
const ARQ = [ret("13", 23, "Taxa sintética"), ret("13", 230, "Taxa sintética"), ret("14", 230, "Compra sintética")];

async function cenario() {
  const n = montar({ relogio: () => new Date("2026-11-25T15:00:00.000Z") }).nucleo;
  const W = (k, b, x = c) => ESCRITAS[k].fazer(n, x, b);
  await W("/configuracoes/unidade", { nomeExibicao: "Unidade sintética", justificativa: JUST });
  const caixa = await n.configurarContaFinanceira(c, { tipo: "CAIXA_FISICO", nome: "Caixa da loja" });
  const importar = async (linhas, { x = c, substitui = null, fim = "2026-11-24" } = {}) => {
    const r = await W("/importacao/receber", { tipoRelatorio: "SAIPOS_MOVIMENTOS_CAIXA", periodoInicio: "2026-11-01", periodoFim: fim, arquivoBase64: b64(xlsx([{ nome: "Financeiro", linhas: [CAB, ...linhas] }])), nomeArquivo: "retiradas.xlsx", ...(substitui ? { substitui } : {}) }, x);
    return W("/importacao/confirmar", { importacao: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST }, x);
  };
  const registros = async () => (await n.consultarRegistros(c, { tipo: "REGISTRO_FONTE" })).filter((r) => r.situacao === "ATIVO" && r.dados?.natureza === "SANGRIA");
  const linha = async (dia, valorCentavos) => (await registros()).filter((r) => r.dataReferencia === `2026-11-${dia}` && r.dados.valorAbsolutoCentavos === valorCentavos);
  const contas = async () => (await n.consultarRegistros(c, { tipo: "OBRIGACAO" })).filter((o) => o.situacao !== "CANCELADA");
  const saidas = async () => (await n.consultarRegistros(c, { tipo: "MOVIMENTACAO" })).filter((m) => m.situacao !== "ESTORNADA" && m.sentido === "SAIDA");
  const sangrias = async () => (await n.consultarRegistros(c, { tipo: "SANGRIA_CAIXA" })).filter((y) => y.destino !== "CANCELADA");
  const previa = () => n.previaSangriasComoDespesa(c, { periodoInicio: "2026-11-01", periodoFim: "2026-11-30" });
  const lancar = () => n.lancarSangriasComoDespesa(c, { periodoInicio: "2026-11-01", periodoFim: "2026-11-30", confirmar: true });
  const desconsiderar = (registroId, extra = {}) => n.desconsiderarRetiradaDoRelatorio(c, { registroId, justificativa: MOTIVO, confirmar: true, ...extra });
  return { n, W, caixa, importar, registros, linha, contas, saidas, sangrias, previa, lancar, desconsiderar };
}

/** Estado de partida: as 3 retiradas lançadas como despesa paga pelo fluxo antigo (uma conta e uma saída do caixa por retirada). */
async function comDespesasAntigas() {
  const s = await cenario();
  const imp = await s.importar(ARQ, { x: semRegistrar });
  await s.lancar();
  assert.equal((await s.contas()).length, 3);
  assert.equal((await s.saidas()).length, 3);
  const [errada] = await s.linha("13", 23000);
  const [correta] = await s.linha("13", 2300);
  return { ...s, imp: imp.importacao, errada, correta };
}

const contaDa = async (s, valorCentavos, dia = "13") => (await s.contas()).find((o) => o.valorBaseCentavos === valorCentavos && o.vencimento === `2026-11-${dia}`);

test("RD-1 decisão + estorno: a linha errada sai do caixa e da DRE, a correta e a outra de mesmo valor ficam; nada reativa", async () => {
  const s = await comDespesasAntigas();
  // 1) só a DECISÃO: nada financeiro muda.
  const d = await s.desconsiderar(s.errada.id, { retiradaCorretaId: s.correta.id });
  assert.equal(d.repetida, false);
  assert.equal(d.decisao.retiradaCorreta.valorCentavos, 2300);
  assert.ok(d.contaLancadaAtiva, "avisa que a conta antiga continua ativa");
  assert.equal((await s.contas()).length, 3, "a decisão não cancela conta");
  assert.equal((await s.saidas()).length, 3, "a decisão não estorna saída");
  // 2) o estorno próprio da baixa (outra ação): anula a saída lançada à mão e cancela a conta — histórico preservado.
  const conta = await contaDa(s, 23000);
  const det = await s.n.detalharContaAPagar(c, { id: conta.id });
  await s.n.estornarBaixaDaConta(c, { liquidacaoId: det.titulo.pagamentos[0].liquidacaoId, anularSaida: true, cancelarConta: true, justificativa: MOTIVO, confirmar: true });
  assert.deepEqual((await s.contas()).map((o) => o.valorBaseCentavos).sort((a, b) => a - b), [2300, 23000], "fica a correta (13/11) e a legítima de mesmo valor (14/11)");
  assert.equal((await s.saidas()).length, 2, "uma saída a menos, sem entrada fictícia");
  // 3) "lançar retiradas como despesa" NÃO relança a linha desconsiderada (antes desta correção ela voltava como NOVA).
  const p = await s.previa();
  assert.equal(p.resumo.novas.quantidade, 0);
  assert.deepEqual(p.desconsideradas.map((x) => [x.data, x.valorCentavos, x.contaLancada.situacao]), [["2026-11-13", 23000, "CANCELADA"]]);
  const l = await s.lancar();
  assert.equal(l.lancadas.length, 0);
  assert.equal((await s.contas()).length, 2);
  // 4) registro de sangrias do relatório (recuperação) também não a reativa; as outras seguem como despesa já lançada.
  const rs = await s.n.registrarSangriasDoRelatorio(c, { importacaoId: s.imp.id });
  assert.deepEqual([rs.registradas, rs.desconsideradas, rs.jaLancadasComoDespesa], [0, 1, 2]);
  assert.equal((await s.sangrias()).length, 0);
  // 5) o registro importado continua intacto (auditoria) e a conferência do caixa não conta a linha.
  assert.equal((await s.linha("13", 23000)).length, 1, "registro original preservado");
  const mov = await s.n.consultarMovimentosDeCaixa(c, { periodoInicio: "2026-11-01", periodoFim: "2026-11-30" });
  assert.equal(mov.totais.retiradas.totalCentavos, 2300 + 23000, "só a correta e a de 14/11");
  assert.deepEqual(mov.desconsideradas.map((x) => [x.data, x.valorCentavos, x.decisao.motivo]), [["2026-11-13", 23000, MOTIVO]]);
  assert.equal(mov.dias.find((x) => x.data === "2026-11-13").retiradas.totalCentavos, 2300);
});

test("RD-2 reimportação cumulativa: a linha desconsiderada não volta; uma linha nova de MESMO VALOR entra normalmente", async () => {
  const s = await comDespesasAntigas();
  await s.desconsiderar(s.errada.id, { retiradaCorretaId: s.correta.id });
  const r = await s.importar([...ARQ, ret("15", 230, "Compra sintética")], { fim: "2026-11-25" });
  assert.equal(r.retiradasLancadasComoPagas.registradas, 1, "só a linha nova de 15/11 vira sangria pendente");
  assert.deepEqual((await s.sangrias()).map((x) => [x.data, x.valorCentavos]), [["2026-11-15", 23000]]);
  const p = await s.previa();
  assert.deepEqual(p.itens.filter((i) => i.situacao === "NOVA").map((i) => [i.data, i.valorCentavos]), [["2026-11-15", 23000]], "a de 15/11 é nova para o fluxo de despesa; a de 13/11 não");
  assert.equal(p.desconsideradas.length, 1);
});

test("RD-3 identidade da linha: independe do id do registro (versão nova da mesma linha) e nunca do valor", () => {
  const base = { fonte: "SAIPOS", tipoRelatorio: "SAIPOS_MOVIMENTOS_CAIXA", chaveIdempotencia: "SAIPOS|MOVIMENTO_CAIXA|imp:sintetica:1" };
  const mapa = new Map([[identidadeDaRetirada({ id: "a", ...base }), { motivo: MOTIVO }]]);
  assert.equal(estaDesconsiderada(mapa, { id: "b", ...base }), true, "registro novo da mesma linha continua desconsiderado");
  assert.equal(estaDesconsiderada(mapa, { id: "c", ...base, chaveIdempotencia: "SAIPOS|MOVIMENTO_CAIXA|imp:sintetica:2" }), false, "outra linha (mesmo valor ou não) é normal");
  assert.equal(estaDesconsiderada(mapa, { id: "d", ...base, fonte: "SWF", tipoRelatorio: "SWF_SANGRIAS" }), false, "outra fonte é outra linha");
  assert.equal(identidadeDaRetirada({ ...base, chaveIdempotencia: "substituido:x" }), null, "registro substituído não tem identidade ativa");
});

test("RD-4 idempotente e auditável: repetir não duplica a decisão; histórico da configuração guarda o motivo", async () => {
  const s = await comDespesasAntigas();
  await s.desconsiderar(s.errada.id, { retiradaCorretaId: s.correta.id });
  const de_novo = await s.desconsiderar(s.errada.id, { retiradaCorretaId: s.correta.id });
  assert.equal(de_novo.repetida, true);
  const cfg = (await s.n.consultarRegistros(c, { tipo: "CONFIGURACAO_UNIDADE" }))[0];
  assert.equal(cfg.retiradasDesconsideradas.length, 1);
  assert.equal(cfg.retiradasDesconsideradas[0].motivo, MOTIVO);
});

test("RD-5 validações: só retirada ativa; correta do mesmo dia; motivo e confirmação; exige a permissão de configurar", async () => {
  const s = await comDespesasAntigas();
  await rejeita(s.n.desconsiderarRetiradaDoRelatorio(c, { registroId: s.errada.id, justificativa: "curto", confirmar: true }), CODIGO.ENTRADA_INVALIDA);
  await rejeita(s.n.desconsiderarRetiradaDoRelatorio(c, { registroId: s.errada.id, justificativa: MOTIVO }), CODIGO.CONFIRMACAO_EXIGIDA);
  const [outroDia] = await s.linha("14", 23000);
  await rejeita(s.desconsiderar(s.errada.id, { retiradaCorretaId: outroDia.id }), CODIGO.OPERACAO_INVALIDA);
  await rejeita(s.desconsiderar(s.errada.id, { retiradaCorretaId: s.errada.id }), CODIGO.ENTRADA_INVALIDA);
  const semConfigurar = ctx(undefined, undefined, Object.values(ACAO).filter((a) => a !== ACAO.CONFIGURAR));
  await rejeita(s.n.desconsiderarRetiradaDoRelatorio(semConfigurar, { registroId: s.errada.id, justificativa: MOTIVO, confirmar: true }), CODIGO.PERMISSAO_INSUFICIENTE);
  const cfg = (await s.n.consultarRegistros(c, { tipo: "CONFIGURACAO_UNIDADE" }))[0];
  assert.equal((cfg.retiradasDesconsideradas ?? []).length, 0, "nada gravado nas recusas");
});

test("RD-6 rota HTTP: /caixa-fisico/retirada/desconsiderar grava a decisão (confirmação embutida)", async () => {
  const s = await comDespesasAntigas();
  const r = await s.W("/caixa-fisico/retirada/desconsiderar", { registro: s.errada.id, retiradaCorreta: s.correta.id, justificativa: MOTIVO });
  assert.equal(r.decisao.valorCentavos, 23000);
});
