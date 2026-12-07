-- Reversão da migração 0033 (tarefas do orquestrador). Só com o orquestrador DESLIGADO. As tabelas são renomeadas (preservadas), nunca apagadas.
begin;
do $$ begin
  if not exists (select 1 from mova.mova_migracao where nome = '0033_mova_tarefas.sql') then raise exception 'MOVA recuperação: 0033 não está aplicada — nada a desfazer'; end if;
  if exists (select 1 from mova.mova_migracao where nome > '0033_mova_tarefas.sql') then raise exception 'MOVA recuperação: há migrações depois da 0033 — desfazer essas primeiro'; end if;
end $$;
alter table mova.tarefa_historico rename to tarefa_historico_revertida_0033;
alter table mova.tarefa_vinculo rename to tarefa_vinculo_revertida_0033;
alter table mova.tarefa rename to tarefa_revertida_0033;
delete from mova.mova_migracao where nome = '0033_mova_tarefas.sql';
commit;
