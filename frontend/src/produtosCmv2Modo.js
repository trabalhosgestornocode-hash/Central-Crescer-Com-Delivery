// Produtos / CMV — experiência adaptativa: Modo Aprendizado × Modo Gestão. Modelo PURO (sem DOM, sem fetch).
//
// - Os dois modos usam as MESMAS telas e os MESMOS dados; muda o que vem primeiro e o que fica recolhido.
// - O gestor escolhe o modo; o sistema só RECOMENDA. Não há bloqueio: o Modo Gestão está disponível desde o início.
// - A maturidade é medida em dimensões SEPARADAS (técnica, homologação, operacional, preços, condições do canal):
//   uma ficha homologada não tem, por isso, preço ou margem calculável.
// - O que não se sabe é null ("—" na tela), nunca zero.

import { CATEGORIA, ORDEM_CATEGORIA } from "./produtosCmv2Catalogo.js";

export const MODOS = {
  aprendizado: { rotulo: "Aprendizado", descricao: "Orientações, diagnóstico e assistentes para organizar as fichas." },
  gestao: { rotulo: "Gestão", descricao: "Catálogo, custos, CMV, margens e rentabilidade do cardápio." },
};

/** Ordem do menu em cada modo. Os ids são os mesmos das telas; só a ordem e o destaque mudam. */
export const AREAS_MODO = {
  aprendizado: [
    { id: "visao", rotulo: "Progresso" },
    { id: "aprender", rotulo: "Aprender" },
    { id: "pendencias", rotulo: "Central de pendências", contador: true },
    { id: "produtos", rotulo: "Produtos" },
    { id: "preparacoes", rotulo: "Preparações" },
    { id: "insumos", rotulo: "Insumos e embalagens" },
    { id: "precificacao", rotulo: "Precificação" },
  ],
  gestao: [
    { id: "produtos", rotulo: "Catálogo" },
    { id: "rentabilidade", rotulo: "Rentabilidade" },
    { id: "precificacao", rotulo: "Precificação" },
    { id: "preparacoes", rotulo: "Preparações" },
    { id: "insumos", rotulo: "Insumos e embalagens" },
    { id: "pendencias", rotulo: "Pendências", contador: true },
    { id: "aprender", rotulo: "Guia" },
  ],
};
export const AREA_INICIAL = { aprendizado: "visao", gestao: "produtos" };

const fracao = (n, de) => (de > 0 && n != null ? { n, de, pct: (n / de) * 100 } : { n: n ?? null, de: de ?? null, pct: null });

/**
 * Maturidade em cinco dimensões independentes.
 * @param saude resposta de GET /produtos/cmv/saude
 * @param producao itens de GET /produtos/cmv/producao (tem_modo_preparo) — null quando não carregou: dimensão desconhecida
 */
export function maturidade(saude, producao = null) {
  const r = saude?.resumo ?? {}; const d = saude?.dimensoes ?? {}; const p = saude?.precos ?? {};
  const fichas = (r.produtos_finais ?? 0) + (r.preparacoes ?? 0);
  const comPreparo = Array.isArray(producao) ? producao.filter((x) => x.tem_modo_preparo).length : null;
  return {
    fichas,
    dims: [
      { chave: "tecnica", rotulo: "Custo confiável", ...fracao(d.custo_confiavel ?? null, fichas), texto: "Receita completa, sem erro de unidade nem insumo sem custo." },
      { chave: "homologacao", rotulo: "Homologadas", ...fracao(r.homologadas ?? null, fichas), texto: "Custo oficial aprovado pela empresa." },
      { chave: "operacional", rotulo: "Modo de preparo", ...fracao(comPreparo, Array.isArray(producao) ? producao.length : null), texto: "Etapas registradas para a cozinha." },
      { chave: "precos", rotulo: "Com preço de venda", ...fracao(p.com_preco ?? null, p.vendaveis ?? null), texto: "Preço praticado em ao menos um canal." },
      { chave: "condicoes", rotulo: "Condições do canal", n: p.condicoes_configuradas == null ? null : p.condicoes_configuradas ? 1 : 0, de: 1, pct: p.condicoes_configuradas == null ? null : p.condicoes_configuradas ? 100 : 0, booleana: true,
        texto: "Comissões, taxas e tributos de cada canal, para a margem de contribuição." },
    ],
  };
}

/**
 * Recomendação (nunca obrigação). Gestão quando a maior parte das fichas já tem custo confiável e há preços para
 * comparar; com pendências, os indicadores mostram só o que é calculável.
 */
export function modoRecomendado(mat) {
  const dim = (k) => mat.dims.find((x) => x.chave === k);
  if (!mat.fichas) return { modo: "aprendizado", motivo: "Ainda não há fichas técnicas nesta unidade." };
  const tec = dim("tecnica").pct; const prec = dim("precos").pct;
  if (tec != null && tec >= 70 && prec != null && prec >= 50) return { modo: "gestao", motivo: `${Math.round(tec)}% das fichas com custo confiável e ${Math.round(prec)}% dos produtos com preço.` };
  if (tec != null && tec >= 70) return { modo: "aprendizado", motivo: "Os custos já estão confiáveis; faltam os preços de venda para comparar CMV e margens." };
  return { modo: "aprendizado", motivo: "Boa parte das fichas ainda depende de correções para fechar o custo." };
}

/** Preferência salva por pessoa e empresa (neste navegador). */
export const chaveModo = (usuarioId, empresaId) => `c2.modo:${usuarioId ?? "anon"}:${empresaId ?? "-"}`;

/**
 * Modo efetivo. A escolha do gestor sempre vence. Sem escolha, vale a recomendação — e quem chegou à Gestão
 * fica nela (`fixar`): uma pendência nova não devolve ninguém ao Aprendizado.
 */
export function resolverModo({ guardado, recomendado }) {
  if (guardado === "aprendizado" || guardado === "gestao") return { modo: guardado, fixar: false };
  return { modo: recomendado.modo, fixar: recomendado.modo === "gestao" };
}

const media = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const vendavel = (i) => i.vendavel && i.tipo !== "submontagem";
const margemDe = (c) => c?.margem_contribuicao ?? null;

/** Indicadores por categoria do cardápio (média simples; null quando não há amostra). */
export function indicadoresCategoria(itens = [], meta = null) {
  const g = new Map();
  for (const i of itens.filter(vendavel)) {
    const x = g.get(i.tipo) ?? { tipo: i.tipo, produtos: 0, com_custo: 0, com_preco: 0, cmv: [], contrib: [], bruta: [], acima_meta: 0, margem_negativa: 0 };
    x.produtos++; if (i.custo != null) x.com_custo++; if (i.principal?.preco != null) x.com_preco++;
    if (i.principal?.cmv_pct != null) x.cmv.push(i.principal.cmv_pct);
    if (margemDe(i.principal) != null) x.contrib.push(margemDe(i.principal));
    if (i.principal?.margem_bruta != null) x.bruta.push(i.principal.margem_bruta);
    if (meta != null && i.principal?.cmv_pct != null && i.principal.cmv_pct > meta) x.acima_meta++;
    if ((i.canais ?? []).some((c) => c.margem_contribuicao != null && c.margem_contribuicao < 0)) x.margem_negativa++;
    g.set(i.tipo, x);
  }
  const ordem = (t) => { const k = ORDEM_CATEGORIA.indexOf(t); return k < 0 ? 50 : k; };
  return [...g.values()].map((x) => ({ tipo: x.tipo, rotulo: CATEGORIA[x.tipo] ?? x.tipo, produtos: x.produtos, com_custo: x.com_custo, com_preco: x.com_preco,
    cmv_medio: media(x.cmv), amostra_cmv: x.cmv.length, contribuicao_media: media(x.contrib), margem_bruta_media: media(x.bruta),
    acima_meta: meta != null ? x.acima_meta : null, margem_negativa: x.margem_negativa }))
    .sort((a, b) => ordem(a.tipo) - ordem(b.tipo) || a.rotulo.localeCompare(b.rotulo, "pt-BR"));
}

/** Produtos que pedem atenção do gestor: CMV acima da meta e margem de contribuição negativa em algum canal. */
export function alertasGestao(itens = [], meta = null) {
  const v = itens.filter(vendavel);
  const acimaMeta = meta == null ? null : v.filter((i) => i.principal?.cmv_pct != null && i.principal.cmv_pct > meta).sort((a, b) => b.principal.cmv_pct - a.principal.cmv_pct);
  const margemNegativa = v.filter((i) => (i.canais ?? []).some((c) => c.margem_contribuicao != null && c.margem_contribuicao < 0))
    .map((i) => ({ ...i, pior: [...i.canais].filter((c) => c.margem_contribuicao != null).sort((a, b) => a.margem_contribuicao - b.margem_contribuicao)[0] }))
    .sort((a, b) => a.pior.margem_contribuicao - b.pior.margem_contribuicao);
  return { acimaMeta, margemNegativa };
}

/** Fichas com pendência técnica (o contador do menu). Preço ausente não é pendência técnica. */
export const fichasComPendencia = (saude) => { const s = saude?.resumo?.por_situacao ?? {}; return (s.inconsistente ?? 0) + (s.incompleta ?? 0) + (s.necessita_revisao ?? 0); };
