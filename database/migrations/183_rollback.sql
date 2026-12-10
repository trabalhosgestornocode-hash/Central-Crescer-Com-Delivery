-- Rollback da 183. Recusa se já houver produto marcado como revenda.
begin;
do $$ begin
  if exists (select 1 from produtos where revenda) then raise exception 'ROLLBACK_183_RECUSADO: há produtos de revenda cadastrados'; end if;
end $$;
alter table produtos drop column if exists revenda;
commit;
