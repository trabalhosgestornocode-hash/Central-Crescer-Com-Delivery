// Centro de Importações 3.0 — identificação do arquivo pelo CONTEÚDO, sem gravar nada. Dados 100% SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ACAO } from "../../src/modules/financeiro-v2/dominio/contexto.js";
import { CODIGO } from "../../src/modules/financeiro-v2/dominio/erros.js";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";
import { ORG_A, UNI_A, ctx, montar } from "./helpers/cenario.js";
import { texto } from "./helpers/arquivos.js";

const c = ctx();
const JUST = "Conferido com o relatório sintético.";
const COLUNAS = ["competencia", "fato_gerador", "tipo_lancamento", "descricao_lancamento", "valor", "base_calculo", "percentual_taxa", "pedido_associado_ifood", "pedido_associado_ifood_curto", "motivo_cancelamento", "data_criacao_pedido_associado", "data_repasse_esperada", "valor_transacao", "loja_id", "cnpj", "data_faturamento", "data_apuracao_inicio", "data_apuracao_fim", "valor_cesta_final", "responsavel_transacao", "impacto_no_repasse", "id_saldo", "metodo_pagamento"];
const linha = (pedido, fat, loja = "LOJA-SINTETICA") => {
  const v = { competencia: fat.slice(0, 7), fato_gerador: "Venda", tipo_lancamento: "Entrada Financeira", descricao_lancamento: "Entrada Financeira", valor: 50, base_calculo: 0, percentual_taxa: 0, pedido_associado_ifood: pedido, pedido_associado_ifood_curto: pedido.slice(0, 4), motivo_cancelamento: "", data_criacao_pedido_associado: fat,
    data_repasse_esperada: "2026-12-09", valor_transacao: 0, loja_id: loja, cnpj: "00000000000000", data_faturamento: fat, data_apuracao_inicio: "2026-11-23", data_apuracao_fim: "2026-11-30", valor_cesta_final: 50, responsavel_transacao: "IFOOD", impacto_no_repasse: "SIM", id_saldo: "S1", metodo_pagamento: "Pix" };
  return COLUNAS.map((k) => v[k]).join(";");
};
const arquivo = (linhas) => texto([COLUNAS.join(";"), ...linhas].join(String.fromCharCode(10)));
const IFOOD = () => arquivo([linha("a1a1a1a1-0000-4000-8000-000000000001", "2026-11-03T15:00:00.000000Z"), linha("a2a2a2a2-0000-4000-8000-000000000002", "2026-11-28T15:00:00.000000Z")]);
const novo = () => montar({ relogio: () => new Date("2026-12-05T15:00:00.000Z") }).nucleo;

test("ID-1 iFood com nome qualquer: identificado pelo conteúdo (fonte, relatório, período, competência, loja) e NADA é gravado", async () => {
  const n = novo();
  const r = await n.identificarArquivoParaImportacao(c, { conteudo: IFOOD(), nome: "arquivo-baixado (3).csv" });
  assert.equal(r.situacao, "IDENTIFICADO", JSON.stringify(r.motivos));
  const i = r.identificado;
  assert.deepEqual([i.fonte, i.tipoRelatorio, i.periodoInicio, i.periodoFim, i.origemDoPeriodo, i.competencias, i.lojas, i.registros], ["IFOOD", "IFOOD_CONCILIACAO", "2026-11-03", "2026-11-28", "LINHAS", ["2026-11"], ["LOJA-SINTETICA"], 2]);
  assert.equal(r.jaRecebido, null);
  assert.deepEqual(r.importacoesNoPeriodo, []);
  // Nada foi registrado: o recebimento do mesmo arquivo cria a importação (não devolve uma "repetida").
  const rec = await n.receberArquivoParaImportacao(c, { fonte: "IFOOD", tipoRelatorio: "IFOOD_CONCILIACAO", tipoMime: "text/csv", conteudo: IFOOD(), periodoInicio: i.periodoInicio, periodoFim: i.periodoFim });
  assert.notEqual(rec.repetido, true);
  assert.equal(rec.importacao.estado, "PRONTO_PARA_IMPORTAR", JSON.stringify(rec.previa.erros));
});

test("ID-2 o mesmo arquivo já recebido e o mesmo relatório cobrindo o período aparecem antes de enviar", async () => {
  const n = novo();
  const rec = await n.receberArquivoParaImportacao(c, { fonte: "IFOOD", tipoRelatorio: "IFOOD_CONCILIACAO", tipoMime: "text/csv", conteudo: IFOOD(), periodoInicio: "2026-11-01", periodoFim: "2026-11-30" });
  await n.confirmarImportacao(c, { importacaoId: rec.importacao.id, impressaoPrevia: rec.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST });
  const mesmo = await n.identificarArquivoParaImportacao(c, { conteudo: IFOOD(), nome: "x.csv" });
  assert.deepEqual(mesmo.jaRecebido.map((x) => [x.id, x.estado]), [[rec.importacao.id, "IMPORTADO_COM_PENDENCIAS"]]);
  // Exportação maior do portal (um pedido a mais): arquivo diferente, mesmo relatório, período sobreposto.
  const maior = arquivo([linha("a1a1a1a1-0000-4000-8000-000000000001", "2026-11-03T15:00:00.000000Z"), linha("a2a2a2a2-0000-4000-8000-000000000002", "2026-11-28T15:00:00.000000Z"), linha("a3a3a3a3-0000-4000-8000-000000000003", "2026-11-29T15:00:00.000000Z")]);
  const outro = await n.identificarArquivoParaImportacao(c, { conteudo: maior, nome: "x.csv" });
  assert.equal(outro.jaRecebido, null);
  assert.deepEqual(outro.importacoesNoPeriodo.map((x) => x.id), [rec.importacao.id]);
});

test("ID-3 arquivo que não é relatório aceito: NAO_RECONHECIDO com o motivo (nunca adivinha); binário desconhecido explica o formato", async () => {
  const n = novo();
  const planilha = await n.identificarArquivoParaImportacao(c, { conteudo: texto("nome;idade\nAna;30\n"), nome: "ifood.csv" });
  assert.equal(planilha.situacao, "NAO_RECONHECIDO");
  assert.equal(planilha.identificado, null);
  assert.ok(planilha.motivos.length > 0);
  const imagem = await n.identificarArquivoParaImportacao(c, { conteudo: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0x4a, 0x46]), nome: "foto.jpg" });
  assert.equal(imagem.situacao, "NAO_RECONHECIDO");
  assert.match(imagem.motivos[0], /Formato não aceito/);
});

test("ID-4 permissão: só quem pode importar identifica (mesma exigência do recebimento); pela rota HTTP o corpo é o do recebimento", async () => {
  const n = novo();
  const semImportar = ctx(ORG_A, UNI_A, Object.values(ACAO).filter((a) => a !== ACAO.IMPORTAR));
  await assert.rejects(n.identificarArquivoParaImportacao(semImportar, { conteudo: IFOOD(), nome: "x.csv" }), (e) => e.codigo === CODIGO.PERMISSAO_INSUFICIENTE);
  const r = await ESCRITAS["/importacao/identificar"].fazer(n, c, { arquivoBase64: Buffer.from(IFOOD()).toString("base64"), nomeArquivo: "relatorio.csv" });
  assert.equal(r.identificado.tipoRelatorio, "IFOOD_CONCILIACAO");
  assert.deepEqual(ESCRITAS["/importacao/identificar"].campos, ["arquivoBase64", "nomeArquivo"]);
});
