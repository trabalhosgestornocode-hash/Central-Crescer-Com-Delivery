// Fase 4 (0042): SINCRONIZAÇÃO HORÁRIA do ponto AvanteOne, embutida no backend. PREPARADA E DESLIGADA POR PADRÃO.
// A cada passada, para cada unidade configurada e cada conexão ATIVA dela: escalas e marcações das janelas abertas (competência
// corrente até hoje e a anterior enquanto a folha não fechar). Idempotente (chave por conexão + janela + hora); falha de uma conexão
// nunca impede as outras; leitura incompleta não avança a "última sincronização completa". Somente GET no AvanteOne.
//   FV2_PONTO_HABILITADO=1 + FV2_AVANTEONE_AMBIENTES + tokens (pontoAvanteOne.js)
//   FV2_COLABORADORES=1, FV2_HABILITADO=1, FV2_ESCRITA_HABILITADA=1, FV2_AUTORIDADE_MODO=local
//   FV2_PONTO_AGENDADOR=1
//   FV2_PONTO_AGENDADOR_UNIDADES=org:unidade:identidade[,...]   identidade técnica com concessão própria
//                                                               (financeiro_v2.ver, colaboradores_ver e colaboradores_conferir)
import { ACAO } from "../financeiro-v2/dominio/contexto.js";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ITEM = new RegExp(`^(${UUID}):(${UUID}):(${UUID})$`, "i");
export const INTERVALO_PONTO_MS = 60 * 60_000;

/** Configuração estrita: qualquer item inválido desliga tudo (falha fechada). */
export function lerConfiguracaoDoAgendadorDoPonto(env) {
  if (env.FV2_PONTO_AGENDADOR !== "1") return { habilitado: false, motivo: "DESLIGADO" };
  if (env.FV2_PONTO_HABILITADO !== "1") return { habilitado: false, motivo: "PONTO_DESLIGADO" };
  if (env.FV2_COLABORADORES !== "1") return { habilitado: false, motivo: "COLABORADORES_DESLIGADO" };
  if (env.FV2_HABILITADO !== "1" || env.FV2_ESCRITA_HABILITADA !== "1") return { habilitado: false, motivo: "FINANCEIRO_SEM_ESCRITA" };
  if (env.FV2_AUTORIDADE_MODO !== "local") return { habilitado: false, motivo: "EXIGE_AUTORIDADE_LOCAL" };
  const itens = String(env.FV2_PONTO_AGENDADOR_UNIDADES ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const unidades = itens.map((s) => ITEM.exec(s)).map((m) => (m ? { organizacaoId: m[1].toLowerCase(), unidadeId: m[2].toLowerCase(), usuarioId: m[3].toLowerCase() } : null));
  if (!unidades.length || unidades.some((u) => !u)) return { habilitado: false, motivo: "UNIDADES_INVALIDAS" };
  return { habilitado: true, unidades };
}

const horaDaPassada = (agora) => agora.toISOString().slice(0, 13);

/** Uma passada. `cliente(conexaoPublica)` monta o cliente do servidor; `umaPorConexao` evita sobrepor uma execução manual. */
export async function executarCicloDoPonto({ unidades, criarNucleo, comAutomacao, unidadeLiberada, cliente, umaPorConexao, agora = () => new Date(), registrar = () => {} }) {
  const saida = [];
  const hora = horaDaPassada(agora());
  for (const u of unidades) {
    try {
      if (!(await unidadeLiberada(u))) { saida.push({ unidadeId: u.unidadeId, ignorada: "ESCRITA_DA_UNIDADE_DESLIGADA" }); continue; }
      const ctx = { ...u, permissoes: [ACAO.VER, ACAO.COLABORADORES_VER, ACAO.COLABORADORES_CONFERIR] };
      const n = criarNucleo(u);
      const integ = await comAutomacao(() => n.consultarIntegracoesDoPonto(ctx));
      const janelas = await comAutomacao(() => n.janelasAbertas(ctx));
      for (const cx of (integ.conexoes ?? []).filter((x) => x.situacao === "ATIVA")) {
        for (const j of janelas) {
          for (const [recurso, op] of [["ESCALAS", "sincronizarEscalasDoPonto"], ["MARCACOES", "sincronizarMarcacoesDoPonto"]]) {
            try {
              const chave = `auto:${cx.id}:${recurso}:${j.inicio}:${j.fim}:${hora}`;
              const r = await umaPorConexao(cx.id, () => comAutomacao(() => n[op](ctx, { conexaoId: cx.id, cliente, inicio: j.inicio, fim: j.fim, chave })));
              saida.push({ unidadeId: u.unidadeId, conexaoId: cx.id, recurso, inicio: j.inicio, fim: j.fim, situacao: r.registro?.situacao ?? null, repetida: r.repetida === true });
            } catch (e) {
              saida.push({ unidadeId: u.unidadeId, conexaoId: cx.id, recurso, inicio: j.inicio, fim: j.fim, erro: String(e?.codigo ?? e?.motivo ?? "ERRO_INTERNO").slice(0, 40) });
            }
          }
        }
      }
    } catch (e) {
      saida.push({ unidadeId: u.unidadeId, erro: String(e?.codigo ?? e?.motivo ?? "ERRO_INTERNO").slice(0, 40) });
    }
  }
  registrar({ tipo: "COLABORADORES_PONTO_CICLO", itens: saida });
  return saida;
}
