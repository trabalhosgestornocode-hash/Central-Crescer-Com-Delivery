-- Rollback da 164. Recusa se já houver ficha operacional gravada (modo de preparo, validade e alérgenos são dados da
-- operação; apagar perderia trabalho do cliente). As fotos no bucket não são removidas aqui (procedimento manual).
begin;
do $$ begin
  if exists (select 1 from ficha_operacional) then
    raise exception 'ROLLBACK_164_RECUSADO: existem fichas operacionais gravadas';
  end if;
end $$;
drop table if exists ficha_operacional;
drop function if exists trg_ficha_operacional_org();
commit;
