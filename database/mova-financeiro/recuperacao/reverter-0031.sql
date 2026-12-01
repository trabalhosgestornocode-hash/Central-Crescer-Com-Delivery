-- Reversão da 0031: só se NENHUMA linha usa os novos estados/tipos (senão a restrição falha e nada muda).
alter table mova.entregador_envio drop constraint entregador_envio_tipo_check;
alter table mova.entregador_envio add constraint entregador_envio_tipo_check check (tipo in ('SEMANAL', 'COBRANCA_NOTA', 'NOTA_RECEBIDA', 'AVISO_LIBERACAO', 'RELATORIO_QUARTA', 'AVISO_DEMONSTRATIVO', 'AVISO_NOTA_RECEBIDA'));
drop index if exists mova.nota_entregador_recuperaveis;
revoke update (tentativas, proxima_tentativa_em, ultimo_erro) on mova.nota_entregador from mova_app;
alter table mova.nota_entregador drop column tentativas, drop column proxima_tentativa_em, drop column ultimo_erro;
alter table mova.nota_entregador drop constraint nota_entregador_estado_check;
alter table mova.nota_entregador add constraint nota_entregador_estado_check check (estado in ('PENDENTE_ANEXO', 'ANEXADA', 'RECUSADA'));
