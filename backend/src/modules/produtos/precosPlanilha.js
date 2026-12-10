// Planilha de preços de BALCÃO — leitura e relacionamento com o catálogo. Funções puras: não leem banco e não gravam.
//
// Regras: só a coluna de balcão (nunca iFood); correspondência exata normalizada é a única que nasce marcada;
// aproximação é sugestão; dois candidatos = ambígua; zero, vazio e "Buffet" não viram preço de venda.

const semAcento = (s) => String(s ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
const PALAVRAS_VAZIAS = new Set(["de", "da", "do", "das", "dos", "a", "o"]);
const MEDIDA = /(\d+(?:[.,]\d+)?)\s*(ml|kg|g|gr|l|litro|litros|pecas|peca|unidades|unidade|unid|un|cm)\b/g;
const UNIDADE = { gr: "g", litro: "l", litros: "l", pecas: "pc", peca: "pc", unidades: "pc", unidade: "pc", unid: "pc", un: "pc" };
const CANAL_DELIVERY = /\b(delivery|deliveri|ifood|mkup|markup)\b/;

/** Nome → {base: palavras relevantes, medidas: ["160ml", "24pc"]}. */
export function normalizarNome(nome) {
  let s = semAcento(nome);
  const medidas = [];
  s = s.replace(MEDIDA, (_, n, u) => {
    let v = Number(n.replace(",", ".")); let un = UNIDADE[u] ?? u;
    if (un === "l") { v *= 1000; un = "ml"; } else if (un === "kg") { v *= 1000; un = "g"; }
    medidas.push(`${v}${un}`); return " ";
  });
  const palavras = s.replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter((p) => p && !PALAVRAS_VAZIAS.has(p));
  return { base: palavras, medidas: medidas.sort() };
}

/** Identificador estável de uma linha da planilha (para reaproveitar a relação confirmada). */
export const chaveLinha = (categoria, nome) => `${semAcento(categoria).replace(/[^a-z0-9]+/g, " ").trim()}|${semAcento(nome).replace(/[^a-z0-9]+/g, " ").trim()}`;

// ------------------------------------------------------------------ leitura das abas
const texto = (v) => String(v ?? "").trim();

/** Colunas pelo cabeçalho. A coluna de preço PRECISA citar "balcão" e não pode citar iFood. */
export function identificarColunas(matriz) {
  for (let i = 0; i < Math.min(matriz.length, 15); i++) {
    const cab = (matriz[i] ?? []).map((c) => semAcento(c));
    const preco = cab.findIndex((c) => c.includes("balcao") && !c.includes("ifood"));
    const nome = cab.findIndex((c) => c.includes("produto"));
    if (preco < 0 || nome < 0) continue;
    return { linhaCabecalho: i, nome, preco, categoria: cab.findIndex((c) => c.includes("categoria")), tipo: cab.findIndex((c) => c === "tipo") };
  }
  return null;
}

export function numeroPreco(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = texto(v).replace(/r\$\s*/i, "").replace(/\s/g, "");
  if (!/^\d{1,3}(\.\d{3})*(,\d+)?$|^\d+([.,]\d+)?$/.test(s)) return null;
  const n = Number(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s);
  return Number.isFinite(n) ? n : null;
}

/** Tabela de buffet escrita ao lado dos produtos: célula "R$ x/kg" seguida do rótulo do período. */
export function lerTabelaPeso(matriz) {
  const faixas = [];
  for (const linha of matriz) {
    for (let c = 0; c < (linha?.length ?? 0); c++) {
      const m = /r\$\s*([\d.,]+)\s*\/\s*kg/i.exec(texto(linha[c]));
      if (!m) continue;
      const rotulo = texto(linha[c + 1]); const preco = numeroPreco(m[1]);
      if (!rotulo || !(preco > 0)) continue;
      const codigo = semAcento(rotulo).replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
      if (!faixas.some((f) => f.codigo === codigo)) faixas.push({ codigo, rotulo, preco_kg: preco, ordem: faixas.length });
    }
  }
  return faixas;
}

export function lerLinhas(matriz, colunas) {
  const out = [];
  for (let i = colunas.linhaCabecalho + 1; i < matriz.length; i++) {
    const l = matriz[i] ?? [];
    const nome = texto(l[colunas.nome]);
    if (!nome) continue;
    const bruto = l[colunas.preco];
    const tipo = colunas.tipo >= 0 ? texto(l[colunas.tipo]) : "";
    const categoria = colunas.categoria >= 0 ? texto(l[colunas.categoria]) : "";
    const preco = numeroPreco(bruto);
    const t = semAcento(tipo);
    let valor;
    if (/buffet/i.test(texto(bruto))) valor = "buffet";
    else if (texto(bruto) === "") valor = "vazio";
    else if (preco == null || preco < 0) valor = "invalido";
    else if (preco === 0) valor = "zero";
    else valor = "positivo";
    const classe = t.includes("complemento") ? "complemento" : t.includes("base") ? "base_combo" : t.includes("variac") ? "variacao" : "produto";
    out.push({ linha: i + 1, nome, categoria, tipo: classe, valor, preco: valor === "positivo" ? Math.round(preco * 100) / 100 : null, chave: chaveLinha(categoria, nome) });
  }
  return out;
}

const MOTIVO_SEM_PRECO = {
  vazio: "Preço de balcão não preenchido: fica como pendência.",
  invalido: "Valor ilegível na coluna de balcão.",
  buffet: "Vendido no buffet por quilo: não recebe preço unitário.",
  zero_complemento: "Zero em complemento: pode ser gratuito ou não informado. Não é cadastrado.",
  zero_base_combo: "Base de combo: o preço final depende dos adicionais.",
  zero: "Zero: item indisponível no balcão ou preço não informado. Não é cadastrado.",
};

// ------------------------------------------------------------------ relacionamento
const iguais = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const conjunto = (a) => [...a].sort();

function semelhanca(a, b) {
  const A = new Set(a); const B = new Set(b);
  const comuns = [...A].filter((x) => B.has(x)).length;
  return comuns / (A.size + B.size - comuns || 1);
}

/**
 * @param {ReturnType<typeof lerLinhas>} linhas
 * @param {Array<{id: string, nome: string, tamanho?: string|null, categoria?: string|null, preco_balcao?: number|null, disponibilidade?: string}>} produtos
 *        somente produtos finais vendáveis
 * @param {{vinculos?: Map<string, string>}} [opcoes] chave da linha → produto_id confirmado antes
 */
export function relacionar(linhas, produtos, { vinculos = new Map() } = {}) {
  const porId = new Map(produtos.map((p) => [p.id, p]));
  const indice = produtos.map((p) => {
    const n = normalizarNome(p.nome);
    const medida = p.tamanho && /\d/.test(p.tamanho) ? normalizarNome(p.tamanho).medidas : [];
    return { p, base: n.base, medidas: conjunto([...n.medidas, ...medida]), delivery: CANAL_DELIVERY.test(semAcento(p.nome)) };
  });
  const itens = linhas.map((l) => {
    const n = normalizarNome(l.nome);
    let qualidade = "sem_correspondencia"; let escolhido = null; let candidatos = [];
    const vinculado = porId.get(vinculos.get(l.chave));
    if (vinculado) { qualidade = "vinculo"; escolhido = vinculado; }
    else {
      const mesmoNome = indice.filter((x) => !x.delivery && iguais(conjunto(x.base), conjunto(n.base)));
      // Medida diferente (ou presente só de um lado) não é correspondência exata: tamanhos têm preços próprios.
      const exatos = mesmoNome.filter((x) => iguais(x.medidas, n.medidas));
      if (exatos.length === 1) { qualidade = "exata"; escolhido = exatos[0].p; }
      else if (exatos.length > 1) { qualidade = "ambigua"; candidatos = exatos.map((x) => x.p); }
      else {
        candidatos = indice.map((x) => ({ x, s: semelhanca(n.base, x.base) - (x.delivery ? 0.05 : 0) }))
          .filter((y) => y.s >= 0.45).sort((a, b) => b.s - a.s || a.x.p.nome.localeCompare(b.x.p.nome)).slice(0, 5).map((y) => y.x.p);
        if (candidatos.length) qualidade = "sugestao";
      }
    }
    return { ...l, qualidade, produto_id: escolhido?.id ?? null, candidatos: candidatos.map((p) => p.id) };
  });
  // Duas linhas apontando para o mesmo produto: nenhuma é aplicada sozinha.
  const usos = new Map();
  for (const i of itens) if (i.produto_id && i.valor === "positivo") usos.set(i.produto_id, (usos.get(i.produto_id) ?? 0) + 1);
  return itens.map((i) => {
    const disputado = i.produto_id && usos.get(i.produto_id) > 1;
    const qualidade = disputado ? "ambigua" : i.qualidade;
    const p = porId.get(i.produto_id) ?? null;
    const atual = p?.preco_balcao ?? null;
    const comercial = i.tipo !== "complemento" && i.tipo !== "base_combo";
    let situacao; let acao; let motivo = null;
    if (i.valor !== "positivo") {
      situacao = i.valor === "buffet" ? "buffet" : "sem_preco_utilizavel";
      motivo = i.valor === "zero" ? MOTIVO_SEM_PRECO[`zero_${i.tipo}`] ?? MOTIVO_SEM_PRECO.zero : MOTIVO_SEM_PRECO[i.valor];
      acao = "ignorar";
    } else if (!p || disputado) {
      situacao = disputado ? "ambigua" : qualidade === "sem_correspondencia" ? "nao_encontrado" : "revisar";
      motivo = disputado ? "Mais de uma linha da planilha aponta para este produto." : qualidade === "sem_correspondencia" ? "Produto não existe no catálogo. Nenhuma ficha é criada automaticamente." : "Escolha o produto correto antes de aplicar.";
      acao = "revisar";
    } else if (atual != null && Math.abs(atual - i.preco) < 0.005) { situacao = "sem_alteracao"; acao = "ignorar"; }
    else if (!comercial) { situacao = "revisar"; motivo = i.tipo === "complemento" ? "Complemento: não é produto principal. Confirme antes de aplicar." : "Base de combo: não é o preço final do combo."; acao = "revisar"; }
    else { situacao = atual == null ? "novo" : "atualizar"; acao = "aplicar"; }
    // Base de combo nunca é aplicada; os demais podem ser confirmados manualmente.
    return { ...i, qualidade, situacao, acao, motivo, preco_atual: atual, marcado: acao === "aplicar", permitido: i.valor === "positivo" && i.tipo !== "base_combo" };
  });
}

/** Nomes repetidos no catálogo (mesmas palavras e mesma medida). */
export function duplicidades(produtos) {
  const g = new Map();
  for (const p of produtos) {
    const n = normalizarNome(p.nome); const k = `${conjunto(n.base).join(" ")}|${n.medidas.join(" ")}|${p.tamanho ?? ""}`;
    if (!g.has(k)) g.set(k, []); g.get(k).push(p);
  }
  return [...g.values()].filter((l) => l.length > 1).map((l) => ({ nome: l[0].nome, ids: l.map((p) => p.id) }));
}

export function resumoRelacao(itens, produtos) {
  const c = (f) => itens.filter(f).length;
  const usados = new Set(itens.map((i) => i.produto_id).filter(Boolean));
  const sugeridos = new Set(itens.flatMap((i) => i.candidatos));
  return {
    linhas: itens.length,
    com_preco_positivo: c((i) => i.valor === "positivo"),
    zero: c((i) => i.valor === "zero"), vazio: c((i) => i.valor === "vazio"), buffet: c((i) => i.valor === "buffet"), invalido: c((i) => i.valor === "invalido"),
    exatas: c((i) => i.qualidade === "exata" || i.qualidade === "vinculo"),
    sugestoes: c((i) => i.qualidade === "sugestao"), ambiguas: c((i) => i.qualidade === "ambigua"), sem_correspondencia: c((i) => i.qualidade === "sem_correspondencia"),
    elegiveis: c((i) => i.marcado),
    sistema_fora_da_planilha: produtos.filter((p) => !usados.has(p.id) && !sugeridos.has(p.id)).length,
  };
}
