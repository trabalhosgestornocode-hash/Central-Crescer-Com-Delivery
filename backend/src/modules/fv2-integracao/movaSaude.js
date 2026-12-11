// SAÚDE DO MOVA — funções PURAS (sem banco, sem rede, sem envio): avaliação de alertas com deduplicação e controle de frequência, e a
// classificação de mensagens para a RECUPERAÇÃO depois de uma indisponibilidade (somente leitura; nunca reprocessa nada).
// Criado após o incidente de 11/12/2026 (MOVA desabilitado por ~24 min com /health em 200).

/** Motivos de degradação reconhecidos. A ausência de mensagens, sozinha, NUNCA é prova de indisponibilidade. */
export const ALERTA = Object.freeze({
  WORKER_INDISPONIVEL: "WORKER_INDISPONIVEL",
  FALHA_DE_INICIALIZACAO: "FALHA_DE_INICIALIZACAO",
  UNIDADE_FORA_DO_ESCOPO: "UNIDADE_FORA_DO_ESCOPO",
  DIVERGENCIA_BANCO_CONFIGURACAO: "DIVERGENCIA_BANCO_CONFIGURACAO",
  FALHA_PERSISTENTE_NO_PROCESSAMENTO: "FALHA_PERSISTENTE_NO_PROCESSAMENTO",
  GATEWAY_DESCONECTADO: "GATEWAY_DESCONECTADO",
});

/** Estado geral para a tela: OPERACIONAL | DEGRADADO | INDISPONIVEL | DESLIGADO (propositalmente). */
export function estadoGeral(s) {
  if (s.estado === "DESLIGADO") return "DESLIGADO";
  if (s.estado !== "ATIVO") return "INDISPONIVEL";
  const degradado = s.degradado === true || (s.diagnostico && s.diagnostico.ok === false) || s.gateway === "DESCONECTADO" || falhaPersistente(s);
  return degradado ? "DEGRADADO" : "OPERACIONAL";
}

/** Fila com pendências E nenhum envio bem-sucedido há tempo demais (nunca apenas "sem mensagens"). */
export function falhaPersistente(s, { limiteMs = 30 * 60_000, agoraMs = Date.now() } = {}) {
  if (!(s.filaPendente > 0)) return false;
  const ultimo = s.ultimoProcessamentoOkEm ? Date.parse(s.ultimoProcessamentoOkEm) : 0;
  return agoraMs - ultimo > limiteMs;
}

/** Quais alertas esta fotografia de saúde justifica (sem deduplicar). */
export function alertasDaSaude(s, agoraMs = Date.now()) {
  const a = [];
  if (s.estado === "FALHOU") a.push({ tipo: ALERTA.FALHA_DE_INICIALIZACAO, detalhe: { codigo: s.ultimaFalha ?? null, categoria: s.categoria ?? null } });
  if (s.estado === "RETENTANDO" && (s.tentativas ?? 0) >= 3) a.push({ tipo: ALERTA.WORKER_INDISPONIVEL, detalhe: { tentativas: s.tentativas } });
  if (s.estado === "NAO_INICIADO" && agoraMs - Date.parse(s.iniciadoEm ?? new Date(agoraMs).toISOString()) > 5 * 60_000) a.push({ tipo: ALERTA.WORKER_INDISPONIVEL, detalhe: { motivo: "NAO_INICIOU" } });
  if ((s.unidadesBloqueadas ?? 0) > 0) a.push({ tipo: ALERTA.UNIDADE_FORA_DO_ESCOPO, detalhe: { unidades: s.unidadesBloqueadas } });
  if (s.diagnostico && s.diagnostico.ok === false) a.push({ tipo: ALERTA.DIVERGENCIA_BANCO_CONFIGURACAO, detalhe: { problemas: s.diagnostico.problemas?.length ?? 0 } });
  if (falhaPersistente(s, { agoraMs })) a.push({ tipo: ALERTA.FALHA_PERSISTENTE_NO_PROCESSAMENTO, detalhe: { filaPendente: s.filaPendente } });
  if (s.gateway === "DESCONECTADO") a.push({ tipo: ALERTA.GATEWAY_DESCONECTADO, detalhe: {} });
  return a;
}

/**
 * Avaliador com DEDUPLICAÇÃO (mesmo tipo não repete dentro do intervalo) e TETO POR HORA. Só decide o que seria emitido: quem emite é
 * injetado (padrão: só registra em log interno). Nenhum disparo externo é feito aqui.
 */
export function criarAvaliadorDeAlertas({ relogio = () => Date.now(), intervaloMs = 30 * 60_000, maximoPorHora = 6 } = {}) {
  const ultimo = new Map();      // tipo -> último disparo (ms)
  let janela = []; // disparos da última hora
  return Object.freeze({
    avaliar(saude) {
      const agora = relogio();
      janela = janela.filter((t) => agora - t < 3_600_000);
      const novos = [];
      for (const al of alertasDaSaude(saude, agora)) {
        if (agora - (ultimo.get(al.tipo) ?? -Infinity) < intervaloMs) continue;   // deduplicado
        if (janela.length >= maximoPorHora) break;                                   // controle de frequência
        ultimo.set(al.tipo, agora); janela.push(agora); novos.push({ ...al, em: new Date(agora).toISOString() });
      }
      return novos;
    },
    /** Quando a condição some, o próximo episódio pode alertar de novo. */
    resolvidos(saude) {
      const ativos = new Set(alertasDaSaude(saude, relogio()).map((x) => x.tipo));
      for (const t of [...ultimo.keys()]) if (!ativos.has(t)) ultimo.delete(t);
    },
  });
}

/**
 * RECUPERAÇÃO — classifica cada mensagem do período confrontando gateway × MOVA. SOMENTE LEITURA: devolve uma relação para conferência
 * humana; não reprocessa, não grava e não chama nenhuma rota. Cada linha traz o que já existe (resposta/proposta) para evitar duplicidade.
 * @param {{gateway?:Array<{id:string,em?:string,deMim?:boolean}>, eventos:Array<{mensagem_id:string,evento_id?:string}>,
 *          pendentes?:Array<{mensagem_id:string,resolvida_em?:string|null}>, respostas?:Array<{evento_id:string}>, propostas?:Array<{evento_id:string,id?:string,estado?:string}>}} d
 */
export function classificarMensagens(d) {
  const eventos = new Map((d.eventos ?? []).map((e) => [e.mensagem_id, e]));
  const pend = new Map((d.pendentes ?? []).map((p) => [p.mensagem_id, p]));
  const respEv = new Set((d.respostas ?? []).map((r) => r.evento_id));
  const propEv = new Map((d.propostas ?? []).map((p) => [p.evento_id, p]));
  const linhas = [];
  const vistos = new Set();
  const doEvento = (id, e, noGateway) => {
    const p = pend.get(id); const prop = propEv.get(e.evento_id);
    let situacao;
    if (p && !p.resolvida_em) situacao = "PENDENTE";
    else if (respEv.has(e.evento_id) || prop) situacao = "PROCESSADA";
    else situacao = "RECEBIDA_SEM_RESPOSTA";   // chegou ao MOVA, sem resposta nem proposta: conferir se foi ignorada de propósito
    return { mensagemId: id, situacao, noGateway, noMova: true, propostaId: prop?.id ?? null, propostaEstado: prop?.estado ?? null, jaRespondida: respEv.has(e.evento_id) };
  };
  for (const g of d.gateway ?? []) {
    vistos.add(g.id);
    const e = eventos.get(g.id);
    if (g.deMim === true && !e) { linhas.push({ mensagemId: g.id, situacao: "ENVIADA_PELO_PROPRIO_NUMERO", noGateway: true, noMova: false }); continue; }
    linhas.push(e ? doEvento(g.id, e, true) : { mensagemId: g.id, situacao: "SEM_REGISTRO_NA_MOVA", noGateway: true, noMova: false, acao: "CONFERIR_NO_RELE_E_NO_APARELHO" });
  }
  for (const [id, e] of eventos) if (!vistos.has(id)) linhas.push({ ...doEvento(id, e, d.gateway ? false : null), situacao: d.gateway ? "NAO_CONFIRMADA_PELO_GATEWAY" : doEvento(id, e, null).situacao });
  return { linhas, resumo: linhas.reduce((r, l) => ({ ...r, [l.situacao]: (r[l.situacao] ?? 0) + 1 }), {}), reprocessamentoAutomatico: false };
}
