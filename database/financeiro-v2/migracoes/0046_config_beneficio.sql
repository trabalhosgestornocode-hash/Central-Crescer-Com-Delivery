-- Financeiro v2 — migração 0046: COLABORADORES 3.0 — CONFIGURAÇÃO DE VR/VT POR UNIDADE E POR COLABORADOR (10/12/2026)
-- Valor do VR/VT vinculado ao ID da unidade (nunca ao nome), com vigência e histórico; configuração individual por colaborador
-- (valor próprio, elegibilidade ao VT e deslocamentos por dia). Uma linha é uma vigência: a que começa por último até o dia vale; nada é apagado.
-- Não gera conta a pagar, não altera benefícios já registrados nem competências anteriores.

create table fv2_config_beneficio (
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
  escopo             text not null check (escopo in ('UNIDADE', 'COLABORADOR')),
  colaborador_id     uuid,
  tipo               text not null check (tipo in ('VR', 'VT')),
  valor_centavos     bigint check (valor_centavos is null or valor_centavos >= 0),
  elegivel           boolean not null default true,
  aplica_a_todos     boolean not null default false,
  deslocamentos_por_dia integer not null default 1 check (deslocamentos_por_dia between 1 and 6),
  vigencia_inicio    date not null,
  vigencia_fim       date,
  unique (organizacao_id, unidade_id, id),
  check ((escopo = 'UNIDADE' and colaborador_id is null) or (escopo = 'COLABORADOR' and colaborador_id is not null)),
  check (vigencia_fim is null or vigencia_fim >= vigencia_inicio),
  check (atualizado_em >= criado_em)
);
alter table fv2_config_beneficio add constraint fv2_config_beneficio_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_config_beneficio_chave_uq on fv2_config_beneficio (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_config_beneficio_sem_delete before delete on fv2_config_beneficio for each row execute function fv2_proibir_exclusao();
create trigger fv2_config_beneficio_sem_truncate before truncate on fv2_config_beneficio for each statement execute function fv2_proibir_exclusao();
create trigger fv2_config_beneficio_versao before update on fv2_config_beneficio for each row execute function fv2_guardar_versao();
create constraint trigger fv2_config_beneficio_historico after insert or update on fv2_config_beneficio deferrable initially deferred
  for each row execute function fv2_exigir_historico('CONFIG_BENEFICIO');
alter table fv2_config_beneficio enable row level security;
alter table fv2_config_beneficio force row level security;
create policy fv2_config_beneficio_escopo on fv2_config_beneficio
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_config_beneficio_ler on fv2_config_beneficio as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_config_beneficio_incluir on fv2_config_beneficio as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
create policy fv2_config_beneficio_alterar on fv2_config_beneficio as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
-- No modo de leitura por lotação (0044) esta tabela NÃO aparece: escala e valores de benefício são da unidade de origem, nunca de quem só consulta a lotação.
create policy fv2_config_beneficio_fora_leitura_lotacao on fv2_config_beneficio as restrictive for select to fv2_app using ((select fv2__fora_da_leitura_lotacao()));
grant select, insert, update on fv2_config_beneficio to fv2_app;
create index fv2_config_beneficio_busca on fv2_config_beneficio (organizacao_id, unidade_id, tipo, escopo, vigencia_inicio);

-- Tipo do histórico.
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
    when 'RELACAO_COMPARTILHADA' then 'fv2_relacao_compartilhada' when 'COBRANCA_COMPARTILHADA' then 'fv2_cobranca_compartilhada'
    when 'COLABORADOR' then 'fv2_colaborador' when 'IDENTIFICADOR_EXTERNO' then 'fv2_identificador_externo' when 'CONTRATO_COLABORADOR' then 'fv2_contrato_colaborador' when 'LOTACAO_COLABORADOR' then 'fv2_lotacao_colaborador' when 'JORNADA_PREVISTA' then 'fv2_jornada_prevista' when 'MARCACAO_PONTO' then 'fv2_marcacao_ponto' when 'AJUSTE_PONTO' then 'fv2_ajuste_ponto' when 'CONSOLIDADO_HORAS' then 'fv2_consolidado_horas' when 'REGRA_TRABALHISTA' then 'fv2_regra_trabalhista' when 'RUBRICA_FOLHA' then 'fv2_rubrica_folha' when 'FOLHA_COMPETENCIA' then 'fv2_folha_competencia' when 'AJUSTE_RETROATIVO' then 'fv2_ajuste_retroativo' when 'BENEFICIO_COLABORADOR' then 'fv2_beneficio_colaborador' when 'SINCRONIZACAO_PONTO' then 'fv2_sincronizacao_ponto' when 'CONSULTA_SENSIVEL' then 'fv2_consulta_sensivel'
    when 'VINCULO_EMPREGATICIO' then 'fv2_vinculo_empregaticio' when 'EVENTO_COLABORADOR' then 'fv2_evento_colaborador' when 'PROVISAO_SALARIAL' then 'fv2_provisao_salarial' when 'EXPORTACAO_EVENTOS' then 'fv2_exportacao_eventos'
    when 'CONEXAO_PONTO' then 'fv2_conexao_ponto' when 'ESCALA_PONTO' then 'fv2_escala_ponto'
    when 'ESCALA_GESTAO' then 'fv2_escala_gestao'
    when 'CONFIG_BENEFICIO' then 'fv2_config_beneficio'
  end::regclass
$$;
