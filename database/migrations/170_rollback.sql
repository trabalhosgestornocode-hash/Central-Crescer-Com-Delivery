-- Rollback da 170. RECUSA se houver período fechado.
begin;
do $$ begin
  if exists (select 1 from estoque_fechamentos) then raise exception 'ROLLBACK_170_RECUSADO: há períodos fechados'; end if;
end $$;
drop function if exists fn_estoque_fechar_periodo(uuid, uuid, date, date, text, uuid, text);
drop function if exists fn_estoque_cmv_real(uuid, uuid, date, date);
drop table if exists estoque_fechamentos;
drop function if exists trg_fechamento_sem_sobreposicao();
drop function if exists trg_fechamento_imutavel();
commit;
