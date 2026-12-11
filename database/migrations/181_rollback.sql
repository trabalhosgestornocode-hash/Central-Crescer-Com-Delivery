-- Rollback da 181. RECUSA se já houver versão homologada gravada: apagar perderia o retrato aprovado.
-- (Com versões, o rollback seguro é voltar o código mantendo a tabela.)
begin;
do $$ begin
  if exists (select 1 from ficha_versoes) then raise exception 'ROLLBACK_181_RECUSADO: existem versões homologadas'; end if;
end $$;
drop function if exists fn_restaurar_versao(uuid, uuid, int, text, text);
drop function if exists fn_homologar_fichas(uuid, jsonb, text, text);
drop function if exists fn_assinaturas(uuid, uuid[]);
drop function if exists fn_assinatura_ficha(uuid);
drop table if exists ficha_versoes;
drop function if exists trg_ficha_versao_imutavel();
commit;
