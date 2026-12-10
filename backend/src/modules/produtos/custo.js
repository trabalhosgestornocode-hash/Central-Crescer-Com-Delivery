// Domínio de CUSTO do produto — explosão do BOM e recálculo em cascata.
//
// Este módulo é a ponte entre a ficha técnica (banco) e as fórmulas puras
// (insumos.calc.js). Ele NÃO reimplementa fórmula alguma: carrega o grafo da
// organização, percorre a árvore e delega o cálculo aritmético ao calc.
//
// Isolamento: tudo é escopado por organizacaoId. A ficha_tecnica não tem
// organizacao_id próprio (herda via produto_id), então SEMPRE a carregamos
// apenas para os produtos DESTA organização — nunca a ficha global.

import { decisoesPorLinha } from "./quantidades.js";
import { supabase } from "../../config/supabase.js";
import { ApiError } from "../../shared/ApiError.js";
import { cmvPct, margem, statusFicha } from "../insumos/insumos.calc.js";

const PROF_MAX = 12; // trava contra ciclos na árvore de submontagens/combos

/**
 * Carrega o grafo de custo da organização: insumos, produtos e ficha técnica.
 * Seleciona `*` na ficha de propósito — é resiliente a colunas novas (unidade_uso,
 * quantidade_informada, ordem, ativo) ainda não migradas.
 * @param {string} organizacaoId
 */
/**
 * Lê TODAS as linhas de uma consulta, em páginas. O PostgREST devolve no máximo 1.000 linhas por pedido: sem isto,
 * uma organização com mais de 1.000 linhas de ficha tinha o grafo truncado em silêncio — custos e diagnósticos errados.
 * @param {(de: number, ate: number) => PromiseLike<{data: any[]|null, error: any}>} consulta
 */
export async function lerTudo(consulta, pagina = 1000) {
  const todas = [];
  for (let de = 0; ; de += pagina) {
    const { data, error } = await consulta(de, de + pagina - 1);
    if (error) return { data: null, error };
    todas.push(...(data ?? []));
    if (!data || data.length < pagina) return { data: todas, error: null };
  }
}

export async function carregarGrafo(organizacaoId) {
  const [insumosRes, produtosRes] = await Promise.all([
    lerTudo((de, ate) => supabase.from("insumos")
      .select("*")
      .eq("organizacao_id", organizacaoId).order("id").range(de, ate)),
    // `*` (e não colunas nomeadas): rendimento/homologacao são da migration 157 — antes dela
    // o select continua funcionando e o rendimento cai no padrão 1 (comportamento legado).
    lerTudo((de, ate) => supabase.from("produtos").select("*").eq("organizacao_id", organizacaoId).order("id").range(de, ate)),
  ]);
  if (insumosRes.error) throw ApiError.internal(insumosRes.error.message);
  if (produtosRes.error) throw ApiError.internal(produtosRes.error.message);

  const produtos = produtosRes.data ?? [];
  const orgProdutoIds = produtos.map((p) => p.id);
  // `.in()` com centenas de UUIDs também estoura o tamanho da URL: blocos de 150 ids, cada um paginado.
  const fichaRes = { data: [], error: null };
  for (let i = 0; i < orgProdutoIds.length && !fichaRes.error; i += 150) {
    const bloco = orgProdutoIds.slice(i, i + 150);
    const r = await lerTudo((de, ate) => supabase.from("ficha_tecnica").select("*").in("produto_id", bloco).order("id").range(de, ate));
    if (r.error) fichaRes.error = r.error; else fichaRes.data.push(...r.data);
  }
  if (fichaRes.error) throw ApiError.internal(fichaRes.error.message);

  const insumoById = new Map((insumosRes.data ?? []).map((i) => [i.id, i]));
  const nomeProdById = new Map(produtos.map((p) => [p.id, p.nome]));
  const fichaByProd = new Map();
  for (const f of fichaRes.data ?? []) {
    if (!fichaByProd.has(f.produto_id)) fichaByProd.set(f.produto_id, []);
    fichaByProd.get(f.produto_id).push(f);
  }
  const rendimentoById = new Map(produtos.map((p) => [p.id, p.rendimento]));
  const homologacaoById = new Map(produtos.map((p) => [p.id, p.homologacao]));
  const homologadoCustoById = new Map(produtos.map((p) => [p.id, p.homologado_custo]));
  const homologacaoMotivoById = new Map(produtos.map((p) => [p.id, p.homologacao_motivo]));
  const unidadeRendimentoById = new Map(produtos.map((p) => [p.id, p.unidade_rendimento]));
  // Conferência de quantidades: rendimento ORIGINAL da planilha (evidência de conversão) e decisões já registradas.
  // Complementares: se a tabela não existir ou a leitura falhar, o custo continua igual (só não há evidência/decisão).
  const rendimentoPlanilhaById = new Map();
  const origens = await lerTudo((de, ate) => supabase.from("catalogo_origem").select("entidade_id, referencia").eq("organizacao_id", organizacaoId).eq("entidade", "produto").order("id").range(de, ate)).catch(() => ({ data: [] }));
  for (const o of origens.data ?? []) if (o.referencia?.rendimento_planilha != null) rendimentoPlanilhaById.set(o.entidade_id, Number(o.referencia.rendimento_planilha));
  const decisoes = await lerTudo((de, ate) => supabase.from("catalogo_correcoes").select("id, tipo, entidade_id, antes, created_at").eq("organizacao_id", organizacaoId).order("id").range(de, ate)).catch(() => ({ data: [] }));
  const decisaoPorLinha = decisoesPorLinha(decisoes.data ?? []);
  return { insumoById, nomeProdById, fichaByProd, produtos, rendimentoById, homologacaoById, homologadoCustoById, homologacaoMotivoById, unidadeRendimentoById, rendimentoPlanilhaById, decisaoPorLinha,
    // Revenda: o custo é o de aquisição informado (null = desconhecido), não o de uma receita.
    revendaById: new Map(produtos.filter((p) => p.revenda === true).map((p) => [p.id, p.custo_manual ?? null])) };
}

/**
 * Rendimento da receita (quantas unidades — ou g/ml, se for preparação por peso — o lote produz).
 * Ausente/inválido => 1 (comportamento legado das Subways). Espelha fn_custo_produto (migration 157).
 * @param {string} produtoId @param {object} grafo @returns {number}
 */
export function rendimentoDe(produtoId, grafo) {
  const r = Number(grafo.rendimentoById?.get(produtoId));
  return Number.isFinite(r) && r > 0 ? r : 1;
}

/** Uma linha da ficha está ativa? (coluna nova — default true se ausente). */
const linhaAtiva = (f) => f.ativo !== false;

/**
 * Custo total de um produto: explode a ficha até o insumo cru e soma
 * quantidade(base) × preço_unitário. Espelha exatamente fn_custo_produto.
 * @param {string} produtoId @param {object} grafo @returns {number}
 */
/**
 * Há revenda sem custo informado nesta ficha (em qualquer nível)? Então o custo é DESCONHECIDO: o total calculado não
 * pode ser mostrado nem gravado, porque contaria essa parte como zero.
 */
export function custoDesconhecido(produtoId, grafo, vistos = new Set()) {
  if (!grafo.revendaById?.size) return false;
  if (grafo.revendaById.has(produtoId)) return !(Number(grafo.revendaById.get(produtoId)) > 0);
  if (vistos.has(produtoId)) return false;
  vistos.add(produtoId);
  return (grafo.fichaByProd.get(produtoId) ?? []).some((f) => linhaAtiva(f) && f.subproduto_id && custoDesconhecido(f.subproduto_id, grafo, vistos));
}

export function custoTotalProduto(produtoId, grafo, prof = 0) {
  if (prof > PROF_MAX) return 0;
  if (grafo.revendaById?.has(produtoId)) return Number(grafo.revendaById.get(produtoId) ?? 0);
  let total = 0;
  for (const f of grafo.fichaByProd.get(produtoId) ?? []) {
    if (!linhaAtiva(f)) continue;
    const qtd = Number(f.quantidade) || 0;
    if (f.insumo_id) {
      const ins = grafo.insumoById.get(f.insumo_id);
      total += qtd * Number(ins?.preco_unitario ?? 0);
    } else if (f.subproduto_id) {
      // custoTotalProduto(sub) já é o custo POR UNIDADE de rendimento da submontagem.
      total += qtd * custoTotalProduto(f.subproduto_id, grafo, prof + 1);
    }
  }
  // Custo UNITÁRIO: o lote (soma das linhas) dividido pelo que ele rende.
  return total / rendimentoDe(produtoId, grafo);
}

/** Variação de custo, desde a homologação, a partir da qual a tela avisa (não invalida). */
export const HOMOLOGACAO_TOLERANCIA_CUSTO = 0.005;

/**
 * Homologação TÉCNICA: o estado gravado. Quem devolve a ficha para revisão é o banco (gatilhos 158/180), quando muda a
 * receita, o rendimento, o aproveitamento ou o padrão de preparo. Mudança de CUSTO não invalida a receita aprovada:
 * volta em `custo_variacao` (fração) quando passa da tolerância, para virar aviso financeiro à parte.
 * @returns {{estado: string, motivo: string|null, custo_variacao?: number}}
 */
export function homologacaoEfetiva(produtoId, grafo) {
  const estado = grafo.homologacaoById?.get(produtoId) ?? "nao_aplicavel";
  const motivo = grafo.homologacaoMotivoById?.get(produtoId) ?? null;
  if (estado !== "homologada") return { estado, motivo: estado === "pendente" ? motivo : null };
  const base = Number(grafo.homologadoCustoById?.get(produtoId));
  if (Number.isFinite(base) && base > 0) {
    const variacao = (custoTotalProduto(produtoId, grafo) - base) / base;
    if (Math.abs(variacao) > HOMOLOGACAO_TOLERANCIA_CUSTO) return { estado, motivo: null, custo_variacao: variacao };
  }
  return { estado, motivo: null };
}

/**
 * Custo da MÃO DE OBRA por unidade — indicador À PARTE do CMV de ingredientes/embalagens.
 * Null se faltar o custo por minuto de qualquer função (não inventa valor).
 * @param {Array<{minutos: number|string, custo_minuto: number|string|null}>} linhas
 * @param {number} rendimento
 * @returns {number|null}
 */
export function custoMaoDeObraUnitario(linhas, rendimento = 1) {
  if (!linhas?.length) return 0;
  let total = 0;
  for (const l of linhas) {
    if (l.custo_minuto == null || l.custo_minuto === "") return null;
    total += (Number(l.minutos) || 0) * Number(l.custo_minuto);
  }
  const r = Number(rendimento);
  return total / (Number.isFinite(r) && r > 0 ? r : 1);
}

/**
 * Mão de obra de um produto, SEMPRE separada do CMV: a própria (linhas da ficha) + a herdada das preparações usadas
 * (a planilha soma a MOD da base no custo da ficha que a usa). Null = faltou o custo por minuto em algum ponto.
 * @param {string} produtoId @param {object} grafo @param {Map<string, Array>} modPorProduto de carregarMaoDeObra()
 * @returns {{linhas: Array, proprio_lote: number|null, herdado_lote: number|null, total_lote: number|null, custo_unitario: number|null}}
 */
export function maoDeObraDoProduto(produtoId, grafo, modPorProduto) {
  const lote = (pid, prof = 0) => {
    if (prof > PROF_MAX) return { proprio: null, herdado: null };
    const linhas = modPorProduto.get(pid) ?? [];
    const proprio = linhas.every((l) => l.custo_minuto != null && l.custo_minuto !== "")
      ? linhas.reduce((s, l) => s + (Number(l.minutos) || 0) * Number(l.custo_minuto), 0) : null;
    let herdado = 0;
    for (const f of grafo.fichaByProd.get(pid) ?? []) {
      if (!linhaAtiva(f) || !f.subproduto_id) continue;
      const sub = lote(f.subproduto_id, prof + 1);
      const subTotal = sub.proprio == null || sub.herdado == null ? null : sub.proprio + sub.herdado;
      if (subTotal == null) { herdado = null; break; }
      herdado += (Number(f.quantidade) || 0) * (subTotal / rendimentoDe(f.subproduto_id, grafo));
    }
    return { proprio, herdado };
  };
  const { proprio, herdado } = lote(produtoId);
  const total = proprio == null || herdado == null ? null : proprio + herdado;
  return {
    linhas: modPorProduto.get(produtoId) ?? [], proprio_lote: proprio, herdado_lote: herdado, total_lote: total,
    custo_unitario: total == null ? null : total / rendimentoDe(produtoId, grafo),
  };
}

/** Carrega a mão de obra por produto (tabela da migration 157). Só para as telas novas — nunca no caminho legado. */
export async function carregarMaoDeObra(organizacaoId) {
  // Paginado; (produto_id, funcao) é único por produto (o importador soma a mesma função), logo a ordem é total.
  const { data, error } = await lerTudo((de, ate) => supabase
    .from("ficha_mao_de_obra").select("produto_id, funcao, minutos, custo_minuto").eq("organizacao_id", organizacaoId)
    .order("produto_id").order("funcao").range(de, ate));
  if (error) throw ApiError.internal(error.message);
  const porProduto = new Map();
  for (const l of data ?? []) {
    if (!porProduto.has(l.produto_id)) porProduto.set(l.produto_id, []);
    porProduto.get(l.produto_id).push(l);
  }
  return porProduto;
}

/**
 * Componentes DIRETOS (1 nível) de um produto, prontos para a ficha editável.
 * Cada linha traz o custo por unidade-base e o custo aplicado no produto.
 * @param {string} produtoId @param {object} grafo
 */
export function componentesDiretos(produtoId, grafo) {
  const linhas = (grafo.fichaByProd.get(produtoId) ?? [])
    .slice()
    .sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0) || String(a.created_at).localeCompare(String(b.created_at)));

  return linhas.map((f) => {
    const ativo = linhaAtiva(f);
    if (f.insumo_id) {
      const ins = grafo.insumoById.get(f.insumo_id) ?? {};
      const custoUnitarioBase = ins.preco_unitario != null ? Number(ins.preco_unitario) : null;
      const unidadeBase = ins.unidade_medida ?? "un";
      // Unidade/qtd "como o usuário digitou" (colunas novas) ou fallback à base.
      const unidadeUso = f.unidade_uso ?? unidadeBase;
      const quantidadeInformada = f.quantidade_informada != null ? Number(f.quantidade_informada) : Number(f.quantidade);
      const custoAplicado = (Number(f.quantidade) || 0) * Number(custoUnitarioBase ?? 0);
      return {
        ficha_id: f.id,
        tipo: "insumo",
        insumo_id: f.insumo_id,
        nome: ins.nome ?? "?",
        categoria: ins.tipo ?? null,
        insumo_ativo: ins.ativo !== false,
        quantidade: quantidadeInformada,
        unidade: unidadeUso,
        quantidade_base: Number(f.quantidade),
        unidade_base: unidadeBase,
        custo_unitario_base: custoUnitarioBase,
        custo_aplicado: custoUnitarioBase == null ? null : custoAplicado,
        custo_zero_declarado: ins.custo_zero_declarado === true,
        peso_bruto: f.peso_bruto ?? null, peso_liquido: f.peso_liquido ?? null, indice_coccao: f.indice_coccao ?? null,
        observacao: f.observacao ?? null,
        ativo,
      };
    }
    // Submontagem / combo (produto dentro de produto)
    const custoSub = custoDesconhecido(f.subproduto_id, grafo) ? null : custoTotalProduto(f.subproduto_id, grafo);
    return {
      ficha_id: f.id,
      tipo: "submontagem",
      subproduto_id: f.subproduto_id,
      nome: grafo.nomeProdById.get(f.subproduto_id) ?? "?",
      categoria: null,
      insumo_ativo: true,
      quantidade: Number(f.quantidade),
      // preparação usada por peso/volume: a unidade é a do rendimento dela (g, ml…); sem unidade (Subways) segue "un"
      unidade: grafo.unidadeRendimentoById?.get(f.subproduto_id) ?? "un",
      quantidade_base: Number(f.quantidade),
      unidade_base: grafo.unidadeRendimentoById?.get(f.subproduto_id) ?? "un",
      custo_unitario_base: custoSub,
      custo_aplicado: custoSub == null ? null : Number(f.quantidade) * custoSub,
      observacao: f.observacao ?? null,
      ativo: linhaAtiva(f),
    };
  });
}

/**
 * Ingredientes EXPLODIDOS até o insumo cru (acumula por insumo), no formato
 * que o modal de produto já consome. Mantido para compatibilidade visual.
 * @param {string} produtoId @param {object} grafo
 */
export function ingredientesExplodidos(produtoId, grafo) {
  const acumulado = new Map(); // insumo_id -> qtd base
  const explode = (pid, mult, prof = 0) => {
    if (prof > PROF_MAX) return;
    const rend = rendimentoDe(pid, grafo);
    for (const f of grafo.fichaByProd.get(pid) ?? []) {
      if (!linhaAtiva(f)) continue;
      const q = ((Number(f.quantidade) || 0) * mult) / rend;
      if (f.insumo_id) acumulado.set(f.insumo_id, (acumulado.get(f.insumo_id) ?? 0) + q);
      else if (f.subproduto_id) explode(f.subproduto_id, q, prof + 1);
    }
  };
  explode(produtoId, 1);

  return [...acumulado.entries()]
    .map(([iid, q]) => {
      const ins = grafo.insumoById.get(iid) ?? {};
      const custoUnit = ins.preco_unitario != null ? Number(ins.preco_unitario) : null;
      return {
        nome: ins.nome ?? "?",
        unidade: ins.unidade_medida ?? null,
        quantidade: q,
        custo_unitario: custoUnit,
        custo_total: custoUnit == null ? null : q * custoUnit,
        sem_custo: custoUnit == null || custoUnit <= 0,
      };
    })
    .sort((a, b) => (b.custo_total ?? 0) - (a.custo_total ?? 0));
}

/**
 * Resumo de custo/CMV/margem/status de um produto, a partir do grafo.
 * @param {{produtoId: string, grafo: object, precoVenda?: number|null, custoManual?: number|null}} p
 */
export function resumoProduto({ produtoId, grafo, precoVenda = null, custoManual = null }) {
  const componentes = componentesDiretos(produtoId, grafo);
  const custoCalculado = custoDesconhecido(produtoId, grafo) ? null : custoTotalProduto(produtoId, grafo);
  const custo = custoManual != null ? Number(custoManual) : custoCalculado;
  const temPreco = precoVenda != null && Number(precoVenda) > 0;
  const status = statusFicha({
    componentes: componentes.map((c) => ({ custoUnitarioBase: c.custo_unitario_base, insumoAtivo: c.insumo_ativo, custoZeroDeclarado: c.custo_zero_declarado })),
    temPreco,
  });
  // custo desconhecido não vira zero: sem margem e sem CMV
  const m = custo == null ? { reais: null, pct: null } : margem(custo, precoVenda);
  // Só apresenta CMV quando a ficha está íntegra — nunca um CMV "falso".
  const cmv = custo == null || status.chave === "insumo_sem_custo" ? null : cmvPct(custo, precoVenda);

  // CMV HOMOLOGADO: só existe com ficha íntegra E sem homologação pendente. Nunca um número "provisório" disfarçado.
  const { estado: homologacao, motivo: homologacaoMotivo } = homologacaoEfetiva(produtoId, grafo);
  const fichaIntegra = !["sem_componentes", "insumo_sem_custo", "insumo_inativo"].includes(status.chave);
  let cmvHomologado = null;
  let motivoSemCmvHomologado = null;
  if (!fichaIntegra) motivoSemCmvHomologado = "ficha_incompleta";
  else if (homologacao === "pendente") motivoSemCmvHomologado = "pendente_homologacao";
  else if (!temPreco) motivoSemCmvHomologado = "sem_preco";
  else cmvHomologado = cmv;
  return {
    rendimento: rendimentoDe(produtoId, grafo),
    homologacao, homologacao_motivo: homologacaoMotivo,
    cmv_homologado_pct: cmvHomologado,
    motivo_sem_cmv_homologado: motivoSemCmvHomologado,
    componentes,
    qtd_componentes: componentes.length,
    custo,
    custo_calculado: custoCalculado,
    custo_manual: custoManual,
    cmv_pct: cmv,
    margem_reais: m.reais,
    margem_pct: m.pct,
    status_ficha: status,
  };
}

/**
 * `alvoId` é alcançável a partir de `produtoId` seguindo as submontagens (linhas ativas)? Usado para recusar ciclos:
 * ao pôr a preparação S na receita de P, recusa se P já é usado (direta/indiretamente) por S.
 * @param {string} produtoId @param {string} alvoId @param {object} grafo
 */
export function dependeDe(produtoId, alvoId, grafo) {
  const vistos = new Set();
  const pilha = [produtoId];
  while (pilha.length) {
    const atual = pilha.pop();
    if (atual === alvoId) return true;
    if (vistos.has(atual)) continue;
    vistos.add(atual);
    for (const f of grafo.fichaByProd.get(atual) ?? []) if (f.subproduto_id && linhaAtiva(f)) pilha.push(f.subproduto_id);
  }
  return false;
}

/**
 * Ids dos produtos afetados por um insumo (direta ou indiretamente, via
 * submontagens/combos). Percorre a ficha de baixo para cima até o ponto fixo.
 * @param {string} insumoId @param {object} grafo @returns {string[]}
 */
export function produtosAfetadosPorInsumo(insumoId, grafo) {
  const afetados = new Set();
  // Nível 0: produtos que usam o insumo diretamente (linha ativa).
  for (const [produtoId, linhas] of grafo.fichaByProd) {
    if (linhas.some((f) => linhaAtiva(f) && f.insumo_id === insumoId)) afetados.add(produtoId);
  }
  // Propaga para quem usa esses produtos como submontagem, até estabilizar.
  let cresceu = true;
  while (cresceu) {
    cresceu = false;
    for (const [produtoId, linhas] of grafo.fichaByProd) {
      if (afetados.has(produtoId)) continue;
      if (linhas.some((f) => linhaAtiva(f) && f.subproduto_id && afetados.has(f.subproduto_id))) {
        afetados.add(produtoId);
        cresceu = true;
      }
    }
  }
  return [...afetados];
}

/**
 * Uso DIRETO (1 nível) de um insumo específico dentro de UM produto — a
 * linha exata da ficha, se existir, já com quantidade/unidade/custo aplicado
 * calculados. Diferente de `produtosAfetadosPorInsumo` (que também enxerga
 * uso INDIRETO via submontagem, sem uma quantidade única de sentido nesse
 * caso). Usado pelo Agente Crescer para "quanto desse insumo tem no produto
 * X" — nunca inventa uma quantidade quando o uso é só indireto: devolve null.
 * @param {string} produtoId @param {string} insumoId @param {object} grafo
 * @returns {{quantidade: number, unidade: string, custoAplicado: number}|null}
 */
export function usoDiretoDeInsumo(produtoId, insumoId, grafo) {
  const linha = (grafo.fichaByProd.get(produtoId) ?? []).find((f) => linhaAtiva(f) && f.insumo_id === insumoId);
  if (!linha) return null;
  const ins = grafo.insumoById.get(insumoId);
  const custoUnitarioBase = ins?.preco_unitario != null ? Number(ins.preco_unitario) : null;
  if (custoUnitarioBase == null) return null;
  const quantidade = Number(linha.quantidade) || 0;
  return { quantidade, unidade: ins.unidade_medida ?? "un", custoAplicado: quantidade * custoUnitarioBase };
}

/**
 * O próprio produto + todos que o usam como submontagem/combo (recursivo).
 * Usado para recalcular em cascata quando a ficha de um produto muda.
 * @param {string} produtoId @param {object} grafo @returns {string[]}
 */
export function produtosAfetadosPorProduto(produtoId, grafo) {
  const afetados = new Set([produtoId]);
  let cresceu = true;
  while (cresceu) {
    cresceu = false;
    for (const [pid, linhas] of grafo.fichaByProd) {
      if (afetados.has(pid)) continue;
      if (linhas.some((f) => linhaAtiva(f) && f.subproduto_id && afetados.has(f.subproduto_id))) {
        afetados.add(pid);
        cresceu = true;
      }
    }
  }
  return [...afetados];
}

/**
 * Recalcula e grava produtos.custo_cache para uma lista de produtos.
 * Respeita custo_manual (override) — igual a fn_custo_produto.
 * Best-effort por produto: uma falha isolada não derruba o lote.
 * @param {{organizacaoId: string, produtoIds: string[], grafo?: object}} p
 * @returns {Promise<number>} quantidade de produtos recalculados
 */
export async function recalcularCache({ organizacaoId, produtoIds, grafo }) {
  if (!produtoIds?.length) return 0;
  const g = grafo ?? (await carregarGrafo(organizacaoId));

  // custo_manual dos produtos alvo (override vence o calculado). Vem do grafo COMPLETO (select * paginado): evita um
  // `.in()` com centenas de ids (URL grande e teto de 1.000 linhas).
  const manualById = new Map((g.produtos ?? []).map((p) => [p.id, p.custo_manual]));

  let ok = 0;
  for (const pid of produtoIds) {
    const manual = manualById.get(pid);
    // custo desconhecido grava NULO (nunca zero)
    const custo = manual != null ? Number(manual) : custoDesconhecido(pid, g) ? null : custoTotalProduto(pid, g);
    const { error } = await supabase
      .from("produtos").update({ custo_cache: custo }).eq("id", pid).eq("organizacao_id", organizacaoId);
    if (!error) ok += 1;
    else console.warn("[custo] recalc falhou para", pid, error.message);
  }
  return ok;
}
