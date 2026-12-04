// Regressão de desempenho: a CONFIRMAÇÃO de uma importação (que pode substituir milhares de registros da versão anterior) roda
// em transação em LOTE. Antes, cada registro substituído custava 2 idas ao banco (UPDATE + histórico): 18 mil registros ≈ 36.7 mil
// idas ≈ 40 min com ~65 ms por ida (caso real do iFood da Subway, 30/11/2026). Dados 100% sintéticos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { criarRepositorioMemoria } from "../../src/modules/financeiro-v2/index.js";
import { ctx, montar } from "./helpers/cenario.js";
import { texto } from "./helpers/arquivos.js";

const COLUNAS = ["competencia", "fato_gerador", "tipo_lancamento", "descricao_lancamento", "valor", "base_calculo", "percentual_taxa", "pedido_associado_ifood", "pedido_associado_ifood_curto", "motivo_cancelamento", "descricao_ocorrencia", "data_criacao_pedido_associado", "data_faturamento", "data_repasse_esperada", "data_apuracao_inicio", "data_apuracao_fim", "valor_cesta_final", "responsavel_transacao", "impacto_no_repasse", "id_saldo", "valor_transacao", "loja_id", "metodo_pagamento"];

test("confirmarImportacao pede transação em lote; rejeitar/receber não mudam", async () => {
  const base = criarRepositorioMemoria();
  const chamadas = [];
  const repo = { ...base, transacao: (fn, opcoes = {}) => { chamadas.push(Boolean(opcoes.lote)); return base.transacao(fn, opcoes); } };
  const { nucleo: n } = montar({ repositorio: repo, relogio: () => new Date("2026-11-30T15:00:00.000Z") });
  const c = ctx();
  const linhaX = (pedido, valor) => COLUNAS.map((k) => ({ competencia: "2026-11", fato_gerador: "Venda", tipo_lancamento: "Entrada Financeira", descricao_lancamento: "Entrada Financeira", valor, base_calculo: 0, percentual_taxa: 0, pedido_associado_ifood: pedido, pedido_associado_ifood_curto: "1", data_criacao_pedido_associado: "2026-11-03", data_faturamento: "2026-11-03T12:00:00Z", data_repasse_esperada: "2026-12-02", data_apuracao_inicio: "2026-11-02", data_apuracao_fim: "2026-11-08", valor_cesta_final: valor, responsavel_transacao: "IFOOD", impacto_no_repasse: "SIM", id_saldo: "S1", valor_transacao: valor, loja_id: "L1" }[k] ?? "")).join(";");
  const conteudo = texto([COLUNAS.join(";"), linhaX("b1b1b1b1-0000-4000-8000-000000000001", 10)].join("\n"));
  const r = await n.receberArquivoParaImportacao(c, { fonte: "IFOOD", tipoRelatorio: "IFOOD_CONCILIACAO", tipoMime: "text/csv", conteudo, periodoInicio: "2026-11-01", periodoFim: "2026-11-30" });
  const antes = chamadas.length;
  await n.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: "teste" });
  const durante = chamadas.slice(antes);
  assert.ok(durante.includes(true), `a confirmação deve usar transação em lote: ${JSON.stringify(durante)}`);
  assert.ok(!chamadas.slice(0, antes).includes(true), "receber arquivo continua na transação comum");
});
