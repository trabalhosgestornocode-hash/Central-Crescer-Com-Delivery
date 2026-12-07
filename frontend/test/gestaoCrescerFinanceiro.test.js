import test from "node:test";
import assert from "node:assert/strict";
import {
  estadoParcela, saldoDe, carteira, resultadoPeriodo, estadoDespesa, despesasFiltradas, sugerirCategoria,
  centralAtencao, dre, compararDre, periodo, periodoAnterior, indicadoresComerciais, serieMensal, mesesEntre,
} from "../src/gestaoCrescerFinanceiro.js";
import { indexar, arvore, despesasDoMes } from "../src/gestaoCrescerModelo.js";

const HOJE = "2026-12-10";
const p = (id, valor, vencimento, situacao = null, extra = {}) => ({ id, empresa_id: "e1", numero: 1, total: 1, valor, vencimento, situacao, ...extra });

test("parcela: BOLETO PAGO e PG PIX são pagos; BOLETO ENVIADO e vazio não", () => {
  assert.equal(estadoParcela(p("a", 100, "2026-11-01", "BOLETO PAGO"), HOJE).estado, "pago");
  assert.equal(estadoParcela(p("a", 100, "2026-11-01", "PG PIX 22/07/26"), HOJE).estado, "pago");
  assert.equal(estadoParcela(p("a", 100, "2026-11-01", "BOLETO ENVIADO"), HOJE).estado, "vencido");
  assert.equal(estadoParcela(p("a", 100, "2026-12-20", "BOLETO ENVIADO"), HOJE).estado, "a_vencer");
  const vazia = estadoParcela(p("a", 100, "2026-11-01", ""), HOJE);
  assert.equal(vazia.estado, "desconhecido", "vencida sem situação NÃO é inadimplência confirmada");
  assert.equal(vazia.pendente, 10000);
  assert.equal(estadoParcela(p("a", 100, "2026-11-01", "ATRASADO"), HOJE).estado, "vencido");
  assert.equal(estadoParcela(p("a", 100, null, ""), HOJE).estado, "desconhecido");
});

test("parcela: pagamento parcial só quando informado; nunca duplica nem inventa", () => {
  const e = estadoParcela(p("a", 1000, "2026-11-01", "BOLETO ENVIADO", { valor_pago: 400 }), HOJE);
  assert.deepEqual([e.pago, e.pendente, e.parcial, e.estado], [40000, 60000, true, "vencido"]);
  // valor_pago informado prevalece sobre a situação "pago" (não conta o valor cheio)
  const f = estadoParcela(p("a", 1000, "2026-11-01", "BOLETO PAGO", { valor_pago: 300 }), HOJE);
  assert.equal(f.pago, 30000); assert.equal(f.pendente, 70000);
  // excedente sinalizado, não abate outra parcela
  const g = estadoParcela(p("a", 100, "2026-11-01", null, { valor_pago: 150 }), HOJE);
  assert.deepEqual([g.pendente, g.excedente, g.estado], [0, 5000, "pago"]);
});

test("saldo consolidado com valores grandes, centavos exatos", () => {
  const ps = [p("1", 100000000, "2026-01-01", "PG PIX"), p("2", 0.1, "2027-01-01"), p("3", 0.2, "2026-01-01", "ATRASADO"), p("4", 12345678.9, "2026-02-01")];
  const s = saldoDe(ps, HOJE);
  assert.equal(s.total, 112345679.2);
  assert.equal(s.pago, 100000000);
  assert.equal(s.pendente, 12345679.2);
  assert.equal(s.vencido, 0.2); assert.equal(s.aVencer, 0.1); assert.equal(s.desconhecido, 12345678.9);
  assert.equal(s.qtdPagas + s.qtdPendentes, 4);
  assert.equal(s.qtdVencidas, 1);
});

const base = () => ({
  clientes: [{ id: "c1", nome: "Cliente A" }],
  contratos: [{ id: "k1", cliente_id: "c1", descricao: "K1", valor_contratado: 300, data_contrato: "2026-12-02" }, { id: "k2", cliente_id: "c1", descricao: "K2", valor_contratado: null }],
  empresas: [{ id: "e1", contrato_id: "k1", razao_social: "Emp 1" }, { id: "e2", contrato_id: "k2", razao_social: "Emp 2" }],
  parcelas: [
    p("p1", 100, "2026-11-05", "BOLETO PAGO", { data_pagamento: "2026-12-03" }),
    p("p2", 100, "2026-12-05", "PG PIX"),
    p("p3", 150, "2026-12-15", "BOLETO ENVIADO"),
    { ...p("p4", 50, "2026-12-01", "BOLETO ENVIADO", { valor_pago: 20, data_pagamento: "2026-12-02" }), empresa_id: "e2" },
  ],
  despesas: [
    { id: "d1", mes: "2026-12-01", descricao: "Contador", valor_estimado: 80, valor_pago: 80, data_pagamento: "2026-12-05", tipo: "fixa", categoria: "contabilidade" },
    { id: "d2", mes: "2026-12-01", descricao: "Sistema X", valor_estimado: 40, tipo: "administrativa", categoria: null, vencimento: "2026-12-01" },
    { id: "d3", mes: "2026-12-01", descricao: "Cancelada", valor_estimado: 999, tipo: "administrativa", cancelada_em: "2026-12-04", motivo_cancelamento: "x" },
    { id: "d4", mes: "2026-12-01", descricao: "Antiga paga", valor_estimado: 30, situacao: "PAGO", tipo: "fixa", categoria: "outras" },
  ],
  categorias: [{ chave: "contabilidade", rotulo: "Contabilidade", grupo_dre: "administrativas" }, { chave: "outras", rotulo: "Outras", grupo_dre: "outras" }, { chave: "tributos", rotulo: "Tributos", grupo_dre: "deducoes" }],
  conferencias: [],
});

test("carteira: contratado × soma das parcelas ficam separados", () => {
  const k = carteira(base(), HOJE);
  assert.equal(k.valorContratado, 300);
  assert.equal(k.somaParcelas, 400);
  assert.equal(k.contratosSemValor, 1);
  assert.equal(k.diferencaContratadoParcelas, -50);   // k1: 300 contratado × 350 de parcelas
  assert.equal(k.pago, 220); assert.equal(k.pendente, 180);
  assert.equal(k.vencido, 30); assert.equal(k.aVencer, 150);
});

test("resultado do período: competência × caixa; canceladas fora; administrativa e fixa uma vez cada", () => {
  const x = resultadoPeriodo(base(), "2026-12", HOJE);
  assert.equal(x.receitaPrevista, 300);
  assert.equal(x.recebidoDoMes, 120);          // p2 inteira + 20 de p4
  assert.equal(x.recebidoCaixa, 120);          // p1 (pago em dez, venc. nov) + p4 parcial
  assert.equal(x.parcelasPagasSemData, 1);     // p2: PG PIX sem data → fora do caixa
  assert.equal(x.despesasFixas, 110); assert.equal(x.despesasAdministrativas, 40);
  assert.equal(x.resultadoProjetado, 150);
  assert.equal(x.despesasPagasCaixa, 80);
  assert.equal(x.resultadoCaixa, 40);
  assert.equal(x.caixaIncompleto, true);
  assert.equal(despesasDoMes(base(), "2026-12").estimado, 150, "cancelada fora dos totais legados também");
});

test("despesas: estados, filtros e totais", () => {
  const d = base();
  assert.equal(estadoDespesa(d.despesas[0], HOJE).estado, "paga");
  assert.equal(estadoDespesa(d.despesas[1], HOJE).estado, "vencida");
  assert.equal(estadoDespesa(d.despesas[2], HOJE).estado, "cancelada");
  assert.equal(estadoDespesa(d.despesas[3], HOJE).estado, "paga_sem_valor");
  assert.equal(estadoDespesa({ valor_estimado: 100, valor_pago: 30, vencimento: "2027-01-01" }, HOJE).estado, "parcial");
  const adm = despesasFiltradas(d, "administrativa", { ym: "2026-12" }, HOJE);
  assert.equal(adm.linhas.length, 2); assert.equal(adm.qtd, 1); assert.equal(adm.previsto, 40); assert.equal(adm.qtdCanceladas, 1);
  assert.equal(despesasFiltradas(d, "fixa", { categoria: "__sem" }, HOJE).linhas.length, 0);
  assert.equal(despesasFiltradas(d, "fixa", { busca: "contad" }, HOJE).linhas.length, 1);
  // transferir de aba = mudar o tipo: continua contando uma vez
  d.despesas[1].tipo = "fixa";
  assert.equal(resultadoPeriodo(d, "2026-12", HOJE).despesasPrevistas, 150);
});

test("sugestão de categoria: só com certeza; dúvida fica pendente", () => {
  assert.equal(sugerirCategoria("Honorários contador dez"), "contabilidade");
  assert.equal(sugerirCategoria("DAS Simples Nacional"), "tributos");
  assert.equal(sugerirCategoria("Pró-labore sócio"), "pro_labore");
  assert.equal(sugerirCategoria("Coisa genérica"), null);
  assert.equal(sugerirCategoria(""), null);
});

test("DRE projetado: estrutura, sinais, margens e nada duplicado", () => {
  const x = dre(base(), { de: "2026-12", ate: "2026-12", modo: "projetado" }, HOJE);
  const L = Object.fromEntries(x.linhas.map((l) => [l.chave, l]));
  assert.equal(L.receita_bruta.valor, 300);
  assert.equal(L.administrativas.valor, -80);
  assert.equal(L.sem_categoria.valor, -40);
  assert.equal(L.outras.valor, -30);
  assert.equal(L.resultado_gerencial.valor, 150);
  assert.equal(x.resultado, resultadoPeriodo(base(), "2026-12", HOJE).resultadoProjetado, "DRE projetado = resultado do período");
  assert.equal(x.qtdDespesas, 3, "cancelada fora; cada despesa uma vez");
  assert.equal(x.margens.gerencial, 50);
  assert.equal(L.receita_bruta.itens.length, 3);
  assert.ok(x.avisos.some((a) => /VENCIMENTO/.test(a)));
});

test("DRE caixa e realizado: avisa dado insuficiente", () => {
  const cx = dre(base(), { de: "2026-12", ate: "2026-12", modo: "caixa" }, HOJE);
  assert.equal(cx.receita, 120);
  assert.equal(cx.despesas, 80);
  assert.ok(cx.avisos.some((a) => /sem data/.test(a)));
  const re = dre(base(), { de: "2026-12", ate: "2026-12", modo: "realizado" }, HOJE);
  assert.equal(re.receita, 120); assert.equal(re.despesas, 80);
  const vazio = dre(base(), { de: "2020-01", ate: "2020-01", modo: "caixa" }, HOJE);
  assert.equal(vazio.insuficiente, true);
  const tri = dre(base(), { de: "2026-10", ate: "2026-12", modo: "projetado" }, HOJE);
  assert.deepEqual(tri.mesesSemDespesa, ["2026-11"], "novembro tem receita e nenhuma despesa → aviso");
  assert.ok(tri.avisos.some((a) => /superestimado/.test(a)));
  const cmp = compararDre(dre(base(), { de: "2026-12", ate: "2026-12" }, HOJE), re);
  assert.equal(cmp.find((l) => l.chave === "receita_bruta").diferenca, 180);
});

test("períodos: trimestre, semestre, ano, personalizado e anterior", () => {
  assert.deepEqual(periodo("trimestre", "2026-11"), { de: "2026-10", ate: "2026-12" });
  assert.deepEqual(periodo("semestre", "2026-03"), { de: "2026-01", ate: "2026-06" });
  assert.deepEqual(periodo("ano", "2026-03"), { de: "2026-01", ate: "2026-12" });
  assert.deepEqual(periodo("personalizado", "2026-03", "2026-05", "2026-02"), { de: "2026-02", ate: "2026-05" });
  assert.deepEqual(periodoAnterior({ de: "2026-01", ate: "2026-03" }), { de: "2025-10", ate: "2025-12" });
  assert.equal(mesesEntre("2025-11", "2026-02").length, 4);
});

test("central de atenção e drill-down; indicadores; série", () => {
  const d = base();
  d.parcelas.push(p("p5", 70, "2026-10-01", ""), p("p6", 10, "2026-10-01", "ATRASADO", { data_pagamento_deduzida: true, data_pagamento: "2026-10-02" }));
  const itens = centralAtencao(d, "2026-12", HOJE);
  const k = Object.fromEntries(itens.map((i) => [i.chave, i]));
  assert.equal(k.desconhecidas.qtd, 1); assert.equal(k.desconhecidas.valor, 70);
  assert.equal(k.vencidas_confirmadas.qtd, 1);
  assert.equal(k.desp_sem_categoria.qtd, 1);
  assert.equal(k.desp_pagas_sem_valor.qtd, 1);
  assert.equal(itens[0].nivel, "alto");
  // drill-down: o predicado de estado filtra a árvore
  const g = arvore(d, { predicado: (x) => estadoParcela(x, HOJE).estado === "desconhecido" }, indexar(d));
  assert.equal(g[0].contratos[0].empresas[0].parcelas.length, 1);
  const ind = indicadoresComerciais(d, "2026-12", HOJE);
  assert.equal(ind.novosContratos, 1); assert.equal(ind.contratosDivergentes, 1);
  assert.equal(serieMensal(d, "2026-12", 6, HOJE).length, 6);
});
