// Conferência de quantidades suspeitas: listar com impacto, confirmar/adiar, corrigir em lote e desfazer.
import { supabase } from "../../config/supabase.js";
import { ApiError } from "../../shared/ApiError.js";
import * as v from "../../shared/validar.js";
import { carregarGrafo, custoTotalProduto, produtosAfetadosPorProduto, recalcularCache, lerTudo } from "./custo.js";
import { linhasSuspeitas } from "./quantidades.js";

const indisponivel = (e) => /does not exist|schema cache|could not find|violates check constraint/i.test(e?.message ?? "");
const SEM_182 = "Recurso ainda não disponível neste ambiente (migration 182 não aplicada).";

/** Grafo com as quantidades novas aplicadas só em memória (para a prévia). */
function simular(grafo, trocas) {
  const fichaByProd = new Map([...grafo.fichaByProd].map(([pid, ls]) => [pid, ls.map((l) => (trocas.has(l.id) ? { ...l, quantidade: trocas.get(l.id) } : l))]));
  return { ...grafo, fichaByProd };
}

/** Fichas afetadas por mudar estas linhas: as próprias e todas as que as usam. */
function afetados(grafo, fichaIds) {
  return [...new Set(fichaIds.flatMap((id) => [id, ...produtosAfetadosPorProduto(id, grafo)]))];
}

const impacto = (antes, depois, ids) => ids.map((id) => ({ id, nome: antes.nomeProdById.get(id) ?? "?", custo_antes: custoTotalProduto(id, antes), custo_depois: custoTotalProduto(id, depois) }));

export async function listar({ organizacaoId }) {
  const grafo = await carregarGrafo(organizacaoId);
  const itens = linhasSuspeitas(grafo).map((s) => {
    const deps = afetados(grafo, [s.ficha_id]).filter((id) => id !== s.ficha_id);
    const depois = s.sugestao ? simular(grafo, new Map([[s.linha_id, s.sugestao]])) : null;
    return { ...s, ficha: grafo.nomeProdById.get(s.ficha_id), preparacao: grafo.nomeProdById.get(s.preparacao_id),
      custo_atual: custoTotalProduto(s.ficha_id, grafo), custo_sugerido: depois ? custoTotalProduto(s.ficha_id, depois) : null,
      dependentes: deps.map((id) => grafo.nomeProdById.get(id)) };
  }).sort((a, b) => a.preparacao.localeCompare(b.preparacao, "pt-BR") || a.ficha.localeCompare(b.ficha, "pt-BR"));
  const { data, error } = await supabase.from("catalogo_correcoes").select("lote_id, tipo, depois, justificativa, usuario_nome, created_at")
    .eq("organizacao_id", organizacaoId).order("created_at", { ascending: false }).limit(500);
  const registros = error ? [] : data ?? [];
  const revertidos = new Set(registros.filter((r) => r.tipo === "quantidade_reverter").map((r) => r.depois?.lote_revertido));
  const lotes = new Map();
  for (const r of registros.filter((x) => x.tipo === "quantidade_corrigir")) {
    const l = lotes.get(r.lote_id) ?? { lote_id: r.lote_id, linhas: 0, justificativa: r.justificativa, usuario: r.usuario_nome, quando: r.created_at, revertido: revertidos.has(r.lote_id) };
    l.linhas++; lotes.set(r.lote_id, l);
  }
  return { itens, lotes: [...lotes.values()] };
}

/** Valida o pedido contra a leitura atual e devolve as linhas suspeitas correspondentes. */
function resolverPedido(grafo, itens) {
  if (!Array.isArray(itens) || !itens.length || itens.length > 200) throw ApiError.badRequest("Selecione de 1 a 200 quantidades.");
  const porLinha = new Map(linhasSuspeitas(grafo).map((s) => [s.linha_id, s]));
  const vistos = new Set();
  return itens.map((i) => {
    const s = porLinha.get(v.uuid(i.linha_id, "Linha"));
    if (!s || vistos.has(s.linha_id)) throw new ApiError(409, "Uma das linhas já não está na conferência. Atualize a tela.");
    vistos.add(s.linha_id);
    const nova = Number(i.quantidade_nova);
    if (!Number.isFinite(nova) || nova <= 0) throw ApiError.badRequest("Informe a nova quantidade (maior que zero).");
    if (Number(i.quantidade_atual) !== s.quantidade) throw new ApiError(409, "Uma quantidade mudou desde a leitura. Atualize a tela.");
    return { ...s, nova };
  });
}

/** Antes e depois, custo e fichas afetadas. Não grava nada. */
export async function previa({ organizacaoId, itens }) {
  const grafo = await carregarGrafo(organizacaoId);
  const pedido = resolverPedido(grafo, itens);
  const depois = simular(grafo, new Map(pedido.map((p) => [p.linha_id, p.nova])));
  return {
    linhas: pedido.map((p) => ({ linha_id: p.linha_id, ficha: grafo.nomeProdById.get(p.ficha_id), preparacao: grafo.nomeProdById.get(p.preparacao_id), de: p.quantidade, para: p.nova, unidade: p.unidade, evidencia: p.evidencia })),
    fichas: impacto(grafo, depois, afetados(grafo, pedido.map((p) => p.ficha_id))),
  };
}

async function recalcular(organizacaoId, fichaIds) {
  const grafo = await carregarGrafo(organizacaoId);
  return recalcularCache({ organizacaoId, produtoIds: afetados(grafo, fichaIds), grafo });
}

export async function corrigir({ organizacaoId, itens, justificativa, usuario }) {
  if (!String(justificativa ?? "").trim()) throw ApiError.badRequest("Informe a justificativa (de onde vem a quantidade certa).");
  const pedido = resolverPedido(await carregarGrafo(organizacaoId), itens);
  const { data, error } = await supabase.rpc("fn_corrigir_quantidades", {
    p_org: organizacaoId, p_itens: pedido.map((p) => ({ linha_id: p.linha_id, quantidade_atual: p.quantidade, quantidade_nova: p.nova })),
    p_justificativa: String(justificativa).trim().slice(0, 500), p_usuario_nome: usuario?.nome ?? null, p_usuario_email: usuario?.email ?? null,
  });
  if (error) throw indisponivel(error) ? ApiError.badRequest(SEM_182) : new ApiError(409, error.message);
  return { ...data, recalculados: await recalcular(organizacaoId, data.produtos ?? []) };
}

export async function reverter({ organizacaoId, loteId, usuario }) {
  const { data, error } = await supabase.rpc("fn_reverter_quantidades", { p_org: organizacaoId, p_lote: v.uuid(loteId, "Lote"), p_usuario_nome: usuario?.nome ?? null, p_usuario_email: usuario?.email ?? null });
  if (error) {
    if (/QUANTIDADE_MUDOU/.test(error.message)) throw new ApiError(409, "Uma das quantidades foi alterada depois desta correção: desfaça manualmente na ficha.");
    if (/LOTE_JA_REVERTIDO/.test(error.message)) throw new ApiError(409, "Este lote já foi desfeito.");
    throw indisponivel(error) ? ApiError.badRequest(SEM_182) : ApiError.badRequest(error.message);
  }
  return { ...data, recalculados: await recalcular(organizacaoId, data.produtos ?? []) };
}

/** "O valor está certo" (encerra a suspeita) ou "revisar depois" (continua bloqueando). Não altera a receita. */
export async function decidir({ organizacaoId, linhaId, decisao, justificativa, usuario }) {
  if (!["confirmar", "adiar"].includes(decisao)) throw ApiError.badRequest("Decisão inválida.");
  if (decisao === "confirmar" && !String(justificativa ?? "").trim()) throw ApiError.badRequest("Explique por que o valor está certo.");
  const grafo = await carregarGrafo(organizacaoId);
  const s = linhasSuspeitas(grafo).find((x) => x.linha_id === v.uuid(linhaId, "Linha"));
  if (!s) throw new ApiError(409, "Esta linha já não está na conferência. Atualize a tela.");
  const antes = { quantidade: s.quantidade, rendimento: s.rendimento, produto_id: s.ficha_id };
  const { error } = await supabase.from("catalogo_correcoes").insert({
    organizacao_id: organizacaoId, lote_id: s.linha_id, tipo: `quantidade_${decisao}`, entidade: "ficha_linha", entidade_id: s.linha_id, antes, depois: antes,
    justificativa: String(justificativa ?? "").trim().slice(0, 500) || null, usuario_nome: usuario?.nome ?? null, usuario_email: usuario?.email ?? null,
  });
  if (error) throw indisponivel(error) ? ApiError.badRequest(SEM_182) : ApiError.internal(error.message);
  return { linha_id: s.linha_id, decisao };
}
