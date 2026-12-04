-- MOVA (03/12/2026): ROTINA DO FECHAMENTO SAIPOS POR IMAGENS — estado PERSISTENTE (sobrevive a reinício, deploy e falha).
--
-- Reaproveita o que o MOVA já guarda (nada é duplicado):
--   mova.evento     a mensagem (grupo, id da mensagem, participante, hora)       → fechamento_leitura.evento_id (FK)
--   mova.evidencia  a imagem privada (bytes no schema mova, sem URL pública)      → fechamento_leitura.evidencia_sha256 (FK)
--   mova.fila       tentativas, falha, retomada e exclusividade por evento (lease) — inalterada
--   mova.resposta   a mensagem consolidada (caixa de saída; SUPRIMIDA = modo observação, nunca enviada) → versão.resposta_id (FK)
-- Novas (só o que não existia):
--   fechamento_leitura         UMA linha por imagem: hash, situação, sessão (data × frente), dados extraídos, campos ilegíveis,
--                              complemento de outra imagem. Imutável (sem UPDATE para o app): a correção é outra imagem.
--   fechamento_sessao          estado atual de cada sessão de caixa (grupo × data × frente): versões lida/registrada/respondida,
--                              tentativas e último erro do registro, vínculos com o Financeiro (fechamento, envelope, sangria).
--   fechamento_sessao_versao   histórico append-only: cada composição registrada (eventos, efeito no Financeiro, vínculos) e a
--                              confirmação enfileirada para ela.
-- Idempotência garantida pelo banco: uma leitura por mensagem e por hash de imagem no grupo; uma confirmação por versão (a resposta
-- é inserida na MESMA transação que marca a versão respondida, com a sessão travada).
-- Sem DELETE para o app. Aditiva e reversível (recuperacao/reverter-0032.sql). Não altera nenhum dado existente.

create table mova.fechamento_leitura (
  evento_id         text primary key references mova.evento(evento_id),
  grupo_jid         text not null,
  organizacao_id    uuid not null,
  unidade_id        uuid not null,
  mensagem_id       text not null,
  participante_jid  text not null,
  hash_imagem       text check (hash_imagem is null or hash_imagem ~ '^[0-9a-f]{64}$'),
  evidencia_sha256  text references mova.evidencia(sha256),
  recebido_em       timestamptz not null,
  situacao          text not null check (situacao in ('LIDA', 'NAO_E_FECHAMENTO', 'ILEGIVEL', 'INCOMPLETA_SEM_CABECALHO')),
  data_caixa        date,
  caixa             text check (caixa is null or length(caixa) between 1 and 40),
  leitura           jsonb,
  leitura_parcial   jsonb,
  ilegiveis         jsonb not null default '[]'::jsonb check (jsonb_typeof(ilegiveis) = 'array'),
  complemento_de    text references mova.fechamento_leitura(evento_id),
  criada_em         timestamptz not null default now(),
  unique (grupo_jid, mensagem_id),
  check ((situacao = 'LIDA') = (data_caixa is not null and caixa is not null and leitura is not null)),
  check (complemento_de is null or situacao = 'LIDA')
);
create unique index fechamento_leitura_hash_no_grupo on mova.fechamento_leitura (grupo_jid, hash_imagem) where hash_imagem is not null;
create index fechamento_leitura_sessao on mova.fechamento_leitura (grupo_jid, data_caixa, caixa, recebido_em) where situacao = 'LIDA';
create index fechamento_leitura_participante on mova.fechamento_leitura (grupo_jid, participante_jid, recebido_em desc) where situacao = 'LIDA';

create table mova.fechamento_sessao (
  id                   uuid primary key default gen_random_uuid(),
  grupo_jid            text not null,
  organizacao_id       uuid not null,
  unidade_id           uuid not null,
  data_caixa           date not null,
  caixa                text not null check (length(caixa) between 1 and 40),
  leituras             integer not null default 0 check (leituras >= 0),        -- imagens LIDAS que compõem a sessão
  versao_registrada    integer not null default 0 check (versao_registrada >= 0), -- composição (nº de leituras) já gravada no Financeiro
  versao_respondida    integer check (versao_respondida is null or versao_respondida > 0),
  estado               text not null default 'ABERTA' check (estado in ('ABERTA', 'REGISTRADA', 'FALHA_REGISTRO', 'MANUAL_EXISTENTE')),
  tentativas_registro  integer not null default 0 check (tentativas_registro >= 0),
  ultimo_erro          text check (ultimo_erro is null or length(ultimo_erro) <= 120),
  fechamento_id        uuid,
  envelope_id          uuid,
  sangria_id           uuid,
  criada_em            timestamptz not null default now(),
  atualizada_em        timestamptz not null default now(),
  unique (grupo_jid, data_caixa, caixa)
);
create index fechamento_sessao_pendente on mova.fechamento_sessao (grupo_jid)
  where versao_respondida is null or versao_respondida < leituras or versao_registrada < leituras;

create table mova.fechamento_sessao_versao (
  sessao_id        uuid not null references mova.fechamento_sessao(id),
  versao           integer not null check (versao > 0),
  eventos          text[] not null check (cardinality(eventos) between 1 and 20),
  efeito           text check (efeito is null or efeito in ('CRIADO', 'ATUALIZADO', 'REPETIDO', 'FECHAMENTO_MANUAL_EXISTENTE')),
  fechamento_id    uuid,
  envelope_id      uuid,
  sangria_id       uuid,
  registrada_em    timestamptz,
  resposta_id      uuid references mova.resposta(id),
  confirmacao      text check (confirmacao is null or confirmacao in ('ENFILEIRADA', 'OBSERVACAO', 'ENVIADA_DIRETO')),
  confirmada_em    timestamptz,
  criada_em        timestamptz not null default now(),
  primary key (sessao_id, versao),
  check ((confirmacao is null) = (confirmada_em is null))
);

grant select, insert on mova.fechamento_leitura, mova.fechamento_sessao, mova.fechamento_sessao_versao to mova_app;
grant update (leituras, versao_registrada, versao_respondida, estado, tentativas_registro, ultimo_erro, fechamento_id, envelope_id, sangria_id, atualizada_em)
  on mova.fechamento_sessao to mova_app;
grant update (efeito, fechamento_id, envelope_id, sangria_id, registrada_em, resposta_id, confirmacao, confirmada_em) on mova.fechamento_sessao_versao to mova_app;
