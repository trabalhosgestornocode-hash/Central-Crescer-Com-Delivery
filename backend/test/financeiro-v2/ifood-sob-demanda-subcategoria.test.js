// Entrega Sob Demanda (iFood) numa subcategoria própria de "Entregas terceirizadas" (Financeiro 3.0, preparação 03/12).
// A unidade que NÃO tem a subcategoria segue como hoje (Comissões de plataforma). Criada a subcategoria, a reclassificação
// dos lançamentos já gravados é auditável (histórico RECLASSIFICACAO), não muda o total da DRE nem a quantidade de
// entregas e não deduz duas vezes; os próximos relatórios já entram na subcategoria. Dados 100% SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ctx, montar } from "./helpers/cenario.js";
import { texto } from "./helpers/arquivos.js";
const c = ctx();
const JUST = "Conferido com o relatório sintético.";
const COLUNAS = ["competencia", "fato_gerador", "tipo_lancamento", "descricao_lancamento", "valor", "base_calculo", "percentual_taxa", "pedido_associado_ifood", "pedido_associado_ifood_curto", "motivo_cancelamento", "data_criacao_pedido_associado", "data_repasse_esperada", "valor_transacao", "loja_id", "cnpj", "data_faturamento", "data_apuracao_inicio", "data_apuracao_fim", "valor_cesta_final", "responsavel_transacao", "impacto_no_repasse", "id_saldo", "metodo_pagamento"];
const P = (i) => `b${i}b${i}b${i}b${i}-0000-4000-8000-00000000000${i}`;
function linha(o) {
  const dia = o.dia ?? "2026-11-03";
  const v = { competencia: "2026-11", fato_gerador: "Venda", tipo_lancamento: o.tipo ?? "Cobrança", descricao_lancamento: o.desc, valor: o.valor, base_calculo: 0, percentual_taxa: 0, pedido_associado_ifood: o.pedido, pedido_associado_ifood_curto: o.pedido.slice(0, 4), motivo_cancelamento: "", data_criacao_pedido_associado: `${dia}T12:00:00.000Z`, data_repasse_esperada: "2026-12-02", valor_transacao: 0, loja_id: "LOJA-SINTETICA", cnpj: "00000000000000", data_faturamento: `${dia}T12:30:00.000Z`, data_apuracao_inicio: "2026-11-02", data_apuracao_fim: "2026-11-08", valor_cesta_final: 40, responsavel_transacao: "IFOOD", impacto_no_repasse: "SIM", id_saldo: "S1", metodo_pagamento: "Pix" };
  return COLUNAS.map((k) => v[k]).join(";");
}
const pedido = (i, dia, sobDemanda) => [
  linha({ pedido: P(i), dia, tipo: "Entrada Financeira", desc: "Entrada Financeira", valor: 40 }),
  linha({ pedido: P(i), dia, desc: "Comissão do iFood (entrega própria da loja)", valor: -4.8 }),
  linha({ pedido: P(i), dia, desc: "Entrega sob demanda", valor: -sobDemanda }),
];
async function importar(n, linhas, substitui) {
  const r = await n.receberArquivoParaImportacao(c, { fonte: "IFOOD", tipoRelatorio: "IFOOD_CONCILIACAO", tipoMime: "text/csv", conteudo: texto([COLUNAS.join(";"), ...linhas].join(String.fromCharCode(10))), periodoInicio: "2026-11-01", periodoFim: "2026-11-17", ...(substitui ? { substituiImportacaoId: substitui } : {}) });
  assert.equal(r.importacao.estado, "PRONTO_PARA_IMPORTAR", JSON.stringify(r.previa.erros));
  const conf = await n.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST });
  await n.aplicarConciliacaoIfood(c, { importacaoId: conf.importacao.id, justificativa: JUST });
  return conf.importacao;
}
const sob = async (n) => (await n.consultarRegistros(c, { tipo: "LANCAMENTO" })).filter((l) => l.conciliacaoIfood?.componente === "ENTREGA_SOB_DEMANDA" && l.situacao === "ATIVO");
async function retrato(n) {
  const dre = (await n.apurarCompetencia(c, { competencia: "2026-11" })).dre;
  const L = Object.fromEntries(dre.linhas.map((l) => [l.codigo, l.valorCentavos]));
  const achar = (nos, pred, pai = null) => { for (const no of nos) { if (pred(no)) return { no, pai }; const r = achar(no.filhos ?? [], pred, no); if (r) return r; } return null; };
  const todos = dre.linhas.flatMap((l) => l.componentes ?? []);
  const grupos = []; const visitar = (nos, pai) => { for (const no of nos) { if (no.referencias?.grupo === "ENTREGA_SOB_DEMANDA") grupos.push({ no, pai }); visitar(no.filhos ?? [], no); } }; visitar(todos, null);
  const q = await n.quantidadesDeEntregas(c, { competencia: "2026-11" });
  return { L, grupos, achar: (p) => achar(todos, p), quantidade: q.linhas.ENTREGA_SOB_DEMANDA.quantidade, valorQuantidade: q.linhas.ENTREGA_SOB_DEMANDA.valorCentavos };
}

test("sem a subcategoria: sob demanda segue em Comissões de plataforma (comportamento atual preservado)", async () => {
  const { nucleo: n } = montar({ relogio: () => new Date("2026-11-18T15:00:00Z") });
  await importar(n, [...pedido(1, "2026-11-03", 11.99), ...pedido(2, "2026-11-04", 12.99)]);
  assert.deepEqual((await sob(n)).map((l) => l.categoria), ["COMISSOES_DE_PLATAFORMA", "COMISSOES_DE_PLATAFORMA"]);
});

test("subcategoria criada + reclassificação auditável: DRE, resultado e quantidade iguais; um único nó; sem dupla dedução; próximas versões já na subcategoria", async () => {
  const { nucleo: n } = montar({ relogio: () => new Date("2026-11-18T15:00:00Z") });
  const imp = await importar(n, [...pedido(1, "2026-11-03", 11.99), ...pedido(2, "2026-11-04", 12.99)]);
  const antes = await retrato(n);
  assert.equal(antes.grupos.length, 1);
  assert.equal(Math.abs(antes.grupos[0].no.valorCentavos), 2498);
  assert.deepEqual([antes.quantidade, antes.valorQuantidade], [2, 2498]);

  // Preparação (o que se proporia ao dono para o Açaí): mãe + subcategoria, sem tocar nada já lançado.
  assert.equal((await n.consultarRegistros(c, { tipo: "CATEGORIA" })).some((x) => x.codigo === "ENTREGAS_TERCEIRIZADAS"), false, "o plano da açaiteria não tem Entregas terceirizadas");
  await n.registrarCategoria(c, { codigo: "ENTREGAS_TERCEIRIZADAS", nome: "Entregas terceirizadas", paiCodigo: "DESPESAS_COMERCIAIS" });
  await n.registrarCategoria(c, { codigo: "ENTREGA_SOB_DEMANDA_IFOOD", nome: "Entrega Sob Demanda — iFood", paiCodigo: "ENTREGAS_TERCEIRIZADAS" });
  const criadas = await retrato(n);
  assert.deepEqual(criadas.L, antes.L, "criar categorias não muda a DRE");

  for (const l of await sob(n)) {
    const r = await n.reclassificarLancamento(c, { lancamentoId: l.id, categoria: "ENTREGA_SOB_DEMANDA_IFOOD", versaoEsperada: l.versao, justificativa: "Entrega sob demanda é custo de entrega, não comissão (decisão do dono)." });
    assert.equal(r.anterior.categoria, "COMISSOES_DE_PLATAFORMA");
    const h = await n.consultarHistorico(c, { registroTipo: "LANCAMENTO", registroId: l.id });
    assert.ok(JSON.stringify(h).includes("RECLASSIFICACAO"), "histórico registra a reclassificação");
  }
  const depois = await retrato(n);
  assert.deepEqual(depois.L, antes.L, "todas as linhas da DRE (inclusive o resultado) iguais");
  assert.equal(depois.grupos.length, 1, "um único nó Entrega Sob Demanda (sem dupla dedução)");
  assert.equal(Math.abs(depois.grupos[0].no.valorCentavos), 2498);
  assert.equal(depois.grupos[0].pai.referencias?.categoria, "ENTREGAS_TERCEIRIZADAS", "fica sob Entregas terceirizadas");
  assert.deepEqual([depois.quantidade, depois.valorQuantidade], [2, 2498], "quantidade de entregas preservada");
  const comissoes = depois.achar((x) => x.referencias?.categoria === "COMISSOES_DE_PLATAFORMA");
  assert.ok(!comissoes || Math.abs(comissoes.no.valorCentavos) === 0, "Comissões de plataforma sem a sob demanda");
  assert.ok((await sob(n)).every((l) => l.fonte.idExterno.includes(":ENTREGA_SOB_DEMANDA:")), "identificação original preservada");

  // Nova versão do relatório (valor do dia 04 mudou): o lançamento novo já nasce na subcategoria; o antigo é cancelado.
  await importar(n, [...pedido(1, "2026-11-03", 11.99), ...pedido(2, "2026-11-04", 13.99)], imp.id);
  const ativos = await sob(n);
  assert.deepEqual(ativos.map((l) => l.categoria), ["ENTREGA_SOB_DEMANDA_IFOOD", "ENTREGA_SOB_DEMANDA_IFOOD"]);
  assert.equal(ativos.reduce((s, l) => s + l.valorCentavos, 0), 1199 + 1399);
  const final = await retrato(n);
  assert.equal(final.grupos.length, 1);
  assert.deepEqual([final.quantidade, Math.abs(final.grupos[0].no.valorCentavos)], [2, 2598]);
});
