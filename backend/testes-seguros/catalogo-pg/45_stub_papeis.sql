-- STUB (banco DESCARTÁVEL) dos vínculos e do papel_acesso como estão em produção ANTES da 165 (112 + 113 + 114).
\set ON_ERROR_STOP on
do $$ begin
  if not exists (select 1 from pg_type where typname = 'papel_acesso') then
    create type papel_acesso as enum ('organization_admin', 'unit_manager', 'finance', 'operations', 'viewer', 'display_operator');
  end if;
end $$;
create table if not exists usuarios_organizacoes (id uuid primary key default gen_random_uuid(), usuario_id uuid not null, organizacao_id uuid not null, papel papel_acesso not null, ativo boolean not null default true);
create table if not exists usuarios_unidades (id uuid primary key default gen_random_uuid(), usuario_id uuid not null, unidade_id uuid not null, papel papel_acesso, ativo boolean not null default true);
-- auth.uid() configurável por sessão (só no banco descartável)
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('teste.uid', true), '')::uuid $$;
-- definição de produção (114)
create or replace function public.auth_unidade_ids() returns setof uuid language sql stable security definer set search_path to 'public' as $$
  select unidade_id from usuarios_unidades where usuario_id = auth.uid() and ativo and papel is distinct from 'display_operator'::papel_acesso;
$$;
