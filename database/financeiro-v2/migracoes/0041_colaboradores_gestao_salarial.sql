-- =====================================================================================================================
-- Financeiro v2 — migração 0041: COLABORADORES, FASE 3 — gestão salarial contínua (Financeiro 3.0, 08/12/2026)
--
-- PROPOSTA. Depende da 0040 (não aplicada em produção). Espelho de dominio/gestaoSalarial.js e aplicacao/gestaoSalarial.js.
--
--   * Empresa empregadora por colaborador (fv2_vinculo_empregaticio): cada FONTE que informa um CNPJ fica registrada (relatório de
--     eventos, folha do Fortes, gestão) e só a confirmação por documento individual decide. Fontes divergentes ficam PENDENTES —
--     nenhuma substitui a outra.
--   * Eventos do colaborador (fv2_evento_colaborador): férias, afastamentos, atestados, faltas, atrasos, quebra de caixa,
--     gratificações, bonificações e observações — alimentam a provisão e o relatório mensal para a contabilidade.
--   * Provisão salarial (fv2_provisao_salarial): uma linha por colaborador e competência, recalculada (com versão e histórico) pela
--     rotina mensal/diária. É PREVISÃO: não é conta a pagar, não aceita baixa e nunca vira obrigação sozinha. Só a contabilização da
--     folha APROVADA (chave FV2_COLABORADORES_CONTABILIZACAO) cria a obrigação real e liga a provisão a ela.
--   * Exportações do fechamento (fv2_exportacao_eventos): modelos de exportação configuráveis e o histórico de cada arquivo gerado
--     (versão, formato, impressão digital SHA-256, quem gerou).
--   * Regra trabalhista VENCIMENTO (parametrizada por código: SALARIO, FERIAS, RESCISAO, FGTS, INSS, IRRF...).
--   * Nenhuma ação nova: as cinco ações de Colaboradores (0040) cobrem leitura, gestão, conferência e aprovação. Leitura das tabelas
--     novas exige colaboradores_ver (além da sessão operacional); valores ficam na aplicação, mascarados sem colaboradores_sensivel.
-- =====================================================================================================================

-- 1) Regras VENCIMENTO, CLASSIFICACAO_CONTABIL (natureza → categoria; desconto → destino) e PROPORCIONALIDADE (método do salário proporcional).
alter table fv2_regra_trabalhista drop constraint if exists fv2_regra_trabalhista_tipo_check;
alter table fv2_regra_trabalhista add constraint fv2_regra_trabalhista_tipo_check check (tipo in ('ADICIONAL_NOTURNO', 'HORA_EXTRA', 'DSR', 'FERIADO', 'BANCO_DE_HORAS', 'FALTA', 'ENCARGO_PATRONAL', 'DIVISOR_HORAS', 'VENCIMENTO', 'CLASSIFICACAO_CONTABIL', 'PROPORCIONALIDADE'));

-- 2) VINCULO_EMPREGATICIO — CNPJ empregador informado por cada fonte; confirmado só por documento individual
create table fv2_vinculo_empregaticio (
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
  colaborador_id     uuid not null,
  cnpj               text not null check (cnpj ~ '^[0-9]{14}$'),
  nome               text not null check (length(btrim(nome)) between 1 and 200),
  fonte              text not null check (fonte in ('RELATORIO_EVENTOS', 'FOLHA_FORTES', 'GESTAO', 'DOCUMENTO_INDIVIDUAL')),
  situacao           text not null check (situacao in ('INFORMADO', 'CONFIRMADO', 'DESCARTADO')),
  vigencia_inicio    date,
  vigencia_fim       date,
  check (situacao <> 'CONFIRMADO' or (fonte = 'DOCUMENTO_INDIVIDUAL' and vigencia_inicio is not null and length(btrim(coalesce(extras->>'documentoReferencia', ''))) > 0)),
  check (vigencia_fim is null or vigencia_fim >= vigencia_inicio),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_vinculo_empregaticio add constraint fv2_vinculo_empregaticio_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_vinculo_empregaticio_chave_uq on fv2_vinculo_empregaticio (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_vinculo_empregaticio_sem_delete before delete on fv2_vinculo_empregaticio for each row execute function fv2_proibir_exclusao();
create trigger fv2_vinculo_empregaticio_sem_truncate before truncate on fv2_vinculo_empregaticio for each statement execute function fv2_proibir_exclusao();
create trigger fv2_vinculo_empregaticio_versao before update on fv2_vinculo_empregaticio for each row execute function fv2_guardar_versao();
create constraint trigger fv2_vinculo_empregaticio_historico after insert or update on fv2_vinculo_empregaticio deferrable initially deferred
  for each row execute function fv2_exigir_historico('VINCULO_EMPREGATICIO');
alter table fv2_vinculo_empregaticio enable row level security;
alter table fv2_vinculo_empregaticio force row level security;
create policy fv2_vinculo_empregaticio_escopo on fv2_vinculo_empregaticio
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_vinculo_empregaticio_ler on fv2_vinculo_empregaticio as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_vinculo_empregaticio_incluir on fv2_vinculo_empregaticio as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir', 'financeiro_v2.colaboradores_conferir'])));
create policy fv2_vinculo_empregaticio_alterar on fv2_vinculo_empregaticio as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
grant select, insert, update on fv2_vinculo_empregaticio to fv2_app;
create index fv2_vinculo_empregaticio_colaborador on fv2_vinculo_empregaticio (organizacao_id, unidade_id, colaborador_id);

-- 3) EVENTO_COLABORADOR — férias, afastamentos, faltas, atrasos e proventos informados pela gestão
create table fv2_evento_colaborador (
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
  colaborador_id     uuid not null,
  tipo               text not null check (tipo in ('FERIAS', 'AFASTAMENTO', 'ATESTADO', 'FALTA', 'ATRASO', 'QUEBRA_DE_CAIXA', 'GRATIFICACAO', 'BONIFICACAO', 'OBSERVACAO')),
  competencia        text not null check (competencia ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  inicio             date,
  fim                date,
  segundos           integer check (segundos is null or segundos > 0),
  valor_centavos     bigint check (valor_centavos is null or valor_centavos > 0),
  situacao           text not null check (situacao in ('ATIVO', 'CANCELADO')),
  check (fim is null or (inicio is not null and fim >= inicio)),
  check (tipo not in ('FERIAS', 'AFASTAMENTO', 'ATESTADO', 'FALTA') or inicio is not null),
  check (tipo not in ('QUEBRA_DE_CAIXA', 'GRATIFICACAO', 'BONIFICACAO') or valor_centavos is not null),
  check (tipo <> 'ATRASO' or segundos is not null),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_evento_colaborador add constraint fv2_evento_colaborador_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_evento_colaborador_chave_uq on fv2_evento_colaborador (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_evento_colaborador_sem_delete before delete on fv2_evento_colaborador for each row execute function fv2_proibir_exclusao();
create trigger fv2_evento_colaborador_sem_truncate before truncate on fv2_evento_colaborador for each statement execute function fv2_proibir_exclusao();
create trigger fv2_evento_colaborador_versao before update on fv2_evento_colaborador for each row execute function fv2_guardar_versao();
create constraint trigger fv2_evento_colaborador_historico after insert or update on fv2_evento_colaborador deferrable initially deferred
  for each row execute function fv2_exigir_historico('EVENTO_COLABORADOR');
alter table fv2_evento_colaborador enable row level security;
alter table fv2_evento_colaborador force row level security;
create policy fv2_evento_colaborador_escopo on fv2_evento_colaborador
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_evento_colaborador_ler on fv2_evento_colaborador as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_evento_colaborador_incluir on fv2_evento_colaborador as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
create policy fv2_evento_colaborador_alterar on fv2_evento_colaborador as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
grant select, insert, update on fv2_evento_colaborador to fv2_app;
create index fv2_evento_colaborador_colaborador on fv2_evento_colaborador (organizacao_id, unidade_id, colaborador_id);
create index fv2_evento_colaborador_competencia on fv2_evento_colaborador (organizacao_id, unidade_id, competencia);

-- 4) PROVISAO_SALARIAL — previsão por colaborador e competência (nunca é conta a pagar)
create table fv2_provisao_salarial (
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
  colaborador_id     uuid not null,
  competencia        text not null check (competencia ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  situacao           text not null check (situacao in ('COMPLETA', 'PARCIAL', 'SEM_SALARIO', 'SEM_VINCULO')),
  estado             text not null check (estado in ('PREVISTA', 'CONVERTIDA', 'ENCERRADA')),
  bruto_previsto_centavos  bigint not null check (bruto_previsto_centavos >= 0),
  liquido_previsto_centavos bigint not null,
  vencimento_legal   date,
  data_operacional   date,
  obrigacao_id       uuid,
  check (estado <> 'CONVERTIDA' or obrigacao_id is not null),
  check (data_operacional is null or (vencimento_legal is not null and data_operacional <= vencimento_legal)),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_provisao_salarial add constraint fv2_provisao_salarial_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_provisao_salarial_chave_uq on fv2_provisao_salarial (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_provisao_salarial_sem_delete before delete on fv2_provisao_salarial for each row execute function fv2_proibir_exclusao();
create trigger fv2_provisao_salarial_sem_truncate before truncate on fv2_provisao_salarial for each statement execute function fv2_proibir_exclusao();
create trigger fv2_provisao_salarial_versao before update on fv2_provisao_salarial for each row execute function fv2_guardar_versao();
create constraint trigger fv2_provisao_salarial_historico after insert or update on fv2_provisao_salarial deferrable initially deferred
  for each row execute function fv2_exigir_historico('PROVISAO_SALARIAL');
alter table fv2_provisao_salarial enable row level security;
alter table fv2_provisao_salarial force row level security;
create policy fv2_provisao_salarial_escopo on fv2_provisao_salarial
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_provisao_salarial_ler on fv2_provisao_salarial as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_provisao_salarial_incluir on fv2_provisao_salarial as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir', 'financeiro_v2.colaboradores_aprovar_folha'])));
create policy fv2_provisao_salarial_alterar on fv2_provisao_salarial as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir', 'financeiro_v2.colaboradores_aprovar_folha']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir', 'financeiro_v2.colaboradores_aprovar_folha'])));
grant select, insert, update on fv2_provisao_salarial to fv2_app;
create index fv2_provisao_salarial_colaborador on fv2_provisao_salarial (organizacao_id, unidade_id, colaborador_id);
create index fv2_provisao_salarial_competencia on fv2_provisao_salarial (organizacao_id, unidade_id, competencia);
create index fv2_provisao_salarial_vencimento on fv2_provisao_salarial (organizacao_id, unidade_id, vencimento_legal);

-- 5) EXPORTACAO_EVENTOS — modelos de exportação e histórico de arquivos gerados para a contabilidade
create table fv2_exportacao_eventos (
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
  tipo               text not null check (tipo in ('MODELO', 'EXPORTACAO')),
  competencia        text check (competencia is null or competencia ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  formato            text check (formato is null or formato in ('XLSX', 'CSV', 'PDF')),
  versao_exportacao  integer check (versao_exportacao is null or versao_exportacao >= 1),
  sha256             text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  situacao           text not null check (situacao in ('ATIVO', 'INATIVO')),
  check (tipo <> 'EXPORTACAO' or (competencia is not null and formato is not null and versao_exportacao is not null and sha256 is not null)),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_exportacao_eventos add constraint fv2_exportacao_eventos_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_exportacao_eventos_chave_uq on fv2_exportacao_eventos (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_exportacao_eventos_sem_delete before delete on fv2_exportacao_eventos for each row execute function fv2_proibir_exclusao();
create trigger fv2_exportacao_eventos_sem_truncate before truncate on fv2_exportacao_eventos for each statement execute function fv2_proibir_exclusao();
create trigger fv2_exportacao_eventos_versao before update on fv2_exportacao_eventos for each row execute function fv2_guardar_versao();
create constraint trigger fv2_exportacao_eventos_historico after insert or update on fv2_exportacao_eventos deferrable initially deferred
  for each row execute function fv2_exigir_historico('EXPORTACAO_EVENTOS');
alter table fv2_exportacao_eventos enable row level security;
alter table fv2_exportacao_eventos force row level security;
create policy fv2_exportacao_eventos_escopo on fv2_exportacao_eventos
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_exportacao_eventos_ler on fv2_exportacao_eventos as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_exportacao_eventos_incluir on fv2_exportacao_eventos as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
create policy fv2_exportacao_eventos_alterar on fv2_exportacao_eventos as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
grant select, insert, update on fv2_exportacao_eventos to fv2_app;
create index fv2_exportacao_eventos_competencia on fv2_exportacao_eventos (organizacao_id, unidade_id, competencia);

-- 6) Uma provisão por colaborador e competência; uma obrigação nunca é ligada a duas provisões.
create unique index fv2_provisao_salarial_colaborador_competencia_uq on fv2_provisao_salarial (organizacao_id, unidade_id, colaborador_id, competencia);
create unique index fv2_provisao_salarial_obrigacao_uq on fv2_provisao_salarial (organizacao_id, unidade_id, obrigacao_id) where obrigacao_id is not null;
-- Uma única confirmação vigente por colaborador (a anterior é encerrada antes).
create unique index fv2_vinculo_empregaticio_confirmado_uq on fv2_vinculo_empregaticio (organizacao_id, unidade_id, colaborador_id) where situacao = 'CONFIRMADO' and vigencia_fim is null;

-- 7) Provisão convertida não volta a ser previsão nem muda de obrigação; exportação gerada é imutável.
create function fv2_provisao_salarial_conversao() returns trigger language plpgsql as $f$
begin
  if old.estado = 'CONVERTIDA' and (new.estado <> 'CONVERTIDA' or new.obrigacao_id is distinct from old.obrigacao_id) then
    raise exception 'FV2: provisão convertida em obrigação não volta a ser previsão' using errcode = 'FV010';
  end if;
  if (new.colaborador_id, new.competencia) is distinct from (old.colaborador_id, old.competencia) then
    raise exception 'FV2: a provisão não muda de colaborador nem de competência' using errcode = 'FV010';
  end if;
  return new;
end $f$;
create trigger fv2_provisao_salarial_conversao before update on fv2_provisao_salarial for each row execute function fv2_provisao_salarial_conversao();

create function fv2_exportacao_eventos_imutavel() returns trigger language plpgsql as $f$
begin
  if old.tipo = 'EXPORTACAO' and (to_jsonb(old) - array['versao', 'atualizado_em', 'atualizado_por', 'situacao']) is distinct from (to_jsonb(new) - array['versao', 'atualizado_em', 'atualizado_por', 'situacao']) then
    raise exception 'FV2: exportação gerada não se reescreve — gere a versão seguinte' using errcode = 'FV010';
  end if;
  return new;
end $f$;
create trigger fv2_exportacao_eventos_imutavel before update on fv2_exportacao_eventos for each row execute function fv2_exportacao_eventos_imutavel();

create function fv2_vinculo_empregaticio_imutavel() returns trigger language plpgsql as $f$
declare
  livres text[] := array['versao', 'atualizado_em', 'atualizado_por', 'vigencia_fim', 'situacao', 'extras'];
begin
  if (to_jsonb(old) - livres) is distinct from (to_jsonb(new) - livres) then
    raise exception 'FV2: vínculo informado não se reescreve — registre outro e descarte/encerre este' using errcode = 'FV010';
  end if;
  if old.situacao = 'CONFIRMADO' and new.situacao = 'INFORMADO' then
    raise exception 'FV2: confirmação não volta a ser só informação' using errcode = 'FV010';
  end if;
  return new;
end $f$;
create trigger fv2_vinculo_empregaticio_imutavel before update on fv2_vinculo_empregaticio for each row execute function fv2_vinculo_empregaticio_imutavel();

-- 8) Tipos do histórico.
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
  end::regclass
$$;
