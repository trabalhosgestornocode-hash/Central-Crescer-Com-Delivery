// MOVA 3.0 · Fase 2 — repositório de tarefas em MEMÓRIA (testes e modo sem banco). Mesmo contrato do PostgreSQL:
//  - toda leitura/escrita é POR EMPRESA (outra empresa nunca enxerga nem altera);
//  - criação idempotente por (empresa, chave); estado + histórico gravados juntos; compare-and-set pela versão;
//  - vínculos idempotentes; histórico só acrescenta.
import { ErroTarefa } from "../dominio/tarefa.js";

export function criarRepositorioMemoria() {
  const tarefas = new Map(), chaves = new Map(), vinculos = new Map(), historicos = new Map();
  const clone = (x) => (x == null ? x : structuredClone(x));
  const dono = (org, id) => { const t = tarefas.get(id); return t && t.organizacaoId === org ? t : null; };
  const acrescentar = (id, entrada) => { const h = historicos.get(id) ?? []; h.push(Object.freeze({ ...entrada, seq: h.length + 1 })); historicos.set(id, h); };

  return Object.freeze({
    async criar(tarefa, entradaInicial) {
      const k = `${tarefa.organizacaoId}|${tarefa.chave}`;
      if (chaves.has(k)) return { tarefa: clone(tarefas.get(chaves.get(k))), criada: false };
      tarefas.set(tarefa.id, clone(tarefa)); chaves.set(k, tarefa.id); acrescentar(tarefa.id, entradaInicial);
      return { tarefa: clone(tarefa), criada: true };
    },
    async obter(org, id) { return clone(dono(org, id)); },
    async porChave(org, chave) { const id = chaves.get(`${org}|${chave}`); return id ? clone(tarefas.get(id)) : null; },
    /** Grava a nova versão SÓ se a versão guardada for a esperada (duas instâncias na mesma tarefa: uma vence, a outra recebe CONFLITO_DE_VERSAO). */
    async salvar({ organizacaoId, id, versaoEsperada, nova, entradas }) {
      const atual = dono(organizacaoId, id);
      if (!atual) throw new ErroTarefa("TAREFA_NAO_ENCONTRADA", "tarefa inexistente nesta empresa");
      if (atual.versao !== versaoEsperada) throw new ErroTarefa("CONFLITO_DE_VERSAO", "a tarefa mudou desde a leitura", { esperada: versaoEsperada, atual: atual.versao });
      tarefas.set(id, clone(nova)); for (const e of entradas) acrescentar(id, e);
      return clone(nova);
    },
    async vincular(org, tarefaId, { tipo, ref, papel, em, por }) {
      if (!dono(org, tarefaId)) throw new ErroTarefa("TAREFA_NAO_ENCONTRADA", "tarefa inexistente nesta empresa");
      const m = vinculos.get(tarefaId) ?? new Map(); vinculos.set(tarefaId, m);
      const k = `${tipo}|${ref}`;
      if (m.has(k)) return { vinculo: clone(m.get(k)), criado: false };
      const v = Object.freeze({ tarefaId, tipo, ref, papel, criadoEm: em });
      m.set(k, v); acrescentar(tarefaId, { tipo: "VINCULO", de: null, para: null, por, motivo: null, dados: { tipo, ref, papel }, em });
      return { vinculo: clone(v), criado: true };
    },
    async vinculosDe(org, id) { return dono(org, id) ? [...(vinculos.get(id)?.values() ?? [])].map(clone) : []; },
    async historicoDe(org, id) { return dono(org, id) ? (historicos.get(id) ?? []).map(clone) : []; },
    async acrescentarHistorico(org, id, entrada) { if (!dono(org, id)) throw new ErroTarefa("TAREFA_NAO_ENCONTRADA", "tarefa inexistente nesta empresa"); acrescentar(id, entrada); },
    async listar(org, { unidadeId, estados, limite = 100 } = {}) {
      return [...tarefas.values()].filter((t) => t.organizacaoId === org && (unidadeId === undefined || t.unidadeId === unidadeId) && (!estados || estados.includes(t.estado)))
        .sort((a, b) => a.criadaEm.localeCompare(b.criadaEm)).slice(0, limite).map(clone);
    },
    async porVinculo(org, tipo, ref) {
      return [...vinculos].filter(([id, m]) => m.has(`${tipo}|${ref}`) && dono(org, id)).map(([id]) => clone(tarefas.get(id)));
    },
  });
}
