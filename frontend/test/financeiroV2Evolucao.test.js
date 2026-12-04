// Rodada final (03/12/2026) — nova Visão Geral (três dimensões), DRE com abas, evolução, comparativo e painel de integridade.
// Dados 100% SINTÉTICOS do ambiente demonstrativo; o motor REAL calcula tudo (a tela só apresenta).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import * as telas from "../financeiro-v2/telas.js";
import * as evo from "../financeiro-v2/telasEvolucao.js";
import { definirFontesDaUnidade, moeda } from "../financeiro-v2/formatar.js";
import { criarDemo, UNIDADES } from "../../backend/scripts/fv2/demoInterface.mjs";

let demo;
const U1 = UNIDADES[0].id;
const get = async (caminho, params) => (await demo.responder(caminho, { unidade: U1, ...params }, "gestor")).corpo;
before(async () => { demo = await criarDemo(); });

test("EVF-1 Visão Geral: três dimensões na ordem; resumo executivo do servidor; integridade com cobertura e central de atenção", async () => {
  const vg = await get("/api/fv2/visao-geral", { competencia: "2026-09" });
  const html = telas.visaoGeral(vg, { unidadeNome: "U" });
  const i = ["vg-desempenho", "vg-financeiro", "vg-integridade"].map((id) => html.indexOf(`id="${id}"`));
  assert.ok(i[0] > 0 && i[0] < i[1] && i[1] < i[2], "desempenho → financeiro → integridade");
  assert.ok(html.indexOf('data-resumo="RECEITA_BRUTA"') < html.indexOf('id="card-faturamento-bruto"'), "resumo executivo no topo");
  for (const c of ["RECEITA_BRUTA", "DEDUCOES", "RECEITA_LIQUIDA", "CMV", "LUCRO_BRUTO", "DESPESAS_OPERACIONAIS", "RESULTADO_OPERACIONAL", "RESULTADO_LIQUIDO"]) assert.match(html, new RegExp(`data-resumo="${c}"`));
  assert.match(html, /data-evolucao-alvo="visao-geral"/);
  assert.match(html, /Cobertura das importações/);
  assert.match(html, /Central de atenção/);
  assert.match(html, /data-estado-dre="(PROVISORIA|EM_REVISAO|HOMOLOGADA)"/);
  assert.match(html, /Situação do dinheiro/);
  assert.ok(!html.includes('href="#/importacoes"'), "nenhuma ligação para rota inexistente");
});

test("EVF-2 mês sem registros: KPIs dizem 'desconhecido', nunca R$ 0,00 antes do líquido", async () => {
  const vg = await get("/api/fv2/visao-geral", { competencia: "2026-12" });
  const html = telas.visaoGeral(vg);
  assert.ok(!html.slice(0, html.indexOf('id="card-faturamento-liquido"')).includes("R$ 0,00"));
});

test("EVF-3 DRE: abas (demonstrativo ativo por padrão, os outros painéis escondidos), resumo executivo, aba pedida abre direto", async () => {
  const d = await get("/api/fv2/dre", { competencia: "2026-09" });
  const html = telas.dre(d, { unidadeNome: "U" });
  for (const [k] of telas.ABAS_DRE) assert.match(html, new RegExp(`data-dre-aba="${k}"`));
  assert.match(html, /data-dre-painel="demonstrativo">/);
  assert.match(html, /data-dre-painel="integridade" hidden/);
  assert.match(html, /data-resumo="RESULTADO_OPERACIONAL"/);
  assert.match(html, /Integridade da DRE/);
  const naIntegridade = telas.dre(d, { aba: "integridade" });
  assert.match(naIntegridade, /data-dre-painel="integridade">/);
  assert.match(naIntegridade, /data-dre-painel="demonstrativo" hidden/);
  assert.match(telas.dre(d, { aba: "inexistente" }), /data-dre-painel="demonstrativo">/);
});

test("EVF-4 evolução e comparativo: meses do servidor, variações com sinal, mês sem dados sem barra nem zero", async () => {
  const ev = await get("/api/fv2/evolucao", { competencia: "2026-09", meses: "3" });
  assert.deepEqual(ev.meses.map((m) => m.competencia), ["2026-07", "2026-08", "2026-09"]);
  const gr = evo.graficoEvolucao(ev);
  assert.match(gr, /<svg class="grafico-evolucao"/);
  assert.match(gr, /jul\/26/);
  assert.match(gr, /Ver os números do gráfico/);
  const cm = evo.comparativoMensal(ev);
  assert.match(cm, /Margem operacional/);
  for (const m of ev.meses) for (const l of m.linhas) if (l.valorCentavos !== null) assert.ok(cm.includes(moeda(l.valorCentavos)), `${m.competencia} ${l.codigo}`);
  assert.match(evo.variacao({ centavos: 500, centesimosDePonto: 5000 }), /var--bom[^>]*>\+50,00%/);
  assert.match(evo.variacao({ centavos: -500, centesimosDePonto: -2500 }), /var--ruim/);
  assert.match(evo.variacao(null), /var--nd/);
  const vazio = evo.graficoEvolucao({ meses: [{ competencia: "2026-01", linhas: [], grafico: { bruto: null, resultado: null }, semRegistros: true }] });
  assert.match(vazio, /sem dados/);
  assert.ok(!vazio.includes("R$ 0,00"));
});

test("EVF-5 integridade: situações rotuladas, origem para a central certa (SAIPOS → SWF na unidade com SWF), detalhes com Revisar", () => {
  const integ = {
    estado: "PROVISORIA", motivoDoEstado: "Competência aberta", contagem: { PRESENTE: 1, AUSENCIA_ESPERADA: 1, AUSENCIA_COMPROVADA: 0, INDISPONIVEL: 0, REVISAR: 2 }, observacao: "x",
    itens: [
      { codigo: "FATURAMENTO_BALCAO", grupo: "COBERTURA", titulo: "Faturamento — Balcão", situacao: "REVISAR", mensagem: "só até 23/11", origem: { rota: "#/saipos?aba=importacoes", rotulo: "Importações" }, valorCentavos: 100 },
      { codigo: "ROYALTIES", grupo: "FRANQUIA", titulo: "Royalties", situacao: "AUSENCIA_ESPERADA", mensagem: "não se aplica", origem: null },
      { codigo: "INCONSISTENCIAS", grupo: "QUALIDADE", titulo: "Lançamentos inconsistentes", situacao: "REVISAR", mensagem: "2", origem: { rota: "#/conferencias", rotulo: "Central" }, detalhes: [{ lancamentoId: "abc", descricao: "Erro de digitação", valorCentavos: -100, data: "2026-11-10" }] },
      { codigo: "PESSOAL", grupo: "DESPESAS", titulo: "Pessoal", situacao: "PRESENTE", mensagem: "ok", origem: null },
    ],
  };
  definirFontesDaUnidade({ sistemaDeLoja: "SAIPOS", plataformas: [] });
  const p = evo.painelIntegridade(integ);
  assert.match(p, /Não se aplica/);
  assert.match(p, /href="#\/saipos\?aba=importacoes"/);
  assert.match(p, /revisar=LANCAMENTO:abc/);
  definirFontesDaUnidade({ sistemaDeLoja: "SWF", plataformas: [] });
  assert.match(evo.painelIntegridade(integ), /href="#\/swf\?aba=importacoes"/);
  definirFontesDaUnidade(null);
  const atencao = evo.centralDeAtencao(integ, [{ mensagem: "Proposta pendente" }]);
  assert.equal((atencao.match(/data-situacao="REVISAR"/g) ?? []).length, 2, "só os itens a revisar");
  assert.match(atencao, /Proposta pendente/);
  assert.match(evo.seloEstadoDre(integ), /DRE provisória/);
  assert.match(evo.painelIntegridade(null), /não está disponível/);
});
