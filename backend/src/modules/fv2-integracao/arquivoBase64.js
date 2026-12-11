// Arquivo recebido em base64 (corpo JSON) → bytes, com limite. Compartilhado pelas ações de importação.
import { CODIGO, ErroFinanceiro } from "../financeiro-v2/index.js";

const erroDeEntrada = (mensagem, codigo = CODIGO.ENTRADA_INVALIDA, campo = null) => new ErroFinanceiro(codigo, mensagem, campo ? { campo } : {});
/** Base64 estrito → bytes (até 5 MiB). */
export function arquivoDoBase64(texto) {
  if (typeof texto !== "string" || !texto || texto.length > 7 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(texto)) throw erroDeEntrada("Arquivo ausente, inválido ou maior que 5 MiB.", CODIGO.ENTRADA_INVALIDA, "arquivoBase64");
  const bytes = new Uint8Array(Buffer.from(texto, "base64"));
  if (!bytes.byteLength || bytes.byteLength > 5 * 1024 * 1024) throw erroDeEntrada("Arquivo vazio ou maior que 5 MiB.", CODIGO.ENTRADA_INVALIDA, "arquivoBase64");
  return bytes;
}
