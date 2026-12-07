// 06/12 — DESPESAS COMPARTILHADAS ENTRE EMPRESAS (0039): consultas e ações HTTP do Financeiro 3.0.
// Leituras e a conciliação são da unidade da SESSÃO (uma empresa por vez, como sempre). Configurar a regra e registrar a cobrança
// gravam nas DUAS empresas: a da sessão e a OUTRA participante, pela AUTORIZAÇÃO VINCULADA (finalidade DESPESA_COMPARTILHADA:
// mesma pessoa com as ações nas duas, segundo fator recente, sessão de até 120 s presa à chave da operação, auditoria no banco).
// Nenhuma ação aqui paga, cria saída bancária, receita ou obrigação entre empresas.
import { ACAO, CODIGO, ErroFinanceiro } from "../financeiro-v2/index.js";
import { despesasCompartilhadasLigadas } from "./chaveDespesasCompartilhadas.js";

/** Antes da migração 0039 (chave desligada) a área responde vazia e avisa: nenhuma consulta às tabelas que ainda não existem. */
const DESLIGADA = Object.freeze({ desligada: true, relacoes: [], cobrancas: [], totais: { despesaDestaEmpresaCentavos: 0, integralCentavos: 0, residualPendenteCentavos: 0 } });
const exigirLigada = () => { if (!despesasCompartilhadasLigadas()) throw new ErroFinanceiro(CODIGO.OPERACAO_INVALIDA, "Despesas compartilhadas ainda não estão ativas neste ambiente (migração 0039 pendente).", { motivo: "DESPESAS_COMPARTILHADAS_DESLIGADAS" }); };

// Mesmas conversões de escritas.js (cópia local: evita importação circular com o mapa de ações).
const NENHUM = "00000000-0000-4000-8000-000000000000";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (v) => (typeof v === "string" && UUID.test(v) ? v.toLowerCase() : NENHUM);
const centavos = (v) => { const t = String(v ?? "").trim().replace(/\./g, ""); const m = /^(\d{1,9})(?:,(\d{1,2}))?$/.exec(t); return m ? Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0")) : t; };
const bp = (v) => { const t = String(v ?? "").trim(); const m = /^(\d{1,3})(?:,(\d{1,2}))?$/.exec(t); return m ? Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0")) : t; };
const opcional = (v) => (v === undefined || v === null || String(v).trim() === "" ? undefined : v);
const recusar = (mensagem, campo) => { throw new ErroFinanceiro(CODIGO.ENTRADA_INVALIDA, mensagem, campo ? { campo } : {}); };

/** As duas participantes: a empresa da sessão e a outra (escolhida entre as que a pessoa acessa; a autoridade confere). */
function participantes(c, b, tipoDivisao) {
  const outra = { organizacaoId: id(b.outraOrganizacao), unidadeId: id(b.outraUnidade) };
  if (outra.organizacaoId === NENHUM || outra.unidadeId === NENHUM) recusar("Escolha a outra empresa participante.", "outraUnidade");
  const esta = { organizacaoId: c.organizacaoId, unidadeId: c.unidadeId };
  const p = (e, nome, pct, fixo) => ({ ...e, nome: String(nome ?? "").trim(), ...(tipoDivisao === "PERCENTUAL_FIXO" ? { percentualBp: bp(pct) } : {}), ...(tipoDivisao === "VALOR_FIXO" ? { valorFixoCentavos: centavos(fixo) } : {}) });
  return { esta, outra, lista: [p(esta, b.nomeEsta, b.percentualEsta, b.valorFixoEsta), p(outra, b.nomeOutra, b.percentualOutra, b.valorFixoOutra)] };
}
const quem = (b, ps) => (b.pagadora === "ESTA" ? ps.lista[0] : b.pagadora === "OUTRA" ? ps.lista[1] : null);
const regraDoCorpo = (c, b) => {
  const ps = participantes(c, b, b.tipoDivisao);
  const pg = quem(b, ps);
  return { ps, regra: {
    participantes: ps.lista, categoria: b.categoria, fornecedorNome: b.fornecedorNome, tipoDivisao: b.tipoDivisao,
    pagadora: pg ? { organizacaoId: pg.organizacaoId, unidadeId: pg.unidadeId } : null, formaPagamento: b.formaPagamento, formaAcerto: b.formaAcerto,
    vigenciaInicio: b.vigenciaInicio, ...(opcional(b.vigenciaFim) ? { vigenciaFim: b.vigenciaFim } : {}),
    evidencias: opcional(b.evidencia) ? [{ descricao: String(b.evidencia) }] : [], ...(opcional(b.observacao) ? { observacao: b.observacao } : {}),
  } };
};

/** Executa a operação nas duas empresas pela autorização vinculada (a outra empresa recebe uma sessão curta, presa à chave). */
async function nasDuas(extra, outra, chave, fn) {
  if (!extra?.vinculada) throw new ErroFinanceiro(CODIGO.PERMISSAO_INSUFICIENTE, "Gravar nas duas empresas exige a autorização vinculada.", { motivo: "SEM_AUTORIZACAO_VINCULADA" });
  const v = await extra.vinculada({ ...outra, chave, finalidade: "DESPESA_COMPARTILHADA" });
  return v.executar(() => fn(v.nucleo, v.ctx));
}

const CAMPOS_REGRA = ["outraOrganizacao", "outraUnidade", "nomeEsta", "nomeOutra", "percentualEsta", "percentualOutra", "valorFixoEsta", "valorFixoOutra",
  "categoria", "fornecedorNome", "tipoDivisao", "pagadora", "formaPagamento", "formaAcerto", "vigenciaInicio", "vigenciaFim", "evidencia", "observacao", "chave"];

export const CONSULTAS_DESPESAS_COMPARTILHADAS = Object.freeze({
  "/despesas-compartilhadas": (n, c, p) => (!despesasCompartilhadasLigadas() ? DESLIGADA : n.consultarDespesasCompartilhadas(c, { ...(p.competencia ? { competencia: p.competencia } : {}) })),
  "/despesas-compartilhadas/cobranca": (n, c, p) => (!despesasCompartilhadasLigadas() ? null : n.consultarCobrancaCompartilhada(c, { ...(p.id ? { cobrancaId: id(p.id) } : {}), ...(p.obrigacao ? { obrigacaoId: id(p.obrigacao) } : {}), ...(p.movimentacao ? { movimentacaoId: id(p.movimentacao) } : {}) })),
  "/despesas-compartilhadas/previa": (n, c, p) => { exigirLigada(); return n.previaDaCobrancaCompartilhada(c, {
    relacaoId: id(p.relacao), competencia: p.competencia, valorIntegralCentavos: centavos(p.valorIntegral), vencimento: p.vencimento ?? `${p.competencia}-01`, modalidade: opcional(p.modalidade),
    ...(opcional(p.parteEsta) !== undefined && opcional(p.parteOutra) !== undefined ? { partes: [
      { organizacaoId: c.organizacaoId, unidadeId: c.unidadeId, valorCentavos: centavos(p.parteEsta) },
      { organizacaoId: id(p.outraOrganizacao), unidadeId: id(p.outraUnidade), valorCentavos: centavos(p.parteOutra) }] } : {}),
    ...(opcional(p.evidencia) ? { evidencias: [{ descricao: String(p.evidencia) }] } : {}), ...(opcional(p.justificativaDivergencia) ? { justificativaDivergencia: p.justificativaDivergencia } : {}),
  }); },
});

export const ESCRITAS_DESPESAS_COMPARTILHADAS = Object.freeze({
  "/despesas-compartilhadas/configurar": { campos: CAMPOS_REGRA, entreEmpresas: true, sensivel: () => ACAO.CONFIGURAR_DESPESA_COMPARTILHADA,
    fazer: (n, c, b, extra) => { exigirLigada(); const { ps, regra } = regraDoCorpo(c, b); return nasDuas(extra, ps.outra, String(b.chave ?? ""), (nv, cOutra) => nv.configurarDespesaCompartilhada([c, cOutra], { ...regra, chave: b.chave })); } },
  "/despesas-compartilhadas/alterar": { campos: [...CAMPOS_REGRA, "relacao", "justificativa"], entreEmpresas: true, sensivel: () => ACAO.CONFIGURAR_DESPESA_COMPARTILHADA,
    fazer: (n, c, b, extra) => { exigirLigada(); const { ps, regra } = regraDoCorpo(c, b); return nasDuas(extra, ps.outra, String(b.chave ?? ""), (nv, cOutra) => nv.alterarDespesaCompartilhada([c, cOutra], { relacaoId: id(b.relacao), regra, justificativa: b.justificativa, chave: b.chave })); } },
  "/despesas-compartilhadas/cobranca": { campos: ["relacao", "outraOrganizacao", "outraUnidade", "descricao", "competencia", "dataEmissao", "vencimento", "valorIntegral", "parteEsta", "parteOutra",
    "contaEsta", "contaOutra", "modalidade", "pagadora", "evidencia", "justificativaDivergencia", "chave"], entreEmpresas: true, sensivel: () => ACAO.REGISTRAR_DESPESA_COMPARTILHADA,
    fazer: (n, c, b, extra) => {
      exigirLigada();
      const outra = { organizacaoId: id(b.outraOrganizacao), unidadeId: id(b.outraUnidade) };
      const esta = { organizacaoId: c.organizacaoId, unidadeId: c.unidadeId };
      const entrada = {
        relacaoId: id(b.relacao), descricao: b.descricao, competencia: b.competencia, ...(opcional(b.dataEmissao) ? { dataEmissao: b.dataEmissao } : {}), vencimento: b.vencimento,
        valorIntegralCentavos: centavos(b.valorIntegral), chave: b.chave, ...(opcional(b.modalidade) ? { modalidade: b.modalidade } : {}),
        ...(b.pagadora === "ESTA" ? { pagadora: esta } : b.pagadora === "OUTRA" ? { pagadora: outra } : {}),
        partes: [{ ...esta, valorCentavos: centavos(b.parteEsta), ...(opcional(b.contaEsta) ? { obrigacaoId: id(b.contaEsta) } : {}) },
          { ...outra, valorCentavos: centavos(b.parteOutra), ...(opcional(b.contaOutra) ? { obrigacaoId: id(b.contaOutra) } : {}) }],
        ...(opcional(b.evidencia) ? { evidencias: [{ descricao: String(b.evidencia) }] } : {}), ...(opcional(b.justificativaDivergencia) ? { justificativaDivergencia: b.justificativaDivergencia } : {}),
      };
      return nasDuas(extra, outra, String(b.chave ?? ""), (nv, cOutra) => nv.registrarCobrancaCompartilhada([c, cOutra], entrada));
    } },
  // Conciliação: só a empresa da sessão (a pessoa só vê o próprio extrato). Antecipações: "movimentacaoId:organizacaoId:unidadeId" separadas por vírgula.
  "/despesas-compartilhadas/conciliar": { campos: ["cobranca", "movimentacao", "antecipacoes", "substituirManual", "documento", "justificativa"],
    fazer: (n, c, b) => exigirLigada() ?? n.conciliarCobrancaCompartilhada(c, {
      cobrancaId: id(b.cobranca), ...(opcional(b.movimentacao) ? { movimentacaoId: id(b.movimentacao) } : {}),
      antecipacoes: String(b.antecipacoes ?? "").split(",").filter(Boolean).slice(0, 10).map((x) => { const [m, o, u] = x.split(":"); return { movimentacaoId: id(m), organizacaoId: id(o), unidadeId: id(u) }; }),
      ...(opcional(b.substituirManual) ? { substituirPagamentoManualId: id(b.substituirManual) } : {}), ...(opcional(b.documento) ? { documentoId: id(b.documento) } : {}),
      justificativa: b.justificativa,
    }) },
  "/despesas-compartilhadas/vincular-reembolso": { campos: ["cobranca", "vinculo"], fazer: (n, c, b) => exigirLigada() ?? n.vincularReembolsoNaCobranca(c, { cobrancaId: id(b.cobranca), vinculoId: id(b.vinculo) }) },
});
