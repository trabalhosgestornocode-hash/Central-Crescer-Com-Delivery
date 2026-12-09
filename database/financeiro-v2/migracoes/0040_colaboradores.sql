-- =====================================================================================================================
-- Financeiro v2 — migração 0040: COLABORADORES (Financeiro 3.0, 07/12/2026)
--
-- PROPOSTA. Espelho de dominio/colaboradores.js e aplicacao/colaboradores.js. NÃO aplicada em produção.
--
-- Origem: divergências nas folhas do Subway Saci, Subway North Shopping e Açaí no Grau Saci (adicional noturno e verbas variáveis).
-- Esta migração prepara a base para receber o ponto eletrônico (API do fornecedor ainda sem documentação) e conferir a folha.
--
--   * Vínculo com identidade INTERNA estável (fv2_colaborador.id). CPF só cifrado (AES-256-GCM no servidor) + impressão HMAC para
--     busca/duplicidade; nome e id do ponto são identificadores (fv2_identificador_externo), nunca a chave.
--   * Escopo do registro = EMPRESA EMPREGADORA (organização+unidade). Unidade de lotação, unidade onde a jornada ocorreu e centro de
--     custo são colunas: transferência e trabalho em mais de uma unidade não mudam o escopo do vínculo.
--   * Contrato/salário, lotação, jornada e regra trabalhista são VERSÕES com vigência (nunca reescritas: encerra-se a anterior).
--   * Marcação bruta: uma linha por fonte+id externo; revisão na origem altera a linha (o histórico guarda a anterior); remoção na
--     origem muda a situação — nada é apagado.
--   * Folha por competência com versões e estados (importada → pendente de conferência → divergente/conferida → aprovada →
--     contabilizada; substituída). Aprovação por pessoa diferente de quem importou (também no banco).
--   * Nada aqui cria conta a pagar, baixa ou lançamento. A relação com contas a pagar é por CHAVE determinística
--     (colaboradores:folha:<competência>:<grupo>:<ref>) e por obrigacao_id em benefícios (VR/VT/adiantamento já lançados).
--   * Ações novas (MIGRAÇÃO RESTRITIVA: nenhuma concessão existente as recebe): colaboradores_ver, colaboradores_sensivel,
--     colaboradores_gerir, colaboradores_conferir, colaboradores_aprovar_folha. Leitura das tabelas exige colaboradores_ver
--     (além da sessão operacional).
--   * Retenção (LGPD): retencao_ate = desligamento + 5 anos; anonimização posterior é rotina separada (não incluída).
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
  "financeiro_v2.conferir_caixa_fisico", "financeiro_v2.configurar_despesa_compartilhada", "financeiro_v2.registrar_despesa_compartilhada", "financeiro_v2.colaboradores_ver", "financeiro_v2.colaboradores_sensivel", "financeiro_v2.colaboradores_gerir", "financeiro_v2.colaboradores_conferir", "financeiro_v2.colaboradores_aprovar_folha"]'::jsonb);

-- 1b) Histórico: as ações novas gravam o histórico dos próprios registros.
do $$
declare
  r record;
  expr text;
begin
  for r in select * from (values ('fv2_historico', 'fv2_historico_incluir', 'check', 'colaboradores_sensivel'), ('fv2_historico', 'fv2_historico_incluir', 'check', 'colaboradores_gerir'), ('fv2_historico', 'fv2_historico_incluir', 'check', 'colaboradores_conferir'), ('fv2_historico', 'fv2_historico_incluir', 'check', 'colaboradores_aprovar_folha')) as v(tabela, politica, parte, acao) loop
    select pg_get_expr(p.polwithcheck, p.polrelid) into expr
      from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace ns on ns.oid = c.relnamespace
     where ns.nspname = current_schema() and c.relname = r.tabela and p.polname = r.politica;
    if expr is null then
      raise exception 'Financeiro v2 0040: política %.% (%) não encontrada.', r.tabela, r.politica, r.parte;
    end if;
    execute format('alter policy %I on %I with check ((%s) or (select fv2_tem_acao(array[%L])))', r.politica, r.tabela, expr, 'financeiro_v2.' || r.acao);
  end loop;
end $$;

-- 2) COLABORADOR
create table fv2_colaborador (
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
  nome               text not null check (length(btrim(nome)) between 1 and 160),
  situacao           text not null check (situacao in ('ATIVO', 'AFASTADO', 'DESLIGADO')),
  documento_impressao text check (documento_impressao is null or documento_impressao ~ '^[0-9a-f]{64}$'),
  admissao           date,
  desligamento       date,
  retencao_ate       date,
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_colaborador add constraint fv2_colaborador_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_colaborador_chave_uq on fv2_colaborador (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_colaborador_sem_delete before delete on fv2_colaborador for each row execute function fv2_proibir_exclusao();
create trigger fv2_colaborador_sem_truncate before truncate on fv2_colaborador for each statement execute function fv2_proibir_exclusao();
create trigger fv2_colaborador_versao before update on fv2_colaborador for each row execute function fv2_guardar_versao();
create constraint trigger fv2_colaborador_historico after insert or update on fv2_colaborador deferrable initially deferred
  for each row execute function fv2_exigir_historico('COLABORADOR');
alter table fv2_colaborador enable row level security;
alter table fv2_colaborador force row level security;
create policy fv2_colaborador_escopo on fv2_colaborador
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_colaborador_ler on fv2_colaborador as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_colaborador_incluir on fv2_colaborador as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
create policy fv2_colaborador_alterar on fv2_colaborador as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
grant select, insert, update on fv2_colaborador to fv2_app;
create unique index fv2_colaborador_documento_uq on fv2_colaborador (organizacao_id, unidade_id, documento_impressao) where documento_impressao is not null;

-- 3) IDENTIFICADOR_EXTERNO
create table fv2_identificador_externo (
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
  tipo               text not null check (tipo in ('PIS', 'MATRICULA_DP', 'PONTO_EXTERNO', 'ESOCIAL', 'NOME_NO_DOCUMENTO')),
  fonte              text not null check (length(btrim(fonte)) between 1 and 60),
  valor              text not null check (length(btrim(valor)) between 1 and 120),
  situacao           text not null check (situacao in ('ATIVO', 'INATIVO')),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_identificador_externo add constraint fv2_identificador_externo_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_identificador_externo_chave_uq on fv2_identificador_externo (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_identificador_externo_sem_delete before delete on fv2_identificador_externo for each row execute function fv2_proibir_exclusao();
create trigger fv2_identificador_externo_sem_truncate before truncate on fv2_identificador_externo for each statement execute function fv2_proibir_exclusao();
create trigger fv2_identificador_externo_versao before update on fv2_identificador_externo for each row execute function fv2_guardar_versao();
create constraint trigger fv2_identificador_externo_historico after insert or update on fv2_identificador_externo deferrable initially deferred
  for each row execute function fv2_exigir_historico('IDENTIFICADOR_EXTERNO');
alter table fv2_identificador_externo enable row level security;
alter table fv2_identificador_externo force row level security;
create policy fv2_identificador_externo_escopo on fv2_identificador_externo
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_identificador_externo_ler on fv2_identificador_externo as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_identificador_externo_incluir on fv2_identificador_externo as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
create policy fv2_identificador_externo_alterar on fv2_identificador_externo as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
grant select, insert, update on fv2_identificador_externo to fv2_app;
create unique index fv2_identificador_externo_uq on fv2_identificador_externo (organizacao_id, unidade_id, tipo, fonte, valor) where situacao = 'ATIVO';
create index fv2_identificador_externo_colaborador on fv2_identificador_externo (organizacao_id, unidade_id, colaborador_id);

-- 4) CONTRATO_COLABORADOR
create table fv2_contrato_colaborador (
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
  salario_base_centavos bigint not null check (salario_base_centavos > 0),
  vigencia_inicio    date not null,
  vigencia_fim       date,
  situacao           text not null check (situacao in ('ATIVA', 'CANCELADA')),
  check (vigencia_fim is null or vigencia_fim >= vigencia_inicio),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_contrato_colaborador add constraint fv2_contrato_colaborador_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_contrato_colaborador_chave_uq on fv2_contrato_colaborador (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_contrato_colaborador_sem_delete before delete on fv2_contrato_colaborador for each row execute function fv2_proibir_exclusao();
create trigger fv2_contrato_colaborador_sem_truncate before truncate on fv2_contrato_colaborador for each statement execute function fv2_proibir_exclusao();
create trigger fv2_contrato_colaborador_versao before update on fv2_contrato_colaborador for each row execute function fv2_guardar_versao();
create constraint trigger fv2_contrato_colaborador_historico after insert or update on fv2_contrato_colaborador deferrable initially deferred
  for each row execute function fv2_exigir_historico('CONTRATO_COLABORADOR');
alter table fv2_contrato_colaborador enable row level security;
alter table fv2_contrato_colaborador force row level security;
create policy fv2_contrato_colaborador_escopo on fv2_contrato_colaborador
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_contrato_colaborador_ler on fv2_contrato_colaborador as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_contrato_colaborador_incluir on fv2_contrato_colaborador as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
create policy fv2_contrato_colaborador_alterar on fv2_contrato_colaborador as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
grant select, insert, update on fv2_contrato_colaborador to fv2_app;
create index fv2_contrato_colaborador_colaborador on fv2_contrato_colaborador (organizacao_id, unidade_id, colaborador_id);

-- 5) LOTACAO_COLABORADOR
create table fv2_lotacao_colaborador (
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
  unidade_lotacao_id uuid not null,
  centro_custo       text,
  principal          boolean not null,
  vigencia_inicio    date not null,
  vigencia_fim       date,
  situacao           text not null check (situacao in ('ATIVA', 'CANCELADA')),
  check (vigencia_fim is null or vigencia_fim >= vigencia_inicio),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_lotacao_colaborador add constraint fv2_lotacao_colaborador_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_lotacao_colaborador_chave_uq on fv2_lotacao_colaborador (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_lotacao_colaborador_sem_delete before delete on fv2_lotacao_colaborador for each row execute function fv2_proibir_exclusao();
create trigger fv2_lotacao_colaborador_sem_truncate before truncate on fv2_lotacao_colaborador for each statement execute function fv2_proibir_exclusao();
create trigger fv2_lotacao_colaborador_versao before update on fv2_lotacao_colaborador for each row execute function fv2_guardar_versao();
create constraint trigger fv2_lotacao_colaborador_historico after insert or update on fv2_lotacao_colaborador deferrable initially deferred
  for each row execute function fv2_exigir_historico('LOTACAO_COLABORADOR');
alter table fv2_lotacao_colaborador enable row level security;
alter table fv2_lotacao_colaborador force row level security;
create policy fv2_lotacao_colaborador_escopo on fv2_lotacao_colaborador
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_lotacao_colaborador_ler on fv2_lotacao_colaborador as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_lotacao_colaborador_incluir on fv2_lotacao_colaborador as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
create policy fv2_lotacao_colaborador_alterar on fv2_lotacao_colaborador as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
grant select, insert, update on fv2_lotacao_colaborador to fv2_app;
create index fv2_lotacao_colaborador_colaborador on fv2_lotacao_colaborador (organizacao_id, unidade_id, colaborador_id);

-- 6) JORNADA_PREVISTA
create table fv2_jornada_prevista (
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
  minutos_por_dia_semana jsonb not null check (jsonb_typeof(minutos_por_dia_semana) = 'array' and jsonb_array_length(minutos_por_dia_semana) = 7),
  vigencia_inicio    date not null,
  vigencia_fim       date,
  situacao           text not null check (situacao in ('ATIVA', 'CANCELADA')),
  check (vigencia_fim is null or vigencia_fim >= vigencia_inicio),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_jornada_prevista add constraint fv2_jornada_prevista_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_jornada_prevista_chave_uq on fv2_jornada_prevista (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_jornada_prevista_sem_delete before delete on fv2_jornada_prevista for each row execute function fv2_proibir_exclusao();
create trigger fv2_jornada_prevista_sem_truncate before truncate on fv2_jornada_prevista for each statement execute function fv2_proibir_exclusao();
create trigger fv2_jornada_prevista_versao before update on fv2_jornada_prevista for each row execute function fv2_guardar_versao();
create constraint trigger fv2_jornada_prevista_historico after insert or update on fv2_jornada_prevista deferrable initially deferred
  for each row execute function fv2_exigir_historico('JORNADA_PREVISTA');
alter table fv2_jornada_prevista enable row level security;
alter table fv2_jornada_prevista force row level security;
create policy fv2_jornada_prevista_escopo on fv2_jornada_prevista
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_jornada_prevista_ler on fv2_jornada_prevista as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_jornada_prevista_incluir on fv2_jornada_prevista as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir', 'financeiro_v2.colaboradores_conferir'])));
create policy fv2_jornada_prevista_alterar on fv2_jornada_prevista as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir', 'financeiro_v2.colaboradores_conferir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir', 'financeiro_v2.colaboradores_conferir'])));
grant select, insert, update on fv2_jornada_prevista to fv2_app;
create index fv2_jornada_prevista_colaborador on fv2_jornada_prevista (organizacao_id, unidade_id, colaborador_id);

-- 7) MARCACAO_PONTO
create table fv2_marcacao_ponto (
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
  momento            timestamptz not null,
  competencia        text not null check (competencia ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  fonte              text not null,
  id_externo         text not null,
  revisao            text not null,
  situacao           text not null check (situacao in ('VALIDA', 'REMOVIDA_NA_ORIGEM', 'SUBSTITUIDA')),
  unidade_jornada_id uuid,
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_marcacao_ponto add constraint fv2_marcacao_ponto_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_marcacao_ponto_chave_uq on fv2_marcacao_ponto (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_marcacao_ponto_sem_delete before delete on fv2_marcacao_ponto for each row execute function fv2_proibir_exclusao();
create trigger fv2_marcacao_ponto_sem_truncate before truncate on fv2_marcacao_ponto for each statement execute function fv2_proibir_exclusao();
create trigger fv2_marcacao_ponto_versao before update on fv2_marcacao_ponto for each row execute function fv2_guardar_versao();
create constraint trigger fv2_marcacao_ponto_historico after insert or update on fv2_marcacao_ponto deferrable initially deferred
  for each row execute function fv2_exigir_historico('MARCACAO_PONTO');
alter table fv2_marcacao_ponto enable row level security;
alter table fv2_marcacao_ponto force row level security;
create policy fv2_marcacao_ponto_escopo on fv2_marcacao_ponto
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_marcacao_ponto_ler on fv2_marcacao_ponto as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_marcacao_ponto_incluir on fv2_marcacao_ponto as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
create policy fv2_marcacao_ponto_alterar on fv2_marcacao_ponto as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
grant select, insert, update on fv2_marcacao_ponto to fv2_app;
create index fv2_marcacao_ponto_colaborador on fv2_marcacao_ponto (organizacao_id, unidade_id, colaborador_id, momento);
create index fv2_marcacao_ponto_competencia on fv2_marcacao_ponto (organizacao_id, unidade_id, competencia);

-- 8) AJUSTE_PONTO
create table fv2_ajuste_ponto (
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
  tipo               text not null check (tipo in ('INCLUIR', 'DESCONSIDERAR', 'ALTERAR_HORARIO', 'ABONAR')),
  marcacao_id        uuid,
  competencia        text not null,
  justificativa      text not null check (length(btrim(justificativa)) between 1 and 500),
  situacao           text not null check (situacao in ('ATIVO', 'CANCELADO')),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_ajuste_ponto add constraint fv2_ajuste_ponto_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_ajuste_ponto_chave_uq on fv2_ajuste_ponto (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_ajuste_ponto_sem_delete before delete on fv2_ajuste_ponto for each row execute function fv2_proibir_exclusao();
create trigger fv2_ajuste_ponto_sem_truncate before truncate on fv2_ajuste_ponto for each statement execute function fv2_proibir_exclusao();
create trigger fv2_ajuste_ponto_versao before update on fv2_ajuste_ponto for each row execute function fv2_guardar_versao();
create constraint trigger fv2_ajuste_ponto_historico after insert or update on fv2_ajuste_ponto deferrable initially deferred
  for each row execute function fv2_exigir_historico('AJUSTE_PONTO');
alter table fv2_ajuste_ponto enable row level security;
alter table fv2_ajuste_ponto force row level security;
create policy fv2_ajuste_ponto_escopo on fv2_ajuste_ponto
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_ajuste_ponto_ler on fv2_ajuste_ponto as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_ajuste_ponto_incluir on fv2_ajuste_ponto as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
create policy fv2_ajuste_ponto_alterar on fv2_ajuste_ponto as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
grant select, insert, update on fv2_ajuste_ponto to fv2_app;
create index fv2_ajuste_ponto_colaborador on fv2_ajuste_ponto (organizacao_id, unidade_id, colaborador_id);
create index fv2_ajuste_ponto_competencia on fv2_ajuste_ponto (organizacao_id, unidade_id, competencia);

-- 9) CONSOLIDADO_HORAS
create table fv2_consolidado_horas (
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
  competencia        text not null,
  origem             text not null check (origem in ('MARCACOES', 'PONTO_EXTERNO')),
  totais             jsonb not null check (jsonb_typeof(totais) = 'object'),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_consolidado_horas add constraint fv2_consolidado_horas_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_consolidado_horas_chave_uq on fv2_consolidado_horas (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_consolidado_horas_sem_delete before delete on fv2_consolidado_horas for each row execute function fv2_proibir_exclusao();
create trigger fv2_consolidado_horas_sem_truncate before truncate on fv2_consolidado_horas for each statement execute function fv2_proibir_exclusao();
create trigger fv2_consolidado_horas_versao before update on fv2_consolidado_horas for each row execute function fv2_guardar_versao();
create constraint trigger fv2_consolidado_horas_historico after insert or update on fv2_consolidado_horas deferrable initially deferred
  for each row execute function fv2_exigir_historico('CONSOLIDADO_HORAS');
alter table fv2_consolidado_horas enable row level security;
alter table fv2_consolidado_horas force row level security;
create policy fv2_consolidado_horas_escopo on fv2_consolidado_horas
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_consolidado_horas_ler on fv2_consolidado_horas as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_consolidado_horas_incluir on fv2_consolidado_horas as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
create policy fv2_consolidado_horas_alterar on fv2_consolidado_horas as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
grant select, insert, update on fv2_consolidado_horas to fv2_app;
create index fv2_consolidado_horas_colaborador on fv2_consolidado_horas (organizacao_id, unidade_id, colaborador_id);
create index fv2_consolidado_horas_competencia on fv2_consolidado_horas (organizacao_id, unidade_id, competencia);

-- 10) REGRA_TRABALHISTA
create table fv2_regra_trabalhista (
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
  tipo               text not null check (tipo in ('ADICIONAL_NOTURNO', 'HORA_EXTRA', 'DSR', 'FERIADO', 'BANCO_DE_HORAS', 'FALTA', 'ENCARGO_PATRONAL', 'DIVISOR_HORAS')),
  codigo             text,
  fonte              jsonb not null check (jsonb_typeof(fonte) = 'object' and length(btrim(coalesce(fonte->>'referencia', ''))) > 0),
  parametros         jsonb not null check (jsonb_typeof(parametros) = 'object'),
  vigencia_inicio    date not null,
  vigencia_fim       date,
  situacao           text not null check (situacao in ('ATIVA', 'CANCELADA')),
  check (vigencia_fim is null or vigencia_fim >= vigencia_inicio),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_regra_trabalhista add constraint fv2_regra_trabalhista_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_regra_trabalhista_chave_uq on fv2_regra_trabalhista (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_regra_trabalhista_sem_delete before delete on fv2_regra_trabalhista for each row execute function fv2_proibir_exclusao();
create trigger fv2_regra_trabalhista_sem_truncate before truncate on fv2_regra_trabalhista for each statement execute function fv2_proibir_exclusao();
create trigger fv2_regra_trabalhista_versao before update on fv2_regra_trabalhista for each row execute function fv2_guardar_versao();
create constraint trigger fv2_regra_trabalhista_historico after insert or update on fv2_regra_trabalhista deferrable initially deferred
  for each row execute function fv2_exigir_historico('REGRA_TRABALHISTA');
alter table fv2_regra_trabalhista enable row level security;
alter table fv2_regra_trabalhista force row level security;
create policy fv2_regra_trabalhista_escopo on fv2_regra_trabalhista
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_regra_trabalhista_ler on fv2_regra_trabalhista as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_regra_trabalhista_incluir on fv2_regra_trabalhista as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_aprovar_folha'])));
create policy fv2_regra_trabalhista_alterar on fv2_regra_trabalhista as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_aprovar_folha']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_aprovar_folha'])));
grant select, insert, update on fv2_regra_trabalhista to fv2_app;

-- 11) RUBRICA_FOLHA
create table fv2_rubrica_folha (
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
  codigo             text not null,
  natureza           text not null check (natureza in ('PROVENTO', 'DESCONTO', 'ENCARGO_PATRONAL', 'INFORMATIVA')),
  categoria_codigo   text,
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_rubrica_folha add constraint fv2_rubrica_folha_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_rubrica_folha_chave_uq on fv2_rubrica_folha (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_rubrica_folha_sem_delete before delete on fv2_rubrica_folha for each row execute function fv2_proibir_exclusao();
create trigger fv2_rubrica_folha_sem_truncate before truncate on fv2_rubrica_folha for each statement execute function fv2_proibir_exclusao();
create trigger fv2_rubrica_folha_versao before update on fv2_rubrica_folha for each row execute function fv2_guardar_versao();
create constraint trigger fv2_rubrica_folha_historico after insert or update on fv2_rubrica_folha deferrable initially deferred
  for each row execute function fv2_exigir_historico('RUBRICA_FOLHA');
alter table fv2_rubrica_folha enable row level security;
alter table fv2_rubrica_folha force row level security;
create policy fv2_rubrica_folha_escopo on fv2_rubrica_folha
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_rubrica_folha_ler on fv2_rubrica_folha as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_rubrica_folha_incluir on fv2_rubrica_folha as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_aprovar_folha'])));
create policy fv2_rubrica_folha_alterar on fv2_rubrica_folha as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_aprovar_folha']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_aprovar_folha'])));
grant select, insert, update on fv2_rubrica_folha to fv2_app;

-- 12) FOLHA_COMPETENCIA
create table fv2_folha_competencia (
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
  competencia        text not null check (competencia ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  origem             text not null check (origem in ('FOLHA_OFICIAL', 'DP')),
  versao_folha       integer not null check (versao_folha >= 1),
  versao_anterior_id uuid,
  estado             text not null check (estado in ('IMPORTADA', 'PENDENTE_CONFERENCIA', 'DIVERGENTE', 'CONFERIDA', 'APROVADA', 'CONTABILIZADA', 'SUBSTITUIDA')),
  itens              jsonb not null check (jsonb_typeof(itens) = 'array'),
  importada_por      uuid not null,
  aprovada_por       uuid,
  check (aprovada_por is null or aprovada_por <> importada_por),
  unique (organizacao_id, unidade_id, competencia, origem, versao_folha),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_folha_competencia add constraint fv2_folha_competencia_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_folha_competencia_chave_uq on fv2_folha_competencia (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_folha_competencia_sem_delete before delete on fv2_folha_competencia for each row execute function fv2_proibir_exclusao();
create trigger fv2_folha_competencia_sem_truncate before truncate on fv2_folha_competencia for each statement execute function fv2_proibir_exclusao();
create trigger fv2_folha_competencia_versao before update on fv2_folha_competencia for each row execute function fv2_guardar_versao();
create constraint trigger fv2_folha_competencia_historico after insert or update on fv2_folha_competencia deferrable initially deferred
  for each row execute function fv2_exigir_historico('FOLHA_COMPETENCIA');
alter table fv2_folha_competencia enable row level security;
alter table fv2_folha_competencia force row level security;
create policy fv2_folha_competencia_escopo on fv2_folha_competencia
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_folha_competencia_ler on fv2_folha_competencia as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_folha_competencia_incluir on fv2_folha_competencia as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir', 'financeiro_v2.colaboradores_aprovar_folha'])));
create policy fv2_folha_competencia_alterar on fv2_folha_competencia as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir', 'financeiro_v2.colaboradores_aprovar_folha']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir', 'financeiro_v2.colaboradores_aprovar_folha'])));
grant select, insert, update on fv2_folha_competencia to fv2_app;
create index fv2_folha_competencia_competencia on fv2_folha_competencia (organizacao_id, unidade_id, competencia);

-- 13) AJUSTE_RETROATIVO
create table fv2_ajuste_retroativo (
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
  folha_id           uuid not null,
  competencia        text not null,
  colaborador_id     uuid not null,
  diferenca_centavos bigint not null check (diferenca_centavos <> 0),
  situacao           text not null check (situacao in ('PENDENTE', 'APROVADO', 'CONTABILIZADO', 'CANCELADO')),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_ajuste_retroativo add constraint fv2_ajuste_retroativo_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_ajuste_retroativo_chave_uq on fv2_ajuste_retroativo (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_ajuste_retroativo_sem_delete before delete on fv2_ajuste_retroativo for each row execute function fv2_proibir_exclusao();
create trigger fv2_ajuste_retroativo_sem_truncate before truncate on fv2_ajuste_retroativo for each statement execute function fv2_proibir_exclusao();
create trigger fv2_ajuste_retroativo_versao before update on fv2_ajuste_retroativo for each row execute function fv2_guardar_versao();
create constraint trigger fv2_ajuste_retroativo_historico after insert or update on fv2_ajuste_retroativo deferrable initially deferred
  for each row execute function fv2_exigir_historico('AJUSTE_RETROATIVO');
alter table fv2_ajuste_retroativo enable row level security;
alter table fv2_ajuste_retroativo force row level security;
create policy fv2_ajuste_retroativo_escopo on fv2_ajuste_retroativo
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_ajuste_retroativo_ler on fv2_ajuste_retroativo as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_ajuste_retroativo_incluir on fv2_ajuste_retroativo as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir', 'financeiro_v2.colaboradores_aprovar_folha'])));
create policy fv2_ajuste_retroativo_alterar on fv2_ajuste_retroativo as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir', 'financeiro_v2.colaboradores_aprovar_folha']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir', 'financeiro_v2.colaboradores_aprovar_folha'])));
grant select, insert, update on fv2_ajuste_retroativo to fv2_app;
create index fv2_ajuste_retroativo_colaborador on fv2_ajuste_retroativo (organizacao_id, unidade_id, colaborador_id);
create index fv2_ajuste_retroativo_competencia on fv2_ajuste_retroativo (organizacao_id, unidade_id, competencia);

-- 14) BENEFICIO_COLABORADOR
create table fv2_beneficio_colaborador (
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
  tipo               text not null check (tipo in ('VR', 'VA', 'VT', 'ADIANTAMENTO', 'PLANO_SAUDE', 'OUTRO')),
  competencia        text not null,
  valor_centavos     bigint not null check (valor_centavos > 0),
  obrigacao_id       uuid,
  situacao           text not null check (situacao in ('ATIVO', 'CANCELADO')),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_beneficio_colaborador add constraint fv2_beneficio_colaborador_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_beneficio_colaborador_chave_uq on fv2_beneficio_colaborador (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_beneficio_colaborador_sem_delete before delete on fv2_beneficio_colaborador for each row execute function fv2_proibir_exclusao();
create trigger fv2_beneficio_colaborador_sem_truncate before truncate on fv2_beneficio_colaborador for each statement execute function fv2_proibir_exclusao();
create trigger fv2_beneficio_colaborador_versao before update on fv2_beneficio_colaborador for each row execute function fv2_guardar_versao();
create constraint trigger fv2_beneficio_colaborador_historico after insert or update on fv2_beneficio_colaborador deferrable initially deferred
  for each row execute function fv2_exigir_historico('BENEFICIO_COLABORADOR');
alter table fv2_beneficio_colaborador enable row level security;
alter table fv2_beneficio_colaborador force row level security;
create policy fv2_beneficio_colaborador_escopo on fv2_beneficio_colaborador
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_beneficio_colaborador_ler on fv2_beneficio_colaborador as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_beneficio_colaborador_incluir on fv2_beneficio_colaborador as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
create policy fv2_beneficio_colaborador_alterar on fv2_beneficio_colaborador as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
grant select, insert, update on fv2_beneficio_colaborador to fv2_app;
create unique index fv2_beneficio_obrigacao_uq on fv2_beneficio_colaborador (organizacao_id, unidade_id, obrigacao_id, colaborador_id) where obrigacao_id is not null;
create index fv2_beneficio_colaborador_colaborador on fv2_beneficio_colaborador (organizacao_id, unidade_id, colaborador_id);
create index fv2_beneficio_colaborador_competencia on fv2_beneficio_colaborador (organizacao_id, unidade_id, competencia);

-- 15) SINCRONIZACAO_PONTO
create table fv2_sincronizacao_ponto (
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
  fornecedor         text not null,
  modo               text not null check (modo in ('MANUAL', 'INCREMENTAL')),
  situacao           text not null check (situacao in ('EXECUTANDO', 'CONCLUIDA', 'CONCLUIDA_COM_ERROS', 'FALHOU')),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_sincronizacao_ponto add constraint fv2_sincronizacao_ponto_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_sincronizacao_ponto_chave_uq on fv2_sincronizacao_ponto (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_sincronizacao_ponto_sem_delete before delete on fv2_sincronizacao_ponto for each row execute function fv2_proibir_exclusao();
create trigger fv2_sincronizacao_ponto_sem_truncate before truncate on fv2_sincronizacao_ponto for each statement execute function fv2_proibir_exclusao();
create trigger fv2_sincronizacao_ponto_versao before update on fv2_sincronizacao_ponto for each row execute function fv2_guardar_versao();
create constraint trigger fv2_sincronizacao_ponto_historico after insert or update on fv2_sincronizacao_ponto deferrable initially deferred
  for each row execute function fv2_exigir_historico('SINCRONIZACAO_PONTO');
alter table fv2_sincronizacao_ponto enable row level security;
alter table fv2_sincronizacao_ponto force row level security;
create policy fv2_sincronizacao_ponto_escopo on fv2_sincronizacao_ponto
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_sincronizacao_ponto_ler on fv2_sincronizacao_ponto as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_sincronizacao_ponto_incluir on fv2_sincronizacao_ponto as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
create policy fv2_sincronizacao_ponto_alterar on fv2_sincronizacao_ponto as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
grant select, insert, update on fv2_sincronizacao_ponto to fv2_app;

-- 16) CONSULTA_SENSIVEL
create table fv2_consulta_sensivel (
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
  competencia        text,
  motivo             text not null check (length(btrim(motivo)) between 1 and 300),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_consulta_sensivel add constraint fv2_consulta_sensivel_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_consulta_sensivel_chave_uq on fv2_consulta_sensivel (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_consulta_sensivel_sem_delete before delete on fv2_consulta_sensivel for each row execute function fv2_proibir_exclusao();
create trigger fv2_consulta_sensivel_sem_truncate before truncate on fv2_consulta_sensivel for each statement execute function fv2_proibir_exclusao();
create trigger fv2_consulta_sensivel_versao before update on fv2_consulta_sensivel for each row execute function fv2_guardar_versao();
create constraint trigger fv2_consulta_sensivel_historico after insert or update on fv2_consulta_sensivel deferrable initially deferred
  for each row execute function fv2_exigir_historico('CONSULTA_SENSIVEL');
alter table fv2_consulta_sensivel enable row level security;
alter table fv2_consulta_sensivel force row level security;
create policy fv2_consulta_sensivel_escopo on fv2_consulta_sensivel
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_consulta_sensivel_ler on fv2_consulta_sensivel as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_consulta_sensivel_incluir on fv2_consulta_sensivel as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_sensivel', 'financeiro_v2.colaboradores_aprovar_folha'])));
create policy fv2_consulta_sensivel_alterar on fv2_consulta_sensivel as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_sensivel', 'financeiro_v2.colaboradores_aprovar_folha']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_sensivel', 'financeiro_v2.colaboradores_aprovar_folha'])));
grant select, insert, update on fv2_consulta_sensivel to fv2_app;
create index fv2_consulta_sensivel_colaborador on fv2_consulta_sensivel (organizacao_id, unidade_id, colaborador_id);
create index fv2_consulta_sensivel_competencia on fv2_consulta_sensivel (organizacao_id, unidade_id, competencia);

-- Regras de banco (uma função por tabela: PL/pgSQL não garante curto-circuito ao ler campos de NEW).
-- Marcação nunca muda de colaborador/fonte/id externo; folha fechada não muda itens; versões com vigência não se reescrevem.
create function fv2_marcacao_ponto_imutavel() returns trigger language plpgsql as $f$
begin
  if (new.colaborador_id, new.fonte, new.id_externo) is distinct from (old.colaborador_id, old.fonte, old.id_externo) then
    raise exception 'FV2: a marcação não muda de colaborador, fonte ou id externo' using errcode = 'FV010';
  end if;
  return new;
end $f$;
create trigger fv2_marcacao_ponto_imutavel before update on fv2_marcacao_ponto for each row execute function fv2_marcacao_ponto_imutavel();

create function fv2_folha_competencia_imutavel() returns trigger language plpgsql as $f$
begin
  if old.estado in ('APROVADA', 'CONTABILIZADA', 'SUBSTITUIDA') and new.itens is distinct from old.itens then
    raise exception 'FV2: folha fechada não muda itens — gere nova versão ou ajuste retroativo' using errcode = 'FV010';
  end if;
  if old.estado in ('CONTABILIZADA', 'SUBSTITUIDA') and new.estado <> old.estado then
    raise exception 'FV2: folha % não muda de estado', old.estado using errcode = 'FV010';
  end if;
  return new;
end $f$;
create trigger fv2_folha_competencia_imutavel before update on fv2_folha_competencia for each row execute function fv2_folha_competencia_imutavel();

create function fv2_versao_com_vigencia_imutavel() returns trigger language plpgsql as $f$
declare
  livres text[] := array['versao', 'atualizado_em', 'atualizado_por', 'vigencia_fim', 'situacao', 'extras'];
begin
  if (to_jsonb(old) - livres) is distinct from (to_jsonb(new) - livres) then
    raise exception 'FV2: versão com vigência não se reescreve — encerre e crie a seguinte' using errcode = 'FV010';
  end if;
  return new;
end $f$;
create trigger fv2_regra_trabalhista_imutavel before update on fv2_regra_trabalhista for each row execute function fv2_versao_com_vigencia_imutavel();
create trigger fv2_contrato_colaborador_imutavel before update on fv2_contrato_colaborador for each row execute function fv2_versao_com_vigencia_imutavel();
create trigger fv2_lotacao_colaborador_imutavel before update on fv2_lotacao_colaborador for each row execute function fv2_versao_com_vigencia_imutavel();
create trigger fv2_jornada_prevista_imutavel before update on fv2_jornada_prevista for each row execute function fv2_versao_com_vigencia_imutavel();

-- Tipos do histórico.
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
  end::regclass
$$;
