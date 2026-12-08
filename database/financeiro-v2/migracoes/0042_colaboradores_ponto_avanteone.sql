-- =====================================================================================================================
-- Financeiro v2 — migração 0042: COLABORADORES, FASE 4 — integração com o ponto eletrônico AvanteOne (Financeiro 3.0, 08/12/2026)
--
-- PROPOSTA. Depende da 0041 (não aplicada em produção). Espelho de integracao/ponto/adaptadorAvanteOne.js, dominio/apuracaoPonto.js
-- e aplicacao/integracaoPonto.js.
--
--   * Conexão por unidade (fv2_conexao_ponto): fornecedor, AMBIENTE do fornecedor e endereço (https://<ambiente>.avanteone.com) e o que
--     a última consulta devolveu (empresa, CNPJ informado pela fonte, fuso, unidades). NENHUMA credencial: o token fica no cofre/variável
--     do servidor. Um ambiente só pode estar ligado a UMA unidade da organização (segregação entre os três ambientes).
--   * Escala DIÁRIA recebida do ponto (fv2_escala_ponto): uma linha por fonte + funcionário externo + data, com a impressão do conteúdo
--     como revisão (a API não tem número de revisão); mudança observada altera a linha e o histórico guarda a anterior.
--   * Marcações continuam em fv2_marcacao_ponto (0040): a fonte passa a incluir o ambiente ("AVANTEONE:<ambiente>") e os campos de
--     origem (original × efetivo, ajuste, situação, validade, desabilitação) ficam em extras. Nada é apagado.
--   * Nenhuma ação nova: colaboradores_gerir configura a conexão; colaboradores_conferir testa e sincroniza.
-- =====================================================================================================================

-- 1) CONEXAO_PONTO — conexão de UMA unidade com UM ambiente do fornecedor de ponto (sem credencial)
create table fv2_conexao_ponto (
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
  fornecedor         text not null check (fornecedor in ('AVANTEONE')),
  ambiente           text not null check (ambiente ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  base_url           text not null check (base_url ~ '^https://[a-z0-9-]+\.avanteone\.com$'),
  situacao           text not null check (situacao in ('ATIVA', 'INATIVA')),
  check (not (extras ?| array['token', 'credencial', 'authorization', 'segredo', 'senha'])),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_conexao_ponto add constraint fv2_conexao_ponto_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_conexao_ponto_chave_uq on fv2_conexao_ponto (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_conexao_ponto_sem_delete before delete on fv2_conexao_ponto for each row execute function fv2_proibir_exclusao();
create trigger fv2_conexao_ponto_sem_truncate before truncate on fv2_conexao_ponto for each statement execute function fv2_proibir_exclusao();
create trigger fv2_conexao_ponto_versao before update on fv2_conexao_ponto for each row execute function fv2_guardar_versao();
create constraint trigger fv2_conexao_ponto_historico after insert or update on fv2_conexao_ponto deferrable initially deferred
  for each row execute function fv2_exigir_historico('CONEXAO_PONTO');
alter table fv2_conexao_ponto enable row level security;
alter table fv2_conexao_ponto force row level security;
create policy fv2_conexao_ponto_escopo on fv2_conexao_ponto
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_conexao_ponto_ler on fv2_conexao_ponto as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_conexao_ponto_incluir on fv2_conexao_ponto as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
create policy fv2_conexao_ponto_alterar on fv2_conexao_ponto as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir', 'financeiro_v2.colaboradores_conferir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir', 'financeiro_v2.colaboradores_conferir'])));
grant select, insert, update on fv2_conexao_ponto to fv2_app;
create index fv2_conexao_ponto_ambiente on fv2_conexao_ponto (organizacao_id, unidade_id, fornecedor, ambiente);

-- 2) ESCALA_PONTO — escala diária recebida do ponto (impressão do conteúdo como revisão)
create table fv2_escala_ponto (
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
  colaborador_id     uuid,
  fonte              text not null check (length(btrim(fonte)) between 1 and 60),
  colaborador_externo text not null check (length(btrim(colaborador_externo)) between 1 and 120),
  data               date not null,
  tipo               text,
  previsto_segundos  integer check (previsto_segundos is null or previsto_segundos between 0 and 172800),
  revisao            text not null check (length(btrim(revisao)) between 1 and 120),
  situacao           text not null check (situacao in ('RECEBIDA')),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_escala_ponto add constraint fv2_escala_ponto_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_escala_ponto_chave_uq on fv2_escala_ponto (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_escala_ponto_sem_delete before delete on fv2_escala_ponto for each row execute function fv2_proibir_exclusao();
create trigger fv2_escala_ponto_sem_truncate before truncate on fv2_escala_ponto for each statement execute function fv2_proibir_exclusao();
create trigger fv2_escala_ponto_versao before update on fv2_escala_ponto for each row execute function fv2_guardar_versao();
create constraint trigger fv2_escala_ponto_historico after insert or update on fv2_escala_ponto deferrable initially deferred
  for each row execute function fv2_exigir_historico('ESCALA_PONTO');
alter table fv2_escala_ponto enable row level security;
alter table fv2_escala_ponto force row level security;
create policy fv2_escala_ponto_escopo on fv2_escala_ponto
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_escala_ponto_ler on fv2_escala_ponto as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_escala_ponto_incluir on fv2_escala_ponto as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
create policy fv2_escala_ponto_alterar on fv2_escala_ponto as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
grant select, insert, update on fv2_escala_ponto to fv2_app;
create index fv2_escala_ponto_colaborador_data on fv2_escala_ponto (organizacao_id, unidade_id, colaborador_id, data);
create index fv2_escala_ponto_fonte_externo on fv2_escala_ponto (organizacao_id, unidade_id, fonte, colaborador_externo, data);

-- 3) Segregação: um ambiente do fornecedor fica ligado a UMA só unidade ativa da organização; uma escala por fonte+funcionário+data.
create unique index fv2_conexao_ponto_ambiente_uq on fv2_conexao_ponto (organizacao_id, fornecedor, ambiente) where situacao = 'ATIVA';
create unique index fv2_escala_ponto_dia_uq on fv2_escala_ponto (organizacao_id, unidade_id, fonte, colaborador_externo, data);

-- 4) Conexão não troca de fornecedor/ambiente/endereço (desative e crie outra); escala não muda de fonte, funcionário ou data.
create function fv2_conexao_ponto_imutavel() returns trigger language plpgsql as $f$
begin
  if (new.fornecedor, new.ambiente, new.base_url) is distinct from (old.fornecedor, old.ambiente, old.base_url) then
    raise exception 'FV2: a conexão do ponto não muda de fornecedor, ambiente ou endereço — desative e crie outra' using errcode = 'FV010';
  end if;
  return new;
end $f$;
create trigger fv2_conexao_ponto_imutavel before update on fv2_conexao_ponto for each row execute function fv2_conexao_ponto_imutavel();

create function fv2_escala_ponto_imutavel() returns trigger language plpgsql as $f$
begin
  if (new.fonte, new.colaborador_externo, new.data) is distinct from (old.fonte, old.colaborador_externo, old.data) then
    raise exception 'FV2: a escala recebida não muda de fonte, funcionário ou data' using errcode = 'FV010';
  end if;
  return new;
end $f$;
create trigger fv2_escala_ponto_imutavel before update on fv2_escala_ponto for each row execute function fv2_escala_ponto_imutavel();

-- 5) Tipos do histórico.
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
  end::regclass
$$;
