-- Rollback da 166 — restaura EXATAMENTE as permissões anteriores, a partir do backup tirado antes da aplicação
-- (backup_seg166.permissoes: tabela, papel, privilegio; backup_seg166.funcoes: funcao, papel).
-- ATENÇÃO: reabre o acesso direto de anon/authenticated. Só usar se um consumidor legítimo (não encontrado na
-- investigação de 01/12) quebrar, e avaliando antes os dados gravados nesse intervalo.
do $$ declare r record; begin
  if to_regclass('backup_seg166.permissoes') is null then
    raise exception '166_rollback: backup_seg166.permissoes não existe — nada a restaurar com segurança';
  end if;
  for r in select tabela, papel, privilegio from backup_seg166.permissoes where papel in ('anon','authenticated','PUBLIC') loop
    execute format('grant %s on table public.%I to %s', r.privilegio, r.tabela, case r.papel when 'PUBLIC' then 'public' else quote_ident(r.papel) end);
  end loop;
  for r in select papel from backup_seg166.funcoes where funcao = 'fn_baixa_estoque_venda' and papel in ('anon','authenticated','PUBLIC') loop
    execute format('grant execute on function public.fn_baixa_estoque_venda() to %s', case r.papel when 'PUBLIC' then 'public' else quote_ident(r.papel) end);
  end loop;
end $$;
