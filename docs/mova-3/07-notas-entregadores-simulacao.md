# MOVA 3.0 · Frente F — simulação da conferência das 24 notas dos entregadores

Somente leitura de produção; nada foi gravado, enviado ou aprovado. O detalhe por nota (com entregador e valores) fica num relatório privado fora do repositório (que é público).

## Seis estados que não são a mesma coisa
tomador identificado → documento conferido → nota anexada → **nota aprovada (sempre humana)** → pagamento liberado → pagamento efetivamente realizado. `dominio/simulacaoNotas.js` (`classificarNota`) mantém os seis separados; `notaAprovada` é sempre `false` na simulação.

## Resultado (24 notas, 9 entregadores, 2 unidades)
| Situação | Qtde |
|---|---|
| Só o tomador impedia (valor e competência certos) — passam a conferir com o cadastro/confirmação | 12 (7 já com o cadastro atual; 5 dependem de confirmar o CNPJ do tomador da outra unidade) |
| Continuam divergentes por EMITENTE (notas de 16/11, anteriores ao vínculo de identidade fiscal) | 6 |
| Continuam divergentes por COMPETÊNCIA (nota de outro mês) | 4 |
| Continuam divergentes por PERÍODO diferente | 2 |
Total 24. A correção cadastral **não aprova** nenhuma: as 12 só ficam aptas à aprovação humana na Central.

## Os grupos que você pediu
- **7 pendentes de anexo (semana 16/11):** 6 por emitente ≠ entregador (reconferir com a identidade fiscal já existente) e 1 só por tomador.
- **6 recusadas:** 4 por competência de dezembro (2026-12 ≠ 2026-11; pedir substitutiva — o entregador que já reenviou está anexado) e 2 por `FV2_COFRE_INDISPONIVEL` em 30/11, **antes** da ligação do cofre às notas (hoje coberta por `operacional-cofre-notas.test.js`); essas duas ficaram RECUSADAS de forma terminal e sem nota válida na semana: precisam de reenvio ou de ação da Central.
- **Gregório:** semana 16/11 com duas pendentes por emitente; semana 23/11 com duas anexadas cuja competência é 2026-10 (período diferente): pedir nota substitutiva; o valor coincide com o fechamento.

## Pagamentos × notas × avisos (achado importante)
- As 24 semanas têm obrigação **quitada** com liquidação válida do valor exato, e o fechamento está LIBERADO_PAGAMENTO — **independente** de a nota estar conferida. Logo, "pagamento realizado" não prova nota conferida (alerta `PAGAMENTO_REALIZADO_SEM_NOTA_CONFERIDA` em todas as 24 hoje: nenhuma nota está conferida).
- 15 avisos de pagamento ao entregador + 15 avisos ao grupo, todos ENVIADOS, **todos com baixa vinculada** (`notificacao_pagamento_item` = BAIXA) e posteriores à liquidação: nenhum aviso sem evidência financeira. As 7 semanas de 16/11 foram pagas em 25/11, antes do recurso de avisos (sem aviso).
- Vários avisos do Açaí saíram 1 dia depois do pagamento; os da Subway, no mesmo dia (causa não investigada nesta etapa).
- Se a regra de negócio exigir nota conferida antes do pagamento, ela hoje **não é imposta** (decisão do proprietário).

## Lacuna de dados
A leitura gravada em `mova.nota_entregador` é um recorte: o documento do emitente só existe mascarado nas notas novas (`prestadorDocumentoFinal`), e as 24 notas não têm linha em `mova.documento` (a leitura completa não é guardada). Para auditar emitente depois do fato é preciso persistir a leitura completa (ver complemento do PR de leitura).

## Testes
`simulacao-notas-entregador.test.js` (SN-1..SN-5).
