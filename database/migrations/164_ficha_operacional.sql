-- 164 — Ficha técnica OPERACIONAL (Produtos / CMV 2.1): modo de preparo com etapas e fotos, tempos, equipamentos,
--        parâmetros de produção, armazenamento, validade e alérgenos VERIFICADOS por responsável, padrão de montagem.
--
-- Aditiva e idempotente. Não toca em custo, rendimento, ficha_tecnica nem fn_custo_produto: completude OPERACIONAL é
-- independente da FINANCEIRA (uma ficha pode ter custo completo sem modo de preparo, e vice-versa).
-- Foto oficial do produto reaproveita produtos.imagem_url (coluna existente, sem uso em tela) com um caminho do bucket
-- privado `fichas-fotos` ("storage:fichas-fotos/<org>/<produto>/<arquivo>"); servida só por URL assinada pelo backend.
-- Nada aqui é preenchido automaticamente: validade, temperaturas e alérgenos são sempre informados e conferidos por pessoa.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table if not exists ficha_operacional (
  produto_id uuid primary key references produtos(id) on delete cascade,
  organizacao_id uuid not null references organizacoes(id) on delete cascade,
  -- tempos em minutos (null = não informado; 0 é um valor válido)
  tempo_preparo_ativo_min integer check (tempo_preparo_ativo_min is null or tempo_preparo_ativo_min between 0 and 10080),
  tempo_descanso_min integer check (tempo_descanso_min is null or tempo_descanso_min between 0 and 10080),
  tempo_coccao_min integer check (tempo_coccao_min is null or tempo_coccao_min between 0 and 10080),
  dificuldade text check (dificuldade is null or dificuldade in ('facil', 'media', 'dificil')),
  equipamentos text[] not null default '{}',
  -- [{"nome":"Forno","valor":"180","unidade":"°C"}] — informado pela operação, nunca sugerido
  parametros jsonb not null default '[]'::jsonb check (jsonb_typeof(parametros) = 'array'),
  -- [{"id":"<uuid>","texto":"...","tempo_min":5,"foto":"<caminho no bucket>"}] — a ordem do array é a ordem do preparo
  etapas jsonb not null default '[]'::jsonb check (jsonb_typeof(etapas) = 'array'),
  armazenamento text,
  validade_texto text,
  validade_validada_por text,
  validade_validada_em timestamptz,
  alergenos text[] not null default '{}',
  alergenos_verificados_por text,
  alergenos_verificados_em timestamptz,
  padrao_montagem text,
  observacoes text,
  versao integer not null default 1 check (versao >= 1),   -- controle de concorrência otimista (salvar exige a versão lida)
  atualizado_por text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- verificação só vale com responsável e data juntos
  constraint ficha_op_validade_verificada check ((validade_validada_por is null) = (validade_validada_em is null)),
  constraint ficha_op_alergenos_verificados check ((alergenos_verificados_por is null) = (alergenos_verificados_em is null))
);
create index if not exists ix_ficha_operacional_org on ficha_operacional (organizacao_id);

-- A ficha operacional precisa ser da MESMA organização do produto (qualquer caminho de escrita).
create or replace function trg_ficha_operacional_org() returns trigger
language plpgsql set search_path = public as $$
begin
  if not exists (select 1 from produtos p where p.id = new.produto_id and p.organizacao_id = new.organizacao_id) then
    raise exception 'FICHA_OPERACIONAL_ORGANIZACAO_DIVERGENTE' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists trg_ficha_operacional_org on ficha_operacional;
create trigger trg_ficha_operacional_org before insert or update of produto_id, organizacao_id on ficha_operacional
  for each row execute function trg_ficha_operacional_org();

alter table ficha_operacional enable row level security;
revoke all on ficha_operacional from anon, authenticated;

-- Bucket PRIVADO para fotos (só backend com service role; leitura por URL assinada). Ausente fora do Supabase: ignora.
do $$ begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('fichas-fotos', 'fichas-fotos', false, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
    on conflict (id) do nothing;
  end if;
end $$;

commit;
