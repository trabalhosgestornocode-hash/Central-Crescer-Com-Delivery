# MOVA 3.0 · Fase 1 · Frente C — leitura documental resiliente

## Problema
`IA_SAIDA_INVALIDA:instituicaoDestino` descartava o documento inteiro por causa de um campo opcional e puramente descritivo.

## Causa-raiz (corrige a hipótese anterior)
`""` já virava `null` (`normalizarSentinelas`). O que ainda invalidava a leitura: texto **só com espaços**, texto **acima do limite**
(60) e caractere nulo, em `textoCurto` (`ia/contratos.js`). Os mesmos defeitos existiam em `instituicao`, `descricaoCompra` e `justificativa`.

## Como cada situação é tratada agora
| Situação | Tratamento |
|---|---|
| Campo ausente / `""` / só espaços | informação não encontrada → `null` |
| Descritivo opcional inválido (acima do limite, NUL): `instituicao`, `instituicaoDestino`, `descricaoCompra`, `justificativa` | descartado (`null`), **nunca truncado**, aviso `INFORMACAO_INVALIDA_DESCARTADA` em `validarSaidaDaIa(...).avisos` |
| Campo que decide execução (valor, datas, favorecido, pagador, documentos, idTransacao, linhaDigitavel, situação, finalidade, unidade, competência…) inválido | **leitura rejeitada** (inalterado) |
| Obrigatório para executar e ausente | bloqueios financeiros existentes (inalterados) |

## Revisão dos demais contratos
Mesmo padrão existe em `transcricao` (4096), `incertezas`, `referenciasDocumentais`; mantidos estritos nesta etapa (não são
descritivos inofensivos: alimentam decisões). Pendências: persistir `avisos` junto da leitura (depende dos chamadores) e reavaliar
`transcricao`.

## Fora deste PR (investigação aberta)
Documentos que geram mais de uma proposta (R$ 464,30: nota fiscal + comprovante na mesma mensagem) — correlação por operação econômica
será tratada em PR próprio (Frente C-2), junto da reavaliação (Frente B).

## Testes
Novo teste em `leitura-comprovante-ia.test.js` (descarte com aviso, sem truncar, campos decisivos seguem estritos) e `A2-B4` atualizado
(fixava o comportamento antigo). Suíte mova-financeiro + mova-core: mesmas falhas pré-existentes e nenhuma nova.

## Risco / rollback
Baixo; sem migration; não relaxa nenhum campo decisivo. Rollback: reverter o PR.
