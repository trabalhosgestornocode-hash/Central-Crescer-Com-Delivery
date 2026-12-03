-- Reversão da migração 0032 (fechamento SAIPOS persistente). Só rodar com a rotina FECHAMENTO_SAIPOS_IMAGENS DESMONTADA.
-- As tabelas guardam as leituras das imagens, o histórico das sessões e os vínculos com o Financeiro: são renomeadas (preservadas),
-- nunca apagadas. Os registros do Financeiro (fechamento, envelope, sangria) e as imagens (mova.evidencia) não são tocados.
begin;
do $$ begin
  if not exists (select 1 from mova.mova_migracao where nome = '0032_mova_fechamento_saipos_persistente.sql') then raise exception 'MOVA recuperação: 0032 não está aplicada — nada a desfazer'; end if;
  if exists (select 1 from mova.mova_migracao where nome > '0032_mova_fechamento_saipos_persistente.sql') then raise exception 'MOVA recuperação: há migrações depois da 0032 — desfazer essas primeiro'; end if;
end $$;
alter table mova.fechamento_sessao_versao rename to fechamento_sessao_versao_revertida_0032;
alter table mova.fechamento_sessao rename to fechamento_sessao_revertida_0032;
alter table mova.fechamento_leitura rename to fechamento_leitura_revertida_0032;
delete from mova.mova_migracao where nome = '0032_mova_fechamento_saipos_persistente.sql';
commit;
