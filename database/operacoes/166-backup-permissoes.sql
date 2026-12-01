-- ANTES da 166: guarda as permissões atuais (evidência + base do rollback). Idempotente: não sobrescreve um backup existente.
create schema if not exists backup_seg166;
revoke all on schema backup_seg166 from public, anon, authenticated;

create table if not exists backup_seg166.permissoes as
select table_name::text as tabela, grantee::text as papel, privilege_type::text as privilegio, now() as capturado_em
  from information_schema.role_table_grants
 where table_schema = 'public'
   and table_name in ('estoque','movimentacoes_estoque','lotes','pedidos_compra','pedidos_compra_itens','notas_fiscais',
                      'divergencias_compra','fornecedores','vendas','vendas_itens','vw_estoque_critico','vw_faturamento_diario','vw_produtos_vendidos');

create table if not exists backup_seg166.funcoes as
select p.proname::text as funcao, coalesce(nullif(a.grantee::regrole::text, '-'), 'PUBLIC') as papel, now() as capturado_em
  from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
 where p.pronamespace = 'public'::regnamespace and p.proname = 'fn_baixa_estoque_venda' and a.privilege_type = 'EXECUTE';

create table if not exists backup_seg166.politicas as
select tablename::text as tabela, policyname::text as politica, cmd::text as comando, roles::text as papeis, qual::text as usando, with_check::text as verificacao, now() as capturado_em
  from pg_policies
 where schemaname = 'public'
   and tablename in ('estoque','movimentacoes_estoque','lotes','pedidos_compra','pedidos_compra_itens','notas_fiscais',
                     'divergencias_compra','fornecedores','vendas','vendas_itens');

revoke all on all tables in schema backup_seg166 from public, anon, authenticated;

select (select count(*) from backup_seg166.permissoes) as permissoes, (select count(*) from backup_seg166.funcoes) as funcoes,
       (select count(*) from backup_seg166.politicas) as politicas;
