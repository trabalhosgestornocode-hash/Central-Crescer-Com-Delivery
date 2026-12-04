-- 176 — Gestão Crescer 1.0 (controle administrativo da PRÓPRIA Crescer com Delivery: contratos, parcelas, cobranças
-- do mês e despesas estimadas). Substitui a planilha "Relatório Detalhado" da equipe administrativa.
--
-- ADITIVA e ISOLADA: só tabelas NOVAS com prefixo gc_; nenhuma tabela, coluna, policy ou dado existente muda.
-- NÃO se liga a organizacoes/unidades nem ao financeiro das lojas mentoradas (Financeiro v2, gestão financeira, MOVA):
-- os registros daqui são da Crescer, não dos clientes. Nenhum usuário de empresa (inclusive o mentorado) alcança isto.
--
--   gc_permissoes     quem pode o quê no módulo (além do acesso ao Painel Administrativo) — concedido por SuperAdmin
--   gc_clientes       cliente ou grupo (ex.: o grupo que assina vários contratos)
--   gc_contratos      contrato do cliente (descrição original, lojas, valor contratado)
--   gc_empresas       empresas/CNPJs vinculados ao contrato
--   gc_parcelas       cronograma de parcelas por empresa; `situacao` é o TEXTO INFORMADO pela equipe (nunca conciliação)
--   gc_despesas       despesas estimadas da Crescer por mês de referência (nada é presumido recorrente)
--   gc_importacoes    cada aplicação de planilha (arquivo, hash, resumo); a origem de cada registro aponta para cá
--   gc_conferencias   pendências de conferência (ex.: quadro mensal da planilha ≠ cronograma), com o dado original
--   gc_historico      toda criação/edição/exclusão/importação: quem, quando, valor anterior e novo — SOMENTE INSERÇÃO
--
-- Exclusão é lógica (excluido_em): o histórico continua apontando para o registro.
-- Reimportação idempotente: cada registro importado tem `origem_chave` ÚNICA (chave semântica: contrato/empresa/parcela),
-- e a aplicação usa ON CONFLICT DO NOTHING — reimportar o mesmo arquivo não duplica nem sobrescreve edições da equipe.
--
-- Acesso: RLS ligado e SEM policy; anon/authenticated sem grant em tabela nem função. Só o backend (service_role) lê
-- e escreve, e o backend exige Painel Administrativo + permissão gestao.* a cada requisição.
-- Rollback: 176_rollback.sql.

begin;
set local lock_timeout = '5s';

create table if not exists public.gc_permissoes (
  usuario_id uuid primary key references public.perfis(id) on delete cascade,
  permissoes text[] not null default '{}',
  concedido_por uuid references public.perfis(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint ck_gc_permissoes_validas check (permissoes <@ array['gestao.ver', 'gestao.editar', 'gestao.importar']::text[])
);

create table if not exists public.gc_importacoes (
  id uuid primary key default gen_random_uuid(),
  arquivo_nome text not null check (length(arquivo_nome) <= 255),
  arquivo_sha256 text not null check (arquivo_sha256 ~ '^[0-9a-f]{64}$'),
  leitor_versao text not null,
  resumo jsonb not null default '{}'::jsonb,
  ator_id uuid references public.perfis(id) on delete set null,
  ator_nome text,
  created_at timestamptz not null default now()
);

create table if not exists public.gc_clientes (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (length(btrim(nome)) between 1 and 200),
  observacao text check (observacao is null or length(observacao) <= 2000),
  origem_chave text unique,
  origem jsonb,
  importacao_id uuid references public.gc_importacoes(id) on delete set null,
  versao int not null default 1 check (versao >= 1),
  criado_por uuid references public.perfis(id) on delete set null,
  atualizado_por uuid references public.perfis(id) on delete set null,
  atualizado_por_nome text,
  excluido_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.gc_contratos (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.gc_clientes(id),
  descricao text not null check (length(btrim(descricao)) between 1 and 500),
  data_contrato date,
  qtd_lojas int check (qtd_lojas is null or qtd_lojas between 0 and 1000),
  valor_contratado numeric(14, 2) check (valor_contratado is null or valor_contratado >= 0),
  observacao text check (observacao is null or length(observacao) <= 2000),
  origem_chave text unique,
  origem jsonb,
  importacao_id uuid references public.gc_importacoes(id) on delete set null,
  versao int not null default 1 check (versao >= 1),
  criado_por uuid references public.perfis(id) on delete set null,
  atualizado_por uuid references public.perfis(id) on delete set null,
  atualizado_por_nome text,
  excluido_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_gc_contratos_cliente on public.gc_contratos(cliente_id);

create table if not exists public.gc_empresas (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references public.gc_contratos(id),
  razao_social text not null check (length(btrim(razao_social)) between 1 and 300),
  cnpj text check (cnpj is null or cnpj ~ '^[0-9]{14}$'),
  rotulo_original text check (rotulo_original is null or length(rotulo_original) <= 500),
  observacao text check (observacao is null or length(observacao) <= 2000),
  ordem int not null default 0,
  origem_chave text unique,
  origem jsonb,
  importacao_id uuid references public.gc_importacoes(id) on delete set null,
  versao int not null default 1 check (versao >= 1),
  criado_por uuid references public.perfis(id) on delete set null,
  atualizado_por uuid references public.perfis(id) on delete set null,
  atualizado_por_nome text,
  excluido_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_gc_empresas_contrato on public.gc_empresas(contrato_id);
create index if not exists idx_gc_empresas_cnpj on public.gc_empresas(cnpj) where cnpj is not null;

create table if not exists public.gc_parcelas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.gc_empresas(id),
  numero int check (numero is null or numero between 0 and 600),
  total int check (total is null or total between 0 and 600),
  vencimento date,
  -- Texto original do vencimento quando não era uma data pura (ex.: "Entrada 22/01/2026").
  vencimento_texto text check (vencimento_texto is null or length(vencimento_texto) <= 200),
  valor numeric(14, 2) not null,
  -- Situação INFORMADA pela equipe, texto livre preservado (BOLETO PAGO, PG PIX 22/07/26, ATRASADO...). Não é conciliação.
  situacao text check (situacao is null or length(situacao) <= 200),
  data_pagamento date,
  -- true = o ANO da data de pagamento foi DEDUZIDO do vencimento (a situação dizia só "dd/mm"). Não é dado comprovado:
  -- a tela sinaliza até alguém da equipe confirmar ou corrigir (o que fica no histórico).
  data_pagamento_deduzida boolean not null default false,
  observacao text check (observacao is null or length(observacao) <= 2000),
  origem_chave text unique,
  origem jsonb,
  importacao_id uuid references public.gc_importacoes(id) on delete set null,
  versao int not null default 1 check (versao >= 1),
  criado_por uuid references public.perfis(id) on delete set null,
  atualizado_por uuid references public.perfis(id) on delete set null,
  atualizado_por_nome text,
  excluido_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ck_gc_parcelas_deduzida check (not data_pagamento_deduzida or data_pagamento is not null)
);
create index if not exists idx_gc_parcelas_empresa on public.gc_parcelas(empresa_id);
create index if not exists idx_gc_parcelas_vencimento on public.gc_parcelas(vencimento) where excluido_em is null;

create table if not exists public.gc_despesas (
  id uuid primary key default gen_random_uuid(),
  mes date not null check (extract(day from mes) = 1),
  descricao text not null check (length(btrim(descricao)) between 1 and 300),
  valor_estimado numeric(14, 2) not null default 0,
  valor_pago numeric(14, 2),
  situacao text check (situacao is null or length(situacao) <= 200),
  observacao text check (observacao is null or length(observacao) <= 2000),
  origem_chave text unique,
  origem jsonb,
  importacao_id uuid references public.gc_importacoes(id) on delete set null,
  versao int not null default 1 check (versao >= 1),
  criado_por uuid references public.perfis(id) on delete set null,
  atualizado_por uuid references public.perfis(id) on delete set null,
  atualizado_por_nome text,
  excluido_em timestamptz,
  -- clock_timestamp: despesas criadas na mesma transação (importação, cópia de mês) mantêm a ordem de inserção.
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_gc_despesas_mes on public.gc_despesas(mes) where excluido_em is null;

create table if not exists public.gc_conferencias (
  id uuid primary key default gen_random_uuid(),
  importacao_id uuid references public.gc_importacoes(id) on delete set null,
  tipo text not null check (tipo in ('quadro_sem_cronograma', 'quadro_divergente', 'cronograma_fora_do_quadro', 'subtotal_divergente', 'linha_nao_reconhecida',
    'reimportacao_divergente', 'reimportacao_ambigua')),
  mes date,
  descricao text not null check (length(descricao) <= 1000),
  -- Dados ORIGINAIS da planilha, preservados como estavam (nunca "corrigidos").
  dados jsonb not null default '{}'::jsonb,
  parcela_id uuid references public.gc_parcelas(id) on delete set null,
  status text not null default 'pendente' check (status in ('pendente', 'conferida')),
  observacao text check (observacao is null or length(observacao) <= 2000),
  origem_chave text unique,
  versao int not null default 1 check (versao >= 1),
  criado_por uuid references public.perfis(id) on delete set null,
  atualizado_por uuid references public.perfis(id) on delete set null,
  atualizado_por_nome text,
  excluido_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.gc_historico (
  id bigint generated always as identity primary key,
  entidade text not null check (entidade in ('cliente', 'contrato', 'empresa', 'parcela', 'despesa', 'conferencia', 'importacao', 'permissao')),
  entidade_id uuid,
  acao text not null check (acao in ('criado', 'editado', 'excluido', 'importado')),
  antes jsonb,
  depois jsonb,
  ator_id uuid references public.perfis(id) on delete set null,
  ator_nome text,
  em timestamptz not null default now()
);
create index if not exists idx_gc_historico_entidade on public.gc_historico(entidade, entidade_id, id desc);

create or replace function public.gc_somente_insercao() returns trigger language plpgsql as $$
begin
  raise exception '% é somente inserção', tg_table_name;
end $$;
drop trigger if exists trg_gc_historico_imutavel on public.gc_historico;
create trigger trg_gc_historico_imutavel before update or delete on public.gc_historico
  for each row execute function public.gc_somente_insercao();

-- ---------------------------------------------------------------------------------------------------------------------
-- Funções (chamadas só pelo backend). Cada escrita é UMA transação: registro + histórico, com controle de versão.
-- ---------------------------------------------------------------------------------------------------------------------

create or replace function public.gc_tabela(p_entidade text) returns text language sql immutable as $$
  select case p_entidade
    when 'cliente' then 'gc_clientes' when 'contrato' then 'gc_contratos' when 'empresa' then 'gc_empresas'
    when 'parcela' then 'gc_parcelas' when 'despesa' then 'gc_despesas' when 'conferencia' then 'gc_conferencias' end
$$;

create or replace function public.gc_colunas_editaveis(p_entidade text) returns text[] language sql immutable as $$
  select case p_entidade
    when 'cliente' then array['nome', 'observacao']
    when 'contrato' then array['cliente_id', 'descricao', 'data_contrato', 'qtd_lojas', 'valor_contratado', 'observacao']
    when 'empresa' then array['contrato_id', 'razao_social', 'cnpj', 'observacao', 'ordem']
    when 'parcela' then array['empresa_id', 'numero', 'total', 'vencimento', 'vencimento_texto', 'valor', 'situacao', 'data_pagamento', 'data_pagamento_deduzida', 'observacao']
    when 'despesa' then array['mes', 'descricao', 'valor_estimado', 'valor_pago', 'situacao', 'observacao']
    when 'conferencia' then array['status', 'observacao'] end
$$;

/** Cria (p_id nulo) ou edita um registro. Edição exige a versão vista pelo usuário (GC_CONFLITO se mudou). */
create or replace function public.gc_salvar(p_entidade text, p_id uuid, p_campos jsonb, p_versao int, p_ator uuid, p_ator_nome text)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_tab text := public.gc_tabela(p_entidade);
  v_perm text[] := public.gc_colunas_editaveis(p_entidade);
  v_cols text[];
  v_lista text;
  v_antes jsonb;
  v_depois jsonb;
  v_da jsonb;
  v_dd jsonb;
  k text;
begin
  if v_tab is null or p_entidade = 'conferencia' and p_id is null then raise exception 'GC_ENTIDADE_INVALIDA'; end if;
  if p_campos is null or jsonb_typeof(p_campos) <> 'object' then raise exception 'GC_CAMPOS_INVALIDOS'; end if;
  for k in select jsonb_object_keys(p_campos) loop
    if not (k = any(v_perm)) then raise exception 'GC_CAMPO_INVALIDO: %', k; end if;
  end loop;
  select array_agg(x order by x) into v_cols from jsonb_object_keys(p_campos) x;
  if v_cols is null then raise exception 'GC_CAMPOS_INVALIDOS'; end if;
  select string_agg(format('%I', c), ', ') into v_lista from unnest(v_cols) c;

  if p_id is null then
    execute format('insert into public.%I (%s, criado_por, atualizado_por, atualizado_por_nome) select %s, $2, $2, $3 from jsonb_populate_record(null::public.%I, $1) returning to_jsonb(%I.*)',
      v_tab, v_lista, v_lista, v_tab, v_tab) into v_depois using p_campos, p_ator, p_ator_nome;
    insert into public.gc_historico (entidade, entidade_id, acao, antes, depois, ator_id, ator_nome)
      values (p_entidade, (v_depois->>'id')::uuid, 'criado', null, v_depois, p_ator, p_ator_nome);
    return v_depois;
  end if;

  execute format('select to_jsonb(x) from public.%I x where id = $1 and excluido_em is null for update', v_tab) into v_antes using p_id;
  if v_antes is null then raise exception 'GC_NAO_ENCONTRADO'; end if;
  if p_versao is null or (v_antes->>'versao')::int <> p_versao then raise exception 'GC_CONFLITO'; end if;
  execute format('update public.%I set (%s) = (select %s from jsonb_populate_record(null::public.%I, $1)), versao = versao + 1, atualizado_por = $3, atualizado_por_nome = $4, updated_at = now() where id = $2 returning to_jsonb(%I.*)',
    v_tab, v_lista, v_lista, v_tab, v_tab) into v_depois using p_campos, p_id, p_ator, p_ator_nome;
  select jsonb_object_agg(c, v_antes->c), jsonb_object_agg(c, v_depois->c) into v_da, v_dd
    from unnest(v_cols) c where (v_antes->c) is distinct from (v_depois->c);
  if v_dd is not null then
    insert into public.gc_historico (entidade, entidade_id, acao, antes, depois, ator_id, ator_nome)
      values (p_entidade, p_id, 'editado', v_da, v_dd, p_ator, p_ator_nome);
  end if;
  return v_depois;
end $$;

/** Exclusão lógica com confirmação de versão. Cliente/contrato/empresa levam junto os registros abaixo deles. */
create or replace function public.gc_excluir(p_entidade text, p_id uuid, p_versao int, p_ator uuid, p_ator_nome text)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_tab text := public.gc_tabela(p_entidade);
  v_antes jsonb;
  v_contratos uuid[] := '{}';
  v_empresas uuid[] := '{}';
  v_n_contratos int := 0; v_n_empresas int := 0; v_n_parcelas int := 0;
begin
  if v_tab is null or p_entidade = 'conferencia' then raise exception 'GC_ENTIDADE_INVALIDA'; end if;
  execute format('select to_jsonb(x) from public.%I x where id = $1 and excluido_em is null for update', v_tab) into v_antes using p_id;
  if v_antes is null then raise exception 'GC_NAO_ENCONTRADO'; end if;
  if p_versao is null or (v_antes->>'versao')::int <> p_versao then raise exception 'GC_CONFLITO'; end if;
  execute format('update public.%I set excluido_em = now(), versao = versao + 1, atualizado_por = $2, atualizado_por_nome = $3, updated_at = now() where id = $1', v_tab)
    using p_id, p_ator, p_ator_nome;

  if p_entidade = 'cliente' then
    select coalesce(array_agg(id), '{}') into v_contratos from public.gc_contratos where cliente_id = p_id and excluido_em is null;
  elsif p_entidade = 'contrato' then
    v_contratos := array[p_id];
  end if;
  if p_entidade in ('cliente', 'contrato') then
    update public.gc_contratos set excluido_em = now(), versao = versao + 1, atualizado_por = p_ator, atualizado_por_nome = p_ator_nome
      where id = any(v_contratos) and id <> p_id and excluido_em is null;
    get diagnostics v_n_contratos = row_count;
    select coalesce(array_agg(id), '{}') into v_empresas from public.gc_empresas where contrato_id = any(v_contratos) and excluido_em is null;
  elsif p_entidade = 'empresa' then
    v_empresas := array[p_id];
  end if;
  if p_entidade in ('cliente', 'contrato', 'empresa') then
    update public.gc_empresas set excluido_em = now(), versao = versao + 1, atualizado_por = p_ator, atualizado_por_nome = p_ator_nome
      where id = any(v_empresas) and id <> p_id and excluido_em is null;
    get diagnostics v_n_empresas = row_count;
    update public.gc_parcelas set excluido_em = now(), versao = versao + 1, atualizado_por = p_ator, atualizado_por_nome = p_ator_nome
      where empresa_id = any(v_empresas) and excluido_em is null;
    get diagnostics v_n_parcelas = row_count;
  end if;

  insert into public.gc_historico (entidade, entidade_id, acao, antes, depois, ator_id, ator_nome)
    values (p_entidade, p_id, 'excluido', v_antes,
      jsonb_build_object('junto', jsonb_build_object('contratos', v_n_contratos, 'empresas', v_n_empresas, 'parcelas', v_n_parcelas)), p_ator, p_ator_nome);
  return jsonb_build_object('id', p_id, 'excluidos', jsonb_build_object('contratos', v_n_contratos, 'empresas', v_n_empresas, 'parcelas', v_n_parcelas));
end $$;

/** Várias parcelas de uma empresa numa transação só (cronograma gerado ou parcelas avulsas). */
create or replace function public.gc_inserir_parcelas(p_empresa_id uuid, p_parcelas jsonb, p_ator uuid, p_ator_nome text)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_item jsonb;
  v_out jsonb := '[]'::jsonb;
begin
  if not exists (select 1 from public.gc_empresas where id = p_empresa_id and excluido_em is null) then raise exception 'GC_NAO_ENCONTRADO'; end if;
  if jsonb_typeof(p_parcelas) <> 'array' or jsonb_array_length(p_parcelas) = 0 or jsonb_array_length(p_parcelas) > 240 then raise exception 'GC_CAMPOS_INVALIDOS'; end if;
  for v_item in select * from jsonb_array_elements(p_parcelas) loop
    v_out := v_out || jsonb_build_array(public.gc_salvar('parcela', null, (v_item - 'empresa_id') || jsonb_build_object('empresa_id', p_empresa_id), null, p_ator, p_ator_nome));
  end loop;
  return jsonb_build_object('parcelas', v_out);
end $$;

/** Copia as despesas (descrição, valor estimado, observação) de um mês para outro. Não copia pagamento nem situação;
    ignora as que já existem no destino com a mesma descrição. Nada é tratado como recorrente automaticamente. */
create or replace function public.gc_copiar_despesas(p_de date, p_para date, p_ator uuid, p_ator_nome text)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  r record;
  v_copiadas int := 0;
  v_ignoradas int := 0;
begin
  if p_de is null or p_para is null or extract(day from p_de) <> 1 or extract(day from p_para) <> 1 or p_de = p_para then raise exception 'GC_CAMPOS_INVALIDOS'; end if;
  for r in select * from public.gc_despesas where mes = p_de and excluido_em is null order by created_at, id loop
    if exists (select 1 from public.gc_despesas d where d.mes = p_para and d.excluido_em is null and lower(btrim(d.descricao)) = lower(btrim(r.descricao))) then
      v_ignoradas := v_ignoradas + 1;
    else
      perform public.gc_salvar('despesa', null, jsonb_strip_nulls(jsonb_build_object('mes', p_para, 'descricao', r.descricao, 'valor_estimado', r.valor_estimado, 'observacao', r.observacao)), null, p_ator, p_ator_nome);
      v_copiadas := v_copiadas + 1;
    end if;
  end loop;
  return jsonb_build_object('copiadas', v_copiadas, 'ignoradas', v_ignoradas);
end $$;

/** Tudo o que a tela precisa, num só objeto (o volume é de centenas de linhas; sem paginação de PostgREST). */
create or replace function public.gc_dados() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'clientes', coalesce((select jsonb_agg(to_jsonb(x) order by x.nome) from public.gc_clientes x where x.excluido_em is null), '[]'::jsonb),
    'contratos', coalesce((select jsonb_agg(to_jsonb(x) order by x.data_contrato nulls first, x.created_at) from public.gc_contratos x where x.excluido_em is null), '[]'::jsonb),
    'empresas', coalesce((select jsonb_agg(to_jsonb(x) order by x.ordem, x.created_at) from public.gc_empresas x where x.excluido_em is null), '[]'::jsonb),
    'parcelas', coalesce((select jsonb_agg(to_jsonb(x) order by x.numero nulls last, x.vencimento nulls last, x.created_at) from public.gc_parcelas x where x.excluido_em is null), '[]'::jsonb),
    'despesas', coalesce((select jsonb_agg(to_jsonb(x) order by x.mes, x.created_at, x.id) from public.gc_despesas x where x.excluido_em is null), '[]'::jsonb),
    'conferencias', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at, x.id) from public.gc_conferencias x where x.excluido_em is null), '[]'::jsonb),
    'importacoes', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'arquivo_nome', x.arquivo_nome, 'arquivo_sha256', x.arquivo_sha256, 'resumo', x.resumo, 'ator_nome', x.ator_nome, 'created_at', x.created_at) order by x.created_at desc) from public.gc_importacoes x), '[]'::jsonb)
  )
$$;

/** Estado para PLANEJAR uma reimportação: todos os registros, INCLUSIVE os excluídos (que nunca são recriados). */
create or replace function public.gc_estado_importacao() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'clientes', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'nome', x.nome, 'origem_chave', x.origem_chave, 'excluido', x.excluido_em is not null)) from public.gc_clientes x), '[]'::jsonb),
    'contratos', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'cliente_id', x.cliente_id, 'descricao', x.descricao, 'data_contrato', x.data_contrato, 'qtd_lojas', x.qtd_lojas,
      'valor_contratado', x.valor_contratado, 'origem_chave', x.origem_chave, 'versao', x.versao, 'excluido', x.excluido_em is not null)) from public.gc_contratos x), '[]'::jsonb),
    'empresas', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'contrato_id', x.contrato_id, 'razao_social', x.razao_social, 'cnpj', x.cnpj, 'rotulo_original', x.rotulo_original,
      'origem_chave', x.origem_chave, 'versao', x.versao, 'excluido', x.excluido_em is not null)) from public.gc_empresas x), '[]'::jsonb),
    'parcelas', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'empresa_id', x.empresa_id, 'numero', x.numero, 'total', x.total, 'vencimento', x.vencimento, 'valor', x.valor,
      'situacao', x.situacao, 'origem_chave', x.origem_chave, 'versao', x.versao, 'excluido', x.excluido_em is not null)) from public.gc_parcelas x), '[]'::jsonb),
    'despesas', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'mes', x.mes, 'descricao', x.descricao, 'valor_estimado', x.valor_estimado,
      'origem_chave', x.origem_chave, 'versao', x.versao, 'excluido', x.excluido_em is not null)) from public.gc_despesas x), '[]'::jsonb),
    'conferencias', coalesce((select jsonb_agg(x.origem_chave) from public.gc_conferencias x where x.origem_chave is not null), '[]'::jsonb),
    'importacoes', coalesce((select jsonb_agg(jsonb_build_object('arquivo_sha256', x.arquivo_sha256, 'ator_nome', x.ator_nome, 'created_at', x.created_at) order by x.created_at desc) from public.gc_importacoes x), '[]'::jsonb)
  )
$$;

/** Aplica uma importação já conferida na prévia. Tudo ou nada; idempotente por origem_chave (ON CONFLICT DO NOTHING). */
create or replace function public.gc_aplicar_importacao(p jsonb, p_ator uuid, p_ator_nome text)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_imp uuid;
  v_item jsonb;
  v_pai uuid;
  v_id uuid;
  c_cli int := 0; c_con int := 0; c_emp int := 0; c_par int := 0; c_des int := 0; c_cnf int := 0;
  e_cli int := 0; e_con int := 0; e_emp int := 0; e_par int := 0; e_des int := 0; e_cnf int := 0;
  v_resumo jsonb;
begin
  insert into public.gc_importacoes (arquivo_nome, arquivo_sha256, leitor_versao, resumo, ator_id, ator_nome)
    values (p->'arquivo'->>'nome', p->'arquivo'->>'sha256', p->'arquivo'->>'leitorVersao', coalesce(p->'resumo', '{}'::jsonb), p_ator, p_ator_nome)
    returning id into v_imp;

  for v_item in select * from jsonb_array_elements(coalesce(p->'clientes', '[]')) loop
    insert into public.gc_clientes (nome, origem_chave, origem, importacao_id, criado_por, atualizado_por, atualizado_por_nome)
      values (v_item->>'nome', v_item->>'chave', v_item->'origem', v_imp, p_ator, p_ator, p_ator_nome)
      on conflict (origem_chave) do nothing returning id into v_id;
    if v_id is null then e_cli := e_cli + 1; else c_cli := c_cli + 1; end if; v_id := null;
  end loop;

  for v_item in select * from jsonb_array_elements(coalesce(p->'contratos', '[]')) loop
    -- Pai: um registro que JÁ existe (id, reimportação) ou um criado nesta mesma importação (chave).
    v_pai := coalesce((v_item->>'clienteId')::uuid, (select id from public.gc_clientes where origem_chave = v_item->>'clienteChave'));
    if v_pai is null then raise exception 'GC_IMPORTACAO_INCONSISTENTE: cliente %', v_item->>'clienteChave'; end if;
    insert into public.gc_contratos (cliente_id, descricao, data_contrato, qtd_lojas, valor_contratado, origem_chave, origem, importacao_id, criado_por, atualizado_por, atualizado_por_nome)
      values (v_pai, v_item->>'descricao', (v_item->>'data_contrato')::date, (v_item->>'qtd_lojas')::int, (v_item->>'valor_contratado')::numeric,
              v_item->>'chave', v_item->'origem', v_imp, p_ator, p_ator, p_ator_nome)
      on conflict (origem_chave) do nothing returning id into v_id;
    if v_id is null then e_con := e_con + 1; else c_con := c_con + 1; end if; v_id := null;
  end loop;

  for v_item in select * from jsonb_array_elements(coalesce(p->'empresas', '[]')) loop
    v_pai := coalesce((v_item->>'contratoId')::uuid, (select id from public.gc_contratos where origem_chave = v_item->>'contratoChave'));
    if v_pai is null then raise exception 'GC_IMPORTACAO_INCONSISTENTE: contrato %', v_item->>'contratoChave'; end if;
    insert into public.gc_empresas (contrato_id, razao_social, cnpj, rotulo_original, ordem, origem_chave, origem, importacao_id, criado_por, atualizado_por, atualizado_por_nome)
      values (v_pai, v_item->>'razao_social', v_item->>'cnpj', v_item->>'rotulo_original', coalesce((v_item->>'ordem')::int, 0),
              v_item->>'chave', v_item->'origem', v_imp, p_ator, p_ator, p_ator_nome)
      on conflict (origem_chave) do nothing returning id into v_id;
    if v_id is null then e_emp := e_emp + 1; else c_emp := c_emp + 1; end if; v_id := null;
  end loop;

  for v_item in select * from jsonb_array_elements(coalesce(p->'parcelas', '[]')) loop
    v_pai := coalesce((v_item->>'empresaId')::uuid, (select id from public.gc_empresas where origem_chave = v_item->>'empresaChave'));
    if v_pai is null then raise exception 'GC_IMPORTACAO_INCONSISTENTE: empresa %', v_item->>'empresaChave'; end if;
    insert into public.gc_parcelas (empresa_id, numero, total, vencimento, vencimento_texto, valor, situacao, data_pagamento, data_pagamento_deduzida, origem_chave, origem, importacao_id, criado_por, atualizado_por, atualizado_por_nome)
      values (v_pai, (v_item->>'numero')::int, (v_item->>'total')::int, (v_item->>'vencimento')::date, v_item->>'vencimento_texto',
              (v_item->>'valor')::numeric, v_item->>'situacao', (v_item->>'data_pagamento')::date, coalesce((v_item->>'data_pagamento_deduzida')::boolean, false),
              v_item->>'chave', v_item->'origem', v_imp, p_ator, p_ator, p_ator_nome)
      on conflict (origem_chave) do nothing returning id into v_id;
    if v_id is null then e_par := e_par + 1; else c_par := c_par + 1; end if; v_id := null;
  end loop;

  for v_item in select * from jsonb_array_elements(coalesce(p->'despesas', '[]')) loop
    insert into public.gc_despesas (mes, descricao, valor_estimado, valor_pago, situacao, origem_chave, origem, importacao_id, criado_por, atualizado_por, atualizado_por_nome)
      values ((v_item->>'mes')::date, v_item->>'descricao', (v_item->>'valor_estimado')::numeric, (v_item->>'valor_pago')::numeric, v_item->>'situacao',
              v_item->>'chave', v_item->'origem', v_imp, p_ator, p_ator, p_ator_nome)
      on conflict (origem_chave) do nothing returning id into v_id;
    if v_id is null then e_des := e_des + 1; else c_des := c_des + 1; end if; v_id := null;
  end loop;

  for v_item in select * from jsonb_array_elements(coalesce(p->'conferencias', '[]')) loop
    v_pai := coalesce((v_item->>'parcelaId')::uuid, (select id from public.gc_parcelas where origem_chave = v_item->>'parcelaChave'));
    insert into public.gc_conferencias (importacao_id, tipo, mes, descricao, dados, parcela_id, origem_chave, criado_por, atualizado_por, atualizado_por_nome)
      values (v_imp, v_item->>'tipo', (v_item->>'mes')::date, v_item->>'descricao', coalesce(v_item->'dados', '{}'::jsonb), v_pai,
              v_item->>'chave', p_ator, p_ator, p_ator_nome)
      on conflict (origem_chave) do nothing returning id into v_id;
    if v_id is null then e_cnf := e_cnf + 1; else c_cnf := c_cnf + 1; end if; v_id := null; v_pai := null;
  end loop;

  v_resumo := jsonb_build_object(
    'criados', jsonb_build_object('clientes', c_cli, 'contratos', c_con, 'empresas', c_emp, 'parcelas', c_par, 'despesas', c_des, 'conferencias', c_cnf),
    'jaExistiam', jsonb_build_object('clientes', e_cli, 'contratos', e_con, 'empresas', e_emp, 'parcelas', e_par, 'despesas', e_des, 'conferencias', e_cnf));
  update public.gc_importacoes set resumo = resumo || jsonb_build_object('aplicacao', v_resumo) where id = v_imp;
  insert into public.gc_historico (entidade, entidade_id, acao, antes, depois, ator_id, ator_nome)
    values ('importacao', v_imp, 'importado', null, v_resumo || jsonb_build_object('arquivo', p->'arquivo'), p_ator, p_ator_nome);
  return jsonb_build_object('importacaoId', v_imp) || v_resumo;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Acesso: só service_role (backend). RLS ligado sem policy; nada para anon/authenticated.
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.gc_permissoes enable row level security;
alter table public.gc_importacoes enable row level security;
alter table public.gc_clientes enable row level security;
alter table public.gc_contratos enable row level security;
alter table public.gc_empresas enable row level security;
alter table public.gc_parcelas enable row level security;
alter table public.gc_despesas enable row level security;
alter table public.gc_conferencias enable row level security;
alter table public.gc_historico enable row level security;
revoke all on public.gc_permissoes, public.gc_importacoes, public.gc_clientes, public.gc_contratos, public.gc_empresas,
  public.gc_parcelas, public.gc_despesas, public.gc_conferencias, public.gc_historico from public, anon, authenticated;
-- A identidade do histórico também (o Supabase concede sequências novas a anon/authenticated por privilégio padrão).
revoke all on sequence public.gc_historico_id_seq from public, anon, authenticated;
revoke all on function public.gc_tabela(text), public.gc_colunas_editaveis(text),
  public.gc_salvar(text, uuid, jsonb, int, uuid, text), public.gc_excluir(text, uuid, int, uuid, text),
  public.gc_inserir_parcelas(uuid, jsonb, uuid, text), public.gc_copiar_despesas(date, date, uuid, text),
  public.gc_dados(), public.gc_estado_importacao(), public.gc_aplicar_importacao(jsonb, uuid, text), public.gc_somente_insercao() from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on public.gc_permissoes, public.gc_importacoes, public.gc_clientes, public.gc_contratos, public.gc_empresas,
      public.gc_parcelas, public.gc_despesas, public.gc_conferencias, public.gc_historico to service_role;
    grant execute on function public.gc_tabela(text), public.gc_colunas_editaveis(text),
      public.gc_salvar(text, uuid, jsonb, int, uuid, text), public.gc_excluir(text, uuid, int, uuid, text),
      public.gc_inserir_parcelas(uuid, jsonb, uuid, text), public.gc_copiar_despesas(date, date, uuid, text),
      public.gc_dados(), public.gc_estado_importacao(), public.gc_aplicar_importacao(jsonb, uuid, text) to service_role;
  end if;
end $$;

drop trigger if exists trg_gc_permissoes_upd on public.gc_permissoes;
create trigger trg_gc_permissoes_upd before update on public.gc_permissoes for each row execute function set_updated_at();

commit;
