// 06/12/2026 — Central de Conciliação Bancária Inteligente 2.0 (telas puras). Dados 100% SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as cb from "../financeiro-v2/telasConciliacaoBancaria.js";
import { fechamentoDoMes } from "../financeiro-v2/telasFechamentoMes.js";

const TODAS = ["conciliar", "aprovar", "vincular_pagamento"].map((p) => `financeiro_v2.${p}`);
const linha = (o) => ({ propostaId: `ref-${o.n}`, data: "2026-11-10", ordem: o.n, sentido: "SAIDA", valorCentavos: 1000, historico: "PIX", favorecido: null, situacao: "PENDENTE_REGISTRO", rotuloSituacao: "A registrar", candidatos: [], sugestaoClassificacao: "OUTROS", ...o });
const dados = () => ({
  conta: { id: "ref-conta", nome: "Banco Sintético" }, contas: [{ id: "ref-conta", nome: "Banco Sintético" }], periodo: { inicio: "2026-11-01", fim: "2026-11-30" }, filtros: {},
  saldos: { inicialOficialCentavos: 150000, inicialRegistradoCentavos: 150000, finalOficialCentavos: 420000, finalRegistradoCentavos: 910000, diferencaCentavos: -490000, origemDoSaldoRegistrado: "SALDO_INFORMADO_MAIS_MOVIMENTACOES", dataFinalOficial: "2026-11-30" },
  resumo: { linhas: { quantidade: 4, valorCentavos: 0 }, conciliadas: { quantidade: 1, valorCentavos: 0 }, registradasSemConciliacao: { quantidade: 0, valorCentavos: 0 }, pendentesDeRegistro: { quantidade: 2, valorCentavos: 0 }, creditosSemClassificacao: { quantidade: 0, valorCentavos: 0 }, debitosSemClassificacao: { quantidade: 0, valorCentavos: 0 },
    porClasse: Object.fromEntries(["COMPROVADA", "PROVAVEL", "AMBIGUA", "AGRUPADA", "DIVERGENTE"].map((k) => [k, { quantidade: 0, valorCentavos: 0 }])) },
  indicadores: { entradasCentavos: 7777700, saidasCentavos: 333300, conciliadas: { quantidade: 1, valorCentavos: 500 }, pendentes: { quantidade: 3, valorCentavos: 900 }, comprovadas: 0, provaveis: 24, definicoes: { conciliadas: "def c", pendentes: "def p" } },
  linhas: [
    linha({ n: 3, data: "2026-11-25", valorCentavos: 333300, historico: "TRANSFERENCIA ENTRE CONTAS" }),
    linha({ n: 1, data: "2026-11-04", sentido: "ENTRADA", valorCentavos: 900000, historico: "CRED PIX MP ALIMENTOS" }),
    linha({ n: 2, data: "2026-11-05", sentido: "ENTRADA", valorCentavos: 50000, historico: "CRED 99 TECNOLOGIA LTDA" }),
    linha({ n: 4, data: "2026-11-06", situacao: "CONCILIADA", rotuloSituacao: "Conciliada", favorecido: "FORNECEDOR \"A\"; LTDA", vinculo: { em: "2026-12-01T10:00:00Z" } }),
  ],
  totalLinhas: 4, classificacoes: { OUTROS: "Outros" }, atualizadoEm: "2026-12-06T12:30:00Z",
  transferenciasEEstornos: { pares: [], transferenciasSemPar: [{ linha: { propostaId: "ref-3", data: "2026-11-25", sentido: "SAIDA", valorCentavos: 333300, historico: "TRANSFERENCIA ENTRE CONTAS" }, aviso: "x" }], aviso: "Pares são indícios: a titularidade da outra conta não é presumida." },
});

test("2.0 tela: cabeçalho com cobertura, indicadores com definição, seis abas, próxima pendência e exportar", () => {
  const html = cb.conciliacaoBancaria(dados(), { permissoes: TODAS, unidadeNome: "Loja Sintética", aba: "transferencias" });
  assert.ok(html.includes("Loja Sintética") && html.includes("Banco Sintético") && html.includes("competência 11/2026"));
  assert.ok(html.includes("1 de 4 linha(s) resolvidas (25%)"));
  assert.ok(html.includes("Saldo inicial registrado") && html.includes("saldo informado da conta + movimentações"));
  for (const aba of ["Visão Geral", "Pagamentos", "Recebimentos", "Conciliação Agrupada", "Transferências e Estornos", "Histórico"]) assert.ok(html.includes(aba), aba);
  assert.ok(/data-cb-painel="transferencias" [^>]*role="tabpanel"[^>]*aria-labelledby="cb-aba-transferencias">/.test(html), "aba escolhida visível");
  assert.ok(/data-cb-painel="visao"[^>]* hidden/.test(html), "as outras ficam ocultas");
  assert.ok(html.includes('data-detalhe="cb-linha:ref-1"'), "próxima pendência = a mais antiga pendente");
  assert.ok(html.includes("data-cb-exportar"));
  assert.ok(html.includes("não é presumida") && html.includes("Transferências sem par nesta conta"));
  assert.ok(!/style="/.test(html) && !/<script/i.test(html));
});

test("2.0 recebimentos por origem (só organiza a leitura) e ordenação", () => {
  const html = cb.conciliacaoBancaria(dados(), { permissoes: [], aba: "recebimentos" });
  assert.ok(html.includes("Mercado Pago") && html.includes("99Food"));
  assert.ok(html.includes("não é receita nova"));
  assert.deepEqual(cb.ordenarLinhas(dados().linhas, "valor-desc").map((l) => l.valorCentavos), [900000, 333300, 50000, 1000]);
  assert.deepEqual(cb.ordenarLinhas(dados().linhas, "data").map((l) => l.propostaId), ["ref-1", "ref-2", "ref-4", "ref-3"]);
  assert.equal(cb.origemDoCredito("PIX RECEBIDO IFOOD.COM AGENCIA"), "iFood");
});

test("2.0 CSV: aspas e ponto e vírgula escapados, valores em reais com sinal", () => {
  const csv = cb.csvDasLinhas(dados());
  const linhas = csv.split("\r\n");
  assert.equal(linhas.length, 5);
  assert.ok(linhas[0].startsWith('"Data";"Sentido";"Valor"'));
  assert.ok(csv.includes('"FORNECEDOR ""A""; LTDA"'));
  assert.ok(csv.includes('"-3333,00"'));
});

test("2.0 painel: sugestões explicadas (a favor, contra, diferença, pontuação que não é probabilidade), bloqueados e combinação exata", () => {
  const cand = { id: "ref-t1", tipo: "OBRIGACAO", contraparteNome: "Papelaria Sintética", descricao: "Papel", saldoCentavos: 1200, valorCentavos: 1200, data: "2026-11-19" };
  const d = {
    conta: { id: "ref-conta", nome: "Banco" }, classificacoes: {}, documentos: [],
    linha: { ...linha({ n: 9, situacao: "REGISTRADA", rotuloSituacao: "Registrada", valorCentavos: 2000 }), movimentacao: { id: "ref-mov", data: "2026-11-19", valorCentavos: 2000, fonte: "UNICRED", situacaoConciliacao: "NAO_CONCILIADA", pagamentos: [] } },
    inteligencia: {
      pagamentos: null,
      titulos: { nivel: "DIVERGENTE", rotulo: "Divergente", motivo: "O favorecido confere, mas o valor não.", aviso: "A pontuação só ordena os candidatos: não é probabilidade de acerto.",
        sugestoes: [{ id: "ref-t1", pontuacao: 31, diferencaCentavos: 800, diferencaDias: 0, principal: false, candidato: cand, favoraveis: [{ texto: "Favorecido confere" }], contrarias: [{ texto: "Valor diferente" }] }],
        bloqueados: [{ id: "ref-x", candidato: { ...cand, id: "ref-x" }, restricoes: [{ texto: "Já está vinculado a outra linha do extrato" }] }], outrosCandidatos: 0 },
      combinacoes: { combinacoes: [{ ids: ["ref-t1", "ref-t2"], itens: [cand, { ...cand, id: "ref-t2", descricao: "Caneta", valorCentavos: 800 }], somaCentavos: 2000 }], limiteAtingido: false },
      acoes: [{ codigo: "BAIXAR_AGRUPADO", efeito: "Baixa várias contas com esta saída, só com soma exata e confirmação." }],
    },
  };
  const html = cb.detalheDaLinha(d, { permissoes: TODAS });
  assert.ok(html.includes("✓ Favorecido confere") && html.includes("✗ Valor diferente"));
  assert.ok(html.includes("não é probabilidade"));
  assert.ok(html.includes("Já está vinculado a outra linha do extrato"));
  assert.ok(html.includes('data-detalhe="vinculo:ref-t1|ref-mov"'), "baixa só pela prévia existente");
  assert.equal((html.match(/data-cb-agrupar value="ref-t[12]" checked/g) ?? []).length, 2);
  assert.ok(html.includes('data-cb-previa-agrupada="ref-mov"'));
  assert.ok(!cb.detalheDaLinha(d, { permissoes: [] }).includes("data-cb-previa-agrupada"), "sem permissão, sem baixa");
});

test("2.0 painel de fechamento leva direto à lista pendente da conta; CSS sem marcador de conflito", () => {
  const html = fechamentoDoMes({ competencia: "2026-11", contagem: {}, areas: [{ codigo: "CONCILIACOES", titulo: "Conciliações", estado: "PENDENTE", resumo: "3 linha(s)", destino: { rota: "conciliacao-bancaria", filtro: { situacao: "PENDENTES" } },
    itens: [{ descricao: "Unicred: 3 linha(s) do extrato a conferir", rota: { rota: "conciliacao-bancaria", filtro: { conta: "ref-c", situacao: "PENDENTES" } } }] }] });
  assert.ok(html.includes('href="#/conciliacao-bancaria?competencia=2026-11&amp;conta=ref-c&amp;situacao=PENDENTES"'));
  const css = readFileSync(new URL("../financeiro-v2/fv2.css", import.meta.url), "utf8");
  assert.ok(!/^(<{7}|={7}|>{7})/m.test(css));
  const app = readFileSync(new URL("../financeiro-v2/app.js", import.meta.url), "utf8");
  assert.ok(app.includes("data-cb-aba") && app.includes("cb.csvDasLinhas(") && app.includes('estado.rota === "conciliacao-bancaria" && consulta'));
});

test("2.0 lista: a sugestão principal (quem, quanto, quando, diferença e outros candidatos) aparece na linha pendente de vínculo", () => {
  const d = dados();
  d.linhas = [{ ...linha({ n: 9, data: "2026-11-19", valorCentavos: 12000, situacao: "PENDENTE_VINCULO", rotuloSituacao: "Pagamento existente a conferir" }), classe: "AMBIGUA",
    candidatos: [
      { id: "c1", data: "2026-11-19", valorCentavos: 12000, descricao: "Compra de bebidas", pagamentos: [{ contraparte: "Fornecedor Sintético" }], diferencaCentavos: 0 },
      { id: "c2", data: "2026-11-19", valorCentavos: 8000, descricao: "Outro", pagamentos: [{ contraparte: "Outro" }], diferencaCentavos: 4000 },
    ] },
  { ...linha({ n: 10, valorCentavos: 500 }), situacao: "REGISTRADA", candidatos: [{ id: "x", data: "2026-11-10", valorCentavos: 500, descricao: "não deve aparecer", pagamentos: [] }] }];
  const html = cb.conciliacaoBancaria(d, { permissoes: TODAS, unidadeNome: "Loja Sintética" });
  assert.ok(html.includes("→ Fornecedor Sintético") && html.includes("+1 candidato(s)"), "sugestão principal e quantidade de outros candidatos");
  assert.ok(!html.includes("não deve aparecer"), "só linhas pendentes de vínculo mostram candidato na lista");
});

test("2.0 detalhe: operação entre empresas em aberto aparece como sugestão explicada, com a ação só de conferência", () => {
  const sug = { nivel: "PROVAVEL", rotulo: "Provável", motivo: "Só valor e data conferem.", sugestoes: [{ id: "ic1", pontuacao: 37, favoraveis: [{ codigo: "VALOR_IGUAL", texto: "Mesmo valor", peso: 25 }], contrarias: [], restricoes: [], diferencaCentavos: 0, diferencaDias: 4, principal: true,
    candidato: { id: "ic1", tipo: "RECEBIVEL", contraparteNome: "Empresa Irmã Sintética", descricao: "Distribuidora paga pela outra empresa", valorCentavos: 649560, saldoCentavos: 649560, data: "2026-09-10" } }], aviso: "A pontuação só ordena." };
  const html = cb.detalheDaLinha({ linha: linha({ n: 7, sentido: "ENTRADA", valorCentavos: 649560 }), conta: { id: "c", nome: "Banco Sintético" }, classificacoes: {}, documentos: [], sugeridos: { obrigacoes: [], recebiveis: [] },
    inteligencia: { pagamentos: null, titulos: null, combinacoes: null, entreEmpresas: sug, acoes: [{ codigo: "CONFERIR_REEMBOLSO_ENTRE_EMPRESAS", rota: null, efeito: "Conferir em Contas entre Empresas." }] } }, { permissoes: TODAS });
  assert.ok(html.includes("Operação entre empresas em aberto que este crédito pode reembolsar") && html.includes("Empresa Irmã Sintética"));
  assert.ok(html.includes("Conferir em Contas entre Empresas"));
});
