-- 00 — PRÉVIA em produção (SOMENTE LEITURA). Esperado: 38 migrações com a 0038 (o 02 confere nome+hash de todas e RECUSA se não bater);
-- a 0039 ausente; as tabelas e funções da 0039 ausentes; nenhuma concessão com as ações novas.
select (select count(*) from financeiro_v2.fv2_migracao) migracoes,
       (select count(*) from financeiro_v2.fv2_migracao where nome like '0038\_%') tem_0038,
       (select count(*) from financeiro_v2.fv2_migracao where nome = '0039_despesas_compartilhadas.sql') tem_0039,
       (select count(*) from pg_class where relnamespace = 'financeiro_v2'::regnamespace and relname in ('fv2_relacao_compartilhada', 'fv2_cobranca_compartilhada')) tabelas_novas,
       (select count(*) from pg_proc where pronamespace = 'financeiro_v2'::regnamespace and proname in ('fv2_relacao_compartilhada_fato', 'fv2_cobranca_compartilhada_fato', 'fv2_despesa_compartilhada_da_chave')) funcoes_novas,
       (select count(*) from financeiro_v2.fv2_concessao where acoes ?| array['financeiro_v2.configurar_despesa_compartilhada', 'financeiro_v2.registrar_despesa_compartilhada']) concessoes_com_as_acoes,
       (select count(*) from financeiro_v2.fv2_autorizacao_vinculada) autorizacoes_vinculadas;
