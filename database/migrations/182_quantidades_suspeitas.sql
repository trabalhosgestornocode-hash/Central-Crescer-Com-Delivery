-- 182 — Conferência de quantidades de preparação: confirmar, adiar, corrigir em lote e desfazer.
-- REAPROVEITA catalogo_correcoes (163) como registro (responsável, justificativa, antes/depois): só amplia os tipos
-- aceitos e adiciona duas funções transacionais. Nenhum dado existente é alterado. Rollback: 182_rollback.sql.
begin;
set local lock_timeout = '5s';

alter table catalogo_correcoes drop constraint if exists catalogo_correcoes_tipo_check;
alter table catalogo_correcoes add constraint catalogo_correcoes_tipo_check
  check (tipo in ('rendimento', 'custo_zero_declarar', 'custo_zero_revogar', 'quantidade_corrigir', 'quantidade_reverter', 'quantidade_confirmar', 'quantidade_adiar'));
alter table catalogo_correcoes drop constraint if exists catalogo_correcoes_entidade_check;
alter table catalogo_correcoes add constraint catalogo_correcoes_entidade_check check (entidade in ('produto', 'insumo', 'ficha_linha'));

-- p_itens: [{"linha_id","quantidade_atual","quantidade_nova"}] — tudo ou nada; recusa se alguma quantidade mudou.
create or replace function fn_corrigir_quantidades(p_org uuid, p_itens jsonb, p_justificativa text, p_usuario_nome text, p_usuario_email text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare it jsonb; v_l record; v_lote uuid := gen_random_uuid(); v_novo numeric; n int := 0; v_produtos uuid[] := '{}';
begin
  if p_org is null or jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then raise exception 'CORRECAO_VAZIA' using errcode = '22023'; end if;
  if jsonb_array_length(p_itens) > 200 then raise exception 'CORRECAO_GRANDE_DEMAIS' using errcode = '22023'; end if;
  if nullif(trim(coalesce(p_justificativa, '')), '') is null then raise exception 'JUSTIFICATIVA_OBRIGATORIA' using errcode = '22023'; end if;
  for it in select * from jsonb_array_elements(p_itens) loop
    select f.id, f.produto_id, f.quantidade, s.nome as prep into v_l from ficha_tecnica f
      join produtos p on p.id = f.produto_id and p.organizacao_id = p_org
      join produtos s on s.id = f.subproduto_id and s.organizacao_id = p_org
      where f.id = (it->>'linha_id')::uuid for update of f;
    if not found then raise exception 'LINHA_FORA_DA_ORGANIZACAO' using errcode = '42501'; end if;
    v_novo := (it->>'quantidade_nova')::numeric;
    if v_novo is null or v_novo <= 0 then raise exception 'QUANTIDADE_INVALIDA' using errcode = '22023'; end if;
    if v_l.quantidade is distinct from (it->>'quantidade_atual')::numeric then raise exception 'QUANTIDADE_MUDOU' using errcode = '40001'; end if;
    update ficha_tecnica set quantidade = v_novo, quantidade_informada = null, updated_at = now() where id = v_l.id;
    insert into catalogo_correcoes (organizacao_id, lote_id, tipo, entidade, entidade_id, antes, depois, justificativa, usuario_nome, usuario_email)
      values (p_org, v_lote, 'quantidade_corrigir', 'ficha_linha', v_l.id, jsonb_build_object('quantidade', v_l.quantidade, 'produto_id', v_l.produto_id),
              jsonb_build_object('quantidade', v_novo), p_justificativa, p_usuario_nome, p_usuario_email);
    insert into produto_historico (organizacao_id, produto_id, alteracao_id, campo, rotulo, valor_anterior, valor_novo, usuario_nome, usuario_email)
      values (p_org, v_l.produto_id, v_lote, 'ficha_composicao', 'Quantidade corrigida (conferência)', v_l.prep || ' — ' || trim_scale(v_l.quantidade), v_l.prep || ' — ' || trim_scale(v_novo), p_usuario_nome, p_usuario_email);
    n := n + 1; v_produtos := array_append(v_produtos, v_l.produto_id);
  end loop;
  return jsonb_build_object('lote_id', v_lote, 'corrigidos', n, 'produtos', to_jsonb(v_produtos));
end $$;

-- Desfaz um lote inteiro. Recusa se alguma linha foi alterada depois, ou se o lote já foi desfeito.
create or replace function fn_reverter_quantidades(p_org uuid, p_lote uuid, p_usuario_nome text, p_usuario_email text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c record; v_l record; v_novo_lote uuid := gen_random_uuid(); n int := 0; v_produtos uuid[] := '{}';
begin
  if exists (select 1 from catalogo_correcoes where organizacao_id = p_org and tipo = 'quantidade_reverter' and depois->>'lote_revertido' = p_lote::text) then
    raise exception 'LOTE_JA_REVERTIDO' using errcode = '22023'; end if;
  for c in select * from catalogo_correcoes where organizacao_id = p_org and lote_id = p_lote and tipo = 'quantidade_corrigir' loop
    select f.id, f.produto_id, f.quantidade into v_l from ficha_tecnica f join produtos p on p.id = f.produto_id and p.organizacao_id = p_org where f.id = c.entidade_id for update of f;
    if not found or v_l.quantidade is distinct from (c.depois->>'quantidade')::numeric then raise exception 'QUANTIDADE_MUDOU' using errcode = '40001'; end if;
    update ficha_tecnica set quantidade = (c.antes->>'quantidade')::numeric, updated_at = now() where id = v_l.id;
    insert into catalogo_correcoes (organizacao_id, lote_id, tipo, entidade, entidade_id, antes, depois, justificativa, usuario_nome, usuario_email)
      values (p_org, v_novo_lote, 'quantidade_reverter', 'ficha_linha', v_l.id, jsonb_build_object('quantidade', v_l.quantidade),
              jsonb_build_object('quantidade', (c.antes->>'quantidade')::numeric, 'lote_revertido', p_lote), 'desfazer correção', p_usuario_nome, p_usuario_email);
    insert into produto_historico (organizacao_id, produto_id, alteracao_id, campo, rotulo, valor_anterior, valor_novo, usuario_nome, usuario_email)
      values (p_org, v_l.produto_id, v_novo_lote, 'ficha_composicao', 'Correção de quantidade desfeita', trim_scale(v_l.quantidade)::text, trim_scale((c.antes->>'quantidade')::numeric)::text, p_usuario_nome, p_usuario_email);
    n := n + 1; v_produtos := array_append(v_produtos, v_l.produto_id);
  end loop;
  if n = 0 then raise exception 'LOTE_NAO_ENCONTRADO' using errcode = '22023'; end if;
  return jsonb_build_object('revertidos', n, 'produtos', to_jsonb(v_produtos));
end $$;

revoke all on function fn_corrigir_quantidades(uuid, jsonb, text, text, text) from public, anon, authenticated;
revoke all on function fn_reverter_quantidades(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function fn_corrigir_quantidades(uuid, jsonb, text, text, text) to service_role;
grant execute on function fn_reverter_quantidades(uuid, uuid, text, text) to service_role;
commit;
