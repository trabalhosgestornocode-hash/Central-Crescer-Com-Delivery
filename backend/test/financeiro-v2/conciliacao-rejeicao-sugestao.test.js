// 10/12/2026 — rejeição PERSISTENTE de sugestão da Central 2.0: grava na proposta da linha (com histórico), não volta nas mesmas condições,
// pode ser desfeita, volta com o motivo se algo relevante mudar, é idempotente, isolada por unidade e exige permissão. 100% SINTÉTICO.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";
import { CONSULTAS } from "../../src/modules/fv2-integracao/consultas.js";
import { assinaturaDaSugestao, porqueVoltou, sugerirRespeitandoRejeicoes } from "../../src/modules/financeiro-v2/aplicacao/conciliacaoBancaria.js";
import { alvoDaLinha, TIPO_CANDIDATO } from "../../src/modules/financeiro-v2/dominio/correspondenciaInteligente.js";
import { ORG_A, ORG_B, UNI_A, UNI_B, ctx, montarComCadastros, saida, rejeita } from "./helpers/cenario.js";
import { PERIODO_SETEMBRO, unicredExtrato } from "./helpers/arquivos.js";
process.env.FV2_CONCILIACAO_INTELIGENTE = "1"; process.env.FV2_CONCILIACAO_INTELIGENTE_USUARIOS = "*"; process.env.FV2_CONCILIACAO_ESCRITAS = "1"; // recurso ligado só neste teste (padrão: desligado)
import { CODIGO } from "../../src/modules/financeiro-v2/dominio/erros.js";

const PER = { inicio: "2026-09-01", fim: "2026-09-30" };
const ACEITE = { aceitarPendencias: true, justificativa: "Pendências sintéticas aceitas no teste." };

async function cenario() {
  const m = await montarComCadastros();
  const { nucleo: n, c, banco } = m;
  const mov = (await n.registrarMovimentacao(c, saida(banco.id, 5000, { dataEfetiva: "2026-09-18", descricao: "Pagamento atacado" }))).movimentacao;
  const r = await n.receberArquivoParaImportacao(c, { fonte: "UNICRED", tipoRelatorio: "UNICRED_EXTRATO", tipoMime: "text/csv", ...PERIODO_SETEMBRO,
    conteudo: unicredExtrato({ saldoInicial: 100000, lancamentos: [{ data: "18/09/2026", historico: "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / ATACADO SINTETICO )", valor: -5000 }] }) });
  const imp = (await n.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, ...(r.previa.totalDivergencias ? ACEITE : {}) })).importacao;
  await n.gerarPropostas(c, { importacaoId: imp.id, contaBancariaId: banco.id });
  const linhas = async () => (await n.consultarConciliacaoBancaria(c, { contaId: banco.id, ...PER })).linhas;
  return { ...m, mov, linhas, propostaId: (await linhas())[0].propostaId };
}

test("CBI-REJ rejeitar: some das sugestões nas mesmas condições, registra quem/quando/motivo/evidências/versão, é idempotente e não apaga histórico", async () => {
  const { nucleo: n, c, mov, linhas, propostaId } = await cenario();
  assert.equal((await linhas())[0].candidatos.length, 1);
  const antes = await n.detalharLinhaDoExtrato(c, { propostaId });
  assert.ok(antes.inteligencia.pagamentos.sugestoes.some((x) => x.id === mov.id));
  const r1 = await n.rejeitarSugestaoDaLinha(c, { propostaId, candidatoId: mov.id, candidatoTipo: "PAGAMENTO", motivo: "Não é este pagamento." });
  assert.equal(r1.repetida, false);
  assert.equal(r1.rejeicao.por, c.usuarioId);
  assert.equal(r1.rejeicao.motivo, "Não é este pagamento.");
  assert.ok(r1.rejeicao.assinatura.evidencias.length > 0 && "versao" in r1.rejeicao.assinatura);
  assert.equal(r1.rejeicao.unidadeId, c.unidadeId);
  const depois = await n.detalharLinhaDoExtrato(c, { propostaId });
  assert.ok(!(depois.inteligencia.pagamentos?.sugestoes ?? []).some((x) => x.id === mov.id), "não volta como sugestão");
  assert.notEqual(depois.inteligencia.pagamentos?.principalId, mov.id);
  assert.equal(depois.inteligencia.pagamentos.rejeitadasOcultas.length, 1);
  assert.equal(depois.inteligencia.rejeicoes.ativas.length, 1);
  const l = (await linhas())[0];
  assert.equal(l.candidatos.length, 0, "a lista também não o oferece");
  assert.equal(l.situacao, "PENDENTE_REGISTRO");
  const r2 = await n.rejeitarSugestaoDaLinha(c, { propostaId, candidatoId: mov.id, candidatoTipo: "PAGAMENTO" });
  assert.equal(r2.repetida, true);
  assert.equal((await n.consultarSugestoesRejeitadas(c, { propostaId })).ativas.length, 1, "idempotente: nenhuma rejeição duplicada");
});

test("CBI-REJ-2 desfazer: a rejeição vai ao histórico (nada apagado), a sugestão volta e a rejeição pode ser refeita", async () => {
  const { nucleo: n, c, mov, linhas, propostaId } = await cenario();
  const { rejeicao } = await n.rejeitarSugestaoDaLinha(c, { propostaId, candidatoId: mov.id, candidatoTipo: "PAGAMENTO" });
  const d = await n.desfazerRejeicaoDeSugestao(c, { propostaId, rejeicaoId: rejeicao.id, justificativa: "Era este mesmo." });
  assert.equal(d.rejeicao.desfeita.por, c.usuarioId);
  assert.equal((await n.desfazerRejeicaoDeSugestao(c, { propostaId, rejeicaoId: rejeicao.id })).repetida, true);
  const q = await n.consultarSugestoesRejeitadas(c, { propostaId });
  assert.equal(q.ativas.length, 0); assert.equal(q.historico.length, 1);
  assert.equal((await linhas())[0].candidatos.length, 1, "a sugestão volta");
  const de = await n.detalharLinhaDoExtrato(c, { propostaId });
  assert.ok(de.inteligencia.pagamentos.sugestoes.some((x) => x.id === mov.id));
  await n.rejeitarSugestaoDaLinha(c, { propostaId, candidatoId: mov.id, candidatoTipo: "PAGAMENTO" });
  const q2 = await n.consultarSugestoesRejeitadas(c, { propostaId });
  assert.equal(q2.ativas.length, 1); assert.equal(q2.historico.length, 1, "o histórico da rejeição desfeita continua");
  await rejeita(n.desfazerRejeicaoDeSugestao(c, { propostaId, rejeicaoId: "00000000-0000-4000-8000-000000000000" }), CODIGO.NAO_ENCONTRADO);
});

test("CBI-REJ-3 só rejeita candidato que é sugestão atual; isolamento por unidade; permissão de conciliar; rotas HTTP", async () => {
  const { nucleo: n, c, mov, propostaId } = await cenario();
  await rejeita(n.rejeitarSugestaoDaLinha(c, { propostaId, candidatoId: "00000000-0000-4000-8000-000000000001", candidatoTipo: "OBRIGACAO" }), CODIGO.OPERACAO_INVALIDA);
  await assert.rejects(n.rejeitarSugestaoDaLinha(ctx(ORG_B, UNI_B), { propostaId, candidatoId: mov.id, candidatoTipo: "PAGAMENTO" }));
  await assert.rejects(n.rejeitarSugestaoDaLinha(ctx(ORG_A, UNI_A, ["financeiro_v2.ver"]), { propostaId, candidatoId: mov.id, candidatoTipo: "PAGAMENTO" }));
  const r = await ESCRITAS["/conciliacao-bancaria/rejeitar-sugestao"].fazer(n, c, { proposta: propostaId, candidato: mov.id, candidatoTipo: "PAGAMENTO", motivo: "Pela rota." });
  assert.equal(r.rejeicao.motivo, "Pela rota.");
  const lista = await CONSULTAS["/conciliacao-bancaria/rejeicoes"](n, c, { id: propostaId });
  assert.equal(lista.ativas.length, 1);
  await assert.rejects(CONSULTAS["/conciliacao-bancaria/rejeicoes"](n, ctx(ORG_B, UNI_B), { id: propostaId }));
  const d = await ESCRITAS["/conciliacao-bancaria/desfazer-rejeicao"].fazer(n, c, { proposta: propostaId, rejeicao: r.rejeicao.id });
  assert.ok(d.rejeicao.desfeita);
});

test("CBI-REJ-4 reapresentação transparente: mudou versão, saldo ou evidência → volta dizendo por quê; mesmas condições → fica oculto (puro)", () => {
  const alvo = alvoDaLinha({ propostaId: "L", sentido: "SAIDA", valorCentavos: 5000, data: "2026-09-18", historico: "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / ATACADO SINTETICO )" });
  const cand = (o = {}) => ({ id: "T1", tipo: TIPO_CANDIDATO.OBRIGACAO, sentido: "SAIDA", valorCentavos: 5000, saldoCentavos: 5000, data: "2026-09-18", competencia: "2026-09", descricao: "Conta", nomes: ["Atacado Sintético"], versao: 1, ...o });
  const base = sugerirRespeitandoRejeicoes(alvo, [cand()], {}, []);
  const rej = { id: "R1", candidatoTipo: TIPO_CANDIDATO.OBRIGACAO, candidatoId: "T1", assinatura: assinaturaDaSugestao(base.sugestoes[0]), em: "x" };
  const igual = sugerirRespeitandoRejeicoes(alvo, [cand()], {}, [rej]);
  assert.equal(igual.sugestoes.length, 0); assert.equal(igual.rejeitadasOcultas.length, 1);
  assert.notEqual(igual.nivel, "COMPROVADA", "sem o rejeitado o nível é recalculado");
  const tecnica = sugerirRespeitandoRejeicoes(alvo, [cand({ versao: 7 })], {}, [rej]);
  assert.equal(tecnica.sugestoes.length, 0, "mera mudança técnica de versão não reapresenta");
  const alterado = sugerirRespeitandoRejeicoes(alvo, [cand({ saldoCentavos: 4000 })], {}, [rej]);
  assert.equal(alterado.sugestoes.length, 1);
  assert.match(alterado.sugestoes[0].reapresentada.porque.join(" "), /saldo/);
  const semNome = sugerirRespeitandoRejeicoes(alvo, [cand({ nomes: [], descricao: "" })], {}, [{ ...rej, assinatura: { ...rej.assinatura, evidencias: ["VALOR_IGUAL", "MESMA_DATA", "MESMA_COMPETENCIA"] } }]);
  assert.match(semNome.sugestoes[0]?.reapresentada?.porque.join(" ") ?? "", /^$|nova evidência/);
  assert.deepEqual(porqueVoltou(rej.assinatura, rej.assinatura), []);
  const desfeita = sugerirRespeitandoRejeicoes(alvo, [cand()], {}, [{ ...rej, desfeita: { por: "u" } }]);
  assert.equal(desfeita.sugestoes.length, 1, "rejeição desfeita não oculta");
  const outroCandidato = sugerirRespeitandoRejeicoes(alvo, [cand({ id: "T2" })], {}, [rej]);
  assert.equal(outroCandidato.sugestoes.length, 1, "a rejeição vale só para aquele candidato (não bloqueia o fornecedor)");
});

async function cenarioDois() {
  const m = await montarComCadastros();
  const { nucleo: n, c, banco } = m;
  const a = (await n.registrarMovimentacao(c, saida(banco.id, 5000, { dataEfetiva: "2026-09-18", descricao: "Pagamento A" }))).movimentacao;
  const b2 = (await n.registrarMovimentacao(c, saida(banco.id, 5000, { dataEfetiva: "2026-09-17", descricao: "Pagamento B" }))).movimentacao;
  const conteudo = unicredExtrato({ saldoInicial: 100000, lancamentos: [{ data: "18/09/2026", historico: "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / ATACADO SINTETICO )", valor: -5000 }] });
  const importar = async () => {
    const r = await n.receberArquivoParaImportacao(c, { fonte: "UNICRED", tipoRelatorio: "UNICRED_EXTRATO", tipoMime: "text/csv", ...PERIODO_SETEMBRO, conteudo });
    const imp = (await n.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, ...(r.previa.totalDivergencias ? ACEITE : {}) })).importacao;
    await n.gerarPropostas(c, { importacaoId: imp.id, contaBancariaId: banco.id });
  };
  await importar();
  const linhas = async () => (await n.consultarConciliacaoBancaria(c, { contaId: banco.id, ...PER })).linhas;
  return { ...m, a, b2, importar, linhas, propostaId: (await linhas())[0].propostaId };
}

test("CBI-REJ-5 dois operadores rejeitam ao mesmo tempo sem perder histórico; rejeição sobrevive a releitura, reimportação e reconstrução das sugestões; não é baixa nem conciliação", async () => {
  const { nucleo: n, c, a, b2, importar, linhas, propostaId } = await cenarioDois();
  const det = await n.detalharLinhaDoExtrato(c, { propostaId });
  const ids = det.inteligencia.pagamentos.sugestoes.map((x) => x.id);
  assert.ok(ids.includes(a.id) && ids.includes(b2.id), "dois candidatos");
  const antesMov = (await n.consultarRegistros(c, { tipo: "MOVIMENTACAO" })).map((m) => [m.id, m.situacao, m.situacaoConciliacao, m.versao]);
  const [r1, r2] = await Promise.all([a.id, b2.id].map((id) => n.rejeitarSugestaoDaLinha({ ...c, usuarioId: id === a.id ? c.usuarioId : "00000000-0000-4000-8000-0000000000aa" }, { propostaId, candidatoId: id, candidatoTipo: "PAGAMENTO" })));
  assert.ok(r1.rejeicao && r2.rejeicao);
  const q = await n.consultarSugestoesRejeitadas(c, { propostaId });
  assert.equal(q.ativas.length, 2, "as duas rejeições ficaram");
  assert.equal(new Set(q.ativas.map((x) => x.por)).size, 2, "cada uma com o seu autor");
  // não é cancelamento, conciliação nem baixa: nada mudou nos pagamentos
  assert.deepEqual((await n.consultarRegistros(c, { tipo: "MOVIMENTACAO" })).map((m) => [m.id, m.situacao, m.situacaoConciliacao, m.versao]), antesMov);
  assert.equal((await linhas())[0].situacao, "PENDENTE_REGISTRO");
  assert.equal((await n.consultarRegistros(c, { tipo: "LIQUIDACAO" })).length, 0);
  // reimportar o mesmo extrato (idempotente) e reconstruir as propostas: a rejeição continua valendo
  const antes = (await linhas()).length;
  await importar().catch(() => {});
  const depois = await linhas();
  assert.equal(depois.length, antes, "reimportar o mesmo extrato não duplica linhas");
  const q2 = await n.consultarSugestoesRejeitadas(c, { propostaId: depois[0].propostaId });
  assert.equal(q2.ativas.length, 2, "rejeições presentes após reimportar/reconstruir");
  assert.equal(depois[0].candidatos.length, 0);
  // desfazer uma delas: a outra e o histórico permanecem
  await n.desfazerRejeicaoDeSugestao(c, { propostaId: depois[0].propostaId, rejeicaoId: q2.ativas[0].id });
  const q3 = await n.consultarSugestoesRejeitadas(c, { propostaId: depois[0].propostaId });
  assert.equal(q3.ativas.length, 1); assert.equal(q3.historico.length, 1);
});

test("CBI-TRF confirmação da transferência bancária × finalidade são independentes, sem efeito financeiro, isoladas e com permissão", async () => {
  const { nucleo: n, c, propostaId } = await cenario();
  const antes = JSON.stringify([(await n.consultarRegistros(c, { tipo: "MOVIMENTACAO" })).length, (await n.consultarRegistros(c, { tipo: "LIQUIDACAO" })).length, (await n.consultarRegistros(c, { tipo: "OBRIGACAO" })).length, (await n.consultarRegistros(c, { tipo: "INTERCOMPANY" })).length]);
  const r1 = await ESCRITAS["/conciliacao-bancaria/confirmar-transferencia"].fazer(n, c, { proposta: propostaId, etapa: "BANCARIA" });
  assert.ok(r1.transferenciaConfirmada.bancaria); assert.equal(r1.transferenciaConfirmada.finalidade, null, "confirmar a transferência não confirma a finalidade");
  const r2 = await n.confirmarTransferenciaDaLinha(c, { propostaId, etapa: "FINALIDADE", finalidade: "ENCARGO_TRABALHISTA", observacao: "FGTS" });
  assert.equal(r2.transferenciaConfirmada.finalidade.codigo, "ENCARGO_TRABALHISTA"); assert.ok(r2.transferenciaConfirmada.bancaria);
  assert.equal(r2.transferenciaConfirmada.historico.length, 2);
  const det = await n.detalharLinhaDoExtrato(c, { propostaId });
  assert.equal(det.inteligencia.transferenciaConfirmada.finalidade.codigo, "ENCARGO_TRABALHISTA");
  assert.equal(JSON.stringify([(await n.consultarRegistros(c, { tipo: "MOVIMENTACAO" })).length, (await n.consultarRegistros(c, { tipo: "LIQUIDACAO" })).length, (await n.consultarRegistros(c, { tipo: "OBRIGACAO" })).length, (await n.consultarRegistros(c, { tipo: "INTERCOMPANY" })).length]), antes, "nenhum registro financeiro criado");
  await rejeita(n.confirmarTransferenciaDaLinha(c, { propostaId, etapa: "FINALIDADE", finalidade: "INVENTADA" }), CODIGO.ENTRADA_INVALIDA);
  await assert.rejects(n.confirmarTransferenciaDaLinha(ctx(ORG_B, UNI_B), { propostaId, etapa: "BANCARIA" }));
  await assert.rejects(n.confirmarTransferenciaDaLinha(ctx(ORG_A, UNI_A, ["financeiro_v2.ver"]), { propostaId, etapa: "BANCARIA" }));
});
