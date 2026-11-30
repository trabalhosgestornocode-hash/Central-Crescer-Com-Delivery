-- MOVA (30/11/2026): AUTORIZAÇÃO INDIVIDUAL do gestor para a conferência documental + liberação de pagamento de UMA obrigação de entregador.
--
-- A funcionalidade nasce DESLIGADA (flag no código) e sem nenhuma linha aqui. Cada linha autoriza UMA obrigação (organização + unidade +
-- entregador + semana), por UMA vez, com teto de valor, validade e as notas (hash) autorizadas. Não há autonomia geral: sem linha vigente
-- nada acontece. Revogável a qualquer momento (revogada_em). Nunca apaga (o app não tem DELETE). Aditiva e reversível
-- (recuperacao/reverter-0030.sql). Não paga, não baixa, não gera Pix.

create table mova.autorizacao_liberacao (
  id                    uuid primary key default gen_random_uuid(),
  organizacao_id        uuid not null,
  unidade_id            uuid not null,
  entregador            text not null check (length(entregador) between 1 and 120),
  semana_inicio         date not null,
  notas_sha256          text[] not null check (cardinality(notas_sha256) between 1 and 5),
  valor_maximo_centavos bigint not null check (valor_maximo_centavos > 0),
  autorizada_por        text not null check (length(autorizada_por) between 1 and 120),   -- o gestor que autorizou (quem, não "o sistema")
  justificativa         text not null check (length(justificativa) between 10 and 500),
  valida_ate            timestamptz not null,
  criada_em             timestamptz not null default now(),
  revogada_em           timestamptz,
  revogada_por          text,
  estado                text not null default 'VIGENTE' check (estado in ('VIGENTE', 'EXECUTANDO', 'CONSUMIDA')),
  reservada_em          timestamptz,
  resultado             jsonb,
  consumida_em          timestamptz,
  check (revogada_em is null or revogada_por is not null)
);
-- uma única autorização vigente (não revogada, não consumida) por obrigação
create unique index autorizacao_liberacao_vigente on mova.autorizacao_liberacao (unidade_id, entregador, semana_inicio)
  where revogada_em is null and estado <> 'CONSUMIDA';

grant select, insert on mova.autorizacao_liberacao to mova_app;
grant update (revogada_em, revogada_por, estado, resultado, consumida_em, reservada_em) on mova.autorizacao_liberacao to mova_app;
