-- 01 — BACKUP VERIFICADO antes da 0039 (só cópia; nada é alterado). Rodar como o dono do banco. RECUSA se a cópia não bater.
-- Copia o que a 0039 altera: concessões, migrações, a trilha de autorizações vinculadas e as definições (funções, restrições, política).
begin;
create schema backup_0039_20261206;
create table backup_0039_20261206.concessao_fv2 as select * from financeiro_v2.fv2_concessao;
create table backup_0039_20261206.migracao_fv2 as select * from financeiro_v2.fv2_migracao;
create table backup_0039_20261206.autorizacao_vinculada_fv2 as select * from financeiro_v2.fv2_autorizacao_vinculada;
create table backup_0039_20261206.objetos as
  select 'funcao' tipo, p.proname nome, pg_get_functiondef(p.oid) definicao from pg_proc p
   where p.pronamespace = 'financeiro_v2'::regnamespace and p.proname in ('fv2_abrir_sessao_vinculada', 'fv2_tabela_do_tipo')
  union all select 'restricao', c.conname, pg_get_constraintdef(c.oid) from pg_constraint c
   where c.connamespace = 'financeiro_v2'::regnamespace and c.conname in ('fv2_concessao_acoes_lista', 'fv2_autorizacao_vinculada_finalidade_check')
  union all select 'politica', p.polname, jsonb_build_object('tabela', c.relname, 'check', pg_get_expr(p.polwithcheck, p.polrelid))::text
    from pg_policy p join pg_class c on c.oid = p.polrelid where c.relnamespace = 'financeiro_v2'::regnamespace and c.relname = 'fv2_historico' and p.polname = 'fv2_historico_incluir';
do $$ begin
  if (select md5(coalesce(string_agg(to_jsonb(c)::text, '|' order by c.id), '')) from financeiro_v2.fv2_concessao c)
     <> (select md5(coalesce(string_agg(to_jsonb(c)::text, '|' order by c.id), '')) from backup_0039_20261206.concessao_fv2 c) then raise exception '0039 backup: cópia das concessões não confere'; end if;
  if (select md5(coalesce(string_agg(nome || ':' || sha256, '|' order by nome), '')) from financeiro_v2.fv2_migracao)
     <> (select md5(coalesce(string_agg(nome || ':' || sha256, '|' order by nome), '')) from backup_0039_20261206.migracao_fv2) then raise exception '0039 backup: cópia das migrações não confere'; end if;
  if (select count(*) from financeiro_v2.fv2_autorizacao_vinculada) <> (select count(*) from backup_0039_20261206.autorizacao_vinculada_fv2) then raise exception '0039 backup: cópia da trilha vinculada não confere'; end if;
  if (select count(*) from backup_0039_20261206.objetos) <> 5 then raise exception '0039 backup: funções, restrições e política não copiadas (esperado 5)'; end if;
end $$;
revoke all on schema backup_0039_20261206 from public;
select (select count(*) from backup_0039_20261206.concessao_fv2) concessoes, (select count(*) from backup_0039_20261206.migracao_fv2) migracoes,
       (select count(*) from backup_0039_20261206.autorizacao_vinculada_fv2) autorizacoes_vinculadas, (select count(*) from backup_0039_20261206.objetos) objetos;
commit;
