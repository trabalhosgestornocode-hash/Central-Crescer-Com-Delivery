// Rotas HTTP de Colaboradores (0040): desligadas por padrão, contexto SEMPRE da sessão, conversões estritas. Núcleo falso.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONSULTAS_COLABORADORES, ESCRITAS_COLABORADORES, itensDoTexto } from "../../src/modules/fv2-integracao/colaboradoresHttp.js";
import { CONSULTAS } from "../../src/modules/fv2-integracao/consultas.js";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";

const C = { organizacaoId: "o", unidadeId: "u", usuarioId: "p", permissoes: [] };
const espiao = () => { const chamadas = []; return { chamadas, n: new Proxy({}, { get: (_, nome) => async (c, e) => { chamadas.push({ nome, c, e }); return { ok: nome }; } }) }; };
const comChave = async (valor, fn) => { const antes = process.env.FV2_COLABORADORES; if (valor == null) delete process.env.FV2_COLABORADORES; else process.env.FV2_COLABORADORES = valor; try { return await fn(); } finally { if (antes == null) delete process.env.FV2_COLABORADORES; else process.env.FV2_COLABORADORES = antes; } };

test("montadas no mapa geral de consultas e ações", () => {
  for (const k of Object.keys(CONSULTAS_COLABORADORES)) assert.ok(CONSULTAS[k], k);
  for (const k of Object.keys(ESCRITAS_COLABORADORES)) assert.ok(ESCRITAS[k], k);
});

test("desligado: consultas respondem `desligado` sem tocar o núcleo; ações recusam", async () => comChave(null, async () => {
  const { n, chamadas } = espiao();
  for (const fn of Object.values(CONSULTAS_COLABORADORES)) assert.equal((await fn(n, C, { competencia: "2026-11" })).desligado, true);
  assert.equal(chamadas.length, 0);
  await assert.rejects(async () => ESCRITAS_COLABORADORES["/colaboradores/cadastrar"].fazer(n, C, { nome: "x", chave: "k" }), /não ativo/);
}));

test("ligado: id que não é UUID vira inexistente; valor em reais vira centavos; itens colados", async () => comChave("1", async () => {
  const { n, chamadas } = espiao();
  await CONSULTAS_COLABORADORES["/colaboradores/ponto"](n, C, { competencia: "2026-11", colaborador: "../../etc" });
  assert.equal(chamadas[0].e.colaboradorId, "00000000-0000-4000-8000-000000000000");
  await ESCRITAS_COLABORADORES["/colaboradores/contrato"].fazer(n, C, { colaborador: "AAAAAAAA-0000-4000-8000-000000000001", cargo: "x", salarioBase: "2.200,50", vigenciaInicio: "2026-11-01", fonte: "f", justificativa: "j" });
  assert.equal(chamadas[1].e.salarioBaseCentavos, 220050);
  assert.equal(chamadas[1].e.colaboradorId, "aaaaaaaa-0000-4000-8000-000000000001");
  assert.equal(chamadas[1].c, C, "contexto é o da sessão");
  assert.deepEqual(itensDoTexto("a;SALARIO;PROVENTO;10,00\n\n").length, 1);
}));

test("nenhuma ação de Colaboradores paga, baixa ou cria conta a pagar", () => {
  assert.deepEqual(Object.keys(ESCRITAS_COLABORADORES).filter((k) => /pagar|baixa|contabiliz|liquid/.test(k)), []);
});
