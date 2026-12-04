// Natureza das alterações numa reimportação: anotação técnica (fuso) não vira divergência financeira; mudança real de dia,
// competência, valor, classificação ou repasse continua visível e bloqueada. Dados 100% SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NATUREZA_ALTERACAO as N, naturezasDaAlteracao } from "../../src/modules/financeiro-v2/importacao/incremental.js";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";
import { ctx, montar } from "./helpers/cenario.js";
import { texto } from "./helpers/arquivos.js";

test("NAT-1 classificação da alteração: técnica só quando o campo é declarado; dia, mês, valor, classificação e repasse sempre aparecem", () => {
  const g = { valorCentavos: 100, dataReferencia: "2026-11-30", tipoRegistro: "M", dados: { componente: "X", repasseEsperado: "2026-12-09", dataPedido: "2026-11-30", datas: { fuso: "A" } } };
  const r = (o = {}, dados = {}) => ({ valorCentavos: 100, data: "2026-11-30", tipoRegistro: "M", ...o, dados: { ...g.dados, ...dados } });
  assert.deepEqual(naturezasDaAlteracao(g, r({}, { datas: { fuso: "B" } }), ["datas"]), [N.TECNICA]);
  assert.deepEqual(naturezasDaAlteracao(g, r({}, { datas: { fuso: "B" } }), []), [N.OUTROS_CAMPOS], "campo não declarado nunca é técnico");
  assert.deepEqual(naturezasDaAlteracao(g, r({ data: "2026-11-29" }, { dataPedido: "2026-11-29" }), ["datas"]), [N.DATA_OPERACIONAL]);
  assert.deepEqual(naturezasDaAlteracao(g, r({ data: "2026-12-01" }), ["datas"]), [N.DATA_OPERACIONAL, N.COMPETENCIA]);
  assert.deepEqual(naturezasDaAlteracao(g, r({ valorCentavos: 90 }), ["datas"]), [N.VALOR]);
  assert.deepEqual(naturezasDaAlteracao(g, r({}, { componente: "Y" }), ["datas"]), [N.CLASSIFICACAO]);
  assert.deepEqual(naturezasDaAlteracao(g, r({}, { repasseEsperado: "2026-12-16" }), ["datas"]), [N.REPASSE]);
});

const c = ctx();
const JUST = "Conferido com o relatório sintético.";
const COLUNAS = ["competencia", "fato_gerador", "tipo_lancamento", "descricao_lancamento", "valor", "base_calculo", "percentual_taxa", "pedido_associado_ifood", "pedido_associado_ifood_curto", "motivo_cancelamento", "data_criacao_pedido_associado", "data_repasse_esperada", "valor_transacao", "loja_id", "cnpj", "data_faturamento", "data_apuracao_inicio", "data_apuracao_fim", "valor_cesta_final", "responsavel_transacao", "impacto_no_repasse", "id_saldo", "metodo_pagamento"];
const linha = (o) => {
  const v = { competencia: "2026-11", fato_gerador: "Venda", tipo_lancamento: o.tipo ?? "Cobrança", descricao_lancamento: o.desc, valor: o.valor, base_calculo: 0, percentual_taxa: 0, pedido_associado_ifood: o.pedido, pedido_associado_ifood_curto: o.pedido.slice(0, 4), motivo_cancelamento: "", data_criacao_pedido_associado: o.fat,
    data_repasse_esperada: "2026-12-09", valor_transacao: 0, loja_id: "LOJA-SINTETICA", cnpj: "00000000000000", data_faturamento: o.fat, data_apuracao_inicio: "2026-11-23", data_apuracao_fim: "2026-11-30", valor_cesta_final: 50, responsavel_transacao: "IFOOD", impacto_no_repasse: "SIM", id_saldo: "S1", metodo_pagamento: "Pix" };
  return COLUNAS.map((k) => v[k]).join(";");
};
const venda = (pedido, fat) => [linha({ pedido, fat, tipo: "Entrada Financeira", desc: "Entrada Financeira", valor: 50 }), linha({ pedido, fat, desc: "Comissão do iFood (entrega própria da loja)", valor: -5 })];
const arquivo = (linhas) => texto([COLUNAS.join(";"), ...linhas].join(String.fromCharCode(10)));
const receber = (n, linhas) => n.receberArquivoParaImportacao(c, { fonte: "IFOOD", tipoRelatorio: "IFOOD_CONCILIACAO", tipoMime: "text/csv", conteudo: arquivo(linhas), periodoInicio: "2026-11-01", periodoFim: "2026-12-01" });
const configurar = (n, fusoHorario) => ESCRITAS["/configuracoes/unidade"].fazer(n, c, { nomeExibicao: "Unidade sintética", justificativa: JUST, fusoHorario });

test("NAT-2 reimportação após mudar o fuso: só-anotação não vira divergência; quem muda de dia e de mês aparece à parte e continua sem regravar", async () => {
  const n = montar({ relogio: () => new Date("2026-12-05T15:00:00.000Z") }).nucleo;
  await configurar(n, "America/Noronha"); // UTC−2: 02:30Z → 00:30 de 01/12
  const linhas = [...venda("a1a1a1a1-0000-4000-8000-000000000001", "2026-11-21T15:00:00.000000Z"), ...venda("a2a2a2a2-0000-4000-8000-000000000002", "2026-12-01T02:30:00.000000Z")];
  const r1 = await receber(n, linhas);
  await n.confirmarImportacao(c, { importacaoId: r1.importacao.id, impressaoPrevia: r1.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST });
  await configurar(n, "America/Fortaleza"); // UTC−3: 02:30Z → 23:30 de 30/11 (muda dia E mês); 15:00Z não muda o dia
  // Exportação posterior do portal (um pedido a mais): arquivo diferente, mesmas linhas antigas.
  const r2 = await receber(n, [...linhas, ...venda("a3a3a3a3-0000-4000-8000-000000000003", "2026-11-25T15:00:00.000000Z")]);
  const ct = r2.previa.contagens;
  assert.deepEqual([ct.conflitos, ct.conflitosTecnicos, ct.conflitosPorNatureza.DATA_OPERACIONAL, ct.conflitosPorNatureza.COMPETENCIA], [4, 2, 2, 2]);
  const conflitos = r2.previa.divergencias.filter((d) => d.codigo === "CONFLITO_COM_IMPORTADO");
  assert.equal(conflitos.length, 2, "só as linhas que mudam de dia viram divergência");
  assert.ok(conflitos.every((d) => /dia operacional, competência/.test(d.mensagem)), JSON.stringify(conflitos));
  assert.deepEqual(r2.previa.incremental.mudancasDeDia.map((m) => [m.antes, m.depois, m.mudaCompetencia]), [["2026-12-01", "2026-11-30", true], ["2026-12-01", "2026-11-30", true]]);
  const conf = await n.confirmarImportacao(c, { importacaoId: r2.importacao.id, impressaoPrevia: r2.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST });
  assert.equal(conf.relatorio.inseridos, 2, "só o pedido novo entra; os antigos não são regravados (correção histórica continua exigindo versão corrigida)");
  const gravados = await n.listarRegistrosImportados(c, { importacaoId: r1.importacao.id });
  assert.deepEqual([...new Set(gravados.map((x) => x.dataReferencia))].sort(), ["2026-11-21", "2026-12-01"], "a competência histórica não muda sozinha");
});
