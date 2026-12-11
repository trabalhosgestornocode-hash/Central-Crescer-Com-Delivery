import { Router } from "express";
import * as controller from "./produtos.controller.js";
import * as cmv from "./produtosCmv.controller.js";
import * as com from "./comercial.controller.js";
import { requirePermissao, requireAlgumaPermissao, requireModulo } from "../../middlewares/auth.js";
import { MODULOS } from "../../shared/modulos.js";
import { PERMISSOES } from "../../shared/permissoes.js";

export const produtosRouter = Router();

const editarProdutos = requirePermissao(PERMISSOES.PRODUTOS_EDITAR);
// Ficha OPERACIONAL: quem edita produtos OU quem recebeu a concessão explícita da cozinha (kitchen_editor).
const editarFichaOperacional = requireAlgumaPermissao(PERMISSOES.PRODUTOS_EDITAR, PERMISSOES.FICHA_OPERACIONAL_EDITAR);
// Homologar a ficha define o que a empresa chama de CMV oficial: só administrador (configuracoes.gerenciar).
const homologarFicha = requirePermissao(PERMISSOES.CONFIG_GERENCIAR);

produtosRouter.get("/", controller.listar);
produtosRouter.get("/historico/recentes", controller.historicoRecente); // antes de "/:id"
produtosRouter.get("/catalogo/pendencias", controller.pendenciasCatalogo);
produtosRouter.get("/catalogo/fichas", controller.fichasCatalogo); // lista do catálogo (antes de "/:id")
produtosRouter.post("/catalogo/homologar-lote", homologarFicha, controller.homologarLote); // pendências da carga importada (antes de "/:id")
// Produtos / CMV 2.0 (todas antes de "/:id"). Leitura: qualquer papel com o módulo. Escrita: mesmas autoridades de antes.
produtosRouter.use("/cmv", requireModulo(MODULOS.PRODUTOS_CMV_2)); // piloto: só empresa/unidade habilitada
// Lista de fichas de PRODUÇÃO (sem custo, preço ou margem): cozinha e gestão. O perfil cozinha só alcança esta e as
// rotas da ficha abaixo (lista de middlewares/perfilCozinha.js); as demais rotas desta área carregam custos.
produtosRouter.get("/cmv/producao", cmv.listarProducao);
produtosRouter.get("/cmv/saude", cmv.saude);
// Gestão comercial (179): disponibilidade, importação de preços de balcão, buffet por kg e revisão do cardápio.
produtosRouter.put("/cmv/disponibilidade", editarProdutos, com.disponibilidade);
produtosRouter.get("/cmv/precos/empresas", editarProdutos, com.destinos);
produtosRouter.post("/cmv/precos/previa", editarProdutos, com.previa);
produtosRouter.post("/cmv/precos/aplicar", editarProdutos, com.aplicar);
produtosRouter.get("/cmv/buffet", requirePermissao(PERMISSOES.CMV_VER), com.buffet);
produtosRouter.get("/cmv/revisao-comercial", requirePermissao(PERMISSOES.CMV_VER), com.revisao);
produtosRouter.post("/cmv/revisao-comercial/validar", editarProdutos, com.validar);
produtosRouter.get("/cmv/pendencias", cmv.pendencias);
produtosRouter.get("/cmv/mentoria", cmv.mentoria);
// Catálogo com custos, preços e margens: só quem vê CMV (cozinha e perfis sem cmv.ver não recebem valores).
produtosRouter.get("/cmv/catalogo", requirePermissao(PERMISSOES.CMV_VER), cmv.catalogo);
produtosRouter.get("/cmv/insumos", requirePermissao(PERMISSOES.CMV_VER), cmv.insumosGerencial);
produtosRouter.get("/cmv/fichas/:id/composicao", requirePermissao(PERMISSOES.CMV_VER), cmv.composicao);
// Editor: custos E edição de produtos; o impacto de insumo exige custos E edição de insumos.
const verCmv = requirePermissao(PERMISSOES.CMV_VER);
produtosRouter.get("/cmv/fichas/:id/editor", verCmv, editarProdutos, cmv.editor);
produtosRouter.post("/cmv/fichas/:id/previa", verCmv, editarProdutos, cmv.previaEdicao);
produtosRouter.put("/cmv/fichas/:id/composicao", verCmv, editarProdutos, cmv.salvarComposicao);
produtosRouter.post("/cmv/insumos/:insumoId/previa", verCmv, requirePermissao(PERMISSOES.INSUMOS_EDITAR), cmv.previaInsumo);
produtosRouter.put("/cmv/fichas/:id/rendimento", verCmv, editarProdutos, cmv.salvarRendimento);
produtosRouter.put("/cmv/fichas/:id/mao-de-obra", verCmv, editarProdutos, cmv.salvarMaoDeObra);
produtosRouter.get("/cmv/categorias", cmv.categorias);
produtosRouter.put("/cmv/fichas/:id/categoria", editarProdutos, cmv.salvarCategoria);
produtosRouter.post("/cmv/rendimentos/previa", cmv.previaRendimentos);
produtosRouter.post("/cmv/rendimentos/aplicar", homologarFicha, cmv.aplicarRendimentos);
produtosRouter.get("/cmv/custo-zero/:insumoId/previa", cmv.previaCustoZero);
produtosRouter.post("/cmv/custo-zero/:insumoId", homologarFicha, cmv.definirCustoZero);
produtosRouter.post("/cmv/aproveitamento/validar", cmv.validarAproveitamento);
produtosRouter.get("/cmv/rascunhos", cmv.listarRascunhos);
produtosRouter.get("/cmv/rascunhos/:rid", cmv.obterRascunho);
produtosRouter.post("/cmv/rascunhos", editarProdutos, cmv.salvarRascunho);
produtosRouter.put("/cmv/rascunhos/:rid", editarProdutos, cmv.salvarRascunho);
produtosRouter.delete("/cmv/rascunhos/:rid", editarProdutos, cmv.excluirRascunho);
// Quantidades suspeitas (182): leitura com custos; confirmar/corrigir é edição de receita.
produtosRouter.get("/cmv/quantidades", requirePermissao(PERMISSOES.CMV_VER), cmv.quantidades);
produtosRouter.post("/cmv/quantidades/previa", editarProdutos, cmv.previaQuantidades);
produtosRouter.post("/cmv/quantidades/corrigir", editarProdutos, cmv.corrigirQuantidades);
produtosRouter.post("/cmv/quantidades/lotes/:lote/desfazer", editarProdutos, cmv.desfazerQuantidades);
produtosRouter.post("/cmv/quantidades/:linha/decisao", editarProdutos, cmv.decidirQuantidade);
produtosRouter.get("/cmv/homologacao/previa", cmv.previaHomologacao);
produtosRouter.post("/cmv/homologacao/lote", homologarFicha, cmv.homologarSelecionadas);
produtosRouter.post("/cmv/fichas", editarProdutos, cmv.criarFicha);
// Versões homologadas (181): custos junto, por isso exigem cmv.ver. Recuperar uma versão é edição de receita.
produtosRouter.get("/cmv/fichas/:id/versoes", requirePermissao(PERMISSOES.CMV_VER), cmv.versoes);
produtosRouter.get("/cmv/fichas/:id/versoes/comparar", requirePermissao(PERMISSOES.CMV_VER), cmv.compararVersoes);
produtosRouter.post("/cmv/fichas/:id/versoes/:numero/restaurar", editarProdutos, cmv.restaurarVersao);
produtosRouter.get("/cmv/fichas/:id/recuperacao", cmv.recuperarFicha);
// Ficha operacional (2.1): leitura com o módulo; escrita com produtos.editar. Foto em base64 (limite de corpo em app.js).
produtosRouter.get("/cmv/fichas/:id/operacional", cmv.obterOperacional);
produtosRouter.put("/cmv/fichas/:id/operacional", editarFichaOperacional, cmv.salvarOperacional);
produtosRouter.post("/cmv/fichas/:id/fotos", editarFichaOperacional, cmv.enviarFoto);
produtosRouter.get("/cmv/fichas/:id/producao", cmv.producao);
produtosRouter.post("/cmv/fichas/:id/escalar", cmv.escalar);
produtosRouter.post("/cmv/fichas/:id/simular", cmv.simular);
produtosRouter.put("/cmv/fichas/:id/preco", editarProdutos, cmv.definirPreco);
produtosRouter.get("/:id", controller.obter);
produtosRouter.get("/:id/historico", controller.historico);
produtosRouter.put("/:id", editarProdutos, controller.atualizar);
produtosRouter.patch("/:id/homologacao", homologarFicha, controller.homologacao);
produtosRouter.post("/:id/pendencias-carga/conferir", homologarFicha, controller.conferirPendenciasCarga); // mesma autoridade de homologar
produtosRouter.delete("/:id", editarProdutos, controller.remover);

// Ficha técnica editável (escrita exige permissão de edição de produtos).
produtosRouter.post("/:id/ficha", editarProdutos, controller.adicionarComponente);
produtosRouter.patch("/:id/ficha/:fichaId", editarProdutos, controller.atualizarComponente);
produtosRouter.delete("/:id/ficha/:fichaId", editarProdutos, controller.removerComponente);
