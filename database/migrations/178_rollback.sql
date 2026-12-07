-- Desfaz a 178 (volta gc_colunas_editaveis ao da 177 e remove a coluna). Reverter o código ANTES.
begin;
create or replace function public.gc_colunas_editaveis(p_entidade text) returns text[] language sql immutable as $$
  select case p_entidade
    when 'cliente' then array['nome', 'observacao']
    when 'contrato' then array['cliente_id', 'descricao', 'data_contrato', 'qtd_lojas', 'valor_contratado', 'observacao']
    when 'empresa' then array['contrato_id', 'razao_social', 'cnpj', 'observacao', 'ordem']
    when 'parcela' then array['empresa_id', 'numero', 'total', 'vencimento', 'vencimento_texto', 'valor', 'situacao', 'data_pagamento', 'data_pagamento_deduzida', 'observacao', 'valor_pago']
    when 'despesa' then array['mes', 'descricao', 'valor_estimado', 'valor_pago', 'situacao', 'observacao',
      'tipo', 'categoria', 'vencimento', 'data_pagamento', 'fornecedor', 'recorrencia', 'comprovante', 'cancelada_em', 'motivo_cancelamento']
    when 'conferencia' then array['status', 'observacao']
    when 'categoria' then array['chave', 'rotulo', 'grupo_dre', 'ordem', 'ativo'] end
$$;
alter table public.gc_despesas drop constraint if exists ck_gc_despesas_forma_pagamento;
alter table public.gc_despesas drop column if exists forma_pagamento;
commit;
