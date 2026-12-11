-- 170 — E2: fechamento periódico do CMV REAL por unidade, auditável e imutável. Não toca na DRE nem no Financeiro 2.0.
--
-- SOMENTE LOCAL / HOMOLOGAÇÃO.
--
-- CMV real do período = Estoque inicial + Compras + Outras entradas (ex.: inventário inicial no período) − Estoque final (valores).
-- Abertura por natureza: perdas/vencimentos, consumo (vendas + consumo interno), ajustes de inventário e estornos.
-- Valor de estoque num instante = Σ por insumo (saldo × custo médio) do ÚLTIMO lançamento (ordem de registro) com data de
-- evento anterior ao instante. Se algum valor depende de custo desconhecido, o fechamento sai marcado como INCOMPLETO
-- (nunca preenche custo que não existe). Depois de fechado, lançamentos com data dentro do período são recusados (167).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

create table if not exists estoque_fechamentos (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references organizacoes(id) on delete cascade,
  unidade_id uuid not null references unidades(id) on delete cascade,
  periodo_inicio date not null,
  periodo_fim date not null,
  status text not null default 'fechado' check (status in ('fechado')),
  estoque_inicial_valor numeric(18,2) not null,
  compras_valor numeric(18,2) not null,
  outras_entradas_valor numeric(18,2) not null,
  consumo_valor numeric(18,2) not null,
  perdas_valor numeric(18,2) not null,
  ajustes_valor numeric(18,2) not null,
  estoque_final_valor numeric(18,2) not null,
  cmv_real numeric(18,2) not null,
  diferenca_conferencia numeric(18,2) not null,    -- EI + entradas − saídas ± ajustes − EF (deve ser ~0)
  incompleto boolean not null,
  motivos_incompleto text[] not null default '{}',
  itens jsonb not null check (jsonb_typeof(itens) = 'array'),
  chave_idempotencia text not null,
  fechado_por uuid, fechado_por_nome text,
  fechado_em timestamptz not null default now(),
  check (periodo_fim >= periodo_inicio),
  unique (organizacao_id, chave_idempotencia)
);
create index if not exists ix_fechamentos_unidade on estoque_fechamentos (unidade_id, periodo_inicio);
-- períodos fechados não se sobrepõem
create or replace function trg_fechamento_sem_sobreposicao() returns trigger language plpgsql set search_path = public as $$
begin
  if exists (select 1 from estoque_fechamentos f where f.unidade_id = new.unidade_id and f.id <> new.id
              and daterange(f.periodo_inicio, f.periodo_fim, '[]') && daterange(new.periodo_inicio, new.periodo_fim, '[]')) then
    raise exception 'PERIODO_SOBREPOSTO' using errcode = '23P01';
  end if;
  return new;
end $$;
drop trigger if exists trg_fechamento_sem_sobreposicao on estoque_fechamentos;
create trigger trg_fechamento_sem_sobreposicao before insert on estoque_fechamentos for each row execute function trg_fechamento_sem_sobreposicao();
create or replace function trg_fechamento_imutavel() returns trigger language plpgsql set search_path = public as $$
begin raise exception 'FECHAMENTO_IMUTAVEL' using errcode = '42501'; end $$;
drop trigger if exists trg_fechamento_imutavel on estoque_fechamentos;
create trigger trg_fechamento_imutavel before update or delete on estoque_fechamentos for each row execute function trg_fechamento_imutavel();

-- prévia (não grava): o mesmo cálculo do fechamento
create or replace function fn_estoque_cmv_real(p_org uuid, p_unidade uuid, p_inicio date, p_fim date)
returns jsonb language plpgsql stable set search_path = public as $$
declare v_ini timestamptz := p_inicio::timestamptz; v_fim timestamptz := (p_fim + 1)::timestamptz;
        v_itens jsonb; v_t record; v_motivos text[] := '{}'; v_cfg estoque_config;
begin
  perform fn_estoque_checar_unidade(p_org, p_unidade);
  if p_fim < p_inicio then raise exception 'PERIODO_INVALIDO' using errcode = '22023'; end if;
  select * into v_cfg from estoque_config where unidade_id = p_unidade;
  if not found or v_cfg.saldo_disponivel_desde is null then raise exception 'ESTOQUE_SEM_INVENTARIO_INICIAL' using errcode = '55000'; end if;
  with ins as (select distinct m.insumo_id from movimentacoes_estoque m where m.unidade_id = p_unidade and m.data_evento < v_fim),
  ei as (select distinct on (m.insumo_id) m.insumo_id, m.saldo_apos q, m.custo_medio_posterior c
           from movimentacoes_estoque m where m.unidade_id = p_unidade and m.data_evento < v_ini order by m.insumo_id, m.seq desc),
  ef as (select distinct on (m.insumo_id) m.insumo_id, m.saldo_apos q, m.custo_medio_posterior c
           from movimentacoes_estoque m where m.unidade_id = p_unidade and m.data_evento < v_fim order by m.insumo_id, m.seq desc),
  fl as (select m.insumo_id,
                sum(case when m.tipo::text = 'entrada_fornecedor' or (m.tipo::text = 'entrada_manual' and m.origem = 'compra') then m.custo_total end) compras,
                sum(case when m.tipo::text in ('entrada_manual', 'inventario_inicial') and m.origem <> 'compra' then m.custo_total end) outras,
                sum(case when m.tipo::text in ('saida_venda', 'consumo_interno') then m.custo_total end) consumo,
                sum(case when m.tipo::text in ('perda', 'vencimento') then m.custo_total end) perdas,
                sum(case when m.tipo::text in ('ajuste_inventario', 'ajuste_manual', 'estorno') then sign(m.quantidade) * m.custo_total end) ajustes,
                bool_or(m.custo_unitario is null and m.tipo::text not in ('transferencia_saida', 'transferencia_entrada')) sem_custo
           from movimentacoes_estoque m where m.unidade_id = p_unidade and m.data_evento >= v_ini and m.data_evento < v_fim
          group by m.insumo_id)
  select coalesce(jsonb_agg(jsonb_build_object('insumo_id', ins.insumo_id, 'nome', i.nome, 'unidade', i.unidade_medida,
           'qi', coalesce(ei.q, 0), 'vi', round(coalesce(ei.q, 0) * coalesce(ei.c, 0), 2), 'ci_desconhecido', coalesce(ei.q, 0) <> 0 and ei.c is null,
           'compras', round(coalesce(fl.compras, 0), 2), 'outras_entradas', round(coalesce(fl.outras, 0), 2),
           'consumo', round(coalesce(fl.consumo, 0), 2), 'perdas', round(coalesce(fl.perdas, 0), 2), 'ajustes', round(coalesce(fl.ajustes, 0), 2),
           'qf', coalesce(ef.q, 0), 'vf', round(coalesce(ef.q, 0) * coalesce(ef.c, 0), 2), 'cf_desconhecido', coalesce(ef.q, 0) <> 0 and ef.c is null,
           'sem_custo_no_periodo', coalesce(fl.sem_custo, false)) order by i.nome), '[]'::jsonb)
    into v_itens
    from ins join insumos i on i.id = ins.insumo_id
    left join ei on ei.insumo_id = ins.insumo_id left join ef on ef.insumo_id = ins.insumo_id left join fl on fl.insumo_id = ins.insumo_id;
  select coalesce(sum((x->>'vi')::numeric), 0) ei, coalesce(sum((x->>'compras')::numeric), 0) compras, coalesce(sum((x->>'outras_entradas')::numeric), 0) outras,
         coalesce(sum((x->>'consumo')::numeric), 0) consumo, coalesce(sum((x->>'perdas')::numeric), 0) perdas, coalesce(sum((x->>'ajustes')::numeric), 0) ajustes,
         coalesce(sum((x->>'vf')::numeric), 0) ef,
         bool_or((x->>'ci_desconhecido')::boolean) ci_d, bool_or((x->>'cf_desconhecido')::boolean) cf_d, bool_or((x->>'sem_custo_no_periodo')::boolean) sc
    into v_t from jsonb_array_elements(v_itens) x;
  if v_t.ci_d then v_motivos := array_append(v_motivos, 'estoque inicial com insumo de custo desconhecido'::text); end if;
  if v_t.cf_d then v_motivos := array_append(v_motivos, 'estoque final com insumo de custo desconhecido'::text); end if;
  if v_t.sc then v_motivos := array_append(v_motivos, 'lançamento sem custo no período'::text); end if;
  if v_cfg.saldo_disponivel_desde > v_ini then v_motivos := array_append(v_motivos, 'período começa antes do inventário inicial'::text); end if;
  return jsonb_build_object(
    'periodo_inicio', p_inicio, 'periodo_fim', p_fim,
    'estoque_inicial_valor', round(v_t.ei, 2), 'compras_valor', round(v_t.compras, 2), 'outras_entradas_valor', round(v_t.outras, 2),
    'consumo_valor', round(v_t.consumo, 2), 'perdas_valor', round(v_t.perdas, 2), 'ajustes_valor', round(v_t.ajustes, 2),
    'estoque_final_valor', round(v_t.ef, 2),
    'cmv_real', round(v_t.ei + v_t.compras + v_t.outras - v_t.ef, 2),
    'diferenca_conferencia', round(v_t.ei + v_t.compras + v_t.outras - v_t.consumo - v_t.perdas + v_t.ajustes - v_t.ef, 2),
    'incompleto', cardinality(v_motivos) > 0, 'motivos_incompleto', to_jsonb(v_motivos), 'itens', v_itens);
end $$;

create or replace function fn_estoque_fechar_periodo(p_org uuid, p_unidade uuid, p_inicio date, p_fim date, p_chave text,
  p_usuario_id uuid, p_usuario_nome text)
returns estoque_fechamentos language plpgsql set search_path = public as $$
declare v_r jsonb; v_f estoque_fechamentos;
begin
  select * into v_f from estoque_fechamentos where organizacao_id = p_org and chave_idempotencia = p_chave;
  if found then
    if v_f.unidade_id = p_unidade and v_f.periodo_inicio = p_inicio and v_f.periodo_fim = p_fim then return v_f; end if;
    raise exception 'IDEMPOTENCIA_CONFLITO' using errcode = '23505';
  end if;
  if p_fim >= current_date then raise exception 'PERIODO_NAO_ENCERRADO: feche só períodos já terminados' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fechamento:' || p_unidade::text, 0));
  v_r := fn_estoque_cmv_real(p_org, p_unidade, p_inicio, p_fim);
  insert into estoque_fechamentos (organizacao_id, unidade_id, periodo_inicio, periodo_fim, estoque_inicial_valor, compras_valor,
    outras_entradas_valor, consumo_valor, perdas_valor, ajustes_valor, estoque_final_valor, cmv_real, diferenca_conferencia,
    incompleto, motivos_incompleto, itens, chave_idempotencia, fechado_por, fechado_por_nome)
  values (p_org, p_unidade, p_inicio, p_fim, (v_r->>'estoque_inicial_valor')::numeric, (v_r->>'compras_valor')::numeric,
    (v_r->>'outras_entradas_valor')::numeric, (v_r->>'consumo_valor')::numeric, (v_r->>'perdas_valor')::numeric, (v_r->>'ajustes_valor')::numeric,
    (v_r->>'estoque_final_valor')::numeric, (v_r->>'cmv_real')::numeric, (v_r->>'diferenca_conferencia')::numeric,
    (v_r->>'incompleto')::boolean, array(select jsonb_array_elements_text(v_r->'motivos_incompleto')), v_r->'itens',
    p_chave, p_usuario_id, p_usuario_nome)
  returning * into v_f;
  return v_f;
end $$;

alter table estoque_fechamentos enable row level security;
revoke all on estoque_fechamentos from anon, authenticated;
revoke all on function fn_estoque_cmv_real(uuid, uuid, date, date) from public, anon, authenticated;
revoke all on function fn_estoque_fechar_periodo(uuid, uuid, date, date, text, uuid, text) from public, anon, authenticated;
revoke all on function trg_fechamento_sem_sobreposicao() from public, anon, authenticated;
revoke all on function trg_fechamento_imutavel() from public, anon, authenticated;

commit;
