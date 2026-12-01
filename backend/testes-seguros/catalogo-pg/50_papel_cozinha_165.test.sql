-- Testes da migration 165 (perfil COZINHA). Dados sintéticos. Rodar depois de 45_stub_papeis.sql + 165 (aplicada 2x).
\set ON_ERROR_STOP on
create or replace function t_assert5(cond boolean, msg text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FALHA: %', msg; end if; raise notice 'ok - %', msg; end $$;

select t_assert5((select count(*) from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'papel_acesso' and e.enumlabel in ('kitchen', 'kitchen_editor')) = 2, '165: papel_acesso tem kitchen e kitchen_editor');

-- U1 cozinha, U2 cozinha-editor, U3 viewer, U4 papel nulo (herda), U5 exibição — todos na unidade X
insert into usuarios_unidades (usuario_id, unidade_id, papel) values
 ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000aa', 'kitchen'),
 ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000aa', 'kitchen_editor'),
 ('00000000-0000-4000-8000-0000000000c3', '00000000-0000-4000-8000-0000000000aa', 'viewer'),
 ('00000000-0000-4000-8000-0000000000c4', '00000000-0000-4000-8000-0000000000aa', null),
 ('00000000-0000-4000-8000-0000000000c5', '00000000-0000-4000-8000-0000000000aa', 'display_operator');
select t_assert5(true, 'vínculo de UNIDADE aceita kitchen e kitchen_editor');

create or replace function t_unis(uid text) returns int language plpgsql as $$
declare n int; begin perform set_config('teste.uid', uid, true); select count(*) into n from auth_unidade_ids(); return n; end $$;
select t_assert5(t_unis('00000000-0000-4000-8000-0000000000c1') = 0, 'RLS: cozinha NÃO recebe a unidade em auth_unidade_ids()');
select t_assert5(t_unis('00000000-0000-4000-8000-0000000000c2') = 0, 'RLS: cozinha com edição NÃO recebe a unidade');
select t_assert5(t_unis('00000000-0000-4000-8000-0000000000c5') = 0, 'RLS: exibição continua fora');
select t_assert5(t_unis('00000000-0000-4000-8000-0000000000c3') = 1, 'RLS: viewer continua com a unidade');
select t_assert5(t_unis('00000000-0000-4000-8000-0000000000c4') = 1, 'RLS: papel NULO (herda da empresa) continua com a unidade — regressão protegida');

do $$ begin
  begin insert into usuarios_organizacoes (usuario_id, organizacao_id, papel) values ('00000000-0000-4000-8000-0000000000c6', '00000000-0000-4000-8000-0000000000bb', 'kitchen'); raise exception 'deveria recusar';
  exception when check_violation then raise notice 'ok - papel kitchen recusado em vínculo de EMPRESA'; end;
  insert into usuarios_organizacoes (usuario_id, organizacao_id, papel) values ('00000000-0000-4000-8000-0000000000c7', '00000000-0000-4000-8000-0000000000bb', 'viewer');
  begin update usuarios_organizacoes set papel = 'kitchen_editor' where usuario_id = '00000000-0000-4000-8000-0000000000c7'; raise exception 'deveria recusar';
  exception when check_violation then raise notice 'ok - trocar vínculo de empresa para kitchen_editor é recusado'; end;
  update usuarios_organizacoes set papel = 'operations' where usuario_id = '00000000-0000-4000-8000-0000000000c7';
  raise notice 'ok - vínculo de empresa com papéis antigos segue funcionando';
end $$;
select t_assert5(not has_function_privilege('authenticated', 'public.trg_uo_sem_papel_cozinha()', 'execute'), 'função do gatilho sem execute para authenticated');
