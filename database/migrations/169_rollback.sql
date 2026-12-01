-- Rollback da 169. RECUSA se houver versão de ficha registrada ou histórico além da carga inicial.
begin;
do $$ begin
  if exists (select 1 from ficha_versoes) or exists (select 1 from insumo_custo_historico where origem <> 'carga_inicial') then
    raise exception 'ROLLBACK_169_RECUSADO: há histórico de custo ou versões de ficha registradas';
  end if;
end $$;
drop trigger if exists trg_insumo_custo_historico on insumos;
drop function if exists fn_ficha_registrar_versao(uuid, uuid, text, text);
drop function if exists fn_custo_insumo_em(uuid, timestamptz);
drop table if exists ficha_versoes;
drop table if exists insumo_custo_historico;
drop function if exists trg_insumo_custo_historico();
drop function if exists trg_historico_imutavel();
commit;
