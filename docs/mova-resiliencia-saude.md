# MOVA — resiliência por unidade e saúde (incidente de 11/12/2026)

## O que aconteceu
Uma unidade ativa no banco (sem grupo) não constava de `MOVA_OPERACAO_UNIDADES`. A validação de escopo recusou a montagem INTEIRA
(`OPERACAO_FORA_DO_ESCOPO`, categoria CONFIGURACAO, sem nova tentativa) e o MOVA ficou desabilitado por ~24 min. `/health` continuou 200
(por desenho: é o probe do Render). `/health/mova` já retornava 503 (FALHOU), mas nada o monitorava nem alertava.

## Nesta mudança
- `separarUnidadesForaDoEscopo`: unidade SEM GRUPO ativa fora da lista é BLOQUEADA (fail-closed só para ela); as demais continuam.
  Unidade de grupo fora da lista continua recusando a montagem inteira. Nunca autoriza unidade ausente da lista.
- `diagnosticarEscopoDaOperacao`: diagnóstico prévio (banco × lista × política) para rodar ANTES de ativar uma unidade / publicar a configuração.
- `/health/mova`: `degradado`, `unidadesBloqueadas` (contagem, sem ids), `iniciadoEm`; `ok=false` quando degradado.
- Evento de log `MOVA_UNIDADE_BLOQUEADA_FORA_DO_ESCOPO` (sem ids).

## NÃO incluído (proposto, precisa de decisão/autorização)
- Endpoint autenticado com detalhe por unidade (`unidadesBloqueadasDetalhe()` já existe) e tela administrativa de saúde.
- Último evento processado, fila pendente e conexão do gateway na saúde (exigem consulta ao banco/gateway).
- Alertas (falha de inicialização, worker desabilitado, unidade bloqueada, gateway desconectado) com deduplicação: não habilitados.
- Relação de recuperação de mensagens de períodos de indisponibilidade (somente leitura; reprocesso só pelos mecanismos idempotentes).
- Monitor externo em `/health/mova` (Render health check continua em `/health`).

## Publicação / rollback
Sem migração. Publicar = merge (deploy automático). Rollback = redeploy do commit anterior no Render. Testes: `isolamento-por-unidade.test.js`.
