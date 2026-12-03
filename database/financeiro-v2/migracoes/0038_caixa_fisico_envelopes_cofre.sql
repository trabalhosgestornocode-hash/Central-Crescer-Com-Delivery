-- =====================================================================================================================
-- Financeiro v2 — migração 0038: DINHEIRO FÍSICO — ENVELOPE DIÁRIO, CONFERÊNCIA, COFRE E DEPÓSITOS (Financeiro 3.0, Frente B)
--
-- PROPOSTA. Espelho de aplicacao/caixaFisico.js e dominio/caixaFisico.js. NÃO aplicada em nenhum ambiente de produção.
--
-- O que muda (e o que NÃO muda):
--   * fv2_envelope_caixa: um por dia × frente de caixa. Declarado = dinheiro contado − fundo fixo (o fundo nunca é receita).
--     Conferido = o que a gerência contou fisicamente (só ele entra no saldo confirmado do cofre).
--   * fv2_sangria_caixa: cada retirada da frente de caixa, com destino PENDENTE até ser classificada (só vínculos; nunca despesa nova).
--   * fv2_movimento_cofre: DEPÓSITO (em trânsito até o comprovante) e PAGAMENTO_EM_ESPECIE, cada um com as alocações por envelope.
--     Pagamento de conta existente REFERENCIA a liquidação feita pelo motor oficial de baixa (liquidacao_id único): nunca despesa nova.
--   * Nada disso é receita, despesa ou lançamento: é patrimonial e fica FORA da DRE. Nenhuma tabela existente é alterada (só o
--     catálogo de ações e fv2_tabela_do_tipo ganham os itens novos).
--   * Ação nova financeiro_v2.conferir_caixa_fisico (MIGRAÇÃO RESTRITIVA: nenhuma concessão existente a recebe).
--   * Fundo fixo com vigência por frente: fica na configuração da unidade (coluna extras), sem coluna nova.
--   * Mesmas proteções das demais tabelas: escopo por empresa/unidade (RLS), sem exclusão, versão e histórico obrigatórios.
-- =====================================================================================================================

-- 1) Catálogo do banco.
alter table fv2_concessao drop constraint fv2_concessao_acoes_lista;
alter table fv2_concessao add constraint fv2_concessao_acoes_lista check (acoes <@ '["financeiro_v2.ver", "financeiro_v2.registrar",
  "financeiro_v2.corrigir", "financeiro_v2.cancelar", "financeiro_v2.conciliar", "financeiro_v2.fechar", "financeiro_v2.homologar",
  "financeiro_v2.revisar", "financeiro_v2.configurar", "financeiro_v2.importar", "financeiro_v2.conceder", "financeiro_v2.documentos",
  "financeiro_v2.aprovar", "financeiro_v2.aplicar", "financeiro_v2.revogar", "financeiro_v2.confirmar_importacao",
  "financeiro_v2.reabrir", "financeiro_v2.reclassificar", "financeiro_v2.enviar_documento", "financeiro_v2.vincular_pagamento",
  "financeiro_v2.baixar_por_comprovante", "financeiro_v2.registrar_obrigacao", "financeiro_v2.registrar_juros",
  "financeiro_v2.prestar_sangria", "financeiro_v2.registrar_conta_parcelada", "financeiro_v2.registrar_intercompany",
  "financeiro_v2.registrar_emprestimo", "financeiro_v2.corrigir_conta_a_pagar", "financeiro_v2.reclassificar_conta_a_pagar",
  "financeiro_v2.ajustar_conta_a_pagar", "financeiro_v2.mover_competencia_conta_a_pagar", "financeiro_v2.cancelar_conta_a_pagar",
  "financeiro_v2.conferir_caixa_fisico"]'::jsonb);

-- 2) Envelope diário.
create table fv2_envelope_caixa (
  seq                bigint generated always as identity,
  id                 uuid not null primary key,
  organizacao_id     uuid not null,
  unidade_id         uuid not null,
  versao             integer not null check (versao >= 1),
  criado_em          timestamptz not null,
  criado_por         uuid not null,
  atualizado_em      timestamptz not null,
  atualizado_por     uuid not null,
  chave_idempotencia text check (chave_idempotencia is null or length(chave_idempotencia) between 1 and 400),
  impressao          text,
  extras             jsonb not null default '{}'::jsonb check (jsonb_typeof(extras) = 'object'),
  data               date not null,
  caixa              text not null check (length(btrim(caixa)) between 1 and 40),
  origem             text not null check (origem in ('MANUAL', 'MOVA_PRINT', 'IMPORTACAO')),
  fechamento_id      uuid,
  declarado_centavos bigint check (declarado_centavos is null or declarado_centavos >= 0),
  esperado_centavos  bigint check (esperado_centavos is null or esperado_centavos >= 0),
  conferido_centavos bigint check (conferido_centavos is null or conferido_centavos >= 0),
  situacao           text not null check (situacao in ('A_CONFERIR', 'CONFERIDO', 'CANCELADO')),
  dados              jsonb not null default '{}'::jsonb check (jsonb_typeof(dados) = 'object'),
  unique (organizacao_id, unidade_id, id),
  unique (organizacao_id, unidade_id, data, caixa),
  check (atualizado_em >= criado_em),
  check ((situacao = 'CONFERIDO') = (conferido_centavos is not null) or situacao = 'CANCELADO')
);
alter table fv2_envelope_caixa add constraint fv2_envelope_caixa_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
alter table fv2_envelope_caixa add constraint fv2_envelope_caixa_fechamento_fk foreign key (organizacao_id, unidade_id, fechamento_id) references fv2_fechamento_caixa (organizacao_id, unidade_id, id);
create unique index fv2_envelope_caixa_chave_uq on fv2_envelope_caixa (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create index fv2_envelope_caixa_data on fv2_envelope_caixa (organizacao_id, unidade_id, data);
create index fv2_envelope_caixa_a_conferir on fv2_envelope_caixa (organizacao_id, unidade_id, data) where situacao = 'A_CONFERIR';
create trigger fv2_envelope_caixa_sem_delete before delete on fv2_envelope_caixa for each row execute function fv2_proibir_exclusao();
create trigger fv2_envelope_caixa_sem_truncate before truncate on fv2_envelope_caixa for each statement execute function fv2_proibir_exclusao();
create trigger fv2_envelope_caixa_versao before update on fv2_envelope_caixa for each row execute function fv2_guardar_versao();
create constraint trigger fv2_envelope_caixa_historico after insert or update on fv2_envelope_caixa deferrable initially deferred
  for each row execute function fv2_exigir_historico('ENVELOPE_CAIXA');

-- Ensaio de 03/12: a política deixa quem REGISTRA corrigir o envelope (fechamento corrigido, alertas); a CONFERÊNCIA física
-- (valor conferido e situação) exige a ação de conferir o caixa físico também no banco, não só na aplicação.
create or replace function fv2_envelope_caixa_conferencia() returns trigger language plpgsql as $f$
begin
  if (new.conferido_centavos, new.situacao) is distinct from (old.conferido_centavos, old.situacao)
     and not fv2_tem_acao(array['financeiro_v2.conferir_caixa_fisico']) then
    raise exception 'FV2: conferir o envelope exige a ação de conferir o caixa físico.' using errcode = '42501';
  end if;
  return new;
end $f$;
create trigger fv2_envelope_caixa_conferencia before update on fv2_envelope_caixa for each row execute function fv2_envelope_caixa_conferencia();

alter table fv2_envelope_caixa enable row level security;
alter table fv2_envelope_caixa force row level security;
create policy fv2_envelope_caixa_escopo on fv2_envelope_caixa
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_envelope_caixa_ler on fv2_envelope_caixa as restrictive for select using ((select fv2_sessao_operacional()));
create policy fv2_envelope_caixa_incluir on fv2_envelope_caixa as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.registrar'])));
create policy fv2_envelope_caixa_alterar on fv2_envelope_caixa as restrictive for update
  using ((select fv2_tem_acao(array['financeiro_v2.registrar', 'financeiro_v2.conferir_caixa_fisico'])))
  with check ((select fv2_tem_acao(array['financeiro_v2.registrar', 'financeiro_v2.conferir_caixa_fisico'])));
grant select, insert, update on fv2_envelope_caixa to fv2_app;

-- 3) Movimentos do cofre.
create table fv2_movimento_cofre (
  seq                bigint generated always as identity,
  id                 uuid not null primary key,
  organizacao_id     uuid not null,
  unidade_id         uuid not null,
  versao             integer not null check (versao >= 1),
  criado_em          timestamptz not null,
  criado_por         uuid not null,
  atualizado_em      timestamptz not null,
  atualizado_por     uuid not null,
  chave_idempotencia text not null check (length(chave_idempotencia) between 8 and 400),
  impressao          text,
  extras             jsonb not null default '{}'::jsonb check (jsonb_typeof(extras) = 'object'),
  tipo               text not null check (tipo in ('DEPOSITO', 'PAGAMENTO_EM_ESPECIE')),
  data               date not null,
  valor_centavos     bigint not null check (valor_centavos > 0),
  situacao           text not null check (situacao in ('EM_TRANSITO', 'COMPROVADO', 'ESTORNADO')),
  alocacoes          jsonb not null check (jsonb_typeof(alocacoes) = 'array' and jsonb_array_length(alocacoes) >= 1),
  documento_ids      uuid[] not null default '{}',
  conta_destino_id   uuid,
  liquidacao_id      uuid,
  obrigacao_id       uuid,
  descricao          text,
  dados              jsonb not null default '{}'::jsonb check (jsonb_typeof(dados) = 'object'),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em),
  check (tipo = 'DEPOSITO' or conta_destino_id is null),
  check (tipo = 'PAGAMENTO_EM_ESPECIE' or liquidacao_id is null)
);
alter table fv2_movimento_cofre add constraint fv2_movimento_cofre_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_movimento_cofre_chave_uq on fv2_movimento_cofre (organizacao_id, unidade_id, chave_idempotencia);
-- Uma baixa do motor oficial só pode ser paga UMA vez com dinheiro do cofre.
create unique index fv2_movimento_cofre_liquidacao_uq on fv2_movimento_cofre (organizacao_id, unidade_id, liquidacao_id) where liquidacao_id is not null and situacao <> 'ESTORNADO';
create index fv2_movimento_cofre_data on fv2_movimento_cofre (organizacao_id, unidade_id, data);
create trigger fv2_movimento_cofre_sem_delete before delete on fv2_movimento_cofre for each row execute function fv2_proibir_exclusao();
create trigger fv2_movimento_cofre_sem_truncate before truncate on fv2_movimento_cofre for each statement execute function fv2_proibir_exclusao();
create trigger fv2_movimento_cofre_versao before update on fv2_movimento_cofre for each row execute function fv2_guardar_versao();
create constraint trigger fv2_movimento_cofre_historico after insert or update on fv2_movimento_cofre deferrable initially deferred
  for each row execute function fv2_exigir_historico('MOVIMENTO_COFRE');

-- O fato (tipo, valor, alocações, data, baixa) é imutável depois de gravado: só a situação, os comprovantes e os dados mudam.
create or replace function fv2_movimento_cofre_imutavel() returns trigger language plpgsql as $f$
begin
  if tg_op = 'UPDATE' and (new.tipo, new.data, new.valor_centavos, new.alocacoes, new.liquidacao_id, new.conta_destino_id, new.chave_idempotencia)
     is distinct from (old.tipo, old.data, old.valor_centavos, old.alocacoes, old.liquidacao_id, old.conta_destino_id, old.chave_idempotencia) then
    raise exception 'FV2: o movimento do cofre é imutável (estorne e registre outro).' using errcode = 'check_violation';
  end if;
  if tg_op = 'UPDATE' and old.situacao = 'ESTORNADO' then
    raise exception 'FV2: movimento do cofre estornado não muda mais.' using errcode = 'check_violation';
  end if;
  return new;
end $f$;
create trigger fv2_movimento_cofre_fato before update on fv2_movimento_cofre for each row execute function fv2_movimento_cofre_imutavel();

alter table fv2_movimento_cofre enable row level security;
alter table fv2_movimento_cofre force row level security;
create policy fv2_movimento_cofre_escopo on fv2_movimento_cofre
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_movimento_cofre_ler on fv2_movimento_cofre as restrictive for select using ((select fv2_sessao_operacional()));
create policy fv2_movimento_cofre_incluir on fv2_movimento_cofre as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.conferir_caixa_fisico'])));
create policy fv2_movimento_cofre_alterar on fv2_movimento_cofre as restrictive for update
  using ((select fv2_tem_acao(array['financeiro_v2.conferir_caixa_fisico'])))
  with check ((select fv2_tem_acao(array['financeiro_v2.conferir_caixa_fisico'])));
grant select, insert, update on fv2_movimento_cofre to fv2_app;

-- 3b) Sangrias (retiradas da frente de caixa). Toda sangria nasce com DESTINO PENDENTE: nunca despesa presumida nem dinheiro no cofre.
-- A classificação posterior só VINCULA (envelope, lançamento de despesa já existente, baixa do motor oficial, comprovantes): não cria
-- lançamento, despesa nem baixa. O valor e a origem são imutáveis (corrigir = cancelar com justificativa e registrar outra).
create table fv2_sangria_caixa (
  seq                bigint generated always as identity,
  id                 uuid not null primary key,
  organizacao_id     uuid not null,
  unidade_id         uuid not null,
  versao             integer not null check (versao >= 1),
  criado_em          timestamptz not null,
  criado_por         uuid not null,
  atualizado_em      timestamptz not null,
  atualizado_por     uuid not null,
  chave_idempotencia text not null check (length(chave_idempotencia) between 8 and 400),
  impressao          text,
  extras             jsonb not null default '{}'::jsonb check (jsonb_typeof(extras) = 'object'),
  data               date not null,
  caixa              text not null check (length(caixa) between 1 and 40),
  valor_centavos     bigint not null check (valor_centavos > 0),
  origem             text not null check (origem in ('MOVA_PRINT', 'FECHAMENTO_MANUAL', 'RELATORIO_PDV', 'MANUAL')),
  destino            text not null check (destino in ('SANGRIA_DESTINO_NAO_IDENTIFICADO', 'ENVELOPE', 'COFRE', 'PAGAMENTO_DE_DESPESA',
                       'PAGAMENTO_DE_OBRIGACAO_EXISTENTE', 'RETIRADA_PATRIMONIAL', 'AJUSTE', 'CANCELADA')),
  registro_fonte_id  uuid,
  envelope_id        uuid,
  lancamento_id      uuid,
  liquidacao_id      uuid,
  obrigacao_id       uuid,
  documento_ids      uuid[] not null default '{}',
  descricao          text,
  dados              jsonb not null default '{}'::jsonb check (jsonb_typeof(dados) = 'object'),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em),
  check (destino <> 'PAGAMENTO_DE_OBRIGACAO_EXISTENTE' or liquidacao_id is not null),
  check (destino <> 'PAGAMENTO_DE_DESPESA' or lancamento_id is not null),
  check (destino <> 'ENVELOPE' or envelope_id is not null)
);
alter table fv2_sangria_caixa add constraint fv2_sangria_caixa_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_sangria_caixa_chave_uq on fv2_sangria_caixa (organizacao_id, unidade_id, chave_idempotencia);
-- Uma baixa ou um lançamento de despesa só justificam UMA sangria (nunca a mesma despesa duas vezes).
create unique index fv2_sangria_caixa_liquidacao_uq on fv2_sangria_caixa (organizacao_id, unidade_id, liquidacao_id) where liquidacao_id is not null and destino <> 'CANCELADA';
create unique index fv2_sangria_caixa_lancamento_uq on fv2_sangria_caixa (organizacao_id, unidade_id, lancamento_id) where lancamento_id is not null and destino <> 'CANCELADA';
create index fv2_sangria_caixa_data on fv2_sangria_caixa (organizacao_id, unidade_id, data);
create index fv2_sangria_caixa_pendente on fv2_sangria_caixa (organizacao_id, unidade_id, data) where destino = 'SANGRIA_DESTINO_NAO_IDENTIFICADO';
create trigger fv2_sangria_caixa_sem_delete before delete on fv2_sangria_caixa for each row execute function fv2_proibir_exclusao();
create trigger fv2_sangria_caixa_sem_truncate before truncate on fv2_sangria_caixa for each statement execute function fv2_proibir_exclusao();
create trigger fv2_sangria_caixa_versao before update on fv2_sangria_caixa for each row execute function fv2_guardar_versao();
create constraint trigger fv2_sangria_caixa_historico after insert or update on fv2_sangria_caixa deferrable initially deferred
  for each row execute function fv2_exigir_historico('SANGRIA_CAIXA');
create or replace function fv2_sangria_caixa_imutavel() returns trigger language plpgsql as $f$
begin
  if tg_op = 'UPDATE' and (new.data, new.caixa, new.valor_centavos, new.origem, new.registro_fonte_id, new.chave_idempotencia)
     is distinct from (old.data, old.caixa, old.valor_centavos, old.origem, old.registro_fonte_id, old.chave_idempotencia) then
    raise exception 'FV2: data, frente, valor e origem da sangria são imutáveis (cancele e registre outra).' using errcode = 'check_violation';
  end if;
  if tg_op = 'UPDATE' and old.destino = 'CANCELADA' then
    raise exception 'FV2: sangria cancelada não muda mais.' using errcode = 'check_violation';
  end if;
  -- Ensaio de 03/12: quem só REGISTRA (importação/fechamento) pode acrescentar alertas e cancelar uma sangria AINDA PENDENTE quando a origem
  -- corrige o valor; classificar ou vincular (destino, envelope, lançamento, baixa, obrigação, comprovantes) exige conferir o caixa físico.
  if tg_op = 'UPDATE' and not fv2_tem_acao(array['financeiro_v2.conferir_caixa_fisico'])
     and ((new.envelope_id, new.lancamento_id, new.liquidacao_id, new.obrigacao_id, new.documento_ids)
            is distinct from (old.envelope_id, old.lancamento_id, old.liquidacao_id, old.obrigacao_id, old.documento_ids)
          or (new.destino is distinct from old.destino
              and not (old.destino = 'SANGRIA_DESTINO_NAO_IDENTIFICADO' and new.destino = 'CANCELADA'))) then
    raise exception 'FV2: classificar ou vincular a sangria exige a ação de conferir o caixa físico.' using errcode = '42501';
  end if;
  return new;
end $f$;
create trigger fv2_sangria_caixa_fato before update on fv2_sangria_caixa for each row execute function fv2_sangria_caixa_imutavel();
alter table fv2_sangria_caixa enable row level security;
alter table fv2_sangria_caixa force row level security;
create policy fv2_sangria_caixa_escopo on fv2_sangria_caixa
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_sangria_caixa_ler on fv2_sangria_caixa as restrictive for select using ((select fv2_sessao_operacional()));
create policy fv2_sangria_caixa_incluir on fv2_sangria_caixa as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.registrar'])));
create policy fv2_sangria_caixa_alterar on fv2_sangria_caixa as restrictive for update
  using ((select fv2_tem_acao(array['financeiro_v2.registrar', 'financeiro_v2.conferir_caixa_fisico'])))
  with check ((select fv2_tem_acao(array['financeiro_v2.registrar', 'financeiro_v2.conferir_caixa_fisico'])));
grant select, insert, update on fv2_sangria_caixa to fv2_app;

-- 4) Tipos do histórico.
create or replace function fv2_tabela_do_tipo(p_tipo text) returns regclass language sql immutable as $$
  select case p_tipo
    when 'CONTA' then 'fv2_conta' when 'CONTRAPARTE' then 'fv2_contraparte' when 'CATEGORIA' then 'fv2_categoria'
    when 'LANCAMENTO' then 'fv2_lancamento' when 'VENDA' then 'fv2_venda' when 'PAGAMENTO_VENDA' then 'fv2_pagamento_venda'
    when 'OBRIGACAO' then 'fv2_obrigacao' when 'RECEBIVEL' then 'fv2_recebivel' when 'MOVIMENTACAO' then 'fv2_movimentacao'
    when 'LIQUIDACAO' then 'fv2_liquidacao' when 'TRANSFERENCIA' then 'fv2_transferencia' when 'AJUSTE' then 'fv2_ajuste'
    when 'ESTORNO' then 'fv2_estorno' when 'DOCUMENTO' then 'fv2_documento' when 'VINCULO_DOCUMENTAL' then 'fv2_vinculo_documental'
    when 'CORRESPONDENCIA' then 'fv2_correspondencia' when 'COMPETENCIA' then 'fv2_competencia'
    when 'IMPORTACAO' then 'fv2_importacao' when 'REGISTRO_FONTE' then 'fv2_registro_fonte' when 'CONCESSAO' then 'fv2_concessao'
    when 'PROPOSTA' then 'fv2_proposta' when 'DIVERGENCIA_FONTE' then 'fv2_divergencia_fonte'
    when 'SALDO_CONTA' then 'fv2_saldo_conta' when 'SESSAO_CAIXA' then 'fv2_sessao_caixa'
    when 'VERSAO_FECHAMENTO' then 'fv2_versao_fechamento' when 'ATRIBUICAO_PENDENCIA' then 'fv2_atribuicao_pendencia'
    when 'CANAL_PROCESSADOR' then 'fv2_canal_processador' when 'CONFIGURACAO_UNIDADE' then 'fv2_configuracao_unidade'
    when 'ABERTURA' then 'fv2_abertura' when 'FECHAMENTO_CAIXA' then 'fv2_fechamento_caixa'
    when 'SEMANA_ENTREGADORES' then 'fv2_semana_entregadores' when 'FECHAMENTO_ENTREGADOR' then 'fv2_fechamento_entregador'
    when 'EXTRA_ENTREGADOR' then 'fv2_extra_entregador' when 'INTERCOMPANY' then 'fv2_intercompany'
    when 'ENVELOPE_CAIXA' then 'fv2_envelope_caixa' when 'MOVIMENTO_COFRE' then 'fv2_movimento_cofre' when 'SANGRIA_CAIXA' then 'fv2_sangria_caixa'
  end::regclass
$$;
