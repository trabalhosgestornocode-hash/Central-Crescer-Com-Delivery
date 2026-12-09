-- Financeiro v2 — ATUALIZAÇÃO do schema financeiro_v2 (gerado por backend/scripts/fv2/pacoteProducao.mjs; NÃO editar à mão).
-- Aplicar como `postgres` (não superusuário), numa ÚNICA transação, só com autorização específica. Qualquer falha desfaz tudo.
-- Já instaladas (conferidas por nome e hash): 0001_fundacao.sql, 0002_importacoes.sql, 0003_concessoes.sql, 0004_formacao.sql, 0005_composicao_venda.sql, 0006_tesouraria.sql, 0007_saldo_referencia.sql, 0008_conferencias_indices.sql, 0009_configuracoes_fechamento.sql, 0010_auditoria_posicao_posterior.sql, 0011_sessao_banco_e_concessoes.sql, 0012_permissao_por_acao.sql, 0013_acoes_granulares.sql, 0014_reclassificacao.sql, 0015_indices_carga_por_competencia.sql, 0016_envio_de_evidencias.sql, 0017_indices_seletivos.sql, 0018_fechamento_ressalvas_baixa_extrato.sql, 0019_com_pendencias_sem_contorno.sql, 0020_baixa_antecipada.sql, 0021_liberacao_por_unidade.sql, 0022_abertura_da_unidade.sql, 0023_administracao_corporativa.sql, 0024_canais_e_operadoras.sql, 0025_fechamento_manual_caixa.sql, 0026_entregadores_proprios.sql, 0027_bloqueio_automacao_definer.sql, 0028_leitor_mova.sql, 0029_pagamento_por_comprovante.sql, 0030_registrar_obrigacao_documental.sql, 0031_registrar_juros_no_pagamento.sql, 0032_prestar_sangria.sql, 0033_registrar_conta_parcelada.sql, 0034_operacoes_entre_empresas.sql, 0035_registrar_emprestimo.sql, 0036_corrigir_conta_a_pagar.sql, 0037_operacoes_de_conta_a_pagar.sql, 0038_caixa_fisico_envelopes_cofre.sql, 0039_despesas_compartilhadas.sql
-- Novas: 0040_colaboradores.sql, 0041_colaboradores_gestao_salarial.sql, 0042_colaboradores_ponto_avanteone.sql, 0043_colaboradores_heranca_financeiro.sql, 0044_leitura_por_lotacao.sql, 0045_escala_gestao.sql, 0046_config_beneficio.sql

do $$ declare n int; begin
  if not exists (select 1 from pg_namespace where nspname = 'financeiro_v2') then raise exception 'FV2 atualização: schema financeiro_v2 não existe — nada foi feito'; end if;
  if (select rolsuper from pg_roles where rolname = current_user) then raise exception 'FV2 atualização: não aplicar como superusuário'; end if;
  if exists (select 1 from pg_publication where puballtables) then raise exception 'FV2 atualização: existe publicação FOR ALL TABLES — nada foi feito'; end if;
  select count(*) into n from financeiro_v2.fv2_migracao;
  if n <> 39 then raise exception 'FV2 atualização: % migrações registradas (esperado 39) — nada foi feito', n; end if;
  select count(*) into n from financeiro_v2.fv2_migracao m join (values ('0001_fundacao.sql', 'ef5d9f835541d6fce2807109be1a5737813084bd94130f9714e5105b0e361427'), ('0002_importacoes.sql', 'd49d3b6bd531bf2d031e86a0ca0245a28632a6fa177017bcd4ff9433807c088a'), ('0003_concessoes.sql', 'a6e58f09056935eb2414f5d2119433e92e9919930eb88eb0e16acbd4bd076ec9'), ('0004_formacao.sql', 'ce5b6ecf822b69f86a4a6cd190d6dcad52c59ad33a0df0f07b398e9dd3d5b9bf'), ('0005_composicao_venda.sql', '8dbbc4296a95cc46648a38fb69ae407d5a41efdf5d1ced2c96c7f5bd408472d8'), ('0006_tesouraria.sql', 'f4170c545e077e9d44fcd03bb21aa0c3712ec0c154e5e54ef6bcc53d5a0232a8'), ('0007_saldo_referencia.sql', 'e27550c85b6b1d5195e1986e750aa944b64372e1690c8ab9481a634b48e6e21a'), ('0008_conferencias_indices.sql', '25042551aa6730531d8ce9a460ab64660ef95e8f71da4fb2228a53e8279c22e9'), ('0009_configuracoes_fechamento.sql', '7d986399161f897288d31772d6774f586c86ab29366e4dd4a330990fcc5e7e05'), ('0010_auditoria_posicao_posterior.sql', '45714c799f03d562136b1038b6a91809bd0414adc71a5fd2541784f2af4cf7f6'), ('0011_sessao_banco_e_concessoes.sql', 'f89aba0ad79f4bef458751ed0468d85f7bc9d850872a905e3ffb1a2cb2610c5d'), ('0012_permissao_por_acao.sql', 'cd0f8f8e3e2d05beaef02a7832ffd32765f5aa9ed1067208239c8f3b430f6fa2'), ('0013_acoes_granulares.sql', '23482b0a571c0f212470443dc1eae001c67dd70b3e4bb4aed96d5b2b489b22cc'), ('0014_reclassificacao.sql', '598cd8c434a5987747a58f64010a84642747b22a42ff54453f666924f5323e68'), ('0015_indices_carga_por_competencia.sql', '314227f5309c2bf0917d27d39b4dac8b31a1aa249220fdfee041f0721db1976a'), ('0016_envio_de_evidencias.sql', '161206c52160277c846fe32a8de0908bf177357561945df19ff73b3ae766a918'), ('0017_indices_seletivos.sql', '01666ecf61be707c262bde5867dce5380595d9a81a4226f5778e862d4ecf1926'), ('0018_fechamento_ressalvas_baixa_extrato.sql', '7a312af6949f039bb6ec7a21e8488f06eaf7dad7756a618e995334448daeaeec'), ('0019_com_pendencias_sem_contorno.sql', 'ca7d6fd943a640ce83afa8d96f79b70e6662e62d86fc5cb8bfaca05f49a629e1'), ('0020_baixa_antecipada.sql', '719f956225b03eb1a40b4a97c53a1803517bf5bd8e927ab3ffda10c4b54d3254'), ('0021_liberacao_por_unidade.sql', 'b24ed9c2e8f18e4f881f76d3e7e7f3d2bb3eec24637c1a40189e75073c1a4b64'), ('0022_abertura_da_unidade.sql', '43de10df4e73e9d53ecd01cc2607dd2629f8ec665a4fd2ca865ffcd819394a21'), ('0023_administracao_corporativa.sql', 'ddc2d8b28694ea3b982114e879474e16d5041277d1f2b6f5653f48768e47ca23'), ('0024_canais_e_operadoras.sql', '06d24fc401594af33601efceee76a0945059eb10bb8c729ef0b5c5ba185a7a59'), ('0025_fechamento_manual_caixa.sql', 'ffb42c1db5a02ba97eaeaf8c0047d4efbcc4568476f7907eda633b2d261135a2'), ('0026_entregadores_proprios.sql', '787d09876c61debe4c1d600862b80b482d7034a37c845596862383ee5d796312'), ('0027_bloqueio_automacao_definer.sql', '957abaa956fbb97a0b39f4549e43647e798ba8badc268955713f40b97332f25e'), ('0028_leitor_mova.sql', '760ac6416ee6b357c2a55edf92a894e89aa0da151435bf06450ccc2813b40b6b'), ('0029_pagamento_por_comprovante.sql', '9d071a32523aaa71ab1f9792cb4d002ba34222bafcb4814c8108a621113ab679'), ('0030_registrar_obrigacao_documental.sql', '2d39204d2d2de6f3806266e1ab2c1c45129ce62d61b3b8ec91a0f54574a83e09'), ('0031_registrar_juros_no_pagamento.sql', '7deef8e2183cb59df0bce45fa8a30d0d7edc5bb7f135ce3ecd9388de22e93e1b'), ('0032_prestar_sangria.sql', '144ef8570397022abe8fcc3d49249d821bb36a726830e06395328a59815106e8'), ('0033_registrar_conta_parcelada.sql', '6182191b1090739bf7ee2e1305a71ec347ad291bfbd8e80008b931844f63f7bc'), ('0034_operacoes_entre_empresas.sql', 'd2ee48024db6ec4f4163718a08b5306468673f9ac234af40663c3f5bc558ac92'), ('0035_registrar_emprestimo.sql', '3a02c8fa1079abe762a1267027c0ff36cf9478b03b69358dfec49d525b982509'), ('0036_corrigir_conta_a_pagar.sql', 'dd66132c67499b31a025ba6cb3b1b3b16509cbc4192a55c5649ec2fb69b7cf7a'), ('0037_operacoes_de_conta_a_pagar.sql', 'd35d12cca2c55001cdf8925cc640bcfaee8a94e02b92ba008e799150d1255e44'), ('0038_caixa_fisico_envelopes_cofre.sql', '3ce502eb051a91a802c40434caed095ec52915aa38cb2259f1634e5ad3172db9'), ('0039_despesas_compartilhadas.sql', '3882ed58c896c60ed258fef117f015bdf670275db76fef9f903d071ad7948fd0')) v(nome, sha) on v.nome = m.nome and v.sha = m.sha256;
  if n <> 39 then raise exception 'FV2 atualização: migrações instaladas diferem do Git (nome/hash) — nada foi feito'; end if;
end $$;
set local search_path = financeiro_v2, pg_catalog;

-- ------------------------------------------------------------------------- 0040_colaboradores.sql (arquivo a86c5490ebfaabbf39e6ca9437aeaaa30f5fffc158a2dc402f6d06934c238a14)
grant fv2_guardiao to current_user; grant create on schema financeiro_v2 to fv2_guardiao;
-- =====================================================================================================================
-- Financeiro v2 — migração 0040: COLABORADORES (Financeiro 3.0, 07/12/2026)
--
-- PROPOSTA. Espelho de dominio/colaboradores.js e aplicacao/colaboradores.js. NÃO aplicada em produção.
--
-- Origem: divergências nas folhas do Subway Saci, Subway North Shopping e Açaí no Grau Saci (adicional noturno e verbas variáveis).
-- Esta migração prepara a base para receber o ponto eletrônico (API do fornecedor ainda sem documentação) e conferir a folha.
--
--   * Vínculo com identidade INTERNA estável (fv2_colaborador.id). CPF só cifrado (AES-256-GCM no servidor) + impressão HMAC para
--     busca/duplicidade; nome e id do ponto são identificadores (fv2_identificador_externo), nunca a chave.
--   * Escopo do registro = EMPRESA EMPREGADORA (organização+unidade). Unidade de lotação, unidade onde a jornada ocorreu e centro de
--     custo são colunas: transferência e trabalho em mais de uma unidade não mudam o escopo do vínculo.
--   * Contrato/salário, lotação, jornada e regra trabalhista são VERSÕES com vigência (nunca reescritas: encerra-se a anterior).
--   * Marcação bruta: uma linha por fonte+id externo; revisão na origem altera a linha (o histórico guarda a anterior); remoção na
--     origem muda a situação — nada é apagado.
--   * Folha por competência com versões e estados (importada → pendente de conferência → divergente/conferida → aprovada →
--     contabilizada; substituída). Aprovação por pessoa diferente de quem importou (também no banco).
--   * Nada aqui cria conta a pagar, baixa ou lançamento. A relação com contas a pagar é por CHAVE determinística
--     (colaboradores:folha:<competência>:<grupo>:<ref>) e por obrigacao_id em benefícios (VR/VT/adiantamento já lançados).
--   * Ações novas (MIGRAÇÃO RESTRITIVA: nenhuma concessão existente as recebe): colaboradores_ver, colaboradores_sensivel,
--     colaboradores_gerir, colaboradores_conferir, colaboradores_aprovar_folha. Leitura das tabelas exige colaboradores_ver
--     (além da sessão operacional).
--   * Retenção (LGPD): retencao_ate = desligamento + 5 anos; anonimização posterior é rotina separada (não incluída).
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
  "financeiro_v2.conferir_caixa_fisico", "financeiro_v2.configurar_despesa_compartilhada", "financeiro_v2.registrar_despesa_compartilhada", "financeiro_v2.colaboradores_ver", "financeiro_v2.colaboradores_sensivel", "financeiro_v2.colaboradores_gerir", "financeiro_v2.colaboradores_conferir", "financeiro_v2.colaboradores_aprovar_folha"]'::jsonb);

-- 1b) Histórico: as ações novas gravam o histórico dos próprios registros.
do $$
declare
  r record;
  expr text;
begin
  for r in select * from (values ('fv2_historico', 'fv2_historico_incluir', 'check', 'colaboradores_sensivel'), ('fv2_historico', 'fv2_historico_incluir', 'check', 'colaboradores_gerir'), ('fv2_historico', 'fv2_historico_incluir', 'check', 'colaboradores_conferir'), ('fv2_historico', 'fv2_historico_incluir', 'check', 'colaboradores_aprovar_folha')) as v(tabela, politica, parte, acao) loop
    select pg_get_expr(p.polwithcheck, p.polrelid) into expr
      from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace ns on ns.oid = c.relnamespace
     where ns.nspname = current_schema() and c.relname = r.tabela and p.polname = r.politica;
    if expr is null then
      raise exception 'Financeiro v2 0040: política %.% (%) não encontrada.', r.tabela, r.politica, r.parte;
    end if;
    execute format('alter policy %I on %I with check ((%s) or (select fv2_tem_acao(array[%L])))', r.politica, r.tabela, expr, 'financeiro_v2.' || r.acao);
  end loop;
end $$;

-- 2) COLABORADOR
create table fv2_colaborador (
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
  nome               text not null check (length(btrim(nome)) between 1 and 160),
  situacao           text not null check (situacao in ('ATIVO', 'AFASTADO', 'DESLIGADO')),
  documento_impressao text check (documento_impressao is null or documento_impressao ~ '^[0-9a-f]{64}$'),
  admissao           date,
  desligamento       date,
  retencao_ate       date,
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_colaborador add constraint fv2_colaborador_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_colaborador_chave_uq on fv2_colaborador (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_colaborador_sem_delete before delete on fv2_colaborador for each row execute function fv2_proibir_exclusao();
create trigger fv2_colaborador_sem_truncate before truncate on fv2_colaborador for each statement execute function fv2_proibir_exclusao();
create trigger fv2_colaborador_versao before update on fv2_colaborador for each row execute function fv2_guardar_versao();
create constraint trigger fv2_colaborador_historico after insert or update on fv2_colaborador deferrable initially deferred
  for each row execute function fv2_exigir_historico('COLABORADOR');
alter table fv2_colaborador enable row level security;
alter table fv2_colaborador force row level security;
create policy fv2_colaborador_escopo on fv2_colaborador
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_colaborador_ler on fv2_colaborador as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_colaborador_incluir on fv2_colaborador as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
create policy fv2_colaborador_alterar on fv2_colaborador as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
grant select, insert, update on fv2_colaborador to fv2_app;
create unique index fv2_colaborador_documento_uq on fv2_colaborador (organizacao_id, unidade_id, documento_impressao) where documento_impressao is not null;

-- 3) IDENTIFICADOR_EXTERNO
create table fv2_identificador_externo (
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
  colaborador_id     uuid not null,
  tipo               text not null check (tipo in ('PIS', 'MATRICULA_DP', 'PONTO_EXTERNO', 'ESOCIAL', 'NOME_NO_DOCUMENTO')),
  fonte              text not null check (length(btrim(fonte)) between 1 and 60),
  valor              text not null check (length(btrim(valor)) between 1 and 120),
  situacao           text not null check (situacao in ('ATIVO', 'INATIVO')),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_identificador_externo add constraint fv2_identificador_externo_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_identificador_externo_chave_uq on fv2_identificador_externo (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_identificador_externo_sem_delete before delete on fv2_identificador_externo for each row execute function fv2_proibir_exclusao();
create trigger fv2_identificador_externo_sem_truncate before truncate on fv2_identificador_externo for each statement execute function fv2_proibir_exclusao();
create trigger fv2_identificador_externo_versao before update on fv2_identificador_externo for each row execute function fv2_guardar_versao();
create constraint trigger fv2_identificador_externo_historico after insert or update on fv2_identificador_externo deferrable initially deferred
  for each row execute function fv2_exigir_historico('IDENTIFICADOR_EXTERNO');
alter table fv2_identificador_externo enable row level security;
alter table fv2_identificador_externo force row level security;
create policy fv2_identificador_externo_escopo on fv2_identificador_externo
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_identificador_externo_ler on fv2_identificador_externo as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_identificador_externo_incluir on fv2_identificador_externo as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
create policy fv2_identificador_externo_alterar on fv2_identificador_externo as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
grant select, insert, update on fv2_identificador_externo to fv2_app;
create unique index fv2_identificador_externo_uq on fv2_identificador_externo (organizacao_id, unidade_id, tipo, fonte, valor) where situacao = 'ATIVO';
create index fv2_identificador_externo_colaborador on fv2_identificador_externo (organizacao_id, unidade_id, colaborador_id);

-- 4) CONTRATO_COLABORADOR
create table fv2_contrato_colaborador (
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
  colaborador_id     uuid not null,
  salario_base_centavos bigint not null check (salario_base_centavos > 0),
  vigencia_inicio    date not null,
  vigencia_fim       date,
  situacao           text not null check (situacao in ('ATIVA', 'CANCELADA')),
  check (vigencia_fim is null or vigencia_fim >= vigencia_inicio),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_contrato_colaborador add constraint fv2_contrato_colaborador_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_contrato_colaborador_chave_uq on fv2_contrato_colaborador (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_contrato_colaborador_sem_delete before delete on fv2_contrato_colaborador for each row execute function fv2_proibir_exclusao();
create trigger fv2_contrato_colaborador_sem_truncate before truncate on fv2_contrato_colaborador for each statement execute function fv2_proibir_exclusao();
create trigger fv2_contrato_colaborador_versao before update on fv2_contrato_colaborador for each row execute function fv2_guardar_versao();
create constraint trigger fv2_contrato_colaborador_historico after insert or update on fv2_contrato_colaborador deferrable initially deferred
  for each row execute function fv2_exigir_historico('CONTRATO_COLABORADOR');
alter table fv2_contrato_colaborador enable row level security;
alter table fv2_contrato_colaborador force row level security;
create policy fv2_contrato_colaborador_escopo on fv2_contrato_colaborador
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_contrato_colaborador_ler on fv2_contrato_colaborador as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_contrato_colaborador_incluir on fv2_contrato_colaborador as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
create policy fv2_contrato_colaborador_alterar on fv2_contrato_colaborador as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
grant select, insert, update on fv2_contrato_colaborador to fv2_app;
create index fv2_contrato_colaborador_colaborador on fv2_contrato_colaborador (organizacao_id, unidade_id, colaborador_id);

-- 5) LOTACAO_COLABORADOR
create table fv2_lotacao_colaborador (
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
  colaborador_id     uuid not null,
  unidade_lotacao_id uuid not null,
  centro_custo       text,
  principal          boolean not null,
  vigencia_inicio    date not null,
  vigencia_fim       date,
  situacao           text not null check (situacao in ('ATIVA', 'CANCELADA')),
  check (vigencia_fim is null or vigencia_fim >= vigencia_inicio),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_lotacao_colaborador add constraint fv2_lotacao_colaborador_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_lotacao_colaborador_chave_uq on fv2_lotacao_colaborador (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_lotacao_colaborador_sem_delete before delete on fv2_lotacao_colaborador for each row execute function fv2_proibir_exclusao();
create trigger fv2_lotacao_colaborador_sem_truncate before truncate on fv2_lotacao_colaborador for each statement execute function fv2_proibir_exclusao();
create trigger fv2_lotacao_colaborador_versao before update on fv2_lotacao_colaborador for each row execute function fv2_guardar_versao();
create constraint trigger fv2_lotacao_colaborador_historico after insert or update on fv2_lotacao_colaborador deferrable initially deferred
  for each row execute function fv2_exigir_historico('LOTACAO_COLABORADOR');
alter table fv2_lotacao_colaborador enable row level security;
alter table fv2_lotacao_colaborador force row level security;
create policy fv2_lotacao_colaborador_escopo on fv2_lotacao_colaborador
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_lotacao_colaborador_ler on fv2_lotacao_colaborador as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_lotacao_colaborador_incluir on fv2_lotacao_colaborador as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
create policy fv2_lotacao_colaborador_alterar on fv2_lotacao_colaborador as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
grant select, insert, update on fv2_lotacao_colaborador to fv2_app;
create index fv2_lotacao_colaborador_colaborador on fv2_lotacao_colaborador (organizacao_id, unidade_id, colaborador_id);

-- 6) JORNADA_PREVISTA
create table fv2_jornada_prevista (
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
  colaborador_id     uuid not null,
  minutos_por_dia_semana jsonb not null check (jsonb_typeof(minutos_por_dia_semana) = 'array' and jsonb_array_length(minutos_por_dia_semana) = 7),
  vigencia_inicio    date not null,
  vigencia_fim       date,
  situacao           text not null check (situacao in ('ATIVA', 'CANCELADA')),
  check (vigencia_fim is null or vigencia_fim >= vigencia_inicio),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_jornada_prevista add constraint fv2_jornada_prevista_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_jornada_prevista_chave_uq on fv2_jornada_prevista (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_jornada_prevista_sem_delete before delete on fv2_jornada_prevista for each row execute function fv2_proibir_exclusao();
create trigger fv2_jornada_prevista_sem_truncate before truncate on fv2_jornada_prevista for each statement execute function fv2_proibir_exclusao();
create trigger fv2_jornada_prevista_versao before update on fv2_jornada_prevista for each row execute function fv2_guardar_versao();
create constraint trigger fv2_jornada_prevista_historico after insert or update on fv2_jornada_prevista deferrable initially deferred
  for each row execute function fv2_exigir_historico('JORNADA_PREVISTA');
alter table fv2_jornada_prevista enable row level security;
alter table fv2_jornada_prevista force row level security;
create policy fv2_jornada_prevista_escopo on fv2_jornada_prevista
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_jornada_prevista_ler on fv2_jornada_prevista as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_jornada_prevista_incluir on fv2_jornada_prevista as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir', 'financeiro_v2.colaboradores_conferir'])));
create policy fv2_jornada_prevista_alterar on fv2_jornada_prevista as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir', 'financeiro_v2.colaboradores_conferir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir', 'financeiro_v2.colaboradores_conferir'])));
grant select, insert, update on fv2_jornada_prevista to fv2_app;
create index fv2_jornada_prevista_colaborador on fv2_jornada_prevista (organizacao_id, unidade_id, colaborador_id);

-- 7) MARCACAO_PONTO
create table fv2_marcacao_ponto (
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
  colaborador_id     uuid not null,
  momento            timestamptz not null,
  competencia        text not null check (competencia ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  fonte              text not null,
  id_externo         text not null,
  revisao            text not null,
  situacao           text not null check (situacao in ('VALIDA', 'REMOVIDA_NA_ORIGEM', 'SUBSTITUIDA')),
  unidade_jornada_id uuid,
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_marcacao_ponto add constraint fv2_marcacao_ponto_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_marcacao_ponto_chave_uq on fv2_marcacao_ponto (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_marcacao_ponto_sem_delete before delete on fv2_marcacao_ponto for each row execute function fv2_proibir_exclusao();
create trigger fv2_marcacao_ponto_sem_truncate before truncate on fv2_marcacao_ponto for each statement execute function fv2_proibir_exclusao();
create trigger fv2_marcacao_ponto_versao before update on fv2_marcacao_ponto for each row execute function fv2_guardar_versao();
create constraint trigger fv2_marcacao_ponto_historico after insert or update on fv2_marcacao_ponto deferrable initially deferred
  for each row execute function fv2_exigir_historico('MARCACAO_PONTO');
alter table fv2_marcacao_ponto enable row level security;
alter table fv2_marcacao_ponto force row level security;
create policy fv2_marcacao_ponto_escopo on fv2_marcacao_ponto
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_marcacao_ponto_ler on fv2_marcacao_ponto as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_marcacao_ponto_incluir on fv2_marcacao_ponto as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
create policy fv2_marcacao_ponto_alterar on fv2_marcacao_ponto as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
grant select, insert, update on fv2_marcacao_ponto to fv2_app;
create index fv2_marcacao_ponto_colaborador on fv2_marcacao_ponto (organizacao_id, unidade_id, colaborador_id, momento);
create index fv2_marcacao_ponto_competencia on fv2_marcacao_ponto (organizacao_id, unidade_id, competencia);

-- 8) AJUSTE_PONTO
create table fv2_ajuste_ponto (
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
  colaborador_id     uuid not null,
  tipo               text not null check (tipo in ('INCLUIR', 'DESCONSIDERAR', 'ALTERAR_HORARIO', 'ABONAR')),
  marcacao_id        uuid,
  competencia        text not null,
  justificativa      text not null check (length(btrim(justificativa)) between 1 and 500),
  situacao           text not null check (situacao in ('ATIVO', 'CANCELADO')),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_ajuste_ponto add constraint fv2_ajuste_ponto_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_ajuste_ponto_chave_uq on fv2_ajuste_ponto (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_ajuste_ponto_sem_delete before delete on fv2_ajuste_ponto for each row execute function fv2_proibir_exclusao();
create trigger fv2_ajuste_ponto_sem_truncate before truncate on fv2_ajuste_ponto for each statement execute function fv2_proibir_exclusao();
create trigger fv2_ajuste_ponto_versao before update on fv2_ajuste_ponto for each row execute function fv2_guardar_versao();
create constraint trigger fv2_ajuste_ponto_historico after insert or update on fv2_ajuste_ponto deferrable initially deferred
  for each row execute function fv2_exigir_historico('AJUSTE_PONTO');
alter table fv2_ajuste_ponto enable row level security;
alter table fv2_ajuste_ponto force row level security;
create policy fv2_ajuste_ponto_escopo on fv2_ajuste_ponto
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_ajuste_ponto_ler on fv2_ajuste_ponto as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_ajuste_ponto_incluir on fv2_ajuste_ponto as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
create policy fv2_ajuste_ponto_alterar on fv2_ajuste_ponto as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
grant select, insert, update on fv2_ajuste_ponto to fv2_app;
create index fv2_ajuste_ponto_colaborador on fv2_ajuste_ponto (organizacao_id, unidade_id, colaborador_id);
create index fv2_ajuste_ponto_competencia on fv2_ajuste_ponto (organizacao_id, unidade_id, competencia);

-- 9) CONSOLIDADO_HORAS
create table fv2_consolidado_horas (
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
  colaborador_id     uuid not null,
  competencia        text not null,
  origem             text not null check (origem in ('MARCACOES', 'PONTO_EXTERNO')),
  totais             jsonb not null check (jsonb_typeof(totais) = 'object'),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_consolidado_horas add constraint fv2_consolidado_horas_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_consolidado_horas_chave_uq on fv2_consolidado_horas (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_consolidado_horas_sem_delete before delete on fv2_consolidado_horas for each row execute function fv2_proibir_exclusao();
create trigger fv2_consolidado_horas_sem_truncate before truncate on fv2_consolidado_horas for each statement execute function fv2_proibir_exclusao();
create trigger fv2_consolidado_horas_versao before update on fv2_consolidado_horas for each row execute function fv2_guardar_versao();
create constraint trigger fv2_consolidado_horas_historico after insert or update on fv2_consolidado_horas deferrable initially deferred
  for each row execute function fv2_exigir_historico('CONSOLIDADO_HORAS');
alter table fv2_consolidado_horas enable row level security;
alter table fv2_consolidado_horas force row level security;
create policy fv2_consolidado_horas_escopo on fv2_consolidado_horas
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_consolidado_horas_ler on fv2_consolidado_horas as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_consolidado_horas_incluir on fv2_consolidado_horas as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
create policy fv2_consolidado_horas_alterar on fv2_consolidado_horas as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
grant select, insert, update on fv2_consolidado_horas to fv2_app;
create index fv2_consolidado_horas_colaborador on fv2_consolidado_horas (organizacao_id, unidade_id, colaborador_id);
create index fv2_consolidado_horas_competencia on fv2_consolidado_horas (organizacao_id, unidade_id, competencia);

-- 10) REGRA_TRABALHISTA
create table fv2_regra_trabalhista (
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
  tipo               text not null check (tipo in ('ADICIONAL_NOTURNO', 'HORA_EXTRA', 'DSR', 'FERIADO', 'BANCO_DE_HORAS', 'FALTA', 'ENCARGO_PATRONAL', 'DIVISOR_HORAS')),
  codigo             text,
  fonte              jsonb not null check (jsonb_typeof(fonte) = 'object' and length(btrim(coalesce(fonte->>'referencia', ''))) > 0),
  parametros         jsonb not null check (jsonb_typeof(parametros) = 'object'),
  vigencia_inicio    date not null,
  vigencia_fim       date,
  situacao           text not null check (situacao in ('ATIVA', 'CANCELADA')),
  check (vigencia_fim is null or vigencia_fim >= vigencia_inicio),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_regra_trabalhista add constraint fv2_regra_trabalhista_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_regra_trabalhista_chave_uq on fv2_regra_trabalhista (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_regra_trabalhista_sem_delete before delete on fv2_regra_trabalhista for each row execute function fv2_proibir_exclusao();
create trigger fv2_regra_trabalhista_sem_truncate before truncate on fv2_regra_trabalhista for each statement execute function fv2_proibir_exclusao();
create trigger fv2_regra_trabalhista_versao before update on fv2_regra_trabalhista for each row execute function fv2_guardar_versao();
create constraint trigger fv2_regra_trabalhista_historico after insert or update on fv2_regra_trabalhista deferrable initially deferred
  for each row execute function fv2_exigir_historico('REGRA_TRABALHISTA');
alter table fv2_regra_trabalhista enable row level security;
alter table fv2_regra_trabalhista force row level security;
create policy fv2_regra_trabalhista_escopo on fv2_regra_trabalhista
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_regra_trabalhista_ler on fv2_regra_trabalhista as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_regra_trabalhista_incluir on fv2_regra_trabalhista as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_aprovar_folha'])));
create policy fv2_regra_trabalhista_alterar on fv2_regra_trabalhista as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_aprovar_folha']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_aprovar_folha'])));
grant select, insert, update on fv2_regra_trabalhista to fv2_app;

-- 11) RUBRICA_FOLHA
create table fv2_rubrica_folha (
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
  codigo             text not null,
  natureza           text not null check (natureza in ('PROVENTO', 'DESCONTO', 'ENCARGO_PATRONAL', 'INFORMATIVA')),
  categoria_codigo   text,
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_rubrica_folha add constraint fv2_rubrica_folha_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_rubrica_folha_chave_uq on fv2_rubrica_folha (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_rubrica_folha_sem_delete before delete on fv2_rubrica_folha for each row execute function fv2_proibir_exclusao();
create trigger fv2_rubrica_folha_sem_truncate before truncate on fv2_rubrica_folha for each statement execute function fv2_proibir_exclusao();
create trigger fv2_rubrica_folha_versao before update on fv2_rubrica_folha for each row execute function fv2_guardar_versao();
create constraint trigger fv2_rubrica_folha_historico after insert or update on fv2_rubrica_folha deferrable initially deferred
  for each row execute function fv2_exigir_historico('RUBRICA_FOLHA');
alter table fv2_rubrica_folha enable row level security;
alter table fv2_rubrica_folha force row level security;
create policy fv2_rubrica_folha_escopo on fv2_rubrica_folha
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_rubrica_folha_ler on fv2_rubrica_folha as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_rubrica_folha_incluir on fv2_rubrica_folha as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_aprovar_folha'])));
create policy fv2_rubrica_folha_alterar on fv2_rubrica_folha as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_aprovar_folha']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_aprovar_folha'])));
grant select, insert, update on fv2_rubrica_folha to fv2_app;

-- 12) FOLHA_COMPETENCIA
create table fv2_folha_competencia (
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
  competencia        text not null check (competencia ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  origem             text not null check (origem in ('FOLHA_OFICIAL', 'DP')),
  versao_folha       integer not null check (versao_folha >= 1),
  versao_anterior_id uuid,
  estado             text not null check (estado in ('IMPORTADA', 'PENDENTE_CONFERENCIA', 'DIVERGENTE', 'CONFERIDA', 'APROVADA', 'CONTABILIZADA', 'SUBSTITUIDA')),
  itens              jsonb not null check (jsonb_typeof(itens) = 'array'),
  importada_por      uuid not null,
  aprovada_por       uuid,
  check (aprovada_por is null or aprovada_por <> importada_por),
  unique (organizacao_id, unidade_id, competencia, origem, versao_folha),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_folha_competencia add constraint fv2_folha_competencia_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_folha_competencia_chave_uq on fv2_folha_competencia (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_folha_competencia_sem_delete before delete on fv2_folha_competencia for each row execute function fv2_proibir_exclusao();
create trigger fv2_folha_competencia_sem_truncate before truncate on fv2_folha_competencia for each statement execute function fv2_proibir_exclusao();
create trigger fv2_folha_competencia_versao before update on fv2_folha_competencia for each row execute function fv2_guardar_versao();
create constraint trigger fv2_folha_competencia_historico after insert or update on fv2_folha_competencia deferrable initially deferred
  for each row execute function fv2_exigir_historico('FOLHA_COMPETENCIA');
alter table fv2_folha_competencia enable row level security;
alter table fv2_folha_competencia force row level security;
create policy fv2_folha_competencia_escopo on fv2_folha_competencia
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_folha_competencia_ler on fv2_folha_competencia as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_folha_competencia_incluir on fv2_folha_competencia as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir', 'financeiro_v2.colaboradores_aprovar_folha'])));
create policy fv2_folha_competencia_alterar on fv2_folha_competencia as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir', 'financeiro_v2.colaboradores_aprovar_folha']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir', 'financeiro_v2.colaboradores_aprovar_folha'])));
grant select, insert, update on fv2_folha_competencia to fv2_app;
create index fv2_folha_competencia_competencia on fv2_folha_competencia (organizacao_id, unidade_id, competencia);

-- 13) AJUSTE_RETROATIVO
create table fv2_ajuste_retroativo (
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
  folha_id           uuid not null,
  competencia        text not null,
  colaborador_id     uuid not null,
  diferenca_centavos bigint not null check (diferenca_centavos <> 0),
  situacao           text not null check (situacao in ('PENDENTE', 'APROVADO', 'CONTABILIZADO', 'CANCELADO')),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_ajuste_retroativo add constraint fv2_ajuste_retroativo_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_ajuste_retroativo_chave_uq on fv2_ajuste_retroativo (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_ajuste_retroativo_sem_delete before delete on fv2_ajuste_retroativo for each row execute function fv2_proibir_exclusao();
create trigger fv2_ajuste_retroativo_sem_truncate before truncate on fv2_ajuste_retroativo for each statement execute function fv2_proibir_exclusao();
create trigger fv2_ajuste_retroativo_versao before update on fv2_ajuste_retroativo for each row execute function fv2_guardar_versao();
create constraint trigger fv2_ajuste_retroativo_historico after insert or update on fv2_ajuste_retroativo deferrable initially deferred
  for each row execute function fv2_exigir_historico('AJUSTE_RETROATIVO');
alter table fv2_ajuste_retroativo enable row level security;
alter table fv2_ajuste_retroativo force row level security;
create policy fv2_ajuste_retroativo_escopo on fv2_ajuste_retroativo
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_ajuste_retroativo_ler on fv2_ajuste_retroativo as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_ajuste_retroativo_incluir on fv2_ajuste_retroativo as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir', 'financeiro_v2.colaboradores_aprovar_folha'])));
create policy fv2_ajuste_retroativo_alterar on fv2_ajuste_retroativo as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir', 'financeiro_v2.colaboradores_aprovar_folha']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir', 'financeiro_v2.colaboradores_aprovar_folha'])));
grant select, insert, update on fv2_ajuste_retroativo to fv2_app;
create index fv2_ajuste_retroativo_colaborador on fv2_ajuste_retroativo (organizacao_id, unidade_id, colaborador_id);
create index fv2_ajuste_retroativo_competencia on fv2_ajuste_retroativo (organizacao_id, unidade_id, competencia);

-- 14) BENEFICIO_COLABORADOR
create table fv2_beneficio_colaborador (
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
  colaborador_id     uuid not null,
  tipo               text not null check (tipo in ('VR', 'VA', 'VT', 'ADIANTAMENTO', 'PLANO_SAUDE', 'OUTRO')),
  competencia        text not null,
  valor_centavos     bigint not null check (valor_centavos > 0),
  obrigacao_id       uuid,
  situacao           text not null check (situacao in ('ATIVO', 'CANCELADO')),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_beneficio_colaborador add constraint fv2_beneficio_colaborador_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_beneficio_colaborador_chave_uq on fv2_beneficio_colaborador (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_beneficio_colaborador_sem_delete before delete on fv2_beneficio_colaborador for each row execute function fv2_proibir_exclusao();
create trigger fv2_beneficio_colaborador_sem_truncate before truncate on fv2_beneficio_colaborador for each statement execute function fv2_proibir_exclusao();
create trigger fv2_beneficio_colaborador_versao before update on fv2_beneficio_colaborador for each row execute function fv2_guardar_versao();
create constraint trigger fv2_beneficio_colaborador_historico after insert or update on fv2_beneficio_colaborador deferrable initially deferred
  for each row execute function fv2_exigir_historico('BENEFICIO_COLABORADOR');
alter table fv2_beneficio_colaborador enable row level security;
alter table fv2_beneficio_colaborador force row level security;
create policy fv2_beneficio_colaborador_escopo on fv2_beneficio_colaborador
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_beneficio_colaborador_ler on fv2_beneficio_colaborador as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_beneficio_colaborador_incluir on fv2_beneficio_colaborador as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
create policy fv2_beneficio_colaborador_alterar on fv2_beneficio_colaborador as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
grant select, insert, update on fv2_beneficio_colaborador to fv2_app;
create unique index fv2_beneficio_obrigacao_uq on fv2_beneficio_colaborador (organizacao_id, unidade_id, obrigacao_id, colaborador_id) where obrigacao_id is not null;
create index fv2_beneficio_colaborador_colaborador on fv2_beneficio_colaborador (organizacao_id, unidade_id, colaborador_id);
create index fv2_beneficio_colaborador_competencia on fv2_beneficio_colaborador (organizacao_id, unidade_id, competencia);

-- 15) SINCRONIZACAO_PONTO
create table fv2_sincronizacao_ponto (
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
  fornecedor         text not null,
  modo               text not null check (modo in ('MANUAL', 'INCREMENTAL')),
  situacao           text not null check (situacao in ('EXECUTANDO', 'CONCLUIDA', 'CONCLUIDA_COM_ERROS', 'FALHOU')),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_sincronizacao_ponto add constraint fv2_sincronizacao_ponto_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_sincronizacao_ponto_chave_uq on fv2_sincronizacao_ponto (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_sincronizacao_ponto_sem_delete before delete on fv2_sincronizacao_ponto for each row execute function fv2_proibir_exclusao();
create trigger fv2_sincronizacao_ponto_sem_truncate before truncate on fv2_sincronizacao_ponto for each statement execute function fv2_proibir_exclusao();
create trigger fv2_sincronizacao_ponto_versao before update on fv2_sincronizacao_ponto for each row execute function fv2_guardar_versao();
create constraint trigger fv2_sincronizacao_ponto_historico after insert or update on fv2_sincronizacao_ponto deferrable initially deferred
  for each row execute function fv2_exigir_historico('SINCRONIZACAO_PONTO');
alter table fv2_sincronizacao_ponto enable row level security;
alter table fv2_sincronizacao_ponto force row level security;
create policy fv2_sincronizacao_ponto_escopo on fv2_sincronizacao_ponto
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_sincronizacao_ponto_ler on fv2_sincronizacao_ponto as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_sincronizacao_ponto_incluir on fv2_sincronizacao_ponto as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
create policy fv2_sincronizacao_ponto_alterar on fv2_sincronizacao_ponto as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
grant select, insert, update on fv2_sincronizacao_ponto to fv2_app;

-- 16) CONSULTA_SENSIVEL
create table fv2_consulta_sensivel (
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
  colaborador_id     uuid,
  competencia        text,
  motivo             text not null check (length(btrim(motivo)) between 1 and 300),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_consulta_sensivel add constraint fv2_consulta_sensivel_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_consulta_sensivel_chave_uq on fv2_consulta_sensivel (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_consulta_sensivel_sem_delete before delete on fv2_consulta_sensivel for each row execute function fv2_proibir_exclusao();
create trigger fv2_consulta_sensivel_sem_truncate before truncate on fv2_consulta_sensivel for each statement execute function fv2_proibir_exclusao();
create trigger fv2_consulta_sensivel_versao before update on fv2_consulta_sensivel for each row execute function fv2_guardar_versao();
create constraint trigger fv2_consulta_sensivel_historico after insert or update on fv2_consulta_sensivel deferrable initially deferred
  for each row execute function fv2_exigir_historico('CONSULTA_SENSIVEL');
alter table fv2_consulta_sensivel enable row level security;
alter table fv2_consulta_sensivel force row level security;
create policy fv2_consulta_sensivel_escopo on fv2_consulta_sensivel
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_consulta_sensivel_ler on fv2_consulta_sensivel as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_consulta_sensivel_incluir on fv2_consulta_sensivel as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_sensivel', 'financeiro_v2.colaboradores_aprovar_folha'])));
create policy fv2_consulta_sensivel_alterar on fv2_consulta_sensivel as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_sensivel', 'financeiro_v2.colaboradores_aprovar_folha']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_sensivel', 'financeiro_v2.colaboradores_aprovar_folha'])));
grant select, insert, update on fv2_consulta_sensivel to fv2_app;
create index fv2_consulta_sensivel_colaborador on fv2_consulta_sensivel (organizacao_id, unidade_id, colaborador_id);
create index fv2_consulta_sensivel_competencia on fv2_consulta_sensivel (organizacao_id, unidade_id, competencia);

-- Regras de banco (uma função por tabela: PL/pgSQL não garante curto-circuito ao ler campos de NEW).
-- Marcação nunca muda de colaborador/fonte/id externo; folha fechada não muda itens; versões com vigência não se reescrevem.
create function fv2_marcacao_ponto_imutavel() returns trigger language plpgsql as $f$
begin
  if (new.colaborador_id, new.fonte, new.id_externo) is distinct from (old.colaborador_id, old.fonte, old.id_externo) then
    raise exception 'FV2: a marcação não muda de colaborador, fonte ou id externo' using errcode = 'FV010';
  end if;
  return new;
end $f$;
create trigger fv2_marcacao_ponto_imutavel before update on fv2_marcacao_ponto for each row execute function fv2_marcacao_ponto_imutavel();

create function fv2_folha_competencia_imutavel() returns trigger language plpgsql as $f$
begin
  if old.estado in ('APROVADA', 'CONTABILIZADA', 'SUBSTITUIDA') and new.itens is distinct from old.itens then
    raise exception 'FV2: folha fechada não muda itens — gere nova versão ou ajuste retroativo' using errcode = 'FV010';
  end if;
  if old.estado in ('CONTABILIZADA', 'SUBSTITUIDA') and new.estado <> old.estado then
    raise exception 'FV2: folha % não muda de estado', old.estado using errcode = 'FV010';
  end if;
  return new;
end $f$;
create trigger fv2_folha_competencia_imutavel before update on fv2_folha_competencia for each row execute function fv2_folha_competencia_imutavel();

create function fv2_versao_com_vigencia_imutavel() returns trigger language plpgsql as $f$
declare
  livres text[] := array['versao', 'atualizado_em', 'atualizado_por', 'vigencia_fim', 'situacao', 'extras'];
begin
  if (to_jsonb(old) - livres) is distinct from (to_jsonb(new) - livres) then
    raise exception 'FV2: versão com vigência não se reescreve — encerre e crie a seguinte' using errcode = 'FV010';
  end if;
  return new;
end $f$;
create trigger fv2_regra_trabalhista_imutavel before update on fv2_regra_trabalhista for each row execute function fv2_versao_com_vigencia_imutavel();
create trigger fv2_contrato_colaborador_imutavel before update on fv2_contrato_colaborador for each row execute function fv2_versao_com_vigencia_imutavel();
create trigger fv2_lotacao_colaborador_imutavel before update on fv2_lotacao_colaborador for each row execute function fv2_versao_com_vigencia_imutavel();
create trigger fv2_jornada_prevista_imutavel before update on fv2_jornada_prevista for each row execute function fv2_versao_com_vigencia_imutavel();

-- Tipos do histórico.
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
    when 'RELACAO_COMPARTILHADA' then 'fv2_relacao_compartilhada' when 'COBRANCA_COMPARTILHADA' then 'fv2_cobranca_compartilhada'
    when 'COLABORADOR' then 'fv2_colaborador' when 'IDENTIFICADOR_EXTERNO' then 'fv2_identificador_externo' when 'CONTRATO_COLABORADOR' then 'fv2_contrato_colaborador' when 'LOTACAO_COLABORADOR' then 'fv2_lotacao_colaborador' when 'JORNADA_PREVISTA' then 'fv2_jornada_prevista' when 'MARCACAO_PONTO' then 'fv2_marcacao_ponto' when 'AJUSTE_PONTO' then 'fv2_ajuste_ponto' when 'CONSOLIDADO_HORAS' then 'fv2_consolidado_horas' when 'REGRA_TRABALHISTA' then 'fv2_regra_trabalhista' when 'RUBRICA_FOLHA' then 'fv2_rubrica_folha' when 'FOLHA_COMPETENCIA' then 'fv2_folha_competencia' when 'AJUSTE_RETROATIVO' then 'fv2_ajuste_retroativo' when 'BENEFICIO_COLABORADOR' then 'fv2_beneficio_colaborador' when 'SINCRONIZACAO_PONTO' then 'fv2_sincronizacao_ponto' when 'CONSULTA_SENSIVEL' then 'fv2_consulta_sensivel'
  end::regclass
$$;
revoke create on schema financeiro_v2 from fv2_guardiao; revoke fv2_guardiao from current_user;
insert into financeiro_v2.fv2_migracao (nome, sha256, sha256_aplicado) values ('0040_colaboradores.sql', 'a86c5490ebfaabbf39e6ca9437aeaaa30f5fffc158a2dc402f6d06934c238a14', 'a86c5490ebfaabbf39e6ca9437aeaaa30f5fffc158a2dc402f6d06934c238a14');

-- ------------------------------------------------------------------------- 0041_colaboradores_gestao_salarial.sql (arquivo 3281e517e1b08b9ffbb1ed2147362459a6bfef9aa8b9fc46ebf08acbb92cdf4e)
grant fv2_guardiao to current_user; grant create on schema financeiro_v2 to fv2_guardiao;
-- =====================================================================================================================
-- Financeiro v2 — migração 0041: COLABORADORES, FASE 3 — gestão salarial contínua (Financeiro 3.0, 08/12/2026)
--
-- PROPOSTA. Depende da 0040 (não aplicada em produção). Espelho de dominio/gestaoSalarial.js e aplicacao/gestaoSalarial.js.
--
--   * Empresa empregadora por colaborador (fv2_vinculo_empregaticio): cada FONTE que informa um CNPJ fica registrada (relatório de
--     eventos, folha do Fortes, gestão) e só a confirmação por documento individual decide. Fontes divergentes ficam PENDENTES —
--     nenhuma substitui a outra.
--   * Eventos do colaborador (fv2_evento_colaborador): férias, afastamentos, atestados, faltas, atrasos, quebra de caixa,
--     gratificações, bonificações e observações — alimentam a provisão e o relatório mensal para a contabilidade.
--   * Provisão salarial (fv2_provisao_salarial): uma linha por colaborador e competência, recalculada (com versão e histórico) pela
--     rotina mensal/diária. É PREVISÃO: não é conta a pagar, não aceita baixa e nunca vira obrigação sozinha. Só a contabilização da
--     folha APROVADA (chave FV2_COLABORADORES_CONTABILIZACAO) cria a obrigação real e liga a provisão a ela.
--   * Exportações do fechamento (fv2_exportacao_eventos): modelos de exportação configuráveis e o histórico de cada arquivo gerado
--     (versão, formato, impressão digital SHA-256, quem gerou).
--   * Regra trabalhista VENCIMENTO (parametrizada por código: SALARIO, FERIAS, RESCISAO, FGTS, INSS, IRRF...).
--   * Nenhuma ação nova: as cinco ações de Colaboradores (0040) cobrem leitura, gestão, conferência e aprovação. Leitura das tabelas
--     novas exige colaboradores_ver (além da sessão operacional); valores ficam na aplicação, mascarados sem colaboradores_sensivel.
-- =====================================================================================================================

-- 1) Regras VENCIMENTO, CLASSIFICACAO_CONTABIL (natureza → categoria; desconto → destino) e PROPORCIONALIDADE (método do salário proporcional).
alter table fv2_regra_trabalhista drop constraint if exists fv2_regra_trabalhista_tipo_check;
alter table fv2_regra_trabalhista add constraint fv2_regra_trabalhista_tipo_check check (tipo in ('ADICIONAL_NOTURNO', 'HORA_EXTRA', 'DSR', 'FERIADO', 'BANCO_DE_HORAS', 'FALTA', 'ENCARGO_PATRONAL', 'DIVISOR_HORAS', 'VENCIMENTO', 'CLASSIFICACAO_CONTABIL', 'PROPORCIONALIDADE'));

-- 2) VINCULO_EMPREGATICIO — CNPJ empregador informado por cada fonte; confirmado só por documento individual
create table fv2_vinculo_empregaticio (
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
  colaborador_id     uuid not null,
  cnpj               text not null check (cnpj ~ '^[0-9]{14}$'),
  nome               text not null check (length(btrim(nome)) between 1 and 200),
  fonte              text not null check (fonte in ('RELATORIO_EVENTOS', 'FOLHA_FORTES', 'GESTAO', 'DOCUMENTO_INDIVIDUAL')),
  situacao           text not null check (situacao in ('INFORMADO', 'CONFIRMADO', 'DESCARTADO')),
  vigencia_inicio    date,
  vigencia_fim       date,
  check (situacao <> 'CONFIRMADO' or (fonte = 'DOCUMENTO_INDIVIDUAL' and vigencia_inicio is not null and length(btrim(coalesce(extras->>'documentoReferencia', ''))) > 0)),
  check (vigencia_fim is null or vigencia_fim >= vigencia_inicio),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_vinculo_empregaticio add constraint fv2_vinculo_empregaticio_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_vinculo_empregaticio_chave_uq on fv2_vinculo_empregaticio (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_vinculo_empregaticio_sem_delete before delete on fv2_vinculo_empregaticio for each row execute function fv2_proibir_exclusao();
create trigger fv2_vinculo_empregaticio_sem_truncate before truncate on fv2_vinculo_empregaticio for each statement execute function fv2_proibir_exclusao();
create trigger fv2_vinculo_empregaticio_versao before update on fv2_vinculo_empregaticio for each row execute function fv2_guardar_versao();
create constraint trigger fv2_vinculo_empregaticio_historico after insert or update on fv2_vinculo_empregaticio deferrable initially deferred
  for each row execute function fv2_exigir_historico('VINCULO_EMPREGATICIO');
alter table fv2_vinculo_empregaticio enable row level security;
alter table fv2_vinculo_empregaticio force row level security;
create policy fv2_vinculo_empregaticio_escopo on fv2_vinculo_empregaticio
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_vinculo_empregaticio_ler on fv2_vinculo_empregaticio as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_vinculo_empregaticio_incluir on fv2_vinculo_empregaticio as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir', 'financeiro_v2.colaboradores_conferir'])));
create policy fv2_vinculo_empregaticio_alterar on fv2_vinculo_empregaticio as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
grant select, insert, update on fv2_vinculo_empregaticio to fv2_app;
create index fv2_vinculo_empregaticio_colaborador on fv2_vinculo_empregaticio (organizacao_id, unidade_id, colaborador_id);

-- 3) EVENTO_COLABORADOR — férias, afastamentos, faltas, atrasos e proventos informados pela gestão
create table fv2_evento_colaborador (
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
  colaborador_id     uuid not null,
  tipo               text not null check (tipo in ('FERIAS', 'AFASTAMENTO', 'ATESTADO', 'FALTA', 'ATRASO', 'QUEBRA_DE_CAIXA', 'GRATIFICACAO', 'BONIFICACAO', 'OBSERVACAO')),
  competencia        text not null check (competencia ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  inicio             date,
  fim                date,
  segundos           integer check (segundos is null or segundos > 0),
  valor_centavos     bigint check (valor_centavos is null or valor_centavos > 0),
  situacao           text not null check (situacao in ('ATIVO', 'CANCELADO')),
  check (fim is null or (inicio is not null and fim >= inicio)),
  check (tipo not in ('FERIAS', 'AFASTAMENTO', 'ATESTADO', 'FALTA') or inicio is not null),
  check (tipo not in ('QUEBRA_DE_CAIXA', 'GRATIFICACAO', 'BONIFICACAO') or valor_centavos is not null),
  check (tipo <> 'ATRASO' or segundos is not null),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_evento_colaborador add constraint fv2_evento_colaborador_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_evento_colaborador_chave_uq on fv2_evento_colaborador (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_evento_colaborador_sem_delete before delete on fv2_evento_colaborador for each row execute function fv2_proibir_exclusao();
create trigger fv2_evento_colaborador_sem_truncate before truncate on fv2_evento_colaborador for each statement execute function fv2_proibir_exclusao();
create trigger fv2_evento_colaborador_versao before update on fv2_evento_colaborador for each row execute function fv2_guardar_versao();
create constraint trigger fv2_evento_colaborador_historico after insert or update on fv2_evento_colaborador deferrable initially deferred
  for each row execute function fv2_exigir_historico('EVENTO_COLABORADOR');
alter table fv2_evento_colaborador enable row level security;
alter table fv2_evento_colaborador force row level security;
create policy fv2_evento_colaborador_escopo on fv2_evento_colaborador
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_evento_colaborador_ler on fv2_evento_colaborador as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_evento_colaborador_incluir on fv2_evento_colaborador as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
create policy fv2_evento_colaborador_alterar on fv2_evento_colaborador as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
grant select, insert, update on fv2_evento_colaborador to fv2_app;
create index fv2_evento_colaborador_colaborador on fv2_evento_colaborador (organizacao_id, unidade_id, colaborador_id);
create index fv2_evento_colaborador_competencia on fv2_evento_colaborador (organizacao_id, unidade_id, competencia);

-- 4) PROVISAO_SALARIAL — previsão por colaborador e competência (nunca é conta a pagar)
create table fv2_provisao_salarial (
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
  colaborador_id     uuid not null,
  competencia        text not null check (competencia ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  situacao           text not null check (situacao in ('COMPLETA', 'PARCIAL', 'SEM_SALARIO', 'SEM_VINCULO')),
  estado             text not null check (estado in ('PREVISTA', 'CONVERTIDA', 'ENCERRADA')),
  bruto_previsto_centavos  bigint not null check (bruto_previsto_centavos >= 0),
  liquido_previsto_centavos bigint not null,
  vencimento_legal   date,
  data_operacional   date,
  obrigacao_id       uuid,
  check (estado <> 'CONVERTIDA' or obrigacao_id is not null),
  check (data_operacional is null or (vencimento_legal is not null and data_operacional <= vencimento_legal)),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_provisao_salarial add constraint fv2_provisao_salarial_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_provisao_salarial_chave_uq on fv2_provisao_salarial (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_provisao_salarial_sem_delete before delete on fv2_provisao_salarial for each row execute function fv2_proibir_exclusao();
create trigger fv2_provisao_salarial_sem_truncate before truncate on fv2_provisao_salarial for each statement execute function fv2_proibir_exclusao();
create trigger fv2_provisao_salarial_versao before update on fv2_provisao_salarial for each row execute function fv2_guardar_versao();
create constraint trigger fv2_provisao_salarial_historico after insert or update on fv2_provisao_salarial deferrable initially deferred
  for each row execute function fv2_exigir_historico('PROVISAO_SALARIAL');
alter table fv2_provisao_salarial enable row level security;
alter table fv2_provisao_salarial force row level security;
create policy fv2_provisao_salarial_escopo on fv2_provisao_salarial
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_provisao_salarial_ler on fv2_provisao_salarial as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_provisao_salarial_incluir on fv2_provisao_salarial as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir', 'financeiro_v2.colaboradores_aprovar_folha'])));
create policy fv2_provisao_salarial_alterar on fv2_provisao_salarial as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir', 'financeiro_v2.colaboradores_aprovar_folha']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir', 'financeiro_v2.colaboradores_aprovar_folha'])));
grant select, insert, update on fv2_provisao_salarial to fv2_app;
create index fv2_provisao_salarial_colaborador on fv2_provisao_salarial (organizacao_id, unidade_id, colaborador_id);
create index fv2_provisao_salarial_competencia on fv2_provisao_salarial (organizacao_id, unidade_id, competencia);
create index fv2_provisao_salarial_vencimento on fv2_provisao_salarial (organizacao_id, unidade_id, vencimento_legal);

-- 5) EXPORTACAO_EVENTOS — modelos de exportação e histórico de arquivos gerados para a contabilidade
create table fv2_exportacao_eventos (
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
  tipo               text not null check (tipo in ('MODELO', 'EXPORTACAO')),
  competencia        text check (competencia is null or competencia ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  formato            text check (formato is null or formato in ('XLSX', 'CSV', 'PDF')),
  versao_exportacao  integer check (versao_exportacao is null or versao_exportacao >= 1),
  sha256             text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  situacao           text not null check (situacao in ('ATIVO', 'INATIVO')),
  check (tipo <> 'EXPORTACAO' or (competencia is not null and formato is not null and versao_exportacao is not null and sha256 is not null)),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_exportacao_eventos add constraint fv2_exportacao_eventos_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_exportacao_eventos_chave_uq on fv2_exportacao_eventos (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_exportacao_eventos_sem_delete before delete on fv2_exportacao_eventos for each row execute function fv2_proibir_exclusao();
create trigger fv2_exportacao_eventos_sem_truncate before truncate on fv2_exportacao_eventos for each statement execute function fv2_proibir_exclusao();
create trigger fv2_exportacao_eventos_versao before update on fv2_exportacao_eventos for each row execute function fv2_guardar_versao();
create constraint trigger fv2_exportacao_eventos_historico after insert or update on fv2_exportacao_eventos deferrable initially deferred
  for each row execute function fv2_exigir_historico('EXPORTACAO_EVENTOS');
alter table fv2_exportacao_eventos enable row level security;
alter table fv2_exportacao_eventos force row level security;
create policy fv2_exportacao_eventos_escopo on fv2_exportacao_eventos
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_exportacao_eventos_ler on fv2_exportacao_eventos as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_exportacao_eventos_incluir on fv2_exportacao_eventos as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
create policy fv2_exportacao_eventos_alterar on fv2_exportacao_eventos as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
grant select, insert, update on fv2_exportacao_eventos to fv2_app;
create index fv2_exportacao_eventos_competencia on fv2_exportacao_eventos (organizacao_id, unidade_id, competencia);

-- 6) Uma provisão por colaborador e competência; uma obrigação nunca é ligada a duas provisões.
create unique index fv2_provisao_salarial_colaborador_competencia_uq on fv2_provisao_salarial (organizacao_id, unidade_id, colaborador_id, competencia);
create unique index fv2_provisao_salarial_obrigacao_uq on fv2_provisao_salarial (organizacao_id, unidade_id, obrigacao_id) where obrigacao_id is not null;
-- Uma única confirmação vigente por colaborador (a anterior é encerrada antes).
create unique index fv2_vinculo_empregaticio_confirmado_uq on fv2_vinculo_empregaticio (organizacao_id, unidade_id, colaborador_id) where situacao = 'CONFIRMADO' and vigencia_fim is null;

-- 7) Provisão convertida não volta a ser previsão nem muda de obrigação; exportação gerada é imutável.
create function fv2_provisao_salarial_conversao() returns trigger language plpgsql as $f$
begin
  if old.estado = 'CONVERTIDA' and (new.estado <> 'CONVERTIDA' or new.obrigacao_id is distinct from old.obrigacao_id) then
    raise exception 'FV2: provisão convertida em obrigação não volta a ser previsão' using errcode = 'FV010';
  end if;
  if (new.colaborador_id, new.competencia) is distinct from (old.colaborador_id, old.competencia) then
    raise exception 'FV2: a provisão não muda de colaborador nem de competência' using errcode = 'FV010';
  end if;
  return new;
end $f$;
create trigger fv2_provisao_salarial_conversao before update on fv2_provisao_salarial for each row execute function fv2_provisao_salarial_conversao();

create function fv2_exportacao_eventos_imutavel() returns trigger language plpgsql as $f$
begin
  if old.tipo = 'EXPORTACAO' and (to_jsonb(old) - array['versao', 'atualizado_em', 'atualizado_por', 'situacao']) is distinct from (to_jsonb(new) - array['versao', 'atualizado_em', 'atualizado_por', 'situacao']) then
    raise exception 'FV2: exportação gerada não se reescreve — gere a versão seguinte' using errcode = 'FV010';
  end if;
  return new;
end $f$;
create trigger fv2_exportacao_eventos_imutavel before update on fv2_exportacao_eventos for each row execute function fv2_exportacao_eventos_imutavel();

create function fv2_vinculo_empregaticio_imutavel() returns trigger language plpgsql as $f$
declare
  livres text[] := array['versao', 'atualizado_em', 'atualizado_por', 'vigencia_fim', 'situacao', 'extras'];
begin
  if (to_jsonb(old) - livres) is distinct from (to_jsonb(new) - livres) then
    raise exception 'FV2: vínculo informado não se reescreve — registre outro e descarte/encerre este' using errcode = 'FV010';
  end if;
  if old.situacao = 'CONFIRMADO' and new.situacao = 'INFORMADO' then
    raise exception 'FV2: confirmação não volta a ser só informação' using errcode = 'FV010';
  end if;
  return new;
end $f$;
create trigger fv2_vinculo_empregaticio_imutavel before update on fv2_vinculo_empregaticio for each row execute function fv2_vinculo_empregaticio_imutavel();

-- 8) Tipos do histórico.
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
    when 'RELACAO_COMPARTILHADA' then 'fv2_relacao_compartilhada' when 'COBRANCA_COMPARTILHADA' then 'fv2_cobranca_compartilhada'
    when 'COLABORADOR' then 'fv2_colaborador' when 'IDENTIFICADOR_EXTERNO' then 'fv2_identificador_externo' when 'CONTRATO_COLABORADOR' then 'fv2_contrato_colaborador' when 'LOTACAO_COLABORADOR' then 'fv2_lotacao_colaborador' when 'JORNADA_PREVISTA' then 'fv2_jornada_prevista' when 'MARCACAO_PONTO' then 'fv2_marcacao_ponto' when 'AJUSTE_PONTO' then 'fv2_ajuste_ponto' when 'CONSOLIDADO_HORAS' then 'fv2_consolidado_horas' when 'REGRA_TRABALHISTA' then 'fv2_regra_trabalhista' when 'RUBRICA_FOLHA' then 'fv2_rubrica_folha' when 'FOLHA_COMPETENCIA' then 'fv2_folha_competencia' when 'AJUSTE_RETROATIVO' then 'fv2_ajuste_retroativo' when 'BENEFICIO_COLABORADOR' then 'fv2_beneficio_colaborador' when 'SINCRONIZACAO_PONTO' then 'fv2_sincronizacao_ponto' when 'CONSULTA_SENSIVEL' then 'fv2_consulta_sensivel'
    when 'VINCULO_EMPREGATICIO' then 'fv2_vinculo_empregaticio' when 'EVENTO_COLABORADOR' then 'fv2_evento_colaborador' when 'PROVISAO_SALARIAL' then 'fv2_provisao_salarial' when 'EXPORTACAO_EVENTOS' then 'fv2_exportacao_eventos'
  end::regclass
$$;
revoke create on schema financeiro_v2 from fv2_guardiao; revoke fv2_guardiao from current_user;
insert into financeiro_v2.fv2_migracao (nome, sha256, sha256_aplicado) values ('0041_colaboradores_gestao_salarial.sql', '3281e517e1b08b9ffbb1ed2147362459a6bfef9aa8b9fc46ebf08acbb92cdf4e', '3281e517e1b08b9ffbb1ed2147362459a6bfef9aa8b9fc46ebf08acbb92cdf4e');

-- ------------------------------------------------------------------------- 0042_colaboradores_ponto_avanteone.sql (arquivo 78ed51bf6e84568701c6d421e874c4f656414db05cbc35669cd4c342441aa2a5)
grant fv2_guardiao to current_user; grant create on schema financeiro_v2 to fv2_guardiao;
-- =====================================================================================================================
-- Financeiro v2 — migração 0042: COLABORADORES, FASE 4 — integração com o ponto eletrônico AvanteOne (Financeiro 3.0, 08/12/2026)
--
-- PROPOSTA. Depende da 0041 (não aplicada em produção). Espelho de integracao/ponto/adaptadorAvanteOne.js, dominio/apuracaoPonto.js
-- e aplicacao/integracaoPonto.js.
--
--   * Conexão por unidade (fv2_conexao_ponto): fornecedor, AMBIENTE do fornecedor e endereço (https://<ambiente>.avanteone.com) e o que
--     a última consulta devolveu (empresa, CNPJ informado pela fonte, fuso, unidades). NENHUMA credencial: o token fica no cofre/variável
--     do servidor. Um ambiente só pode estar ligado a UMA unidade da organização (segregação entre os três ambientes).
--   * Escala DIÁRIA recebida do ponto (fv2_escala_ponto): uma linha por fonte + funcionário externo + data, com a impressão do conteúdo
--     como revisão (a API não tem número de revisão); mudança observada altera a linha e o histórico guarda a anterior.
--   * Marcações continuam em fv2_marcacao_ponto (0040): a fonte passa a incluir o ambiente ("AVANTEONE:<ambiente>") e os campos de
--     origem (original × efetivo, ajuste, situação, validade, desabilitação) ficam em extras. Nada é apagado.
--   * Nenhuma ação nova: colaboradores_gerir configura a conexão; colaboradores_conferir testa e sincroniza.
-- =====================================================================================================================

-- 1) CONEXAO_PONTO — conexão de UMA unidade com UM ambiente do fornecedor de ponto (sem credencial)
create table fv2_conexao_ponto (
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
  fornecedor         text not null check (fornecedor in ('AVANTEONE')),
  ambiente           text not null check (ambiente ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  base_url           text not null check (base_url ~ '^https://[a-z0-9-]+\.avanteone\.com$'),
  situacao           text not null check (situacao in ('ATIVA', 'INATIVA')),
  check (not (extras ?| array['token', 'credencial', 'authorization', 'segredo', 'senha'])),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_conexao_ponto add constraint fv2_conexao_ponto_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_conexao_ponto_chave_uq on fv2_conexao_ponto (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_conexao_ponto_sem_delete before delete on fv2_conexao_ponto for each row execute function fv2_proibir_exclusao();
create trigger fv2_conexao_ponto_sem_truncate before truncate on fv2_conexao_ponto for each statement execute function fv2_proibir_exclusao();
create trigger fv2_conexao_ponto_versao before update on fv2_conexao_ponto for each row execute function fv2_guardar_versao();
create constraint trigger fv2_conexao_ponto_historico after insert or update on fv2_conexao_ponto deferrable initially deferred
  for each row execute function fv2_exigir_historico('CONEXAO_PONTO');
alter table fv2_conexao_ponto enable row level security;
alter table fv2_conexao_ponto force row level security;
create policy fv2_conexao_ponto_escopo on fv2_conexao_ponto
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_conexao_ponto_ler on fv2_conexao_ponto as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_conexao_ponto_incluir on fv2_conexao_ponto as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
create policy fv2_conexao_ponto_alterar on fv2_conexao_ponto as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir', 'financeiro_v2.colaboradores_conferir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir', 'financeiro_v2.colaboradores_conferir'])));
grant select, insert, update on fv2_conexao_ponto to fv2_app;
create index fv2_conexao_ponto_ambiente on fv2_conexao_ponto (organizacao_id, unidade_id, fornecedor, ambiente);

-- 2) ESCALA_PONTO — escala diária recebida do ponto (impressão do conteúdo como revisão)
create table fv2_escala_ponto (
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
  colaborador_id     uuid,
  fonte              text not null check (length(btrim(fonte)) between 1 and 60),
  colaborador_externo text not null check (length(btrim(colaborador_externo)) between 1 and 120),
  data               date not null,
  tipo               text,
  previsto_segundos  integer check (previsto_segundos is null or previsto_segundos between 0 and 172800),
  revisao            text not null check (length(btrim(revisao)) between 1 and 120),
  situacao           text not null check (situacao in ('RECEBIDA')),
  unique (organizacao_id, unidade_id, id),
  check (atualizado_em >= criado_em)
);
alter table fv2_escala_ponto add constraint fv2_escala_ponto_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_escala_ponto_chave_uq on fv2_escala_ponto (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_escala_ponto_sem_delete before delete on fv2_escala_ponto for each row execute function fv2_proibir_exclusao();
create trigger fv2_escala_ponto_sem_truncate before truncate on fv2_escala_ponto for each statement execute function fv2_proibir_exclusao();
create trigger fv2_escala_ponto_versao before update on fv2_escala_ponto for each row execute function fv2_guardar_versao();
create constraint trigger fv2_escala_ponto_historico after insert or update on fv2_escala_ponto deferrable initially deferred
  for each row execute function fv2_exigir_historico('ESCALA_PONTO');
alter table fv2_escala_ponto enable row level security;
alter table fv2_escala_ponto force row level security;
create policy fv2_escala_ponto_escopo on fv2_escala_ponto
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_escala_ponto_ler on fv2_escala_ponto as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_escala_ponto_incluir on fv2_escala_ponto as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
create policy fv2_escala_ponto_alterar on fv2_escala_ponto as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_conferir'])));
grant select, insert, update on fv2_escala_ponto to fv2_app;
create index fv2_escala_ponto_colaborador_data on fv2_escala_ponto (organizacao_id, unidade_id, colaborador_id, data);
create index fv2_escala_ponto_fonte_externo on fv2_escala_ponto (organizacao_id, unidade_id, fonte, colaborador_externo, data);

-- 3) Segregação: um ambiente do fornecedor fica ligado a UMA só unidade ativa da organização; uma escala por fonte+funcionário+data.
create unique index fv2_conexao_ponto_ambiente_uq on fv2_conexao_ponto (organizacao_id, fornecedor, ambiente) where situacao = 'ATIVA';
create unique index fv2_escala_ponto_dia_uq on fv2_escala_ponto (organizacao_id, unidade_id, fonte, colaborador_externo, data);

-- 4) Conexão não troca de fornecedor/ambiente/endereço (desative e crie outra); escala não muda de fonte, funcionário ou data.
create function fv2_conexao_ponto_imutavel() returns trigger language plpgsql as $f$
begin
  if (new.fornecedor, new.ambiente, new.base_url) is distinct from (old.fornecedor, old.ambiente, old.base_url) then
    raise exception 'FV2: a conexão do ponto não muda de fornecedor, ambiente ou endereço — desative e crie outra' using errcode = 'FV010';
  end if;
  return new;
end $f$;
create trigger fv2_conexao_ponto_imutavel before update on fv2_conexao_ponto for each row execute function fv2_conexao_ponto_imutavel();

create function fv2_escala_ponto_imutavel() returns trigger language plpgsql as $f$
begin
  if (new.fonte, new.colaborador_externo, new.data) is distinct from (old.fonte, old.colaborador_externo, old.data) then
    raise exception 'FV2: a escala recebida não muda de fonte, funcionário ou data' using errcode = 'FV010';
  end if;
  return new;
end $f$;
create trigger fv2_escala_ponto_imutavel before update on fv2_escala_ponto for each row execute function fv2_escala_ponto_imutavel();

-- 5) Tipos do histórico.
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
    when 'RELACAO_COMPARTILHADA' then 'fv2_relacao_compartilhada' when 'COBRANCA_COMPARTILHADA' then 'fv2_cobranca_compartilhada'
    when 'COLABORADOR' then 'fv2_colaborador' when 'IDENTIFICADOR_EXTERNO' then 'fv2_identificador_externo' when 'CONTRATO_COLABORADOR' then 'fv2_contrato_colaborador' when 'LOTACAO_COLABORADOR' then 'fv2_lotacao_colaborador' when 'JORNADA_PREVISTA' then 'fv2_jornada_prevista' when 'MARCACAO_PONTO' then 'fv2_marcacao_ponto' when 'AJUSTE_PONTO' then 'fv2_ajuste_ponto' when 'CONSOLIDADO_HORAS' then 'fv2_consolidado_horas' when 'REGRA_TRABALHISTA' then 'fv2_regra_trabalhista' when 'RUBRICA_FOLHA' then 'fv2_rubrica_folha' when 'FOLHA_COMPETENCIA' then 'fv2_folha_competencia' when 'AJUSTE_RETROATIVO' then 'fv2_ajuste_retroativo' when 'BENEFICIO_COLABORADOR' then 'fv2_beneficio_colaborador' when 'SINCRONIZACAO_PONTO' then 'fv2_sincronizacao_ponto' when 'CONSULTA_SENSIVEL' then 'fv2_consulta_sensivel'
    when 'VINCULO_EMPREGATICIO' then 'fv2_vinculo_empregaticio' when 'EVENTO_COLABORADOR' then 'fv2_evento_colaborador' when 'PROVISAO_SALARIAL' then 'fv2_provisao_salarial' when 'EXPORTACAO_EVENTOS' then 'fv2_exportacao_eventos'
    when 'CONEXAO_PONTO' then 'fv2_conexao_ponto' when 'ESCALA_PONTO' then 'fv2_escala_ponto'
  end::regclass
$$;
revoke create on schema financeiro_v2 from fv2_guardiao; revoke fv2_guardiao from current_user;
insert into financeiro_v2.fv2_migracao (nome, sha256, sha256_aplicado) values ('0042_colaboradores_ponto_avanteone.sql', '78ed51bf6e84568701c6d421e874c4f656414db05cbc35669cd4c342441aa2a5', '78ed51bf6e84568701c6d421e874c4f656414db05cbc35669cd4c342441aa2a5');

-- ------------------------------------------------------------------------- 0043_colaboradores_heranca_financeiro.sql (arquivo 077cd732fa38bd0309287439ddf1a0c5daa9c7137255aa905514d0d0467ccbb1)
grant fv2_guardiao to current_user; grant create on schema financeiro_v2 to fv2_guardiao;
-- =====================================================================================================================
-- Financeiro v2 — migração 0043: COLABORADORES HERDA AS PERMISSÕES DO FINANCEIRO (08/12/2026, decisão do proprietário)
--
-- Depende da 0042. Espelho exato de HERANCA_DE_ACOES (backend/src/modules/financeiro-v2/dominio/contexto.js).
--
--   * Quem tem o Financeiro de uma unidade tem o módulo Colaboradores DAQUELA unidade, sem concessão complementar:
--       financeiro_v2.ver        → colaboradores_ver, colaboradores_sensivel (salários, folha, ponto, adicionais)
--       financeiro_v2.registrar  → colaboradores_gerir, colaboradores_conferir
--       financeiro_v2.importar   → colaboradores_conferir
--       financeiro_v2.aprovar    → colaboradores_aprovar_folha
--   * A herança é avaliada a cada verificação (fv2_tem_acao): conceder ou revogar o Financeiro reflete na operação seguinte.
--   * Mesma organização + unidade + usuário da sessão vigente: o isolamento entre empresas e unidades não muda.
--   * Ações restritas de sessões vinculadas (acoes_autorizadas) também passam pela herança — nunca a ampliam para fora dela.
--   * Pedidos SEM ação colaboradores_* ficam exatamente como antes (a expansão só acrescenta as ações financeiras que
--     concedem uma ação colaboradores_* pedida).
-- =====================================================================================================================

create function fv2__acoes_com_heranca(p_acoes text[]) returns text[]
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select array(select distinct a from (
    select unnest(p_acoes) as a
    union all
    select h.origem from unnest(p_acoes) x(acao)
      join (values
        ('financeiro_v2.colaboradores_ver', 'financeiro_v2.ver'),
        ('financeiro_v2.colaboradores_sensivel', 'financeiro_v2.ver'),
        ('financeiro_v2.colaboradores_gerir', 'financeiro_v2.registrar'),
        ('financeiro_v2.colaboradores_conferir', 'financeiro_v2.registrar'),
        ('financeiro_v2.colaboradores_conferir', 'financeiro_v2.importar'),
        ('financeiro_v2.colaboradores_aprovar_folha', 'financeiro_v2.aprovar')
      ) as h(herdada, origem) on h.herdada = x.acao
  ) t)
$$;
alter function fv2__acoes_com_heranca(text[]) owner to fv2_guardiao;
revoke all on function fv2__acoes_com_heranca(text[]) from public;

create or replace function fv2_tem_acao(p_acoes text[]) returns boolean
language sql stable security definer set search_path = pg_catalog, financeiro_v2, pg_temp as $$
  select exists (
    select 1
      from fv2__sessao_vigente() s
      join fv2_concessao c on c.organizacao_id = s.organizacao_id and c.unidade_id = s.unidade_id and c.usuario_id = s.usuario_id
     where s.finalidade = 'OPERACAO' and c.situacao = 'ATIVA' and c.acoes ?| fv2__acoes_com_heranca(p_acoes)
       and (s.acoes_autorizadas is null or s.acoes_autorizadas ?| fv2__acoes_com_heranca(p_acoes))
  )
$$;
revoke create on schema financeiro_v2 from fv2_guardiao; revoke fv2_guardiao from current_user;
insert into financeiro_v2.fv2_migracao (nome, sha256, sha256_aplicado) values ('0043_colaboradores_heranca_financeiro.sql', '077cd732fa38bd0309287439ddf1a0c5daa9c7137255aa905514d0d0467ccbb1', 'a48fd871ad4875604ed967cae30caa7f8db908ef283ea4068909345e81f2813d');

-- ------------------------------------------------------------------------- 0044_leitura_por_lotacao.sql (arquivo f243e70c2cd8ada759c791f031cd1a3d2c76d026651e53ed2fa3ce27816039f7)
grant fv2_guardiao to current_user; grant create on schema financeiro_v2 to fv2_guardiao;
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
language plpgsql security definer set search_path = pg_catalog, financeiro_v2, pg_temp as $$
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
language sql stable security definer set search_path = pg_catalog, financeiro_v2, pg_temp as $$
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
language sql stable security definer set search_path = pg_catalog, financeiro_v2, pg_temp as $$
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
language sql stable security definer set search_path = pg_catalog, financeiro_v2, pg_temp as $$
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
returns text language plpgsql volatile security definer set search_path = pg_catalog, financeiro_v2, pg_temp as $$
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
revoke create on schema financeiro_v2 from fv2_guardiao; revoke fv2_guardiao from current_user;
insert into financeiro_v2.fv2_migracao (nome, sha256, sha256_aplicado) values ('0044_leitura_por_lotacao.sql', 'f243e70c2cd8ada759c791f031cd1a3d2c76d026651e53ed2fa3ce27816039f7', '45be20496c2e778652af77ee5695d4ad4d963c61dc1851a0360732c0c20324bc');

-- ------------------------------------------------------------------------- 0045_escala_gestao.sql (arquivo 6978fc53404d33fe44e7b6be4700e5d8f1eb32642a7ecc348d5846ced625b905)
grant fv2_guardiao to current_user; grant create on schema financeiro_v2 to fv2_guardiao;
-- Financeiro v2 — migração 0045: COLABORADORES 3.0 — ESCALA DA GESTÃO (10/12/2026)
-- A escala APROVADA pela gestão é a referência operacional; a escala do ponto (AvanteOne, fv2_escala_ponto) continua como fonte externa de comparação.
-- Uma linha por (unidade, competência, número da versão): RASCUNHO → APROVADA → SUBSTITUIDA. A grade (pessoa × dia) fica em JSON.
-- Nada é sobrescrito: aprovar cria o histórico e a versão anterior aprovada vira SUBSTITUIDA. Não altera marcações, contratos nem fechamentos.

create table fv2_escala_gestao (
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
  competencia        text not null check (competencia ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  numero             integer not null check (numero >= 1),
  nome               text not null check (length(btrim(nome)) between 1 and 120),
  estado             text not null check (estado in ('RASCUNHO', 'APROVADA', 'SUBSTITUIDA')),
  origem             text not null check (origem in ('EDITOR', 'IMPORTACAO', 'DUPLICACAO')),
  grade              jsonb not null default '{}'::jsonb check (jsonb_typeof(grade) = 'object'),
  unique (organizacao_id, unidade_id, id),
  unique (organizacao_id, unidade_id, competencia, numero),
  check (atualizado_em >= criado_em)
);
alter table fv2_escala_gestao add constraint fv2_escala_gestao_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_escala_gestao_chave_uq on fv2_escala_gestao (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create unique index fv2_escala_gestao_uma_aprovada on fv2_escala_gestao (organizacao_id, unidade_id, competencia) where estado = 'APROVADA';
create trigger fv2_escala_gestao_sem_delete before delete on fv2_escala_gestao for each row execute function fv2_proibir_exclusao();
create trigger fv2_escala_gestao_sem_truncate before truncate on fv2_escala_gestao for each statement execute function fv2_proibir_exclusao();
create trigger fv2_escala_gestao_versao before update on fv2_escala_gestao for each row execute function fv2_guardar_versao();
create constraint trigger fv2_escala_gestao_historico after insert or update on fv2_escala_gestao deferrable initially deferred
  for each row execute function fv2_exigir_historico('ESCALA_GESTAO');
alter table fv2_escala_gestao enable row level security;
alter table fv2_escala_gestao force row level security;
create policy fv2_escala_gestao_escopo on fv2_escala_gestao
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_escala_gestao_ler on fv2_escala_gestao as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_escala_gestao_incluir on fv2_escala_gestao as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
create policy fv2_escala_gestao_alterar on fv2_escala_gestao as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
-- No modo de leitura por lotação (0044) esta tabela NÃO aparece: escala e valores de benefício são da unidade de origem, nunca de quem só consulta a lotação.
create policy fv2_escala_gestao_fora_leitura_lotacao on fv2_escala_gestao as restrictive for select to fv2_app using ((select fv2__fora_da_leitura_lotacao()));
grant select, insert, update on fv2_escala_gestao to fv2_app;
create index fv2_escala_gestao_competencia on fv2_escala_gestao (organizacao_id, unidade_id, competencia, numero);

-- Tipo do histórico.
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
    when 'RELACAO_COMPARTILHADA' then 'fv2_relacao_compartilhada' when 'COBRANCA_COMPARTILHADA' then 'fv2_cobranca_compartilhada'
    when 'COLABORADOR' then 'fv2_colaborador' when 'IDENTIFICADOR_EXTERNO' then 'fv2_identificador_externo' when 'CONTRATO_COLABORADOR' then 'fv2_contrato_colaborador' when 'LOTACAO_COLABORADOR' then 'fv2_lotacao_colaborador' when 'JORNADA_PREVISTA' then 'fv2_jornada_prevista' when 'MARCACAO_PONTO' then 'fv2_marcacao_ponto' when 'AJUSTE_PONTO' then 'fv2_ajuste_ponto' when 'CONSOLIDADO_HORAS' then 'fv2_consolidado_horas' when 'REGRA_TRABALHISTA' then 'fv2_regra_trabalhista' when 'RUBRICA_FOLHA' then 'fv2_rubrica_folha' when 'FOLHA_COMPETENCIA' then 'fv2_folha_competencia' when 'AJUSTE_RETROATIVO' then 'fv2_ajuste_retroativo' when 'BENEFICIO_COLABORADOR' then 'fv2_beneficio_colaborador' when 'SINCRONIZACAO_PONTO' then 'fv2_sincronizacao_ponto' when 'CONSULTA_SENSIVEL' then 'fv2_consulta_sensivel'
    when 'VINCULO_EMPREGATICIO' then 'fv2_vinculo_empregaticio' when 'EVENTO_COLABORADOR' then 'fv2_evento_colaborador' when 'PROVISAO_SALARIAL' then 'fv2_provisao_salarial' when 'EXPORTACAO_EVENTOS' then 'fv2_exportacao_eventos'
    when 'CONEXAO_PONTO' then 'fv2_conexao_ponto' when 'ESCALA_PONTO' then 'fv2_escala_ponto'
    when 'ESCALA_GESTAO' then 'fv2_escala_gestao'
  end::regclass
$$;
revoke create on schema financeiro_v2 from fv2_guardiao; revoke fv2_guardiao from current_user;
insert into financeiro_v2.fv2_migracao (nome, sha256, sha256_aplicado) values ('0045_escala_gestao.sql', '6978fc53404d33fe44e7b6be4700e5d8f1eb32642a7ecc348d5846ced625b905', '6978fc53404d33fe44e7b6be4700e5d8f1eb32642a7ecc348d5846ced625b905');

-- ------------------------------------------------------------------------- 0046_config_beneficio.sql (arquivo 03dd30ebc0ed13175fc85106b4d71a63c47d94c8aa0361657c406d118ce568c4)
grant fv2_guardiao to current_user; grant create on schema financeiro_v2 to fv2_guardiao;
-- Financeiro v2 — migração 0046: COLABORADORES 3.0 — CONFIGURAÇÃO DE VR/VT POR UNIDADE E POR COLABORADOR (10/12/2026)
-- Valor do VR/VT vinculado ao ID da unidade (nunca ao nome), com vigência e histórico; configuração individual por colaborador
-- (valor próprio, elegibilidade ao VT e deslocamentos por dia). Uma linha é uma vigência: a que começa por último até o dia vale; nada é apagado.
-- Não gera conta a pagar, não altera benefícios já registrados nem competências anteriores.

create table fv2_config_beneficio (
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
  escopo             text not null check (escopo in ('UNIDADE', 'COLABORADOR')),
  colaborador_id     uuid,
  tipo               text not null check (tipo in ('VR', 'VT')),
  valor_centavos     bigint check (valor_centavos is null or valor_centavos >= 0),
  elegivel           boolean not null default true,
  aplica_a_todos     boolean not null default false,
  deslocamentos_por_dia integer not null default 1 check (deslocamentos_por_dia between 1 and 6),
  vigencia_inicio    date not null,
  vigencia_fim       date,
  unique (organizacao_id, unidade_id, id),
  check ((escopo = 'UNIDADE' and colaborador_id is null) or (escopo = 'COLABORADOR' and colaborador_id is not null)),
  check (vigencia_fim is null or vigencia_fim >= vigencia_inicio),
  check (atualizado_em >= criado_em)
);
alter table fv2_config_beneficio add constraint fv2_config_beneficio_escopo_fk foreign key (organizacao_id, unidade_id) references fv2_escopo;
create unique index fv2_config_beneficio_chave_uq on fv2_config_beneficio (organizacao_id, unidade_id, chave_idempotencia) where chave_idempotencia is not null;
create trigger fv2_config_beneficio_sem_delete before delete on fv2_config_beneficio for each row execute function fv2_proibir_exclusao();
create trigger fv2_config_beneficio_sem_truncate before truncate on fv2_config_beneficio for each statement execute function fv2_proibir_exclusao();
create trigger fv2_config_beneficio_versao before update on fv2_config_beneficio for each row execute function fv2_guardar_versao();
create constraint trigger fv2_config_beneficio_historico after insert or update on fv2_config_beneficio deferrable initially deferred
  for each row execute function fv2_exigir_historico('CONFIG_BENEFICIO');
alter table fv2_config_beneficio enable row level security;
alter table fv2_config_beneficio force row level security;
create policy fv2_config_beneficio_escopo on fv2_config_beneficio
  using (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()))
  with check (organizacao_id = (select fv2_org()) and unidade_id = (select fv2_uni()));
create policy fv2_config_beneficio_ler on fv2_config_beneficio as restrictive for select using ((select fv2_sessao_operacional()) and (select fv2_tem_acao(array['financeiro_v2.colaboradores_ver'])));
create policy fv2_config_beneficio_incluir on fv2_config_beneficio as restrictive for insert with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
create policy fv2_config_beneficio_alterar on fv2_config_beneficio as restrictive for update using ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir']))) with check ((select fv2_tem_acao(array['financeiro_v2.colaboradores_gerir'])));
-- No modo de leitura por lotação (0044) esta tabela NÃO aparece: escala e valores de benefício são da unidade de origem, nunca de quem só consulta a lotação.
create policy fv2_config_beneficio_fora_leitura_lotacao on fv2_config_beneficio as restrictive for select to fv2_app using ((select fv2__fora_da_leitura_lotacao()));
grant select, insert, update on fv2_config_beneficio to fv2_app;
create index fv2_config_beneficio_busca on fv2_config_beneficio (organizacao_id, unidade_id, tipo, escopo, vigencia_inicio);

-- Tipo do histórico.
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
    when 'RELACAO_COMPARTILHADA' then 'fv2_relacao_compartilhada' when 'COBRANCA_COMPARTILHADA' then 'fv2_cobranca_compartilhada'
    when 'COLABORADOR' then 'fv2_colaborador' when 'IDENTIFICADOR_EXTERNO' then 'fv2_identificador_externo' when 'CONTRATO_COLABORADOR' then 'fv2_contrato_colaborador' when 'LOTACAO_COLABORADOR' then 'fv2_lotacao_colaborador' when 'JORNADA_PREVISTA' then 'fv2_jornada_prevista' when 'MARCACAO_PONTO' then 'fv2_marcacao_ponto' when 'AJUSTE_PONTO' then 'fv2_ajuste_ponto' when 'CONSOLIDADO_HORAS' then 'fv2_consolidado_horas' when 'REGRA_TRABALHISTA' then 'fv2_regra_trabalhista' when 'RUBRICA_FOLHA' then 'fv2_rubrica_folha' when 'FOLHA_COMPETENCIA' then 'fv2_folha_competencia' when 'AJUSTE_RETROATIVO' then 'fv2_ajuste_retroativo' when 'BENEFICIO_COLABORADOR' then 'fv2_beneficio_colaborador' when 'SINCRONIZACAO_PONTO' then 'fv2_sincronizacao_ponto' when 'CONSULTA_SENSIVEL' then 'fv2_consulta_sensivel'
    when 'VINCULO_EMPREGATICIO' then 'fv2_vinculo_empregaticio' when 'EVENTO_COLABORADOR' then 'fv2_evento_colaborador' when 'PROVISAO_SALARIAL' then 'fv2_provisao_salarial' when 'EXPORTACAO_EVENTOS' then 'fv2_exportacao_eventos'
    when 'CONEXAO_PONTO' then 'fv2_conexao_ponto' when 'ESCALA_PONTO' then 'fv2_escala_ponto'
    when 'ESCALA_GESTAO' then 'fv2_escala_gestao'
    when 'CONFIG_BENEFICIO' then 'fv2_config_beneficio'
  end::regclass
$$;
revoke create on schema financeiro_v2 from fv2_guardiao; revoke fv2_guardiao from current_user;
insert into financeiro_v2.fv2_migracao (nome, sha256, sha256_aplicado) values ('0046_config_beneficio.sql', '03dd30ebc0ed13175fc85106b4d71a63c47d94c8aa0361657c406d118ce568c4', '03dd30ebc0ed13175fc85106b4d71a63c47d94c8aa0361657c406d118ce568c4');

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
  if n <> 46 then raise exception 'FV2 pós: % migrações registradas (esperado 46)', n; end if;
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
