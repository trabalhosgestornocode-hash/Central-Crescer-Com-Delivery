# MOVA 3.0 · Frente B — reavaliação de propostas pendentes (somente simulação)

## Problema
Propostas criadas antes de correções de leitura/política ficam pendentes para sempre: `reconferirPendentes` só reprocessa `BAIXA_DE_OBRIGACAO` e nunca olha `DESPESA_PAGA`, `NOVA_OBRIGACAO` ou o que o Financeiro já registrou depois.

## Causas-raiz encontradas
1. **A proposta guarda um recorte da leitura** (sem `linhaDigitavel`); a leitura completa está no documento (`sha256`). Reavaliar só pela proposta perde a chave do boleto. → novo `documentos.leituraDe(sha256)` (somente leitura) e mescla na reavaliação.
2. **O leitor põe o Pix E2E no campo `identificadorDocumento`** em vários comprovantes (o `idTransacao` fica vazio) ⇒ rebaixa por `SEM_IDENTIFICADOR_DA_TRANSACAO`. E vários IDs lidos têm 30, 33 ou 34 caracteres (um Pix E2E válido tem 32): **erro de leitura**, que não pode identificar nada.
3. **Contas já quitadas manualmente** por outro caminho deixam a proposta de baixa pendente (o vínculo da própria proposta aponta para uma conta quitada).

## O que foi feito (nada executa)
- `dominio/reavaliacao.js` (puro): `reavaliarProposta`, `leituraEfetiva`, `evidenciasEntre`, `resumirReavaliacoes`.
- `execucao.simularReavaliacao(escopo)`: só leitura (`contasAPagarTodas`, propostas, políticas); não anota, não transiciona, não reserva, não audita. `executaria` é sempre `false`.
- Política **vigente hoje** (não a da criação) e leitura documental **atual**.
- Evidência: FORTE = chave canônica (ID da transação, `PAGAMENTO_BOLETO:`/`BOLETO:`/`NOTA_FISCAL:`); MÉDIA = nº do documento + favorecido; FRACA = valor, data, favorecido, mesma mensagem, hash. **Valor, data, hash ou "chegaram juntos" nunca provam duplicidade**: no máximo "possivelmente resolvida", que exige uma pessoa.
- Situações: OBSOLETA, JA_RESOLVIDA_COM_EVIDENCIA, POSSIVELMENTE_RESOLVIDA, OBRIGACAO_JA_QUITADA, ESTORNADA, COMPLEMENTO_DE_OUTRO_DOCUMENTO, OBRIGACAO_EXISTENTE, VARIAS_OBRIGACOES, SEM_IDENTIFICADOR, DOCUMENTO_INCONSISTENTE, PERMANECE_PENDENTE, APTA_PELA_POLITICA_VIGENTE.
- Complementos de leitura ficam registrados (`leituraComplementada`, `alertasDeLeitura`): nada é descartado em silêncio.

## Simulação sobre as 19 propostas pendentes (leitura de produção; nada alterado)
| Situação | Qtde |
|---|---|
| APTA_PELA_POLITICA_VIGENTE (a política de hoje permitiria; execução real ainda exige identidade/concessão) | 4 |
| COMPLEMENTO_DE_OUTRO_DOCUMENTO (nota + comprovante, 1 operação) | 2 |
| OBRIGACAO_JA_QUITADA (conta apontada já quitada) | 3 |
| POSSIVELMENTE_RESOLVIDA (sem chave forte; pergunta) | 3 |
| SEM_IDENTIFICADOR (inclui IDs de tamanho inválido) | 3 |
| DOCUMENTO_INCONSISTENTE (incertezas na leitura) | 2 |
| OBRIGACAO_EXISTENTE (conta aberta compatível) | 1 |
| PERMANECE_PENDENTE | 1 |
Nenhuma é fechada pela simulação; 14 das 19 continuam exigindo decisão humana ou informação externa.

## Testes
`reavaliacao-simulada.test.js` (RV-1..RV-12, domínio) e `reavaliacao-simulada-integracao.test.js` (nada é escrito; resultado determinístico). Regressão: boleto Banco do iFood e baixa documental, 38/38.

## Risco / rollback
Baixo: função nova, sem chamadores em produção e sem migration; `leituraDe` só lê. Rollback = reverter o PR.
