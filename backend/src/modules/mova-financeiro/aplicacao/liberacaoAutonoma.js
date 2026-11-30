// 30/11 — CONFERÊNCIA DOCUMENTAL + LIBERAÇÃO de pagamento de entregador, pela IDENTIDADE TÉCNICA do MOVA, mediante AUTORIZAÇÃO INDIVIDUAL do gestor.
//
// Nasce DESLIGADA (`habilitada` falso por padrão). Sem autorização vigente (UMA obrigação, UMA vez, teto de valor, notas nomeadas) nada
// acontece; qualquer divergência BLOQUEIA e fica auditada. NÃO simula conferência humana: a justificativa gravada no Financeiro diz que foi
// automatizada, por quem foi autorizada e qual a autorização. Não paga, não baixa, não gera Pix.
//
// O `executor` é a porta operacional do MOVA (identidade técnica, concessão por unidade, lida a cada chamada). As duas operações que ele
// precisa expor — conferirNotaDoEntregador e liberarPagamentoDoEntregador — exigem ações ESTREITAS próprias no Financeiro (não a ampla
// "conciliar"); enquanto elas não existirem na concessão, o executor recusa e esta operação bloqueia (nada é feito).
import { ErroTransitorio } from "../gateway/fila.js";
import { avaliarLiberacao, BLOQUEIO, justificativaAutomatizada } from "../dominio/autorizacaoLiberacao.js";

const ITENS_CONFERIDOS = Object.freeze(["emitente", "tomador", "periodo", "valor", "numero", "duplicidade"]);

/**
 * @param {{armazenamento:object, executor:{chamar:Function}|null, lerFechamento:Function, relogio?:Function, habilitada?:boolean, registrar?:Function}} deps
 *   lerFechamento({organizacaoId, unidadeId, entregador, semanaInicio}) → fechamento oficial (somente leitura) ou null.
 */
export function criarLiberacaoAutonoma({ armazenamento: a, executor, lerFechamento, relogio = () => new Date(), habilitada = false, registrar = () => {} }) {
  const auditar = (acao, alvo, dados) => a.auditoria.registrar({ acao, atorTipo: "SISTEMA", atorRef: "MOVA_IDENTIDADE_TECNICA", alvo, dados }).catch(() => {});

  /** Executa a autorização `autorizacaoId`. Idempotente: já consumida devolve o resultado anterior, sem repetir nada. */
  async function executar(autorizacaoId) {
    if (!habilitada) return { decisao: "BLOQUEADO", bloqueios: ["FUNCIONALIDADE_DESABILITADA"] };
    if (!executor || typeof executor.chamar !== "function") return { decisao: "BLOQUEADO", bloqueios: ["SEM_IDENTIDADE_TECNICA"] };
    const auth = await a.autorizacoesLiberacao.obter(autorizacaoId);
    if (!auth) return { decisao: "BLOQUEADO", bloqueios: [BLOQUEIO.SEM_AUTORIZACAO] };
    if (auth.estado === "CONSUMIDA") return { decisao: "JA_EXECUTADA", resultado: auth.resultado ?? null, bloqueios: [] };
    if (auth.revogadaEm || new Date(auth.validaAte) <= relogio()) {
      await auditar("LIBERACAO_AUTOMATIZADA_BLOQUEADA", autorizacaoId, { bloqueios: [auth.revogadaEm ? BLOQUEIO.REVOGADA : BLOQUEIO.EXPIRADA] });
      return { decisao: "BLOQUEADO", bloqueios: [auth.revogadaEm ? BLOQUEIO.REVOGADA : BLOQUEIO.EXPIRADA] };
    }
    // reserva atômica: duas execuções simultâneas da mesma autorização nunca passam as duas
    if (!(await a.autorizacoesLiberacao.reservar(autorizacaoId))) return { decisao: "BLOQUEADO", bloqueios: [BLOQUEIO.EM_EXECUCAO] };
    const esc = { organizacaoId: auth.organizacaoId, unidadeId: auth.unidadeId };
    try {
      const fechamento = await lerFechamento({ ...esc, entregador: auth.entregador, semanaInicio: auth.semanaInicio });
      const notas = (await a.notasEntregador.listar(esc)).filter((n) => n.entregador === auth.entregador);
      const av = avaliarLiberacao({ autorizacao: auth, fechamento, notas, agora: relogio() });
      if (!av.ok) {
        await a.autorizacoesLiberacao.devolver(autorizacaoId);
        await auditar("LIBERACAO_AUTOMATIZADA_BLOQUEADA", autorizacaoId, { semana: auth.semanaInicio, bloqueios: av.bloqueios });
        return { decisao: "BLOQUEADO", bloqueios: [...av.bloqueios] };
      }
      const justificativa = justificativaAutomatizada(auth);
      if (fechamento.situacaoDocumental !== "NF_APROVADA") {
        await executor.chamar("conferirNotaDoEntregador", esc, { inicio: auth.semanaInicio, entregador: auth.entregador, conferido: Object.fromEntries(ITENS_CONFERIDOS.map((k) => [k, true])), justificativa });
        await auditar("NOTA_ENTREGADOR_CONFERIDA_AUTOMATIZADA", av.nota.id, { semana: auth.semanaInicio, autorizacao: autorizacaoId, autorizadaPor: auth.autorizadaPor });
      }
      await executor.chamar("liberarPagamentoDoEntregador", esc, { inicio: auth.semanaInicio, entregador: auth.entregador, demonstrativoConferido: true, justificativa });
      const resultado = Object.freeze({ liberadoEm: relogio().toISOString(), semana: auth.semanaInicio, valorCentavos: fechamento.valorCentavos, nota: av.nota.id });
      await a.autorizacoesLiberacao.concluir(autorizacaoId, resultado);
      await auditar("PAGAMENTO_LIBERADO_AUTOMATIZADO", autorizacaoId, { ...resultado, autorizadaPor: auth.autorizadaPor, aviso: "automatizado mediante autorização expressa do gestor; sem baixa, sem pagamento" });
      return { decisao: "EXECUTADO", bloqueios: [], resultado };
    } catch (e) {
      await a.autorizacoesLiberacao.devolver(autorizacaoId).catch(() => {});
      if (e instanceof ErroTransitorio) throw e; // a nova tentativa reexecuta com segurança (cada passo é idempotente pelo estado)
      registrar({ tipo: "MOVA_LIBERACAO_AUTOMATIZADA_RECUSADA", codigo: e?.codigo ?? "ERRO" });
      await auditar("LIBERACAO_AUTOMATIZADA_RECUSADA", autorizacaoId, { semana: auth.semanaInicio, codigo: String(e?.codigo ?? "ERRO").slice(0, 60) });
      return { decisao: "BLOQUEADO", bloqueios: ["OPERACAO_RECUSADA_NO_FINANCEIRO"] };
    }
  }

  return Object.freeze({ executar });
}
