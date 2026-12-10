// Homologação em lote: elegibilidade COM dependências. Puro sobre o grafo + diagnóstico.
// Um produto só pode ser homologado se cada preparação que ele usa estiver homologada ou for homologável no mesmo lote
// (as preparações são processadas primeiro). Fichas padronizadas ('nao_aplicavel') ficam fora do fluxo.
import { elegibilidadeHomologacao } from "./diagnostico.js";

/** Preparações usadas DIRETAMENTE na ficha e sujeitas a homologação. */
export function preparacoesControladas(produtoId, grafo) {
  const ids = (grafo.fichaByProd.get(produtoId) ?? []).filter((f) => f.ativo !== false && f.subproduto_id).map((f) => f.subproduto_id);
  return [...new Set(ids)].filter((id) => (grafo.homologacaoById.get(id) ?? "nao_aplicavel") !== "nao_aplicavel");
}

/**
 * @returns {Map<string, {elegivel: boolean, motivos: string[], depende_de: string[], ordem: number}>}
 * `ordem` = profundidade da cadeia de preparações: processar do menor para o maior respeita as dependências.
 */
export function planejarHomologacao(diagProdutos, grafo) {
  const porId = new Map(diagProdutos.map((p) => [p.id, p]));
  const memo = new Map(); const emCurso = new Set();
  const avaliar = (id) => {
    if (memo.has(id)) return memo.get(id);
    const nome = grafo.nomeProdById.get(id) ?? "?";
    if (emCurso.has(id)) return { elegivel: false, motivos: [`Dependência circular em ${nome}.`], depende_de: [], ordem: 0 };
    emCurso.add(id);
    const item = porId.get(id);
    const base = item ? elegibilidadeHomologacao(item) : { elegivel: false, motivos: [`A preparação ${nome} está inativa.`] };
    const motivos = [...base.motivos]; const depende = []; let ordem = 0;
    for (const dep of preparacoesControladas(id, grafo)) {
      const d = avaliar(dep);
      ordem = Math.max(ordem, d.ordem + 1);
      if (porId.get(dep)?.situacao === "homologada") continue;
      depende.push(dep);
      if (!d.elegivel && item?.situacao !== "homologada") motivos.push(`Usa a preparação "${grafo.nomeProdById.get(dep) ?? "?"}", que ainda não pode ser homologada.`);
    }
    emCurso.delete(id);
    const r = { elegivel: base.elegivel && motivos.length === 0, motivos, depende_de: depende, ordem };
    memo.set(id, r);
    return r;
  };
  for (const p of diagProdutos) avaliar(p.id);
  return memo;
}
