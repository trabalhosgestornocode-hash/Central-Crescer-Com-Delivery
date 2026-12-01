// Estoque 2.0 — serviço. Toda ESCRITA vai pelas funções do banco (167–170), que garantem atomicidade, trava por
// insumo, idempotência, saldo não negativo e razão imutável. Este serviço lê (colunas explícitas, sempre filtrando
// empresa E unidade do contexto autenticado) e chama as funções. Nada aqui baixa estoque por vendas.
import { supabase } from "../../config/supabase.js";
import { ApiError } from "../../shared/ApiError.js";
import { lerTudo } from "../produtos/custo.js";
import {
  validarMovimento, traduzirErroPg, aplicarContagemCega, resumoInventario, ETAPAS_ONBOARDING, ehUuid, numero, chaveValida, semValores,
} from "./estoque.regras.js";

const exigirUnidade = (unidadeId) => {
  if (!unidadeId) throw ApiError.badRequest("Selecione uma unidade para usar o estoque.");
  return unidadeId;
};
const uuid = (v, nome) => { if (!ehUuid(v)) throw ApiError.badRequest(`${nome} inválido.`); return v; };
const rpc = async (fn, args) => {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw traduzirErroPg(error);
  return data;
};
const ler = async (q) => { const { data, error } = await q; if (error) throw traduzirErroPg(error); return data; };

// ------------------------------------------------------------------ visão geral / assistente
export async function resumo({ organizacaoId, unidadeId }) {
  const uni = exigirUnidade(unidadeId);
  const [cfg] = await ler(supabase.from("estoque_config")
    .select("unidade_id, permite_negativo, saldo_disponivel_desde, inventario_inicial_id, etapa_onboarding, created_at")
    .eq("organizacao_id", organizacaoId).eq("unidade_id", uni).limit(1));
  const locais = await ler(supabase.from("locais_estoque").select("id, nome, tipo, ativo, ordem")
    .eq("organizacao_id", organizacaoId).eq("unidade_id", uni).order("ordem").order("nome"));
  const [aberto] = await ler(supabase.from("inventarios").select("id, tipo, status, versao, created_at")
    .eq("organizacao_id", organizacaoId).eq("unidade_id", uni).in("status", ["em_contagem", "em_revisao"]).limit(1));
  const etapa = cfg?.etapa_onboarding ?? 0;
  return {
    ativado: !!cfg,
    saldo_disponivel: !!cfg?.saldo_disponivel_desde,
    saldo_disponivel_desde: cfg?.saldo_disponivel_desde ?? null,
    permite_negativo: cfg?.permite_negativo ?? false,
    baixa_por_vendas: false,
    locais,
    inventario_aberto: aberto ?? null,
    onboarding: ETAPAS_ONBOARDING.map((e) => ({ ...e, concluida: e.n <= etapa || (e.n === 7 && !!cfg?.saldo_disponivel_desde) })),
  };
}

export async function ativar({ organizacaoId, unidadeId, locais, usuario }) {
  const uni = exigirUnidade(unidadeId);
  const lista = (Array.isArray(locais) ? locais : []).map((l, i) => ({ nome: String(l?.nome ?? "").trim(), tipo: l?.tipo ?? "seco", ordem: i }))
    .filter((l) => l.nome);
  if (!lista.length) throw ApiError.badRequest("Cadastre ao menos um local de armazenamento.");
  if (lista.some((l) => l.nome.length > 80)) throw ApiError.badRequest("Nome de local com mais de 80 caracteres.");
  if (lista.some((l) => !["seco", "refrigerado", "congelado", "producao", "outro"].includes(l.tipo))) throw ApiError.badRequest("Tipo de local inválido.");
  return rpc("fn_estoque_ativar", { p_org: organizacaoId, p_unidade: uni, p_locais: lista, p_usuario_nome: usuario?.nome ?? null });
}

export async function salvarLocal({ organizacaoId, unidadeId, id, body }) {
  const uni = exigirUnidade(unidadeId);
  const nome = String(body?.nome ?? "").trim();
  const tipo = body?.tipo ?? "seco";
  if (!nome || nome.length > 80) throw ApiError.badRequest("Nome do local inválido.");
  if (!["seco", "refrigerado", "congelado", "producao", "outro"].includes(tipo)) throw ApiError.badRequest("Tipo de local inválido.");
  if (id) {
    uuid(id, "Local");
    const patch = { nome, tipo, updated_at: new Date().toISOString() };
    if (typeof body?.ativo === "boolean") patch.ativo = body.ativo;
    const r = await ler(supabase.from("locais_estoque").update(patch).eq("id", id).eq("organizacao_id", organizacaoId).eq("unidade_id", uni).select("id, nome, tipo, ativo"));
    if (!r?.length) throw ApiError.notFound("Local não encontrado nesta unidade.");
    return r[0];
  }
  const [cfg] = await ler(supabase.from("estoque_config").select("unidade_id").eq("organizacao_id", organizacaoId).eq("unidade_id", uni).limit(1));
  if (!cfg) throw ApiError.badRequest("Ative o estoque antes de cadastrar locais.");
  const r = await ler(supabase.from("locais_estoque").insert({ organizacao_id: organizacaoId, unidade_id: uni, nome, tipo }).select("id, nome, tipo, ativo"));
  return r[0];
}

// ------------------------------------------------------------------ saldos
export async function saldos({ organizacaoId, unidadeId, verValores }) {
  const uni = exigirUnidade(unidadeId);
  const [cfg] = await ler(supabase.from("estoque_config").select("saldo_disponivel_desde").eq("organizacao_id", organizacaoId).eq("unidade_id", uni).limit(1));
  const [insumosRes, saldosRes, locaisRes] = await Promise.all([
    lerTudo((de, ate) => supabase.from("insumos").select("id, nome, unidade_medida, tipo, categoria_id, estoque_minimo, ativo")
      .eq("organizacao_id", organizacaoId).eq("ativo", true).order("nome").order("id").range(de, ate)),
    lerTudo((de, ate) => supabase.from("estoque").select("insumo_id, quantidade_atual, custo_medio, custo_pendente, estoque_minimo, atualizado_em")
      .eq("organizacao_id", organizacaoId).eq("unidade_id", uni).order("insumo_id").range(de, ate)),
    lerTudo((de, ate) => supabase.from("estoque_local").select("local_id, insumo_id, quantidade")
      .eq("organizacao_id", organizacaoId).eq("unidade_id", uni).order("local_id").order("insumo_id").range(de, ate)),
  ]);
  for (const r of [insumosRes, saldosRes, locaisRes]) if (r.error) throw traduzirErroPg(r.error);
  const porInsumo = new Map(saldosRes.data.map((s) => [s.insumo_id, s]));
  const porLocal = new Map();
  for (const l of locaisRes.data) {
    if (!porLocal.has(l.insumo_id)) porLocal.set(l.insumo_id, []);
    porLocal.get(l.insumo_id).push({ local_id: l.local_id, quantidade: Number(l.quantidade) });
  }
  const disponivel = !!cfg?.saldo_disponivel_desde;
  const itens = insumosRes.data.map((i) => {
    const s = porInsumo.get(i.id);
    const q = s ? Number(s.quantidade_atual) : null;
    const cm = s?.custo_medio == null ? null : Number(s.custo_medio);
    return {
      insumo_id: i.id, nome: i.nome, unidade: i.unidade_medida, tipo: i.tipo, categoria_id: i.categoria_id,
      // "indisponível" ≠ zero: sem inventário inicial aprovado, ou insumo ainda não inventariado
      situacao: !disponivel ? "indisponivel" : !s ? "nao_inventariado" : q <= Number(s.estoque_minimo ?? i.estoque_minimo ?? 0) ? "abaixo_minimo" : "ok",
      quantidade: disponivel ? q : null,
      minimo: Number(s?.estoque_minimo ?? i.estoque_minimo ?? 0),
      por_local: disponivel ? (porLocal.get(i.id) ?? []) : [],
      custo_medio: cm, custo_pendente: !!s?.custo_pendente,
      valor: disponivel && q != null && cm != null ? Math.round(q * cm * 100) / 100 : null,
    };
  });
  const valorTotal = itens.reduce((t, i) => t + (i.valor ?? 0), 0);
  const out = {
    saldo_disponivel: disponivel,
    itens,
    totais: {
      insumos: itens.length,
      inventariados: itens.filter((i) => i.situacao !== "nao_inventariado" && i.situacao !== "indisponivel").length,
      abaixo_minimo: itens.filter((i) => i.situacao === "abaixo_minimo").length,
      valor_estoque: Math.round(valorTotal * 100) / 100,
      valor_incompleto: itens.some((i) => i.quantidade > 0 && (i.custo_medio == null || i.custo_pendente)),
    },
  };
  return verValores ? out : semValores(out);
}

// ------------------------------------------------------------------ razão
export async function movimentacoes({ organizacaoId, unidadeId, query, verValores }) {
  const uni = exigirUnidade(unidadeId);
  const limite = Math.min(Math.max(Number(query?.limite) || 50, 1), 200);
  const pagina = Math.max(Number(query?.pagina) || 1, 1);
  let q = supabase.from("movimentacoes_estoque")
    .select("id, seq, tipo, origem, insumo_id, local_id, quantidade, unidade_medida, quantidade_informada, unidade_informada, custo_unitario, custo_total, saldo_anterior, saldo_apos, saldo_local_apos, custo_medio_posterior, justificativa, responsavel_nome, data_evento, created_at, estorno_de, fornecedor_id, documento, referencia_tipo, referencia_id")
    .eq("organizacao_id", organizacaoId).eq("unidade_id", uni);
  if (query?.insumo) q = q.eq("insumo_id", uuid(query.insumo, "Insumo"));
  if (query?.tipo) q = q.eq("tipo", String(query.tipo));
  if (query?.de) q = q.gte("data_evento", new Date(query.de).toISOString());
  if (query?.ate) q = q.lt("data_evento", new Date(new Date(query.ate).getTime() + 86400e3).toISOString());
  const linhas = await ler(q.order("seq", { ascending: false }).range((pagina - 1) * limite, pagina * limite - 1));
  const estornadas = new Set(linhas.filter((l) => l.estorno_de).map((l) => l.estorno_de));
  const itens = linhas.map((l) => ({ ...l, estornada: estornadas.has(l.id) }));
  return verValores ? { itens, pagina, limite } : { itens: semValores(itens), pagina, limite };
}

export async function lancar({ organizacaoId, unidadeId, body, podeAprovar, usuario }) {
  const uni = exigirUnidade(unidadeId);
  const m = validarMovimento(body, { podeAprovar });
  const r = await rpc("fn_estoque_movimentar", {
    p_org: organizacaoId, p_unidade: uni, p_local: m.local_id, p_insumo: m.insumo_id, p_tipo: m.tipo, p_quantidade: m.quantidade,
    p_unidade_informada: m.unidade, p_custo_unitario: m.custo_unitario, p_data_evento: m.data_evento, p_origem: m.origem,
    p_justificativa: m.justificativa, p_chave: m.chave, p_usuario_id: usuario?.id ?? null, p_usuario_nome: usuario?.nome ?? null,
    p_referencia_tipo: null, p_referencia_id: null, p_fornecedor_id: m.fornecedor_id, p_documento: m.documento, p_estorno_de: null,
  });
  return { id: r?.id, saldo_apos: r?.saldo_apos, seq: r?.seq };
}

export async function transferir({ organizacaoId, unidadeId, body, usuario }) {
  const uni = exigirUnidade(unidadeId);
  const b = body ?? {};
  const q = numero(b.quantidade);
  if (!(q > 0)) throw ApiError.badRequest("Informe a quantidade.");
  if (!chaveValida(b.chave)) throw ApiError.badRequest("Envio sem identificador. Recarregue a tela.");
  return rpc("fn_estoque_transferir", {
    p_org: organizacaoId, p_unidade: uni, p_origem: uuid(b.origem_id, "Local de origem"), p_destino: uuid(b.destino_id, "Local de destino"),
    p_insumo: uuid(b.insumo_id, "Insumo"), p_quantidade: q, p_unidade_informada: b.unidade || null, p_data_evento: null,
    p_justificativa: b.justificativa ? String(b.justificativa).trim() : null, p_chave: b.chave,
    p_usuario_id: usuario?.id ?? null, p_usuario_nome: usuario?.nome ?? null,
  });
}

export async function estornar({ organizacaoId, id, body, usuario }) {
  const just = String(body?.justificativa ?? "").trim();
  if (just.length < 3) throw ApiError.badRequest("Informe por que o lançamento está sendo estornado.");
  if (!chaveValida(body?.chave)) throw ApiError.badRequest("Envio sem identificador. Recarregue a tela.");
  const r = await rpc("fn_estoque_estornar", { p_org: organizacaoId, p_movimentacao: uuid(id, "Lançamento"), p_justificativa: just, p_chave: body.chave,
    p_usuario_id: usuario?.id ?? null, p_usuario_nome: usuario?.nome ?? null });
  return { id: r?.id, saldo_apos: r?.saldo_apos };
}

// ------------------------------------------------------------------ inventários
export async function listarInventarios({ organizacaoId, unidadeId }) {
  const uni = exigirUnidade(unidadeId);
  return ler(supabase.from("inventarios")
    .select("id, tipo, status, contagem_cega, escopo, data_referencia, criado_por_nome, aprovado_por_nome, aprovado_em, created_at, versao")
    .eq("organizacao_id", organizacaoId).eq("unidade_id", uni).order("created_at", { ascending: false }).limit(100));
}

export async function criarInventario({ organizacaoId, unidadeId, body, usuario }) {
  const uni = exigirUnidade(unidadeId);
  const b = body ?? {};
  if (!["inicial", "completo", "parcial"].includes(b.tipo)) throw ApiError.badRequest("Tipo de inventário inválido.");
  const escopo = {};
  for (const k of ["categorias", "locais", "insumos"]) {
    if (b.escopo?.[k] != null) {
      if (!Array.isArray(b.escopo[k]) || b.escopo[k].some((x) => !ehUuid(x)) || b.escopo[k].length > 2000) throw ApiError.badRequest(`Escopo (${k}) inválido.`);
      if (b.escopo[k].length) escopo[k] = b.escopo[k];
    }
  }
  if (b.escopo?.tipos != null) {
    if (!Array.isArray(b.escopo.tipos) || b.escopo.tipos.some((t) => typeof t !== "string")) throw ApiError.badRequest("Escopo (tipos) inválido.");
    if (b.escopo.tipos.length) escopo.tipos = b.escopo.tipos;
  }
  const r = await rpc("fn_inventario_criar", { p_org: organizacaoId, p_unidade: uni, p_tipo: b.tipo, p_escopo: escopo, p_cega: b.contagem_cega !== false,
    p_observacao: b.observacao ? String(b.observacao).slice(0, 500) : null, p_usuario_id: usuario?.id ?? null, p_usuario_nome: usuario?.nome ?? null });
  return { id: r?.id, versao: r?.versao };
}

export async function obterInventario({ organizacaoId, unidadeId, id, podeAprovar, verValores }) {
  const uni = exigirUnidade(unidadeId);
  const [inv] = await ler(supabase.from("inventarios")
    .select("id, tipo, status, contagem_cega, escopo, data_referencia, observacao, versao, criado_por_nome, aprovado_por_nome, aprovado_em, cancelado_em, motivo_cancelamento, created_at")
    .eq("id", uuid(id, "Inventário")).eq("organizacao_id", organizacaoId).eq("unidade_id", uni).limit(1));
  if (!inv) throw ApiError.notFound("Inventário não encontrado nesta unidade.");
  const itensRes = await lerTudo((de, ate) => supabase.from("inventario_itens")
    .select("id, insumo_id, local_id, unidade_medida, saldo_sistema, situacao, quantidade_contada, quantidade_informada, unidade_informada, custo_unitario, contado_por_nome, contado_em, contagens, motivo_recontagem, movimentacao_id")
    .eq("inventario_id", inv.id).eq("organizacao_id", organizacaoId).order("local_id").order("insumo_id").range(de, ate));
  if (itensRes.error) throw traduzirErroPg(itensRes.error);
  const itens = aplicarContagemCega(inv, itensRes.data, { podeAprovar });
  const out = { inventario: inv, itens, resumo: resumoInventario(itens) };
  return verValores ? out : semValores(out);
}

export async function contar({ organizacaoId, unidadeId, id, itemId, body, usuario }) {
  exigirUnidade(unidadeId);
  const b = body ?? {};
  const zero = b.zero_confirmado === true;
  const q = zero ? null : numero(b.quantidade);
  if (!zero && !(q >= 0)) throw ApiError.badRequest("Informe a quantidade contada (ou marque zero confirmado).");
  const custo = b.custo_unitario == null || b.custo_unitario === "" ? null : numero(b.custo_unitario);
  if (custo != null && !(custo >= 0)) throw ApiError.badRequest("Custo inválido.");
  await assegurarInventarioDaUnidade(organizacaoId, unidadeId, id);
  const r = await rpc("fn_inventario_contar", { p_org: organizacaoId, p_inventario: uuid(id, "Inventário"), p_item: uuid(itemId, "Item"),
    p_quantidade: q, p_unidade_informada: b.unidade || null, p_zero_confirmado: zero, p_custo_unitario: custo,
    p_usuario_id: usuario?.id ?? null, p_usuario_nome: usuario?.nome ?? null });
  return { id: r?.id, situacao: r?.situacao, quantidade_contada: r?.quantidade_contada };
}

async function assegurarInventarioDaUnidade(organizacaoId, unidadeId, id) {
  const [inv] = await ler(supabase.from("inventarios").select("id").eq("id", uuid(id, "Inventário")).eq("organizacao_id", organizacaoId).eq("unidade_id", unidadeId).limit(1));
  if (!inv) throw ApiError.notFound("Inventário não encontrado nesta unidade.");
}

export async function enviarRevisao({ organizacaoId, unidadeId, id, body }) {
  await assegurarInventarioDaUnidade(organizacaoId, exigirUnidade(unidadeId), id);
  const r = await rpc("fn_inventario_enviar_revisao", { p_org: organizacaoId, p_inventario: id, p_versao: Number(body?.versao) });
  return { status: r?.status, versao: r?.versao };
}

export async function pedirRecontagem({ organizacaoId, unidadeId, id, body }) {
  await assegurarInventarioDaUnidade(organizacaoId, exigirUnidade(unidadeId), id);
  const itens = Array.isArray(body?.itens) ? body.itens : [];
  if (!itens.length || itens.some((x) => !ehUuid(x))) throw ApiError.badRequest("Escolha os itens para recontar.");
  const n = await rpc("fn_inventario_pedir_recontagem", { p_org: organizacaoId, p_inventario: id, p_itens: itens, p_motivo: String(body?.motivo ?? "").trim() });
  return { itens: n };
}

export async function aprovar({ organizacaoId, unidadeId, id, body, usuario }) {
  await assegurarInventarioDaUnidade(organizacaoId, exigirUnidade(unidadeId), id);
  return rpc("fn_inventario_aprovar", { p_org: organizacaoId, p_inventario: id, p_versao: Number(body?.versao),
    p_confirmar_movimentados: body?.confirmar_movimentados === true, p_justificativa: body?.justificativa ? String(body.justificativa).trim() : null,
    p_usuario_id: usuario?.id ?? null, p_usuario_nome: usuario?.nome ?? null });
}

export async function cancelarInventario({ organizacaoId, unidadeId, id, body }) {
  await assegurarInventarioDaUnidade(organizacaoId, exigirUnidade(unidadeId), id);
  const r = await rpc("fn_inventario_cancelar", { p_org: organizacaoId, p_inventario: id, p_motivo: String(body?.motivo ?? "").trim() });
  return { status: r?.status };
}

// ------------------------------------------------------------------ conferência e CMV real (E2)
export async function conciliar({ organizacaoId, unidadeId }) {
  const itens = await rpc("fn_estoque_conciliar", { p_org: organizacaoId, p_unidade: exigirUnidade(unidadeId) });
  return { consistente: (itens ?? []).length === 0, divergencias: itens ?? [] };
}

const dataISO = (v, nome) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? ""))) throw ApiError.badRequest(`${nome} inválida (use AAAA-MM-DD).`);
  return v;
};

export async function cmvReal({ organizacaoId, unidadeId, query }) {
  return rpc("fn_estoque_cmv_real", { p_org: organizacaoId, p_unidade: exigirUnidade(unidadeId), p_inicio: dataISO(query?.inicio, "Data inicial"), p_fim: dataISO(query?.fim, "Data final") });
}

export async function fechar({ organizacaoId, unidadeId, body, usuario }) {
  if (!chaveValida(body?.chave)) throw ApiError.badRequest("Envio sem identificador. Recarregue a tela.");
  const r = await rpc("fn_estoque_fechar_periodo", { p_org: organizacaoId, p_unidade: exigirUnidade(unidadeId), p_inicio: dataISO(body?.inicio, "Data inicial"),
    p_fim: dataISO(body?.fim, "Data final"), p_chave: body.chave, p_usuario_id: usuario?.id ?? null, p_usuario_nome: usuario?.nome ?? null });
  return { id: r?.id, cmv_real: r?.cmv_real, incompleto: r?.incompleto };
}

export async function fechamentos({ organizacaoId, unidadeId }) {
  return ler(supabase.from("estoque_fechamentos")
    .select("id, periodo_inicio, periodo_fim, estoque_inicial_valor, compras_valor, outras_entradas_valor, consumo_valor, perdas_valor, ajustes_valor, estoque_final_valor, cmv_real, diferenca_conferencia, incompleto, motivos_incompleto, fechado_por_nome, fechado_em")
    .eq("organizacao_id", organizacaoId).eq("unidade_id", exigirUnidade(unidadeId)).order("periodo_inicio", { ascending: false }).limit(60));
}

export async function fornecedores({ organizacaoId }) {
  return ler(supabase.from("fornecedores").select("id, nome, tipo, cnpj, ativo").eq("organizacao_id", organizacaoId).eq("ativo", true).order("nome").limit(500));
}
