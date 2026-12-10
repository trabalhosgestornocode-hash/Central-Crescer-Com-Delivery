// Quantidade de PREPARAÇÃO que parece estar em kg/l lançada como g/ml. Regras puras.
//
// Só preparações (nunca insumos: tempero, essência e fermento são legitimamente usados em frações de grama), medidas em
// g ou ml, quando a ficha usa 1 g/ml ou menos — ou quando o rendimento da preparação foi convertido de kg/l e a
// quantidade continua pequena (< 10). A SUGESTÃO só existe com documento: o rendimento original da planilha gravado na
// origem (o sistema usa 1.000× aquele número ⇒ a quantidade de quem usa precisa do mesmo fator). Sem isso, quem pesa
// informa o valor. Confirmar o valor atual encerra a suspeita enquanto quantidade e rendimento não mudarem.
const UNIDADES = new Set(["g", "ml"]);
const iguais = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-6;
const convertido = (rendimento, daPlanilha) => daPlanilha > 0 && Math.abs(rendimento / daPlanilha - 1000) < 1;

export function suspeitaDaLinha(linha, grafo) {
  if (!linha.subproduto_id || linha.ativo === false) return null;
  const unidade = grafo.unidadeRendimentoById?.get(linha.subproduto_id);
  if (!UNIDADES.has(unidade)) return null;
  const qtd = Number(linha.quantidade);
  if (!(qtd > 0)) return null;
  const rendimento = Number(grafo.rendimentoById?.get(linha.subproduto_id));
  const planilha = Number(grafo.rendimentoPlanilhaById?.get(linha.subproduto_id));
  const comDocumento = convertido(rendimento, planilha);
  if (!(qtd <= 1 || (comDocumento && qtd < 10))) return null;
  const decisao = grafo.decisaoPorLinha?.get(linha.id);
  const vale = decisao && iguais(decisao.quantidade, qtd) && iguais(decisao.rendimento, rendimento);
  if (vale && decisao.tipo === "quantidade_confirmar") return null;
  const nome = unidade === "g" ? "kg" : "litros";
  return {
    linha_id: linha.id, ficha_id: linha.produto_id, preparacao_id: linha.subproduto_id, quantidade: qtd, unidade, rendimento,
    sugestao: comDocumento ? Number((qtd * 1000).toFixed(5)) : null,
    motivo: comDocumento
      ? `A planilha informa o rendimento desta preparação como ${planilha} (${nome}) e o sistema usa ${rendimento} ${unidade}; a quantidade usada não foi convertida junto.`
      : `${qtd} ${unidade} de uma preparação é muito pouco: parece um valor em ${nome}. A planilha traz o mesmo número, então não há documento que comprove o valor certo.`,
    evidencia: comDocumento ? "documento" : "sem_documento",
    adiada: !!vale && decisao.tipo === "quantidade_adiar",
  };
}

/** Todas as linhas suspeitas do grafo (só fichas ativas). */
export function linhasSuspeitas(grafo) {
  const ativos = new Set(grafo.produtos.filter((p) => p.ativo !== false).map((p) => p.id));
  return [...grafo.fichaByProd.entries()].filter(([pid]) => ativos.has(pid)).flatMap(([, linhas]) => linhas.map((l) => suspeitaDaLinha(l, grafo)).filter(Boolean));
}

/** Decisão mais recente por linha, a partir de catalogo_correcoes (em qualquer ordem). */
export function decisoesPorLinha(correcoes = []) {
  const out = new Map();
  for (const c of [...correcoes].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))) {
    if (c.tipo === "quantidade_confirmar" || c.tipo === "quantidade_adiar") out.set(c.entidade_id, { tipo: c.tipo, quantidade: c.antes?.quantidade, rendimento: c.antes?.rendimento });
  }
  return out;
}
