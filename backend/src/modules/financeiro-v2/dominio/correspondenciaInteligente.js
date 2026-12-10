// 06/12/2026 — CONCILIAÇÃO BANCÁRIA INTELIGENTE 2.0: sugestões EXPLICADAS nos dois sentidos (extrato → financeiro e
// financeiro → extrato), em cima do MESMO motor determinístico de extratoXPagamentos.js (mesma normalização de nomes, mesma
// leitura do histórico, mesma regra de favorecido). Não há segundo motor: aqui só se pontua, explica e ordena.
//
// Regras (sem IA, sem probabilidade):
//   • a PONTUAÇÃO ordena candidatos; ela não é chance de acerto e nunca decide sozinha o nível;
//   • o NÍVEL vem de evidências de IDENTIDADE (identificador, CPF/CNPJ, favorecido) + valor + data — valor e data sozinhos
//     nunca comprovam;
//   • dois candidatos igualmente bons → AMBÍGUA, por maior que seja a pontuação;
//   • RESTRIÇÕES de segurança eliminam o candidato (sentido oposto, identificador ou CPF/CNPJ incompatível, já vinculado,
//     estornado, outra unidade) — ele aparece como "bloqueado", com o motivo, e nunca como sugestão;
//   • a memória operacional (vínculos já CONFIRMADOS por uma pessoa) é evidência com origem; sozinha nunca comprova.
import { casaNome, documentoForte, palavrasDoNome, partesDoHistorico } from "./extratoXPagamentos.js";

export const NIVEL = Object.freeze({
  COMPROVADA: "COMPROVADA", PROVAVEL: "PROVAVEL", AMBIGUA: "AMBIGUA", DIVERGENTE: "DIVERGENTE", SEM_CORRESPONDENCIA: "SEM_CORRESPONDENCIA",
});
export const ROTULO_NIVEL = Object.freeze({
  COMPROVADA: "Comprovada", PROVAVEL: "Provável", AMBIGUA: "Ambígua", DIVERGENTE: "Divergente", SEM_CORRESPONDENCIA: "Sem correspondência",
});
export const TIPO_CANDIDATO = Object.freeze({ PAGAMENTO: "PAGAMENTO", OBRIGACAO: "OBRIGACAO", RECEBIVEL: "RECEBIVEL", LINHA_EXTRATO: "LINHA_EXTRATO" });

/** Pesos para ORDENAR (não são probabilidade). */
export const PESO = Object.freeze({
  IDENTIFICADOR: 50, DOCUMENTO_FISCAL: 35, FAVORECIDO: 25, MEMORIA: 20, VALOR_IGUAL: 25, VALOR_PROXIMO: 8, MESMA_DATA: 12, DATA_NA_JANELA: 6,
  MESMA_COMPETENCIA: 3, DATA_FORA_DA_JANELA: -10, VALOR_DIFERENTE: -10, FAVORECIDO_DIFERENTE: -10,
});
const TEXTO_EVIDENCIA = Object.freeze({
  IDENTIFICADOR: "Mesmo identificador (documento ou Pix) nos dois lados",
  DOCUMENTO_FISCAL: "Mesmo CPF/CNPJ nos dois lados",
  FAVORECIDO: "Favorecido do extrato confere com o fornecedor/descrição",
  MEMORIA: "Este favorecido já foi conciliado com este fornecedor antes (decisão confirmada)",
  VALOR_IGUAL: "Mesmo valor",
  VALOR_PROXIMO: "Valor muito próximo (até 1% ou R$ 1,00)",
  MESMA_DATA: "Mesma data",
  DATA_NA_JANELA: "Data dentro da janela de compensação",
  MESMA_COMPETENCIA: "Mesmo mês da competência",
  DATA_FORA_DA_JANELA: "Data distante",
  VALOR_DIFERENTE: "Valor diferente",
  FAVORECIDO_DIFERENTE: "Nome do favorecido não confere",
  PAGAMENTO_PARCIAL_POSSIVEL: "Pode ser pagamento parcial (o banco pagou menos que o saldo da conta)",
  PAGAMENTO_POR_TERCEIRO_POSSIVEL: "Valor e data conferem, mas quem recebeu não é o favorecido da conta: em vale (VR/VT) e pagamento operacional o valor pode ter sido pago a outra pessoa — conferir o comprovante (nada é associado automaticamente)",
});
const TEXTO_RESTRICAO = Object.freeze({
  SENTIDO_OPOSTO: "Sentido oposto (entrada × saída)",
  IDENTIFICADOR_INCOMPATIVEL: "Identificadores diferentes nos dois lados",
  DOCUMENTO_FISCAL_INCOMPATIVEL: "CPF/CNPJ diferentes nos dois lados",
  JA_VINCULADO: "Já está vinculado a outra linha do extrato",
  ESTORNADO: "Movimentação estornada ou anulada",
  OUTRA_UNIDADE: "Pertence a outra empresa/unidade",
  QUITADO: "Conta já quitada ou cancelada",
});

const UM_REAL_EM_CENTAVOS = 100;
const CEM_POR_CENTO = 100;
export const diasEntre = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const normalizar = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** CPF (11), CNPJ (14) e raiz de CNPJ (8 dígitos colados a um nome, como "61870548 FRANCISCO") encontrados num texto. */
export function documentosFiscaisDoTexto(texto) {
  const t = String(texto ?? "").replace(/(\d)[.\-/](?=\d)/g, "$1");
  const achados = new Set();
  for (const m of t.matchAll(/(?<!\d)(\d{14}|\d{11}|\d{8})(?!\d)/g)) achados.add(m[1]);
  return [...achados];
}
/** Dois conjuntos de documentos fiscais: IGUAL, INCOMPATIVEL ou null (sem como comparar). Raiz de 8 dígitos casa com CNPJ que começa por ela. */
export function compararDocumentosFiscais(a = [], b = []) {
  if (!a.length || !b.length) return null;
  const casa = (x, y) => x === y || (x.length === 8 && y.length === 14 && y.startsWith(x)) || (y.length === 8 && x.length === 14 && x.startsWith(y));
  if (a.some((x) => b.some((y) => casa(x, y)))) return "IGUAL";
  // Só é incompatível quando os dois lados têm documento COMPLETO do mesmo tipo (CPF×CPF ou CNPJ×CNPJ) e nenhum casa.
  const completos = (l) => l.filter((x) => x.length === 11 || x.length === 14);
  const ca = completos(a); const cb = completos(b);
  if (ca.some((x) => cb.some((y) => y.length === x.length))) return "INCOMPATIVEL";
  return null;
}

/** Chave de memória do favorecido: as palavras significativas do nome, ordenadas (mesma normalização do motor). */
export const chaveDoFavorecido = (nome) => palavrasDoNome(nome).sort().join(" ");

/** Alvo a partir de uma linha do extrato (o que se procura do lado financeiro). */
export function alvoDaLinha(l) {
  const partes = partesDoHistorico(l.historico);
  const favorecido = l.favorecido ?? partes.favorecido ?? null;
  return {
    tipo: TIPO_CANDIDATO.LINHA_EXTRATO, id: l.propostaId ?? l.id ?? null, sentido: l.sentido, valorCentavos: Math.abs(l.valorCentavos), data: l.data,
    favorecido, palavras: palavrasDoNome(favorecido ?? l.historico ?? ""),
    identificadores: [partes.endToEndId, documentoForte(partes.documento) ? partes.documento : null].filter(Boolean).map(normalizar),
    documentosFiscais: documentosFiscaisDoTexto(`${favorecido ?? ""} ${l.historico ?? ""}`),
  };
}

/**
 * Avalia UM candidato contra o alvo. `c` = { id, tipo, sentido, valorCentavos, data, descricao, nomes[], documentos[],
 * documentosFiscais[], competencia, jaVinculado, estornado, outraUnidade, quitado, contraparteId, saldoCentavos }.
 * `opcoes.memoria` = Map(chaveDoFavorecido → [{ contraparteId, origem }]).
 */
export function avaliarCandidato(alvo, c, opcoes = {}) {
  const titulo = c.tipo === TIPO_CANDIDATO.OBRIGACAO || c.tipo === TIPO_CANDIDATO.RECEBIVEL;
  // Janela (dias = data do alvo − data do candidato). Título × banco: o banco costuma pagar até 10 dias antes ou 45 depois do vencimento.
  const largo = titulo || opcoes.alvoEhTitulo;
  const { antesDias = largo ? (opcoes.alvoEhTitulo ? 45 : 10) : 5, depoisDias = largo ? (opcoes.alvoEhTitulo ? 10 : 45) : 2 } = opcoes;
  const favoraveis = []; const contrarias = []; const restricoes = [];
  const a = (lista, codigo, extra = {}) => lista.push({ codigo, texto: TEXTO_EVIDENCIA[codigo] ?? TEXTO_RESTRICAO[codigo] ?? codigo, peso: PESO[codigo] ?? 0, ...extra });
  // ── restrições de segurança ──
  if (c.sentido && alvo.sentido && c.sentido !== alvo.sentido) a(restricoes, "SENTIDO_OPOSTO");
  if (c.jaVinculado) a(restricoes, "JA_VINCULADO");
  if (c.estornado) a(restricoes, "ESTORNADO");
  if (c.outraUnidade) a(restricoes, "OUTRA_UNIDADE");
  if (c.quitado) a(restricoes, "QUITADO");
  const idsCand = (c.documentos ?? []).filter(Boolean).map(normalizar);
  const idsAlvo = alvo.identificadores ?? [];
  const idIgual = idsAlvo.length && idsCand.some((d) => idsAlvo.includes(d));
  if (idIgual) a(favoraveis, "IDENTIFICADOR");
  else if (idsAlvo.length && idsCand.length && idsCand.some(documentoForte)) a(restricoes, "IDENTIFICADOR_INCOMPATIVEL");
  const fiscal = compararDocumentosFiscais(alvo.documentosFiscais ?? [], c.documentosFiscais ?? []);
  if (fiscal === "IGUAL") a(favoraveis, "DOCUMENTO_FISCAL");
  if (fiscal === "INCOMPATIVEL") a(restricoes, "DOCUMENTO_FISCAL_INCOMPATIVEL");
  // ── nome (a MESMA regra do motor do extrato) ──
  const nomeCasa = casaNome(alvo.palavras ?? [], { descricao: c.descricao ?? "", nomes: c.nomes ?? [] });
  if (nomeCasa) a(favoraveis, "FAVORECIDO");
  else if ((alvo.palavras ?? []).length && palavrasDoNome([c.descricao, ...(c.nomes ?? [])].join(" ")).length && !idIgual && fiscal !== "IGUAL") a(contrarias, "FAVORECIDO_DIFERENTE");
  // Memória: o favorecido do EXTRATO já foi vinculado a esta CONTRAPARTE antes (vale nos dois sentidos da busca).
  const favorecidoDoExtrato = opcoes.alvoEhTitulo ? c.favorecido : alvo.favorecido;
  const contraparteDoTitulo = opcoes.alvoEhTitulo ? alvo.contraparteId : c.contraparteId;
  const memoria = !nomeCasa && contraparteDoTitulo && favorecidoDoExtrato ? (opcoes.memoria?.get(chaveDoFavorecido(favorecidoDoExtrato)) ?? []).find((m) => m.contraparteId === contraparteDoTitulo) : null;
  if (memoria) a(favoraveis, "MEMORIA", { origem: memoria.origem ?? null });
  // ── valor ──
  const valorCand = titulo ? (c.saldoCentavos ?? c.valorCentavos) : c.valorCentavos;
  const diferencaCentavos = alvo.valorCentavos - valorCand;
  if (diferencaCentavos === 0) a(favoraveis, "VALOR_IGUAL");
  // Tolerância em inteiros (sem ponto flutuante): até R$ 1,00 ou até 1% do valor.
  else if (Math.abs(diferencaCentavos) <= UM_REAL_EM_CENTAVOS || Math.abs(diferencaCentavos) * CEM_POR_CENTO <= valorCand) a(favoraveis, "VALOR_PROXIMO");
  else if ((titulo && alvo.valorCentavos < valorCand) || (opcoes.alvoEhTitulo && valorCand < alvo.valorCentavos)) a(favoraveis, "PAGAMENTO_PARCIAL_POSSIVEL", { peso: 0 });
  else a(contrarias, "VALOR_DIFERENTE");
  // ── data (banco × registro: + = registro antes do banco) ──
  const diferencaDias = c.data && alvo.data ? diasEntre(c.data, alvo.data) : null;
  if (diferencaDias === 0) a(favoraveis, "MESMA_DATA");
  else if (diferencaDias !== null && diferencaDias >= -depoisDias && diferencaDias <= antesDias) a(favoraveis, "DATA_NA_JANELA");
  else if (diferencaDias !== null) a(contrarias, "DATA_FORA_DA_JANELA");
  if (titulo && c.competencia && alvo.data && c.competencia === alvo.data.slice(0, 7)) a(favoraveis, "MESMA_COMPETENCIA");
  if (opcoes.alvoEhTitulo && alvo.competencia && c.data && alvo.competencia === c.data.slice(0, 7)) a(favoraveis, "MESMA_COMPETENCIA");
  // Pagamento por terceiro: só informativo (peso 0), nunca altera nível nem cria relação entre favorecidos.
  if (titulo && diferencaCentavos === 0 && contrarias.some((e) => e.codigo === "FAVORECIDO_DIFERENTE") && /\b(vale|vr|vt|transporte|refeic|alimentac|entregador|diaria|freela)/.test(normalizar(`${c.descricao ?? ""} ${(c.nomes ?? []).join(" ")}`))) a(favoraveis, "PAGAMENTO_POR_TERCEIRO_POSSIVEL", { peso: 0 });
  const pontuacao = Math.max(0, Math.min(100, [...favoraveis, ...contrarias].reduce((s, e) => s + e.peso, 0)));
  const identidade = favoraveis.some((e) => ["IDENTIFICADOR", "DOCUMENTO_FISCAL", "FAVORECIDO"].includes(e.codigo));
  const naJanela = favoraveis.some((e) => e.codigo === "MESMA_DATA" || e.codigo === "DATA_NA_JANELA");
  return {
    id: c.id, tipo: c.tipo, pontuacao, favoraveis, contrarias, restricoes, bloqueado: restricoes.length > 0,
    diferencaCentavos, diferencaDias, identidade, memoria: Boolean(memoria), valorIgual: diferencaCentavos === 0, naJanela,
  };
}

/**
 * Camada de ordenação (NÃO muda o nível): identidade + valor exato + data compatível > valor exato + data compatível > o resto.
 * Saldo em aberto exato pesa mais que "pode ser pagamento parcial" (parcial é hipótese; o saldo exato é fato conferível).
 */
const camada = (x) => (x.identidade && x.valorIgual && x.naJanela ? 0 : x.valorIgual && x.naJanela ? 1 : 2);
const porRelevancia = (x, y) => camada(x) - camada(y) || y.pontuacao - x.pontuacao || Math.abs(x.diferencaCentavos) - Math.abs(y.diferencaCentavos) || Math.abs(x.diferencaDias ?? 999) - Math.abs(y.diferencaDias ?? 999);

/**
 * Sugestões para UM alvo: nível (com motivo), candidatos ordenados com as evidências e os bloqueados com o motivo.
 * O nível segue as mesmas regras do motor do extrato; a pontuação só ordena.
 */
export function sugerir(alvo, candidatos, opcoes = {}) {
  const { limite = 8 } = opcoes;
  const avaliados = candidatos.map((c) => ({ ...avaliarCandidato(alvo, c, opcoes), candidato: c }));
  const livres = avaliados.filter((x) => !x.bloqueado).sort(porRelevancia);
  const bloqueados = avaliados.filter((x) => x.bloqueado && (x.valorIgual || x.identidade)).sort(porRelevancia);
  const fortes = livres.filter((x) => x.identidade && x.valorIgual && x.naJanela);
  const mesmoValor = livres.filter((x) => x.valorIgual && x.naJanela);
  let nivel; let motivo; let principal = null;
  if (fortes.length === 1 && mesmoValor.length === 1) {
    nivel = NIVEL.COMPROVADA; principal = fortes[0];
    motivo = `Um único candidato com ${principal.favoraveis.filter((e) => ["IDENTIFICADOR", "DOCUMENTO_FISCAL", "FAVORECIDO"].includes(e.codigo)).map((e) => e.texto.toLowerCase()).join(" e ")}, mesmo valor e data compatível.`;
  } else if (fortes.length === 1) {
    nivel = NIVEL.PROVAVEL; principal = fortes[0];
    motivo = `Favorecido e valor conferem, mas há outro(s) ${mesmoValor.length - 1} registro(s) do mesmo valor na janela: conferir antes de vincular.`;
  } else if (fortes.length > 1) {
    nivel = NIVEL.AMBIGUA; motivo = `${fortes.length} candidatos com o mesmo favorecido e o mesmo valor: escolher qual é (ou se há registro em dobro).`;
  } else if (mesmoValor.length === 1) {
    nivel = NIVEL.PROVAVEL; principal = mesmoValor[0];
    motivo = principal.memoria ? "Mesmo valor e data, e este favorecido já foi conciliado com este fornecedor antes. Conferir o comprovante." : "Só valor e data conferem: sem favorecido ou identificador que comprove. Conferir o comprovante.";
  } else if (mesmoValor.length > 1) {
    nivel = NIVEL.AMBIGUA; motivo = `${mesmoValor.length} registros com o mesmo valor na janela e nada que diferencie: valor e data não comprovam qual é.`;
  } else if (livres.some((x) => x.identidade)) {
    nivel = NIVEL.DIVERGENTE; motivo = "O favorecido confere, mas o valor ou a data não: pode ser parcial, agrupado, com juros ou outro pagamento.";
  } else {
    nivel = NIVEL.SEM_CORRESPONDENCIA; motivo = livres.length ? "Nenhum candidato com valor e identidade compatíveis; os listados são só aproximações." : "Nenhum candidato compatível.";
  }
  const relevantes = livres.filter((x) => x.pontuacao > 0 || x.valorIgual || x.identidade);
  const mostrar = relevantes.slice(0, limite);
  return {
    nivel, rotulo: ROTULO_NIVEL[nivel], motivo, principalId: principal?.id ?? null,
    sugestoes: mostrar.map(({ candidato, ...x }) => ({ ...x, candidato, principal: principal?.id === x.id })),
    outrosCandidatos: Math.max(0, relevantes.length - mostrar.length),
    bloqueados: bloqueados.slice(0, 5).map(({ candidato, ...x }) => ({ id: x.id, tipo: x.tipo, restricoes: x.restricoes, candidato })),
    aviso: "A pontuação só ordena os candidatos: não é probabilidade de acerto. Valor e data sozinhos não comprovam.",
  };
}

/**
 * Combinações EXATAS de itens cuja soma é o valor do alvo (pagamento agrupado ou várias contas numa saída). Busca limitada:
 * no máximo `maxPool` itens (os mais relevantes), `maxItens` por combinação, `maxPassos` passos e `maxResultados` resultados.
 * Diferença não identificada nunca é "completada": só soma exata entra.
 */
export function combinacoesComSoma(alvoCentavos, itens, opcoes = {}) {
  const { maxItens = 6, maxPool = 16, maxResultados = 5, maxPassos = 40000 } = opcoes;
  const pool = itens.filter((i) => i.valorCentavos > 0 && i.valorCentavos < alvoCentavos).slice(0, maxPool).sort((a, b) => b.valorCentavos - a.valorCentavos);
  const sufixo = []; let acc = 0;
  for (let i = pool.length - 1; i >= 0; i -= 1) { acc += pool[i].valorCentavos; sufixo[i] = acc; }
  const achadas = []; let passos = 0; let limiteAtingido = false;
  const ir = (i, soma, escolhidos) => {
    if (achadas.length >= maxResultados) return;
    if (++passos > maxPassos) { limiteAtingido = true; return; }
    if (soma === alvoCentavos && escolhidos.length >= 2) { achadas.push([...escolhidos]); return; }
    if (i >= pool.length || soma > alvoCentavos || escolhidos.length >= maxItens || soma + sufixo[i] < alvoCentavos) return;
    escolhidos.push(pool[i]); ir(i + 1, soma + pool[i].valorCentavos, escolhidos); escolhidos.pop();
    ir(i + 1, soma, escolhidos);
  };
  ir(0, 0, []);
  return {
    combinacoes: achadas.map((g) => ({ ids: g.map((x) => x.id), itens: g, somaCentavos: g.reduce((s, x) => s + x.valorCentavos, 0), diferencaCentavos: 0 })),
    limiteAtingido, consideradas: pool.length, passos: Math.min(passos, maxPassos),
  };
}

const RE_ESTORNO = /ESTORNO|DEVOLU|DEV\s*PIX|DEVPIX|CRD\s*DEV|REVERS/i;
const RE_TRANSFERENCIA = /TRANSFERENCIA ENTRE CONTAS|TRANSF\.?\s*ENTRE|\bTEF\b|TRANSFERENCIA TEF|APLICACAO|RESGATE/i;

/**
 * Pares de mesmo valor e sentidos opostos (estorno/devolução, transferência, ou só "mesmo valor") e transferências sem par.
 * Nada é presumido: a titularidade da outra conta NUNCA é deduzida e nenhum par vira receita, despesa ou contrapartida.
 * Indexado por valor (sem comparação de todos com todos).
 */
export function paresDeTransferenciaEEstorno(linhas, opcoes = {}) {
  const { janelaDias = 3, maxPares = 200 } = opcoes;
  const entradasPorValor = new Map();
  for (const l of linhas) if (l.sentido === "ENTRADA") entradasPorValor.set(l.valorCentavos, [...(entradasPorValor.get(l.valorCentavos) ?? []), l]);
  const usadas = new Set(); const pares = [];
  const saidas = linhas.filter((l) => l.sentido === "SAIDA").sort((a, b) => a.data.localeCompare(b.data));
  for (const s of saidas) {
    if (pares.length >= maxPares) break;
    const cands = (entradasPorValor.get(s.valorCentavos) ?? []).filter((e) => !usadas.has(e.propostaId ?? e.id) && Math.abs(diasEntre(s.data, e.data)) <= janelaDias);
    if (!cands.length) continue;
    const ps = palavrasDoNome(s.favorecido ?? s.historico ?? "");
    const pontuar = (e) => (RE_ESTORNO.test(`${e.historico} ${s.historico}`) ? 4 : 0) + (RE_TRANSFERENCIA.test(`${e.historico} ${s.historico}`) ? 2 : 0)
      + (palavrasDoNome(e.favorecido ?? e.historico ?? "").some((w) => ps.includes(w)) ? 2 : 0) + (e.data === s.data ? 1 : 0);
    const e = [...cands].sort((a, b) => pontuar(b) - pontuar(a) || Math.abs(diasEntre(s.data, a.data)) - Math.abs(diasEntre(s.data, b.data)))[0];
    const texto = `${e.historico} ${s.historico}`;
    const tipo = RE_ESTORNO.test(texto) ? "ESTORNO_OU_DEVOLUCAO" : RE_TRANSFERENCIA.test(texto) ? "TRANSFERENCIA" : "MESMO_VALOR";
    const evidencias = ["VALOR_IGUAL", e.data === s.data ? "MESMA_DATA" : "DATA_PROXIMA"];
    if (palavrasDoNome(e.favorecido ?? e.historico ?? "").some((w) => ps.includes(w))) evidencias.push("MESMO_FAVORECIDO");
    if (tipo === "ESTORNO_OU_DEVOLUCAO") evidencias.push("HISTORICO_DE_ESTORNO");
    if (tipo === "TRANSFERENCIA") evidencias.push("HISTORICO_DE_TRANSFERENCIA");
    // Mesmo valor sem nenhum outro indício é coincidência possível: listado como fraco, nunca como par confirmado.
    const forca = tipo === "MESMO_VALOR" && !evidencias.includes("MESMO_FAVORECIDO") ? "FRACO" : "INDICIO";
    usadas.add(e.propostaId ?? e.id);
    pares.push({ tipo, forca, saida: s, entrada: e, diferencaDias: diasEntre(s.data, e.data), evidencias });
  }
  const pareadas = new Set(pares.flatMap((p) => [p.saida.propostaId ?? p.saida.id, p.entrada.propostaId ?? p.entrada.id]));
  const transferenciasSemPar = linhas.filter((l) => RE_TRANSFERENCIA.test(l.historico ?? "") && !pareadas.has(l.propostaId ?? l.id))
    .map((l) => ({ linha: l, aviso: "Transferência sem par nesta conta: a conta de origem/destino não está identificada (não é presumida)." }));
  return { pares, transferenciasSemPar, aviso: "Pares são indícios: a titularidade da outra conta não é presumida e nada vira receita, despesa ou contrapartida." };
}

/**
 * Memória operacional DERIVADA de vínculos já confirmados por pessoas (nada novo é gravado): favorecido do extrato → contrapartes
 * a que ele já foi vinculado, com a origem (linha, data, quem). Escopo: as linhas recebidas (uma unidade por vez).
 */
export function memoriaDeFavorecidos(vinculos) {
  const m = new Map();
  for (const v of vinculos) {
    const chave = chaveDoFavorecido(v.favorecido ?? "");
    if (!chave || !v.contraparteId) continue;
    const lista = m.get(chave) ?? [];
    if (!lista.some((x) => x.contraparteId === v.contraparteId)) lista.push({ contraparteId: v.contraparteId, origem: v.origem ?? null });
    m.set(chave, lista);
  }
  // Favorecido ligado a muitas contrapartes (intermediário/pagador genérico, ex.: conta que paga por vários) NÃO é memória: não ensina nada.
  for (const [k, lista] of m) if (lista.length > LIMITE_CONTRAPARTES_NA_MEMORIA) m.delete(k);
  return m;
}
export const LIMITE_CONTRAPARTES_NA_MEMORIA = 3;

/** Candidato a partir de uma linha do extrato (busca financeiro → extrato). */
export function candidatoDaLinha(l) {
  const partes = partesDoHistorico(l.historico);
  return {
    id: l.propostaId, tipo: TIPO_CANDIDATO.LINHA_EXTRATO, sentido: l.sentido, valorCentavos: l.valorCentavos, data: l.data, descricao: l.historico ?? "",
    favorecido: l.favorecido ?? partes.favorecido ?? null, nomes: [l.favorecido].filter(Boolean),
    documentos: [partes.endToEndId, documentoForte(partes.documento) ? partes.documento : null].filter(Boolean), documentosFiscais: documentosFiscaisDoTexto(`${l.favorecido ?? ""} ${l.historico ?? ""}`),
    jaVinculado: ["CONCILIADA", "REGISTRADA_CONCILIADA", "DESCARTADA"].includes(l.situacao), situacao: l.situacao, classe: l.classe ?? null,
  };
}
/** Alvo a partir de uma conta a pagar / a receber (busca financeiro → extrato): o valor procurado é o SALDO em aberto. */
export function alvoDoTitulo(t) {
  const nome = [t.contraparteNome, t.descricao].filter(Boolean).join(" ");
  return {
    tipo: t.tipo, id: t.id, sentido: t.sentido, valorCentavos: t.saldoCentavos ?? t.valorCentavos, data: t.vencimento ?? t.data ?? null, competencia: t.competencia ?? null,
    favorecido: t.contraparteNome ?? null, contraparteId: t.contraparteId ?? null, palavras: palavrasDoNome(nome),
    identificadores: [t.identificador].filter((x) => documentoForte(x)).map(normalizar), documentosFiscais: documentosFiscaisDoTexto(`${nome} ${t.identificador ?? ""}`),
  };
}
/** Candidato a partir de uma movimentação registrada (pagamento manual, MOVA, baixa) com os nomes das contas que ela paga. */
export function candidatoDeMovimentacao(m, { nomes = [], contraparteId = null } = {}) {
  return {
    id: m.id, tipo: TIPO_CANDIDATO.PAGAMENTO, sentido: m.sentido, valorCentavos: m.valorCentavos, data: m.dataEfetiva ?? m.data, descricao: m.descricao ?? "",
    nomes, contraparteId, documentos: [m.fonte?.idExterno].filter(Boolean), documentosFiscais: documentosFiscaisDoTexto(`${m.descricao ?? ""} ${nomes.join(" ")}`),
    jaVinculado: (m.situacaoConciliacao ?? "NAO_CONCILIADA") !== "NAO_CONCILIADA", estornado: m.situacao && m.situacao !== "VALIDA",
  };
}
