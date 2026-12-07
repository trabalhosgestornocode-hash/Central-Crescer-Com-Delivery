-- 177 — GESTÃO CRESCER 2.0: saldo pendente, despesas fixas × administrativas, categorias gerenciais e DRE.
-- Só ACRESCENTA colunas, uma tabela e funções. Não altera nem apaga nenhum dado existente:
--   * parcelas: valor_pago nasce NULO (= o pagamento continua sendo lido da situação informada, como antes);
--   * despesas: as existentes ficam tipo 'fixa' (é o que elas são hoje), categoria NULA (= pendente de classificação —
--     a tela só SUGERE; quem confirma é a equipe), recorrência 'unica' (nada é presumido recorrente), sem cancelamento.
-- Competência de uma despesa = o mês de referência que já existe (gc_despesas.mes).

begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------------
-- Categorias gerenciais (configuráveis). grupo_dre decide em qual linha do DRE a despesa entra — uma única vez.
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.gc_categorias (
  id uuid primary key default gen_random_uuid(),
  chave text not null unique check (chave ~ '^[a-z0-9_]{2,40}$'),
  rotulo text not null check (length(btrim(rotulo)) between 1 and 80),
  grupo_dre text not null check (grupo_dre in ('deducoes', 'custos', 'pessoal', 'administrativas', 'comerciais', 'financeiras', 'outras')),
  ordem int not null default 0 check (ordem between 0 and 10000),
  ativo boolean not null default true,
  versao int not null default 1 check (versao >= 1),
  criado_por uuid references public.perfis(id) on delete set null,
  atualizado_por uuid references public.perfis(id) on delete set null,
  atualizado_por_nome text,
  excluido_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.gc_categorias (chave, rotulo, grupo_dre, ordem) values
  ('tributos', 'Tributos sobre a receita', 'deducoes', 10),
  ('custos_diretos', 'Custos diretos', 'custos', 20),
  ('prestadores', 'Prestadores de serviço', 'custos', 30),
  ('pro_labore', 'Pró-labore', 'pessoal', 40),
  ('encargos', 'Encargos', 'pessoal', 50),
  ('pessoal', 'Pessoal', 'pessoal', 60),
  ('contabilidade', 'Contabilidade', 'administrativas', 70),
  ('juridico', 'Jurídico', 'administrativas', 80),
  ('tecnologia', 'Tecnologia', 'administrativas', 90),
  ('aluguel', 'Aluguel', 'administrativas', 100),
  ('manutencao', 'Manutenção', 'administrativas', 110),
  ('materiais', 'Materiais', 'administrativas', 120),
  ('alimentacao', 'Alimentação', 'administrativas', 130),
  ('viagens', 'Viagens', 'administrativas', 140),
  ('marketing', 'Marketing', 'comerciais', 150),
  ('financeiras', 'Despesas financeiras', 'financeiras', 160),
  ('outras', 'Outras', 'outras', 170)
on conflict (chave) do nothing;

-- ---------------------------------------------------------------------------------------------------------------------
-- Parcelas: valor efetivamente informado como pago (pagamento parcial). NULO = segue a situação informada.
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.gc_parcelas add column if not exists valor_pago numeric(14, 2);
do $$ begin
  alter table public.gc_parcelas add constraint ck_gc_parcelas_valor_pago check (valor_pago is null or valor_pago >= 0);
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Despesas: tipo (fixa × administrativa), categoria, vencimento, pagamento, fornecedor, recorrência, comprovante,
-- cancelamento com motivo (o registro continua existindo, com histórico, e sai dos totais).
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.gc_despesas
  add column if not exists tipo text not null default 'fixa',
  add column if not exists categoria text,
  add column if not exists vencimento date,
  add column if not exists data_pagamento date,
  add column if not exists fornecedor text,
  add column if not exists recorrencia text not null default 'unica',
  add column if not exists comprovante text,
  add column if not exists cancelada_em date,
  add column if not exists motivo_cancelamento text;
do $$ begin
  alter table public.gc_despesas add constraint ck_gc_despesas_tipo check (tipo in ('fixa', 'administrativa'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.gc_despesas add constraint ck_gc_despesas_recorrencia check (recorrencia in ('unica', 'mensal', 'trimestral', 'semestral', 'anual'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.gc_despesas add constraint ck_gc_despesas_textos check (
    (fornecedor is null or length(fornecedor) <= 200) and (comprovante is null or length(comprovante) <= 500)
    and (motivo_cancelamento is null or length(motivo_cancelamento) <= 500));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.gc_despesas add constraint ck_gc_despesas_cancelamento check (cancelada_em is null or motivo_cancelamento is not null);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.gc_despesas add constraint fk_gc_despesas_categoria foreign key (categoria) references public.gc_categorias(chave) on update cascade;
exception when duplicate_object then null; end $$;
create index if not exists idx_gc_despesas_tipo on public.gc_despesas(tipo, mes) where excluido_em is null;

-- Histórico passa a aceitar categorias.
alter table public.gc_historico drop constraint if exists gc_historico_entidade_check;
alter table public.gc_historico add constraint gc_historico_entidade_check
  check (entidade in ('cliente', 'contrato', 'empresa', 'parcela', 'despesa', 'conferencia', 'importacao', 'permissao', 'categoria'));

-- ---------------------------------------------------------------------------------------------------------------------
-- Funções: mesmas regras da 176 (registro + histórico na mesma transação, versão), com as colunas novas.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.gc_tabela(p_entidade text) returns text language sql immutable as $$
  select case p_entidade
    when 'cliente' then 'gc_clientes' when 'contrato' then 'gc_contratos' when 'empresa' then 'gc_empresas'
    when 'parcela' then 'gc_parcelas' when 'despesa' then 'gc_despesas' when 'conferencia' then 'gc_conferencias'
    when 'categoria' then 'gc_categorias' end
$$;

create or replace function public.gc_colunas_editaveis(p_entidade text) returns text[] language sql immutable as $$
  select case p_entidade
    when 'cliente' then array['nome', 'observacao']
    when 'contrato' then array['cliente_id', 'descricao', 'data_contrato', 'qtd_lojas', 'valor_contratado', 'observacao']
    when 'empresa' then array['contrato_id', 'razao_social', 'cnpj', 'observacao', 'ordem']
    when 'parcela' then array['empresa_id', 'numero', 'total', 'vencimento', 'vencimento_texto', 'valor', 'situacao', 'data_pagamento', 'data_pagamento_deduzida', 'observacao', 'valor_pago']
    when 'despesa' then array['mes', 'descricao', 'valor_estimado', 'valor_pago', 'situacao', 'observacao',
      'tipo', 'categoria', 'vencimento', 'data_pagamento', 'fornecedor', 'recorrencia', 'comprovante', 'cancelada_em', 'motivo_cancelamento']
    when 'conferencia' then array['status', 'observacao']
    when 'categoria' then array['chave', 'rotulo', 'grupo_dre', 'ordem', 'ativo'] end
$$;

/** Cópia de mês agora leva também tipo, categoria, fornecedor e recorrência (nunca pagamento, situação ou cancelamento). */
create or replace function public.gc_copiar_despesas(p_de date, p_para date, p_ator uuid, p_ator_nome text)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  r record;
  v_copiadas int := 0;
  v_ignoradas int := 0;
begin
  if p_de is null or p_para is null or extract(day from p_de) <> 1 or extract(day from p_para) <> 1 or p_de = p_para then raise exception 'GC_CAMPOS_INVALIDOS'; end if;
  for r in select * from public.gc_despesas where mes = p_de and excluido_em is null and cancelada_em is null order by created_at, id loop
    if exists (select 1 from public.gc_despesas d where d.mes = p_para and d.excluido_em is null and d.tipo = r.tipo and lower(btrim(d.descricao)) = lower(btrim(r.descricao))) then
      v_ignoradas := v_ignoradas + 1;
    else
      perform public.gc_salvar('despesa', null, jsonb_strip_nulls(jsonb_build_object('mes', p_para, 'descricao', r.descricao, 'valor_estimado', r.valor_estimado,
        'observacao', r.observacao, 'tipo', r.tipo, 'categoria', r.categoria, 'fornecedor', r.fornecedor, 'recorrencia', r.recorrencia)), null, p_ator, p_ator_nome);
      v_copiadas := v_copiadas + 1;
    end if;
  end loop;
  return jsonb_build_object('copiadas', v_copiadas, 'ignoradas', v_ignoradas);
end $$;

create or replace function public.gc_dados() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'clientes', coalesce((select jsonb_agg(to_jsonb(x) order by x.nome) from public.gc_clientes x where x.excluido_em is null), '[]'::jsonb),
    'contratos', coalesce((select jsonb_agg(to_jsonb(x) order by x.data_contrato nulls first, x.created_at) from public.gc_contratos x where x.excluido_em is null), '[]'::jsonb),
    'empresas', coalesce((select jsonb_agg(to_jsonb(x) order by x.ordem, x.created_at) from public.gc_empresas x where x.excluido_em is null), '[]'::jsonb),
    'parcelas', coalesce((select jsonb_agg(to_jsonb(x) order by x.numero nulls last, x.vencimento nulls last, x.created_at) from public.gc_parcelas x where x.excluido_em is null), '[]'::jsonb),
    'despesas', coalesce((select jsonb_agg(to_jsonb(x) order by x.mes, x.created_at, x.id) from public.gc_despesas x where x.excluido_em is null), '[]'::jsonb),
    'conferencias', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at, x.id) from public.gc_conferencias x where x.excluido_em is null), '[]'::jsonb),
    'categorias', coalesce((select jsonb_agg(to_jsonb(x) order by x.ordem, x.rotulo) from public.gc_categorias x where x.excluido_em is null), '[]'::jsonb),
    'importacoes', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'arquivo_nome', x.arquivo_nome, 'arquivo_sha256', x.arquivo_sha256, 'resumo', x.resumo, 'ator_nome', x.ator_nome, 'created_at', x.created_at) order by x.created_at desc) from public.gc_importacoes x), '[]'::jsonb)
  )
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Segurança: igual às demais gc_* — RLS sem policies, nada para anon/authenticated, só o backend (service_role).
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.gc_categorias enable row level security;
revoke all on public.gc_categorias from public, anon, authenticated;
grant select, insert, update on public.gc_categorias to service_role;
revoke all on function public.gc_tabela(text), public.gc_colunas_editaveis(text), public.gc_copiar_despesas(date, date, uuid, text), public.gc_dados()
  from public, anon, authenticated;
grant execute on function public.gc_tabela(text), public.gc_colunas_editaveis(text), public.gc_copiar_despesas(date, date, uuid, text), public.gc_dados()
  to service_role;

commit;
