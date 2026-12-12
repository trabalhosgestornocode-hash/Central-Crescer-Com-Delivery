// MOVA — INDICADORES DE QUALIDADE (somente leitura). Compõe, a partir de contagens já gravadas (mova.decisao, proposta, resposta,
// atendimento_metrica, notificacao_pagamento, aprovacao, fila), o que cada etapa do atendimento deixou — SEM gravar nada e SEM
// texto de conversa nem valor financeiro.
//
// Cada indicador diz de onde vem e se é MEDIDO ou só PROXY. O que o sistema ainda não consegue saber NÃO é inventado:
//   - entregue: não há recibo de entrega do Gateway gravado (ver 0026) ⇒ `entregue.medido = false`; mostra "aceita pelo WhatsApp" (ENVIADA)
//     e "sem entrega reportada" (o Gateway avisou que a mensagem não chegou aos aparelhos);
//   - intenção correta e pergunta desnecessária exigem um rótulo humano que não existe ⇒ só proxies explícitos (ver `como`).
export const OBSOLETA_APOS_DIAS = 7;

const soma = (xs, f = (x) => x.n) => xs.reduce((t, x) => t + Number(f(x) ?? 0), 0);
const dos = (xs, pred) => soma(xs.filter(pred));
const somarPor = (xs, campo) => { const o = {}; for (const x of xs) o[x[campo]] = (o[x[campo]] ?? 0) + Number(x.n ?? 0); return o; };

/**
 * @param {object} b contagens brutas (ver infra/postgres.js → indicadores.coletar)
 * @returns {object} indicadores com definição
 */
export function montarIndicadores(b, { desde = null, ate = null, escopo = "UNIDADE" } = {}) {
  const dec = b.decisoes ?? [];
  const porDecisao = (d) => soma(dec.filter((x) => x.decisao === d));
  const resp = b.respostas ?? [];
  const metr = b.metricas ?? [];
  const noti = b.notificacoes ?? [];
  const aprov = b.aprovacoes ?? [];
  const props = b.propostas ?? [];
  const pedirInfo = dec.filter((x) => x.decisao === "PEDIR_INFORMACAO");
  const executadas = porDecisao("EXECUTADO");
  const rejeitadas = dos(props, (x) => x.estado === "REJEITADA");
  const aplicadas = dos(props, (x) => x.estado === "APLICADA");
  const enviadas = dos(resp, (x) => x.estado === "ENVIADA");
  return {
    periodo: { desde, ate }, escopo,
    recebida: { total: b.eventos?.recebidos ?? null, como: "eventos gravados no período (cada mensagem do WhatsApp aceita pelo canal)" },
    processada: { total: b.eventos?.comDecisao ?? 0, semDecisao: Math.max(0, (b.eventos?.recebidos ?? 0) - (b.eventos?.comDecisao ?? 0)), como: "eventos com ao menos uma decisão do MOVA" },
    decisoes: somarPor(dec, "decisao"),
    intencaoCorreta: { medido: false, proxy: { aplicadasPelaPessoa: aplicadas, rejeitadasPelaPessoa: rejeitadas, taxaDeRejeicao: aplicadas + rejeitadas ? rejeitadas / (aplicadas + rejeitadas) : null },
      como: "não há rótulo de verdade; proposta rejeitada por quem revisa é o sinal de interpretação errada" },
    operacaoExecutada: { total: executadas, como: "decisão EXECUTADO (autonomia dentro da política)" },
    aguardandoRevisao: { total: b.aguardando?.total ?? 0, maisDe7Dias: b.aguardando?.antigas ?? 0, como: "propostas em AGUARDANDO_REVISAO agora (qualquer data)" },
    duplicidadeEvitada: { total: porDecisao("DUPLICADO"), como: "mensagens/documentos repetidos reconhecidos e não reprocessados" },
    falhaDeInterpretacao: { total: dos(metr, (x) => x.via === "FALHA") + porDecisao("FALHOU"), como: "atendimento com via FALHA + decisões FALHOU" },
    falhaTecnica: { filaFalhou: b.filaTecnica?.falhou ?? 0, envioFalhou: dos(resp, (x) => x.estado === "FALHOU"), envioExpirado: dos(resp, (x) => x.estado === "EXPIRADA"), como: "fila FALHOU + mensagens de saída FALHOU/EXPIRADA" },
    notificacaoEnviada: { total: enviadas, notificacoesDePagamento: dos(noti, (x) => x.estado === "ENVIADO"), como: "mensagem aceita pelo WhatsApp (ENVIADA); não prova leitura nem chegada ao aparelho" },
    notificacaoEntregue: { medido: false, total: null, semEntregaReportada: b.reenviosSemEntrega ?? null,
      como: "o Gateway ainda não grava recibo de entrega; só o aviso de NÃO entrega (reenvio) é registrado" },
    perguntaDesnecessaria: { medido: false, perguntasFeitas: soma(pedirInfo), porMotivo: Object.fromEntries(pedirInfo.map((x) => [x.motivo, Number(x.n)])),
      como: "sem rótulo humano; mostra todas as perguntas por motivo para revisão amostral" },
    propostaObsoleta: { total: b.aguardando?.antigas ?? 0, pendenciasExpiradas: dos(pedirInfo, (x) => x.motivo === "PENDENCIA_EXPIRADA"),
      como: `aguardando revisão há mais de ${OBSOLETA_APOS_DIAS} dias + pendências de esclarecimento expiradas` },
    intervencaoHumana: { total: soma(aprov), porAcao: Object.fromEntries(aprov.map((x) => [x.acao, Number(x.n)])), perguntasAoUsuario: soma(pedirInfo), como: "aprovações/rejeições por usuário + perguntas de esclarecimento" },
    atendimento: { porVia: somarPor(metr, "via") },
  };
}

/** Rota segura: nada de gravação; se o armazenamento não tem a leitura (memória/sem migração), diz que está indisponível. */
export async function consultarIndicadores({ armazenamento, organizacaoId, unidadeId, desde, ate, geral = false }) {
  if (typeof armazenamento?.indicadores?.coletar !== "function") return { disponivel: false, motivo: "SEM_LEITURA_DE_INDICADORES" };
  const brutos = await armazenamento.indicadores.coletar({ organizacaoId, unidadeId, desde, ate, geral });
  return { disponivel: true, ...montarIndicadores(brutos, { desde, ate, escopo: geral ? "GERAL" : "UNIDADE" }) };
}
