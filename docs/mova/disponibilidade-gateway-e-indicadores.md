# MOVA — disponibilidade do Gateway, recuperação e indicadores de qualidade (01/12/2026)

Escopo: Frentes D (Gateway WhatsApp) e E (indicadores). Nada aqui toca produção: sem migration, sem flag nova, nenhuma permissão ampliada.

## 1. Causa-raiz da queda (30/11 21:16 → 01/12 11:26)

- Causa técnica: o WhatsApp passou a recusar com 405 a versão do WhatsApp Web embutida no Baileys 6.7.24; toda abertura de conexão terminava em `failure` (PR #277 fixou a versão explícita em `gateway-whatsapp/src/waVersao.js`, ajustável por `WHATSAPP_WA_VERSAO`). A sessão estava íntegra.
- Por que o MOVA ficou mudo e ninguém soube por 14 h (lacunas do lado do MOVA, tratadas neste PR):
  1. **Tentativas gastas à toa.** Em `gateway/worker.js`, o erro `GATEWAY_INALCANCAVEL` é "seguro repetir", mas cada tentativa consumia uma das 3 do item; com espera de 15 s/30 s, **toda a fila virava FALHOU em ~1 minuto**. Agora falha de conectividade ADIA sem gastar tentativa (espera 15 s → 5 min); só a validade expira a mensagem.
  2. **Sem alerta fora do canal que caiu.** O alerta de circuito ia para o grupo, pelo próprio Gateway fora do ar. Agora há `MOVA_GATEWAY_INDISPONIVEL` (1 por queda, após 3 falhas seguidas) e `MOVA_GATEWAY_RECUPERADO` (com a duração) no log estruturado/`registrar`, e `conectividadeEnvio` em `/mova/estado`.
  3. **Aviso diário velho.** O aviso das 10 h entrava na fila sem validade: podia sair às 11:26 (ou no dia seguinte) com os valores de 10 h. Agora vale 45 min; se não saiu, expira, volta a `FALHOU` e é **refeito com consulta nova** ("Atualizado às HH:MM"), até a próxima janela (ou 6 h depois, na última do dia), no máximo 3 refações. O texto antigo nunca é reenviado.
- Já existia e foi reaproveitado: fila persistente `mova.resposta` (lease, `liberar_em`, `adiamentos`, `valida_ate`, expiração visível), prioridade/capacidade reservada, circuit breaker, idempotência por `mova.aviso_diario` (grupo+data+janela), reenvio único de mensagem sem entrega (`reenviarSemEntrega`), resposta incerta (`ENVIO_INCERTO`) sempre final. Notificação financeira crítica (PAGAMENTO/ESTORNO) continua **sem validade** (nunca expira; fica pendente até enviar).

Proteção contra duplicadas (verificada em teste): reserva por lease (`for update skip locked`); `idempotencia = mova-resposta:<id>`; `ENVIO_INCERTO` não repete; chave única da notificação de pagamento; refação do aviso por compare-and-swap (`FALHOU → RESERVADO`) — duas instâncias não refazem o mesmo aviso.

Identificar não entregues: `mova.resposta` em `FALHOU`/`EXPIRADA`, `/mova/indicadores` (falha técnica, sem-entrega reportada), `MOVA_AVISO_DIARIO_NAO_ENTREGUE`. Retomada: ao voltar, a próxima rodada envia o represado por prioridade, uma vez cada.

## 2. O que o Baileys realmente permite recuperar (evidência: `gateway-whatsapp/node_modules/baileys` 6.7.24)

| Pergunta | Evidência no código | Conclusão |
|---|---|---|
| O servidor entrega mensagens recebidas com o dispositivo offline? | `lib/Socket/socket.js:520` — `CB:ib,,offline_preview` responde `offline_batch count=100`; o marcador `CB:ib,,offline` encerra a fase (o gateway já observa isso: `offlineObserve.js`, `offlineRecovery.js`) | Quem guarda é o **servidor do WhatsApp**: ao conectar, ele empurra o que ficou pendente como nós "offline" (lotes de 100). É o que cobre uma queda curta. |
| Por quanto tempo o servidor guarda? | Não há constante nem contrato no Baileys; é política do WhatsApp, não documentada | **Não prometemos** retenção. Queda longa pode perder mensagens sem sinal algum. |
| Histórico completo de conversas? | `lib/Defaults/index.js:44` `syncFullHistory: false`; `shouldSyncHistoryMessage` só vale para o history sync enviado no **pareamento** (`chats.js:779`, `process-message.js:168` → `messaging-history.set`) | O histórico não é refeito numa reconexão normal. |
| Buscar mensagens perdidas depois? | `messages-recv.js:707` `fetchMessageHistory(count, oldestMsgKey, ts)` → pedido `HISTORY_SYNC_ON_DEMAND` ao **telefone principal** | Só por conversa, a partir de uma mensagem **já conhecida**, e depende do celular online. Não serve para "tudo que chegou durante a queda". Não implementado, e não deve ser prometido. |
| Durante o 405 | A conexão nunca abriu: não houve `offline_preview` nem entrega | Nada chegou ao Gateway até 11:26; o que o WhatsApp reteve só pôde vir depois da reconexão. |

Como conferir em produção (somente leitura, a executar pelo responsável): `select count(*) from mova.evento where recebido_em between '2026-11-30T21:16-03' and '2026-12-01T11:26-03'` e comparar `criado_em` com 11:26 — eventos com `recebido_em` na janela e `criado_em` depois da reconexão provam a entrega offline do servidor; ausência de eventos com `recebido_em` na janela, numa conversa que sabidamente falou, indica mensagem não recuperada (nesse caso só o usuário pode reenviar).

Regra de segurança mantida: mensagens recebidas após reconexão passam pelo mesmo funil (autorização, idempotência por `grupo_jid+mensagem_id`). Nada reprocessa valores antigos como se fossem novos: avisos são recalculados na hora.

## 3. Divergência de permissões de divulgar valores no grupo (GRUPO_FINANCEIRO)

Fonte de verdade: `dominio/participantes.js → decidirSaidaNoGrupo` (política autorizada). Só `GRUPO_FINANCEIRO` + retrato dos membros ≤ 15 min + todos autorizados naquela consulta/unidade libera valores no grupo; qualquer dúvida volta ao privado.

Causas encontradas na leitura do código (nenhuma altera permissão; todas são de aplicação/visibilidade):

1. **A política só é lida na subida.** `mova.grupo_autorizado.politica_resposta` (0006, padrão `PRIVADO_RESTRITO`) é carregada uma vez em `carregarConfiguracao`; `configuracaoViva.recarregarEntregadores` só troca entregadores e, para qualquer mudança em grupos/participantes/política, devolve `OUTRAS_MUDANCAS_EXIGEM_REINICIO` (apenas um log `MOVA_CONFIGURACAO_EXIGE_REINICIO`). Mudar a política no banco **não vale** até reiniciar: banco e processo divergem. Agora `/mova/indicadores?geral=1` (exige a permissão de configurar que já existe) lista `politicasDosGrupos` com `noBanco`, `emMemoria` e `divergente`.
2. **Três consumidores, três critérios (por desenho, mas parece incoerência).** Consulta no grupo: `decidirSaidaNoGrupo` — agregados com todos CONSULTA+; detalhe por conta só se todos FINANCEIRO. Aviso diário (`avisosDiarios.nivelDeDetalhe`): valores só com `detalhe === true` (todos FINANCEIRO) e retrato fresco, senão só contagens. Alerta administrativo (`fv2-integracao/mova.js:390`): escolhe qualquer grupo `GRUPO_FINANCEIRO` **sem conferir retrato** (texto técnico, sem valores de conta). O mesmo grupo pode, portanto, mostrar um total numa consulta e só contagem no aviso.
3. **Retrato dos membros vem junto de mensagem recebida.** Numa manhã sem conversa o retrato está velho (>15 min) ⇒ `RETRATO_DESATUALIZADO` ⇒ sem valores. O aviso já pede retrato novo ao Gateway (>5 min); se o Gateway está fora (como na queda), o pedido falha e o aviso sai sem valores (fail-closed, correto).
4. `unidadesDoMova.js` só considera grupo de uma unidade (`unidades.length === 1`) ou `multiempresa`; grupo com mais de uma unidade sem a marca multiempresa não é tratado como "o grupo financeiro" da unidade.

Recomendação (decisão do responsável, não aplicada): aplicar a mudança de política com reinício controlado e conferir `politicasDosGrupos` antes de divulgar; documentar que "valores no aviso" exige TODOS os membros FINANCEIRO.

## 4. Indicadores de qualidade (`GET /mova/indicadores?dias=7[&geral=1]`, somente leitura)

Fonte: `mova.decisao`, `proposta`, `resposta`, `atendimento_metrica`, `notificacao_pagamento`, `aprovacao`, `fila`, `auditoria` (sem texto de conversa, sem valor financeiro, sem identificadores). Mesma permissão de ver da unidade; visão geral só com configurar.

| Indicador | Como é medido |
|---|---|
| recebida / processada | eventos no período / eventos com ao menos uma decisão |
| operação executada | decisão `EXECUTADO` |
| aguardando revisão | propostas `AGUARDANDO_REVISAO` hoje |
| duplicidade evitada | decisão `DUPLICADO` |
| falha de interpretação | `atendimento_metrica.via = FALHA` + decisão `FALHOU` |
| falha técnica | fila `FALHOU` + saída `FALHOU`/`EXPIRADA` |
| notificação enviada | saída `ENVIADA` (aceita pelo WhatsApp) |
| notificação entregue | **não medido** (`medido=false`): o Gateway não grava recibo; só o aviso de NÃO entrega (`RESPOSTA_REENVIADA`) é contado |
| proposta obsoleta | aguardando revisão há > 7 dias + pendências expiradas |
| intervenção humana | aprovações/rejeições por usuário + perguntas de esclarecimento |
| intenção correta, pergunta desnecessária | **não medidos** (exigem rótulo humano); só proxy explícito (taxa de rejeição; perguntas por motivo para revisão amostral) |

Limite: por unidade, a saída (`resposta`) é filtrada por `unidade_id` (0028) ou pelos grupos da unidade; conversas privadas derivadas sem `unidade_id` aparecem só na visão geral.

## 5. Testes

`backend/test/mova-financeiro/mova-disponibilidade-gateway.test.js` (DG-1..5: monitor, recuperação sem gastar tentativas e sem duplicar, notificação duplicada, aviso refeito) e `mova-indicadores-qualidade.test.js` (IQ-1/2). Rodar com lista explícita:
`node --test --test-timeout=60000 test/mova-financeiro/mova-disponibilidade-gateway.test.js test/mova-financeiro/mova-indicadores-qualidade.test.js`.
Além dos testes, o SQL novo (indicadores e `invalidarNaoEntregues`/`refazerEEnfileirar`) foi executado contra um PostgreSQL 17 descartável com as migrações 0001–0029.
