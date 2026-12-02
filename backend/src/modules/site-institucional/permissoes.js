// Permissões do Site Institucional — DENTRO do Painel Administrativo (o router já exige requirePainelAdministrativo).
// Ter o Painel não dá acesso ao site: cada ação pede a permissão própria, concedida por um SuperAdmin em
// site_permissoes. SuperAdmin tem todas. Relido a cada requisição (revogar vale na hora).
import { ApiError } from "../../shared/ApiError.js";

export const PERMISSOES = Object.freeze({
  "site.inscricoes.ver": "Visualizar inscrições",
  "site.inscricoes.gerir": "Gerenciar inscrições (status, contatos, responsável)",
  "site.inscricoes.exportar": "Exportar inscrições",
  "site.conteudo.editar": "Editar conteúdo",
  "site.conteudo.revisar": "Revisar e aprovar conteúdo",
  "site.conteudo.publicar": "Publicar e retirar do ar",
  "site.midias.gerir": "Gerenciar mídias",
  "site.indicadores.ver": "Consultar indicadores",
  "site.comercial.configurar": "Alterar configurações comerciais",
});
export const TODAS = Object.freeze(Object.keys(PERMISSOES));

/** Conjunto de permissões efetivas da conta. */
export async function permissoesDe(db, usuario) {
  if (!usuario?.id) return new Set();
  if (usuario.superadmin) return new Set(TODAS);
  const { data, error } = await db.from("site_permissoes").select("permissoes").eq("usuario_id", usuario.id).maybeSingle();
  if (error) {
    if (/does not exist|schema cache|could not find|site_permissoes/i.test(error.message ?? "")) {
      throw new ApiError(503, "O Site Institucional ainda não está instalado neste ambiente (migration 175 não aplicada). Nenhum dado foi alterado.", { codigo: "SITE_NAO_INSTALADO" });
    }
    throw ApiError.internal("Falha ao ler as permissões do Site Institucional.");
  }
  return new Set((data?.permissoes ?? []).filter((p) => TODAS.includes(p)));
}

/** Middleware: carrega req.sitePermissoes e exige UMA das permissões dadas. */
export function exigir(...uma) {
  return async (req, _res, next) => {
    try {
      const db = req.app?.locals?.siteDeps?.supabase ?? (await import("../../config/supabase.js")).supabase;
      req.sitePermissoes ??= await permissoesDe(db, req.user);
      if (!uma.some((p) => req.sitePermissoes.has(p))) {
        return next(ApiError.forbidden("Você não tem permissão para esta ação no Site Institucional.", { codigo: "SITE_SEM_PERMISSAO", precisa: uma }));
      }
      next();
    } catch (e) { next(e); }
  };
}

export const tem = (req, p) => !!req.sitePermissoes?.has(p);
