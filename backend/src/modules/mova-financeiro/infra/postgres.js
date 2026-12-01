// Persistência PostgreSQL do MOVA (schema `mova`, database/mova-financeiro/migracoes/). Mesmo contrato do armazenamento em
// memória (infra/memoria.js), da fila (gateway/fila.js) e das evidências (gateway/evidencias.js) — todos os métodos são async.
//
// Recebe um `pool` (pg.Pool ou compatível: query + connect). Não lê ambiente nem decide destino: quem monta escolhe o banco.
// NESTA EXECUÇÃO só é usado com o PostgreSQL local de teste.
//
// Falha de conexão (banco fora, rede) vira ErroTransitorio: o receptor responde "indisponível" (o Gateway reenvia) e a fila
// tenta de novo. Erro de regra do banco (gatilhos MV00x, violação de chave) NÃO é transitório.
import { createHash, randomUUID } from "node:crypto";
import { classificarPadrao } from "../dominio/politicaEnvio.js";
import { ErroTransitorio } from "../gateway/fila.js";
import { linhaDoRecebido } from "../dominio/documentos.js";

/** 28/11: prefixo da cópia de uma resposta que não chegou aos aparelhos (reenviada uma vez). */
export const PREFIXO_REENVIO = "Reenvio — a mensagem anterior não chegou aos celulares:";

const TRANSITORIOS = new Set(["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EPIPE", "57P01", "57P02", "57P03", "08000", "08001", "08003", "08006", "53300"]);
export function ehFalhaDeConexao(e) {
  return TRANSITORIOS.has(e?.code) || /Connection terminated|connect ECONNREFUSED|timeout exceeded when trying to connect/i.test(String(e?.message ?? ""));
}

function consultar(pool) {
  return async (sql, params = []) => {
    try { return await pool.query(sql, params); } catch (e) {
      if (ehFalhaDeConexao(e)) throw new ErroTransitorio("BANCO_INDISPONIVEL");
      throw e;
    }
  };
}

/** Linha do cadastro de entregador para a tela: telefone SEMPRE mascarado (o número completo só entra, nunca sai). */
const linhaCadastro = (r) => ({ id: r.id, chave: r.chave, telefone: `…${r.telefone_e164.slice(-4)}`, nome: r.nome, observacoes: r.observacoes ?? null, ativo: r.ativo,
  criadoEm: r.criado_em.toISOString(), cadastradoPor: r.cadastrado_por ?? null, verificadoEm: r.verificado_em?.toISOString() ?? null,
  revogadoEm: r.revogado_em?.toISOString() ?? null, revogadoPor: r.revogado_por ?? null, motivoRevogacao: r.motivo_revogacao ?? null });
/** 28/11: a fila com prioridade só é usada depois da migração 0028 (detecção única por pool); antes dela tudo segue como era. */
const filaNovaPorPool = new WeakMap();
const fiscalNovaPorPool = new WeakMap();
/** Migração 0029 (identidade fiscal) aplicada? Sem ela o MOVA segue com a conferência por nome, como antes. */
function fiscalNovaDe(pool) {
  if (!fiscalNovaPorPool.has(pool)) fiscalNovaPorPool.set(pool, pool.query("select 1 from information_schema.tables where table_schema = 'mova' and table_name = 'identidade_fiscal_vinculo'").then((r) => r.rowCount > 0).catch(() => false));
  return fiscalNovaPorPool.get(pool);
}
function filaNovaDe(pool) {
  if (!filaNovaPorPool.has(pool)) filaNovaPorPool.set(pool, pool.query("select 1 from information_schema.columns where table_schema = 'mova' and table_name = 'resposta' and column_name = 'prioridade'").then((r) => r.rowCount > 0, () => false));
  return filaNovaPorPool.get(pool);
}
async function emTransacao(pool, fn) {
  let cliente;
  try { cliente = await pool.connect(); } catch (e) { if (ehFalhaDeConexao(e)) throw new ErroTransitorio("BANCO_INDISPONIVEL"); throw e; }
  try {
    await cliente.query("begin");
    const r = await fn((sql, p = []) => cliente.query(sql, p));
    await cliente.query("commit");
    return r;
  } catch (e) {
    try { await cliente.query("rollback"); } catch { /* conexão já caiu */ }
    if (ehFalhaDeConexao(e)) throw new ErroTransitorio("BANCO_INDISPONIVEL");
    throw e;
  } finally { cliente.release(); }
}

const linhaProposta = (r) => r && Object.freeze({
  id: r.id, organizacaoId: r.organizacao_id, unidadeId: r.unidade_id, estado: r.estado, tipo: r.tipo, valorCentavos: r.valor_centavos === null ? null : Number(r.valor_centavos),
  eventoId: r.evento_id, participanteId: r.participante_jid, versao: r.versao, criadaEm: r.criada_em.toISOString(), resultado: r.resultado, simulada: false, ...r.dados,
});

const linhaNota = (r) => r && Object.freeze({ id: r.id, organizacaoId: r.organizacao_id, unidadeId: r.unidade_id, entregador: r.entregador, semanaInicio: dia(r.semana_inicio), sha256: r.sha256,
  eventoId: r.evento_id, estado: r.estado, motivo: r.motivo, documentoId: r.documento_id, situacaoDocumental: r.situacao_documental, conferencia: r.conferencia ?? null, leitura: r.leitura ?? null, tentativas: r.tentativas ?? 0, proximaTentativaEm: r.proxima_tentativa_em?.toISOString() ?? null, ultimoErro: r.ultimo_erro ?? null, criadaEm: r.criada_em.toISOString() });
const linhaAutorizacao = (r) => (r ? Object.freeze({ id: r.id, organizacaoId: r.organizacao_id, unidadeId: r.unidade_id, entregador: r.entregador, semanaInicio: dia(r.semana_inicio), notasSha256: [...r.notas_sha256],
  valorMaximoCentavos: Number(r.valor_maximo_centavos), autorizadaPor: r.autorizada_por, justificativa: r.justificativa, validaAte: r.valida_ate.toISOString(), criadaEm: r.criada_em.toISOString(),
  revogadaEm: r.revogada_em ? r.revogada_em.toISOString() : null, revogadaPor: r.revogada_por, estado: r.estado, reservadaEm: r.reservada_em ? r.reservada_em.toISOString() : null, resultado: r.resultado ?? null, consumidaEm: r.consumida_em ? r.consumida_em.toISOString() : null }) : null);
const linhaNotificacao = (r) => r && Object.freeze({ id: r.id, chave: r.chave, organizacaoId: r.organizacao_id, unidadeId: r.unidade_id, entregador: r.entregador, destino: r.destino, tipo: r.tipo,
  estado: r.estado, eventoPaiId: r.evento_pai_id ?? null, dados: r.dados, respostaId: r.resposta_id ?? null, tentativasEnvio: r.tentativas_envio, reenvios: r.reenvios, ultimoErro: r.ultimo_erro ?? null,
  enviadoEm: r.enviado_em?.toISOString() ?? null, criadoEm: r.criado_em.toISOString(), atualizadoEm: r.atualizado_em.toISOString() });
const linhaAutomacao = (r) => r ? Object.freeze({ nome: r.nome, organizacaoId: r.organizacao_id, unidadeId: r.unidade_id, ativa: r.ativa, horario: r.horario,
  pausadaEm: r.pausada_em?.toISOString() ?? null, pausadaPor: r.pausada_por, motivo: r.motivo, ultimaExecucao: r.ultima_execucao?.toISOString() ?? null }) : null;
/**
 * @param {{pool:object, gerarId?:() => string}} deps
 */
const dia = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
const linhaOperacao = (x) => (x ? Object.freeze({ id: x.id, chave: x.chave, propostaId: x.proposta_id, organizacaoId: x.organizacao_id, unidadeId: x.unidade_id, operacao: x.operacao, nivel: x.nivel,
  politicaId: x.politica_id, estado: x.estado, valorCentavos: Number(x.valor_centavos), executadaPor: x.executada_por, resultado: x.resultado, motivo: x.motivo,
  criadaEm: x.criada_em.toISOString(), revertidaPor: x.revertida_por, revertidaEm: x.revertida_em ? x.revertida_em.toISOString() : null, justificativaReversao: x.justificativa_reversao }) : null);

export function criarArmazenamentoPostgres({ pool, gerarId = randomUUID }) {
  const q = consultar(pool);
  const filaNova = () => filaNovaDe(pool);
  // Sonda da coluna `conversa_ativa.contexto` (migração 0017): ausente ⇒ formato antigo; reavalia a cada 60 s.
  const colunaContexto = (() => { let ate = 0; return {
    ok: () => Date.now() >= ate,
    ausente: (e) => { const sim = e?.code === "42703" && /contexto/.test(String(e?.message ?? "")); if (sim) ate = Date.now() + 60_000; return sim; },
  }; })();
  return Object.freeze({
    eventos: Object.freeze({
      /** @returns {Promise<{novo:boolean}>} */
      async registrar(e) {
        const r = await q(`insert into mova.evento (evento_id, grupo_jid, mensagem_id, participante_jid, provedor, tipo, texto, resposta_a, documento_sha256, recebido_em)
                           values ($1,$2,$3,$4,$5,$6,$7,$8,(select sha256 from mova.evidencia where sha256 = $9),$10) on conflict do nothing returning evento_id`,
        // Agente 2: o evento é registrado ANTES de o arquivo ser autorizado e guardado; o vínculo com o arquivo vem do documento.
        [e.eventoId, e.grupoId, e.mensagemId, e.participanteId, e.provedor, e.tipo, e.texto, e.respostaA, e.midia?.sha256 ?? null, e.recebidoEm]);
        return { novo: r.rowCount === 1 };
      },
      /** Por eventoId; com grupoId, pela mensagem_id DENTRO do grupo (mensagem respondida). */
      async obter(id, grupoId = null) {
        const r = grupoId ? await q("select * from mova.evento where grupo_jid = $1 and mensagem_id = $2", [grupoId, id]) : await q("select * from mova.evento where evento_id = $1", [id]);
        return r.rows[0] ?? null;
      },
    }),
    participantes: Object.freeze({
      /** Registro automático: novo participante entra na primeira mensagem. */
      async registrar({ grupoId, participanteId, telefoneE164 = null, nomeExibicao = null }) {
        const r = await q(`insert into mova.participante (grupo_jid, participante_jid, telefone_e164, nome_exibicao, mensagens) values ($1,$2,$3,$4,1)
                           on conflict (grupo_jid, participante_jid) do update set ultimo_em = now(), mensagens = mova.participante.mensagens + 1,
                             nome_exibicao = coalesce(excluded.nome_exibicao, mova.participante.nome_exibicao), telefone_e164 = coalesce(excluded.telefone_e164, mova.participante.telefone_e164)
                           returning (xmax = 0) as novo`, [grupoId, participanteId, telefoneE164, nomeExibicao]);
        return { novo: r.rows[0].novo };
      },
      async listar(grupoId) {
        return (await q("select participante_jid, nome_exibicao, primeiro_em, mensagens from mova.participante where grupo_jid = $1 order by primeiro_em", [grupoId])).rows;
      },
    }),
    propostas: Object.freeze({
      async criar(escopo, dados) {
        const { chaveIdempotencia, tipo, valorCentavos, eventoId, participanteId, ...resto } = dados;
        const id = gerarId();
        const r = await q(`insert into mova.proposta (id, organizacao_id, unidade_id, chave_idempotencia, tipo, estado, valor_centavos, evento_id, participante_jid, dados)
                           values ($1,$2,$3,$4,$5,'AGUARDANDO_REVISAO',$6,$7,$8,$9) on conflict (chave_idempotencia) do nothing returning *`,
        [id, escopo.organizacaoId, escopo.unidadeId, chaveIdempotencia, tipo, valorCentavos ?? null, eventoId, participanteId ?? null, JSON.stringify({ chaveIdempotencia, tipo, ...resto })]);
        if (r.rowCount === 1) return { proposta: linhaProposta(r.rows[0]), repetida: false };
        const ex = await q("select * from mova.proposta where chave_idempotencia = $1", [chaveIdempotencia]);
        return { proposta: linhaProposta(ex.rows[0]), repetida: true };
      },
      async listar(escopo) {
        return (await q("select * from mova.proposta where organizacao_id = $1 and unidade_id = $2 order by seq", [escopo.organizacaoId, escopo.unidadeId])).rows.map(linhaProposta);
      },
      async obter(escopo, id) {
        const r = await q("select * from mova.proposta where id = $1 and organizacao_id = $2 and unidade_id = $3", [id, escopo.organizacaoId, escopo.unidadeId]);
        return linhaProposta(r.rows[0]) ?? null;
      },
      /** 25/11: propostas geradas por um evento (retomada pela citação da resposta do MOVA). */
      async porEvento(eventoId) {
        return (await q("select * from mova.proposta where evento_id = $1 order by seq", [eventoId])).rows.map(linhaProposta);
      },
      /** Transição CONDICIONAL (só se o estado atual for `de`): é o que impede duas aplicações da mesma proposta. */
      async transicionar(escopo, id, de, para, resultado = null) {
        const r = await q(`update mova.proposta set estado = $4, resultado = coalesce($5::jsonb, resultado)
                           where id = $1 and organizacao_id = $2 and unidade_id = $3 and estado = $6 returning *`,
        [id, escopo.organizacaoId, escopo.unidadeId, para, resultado ? JSON.stringify(resultado) : null, de]);
        return linhaProposta(r.rows[0]) ?? null;
      },
      async quantidade() { return Number((await q("select count(*)::int as n from mova.proposta")).rows[0].n); },
      /** Agente 2: anotação INTERNA (conciliação, autonomia) enquanto AGUARDANDO_REVISAO; não muda tipo, valor nem estado. */
      async anotar(escopo, id, alteracoes) {
        const r = await q("update mova.proposta set dados = dados || $4::jsonb where id = $1 and organizacao_id = $2 and unidade_id = $3 and estado = 'AGUARDANDO_REVISAO' returning *",
        [id, escopo.organizacaoId, escopo.unidadeId, JSON.stringify(alteracoes)]);
        return linhaProposta(r.rows[0]) ?? null;
      },
      /** Revisão (Nível 2) enquanto AGUARDANDO_REVISAO; só mescla `alteracoes` em dados; exige a versão lida (senão null). */
      async revisar(escopo, id, versao, alteracoes) {
        const r = await q(`update mova.proposta set dados = dados || $5::jsonb
                           where id = $1 and organizacao_id = $2 and unidade_id = $3 and versao = $4 and estado = 'AGUARDANDO_REVISAO' returning *`,
        [id, escopo.organizacaoId, escopo.unidadeId, versao, JSON.stringify(alteracoes)]);
        return linhaProposta(r.rows[0]) ?? null;
      },
    }),
    historico: Object.freeze({
      async registrar(h) {
        const { organizacaoId = null, unidadeId = null, eventoId, decisao, motivo, propostaId = null, sinaisDeInjecao = false, documentoSha256 = null, ...extra } = h;
        await q(`insert into mova.decisao (organizacao_id, unidade_id, evento_id, decisao, motivo, proposta_id, sinais_injecao, documento_sha256, extra)
                 values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [organizacaoId, unidadeId, eventoId ?? "-", decisao, motivo, propostaId, sinaisDeInjecao, documentoSha256, JSON.stringify(extra)]);
      },
      async listar({ organizacaoId, unidadeId }) {
        const r = await q(`select * from mova.decisao where organizacao_id is not distinct from $1 and unidade_id is not distinct from $2 order by seq`, [organizacaoId, unidadeId]);
        return r.rows.map((x) => ({ organizacaoId: x.organizacao_id, unidadeId: x.unidade_id, eventoId: x.evento_id, decisao: x.decisao, motivo: x.motivo, propostaId: x.proposta_id, sinaisDeInjecao: x.sinais_injecao, ...x.extra }));
      },
      // Decidido = existe decisão final DEPOIS da última liberação de reprocessamento (REPROCESSAR, ato auditado do administrador).
      async temDecisao(eventoId) {
        return (await q(`select 1 from mova.decisao d where d.evento_id = $1 and d.decisao not in ('FALHOU','REPROCESSAR')
                          and d.seq > coalesce((select max(r.seq) from mova.decisao r where r.evento_id = $1 and r.decisao = 'REPROCESSAR'), 0) limit 1`, [eventoId])).rowCount > 0;
      },
      /** 27/11: decisões de um evento (unidades envolvidas na mensagem que a pessoa citou). */
      async porEvento(eventoId) {
        const r = await q("select organizacao_id, unidade_id, evento_id, decisao, motivo, proposta_id from mova.decisao where evento_id = $1 order by seq", [eventoId]);
        return r.rows.map((x) => ({ organizacaoId: x.organizacao_id, unidadeId: x.unidade_id, eventoId: x.evento_id, decisao: x.decisao, motivo: x.motivo, propostaId: x.proposta_id }));
      },
      async todos() {
        const r = await q("select * from mova.decisao order by seq");
        return r.rows.map((x) => ({ organizacaoId: x.organizacao_id, unidadeId: x.unidade_id, eventoId: x.evento_id, decisao: x.decisao, motivo: x.motivo, propostaId: x.proposta_id, sinaisDeInjecao: x.sinais_injecao, ...x.extra }));
      },
    }),
    documentos: Object.freeze({
      async visto(sha256) {
        const r = await q("select organizacao_id, unidade_id, proposta_id, evento_id from mova.documento where sha256 = $1", [sha256]);
        const x = r.rows[0];
        return x ? { organizacaoId: x.organizacao_id, unidadeId: x.unidade_id, propostaId: x.proposta_id, eventoId: x.evento_id } : null;
      },
      /** Agente 2 — Frente B: documento já recebido com o MESMO identificador de transação na MESMA organização. */
      async porChave({ organizacaoId, chave }) {
        const r = await q(`select unidade_id, proposta_id, evento_id from mova.documento where organizacao_id = $1 and leitura->>'chaveDocumento' = $2 order by evento_id limit 1`, [organizacaoId, chave]);
        const x = r.rows[0];
        return x ? { organizacaoId, unidadeId: x.unidade_id, propostaId: x.proposta_id, eventoId: x.evento_id } : null;
      },
      async porTransacao({ organizacaoId, idTransacao }) {
        const r = await q(`select organizacao_id, unidade_id, proposta_id, evento_id from mova.documento
                            where organizacao_id = $1 and leitura->>'idTransacao' = $2 order by evento_id limit 1`, [organizacaoId, idTransacao]);
        const x = r.rows[0];
        return x ? { organizacaoId: x.organizacao_id, unidadeId: x.unidade_id, propostaId: x.proposta_id, eventoId: x.evento_id } : null;
      },
      async marcar(sha256, d) {
        await q(`insert into mova.documento (sha256, organizacao_id, unidade_id, evento_id, proposta_id, leitura) values ($1,$2,$3,$4,$5,$6) on conflict do nothing`,
          [sha256, d.organizacaoId ?? null, d.unidadeId ?? null, d.eventoId, d.propostaId ?? null, d.leitura ? JSON.stringify(d.leitura) : null]);
        if (d.unidadeId) await q("update mova.evidencia set organizacao_id = $2, unidade_id = $3 where sha256 = $1 and unidade_id is null", [sha256, d.organizacaoId, d.unidadeId]);
      },
    }),
    // Agente 2 — documentos recebidos SEM leitura. A conferência humana é trilha SÓ DE INCLUSÃO em mova.auditoria
    // (DOCUMENTO_CONFERENCIA, alvo = sha256): nada é atualizado nem apagado; o estado é a última conferência.
    documentosRecebidos: Object.freeze({
      async listar({ organizacaoId, unidadeId, limite = 200, sha256 = null }) {
        const r = await q(`select d.sha256, d.evento_id, d.leitura, ev.removida_em, coalesce(c.lista, '[]'::jsonb) as lista
                             from mova.documento d join mova.evidencia ev on ev.sha256 = d.sha256
                             left join lateral (select jsonb_agg(a.dados || jsonb_build_object('por', a.ator_ref, 'em', a.em) order by a.seq) as lista
                                                  from mova.auditoria a where a.acao = 'DOCUMENTO_CONFERENCIA' and a.alvo = d.sha256 and a.dados->>'unidadeId' = d.unidade_id::text) c on true
                            where d.organizacao_id = $1 and d.unidade_id = $2 and d.leitura->>'modo' = 'SEM_LEITURA' and ($4::text is null or d.sha256 = $4)
                            order by d.criado_em desc limit $3`, [organizacaoId, unidadeId, limite, sha256]);
        return r.rows.map((x) => linhaDoRecebido(x.sha256, { eventoId: x.evento_id, leitura: x.leitura }, x.lista, { removida: Boolean(x.removida_em) }));
      },
      async obter({ organizacaoId, unidadeId, sha256 }) {
        return (await this.listar({ organizacaoId, unidadeId, limite: 1, sha256 }))[0] ?? null;
      },
      async conferir({ organizacaoId, unidadeId, sha256, versao, por, ...dados }) {
        return emTransacao(pool, async (tq) => {
          // Duas pessoas conferindo o MESMO documento: uma espera a outra (sem UPDATE em mova.documento: trava consultiva).
          await tq("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`mova.documento:${sha256}`]);
          const d = await tq("select 1 from mova.documento where sha256 = $1 and organizacao_id = $2 and unidade_id = $3 and leitura->>'modo' = 'SEM_LEITURA'", [sha256, organizacaoId, unidadeId]);
          if (d.rowCount === 0) return null;
          const n = Number((await tq("select count(*)::int as n from mova.auditoria where acao = 'DOCUMENTO_CONFERENCIA' and alvo = $1", [sha256])).rows[0].n);
          if (n !== versao) throw Object.assign(new Error("versão"), { codigo: "CONFLITO_VERSAO" });
          await tq("insert into mova.auditoria (acao, ator_tipo, ator_ref, alvo, dados) values ('DOCUMENTO_CONFERENCIA', 'USUARIO', $1, $2, $3)",
            [por, sha256, JSON.stringify({ ...dados, organizacaoId, unidadeId, versao })]);
          return true;
        }).then(async (ok) => (ok ? this.obter({ organizacaoId, unidadeId, sha256 }) : null));
      },
    }),
    mensagens: Object.freeze({
      async lembrar(mensagemId, { grupoId, pendente }) {
        if (!pendente) { await q("update mova.mensagem_pendente set resolvida_em = now() where mensagem_id = $1 and resolvida_em is null", [mensagemId]); return; }
        await q(`insert into mova.mensagem_pendente (mensagem_id, grupo_jid, evento_id, leitura) values ($1,$2,$3,$4)
                 on conflict (mensagem_id) do update set leitura = excluded.leitura, grupo_jid = excluded.grupo_jid, criada_em = now(), resolvida_em = null`, [mensagemId, grupoId, pendente.evento.eventoId, JSON.stringify({ evento: pendente.evento, saida: pendente.saida, ...(pendente.divergencia ? { divergencia: pendente.divergencia } : {}), ...(pendente.observacoes?.length ? { observacoes: pendente.observacoes } : {}) })]);
      },
      /** Resolução ATÔMICA: duas respostas simultâneas à mesma pergunta não retomam o documento duas vezes. */
      /**
       * 24/11: `podeConfirmar(eventoOriginal)` decide se QUEM responde pode retomar a pendência (a mesma pessoa autorizada).
       * Recusada: a pendência NÃO é consumida (`{ outroParticipante: true }`) — continua aberta para quem perguntou.
       * Tudo na MESMA transação com a linha travada: duas respostas simultâneas nunca retomam duas vezes.
       */
      async tomarPendente(mensagemId, { podeConfirmar = () => true, validadeMs = null } = {}) {
        return emTransacao(pool, async (tx) => {
          const r = (await tx(`select mensagem_id, leitura, grupo_jid, ($2::bigint is null or criada_em >= now() - ($2::bigint * interval '1 millisecond')) as valida
                                 from mova.mensagem_pendente where mensagem_id = $1 and resolvida_em is null for update`, [mensagemId, validadeMs])).rows[0];
          if (!r) return null;
          if (!podeConfirmar(r.leitura?.evento, r.leitura)) return { outroParticipante: true };
          if (!r.valida) return { expirada: true }; // revisão 24/11: a validade vale também quando se cita o DOCUMENTO
          await tx("update mova.mensagem_pendente set resolvida_em = now() where mensagem_id = $1", [r.mensagem_id]);
          return { grupoId: r.grupo_jid, pendente: r.leitura };
        });
      },
      /**
       * 24/11 (citação exata): a pendência ABERTA do evento `eventoId` NESTA conversa — usada quando a pessoa cita a PERGUNTA do MOVA
       * (a pendência é guardada pelo id da mensagem original; a pergunta tem outro id). Atômica. Fora da validade (relógio do banco)
       * NÃO é retomada: devolve `{ expirada: true }` e a pendência continua aberta para a revisão humana.
       */
      async tomarPendenteDoEvento({ eventoId, grupoId, validadeMs, podeConfirmar = () => true }) {
        return emTransacao(pool, async (tx) => {
          const r = (await tx(`select mensagem_id, leitura, grupo_jid, criada_em >= now() - make_interval(secs => $3::double precision / 1000) as valida
                                 from mova.mensagem_pendente where evento_id = $1 and grupo_jid = $2 and resolvida_em is null
                                order by criada_em desc limit 1 for update`, [eventoId, grupoId, validadeMs])).rows[0];
          if (!r) return null;
          if (!podeConfirmar(r.leitura?.evento, r.leitura)) return { outroParticipante: true }; // antes da validade: não revela nada a quem não pode
          if (!r.valida) return { expirada: true };
          await tx("update mova.mensagem_pendente set resolvida_em = now() where mensagem_id = $1", [r.mensagem_id]);
          return { grupoId: r.grupo_jid, pendente: r.leitura };
        });
      },
      /**
       * 15A — memória curta: a pendência MAIS RECENTE da MESMA conversa e do MESMO participante, dentro da validade. O prazo
       * usa o relógio do BANCO (o mesmo de criada_em) — nunca compara dois relógios.
       * Atômica (FOR UPDATE SKIP LOCKED + resolvida_em): nunca retomada duas vezes. Nada de outra conversa ou participante.
       */
      async tomarPendenteRecente({ grupoId, participanteId, validadeMs }) {
        const r = await q(`update mova.mensagem_pendente set resolvida_em = now()
                            where mensagem_id = (select mensagem_id from mova.mensagem_pendente
                                                  where grupo_jid = $1 and resolvida_em is null and criada_em >= now() - make_interval(secs => $3::double precision / 1000)
                                                    and leitura->'evento'->>'participanteId' = $2
                                                  order by criada_em desc limit 1 for update skip locked)
                              and resolvida_em is null
                          returning leitura, grupo_jid`, [grupoId, participanteId, validadeMs]);
        return r.rows[0] ? { grupoId: r.rows[0].grupo_jid, pendente: r.rows[0].leitura } : null;
      },
      /** 26/11 — colaboração: pendências ABERTAS da conversa (de qualquer participante), só lidas. Quem pode retomar é decidido pelo motor. */
      async pendentesDoGrupo({ grupoId, validadeMs, limite = 5 }) {
        const r = await q(`select mensagem_id, leitura, grupo_jid from mova.mensagem_pendente
                            where grupo_jid = $1 and resolvida_em is null and criada_em >= now() - make_interval(secs => $2::double precision / 1000)
                            order by criada_em desc limit $3`, [grupoId, validadeMs, limite]);
        return r.rows.map((x) => ({ mensagemId: x.mensagem_id, grupoId: x.grupo_jid, pendente: x.leitura }));
      },
      async temPendenteAberta({ mensagemId, grupoId }) {
        return (await q("select 1 from mova.mensagem_pendente where mensagem_id = $1 and grupo_jid = $2 and resolvida_em is null", [mensagemId, grupoId])).rowCount > 0;
      },
      /**
       * 24/11 — a MESMA pendência da memória curta, só LIDA (não resolve): a resposta livre ("comprei brownies e já paguei") é lida
       * pela IA com a pergunta como contexto e só então retomada, atomicamente, por `tomarPendente(mensagemId)`.
       */
      async verPendenteRecente({ grupoId, participanteId, validadeMs }) {
        const r = await q(`select mensagem_id, leitura, grupo_jid from mova.mensagem_pendente
                            where grupo_jid = $1 and resolvida_em is null and criada_em >= now() - make_interval(secs => $3::double precision / 1000)
                              and leitura->'evento'->>'participanteId' = $2
                            order by criada_em desc limit 1`, [grupoId, participanteId, validadeMs]);
        return r.rows[0] ? { mensagemId: r.rows[0].mensagem_id, grupoId: r.rows[0].grupo_jid, pendente: r.rows[0].leitura } : null;
      },
    }),
    /**
     * Agente 2 — CONTINUIDADE por participante e conversa: depois de uma resposta do MOVA, a próxima mensagem da MESMA pessoa na
     * MESMA conversa é escutada sem exigir o nome, até `ate` (relógio do banco). Guarda só a unidade e a consulta (nunca texto).
     */
    conversas: Object.freeze({
      // Compatibilidade de implantação: se a migração 0017 (coluna `contexto`) ainda não existir, grava/lê no formato antigo (sem o
      // período) e tenta de novo a cada minuto — a ordem de implantação deixa de ser um risco para a conversa.
      async registrar({ grupoId, participanteId, unidadeId = null, consulta = null, contexto = null, validadeMs }) {
        // `contexto` (migração 0017) = só o recorte da última consulta (período/filtro), nunca texto nem valores. Nova consulta o substitui.
        if (colunaContexto.ok()) {
          try {
            await q(`insert into mova.conversa_ativa (grupo_jid, participante_jid, ate, unidade_id, consulta, contexto) values ($1,$2, now() + make_interval(secs => $3::double precision / 1000), $4, $5, $6::jsonb)
                 on conflict (grupo_jid, participante_jid) do update set ate = excluded.ate, unidade_id = coalesce(excluded.unidade_id, mova.conversa_ativa.unidade_id),
                   consulta = coalesce(excluded.consulta, mova.conversa_ativa.consulta),
                   contexto = case when excluded.consulta is not null then excluded.contexto else mova.conversa_ativa.contexto end, atualizado_em = now()`,
              [grupoId, participanteId, validadeMs, unidadeId, consulta, contexto ? JSON.stringify(contexto) : null]);
            return;
          } catch (e) { if (!colunaContexto.ausente(e)) throw e; }
        }
        await q(`insert into mova.conversa_ativa (grupo_jid, participante_jid, ate, unidade_id, consulta) values ($1,$2, now() + make_interval(secs => $3::double precision / 1000), $4, $5)
                 on conflict (grupo_jid, participante_jid) do update set ate = excluded.ate, unidade_id = coalesce(excluded.unidade_id, mova.conversa_ativa.unidade_id),
                   consulta = coalesce(excluded.consulta, mova.conversa_ativa.consulta), atualizado_em = now()`, [grupoId, participanteId, validadeMs, unidadeId, consulta]);
      },
      async obter({ grupoId, participanteId }) {
        if (colunaContexto.ok()) {
          try {
            const r = await q("select unidade_id, consulta, contexto from mova.conversa_ativa where grupo_jid = $1 and participante_jid = $2 and ate > now()", [grupoId, participanteId]);
            return r.rows[0] ? { unidadeId: r.rows[0].unidade_id, consulta: r.rows[0].consulta, contexto: r.rows[0].contexto ?? null } : null;
          } catch (e) { if (!colunaContexto.ausente(e)) throw e; }
        }
        const r = await q("select unidade_id, consulta from mova.conversa_ativa where grupo_jid = $1 and participante_jid = $2 and ate > now()", [grupoId, participanteId]);
        return r.rows[0] ? { unidadeId: r.rows[0].unidade_id, consulta: r.rows[0].consulta, contexto: null } : null;
      },
      async encerrar({ grupoId, participanteId }) {
        await q("delete from mova.conversa_ativa where grupo_jid = $1 and participante_jid = $2", [grupoId, participanteId]);
      },
    }),
    /** Agente 2 — Frente C: políticas de AUTONOMIA (cadastradas por administrador na Central; o motor só lê). */
    politicas: Object.freeze({
      async listar(organizacaoId) {
        const r = await q("select * from mova.politica_autonomia where organizacao_id = $1 order by criada_em", [organizacaoId]);
        return r.rows.map((x) => ({ id: x.id, operacao: x.operacao, organizacaoId: x.organizacao_id, unidadeId: x.unidade_id, nivel: x.nivel, limiteCentavos: Number(x.limite_centavos),
          responsavel: x.responsavel, motivo: x.motivo, vigenteDe: dia(x.vigente_de), vigenteAte: x.vigente_ate ? dia(x.vigente_ate) : null, revogadaEm: x.revogada_em ? x.revogada_em.toISOString() : null }));
      },
      async criar(p, { criadaPor }) {
        const r = await q(`insert into mova.politica_autonomia (operacao, organizacao_id, unidade_id, nivel, limite_centavos, responsavel, motivo, vigente_de, vigente_ate, criada_por)
                           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
        [p.operacao, p.organizacaoId, p.unidadeId ?? null, p.nivel, p.limiteCentavos, p.responsavel, p.motivo, p.vigenteDe, p.vigenteAte ?? null, criadaPor]);
        return r.rows[0].id;
      },
      async revogar({ id, organizacaoId, por }) {
        return (await q("update mova.politica_autonomia set revogada_em = now(), revogada_por = $3 where id = $1 and organizacao_id = $2 and revogada_em is null", [id, organizacaoId, por])).rowCount === 1;
      },
    }),
    /** Agente 2 — Frente C: operações executadas (chave única = idempotência; reversão registrada, nunca apagada). */
    operacoes: Object.freeze({
      async reservar(o) {
        const r = await q(`insert into mova.operacao_executada (chave, proposta_id, organizacao_id, unidade_id, operacao, nivel, politica_id, estado, valor_centavos, executada_por)
                           values ($1,$2,$3,$4,$5,$6,$7,'EXECUTANDO',$8,$9) on conflict (chave) do nothing returning *`,
        [o.chave, o.propostaId, o.organizacaoId, o.unidadeId, o.operacao, o.nivel, o.politicaId ?? null, o.valorCentavos, o.executadaPor]);
        if (r.rowCount === 1) return { operacao: linhaOperacao(r.rows[0]), nova: true };
        return { operacao: linhaOperacao((await q("select * from mova.operacao_executada where chave = $1", [o.chave])).rows[0]), nova: false };
      },
      async concluir(id, resultado) { return linhaOperacao((await q("update mova.operacao_executada set estado = 'EXECUTADA', resultado = $2 where id = $1 and estado = 'EXECUTANDO' returning *", [id, JSON.stringify(resultado)])).rows[0]); },
      async falhar(id, motivo) { return linhaOperacao((await q("update mova.operacao_executada set estado = 'FALHOU', motivo = $2 where id = $1 and estado = 'EXECUTANDO' returning *", [id, String(motivo).slice(0, 200)])).rows[0]); },
      async reverter(id, escopo, { por, justificativa, resultado }) {
        return linhaOperacao((await q(`update mova.operacao_executada set estado = 'REVERTIDA', revertida_por = $4, revertida_em = now(), justificativa_reversao = $5,
                                          resultado = resultado || jsonb_build_object('reversao', $6::jsonb)
                                        where id = $1 and organizacao_id = $2 and unidade_id = $3 and estado = 'EXECUTADA' returning *`,
        [id, escopo.organizacaoId, escopo.unidadeId, por, justificativa, JSON.stringify(resultado ?? {})])).rows[0]);
      },
      async obter(id, escopo) { return linhaOperacao((await q("select * from mova.operacao_executada where id = $1 and organizacao_id = $2 and unidade_id = $3", [id, escopo.organizacaoId, escopo.unidadeId])).rows[0]); },
      async listar(escopo, limite = 200) {
        return (await q("select * from mova.operacao_executada where organizacao_id = $1 and unidade_id = $2 order by criada_em desc limit $3", [escopo.organizacaoId, escopo.unidadeId, limite])).rows.map(linhaOperacao);
      },
    }),
    /**
     * Agente 2 — RETRATO DOS MEMBROS do grupo (gravado pelo Gateway/relé; o MOVA só confere). Base da política GRUPO_FINANCEIRO:
     * sem retrato recente, valores nunca saem no grupo.
     */
    // Agente 2 — Frente D: notas recebidas dos entregadores, envios da rotina (chave única) e automações com pausa.
    notasEntregador: Object.freeze({
      async registrar(n) {
        const ins = await q(`insert into mova.nota_entregador (organizacao_id, unidade_id, entregador, semana_inicio, sha256, evento_id, estado) values ($1,$2,$3,$4,$5,$6,'PENDENTE_ANEXO')
                             on conflict (unidade_id, entregador, semana_inicio, sha256) do nothing returning *`, [n.organizacaoId, n.unidadeId, n.entregador, n.semanaInicio, n.sha256, n.eventoId]);
        if (ins.rows[0]) return { nota: linhaNota(ins.rows[0]), nova: true };
        const r = await q("select * from mova.nota_entregador where unidade_id = $1 and entregador = $2 and semana_inicio = $3 and sha256 = $4", [n.unidadeId, n.entregador, n.semanaInicio, n.sha256]);
        return { nota: linhaNota(r.rows[0]), nova: false };
      },
      /** 30/11: a nota ANEXADA foi substituída por outra (histórico preservado; atômico e idempotente: só vale se ainda estiver ANEXADA). */
      async substituir(id, porId) {
        const r = await q("update mova.nota_entregador set estado = 'RECUSADA', motivo = $2, atualizada_em = now() where id = $1 and estado = 'ANEXADA'", [id, `SUBSTITUIDA_POR:${porId}`.slice(0, 120)]);
        return r.rowCount === 1;
      },
      async concluir(id, { estado, motivo = null, documentoId = null, situacaoDocumental = null }) {
        const r = await q(`update mova.nota_entregador set estado = $2, motivo = $3, documento_id = $4, situacao_documental = $5, atualizada_em = now() where id = $1 and estado = 'PENDENTE_ANEXO'`, [id, estado, motivo, documentoId, situacaoDocumental]);
        return r.rowCount === 1;
      },
      /** 01/12: falha TÉCNICA (não é recusa): a nota segue viva, com nova tentativa agendada (`proximaEm`) ou, sem data, aguardando reprocessamento. */
      async marcarFalhaTecnica(id, { tentativas, proximaEm = null, erro = null }) {
        const estado = proximaEm ? "FALHA_TECNICA_TEMPORARIA" : "AGUARDANDO_REPROCESSAMENTO";
        const r = await q("update mova.nota_entregador set estado = $2, tentativas = $3, proxima_tentativa_em = $4, ultimo_erro = $5, motivo = null, atualizada_em = now() where id = $1 and estado in ('PENDENTE_ANEXO','FALHA_TECNICA_TEMPORARIA','AGUARDANDO_REPROCESSAMENTO')", [id, estado, tentativas, proximaEm, erro ? String(erro).slice(0, 120) : null]);
        return r.rowCount === 1;
      },
      /** 01/12: reserva ATÔMICA para uma tentativa (duas instâncias = uma): volta a PENDENTE_ANEXO. `forcar` ignora a data (reprocessamento manual). */
      async reservarReprocessamento(id, { agora, forcar = false }) {
        const r = await q("update mova.nota_entregador set estado = 'PENDENTE_ANEXO', proxima_tentativa_em = null, atualizada_em = now() where id = $1 and estado in ('FALHA_TECNICA_TEMPORARIA','AGUARDANDO_REPROCESSAMENTO') and ($3 or (proxima_tentativa_em is not null and proxima_tentativa_em <= $2))", [id, agora.toISOString(), forcar]);
        return r.rowCount === 1;
      },
      async recuperaveis(escopo) {
        return (await q("select * from mova.nota_entregador where organizacao_id = $1 and unidade_id = $2 and estado in ('FALHA_TECNICA_TEMPORARIA','AGUARDANDO_REPROCESSAMENTO') order by criada_em limit 100", [escopo.organizacaoId, escopo.unidadeId])).rows.map(linhaNota);
      },
      /** 23/11: resultado da leitura e da conferência da nota (sem o arquivo; só os campos conferidos). */
      async registrarLeitura(id, { leitura, conferencia }) {
        await q("update mova.nota_entregador set leitura = $2, conferencia = $3, atualizada_em = now() where id = $1", [id, leitura ? JSON.stringify(leitura) : null, conferencia]);
      },
      /** A MESMA nota fiscal (chave de acesso) já recebida DESTE entregador em outro arquivo/formato (PDF × XML × foto), ainda viva (não recusada)? */
      async porChave({ unidadeId, entregador, chaveAcesso, sha256 }) {
        if (!chaveAcesso) return null;
        const r = await q("select id, semana_inicio::text as semana_inicio, estado from mova.nota_entregador where unidade_id = $1 and entregador = $2 and sha256 <> $3 and estado in ('PENDENTE_ANEXO','ANEXADA','FALHA_TECNICA_TEMPORARIA','AGUARDANDO_REPROCESSAMENTO') and leitura->>'chaveAcesso' = $4 order by criada_em limit 1", [unidadeId, entregador, sha256, chaveAcesso]);
        return r.rows[0] ? { id: r.rows[0].id, semanaInicio: r.rows[0].semana_inicio, estado: r.rows[0].estado } : null;
      },
      async listar(escopo) {
        return (await q("select * from mova.nota_entregador where organizacao_id = $1 and unidade_id = $2 order by criada_em desc limit 200", [escopo.organizacaoId, escopo.unidadeId])).rows.map(linhaNota);
      },
    }),
    // 28/11: IDENTIDADE FISCAL aprendida das notas (migração 0029). Sem a migração, `disponivel()` é falso e o fluxo antigo segue igual.
    identidadesFiscais: Object.freeze({
      async disponivel() { return fiscalNovaDe(pool); },
      async doEntregador({ unidadeId, entregador }) {
        if (!(await fiscalNovaDe(pool))) return null;
        const r = await q(`select v.situacao, v.motivo, v.origem, v.candidatos, i.documento, i.razao_social, i.nome_fantasia, i.municipio from mova.identidade_fiscal_vinculo v
                           left join mova.identidade_fiscal i on i.id = v.identidade_id where v.unidade_id = $1 and v.entregador = $2`, [unidadeId, entregador]);
        const l = r.rows[0];
        return l ? { situacao: l.situacao, motivo: l.motivo, origem: l.origem, documento: l.documento ?? null, candidatos: l.candidatos ?? [], nome: l.razao_social ?? null, nomeFantasia: l.nome_fantasia ?? null, municipio: l.municipio ?? null } : null;
      },
      /** O CPF/CNPJ já é de OUTRO entregador (em qualquer unidade)? Então não é candidato desta pessoa. */
      async documentoUsadoPorOutro({ documento, entregador }) {
        if (!(await fiscalNovaDe(pool))) return false;
        const r = await q(`select 1 from mova.identidade_fiscal_vinculo v join mova.identidade_fiscal i on i.id = v.identidade_id where i.documento = $1 and v.entregador <> $2
                           union all select 1 from mova.identidade_fiscal_evidencia e where e.prestador_documento = $1 and e.forca = 'FORTE' and e.entregador <> $2 limit 1`, [documento, entregador]);
        return r.rowCount > 0;
      },
      /** Consolida (ou confirma) a identidade de UM entregador numa unidade. Conflito com a identidade vigente: só este caso vai a revisão. */
      async consolidar({ organizacaoId, unidadeId, entregador, documento, tipo, nome = null, nomeFantasia = null, municipio = null, origem, motivo = null }) {
        return emTransacao(pool, async (tx) => {
          await tx("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`mova.identidade_fiscal:${unidadeId}:${entregador}`]);
          const atual = (await tx("select v.id, v.situacao, v.motivo, i.documento from mova.identidade_fiscal_vinculo v left join mova.identidade_fiscal i on i.id = v.identidade_id where v.unidade_id = $1 and v.entregador = $2", [unidadeId, entregador])).rows[0];
          if (atual?.situacao === "CONSOLIDADA" && atual.documento !== documento) {
            await tx("update mova.identidade_fiscal_vinculo set identidade_id = null, situacao = 'EM_REVISAO', motivo = 'DOCUMENTO_DIFERENTE_DA_IDENTIDADE', candidatos = $2, atualizada_em = now() where id = $1", [atual.id, [atual.documento, documento]]);
            return { resultado: "EM_REVISAO", motivo: "DOCUMENTO_DIFERENTE_DA_IDENTIDADE" };
          }
          const reavaliavel = origem === "NOTA_RECEBIDA" && ["TOMADOR_NAO_CONFIRMADO", "EVIDENCIA_INSUFICIENTE"].includes(atual?.motivo);
          if (atual?.situacao === "EM_REVISAO" && origem !== "REVISAO_ADMINISTRATIVA" && !reavaliavel) return { resultado: "EM_REVISAO", motivo: "AGUARDA_REVISAO" };
          const i = (await tx(`insert into mova.identidade_fiscal (documento, tipo, razao_social, nome_fantasia, municipio) values ($1,$2,$3,$4,$5)
                               on conflict (documento) do update set razao_social = coalesce(mova.identidade_fiscal.razao_social, excluded.razao_social), nome_fantasia = coalesce(mova.identidade_fiscal.nome_fantasia, excluded.nome_fantasia),
                                 municipio = coalesce(mova.identidade_fiscal.municipio, excluded.municipio), atualizada_em = now() returning id`, [documento, tipo, nome, nomeFantasia, municipio])).rows[0];
          if (atual) {
            await tx("update mova.identidade_fiscal_vinculo set identidade_id = $2, situacao = 'CONSOLIDADA', motivo = $3, origem = $4, candidatos = '{}', atualizada_em = now() where id = $1", [atual.id, i.id, motivo, origem]);
            return { resultado: "CONSOLIDADA", motivo: "CONFIRMADA", nova: false };
          }
          await tx("insert into mova.identidade_fiscal_vinculo (identidade_id, organizacao_id, unidade_id, entregador, situacao, motivo, origem) values ($1,$2,$3,$4,'CONSOLIDADA',$5,$6)", [i.id, organizacaoId, unidadeId, entregador, motivo, origem]);
          return { resultado: "CONSOLIDADA", motivo: "CRIADA", nova: true };
        });
      },
      async marcarRevisao({ organizacaoId, unidadeId, entregador, motivo, candidatos = [], origem }) {
        await q(`insert into mova.identidade_fiscal_vinculo (organizacao_id, unidade_id, entregador, situacao, motivo, origem, candidatos) values ($1,$2,$3,'EM_REVISAO',$4,$5,$6)
                 on conflict (unidade_id, entregador) do update set identidade_id = null, situacao = 'EM_REVISAO', motivo = excluded.motivo, candidatos = excluded.candidatos, atualizada_em = now()`, [organizacaoId, unidadeId, entregador, motivo, origem, candidatos]);
      },
      async registrarEvidencia(e) {
        const r = await q(`insert into mova.identidade_fiscal_evidencia (organizacao_id, unidade_id, entregador, semana_inicio, sha256, documento_id, chave_dedupe, numero, chave_acesso, prestador_documento, tomador_documento, valor_centavos, competencia, fonte, forca, motivos)
                           values ($1,$2,$3,$4,$5,$6,$16,$7,$8,$9,$10,$11,$12,$13,$14,$15) on conflict (unidade_id, chave_dedupe) do nothing`,
          [e.organizacaoId, e.unidadeId, e.entregador, e.semanaInicio ?? null, e.sha256 ?? null, e.documentoId ?? null, e.numero ?? null, e.chaveAcesso ?? null, e.prestadorDocumento ?? null, e.tomadorDocumento ?? null, e.valorCentavos ?? null, e.competencia ?? null, e.fonte, e.forca, JSON.stringify(e.motivos ?? []), e.sha256 ?? `doc:${e.documentoId}`]);
        return r.rowCount === 1;
      },
      /** A MESMA chave de acesso já foi vista em outra nota (qualquer entregador/unidade)? Duplicidade fiscal, não só de arquivo. */
      async chaveJaVista({ chaveAcesso, sha256 }) {
        if (!chaveAcesso || !(await fiscalNovaDe(pool))) return null;
        const r = await q("select unidade_id, entregador from mova.identidade_fiscal_evidencia where chave_acesso = $1 and chave_dedupe <> $2 limit 1", [chaveAcesso, sha256]);
        return r.rows[0] ? { unidadeId: r.rows[0].unidade_id, entregador: r.rows[0].entregador } : null;
      },
      async tomadorDaUnidade(unidadeId) {
        if (!(await fiscalNovaDe(pool))) return null;
        const r = await q("select documento, situacao from mova.identidade_fiscal_tomador where unidade_id = $1", [unidadeId]);
        return r.rows[0]?.documento ? { documento: r.rows[0].documento, situacao: r.rows[0].situacao } : null;
      },
      async definirTomador({ organizacaoId, unidadeId, documento, situacao, notas = 0, entregadores = 0 }) {
        await q(`insert into mova.identidade_fiscal_tomador (unidade_id, organizacao_id, documento, situacao, notas, entregadores) values ($1,$2,$3,$4,$5,$6)
                 on conflict (unidade_id) do update set documento = excluded.documento, situacao = excluded.situacao, notas = excluded.notas, entregadores = excluded.entregadores, atualizada_em = now()`, [unidadeId, organizacaoId, documento, situacao, notas, entregadores]);
      },
      async listar(escopo) {
        if (!(await fiscalNovaDe(pool))) return [];
        const r = await q(`select v.entregador, v.situacao, v.motivo, v.origem, v.atualizada_em, i.documento, i.razao_social from mova.identidade_fiscal_vinculo v left join mova.identidade_fiscal i on i.id = v.identidade_id
                           where v.organizacao_id = $1 and v.unidade_id = $2 order by v.situacao desc, v.atualizada_em desc limit 500`, [escopo.organizacaoId, escopo.unidadeId]);
        return r.rows.map((x) => ({ entregador: x.entregador, situacao: x.situacao, motivo: x.motivo, origem: x.origem, documento: x.documento ?? null, razaoSocial: x.razao_social ?? null, atualizadaEm: x.atualizada_em }));
      },
      /** Contagens da unidade para o painel (sem documentos). */
      async contagens(escopo) {
        if (!(await fiscalNovaDe(pool))) return { disponivel: false };
        const v = (await q("select situacao, count(*)::int n from mova.identidade_fiscal_vinculo where organizacao_id = $1 and unidade_id = $2 group by 1", [escopo.organizacaoId, escopo.unidadeId])).rows;
        const e = (await q("select forca, count(*)::int n from mova.identidade_fiscal_evidencia where organizacao_id = $1 and unidade_id = $2 group by 1", [escopo.organizacaoId, escopo.unidadeId])).rows;
        const l = (await q("select coalesce(sum(chamadas_ia),0)::int ia, coalesce(sum(tokens_entrada),0)::int te, coalesce(sum(tokens_saida),0)::int ts, count(*)::int lidas from mova.nota_leitura_fiscal")).rows[0];
        return { disponivel: true, consolidadas: v.find((x) => x.situacao === "CONSOLIDADA")?.n ?? 0, emRevisao: v.find((x) => x.situacao === "EM_REVISAO")?.n ?? 0,
          evidenciasFortes: e.find((x) => x.forca === "FORTE")?.n ?? 0, evidenciasFracas: e.find((x) => x.forca === "FRACA")?.n ?? 0, leituras: { arquivosLidos: l.lidas, chamadasIa: l.ia, tokensEntrada: l.te, tokensSaida: l.ts } };
      },
    }),
    leiturasFiscais: Object.freeze({
      async obter(sha256) {
        if (!(await fiscalNovaDe(pool))) return null;
        const r = await q("select fonte, dados from mova.nota_leitura_fiscal where sha256 = $1", [sha256]);
        return r.rows[0] ? { fonte: r.rows[0].fonte, dados: r.rows[0].dados } : null;
      },
      async gravar({ sha256, fonte, dados, chamadasIa = 0, tokensEntrada = 0, tokensSaida = 0 }) {
        if (!(await fiscalNovaDe(pool))) return false;
        return (await q("insert into mova.nota_leitura_fiscal (sha256, fonte, dados, chamadas_ia, tokens_entrada, tokens_saida) values ($1,$2,$3,$4,$5,$6) on conflict (sha256) do nothing", [sha256, fonte, JSON.stringify(dados), chamadasIa, tokensEntrada, tokensSaida])).rowCount === 1;
      },
    }),
    // 23/11: cadastro pelo gestor (a chave já foi conferida no Financeiro pela rota). FONTE ÚNICA dos contatos (Financeiro e MOVA).
    // Nada é apagado: alterar/desativar ENCERRA a linha vigente (quem, quando, por quê) e, se for o caso, abre outra (histórico).
    entregadores: Object.freeze({
      async cadastrar(e) {
        try {
          const r = await q(`insert into mova.entregador_autorizado (organizacao_id, unidade_id, chave, telefone_e164, privado, ids, nome, cadastrado_por, observacoes) values ($1,$2,$3,$4,$5,'{}',$6,$7,$8) returning id`,
            [e.organizacaoId, e.unidadeId, e.chave, e.telefoneE164, e.privado, e.nome ?? null, e.cadastradoPor ?? null, e.observacoes ?? null]);
          return { id: r.rows[0].id };
        } catch (erro) { if (erro?.code === "23505") return { conflito: true }; throw erro; }
      },
      async revogar({ organizacaoId, unidadeId, chave, por = null, motivo = "DESATIVADO" }) {
        return (await q("update mova.entregador_autorizado set ativo = false, revogado_em = now(), revogado_por = $4, motivo_revogacao = $5 where organizacao_id = $1 and unidade_id = $2 and chave = $3 and ativo",
          [organizacaoId, unidadeId, chave, por, motivo])).rowCount;
      },
      /** Troca número/nome/observação: encerra a linha vigente e abre a nova NA MESMA transação (conflito ⇒ nada muda). */
      async alterar({ organizacaoId, unidadeId, chave, por, mudancas }) {
        try {
          return await emTransacao(pool, async (tx) => {
            await tx("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`mova.entregador:${unidadeId}:${chave}`]);
            const [v] = (await tx("select * from mova.entregador_autorizado where organizacao_id = $1 and unidade_id = $2 and chave = $3 and ativo", [organizacaoId, unidadeId, chave])).rows;
            if (!v) return { naoEncontrado: true };
            const nova = { telefoneE164: mudancas.telefoneE164 ?? v.telefone_e164, privado: mudancas.privado ?? v.privado, nome: mudancas.nome !== undefined ? mudancas.nome : v.nome, observacoes: mudancas.observacoes !== undefined ? mudancas.observacoes : v.observacoes };
            if (nova.telefoneE164 === v.telefone_e164 && nova.nome === v.nome && nova.observacoes === v.observacoes) return { semMudanca: true };
            const motivo = nova.telefoneE164 !== v.telefone_e164 ? "TROCA_DE_NUMERO" : "EDICAO";
            await tx("update mova.entregador_autorizado set ativo = false, revogado_em = now(), revogado_por = $2, motivo_revogacao = $3 where id = $1", [v.id, por, motivo]);
            const r = await tx(`insert into mova.entregador_autorizado (organizacao_id, unidade_id, chave, telefone_e164, privado, ids, nome, cadastrado_por, observacoes) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
              [organizacaoId, unidadeId, chave, nova.telefoneE164, nova.privado, motivo === "TROCA_DE_NUMERO" ? [] : v.ids, nova.nome, por, nova.observacoes]);
            return { id: r.rows[0].id, motivo, anterior: `…${v.telefone_e164.slice(-4)}`, atual: `…${nova.telefoneE164.slice(-4)}` };
          });
        } catch (erro) { if (erro?.code === "23505") return { conflito: true }; throw erro; }
      },
      /** Reativa o ÚLTIMO cadastro encerrado do entregador (mesmo número, nome e observação), numa linha nova. */
      async reativar({ organizacaoId, unidadeId, chave, por }) {
        try {
          return await emTransacao(pool, async (tx) => {
            await tx("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`mova.entregador:${unidadeId}:${chave}`]);
            if ((await tx("select 1 from mova.entregador_autorizado where unidade_id = $1 and chave = $2 and ativo", [unidadeId, chave])).rowCount) return { conflito: true };
            const [u] = (await tx("select * from mova.entregador_autorizado where organizacao_id = $1 and unidade_id = $2 and chave = $3 order by criado_em desc limit 1", [organizacaoId, unidadeId, chave])).rows;
            if (!u) return { naoEncontrado: true };
            const r = await tx(`insert into mova.entregador_autorizado (organizacao_id, unidade_id, chave, telefone_e164, privado, ids, nome, cadastrado_por, observacoes) values ($1,$2,$3,$4,$5,'{}',$6,$7,$8) returning id`,
              [organizacaoId, unidadeId, chave, u.telefone_e164, u.privado, u.nome, por, u.observacoes]);
            return { id: r.rows[0].id, telefone: `…${u.telefone_e164.slice(-4)}` };
          });
        } catch (erro) { if (erro?.code === "23505") return { conflito: true }; throw erro; }
      },
      async listar(escopo) {
        return (await q("select * from mova.entregador_autorizado where organizacao_id = $1 and unidade_id = $2 order by criado_em desc limit 500", [escopo.organizacaoId, escopo.unidadeId])).rows.map(linhaCadastro);
      },
    }),
    /**
     * 27/11 - NOTIFICACOES DE PAGAMENTO (caixa de saida persistente). Um evento por fato + destinatario (chave unica); cada
     * liquidacao/fato entra em UM evento so (itens com chave primaria). Registrar = evento + itens na MESMA transacao: se um item
     * ja pertence a outro evento (outra instancia, leitura repetida), nada e gravado e o resultado e "duplicado".
     */
    pagamentos: Object.freeze({
      /** Marco da unidade: fixado na 1a passada (nada anterior vira mensagem). */
      async marco({ organizacaoId, unidadeId, em = null }) {
        const ins = await q("insert into mova.pagamento_marco (unidade_id, organizacao_id, marco_em) values ($1,$2,coalesce($3::timestamptz, now())) on conflict (unidade_id) do nothing returning marco_em", [unidadeId, organizacaoId, em]);
        if (ins.rows[0]) return { marcoEm: ins.rows[0].marco_em.toISOString(), novo: true };
        return { marcoEm: (await q("select marco_em from mova.pagamento_marco where unidade_id = $1 and organizacao_id = $2", [unidadeId, organizacaoId])).rows[0].marco_em.toISOString(), novo: false };
      },
      /** Desligada/pausada: o marco acompanha o tempo (religar nao dispara o que foi pago nesse intervalo). */
      async avancarMarco(unidadeId, em = null) { await q("update mova.pagamento_marco set marco_em = coalesce($2::timestamptz, now()) where unidade_id = $1", [unidadeId, em]); },
      async itensRegistrados(unidadeId, liquidacaoIds) {
        if (!liquidacaoIds.length) return new Set();
        return new Set((await q("select liquidacao_id, fato from mova.notificacao_pagamento_item where unidade_id = $1 and liquidacao_id = any($2::uuid[])", [unidadeId, liquidacaoIds])).rows.map((r) => `${r.liquidacao_id}|${r.fato}`));
      },
      async registrar({ chave, organizacaoId, unidadeId, entregador, destino, tipo, estado = "PENDENTE", eventoPaiId = null, dados, itens = [] }) {
        const r = await emTransacao(pool, async (tx) => {
          const ins = await tx(`insert into mova.notificacao_pagamento (chave, organizacao_id, unidade_id, entregador, destino, tipo, estado, evento_pai_id, dados)
                                values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) on conflict (chave) do nothing returning *`, [chave, organizacaoId, unidadeId, entregador, destino, tipo, estado, eventoPaiId, JSON.stringify(dados)]);
          if (!ins.rows[0]) return null;
          for (const i of itens) {
            const it = await tx("insert into mova.notificacao_pagamento_item (liquidacao_id, fato, unidade_id, evento_id) values ($1,$2,$3,$4) on conflict do nothing returning 1", [i.liquidacaoId, i.fato, unidadeId, ins.rows[0].id]);
            if (!it.rows[0]) throw Object.assign(new Error("ITEM_JA_REGISTRADO"), { desfazer: true });
          }
          return ins.rows[0];
        }).catch((e) => { if (e?.desfazer) return null; throw e; });
        if (r) return { evento: linhaNotificacao(r), novo: true };
        const existente = (await q("select * from mova.notificacao_pagamento where chave = $1 and unidade_id = $2", [chave, unidadeId])).rows[0];
        return { evento: linhaNotificacao(existente ?? null), novo: false };
      },
      async obter(id, escopo) { return linhaNotificacao((await q("select * from mova.notificacao_pagamento where id = $1 and organizacao_id = $2 and unidade_id = $3", [id, escopo.organizacaoId, escopo.unidadeId])).rows[0]); },
      async listar(escopo, { limite = 200, entregador = null } = {}) {
        return (await q("select * from mova.notificacao_pagamento where organizacao_id = $1 and unidade_id = $2 and ($4::text is null or entregador = $4) order by criado_em desc, id limit $3", [escopo.organizacaoId, escopo.unidadeId, Math.min(limite, 500), entregador])).rows.map(linhaNotificacao);
      },
      async emAndamento(unidadeId) {
        return (await q("select * from mova.notificacao_pagamento where unidade_id = $1 and estado in ('PENDENTE','AGUARDANDO_ENTREGADOR','ENFILEIRADO') order by criado_em, id limit 500", [unidadeId])).rows.map(linhaNotificacao);
      },
      /** Transicao CONDICIONAL: so se o estado atual estiver em `de` (duas instancias nunca enfileiram a mesma notificacao). */
      async atualizar(id, { de, estado, respostaId, ultimoErro, enviadoEm, tentativasEnvio, reenvios }) {
        const r = await q(`update mova.notificacao_pagamento set estado = coalesce($3, estado), resposta_id = coalesce($4::uuid, resposta_id), ultimo_erro = $5,
                             enviado_em = case when $3::text is not null and $3::text <> 'ENVIADO' then null else coalesce($6::timestamptz, enviado_em) end, tentativas_envio = coalesce($7, tentativas_envio), reenvios = coalesce($8, reenvios), atualizado_em = now()
                           where id = $1 and estado = any($2::text[]) returning *`, [id, de, estado ?? null, respostaId ?? null, ultimoErro ?? null, enviadoEm ?? null, tentativasEnvio ?? null, reenvios ?? null]);
        return linhaNotificacao(r.rows[0] ?? null);
      },
      async filhos(paiId) { return (await q("select * from mova.notificacao_pagamento where evento_pai_id = $1 order by criado_em", [paiId])).rows.map(linhaNotificacao); },
      /** 28/11: notificações de pagamento que comunicaram a BAIXA desta liquidação (para o estorno saber o que o entregador recebeu). */
      async daLiquidacao(unidadeId, liquidacaoId) {
        return (await q(`select n.* from mova.notificacao_pagamento n join mova.notificacao_pagamento_item i on i.evento_id = n.id
                         where i.unidade_id = $1 and i.liquidacao_id = $2::uuid and i.fato = 'BAIXA' order by n.criado_em`, [unidadeId, liquidacaoId])).rows.map(linhaNotificacao);
      },
    }),
    /** 27/11 - metricas de atendimento (contagens; sem texto de conversa nem dado financeiro). */
    /**
     * 01/12 — INDICADORES DE QUALIDADE (somente leitura; só contagens). Por unidade (decisões, propostas, métricas, notificações, saída dos
     * grupos da unidade); `geral` (permissão de configurar, decidida na rota) soma a empresa toda e inclui fila/aprovações/sem-entrega.
     */
    indicadores: Object.freeze({
      /** Política de resposta GRAVADA dos grupos ativos (para conferir contra a configuração viva em memória, que só muda com reinício). */
      async politicasGravadas() {
        return (await q("select grupo_jid, politica_resposta from mova.grupo_autorizado where ativo and tipo = 'GRUPO'")).rows.map((r) => ({ grupoId: r.grupo_jid, politica: r.politica_resposta }));
      },
      async coletar({ unidadeId = null, desde, ate, geral = false }) {
        const nova = await filaNova();
        const u = geral ? null : unidadeId;
        const [ev, dec, prop, agu, met, resp, not, apr, fila, sem] = await Promise.all([
          q(`select count(*)::int as recebidos,
                    count(*) filter (where exists (select 1 from mova.decisao d where d.evento_id = e.evento_id and ($3::uuid is null or d.unidade_id = $3)))::int as com_decisao
               from mova.evento e where e.recebido_em >= $1::timestamptz and e.recebido_em < $2::timestamptz
                and ($3::uuid is null or exists (select 1 from mova.decisao d where d.evento_id = e.evento_id and d.unidade_id = $3))`, [desde, ate, u]),
          q(`select decisao, motivo, count(*)::int as n from mova.decisao where em >= $1::timestamptz and em < $2::timestamptz and ($3::uuid is null or unidade_id = $3) group by 1, 2`, [desde, ate, u]),
          q(`select estado, count(*)::int as n from mova.proposta where criada_em >= $1::timestamptz and criada_em < $2::timestamptz and ($3::uuid is null or unidade_id = $3) group by 1`, [desde, ate, u]),
          q(`select count(*)::int as total, count(*) filter (where criada_em < now() - interval '7 days')::int as antigas from mova.proposta where estado = 'AGUARDANDO_REVISAO' and ($1::uuid is null or unidade_id = $1)`, [u]),
          u ? q(`select via, intencao, sum(respostas)::int as n from mova.atendimento_metrica where unidade_id = $1 and dia >= ($2::timestamptz)::date and dia < ($3::timestamptz)::date group by 1, 2`, [u, desde, ate])
            : q(`select via, intencao, sum(respostas)::int as n from mova.atendimento_metrica where dia >= ($1::timestamptz)::date and dia < ($2::timestamptz)::date group by 1, 2`, [desde, ate]),
          q(`select ${nova ? "categoria" : "'RESPOSTA'::text as categoria"}, estado, count(*)::int as n from mova.resposta r
              where criada_em >= $1::timestamptz and criada_em < $2::timestamptz
                and ($3::uuid is null or ${nova ? "r.unidade_id = $3 or " : ""}r.grupo_jid in (select grupo_jid from mova.grupo_unidade where unidade_id = $3)) group by 1, 2`, [desde, ate, u]),
          q(`select estado, count(*)::int as n from mova.notificacao_pagamento where criado_em >= $1::timestamptz and criado_em < $2::timestamptz and ($3::uuid is null or unidade_id = $3) group by 1`, [desde, ate, u]),
          geral ? q(`select acao, count(*)::int as n from mova.aprovacao where em >= $1::timestamptz and em < $2::timestamptz group by 1`, [desde, ate]) : { rows: [] },
          geral ? q(`select count(*) filter (where estado = 'FALHOU')::int as falhou from mova.fila where atualizado_em >= $1::timestamptz and atualizado_em < $2::timestamptz`, [desde, ate]) : { rows: [{ falhou: 0 }] },
          geral ? q(`select count(*)::int as n from mova.auditoria where acao = 'RESPOSTA_REENVIADA' and em >= $1::timestamptz and em < $2::timestamptz`, [desde, ate]) : { rows: [{ n: null }] },
        ]);
        return {
          eventos: { recebidos: ev.rows[0].recebidos, comDecisao: ev.rows[0].com_decisao },
          decisoes: dec.rows, propostas: prop.rows, aguardando: { total: agu.rows[0].total, antigas: agu.rows[0].antigas },
          metricas: met.rows, respostas: resp.rows, notificacoes: not.rows, aprovacoes: apr.rows, filaTecnica: { falhou: fila.rows[0].falhou }, reenviosSemEntrega: sem.rows[0].n,
        };
      },
    }),
    metricas: Object.freeze({
      async registrar({ dia: d, unidadeId, via, intencao, chamadasIa = 0, tokensEntrada = 0, tokensSaida = 0 }) {
        await q(`insert into mova.atendimento_metrica (dia, unidade_id, via, intencao, respostas, chamadas_ia, tokens_entrada, tokens_saida) values ($1,$2,$3,$4,1,$5,$6,$7)
                 on conflict (dia, unidade_id, via, intencao) do update set respostas = mova.atendimento_metrica.respostas + 1, chamadas_ia = mova.atendimento_metrica.chamadas_ia + excluded.chamadas_ia,
                   tokens_entrada = mova.atendimento_metrica.tokens_entrada + excluded.tokens_entrada, tokens_saida = mova.atendimento_metrica.tokens_saida + excluded.tokens_saida, atualizado_em = now()`,
          [d, unidadeId, via, intencao, chamadasIa, tokensEntrada, tokensSaida]);
      },
      async resumo({ unidadeId, desde }) {
        return (await q("select via, intencao, sum(respostas)::int as respostas, sum(chamadas_ia)::int as chamadas_ia, sum(tokens_entrada)::bigint as tokens_entrada, sum(tokens_saida)::bigint as tokens_saida from mova.atendimento_metrica where unidade_id = $1 and dia >= $2::date group by via, intencao order by via, intencao", [unidadeId, desde]))
          .rows.map((r) => ({ via: r.via, intencao: r.intencao, respostas: r.respostas, chamadasIa: r.chamadas_ia, tokensEntrada: Number(r.tokens_entrada), tokensSaida: Number(r.tokens_saida) }));
      },
    }),
    enviosEntregador: Object.freeze({
      async registrar(e) {
        const r = await q(`insert into mova.entregador_envio (chave, organizacao_id, unidade_id, entregador, tipo, semana_inicio) values ($1,$2,$3,$4,$5,$6) on conflict (chave) do nothing`, [e.chave, e.organizacaoId, e.unidadeId, e.entregador, e.tipo, e.semanaInicio]);
        return r.rowCount === 1;
      },
      async listar(escopo) {
        return (await q(`select * from mova.entregador_envio where organizacao_id = $1 and unidade_id = $2 order by criado_em desc limit 200`, [escopo.organizacaoId, escopo.unidadeId]))
          .rows.map((r) => ({ chave: r.chave, entregador: r.entregador, tipo: r.tipo, semanaInicio: dia(r.semana_inicio), criadoEm: r.criado_em.toISOString(), respostaId: r.resposta_id ?? null }));
      },
      /** 23/11 (0016): liga o envio à mensagem privada que ele gerou (uma vez só). Sem a 0016 ⇒ false, sem erro. */
      async vincularResposta(chave, respostaId) {
        try { return (await q("update mova.entregador_envio set resposta_id = $2 where chave = $1 and resposta_id is null", [chave, respostaId])).rowCount === 1; }
        catch (e) { if (e?.code === "42703") return false; throw e; }
      },
    }),
    automacoes: Object.freeze({
      async obter(nome, unidadeId) { return linhaAutomacao((await q("select * from mova.automacao where nome = $1 and unidade_id = $2", [nome, unidadeId])).rows[0]); },
      async listar(escopo) { return (await q("select * from mova.automacao where organizacao_id = $1 and unidade_id = $2 order by nome", [escopo.organizacaoId, escopo.unidadeId])).rows.map(linhaAutomacao); },
      async definir({ nome, organizacaoId, unidadeId, ativa, horario = "09:00" }) {
        return linhaAutomacao((await q(`insert into mova.automacao (nome, organizacao_id, unidade_id, ativa, horario) values ($1,$2,$3,$4,$5)
          on conflict (nome, unidade_id) do update set ativa = excluded.ativa, horario = excluded.horario, atualizada_em = now() where mova.automacao.organizacao_id = excluded.organizacao_id returning *`, [nome, organizacaoId, unidadeId, ativa, horario])).rows[0]);
      },
      async pausar({ nome, unidadeId, por, motivo = null }) {
        return linhaAutomacao((await q("update mova.automacao set pausada_em = now(), pausada_por = $3, motivo = $4, atualizada_em = now() where nome = $1 and unidade_id = $2 returning *", [nome, unidadeId, por, motivo])).rows[0]);
      },
      async retomar({ nome, unidadeId }) {
        return linhaAutomacao((await q("update mova.automacao set pausada_em = null, pausada_por = null, motivo = null, atualizada_em = now() where nome = $1 and unidade_id = $2 returning *", [nome, unidadeId])).rows[0]);
      },
      async marcarExecucao(nome, unidadeId, em) { await q("update mova.automacao set ultima_execucao = $3 where nome = $1 and unidade_id = $2", [nome, unidadeId, em]); },
    }),
    // Agente 2 — cadastro VIGENTE no banco (não só na configuração carregada no início): revogar um participante passa a valer
    // para documentos sem reiniciar o backend. Grupo: o próprio grupo ativo. Conversa privada derivada: os grupos ativos da pessoa.
    autorizacoes: Object.freeze({
      async vigentes({ grupoId, participanteId, telefoneE164 = null }) {
        if (!participanteId) return [];
        const r = await q(`select p.perfil, p.unidades from mova.participante_autorizado p join mova.grupo_autorizado g using (grupo_jid)
           where p.ativo and g.ativo and g.tipo = 'GRUPO'
             and (case when $1 like '%@g.us' then p.grupo_jid = $1 else true end)
             and ($2 = any(p.ids) or p.privado = $2 or ($3::text is not null and $3 = any(p.telefones)))`, [grupoId, participanteId, telefoneE164]);
        return r.rows.map((x) => ({ perfil: x.perfil, unidades: x.unidades }));
      },
    }),
    // 30/11: autorização individual de conferência + liberação (migração 0030; sem a migração, nada disso é usado)
    autorizacoesLiberacao: Object.freeze({
      async criar(n) {
        const r = await q(`insert into mova.autorizacao_liberacao (organizacao_id, unidade_id, entregador, semana_inicio, notas_sha256, valor_maximo_centavos, autorizada_por, justificativa, valida_ate)
                           values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict do nothing returning *`, [n.organizacaoId, n.unidadeId, n.entregador, n.semanaInicio, n.notasSha256, n.valorMaximoCentavos, n.autorizadaPor, n.justificativa, n.validaAte]);
        return linhaAutorizacao(r.rows[0]);
      },
      async obter(id) { return linhaAutorizacao((await q("select * from mova.autorizacao_liberacao where id = $1", [id])).rows[0]); },
      async listar(escopo) { return (await q("select * from mova.autorizacao_liberacao where organizacao_id = $1 and unidade_id = $2 order by criada_em desc limit 100", [escopo.organizacaoId, escopo.unidadeId])).rows.map(linhaAutorizacao); },
      async revogar(id, por) { return (await q("update mova.autorizacao_liberacao set revogada_em = now(), revogada_por = $2 where id = $1 and revogada_em is null and estado <> 'CONSUMIDA'", [id, por])).rowCount === 1; },
      async reservar(id) { return (await q("update mova.autorizacao_liberacao set estado = 'EXECUTANDO', reservada_em = now() where id = $1 and estado = 'VIGENTE' and revogada_em is null", [id])).rowCount === 1; },
      async registrarFase(id, fase) { return (await q("update mova.autorizacao_liberacao set resultado = coalesce(resultado, '{}'::jsonb) || jsonb_build_object('fase', $2::text) where id = $1 and estado = 'EXECUTANDO'", [id, fase])).rowCount === 1; },
      async recuperarPresas(antesDe) { return (await q("update mova.autorizacao_liberacao set estado = 'VIGENTE' where estado = 'EXECUTANDO' and reservada_em < $1 returning id", [antesDe])).rows.map((r) => r.id); },
      async devolver(id) { await q("update mova.autorizacao_liberacao set estado = 'VIGENTE' where id = $1 and estado = 'EXECUTANDO'", [id]); },
      async concluir(id, resultado) { return (await q("update mova.autorizacao_liberacao set estado = 'CONSUMIDA', resultado = $2, consumida_em = now() where id = $1 and estado = 'EXECUTANDO'", [id, JSON.stringify(resultado)])).rowCount === 1; },
    }),
    membros: Object.freeze({
      async registrar({ grupoId, membros, verificadoEm = null, fonte = "GATEWAY" }) {
        await q(`insert into mova.grupo_membros (grupo_jid, membros, verificado_em, fonte) values ($1, $2, coalesce($3::timestamptz, now()), $4)
                 on conflict (grupo_jid) do update set membros = excluded.membros, verificado_em = excluded.verificado_em, fonte = excluded.fonte`, [grupoId, membros, verificadoEm, fonte]);
      },
      async obter(grupoId) {
        const r = await q("select membros, verificado_em from mova.grupo_membros where grupo_jid = $1", [grupoId]);
        return r.rows[0] ? { membros: r.rows[0].membros, verificadoEm: r.rows[0].verificado_em } : null;
      },
    }),
    /**
     * 26/11 (0025) — AVISO DIÁRIO de contas a pagar: uma linha por grupo + data + janela. A reserva e a mensagem na fila de saída
     * entram na MESMA transação: ou as duas, ou nenhuma (reinício/duas instâncias nunca duplicam, e nada fica "reservado sem envio").
     */
    avisos: Object.freeze({
      async obter({ grupoId, data, janela }) {
        const r = await q("select situacao, resumo, resposta_id, tentativas from mova.aviso_diario where grupo_jid = $1 and data = $2::date and janela = $3", [grupoId, data, janela]);
        return r.rows[0] ? { situacao: r.rows[0].situacao, resumo: r.rows[0].resumo, respostaId: r.rows[0].resposta_id, tentativas: r.rows[0].tentativas } : null;
      },
      /** 01/12: a mensagem do aviso é gravada com VALIDADE (um aviso velho nunca sai depois de uma queda); sem a 0028, sem validade (como antes). */
      async registrarEEnfileirar({ grupoId, data, janela, resumo, texto, validaAte = null }) {
        const nova = await filaNova();
        return emTransacao(pool, async (tq) => {
          const ins = await tq(`insert into mova.aviso_diario (grupo_jid, data, janela, situacao, resumo) values ($1, $2::date, $3, 'RESERVADO', $4)
                                on conflict (grupo_jid, data, janela) do nothing returning id`, [grupoId, data, janela, JSON.stringify(resumo ?? {})]);
          if (!ins.rows[0]) return { repetido: true, respostaId: null };
          const respostaId = nova
            ? (await tq("insert into mova.resposta (grupo_jid, resposta_a, evento_id, texto, valida_ate) values ($1, null, null, $2, $3) returning id", [grupoId, texto, validaAte])).rows[0].id
            : (await tq("insert into mova.resposta (grupo_jid, resposta_a, evento_id, texto) values ($1, null, null, $2) returning id", [grupoId, texto])).rows[0].id;
          await tq("update mova.aviso_diario set situacao = 'ENVIADO', resposta_id = $2, atualizado_em = now() where id = $1", [ins.rows[0].id, respostaId]);
          return { repetido: false, respostaId };
        });
      },
      /**
       * 01/12: aviso do dia cuja mensagem NÃO chegou a sair (expirada pela validade, falhada ou suprimida) volta a FALHOU: o próximo passo o
       * REFAZ com consulta NOVA (nunca reenvia o texto/valores antigos). Devolve as janelas reabertas.
       */
      async invalidarNaoEntregues({ grupoId, data, agora = new Date() }) {
        const nova = await filaNova();
        const r = await q(`update mova.aviso_diario a set situacao = 'FALHOU', resposta_id = null, atualizado_em = now()
                             from mova.resposta r
                            where a.resposta_id = r.id and a.grupo_jid = $1 and a.data = $2::date and a.situacao = 'ENVIADO'
                              and (r.estado in ('EXPIRADA','FALHOU','SUPRIMIDA')${nova ? " or (r.estado = 'PENDENTE' and r.valida_ate is not null and r.valida_ate <= $3::timestamptz)" : ""})
                          returning a.janela`, nova ? [grupoId, data, agora.toISOString()] : [grupoId, data]);
        return r.rows.map((x) => x.janela);
      },
      /** 01/12: refaz o aviso FALHOU (compare-and-swap: só uma instância refaz; no máximo 3 refações por janela). */
      async refazerEEnfileirar({ grupoId, data, janela, resumo, texto, validaAte = null }) {
        const nova = await filaNova();
        return emTransacao(pool, async (tq) => {
          const cas = await tq(`update mova.aviso_diario set situacao = 'RESERVADO', resumo = $4, tentativas = tentativas + 1, atualizado_em = now()
                                 where grupo_jid = $1 and data = $2::date and janela = $3 and situacao = 'FALHOU' and tentativas < 3 returning id`, [grupoId, data, janela, JSON.stringify(resumo ?? {})]);
          if (!cas.rows[0]) return { repetido: true, respostaId: null };
          const respostaId = nova
            ? (await tq("insert into mova.resposta (grupo_jid, resposta_a, evento_id, texto, valida_ate) values ($1, null, null, $2, $3) returning id", [grupoId, texto, validaAte])).rows[0].id
            : (await tq("insert into mova.resposta (grupo_jid, resposta_a, evento_id, texto) values ($1, null, null, $2) returning id", [grupoId, texto])).rows[0].id;
          await tq("update mova.aviso_diario set situacao = 'ENVIADO', resposta_id = $2, atualizado_em = now() where id = $1", [cas.rows[0].id, respostaId]);
          return { repetido: false, respostaId };
        });
      },
      async registrarSemMensagem({ grupoId, data, janela, resumo }) {
        const r = await q(`insert into mova.aviso_diario (grupo_jid, data, janela, situacao, resumo) values ($1, $2::date, $3, 'SEM_MENSAGEM', $4)
                           on conflict (grupo_jid, data, janela) do nothing returning id`, [grupoId, data, janela, JSON.stringify(resumo ?? {})]);
        return { repetido: !r.rows[0], respostaId: null };
      },
    }),
    saida: Object.freeze({
      /**
       * 28/11 — resposta ENVIADA que não chegou a nenhum aparelho (aviso do Gateway): UMA cópia volta à fila com o mesmo destino,
       * evento e citação (quem responder citando a cópia continua a mesma conversa). Nunca reenvia uma cópia, nunca duas vezes a
       * mesma mensagem, nunca mensagem com mais de 1 hora. Auditado (só ids).
       * Com a fila priorizada (0028), a cópia herda categoria, prioridade, validade e escopo da original.
       */
      async reenviarSemEntrega(providerMessageId) {
        if (typeof providerMessageId !== "string" || !/^[A-Za-z0-9]{6,64}$/.test(providerMessageId)) return { situacao: "IGNORADO", motivo: "ID_INVALIDO" };
        const nova0028 = await filaNova();
        return emTransacao(pool, async (tx) => {
          const o = (await tx(`select id, grupo_jid, resposta_a, evento_id, texto from mova.resposta
                               where provider_message_id = $1 and estado = 'ENVIADA' and enviada_em > now() - interval '1 hour' for update`, [providerMessageId])).rows[0];
          if (!o) return { situacao: "IGNORADO", motivo: "MENSAGEM_NAO_ENCONTRADA" };
          if (String(o.texto).startsWith(PREFIXO_REENVIO)) return { situacao: "IGNORADO", motivo: "JA_E_REENVIO" };
          const ja = await tx("select 1 from mova.auditoria where acao = 'RESPOSTA_REENVIADA' and dados->>'original' = $1 limit 1", [o.id]);
          if (ja.rowCount) return { situacao: "IGNORADO", motivo: "JA_REENVIADA" };
          const textoNovo = `${PREFIXO_REENVIO}\n${o.texto}`;
          const nova = nova0028
            ? (await tx(`insert into mova.resposta (grupo_jid, resposta_a, evento_id, texto, categoria, prioridade, valida_ate, organizacao_id, unidade_id)
                         select grupo_jid, resposta_a, evento_id, $2, categoria, prioridade, valida_ate, organizacao_id, unidade_id from mova.resposta where id = $1 returning id`, [o.id, textoNovo])).rows[0].id
            : (await tx("insert into mova.resposta (grupo_jid, resposta_a, evento_id, texto) values ($1,$2,$3,$4) returning id",
                [o.grupo_jid, o.resposta_a, o.evento_id, textoNovo])).rows[0].id;
          await tx(`insert into mova.auditoria (acao, ator_tipo, ator_ref, alvo, dados) values ('RESPOSTA_REENVIADA', 'SISTEMA', 'gateway', 'resposta', $1)`,
            [JSON.stringify({ motivo: "SEM_ENTREGA_NOS_APARELHOS", original: o.id, nova, providerOriginal: providerMessageId })]);
          return { situacao: "REENFILEIRADA", respostaId: nova };
        });
      },
      /** 28/11: categoria, prioridade, validade e escopo (empresa/unidade) acompanham a mensagem; sem eles valem os padrões da política. */
      async enfileirar({ grupoId, respostaA, texto, eventoId = null, categoria = null, prioridade = null, validaAte = null, organizacaoId = null, unidadeId = null }) {
        if (!(await filaNova())) return (await q("insert into mova.resposta (grupo_jid, resposta_a, evento_id, texto) values ($1,$2,$3,$4) returning id", [grupoId, respostaA, eventoId, texto])).rows[0]?.id ?? null;
        const c = classificarPadrao({ eventoId, respostaA, categoria, prioridade });
        return (await q("insert into mova.resposta (grupo_jid, resposta_a, evento_id, texto, categoria, prioridade, valida_ate, organizacao_id, unidade_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id",
          [grupoId, respostaA, eventoId, texto, c.categoria, c.prioridade, validaAte, organizacaoId, unidadeId])).rows[0]?.id ?? null;
      },
      /** 23/11 (0016): situação de entrega de mensagens (id → { estado, erro }) e a mensagem para um destino numa janela de tempo. */
      async situacoes(ids) {
        if (!ids.length) return new Map();
        return new Map((await q("select id, estado, ultimo_erro from mova.resposta where id = any($1::uuid[])", [ids])).rows.map((r) => [r.id, { estado: r.estado, erro: r.ultimo_erro }]));
      },
      async paraDestinoEntre(grupoId, de, ate) {
        return (await q("select id from mova.resposta where grupo_jid = $1 and criada_em between $2::timestamptz and $3::timestamptz order by seq", [grupoId, de, ate])).rows.map((r) => r.id);
      },
      async listar() {
        return (await q("select grupo_jid as \"grupoId\", resposta_a as \"respostaA\", texto, estado from mova.resposta order by seq")).rows;
      },
      /** 15B: publicada no relé — fica ENVIANDO com lease longo (o resultado vem por sincronização, não por nova reserva). */
      async marcarNoRele(id) {
        await q("update mova.resposta set estado = 'ENVIANDO', ultimo_erro = 'AGUARDANDO_RELE', lease_ate = now() + interval '1 day' where id = $1", [id]);
      },
      async aguardandoRele() {
        return (await q("select id from mova.resposta where estado = 'ENVIANDO' and ultimo_erro = 'AGUARDANDO_RELE' order by seq limit 100")).rows.map((r) => r.id);
      },
      /** Eco de uma resposta do próprio agente (id do provedor registrado no envio) ⇒ nunca reprocessar. */
      /** 24/11: de qual evento é a resposta do MOVA que a pessoa CITOU (id do provedor confirmado pelo Gateway/relé), nesta conversa. */
      async origemDaResposta({ providerMessageId, grupoId }) {
        if (!providerMessageId || providerMessageId === "SEM_ID") return null;
        const r = await q("select evento_id as \"eventoId\", resposta_a as \"respostaA\" from mova.resposta where provider_message_id = $1 and grupo_jid = $2", [providerMessageId, grupoId]);
        return r.rows[0] ?? null;
      },
      async ehRespostaPropria(mensagemId) {
        return (await q("select 1 from mova.resposta where provider_message_id = $1", [mensagemId])).rowCount > 0;
      },
      /** Respostas efetivamente entregues ao transporte desde o marco de ativação (base PERSISTENTE do teto de envios). */
      async contarEnviadasDesde(naoAntesDe) {
        return Number((await q("select count(*)::int as n from mova.resposta where criada_em >= $1::timestamptz and (estado = 'ENVIADA' or (estado = 'ENVIANDO' and ultimo_erro = 'AGUARDANDO_RELE'))", [naoAntesDe])).rows[0].n);
      },
      /** 23/11: enviadas por conversa desde `desde` (teto diário por conversa; mesma regra de contagem do teto geral). */
      async contarEnviadasPorDestinoDesde(desde) {
        const r = await q("select grupo_jid, count(*)::int as n from mova.resposta where criada_em >= $1::timestamptz and (estado = 'ENVIADA' or (estado = 'ENVIANDO' and ultimo_erro = 'AGUARDANDO_RELE')) group by grupo_jid", [desde]);
        return new Map(r.rows.map((x) => [x.grupo_jid, x.n]));
      },
      async marcarEnviada(id, providerMessageId) {
        await q("update mova.resposta set estado = 'ENVIADA', provider_message_id = $2, enviada_em = now(), lease_ate = null where id = $1", [id, providerMessageId]);
      },
      /** Pega até `limite` respostas PENDENTES (ou ENVIANDO com lease vencido) para envio — dois enviadores nunca pegam a mesma. */
      // 15A: `naoAntesDe` (marco de ativação do envio) e `destinos` (conversas autorizadas) filtram NO BANCO — resposta antiga ou
      // para destino fora da lista nunca é sequer reservada (proteção contra envio retroativo, independente do descarte).
      async tomarParaEnvio({ limite = 10, leaseMs = 60_000, agora = new Date(), naoAntesDe = null, destinos = null } = {}) {
        if (!(await filaNova())) return emTransacao(pool, async (tx) => (await tx(`
          update mova.resposta set estado = 'ENVIANDO', tentativas = tentativas + 1, lease_ate = $2
           where id in (select id from mova.resposta where (estado = 'PENDENTE' or (estado = 'ENVIANDO' and lease_ate < $1))
                           and ($4::timestamptz is null or criada_em >= $4::timestamptz)
                           and ($5::text[] is null or grupo_jid = any($5::text[]))
                         order by seq limit $3 for update skip locked)
          returning id, seq, grupo_jid as "grupoId", resposta_a as "respostaA", evento_id as "eventoId", texto, tentativas,
                    (select e.participante_jid from mova.evento e where e.evento_id = mova.resposta.evento_id) as "participanteOriginal"`,
          [agora.toISOString(), new Date(agora.getTime() + leaseMs).toISOString(), limite, naoAntesDe, destinos])).rows.sort((a, b) => Number(a.seq) - Number(b.seq)));
        return emTransacao(pool, async (tx) => (await tx(`
          update mova.resposta set estado = 'ENVIANDO', tentativas = tentativas + 1, lease_ate = $2
           where id in (select id from mova.resposta where (estado = 'PENDENTE' or (estado = 'ENVIANDO' and lease_ate < $1))
                           and ($4::timestamptz is null or criada_em >= $4::timestamptz)
                           and ($5::text[] is null or grupo_jid = any($5::text[]))
                           and (liberar_em is null or liberar_em <= $1::timestamptz)   -- 28/11: adiada (limite, ritmo, circuito, espera) ainda não sai
                           and (valida_ate is null or valida_ate > $1::timestamptz)    -- vencida é expirada à parte (nunca sai velha)
                         order by prioridade, seq limit $3 for update skip locked)
          returning id, seq, grupo_jid as "grupoId", resposta_a as "respostaA", evento_id as "eventoId", texto, tentativas,
                    categoria, prioridade, adiamentos, organizacao_id as "organizacaoId", unidade_id as "unidadeId",
                    -- 15H: o JID com que o WhatsApp entregou a mensagem respondida (o endereço que o Gateway reconhece)
                    (select e.participante_jid from mova.evento e where e.evento_id = mova.resposta.evento_id) as "participanteOriginal"`,
        [agora.toISOString(), new Date(agora.getTime() + leaseMs).toISOString(), limite, naoAntesDe, destinos])).rows
          // 28/11: UPDATE … RETURNING não garante ordem — saem por prioridade e, dentro dela, na ordem em que foram criadas.
          .sort((a, b) => a.prioridade - b.prioridade || Number(a.seq) - Number(b.seq)));
      },
      /**
       * 15A: DESCARTE auditável de respostas PENDENTES (nunca DELETE): estado SUPRIMIDA + motivo; uma linha de auditoria com
       * quem, por quê, quantas e quais ids (sem texto nem número). Só PENDENTE criada até `criadasAte` (e, se dado, só os `ids`).
       */
      async suprimir({ criadasAte, motivo, ator, ids = null }) {
        if (!criadasAte || !/^[A-Z0-9_]{3,40}$/.test(motivo ?? "") || !ator) throw new TypeError("suprimir exige criadasAte, motivo (CÓDIGO) e ator");
        return emTransacao(pool, async (tx) => {
          const r = (await tx(`update mova.resposta set estado = 'SUPRIMIDA', ultimo_erro = $2, lease_ate = null
                                where estado = 'PENDENTE' and criada_em <= $1::timestamptz and ($3::uuid[] is null or id = any($3::uuid[]))
                              returning id`, [criadasAte, `SUPRIMIDA:${motivo}`, ids])).rows.map((x) => x.id);
          await tx(`insert into mova.auditoria (acao, ator_tipo, ator_ref, alvo, dados) values ('RESPOSTAS_SUPRIMIDAS', 'USUARIO', $1, 'resposta', $2)`,
            [String(ator).slice(0, 80), JSON.stringify({ motivo, criadasAte, quantidade: r.length, ids: r })]);
          return { suprimidas: r.length, ids: r };
        });
      },
      /** 28/11: cancela UMA resposta ainda PENDENTE (estorno antes do envio), sem DELETE. Já reservada/enviada ⇒ false (segue o fluxo normal). */
      async cancelarPendente(id, motivo) {
        if (!/^[A-Z0-9_]{3,40}$/.test(motivo ?? "")) throw new TypeError("cancelarPendente exige motivo (CÓDIGO)");
        return (await q("update mova.resposta set estado = 'SUPRIMIDA', ultimo_erro = $2, lease_ate = null where id = $1 and estado = 'PENDENTE' returning id", [id, `SUPRIMIDA:${motivo}`])).rowCount > 0;
      },
      async marcarFalhaDeEnvio(id, codigo, { final, liberarEm = null }) {
        await q("update mova.resposta set estado = $2, ultimo_erro = $3, lease_ate = null, liberar_em = case when $2 = 'PENDENTE' then $4::timestamptz else liberar_em end where id = $1", [id, final ? "FALHOU" : "PENDENTE", codigo, liberarEm]);
      },
      /** 28/11: ADIA (nunca descarta): volta a PENDENTE com liberação futura; a tentativa reservada não conta como tentativa de envio. */
      async adiar(id, { ate, motivo }) {
        await q("update mova.resposta set estado = 'PENDENTE', lease_ate = null, tentativas = greatest(tentativas - 1, 0), liberar_em = $2::timestamptz, motivo_adiamento = $3, adiamentos = adiamentos + 1 where id = $1", [id, ate, String(motivo).slice(0, 60)]);
      },
      /** 28/11: pendentes cuja validade venceu viram EXPIRADA (visível, auditável); devolve as linhas para alerta. */
      async expirarVencidas(agora = new Date()) {
        return (await q("update mova.resposta set estado = 'EXPIRADA', ultimo_erro = 'VALIDADE_VENCIDA', lease_ate = null where estado = 'PENDENTE' and valida_ate is not null and valida_ate <= $1::timestamptz returning id, categoria, prioridade, unidade_id as \"unidadeId\"", [agora.toISOString()])).rows;
      },
      /**
       * 28/11: uso do dia numa só leitura — contadas (categorias que consomem o teto proativo) por total/destino/categoria, e o ritmo
       * do último minuto (TODAS as categorias) e as respostas por conversa na última hora.
       */
      async usoDeEnvio({ desde, agora = new Date() }) {
        const enviada = "(estado = 'ENVIADA' or (estado = 'ENVIANDO' and ultimo_erro = 'AGUARDANDO_RELE'))";
        const contadas = "categoria in ('TRANSACIONAL','PROATIVA','ADMINISTRATIVA','ACOMPANHAMENTO','REENVIO')";
        const [dia, minuto, hora] = await Promise.all([
          q(`select grupo_jid, categoria, organizacao_id, unidade_id, count(*)::int as n from mova.resposta where criada_em >= $1::timestamptz and ${enviada} and ${contadas} group by 1,2,3,4`, [desde]),
          q(`select grupo_jid, count(*)::int as n from mova.resposta where enviada_em >= $1::timestamptz - interval '60 seconds' and estado = 'ENVIADA' group by 1`, [agora.toISOString()]),
          q(`select grupo_jid, count(*)::int as n from mova.resposta where enviada_em >= $1::timestamptz - interval '1 hour' and estado = 'ENVIADA' and categoria in ('RESPOSTA','ERRO') group by 1`, [agora.toISOString()]),
        ]);
        const soma = (linhas, f) => { const m = new Map(); for (const l of linhas) m.set(f(l), (m.get(f(l)) ?? 0) + l.n); return m; };
        return { dia: dia.rows.reduce((t, l) => t + l.n, 0), porDestino: soma(dia.rows, (l) => l.grupo_jid), porCategoria: soma(dia.rows, (l) => l.categoria),
                 porUnidade: soma(dia.rows, (l) => l.unidade_id ?? "SEM_UNIDADE"), ultimoMinuto: minuto.rows.reduce((t, l) => t + l.n, 0), ultimoMinutoPorDestino: soma(minuto.rows, (l) => l.grupo_jid),
                 respostasHoraPorDestino: soma(hora.rows, (l) => l.grupo_jid) };
      },
      /** 28/11: represamento — pendentes adiadas por prioridade e o motivo mais frequente (painel e alerta). */
      async represamento(agora = new Date()) {
        const r = await q("select prioridade, count(*)::int as n, min(criada_em) as mais_antiga from mova.resposta where estado = 'PENDENTE' and liberar_em is not null and liberar_em > $1::timestamptz group by 1 order by 1", [agora.toISOString()]);
        const m = await q("select motivo_adiamento as motivo, count(*)::int as n from mova.resposta where estado = 'PENDENTE' and motivo_adiamento is not null and liberar_em > $1::timestamptz group by 1 order by 2 desc limit 5", [agora.toISOString()]);
        return { porPrioridade: r.rows.map((x) => ({ prioridade: x.prioridade, quantidade: x.n, maisAntiga: x.mais_antiga })), motivos: m.rows };
      },
      async contagem() {
        return Object.fromEntries((await q("select estado, count(*)::int as n from mova.resposta group by estado")).rows.map((x) => [x.estado, x.n]));
      },
    }),
    /** 28/11: limites de envio configuráveis (sem deploy) e alertas de uso. Cada mudança grava o histórico na mesma transação. */
    limitesDeEnvio: Object.freeze({
      async listar() {
        return (await q("select escopo, chave, campo, valor, ativo, atualizado_por as \"atualizadoPor\", atualizado_em as \"atualizadoEm\" from mova.limite_envio order by escopo, chave, campo")).rows;
      },
      async regrasAtivas() {
        return (await q("select escopo, chave, campo, valor from mova.limite_envio where ativo")).rows.map((r) => ({ ...r, valor: r.campo === "alertaFaixas" ? r.valor : Number(r.valor) }));
      },
      async definir({ escopo, chave, campo, valor, ativo = true, ator, justificativa }) {
        if (!ator || String(justificativa ?? "").trim().length < 10) throw new TypeError("alterar limite exige ator e justificativa (10+ caracteres)");
        return emTransacao(pool, async (tx) => {
          const antes = (await tx("select valor, ativo from mova.limite_envio where escopo = $1 and chave = $2 and campo = $3 for update", [escopo, chave, campo])).rows[0] ?? null;
          await tx(`insert into mova.limite_envio (escopo, chave, campo, valor, ativo, atualizado_por) values ($1,$2,$3,$4,$5,$6)
                    on conflict (escopo, chave, campo) do update set valor = excluded.valor, ativo = excluded.ativo, atualizado_por = excluded.atualizado_por, atualizado_em = now()`,
            [escopo, chave, campo, String(valor), ativo, String(ator).slice(0, 80)]);
          await tx("insert into mova.limite_envio_historico (escopo, chave, campo, valor_antes, valor_depois, ativo_depois, ator, justificativa) values ($1,$2,$3,$4,$5,$6,$7,$8)",
            [escopo, chave, campo, antes?.valor ?? null, String(valor), ativo, String(ator).slice(0, 80), String(justificativa).trim().slice(0, 500)]);
          await tx("insert into mova.auditoria (acao, ator_tipo, ator_ref, alvo, dados) values ('LIMITE_DE_ENVIO_ALTERADO', 'USUARIO', $1, 'limite_envio', $2)",
            [String(ator).slice(0, 80), JSON.stringify({ escopo, chave, campo, antes: antes?.valor ?? null, depois: String(valor), ativo })]);
          return { antes: antes?.valor ?? null };
        });
      },
      async historico(limite = 50) {
        return (await q("select escopo, chave, campo, valor_antes as \"valorAntes\", valor_depois as \"valorDepois\", ativo_depois as \"ativoDepois\", ator, justificativa, em from mova.limite_envio_historico order by seq desc limit $1", [Math.min(Math.max(Number(limite) || 50, 1), 200)])).rows;
      },
    }),
    alertasDeEnvio: Object.freeze({
      /** Um alerta por dia/tipo/chave/faixa: devolve true só na primeira vez (quem alerta o grupo/painel). */
      async registrar({ dia, tipo, chave, faixa = 0, detalhe = {} }) {
        return (await q("insert into mova.alerta_envio (dia, tipo, chave, faixa, detalhe) values ($1::date,$2,$3,$4,$5) on conflict do nothing returning 1", [dia, tipo, String(chave).slice(0, 160), faixa, JSON.stringify(detalhe)])).rowCount > 0;
      },
      async listar(dia) { return (await q("select tipo, chave, faixa, detalhe, criado_em as \"criadoEm\" from mova.alerta_envio where dia = $1::date order by criado_em desc limit 100", [dia])).rows; },
    }),
    aprovacoes: Object.freeze({
      async registrar({ propostaId, acao, usuarioId, motivo = null, resultado = null }) {
        await q("insert into mova.aprovacao (proposta_id, acao, usuario_id, motivo, resultado) values ($1,$2,$3,$4,$5)", [propostaId, acao, usuarioId, motivo, resultado ? JSON.stringify(resultado) : null]);
      },
      async listar(propostaId) {
        return (await q("select acao, usuario_id as \"usuarioId\", motivo, resultado from mova.aprovacao where proposta_id = $1 order by seq", [propostaId])).rows;
      },
    }),
    auditoria: Object.freeze({
      async registrar({ acao, atorTipo, atorRef = null, alvo = null, dados = {} }) {
        await q("insert into mova.auditoria (acao, ator_tipo, ator_ref, alvo, dados) values ($1,$2,$3,$4,$5)", [acao, atorTipo, atorRef, alvo, JSON.stringify(dados)]);
      },
      async listar() { return (await q("select acao, ator_tipo as \"atorTipo\", ator_ref as \"atorRef\", alvo, dados from mova.auditoria order by seq")).rows; },
    }),
    transacao: (fn) => emTransacao(pool, fn),
  });
}

/** Evidências no banco (bytea). Mesmo contrato de criarEvidenciasMemoria. */
export function criarEvidenciasPostgres({ pool }) {
  const q = consultar(pool);
  return Object.freeze({
    async guardar(bytes, { mime, nomeArquivo = null } = {}) {
      if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new TypeError("bytes inválidos");
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const referencia = `evd_${sha256.slice(0, 32)}`;
      const r = await q(`insert into mova.evidencia (sha256, referencia, mime, tamanho, nome_arquivo, conteudo) values ($1,$2,$3,$4,$5,$6)
         on conflict (sha256) do update set conteudo = excluded.conteudo, removida_em = null where mova.evidencia.removida_em is not null`,
        [sha256, referencia, mime, bytes.length, nomeArquivo, Buffer.from(bytes)]);
      return { referencia, sha256, tamanhoBytes: bytes.length, repetido: r.rowCount === 0 };
    },
    async obter(referencia) {
      return (await q("select conteudo from mova.evidencia where referencia = $1", [referencia])).rows[0]?.conteudo ?? null;
    },
    async quantidade() { return Number((await q("select count(*)::int as n from mova.evidencia")).rows[0].n); },
    /** Conteúdo SÓ para a unidade dona (Centro Financeiro). Removida ou de outra unidade = null. */
    async obterDaUnidade(sha256, escopo) {
      const r = await q("select conteudo, mime, nome_arquivo from mova.evidencia where sha256 = $1 and organizacao_id = $2 and unidade_id = $3 and removida_em is null", [sha256, escopo.organizacaoId, escopo.unidadeId]);
      if (!r.rows[0]) return null;
      // Integridade: o conteúdo precisa bater com o hash gravado (adulteração no banco ⇒ recusa, nunca entrega).
      if (createHash("sha256").update(r.rows[0].conteudo).digest("hex") !== sha256) throw Object.assign(new Error("evidência adulterada"), { codigo: "EVIDENCIA_ADULTERADA" });
      return { bytes: r.rows[0].conteudo, mime: r.rows[0].mime, nomeArquivo: r.rows[0].nome_arquivo };
    },
    /** 26/11 — descarta o CONTEÚDO após a operação concluir (a ficha fica). Nunca descarta arquivo de proposta ainda aberta. */
    async descartar(referencia) {
      const r = await q(`with alvo as (
          select e.sha256 from mova.evidencia e
           where e.referencia = $1 and e.removida_em is null
             and not exists (select 1 from mova.proposta p where p.dados->'evidencia'->>'sha256' = e.sha256 and p.estado in ('AGUARDANDO_REVISAO','APLICANDO'))
        ), feito as (
          update mova.evidencia e set conteudo = null, removida_em = now() from alvo where e.sha256 = alvo.sha256 returning e.sha256
        ) select count(*)::int as n from feito`, [referencia]);
      return Number(r.rows[0].n) > 0;
    },
    async expurgar(agora = new Date()) { return Number((await q("select mova.expurgar_evidencias($1) as n", [agora.toISOString()])).rows[0].n); },
  });
}

/**
 * Fila persistente com lease (`for update skip locked`): dois processos nunca pegam o mesmo item; item cujo lease venceu
 * (processo caiu no meio) volta a ser elegível. Mesmo contrato de criarFilaMemoria.
 */
export function criarFilaPostgres({ pool, maxTentativas = 5, esperaBaseMs = 1000, leaseMs = 120_000, relogio = () => Date.now(), lote = 10, titular = null }) {
  const q = consultar(pool);
  const agora = () => new Date(relogio()).toISOString();
  return Object.freeze({
    async enfileirar(eventoId, carga) {
      const r = await q(`insert into mova.fila (evento_id, carga, estado, proxima_em) values ($1,$2,'PENDENTE',$3) on conflict do nothing`, [eventoId, JSON.stringify(carga), agora()]);
      return r.rowCount === 1 ? { aceito: true, duplicado: false } : { aceito: false, duplicado: true };
    },
    async processarPendentes(tratar, { aoDesistir } = {}) {
      let processados = 0;
      for (;;) {
        // 25/11: numa troca de instância (deploy), só a instância TITULAR (a mais nova) pega mensagens novas — a antiga termina
        // o que já pegou e para, para que todas as mensagens sigam a configuração nova (modo do MOVA CORE, chaves).
        if (titular && !(await titular())) return processados;
        const t = relogio();
        const pegos = await emTransacao(pool, async (tx) => (await tx(`
          update mova.fila set estado = 'PROCESSANDO', tentativas = tentativas + 1, lease_ate = $2, atualizado_em = $1
           where evento_id in (select evento_id from mova.fila
                                where (estado = 'PENDENTE' and proxima_em <= $1) or (estado = 'PROCESSANDO' and lease_ate < $1)
                                order by criado_em, evento_id limit $3 for update skip locked)
          returning evento_id, carga, tentativas`, [new Date(t).toISOString(), new Date(t + leaseMs).toISOString(), lote])).rows);
        if (pegos.length === 0) return processados;
        for (const item of pegos) {
          try {
            const resultado = await tratar(item.carga, { eventoId: item.evento_id, tentativas: item.tentativas });
            // Agente 2: terminado, o CONTEÚDO do arquivo sai da fila (o original autorizado fica só em mova.evidencia).
            await q("update mova.fila set estado = 'CONCLUIDO', resultado = $2, ultimo_erro = null, lease_ate = null, atualizado_em = now(), carga = case when carga->'midia'->>'base64' is null then carga else jsonb_set(carga, '{midia,base64}', 'null'::jsonb) end where evento_id = $1", [item.evento_id, JSON.stringify(resultado ?? null)]);
          } catch (e) {
            const codigo = e instanceof ErroTransitorio ? e.codigo : "ERRO_PERMANENTE";
            const tentarDeNovo = e instanceof ErroTransitorio && item.tentativas < maxTentativas;
            const proxima = new Date(relogio() + esperaBaseMs * 2 ** (item.tentativas - 1)).toISOString();
            try {
              await q(`update mova.fila set estado = $2, ultimo_erro = $3, proxima_em = $4, lease_ate = null, atualizado_em = now() where evento_id = $1`,
                [item.evento_id, tentarDeNovo ? "PENDENTE" : "FALHOU", codigo, proxima]);
            } catch { /* banco caiu: o lease vence e o item volta sozinho */ }
            if (!tentarDeNovo && aoDesistir) await aoDesistir({ eventoId: item.evento_id, carga: item.carga, codigo });
          }
          processados += 1;
        }
      }
    },
    async estado(eventoId) {
      const r = await q("select estado, tentativas, ultimo_erro, resultado from mova.fila where evento_id = $1", [eventoId]);
      const x = r.rows[0];
      return x ? { estado: x.estado, tentativas: x.tentativas, ultimoErro: x.ultimo_erro, resultado: x.resultado } : null;
    },
    async listar() { return (await q("select evento_id as \"eventoId\", estado, tentativas, ultimo_erro as \"ultimoErro\" from mova.fila order by criado_em")).rows; },
    async estatisticas() {
      const r = await q("select estado, count(*)::int as n, min(case when estado = 'PENDENTE' then criado_em end) as mais_antigo from mova.fila group by estado");
      return { porEstado: Object.fromEntries(r.rows.map((x) => [x.estado, x.n])), pendenteMaisAntigo: r.rows.find((x) => x.estado === "PENDENTE")?.mais_antigo?.toISOString() ?? null };
    },
    async falhas(limite = 50) {
      return (await q("select evento_id as \"eventoId\", tentativas, ultimo_erro as \"ultimoErro\", atualizado_em as \"em\" from mova.fila where estado = 'FALHOU' order by atualizado_em desc limit $1", [limite])).rows;
    },
    /** Reprocessar (Nível 2): devolve um item FALHOU para a fila. */
    async reprocessar(eventoId) {
      return (await q("update mova.fila set estado = 'PENDENTE', proxima_em = '-infinity', tentativas = 0, ultimo_erro = null where evento_id = $1 and estado = 'FALHOU'", [eventoId])).rowCount === 1;
    },
    /**
     * H-1: libera para nova leitura um evento cuja ÚLTIMA decisão é FALHA_LEITURA sem unidade, de conversa que atende o escopo.
     * Numa transação: registra REPROCESSAR (sem unidade, sem conteúdo) e devolve à fila. Condicional ⇒ repetir não duplica.
     */
    async reprocessarLeitura(eventoId, { organizacaoId, unidadeId }) {
      const c = await pool.connect();
      try {
        await c.query("begin");
        const alvo = await c.query(`select 1 from mova.fila f
            where f.evento_id = $1 and f.estado = 'CONCLUIDO'
              and f.carga->>'grupoId' in (select gu.grupo_jid from mova.grupo_unidade gu where gu.organizacao_id = $2 and gu.unidade_id = $3)
              and (select d.decisao || '|' || coalesce(d.unidade_id::text, '') from mova.decisao d where d.evento_id = $1 order by d.seq desc limit 1) = 'FALHA_LEITURA|'
            for update of f`, [eventoId, organizacaoId, unidadeId]);
        if (alvo.rowCount !== 1) { await c.query("rollback"); return false; }
        await c.query("insert into mova.decisao (evento_id, decisao, motivo) values ($1, 'REPROCESSAR', 'LIBERADO_PELO_ADMINISTRADOR')", [eventoId]);
        await c.query("update mova.fila set estado = 'PENDENTE', proxima_em = '-infinity', tentativas = 0, ultimo_erro = null, resultado = null where evento_id = $1", [eventoId]);
        await c.query("commit");
        return true;
      } catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
    },
  });
}

/**
 * Grava a configuração (instância, grupos, unidades, participantes) — uso administrativo/teste. Grupo nasce desligado salvo
 * `ativo: true`. Participantes: a lista ATIVA do grupo passa a ser exatamente a informada (quem saiu é REVOGADO, nunca apagado).
 */
export async function instalarConfiguracao(pool, cfg, { instanciaId = "principal" } = {}) {
  const tipoDe = (g) => (g.grupoId.endsWith("@g.us") ? "GRUPO" : g.entregador ? "PRIVADO_ENTREGADOR" : g.derivada ? "PRIVADO_PARTICIPANTE" : "PRIVADO_HOMOLOGACAO");
  const mesmo = (r, p) => JSON.stringify([[...r.ids].sort(), [...r.telefones].sort(), r.perfil, [...r.unidades].sort(), r.privado ?? null, r.nome ?? null])
    === JSON.stringify([[...p.ids].sort(), [...p.telefones].sort(), p.perfil, [...p.unidades].sort(), p.privado ?? null, p.nome ?? null]);
  await emTransacao(pool, async (tx) => {
    await tx("insert into mova.instancia_gateway (id) values ($1) on conflict do nothing", [instanciaId]);
    for (const g of cfg.gruposAutorizados) {
      const unidades = cfg.unidades.filter((u) => g.unidades.includes(u.unidadeId));
      await tx(`insert into mova.grupo_autorizado (grupo_jid, organizacao_id, instancia_id, ativo, tipo, acesso, consultas_no_grupo, politica_resposta) values ($1,$2,$3,true,$4,$5,$6,$7)
                on conflict (grupo_jid) do update set ativo = true, acesso = excluded.acesso, consultas_no_grupo = excluded.consultas_no_grupo, politica_resposta = excluded.politica_resposta`,
      [g.grupoId, unidades[0].organizacaoId, instanciaId, tipoDe(g), g.acesso ?? "ABERTO", g.consultasNoGrupo ?? [], g.politicaResposta ?? "PRIVADO_RESTRITO"]);
      for (const u of unidades) {
        await tx(`insert into mova.grupo_unidade (grupo_jid, organizacao_id, unidade_id, nome, apelidos, documentos, fontes, pagadores) values ($1,$2,$3,$4,$5,$6,$7,$8)
                  on conflict (grupo_jid, unidade_id) do update set nome = excluded.nome, apelidos = excluded.apelidos, documentos = excluded.documentos, fontes = excluded.fontes, pagadores = excluded.pagadores`,
        [g.grupoId, u.organizacaoId, u.unidadeId, u.nome, u.apelidosOriginais ?? u.apelidos, u.documentos, JSON.stringify(u.fontesOriginais ?? u.fontes), JSON.stringify(pagadoresBrutos(u))]);
      }
      if (g.derivada || (g.acesso ?? "ABERTO") !== "LISTA") continue; // a privada derivada (e a do entregador) vem das listas
      const ativos = (await tx("select id, ids, telefones, perfil, unidades, privado, nome from mova.participante_autorizado where grupo_jid = $1 and ativo for update", [g.grupoId])).rows;
      const lista = g.participantes.map((p) => ({ ...p, unidades: p.unidades.length === g.unidades.length && g.unidades.every((u) => p.unidades.includes(u)) ? [] : p.unidades }));
      for (const r of ativos) if (!lista.some((p) => mesmo(r, p))) await tx("update mova.participante_autorizado set ativo = false, revogado_em = now() where id = $1", [r.id]);
      for (const p of lista) if (!ativos.some((r) => mesmo(r, p))) {
        await tx("insert into mova.participante_autorizado (grupo_jid, ids, telefones, perfil, unidades, privado, nome) values ($1,$2,$3,$4,$5,$6,$7)", [g.grupoId, p.ids, p.telefones, p.perfil, p.unidades, p.privado, p.nome]);
      }
    }
    // Agente 2 — Frente D: a lista ATIVA de entregadores passa a ser exatamente a informada (quem saiu é REVOGADO, nunca apagado).
    if (Array.isArray(cfg.entregadores)) {
      // 23/11: cadastros feitos pelo gestor na Central (cadastrado_por) só saem pela revogação da própria Central.
      const ativos = (await tx("select id, unidade_id, chave, telefone_e164, privado, ids, nome from mova.entregador_autorizado where ativo and cadastrado_por is null for update")).rows;
      const igual = (r, e) => r.unidade_id === e.unidadeId && r.chave === e.chave && r.telefone_e164 === e.telefoneE164 && r.privado === e.privado && JSON.stringify([...r.ids].sort()) === JSON.stringify([...e.ids].sort()) && (r.nome ?? null) === (e.nome ?? null);
      const lista = cfg.entregadores.filter((e) => e.ativo);
      for (const r of ativos) if (!lista.some((e) => igual(r, e))) await tx("update mova.entregador_autorizado set ativo = false, revogado_em = now() where id = $1", [r.id]);
      for (const e of lista) if (!ativos.some((r) => igual(r, e))) {
        await tx("insert into mova.entregador_autorizado (organizacao_id, unidade_id, chave, telefone_e164, privado, ids, nome) values ($1,$2,$3,$4,$5,$6,$7)", [e.organizacaoId, e.unidadeId, e.chave, e.telefoneE164, e.privado, e.ids, e.nome]);
      }
    }
  });
}

/** 24/11: pagadores no formato do cadastro ([{nome}|{documento}]), a partir da forma bruta ou da validada. */
const pagadoresBrutos = (u) => (Array.isArray(u.pagadores) ? u.pagadores
  : [...(u.pagadores?.nomes ?? []).map((nome) => ({ nome })), ...(u.pagadores?.documentos ?? []).map((documento) => ({ documento }))]);

/** Lê do banco a configuração BRUTA (para validarConfiguracao): só grupos ATIVOS. */
export async function carregarConfiguracao(pool, { identidadeServico, modo = "SIMULACAO" }) {
  const q = consultar(pool);
  // Conversas privadas só entram nos modos HOMOLOGACAO e PILOTO; fora deles são ignoradas mesmo que ativas no banco.
  // 16A: no PILOTO entram SÓ as conversas privadas — nenhum grupo, mesmo ativo.
  // Agente 2: OPERACAO lê só GRUPOS; as conversas privadas dos participantes são DERIVADAS da lista (validarConfiguracao).
  // A conversa privada de homologação (PRIVADO_HOMOLOGACAO) nunca entra na OPERACAO, e a derivada nunca entra fora dela.
  const filtro = "g.ativo and g.tipo not in ('PRIVADO_PARTICIPANTE','PRIVADO_ENTREGADOR') and (case $1 when 'PILOTO' then g.tipo <> 'GRUPO' when 'HOMOLOGACAO' then true else g.tipo = 'GRUPO' end)";
  const grupos = (await q(`select g.grupo_jid, g.acesso, g.consultas_no_grupo, g.politica_resposta, coalesce((to_jsonb(g)->>'multiempresa')::boolean, false) as multiempresa from mova.grupo_autorizado g where ${filtro}`, [modo])).rows;
  const participantes = (await q(`select p.* from mova.participante_autorizado p join mova.grupo_autorizado g using (grupo_jid) where p.ativo and ${filtro} order by p.criado_em`, [modo])).rows;
  const unidades = (await q(`select gu.* from mova.grupo_unidade gu join mova.grupo_autorizado g using (grupo_jid) where ${filtro} order by gu.nome`, [modo])).rows;
  const porId = new Map();
  for (const u of unidades) porId.set(u.unidade_id, { organizacaoId: u.organizacao_id, unidadeId: u.unidade_id, nome: u.nome, empresa: u.empresa ?? null, apelidos: u.apelidos, documentos: u.documentos, fontes: u.fontes, pagadores: u.pagadores ?? [] });
  // 23/11 (0014): unidade atendida SEM grupo — só na OPERACAO; a do grupo prevalece. Não cria conversa nenhuma.
  if (modo === "OPERACAO") {
    for (const u of (await q("select * from mova.unidade_sem_grupo where ativo order by nome")).rows) {
      // 24/11 (0015): pagadores, participantes autorizados e o acesso multiempresa da unidade sem grupo.
      if (!porId.has(u.unidade_id)) porId.set(u.unidade_id, { organizacaoId: u.organizacao_id, unidadeId: u.unidade_id, nome: u.nome, empresa: u.empresa ?? null, apelidos: u.apelidos, documentos: u.documentos, fontes: u.fontes, semGrupo: true,
        pagadores: u.pagadores ?? [], ...(Array.isArray(u.participantes) && u.participantes.length ? { participantes: u.participantes } : {}), acessoMultiempresa: u.acesso_multiempresa === true });
    }
  }
  // Agente 2 — Frente D: entregadores autorizados (só OPERACAO); as conversas deles nascem em validarConfiguracao.
  const entregadores = modo === "OPERACAO" ? (await q("select * from mova.entregador_autorizado where ativo order by criado_em")).rows
    .filter((r) => porId.has(r.unidade_id)) // 23/11: unidade fora do MOVA (sem grupo) não derruba a montagem; a rota já recusa
    .map((r) => ({ organizacaoId: r.organizacao_id, unidadeId: r.unidade_id, chave: r.chave, telefoneE164: r.telefone_e164, privado: r.privado, ids: r.ids, nome: r.nome })) : [];
  return {
    modo, identidadeServico, entregadores,
    unidades: [...porId.values()],
    gruposAutorizados: grupos.map((g) => ({
      grupoId: g.grupo_jid, unidades: unidades.filter((u) => u.grupo_jid === g.grupo_jid).map((u) => u.unidade_id), acesso: g.acesso, consultasNoGrupo: g.consultas_no_grupo, politicaResposta: g.politica_resposta, ...(g.multiempresa === true ? { multiempresa: true } : {}),
      ...(g.acesso === "LISTA" ? { participantes: participantes.filter((p) => p.grupo_jid === g.grupo_jid).map((p) => ({ ids: p.ids, telefones: p.telefones, perfil: p.perfil, unidades: p.unidades.length ? p.unidades : undefined, privado: p.privado, nome: p.nome })) } : {}),
    })),
  };
}

/**
 * LEITURA para o Centro Financeiro (Caixa de Entrada). Só para quem já passou pela sessão autenticada com financeiro_v2.ver
 * na unidade (a rota confere). Itens sem unidade (aguardando esclarecimento) vêm à parte, só do grupo da unidade.
 */
export function criarConsultasPostgres({ pool }) {
  const q = consultar(pool);
  const mascararJid = (j) => { const d = String(j ?? "").split("@")[0].replace(/\D/g, ""); return d ? `…${d.slice(-4)}` : null; };
  const item = (r) => ({
    eventoId: r.evento_id, recebidoEm: r.recebido_em.toISOString(), tipo: r.tipo, texto: r.texto,
    participante: { referencia: mascararJid(r.participante_jid), nomeExibicao: r.nome_exibicao, nomeNaoEProvaDeIdentidade: true },
    documento: r.sha256 ? { sha256: r.sha256, mime: r.mime, nomeArquivo: r.nome_arquivo } : null,
    // 15A (V-1): texto puro não tem documento — a leitura da IA vem da proposta (marcada como tal).
    dadosExtraidos: r.leitura ?? (r.dados?.leitura ? { ...r.dados.leitura, fonte: "PROPOSTA" } : null),
    proposta: r.proposta_id ? { id: r.proposta_id, tipo: r.proposta_tipo, estado: r.proposta_estado, valorCentavos: r.valor_centavos === null ? null : Number(r.valor_centavos),
      categoriaSugerida: r.dados?.categoriaSugerida ?? null, datas: r.dados?.datas ?? null, bloqueioDeAplicacao: r.dados?.bloqueioDeAplicacao ?? null, sinaisDeInjecao: r.dados?.sinaisDeInjecao ?? false,
      competenciaPendente: r.dados?.competenciaPendente === true, competenciaRevisada: r.dados?.competenciaRevisada ?? null } : null,
    decisoes: r.decisoes,
  });
  const SQL = `
    select e.evento_id, e.recebido_em, e.tipo, e.texto, e.participante_jid, pa.nome_exibicao, ev.sha256, ev.mime, ev.nome_arquivo, d.leitura,
           p.id as proposta_id, p.tipo as proposta_tipo, p.estado as proposta_estado, p.valor_centavos, p.dados,
           (select coalesce(jsonb_agg(jsonb_build_object('decisao', x.decisao, 'motivo', x.motivo, 'em', x.em, 'propostaId', x.proposta_id) order by x.seq), '[]'::jsonb)
              from mova.decisao x where x.evento_id = e.evento_id) as decisoes
      from mova.evento e
      left join mova.participante pa on pa.grupo_jid = e.grupo_jid and pa.participante_jid = e.participante_jid
      left join lateral (select coalesce(e.documento_sha256, (select d2.sha256 from mova.documento d2 where d2.evento_id = e.evento_id limit 1)) as sha) ds on true
      left join mova.evidencia ev on ev.sha256 = ds.sha
      left join mova.documento d on d.sha256 = ds.sha and d.evento_id = e.evento_id
      left join mova.proposta p on p.evento_id = e.evento_id`;
  // Conversas que atendem a unidade (escopo das falhas sem unidade). Só metadados saem destas consultas — nunca texto ou documento.
  const CONVERSAS = "select gu.grupo_jid from mova.grupo_unidade gu where gu.organizacao_id = $1 and gu.unidade_id = $2";
  return Object.freeze({
    /**
     * Agente 2 — Frente E: VISÃO GERAL da Central de Operações, só com CONTAGENS REAIS do banco do MOVA desta unidade
     * (nenhum indicador estimado). `dias` limita o período das mensagens; propostas/operações/notas são o estado atual.
     */
    async visaoGeral({ organizacaoId, unidadeId, dias = 7 }) {
      const d = Number.isInteger(dias) && dias >= 1 && dias <= 90 ? dias : 7;
      const p = [organizacaoId, unidadeId, d];
      const periodo = "organizacao_id = $1 and unidade_id = $2 and em >= now() - make_interval(days => $3::int)";
      const [decisoes, mensagens, respostas, propostas, operacoes, notas, automacoes] = await Promise.all([
        q(`select decisao, count(*)::int n from mova.decisao where ${periodo} group by decisao`, p),
        q(`select count(distinct evento_id)::int mensagens, count(distinct documento_sha256)::int documentos from mova.decisao where ${periodo}`, p),
        q(`select r.estado, count(*)::int n from mova.resposta r where r.evento_id in (select evento_id from mova.decisao where ${periodo}) group by r.estado`, p),
        q("select estado, count(*)::int n, coalesce(sum(valor_centavos), 0)::bigint v from mova.proposta where organizacao_id = $1 and unidade_id = $2 group by estado", [organizacaoId, unidadeId]),
        q("select estado, count(*)::int n, coalesce(sum(valor_centavos), 0)::bigint v from mova.operacao_executada where organizacao_id = $1 and unidade_id = $2 group by estado", [organizacaoId, unidadeId]),
        q("select estado, count(*)::int n from mova.nota_entregador where organizacao_id = $1 and unidade_id = $2 group by estado", [organizacaoId, unidadeId]),
        q("select count(*) filter (where ativa and pausada_em is null)::int ativas, count(*) filter (where pausada_em is not null)::int pausadas from mova.automacao where organizacao_id = $1 and unidade_id = $2", [organizacaoId, unidadeId]),
      ]);
      const mapa = (rows, f = (r) => r.n) => Object.fromEntries(rows.map((r) => [r.decisao ?? r.estado, f(r)]));
      const porDecisao = mapa(decisoes.rows);
      return {
        periodoDias: d, geradoEm: new Date().toISOString(),
        mensagens: { recebidas: mensagens.rows[0].mensagens, consultas: porDecisao.CONSULTA ?? 0, documentos: mensagens.rows[0].documentos, ignoradas: porDecisao.IGNORADO ?? 0, bloqueadas: porDecisao.BLOQUEADO ?? 0, porDecisao },
        respostas: mapa(respostas.rows),
        propostas: mapa(propostas.rows, (r) => ({ quantidade: r.n, valorCentavos: Number(r.v) })),
        operacoes: mapa(operacoes.rows, (r) => ({ quantidade: r.n, valorCentavos: Number(r.v) })),
        notasEntregadores: mapa(notas.rows),
        automacoes: automacoes.rows[0],
      };
    },
    /** H-1: falhas GERAIS (sem unidade identificada) das conversas que atendem a unidade + pendentes dessas conversas. */
    async falhasGerais({ organizacaoId, unidadeId, limite = 100 }) {
      const itens = (await q(`select d.evento_id as "eventoId", d.decisao as tipo, d.motivo, d.em, f.estado, f.tentativas
          from mova.decisao d join mova.fila f on f.evento_id = d.evento_id
         where d.unidade_id is null and d.decisao in ('FALHA_LEITURA','FALHOU') -- só FALHAS (pergunta pendente, ignorado etc. não são falha)
           and d.seq = (select max(x.seq) from mova.decisao x where x.evento_id = d.evento_id)
           and f.carga->>'grupoId' in (${CONVERSAS})
         order by d.seq desc limit $3`, [organizacaoId, unidadeId, limite])).rows;
      const pend = (await q(`select count(*)::int n from mova.fila f where f.estado in ('PENDENTE','PROCESSANDO') and f.carga->>'grupoId' in (${CONVERSAS})`, [organizacaoId, unidadeId])).rows[0].n;
      const porTipo = {};
      for (const i of itens) porTipo[i.tipo] = (porTipo[i.tipo] ?? 0) + 1;
      return { total: itens.length, porTipo, pendentes: pend, itens: itens.map((i) => ({ ...i, reprocessavel: i.tipo === "FALHA_LEITURA" && i.estado === "CONCLUIDO" })) };
    },
    /** Falhas da FILA restritas às conversas da unidade (antes: todas as conversas). */
    async falhasDaFila({ organizacaoId, unidadeId, limite = 50 }) {
      return (await q(`select f.evento_id as "eventoId", f.tentativas, f.ultimo_erro as "ultimoErro", f.atualizado_em as em from mova.fila f
         where f.estado = 'FALHOU' and f.carga->>'grupoId' in (${CONVERSAS}) order by f.atualizado_em desc limit $3`, [organizacaoId, unidadeId, limite])).rows;
    },
    /** O evento está em falha na fila e é de conversa que atende a unidade? */
    async falhaDaFilaNoEscopo({ organizacaoId, unidadeId, eventoId }) {
      return (await q(`select 1 from mova.fila f where f.evento_id = $3 and f.estado = 'FALHOU' and f.carga->>'grupoId' in (${CONVERSAS})`, [organizacaoId, unidadeId, eventoId])).rowCount === 1;
    },
    async caixaDeEntrada({ organizacaoId, unidadeId, limite = 100 }) {
      const daUnidade = await q(`${SQL} where exists (select 1 from mova.decisao x where x.evento_id = e.evento_id and x.organizacao_id = $1 and x.unidade_id = $2)
                                 order by e.recebido_em desc limit $3`, [organizacaoId, unidadeId, limite]);
      const semUnidade = await q(`${SQL} where e.grupo_jid in (select grupo_jid from mova.grupo_unidade where organizacao_id = $1 and unidade_id = $2)
                                   and not exists (select 1 from mova.decisao x where x.evento_id = e.evento_id and x.unidade_id is not null)
                                   and exists (select 1 from mova.mensagem_pendente m where m.evento_id = e.evento_id and m.resolvida_em is null)
                                 order by e.recebido_em desc limit $3`, [organizacaoId, unidadeId, limite]);
      return { itens: daUnidade.rows.map(item), aguardandoUnidade: semUnidade.rows.map(item) };
    },
    /** Item da Caixa ligado a UMA proposta (da unidade). */
    async proposta({ organizacaoId, unidadeId, id }) {
      const r = await q(`${SQL} where p.id = $1 and p.organizacao_id = $2 and p.unidade_id = $3`, [id, organizacaoId, unidadeId]);
      if (!r.rows[0]) return null;
      const aprov = (await q("select acao, usuario_id as \"usuarioId\", motivo, em from mova.aprovacao where proposta_id = $1 order by seq", [id])).rows;
      const p = (await q("select versao, dados from mova.proposta where id = $1", [id])).rows[0];
      return { ...item(r.rows[0]), versao: p.versao, comando: p.dados.comando ?? null, categoriaRevisada: p.dados.categoriaRevisada ?? null, aprovacoes: aprov };
    },
    async documento({ organizacaoId, unidadeId, eventoId }) {
      const r = await q(`${SQL} where e.evento_id = $1 and exists (select 1 from mova.decisao x where x.evento_id = e.evento_id and x.organizacao_id = $2 and x.unidade_id = $3)`, [eventoId, organizacaoId, unidadeId]);
      return r.rows[0] ? item(r.rows[0]) : null;
    },
    async historico({ organizacaoId, unidadeId, limite = 200 }) {
      return (await q("select evento_id as \"eventoId\", decisao, motivo, proposta_id as \"propostaId\", sinais_injecao as \"sinaisDeInjecao\", em from mova.decisao where organizacao_id = $1 and unidade_id = $2 order by seq desc limit $3", [organizacaoId, unidadeId, limite])).rows;
    },
  });
}

/**
 * 25/11 — TITULAR DA FILA numa troca de instância (deploy sem interrupção do Render: a instância antiga segue viva ~2 min
 * depois da nova). Cada processo marca as próprias conexões com `application_name = mova-worker:<instante da subida>`; antes de
 * pegar mensagens, o worker confere em pg_stat_activity se existe uma instância MAIS NOVA conectada ao banco do MOVA. Se existe,
 * ele para de pegar (o que já pegou termina normalmente: cada mensagem continua sendo processada uma única vez, pelo lease).
 * Sem infraestrutura nova e sem migração. Falha na conferência = comportamento anterior (continua pegando).
 */
export const NOME_DA_CONEXAO_DO_WORKER = "mova-worker";
export function criarTitularPorGeracao({ pool, geracao, intervaloMs = 5000, relogio = () => Date.now(), registrar = () => {} }) {
  if (!Number.isInteger(geracao) || geracao <= 0) throw new TypeError("titular exige a geração (instante da subida) da instância");
  let conferidoEm = -Infinity; let titular = true; let avisado = false;
  return async function ehTitular() {
    if (relogio() - conferidoEm < intervaloMs) return titular;
    conferidoEm = relogio();
    try {
      const r = await pool.query(`select coalesce(max(substring(application_name from '^${NOME_DA_CONEXAO_DO_WORKER}:([0-9]{13})$')::bigint), 0) as g
                                    from pg_stat_activity where datname = current_database() and application_name like '${NOME_DA_CONEXAO_DO_WORKER}:%'`);
      const maisNova = Number(r.rows[0]?.g ?? 0);
      titular = !(maisNova > geracao);
      if (!titular && !avisado) { avisado = true; registrar({ tipo: "MOVA_WORKER_SUBSTITUIDO", geracao, geracaoNova: maisNova }); }
      if (titular && avisado) { avisado = false; registrar({ tipo: "MOVA_WORKER_RETOMOU", geracao }); } // a nova caiu: esta volta a atender
    } catch { titular = true; }
    return titular;
  };
}
