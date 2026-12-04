// Gestão Crescer — leitor da planilha em blocos (planilha SINTÉTICA; nenhum dado real) e regras puras do serviço.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { lerRelatorio, empresaDoRotulo, contratoDoCabecalho, valorBr } from "../src/modules/gestao-crescer/leitor.js";
import { categoriaSituacao, dataPagamentoDaSituacao } from "../src/modules/gestao-crescer/situacao.js";
import { cronogramaPrevisto, dinheiro, validarCampos } from "../src/modules/gestao-crescer/service.js";
import { planilhaSintetica } from "./helpers/gestaoCrescerPlanilha.js";

describe("leitor do relatório detalhado", () => {
  const r = lerRelatorio(planilhaSintetica(), { arquivoNome: "teste.xlsx" });

  test("extrai clientes, contratos, empresas, parcelas e despesas", () => {
    assert.deepEqual(r.resumo.contagens, { clientes: 2, contratos: 2, empresas: 3, parcelas: 8, despesas: 3, linhasQuadro: 4, conferencias: r.conferencias.length });
    assert.equal(r.resumo.totais.parcelasValor, 28000.5);
    assert.equal(r.resumo.totais.mesQuadro, "2026-12");
    assert.equal(r.resumo.totais.cronogramaMesQtd, 3);
    assert.equal(r.resumo.totais.cronogramaMesValor, 11000);
    assert.equal(r.resumo.totais.quadroValor, 11800);
    assert.equal(r.resumo.totais.despesasValor, 2900.24);
    assert.equal(r.resumo.totais.diferencaProjetada, 8099.76);
  });

  test("cliente = nome usado no quadro mensal; contrato guarda o texto original, lojas e valor", () => {
    assert.deepEqual(r.clientes.map((c) => c.nome).sort(), ["CLIENTE NORTE", "FULANO"]);
    const [c1, c2] = r.contratos;
    assert.equal(c1.descricao, "LOJAS EXEMPLO NORTE - SR TESTE - Contrato 2 lojas: R$18.000,00");
    assert.equal(c1.qtd_lojas, 2); assert.equal(c1.valor_contratado, 18000); assert.equal(c1.data_contrato, null);
    assert.equal(c2.data_contrato, "2026-05-05"); assert.equal(c2.valor_contratado, 10000);
    assert.equal(c1.origem.celula, "A3");
  });

  test("empresas: razão social + CNPJ; sem CNPJ vira aviso, não erro", () => {
    assert.deepEqual(r.empresas.map((e) => [e.razao_social, e.cnpj]), [["ALFA ALIMENTOS LTDA", "11222333000181"], ["BETA COMERCIO LTDA - FILIAL", "11222333000262"], ["GAMA LANCHES EIRELI -EPP", null]]);
    assert.ok(r.avisos.some((a) => /sem CNPJ/.test(a)));
  });

  test("parcelas preservam textos originais (situação e vencimento em texto) e leem a data de pagamento", () => {
    const beta1 = r.parcelas.find((p) => p.origem.celula === "A10");
    assert.equal(beta1.vencimento_texto, "Entrada 15/10/2026");
    assert.equal(beta1.vencimento, "2026-10-15");
    assert.equal(beta1.situacao, " PAGO 20/10/2026", "espaço inicial preservado");
    assert.equal(beta1.data_pagamento, "2026-10-20");
    const beta2 = r.parcelas.find((p) => p.origem.celula === "A11");
    assert.equal(beta2.data_pagamento, "2026-11-17"); assert.equal(beta2.origem.dataPagamentoInferida, true);
    const alfa3 = r.parcelas.find((p) => p.origem.celula === "A7");
    assert.equal(alfa3.situacao, null); assert.equal(alfa3.data_pagamento, null);
    assert.equal(r.parcelas.find((p) => p.origem.celula === "A6").data_pagamento, null, "ATRASADO não tem data de pagamento");
  });

  test("conferência do quadro × cronograma preserva o original e não duplica", () => {
    const tipos = r.conferencias.map((c) => c.tipo).sort();
    assert.deepEqual(tipos, ["quadro_divergente", "quadro_sem_cronograma", "subtotal_divergente"]);
    const div = r.conferencias.find((c) => c.tipo === "quadro_divergente");
    assert.equal(div.dados.quadro.valor, 3100); assert.equal(div.dados.cronograma.valor, 3000);
    assert.equal(div.dados.quadro.razaoSocialCnpj, "BETA COMERCIO LTDA - FILIAL / 11.222.333/0002-62");
    assert.equal(r.resumo.conferenciaQuadro.conferidas, 2);
    const sub = r.conferencias.find((c) => c.tipo === "subtotal_divergente");
    assert.equal(sub.dados.subtotalPlanilha, 10000); assert.equal(sub.dados.somaParcelas, 10000.5);
  });

  test("contrato com soma diferente do contratado é sinalizado (não corrigido)", () => {
    const c = r.resumo.contratosDiferenca.find((x) => /Fulano/.test(x.descricao));
    assert.equal(c.diferenca, 0.5);
    assert.equal(r.contratos[1].valor_contratado, 10000);
  });

  test("chaves estáveis: ler o mesmo arquivo de novo gera as mesmas chaves (base da reimportação sem duplicar)", () => {
    const r2 = lerRelatorio(planilhaSintetica(), { arquivoNome: "outro-nome.xlsx" });
    for (const k of ["clientes", "contratos", "empresas", "parcelas", "despesas", "conferencias"]) {
      assert.deepEqual(r2[k].map((x) => x.chave), r[k].map((x) => x.chave), k);
      assert.equal(new Set(r[k].map((x) => x.chave)).size, r[k].length, `${k} sem chave repetida`);
    }
  });

  test("quadro sem divergências: tudo conferido", () => {
    const ok = lerRelatorio(planilhaSintetica({ quadroDivergente: false }));
    assert.equal(ok.resumo.conferenciaQuadro.conferidas, 3);
    assert.equal(ok.conferencias.filter((c) => c.tipo.startsWith("quadro")).length, 0);
  });

  test("arquivo inválido é recusado com mensagem clara", () => {
    assert.throws(() => lerRelatorio(Buffer.from("não é xlsx")), /ler o arquivo|vazia/);
  });
});

describe("regras puras", () => {
  test("categoria da situação informada", () => {
    const casos = { "BOLETO PAGO": "pago", "PG PIX 22/07/26": "pago", "PIX PAG EM 13/05": "pago", "PAGO EM 15/04": "pago", "PG PIX EM 2X": "pago",
      "BOLETO ENVIADO": "enviado", "ATRASADO": "atrasado", "": "nao_informado", [null]: "nao_informado", "NEGOCIANDO": "outro" };
    for (const [t, k] of Object.entries(casos)) assert.equal(categoriaSituacao(t === "null" ? null : t), k, t);
  });
  test("data de pagamento na situação", () => {
    assert.deepEqual(dataPagamentoDaSituacao("PG PIX 02/04/2026"), { data: "2026-04-02", inferida: false });
    assert.deepEqual(dataPagamentoDaSituacao("BOLETO PAGO 02/10", "2026-10-19"), { data: "2026-10-02", inferida: true });
    assert.deepEqual(dataPagamentoDaSituacao("PAG 15/01", "2026-12-20"), { data: "2027-01-15", inferida: true }, "virada de ano");
    assert.equal(dataPagamentoDaSituacao("PG PIX EM 2X"), null);
  });
  test("rótulos", () => {
    assert.deepEqual(empresaDoRotulo("SUBWAY X - EMPRESA Y LTDA - CNPJ:11.222.333/0002-62 (FILIAL)"), { razaoSocial: "SUBWAY X - EMPRESA Y LTDA (FILIAL)", cnpj: "11222333000262" });
    assert.deepEqual(contratoDoCabecalho("08/10//2026 - FULANO (LOJA ) - Contrato 1 Lojas: R$ 22.000,00"), { dataContrato: "2026-10-08", qtdLojas: 1, valorContratado: 22000, clienteDoTexto: "FULANO (LOJA )" });
    assert.equal(valorBr("Contrato 1 loja: R$ 12.345,67"), 12345.67);
    assert.equal(valorBr("Contrato 3 lojas: "), null);
  });
  test("cronograma: valor total dividido em centavos, resto na última; dia 31 vira o último dia do mês", () => {
    const c = cronogramaPrevisto({ quantidade: 3, primeiroVencimento: "2026-01-31", valorTotal: "1.000,00" });
    assert.deepEqual(c.map((p) => [p.numero, p.total, p.vencimento, p.valor]), [[1, 3, "2026-01-31", 333.33], [2, 3, "2026-02-28", 333.33], [3, 3, "2026-03-31", 333.34]]);
    const d = cronogramaPrevisto({ quantidade: 2, primeiroVencimento: "10/12/2026", valorParcela: 1234.5, numeroInicial: 11, totalParcelas: 12 });
    assert.deepEqual(d.map((p) => [p.numero, p.total, p.vencimento, p.valor]), [[11, 12, "2026-12-10", 1234.5], [12, 12, "2027-01-10", 1234.5]]);
    assert.throws(() => cronogramaPrevisto({ quantidade: 2, primeiroVencimento: "2026-01-01" }), /valor da parcela OU/);
  });
  test("dinheiro e validação de campos", () => {
    assert.equal(dinheiro("R$ 1.234,50", "v"), 1234.5);
    assert.equal(dinheiro("36.000", "v"), 36000);
    assert.equal(dinheiro(987.65, "v"), 987.65);
    assert.throws(() => dinheiro("abc", "Valor"), /Valor inválido/);
    assert.throws(() => validarCampos("parcela", { campos: { origem_chave: "x" } }), /não pode ser alterado/);
    assert.deepEqual(validarCampos("empresa", { campos: { cnpj: "11.222.333/0001-81" } }), { cnpj: "11222333000181" });
    assert.deepEqual(validarCampos("parcela", { campos: { situacao: " PAGO 23/04/2026" } }), { situacao: " PAGO 23/04/2026" }, "situação preservada");
    assert.throws(() => validarCampos("despesa", { campos: { descricao: "x" } }, { criacao: true }), /obrigatório|inválido/);
  });
});
