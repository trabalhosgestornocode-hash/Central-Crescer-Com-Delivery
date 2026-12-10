-- Rollback da 180: volta às regras da 158. Não altera dados (fichas já devolvidas para revisão continuam pendentes).
begin;
drop trigger if exists trg_preparo_homologacao on ficha_operacional;
drop function if exists trg_preparo_invalida_homologacao();
drop function if exists fn_padrao_preparo(ficha_operacional);
drop trigger if exists trg_insumo_aproveitamento_homologacao on insumos;
drop function if exists trg_insumo_aproveitamento_homologacao();
create or replace function trg_produto_invalida_homologacao() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.rendimento is distinct from old.rendimento then
    perform fn_invalida_homologacao(new.id, 'rendimento_alterado');
  elsif new.custo_manual is distinct from old.custo_manual then
    perform fn_invalida_homologacao(new.id, 'custo_manual_alterado');
  end if;
  return null;
end $$;
drop trigger if exists trg_produto_homologacao on produtos;
create trigger trg_produto_homologacao after update of rendimento, custo_manual on produtos
  for each row execute function trg_produto_invalida_homologacao();
commit;
