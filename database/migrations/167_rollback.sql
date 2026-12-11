-- Rollback da 167. RECUSA se houver qualquer dado de estoque novo (lançamentos, inventários, locais, configuração).
-- Desfazer antes a 170, a 169 (se aplicadas) e a 168 (religar o gatilho só DEPOIS deste rollback).
-- Os valores novos do enum tipo_movimentacao não são removidos (o PostgreSQL não remove valor de enum); ficam sem uso.
-- Os privilégios amplos antigos (anon/authenticated com tudo) NÃO são restaurados de propósito: eram o achado de
-- segurança. Para restaurar literalmente, ver o bloco comentado ao final.
begin;
do $$ begin
  if exists (select 1 from movimentacoes_estoque) or exists (select 1 from estoque) or exists (select 1 from inventarios)
     or exists (select 1 from locais_estoque) or exists (select 1 from estoque_config) then
    raise exception 'ROLLBACK_167_RECUSADO: há dados de estoque; exporte e limpe antes';
  end if;
  if to_regclass('public.estoque_fechamentos') is not null then raise exception 'ROLLBACK_167_RECUSADO: desfaça a 170 antes'; end if;
end $$;
drop function if exists fn_estoque_conciliar(uuid, uuid);
drop function if exists fn_inventario_cancelar(uuid, uuid, text);
drop function if exists fn_inventario_aprovar(uuid, uuid, integer, boolean, text, uuid, text);
drop function if exists fn_inventario_pedir_recontagem(uuid, uuid, uuid[], text);
drop function if exists fn_inventario_enviar_revisao(uuid, uuid, integer);
drop function if exists fn_inventario_contar(uuid, uuid, uuid, numeric, text, boolean, numeric, uuid, text);
drop function if exists fn_inventario_criar(uuid, uuid, text, jsonb, boolean, text, uuid, text);
drop function if exists fn_estoque_estornar(uuid, uuid, text, text, uuid, text);
drop function if exists fn_estoque_transferir(uuid, uuid, uuid, uuid, uuid, numeric, text, timestamptz, text, text, uuid, text);
drop function if exists fn_estoque_movimentar(uuid, uuid, uuid, uuid, text, numeric, text, numeric, timestamptz, text, text, text, uuid, text, text, uuid, uuid, text, uuid);
drop function if exists fn_estoque_ativar(uuid, uuid, jsonb, text);
drop table if exists inventario_itens;
drop table if exists inventarios;
drop trigger if exists trg_mov_estoque_imutavel on movimentacoes_estoque;
drop trigger if exists trg_mov_estoque_sem_truncate on movimentacoes_estoque;
drop function if exists trg_mov_estoque_imutavel();
drop index if exists uq_mov_chave; drop index if exists uq_mov_um_estorno; drop index if exists ix_mov_unidade_insumo_seq; drop index if exists ix_mov_unidade_evento;
alter table movimentacoes_estoque drop constraint if exists mov_quantidade_nao_zero, drop constraint if exists mov_custo_nao_negativo,
  drop constraint if exists mov_origem_valida, drop constraint if exists mov_estorno_coerente, drop constraint if exists mov_chave_tamanho;
alter table movimentacoes_estoque drop column if exists organizacao_id, drop column if exists local_id, drop column if exists unidade_medida,
  drop column if exists quantidade_informada, drop column if exists unidade_informada, drop column if exists custo_total,
  drop column if exists saldo_anterior, drop column if exists saldo_local_apos, drop column if exists custo_medio_anterior,
  drop column if exists custo_medio_posterior, drop column if exists origem, drop column if exists responsavel_nome,
  drop column if exists data_evento, drop column if exists justificativa, drop column if exists chave_idempotencia,
  drop column if exists estorno_de, drop column if exists fornecedor_id, drop column if exists documento, drop column if exists seq;
alter table movimentacoes_estoque alter column saldo_apos drop not null;
drop table if exists estoque_local;
alter table estoque drop column if exists organizacao_id, drop column if exists unidade_medida, drop column if exists custo_medio,
  drop column if exists custo_pendente, drop column if exists versao, drop column if exists ultima_movimentacao_id;
drop table if exists locais_estoque;
drop table if exists estoque_config;
drop function if exists fn_estoque_checar_unidade(uuid, uuid);
drop function if exists fn_estoque_converter(numeric, text, text);
drop index if exists uq_fornecedores_cnpj; drop index if exists uq_fornecedores_fv2;
alter table fornecedores drop column if exists cnpj_normalizado, drop column if exists fv2_contraparte_id;
do $$ begin
  if to_regclass('public.modulos') is not null then
    if to_regclass('public.unidade_modulos') is not null then delete from unidade_modulos where modulo_id = 'inventory_v2'; end if;
    if to_regclass('public.organizacao_modulos') is not null then delete from organizacao_modulos where modulo_id = 'inventory_v2'; end if;
    delete from modulos where id = 'inventory_v2';
  end if;
end $$;
-- Restauração LITERAL dos privilégios antigos (não recomendada):
-- grant all on estoque, movimentacoes_estoque, lotes to anon, authenticated;
commit;
