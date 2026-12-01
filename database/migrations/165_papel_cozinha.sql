-- 165 — Perfil COZINHA (Produtos / CMV 2.1): papéis `kitchen` (consulta, impressão e escalonamento das fichas de
--        produção) e `kitchen_editor` (idem + edição da ficha operacional, por concessão explícita).
--
-- As permissões de cada papel ficam em backend/src/shared/permissoes.js. Nenhum dos dois tem cmv.ver: a cozinha nunca
-- vê custo, preço ou margem. Como o Operador de Exibição (migrations 112–114), é papel de conta DEDICADA a UMA unidade:
--   * nunca é vínculo de EMPRESA (gatilho abaixo; a sessão também recusa);
--   * fica FORA de auth_unidade_ids(): a conta da cozinha não lê nenhuma tabela da unidade direto pelo PostgREST. Tudo
--     passa pelo backend, que só responde às rotas da lista do perfil (middlewares/perfilCozinha.js).
--
-- Aditiva e idempotente. Nenhum usuário recebe o papel aqui. Valores novos de enum NÃO podem ser usados na mesma
-- transação em que são criados; por isso tudo abaixo compara o papel como TEXTO (sem cast para o enum).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('migration:165_papel_cozinha', 0));

alter type papel_acesso add value if not exists 'kitchen';
alter type papel_acesso add value if not exists 'kitchen_editor';

-- RLS: os papéis DEDICADOS (exibição e cozinha) não dão acesso direto a tabelas da unidade. Papel nulo (herda da
-- empresa) continua contando, exatamente como antes.
create or replace function public.auth_unidade_ids()
returns setof uuid
language sql stable security definer
set search_path to 'public'
as $$
  select unidade_id from usuarios_unidades
  where usuario_id = auth.uid() and ativo
    and (papel is null or papel::text not in ('display_operator', 'kitchen', 'kitchen_editor'));
$$;

-- Papel de cozinha só existe como vínculo de UNIDADE.
create or replace function public.trg_uo_sem_papel_cozinha() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.papel::text in ('kitchen', 'kitchen_editor') then
    raise exception 'PAPEL_COZINHA_SOMENTE_UNIDADE: o papel de cozinha é exclusivo de vínculo de unidade' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.trg_uo_sem_papel_cozinha() from public, anon, authenticated;
drop trigger if exists trg_uo_sem_papel_cozinha on usuarios_organizacoes;
create trigger trg_uo_sem_papel_cozinha before insert or update of papel on usuarios_organizacoes
  for each row execute function public.trg_uo_sem_papel_cozinha();

commit;
