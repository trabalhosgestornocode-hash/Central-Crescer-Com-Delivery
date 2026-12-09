-- 0044 — LEITURA ENTRE ORGANIZAÇÕES POR LOTAÇÃO OPERACIONAL (Colaboradores).
-- Quem tem acesso ao Financeiro de uma unidade vê os colaboradores que TRABALHAM nela (lotação válida), mesmo cadastrados (empregados)
-- em outra organização — SEM acesso, concessão ou segundo fator na organização de origem. A autorização é a da UNIDADE CONSULTADA.
-- Como o banco garante o isolamento:
--   1) fv2_lotacao_externa — índice mínimo "a unidade de origem tem alguém lotado na unidade X" (só ids), mantido por gatilho.
--   2) fv2_abrir_sessao_leitura_lotacao — sessão SÓ DE LEITURA, ≤ 60 s, na unidade de origem, marcada como "leitura por lotação"
--      (fv2_sessao_leitura_lotacao). Exige `ver` ATIVO da pessoa na unidade que CONSULTA (nada na origem) e que a origem tenha gente lotada ali.
--   3) Nessa sessão, fv2_tem_acao concede SÓ `colaboradores_ver`; as tabelas de pessoas só devolvem linhas de quem TEM lotação na unidade
--      que consulta (política restritiva fv2__linha_na_lotacao); financeiro, documentos, prévias do ponto, conexões e auditoria sensível
--      ficam vazios; nenhuma escrita (pode_escrever = false). Auditoria imutável de cada sessão.
-- Nada aqui move, copia ou duplica dados entre empresas.

-- 1) Índice de lotações que apontam para OUTRA unidade.
create table fv2_lotacao_externa (
  origem_organizacao_id uuid not null,
  origem_unidade_id     uuid not null,
  unidade_lotacao_id    uuid not null,
  desde                 timestamptz not null default clock_timestamp(),
  primary key (origem_organizacao_id, origem_unidade_id, unidade_lotacao_id),
  foreign key (origem_organizacao_id, origem_unidade_id) references fv2_escopo,
  check (origem_unidade_id <> unidade_lotacao_id)
);
create index fv2_lotacao_externa_destino on fv2_lotacao_externa (unidade_lotacao_id);
alter table fv2_lotacao_externa enable row level security;
alter table fv2_lotacao_externa force row level security;
-- Só a unidade DESTINO enxerga a linha (para saber de onde vem gente). A escrita é só do gatilho (função do guardião).
create policy fv2_lotacao_externa_ler on fv2_lotacao_externa for select using (unidade_lotacao_id = (select fv2_uni()) and (select fv2_sessao_operacional()));
create policy fv2_lotacao_externa_guardiao on fv2_lotacao_externa to fv2_guardiao using (true) with check (true);
revoke all on fv2_lotacao_externa from public;
grant select on fv2_lotacao_externa to fv2_app;
grant select, insert on fv2_lotacao_externa to fv2_guardiao;

create or replace function fv2__registrar_lotacao_externa() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  if new.unidade_lotacao_id is not null and new.unidade_lotacao_id <> new.unidade_id and new.situacao is distinct from 'CANCELADA' then
    insert into fv2_lotacao_externa (origem_organizacao_id, origem_unidade_id, unidade_lotacao_id)
    values (new.organizacao_id, new.unidade_id, new.unidade_lotacao_id) on conflict do nothing;
  end if;
  return new;
end $$;
alter function fv2__registrar_lotacao_externa() owner to fv2_guardiao;
revoke all on function fv2__registrar_lotacao_externa() from public;
create trigger fv2_lotacao_colaborador_externa after insert or update on fv2_lotacao_colaborador for each row execute function fv2__registrar_lotacao_externa();
-- Lotações já gravadas.
insert into fv2_lotacao_externa (origem_organizacao_id, origem_unidade_id, unidade_lotacao_id)
select distinct l.organizacao_id, l.unidade_id, l.unidade_lotacao_id from fv2_lotacao_colaborador l
 where l.unidade_lotacao_id is not null and l.unidade_lotacao_id <> l.unidade_id and l.situacao is distinct from 'CANCELADA'
   and exists (select 1 from fv2_escopo e where e.organizacao_id = l.organizacao_id and e.unidade_id = l.unidade_id)
on conflict do nothing;

-- 2) Auditoria imutável das leituras entre organizações.
create table fv2_leitura_lotacao_auditoria (
  id                       uuid primary key default gen_random_uuid(),
  sessao_id                uuid not null unique references fv2_sessao_banco (id),
  usuario_id               uuid not null,
  origem_organizacao_id    uuid not null,
  origem_unidade_id        uuid not null,
  consulta_organizacao_id  uuid not null,
  consulta_unidade_id      uuid not null,
  chave                    text not null check (length(chave) between 1 and 300),
  emitida_por              text not null default session_user,
  emitida_em               timestamptz not null default clock_timestamp(),
  expira_em                timestamptz not null,
  check (expira_em > emitida_em and expira_em <= emitida_em + interval '61 seconds'),
  check ((origem_organizacao_id, origem_unidade_id) <> (consulta_organizacao_id, consulta_unidade_id))
);
create function fv2_leitura_lotacao_imutavel() returns trigger language plpgsql as $$
begin
  raise exception 'Financeiro v2: a auditoria da leitura por lotação não se altera.' using errcode = 'FV002';
end $$;
create trigger fv2_leitura_lotacao_sem_delete before delete on fv2_leitura_lotacao_auditoria for each row execute function fv2_proibir_exclusao();
create trigger fv2_leitura_lotacao_sem_update before update on fv2_leitura_lotacao_auditoria for each row execute function fv2_leitura_lotacao_imutavel();
alter table fv2_leitura_lotacao_auditoria enable row level security;
alter table fv2_leitura_lotacao_auditoria force row level security;
-- a unidade que consulta e a de origem enxergam o registro de auditoria (mesmo critério da autorização vinculada); a gravação é só da função.
create policy fv2_leitura_lotacao_ler on fv2_leitura_lotacao_auditoria for select using ((select fv2_sessao_operacional()) and (
  (origem_organizacao_id = (select fv2_org()) and origem_unidade_id = (select fv2_uni()))
  or (consulta_organizacao_id = (select fv2_org()) and consulta_unidade_id = (select fv2_uni()))));
create policy fv2_leitura_lotacao_guardiao on fv2_leitura_lotacao_auditoria to fv2_guardiao using (true) with check (true);
revoke all on fv2_leitura_lotacao_auditoria from public;
grant select on fv2_leitura_lotacao_auditoria to fv2_app;
grant select, insert on fv2_leitura_lotacao_auditoria to fv2_guardiao;

-- 3) Marca da sessão de leitura por lotação (só o guardião grava; a unidade que consulta fica registrada na própria sessão).
create table fv2_sessao_leitura_lotacao (
  sessao_id       uuid primary key references fv2_sessao_banco (id),
  unidade_consulta uuid not null
);
alter table fv2_sessao_leitura_lotacao enable row level security;
alter table fv2_sessao_leitura_lotacao force row level security;
create policy fv2_sessao_leitura_lotacao_guardiao on fv2_sessao_leitura_lotacao to fv2_guardiao using (true) with check (true);
revoke all on fv2_sessao_leitura_lotacao from public;
grant select, insert on fv2_sessao_leitura_lotacao to fv2_guardiao;

-- A sessão corrente é de leitura por lotação? (e para qual unidade consultante)
create or replace function fv2__leitura_lotacao_unidade() returns uuid
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  select l.unidade_consulta from fv2__sessao_vigente() s join fv2_sessao_leitura_lotacao l on l.sessao_id = s.sessao_id where s.finalidade = 'OPERACAO' and not s.pode_escrever
$$;
alter function fv2__leitura_lotacao_unidade() owner to fv2_guardiao;
revoke all on function fv2__leitura_lotacao_unidade() from public;
grant execute on function fv2__leitura_lotacao_unidade() to fv2_app;

-- O guardião (dono das funções de filtro) lê as lotações só para decidir a linha; nenhum outro papel ganha política nova.
create policy fv2_lotacao_colaborador_guardiao_leitura on fv2_lotacao_colaborador for select to fv2_guardiao using (true);
grant select on fv2_lotacao_colaborador to fv2_guardiao;

-- Linha liberada nesta sessão? Fora do modo: sempre. No modo: só quem TEM lotação (não cancelada) na unidade que consulta.
create or replace function fv2__linha_na_lotacao(p_colaborador uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  select case
    when (select fv2__leitura_lotacao_unidade()) is null then true
    else p_colaborador is not null and exists (
      select 1 from fv2__sessao_vigente() s, fv2_lotacao_colaborador lc
       where lc.organizacao_id = s.organizacao_id and lc.unidade_id = s.unidade_id and lc.colaborador_id = p_colaborador
         and lc.unidade_lotacao_id = (select fv2__leitura_lotacao_unidade()) and lc.situacao is distinct from 'CANCELADA')
  end
$$;
alter function fv2__linha_na_lotacao(uuid) owner to fv2_guardiao;
revoke all on function fv2__linha_na_lotacao(uuid) from public;
grant execute on function fv2__linha_na_lotacao(uuid) to fv2_app;

-- Fora do modo de leitura por lotação? (tabelas que NÃO devem aparecer nesse modo)
create or replace function fv2__fora_da_leitura_lotacao() returns boolean
language sql stable as $$ select (select fv2__leitura_lotacao_unidade()) is null $$;
grant execute on function fv2__fora_da_leitura_lotacao() to fv2_app;

-- fv2_tem_acao: além da concessão (como antes, com herança), a sessão de leitura por lotação vale SÓ para `colaboradores_ver`.
create or replace function fv2_tem_acao(p_acoes text[]) returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  select exists (
    select 1
      from fv2__sessao_vigente() s
      join fv2_concessao c on c.organizacao_id = s.organizacao_id and c.unidade_id = s.unidade_id and c.usuario_id = s.usuario_id
     where s.finalidade = 'OPERACAO' and c.situacao = 'ATIVA' and c.acoes ?| fv2__acoes_com_heranca(p_acoes)
       and (s.acoes_autorizadas is null or s.acoes_autorizadas ?| fv2__acoes_com_heranca(p_acoes))
  ) or (
    (select fv2__leitura_lotacao_unidade()) is not null and 'financeiro_v2.colaboradores_ver' = any (p_acoes)
  )
$$;

-- Políticas restritivas de leitura (somam-se às existentes): pessoas só da unidade que consulta; o resto, vazio no modo de leitura.
do $$
declare t record;
begin
  -- tabelas com coluna de colaborador
  for t in select c.table_name as tabela, case when c.table_name = 'fv2_colaborador' then 'id' else 'colaborador_id' end as coluna
             from information_schema.columns c
            where c.table_schema = current_schema() and c.table_name in ('fv2_colaborador', 'fv2_identificador_externo', 'fv2_contrato_colaborador',
                  'fv2_lotacao_colaborador', 'fv2_jornada_prevista', 'fv2_marcacao_ponto', 'fv2_ajuste_ponto', 'fv2_consolidado_horas', 'fv2_ajuste_retroativo',
                  'fv2_beneficio_colaborador', 'fv2_vinculo_empregaticio', 'fv2_evento_colaborador', 'fv2_provisao_salarial', 'fv2_escala_ponto')
              and c.column_name = case when c.table_name = 'fv2_colaborador' then 'id' else 'colaborador_id' end loop
    execute format('create policy %I on %I as restrictive for select to fv2_app using ((select fv2__linha_na_lotacao(%I)))', t.tabela || '_leitura_lotacao', t.tabela, t.coluna);
  end loop;
  -- tabelas que não aparecem no modo de leitura por lotação (prévias do ponto, conexões, consultas sensíveis, exportações, documentos)
  for t in select c.relname as tabela from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = current_schema() and c.relkind = 'r' and c.relname in ('fv2_sincronizacao_ponto', 'fv2_conexao_ponto', 'fv2_consulta_sensivel', 'fv2_exportacao_eventos', 'fv2_documento') loop
    execute format('create policy %I on %I as restrictive for select to fv2_app using ((select fv2__fora_da_leitura_lotacao()))', t.tabela || '_fora_leitura_lotacao', t.tabela);
  end loop;
end $$;

-- 4) Sessão de LEITURA na unidade de origem para quem tem o Financeiro (ver) na unidade que CONSULTA.
create or replace function fv2_abrir_sessao_leitura_lotacao(p_usuario uuid, p_consulta_organizacao uuid, p_consulta_unidade uuid,
  p_origem_organizacao uuid, p_origem_unidade uuid, p_validade_segundos integer, p_chave text)
returns text language plpgsql volatile security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  token text := fv2__novo_token();
  sessao uuid;
  expira timestamptz;
begin
  if p_usuario is null or p_consulta_organizacao is null or p_consulta_unidade is null or p_origem_organizacao is null or p_origem_unidade is null then
    raise exception 'Financeiro v2: leitura por lotação incompleta.' using errcode = '22023';
  end if;
  if p_origem_organizacao = p_consulta_organizacao and p_origem_unidade = p_consulta_unidade then
    raise exception 'Financeiro v2: a leitura por lotação é para OUTRA unidade.' using errcode = '22023';
  end if;
  if coalesce(length(btrim(p_chave)), 0) not between 1 and 300 then
    raise exception 'Financeiro v2: a leitura por lotação exige a chave da consulta.' using errcode = '22023';
  end if;
  if p_validade_segundos is null or p_validade_segundos < 1 or p_validade_segundos > 60 then
    raise exception 'Financeiro v2: a leitura por lotação vale no máximo 60 s.' using errcode = '22023';
  end if;
  if not exists (select 1 from fv2_escopo e where e.organizacao_id = p_origem_organizacao and e.unidade_id = p_origem_unidade)
     or not exists (select 1 from fv2_escopo e where e.organizacao_id = p_consulta_organizacao and e.unidade_id = p_consulta_unidade) then
    raise exception 'Financeiro v2: escopo não configurado.' using errcode = 'FV020';
  end if;
  -- só onde HÁ gente lotada na unidade que consulta (nada de varrer unidades à toa)
  if not exists (select 1 from fv2_lotacao_externa x where x.origem_organizacao_id = p_origem_organizacao and x.origem_unidade_id = p_origem_unidade
                  and x.unidade_lotacao_id = p_consulta_unidade) then
    raise exception 'Financeiro v2: a unidade de origem não tem colaboradores lotados na unidade que consulta.' using errcode = 'FV020';
  end if;
  perform fv2__trava_concessoes(p_consulta_organizacao, p_consulta_unidade, false);
  -- a autorização é a da UNIDADE CONSULTADA: Financeiro (ver) ATIVO da pessoa ali. Nada é exigido na origem.
  if not exists (select 1 from fv2_concessao c where c.organizacao_id = p_consulta_organizacao and c.unidade_id = p_consulta_unidade
                  and c.usuario_id = p_usuario and c.situacao = 'ATIVA' and c.acoes ? 'financeiro_v2.ver') then
    raise exception 'Financeiro v2: a pessoa precisa do Financeiro (ver) na unidade que consulta.' using errcode = 'FV020';
  end if;
  expira := clock_timestamp() + make_interval(secs => p_validade_segundos);
  insert into fv2_sessao_banco (token_hash, usuario_id, organizacao_id, unidade_id, finalidade, pode_escrever, acoes_autorizadas, referencia, expira_em)
  values (sha256(convert_to(token, 'UTF8')), p_usuario, p_origem_organizacao, p_origem_unidade, 'OPERACAO', false,
          '["financeiro_v2.colaboradores_ver"]'::jsonb, left('leitura-lotacao:' || p_chave, 200), expira)
  returning id into sessao;
  insert into fv2_sessao_leitura_lotacao (sessao_id, unidade_consulta) values (sessao, p_consulta_unidade);
  insert into fv2_leitura_lotacao_auditoria (sessao_id, usuario_id, origem_organizacao_id, origem_unidade_id, consulta_organizacao_id, consulta_unidade_id, chave, expira_em)
  values (sessao, p_usuario, p_origem_organizacao, p_origem_unidade, p_consulta_organizacao, p_consulta_unidade, p_chave, expira);
  return token;
end $$;
alter function fv2_abrir_sessao_leitura_lotacao(uuid, uuid, uuid, uuid, uuid, integer, text) owner to fv2_guardiao;
revoke all on function fv2_abrir_sessao_leitura_lotacao(uuid, uuid, uuid, uuid, uuid, integer, text) from public;
grant execute on function fv2_abrir_sessao_leitura_lotacao(uuid, uuid, uuid, uuid, uuid, integer, text) to fv2_autoridade;
