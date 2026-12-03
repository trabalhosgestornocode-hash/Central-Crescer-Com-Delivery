-- 175 — Site Institucional (camada pública da Crescer com Delivery + central comercial).
--
-- ADITIVA e ISOLADA: só tabelas NOVAS com prefixo site_; nenhuma tabela, coluna, policy ou dado existente muda.
-- Não lê nem escreve mentoria_* (Núcleo Mentorados): um estudo de caso guarda o SEU próprio retrato aprovado dos números.
--
--   site_permissoes              quem pode o quê no módulo (além do acesso ao Painel Administrativo)
--   site_conteudos               todo conteúdo editável (blocos, marcos, pessoas, fases, FAQ, eventos, depoimentos, casos)
--                                `dados` = cópia de trabalho; `publicado` = retrato CONGELADO servido ao público
--   site_conteudos_historico     cada alteração/transição, somente inserção
--   site_midias                  arquivos (bucket privado site-midias) e vídeos externos; pública só com autorização
--   site_inscricoes              aplicações do formulário interno (dados pessoais e financeiros: nunca públicos)
--   site_inscricoes_eventos      histórico comercial (status, contatos, observações, responsável, exportação), só inserção
--   site_configuracoes           Hotmart, destino do formulário, contato, redes, retenção — com versão
--   site_configuracoes_historico somente inserção
--   site_metricas_diarias        contadores anônimos por dia/evento/origem (sem IP, sem identificador de pessoa)
--
-- Acesso: RLS ligado e SEM policy; anon/authenticated sem grant. Só o backend (service_role) lê e escreve.
-- Rollback: 175_rollback.sql.

begin;
set local lock_timeout = '5s';

create table if not exists public.site_permissoes (
  usuario_id uuid primary key references public.perfis(id) on delete cascade,
  permissoes text[] not null default '{}',
  concedido_por uuid references public.perfis(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint ck_site_permissoes_validas check (permissoes <@ array[
    'site.inscricoes.ver', 'site.inscricoes.gerir', 'site.inscricoes.exportar',
    'site.conteudo.editar', 'site.conteudo.revisar', 'site.conteudo.publicar',
    'site.midias.gerir', 'site.indicadores.ver', 'site.comercial.configurar']::text[])
);

create table if not exists public.site_conteudos (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('bloco', 'marco', 'pessoa', 'metodo_fase', 'faq', 'evento', 'depoimento', 'caso')),
  chave text check (chave is null or chave ~ '^[a-z][a-z0-9_]{1,40}$'),
  slug text check (slug is null or slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 80),
  ordem int not null default 0,
  destaque boolean not null default false,
  status text not null default 'rascunho' check (status in ('rascunho', 'revisao', 'aprovado', 'publicado', 'arquivado')),
  -- Conteúdo de demonstração (dados sintéticos): a API pública NUNCA o entrega no modo público.
  demonstrativo boolean not null default false,
  dados jsonb not null default '{}'::jsonb,
  versao int not null default 1 check (versao >= 1),
  publicado jsonb,
  publicado_versao int,
  publicado_em timestamptz,
  publicado_por uuid references public.perfis(id) on delete set null,
  publicado_por_nome text,
  aprovado_em timestamptz,
  aprovado_por uuid references public.perfis(id) on delete set null,
  aprovado_por_nome text,
  retirado_em timestamptz,
  retirado_por uuid references public.perfis(id) on delete set null,
  criado_por uuid references public.perfis(id) on delete set null,
  atualizado_por uuid references public.perfis(id) on delete set null,
  atualizado_por_nome text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ck_site_publicado_coerente check ((publicado is null) = (publicado_versao is null))
);
create unique index if not exists uq_site_conteudos_chave on public.site_conteudos(tipo, chave) where chave is not null;
create unique index if not exists uq_site_conteudos_slug on public.site_conteudos(tipo, slug) where slug is not null;
create index if not exists idx_site_conteudos_tipo on public.site_conteudos(tipo, status, ordem);

create table if not exists public.site_conteudos_historico (
  id bigint generated always as identity primary key,
  conteudo_id uuid not null references public.site_conteudos(id) on delete cascade,
  versao int not null,
  acao text not null check (acao in ('criado', 'editado', 'enviado_revisao', 'devolvido', 'aprovado', 'publicado', 'retirado', 'arquivado', 'restaurado')),
  status_de text,
  status_para text,
  dados jsonb,
  motivo text check (motivo is null or length(motivo) <= 1000),
  ator_id uuid references public.perfis(id) on delete set null,
  ator_nome text,
  em timestamptz not null default now()
);
create index if not exists idx_site_conteudos_historico on public.site_conteudos_historico(conteudo_id, id desc);

create table if not exists public.site_midias (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('imagem', 'video_externo')),
  mime text check (mime is null or mime in ('image/webp', 'image/jpeg', 'image/png')),
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  bytes int check (bytes is null or bytes between 1 and 5242880),
  largura int check (largura is null or largura between 1 and 8000),
  altura int check (altura is null or altura between 1 and 8000),
  caminho text,
  miniatura_caminho text,
  url_externa text check (url_externa is null or url_externa ~ '^https://(www\.)?(youtube\.com|youtu\.be|vimeo\.com|player\.vimeo\.com)/'),
  alt text check (alt is null or length(alt) <= 300),
  legenda text check (legenda is null or length(legenda) <= 500),
  finalidades text[] not null default '{}' check (finalidades <@ array['historia', 'fundadores', 'equipe', 'eventos', 'casos', 'depoimentos', 'institucional']::text[]),
  -- Registro de autorização de uso (quem autorizou, como, quando). Sem ele a mídia não pode ser pública.
  autorizacao jsonb,
  publica boolean not null default false,
  arquivada boolean not null default false,
  demonstrativa boolean not null default false,
  criado_por uuid references public.perfis(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ck_site_midia_publica_autorizada check (not publica or (autorizacao is not null and alt is not null and not arquivada)),
  constraint ck_site_midia_tipo check ((tipo = 'imagem' and caminho is not null and sha256 is not null and mime is not null)
                                    or (tipo = 'video_externo' and url_externa is not null))
);
create unique index if not exists uq_site_midias_sha on public.site_midias(sha256) where sha256 is not null;

create table if not exists public.site_inscricoes (
  id uuid primary key default gen_random_uuid(),
  protocolo text not null unique check (protocolo ~ '^CR-[0-9A-Z]{6}$'),
  chave_idempotencia uuid not null unique,
  respostas jsonb not null,
  formulario_versao text not null,
  nome text not null,
  whatsapp text not null,
  email text not null,
  restaurante text not null,
  cidade text,
  uf text check (uf is null or uf ~ '^[A-Z]{2}$'),
  qtd_restaurantes int,
  faturamento_delivery_centavos bigint,
  faixa_faturamento text,
  canal text,
  logistica text,
  dre text,
  prioridade text,
  origem jsonb not null default '{}'::jsonb,
  status text not null default 'nova' check (status in ('nova', 'em_analise', 'contato_iniciado', 'qualificado', 'reuniao_agendada',
    'proposta_apresentada', 'aguardando_decisao', 'convertido', 'nao_convertido', 'arquivado')),
  -- Prioridade COMERCIAL definida pela equipe (não confundir com a pergunta "prioridade" do formulário).
  prioridade_comercial text check (prioridade_comercial is null or prioridade_comercial in ('alta', 'media', 'baixa')),
  responsavel_id uuid references public.perfis(id) on delete set null,
  responsavel_nome text,
  proxima_acao text check (proxima_acao is null or length(proxima_acao) <= 300),
  data_retorno date,
  -- Mesmo restaurante + mesmo WhatsApp = mesma aplicação (um proprietário pode inscrever restaurantes diferentes).
  dedupe_hash text not null check (dedupe_hash ~ '^[0-9a-f]{64}$'),
  ip_hmac text,
  consentimento jsonb not null,
  retencao_ate date not null,
  anonimizada_em timestamptz,
  demonstrativa boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_site_inscricoes_status on public.site_inscricoes(status, created_at desc);
create index if not exists idx_site_inscricoes_dedupe on public.site_inscricoes(dedupe_hash, created_at desc);

create table if not exists public.site_inscricoes_eventos (
  id bigint generated always as identity primary key,
  inscricao_id uuid not null references public.site_inscricoes(id) on delete cascade,
  tipo text not null check (tipo in ('recebida', 'status', 'contato', 'observacao', 'responsavel', 'proxima_acao', 'exportacao', 'anonimizacao')),
  dados jsonb not null default '{}'::jsonb,
  ator_id uuid references public.perfis(id) on delete set null,
  ator_nome text,
  em timestamptz not null default now()
);
create index if not exists idx_site_inscricoes_eventos on public.site_inscricoes_eventos(inscricao_id, id desc);

create table if not exists public.site_configuracoes (
  chave text primary key check (chave in ('hotmart', 'formulario', 'contato', 'redes', 'retencao')),
  valor jsonb not null,
  versao int not null default 1,
  atualizado_por uuid references public.perfis(id) on delete set null,
  atualizado_por_nome text,
  updated_at timestamptz not null default now()
);

create table if not exists public.site_configuracoes_historico (
  id bigint generated always as identity primary key,
  chave text not null,
  versao int not null,
  valor jsonb not null,
  ator_id uuid references public.perfis(id) on delete set null,
  ator_nome text,
  em timestamptz not null default now()
);

create table if not exists public.site_metricas_diarias (
  dia date not null,
  evento text not null check (evento in ('visualizacao_pagina', 'visualizacao_caso', 'clique_quero_crescer', 'clique_entrar',
    'clique_hotmart', 'inicio_formulario', 'conclusao_formulario', 'reproducao_video')),
  origem text not null default 'direto' check (origem ~ '^[a-z0-9_.-]{1,40}$'),
  total int not null default 0 check (total >= 0),
  primary key (dia, evento, origem)
);

-- Padrões: Hotmart DESLIGADA; formulário EXTERNO (Google Forms oficial) até autorização posterior.
insert into public.site_configuracoes (chave, valor) values
  ('hotmart', '{"habilitado": false, "paginaOficial": "https://hotmart.com/pt-br/marketplace/produtos/desafio-crescer-com-delivery-turma-2/Y87625328Y", "checkout": "https://pay.hotmart.com/Y87625328Y", "rotulo": "Ver a oferta na Hotmart", "ofertaVigente": null, "exibirCondicoes": false, "condicoesAprovadas": null}'::jsonb),
  ('formulario', '{"destino": "externo", "urlExterna": "https://docs.google.com/forms/d/e/1FAIpQLSfw73v9xzh8ERnMbCEthBYavyA3IdZVAuycD6k2TCMUZ99dSg/viewform"}'::jsonb),
  ('retencao', '{"mesesInscricao": 24}'::jsonb)
on conflict (chave) do nothing;

-- Históricos são registros: não se editam nem se apagam (exceto em cascata quando o próprio item é removido).
create or replace function public.site_somente_insercao() returns trigger language plpgsql as $$
begin
  raise exception '% é somente inserção', tg_table_name;
end $$;
drop trigger if exists trg_site_conteudos_historico_imutavel on public.site_conteudos_historico;
create trigger trg_site_conteudos_historico_imutavel before update on public.site_conteudos_historico
  for each row execute function public.site_somente_insercao();
drop trigger if exists trg_site_inscricoes_eventos_imutavel on public.site_inscricoes_eventos;
create trigger trg_site_inscricoes_eventos_imutavel before update on public.site_inscricoes_eventos
  for each row execute function public.site_somente_insercao();
drop trigger if exists trg_site_configuracoes_historico_imutavel on public.site_configuracoes_historico;
create trigger trg_site_configuracoes_historico_imutavel before update or delete on public.site_configuracoes_historico
  for each row execute function public.site_somente_insercao();

drop trigger if exists trg_site_conteudos_upd on public.site_conteudos;
create trigger trg_site_conteudos_upd before update on public.site_conteudos for each row execute function set_updated_at();
drop trigger if exists trg_site_midias_upd on public.site_midias;
create trigger trg_site_midias_upd before update on public.site_midias for each row execute function set_updated_at();
drop trigger if exists trg_site_inscricoes_upd on public.site_inscricoes;
create trigger trg_site_inscricoes_upd before update on public.site_inscricoes for each row execute function set_updated_at();

-- Contador atômico (sem ler-e-regravar). Só o backend chama.
create or replace function public.site_metrica_incrementar(p_dia date, p_evento text, p_origem text)
returns void language sql set search_path = public as $$
  insert into site_metricas_diarias (dia, evento, origem, total) values (p_dia, p_evento, p_origem, 1)
  on conflict (dia, evento, origem) do update set total = site_metricas_diarias.total + 1;
$$;

alter table public.site_permissoes enable row level security;
alter table public.site_conteudos enable row level security;
alter table public.site_conteudos_historico enable row level security;
alter table public.site_midias enable row level security;
alter table public.site_inscricoes enable row level security;
alter table public.site_inscricoes_eventos enable row level security;
alter table public.site_configuracoes enable row level security;
alter table public.site_configuracoes_historico enable row level security;
alter table public.site_metricas_diarias enable row level security;
revoke all on public.site_permissoes, public.site_conteudos, public.site_conteudos_historico, public.site_midias,
  public.site_inscricoes, public.site_inscricoes_eventos, public.site_configuracoes, public.site_configuracoes_historico,
  public.site_metricas_diarias from anon, authenticated;
revoke all on function public.site_metrica_incrementar(date, text, text) from public, anon, authenticated;
revoke all on function public.site_somente_insercao() from public, anon, authenticated;

-- Bucket PRIVADO das mídias. Nada é servido direto do Storage: o backend entrega só mídia marcada como pública.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('site-midias', 'site-midias', false, 5242880, array['image/webp', 'image/jpeg', 'image/png'])
    on conflict (id) do nothing;
  end if;
end $$;

commit;
