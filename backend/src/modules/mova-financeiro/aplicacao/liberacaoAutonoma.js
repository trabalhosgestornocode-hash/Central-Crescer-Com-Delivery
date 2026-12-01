// 30/11 — CONFERÊNCIA DOCUMENTAL + LIBERAÇÃO de pagamento de entregador, pela IDENTIDADE TÉCNICA do MOVA, mediante AUTORIZAÇÃO INDIVIDUAL do gestor.
//
// Nasce DESLIGADA (`habilitada` falso por padrão). Sem autorização vigente (UMA obrigação, UMA vez, teto de valor, notas nomeadas) nada
// acontece; qualquer divergência BLOQUEIA e fica auditada. NÃO simula conferência humana: a justificativa gravada no Financeiro diz que foi
// automatizada, por quem foi autorizada e qual a autorização. Não paga, não baixa, não gera Pix.
//
// Endurecimento (revisão independente do PR #270):
//   - REVALIDA tudo (autorização: revogação/validade; fechamento; nota vigente no Financeiro) imediatamente ANTES de cada transição
//     financeira; revogar ou expirar no meio da execução PARA antes do próximo passo;
//   - a auditoria de INTENÇÃO é obrigatória: se não gravar, nada financeiro é feito; a auditoria posterior que falhar vira aviso persistido
//     no resultado e métrica (nunca silêncio);
//   - cada transição leva o estado ESPERADO (valor, documento): o Financeiro reconfere dentro da própria transação (concorrência);
//   - queda/reinício: `recuperar()` devolve autorizações presas em EXECUTANDO; a fase LIBERANDO é gravada ANTES de liberar, e uma
//     liberação já feita com o consumo pendente é RECONCILIADA (consome sem liberar de novo).
// O `executor` é a porta operacional do MOVA (identidade técnica, concessão por unidade lida a cada chamada). As operações que ele expõe
// (conferirNotaDoEntregador, liberarPagamentoDoEntregador) exigem ações ESTREITAS próprias no Financeiro, nunca a ampla "conciliar".
import { ErroTransitorio } from "../gateway/fila.js";
import { avaliarLiberacao, BLOQUEIO, justificativaAutomatizada } from "../dominio/autorizacaoLiberacao.js";

const ITENS_CONFERIDOS = Object.freeze(["emitente", "tomador", "periodo", "valor", "numero", "duplicidade"]);
export const IDADE_MAXIMA_RESERVA_MS = 10 * 60 * 1000;

/**
 * @param {{armazenamento:object, executor:{chamar:Function}|null, lerFechamento:Function, relogio?:Function, habilitada?:boolean|Function, registrar?:Function}} deps
 *   lerFechamento({organizacaoId, unidadeId, entregador, semanaInicio}) → fechamento oficial (somente leitura) COM `notaVigente`
 *   ({documentoId, valorCentavos}) ou null. `habilitada` pode ser função (a chave é relida a cada execução: desligar vale na hora).
 */
export function criarLiberacaoAutonoma({ armazenamento: a, executor, lerFechamento, relogio = () => new Date(), habilitada = false, registrar = () => {} }) {
  const ligada = () => (typeof habilitada === "function" ? habilitada() : habilitada) === true;
  /** Auditoria obrigatória (intenção): falha ⇒ lança e nada financeiro acontece. */
  const auditarObrigatorio = (acao, alvo, dados) => a.auditoria.registrar({ acao, atorTipo: "SISTEMA", atorRef: "MOVA_IDENTIDADE_TECNICA", alvo, dados });
  /** Auditoria posterior: falha NUNCA é silenciosa (métrica + devolve false para o resultado registrar o aviso). */
  const auditarDepois = async (acao, alvo, dados) => {
    try { await auditarObrigatorio(acao, alvo, dados); return true; } catch { registrar({ tipo: "MOVA_AUDITORIA_LIBERACAO_FALHOU", acao }); return false; }
  };
  const bloqueado = (bloqueios) => ({ decisao: "BLOQUEADO", bloqueios });

  /** Relê autorização + fechamento + notas e reavalia: usado antes de CADA transição financeira. */
  async function revalidar(id, esc, auth0) {
    if (!ligada()) return { ok: false, bloqueios: ["FUNCIONALIDADE_DESABILITADA"] };
    const auth = await a.autorizacoesLiberacao.obter(id);
    if (!auth) return { ok: false, bloqueios: [BLOQUEIO.SEM_AUTORIZACAO] };
    if (auth.revogadaEm) return { ok: false, bloqueios: [BLOQUEIO.REVOGADA], revogada: true };
    const fechamento = await lerFechamento({ ...esc, entregador: auth0.entregador, semanaInicio: auth0.semanaInicio });
    const notas = (await a.notasEntregador.listar(esc)).filter((n) => n.entregador === auth0.entregador);
    const av = avaliarLiberacao({ autorizacao: auth, fechamento, notas, agora: relogio() });
    return { ...av, auth, fechamento };
  }

  async function executar(autorizacaoId) {
    if (!ligada()) return bloqueado(["FUNCIONALIDADE_DESABILITADA"]);
    if (!executor || typeof executor.chamar !== "function") return bloqueado(["SEM_IDENTIDADE_TECNICA"]);
    const auth = await a.autorizacoesLiberacao.obter(autorizacaoId);
    if (!auth) return bloqueado([BLOQUEIO.SEM_AUTORIZACAO]);
    if (auth.estado === "CONSUMIDA") return { decisao: "JA_EXECUTADA", resultado: auth.resultado ?? null, bloqueios: [] };
    if (auth.revogadaEm || new Date(auth.validaAte) <= relogio()) {
      const b = [auth.revogadaEm ? BLOQUEIO.REVOGADA : BLOQUEIO.EXPIRADA];
      await auditarDepois("LIBERACAO_AUTOMATIZADA_BLOQUEADA", autorizacaoId, { bloqueios: b });
      return bloqueado(b);
    }
    // reserva atômica: duas execuções simultâneas da mesma autorização nunca passam as duas
    if (!(await a.autorizacoesLiberacao.reservar(autorizacaoId))) return bloqueado([BLOQUEIO.EM_EXECUCAO]);
    const esc = { organizacaoId: auth.organizacaoId, unidadeId: auth.unidadeId };
    const devolver = () => a.autorizacoesLiberacao.devolver(autorizacaoId).catch(() => {});
    try {
      let v = await revalidar(autorizacaoId, esc, auth);
      // retomada: a liberação JÁ foi feita (fase LIBERANDO gravada) mas o consumo ficou pendente ⇒ reconcilia sem liberar de novo
      if (auth.resultado?.fase === "LIBERANDO" && v.fechamento?.situacaoDocumental === "LIBERADO_PAGAMENTO") {
        const resultado = Object.freeze({ liberadoEm: relogio().toISOString(), semana: auth.semanaInicio, valorCentavos: v.fechamento.valorCentavos, reconciliada: true });
        await a.autorizacoesLiberacao.concluir(autorizacaoId, resultado);
        const ok = await auditarDepois("PAGAMENTO_LIBERADO_AUTOMATIZADO_RECONCILIADO", autorizacaoId, { ...resultado, autorizadaPor: auth.autorizadaPor });
        return { decisao: "EXECUTADO", bloqueios: [], resultado, avisos: ok ? [] : ["AUDITORIA_POSTERIOR_FALHOU"] };
      }
      if (!v.ok) {
        await devolver();
        await auditarDepois("LIBERACAO_AUTOMATIZADA_BLOQUEADA", autorizacaoId, { semana: auth.semanaInicio, bloqueios: v.bloqueios });
        return bloqueado([...v.bloqueios]);
      }
      const justificativa = justificativaAutomatizada(v.auth);
      const esperado = (f, nota) => ({ valorCentavos: f.valorCentavos, documentoId: nota.documentoId });
      const base = { inicio: auth.semanaInicio, entregador: auth.entregador, autorizacao: autorizacaoId, justificativa };
      // intenção auditada ANTES de qualquer mudança financeira (obrigatória)
      await auditarObrigatorio("LIBERACAO_AUTOMATIZADA_INICIADA", autorizacaoId, { semana: auth.semanaInicio, autorizadaPor: auth.autorizadaPor, nota: v.nota.id });

      if (v.fechamento.situacaoDocumental !== "NF_APROVADA") {
        await executor.chamar("conferirNotaDoEntregador", esc, { ...base, esperado: esperado(v.fechamento, v.nota), conferido: Object.fromEntries(ITENS_CONFERIDOS.map((k) => [k, true])) });
        await auditarDepois("NOTA_ENTREGADOR_CONFERIDA_AUTOMATIZADA", v.nota.id, { semana: auth.semanaInicio, autorizacao: autorizacaoId, autorizadaPor: auth.autorizadaPor });
        v = await revalidar(autorizacaoId, esc, auth); // revogou/expirou/mudou durante a conferência? para aqui (a nota fica só aprovada, nunca liberada)
        if (!v.ok) {
          await devolver();
          await auditarDepois("LIBERACAO_AUTOMATIZADA_INTERROMPIDA", autorizacaoId, { semana: auth.semanaInicio, bloqueios: v.bloqueios, depoisDe: "CONFERENCIA" });
          return bloqueado([...v.bloqueios]);
        }
      }
      // a FASE é gravada antes de liberar: se o serviço cair depois da liberação, a retomada reconcilia em vez de repetir
      await a.autorizacoesLiberacao.registrarFase(autorizacaoId, "LIBERANDO");
      await executor.chamar("liberarPagamentoDoEntregador", esc, { ...base, demonstrativoConferido: true, esperado: esperado(v.fechamento, v.nota) });
      const resultado = Object.freeze({ liberadoEm: relogio().toISOString(), semana: auth.semanaInicio, valorCentavos: v.fechamento.valorCentavos, nota: v.nota.id });
      let avisos = [];
      try { await a.autorizacoesLiberacao.concluir(autorizacaoId, resultado); }
      catch (e) {
        // liberado no Financeiro, consumo falhou: fica EXECUTANDO com a fase LIBERANDO; recuperar()/nova execução reconcilia sem liberar de novo
        registrar({ tipo: "MOVA_LIBERACAO_CONSUMO_PENDENTE", codigo: e?.code ?? e?.codigo ?? "ERRO" });
        await auditarDepois("LIBERACAO_FEITA_CONSUMO_PENDENTE", autorizacaoId, { semana: auth.semanaInicio });
        return { decisao: "EXECUTADO", bloqueios: [], resultado, avisos: ["CONSUMO_PENDENTE_DE_RECONCILIACAO"] };
      }
      if (!(await auditarDepois("PAGAMENTO_LIBERADO_AUTOMATIZADO", autorizacaoId, { ...resultado, autorizadaPor: auth.autorizadaPor, aviso: "automatizado mediante autorização expressa do gestor; sem baixa, sem pagamento" }))) avisos = ["AUDITORIA_POSTERIOR_FALHOU"];
      return { decisao: "EXECUTADO", bloqueios: [], resultado, avisos };
    } catch (e) {
      if (e?.code === "AUDITORIA_INDISPONIVEL" || e?.name === "ErroDeAuditoria") { await devolver(); return bloqueado(["AUDITORIA_INDISPONIVEL"]); }
      // erro DEPOIS de gravar a fase LIBERANDO (ex.: queda de rede na resposta): NÃO devolve — a reconciliação decide pelo estado real do Financeiro
      const atual = await a.autorizacoesLiberacao.obter(autorizacaoId).catch(() => null);
      if (atual?.resultado?.fase === "LIBERANDO") {
        // só mantém a reserva se o Financeiro JÁ liberou (resposta perdida); recusa real ⇒ nada foi liberado ⇒ devolve
        const real = await lerFechamento({ ...esc, entregador: auth.entregador, semanaInicio: auth.semanaInicio }).catch(() => undefined);
        if (real !== undefined && real?.situacaoDocumental !== "LIBERADO_PAGAMENTO") await devolver();
      } else await devolver();
      if (e instanceof ErroTransitorio) throw e;
      registrar({ tipo: "MOVA_LIBERACAO_AUTOMATIZADA_RECUSADA", codigo: e?.codigo ?? "ERRO" });
      await auditarDepois("LIBERACAO_AUTOMATIZADA_RECUSADA", autorizacaoId, { semana: auth.semanaInicio, codigo: String(e?.codigo ?? e?.message ?? "ERRO").slice(0, 60) });
      return bloqueado(["OPERACAO_RECUSADA_NO_FINANCEIRO"]);
    }
  }

  /**
   * Recuperação após queda/reinício: autorizações presas em EXECUTANDO há mais de `idadeMaximaMs` voltam a VIGENTE (a fase LIBERANDO é
   * preservada: a próxima execução reconcilia). Idempotente; chamada pela rotina do MOVA.
   */
  async function recuperar({ idadeMaximaMs = IDADE_MAXIMA_RESERVA_MS } = {}) {
    const ids = await a.autorizacoesLiberacao.recuperarPresas(new Date(relogio().getTime() - idadeMaximaMs).toISOString());
    for (const id of ids) await auditarDepois("LIBERACAO_AUTOMATIZADA_RECUPERADA", id, { motivo: "RESERVA_PRESA_APOS_QUEDA" });
    return ids;
  }

  /** Revogação imediata: vale para a próxima revalidação (antes de cada transição financeira). */
  async function revogar(autorizacaoId, por) {
    const ok = await a.autorizacoesLiberacao.revogar(autorizacaoId, por);
    await auditarDepois(ok ? "LIBERACAO_AUTOMATIZADA_REVOGADA" : "LIBERACAO_AUTOMATIZADA_REVOGACAO_RECUSADA", autorizacaoId, { por });
    return ok;
  }

  return Object.freeze({ executar, recuperar, revogar });
}
