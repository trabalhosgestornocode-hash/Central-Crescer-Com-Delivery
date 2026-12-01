-- MOVA (01/12/2026): RECUPERAÇÃO de nota de entregador após falha TÉCNICA (ex.: FV2_COFRE_INDISPONIVEL em 30/11) + novos tipos de aviso privado.
-- Aditiva: não altera dados existentes. Sem DELETE. Não habilita nada (a recuperação só age sobre linhas nos novos estados).
alter table mova.nota_entregador drop constraint nota_entregador_estado_check;
alter table mova.nota_entregador add constraint nota_entregador_estado_check
  check (estado in ('PENDENTE_ANEXO', 'ANEXADA', 'RECUSADA', 'FALHA_TECNICA_TEMPORARIA', 'AGUARDANDO_REPROCESSAMENTO'));
alter table mova.nota_entregador add column tentativas integer not null default 0 check (tentativas between 0 and 50),
  add column proxima_tentativa_em timestamptz,
  add column ultimo_erro text check (ultimo_erro is null or length(ultimo_erro) <= 120);
grant update (tentativas, proxima_tentativa_em, ultimo_erro) on mova.nota_entregador to mova_app;
create index nota_entregador_recuperaveis on mova.nota_entregador (proxima_tentativa_em) where estado in ('FALHA_TECNICA_TEMPORARIA', 'AGUARDANDO_REPROCESSAMENTO');

alter table mova.entregador_envio drop constraint entregador_envio_tipo_check;
alter table mova.entregador_envio add constraint entregador_envio_tipo_check check (tipo in ('SEMANAL', 'COBRANCA_NOTA', 'NOTA_RECEBIDA', 'AVISO_LIBERACAO', 'RELATORIO_QUARTA', 'AVISO_DEMONSTRATIVO', 'AVISO_NOTA_RECEBIDA',
  'NOTA_EM_PROCESSAMENTO', 'NOTA_RECUPERADA', 'NOTA_PROCESSAMENTO_ESGOTADO', 'NOTA_ARQUIVO_PERDIDO', 'PAGAMENTO_LIBERADO'));
