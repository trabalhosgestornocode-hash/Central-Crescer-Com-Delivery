-- Financeiro v2 — ATUALIZAÇÃO do schema financeiro_v2 (gerado por backend/scripts/fv2/pacoteProducao.mjs; NÃO editar à mão).
-- Aplicar como `postgres` (não superusuário), numa ÚNICA transação, só com autorização específica. Qualquer falha desfaz tudo.
-- Já instaladas (conferidas por nome e hash): 0001_fundacao.sql, 0002_importacoes.sql, 0003_concessoes.sql, 0004_formacao.sql, 0005_composicao_venda.sql, 0006_tesouraria.sql, 0007_saldo_referencia.sql, 0008_conferencias_indices.sql, 0009_configuracoes_fechamento.sql, 0010_auditoria_posicao_posterior.sql, 0011_sessao_banco_e_concessoes.sql, 0012_permissao_por_acao.sql, 0013_acoes_granulares.sql, 0014_reclassificacao.sql, 0015_indices_carga_por_competencia.sql, 0016_envio_de_evidencias.sql, 0017_indices_seletivos.sql, 0018_fechamento_ressalvas_baixa_extrato.sql, 0019_com_pendencias_sem_contorno.sql, 0020_baixa_antecipada.sql, 0021_liberacao_por_unidade.sql, 0022_abertura_da_unidade.sql, 0023_administracao_corporativa.sql, 0024_canais_e_operadoras.sql, 0025_fechamento_manual_caixa.sql, 0026_entregadores_proprios.sql, 0027_bloqueio_automacao_definer.sql, 0028_leitor_mova.sql, 0029_pagamento_por_comprovante.sql, 0030_registrar_obrigacao_documental.sql, 0031_registrar_juros_no_pagamento.sql, 0032_prestar_sangria.sql, 0033_registrar_conta_parcelada.sql, 0034_operacoes_entre_empresas.sql, 0035_registrar_emprestimo.sql, 0036_corrigir_conta_a_pagar.sql, 0037_operacoes_de_conta_a_pagar.sql, 0038_caixa_fisico_envelopes_cofre.sql, 0039_despesas_compartilhadas.sql, 0040_colaboradores.sql, 0041_colaboradores_gestao_salarial.sql, 0042_colaboradores_ponto_avanteone.sql, 0043_colaboradores_heranca_financeiro.sql, 0044_leitura_por_lotacao.sql, 0045_escala_gestao.sql, 0046_config_beneficio.sql
-- Novas: 0047_interempresas_no_extrato.sql

do $$ declare n int; begin
  if not exists (select 1 from pg_namespace where nspname = 'financeiro_v2') then raise exception 'FV2 atualização: schema financeiro_v2 não existe — nada foi feito'; end if;
  if (select rolsuper from pg_roles where rolname = current_user) then raise exception 'FV2 atualização: não aplicar como superusuário'; end if;
  if exists (select 1 from pg_publication where puballtables) then raise exception 'FV2 atualização: existe publicação FOR ALL TABLES — nada foi feito'; end if;
  select count(*) into n from financeiro_v2.fv2_migracao;
  if n <> 46 then raise exception 'FV2 atualização: % migrações registradas (esperado 46) — nada foi feito', n; end if;
  select count(*) into n from financeiro_v2.fv2_migracao m join (values ('0001_fundacao.sql', 'ef5d9f835541d6fce2807109be1a5737813084bd94130f9714e5105b0e361427'), ('0002_importacoes.sql', 'd49d3b6bd531bf2d031e86a0ca0245a28632a6fa177017bcd4ff9433807c088a'), ('0003_concessoes.sql', 'a6e58f09056935eb2414f5d2119433e92e9919930eb88eb0e16acbd4bd076ec9'), ('0004_formacao.sql', 'ce5b6ecf822b69f86a4a6cd190d6dcad52c59ad33a0df0f07b398e9dd3d5b9bf'), ('0005_composicao_venda.sql', '8dbbc4296a95cc46648a38fb69ae407d5a41efdf5d1ced2c96c7f5bd408472d8'), ('0006_tesouraria.sql', 'f4170c545e077e9d44fcd03bb21aa0c3712ec0c154e5e54ef6bcc53d5a0232a8'), ('0007_saldo_referencia.sql', 'e27550c85b6b1d5195e1986e750aa944b64372e1690c8ab9481a634b48e6e21a'), ('0008_conferencias_indices.sql', '25042551aa6730531d8ce9a460ab64660ef95e8f71da4fb2228a53e8279c22e9'), ('0009_configuracoes_fechamento.sql', '7d986399161f897288d31772d6774f586c86ab29366e4dd4a330990fcc5e7e05'), ('0010_auditoria_posicao_posterior.sql', '45714c799f03d562136b1038b6a91809bd0414adc71a5fd2541784f2af4cf7f6'), ('0011_sessao_banco_e_concessoes.sql', 'f89aba0ad79f4bef458751ed0468d85f7bc9d850872a905e3ffb1a2cb2610c5d'), ('0012_permissao_por_acao.sql', 'cd0f8f8e3e2d05beaef02a7832ffd32765f5aa9ed1067208239c8f3b430f6fa2'), ('0013_acoes_granulares.sql', '23482b0a571c0f212470443dc1eae001c67dd70b3e4bb4aed96d5b2b489b22cc'), ('0014_reclassificacao.sql', '598cd8c434a5987747a58f64010a84642747b22a42ff54453f666924f5323e68'), ('0015_indices_carga_por_competencia.sql', '314227f5309c2bf0917d27d39b4dac8b31a1aa249220fdfee041f0721db1976a'), ('0016_envio_de_evidencias.sql', '161206c52160277c846fe32a8de0908bf177357561945df19ff73b3ae766a918'), ('0017_indices_seletivos.sql', '01666ecf61be707c262bde5867dce5380595d9a81a4226f5778e862d4ecf1926'), ('0018_fechamento_ressalvas_baixa_extrato.sql', '7a312af6949f039bb6ec7a21e8488f06eaf7dad7756a618e995334448daeaeec'), ('0019_com_pendencias_sem_contorno.sql', 'ca7d6fd943a640ce83afa8d96f79b70e6662e62d86fc5cb8bfaca05f49a629e1'), ('0020_baixa_antecipada.sql', '719f956225b03eb1a40b4a97c53a1803517bf5bd8e927ab3ffda10c4b54d3254'), ('0021_liberacao_por_unidade.sql', 'b24ed9c2e8f18e4f881f76d3e7e7f3d2bb3eec24637c1a40189e75073c1a4b64'), ('0022_abertura_da_unidade.sql', '43de10df4e73e9d53ecd01cc2607dd2629f8ec665a4fd2ca865ffcd819394a21'), ('0023_administracao_corporativa.sql', 'ddc2d8b28694ea3b982114e879474e16d5041277d1f2b6f5653f48768e47ca23'), ('0024_canais_e_operadoras.sql', '06d24fc401594af33601efceee76a0945059eb10bb8c729ef0b5c5ba185a7a59'), ('0025_fechamento_manual_caixa.sql', 'ffb42c1db5a02ba97eaeaf8c0047d4efbcc4568476f7907eda633b2d261135a2'), ('0026_entregadores_proprios.sql', '787d09876c61debe4c1d600862b80b482d7034a37c845596862383ee5d796312'), ('0027_bloqueio_automacao_definer.sql', '957abaa956fbb97a0b39f4549e43647e798ba8badc268955713f40b97332f25e'), ('0028_leitor_mova.sql', '760ac6416ee6b357c2a55edf92a894e89aa0da151435bf06450ccc2813b40b6b'), ('0029_pagamento_por_comprovante.sql', '9d071a32523aaa71ab1f9792cb4d002ba34222bafcb4814c8108a621113ab679'), ('0030_registrar_obrigacao_documental.sql', '2d39204d2d2de6f3806266e1ab2c1c45129ce62d61b3b8ec91a0f54574a83e09'), ('0031_registrar_juros_no_pagamento.sql', '7deef8e2183cb59df0bce45fa8a30d0d7edc5bb7f135ce3ecd9388de22e93e1b'), ('0032_prestar_sangria.sql', '144ef8570397022abe8fcc3d49249d821bb36a726830e06395328a59815106e8'), ('0033_registrar_conta_parcelada.sql', '6182191b1090739bf7ee2e1305a71ec347ad291bfbd8e80008b931844f63f7bc'), ('0034_operacoes_entre_empresas.sql', 'd2ee48024db6ec4f4163718a08b5306468673f9ac234af40663c3f5bc558ac92'), ('0035_registrar_emprestimo.sql', '3a02c8fa1079abe762a1267027c0ff36cf9478b03b69358dfec49d525b982509'), ('0036_corrigir_conta_a_pagar.sql', 'dd66132c67499b31a025ba6cb3b1b3b16509cbc4192a55c5649ec2fb69b7cf7a'), ('0037_operacoes_de_conta_a_pagar.sql', 'd35d12cca2c55001cdf8925cc640bcfaee8a94e02b92ba008e799150d1255e44'), ('0038_caixa_fisico_envelopes_cofre.sql', '3ce502eb051a91a802c40434caed095ec52915aa38cb2259f1634e5ad3172db9'), ('0039_despesas_compartilhadas.sql', '3882ed58c896c60ed258fef117f015bdf670275db76fef9f903d071ad7948fd0'), ('0040_colaboradores.sql', 'a86c5490ebfaabbf39e6ca9437aeaaa30f5fffc158a2dc402f6d06934c238a14'), ('0041_colaboradores_gestao_salarial.sql', '3281e517e1b08b9ffbb1ed2147362459a6bfef9aa8b9fc46ebf08acbb92cdf4e'), ('0042_colaboradores_ponto_avanteone.sql', '78ed51bf6e84568701c6d421e874c4f656414db05cbc35669cd4c342441aa2a5'), ('0043_colaboradores_heranca_financeiro.sql', '077cd732fa38bd0309287439ddf1a0c5daa9c7137255aa905514d0d0467ccbb1'), ('0044_leitura_por_lotacao.sql', 'f243e70c2cd8ada759c791f031cd1a3d2c76d026651e53ed2fa3ce27816039f7'), ('0045_escala_gestao.sql', '6978fc53404d33fe44e7b6be4700e5d8f1eb32642a7ecc348d5846ced625b905'), ('0046_config_beneficio.sql', '03dd30ebc0ed13175fc85106b4d71a63c47d94c8aa0361657c406d118ce568c4')) v(nome, sha) on v.nome = m.nome and v.sha = m.sha256;
  if n <> 46 then raise exception 'FV2 atualização: migrações instaladas diferem do Git (nome/hash) — nada foi feito'; end if;
end $$;
set local search_path = financeiro_v2, pg_catalog;

-- ------------------------------------------------------------------------- 0047_interempresas_no_extrato.sql (arquivo ba28688d8157ee1f55580f807bb5d1f53019da2e2f0f68835dc36d7e4cbaab41)
grant fv2_guardiao to current_user; grant create on schema financeiro_v2 to fv2_guardiao;
-- Financeiro v2 — migração 0047: INTEREMPRESAS NO EXTRATO (10/12/2026)
-- Um movimento do extrato (a saída de quem pagou pela outra empresa, a saída de quem devolveu, a entrada de quem recebeu o
-- reembolso) passa a poder ser CONSUMIDO por uma operação entre empresas, sem liquidação: o valor consumido fica em
-- extras.entreEmpresasCentavos e entra no alocado. Assim o movimento fica conciliado e indisponível para baixar outra conta,
-- virar despesa ou receita — o mesmo pagamento nunca conta duas vezes.
-- Nada de coluna nova (o código anterior continua idêntico); nenhuma linha existente muda (todas têm 0). Reversão: reversao0047.
-- Regras no BANCO:
--   * alocado = liquidações válidas + entreEmpresasCentavos (a conferência existente passa a somar as duas partes);
--   * entreEmpresasCentavos nasce 0, só AUMENTA (nunca é desfeito por atalho) e cada aumento sobe o alocado no mesmo valor;
--   * quem tem SÓ a ação estreita registrar_intercompany pode alterar o movimento apenas nesse ponto (alocado + extras.entreEmpresasCentavos);
--   * a sessão VINCULADA (autorização de 120 s presa a UMA chave) passa a cobrir também os itens da própria chave (`chave#item`: pagamento
--     agrupado e ressarcimento em lote) e as ligações com o extrato feitas no MESMO pedido (só extras de ligação que carregam a chave).
--     Nada além disso: outra chave, liquidação sem chave, troca da saída ligada ou qualquer outro campo continuam recusados.

create or replace function fv2_entre_empresas_do_movimento(e jsonb) returns bigint language sql immutable as $$
  select coalesce(nullif(e->>'entreEmpresasCentavos', '')::bigint, 0)
$$;

create or replace function fv2_conferir_movimentacao(p_org uuid, p_uni uuid, p_id uuid) returns void language plpgsql as $$
declare
  v_alocado bigint;
  v_entre   bigint;
  v_soma    bigint;
begin
  select alocado_centavos, fv2_entre_empresas_do_movimento(extras) into v_alocado, v_entre from fv2_movimentacao where organizacao_id = p_org and unidade_id = p_uni and id = p_id;
  if not found then
    raise exception 'Financeiro v2: movimentação inexistente neste escopo.' using errcode = 'FV006';
  end if;
  select coalesce(sum(valor_centavos - estornado_centavos), 0) into v_soma from fv2_liquidacao
   where organizacao_id = p_org and unidade_id = p_uni and movimentacao_id = p_id;
  if v_alocado <> v_soma + v_entre then
    raise exception 'Financeiro v2: o valor alocado da movimentação não fecha com suas liquidações.' using errcode = 'FV007';
  end if;
end $$;

create or replace function fv2_movimentacao_entre_empresas() returns trigger language plpgsql as $$
declare
  v_antes bigint := case when tg_op = 'UPDATE' then fv2_entre_empresas_do_movimento(old.extras) else 0 end;
  v_depois bigint := fv2_entre_empresas_do_movimento(new.extras);
begin
  if v_depois < 0 then
    raise exception 'Financeiro v2: valor entre empresas do movimento inválido.' using errcode = '23514';
  end if;
  if tg_op = 'INSERT' then
    if v_depois <> 0 then
      raise exception 'Financeiro v2: movimento nasce sem consumo entre empresas.' using errcode = '42501';
    end if;
    return new;
  end if;
  if v_depois < v_antes then
    raise exception 'Financeiro v2: o consumo entre empresas do movimento não é desfeito por atalho.' using errcode = '42501';
  end if;
  if v_depois <> v_antes and (new.alocado_centavos - old.alocado_centavos) <> (v_depois - v_antes) then
    raise exception 'Financeiro v2: o consumo entre empresas sobe o alocado no mesmo valor.' using errcode = '42501';
  end if;
  if fv2_so_intercompany() then
    if (to_jsonb(old) - array['versao', 'atualizado_em', 'atualizado_por', 'alocado_centavos', 'extras']) is distinct from (to_jsonb(new) - array['versao', 'atualizado_em', 'atualizado_por', 'alocado_centavos', 'extras'])
       or (old.extras - 'entreEmpresasCentavos') is distinct from (new.extras - 'entreEmpresasCentavos')
       or v_depois <= v_antes then
      raise exception 'Financeiro v2: a operação entre empresas só consome o movimento do extrato (nada mais muda).' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger fv2_movimentacao_entre_empresas before insert or update on fv2_movimentacao for each row execute function fv2_movimentacao_entre_empresas();

-- Política: a ação estreita alcança e grava a POSIÇÃO do movimento (o gatilho acima limita ao consumo entre empresas).
do $$
declare
  r record;
  expr text;
begin
  for r in select * from (values ('fv2_movimentacao', 'fv2_movimentacao_alterar', 'using'), ('fv2_movimentacao', 'fv2_movimentacao_alterar', 'check')) as v(tabela, politica, parte) loop
    select case when r.parte = 'using' then pg_get_expr(p.polqual, p.polrelid) else pg_get_expr(p.polwithcheck, p.polrelid) end into expr
      from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace ns on ns.oid = c.relnamespace
     where ns.nspname = current_schema() and c.relname = r.tabela and p.polname = r.politica;
    if expr is null then
      raise exception 'Financeiro v2 0047: política %.% (%) não encontrada.', r.tabela, r.politica, r.parte;
    end if;
    execute format('alter policy %I on %I %s ((%s) or (select fv2_tem_acao(array[%L])))', r.politica, r.tabela,
      case when r.parte = 'using' then 'using' else 'with check' end, expr, 'financeiro_v2.registrar_intercompany');
  end loop;
end $$;

-- Sessão vinculada: a chave cobre o próprio registro, os itens `chave#…` e as ligações com o extrato do mesmo pedido.
create or replace function fv2_intercompany_da_chave() returns trigger language plpgsql as $$
declare
  ch text := fv2__chave_vinculada();
  livres text[] := array['versao', 'atualizado_em', 'atualizado_por', 'extras'];
  ligacoes text[] := array['movimentosDoReembolso', 'divergencias', 'saidaDoGrupo'];
  ultima jsonb;
  da_chave boolean;
begin
  if ch is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.chave_idempotencia in ('intercompany:' || ch || ':DEVEDORA', 'intercompany:' || ch || ':CREDORA')
       or (starts_with(new.chave_idempotencia, 'intercompany:' || ch || '#')
           and (right(new.chave_idempotencia, 9) = ':DEVEDORA' or right(new.chave_idempotencia, 8) = ':CREDORA')) then
      return new;
    end if;
    raise exception 'Financeiro v2: a autorização vinculada não cobre esta operação entre empresas.' using errcode = '42501';
  end if;
  if new.movimentacao_id is distinct from old.movimentacao_id then
    raise exception 'Financeiro v2: a autorização vinculada só registra o reembolso da sua chave.' using errcode = '42501';
  end if;
  -- (1) ressarcimento: exatamente uma liquidação nova, da chave ou de um item do lote dela
  if jsonb_array_length(new.liquidacoes) = jsonb_array_length(old.liquidacoes) + 1 then
    ultima := new.liquidacoes -> (jsonb_array_length(new.liquidacoes) - 1);
    if ultima->>'chave' = ch or starts_with(coalesce(ultima->>'chave', ''), ch || '#') then
      return new;
    end if;
    raise exception 'Financeiro v2: a autorização vinculada só registra o reembolso da sua chave.' using errcode = '42501';
  end if;
  -- (2) ligação com o extrato no mesmo pedido: nenhuma liquidação nova e só os extras de ligação, todos da chave
  da_chave := new.liquidacoes = old.liquidacoes
    and (to_jsonb(old) - livres) = (to_jsonb(new) - livres)
    and (old.extras - ligacoes) = (new.extras - ligacoes)
    and (new.extras->'saidaDoGrupo' is not distinct from old.extras->'saidaDoGrupo'
         or (old.extras->'saidaDoGrupo' is null and new.extras->'pagamentoAgrupado'->>'chave' = ch))
    and not exists (select 1 from jsonb_array_elements(coalesce(new.extras->'movimentosDoReembolso', '[]'::jsonb)) with ordinality t(e, i)
                     where i > jsonb_array_length(coalesce(old.extras->'movimentosDoReembolso', '[]'::jsonb)) and e->>'chave' is distinct from ch)
    and not exists (select 1 from jsonb_array_elements(coalesce(new.extras->'divergencias', '[]'::jsonb)) with ordinality t(e, i)
                     where i > jsonb_array_length(coalesce(old.extras->'divergencias', '[]'::jsonb)) and e->>'chave' is distinct from ch)
    and jsonb_array_length(coalesce(new.extras->'movimentosDoReembolso', '[]'::jsonb)) >= jsonb_array_length(coalesce(old.extras->'movimentosDoReembolso', '[]'::jsonb))
    and jsonb_array_length(coalesce(new.extras->'divergencias', '[]'::jsonb)) >= jsonb_array_length(coalesce(old.extras->'divergencias', '[]'::jsonb));
  if da_chave then
    return new;
  end if;
  raise exception 'Financeiro v2: a autorização vinculada só registra o reembolso da sua chave.' using errcode = '42501';
end $$;
revoke create on schema financeiro_v2 from fv2_guardiao; revoke fv2_guardiao from current_user;
insert into financeiro_v2.fv2_migracao (nome, sha256, sha256_aplicado) values ('0047_interempresas_no_extrato.sql', 'ba28688d8157ee1f55580f807bb5d1f53019da2e2f0f68835dc36d7e4cbaab41', 'ba28688d8157ee1f55580f807bb5d1f53019da2e2f0f68835dc36d7e4cbaab41');

do $$ declare f record; begin
  -- A5 (auditoria A-1): nenhuma função do módulo fica executável por PUBLIC (o padrão do PostgreSQL). Quem tinha o
  -- EXECUTE de PUBLIC passa a ter EXECUTE só para os três papéis do módulo; as funções protegidas já sem PUBLIC ficam
  -- exatamente como as migrações deixaram.
  for f in select p.oid::regprocedure as fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'financeiro_v2' and exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0 and x.privilege_type = 'EXECUTE') loop
    execute format('grant execute on function %s to fv2_app, fv2_autoridade, fv2_guardiao', f.fn);
    execute format('revoke execute on function %s from public', f.fn);
  end loop;
end $$;
grant fv2_guardiao to current_user;
do $$ declare r text; begin
  foreach r in array array['anon','authenticated','service_role','authenticator'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on all tables in schema financeiro_v2 from %I', r);
      execute format('revoke all on all sequences in schema financeiro_v2 from %I', r);
      execute format('revoke all on all functions in schema financeiro_v2 from %I', r);
    end if;
  end loop;
end $$;
revoke fv2_guardiao from current_user;
do $$ declare n int; txt text; begin
  select count(*) into n from financeiro_v2.fv2_migracao;
  if n <> 47 then raise exception 'FV2 pós: % migrações registradas (esperado 47)', n; end if;
  select string_agg(c.relname, ', ') into txt from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'financeiro_v2' and c.relkind = 'r' and c.relname <> 'fv2_migracao'
      and c.relname not in ('fv2_auditoria_concessao','fv2_liberacao','fv2_liberacao_historico','fv2_administrador_corporativo','fv2_administrador_corporativo_historico','fv2_provisionamento_inicial','fv2_sessao_banco')
      and not (c.relrowsecurity and c.relforcerowsecurity);
  if txt is not null then raise exception 'FV2 pós: tabelas sem RLS forçada: %', txt; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace,
    lateral aclexplode(coalesce(c.relacl, acldefault((case when c.relkind = 'S' then 's' else 'r' end)::"char", c.relowner))) x
    where s.nspname = 'financeiro_v2' and c.relkind in ('r','p','v','m','S') and (x.grantee = 0 or pg_get_userbyid(x.grantee) in ('anon','authenticated','service_role','authenticator'));
  if n > 0 then raise exception 'FV2 pós: % privilégio(s) de PUBLIC ou credencial comum em tabela do schema', n; end if;
  select count(*) into n from pg_publication_tables where schemaname = 'financeiro_v2';
  if n > 0 then raise exception 'FV2 pós: % tabela(s) do v2 em publicação de replicação', n; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname <> 'financeiro_v2' and s.nspname not like 'pg\_%' and c.relname like 'fv2\_%';
  if n > 0 then raise exception 'FV2 pós: % relações fv2_* fora do schema', n; end if;
end $$;
