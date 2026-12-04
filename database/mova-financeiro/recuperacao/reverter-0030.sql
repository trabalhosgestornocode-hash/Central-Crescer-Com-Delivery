-- Reversão da migração 0030 (autorização individual de liberação de entregador). Só rodar com o MOVA de entregadores DESLIGADO.
-- A tabela guarda quem autorizou o quê (trilha de auditoria): é renomeada (preservada), nunca apagada.
begin;
do $$ begin
  if not exists (select 1 from mova.mova_migracao where nome = '0030_mova_autorizacao_liberacao_entregador.sql') then raise exception 'MOVA recuperação: 0030 não está aplicada — nada a desfazer'; end if;
  if exists (select 1 from mova.mova_migracao where nome > '0030_mova_autorizacao_liberacao_entregador.sql' and nome <> '0032_mova_fechamento_saipos_persistente.sql') then raise exception 'MOVA recuperação: há migrações depois da 0030 — desfazer essas primeiro'; end if;
end $$;
alter table mova.autorizacao_liberacao rename to autorizacao_liberacao_revertida_0030;
delete from mova.mova_migracao where nome = '0030_mova_autorizacao_liberacao_entregador.sql';
commit;
