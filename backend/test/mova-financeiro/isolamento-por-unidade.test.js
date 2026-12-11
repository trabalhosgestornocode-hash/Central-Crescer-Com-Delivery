// Isolamento por unidade (incidente de 11/12): unidade sem grupo fora da lista é BLOQUEADA, as demais seguem; unidade de grupo fora
// da lista continua recusando tudo; nunca autoriza unidade ausente da lista; diagnóstico prévio detecta divergência.
import test from "node:test";
import assert from "node:assert/strict";
import { separarUnidadesForaDoEscopo, diagnosticarEscopoDaOperacao, exigirEscopoDaOperacao } from "../../src/modules/fv2-integracao/mova.js";

const U = (id, semGrupo = true) => ({ unidadeId: id, organizacaoId: "o", nome: id, semGrupo });
const cfg = (unidades, grupos = []) => ({ unidades, gruposAutorizados: grupos, entregadores: unidades.map((u) => ({ unidadeId: u.unidadeId })) });

test("IU-01 unidade sem grupo fora da lista é bloqueada e as demais continuam", () => {
  const r = separarUnidadesForaDoEscopo(cfg([U("a"), U("b"), U("c")]), ["a", "b"]);
  assert.deepEqual(r.configuracao.unidades.map((u) => u.unidadeId), ["a", "b"]);
  assert.deepEqual(r.bloqueadas, [{ unidadeId: "c", motivo: "UNIDADE_ATIVA_FORA_DA_LISTA" }]);
  assert.deepEqual(r.configuracao.entregadores.map((e) => e.unidadeId), ["a", "b"]); // nada da bloqueada segue
});
test("IU-02 sem divergência nada muda (mesma configuração)", () => {
  const c = cfg([U("a")]);
  const r = separarUnidadesForaDoEscopo(c, ["a"]);
  assert.equal(r.configuracao, c); assert.equal(r.bloqueadas.length, 0);
});
test("IU-03 unidade de GRUPO fora da lista não é isolada: a validação de escopo continua recusando tudo", () => {
  const c = cfg([U("a"), U("g", false)], [{ grupoId: "x@g.us", unidades: ["g"], acesso: "LISTA" }]);
  const r = separarUnidadesForaDoEscopo(c, ["a"]);
  assert.equal(r.bloqueadas.length, 0);
  assert.throws(() => exigirEscopoDaOperacao(r.configuracao, ["a"]), (e) => e.codigo === "OPERACAO_FORA_DO_ESCOPO");
});
test("IU-04 a bloqueada nunca é autorizada por estar ativa; lista vazia bloqueia todas as sem grupo", () => {
  const r = separarUnidadesForaDoEscopo(cfg([U("a"), U("b")]), []);
  assert.equal(r.configuracao.unidades.length, 0); assert.equal(r.bloqueadas.length, 2);
});
test("IU-05 diagnóstico prévio: ativa fora da lista, lista sem cadastro ativo e sem política", () => {
  assert.equal(diagnosticarEscopoDaOperacao({ ativasNoBanco: ["a", "b"], listaAutorizada: ["a", "b"] }).ok, true);
  const d = diagnosticarEscopoDaOperacao({ ativasNoBanco: ["a", "n"], listaAutorizada: ["a", "z"], unidadesComPolitica: ["a"] });
  assert.equal(d.ok, false);
  assert.deepEqual(d.problemas.map((p) => p.problema).sort(), ["ATIVA_FORA_DA_LISTA", "NA_LISTA_SEM_CADASTRO_ATIVO", "SEM_POLITICA_DE_AUTONOMIA"]);
});
