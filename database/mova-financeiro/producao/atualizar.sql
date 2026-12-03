-- MOVA — ATUALIZAÇÃO do schema `mova` em PRODUÇÃO (gerado por backend/scripts/mova/pacoteProducao.mjs; NÃO editar à mão).
-- Aplicar como `postgres` numa ÚNICA transação, só com autorização específica. Qualquer falha desfaz tudo.
-- Já instaladas (conferidas por nome e sha256): 0001_mova_fundacao.sql, 0002_mova_operacao.sql, 0003_mova_homologacao_privada.sql, 0004_mova_controle_orcamento.sql, 0005_mova_grupos_reais.sql, 0006_mova_politica_resposta.sql, 0007_mova_autonomia_operacoes.sql, 0008_mova_entregadores_automacoes.sql, 0009_mova_baixa_documental.sql, 0010_mova_despesa_documental.sql, 0011_mova_entregadores_rotina.sql, 0012_mova_juros_documental.sql, 0013_mova_entregadores_cadastro.sql, 0014_mova_unidade_sem_grupo.sql, 0015_mova_pagadores_multiunidade.sql, 0016_mova_avisos_entregadores.sql, 0017_mova_conversa_contexto.sql, 0018_mova_orcamento_renovavel.sql, 0020_mova_core_propostas.sql, 0022_mova_orcamento_uso.sql, 0023_mova_politica_sangria.sql, 0024_mova_grupo_multiempresa.sql, 0025_mova_contas_relatadas_intercompany_avisos.sql, 0026_mova_entregador_notificacoes_pagamento.sql, 0027_mova_correcao_de_conta.sql, 0028_mova_fila_prioridade_limites.sql, 0029_mova_identidade_fiscal.sql
-- Novas: 0032_mova_fechamento_saipos_persistente.sql

do $$ begin
  if not exists (select 1 from pg_namespace where nspname = 'mova') then raise exception 'MOVA atualização: schema mova não existe — nada foi feito'; end if;
  if coalesce((select shobj_description(d.oid, 'pg_database') from pg_database d where d.datname = current_database()), '') like 'MOVA\_HOMOLOGACAO:%' then
    raise exception 'MOVA atualização: banco de HOMOLOGAÇÃO — nada foi feito';
  end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0001_mova_fundacao.sql' and sha256 = '1d4c349167cd023012a2878421a69785b2eeb7da56c6f08d10615e4e3d9180d8') then raise exception 'MOVA atualização: 0001_mova_fundacao.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0002_mova_operacao.sql' and sha256 = '5cdb1d34ae6435ea44d5bc8c36b93e9cf91ebb56e5d62396546f02ed0f5c1e0f') then raise exception 'MOVA atualização: 0002_mova_operacao.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0003_mova_homologacao_privada.sql' and sha256 = '9b090ae2228c673e7fcae0b4dd976e78641d1e580b1cbb6b64c72876d3697ed3') then raise exception 'MOVA atualização: 0003_mova_homologacao_privada.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0004_mova_controle_orcamento.sql' and sha256 = 'd8e3065c8d6603b5707b4b6399c014cfdd665cf13e77f6876fedbc1c135c0c00') then raise exception 'MOVA atualização: 0004_mova_controle_orcamento.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0005_mova_grupos_reais.sql' and sha256 = '2f16af94be7e7c0914fb2550465c6629470257b8aba1580c992e980dbc80a47d') then raise exception 'MOVA atualização: 0005_mova_grupos_reais.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0006_mova_politica_resposta.sql' and sha256 = '1ecdc2f473854479b10487eddb1d1d842683ff3d0cf63d486764a46818261113') then raise exception 'MOVA atualização: 0006_mova_politica_resposta.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0007_mova_autonomia_operacoes.sql' and sha256 = 'cb13d733182446a34947d1b781430af21f654d5bb0f62309aa3a568ae8f1979d') then raise exception 'MOVA atualização: 0007_mova_autonomia_operacoes.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0008_mova_entregadores_automacoes.sql' and sha256 = 'e66e9c662dbfd1c7ddd60092ff5cab082fa7dc230ca08da2524b46821feb6182') then raise exception 'MOVA atualização: 0008_mova_entregadores_automacoes.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0009_mova_baixa_documental.sql' and sha256 = 'b690cafc5aedd8e5bc553ca886690de5d6e61bc88b0f3c95881a725b9a3f2754') then raise exception 'MOVA atualização: 0009_mova_baixa_documental.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0010_mova_despesa_documental.sql' and sha256 = 'f3aab5fe0574e86779b873e263551ebb8577049e3c0d3f3b58e753b8f731673c') then raise exception 'MOVA atualização: 0010_mova_despesa_documental.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0011_mova_entregadores_rotina.sql' and sha256 = 'ff74849e1f40ea2f799ee3c8a5a5be8562bfebf9ecdbde59d6c9e24c3d2ee0ca') then raise exception 'MOVA atualização: 0011_mova_entregadores_rotina.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0012_mova_juros_documental.sql' and sha256 = 'eff9660cdfe1a5a1d969eb3a75e709b5d486a4df6d6e6bcd0555ee9cc8780bba') then raise exception 'MOVA atualização: 0012_mova_juros_documental.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0013_mova_entregadores_cadastro.sql' and sha256 = '6a4f9f8b4214a03602fa74ad573485a29a69056386882a6597310b71614dea3d') then raise exception 'MOVA atualização: 0013_mova_entregadores_cadastro.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0014_mova_unidade_sem_grupo.sql' and sha256 = '8c7631710233123f85a0c1cb2752dcbb115606be299269e68bb9294f631e203b') then raise exception 'MOVA atualização: 0014_mova_unidade_sem_grupo.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0015_mova_pagadores_multiunidade.sql' and sha256 = 'cbcd5e4421952a876fcd0b22ad8c0af582d757096baf3aface6ad43aefea5a96') then raise exception 'MOVA atualização: 0015_mova_pagadores_multiunidade.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0016_mova_avisos_entregadores.sql' and sha256 = '76b39b7b74f4b4284b87a07c52cc4a3761fe7f5f49b6950a44587f8a93c377dc') then raise exception 'MOVA atualização: 0016_mova_avisos_entregadores.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0017_mova_conversa_contexto.sql' and sha256 = 'b4950c5592e7e19a53fa2916e5b368272ea7712d4137799479349ec096eb9b69') then raise exception 'MOVA atualização: 0017_mova_conversa_contexto.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0018_mova_orcamento_renovavel.sql' and sha256 = '34c8aa11626450c39523155a0a5ed0b55dc60cf381aceb064c5d1a60371d0a87') then raise exception 'MOVA atualização: 0018_mova_orcamento_renovavel.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0020_mova_core_propostas.sql' and sha256 = '1b7bd5f36f302ec80af081f9f0a2c383ad4c4764d21315ec9967f6313f4a8bd8') then raise exception 'MOVA atualização: 0020_mova_core_propostas.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0022_mova_orcamento_uso.sql' and sha256 = '5bb150ede6656e4da81669299e1bc8dd61c0409cf53617f125498e4e71f758b9') then raise exception 'MOVA atualização: 0022_mova_orcamento_uso.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0023_mova_politica_sangria.sql' and sha256 = '7855261f01a9363397032937ea2dbf6cfb62a5f6cabedc2a5ffcda346c513631') then raise exception 'MOVA atualização: 0023_mova_politica_sangria.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0024_mova_grupo_multiempresa.sql' and sha256 = '441327e033f00fa8a032da0be652c747f45b509ebc3199ba0167a2ba4eff9c47') then raise exception 'MOVA atualização: 0024_mova_grupo_multiempresa.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0025_mova_contas_relatadas_intercompany_avisos.sql' and sha256 = '3cbc7d7db7c79e6e159d309a950aa66071f2346dc4205538addfa81bd690209a') then raise exception 'MOVA atualização: 0025_mova_contas_relatadas_intercompany_avisos.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0026_mova_entregador_notificacoes_pagamento.sql' and sha256 = '287bd901d7f3fc90c826a9d1832b7091cd2d6ca22845b90184cda4802cac3fee') then raise exception 'MOVA atualização: 0026_mova_entregador_notificacoes_pagamento.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0027_mova_correcao_de_conta.sql' and sha256 = '8ddbc8f660fc14f7753b1eb1bf45f4675e8cc35d1161109a5ffe109a074e7f35') then raise exception 'MOVA atualização: 0027_mova_correcao_de_conta.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0028_mova_fila_prioridade_limites.sql' and sha256 = 'c397d9bae61f1c66eb69220371d349754f3e61bd6fef5688746064af7cf39eae') then raise exception 'MOVA atualização: 0028_mova_fila_prioridade_limites.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if not exists (select 1 from mova.mova_migracao where nome = '0029_mova_identidade_fiscal.sql' and sha256 = '0332e3af98d7c7cd48ae96936383fc1b31c67c728ab08caa3419386cb05323d5') then raise exception 'MOVA atualização: 0029_mova_identidade_fiscal.sql ausente ou com outro conteúdo — nada foi feito'; end if;
  if exists (select 1 from mova.mova_migracao where nome = '0032_mova_fechamento_saipos_persistente.sql') then raise exception 'MOVA atualização: 0032_mova_fechamento_saipos_persistente.sql já aplicada — nada foi feito'; end if;
end $$;

-- ------------------------------------------------------------------------- 0032_mova_fechamento_saipos_persistente.sql (arquivo c79d37bd71d75e9eafaa128fc6d427530148bd29dcd0a770a02802d92c66c6dd)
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
insert into mova.mova_migracao (nome, sha256) values ('0032_mova_fechamento_saipos_persistente.sql', 'c79d37bd71d75e9eafaa128fc6d427530148bd29dcd0a770a02802d92c66c6dd');
