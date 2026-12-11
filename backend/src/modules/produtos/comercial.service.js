// Produtos / CMV — gestão comercial do cardápio: disponibilidade, importação de preços de balcão, buffet por kg e
// validação do cardápio. Escritas só por funções transacionais (migration 179). Tudo escopado por organização.

import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { supabase } from "../../config/supabase.js";
import { ApiError } from "../../shared/ApiError.js";
import * as v from "../../shared/validar.js";
import { PERMISSOES } from "../../shared/permissoes.js";
import { MODULOS } from "../../shared/modulos.js";
import { acessoDoPerfilParaMova } from "../sessao/sessao.service.js";
import { carregarGrafo, lerTudo, custoTotalProduto } from "./custo.js";
import { diagnosticarOrganizacao, dimensoesDaFicha } from "./diagnostico.js";
import { custoPorKg } from "./buffet.js";
import { disponibilidadeDe } from "./disponibilidade.js";
import * as planilha from "./precosPlanilha.js";

const TAMANHO_MAXIMO = 3 * 1024 * 1024;
const semMigration = (e) => /does not exist|schema cache|could not find/i.test(e?.message ?? "");
const indisponivel = () => ApiError.badRequest("Recurso ainda não disponível neste ambiente (migration 179 não aplicada).");

function erroDaFuncao(error) {
  const m = error?.message ?? "";
  if (semMigration(error)) return indisponivel();
  if (m.includes("PRECO_MUDOU")) return new ApiError(409, "Um preço mudou depois da prévia. Gere a prévia de novo antes de aplicar.");
  if (/PRODUTO_INVALIDO|PRODUTO_FORA/.test(m)) return ApiError.badRequest("A seleção tem um item que não é produto final desta empresa.");
  return ApiError.badRequest(m);
}

// ------------------------------------------------------------------ disponibilidade
export async function definirDisponibilidade({ organizacaoId, ids, status, usuario }) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 500) throw ApiError.badRequest("Selecione de 1 a 500 produtos.");
  if (!["ativo", "pausado", "inativo"].includes(status)) throw ApiError.badRequest("Situação inválida.");
  const lista = [...new Set(ids.map((i) => v.uuid(i, "Produto")))];
  const { data, error } = await supabase.rpc("fn_definir_disponibilidade", {
    p_org: organizacaoId, p_ids: lista, p_status: status, p_usuario_nome: usuario?.nome ?? null, p_usuario_email: usuario?.email ?? null,
  });
  if (error) throw erroDaFuncao(error);
  return data;
}

// ------------------------------------------------------------------ empresas de destino
/**
 * Empresas em que este usuário pode aplicar preços: a atual e as informadas em que o MESMO perfil tem produtos.editar
 * e o módulo ligado. Calculado no servidor; nunca se confia na organização enviada pelo cliente.
 */
export async function autorizarDestinos({ pedidos, organizacaoId, acesso }, deps = {}) {
  const acessoDe = deps.acessoDe ?? acessoDoPerfilParaMova;
  const ids = [...new Set((pedidos?.length ? pedidos : [organizacaoId]).map((i) => v.uuid(i, "Empresa")))];
  if (ids.length > 4) throw ApiError.badRequest("Selecione no máximo 4 empresas por importação.");
  for (const id of ids) {
    if (id === organizacaoId) continue; // a atual já passou pelo contexto e pela permissão da rota
    const a = acesso?.perfilId && !acesso.impersonando ? await acessoDe({ perfilId: acesso.perfilId, organizacaoId: id }) : null;
    if (!a || !a.permissoes.includes(PERMISSOES.PRODUTOS_EDITAR) || !a.modulos.includes(MODULOS.PRODUTOS_CMV_2)) {
      throw ApiError.forbidden("Você não tem permissão para alterar preços em uma das empresas selecionadas.");
    }
  }
  return ids;
}

export async function listarDestinos({ organizacaoId, acesso }, deps = {}) {
  const atual = { id: organizacaoId, nome: acesso?.empresa?.nome ?? "Empresa atual", atual: true };
  if (!acesso?.perfilId || acesso.impersonando) return { empresas: [atual] };
  const { data } = await supabase.from("usuarios_organizacoes").select("organizacao_id, organizacoes(id, nome)").eq("perfil_id", acesso.perfilId).eq("ativo", true);
  const outras = [];
  for (const o of new Map((data ?? []).filter((x) => x.organizacoes && x.organizacao_id !== organizacaoId).map((x) => [x.organizacao_id, x.organizacoes])).values()) {
    const a = await (deps.acessoDe ?? acessoDoPerfilParaMova)({ perfilId: acesso.perfilId, organizacaoId: o.id });
    if (a?.permissoes.includes(PERMISSOES.PRODUTOS_EDITAR) && a.modulos.includes(MODULOS.PRODUTOS_CMV_2)) outras.push({ id: o.id, nome: o.nome, atual: false });
  }
  return { empresas: [atual, ...outras.sort((x, y) => x.nome.localeCompare(y.nome, "pt-BR"))] };
}

// ------------------------------------------------------------------ catálogo comercial de uma empresa
async function produtosComerciais(organizacaoId) {
  const r = await lerTudo((de, ate) => supabase.from("produtos").select("*").eq("organizacao_id", organizacaoId).order("id").range(de, ate));
  if (r.error) throw ApiError.internal(r.error.message);
  const finais = r.data.filter((p) => p.vendavel !== false && p.tipo !== "submontagem");
  const precos = new Map();
  for (let i = 0; i < finais.length; i += 150) {
    const bloco = finais.slice(i, i + 150).map((p) => p.id);
    const pr = await lerTudo((de, ate) => supabase.from("produto_precos").select("id, produto_id, canal, tabela, preco, atualizado_em").in("produto_id", bloco).order("id").range(de, ate));
    if (pr.error) throw ApiError.internal(pr.error.message);
    for (const l of pr.data) {
      if (l.canal !== "balcao" || l.tabela != null) continue;
      const a = precos.get(l.produto_id);
      if (!a || String(l.atualizado_em) > String(a.atualizado_em)) precos.set(l.produto_id, l);
    }
  }
  return finais.map((p) => ({ id: p.id, nome: p.nome, tamanho: p.tamanho ?? null, homologacao: p.homologacao ?? "nao_aplicavel",
    disponibilidade: disponibilidadeDe(p), preco_balcao: precos.has(p.id) ? Number(precos.get(p.id).preco) : null }));
}

async function lerPeso(organizacaoId) {
  const { data, error } = await supabase.from("precos_peso").select("codigo, rotulo, preco_kg, ordem, updated_at").eq("organizacao_id", organizacaoId).eq("canal", "balcao").order("ordem");
  if (error) { if (semMigration(error)) return []; throw ApiError.internal(error.message); }
  return (data ?? []).map((x) => ({ ...x, preco_kg: Number(x.preco_kg) }));
}

async function lerVinculos(organizacaoId) {
  const r = await lerTudo((de, ate) => supabase.from("preco_planilha_vinculos").select("chave_linha, produto_id").eq("organizacao_id", organizacaoId).order("chave_linha").range(de, ate));
  if (r.error) { if (semMigration(r.error)) return new Map(); throw ApiError.internal(r.error.message); }
  return new Map(r.data.map((x) => [x.chave_linha, x.produto_id]));
}

// ------------------------------------------------------------------ importação
export function abrirPlanilha(base64) {
  if (typeof base64 !== "string" || !base64) throw ApiError.badRequest("Envie a planilha (.xlsx).");
  const buf = Buffer.from(base64, "base64");
  if (buf.length > TAMANHO_MAXIMO) throw ApiError.badRequest("Planilha grande demais (máximo 3 MB).");
  if (buf.subarray(0, 2).toString() !== "PK") throw ApiError.badRequest("O arquivo não é uma planilha .xlsx.");
  const XLSX = createRequire(import.meta.url)("xlsx");
  const wb = XLSX.read(buf, { type: "buffer", cellFormula: false, cellHTML: false });
  return { hash: createHash("sha256").update(buf).digest("hex"), abas: wb.SheetNames,
    matriz: (aba) => (wb.Sheets[aba] ? XLSX.utils.sheet_to_json(wb.Sheets[aba], { header: 1, raw: true, defval: "" }) : null) };
}

function lerAba(doc, aba) {
  const matriz = doc.matriz(aba);
  if (!matriz) throw ApiError.badRequest("Aba não encontrada na planilha.");
  const colunas = planilha.identificarColunas(matriz);
  if (!colunas) throw ApiError.badRequest("Não encontrei as colunas de produto e de preço de BALCÃO nesta aba.");
  return { colunas, linhas: planilha.lerLinhas(matriz, colunas), peso: planilha.lerTabelaPeso(matriz), cabecalho: matriz[colunas.linhaCabecalho] };
}

export async function previaImportacao({ organizacaoId, acesso, body }) {
  const doc = abrirPlanilha(body?.arquivo_base64);
  if (!body?.aba) return { abas: doc.abas };
  const { colunas, linhas, peso, cabecalho } = lerAba(doc, String(body.aba));
  const destinos = await autorizarDestinos({ pedidos: body.empresas, organizacaoId, acesso });
  const empresas = [];
  for (const id of destinos) {
    const [produtos, vinculos, pesoAtual, nome] = await Promise.all([
      produtosComerciais(id), lerVinculos(id), lerPeso(id),
      supabase.from("organizacoes").select("nome").eq("id", id).maybeSingle().then((r) => r.data?.nome ?? "Empresa"),
    ]);
    const itens = planilha.relacionar(linhas, produtos, { vinculos });
    empresas.push({
      id, nome, itens, resumo: planilha.resumoRelacao(itens, produtos), duplicidades: planilha.duplicidades(produtos),
      peso: peso.map((f) => { const a = pesoAtual.find((x) => x.codigo === f.codigo); return { ...f, preco_atual: a?.preco_kg ?? null, marcado: a?.preco_kg !== f.preco_kg }; }),
      produtos: produtos.map(({ id: pid, nome: n, preco_balcao, disponibilidade }) => ({ id: pid, nome: n, preco_balcao, disponibilidade }))
        .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
    });
  }
  return { abas: doc.abas, aba: body.aba, canal: "balcao", coluna_preco: String(cabecalho[colunas.preco]), coluna_nome: String(cabecalho[colunas.nome]), empresas };
}

/**
 * Monta o lote a partir da PLANILHA reenviada (o preço nunca vem do navegador) e das escolhas do usuário.
 * Puro: testável sem banco.
 */
export function montarLote({ linhas, peso, selecao }) {
  const porLinha = new Map(linhas.map((l) => [l.linha, l]));
  const vistos = new Set();
  const itens = (selecao.itens ?? []).map((s) => {
    const l = porLinha.get(Number(s.linha));
    if (!l || l.valor !== "positivo" || l.tipo === "base_combo") throw ApiError.badRequest(`Linha ${s.linha} da planilha não tem preço de balcão utilizável.`);
    const produtoId = v.uuid(s.produto_id, "Produto");
    if (vistos.has(produtoId)) throw ApiError.badRequest(`Mais de uma linha para o mesmo produto (linha ${s.linha}).`);
    vistos.add(produtoId);
    return { produto_id: produtoId, preco: l.preco, preco_esperado: s.preco_esperado ?? null, chave_linha: l.chave };
  });
  const faixas = (selecao.peso ?? []).map((s) => {
    const f = peso.find((x) => x.codigo === s.codigo);
    if (!f) throw ApiError.badRequest("Faixa de buffet não encontrada na planilha.");
    return { codigo: f.codigo, rotulo: f.rotulo, preco_kg: f.preco_kg, ordem: f.ordem, preco_esperado: s.preco_esperado ?? null };
  });
  return { itens, peso: faixas };
}

export async function aplicarImportacao({ organizacaoId, acesso, body, usuario }) {
  const doc = abrirPlanilha(body?.arquivo_base64);
  const { linhas, peso } = lerAba(doc, String(body?.aba ?? ""));
  const selecoes = Array.isArray(body?.empresas) ? body.empresas : [];
  if (!selecoes.length) throw ApiError.badRequest("Nada selecionado para aplicar.");
  const destinos = await autorizarDestinos({ pedidos: selecoes.map((s) => s.id), organizacaoId, acesso });
  const lotes = destinos.map((id) => ({ organizacao_id: id, ...montarLote({ linhas, peso, selecao: selecoes.find((s) => s.id === id) ?? {} }) }))
    .filter((l) => l.itens.length || l.peso.length);
  if (!lotes.length) throw ApiError.badRequest("Nada selecionado para aplicar.");
  const chave = createHash("sha256").update(JSON.stringify([doc.hash, body.aba, lotes])).digest("hex");
  const { data, error } = await supabase.rpc("fn_importar_precos", {
    p_lotes: lotes, p_canal: "balcao", p_chave: chave, p_arquivo: String(body.nome_arquivo ?? "planilha.xlsx").slice(0, 120),
    p_usuario_nome: usuario?.nome ?? usuario?.email ?? null,
  });
  if (error) throw erroDaFuncao(error);
  return { ...data, empresas: lotes.length };
}

// ------------------------------------------------------------------ buffet e revisão comercial
export async function buffet({ organizacaoId }) {
  const faixas = await lerPeso(organizacaoId);
  if (!faixas.length) return { faixas, itens: [] };
  const grafo = await carregarGrafo(organizacaoId);
  const diag = diagnosticarOrganizacao(grafo);
  const itens = diag.produtos.map((d) => {
    const unidade = grafo.unidadeRendimentoById.get(d.id) ?? null;
    const custo = dimensoesDaFicha(d, { temPreco: false, temCondicoesCanal: false }).custo_confiavel ? custoTotalProduto(d.id, grafo) : null;
    return { id: d.id, nome: d.nome, tipo: d.tipo, custo_kg: custoPorKg(custo, unidade) };
  }).filter((i) => i.custo_kg != null).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  return { faixas, itens };
}

export function montarRevisao(produtos) {
  const por = (s) => produtos.filter((p) => p.disponibilidade === s);
  const ativos = por("ativo");
  const enxuto = (l) => l.map((p) => ({ id: p.id, nome: p.nome }));
  const duplicados = planilha.duplicidades(produtos);
  const repetidos = new Set(duplicados.flatMap((d) => d.ids));
  return {
    contagens: {
      ativos: ativos.length, pausados: por("pausado").length, inativos: por("inativo").length,
      ativos_com_preco: ativos.filter((p) => p.preco_balcao > 0).length, ativos_sem_preco: ativos.filter((p) => !(p.preco_balcao > 0)).length,
      homologados: produtos.filter((p) => p.homologacao === "homologada").length, duplicidades: duplicados.length,
    },
    ativos_sem_preco: enxuto(ativos.filter((p) => !(p.preco_balcao > 0))),
    duplicados: enxuto(produtos.filter((p) => repetidos.has(p.id))),
  };
}

export async function revisaoComercial({ organizacaoId }) {
  const revisao = montarRevisao(await produtosComerciais(organizacaoId));
  const { data, error } = await supabase.from("cardapio_validacoes").select("resumo, validado_por, created_at").eq("organizacao_id", organizacaoId).order("created_at", { ascending: false }).limit(1);
  if (error && !semMigration(error)) throw ApiError.internal(error.message);
  return { ...revisao, ultima_validacao: data?.[0] ?? null };
}

export async function validarCardapio({ organizacaoId, usuario }) {
  const { contagens } = montarRevisao(await produtosComerciais(organizacaoId));
  const { error } = await supabase.from("cardapio_validacoes").insert({ organizacao_id: organizacaoId, resumo: contagens, validado_por: usuario?.nome ?? usuario?.email ?? null });
  if (error) throw semMigration(error) ? indisponivel() : ApiError.internal(error.message);
  return { contagens };
}
