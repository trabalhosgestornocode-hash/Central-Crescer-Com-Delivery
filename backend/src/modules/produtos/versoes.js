// Versões da ficha — funções puras: montar o RETRATO (o mesmo formato serve para a ficha atual e para a homologada),
// comparar dois retratos e calcular a variação financeira. Nada aqui lê banco nem grava.
import { componentesDiretos, custoTotalProduto, custoMaoDeObraUnitario, rendimentoDe } from "./custo.js";
import { diagnosticarOrganizacao, dimensoesDaFicha } from "./diagnostico.js";

const num = (v) => (v == null || v === "" ? null : Number(v));
const CAMPOS_PREPARO = ["tempo_preparo_ativo_min", "tempo_descanso_min", "tempo_coccao_min", "dificuldade", "equipamentos", "parametros", "etapas", "padrao_montagem", "armazenamento", "validade_texto", "alergenos", "observacoes"];

/** Há modo de preparo quando existe ao menos uma etapa ou uma montagem descrita. */
export const temPreparo = (op) => !!op && ((op.etapas?.length ?? 0) > 0 || !!String(op.padrao_montagem ?? "").trim());

/** Custo confiável e atual da ficha, ou null (pendência). `diag` evita recalcular o diagnóstico no lote. */
export function custoAtual(produtoId, grafo, diag = diagnosticarOrganizacao(grafo, { incluirInativos: true })) {
  const item = diag.produtos.find((p) => p.id === produtoId);
  if (!item || !dimensoesDaFicha(item, { temPreco: false, temCondicoesCanal: false }).custo_confiavel) return null;
  return custoTotalProduto(produtoId, grafo);
}

export function montarRetrato(produtoId, { grafo, operacional = null, maoDeObra = [], categoria = null }) {
  const p = grafo.produtos.find((x) => x.id === produtoId);
  const linhas = (grafo.fichaByProd.get(produtoId) ?? []).filter((f) => f.ativo !== false)
    .slice().sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0) || String(a.id).localeCompare(String(b.id)));
  const custos = new Map(componentesDiretos(produtoId, grafo).map((c) => [c.ficha_id, c.custo_aplicado]));
  const componentes = linhas.map((f) => {
    const ins = f.insumo_id ? grafo.insumoById.get(f.insumo_id) : null;
    const sub = f.subproduto_id ? grafo.produtos.find((x) => x.id === f.subproduto_id) : null;
    const custoBase = ins ? num(ins.preco_unitario) : sub ? custoTotalProduto(sub.id, grafo) : null;
    return {
      tipo: f.insumo_id ? "insumo" : "preparacao", ref_id: f.insumo_id ?? f.subproduto_id, nome: ins?.nome ?? sub?.nome ?? "?",
      embalagem: ins?.tipo === "embalagem", quantidade: Number(f.quantidade), unidade: ins?.unidade_medida ?? grafo.unidadeRendimentoById.get(f.subproduto_id) ?? null,
      unidade_uso: f.unidade_uso ?? null, quantidade_informada: num(f.quantidade_informada), peso_bruto: num(f.peso_bruto), peso_liquido: num(f.peso_liquido),
      indice_coccao: num(f.indice_coccao), aproveitamento_justificativa: f.aproveitamento_justificativa ?? null, observacao: f.observacao ?? null, ordem: f.ordem ?? 0,
      fator_correcao: num(ins?.fator_correcao), aproveitamento_pct: num(ins?.aproveitamento_pct), custo_unitario_base: custoBase,
      custo: custos.get(f.id) ?? null, origem: f.origem ?? ins?.origem ?? null,
    };
  });
  const preparo = temPreparo(operacional) ? Object.fromEntries(CAMPOS_PREPARO.map((k) => [k, operacional[k] ?? null])) : null;
  const custo = custoAtual(produtoId, grafo);
  const rendimento = rendimentoDe(produtoId, grafo);
  return {
    produto: { id: p.id, nome: p.nome, tipo: p.tipo, tamanho: p.tamanho ?? null, codigo_pdv: p.codigo_pdv ?? null, vendavel: p.vendavel !== false, categoria },
    rendimento, unidade_rendimento: grafo.unidadeRendimentoById.get(produtoId) ?? null,
    componentes, preparo, mao_de_obra: maoDeObra.map((m) => ({ funcao: m.funcao, minutos: Number(m.minutos), custo_minuto: num(m.custo_minuto) })),
    custos: { unitario: custo, lote: custo == null ? null : custo * rendimento, mao_de_obra_unitario: custoMaoDeObraUnitario(maoDeObra, rendimento) },
  };
}

const igual = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const RECEITA = ["quantidade", "unidade_uso", "peso_bruto", "peso_liquido", "indice_coccao", "fator_correcao", "aproveitamento_pct"];

/** O que mudou de `a` para `b` (dois retratos). Custo vem separado: não é mudança de receita. */
export function compararRetratos(a, b) {
  const chave = (c) => `${c.tipo}:${c.ref_id}`;
  const A = new Map((a.componentes ?? []).map((c) => [chave(c), c])); const B = new Map((b.componentes ?? []).map((c) => [chave(c), c]));
  const componentes = [];
  for (const [k, c] of A) if (!B.has(k)) componentes.push({ mudanca: "removido", nome: c.nome, de: c.quantidade, para: null, unidade: c.unidade, campos: [] });
  for (const [k, c] of B) {
    const x = A.get(k);
    if (!x) componentes.push({ mudanca: "adicionado", nome: c.nome, de: null, para: c.quantidade, unidade: c.unidade, campos: [] });
    else {
      const campos = RECEITA.filter((f) => !igual(x[f], c[f]));
      if (campos.length) componentes.push({ mudanca: "alterado", nome: c.nome, de: x.quantidade, para: c.quantidade, unidade: c.unidade, campos });
    }
  }
  const rendimento = a.rendimento !== b.rendimento || a.unidade_rendimento !== b.unidade_rendimento
    ? { de: a.rendimento, para: b.rendimento, unidade_de: a.unidade_rendimento, unidade_para: b.unidade_rendimento } : null;
  const etapas = (r) => (r.preparo?.etapas ?? []).map((e) => e.texto);
  const padrao = (r) => (r.preparo ? { ...r.preparo, etapas: (r.preparo.etapas ?? []).map(({ texto, tempo_min }) => ({ texto, tempo_min: tempo_min ?? null })) } : null);
  const preparo = !igual(padrao(a), padrao(b)) ? { antes: etapas(a), depois: etapas(b), tinha: !!a.preparo, tem: !!b.preparo } : null;
  const mao_de_obra = !igual(a.mao_de_obra, b.mao_de_obra);
  return { componentes, rendimento, preparo, mao_de_obra, sem_mudanca_tecnica: !componentes.length && !rendimento && !preparo && !mao_de_obra };
}

/** Custo na homologação × atual. Custo atual desconhecido não vira zero nem gera CMV/margem. */
export function variacaoFinanceira({ custoHomologado, custo, preco = null }) {
  const h = num(custoHomologado); const c = num(custo);
  return {
    custo_homologado: h, custo_atual: c, pendencia_financeira: c == null,
    variacao: h != null && c != null ? c - h : null,
    variacao_pct: h > 0 && c != null ? ((c - h) / h) * 100 : null,
    preco_balcao: num(preco),
    cmv_pct: c != null && preco > 0 ? (c / preco) * 100 : null,
    margem_bruta: c != null && preco > 0 ? preco - c : null,
  };
}
