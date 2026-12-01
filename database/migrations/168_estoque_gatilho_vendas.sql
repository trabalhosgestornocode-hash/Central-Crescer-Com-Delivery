-- 168 — Substituição CONTROLADA do gatilho legado trg_baixa_estoque_venda (vendas_itens).
--
-- SOMENTE LOCAL / HOMOLOGAÇÃO. Desligar o gatilho em produção exige autorização específica posterior.
--
-- O gatilho legado (schema.sql) baixava estoque a cada INSERT em vendas_itens e tinha defeitos graves:
--   * multiplicava a quantidade das preparações SEM dividir pelo rendimento (baixa errada em ordens de grandeza);
--   * ignorava linhas inativas da ficha (ficha_tecnica.ativo) e não tinha trava de profundidade (ciclo = laço infinito);
--   * deixava o saldo ficar negativo, não registrava custo, não era idempotente e não sabia de local;
--   * rodava com os privilégios de quem inseria (sem security definer), sob RLS.
-- Esta migration:
--   1. DESLIGA o gatilho (não apaga: o rollback religa);
--   2. cria fn_estoque_explodir_produto (mesma regra de fn_custo_produto: ÷ rendimento, só linhas ativas, profundidade 12);
--   3. cria fn_estoque_simular_baixa (só leitura) e fn_estoque_baixar_venda_item, que RECUSA enquanto
--      estoque_config.baixa_automatica_vendas for falso — e o CHECK da 167 o mantém falso nesta entrega.
-- Aplicar junto com a 167 (ver cabeçalho da 167). Idempotente. Rollback: 168_rollback.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table vendas_itens disable trigger trg_baixa_estoque_venda;

create or replace function fn_estoque_explodir_produto(p_produto uuid, p_quantidade numeric)
returns table (insumo_id uuid, quantidade numeric)
language sql stable set search_path = public as $$
  with recursive expl as (
    select ft.insumo_id, ft.subproduto_id, ft.quantidade::numeric / nullif(pr.rendimento, 0) as qtd, 1 as nivel
      from ficha_tecnica ft join produtos pr on pr.id = ft.produto_id
     where ft.produto_id = p_produto and coalesce(ft.ativo, true)
    union all
    select ft.insumo_id, ft.subproduto_id, e.qtd * ft.quantidade / nullif(ps.rendimento, 0), e.nivel + 1
      from expl e
      join produtos ps on ps.id = e.subproduto_id
      join ficha_tecnica ft on ft.produto_id = e.subproduto_id and coalesce(ft.ativo, true)
     where e.subproduto_id is not null and e.nivel < 12
  )
  select e.insumo_id, sum(e.qtd) * p_quantidade
    from expl e where e.insumo_id is not null
   group by e.insumo_id;
$$;

-- Prévia (só leitura): o que uma venda baixaria, com saldo atual e se ficaria negativo. Não grava nada.
create or replace function fn_estoque_simular_baixa(p_org uuid, p_unidade uuid, p_produto uuid, p_quantidade numeric)
returns table (insumo_id uuid, nome text, unidade_medida text, quantidade numeric, saldo_atual numeric, ficaria_negativo boolean)
language sql stable set search_path = public as $$
  select x.insumo_id, i.nome, i.unidade_medida::text, round(x.quantidade, 6), e.quantidade_atual,
         coalesce(e.quantidade_atual, 0) - x.quantidade < 0
    from fn_estoque_explodir_produto(p_produto, p_quantidade) x
    join insumos i on i.id = x.insumo_id and i.organizacao_id = p_org
    left join estoque e on e.unidade_id = p_unidade and e.insumo_id = x.insumo_id
   where exists (select 1 from produtos p where p.id = p_produto and p.organizacao_id = p_org)
   order by i.nome;
$$;

-- Baixa controlada de UM item de venda (substituto do gatilho). Idempotente por item+insumo. RECUSA nesta entrega.
create or replace function fn_estoque_baixar_venda_item(p_org uuid, p_venda_item uuid, p_local uuid, p_usuario_id uuid, p_usuario_nome text)
returns integer language plpgsql set search_path = public as $$
declare v_vi record; v_cfg estoque_config; v_x record; v_n integer := 0;
begin
  select vi.id, vi.produto_id, vi.quantidade, v.unidade_id, v.data_hora into v_vi
    from vendas_itens vi join vendas v on v.id = vi.venda_id
   where vi.id = p_venda_item;
  if not found then raise exception 'VENDA_ITEM_NAO_ENCONTRADO' using errcode = 'P0002'; end if;
  perform fn_estoque_checar_unidade(p_org, v_vi.unidade_id);
  select * into v_cfg from estoque_config where unidade_id = v_vi.unidade_id;
  if not found or not v_cfg.baixa_automatica_vendas then
    raise exception 'BAIXA_POR_VENDA_DESABILITADA: nesta entrega nenhuma venda baixa estoque' using errcode = '55000';
  end if;
  for v_x in select * from fn_estoque_explodir_produto(v_vi.produto_id, v_vi.quantidade) loop
    perform fn_estoque_movimentar(p_org, v_vi.unidade_id, p_local, v_x.insumo_id, 'saida_venda', v_x.quantidade, null, null,
              v_vi.data_hora, 'venda', null, 'venda_item:' || v_vi.id || ':' || v_x.insumo_id, p_usuario_id, p_usuario_nome,
              'venda_item', v_vi.id);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

revoke all on function fn_estoque_explodir_produto(uuid, numeric) from public, anon, authenticated;
revoke all on function fn_estoque_simular_baixa(uuid, uuid, uuid, numeric) from public, anon, authenticated;
revoke all on function fn_estoque_baixar_venda_item(uuid, uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function fn_baixa_estoque_venda() from public, anon, authenticated;

commit;
