// Métricas ANÔNIMAS do site: contadores por dia × evento × origem. Sem IP, sem identificador de pessoa, sem cookie,
// sem dado do formulário. "Visualizações" não são pessoas únicas — a central exibe assim.
import { ApiError } from "../../shared/ApiError.js";

export const EVENTOS = Object.freeze(["visualizacao_pagina", "visualizacao_caso", "clique_quero_crescer", "clique_entrar", "clique_hotmart", "inicio_formulario", "conclusao_formulario", "reproducao_video"]);
/** Eventos que o NAVEGADOR pode relatar (a conclusão do formulário só o servidor registra, ao gravar a inscrição). */
export const EVENTOS_DO_NAVEGADOR = Object.freeze(EVENTOS.filter((e) => e !== "conclusao_formulario"));

export const origemNormalizada = (o) => { const s = String(o ?? "").trim().toLowerCase().replace(/[^a-z0-9_.-]/g, "").slice(0, 40); return s || "direto"; };
const hojeBrasil = (agora = new Date()) => new Date(agora.getTime() - 3 * 3600_000).toISOString().slice(0, 10);

export function criarMetricas(deps) {
  return {
    async registrar(evento, origem, agora = new Date()) {
      if (!EVENTOS.includes(evento)) return;
      try { await deps.supabase.rpc("site_metrica_incrementar", { p_dia: hojeBrasil(agora), p_evento: evento, p_origem: origemNormalizada(origem) }); }
      catch { /* métrica nunca derruba a página nem o envio */ }
    },
    async totais({ de, ate } = {}) {
      const r = await deps.supabase.from("site_metricas_diarias").select("dia, evento, origem, total").order("dia").limit(20000);
      if (r.error) throw ApiError.internal("Falha ao ler as métricas.");
      const saida = Object.fromEntries(EVENTOS.map((e) => [e, 0]));
      for (const l of r.data ?? []) if ((!de || l.dia >= de) && (!ate || l.dia <= ate)) saida[l.evento] += l.total;
      return saida;
    },
    async serie({ de, ate } = {}) {
      const r = await deps.supabase.from("site_metricas_diarias").select("dia, evento, origem, total").order("dia").limit(20000);
      if (r.error) throw ApiError.internal("Falha ao ler as métricas.");
      return (r.data ?? []).filter((l) => (!de || l.dia >= de) && (!ate || l.dia <= ate));
    },
  };
}
