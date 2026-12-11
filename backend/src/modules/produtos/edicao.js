// Edição interativa da composição e simulações. As contas são do motor oficial (custo.js); aqui só se monta a
// receita proposta e se compara com a atual. As funções puras não leem nem gravam nada.
import { createHash, randomUUID } from "node:crypto";
import { ApiError } from "../../shared/ApiError.js";
import * as v from "../../shared/validar.js";
import { converterQuantidade, validarComponenteFicha, custoUnitario, validarCompraInsumo, cmvPct, margem } from "../insumos/insumos.calc.js";
import { calcularAproveitamento } from "./aproveitamento.js";
import { custoTotalProduto, custoDesconhecido, custoMaoDeObraUnitario, dependeDe, produtosAfetadosPorProduto, produtosAfetadosPorInsumo } from "./custo.js";

const ativa = (f) => f.ativo !== false;
const linhasDe = (grafo, id) => grafo.fichaByProd.get(id) ?? [];

/** Marca da receita lida pela tela: se mudar antes de salvar, outra pessoa editou. */
export function marcaDaReceita(produtoId, grafo) {
  const p = grafo.produtos.find((x) => x.id === produtoId);
  const texto = linhasDe(grafo, produtoId)
    .map((f) => [f.id, f.insumo_id ?? "", f.subproduto_id ?? "", Number(f.quantidade), ativa(f)].join("|")).sort().join(";");
  return createHash("sha1").update(`${p?.rendimento ?? ""}#${texto}`).digest("hex");
}

function componente(grafo, produtoId, alvo) {
  if (alvo.insumo_id) {
    const ins = grafo.insumoById.get(alvo.insumo_id);
    if (!ins) throw ApiError.badRequest("Insumo não encontrado nesta empresa.");
    if (ins.ativo === false) throw ApiError.badRequest(`"${ins.nome}" está inativo e não pode entrar na ficha.`);
    return { nome: ins.nome, unidadeBase: ins.unidade_medida, insumo_id: ins.id, subproduto_id: null };
  }
  const sub = grafo.produtos.find((x) => x.id === alvo.subproduto_id);
  if (!sub || sub.ativo === false) throw ApiError.badRequest("Preparação não encontrada nesta empresa.");
  if (sub.id === produtoId || dependeDe(sub.id, produtoId, grafo)) throw ApiError.badRequest(`"${sub.nome}" já usa este produto. Incluí-la criaria um ciclo.`);
  return { nome: sub.nome, unidadeBase: grafo.unidadeRendimentoById?.get(sub.id) ?? "un", insumo_id: null, subproduto_id: sub.id };
}

function quantidadeDe(comp, mudanca) {
  const quantidade = v.numero(mudanca.quantidade, `Quantidade de ${comp.nome}`, { min: 0 });
  if (!(quantidade > 0)) throw ApiError.badRequest(`A quantidade de ${comp.nome} deve ser maior que zero.`);
  if (comp.subproduto_id) return { quantidade, unidade_uso: null, quantidade_informada: null };
  const unidade = mudanca.unidade ?? comp.unidadeBase;
  const erro = validarComponenteFicha({ quantidade, unidadeUso: unidade, unidadeBase: comp.unidadeBase });
  if (erro) throw ApiError.badRequest(`${comp.nome}: ${erro}`);
  return { quantidade: converterQuantidade(quantidade, unidade, comp.unidadeBase), unidade_uso: unidade, quantidade_informada: quantidade };
}

/**
 * Peso bruto, líquido e índice de cocção de uma linha, na convenção oficial (aproveitamento.js): a quantidade cobrada
 * é o peso bruto. Valores vêm na unidade escolhida e são guardados na unidade-base do insumo.
 */
function pesosDe(grafo, comp, m) {
  if (!comp.insumo_id || !["g", "kg", "ml", "l"].includes(comp.unidadeBase)) throw ApiError.badRequest(`${comp.nome}: peso e aproveitamento valem só para insumos medidos por peso ou volume.`);
  const num = (v, rotulo) => (v == null || v === "" ? null : v);
  const bruto = num(m.pesos.bruto); const liquido = num(m.pesos.liquido); const coccao = num(m.pesos.coccao);
  for (const [v2, r] of [[bruto, "Peso bruto"], [liquido, "Peso líquido"], [coccao, "Índice de cocção"]]) if (v2 != null && !(Number(v2) > 0)) throw ApiError.badRequest(`${comp.nome}: ${r} deve ser maior que zero.`);
  const r = calcularAproveitamento({ pesoBruto: bruto, pesoLiquido: liquido, indiceCoccao: coccao, fatorCorrecaoNoPrecoDoInsumo: grafo.insumoById.get(comp.insumo_id)?.fator_correcao ?? null });
  if (!r.ok) throw ApiError.badRequest(`${comp.nome}: ${r.erros[0]}`);
  const base = (x) => (x == null ? null : converterQuantidade(Number(x), m.unidade ?? comp.unidadeBase, comp.unidadeBase));
  return { bruto: bruto == null ? null : Number(bruto), colunas: { peso_bruto: base(bruto), peso_liquido: base(liquido), indice_coccao: coccao == null ? null : Number(coccao) } };
}

/** Grafo com outro rendimento para um produto (só para a prévia). */
export function comRendimento(grafo, produtoId, rendimento, unidade) {
  return {
    ...grafo,
    rendimentoById: new Map(grafo.rendimentoById).set(produtoId, rendimento),
    unidadeRendimentoById: new Map(grafo.unidadeRendimentoById).set(produtoId, unidade ?? null),
    produtos: grafo.produtos.map((p) => (p.id === produtoId ? { ...p, rendimento, unidade_rendimento: unidade ?? null } : p)),
  };
}

const num2 = (v) => (v == null || v === "" ? null : Number(v));
export const marcaDaMaoDeObra = (linhas) => createHash("sha1").update(linhas.map((l) => [l.funcao, num2(l.minutos), num2(l.custo_minuto)].join("|")).sort().join(";")).digest("hex");

/** Valida a mão de obra informada. Custo por minuto vazio fica desconhecido (nunca vira zero). */
export function normalizarMaoDeObra(linhas) {
  if (!Array.isArray(linhas) || linhas.length > 20) throw ApiError.badRequest("Mão de obra: no máximo 20 funções.");
  const nomes = new Set();
  return linhas.map((l, ordem) => {
    const funcao = String(l?.funcao ?? "").trim().slice(0, 80);
    if (!funcao) throw ApiError.badRequest("Informe a função de cada linha de mão de obra.");
    if (nomes.has(funcao.toLowerCase())) throw ApiError.badRequest(`A função "${funcao}" está repetida.`);
    nomes.add(funcao.toLowerCase());
    const minutos = v.numero(l.minutos, `Minutos de ${funcao}`, { min: 0 });
    const custo = l.custo_minuto == null || l.custo_minuto === "" ? null : v.numero(l.custo_minuto, `Custo por minuto de ${funcao}`, { min: 0 });
    return { funcao, minutos, custo_minuto: custo, ordem };
  });
}

export const maoDeObraUnitaria = (linhas, rendimento) => custoMaoDeObraUnitario(linhas, rendimento);

/**
 * Aplica as mudanças sobre uma CÓPIA das linhas da ficha.
 * Remover é marcar a linha como inativa: assim tudo cabe num único comando de gravação (nada fica pela metade).
 * @returns {{linhas: object[], alteradas: object[], historico: object[]}}
 */
export function aplicarMudancas(grafo, produtoId, mudancas) {
  if (!Array.isArray(mudancas) || mudancas.length > 80) throw ApiError.badRequest("Lista de alterações inválida.");
  const linhas = linhasDe(grafo, produtoId).map((f) => ({ ...f }));
  const alteradas = new Set();
  const historico = [];
  const nome = (f) => (f.insumo_id ? grafo.insumoById.get(f.insumo_id)?.nome : grafo.nomeProdById.get(f.subproduto_id)) ?? "item";
  const texto = (f) => `${nome(f)} — ${Number(f.quantidade)}`;
  const achar = (id) => { const f = linhas.find((x) => x.id === id && ativa(x)); if (!f) throw ApiError.notFound("Item da ficha não encontrado. Recarregue a ficha."); return f; };
  const desativar = (f) => { historico.push({ campo: "ficha_composicao", rotulo: "Item removido da receita", valor_anterior: texto(f), valor_novo: null }); f.ativo = false; alteradas.add(f); };
  const incluir = (m) => {
    const comp = componente(grafo, produtoId, m);
    const mesma = (x) => (comp.insumo_id ? x.insumo_id === comp.insumo_id : x.subproduto_id === comp.subproduto_id);
    if (linhas.some((x) => ativa(x) && mesma(x))) throw ApiError.badRequest(`"${comp.nome}" já está na ficha. Altere a quantidade em vez de duplicar.`);
    let f = linhas.find(mesma);
    if (!f) {
      f = { id: randomUUID(), produto_id: produtoId, insumo_id: comp.insumo_id, subproduto_id: comp.subproduto_id, ordem: linhas.length, created_at: new Date().toISOString() };
      linhas.push(f);
    }
    Object.assign(f, quantidadeDe(comp, m), { ativo: true });
    alteradas.add(f);
    historico.push({ campo: "ficha_composicao", rotulo: "Item adicionado à receita", valor_anterior: null, valor_novo: texto(f) });
  };
  for (const m of mudancas) {
    if (m.acao === "alterar") {
      const f = achar(m.linha);
      const comp = componente(grafo, produtoId, f);
      const antes = texto(f);
      const antesQtd = Number(f.quantidade);
      const antesPesos = [f.peso_bruto, f.peso_liquido, f.indice_coccao].map((x) => (x == null ? null : Number(x)));
      const pesos = m.pesos ? pesosDe(grafo, comp, m) : null;
      Object.assign(f, quantidadeDe(comp, pesos?.bruto != null ? { ...m, quantidade: pesos.bruto } : m), pesos?.colunas ?? {});
      if (Number(f.quantidade) !== antesQtd) { alteradas.add(f); historico.push({ campo: "ficha_composicao", rotulo: "Quantidade alterada", valor_anterior: antes, valor_novo: texto(f) }); }
      const depoisPesos = [f.peso_bruto, f.peso_liquido, f.indice_coccao].map((x) => (x == null ? null : Number(x)));
      if (pesos && JSON.stringify(antesPesos) !== JSON.stringify(depoisPesos)) {
        alteradas.add(f);
        const t = (l) => `${comp.nome} — bruto ${l[0] ?? "—"}, líquido ${l[1] ?? "—"}, cocção ${l[2] ?? "—"}`;
        historico.push({ campo: "ficha_composicao", rotulo: "Peso e aproveitamento", valor_anterior: t(antesPesos), valor_novo: t(depoisPesos) });
      }
    } else if (m.acao === "remover") desativar(achar(m.linha));
    else if (m.acao === "adicionar") incluir(m);
    else if (m.acao === "substituir") { desativar(achar(m.linha)); incluir(m); }
    else throw ApiError.badRequest("Alteração desconhecida.");
  }
  return { linhas, alteradas: [...alteradas], historico };
}

export const comReceita = (grafo, produtoId, linhas) => ({ ...grafo, fichaByProd: new Map(grafo.fichaByProd).set(produtoId, linhas) });
export const comInsumo = (grafo, insumo) => ({ ...grafo, insumoById: new Map(grafo.insumoById).set(insumo.id, insumo) });

const custoOuNulo = (id, grafo) => (custoDesconhecido(id, grafo) || !linhasDe(grafo, id).some(ativa) && !grafo.revendaById?.has(id) ? null : custoTotalProduto(id, grafo));

/** Custo, CMV e margem de um produto antes e depois, com o preço vigente informado. */
export function comparar(id, antes, depois, preco, precoNovo = preco) {
  const lado = (g, p) => {
    const custo = custoOuNulo(id, g);
    const m = custo == null || !(p > 0) ? { reais: null, pct: null } : margem(custo, p);
    return { custo, preco: p ?? null, cmv_pct: custo == null || !(p > 0) ? null : cmvPct(custo, p), margem: m.reais, margem_pct: m.pct };
  };
  const p = depois.produtos.find((x) => x.id === id);
  return { id, nome: p?.nome ?? "", vendavel: p?.vendavel !== false && p?.tipo !== "submontagem", unidade: p?.unidade_rendimento ?? null, antes: lado(antes, preco), depois: lado(depois, precoNovo) };
}

/** Preço que faria o CMV ficar na meta. Só informa; nunca grava. */
export const precoParaMeta = (custo, meta) => (custo > 0 && meta > 0 && meta < 100 ? custo / (meta / 100) : null);

function afetadosOrdenados(ids, antes, depois, precos) {
  const itens = ids.map((id) => comparar(id, antes, depois, precos.get(id) ?? null))
    .filter((x) => x.antes.custo == null || x.depois.custo == null || Math.abs(x.depois.custo - x.antes.custo) > 1e-9);
  return itens.sort((a, b) => Math.abs((b.depois.custo ?? 0) - (b.antes.custo ?? 0)) - Math.abs((a.depois.custo ?? 0) - (a.antes.custo ?? 0)));
}

/** Efeito de uma receita proposta no próprio produto e em quem o usa como preparação. */
export function impactoDaReceita(grafo, produtoId, mudancas, precos, rendimento = null) {
  const { linhas } = aplicarMudancas(grafo, produtoId, mudancas);
  let depois = comReceita(grafo, produtoId, linhas);
  if (rendimento) depois = comRendimento(depois, produtoId, rendimento.valor, rendimento.unidade);
  const outros = produtosAfetadosPorProduto(produtoId, grafo).filter((x) => x !== produtoId);
  return { produto: comparar(produtoId, grafo, depois, precos.get(produtoId) ?? null), outros: afetadosOrdenados(outros, grafo, depois, precos), depois };
}

/** Efeito de um novo preço de compra (atualização GLOBAL do insumo). */
export function impactoDoInsumo(grafo, insumoId, { preco_caixa, rendimento }, precos) {
  const ins = grafo.insumoById.get(insumoId);
  if (!ins) throw ApiError.notFound("Insumo não encontrado nesta empresa.");
  const novo = { preco_caixa: v.numero(preco_caixa ?? ins.preco_caixa, "Preço de compra", { min: 0 }), rendimento: v.numero(rendimento ?? ins.rendimento, "Quantidade na embalagem", { min: 0 }) };
  const efetivo = { ...novo, fator_correcao: ins.fator_correcao, unidade_medida: ins.unidade_medida };
  const erro = validarCompraInsumo({ preco: efetivo.preco_caixa, quantidadeEmbalagem: efetivo.rendimento, unidadeBase: efetivo.unidade_medida });
  if (erro) throw ApiError.badRequest(erro);
  const custoNovo = custoUnitario({ precoCompra: efetivo.preco_caixa, quantidadeEmbalagem: efetivo.rendimento, fatorCorrecao: efetivo.fator_correcao ?? 1 });
  const depois = comInsumo(grafo, { ...ins, ...novo, preco_unitario: custoNovo ?? 0 });
  const diretos = [...grafo.fichaByProd].filter(([, ls]) => ls.some((f) => ativa(f) && f.insumo_id === insumoId)).map(([id]) => id);
  const todos = produtosAfetadosPorInsumo(insumoId, grafo);
  const antesUnit = ins.preco_unitario != null && Number(ins.preco_unitario) > 0 ? Number(ins.preco_unitario) : null;
  return {
    insumo: { id: ins.id, nome: ins.nome, unidade: ins.unidade_medida },
    antes: { preco_caixa: ins.preco_caixa ?? null, rendimento: ins.rendimento ?? null, custo_unitario: antesUnit },
    depois: { ...novo, custo_unitario: custoNovo ?? null },
    variacao_pct: antesUnit && custoNovo != null ? ((custoNovo - antesUnit) / antesUnit) * 100 : null,
    fichas_diretas: diretos.length, fichas_indiretas: todos.length - diretos.length,
    afetados: afetadosOrdenados(todos, grafo, depois, precos),
  };
}
