-- =====================================================================================================================
-- Financeiro v2 — migração 0039: DESPESAS COMPARTILHADAS ENTRE EMPRESAS DO GRUPO (Financeiro 3.0, 06/12/2026)
--
-- PROPOSTA. Espelho de aplicacao/despesasCompartilhadas.js e dominio/despesasCompartilhadas.js. NÃO aplicada em produção.
--
-- Caso de homologação: Subway Saci e Açaí no Grau Saci dividem aluguel, água e energia do mesmo ponto comercial.
--   * fv2_relacao_compartilhada: a REGRA autorizada nas empresas participantes (fornecedor, categoria, tipo de divisão —
--     percentual fixo, valor fixo ou variável por cobrança —, pagadora habitual, forma de pagamento, forma de acerto, vigência e
--     evidências). Um registro POR EMPRESA (cada uma no seu escopo, RLS), ligados pelo mesmo relacao_id. Alterar a regra = encerrar
--     a versão vigente e criar a seguinte (o histórico nunca é reescrito).
--   * fv2_cobranca_compartilhada: UMA cobrança do fornecedor (valor integral) dividida entre as empresas. Um registro por empresa,
--     ligados pelo mesmo cobranca_id. Cada empresa aponta só a SUA conta a pagar (a sua parte, a única despesa dela na DRE). A
--     empresa pagadora liga a saída INTEGRAL do extrato (uma única cobrança por saída) e as ANTECIPAÇÕES recebidas (uma entrada só
--     explica uma cobrança); reembolso posterior é a operação entre empresas que já existe (0034), só referenciada aqui.
--   * Nada aqui é receita, despesa ou lançamento: a despesa é a conta a pagar de cada parte; o resto é vínculo e explicação.
--   * Ações novas: configurar_despesa_compartilhada e registrar_despesa_compartilhada (MIGRAÇÃO RESTRITIVA: nenhuma concessão
--     existente as recebe).
--   * Autorização vinculada (0034) ganha a finalidade DESPESA_COMPARTILHADA: mesma pessoa, 2º fator recente, concessão nas duas
--     empresas, sessão de até 120 s restrita a ver + as duas ações novas e PRESA à chave da operação.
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
  "financeiro_v2.conferir_caixa_fisico", "financeiro_v2.configurar_despesa_compartilhada", "financeiro_v2.registrar_despesa_compartilhada"]'::jsonb);

-- 1b) Histórico: as duas ações gravam o histórico dos próprios registros (a sessão vinculada é estreita: sem `registrar`).
do $$
declare
  r record;
  expr text;
begin
  for r in select * from (values
      ('fv2_historico', 'fv2_historico_incluir', 'check', 'configurar_despesa_compartilhada'),
      ('fv2_historico', 'fv2_historico_incluir', 'check', 'registrar_despesa_compartilhada')
    ) as v(tabela, politica, parte, acao) loop
    select pg_get_expr(p.polwithcheck, p.polrelid) into expr
      from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace ns on ns.oid = c.relnamespace
     where ns.nspname = current_schema() and c.relname = r.tabela and p.polname = r.politica;
    if expr is null then
      raise exception 'Financeiro v2 0039: política %.% (%) não encontrada.', r.tabela, r.politica, r.parte;
    end if;
    execute format('alter policy %I on %I with check ((%s) or (select fv2_tem_acao(array[%L])))', r.politica, r.tabela, expr, 'financeiro_v2.' || r.acao);
  end loop;
end $$;

-- 2) Regra da relação compartilhada (uma versão por linha; uma linha por empresa participante).
create table fv2_relacao_compartilhada (
  seq                bigint generated always as identity,
  id                 uuid not null primary key,
  organizacao_id     uuid not null,
  unidade_id         uuid not null,
  versao             integer not null check (versao >= 1),
  criado_em          timestamptz not null,
  criado_por         uuid not null,
  atualizado_em      timestamptz not null,
  atualizado_por     uuid not null,
  chave_idempotencia text not null check (length(chave_idempotencia) between 1 and 400),
  impressao          text,
  extras             jsonb not null default '{}'::jsonb check (jsonb_typeof(extras) = 'object'),
  relacao_id         uuid not null,
  versao_regra       integer not null check (versao_regra >= 1),
  regra_anterior_id  uuid,
  participantes      jsonb not null check (jsonb_typeof(participantes) = 'array' and jsonb_array_length(participantes) between 2 and 5),
  categoria          text not null check (length(btrim(categoria)) between 1 and 80),
  fornecedor_nome    text not null check (length(btrim(fornecedor_nome)) between 1 and 200),
  fornecedor_chave   text not null check (length(btrim(fornecedor_chave)) between 1 and 200),
  tipo_divisao       text not null check (tipo_divisao in ('PERCENTUAL_FIXO', 'VALOR_FIXO', 'VARIAVEL_POR_COBRANCA')),
  pagadora           jsonb check (pagadora is null or jsonb_typeof(pagadora) = 'object'),
  forma_pagamento    text not null check (forma_pagamento in ('PIX', 'BOLETO', 'CONVENIO', 'DINHEIRO', 'TRANSFERENCIA', 'CARTAO', 'OUTRA')),
  forma_acerto       text not null check (forma_acerto in ('CADA_UM_PAGA', 'ANTECIPACAO', 'REEMBOLSO_POSTERIOR')),
  vigencia_inicio    date not null,
  vigencia_fim       date,
  situacao           text not null check (situacao in ('ATIVA', 'ENCERRADA')),
  evidencias         jsonb not null default '[]'::jsonb check (jsonb_typeof(evidencias) = 'array'),
  observacao         text check (observacao is null or length(observacao) <= 500),
  unique (organizacao_id, unidade_id, id),
  unique (organizacao_id, unidade_id, relacao_id, versao_regra),
  check (vigencia_fim is null or vigencia_fim >= vigencia_inicio),
  check (forma_acerto = 'CADA_UM_PAGA' or pagadora is not null),
  check (tipo_divisao = 'VARIAVEL_POR_COBRANCA' or jsonb_array_length(evidencias) >= 1),
  check (atualizado_em >= criado_em)
);
alter table fv2_relacao_compartilhada add constraint fv2_relacao_compartilhada_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_relacao_compartilhada_chave_uq on fv2_relacao_compartilhada (organizacao_id, unidade_id, chave_idempotencia);
create index fv2_relacao_compartilhada_vigente on fv2_relacao_compartilhada (organizacao_id, unidade_id, relacao_id) where situacao = 'ATIVA';
create trigger fv2_relacao_compartilhada_sem_delete before delete on fv2_relacao_compartilhada for each row execute function fv2_proibir_exclusao();
create trigger fv2_relacao_compartilhada_sem_truncate before truncate on fv2_relacao_compartilhada for each statement execute function fv2_proibir_exclusao();
create trigger fv2_relacao_compartilhada_versao before update on fv2_relacao_compartilhada for each row execute function fv2_guardar_versao();
create constraint trigger fv2_relacao_compartilhada_historico after insert or update on fv2_relacao_compartilhada deferrable initially deferred
  for each row execute function fv2_exigir_historico('RELACAO_COMPARTILHADA');

-- A regra é um FATO: só o encerramento (vigência fim, uma vez, e situação ATIVA → ENCERRADA) e evidências ACRESCENTADAS mudam.
-- A empresa do escopo precisa ser uma das participantes; percentuais fixos somam 100,00%; a pagadora é participante.
create function fv2_relacao_compartilhada_fato() returns trigger language plpgsql as $f$
declare
  livres text[] := array['versao', 'atualizado_em', 'atualizado_por', 'extras', 'vigencia_fim', 'situacao', 'evidencias'];
  soma bigint;
begin
  if tg_op = 'INSERT' then
    if not exists (select 1 from jsonb_array_elements(new.participantes) p
                    where (p->>'organizacaoId')::uuid = new.organizacao_id and (p->>'unidadeId')::uuid = new.unidade_id) then
      raise exception 'FV2: a empresa do registro precisa ser participante da despesa compartilhada' using errcode = 'FV010';
    end if;
    if new.tipo_divisao = 'PERCENTUAL_FIXO' then
      select sum((p->>'percentualBp')::bigint) into soma from jsonb_array_elements(new.participantes) p;
      if soma is distinct from 10000 then
        raise exception 'FV2: percentuais fixos da despesa compartilhada precisam somar 100,00%%' using errcode = 'FV010';
      end if;
    end if;
    if new.pagadora is not null and not exists (select 1 from jsonb_array_elements(new.participantes) p
        where p->>'organizacaoId' = new.pagadora->>'organizacaoId' and p->>'unidadeId' = new.pagadora->>'unidadeId') then
      raise exception 'FV2: a pagadora habitual precisa ser participante' using errcode = 'FV010';
    end if;
    if new.situacao <> 'ATIVA' then
      raise exception 'FV2: a regra nasce ativa' using errcode = 'FV010';
    end if;
    return new;
  end if;
  if (to_jsonb(old) - livres) is distinct from (to_jsonb(new) - livres) then
    raise exception 'FV2: a regra da despesa compartilhada não se reescreve — encerre e crie a versão seguinte' using errcode = 'FV010';
  end if;
  if old.situacao = 'ENCERRADA' and (new.situacao <> 'ENCERRADA' or new.vigencia_fim is distinct from old.vigencia_fim) then
    raise exception 'FV2: regra encerrada não reabre nem muda a vigência' using errcode = 'FV010';
  end if;
  if new.situacao = 'ENCERRADA' and new.vigencia_fim is null then
    raise exception 'FV2: encerrar a regra exige o fim da vigência' using errcode = 'FV010';
  end if;
  if old.vigencia_fim is not null and new.vigencia_fim is distinct from old.vigencia_fim then
    raise exception 'FV2: o fim da vigência só se informa uma vez' using errcode = 'FV010';
  end if;
  if jsonb_array_length(new.evidencias) < jsonb_array_length(old.evidencias)
     or coalesce((select jsonb_agg(e order by i) from jsonb_array_elements(new.evidencias) with ordinality t(e, i) where i <= jsonb_array_length(old.evidencias)), '[]'::jsonb) is distinct from old.evidencias then
    raise exception 'FV2: evidências da regra só se acrescentam' using errcode = 'FV010';
  end if;
  return new;
end $f$;
create trigger fv2_relacao_compartilhada_fato before insert or update on fv2_relacao_compartilhada for each row execute function fv2_relacao_compartilhada_fato();

alter table fv2_relacao_compartilhada enable row level security;
alter table fv2_relacao_compartilhada force row level security;
create policy fv2_relacao_compartilhada_escopo on fv2_relacao_compartilhada
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_relacao_compartilhada_ler on fv2_relacao_compartilhada as restrictive for select using ((select fv2_sessao_operacional()));
create policy fv2_relacao_compartilhada_incluir on fv2_relacao_compartilhada as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.configurar_despesa_compartilhada'])));
create policy fv2_relacao_compartilhada_alterar on fv2_relacao_compartilhada as restrictive for update
  using ((select fv2_tem_acao(array['financeiro_v2.configurar_despesa_compartilhada'])))
  with check ((select fv2_tem_acao(array['financeiro_v2.configurar_despesa_compartilhada'])));
grant select, insert, update on fv2_relacao_compartilhada to fv2_app;

-- 3) Cobrança compartilhada (um registro por empresa participante, ligados pelo cobranca_id).
create table fv2_cobranca_compartilhada (
  seq                       bigint generated always as identity,
  id                        uuid not null primary key,
  organizacao_id            uuid not null,
  unidade_id                uuid not null,
  versao                    integer not null check (versao >= 1),
  criado_em                 timestamptz not null,
  criado_por                uuid not null,
  atualizado_em             timestamptz not null,
  atualizado_por            uuid not null,
  chave_idempotencia        text not null check (length(chave_idempotencia) between 1 and 400),
  impressao                 text,
  extras                    jsonb not null default '{}'::jsonb check (jsonb_typeof(extras) = 'object'),
  cobranca_id               uuid not null,
  relacao_id                uuid not null,
  regra_id                  uuid not null,
  descricao                 text not null check (length(btrim(descricao)) between 1 and 300),
  categoria                 text not null,
  fornecedor_nome           text not null,
  competencia               text not null check (competencia ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  data_emissao              date,
  vencimento                date not null,
  valor_integral_centavos   bigint not null check (valor_integral_centavos > 0),
  partes                    jsonb not null check (jsonb_typeof(partes) = 'array' and jsonb_array_length(partes) between 2 and 5),
  residual_centavos         bigint not null check (residual_centavos >= 0),
  modalidade                text not null check (modalidade in ('CADA_UM_PAGA', 'ANTECIPACAO', 'REEMBOLSO_POSTERIOR')),
  pagadora                  jsonb check (pagadora is null or jsonb_typeof(pagadora) = 'object'),
  obrigacao_id              uuid,
  parte_centavos            bigint not null check (parte_centavos >= 0),
  movimentacao_integral_id  uuid,
  antecipacao_ids           uuid[] not null default '{}',
  intercompany_vinculo_ids  uuid[] not null default '{}',
  situacao                  text not null check (situacao in ('REGISTRADA', 'CONCILIADA_PARCIAL', 'CONCILIADA')),
  evidencias                jsonb not null default '[]'::jsonb check (jsonb_typeof(evidencias) = 'array'),
  divergencias              jsonb not null default '[]'::jsonb check (jsonb_typeof(divergencias) = 'array'),
  conciliacoes              jsonb not null default '[]'::jsonb check (jsonb_typeof(conciliacoes) = 'array'),
  unique (organizacao_id, unidade_id, id),
  unique (organizacao_id, unidade_id, cobranca_id),
  check (modalidade = 'CADA_UM_PAGA' or pagadora is not null),
  check (parte_centavos <= valor_integral_centavos),
  check (atualizado_em >= criado_em)
);
alter table fv2_cobranca_compartilhada add constraint fv2_cobranca_compartilhada_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
alter table fv2_cobranca_compartilhada add constraint fv2_cobranca_compartilhada_regra_fk foreign key (organizacao_id, unidade_id, regra_id) references fv2_relacao_compartilhada (organizacao_id, unidade_id, id);
create unique index fv2_cobranca_compartilhada_chave_uq on fv2_cobranca_compartilhada (organizacao_id, unidade_id, chave_idempotencia);
-- Uma conta a pagar é a parte de UMA cobrança; uma saída do extrato paga UMA cobrança inteira.
create unique index fv2_cobranca_compartilhada_obrigacao_uq on fv2_cobranca_compartilhada (organizacao_id, unidade_id, obrigacao_id) where obrigacao_id is not null;
create unique index fv2_cobranca_compartilhada_saida_uq on fv2_cobranca_compartilhada (organizacao_id, unidade_id, movimentacao_integral_id) where movimentacao_integral_id is not null;
create index fv2_cobranca_compartilhada_competencia on fv2_cobranca_compartilhada (organizacao_id, unidade_id, competencia);
create trigger fv2_cobranca_compartilhada_sem_delete before delete on fv2_cobranca_compartilhada for each row execute function fv2_proibir_exclusao();
create trigger fv2_cobranca_compartilhada_sem_truncate before truncate on fv2_cobranca_compartilhada for each statement execute function fv2_proibir_exclusao();
create trigger fv2_cobranca_compartilhada_versao before update on fv2_cobranca_compartilhada for each row execute function fv2_guardar_versao();
create constraint trigger fv2_cobranca_compartilhada_historico after insert or update on fv2_cobranca_compartilhada deferrable initially deferred
  for each row execute function fv2_exigir_historico('COBRANCA_COMPARTILHADA');

-- Fato da cobrança imutável; vínculos só se ACRESCENTAM (saída integral uma vez, antecipações e reembolsos crescem) e cada
-- movimentação explica UMA cobrança só (nunca saída integral de uma e antecipação de outra) — proteção contra contar duas vezes.
create function fv2_cobranca_compartilhada_fato() returns trigger language plpgsql as $f$
declare
  livres text[] := array['versao', 'atualizado_em', 'atualizado_por', 'extras', 'movimentacao_integral_id', 'antecipacao_ids', 'intercompany_vinculo_ids', 'situacao', 'conciliacoes', 'evidencias'];
  m record;
  a uuid;
  soma bigint;
begin
  if tg_op = 'INSERT' then
    if not exists (select 1 from jsonb_array_elements(new.partes) p
                    where (p->>'organizacaoId')::uuid = new.organizacao_id and (p->>'unidadeId')::uuid = new.unidade_id and (p->>'valorCentavos')::bigint = new.parte_centavos) then
      raise exception 'FV2: a parte desta empresa precisa constar da cobrança compartilhada' using errcode = 'FV010';
    end if;
    select sum((p->>'valorCentavos')::bigint) into soma from jsonb_array_elements(new.partes) p;
    if soma + new.residual_centavos <> new.valor_integral_centavos then
      raise exception 'FV2: partes + residual precisam ser o valor integral da cobrança' using errcode = 'FV010';
    end if;
    if new.movimentacao_integral_id is not null or cardinality(new.antecipacao_ids) <> 0 or cardinality(new.intercompany_vinculo_ids) <> 0 or jsonb_array_length(new.conciliacoes) <> 0 then
      raise exception 'FV2: a cobrança nasce sem vínculos bancários' using errcode = 'FV010';
    end if;
    if new.obrigacao_id is not null then
      select o.* into m from fv2_obrigacao o where o.organizacao_id = new.organizacao_id and o.unidade_id = new.unidade_id and o.id = new.obrigacao_id;
      if not found or m.situacao = 'CANCELADA' or m.valor_base_centavos <> new.parte_centavos then
        raise exception 'FV2: a conta da parte precisa existir nesta empresa, não cancelada e do valor da parte' using errcode = 'FV010';
      end if;
    end if;
    return new;
  end if;
  if (to_jsonb(old) - livres) is distinct from (to_jsonb(new) - livres) then
    raise exception 'FV2: o fato da cobrança compartilhada não pode ser alterado' using errcode = 'FV010';
  end if;
  if old.movimentacao_integral_id is not null and new.movimentacao_integral_id is distinct from old.movimentacao_integral_id then
    raise exception 'FV2: a saída integral ligada à cobrança não se troca' using errcode = 'FV010';
  end if;
  if not (new.antecipacao_ids @> old.antecipacao_ids) or not (new.intercompany_vinculo_ids @> old.intercompany_vinculo_ids)
     or jsonb_array_length(new.conciliacoes) < jsonb_array_length(old.conciliacoes)
     or coalesce((select jsonb_agg(e order by i) from jsonb_array_elements(new.conciliacoes) with ordinality t(e, i) where i <= jsonb_array_length(old.conciliacoes)), '[]'::jsonb) is distinct from old.conciliacoes
     or jsonb_array_length(new.evidencias) < jsonb_array_length(old.evidencias) then
    raise exception 'FV2: vínculos e conciliações da cobrança só se acrescentam' using errcode = 'FV010';
  end if;
  if new.movimentacao_integral_id is not null and old.movimentacao_integral_id is null then
    select x.* into m from fv2_movimentacao x where x.organizacao_id = new.organizacao_id and x.unidade_id = new.unidade_id and x.id = new.movimentacao_integral_id;
    if not found or m.sentido <> 'SAIDA' or m.situacao <> 'VALIDA' or new.pagadora is null
       or new.pagadora->>'organizacaoId' <> new.organizacao_id::text or new.pagadora->>'unidadeId' <> new.unidade_id::text then
      raise exception 'FV2: só a empresa pagadora liga a saída integral, válida, do seu extrato' using errcode = 'FV010';
    end if;
    if exists (select 1 from fv2_cobranca_compartilhada c where c.organizacao_id = new.organizacao_id and c.unidade_id = new.unidade_id and c.id <> new.id and new.movimentacao_integral_id = any (c.antecipacao_ids)) then
      raise exception 'FV2: esta movimentação já explica outra cobrança compartilhada' using errcode = 'FV010';
    end if;
  end if;
  foreach a in array new.antecipacao_ids loop
    if a = any (old.antecipacao_ids) then continue; end if;
    select x.* into m from fv2_movimentacao x where x.organizacao_id = new.organizacao_id and x.unidade_id = new.unidade_id and x.id = a;
    if not found or m.sentido <> 'ENTRADA' or m.situacao <> 'VALIDA' then
      raise exception 'FV2: antecipação é uma ENTRADA válida desta empresa' using errcode = 'FV010';
    end if;
    if exists (select 1 from fv2_cobranca_compartilhada c where c.organizacao_id = new.organizacao_id and c.unidade_id = new.unidade_id
                and (c.movimentacao_integral_id = a or (c.id <> new.id and a = any (c.antecipacao_ids)))) then
      raise exception 'FV2: esta entrada já explica outra cobrança compartilhada' using errcode = 'FV010';
    end if;
  end loop;
  return new;
end $f$;
create trigger fv2_cobranca_compartilhada_fato before insert or update on fv2_cobranca_compartilhada for each row execute function fv2_cobranca_compartilhada_fato();

alter table fv2_cobranca_compartilhada enable row level security;
alter table fv2_cobranca_compartilhada force row level security;
create policy fv2_cobranca_compartilhada_escopo on fv2_cobranca_compartilhada
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_cobranca_compartilhada_ler on fv2_cobranca_compartilhada as restrictive for select using ((select fv2_sessao_operacional()));
create policy fv2_cobranca_compartilhada_incluir on fv2_cobranca_compartilhada as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.registrar_despesa_compartilhada'])));
create policy fv2_cobranca_compartilhada_alterar on fv2_cobranca_compartilhada as restrictive for update
  using ((select fv2_tem_acao(array['financeiro_v2.registrar_despesa_compartilhada'])))
  with check ((select fv2_tem_acao(array['financeiro_v2.registrar_despesa_compartilhada'])));
grant select, insert, update on fv2_cobranca_compartilhada to fv2_app;

-- 4) Sessão VINCULADA de despesa compartilhada só grava os registros da SUA chave (o lado da outra empresa da operação).
create function fv2_despesa_compartilhada_da_chave() returns trigger language plpgsql as $f$
declare
  ch text := fv2__chave_vinculada();
begin
  if ch is null then
    return new;
  end if;
  if new.chave_idempotencia not like ('despesa-compartilhada:' || ch || ':%') then
    raise exception 'Financeiro v2: a autorização vinculada não cobre este registro de despesa compartilhada.' using errcode = '42501';
  end if;
  return new;
end $f$;
create trigger fv2_relacao_compartilhada_chave_vinculada before insert or update on fv2_relacao_compartilhada for each row execute function fv2_despesa_compartilhada_da_chave();
create trigger fv2_cobranca_compartilhada_chave_vinculada before insert or update on fv2_cobranca_compartilhada for each row execute function fv2_despesa_compartilhada_da_chave();

-- 5) Autorização vinculada: finalidade DESPESA_COMPARTILHADA (as regras da INTERCOMPANY ficam idênticas).
alter table fv2_autorizacao_vinculada drop constraint if exists fv2_autorizacao_vinculada_finalidade_check;
alter table fv2_autorizacao_vinculada add constraint fv2_autorizacao_vinculada_finalidade_check check (finalidade in ('INTERCOMPANY', 'DESPESA_COMPARTILHADA'));

create or replace function fv2_abrir_sessao_vinculada(p_usuario uuid, p_principal_organizacao uuid, p_principal_unidade uuid, p_organizacao uuid,
  p_unidade uuid, p_validade_segundos integer, p_finalidade text, p_chave text, p_proposta uuid, p_nivel_autenticacao text,
  p_segundo_fator_em timestamptz)
returns text language plpgsql volatile security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  token text := fv2__novo_token();
  exigidas text[];
  autorizadas jsonb;
  sessao uuid;
  expira timestamptz;
begin
  if p_usuario is null or p_principal_organizacao is null or p_principal_unidade is null or p_organizacao is null or p_unidade is null then
    raise exception 'Financeiro v2: autorização vinculada incompleta.' using errcode = '22023';
  end if;
  if p_organizacao = p_principal_organizacao and p_unidade = p_principal_unidade then
    raise exception 'Financeiro v2: a autorização vinculada é para a OUTRA empresa da operação.' using errcode = '22023';
  end if;
  if p_finalidade = 'INTERCOMPANY' then
    exigidas := array['financeiro_v2.aprovar', 'financeiro_v2.aplicar', 'financeiro_v2.registrar_intercompany'];
    autorizadas := '["financeiro_v2.registrar_intercompany", "financeiro_v2.ver"]'::jsonb;
  elsif p_finalidade = 'DESPESA_COMPARTILHADA' then
    exigidas := array['financeiro_v2.configurar_despesa_compartilhada', 'financeiro_v2.registrar_despesa_compartilhada'];
    autorizadas := '["financeiro_v2.configurar_despesa_compartilhada", "financeiro_v2.registrar_despesa_compartilhada", "financeiro_v2.ver"]'::jsonb;
  else
    raise exception 'Financeiro v2: autorização vinculada só para operação entre empresas ou despesa compartilhada.' using errcode = '22023';
  end if;
  if coalesce(length(btrim(p_chave)), 0) not between 1 and 300 then
    raise exception 'Financeiro v2: autorização vinculada exige a chave da operação.' using errcode = '22023';
  end if;
  if p_validade_segundos is null or p_validade_segundos < 1 or p_validade_segundos > 120 then
    raise exception 'Financeiro v2: autorização vinculada vale no máximo 120 s.' using errcode = '22023';
  end if;
  if p_nivel_autenticacao is distinct from 'aal2' or p_segundo_fator_em is null
     or p_segundo_fator_em < clock_timestamp() - interval '10 minutes' or p_segundo_fator_em > clock_timestamp() + interval '1 minute' then
    raise exception 'Financeiro v2: a autorização vinculada exige segundo fator recente (aal2, últimos 10 minutos).' using errcode = 'FV020';
  end if;
  if not exists (select 1 from fv2_escopo e where e.organizacao_id = p_organizacao and e.unidade_id = p_unidade)
     or not exists (select 1 from fv2_escopo e where e.organizacao_id = p_principal_organizacao and e.unidade_id = p_principal_unidade) then
    raise exception 'Financeiro v2: escopo não configurado.' using errcode = 'FV020';
  end if;
  perform fv2__trava_concessoes(p_principal_organizacao, p_principal_unidade, false);
  perform fv2__trava_concessoes(p_organizacao, p_unidade, false);
  if not exists (select 1 from fv2_concessao c where c.organizacao_id = p_principal_organizacao and c.unidade_id = p_principal_unidade
                  and c.usuario_id = p_usuario and c.situacao = 'ATIVA' and c.acoes ?& exigidas)
     or not exists (select 1 from fv2_concessao c where c.organizacao_id = p_organizacao and c.unidade_id = p_unidade
                  and c.usuario_id = p_usuario and c.situacao = 'ATIVA' and c.acoes ?& exigidas) then
    raise exception 'Financeiro v2: a pessoa precisa das permissões da operação nas duas empresas.' using errcode = 'FV020';
  end if;
  expira := clock_timestamp() + make_interval(secs => p_validade_segundos);
  insert into fv2_sessao_banco (token_hash, usuario_id, organizacao_id, unidade_id, finalidade, pode_escrever, acoes_autorizadas, referencia, expira_em)
  values (sha256(convert_to(token, 'UTF8')), p_usuario, p_organizacao, p_unidade, 'OPERACAO', true,
          autorizadas, left('vinculada:' || p_finalidade || ':' || p_chave, 200), expira)
  returning id into sessao;
  insert into fv2_autorizacao_vinculada (sessao_id, usuario_id, organizacao_id, unidade_id, principal_organizacao_id, principal_unidade_id,
    finalidade, chave, proposta_id, nivel_autenticacao, segundo_fator_em, expira_em)
  values (sessao, p_usuario, p_organizacao, p_unidade, p_principal_organizacao, p_principal_unidade, p_finalidade, p_chave, p_proposta,
          p_nivel_autenticacao, p_segundo_fator_em, expira);
  return token;
end $$;
alter function fv2_abrir_sessao_vinculada(uuid, uuid, uuid, uuid, uuid, integer, text, text, uuid, text, timestamptz) owner to fv2_guardiao;
revoke all on function fv2_abrir_sessao_vinculada(uuid, uuid, uuid, uuid, uuid, integer, text, text, uuid, text, timestamptz) from public;
grant execute on function fv2_abrir_sessao_vinculada(uuid, uuid, uuid, uuid, uuid, integer, text, text, uuid, text, timestamptz) to fv2_autoridade;

-- 6) Tipos do histórico.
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
  end::regclass
$$;
