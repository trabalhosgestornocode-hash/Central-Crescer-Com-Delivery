-- 180 — Homologação: o que devolve a ficha para revisão.
--
-- Já devolviam (158): qualquer mudança na composição (ficha_tecnica) e no rendimento.
-- Passam a devolver: unidade do rendimento, fator de correção/aproveitamento do insumo usado e mudança no padrão
-- operacional de preparo (tempos, equipamentos, parâmetros, etapas e montagem — foto, observações, armazenamento,
-- validade e alérgenos NÃO).
-- Deixa de devolver: custo (custo_manual é custo, não receita). Preço, condições, categoria, foto e disponibilidade
-- nunca devolveram. Nenhum dado existente é alterado. Rollback: 180_rollback.sql.

begin;
set local lock_timeout = '5s';

create or replace function trg_produto_invalida_homologacao() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.rendimento is distinct from old.rendimento then
    perform fn_invalida_homologacao(new.id, 'rendimento_alterado');
  elsif new.unidade_rendimento is distinct from old.unidade_rendimento then
    perform fn_invalida_homologacao(new.id, 'rendimento_alterado');
  end if;
  return null;
end $$;
drop trigger if exists trg_produto_homologacao on produtos;
create trigger trg_produto_homologacao after update of rendimento, unidade_rendimento on produtos
  for each row execute function trg_produto_invalida_homologacao();

create or replace function trg_insumo_aproveitamento_homologacao() returns trigger
language plpgsql set search_path = public as $$
declare r record;
begin
  if coalesce(new.fator_correcao, 1) is distinct from coalesce(old.fator_correcao, 1)
     or new.aproveitamento_pct is distinct from old.aproveitamento_pct then
    for r in select distinct produto_id from ficha_tecnica where insumo_id = new.id and ativo loop
      perform fn_invalida_homologacao(r.produto_id, 'aproveitamento_alterado');
    end loop;
  end if;
  return null;
end $$;
drop trigger if exists trg_insumo_aproveitamento_homologacao on insumos;
create trigger trg_insumo_aproveitamento_homologacao after update of fator_correcao, aproveitamento_pct on insumos
  for each row execute function trg_insumo_aproveitamento_homologacao();

-- Padrão operacional: compara só o que define o PREPARO (a foto de cada etapa é ignorada).
create or replace function fn_padrao_preparo(f ficha_operacional) returns jsonb
language sql immutable set search_path = public as $$
  select jsonb_build_object(
    'tempos', jsonb_build_array(f.tempo_preparo_ativo_min, f.tempo_descanso_min, f.tempo_coccao_min),
    'equipamentos', to_jsonb(coalesce(f.equipamentos, '{}')), 'parametros', coalesce(f.parametros, '[]'::jsonb),
    'etapas', coalesce((select jsonb_agg(e - 'foto' - 'id' order by n) from jsonb_array_elements(coalesce(f.etapas, '[]'::jsonb)) with ordinality x(e, n)), '[]'::jsonb),
    'montagem', nullif(trim(coalesce(f.padrao_montagem, '')), ''))
$$;

create or replace function trg_preparo_invalida_homologacao() returns trigger
language plpgsql set search_path = public as $$
declare v_vazio constant jsonb := '{"tempos":[null,null,null],"equipamentos":[],"parametros":[],"etapas":[],"montagem":null}';
begin
  if fn_padrao_preparo(new) is distinct from (case when tg_op = 'INSERT' then v_vazio else fn_padrao_preparo(old) end) then
    perform fn_invalida_homologacao(new.produto_id, 'preparo_alterado');
  end if;
  return null;
end $$;
drop trigger if exists trg_preparo_homologacao on ficha_operacional;
create trigger trg_preparo_homologacao after insert or update on ficha_operacional
  for each row execute function trg_preparo_invalida_homologacao();

commit;
