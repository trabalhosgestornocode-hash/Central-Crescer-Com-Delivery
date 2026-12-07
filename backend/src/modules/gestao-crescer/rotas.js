// Rotas da GESTÃO CRESCER — montadas DENTRO de administrativoRouter (/api/v1/administrativo/gestao-crescer), então já
// passaram por requireAuth → requirePainelAdministrativo → MFA (quando exigido) → limite de taxa do Painel. Nenhuma rota
// usa contexto de empresa: usuário de empresa (inclusive o mentorado) não alcança nada daqui. Além do Painel, cada ação
// exige a permissão própria (gestao.ver / gestao.editar / gestao.importar), concedida por SuperAdmin.

import { Router } from "express";
import { asyncHandler } from "../../shared/asyncHandler.js";
import { identidadeOperacional } from "../../shared/identidade.js";
import { limiteDeTaxa } from "../../shared/rateLimit.js";
import { ApiError } from "../../shared/ApiError.js";
import { exigir, permissoesDe, PERMISSOES, TODAS } from "./permissoes.js";
import { CATEGORIAS } from "./situacao.js";
import * as s from "./service.js";

let padrao = null;
async function depsDe(req) {
  if (req?.app?.locals?.gestaoCrescerDeps) return req.app.locals.gestaoCrescerDeps;
  if (!padrao) {
    const { supabase } = await import("../../config/supabase.js");
    const { auditar } = await import("../../shared/auditoria.js");
    padrao = { supabase, auditar };
  }
  return padrao;
}
const db = async (req) => (await depsDe(req)).supabase;
const ok = (res, data, status = 200) => res.status(status).json({ data });
const autor = (req) => { const i = identidadeOperacional(req); return { id: i.contaId, perfilId: i.perfilId, nome: i.nome, email: i.email }; };
const d = (fn) => asyncHandler(async (req, res) => fn(req, res, await depsDe(req)));

const ver = exigir(db, "gestao.ver");
const editar = exigir(db, "gestao.editar");
const importar = exigir(db, "gestao.importar");
// Edição "tipo planilha" gera muitas gravações curtas: teto próprio, generoso, por conta.
const limiteEscrita = limiteDeTaxa({ escopo: "gestao_crescer_escrita", max: 900, janelaMs: 5 * 60_000 });
const limiteImportacao = limiteDeTaxa({ escopo: "gestao_crescer_importacao", max: 30, janelaMs: 10 * 60_000 });

export const gestaoCrescerRouter = Router();

gestaoCrescerRouter.get("/eu", d(async (req, res, deps) => {
  const p = await permissoesDe(deps.supabase, req.user);
  ok(res, { permissoes: [...p], superadmin: !!req.user?.superadmin, catalogo: PERMISSOES, categorias: CATEGORIAS });
}));

gestaoCrescerRouter.get("/dados", ver, d(async (_req, res, deps) => ok(res, await s.dados(deps))));
const limiteExportacao = limiteDeTaxa({ escopo: "gestao_crescer_exportacao", max: 30, janelaMs: 10 * 60_000 });
gestaoCrescerRouter.get("/exportacao", ver, limiteExportacao, d(async (req, res, deps) => {
  const r = await s.exportarMes({ mes: req.query.mes }, deps);
  const a = autor(req);
  // Auditoria SEM valores: só quem exportou, o mês e quantas linhas.
  await deps.auditar?.({ acao: "gestao_crescer.exportacao_mes", atorId: a.id, atorEmail: a.email, perfilId: a.perfilId, entidade: "gc_parcelas", detalhes: { mes: String(req.query.mes ?? ""), cobrancas: r.cobrancas, despesas: r.despesas }, ip: req.ip });
  ok(res, r);
}));
gestaoCrescerRouter.post("/exportacao/tabela", ver, limiteExportacao, d(async (req, res, deps) => {
  const r = await s.exportarTabela({ corpo: req.body });
  const a = autor(req);
  await deps.auditar?.({ acao: "gestao_crescer.exportacao_tabela", atorId: a.id, atorEmail: a.email, perfilId: a.perfilId, entidade: "gc_parcelas", detalhes: { arquivo: r.arquivoNome, linhas: r.linhas }, ip: req.ip });
  ok(res, r);
}));
gestaoCrescerRouter.get("/historico/:entidade/:id", ver, d(async (req, res, deps) => ok(res, await s.historico({ entidade: req.params.entidade, id: req.params.id }, deps))));

gestaoCrescerRouter.post("/registros/:entidade", editar, limiteEscrita, d(async (req, res, deps) =>
  ok(res, await s.salvar({ entidade: req.params.entidade, corpo: req.body, autor: autor(req) }, deps), 201)));
gestaoCrescerRouter.put("/registros/:entidade/:id", editar, limiteEscrita, d(async (req, res, deps) =>
  ok(res, await s.salvar({ entidade: req.params.entidade, id: req.params.id, corpo: req.body, autor: autor(req) }, deps))));
gestaoCrescerRouter.delete("/registros/:entidade/:id", editar, limiteEscrita, d(async (req, res, deps) =>
  ok(res, await s.excluir({ entidade: req.params.entidade, id: req.params.id, versao: req.query.versao, autor: autor(req) }, deps))));
gestaoCrescerRouter.post("/empresas/:empresaId/parcelas", editar, limiteEscrita, d(async (req, res, deps) =>
  ok(res, await s.inserirParcelas({ empresaId: req.params.empresaId, corpo: req.body, autor: autor(req) }, deps), 201)));
gestaoCrescerRouter.post("/cronograma/previsto", editar, (req, res, next) => { try { ok(res, s.cronogramaPrevisto(req.body)); } catch (e) { next(e); } });
gestaoCrescerRouter.post("/despesas/copiar", editar, limiteEscrita, d(async (req, res, deps) =>
  ok(res, await s.copiarDespesas({ corpo: req.body, autor: autor(req) }, deps))));

gestaoCrescerRouter.post("/importacoes/previa", importar, limiteImportacao, d(async (req, res, deps) => ok(res, await s.previaImportacao({ corpo: req.body }, deps))));
gestaoCrescerRouter.post("/importacoes", importar, limiteImportacao, d(async (req, res, deps) =>
  ok(res, await s.aplicarImportacao({ corpo: req.body, autor: autor(req), req }, deps), 201)));

// Permissões: só SuperAdmin concede (entre as contas que já têm o Painel Administrativo).
const soSuper = (req, _res, next) => (req.user?.superadmin ? next() : next(ApiError.forbidden("Só um SuperAdmin concede permissões da Gestão Crescer.")));
gestaoCrescerRouter.get("/permissoes", soSuper, d(async (_req, res, deps) => {
  const r = await deps.supabase.from("painel_administrativo_usuarios").select("usuario_id").eq("ativo", true);
  if (r.error) throw ApiError.internal("Falha ao listar as contas do Painel.");
  const ids = (r.data ?? []).map((x) => x.usuario_id);
  const [perfis, perms] = ids.length ? await Promise.all([
    deps.supabase.from("perfis").select("id, nome, email").in("id", ids).then((x) => x.data ?? []),
    deps.supabase.from("gc_permissoes").select("usuario_id, permissoes").in("usuario_id", ids).then((x) => x.data ?? []),
  ]) : [[], []];
  const pm = new Map(perms.map((p) => [p.usuario_id, p.permissoes]));
  ok(res, { usuarios: perfis.map((p) => ({ id: p.id, nome: p.nome, email: p.email, permissoes: pm.get(p.id) ?? [] })), catalogo: PERMISSOES });
}));
gestaoCrescerRouter.put("/permissoes/:usuarioId", soSuper, limiteEscrita, d(async (req, res, deps) => {
  const uid = String(req.params.usuarioId ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(uid)) throw ApiError.badRequest("Usuário inválido.");
  const lista = Array.isArray(req.body?.permissoes) ? [...new Set(req.body.permissoes.filter((p) => TODAS.includes(p)))] : [];
  const painel = await deps.supabase.from("painel_administrativo_usuarios").select("usuario_id").eq("usuario_id", uid).eq("ativo", true).maybeSingle();
  if (painel.error) throw ApiError.internal("Falha ao conferir o acesso ao Painel.");
  if (!painel.data && lista.length) throw ApiError.badRequest("A conta precisa ter acesso ativo ao Painel Administrativo.");
  const r = await deps.supabase.from("gc_permissoes").upsert({ usuario_id: uid, permissoes: lista, concedido_por: req.user.id, updated_at: new Date().toISOString() }, { onConflict: "usuario_id" }).select("usuario_id");
  if (r.error) throw ApiError.internal("Falha ao salvar as permissões.");
  await deps.auditar?.({ acao: "gestao_crescer.permissoes_alteradas", atorId: req.user.id, atorEmail: req.user.email, entidade: "gc_permissoes", entidadeId: uid, detalhes: { permissoes: lista }, ip: req.ip });
  ok(res, { usuarioId: uid, permissoes: lista });
}));
