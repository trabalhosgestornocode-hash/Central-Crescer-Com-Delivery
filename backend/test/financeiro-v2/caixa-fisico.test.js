// Financeiro 3.0 — Frentes A e B: fechamento SAIPOS lido das imagens do grupo, envelope diário, conferência, cofre e depósitos.
// Caso obrigatório de 01/12/2026 (Açaí; duas imagens complementares, capturadas ANTES da confirmação final do fechamento) com a
// MESMA estrutura do caso real (12 modalidades, mesmas pendências, todas as contas fechando, fundo 106,00), mas com frente de
// caixa, valores e nomes SINTÉTICOS: o repositório é público. Os valores reais ficam só nos relatórios privados.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CODIGO } from "../../src/modules/financeiro-v2/index.js";
import {
  SITUACAO_EXTRACAO, classificarModalidade, consolidarSessao, envelopeDeclarado, paraFechamentoManual, prontaParaConfirmar,
} from "../../src/modules/financeiro-v2/dominio/fechamentoPorImagem.js";
import { calendarioDoCaixaFisico, estadoDoEnvelope, fundoFixoVigente, planejarAlocacao, posicaoDoCofre, validarDestinoDeSangria } from "../../src/modules/financeiro-v2/dominio/caixaFisico.js";
import { ACAO } from "../../src/modules/financeiro-v2/dominio/contexto.js";
import { ORG_A, UNI_A, UNI_A2, ctx, montar, rejeita } from "./helpers/cenario.js";

const DEZEMBRO = () => new Date("2026-12-02T15:00:00.000Z");
const c = ctx();

// Imagem 1: cabeçalho, bloco do dinheiro e parte das modalidades. Imagem 2: o resto das modalidades e os totalizadores.
const IMG1 = {
  mensagemId: "msg-0001", hashImagem: "h".repeat(64), recebidoEm: "2026-12-01T23:40:00.000Z", empresa: "ACAI_SACI",
  cabecalho: { idFrenteCaixa: "90000001", data: "2026-12-01", horaAbertura: "11:06", observacaoAbertura: "Pessoa A", observacaoFechamento: "Pessoa B" },
  dinheiro: { aberturaCentavos: 10600, vendasCentavos: 18450, sangriasCentavos: 4000, reforcosCentavos: 0, transferenciasCentavos: 0, esperadoCentavos: 25050, contadoCentavos: 25400, diferencaCentavos: 350 },
  modalidades: [
    { nome: "Crédito Elo", esperadoCentavos: 2100, informadoCentavos: 2100 }, { nome: "Crédito Master", esperadoCentavos: 19800, informadoCentavos: 19800 },
    { nome: "Crédito Visa", esperadoCentavos: 23050, informadoCentavos: 23050 }, { nome: "Débito Elo", esperadoCentavos: 1500, informadoCentavos: 1500 },
    { nome: "Débito Master", esperadoCentavos: 13900, informadoCentavos: 13900 }, { nome: "Débito Visa", esperadoCentavos: 21300, informadoCentavos: 21300 },
  ],
  confianca: { "dinheiro.contadoCentavos": 99 },
};
const IMG2 = {
  mensagemId: "msg-0002", hashImagem: "i".repeat(64), recebidoEm: "2026-12-01T23:40:20.000Z", empresa: "ACAI_SACI",
  cabecalho: { idFrenteCaixa: "90000001", data: "2026-12-01" },
  modalidades: [
    { nome: "Máquina Subway", esperadoCentavos: 6800, informadoCentavos: 6800 }, { nome: "Online iFood", esperadoCentavos: 71200, informadoCentavos: 71200 },
    { nome: "Pagamento não cadastrado", esperadoCentavos: 3000, informadoCentavos: 3000 }, { nome: "Pago Online", esperadoCentavos: 4800, informadoCentavos: 4800 },
    { nome: "Pago Online via Pix", esperadoCentavos: 35000, informadoCentavos: 35000 }, { nome: "Voucher Parceiro Desconto", esperadoCentavos: 38500, informadoCentavos: 38500 },
  ],
  totais: { esperadoCentavos: 266000, informadoCentavos: 266350, diferencaCentavos: 350 },
};
const clone = (x, extra = {}) => ({ ...structuredClone(x), ...extra });

test("CF-1 caso real 01/12: duas imagens viram UMA sessão; todas as contas fecham; crédito 449,50, débito 367,00, cartões 816,50", () => {
  const { sessao, ignoradas } = consolidarSessao([IMG2, IMG1]); // ordem de chegada decide, não a ordem da lista
  assert.equal(ignoradas.length, 0);
  assert.equal(sessao.chave, "ACAI_SACI|90000001");
  assert.equal(sessao.modalidades.length, 12);
  const v = sessao.validacao;
  assert.equal(v.situacao, SITUACAO_EXTRACAO.COMPLETA, JSON.stringify(v.verificacoes));
  assert.ok(v.verificacoes.every((x) => x.ok === true));
  assert.deepEqual(v.ausentes, []);
  assert.equal(v.modalidadeNaoVisivelCentavos, null, "Σ modalidades + dinheiro = total informado: nenhuma modalidade escondida");
  assert.deepEqual([v.resumo.creditoCentavos, v.resumo.debitoCentavos, v.resumo.cartoesPorBandeiraCentavos], [44950, 36700, 81650]);
  assert.deepEqual([v.resumo.dinheiroEsperadoCentavos, v.resumo.dinheiroContadoCentavos, v.resumo.ifoodSoConferenciaCentavos], [25050, 25400, 71200]);
  // O que não tem destino seguro fica PENDENTE (nunca presumido): máquina de outra empresa, não cadastrado, online, voucher de desconto.
  assert.deepEqual(v.pendencias.map((p) => p.modalidade).sort(), ["Máquina Subway", "Pagamento não cadastrado", "Pago Online", "Pago Online via Pix", "Voucher Parceiro Desconto"]);
  assert.equal(sessao.situacaoSessao, "PRELIMINAR", "capturadas antes da confirmação final: não presume caixa encerrado");
});

test("CF-2 envelope: esperado 144,50 e pela contagem 148,00 (fundo 106,00 preservado, sem virar receita nem sair das vendas)", () => {
  const { sessao } = consolidarSessao([IMG1, IMG2]);
  const env = envelopeDeclarado(sessao, 10600);
  assert.deepEqual([env.situacao, env.esperadoCentavos, env.pelaContagemCentavos, env.recomposicaoCentavos, env.alerta], ["DECLARADO", 14450, 14800, 0, null]);
  assert.equal(envelopeDeclarado(sessao, null).situacao, "SEM_FUNDO_FIXO_CONFIGURADO");
  assert.match(envelopeDeclarado(sessao, 30000).alerta, /difere do fundo fixo/);
});

test("CF-3 duplicadas: mesma mensagem ou mesma imagem reenviada não soma de novo", () => {
  const { sessao, ignoradas } = consolidarSessao([IMG1, IMG2, clone(IMG2, { mensagemId: "msg-0003", recebidoEm: "2026-12-01T23:41:00.000Z" }), clone(IMG1)]);
  assert.deepEqual(ignoradas.map((i) => i.motivo).sort(), ["IMAGEM_REPETIDA", "MENSAGEM_REPETIDA"]);
  assert.equal(sessao.validacao.situacao, "COMPLETA");
  assert.equal(sessao.mensagens.length, 2);
});

test("CF-4 imagem corrigida: a mais nova prevalece e a anterior fica registrada; leitura que não fecha o dinheiro é DIVERGENTE", () => {
  const errada = clone(IMG1, { dinheiro: { ...IMG1.dinheiro, contadoCentavos: 28000, diferencaCentavos: 350 } });
  const corrigida = clone(IMG1, { mensagemId: "msg-0009", hashImagem: "j".repeat(64), recebidoEm: "2026-12-01T23:50:00.000Z" });
  const antes = consolidarSessao([errada, IMG2]).sessao;
  assert.equal(antes.validacao.situacao, "DIVERGENTE", "contado − esperado ≠ diferença lida");
  const depois = consolidarSessao([errada, IMG2, corrigida]).sessao;
  assert.equal(depois.validacao.situacao, "COMPLETA");
  assert.deepEqual(depois.substituicoes.map((s) => [s.campo, s.anterior, s.novo]), [["dinheiro.contadoCentavos", 28000, 25400]]);
});

test("CF-5 incompleta: só uma imagem ⇒ INCOMPLETA (totais ausentes); modalidade fora da imagem ⇒ valor não visível apontado, nunca inventado", () => {
  assert.equal(consolidarSessao([IMG1]).sessao.validacao.situacao, "INCOMPLETA");
  const semUma = clone(IMG2, { modalidades: IMG2.modalidades.filter((m) => m.nome !== "Pago Online") });
  const v = consolidarSessao([IMG1, semUma]).sessao.validacao;
  assert.equal(v.situacao, "INCOMPLETA");
  assert.equal(v.modalidadeNaoVisivelCentavos, 4800);
});

test("CF-6 sessões múltiplas: frentes diferentes nunca se misturam; empresas diferentes também não", () => {
  assert.throws(() => consolidarSessao([IMG1, clone(IMG2, { cabecalho: { idFrenteCaixa: "999", data: "2026-12-01" } })]), /frentes de caixa diferentes/);
  assert.throws(() => consolidarSessao([IMG1, clone(IMG2, { empresa: "SUBWAY_SACI" })]), /empresas diferentes/);
});

test("CF-7 confirmação única no grupo: completa ⇒ já; incompleta ⇒ espera a janela; mesma versão ⇒ nunca repete", () => {
  const completa = consolidarSessao([IMG1, IMG2]).sessao;
  assert.deepEqual(prontaParaConfirmar(completa, { agora: "2026-12-01T23:40:30Z", versaoAtual: 1 }).pronta, true);
  assert.equal(prontaParaConfirmar(completa, { agora: "2026-12-01T23:40:30Z", versaoAtual: 1, ultimaVersaoRespondida: 1 }).motivo, "JA_RESPONDIDA");
  const parcial = consolidarSessao([IMG1]).sessao;
  assert.equal(prontaParaConfirmar(parcial, { agora: "2026-12-01T23:42:00Z", versaoAtual: 1 }).motivo, "AGUARDANDO_COMPLEMENTO");
  assert.equal(prontaParaConfirmar(parcial, { agora: "2026-12-01T23:55:00Z", versaoAtual: 1 }).motivo, "JANELA_ENCERRADA_INCOMPLETA");
});

test("CF-8 classificação: nome original preservado; bandeiras normalizadas; iFood só conferência", () => {
  assert.deepEqual(classificarModalidade("Crédito Master"), { grupo: "CREDITO", bandeira: "MASTERCARD", pendente: null });
  assert.equal(classificarModalidade("Online iFood").grupo, "IFOOD_CONFERENCIA");
  assert.equal(classificarModalidade("Voucher Alelo").bandeira, "ALELO");
  assert.match(classificarModalidade("Máquina Subway").pendente, /OUTRA empresa/);
  const f = paraFechamentoManual(consolidarSessao([IMG1, IMG2]).sessao);
  const outra = f.formas.find((x) => x.grupo === "OUTRA");
  assert.equal(outra.informadoCentavos, 6800 + 3000 + 4800 + 35000 + 38500);
  assert.match(outra.observacao, /Máquina Subway/);
  assert.deepEqual(f.dinheiro, { aberturaCentavos: 10600, vendasCentavos: 18450, retiradasCentavos: 4000, reforcosCentavos: 0, transferenciasCentavos: 0, informadoCentavos: 25400 });
});

test("CF-9 fundo fixo com vigência: frente antes da unidade; datas antigas mantêm o fundo antigo; sem configuração = null", () => {
  const fundos = [{ caixa: null, valorCentavos: 10600, vigenteDesde: "2026-11-01" }, { caixa: null, valorCentavos: 12000, vigenteDesde: "2026-12-10" }, { caixa: "2", valorCentavos: 30000, vigenteDesde: "2026-11-01" }];
  assert.equal(fundoFixoVigente({ fundos }, { caixa: "1", data: "2026-12-01" }).valorCentavos, 10600);
  assert.equal(fundoFixoVigente({ fundos }, { caixa: "1", data: "2026-12-15" }).valorCentavos, 12000);
  assert.deepEqual(fundoFixoVigente({ fundos }, { caixa: "2", data: "2026-12-01" }), { valorCentavos: 30000, origem: "FRENTE_DE_CAIXA", vigenteDesde: "2026-11-01" });
  assert.equal(fundoFixoVigente({ fundos }, { caixa: "1", data: "2026-10-01" }).valorCentavos, null);
  assert.equal(fundoFixoVigente({ fundos: [], legado: 10600 }, { caixa: "1", data: "2026-10-01" }).origem, "CONFIGURACAO_ANTERIOR");
});

test("CF-10 sangria: nasce sem destino; pagamento de conta existente só com a baixa do motor oficial; nada entra na DRE", () => {
  assert.throws(() => validarDestinoDeSangria({ destino: "PAGAMENTO_DE_OBRIGACAO_EXISTENTE", obrigacaoId: "x" }), /motor oficial/);
  assert.deepEqual(validarDestinoDeSangria({ destino: "COFRE" }).patrimonial, true);
  assert.throws(() => validarDestinoDeSangria({ destino: "DESPESA" }), /destino/);
});

// ───────────────────────────── núcleo (memória): registro, conferência, depósitos, cofre e calendário ─────────────────────────────

async function preparar() {
  const { nucleo: n } = montar({ relogio: DEZEMBRO });
  await n.configurarUnidade(c, { nomeExibicao: "Loja sintética", justificativa: "Teste." });
  await n.definirFundoFixo(c, { valorCentavos: 10600, vigenteDesde: "2026-11-01", justificativa: "Fundo fixo informado pela gerência (teste)." });
  return n;
}
const receita = async (n) => (await n.consultarComposicao(c, { competencia: "2026-12", indicador: "RECEITA_BRUTA" })).totalCentavos;
const doc = async (n, s) => (await n.registrarDocumento(c, { origem: "MANUAL", arquivoId: `cofre:${s}`, hashSha256: s.repeat(64).slice(0, 64), tipo: "COMPROVANTE", recebidoEm: "2026-12-02" })).documento.id;

test("CF-11 núcleo: imagens viram UM fechamento (origem MOVA_PRINT) + envelope À CONFERIR; repetir não duplica; nenhuma receita", async () => {
  const n = await preparar();
  const r1 = await n.registrarFechamentoPorImagem(c, { leituras: [IMG1] });
  assert.equal(r1.situacao, "CRIADO");
  assert.equal(r1.envelope.declaradoCentavos, 14800);
  const r2 = await n.registrarFechamentoPorImagem(c, { leituras: [IMG1, IMG2] });
  assert.equal(r2.situacao, "ATUALIZADO");
  assert.equal(r2.fechamento.id, r1.fechamento.id, "a segunda imagem complementa o MESMO registro");
  assert.equal(r2.fechamento.versao, 2);
  assert.equal(r2.fechamento.dados.extraido.validacao.situacao, "COMPLETA");
  assert.equal((await n.registrarFechamentoPorImagem(c, { leituras: [IMG1, IMG2] })).situacao, "REPETIDO");
  assert.equal(await receita(n), 0, "fechamento e envelope nunca são faturamento");
  const cal = await n.consultarCaixaFisico(c, { periodoInicio: "2026-11-30", periodoFim: "2026-12-02" });
  assert.deepEqual(cal.dias.map((d) => [d.data, d.cor]), [["2026-11-30", "NEUTRO"], ["2026-12-01", "VERMELHO"], ["2026-12-02", "NEUTRO"]]);
  assert.equal(cal.dias[1].sangriasCentavos, 4000, "as retiradas da tela aparecem como sangria no calendário");
  assert.deepEqual([cal.cofre.envelopesEmTransitoCentavos, cal.cofre.saldoConfirmadoCentavos], [14800, 0], "declarado não está no cofre");
});

test("CF-12 fechamento digitado à mão nunca é sobrescrito pela imagem", async () => {
  const n = await preparar();
  await n.registrarFechamentoManual(c, { data: "2026-12-01", caixa: "90000001", dinheiro: { informadoCentavos: 25400 } });
  const r = await n.registrarFechamentoPorImagem(c, { leituras: [IMG1, IMG2] });
  assert.equal(r.situacao, "FECHAMENTO_MANUAL_EXISTENTE");
  assert.equal(r.envelope, null);
});

test("CF-13 ciclo: conferir (diferença exige justificativa) → amarelo; depósitos parcial e agrupado; comprovante → verde", async () => {
  const n = await preparar();
  const { envelope: e1 } = await n.registrarFechamentoPorImagem(c, { leituras: [IMG1, IMG2] });
  const outro = { ...clone(IMG1), mensagemId: "m-30", hashImagem: "k".repeat(64), recebidoEm: "2026-11-30T23:00:00Z", cabecalho: { ...IMG1.cabecalho, idFrenteCaixa: "16500000", data: "2026-11-30" } };
  const { envelope: e0 } = await n.registrarFechamentoPorImagem(c, { leituras: [outro] });
  await rejeita(n.registrarDeposito(c, { chave: "dep-antes-000", data: "2026-12-02", valorCentavos: 1000, envelopeIds: [e1.id] }), CODIGO.OPERACAO_INVALIDA); // não conferido
  await rejeita(n.conferirEnvelope(c, { envelopeId: e1.id, valorConferidoCentavos: 14700 }), CODIGO.ENTRADA_INVALIDA); // diferença sem justificativa
  await n.conferirEnvelope(c, { envelopeId: e1.id, valorConferidoCentavos: 14700, justificativa: "Faltou R$ 1,00 na contagem da gerência (teste)." });
  await n.conferirEnvelope(c, { envelopeId: e0.id, valorConferidoCentavos: 14800 });
  let cal = await n.consultarCaixaFisico(c, { periodoInicio: "2026-11-30", periodoFim: "2026-12-01" });
  assert.deepEqual(cal.dias.map((d) => d.cor), ["AMARELO", "AMARELO"]);
  assert.deepEqual([cal.cofre.saldoConfirmadoCentavos, cal.cofre.divergenciasConferenciaCentavos], [29500, -100]);
  // Depósito agrupado SEM comprovante: sai do cofre (em trânsito), mas não pinta de verde.
  const dep = await n.registrarDeposito(c, { chave: "dep-agrupado-1", data: "2026-12-02", valorCentavos: 20000, envelopeIds: [e1.id, e0.id] });
  assert.deepEqual(dep.movimento.alocacoes, [{ envelopeId: e0.id, valorCentavos: 14800 }, { envelopeId: e1.id, valorCentavos: 5200 }], "do mais antigo para o mais novo");
  cal = await n.consultarCaixaFisico(c, { periodoInicio: "2026-11-30", periodoFim: "2026-12-01" });
  assert.deepEqual(cal.dias.map((d) => d.cor), ["AMARELO", "AMARELO"]);
  assert.deepEqual([cal.cofre.depositosEmTransitoCentavos, cal.cofre.saldoConfirmadoCentavos], [20000, 9500]);
  const comp = await doc(n, "d");
  await n.comprovarDeposito(c, { movimentoId: dep.movimento.id, documentoIds: [comp] });
  cal = await n.consultarCaixaFisico(c, { periodoInicio: "2026-11-30", periodoFim: "2026-12-01" });
  assert.deepEqual(cal.dias.map((d) => d.cor), ["VERDE", "AMARELO"], "30/11 integral comprovado; 01/12 parcial");
  // Restante do 01/12 depositado com comprovante ⇒ verde.
  await n.registrarDeposito(c, { chave: "dep-restante-2", data: "2026-12-02", valorCentavos: 9500, envelopeIds: [e1.id], documentoIds: [comp] });
  cal = await n.consultarCaixaFisico(c, { periodoInicio: "2026-11-30", periodoFim: "2026-12-01" });
  assert.deepEqual(cal.dias.map((d) => d.cor), ["VERDE", "VERDE"]);
  assert.equal(cal.cofre.saldoConfirmadoCentavos, 0);
  await rejeita(n.registrarDeposito(c, { chave: "dep-excesso-3", data: "2026-12-02", valorCentavos: 1, envelopeIds: [e1.id] }), CODIGO.VALOR_INVALIDO);
  assert.equal(await receita(n), 0);
});

test("CF-14 pagamento em espécie: integral ⇒ 'utilizado em pagamentos' (amarelo, sem depósito inventado); parcial reduz o destinado ao depósito", async () => {
  const n = await preparar();
  const { envelope } = await n.registrarFechamentoPorImagem(c, { leituras: [IMG1, IMG2] });
  await n.conferirEnvelope(c, { envelopeId: envelope.id, valorConferidoCentavos: 14800 });
  const p = await n.registrarPagamentoEmEspecie(c, { chave: "pag-especie-1", data: "2026-12-02", valorCentavos: 4800, envelopeIds: [envelope.id], descricao: "Compra sintética" });
  assert.equal(p.movimento.dados.vinculoPendente, true, "sem baixa do motor oficial o vínculo fica pendente; nenhuma despesa criada");
  let cal = await n.consultarCaixaFisico(c, { periodoInicio: "2026-12-01", periodoFim: "2026-12-01" });
  assert.deepEqual([cal.dias[0].envelopes[0].destinadoADepositoCentavos, cal.dias[0].cor], [10000, "AMARELO"]);
  await n.registrarPagamentoEmEspecie(c, { chave: "pag-especie-2", data: "2026-12-02", valorCentavos: 10000, envelopeIds: [envelope.id] });
  cal = await n.consultarCaixaFisico(c, { periodoInicio: "2026-12-01", periodoFim: "2026-12-01" });
  assert.deepEqual([cal.dias[0].envelopes[0].situacao, cal.dias[0].cor, cal.cofre.depositadoCentavos, cal.cofre.pagoEmEspecieCentavos], ["UTILIZADO_EM_PAGAMENTOS", "AMARELO", 0, 14800]);
  // Estorno devolve o dinheiro ao envelope.
  await n.estornarMovimentoDoCofre(c, { movimentoId: p.movimento.id, justificativa: "Lançado errado (teste)." });
  cal = await n.consultarCaixaFisico(c, { periodoInicio: "2026-12-01", periodoFim: "2026-12-01" });
  assert.equal(cal.dias[0].envelopes[0].disponivelCentavos, 4800);
});

test("CF-15 idempotência, concorrência, permissão e isolamento", async () => {
  const n = await preparar();
  const { envelope } = await n.registrarFechamentoPorImagem(c, { leituras: [IMG1, IMG2] });
  await n.conferirEnvelope(c, { envelopeId: envelope.id, valorConferidoCentavos: 14800 });
  const pedido = { chave: "dep-idem-0001", data: "2026-12-02", valorCentavos: 14800, envelopeIds: [envelope.id] };
  const a = await n.registrarDeposito(c, pedido);
  assert.equal((await n.registrarDeposito(c, pedido)).repetido, true, "reenvio do mesmo pedido não duplica");
  await rejeita(n.registrarDeposito(c, { ...pedido, valorCentavos: 100 }), CODIGO.OPERACAO_INVALIDA); // mesma chave, outros dados
  await n.estornarMovimentoDoCofre(c, { movimentoId: a.movimento.id, justificativa: "Refazer (teste)." });
  // Dois depósitos simultâneos do MESMO dinheiro: no máximo um passa.
  const r = await Promise.allSettled([
    n.registrarDeposito(c, { chave: "dep-concorrente-a", data: "2026-12-02", valorCentavos: 14800, envelopeIds: [envelope.id] }),
    n.registrarDeposito(c, { chave: "dep-concorrente-b", data: "2026-12-02", valorCentavos: 14800, envelopeIds: [envelope.id] }),
  ]);
  assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
  // Sem a ação estreita, ninguém confere nem deposita (registrar não basta).
  const semConferir = ctx(ORG_A, UNI_A, Object.values(ACAO).filter((x) => x !== ACAO.CONFERIR_CAIXA_FISICO));
  await rejeita(n.conferirEnvelope(semConferir, { envelopeId: envelope.id, valorConferidoCentavos: 1 }), CODIGO.PERMISSAO_INSUFICIENTE);
  // Outra unidade não enxerga o envelope.
  const cal = await n.consultarCaixaFisico(ctx(ORG_A, UNI_A2), { periodoInicio: "2026-12-01", periodoFim: "2026-12-01" });
  assert.deepEqual([cal.dias[0].cor, cal.cofre.conferidoCentavos], ["NEUTRO", 0]);
  await rejeita(n.conferirEnvelope(ctx(ORG_A, UNI_A2), { envelopeId: envelope.id, valorConferidoCentavos: 1 }), CODIGO.NAO_ENCONTRADO);
});

test("CF-16 domínio: alocação nunca passa do disponível nem usa envelope não conferido; posição do cofre separa trânsito e confirmado", () => {
  const env = (id, data, conferido) => ({ id, data, caixa: "1", declaradoCentavos: 1000, conferidoCentavos: conferido, situacao: conferido === null ? "A_CONFERIR" : "CONFERIDO" });
  const es = [env("a", "2026-12-01", 1000), env("b", "2026-12-02", null)];
  const estados = new Map(es.map((e) => [e.id, estadoDoEnvelope(e, [])]));
  assert.throws(() => planejarAlocacao({ valorCentavos: 100, envelopes: es, estados }), /ainda não foi conferido/);
  assert.throws(() => planejarAlocacao({ valorCentavos: 1001, envelopes: [es[0]], estados }), /passa do disponível/);
  assert.deepEqual(posicaoDoCofre(es, []), { envelopesEmTransitoCentavos: 1000, envelopesEmTransitoQuantidade: 1, conferidoCentavos: 1000, pagoEmEspecieCentavos: 0, depositosEmTransitoCentavos: 0, depositadoCentavos: 0, saldoConfirmadoCentavos: 1000, divergenciasConferenciaCentavos: 0, pendenteDeDepositoCentavos: 1000 });
  const cal = calendarioDoCaixaFisico({ inicio: "2026-12-01", fim: "2026-12-03", envelopes: es, movimentos: [], porDia: new Map([["2026-12-03", { vendasEmDinheiroCentavos: 500 }]]) });
  assert.deepEqual(cal.dias.map((d) => d.cor), ["AMARELO", "VERMELHO", "NEUTRO"]);
  assert.match(cal.dias[2].aviso, /sem envelope/);
});

// ───────────────────────────── 02/12 — detalhe do amarelo, sangrias, painel do dia e comprovantes ─────────────────────────────
const pdfDoComprovante = (t) => new TextEncoder().encode(`%PDF-1.4\n% comprovante ${t}\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n`);

test("CF-17 detalhe sem quarta cor: aguardando, parcialmente utilizado, integralmente utilizado (fora da pendência de depósito), em trânsito, parcial, depositado", () => {
  const env = { id: "e", conferidoCentavos: 10000, situacao: "CONFERIDO" };
  const est = (movs) => estadoDoEnvelope(env, movs);
  const pag = (v) => ({ tipo: "PAGAMENTO_EM_ESPECIE", situacao: "COMPROVADO", alocacoes: [{ envelopeId: "e", valorCentavos: v }] });
  const dep = (v, situacao = "COMPROVADO") => ({ tipo: "DEPOSITO", situacao, alocacoes: [{ envelopeId: "e", valorCentavos: v }] });
  const casos = [
    [[], "CONFERIDO_AGUARDANDO_DEPOSITO", "AMARELO", 10000],
    [[pag(3000)], "CONFERIDO_PARCIALMENTE_UTILIZADO", "AMARELO", 7000],
    [[pag(10000)], "INTEGRALMENTE_UTILIZADO_EM_PAGAMENTOS", "AMARELO", 0],
    [[pag(3000), dep(7000, "EM_TRANSITO")], "DEPOSITO_EM_TRANSITO", "AMARELO", 0],
    [[pag(3000), dep(2000)], "PARCIALMENTE_DEPOSITADO", "AMARELO", 5000],
    [[pag(3000), dep(7000)], "DEPOSITADO", "VERDE", 0],
  ];
  for (const [movs, detalhe, cor, pendente] of casos) {
    const e = est(movs);
    assert.deepEqual([e.detalhe, e.cor, e.pendenteDeDepositoCentavos], [detalhe, cor, pendente], detalhe);
    const k = e.composicao;
    assert.equal(k.pagoCentavos + k.depositadoCentavos + k.emTransitoCentavos + k.disponivelCentavos, k.conferidoCentavos, "composição fecha com o conferido");
  }
  assert.equal(posicaoDoCofre([env], [pag(10000)]).pendenteDeDepositoCentavos, 0, "integralmente usado não é pendência de depósito");
});

test("CF-18 sangria das imagens: nasce PENDENTE; imagem repetida não duplica; valor corrigido substitui a pendente; classificada recebe alerta", async () => {
  const n = await preparar();
  const r = await n.registrarFechamentoPorImagem(c, { leituras: [IMG1, IMG2] });
  assert.deepEqual([r.sangria.valorCentavos, r.sangria.destino, r.sangria.origem], [4000, "SANGRIA_DESTINO_NAO_IDENTIFICADO", "MOVA_PRINT"]);
  await n.registrarFechamentoPorImagem(c, { leituras: [IMG1, IMG2] });
  const ativas = async () => (await n.consultarRegistros(c, { tipo: "SANGRIA_CAIXA" })).filter((x) => x.destino !== "CANCELADA");
  assert.equal((await ativas()).length, 1);
  const corrigida = clone(IMG1, { mensagemId: "msg-0010", hashImagem: "z".repeat(64), recebidoEm: "2026-12-01T23:55:00.000Z", dinheiro: { ...IMG1.dinheiro, sangriasCentavos: 4500, esperadoCentavos: 24550, diferencaCentavos: 850 } });
  await n.registrarFechamentoPorImagem(c, { leituras: [IMG1, IMG2, corrigida] });
  assert.deepEqual((await ativas()).map((x) => x.valorCentavos), [4500], "a pendente de 40,00 foi substituída");
  const [s] = await ativas();
  await n.classificarSangria(c, { sangriaId: s.id, destino: "COFRE" });
  const outra = clone(corrigida, { mensagemId: "msg-0011", hashImagem: "y".repeat(64), recebidoEm: "2026-12-01T23:58:00.000Z", dinheiro: { ...corrigida.dinheiro, sangriasCentavos: 4700, esperadoCentavos: 24350, diferencaCentavos: 1050 } });
  await n.registrarFechamentoPorImagem(c, { leituras: [IMG1, IMG2, corrigida, outra] });
  const depois = await ativas();
  assert.deepEqual(depois.map((x) => [x.valorCentavos, x.destino]), [[4500, "COFRE"]], "classificada não é trocada sozinha");
  assert.match(depois[0].dados.alertas[0], /outro valor \(4700/);
});

test("CF-19 classificação só vincula: despesa exige lançamento existente; mesma despesa/baixa não justifica duas sangrias; sem destino exige justificativa; cancelamento auditado", async () => {
  const n = await preparar();
  const s1 = (await n.registrarSangria(c, { chave: "sangria-manual-1", data: "2026-12-01", caixa: "1", valorCentavos: 2000, origem: "MANUAL" })).sangria;
  const s2 = (await n.registrarSangria(c, { chave: "sangria-manual-2", data: "2026-12-01", caixa: "1", valorCentavos: 2000, origem: "MANUAL" })).sangria;
  assert.equal((await n.registrarSangria(c, { chave: "sangria-manual-1", data: "2026-12-01", caixa: "1", valorCentavos: 2000, origem: "MANUAL" })).repetida, true);
  await rejeita(n.classificarSangria(c, { sangriaId: s1.id, destino: "PAGAMENTO_DE_DESPESA" }), CODIGO.ENTRADA_INVALIDA);
  await rejeita(n.classificarSangria(c, { sangriaId: s1.id, destino: "RETIRADA_PATRIMONIAL" }), CODIGO.ENTRADA_INVALIDA);
  const lanc = (await n.consultarRegistros(c, { tipo: "LANCAMENTO" }))[0];
  if (lanc) {
    await n.classificarSangria(c, { sangriaId: s1.id, destino: "PAGAMENTO_DE_DESPESA", lancamentoId: lanc.id });
    await rejeita(n.classificarSangria(c, { sangriaId: s2.id, destino: "PAGAMENTO_DE_DESPESA", lancamentoId: lanc.id }), CODIGO.OPERACAO_INVALIDA);
  }
  const antes = (await n.consultarRegistros(c, { tipo: "LANCAMENTO" })).length;
  await n.classificarSangria(c, { sangriaId: s2.id, destino: "COFRE" });
  assert.equal((await n.consultarRegistros(c, { tipo: "LANCAMENTO" })).length, antes, "classificar não cria lançamento");
  await n.cancelarSangria(c, { sangriaId: s2.id, justificativa: "Registrada em duplicidade (teste)." });
  await rejeita(n.classificarSangria(c, { sangriaId: s2.id, destino: "COFRE" }), CODIGO.OPERACAO_INVALIDA);
  const semPermissao = ctx(undefined, undefined, Object.values(ACAO).filter((a) => a !== ACAO.CONFERIR_CAIXA_FISICO));
  await rejeita(n.classificarSangria(semPermissao, { sangriaId: s1.id, destino: "COFRE" }), CODIGO.PERMISSAO_INSUFICIENTE);
});

test("CF-20 painel do dia: fundo, esperado, informado, sobra/falta, envelope, conferido, sangrias e responsáveis — sangrias NÃO descontadas duas vezes", async () => {
  const n = await preparar();
  await n.registrarFechamentoManual(c, { data: "2026-12-01", caixa: "1", dinheiro: { aberturaCentavos: 10600, vendasCentavos: 30000, retiradasCentavos: 5000, informadoCentavos: 35400 } });
  const env = await n.registrarEnvelopeDoFechamento(c, { data: "2026-12-01", caixa: "1" });
  // contado 354,00 − fundo 106,00 = 248,00. As sangrias (50,00) já saíram do caixa antes da contagem: NÃO são abatidas de novo.
  assert.equal(env.declaradoCentavos, 24800);
  await n.conferirEnvelope(c, { envelopeId: env.id, valorConferidoCentavos: 24800 });
  await n.registrarSangria(c, { chave: "sangria-dia-1", data: "2026-12-01", caixa: "1", valorCentavos: 5000, origem: "FECHAMENTO_MANUAL" });
  const cal = await n.consultarCaixaFisico(c, { periodoInicio: "2026-12-01", periodoFim: "2026-12-01" });
  const d = cal.dias[0];
  assert.deepEqual([d.dinheiro.esperadoCentavos, d.dinheiro.informadoCentavos, d.dinheiro.diferencaCentavos, d.dinheiro.situacao], [35600, 35400, -200, "FALTA"]);
  assert.equal(d.sangriasCentavos, 5000);
  assert.deepEqual([d.sangrias.totalCentavos, d.sangrias.pendentesCentavos], [5000, 5000]);
  assert.equal(d.envelopes[0].fundoFixo.valorCentavos, 10600);
  assert.equal(d.envelopes[0].conferencia.porUsuario, c.usuarioId, "responsável pela conferência");
  assert.equal(d.envelopes[0].detalhe, "CONFERIDO_AGUARDANDO_DEPOSITO");
  assert.deepEqual([cal.sangriasPendentes.quantidade, cal.sangriasPendentes.totalCentavos], [1, 5000]);
  assert.equal(cal.fundosFixos.vigentes[0].valorCentavos, 10600);
});

test("CF-21 comprovante: anexar ao depósito em trânsito guarda no cofre documental e confirma (verde); repetir não duplica; sangria recebe prestação de contas", async () => {
  const n = await preparar();
  const { envelope } = await n.registrarFechamentoPorImagem(c, { leituras: [IMG1, IMG2] });
  await n.conferirEnvelope(c, { envelopeId: envelope.id, valorConferidoCentavos: 14800 });
  const dep = await n.registrarDeposito(c, { chave: "dep-com-arquivo", data: "2026-12-02", valorCentavos: 14800, envelopeIds: [envelope.id] });
  assert.equal(dep.movimento.situacao, "EM_TRANSITO");
  const arquivo = { conteudo: pdfDoComprovante("deposito"), nome: "deposito.pdf", tipoMime: "application/pdf" };
  const r = await n.anexarComprovanteDoCaixaFisico(c, { movimentoId: dep.movimento.id, arquivo });
  assert.equal(r.depositoConfirmado, true);
  assert.equal((await n.anexarComprovanteDoCaixaFisico(c, { movimentoId: dep.movimento.id, arquivo })).repetido, true);
  const cal = await n.consultarCaixaFisico(c, { periodoInicio: "2026-12-01", periodoFim: "2026-12-01" });
  assert.deepEqual([cal.dias[0].cor, cal.dias[0].envelopes[0].detalhe, cal.dias[0].envelopes[0].movimentos[0].documentoIds.length], ["VERDE", "DEPOSITADO", 1]);
  const s = (await n.consultarRegistros(c, { tipo: "SANGRIA_CAIXA" }))[0];
  const rs = await n.anexarComprovanteDoCaixaFisico(c, { sangriaId: s.id, arquivo: { ...arquivo, conteudo: pdfDoComprovante("sangria") } });
  assert.equal(rs.registro.documentoIds.length, 1);
  await rejeita(n.anexarComprovanteDoCaixaFisico(c, { arquivo }), CODIGO.ENTRADA_INVALIDA);
});

test("CF-22 mesma retirada vista no total da imagem (frente 90000001) e na linha do relatório do PDV (frente não informada): sinalizada como possível duplicidade", async () => {
  const n = await preparar();
  await n.registrarFechamentoPorImagem(c, { leituras: [IMG1, IMG2] });
  await n.registrarSangria(c, { chave: "sangria:pdv:linha-1", data: "2026-12-01", caixa: "NAO_IDENTIFICADA", valorCentavos: 4000, origem: "RELATORIO_PDV" });
  const cal = await n.consultarCaixaFisico(c, { periodoInicio: "2026-12-01", periodoFim: "2026-12-01" });
  assert.equal(cal.dias[0].sangrias.possivelDuplicidade, true);
  assert.equal(cal.dias[0].sangrias.totalCentavos, 8000, "as duas continuam visíveis até alguém cancelar uma");
});

// ───────────────────── fundo fixo da Subway Saci (decisão de 02/12): R$ 300 a partir da implantação, sem presumir para trás ─────────────────────
test("CF-FF Subway (decisão de 06/12): legado R$ 106 continua nas datas anteriores à vigência de R$ 300; depois dela, 300 em todo cálculo", async () => {
  const { fundoFixoNaData } = await import("../../src/modules/financeiro-v2/aplicacao/movimentosDeCaixa.js");
  const { nucleo: n } = montar({ relogio: DEZEMBRO });
  await n.configurarUnidade(c, { nomeExibicao: "Subway sintética", fundoFixoCaixaCentavos: 10600, justificativa: "Estado atual (legado)." });
  const cfgAntes = { fundoFixoCaixaCentavos: 10600 };
  assert.equal(fundoFixoNaData(cfgAntes, "2026-11-20"), 10600, "sem vigência datada, o legado continua valendo");
  const IMPLANTACAO = "2026-12-05"; // data da implantação do Caixa Físico (parâmetro do pacote)
  await n.definirFundoFixo(c, { valorCentavos: 30000, vigenteDesde: IMPLANTACAO, justificativa: "Decisão do dono em 02/12: fundo fixo de R$ 300 a partir da implantação." });
  const cfg = { fundoFixoCaixaCentavos: 10600, fundosFixos: [{ caixa: null, valorCentavos: 30000, vigenteDesde: IMPLANTACAO }] };
  assert.equal(fundoFixoNaData(cfg, "2026-12-04"), 10600, "antes da implantação: o legado (106) das conferências anteriores é preservado; 300 nunca vale para trás");
  assert.equal(fundoFixoNaData(cfg, IMPLANTACAO), 30000);
  assert.equal(fundoFixoNaData(cfg, "2026-12-31", "CAIXA 1"), 30000, "vigência da unidade vale para qualquer frente");
  assert.deepEqual(fundoFixoVigente({ fundos: cfg.fundosFixos, legado: 10600 }, { caixa: null, data: "2026-11-30" }), { valorCentavos: 10600, origem: "CONFIGURACAO_ANTERIOR", vigenteDesde: null });
  assert.equal(fundoFixoVigente({ fundos: cfg.fundosFixos, legado: null }, { caixa: null, data: "2026-11-30" }).valorCentavos, null, "sem legado, nada é presumido");
});

test("CF-FF-TELA (07/12) Configurações mostram o fundo VIGENTE na data, a vigência e o histórico — só exibição, cálculo intacto", async () => {
  const { nucleo: n } = montar({ relogio: () => new Date("2026-12-07T15:00:00.000Z") });
  await n.configurarUnidade(c, { nomeExibicao: "Subway sintética", fundoFixoCaixaCentavos: 10600, justificativa: "Estado atual (legado)." });
  await n.definirFundoFixo(c, { valorCentavos: 30000, vigenteDesde: "2026-12-06", justificativa: "Decisão do dono: R$ 300 a partir de 06/12/2026." });
  const u = (await n.consultarConfiguracoes(c)).unidade;
  assert.equal(u.fundoFixoCaixaCentavos, 10600, "o valor legado continua guardado como estava (nada alterado)");
  assert.deepEqual(u.fundoFixo.vigente, { valorCentavos: 30000, desde: "2026-12-06", origem: "UNIDADE" });
  assert.deepEqual(u.fundoFixo.historico, [
    { valorCentavos: 10600, desde: null, ate: "2026-12-05", origem: "CONFIGURACAO_ANTERIOR" },
    { valorCentavos: 30000, desde: "2026-12-06", ate: null, origem: "VIGENCIA" },
  ]);
  // Açaí: só o legado R$ 106 → vigente 106, sem data
  const { nucleo: a } = montar({ relogio: () => new Date("2026-12-07T15:00:00.000Z") });
  await a.configurarUnidade(c, { nomeExibicao: "Açaí sintético", fundoFixoCaixaCentavos: 10600, justificativa: "Estado atual (legado)." });
  const ua = (await a.consultarConfiguracoes(c)).unidade;
  assert.deepEqual([ua.fundoFixo.vigente.valorCentavos, ua.fundoFixo.vigente.desde, ua.fundoFixo.historico.length], [10600, null, 1]);
});
