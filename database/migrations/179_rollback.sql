-- Rollback da 179. Recusa se já houver dados gravados pelas funcionalidades novas (apagá-los perderia informação).
begin;
do $$ begin
  if exists (select 1 from produtos where pausado) or exists (select 1 from preco_importacoes)
     or exists (select 1 from precos_peso) or exists (select 1 from cardapio_validacoes) then
    raise exception 'ROLLBACK_179_RECUSADO: existem dados gravados pelas funcionalidades da 179';
  end if;
end $$;
drop function if exists fn_importar_precos(jsonb, text, text, text, text);
drop function if exists fn_definir_disponibilidade(uuid, uuid[], text, text, text);
drop trigger if exists trg_produto_disponibilidade on produtos;
drop function if exists trg_produto_disponibilidade();
drop table if exists cardapio_validacoes, precos_peso_historico, precos_peso, preco_planilha_vinculos, preco_importacoes;
alter table produtos drop column if exists pausado;
commit;
