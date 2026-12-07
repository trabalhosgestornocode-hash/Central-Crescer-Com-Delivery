# MOVA 3.0 · Fase 2 — Memória Operacional e Orquestrador (PR 1: tarefa, persistência, histórico)

## Decisão sobre as migrations 0019/0020/0021 do CORE
Avaliadas e **reaproveitadas por referência, não por extensão**: `core_memoria_conversa` tem validade (`expira_em`) e apaga conteúdo por retenção; `core_proposta` expira em até 2 h. Uma tarefa financeira **não pode expirar** (nenhuma pendência some por prazo). Por isso a migration **0033** cria só `mova.tarefa`, `mova.tarefa_vinculo` (N:N por referência: mensagem, documento, pergunta, resposta, proposta, operação, obrigação, movimentação, evidência) e `mova.tarefa_historico` (append-only). Nenhum texto de conversa é copiado. **Não aplicada em produção.**

## Modos
| Modo | Efeito |
|---|---|
| DESLIGADO | nenhuma leitura/escrita; comportamento atual intacto (testado: o repositório nem é tocado) |
| OBSERVAR | registra tarefas, vínculos e transições observadas; nunca marca proposta/decisão |
| PROPOR | além disso marca `PROPOSTA_PRONTA`/`AGUARDANDO_DECISAO_HUMANA`; ainda não executa |
| EXECUTAR | **indisponível** (recusado na criação) |

## Ciclo de vida (regras testadas)
NOVA → AGUARDANDO_INFORMACAO/DOCUMENTO/EXTRATO → EM_ANALISE → AGUARDANDO_DECISAO_HUMANA → PROPOSTA_PRONTA → EXECUTADA_A_VERIFICAR → **CONCLUIDA** (resultado verificável) | **ENCERRADA** (decisão formal por humano) | BLOQUEADA.
- responder ≠ concluir; proposta ≠ execução; documento processado ≠ aprovado; **baixa ≠ liquidação comprovada** (concluir exige conciliação no extrato ou decisão humana nomeada);
- "resolvida manualmente"/"duplicada" exigem a obrigação/movimentação real e **≥ 2 critérios, um além do valor** (igualdade de valor nunca basta);
- toda tarefa aberta tem **próxima ação** (CHECK no banco); reabrir terminal exige motivo; não existe coluna de validade.

## Segurança e robustez
Passivo: falha de persistência devolve `FALHA_REGISTRADA` sem derrubar o fluxo chamador; compare-and-set por versão com nova tentativa; criação idempotente por (empresa, chave) com lock consultivo; isolamento por empresa em todas as consultas; histórico e vínculos com gatilho somente-inserção; `mova_app` sem DELETE.

## Próximos PRs
2 integração passiva em OBSERVAR · 3 continuidade e associação de mensagens · 4 recuperação/reavaliação/resolução manual · 5 follow-up em simulação · 6 APIs/indicadores da Central. Merge, deploy e migrations da Fase 2 **não autorizados**.
