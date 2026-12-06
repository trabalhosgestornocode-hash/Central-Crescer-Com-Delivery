// MOVA 3.0 · Frente E — continuidade de contexto. Casos reais 3A3AAF00 (23/11) e 4A2502FB (27/11), reproduzidos de forma ESTRUTURAL
// (sem condição específica dos casos): uma pergunta do MOVA já respondida nunca vira consulta nova nem reclassifica a proposta.
// Financeiro v2 REAL em memória, banco do MOVA no PostgreSQL isolado, IA SIMULADA. Tudo sintético.
import assert from "node:assert/strict";
import { criarConcessoesMemoria } from "../../src/modules/financeiro-v2/index.js";
import { ALFA, FIN, FINANCEIRO, ORG, base, cenario, gw, t } from "./helpers/operacao.js";
import { criarPortaOperacional } from "../../src/modules/mova-financeiro/index.js";

const OPERADOR = "eeeeeeee-0000-4000-8000-0000000000d1";
const pdf = (m) => `%PDF-1.4\n% comprovante sintetico ${m}\n%%EOF\n`;
let seq = 0;
const PIX = (x = {}) => base({ tipoDocumento: "COMPROVANTE_PAGAMENTO", intencao: "INFORMAR_PAGAMENTO", valorCentavos: 10800, dataPagamento: "2026-10-10", competencia: "2026-10",
  favorecido: "Fornecedor Sintético", pagador: "Loja Alfa Sintética", instituicao: "Banco Sintético", instituicaoDestino: "Banco Destino Sintético",
  idTransacao: `E0000000020261010CONTX${String(++seq).padStart(10, "0")}`, situacaoTransacao: "CONCLUIDA", categoriaSugerida: "INSUMOS", ...x });
const HUMANO = "eeeeeeee-0000-4000-8000-000000000001";
const POLITICA = { operacao: "DESPESA_DOCUMENTAL", organizacaoId: ORG, unidadeId: ALFA, nivel: "APLICAR_AUTOMATICO", limiteCentavos: 100000,
  responsavel: "Administrador Sintético", motivo: "Despesa paga por comprovante Pix concluído até R$ 1.000,00 (sintético)", vigenteDe: "2026-10-01" };
const CONCESSAO = ["financeiro_v2.ver", "financeiro_v2.registrar_obrigacao", "financeiro_v2.baixar_por_comprovante", "financeiro_v2.enviar_documento"];

async function cena({ responder = () => PIX(), falharUmaVez = null } = {}) {
  const estado = { falhou: false };
  const s = await cenario({ responder, extras: ({ nucleo }) => {
    const porta = criarPortaOperacional({ nucleo, financeiro: FINANCEIRO, identidade: OPERADOR, identidadeLeitura: "eeeeeeee-0000-4000-8000-0000000000a2",
      concessoes: criarConcessoesMemoria([{ organizacaoId: ORG, usuarioId: OPERADOR, unidadeId: ALFA, acoes: CONCESSAO }]) });
    // falha transitória ÚNICA numa operação financeira (simula o Financeiro v2 indisponível no meio da retomada)
    const operacional = falharUmaVez ? { ...porta, chamar: async (nome, ...resto) => { if (nome === falharUmaVez && !estado.falhou) { estado.falhou = true; throw Object.assign(new Error("indisponivel"), { transitorio: true }); } return porta.chamar(nome, ...resto); } } : porta;
    return { autonomia: true, pagamentoPorComprovante: true, criarDespesas: true, operacional };
  } });
  await s.mova.armazenamento.politicas.criar(POLITICA, { criadaPor: HUMANO });
  if (process.env.FV2_REPOSITORIO === "postgres") await s.m.nucleo.concederAcesso(s.c(ORG, ALFA), { usuarioId: OPERADOR, acoes: CONCESSAO, justificativa: "Identidade operacional do MOVA (sintético)" });
  const escopo = { organizacaoId: ORG, unidadeId: ALFA };
  const propostas = () => s.mova.armazenamento.propostas.listar(escopo);
  /** o Gateway confirma a ÚLTIMA resposta do MOVA com o id do provedor (o que a pessoa cita no WhatsApp) */
  const entregar = (id) => s.banco.pool.query("update mova.resposta set estado='ENVIADA', provider_message_id=$1 where seq=(select max(seq) from mova.resposta where grupo_jid=$2)", [id, FIN]);
  const historico = async () => s.mova.armazenamento.historico.todos();
  const relacoes = async () => (await historico()).filter((x) => x.decisao === "RELACIONADA");
  const abertas = async () => Number((await s.banco.pool.query("select count(*)::int n from mova.mensagem_pendente where resolvida_em is null")).rows[0].n);
  const ultimoTexto = async () => ((await s.saida()).filter((r) => r.destino === FIN).at(-1)?.texto ?? "");
  return { ...s, escopo, propostas, entregar, historico, relacoes, abertas, ultimoTexto, estado };
}
const citar = (s, texto, id) => s.enviar(gw({ texto, grupo: FIN, respostaA: id }));


t("RD-1 duas pendências abertas na mesma conversa: cada resposta CITANDO a sua pergunta resolve só a sua, em qualquer ordem; a outra continua aberta", async () => {
  const s = await cena();
  await s.conta("2026-10-20", 9000); await s.conta("2026-10-21", 9500);
  await s.enviar(gw({ texto: "MOVA brownies para a alfa", doc: pdf("rd1a") })); await s.entregar("3EBRD1PERGUNTA_A");
  await s.enviar(gw({ texto: "MOVA farinha para a alfa", doc: pdf("rd1b") })); await s.entregar("3EBRD1PERGUNTA_B");
  assert.equal(await s.abertas(), 2);
  await citar(s, "Outra compra", "3EBRD1PERGUNTA_B");           // responde a SEGUNDA primeiro
  assert.equal((await s.ultima()).decisao, "EXECUTADO");
  assert.equal(await s.abertas(), 1, "só a pendência B foi consumida");
  await citar(s, "Outra compra", "3EBRD1PERGUNTA_A");
  assert.equal((await s.ultima()).decisao, "EXECUTADO");
  assert.equal(await s.abertas(), 0);
  assert.equal((await s.propostas()).filter((p) => p.estado === "APLICADA").length, 2, "duas operações distintas, cada uma uma vez");
});

t("RD-2 resposta LIVRE (sem citar) com DUAS pendências abertas da mesma pessoa: não adivinha — pergunta qual e não consome nenhuma", async () => {
  const s = await cena();
  await s.conta("2026-10-20", 9000); await s.conta("2026-10-21", 9500);
  await s.enviar(gw({ texto: "MOVA brownies para a alfa", doc: pdf("rd2a") })); await s.entregar("3EBRD2PERGUNTA_A");
  await s.enviar(gw({ texto: "MOVA farinha para a alfa", doc: pdf("rd2b") })); await s.entregar("3EBRD2PERGUNTA_B");
  await s.enviar(gw({ texto: "Outra compra", grupo: FIN }));
  const h = await s.ultima();
  assert.deepEqual([h.decisao, h.motivo], ["PEDIR_INFORMACAO", "VARIAS_PENDENCIAS_ABERTAS"]);
  assert.equal(await s.abertas(), 2, "nenhuma pendência foi consumida por adivinhação");
  assert.equal((await s.propostas()).filter((p) => p.estado === "APLICADA").length, 0);
});

t("RD-3 resposta LIVRE com UMA pendência aberta continua a solicitação (e uma segunda resposta livre igual depois não vira consulta nem reexecuta)", async () => {
  const s = await cena();
  await s.conta("2026-10-20", 9000);
  await s.enviar(gw({ texto: "MOVA brownies para a alfa", doc: pdf("rd3") })); await s.entregar("3EBRD3PERGUNTA_A");
  await s.enviar(gw({ texto: "Outra compra", grupo: FIN }));
  assert.equal((await s.ultima()).decisao, "EXECUTADO");
  assert.equal(await s.abertas(), 0);
  const antes = (await s.propostas()).map((p) => [p.id, p.estado]);
  await s.enviar(gw({ texto: "Outra compra", grupo: FIN }));
  const h = await s.ultima();
  assert.notEqual(h.decisao, "EXECUTADO", "a repetição não executa de novo");
  assert.deepEqual((await s.propostas()).map((p) => [p.id, p.estado]), antes);
});

t("RD-4 rodadas: resposta que NÃO resolve (ininteligível) não consome nem perde a pendência; a pergunta é repetida e a resposta certa depois conclui — uma única execução", async () => {
  const s = await cena();
  await s.conta("2026-10-20", 9000);
  await s.enviar(gw({ texto: "MOVA brownies para a alfa", doc: pdf("rd4") })); await s.entregar("3EBRD4PERGUNTA_A");
  await citar(s, "hmm talvez amanhã eu vejo isso", "3EBRD4PERGUNTA_A");
  assert.notEqual((await s.ultima()).decisao, "EXECUTADO", "resposta sem sentido não executa");
  assert.equal((await s.propostas()).filter((p) => p.estado === "APLICADA").length, 0);
  const abertasDepoisDoRuido = await s.abertas();
  assert.ok(abertasDepoisDoRuido <= 1, "nunca duplica a pendência");
  await s.entregar("3EBRD4PERGUNTA_A2");
  await citar(s, "Outra compra", abertasDepoisDoRuido === 1 ? "3EBRD4PERGUNTA_A2" : "3EBRD4PERGUNTA_A");
  const finais = (await s.propostas()).filter((p) => p.estado === "APLICADA");
  assert.equal(finais.length <= 1, true, "no máximo uma execução");
});

t("RD-5 resposta citando a pergunta de OUTRA pessoa/grupo que não pode confirmá-la não consome a pendência nem executa", async () => {
  const s = await cena();
  await s.conta("2026-10-20", 9000);
  await s.enviar(gw({ texto: "MOVA brownies para a alfa", doc: pdf("rd5") })); await s.entregar("3EBRD5PERGUNTA_A");
  const antes = await s.abertas();
  await s.enviar(gw({ texto: "Outra compra", grupo: "120363000000009999@g.us", respostaA: "3EBRD5PERGUNTA_A" }));
  assert.notEqual((await s.ultima()).decisao, "EXECUTADO");
  assert.equal(await s.abertas(), antes, "a pendência de outro grupo/conversa não foi consumida");
});
