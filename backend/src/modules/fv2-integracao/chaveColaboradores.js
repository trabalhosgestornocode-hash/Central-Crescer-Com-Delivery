// Financeiro 3.0 (0040) — chaves do módulo COLABORADORES. Tudo DESLIGADO por padrão.
//   FV2_COLABORADORES=1                  telas e ações do módulo (exige a migração 0040 aplicada)
//   FV2_COLABORADORES_CHAVE_DADOS=<b64>  chave mestra (32 bytes) da cifra de CPF/dados bancários; sem ela, dado pessoal não é gravado
//   FV2_PONTO_HABILITADO=1               conector do ponto eletrônico (ainda sem adaptador de fornecedor: a sincronização registra a falha)
import { criarCifraDeDadosPessoais, criarConectorDePonto } from "../financeiro-v2/index.js";

export const colaboradoresLigados = () => process.env.FV2_COLABORADORES === "1";
let cifraEmCache = null;
export function cifraDoAmbiente() {
  const chave = process.env.FV2_COLABORADORES_CHAVE_DADOS;
  if (!chave) return null;
  if (!cifraEmCache || cifraEmCache.chave !== chave) cifraEmCache = { chave, cifra: criarCifraDeDadosPessoais(chave) };
  return cifraEmCache.cifra;
}
/** Conector do ponto montado no servidor. O adaptador do fornecedor entra aqui quando a documentação chegar. */
export const conectorDoAmbiente = () => criarConectorDePonto({ habilitado: process.env.FV2_PONTO_HABILITADO === "1", adaptador: null });
