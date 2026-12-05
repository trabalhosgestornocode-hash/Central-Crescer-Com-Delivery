// Centro de Importações 3.0 — LÓGICA PURA (sem DOM, sem rede). Uma área para todas as fontes da empresa:
//   1) selecionar todos os relatórios → o SERVIDOR identifica cada um pelo conteúdo (fonte, relatório, período, lojas);
//   2) analisar → prévia de cada arquivo, uma de cada vez (nunca dois processamentos pesados juntos no servidor de 512 MB);
//   3) aplicar as atualizações SEGURAS → confirma e aplica só o que não depende de decisão; o resto vira pendência explicada.
// Regras: nada é decidido por suposição; nenhum valor financeiro é calculado aqui (só contagens que o servidor devolveu);
// divergência técnica (anotação de fuso) nunca aparece como problema financeiro.

export const ESTADO = Object.freeze({
  NA_FILA: "NA_FILA", IDENTIFICANDO: "IDENTIFICANDO", IDENTIFICADO: "IDENTIFICADO", NAO_RECONHECIDO: "NAO_RECONHECIDO",
  ANALISANDO: "ANALISANDO", ANALISADO: "ANALISADO", CONFIRMANDO: "CONFIRMANDO", APLICANDO: "APLICANDO",
  APLICADO: "APLICADO", JA_ESTAVA: "JA_ESTAVA", PENDENTE: "PENDENTE", ERRO: "ERRO", CANCELADO: "CANCELADO",
});
// Estados que o operador vê (05/12): Aguardando envio → Enviando → Na fila → Analisando → Recebido/Pronto para aplicar →
// Aplicando → Aplicado / Aplicado parcialmente; ou Requer atenção, Falha recuperável, Cancelado.
export const ROTULO = Object.freeze({
  NA_FILA: "Aguardando envio", IDENTIFICANDO: "Enviando…", IDENTIFICADO: "Na fila", NAO_RECONHECIDO: "Requer atenção",
  ANALISANDO: "Analisando…", ANALISADO: "Pronto para aplicar", CONFIRMANDO: "Aplicando…", APLICANDO: "Aplicando…",
  APLICADO: "Aplicado", JA_ESTAVA: "Aplicado (já estava no Financeiro)", PENDENTE: "Requer atenção", ERRO: "Falha recuperável", CANCELADO: "Cancelado",
});
/** Rótulo do item, considerando o resultado (arquivo com erro = requer atenção; iFood com retidos = aplicado parcialmente). */
export function rotuloDe(it) {
  if (it.estado === ESTADO.ANALISADO && it.decisao?.decisao === "ERRO") return "Requer atenção";
  if (it.estado === ESTADO.ANALISADO && it.retomado && !it.decisao) return "Recebido";
  if (it.estado === ESTADO.APLICADO && (it.aplicacao?.parcial || it.aplicacao?.retidos?.length)) return "Aplicado parcialmente";
  if (it.estado === ESTADO.APLICADO && it.aplicacao?.soConferencia) return "Recebido para conferência";
  return ROTULO[it.estado] ?? it.estado;
}
/** Tom visual do estado (cor do selo). */
export function tomDe(it) {
  const r = rotuloDe(it);
  return r === "Requer atenção" ? "alerta" : r === "Falha recuperável" ? "erro" : r.startsWith("Aplicado") ? "ok" : r === "Cancelado" ? "neutro" : EM_ANDAMENTO.has(it.estado) ? "andamento" : "info";
}
/** Nome comercial da loja (configuração da unidade); sem nome, o início do id oficial. */
export const nomeDaLoja = (id, nomes = {}) => {
  if (nomes?.[id]) return nomes[id];
  const t = String(id ?? "").trim();
  if (!t) return "Loja sem identificação";
  return /^[0-9a-f-]{20,}$/i.test(t) ? `Loja ${t.slice(0, 8)}` : /^\d+$/.test(t) ? `Loja ${t}` : t.replace(/^\d+\s+-\s+/, "");
};
/** O arquivo ainda está SÓ no navegador (se sair da tela, precisa ser escolhido de novo). */
export const soNoNavegador = (it) => !it.importacaoId && [ESTADO.NA_FILA, ESTADO.IDENTIFICANDO, ESTADO.IDENTIFICADO, ESTADO.ANALISANDO].includes(it.estado);
const EM_ANDAMENTO = new Set([ESTADO.IDENTIFICANDO, ESTADO.ANALISANDO, ESTADO.CONFIRMANDO, ESTADO.APLICANDO]);
export const emAndamento = (it) => EM_ANDAMENTO.has(it.estado);

/** Nome simples da fonte (o operador não precisa conhecer SWF 03, 45 e 76). */
export const NOME_DA_FONTE = Object.freeze({ IFOOD: "iFood", SAIPOS: "SAIPOS", OUTRO: "Sistema da loja", UNICRED: "Banco (Unicred)", STONE: "Stone", FOODY: "Foody" });
export const NOME_DO_RELATORIO = Object.freeze({
  SWF_PAGAMENTOS: "SWF — vendas por forma de pagamento", SWF_ANALISE_FATURAMENTO: "SWF — faturamento por dia", SWF_CANAIS: "SWF — vendas por canal",
  SWF_SANGRIAS: "SWF — sangrias", IFOOD_CONCILIACAO: "iFood — conciliação financeira", NOVENTA_E_NOVE_FOOD_RELATORIO: "99Food — relatório da loja",
  UNICRED_EXTRATO: "Extrato bancário Unicred", SAIPOS_VENDAS: "SAIPOS — vendas por pedido", SAIPOS_MOVIMENTOS_CAIXA: "SAIPOS — movimentos de caixa",
  SAIPOS_FORMAS_PAGAMENTO: "SAIPOS — formas de pagamento", STONE_VENDAS: "Stone — vendas",
});
export const nomeDoRelatorio = (t) => NOME_DO_RELATORIO[t] ?? t ?? "Relatório";
const fonteVisivel = (t) => (t?.startsWith("SWF_") ? "SWF" : t === "NOVENTA_E_NOVE_FOOD_RELATORIO" ? "99Food" : t?.startsWith("IFOOD") ? "iFood" : t?.startsWith("UNICRED") ? "Banco" : t?.startsWith("SAIPOS") ? "SAIPOS" : t?.startsWith("STONE") ? "Stone" : "Outro");
export { fonteVisivel };

/**
 * Para onde vai a aplicação depois de gravar a importação:
 *  - PROPOSTAS: o fluxo geral (gerar → aprovar e aplicar as prontas);
 *  - IFOOD: conferência da conciliação do iFood (o servidor retém o que depende de classificação);
 *  - DECISAO: pede decisão humana específica (loja da 99Food; conciliação do extrato) — vira pendência com o caminho.
 */
// SWF_SANGRIAS: o lançamento das sangrias é escolha humana (quais retiradas, em qual competência) na tela Sangrias do SWF.
export const DESTINO = Object.freeze({ IFOOD_CONCILIACAO: "IFOOD", NOVENTA_E_NOVE_FOOD_RELATORIO: "DECISAO", UNICRED_EXTRATO: "DECISAO", SWF_SANGRIAS: "DECISAO" });
export const destinoDe = (t) => DESTINO[t] ?? "PROPOSTAS";
const TELA_DA_DECISAO = Object.freeze({ SWF_SANGRIAS: { rota: "sangrias", rotulo: "Abrir as Sangrias do SWF" }, NOVENTA_E_NOVE_FOOD_RELATORIO: { rota: "noventa-e-nove-food", rotulo: "Abrir a 99Food" }, UNICRED_EXTRATO: { rota: "conciliacao-bancaria", rotulo: "Abrir a Conciliação bancária" }, IFOOD_CONCILIACAO: { rota: "ifood", rotulo: "Abrir a Central iFood" } });
export const telaDaDecisao = (t) => TELA_DA_DECISAO[t] ?? { rota: "conferencias", rotulo: "Abrir a Central de Conferências" };

export const LIMITE_ARQUIVO = 5 * 1024 * 1024;

/** Item novo: nada foi enviado. */
export function novoItem(arquivo, indice) {
  return {
    id: `u${indice}`, arquivo, nome: arquivo.name, tamanho: arquivo.size, estado: ESTADO.NA_FILA,
    identificacao: null, tipoRelatorio: null, fonte: null, periodoInicio: null, periodoFim: null, origemDoPeriodo: null, lojas: [], competencias: [],
    jaRecebido: null, importacoesNoPeriodo: [], importacaoId: null, impressaoPrevia: null, previa: null, decisao: null,
    aplicadas: 0, restantes: null, mensagem: "", motivos: [], aplicacao: null,
  };
}

/** Validação local antes de mandar ao servidor (o servidor confere de novo). */
export function recusaLocal(it) {
  if (!it.tamanho) return "Arquivo vazio.";
  if (it.tamanho > LIMITE_ARQUIVO) return "Arquivo maior que 5 MiB: o servidor não aceita. Gere o relatório por loja ou em períodos menores (por exemplo, por quinzena).";
  return null;
}

/** Resposta de /importacao/identificar → item. */
export function aplicarIdentificacao(it, r) {
  it.identificacao = r;
  it.motivos = r.motivos ?? [];
  if (r.situacao !== "IDENTIFICADO" || !r.identificado) { it.estado = ESTADO.NAO_RECONHECIDO; it.mensagem = r.situacao === "AMBIGUO" ? "Mais de um relatório confere com este arquivo: escolha qual é." : "Não é um relatório que o Financeiro importa (ou o layout mudou)."; return it; }
  const i = r.identificado;
  Object.assign(it, { estado: ESTADO.IDENTIFICADO, tipoRelatorio: i.tipoRelatorio, fonte: i.fonte, periodoInicio: i.periodoInicio, periodoFim: i.periodoFim, origemDoPeriodo: i.origemDoPeriodo, lojas: i.lojas ?? [], competencias: i.competencias ?? [], jaRecebido: r.jaRecebido ?? null, importacoesNoPeriodo: r.importacoesNoPeriodo ?? [] });
  it.mensagem = r.jaRecebido?.length ? "Este mesmo arquivo já foi recebido antes: nada será duplicado." : "";
  return it;
}

/**
 * Período que falta (o SWF 76 não imprime período): usa o período dos outros relatórios SWF do MESMO lote quando todos
 * concordam. Sem consenso, fica para o operador informar (nunca adivinhado).
 */
export function completarPeriodos(itens) {
  const swf = itens.filter((i) => i.tipoRelatorio?.startsWith("SWF_") && i.periodoInicio && i.origemDoPeriodo === "DOCUMENTO");
  const periodos = [...new Set(swf.map((i) => `${i.periodoInicio}|${i.periodoFim}`))];
  for (const it of itens) {
    if (it.estado !== ESTADO.IDENTIFICADO || it.periodoInicio) continue;
    if (it.tipoRelatorio?.startsWith("SWF_") && periodos.length === 1) {
      [it.periodoInicio, it.periodoFim] = periodos[0].split("|");
      it.origemDoPeriodo = "DO_LOTE";
      it.competencias = [it.periodoInicio.slice(0, 7)];
    }
  }
  return itens;
}
export const precisaDePeriodo = (it) => it.estado === ESTADO.IDENTIFICADO && !(it.periodoInicio && it.periodoFim);

/** Ordem de processamento: relatórios que servem de referência para outros primeiro (o 45 antes do 76), o arquivo grande do iFood por último. */
const ORDEM = ["SWF_ANALISE_FATURAMENTO", "SWF_PAGAMENTOS", "SWF_SANGRIAS", "SWF_CANAIS", "SAIPOS_VENDAS", "SAIPOS_FORMAS_PAGAMENTO", "SAIPOS_MOVIMENTOS_CAIXA", "NOVENTA_E_NOVE_FOOD_RELATORIO", "UNICRED_EXTRATO", "IFOOD_CONCILIACAO"];
export const ordemDeProcessamento = (itens) => [...itens].sort((a, b) => (ORDEM.indexOf(a.tipoRelatorio) + 1 || 99) - (ORDEM.indexOf(b.tipoRelatorio) + 1 || 99) || (a.tamanho ?? 0) - (b.tamanho ?? 0));

// Divergências que NÃO mudam nada no Financeiro: aviso para conferência, não bloqueiam a aplicação segura.
const SO_AVISO = new Set(["ESTABELECIMENTO_NAO_VERIFICADO", "PERIODO_DO_DOCUMENTO"]);
// iFood: lançamento sem classificação NÃO impede gravar — a aplicação da conciliação retém só ele e o ciclo de repasse dele
// (PR #306); a classificação é feita depois, na Central iFood da loja.
// 05/12 (pedido do dono: não bloquear o relatório inteiro quando há registros independentes e seguros):
//  - Sangrias do SWF: retirada sem regra (adiantamento, transferência, a classificar) vira proposta que AGUARDA classificação na
//    Central de Conferências; as retiradas reconhecidas seguem. Divergência de subtotal/total continua bloqueando.
//  - 99Food: o repasse que não fecha com vendas − taxas − comissões − marketing é pendência DO REPASSE. Gravar não lança nada; na
//    aplicação (tela da 99Food) a diferença continua exigindo aceite explícito e fica como pendência, sem lançamento compensatório.
//    Linha de venda que não fecha (médio × quantidade) continua bloqueando.
const SO_AVISO_POR_RELATORIO = Object.freeze({
  IFOOD_CONCILIACAO: new Set(["VALOR_A_CLASSIFICAR"]),
  SWF_SANGRIAS: new Set(["VALOR_A_CLASSIFICAR"]),
  NOVENTA_E_NOVE_FOOD_RELATORIO: new Set(["TOTAL_NAO_CONFERE"]),
});
const ehAviso = (codigo, tipo) => SO_AVISO.has(codigo) || !!SO_AVISO_POR_RELATORIO[tipo]?.has(codigo);

/**
 * Decide o que é seguro a partir da prévia do SERVIDOR:
 *  ERRO      → o arquivo tem erro: nada entra;
 *  JA_ESTAVA → nenhum registro novo nem alteração real (reimportação): nada a fazer;
 *  SEGURO    → só registros novos (e avisos sem efeito): pode gravar e aplicar;
 *  DECISAO   → há alteração real, ausência ou divergência: os novos PODEM entrar, mas só com o aceite do operador (o que já está
 *              gravado não é regravado); fica na Central de Pendências com a explicação.
 */
export function classificarPrevia(previa, tipoRelatorio = null) {
  if (!previa) return { decisao: "DESCONHECIDA", motivos: [] };
  const ct = previa.contagens ?? {};
  if (previa.reconhecido === false || (previa.totalErros ?? 0) > 0) return { decisao: "ERRO", motivos: (previa.erros ?? []).slice(0, 3).map((e) => e.mensagem) };
  const reais = (previa.divergencias ?? []).filter((d) => !ehAviso(d.codigo, tipoRelatorio));
  const avisos = (previa.divergencias ?? []).filter((d) => ehAviso(d.codigo, tipoRelatorio)).map((d) => d.mensagem);
  const conflitosReais = Math.max(0, (ct.conflitos ?? 0) - (ct.conflitosTecnicos ?? 0));
  // A lista de divergências é limitada: com a contagem por código do servidor, decide pelo total; sem ela, só é "sem divergência
  // real" se a lista veio completa (nunca supõe que o que não veio é aviso).
  const porCodigo = previa.divergenciasPorCodigo;
  const realNaContagem = porCodigo ? Object.entries(porCodigo).some(([k, v]) => v > 0 && !ehAviso(k, tipoRelatorio)) : null;
  const listaCompleta = porCodigo ? !realNaContagem : (previa.divergencias ?? []).length >= (previa.totalDivergencias ?? 0);
  if (!reais.length && listaCompleta && !conflitosReais && !(ct.substituiriam > 0) && !(ct.novos > 0) && !(ct.modificados > 0)) return { decisao: "JA_ESTAVA", motivos: avisos };
  if (!reais.length && listaCompleta && !conflitosReais && !(ct.substituiriam > 0)) return { decisao: "SEGURO", motivos: avisos, comAviso: avisos.length > 0 };
  return { decisao: "DECISAO", motivos: reais.slice(0, 5).map((d) => d.mensagem), avisos, conflitosReais, novos: ct.novos ?? 0 };
}

/** Explicação simples de uma pendência (o que aconteceu, relatório, período, registro, o que fazer, se o resto pode seguir). */
export function pendenciaDoItem(it, nomes = {}) {
  const base = { item: it.id, arquivo: it.nome, fonte: fonteVisivel(it.tipoRelatorio), relatorio: nomeDoRelatorio(it.tipoRelatorio), lojas: (it.lojas ?? []).map((l) => nomeDaLoja(l, nomes)), periodo: it.periodoInicio ? `${it.periodoInicio} a ${it.periodoFim}` : "período não informado", demaisSeguem: true };
  if (it.estado === ESTADO.NAO_RECONHECIDO) return { ...base, tipo: "NAO_RECONHECIDO", fonte: "—", relatorio: "não identificado", oQueAconteceu: it.mensagem || "O arquivo não confere com nenhum relatório aceito.", registro: (it.motivos ?? [])[0] ?? null, oQueFazer: "Confira se é o relatório certo (exportado do sistema, sem editar) ou escolha o tipo manualmente. Os demais arquivos seguem normalmente." };
  if (precisaDePeriodo(it)) return { ...base, tipo: "PERIODO", oQueAconteceu: "Este relatório não informa o período e não há outro relatório do mesmo sistema no lote para comparar.", registro: null, oQueFazer: "Informe o início e o fim do período exportado." };
  if (it.estado === ESTADO.ERRO) return { ...base, tipo: "FALHA", oQueAconteceu: it.mensagem || "O servidor recusou este arquivo.", registro: null, oQueFazer: it.importacaoId ? "Tente aplicar de novo: o que já foi aplicado não se repete." : "Tente de novo. Nada deste arquivo foi gravado.", tentarDeNovo: true };
  if (it.estado === ESTADO.CANCELADO) return null;
  const d = it.decisao;
  if (d?.decisao === "ERRO") return { ...base, tipo: "ERRO_NO_ARQUIVO", oQueAconteceu: "O arquivo tem linhas com erro: nada dele entra no Financeiro.", registro: d.motivos[0] ?? null, oQueFazer: "Exporte o relatório de novo, sem editar, e envie outra vez." };
  if (d?.decisao === "DECISAO") {
    const partes = [d.conflitosReais ? `${d.conflitosReais} registro(s) já gravado(s) vieram diferentes (dia, valor, classificação ou repasse)` : "", d.motivos.length ? d.motivos[0] : ""].filter(Boolean);
    return { ...base, tipo: "DIVERGENCIA", oQueAconteceu: partes.join(". ") || "O relatório tem divergências que pedem conferência.", registro: d.motivos[1] ?? null, novos: d.novos,
      oQueFazer: d.novos > 0 ? `Confira e, se estiver de acordo, importe só os ${d.novos} registro(s) novo(s): o que já está gravado não é regravado.` : "Confira a divergência. Nada novo a importar deste arquivo." };
  }
  if (it.aplicacao?.retidos?.length) return { ...base, tipo: "RETIDO", oQueAconteceu: `${it.aplicacao.retidos.length} lançamento(s) sem classificação ficaram retidos (e só o ciclo de repasse de que dependem).`, registro: it.aplicacao.retidos[0]?.descricao ?? null, oQueFazer: "Classifique na Central iFood da loja; o restante já foi aplicado." };
  if (it.estado === ESTADO.PENDENTE) return { ...base, tipo: "DECISAO_PROPRIA", oQueAconteceu: it.mensagem || "A aplicação deste relatório pede uma decisão específica.", registro: null, oQueFazer: telaDaDecisao(it.tipoRelatorio).rotulo, rota: telaDaDecisao(it.tipoRelatorio).rota };
  return null;
}

/** Pendências do lote, agrupadas por fonte e loja (a ordem é a do processamento). */
export function pendenciasDoLote(itens, nomes = {}) {
  const lista = itens.map((i) => pendenciaDoItem(i, nomes)).filter(Boolean);
  const grupos = new Map();
  for (const p of lista) {
    const chave = `${p.fonte}${p.lojas.length ? ` · ${p.lojas.join(", ")}` : ""}`;
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(p);
  }
  return [...grupos.entries()].map(([grupo, pendencias]) => ({ grupo, pendencias }));
}

/** Prévia unificada: só contagens vindas do servidor (nunca dinheiro somado aqui). */
export function resumoDoLote(itens, nomes = {}) {
  const soma = (f) => itens.reduce((s, i) => s + (Number.isSafeInteger(f(i)) ? f(i) : 0), 0);
  const reconhecidos = itens.filter((i) => i.tipoRelatorio);
  const cobertura = new Map();
  for (const i of reconhecidos) if (i.periodoInicio) {
    const k = nomeDoRelatorio(i.tipoRelatorio) + (i.lojas?.length ? ` · ${i.lojas.map((l) => nomeDaLoja(l, nomes)).join(", ")}` : "");
    cobertura.set(k, `${i.periodoInicio} a ${i.periodoFim}`);
  }
  const ct = (i) => i.previa?.contagens ?? {};
  return {
    recebidos: itens.length, reconhecidos: reconhecidos.length, naoReconhecidos: itens.filter((i) => i.estado === ESTADO.NAO_RECONHECIDO).length,
    fontes: [...new Set(reconhecidos.map((i) => fonteVisivel(i.tipoRelatorio)))], lojas: [...new Set(reconhecidos.flatMap((i) => i.lojas ?? []))].map((l) => nomeDaLoja(l, nomes)),
    cobertura: [...cobertura.entries()].map(([relatorio, periodo]) => ({ relatorio, periodo })),
    analisados: itens.filter((i) => i.previa).length,
    novos: soma((i) => ct(i).novos), jaExistentes: soma((i) => ct(i).jaImportados), duplicadosNoArquivo: soma((i) => ct(i).duplicadosNoArquivo),
    atualizacoes: soma((i) => Math.max(0, (ct(i).conflitos ?? 0) - (ct(i).conflitosTecnicos ?? 0))), soAnotacaoTecnica: soma((i) => ct(i).conflitosTecnicos),
    divergencias: soma((i) => (i.decisao?.decisao === "DECISAO" ? (i.previa?.totalDivergencias ?? 0) : 0)),
    seguros: itens.filter((i) => i.decisao?.decisao === "SEGURO" && i.estado === ESTADO.ANALISADO).length,
    jaEstavam: itens.filter((i) => i.estado === ESTADO.JA_ESTAVA).length,
    aplicados: itens.filter((i) => i.estado === ESTADO.APLICADO).length,
    pendencias: itens.map((i) => pendenciaDoItem(i, nomes)).filter(Boolean).length,
    soNoNavegador: itens.filter(soNoNavegador).length,
    cancelados: itens.filter((i) => i.estado === ESTADO.CANCELADO).length,
  };
}

/** Progresso real do lote: arquivos que já passaram da etapa corrente ÷ total da etapa. */
export function progressoDoLote(itens, etapa) {
  const alvo = itens.filter((i) => i.etapaDoLote === etapa);
  if (!alvo.length) return null;
  const feitos = alvo.filter((i) => i.concluidoNaEtapa).length;
  return { feitos, total: alvo.length, pct: Math.floor((100 * feitos) / alvo.length) };
}

// ---- continuidade: o que já está no servidor sobrevive a recarregar/sair da página (o arquivo em si não é guardado no navegador)
export const CHAVE_DE_RETOMADA = (unidade) => `fv2.centroImportacoes3:${unidade ?? "-"}`;
export function serializar(itens) {
  const finais = [ESTADO.APLICADO, ESTADO.JA_ESTAVA, ESTADO.CANCELADO];
  return JSON.stringify([
    ...itens.filter((i) => i.importacaoId && !finais.includes(i.estado)).map((i) => ({
      importacaoId: i.importacaoId, nome: i.nome, tipoRelatorio: i.tipoRelatorio, fonte: i.fonte, periodoInicio: i.periodoInicio, periodoFim: i.periodoFim, lojas: i.lojas, estado: EM_ANDAMENTO.has(i.estado) ? ESTADO.ANALISADO : i.estado, impressaoPrevia: i.impressaoPrevia, guarda: i.guarda ?? null, totalDivergencias: i.previa?.totalDivergencias ?? null, decisao: i.decisao ? { decisao: i.decisao.decisao, motivos: (i.decisao.motivos ?? []).slice(0, 3), novos: i.decisao.novos ?? 0, conflitosReais: i.decisao.conflitosReais ?? 0 } : null,
    })),
    // Não enviados: o arquivo NÃO fica guardado no navegador. Só o nome, para avisar que precisa ser escolhido de novo.
    ...itens.filter(soNoNavegador).map((i) => ({ naoEnviado: true, nome: i.nome })),
  ]);
}
export function restaurar(texto) {
  try {
    const l = JSON.parse(texto ?? "[]");
    if (!Array.isArray(l)) return [];
    const naoEnviados = l.filter((x) => x?.naoEnviado).map((x, n) => ({ ...novoItem({ name: String(x.nome ?? "arquivo"), size: 1 }, `c${n}`), arquivo: null, estado: ESTADO.CANCELADO, mensagem: "Não chegou a ser enviado antes de sair da tela: escolha este arquivo de novo." }));
    const recebidos = l.filter((x) => x && typeof x.importacaoId === "string").map((x, n) => ({ ...novoItem({ name: String(x.nome ?? "arquivo"), size: 1 }, `r${n}`), arquivo: null, tipoRelatorio: x.tipoRelatorio ?? null, fonte: x.fonte ?? null, periodoInicio: x.periodoInicio ?? null, periodoFim: x.periodoFim ?? null, lojas: Array.isArray(x.lojas) ? x.lojas : [],
      importacaoId: x.importacaoId, impressaoPrevia: x.impressaoPrevia ?? null, estado: ESTADO[x.estado] && x.estado !== ESTADO.CANCELADO ? x.estado : ESTADO.ANALISADO, retomado: true, guarda: x.guarda ?? null,
      previa: Number.isSafeInteger(x.totalDivergencias) ? { totalErros: 0, totalDivergencias: x.totalDivergencias, divergencias: [], contagens: {} } : null,
      decisao: x.decisao && typeof x.decisao.decisao === "string" ? { decisao: x.decisao.decisao, motivos: Array.isArray(x.decisao.motivos) ? x.decisao.motivos : [], novos: x.decisao.novos ?? 0, conflitosReais: x.decisao.conflitosReais ?? 0 } : null,
      mensagem: "Retomado: o arquivo já estava no servidor; siga de onde parou." }));
    return [...recebidos, ...naoEnviados];
  } catch { return []; }
}
