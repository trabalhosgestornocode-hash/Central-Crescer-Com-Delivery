# MOVA 3.0 · Frente D — identidade empresarial centralizada

## Problema
A unidade era reconhecida por pedaços espalhados (`documentos`, `pagadores`, apelidos, sugestão da IA). Em produção `mova.grupo_unidade.documentos` está vazio nas duas unidades Saci e o CNPJ não está em `public.unidades`/`organizacoes`; resultado: `UNIDADE_NAO_IDENTIFICADA` nas pendências e `TOMADOR_NAO_CONFIRMADO` em 22 das 24 notas.

## Causa-raiz achada na leitura
`cnpjDe(unidade)` olhava só `documentos`, ignorando o documento dos **titulares** (`pagadores`). A Subway Saci já tem um titular com documento completo cadastrado, mas a conferência do tomador nunca o usava.

## O que muda (sem cadastro novo, sem escrita em produção)
- `dominio/identidadeEmpresarial.js` (puro): `documentosDaUnidade` (com origem), `cnpjsDaUnidade`, `razoesSociaisDaUnidade`, `identificarEmpresa({papel, documento, nome})`, `papeisDaLeitura` e `sugerirDocumentosDasUnidades`.
- Papéis: PAGADOR, TOMADOR, RECEBEDOR, EMITENTE, FORNECEDOR; o campo lido depende do tipo do documento (comprovante × nota × boleto).
- Regras: documento cadastrado = FORTE (autoriza); só nome = FRACO (nunca autoriza escrita); marca genérica, apelido e sugestão da IA nunca identificam; mesmo documento/nome em duas unidades = AMBÍGUO; nome cadastrado com documento diferente = conflito.
- `unidadesDoMova.cnpjsDe` + `conferirNotaDoEntregador` aceitam lista de CNPJs (matriz/filial). O cadastro tem precedência sobre o tomador aprendido.
- `sugerirDocumentosDasUnidades`: propõe documento a partir de notas já lidas (nome = razão social cadastrada, documento único, ≥3 ocorrências), sempre `exigeConfirmacaoHumana`. Nunca grava.

## Simulação em leitura (produção, nada alterado) — 24 notas
| Unidade | Notas | TOMADOR_NAO_CONFIRMADO | Resolvidas só pelo cadastro atual | Resolvidas se o candidato for confirmado |
|---|---|---|---|---|
| Subway Saci | 13 | 12 | 12 | 12 |
| Açaí no Grau Saci | 11 | 10 | 0 | 10 |

Notas que passam a CONFERIR no tomador (sem outros motivos): Subway 7, Açaí 5 (com o candidato). As demais continuam divergentes por outros motivos (valor, competência, emitente, período) — a correção do tomador não as aprova.

## Pendências (27)
O documento do cadastro só ajuda quem tem pagador/destinatário lido: 7 `UNIDADE_NAO_IDENTIFICADA` de comprovantes (5 casam o titular por nome, FRACO: não autoriza), 2 relatórios, 1 recibo e 1 outro sem evidência empresarial. Nenhuma é resolvida automaticamente.

## Informação externa necessária (bloqueio real, só estes)
1. Confirmar o CNPJ do tomador do **Açaí no Grau Saci** (candidato visto 10× nas notas com razão social igual ao titular cadastrado; só o proprietário confirma).
2. **Subway North Shopping**: sem nenhuma evidência no sistema; informar razão social e CNPJ.
3. Registrar o CNPJ da Subway Saci em `documentos` (hoje só no titular) — opcional, a conferência já o enxerga.
Os valores ficam fora do repositório (público); a confirmação é feita pela Central, não por commit.

## Testes
`test/mova-financeiro/identidade-empresarial.test.js` (ID-1..ID-9, dados sintéticos). Regressão local: 50/52 nos arquivos de entregadores/identidade; as 2 falhas (H1, A2-E1) são as conhecidas de main, corrigidas no #317.

## Risco / rollback
Baixo: só amplia a origem do CNPJ conhecido; sem migration. Rollback = reverter o PR.

## Confirmação administrativa pela Central (PR de continuação)
- Reaproveita `mova.identidade_fiscal_tomador` (migração 0029 já existente): a confirmação grava `situacao = CONFIGURADO`; **sem migração nova**, sem dado no repositório.
- API (permissão de configurar; escopo sempre a unidade da sessão): `GET /mova/identidade-empresarial` (evidência), `POST /mova/identidade-empresarial-previa`, `-confirmar`, `-revogar`.
- Evidência mostrada: razão social identificada, documento candidato **mascarado**, notas correspondentes, titular bancário relacionado, origem, divergências, unidade proposta.
- **Gravação desligada por padrão** (`identidadeEmpresarialGravar`): `confirmar`/`revogar` respondem 409 `GRAVACAO_DESLIGADA` e não escrevem nada nem auditam.
- Com a chave ligada: digitar o CNPJ duas vezes, DV válido, justificativa, auditoria só com documento mascarado, idempotente, reversível; documento já usado por outra unidade exige evidência adicional (duas unidades nunca viram uma).
- O documento confirmado vale junto com os do cadastro na conferência das notas (matriz/filial) e **nunca é sobrescrito** pelo aprendizado das notas. Confirmar o tomador não aprova nenhuma nota.
- Subway North Shopping: sem evidência ⇒ aparece como SEM_EVIDENCIA, não habilitada para operações automáticas; não bloqueia o restante.
- Tela: cartão "Identidade da empresa" na aba Entregadores do MOVA no Financeiro (botões desabilitados enquanto a gravação estiver desligada). A API tem testes (IDA-1..IDA-8) e a tela foi **homologada em navegador real** (Chromium via Playwright, `frontend/test/identidadeEmpresarial.browser.test.js`, BR-1..BR-9, 9/9) contra as rotas reais com armazenamento em memória e dados sintéticos: evidência e documento mascarado (o CNPJ completo nunca está no HTML), gravação desabilitada por padrão e 409 no servidor, digitação dupla e justificativa obrigatórias, confirmar/revogar, permissões (403), isolamento entre unidades, documento de outra unidade (409), notas nunca aprovadas, celular/tablet/desktop sem rolagem horizontal, North sem evidência. Rodar: `FIN_PLAYWRIGHT_PATH=<playwright-core> FIN_CHROME_EXE=<chrome> node --test frontend/test/identidadeEmpresarial.browser.test.js` (sem Playwright é pulado).
