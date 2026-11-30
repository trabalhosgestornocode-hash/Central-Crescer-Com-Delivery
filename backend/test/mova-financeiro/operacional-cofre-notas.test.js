// Notas dos entregadores recebidas pelo MOVA precisam do MESMO cofre privado do agendador (caso real 30/11/2026: FV2_COFRE_INDISPONIVEL).
import test from "node:test";
import assert from "node:assert/strict";
import { criarOperacionalMova } from "../../src/modules/fv2-integracao/operacionalMova.js";

const ESCOPOS = [{ organizacaoId: "dddddddd-0000-4000-8000-0000000000a2", unidadeId: "dddddddd-0000-4000-8000-0000000a2a01" }];
const montar = (extra = {}) => {
  const recebido = [];
  const provedor = criarOperacionalMova({
    repositorio: {}, rodar: async (fn) => fn(), criarConcessoesDoRepositorio: () => ({ listar: async () => [] }),
    criarNucleoFinanceiro: (deps) => { recebido.push(deps); return {}; }, ...extra,
  });
  return { provedor, recebido };
};

test("COF-1: com cofre configurado, o núcleo do MOVA recebe o cofre das notas e nada mais de entregadores", async () => {
  const cofre = { existe: async () => true, guardar: async () => ({}) };
  const { provedor, recebido } = montar({ cofreDeNotas: cofre });
  await provedor({ identidade: "x", escopos: ESCOPOS });
  assert.deepEqual(Object.keys(recebido[0].entregadores), ["cofreDeNotas"], "sem fonte nem início: o MOVA não apura nem fecha semanas");
  assert.equal(recebido[0].entregadores.cofreDeNotas, cofre);
});

test("COF-2: sem cofre configurado, o núcleo não recebe entregadores (a nota continua recusada, falha fechada)", async () => {
  const { provedor, recebido } = montar();
  await provedor({ identidade: "x", escopos: ESCOPOS });
  assert.equal("entregadores" in recebido[0], false);
});
