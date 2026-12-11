import test from "node:test";
import assert from "node:assert/strict";
import { htmlDaSaude } from "../financeiro-v2/corporativoSaudeMova.js";

const base = { estadoGeral: "DEGRADADO", verificadoEm: "2026-12-11T20:00:00Z", iniciadoEm: "2026-12-11T19:41:00Z", gateway: "DESCONHECIDO", unidadesOperacionais: 2, unidadesConfiguradas: 3,
  unidades: [{ nome: "Loja A", estado: "OPERACIONAL" }, { nome: null, estado: "BLOQUEADA", motivo: "UNIDADE_ATIVA_FORA_DA_LISTA" }], filaPendente: 0, mensagensPendentes: 0,
  diagnosticoDetalhe: { problemas: [{ problema: "ATIVA_FORA_DA_LISTA" }] }, historico: [{ em: "2026-12-11T19:17:27Z", de: "ATIVO", para: "FALHOU", codigo: "OPERACAO_FORA_DO_ESCOPO" }] };

test("SM-01 mostra estado geral, gateway não verificável, unidade bloqueada com motivo, problema de configuração e histórico", () => {
  const h = htmlDaSaude(base);
  for (const x of ["Degradado", "não verificável por este serviço", "1 bloqueada(s)", "Bloqueada", "fora da lista autorizada", "OPERACAO_FORA_DO_ESCOPO", "FALHOU"]) assert.ok(h.includes(x), x);
});
test("SM-02 escapa conteúdo (sem HTML injetado) e trata histórico vazio", () => {
  const h = htmlDaSaude({ ...base, unidades: [{ nome: "<img src=x onerror=1>", estado: "OPERACIONAL" }], historico: [] });
  assert.ok(!h.includes("<img")); assert.ok(h.includes("Nenhuma mudança de estado"));
});
