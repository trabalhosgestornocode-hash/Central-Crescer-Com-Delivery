// EMPRESA — EXPLICAÇÃO OBJETIVA DO CONFLITO (01/12). A decisão continua em `resolverUnidade` (dominio/unidade.js: legenda, texto,
// documento, pagador/titular, favorecido, sugestão da IA, empresas do grupo e unidade NÃO habilitada). Este módulo só EXPLICA, em
// palavras, o que diverge — em vez de repetir "indicações de unidades diferentes" —, para a pessoa responder UMA vez e certo.
//
// Princípios que a explicação respeita (e que a resolução já garante): o TITULAR da conta que pagou não determina a empresa da
// despesa (um comprovante pago pela conta de uma empresa pode ser despesa de outra: isso é operação entre empresas e é perguntado);
// empresa dita de forma explícita e sem conflito não é perguntada de novo; unidade não habilitada (ex.: Subway North Shopping)
// continua BLOQUEADA e é dita como tal; nada aqui amplia acesso — só nomes de empresas DA conversa são citados (mais a não habilitada
// que o próprio texto citou).
import { citacoesDoTexto } from "./unidade.js";
import { RESULTADO_PAGADOR, unidadePeloPagador } from "./pagador.js";
import { normalizarDocumento } from "./configuracao.js";

/**
 * @param {{cfg:object, grupoUnidades:string[], textos:string[], pagador?:string|null, documentoPagador?:string|null,
 *          documentoDestinatario?:string|null, sugestaoIa?:string|null, evidencia?:string|null}} p
 * @returns {string|null} frase curta (sem dados sensíveis) ou null quando não há o que explicar
 */
export function explicarConflitoDeEmpresa({ cfg, grupoUnidades, textos = [], pagador = null, documentoPagador = null, documentoDestinatario = null, sugestaoIa = null, evidencia = null }) {
  const doGrupo = cfg.unidades.filter((u) => grupoUnidades.includes(u.unidadeId));
  const naoHab = cfg.unidadesNaoHabilitadas ?? [];
  const leituras = textos.filter(Boolean).map((t) => citacoesDoTexto(t, cfg.unidades, naoHab));
  const nomes = (it) => [...new Map(it.map((u) => [u.unidadeId, u.nome])).values()];
  const citadas = nomes(leituras.flatMap((l) => [...l.fortes.values()]));
  const citadasNaoHab = nomes(leituras.flatMap((l) => [...l.naoHab.values()]));
  const pg = (pagador || documentoPagador) ? unidadePeloPagador({ unidades: cfg.unidades, pagador, documentoPagador }) : { resultado: RESULTADO_PAGADOR.SEM_EVIDENCIA, unidade: null };
  const doPagador = pg.unidade?.nome ?? null;
  const doc = documentoDestinatario ? normalizarDocumento(documentoDestinatario) : "";
  const peloDocumento = doc ? cfg.unidades.filter((u) => u.documentos.includes(doc)).map((u) => u.nome) : [];
  const sug = sugestaoIa ? nomes([...citacoesDoTexto(sugestaoIa, cfg.unidades, naoHab).fortes.values()]) : [];
  const lista = (xs) => xs.length > 1 ? `${xs.slice(0, -1).join(", ")} e ${xs.at(-1)}` : xs[0];
  const partes = [];
  if (citadasNaoHab.length) partes.push(`o texto cita ${lista(citadasNaoHab)}, que não está habilitada neste atendimento (nada é lançado nela)`);
  if (citadas.length > 1) partes.push(`o texto cita mais de uma empresa (${lista(citadas)})`);
  else if (citadas.length === 1 && doPagador && doPagador !== citadas[0]) partes.push(`o texto diz ${citadas[0]}, mas o comprovante foi pago pela conta de ${doPagador}`);
  else if (citadas.length === 1 && peloDocumento.length === 1 && peloDocumento[0] !== citadas[0]) partes.push(`o texto diz ${citadas[0]}, mas o documento está em nome de ${peloDocumento[0]}`);
  else if (citadas.length === 1 && sug.length === 1 && sug[0] !== citadas[0]) partes.push(`o texto diz ${citadas[0]}, mas a leitura do documento indica ${sug[0]}`);
  if (!citadas.length && doPagador && peloDocumento.length === 1 && peloDocumento[0] !== doPagador) partes.push(`o comprovante foi pago pela conta de ${doPagador}, mas o documento está em nome de ${peloDocumento[0]}`);
  if (!citadas.length && doPagador && sug.length === 1 && sug[0] !== doPagador) partes.push(`o comprovante foi pago pela conta de ${doPagador}, mas a leitura do documento indica ${sug[0]}`);
  if (!partes.length) {
    if (evidencia === "EMPRESA_COM_VARIAS_LOJAS") return "só a empresa foi identificada, e ela tem mais de uma loja";
    if (evidencia === "DEVEDORA_NAO_PRECISA" || evidencia === "LOJA_DESCONHECIDA") return "a empresa citada não ficou clara (só a marca, que vale para mais de uma loja)";
    return doGrupo.length > 1 ? "não encontrei no texto nem no documento qual das empresas desta conversa é a da despesa" : null;
  }
  return partes.join("; ");
}
