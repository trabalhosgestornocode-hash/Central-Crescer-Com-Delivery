-- Rollback da 182. Recusa se já houver conferências ou correções de quantidade registradas.
begin;
do $$ begin
  if exists (select 1 from catalogo_correcoes where tipo like 'quantidade_%') then raise exception 'ROLLBACK_182_RECUSADO: existem conferências de quantidade registradas'; end if;
end $$;
drop function if exists fn_corrigir_quantidades(uuid, jsonb, text, text, text);
drop function if exists fn_reverter_quantidades(uuid, uuid, text, text);
alter table catalogo_correcoes drop constraint if exists catalogo_correcoes_tipo_check;
alter table catalogo_correcoes add constraint catalogo_correcoes_tipo_check check (tipo in ('rendimento', 'custo_zero_declarar', 'custo_zero_revogar'));
alter table catalogo_correcoes drop constraint if exists catalogo_correcoes_entidade_check;
alter table catalogo_correcoes add constraint catalogo_correcoes_entidade_check check (entidade in ('produto', 'insumo'));
commit;
