# NFS-e do entregador com competência errada (30/11/2026)

Caso real: um entregador enviou a nota de **outubro** para o pagamento de **novembro**. O leitor já detectava "período diferente",
mas a nota era **anexada ao Financeiro** (ficava "recebida", em conferência) e a resposta era genérica ("o financeiro vai revisar").

## Regra implementada (só local, nada publicado)

Quando a competência lida da NFS-e é de um mês diferente dos meses da semana a pagar (`conferirNotaDoEntregador`):

1. **Motivo próprio** `COMPETENCIA_DIVERGENTE` (antes caía em `PERIODO_DIFERENTE`), com competência lida × esperada. Semana que vira o mês aceita os dois meses.
2. **A nota NÃO é anexada** ao Financeiro: nada é aprovado/liberado, a semana continua `AGUARDANDO_NF` ("não recebida") e a cobrança de nota continua.
   A nota fica em `mova.nota_entregador` com `estado = RECUSADA`, `motivo = COMPETENCIA_DIVERGENTE:<lida>!=<esperada>` e `conferencia = DIVERGENTE`
   (estado/motivo já existem no schema: **sem migração**).
3. **Aviso ao entregador** (resposta no WhatsApp privado, `mensagemCompetenciaDivergente`): diz a competência lida × a esperada, que a nota
   **não foi aceita e o pagamento não está liberado**, pede nova NFS-e com a competência correta e traz a frase padrão da nota fiscal.
4. **Auditoria** `NOTA_ENTREGADOR_COMPETENCIA_DIVERGENTE` (semana, competência lida/esperada, `pagamentoLiberado:false`) e **um aviso ao grupo da
   gerência** (quando a automação de avisos da unidade está ligada), situação "Recusada: competência diferente…".
5. **Idempotência**: o *mesmo arquivo* reenviado repete só a orientação (texto), sem nova auditoria, sem novo aviso ao grupo e sem nota duplicada
   (`DUPLICADO / COMPETENCIA_DIVERGENTE_JA_AVISADA`). **Outro arquivo errado** avisa de novo. A nota recusada não bloqueia a nota correta da
   mesma semana (o bloqueio "semana já tem nota" só conta `PENDENTE_ANEXO`/`ANEXADA`); no relatório de quarta ela conta como **sem nota**.
6. A branch `fix/fv2-nota-rejeitada-nao-duplica` (nota `NF_REJEITADA` não bloqueia reuso do documento) **já está na main** (comentário de 23/11 em
   `entregadoresProprios.js`); nada a refazer.

## Arquivos
- `backend/src/modules/mova-financeiro/dominio/entregadores.js` (motivo, `mensagemCompetenciaDivergente`, `mesPorExtenso`, `notaRecusadaPorCompetencia`)
- `backend/src/modules/mova-financeiro/aplicacao/entregadoresMova.js` (recusa antes do anexo; reenvio idempotente; relatório)
- `backend/test/mova-financeiro/agente2-nota-competencia.test.js` (C1–C5: divergente, correta, reenvio, outra errada → correta, domínio)

## Verificação
- 5/5 novos + `agente2-entregadores-rotina`, `agente2-entregadores`, `agente2-entregadores-informacoes`, `mova-identidade-fiscal-dominio`, `agente2-sem-disparo` passam
  (com `TESTES_SEM_BANCO=1`).
- **Não executado aqui:** as suítes que exigem o PostgreSQL local isolado (`agente2-entregadores-fluxo`, `agente2-duas-empresas`, `mova-identidade-fiscal*`,
  `mova-pagamento-notificacao` etc., 60 testes) falham neste ambiente pela trava "banco de plataforma compartilhada" (o `.env` aponta para produção; nada
  foi conectado). Rodar no ambiente com o banco de teste antes do merge.

## O que falta para ir ao ar
- Sem migração. Sem flag nova (vale para quem já tem o leitor de notas ligado). Precisa de **deploy do backend** após merge.
- Limite conhecido: a conferência depende da leitura da nota (PDF/XML/IA); sem leitura, a nota segue o fluxo antigo (conferência humana).
- O auto-aprovador do Financeiro v2 só barra competência **anterior** à semana; uma competência *posterior* digitada à mão no painel não é barrada
  (notas via MOVA já são). Reforço opcional lá, se quiser.

## Aprovações que dependem do usuário
1. Revisar o texto da mensagem ao entregador.
2. Abrir PR / merge / deploy do backend (nada foi feito: sem push, sem PR).
3. Rodar a suíte com banco de teste local antes do merge.
4. O aviso ao entregador do caso atual continua manual; esta regra só vale para as próximas notas.

## Nota substitutiva (30/11, continuação)
Causa do caso de 30/11: as notas de outubro chegaram antes da regra, foram anexadas e **aprovadas à mão** no Financeiro. Com a semana "aprovada", o MOVA só aceita nota
para semanas "aguardando nota", então o reenvio correto recebeu a resposta genérica (`ENTREGADOR_OU_SEMANA_DESCONHECIDOS`) e nada foi registrado.

Correção: uma semana volta a ser candidata a **nota substitutiva** quando (`substituivelPorCompetencia`) está `NF_RECEBIDA`/`NF_EM_CONFERENCIA`/`NF_APROVADA`,
sem duplicidade, **não liberada nem paga**, e a última nota anexada pelo MOVA foi lida com divergência de competência/período. A nota nova só é anexada se **CONFERE**
(senão fica `RECUSADA: SUBSTITUTIVA_NAO_CONFERE`, nada muda); o anexo oficial devolve a semana para "nota recebida" e o Financeiro volta a conferir/aprovar
(a liberação continua humana). Auditoria `NOTA_ENTREGADOR_SUBSTITUTIVA` / `..._RECUSADA`. Semana liberada/paga, ou cuja nota anterior conferia, **nunca** é substituída.
Mudança de comportamento: semana que não aguarda nota e não é substituível agora responde `SEMANA_JA_TEM_NOTA`/`PAGAMENTO_JA_LIBERADO` em vez de anexar sobre ela.
Testes C6–C9.
