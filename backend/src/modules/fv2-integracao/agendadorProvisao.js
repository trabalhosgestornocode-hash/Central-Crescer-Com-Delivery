// ROTINA da provisão salarial (Colaboradores, fase 3 — 0041), embutida no backend. DESLIGADA POR PADRÃO.
// A cada passada (de hora em hora) recalcula a provisão da competência corrente e da anterior de cada unidade configurada. É
// idempotente (versão nova só quando algo mudou); execução perdida é refeita na próxima. Não cria conta a pagar.
//   FV2_COLABORADORES=1 e FV2_COLABORADORES_PROVISAO=1 (chave da provisão)
//   FV2_COLABORADORES_PROVISAO_AGENDADOR=1
//   FV2_COLABORADORES_PROVISAO_UNIDADES=org:unidade:identidade[,...]   identidade técnica com concessão própria
//                                                                      (financeiro_v2.ver, colaboradores_ver e colaboradores_conferir)
import { ACAO } from "../financeiro-v2/dominio/contexto.js";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ITEM = new RegExp(`^(${UUID}):(${UUID}):(${UUID})$`, "i");
export const INTERVALO_PROVISAO_MS = 60 * 60_000;

/** Configuração estrita: qualquer item inválido desliga tudo (falha fechada). */
export function lerConfiguracaoDaProvisao(env) {
  if (env.FV2_COLABORADORES_PROVISAO_AGENDADOR !== "1") return { habilitado: false, motivo: "DESLIGADO" };
  if (env.FV2_COLABORADORES !== "1" || env.FV2_COLABORADORES_PROVISAO !== "1") return { habilitado: false, motivo: "PROVISAO_DESLIGADA" };
  if (env.FV2_HABILITADO !== "1" || env.FV2_ESCRITA_HABILITADA !== "1") return { habilitado: false, motivo: "FINANCEIRO_SEM_ESCRITA" };
  if (env.FV2_AUTORIDADE_MODO !== "local") return { habilitado: false, motivo: "EXIGE_AUTORIDADE_LOCAL" };
  const itens = String(env.FV2_COLABORADORES_PROVISAO_UNIDADES ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const unidades = itens.map((s) => ITEM.exec(s)).map((m) => (m ? { organizacaoId: m[1].toLowerCase(), unidadeId: m[2].toLowerCase(), usuarioId: m[3].toLowerCase() } : null));
  if (!unidades.length || unidades.some((u) => !u)) return { habilitado: false, motivo: "UNIDADES_INVALIDAS" };
  return { habilitado: true, unidades };
}

/** Competência corrente (fuso de Fortaleza, o das unidades) e a anterior — a anterior segue viva até a folha ser aprovada. */
export function competenciasDaPassada(agora = new Date()) {
  const local = new Date(agora.getTime() - 3 * 3600_000);
  const a = local.getUTCFullYear(); const m = local.getUTCMonth() + 1;
  const atual = `${a}-${String(m).padStart(2, "0")}`;
  const anterior = m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
  return [anterior, atual];
}

/** Uma passada por todas as unidades configuradas. Erro de uma unidade (ou competência) nunca impede as outras. */
export async function executarCicloDaProvisao({ unidades, criarNucleo, comAutomacao, unidadeLiberada, agora = () => new Date(), registrar = () => {} }) {
  const saida = [];
  for (const u of unidades) {
    try {
      if (!(await unidadeLiberada(u))) { saida.push({ unidadeId: u.unidadeId, ignorada: "ESCRITA_DA_UNIDADE_DESLIGADA" }); continue; }
      const ctx = { ...u, permissoes: [ACAO.VER, ACAO.COLABORADORES_VER, ACAO.COLABORADORES_CONFERIR] };
      for (const competencia of competenciasDaPassada(agora())) {
        try {
          const r = await comAutomacao(() => criarNucleo(u).gerarProvisoes(ctx, { competencia }));
          saida.push({ unidadeId: u.unidadeId, competencia, criadas: r.criadas, atualizadas: r.atualizadas, parciais: r.parciais, semSalario: r.semSalario });
        } catch (e) {
          saida.push({ unidadeId: u.unidadeId, competencia, erro: String(e?.codigo ?? "ERRO_INTERNO").slice(0, 40) });
        }
      }
    } catch (e) {
      saida.push({ unidadeId: u.unidadeId, erro: String(e?.codigo ?? "ERRO_INTERNO").slice(0, 40) });
    }
  }
  registrar({ tipo: "COLABORADORES_PROVISAO_CICLO", itens: saida });
  return saida;
}
