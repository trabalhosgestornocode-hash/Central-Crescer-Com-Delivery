// Isolamento por unidade (incidente de 11/12), inclusive em GRUPO COMPARTILHADO: a unidade fora da lista é bloqueada e reconhecida como
// "não habilitada"; as demais seguem com a autorização individual; participante restrito à bloqueada é removido (nunca vira "todas");
// sem unidade restante o bloqueio é geral; nunca autoriza unidade ausente da lista; o diagnóstico prévio detecta a divergência.
import test from "node:test";
import assert from "node:assert/strict";
import { separarUnidadesForaDoEscopo, diagnosticarEscopoDaOperacao, exigirEscopoDaOperacao } from "../../src/modules/fv2-integracao/mova.js";
import { validarConfiguracao } from "../../src/modules/mova-financeiro/index.js";

const ORG = "dddddddd-0000-4000-8000-0000000000a2";
const [A, B, C] = ["dddddddd-0000-4000-8000-0000000000b1", "dddddddd-0000-4000-8000-0000000000b2", "dddddddd-0000-4000-8000-0000000000b3"];
const SERV = "dddddddd-0000-4000-8000-0000000000f1";
const U = (unidadeId, nome, extra = {}) => ({ organizacaoId: ORG, unidadeId, nome, apelidos: [nome.toLowerCase()], documentos: [], fontes: { situacao: "A_CONFIRMAR" }, ...extra });
const GRUPO = "120363000000000301@g.us";
const bruta = () => ({
  modo: "OPERACAO", identidadeServico: { usuarioId: SERV }, entregadores: [],
  unidades: [U(A, "Alfa"), U(B, "Beta"), U(C, "Gama")],
  gruposAutorizados: [{ grupoId: GRUPO, unidades: [A, B, C], acesso: "LISTA", participantes: [
    { ids: ["5500000000301@s.whatsapp.net"], perfil: "FINANCEIRO" },                    // todas as unidades do grupo
    { ids: ["5500000000302@s.whatsapp.net"], perfil: "FINANCEIRO", unidades: [B] },     // só a Beta
    { ids: ["5500000000303@s.whatsapp.net"], perfil: "FINANCEIRO", unidades: [A, B] },  // Alfa e Beta
  ] }],
});

test("IU-01 GRUPO COMPARTILHADO: unidade fora da lista é bloqueada; as demais seguem e a configuração valida", () => {
  const r = separarUnidadesForaDoEscopo(bruta(), [A, C]);
  assert.deepEqual(r.bloqueadas, [{ unidadeId: B, motivo: "UNIDADE_ATIVA_FORA_DA_LISTA" }]);
  assert.deepEqual(r.configuracao.unidades.map((u) => u.unidadeId), [A, C]);
  assert.deepEqual(r.configuracao.gruposAutorizados[0].unidades, [A, C]);
  const v = validarConfiguracao({ ...r.configuracao, unidadesNaoHabilitadas: r.naoHabilitadas });
  assert.doesNotThrow(() => exigirEscopoDaOperacao(v, [A, C]));
  // a bloqueada é reconhecida como NÃO HABILITADA (mensagem que a cite é bloqueada, nunca consultada nem registrada)
  assert.deepEqual(v.unidadesNaoHabilitadas.map((u) => u.unidadeId), [B]);
  assert.ok(!v.unidades.some((u) => u.unidadeId === B));
});
test("IU-02 participante restrito SÓ à bloqueada é REMOVIDO (lista vazia significaria todas as unidades); restrito a duas fica só com a restante", () => {
  const r = separarUnidadesForaDoEscopo(bruta(), [A, C]);
  const ps = r.configuracao.gruposAutorizados[0].participantes;
  assert.equal(ps.length, 2);
  assert.ok(!ps.some((p) => p.ids.includes("5500000000302@s.whatsapp.net")), "o restrito à Beta saiu");
  assert.deepEqual(ps.find((p) => p.ids.includes("5500000000303@s.whatsapp.net")).unidades, [A], "Alfa e Beta → só Alfa");
  assert.equal(ps.find((p) => p.ids.includes("5500000000301@s.whatsapp.net")).unidades, undefined, "sem restrição segue sem restrição (só das restantes)");
});
test("IU-03 sem nenhuma unidade restante: bloqueio GERAL (a montagem continua recusada)", () => {
  const r = separarUnidadesForaDoEscopo(bruta(), []);
  assert.equal(r.configuracao.unidades.length, 0);
  assert.throws(() => validarConfiguracao({ ...r.configuracao, unidadesNaoHabilitadas: r.naoHabilitadas }));
});
test("IU-04 sem divergência nada muda; a bloqueada nunca é autorizada por estar ativa; unidade sem grupo também é isolada", () => {
  const c = bruta();
  const r = separarUnidadesForaDoEscopo(c, [A, B, C]);
  assert.equal(r.configuracao, c); assert.equal(r.bloqueadas.length, 0);
  const sg = { ...bruta(), unidades: [...bruta().unidades, { ...U("dddddddd-0000-4000-8000-0000000000b4", "Delta"), semGrupo: true }] };
  const r2 = separarUnidadesForaDoEscopo(sg, [A, B, C]);
  assert.deepEqual(r2.bloqueadas.map((b) => b.unidadeId), ["dddddddd-0000-4000-8000-0000000000b4"]);
});
test("IU-05 diagnóstico prévio: ativa fora da lista, lista sem cadastro ativo e sem política", () => {
  assert.equal(diagnosticarEscopoDaOperacao({ ativasNoBanco: ["a", "b"], listaAutorizada: ["a", "b"] }).ok, true);
  const d = diagnosticarEscopoDaOperacao({ ativasNoBanco: ["a", "n"], listaAutorizada: ["a", "z"], unidadesComPolitica: ["a"] });
  assert.equal(d.ok, false);
  assert.deepEqual(d.problemas.map((p) => p.problema).sort(), ["ATIVA_FORA_DA_LISTA", "NA_LISTA_SEM_CADASTRO_ATIVO", "SEM_POLITICA_DE_AUTONOMIA"]);
});
