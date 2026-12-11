// Leitura do editor, prévias (sem gravação) e salvamento da composição. Tudo escopado pela organização do contexto.
import { supabase } from "../../config/supabase.js";
import { ApiError } from "../../shared/ApiError.js";
import * as v from "../../shared/validar.js";
import { carregarGrafo, lerTudo, componentesDiretos, recalcularCache, produtosAfetadosPorProduto, custoTotalProduto, custoDesconhecido } from "./custo.js";
import { registrarHistorico, atualizarProduto } from "./produtos.service.js";
import { aplicarMudancas, marcaDaReceita, impactoDaReceita, impactoDoInsumo, comparar, precoParaMeta, marcaDaMaoDeObra, normalizarMaoDeObra, maoDeObraUnitaria } from "./edicao.js";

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

async function maoDeObraDe(organizacaoId, produtoId) {
  const { data, error } = await supabase.from("ficha_mao_de_obra").select("id, funcao, minutos, custo_minuto, ordem").eq("organizacao_id", organizacaoId).eq("produto_id", produtoId).order("ordem");
  if (error) throw ApiError.internal(error.message);
  return data ?? [];
}

const UNIDADES_RENDIMENTO = ["un", "g", "kg", "ml", "l"];
function rendimentoPedido(body, produto) {
  if (!body) return null;
  const valor = Number(body.valor);
  if (!Number.isFinite(valor) || !(valor > 0)) throw ApiError.badRequest("O rendimento deve ser maior que zero.");
  const unidade = body.unidade === undefined ? produto.unidade_rendimento ?? null : body.unidade || null;
  if (unidade != null && !UNIDADES_RENDIMENTO.includes(unidade)) throw ApiError.badRequest("Unidade do rendimento inválida.");
  return { valor, unidade };
}

export async function editor({ organizacaoId, produtoId }) {
  const { id, grafo, produto } = await carregar(organizacaoId, produtoId);
  const mao = await maoDeObraDe(organizacaoId, id);
  const unidades = (u) => ({ g: ["g", "kg"], kg: ["kg", "g"], ml: ["ml", "l"], l: ["l", "ml"] })[u] ?? [u ?? "un"];
  return {
    produto: { id, nome: produto.nome, tamanho: produto.tamanho ?? null, tipo: produto.tipo, vendavel: produto.vendavel !== false, revenda: produto.revenda === true, rendimento: produto.rendimento, unidade_rendimento: produto.unidade_rendimento, homologacao: produto.homologacao ?? null, disponibilidade: produto.disponibilidade ?? "ativo" },
    marca: marcaDaReceita(id, grafo),
    mao_de_obra: { linhas: mao.filter((l) => Number(l.minutos) > 0 || l.custo_minuto != null), marca: marcaDaMaoDeObra(mao), unitario: maoDeObraUnitaria(mao, Number(produto.rendimento) || 1) },
    linhas: componentesDiretos(id, grafo).filter((c) => c.ativo).map((c) => ({ ...c, unidades: c.tipo === "insumo" ? unidades(c.unidade_base) : [c.unidade] })),
    custo: custoDesconhecido(id, grafo) ? null : custoTotalProduto(id, grafo),
    usado_em: produtosAfetadosPorProduto(id, grafo).filter((x) => x !== id).map((x) => ({ id: x, nome: grafo.nomeProdById.get(x), homologada: grafo.produtos.find((q) => q.id === x)?.homologacao === "homologada" })),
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
  const rendimento = rendimentoPedido(body?.rendimento, grafo.produtos.find((p) => p.id === id));
  const { produto, outros, depois } = impactoDaReceita(grafo, id, body?.mudancas ?? [], precos, rendimento);
  const final = novoPreco > 0 ? comparar(id, grafo, depois, precos.get(id) ?? null, novoPreco) : produto;
  const linhas = componentesDiretos(id, depois).filter((c) => c.ativo);
  let mao_de_obra = null;
  if (body?.mao_de_obra) {
    const rend = Number(grafo.produtos.find((p) => p.id === id).rendimento) || 1;
    mao_de_obra = { antes: maoDeObraUnitaria(await maoDeObraDe(organizacaoId, id), rend), depois: maoDeObraUnitaria(normalizarMaoDeObra(body.mao_de_obra), rend) };
  }
  return { mao_de_obra, linhas, produto: final, outros: outros.slice(0, 40), total_outros: outros.length, preco_para_meta: precoParaMeta(final.depois.custo, meta), meta, grava: false };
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

/**
 * Rendimento e unidade: as validações, o histórico e o recálculo são os da edição oficial do produto
 * (atualizarProduto). O banco devolve a ficha para revisão.
 */
export async function salvarRendimento({ organizacaoId, produtoId, body, usuario }) {
  const { id, grafo, produto } = await carregar(organizacaoId, produtoId);
  if (!body?.marca || body.marca !== marcaDaReceita(id, grafo)) throw new ApiError(409, "Esta ficha foi alterada por outra pessoa. Reabra para ver a versão atual antes de salvar.");
  const pedido = rendimentoPedido({ valor: body.rendimento, unidade: body.unidade_rendimento }, produto);
  const usadaPor = produtosAfetadosPorProduto(id, grafo).length - 1;
  if (usadaPor && (produto.unidade_rendimento ?? null) !== pedido.unidade) {
    throw ApiError.badRequest(`A unidade não pode mudar: ${usadaPor} ficha(s) usam esta preparação e guardam a quantidade em "${produto.unidade_rendimento ?? "un"}". Ajuste essas fichas primeiro.`);
  }
  await atualizarProduto({ organizacaoId, id, usuario, dados: { rendimento: pedido.valor, unidade_rendimento: pedido.unidade } });
  return { rendimento: pedido.valor, unidade_rendimento: pedido.unidade };
}

/**
 * Mão de obra num único comando (upsert por produto e função). Função retirada vai a zero no mesmo comando e depois é
 * apagada. É um indicador à parte do CMV e, pela regra oficial, não devolve a ficha para revisão.
 */
export async function salvarMaoDeObra({ organizacaoId, produtoId, body, usuario }) {
  const { id } = await carregar(organizacaoId, produtoId);
  const atual = await maoDeObraDe(organizacaoId, id);
  if (!body?.marca || body.marca !== marcaDaMaoDeObra(atual)) throw new ApiError(409, "A mão de obra foi alterada por outra pessoa. Reabra antes de salvar.");
  const novas = normalizarMaoDeObra(body.linhas);
  const retiradas = atual.filter((a) => !novas.some((n) => n.funcao === a.funcao)).map((a) => ({ funcao: a.funcao, minutos: 0, custo_minuto: 0, ordem: 99 }));
  const linhas = [...novas, ...retiradas].map((l) => ({ ...l, organizacao_id: organizacaoId, produto_id: id }));
  if (linhas.length) {
    const { error } = await supabase.from("ficha_mao_de_obra").upsert(linhas, { onConflict: "produto_id,funcao", defaultToNull: false });
    if (error) throw ApiError.badRequest(`Nada foi gravado: ${error.message}`);
  }
  const resumo = (l) => l.filter((x) => Number(x.minutos) > 0).map((x) => `${x.funcao} ${Number(x.minutos)} min`).join(", ") || "sem mão de obra";
  await registrarHistorico({ organizacaoId, produtoId: id, usuario, mudancas: [{ campo: "mao_de_obra", rotulo: "Mão de obra", valor_anterior: resumo(atual), valor_novo: resumo(novas) }] }).catch(() => {});
  if (retiradas.length) await supabase.from("ficha_mao_de_obra").delete().eq("organizacao_id", organizacaoId).eq("produto_id", id).in("funcao", retiradas.map((r) => r.funcao));
  return { funcoes: novas.length };
}

/** Categorias comerciais já cadastradas nesta empresa. */
export async function categorias({ organizacaoId }) {
  const { data, error } = await supabase.from("categorias").select("id, nome").eq("organizacao_id", organizacaoId).eq("tipo", "produto").order("nome");
  if (error) throw ApiError.internal(error.message);
  return { itens: data ?? [] };
}

/** Cadastra a categoria escolhida pela pessoa (criando-a se preciso). Nada é recategorizado sozinho. */
export async function salvarCategoria({ organizacaoId, produtoId, body, usuario }) {
  const id = v.uuid(produtoId, "Produto");
  const { data: produto } = await supabase.from("produtos").select("id, categoria_id").eq("organizacao_id", organizacaoId).eq("id", id).maybeSingle();
  if (!produto) throw ApiError.notFound("Produto não encontrado nesta unidade.");
  const nome = String(body?.nome ?? "").trim().replace(/\s+/g, " ").slice(0, 60) || null;
  const { itens } = await categorias({ organizacaoId });
  let alvo = nome ? itens.find((c) => c.nome.toLowerCase() === nome.toLowerCase()) : null;
  if (nome && !alvo) {
    const r = await supabase.from("categorias").insert({ organizacao_id: organizacaoId, nome, tipo: "produto" }).select("id, nome").single();
    // outra pessoa pode ter criado a mesma categoria agora: usa a que ficou
    alvo = r.error ? (await categorias({ organizacaoId })).itens.find((c) => c.nome.toLowerCase() === nome.toLowerCase()) : r.data;
    if (!alvo) throw ApiError.badRequest(r.error.message);
  }
  const { error } = await supabase.from("produtos").update({ categoria_id: alvo?.id ?? null }).eq("organizacao_id", organizacaoId).eq("id", id);
  if (error) throw ApiError.badRequest(error.message);
  const antes = itens.find((c) => c.id === produto.categoria_id)?.nome ?? null;
  if (antes !== (alvo?.nome ?? null)) await registrarHistorico({ organizacaoId, produtoId: id, usuario, mudancas: [{ campo: "categoria", rotulo: "Categoria comercial", valor_anterior: antes, valor_novo: alvo?.nome ?? null }] }).catch(() => {});
  return { categoria: alvo?.nome ?? null };
}
