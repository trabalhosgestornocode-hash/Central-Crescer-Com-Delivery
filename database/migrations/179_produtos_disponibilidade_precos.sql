-- 179 — Produtos / CMV: disponibilidade comercial (Ativo/Pausado/Inativo), importação de preços de balcão,
--        preço de buffet por quilo e validação comercial do cardápio.
--
-- RETROCOMPATÍVEL: só ADICIONA coluna com default, tabelas, gatilho e funções. Nenhum dado existente muda.
-- Uma única fonte de disponibilidade: produtos.ativo (já existente) + produtos.pausado.
--   inativo = ativo = false            (retirado do cardápio)
--   pausado = ativo e pausado          (temporariamente indisponível; continua "ativo" para todo o resto do sistema)
--   ativo   = ativo e não pausado
-- Homologação técnica e custos NÃO são tocados. Rollback: 179_rollback.sql.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

alter table produtos add column if not exists pausado boolean not null default false;

-- Quem inativa por qualquer caminho (inclusive a tela antiga) encerra a pausa: nunca há "inativo e pausado".
create or replace function trg_produto_disponibilidade() returns trigger language plpgsql set search_path = public as $$
begin
  if not new.ativo then new.pausado := false; end if;
  return new;
end $$;
drop trigger if exists trg_produto_disponibilidade on produtos;
create trigger trg_produto_disponibilidade before insert or update of ativo, pausado on produtos
  for each row execute function trg_produto_disponibilidade();

create table if not exists preco_importacoes (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references organizacoes(id) on delete cascade,
  chave text not null,
  canal text not null,
  arquivo text,
  resultado jsonb not null default '{}'::jsonb,
  usuario_nome text,
  created_at timestamptz not null default now()
);
create index if not exists ix_preco_importacoes_org on preco_importacoes (organizacao_id, created_at desc);
-- Relação "linha da planilha → produto" confirmada pelo usuário, reaproveitada na próxima importação.
create table if not exists preco_planilha_vinculos (
  organizacao_id uuid not null references organizacoes(id) on delete cascade,
  chave_linha text not null,
  produto_id uuid not null references produtos(id) on delete cascade,
  informado_por text,
  updated_at timestamptz not null default now(),
  primary key (organizacao_id, chave_linha)
);
-- Venda por peso (buffet): uma tabela por período, nunca preço unitário de item.
create table if not exists precos_peso (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references organizacoes(id) on delete cascade,
  canal text not null default 'balcao',
  codigo text not null,
  rotulo text not null,
  preco_kg numeric(12,2) not null check (preco_kg > 0),
  ordem integer not null default 0,
  informado_por text,
  updated_at timestamptz not null default now(),
  unique (organizacao_id, canal, codigo)
);
create table if not exists precos_peso_historico (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references organizacoes(id) on delete cascade,
  canal text not null, codigo text not null, rotulo text not null,
  preco_anterior numeric, preco_novo numeric,
  origem text, informado_por text,
  created_at timestamptz not null default now()
);
create table if not exists cardapio_validacoes (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null references organizacoes(id) on delete cascade,
  resumo jsonb not null,
  validado_por text,
  created_at timestamptz not null default now()
);
create index if not exists ix_cardapio_validacoes_org on cardapio_validacoes (organizacao_id, created_at desc);

alter table preco_importacoes enable row level security;
alter table preco_planilha_vinculos enable row level security;
alter table precos_peso enable row level security;
alter table precos_peso_historico enable row level security;
alter table cardapio_validacoes enable row level security;
revoke all on preco_importacoes, preco_planilha_vinculos, precos_peso, precos_peso_historico, cardapio_validacoes from anon, authenticated;

-- Disponibilidade, individual ou em lote: tudo ou nada, só produto final DESTA organização, com histórico.
create or replace function fn_definir_disponibilidade(p_org uuid, p_ids uuid[], p_status text, p_usuario_nome text, p_usuario_email text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_p record; v_lote uuid := gen_random_uuid(); v_de text; n int := 0;
begin
  if p_org is null or coalesce(array_length(p_ids, 1), 0) = 0 then raise exception 'SEM_PRODUTOS' using errcode = '22023'; end if;
  if array_length(p_ids, 1) > 500 then raise exception 'LOTE_GRANDE_DEMAIS' using errcode = '22023'; end if;
  if p_status not in ('ativo', 'pausado', 'inativo') then raise exception 'STATUS_INVALIDO' using errcode = '22023'; end if;
  if (select count(*) from produtos where id = any(p_ids) and organizacao_id = p_org and vendavel and tipo::text <> 'submontagem')
     <> (select count(distinct x) from unnest(p_ids) x) then
    raise exception 'PRODUTO_INVALIDO' using errcode = '42501';
  end if;
  for v_p in select id, ativo, pausado from produtos where id = any(p_ids) and organizacao_id = p_org order by id for update loop
    v_de := case when not v_p.ativo then 'inativo' when v_p.pausado then 'pausado' else 'ativo' end;
    continue when v_de = p_status;
    update produtos set ativo = (p_status <> 'inativo'), pausado = (p_status = 'pausado'), updated_at = now() where id = v_p.id;
    insert into produto_historico (organizacao_id, produto_id, alteracao_id, campo, rotulo, valor_anterior, valor_novo, usuario_nome, usuario_email)
    values (p_org, v_p.id, v_lote, 'disponibilidade', 'Disponibilidade', v_de, p_status, p_usuario_nome, p_usuario_email);
    n := n + 1;
  end loop;
  return jsonb_build_object('alterados', n, 'lote_id', v_lote);
end $$;

-- Importação de preços. p_lotes: [{"organizacao_id", "itens":[{"produto_id","preco","preco_esperado"|null,"chave_linha"}],
--                                  "peso":[{"codigo","rotulo","preco_kg","preco_esperado"|null,"ordem"}]}]
-- UMA transação para todas as empresas do lote (ex.: duas lojas da mesma marca recebem juntas ou nenhuma recebe).
-- Idempotente pelo ESTADO: preço que já está igual ao da planilha não é regravado (reenvio não duplica nada).
-- Preço diferente do novo E diferente do que a prévia mostrou aborta tudo (PRECO_MUDOU). preco_importacoes é o registro.
create or replace function fn_importar_precos(p_lotes jsonb, p_canal text, p_chave text, p_arquivo text, p_usuario_nome text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l jsonb; it jsonb; v_org uuid; v_prod uuid; v_novo numeric; v_esp numeric; v_atual numeric; v_id uuid;
        v_imp uuid; v_n int; v_peso int; v_total int := 0; v_total_peso int := 0;
begin
  if p_canal <> 'balcao' then raise exception 'CANAL_NAO_PERMITIDO' using errcode = '22023'; end if;
  if jsonb_typeof(p_lotes) <> 'array' or jsonb_array_length(p_lotes) = 0 or nullif(p_chave, '') is null then raise exception 'IMPORTACAO_VAZIA' using errcode = '22023'; end if;
  -- Serializa com qualquer outra escrita de preço (linha sem tabela não é protegida pela UNIQUE: NULL não conflita).
  lock table produto_precos, precos_peso in share row exclusive mode;
  for l in select * from jsonb_array_elements(p_lotes) loop
    v_org := (l->>'organizacao_id')::uuid; v_n := 0; v_peso := 0;
    insert into preco_importacoes (organizacao_id, chave, canal, arquivo, usuario_nome)
      values (v_org, p_chave, p_canal, p_arquivo, p_usuario_nome) returning id into v_imp;
    for it in select * from jsonb_array_elements(coalesce(l->'itens', '[]'::jsonb)) loop
      v_prod := (it->>'produto_id')::uuid; v_novo := round((it->>'preco')::numeric, 2); v_esp := (it->>'preco_esperado')::numeric;
      perform 1 from produtos where id = v_prod and organizacao_id = v_org and vendavel and tipo::text <> 'submontagem';
      if not found then raise exception 'PRODUTO_FORA_DA_ORGANIZACAO' using errcode = '42501'; end if;
      if v_novo is null or v_novo <= 0 then raise exception 'PRECO_INVALIDO' using errcode = '22023'; end if;
      v_id := null; v_atual := null;
      select id, preco into v_id, v_atual from produto_precos where produto_id = v_prod and canal = p_canal::canal and tabela is null
        order by atualizado_em desc, id limit 1;
      if v_atual is distinct from v_novo and v_atual is distinct from v_esp then raise exception 'PRECO_MUDOU %', v_prod using errcode = '40001'; end if;
      if nullif(it->>'chave_linha', '') is not null then
        insert into preco_planilha_vinculos (organizacao_id, chave_linha, produto_id, informado_por)
          values (v_org, it->>'chave_linha', v_prod, p_usuario_nome)
          on conflict (organizacao_id, chave_linha) do update set produto_id = excluded.produto_id, informado_por = excluded.informado_por, updated_at = now();
      end if;
      continue when v_atual is not distinct from v_novo;
      if v_id is null then
        insert into produto_precos (produto_id, canal, tabela, preco, desatualizado, origem, vigente_desde, informado_por)
          values (v_prod, p_canal::canal, null, v_novo, false, 'importacao:' || coalesce(p_arquivo, 'planilha'), current_date, p_usuario_nome);
      else
        update produto_precos set preco = v_novo, desatualizado = false, origem = 'importacao:' || coalesce(p_arquivo, 'planilha'),
          vigente_desde = current_date, informado_por = p_usuario_nome, atualizado_em = now() where id = v_id;
      end if;
      insert into produto_precos_historico (organizacao_id, produto_id, canal, tabela, preco_anterior, preco_novo, origem, vigente_desde, informado_por)
        values (v_org, v_prod, p_canal, null, v_atual, v_novo, 'importacao:' || coalesce(p_arquivo, 'planilha'), current_date, p_usuario_nome);
      insert into produto_historico (organizacao_id, produto_id, alteracao_id, campo, rotulo, valor_anterior, valor_novo, usuario_nome)
        values (v_org, v_prod, v_imp, 'preco', 'Preço · Balcão (planilha)', v_atual::text, v_novo::text, p_usuario_nome);
      v_n := v_n + 1;
    end loop;
    for it in select * from jsonb_array_elements(coalesce(l->'peso', '[]'::jsonb)) loop
      v_novo := round((it->>'preco_kg')::numeric, 2); v_esp := (it->>'preco_esperado')::numeric;
      if v_novo is null or v_novo <= 0 or nullif(it->>'codigo', '') is null then raise exception 'PRECO_INVALIDO' using errcode = '22023'; end if;
      v_atual := null;
      select preco_kg into v_atual from precos_peso where organizacao_id = v_org and canal = p_canal and codigo = it->>'codigo';
      if v_atual is distinct from v_novo and v_atual is distinct from v_esp then raise exception 'PRECO_MUDOU %', it->>'codigo' using errcode = '40001'; end if;
      continue when v_atual is not distinct from v_novo;
      insert into precos_peso (organizacao_id, canal, codigo, rotulo, preco_kg, ordem, informado_por)
        values (v_org, p_canal, it->>'codigo', it->>'rotulo', v_novo, coalesce((it->>'ordem')::int, 0), p_usuario_nome)
        on conflict (organizacao_id, canal, codigo) do update set rotulo = excluded.rotulo, preco_kg = excluded.preco_kg, ordem = excluded.ordem,
          informado_por = excluded.informado_por, updated_at = now();
      insert into precos_peso_historico (organizacao_id, canal, codigo, rotulo, preco_anterior, preco_novo, origem, informado_por)
        values (v_org, p_canal, it->>'codigo', it->>'rotulo', v_atual, v_novo, 'importacao:' || coalesce(p_arquivo, 'planilha'), p_usuario_nome);
      v_peso := v_peso + 1;
    end loop;
    update preco_importacoes set resultado = jsonb_build_object('precos', v_n, 'faixas_peso', v_peso) where id = v_imp;
    v_total := v_total + v_n; v_total_peso := v_total_peso + v_peso;
  end loop;
  return jsonb_build_object('precos', v_total, 'faixas_peso', v_total_peso, 'repetida', v_total + v_total_peso = 0);
end $$;

revoke all on function fn_definir_disponibilidade(uuid, uuid[], text, text, text) from public, anon, authenticated;
revoke all on function fn_importar_precos(jsonb, text, text, text, text) from public, anon, authenticated;
grant execute on function fn_definir_disponibilidade(uuid, uuid[], text, text, text) to service_role;
grant execute on function fn_importar_precos(jsonb, text, text, text, text) to service_role;

commit;
