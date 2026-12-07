-- 178 — GESTÃO CRESCER 2.1: forma de pagamento da despesa (texto livre curto: PIX, boleto, cartão, transferência...).
-- Só ACRESCENTA uma coluna nula e a inclui nas colunas editáveis. Nenhum dado existente é alterado.
begin;
set local lock_timeout = '5s';

alter table public.gc_despesas add column if not exists forma_pagamento text;
do $$ begin
  alter table public.gc_despesas add constraint ck_gc_despesas_forma_pagamento check (forma_pagamento is null or length(forma_pagamento) <= 60);
exception when duplicate_object then null; end $$;

create or replace function public.gc_colunas_editaveis(p_entidade text) returns text[] language sql immutable as $$
  select case p_entidade
    when 'cliente' then array['nome', 'observacao']
    when 'contrato' then array['cliente_id', 'descricao', 'data_contrato', 'qtd_lojas', 'valor_contratado', 'observacao']
    when 'empresa' then array['contrato_id', 'razao_social', 'cnpj', 'observacao', 'ordem']
    when 'parcela' then array['empresa_id', 'numero', 'total', 'vencimento', 'vencimento_texto', 'valor', 'situacao', 'data_pagamento', 'data_pagamento_deduzida', 'observacao', 'valor_pago']
    when 'despesa' then array['mes', 'descricao', 'valor_estimado', 'valor_pago', 'situacao', 'observacao',
      'tipo', 'categoria', 'vencimento', 'data_pagamento', 'fornecedor', 'recorrencia', 'comprovante', 'cancelada_em', 'motivo_cancelamento',
      'forma_pagamento']
    when 'conferencia' then array['status', 'observacao']
    when 'categoria' then array['chave', 'rotulo', 'grupo_dre', 'ordem', 'ativo'] end
$$;
revoke all on function public.gc_colunas_editaveis(text) from public, anon, authenticated;
grant execute on function public.gc_colunas_editaveis(text) to service_role;

commit;
