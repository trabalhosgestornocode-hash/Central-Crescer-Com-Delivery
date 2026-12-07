# MOVA 3.0 · Fase 1 · Frente F — as seis falhas da suíte e a rotina de entregadores

Causa-raiz comprovada de cada falha (rodando o teste isolado, instrumentando e comparando com o histórico do Git):

| Falha | Natureza | Causa-raiz comprovada | Tratamento |
|---|---|---|---|
| **SIM-30/11** | **Código (comportamento incorreto)** | O PR #269 (30/11) passou a recusar toda segunda nota para semana que já recebeu nota, exceto "substitutiva" por competência divergente. Uma foto ilegível fica `ANEXADA` com conferência `INCONCLUSIVA`, e o PDF correto enviado depois era recusado com "Essa semana já tem nota fiscal recebida". Bisect no Git: passa em `ff4d997~1`, falha a partir de `ff4d997`. | `substituivelPorCompetencia` aceita também nota `INCONCLUSIVA` enquanto a semana está `NF_RECEBIDA`/`NF_EM_CONFERENCIA` (nunca aprovada, liberada ou paga); a nova só entra se **CONFERIR**. |
| **A2-E1** | Teste desatualizado (código intencional) | O PR #290 (02/12) acrescentou o contador `avisosAoEntregador` ao resultado da rotina. O teste comparava o objeto antigo. | Expectativa atualizada (campo novo, valor 0). |
| **H1** | Teste desatualizado (código intencional) | O mesmo #290 grava UMA linha-base por unidade (`entregador = "BASE"`, semana corrente, sem texto) que marca o início do aviso de liberação "só daqui para frente". O teste exigia que **todo** envio fosse da semana fechada. | O teste separa envios reais (todos da semana fechada) da linha-base (só `AVISO_LIBERACAO`). |
| **ES-2** | Código (precedência) — corrigido no PR da Frente E | O pedido de correção de conta (28/11) foi inserido antes do esclarecimento de dúvida da leitura (27/11): "o valor certo foi R$ 18.000" citando a proposta era desviado ao fluxo de correção (sem a flag: `CORRECAO_DE_CONTAS_DESLIGADA`; com a flag: pergunta de conta errada). | `esclarecerProposta` vem antes da correção (só atua com proposta em revisão e incerteza aberta). |
| **agente-crescer-homologacao** | **Ambiente** | `config.js` encerra o processo sem `SUPABASE_URL/SERVICE_ROLE/ANON`. Com valores fictícios: 5/5 passam. | Documentado; a suíte deve rodar com as três variáveis fictícias. |
| **vinculo-producao** | **Ambiente** | Idem. Com valores fictícios: 4/4 passam. | Idem. |

Os dois arquivos que "não carregavam" escondiam **9 testes** que a suíte nunca executava sem o ambiente.

## Contagem reconciliada (suíte mova-financeiro + mova-core, banco isolado, ambiente fictício)
1119 testes: 1118 passam, 1 falha (ES-2, corrigido no PR da Frente E), 0 ignorados, 0 cancelados, 0 arquivos sem carregar.
Reconciliação com a baseline (1112 "testes" e 6 falhas): 1112 − 2 (os dois arquivos que não carregavam contavam como 1 falha cada) + 9 (testes desses arquivos, agora executados) = 1119. As 6 falhas eram 4 testes (H1, A2-E1, SIM-30/11, ES-2) + 2 arquivos sem carregar.

## Dependências de relógio / fuso
Os testes de rotina usam relógio injetado (`SEGUNDA_14H = 2026-11-09T17:00Z`, 14h em Fortaleza). As falhas **não** são de data: nenhuma muda ao avançar o relógio
real (reproduzidas em 06/12 e explicadas por mudanças de código de 30/11 e 02/12).

## Risco / produção / rollback
SIM-30/11 muda comportamento: nota ilegível/inconclusiva deixa de travar a semana. Salvaguardas: só antes de aprovação/liberação/pagamento e só se a nova nota CONFERIR.
Sem migration. Rollback: reverter o PR.
