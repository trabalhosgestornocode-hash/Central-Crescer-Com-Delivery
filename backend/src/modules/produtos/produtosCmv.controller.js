import { asyncHandler } from "../../shared/asyncHandler.js";
import { identidadeOperacional } from "../../shared/identidade.js";
import * as s from "./produtosCmv.service.js";
import * as op from "./fichaOperacional.service.js";
import * as qtd from "./quantidades.service.js";
import * as ed from "./edicao.service.js";
import { PERMISSOES } from "../../shared/permissoes.js";

// A organização vem SEMPRE do contexto autenticado (req.tenant), nunca do corpo ou da query.
const org = (req) => req.tenant.organizacaoId;
const h = (fn) => asyncHandler(async (req, res) => res.json({ data: await fn(req) }));

export const saude = h((req) => s.saude({ organizacaoId: org(req) }));
export const pendencias = h((req) => s.pendencias({ organizacaoId: org(req) }));
export const catalogo = h((req) => s.catalogo({ organizacaoId: org(req) }));
export const composicao = h((req) => s.composicao({ organizacaoId: org(req), produtoId: req.params.id }));
export const insumosGerencial = h((req) => s.insumosGerencial({ organizacaoId: org(req) }));
export const mentoria = h((req) => s.indicadoresMentoria({ organizacaoId: org(req) }));
export const previaRendimentos = h((req) => s.previaRendimentos({ organizacaoId: org(req), sobrescritas: req.body?.sobrescritas }));
export const aplicarRendimentos = h((req) => s.aplicarRendimentos({ organizacaoId: org(req), itens: req.body?.itens, usuario: identidadeOperacional(req) }));
export const previaCustoZero = h((req) => s.previaCustoZero({ organizacaoId: org(req), insumoId: req.params.insumoId }));
export const definirCustoZero = h((req) => s.definirCustoZero({ organizacaoId: org(req), insumoId: req.params.insumoId, declarar: req.body?.declarar !== false, motivo: req.body?.motivo, usuario: identidadeOperacional(req) }));
export const validarAproveitamento = h((req) => s.validarAproveitamento({ organizacaoId: org(req), insumoId: req.body?.insumo_id, entrada: req.body?.entrada }));
export const listarRascunhos = h((req) => s.listarRascunhos({ organizacaoId: org(req) }));
export const obterRascunho = h((req) => s.obterRascunho({ organizacaoId: org(req), id: req.params.rid }));
export const salvarRascunho = h((req) => s.salvarRascunho({ organizacaoId: org(req), id: req.params.rid, body: req.body, usuario: identidadeOperacional(req) }));
export const excluirRascunho = h((req) => s.excluirRascunho({ organizacaoId: org(req), id: req.params.rid }));
export const previaHomologacao = h((req) => s.previaHomologacao({ organizacaoId: org(req) }));
export const homologarSelecionadas = h((req) => s.homologarSelecionadas({ organizacaoId: org(req), ids: req.body?.ids, observacao: req.body?.observacao, usuario: identidadeOperacional(req) }));
export const versoes = h((req) => s.versoes({ organizacaoId: org(req), produtoId: req.params.id }));
export const compararVersoes = h((req) => s.compararVersoes({ organizacaoId: org(req), produtoId: req.params.id, de: req.query.de, para: req.query.para }));
export const restaurarVersao = h((req) => s.restaurarVersao({ organizacaoId: org(req), produtoId: req.params.id, numero: req.params.numero, usuario: identidadeOperacional(req) }));
export const recuperarFicha = h((req) => s.recuperarFicha({ organizacaoId: org(req), produtoId: req.params.id }));
// Edição interativa: leitura do editor, prévias sem gravação e salvamento em um único comando.
export const editor = h((req) => ed.editor({ organizacaoId: org(req), produtoId: req.params.id }));
export const previaEdicao = h((req) => ed.previa({ organizacaoId: org(req), produtoId: req.params.id, body: req.body }));
export const previaInsumo = h((req) => ed.previaInsumo({ organizacaoId: org(req), insumoId: req.params.insumoId, body: req.body }));
export const salvarComposicao = h((req) => ed.salvar({ organizacaoId: org(req), produtoId: req.params.id, body: req.body, usuario: identidadeOperacional(req) }));
export const salvarRendimento = h((req) => ed.salvarRendimento({ organizacaoId: org(req), produtoId: req.params.id, body: req.body, usuario: identidadeOperacional(req) }));
export const salvarMaoDeObra = h((req) => ed.salvarMaoDeObra({ organizacaoId: org(req), produtoId: req.params.id, body: req.body, usuario: identidadeOperacional(req) }));
export const categorias = h((req) => ed.categorias({ organizacaoId: org(req) }));
export const salvarCategoria = h((req) => ed.salvarCategoria({ organizacaoId: org(req), produtoId: req.params.id, body: req.body, usuario: identidadeOperacional(req) }));
export const simular = h((req) => s.simular({ organizacaoId: org(req), produtoId: req.params.id, canal: req.body?.canal, preco: req.body?.preco, metaCmv: req.body?.meta_cmv, margemContribuicaoAlvo: req.body?.margem_contribuicao_alvo }));
// Ficha OPERACIONAL (2.1). Custos só para quem tem cmv.ver; a visão de produção nunca tem custo.
const verCustos = (req) => (req.acesso?.permissoes ?? []).includes(PERMISSOES.CMV_VER);
export const obterOperacional = h((req) => op.obterOperacional({ organizacaoId: org(req), produtoId: req.params.id, verCustos: verCustos(req) }));
export const salvarOperacional = h((req) => op.salvarOperacional({ organizacaoId: org(req), produtoId: req.params.id, body: req.body, usuario: identidadeOperacional(req) }));
export const enviarFoto = h((req) => op.enviarFoto({ organizacaoId: org(req), produtoId: req.params.id, body: req.body, usuario: identidadeOperacional(req) }));
export const listarProducao = h((req) => op.listarProducao({ organizacaoId: org(req) }));
export const producao = h((req) => op.producao({ organizacaoId: org(req), produtoId: req.params.id }));
export const escalar = h((req) => op.escalar({ organizacaoId: org(req), produtoId: req.params.id, alvo: req.body }));
export const criarFicha = h((req) => s.criarFicha({ organizacaoId: org(req), body: req.body, usuario: identidadeOperacional(req) }));
export const definirPreco = h((req) => s.definirPrecoOficial({ organizacaoId: org(req), produtoId: req.params.id, body: req.body, usuario: identidadeOperacional(req) }));
export const quantidades = h((req) => qtd.listar({ organizacaoId: org(req) }));
export const previaQuantidades = h((req) => qtd.previa({ organizacaoId: org(req), itens: req.body?.itens }));
export const corrigirQuantidades = h((req) => qtd.corrigir({ organizacaoId: org(req), itens: req.body?.itens, justificativa: req.body?.justificativa, usuario: identidadeOperacional(req) }));
export const desfazerQuantidades = h((req) => qtd.reverter({ organizacaoId: org(req), loteId: req.params.lote, usuario: identidadeOperacional(req) }));
export const decidirQuantidade = h((req) => qtd.decidir({ organizacaoId: org(req), linhaId: req.params.linha, decisao: req.body?.decisao, justificativa: req.body?.justificativa, usuario: identidadeOperacional(req) }));
