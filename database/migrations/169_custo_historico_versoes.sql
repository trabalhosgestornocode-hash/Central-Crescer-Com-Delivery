-- 169 — Base do histórico de custo e do versionamento de fichas (Produtos/CMV 2.2), construída junto com o estoque.
--
-- SOMENTE LOCAL / HOMOLOGAÇÃO. Não altera custo, preço, ficha nem rendimento: só REGISTRA.
--   * insumo_custo_historico: cada mudança de preço de insumo vira uma linha com vigência (gatilho AFTER, só insere);
--     carga inicial com o preço atual (origem 'carga_inicial'), sem inventar preços passados;
--   * fn_custo_insumo_em(insumo, instante): preço vigente naquele instante (null antes do primeiro registro);
--   * ficha_versoes: foto imutável da ficha (componentes ativos, rendimento, custo no momento); nova versão só se mudou.
-- Isso permite, no futuro, CMV teórico de um período com o custo DA ÉPOCA — nunca recalcular o passado com o custo atual.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

create table if not exists insumo_custo_historico (
  id bigint generated always as identity primary key,
  organizacao_id uuid not null references organizacoes(id) on delete cascade,
  insumo_id uuid not null references insumos(id) on delete cascade,
  preco_unitario numeric(18,6) not null check (preco_unitario >= 0),
  unidade_medida text not null,
  vigente_desde timestamptz not null,
  origem text not null check (origem in ('carga_inicial', 'edicao', 'compra', 'importacao', 'correcao')),
  registrado_por text,
  registrado_em timestamptz not null default now()
);
create index if not exists ix_custo_hist_insumo on insumo_custo_historico (insumo_id, vigente_desde desc, id desc);

create or replace function trg_insumo_custo_historico() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.preco_unitario is distinct from old.preco_unitario then
    insert into insumo_custo_historico (organizacao_id, insumo_id, preco_unitario, unidade_medida, vigente_desde, origem, registrado_por)
    values (new.organizacao_id, new.id, coalesce(new.preco_unitario, 0), new.unidade_medida::text, now(),
            case when tg_op = 'INSERT' then 'carga_inicial' else 'edicao' end, current_setting('app.usuario_nome', true));
  end if;
  return null;
end $$;
drop trigger if exists trg_insumo_custo_historico on insumos;
create trigger trg_insumo_custo_historico after insert or update of preco_unitario on insumos
  for each row execute function trg_insumo_custo_historico();

-- carga inicial idempotente: só insumos ainda sem histórico
insert into insumo_custo_historico (organizacao_id, insumo_id, preco_unitario, unidade_medida, vigente_desde, origem, registrado_por)
select i.organizacao_id, i.id, coalesce(i.preco_unitario, 0), i.unidade_medida::text, coalesce(i.preco_atualizado_em, i.updated_at, i.created_at),
       'carga_inicial', 'migration 169'
  from insumos i
 where not exists (select 1 from insumo_custo_historico h where h.insumo_id = i.id);

create or replace function fn_custo_insumo_em(p_insumo uuid, p_instante timestamptz) returns numeric
language sql stable set search_path = public as $$
  select h.preco_unitario from insumo_custo_historico h
   where h.insumo_id = p_insumo and h.vigente_desde <= p_instante
   order by h.vigente_desde desc, h.id desc limit 1;
$$;

create or replace function trg_historico_imutavel() returns trigger language plpgsql set search_path = public as $$
begin raise exception 'HISTORICO_IMUTAVEL' using errcode = '42501'; end $$;
drop trigger if exists trg_custo_hist_imutavel on insumo_custo_historico;
create trigger trg_custo_hist_imutavel before update or delete on insumo_custo_historico for each row execute function trg_historico_imutavel();

create table if not exists ficha_versoes (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references organizacoes(id) on delete cascade,
  produto_id uuid not null references produtos(id) on delete cascade,
  versao integer not null check (versao >= 1),
  rendimento numeric,
  unidade_rendimento text,
  componentes jsonb not null check (jsonb_typeof(componentes) = 'array'),
  assinatura text not null,                          -- md5 do conteúdo: evita versão duplicada sem mudança
  custo_unitario numeric(18,6),
  motivo text,
  criado_por text,
  criado_em timestamptz not null default now(),
  unique (produto_id, versao)
);
drop trigger if exists trg_ficha_versoes_imutavel on ficha_versoes;
create trigger trg_ficha_versoes_imutavel before update or delete on ficha_versoes for each row execute function trg_historico_imutavel();

create or replace function fn_ficha_registrar_versao(p_org uuid, p_produto uuid, p_motivo text, p_usuario_nome text)
returns jsonb language plpgsql set search_path = public as $$
declare v_p record; v_comp jsonb; v_ass text; v_ult ficha_versoes; v_nova ficha_versoes;
begin
  select id, organizacao_id, rendimento, unidade_rendimento into v_p from produtos where id = p_produto for update;
  if not found or v_p.organizacao_id <> p_org then raise exception 'PRODUTO_DE_OUTRA_EMPRESA' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('insumo_id', ft.insumo_id, 'subproduto_id', ft.subproduto_id, 'quantidade', ft.quantidade)
                            order by coalesce(ft.insumo_id, ft.subproduto_id)), '[]'::jsonb)
    into v_comp from ficha_tecnica ft where ft.produto_id = p_produto and coalesce(ft.ativo, true);
  v_ass := md5(v_comp::text || '|' || coalesce(v_p.rendimento::text, '') || '|' || coalesce(v_p.unidade_rendimento::text, ''));
  select * into v_ult from ficha_versoes where produto_id = p_produto order by versao desc limit 1;
  if found and v_ult.assinatura = v_ass then
    return jsonb_build_object('versao', v_ult.versao, 'nova', false);
  end if;
  insert into ficha_versoes (organizacao_id, produto_id, versao, rendimento, unidade_rendimento, componentes, assinatura, custo_unitario, motivo, criado_por)
  values (p_org, p_produto, coalesce(v_ult.versao, 0) + 1, v_p.rendimento, v_p.unidade_rendimento::text, v_comp, v_ass,
          round(fn_custo_produto(p_produto), 6), p_motivo, p_usuario_nome)
  returning * into v_nova;
  return jsonb_build_object('versao', v_nova.versao, 'nova', true);
end $$;

alter table insumo_custo_historico enable row level security;
alter table ficha_versoes enable row level security;
revoke all on insumo_custo_historico, ficha_versoes from anon, authenticated;
revoke all on function fn_custo_insumo_em(uuid, timestamptz) from public, anon, authenticated;
revoke all on function fn_ficha_registrar_versao(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function trg_insumo_custo_historico() from public, anon, authenticated;
revoke all on function trg_historico_imutavel() from public, anon, authenticated;

commit;
