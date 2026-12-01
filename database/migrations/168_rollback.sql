-- Rollback da 168: religa o gatilho legado e remove as funções novas. ATENÇÃO: com a 167 aplicada, religar o gatilho
-- legado faz todo INSERT em vendas_itens falhar (falha fechada). Desfaça a 167 antes, se for voltar ao estado anterior.
begin;
drop function if exists fn_estoque_baixar_venda_item(uuid, uuid, uuid, uuid, text);
drop function if exists fn_estoque_simular_baixa(uuid, uuid, uuid, numeric);
drop function if exists fn_estoque_explodir_produto(uuid, numeric);
alter table vendas_itens enable trigger trg_baixa_estoque_venda;
commit;
