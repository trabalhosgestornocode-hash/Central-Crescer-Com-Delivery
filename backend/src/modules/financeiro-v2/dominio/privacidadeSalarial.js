// PRIVACIDADE SALARIAL (Colaboradores, fase 3 — 0041). Quem vê o Financeiro mas NÃO tem `colaboradores_sensivel` enxerga só os
// TOTAIS da folha: as contas de líquido por colaborador viram UMA linha consolidada por competência e vencimento (mesmos totais,
// mesmo saldo, mesmos pagamentos), sem nome nem valor individual. Uma conta salarial individual não "existe" para essa pessoa
// (obter → nada; detalhe e ações → não encontrado), e os documentos da folha (PDF do Fortes, planilha de eventos) ficam ocultos.
//
// É aplicado na TRANSAÇÃO (porta de persistência) — e não tela a tela —, para valer em todas as consultas: Contas a Pagar,
// calendário, fluxo, visão geral, caixa e bancos, detalhe, pesquisas e filtros. Em transações de ESCRITA só o acesso direto é
// barrado (listas ficam inteiras: alocações e saldos de movimentações nunca podem ficar errados por causa do mascaramento).
import { TIPO } from "./catalogos.js";

export const RESTRICAO_SALARIAL = "SALARIAL";
const PREFIXO = "colaboradores:folha:";
/** Conta de líquido de UM colaborador gerada pela contabilização da folha. */
export const ehSalarioIndividual = (o) => {
  const id = String(o?.fonte?.idExterno ?? "");
  return id.startsWith(PREFIXO) && id.split(":")[3] === "LIQUIDO";
};
/** Colaborador da conta (id externo determinístico colaboradores:folha:<comp>:LIQUIDO:<colaboradorId>). */
export const colaboradorDaConta = (o) => (ehSalarioIndividual(o) ? String(o.fonte.idExterno).split(":")[4] ?? null : null);
export const documentoRestrito = (d) => d?.restricao === RESTRICAO_SALARIAL;
const idConsolidado = (comp, venc) => `folha-consolidada:${comp}:${venc}`;
export const ehConsolidado = (id) => String(id ?? "").startsWith("folha-consolidada:");

/** Linhas consolidadas (por competência e vencimento) a partir das contas individuais. Canceladas não entram. */
export function consolidarSalarios(obrigacoes) {
  const grupos = new Map();
  for (const o of obrigacoes) {
    if (!ehSalarioIndividual(o) || o.situacao === "CANCELADA") continue;
    const k = idConsolidado(o.competencia, o.vencimento);
    const g = grupos.get(k) ?? { ids: [], itens: [] };
    g.ids.push(o.id); g.itens.push(o); grupos.set(k, g);
  }
  const linhas = [];
  for (const [id, g] of grupos) {
    const s = (k) => g.itens.reduce((t, o) => t + (o[k] ?? 0), 0);
    const base = g.itens[0];
    const saldo = s("saldoCentavos"); const pago = s("liquidadoCentavos");
    linhas.push({
      id, grupoId: id, organizacaoId: base.organizacaoId, unidadeId: base.unidadeId, versao: 1, criadoEm: base.criadoEm, atualizadoEm: g.itens.map((o) => o.atualizadoEm).sort().at(-1),
      lancamentoId: base.lancamentoId, contraparteId: base.contraparteId, moeda: base.moeda, competencia: base.competencia, vencimento: base.vencimento,
      dataEmissao: g.itens.map((o) => o.dataEmissao).sort()[0],
      descricao: `FOLHA DE PAGAMENTO — COMPETÊNCIA ${base.competencia.slice(5)}/${base.competencia.slice(0, 4)} — líquido consolidado (${g.itens.length} colaborador(es))`,
      parcela: { numero: 1, total: 1 }, recorrencia: null, documentoIds: [], fonte: { sistema: "OUTRO", idExterno: null },
      valorBaseCentavos: s("valorBaseCentavos"), ajustesCentavos: s("ajustesCentavos"), liquidadoCentavos: pago, saldoCentavos: saldo,
      situacao: saldo === 0 ? "QUITADA" : pago > 0 ? "PARCIAL" : "ABERTA",
      consolidadoSalarial: g.itens.length, idsConsolidados: g.ids,
    });
  }
  return linhas;
}

/**
 * Envolve a transação para um contexto SEM `colaboradores_sensivel`. `leitura=true` (consultas): listas de contas trazem as linhas
 * consolidadas no lugar das individuais e os pagamentos/ajustes apontam para elas. `leitura=false` (escritas): só o acesso direto
 * a uma conta salarial individual e a documentos da folha é barrado.
 */
export function protegerTransacao(tx, ctx, { leitura }) {
  const sensivel = Array.isArray(ctx?.permissoes) && ctx.permissoes.includes("financeiro_v2.colaboradores_sensivel");
  if (sensivel || !tx) return tx;
  let cache = null;
  const todas = async (cx) => {
    if (!cache) {
      const brutas = await tx.listar(cx, TIPO.OBRIGACAO);
      const individuais = new Set(brutas.filter(ehSalarioIndividual).map((o) => o.id));
      const consolidadas = consolidarSalarios(brutas);
      const destino = new Map(consolidadas.flatMap((c) => c.idsConsolidados.map((i) => [i, c.id])));
      cache = { individuais, consolidadas, destino };
    }
    return cache;
  };
  const semRestritos = (lista) => lista.filter((d) => !documentoRestrito(d));
  const identificaUma = (onde) => onde && ["id", "grupoId", "lancamentoId"].some((k) => onde[k] != null);
  const remapear = async (cx, itens, campo) => {
    const c = await todas(cx);
    return itens.map((x) => (c.destino.has(x[campo]) ? { ...x, [campo]: c.destino.get(x[campo]) } : x));
  };
  const trocarConsolidados = async (cx, ids) => {
    const c = await todas(cx);
    return ids.flatMap((i) => (ehConsolidado(i) ? c.consolidadas.find((k) => k.id === i)?.idsConsolidados ?? [] : [i]));
  };
  return new Proxy(tx, {
    get(alvo, nome) {
      const original = alvo[nome];
      if (nome === "obter") {
        return async (cx, tipo, id) => {
          if (ehConsolidado(id)) return leitura && tipo === TIPO.OBRIGACAO ? (await todas(cx)).consolidadas.find((k) => k.id === id) ?? null : null;
          const r = await original.call(alvo, cx, tipo, id);
          if (tipo === TIPO.OBRIGACAO && ehSalarioIndividual(r)) return null;
          if (tipo === TIPO.DOCUMENTO && documentoRestrito(r)) return null;
          return r;
        };
      }
      if (nome === "buscarPorChave") {
        return async (cx, tipo, chave) => {
          const r = await original.call(alvo, cx, tipo, chave);
          if (tipo === TIPO.DOCUMENTO && documentoRestrito(r)) return null;
          return r;
        };
      }
      if (nome === "listar") {
        return async (cx, tipo, filtro) => {
          if (filtro?.onde && Object.values(filtro.onde).some(ehConsolidado)) {
            // filtro pela linha consolidada (id sintético): só ela própria, nunca vai ao banco
            return leitura && tipo === TIPO.OBRIGACAO && ehConsolidado(filtro.onde.id) ? (await todas(cx)).consolidadas.filter((k) => k.id === filtro.onde.id) : [];
          }
          const r = await original.call(alvo, cx, tipo, filtro);
          if (tipo === TIPO.DOCUMENTO) return semRestritos(r);
          if (!leitura) return r;
          if (tipo === TIPO.OBRIGACAO) {
            const c = await todas(cx);
            const visiveis = r.filter((o) => !c.individuais.has(o.id));
            if (identificaUma(filtro?.onde) || filtro?.predicado) return visiveis;
            const tinha = new Set(r.filter((o) => c.individuais.has(o.id)).map((o) => c.destino.get(o.id)).filter(Boolean));
            return [...visiveis, ...c.consolidadas.filter((k) => tinha.has(k.id))];
          }
          if (tipo === TIPO.LIQUIDACAO || tipo === TIPO.AJUSTE) return remapear(cx, r, "alvoId");
          if (tipo === TIPO.VINCULO_DOCUMENTAL) { const c = await todas(cx); return r.filter((v) => !c.individuais.has(v.registroId)); }
          return r;
        };
      }
      if (nome === "paginar") {
        return async (cx, tipo, opcoes = {}) => {
          if (leitura && (tipo === TIPO.LIQUIDACAO || tipo === TIPO.AJUSTE) && opcoes.em?.alvoId?.some(ehConsolidado)) {
            opcoes = { ...opcoes, em: { ...opcoes.em, alvoId: await trocarConsolidados(cx, opcoes.em.alvoId) } };
          }
          // A linha consolidada não existe no banco (id não é UUID): sai da consulta; se não sobrar nada, nem consulta.
          const pedidosConsolidados = opcoes.em?.id?.filter(ehConsolidado) ?? [];
          if (opcoes.em && Object.values(opcoes.em).some((v) => Array.isArray(v) && v.some(ehConsolidado))) {
            const em = Object.fromEntries(Object.entries(opcoes.em).map(([k, v]) => [k, Array.isArray(v) ? v.filter((x) => !ehConsolidado(x)) : v]));
            opcoes = { ...opcoes, em };
          }
          const vazio = opcoes.em && Object.values(opcoes.em).some((v) => Array.isArray(v) && v.length === 0);
          const pg = vazio ? { itens: [], total: 0 } : await original.call(alvo, cx, tipo, opcoes);
          if (tipo === TIPO.DOCUMENTO) return { ...pg, itens: semRestritos(pg.itens) };
          if (!leitura) return pg;
          if (tipo === TIPO.OBRIGACAO) {
            const c = await todas(cx);
            const extras = c.consolidadas.filter((k) => pedidosConsolidados.includes(k.id) && (opcoes.deslocamento ?? 0) === 0);
            return { ...pg, itens: [...pg.itens.filter((o) => !c.individuais.has(o.id)), ...extras] };
          }
          if (tipo === TIPO.LIQUIDACAO || tipo === TIPO.AJUSTE) return { ...pg, itens: await remapear(cx, pg.itens, "alvoId") };
          if (tipo === TIPO.VINCULO_DOCUMENTAL) { const c = await todas(cx); return { ...pg, itens: pg.itens.filter((v) => !c.individuais.has(v.registroId)) }; }
          return pg;
        };
      }
      return typeof original === "function" ? original.bind(alvo) : original;
    },
  });
}
