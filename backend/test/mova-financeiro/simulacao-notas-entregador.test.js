// MOVA 3.0 · Frente F — simulação da conferência das notas (domínio puro, dados sintéticos).
import { test } from "node:test";
import assert from "node:assert/strict";
import { classificarNota, ACAO, TOMADOR } from "../../src/modules/mova-financeiro/dominio/simulacaoNotas.js";

const CAD = "11222333000181", CAND = "45723174000110";
const N = (x = {}) => ({ estado: "ANEXADA", motivos: ["TOMADOR_NAO_CONFIRMADO"], tomadorLido: CAD, cadastrados: [CAD], candidatos: [], liberado: true, pago: true, notificado: true, ...x });

test("SN-1 só o tomador pendia e agora está cadastrado: tomador identificado e documento conferido — mas a nota NUNCA é aprovada pela simulação", () => {
  const r = classificarNota(N());
  assert.deepEqual([r.tomadorIdentificado, r.documentoConferido, r.notaAnexada, r.notaAprovada, r.proximaAcao], [TOMADOR.IDENTIFICADO, true, true, false, ACAO.APROVAR_NA_CENTRAL]);
  assert.deepEqual([r.simulacao, r.executaria], [true, false]);
});

test("SN-2 melhoria cadastral não aprova nota com OUTRA divergência: competência, período e emitente continuam e geram a ação certa", () => {
  const comp = classificarNota(N({ estado: "RECUSADA", motivos: ["COMPETENCIA_DIVERGENTE", "TOMADOR_NAO_CONFIRMADO"] }));
  assert.deepEqual([comp.tomadorIdentificado, comp.documentoConferido, comp.divergenciasRestantes, comp.proximaAcao], [TOMADOR.IDENTIFICADO, false, ["COMPETENCIA_DIVERGENTE"], ACAO.PEDIR_NOTA_SUBSTITUTIVA]);
  assert.equal(classificarNota(N({ motivos: ["PERIODO_DIFERENTE", "TOMADOR_NAO_CONFIRMADO"] })).proximaAcao, ACAO.PEDIR_NOTA_SUBSTITUTIVA);
  const emit = classificarNota(N({ estado: "PENDENTE_ANEXO", motivos: ["EMITENTE_NAO_E_O_ENTREGADOR", "TOMADOR_NAO_CONFIRMADO"] }));
  assert.deepEqual([emit.documentoConferido, emit.notaAnexada, emit.proximaAcao], [false, false, ACAO.RECONFERIR_EMITENTE]);
});

test("SN-3 tomador sem cadastro: pendente de confirmação (candidato não vale); tomador não lido pede nota legível; outro CNPJ cadastrado diverge", () => {
  const pend = classificarNota(N({ cadastrados: [], candidatos: [CAND], tomadorLido: CAND }));
  assert.deepEqual([pend.tomadorIdentificado, pend.documentoConferido, pend.proximaAcao], [TOMADOR.PENDENTE_CONFIRMACAO, false, ACAO.CONFIRMAR_TOMADOR_NA_CENTRAL]);
  const naoLido = classificarNota(N({ tomadorLido: null, motivos: ["TOMADOR_NAO_LIDO"] }));
  assert.deepEqual([naoLido.tomadorIdentificado, naoLido.proximaAcao], [TOMADOR.NAO_LIDO, ACAO.PEDIR_NOVA_FOTO_DO_TOMADOR]);
  const outro = classificarNota(N({ tomadorLido: CAND }));
  assert.deepEqual([outro.tomadorIdentificado, outro.divergenciasRestantes], [TOMADOR.DIVERGENTE, ["TOMADOR_DIFERENTE"]]);
});

test("SN-4 recusa por cofre indisponível é falha REPETÍVEL (não é problema da nota): ação = reprocessar; não conta como conferida", () => {
  const r = classificarNota(N({ estado: "RECUSADA", recusa: "FV2_COFRE_INDISPONIVEL" }));
  assert.deepEqual([r.documentoConferido, r.proximaAcao], [false, ACAO.REPROCESSAR_LEITURA]);
});

test("SN-5 estados separados e alertas: pagamento realizado sem nota conferida é alerta; aviso sem baixa comprovada é alerta; liberado ≠ pago ≠ aprovado", () => {
  const r = classificarNota(N({ estado: "PENDENTE_ANEXO", motivos: ["EMITENTE_NAO_E_O_ENTREGADOR"], liberado: true, pago: true, notificado: false }));
  assert.deepEqual([r.pagamentoLiberado, r.pagamentoRealizado, r.notaAprovada, r.alertas], [true, true, false, ["PAGAMENTO_REALIZADO_SEM_NOTA_CONFERIDA"]]);
  const semBaixa = classificarNota(N({ pago: false, liberado: true, notificado: true }));
  assert.deepEqual([semBaixa.pagamentoRealizado, semBaixa.alertas.includes("AVISO_SEM_BAIXA_COMPROVADA")], [false, true]);
  assert.deepEqual(classificarNota(N()).alertas, []);
});
