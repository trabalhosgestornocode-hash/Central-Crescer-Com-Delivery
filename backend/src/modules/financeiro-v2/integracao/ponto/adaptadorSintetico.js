// Adaptador SINTÉTICO de fornecedor de ponto — só para testes e demonstração. Nenhum nome, documento ou horário é real.
// Simula paginação por cursor, revisões (marcação alterada na origem), remoções e um registro malformado.
export function criarAdaptadorSintetico({ paginas = {}, tamanho = 2 } = {}) {
  const chamadas = [];
  return Object.freeze({
    nome: "SINTETICO",
    versaoApi: "teste",
    chamadas,
    async listar(recurso, { cursor = null, inicio, fim, desde } = {}) {
      chamadas.push({ recurso, cursor, inicio, fim, desde });
      let todos = paginas[recurso] ?? [];
      if (inicio && fim && recurso === "MARCACOES") todos = todos.filter((m) => !m.momento || (m.momento.slice(0, 10) >= inicio && m.momento.slice(0, 10) <= fim));
      const de = cursor == null ? 0 : Number(cursor);
      const itens = todos.slice(de, de + tamanho);
      return { itens, proximoCursor: de + tamanho < todos.length ? String(de + tamanho) : null, marcaIncremental: "sintetico:" + todos.length };
    },
  });
}
