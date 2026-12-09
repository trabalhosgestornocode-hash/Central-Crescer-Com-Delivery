// Visão Geral de Colaboradores: valor DESCONHECIDO nunca vira R$ 0,00. Dados 100% SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { criarCifraDeDadosPessoais } from "../../src/modules/financeiro-v2/index.js";
import { UNI_A, ctx, montar } from "./helpers/cenario.js";

const cifra = criarCifraDeDadosPessoais(randomBytes(32));
const A = ctx();

async function sem(salarios) {
  const m = montar({ cifraDeDadosPessoais: cifra }); const n = m.nucleo;
  for (const [i, sal] of salarios.entries()) {
    const col = await n.cadastrarColaborador(A, { nome: `Pessoa Sintética ${i + 1}`, admissao: "2026-01-10", chave: `p${i + 1}` });
    if (sal != null) await n.registrarContrato(A, { colaboradorId: col.id, cargo: "Atendente", salarioBaseCentavos: sal, cargaMensalHoras: 220, vigenciaInicio: "2026-01-10", fonte: "Contrato sintético", justificativa: "Contrato sintético de teste" });
    await n.registrarLotacao(A, { colaboradorId: col.id, unidadeLotacaoId: UNI_A, unidadeLotacaoNome: "Loja Sintética", vigenciaInicio: "2026-01-10", justificativa: "Lotação informada pela gestão" });
  }
  return n;
}

test("painel: ninguém com salário cadastrado => indicadores PENDENTES (null), nunca 0; custo sobre faturamento fica pendente", async () => {
  const n = await sem([null, null]);
  const p = await n.consultarPainelDeColaboradores(A, { competencia: "2026-11", faturamentoCentavos: 10000000 });
  const i = p.indicadores;
  for (const k of ["folhaContratual", "folhaPrevista", "custoHorasExtras", "adicionalNoturno", "beneficios", "encargosPatronais", "custoTotalPessoal"]) assert.equal(i[k].valorCentavos, null, `${k} deveria ser null`);
  assert.equal(i.custoSobreFaturamento.pontosBase, null);
  assert.equal(i.custoSobreFaturamento.motivo, "CUSTO_INCOMPLETO");
  assert.equal(p.divergenciasPendentes.semSalario, 2);
});

test("painel: com um salário conhecido soma só o que se sabe e marca parcial (a pessoa sem salário não vira zero escondido)", async () => {
  const n = await sem([180000, null]);
  const p = await n.consultarPainelDeColaboradores(A, { competencia: "2026-11", faturamentoCentavos: 10000000 });
  assert.equal(p.indicadores.folhaContratual.valorCentavos, 180000);
  assert.ok(p.indicadores.folhaPrevista.valorCentavos > 0);
  assert.ok(p.indicadores.folhaPrevista.parciais >= 1);
  assert.equal(p.divergenciasPendentes.semSalario, 1);
});
