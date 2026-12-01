// Frente A (01/12) — PREVENÇÃO DE DUPLICIDADE no fluxo real do MOVA (Financeiro v2 real, banco do MOVA no PostgreSQL isolado, IA simulada).
// Caso real: Subway Saci 30/11 — DESPESA_PAGA duplicadas (R$ 278,58 e R$ 112,45) com obrigações originais JÁ PAGAS (mesmo valor,
// favorecido, vencimento e competência). Tudo sintético.
import assert from "node:assert/strict";
import { criarConcessoesMemoria } from "../../src/modules/financeiro-v2/index.js";
import { ALFA, FINANCEIRO, ORG, base, cenario, gw, t } from "./helpers/operacao.js";
import { criarPortaOperacional } from "../../src/modules/mova-financeiro/index.js";
import { TODAS, ctx } from "../financeiro-v2/helpers/cenario.js";

const OPERADOR = "eeeeeeee-0000-4000-8000-0000000000c3";
const HUMANO = "eeeeeeee-0000-4000-8000-000000000001";
const VANESSA = "Vanessa Sintética";
const TEXTO = "MOVA comprei brownies e já paguei, alfa";
const pdf = (marca) => `%PDF-1.4\n% comprovante sintetico ${marca}\n%%EOF\n`;
let seq = 0;
const PIX = (x = {}) => base({ tipoDocumento: "COMPROVANTE_PAGAMENTO", intencao: "INFORMAR_PAGAMENTO", valorCentavos: 27858, dataPagamento: "2026-10-10", competencia: "2026-10",
  favorecido: VANESSA, pagador: "Loja Alfa Sintética", instituicao: "Banco Sintético", instituicaoDestino: "Banco Destino Sintético", finalidadePagamento: "COMPRA_NOVA", descricaoCompra: "Compra de brownies",
  idTransacao: `E0000000020261010DUPL${String(++seq).padStart(10, "0")}`, situacaoTransacao: "CONCLUIDA", categoriaSugerida: null, ...x });
const POLITICA = { operacao: "DESPESA_DOCUMENTAL", organizacaoId: ORG, unidadeId: ALFA, nivel: "APLICAR_AUTOMATICO", limiteCentavos: 100000,
  responsavel: "Administrador Sintético", motivo: "Despesa paga por comprovante Pix concluído até R$ 1.000,00 (sintético)", vigenteDe: "2026-10-01" };
const CONCESSAO = ["financeiro_v2.ver", "financeiro_v2.registrar_obrigacao", "financeiro_v2.baixar_por_comprovante", "financeiro_v2.enviar_documento"];

/** `conta`: obrigação da Vanessa criada ANTES (o "original"); `pagaManual` ⇒ já baixada à mão no Financeiro. */
async function montar({ leitura = PIX(), conta = null, pagaManual = false, politica = true }) {
  const s = await cenario({
    responder: (req) => (/"type":"(document|image)"/.test(JSON.stringify(req.messages ?? [])) ? leitura : base({ intencao: "OUTRA" })),
    extras: ({ nucleo }) => ({ autonomia: true, pagamentoPorComprovante: true, criarDespesas: true,
      operacional: criarPortaOperacional({ nucleo, financeiro: FINANCEIRO, identidade: OPERADOR, identidadeLeitura: "eeeeeeee-0000-4000-8000-0000000000a2",
        concessoes: criarConcessoesMemoria([{ organizacaoId: ORG, usuarioId: OPERADOR, unidadeId: ALFA, acoes: CONCESSAO }]) }) }),
  });
  if (process.env.FV2_REPOSITORIO === "postgres") await s.m.nucleo.concederAcesso(s.c(ORG, ALFA), { usuarioId: OPERADOR, acoes: CONCESSAO, justificativa: "Identidade operacional do MOVA (sintético)." });
  if (politica) await s.mova.armazenamento.politicas.criar(POLITICA, { criadaPor: HUMANO });
  const cx = s.c(ORG, ALFA);
  const banco = await s.m.nucleo.configurarContaFinanceira(cx, { tipo: "BANCARIA", nome: "Banco Sintético", instituicao: "Banco Teste" });
  let original = null;
  if (conta) {
    const f = await s.m.nucleo.registrarContraparte(cx, { tipo: "FORNECEDOR", nome: VANESSA });
    original = (await s.m.nucleo.registrarObrigacao(cx, { contraparteId: f.id, valorOriginalCentavos: conta.valor ?? 27858, categoria: "INSUMOS", descricao: "Conta da Vanessa", competencia: conta.competencia ?? "2026-10", dataEmissao: "2026-10-01", vencimento: conta.vencimento ?? "2026-10-10" })).obrigacoes[0];
    if (pagaManual) await s.m.nucleo.pagarContaAPagar(cx, { obrigacaoId: original.id, contaId: banco.id, dataEfetiva: "2026-10-10", valorCentavos: conta.valor ?? 27858 });
  }
  const registros = (tipo) => s.m.nucleo.consultarRegistros(cx, { tipo });
  return { ...s, cx, banco, original, contas: () => registros("OBRIGACAO"), liquidacoes: () => registros("LIQUIDACAO"),
    propostas: () => s.mova.armazenamento.propostas.listar({ organizacaoId: ORG, unidadeId: ALFA }) };
}

t("DUP-1 comprovante de conta JÁ PAGA (original baixado à mão: mesmo valor, favorecido, vencimento e competência): nada novo", async () => {
  const s = await montar({ conta: {}, pagaManual: true });
  const antes = (await s.liquidacoes()).length;
  await s.enviar(gw({ texto: TEXTO, doc: pdf("DUP1") }));
  assert.deepEqual([(await s.ultima()).decisao, (await s.ultima()).motivo], ["DUPLICADO", "DUPLICIDADE_OBRIGACAO_JA_PAGA"]);
  assert.equal((await s.contas()).length, 1, "nenhuma segunda obrigação");
  assert.equal((await s.liquidacoes()).length, antes, "nenhuma segunda baixa");
  assert.equal((await s.propostas()).length, 0, "nenhuma proposta");
});

t("DUP-2 mesmo valor e favorecido, mas OUTRA competência: despesa distinta — a consulta de duplicidade não a bloqueia", async () => {
  const s = await montar({ leitura: PIX({ competencia: "2026-09" }), conta: {}, pagaManual: true });
  await s.enviar(gw({ texto: TEXTO, doc: pdf("DUP2") }));
  assert.notEqual((await s.ultima()).motivo, "DUPLICIDADE_OBRIGACAO_JA_PAGA");
  assert.notEqual((await s.ultima()).decisao, "DUPLICADO");
});

t("DUP-3 valor igual de OUTRO favorecido não prova duplicidade (valor isolado nunca prova identidade)", async () => {
  const s = await montar({ leitura: PIX({ favorecido: "Outro Fornecedor Sintético" }), conta: {}, pagaManual: true });
  await s.enviar(gw({ texto: TEXTO, doc: pdf("DUP3") }));
  assert.notEqual((await s.ultima()).motivo, "DUPLICIDADE_OBRIGACAO_JA_PAGA");
});

t("DUP-4 documento repetido: o mesmo arquivo em outra mensagem não gera 2ª proposta", async () => {
  const s = await montar({});
  await s.enviar(gw({ texto: TEXTO, doc: pdf("DUP4") }));
  const n = (await s.propostas()).length;
  await s.enviar(gw({ texto: TEXTO, doc: pdf("DUP4") }));
  assert.equal((await s.ultima()).decisao, "DUPLICADO");
  assert.equal((await s.propostas()).length, n);
});

t("DUP-5 boleto seguido de comprovante: o comprovante tem a conta do boleto como alvo, nunca cria despesa nova ao lado dela", async () => {
  const s = await montar({ leitura: PIX({ finalidadePagamento: null, descricaoCompra: null }), conta: {} });
  await s.enviar(gw({ texto: "MOVA comprovante da Vanessa, alfa", doc: pdf("DUP5") }));
  assert.equal((await s.contas()).length, 1, "nenhuma conta nova ao lado do boleto");
});

t("DUP-6 aprovar proposta ANTIGA depois de baixa manual: proposta vira obsoleta (JA_RESOLVIDA), nada é escrito", async () => {
  const s = await montar({ leitura: PIX({ idTransacao: null, finalidadePagamento: null, descricaoCompra: null }), conta: {}, politica: false });
  await s.enviar(gw({ texto: "MOVA comprovante da Vanessa, alfa", doc: pdf("DUP6") }));
  const [p] = await s.propostas();
  assert.equal(p.estado, "AGUARDANDO_REVISAO");
  assert.equal(p.tipo, "BAIXA_DE_OBRIGACAO");
  // a pessoa baixa a conta à mão no Financeiro, antes de aprovar a proposta
  await s.m.nucleo.pagarContaAPagar(s.cx, { obrigacaoId: s.original.id, contaId: s.banco.id, dataEfetiva: "2026-10-10", valorCentavos: 27858 });
  const antes = (await s.liquidacoes()).length;
  await assert.rejects(s.mova.aprovador.aplicar(ctx(ORG, ALFA, TODAS, HUMANO), { propostaId: p.id }), { codigo: "PROPOSTA_JA_RESOLVIDA" });
  const depois = (await s.propostas()).find((x) => x.id === p.id);
  assert.equal(depois.estado, "REJEITADA");
  assert.deepEqual([depois.resultado?.obsoleta, depois.resultado?.motivo], [true, "JA_RESOLVIDA"]);
  assert.equal((await s.liquidacoes()).length, antes, "nenhuma segunda baixa");
  assert.equal((await s.contas()).length, 1);
});
