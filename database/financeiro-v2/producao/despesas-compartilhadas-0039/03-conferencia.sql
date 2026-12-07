-- 03 — CONFERÊNCIA (somente leitura). Depois do 02: 39 migrações; a 0039 com o hash do Git; as 2 tabelas com RLS ligado e FORÇADO;
-- as ações novas no catálogo; a finalidade DESPESA_COMPARTILHADA aceita. Antes da concessão pela tela: nenhuma concessão com as ações.
select (select count(*) from financeiro_v2.fv2_migracao) migracoes,
       (select bool_and(sha256 = '3882ed58c896c60ed258fef117f015bdf670275db76fef9f903d071ad7948fd0' and sha256_aplicado = '473293e6be42ec1b3a36cce6ec73ea8043c3218464a72e949e0473996be920bb') from financeiro_v2.fv2_migracao where nome = '0039_despesas_compartilhadas.sql') hash_confere,
       (select count(*) from pg_class where relnamespace = 'financeiro_v2'::regnamespace and relname in ('fv2_relacao_compartilhada', 'fv2_cobranca_compartilhada') and relrowsecurity and relforcerowsecurity) tabelas_com_rls,
       (select pg_get_constraintdef(oid) like '%configurar_despesa_compartilhada%' and pg_get_constraintdef(oid) like '%registrar_despesa_compartilhada%' from pg_constraint where conname = 'fv2_concessao_acoes_lista') acoes_no_catalogo,
       (select pg_get_constraintdef(oid) like '%DESPESA_COMPARTILHADA%' from pg_constraint where conname = 'fv2_autorizacao_vinculada_finalidade_check') finalidade_aceita,
       (select count(*) from pg_proc where pronamespace = 'financeiro_v2'::regnamespace and proname in ('fv2_relacao_compartilhada_fato', 'fv2_cobranca_compartilhada_fato', 'fv2_despesa_compartilhada_da_chave')) funcoes_novas,
       (select count(*) from financeiro_v2.fv2_concessao where acoes ?| array['financeiro_v2.configurar_despesa_compartilhada', 'financeiro_v2.registrar_despesa_compartilhada']) concessoes_com_as_acoes,
       (select count(*) from financeiro_v2.fv2_relacao_compartilhada) regras, (select count(*) from financeiro_v2.fv2_cobranca_compartilhada) cobrancas;
