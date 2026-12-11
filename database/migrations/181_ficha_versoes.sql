-- 181 — Retrato IMUTÁVEL da ficha no momento da homologação (versões), homologação transacional e restauração.
--
-- Não duplica produto_historico (log de alterações): aqui fica a ficha INTEIRA como foi aprovada. Aditiva; nenhum dado
-- existente é alterado. Depende de 157, 158, 163, 164 e 180. Rollback: 181_rollback.sql.

begin;
set local lock_timeout = '5s';

create table if not exists ficha_versoes (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references organizacoes(id) on delete cascade,
  -- Sem cascata: excluir um produto com versão homologada é recusado (o caminho é inativar).
  produto_id uuid not null references produtos(id),
  numero integer not null check (numero >= 1),
  retrato jsonb not null,
  custo_unitario numeric,
  observacao text,
  homologado_por_nome text,
  homologado_por_email text,
  created_at timestamptz not null default now(),
  unique (produto_id, numero)
);
create index if not exists ix_ficha_versoes_org on ficha_versoes (organizacao_id, produto_id, numero desc);
alter table ficha_versoes enable row level security;
-- Só as funções abaixo (donas da tabela) escrevem. Ninguém altera nem apaga uma versão.
revoke all on ficha_versoes from public, anon, authenticated, service_role;
grant select on ficha_versoes to service_role;

create or replace function trg_ficha_versao_imutavel() returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'VERSAO_IMUTAVEL' using errcode = '42501';
end $$;
drop trigger if exists trg_ficha_versao_imutavel on ficha_versoes;
create trigger trg_ficha_versao_imutavel before update on ficha_versoes for each row execute function trg_ficha_versao_imutavel();

-- Assinatura de tudo que define a ficha (e as preparações abaixo dela): se mudar entre a validação e a gravação,
-- a homologação é abortada.
create or replace function fn_assinatura_ficha(p_produto uuid) returns text
language sql stable set search_path = public as $$
  with recursive arvore(id) as (
    select p_produto
    union
    select f.subproduto_id from ficha_tecnica f join arvore a on f.produto_id = a.id where f.subproduto_id is not null
  )
  select md5(coalesce(string_agg(linha, '|' order by linha), '')) from (
    select 'p' || jsonb_build_array(p.id, p.rendimento, p.unidade_rendimento, p.custo_manual, p.nome, p.tipo, p.ativo)::text as linha
      from produtos p join arvore a on a.id = p.id
    union all
    select 'f' || to_jsonb(f)::text from ficha_tecnica f join arvore a on a.id = f.produto_id
    union all
    select 'i' || jsonb_build_array(i.id, i.preco_unitario, i.fator_correcao, i.aproveitamento_pct, i.unidade_medida, i.ativo, i.custo_zero_declarado)::text
      from insumos i where i.id in (select f.insumo_id from ficha_tecnica f join arvore a on a.id = f.produto_id)
    union all
    select 'o' || jsonb_build_array(o.produto_id, o.versao)::text from ficha_operacional o join arvore a on a.id = o.produto_id
    union all
    select 'm' || jsonb_build_array(m.produto_id, m.funcao, m.minutos, m.custo_minuto)::text from ficha_mao_de_obra m join arvore a on a.id = m.produto_id
    union all
    select 'c' || jsonb_build_array(c.entidade_id, c.pendencias)::text from catalogo_origem c join arvore a on a.id = c.entidade_id and c.entidade = 'produto'
  ) x
$$;

create or replace function fn_assinaturas(p_org uuid, p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(id, fn_assinatura_ficha(id)), '{}'::jsonb) from produtos where organizacao_id = p_org and id = any(p_ids)
$$;

-- Homologa (individual ou lote) numa transação só: confere assinatura e dependências, grava a versão e o estado.
-- p_itens, já em ordem de dependência: [{"produto_id","assinatura","custo","retrato":{...},"observacao"}]
create or replace function fn_homologar_fichas(p_org uuid, p_itens jsonb, p_usuario_nome text, p_usuario_email text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare it jsonb; v_p record; v_numero int; v_deps jsonb; v_pendente text; v_ok jsonb := '[]'; v_ja jsonb := '[]';
begin
  if p_org is null or jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then raise exception 'HOMOLOGACAO_VAZIA' using errcode = '22023'; end if;
  if jsonb_array_length(p_itens) > 500 then raise exception 'HOMOLOGACAO_GRANDE_DEMAIS' using errcode = '22023'; end if;
  -- Bloqueia escritas (não leituras) no que compõe as fichas até o fim da transação.
  lock table ficha_tecnica, ficha_operacional, ficha_mao_de_obra, insumos, catalogo_origem in share mode;
  for it in select * from jsonb_array_elements(p_itens) loop
    select id, nome, homologacao into v_p from produtos where id = (it->>'produto_id')::uuid and organizacao_id = p_org for update;
    if not found then raise exception 'PRODUTO_FORA_DA_ORGANIZACAO' using errcode = '42501'; end if;
    if v_p.homologacao = 'nao_aplicavel' then raise exception 'FICHA_PADRONIZADA %', v_p.nome using errcode = '22023'; end if;
    if fn_assinatura_ficha(v_p.id) is distinct from it->>'assinatura' then raise exception 'FICHA_MUDOU %', v_p.nome using errcode = '40001'; end if;
    if v_p.homologacao = 'homologada' then v_ja := v_ja || to_jsonb(v_p.id); continue; end if;
    select s.nome into v_pendente from ficha_tecnica f join produtos s on s.id = f.subproduto_id
      where f.produto_id = v_p.id and f.ativo and s.homologacao not in ('homologada', 'nao_aplicavel') limit 1;
    if v_pendente is not null then raise exception 'PREPARACAO_NAO_HOMOLOGADA %', v_pendente using errcode = '22023'; end if;
    -- Versão de cada preparação direta usada nesta aprovação.
    select coalesce(jsonb_agg(jsonb_build_object('produto_id', s.id, 'nome', s.nome, 'versao_id', fv.id, 'numero', fv.numero) order by s.nome), '[]'::jsonb) into v_deps
      from (select distinct subproduto_id from ficha_tecnica where produto_id = v_p.id and ativo and subproduto_id is not null) d
      join produtos s on s.id = d.subproduto_id
      left join lateral (select id, numero from ficha_versoes where produto_id = s.id order by numero desc limit 1) fv on true;
    select coalesce(max(numero), 0) + 1 into v_numero from ficha_versoes where produto_id = v_p.id;
    insert into ficha_versoes (organizacao_id, produto_id, numero, retrato, custo_unitario, observacao, homologado_por_nome, homologado_por_email)
      values (p_org, v_p.id, v_numero, (it->'retrato') || jsonb_build_object('preparacoes_versoes', v_deps), (it->>'custo')::numeric,
              nullif(trim(coalesce(it->>'observacao', '')), ''), p_usuario_nome, p_usuario_email);
    update produtos set homologacao = 'homologada', homologacao_motivo = null, homologado_em = now(), homologado_por = null,
           homologado_por_nome = coalesce(p_usuario_nome, p_usuario_email), homologado_custo = (it->>'custo')::numeric where id = v_p.id;
    insert into produto_historico (organizacao_id, produto_id, alteracao_id, campo, rotulo, valor_anterior, valor_novo, usuario_nome, usuario_email)
      values (p_org, v_p.id, gen_random_uuid(), 'homologacao', 'Homologação da ficha', v_p.homologacao, 'homologada (versão ' || v_numero || ')', p_usuario_nome, p_usuario_email);
    v_ok := v_ok || to_jsonb(v_p.id);
  end loop;
  return jsonb_build_object('homologadas', v_ok, 'ja_estavam', v_ja);
end $$;

-- Recupera a receita de uma versão como NOVA ficha em revisão. Não altera nenhuma versão. Preço e custo de insumo
-- não voltam (pertencem ao cadastro); preparações voltam pelo vínculo, no conteúdo atual delas.
create or replace function fn_restaurar_versao(p_org uuid, p_produto uuid, p_numero int, p_usuario_nome text, p_usuario_email text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_v record; c jsonb; r jsonb; v_pre jsonb; v_ins uuid; v_sub uuid;
begin
  select v.* into v_v from ficha_versoes v where v.organizacao_id = p_org and v.produto_id = p_produto and v.numero = p_numero;
  if not found then raise exception 'VERSAO_NAO_ENCONTRADA' using errcode = '42501'; end if;
  r := v_v.retrato;
  perform 1 from produtos where id = p_produto and organizacao_id = p_org for update;
  for c in select * from jsonb_array_elements(r->'componentes') loop
    if c->>'tipo' = 'insumo' then
      perform 1 from insumos where id = (c->>'ref_id')::uuid and organizacao_id = p_org and ativo;
    else
      perform 1 from produtos where id = (c->>'ref_id')::uuid and organizacao_id = p_org and ativo;
    end if;
    if not found then raise exception 'COMPONENTE_INDISPONIVEL %', c->>'nome' using errcode = '22023'; end if;
  end loop;
  delete from ficha_tecnica where produto_id = p_produto;
  for c in select * from jsonb_array_elements(r->'componentes') loop
    v_ins := case when c->>'tipo' = 'insumo' then (c->>'ref_id')::uuid end;
    v_sub := case when c->>'tipo' <> 'insumo' then (c->>'ref_id')::uuid end;
    insert into ficha_tecnica (produto_id, insumo_id, subproduto_id, quantidade, unidade_uso, quantidade_informada, peso_bruto, peso_liquido, indice_coccao, aproveitamento_justificativa, observacao, ordem, ativo)
      values (p_produto, v_ins, v_sub, (c->>'quantidade')::numeric, (c->>'unidade_uso')::unidade_medida_enum, (c->>'quantidade_informada')::numeric,
              (c->>'peso_bruto')::numeric, (c->>'peso_liquido')::numeric, (c->>'indice_coccao')::numeric, c->>'aproveitamento_justificativa', c->>'observacao', coalesce((c->>'ordem')::int, 0), true);
  end loop;
  update produtos set rendimento = (r->>'rendimento')::numeric, unidade_rendimento = (r->>'unidade_rendimento')::unidade_medida_enum, updated_at = now() where id = p_produto;
  v_pre := r->'preparo';
  if jsonb_typeof(v_pre) = 'object' then
    insert into ficha_operacional (produto_id, organizacao_id) values (p_produto, p_org) on conflict (produto_id) do nothing;
  end if;
  update ficha_operacional set
      tempo_preparo_ativo_min = (v_pre->>'tempo_preparo_ativo_min')::int, tempo_descanso_min = (v_pre->>'tempo_descanso_min')::int,
      tempo_coccao_min = (v_pre->>'tempo_coccao_min')::int, equipamentos = coalesce((select array_agg(x) from jsonb_array_elements_text(v_pre->'equipamentos') x), '{}'),
      parametros = coalesce(v_pre->'parametros', '[]'::jsonb), etapas = coalesce(v_pre->'etapas', '[]'::jsonb), padrao_montagem = v_pre->>'padrao_montagem',
      versao = versao + 1, atualizado_por = coalesce(p_usuario_nome, p_usuario_email), updated_at = now()
    where produto_id = p_produto and organizacao_id = p_org;
  delete from ficha_mao_de_obra where produto_id = p_produto;
  insert into ficha_mao_de_obra (organizacao_id, produto_id, funcao, minutos, custo_minuto, ordem)
    select p_org, p_produto, m->>'funcao', (m->>'minutos')::numeric, (m->>'custo_minuto')::numeric, (n - 1)::int
    from jsonb_array_elements(coalesce(r->'mao_de_obra', '[]'::jsonb)) with ordinality x(m, n);
  perform fn_invalida_homologacao(p_produto, 'versao_restaurada');
  update produtos set homologacao_motivo = 'versao_restaurada' where id = p_produto and homologacao = 'pendente';
  insert into produto_historico (organizacao_id, produto_id, alteracao_id, campo, rotulo, valor_anterior, valor_novo, usuario_nome, usuario_email)
    values (p_org, p_produto, gen_random_uuid(), 'versao', 'Receita recuperada de versão homologada', null, 'versão ' || p_numero, p_usuario_nome, p_usuario_email);
  return jsonb_build_object('produto_id', p_produto, 'versao', p_numero);
end $$;

revoke all on function fn_assinatura_ficha(uuid) from public, anon, authenticated;
grant execute on function fn_assinatura_ficha(uuid) to service_role;
revoke all on function fn_assinaturas(uuid, uuid[]) from public, anon, authenticated;
revoke all on function fn_homologar_fichas(uuid, jsonb, text, text) from public, anon, authenticated;
revoke all on function fn_restaurar_versao(uuid, uuid, int, text, text) from public, anon, authenticated;
grant execute on function fn_assinaturas(uuid, uuid[]) to service_role;
grant execute on function fn_homologar_fichas(uuid, jsonb, text, text) to service_role;
grant execute on function fn_restaurar_versao(uuid, uuid, int, text, text) to service_role;

commit;
