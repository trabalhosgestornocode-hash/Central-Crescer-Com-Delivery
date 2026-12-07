# MOVA 3.0 · Fase 1 — preparação para publicação

> Nada desta fase foi mergeado, publicado ou aplicado em produção. Este documento é o plano para decisão do proprietário.

## PRs e dependências reais
| PR | Frente | Base | Migration | Efeito em execução | Dependência real |
|---|---|---|---|---|---|
| #317 | F — rotina de entregadores / falhas | main | não | nota INCONCLUSIVA pode ser substituída (semana ainda não aprovada/liberada/paga); testes alinhados a #290 | nenhuma |
| #314 | A — nível de autonomia registrado | main | não | só rótulo gravado (`operacao_executada.nivel` = nível decidido); chamadores sempre com nível; scripts históricos em `database/mova-financeiro/correcoes/` (NÃO executados) | nenhuma |
| #315 | C — leitura resiliente | main | não | campo descritivo inválido é descartado com aviso persistido (não derruba a leitura) | nenhuma (conflito textual inexistente com #316 em `motor.js`) |
| #316 | E — continuidade de contexto | main | não | resposta curta citando pergunta já respondida não vira consulta; resposta livre com várias perguntas abertas pede qual; corrige ES-2 | nenhuma; **única** correção do ES-2 |
| #318 | D — identidade empresarial | main | não | titulares/CNPJs cadastrados entram na conferência do tomador das notas (não aprova nota) | nenhuma |
| #321 | D — confirmação administrativa | #318 | não | rotas administrativas; **gravação desligada** | #318 (empilhado) |
| #319 | B — reavaliação simulada | main | não | só função de simulação (`simularReavaliacao`); sem rota nem escrita | nenhuma |
| #320 | F — simulação das notas | main | não | só função pura (`classificarNota`); #321 traz cópia idêntica do arquivo | nenhuma |

Compatibilidade entre migrations: **nenhuma migration** nos 8 PRs (as já existentes — MOVA 0029 identidade fiscal e 0032 — estão aplicadas em produção; o CORE 0019/0021 continua **não** aplicado e nada da Fase 1 depende dele). Os 8 PRs mesclam sem conflito entre si (verificado na branch de integração; cada merge limpo).

## Ordem topológica recomendada (não é a ordem numérica)
1. **#317** (suíte volta ao verde; sem efeito financeiro) → 2. **#314** (rótulo; sem mudança de decisão) → 3. **#315** (leitura) → 4. **#318** (identidade; efeito só na exibição/conferência de notas) → 5. **#316** (continuidade: muda o que o MOVA responde no WhatsApp — o de maior superfície, depois de os anteriores estarem estáveis) → 6. **#321** (rotas; gravação desligada) → 7. **#319** e **#320** (somente simulação; podem ir a qualquer momento) → 8. só então decidir ligar a gravação e rodar a correção histórica.
Motivo: ordem crescente de superfície de comportamento; #321 só depois do #318 (empilhado); os de simulação não alteram runtime.

## Feature flags e configuração
- Sem flag nova obrigatória. Existente e relevante: `MOVA_ENTREGADORES` (rotina/notas), flags de autonomia/operacional (inalteradas).
- Gravação da identidade empresarial: opção `identidadeEmpresarialGravar` de `criarMova`, **desligada por padrão**; só liga por decisão explícita (variável de ambiente dedicada, quando ligada em PR próprio) e só depois da confirmação do CNPJ pelo proprietário na Central.
- Configuração empresarial necessária (fora do código, nada no repositório): confirmação do CNPJ do tomador do Açaí (candidato identificado nas notas, aguardando confirmação), do tomador da Subway Saci (evidência nas notas), Subway North Shopping sem evidência (não habilitada para automático).

## Impacto financeiro e operacional
Nenhum PR executa baixa, lançamento, cancelamento, pagamento ou envio. Mudanças visíveis: (a) notas de entregador passam a conferir o tomador pelos CNPJs/titulares cadastrados (7 notas da Subway deixam de divergir só por tomador; nenhuma é aprovada); (b) respostas do MOVA a respostas citando perguntas antigas; (c) leituras com campo descritivo longo deixam de falhar.

## Rollback
Sem migration em nenhum PR: reverter o PR (ou redeploy anterior no Render) restaura o comportamento. #314: a correção histórica é só INSERT em trilha append-only, reversível pelo script `REVERTER` (acrescenta linha; nada é apagado). #321: com a gravação desligada não há o que desfazer; com ela ligada, `revogar` desfaz e fica auditado.

## Publicação progressiva e verificações pós-deploy
Um PR por vez, esperando o deploy e observando ≥ 1 ciclo operacional (rotina semanal de entregadores e um dia de grupos) antes do próximo. Verificar após cada deploy: backend saudável e sem aumento de erros; `mova.decisao` sem novos motivos de erro (`IA_SAIDA_INVALIDA`, `EXTRATOR_FALHOU`); fila e respostas sem represamento; nenhum envio inesperado aos grupos; #318: notas listadas com conferência coerente e nenhuma aprovada sozinha; #316: respostas citando perguntas continuam sendo retomadas (amostra manual com o proprietário); #314: novas operações gravam o nível decidido.
**Critérios de interrupção:** qualquer operação financeira que não corresponda a uma decisão registrada; qualquer aprovação automática de nota; aumento de falhas de leitura; resposta do MOVA em grupo errado; falha de deploy ou aumento de erros 5xx. Interromper = reverter o último PR e não avançar.

## Pré-requisitos antes de publicar
Decisão do proprietário sobre: ordem acima; confirmar os CNPJs; autorizar (ou não) a correção histórica do #314 e qualquer regularização das propostas elegíveis; plano para a Fase 2 (orquestrador: pendência única por documento).
