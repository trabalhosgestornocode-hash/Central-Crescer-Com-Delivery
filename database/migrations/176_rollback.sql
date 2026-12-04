-- Rollback da 176 — Gestão Crescer. Remove SÓ o que a 176 criou. APAGA contratos, parcelas, despesas e histórico da
-- Gestão Crescer: exporte antes se houver dado real.
begin;
drop function if exists public.gc_aplicar_importacao(jsonb, uuid, text);
drop function if exists public.gc_estado_importacao();
drop function if exists public.gc_dados();
drop function if exists public.gc_copiar_despesas(date, date, uuid, text);
drop function if exists public.gc_inserir_parcelas(uuid, jsonb, uuid, text);
drop function if exists public.gc_excluir(text, uuid, int, uuid, text);
drop function if exists public.gc_salvar(text, uuid, jsonb, int, uuid, text);
drop function if exists public.gc_colunas_editaveis(text);
drop function if exists public.gc_tabela(text);
drop table if exists public.gc_historico;
drop table if exists public.gc_conferencias;
drop table if exists public.gc_despesas;
drop table if exists public.gc_parcelas;
drop table if exists public.gc_empresas;
drop table if exists public.gc_contratos;
drop table if exists public.gc_clientes;
drop table if exists public.gc_importacoes;
drop table if exists public.gc_permissoes;
drop function if exists public.gc_somente_insercao();
commit;
