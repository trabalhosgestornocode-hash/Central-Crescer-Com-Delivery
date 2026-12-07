// Permissões da Gestão Crescer — DENTRO do Painel Administrativo (o router já exige requirePainelAdministrativo).
// 2.0: conta com Painel Administrativo ATIVO tem gestao.ver + gestao.editar automaticamente; gestao.importar segue
// concedida por SuperAdmin (gc_permissoes). SuperAdmin tem todas. Relido a cada requisição (desativar o Painel vale na hora).
import { ApiError } from "../../shared/ApiError.js";

export const PERMISSOES = Object.freeze({
  "gestao.ver": "Consultar contratos, cobranças e despesas da Crescer",
  "gestao.editar": "Cadastrar e editar contratos, parcelas, situações e despesas",
  "gestao.importar": "Importar a planilha do relatório detalhado",
});
export const TODAS = Object.freeze(Object.keys(PERMISSOES));

export async function permissoesDe(db, usuario) {
  if (!usuario?.id) return new Set();
  if (usuario.superadmin) return new Set(TODAS);
  const { data, error } = await db.from("gc_permissoes").select("permissoes").eq("usuario_id", usuario.id).maybeSingle();
  if (error) {
    if (/does not exist|schema cache|could not find|gc_permissoes/i.test(error.message ?? "")) {
      throw new ApiError(503, "A Gestão Crescer ainda não está instalada neste ambiente (migration 176 não aplicada). Nenhum dado foi alterado.", { codigo: "GC_NAO_INSTALADO" });
    }
    throw ApiError.internal("Falha ao ler as permissões da Gestão Crescer.");
  }
  const lista = new Set((data?.permissoes ?? []).filter((p) => TODAS.includes(p)));
  // 2.0: toda conta com acesso ATIVO ao Painel Administrativo consulta e edita a Gestão Crescer automaticamente
  // (decisão da direção). Importar a planilha continua sendo concessão explícita de um SuperAdmin.
  const painel = await db.from("painel_administrativo_usuarios").select("usuario_id").eq("usuario_id", usuario.id).eq("ativo", true).maybeSingle();
  if (painel.error) throw ApiError.internal("Falha ao conferir o acesso ao Painel Administrativo.");
  if (painel.data) { lista.add("gestao.ver"); lista.add("gestao.editar"); }
  // Quem edita ou importa precisa ver o que está alterando.
  if (lista.has("gestao.editar") || lista.has("gestao.importar")) lista.add("gestao.ver");
  return lista;
}

/** Middleware: carrega req.gcPermissoes e exige UMA das permissões dadas. */
export function exigir(db, ...uma) {
  return async (req, _res, next) => {
    try {
      req.gcPermissoes ??= await permissoesDe(await db(req), req.user);
      if (!uma.some((p) => req.gcPermissoes.has(p))) {
        return next(ApiError.forbidden("Você não tem permissão para esta ação na Gestão Crescer.", { codigo: "GC_SEM_PERMISSAO", precisa: uma }));
      }
      next();
    } catch (e) { next(e); }
  };
}
