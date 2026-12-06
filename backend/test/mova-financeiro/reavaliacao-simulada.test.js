// MOVA 3.0 · Frente B — reavaliação EM SIMULAÇÃO (domínio puro). Dados SINTÉTICOS; valores/chaves só estruturais.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reavaliarProposta, resumirReavaliacoes, SITUACAO_REAVALIACAO as S, CORRELACAO, evidenciasEntre, chaveDaProposta } from "../../src/modules/mova-financeiro/dominio/reavaliacao.js";
import { validarPolitica } from "../../src/modules/mova-financeiro/dominio/autonomia.js";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001", UN = "bbbbbbbb-0000-4000-8000-000000000001";
const HOJE = "2026-12-06";
const B400 = "00191161500000400000000000000000000000000123", B380 = "00194161500000380000000000000000000000000123"; // DVs válidos
const POL = (op, nivel = "APLICAR_AUTOMATICO", limiteCentavos = 500000) => validarPolitica({ operacao: op, organizacaoId: ORG, unidadeId: UN, nivel, limiteCentavos, responsavel: "Admin Sintético", motivo: "Política sintética de teste vigente", vigenteDe: "2026-11-01" });
const POLITICAS = [POL("DESPESA_DOCUMENTAL"), POL("BAIXA_DOCUMENTAL")];
const COMP = (x = {}) => ({ tipoDocumento: "COMPROVANTE_PAGAMENTO", legivel: true, situacaoTransacao: "CONCLUIDA", valorCentavos: 40000, dataPagamento: "2026-12-01", favorecido: "Cobradora Sintética Ltda", pagador: "Loja Alfa Sintética", idTransacao: null, linhaDigitavel: B400, confianca: "ALTA", camposAusentes: [], incertezas: [], ...x });
const NF = (x = {}) => ({ tipoDocumento: "NOTA_FISCAL", legivel: true, valorCentavos: 46430, dataEmissao: "2026-12-01", favorecido: "Fornecedor Sintético Ltda", identificadorDocumento: "12345", confianca: "ALTA", camposAusentes: [], incertezas: [], ...x });
let n = 0;
const PROP = (leitura, x = {}) => ({ id: `p${++n}`, organizacaoId: ORG, unidadeId: UN, tipo: "DESPESA_PAGA", estado: "AGUARDANDO_REVISAO", eventoId: `e${n}`, valorCentavos: leitura.valorCentavos, leitura, evidencia: { referencia: `r${n}`, sha256: `${n}`.repeat(64).slice(0, 64) }, ...x });
const R = (proposta, c = {}) => reavaliarProposta({ proposta, hoje: HOJE, politicas: POLITICAS, ...c });

test("RV-1 boleto pago pelo Banco do iFood (sem ID Pix): a linha digitável válida identifica o pagamento; a política vigente passa a permitir; continua SÓ simulação", () => {
  const p = PROP(COMP());
  assert.equal(chaveDaProposta(p).startsWith("PAGAMENTO_BOLETO:"), true);
  const r = R(p);
  assert.deepEqual([r.situacao, r.autonomiaVigente.nivel, r.executaria, r.simulacao], [S.APTA_PELA_POLITICA_VIGENTE, "APLICAR_AUTOMATICO", false, true]);
  // linha recortada/ inválida (como na criação original): sem identificador ⇒ continua pendente, pede o extrato
  const antiga = R(PROP(COMP({ linhaDigitavel: "0019116150000040000000000000000000000000" })));
  assert.equal(antiga.situacao, S.SEM_IDENTIFICADOR);
  assert.match(antiga.informacaoExterna, /Extrato/);
});

test("RV-2 política VIGENTE HOJE (não a da criação): sem política hoje, ou revogada, a proposta fica pendente com o motivo", () => {
  const p = PROP(COMP());
  const sem = R(p, { politicas: [] });
  assert.deepEqual([sem.situacao, sem.motivos.includes("SEM_POLITICA")], [S.PERMANECE_PENDENTE, true]);
  const futura = validarPolitica({ ...POL("DESPESA_DOCUMENTAL"), vigenteDe: "2026-12-20" });
  assert.equal(R(p, { politicas: [futura] }).situacao, S.PERMANECE_PENDENTE);
  assert.equal(R(p, { politicas: [POL("DESPESA_DOCUMENTAL", "APLICAR_COM_CONFIRMACAO")] }).situacao, S.PERMANECE_PENDENTE);
  assert.equal(R(PROP(COMP({ valorCentavos: 900000 }))).motivos.includes("ACIMA_DO_LIMITE"), true);
});

test("RV-3 nota + comprovante da MESMA mensagem: complementares só com valor e favorecido (ou chave) em comum; valores diferentes na mesma mensagem são INDEPENDENTES", () => {
  const ev = "evento-1";
  const nota = PROP(NF({ valorCentavos: 46430 }), { eventoId: ev });
  const comp = PROP(COMP({ valorCentavos: 46430, favorecido: "Fornecedor Sintético Ltda", linhaDigitavel: null, idTransacao: "E00000000202612010000ABCDEFG" }), { eventoId: ev });
  const r = R(comp, { outras: [nota, comp] });
  assert.deepEqual([r.situacao, r.correlacao.tipo, r.correlacao.operacaoPrincipalId], [S.COMPLEMENTO_DE_OUTRO_DOCUMENTO, CORRELACAO.COMPLEMENTAR, comp.id]);
  const rn = R(nota, { outras: [nota, comp] });
  assert.deepEqual([rn.situacao, rn.acaoSugerida, rn.correlacao.operacaoPrincipalId], [S.COMPLEMENTO_DE_OUTRO_DOCUMENTO, "ANEXAR_A_OPERACAO_PRINCIPAL", comp.id]);
  // mesma mensagem, mas valores e fornecedores diferentes: NÃO agrupa só por terem chegado juntos
  const outra = PROP(COMP({ valorCentavos: 12345, favorecido: "Outra Empresa Qualquer", linhaDigitavel: null, idTransacao: "E00000000202612010000ZZZZZZZ" }), { eventoId: ev });
  const ri = R(outra, { outras: [nota, outra] });
  assert.notEqual(ri.situacao, S.COMPLEMENTO_DE_OUTRO_DOCUMENTO);
  assert.equal(ri.correlacao.tipo, CORRELACAO.NENHUMA);
});

test("RV-4 duplicidade: chave FORTE (linha digitável/ID) prova; valor + data + favorecido + hash, sozinhos, NÃO provam", () => {
  const a = PROP(COMP());
  const igualPelaChave = PROP(COMP({ valorCentavos: 40000 }), { evidencia: { referencia: "x", sha256: "f".repeat(64) } });
  const r = R(a, { outras: [a, igualPelaChave] });
  assert.deepEqual([r.situacao, r.correlacao.tipo], [S.JA_RESOLVIDA_COM_EVIDENCIA, CORRELACAO.DUPLICADA]);
  // outro boleto, MESMO valor, MESMA data, MESMO favorecido, MESMO arquivo: só sinais fracos
  const fracos = PROP(COMP({ linhaDigitavel: B380, valorCentavos: 40000 }), { evidencia: a.evidencia });
  assert.equal(evidenciasEntre(a, fracos).some((e) => e.forca === "FORTE"), false);
  const rf = R(a, { outras: [a, fracos] });
  assert.notEqual(rf.situacao, S.JA_RESOLVIDA_COM_EVIDENCIA);
  assert.notEqual(rf.correlacao.tipo, CORRELACAO.DUPLICADA);
  // pagamento já registrado no Financeiro com a MESMA chave ⇒ resolvido com evidência
  const pg = R(a, { pagamentos: [{ obrigacaoId: "c1", valorCentavos: 40000, chave: chaveDaProposta(a) }] });
  assert.equal(pg.situacao, S.JA_RESOLVIDA_COM_EVIDENCIA);
});

test("RV-5 possivelmente resolvida manualmente: conta quitada parecida SEM chave forte vira pergunta, nunca fechamento", () => {
  const p = PROP(COMP({ linhaDigitavel: null, idTransacao: "E00000000202612010000ABCDEFG" }));
  const quitada = { id: "c9", situacao: "QUITADA", valorOriginalCentavos: 40000, saldoCentavos: 0, vencimento: "2026-12-02", favorecido: "Cobradora Sintética" };
  const r = R(p, { contas: [quitada] });
  assert.deepEqual([r.situacao, r.precisaAutorizacaoHumana, r.correlacao.obrigacaoIds], [S.POSSIVELMENTE_RESOLVIDA, true, ["c9"]]);
  assert.equal(r.evidencias.every((e) => e.forca === "FRACA"), true);
  // valor diferente: não é candidata
  assert.notEqual(R(p, { contas: [{ ...quitada, valorOriginalCentavos: 39999 }] }).situacao, S.POSSIVELMENTE_RESOLVIDA);
});

test("RV-6 obrigação existente aberta com o mesmo saldo: vira baixa da conta (com confirmação), nunca despesa nova; duas candidatas = escolher", () => {
  const p = PROP(COMP({ valorCentavos: 109061, linhaDigitavel: null, idTransacao: "E00000000202612010000ABCDEFG" }));
  const aberta = { id: "c1", situacao: "ABERTA", valorOriginalCentavos: 109061, saldoCentavos: 109061, vencimento: "2026-12-05", descricao: "Cobradora Sintética" };
  const r = R(p, { contas: [aberta] });
  assert.deepEqual([r.situacao, r.correlacao.obrigacaoId, r.acaoSugerida], [S.OBRIGACAO_EXISTENTE, "c1", "TRANSFORMAR_EM_BAIXA_DA_CONTA_APOS_CONFIRMACAO"]);
  assert.equal(R(p, { contas: [aberta, { ...aberta, id: "c2" }] }).situacao, S.VARIAS_OBRIGACOES);
  assert.equal(R(p, { contas: [{ ...aberta, saldoCentavos: 50000 }] }).situacao !== S.OBRIGACAO_EXISTENTE, true, "saldo diferente não é a conta");
});

test("RV-7 comprovante sem identificador (sem ID e sem linha válida) fica pendente e pede o extrato; documento inconsistente também", () => {
  const sem = R(PROP(COMP({ linhaDigitavel: null, idTransacao: null })));
  assert.deepEqual([sem.situacao, sem.autonomiaVigente.nivel], [S.SEM_IDENTIFICADOR, "APLICAR_COM_CONFIRMACAO"]);
  const incons = R(PROP(COMP({ confianca: "BAIXA" })));
  assert.deepEqual([incons.situacao, incons.autonomiaVigente.nivel], [S.DOCUMENTO_INCONSISTENTE, "SOMENTE_PROPOR"]);
});

test("RV-8 estorno: transação cancelada no documento ou pagamento estornado no Financeiro nunca vira baixa", () => {
  assert.equal(R(PROP(COMP({ situacaoTransacao: "CANCELADA" }))).situacao, S.ESTORNADA);
  const p = PROP(COMP());
  const r = R(p, { pagamentos: [{ obrigacaoId: "c1", valorCentavos: 40000, estornadoCentavos: 40000, chave: chaveDaProposta(p) }] });
  assert.deepEqual([r.situacao, r.acaoSugerida], [S.ESTORNADA, "NAO_BAIXAR_E_REVISAR_O_ESTORNO"]);
});

test("RV-9 proposta obsoleta (já aplicada/descartada) e resumo: nada executa; o resumo conta cada situação como ela é", () => {
  const o = R(PROP(COMP(), { estado: "APLICADA" }));
  assert.deepEqual([o.situacao, o.acaoSugerida, o.precisaAutorizacaoHumana], [S.OBSOLETA, "NENHUMA", false]);
  const rs = [o, R(PROP(COMP())), R(PROP(COMP({ linhaDigitavel: null, idTransacao: null })))];
  const resumo = resumirReavaliacoes(rs);
  assert.deepEqual([resumo.total, resumo.executariam, resumo.porSituacao[S.OBSOLETA], resumo.porSituacao[S.SEM_IDENTIFICADOR]], [3, 0, 1, 1]);
  assert.equal(rs.every((r) => r.executaria === false && r.simulacao === true), true);
});

test("RV-10 a conta que a PRÓPRIA proposta aponta já está quitada: provável baixa por outro caminho — confirma antes de encerrar, nunca encerra sozinha", () => {
  const p = PROP(COMP({ linhaDigitavel: null, idTransacao: "E00000000202612010000ABCDEFG", valorCentavos: 282365 }), { tipo: "BAIXA_DE_OBRIGACAO", comando: { entrada: { obrigacaoId: "c77" } } });
  const quitada = { id: "c77", situacao: "QUITADA", valorOriginalCentavos: 282365, saldoCentavos: 0 };
  const r = R(p, { contas: [quitada] });
  assert.deepEqual([r.situacao, r.precisaAutorizacaoHumana, r.executaria, r.correlacao.obrigacaoId], [S.OBRIGACAO_JA_QUITADA, true, false, "c77"]);
  assert.equal(r.evidencias.some((e) => e.tipo === "VINCULO_DA_PROPOSTA_COM_A_CONTA"), true);
  // conta apontada ainda aberta: segue o fluxo normal (não é "já quitada")
  assert.notEqual(R(p, { contas: [{ ...quitada, situacao: "ABERTA", saldoCentavos: 282365 }] }).situacao, S.OBRIGACAO_JA_QUITADA);
});

test("RV-11 ID Pix: o E2E válido (32) escrito no campo do identificador é aproveitado e registrado; ID com tamanho errado é alerta de leitura e NÃO identifica", () => {
  const e2e = "E36900256202612032351DR6DGNONWAO"; // 32
  const ok = R(PROP(COMP({ linhaDigitavel: null, idTransacao: null, identificadorDocumento: e2e })));
  assert.deepEqual([ok.situacao, ok.leituraComplementada[0]?.motivo], [S.APTA_PELA_POLITICA_VIGENTE, "PADRAO_PIX_E2E_VALIDO"]);
  const curto = R(PROP(COMP({ linhaDigitavel: null, idTransacao: e2e.slice(0, 30) })));
  assert.deepEqual([curto.situacao, curto.alertasDeLeitura[0]?.motivo, curto.motivos.includes("ID_LIDO_COM_TAMANHO_INVALIDO_PROVAVEL_ERRO_DE_LEITURA")], [S.SEM_IDENTIFICADOR, "ID_PIX_COM_TAMANHO_INVALIDO", true]);
  assert.equal(R(PROP(COMP({ linhaDigitavel: null, idTransacao: null, identificadorDocumento: "ia74a911662ad44ffa70e9f6c289c322c" }))).situacao, S.SEM_IDENTIFICADOR, "id de outro tipo (não Pix) não vira idTransacao");
});

test("RV-12 valor e data próximos NÃO bastam para 'possivelmente resolvida': precisa de favorecido/palavra distintiva/mesmo dia; conta de OUTRA unidade nunca entra (o chamador filtra)", () => {
  const p = PROP(COMP({ linhaDigitavel: null, idTransacao: "E36900256202612032351DR6DGNONWAO", favorecido: "Fulano de Tal", dataPagamento: "2026-12-03" }));
  const coincidente = { id: "c1", situacao: "QUITADA", valorOriginalCentavos: 40000, saldoCentavos: 0, vencimento: "2026-12-06", descricao: "Aluguel do ponto" };
  const r = R(p, { contas: [coincidente] });
  assert.notEqual(r.situacao, S.POSSIVELMENTE_RESOLVIDA);
  assert.equal(r.motivos.includes("VALOR_E_DATA_PROXIMA_NAO_BASTAM"), true);
  assert.equal(R(p, { contas: [{ ...coincidente, vencimento: "2026-12-03" }] }).situacao, S.POSSIVELMENTE_RESOLVIDA, "mesmo dia + valor = pergunta (nunca fecha)");
});
