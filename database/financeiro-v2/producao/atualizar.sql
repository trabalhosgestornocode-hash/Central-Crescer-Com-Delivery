-- Financeiro v2 — ATUALIZAÇÃO do schema financeiro_v2 (gerado por backend/scripts/fv2/pacoteProducao.mjs; NÃO editar à mão).
-- Aplicar como `postgres` (não superusuário), numa ÚNICA transação, só com autorização específica. Qualquer falha desfaz tudo.
-- Já instaladas (conferidas por nome e hash): 0001_fundacao.sql, 0002_importacoes.sql, 0003_concessoes.sql, 0004_formacao.sql, 0005_composicao_venda.sql, 0006_tesouraria.sql, 0007_saldo_referencia.sql, 0008_conferencias_indices.sql, 0009_configuracoes_fechamento.sql, 0010_auditoria_posicao_posterior.sql, 0011_sessao_banco_e_concessoes.sql, 0012_permissao_por_acao.sql, 0013_acoes_granulares.sql, 0014_reclassificacao.sql, 0015_indices_carga_por_competencia.sql, 0016_envio_de_evidencias.sql, 0017_indices_seletivos.sql, 0018_fechamento_ressalvas_baixa_extrato.sql, 0019_com_pendencias_sem_contorno.sql, 0020_baixa_antecipada.sql, 0021_liberacao_por_unidade.sql, 0022_abertura_da_unidade.sql, 0023_administracao_corporativa.sql, 0024_canais_e_operadoras.sql, 0025_fechamento_manual_caixa.sql, 0026_entregadores_proprios.sql, 0027_bloqueio_automacao_definer.sql, 0028_leitor_mova.sql, 0029_pagamento_por_comprovante.sql, 0030_registrar_obrigacao_documental.sql, 0031_registrar_juros_no_pagamento.sql, 0032_prestar_sangria.sql, 0033_registrar_conta_parcelada.sql, 0034_operacoes_entre_empresas.sql, 0035_registrar_emprestimo.sql, 0036_corrigir_conta_a_pagar.sql, 0037_operacoes_de_conta_a_pagar.sql
-- Novas: 0038_caixa_fisico_envelopes_cofre.sql

do $$ declare n int; begin
  if not exists (select 1 from pg_namespace where nspname = 'financeiro_v2') then raise exception 'FV2 atualização: schema financeiro_v2 não existe — nada foi feito'; end if;
  if (select rolsuper from pg_roles where rolname = current_user) then raise exception 'FV2 atualização: não aplicar como superusuário'; end if;
  if exists (select 1 from pg_publication where puballtables) then raise exception 'FV2 atualização: existe publicação FOR ALL TABLES — nada foi feito'; end if;
  select count(*) into n from financeiro_v2.fv2_migracao;
  if n <> 37 then raise exception 'FV2 atualização: % migrações registradas (esperado 37) — nada foi feito', n; end if;
  select count(*) into n from financeiro_v2.fv2_migracao m join (values ('0001_fundacao.sql', 'ef5d9f835541d6fce2807109be1a5737813084bd94130f9714e5105b0e361427'), ('0002_importacoes.sql', 'd49d3b6bd531bf2d031e86a0ca0245a28632a6fa177017bcd4ff9433807c088a'), ('0003_concessoes.sql', 'a6e58f09056935eb2414f5d2119433e92e9919930eb88eb0e16acbd4bd076ec9'), ('0004_formacao.sql', 'ce5b6ecf822b69f86a4a6cd190d6dcad52c59ad33a0df0f07b398e9dd3d5b9bf'), ('0005_composicao_venda.sql', '8dbbc4296a95cc46648a38fb69ae407d5a41efdf5d1ced2c96c7f5bd408472d8'), ('0006_tesouraria.sql', 'f4170c545e077e9d44fcd03bb21aa0c3712ec0c154e5e54ef6bcc53d5a0232a8'), ('0007_saldo_referencia.sql', 'e27550c85b6b1d5195e1986e750aa944b64372e1690c8ab9481a634b48e6e21a'), ('0008_conferencias_indices.sql', '25042551aa6730531d8ce9a460ab64660ef95e8f71da4fb2228a53e8279c22e9'), ('0009_configuracoes_fechamento.sql', '7d986399161f897288d31772d6774f586c86ab29366e4dd4a330990fcc5e7e05'), ('0010_auditoria_posicao_posterior.sql', '45714c799f03d562136b1038b6a91809bd0414adc71a5fd2541784f2af4cf7f6'), ('0011_sessao_banco_e_concessoes.sql', 'f89aba0ad79f4bef458751ed0468d85f7bc9d850872a905e3ffb1a2cb2610c5d'), ('0012_permissao_por_acao.sql', 'cd0f8f8e3e2d05beaef02a7832ffd32765f5aa9ed1067208239c8f3b430f6fa2'), ('0013_acoes_granulares.sql', '23482b0a571c0f212470443dc1eae001c67dd70b3e4bb4aed96d5b2b489b22cc'), ('0014_reclassificacao.sql', '598cd8c434a5987747a58f64010a84642747b22a42ff54453f666924f5323e68'), ('0015_indices_carga_por_competencia.sql', '314227f5309c2bf0917d27d39b4dac8b31a1aa249220fdfee041f0721db1976a'), ('0016_envio_de_evidencias.sql', '161206c52160277c846fe32a8de0908bf177357561945df19ff73b3ae766a918'), ('0017_indices_seletivos.sql', '01666ecf61be707c262bde5867dce5380595d9a81a4226f5778e862d4ecf1926'), ('0018_fechamento_ressalvas_baixa_extrato.sql', '7a312af6949f039bb6ec7a21e8488f06eaf7dad7756a618e995334448daeaeec'), ('0019_com_pendencias_sem_contorno.sql', 'ca7d6fd943a640ce83afa8d96f79b70e6662e62d86fc5cb8bfaca05f49a629e1'), ('0020_baixa_antecipada.sql', '719f956225b03eb1a40b4a97c53a1803517bf5bd8e927ab3ffda10c4b54d3254'), ('0021_liberacao_por_unidade.sql', 'b24ed9c2e8f18e4f881f76d3e7e7f3d2bb3eec24637c1a40189e75073c1a4b64'), ('0022_abertura_da_unidade.sql', '43de10df4e73e9d53ecd01cc2607dd2629f8ec665a4fd2ca865ffcd819394a21'), ('0023_administracao_corporativa.sql', 'ddc2d8b28694ea3b982114e879474e16d5041277d1f2b6f5653f48768e47ca23'), ('0024_canais_e_operadoras.sql', '06d24fc401594af33601efceee76a0945059eb10bb8c729ef0b5c5ba185a7a59'), ('0025_fechamento_manual_caixa.sql', 'ffb42c1db5a02ba97eaeaf8c0047d4efbcc4568476f7907eda633b2d261135a2'), ('0026_entregadores_proprios.sql', '787d09876c61debe4c1d600862b80b482d7034a37c845596862383ee5d796312'), ('0027_bloqueio_automacao_definer.sql', '957abaa956fbb97a0b39f4549e43647e798ba8badc268955713f40b97332f25e'), ('0028_leitor_mova.sql', '760ac6416ee6b357c2a55edf92a894e89aa0da151435bf06450ccc2813b40b6b'), ('0029_pagamento_por_comprovante.sql', '9d071a32523aaa71ab1f9792cb4d002ba34222bafcb4814c8108a621113ab679'), ('0030_registrar_obrigacao_documental.sql', '2d39204d2d2de6f3806266e1ab2c1c45129ce62d61b3b8ec91a0f54574a83e09'), ('0031_registrar_juros_no_pagamento.sql', '7deef8e2183cb59df0bce45fa8a30d0d7edc5bb7f135ce3ecd9388de22e93e1b'), ('0032_prestar_sangria.sql', '144ef8570397022abe8fcc3d49249d821bb36a726830e06395328a59815106e8'), ('0033_registrar_conta_parcelada.sql', '6182191b1090739bf7ee2e1305a71ec347ad291bfbd8e80008b931844f63f7bc'), ('0034_operacoes_entre_empresas.sql', 'd2ee48024db6ec4f4163718a08b5306468673f9ac234af40663c3f5bc558ac92'), ('0035_registrar_emprestimo.sql', '3a02c8fa1079abe762a1267027c0ff36cf9478b03b69358dfec49d525b982509'), ('0036_corrigir_conta_a_pagar.sql', 'dd66132c67499b31a025ba6cb3b1b3b16509cbc4192a55c5649ec2fb69b7cf7a'), ('0037_operacoes_de_conta_a_pagar.sql', 'd35d12cca2c55001cdf8925cc640bcfaee8a94e02b92ba008e799150d1255e44')) v(nome, sha) on v.nome = m.nome and v.sha = m.sha256;
  if n <> 37 then raise exception 'FV2 atualização: migrações instaladas diferem do Git (nome/hash) — nada foi feito'; end if;
end $$;
set local search_path = financeiro_v2, pg_catalog;

-- ------------------------------------------------------------------------- 0038_caixa_fisico_envelopes_cofre.sql (arquivo 3ce502eb051a91a802c40434caed095ec52915aa38cb2259f1634e5ad3172db9)
grant fv2_guardiao to current_user; grant create on schema financeiro_v2 to fv2_guardiao;
-- =====================================================================================================================
-- Financeiro v2 — migração 0038: DINHEIRO FÍSICO — ENVELOPE DIÁRIO, CONFERÊNCIA, COFRE E DEPÓSITOS (Financeiro 3.0, Frente B)
--
-- PROPOSTA. Espelho de aplicacao/caixaFisico.js e dominio/caixaFisico.js. NÃO aplicada em nenhum ambiente de produção.
--
-- O que muda (e o que NÃO muda):
--   * fv2_envelope_caixa: um por dia × frente de caixa. Declarado = dinheiro contado − fundo fixo (o fundo nunca é receita).
--     Conferido = o que a gerência contou fisicamente (só ele entra no saldo confirmado do cofre).
--   * fv2_sangria_caixa: cada retirada da frente de caixa, com destino PENDENTE até ser classificada (só vínculos; nunca despesa nova).
--   * fv2_movimento_cofre: DEPÓSITO (em trânsito até o comprovante) e PAGAMENTO_EM_ESPECIE, cada um com as alocações por envelope.
--     Pagamento de conta existente REFERENCIA a liquidação feita pelo motor oficial de baixa (liquidacao_id único): nunca despesa nova.
--   * Nada disso é receita, despesa ou lançamento: é patrimonial e fica FORA da DRE. Nenhuma tabela existente é alterada (só o
--     catálogo de ações e fv2_tabela_do_tipo ganham os itens novos).
--   * Ação nova financeiro_v2.conferir_caixa_fisico (MIGRAÇÃO RESTRITIVA: nenhuma concessão existente a recebe).
--   * Fundo fixo com vigência por frente: fica na configuração da unidade (coluna extras), sem coluna nova.
--   * Mesmas proteções das demais tabelas: escopo por empresa/unidade (RLS), sem exclusão, versão e histórico obrigatórios.
-- =====================================================================================================================

-- 1) Catálogo do banco.
alter table fv2_concessao drop constraint fv2_concessao_acoes_lista;
alter table fv2_concessao add constraint fv2_concessao_acoes_lista check (acoes <@ '["financeiro_v2.ver", "financeiro_v2.registrar",
  "financeiro_v2.corrigir", "financeiro_v2.cancelar", "financeiro_v2.conciliar", "financeiro_v2.fechar", "financeiro_v2.homologar",
  "financeiro_v2.revisar", "financeiro_v2.configurar", "financeiro_v2.importar", "financeiro_v2.conceder", "financeiro_v2.documentos",
  "financeiro_v2.aprovar", "financeiro_v2.aplicar", "financeiro_v2.revogar", "financeiro_v2.confirmar_importacao",
  "financeiro_v2.reabrir", "financeiro_v2.reclassificar", "financeiro_v2.enviar_documento", "financeiro_v2.vincular_pagamento",
  "financeiro_v2.baixar_por_comprovante", "financeiro_v2.registrar_obrigacao", "financeiro_v2.registrar_juros",
  "financeiro_v2.prestar_sangria", "financeiro_v2.registrar_conta_parcelada", "financeiro_v2.registrar_intercompany",
  "financeiro_v2.registrar_emprestimo", "financeiro_v2.corrigir_conta_a_pagar", "financeiro_v2.reclassificar_conta_a_pagar",
  "financeiro_v2.ajustar_conta_a_pagar", "financeiro_v2.mover_competencia_conta_a_pagar", "financeiro_v2.cancelar_conta_a_pagar",
  "financeiro_v2.conferir_caixa_fisico"]'::jsonb);

-- 2) Envelope diário.
create table fv2_envelope_caixa (
  seq                bigint generated always as identity,
  id                 uuid not null primary key,
  organizacao_id     uuid not null,
  unidade_id         uuid not null,
  versao             integer not null check (versao >= 1),
  criado_em          timestamptz not null,
  criado_por         uuid not null,
  atualizado_em      timestamptz not null,
  atualizado_por     uuid not null,
  chave_idempotencia text check (chave_idempotencia is null or length(chave_idempotencia) between 1 and 400),
  impressao          text,
  extras             jsonb not null default '{}'::jsonb check (jsonb_typeof(extras) = 'object'),
  data               date not null,
  caixa              text not null check (length(btrim(caixa)) between 1 and 40),
  origem             text not null check (origem in ('MANUAL', 'MOVA_PRINT', 'IMPORTACAO')),
  fechamento_id      uuid,
  declarado_centavos bigint check (declarado_centavos is null or declarado_centavos >= 0),
  esperado_centavos  bigint check (esperado_centavos is null or esperado_centavos >= 0),
  conferido_centavos bigint check (conferido_centavos is null or conferido_centavos >= 0),
  situacao           text not null check (situacao in ('A_CONFERIR', 'CONFERIDO', 'CANCELADO')),
  dados              jsonb not null default '{}'::jsonb check (jsonb_typeof(dados) = 'object'),
  unique (organizacao_id, unidade_id, id),
  unique (organizacao_id, unidade_id, data, caixa),
  check (atualizado_em >= criado_em),
  check ((situacao = 'CONFERIDO') = (conferido_centavos is not null) or situacao = 'CANCELADO')
);
alter table fv2_envelope_caixa add constraint fv2_envelope_caixa_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
alter table fv2_envelope_caixa add constraint fv2_envelope_caixa_fechamento_fk foreign key (organizacao_id, unidade_id, fechamento_id) references fv2_fechamento_caixa (organizacao_id, unidade_id, id);
create unique index fv2_envelope_caixa_chave_uq on fv2_envelope_caixa (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create index fv2_envelope_caixa_data on fv2_envelope_caixa (organizacao_id, unidade_id, data);
create index fv2_envelope_caixa_a_conferir on fv2_envelope_caixa (organizacao_id, unidade_id, data) where situacao = 'A_CONFERIR';
create trigger fv2_envelope_caixa_sem_delete before delete on fv2_envelope_caixa for each row execute function fv2_proibir_exclusao();
create trigger fv2_envelope_caixa_sem_truncate before truncate on fv2_envelope_caixa for each statement execute function fv2_proibir_exclusao();
create trigger fv2_envelope_caixa_versao before update on fv2_envelope_caixa for each row execute function fv2_guardar_versao();
create constraint trigger fv2_envelope_caixa_historico after insert or update on fv2_envelope_caixa deferrable initially deferred
  for each row execute function fv2_exigir_historico('ENVELOPE_CAIXA');

-- Ensaio de 03/12: a política deixa quem REGISTRA corrigir o envelope (fechamento corrigido, alertas); a CONFERÊNCIA física
-- (valor conferido e situação) exige a ação de conferir o caixa físico também no banco, não só na aplicação.
create or replace function fv2_envelope_caixa_conferencia() returns trigger language plpgsql as $f$
begin
  if (new.conferido_centavos, new.situacao) is distinct from (old.conferido_centavos, old.situacao)
     and not fv2_tem_acao(array['financeiro_v2.conferir_caixa_fisico']) then
    raise exception 'FV2: conferir o envelope exige a ação de conferir o caixa físico.' using errcode = '42501';
  end if;
  return new;
end $f$;
create trigger fv2_envelope_caixa_conferencia before update on fv2_envelope_caixa for each row execute function fv2_envelope_caixa_conferencia();

alter table fv2_envelope_caixa enable row level security;
alter table fv2_envelope_caixa force row level security;
create policy fv2_envelope_caixa_escopo on fv2_envelope_caixa
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_envelope_caixa_ler on fv2_envelope_caixa as restrictive for select using ((select fv2_sessao_operacional()));
create policy fv2_envelope_caixa_incluir on fv2_envelope_caixa as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.registrar'])));
create policy fv2_envelope_caixa_alterar on fv2_envelope_caixa as restrictive for update
  using ((select fv2_tem_acao(array['financeiro_v2.registrar', 'financeiro_v2.conferir_caixa_fisico'])))
  with check ((select fv2_tem_acao(array['financeiro_v2.registrar', 'financeiro_v2.conferir_caixa_fisico'])));
grant select, insert, update on fv2_envelope_caixa to fv2_app;

-- 3) Movimentos do cofre.
create table fv2_movimento_cofre (
  seq                bigint generated always as identity,
  id                 uuid not null primary key,
  organizacao_id     uuid not null,
  unidade_id         uuid not null,
  versao             integer not null check (versao >= 1),
  criado_em          timestamptz not null,
  criado_por         uuid not null,
  atualizado_em      timestamptz not null,
  atualizado_por     uuid not null,
  chave_idempotencia text not null check (length(chave_idempotencia) between 8 and 400),
  impressao          text,
  extras             jsonb not null default '{}'::jsonb check (jsonb_typeof(extras) = 'object'),
  tipo               text not null check (tipo in ('DEPOSITO', 'PAGAMENTO_EM_ESPECIE')),
  data               date not null,
  valor_centavos     bigint not null check (valor_centavos > 0),
  situacao           text not null check (situacao in ('EM_TRANSITO', 'COMPROVADO', 'ESTORNADO')),
  alocacoes          jsonb not null check (jsonb_typeof(alocacoes) = 'array' and jsonb_array_length(alocacoes) >= 1),
  documento_ids      uuid[] not null default '{}',
  conta_destino_id   uuid,
  liquidacao_id      uuid,
  obrigacao_id       uuid,
  descricao          text,
  dados              jsonb not null default '{}'::jsonb check (jsonb_typeof(dados) = 'object'),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em),
  check (tipo = 'DEPOSITO' or conta_destino_id is null),
  check (tipo = 'PAGAMENTO_EM_ESPECIE' or liquidacao_id is null)
);
alter table fv2_movimento_cofre add constraint fv2_movimento_cofre_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_movimento_cofre_chave_uq on fv2_movimento_cofre (organizacao_id, unidade_id, chave_idempotencia);
-- Uma baixa do motor oficial só pode ser paga UMA vez com dinheiro do cofre.
create unique index fv2_movimento_cofre_liquidacao_uq on fv2_movimento_cofre (organizacao_id, unidade_id, liquidacao_id) where liquidacao_id is not null and situacao <> 'ESTORNADO';
create index fv2_movimento_cofre_data on fv2_movimento_cofre (organizacao_id, unidade_id, data);
create trigger fv2_movimento_cofre_sem_delete before delete on fv2_movimento_cofre for each row execute function fv2_proibir_exclusao();
create trigger fv2_movimento_cofre_sem_truncate before truncate on fv2_movimento_cofre for each statement execute function fv2_proibir_exclusao();
create trigger fv2_movimento_cofre_versao before update on fv2_movimento_cofre for each row execute function fv2_guardar_versao();
create constraint trigger fv2_movimento_cofre_historico after insert or update on fv2_movimento_cofre deferrable initially deferred
  for each row execute function fv2_exigir_historico('MOVIMENTO_COFRE');

-- O fato (tipo, valor, alocações, data, baixa) é imutável depois de gravado: só a situação, os comprovantes e os dados mudam.
create or replace function fv2_movimento_cofre_imutavel() returns trigger language plpgsql as $f$
begin
  if tg_op = 'UPDATE' and (new.tipo, new.data, new.valor_centavos, new.alocacoes, new.liquidacao_id, new.conta_destino_id, new.chave_idempotencia)
     is distinct from (old.tipo, old.data, old.valor_centavos, old.alocacoes, old.liquidacao_id, old.conta_destino_id, old.chave_idempotencia) then
    raise exception 'FV2: o movimento do cofre é imutável (estorne e registre outro).' using errcode = 'check_violation';
  end if;
  if tg_op = 'UPDATE' and old.situacao = 'ESTORNADO' then
    raise exception 'FV2: movimento do cofre estornado não muda mais.' using errcode = 'check_violation';
  end if;
  return new;
end $f$;
create trigger fv2_movimento_cofre_fato before update on fv2_movimento_cofre for each row execute function fv2_movimento_cofre_imutavel();

alter table fv2_movimento_cofre enable row level security;
alter table fv2_movimento_cofre force row level security;
create policy fv2_movimento_cofre_escopo on fv2_movimento_cofre
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_movimento_cofre_ler on fv2_movimento_cofre as restrictive for select using ((select fv2_sessao_operacional()));
create policy fv2_movimento_cofre_incluir on fv2_movimento_cofre as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.conferir_caixa_fisico'])));
create policy fv2_movimento_cofre_alterar on fv2_movimento_cofre as restrictive for update
  using ((select fv2_tem_acao(array['financeiro_v2.conferir_caixa_fisico'])))
  with check ((select fv2_tem_acao(array['financeiro_v2.conferir_caixa_fisico'])));
grant select, insert, update on fv2_movimento_cofre to fv2_app;

-- 3b) Sangrias (retiradas da frente de caixa). Toda sangria nasce com DESTINO PENDENTE: nunca despesa presumida nem dinheiro no cofre.
-- A classificação posterior só VINCULA (envelope, lançamento de despesa já existente, baixa do motor oficial, comprovantes): não cria
-- lançamento, despesa nem baixa. O valor e a origem são imutáveis (corrigir = cancelar com justificativa e registrar outra).
create table fv2_sangria_caixa (
  seq                bigint generated always as identity,
  id                 uuid not null primary key,
  organizacao_id     uuid not null,
  unidade_id         uuid not null,
  versao             integer not null check (versao >= 1),
  criado_em          timestamptz not null,
  criado_por         uuid not null,
  atualizado_em      timestamptz not null,
  atualizado_por     uuid not null,
  chave_idempotencia text not null check (length(chave_idempotencia) between 8 and 400),
  impressao          text,
  extras             jsonb not null default '{}'::jsonb check (jsonb_typeof(extras) = 'object'),
  data               date not null,
  caixa              text not null check (length(caixa) between 1 and 40),
  valor_centavos     bigint not null check (valor_centavos > 0),
  origem             text not null check (origem in ('MOVA_PRINT', 'FECHAMENTO_MANUAL', 'RELATORIO_PDV', 'MANUAL')),
  destino            text not null check (destino in ('SANGRIA_DESTINO_NAO_IDENTIFICADO', 'ENVELOPE', 'COFRE', 'PAGAMENTO_DE_DESPESA',
                       'PAGAMENTO_DE_OBRIGACAO_EXISTENTE', 'RETIRADA_PATRIMONIAL', 'AJUSTE', 'CANCELADA')),
  registro_fonte_id  uuid,
  envelope_id        uuid,
  lancamento_id      uuid,
  liquidacao_id      uuid,
  obrigacao_id       uuid,
  documento_ids      uuid[] not null default '{}',
  descricao          text,
  dados              jsonb not null default '{}'::jsonb check (jsonb_typeof(dados) = 'object'),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em),
  check (destino <> 'PAGAMENTO_DE_OBRIGACAO_EXISTENTE' or liquidacao_id is not null),
  check (destino <> 'PAGAMENTO_DE_DESPESA' or lancamento_id is not null),
  check (destino <> 'ENVELOPE' or envelope_id is not null)
);
alter table fv2_sangria_caixa add constraint fv2_sangria_caixa_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_sangria_caixa_chave_uq on fv2_sangria_caixa (organizacao_id, unidade_id, chave_idempotencia);
-- Uma baixa ou um lançamento de despesa só justificam UMA sangria (nunca a mesma despesa duas vezes).
create unique index fv2_sangria_caixa_liquidacao_uq on fv2_sangria_caixa (organizacao_id, unidade_id, liquidacao_id) where liquidacao_id is not null and destino <> 'CANCELADA';
create unique index fv2_sangria_caixa_lancamento_uq on fv2_sangria_caixa (organizacao_id, unidade_id, lancamento_id) where lancamento_id is not null and destino <> 'CANCELADA';
create index fv2_sangria_caixa_data on fv2_sangria_caixa (organizacao_id, unidade_id, data);
create index fv2_sangria_caixa_pendente on fv2_sangria_caixa (organizacao_id, unidade_id, data) where destino = 'SANGRIA_DESTINO_NAO_IDENTIFICADO';
create trigger fv2_sangria_caixa_sem_delete before delete on fv2_sangria_caixa for each row execute function fv2_proibir_exclusao();
create trigger fv2_sangria_caixa_sem_truncate before truncate on fv2_sangria_caixa for each statement execute function fv2_proibir_exclusao();
create trigger fv2_sangria_caixa_versao before update on fv2_sangria_caixa for each row execute function fv2_guardar_versao();
create constraint trigger fv2_sangria_caixa_historico after insert or update on fv2_sangria_caixa deferrable initially deferred
  for each row execute function fv2_exigir_historico('SANGRIA_CAIXA');
create or replace function fv2_sangria_caixa_imutavel() returns trigger language plpgsql as $f$
begin
  if tg_op = 'UPDATE' and (new.data, new.caixa, new.valor_centavos, new.origem, new.registro_fonte_id, new.chave_idempotencia)
     is distinct from (old.data, old.caixa, old.valor_centavos, old.origem, old.registro_fonte_id, old.chave_idempotencia) then
    raise exception 'FV2: data, frente, valor e origem da sangria são imutáveis (cancele e registre outra).' using errcode = 'check_violation';
  end if;
  if tg_op = 'UPDATE' and old.destino = 'CANCELADA' then
    raise exception 'FV2: sangria cancelada não muda mais.' using errcode = 'check_violation';
  end if;
  -- Ensaio de 03/12: quem só REGISTRA (importação/fechamento) pode acrescentar alertas e cancelar uma sangria AINDA PENDENTE quando a origem
  -- corrige o valor; classificar ou vincular (destino, envelope, lançamento, baixa, obrigação, comprovantes) exige conferir o caixa físico.
  if tg_op = 'UPDATE' and not fv2_tem_acao(array['financeiro_v2.conferir_caixa_fisico'])
     and ((new.envelope_id, new.lancamento_id, new.liquidacao_id, new.obrigacao_id, new.documento_ids)
            is distinct from (old.envelope_id, old.lancamento_id, old.liquidacao_id, old.obrigacao_id, old.documento_ids)
          or (new.destino is distinct from old.destino
              and not (old.destino = 'SANGRIA_DESTINO_NAO_IDENTIFICADO' and new.destino = 'CANCELADA'))) then
    raise exception 'FV2: classificar ou vincular a sangria exige a ação de conferir o caixa físico.' using errcode = '42501';
  end if;
  return new;
end $f$;
create trigger fv2_sangria_caixa_fato before update on fv2_sangria_caixa for each row execute function fv2_sangria_caixa_imutavel();
alter table fv2_sangria_caixa enable row level security;
alter table fv2_sangria_caixa force row level security;
create policy fv2_sangria_caixa_escopo on fv2_sangria_caixa
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_sangria_caixa_ler on fv2_sangria_caixa as restrictive for select using ((select fv2_sessao_operacional()));
create policy fv2_sangria_caixa_incluir on fv2_sangria_caixa as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.registrar'])));
create policy fv2_sangria_caixa_alterar on fv2_sangria_caixa as restrictive for update
  using ((select fv2_tem_acao(array['financeiro_v2.registrar', 'financeiro_v2.conferir_caixa_fisico'])))
  with check ((select fv2_tem_acao(array['financeiro_v2.registrar', 'financeiro_v2.conferir_caixa_fisico'])));
grant select, insert, update on fv2_sangria_caixa to fv2_app;

-- 4) Tipos do histórico.
create or replace function fv2_tabela_do_tipo(p_tipo text) returns regclass language sql immutable as $$
  select case p_tipo
    when 'CONTA' then 'fv2_conta' when 'CONTRAPARTE' then 'fv2_contraparte' when 'CATEGORIA' then 'fv2_categoria'
    when 'LANCAMENTO' then 'fv2_lancamento' when 'VENDA' then 'fv2_venda' when 'PAGAMENTO_VENDA' then 'fv2_pagamento_venda'
    when 'OBRIGACAO' then 'fv2_obrigacao' when 'RECEBIVEL' then 'fv2_recebivel' when 'MOVIMENTACAO' then 'fv2_movimentacao'
    when 'LIQUIDACAO' then 'fv2_liquidacao' when 'TRANSFERENCIA' then 'fv2_transferencia' when 'AJUSTE' then 'fv2_ajuste'
    when 'ESTORNO' then 'fv2_estorno' when 'DOCUMENTO' then 'fv2_documento' when 'VINCULO_DOCUMENTAL' then 'fv2_vinculo_documental'
    when 'CORRESPONDENCIA' then 'fv2_correspondencia' when 'COMPETENCIA' then 'fv2_competencia'
    when 'IMPORTACAO' then 'fv2_importacao' when 'REGISTRO_FONTE' then 'fv2_registro_fonte' when 'CONCESSAO' then 'fv2_concessao'
    when 'PROPOSTA' then 'fv2_proposta' when 'DIVERGENCIA_FONTE' then 'fv2_divergencia_fonte'
    when 'SALDO_CONTA' then 'fv2_saldo_conta' when 'SESSAO_CAIXA' then 'fv2_sessao_caixa'
    when 'VERSAO_FECHAMENTO' then 'fv2_versao_fechamento' when 'ATRIBUICAO_PENDENCIA' then 'fv2_atribuicao_pendencia'
    when 'CANAL_PROCESSADOR' then 'fv2_canal_processador' when 'CONFIGURACAO_UNIDADE' then 'fv2_configuracao_unidade'
    when 'ABERTURA' then 'fv2_abertura' when 'FECHAMENTO_CAIXA' then 'fv2_fechamento_caixa'
    when 'SEMANA_ENTREGADORES' then 'fv2_semana_entregadores' when 'FECHAMENTO_ENTREGADOR' then 'fv2_fechamento_entregador'
    when 'EXTRA_ENTREGADOR' then 'fv2_extra_entregador' when 'INTERCOMPANY' then 'fv2_intercompany'
    when 'ENVELOPE_CAIXA' then 'fv2_envelope_caixa' when 'MOVIMENTO_COFRE' then 'fv2_movimento_cofre' when 'SANGRIA_CAIXA' then 'fv2_sangria_caixa'
  end::regclass
$$;
revoke create on schema financeiro_v2 from fv2_guardiao; revoke fv2_guardiao from current_user;
insert into financeiro_v2.fv2_migracao (nome, sha256, sha256_aplicado) values ('0038_caixa_fisico_envelopes_cofre.sql', '3ce502eb051a91a802c40434caed095ec52915aa38cb2259f1634e5ad3172db9', '3ce502eb051a91a802c40434caed095ec52915aa38cb2259f1634e5ad3172db9');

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
  if n <> 38 then raise exception 'FV2 pós: % migrações registradas (esperado 38)', n; end if;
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
