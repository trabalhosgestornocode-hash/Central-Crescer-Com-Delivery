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

## Complemento (encerramento da Fase 1) — rastreabilidade dos avisos
- Cada campo descritivo descartado gera um aviso **persistido** em `leitura.avisosDeLeitura` da proposta (e na leitura do documento/nota): `campo`, `situacao`, `motivo` (EXCEDE_LIMITE | CARACTERE_NULO | VAZIO | TIPO_INVALIDO), `tamanhoRecebido`, `limite`, `impacto`, `exigeRevisao`, `versaoContrato`, `documento` (sha256) e `extrator` (versão/modelo quando o extrator informa). **Nunca o conteúdo descartado** (pode ser sensível). Sem migration: vai dentro do jsonb já existente.
- Campos tolerados e impacto: `instituicao` (texto de apresentação), `instituicaoDestino` (sem dica de banco do recebedor na conciliação — hoje só é guardado, nenhuma decisão o lê), `descricaoCompra` (a descrição é pedida ao responsável; exige revisão), `justificativa` (texto de apoio).
- Garantias provadas (LA-1..LA-3): campos que identificam empresa, decidem pagamento ou duplicidade (pagador, documentos, unidadeSugerida, favorecido, valor, datas, IDs, linha digitável, tipo, situação) continuam estritos — inválido rejeita a leitura; com o campo descartado a decisão, a identificação, a conferência e a autonomia são idênticas às de uma leitura sem o campo; o aviso não contém o texto descartado.
- Pendência fora do escopo: o mesmo mecanismo ainda não cobre campos novos que a IA venha a acrescentar (incluí-los exige decidir explicitamente se são descartáveis).
