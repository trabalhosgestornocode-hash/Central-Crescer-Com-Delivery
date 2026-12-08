import { asyncHandler } from "../../shared/asyncHandler.js";
import { identidadeOperacional } from "../../shared/identidade.js";
import { PERMISSOES } from "../../shared/permissoes.js";
import { ApiError } from "../../shared/ApiError.js";
import * as s from "./estoque.service.js";

// Empresa e unidade vêm SEMPRE do contexto autenticado (req.tenant), nunca do corpo ou da query.
const ctx = (req) => ({ organizacaoId: req.tenant.organizacaoId, unidadeId: req.tenant.unidadeId });
const tem = (req, p) => (req.acesso?.permissoes ?? []).includes(p);
const verValores = (req) => tem(req, PERMISSOES.CMV_VER);
const podeAprovar = (req) => tem(req, PERMISSOES.ESTOQUE_APROVAR);
/** Custo informado só por quem vê valores (cmv.ver): a tela esconde o campo, o servidor recusa — nunca descarta em silêncio. */
export function exigirPermissaoDeCusto(req) {
  const c = req.body?.custo_unitario;
  if (c != null && c !== "" && !verValores(req)) throw ApiError.forbidden("Informar custo exige a permissão de ver valores (CMV).");
}
const h = (fn, status = 200) => asyncHandler(async (req, res) => res.status(status).json({ data: await fn(req) }));

export const resumo = h((req) => s.resumo(ctx(req)));
export const ativar = h((req) => s.ativar({ ...ctx(req), locais: req.body?.locais, usuario: identidadeOperacional(req) }), 201);
export const criarLocal = h((req) => s.salvarLocal({ ...ctx(req), body: req.body }), 201);
export const editarLocal = h((req) => s.salvarLocal({ ...ctx(req), id: req.params.id, body: req.body }));
export const saldos = h((req) => s.saldos({ ...ctx(req), verValores: verValores(req) }));
export const movimentacoes = h((req) => s.movimentacoes({ ...ctx(req), query: req.query, verValores: verValores(req) }));
export const lancar = h((req) => (exigirPermissaoDeCusto(req), s.lancar({ ...ctx(req), body: req.body, podeAprovar: podeAprovar(req), usuario: identidadeOperacional(req) })), 201);
export const transferir = h((req) => s.transferir({ ...ctx(req), body: req.body, usuario: identidadeOperacional(req) }), 201);
export const estornar = h((req) => s.estornar({ ...ctx(req), id: req.params.id, body: req.body, usuario: identidadeOperacional(req) }), 201);
export const listarInventarios = h((req) => s.listarInventarios(ctx(req)));
export const criarInventario = h((req) => s.criarInventario({ ...ctx(req), body: req.body, usuario: identidadeOperacional(req) }), 201);
export const obterInventario = h((req) => s.obterInventario({ ...ctx(req), id: req.params.id, podeAprovar: podeAprovar(req), verValores: verValores(req) }));
export const contar = h((req) => (exigirPermissaoDeCusto(req), s.contar({ ...ctx(req), id: req.params.id, itemId: req.params.itemId, body: req.body, usuario: identidadeOperacional(req) })));
export const enviarRevisao = h((req) => s.enviarRevisao({ ...ctx(req), id: req.params.id, body: req.body }));
export const pedirRecontagem = h((req) => s.pedirRecontagem({ ...ctx(req), id: req.params.id, body: req.body }));
export const aprovar = h((req) => s.aprovar({ ...ctx(req), id: req.params.id, body: req.body, usuario: identidadeOperacional(req) }));
export const cancelarInventario = h((req) => s.cancelarInventario({ ...ctx(req), id: req.params.id, body: req.body }));
export const conciliar = h((req) => s.conciliar(ctx(req)));
export const cmvReal = h((req) => s.cmvReal({ ...ctx(req), query: req.query }));
export const fechar = h((req) => s.fechar({ ...ctx(req), body: req.body, usuario: identidadeOperacional(req) }), 201);
export const fechamentos = h((req) => s.fechamentos(ctx(req)));
export const fornecedores = h((req) => s.fornecedores(ctx(req)));
