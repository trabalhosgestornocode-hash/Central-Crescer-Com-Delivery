// Financeiro 3.0 — IMPORTAÇÃO INCREMENTAL INTELIGENTE (camada compartilhada por iFood, 99Food, SAIPOS, SWF e movimentos de caixa).
//
// Problema: as fontes entregam relatórios ACUMULADOS (o iFood só baixa o mês inteiro). O motor já não regrava o que não mudou
// (mesma chave + mesma impressão) e grava só o novo, mas uma linha ALTERADA virava conflito que só se resolvia substituindo a
// importação anterior INTEIRA. Esta camada compara o arquivo com o que está gravado, registro a registro e data a data, e decide
// de forma DETERMINÍSTICA (sem IA) o que pode ser aplicado sozinho:
//
//   NOVO          chave nunca vista → grava.
//   INALTERADO    mesma chave e mesma impressão → não toca (nada é regravado).
//   MODIFICADO    mesma chave, conteúdo diferente, e a versão gravada NÃO teve efeito (nenhuma proposta viva, divergência,
//                 correspondência ou conferência a usa) → substitui SÓ aquele registro (o anterior fica no histórico).
//   BLOQUEADO     mesma chave, conteúdo diferente, mas a versão gravada já produziu efeito (venda/baixa/conciliação/conferência)
//                 OU o arquivo é mais antigo que a versão gravada → não grava; vira pendência de revisão (nunca desfaz em silêncio).
//   AUSENTE       registro gravado, dentro do período que o arquivo cobre, que não aparece mais nele → NUNCA é apagado; só sinalizado
//                 (pode ser cancelamento posterior ou arquivo incompleto — decide-se com a natureza e a cobertura do arquivo).
//
// A identidade de cada registro é a CHAVE que o adaptador da fonte já calcula (não o ID do pedido: um pedido do iFood tem vários
// lançamentos financeiros, cada um com a sua chave). Dinheiro em centavos inteiros.

export const CLASSE = Object.freeze({ NOVO: "NOVO", INALTERADO: "INALTERADO", MODIFICADO: "MODIFICADO", BLOQUEADO: "BLOQUEADO", AUSENTE: "AUSENTE" });
export const MOTIVO_BLOQUEIO = Object.freeze({
  COM_EFEITO_FINANCEIRO: "COM_EFEITO_FINANCEIRO",       // a versão gravada já gerou proposta viva/venda, divergência ou correspondência
  CONFERIDO: "CONFERIDO",                               // a versão gravada já foi conferida por alguém
  ARQUIVO_MAIS_ANTIGO: "ARQUIVO_MAIS_ANTIGO",           // o arquivo cobre até uma data anterior à da importação que gravou a versão atual
});
/** Situação de cada data do arquivo, do ponto de vista da importação. */
export const SITUACAO_DATA = Object.freeze({
  NOVA: "NOVA", JA_IMPORTADA: "JA_IMPORTADA", ALTERADA_RETROATIVAMENTE: "ALTERADA_RETROATIVAMENTE", COM_BLOQUEIO: "COM_BLOQUEIO", SEM_REGISTROS: "SEM_REGISTROS",
});
const ESTADOS_DE_PROPOSTA_SEM_EFEITO = new Set(["REJEITADA", "SUBSTITUIDA"]);

/**
 * Registros (ids) que já produziram efeito e por isso não podem ser trocados em silêncio.
 * `propostas` = [{ estado, registroIds }]; `divergencias` = [{ registroIds }]; `correspondencias` = [{ ladoA, ladoB: [{ tipo, id }] }].
 */
export function registrosComEfeito({ propostas = [], divergencias = [], correspondencias = [] }) {
  const ids = new Set();
  for (const p of propostas) if (!ESTADOS_DE_PROPOSTA_SEM_EFEITO.has(p.estado)) for (const id of p.registroIds ?? []) ids.add(id);
  for (const d of divergencias) for (const id of d.registroIds ?? []) ids.add(id);
  for (const c of correspondencias) for (const r of [...(c.ladoA ?? []), ...(c.ladoB ?? [])]) if (r.tipo === "REGISTRO_FONTE") ids.add(r.id);
  return ids;
}

/** O QUE prende cada registro (para dizer à pessoa como resolver um dia bloqueado). id → [{ tipo, id, estado? }]. */
export function efeitosPorRegistro({ propostas = [], divergencias = [], correspondencias = [] }) {
  const m = new Map();
  const add = (rid, e) => { const lista = m.get(rid); if (lista) lista.push(e); else m.set(rid, [e]); }; // sem copiar a lista a cada item
  for (const p of propostas) if (!ESTADOS_DE_PROPOSTA_SEM_EFEITO.has(p.estado)) for (const id of p.registroIds ?? []) add(id, { tipo: "PROPOSTA", id: p.id, estado: p.estado, operacao: p.operacao ?? null });
  for (const d of divergencias) for (const id of d.registroIds ?? []) add(id, { tipo: "DIVERGENCIA", id: d.id, estado: d.situacao ?? null });
  for (const c of correspondencias) for (const r of [...(c.ladoA ?? []), ...(c.ladoB ?? [])]) if (r.tipo === "REGISTRO_FONTE") add(r.id, { tipo: "CONCILIACAO", id: c.id, estado: c.situacao ?? null });
  return m;
}

/** Procedimento seguro para um dia bloqueado (nada é feito sozinho). */
export function resolucaoDoDiaBloqueado(dia, efeitos, conferidos = []) {
  const lista = dia.comEfeito.flatMap((rid) => (efeitos.get(rid) ?? []).map((e) => ({ registroId: rid, ...e })));
  for (const rid of conferidos) lista.push({ registroId: rid, tipo: "CONFERENCIA", id: rid, estado: null });
  const passo = { PROPOSTA: "reverter ou estornar a proposta (e a baixa ligada a ela, se houver)", CONCILIACAO: "desfazer a conciliação", DIVERGENCIA: "reabrir a divergência decidida", CONFERENCIA: "reabrir a conferência do registro" };
  return {
    efeitos: lista.slice(0, 50),
    opcoes: [
      { codigo: "MANTER_VERSAO_ATUAL", rotulo: "Manter a versão atual do dia", descricao: "Confirme a importação: os outros dias entram e este dia continua com os registros de antes (a divergência fica registrada para conferência)." },
      { codigo: "ADOTAR_VERSAO_NOVA", rotulo: "Adotar a versão nova do dia", descricao: `Antes, ${[...new Set(lista.map((e) => passo[e.tipo]))].join("; ")}. Depois, ANTES de confirmar, use "Reavaliar" nesta importação: a prévia é refeita e o dia é trocado com histórico. (Se a importação já foi confirmada mantendo o dia, só um novo download do relatório troca o dia.)` },
    ],
  };
}

export const datasDoPeriodo = (inicio, fim) => {
  const out = [];
  for (let d = new Date(`${inicio}T12:00:00Z`); d.toISOString().slice(0, 10) <= fim; d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
};

/**
 * Compara o arquivo com o gravado.
 * @param {object} p
 * @param {Array} p.registros       linhas do arquivo já analisadas pelo adaptador ({ chave, impressao, data, valorCentavos, tipoRegistro, ... })
 * @param {Map}   p.gravados        chave → registro gravado ATIVO (o motor já busca em lote)
 * @param {Array} p.anterioresDoPeriodo registros ATIVOS da mesma fonte/relatório com data dentro do período do arquivo (para AUSENTES)
 * @param {Set}   p.comEfeito       ids de registros gravados que já produziram efeito (registrosComEfeito)
 * @param {Map}   p.importacoes     importacaoId → { periodoFim } das importações que gravaram as versões atuais
 * @param {{inicio:string, fim:string}} p.periodo período declarado/coberto pelo arquivo
 * @param {boolean} [p.detectarAusentes=true] desligado quando o adaptador já trata contradições (conflitosComImportadas)
 */
export function compararIncremental({ registros, gravados, anterioresDoPeriodo = [], comEfeito = new Set(), importacoes = new Map(), periodo, detectarAusentes = true, semIdentidade = null, diasCompletos = new Set() }) {
  const novos = [];
  const inalterados = [];
  const modificados = [];
  const bloqueados = [];
  const presentes = new Set();
  for (const r of registros) {
    presentes.add(r.chave);
    const g = gravados.get(r.chave) ?? null;
    if (!g) { novos.push(r); continue; }
    if (g.impressao === r.impressao) { inalterados.push(r); continue; }
    const imp = importacoes.get(g.importacaoId);
    const motivo = comEfeito.has(g.id) ? MOTIVO_BLOQUEIO.COM_EFEITO_FINANCEIRO
      : g.conferencia && g.conferencia !== "NAO_CONFERIDO" ? MOTIVO_BLOQUEIO.CONFERIDO
      : imp?.periodoFim && periodo?.fim && periodo.fim < imp.periodoFim ? MOTIVO_BLOQUEIO.ARQUIVO_MAIS_ANTIGO
      : null;
    const item = { registro: r, anterior: g, antesCentavos: g.valorCentavos ?? null, depoisCentavos: r.valorCentavos ?? null, diferencaCentavos: (r.valorCentavos ?? 0) - (g.valorCentavos ?? 0) };
    if (motivo) bloqueados.push({ ...item, motivo }); else modificados.push(item);
  }
  let ausentes = detectarAusentes && periodo ? anterioresDoPeriodo.filter((g) => !presentes.has(g.chaveIdempotencia) && g.dataReferencia >= periodo.inicio && g.dataReferencia <= periodo.fim) : [];
  // Financeiro 3.0 (02/12) — registros SEM identidade estável (ficha presencial da SAIPOS: "Pedido = Ficha", sem id, hora ao minuto,
  // consumidor anônimo — conferido nos relatórios reais). Não há como dizer qual ficha "virou" qual: nenhum pareamento por valor e
  // data. A unidade de comparação passa a ser o DIA COMPLETO e COMPROVADO (o arquivo foi gerado depois do fim do dia): as fichas
  // que continuam iguais ficam; as que saíram são SUBSTITUÍDAS pela versão do dia (histórico preservado, nunca apagadas); as que
  // entraram são gravadas. Se alguma das que saíram já tem efeito (venda, baixa, conciliação, conferência) o dia fica BLOQUEADO.
  // Dia não comprovado (ex.: o último dia de um arquivo tirado no meio do dia): nada é substituído, como antes.
  const substituicoesDeDia = [];
  if (semIdentidade && ausentes.length) {
    const porDia = new Map();
    for (const g of ausentes) {
      if (!semIdentidade(g) || !diasCompletos.has(g.dataReferencia)) continue;
      (porDia.get(g.dataReferencia) ?? porDia.set(g.dataReferencia, []).get(g.dataReferencia)).push(g);
    }
    for (const [data, saem] of [...porDia.entries()].sort()) {
      const entram = novos.filter((r) => r.data === data && semIdentidade(r));
      const comEfeitoNoDia = saem.filter((g) => comEfeito.has(g.id) || (g.conferencia && g.conferencia !== "NAO_CONFERIDO"));
      substituicoesDeDia.push({
        data, saem, entram, bloqueada: comEfeitoNoDia.length > 0, comEfeito: comEfeitoNoDia.map((g) => g.id),
        saemCentavos: saem.reduce((t, g) => t + (g.valorCentavos ?? 0), 0), entramCentavos: entram.reduce((t, r) => t + (r.valorCentavos ?? 0), 0),
      });
    }
    const resolvidos = new Set(substituicoesDeDia.filter((s) => !s.bloqueada).flatMap((s) => s.saem.map((g) => g.id)));
    ausentes = ausentes.filter((g) => !resolvidos.has(g.id));
  }

  // Visão por data: antes (gravado ativo) × depois (se aplicar NOVOS + MODIFICADOS; bloqueados e ausentes ficam como estão).
  const porData = new Map();
  const dia = (data) => {
    if (!porData.has(data)) porData.set(data, { data, novos: 0, inalterados: 0, modificados: 0, bloqueados: 0, ausentes: 0, antesCentavos: 0, depoisCentavos: 0, porTipo: new Map() });
    return porData.get(data);
  };
  const tipo = (d, t) => {
    if (!d.porTipo.has(t)) d.porTipo.set(t, { tipoRegistro: t, antesCentavos: 0, depoisCentavos: 0 });
    return d.porTipo.get(t);
  };
  const somarAntes = (d, g) => { d.antesCentavos += g.valorCentavos ?? 0; tipo(d, g.tipoRegistro).antesCentavos += g.valorCentavos ?? 0; };
  const somarDepois = (d, x) => { d.depoisCentavos += x.valorCentavos ?? 0; tipo(d, x.tipoRegistro).depoisCentavos += x.valorCentavos ?? 0; };
  for (const g of anterioresDoPeriodo) { const d = dia(g.dataReferencia); somarAntes(d, g); }
  for (const r of novos) { const d = dia(r.data); d.novos += 1; somarDepois(d, r); }
  for (const r of inalterados) { const d = dia(r.data); d.inalterados += 1; }
  for (const m of modificados) { const d = dia(m.registro.data); d.modificados += 1; somarDepois(d, m.registro); }
  for (const m of bloqueados) { const d = dia(m.registro.data); d.bloqueados += 1; }
  for (const g of ausentes) dia(g.dataReferencia).ausentes += 1;
  // O "depois" mantém tudo o que não foi trocado: gravados ativos que continuam (inalterados, bloqueados, ausentes e os de fora do arquivo).
  const trocados = new Set([...modificados.map((m) => m.anterior.id), ...substituicoesDeDia.filter((s) => !s.bloqueada).flatMap((s) => s.saem.map((g) => g.id))]);
  for (const g of anterioresDoPeriodo) if (!trocados.has(g.id)) { const d = dia(g.dataReferencia); somarDepois(d, g); }

  const datasDoArquivo = periodo ? datasDoPeriodo(periodo.inicio, periodo.fim) : [...porData.keys()];
  const datas = [...new Set([...datasDoArquivo, ...porData.keys()])].sort().map((data) => {
    const d = porData.get(data);
    if (!d) return { data, situacao: SITUACAO_DATA.SEM_REGISTROS, coberta: true, novos: 0, inalterados: 0, modificados: 0, bloqueados: 0, ausentes: 0, antesCentavos: 0, depoisCentavos: 0, diferencaCentavos: 0, porTipo: [] };
    const tinhaAntes = d.inalterados + d.modificados + d.bloqueados + d.ausentes > 0 || d.antesCentavos !== 0;
    const situacao = d.bloqueados || d.ausentes ? SITUACAO_DATA.COM_BLOQUEIO
      : d.modificados || (tinhaAntes && d.novos) ? SITUACAO_DATA.ALTERADA_RETROATIVAMENTE
      : d.novos ? SITUACAO_DATA.NOVA : SITUACAO_DATA.JA_IMPORTADA;
    return {
      data, situacao, coberta: datasDoArquivo.includes(data), novos: d.novos, inalterados: d.inalterados, modificados: d.modificados, bloqueados: d.bloqueados, ausentes: d.ausentes,
      antesCentavos: d.antesCentavos, depoisCentavos: d.depoisCentavos, diferencaCentavos: d.depoisCentavos - d.antesCentavos,
      porTipo: [...d.porTipo.values()].map((t) => ({ ...t, diferencaCentavos: t.depoisCentavos - t.antesCentavos })).sort((a, b) => a.tipoRegistro.localeCompare(b.tipoRegistro)),
    };
  });
  const somaDatas = (k) => datas.reduce((s, x) => s + x[k], 0);
  const contar = (s) => datas.filter((x) => x.situacao === s).map((x) => x.data);
  const semAlteracoes = !novos.length && !modificados.length;
  return {
    novos, inalterados, modificados, bloqueados, ausentes, substituicoesDeDia,
    contagens: { novos: novos.length, inalterados: inalterados.length, modificados: modificados.length, bloqueados: bloqueados.length, ausentes: ausentes.length,
      diasSubstituidos: substituicoesDeDia.filter((s) => !s.bloqueada).length, diasSubstituicaoBloqueada: substituicoesDeDia.filter((s) => s.bloqueada).length },
    datas,
    resumoDatas: {
      novas: contar(SITUACAO_DATA.NOVA), jaImportadas: contar(SITUACAO_DATA.JA_IMPORTADA), alteradasRetroativamente: contar(SITUACAO_DATA.ALTERADA_RETROATIVAMENTE),
      comBloqueio: contar(SITUACAO_DATA.COM_BLOQUEIO), semRegistros: contar(SITUACAO_DATA.SEM_REGISTROS),
    },
    impacto: { antesCentavos: somaDatas("antesCentavos"), depoisCentavos: somaDatas("depoisCentavos"), diferencaCentavos: somaDatas("diferencaCentavos"), retroativoCentavos: modificados.reduce((s, m) => s + m.diferencaCentavos, 0) },
    arquivo: {
      semAlteracoes,
      maisAntigoQueOGravado: bloqueados.some((b) => b.motivo === MOTIVO_BLOQUEIO.ARQUIVO_MAIS_ANTIGO),
      situacao: semAlteracoes && !bloqueados.length ? "SEM_ALTERACOES" : bloqueados.length ? "COM_BLOQUEIOS" : "PRONTO_PARA_APLICAR",
    },
  };
}

/**
 * NATUREZA de uma alteração (mesma chave, conteúdo diferente). Separa o que muda o dinheiro, o dia ou o mês do que é só anotação
 * técnica (ex.: carimbo de fuso gravado a partir de 04/12), para a prévia não mostrar milhares de "divergências financeiras" que
 * não mudam nada — sem esconder mudança real de dia, competência, valor, classificação ou repasse.
 * `camposTecnicos`: campos de `dados` que a FONTE declara como só anotação. Diferença em campo não declarado nunca é técnica.
 */
export const NATUREZA_ALTERACAO = Object.freeze({ TECNICA: "TECNICA", DATA_OPERACIONAL: "DATA_OPERACIONAL", COMPETENCIA: "COMPETENCIA", VALOR: "VALOR", CLASSIFICACAO: "CLASSIFICACAO", REPASSE: "REPASSE", OUTROS_CAMPOS: "OUTROS_CAMPOS" });
const CAMPOS_DE_CLASSIFICACAO = ["componente", "descricaoOriginal", "categoria", "fatoGerador", "tipoLancamento"];
const CAMPOS_DE_REPASSE = ["repasseEsperado", "apuracaoInicio", "apuracaoFim", "idSaldo", "impactaRepasse", "dataRepasse"];
const CAMPOS_DE_DATA = ["dataPedido", "dataOperacao", "dataVenda"];
const mesDe = (d) => (typeof d === "string" ? d.slice(0, 7) : null);
export function naturezasDaAlteracao(gravado, registro, camposTecnicos = []) {
  const n = new Set();
  const antes = gravado?.dados ?? {};
  const depois = registro?.dados ?? {};
  const diaAntes = gravado?.dataReferencia ?? gravado?.data ?? null;
  const diaDepois = registro?.data ?? registro?.dataReferencia ?? null;
  if ((gravado?.valorCentavos ?? null) !== (registro?.valorCentavos ?? null)) n.add(NATUREZA_ALTERACAO.VALOR);
  if ((gravado?.tipoRegistro ?? null) !== (registro?.tipoRegistro ?? null)) n.add(NATUREZA_ALTERACAO.CLASSIFICACAO);
  const datasAntes = [diaAntes, ...CAMPOS_DE_DATA.map((k) => antes[k])];
  const datasDepois = [diaDepois, ...CAMPOS_DE_DATA.map((k) => depois[k])];
  datasAntes.forEach((a, i) => {
    const d = datasDepois[i];
    if ((a ?? null) === (d ?? null)) return;
    n.add(NATUREZA_ALTERACAO.DATA_OPERACIONAL);
    if (mesDe(a) !== mesDe(d)) n.add(NATUREZA_ALTERACAO.COMPETENCIA);
  });
  if (gravado?.competencia && registro?.competencia && gravado.competencia !== registro.competencia) n.add(NATUREZA_ALTERACAO.COMPETENCIA);
  const tecnicos = new Set(camposTecnicos);
  for (const k of new Set([...Object.keys(antes), ...Object.keys(depois)])) {
    if (JSON.stringify(antes[k] ?? null) === JSON.stringify(depois[k] ?? null)) continue;
    if (CAMPOS_DE_CLASSIFICACAO.includes(k)) n.add(NATUREZA_ALTERACAO.CLASSIFICACAO);
    else if (CAMPOS_DE_REPASSE.includes(k)) n.add(NATUREZA_ALTERACAO.REPASSE);
    else if (CAMPOS_DE_DATA.includes(k)) continue; // já contado acima
    else if (!tecnicos.has(k)) n.add(NATUREZA_ALTERACAO.OUTROS_CAMPOS);
  }
  const ordem = ["VALOR", "DATA_OPERACIONAL", "COMPETENCIA", "CLASSIFICACAO", "REPASSE", "OUTROS_CAMPOS"];
  return n.size ? ordem.filter((x) => n.has(x)) : [NATUREZA_ALTERACAO.TECNICA];
}
export const soTecnica = (naturezas) => naturezas.length === 1 && naturezas[0] === NATUREZA_ALTERACAO.TECNICA;

/** Item de "registro alterado" para a prévia (expandir mostra antes × depois). Sem o conteúdo bruto completo (lista enxuta). */
export const itemAlterado = (m, camposTecnicos = []) => ({
  chave: m.registro.chave, data: m.registro.data, tipoRegistro: m.registro.tipoRegistro, idExterno: m.registro.idExterno ?? null, linha: m.registro.linha,
  antesCentavos: m.antesCentavos, depoisCentavos: m.depoisCentavos, diferencaCentavos: m.diferencaCentavos, motivo: m.motivo ?? null,
  camposAlterados: camposDiferentes(m.anterior?.dados, m.registro.dados), naturezas: naturezasDaAlteracao(m.anterior, m.registro, camposTecnicos),
});

/** Quais campos de `dados` mudaram (só nomes e valores simples — o suficiente para a pessoa entender o que mudou). */
export function camposDiferentes(antes = {}, depois = {}) {
  const out = [];
  for (const k of new Set([...Object.keys(antes ?? {}), ...Object.keys(depois ?? {})])) {
    const a = antes?.[k];
    const d = depois?.[k];
    if (JSON.stringify(a) !== JSON.stringify(d)) out.push({ campo: k, antes: typeof a === "object" ? JSON.stringify(a)?.slice(0, 120) ?? null : a ?? null, depois: typeof d === "object" ? JSON.stringify(d)?.slice(0, 120) ?? null : d ?? null });
    if (out.length >= 20) break;
  }
  return out;
}

/**
 * CALENDÁRIO DE COBERTURA de uma fonte (≠ calendário do dinheiro físico). Cores:
 *   CINZA    sem importação cobrindo a data;
 *   VERDE    coberta por importação concluída (mesmo sem vendas: a cobertura vem do PERÍODO do relatório, não das linhas);
 *   AZUL     dados novos trazidos pela ÚLTIMA importação;
 *   AMARELO  atualizada retroativamente pela última importação;
 *   VERMELHO divergência ou bloqueio pendente.
 * `parcial` = a data era o dia em andamento quando o relatório foi gerado (pode faltar movimento).
 * `importacoes` = concluídas da fonte/relatório, com { id, periodoInicio, periodoFim, recebidoEm (AAAA-MM-DD), confirmadoEm, relatorio }.
 */
export function calendarioDeCobertura({ inicio, fim, importacoes, registros = [], pendenciasPorData = new Map() }) {
  const concluidas = importacoes.filter((i) => ["IMPORTADO", "IMPORTADO_COM_PENDENCIAS"].includes(i.estado)).sort((a, b) => String(a.confirmadoEm).localeCompare(String(b.confirmadoEm)));
  const ultima = concluidas.at(-1) ?? null;
  const incr = ultima?.relatorio?.incremental ?? null;
  const novasDaUltima = new Set(incr?.datasNovas ?? []);
  const retroDaUltima = new Set(incr?.datasAlteradas ?? []);
  const porData = new Map();
  for (const r of registros) {
    if (r.situacao !== "ATIVO") continue;
    const d = porData.get(r.dataReferencia) ?? { quantidade: 0, totalCentavos: 0, porTipo: {} };
    d.quantidade += 1; d.totalCentavos += r.valorCentavos ?? 0;
    d.porTipo[r.tipoRegistro] = (d.porTipo[r.tipoRegistro] ?? 0) + (r.valorCentavos ?? 0);
    porData.set(r.dataReferencia, d);
  }
  const dias = datasDoPeriodo(inicio, fim).map((data) => {
    const cobrem = concluidas.filter((i) => i.periodoInicio <= data && i.periodoFim >= data);
    const pend = pendenciasPorData.get(data) ?? 0;
    const cor = pend ? "VERMELHO" : !cobrem.length ? "CINZA" : retroDaUltima.has(data) ? "AMARELO" : novasDaUltima.has(data) ? "AZUL" : "VERDE";
    const ultimaQueCobre = cobrem.at(-1) ?? null;
    return {
      data, cor, coberta: cobrem.length > 0, parcial: !!ultimaQueCobre && ultimaQueCobre.recebidoEm && data >= ultimaQueCobre.recebidoEm,
      pendencias: pend, registros: porData.get(data) ?? { quantidade: 0, totalCentavos: 0, porTipo: {} },
      ultimaAtualizacao: ultimaQueCobre?.confirmadoEm ?? null, importacaoId: ultimaQueCobre?.id ?? null, documentoId: ultimaQueCobre?.documentoId ?? null,
      historico: cobrem.map((i) => ({ importacaoId: i.id, confirmadoEm: i.confirmadoEm, periodoInicio: i.periodoInicio, periodoFim: i.periodoFim })),
    };
  });
  const contar = (c) => dias.filter((d) => d.cor === c).length;
  return {
    inicio, fim, dias, ultimaImportacaoId: ultima?.id ?? null,
    legenda: { CINZA: "Sem dados importados", VERDE: "Importado", AZUL: "Novo na última importação", AMARELO: "Atualizado retroativamente", VERMELHO: "Divergência ou bloqueio" },
    contagem: { cinza: contar("CINZA"), verde: contar("VERDE"), azul: contar("AZUL"), amarelo: contar("AMARELO"), vermelho: contar("VERMELHO") },
    observacao: "Coberto pela importação não significa conciliado: a conciliação financeira é conferida à parte.",
  };
}
