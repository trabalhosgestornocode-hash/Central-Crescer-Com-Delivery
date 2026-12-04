// Financeiro 3.0 — Tesouraria central e "Situação do dinheiro" (Confirmado · Previsto · Declarado · Pendente). Dados SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { situacaoDoDinheiro, tesouraria } from "../financeiro-v2/telasTesouraria.js";

const FIN = {
  saldoBancario: { valorCentavos: 500000, situacao: "CALCULADO" }, saldoCaixaFisico: { valorCentavos: 0, situacao: "CALCULADO" },
  contasAPagar: { situacao: "CALCULADO", saldoCentavos: 120000 }, contasAReceber: { situacao: "SEM_REGISTROS", saldoCentavos: null },
  previsto30Dias: { entradasCentavos: 90000, saidasCentavos: 80000, parcial: true },
  fluxoDeCaixa: { realizadoNaCompetencia: { entradasCentavos: 70000 } }, pendencias: { movimentacoesSemVinculo: 3 },
};
const CF = { cofre: { saldoConfirmadoCentavos: 24800, depositadoCentavos: 10000, envelopesEmTransitoCentavos: 15000, envelopesEmTransitoQuantidade: 1, pendenteDeDepositoCentavos: 14800, depositosEmTransitoCentavos: 5000 },
  sangriasPendentes: { quantidade: 2, totalCentavos: 7000 }, emTransito: 1, fundoFixoConfigurado: false };
const coluna = (html, id) => html.split(`sd-coluna--${id}`)[1].split("</article>")[0];

test("SD-1 quatro colunas separadas: declarado e previsto nunca aparecem como confirmado", () => {
  const html = situacaoDoDinheiro(FIN, CF);
  for (const c of ["confirmado", "previsto", "declarado", "pendente"]) assert.match(html, new RegExp(`sd-coluna--${c}`));
  assert.match(coluna(html, "confirmado"), /Saldo bancário[\s\S]*R\$\s5\.000,00/);
  assert.match(coluna(html, "confirmado"), /Dinheiro conferido no cofre[\s\S]*R\$\s248,00/);
  assert.doesNotMatch(coluna(html, "confirmado"), /150,00/, "envelope à conferir não entra no confirmado");
  assert.match(coluna(html, "declarado"), /Envelopes à conferir[\s\S]*R\$\s150,00[\s\S]*1 envelope declarado/);
  assert.match(coluna(html, "previsto"), /Sem títulos/);
  assert.match(coluna(html, "pendente"), /Sangrias sem destino[\s\S]*R\$\s70,00[\s\S]*não são despesa/);
  assert.match(coluna(html, "pendente"), /Fundo fixo[\s\S]*Não configurado/);
  assert.match(coluna(html, "pendente"), /1 depósito em trânsito/);
});

test("SD-2 sem dados do caixa físico (consulta falhou): só as linhas financeiras; sem nada, o bloco some", () => {
  const html = situacaoDoDinheiro(FIN, null);
  assert.doesNotMatch(html, /Envelopes à conferir|Sangrias sem destino/);
  assert.match(coluna(html, "declarado"), /Nada a mostrar/);
  assert.equal(situacaoDoDinheiro(null, null), "");
});

test("SD-3 Tesouraria central: situação do dinheiro + atalhos para as telas que continuam nas rotas antigas", () => {
  const html = tesouraria({ competencia: "2026-11", financeiro: FIN, caixaFisico: CF }, { unidadeNome: "Loja Sintética" });
  assert.match(html, /<h1>Tesouraria<\/h1>/);
  for (const r of ["caixa-e-bancos", "caixa-fisico", "fluxo-de-caixa", "contas-a-pagar", "contas-a-receber"]) assert.match(html, new RegExp(`href="#/${r}"`));
});

test("SD-4 menu: grupo Tesouraria com a central e o Caixa Físico; nenhuma rota antiga some", () => {
  const html = readFileSync(new URL("../financeiro-v2/index.html", import.meta.url), "utf8");
  const tes = html.split('id="nav-tesouraria"')[1].split("</ul>")[0];
  for (const r of ["tesouraria", "caixa-e-bancos", "caixa-fisico", "fluxo-de-caixa"]) assert.match(tes, new RegExp(`data-rota="${r}"`));
  for (const r of ["lancamentos", "contas-a-pagar", "contas-a-receber", "contas-entre-empresas", "calendario", "visao-geral", "dre"]) assert.match(html, new RegExp(`data-rota="${r}"`));
  const app = readFileSync(new URL("../financeiro-v2/app.js", import.meta.url), "utf8");
  assert.match(app, /"tesouraria"/);
});
