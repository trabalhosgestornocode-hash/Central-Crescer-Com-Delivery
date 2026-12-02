// Rotas do Site Institucional.
//   adminRouter   → montado em /api/v1/administrativo/site-institucional (já passou por requireAuth,
//                   requirePainelAdministrativo, MFA quando exigido e limite do Painel). Cada ação exige a permissão própria.
//   publicoRouter → montado em /api/publico/site: só o formulário interno (quando ativo) e métricas anônimas.
//   midiaRouter   → /site/midia/:id/:variante, só mídia pública.
import { Router } from "express";
import { createHmac, timingSafeEqual } from "node:crypto";
import { asyncHandler } from "../../shared/asyncHandler.js";
import { identidadeOperacional } from "../../shared/identidade.js";
import { limiteDeTaxa, ipCliente } from "../../shared/rateLimit.js";
import { ApiError } from "../../shared/ApiError.js";
import { exigir, permissoesDe, PERMISSOES, TODAS } from "./permissoes.js";
import { depsDe } from "./dependencias.js";
import * as conteudo from "./conteudo.js";
import * as casos from "./casos.js";
import * as midias from "./midias.js";
import * as inscricoes from "./inscricoes.js";
import * as configuracoes from "./configuracoes.js";
import { definicaoPublica } from "./formulario.js";
import { EVENTOS_DO_NAVEGADOR } from "./metricas.js";
import { BLOCOS, TIPOS } from "./esquemas.js";
import { STATUS } from "./inscricoes.js";

const ok = (res, data, status = 200) => res.status(status).json({ data });
const autor = (req) => { const i = identidadeOperacional(req); return { id: i.contaId, perfilId: i.perfilId, nome: i.nome, email: i.email }; };
const QUALQUER_CONTEUDO = ["site.conteudo.editar", "site.conteudo.revisar", "site.conteudo.publicar"];
const limiteEscrita = limiteDeTaxa({ escopo: "site_institucional_escrita", max: 120, janelaMs: 5 * 60_000 });
const hojeYm = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 7);

// ---------------------------------------------------------------------------
// Prévia assinada de rascunhos (abre em nova aba, sem Bearer): 15 min, só leitura, noindex.
// ---------------------------------------------------------------------------
export function emitirPrevia(segredo, usuarioId, agora = Date.now()) {
  const corpo = Buffer.from(JSON.stringify({ u: usuarioId, exp: agora + 15 * 60_000 })).toString("base64url");
  return `${corpo}.${createHmac("sha256", segredo).update(`previa:${corpo}`).digest("base64url")}`;
}
export function conferirPrevia(segredo, token, agora = Date.now()) {
  const [corpo, ass] = String(token ?? "").split(".");
  if (!corpo || !ass || !segredo) return false;
  const esperado = Buffer.from(createHmac("sha256", segredo).update(`previa:${corpo}`).digest("base64url"));
  const recebido = Buffer.from(ass);
  if (esperado.length !== recebido.length || !timingSafeEqual(esperado, recebido)) return false;
  try { return JSON.parse(Buffer.from(corpo, "base64url").toString("utf8")).exp > agora; } catch { return false; }
}

// ---------------------------------------------------------------------------
// ADMIN
// ---------------------------------------------------------------------------
export const adminRouter = Router();
const d = (fn) => asyncHandler(async (req, res) => fn(req, res, await depsDe(req)));

adminRouter.get("/eu", d(async (req, res, deps) => {
  const p = await permissoesDe(deps.supabase, req.user);
  ok(res, { permissoes: [...p], superadmin: !!req.user?.superadmin, modo: deps.modo, catalogo: PERMISSOES, blocos: BLOCOS, tipos: Object.fromEntries(Object.entries(TIPOS).map(([k, v]) => [k, v.rotulo])), status: STATUS });
}));

// Permissões: só SuperAdmin concede.
const soSuper = (req, _res, next) => (req.user?.superadmin ? next() : next(ApiError.forbidden("Só um SuperAdmin concede permissões do Site Institucional.")));
adminRouter.get("/permissoes", soSuper, d(async (_req, res, deps) => {
  const usuarios = (await deps.supabase.from("painel_administrativo_usuarios").select("usuario_id").eq("ativo", true)).data ?? [];
  const ids = usuarios.map((u) => u.usuario_id);
  const [perfis, perms] = ids.length ? await Promise.all([
    deps.supabase.from("perfis").select("id, nome, email").in("id", ids).then((r) => r.data ?? []),
    deps.supabase.from("site_permissoes").select("usuario_id, permissoes").in("usuario_id", ids).then((r) => r.data ?? []),
  ]) : [[], []];
  const pm = new Map(perms.map((p) => [p.usuario_id, p.permissoes]));
  ok(res, { usuarios: perfis.map((p) => ({ id: p.id, nome: p.nome, email: p.email, permissoes: pm.get(p.id) ?? [] })), catalogo: PERMISSOES });
}));
adminRouter.put("/permissoes/:usuarioId", soSuper, limiteEscrita, d(async (req, res, deps) => {
  const lista = Array.isArray(req.body?.permissoes) ? [...new Set(req.body.permissoes.filter((p) => TODAS.includes(p)))] : [];
  const uid = String(req.params.usuarioId);
  const painel = (await deps.supabase.from("painel_administrativo_usuarios").select("usuario_id").eq("usuario_id", uid).eq("ativo", true).maybeSingle()).data;
  if (!painel) throw ApiError.badRequest("A pessoa precisa ter acesso ao Painel Administrativo.");
  const r = await deps.supabase.from("site_permissoes").upsert({ usuario_id: uid, permissoes: lista, concedido_por: req.user.id, updated_at: new Date().toISOString() }, { onConflict: "usuario_id" }).select("usuario_id");
  if (r.error) throw ApiError.internal("Falha ao salvar as permissões.");
  await deps.auditar({ acao: "site.permissoes.alteradas", atorId: req.user.id, atorEmail: req.user.email, entidade: "site_permissoes", entidadeId: uid, detalhes: { permissoes: lista }, ip: req.ip });
  ok(res, { usuarioId: uid, permissoes: lista });
}));

// Conteúdo
adminRouter.get("/conteudos", exigir(...QUALQUER_CONTEUDO), d(async (req, res, deps) => ok(res, await conteudo.listar({ tipo: req.query.tipo || undefined }, deps))));
adminRouter.get("/conteudos/:id", exigir(...QUALQUER_CONTEUDO), d(async (req, res, deps) => ok(res, await conteudo.obter({ id: req.params.id }, deps))));
adminRouter.post("/conteudos", exigir("site.conteudo.editar"), limiteEscrita, d(async (req, res, deps) => {
  if (req.body?.demonstrativo === true && deps.modo !== "previa") throw ApiError.badRequest("Conteúdo de demonstração só existe no ambiente de homologação.");
  ok(res, await conteudo.criar({ corpo: { ...req.body, _indicadores: undefined }, autor: autor(req), req }, deps), 201);
}));
adminRouter.put("/conteudos/:id", exigir("site.conteudo.editar"), limiteEscrita, d(async (req, res, deps) => ok(res, await conteudo.editar({ id: req.params.id, corpo: { ...req.body, _indicadores: undefined }, autor: autor(req), req }, deps))));
adminRouter.post("/conteudos/:id/acoes/:acao", exigir(...QUALQUER_CONTEUDO), limiteEscrita, d(async (req, res, deps) =>
  ok(res, await conteudo.transicionar({ id: req.params.id, acao: req.params.acao, corpo: req.body, autor: autor(req), perms: req.sitePermissoes, req }, deps))));
adminRouter.post("/previa", exigir(...QUALQUER_CONTEUDO), d(async (req, res, deps) => {
  const t = emitirPrevia(deps.segredo, req.user.id);
  ok(res, { url: `/site/previa?t=${encodeURIComponent(t)}`, expiraEmMinutos: 15 });
}));

// Estudos de caso a partir do Núcleo Mentorados
adminRouter.get("/casos/participantes", exigir("site.conteudo.editar"), d(async (_req, res, deps) => {
  let lista = [], indisponivel = null;
  try { lista = (await deps.nucleo.listar({}, { supabase: deps.supabase })).mentorados ?? []; }
  catch (e) { indisponivel = /does not exist|schema cache|mentoria_/i.test(e?.message ?? "") ? "O Núcleo Mentorados não está instalado neste ambiente." : "Não foi possível ler o Núcleo Mentorados."; }
  const itens = lista.map((m) => ({ organizacaoId: m.organizacaoId, empresa: m.empresa, cidade: m.cidade, uf: m.uf, dataEntrada: m.dataEntrada, disponibilidade: m.disponibilidade, ultimoMesComDado: m.ultimoMesComDado, divergenciasPendentes: m.divergenciasPendentes }));
  if (deps.modo === "previa") itens.unshift({ organizacaoId: casos.ID_DEMONSTRACAO, empresa: "Mentorado de demonstração (dados sintéticos)", demonstrativo: true, disponibilidade: "completa" });
  ok(res, { itens, indisponivel });
}));
async function serieDe(organizacaoId, deps) {
  if (organizacaoId === casos.ID_DEMONSTRACAO) {
    if (deps.modo !== "previa") throw ApiError.badRequest("Dados de demonstração só existem no ambiente de homologação.");
    return { ...casos.serieSintetica(hojeYm()), empresa: { nome: "Mentorado de demonstração" }, demonstrativo: true };
  }
  return casos.serieDoParticipante({ organizacaoId }, deps);
}
adminRouter.post("/casos/analise", exigir("site.conteudo.editar"), d(async (req, res, deps) => {
  const s = await serieDe(String(req.body?.organizacaoId ?? ""), deps);
  const meses = s.serie.map((m) => m.mes);
  const antes = req.body?.antes ?? s.sugestao?.antes, depois = req.body?.depois ?? s.sugestao?.depois;
  const analise = antes && depois ? casos.analisar({ serie: s.serie, divergencias: s.divergencias, mudancas: s.mudancas, antes, depois, hojeYm: hojeYm() }) : null;
  ok(res, { empresa: s.empresa?.nome ?? null, demonstrativo: !!s.demonstrativo, mesesDisponiveis: meses, sugestao: s.sugestao ?? null, analise });
}));
adminRouter.post("/casos/:id/indicadores", exigir("site.conteudo.editar"), limiteEscrita, d(async (req, res, deps) => {
  const atual = await conteudo.obter({ id: req.params.id }, deps);
  if (atual.tipo !== "caso") throw ApiError.badRequest("Este conteúdo não é um estudo de caso.");
  const orgId = String(req.body?.organizacaoId ?? "");
  const s = await serieDe(orgId, deps);
  if (s.demonstrativo && !atual.demonstrativo) throw ApiError.badRequest("Use dados de demonstração só em estudos marcados como demonstração.");
  const analise = casos.analisar({ serie: s.serie, divergencias: s.divergencias, mudancas: s.mudancas, antes: req.body?.antes, depois: req.body?.depois, hojeYm: hojeYm() });
  const retrato = casos.retrato(analise, req.body?.indicadores, { organizacaoId: s.demonstrativo ? null : orgId, demonstrativo: !!s.demonstrativo });
  ok(res, await conteudo.editar({ id: atual.id, corpo: { dados: atual.dados, versao: req.body?.versao ?? atual.versao, _indicadores: retrato }, autor: autor(req), req }, deps));
}));

// Mídias
adminRouter.get("/midias", exigir("site.midias.gerir", ...QUALQUER_CONTEUDO), d(async (req, res, deps) => ok(res, await midias.listar({ finalidade: req.query.finalidade || undefined, incluirArquivadas: req.query.arquivadas === "1" }, deps))));
adminRouter.post("/midias", exigir("site.midias.gerir"), limiteEscrita, d(async (req, res, deps) => {
  if (req.body?.demonstrativa === true && deps.modo !== "previa") throw ApiError.badRequest("Mídia de demonstração só no ambiente de homologação.");
  ok(res, await midias.enviarImagem({ corpo: req.body, autor: autor(req), req }, deps), 201);
}));
adminRouter.post("/midias/video", exigir("site.midias.gerir"), limiteEscrita, d(async (req, res, deps) => ok(res, await midias.registrarVideo({ corpo: req.body, autor: autor(req), req }, deps), 201)));
adminRouter.put("/midias/:id", exigir("site.midias.gerir"), limiteEscrita, d(async (req, res, deps) => ok(res, await midias.alterar({ id: req.params.id, corpo: req.body, autor: autor(req), req }, deps))));
adminRouter.get("/midias/:id/arquivo", exigir("site.midias.gerir", ...QUALQUER_CONTEUDO), d(async (req, res, deps) => {
  const a = await midias.arquivoPainel({ id: req.params.id, variante: req.query.variante === "miniatura" ? "miniatura" : "original" }, deps);
  res.setHeader("Cache-Control", "private, no-store");
  res.type(a.mime).send(a.buffer);
}));

// Inscrições e central comercial
const filtrosDe = (q) => ({ status: q.status, uf: q.uf, cidade: q.cidade, faixa: q.faixa, unidades: q.unidades, canal: q.canal, desafio: q.desafio, prioridade: q.prioridade, origem: q.origem, responsavel: q.responsavel, de: q.de, ate: q.ate, busca: q.busca, ordem: q.ordem });
adminRouter.get("/inscricoes", exigir("site.inscricoes.ver", "site.inscricoes.gerir"), d(async (req, res, deps) => ok(res, await inscricoes.listar({ filtros: filtrosDe(req.query), pagina: req.query.pagina, porPagina: req.query.porPagina }, deps))));
adminRouter.get("/inscricoes/kanban", exigir("site.inscricoes.ver", "site.inscricoes.gerir"), d(async (req, res, deps) => ok(res, await inscricoes.kanban({ filtros: filtrosDe(req.query) }, deps))));
adminRouter.get("/inscricoes/exportar", exigir("site.inscricoes.exportar"), d(async (req, res, deps) => {
  const r = await inscricoes.exportar({ filtros: filtrosDe(req.query), autor: autor(req), req }, deps);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Disposition", `attachment; filename="${r.nome}"`);
  res.type("text/csv; charset=utf-8").send(r.conteudo);
}));
adminRouter.get("/inscricoes/responsaveis", exigir("site.inscricoes.gerir"), d(async (_req, res, deps) => {
  const ids = ((await deps.supabase.from("painel_administrativo_usuarios").select("usuario_id").eq("ativo", true)).data ?? []).map((u) => u.usuario_id);
  const perfis = ids.length ? (await deps.supabase.from("perfis").select("id, nome").in("id", ids)).data ?? [] : [];
  ok(res, perfis.map((p) => ({ id: p.id, nome: p.nome })));
}));
adminRouter.post("/inscricoes/retencao", exigir("site.inscricoes.gerir"), limiteEscrita, d(async (req, res, deps) => ok(res, await inscricoes.aplicarRetencao({ autor: autor(req), req }, deps))));
adminRouter.get("/inscricoes/:id", exigir("site.inscricoes.ver", "site.inscricoes.gerir"), d(async (req, res, deps) => ok(res, await inscricoes.obter({ id: req.params.id }, deps))));
adminRouter.put("/inscricoes/:id", exigir("site.inscricoes.gerir"), limiteEscrita, d(async (req, res, deps) => ok(res, await inscricoes.atualizar({ id: req.params.id, corpo: req.body, autor: autor(req), req }, deps))));
adminRouter.post("/inscricoes/:id/registros", exigir("site.inscricoes.gerir"), limiteEscrita, d(async (req, res, deps) => ok(res, await inscricoes.registrar({ id: req.params.id, corpo: req.body, autor: autor(req) }, deps), 201)));
adminRouter.post("/inscricoes/:id/anonimizar", exigir("site.inscricoes.gerir"), limiteEscrita, d(async (req, res, deps) => ok(res, await inscricoes.anonimizar({ id: req.params.id, corpo: req.body, autor: autor(req), req }, deps))));

// Visão geral, analytics e configurações
adminRouter.get("/visao-geral", exigir("site.indicadores.ver"), d(async (req, res, deps) => ok(res, await inscricoes.visaoGeral({ de: req.query.de, ate: req.query.ate }, deps))));
adminRouter.get("/analytics", exigir("site.indicadores.ver"), d(async (req, res, deps) => ok(res, { totais: await deps.metricas.totais({ de: req.query.de, ate: req.query.ate }), serie: await deps.metricas.serie({ de: req.query.de, ate: req.query.ate }) })));
adminRouter.get("/configuracoes", exigir("site.comercial.configurar", ...QUALQUER_CONTEUDO), d(async (_req, res, deps) => ok(res, await configuracoes.ler(deps))));
adminRouter.put("/configuracoes/:chave", exigir("site.comercial.configurar"), limiteEscrita, d(async (req, res, deps) => {
  if (req.params.chave === "formulario" && req.body?.destino === "interno" && deps.modo !== "previa" && process.env.SITE_FORMULARIO_INTERNO_AUTORIZADO !== "1") {
    throw new ApiError(409, "O formulário interno ainda não foi autorizado para produção.", { codigo: "FORMULARIO_INTERNO_NAO_AUTORIZADO" });
  }
  ok(res, await configuracoes.salvar({ chave: req.params.chave, corpo: req.body, autor: autor(req), req }, deps));
}));

// ---------------------------------------------------------------------------
// PÚBLICO
// ---------------------------------------------------------------------------
export const publicoRouter = Router();
const limiteInscricao = limiteDeTaxa({ escopo: "site:inscricao", max: Number(process.env.RATE_LIMIT_SITE_INSCRICAO_MAX ?? 6), janelaMs: 30 * 60_000, chave: (req) => `ip:${ipCliente(req) ?? "?"}` });
const limiteEventos = limiteDeTaxa({ escopo: "site:eventos", max: 240, janelaMs: 10 * 60_000, chave: (req) => `ip:${ipCliente(req) ?? "?"}` });
const limiteFormulario = limiteDeTaxa({ escopo: "site:formulario", max: 60, janelaMs: 10 * 60_000, chave: (req) => `ip:${ipCliente(req) ?? "?"}` });
publicoRouter.use((_req, res, next) => { res.setHeader("Cache-Control", "no-store"); res.setHeader("X-Robots-Tag", "noindex, nofollow"); next(); });

async function formularioInternoAtivo(deps) {
  if (deps.modo === "previa") return true;
  const cfg = await configuracoes.ler(deps);
  return cfg.formulario.destino === "interno";
}
publicoRouter.get("/formulario", limiteFormulario, d(async (_req, res, deps) => {
  if (!(await formularioInternoAtivo(deps))) throw ApiError.notFound("Formulário indisponível.");
  ok(res, { ...definicaoPublica(), abertura: inscricoes.emitirAbertura(deps.segredo), avisoVersao: inscricoes.AVISO_PRIVACIDADE_VERSAO, demonstracao: deps.modo === "previa" });
}));
publicoRouter.post("/inscricoes", limiteInscricao, d(async (req, res, deps) => {
  if (!(await formularioInternoAtivo(deps))) throw ApiError.notFound("Formulário indisponível.");
  const cfg = await configuracoes.ler(deps);
  ok(res, await inscricoes.receber({ corpo: req.body, ip: ipCliente(req) }, { ...deps, retencaoMeses: cfg.retencao.mesesInscricao }), 201);
}));
publicoRouter.post("/eventos", limiteEventos, d(async (req, res, deps) => {
  const ev = String(req.body?.evento ?? "");
  if (EVENTOS_DO_NAVEGADOR.includes(ev)) await deps.metricas.registrar(ev, req.body?.origem);
  res.status(204).end();
}));

export const midiaRouter = Router();
midiaRouter.get("/site/midia/:id/:variante", d(async (req, res, deps) => {
  const a = await midias.arquivoPublico({ id: req.params.id, variante: req.params.variante === "miniatura" ? "miniatura" : "original" }, deps).catch(() => null);
  if (!a) { res.status(404).type("text/plain").send("Não encontrado."); return; }
  if (req.headers["if-none-match"] === `"${a.sha}"`) { res.status(304).end(); return; }
  // Revalida a cada acesso (304 barato pelo ETag): retirar a mídia do ar vale na hora, sem cópia pública em cache.
  res.setHeader("Cache-Control", "public, no-cache");
  res.setHeader("ETag", `"${a.sha}"`);
  res.type(a.mime).send(a.buffer);
}));
