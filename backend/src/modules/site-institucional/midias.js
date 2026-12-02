// Central de mídias do site. Imagens vão para o bucket PRIVADO `site-midias` (nunca URL pública do Storage); o público só
// recebe pelo backend (/site/midia/:id/...) e SÓ o que está marcado como público — o que o banco só aceita com
// autorização registrada e texto alternativo. A otimização (redimensionar, WebP, miniatura) é feita no navegador do
// Painel antes do envio; aqui o servidor CONFERE: tipo pelos bytes (não pela extensão), dimensões reais, limites de
// tamanho e duplicidade pelo SHA-256 (o mesmo arquivo nunca é guardado duas vezes).
import { createHash } from "node:crypto";
import { ApiError } from "../../shared/ApiError.js";
import { texto, urlHttps, uuidOuNulo } from "./esquemas.js";

export const LIMITES = Object.freeze({ bytes: 5 * 1024 * 1024, miniatura: 400 * 1024, lado: 4000 });
export const BUCKET = "site-midias";
// O tipo servido de cada arquivo vem da extensão que o PRÓPRIO servidor gravou (derivada dos bytes, nunca do nome enviado).
const MIME_POR_EXT = { webp: "image/webp", jpg: "image/jpeg", png: "image/png" };
const mimeDoCaminho = (caminho, padrao) => MIME_POR_EXT[String(caminho).split(".").pop()] ?? padrao;
const FINALIDADES = ["historia", "fundadores", "equipe", "eventos", "casos", "depoimentos", "institucional"];
const ACAO = { ENVIADA: "site.midia.enviada", ALTERADA: "site.midia.alterada" };

/** Tipo e dimensões lidos dos BYTES. null = formato não aceito. */
export function inspecionarImagem(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 32) return null;
  if (buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a) return { mime: "image/png", ext: "png", largura: buf.readUInt32BE(16), altura: buf.readUInt32BE(20) };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i += 1; continue; }
      const m = buf[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { mime: "image/jpeg", ext: "jpg", altura: buf.readUInt16BE(i + 5), largura: buf.readUInt16BE(i + 7) };
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      i += 2 + buf.readUInt16BE(i + 2);
    }
    return null;
  }
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    const tipo = buf.toString("ascii", 12, 16);
    if (tipo === "VP8X") return { mime: "image/webp", ext: "webp", largura: 1 + buf.readUIntLE(24, 3), altura: 1 + buf.readUIntLE(27, 3) };
    if (tipo === "VP8 ") return { mime: "image/webp", ext: "webp", largura: buf.readUInt16LE(26) & 0x3fff, altura: buf.readUInt16LE(28) & 0x3fff };
    if (tipo === "VP8L") { const b = buf.readUInt32LE(21); return { mime: "image/webp", ext: "webp", largura: (b & 0x3fff) + 1, altura: ((b >> 14) & 0x3fff) + 1 }; }
  }
  return null;
}

function base64(v, rotulo, max) {
  if (typeof v !== "string" || !/^[A-Za-z0-9+/=\s]+$/.test(v)) throw ApiError.badRequest(`${rotulo}: arquivo inválido.`);
  const buf = Buffer.from(v, "base64");
  if (!buf.length) throw ApiError.badRequest(`${rotulo}: arquivo vazio.`);
  if (buf.length > max) throw ApiError.badRequest(`${rotulo}: até ${Math.round(max / 1024)} KB.`, { codigo: "ARQUIVO_GRANDE" });
  return buf;
}

function metadados(corpo) {
  const fins = Array.isArray(corpo.finalidades) ? [...new Set(corpo.finalidades.filter((f) => FINALIDADES.includes(f)))] : [];
  const a = corpo.autorizacao;
  const autorizacao = a && a.registrada === true ? {
    registrada: true, titular: texto(a.titular, "Autorização — quem autorizou", 120, { obrigatorio: true }),
    forma: texto(a.forma, "Autorização — como foi registrada", 300, { obrigatorio: true }), data: texto(a.data, "Autorização — data", 10, { obrigatorio: true }),
  } : null;
  return { alt: texto(corpo.alt, "Texto alternativo", 300), legenda: texto(corpo.legenda, "Legenda", 500), finalidades: fins, autorizacao };
}

const linhaPublica = (m) => ({ id: m.id, tipo: m.tipo, largura: m.largura, altura: m.altura, alt: m.alt, legenda: m.legenda, urlExterna: m.url_externa });

export async function listar({ finalidade, incluirArquivadas = false } = {}, deps) {
  let q = deps.supabase.from("site_midias").select("id, tipo, mime, bytes, largura, altura, url_externa, alt, legenda, finalidades, autorizacao, publica, arquivada, demonstrativa, created_at, updated_at");
  if (!incluirArquivadas) q = q.eq("arquivada", false);
  const r = await q.order("created_at", { ascending: false }).limit(500);
  if (r.error) throw ApiError.internal("Falha ao listar as mídias.");
  return (r.data ?? []).filter((m) => !finalidade || (m.finalidades ?? []).includes(finalidade));
}

export async function enviarImagem({ corpo = {}, autor, req }, deps) {
  const original = base64(corpo.arquivo, "Imagem", LIMITES.bytes);
  const info = inspecionarImagem(original);
  if (!info) throw ApiError.badRequest("Formato não aceito. Envie WebP, JPEG ou PNG.", { codigo: "FORMATO_INVALIDO" });
  if (info.largura < 1 || info.altura < 1 || info.largura > LIMITES.lado || info.altura > LIMITES.lado) throw ApiError.badRequest(`Dimensões inválidas (máximo ${LIMITES.lado} px por lado).`);
  const mini = corpo.miniatura ? base64(corpo.miniatura, "Miniatura", LIMITES.miniatura) : null;
  const infoMini = mini ? inspecionarImagem(mini) : null;
  if (mini && (!infoMini || infoMini.largura > 800 || infoMini.altura > 800)) throw ApiError.badRequest("Miniatura inválida.");
  const sha = createHash("sha256").update(original).digest("hex");
  const existente = (await deps.supabase.from("site_midias").select("*").eq("sha256", sha).maybeSingle()).data;
  if (existente) return { ...existente, duplicada: true };   // reutiliza: o mesmo arquivo nunca é guardado duas vezes

  const meta = metadados(corpo);
  const caminho = `${sha.slice(0, 2)}/${sha}.${info.ext}`;
  const caminhoMini = mini ? `miniaturas/${sha}.${infoMini.ext}` : null;
  await deps.storage.enviar(caminho, original, info.mime);
  if (mini) await deps.storage.enviar(caminhoMini, mini, infoMini.mime);
  const r = await deps.supabase.from("site_midias").insert({
    tipo: "imagem", mime: info.mime, sha256: sha, bytes: original.length, largura: info.largura, altura: info.altura,
    caminho, miniatura_caminho: caminhoMini, ...meta, publica: false, demonstrativa: corpo.demonstrativa === true, criado_por: autor?.id ?? null,
  }).select("*").single();
  if (r.error) throw ApiError.internal("Falha ao registrar a mídia.");
  await deps.auditar({ acao: ACAO.ENVIADA, atorId: autor?.id, atorEmail: autor?.email, entidade: "site_midias", entidadeId: r.data.id, detalhes: { mime: info.mime, bytes: original.length, largura: info.largura, altura: info.altura }, ip: req?.ip });
  return r.data;
}

export async function registrarVideo({ corpo = {}, autor, req }, deps) {
  const url = urlHttps(corpo.url, "Endereço do vídeo", { obrigatorio: true, hosts: ["youtube.com", "youtu.be", "vimeo.com"] });
  const meta = metadados(corpo);
  if (!meta.alt) throw ApiError.badRequest("Informe o título do vídeo (usado como texto alternativo).");
  const r = await deps.supabase.from("site_midias").insert({ tipo: "video_externo", url_externa: url, ...meta, publica: false, demonstrativa: corpo.demonstrativa === true, criado_por: autor?.id ?? null }).select("*").single();
  if (r.error) throw ApiError.internal("Falha ao registrar o vídeo.");
  await deps.auditar({ acao: ACAO.ENVIADA, atorId: autor?.id, atorEmail: autor?.email, entidade: "site_midias", entidadeId: r.data.id, detalhes: { tipo: "video_externo" }, ip: req?.ip });
  return r.data;
}

/** Edita metadados e o controle de publicação. Tornar pública exige autorização + texto alternativo (o banco também exige). */
export async function alterar({ id, corpo = {}, autor, req }, deps) {
  const mid = uuidOuNulo(id, "Mídia");
  const atual = (await deps.supabase.from("site_midias").select("*").eq("id", mid).maybeSingle()).data;
  if (!atual) throw ApiError.notFound("Mídia não encontrada.");
  const meta = metadados({ ...atual, ...corpo, autorizacao: corpo.autorizacao === undefined ? atual.autorizacao : corpo.autorizacao });
  const publica = typeof corpo.publica === "boolean" ? corpo.publica : atual.publica;
  const arquivada = typeof corpo.arquivada === "boolean" ? corpo.arquivada : atual.arquivada;
  if (publica && !arquivada && (!meta.autorizacao || !meta.alt)) throw new ApiError(409, "Para publicar, registre a autorização de uso e o texto alternativo.", { codigo: "MIDIA_SEM_AUTORIZACAO" });
  if (publica && atual.demonstrativa && deps.modo === "publico") throw new ApiError(409, "Mídia de demonstração não pode ser publicada.", { codigo: "DEMONSTRATIVA" });
  const r = await deps.supabase.from("site_midias").update({ ...meta, publica: publica && !arquivada, arquivada }).eq("id", mid).select("*");
  if (r.error || !r.data?.[0]) throw ApiError.internal("Falha ao salvar a mídia.");
  await deps.auditar({ acao: ACAO.ALTERADA, atorId: autor?.id, atorEmail: autor?.email, entidade: "site_midias", entidadeId: mid, detalhes: { publica: r.data[0].publica, arquivada }, ip: req?.ip });
  deps.aoPublicar?.();
  return r.data[0];
}

/** Arquivo para o PAINEL (qualquer mídia, sob autenticação). */
export async function arquivoPainel({ id, variante = "original" }, deps) {
  const m = (await deps.supabase.from("site_midias").select("*").eq("id", uuidOuNulo(id, "Mídia")).maybeSingle()).data;
  if (!m || m.tipo !== "imagem") throw ApiError.notFound("Mídia não encontrada.");
  const caminho = variante === "miniatura" && m.miniatura_caminho ? m.miniatura_caminho : m.caminho;
  return { buffer: await deps.storage.baixar(caminho), mime: variante === "miniatura" && m.miniatura_caminho ? mimeDoCaminho(m.miniatura_caminho, m.mime) : m.mime, sha: m.sha256 };
}

/** Arquivo PÚBLICO: só mídia pública, não arquivada (e não demonstrativa no modo público). */
export async function arquivoPublico({ id, variante = "original" }, deps) {
  const mid = (() => { try { return uuidOuNulo(id, "Mídia"); } catch { return null; } })();
  if (!mid) return null;
  const m = (await deps.supabase.from("site_midias").select("*").eq("id", mid).maybeSingle()).data;
  if (!m || m.tipo !== "imagem" || !m.publica || m.arquivada || (m.demonstrativa && deps.modo === "publico")) return null;
  const mini = variante === "miniatura" && m.miniatura_caminho;
  return { buffer: await deps.storage.baixar(mini ? m.miniatura_caminho : m.caminho), mime: mini ? mimeDoCaminho(m.miniatura_caminho, m.mime) : m.mime, sha: m.sha256 + (mini ? "-m" : "") };
}

/** Mídias públicas referenciadas pelo conteúdo publicado (para o renderizador; nunca devolve as privadas). */
export async function publicasPorId(ids, deps) {
  const lista = [...new Set((ids ?? []).filter(Boolean))];
  if (!lista.length) return new Map();
  const r = await deps.supabase.from("site_midias").select("id, tipo, largura, altura, alt, legenda, url_externa, publica, arquivada, demonstrativa").in("id", lista);
  return new Map((r.data ?? []).filter((m) => m.publica && !m.arquivada && !(m.demonstrativa && deps.modo === "publico")).map((m) => [m.id, linhaPublica(m)]));
}

/** Adaptador do Storage do Supabase (bucket privado). */
export function storageSupabase(supabase) {
  return {
    async enviar(caminho, buf, mime) {
      const { error } = await supabase.storage.from(BUCKET).upload(caminho, buf, { contentType: mime, upsert: false });
      if (error && !/exists|duplicate/i.test(error.message ?? "")) throw ApiError.internal("Falha ao guardar o arquivo.");
    },
    async baixar(caminho) {
      const { data, error } = await supabase.storage.from(BUCKET).download(caminho);
      if (error || !data) throw ApiError.notFound("Arquivo não encontrado.");
      return Buffer.from(await data.arrayBuffer());
    },
  };
}
