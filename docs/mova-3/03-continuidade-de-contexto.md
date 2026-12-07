# MOVA 3.0 · Fase 1 · Frente E — continuidade de contexto

## Casos reproduzidos
- **3A3AAF00 (23/11)** — "Outra compra" citando a pergunta do MOVA virou `ORIENTACAO:CONVERSA_SEM_PEDIDO_FINANCEIRO`. A citação exata de pergunta só entrou
  em 24/11; no código atual o caso já passa (`AUT-C3`, `CC-1`). A pendência de produção continua ABERTA (nunca re-respondida): é passivo a regularizar, não bug aberto.
- **4A2502FB (27/11)** — um documento gerou 3 perguntas (competência, "unidades diferentes", "qual unidade") e a pessoa respondeu CITANDO cada uma. A 1ª resposta
  consome a pendência; as demais citavam perguntas cuja pendência já estava resolvida e caíam no fluxo genérico (em produção, o CORE como consulta). Com proposta já
  criada, a resposta curta citando a pergunta antiga era lida pelo tratador de complemento como CATEGORIA (repetir "Outra compra" reclassificava a proposta).

## Causa estrutural
O motor sabia "há pendência aberta?", mas não "esta pergunta já foi respondida?". Uma resposta atrasada ou repetida não tinha dono: ia ao CORE ou ao tratador de
complemento da proposta, que reinterpretava o texto fora de contexto.

## Correção (estrutural, sem condição específica dos casos)
- `mensagens.pendenciaResolvidaDoEvento` (Postgres: pendência com `resolvida_em`; memória: conjunto equivalente); `origemDaResposta` devolve também `criadaEm`.
- `motor.js`: resposta CURTA (≤ 40 caracteres, unidade, divergência ou confirmação) citando uma pergunta feita ANTES da primeira proposta do evento e cuja
  pendência já foi resolvida ⇒ `ORIENTACAO:PERGUNTA_JA_RESPONDIDA`, com a situação da solicitação. Não vai ao CORE, não reclassifica, não registra nada.
  Texto longo (pedido novo completo) e mensagens da fase da proposta seguem os fluxos existentes.

## Testes (`continuidade-contexto.test.js`)
CC-1 caso 3A3AAF00 · CC-2 respostas antigas/repetidas não alteram a proposta nem executam · CC-3 citação sem pendência segue o fluxo normal · CC-4 concorrência
(consumo atômico) · CC-5 reinício (estado no banco) · CC-6 falha transitória após consumir a pendência (vira proposta em revisão; "tenta de novo" conclui a mesma
proposta com uma única escrita). CC-2, CC-4, CC-5 e CC-6 falham sem a correção. FZ-4 atualizado para o novo campo `criadaEm`.
Já coberto antes: multi-rodadas por resposta livre e reinício (`CR-1`, `CR-4`), colaboração e ambiguidade (`VARIAS_PENDENCIAS_ABERTAS`).

## Não resolvido aqui (dependência)
Uma única pendência por documento (várias perguntas simultâneas) é limite do modelo; a solução completa é a tarefa central (Fase 2). Este PR impede a perda de
contexto e o efeito colateral. A camada de orquestração CORE × motor antigo também é Fase 2.

## Risco / produção / rollback
Sem migration. Comportamento novo só para respostas curtas citando pergunta de esclarecimento já respondida. Rollback: reverter o PR.

## Complemento (encerramento da Fase 1) — rodadas, várias pendências e proteção contra associação incorreta
**Defeito novo encontrado e corrigido (RD-2):** resposta LIVRE curta ("Outra compra", "Subway Saci") com DUAS perguntas abertas da mesma pessoa era associada à mais recente e podia **executar a operação errada**. Agora, com mais de uma pergunta aberta da mesma pessoa, o MOVA pergunta qual (pedindo para citar a pergunta), não consome nenhuma e não executa. Mudança estrutural em `motor.js` (antes do `tomarPendenteRecente`), sem condição dos casos históricos.
Testes novos (`continuidade-contexto-rodadas.test.js`): RD-1 duas pendências, resposta citando em qualquer ordem, cada uma resolve só a sua e executa uma vez · RD-2 resposta livre ambígua não adivinha · RD-3 resposta livre com uma pendência continua; repetição não reexecuta · RD-4 resposta ininteligível não consome nem duplica a pendência (assertiva intencionalmente tolerante: ≤ 1 pendência e ≤ 1 execução) · RD-5 citação a partir de outro grupo não consome. Somados a CC-1..6 (caso 3A3AAF00, 4A2502FB, concorrência, reinício e falha transitória) e CR-1/CR-4.
**O que NÃO está provado:** texto LONGO sem citação com uma pendência aberta ainda segue o fluxo normal (pode virar consulta no CORE) — sem citação não há como provar que pertence à operação; a pendência única por documento e a orquestração CORE × motor antigo continuam sendo a Fase 2. As mensagens reais de produção (3A3AAF00, 4A2502FB) são passivo: não são reenviadas.
