# Migrações 162 e 175 no projeto de TESTE — causa da recusa e procedimento manual

**Só no projeto de teste.** Nunca rode estes passos no projeto de produção.

## Causa da recusa

As 4 tentativas pela ferramenta `apply_migration` do Supabase voltaram com **"Migration was declined"**.

**Não foi o sistema de permissões do Claude Code.** As negações dele vêm com motivo e categoria (por exemplo,
"[Production Deploy]"); aqui não veio nenhum motivo.

A mensagem é do **próprio servidor MCP do Supabase**. A descrição da ferramenta avisa que comandos de alteração podem
"exigir que o usuário confirme antes de rodar". O servidor pede essa confirmação por um diálogo dele, e nesta sessão o
diálogo volta como **recusado** sem chegar a você. A tela não aparece, então a resposta automática é "não".

Repetir a tentativa não muda isso. Por isso, o caminho seguro é a aplicação manual pelo SQL Editor, abaixo. Não usei
nenhum outro mecanismo: `execute_sql` com DDL seria contornar a mesma confirmação.

## Projeto

| | |
|---|---|
| Projeto de **teste** | `wiqqsxnysbzhcrzrrean` (nome `teste-multiempresarial`) |
| Endereço do SQL Editor | `https://supabase.com/dashboard/project/wiqqsxnysbzhcrzrrean/sql/new` |
| Produção (**NÃO usar**) | `uqybgauuxcrqzquultfu` |

Antes de colar qualquer SQL, confira que a barra de endereço mostra `wiqqsxnysbzhcrzrrean`.

## Arquivos (branch `feat/crescer-public-experience`)

| Ordem | Arquivo | O que cria |
|---|---|---|
| 1 | `database/migrations/162_nucleo_mentorados.sql` | 6 tabelas `mentoria_*`, 2 funções, 3 gatilhos |
| 2 | `database/migrations/175_site_institucional.sql` | 9 tabelas `site_*`, 2 funções, 6 gatilhos, 3 configurações iniciais, bucket privado `site-midias` |
| — | `162_rollback.sql` / `175_rollback.sql` | removem só o que cada uma criou |

No Windows, os arquivos estão em `C:\dev\crescer-public\database\migrations\`. A 162 é idêntica à que já está na
`main`.

## Dependências

**Ambas:**
- tabelas `public.perfis(id)` e `public.organizacoes(id)`;
- função `public.set_updated_at()`;
- extensão `pgcrypto` (`gen_random_uuid`);
- papéis `anon` e `authenticated`.

**Só a 175:** o schema `storage`, para o bucket. Se ele não existir, a migração apenas pula o bucket.

**Entre as duas:** a 175 **não** depende da 162. O Site Institucional lê o Núcleo pelo backend, não por chave
estrangeira. Ainda assim, aplique a 162 primeiro: os estudos de caso precisam dela para funcionar.

Todas as dependências foram conferidas presentes no teste em 02/12.

## Passo 1 — consulta ANTES (copie o resultado)

```sql
select
 (select count(*) from information_schema.tables where table_schema='public') as tabelas_public,           -- esperado 151
 (select count(*) from information_schema.tables where table_schema='public' and table_name ~ '^(mentoria_|site_)') as ja_existem,  -- esperado 0
 (select count(*) from storage.buckets where id='site-midias') as bucket_site,                             -- esperado 0
 (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='set_updated_at') as set_updated_at,  -- esperado 1
 (select count(*) from pg_extension where extname='pgcrypto') as pgcrypto,                                -- esperado 1
 (select md5(string_agg(table_name||'.'||column_name||':'||data_type||':'||is_nullable||':'||coalesce(column_default,''),'|' order by table_name, ordinal_position))
    from information_schema.columns where table_schema='public' and table_name !~ '^(mentoria_|site_)') as colunas_md5,   -- esperado b4b2f4a88dd2ae2b7814f76d3a6fb11c
 (select md5(string_agg(schemaname||'.'||tablename||'.'||policyname||':'||coalesce(qual,'')||':'||coalesce(with_check,''),'|' order by schemaname, tablename, policyname))
    from pg_policies where tablename !~ '^(mentoria_|site_)') as policies_md5,                               -- esperado 0c48562b68f2a83df3b7eab34ef55548
 (select md5(string_agg(table_name||':'||grantee||':'||privilege_type,'|' order by table_name, grantee, privilege_type))
    from information_schema.role_table_grants where table_schema='public' and table_name !~ '^(mentoria_|site_)') as grants_md5;  -- esperado 8a576aa941e64ea38cca5764bfe6627d
```

**Se `ja_existem` não for 0, pare** e me avise: pode haver uma aplicação parcial.

## Passo 2 — aplicar a 162

1. Abra `162_nucleo_mentorados.sql` num editor de texto e copie **todo** o conteúdo, inclusive o `begin;` do início
   e o `commit;` do fim.
2. Cole numa consulta nova do SQL Editor e clique em **Run**.
3. Resultado esperado: "Success. No rows returned". Se houver erro, nada fica gravado (está tudo numa transação).
   Copie a mensagem e me envie.

## Passo 3 — aplicar a 175

Mesmo procedimento com `175_site_institucional.sql`, numa consulta nova.

## Passo 4 — registrar no histórico de migrações (opcional, recomendado)

Isso deixa a lista de migrações do projeto coerente com o resto do histórico.

```sql
insert into supabase_migrations.schema_migrations (version, name)
values ('20261202160000', '162_nucleo_mentorados'), ('20261202160100', '175_site_institucional')
on conflict do nothing;
```

## Passo 5 — consulta DEPOIS

```sql
select
 (select count(*) from information_schema.tables where table_schema='public') as tabelas_public,            -- esperado 166 (151 + 6 + 9)
 (select string_agg(c.relname||':'||case when c.relrowsecurity then 'rls' else 'SEM_RLS' end, ', ' order by c.relname)
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='public' and c.relkind='r' and c.relname ~ '^(mentoria_|site_)') as tabelas_rls,         -- todas ":rls"
 (select count(*) from pg_policies where tablename ~ '^(mentoria_|site_)') as policies_novas,               -- esperado 0 (só service_role)
 (select count(*) from information_schema.role_table_grants where table_schema='public'
     and table_name ~ '^(mentoria_|site_)' and grantee in ('anon','authenticated')) as grants_clientes,     -- esperado 0
 (select string_agg(p.proname, ', ' order by p.proname) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public' and p.proname ~ '^(mentoria_|site_)') as funcoes,   -- mentoria_apresentacao_imutavel, mentoria_importar_historico, site_metrica_incrementar, site_somente_insercao
 (select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid where not t.tgisinternal and c.relname ~ '^(mentoria_|site_)') as gatilhos,  -- esperado 9
 (select count(*) from pg_indexes where schemaname='public' and tablename ~ '^(mentoria_|site_)') as indices,  -- chaves + índices próprios (> 20)
 (select count(*) from public.site_configuracoes) as configuracoes,                                       -- esperado 3
 (select (valor->>'habilitado') from public.site_configuracoes where chave='hotmart') as hotmart_habilitado,    -- esperado false
 (select (valor->>'destino') from public.site_configuracoes where chave='formulario') as formulario_destino,    -- esperado externo
 (select public::text from storage.buckets where id='site-midias') as bucket_publico;                     -- esperado false
```

**Prova de que nada existente mudou:** rode de novo a consulta do Passo 1. As colunas `colunas_md5`, `policies_md5` e
`grants_md5` precisam dar **exatamente** os mesmos valores de antes (elas ignoram os prefixos novos).

## Passo 6 — me avise

Escreva "migrações aplicadas no teste" e cole o resultado do Passo 5. A partir daí, eu:
1. confiro pelo meu lado (só leitura);
2. executo a homologação integrada com contas descartáveis e dados sintéticos;
3. removo os registros descartáveis;
4. abro o PR da landing.

## Se precisar desfazer

Rode `175_rollback.sql` e depois `162_rollback.sql` (ordem inversa), com o mesmo procedimento de copiar e colar.
Eles apagam só o que as migrações criaram. No teste não há dado real nessas tabelas.
