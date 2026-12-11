import { asyncHandler } from "../../shared/asyncHandler.js";
import { identidadeOperacional } from "../../shared/identidade.js";
import * as s from "./comercial.service.js";

// Organização e acesso vêm SEMPRE da sessão autenticada; outras empresas só passam por autorizarDestinos().
const h = (fn) => asyncHandler(async (req, res) => res.json({ data: await fn(req) }));
const ctx = (req) => ({ organizacaoId: req.tenant.organizacaoId, acesso: req.acesso });

export const disponibilidade = h((req) => s.definirDisponibilidade({ ...ctx(req), ids: req.body?.ids, status: req.body?.status, usuario: identidadeOperacional(req) }));
export const destinos = h((req) => s.listarDestinos(ctx(req)));
export const previa = h((req) => s.previaImportacao({ ...ctx(req), body: req.body }));
export const aplicar = h((req) => s.aplicarImportacao({ ...ctx(req), body: req.body, usuario: identidadeOperacional(req) }));
export const buffet = h((req) => s.buffet(ctx(req)));
export const revisao = h((req) => s.revisaoComercial(ctx(req)));
export const validar = h((req) => s.validarCardapio({ ...ctx(req), usuario: identidadeOperacional(req) }));
