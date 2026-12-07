import test from "node:test";
import assert from "node:assert/strict";
import {
  pct2, baseFaturamento, analiseVertical, periodoDespesas, ordenarDespesas, dre, resultadoPeriodo, despesasFiltradas,
} from "../src/gestaoCrescerFinanceiro.js";

// Dados SINTÉTICOS (repo público). Receita de 12/2026 = 1.000,00 previstos, 400,00 informados como pagos.
const HOJE = "2026-12-10";
const p = (id, valor, vencimento, situacao = null, extra = {}) => ({ id, empresa_id: "e1", numero: 1, total: 1, valor, vencimento, situacao, ...extra });
const d = (id, valor_estimado, extra = {}) => ({ id, mes: "2026-12-01", descricao: `Despesa ${id}`, valor_estimado, valor_pago: null, tipo: "fixa", created_at: `2026-12-01T00:00:0${id.length}Z`, ...extra });
const base = () => ({
  parcelas: [p("a", 600, "2026-12-05", "BOLETO PAGO", { valor_pago: 400 }), p("b", 400, "2026-12-20", "BOLETO ENVIADO"), p("c", 5000, "2026-11-05", "BOLETO PAGO")],
  despesas: [
    d("x", 283.1, { categoria: "pro_labore", valor_pago: 50.8 }),
    d("y", 100, { tipo: "administrativa", categoria: "tecnologia", valor_pago: 100 }),
    d("z", 10),
    d("w", 999, { cancelada_em: "2026-12-02", motivo_cancelamento: "teste" }),
    d("n", 77, { mes: "2026-11-01" }),
  ],
  categorias: [{ chave: "pro_labore", rotulo: "Pró-labore", grupo_dre: "pessoal" }, { chave: "tecnologia", rotulo: "Tecnologia", grupo_dre: "administrativas" }],
});

test("pct2: duas casas, base zero/negativa/indisponível → null, parte negativa mantém o sinal", () => {
  assert.equal(pct2(2723392, 9618735), 28.31);
  assert.equal(pct2(488538, 9618735), 5.08);
  assert.equal(pct2(2234854, 9618735), 23.23);
  assert.equal(pct2(100, 0), null);
  assert.equal(pct2(100, -5), null);
  assert.equal(pct2(NaN, 100), null);
  assert.equal(pct2(100, Infinity), null);
  assert.equal(pct2(-1000, 100000), -1);
});

test("base de faturamento: mesma receita do DRE, por perspectiva; nunca contratos nem recebido no lugar do previsto", () => {
  const dados = base();
  const prj = baseFaturamento(dados, { de: "2026-12", ate: "2026-12", perspectiva: "projetado" }, HOJE);
  assert.equal(prj.valor, 1000);
  assert.equal(prj.valor, dre(dados, { de: "2026-12", ate: "2026-12", modo: "projetado" }, HOJE).receita);
  assert.equal(prj.valor, resultadoPeriodo(dados, "2026-12", HOJE).receitaPrevista);
  const rea = baseFaturamento(dados, { de: "2026-12", ate: "2026-12", perspectiva: "realizado" }, HOJE);
  assert.equal(rea.valor, 400);
  assert.equal(rea.valor, dre(dados, { de: "2026-12", ate: "2026-12", modo: "realizado" }, HOJE).receita);
  assert.match(prj.rotulo, /previsto · 12\/2026/);
});

test("análise vertical projetada: % por despesa, totais, canceladas fora, cada despesa uma vez", () => {
  const dados = base();
  const a = analiseVertical(dados, { de: "2026-12", ate: "2026-12", perspectiva: "projetado", linhas: despesasFiltradas(dados, "fixa", { ym: "2026-12" }, HOJE).linhas }, HOJE);
  assert.equal(a.pctDe("x"), 28.31);
  assert.equal(a.pctDe("z"), 1);
  assert.equal(a.pctDe("w"), null, "cancelada fora da análise");
  assert.equal(a.totais.previsto, 293.1); assert.equal(a.totais.pctPrevisto, 29.31);
  assert.equal(a.totais.pago, 50.8); assert.equal(a.totais.pctPago, 5.08);
  assert.equal(a.totais.saldo, 242.3); assert.equal(a.totais.pctSaldo, 24.23);
  // consolidado: fixas + administrativas do período, sem a cancelada nem a de novembro
  assert.deepEqual(a.consolidado.fixas, { valor: 293.1, pct: 29.31 });
  assert.deepEqual(a.consolidado.administrativas, { valor: 100, pct: 10 });
  assert.equal(a.consolidado.total.valor, 393.1); assert.equal(a.consolidado.total.qtd, 3);
  // duplicata da mesma despesa na lista da tela não conta duas vezes
  const dup = analiseVertical(dados, { de: "2026-12", ate: "2026-12", linhas: [dados.despesas[0], dados.despesas[0]] }, HOJE);
  assert.equal(dup.totais.previsto, 283.1); assert.equal(dup.itens.length, 1);
  assert.equal(a.porCategoria[0].rotulo, "Pró-labore"); assert.equal(a.porCategoria[0].pct, 28.31);
  assert.deepEqual(a.ranking.map((x) => x.id), ["x", "z"]);
});

test("correspondência com o DRE: mesmo período e perspectiva → mesmo total e mesmo %", () => {
  const dados = base();
  for (const perspectiva of ["projetado", "realizado"]) {
    const a = analiseVertical(dados, { de: "2026-12", ate: "2026-12", perspectiva }, HOJE);
    const r = dre(dados, { de: "2026-12", ate: "2026-12", modo: perspectiva }, HOJE);
    assert.equal(a.consolidado.total.valor, r.despesas, perspectiva);
    const linhaPessoal = r.linhas.find((l) => l.chave === "pessoal");
    assert.equal(a.porCategoria.find((x) => x.chave === "pro_labore").pct, Math.abs(linhaPessoal.pct), perspectiva);
  }
});

test("realizado: despesa paga ÷ receita realizada; sem receita realizada → indisponível com explicação", () => {
  const dados = base();
  const a = analiseVertical(dados, { de: "2026-12", ate: "2026-12", perspectiva: "realizado" }, HOJE);
  assert.equal(a.pctDe("x"), 12.7);   // 50,80 / 400,00
  assert.equal(a.pctDe("z"), 0);
  const semReceita = { ...dados, parcelas: dados.parcelas.map((x) => ({ ...x, valor_pago: null, situacao: "BOLETO ENVIADO" })) };
  const b = analiseVertical(semReceita, { de: "2026-12", ate: "2026-12", perspectiva: "realizado" }, HOJE);
  assert.equal(b.base.disponivel, false); assert.match(b.base.motivo, /indisponível/);
  assert.equal(b.pctDe("x"), null); assert.equal(b.totais.pctPrevisto, null);
});

test("receita zero no período: '—' (null), nunca NaN/Infinity; ajuste negativo mantém sinal", () => {
  const dados = { ...base(), parcelas: [] };
  const a = analiseVertical(dados, { de: "2026-12", ate: "2026-12" }, HOJE);
  assert.equal(a.base.disponivel, false);
  for (const x of a.itens) assert.equal(x.pct, null);
  assert.ok(Object.values(a.totais).every((v) => v === null || Number.isFinite(v)));
  const aj = analiseVertical({ ...base(), despesas: [d("aj", -50)] }, { de: "2026-12", ate: "2026-12" }, HOJE);
  assert.equal(aj.pctDe("aj"), -5);
});

test("atualização: editar a despesa ou a receita muda o percentual na hora", () => {
  const dados = base();
  dados.despesas[0].valor_estimado = 500;
  assert.equal(analiseVertical(dados, { de: "2026-12", ate: "2026-12" }, HOJE).pctDe("x"), 50);
  dados.parcelas.push(p("e", 1000, "2026-12-15"));
  assert.equal(analiseVertical(dados, { de: "2026-12", ate: "2026-12" }, HOJE).pctDe("x"), 25);
});

test("período das despesas e ordenação por percentual", () => {
  const ds = base().despesas;
  assert.deepEqual(periodoDespesas("mes", "2026-12"), { de: "2026-12", ate: "2026-12" });
  assert.deepEqual(periodoDespesas("todos", "2026-12", {}, ds), { de: "2026-11", ate: "2026-12" });
  assert.deepEqual(periodoDespesas("intervalo", "2026-12", { de: "2026-12", ate: "2026-10" }), { de: "2026-10", ate: "2026-12" });
  const a = analiseVertical(base(), { de: "2026-12", ate: "2026-12" }, HOJE);
  const vivas = ds.filter((x) => x.mes === "2026-12-01");
  assert.deepEqual(ordenarDespesas(vivas, "pct", "desc", a.pctDe).map((x) => x.id).slice(0, 3), ["x", "y", "z"]);
  assert.deepEqual(ordenarDespesas(vivas, "pct", "asc", a.pctDe).map((x) => x.id).slice(0, 3), ["z", "y", "x"]);
  assert.equal(ordenarDespesas(vivas, "pct", "asc", a.pctDe).at(-1).id, "w", "sem percentual (cancelada) vai para o fim");
});
