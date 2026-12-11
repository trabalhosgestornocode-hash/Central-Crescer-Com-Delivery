-- Financeiro v2 — migração 0047: INTEREMPRESAS NO EXTRATO (10/12/2026)
-- Um movimento do extrato (a saída de quem pagou pela outra empresa, a saída de quem devolveu, a entrada de quem recebeu o
-- reembolso) passa a poder ser CONSUMIDO por uma operação entre empresas, sem liquidação: o valor consumido fica em
-- extras.entreEmpresasCentavos e entra no alocado. Assim o movimento fica conciliado e indisponível para baixar outra conta,
-- virar despesa ou receita — o mesmo pagamento nunca conta duas vezes.
-- Nada de coluna nova (o código anterior continua idêntico); nenhuma linha existente muda (todas têm 0). Reversão: reversao0047.
-- Regras no BANCO:
--   * alocado = liquidações válidas + entreEmpresasCentavos (a conferência existente passa a somar as duas partes);
--   * entreEmpresasCentavos nasce 0, só AUMENTA (nunca é desfeito por atalho) e cada aumento sobe o alocado no mesmo valor;
--   * quem tem SÓ a ação estreita registrar_intercompany pode alterar o movimento apenas nesse ponto (alocado + extras.entreEmpresasCentavos);
--   * a sessão VINCULADA (autorização de 120 s presa a UMA chave) passa a cobrir também os itens da própria chave (`chave#item`: pagamento
--     agrupado e ressarcimento em lote) e as ligações com o extrato feitas no MESMO pedido (só extras de ligação que carregam a chave).
--     Nada além disso: outra chave, liquidação sem chave, troca da saída ligada ou qualquer outro campo continuam recusados.

create or replace function fv2_entre_empresas_do_movimento(e jsonb) returns bigint language sql immutable as $$
  select coalesce(nullif(e->>'entreEmpresasCentavos', '')::bigint, 0)
$$;

create or replace function fv2_conferir_movimentacao(p_org uuid, p_uni uuid, p_id uuid) returns void language plpgsql as $$
declare
  v_alocado bigint;
  v_entre   bigint;
  v_soma    bigint;
begin
  select alocado_centavos, fv2_entre_empresas_do_movimento(extras) into v_alocado, v_entre from fv2_movimentacao where organizacao_id = p_org and unidade_id = p_uni and id = p_id;
  if not found then
    raise exception 'Financeiro v2: movimentação inexistente neste escopo.' using errcode = 'FV006';
  end if;
  select coalesce(sum(valor_centavos - estornado_centavos), 0) into v_soma from fv2_liquidacao
   where organizacao_id = p_org and unidade_id = p_uni and movimentacao_id = p_id;
  if v_alocado <> v_soma + v_entre then
    raise exception 'Financeiro v2: o valor alocado da movimentação não fecha com suas liquidações.' using errcode = 'FV007';
  end if;
end $$;

create or replace function fv2_movimentacao_entre_empresas() returns trigger language plpgsql as $$
declare
  v_antes bigint := case when tg_op = 'UPDATE' then fv2_entre_empresas_do_movimento(old.extras) else 0 end;
  v_depois bigint := fv2_entre_empresas_do_movimento(new.extras);
begin
  if v_depois < 0 then
    raise exception 'Financeiro v2: valor entre empresas do movimento inválido.' using errcode = '23514';
  end if;
  if tg_op = 'INSERT' then
    if v_depois <> 0 then
      raise exception 'Financeiro v2: movimento nasce sem consumo entre empresas.' using errcode = '42501';
    end if;
    return new;
  end if;
  if v_depois < v_antes then
    raise exception 'Financeiro v2: o consumo entre empresas do movimento não é desfeito por atalho.' using errcode = '42501';
  end if;
  if v_depois <> v_antes and (new.alocado_centavos - old.alocado_centavos) <> (v_depois - v_antes) then
    raise exception 'Financeiro v2: o consumo entre empresas sobe o alocado no mesmo valor.' using errcode = '42501';
  end if;
  if fv2_so_intercompany() then
    if (to_jsonb(old) - array['versao', 'atualizado_em', 'atualizado_por', 'alocado_centavos', 'extras']) is distinct from (to_jsonb(new) - array['versao', 'atualizado_em', 'atualizado_por', 'alocado_centavos', 'extras'])
       or (old.extras - 'entreEmpresasCentavos') is distinct from (new.extras - 'entreEmpresasCentavos')
       or v_depois <= v_antes then
      raise exception 'Financeiro v2: a operação entre empresas só consome o movimento do extrato (nada mais muda).' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger fv2_movimentacao_entre_empresas before insert or update on fv2_movimentacao for each row execute function fv2_movimentacao_entre_empresas();

-- Política: a ação estreita alcança e grava a POSIÇÃO do movimento (o gatilho acima limita ao consumo entre empresas).
do $$
declare
  r record;
  expr text;
begin
  for r in select * from (values ('fv2_movimentacao', 'fv2_movimentacao_alterar', 'using'), ('fv2_movimentacao', 'fv2_movimentacao_alterar', 'check')) as v(tabela, politica, parte) loop
    select case when r.parte = 'using' then pg_get_expr(p.polqual, p.polrelid) else pg_get_expr(p.polwithcheck, p.polrelid) end into expr
      from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace ns on ns.oid = c.relnamespace
     where ns.nspname = current_schema() and c.relname = r.tabela and p.polname = r.politica;
    if expr is null then
      raise exception 'Financeiro v2 0047: política %.% (%) não encontrada.', r.tabela, r.politica, r.parte;
    end if;
    execute format('alter policy %I on %I %s ((%s) or (select fv2_tem_acao(array[%L])))', r.politica, r.tabela,
      case when r.parte = 'using' then 'using' else 'with check' end, expr, 'financeiro_v2.registrar_intercompany');
  end loop;
end $$;

-- Sessão vinculada: a chave cobre o próprio registro, os itens `chave#…` e as ligações com o extrato do mesmo pedido.
create or replace function fv2_intercompany_da_chave() returns trigger language plpgsql as $$
declare
  ch text := fv2__chave_vinculada();
  livres text[] := array['versao', 'atualizado_em', 'atualizado_por', 'extras'];
  ligacoes text[] := array['movimentosDoReembolso', 'divergencias', 'saidaDoGrupo'];
  ultima jsonb;
  da_chave boolean;
begin
  if ch is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.chave_idempotencia in ('intercompany:' || ch || ':DEVEDORA', 'intercompany:' || ch || ':CREDORA')
       or (starts_with(new.chave_idempotencia, 'intercompany:' || ch || '#')
           and (right(new.chave_idempotencia, 9) = ':DEVEDORA' or right(new.chave_idempotencia, 8) = ':CREDORA')) then
      return new;
    end if;
    raise exception 'Financeiro v2: a autorização vinculada não cobre esta operação entre empresas.' using errcode = '42501';
  end if;
  if new.movimentacao_id is distinct from old.movimentacao_id then
    raise exception 'Financeiro v2: a autorização vinculada só registra o reembolso da sua chave.' using errcode = '42501';
  end if;
  -- (1) ressarcimento: exatamente uma liquidação nova, da chave ou de um item do lote dela
  if jsonb_array_length(new.liquidacoes) = jsonb_array_length(old.liquidacoes) + 1 then
    ultima := new.liquidacoes -> (jsonb_array_length(new.liquidacoes) - 1);
    if ultima->>'chave' = ch or starts_with(coalesce(ultima->>'chave', ''), ch || '#') then
      return new;
    end if;
    raise exception 'Financeiro v2: a autorização vinculada só registra o reembolso da sua chave.' using errcode = '42501';
  end if;
  -- (2) ligação com o extrato no mesmo pedido: nenhuma liquidação nova e só os extras de ligação, todos da chave
  da_chave := new.liquidacoes = old.liquidacoes
    and (to_jsonb(old) - livres) = (to_jsonb(new) - livres)
    and (old.extras - ligacoes) = (new.extras - ligacoes)
    and (new.extras->'saidaDoGrupo' is not distinct from old.extras->'saidaDoGrupo'
         or (old.extras->'saidaDoGrupo' is null and new.extras->'pagamentoAgrupado'->>'chave' = ch))
    and not exists (select 1 from jsonb_array_elements(coalesce(new.extras->'movimentosDoReembolso', '[]'::jsonb)) with ordinality t(e, i)
                     where i > jsonb_array_length(coalesce(old.extras->'movimentosDoReembolso', '[]'::jsonb)) and e->>'chave' is distinct from ch)
    and not exists (select 1 from jsonb_array_elements(coalesce(new.extras->'divergencias', '[]'::jsonb)) with ordinality t(e, i)
                     where i > jsonb_array_length(coalesce(old.extras->'divergencias', '[]'::jsonb)) and e->>'chave' is distinct from ch)
    and jsonb_array_length(coalesce(new.extras->'movimentosDoReembolso', '[]'::jsonb)) >= jsonb_array_length(coalesce(old.extras->'movimentosDoReembolso', '[]'::jsonb))
    and jsonb_array_length(coalesce(new.extras->'divergencias', '[]'::jsonb)) >= jsonb_array_length(coalesce(old.extras->'divergencias', '[]'::jsonb));
  if da_chave then
    return new;
  end if;
  raise exception 'Financeiro v2: a autorização vinculada só registra o reembolso da sua chave.' using errcode = '42501';
end $$;
