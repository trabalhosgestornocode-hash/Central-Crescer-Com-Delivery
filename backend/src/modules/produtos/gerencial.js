// Produtos / CMV — leituras gerenciais, puras sobre o grafo. Nenhum cálculo de custo próprio: custo, margem e mão de
// obra vêm do motor. Aqui só se juntam procedência (preço de referência, peso, custo de referência) e a árvore da ficha.
import { custoTotalProduto, custoDesconhecido, maoDeObraDoProduto } from "./custo.js";

const PESO = new Set(["g", "kg", "ml", "l"]);
const CUSTO_REFERENCIA = "referencia_autorizada"; // insumos.origem
const ativa = (f) => f.ativo !== false;
const TOLERANCIA_MARGEM = 0.15; // distância aceita entre a margem do preço digitado e a margem que a própria ficha pretende

/**
 * O preço escrito na ficha é da mesma unidade do custo? Devolve null quando sim, ou o motivo de não confiar.
 * Item custeado por peso: a ficha não diz se o preço é do quilo ou da porção. Unidade: o preço precisa ser coerente
 * com a margem pretendida na própria ficha.
 */
export function motivoReferencia({ preco, custo, unidade, margemDesejada }) {
  if (PESO.has(unidade)) return "unidade_do_preco";
  if (custo == null || !(custo > 0)) return "sem_custo";
  const alvo = Number(margemDesejada);
  if (!(alvo > 0 && alvo < 1)) return "ficha_sem_margem";
  return Math.abs(1 - custo / preco - alvo) <= TOLERANCIA_MARGEM ? null : "preco_nao_confere";
}
const linhas = (id, grafo) => (grafo.fichaByProd.get(id) ?? []).filter(ativa);
export const ehEmbalagem = (ins) => ins?.tipo === "embalagem";

/** A ficha usa (em qualquer nível) algum insumo cujo preço é uma referência autorizada, e não um preço de compra? */
export function usaCustoDeReferencia(id, grafo, vistos = new Set()) {
  if (vistos.has(id)) return false;
  vistos.add(id);
  return linhas(id, grafo).some((f) => (f.subproduto_id ? usaCustoDeReferencia(f.subproduto_id, grafo, vistos) : grafo.insumoById.get(f.insumo_id)?.origem === CUSTO_REFERENCIA));
}

/** De onde vem o peso usado no custo por kg. Nunca "medido": o sistema não registra pesagem. */
export function origemDoPeso(nome, unidade, pendencias = []) {
  if (!PESO.has(unidade)) return null;
  if (pendencias.some((p) => ["porcionamento_autorizado", "quantidade_autorizada", "rendimento_autorizado"].includes(p.codigo))) return "autorizado";
  if (/PESO \d|\d{3} ?GR\b|\d{3},\d{2} ?GR/i.test(nome)) return "declarado_no_nome";
  return "ficha";
}

/** Campos gerenciais somados a cada item do catálogo (sem alterar nenhum campo existente). */
export function complementar(itens, { grafo, maoDeObra, origens }) {
  return itens.map((i) => {
    const o = origens.get(i.id);
    const oficial = i.canais?.length > 0;
    const naFicha = Number(o?.referencia?.preco_venda_planilha);
    // preço escrito na ficha: só é referência quando não há preço comercial, e nunca para preparação
    const preco_referencia = !oficial && i.vendavel && i.tipo !== "submontagem" && naFicha > 0 ? naFicha : null;
    const motivo = preco_referencia ? motivoReferencia({ preco: preco_referencia, custo: i.custo, unidade: i.unidade_rendimento, margemDesejada: o?.referencia?.margem_desejada_planilha }) : null;
    const conferida = !!preco_referencia && !motivo && i.custo != null;
    const mod = i.custo == null ? null : maoDeObraDoProduto(i.id, grafo, maoDeObra).custo_unitario;
    return {
      ...i,
      preco_referencia,
      referencia_motivo: motivo,
      categoria_ficha: o?.referencia?.fontes?.[0]?.categoria ?? null,
      cmv_referencia_pct: conferida ? (i.custo / preco_referencia) * 100 : null,
      margem_referencia: conferida ? preco_referencia - i.custo : null,
      mao_de_obra: mod > 0 ? mod : null,
      sem_composicao: !i.revenda && linhas(i.id, grafo).length === 0,
      peso_origem: origemDoPeso(i.nome, i.unidade_rendimento, o?.pendencias ?? []),
      custo_referencia: usaCustoDeReferencia(i.id, grafo),
    };
  });
}

/** Composição da ficha com as preparações abertas. Custos desconhecidos ficam nulos (nunca zero). */
export function arvoreDaFicha(produtoId, grafo, maoDeObra, prof = 0, caminho = new Set()) {
  const p = grafo.produtos.find((x) => x.id === produtoId);
  const rendimento = Number(p?.rendimento) > 0 ? Number(p.rendimento) : 1;
  const novoCaminho = new Set(caminho).add(produtoId);
  const itens = linhas(produtoId, grafo).map((f) => {
    const quantidade = Number(f.quantidade);
    if (f.subproduto_id) {
      const sub = grafo.produtos.find((x) => x.id === f.subproduto_id);
      const unit = custoDesconhecido(f.subproduto_id, grafo) ? null : custoTotalProduto(f.subproduto_id, grafo);
      return {
        tipo: "preparacao", id: f.subproduto_id, nome: sub?.nome ?? "item removido", quantidade, unidade: sub?.unidade_rendimento ?? "un",
        custo_unitario: unit, custo: unit == null ? null : unit * quantidade, embalagem: false,
        filhos: prof < 5 && sub && !novoCaminho.has(f.subproduto_id) ? arvoreDaFicha(f.subproduto_id, grafo, maoDeObra, prof + 1, novoCaminho) : null,
      };
    }
    const ins = grafo.insumoById.get(f.insumo_id);
    const preco = Number(ins?.preco_unitario) > 0 ? Number(ins.preco_unitario) : ins?.custo_zero_declarado ? 0 : null;
    return {
      tipo: "insumo", id: f.insumo_id, nome: ins?.nome ?? "insumo removido", quantidade, unidade: ins?.unidade_medida ?? "",
      custo_unitario: preco, custo: preco == null ? null : preco * quantidade, embalagem: ehEmbalagem(ins), custo_referencia: ins?.origem === CUSTO_REFERENCIA,
    };
  });
  const custo_lote = itens.length && itens.every((x) => x.custo != null) ? itens.reduce((s, x) => s + x.custo, 0) : null;
  const mod = maoDeObraDoProduto(produtoId, grafo, maoDeObra);
  return {
    id: produtoId, nome: p?.nome ?? "", rendimento, unidade_rendimento: p?.unidade_rendimento ?? null, itens,
    custo_lote, custo_unitario: custo_lote == null ? null : custo_lote / rendimento,
    custo_embalagem_lote: itens.filter((x) => x.embalagem).reduce((s, x) => s + (x.custo ?? 0), 0),
    mao_de_obra: { lote: mod.total_lote > 0 ? mod.total_lote : null, unitario: mod.custo_unitario > 0 ? mod.custo_unitario : null, linhas: mod.linhas.map((l) => ({ funcao: l.funcao, minutos: Number(l.minutos), custo_minuto: l.custo_minuto == null ? null : Number(l.custo_minuto) })) },
  };
}

/** Insumos com os dependentes (diretos e por meio de preparações). */
export function insumosComDependentes(grafo) {
  const usadoDireto = new Map(); const usadoPor = new Map();
  for (const [pid, ls] of grafo.fichaByProd) for (const f of ls.filter(ativa)) {
    if (f.insumo_id) (usadoDireto.get(f.insumo_id) ?? usadoDireto.set(f.insumo_id, new Set()).get(f.insumo_id)).add(pid);
    else if (f.subproduto_id) (usadoPor.get(f.subproduto_id) ?? usadoPor.set(f.subproduto_id, new Set()).get(f.subproduto_id)).add(pid);
  }
  const nome = new Map(grafo.produtos.map((p) => [p.id, p]));
  return [...grafo.insumoById.values()].filter((i) => i.ativo !== false).map((i) => {
    const diretos = usadoDireto.get(i.id) ?? new Set(); const todos = new Set(diretos); const fila = [...diretos];
    while (fila.length) for (const pai of usadoPor.get(fila.pop()) ?? []) if (!todos.has(pai)) { todos.add(pai); fila.push(pai); }
    return {
      id: i.id, nome: i.nome, tipo: i.tipo, unidade: i.unidade_medida, preco_compra: i.preco_caixa == null ? null : Number(i.preco_caixa), quantidade_embalagem: i.rendimento == null ? null : Number(i.rendimento),
      custo_unitario: Number(i.preco_unitario) > 0 ? Number(i.preco_unitario) : i.custo_zero_declarado ? 0 : null, custo_zero: !!i.custo_zero_declarado,
      referencia: i.origem === CUSTO_REFERENCIA, observacao: i.origem === CUSTO_REFERENCIA ? i.descricao ?? null : null, atualizado_em: i.preco_atualizado_em ?? i.updated_at ?? null,
      fichas: [...todos].map((id) => ({ id, nome: nome.get(id)?.nome, vendavel: nome.get(id)?.vendavel !== false && nome.get(id)?.tipo !== "submontagem", direto: diretos.has(id) })).filter((x) => x.nome).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
    };
  }).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

const PREFIXO_FOTO = "storage:fichas-fotos/";
/** Caminho no bucket de uma foto desta empresa; qualquer outro valor devolve null. */
export const caminhoDaFoto = (url, organizacaoId) => {
  if (typeof url !== "string" || !url.startsWith(PREFIXO_FOTO)) return null;
  const caminho = url.slice(PREFIXO_FOTO.length);
  return caminho.startsWith(`${organizacaoId}/`) && !caminho.includes("..") ? caminho : null;
};
/** Troca a referência interna pela URL assinada. Link https é mantido; o resto vira "sem foto". */
export function aplicarFotos(itens, organizacaoId, urls) {
  return itens.map((i) => {
    const caminho = caminhoDaFoto(i.imagem_url, organizacaoId);
    const url = caminho ? urls.get(caminho) ?? null : /^https?:\/\//i.test(i.imagem_url ?? "") ? i.imagem_url : null;
    return { ...i, imagem_url: url };
  });
}
