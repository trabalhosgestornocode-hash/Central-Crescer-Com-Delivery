-- Financeiro v2 — concessão técnica do fechamento semanal de entregadores na Subway Saci — Matriz.
-- Autorização do proprietário em 27/11/2026. Executar como postgres, numa ÚNICA transação.
-- Identificadores: ver o relatório de validação por leitura (os de produção são preenchidos no momento da execução).
-- Se já existir concessão desta identidade nesta unidade: confere estado, escopo, identidade e ações EXATAS; diverge ⇒ ERRO, nada é gravado.
begin;
set local search_path = financeiro_v2, pg_catalog, public;
do $$
declare
  v_org  constant uuid := '@ORG@';
  v_uni  constant uuid := '@UNI@';
  v_usr  constant uuid := '@USR@';
  v_exec constant uuid := '@EXEC@';
  v_acoes constant jsonb := '["financeiro_v2.registrar","financeiro_v2.ver"]'::jsonb;
  v_just constant text := 'Identidade técnica exclusiva do fechamento semanal de entregadores próprios na Subway Saci — Matriz (autorização do proprietário em 27/11/2026); só ver e registrar.';
  v_id uuid := gen_random_uuid(); v_agora timestamptz := clock_timestamp();
  v_exist record; v_n int;
begin
  if session_user <> 'postgres' then raise exception 'só o papel postgres executa — nada foi feito'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fv2|' || v_org || '|' || v_uni || '|concessoes', 0));
  if not exists (select 1 from fv2_escopo e where e.organizacao_id = v_org and e.unidade_id = v_uni) then raise exception 'unidade fora dos escopos do financeiro — nada foi feito'; end if;
  if to_regclass('auth.users') is not null then execute 'select count(*) from auth.users where id = any($1)' into v_n using array[v_usr, v_exec]; else v_n := 0; end if;
  if v_n > 0 then raise exception 'identidade técnica ou executor coincide com usuário humano — nada foi feito'; end if;
  -- a identidade técnica só pode existir na unidade com ver+registrar ATIVA, nunca com outras ações
  select count(*) into v_n from fv2_concessao c where c.usuario_id = v_usr and c.unidade_id = v_uni;
  if v_n > 1 then raise exception 'mais de uma concessão desta identidade na unidade — divergência, nada foi feito'; end if;
  select * into v_exist from fv2_concessao c where c.usuario_id = v_usr and c.unidade_id = v_uni;
  if found then
    if v_exist.organizacao_id <> v_org then raise exception 'concessão existente em OUTRA organização (%) — divergência, nada foi feito', v_exist.organizacao_id; end if;
    if v_exist.situacao <> 'ATIVA' then raise exception 'concessão existente não está ATIVA (%) — divergência, nada foi feito', v_exist.situacao; end if;
    if v_exist.acoes is distinct from v_acoes then raise exception 'concessão existente com ações diferentes (%) — divergência, nada foi feito', v_exist.acoes; end if;
    raise notice 'concessão já existe e confere (id %, ATIVA, ver+registrar) — nada a fazer', v_exist.id; return;
  end if;
  insert into fv2_concessao (id, organizacao_id, unidade_id, versao, criado_em, criado_por, atualizado_em, atualizado_por, chave_idempotencia, impressao, extras, usuario_id, acoes, situacao, concedido_por, justificativa)
  values (v_id, v_org, v_uni, 1, v_agora, v_exec, v_agora, v_exec, 'concessao:' || v_usr, null, '{}'::jsonb, v_usr, v_acoes, 'ATIVA', v_exec, v_just);
  insert into fv2_historico (id, organizacao_id, unidade_id, registro_tipo, registro_id, evento, antes, depois, justificativa, usuario_id, em)
  values (gen_random_uuid(), v_org, v_uni, 'CONCESSAO', v_id, 'CRIACAO', null,
          jsonb_build_object('id', v_id, 'organizacaoId', v_org, 'unidadeId', v_uni, 'versao', 1, 'criadoEm', v_agora, 'criadoPor', v_exec, 'atualizadoEm', v_agora, 'atualizadoPor', v_exec,
                             'chaveIdempotencia', 'concessao:' || v_usr, 'impressao', null, 'usuarioId', v_usr, 'acoes', v_acoes, 'situacao', 'ATIVA', 'concedidoPor', v_exec, 'justificativa', v_just),
          v_just, v_exec, v_agora);
  insert into fv2_auditoria_concessao (organizacao_id, unidade_id, concessao_id, usuario_alvo, ator, sessao_id, finalidade, operacao, acoes_antes, acoes_depois, situacao_depois, justificativa)
  values (v_org, v_uni, v_id, v_usr, v_exec, null, 'BOOTSTRAP_INFRAESTRUTURA', 'CONCESSAO', '[]'::jsonb, v_acoes, 'ATIVA', v_just);
  raise notice 'concessão criada: %', v_id;
end $$;
-- Conferência (deve listar Açaí e Subway, ambas ATIVA, exatamente 2 ações):
select organizacao_id, unidade_id, acoes, situacao, concedido_por from fv2_concessao where usuario_id = '@USR@' order by unidade_id;
commit;
