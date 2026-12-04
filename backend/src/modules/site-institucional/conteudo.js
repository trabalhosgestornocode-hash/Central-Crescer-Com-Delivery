// Conteúdo do site: edição, fluxo de aprovação e publicação por RETRATO CONGELADO.
//
//   rascunho → revisao → aprovado → publicado        (devolver: revisao|aprovado → rascunho)
//   publicado/qualquer → arquivado (sai do ar na hora) → restaurar → rascunho
//
// `dados` é a cópia de trabalho; `publicado` é o retrato servido ao público, gravado SÓ ao publicar (projeção pública,
// lista fechada de campos). Editar algo que está no ar não muda o que está no ar até a nova publicação. Toda
// alteração entra em site_conteudos_historico (somente inserção) e na auditoria da plataforma.
import { ApiError } from "../../shared/ApiError.js";
import { TIPOS, validarConteudo, slugDe, uuidOuNulo, BLOCOS } from "./esquemas.js";

export const ACOES = Object.freeze({
  CRIADO: "site.conteudo.criado", EDITADO: "site.conteudo.editado", TRANSICAO: "site.conteudo.transicao",
});

const COLS_LISTA = "id, tipo, chave, slug, ordem, destaque, status, demonstrativo, dados, versao, publicado_versao, publicado_em, publicado_por_nome, aprovado_por_nome, aprovado_em, atualizado_por_nome, updated_at, created_at, retirado_em";
const dados = (r, onde) => { if (r.error) throw ApiError.internal(`Falha ao ${onde}.`); return r.data; };

async function historico(db, linha, acao, autor, { de = null, para = null, motivo = null } = {}) {
  dados(await db.from("site_conteudos_historico").insert({
    conteudo_id: linha.id, versao: linha.versao, acao, status_de: de, status_para: para, dados: linha.dados, motivo,
    ator_id: autor?.id ?? null, ator_nome: autor?.nome ?? autor?.email ?? null,
  }), "registrar o histórico");
}

async function obterLinha(db, id) {
  const lid = uuidOuNulo(id, "Conteúdo");
  if (!lid) throw ApiError.badRequest("Conteúdo inválido.");
  const l = dados(await db.from("site_conteudos").select("*").eq("id", lid).maybeSingle(), "ler o conteúdo");
  if (!l) throw ApiError.notFound("Conteúdo não encontrado.");
  return l;
}

export async function listar({ tipo } = {}, deps) {
  const db = deps.supabase;
  if (tipo && !TIPOS[tipo]) throw ApiError.badRequest("Tipo desconhecido.");
  let q = db.from("site_conteudos").select(COLS_LISTA);
  if (tipo) q = q.eq("tipo", tipo);
  const linhas = dados(await q.order("ordem").limit(500), "listar o conteúdo") ?? [];
  return linhas.sort((a, b) => a.tipo.localeCompare(b.tipo) || a.ordem - b.ordem || String(a.created_at).localeCompare(String(b.created_at)));
}

export async function obter({ id }, deps) {
  const db = deps.supabase;
  const linha = await obterLinha(db, id);
  const hist = dados(await db.from("site_conteudos_historico").select("id, versao, acao, status_de, status_para, motivo, ator_nome, em").eq("conteudo_id", linha.id).order("id", { ascending: false }).limit(100), "ler o histórico") ?? [];
  return { ...linha, historico: hist };
}

export async function criar({ corpo = {}, autor, req }, deps) {
  const db = deps.supabase;
  const tipo = String(corpo.tipo ?? "");
  if (!TIPOS[tipo]) throw ApiError.badRequest("Tipo de conteúdo desconhecido.");
  const chave = tipo === "bloco" ? String(corpo.chave ?? "") : null;
  if (tipo === "bloco" && !BLOCOS[chave]) throw ApiError.badRequest("Bloco desconhecido.");
  const valido = validarConteudo(tipo, corpo.dados ?? {}, { chave, indicadores: corpo._indicadores ?? null });
  const slug = ["caso", "evento"].includes(tipo) ? (slugDe(corpo.slug || valido.titulo || valido.nome) || null) : null;
  const linha = {
    tipo, chave, slug, ordem: Number.isInteger(corpo.ordem) ? corpo.ordem : 0, destaque: corpo.destaque === true,
    demonstrativo: corpo.demonstrativo === true, dados: valido, status: "rascunho", versao: 1,
    criado_por: autor?.id ?? null, atualizado_por: autor?.id ?? null, atualizado_por_nome: autor?.nome ?? null,
  };
  const r = await db.from("site_conteudos").insert(linha).select("*").single();
  if (r.error) {
    if (/duplicate|unique|23505/i.test(r.error.message ?? "")) throw new ApiError(409, tipo === "bloco" ? "Este bloco já existe: edite o existente." : "Já existe um item com este endereço (slug).", { codigo: "DUPLICADO" });
    throw ApiError.internal("Falha ao criar o conteúdo.");
  }
  await historico(db, r.data, "criado", autor, { para: "rascunho" });
  await deps.auditar({ acao: ACOES.CRIADO, atorId: autor?.id, atorEmail: autor?.email, entidade: "site_conteudos", entidadeId: r.data.id, detalhes: { tipo, chave, demonstrativo: linha.demonstrativo }, ip: req?.ip });
  return r.data;
}

export async function editar({ id, corpo = {}, autor, req }, deps) {
  const db = deps.supabase;
  const atual = await obterLinha(db, id);
  if (atual.status === "arquivado") throw new ApiError(409, "Restaure o item antes de editar.", { codigo: "ARQUIVADO" });
  if (corpo.versao != null && Number(corpo.versao) !== atual.versao) {
    throw new ApiError(409, "Este conteúdo foi alterado por outra pessoa. Recarregue antes de salvar.", { codigo: "VERSAO_DESATUALIZADA", versaoAtual: atual.versao });
  }
  const valido = validarConteudo(atual.tipo, corpo.dados ?? atual.dados, { chave: atual.chave, indicadores: corpo._indicadores ?? atual.dados?.indicadores ?? null });
  const mudanca = {
    dados: valido, versao: atual.versao + 1, status: "rascunho",   // qualquer edição volta ao rascunho (precisa de nova revisão)
    ordem: Number.isInteger(corpo.ordem) ? corpo.ordem : atual.ordem, destaque: typeof corpo.destaque === "boolean" ? corpo.destaque : atual.destaque,
    aprovado_em: null, aprovado_por: null, aprovado_por_nome: null,
    atualizado_por: autor?.id ?? null, atualizado_por_nome: autor?.nome ?? null,
  };
  const r = await db.from("site_conteudos").update(mudanca).eq("id", atual.id).eq("versao", atual.versao).select("*");
  const linha = dados(r, "salvar o conteúdo")?.[0];
  if (!linha) throw new ApiError(409, "Este conteúdo foi alterado por outra pessoa. Recarregue antes de salvar.", { codigo: "VERSAO_DESATUALIZADA" });
  await historico(db, linha, "editado", autor, { de: atual.status, para: "rascunho" });
  await deps.auditar({ acao: ACOES.EDITADO, atorId: autor?.id, atorEmail: autor?.email, entidade: "site_conteudos", entidadeId: atual.id, detalhes: { tipo: atual.tipo, versao: linha.versao }, ip: req?.ip });
  return linha;
}

/** Transições do fluxo. `perms` = Set de permissões do ator. */
export const TRANSICOES = Object.freeze({
  enviar_revisao: { de: ["rascunho"], para: "revisao", perm: "site.conteudo.editar", hist: "enviado_revisao" },
  devolver: { de: ["revisao", "aprovado"], para: "rascunho", perm: "site.conteudo.revisar", hist: "devolvido", motivo: true },
  aprovar: { de: ["revisao"], para: "aprovado", perm: "site.conteudo.revisar", hist: "aprovado" },
  publicar: { de: ["aprovado"], para: "publicado", perm: "site.conteudo.publicar", hist: "publicado" },
  retirar: { de: ["publicado", "rascunho", "revisao", "aprovado"], para: "arquivado", perm: "site.conteudo.publicar", hist: "retirado", motivo: true, exigePublicado: true },
  arquivar: { de: ["rascunho", "revisao", "aprovado", "publicado"], para: "arquivado", perm: "site.conteudo.editar", hist: "arquivado" },
  restaurar: { de: ["arquivado"], para: "rascunho", perm: "site.conteudo.editar", hist: "restaurado" },
});

export async function transicionar({ id, acao, corpo = {}, autor, perms, req }, deps) {
  const db = deps.supabase;
  const t = TRANSICOES[acao];
  if (!t) throw ApiError.badRequest("Ação desconhecida.");
  if (!perms?.has(t.perm)) throw ApiError.forbidden("Você não tem permissão para esta ação no Site Institucional.", { codigo: "SITE_SEM_PERMISSAO", precisa: [t.perm] });
  const atual = await obterLinha(db, id);
  // Concorrência: quem age sobre uma versão que mudou desde que abriu a tela não aprova/publica a versão errada.
  if (corpo.versao != null && Number(corpo.versao) !== atual.versao) {
    throw new ApiError(409, "Este conteúdo mudou desde que você abriu. Recarregue para ver a versão atual antes de continuar.", { codigo: "VERSAO_DESATUALIZADA", versaoAtual: atual.versao });
  }
  if (t.exigePublicado && !atual.publicado) throw new ApiError(409, "Este item não está no ar.", { codigo: "NAO_PUBLICADO" });
  if (!t.de.includes(atual.status)) throw new ApiError(409, `Não é possível ${acao.replace("_", " ")} um item em "${atual.status}".`, { codigo: "TRANSICAO_INVALIDA", status: atual.status });
  const motivo = corpo.motivo == null ? null : String(corpo.motivo).trim().slice(0, 1000);
  if (t.motivo && (!motivo || motivo.length < 5)) throw ApiError.badRequest("Informe o motivo (mínimo 5 caracteres).");
  const tipo = TIPOS[atual.tipo];

  if (acao === "aprovar" || acao === "publicar") {
    if (tipo.exigeAutorizacao && atual.dados?.autorizacao?.registrada !== true) {
      throw new ApiError(409, "Registre a autorização de divulgação antes de aprovar ou publicar.", { codigo: "SEM_AUTORIZACAO" });
    }
    if (atual.tipo === "caso" && !atual.dados?.indicadores) throw new ApiError(409, "Gere os indicadores do estudo antes de aprovar.", { codigo: "SEM_INDICADORES" });
  }
  // Estudo de caso: quem aprova não pode ser quem editou por último (revisão independente).
  if (acao === "aprovar" && tipo.revisaoIndependente && atual.atualizado_por && atual.atualizado_por === autor?.id) {
    throw new ApiError(409, "A aprovação de um estudo de caso precisa ser feita por outra pessoa, não por quem fez a última edição.", { codigo: "REVISAO_INDEPENDENTE" });
  }
  const agora = new Date().toISOString();
  const mudanca = { status: t.para };
  if (acao === "aprovar") Object.assign(mudanca, { aprovado_em: agora, aprovado_por: autor?.id ?? null, aprovado_por_nome: autor?.nome ?? null });
  if (acao === "publicar") Object.assign(mudanca, { publicado: tipo.publico(atual.dados), publicado_versao: atual.versao, publicado_em: agora, publicado_por: autor?.id ?? null, publicado_por_nome: autor?.nome ?? null, retirado_em: null, retirado_por: null });
  if (acao === "retirar" || acao === "arquivar") Object.assign(mudanca, { publicado: null, publicado_versao: null, ...(atual.publicado ? { retirado_em: agora, retirado_por: autor?.id ?? null } : {}) });
  // Compara e grava: mudar de status não muda a versão, então a condição inclui o STATUS lido. Duas ações simultâneas
  // sobre o mesmo item (dois cliques, duas abas, duas pessoas) → só a primeira grava; a outra recebe 409.
  const r = await db.from("site_conteudos").update(mudanca).eq("id", atual.id).eq("versao", atual.versao).eq("status", atual.status).select("*");
  const linha = dados(r, "atualizar o conteúdo")?.[0];
  if (!linha) throw new ApiError(409, "Este conteúdo foi alterado por outra pessoa. Recarregue.", { codigo: "VERSAO_DESATUALIZADA" });
  await historico(db, linha, t.hist, autor, { de: atual.status, para: t.para, motivo });
  await deps.auditar({ acao: ACOES.TRANSICAO, atorId: autor?.id, atorEmail: autor?.email, entidade: "site_conteudos", entidadeId: atual.id, detalhes: { tipo: atual.tipo, acao, de: atual.status, para: t.para, versao: atual.versao, motivo }, ip: req?.ip });
  deps.aoPublicar?.();
  return linha;
}

/**
 * Pacote para a página pública. `fonte: "publicado"` (padrão) usa SÓ o retrato publicado; `fonte: "previa"` usa a cópia de
 * trabalho projetada (prévia interna, nunca servida sem a assinatura da prévia). No modo público, conteúdo demonstrativo
 * nunca entra.
 */
export async function pacote({ fonte = "publicado", incluirDemonstrativo = false } = {}, deps) {
  const db = deps.supabase;
  const linhas = dados(await db.from("site_conteudos").select("id, tipo, chave, slug, ordem, destaque, status, demonstrativo, dados, publicado, publicado_versao, publicado_em").order("ordem").limit(1000), "montar o pacote") ?? [];
  const itens = [];
  for (const l of linhas) {
    if (l.demonstrativo && !incluirDemonstrativo) continue;
    if (fonte === "publicado") {
      if (!l.publicado || l.status === "arquivado") continue;
      itens.push({ id: l.id, tipo: l.tipo, chave: l.chave, slug: l.slug, ordem: l.ordem, destaque: l.destaque, versao: l.publicado_versao, publicadoEm: l.publicado_em, demonstrativo: l.demonstrativo, ...l.publicado });
    } else {
      if (l.status === "arquivado") continue;
      itens.push({ id: l.id, tipo: l.tipo, chave: l.chave, slug: l.slug, ordem: l.ordem, destaque: l.destaque, versao: null, demonstrativo: l.demonstrativo, rascunho: l.status !== "publicado", ...TIPOS[l.tipo].publico(l.dados) });
    }
  }
  const por = (t) => itens.filter((i) => i.tipo === t).sort((a, b) => a.ordem - b.ordem);
  const blocos = Object.fromEntries(por("bloco").map((b) => [b.chave, b]));
  return {
    blocos, marcos: por("marco"), pessoas: por("pessoa"), fases: por("metodo_fase").sort((a, b) => a.numero - b.numero), faq: por("faq"),
    eventos: por("evento"), depoimentos: por("depoimento"), casos: por("caso"),
  };
}
