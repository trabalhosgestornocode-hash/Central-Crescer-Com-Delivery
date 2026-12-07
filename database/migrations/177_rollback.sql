-- Desfaz a 177. ATENÇÃO: apaga as colunas novas (pagamentos parciais, tipo/categoria das despesas etc.).
-- Só usar com backup conferido e autorização. As despesas ADMINISTRATIVAS continuariam existindo como despesas comuns.
begin;
set local lock_timeout = '5s';
alter table public.gc_despesas drop constraint if exists fk_gc_despesas_categoria;
alter table public.gc_despesas drop constraint if exists ck_gc_despesas_tipo, drop constraint if exists ck_gc_despesas_recorrencia,
  drop constraint if exists ck_gc_despesas_textos, drop constraint if exists ck_gc_despesas_cancelamento;
drop index if exists public.idx_gc_despesas_tipo;
alter table public.gc_despesas drop column if exists tipo, drop column if exists categoria, drop column if exists vencimento,
  drop column if exists data_pagamento, drop column if exists fornecedor, drop column if exists recorrencia,
  drop column if exists comprovante, drop column if exists cancelada_em, drop column if exists motivo_cancelamento;
alter table public.gc_parcelas drop constraint if exists ck_gc_parcelas_valor_pago, drop column if exists valor_pago;
drop table if exists public.gc_categorias;
-- Funções voltam à versão da 176: reaplicar os blocos gc_tabela, gc_colunas_editaveis, gc_copiar_despesas e gc_dados
-- de database/migrations/176_gestao_crescer.sql (o histórico com entidade 'categoria' é mantido; o check abaixo o aceita).
commit;
