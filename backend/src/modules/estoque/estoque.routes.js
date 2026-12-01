// Estoque 2.0 (piloto). Montado em routes.js atrás de requireModulo(inventory_v2): sem o módulo, 403 em tudo.
// Cada rota exige a sua permissão. Valores em R$ só com cmv.ver (o serviço remove quando falta).
// NÃO existe rota de baixa por vendas: nesta entrega nenhuma venda movimenta estoque.
import { Router } from "express";
import { requirePermissao } from "../../middlewares/auth.js";
import { PERMISSOES as P } from "../../shared/permissoes.js";
import * as c from "./estoque.controller.js";

export const estoqueRouter = Router();
const ver = requirePermissao(P.ESTOQUE_VER);
const movimentar = requirePermissao(P.ESTOQUE_MOVIMENTAR);
const inventariar = requirePermissao(P.ESTOQUE_INVENTARIAR);
const aprovar = requirePermissao(P.ESTOQUE_APROVAR);
const configurar = requirePermissao(P.ESTOQUE_CONFIGURAR);
const valores = requirePermissao(P.CMV_VER);

estoqueRouter.get("/resumo", ver, c.resumo);
estoqueRouter.post("/ativar", configurar, c.ativar);
estoqueRouter.post("/locais", configurar, c.criarLocal);
estoqueRouter.patch("/locais/:id", configurar, c.editarLocal);
estoqueRouter.get("/saldos", ver, c.saldos);
estoqueRouter.get("/movimentacoes", ver, c.movimentacoes);
estoqueRouter.post("/movimentacoes", movimentar, c.lancar);
estoqueRouter.post("/movimentacoes/:id/estorno", aprovar, c.estornar);
estoqueRouter.post("/transferencias", movimentar, c.transferir);
estoqueRouter.get("/fornecedores", movimentar, c.fornecedores);
estoqueRouter.get("/inventarios", ver, c.listarInventarios);
estoqueRouter.post("/inventarios", aprovar, c.criarInventario);
estoqueRouter.get("/inventarios/:id", inventariar, c.obterInventario);
estoqueRouter.post("/inventarios/:id/itens/:itemId/contagem", inventariar, c.contar);
estoqueRouter.post("/inventarios/:id/revisao", inventariar, c.enviarRevisao);
estoqueRouter.post("/inventarios/:id/recontagem", aprovar, c.pedirRecontagem);
estoqueRouter.post("/inventarios/:id/aprovar", aprovar, c.aprovar);
estoqueRouter.post("/inventarios/:id/cancelar", aprovar, c.cancelarInventario);
estoqueRouter.get("/conciliacao", aprovar, c.conciliar);
estoqueRouter.get("/cmv-real", ver, valores, c.cmvReal);
estoqueRouter.get("/fechamentos", ver, valores, c.fechamentos);
estoqueRouter.post("/fechamentos", aprovar, valores, c.fechar);
