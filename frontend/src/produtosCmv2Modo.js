// Produtos / CMV — experiência adaptativa: Modo Aprendizado × Modo Gestão. Modelo PURO (sem DOM, sem fetch).
//
// - Os dois modos usam as MESMAS telas e os MESMOS dados; muda o que vem primeiro e o que fica recolhido.
// - O gestor escolhe o modo; o sistema só RECOMENDA. Não há bloqueio: o Modo Gestão está disponível desde o início.
// - A maturidade é medida em dimensões SEPARADAS (técnica, homologação, operacional, preços, condições do canal):
//   uma ficha homologada não tem, por isso, preço ou margem calculável.
// - O que não se sabe é null ("—" na tela), nunca zero.

import { categoriaDe, ORDEM_CATEGORIA } from "./produtosCmv2Catalogo.js";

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
  // Cardápio já precificado = empresa em gestão do dia a dia. Uma pendência nova (insumo sem custo, rendimento em
  // revisão) derruba o custo confiável, mas não devolve ao Aprendizado quem abre num aparelho sem preferência salva.
  if (prec != null && prec >= 80) return { modo: "gestao", motivo: `${Math.round(prec)}% dos produtos com preço; as pendências aparecem no catálogo e na Central.` };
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
  return [...g.values()].map((x) => ({ tipo: x.tipo, rotulo: categoriaDe(x.tipo), produtos: x.produtos, com_custo: x.com_custo, com_preco: x.com_preco,
    cmv_medio: media(x.cmv), amostra_cmv: x.cmv.length, contribuicao_media: media(x.contrib), amostra_contribuicao: x.contrib.length,
    margem_bruta_media: media(x.bruta), amostra_margem_bruta: x.bruta.length,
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

/**
 * Resumo da maturidade para a faixa recolhível do Modo Gestão.
 * - "organizado": toda dimensão conhecida em 100% e nenhuma ficha com pendência — a faixa nasce recolhida.
 * - "pendencias": a maior parte do custo já é confiável, mas algo falta (ou surgiu uma pendência nova).
 * - "organizando": o cadastro ainda está no começo.
 * Dimensão sem leitura (null) não conta como completa nem como zero: aparece como "sem leitura".
 * Pendências NUNCA ficam escondidas: o número vai no próprio resumo, visível com a faixa recolhida.
 */
export function resumoMaturidade(mat, pendencias = 0) {
  const dims = mat?.dims ?? [];
  const tec = dims.find((d) => d.chave === "tecnica");
  const semLeitura = dims.filter((d) => d.pct == null).map((d) => d.rotulo.toLowerCase());
  const incompletas = dims.filter((d) => d.pct != null && d.pct < 100);
  const nPend = pendencias > 0 ? `${pendencias} ficha${pendencias === 1 ? "" : "s"} com pendência` : null;
  const extra = semLeitura.length ? `sem leitura: ${semLeitura.join(", ")}` : null;
  if (!mat?.fichas) return { estado: "organizando", titulo: "Continue organizando suas fichas", detalhe: "Ainda não há fichas técnicas nesta unidade.", pendencias, recolhida: false };
  if (!pendencias && !incompletas.length) {
    return { estado: "organizado", titulo: "Cadastro organizado", pendencias, recolhida: true,
      detalhe: [`${mat.fichas} ficha${mat.fichas === 1 ? "" : "s"} com custo confiável, homologação, preço e condições do canal`, extra].filter(Boolean).join(" · ") };
  }
  const faltam = incompletas.map((d) => (d.booleana ? `${d.rotulo.toLowerCase()} não configuradas` : `${d.rotulo.toLowerCase()} ${d.n} de ${d.de}`));
  if (tec?.pct != null && tec.pct >= 70) {
    return { estado: "pendencias", titulo: "Cadastro com pendências", pendencias, recolhida: false, detalhe: [nPend, ...faltam, extra].filter(Boolean).join(" · ") };
  }
  return { estado: "organizando", titulo: "Continue organizando suas fichas", pendencias, recolhida: false, detalhe: [nPend, ...faltam, extra].filter(Boolean).join(" · ") };
}

/**
 * Cobertura dos indicadores de rentabilidade: cada média informa quantos produtos têm dado suficiente.
 * - CMV médio SIMPLES (entre produtos, canal principal) — não é o CMV da empresa; o ponderado pelas vendas exige
 *   vendas por item ligadas às fichas e fica null até existir.
 * - Margem de contribuição só existe com as condições do canal configuradas; sem elas, margem negativa é null.
 * - Custo desconhecido e sem preço são contagens próprias, nunca zeros escondidos nas médias.
 */
export function coberturaRentabilidade(itens = [], { condicoesConfiguradas = null, cmvPonderado = null } = {}) {
  const v = itens.filter(vendavel);
  const amostra = (f) => { const xs = v.map(f).filter((x) => x != null); return { media: media(xs), n: xs.length }; };
  const comCusto = v.filter((i) => i.custo != null).length;
  const comPreco = v.filter((i) => i.principal?.preco != null).length;
  const contrib = amostra((i) => i.principal?.margem_contribuicao ?? null);
  return {
    produtos: v.length,
    com_custo: comCusto, custo_desconhecido: v.length - comCusto,
    com_preco: comPreco, sem_preco: v.length - comPreco,
    cmv_simples: amostra((i) => i.principal?.cmv_pct ?? null),
    cmv_ponderado: cmvPonderado ?? null,
    margem_bruta: amostra((i) => i.principal?.margem_bruta ?? null),
    contribuicao: contrib,
    condicoes_configuradas: condicoesConfiguradas,
    margem_negativa: condicoesConfiguradas ? v.filter((i) => (i.canais ?? []).some((c) => c.margem_contribuicao != null && c.margem_contribuicao < 0)).length : null,
  };
}
