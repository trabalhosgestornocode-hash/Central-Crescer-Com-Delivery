// AUDITORIA HISTÓRICA A PARTIR DA EXPORTAÇÃO DO WHATSAPP (10/12/2026). Separada do processamento das mensagens novas:
// - só LÊ a exportação local (texto + anexos) e devolve uma PRÉVIA; não grava, não enfileira, não responde no grupo, não paga;
// - cada anexo é casado com a mensagem original da MOVA pelo SHA-256 (o mesmo arquivo recebido pelo Gateway) — nunca por nome/data;
// - a classificação de duplicidade usa evidências fortes (ID da transação, linha digitável, chave da nota, hash do arquivo);
//   valor sozinho, ou valor + data, NUNCA prova identidade: vira POSSIVEL_DUPLICIDADE para decisão humana.
// Funções puras (sem E/S): o script de linha de comando faz a leitura dos arquivos.

/** Situações da prévia (Etapa 2 — North). */
export const CLASSIFICACAO = Object.freeze({
  NOVA_COMPROVADA: "NOVA_OBRIGACAO_COMPROVADA",
  EXISTENTE: "OBRIGACAO_EXISTENTE",
  PAGA: "OBRIGACAO_PAGA",
  PARCIAL: "OBRIGACAO_PARCIALMENTE_PAGA",
  POSSIVEL_DUPLICIDADE: "POSSIVEL_DUPLICIDADE",
  OUTRA_EMPRESA: "PAGAMENTO_POR_OUTRA_EMPRESA",
  DOCUMENTO_INSUFICIENTE: "DOCUMENTO_INSUFICIENTE",
  CLASSIFICACAO_PENDENTE: "CLASSIFICACAO_PENDENTE",
  VINCULO_PENDENTE: "VINCULO_EMPRESARIAL_PENDENTE",
});

const ANDROID = /^(\d{2})\/(\d{2})\/(\d{4}),? (\d{2}):(\d{2})(?::\d{2})? - ([^:]+?): ([\s\S]*)$/;
const IOS = /^\[(\d{2})\/(\d{2})\/(\d{4}),? (\d{2}):(\d{2})(?::\d{2})?\] ([^:]+?): ([\s\S]*)$/;
const ANEXO = [/^‎?<anexado: ([^>]+)>$/i, /^‎?<attached: ([^>]+)>$/i, /^‎?(.+?\.(?:jpe?g|png|webp|pdf|opus|ogg|mp4|docx?|xlsx?))\s+\((?:arquivo anexado|file attached)\)$/i];

/**
 * Lê o `_chat.txt`/`Conversa do WhatsApp com ….txt` exportado. Aceita os formatos Android e iOS; linhas sem cabeçalho continuam a
 * mensagem anterior (legendas com quebra de linha). Mensagens de sistema (sem remetente) são descartadas.
 * @returns {{em:string, remetente:string, texto:string, anexo:string|null, linha:number}[]}
 */
export function lerConversaExportada(texto) {
  const saida = [];
  const linhas = String(texto ?? "").replace(/\r\n?/g, "\n").split("\n");
  linhas.forEach((bruta, i) => {
    const linha = bruta.replace(/^‎/, "");
    const m = ANDROID.exec(linha) ?? IOS.exec(linha);
    if (m) {
      const [, d, mes, a, h, min, remetente, corpo] = m;
      saida.push({ em: `${a}-${mes}-${d} ${h}:${min}`, remetente: remetente.trim(), texto: corpo, anexo: null, linha: i + 1 });
    } else if (saida.length && linha.trim()) {
      saida.at(-1).texto += `\n${linha}`;
    }
  });
  for (const msg of saida) {
    const [primeira, ...resto] = msg.texto.split("\n");
    const anexo = ANEXO.map((re) => re.exec(primeira.trim())).find(Boolean);
    if (anexo) { msg.anexo = anexo[1].trim(); msg.texto = resto.join("\n").trim(); }
    else msg.texto = msg.texto.trim();
  }
  return saida;
}

/**
 * Casa os anexos da exportação com as mensagens registradas pela MOVA (manifesto privado: id, sha256, data, legenda).
 * `arquivos`: [{ nome, sha256, tamanhoBytes }] calculados localmente. O casamento é SÓ por sha256; o nome do arquivo liga o anexo à
 * linha da conversa exportada (legenda/data do próprio export).
 * @returns {{ casados: object[], semRegistroNaMova: object[], faltantes: object[] }}
 */
export function casarAnexos({ mensagens, arquivos, manifesto }) {
  const porSha = new Map(arquivos.filter((a) => /^[0-9a-f]{64}$/.test(a.sha256 ?? "")).map((a) => [a.sha256, a]));
  const porNome = new Map(mensagens.filter((m) => m.anexo).map((m) => [m.anexo, m]));
  const casados = [];
  const faltantes = [];
  for (const item of manifesto) {
    const arquivo = item.sha256 ? porSha.get(item.sha256) : null;
    if (arquivo) casados.push({ ...item, arquivo: arquivo.nome, tamanhoBytes: arquivo.tamanhoBytes, mensagemExportada: porNome.get(arquivo.nome) ?? null });
    else faltantes.push({ ...item, motivo: item.sha256 ? "ARQUIVO_NAO_ESTA_NA_EXPORTACAO" : "SEM_HASH_REGISTRADO" });
  }
  const conhecidos = new Set(manifesto.map((i) => i.sha256).filter(Boolean));
  const semRegistroNaMova = arquivos.filter((a) => !conhecidos.has(a.sha256)).map((a) => ({ ...a, mensagemExportada: porNome.get(a.nome) ?? null }));
  return { casados, semRegistroNaMova, faltantes };
}

const digitos = (t) => String(t ?? "").replace(/\D/g, "");
const semEspaco = (t) => String(t ?? "").replace(/\s+/g, "").toUpperCase();

/** Chaves FORTES de identidade de um documento (qualquer uma igual ⇒ mesmo documento/pagamento). */
export function chavesFortes(doc) {
  const k = [];
  const id = semEspaco(doc.idTransacao);
  if (id.length >= 20) k.push(`TX:${id}`);
  const linha = digitos(doc.linhaDigitavel);
  if (linha.length >= 44) k.push(`LD:${linha}`);
  const nf = digitos(doc.chaveNota);
  if (nf.length === 44) k.push(`NF:${nf}`);
  if (/^[0-9a-f]{64}$/.test(doc.sha256 ?? "")) k.push(`SHA:${doc.sha256}`);
  return k;
}

/**
 * Compara um documento recuperado com as obrigações/propostas já existentes e entre si.
 * - chave forte igual ⇒ mesmo documento (DUPLICADO_CERTO: nunca vira conta nova);
 * - mesmo favorecido (documento) + valor + competência ⇒ POSSIVEL_DUPLICIDADE;
 * - só valor (com ou sem data) igual ⇒ POSSIVEL_DUPLICIDADE fraca (nunca descarte automático).
 * @returns {{ tipo: "DUPLICADO_CERTO"|"POSSIVEL_DUPLICIDADE"|"POSSIVEL_DUPLICIDADE_FRACA"|"SEM_COINCIDENCIA", com: object|null, evidencia: string|null }}
 */
export function compararComExistentes(doc, existentes) {
  const minhas = new Set(chavesFortes(doc));
  for (const e of existentes) {
    const comum = chavesFortes(e).find((x) => minhas.has(x));
    if (comum) return { tipo: "DUPLICADO_CERTO", com: e, evidencia: comum.split(":")[0] };
  }
  const favorecido = digitos(doc.documentoFavorecido);
  if (favorecido && doc.valorCentavos && doc.competencia) {
    const e = existentes.find((x) => digitos(x.documentoFavorecido) === favorecido && x.valorCentavos === doc.valorCentavos && x.competencia === doc.competencia);
    if (e) return { tipo: "POSSIVEL_DUPLICIDADE", com: e, evidencia: "FAVORECIDO_VALOR_COMPETENCIA" };
  }
  if (doc.valorCentavos) {
    const e = existentes.find((x) => x.valorCentavos === doc.valorCentavos);
    if (e) return { tipo: "POSSIVEL_DUPLICIDADE_FRACA", com: e, evidencia: "SO_VALOR" };
  }
  return { tipo: "SEM_COINCIDENCIA", com: null, evidencia: null };
}

/**
 * Chave de idempotência da IMPORTAÇÃO histórica: a mesma evidência gera sempre a mesma chave (reprocessar não duplica, mesmo que a
 * conta tenha sido citada várias vezes no grupo). Ordem: transação > linha digitável > chave da nota > hash do arquivo > mensagem.
 */
export function chaveDeImportacao(doc, { unidadeId }) {
  if (!unidadeId) throw new Error("unidade obrigatória: sem unidade confirmada não há importação");
  const forte = chavesFortes(doc)[0] ?? (doc.mensagemId ? `MSG:${doc.mensagemId}` : null);
  if (!forte) throw new Error("documento sem evidência rastreável: não importável");
  return `HIST:${unidadeId}:${forte}`;
}

/**
 * Classifica um item da prévia. Nunca transforma pedido de pagamento em pagamento, nem agendamento em liquidação, nem usa a data da
 * mensagem como vencimento. `unidadeConfirmada` falso ⇒ VINCULO_EMPRESARIAL_PENDENTE (nada é gravado enquanto a unidade for dúvida).
 */
export function classificarItem(doc, { existentes = [], unidadeConfirmada, pagadorDaUnidade = null }) {
  if (!unidadeConfirmada) return { classificacao: CLASSIFICACAO.VINCULO_PENDENTE, motivo: "UNIDADE_NAO_CONFIRMADA" };
  if (!doc.valorCentavos) return { classificacao: CLASSIFICACAO.DOCUMENTO_INSUFICIENTE, motivo: "VALOR_NAO_COMPROVADO" };
  const dup = compararComExistentes(doc, existentes);
  if (dup.tipo === "DUPLICADO_CERTO") {
    const e = dup.com;
    if (e.situacao === "CANCELADA") return { classificacao: CLASSIFICACAO.POSSIVEL_DUPLICIDADE, motivo: "IGUAL_A_REGISTRO_CANCELADO", com: e.id };
    if (doc.tipoDocumento === "COMPROVANTE_PAGAMENTO" && e.situacao === "ABERTA") return { classificacao: CLASSIFICACAO.PAGA, motivo: "COMPROVANTE_DE_CONTA_EXISTENTE", com: e.id };
    return { classificacao: CLASSIFICACAO.EXISTENTE, motivo: `MESMA_EVIDENCIA_${dup.evidencia}`, com: e.id };
  }
  if (dup.tipo !== "SEM_COINCIDENCIA") return { classificacao: CLASSIFICACAO.POSSIVEL_DUPLICIDADE, motivo: dup.evidencia, com: dup.com.id };
  const pago = doc.tipoDocumento === "COMPROVANTE_PAGAMENTO" && doc.situacaoTransacao === "CONCLUIDA" && doc.dataPagamento;
  if (pago && pagadorDaUnidade === false) return { classificacao: CLASSIFICACAO.OUTRA_EMPRESA, motivo: "PAGADOR_DE_OUTRA_EMPRESA" };
  if (pago) return { classificacao: CLASSIFICACAO.NOVA_COMPROVADA, motivo: "PAGA_POR_COMPROVANTE", paga: true };
  if (doc.tipoDocumento === "COMPROVANTE_PAGAMENTO") return { classificacao: CLASSIFICACAO.DOCUMENTO_INSUFICIENTE, motivo: "AGENDAMENTO_OU_SEM_LIQUIDACAO" };
  if (!doc.vencimento) return { classificacao: CLASSIFICACAO.DOCUMENTO_INSUFICIENTE, motivo: "VENCIMENTO_NAO_COMPROVADO" };
  if (!doc.categoria) return { classificacao: CLASSIFICACAO.CLASSIFICACAO_PENDENTE, motivo: "CATEGORIA_A_DEFINIR" };
  return { classificacao: CLASSIFICACAO.NOVA_COMPROVADA, motivo: "CONTA_A_PAGAR_DOCUMENTADA", paga: false };
}
