// MOVA 3.0 · Fase 2 — repositório de tarefas no PostgreSQL (schema `mova`, migração 0033). Mesmo contrato do repositório em memória.
// Estado + histórico + vínculo são sempre gravados na MESMA transação; a concorrência é decidida pela versão (compare-and-set) sob bloqueio de linha;
// a criação é idempotente por (organizacao_id, chave); o histórico é append-only (gatilho do banco) e NÃO há DELETE para o papel da aplicação.
import { ErroTarefa } from "../dominio/tarefa.js";

const linha = (r) => !r ? null : Object.freeze({
  id: r.id, chave: r.chave, organizacaoId: r.organizacao_id, unidadeId: r.unidade_id, origem: r.origem, intencao: r.intencao, descricao: r.descricao,
  solicitante: r.solicitante, conversaChave: r.conversa_chave, estado: r.estado, proximaAcao: r.proxima_acao, tentativas: r.tentativas, falhas: r.falhas,
  resultado: r.resultado, decisaoFormal: r.decisao_formal, modoDeCriacao: r.modo_de_criacao, versao: Number(r.versao),
  criadaEm: new Date(r.criada_em).toISOString(), atualizadaEm: new Date(r.atualizada_em).toISOString(), encerradaEm: r.encerrada_em ? new Date(r.encerrada_em).toISOString() : null,
});
const entradaDe = (r) => Object.freeze({ seq: r.seq, tipo: r.tipo, de: r.de, para: r.para, por: { tipo: r.por_tipo, ref: r.por_ref }, motivo: r.motivo, dados: r.dados, em: new Date(r.em).toISOString() });

async function emTransacao(pool, fn) {
  const c = await pool.connect();
  try { await c.query("begin"); const r = await fn((sql, p) => c.query(sql, p)); await c.query("commit"); return r; }
  catch (e) { await c.query("rollback").catch(() => {}); throw e; }
  finally { c.release(); }
}
async function acrescentar(q, tarefaId, e) {
  await q(`insert into mova.tarefa_historico (tarefa_id, seq, tipo, de, para, por_tipo, por_ref, motivo, dados, em)
           values ($1, coalesce((select max(seq) from mova.tarefa_historico where tarefa_id = $1), 0) + 1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [tarefaId, e.tipo, e.de ?? null, e.para ?? null, e.por?.tipo ?? "SISTEMA", e.por?.ref ?? null, e.motivo ?? null, e.dados ?? null, e.em]);
}

export function criarRepositorioPostgres({ pool }) {
  return Object.freeze({
    async criar(t, entradaInicial) {
      return emTransacao(pool, async (q) => {
        await q("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`mova.tarefa:${t.organizacaoId}:${t.chave}`]);
        const ja = (await q("select * from mova.tarefa where organizacao_id = $1 and chave = $2", [t.organizacaoId, t.chave])).rows[0];
        if (ja) return { tarefa: linha(ja), criada: false };
        await q(`insert into mova.tarefa (id, chave, organizacao_id, unidade_id, origem, intencao, descricao, solicitante, conversa_chave, estado, proxima_acao, tentativas, falhas,
                   resultado, decisao_formal, modo_de_criacao, versao, criada_em, atualizada_em, encerrada_em)
                 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
          [t.id, t.chave, t.organizacaoId, t.unidadeId, t.origem, t.intencao, t.descricao, t.solicitante, t.conversaChave, t.estado, t.proximaAcao, t.tentativas, t.falhas,
            t.resultado, t.decisaoFormal, t.modoDeCriacao, t.versao, t.criadaEm, t.atualizadaEm, t.encerradaEm]);
        await acrescentar(q, t.id, entradaInicial);
        return { tarefa: t, criada: true };
      });
    },
    async obter(org, id) { return linha((await pool.query("select * from mova.tarefa where id = $1 and organizacao_id = $2", [id, org])).rows[0]); },
    async porChave(org, chave) { return linha((await pool.query("select * from mova.tarefa where organizacao_id = $1 and chave = $2", [org, chave])).rows[0]); },
    async salvar({ organizacaoId, id, versaoEsperada, nova, entradas }) {
      return emTransacao(pool, async (q) => {
        const atual = (await q("select versao from mova.tarefa where id = $1 and organizacao_id = $2 for update", [id, organizacaoId])).rows[0];
        if (!atual) throw new ErroTarefa("TAREFA_NAO_ENCONTRADA", "tarefa inexistente nesta empresa");
        if (Number(atual.versao) !== versaoEsperada) throw new ErroTarefa("CONFLITO_DE_VERSAO", "a tarefa mudou desde a leitura", { esperada: versaoEsperada, atual: Number(atual.versao) });
        await q(`update mova.tarefa set unidade_id=$3, estado=$4, proxima_acao=$5, tentativas=$6, falhas=$7, resultado=$8, decisao_formal=$9, versao=$10, atualizada_em=$11, encerrada_em=$12
                 where id = $1 and organizacao_id = $2`,
          [id, organizacaoId, nova.unidadeId, nova.estado, nova.proximaAcao, nova.tentativas, nova.falhas, nova.resultado, nova.decisaoFormal, nova.versao, nova.atualizadaEm, nova.encerradaEm]);
        for (const e of entradas) await acrescentar(q, id, e);
        return nova;
      });
    },
    async vincular(org, tarefaId, { tipo, ref, papel, em, por }) {
      return emTransacao(pool, async (q) => {
        const t = (await q("select 1 from mova.tarefa where id = $1 and organizacao_id = $2 for update", [tarefaId, org])).rows[0];
        if (!t) throw new ErroTarefa("TAREFA_NAO_ENCONTRADA", "tarefa inexistente nesta empresa");
        const r = await q(`insert into mova.tarefa_vinculo (tarefa_id, tipo, ref, papel, criado_em) values ($1,$2,$3,$4,$5) on conflict (tarefa_id, tipo, ref) do nothing returning *`, [tarefaId, tipo, ref, papel, em]);
        if (!r.rowCount) return { vinculo: { tarefaId, tipo, ref, papel, criadoEm: em }, criado: false };
        await acrescentar(q, tarefaId, { tipo: "VINCULO", por, dados: { tipo, ref, papel }, em });
        return { vinculo: { tarefaId, tipo, ref, papel, criadoEm: em }, criado: true };
      });
    },
    async vinculosDe(org, id) {
      return (await pool.query(`select v.* from mova.tarefa_vinculo v join mova.tarefa t on t.id = v.tarefa_id where v.tarefa_id = $1 and t.organizacao_id = $2 order by v.criado_em, v.id`, [id, org]))
        .rows.map((r) => ({ tarefaId: r.tarefa_id, tipo: r.tipo, ref: r.ref, papel: r.papel, criadoEm: new Date(r.criado_em).toISOString() }));
    },
    async historicoDe(org, id) {
      return (await pool.query(`select h.* from mova.tarefa_historico h join mova.tarefa t on t.id = h.tarefa_id where h.tarefa_id = $1 and t.organizacao_id = $2 order by h.seq`, [id, org])).rows.map(entradaDe);
    },
    async acrescentarHistorico(org, id, entrada) {
      return emTransacao(pool, async (q) => {
        const t = (await q("select 1 from mova.tarefa where id = $1 and organizacao_id = $2 for update", [id, org])).rows[0];
        if (!t) throw new ErroTarefa("TAREFA_NAO_ENCONTRADA", "tarefa inexistente nesta empresa");
        await acrescentar(q, id, entrada);
      });
    },
    async listar(org, { unidadeId, estados, limite = 100 } = {}) {
      const p = [org], w = ["organizacao_id = $1"];
      if (unidadeId !== undefined) { p.push(unidadeId); w.push(unidadeId === null ? "unidade_id is null" : `unidade_id = $${p.length}`); if (unidadeId === null) p.pop(); }
      if (estados?.length) { p.push(estados); w.push(`estado = any($${p.length})`); }
      p.push(Math.min(Math.max(1, limite), 500));
      return (await pool.query(`select * from mova.tarefa where ${w.join(" and ")} order by criada_em, id limit $${p.length}`, p)).rows.map(linha);
    },
    async porVinculo(org, tipo, ref) {
      return (await pool.query(`select t.* from mova.tarefa t join mova.tarefa_vinculo v on v.tarefa_id = t.id where t.organizacao_id = $1 and v.tipo = $2 and v.ref = $3 order by t.criada_em`, [org, tipo, ref])).rows.map(linha);
    },
  });
}
