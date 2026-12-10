// Pendência da importação com descrição específica (dados sintéticos).
import { test } from "node:test";
import assert from "node:assert/strict";
import { descreverPendenciaCarga } from "../src/modules/produtos/pendenciasCarga.js";

test("cada código vira uma frase com o item e a linha", () => {
  const d = (codigo, detalhe) => descreverPendenciaCarga({ codigo, detalhe });
  assert.equal(d("linha_sem_quantidade", '"FERMENTO" (linha 10) sem quantidade'), "Quantidade ausente na planilha: FERMENTO (linha 10)");
  assert.equal(d("linha_com_erro_na_planilha", "MASSA X (linha 26) com erro de fórmula na planilha (#N/A)"), "Erro de fórmula na planilha: MASSA X (linha 26)");
  assert.match(d("componente_nao_encontrado", '"ITEM Y" (linha 7) não existe'), /não localizado no cadastro: ITEM Y \(linha 7\)/);
  assert.match(d("sem_rendimento", "rendimento ausente"), /Rendimento ausente/);
  assert.match(d("codigo_novo", ""), /a conferir/);
});
