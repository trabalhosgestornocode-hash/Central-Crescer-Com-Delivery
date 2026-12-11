import test from "node:test";
import assert from "node:assert/strict";
import { composicaoDaDiferenca } from "../../src/modules/financeiro-v2/aplicacao/conciliacaoBancaria.js";

test("composição acrescenta pagamentos sem linha (com sinal) e duplicidades, sem alterar a diferença", () => {
  const s = { diferencaCentavos: -5000, explicacao: { aRegistrarCentavos: -1000 } };
  const r = composicaoDaDiferenca(s, [{ sentido: "SAIDA", valorCentavos: 300 }, { sentido: "ENTRADA", valorCentavos: 100 }], [{ sentido: "SAIDA", valorCentavos: 700, registros: [1, 2], linhasNoExtrato: 1 }]);
  assert.equal(r.explicacao.semLinhaCentavos, -200);
  assert.equal(r.explicacao.duplicidadesCentavos, -700);
  assert.equal(r.diferencaCentavos, -5000);
  assert.equal(r.explicacao.aRegistrarCentavos, -1000);
  assert.equal(r.explicacao.quantidadeSemLinha, 2);
  assert.equal(r.explicacao.quantidadeDuplicidades, 1);
  assert.equal(typeof r.explicacao.semLinhaCentavos, "number");
  assert.equal(typeof r.explicacao.duplicidadesCentavos, "number");
});
