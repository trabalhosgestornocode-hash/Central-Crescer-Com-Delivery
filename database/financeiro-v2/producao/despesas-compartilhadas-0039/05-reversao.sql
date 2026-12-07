-- 05 — REVERSÃO da 0039 (só se necessário; revisar antes). Antes: FV2_DESPESAS_COMPARTILHADAS=0 e concessões revogadas pela tela.
-- RECUSA (nada é feito) se houver regra/cobrança gravada, concessão com as ações ou autorização vinculada de despesa compartilhada.
begin;
-- REVERSÃO da 0039 (gerada; não editar à mão).
set local search_path = financeiro_v2, pg_catalog, public;
do $$ begin
  if exists (select 1 from fv2_relacao_compartilhada) or exists (select 1 from fv2_cobranca_compartilhada) then
    raise exception '0039 reversão: há regra ou cobrança compartilhada gravada — nada foi feito';
  end if;
  if exists (select 1 from fv2_concessao where acoes ?| array['financeiro_v2.configurar_despesa_compartilhada', 'financeiro_v2.registrar_despesa_compartilhada']) then
    raise exception '0039 reversão: há concessão com as ações de despesa compartilhada — revogue antes; nada foi feito';
  end if;
  if exists (select 1 from fv2_autorizacao_vinculada where finalidade = 'DESPESA_COMPARTILHADA') then
    raise exception '0039 reversão: há autorização vinculada de despesa compartilhada na trilha — nada foi feito';
  end if;
end $$;
drop table fv2_cobranca_compartilhada;
drop table fv2_relacao_compartilhada;
drop function fv2_despesa_compartilhada_da_chave();
drop function fv2_cobranca_compartilhada_fato();
drop function fv2_relacao_compartilhada_fato();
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
-- participação TEMPORÁRIA no guardião (igual ao aplicador de migrações) só para recriar a função dele; desfeita logo abaixo
grant fv2_guardiao to current_user;
grant create on schema financeiro_v2 to fv2_guardiao;
create or replace function fv2_abrir_sessao_vinculada(p_usuario uuid, p_principal_organizacao uuid, p_principal_unidade uuid, p_organizacao uuid,
  p_unidade uuid, p_validade_segundos integer, p_finalidade text, p_chave text, p_proposta uuid, p_nivel_autenticacao text,
  p_segundo_fator_em timestamptz)
returns text language plpgsql volatile security definer set search_path = pg_catalog, financeiro_v2, pg_temp as $$
declare
  token text := fv2__novo_token();
  exigidas text[] := array['financeiro_v2.aprovar', 'financeiro_v2.aplicar', 'financeiro_v2.registrar_intercompany'];
  sessao uuid;
  expira timestamptz;
begin
  if p_usuario is null or p_principal_organizacao is null or p_principal_unidade is null or p_organizacao is null or p_unidade is null then
    raise exception 'Financeiro v2: autorização vinculada incompleta.' using errcode = '22023';
  end if;
  if p_organizacao = p_principal_organizacao and p_unidade = p_principal_unidade then
    raise exception 'Financeiro v2: a autorização vinculada é para a OUTRA empresa da operação.' using errcode = '22023';
  end if;
  if p_finalidade is distinct from 'INTERCOMPANY' or coalesce(length(btrim(p_chave)), 0) not between 1 and 300 then
    raise exception 'Financeiro v2: autorização vinculada só para operação entre empresas, com a chave da operação.' using errcode = '22023';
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
  -- Compartilhada nas duas unidades: uma revogação em andamento nunca é "furada".
  perform fv2__trava_concessoes(p_principal_organizacao, p_principal_unidade, false);
  perform fv2__trava_concessoes(p_organizacao, p_unidade, false);
  -- a MESMA pessoa, com as permissões de aprovar a operação, NAS DUAS empresas (concessão gravada e ativa agora)
  if not exists (select 1 from fv2_concessao c where c.organizacao_id = p_principal_organizacao and c.unidade_id = p_principal_unidade
                  and c.usuario_id = p_usuario and c.situacao = 'ATIVA' and c.acoes ?& exigidas)
     or not exists (select 1 from fv2_concessao c where c.organizacao_id = p_organizacao and c.unidade_id = p_unidade
                  and c.usuario_id = p_usuario and c.situacao = 'ATIVA' and c.acoes ?& exigidas) then
    raise exception 'Financeiro v2: a pessoa precisa de aprovar, aplicar e registrar_intercompany nas duas empresas.' using errcode = 'FV020';
  end if;
  expira := clock_timestamp() + make_interval(secs => p_validade_segundos);
  insert into fv2_sessao_banco (token_hash, usuario_id, organizacao_id, unidade_id, finalidade, pode_escrever, acoes_autorizadas, referencia, expira_em)
  values (sha256(convert_to(token, 'UTF8')), p_usuario, p_organizacao, p_unidade, 'OPERACAO', true,
          '["financeiro_v2.registrar_intercompany", "financeiro_v2.ver"]'::jsonb, left('vinculada:INTERCOMPANY:' || p_chave, 200), expira)
  returning id into sessao;
  insert into fv2_autorizacao_vinculada (sessao_id, usuario_id, organizacao_id, unidade_id, principal_organizacao_id, principal_unidade_id,
    finalidade, chave, proposta_id, nivel_autenticacao, segundo_fator_em, expira_em)
  values (sessao, p_usuario, p_organizacao, p_unidade, p_principal_organizacao, p_principal_unidade, p_finalidade, p_chave, p_proposta,
          p_nivel_autenticacao, p_segundo_fator_em, expira);
  return token;
end $$;
revoke create on schema financeiro_v2 from fv2_guardiao;
revoke fv2_guardiao from current_user;
alter table fv2_autorizacao_vinculada drop constraint fv2_autorizacao_vinculada_finalidade_check;
alter table fv2_autorizacao_vinculada add constraint fv2_autorizacao_vinculada_finalidade_check check (finalidade = 'INTERCOMPANY');
do $$ declare r record; termo text := ' OR \( SELECT (financeiro_v2\.)?fv2_tem_acao\(ARRAY\[''financeiro_v2\.(configurar|registrar)_despesa_compartilhada''::text\]\) AS fv2_tem_acao\)'; w text; begin
  for r in select c.relname tabela, p.polname politica, pg_get_expr(p.polwithcheck, p.polrelid) w
             from pg_policy p join pg_class c on c.oid = p.polrelid
            where c.relnamespace = 'financeiro_v2'::regnamespace and c.relname = 'fv2_historico' and p.polname = 'fv2_historico_incluir' loop
    w := regexp_replace(r.w, termo, '', 'g');
    if w is distinct from r.w then execute format('alter policy %I on %I with check (%s)', r.politica, r.tabela, w); end if;
  end loop;
end $$;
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
delete from fv2_migracao where nome like '0039\_%';
do $$ begin
  if exists (select 1 from pg_policy p join pg_class c on c.oid = p.polrelid where c.relnamespace = 'financeiro_v2'::regnamespace
              and (coalesce(pg_get_expr(p.polqual, p.polrelid), '') || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')) ~ '_despesa_compartilhada')
     or exists (select 1 from pg_proc where pronamespace = 'financeiro_v2'::regnamespace and prosrc ~ '(DESPESA_COMPARTILHADA|_despesa_compartilhada|_compartilhada)') then
    raise exception '0039 reversão: ainda há referência à 0039 — nada foi feito';
  end if;
end $$;
commit;
