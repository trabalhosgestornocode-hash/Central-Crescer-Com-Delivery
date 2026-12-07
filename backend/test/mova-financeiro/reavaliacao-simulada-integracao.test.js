// MOVA 3.0 · Frente B — a simulação da reavaliação NÃO escreve nada (propostas, operações, auditoria, contas). Dados sintéticos; IA simulada.
import assert from "node:assert/strict";
import { FINANCEIRO, ALFA, ORG, base, cenario, gw, t } from "./helpers/operacao.js";

const B400 = "00191161500000400000000000000000000000000123";
const pdf = (m) => `%PDF-1.4\n% comprovante sintetico ${m}\n%%EOF\n`;
const PAGO = () => base({ tipoDocumento: "COMPROVANTE_PAGAMENTO", intencao: "INFORMAR_PAGAMENTO", valorCentavos: 40000, dataPagamento: "2026-10-10", favorecido: "Cobradora Sintética Ltda",
  pagador: "Loja Alfa Sintética", instituicao: "CONTA DIGITAL SINTETICA IP", idTransacao: null, situacaoTransacao: "CONCLUIDA", categoriaSugerida: "INSUMOS", linhaDigitavel: B400, valorOriginalCentavos: 40000 });

t("RVI-1 simularReavaliacao devolve veredito por proposta pendente e não altera propostas, operações nem auditoria; repetir dá o mesmo resultado", async () => {
  const s = await cenario({ responder: () => PAGO(), extras: () => ({ autonomia: true }) });
  await s.enviar(gw({ texto: "MOVA pagamento do fornecedor da alfa", doc: pdf("RVI1") }));
  const escopo = { organizacaoId: ORG, unidadeId: ALFA };
  const arm = s.mova.armazenamento;
  const foto = async () => JSON.stringify({ p: await arm.propostas.listar(escopo), o: await arm.operacoes.listar(escopo), a: (await arm.auditoria.listar()).length });
  const antes = await foto();
  const r1 = await s.mova.execucao.simularReavaliacao(escopo);
  const r2 = await s.mova.execucao.simularReavaliacao(escopo);
  assert.equal(await foto(), antes, "nada foi escrito");
  assert.equal(r1.simulacao, true);
  assert.equal(r1.resumo.executariam, 0);
  assert.equal(r1.resultados.length >= 1, true, "há ao menos uma proposta pendente avaliada");
  assert.equal(r1.resultados.every((r) => r.simulacao === true && r.executaria === false), true);
  assert.deepEqual(r1.resultados.map((r) => [r.propostaId, r.situacao]), r2.resultados.map((r) => [r.propostaId, r.situacao]), "determinística");
});
