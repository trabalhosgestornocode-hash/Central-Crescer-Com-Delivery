// Cifra de DADOS PESSOAIS dos colaboradores (LGPD): AES-256-GCM para guardar, HMAC-SHA256 para buscar sem decifrar.
// As chaves vêm do servidor (FV2_COLABORADORES_CHAVE_DADOS, 32 bytes em base64) — nunca do frontend, nunca em log.
// Formato guardado: "v1:<iv b64>:<tag b64>:<cifrado b64>". Trocar a chave exige recifrar (versão no prefixo).
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";

export function criarCifraDeDadosPessoais(chaveMestra) {
  const mestra = Buffer.isBuffer(chaveMestra) ? chaveMestra : Buffer.from(String(chaveMestra ?? ""), "base64");
  if (mestra.length !== 32) throw new Error("Chave de dados pessoais ausente ou com tamanho errado (32 bytes em base64).");
  const cifrarK = Buffer.from(hkdfSync("sha256", mestra, Buffer.alloc(0), "fv2-colaboradores-cifra", 32));
  const buscaK = Buffer.from(hkdfSync("sha256", mestra, Buffer.alloc(0), "fv2-colaboradores-busca", 32));
  return Object.freeze({
    cifrar(texto) {
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", cifrarK, iv);
      const dados = Buffer.concat([c.update(String(texto), "utf8"), c.final()]);
      return `v1:${iv.toString("base64")}:${c.getAuthTag().toString("base64")}:${dados.toString("base64")}`;
    },
    decifrar(guardado) {
      const [v, iv, tag, dados] = String(guardado).split(":");
      if (v !== "v1") throw new Error("Versão de cifra desconhecida.");
      const d = createDecipheriv("aes-256-gcm", cifrarK, Buffer.from(iv, "base64"));
      d.setAuthTag(Buffer.from(tag, "base64"));
      return Buffer.concat([d.update(Buffer.from(dados, "base64")), d.final()]).toString("utf8");
    },
    impressao: (texto) => createHmac("sha256", buscaK).update(String(texto)).digest("hex"),
    toJSON: () => "[cifra protegida]",
  });
}
