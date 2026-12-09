// Financeiro 3.0 (0040) — chaves do módulo COLABORADORES. Tudo DESLIGADO por padrão.
//   FV2_COLABORADORES=1                  telas e ações do módulo (exige a migração 0040 aplicada)
//   FV2_COLABORADORES_CHAVE_DADOS=<b64>  chave mestra (32 bytes) da cifra de CPF/dados bancários; sem ela, dado pessoal não é gravado
//   FV2_PONTO_HABILITADO=1               conector do ponto eletrônico (ainda sem adaptador de fornecedor: a sincronização registra a falha)
import { criarCifraDeDadosPessoais, criarConectorDePonto } from "../financeiro-v2/index.js";

export const colaboradoresLigados = () => process.env.FV2_COLABORADORES === "1";
// Fase 3 (0041) — chaves INDEPENDENTES (ambas exigem o módulo ligado):
//   FV2_COLABORADORES_PROVISAO=1        provisão salarial, tabela gerencial, perfil, fechamento, painel e a folha no calendário
//   FV2_COLABORADORES_CONTABILIZACAO=1  converter a folha APROVADA em contas a pagar reais (lançamento definitivo)
//   FV2_COLABORADORES_PROVISAO_AGENDADOR=1 + FV2_COLABORADORES_PROVISAO_UNIDADES=org:unidade:identidade[,...]  rotina automática
export const provisaoLigada = () => colaboradoresLigados() && process.env.FV2_COLABORADORES_PROVISAO === "1";
export const contabilizacaoLigada = () => colaboradoresLigados() && process.env.FV2_COLABORADORES_CONTABILIZACAO === "1";
let cifraEmCache = null;
export function cifraDoAmbiente() {
  const chave = process.env.FV2_COLABORADORES_CHAVE_DADOS;
  if (!chave) return null;
  if (!cifraEmCache || cifraEmCache.chave !== chave) cifraEmCache = { chave, cifra: criarCifraDeDadosPessoais(chave) };
  return cifraEmCache.cifra;
}
// Fase 4 (0042): ponto AvanteOne — ambientes e tokens só no servidor (ver pontoAvanteOne.js). O conector "genérico" abaixo continua
// sem adaptador (rota antiga /colaboradores/sincronizar); a sincronização real é por CONEXÃO da unidade.
/** Variáveis do servidor para a integração do ponto (lidas só aqui; nunca vão ao frontend). */
export const ambienteDoPonto = () => process.env;
/** Conector do ponto montado no servidor (legado da fase 2, sem adaptador). */
export const conectorDoAmbiente = () => criarConectorDePonto({ habilitado: process.env.FV2_PONTO_HABILITADO === "1", adaptador: null });
