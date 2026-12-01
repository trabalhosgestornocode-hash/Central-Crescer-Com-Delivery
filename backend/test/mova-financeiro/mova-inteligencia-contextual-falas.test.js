// MOVA — FALAS CONTEXTUAIS no MOTOR (01/12/2026): falas curtas sobre a proposta de despesa em revisão da conversa. Financeiro v2 REAL em
// memória, banco do MOVA no PostgreSQL isolado, IA SIMULADA, Gateway simulado. Tudo sintético.
import assert from "node:assert/strict";
import { ALFA, FIN, ORG, base, cenario, gw, t } from "./helpers/operacao.js";

const propostas = (s) => s.mova.armazenamento.propostas.listar({ organizacaoId: ORG, unidadeId: ALFA });
const pdf = (marca) => `%PDF-1.4\n% comprovante sintetico ${marca}\n%%EOF\n`;
let seq = 0;
const PIX = (x = {}) => base({ tipoDocumento: "COMPROVANTE_PAGAMENTO", intencao: "INFORMAR_PAGAMENTO", valorCentavos: 12000, dataPagamento: "2026-10-10", competencia: "2026-10",
  favorecido: "Gelo Sintético", pagador: "Loja Alfa Sintética", instituicao: "Banco Sintético", instituicaoDestino: "Banco Destino Sintético",
  idTransacao: `E0000000020261010FALA${String(++seq).padStart(10, "0")}`, situacaoTransacao: "CONCLUIDA", categoriaSugerida: null, ...x });
const ehDocumento = (req) => /"type":"(document|image)"/.test(JSON.stringify(req.messages ?? []));

async function comPropostaEmRevisao(extra = {}) {
  const s = await cenario({ responder: (req) => (ehDocumento(req) ? PIX(extra) : base({ intencao: "OUTRA" })) });
  await s.enviar(gw({ texto: "Mova, compra de gelo, alfa", doc: pdf(`F${++seq}`) }));
  const abertas = (await propostas(s)).filter((p) => p.estado === "AGUARDANDO_REVISAO");
  return { s, h: await s.ultima(), abertas };
}
const resposta = async (s) => (await s.saida()).map((r) => r.texto).at(-1) ?? ""; // a última mensagem do MOVA (grupo ou privado)

t("FA-1 com UMA proposta em revisão, as falas curtas (sem citação) se referem a ELA, dizem o que não foi feito e nada é lançado", async () => {
  const { s, h, abertas } = await comPropostaEmRevisao();
  assert.ok(abertas.length >= 1, `precisa haver proposta em revisão: ${JSON.stringify(h)}`);
  const id = String(abertas[0].id).slice(0, 8);
  const chamadasDeIa = s.cliente.pedidos.length;
  for (const [frase, motivo, rx] of [
    ["Esse valor está errado", "FALA_VALOR_ERRADO", /Não altero o valor/], ["Já foi pago", "FALA_JA_PAGO", /preciso do comprovante/], ["Pode cancelar essa proposta", "FALA_CANCELAR_PROPOSTA", /Centro Financeiro/],
    ["Peça para ele corrigir a nota", "FALA_CORRIGIR_NOTA_COM_EMISSOR", /não entro em contato com fornecedores/], ["O pagamento foi parcial", "FALA_PAGAMENTO_PARCIAL", /baixo só o valor pago/],
    ["É referente ao mês de novembro", "FALA_INFORMAR_COMPETENCIA", /Não troco a competência/], ["É da Beta", "FALA_INFORMAR_EMPRESA", /Não troco a empresa/],
  ]) {
    await s.enviar(gw({ texto: `Mova, ${frase}` }));
    const u = await s.ultima();
    assert.deepEqual([u.decisao, u.motivo], ["ORIENTACAO", motivo], `${frase}: ${JSON.stringify(u)}`);
    const msg = await resposta(s);
    assert.match(msg, rx, frase);
    assert.match(msg, new RegExp(id), `${frase}: identifica a proposta`);
  }
  assert.equal((await s.m.nucleo.consultarRegistros(s.c(ORG, ALFA), { tipo: "OBRIGACAO" })).length, 0, "nada lançado no Financeiro");
  assert.equal(s.cliente.pedidos.length, chamadasDeIa, "regras determinísticas: nenhuma chamada de IA por fala");
  assert.deepEqual((await propostas(s)).filter((p) => p.estado === "AGUARDANDO_REVISAO").map((p) => p.id), abertas.map((p) => p.id), "as propostas seguem intactas");
});

t("FA-2 'Confirmo o lançamento e baixa' sobre proposta que só o Centro Financeiro aprova: diz QUAL é e que exige aprovação; nunca 'não há proposta'; nada executado", async () => {
  const { s, abertas } = await comPropostaEmRevisao({ incertezas: ["valor a confirmar"] });
  assert.ok(abertas.length >= 1);
  await s.enviar(gw({ texto: "Mova, Confirmo o lançamento e baixa" }));
  const u = await s.ultima();
  assert.notEqual(u.motivo, "CONFIRMACAO_SEM_OPERACAO_PENDENTE");
  const msg = await resposta(s);
  assert.doesNotMatch(msg, /nenhuma proposta/i);
  assert.match(msg, new RegExp(String(abertas[0].id).slice(0, 8)));
  assert.equal((await s.m.nucleo.consultarRegistros(s.c(ORG, ALFA), { tipo: "OBRIGACAO" })).length, 0, "nada lançado");
});

t("FA-3 empresa NÃO habilitada ou de outra conversa dita como fala ('É da Xis') não troca a proposta: segue o fluxo normal", async () => {
  const { s, abertas } = await comPropostaEmRevisao();
  await s.enviar(gw({ texto: "Mova, É da Xis" }));
  const u = await s.ultima();
  assert.notEqual(u.motivo, "FALA_INFORMAR_EMPRESA", "Xis não é desta conversa");
  assert.deepEqual((await propostas(s)).filter((p) => p.estado === "AGUARDANDO_REVISAO").map((p) => p.id), abertas.map((p) => p.id));
});
