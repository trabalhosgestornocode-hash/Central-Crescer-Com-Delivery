// Mapeamento ASSISTIDO venda (iFood) → catálogo (produto / insumo). Ferramenta LOCAL, só leitura.
//
// Entrada: um retrato JSON (gerado por consulta só-leitura) com os códigos vendidos e o catálogo da empresa:
//   { itens: [{ externalCode, nome, grupo?, nivel: "item"|"opcao", linhas, quantidade }],
//     catalogo: { produtos: [{ id, nome, sku, codigo_pdv }], insumos: [{ id, nome, codigo }] } }
// Saída: proposta por código, com o NÍVEL DE CONFIANÇA. Nada é gravado em lugar nenhum.
//
// Regras (decisão do dono):
//   * código exato (sku / codigo_pdv / codigo) → "sugerido_por_codigo" — ainda exige CONFIRMAÇÃO humana;
//   * semelhança de nome → só "candidatos_por_nome" (lista para a pessoa escolher). NUNCA vira correspondência sozinha;
//   * opções sem efeito em insumo (temperatura, talheres) → "sem_insumo" sugerido, também a confirmar;
//   * mais de um alvo para o mesmo código → "ambiguo".
// Uso: node scripts/estoque/mapeamentoVendas.mjs retrato.json > proposta.csv

const normal = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const chave = (s) => String(s ?? "").trim().toLowerCase();

/** Grupos de opção que, por natureza, não consomem insumo (sugestão a confirmar). */
export const GRUPOS_SEM_INSUMO = [/temperatura/, /talher/];

/** Similaridade de nomes por tokens (Jaccard). 0..1. Serve só para ORDENAR candidatos. */
export function similaridade(a, b) {
  const A = new Set(normal(a).split(" ").filter((t) => t.length > 1));
  const B = new Set(normal(b).split(" ").filter((t) => t.length > 1));
  if (!A.size || !B.size) return 0;
  let i = 0; for (const t of A) if (B.has(t)) i += 1;
  return i / (A.size + B.size - i);
}

export function proporMapeamento({ itens, catalogo }) {
  const porCodigo = new Map();
  const add = (cod, alvo) => { const k = chave(cod); if (!k) return; if (!porCodigo.has(k)) porCodigo.set(k, []); porCodigo.get(k).push(alvo); };
  for (const p of catalogo.produtos ?? []) { add(p.sku, { tipo: "produto", id: p.id, nome: p.nome }); if (chave(p.codigo_pdv) !== chave(p.sku)) add(p.codigo_pdv, { tipo: "produto", id: p.id, nome: p.nome }); }
  for (const i of catalogo.insumos ?? []) add(i.codigo, { tipo: "insumo", id: i.id, nome: i.nome });
  const todos = [...(catalogo.produtos ?? []).map((p) => ({ tipo: "produto", id: p.id, nome: p.nome })), ...(catalogo.insumos ?? []).map((i) => ({ tipo: "insumo", id: i.id, nome: i.nome }))];

  return itens.map((v) => {
    const alvos = porCodigo.get(chave(v.externalCode)) ?? [];
    const candidatos = todos.map((t) => ({ ...t, score: similaridade(v.nome, t.nome) })).filter((t) => t.score >= 0.34)
      .sort((a, b) => b.score - a.score).slice(0, 3).map((t) => ({ ...t, score: Math.round(t.score * 100) / 100 }));
    let situacao;
    if (alvos.length > 1) situacao = "ambiguo";
    else if (alvos.length === 1) situacao = "sugerido_por_codigo";
    else if (v.nivel === "opcao" && GRUPOS_SEM_INSUMO.some((re) => re.test(normal(v.grupo)))) situacao = "sem_insumo_sugerido";
    else situacao = "sem_correspondencia";
    return { ...v, situacao, alvo: alvos.length === 1 ? alvos[0] : null, alvos_por_codigo: alvos, candidatos_por_nome: candidatos, confirmado: false };
  });
}

/** Cobertura ponderada pelas linhas vendidas (o que importa é o volume, não o número de códigos). */
export function cobertura(proposta) {
  const tot = proposta.reduce((s, p) => s + (p.linhas ?? 0), 0) || 1;
  const por = {};
  for (const p of proposta) {
    por[p.situacao] ??= { codigos: 0, linhas: 0 };
    por[p.situacao].codigos += 1; por[p.situacao].linhas += p.linhas ?? 0;
  }
  for (const v of Object.values(por)) v.pct_linhas = Math.round((v.linhas / tot) * 1000) / 10;
  return por;
}

export function paraCsv(proposta) {
  const esc = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
  const linhas = [["nivel", "grupo", "externalCode", "nome", "linhas", "situacao", "alvo_tipo", "alvo_nome", "candidatos_por_nome", "confirmado"].join(";")];
  for (const p of proposta) linhas.push([p.nivel, p.grupo, p.externalCode, p.nome, p.linhas, p.situacao, p.alvo?.tipo, p.alvo?.nome,
    p.candidatos_por_nome.map((c) => `${c.nome} (${c.score})`).join(" | "), "NAO"].map(esc).join(";"));
  return linhas.join("\n");
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) {
  const { readFileSync } = await import("node:fs");
  const retrato = JSON.parse(readFileSync(process.argv[2], "utf8"));
  const proposta = proposarOuFalhar(retrato);
  process.stdout.write(paraCsv(proposta) + "\n");
  process.stderr.write(JSON.stringify(cobertura(proposta), null, 2) + "\n");
}
function proposarOuFalhar(r) {
  if (!Array.isArray(r?.itens) || !r?.catalogo) throw new Error("Retrato inválido: esperado { itens: [...], catalogo: { produtos, insumos } }");
  return proporMapeamento(r);
}
