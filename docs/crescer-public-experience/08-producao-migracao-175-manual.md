# Migração 175 em PRODUÇÃO — procedimento manual (SQL Editor)

A ferramenta `apply_migration` devolveu "Migration was declined" em produção (02/12, 16:28 UTC), como já acontecia no
teste. A confirmação é do próprio servidor do Supabase e não chega a você; por isso, não houve outra tentativa por
outro caminho.

**Pré-requisitos já cumpridos:**
- **Backup de produção:** feito e validado com restauração real. Está em
  `C:\Users\ponte\Documents\crescer-backups\producao-2026-12-02-pre-175\`, junto com o `LEIA-ME.md` do procedimento
  de restauração.
- **Migração 162:** instalada em produção por inteiro, mas **sem registro** no histórico.
- **Migração 175:** ausente.

## Projeto

| | |
|---|---|
| Produção | `uqybgauuxcrqzquultfu` ("Crescer Com Delivery") |
| SQL Editor | `https://supabase.com/dashboard/project/uqybgauuxcrqzquultfu/sql/new` |

Confira o identificador na barra de endereço antes de colar.

## Passo 1 — ANTES (valores medidos em 02/12, 16:29 UTC)

```sql
select
 (select count(*) from information_schema.tables where table_schema='public') as tabelas_public,                -- 195
 (select count(*) from information_schema.tables where table_schema='public' and table_name ~ '^site_') as ja_existem,  -- 0
 (select count(*) from storage.buckets where id='site-midias') as bucket_site,                                  -- 0
 (select md5(string_agg(table_name||'.'||column_name||':'||data_type||':'||is_nullable||':'||coalesce(column_default,''),'|' order by table_name, ordinal_position))
    from information_schema.columns where table_schema='public' and table_name !~ '^site_') as colunas_md5,      -- 0a405d688d1624c42ab33c661709e1ee
 (select md5(string_agg(schemaname||'.'||tablename||'.'||policyname||':'||coalesce(qual,'')||':'||coalesce(with_check,''),'|' order by schemaname, tablename, policyname))
    from pg_policies where tablename !~ '^site_') as policies_md5,                                              -- 8b69fad3e51764bbc390bfcf7463d3f2
 (select md5(string_agg(table_name||':'||grantee||':'||privilege_type,'|' order by table_name, grantee, privilege_type))
    from information_schema.role_table_grants where table_schema='public' and table_name !~ '^site_') as grants_md5,  -- b95c54e3a444916d592074db1fa18e5f
 (select md5(string_agg(p.proname||':'||md5(p.prosrc),'|' order by p.proname)) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public' and p.proname !~ '^site_') as funcoes_md5;                                           -- 1bed04f4a603729ccda4e91a624c24db
```

**Se `ja_existem` não for 0, pare.** Se algum md5 estiver diferente, outra frente mudou o banco desde 16:29. Nesse caso
não é bloqueio: anote os valores novos, porque o "depois" tem de repetir os **mesmos** valores do seu "antes".

## Passo 2 — aplicar

1. Abra `database/migrations/175_site_institucional.sql` da branch `feat/crescer-public-experience` (no Windows:
   `C:\dev\crescer-public\database\migrations\175_site_institucional.sql`).
2. Copie **todo** o conteúdo, de `begin;` a `commit;`, e cole numa consulta nova.
3. Clique em **Run** e espere "Success. No rows returned". Se der erro, nada fica gravado; me envie a mensagem.

## Passo 3 — registrar no histórico de migrações (mecanismo oficial do projeto)

**Em PRODUÇÃO:**

```sql
insert into supabase_migrations.schema_migrations (version, name)
values (to_char(now() at time zone 'utc', 'YYYYMMDDHH24MISS'), '175_site_institucional')
on conflict do nothing;
-- 162 já estava aplicada em produção, mas sem registro:
insert into supabase_migrations.schema_migrations (version, name)
values ('20261126000000', '162_nucleo_mentorados')
on conflict do nothing;
```

**No TESTE** (`wiqqsxnysbzhcrzrrean`), para reconciliar as aplicações manuais de 02/12 sem reaplicar nada:

```sql
insert into supabase_migrations.schema_migrations (version, name)
values ('20261202150000', '162_nucleo_mentorados'), ('20261202150100', '175_site_institucional')
on conflict do nothing;
```

## Passo 4 — DEPOIS (produção)

```sql
select
 (select count(*) from information_schema.tables where table_schema='public') as tabelas_public,              -- 204 (195 + 9)
 (select string_agg(c.relname||':'||case when c.relrowsecurity then 'rls' else 'SEM_RLS' end, ', ' order by c.relname)
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relname ~ '^site_') as rls,  -- 9 × ":rls"
 (select count(*) from pg_policies where tablename ~ '^site_') as policies,                                   -- 0
 (select count(*) from information_schema.role_table_grants where table_schema='public' and table_name ~ '^site_' and grantee in ('anon','authenticated')) as grants_clientes,  -- 0
 (select string_agg(p.proname, ', ' order by p.proname) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname ~ '^site_') as funcoes,  -- site_metrica_incrementar, site_somente_insercao
 (select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid where not t.tgisinternal and c.relname ~ '^site_') as gatilhos,  -- 6
 (select count(*) from public.site_configuracoes) as configuracoes,                                           -- 3
 (select valor->>'habilitado' from public.site_configuracoes where chave='hotmart') as hotmart,               -- false
 (select valor->>'destino' from public.site_configuracoes where chave='formulario') as formulario,            -- externo
 (select public::text from storage.buckets where id='site-midias') as bucket_publico,                        -- false
 (select count(*) from supabase_migrations.schema_migrations where name in ('162_nucleo_mentorados','175_site_institucional')) as registradas;  -- 2
```

Depois rode de novo a consulta do Passo 1: os quatro md5 precisam dar **exatamente** os mesmos valores. Isso prova
que nada do que já existia mudou.

## Passo 5 — me avise

Escreva "175 aplicada em produção". A partir daí eu:
1. confiro tudo pelo meu lado (só leitura);
2. faço o merge do PR #292;
3. acompanho o deploy automático do Render, com a landing desligada;
4. executo a homologação pós-deploy.

## Rollback

Rode `database/migrations/175_rollback.sql` no SQL Editor de produção. Ele remove só o que a 175 criou e, logo depois
da aplicação, ainda não há dado nenhum nessas tabelas. Se for preciso, apague também o registro no histórico:

```sql
delete from supabase_migrations.schema_migrations where name = '175_site_institucional';
```
