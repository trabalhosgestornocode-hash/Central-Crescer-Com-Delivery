import test from "node:test";
import assert from "node:assert/strict";
import { ALERTA, alertasDaSaude, criarAvaliadorDeAlertas, estadoGeral, classificarMensagens, falhaPersistente } from "../../src/modules/fv2-integracao/movaSaude.js";

const AGORA = Date.parse("2026-12-11T20:00:00Z");
const sano = { estado: "ATIVO", unidadesBloqueadas: 0, diagnostico: { ok: true, problemas: [] }, filaPendente: 0, iniciadoEm: "2026-12-11T19:00:00Z" };

test("SA-01 estado geral: operacional, degradado, indisponível e desligado de propósito", () => {
  assert.equal(estadoGeral(sano), "OPERACIONAL");
  assert.equal(estadoGeral({ ...sano, unidadesBloqueadas: 1, degradado: true }), "DEGRADADO");
  assert.equal(estadoGeral({ ...sano, diagnostico: { ok: false, problemas: [1] } }), "DEGRADADO");
  assert.equal(estadoGeral({ ...sano, estado: "FALHOU" }), "INDISPONIVEL");
  assert.equal(estadoGeral({ ...sano, estado: "RETENTANDO" }), "INDISPONIVEL");
  assert.equal(estadoGeral({ ...sano, estado: "DESLIGADO" }), "DESLIGADO");
});
test("SA-02 a ausência de mensagens NUNCA é alerta; fila parada sem envio bem-sucedido é", () => {
  assert.deepEqual(alertasDaSaude({ ...sano, ultimoEventoEm: null, ultimoProcessamentoOkEm: null }, AGORA), []);
  assert.equal(falhaPersistente({ filaPendente: 3, ultimoProcessamentoOkEm: "2026-12-11T19:55:00Z" }, { agoraMs: AGORA }), false);
  assert.equal(falhaPersistente({ filaPendente: 3, ultimoProcessamentoOkEm: "2026-12-11T19:00:00Z" }, { agoraMs: AGORA }), true);
});
test("SA-03 alertas: falha de inicialização, unidade fora do escopo, divergência, worker sem subir", () => {
  const t = (s) => alertasDaSaude(s, AGORA).map((a) => a.tipo);
  assert.deepEqual(t({ ...sano, estado: "FALHOU", ultimaFalha: "OPERACAO_FORA_DO_ESCOPO" }), [ALERTA.FALHA_DE_INICIALIZACAO]);
  assert.ok(t({ ...sano, unidadesBloqueadas: 2 }).includes(ALERTA.UNIDADE_FORA_DO_ESCOPO));
  assert.ok(t({ ...sano, diagnostico: { ok: false, problemas: [{}] } }).includes(ALERTA.DIVERGENCIA_BANCO_CONFIGURACAO));
  assert.ok(t({ ...sano, estado: "RETENTANDO", tentativas: 3 }).includes(ALERTA.WORKER_INDISPONIVEL));
  assert.ok(!t({ ...sano, estado: "DESLIGADO" }).length, "desligado de propósito não alerta");
});
test("SA-04 deduplicação, controle de frequência e novo episódio depois de resolvido", () => {
  let agora = AGORA; const av = criarAvaliadorDeAlertas({ relogio: () => agora, intervaloMs: 30 * 60_000, maximoPorHora: 2 });
  const ruim = { ...sano, estado: "FALHOU" };
  assert.equal(av.avaliar(ruim).length, 1);
  agora += 5 * 60_000; assert.equal(av.avaliar(ruim).length, 0, "repetido dentro do intervalo");
  agora += 30 * 60_000; assert.equal(av.avaliar(ruim).length, 1, "passou o intervalo");
  av.resolvidos(sano); agora += 60_000;
  assert.equal(av.avaliar({ ...sano, unidadesBloqueadas: 1 }).length, 0, "teto por hora (2) atingido");
  agora += 3_600_000; assert.equal(av.avaliar({ ...sano, unidadesBloqueadas: 1 }).length, 1);
});
test("SA-05 recuperação: gateway × MOVA distingue processada, pendente, sem registro, não confirmada e do próprio número; nunca reprocessa", () => {
  const r = classificarMensagens({
    gateway: [{ id: "m1" }, { id: "m2" }, { id: "m3" }, { id: "m4" }, { id: "m5", deMim: true }, { id: "m6" }],
    eventos: [{ mensagem_id: "m1", evento_id: "e1" }, { mensagem_id: "m2", evento_id: "e2" }, { mensagem_id: "m6", evento_id: "e6" }, { mensagem_id: "m9", evento_id: "e9" }],
    pendentes: [{ mensagem_id: "m2", resolvida_em: null }],
    respostas: [{ evento_id: "e1" }], propostas: [{ evento_id: "e6", id: "p6", estado: "PENDENTE" }],
  });
  const s = Object.fromEntries(r.linhas.map((l) => [l.mensagemId, l.situacao]));
  assert.deepEqual(s, { m1: "PROCESSADA", m2: "PENDENTE", m3: "SEM_REGISTRO_NA_MOVA", m4: "SEM_REGISTRO_NA_MOVA", m5: "ENVIADA_PELO_PROPRIO_NUMERO", m6: "PROCESSADA", m9: "NAO_CONFIRMADA_PELO_GATEWAY" });
  assert.equal(r.linhas.find((l) => l.mensagemId === "m6").propostaId, "p6", "mostra a proposta existente (evita duplicar)");
  assert.equal(r.reprocessamentoAutomatico, false);
});
