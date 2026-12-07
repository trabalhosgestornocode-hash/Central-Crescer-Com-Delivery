// MOVA 3.0 · Frente D — IDENTIDADE EMPRESARIAL centralizada (pura, sem I/O).
//
// Não cria outro cadastro: consolida o que o MOVA JÁ tem por unidade (`mova.grupo_unidade`: nome, empresa, apelidos, documentos, pagadores)
// e responde, sempre PELO PAPEL que a empresa tem no documento:
//   PAGADOR  (quem pagou)            TOMADOR   (quem contratou o serviço da nota)
//   RECEBEDOR (quem recebeu o valor)  EMITENTE  (quem emitiu a nota)      FORNECEDOR (a quem se deve)
// Regras de segurança (valem para qualquer chamador):
//  - só um DOCUMENTO completo (CPF/CNPJ) cadastrado identifica com força FORTE; nome cadastrado (razão social/titular) é FRACO;
//  - marca genérica ("subway"), apelido, coincidência parcial e a SUGESTÃO DA IA, isoladamente, NUNCA identificam;
//  - FRACO nunca autoriza escrita financeira (`podeAutorizarEscrita` = false);
//  - o mesmo documento/nome em duas unidades é AMBÍGUO (nunca escolhe);
//  - o papel importa: o documento do RECEBEDOR/FORNECEDOR/EMITENTE não identifica a unidade como PAGADOR ou TOMADOR, a menos que a própria
//    unidade esteja nesse papel (ex.: transferência entre empresas) — quem chama diz qual papel está perguntando.
import { documentoUtil, nomeCorresponde, nomeDoPagador } from "./pagador.js";

export const PAPEL = Object.freeze({ PAGADOR: "PAGADOR", TOMADOR: "TOMADOR", RECEBEDOR: "RECEBEDOR", EMITENTE: "EMITENTE", FORNECEDOR: "FORNECEDOR" });
export const FORCA = Object.freeze({ FORTE: "FORTE", FRACA: "FRACA", NENHUMA: "NENHUMA" });
export const RESULTADO = Object.freeze({ IDENTIFICADA: "IDENTIFICADA", AMBIGUA: "AMBIGUA", NAO_IDENTIFICADA: "NAO_IDENTIFICADA" });
export const ORIGEM_DOCUMENTO = Object.freeze({ DOCUMENTOS_DA_UNIDADE: "DOCUMENTOS_DA_UNIDADE", TITULAR_CADASTRADO: "TITULAR_CADASTRADO" });

/** Dígitos verificadores do CNPJ (14 dígitos). Dado sintético de teste pode não passar: use só para ALERTAR, nunca para inventar ou corrigir. */
export function cnpjValido(texto) {
  const d = String(texto ?? "").replace(/\D/g, "");
  if (!/^\d{14}$/.test(d) || /^(\d)\1{13}$/.test(d)) return false;
  const dv = (base) => { let soma = 0, peso = base.length - 7; for (const c of base) { soma += Number(c) * peso--; if (peso < 2) peso = 9; } const r = soma % 11; return r < 2 ? 0 : 11 - r; };
  return dv(d.slice(0, 12)) === Number(d[12]) && dv(d.slice(0, 13)) === Number(d[13]);
}

/** Documentos completos conhecidos de UMA unidade, com a ORIGEM de cada um (nunca inventa: só o que está cadastrado). */
export function documentosDaUnidade(unidade) {
  const achados = new Map();
  for (const d of unidade?.documentos ?? []) { const u = documentoUtil(String(d)); if (u && !achados.has(u)) achados.set(u, ORIGEM_DOCUMENTO.DOCUMENTOS_DA_UNIDADE); }
  for (const d of unidade?.pagadores?.documentos ?? []) { const u = documentoUtil(String(d)); if (u && !achados.has(u)) achados.set(u, ORIGEM_DOCUMENTO.TITULAR_CADASTRADO); }
  return Object.freeze([...achados].map(([documento, origem]) => Object.freeze({ documento, origem })));
}
/** Só os CNPJs (14 dígitos): o documento do tomador de uma NFS-e de empresa. */
export const cnpjsDaUnidade = (unidade) => Object.freeze(documentosDaUnidade(unidade).map((x) => x.documento).filter((d) => d.length === 14));

/**
 * MOVA 3.0 (PR A) — devolve as unidades com o CNPJ CONFIRMADO na Central acrescentado ao cadastro da PRÓPRIA unidade (nunca de outra).
 * `confirmados` = Map(unidadeId → CNPJ de 14 dígitos), vindo do cadastro existente (`mova.identidade_fiscal_tomador`, situação CONFIGURADO).
 * Regras: só CNPJ completo com dígitos verificadores válidos; cópia imutável (nunca altera a entrada); o documento entra em `documentos` (empresa
 * como destinatário/recebedora) e em `pagadores.documentos` (empresa como pagadora) — NUNCA como emitente/fornecedor (esses campos não identificam
 * unidade). O mesmo CNPJ confirmado em duas unidades (ou já cadastrado em outra) deixa ambas AMBÍGUAS: a identificação existente recusa escolher.
 * Matriz × filial: a comparação é do CNPJ inteiro (14 dígitos), então o CNPJ de uma filial nunca casa com o da matriz.
 */
export function comIdentidadeConfirmada(unidades, confirmados) {
  if (!confirmados || typeof confirmados.get !== "function" || confirmados.size === 0) return unidades;
  return Object.freeze(unidades.map((u) => {
    const doc = confirmados.get(u.unidadeId);
    const d = doc ? documentoUtil(String(doc)) : "";
    if (!d || d.length !== 14 || !cnpjValido(d)) return u;
    const jaTem = documentosDaUnidade(u).some((x) => x.documento === d);
    if (jaTem) return u;
    return Object.freeze({
      ...u,
      documentos: Object.freeze([...(u.documentos ?? []), d]),
      pagadores: Object.freeze({ ...(u.pagadores ?? { nomes: [] }), nomes: u.pagadores?.nomes ?? [], documentos: Object.freeze([...(u.pagadores?.documentos ?? []), d]) }),
      identidadeConfirmadaNaCentral: true,
    });
  }));
}

/** Nomes que a unidade pode ter como RAZÃO SOCIAL / TITULAR (não inclui apelido nem marca genérica). */
export function razoesSociaisDaUnidade(unidade) {
  const nomes = new Set();
  for (const n of unidade?.pagadores?.nomes ?? []) if (n) nomes.add(nomeDoPagador(n));
  if (unidade?.empresa) nomes.add(nomeDoPagador(unidade.empresa));
  return Object.freeze([...nomes]);
}

/**
 * Quem é a empresa DESTE papel no documento? `unidades` = cfg.unidades (cadastro). `documento`/`nome` = o que foi LIDO no campo daquele papel.
 * `sugestaoIa` é só registrada: nunca decide.
 * @returns {{resultado:string, forca:string, unidade:object|null, evidencia:string|null, papel:string, podeAutorizarEscrita:boolean, candidatas?:string[]}}
 */
export function identificarEmpresa({ unidades, papel, documento = null, nome = null, sugestaoIa = null }) {
  const base = { papel, sugestaoIa: sugestaoIa ?? null };
  const sem = (evidencia = null) => Object.freeze({ ...base, resultado: RESULTADO.NAO_IDENTIFICADA, forca: FORCA.NENHUMA, unidade: null, evidencia, podeAutorizarEscrita: false });
  if (!Object.values(PAPEL).includes(papel)) throw new Error(`identificarEmpresa: papel inválido (${papel})`);
  const doc = documento ? documentoUtil(String(documento)) : "";
  const porDocumento = doc ? unidades.filter((u) => documentosDaUnidade(u).some((x) => x.documento === doc)) : [];
  if (porDocumento.length === 1) return Object.freeze({ ...base, resultado: RESULTADO.IDENTIFICADA, forca: FORCA.FORTE, unidade: porDocumento[0], evidencia: "DOCUMENTO_CADASTRADO", podeAutorizarEscrita: true });
  if (porDocumento.length > 1) return Object.freeze({ ...base, resultado: RESULTADO.AMBIGUA, forca: FORCA.NENHUMA, unidade: null, evidencia: "DOCUMENTO_EM_VARIAS_UNIDADES", podeAutorizarEscrita: false, candidatas: porDocumento.map((u) => u.unidadeId) });
  const lido = nome ? nomeDoPagador(nome) : "";
  if (!lido) return sem(doc ? "DOCUMENTO_NAO_CADASTRADO" : null);
  const porNome = unidades.filter((u) => razoesSociaisDaUnidade(u).some((c) => nomeCorresponde(lido, c)));
  // um documento LIDO que não é de nenhuma unidade cadastrada e um nome que bate com outra: conflito, nunca escolhe pelo nome
  if (doc && porNome.length) return Object.freeze({ ...base, resultado: RESULTADO.AMBIGUA, forca: FORCA.NENHUMA, unidade: null, evidencia: "NOME_CADASTRADO_COM_DOCUMENTO_DIFERENTE", podeAutorizarEscrita: false, candidatas: porNome.map((u) => u.unidadeId) });
  if (porNome.length === 1) return Object.freeze({ ...base, resultado: RESULTADO.IDENTIFICADA, forca: FORCA.FRACA, unidade: porNome[0], evidencia: "RAZAO_SOCIAL_OU_TITULAR_CADASTRADO", podeAutorizarEscrita: false });
  if (porNome.length > 1) return Object.freeze({ ...base, resultado: RESULTADO.AMBIGUA, forca: FORCA.NENHUMA, unidade: null, evidencia: "NOME_EM_VARIAS_UNIDADES", podeAutorizarEscrita: false, candidatas: porNome.map((u) => u.unidadeId) });
  return sem("NOME_NAO_CADASTRADO");
}

/**
 * Os papéis de uma leitura de documento, com o campo certo para cada um (a semântica de `documentoDestinatario` depende do tipo):
 *  - COMPROVANTE_PAGAMENTO: PAGADOR = pagador/documentoPagador; RECEBEDOR = favorecido/documentoDestinatario.
 *  - NOTA_FISCAL e BOLETO:  TOMADOR (e quem paga) = pagador/documentoDestinatario; EMITENTE (ou FORNECEDOR no boleto) = favorecido/prestadorDocumento.
 */
export function papeisDaLeitura(leitura) {
  if (!leitura || typeof leitura !== "object") return Object.freeze({});
  const f = (nome, documento) => Object.freeze({ nome: nome ?? null, documento: documento ?? null });
  if (leitura.tipoDocumento === "COMPROVANTE_PAGAMENTO") return Object.freeze({ [PAPEL.PAGADOR]: f(leitura.pagador, leitura.documentoPagador), [PAPEL.RECEBEDOR]: f(leitura.favorecido, leitura.documentoDestinatario) });
  if (leitura.tipoDocumento === "NOTA_FISCAL") return Object.freeze({ [PAPEL.TOMADOR]: f(leitura.pagador, leitura.documentoDestinatario), [PAPEL.EMITENTE]: f(leitura.favorecido, leitura.prestadorDocumento) });
  if (leitura.tipoDocumento === "BOLETO") return Object.freeze({ [PAPEL.PAGADOR]: f(leitura.pagador, leitura.documentoDestinatario), [PAPEL.FORNECEDOR]: f(leitura.favorecido, leitura.prestadorDocumento) });
  return Object.freeze({});
}

/**
 * SUGESTÕES de cadastro a partir de documentos JÁ LIDOS (nunca grava, nunca decide): para cada unidade, o documento que as notas dizem ser do TOMADOR
 * quando (a) o nome lido é a razão social/titular cadastrado, (b) é sempre o MESMO documento, (c) há ocorrências suficientes. Toda sugestão exige
 * CONFIRMAÇÃO HUMANA antes de virar cadastro — o MOVA não inventa nem "aprende" CNPJ sozinho (evita o impasse: sem CNPJ nenhuma nota confere).
 * @param {{unidades:object[], leituras:{unidadeId:string, leitura:object}[], minimo?:number}} p
 */
export function sugerirDocumentosDasUnidades({ unidades, leituras, minimo = 3 }) {
  return Object.freeze(unidades.map((u) => {
    const proprias = leituras.filter((x) => x.unidadeId === u.unidadeId).map((x) => papeisDaLeitura(x.leitura)[PAPEL.TOMADOR]).filter((t) => t?.nome && documentoUtil(String(t.documento ?? "")).length === 14);
    const razoes = razoesSociaisDaUnidade(u);
    const doNome = proprias.filter((t) => razoes.some((r) => nomeCorresponde(nomeDoPagador(t.nome), r)));
    const contagem = new Map();
    for (const t of doNome) { const d = documentoUtil(String(t.documento)); contagem.set(d, (contagem.get(d) ?? 0) + 1); }
    const conhecidos = new Set(cnpjsDaUnidade(u));
    const [primeiro, ...resto] = [...contagem].sort((a, b) => b[1] - a[1]);
    const base = { unidadeId: u.unidadeId, unidade: u.nome ?? null, jaCadastrados: conhecidos.size, exigeConfirmacaoHumana: true };
    if (!primeiro) return Object.freeze({ ...base, situacao: "SEM_EVIDENCIA", motivo: proprias.length ? "NOME_LIDO_NAO_BATE_COM_O_CADASTRO" : "SEM_NOTAS_LIDAS" });
    if (resto.length) return Object.freeze({ ...base, situacao: "EVIDENCIA_CONFLITANTE", documentosDistintos: contagem.size });
    const [documento, ocorrencias] = primeiro;
    if (conhecidos.has(documento)) return Object.freeze({ ...base, situacao: "JA_CADASTRADO", ocorrencias });
    if (ocorrencias < minimo) return Object.freeze({ ...base, situacao: "EVIDENCIA_INSUFICIENTE", ocorrencias, minimo });
    return Object.freeze({ ...base, situacao: "SUGERIDO", documento, ocorrencias, dvValido: cnpjValido(documento), origem: "NOTAS_DE_ENTREGADOR_COM_TOMADOR_IGUAL_A_RAZAO_SOCIAL_CADASTRADA" });
  }));
}
