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

test("SD-3 central Caixa e Bancos (rota tesouraria): situação do dinheiro + atalhos para as telas que continuam nas rotas antigas", () => {
  const html = tesouraria({ competencia: "2026-11", financeiro: FIN, caixaFisico: CF }, { unidadeNome: "Loja Sintética" });
  assert.match(html, /<h1>Caixa e Bancos<\/h1>/);
  assert.ok(!/[Tt]esouraria/.test(html), "o nome Tesouraria não aparece mais na tela");
  for (const r of ["caixa-fisico", "caixa-fisico[?]visao=lista", "caixa-e-bancos", "conciliacao-bancaria", "fluxo-de-caixa", "contas-entre-empresas", "contas-a-pagar", "contas-a-receber"]) assert.match(html, new RegExp(`href="#/${r}"`));
});

test("SD-4 menu (04/12): quatro grupos na ordem do dia a dia; Calendário logo abaixo de Contas a Pagar; Caixa e Bancos reúne as telas do dinheiro; nenhuma rota some", () => {
  const html = readFileSync(new URL("../financeiro-v2/index.html", import.meta.url), "utf8");
  const nav = html.slice(html.indexOf('<div class="nav-grupos">'), html.indexOf("</nav>"));
  assert.ok(!/[Tt]esouraria</.test(nav), "nenhum rótulo Tesouraria no menu");
  const titulos = [...nav.matchAll(/class="nav-titulo" id="[^"]+">([^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(titulos, ["Gestão financeira", "Controle financeiro", "Operação e automação", "Administração"]);
  // Ordem de primeiro nível (links diretos e seções que abrem) — exatamente a pedida.
  const ordem = [...nav.matchAll(/<li[^>]*>(?:<a [^>]*>([^<]+)<|<details [^>]*><summary>([^<]+))/g)].map((m) => (m[1] ?? m[2]).trim());
  const esperado = ["Visão Geral", "DRE Gerencial", "Receitas e Faturamento", "Contas a Pagar", "Calendário Financeiro", "Contas a Receber", "Caixa e Bancos", "Entregadores", "MOVA", "Importações e Conferências", "Fechamento Mensal", "Configurações"];
  const primeiroNivel = ordem.filter((t) => esperado.includes(t));
  assert.deepEqual(primeiroNivel, esperado);
  assert.ok(ordem.indexOf("Calendário Financeiro") === ordem.indexOf("Contas a Pagar") + 1, "Calendário imediatamente abaixo de Contas a Pagar");
  const caixa = nav.split('data-pai="caixa-e-bancos"')[1].split("</details>")[0];
  const sub = [...caixa.matchAll(/<a [^>]*>([^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(sub, ["Visão de Saldos", "Caixa Físico", "Envelopes e Cofre", "Extratos Bancários", "Conciliação Bancária", "Fluxo de Caixa", "Contas entre Empresas", "Despesas compartilhadas"]);
  for (const r of ["tesouraria", "caixa-fisico", "caixa-e-bancos", "conciliacao-bancaria", "fluxo-de-caixa", "contas-entre-empresas"]) assert.match(caixa, new RegExp(`data-rota="${r}"`));
  // Todas as rotas da aplicação continuam com um caminho no menu (links antigos seguem valendo).
  const app = readFileSync(new URL("../financeiro-v2/app.js", import.meta.url), "utf8");
  const rotas = JSON.parse(app.match(/const ROTAS = (\[[^\]]+\])/)[1]);
  for (const r of rotas) assert.match(nav, new RegExp(`data-rota="${r}"`), `rota ${r} no menu`);
  assert.ok(!/calend/i.test(nav.split('data-pai="caixa-e-bancos"')[1].split("</details>")[0]), "o calendário financeiro não fica escondido dentro de outra central");
});
