# Conferência e liberação automatizadas de entregador — fundação (30/11/2026)

Operação técnica do MOVA para conferir a nota e liberar o pagamento de **uma obrigação de entregador**, em nome da identidade técnica (nunca de uma
pessoa), **somente** com autorização individual do gestor. Esta é a **fundação**: nasce **desligada**, não está ligada a nada em produção e não
libera nenhum pagamento sozinha.

## O que está neste PR
- `dominio/autorizacaoLiberacao.js` — regra pura: qualquer dúvida bloqueia (autorização revogada/expirada/consumida, escopo, pagamento já liberado/pago,
  duplicidade, situação documental, nota ausente/não autorizada/mais de uma/que não confere, valor da nota ≠ fechamento, valor acima do teto).
- `aplicacao/liberacaoAutonoma.js` — executa uma autorização: **reserva atômica** (duas execuções simultâneas = uma), conferir → liberar, consumo da
  autorização, auditoria de cada passo, retomada segura se falhar entre conferir e liberar. Já consumida ⇒ devolve o resultado, sem repetir.
- Migração `0030` (`mova.autorizacao_liberacao`, sem DELETE, uma vigente por obrigação) + reversão `reverter-0030.sql` + pacote de produção regenerado.
- Armazenamento em memória e PostgreSQL; testes L1–L9 e PL1 (PostgreSQL real).
- Justificativa gravada no Financeiro: conferência e liberação AUTOMATIZADAS pelo MOVA (identidade técnica), mediante autorização expressa do gestor
  (com o id da autorização). Nunca simula conferência humana. **Não paga, não baixa, não gera Pix.**

## Atende aos requisitos
| Requisito | Como |
|---|---|
| Desabilitada por padrão | `habilitada=false`; sem linha na tabela nada acontece; a migração não semeia nada |
| Isolamento organização/unidade | a autorização carrega organização+unidade; leituras/escritas só nesse escopo (teste L8) |
| Autorização explícita do gestor | `autorizada_por` + `justificativa` obrigatórios, gravados e repetidos na justificativa do Financeiro |
| Limites configuráveis / revogação | `valor_maximo_centavos` e `valida_ate` por autorização; `revogar` vale na hora (L5) |
| Auditoria integral | `NOTA_ENTREGADOR_CONFERIDA_AUTOMATIZADA`, `PAGAMENTO_LIBERADO_AUTOMATIZADO`, `LIBERACAO_AUTOMATIZADA_BLOQUEADA/RECUSADA` |
| Duplicidade / pago | bloqueios próprios (L4); uma só nota vigente por obrigação |
| Idempotência / atomicidade / concorrência | L3, L6, PL1 (reserva por `update … where estado = 'VIGENTE'`) |

## O que AINDA FALTA para poder usar (não está neste PR de propósito)
1. **Ações estreitas no Financeiro**: hoje conferir (aprovar nota) e liberar exigem a ação ampla `conciliar`, que a identidade técnica **não** tem e **não deve**
   ganhar. É preciso criar duas ações próprias (ex.: `conferir_nota_entregador`, `liberar_pagamento_entregador`) no padrão da 0037 (função `fv2_pode_estreita`,
   políticas e gatilhos restritos às transições `NF_RECEBIDA/NF_EM_CONFERENCIA → NF_APROVADA → LIBERADO_PAGAMENTO` do fechamento de entregador), mais as
   operações `conferirNotaDoEntregador` / `liberarPagamentoDoEntregador` na porta operacional. Mexe em RLS do Financeiro v2: exige revisão específica e autorização do gestor.
2. **Concessão** dessas duas ações à identidade técnica, **por unidade**, no padrão `operacoes-0037/04-concessao.sql` (nenhuma concessão é aplicada por este PR).
3. **Rota/CLI** para o gestor criar e revogar autorizações (hoje só o armazenamento) e a **ligação** (flag) na integração.
4. Aplicar a migração `0030` em produção (aditiva; aplicar + conferência).

## Modelo da concessão para o 1º uso (a aprovar ANTES de ativar)
- **Uma autorização individual por obrigação** (uma por empresa/unidade), semana e entregador nomeados, notas identificadas pelo hash do arquivo; teto =
  valor do fechamento; validade curta (24 h); uso único. Os dados concretos ficam fora do repositório (ficha entregue ao gestor).
- Ações concedidas à identidade técnica **apenas nas unidades envolvidas**: `conferir_nota_entregador` e `liberar_pagamento_entregador` (a criar, item 1).
- Nada de autonomia geral: depois do uso a autorização fica `CONSUMIDA`; novas exigem novo ato do gestor.
- Reversão: revogar a autorização; retirar a concessão; `reverter-0030.sql` (renomeia a tabela e preserva a trilha).
- Notificações: a liberação persistida é detectada pelo aviso de liberação já existente (grupo da unidade) e a confirmação ao entregador segue o fluxo atual;
  nada é enviado antes da liberação e as chaves de envio impedem duplicidade.
