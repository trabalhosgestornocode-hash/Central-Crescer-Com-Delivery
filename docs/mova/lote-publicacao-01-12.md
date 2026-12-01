# Lote MOVA de 01/12/2026 — validação integrada (NADA publicado)

Branch de integração local: `integ/mova-lote` (a partir de `origin/main`). Nenhum PR foi mergeado, nada foi aplicado em produção,
`backend/.env` não foi lido nem usado. Este documento é o roteiro para o usuário decidir; tudo abaixo "exige autorização" até dito o contrário.

## 1. Ordem de merge validada
`#269` (já na main, ff4d997) → **#270** → **#279** (base #270) → **#280** → **#282**.
Merges sequenciais sem nenhum conflito de texto. Observação: o #279 tem como base o branch do #270; mergear o #279 no GitHub exige que o #270
já esteja na main (ou retargetar o #279 para a main depois do #270). #280 e #282 têm base main e são independentes entre si.

Commits de correção feitos na integração (além dos 4 merges):
1. Pacote de produção do MOVA regenerado com a 0030 **e a 0031** (o #279 não regerou `instalar.sql`/`atualizar.sql`; o #270 não incluiu `autorizacao_liberacao`
   na lista de tabelas esperadas do `pacoteProducao.mjs`). `node scripts/mova/pacoteProducao.mjs --conferir` confere.
2. `reverter-0031.sql` agora é transacional, com guardas (0031 aplicada; nenhuma migração posterior) e remove o registro de `mova.mova_migracao`
   (como o reverter-0030). Antes não removia o registro nem tinha guarda.
3. **Bug de integração #269 × #279**: uma nota *substitutiva* (semana já aprovada com nota de competência errada) que falhava por causa técnica (cofre fora do ar)
   era descartada em silêncio pelo reprocessamento (`SEMANA_JA_RESOLVIDA`), porque a semana já não "aguarda nota". Agora a recuperação aceita a substitutiva
   (conferida como CONFERE e ainda substituível), anexa e marca a nota anterior como substituída; semana liberada/paga nunca recebe a nota. Testes IS1/IS2.
4. Testes ajustados ao contrato novo dos PRs (eles não os atualizaram): `conversa-orcamento-implantacao` (reverter-0031 antes do 0030), `avisos-diarios` (AD-2/2b/3
   passam a simular a entrega do aviso das 10h), `agente2-entregadores-fluxo` (campos novos do resumo da rotina), `agente2-entregadores-rotina` E4 (mensagem privada de
   "liberado" além do aviso ao grupo), `financeiro-autonomo-juros` AUT-S1 (novo motivo `DUPLICIDADE_OBRIGACAO_JA_PAGA`; ver risco R2).

## 2. Migrations (schema `mova`) — sem colisão de numeração
Numeração no repositório: 0001–0029 na main; **0030** (#270) e **0031** (#279). Nenhum outro PR aberto cria migração do MOVA em 0030/0031
(#210/#211/#214, MOVA CORE, estão empilhados e antigos; #281 e #170 não têm migração MOVA). #280 e #282 não têm migração. Nenhuma migração do Financeiro v2
(0037 é a última) nem da plataforma (166 é a última) é criada por este lote.

Estado de produção (SEM consultar o banco): o pacote `database/mova-financeiro/producao/atualizar.sql` da main lista como "já instaladas" 0001–0018, 0020, 0022–0025, 0027
e como "novas" **0026, 0028, 0029** (mais 0030/0031 deste lote). Ou seja, pelos documentos, a produção estava no MOVA **0027** (com lacunas deliberadas 0019/0021 não instaladas),
e 0026/0028/0029 (já na main) **ainda não aplicadas** quando o pacote foi gerado. **Confirmar no banco antes** (`select nome from mova.mova_migracao order by nome`) — não verifiquei.
O `atualizar.sql` confere nome + sha256 de cada migração instalada e aborta sem mudar nada se algo divergir, e roda em uma transação.

| Migração | PR | O que faz | Reverter |
|---|---|---|---|
| 0026, 0028, 0029 (pendentes de produção, já na main) | #251/#254 etc. | notificações de pagamento, fila priorizada com `valida_ate`/`adiamentos`, identidade fiscal | `recuperacao/reverter-0026/0028/0029.sql` |
| **0030** `autorizacao_liberacao` | #270 | tabela de autorizações individuais (sem DELETE) | `reverter-0030.sql` (renomeia a tabela, preserva a trilha) |
| **0031** recuperação de nota | #279 | estados `FALHA_TECNICA_TEMPORARIA`/`AGUARDANDO_REPROCESSAMENTO`, colunas de tentativas, novos tipos de envio | `reverter-0031.sql` (só se nenhuma linha usa os novos valores) |

Dependências de código × migração:
- **#279 exige a 0031 ANTES do deploy** do backend: sem ela `marcarFalhaTecnica` viola o CHECK de `nota_entregador.estado` e o tratamento de falha técnica do anexo quebra.
- **#280 depende da 0028** (`valida_ate`, `adiamentos`, estados `EXPIRADA`/`ENVIANDO`); sem ela degrada para o comportamento antigo (sem validade) mas perde o objetivo do PR.
- **0030 é inofensiva e opcional**: nada no código a usa em produção (ver #270 abaixo); vem junto porque o pacote aplica em ordem.
- Aplicar o pacote só com autorização específica, como `postgres`, na janela combinada. Ordem: **migrações → deploy do backend → flags**. Reverter em ordem inversa (0031 antes da 0030).

## 3. Flags, envs, concessões
- **#270 (liberação automatizada)**: `habilitada=false` por padrão **e não está ligada a nada** (`criarLiberacaoAutonoma` só é instanciada em testes; não há rota/CLI para criar autorização).
  Além disso as ações estreitas do Financeiro v2 (`conferir_nota_entregador`, `liberar_pagamento_entregador`) e as operações `conferirNotaDoEntregador`/`liberarPagamentoDoEntregador`
  da porta operacional **não existem** (só a ação ampla `conciliar`, que a identidade técnica não tem e não deve ter). Mexe em RLS do Financeiro v2 → PR próprio, revisão específica
  e concessão por unidade no padrão `operacoes-0037/04-concessao.sql`. **Neste lote, o #270 é só fundação: nada a ligar.**
- **#279**: sem env nova. `reprocessarNotas` roda dentro da rotina de entregadores (`MOVA_ENTREGADORES` e `MOVA_ENTREGADORES_ROTINA` já existentes) e precisa da concessão operacional
  `anexarDocumentoDoEntregador` (já existente; sem ela a nota fica em espera sem gastar tentativa). O aviso "pagamento liberado" ao entregador usa a **mesma automação AVISO_GRUPO** da unidade
  (sem flag própria): ligada a automação, depois da 1ª passada (que só marca a base, nada retroativo) todo fechamento que passar a LIBERADO_PAGAMENTO gera uma mensagem privada ao entregador cadastrado.
- **#280**: sem env nova. Muda comportamento do envio (adia sem gastar tentativa com o Gateway fora; aviso diário expira em 45 min e é refeito com consulta nova) e adiciona `GET /mova/indicadores`
  (somente leitura, permissão "ver" da unidade; visão geral exige "configurar") e `conectividadeEnvio` em `/mova/estado`. Sem flag.
- **#282**: **sem flag — ativo assim que o backend subir** (motor central de duplicidade antes de criar despesa e revalidação na aprovação). Não há como desligar sem rollback do deploy.
- Nenhuma concessão nova de `financeiro_v2` é necessária para #279/#280/#282.

## 4. O que fica DESLIGADO / sem efeito após o lote
- Liberação automatizada de entregador (#270): fundação inerte; nenhuma autorização, ação ou concessão existe.
- Qualquer automação de WhatsApp só age onde já estava ligada (automações por unidade); nenhuma flag nova é ligada por este lote.

## 5. Conflitos/duplicidades entre #269 e #270/#279
- Não há duas implementações da mesma funcionalidade. #269 (competência divergente recusada + nota substitutiva) vive em `entregadoresMova.atender`; #279 só trata **falha técnica**
  (estado separado, não recusa) e #270 só a liberação por autorização. Competência: #270 usa a competência da nota na avaliação (bloqueio de competência na liberação) e #269 a recusa antes
  do anexo — consistentes. Avisos: #279 adiciona a mensagem "em processamento/recuperada/esgotada" e a "liberado ≠ pago"; #269 mantém a orientação de competência — sem texto contraditório (cobrança é suprimida enquanto a nota está em recuperação).
- **A única interação real era o bug 3 acima (corrigido).**
- Lacuna residual: a substitutiva em recuperação conta como "nota viva" (`ESTADOS_VIVOS`) para impedir cobrança/duplicata — correto; mas não há aviso ao grupo da gerência quando ela é recuperada (só ao entregador).

## 6. Regressão combinada (PostgreSQL descartável próprio, `FV2_REPOSITORIO=postgres`)
Cluster em pasta própria do scratchpad (`fv2-pg-teste`, porta 54777, helper `fv2-banco-teste.mjs` sem contornar a trava), `node --test` com lista explícita
(`test/mova-financeiro/*.test.js` + `test/mova-core/*.test.js`, 984 testes).

- Rodada completa (concorrência 2, antes dos ajustes de teste): 984 testes; as falhas de infraestrutura (cluster derrubado por testes de queda, ECONNREFUSED) invalidaram parte da rodada — por isso a comparação final foi refeita com `--test-concurrency=1` e cluster reiniciado, nos 7 arquivos com falha + os 3 novos do lote.
- **Main** (mesmo cluster, concorrência 1, 7 arquivos afetados): 102 ok / 3 falhas — **A2-H9, A2-H10, ES-2** (A2-D1 passou; é intermitente).
- **Integração, antes dos ajustes**: 14 falhas = as 3 da main + 11 causadas pelo lote (E1, E4, AD-2, AD-2b, AD-3, IM-01..05, AUT-S1) — todas eram testes desatualizados em relação ao contrato novo dos PRs (item 1.4), não defeitos de produto, exceto o bug 1.3 (coberto por teste novo).
- **Integração, depois dos ajustes** (7 arquivos + `integracao-substitutiva-recuperacao`, `mova-entregadores-recuperacao`, `duplicidade-integracao`): 121 ok / 4 falhas na 1ª passada — A2-H9, A2-H10, ES-2 (idênticas à main) e AUT-S1 (erro do meu ajuste de teste, corrigido em seguida; `financeiro-autonomo-juros` 7/7 ok).
- `mova-core/agente-crescer-homologacao` e `mova-core/vinculo-producao` falham também na main neste ambiente (pré-existentes).
- Testes novos do lote: #270 L1–L9/PL1, #279 recuperação, #280 disponibilidade/indicadores, #282 duplicidade e IS1/IS2 (integração) — passam.
- Não rodei a suíte completa do backend (`test/*.test.js` fora do MOVA) nem testes de navegador.

## 7. Riscos
- **R1 — Suites com PG derrubam o cluster**: testes de queda/recuperação fazem shutdown imediato; rodar suites em paralelo (`--test-concurrency=2`) contra um mesmo cluster gera falhas em cascata (ECONNREFUSED).
  Usar `--test-concurrency=1` e reiniciar o cluster (`iniciar`) se cair.
- **R2 — #282 sem escape para compra legítima repetida**: com evidência COMBINADA (favorecido + valor + competência + vencimento/data do pagamento) de uma obrigação já paga, o MOVA responde
  "já está registrado" e **não pergunta mais** — o título do Financeiro não expõe o identificador do Pix, então uma 2ª compra idêntica no mesmo dia/fornecedor/valor sem conta MOVA anterior fica
  bloqueada (a saída "outra compra" do fluxo antigo não é alcançada por esse caminho). Lado seguro (não duplica), mas pode travar caso legítimo. Decisão do usuário: manter, ou perguntar (com "outra compra")
  quando a evidência for só COMBINADA. Sem flag para desligar.
- **R3 — #279 mensagens novas ao entregador**: "pagamento liberado" sai sozinho para entregadores com privado cadastrado quando a automação AVISO_GRUPO da unidade está ligada. Revisar o texto antes.
- **R4 — #280**: 10h não entregue expira em 45 min e o aviso é refeito (texto "Atualizado às HH:MM"); o das 15h deixa de tratar o das 10h não entregue como "janela anterior".
- **R5 — 0026/0028/0029 pendentes**: conferir o estado real do banco; se algo diferir do documentado, o `atualizar.sql` aborta (comportamento desejado).
- **R6 — suites de MOVA CORE** (`mova-core/agente-crescer-homologacao`, `vinculo-producao`) falham também na main neste ambiente (pré-existentes).

## 8. Rollback por PR
| PR | Rollback |
|---|---|
| #282 | reverter o deploy (sem migração, sem dado persistido novo; propostas marcadas `REJEITADA` com `obsoleta:true` permanecem como histórico) |
| #280 | reverter o deploy (sem migração; mensagens `EXPIRADA`/avisos `FALHOU` permanecem; a 0028 continua válida) |
| #279 | reverter o deploy; depois, se necessário, `reverter-0031.sql` (só sem linhas nos novos estados/tipos — antes reprocessar/concluir as notas em `FALHA_TECNICA_TEMPORARIA`/`AGUARDANDO_REPROCESSAMENTO`) |
| #270 | reverter o deploy; `reverter-0030.sql` (renomeia a tabela, preserva a trilha) — somente depois do reverter-0031 |
| Ordem | deploy volta primeiro; migrações depois, em ordem inversa (0031 → 0030) |

## 9. O que exige autorização do usuário
1. Merge dos PRs no GitHub (#270 → #279 → #280 → #282) e do branch `integ/mova-lote` se for usado como veículo (os 4 merges já estão nele).
2. Aplicar `atualizar.sql` em produção (0026, 0028, 0029, 0030, 0031) — após conferir o estado real do `mova.mova_migracao`.
3. Deploy do backend (Render) depois das migrações.
4. Decisão sobre R2 (duplicidade sem escape) e R3 (mensagem "liberado" ao entregador).
5. Qualquer ligação futura da liberação automatizada: ações estreitas no Financeiro v2 (migração/RLS), concessão por unidade e autorização individual por obrigação — nada disso existe.
