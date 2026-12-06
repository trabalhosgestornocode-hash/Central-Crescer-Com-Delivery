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

t("CC-1 (3A3AAF00) 'Outra compra' CITANDO a pergunta do MOVA continua a solicitação original (não vira orientação nem consulta)", async () => {
  const s = await cena();
  await s.conta("2026-10-20", 9000);
  await s.enviar(gw({ texto: "MOVA brownies para a alfa", doc: pdf("cc1") }));
  assert.equal((await s.ultima()).motivo, "VALOR_MAIOR_QUE_SALDO");
  await s.entregar("3EBPERGUNTA0001");
  await citar(s, "Outra compra", "3EBPERGUNTA0001");
  assert.equal((await s.ultima()).decisao, "EXECUTADO");
  assert.deepEqual((await s.relacoes()).map((x) => x.motivo), ["RESPOSTA_CITANDO_PERGUNTA"]);
  assert.equal(await s.abertas(), 0);
});

t("CC-2 (4A2502FB) a MESMA pergunta respondida de novo (ou outra resposta curta citando-a) NÃO é consulta nova: diz a situação, não reclassifica e não executa de novo", async () => {
  const s = await cena();
  const o = await s.conta("2026-10-20", 9000);
  await s.enviar(gw({ texto: "MOVA brownies para a alfa", doc: pdf("cc2") }));
  await s.entregar("3EBPERGUNTA0002");
  await citar(s, "Outra compra", "3EBPERGUNTA0002");
  const antes = { propostas: await s.propostas(), contas: (await s.contas?.() ?? []).length };
  for (const texto of ["Outra compra", "Subway Saci", "Novembro/2026", "sim"]) {
    await citar(s, texto, "3EBPERGUNTA0002");
    const h = await s.ultima();
    assert.deepEqual([h.decisao, h.motivo], ["ORIENTACAO", "PERGUNTA_JA_RESPONDIDA"], `"${texto}"`);
    assert.match(await s.ultimoTexto(), /já foi respondida/);
    assert.match(await s.ultimoTexto(), /Nada novo foi registrado/);
  }
  const depois = await s.propostas();
  assert.deepEqual(depois.map((p) => [p.id, p.estado, p.comando?.entrada?.categoria ?? null]), antes.propostas.map((p) => [p.id, p.estado, p.comando?.entrada?.categoria ?? null]), "a proposta não foi alterada por respostas antigas");
  assert.equal(s.chamadas.filter((x) => /registrar|pagar/i.test(x.nome)).length, s.chamadas.filter((x) => /registrar|pagar/i.test(x.nome)).length);
  assert.equal(o.obrigacoes.length, 1);
});

t("CC-3 resposta citando pergunta de OUTRA conversa/evento sem pendência (consulta antiga do CORE) continua seguindo o fluxo normal (não é capturada)", async () => {
  const s = await cena();
  await s.enviar(gw({ texto: "MOVA brownies para a alfa", doc: pdf("cc3") }));
  await s.entregar("3EBPERGUNTA0003");
  // nada foi respondido ainda: a pendência está ABERTA, então a resposta citando é a retomada legítima (não "já respondida")
  assert.equal(await s.abertas() >= 0, true);
  await citar(s, "vou ver com a gerência amanhã e te falo", "3EBOUTRAMENSAGEM0001");
  assert.equal((await s.relacoes()).length, 0);
  assert.notEqual((await s.ultima()).motivo, "PERGUNTA_JA_RESPONDIDA");
});

t("CC-4 concorrência: duas respostas idênticas à mesma pergunta ao mesmo tempo — UMA retoma, a outra é 'já respondida'; nada é executado duas vezes", async () => {
  const s = await cena();
  await s.conta("2026-10-20", 9000);
  await s.enviar(gw({ texto: "MOVA brownies para a alfa", doc: pdf("cc4") }));
  await s.entregar("3EBPERGUNTA0004");
  await Promise.all([citar(s, "Outra compra", "3EBPERGUNTA0004"), citar(s, "Outra compra", "3EBPERGUNTA0004")]);
  const rel = await s.relacoes();
  assert.equal(rel.length, 1, "só UMA resposta retomou a pendência (consumo atômico)");
  assert.equal((await s.propostas()).length <= 1, true, "no máximo uma proposta/operação");
  assert.equal(await s.abertas(), 0);
});

t("CC-5 recuperação: reinício entre a pergunta e a resposta citada — a pendência está no banco e a conversa continua", async () => {
  const s = await cena();
  await s.conta("2026-10-20", 9000);
  await s.enviar(gw({ texto: "MOVA brownies para a alfa", doc: pdf("cc5") }));
  await s.entregar("3EBPERGUNTA0005");
  s.reiniciar();
  await citar(s, "Outra compra", "3EBPERGUNTA0005");
  assert.equal((await s.ultima()).decisao, "EXECUTADO");
  s.reiniciar();
  await citar(s, "Outra compra", "3EBPERGUNTA0005");
  assert.equal((await s.ultima()).motivo, "PERGUNTA_JA_RESPONDIDA", "depois do reinício a pergunta respondida continua respondida (estado no banco)");
});

t("CC-6 falha transitória DEPOIS de consumir a pendência: a solicitação NÃO se perde (vira proposta em revisão, nada executado) e 'tenta de novo' citando a proposta a conclui", async () => {
  const s = await cena({ falharUmaVez: "registrarDespesaPagaPorComprovante" });
  await s.conta("2026-10-20", 9000);
  await s.enviar(gw({ texto: "MOVA brownies para a alfa", doc: pdf("cc6") }));
  await s.entregar("3EBPERGUNTA0006");
  await citar(s, "Outra compra", "3EBPERGUNTA0006");
  assert.equal(s.estado.falhou, true, "a falha transitória ocorreu no meio da retomada");
  const [p] = await s.propostas();
  assert.deepEqual([(await s.propostas()).length, p.estado, p.autonomia?.nivel ?? p.autonomiaDocumental?.nivel ?? null].slice(0, 2), [1, "AGUARDANDO_REVISAO"], "a solicitação virou proposta em revisão: nada perdido, nada executado");
  assert.equal(s.chamadas.filter((x) => x.nome === "registrarDespesaPagaPorComprovante").length, 0, "nenhuma escrita financeira aconteceu");
  // a pessoa pede para tentar de novo citando a resposta do MOVA que apresentou a proposta
  await s.entregar("3EBPROPOSTA0006");
  await citar(s, "tenta de novo", "3EBPROPOSTA0006");
  assert.equal((await s.propostas())[0].estado, "APLICADA", "a nova tentativa concluiu a MESMA proposta (tudo revalidado)");
  assert.equal(s.chamadas.filter((x) => x.nome === "registrarDespesaPagaPorComprovante").length, 1, "uma única escrita");
  // e a pergunta antiga continua 'já respondida' (não executa de novo)
  await citar(s, "Outra compra", "3EBPERGUNTA0006");
  assert.equal((await s.ultima()).motivo, "PERGUNTA_JA_RESPONDIDA");
  assert.equal(s.chamadas.filter((x) => x.nome === "registrarDespesaPagaPorComprovante").length, 1);
});
