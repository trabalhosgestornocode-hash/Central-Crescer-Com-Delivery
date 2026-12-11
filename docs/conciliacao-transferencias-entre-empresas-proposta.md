# Transferências espelhadas entre empresas — proposta técnica

Status: **proposta**; nada implementado além do que já respeita o isolamento. Sem dados financeiros reais.

## Situação atual (implementada no PR #313)

- Cada empresa reconhece, **somente com o que ela própria enxerga**, uma transferência direta e a sequência entrada→saída (repasse a terceiro, pagamento por outra empresa, reembolso por operação entre empresas em aberto). Nada é lido da conta da outra empresa.
- A interface separa duas confirmações independentes, ambas no escopo da própria empresa e sem efeito financeiro: (1) **movimentação bancária** (o dinheiro andou entre as contas) e (2) **finalidade financeira** (transferência simples, antecipação, reembolso, pagamento por outra empresa, repasse a terceiro, despesa compartilhada, encargo trabalhista, sem finalidade comprovada). Confirmar uma não confirma a outra. Cada confirmação fica na trilha de auditoria da proposta.
- O pareamento espelhado (saída de A × entrada de B) existe como função pura testada, sem rota que leia as duas empresas.

## Por que não ligar a leitura cruzada agora

O modelo (#323/#334) só permite escrita entre empresas por transação entre escopos com autorização vinculada (finalidade, mesma pessoa, segundo fator recente, concessão nas duas empresas, sessão curta presa à chave). Não existe leitura entre empresas e esta proposta **não** a cria de forma ampla.

## Proposta (se o dono quiser o espelho na tela)

1. **Consulta de espelho, somente leitura, por relação autorizada**: nova finalidade `ESPELHO_TRANSFERENCIA` na autorização vinculada, exigindo a mesma pessoa com concessão de conciliar nas DUAS unidades, segundo fator recente e sessão ≤ 120 s presa à chave.
2. **Escopo mínimo de leitura**: a consulta recebe UMA linha de A e devolve apenas, da empresa B, candidatos já filtrados no servidor (sentido oposto, mesmo valor, janela de 2 dias, histórico de transferência) com os campos data, valor, sentido e situação. Nunca lista, histórico completo, nome de contraparte nem saldos.
3. **Sem relação cadastrada, sem espelho**: a mesma regra de `fv2_relacao_compartilhada` (ou relação equivalente de "grupo") decide quais pares de empresas podem se consultar.
4. **Auditoria**: cada consulta grava evento nas duas empresas (quem, quando, finalidade, id da linha de origem).
5. **Resultado**: continua sendo "par candidato"; confirmar a transferência e a finalidade segue em cada empresa separadamente. Nenhum lançamento, empréstimo ou baixa é criado.
6. **Testes obrigatórios antes de ligar**: usuário sem concessão em B não vê nada; sessão expirada/outra chave recusa; RLS de B nunca vazada para a resposta de A; idempotência; auditoria nas duas pontas.

Decisão pendente do dono: se vale o custo (nova finalidade + testes de isolamento) ou se o reconhecimento por empresa, com as duas confirmações, já basta.
