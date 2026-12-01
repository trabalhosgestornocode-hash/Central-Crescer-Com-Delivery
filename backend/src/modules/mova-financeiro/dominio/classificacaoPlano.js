// CLASSIFICAÇÃO PELO PLANO DE CONTAS (01/12) — determinística, sem IA, fail-closed.
//
// Problema em produção: várias despesas do MOVA ficaram em "DESPESAS_A_CLASSIFICAR" (ex.: pagamento a Vanessa Rodrigues "referente à
// compra de bebidas da Subway") porque `escolherCategoria` só aceitava UMA coincidência por sinônimo fixo. Agora, na ordem de força:
//   1. sugestão que é exatamente o código de uma categoria LANÇAVEL do plano da empresa;
//   2. HISTÓRICO do fornecedor nesta empresa: 2+ contas anteriores do mesmo favorecido, todas na mesma categoria lançável do plano;
//   3. SEMÂNTICA do plano: a descrição (legenda + descrição + sugestão) casa, por radical de palavra, com o NOME de UMA categoria
//      lançável, e só uma — pontuação estritamente maior que a segunda;
//   4. sinônimos conhecidos (a mesma regra de antes — `escolherCategoria`);
//   5. uma conta só do fornecedor, quando a descrição também aponta para a mesma categoria.
// Regras duras: o plano da EMPRESA é a fonte oficial (nunca se inventa código nem se cria categoria — só se devolve código que existe
// no plano recebido); só CUSTO/DESPESA lançável e ativa; a provisória "A CLASSIFICAR" nunca é destino; natureza PATRIMONIAL/RECEITA
// (declarada pela leitura) não é despesa e não classifica; ambiguidade devolve `codigo: null` + `candidatos` (a pergunta/revisão
// oferece essas opções) — nunca escolhe entre duas.
import { normalizar } from "./configuracao.js";
import { escolherCategoria } from "./divergencia.js";

export const ORIGEM_DA_CLASSIFICACAO = Object.freeze({
  SUGESTAO_EXATA: "SUGESTAO_EXATA", SINONIMO: "SINONIMO", HISTORICO_DO_FORNECEDOR: "HISTORICO_DO_FORNECEDOR", SEMANTICA_DO_PLANO: "SEMANTICA_DO_PLANO",
});
export const MOTIVO_SEM_CLASSIFICACAO = Object.freeze({
  SEM_PLANO: "SEM_PLANO", NATUREZA_NAO_E_DESPESA: "NATUREZA_NAO_E_DESPESA", SEM_EVIDENCIA: "SEM_EVIDENCIA", AMBIGUA: "AMBIGUA", HISTORICO_DIVERGENTE: "HISTORICO_DIVERGENTE",
});
const PROVISORIA = "DESPESAS_A_CLASSIFICAR";
const FRACAS = new Set(["para", "pela", "pelo", "pagamento", "pago", "paga", "compra", "compras", "comprei", "referente", "ref", "valor", "conta", "contas", "loja", "unidade",
  "mova", "nota", "fiscal", "boleto", "pix", "transferencia", "despesa", "despesas", "outras", "outros", "diversas", "diversos", "geral", "gerais", "empresa", "ltda", "eireli",
  "novembro", "dezembro", "janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "subway", "acai", "saci", "grau", "mes", "dia"]);
/** Radical simples (pt-BR): tira plural e sufixos comuns; palavras com menos de 4 letras não contam. */
export function radicalDaPalavra(p) {
  let w = normalizar(p).replace(/\s+/g, "");
  if (w.length < 4) return "";
  for (const s of ["coes", "cao", "oes", "ais", "eis", "res", "ns", "s"]) if (w.length - s.length >= 4 && w.endsWith(s)) { w = w.slice(0, -s.length); break; }
  return w.length >= 4 ? w.slice(0, 7) : "";
}
// radicais que o plano e as pessoas escrevem de formas diferentes (advogado × advocatícios, energia × elétrica...): contam como o MESMO
const EQUIVALENTES = [["advogad", "advocat", "honorar", "juridi"], ["contado", "contabi", "contab"], ["energi", "eletri", "luz"], ["alugue", "locaca"], ["entrega", "frete", "motoboy", "entregad"], ["limpeza", "higien"], ["embalag", "sacola"], ["bebida", "refrige", "suco", "agua"], ["manuten", "conserto", "reparo"], ["marketi", "publici", "propaga"]];
const canonico = (r) => { const g = EQUIVALENTES.find((x) => x.some((e) => r.startsWith(e) || e.startsWith(r))); return g ? g[0] : r; };
const radicais = (texto) => new Set(normalizar(texto).split(" ").filter((w) => w && !FRACAS.has(w)).map(radicalDaPalavra).filter(Boolean).map(canonico));
/** Tira do texto as palavras que são NOME de empresa ("Açaí no Grau", "Subway"): o nome da loja não é evidência da categoria da despesa. */
const semNomesDeEmpresa = (texto, palavras) => { const fora = new Set((palavras ?? []).flatMap((n) => normalizar(n).split(" ")).filter((w) => w.length >= 3)); return normalizar(texto).split(" ").filter((w) => !fora.has(w)).join(" "); };

/** Categorias do plano em que uma DESPESA pode ser lançada: CUSTO/DESPESA, lançáveis, ativas, nunca a provisória. */
export function categoriasLancaveis(categorias) {
  return (categorias ?? []).filter((c) => c?.aceitaLancamento && c.ativa !== false && ["CUSTO", "DESPESA"].includes(c.natureza) && c.codigo !== PROVISORIA);
}

const mesmoFornecedor = (nomeFornecedor, nomeHistorico) => {
  const a = normalizar(nomeFornecedor), b = normalizar(nomeHistorico);
  if (!a || !b) return false;
  if (a === b) return true;
  const pa = a.split(" ").filter((x) => x.length >= 3), pb = new Set(b.split(" ").filter((x) => x.length >= 3));
  return pa.length >= 2 && pa.every((x) => pb.has(x)); // todas as palavras do nome (2+) aparecem no histórico
};

/**
 * @param {{nomesDeEmpresa?:string[], categorias:Array, categoriaSugerida?:string|null, legenda?:string|null, descricao?:string|null, favorecido?:string|null,
 *          historico?:Array<{fornecedor:string|null, categoria:string|null}>, natureza?:string|null}} p
 * @returns {{codigo:string|null, origem:string|null, motivo:string|null, candidatos:string[]}}
 */
export function classificarDespesa({ categorias, categoriaSugerida = null, legenda = null, descricao = null, favorecido = null, historico = [], natureza = null, nomesDeEmpresa = [] }) {
  const vazio = (motivo, candidatos = []) => ({ codigo: null, origem: null, motivo, candidatos });
  const lancaveis = categoriasLancaveis(categorias);
  if (!lancaveis.length) return vazio(MOTIVO_SEM_CLASSIFICACAO.SEM_PLANO);
  if (natureza === "PATRIMONIAL" || natureza === "RECEITA") return vazio(MOTIVO_SEM_CLASSIFICACAO.NATUREZA_NAO_E_DESPESA);
  const dosLancaveis = new Set(lancaveis.map((c) => c.codigo));
  const texto = semNomesDeEmpresa([legenda, descricao].filter(Boolean).join(" "), nomesDeEmpresa);

  const exataDoPlano = categoriaSugerida && dosLancaveis.has(categoriaSugerida) ? categoriaSugerida : null;
  if (exataDoPlano) return { codigo: exataDoPlano, origem: ORIGEM_DA_CLASSIFICACAO.SUGESTAO_EXATA, motivo: null, candidatos: [exataDoPlano] };

  // histórico do fornecedor nesta empresa
  const doFornecedor = (historico ?? []).filter((h) => h?.categoria && dosLancaveis.has(h.categoria) && mesmoFornecedor(favorecido, h.fornecedor));
  const contagem = new Map();
  for (const h of doFornecedor) contagem.set(h.categoria, (contagem.get(h.categoria) ?? 0) + 1);
  const pontos = pontuarPeloPlano(lancaveis, `${texto} ${String(categoriaSugerida ?? "").replace(/_/g, " ")}`);
  const doHistorico = (codigo) => ({ codigo, origem: ORIGEM_DA_CLASSIFICACAO.HISTORICO_DO_FORNECEDOR, motivo: null, candidatos: [codigo] });
  if (contagem.size > 1) return vazio(MOTIVO_SEM_CLASSIFICACAO.HISTORICO_DIVERGENTE, [...contagem.keys()].slice(0, 3));
  const [historico1, nHist] = contagem.size === 1 ? [...contagem][0] : [null, 0];
  if (historico1 && nHist >= 2) return doHistorico(historico1); // duas contas concordantes bastam

  // o NOME da categoria do plano da empresa casa com a descrição (uma só categoria, estritamente à frente da segunda)
  const ordenados = [...pontos].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const lider = ordenados.length === 1 || (ordenados.length > 1 && ordenados[0][1] > ordenados[1][1]) ? ordenados[0] : null;
  if (lider) return { codigo: lider[0], origem: ORIGEM_DA_CLASSIFICACAO.SEMANTICA_DO_PLANO, motivo: null, candidatos: [lider[0]] };

  // sinônimos conhecidos (a regra de antes: um só termo conhecido casando com uma só categoria)
  const sinonimo = escolherCategoria({ categorias: lancaveis, categoriaSugerida: null, legenda: texto });
  if (sinonimo && dosLancaveis.has(sinonimo)) return { codigo: sinonimo, origem: ORIGEM_DA_CLASSIFICACAO.SINONIMO, motivo: null, candidatos: [sinonimo] };

  // uma conta só do fornecedor precisa de apoio da descrição (o mesmo favorecido pode ser uma pessoa paga por coisas diferentes)
  if (historico1 && (pontos.get(historico1) ?? 0) > 0) return doHistorico(historico1);
  if (!ordenados.length) return vazio(MOTIVO_SEM_CLASSIFICACAO.SEM_EVIDENCIA);
  return vazio(MOTIVO_SEM_CLASSIFICACAO.AMBIGUA, ordenados.filter(([, v]) => v === ordenados[0][1]).map(([c]) => c).slice(0, 3));
}

/** Pontos por categoria: radicais da descrição que aparecem no NOME da categoria (e no da categoria-mãe, quando o plano traz `grupo`). */
function pontuarPeloPlano(lancaveis, texto) {
  const alvo = radicais(texto);
  const pontos = new Map();
  if (!alvo.size) return pontos;
  for (const c of lancaveis) {
    const nome = radicais(`${c.nome ?? ""} ${c.grupoNome ?? ""}`);
    let n = 0;
    for (const r of alvo) if (nome.has(r)) n += 1;
    if (n > 0) pontos.set(c.codigo, n);
  }
  return pontos;
}

/** Histórico enxuto (só fornecedor + categoria) a partir dos títulos de contas a pagar do Financeiro; ignora canceladas e a provisória. */
export function historicoDeFornecedor(titulos) {
  return (titulos ?? []).filter((t) => t && !["CANCELADA", "CANCELADO"].includes(t.situacao) && t.categoria?.codigo && t.categoria.codigo !== PROVISORIA)
    .map((t) => ({ fornecedor: t.fornecedor?.nome ?? t.fornecedorNome ?? null, categoria: t.categoria.codigo }));
}
