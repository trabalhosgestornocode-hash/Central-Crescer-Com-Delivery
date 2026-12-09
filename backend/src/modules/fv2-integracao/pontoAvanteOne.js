// Financeiro 3.0 — Colaboradores, fase 4 (0042): credenciais e cliente do ponto AvanteOne, SÓ NO SERVIDOR. Tudo desligado por padrão.
//
//   FV2_PONTO_HABILITADO=1                     liga o conector do ponto (sem isso nenhuma requisição sai)
//   FV2_AVANTEONE_AMBIENTES=amb=https://<ambiente>.avanteone.com[,...]   ambientes autorizados (endereço fixo por ambiente)
//   FV2_AVANTEONE_TOKEN_<AMB>=<token>          token de LEITURA de cada ambiente (AMB em maiúsculas, hífen → _), no cofre do servidor
//   FV2_PONTO_AGENDADOR=1 + FV2_PONTO_AGENDADOR_UNIDADES=org:unidade:identidade[,...]   sincronização automática (preparada; desligada)
//
// O token nunca vai ao banco, ao frontend, a logs ou a respostas: é lido do ambiente a CADA requisição e só entra no cabeçalho
// Authorization do domínio autorizado daquele ambiente. A conexão gravada no banco precisa bater com o endereço configurado aqui —
// se alguém alterasse o endereço no banco, a credencial não seria enviada.
import { criarAdaptadorAvanteOne, criarConectorDePonto, criarTransporteDoPonto, validarBaseUrlAvanteOne } from "../financeiro-v2/index.js";

const ITEM = /^([a-z0-9][a-z0-9-]{1,38}[a-z0-9])=(https:\/\/[a-z0-9-]+\.avanteone\.com)\/?$/;
export const variavelDoToken = (ambiente) => `FV2_AVANTEONE_TOKEN_${String(ambiente).toUpperCase().replaceAll("-", "_")}`;

/** Ambientes autorizados (falha fechada: item inválido desliga tudo). Nunca devolve o token — só se ele existe. */
export function lerAmbientesAvanteOne(env) {
  if (env.FV2_PONTO_HABILITADO !== "1") return { habilitado: false, motivo: "PONTO_DESLIGADO", ambientes: [] };
  const itens = String(env.FV2_AVANTEONE_AMBIENTES ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const ambientes = [];
  for (const it of itens) {
    const m = ITEM.exec(it);
    if (!m) return { habilitado: false, motivo: "AMBIENTES_INVALIDOS", ambientes: [] };
    try { validarBaseUrlAvanteOne(m[2]); } catch { return { habilitado: false, motivo: "AMBIENTES_INVALIDOS", ambientes: [] }; }
    ambientes.push({ ambiente: m[1], baseUrl: m[2], comCredencial: Boolean(env[variavelDoToken(m[1])]) });
  }
  if (!ambientes.length) return { habilitado: false, motivo: "SEM_AMBIENTES", ambientes: [] };
  if (new Set(ambientes.map((a) => a.ambiente)).size !== ambientes.length || new Set(ambientes.map((a) => a.baseUrl)).size !== ambientes.length) return { habilitado: false, motivo: "AMBIENTES_REPETIDOS", ambientes: [] };
  return { habilitado: true, motivo: null, ambientes };
}

/**
 * Cliente de UMA conexão (para a camada de aplicação): { fonte, empresa(), buscar(recurso, filtro) }. Recusa se o ponto estiver
 * desligado, se o ambiente não estiver autorizado no servidor, se o endereço gravado divergir do configurado ou sem token.
 */
export function clienteDaConexao(conexao, { env, fetch = globalThis.fetch, log = () => {}, esperar } = {}) {
  const cfg = lerAmbientesAvanteOne(env);
  if (!cfg.habilitado) throw Object.assign(new Error("Integração com o ponto desligada neste ambiente."), { motivo: cfg.motivo });
  const a = cfg.ambientes.find((x) => x.ambiente === conexao.ambiente);
  if (!a) throw Object.assign(new Error("Ambiente do AvanteOne não autorizado no servidor."), { motivo: "AMBIENTE_NAO_AUTORIZADO" });
  if (a.baseUrl !== conexao.baseUrl) throw Object.assign(new Error("O endereço da conexão não confere com o configurado no servidor — credencial não enviada."), { motivo: "ENDERECO_DIVERGENTE" });
  const variavel = variavelDoToken(a.ambiente);
  if (!env[variavel]) throw Object.assign(new Error("Credencial do ambiente não configurada no servidor."), { motivo: "SEM_CREDENCIAL" });
  const transporte = criarTransporteDoPonto({
    baseUrl: a.baseUrl, fetch, log, ...(esperar ? { esperar } : {}), tempoLimiteMs: 30000, maxTentativas: 3,
    credenciais: async () => ({ cabecalhos: { authorization: `Bearer ${env[variavel]}` } }),
  });
  const adaptador = criarAdaptadorAvanteOne({ ambiente: a.ambiente, baseUrl: a.baseUrl });
  const conector = criarConectorDePonto({ habilitado: true, adaptador, transporte, maxPaginas: 200, log });
  return Object.freeze({ fonte: adaptador.nome, empresa: () => adaptador.empresa(transporte), buscar: (recurso, filtro) => conector.buscar(recurso, filtro), apuracaoMensal: (filtro) => adaptador.apuracaoMensal(transporte, filtro) });
}

/** Uma execução por conexão neste processo (a trava gravada na conexão cobre vários processos). */
const emCurso = new Set();
export async function umaPorConexao(conexaoId, fn) {
  if (emCurso.has(conexaoId)) throw Object.assign(new Error("Já há uma sincronização desta conexão em andamento."), { motivo: "SINCRONIZACAO_EM_ANDAMENTO" });
  emCurso.add(conexaoId);
  try { return await fn(); } finally { emCurso.delete(conexaoId); }
}
