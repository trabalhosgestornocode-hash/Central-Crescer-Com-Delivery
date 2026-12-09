-- 0044 — LEITURA ENTRE ORGANIZAÇÕES POR LOTAÇÃO OPERACIONAL (Colaboradores).
-- Quem tem acesso ao Financeiro de uma unidade vê os colaboradores que TRABALHAM nela, mesmo cadastrados (empregados) em outra organização.
-- Sem concessão nova e sem segundo fator por consulta: usa as concessões existentes. O banco confere, ao abrir a sessão, que a MESMA pessoa
-- tem `financeiro_v2.ver` ATIVA nas DUAS unidades (a que consulta e a de origem do cadastro); sem isso nada é aberto (falha fechada).
-- O que é novo:
--   1) fv2_lotacao_externa — índice mínimo "a unidade de origem tem alguém lotado na unidade X" (só ids; sem nomes, sem dados pessoais),
--      mantido por gatilho; visível só para a unidade X. Serve para saber ONDE perguntar (sem varrer todas as unidades).
--   2) fv2_abrir_sessao_leitura_lotacao — sessão SÓ DE LEITURA (pode_escrever = false), ação `financeiro_v2.ver`, validade ≤ 60 s,
--      presa a uma chave, com auditoria imutável (fv2_leitura_lotacao_auditoria).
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

-- 3) Sessão de LEITURA na unidade de origem, para a pessoa que já tem Financeiro nas duas unidades.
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
  perform fv2__trava_concessoes(p_origem_organizacao, p_origem_unidade, false);
  -- as permissões EXISTENTES, nas duas unidades: Financeiro (ver) ativo da MESMA pessoa
  if not exists (select 1 from fv2_concessao c where c.organizacao_id = p_consulta_organizacao and c.unidade_id = p_consulta_unidade
                  and c.usuario_id = p_usuario and c.situacao = 'ATIVA' and c.acoes ? 'financeiro_v2.ver')
     or not exists (select 1 from fv2_concessao c where c.organizacao_id = p_origem_organizacao and c.unidade_id = p_origem_unidade
                  and c.usuario_id = p_usuario and c.situacao = 'ATIVA' and c.acoes ? 'financeiro_v2.ver') then
    raise exception 'Financeiro v2: a pessoa precisa do Financeiro (ver) nas duas unidades.' using errcode = 'FV020';
  end if;
  expira := clock_timestamp() + make_interval(secs => p_validade_segundos);
  insert into fv2_sessao_banco (token_hash, usuario_id, organizacao_id, unidade_id, finalidade, pode_escrever, acoes_autorizadas, referencia, expira_em)
  values (sha256(convert_to(token, 'UTF8')), p_usuario, p_origem_organizacao, p_origem_unidade, 'OPERACAO', false,
          '["financeiro_v2.ver"]'::jsonb, left('leitura-lotacao:' || p_chave, 200), expira)
  returning id into sessao;
  insert into fv2_leitura_lotacao_auditoria (sessao_id, usuario_id, origem_organizacao_id, origem_unidade_id, consulta_organizacao_id, consulta_unidade_id, chave, expira_em)
  values (sessao, p_usuario, p_origem_organizacao, p_origem_unidade, p_consulta_organizacao, p_consulta_unidade, p_chave, expira);
  return token;
end $$;
alter function fv2_abrir_sessao_leitura_lotacao(uuid, uuid, uuid, uuid, uuid, integer, text) owner to fv2_guardiao;
revoke all on function fv2_abrir_sessao_leitura_lotacao(uuid, uuid, uuid, uuid, uuid, integer, text) from public;
grant execute on function fv2_abrir_sessao_leitura_lotacao(uuid, uuid, uuid, uuid, uuid, integer, text) to fv2_autoridade;
