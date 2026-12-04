// Financeiro 3.0 — estado PERSISTENTE da rotina do fechamento SAIPOS por imagens (migração 0032). Mesmo contrato do armazenamento
// em memória (aplicacao/fechamentoSaipos.js), agora no schema `mova`: sobrevive a reinício, deploy e falha no meio do processamento.
//   · leitura: uma por mensagem e uma por hash de imagem no grupo (o banco recusa a segunda) — imutável;
//   · sessão (grupo × data × frente): versões lida/registrada/respondida, tentativas e último erro, vínculos com o Financeiro;
//   · histórico append-only das versões registradas e da confirmação de cada uma;
//   · confirmação: inserida na caixa de saída do MOVA (mova.resposta) na MESMA transação que marca a versão respondida, com a
//     sessão travada — nunca duas mensagens para a mesma versão, mesmo com dois processos ou um reinício no meio.
// Modo OBSERVACAO (padrão): a confirmação fica SUPRIMIDA (registrada, nunca enviada ao grupo). Modo GRUPO: PENDENTE (o envio
// segue o caminho normal da caixa de saída). As imagens ficam em mova.evidencia (privadas); aqui só o hash e a referência.
import { ErroTransitorio } from "../gateway/fila.js";
import { ehFalhaDeConexao } from "./postgres.js";

const MODOS = new Set(["OBSERVACAO", "GRUPO"]);
const iso = (d) => (d instanceof Date ? d.toISOString() : d);
// datas sempre como texto do banco (data_caixa::text): nunca convertidas pelo fuso do processo
const dataIso = (d) => d;

function linhaLeitura(r) {
  return {
    eventoId: r.evento_id, grupoId: r.grupo_jid, organizacaoId: r.organizacao_id, unidadeId: r.unidade_id, mensagemId: r.mensagem_id,
    participanteId: r.participante_jid, hashImagem: r.hash_imagem, evidencia: r.evidencia_sha256, recebidoEm: iso(r.recebido_em), situacao: r.situacao,
    data: r.data_caixa ? dataIso(r.data_caixa) : null, caixa: r.caixa, leitura: r.leitura, leituraParcial: r.leitura_parcial, ilegiveis: r.ilegiveis ?? [],
    complementoDe: r.complemento_de, complementoPorTempo: Boolean(r.complemento_de),
  };
}

function linhaSessao(r) {
  return {
    id: r.id, grupoId: r.grupo_jid, data: dataIso(r.data_caixa), caixa: r.caixa, leituras: r.leituras, versaoRegistrada: r.versao_registrada,
    versaoRespondida: r.versao_respondida, estado: r.estado, tentativasRegistro: r.tentativas_registro, ultimoErro: r.ultimo_erro,
    fechamentoId: r.fechamento_id, envelopeId: r.envelope_id, sangriaId: r.sangria_id,
  };
}

export function criarLeiturasFechamentoPostgres({ pool, modo = "OBSERVACAO" }) {
  if (!pool) throw new TypeError("fechamento SAIPOS (PostgreSQL): pool ausente");
  if (!MODOS.has(modo)) throw new TypeError("fechamento SAIPOS (PostgreSQL): modo deve ser OBSERVACAO ou GRUPO");
  const transitorio = (e) => { if (ehFalhaDeConexao(e)) throw new ErroTransitorio("BANCO_INDISPONIVEL"); throw e; };
  const q = (sql, p) => pool.query(sql, p).catch(transitorio);
  async function emTx(fn) {
    let c;
    try { c = await pool.connect(); } catch (e) { transitorio(e); }
    try {
      await c.query("begin");
      const r = await fn((sql, p) => c.query(sql, p));
      await c.query("commit");
      return r;
    } catch (e) {
      await c.query("rollback").catch(() => {});
      return transitorio(e);
    } finally { c.release(); }
  }
  let existe = null;

  return Object.freeze({
    persistente: true,
    modo,
    /** A 0032 está aplicada? Sem ela a rotina não lê nem registra nada (nunca cai para a memória). */
    async disponivel() {
      if (existe === true) return true;
      existe = (await q("select to_regclass('mova.fechamento_sessao_versao') is not null as ok")).rows[0].ok;
      return existe;
    },
    /** A leitura desta mensagem (retomada) ou, se outra mensagem, a da MESMA imagem no grupo (repetida). */
    async buscar({ grupoId, mensagemId, hashImagem }) {
      const r = await q(`select *, data_caixa::text as data_caixa from mova.fechamento_leitura where grupo_jid = $1 and (mensagem_id = $2 or ($3::text is not null and hash_imagem = $3))
                         order by (mensagem_id = $2) desc limit 1`, [grupoId, mensagemId, hashImagem]);
      return r.rows[0] ? linhaLeitura(r.rows[0]) : null;
    },
    /** Guarda a leitura e, se LIDA, abre/atualiza a sessão — uma transação. Repetida (mensagem ou hash) ⇒ { nova: false }, nada muda. */
    async guardar(l) {
      return emTx(async (tx) => {
        const ins = await tx(`insert into mova.fechamento_leitura (evento_id, grupo_jid, organizacao_id, unidade_id, mensagem_id, participante_jid, hash_imagem, evidencia_sha256,
                                recebido_em, situacao, data_caixa, caixa, leitura, leitura_parcial, ilegiveis, complemento_de)
                              values ($1,$2,$3,$4,$5,$6,$7,(select sha256 from mova.evidencia where sha256 = $7),$8,$9,$10,$11,$12,$13,$14,$15)
                              on conflict do nothing returning evento_id`,
        [l.eventoId, l.grupoId, l.organizacaoId, l.unidadeId, l.mensagemId, l.participanteId, l.hashImagem ?? null, l.recebidoEm, l.situacao,
          l.data ?? null, l.caixa ?? null, l.leitura ? JSON.stringify(l.leitura) : null, l.leituraParcial ? JSON.stringify(l.leituraParcial) : null,
          JSON.stringify(l.ilegiveis ?? []), l.complementoDe ?? null]);
        if (!ins.rowCount) return { nova: false };
        if (l.situacao === "LIDA") {
          await tx(`insert into mova.fechamento_sessao (grupo_jid, organizacao_id, unidade_id, data_caixa, caixa, leituras) values ($1,$2,$3,$4,$5,1)
                    on conflict (grupo_jid, data_caixa, caixa) do update set leituras = mova.fechamento_sessao.leituras + 1, atualizada_em = now()`,
          [l.grupoId, l.organizacaoId, l.unidadeId, l.data, l.caixa]);
        }
        return { nova: true };
      });
    },
    async daSessao({ grupoId, data, caixa }) {
      return (await q(`select *, data_caixa::text as data_caixa from mova.fechamento_leitura where grupo_jid = $1 and data_caixa = $2 and caixa = $3 and situacao = 'LIDA' order by recebido_em, criada_em, evento_id`,
        [grupoId, data, caixa])).rows.map(linhaLeitura);
    },
    async ultimaDoParticipante({ grupoId, participanteId, desde }) {
      const r = await q(`select *, data_caixa::text as data_caixa from mova.fechamento_leitura where grupo_jid = $1 and participante_jid = $2 and situacao = 'LIDA' and recebido_em >= $3
                         order by recebido_em desc, criada_em desc limit 1`, [grupoId, participanteId, desde]);
      return r.rows[0] ? linhaLeitura(r.rows[0]) : null;
    },
    /** Só as sessões com algo a fazer: leitura não gravada no Financeiro ou versão ainda não confirmada. */
    async sessoesAbertas({ grupoId }) {
      return (await q(`select data_caixa::text as data_caixa, caixa, versao_registrada < leituras as pendente from mova.fechamento_sessao
                       where grupo_jid = $1 and (versao_respondida is null or versao_respondida < leituras or versao_registrada < leituras)
                       order by data_caixa, caixa limit 200`, [grupoId])).rows.map((r) => ({ data: dataIso(r.data_caixa), caixa: r.caixa, pendenteRegistro: r.pendente }));
    },
    /**
     * Exclusão mútua por sessão entre processos (trava consultiva do PostgreSQL, presa a uma conexão): duas imagens da mesma sessão
     * nunca gravam no Financeiro ao mesmo tempo. Se o processo cair, a conexão cai e a trava é solta pelo próprio banco.
     */
    async comSessao({ grupoId, data, caixa }, fn) {
      let c;
      try { c = await pool.connect(); } catch (e) { transitorio(e); }
      const chave = `mova.fechamento_saipos|${grupoId}|${data}|${caixa}`;
      try {
        await c.query("select pg_advisory_lock(hashtextextended($1, 0))", [chave]).catch(transitorio);
        try { return await fn(); } finally { await c.query("select pg_advisory_unlock(hashtextextended($1, 0))", [chave]).catch(() => {}); }
      } finally { c.release(); }
    },
    /** Histórico: o efeito da PRIMEIRA gravação da versão fica (as regravações idempotentes da varredura não o apagam). */
    async registrarVersao({ grupoId, data, caixa, versao, eventos, registro }) {
      await emTx(async (tx) => {
        const s = (await tx("select id from mova.fechamento_sessao where grupo_jid = $1 and data_caixa = $2 and caixa = $3 for update", [grupoId, data, caixa])).rows[0];
        if (!s) throw new Error("fechamento SAIPOS: sessão inexistente");
        const r = registro ?? {};
        await tx(`insert into mova.fechamento_sessao_versao (sessao_id, versao, eventos, efeito, fechamento_id, envelope_id, sangria_id, registrada_em) values ($1,$2,$3,$4,$5,$6,$7, now())
                  on conflict (sessao_id, versao) do update set efeito = coalesce(mova.fechamento_sessao_versao.efeito, excluded.efeito),
                    fechamento_id = coalesce(mova.fechamento_sessao_versao.fechamento_id, excluded.fechamento_id), envelope_id = coalesce(mova.fechamento_sessao_versao.envelope_id, excluded.envelope_id),
                    sangria_id = coalesce(mova.fechamento_sessao_versao.sangria_id, excluded.sangria_id), registrada_em = coalesce(mova.fechamento_sessao_versao.registrada_em, now())`,
        [s.id, versao, eventos, r.efeito ?? null, r.fechamentoId ?? null, r.envelopeId ?? null, r.sangriaId ?? null]);
        await tx(`update mova.fechamento_sessao set versao_registrada = greatest(versao_registrada, $2), ultimo_erro = null,
                    estado = case when $3::text = 'FECHAMENTO_MANUAL_EXISTENTE' then 'MANUAL_EXISTENTE' else 'REGISTRADA' end,
                    fechamento_id = coalesce($4, fechamento_id), envelope_id = coalesce($5, envelope_id), sangria_id = coalesce($6, sangria_id), atualizada_em = now()
                  where id = $1`, [s.id, versao, r.efeito ?? null, r.fechamentoId ?? null, r.envelopeId ?? null, r.sangriaId ?? null]);
      });
    },
    async falhaRegistro({ grupoId, data, caixa, codigo }) {
      await q(`update mova.fechamento_sessao set tentativas_registro = tentativas_registro + 1, ultimo_erro = $4,
                 estado = case when versao_registrada < leituras then 'FALHA_REGISTRO' else estado end, atualizada_em = now()
               where grupo_jid = $1 and data_caixa = $2 and caixa = $3`, [grupoId, data, caixa, String(codigo ?? "ERRO").slice(0, 120)]);
    },
    async ultimaVersaoRespondida({ grupoId, data, caixa }) {
      return (await q("select versao_respondida from mova.fechamento_sessao where grupo_jid = $1 and data_caixa = $2 and caixa = $3", [grupoId, data, caixa])).rows[0]?.versao_respondida ?? null;
    },
    /** UMA confirmação por versão, atômica: sessão travada; já respondida ⇒ nada; senão a resposta entra na caixa de saída e a versão é marcada. */
    async confirmarVersao({ grupoId, data, caixa, versao, versaoRegistro = null, texto, eventoId = null, organizacaoId = null, unidadeId = null }) {
      return emTx(async (tx) => {
        const s = (await tx("select id, versao_respondida from mova.fechamento_sessao where grupo_jid = $1 and data_caixa = $2 and caixa = $3 for update", [grupoId, data, caixa])).rows[0];
        if (!s) throw new Error("fechamento SAIPOS: sessão inexistente");
        if (s.versao_respondida !== null && s.versao_respondida >= versao) return { duplicada: true };
        const estado = modo === "GRUPO" ? "PENDENTE" : "SUPRIMIDA";
        const resposta = (await tx(`insert into mova.resposta (grupo_jid, evento_id, texto, estado, categoria, organizacao_id, unidade_id) values ($1,$2,$3,$4,'ACOMPANHAMENTO',$5,$6) returning id`,
          [grupoId, eventoId, texto, estado, organizacaoId, unidadeId])).rows[0].id;
        await tx("update mova.fechamento_sessao set versao_respondida = $2, atualizada_em = now() where id = $1", [s.id, versao]);
        const confirmacao = modo === "GRUPO" ? "ENFILEIRADA" : "OBSERVACAO";
        await tx(`update mova.fechamento_sessao_versao set resposta_id = $3, confirmacao = $4, confirmada_em = now()
                  where sessao_id = $1 and versao = coalesce($2, (select max(versao) from mova.fechamento_sessao_versao where sessao_id = $1))`, [s.id, versaoRegistro, resposta, confirmacao]);
        return { duplicada: false, confirmacao, respostaId: resposta };
      });
    },
    async sessao({ grupoId, data, caixa }) {
      const r = (await q("select *, data_caixa::text as data_caixa from mova.fechamento_sessao where grupo_jid = $1 and data_caixa = $2 and caixa = $3", [grupoId, data, caixa])).rows[0];
      return r ? linhaSessao(r) : null;
    },
    async versoes({ grupoId, data, caixa }) {
      return (await q(`select v.* from mova.fechamento_sessao_versao v join mova.fechamento_sessao s on s.id = v.sessao_id
                       where s.grupo_jid = $1 and s.data_caixa = $2 and s.caixa = $3 order by v.versao`, [grupoId, data, caixa])).rows.map((r) => ({
        versao: r.versao, eventos: r.eventos, efeito: r.efeito, fechamentoId: r.fechamento_id, envelopeId: r.envelope_id, sangriaId: r.sangria_id,
        respostaId: r.resposta_id, confirmacao: r.confirmacao, registradaEm: iso(r.registrada_em), confirmadaEm: iso(r.confirmada_em),
      }));
    },
  });
}
