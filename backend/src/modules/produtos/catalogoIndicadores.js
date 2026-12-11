// Catálogo visual de Produtos / CMV: indicadores por produto e da carteira, calculados SÓ com dados oficiais (custo do
// motor + preço cadastrado + condições do canal). Função pura: não lê banco, não grava e não inventa valor —
// o que não é conhecido volta null (o front mostra "—"/"Indisponível", nunca zero).
import { dimensoesDaFicha, CATALOGO_PENDENCIAS } from "./diagnostico.js";
import { custoTotalProduto, rendimentoDe } from "./custo.js";
import { simularPreco } from "./precificacao.js";
import { planejarHomologacao } from "./homologacao.js";
import { homologacaoEfetiva } from "./custo.js";
import { disponibilidadeDe } from "./disponibilidade.js";

const ORDEM_CANAL = ["balcao", "app", "ifood", "uber", "outro"];
const CRIT = { critica: 3, alta: 2, media: 1, baixa: 0 };

function estadosDaFicha(d, p, grafo, tecnicas) {
  const h = p.homologacao ?? "nao_aplicavel";
  const cods = new Set(tecnicas.map((x) => x.codigo));
  const receita = [...cods].filter((c) => c !== "insumo_sem_custo");
  const grave = receita.some((c) => CATALOGO_PENDENCIAS[c]?.criticidade === "critica");
  const revisar = h === "pendente" && !!p.homologacao_motivo;
  const ef = h === "homologada" ? homologacaoEfetiva(d.id, grafo) : null;
  return {
    homologacao: h, homologacao_motivo: h === "pendente" ? p.homologacao_motivo ?? null : null,
    situacao_tecnica: grave ? "inconsistente" : receita.length ? "incompleta" : revisar ? "em_revisao" : "apta",
    custo_pendente: cods.has("insumo_sem_custo"),
    custo_variacao_pct: ef?.custo_variacao != null ? ef.custo_variacao * 100 : null,
  };
}

/** Custo direto das linhas de embalagem da ficha (a embalagem dentro de preparações fica no custo dos ingredientes). */
function custoEmbalagemDireta(id, grafo) {
  let t = 0;
  for (const f of grafo.fichaByProd.get(id) ?? []) {
    if (f.ativo === false || !f.insumo_id) continue;
    const ins = grafo.insumoById.get(f.insumo_id);
    if (ins?.tipo === "embalagem") t += (Number(f.quantidade) || 0) * Number(ins.preco_unitario ?? 0);
  }
  return t;
}

/**
 * @param {{grafo, precos: Map<string, object[]>, condicoes: {configurado: boolean, canais: object[]}, diag}} ctx
 * @returns {{itens: object[], indicadores: object}}
 */
export function montarCatalogo({ grafo, precos, condicoes, diag }) {
  const prodById = new Map(grafo.produtos.map((p) => [p.id, p]));
  const plano = planejarHomologacao(diag.produtos, grafo);
  const itens = diag.produtos.map((d) => {
    const p = prodById.get(d.id) ?? {};
    const tecnicas = d.pendencias.filter((x) => x.codigo !== "sem_preco_venda");
    const pp = precos.get(d.id) ?? [];
    const dims = dimensoesDaFicha(d, { temPreco: pp.some((l) => Number(l.preco) > 0), temCondicoesCanal: !!condicoes.configurado });
    // custoTotalProduto já é o custo UNITÁRIO (lote ÷ rendimento) — o mesmo que a precificação (simular) usa.
    const custo = dims.custo_confiavel ? custoTotalProduto(d.id, grafo) : null;
    const rend = rendimentoDe(d.id, grafo);
    const lote = custo == null ? null : custo * rend;
    const prep = d.tipo === "submontagem";
    // Um preço por canal: o primeiro cadastrado, o mesmo que a simulação da ficha usa (precos.find por canal).
    const porCanal = new Map(); for (const l of pp) if (!porCanal.has(l.canal)) porCanal.set(l.canal, l);
    const canais = [...porCanal.values()].filter((l) => Number(l.preco) > 0)
      .sort((a, b) => (ORDEM_CANAL.indexOf(a.canal) + 99) % 99 - (ORDEM_CANAL.indexOf(b.canal) + 99) % 99)
      .map((l) => {
        const s = custo == null ? null : simularPreco({ custo, preco: Number(l.preco), condicao: condicoes.canais.find((c) => c.canal === l.canal) ?? null });
        return { canal: l.canal, preco: Number(l.preco), cmv_pct: s?.cmv_pct ?? null, margem_bruta: s?.margem_bruta ?? null, margem_bruta_pct: s?.margem_bruta_pct ?? null,
          margem_contribuicao: s?.condicao_configurada ? s.margem_contribuicao : null, margem_contribuicao_pct: s?.condicao_configurada ? s.margem_contribuicao_pct : null,
          condicao_configurada: !!s?.condicao_configurada };
      });
    const pior = tecnicas.reduce((m, x) => Math.max(m, CRIT[CATALOGO_PENDENCIAS[x.codigo]?.criticidade] ?? 0), -1);
    return {
      id: d.id, nome: d.nome, tipo: d.tipo, vendavel: d.vendavel, tamanho: p.tamanho ?? null, imagem_url: p.imagem_url ?? null,
      revenda: p.revenda === true, disponibilidade: disponibilidadeDe(p), situacao: d.situacao,
      // Quatro estados independentes: disponibilidade, situação técnica, homologação e preço comercial.
      ...estadosDaFicha(d, p, grafo, tecnicas), homologavel: !!plano.get(d.id)?.elegivel, preco_validado: canais.some((c) => c.canal === "balcao"), pendencias: tecnicas.length, pior_criticidade: pior < 0 ? null : Object.keys(CRIT).find((k) => CRIT[k] === pior),
      custo_confiavel: dims.custo_confiavel, custo_lote: lote, custo, rendimento: rend, unidade_rendimento: grafo.unidadeRendimentoById?.get(d.id) ?? null,
      custo_embalagem: custo == null || prep ? null : custoEmbalagemDireta(d.id, grafo) / rend, // por unidade vendida
      canais, principal: canais[0] ?? null,
    };
  });
  const catalogo = itens.filter((i) => i.vendavel && i.tipo !== "submontagem");
  // Os indicadores são do cardápio ATIVO; pausados e inativos só são contados (o catálogo completo segue em `itens`).
  const vendaveis = catalogo.filter((i) => i.disponibilidade === "ativo");
  const comCmv = vendaveis.filter((i) => i.principal?.cmv_pct != null);
  return {
    itens,
    indicadores: {
      produtos: vendaveis.length,
      preparacoes: itens.length - catalogo.length,
      disponibilidade: { todos: catalogo.length, ativo: vendaveis.length, pausado: catalogo.filter((i) => i.disponibilidade === "pausado").length, inativo: catalogo.filter((i) => i.disponibilidade === "inativo").length },
      completas: vendaveis.filter((i) => i.pendencias === 0).length,
      incompletas: vendaveis.filter((i) => i.pendencias > 0).length,
      com_preco: vendaveis.filter((i) => i.canais.length).length,
      custo_conhecido: vendaveis.filter((i) => i.custo != null).length,
      // Média SIMPLES entre produtos (canal principal de cada um). Não é o CMV da empresa: não pondera pelas vendas.
      cmv_medio_simples: comCmv.length ? comCmv.reduce((s, i) => s + i.principal.cmv_pct, 0) / comCmv.length : null,
      cmv_medio_amostra: comCmv.length,
      cmv_ponderado_vendas: null, // exige vendas por item ligadas às fichas (ainda não existe)
      margem_negativa: vendaveis.filter((i) => i.canais.some((c) => c.margem_contribuicao != null && c.margem_contribuicao < 0)).length,
      condicoes_configuradas: !!condicoes.configurado,
    },
  };
}
