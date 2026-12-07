// MOVA 3.0 · Frente B — REAVALIAÇÃO de propostas financeiras pendentes, SOMENTE EM SIMULAÇÃO (pura, sem I/O, sem escrita).
//
// Reavalia cada proposta com os dados ATUAIS (leitura documental atual, política VIGENTE hoje — nunca a da criação —, contas, pagamentos e as
// outras propostas) e diz o que mudaria, com o motivo e a evidência. NUNCA executa, nunca aprova, nunca baixa: `executaria` é sempre false.
//
// Evidência de duplicidade/complemento (nada disso é decidido só por valor, data ou hash do arquivo):
//   FORTE   — chave canônica do documento igual (ID da transação; PAGAMENTO_BOLETO:<44>; BOLETO:<44>; NOTA_FISCAL:<44>);
//   MEDIA   — número do documento igual + favorecido compatível;
//   FRACA   — valor igual, favorecido compatível, data próxima, mesma mensagem, mesmo arquivo (hash). Sozinhas NUNCA provam: no máximo
//             "possível", que exige confirmação humana.
import { avaliarComprovante } from "./comprovante.js";
import { decidirAutonomia, NIVEL, OPERACAO } from "./autonomia.js";
import { chaveDoDocumento } from "./documentos.js";
import { DOCUMENTOS_COMPLEMENTARES, favorecidosCompativeis } from "./divergencia.js";

export const SITUACAO_REAVALIACAO = Object.freeze({
  OBSOLETA: "OBSOLETA",                                 // a proposta já não está em revisão (aplicada/recusada/descartada)
  JA_RESOLVIDA_COM_EVIDENCIA: "JA_RESOLVIDA_COM_EVIDENCIA", // chave FORTE já registrada em outro pagamento/proposta aplicada
  OBRIGACAO_JA_QUITADA: "OBRIGACAO_JA_QUITADA",         // a conta que a PRÓPRIA proposta aponta já está quitada (provável baixa por outro caminho)
  POSSIVELMENTE_RESOLVIDA: "POSSIVELMENTE_RESOLVIDA",   // só sinais fracos: pergunta a uma pessoa, nunca fecha sozinha
  ESTORNADA: "ESTORNADA",                               // pagamento cancelado/estornado: não vira baixa
  COMPLEMENTO_DE_OUTRO_DOCUMENTO: "COMPLEMENTO_DE_OUTRO_DOCUMENTO", // nota/boleto que complementa o comprovante (uma operação só)
  OBRIGACAO_EXISTENTE: "OBRIGACAO_EXISTENTE",           // há conta aberta compatível: vira BAIXA/vínculo, nunca despesa nova
  VARIAS_OBRIGACOES: "VARIAS_OBRIGACOES",
  SEM_IDENTIFICADOR: "SEM_IDENTIFICADOR",               // comprovante sem ID da transação nem linha digitável válida
  DOCUMENTO_INCONSISTENTE: "DOCUMENTO_INCONSISTENTE",
  PERMANECE_PENDENTE: "PERMANECE_PENDENTE",             // a política vigente continua exigindo confirmação/extrato
  APTA_PELA_POLITICA_VIGENTE: "APTA_PELA_POLITICA_VIGENTE", // a política de hoje permitiria automático (continua sendo só simulação)
});

export const CORRELACAO = Object.freeze({ NENHUMA: "NENHUMA", COMPLEMENTAR: "COMPLEMENTAR", DUPLICADA: "DUPLICADA", PARCIAL: "PARCIAL", INDEPENDENTE: "INDEPENDENTE", OBRIGACAO_EXISTENTE: "OBRIGACAO_EXISTENTE" });

const dias = (d) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) ? Date.parse(`${d.slice(0, 10)}T00:00:00Z`) / 86400000 : null);
const proximas = (a, b, janela = 10) => { const x = dias(a), y = dias(b); return x !== null && y !== null && Math.abs(x - y) <= janela; };
const GENERICAS = new Set(["pagamento", "pagamentos", "parcelamento", "parcela", "simples", "simplificado", "boleto", "taxas", "taxa", "servicos", "servico", "ltda", "comercio", "empresa", "mensal", "entregador", "proprio"]);
const norm = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ");
const distintivas = (t) => new Set(norm(t).split(/\s+/).filter((w) => w.length >= 5 && !GENERICAS.has(w) && !/^\d+$/.test(w)));
const palavraDistintivaEmComum = (a, b) => { const B = distintivas(b); return [...distintivas(a)].some((w) => B.has(w)); };
const numeroLimpo = (t) => String(t ?? "").replace(/\D/g, "");

/** Pix E2E (BCB): "E" + ISPB(8) + AAAAMMDDHHMM(12) + 11 alfanuméricos = 32 caracteres. Tamanho diferente de 32 num ID que parece Pix = provável erro de leitura. */
const PIX_E2E = /^[ED]\d{8}\d{12}[A-Za-z0-9]{11}$/;
const PARECE_PIX = /^[ED]\d{8,}[A-Za-z0-9]*$/;
/**
 * Leitura EFETIVA para a reavaliação, com cada complemento/alerta registrado (nada é descartado em silêncio):
 *  - comprovante sem `idTransacao` cujo `identificadorDocumento` é um Pix E2E VÁLIDO (32): o ID é usado e o complemento fica registrado;
 *  - ID que parece Pix mas não tem 32 caracteres: NÃO identifica (provável erro de leitura) — vira alerta e a proposta fica sem identificador confiável.
 */
export function leituraEfetiva(leitura) {
  const l = { ...(leitura ?? {}) };
  const complementos = [], alertas = [];
  if (l.tipoDocumento === "COMPROVANTE_PAGAMENTO") {
    if (l.idTransacao && PARECE_PIX.test(l.idTransacao) && !PIX_E2E.test(l.idTransacao)) { alertas.push({ campo: "idTransacao", motivo: "ID_PIX_COM_TAMANHO_INVALIDO", tamanho: l.idTransacao.length }); l.idTransacao = null; }
    if (!l.idTransacao && l.identificadorDocumento) {
      if (PIX_E2E.test(l.identificadorDocumento)) { l.idTransacao = l.identificadorDocumento; complementos.push({ campo: "idTransacao", origem: "identificadorDocumento", motivo: "PADRAO_PIX_E2E_VALIDO" }); }
      else if (PARECE_PIX.test(l.identificadorDocumento)) alertas.push({ campo: "identificadorDocumento", motivo: "ID_PIX_COM_TAMANHO_INVALIDO", tamanho: l.identificadorDocumento.length });
    }
  }
  return Object.freeze({ leitura: Object.freeze(l), complementos: Object.freeze(complementos), alertas: Object.freeze(alertas) });
}

/** Chave canônica do documento da proposta (ou null). Usa a leitura ATUAL do extrator (com as correções de leitura já aplicadas). */
export function chaveDaProposta(p) {
  const l = p?.leitura ?? {};
  const porIdentificador = chaveDoDocumento({ tipoDocumento: l.tipoDocumento, identificadorDocumento: l.identificadorDocumento, linhaDigitavel: l.linhaDigitavel });
  // BOLETO: quando o "identificador" lido é o número do boleto (não o código de barras), a linha digitável é quem identifica o título.
  const porLinha = l.tipoDocumento === "BOLETO" && l.linhaDigitavel ? chaveDoDocumento({ tipoDocumento: "BOLETO", identificadorDocumento: l.linhaDigitavel }) : null;
  return porIdentificador ?? porLinha ?? (l.idTransacao ? `PIX:${l.idTransacao}` : null);
}

/** Evidências entre DUAS propostas/documentos (cada uma com sua força). Só a FORTE decide; o resto apenas informa. */
export function evidenciasEntre(a, b) {
  const ev = [];
  const la = a.leitura ?? {}, lb = b.leitura ?? {};
  const ka = chaveDaProposta(a), kb = chaveDaProposta(b);
  if (ka && kb && ka === kb) ev.push({ tipo: "CHAVE_DO_DOCUMENTO_IGUAL", forca: "FORTE" });
  // comprovante de boleto × o boleto: a linha digitável do comprovante identifica o MESMO boleto (barras iguais)
  const barras = (x) => { const c = chaveDoDocumento({ tipoDocumento: x.tipoDocumento === "COMPROVANTE_PAGAMENTO" ? "BOLETO" : x.tipoDocumento, identificadorDocumento: x.linhaDigitavel ?? x.identificadorDocumento, linhaDigitavel: x.linhaDigitavel }); return c?.startsWith("BOLETO:") ? c : null; };
  const ba = barras(la), bb = barras(lb);
  if (ba && bb && ba === bb && ka !== kb) ev.push({ tipo: "MESMO_BOLETO_PELA_LINHA_DIGITAVEL", forca: "FORTE" });
  const na = numeroLimpo(la.identificadorDocumento), nb = numeroLimpo(lb.identificadorDocumento);
  const fav = favorecidosCompativeis(la.favorecido, lb.favorecido);
  if (na.length >= 3 && na === nb && fav) ev.push({ tipo: "NUMERO_DO_DOCUMENTO_IGUAL_E_FAVORECIDO_COMPATIVEL", forca: "MEDIA" });
  if (Number.isSafeInteger(a.valorCentavos) && a.valorCentavos === b.valorCentavos) ev.push({ tipo: "VALOR_IGUAL", forca: "FRACA" });
  if (fav) ev.push({ tipo: "FAVORECIDO_COMPATIVEL", forca: "FRACA" });
  if (proximas(la.dataPagamento ?? la.vencimento ?? la.dataEmissao, lb.dataPagamento ?? lb.vencimento ?? lb.dataEmissao)) ev.push({ tipo: "DATA_PROXIMA", forca: "FRACA" });
  if (a.eventoId && a.eventoId === b.eventoId) ev.push({ tipo: "MESMA_MENSAGEM", forca: "FRACA" });
  if (a.evidencia?.sha256 && a.evidencia.sha256 === b.evidencia?.sha256) ev.push({ tipo: "MESMO_ARQUIVO_HASH", forca: "FRACA" });
  return ev;
}
const temForte = (ev) => ev.some((e) => e.forca === "FORTE");
/** Complemento: nota/boleto/recibo × comprovante com valor igual, favorecido compatível e ALGO além de "chegaram juntos". */
const ehComplemento = (p, q) => {
  const [t1, t2] = [p.leitura?.tipoDocumento, q.leitura?.tipoDocumento];
  const par = (DOCUMENTOS_COMPLEMENTARES.includes(t1) && t2 === "COMPROVANTE_PAGAMENTO") || (DOCUMENTOS_COMPLEMENTARES.includes(t2) && t1 === "COMPROVANTE_PAGAMENTO");
  return par && p.tipo === "DESPESA_PAGA" && q.tipo === "DESPESA_PAGA";
};

/** Pagamento/estorno comprovado no Financeiro, por chave forte (idTransacao ou linha digitável) — nunca por valor. */
function pagamentoPorChave(chave, pagamentos) {
  if (!chave) return null;
  return (pagamentos ?? []).find((x) => x.chave === chave || (x.idTransacao && `PIX:${x.idTransacao}` === chave)) ?? null;
}

/**
 * @param {object} c
 * @param {object} c.proposta
 * @param {string} c.hoje                       AAAA-MM-DD (o "hoje" da simulação — a política vigente é a de HOJE)
 * @param {readonly object[]} c.politicas       já validadas (as de hoje)
 * @param {readonly object[]} [c.outras]        demais propostas (qualquer estado) da mesma organização
 * @param {readonly object[]} [c.contas]        títulos do Financeiro da unidade da proposta: {id,situacao,valorOriginalCentavos,saldoCentavos,vencimento,descricao,favorecido}
 * @param {readonly object[]} [c.pagamentos]    pagamentos já registrados: {obrigacaoId,valorCentavos,estornadoCentavos,dataPagamento,favorecido,idTransacao?,chave?}
 * @param {number} [c.acumuladoCentavos]
 */
export function reavaliarProposta({ proposta: p0, hoje, politicas, outras = [], contas = [], pagamentos = [], acumuladoCentavos = 0 }) {
  const ef = leituraEfetiva(p0.leitura);
  const p = { ...p0, leitura: ef.leitura };
  const l = p.leitura;
  const motivos = [], evidencias = [];
  const base = { propostaId: p.id, tipo: p.tipo, valorCentavos: p.valorCentavos ?? null, unidadeId: p.unidadeId ?? null, situacaoAnterior: p.estado, simulacao: true, executaria: false, leituraComplementada: ef.complementos, alertasDeLeitura: ef.alertas };
  const fim = (situacao, extra = {}) => Object.freeze({ ...base, situacao, motivos: Object.freeze([...new Set(motivos)]), evidencias: Object.freeze(evidencias), correlacao: { tipo: CORRELACAO.NENHUMA, ...extra.correlacao }, autonomiaVigente: extra.autonomiaVigente ?? null,
    acaoSugerida: extra.acaoSugerida ?? "AGUARDAR_DECISAO_HUMANA", precisaAutorizacaoHumana: extra.precisaAutorizacaoHumana ?? true, informacaoExterna: extra.informacaoExterna ?? null });

  if (p.estado !== "AGUARDANDO_REVISAO") { motivos.push(`ESTADO_${p.estado}`); return fim(SITUACAO_REAVALIACAO.OBSOLETA, { acaoSugerida: "NENHUMA", precisaAutorizacaoHumana: false }); }

  const chave = chaveDaProposta(p);
  // 1) Estorno / cancelamento: o comprovante diz CANCELADA, ou o Financeiro tem o pagamento por essa chave estornado.
  const pg = pagamentoPorChave(chave, pagamentos);
  if (l.situacaoTransacao === "CANCELADA") { motivos.push("COMPROVANTE_DE_TRANSACAO_CANCELADA"); return fim(SITUACAO_REAVALIACAO.ESTORNADA, { acaoSugerida: "DESCARTAR_COM_JUSTIFICATIVA" }); }
  if (pg && (pg.estornadoCentavos ?? 0) > 0) {
    evidencias.push({ tipo: "PAGAMENTO_ESTORNADO_NO_FINANCEIRO", forca: "FORTE" }); motivos.push("PAGAMENTO_ESTORNADO");
    return fim(SITUACAO_REAVALIACAO.ESTORNADA, { acaoSugerida: "NAO_BAIXAR_E_REVISAR_O_ESTORNO", correlacao: { tipo: CORRELACAO.DUPLICADA, obrigacaoId: pg.obrigacaoId ?? null } });
  }
  // 2) Já resolvida com evidência FORTE (a mesma chave já está em pagamento registrado ou em proposta aplicada).
  if (pg) { evidencias.push({ tipo: "CHAVE_JA_REGISTRADA_NO_FINANCEIRO", forca: "FORTE" }); motivos.push("PAGAMENTO_JA_REGISTRADO_COM_A_MESMA_CHAVE"); return fim(SITUACAO_REAVALIACAO.JA_RESOLVIDA_COM_EVIDENCIA, { acaoSugerida: "ENCERRAR_COMO_DUPLICADA_APOS_CONFIRMACAO", correlacao: { tipo: CORRELACAO.DUPLICADA, obrigacaoId: pg.obrigacaoId ?? null } }); }
  const aplicadaIgual = outras.find((o) => o.id !== p.id && o.estado === "APLICADA" && temForte(evidenciasEntre(p, o)));
  if (aplicadaIgual) { evidencias.push(...evidenciasEntre(p, aplicadaIgual)); motivos.push("PROPOSTA_APLICADA_COM_A_MESMA_CHAVE"); return fim(SITUACAO_REAVALIACAO.JA_RESOLVIDA_COM_EVIDENCIA, { acaoSugerida: "ENCERRAR_COMO_DUPLICADA_APOS_CONFIRMACAO", correlacao: { tipo: CORRELACAO.DUPLICADA, propostaIrmaId: aplicadaIgual.id } }); }

  // 3) Correlação com outra proposta EM REVISÃO: complementar só com evidência além de "chegaram juntos".
  for (const q0 of outras) {
    if (q0.id === p.id || q0.estado !== "AGUARDANDO_REVISAO") continue;
    const q = { ...q0, leitura: leituraEfetiva(q0.leitura).leitura };
    const ev = evidenciasEntre(p, q);
    if (!ev.length) continue;
    const fortes = temForte(ev);
    const valorFav = ev.some((e) => e.tipo === "VALOR_IGUAL") && ev.some((e) => e.tipo === "FAVORECIDO_COMPATIVEL");
    if (ehComplemento(p, q) && (fortes || valorFav || ev.some((e) => e.tipo === "NUMERO_DO_DOCUMENTO_IGUAL_E_FAVORECIDO_COMPATIVEL"))) {
      evidencias.push(...ev); motivos.push(fortes ? "DOCUMENTOS_COMPLEMENTARES_COM_CHAVE_COMUM" : "DOCUMENTOS_COMPLEMENTARES_VALOR_E_FAVORECIDO");
      const principal = l.tipoDocumento === "COMPROVANTE_PAGAMENTO" ? p.id : q.id;
      return fim(SITUACAO_REAVALIACAO.COMPLEMENTO_DE_OUTRO_DOCUMENTO, { acaoSugerida: principal === p.id ? "MANTER_COMO_OPERACAO_PRINCIPAL" : "ANEXAR_A_OPERACAO_PRINCIPAL", correlacao: { tipo: CORRELACAO.COMPLEMENTAR, propostaIrmaId: q.id, operacaoPrincipalId: principal } });
    }
    if (fortes) { evidencias.push(...ev); motivos.push("MESMA_CHAVE_EM_OUTRA_PROPOSTA_PENDENTE"); return fim(SITUACAO_REAVALIACAO.JA_RESOLVIDA_COM_EVIDENCIA, { acaoSugerida: "MANTER_UMA_DESCARTAR_A_OUTRA_APOS_CONFIRMACAO", correlacao: { tipo: CORRELACAO.DUPLICADA, propostaIrmaId: q.id } }); }
  }

  // 3b) A conta que a proposta aponta (vínculo da própria proposta, não adivinhação) já está quitada: provável baixa por outro caminho.
  const obrId = p.comando?.entrada?.obrigacaoId ?? null;
  const apontada = obrId ? contas.find((t) => t.id === obrId) : null;
  if (apontada && (apontada.situacao === "QUITADA" || apontada.situacao === "QUITADO" || apontada.saldoCentavos === 0)) {
    evidencias.push({ tipo: "VINCULO_DA_PROPOSTA_COM_A_CONTA", forca: "MEDIA" });
    if (apontada.valorOriginalCentavos === p.valorCentavos) evidencias.push({ tipo: "VALOR_IGUAL", forca: "FRACA" });
    motivos.push("CONTA_APONTADA_JA_QUITADA");
    return fim(SITUACAO_REAVALIACAO.OBRIGACAO_JA_QUITADA, { acaoSugerida: "CONFERIR_SE_A_QUITACAO_USOU_ESTE_COMPROVANTE_E_ENCERRAR", correlacao: { tipo: CORRELACAO.OBRIGACAO_EXISTENTE, obrigacaoId: apontada.id }, informacaoExterna: "Confirmar no extrato/Financeiro que a quitação da conta corresponde a este comprovante" });
  }
  // 4) Contas do Financeiro: quitada com sinais fracos = POSSÍVEL; aberta com saldo igual = candidata (nunca baixa sozinha).
  // "Possivelmente resolvida" = conta QUITADA com o MESMO valor e data próxima; o que a torna mais ou menos provável (favorecido compatível,
  // palavra distintiva em comum, mesmo dia) só ordena a pergunta — sem chave FORTE nunca fecha a proposta.
  const dataDaProposta = l.dataPagamento ?? l.vencimento ?? l.dataEmissao;
  const quitadaParecida = contas.filter((t) => (t.situacao === "QUITADA" || t.situacao === "QUITADO" || t.saldoCentavos === 0) && t.valorOriginalCentavos === p.valorCentavos
    && proximas(dataDaProposta, t.vencimento ?? t.dataPagamento) && t.id !== obrId);
  if (quitadaParecida.length) {
    const sinais = new Set(["VALOR_IGUAL", "DATA_PROXIMA"]);
    for (const t of quitadaParecida) {
      if (favorecidosCompativeis(l.favorecido, t.favorecido ?? t.descricao)) sinais.add("FAVORECIDO_COMPATIVEL");
      else if (palavraDistintivaEmComum(l.favorecido, t.descricao)) sinais.add("PALAVRA_DISTINTIVA_EM_COMUM");
      if (dias(dataDaProposta) !== null && dias(dataDaProposta) === dias(t.vencimento ?? t.dataPagamento)) sinais.add("MESMO_DIA");
    }
    if (![...sinais].some((x) => ["FAVORECIDO_COMPATIVEL", "PALAVRA_DISTINTIVA_EM_COMUM", "MESMO_DIA"].includes(x))) { motivos.push("VALOR_E_DATA_PROXIMA_NAO_BASTAM"); }
    else {
    evidencias.push(...[...sinais].map((tipo) => ({ tipo, forca: "FRACA" }))); motivos.push("CONTA_QUITADA_PARECIDA_SEM_CHAVE_FORTE");
    return fim(SITUACAO_REAVALIACAO.POSSIVELMENTE_RESOLVIDA, { acaoSugerida: "PERGUNTAR_SE_E_O_MESMO_PAGAMENTO", correlacao: { tipo: CORRELACAO.OBRIGACAO_EXISTENTE, obrigacaoIds: quitadaParecida.map((t) => t.id) }, informacaoExterna: "Confirmar se a conta quitada é o mesmo pagamento deste documento" });
    }
  }
  const abertas = contas.filter((t) => !["QUITADA", "QUITADO", "CANCELADA", "CANCELADO"].includes(t.situacao) && t.saldoCentavos > 0
    && t.saldoCentavos === p.valorCentavos);
  if (abertas.length === 1) {
    const forte = favorecidosCompativeis(l.favorecido, abertas[0].favorecido ?? abertas[0].descricao) || palavraDistintivaEmComum(l.favorecido, abertas[0].descricao);
    evidencias.push({ tipo: "SALDO_IGUAL_AO_VALOR", forca: "FRACA" }, ...(forte ? [{ tipo: "FAVORECIDO_COMPATIVEL", forca: "FRACA" }] : []), ...(l.vencimento && l.vencimento === abertas[0].vencimento ? [{ tipo: "VENCIMENTO_IGUAL", forca: "FRACA" }] : [])); motivos.push("CONTA_ABERTA_COMPATIVEL");
    return fim(SITUACAO_REAVALIACAO.OBRIGACAO_EXISTENTE, { acaoSugerida: p.tipo === "NOVA_OBRIGACAO" ? "ANEXAR_O_DOCUMENTO_A_CONTA_EXISTENTE_APOS_CONFIRMACAO" : "TRANSFORMAR_EM_BAIXA_DA_CONTA_APOS_CONFIRMACAO", correlacao: { tipo: CORRELACAO.OBRIGACAO_EXISTENTE, obrigacaoId: abertas[0].id }, informacaoExterna: forte ? null : "Confirmar que a conta aberta é deste pagamento (só o valor coincide)" });
  }
  if (abertas.length > 1) { motivos.push("VARIAS_CONTAS_ABERTAS_COM_O_MESMO_SALDO"); return fim(SITUACAO_REAVALIACAO.VARIAS_OBRIGACOES, { acaoSugerida: "ESCOLHER_A_CONTA", correlacao: { tipo: CORRELACAO.OBRIGACAO_EXISTENTE, obrigacaoIds: abertas.map((t) => t.id) } }); }

  // 5) Política VIGENTE hoje + leitura ATUAL do comprovante.
  if (p.tipo === "NOVA_OBRIGACAO") {
    // conta a pagar a partir de boleto/nota: política CONTA_A_PAGAR (não exige comprovante de pagamento)
    const d = decidirAutonomia({ politicas, operacao: OPERACAO.CONTA_A_PAGAR, organizacaoId: p.organizacaoId, unidadeId: p.unidadeId, valorCentavos: p.valorCentavos, hoje });
    motivos.push(...d.motivos);
    const autonomiaVigente = { nivel: d.nivel, motivos: d.motivos, operacao: OPERACAO.CONTA_A_PAGAR };
    return d.nivel === NIVEL.APLICAR_AUTOMATICO ? fim(SITUACAO_REAVALIACAO.APTA_PELA_POLITICA_VIGENTE, { autonomiaVigente, acaoSugerida: "SEGUIR_O_FLUXO_NORMAL_DE_EXECUCAO" }) : fim(SITUACAO_REAVALIACAO.PERMANECE_PENDENTE, { autonomiaVigente });
  }
  const comprovante = l.tipoDocumento === "COMPROVANTE_PAGAMENTO" ? avaliarComprovante(l, { hoje }) : null;
  if (l.tipoDocumento === "COMPROVANTE_PAGAMENTO" && comprovante && !comprovante.apto) { motivos.push(...comprovante.motivos); return fim(SITUACAO_REAVALIACAO.DOCUMENTO_INCONSISTENTE, { autonomiaVigente: { nivel: NIVEL.SOMENTE_PROPOR, motivos: comprovante.motivos } }); }
  const operacao = p.tipo === "DESPESA_PAGA" ? OPERACAO.DESPESA_DOCUMENTAL : OPERACAO.BAIXA_DOCUMENTAL;
  const decisao = decidirAutonomia({ politicas, operacao, organizacaoId: p.organizacaoId, unidadeId: p.unidadeId, valorCentavos: p.valorCentavos, hoje, conciliacao: { situacao: "AGUARDANDO_EXTRATO" }, comprovante, acumuladoCentavos });
  const autonomiaVigente = { nivel: decisao.nivel, motivos: decisao.motivos, operacao };
  motivos.push(...decisao.motivos);
  if (comprovante && !comprovante.comIdentificador) { if (ef.alertas.length) motivos.push("ID_LIDO_COM_TAMANHO_INVALIDO_PROVAVEL_ERRO_DE_LEITURA"); return fim(SITUACAO_REAVALIACAO.SEM_IDENTIFICADOR, { autonomiaVigente, acaoSugerida: "CONFIRMAR_COM_FINANCEIRO_OU_AGUARDAR_EXTRATO", informacaoExterna: "Extrato bancário do dia do pagamento (sem ID da transação nem linha digitável)" }); }
  if (decisao.nivel === NIVEL.APLICAR_AUTOMATICO) return fim(SITUACAO_REAVALIACAO.APTA_PELA_POLITICA_VIGENTE, { autonomiaVigente, acaoSugerida: "SEGUIR_O_FLUXO_NORMAL_DE_EXECUCAO" });
  return fim(SITUACAO_REAVALIACAO.PERMANECE_PENDENTE, { autonomiaVigente });
}

/** Resumo comparável (antes × depois) para o relatório; nunca "reduz" pendências: conta cada situação como ela é. */
export function resumirReavaliacoes(resultados) {
  const porSituacao = {};
  for (const r of resultados) porSituacao[r.situacao] = (porSituacao[r.situacao] ?? 0) + 1;
  return Object.freeze({ total: resultados.length, porSituacao: Object.freeze(porSituacao), executariam: resultados.filter((r) => r.executaria).length });
}
