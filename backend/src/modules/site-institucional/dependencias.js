// Dependências do módulo (injetáveis nos testes por app.locals.siteDeps). Nada aqui roda no carregamento do módulo:
// o cliente do Supabase só é importado quando a primeira requisição precisa dele.
import { createHmac } from "node:crypto";
import { modoDoSite } from "../site-publico/modo.js";
import { storageSupabase } from "./midias.js";
import { criarMetricas } from "./metricas.js";
import * as configuracoes from "./configuracoes.js";
import * as conteudo from "./conteudo.js";
import * as midias from "./midias.js";

let padrao = null;
const ouvintes = new Set();
export const aoPublicar = (fn) => { ouvintes.add(fn); return () => ouvintes.delete(fn); };
const avisarPublicacao = () => { for (const fn of ouvintes) { try { fn(); } catch { /* ignora */ } } };

export function segredoDoSite(env = process.env) {
  const proprio = String(env.SITE_SEGREDO ?? "").trim();
  if (proprio.length >= 32) return proprio;
  const base = String(env.SUPABASE_SERVICE_ROLE_KEY ?? "");
  return base ? createHmac("sha256", base).update("crescer:site-institucional:v1").digest("hex") : "";
}

export async function depsPadrao() {
  if (padrao) return padrao;
  const { supabase } = await import("../../config/supabase.js");
  const { auditar } = await import("../../shared/auditoria.js");
  const nucleo = await import("../nucleo-mentorados/service.js");
  const base = { supabase, auditar, storage: storageSupabase(supabase), segredo: segredoDoSite(), modo: modoDoSite(), nucleo, aoPublicar: avisarPublicacao };
  padrao = { ...base, metricas: criarMetricas(base) };
  return padrao;
}

export async function depsDe(req) {
  const injetadas = req?.app?.locals?.siteDeps;
  if (injetadas) return { aoPublicar: avisarPublicacao, ...injetadas, metricas: injetadas.metricas ?? criarMetricas(injetadas) };
  return depsPadrao();
}

// ---------------------------------------------------------------------------
// Cache do pacote publicado (a landing é montada no servidor). Invalidado a cada publicação neste processo; TTL curto
// cobre outra instância. Sem tabelas (ambiente sem a 167), devolve vazio: a landing continua como está.
// ---------------------------------------------------------------------------
const cache = new Map();
aoPublicar(() => cache.clear());
export async function pacotePublicado(deps, { fonte = "publicado", ttlMs = 30_000 } = {}) {
  const chave = `${fonte}:${deps.modo}`;
  const c = cache.get(chave);
  if (c && fonte === "publicado" && Date.now() - c.em < ttlMs) return c.valor;
  let valor;
  try {
    const incluirDemonstrativo = deps.modo === "previa";
    const [pacote, cfg] = await Promise.all([conteudo.pacote({ fonte, incluirDemonstrativo }, deps), configuracoes.ler(deps)]);
    const ids = [];
    const coletar = (v) => { if (typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v)) ids.push(v); else if (Array.isArray(v)) v.forEach(coletar); };
    for (const lista of Object.values(pacote)) for (const it of Array.isArray(lista) ? lista : Object.values(lista)) for (const k of ["midiaId", "capaId", "fotoId", "videoId", "midias"]) coletar(it[k]);
    const mapa = await midias.publicasPorId(ids, deps);
    valor = { pacote, publicas: configuracoes.publicas(cfg), midias: Object.fromEntries(mapa), disponivel: true };
  } catch {
    valor = { pacote: null, publicas: configuracoes.publicas({ hotmart: configuracoes.PADROES.hotmart, formulario: configuracoes.PADROES.formulario }), midias: {}, disponivel: false };
  }
  if (fonte === "publicado") cache.set(chave, { em: Date.now(), valor });
  return valor;
}
