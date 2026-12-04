// Gestão Crescer — modelo PURO (sem DOM): árvore e filtros, quadro do mês a partir dos cronogramas, despesas, indicadores
// da Visão Geral e a paridade da categoria da situação com o backend. Dados FICTÍCIOS.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  categoriaSituacao, indexar, arvore, cobrancasDoMes, despesasDoMes, visaoGeral, totaisContrato, pendencias, parseDinheiro, deslocarMes, fmtCnpj, situacoesUsadas,
} from "../src/gestaoCrescerModelo.js";
import { categoriaSituacao as categoriaBackend } from "../../backend/src/modules/gestao-crescer/situacao.js";

const DADOS = {
  clientes: [{ id: "c1", nome: "Cliente Norte" }, { id: "c2", nome: "Ana Teste" }],
  contratos: [
    { id: "k1", cliente_id: "c1", descricao: "Contrato 2 lojas", valor_contratado: 12000, qtd_lojas: 2 },
    { id: "k2", cliente_id: "c2", descricao: "Contrato 1 loja", valor_contratado: null, qtd_lojas: 3 },
  ],
  empresas: [
    { id: "e1", contrato_id: "k1", razao_social: "ALFA LTDA", cnpj: "11222333000181", ordem: 0 },
    { id: "e2", contrato_id: "k1", razao_social: "BETA LTDA", cnpj: "11222333000262", ordem: 1 },
    { id: "e3", contrato_id: "k2", razao_social: "GAMA EIRELI", cnpj: null, ordem: 0 },
  ],
  parcelas: [
    { id: "p1", empresa_id: "e1", numero: 1, total: 2, vencimento: "2026-11-10", valor: 3000, situacao: "PG PIX 12/11/26" },
    { id: "p2", empresa_id: "e1", numero: 2, total: 2, vencimento: "2026-12-10", valor: 3000, situacao: "BOLETO ENVIADO" },
    { id: "p3", empresa_id: "e2", numero: 1, total: 2, vencimento: "2026-11-15", valor: 3000, situacao: "ATRASADO" },
    { id: "p4", empresa_id: "e2", numero: 2, total: 2, vencimento: "2026-12-15", valor: 3000.5, situacao: null },
    { id: "p5", empresa_id: "e3", numero: 1, total: 1, vencimento: "2026-12-05", valor: 1000, situacao: "BOLETO PAGO" },
  ],
  despesas: [
    { id: "d1", mes: "2026-12-01", descricao: "Prolabore", valor_estimado: 1500.25, valor_pago: 1500.25 },
    { id: "d2", mes: "2026-12-01", descricao: "Contador", valor_estimado: 400, valor_pago: null },
    { id: "d3", mes: "2026-11-01", descricao: "Contador", valor_estimado: 400, valor_pago: 400 },
  ],
  conferencias: [{ id: "f1", status: "pendente", mes: "2026-12-01" }, { id: "f2", status: "conferida", mes: "2026-12-01" }, { id: "f3", status: "pendente", mes: "2026-11-01" }],
};

describe("Gestão Crescer — modelo", () => {
  test("categoria da situação idêntica à do backend (todas as variações da planilha)", () => {
    const textos = ["BOLETO PAGO", "BOLETO ENVIADO", "PG PIX", "ATRASADO", null, "", "  ", "PG PIX 22/07/26", "PG 18/06/26", "BOLETO PAGO 13/07", "PAGO PIX", "PAG PIX 16/07/26",
      "PAGO EM 15/04", "PG PIX MS COMERCIO", "PIX PAG EM 13/05", "BOLETO PG 11/11/26", "PG PIX EM 2X", " PAGO 23/04/2026", "PAG 15/05", "Negociação em andamento", "atrasado (cliente avisou)", "QUITADO"];
    for (const t of textos) assert.equal(categoriaSituacao(t), categoriaBackend(t), String(t));
  });

  test("árvore: subtotais, soma × contratado e lojas × empresas (sinaliza, não corrige)", () => {
    const idx = indexar(DADOS);
    const t1 = totaisContrato(idx, DADOS.contratos[0]);
    assert.equal(t1.somaParcelas, 12000.5); assert.equal(t1.diferenca, 0.5); assert.equal(t1.lojasDivergem, false);
    const t2 = totaisContrato(idx, DADOS.contratos[1]);
    assert.equal(t2.diferenca, null); assert.equal(t2.lojasDivergem, true);
    const g = arvore(DADOS);
    assert.deepEqual(g.map((x) => x.cliente.nome), ["Ana Teste", "Cliente Norte"]);
    assert.equal(g[1].contratos[0].empresas[1].subtotal, 6000.5);
  });

  test("busca por cliente, empresa e CNPJ; filtros de situação e período", () => {
    assert.equal(arvore(DADOS, { busca: "beta" })[0].contratos[0].empresas.length, 1);
    assert.equal(arvore(DADOS, { busca: "11.222.333/0002" })[0].contratos[0].empresas[0].empresa.id, "e2");
    assert.equal(arvore(DADOS, { busca: "norte" })[0].contratos[0].empresas.length, 2, "cliente casa → todas as empresas");
    const atras = arvore(DADOS, { categoria: "atrasado" });
    assert.equal(atras.length, 1); assert.deepEqual(atras[0].contratos[0].empresas.map((e) => e.parcelas.map((p) => p.id)), [["p3"]]);
    const ded = arvore({ ...DADOS, parcelas: DADOS.parcelas.map((p) => (p.id === "p1" ? { ...p, data_pagamento: "2026-11-12", data_pagamento_deduzida: true } : p)) }, { categoria: "deduzida" });
    assert.deepEqual(ded.flatMap((c) => c.contratos.flatMap((k) => k.empresas.flatMap((e) => e.parcelas.map((p) => p.id)))), ["p1"], "filtro de datas com ano deduzido");
    const dez = arvore(DADOS, { de: "2026-12", ate: "2026-12" });
    assert.equal(dez.flatMap((c) => c.contratos.flatMap((k) => k.empresas.flatMap((e) => e.parcelas))).length, 3);
  });

  test("cobranças do mês vêm dos cronogramas, ordenadas, com total e filtros", () => {
    const q = cobrancasDoMes(DADOS, "2026-12");
    assert.deepEqual(q.linhas.map((l) => l.parcela.id), ["p5", "p2", "p4"]);
    assert.equal(q.total, 7000.5);
    assert.equal(cobrancasDoMes(DADOS, "2026-12", { cliente: "ana" }).qtd, 1);
    assert.equal(cobrancasDoMes(DADOS, "2026-12", { empresa: "11222333" }).qtd, 2);
    assert.equal(cobrancasDoMes(DADOS, "2026-12", { categoria: "nao_informado" }).linhas[0].parcela.id, "p4");
    assert.equal(cobrancasDoMes(DADOS, "2026-12", { diaDe: 8, diaAte: 12 }).qtd, 1);
  });

  test("despesas do mês e visão geral (diferença projetada = previstos − despesas estimadas)", () => {
    const d = despesasDoMes(DADOS, "2026-12");
    assert.equal(d.estimado, 1900.25); assert.equal(d.pago, 1500.25);
    const v = visaoGeral(DADOS, "2026-12", "2026-12-07");
    assert.equal(v.recebimentosPrevistos, 7000.5); assert.equal(v.cobrancasMes, 3);
    assert.equal(v.pagamentosInformados, 1000); assert.equal(v.atrasoQtd, 1); assert.equal(v.atrasoValor, 3000);
    assert.equal(v.despesasEstimadas, 1900.25); assert.equal(v.despesasPagas, 1500.25);
    assert.equal(v.diferencaProjetada, 5100.25);
    assert.deepEqual(v.proximas.map((x) => x.parcela.id), ["p2", "p4"], "a partir de hoje e não pagas");
    assert.equal(v.resumoClientes[0].cliente.nome, "Cliente Norte");
    assert.equal(v.resumoClientes[0].pagoInformado, 3000);
    assert.equal(v.porCategoria.pago.valor, 1000);
  });

  test("pendências, utilitários", () => {
    assert.deepEqual(pendencias(DADOS, "2026-12").map((x) => x.id), ["f1"]);
    assert.equal(parseDinheiro("R$ 1.234,50"), 1234.5); assert.equal(parseDinheiro("36.000"), 36000); assert.equal(parseDinheiro(""), null); assert.ok(Number.isNaN(parseDinheiro("abc")));
    assert.equal(deslocarMes("2026-12", 1), "2027-01"); assert.equal(deslocarMes("2026-01", -1), "2025-12");
    assert.equal(fmtCnpj("11222333000181"), "11.222.333/0001-81");
    assert.equal(situacoesUsadas(DADOS)[0] !== undefined, true);
    assert.ok(situacoesUsadas(DADOS).includes("BOLETO PAGO"));
  });
});
