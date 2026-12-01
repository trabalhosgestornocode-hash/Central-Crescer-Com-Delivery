-- 167 — ESTOQUE E1: razão (ledger) imutável, saldos por unidade e por local, locais de armazenamento, inventário
--        assistido (inicial/completo/parcial, cego, recontagem, revisão, aprovação transacional), custo médio
--        ponderado, estornos, conciliação e endurecimento de segurança das tabelas legadas de estoque.
--
-- SOMENTE LOCAL / HOMOLOGAÇÃO. A aplicação em produção NÃO está autorizada nesta entrega.
--
-- Reaproveita as tabelas legadas (todas VAZIAS em produção, conferido em 30/11/2026): estoque, movimentacoes_estoque,
-- fornecedores. Precondição: as tabelas de estoque legadas estão vazias (a migration recusa se não estiverem).
--
-- IMPORTANTE: aplicar JUNTO com a 168 (substituição controlada do gatilho legado trg_baixa_estoque_venda). Com a 167
-- aplicada e o gatilho legado ainda ligado, um INSERT em vendas_itens FALHA (o gatilho antigo não preenche as colunas
-- obrigatórias novas): falha fechada, nunca saldo errado. Nenhuma tela grava vendas_itens hoje.
--
-- Regras (documentadas em docs/estoque/E1-E2-estoque-e-cmv-real.md):
--   * toda alteração de saldo passa por fn_estoque_movimentar (ou funções que a usam); saldo e razão mudam juntos,
--     na mesma transação, com trava por (unidade, insumo); a razão é IMUTÁVEL (sem UPDATE/DELETE/TRUNCATE);
--   * chave de idempotência obrigatória e única por empresa; reenvio idêntico devolve o mesmo lançamento;
--   * estoque negativo bloqueado por padrão (estoque_config.permite_negativo);
--   * quantidade sempre normalizada na unidade de medida do insumo (g↔kg, ml↔l; demais só iguais);
--   * custo médio ponderado móvel por unidade (não por local); entrada sem custo nunca inventa custo (custo_pendente);
--   * antes do inventário inicial aprovado, o saldo é "indisponível": só o inventário inicial movimenta;
--   * movimentação com data de evento dentro de período FECHADO (170) é recusada (verificação condicional).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('migration:167_estoque_e1', 0));

-- ---------------------------------------------------------------- 0. precondição: legado vazio (ou 167 já aplicada)
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'movimentacoes_estoque' and column_name = 'chave_idempotencia')
     and (exists (select 1 from movimentacoes_estoque) or exists (select 1 from estoque) or exists (select 1 from lotes)) then
    raise exception 'ESTOQUE_LEGADO_COM_DADOS: estoque, movimentacoes_estoque ou lotes têm linhas; revisar antes de aplicar a 167';
  end if;
end $$;

alter type tipo_movimentacao add value if not exists 'inventario_inicial';
alter type tipo_movimentacao add value if not exists 'ajuste_manual';
alter type tipo_movimentacao add value if not exists 'consumo_interno';
alter type tipo_movimentacao add value if not exists 'estorno';

-- ---------------------------------------------------------------- 1. configuração por unidade
create table if not exists estoque_config (
  unidade_id uuid primary key references unidades(id) on delete cascade,
  organizacao_id uuid not null references organizacoes(id) on delete cascade,
  permite_negativo boolean not null default false,
  -- baixa automática por vendas: NÃO habilitável nesta entrega (CHECK trava em falso).
  baixa_automatica_vendas boolean not null default false constraint estoque_config_sem_baixa_automatica check (baixa_automatica_vendas = false),
  inventario_inicial_id uuid,
  saldo_disponivel_desde timestamptz,           -- null = saldo indisponível (sem inventário inicial aprovado)
  etapa_onboarding smallint not null default 0 check (etapa_onboarding between 0 and 7),
  criado_por_nome text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- 2. locais de armazenamento
create table if not exists locais_estoque (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references organizacoes(id) on delete cascade,
  unidade_id uuid not null references unidades(id) on delete cascade,
  nome text not null check (length(btrim(nome)) between 1 and 80),
  tipo text not null default 'seco' check (tipo in ('seco', 'refrigerado', 'congelado', 'producao', 'outro')),
  ativo boolean not null default true,
  ordem integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_locais_estoque_nome on locais_estoque (unidade_id, lower(btrim(nome)));
create index if not exists ix_locais_estoque_unidade on locais_estoque (unidade_id);

-- ---------------------------------------------------------------- 3. saldo por unidade (tabela legada `estoque`)
alter table estoque add column if not exists organizacao_id uuid references organizacoes(id) on delete cascade;
alter table estoque add column if not exists unidade_medida text;
alter table estoque add column if not exists custo_medio numeric(18,6) check (custo_medio is null or custo_medio >= 0);
alter table estoque add column if not exists custo_pendente boolean not null default false;
alter table estoque add column if not exists versao bigint not null default 0;
alter table estoque add column if not exists ultima_movimentacao_id uuid;
alter table estoque alter column organizacao_id set not null;
alter table estoque alter column unidade_medida set not null;
-- vw_estoque_critico (legada, sem grants) depende de quantidade_atual: recriada com a MESMA definição após a troca de tipo
drop view if exists vw_estoque_critico;
alter table estoque alter column quantidade_atual type numeric(18,6);
alter table estoque alter column estoque_minimo type numeric(18,6);
create view vw_estoque_critico with (security_invoker = true) as
  select e.unidade_id, e.insumo_id, i.nome as insumo, e.quantidade_atual, e.estoque_minimo, i.unidade_medida
    from estoque e join insumos i on i.id = e.insumo_id
   where e.quantidade_atual <= e.estoque_minimo;
revoke all on vw_estoque_critico from anon, authenticated;
create index if not exists ix_estoque_org on estoque (organizacao_id);

-- saldo por local (o total da unidade é a soma dos locais; conferido pela conciliação)
create table if not exists estoque_local (
  local_id uuid not null references locais_estoque(id) on delete restrict,
  insumo_id uuid not null references insumos(id) on delete restrict,
  unidade_id uuid not null references unidades(id) on delete cascade,
  organizacao_id uuid not null references organizacoes(id) on delete cascade,
  quantidade numeric(18,6) not null default 0,
  atualizado_em timestamptz not null default now(),
  primary key (local_id, insumo_id)
);
create index if not exists ix_estoque_local_unidade on estoque_local (unidade_id, insumo_id);

-- ---------------------------------------------------------------- 4. razão (tabela legada `movimentacoes_estoque`)
alter table movimentacoes_estoque add column if not exists organizacao_id uuid references organizacoes(id) on delete cascade;
alter table movimentacoes_estoque add column if not exists local_id uuid references locais_estoque(id) on delete restrict;
alter table movimentacoes_estoque add column if not exists unidade_medida text;
alter table movimentacoes_estoque add column if not exists quantidade_informada numeric(18,6);
alter table movimentacoes_estoque add column if not exists unidade_informada text;
alter table movimentacoes_estoque add column if not exists custo_total numeric(18,6);
alter table movimentacoes_estoque add column if not exists saldo_anterior numeric(18,6);
alter table movimentacoes_estoque add column if not exists saldo_local_apos numeric(18,6);
alter table movimentacoes_estoque add column if not exists custo_medio_anterior numeric(18,6);
alter table movimentacoes_estoque add column if not exists custo_medio_posterior numeric(18,6);
alter table movimentacoes_estoque add column if not exists origem text;
alter table movimentacoes_estoque add column if not exists responsavel_nome text;
alter table movimentacoes_estoque add column if not exists data_evento timestamptz;
alter table movimentacoes_estoque add column if not exists justificativa text;
alter table movimentacoes_estoque add column if not exists chave_idempotencia text;
alter table movimentacoes_estoque add column if not exists estorno_de uuid references movimentacoes_estoque(id) on delete restrict;
alter table movimentacoes_estoque add column if not exists fornecedor_id uuid references fornecedores(id) on delete restrict;
alter table movimentacoes_estoque add column if not exists documento text;
alter table movimentacoes_estoque add column if not exists seq bigint generated always as identity;
alter table movimentacoes_estoque alter column quantidade type numeric(18,6);
alter table movimentacoes_estoque alter column saldo_apos type numeric(18,6);
alter table movimentacoes_estoque alter column custo_unitario type numeric(18,6);
alter table movimentacoes_estoque alter column organizacao_id set not null;
alter table movimentacoes_estoque alter column local_id set not null;
alter table movimentacoes_estoque alter column unidade_medida set not null;
alter table movimentacoes_estoque alter column origem set not null;
alter table movimentacoes_estoque alter column data_evento set not null;
alter table movimentacoes_estoque alter column data_evento set default now();
alter table movimentacoes_estoque alter column chave_idempotencia set not null;
alter table movimentacoes_estoque alter column saldo_apos set not null;
alter table movimentacoes_estoque alter column saldo_anterior set not null;
do $$ begin
  alter table movimentacoes_estoque add constraint mov_quantidade_nao_zero check (quantidade <> 0);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table movimentacoes_estoque add constraint mov_custo_nao_negativo check ((custo_unitario is null or custo_unitario >= 0) and (custo_total is null or custo_total >= 0));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table movimentacoes_estoque add constraint mov_origem_valida check (origem in ('manual', 'inventario', 'compra', 'venda', 'perda', 'transferencia', 'estorno', 'ajuste', 'producao'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table movimentacoes_estoque add constraint mov_estorno_coerente check ((tipo::text = 'estorno') = (estorno_de is not null));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table movimentacoes_estoque add constraint mov_chave_tamanho check (length(chave_idempotencia) between 8 and 200);
exception when duplicate_object then null; end $$;
create unique index if not exists uq_mov_chave on movimentacoes_estoque (organizacao_id, chave_idempotencia);
create unique index if not exists uq_mov_um_estorno on movimentacoes_estoque (estorno_de) where estorno_de is not null;
create index if not exists ix_mov_unidade_insumo_seq on movimentacoes_estoque (unidade_id, insumo_id, seq);
create index if not exists ix_mov_unidade_evento on movimentacoes_estoque (unidade_id, data_evento);

-- imutabilidade da razão
create or replace function trg_mov_estoque_imutavel() returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'MOVIMENTACAO_IMUTAVEL: lançamentos de estoque não são alterados nem apagados; use estorno' using errcode = '42501';
end $$;
drop trigger if exists trg_mov_estoque_imutavel on movimentacoes_estoque;
create trigger trg_mov_estoque_imutavel before update or delete on movimentacoes_estoque
  for each row execute function trg_mov_estoque_imutavel();
drop trigger if exists trg_mov_estoque_sem_truncate on movimentacoes_estoque;
create trigger trg_mov_estoque_sem_truncate before truncate on movimentacoes_estoque
  for each statement execute function trg_mov_estoque_imutavel();

-- ---------------------------------------------------------------- 5. fornecedores (separação de responsabilidades)
-- Cadastro operacional de fornecedores do estoque. Vínculo OPCIONAL com a contraparte do Financeiro 2.0 (somente o
-- identificador; nada é criado nem alterado no Financeiro). CNPJ normalizado único por empresa: impede duplicar.
alter table fornecedores add column if not exists fv2_contraparte_id uuid;
alter table fornecedores add column if not exists cnpj_normalizado text generated always as (nullif(regexp_replace(coalesce(cnpj, ''), '\D', '', 'g'), '')) stored;
create unique index if not exists uq_fornecedores_cnpj on fornecedores (organizacao_id, cnpj_normalizado) where cnpj_normalizado is not null;
create unique index if not exists uq_fornecedores_fv2 on fornecedores (organizacao_id, fv2_contraparte_id) where fv2_contraparte_id is not null;

-- ---------------------------------------------------------------- 6. inventários
create table if not exists inventarios (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references organizacoes(id) on delete cascade,
  unidade_id uuid not null references unidades(id) on delete cascade,
  tipo text not null check (tipo in ('inicial', 'completo', 'parcial')),
  escopo jsonb not null default '{}'::jsonb check (jsonb_typeof(escopo) = 'object'),
  contagem_cega boolean not null default true,
  status text not null default 'em_contagem' check (status in ('em_contagem', 'em_revisao', 'aprovado', 'cancelado')),
  data_referencia timestamptz not null default now(),
  observacao text,
  versao integer not null default 1,
  criado_por uuid, criado_por_nome text,
  enviado_revisao_em timestamptz,
  aprovado_por uuid, aprovado_por_nome text, aprovado_em timestamptz,
  cancelado_em timestamptz, motivo_cancelamento text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- um inventário aberto por unidade; um inicial (não cancelado) por unidade
create unique index if not exists uq_inventario_aberto on inventarios (unidade_id) where status in ('em_contagem', 'em_revisao');
create unique index if not exists uq_inventario_inicial on inventarios (unidade_id) where tipo = 'inicial' and status <> 'cancelado';

create table if not exists inventario_itens (
  id uuid primary key default gen_random_uuid(),
  inventario_id uuid not null references inventarios(id) on delete cascade,
  organizacao_id uuid not null references organizacoes(id) on delete cascade,
  insumo_id uuid not null references insumos(id) on delete restrict,
  local_id uuid not null references locais_estoque(id) on delete restrict,
  unidade_medida text not null,
  saldo_sistema numeric(18,6),                 -- foto na abertura (null no inicial); oculta na contagem cega
  situacao text not null default 'nao_contado' check (situacao in ('nao_contado', 'contado', 'zero_confirmado', 'recontagem')),
  quantidade_contada numeric(18,6) check (quantidade_contada is null or quantidade_contada >= 0),
  quantidade_informada numeric(18,6),
  unidade_informada text,
  custo_unitario numeric(18,6) check (custo_unitario is null or custo_unitario >= 0),   -- só no inventário inicial
  contado_por uuid, contado_por_nome text, contado_em timestamptz,
  contagens jsonb not null default '[]'::jsonb check (jsonb_typeof(contagens) = 'array'),   -- histórico (recontagens)
  motivo_recontagem text,
  justificativa text,
  movimentacao_id uuid references movimentacoes_estoque(id),
  unique (inventario_id, insumo_id, local_id),
  constraint inv_item_situacao_coerente check (
    (situacao = 'nao_contado' and quantidade_contada is null)
    or (situacao = 'zero_confirmado' and quantidade_contada = 0)
    or (situacao = 'contado' and quantidade_contada is not null)
    or (situacao = 'recontagem'))
);
create index if not exists ix_inventario_itens_inv on inventario_itens (inventario_id);

-- ---------------------------------------------------------------- 7. funções utilitárias
create or replace function fn_estoque_converter(p_qtd numeric, p_de text, p_para text) returns numeric
language plpgsql immutable set search_path = public as $$
declare de text := lower(btrim(coalesce(p_de, ''))); para text := lower(btrim(coalesce(p_para, '')));
begin
  if p_qtd is null then return null; end if;
  if de = '' or para = '' then raise exception 'UNIDADE_OBRIGATORIA' using errcode = '22023'; end if;
  if de = para then return p_qtd; end if;
  if de = 'kg' and para = 'g' then return p_qtd * 1000; end if;
  if de = 'g' and para = 'kg' then return p_qtd / 1000; end if;
  if de = 'l' and para = 'ml' then return p_qtd * 1000; end if;
  if de = 'ml' and para = 'l' then return p_qtd / 1000; end if;
  raise exception 'UNIDADE_INCOMPATIVEL: % não converte para %', de, para using errcode = '22023';
end $$;

create or replace function fn_estoque_checar_unidade(p_org uuid, p_unidade uuid) returns void
language plpgsql stable set search_path = public as $$
begin
  if not exists (select 1 from unidades where id = p_unidade and organizacao_id = p_org) then
    raise exception 'UNIDADE_DE_OUTRA_EMPRESA' using errcode = '42501';
  end if;
end $$;

-- ---------------------------------------------------------------- 8. ativação / locais
create or replace function fn_estoque_ativar(p_org uuid, p_unidade uuid, p_locais jsonb, p_usuario_nome text)
returns jsonb language plpgsql set search_path = public as $$
declare v_l jsonb; v_n int := 0;
begin
  perform fn_estoque_checar_unidade(p_org, p_unidade);
  insert into estoque_config (unidade_id, organizacao_id, criado_por_nome, etapa_onboarding)
  values (p_unidade, p_org, p_usuario_nome, 1)
  on conflict (unidade_id) do nothing;
  for v_l in select * from jsonb_array_elements(coalesce(p_locais, '[]'::jsonb)) loop
    insert into locais_estoque (organizacao_id, unidade_id, nome, tipo, ordem)
    values (p_org, p_unidade, btrim(v_l->>'nome'), coalesce(v_l->>'tipo', 'seco'), coalesce((v_l->>'ordem')::int, v_n))
    on conflict (unidade_id, lower(btrim(nome))) do nothing;
    v_n := v_n + 1;
  end loop;
  if not exists (select 1 from locais_estoque where unidade_id = p_unidade and ativo) then
    raise exception 'ESTOQUE_SEM_LOCAL: cadastre ao menos um local de armazenamento' using errcode = '23514';
  end if;
  update estoque_config set etapa_onboarding = greatest(etapa_onboarding, 2), updated_at = now() where unidade_id = p_unidade;
  return jsonb_build_object('locais', (select count(*) from locais_estoque where unidade_id = p_unidade and ativo));
end $$;

-- ---------------------------------------------------------------- 9. núcleo: movimentar
create or replace function fn_estoque_movimentar(
  p_org uuid, p_unidade uuid, p_local uuid, p_insumo uuid, p_tipo text, p_quantidade numeric, p_unidade_informada text,
  p_custo_unitario numeric, p_data_evento timestamptz, p_origem text, p_justificativa text, p_chave text,
  p_usuario_id uuid, p_usuario_nome text,
  p_referencia_tipo text default null, p_referencia_id uuid default null, p_fornecedor_id uuid default null,
  p_documento text default null, p_estorno_de uuid default null)
returns movimentacoes_estoque
language plpgsql set search_path = public as $$
declare
  v_cfg estoque_config; v_ins record; v_loc locais_estoque; v_e estoque; v_el estoque_local; v_m movimentacoes_estoque;
  v_tipo text := lower(btrim(coalesce(p_tipo, '')));
  v_entrada constant text[] := array['entrada_manual', 'entrada_fornecedor', 'transferencia_entrada', 'inventario_inicial'];
  v_saida constant text[] := array['saida_venda', 'perda', 'vencimento', 'transferencia_saida', 'consumo_interno'];
  v_assinado constant text[] := array['ajuste_inventario', 'ajuste_manual', 'estorno'];
  v_exige_justif constant text[] := array['perda', 'vencimento', 'ajuste_manual', 'consumo_interno', 'estorno'];
  v_um_inf text; v_q numeric; v_custo_norm numeric; v_cm_ant numeric; v_cm_novo numeric; v_pend boolean;
  v_q_ant numeric; v_q_novo numeric; v_ql_novo numeric; v_custo_mov numeric; v_orig movimentacoes_estoque;
begin
  if p_chave is null or length(btrim(p_chave)) < 8 then raise exception 'CHAVE_IDEMPOTENCIA_OBRIGATORIA' using errcode = '22023'; end if;
  -- idempotência: mesma chave + mesmo conteúdo devolve o lançamento existente; conteúdo diferente é recusado
  select * into v_m from movimentacoes_estoque where organizacao_id = p_org and chave_idempotencia = p_chave;
  if found then
    if v_m.insumo_id = p_insumo and v_m.local_id = p_local and v_m.tipo::text = v_tipo
       and v_m.quantidade_informada = abs(p_quantidade) and coalesce(v_m.unidade_informada, '') = coalesce(lower(btrim(p_unidade_informada)), v_m.unidade_medida) then
      return v_m;
    end if;
    raise exception 'IDEMPOTENCIA_CONFLITO: a chave já foi usada com outro conteúdo' using errcode = '23505';
  end if;

  if not (v_tipo = any (v_entrada || v_saida || v_assinado)) then raise exception 'TIPO_INVALIDO: %', v_tipo using errcode = '22023'; end if;
  if p_quantidade is null or p_quantidade = 0 then raise exception 'QUANTIDADE_INVALIDA' using errcode = '22023'; end if;
  if (v_tipo = any (v_entrada || v_saida)) and p_quantidade < 0 then raise exception 'QUANTIDADE_DEVE_SER_POSITIVA' using errcode = '22023'; end if;
  if (v_tipo = any (v_exige_justif)) and length(btrim(coalesce(p_justificativa, ''))) < 3 then
    raise exception 'JUSTIFICATIVA_OBRIGATORIA' using errcode = '22023';
  end if;
  if p_custo_unitario is not null and p_custo_unitario < 0 then raise exception 'CUSTO_INVALIDO' using errcode = '22023'; end if;

  perform fn_estoque_checar_unidade(p_org, p_unidade);
  select * into v_cfg from estoque_config where unidade_id = p_unidade and organizacao_id = p_org;
  if not found then raise exception 'ESTOQUE_NAO_ATIVADO' using errcode = '55000'; end if;
  if v_cfg.saldo_disponivel_desde is null and v_tipo <> 'inventario_inicial' then
    raise exception 'ESTOQUE_SEM_INVENTARIO_INICIAL: o saldo só fica disponível após o inventário inicial aprovado' using errcode = '55000';
  end if;
  if v_cfg.saldo_disponivel_desde is not null and v_tipo = 'inventario_inicial' then
    raise exception 'INVENTARIO_INICIAL_JA_APLICADO' using errcode = '55000';
  end if;
  select * into v_loc from locais_estoque where id = p_local and unidade_id = p_unidade and organizacao_id = p_org;
  if not found then raise exception 'LOCAL_INVALIDO' using errcode = '42501'; end if;
  if not v_loc.ativo and p_quantidade > 0 and v_tipo <> 'estorno' then raise exception 'LOCAL_INATIVO' using errcode = '55000'; end if;
  select id, organizacao_id, unidade_medida::text as um into v_ins from insumos where id = p_insumo;
  if not found or v_ins.organizacao_id <> p_org then raise exception 'INSUMO_DE_OUTRA_EMPRESA' using errcode = '42501'; end if;
  if p_fornecedor_id is not null and not exists (select 1 from fornecedores where id = p_fornecedor_id and organizacao_id = p_org) then
    raise exception 'FORNECEDOR_DE_OUTRA_EMPRESA' using errcode = '42501';
  end if;
  -- período fechado (170): só se a tabela existir
  if to_regclass('public.estoque_fechamentos') is not null then
    if exists (select 1 from estoque_fechamentos f where f.unidade_id = p_unidade and f.status = 'fechado'
               and coalesce(p_data_evento, now()) < (f.periodo_fim + 1)::timestamptz) then
      raise exception 'PERIODO_FECHADO: a data do evento cai em período de CMV já fechado' using errcode = '55000';
    end if;
  end if;

  v_um_inf := lower(btrim(coalesce(p_unidade_informada, v_ins.um)));
  v_q := fn_estoque_converter(abs(p_quantidade), v_um_inf, v_ins.um);
  if v_q = 0 then raise exception 'QUANTIDADE_INVALIDA: arredonda para zero' using errcode = '22023'; end if;
  if v_tipo = any (v_saida) or (v_tipo = any (v_assinado) and p_quantidade < 0) then v_q := -v_q; end if;
  -- custo informado por unidade INFORMADA -> por unidade normalizada
  v_custo_norm := case when p_custo_unitario is null then null else p_custo_unitario * abs(p_quantidade) / abs(v_q) end;

  -- trava por (unidade, insumo) e linhas de saldo
  perform pg_advisory_xact_lock(hashtextextended('estoque:' || p_unidade::text || ':' || p_insumo::text, 0));
  insert into estoque (unidade_id, insumo_id, organizacao_id, unidade_medida, quantidade_atual)
  values (p_unidade, p_insumo, p_org, v_ins.um, 0) on conflict (unidade_id, insumo_id) do nothing;
  select * into v_e from estoque where unidade_id = p_unidade and insumo_id = p_insumo for update;
  insert into estoque_local (local_id, insumo_id, unidade_id, organizacao_id, quantidade)
  values (p_local, p_insumo, p_unidade, p_org, 0) on conflict (local_id, insumo_id) do nothing;
  select * into v_el from estoque_local where local_id = p_local and insumo_id = p_insumo for update;

  v_q_ant := v_e.quantidade_atual; v_q_novo := v_q_ant + v_q; v_ql_novo := v_el.quantidade + v_q;
  if (v_q_novo < 0 or v_ql_novo < 0) and not v_cfg.permite_negativo then
    raise exception 'ESTOQUE_NEGATIVO: saldo ficaria % (local %)', v_q_novo, v_ql_novo using errcode = '23514';
  end if;

  -- custo médio ponderado móvel (por unidade)
  v_cm_ant := v_e.custo_medio; v_cm_novo := v_cm_ant; v_pend := v_e.custo_pendente; v_custo_mov := v_cm_ant;
  if v_tipo in ('transferencia_entrada', 'transferencia_saida') then
    v_custo_mov := v_cm_ant;                                   -- transferência interna não mexe no custo
  elsif v_tipo = 'estorno' then
    select * into v_orig from movimentacoes_estoque where id = p_estorno_de;
    v_custo_mov := coalesce(v_orig.custo_unitario, v_cm_ant);
    if v_q < 0 and v_orig.custo_unitario is not null and v_cm_ant is not null and v_q_novo > 0 then
      v_cm_novo := (v_q_ant * v_cm_ant + v_q * v_orig.custo_unitario) / v_q_novo;   -- desfaz a entrada
      if v_cm_novo < 0 then v_cm_novo := v_cm_ant; end if;
    elsif v_q > 0 and v_orig.custo_unitario is not null then
      v_cm_novo := case when v_q_ant <= 0 or v_cm_ant is null then v_orig.custo_unitario
                        else (v_q_ant * v_cm_ant + v_q * v_orig.custo_unitario) / v_q_novo end;
    end if;
  elsif v_q > 0 and v_custo_norm is null and v_tipo in ('ajuste_inventario', 'ajuste_manual') then
    v_custo_mov := v_cm_ant;                                     -- sobra de contagem/ajuste: valorizada ao médio, sem mexer nele
  elsif v_q > 0 then
    if v_custo_norm is null then
      v_custo_mov := null; v_pend := true;                       -- entrada sem custo: não inventa custo
    elsif v_q_ant <= 0 then
      v_cm_novo := v_custo_norm; v_custo_mov := v_custo_norm;
    elsif v_cm_ant is null then
      v_custo_mov := v_custo_norm; v_pend := true;               -- saldo anterior sem custo: médio segue desconhecido
    else
      v_cm_novo := (v_q_ant * v_cm_ant + v_q * v_custo_norm) / v_q_novo; v_custo_mov := v_custo_norm;
    end if;
  else
    v_custo_mov := v_cm_ant;                                     -- saída valorizada ao custo médio vigente
  end if;
  if v_q_novo = 0 then v_pend := false; end if;
  v_cm_novo := round(v_cm_novo, 6); v_custo_mov := round(v_custo_mov, 6);

  insert into movimentacoes_estoque (
    organizacao_id, unidade_id, local_id, insumo_id, tipo, quantidade, unidade_medida, quantidade_informada, unidade_informada,
    custo_unitario, custo_total, saldo_anterior, saldo_apos, saldo_local_apos, custo_medio_anterior, custo_medio_posterior,
    origem, referencia_tipo, referencia_id, observacao, justificativa, usuario_id, responsavel_nome, data_evento,
    chave_idempotencia, estorno_de, fornecedor_id, documento)
  values (
    p_org, p_unidade, p_local, p_insumo, v_tipo::tipo_movimentacao, v_q, v_ins.um, abs(p_quantidade), v_um_inf,
    v_custo_mov, case when v_custo_mov is null then null else round(abs(v_q) * v_custo_mov, 6) end,
    v_q_ant, v_q_novo, v_ql_novo, v_cm_ant, v_cm_novo,
    coalesce(p_origem, 'manual'), p_referencia_tipo, p_referencia_id, null, nullif(btrim(coalesce(p_justificativa, '')), ''),
    p_usuario_id, p_usuario_nome, coalesce(p_data_evento, now()), p_chave, p_estorno_de, p_fornecedor_id, p_documento)
  returning * into v_m;

  update estoque set quantidade_atual = v_q_novo, custo_medio = v_cm_novo, custo_pendente = v_pend, versao = versao + 1,
         ultima_movimentacao_id = v_m.id, atualizado_em = now()
   where id = v_e.id;
  update estoque_local set quantidade = v_ql_novo, atualizado_em = now() where local_id = p_local and insumo_id = p_insumo;
  return v_m;
end $$;

-- ---------------------------------------------------------------- 10. transferência interna e estorno
create or replace function fn_estoque_transferir(p_org uuid, p_unidade uuid, p_origem uuid, p_destino uuid, p_insumo uuid,
  p_quantidade numeric, p_unidade_informada text, p_data_evento timestamptz, p_justificativa text, p_chave text,
  p_usuario_id uuid, p_usuario_nome text)
returns jsonb language plpgsql set search_path = public as $$
declare v_s movimentacoes_estoque; v_e movimentacoes_estoque;
begin
  if p_origem = p_destino then raise exception 'TRANSFERENCIA_MESMO_LOCAL' using errcode = '22023'; end if;
  v_s := fn_estoque_movimentar(p_org, p_unidade, p_origem, p_insumo, 'transferencia_saida', p_quantidade, p_unidade_informada, null,
                               p_data_evento, 'transferencia', p_justificativa, p_chave || ':saida', p_usuario_id, p_usuario_nome, 'local', p_destino);
  v_e := fn_estoque_movimentar(p_org, p_unidade, p_destino, p_insumo, 'transferencia_entrada', p_quantidade, p_unidade_informada, null,
                               p_data_evento, 'transferencia', p_justificativa, p_chave || ':entrada', p_usuario_id, p_usuario_nome, 'movimentacao', v_s.id);
  return jsonb_build_object('saida', v_s.id, 'entrada', v_e.id);
end $$;

create or replace function fn_estoque_estornar(p_org uuid, p_movimentacao uuid, p_justificativa text, p_chave text,
  p_usuario_id uuid, p_usuario_nome text)
returns movimentacoes_estoque language plpgsql set search_path = public as $$
declare v_o movimentacoes_estoque; v_existente movimentacoes_estoque;
begin
  select * into v_o from movimentacoes_estoque where id = p_movimentacao and organizacao_id = p_org;
  if not found then raise exception 'MOVIMENTACAO_NAO_ENCONTRADA' using errcode = 'P0002'; end if;
  if v_o.tipo::text = 'estorno' then raise exception 'ESTORNO_DE_ESTORNO' using errcode = '55000'; end if;
  if v_o.tipo::text in ('transferencia_saida', 'transferencia_entrada') then raise exception 'ESTORNE_A_TRANSFERENCIA_PELO_PAR' using errcode = '55000'; end if;
  select * into v_existente from movimentacoes_estoque where estorno_de = v_o.id;
  if found then
    if v_existente.chave_idempotencia = p_chave then return v_existente; end if;
    raise exception 'JA_ESTORNADA' using errcode = '23505';
  end if;
  return fn_estoque_movimentar(p_org, v_o.unidade_id, v_o.local_id, v_o.insumo_id, 'estorno', -v_o.quantidade, v_o.unidade_medida, null,
                               now(), 'estorno', p_justificativa, p_chave, p_usuario_id, p_usuario_nome, 'movimentacao', v_o.id, null, null, v_o.id);
end $$;

-- ---------------------------------------------------------------- 11. inventário assistido
create or replace function fn_inventario_criar(p_org uuid, p_unidade uuid, p_tipo text, p_escopo jsonb, p_cega boolean,
  p_observacao text, p_usuario_id uuid, p_usuario_nome text)
returns inventarios language plpgsql set search_path = public as $$
declare v_cfg estoque_config; v_inv inventarios; v_cats uuid[]; v_tipos text[]; v_locs uuid[]; v_ins uuid[];
begin
  perform fn_estoque_checar_unidade(p_org, p_unidade);
  select * into v_cfg from estoque_config where unidade_id = p_unidade and organizacao_id = p_org for update;
  if not found then raise exception 'ESTOQUE_NAO_ATIVADO' using errcode = '55000'; end if;
  if p_tipo not in ('inicial', 'completo', 'parcial') then raise exception 'TIPO_INVALIDO' using errcode = '22023'; end if;
  if p_tipo = 'inicial' and v_cfg.saldo_disponivel_desde is not null then raise exception 'INVENTARIO_INICIAL_JA_APLICADO' using errcode = '55000'; end if;
  if p_tipo = 'inicial' and exists (select 1 from inventarios where unidade_id = p_unidade and tipo = 'inicial' and status <> 'cancelado') then
    raise exception 'INVENTARIO_INICIAL_JA_APLICADO: já existe um inventário inicial (retome-o)' using errcode = '55000';
  end if;
  if p_tipo <> 'inicial' and v_cfg.saldo_disponivel_desde is null then raise exception 'ESTOQUE_SEM_INVENTARIO_INICIAL' using errcode = '55000'; end if;
  if exists (select 1 from inventarios where unidade_id = p_unidade and status in ('em_contagem', 'em_revisao')) then
    raise exception 'INVENTARIO_EM_ANDAMENTO: retome ou cancele o inventário aberto' using errcode = '55000';
  end if;
  v_cats := array(select (jsonb_array_elements_text(coalesce(p_escopo->'categorias', '[]')))::uuid);
  v_tipos := array(select jsonb_array_elements_text(coalesce(p_escopo->'tipos', '[]')));
  v_locs := array(select (jsonb_array_elements_text(coalesce(p_escopo->'locais', '[]')))::uuid);
  v_ins := array(select (jsonb_array_elements_text(coalesce(p_escopo->'insumos', '[]')))::uuid);
  if p_tipo = 'parcial' and cardinality(v_cats) + cardinality(v_tipos) + cardinality(v_locs) + cardinality(v_ins) = 0 then
    raise exception 'ESCOPO_OBRIGATORIO: inventário parcial precisa de categoria, tipo, local ou lista de insumos' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_locs) l where not exists (select 1 from locais_estoque x where x.id = l and x.unidade_id = p_unidade)) then
    raise exception 'LOCAL_INVALIDO' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(v_ins) i where not exists (select 1 from insumos x where x.id = i and x.organizacao_id = p_org)) then
    raise exception 'INSUMO_DE_OUTRA_EMPRESA' using errcode = '42501';
  end if;
  insert into inventarios (organizacao_id, unidade_id, tipo, escopo, contagem_cega, observacao, criado_por, criado_por_nome)
  values (p_org, p_unidade, p_tipo, coalesce(p_escopo, '{}'), coalesce(p_cega, true), p_observacao, p_usuario_id, p_usuario_nome)
  returning * into v_inv;
  insert into inventario_itens (inventario_id, organizacao_id, insumo_id, local_id, unidade_medida, saldo_sistema)
  select v_inv.id, p_org, i.id, l.id, i.unidade_medida::text,
         case when p_tipo = 'inicial' then null else coalesce(el.quantidade, 0) end
    from insumos i
    cross join locais_estoque l
    left join estoque_local el on el.local_id = l.id and el.insumo_id = i.id
   where i.organizacao_id = p_org and i.ativo and l.unidade_id = p_unidade and l.ativo
     and (cardinality(v_cats) = 0 or i.categoria_id = any (v_cats))
     and (cardinality(v_tipos) = 0 or i.tipo::text = any (v_tipos))
     and (cardinality(v_locs) = 0 or l.id = any (v_locs))
     and (cardinality(v_ins) = 0 or i.id = any (v_ins));
  if not exists (select 1 from inventario_itens where inventario_id = v_inv.id) then
    raise exception 'INVENTARIO_SEM_ITENS: o escopo não tem insumos ativos' using errcode = '22023';
  end if;
  if p_tipo = 'inicial' then
    update estoque_config set inventario_inicial_id = v_inv.id, etapa_onboarding = greatest(etapa_onboarding, 4), updated_at = now() where unidade_id = p_unidade;
  end if;
  return v_inv;
end $$;

create or replace function fn_inventario_contar(p_org uuid, p_inventario uuid, p_item uuid, p_quantidade numeric,
  p_unidade_informada text, p_zero_confirmado boolean, p_custo_unitario numeric, p_usuario_id uuid, p_usuario_nome text)
returns inventario_itens language plpgsql set search_path = public as $$
declare v_inv inventarios; v_it inventario_itens; v_q numeric; v_um text; v_c numeric;
begin
  select * into v_inv from inventarios where id = p_inventario and organizacao_id = p_org for update;
  if not found then raise exception 'INVENTARIO_NAO_ENCONTRADO' using errcode = 'P0002'; end if;
  select * into v_it from inventario_itens where id = p_item and inventario_id = p_inventario for update;
  if not found then raise exception 'ITEM_NAO_ENCONTRADO' using errcode = 'P0002'; end if;
  if not (v_inv.status = 'em_contagem' or (v_inv.status = 'em_revisao' and v_it.situacao = 'recontagem')) then
    raise exception 'INVENTARIO_NAO_ACEITA_CONTAGEM: %', v_inv.status using errcode = '55000';
  end if;
  if p_custo_unitario is not null and v_inv.tipo <> 'inicial' then raise exception 'CUSTO_SO_NO_INVENTARIO_INICIAL' using errcode = '22023'; end if;
  if coalesce(p_zero_confirmado, false) then
    v_q := 0; v_um := v_it.unidade_medida;
  else
    if p_quantidade is null or p_quantidade < 0 then raise exception 'QUANTIDADE_INVALIDA' using errcode = '22023'; end if;
    v_um := lower(btrim(coalesce(p_unidade_informada, v_it.unidade_medida)));
    v_q := fn_estoque_converter(p_quantidade, v_um, v_it.unidade_medida);
  end if;
  v_c := case when p_custo_unitario is null or coalesce(p_quantidade, 0) = 0 or v_q = 0 then p_custo_unitario
              else p_custo_unitario * p_quantidade / v_q end;
  update inventario_itens
     set situacao = case when coalesce(p_zero_confirmado, false) or v_q = 0 then 'zero_confirmado' else 'contado' end,
         quantidade_contada = v_q, quantidade_informada = coalesce(p_quantidade, 0), unidade_informada = v_um,
         custo_unitario = round(v_c, 6), contado_por = p_usuario_id, contado_por_nome = p_usuario_nome, contado_em = now(),
         contagens = contagens || jsonb_build_array(jsonb_build_object('quantidade', v_q, 'informada', coalesce(p_quantidade, 0), 'unidade', v_um,
                     'por', p_usuario_nome, 'em', now(), 'recontagem', v_it.situacao = 'recontagem'))
   where id = p_item returning * into v_it;
  update inventarios set updated_at = now() where id = p_inventario;
  return v_it;
end $$;

create or replace function fn_inventario_enviar_revisao(p_org uuid, p_inventario uuid, p_versao integer)
returns inventarios language plpgsql set search_path = public as $$
declare v_inv inventarios;
begin
  select * into v_inv from inventarios where id = p_inventario and organizacao_id = p_org for update;
  if not found then raise exception 'INVENTARIO_NAO_ENCONTRADO' using errcode = 'P0002'; end if;
  if v_inv.status <> 'em_contagem' then raise exception 'STATUS_INVALIDO: %', v_inv.status using errcode = '55000'; end if;
  if v_inv.versao <> p_versao then raise exception 'VERSAO_DESATUALIZADA' using errcode = '40001'; end if;
  if not exists (select 1 from inventario_itens where inventario_id = p_inventario and situacao in ('contado', 'zero_confirmado')) then
    raise exception 'NADA_CONTADO' using errcode = '22023';
  end if;
  update inventarios set status = 'em_revisao', enviado_revisao_em = now(), versao = versao + 1, updated_at = now()
   where id = p_inventario returning * into v_inv;
  return v_inv;
end $$;

create or replace function fn_inventario_pedir_recontagem(p_org uuid, p_inventario uuid, p_itens uuid[], p_motivo text)
returns integer language plpgsql set search_path = public as $$
declare v_inv inventarios; v_n integer;
begin
  select * into v_inv from inventarios where id = p_inventario and organizacao_id = p_org for update;
  if not found then raise exception 'INVENTARIO_NAO_ENCONTRADO' using errcode = 'P0002'; end if;
  if v_inv.status <> 'em_revisao' then raise exception 'STATUS_INVALIDO: %', v_inv.status using errcode = '55000'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 3 then raise exception 'JUSTIFICATIVA_OBRIGATORIA' using errcode = '22023'; end if;
  update inventario_itens set situacao = 'recontagem', quantidade_contada = null, motivo_recontagem = p_motivo
   where inventario_id = p_inventario and id = any (p_itens);
  get diagnostics v_n = row_count;
  update inventarios set versao = versao + 1, updated_at = now() where id = p_inventario;
  return v_n;
end $$;

-- Aprovação = aplicação, numa só transação. Ajuste = contado − saldo ATUAL do local. Se o saldo do item mudou depois da
-- abertura (movimento durante a contagem), exige confirmação explícita (p_confirmar_movimentados).
create or replace function fn_inventario_aprovar(p_org uuid, p_inventario uuid, p_versao integer, p_confirmar_movimentados boolean,
  p_justificativa text, p_usuario_id uuid, p_usuario_nome text)
returns jsonb language plpgsql set search_path = public as $$
declare v_inv inventarios; v_it record; v_m movimentacoes_estoque; v_delta numeric; v_atual numeric;
        v_mov int := 0; v_zero int := 0; v_nao int := 0; v_mudou uuid[];
begin
  select * into v_inv from inventarios where id = p_inventario and organizacao_id = p_org for update;
  if not found then raise exception 'INVENTARIO_NAO_ENCONTRADO' using errcode = 'P0002'; end if;
  if v_inv.status <> 'em_revisao' then raise exception 'STATUS_INVALIDO: %', v_inv.status using errcode = '55000'; end if;
  if v_inv.versao <> p_versao then raise exception 'VERSAO_DESATUALIZADA' using errcode = '40001'; end if;
  if exists (select 1 from inventario_itens where inventario_id = p_inventario and situacao = 'recontagem') then
    raise exception 'HA_RECONTAGEM_PENDENTE' using errcode = '55000';
  end if;
  if v_inv.tipo <> 'inicial' then
    v_mudou := array(select i.id from inventario_itens i
                      where i.inventario_id = p_inventario and i.situacao in ('contado', 'zero_confirmado')
                        and exists (select 1 from movimentacoes_estoque m where m.local_id = i.local_id and m.insumo_id = i.insumo_id
                                      and m.created_at > v_inv.created_at));
    if cardinality(v_mudou) > 0 and not coalesce(p_confirmar_movimentados, false) then
      raise exception 'INVENTARIO_SALDO_MUDOU: % item(ns) tiveram movimento durante a contagem', cardinality(v_mudou) using errcode = '40001';
    end if;
  end if;
  for v_it in select * from inventario_itens where inventario_id = p_inventario order by local_id, insumo_id loop
    if v_it.situacao = 'nao_contado' then v_nao := v_nao + 1; continue; end if;   -- não contado ≠ zero: nada muda
    if v_inv.tipo = 'inicial' then
      if v_it.quantidade_contada > 0 then
        v_m := fn_estoque_movimentar(p_org, v_inv.unidade_id, v_it.local_id, v_it.insumo_id, 'inventario_inicial', v_it.quantidade_contada,
                 v_it.unidade_medida, v_it.custo_unitario, v_inv.data_referencia, 'inventario', p_justificativa,
                 'inventario:' || p_inventario || ':' || v_it.id, p_usuario_id, p_usuario_nome, 'inventario', p_inventario);
        update inventario_itens set movimentacao_id = v_m.id where id = v_it.id; v_mov := v_mov + 1;
      else
        -- zero confirmado no inicial: registra o insumo como inventariado com saldo 0 (sem lançamento de quantidade zero)
        insert into estoque (unidade_id, insumo_id, organizacao_id, unidade_medida, quantidade_atual)
        values (v_inv.unidade_id, v_it.insumo_id, p_org, v_it.unidade_medida, 0) on conflict (unidade_id, insumo_id) do nothing;
        insert into estoque_local (local_id, insumo_id, unidade_id, organizacao_id, quantidade)
        values (v_it.local_id, v_it.insumo_id, v_inv.unidade_id, p_org, 0) on conflict (local_id, insumo_id) do nothing;
        v_zero := v_zero + 1;
      end if;
    else
      perform pg_advisory_xact_lock(hashtextextended('estoque:' || v_inv.unidade_id::text || ':' || v_it.insumo_id::text, 0));
      select coalesce((select quantidade from estoque_local where local_id = v_it.local_id and insumo_id = v_it.insumo_id), 0) into v_atual;
      v_delta := v_it.quantidade_contada - v_atual;
      if v_delta <> 0 then
        v_m := fn_estoque_movimentar(p_org, v_inv.unidade_id, v_it.local_id, v_it.insumo_id, 'ajuste_inventario', v_delta,
                 v_it.unidade_medida, null, now(), 'inventario', coalesce(p_justificativa, 'Inventário ' || v_inv.tipo),
                 'inventario:' || p_inventario || ':' || v_it.id, p_usuario_id, p_usuario_nome, 'inventario', p_inventario);
        update inventario_itens set movimentacao_id = v_m.id where id = v_it.id; v_mov := v_mov + 1;
      else
        v_zero := v_zero + 1;
      end if;
    end if;
  end loop;
  -- a aprovação do inicial libera o saldo (antes da troca de status, para os lançamentos acima já serem do inicial)
  if v_inv.tipo = 'inicial' then
    update estoque_config set saldo_disponivel_desde = now(), inventario_inicial_id = p_inventario,
           etapa_onboarding = greatest(etapa_onboarding, 6), updated_at = now()
     where unidade_id = v_inv.unidade_id;
  end if;
  update inventarios set status = 'aprovado', aprovado_por = p_usuario_id, aprovado_por_nome = p_usuario_nome, aprovado_em = now(),
         versao = versao + 1, updated_at = now() where id = p_inventario;
  return jsonb_build_object('lancamentos', v_mov, 'sem_diferenca_ou_zero', v_zero, 'nao_contados', v_nao);
end $$;

create or replace function fn_inventario_cancelar(p_org uuid, p_inventario uuid, p_motivo text)
returns inventarios language plpgsql set search_path = public as $$
declare v_inv inventarios;
begin
  select * into v_inv from inventarios where id = p_inventario and organizacao_id = p_org for update;
  if not found then raise exception 'INVENTARIO_NAO_ENCONTRADO' using errcode = 'P0002'; end if;
  if v_inv.status not in ('em_contagem', 'em_revisao') then raise exception 'STATUS_INVALIDO: %', v_inv.status using errcode = '55000'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 3 then raise exception 'JUSTIFICATIVA_OBRIGATORIA' using errcode = '22023'; end if;
  update inventarios set status = 'cancelado', cancelado_em = now(), motivo_cancelamento = p_motivo, versao = versao + 1, updated_at = now()
   where id = p_inventario returning * into v_inv;
  if v_inv.tipo = 'inicial' then
    update estoque_config set inventario_inicial_id = null where unidade_id = v_inv.unidade_id and inventario_inicial_id = p_inventario;
  end if;
  return v_inv;
end $$;

-- ---------------------------------------------------------------- 12. conciliação razão × saldo
create or replace function fn_estoque_conciliar(p_org uuid, p_unidade uuid)
returns table (insumo_id uuid, local_id uuid, problema text, saldo_tabela numeric, saldo_razao numeric)
language sql stable set search_path = public as $$
  -- total da unidade × soma da razão
  select e.insumo_id, null::uuid, 'saldo_unidade_difere_da_razao', e.quantidade_atual, coalesce(r.q, 0)
    from estoque e
    left join (select m.insumo_id, sum(m.quantidade) q from movimentacoes_estoque m where m.unidade_id = p_unidade group by m.insumo_id) r on r.insumo_id = e.insumo_id
   where e.unidade_id = p_unidade and e.organizacao_id = p_org and e.quantidade_atual <> coalesce(r.q, 0)
  union all
  -- local × soma da razão por local
  select l.insumo_id, l.local_id, 'saldo_local_difere_da_razao', l.quantidade, coalesce(r.q, 0)
    from estoque_local l
    left join (select m.local_id, m.insumo_id, sum(m.quantidade) q from movimentacoes_estoque m where m.unidade_id = p_unidade group by m.local_id, m.insumo_id) r
      on r.local_id = l.local_id and r.insumo_id = l.insumo_id
   where l.unidade_id = p_unidade and l.organizacao_id = p_org and l.quantidade <> coalesce(r.q, 0)
  union all
  -- total × soma dos locais
  select e.insumo_id, null::uuid, 'saldo_unidade_difere_dos_locais', e.quantidade_atual, coalesce(s.q, 0)
    from estoque e
    left join (select x.insumo_id, sum(x.quantidade) q from estoque_local x where x.unidade_id = p_unidade group by x.insumo_id) s on s.insumo_id = e.insumo_id
   where e.unidade_id = p_unidade and e.organizacao_id = p_org and e.quantidade_atual <> coalesce(s.q, 0)
  union all
  -- encadeamento: saldo_anterior de cada lançamento = saldo_apos do anterior (mesmo insumo, ordem de registro)
  select c.insumo_id, null::uuid, 'encadeamento_quebrado', c.saldo_anterior, c.anterior
    from (select m.insumo_id, m.saldo_anterior, lag(m.saldo_apos, 1, 0::numeric) over (partition by m.insumo_id order by m.seq) anterior
            from movimentacoes_estoque m where m.unidade_id = p_unidade and m.organizacao_id = p_org) c
   where c.saldo_anterior <> c.anterior;
$$;

-- ---------------------------------------------------------------- 13. módulo (nasce desligado)
do $$ begin
  if to_regclass('public.modulos') is not null then
    insert into modulos (id, nome, categoria, ordem) values ('inventory_v2', 'Estoque 2.0 (piloto)', 'operacao', 20)
    on conflict (id) do update set nome = excluded.nome, categoria = excluded.categoria, ordem = excluded.ordem;
  end if;
end $$;

-- ---------------------------------------------------------------- 14. segurança
-- Achado da auditoria (30/11): anon e authenticated tinham TODOS os privilégios (inclusive TRUNCATE e TRIGGER) nas
-- tabelas legadas, e a política FOR ALL deixava qualquer usuário da unidade gravar direto na razão pelo PostgREST.
-- Agora: estoque só pelo backend (service role) e pelas funções acima; nada para anon/authenticated.
alter table estoque_config enable row level security;
alter table locais_estoque enable row level security;
alter table estoque_local enable row level security;
alter table inventarios enable row level security;
alter table inventario_itens enable row level security;
alter table estoque enable row level security;
alter table movimentacoes_estoque enable row level security;
alter table lotes enable row level security;
revoke all on estoque, movimentacoes_estoque, lotes, estoque_local, locais_estoque, estoque_config, inventarios, inventario_itens from anon, authenticated;
-- tabelas vizinhas (fora do escopo de reescrita): ao menos sem TRUNCATE/TRIGGER/REFERENCES e nada para anon
revoke truncate, trigger, references on fornecedores, pedidos_compra, pedidos_compra_itens, notas_fiscais, divergencias_compra, vendas, vendas_itens from anon, authenticated;
revoke all on fornecedores, pedidos_compra, pedidos_compra_itens, notas_fiscais, divergencias_compra, vendas, vendas_itens from anon;
do $$ declare f text; begin
  foreach f in array array[
    'fn_estoque_converter(numeric,text,text)', 'fn_estoque_checar_unidade(uuid,uuid)', 'fn_estoque_ativar(uuid,uuid,jsonb,text)',
    'fn_estoque_movimentar(uuid,uuid,uuid,uuid,text,numeric,text,numeric,timestamptz,text,text,text,uuid,text,text,uuid,uuid,text,uuid)',
    'fn_estoque_transferir(uuid,uuid,uuid,uuid,uuid,numeric,text,timestamptz,text,text,uuid,text)',
    'fn_estoque_estornar(uuid,uuid,text,text,uuid,text)',
    'fn_inventario_criar(uuid,uuid,text,jsonb,boolean,text,uuid,text)',
    'fn_inventario_contar(uuid,uuid,uuid,numeric,text,boolean,numeric,uuid,text)',
    'fn_inventario_enviar_revisao(uuid,uuid,integer)', 'fn_inventario_pedir_recontagem(uuid,uuid,uuid[],text)',
    'fn_inventario_aprovar(uuid,uuid,integer,boolean,text,uuid,text)', 'fn_inventario_cancelar(uuid,uuid,text)',
    'fn_estoque_conciliar(uuid,uuid)', 'trg_mov_estoque_imutavel()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;

commit;
