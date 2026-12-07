# MOVA 3.0 · Fase 1 — simulação final do passivo (agregada, sem dados pessoais)

Somente leitura de produção em 06/12/2026; nada foi gravado, baixado, lançado, cancelado ou notificado. O detalhe por item (valores, favorecidos, ids) está num relatório **privado** fora do repositório (que é público).
Cenário **A** = cadastro como está em produção. Cenário **B** = CNPJ candidato do Açaí tratado como confirmado **somente na simulação** (não é cadastro confirmado).

## 19 propostas financeiras (antes: todas aguardando revisão)
| Categoria | Qtde |
|---|---|
| Resolvido tecnicamente (correlação nota+comprovante; vínculo a obrigação existente) | 3 |
| Resolvido manualmente com evidência (obrigação apontada já quitada — obsoletas) | 3 |
| Elegível à regularização (aptas pela política vigente; **exigem autorização**, nenhuma executada) | 4 |
| Dependente de extrato | 2 |
| Dependente de documento | 3 |
| Bloqueado corretamente (duplicaria operação já feita) | 1 |
| Ainda inconclusivo (conta quitada parecida, sem chave forte) | 3 |
| Dependente de confirmação cadastral | 0 |
Cenário B não altera nenhuma das 19 (todas já têm unidade). Casos pedidos: DESPESA_PAGA é reavaliada pela política vigente; a nota e o comprovante de R$ 464,30 são correlacionados como **uma** operação; os dois boletos do iFood Pago (R$ 1.482,00 e R$ 2.268,55) têm linha digitável válida hoje e ficam aptos pela política; R$ 1.090,61 aponta para a obrigação existente (vincular, não criar); propostas obsoletas são identificadas pela conta já quitada. Duplicidade nunca é provada só por valor/data/hash.

## 27 mensagens pendentes (agregado por causa; não foi refeita simulação mensagem a mensagem)
| Causa | Qtde | A | B (estimativa) |
|---|---|---|---|
| Unidade não identificada (comprovantes) | 7 | dependente de confirmação cadastral (5 casam só o nome do titular = evidência fraca) | até 5 identificariam a unidade **se o documento confirmado chegar ao cadastro da unidade**; hoje a confirmação da Central alimenta só a conferência das notas (lacuna a decidir) |
| Possível compra já registrada | 6 | inconclusivo (duplicidade sem chave forte) | igual |
| Competência ausente | 4 | aguardando resposta do responsável (a Frente E evita perder a resposta quando vier) | igual |
| Relatórios não financeiros | 2 | bloqueado corretamente | igual |
| Valor maior que o saldo | 2 | bug de continuidade resolvido tecnicamente; aguarda a resposta humana | igual |
| Unidade conflitante | 2 | dependente de confirmação cadastral/humana | igual |
| Várias obrigações / recibo / outro / unidade+competência | 4 | inconclusivo | igual |

## 24 notas de entregadores (nenhuma aprovada em nenhum cenário)
| Situação | A | B |
|---|---|---|
| Passam a conferir no tomador (aptas à aprovação humana) | 7 | 12 |
| Tomador não confirmado (aguardam confirmação do CNPJ) | 5 | 0 |
| Divergem por emitente (notas de 16/11, reconferir) | 6 | 6 |
| Divergem por competência | 4 | 4 |
| Divergem por período | 2 | 2 |
Distinções mantidas: tomador identificado ≠ documento conferido ≠ nota anexada ≠ nota aprovada (sempre humana) ≠ pagamento liberado ≠ pagamento realizado. As 24 semanas já estão quitadas e liberadas independentemente da nota; os 15 avisos ao entregador e 15 ao grupo têm baixa vinculada (nenhum aviso sem evidência financeira). Por não haver confirmação de CNPJ, a melhoria cadastral não aprova nota com outras divergências.

## Não reduzido artificialmente
O passivo permanece pendente onde falta documento, extrato, confirmação cadastral ou autorização; nada foi forçado a "resolvido".
