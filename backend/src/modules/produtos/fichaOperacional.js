// Ficha técnica OPERACIONAL (Produtos / CMV 2.1) — regras puras, sem I/O.
//
// * Completude OPERACIONAL é independente da FINANCEIRA (custo): uma ficha pode estar com custo completo e sem modo de
//   preparo, ou ao contrário. Nada é inventado: tempos, temperaturas, validade e alérgenos vêm da operação e, quando
//   têm impacto em segurança alimentar, só contam como "ok" se um responsável CONFERIU (nome + data).
// * A visão de PRODUÇÃO nunca carrega custo de aquisição, custo aplicado, margem ou preço.
// * O escalonamento é uma SIMULAÇÃO: devolve uma cópia proporcional e nunca altera a receita.

import { randomUUID } from "node:crypto";

export const DIFICULDADES = ["facil", "media", "dificil"];
export const LIMITES = { texto: 4000, etapas: 60, equipamentos: 40, parametros: 40, alergenos: 30, minutos: 10080 };

const txt = (v, max = LIMITES.texto) => {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s) return null;
  if (s.length > max) throw erro(`Texto muito longo (máximo ${max} caracteres).`);
  return s;
};
const minutos = (v, rotulo) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > LIMITES.minutos) throw erro(`${rotulo}: informe minutos inteiros entre 0 e ${LIMITES.minutos}.`);
  return n;
};
const lista = (v, max, rotulo) => {
  if (v == null) return [];
  if (!Array.isArray(v)) throw erro(`${rotulo}: lista inválida.`);
  const l = [...new Set(v.map((x) => txt(x, 120)).filter(Boolean))];
  if (l.length > max) throw erro(`${rotulo}: no máximo ${max} itens.`);
  return l;
};
function erro(msg) { const e = new Error(msg); e.validacao = true; return e; }

/**
 * Normaliza e valida o corpo de gravação. Verificações (validade/alérgenos) só são aceitas como CONFIRMAÇÃO explícita do
 * usuário que salva; se o texto verificado mudar, a verificação anterior cai (precisa ser conferida de novo).
 * @param {object} corpo do request @param {object|null} atual registro gravado @param {{nome?: string, email?: string}} usuario
 */
export function normalizarFichaOperacional(corpo, atual, usuario) {
  const b = corpo && typeof corpo === "object" ? corpo : {};
  const quem = usuario?.nome ?? usuario?.email ?? null;
  const agora = new Date().toISOString();
  const dificuldade = b.dificuldade == null || b.dificuldade === "" ? null : String(b.dificuldade);
  if (dificuldade && !DIFICULDADES.includes(dificuldade)) throw erro("Dificuldade inválida: fácil, média ou difícil.");

  const parametros = (Array.isArray(b.parametros) ? b.parametros : []).map((p) => ({
    nome: txt(p?.nome, 80), valor: txt(p?.valor, 60), unidade: txt(p?.unidade, 20),
  })).filter((p) => p.nome || p.valor);
  if (parametros.length > LIMITES.parametros) throw erro(`No máximo ${LIMITES.parametros} parâmetros.`);
  if (parametros.some((p) => !p.nome || !p.valor)) throw erro("Cada parâmetro precisa de nome e valor (ex.: Forno · 180 · °C).");

  const etapas = normalizarEtapas(b.etapas, atual?.etapas ?? []);

  const validade = txt(b.validade_texto, 300);
  const alergenos = lista(b.alergenos, LIMITES.alergenos, "Alérgenos");
  const mudouValidade = validade !== (atual?.validade_texto ?? null);
  const mudouAlergenos = JSON.stringify([...alergenos].sort()) !== JSON.stringify([...(atual?.alergenos ?? [])].sort());

  // Validade/alérgenos: mantém a verificação anterior só se o conteúdo não mudou; nova verificação exige confirmação.
  let validadePor = mudouValidade ? null : atual?.validade_validada_por ?? null;
  let validadeEm = mudouValidade ? null : atual?.validade_validada_em ?? null;
  if (b.confirmar_validade === true) {
    if (!validade) throw erro("Informe a validade antes de confirmá-la.");
    if (!quem) throw erro("Não foi possível identificar o responsável pela verificação.");
    validadePor = quem; validadeEm = agora;
  }
  let alergPor = mudouAlergenos ? null : atual?.alergenos_verificados_por ?? null;
  let alergEm = mudouAlergenos ? null : atual?.alergenos_verificados_em ?? null;
  if (b.confirmar_alergenos === true) {
    if (!quem) throw erro("Não foi possível identificar o responsável pela verificação.");
    alergPor = quem; alergEm = agora; // lista vazia confirmada = "sem alérgenos declarados", conferido por alguém
  }

  return {
    tempo_preparo_ativo_min: minutos(b.tempo_preparo_ativo_min, "Tempo de preparo ativo"),
    tempo_descanso_min: minutos(b.tempo_descanso_min, "Tempo de descanso"),
    tempo_coccao_min: minutos(b.tempo_coccao_min, "Tempo de cocção"),
    dificuldade,
    equipamentos: lista(b.equipamentos, LIMITES.equipamentos, "Equipamentos e utensílios"),
    parametros, etapas,
    armazenamento: txt(b.armazenamento, 600),
    validade_texto: validade, validade_validada_por: validadePor, validade_validada_em: validadeEm,
    alergenos, alergenos_verificados_por: alergPor, alergenos_verificados_em: alergEm,
    padrao_montagem: txt(b.padrao_montagem, 2000),
    observacoes: txt(b.observacoes, 2000),
  };
}

/** Etapas: ordem = posição no array; foto só pode vir de uma etapa já gravada (o upload é separado e validado). */
export function normalizarEtapas(etapas, atuais = []) {
  if (etapas == null) return atuais;
  if (!Array.isArray(etapas)) throw erro("Etapas inválidas.");
  if (etapas.length > LIMITES.etapas) throw erro(`No máximo ${LIMITES.etapas} etapas.`);
  const fotos = new Map(atuais.map((e) => [e.id, e.foto ?? null]));
  const ids = new Set();
  return etapas.map((e, i) => {
    const texto = txt(e?.texto, 2000);
    if (!texto) throw erro(`Etapa ${i + 1}: descreva o que fazer.`);
    let id = typeof e?.id === "string" && /^[0-9a-f-]{36}$/i.test(e.id) ? e.id : randomUUID();
    if (ids.has(id)) id = randomUUID();
    ids.add(id);
    return { id, texto, tempo_min: minutos(e?.tempo_min, `Etapa ${i + 1}`), foto: fotos.get(id) ?? null };
  });
}

/**
 * Completude OPERACIONAL (não mistura com custo). Itens aplicáveis variam pela natureza:
 * revenda não tem modo de preparo; preparação intermediária não exige foto oficial nem padrão de montagem.
 * @param {object|null} op ficha_operacional @param {{natureza: string, temFotoOficial: boolean}} ctx
 */
export function completudeOperacional(op, { natureza, temFotoOficial }) {
  const o = op ?? {};
  const itens = [];
  const add = (chave, rotulo, ok, como) => itens.push({ chave, rotulo, ok: !!ok, como });
  if (natureza !== "revenda") {
    add("etapas", "Modo de preparo", (o.etapas ?? []).length > 0, "Descreva as etapas na ordem em que a equipe executa.");
    add("tempo", "Tempo de preparo ativo", o.tempo_preparo_ativo_min != null, "Cronometre o preparo de um lote completo, sem contar descanso nem forno.");
  }
  add("armazenamento", "Armazenamento", !!o.armazenamento, "Onde e como guardar (ex.: refrigerado de 0 a 5 °C, pote com tampa).");
  add("validade", "Validade conferida", !!o.validade_texto && !!o.validade_validada_por, "Informe a validade usada pela loja e confirme como responsável.");
  add("alergenos", "Alérgenos conferidos", !!o.alergenos_verificados_por, "Liste os alérgenos dos ingredientes (rótulos dos fornecedores) e confirme.");
  if (natureza !== "preparacao") {
    add("montagem", "Padrão de montagem", !!o.padrao_montagem, "Como o produto deve chegar ao cliente: ordem das camadas, porção, embalagem.");
    add("foto", "Foto oficial", temFotoOficial, "Fotografe o produto montado no padrão, com fundo neutro.");
  }
  const ok = itens.filter((i) => i.ok).length;
  return { itens, ok, total: itens.length, pct: itens.length ? (ok / itens.length) * 100 : null, completa: ok === itens.length };
}

/**
 * Projeção da VISÃO DE PRODUÇÃO: só o que a cozinha precisa. Remove por construção qualquer campo de custo/preço/margem.
 * @param {{nome: string, natureza: string, rendimento: number, unidade_rendimento: string|null}} produto
 * @param {Array<object>} componentes de componentesDiretos() (têm custos — aqui são descartados)
 */
export function projetarProducao(produto, componentes, op, fotos = {}) {
  return {
    nome: produto.nome, natureza: produto.natureza,
    rendimento: produto.rendimento, unidade_rendimento: produto.unidade_rendimento ?? null,
    foto: fotos.oficial ?? null,
    composicao: componentes.filter((c) => c.ativo !== false).map((c) => ({
      nome: c.nome, tipo: c.tipo, quantidade: c.quantidade, unidade: c.unidade,
      peso_bruto: c.peso_bruto ?? null, peso_liquido: c.peso_liquido ?? null,
    })),
    etapas: (op?.etapas ?? []).map((e, i) => ({ ordem: i + 1, texto: e.texto, tempo_min: e.tempo_min ?? null, foto: fotos.etapas?.[e.id] ?? null })),
    tempos: { preparo_ativo_min: op?.tempo_preparo_ativo_min ?? null, descanso_min: op?.tempo_descanso_min ?? null, coccao_min: op?.tempo_coccao_min ?? null },
    dificuldade: op?.dificuldade ?? null,
    equipamentos: op?.equipamentos ?? [],
    parametros: op?.parametros ?? [],
    armazenamento: op?.armazenamento ?? null,
    validade: op?.validade_texto ? { texto: op.validade_texto, conferida: !!op.validade_validada_por, por: op.validade_validada_por ?? null, em: op.validade_validada_em ?? null } : null,
    alergenos: { lista: op?.alergenos ?? [], conferidos: !!op?.alergenos_verificados_por, por: op?.alergenos_verificados_por ?? null, em: op?.alergenos_verificados_em ?? null },
    padrao_montagem: op?.padrao_montagem ?? null,
    observacoes: op?.observacoes ?? null,
  };
}

const MASSA = { g: 1, kg: 1000 }; const VOLUME = { ml: 1, l: 1000 };

/**
 * Escalonamento de receita (SIMULAÇÃO; a receita original não muda).
 *   alvo.tipo = 'fator'   -> multiplica tudo por alvo.valor
 *   alvo.tipo = 'porcoes' -> rendimento novo em unidades/porções (receitas que rendem em unidades)
 *   alvo.tipo = 'peso'    -> rendimento novo em massa/volume, com alvo.unidade (converte g/kg, ml/l; nunca massa↔volume)
 * Avisos: itens em unidade inteira que ficam fracionados (ovo, lata) e a observação de que nem tudo escala linearmente
 * (fermento, sal, especiarias, tempo e temperatura de forno) — a proporcionalidade precisa ser confirmada pela cozinha.
 */
export function escalarReceita({ rendimento, unidade_rendimento, componentes }, alvo) {
  const r = Number(rendimento);
  if (!(r > 0)) throw erro("A receita precisa de rendimento válido para ser escalonada.");
  const v = Number(alvo?.valor);
  if (!(v > 0)) throw erro("Informe um valor maior que zero.");
  let fator;
  const ur = unidade_rendimento ?? "un";
  if (alvo.tipo === "fator") fator = v;
  else if (alvo.tipo === "porcoes") {
    if (MASSA[ur] || VOLUME[ur]) throw erro(`Esta receita rende em ${ur}: escalone por peso/volume.`);
    fator = v / r;
  } else if (alvo.tipo === "peso") {
    const tabela = MASSA[ur] ? MASSA : VOLUME[ur] ? VOLUME : null;
    if (!tabela) throw erro("Esta receita rende em unidades/porções: escalone por quantidade de porções.");
    const ua = alvo.unidade ?? ur;
    if (!tabela[ua]) throw erro(`Unidade incompatível: a receita rende em ${ur} e o alvo está em ${ua} (massa e volume não se convertem sem fator).`);
    fator = (v * tabela[ua]) / (r * tabela[ur]);
  } else throw erro("Tipo de escalonamento inválido.");

  const avisos = ["A proporcionalidade precisa ser confirmada pela cozinha: fermentos, sal, especiarias, tempos e temperaturas nem sempre escalam de forma linear."];
  const linhas = componentes.filter((c) => c.ativo !== false).map((c) => {
    const q = Number(c.quantidade) * fator;
    const inteira = ["un", "fatia", "porcao", "folha"].includes(c.unidade);
    const fracionada = inteira && Math.abs(q - Math.round(q)) > 1e-9;
    return { nome: c.nome, tipo: c.tipo, unidade: c.unidade, quantidade_original: Number(c.quantidade), quantidade: q, fracionada };
  });
  const fr = linhas.filter((l) => l.fracionada);
  if (fr.length) avisos.push(`${fr.length} item(ns) em unidade inteira ficaram fracionados (${fr.slice(0, 3).map((l) => l.nome).join(", ")}${fr.length > 3 ? "…" : ""}): arredonde com critério.`);
  return { fator, rendimento_original: r, rendimento: r * fator, unidade_rendimento: ur, linhas, avisos, simulacao: true };
}
