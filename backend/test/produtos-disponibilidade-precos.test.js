// Disponibilidade, planilha de preços de balcão e buffet — dados 100% sintéticos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { identificarColunas, lerLinhas, lerTabelaPeso, relacionar, duplicidades, numeroPreco, normalizarNome } from "../src/modules/produtos/precosPlanilha.js";
import { custoPorKg, analisarPorPeso } from "../src/modules/produtos/buffet.js";
import { disponibilidadeDe } from "../src/modules/produtos/disponibilidade.js";
import { montarLote, autorizarDestinos, montarRevisao, abrirPlanilha } from "../src/modules/produtos/comercial.service.js";
import { montarCatalogo } from "../src/modules/produtos/catalogoIndicadores.js";
import { diagnosticarOrganizacao } from "../src/modules/produtos/diagnostico.js";

const MATRIZ = [
  ["LOJA TESTE — PREÇOS IFOOD × BALCÃO"],
  ["Categoria", "Produto / variação", "Preço iFood (R$)", "Preço balcão (R$)*", "Tipo", "", "*Buffet", ""],
  ["Doces", "Torta de Teste", 99, 20, "Produto", "", "R$ 100,00/Kg", "Dias normais"],
  ["Doces", "Bolo — Cenoura", 99, "18,50", "Variação", "", "R$ 120,50/Kg", "Domingos"],
  ["Doces", "Suco 300ml", 99, 8, "Produto"],
  ["Doces", "Combo Zerado", 99, 0, "Produto"],
  ["Doces", "Sem Preço", 99, "", "Produto"],
  ["Doces", "Item do Buffet", 99, "Buffet", "Produto"],
  ["Extras", "Calda Extra", 99, 3, "Complemento"],
  ["Extras", "Base Monte", 99, 9, "Base de combo"],
  ["Doces", "Mousse Maracujá", 99, 12, "Produto"],
];
const P = (id, nome, extra = {}) => ({ id, nome, tamanho: null, preco_balcao: null, disponibilidade: "ativo", ...extra });
const PRODUTOS = [P("1", "TORTA DE TESTE"), P("2", "BOLO DE CENOURA", { preco_balcao: 18.5 }), P("3", "SUCO"), P("4", "CALDA EXTRA"), P("5", "BASE MONTE"),
  P("6", "MOUSSE DE MARACUJÁ"), P("7", "MOUSSE MARACUJÁ"), P("8", "TORTA DE TESTE DELIVERY"), P("9", "SUCO 500ML")];

const colunas = identificarColunas(MATRIZ);
const linhas = lerLinhas(MATRIZ, colunas);
const porNome = (l) => new Map(l.map((i) => [i.nome, i]));

test("só a coluna de balcão é preço; a do iFood nunca", () => {
  assert.equal(colunas.preco, 3);
  assert.equal(identificarColunas([["Produto", "Preço iFood (R$)"]]), null);
  assert.deepEqual(linhas.map((l) => l.preco), [20, 18.5, 8, null, null, null, 3, 9, 12]);
});

test("zero, vazio e buffet não viram preço", () => {
  const m = porNome(linhas);
  assert.equal(m.get("Combo Zerado").valor, "zero");
  assert.equal(m.get("Sem Preço").valor, "vazio");
  assert.equal(m.get("Item do Buffet").valor, "buffet");
  assert.equal(numeroPreco("1.234,50"), 1234.5);
  assert.equal(numeroPreco("a combinar"), null);
});

test("exata, sugestão, ambígua e não encontrado; delivery e tamanho diferente não casam", () => {
  const r = porNome(relacionar(linhas, PRODUTOS));
  assert.deepEqual([r.get("Torta de Teste").qualidade, r.get("Torta de Teste").produto_id, r.get("Torta de Teste").marcado], ["exata", "1", true]);
  assert.equal(r.get("Bolo — Cenoura").situacao, "sem_alteracao");
  assert.equal(r.get("Bolo — Cenoura").marcado, false);
  assert.equal(r.get("Suco 300ml").produto_id, null, "300 ml não é o suco sem medida nem o de 500 ml");
  assert.equal(r.get("Suco 300ml").qualidade, "sugestao");
  assert.equal(r.get("Mousse Maracujá").qualidade, "ambigua");
  assert.equal(r.get("Mousse Maracujá").marcado, false);
  assert.equal(r.get("Sem Preço").qualidade, "sem_correspondencia");
  assert.equal(r.get("Calda Extra").marcado, false, "complemento não é marcado sozinho");
  assert.equal(r.get("Base Monte").permitido, false, "base de combo nunca é aplicada");
});

test("duas linhas para o mesmo produto: nenhuma é aplicada sozinha; vínculo confirmado é reaproveitado", () => {
  const duas = lerLinhas([["Produto", "Preço balcão"], ["Torta de Teste", 10], ["Torta Teste", 11]], { linhaCabecalho: 0, nome: 0, preco: 1, categoria: -1, tipo: -1 });
  assert.deepEqual(relacionar(duas, PRODUTOS).map((i) => [i.qualidade, i.marcado]), [["ambigua", false], ["ambigua", false]]);
  const suco = linhas.find((l) => l.nome === "Suco 300ml");
  const [v] = relacionar([suco], PRODUTOS, { vinculos: new Map([[suco.chave, "3"]]) });
  assert.deepEqual([v.qualidade, v.produto_id, v.marcado], ["vinculo", "3", true]);
});

test("duplicidades e medidas equivalentes", () => {
  assert.equal(duplicidades(PRODUTOS).length, 1);
  assert.deepEqual(normalizarNome("Água 0,5 L").medidas, ["500ml"]);
});

test("tabela de buffet lida ao lado dos produtos, por período", () => {
  assert.deepEqual(lerTabelaPeso(MATRIZ).map((f) => [f.codigo, f.preco_kg]), [["dias_normais", 100], ["domingos", 120.5]]);
});

test("buffet: custo por kg só com rendimento em peso; sem custo fica indisponível", () => {
  assert.equal(custoPorKg(0.03, "g"), 30);
  assert.equal(custoPorKg(30, "kg"), 30);
  assert.equal(custoPorKg(30, "un"), null);
  assert.equal(custoPorKg(null, "g"), null);
  const a = analisarPorPeso({ custoKg: 30, precoKg: 120, gramas: 500 });
  assert.equal(a.cmv_pct, 25);
  assert.deepEqual([a.porcao.custo, a.porcao.venda], [15, 60]);
  assert.equal(analisarPorPeso({ custoKg: null, precoKg: 120 }).disponivel, false);
});

const UUID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("lote usa o preço da PLANILHA, nunca o do navegador; recusa repetição e linha sem preço", () => {
  const l = linhas.find((x) => x.nome === "Torta de Teste");
  const lote = montarLote({ linhas, peso: lerTabelaPeso(MATRIZ), selecao: { itens: [{ linha: l.linha, produto_id: UUID(1), preco: 1, preco_esperado: null }], peso: [{ codigo: "domingos", preco_kg: 1 }] } });
  assert.equal(lote.itens[0].preco, 20);
  assert.equal(lote.peso[0].preco_kg, 120.5);
  assert.throws(() => montarLote({ linhas, peso: [], selecao: { itens: [{ linha: l.linha, produto_id: UUID(1) }, { linha: l.linha, produto_id: UUID(1) }] } }), /mesmo produto/);
  const zero = linhas.find((x) => x.valor === "zero");
  assert.throws(() => montarLote({ linhas, peso: [], selecao: { itens: [{ linha: zero.linha, produto_id: UUID(2) }] } }), /não tem preço/);
});

test("isolamento: outra empresa só com permissão e módulo do mesmo perfil", async () => {
  const acesso = { perfilId: UUID(9) };
  const pode = { permissoes: ["produtos.editar"], modulos: ["products_cmv_v2"] };
  const base = { organizacaoId: UUID(1), pedidos: [UUID(1), UUID(2)], acesso };
  assert.deepEqual(await autorizarDestinos(base, { acessoDe: async () => pode }), [UUID(1), UUID(2)]);
  for (const resposta of [null, { ...pode, permissoes: ["produtos.ver"] }, { ...pode, modulos: [] }]) {
    await assert.rejects(autorizarDestinos(base, { acessoDe: async () => resposta }), /permissão/);
  }
  await assert.rejects(autorizarDestinos({ ...base, acesso: { perfilId: UUID(9), impersonando: true } }, { acessoDe: async () => pode }), /permissão/);
});

test("arquivo que não é .xlsx é recusado", () => {
  assert.throws(() => abrirPlanilha(Buffer.from("nome;preco").toString("base64")), /xlsx/);
});

test("disponibilidade: uma fonte só", () => {
  assert.deepEqual([{}, { pausado: true }, { ativo: false }, { ativo: false, pausado: true }].map(disponibilidadeDe), ["ativo", "pausado", "inativo", "inativo"]);
});

function grafo(produtos) {
  const m = (k) => new Map(produtos.map((p) => [p.id, p[k]]));
  const ficha = new Map(produtos.map((p) => [p.id, [{ id: `f${p.id}`, produto_id: p.id, insumo_id: "i", quantidade: 10 }]]));
  return { insumoById: new Map([["i", { id: "i", nome: "I", unidade_medida: "g", preco_unitario: 0.1 }]]), produtos, fichaByProd: ficha, nomeProdById: m("nome"),
    rendimentoById: m("rendimento"), homologacaoById: m("homologacao"), homologadoCustoById: m("homologado_custo"), homologacaoMotivoById: m("homologacao_motivo"), unidadeRendimentoById: m("unidade_rendimento") };
}

test("indicadores são do cardápio ativo; pausados e inativos são contados à parte e continuam no catálogo", () => {
  const prod = (id, extra) => ({ id, nome: `P${id}`, tipo: "outro", vendavel: true, ativo: true, pausado: false, rendimento: 1, homologacao: "pendente", ...extra });
  const g = grafo([prod("1"), prod("2", { pausado: true }), prod("3", { ativo: false })]);
  const diag = diagnosticarOrganizacao(g, { incluirInativos: true });
  const r = montarCatalogo({ grafo: g, precos: new Map(), condicoes: { configurado: false, canais: [] }, diag });
  assert.deepEqual(r.indicadores.disponibilidade, { todos: 3, ativo: 1, pausado: 1, inativo: 1 });
  assert.equal(r.indicadores.produtos, 1);
  assert.equal(r.itens.length, 3);
  assert.equal(diagnosticarOrganizacao(g).produtos.length, 2, "padrão continua sem inativos");
});

test("revisão comercial: contagens do cardápio", () => {
  const r = montarRevisao([P("1", "A", { preco_balcao: 5 }), P("2", "B"), P("3", "C", { disponibilidade: "pausado" }), P("4", "D", { disponibilidade: "inativo", homologacao: "homologada" })]);
  assert.deepEqual([r.contagens.ativos, r.contagens.ativos_com_preco, r.contagens.ativos_sem_preco, r.contagens.pausados, r.contagens.inativos, r.contagens.homologados], [2, 1, 1, 1, 1, 1]);
});
