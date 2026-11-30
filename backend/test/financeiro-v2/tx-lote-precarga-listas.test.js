// #267 — pré-carga de listas por valor: o resultado é o de uma `listar` por valor (mesma ordem), com UMA consulta, e o que não existe
// vira lista vazia sem nova ida ao banco. Base falsa; dados 100% sintéticos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { criarTxEmLote } from "../../src/modules/financeiro-v2/infra/postgres/txEmLote.js";

const ESCOPO = { organizacaoId: "00000000-0000-4000-8000-000000000001", unidadeId: "00000000-0000-4000-8000-000000000002" };
const reg = (id, operacao, origemChave) => ({ id, operacao, origemChave, organizacaoId: ESCOPO.organizacaoId, unidadeId: ESCOPO.unidadeId });
function baseFalsa(linhas) {
  const consultas = [];
  return {
    consultas,
    paginar: async (_e, _t, p) => { consultas.push(["paginar", p]); const lista = p.em.origemChave; return { itens: linhas.filter((r) => r.operacao === p.onde.operacao && lista.includes(r.origemChave)).slice(p.deslocamento, p.deslocamento + p.limite), total: null }; },
    listar: async (_e, _t, f) => { consultas.push(["listar", f]); return linhas.filter((r) => Object.entries(f.onde).every(([k, v]) => r[k] === v)); },
    travar: async () => {}, abrirPontoDeRetorno: async () => {}, voltarAoPontoDeRetorno: async () => {}, liberarPontoDeRetorno: async () => {},
    inserirVarios: async () => {}, atualizarVarios: async () => {}, anexarHistoricos: async () => {},
  };
}

test("lista pré-carregada responde igual à listar por valor, com uma consulta, e a ausente vira lista vazia", async () => {
  const linhas = [reg("1", "VENDA", "a"), reg("2", "VENDA", "b"), reg("3", "VENDA", "a"), reg("4", "OUTRA", "a")];
  const base = baseFalsa(linhas);
  const tx = criarTxEmLote(base);
  await tx.precarregarListasPorLista(ESCOPO, "PROPOSTA", { operacao: "VENDA" }, "origemChave", ["a", "b", "c", "a"]);
  assert.equal(base.consultas.length, 1, "uma consulta para os três valores");
  assert.deepEqual((await tx.listar(ESCOPO, "PROPOSTA", { onde: { operacao: "VENDA", origemChave: "a" } })).map((x) => x.id), ["1", "3"]);
  assert.deepEqual((await tx.listar(ESCOPO, "PROPOSTA", { onde: { operacao: "VENDA", origemChave: "b" } })).map((x) => x.id), ["2"]);
  assert.deepEqual(await tx.listar(ESCOPO, "PROPOSTA", { onde: { operacao: "VENDA", origemChave: "c" } }), []);
  assert.equal(base.consultas.length, 1, "nenhuma ida ao banco depois da pré-carga");
});

test("pré-carga em páginas: mais de 500 registros de uma origem não se perdem", async () => {
  const linhas = Array.from({ length: 1203 }, (_, i) => reg(String(i), "VENDA", "x"));
  const base = baseFalsa(linhas);
  const tx = criarTxEmLote(base);
  await tx.precarregarListasPorLista(ESCOPO, "PROPOSTA", { operacao: "VENDA" }, "origemChave", ["x"]);
  assert.equal((await tx.listar(ESCOPO, "PROPOSTA", { onde: { operacao: "VENDA", origemChave: "x" } })).length, 1203);
  assert.equal(base.consultas.length, 3);
});
