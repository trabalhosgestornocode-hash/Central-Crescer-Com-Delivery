// Cenário SINTÉTICO (só em memória, só para testes e capturas locais): novembro/2026 com iFood (conciliação oficial, com dias sem
// informação de propósito) e 99Food (relatório oficial) aplicados, nas DUAS unidades da demonstração. Nenhum dado real, nenhum banco.
// Uso: preparar do servidor de demonstração / da plataforma simulada (capturarTelas.mjs aplica quando FV2_CENARIO_FONTES=1).
import { texto } from "../../test/financeiro-v2/helpers/arquivos.js";

const JUST = "Cenário sintético de demonstração.";
const COLUNAS = ["competencia", "fato_gerador", "tipo_lancamento", "descricao_lancamento", "valor", "base_calculo", "percentual_taxa", "pedido_associado_ifood", "pedido_associado_ifood_curto", "motivo_cancelamento", "data_criacao_pedido_associado", "data_repasse_esperada", "valor_transacao", "loja_id", "cnpj", "data_faturamento", "data_apuracao_inicio", "data_apuracao_fim", "valor_cesta_final", "responsavel_transacao", "impacto_no_repasse", "id_saldo", "metodo_pagamento"];
const CICLOS = [["2026-11-02", "2026-11-08", "2026-12-02"], ["2026-11-09", "2026-11-15", "2026-12-09"], ["2026-11-16", "2026-11-22", "2026-12-16"], ["2026-11-23", "2026-11-29", "2026-12-23"]];
const cicloDe = (dia) => CICLOS.find(([i, f]) => dia >= i && dia <= f) ?? CICLOS[0];
let semente = 7;
const sorteio = (n) => { semente = (semente * 1103515245 + 12345) % 2147483648; return semente % n; };
const uuid = (i) => `a1b2c3d4-${String(i).padStart(4, "0")}-4000-8000-${String(100000000000 + i)}`;

function linhasIfood(diasSemInformacao) {
  const linhas = [];
  let k = 0;
  for (let d = 1; d <= 24; d += 1) {
    const dia = `2026-11-${String(d).padStart(2, "0")}`;
    if (diasSemInformacao.includes(d)) continue;
    const pedidos = d === 24 ? 3 : 4 + sorteio(6);
    const [ini, fim, repasse] = cicloDe(dia);
    for (let p = 0; p < pedidos; p += 1) {
      k += 1;
      const cesta = 3000 + sorteio(4000);
      const entrega = 500;
      const promoLoja = sorteio(3) === 0 ? 400 : 0;
      const promoIfood = sorteio(4) === 0 ? 300 : 0;
      const comissao = Math.round((cesta * 12) / 100);
      const transacao = Math.round((cesta * 3) / 100);
      const cliente = cesta + entrega - promoLoja - promoIfood;
      const repasseLiq = cliente + promoIfood - comissao - transacao;
      const base = { dia, pedido: uuid(k), cesta: cesta / 100, idSaldo: `S${ini}`, saldo: repasseLiq / 100, ini, fim, repasse };
      const reais = (c) => (c / 100).toFixed(2);
      const l = (o) => {
        const v = { competencia: "2026-11", fato_gerador: "Venda", tipo_lancamento: o.tipo ?? "Cobrança", descricao_lancamento: o.desc, valor: o.valor, base_calculo: 0, percentual_taxa: 0, pedido_associado_ifood: base.pedido, pedido_associado_ifood_curto: base.pedido.slice(0, 4), motivo_cancelamento: "", data_criacao_pedido_associado: `${dia}T${String(11 + (p % 9)).padStart(2, "0")}:00:00.000Z`, data_repasse_esperada: repasse, valor_transacao: base.saldo, loja_id: "LOJA-SINTETICA", cnpj: "00000000000000", data_faturamento: `${dia}T12:30:00.000Z`, data_apuracao_inicio: ini, data_apuracao_fim: fim, valor_cesta_final: base.cesta, responsavel_transacao: "IFOOD", impacto_no_repasse: o.impacto ?? "SIM", id_saldo: base.idSaldo, metodo_pagamento: "Pix" };
        return COLUNAS.map((c) => v[c]).join(";");
      };
      linhas.push(l({ tipo: "Entrada Financeira", desc: "Entrada Financeira", valor: reais(cliente) }));
      if (promoLoja) linhas.push(l({ tipo: "Subsídio", desc: "Promoção custeada pela loja", valor: `-${reais(promoLoja)}`, impacto: "NÃO" }));
      if (promoIfood) linhas.push(l({ tipo: "Subsídio", desc: "Promoção custeada pelo iFood", valor: reais(promoIfood) }));
      linhas.push(l({ desc: "Comissão do iFood (entrega própria da loja)", valor: `-${reais(comissao)}` }));
      linhas.push(l({ desc: "Taxa de transação", valor: `-${reais(transacao)}` }));
    }
  }
  return linhas;
}

const CAB99 = ["Data", "Nome do estabelecimento", "ID do loja", "Cidade", "Nome do signatário", "ID do signatário", "Vendas de itens", "Taxas de processamento de pagamento", "Despesas de comissão", "Total de vendas realizadas", "Valor médio dos pedidos", "Recompensas da plataforma", "Pedidos de oferta finalizados", "Valor do repasse", "Receita de pedidos em oferta", "Despesas de marketing"];
const LOJA99 = "1000000000000000001";
function linhas99(ate = 20) {
  const f = (c) => (c / 100).toFixed(2).replace(".", ",");
  const lista = [];
  for (let d = 1; d <= ate; d += 1) {
    const qtd = 3 + sorteio(5);
    const itens = qtd * (3500 + sorteio(2500));
    const proc = Math.round(itens * 0.02), com = Math.round(itens * 0.12), mkt = sorteio(4) === 0 ? 500 : 0;
    const fecha = itens - proc - com - mkt;
    const repasse = d % 7 === 3 ? fecha - 1300 : fecha; // alguns dias não fecham (diferença em conferência)
    lista.push([`2026-11-${String(d).padStart(2, "0")}`, "Loja Sintética", LOJA99, "Cidade Sintética", "Pessoa Sintética", "SIG-1", f(itens), f(proc), f(com), String(qtd), f(Math.round(itens / qtd)), f(sorteio(3) === 0 ? 300 : 0), String(qtd), f(repasse), f(itens), f(mkt)]);
  }
  return lista;
}

export default async ({ nucleo, contexto, unidades }) => {
  for (const [i, unidade] of unidades.entries()) {
    const c = contexto(unidade.id);
    // dias sem informação (de propósito): 8, 9 e 17 — a tela precisa mostrar cobertura, nunca zero
    const csvIfood = texto([COLUNAS.join(";"), ...linhasIfood([8, 9, 17])].join(String.fromCharCode(10)));
    const r = await nucleo.receberArquivoParaImportacao(c, { fonte: "IFOOD", tipoRelatorio: "IFOOD_CONCILIACAO", tipoMime: "text/csv", conteudo: csvIfood, periodoInicio: "2026-11-01", periodoFim: "2026-11-24" });
    if (r.importacao.estado !== "PRONTO_PARA_IMPORTAR") continue;
    const imp = (await nucleo.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST })).importacao;
    await nucleo.aplicarConciliacaoIfood(c, { importacaoId: imp.id, justificativa: JUST });
    if (i === 0 || i === 1) {
      const csv99 = texto([CAB99, ...linhas99(i === 0 ? 20 : 15)].map((l) => (Array.isArray(l) ? l.join(";") : l)).join(String.fromCharCode(10)));
      const r2 = await nucleo.receberArquivoParaImportacao(c, { fonte: "OUTRO", tipoRelatorio: "NOVENTA_E_NOVE_FOOD_RELATORIO", tipoMime: "text/csv", conteudo: csv99, periodoInicio: "2026-11-01", periodoFim: "2026-11-20" });
      if (r2.importacao.estado !== "PRONTO_PARA_IMPORTAR") continue;
      const imp2 = (await nucleo.confirmarImportacao(c, { importacaoId: r2.importacao.id, impressaoPrevia: r2.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST })).importacao;
      await nucleo.configurarUnidade(c, { nomeExibicao: unidade.nome ?? `Unidade ${i + 1}`, justificativa: JUST }).catch(() => {});
      await nucleo.vincularLoja99Food(c, { importacaoId: imp2.id, lojaId: LOJA99, justificativa: JUST });
      await nucleo.aplicarRelatorio99Food(c, { importacaoId: imp2.id, justificativa: JUST, aceitarDiferencaDeRepasse: true });
    }
  }
};
