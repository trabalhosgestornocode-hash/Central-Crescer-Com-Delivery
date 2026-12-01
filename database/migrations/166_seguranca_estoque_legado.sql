-- 166 — SEGURANÇA (P0): fecha o acesso direto de `anon`/`authenticated` às tabelas LEGADAS de estoque, compras, notas,
-- fornecedores e vendas. Independente do Estoque 2.0 (167–170), que continua compatível (só revoga, idempotente).
--
-- Situação encontrada (01/12/2026, só leitura em produção):
--   * as 10 tabelas abaixo herdaram a ACL PADRÃO do Supabase no schema public: anon e authenticated com
--     SELECT, INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER e REFERENCES (87 das 190 tabelas de public ainda têm esse padrão;
--     esta migration trata SÓ as 10 desta frente — as demais ficam para revisão por módulo);
--   * RLS ligada, uma política FOR ALL para `authenticated` (auth_unidade_ids()); `anon` sem política;
--   * todas as 10 tabelas VAZIAS; nenhuma em supabase_realtime; o frontend não as acessa; o backend usa service_role;
--   * edge_logs (24 h): 0 requisições REST a essas tabelas/views; todo o tráfego REST usa a chave secreta.
-- Efeito: só service_role (backend) e o dono continuam acessando. RLS e políticas ficam (defesa em profundidade).
-- O backup das permissões anteriores fica em backup_seg166.permissoes (criado ANTES, fora desta migration).
-- Rollback: 166_rollback.sql (restaura exatamente o backup).

do $$ begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
             and tablename in ('estoque','movimentacoes_estoque','lotes','pedidos_compra','pedidos_compra_itens','notas_fiscais',
                               'divergencias_compra','fornecedores','vendas','vendas_itens')) then
    raise exception '166: tabela legada publicada no realtime — revisar antes de revogar';
  end if;
end $$;

revoke all on table
  estoque, movimentacoes_estoque, lotes, pedidos_compra, pedidos_compra_itens, notas_fiscais,
  divergencias_compra, fornecedores, vendas, vendas_itens
from anon, authenticated, public;

-- views sobre essas tabelas (lidas só pelo backend via service_role)
revoke all on table vw_estoque_critico, vw_faturamento_diario, vw_produtos_vendidos from anon, authenticated, public;

-- função do gatilho legado: ninguém além do dono precisa EXECUTE (gatilho dispara sem checar EXECUTE)
revoke all on function fn_baixa_estoque_venda() from public, anon, authenticated;

-- service_role mantém o que tinha (o backend depende disso); explícito para não depender de ACL padrão
grant select, insert, update, delete on table
  estoque, movimentacoes_estoque, lotes, pedidos_compra, pedidos_compra_itens, notas_fiscais,
  divergencias_compra, fornecedores, vendas, vendas_itens
to service_role;
grant select on table vw_estoque_critico, vw_faturamento_diario, vw_produtos_vendidos to service_role;

-- pós-condição: nenhum privilégio de anon/authenticated/PUBLIC sobra nas 10 tabelas e 3 views
do $$ declare n int; begin
  select count(*) into n from information_schema.role_table_grants
   where table_schema = 'public' and grantee in ('anon','authenticated','PUBLIC')
     and table_name in ('estoque','movimentacoes_estoque','lotes','pedidos_compra','pedidos_compra_itens','notas_fiscais',
                        'divergencias_compra','fornecedores','vendas','vendas_itens','vw_estoque_critico','vw_faturamento_diario','vw_produtos_vendidos');
  if n > 0 then raise exception '166: ainda restam % privilégio(s) de anon/authenticated/PUBLIC', n; end if;
end $$;
