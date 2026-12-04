// 04/12/2026 — Faturamento diário na Visão Geral. Dados 100% SINTÉTICOS do ambiente demonstrativo; o motor REAL calcula
// (a tela só apresenta). Nenhum valor é repartido ou presumido na tela.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import * as telas from "../financeiro-v2/telas.js";
import * as fdia from "../financeiro-v2/telasFaturamentoDiario.js";
import { criarDemo, UNIDADES } from "../../backend/scripts/fv2/demoInterface.mjs";

let demo;
const U1 = UNIDADES[0].id;
const get = async (caminho, params) => (await demo.responder(caminho, { unidade: U1, ...params }, "gestor")).corpo;
before(async () => { demo = await criarDemo(); });

test("FDT-1 a Visão Geral reserva o bloco do dia e o calendário (carregados depois, sem atrasar a tela)", async () => {
  const vg = await get("/api/fv2/visao-geral", { competencia: "2026-09" });
  const html = telas.visaoGeral(vg, { unidadeNome: "U" });
  assert.match(html, /data-faturamento-diario[ >]/);
  assert.match(html, /data-faturamento-diario-cal/);
  assert.ok(html.indexOf("data-faturamento-diario") < html.indexOf('data-evolucao-alvo="visao-geral"'));
});

test("FDT-2 consulta real do demonstrativo: dias do mês, cobertura e canais da unidade; o bloco desenha o dia e o calendário", async () => {
  const fd = await get("/api/fv2/faturamento-diario", { mes: "2026-09" });
  assert.equal(fd.mes, "2026-09");
  assert.equal(fd.dias.length, 30);
  assert.ok(fd.canais.length >= 1);
  for (const d of fd.dias) {
    assert.ok(["COMPLETO", "PARCIAL", "SEM_DADOS", "SEM_OPERACAO", "FUTURO", "ANTES_DO_CONTROLE"].includes(d.cobertura), d.cobertura);
    if (d.cobertura === "SEM_DADOS") assert.equal(d.brutoCentavos, null, "sem dados nunca é zero");
    const soma = d.canais.filter((c) => c.situacao === "DIARIO" || c.situacao === "SEM_OPERACAO").reduce((s, c) => s + c.brutoCentavos, 0);
    if (d.brutoCentavos !== null) assert.equal(d.brutoCentavos, soma, `${d.data}: total = soma dos canais com valor`);
  }
  const dia = fdia.diaInicial(fd);
  const html = fdia.blocoDoDia(fd, dia);
  assert.match(html, /Faturamento do dia/);
  assert.match(html, /data-fd-dia="[0-9-]{10}"/);
  assert.match(html, /data-fd-escolher/);
  const cal = fdia.calendarioDoMes(fd, dia);
  assert.equal((cal.match(/class="fd-cal-dia /g) ?? []).length, 30);
  assert.match(cal, /aria-pressed="true"/);
  assert.match(cal, /Média por dia completo/);
});

test("FDT-3 regras de apresentação: sem dados não vira R$ 0; parcial nomeia o canal que falta; ticket e participação do servidor", () => {
  const fd = { mes: "2026-11", hoje: "2026-12-04", resumo: { acumuladoCentavos: 1000, pedidos: 2, ticketCentavos: 500, mediaDiaCompletoCentavos: null, melhorDia: { data: "2026-11-29", brutoCentavos: 1000 }, piorDiaCompleto: null, dias: { completos: 1, parciais: 1, semDados: 28, semOperacao: 0, futuros: 0 }, porCanal: [], acumuladoIncompleto: true }, anterior: null, canais: [],
    dias: [
      { data: "2026-11-29", cobertura: "PARCIAL", brutoCentavos: 1000, pedidos: 2, ticketCentavos: 500, faltando: [{ canal: "IFOOD", rotulo: "iFood", situacao: "SEM_DADOS" }], emAndamento: false,
        canais: [{ canal: "BALCAO", rotulo: "Balcão", situacao: "DIARIO", brutoCentavos: 1000, pedidos: 2, ticketCentavos: 500, participacao: 1, fonte: "SWF 76 (dia)" }, { canal: "IFOOD", rotulo: "iFood", situacao: "SEM_DADOS", ticketCentavos: null, participacao: null }] },
      { data: "2026-11-30", cobertura: "SEM_DADOS", brutoCentavos: null, pedidos: null, ticketCentavos: null, faltando: [], emAndamento: false, canais: [{ canal: "BALCAO", rotulo: "Balcão", situacao: "SEM_DADOS", ticketCentavos: null, participacao: null }] },
    ] };
  const p = fdia.blocoDoDia(fd, "2026-11-29");
  assert.match(p, /Faturamento incompleto/);
  assert.match(p, /iFood: Sem relatório deste dia/);
  assert.match(p, /R\$ 10,00/);
  const s = fdia.blocoDoDia(fd, "2026-11-30");
  assert.match(s, /Sem dados/);
  assert.ok(!/R\$ 0,00/.test(s), "nunca R$ 0,00 para dia sem dados");
  assert.match(fdia.calendarioDoMes(fd, "2026-11-30"), /Sem dados/);
  assert.match(fdia.blocoDoDia(fd, "2026-10-05"), /não está no mês carregado/);
});

test("FDT-L iFood por loja: consolidado + Sanduíches e Saladas no dia (soma = consolidado), mês por loja e formulário de nome", async () => {
  // Demonstração com data-base 25/11: o relatório sintético do iFood traz duas lojas (ids oficiais distintos) de 17 a 20/11.
  const d2 = await criarDemo({ relogio: () => new Date("2026-11-25T15:00:00Z") });
  const fd = (await d2.responder("/api/fv2/faturamento-diario", { unidade: U1, mes: "2026-11" }, "gestor")).corpo;
  const dia = fd.dias.find((d) => d.data === "2026-11-17");
  const ifood = dia.canais.find((c) => c.canal === "IFOOD");
  assert.equal(ifood.lojas.length, 2);
  assert.equal(ifood.lojas.reduce((s, l) => s + l.brutoCentavos, 0), ifood.brutoCentavos);
  assert.deepEqual(ifood.lojas.map((l) => l.nome), ["Sanduíches", "Saladas"], "loja principal primeiro");
  const html = fdia.blocoDoDia(fd, "2026-11-17");
  assert.ok(html.includes("iFood consolidado"));
  assert.equal((html.match(/class="fd-loja"/g) ?? []).length, 2);
  assert.ok(html.includes("do iFood"));
  // Dia de UMA loja só: sem sublinhas (nada a separar), rótulo simples.
  const so = fdia.blocoDoDia(fd, "2026-11-20");
  assert.ok(!so.includes('class="fd-loja"') && !so.includes("iFood consolidado"));
  // Dia sem relatório do iFood: nunca zero, sem lojas.
  const sem = fd.dias.find((d) => d.data === "2026-11-21").canais.find((c) => c.canal === "IFOOD");
  assert.notEqual(sem.situacao, "DIARIO");
  assert.equal(sem.lojas, undefined);
  const mesHtml = fdia.calendarioDoMes(fd, "2026-11-17");
  assert.ok(mesHtml.includes("iFood por loja") && mesHtml.includes("/importacao/ifood-conciliacao/nomear-loja"));
  assert.ok(!/style="/.test(html), "sem estilo inline (CSP)");
});
