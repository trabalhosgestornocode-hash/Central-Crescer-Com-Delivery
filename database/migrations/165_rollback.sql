-- Rollback da 165. Recusa se algum vínculo usa um papel de cozinha (revogue/remova esses acessos antes). Os valores do
-- enum permanecem (o Postgres não remove valores de enum); sem vínculo e sem código, ficam inertes.
begin;
set local lock_timeout = '5s';
do $$ begin
  if exists (select 1 from usuarios_unidades where papel::text in ('kitchen', 'kitchen_editor'))
     or exists (select 1 from usuarios_organizacoes where papel::text in ('kitchen', 'kitchen_editor')) then
    raise exception 'ROLLBACK_165_RECUSADO: existem vínculos com papel de cozinha';
  end if;
end $$;
drop trigger if exists trg_uo_sem_papel_cozinha on usuarios_organizacoes;
drop function if exists public.trg_uo_sem_papel_cozinha();
-- auth_unidade_ids() volta à definição da 114 (só o Operador de Exibição fica de fora).
create or replace function public.auth_unidade_ids()
returns setof uuid
language sql stable security definer
set search_path to 'public'
as $$
  select unidade_id from usuarios_unidades
  where usuario_id = auth.uid() and ativo
    and papel is distinct from 'display_operator'::papel_acesso;
$$;
commit;
