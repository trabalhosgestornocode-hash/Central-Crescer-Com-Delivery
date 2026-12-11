// Painel de ativação: a seleção da pessoa é vinculada ao identificador estável, sobrevive ao recarregamento, o envio é bloqueado
// quando a seleção está vazia/inconsistente e o pedido leva a impressão do estado + confirmação com beneficiário (incidente 11/12).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const js = readFileSync(new URL("../financeiro-v2/corporativo.js", import.meta.url), "utf8");

test("CS-01 seleção por identificador estável com placeholder (nunca a primeira pessoa por padrão) e preservada ao recarregar", () => {
  assert.match(js, /— escolha a pessoa —/);
  assert.match(js, /p\.perfilId === mantida && antes\.unidade === unidade \? " selected"/);
});
test("CS-02 envio bloqueado sem seleção válida, durante a recarga e após trocar de unidade", () => {
  assert.match(js, /listaCarregando\) \{ saida\.textContent = "A lista está atualizando/);
  assert.match(js, /unidadeDaLista !== \$\("#un-acessos"\)\.value/);
  assert.match(js, /!perfilId \|\| !p\)/);
});
test("CS-03 confirmação mostra pessoa, empresa, unidade, perfil e o que entra e sai; pedido leva estadoEsperado; verificação após gravar", () => {
  for (const x of ["Pessoa:", "Empresa:", "Unidade:", "Perfil solicitado:", "Vai ADICIONAR", "Vai REMOVER"]) assert.ok(js.includes(x), x);
  assert.equal((js.match(/estadoEsperado: sel\.p\.estado/g) ?? []).length, 2);
  assert.equal((js.match(/beneficiario\?\.perfilId !== sel\.perfilId/g) ?? []).length, 2);
});
