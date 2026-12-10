// 10/12 — Tela Interempresas (pura). Dados SINTÉTICOS. Confere: saldos por empresa, origem e histórico, divergência sem ajuste,
// formulários só com a permissão, movimentos consumidos fora das listas, CSV do demonstrativo e escape de texto.
import { test } from "node:test";
import assert from "node:assert/strict";
import { csvDoDemonstrativo, interempresas } from "../financeiro-v2/telasInterempresas.js";

const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const UNI_B = "bbbbbbbb-0000-4000-8000-0000000000b1";
const dados = () => ({
  itens: [
    { id: "i1", vinculoId: "11111111-0000-4000-8000-000000000001", papel: "DEVEDORA", contraparteNome: "Loja Sintética Centro", contraparteUnidadeId: UNI_B, contraparteOrganizacaoId: ORG_B,
      descricao: "VR/VT sintético <b>", dataPagamento: "2026-11-05", valorCentavos: 98760, reembolsadoCentavos: 0, saldoCentavos: 98760, situacao: "ABERTO",
      liquidacoes: [], saidaDoExtratoLigada: false, pagamentoAgrupado: { chave: "g1", quantidade: 15, totalCentavos: 98760, comprovante: "Comp. sintético" }, divergencias: [] },
    { id: "i2", vinculoId: "11111111-0000-4000-8000-000000000002", papel: "CREDORA", contraparteNome: "Loja Sintética Centro", contraparteUnidadeId: UNI_B, contraparteOrganizacaoId: ORG_B,
      descricao: "Salário sintético", dataPagamento: "2026-11-06", valorCentavos: 123452, reembolsadoCentavos: 123452, saldoCentavos: 0, situacao: "LIQUIDADO",
      liquidacoes: [{ chave: "r1", data: "2026-11-07", valorCentavos: 123452, movimentoDoExtratoLigado: "m9" }], saidaDoExtratoLigada: true, pagamentoAgrupado: null,
      divergencias: [{ tipo: "DIFERENCA_RESIDUAL", valorCentavos: 10, justificativa: "Centavos sintéticos", ajustada: false, chave: "r1" }] },
  ],
  totais: { aPagarCentavos: 98760, aReceberCentavos: 0 },
  porEmpresa: [{ contraparteUnidadeId: UNI_B, contraparteNome: "Loja Sintética Centro", aPagarCentavos: 98760, aReceberCentavos: 0, abertos: 1, liquidoCentavos: -98760 }],
  divergencias: [{ tipo: "DIFERENCA_RESIDUAL", valorCentavos: 10, justificativa: "Centavos sintéticos", ajustada: false, contraparteNome: "Loja Sintética Centro" }],
  contasAbertas: [{ id: "22222222-0000-4000-8000-000000000001", descricao: "Conta sintética", vencimento: "2026-12-15", saldoCentavos: 41000 }],
  saidasLivres: [{ id: "33333333-0000-4000-8000-000000000001", data: "2026-12-01", valorCentavos: 41000, descricao: "PIX sintético" }],
  entradasLivres: [],
  demonstrativo: { linhas: [{ data: "2026-11-05", tipo: "PAGAMENTO_PELA_OUTRA_EMPRESA", papel: "DEVEDORA", contraparteNome: "Loja Sintética Centro", descricao: "VR/VT; \"sintético\"", valorCentavos: 98760, efeitoCentavos: -98760, saldoComAEmpresaCentavos: -98760, grupo: "g1", saidaDoExtratoLigada: false }],
    saldosFinais: [{ contraparteNome: "Loja Sintética Centro", saldoCentavos: -98760, leitura: "A_PAGAR" }], observacao: "Patrimonial." },
});

test("IE-UI-1 saldos por empresa, origem, histórico e divergência sem ajuste; texto escapado", () => {
  const h = interempresas(dados(), { unidadeNome: "Loja Sintética Norte", permissoes: [] });
  assert.match(h, /Interempresas/);
  assert.match(h, /Saldo por empresa/);
  assert.match(h, /Loja Sintética Centro pagou por Loja Sintética Norte/);
  assert.match(h, /Pagamento agrupado \(15 contas/);
  assert.match(h, /Divergências residuais/);
  assert.match(h, /<strong>não<\/strong>/, "divergência aparece como NÃO ajustada");
  assert.ok(!h.includes("<b>"), "descrição escapada");
  assert.match(h, /não são faturamento, receita nem despesa operacional/);
  assert.ok(!/data-acao=/.test(h), "sem a permissão, nenhum formulário de gravação");
});

test("IE-UI-2 com a permissão: formulários com a outra empresa conhecida, contas pelo saldo, saída livre e chave nova", () => {
  const h = interempresas(dados(), { unidadeNome: "Loja Sintética Norte", permissoes: ["financeiro_v2.registrar_intercompany"] });
  assert.match(h, /data-acao="\/api\/fv2\/acoes\/interempresas\/pagamento-agrupado"/);
  assert.match(h, /data-acao="\/api\/fv2\/acoes\/interempresas\/pagamento"/);
  assert.match(h, /value="22222222-0000-4000-8000-000000000001:41000"/, "conta marcada pelo saldo do servidor");
  assert.match(h, new RegExp(`name="outraUnidade" value="${UNI_B}"`));
  assert.match(h, /33333333-0000-4000-8000-000000000001/, "saída livre oferecida");
  assert.match(h, /name="chave" value="interempresas:agr:/);
  assert.match(h, /Ligar extrato/);
  assert.doesNotMatch(h, /vincular-saida-grupo/, "grupo pago pela OUTRA empresa: a saída é do extrato dela, não é oferecida aqui");
  const d = dados(); d.itens[0] = { ...d.itens[0], papel: "CREDORA" };
  assert.match(interempresas(d, { unidadeNome: "Loja Sintética Norte", permissoes: ["financeiro_v2.registrar_intercompany"] }), /vincular-saida-grupo/, "grupo pago por ESTA empresa sem saída ligada: oferecido");
});

test("IE-UI-3 CSV do demonstrativo: separador ';', vírgula decimal, aspas escapadas e saldo final", () => {
  const csv = csvDoDemonstrativo(dados().demonstrativo);
  const linhas = csv.split("\r\n");
  assert.match(linhas[0], /^"Data";"Tipo"/);
  assert.match(linhas[1], /"-987,60"/);
  assert.match(linhas[1], /"VR\/VT; ""sintético"""/);
  assert.match(csv, /"Saldo final".*"esta empresa deve à outra"/);
  const h = interempresas(dados(), { unidadeNome: "Loja Sintética Norte" });
  assert.match(h, /download="demonstrativo-interempresas.csv"/);
});

test("IE-UI-4 vazio: sem operações, mensagens claras e nenhum erro", () => {
  const h = interempresas({}, { unidadeNome: "Loja Sintética Norte", permissoes: ["financeiro_v2.registrar_intercompany"] });
  assert.match(h, /Nenhuma operação entre empresas nesta unidade/);
  assert.match(h, /Com outra empresa do grupo/);
  assert.doesNotMatch(h, /interempresas\/reembolso/, "sem dívida conhecida não há ressarcimento a registrar");
});
