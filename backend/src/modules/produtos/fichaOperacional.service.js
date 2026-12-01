// Ficha técnica OPERACIONAL (Produtos / CMV 2.1) — I/O. Regras em fichaOperacional.js.
// Organização SEMPRE do contexto autenticado. Gravação com concorrência otimista (versão lida). Fotos em bucket PRIVADO,
// servidas por URL assinada de curta duração. A visão de produção nunca carrega custo.

import { randomUUID } from "node:crypto";
import { supabase } from "../../config/supabase.js";
import { ApiError } from "../../shared/ApiError.js";
import * as v from "../../shared/validar.js";
import { carregarGrafo, componentesDiretos, rendimentoDe, custoTotalProduto, lerTudo } from "./custo.js";
import { normalizarFichaOperacional, completudeOperacional, projetarProducao, escalarReceita } from "./fichaOperacional.js";
import { diagnosticoIntegridade, motivosIntegridade } from "./integridade.js";

export const BUCKET_FOTOS = "fichas-fotos";
const PREFIXO = `storage:${BUCKET_FOTOS}/`;
const MIMES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX_BYTES = 3 * 1024 * 1024;
const tabelaAusente = (e) => e && /does not exist|schema cache|could not find/i.test(e.message ?? "");

async function produtoDaOrganizacao(organizacaoId, produtoId) {
  const id = v.uuid(produtoId, "Produto");
  const { data: p } = await supabase.from("produtos").select("id, nome, tipo, vendavel, imagem_url, homologacao, rendimento, unidade_rendimento")
    .eq("organizacao_id", organizacaoId).eq("id", id).maybeSingle();
  if (!p) throw ApiError.notFound("Produto não encontrado nesta unidade.");
  return p;
}

async function lerOperacional(organizacaoId, produtoId) {
  const { data, error } = await supabase.from("ficha_operacional").select("*").eq("organizacao_id", organizacaoId).eq("produto_id", produtoId).maybeSingle();
  if (error) { if (tabelaAusente(error)) throw ApiError.badRequest("Ficha operacional indisponível (migration 164 não aplicada)."); throw ApiError.internal(error.message); }
  return data ?? null;
}

const natureza = (p) => (p.tipo === "submontagem" || p.vendavel === false ? "preparacao" : "produto_final");
const caminhoFoto = (url) => (typeof url === "string" && url.startsWith(PREFIXO) ? url.slice(PREFIXO.length) : null);

async function assinar(caminho) {
  if (!caminho) return null;
  const { data, error } = await supabase.storage.from(BUCKET_FOTOS).createSignedUrl(caminho, 3600);
  return error ? null : data?.signedUrl ?? null;
}
async function fotosAssinadas(produto, op) {
  const etapas = {};
  for (const e of op?.etapas ?? []) if (e.foto) etapas[e.id] = await assinar(e.foto);
  return { oficial: await assinar(caminhoFoto(produto.imagem_url)), etapas };
}

/** Visão GERENCIAL da parte operacional + as duas completudes (operacional e financeira, separadas). */
export async function obterOperacional({ organizacaoId, produtoId, verCustos }) {
  const p = await produtoDaOrganizacao(organizacaoId, produtoId);
  const op = await lerOperacional(organizacaoId, p.id);
  const integ = await diagnosticoIntegridade(organizacaoId);
  const item = integ.porId.get(p.id);
  const motivos = p.homologacao === "nao_aplicavel" ? [] : motivosIntegridade(item);
  const fotos = await fotosAssinadas(p, op);
  return {
    produto: { id: p.id, nome: p.nome, natureza: natureza(p), homologacao: p.homologacao },
    operacional: op ? { ...op, organizacao_id: undefined } : null,
    versao: op?.versao ?? 0,
    fotos,
    completude_operacional: completudeOperacional(op, { natureza: natureza(p), temFotoOficial: !!caminhoFoto(p.imagem_url) }),
    // Sem cmv.ver (perfil cozinha), nem os motivos da completude financeira saem: só a parte operacional.
    completude_financeira: verCustos ? {
      custo_confiavel: motivos.length === 0,
      motivos,
      custo_unitario: motivos.length === 0 ? custoTotalProduto(p.id, integ.grafo) : null,
      custos_visiveis: true,
    } : { custos_visiveis: false },
  };
}

/**
 * Salva a parte operacional com concorrência otimista: `versao` deve ser a lida (0 = ainda não existe).
 * Registra no histórico do produto (quem/quando/o quê) sem gravar textos longos.
 */
export async function salvarOperacional({ organizacaoId, produtoId, body, usuario }) {
  const p = await produtoDaOrganizacao(organizacaoId, produtoId);
  const atual = await lerOperacional(organizacaoId, p.id);
  const versaoLida = Number(body?.versao ?? -1);
  if (!Number.isInteger(versaoLida) || versaoLida !== (atual?.versao ?? 0)) {
    throw new ApiError(409, "Esta ficha foi alterada por outra pessoa depois que você abriu. Recarregue para ver a versão atual.", { codigo: "VERSAO_DESATUALIZADA", versao_atual: atual?.versao ?? 0 });
  }
  let dados;
  try { dados = normalizarFichaOperacional(body, atual, usuario); } catch (e) { if (e.validacao) throw ApiError.badRequest(e.message); throw e; }
  const quem = usuario?.nome ?? usuario?.email ?? null;
  const agora = new Date().toISOString();
  let res;
  if (!atual) {
    res = await supabase.from("ficha_operacional").insert({ ...dados, produto_id: p.id, organizacao_id: organizacaoId, versao: 1, atualizado_por: quem, updated_at: agora }).select().single();
  } else {
    res = await supabase.from("ficha_operacional").update({ ...dados, versao: atual.versao + 1, atualizado_por: quem, updated_at: agora })
      .eq("organizacao_id", organizacaoId).eq("produto_id", p.id).eq("versao", atual.versao).select().maybeSingle();
    if (!res.error && !res.data) throw new ApiError(409, "Esta ficha foi alterada por outra pessoa enquanto você salvava. Recarregue.", { codigo: "VERSAO_DESATUALIZADA" });
  }
  if (res.error) throw tabelaAusente(res.error) ? ApiError.badRequest("Ficha operacional indisponível (migration 164 não aplicada).") : ApiError.badRequest(res.error.message);
  const mudou = (k) => JSON.stringify(dados[k] ?? null) !== JSON.stringify(atual?.[k] ?? null);
  const campos = ["etapas", "tempo_preparo_ativo_min", "tempo_descanso_min", "tempo_coccao_min", "dificuldade", "equipamentos", "parametros", "armazenamento",
    "validade_texto", "validade_validada_por", "alergenos", "alergenos_verificados_por", "padrao_montagem", "observacoes"].filter(mudou);
  if (campos.length) {
    const { error } = await supabase.from("produto_historico").insert({
      organizacao_id: organizacaoId, produto_id: p.id, alteracao_id: randomUUID(), campo: "ficha_operacional", rotulo: "Ficha operacional",
      valor_anterior: `versão ${atual?.versao ?? 0}`, valor_novo: `versão ${res.data.versao}: ${campos.join(", ")}`,
      usuario_id: usuario?.id ?? null, usuario_nome: usuario?.nome ?? null, usuario_email: usuario?.email ?? null,
    });
    if (error) console.warn("[ficha-operacional] histórico não registrado:", error.message);
  }
  return { versao: res.data.versao, alterados: campos };
}

/**
 * Foto oficial do produto (`alvo: 'produto'`) ou de uma etapa já salva (`alvo: 'etapa'`, `etapa_id`).
 * Aceita JPEG/PNG/WebP até 3 MB, em base64. O tipo é conferido pelos bytes (assinatura), não só pelo campo informado.
 */
export async function enviarFoto({ organizacaoId, produtoId, body, usuario }) {
  const p = await produtoDaOrganizacao(organizacaoId, produtoId);
  const mime = String(body?.mime ?? "");
  if (!MIMES[mime]) throw ApiError.badRequest("Envie uma imagem JPEG, PNG ou WebP.");
  const b64 = String(body?.base64 ?? "").replace(/^data:[^,]+,/, "");
  const buf = Buffer.from(b64, "base64");
  if (!buf.length) throw ApiError.badRequest("Imagem vazia.");
  if (buf.length > MAX_BYTES) throw ApiError.badRequest("A imagem passa de 3 MB. Reduza a resolução e envie de novo.");
  const assinaturaOk = (mime === "image/jpeg" && buf[0] === 0xff && buf[1] === 0xd8)
    || (mime === "image/png" && buf.subarray(0, 4).toString("hex") === "89504e47")
    || (mime === "image/webp" && buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP");
  if (!assinaturaOk) throw ApiError.badRequest("O arquivo não é uma imagem válido do tipo informado.");
  const alvo = body?.alvo === "etapa" ? "etapa" : "produto";
  const caminho = `${organizacaoId}/${p.id}/${alvo}-${randomUUID()}.${MIMES[mime]}`;

  if (alvo === "etapa") {
    const op = await lerOperacional(organizacaoId, p.id);
    const etapaId = String(body?.etapa_id ?? "");
    if (!op || !(op.etapas ?? []).some((e) => e.id === etapaId)) throw ApiError.badRequest("Salve a etapa antes de adicionar a foto.");
    const { error: eUp } = await supabase.storage.from(BUCKET_FOTOS).upload(caminho, buf, { contentType: mime, upsert: false });
    if (eUp) throw ApiError.badRequest(`Falha ao guardar a foto: ${eUp.message}`);
    const etapas = op.etapas.map((e) => (e.id === etapaId ? { ...e, foto: caminho } : e));
    const { data, error } = await supabase.from("ficha_operacional").update({ etapas, versao: op.versao + 1, atualizado_por: usuario?.nome ?? usuario?.email ?? null, updated_at: new Date().toISOString() })
      .eq("organizacao_id", organizacaoId).eq("produto_id", p.id).eq("versao", op.versao).select("versao").maybeSingle();
    if (error || !data) { await supabase.storage.from(BUCKET_FOTOS).remove([caminho]); throw new ApiError(409, "A ficha mudou enquanto a foto era enviada. Recarregue e tente de novo.", { codigo: "VERSAO_DESATUALIZADA" }); }
    return { alvo, etapa_id: etapaId, versao: data.versao, url: await assinar(caminho) };
  }
  const { error: eUp } = await supabase.storage.from(BUCKET_FOTOS).upload(caminho, buf, { contentType: mime, upsert: false });
  if (eUp) throw ApiError.badRequest(`Falha ao guardar a foto: ${eUp.message}`);
  const { error } = await supabase.from("produtos").update({ imagem_url: PREFIXO + caminho }).eq("organizacao_id", organizacaoId).eq("id", p.id);
  if (error) { await supabase.storage.from(BUCKET_FOTOS).remove([caminho]); throw ApiError.badRequest(error.message); }
  return { alvo, url: await assinar(caminho) };
}

/**
 * Lista das fichas de PRODUÇÃO da organização (cozinha e gestão): só identificação e se o modo de preparo existe.
 * NENHUM campo de custo, preço, margem, homologação ou fornecedor — por construção (select com colunas explícitas).
 */
export async function listarProducao({ organizacaoId }) {
  const lidos = await lerTudo((de, ate) => supabase.from("produtos").select("id, nome, tipo, vendavel, unidade_rendimento")
    .eq("organizacao_id", organizacaoId).eq("ativo", true).order("nome").order("id").range(de, ate));
  if (lidos.error) throw ApiError.internal(lidos.error.message);
  const produtos = lidos.data;
  let comPreparo = new Set();
  const r = await supabase.from("ficha_operacional").select("produto_id, etapas").eq("organizacao_id", organizacaoId);
  if (!r.error) comPreparo = new Set((r.data ?? []).filter((x) => Array.isArray(x.etapas) && x.etapas.length).map((x) => x.produto_id));
  else if (!tabelaAusente(r.error)) throw ApiError.internal(r.error.message);
  return {
    itens: produtos.map((p) => ({ id: p.id, nome: p.nome, natureza: natureza(p), unidade_rendimento: p.unidade_rendimento ?? null, tem_modo_preparo: comPreparo.has(p.id) })),
  };
}

/** Visão de PRODUÇÃO (cozinha/tablet/impressão): nenhum custo, preço ou margem — por construção. */
export async function producao({ organizacaoId, produtoId }) {
  const p = await produtoDaOrganizacao(organizacaoId, produtoId);
  const [op, grafo] = await Promise.all([lerOperacional(organizacaoId, p.id), carregarGrafo(organizacaoId)]);
  const fotos = await fotosAssinadas(p, op);
  return projetarProducao({ nome: p.nome, natureza: natureza(p), rendimento: rendimentoDe(p.id, grafo), unidade_rendimento: p.unidade_rendimento }, componentesDiretos(p.id, grafo), op, fotos);
}

/** Escalonamento (simulação: nada é gravado). Sem custos na resposta. */
export async function escalar({ organizacaoId, produtoId, alvo }) {
  const p = await produtoDaOrganizacao(organizacaoId, produtoId);
  const grafo = await carregarGrafo(organizacaoId);
  try {
    return escalarReceita({ rendimento: rendimentoDe(p.id, grafo), unidade_rendimento: p.unidade_rendimento, componentes: componentesDiretos(p.id, grafo) }, alvo);
  } catch (e) { if (e.validacao) throw ApiError.badRequest(e.message); throw e; }
}
