// MOVA — PDF PROTEGIDO POR SENHA (10/12/2026).
//
// Faturas (ex.: operadora de telefonia) chegam no grupo como PDF criptografado, com a senha escrita na legenda ("fatura ... senha 12345").
// A IA não aceita PDF criptografado (a contagem de tokens responde 400) e a mensagem virava "arquivo pesado demais".
// Aqui o PDF é aberto NO SERVIDOR (pdfjs-dist, já dependência do backend) com as senhas candidatas tiradas da legenda, e só o TEXTO
// extraído vai para a IA. Nada é gravado: o arquivo original continua no cofre como veio; a senha não é registrada em log nem na saída.
// PDF sem texto (digitalizado como imagem) ou sem senha válida na legenda volta como falha com código próprio, para o MOVA pedir a senha.

export const MAXIMO_DE_SENHAS = 8;
export const MAXIMO_DE_PAGINAS = 20;
export const MAXIMO_DE_CARACTERES = 30_000;

export const RESULTADO_PDF = Object.freeze({ ABERTO: "ABERTO", SENHA_AUSENTE: "SENHA_AUSENTE", SENHA_INVALIDA: "SENHA_INVALIDA", SEM_TEXTO: "SEM_TEXTO", ILEGIVEL: "ILEGIVEL" });

/** O PDF tem dicionário de criptografia (/Encrypt no trailer)? Busca no binário, sem abrir o arquivo. */
export function pdfCriptografado(bytes) {
  if (!bytes || bytes.length < 5) return false;
  return Buffer.from(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.length).includes("/Encrypt", 0, "latin1");
}

/**
 * Senhas candidatas na legenda: primeiro o que vem logo depois de "senha" (ex.: "senha: 12345", "senha é ab12"), depois os demais
 * trechos com dígito (3 a 32 caracteres) — muitas faturas usam parte do CPF/CNPJ do titular. Sem duplicatas, no máximo MAXIMO_DE_SENHAS.
 */
export function senhasDaLegenda(texto) {
  const t = String(texto ?? "");
  const lista = [];
  const juntar = (s) => {
    for (const v of [s, s.replace(/[.,;:!?)"']+$/, ""), s.replace(/\D/g, "")]) if (v && v.length >= 3 && v.length <= 32 && !lista.includes(v)) lista.push(v);
  };
  for (const m of t.matchAll(/\bsenha\s*(?:[:=\-]|é|e|eh)?\s*([^\s]+)/gi)) juntar(m[1]);
  for (const m of t.matchAll(/[^\s]*\d[^\s]*/g)) juntar(m[0]);
  return lista.slice(0, MAXIMO_DE_SENHAS);
}

/** Texto do documento já aberto: por página, itens agrupados em linhas (mesma altura), da esquerda para a direita. */
async function textoDoDocumento(doc) {
  const paginas = [];
  for (let n = 1; n <= Math.min(doc.numPages, MAXIMO_DE_PAGINAS); n++) {
    const itens = (await (await doc.getPage(n)).getTextContent()).items.filter((i) => typeof i.str === "string" && i.str.trim() !== "");
    const linhas = new Map();
    for (const i of itens) {
      const y = Math.round(i.transform[5] / 3) * 3;
      if (!linhas.has(y)) linhas.set(y, []);
      linhas.get(y).push({ x: i.transform[4], t: i.str.trim() });
    }
    const texto = [...linhas.entries()].sort((a, b) => b[0] - a[0]).map(([, l]) => l.sort((a, b) => a.x - b.x).map((p) => p.t).join(" ")).join("\n");
    paginas.push(`[página ${n}]\n${texto}`);
  }
  return paginas.join("\n\n").slice(0, MAXIMO_DE_CARACTERES);
}

/**
 * Abre o PDF criptografado: primeiro sem senha (PDF com senha só de PROPRIETÁRIO abre assim), depois com cada candidata.
 * @param {Uint8Array} bytes
 * @param {string|null} legenda
 * @param {{pdfjs?:object}} [deps] para teste
 * @returns {Promise<{resultado:string, texto?:string, comSenha?:boolean}>}
 */
export async function abrirPdfProtegido(bytes, legenda, { pdfjs = null } = {}) {
  const lib = pdfjs ?? await import("pdfjs-dist/legacy/build/pdf.mjs");
  const tentativas = [null, ...senhasDaLegenda(legenda)];
  let pediuSenha = false;
  for (const senha of tentativas) {
    let doc = null;
    try {
      doc = await lib.getDocument({ data: Uint8Array.from(bytes), ...(senha === null ? {} : { password: senha }), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
      const texto = await textoDoDocumento(doc);
      if (!/[0-9A-Za-zÀ-ú]{2}/.test(texto.replace(/\[página \d+\]/g, ""))) return { resultado: RESULTADO_PDF.SEM_TEXTO };
      return { resultado: RESULTADO_PDF.ABERTO, texto, comSenha: senha !== null };
    } catch (e) {
      if (e?.name === "PasswordException") { pediuSenha = true; continue; }
      return { resultado: RESULTADO_PDF.ILEGIVEL };
    } finally { await doc?.destroy?.().catch(() => {}); }
  }
  if (!pediuSenha) return { resultado: RESULTADO_PDF.ILEGIVEL };
  return { resultado: tentativas.length > 1 ? RESULTADO_PDF.SENHA_INVALIDA : RESULTADO_PDF.SENHA_AUSENTE };
}
