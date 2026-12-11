// Leitura do editor, prévias (sem gravação) e salvamento da composição. Tudo escopado pela organização do contexto.
import { supabase } from "../../config/supabase.js";
import { ApiError } from "../../shared/ApiError.js";
import * as v from "../../shared/validar.js";
import { carregarGrafo, lerTudo, componentesDiretos, recalcularCache, produtosAfetadosPorProduto, custoTotalProduto, custoDesconhecido } from "./custo.js";
import { registrarHistorico } from "./produtos.service.js";
import { aplicarMudancas, marcaDaReceita, impactoDaReceita, impactoDoInsumo, comparar, precoParaMeta } from "./edicao.js";

/** Maior preço oficial de cada produto, a mesma regra do catálogo. */
async function precosVigentes(grafo) {
  const ids = grafo.produtos.map((p) => p.id);
  const mapa = new Map();
  for (let i = 0; i < ids.length; i += 150) {
    const bloco = ids.slice(i, i + 150);
    const r = await lerTudo((de, ate) => supabase.from("produto_precos").select("id, produto_id, preco").in("produto_id", bloco).order("id").range(de, ate));
    if (r.error) throw ApiError.internal(r.error.message);
    for (const l of r.data) if (Number(l.preco) > (mapa.get(l.produto_id) ?? 0)) mapa.set(l.produto_id, Number(l.preco));
  }
  return mapa;
}

async function carregar(organizacaoId, produtoId) {
  const id = v.uuid(produtoId, "Produto");
  const grafo = await carregarGrafo(organizacaoId);
  const produto = grafo.produtos.find((p) => p.id === id);
  if (!produto) throw ApiError.notFound("Produto não encontrado nesta unidade.");
  return { id, grafo, produto };
}

export async function editor({ organizacaoId, produtoId }) {
  const { id, grafo, produto } = await carregar(organizacaoId, produtoId);
  const unidades = (u) => ({ g: ["g", "kg"], kg: ["kg", "g"], ml: ["ml", "l"], l: ["l", "ml"] })[u] ?? [u ?? "un"];
  return {
    produto: { id, nome: produto.nome, tipo: produto.tipo, vendavel: produto.vendavel !== false, revenda: produto.revenda === true, rendimento: produto.rendimento, unidade_rendimento: produto.unidade_rendimento, homologacao: produto.homologacao ?? null, disponibilidade: produto.disponibilidade ?? "ativo" },
    marca: marcaDaReceita(id, grafo),
    linhas: componentesDiretos(id, grafo).filter((c) => c.ativo).map((c) => ({ ...c, unidades: c.tipo === "insumo" ? unidades(c.unidade_base) : [c.unidade] })),
    custo: custoDesconhecido(id, grafo) ? null : custoTotalProduto(id, grafo),
    usado_em: produtosAfetadosPorProduto(id, grafo).filter((x) => x !== id).map((x) => ({ id: x, nome: grafo.nomeProdById.get(x) })),
    opcoes: [
      ...[...grafo.insumoById.values()].filter((i) => i.ativo !== false).map((i) => ({ insumo_id: i.id, nome: i.nome, unidades: unidades(i.unidade_medida), custo_unitario: Number(i.preco_unitario) > 0 ? Number(i.preco_unitario) : i.custo_zero_declarado ? 0 : null, preco_caixa: i.preco_caixa ?? null, rendimento: i.rendimento ?? null })),
      ...grafo.produtos.filter((p) => p.tipo === "submontagem" && p.ativo !== false && p.id !== id).map((p) => ({ subproduto_id: p.id, nome: p.nome, unidades: [p.unidade_rendimento ?? "un"], custo_unitario: custoDesconhecido(p.id, grafo) ? null : custoTotalProduto(p.id, grafo) })),
    ].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
  };
}

/** Prévia: nada é gravado. */
export async function previa({ organizacaoId, produtoId, body }) {
  const { id, grafo } = await carregar(organizacaoId, produtoId);
  const precos = await precosVigentes(grafo);
  const meta = Number(body?.meta) || null;
  const novoPreco = Number(body?.preco);
  const { produto, outros, depois } = impactoDaReceita(grafo, id, body?.mudancas ?? [], precos);
  const final = novoPreco > 0 ? comparar(id, grafo, depois, precos.get(id) ?? null, novoPreco) : produto;
  const linhas = componentesDiretos(id, depois).filter((c) => c.ativo);
  return { linhas, produto: final, outros: outros.slice(0, 40), total_outros: outros.length, preco_para_meta: precoParaMeta(final.depois.custo, meta), meta, grava: false };
}

export async function previaInsumo({ organizacaoId, insumoId, body }) {
  const id = v.uuid(insumoId, "Insumo");
  const grafo = await carregarGrafo(organizacaoId);
  const r = impactoDoInsumo(grafo, id, body ?? {}, await precosVigentes(grafo));
  return { ...r, afetados: r.afetados.slice(0, 40), total_afetados: r.afetados.length, grava: false };
}

/**
 * Salva a composição proposta num ÚNICO comando (upsert): ou todas as linhas mudam, ou nenhuma.
 * A marca recusa a gravação quando a ficha mudou desde que foi aberta.
 */
export async function salvar({ organizacaoId, produtoId, body, usuario }) {
  const { id, grafo } = await carregar(organizacaoId, produtoId);
  if (!body?.marca || body.marca !== marcaDaReceita(id, grafo)) throw new ApiError(409, "Esta ficha foi alterada por outra pessoa. Reabra para ver a versão atual antes de salvar.");
  const { alteradas, historico } = aplicarMudancas(grafo, id, body.mudancas);
  if (!alteradas.length) return { alteradas: 0 };
  const linhas = alteradas.map(({ updated_at: _, ...f }) => ({ ...f, quantidade: Number(f.quantidade) }));
  const { error } = await supabase.from("ficha_tecnica").upsert(linhas, { onConflict: "id", defaultToNull: false });
  if (error) throw ApiError.badRequest(`Nada foi gravado: ${error.message}`);
  // Daqui em diante a receita já está salva; histórico e cache não podem transformar o sucesso em erro.
  const aviso = [];
  await registrarHistorico({ organizacaoId, produtoId: id, usuario, mudancas: historico }).catch(() => aviso.push("O histórico desta alteração não foi registrado."));
  try {
    const atual = await carregarGrafo(organizacaoId);
    await recalcularCache({ organizacaoId, produtoIds: produtosAfetadosPorProduto(id, atual), grafo: atual });
  } catch { aviso.push("O custo em cache será atualizado no próximo recálculo."); }
  return { alteradas: linhas.length, avisos: aviso };
}
