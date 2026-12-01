-- Testes da migration 164 (rodar depois de 157 + 158 + 163 + 164 e dos testes anteriores). Dados sintéticos.
\set ON_ERROR_STOP on
create or replace function t_assert4(cond boolean, msg text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FALHA: %', msg; end if; raise notice 'ok - %', msg; end $$;

select t_assert4((select count(*) from snap_custo s where s.id::text like '22222222%' and abs(fn_custo_produto(s.id) - s.custo) > 1e-12) = 0, '164: custo da franquia idêntico (nada de custo mudou)');

insert into ficha_operacional (produto_id, organizacao_id, tempo_preparo_ativo_min, dificuldade, equipamentos, parametros, etapas)
values ('44444444-0000-4000-8000-0000000000b2', 'c0000000-0000-4000-8000-000000000003', 20, 'media', '{Forno}',
        '[{"nome":"Forno","valor":"180","unidade":"°C"}]', '[{"id":"11111111-1111-4111-8111-111111111111","texto":"Assar"}]');
select t_assert4((select versao from ficha_operacional where produto_id='44444444-0000-4000-8000-0000000000b2') = 1, 'ficha operacional criada na versão 1');

do $$ begin
  begin insert into ficha_operacional (produto_id, organizacao_id) values ('44444444-0000-4000-8000-0000000000b2', 'a0000000-0000-4000-8000-000000000001'); raise exception 'deveria recusar';
  exception when sqlstate '42501' then raise notice 'ok - ficha de produto de OUTRA organização recusada (gatilho)'; when unique_violation then raise notice 'ok - ficha de produto de OUTRA organização recusada (chave)'; end;
  begin update ficha_operacional set organizacao_id='a0000000-0000-4000-8000-000000000001' where produto_id='44444444-0000-4000-8000-0000000000b2'; raise exception 'deveria recusar';
  exception when sqlstate '42501' then raise notice 'ok - mover a ficha para outra organização é recusado'; end;
  begin update ficha_operacional set dificuldade='extrema' where produto_id='44444444-0000-4000-8000-0000000000b2'; raise exception 'deveria recusar';
  exception when check_violation then raise notice 'ok - dificuldade fora da lista recusada'; end;
  begin update ficha_operacional set tempo_coccao_min=-1 where produto_id='44444444-0000-4000-8000-0000000000b2'; raise exception 'deveria recusar';
  exception when check_violation then raise notice 'ok - tempo negativo recusado'; end;
  begin update ficha_operacional set validade_validada_por='Chef' where produto_id='44444444-0000-4000-8000-0000000000b2'; raise exception 'deveria recusar';
  exception when check_violation then raise notice 'ok - verificação de validade exige responsável E data'; end;
  begin update ficha_operacional set etapas='{"x":1}' where produto_id='44444444-0000-4000-8000-0000000000b2'; raise exception 'deveria recusar';
  exception when check_violation then raise notice 'ok - etapas precisam ser uma lista'; end;
end $$;
update ficha_operacional set validade_texto='3 dias', validade_validada_por='Chef', validade_validada_em=now() where produto_id='44444444-0000-4000-8000-0000000000b2';
select t_assert4((select validade_validada_por = 'Chef' from ficha_operacional where produto_id='44444444-0000-4000-8000-0000000000b2'), 'verificação completa aceita');
select t_assert4(not exists (select 1 from information_schema.role_table_grants where table_name='ficha_operacional' and grantee in ('anon','authenticated')), 'ficha_operacional sem grant para anon/authenticated');
select t_assert4((select relrowsecurity from pg_class where relname='ficha_operacional'), 'RLS ligado em ficha_operacional');
