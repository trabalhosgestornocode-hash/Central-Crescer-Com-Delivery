// 10/12/2026 — Chaves da Central de Conciliação Bancária Inteligente 2.0. TUDO DESLIGADO POR PADRÃO.
//   FV2_CONCILIACAO_INTELIGENTE=1            liga o recurso (sugestões explicadas, créditos por situação, rejeição, confirmação de transferência);
//   FV2_CONCILIACAO_INTELIGENTE_USUARIOS=a,b lista de usuários (ids) com acesso; "*" libera todos os usuários da unidade (só depois da homologação em produção).
//                                            Ligada sem lista = NINGUÉM (a lista é obrigatória: acesso restrito por padrão).
//   FV2_CONCILIACAO_ESCRITAS=1               libera as 3 escritas novas (rejeitar sugestão, desfazer rejeição, confirmar transferência) para os usuários acima.
//                                            Desligada = a Central é SOMENTE LEITURA, bloqueada no servidor (não depende de esconder botão).
//   FV2_CONCILIACAO_EXPERIMENTAL=1           composição aritmética de despesa dividida (hipótese); só vale com o recurso ligado.
// A leitura continua somente leitura; as 3 escritas novas (rejeitar/desfazer rejeição/confirmar transferência) exigem o recurso ligado PARA A PESSOA.
import { CODIGO, ErroFinanceiro } from "../financeiro-v2/index.js";

export function recursosDaCentral(usuarioId, env = process.env) {
  const ligado = env.FV2_CONCILIACAO_INTELIGENTE === "1";
  const lista = String(env.FV2_CONCILIACAO_INTELIGENTE_USUARIOS ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  const permitido = ligado && (lista.includes("*") || (Boolean(usuarioId) && lista.includes(String(usuarioId).toLowerCase())));
  return Object.freeze({ inteligente: permitido, escritas: permitido && env.FV2_CONCILIACAO_ESCRITAS === "1", experimental: permitido && env.FV2_CONCILIACAO_EXPERIMENTAL === "1" });
}
export function exigirCentralInteligente(c) {
  if (!recursosDaCentral(c?.usuarioId).inteligente) throw new ErroFinanceiro(CODIGO.OPERACAO_INVALIDA, "A Central de Conciliação Inteligente ainda não está liberada para este usuário.", { motivo: "RECURSO_DESLIGADO" });
}
export function exigirEscritaDaCentral(c) {
  exigirCentralInteligente(c);
  if (!recursosDaCentral(c?.usuarioId).escritas) throw new ErroFinanceiro(CODIGO.OPERACAO_INVALIDA, "As novas operações de escrita da Central estão desligadas (fase somente leitura).", { motivo: "ESCRITA_DESLIGADA" });
}
/**
 * Modo somente leitura da Central Inteligente: para quem está no recurso (FV2_CONCILIACAO_INTELIGENTE), qualquer escrita FEITA PELA CENTRAL
 * exige FV2_CONCILIACAO_ESCRITAS=1. Quem não está no recurso não é afetado (continua como antes). Bloqueio no servidor, não só na tela.
 */
export function exigirCentralEmModoEscrita(c) {
  const r = recursosDaCentral(c?.usuarioId);
  if (r.inteligente && !r.escritas) throw new ErroFinanceiro(CODIGO.OPERACAO_INVALIDA, "A Central de Conciliação está em modo somente leitura: as escritas estão desligadas.", { motivo: "ESCRITA_DESLIGADA" });
}
/** Marca enviada pelas telas da Central nas baixas que outros módulos também usam (contas a pagar); sem a marca, o fluxo do outro módulo não muda. */
export const ORIGEM_CENTRAL = "central-conciliacao";

/** Aplica a chave ao que a consulta devolve: desligado = sem o conteúdo novo (a tela some com ele). */
export function comRecursos(c, resposta, campos) {
  const r = recursosDaCentral(c?.usuarioId);
  if (r.inteligente || !resposta) return { ...resposta, recursos: r };
  const limpa = { ...resposta, recursos: r };
  for (const k of campos) limpa[k] = null;
  return limpa;
}
