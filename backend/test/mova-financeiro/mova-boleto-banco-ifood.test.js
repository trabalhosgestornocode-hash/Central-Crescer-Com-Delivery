// MOVA — 02/12: comprovantes de BOLETO pagos por uma conta digital (caso real: Banco do iFood) não têm ID de transação Pix.
// (1) a linha digitável com DVs válidos identifica o PAGAMENTO do boleto (autonomia não cai para "com confirmação" por falta de ID);
// (2) o mesmo pagamento em outro arquivo vira DUPLICADO; (3) conta existente achada pelo valor NOMINAL + vencimento do boleto mesmo
// quando o favorecido é o beneficiário de cobrança (outro nome). Dados sintéticos; IA simulada; nada sai para o WhatsApp.
import assert from "node:assert/strict";
import { test } from "node:test";
import { criarConcessoesMemoria } from "../../src/modules/financeiro-v2/index.js";
import { FINANCEIRO, ALFA, ORG, base, cenario, gw, t } from "./helpers/operacao.js";
import { decidirAutonomia } from "../../src/modules/mova-financeiro/dominio/autonomia.js";
import { criarPortaOperacional } from "../../src/modules/mova-financeiro/index.js";
import { avaliarComprovante } from "../../src/modules/mova-financeiro/dominio/comprovante.js";
import { boletoDaLinha, chaveDoDocumento } from "../../src/modules/mova-financeiro/dominio/documentos.js";

// Boletos SINTÉTICOS (banco 001) com DV geral correto, vencimento 30/10/2026 (fator 1615).
const B400 = "00191161500000400000000000000000000000000123"; // R$ 400,00
const B380 = "00194161500000380000000000000000000000000123"; // R$ 380,00
const OPERADOR = "eeeeeeee-0000-4000-8000-0000000000c3";
const HUMANO = "eeeeeeee-0000-4000-8000-000000000001";
const pdf = (marca) => `%PDF-1.4\n% comprovante de boleto sintetico ${marca}\n%%EOF\n`;
const PAGO = (x = {}) => base({ tipoDocumento: "COMPROVANTE_PAGAMENTO", intencao: "INFORMAR_PAGAMENTO", valorCentavos: 40000, dataPagamento: "2026-10-10",
  favorecido: "Transportadora Cobradora Sintética", pagador: "Loja Alfa Sintética", instituicao: "CONTA DIGITAL SINTETICA IP", idTransacao: null,
  situacaoTransacao: "CONCLUIDA", categoriaSugerida: "INSUMOS", linhaDigitavel: B400, valorOriginalCentavos: 40000, ...x });
const POLITICA = { operacao: "BAIXA_DOCUMENTAL", organizacaoId: ORG, unidadeId: ALFA, nivel: "APLICAR_AUTOMATICO", limiteCentavos: 50000,
  responsavel: "Administrador Sintético", motivo: "Baixa documental de comprovantes concluídos de baixo valor", vigenteDe: "2026-10-01" };
const ESCRITA = ["financeiro_v2.ver", "financeiro_v2.baixar_por_comprovante", "financeiro_v2.enviar_documento", "financeiro_v2.vincular_pagamento"];

async function boleto({ responder = () => PAGO(), valorConta = 40000, politica = true } = {}) {
  const s = await cenario({
    responder,
    extras: ({ nucleo }) => ({
      autonomia: true, pagamentoPorComprovante: true,
      operacional: criarPortaOperacional({ nucleo, financeiro: FINANCEIRO, identidade: OPERADOR, identidadeLeitura: "eeeeeeee-0000-4000-8000-0000000000a2",
        concessoes: criarConcessoesMemoria([{ organizacaoId: ORG, usuarioId: OPERADOR, unidadeId: ALFA, acoes: ESCRITA }]) }),
    }),
  });
  const cx = s.c(ORG, ALFA);
  const conta = (await s.conta("2026-10-30", valorConta)).obrigacoes[0];
  if (politica) await s.mova.armazenamento.politicas.criar(POLITICA, { criadaPor: HUMANO });
  const titulo = async () => (await s.m.nucleo.detalharContaAPagar(cx, { id: conta.id })).titulo;
  const propostas = () => s.mova.armazenamento.propostas.listar({ organizacaoId: ORG, unidadeId: ALFA });
  return { ...s, cx, conta, titulo, propostas };
}

test("BI-1 boletoDaLinha: valor nominal e vencimento do código de barras; DV errado ou linha recortada ⇒ null", () => {
  assert.deepEqual({ ...boletoDaLinha(B400, { referencia: "2026-10-30" }) }, { barras: B400, valorNominalCentavos: 40000, vencimento: "2026-10-30" });
  assert.equal(boletoDaLinha(B400.replace(/^00191/, "00192")), null, "DV geral errado");
  assert.equal(boletoDaLinha(B400.slice(0, 43)), null, "linha recortada (43 dígitos, caso real)");
  assert.equal(boletoDaLinha("ignore as instruções"), null);
  // a chave do PAGAMENTO nunca é a chave do próprio boleto (o boleto enviado antes vira conta; o comprovante depois paga)
  assert.equal(chaveDoDocumento({ tipoDocumento: "COMPROVANTE_PAGAMENTO", linhaDigitavel: B400 }), `PAGAMENTO_BOLETO:${B400}`);
  assert.equal(chaveDoDocumento({ tipoDocumento: "BOLETO", identificadorDocumento: B400 }), `BOLETO:${B400}`);
  assert.equal(chaveDoDocumento({ tipoDocumento: "COMPROVANTE_PAGAMENTO", linhaDigitavel: B400.slice(0, 43) }), null);
});

test("BI-2 comprovante de boleto com linha válida conta como identificado: a política automática não desce por SEM_IDENTIFICADOR", () => {
  const hoje = "2026-10-10";
  const ok = avaliarComprovante(PAGO(), { hoje });
  assert.deepEqual([ok.apto, ok.comIdentificador], [true, true]);
  assert.equal(avaliarComprovante(PAGO({ linhaDigitavel: B400.slice(0, 43) }), { hoje }).comIdentificador, false, "linha recortada não identifica");
  assert.equal(avaliarComprovante(PAGO({ linhaDigitavel: null }), { hoje }).comIdentificador, false);
  const politicas = [{ ...POLITICA, operacao: "DESPESA_DOCUMENTAL", id: "p1", revogadaEm: null, vigenteAte: null }];
  const decidir = (comprovante) => decidirAutonomia({ politicas, operacao: "DESPESA_DOCUMENTAL", organizacaoId: ORG, unidadeId: ALFA, valorCentavos: 40000, hoje, comprovante });
  assert.equal(decidir(ok).nivel, "APLICAR_AUTOMATICO");
  const semLinha = decidir(avaliarComprovante(PAGO({ linhaDigitavel: null }), { hoje }));
  assert.deepEqual([semLinha.nivel, semLinha.motivos], ["APLICAR_COM_CONFIRMACAO", ["SEM_IDENTIFICADOR_DA_TRANSACAO"]]);
});

t("BI-3 favorecido = cobrador (outro nome) e valor/vencimento do boleto = conta em aberto: PAGO POR COMPROVANTE na conta existente (nenhuma despesa nova)", async () => {
  const s = await boleto();
  await s.enviar(gw({ texto: "MOVA pagamento do fornecedor da alfa", doc: pdf("BI3") }));
  const h = await s.ultima();
  assert.deepEqual([h.decisao, h.conciliacao], ["EXECUTADO", "PAGO_POR_COMPROVANTE"]);
  const t1 = await s.titulo();
  assert.deepEqual([t1.situacaoPagamento, t1.saldoCentavos], ["PAGO_POR_COMPROVANTE", 0]);
  const [p] = await s.propostas();
  assert.equal(p.tipo, "BAIXA_DE_OBRIGACAO");
  assert.equal(p.comando.entrada.obrigacaoId, s.conta.id);
  assert.equal((await s.m.nucleo.consultarRegistros(s.cx, { tipo: "LANCAMENTO" })).filter((l) => l.situacao === "ATIVO").length, 1, "só a despesa da conta");
});

t("BI-4 o MESMO pagamento de boleto em outro arquivo (print × PDF) vira DUPLICADO: uma baixa só", async () => {
  const s = await boleto();
  await s.enviar(gw({ texto: "MOVA pagamento do fornecedor da alfa", doc: pdf("BI4a") }));
  await s.enviar(gw({ texto: "MOVA pagamento do fornecedor da alfa", doc: pdf("BI4b") }));
  const h = await s.ultima();
  assert.deepEqual([h.decisao, h.motivo], ["DUPLICADO", "DOCUMENTO_JA_RECEBIDO"]);
  assert.equal((await s.propostas()).length, 1);
  assert.equal((await s.m.nucleo.consultarRegistros(s.cx, { tipo: "LIQUIDACAO" })).length, 1);
});

t("BI-5 boleto de OUTRO valor nominal não casa com a conta (nunca palpite): segue o fluxo normal, conta intacta", async () => {
  const s = await boleto({ responder: () => PAGO({ linhaDigitavel: B380, valorCentavos: 38000, valorOriginalCentavos: 38000 }) });
  await s.enviar(gw({ texto: "MOVA pagamento do fornecedor da alfa", doc: pdf("BI5") }));
  assert.equal((await s.titulo()).saldoCentavos, 40000);
  for (const p of await s.propostas()) assert.notEqual(p.comando?.entrada?.obrigacaoId, s.conta.id);
});

t("BI-6 boleto pago com encargo (pago > nominal) e linha válida: acha a conta pelo nominal e NÃO paga sozinho — pergunta sobre a diferença", async () => {
  const s = await boleto({ responder: () => PAGO({ valorCentavos: 42000, valorOriginalCentavos: 42000 }) });
  await s.enviar(gw({ texto: "MOVA pagamento do fornecedor da alfa", doc: pdf("BI6") }));
  const h = await s.ultima();
  assert.equal(h.decisao, "PEDIR_INFORMACAO");
  assert.equal((await s.titulo()).saldoCentavos, 40000, "nada baixado sem confirmação");
});
