# Financeiro 3.0 — preparação definitiva para publicação (03/12/2026)

> Repositório público: sem valores, lojas, pessoas ou arquivos reais. Valores reais, prévias e capturas com dados reais ficam no
> relatório privado. Ensaios em memória e em PostgreSQL **isolado**; produção só **lida** (sessão `read only`). Nada foi mesclado,
> publicado, aplicado, concedido ou ligado.

## 1. Candidatos
| Peça | Ramo | Base | Conteúdo |
|---|---|---|---|
| #294 | `feat/fin3-tesouraria-caixa-fisico` | `main` | Caixa Físico, Tesouraria, resumo executivo, integridade, migração 0038 (FV2) |
| #295 | `feat/fin3-redesign-financeiro` | #294 | telas (Visão Geral, DRE com abas, centrais, menu) |
| MOVA (PR próprio) | `feat/mova-fechamento-saipos-persistente` | #294 | migração 0032 (schema `mova`): rotina das imagens com estado persistente |

O PR do MOVA não bloqueia #294/#295: sem a 0032 a rotina fica **bloqueada** (`ROTINA_SEM_PERSISTENCIA`) e não lê nada.

### Acréscimos desta rodada no #294
1. **Entrega Sob Demanda (iFood)** passa a preferir a subcategoria `ENTREGA_SOB_DEMANDA_IFOOD` quando a unidade a tiver. Sem ela,
   nada muda. Teste sintético: DRE e resultado iguais, um único nó de apresentação (sem dupla dedução), quantidade de entregas
   preservada, identificação original mantida, novas versões do relatório já na subcategoria.
2. **Retirada já lançada como despesa pelo fluxo antigo não vira sangria também.** A rota de sangrias do relatório pula a linha
   cuja despesa antiga ainda está ativa (contador `jaLancadasComoDespesa`). Depois de estornar a baixa e cancelar a conta
   (histórico preservado), a retirada entra pendente, ligada à linha do relatório oficial (RP-10).

## 2. Checklist de publicação (cada passo com autorização própria)
| # | Passo | Conferência | Parar aqui é seguro? |
|---|---|---|---|
| 1 | Conferir `main` e SHAs: `main` = a base registrada no PR; #294/#295 = os SHAs **testados** (seção 6) | `git rev-parse`; PR sem commits novos | sim |
| 2 | Backup lógico do schema `financeiro_v2` (kit da 0037) | arquivo gerado, tamanho > 0 | sim |
| 3 | Validar o backup (restaurar num banco descartável e contar tabelas/linhas) | 45 tabelas; contagens iguais ao inventário | sim |
| 4 | Conferir schema de produção = 0037 (`producao/inventario.sql`) | 45 tabelas, sem a ação nova | sim |
| 5 | Aplicar a 0038 (`producao/atualizar.sql`, uma transação) | — | sim (a `main` ignora as tabelas novas; ensaio 1.4) |
| 6 | Verificar a 0038 | 48 tabelas; restrição de ações com `conferir_caixa_fisico` | sim |
| 7 | Mesclar o #294 — **só depois do passo 6** | merge commit registrado | sim (sem deploy nada muda) |
| 8 | Deploy do backend | — | — |
| 9 | Saúde e rotas (`/health`, status do v2, consultas principais, relatório de sangrias aceito) | 200 nas rotas; nenhum 5xx | **sim: ponto de interrupção principal** |
| 10 | Atualizar a base do #295 para a `main` nova | diff do #295 só frontend | sim |
| 11 | Mesclar o #295 | — | sim |
| 12 | Deploy **manual** do frontend (serviço só-frontend não publica sozinho) | versão nova servida | sim |
| 13 | Homologação visual e funcional logada (Visão Geral, DRE, Tesouraria, Caixa Físico, centrais) | roteiro do doc 05 | sim |
| 14 | Fundo fixo por empresa, vigência = data de implantação (valores no relatório privado; North pendente) | histórico da configuração | sim |
| 15 | Concessões de `conferir_caixa_fisico` (só quem confere dinheiro) | kit de concessão | sim |
| 16 | Ativação incremental (seção 4), uma fonte por vez | conservação sem violação | sim |
| 17 | Homologação operacional (uma semana de uso real) | sem divergência aberta | — |

**Garantia de ordem:** o #294 nunca vai antes da 0038 (passo 7 exige o 6). Se ainda assim o código chegar antes, o relatório de
sangrias é **recusado antes de confirmar** (ensaio 3.2) e nada fica sem destino.

## 3. Reversão e contingência
- **Prioridade: voltar o código** (deploy anterior no Render). A 0038 e os dados dela **ficam**; a `main` convive com ela (ensaio 1.8).
- Reverter a 0038 só se ela não tiver uso; com envelopes, sangrias ou movimentos a reversão **recusa** (ensaio 1.9). Nunca há
  reversão destrutiva com dados.
- Frontend com problema e backend bom: voltar só o frontend (o #294 serve as telas antigas sem erro).
- MOVA: sem a 0032 a rotina fica bloqueada. Com a 0032 e problema, desligar o modo da rotina; a reversão da 0032 renomeia as
  tabelas (`*_revertida_0032`) e preserva os dados.

## 4. Matriz de ativação gradual (atualiza o doc 03)
| Item | Estado | Bloqueio para ligar |
|---|---|---|
| North (todas as fontes) | **desligado** | relatórios da própria North; homologação com eles |
| Rotina do MOVA no grupo do Açaí | **desligada** | 0032 aplicada (autorização) + homologação em modo observação (doc 04) |
| Grupo Contas a Pagar (MOVA) | inalterado | — (permissões financeiras não mudam) |
| Automação da Subway Saci por imagens | **desligada** | prints reais do SWF para homologar a leitura |
| Extrato Unicred incremental | **desligado** | a importação do extrato **não casa** com pagamentos manuais já registrados (cada linha vira movimento novo): importar dias já pagos à mão duplicaria saídas. Precisa casar extrato × movimento manual antes de ligar |
| iFood/99Food (Açaí e Subway) | Pode | item ADJUSTMENT decidido (seção 5.2) |
| SAIPOS formas de pagamento (Açaí) | Ligar primeiro | conferir vendas regeneradas |
| Caixa Físico (todas) | após publicação | 0038 + concessões + fundo fixo |

## 5. Investigações desta rodada
### 5.1 Royalties lançados com valor ×100 (Subway Saci)
Simulação no núcleo real (PostgreSQL isolado, estado reproduzido): estorno da baixa → cancelamento da conta (o ajuste de
contrapartida cai junto, sem efeito na DRE) → relançamento no valor correto → baixa **no mesmo movimento** do pagamento →
conciliação → DRE e saldo. Resultado: saldo da conta inalterado, uma só saída, a linha de royalties fica com o valor correto e o
resultado do mês não muda (a contrapartida já neutralizava). Os passos **precisam ir juntos** (no meio, a linha fica zerada).
Nenhum pagamento novo; nada apagado (histórico: criação, ajuste, liquidação, estorno, cancelamento). A conciliação com o extrato
depende do item "Extrato Unicred" acima. Valores no relatório privado.

### 5.2 ADJUSTMENT do iFood (reversão de mensalidade)
Por que cairia em dezembro: a aplicação da conciliação usa `competencia = data da linha` (`conciliacaoIfood.js`, criação dos
lançamentos). A `competencia` informada pelo iFood fica guardada (`competenciaInformada`) mas só gera o aviso
`PERIODO_DO_DOCUMENTO`. A linha de ajuste vem no ciclo seguinte ao da mensalidade, com data do mês seguinte.
Separação correta:
| Conceito | Origem no relatório | Uso |
|---|---|---|
| competência gerencial | `competencia` (informada) | DRE |
| data de lançamento | `data_faturamento` | calendário do dia |
| ciclo financeiro | `data_apuracao_inicio/fim`, `id_saldo` | agrupamento do repasse |
| data de repasse | `data_repasse_esperada` | fluxo de caixa (recebível) |
Dois limites do código atual, **sem correção nesta rodada** (o item continua bloqueado até a decisão):
1. a classificação de item sem regra é **por descrição** (`descricao:adjustment`): decidir uma vez vale para todo ADJUSTMENT
   futuro, o que contraria "sem regra universal". A decisão correta precisa de chave por linha (ex.: id do saldo) e de competência
   explícita;
2. o lançamento aplicado usa a data da linha como competência.
Até lá, o item fica pendente; a aplicação do relatório que o contém fica bloqueada (comportamento atual, seguro).

### 5.3 Datas do iFood em UTC (achado)
`data_faturamento` vem em UTC (`...Z`) e o leitor usa os 10 primeiros caracteres. Linhas faturadas entre 21:00 e 23:59 (horário
de Brasília) caem no **dia seguinte**; na virada do mês, na competência seguinte. No arquivo real conferido, cerca de 7% das
linhas estão nessa faixa. Pré-existente (já em produção). Não corrigido agora: mudar reatribui dias já aplicados e conferências
com a SAIPOS; exige decisão e reaplicação versionada.

### 5.4 Sangrias do Açaí lançadas como despesa
Estado atual: despesas pagas pela conta do caixa da loja, ligadas às linhas do relatório SAIPOS. Preparado (não aplicado):
para cada uma, estornar a baixa e cancelar a conta (histórico preservado) e rodar a rota de sangrias do relatório: a retirada
entra **pendente** no calendário do Caixa Físico, ligada à linha oficial; nada presumido (nem cofre, nem despesa). Efeito na DRE:
sai de "Outras despesas". Reimportar ou repetir não duplica (RP-10). Leitura futura do MOVA no mesmo dia: a sangria da imagem e a
do relatório aparecem juntas como **possível duplicidade** no calendário (CF-22) e uma mesma despesa não justifica duas
sangrias (CF-19); a escolha de qual cancelar é manual.

### 5.5 Simples Nacional
Mantido pendente até o DAS. Nada alterado por suposição.

### 5.6 Entrega Sob Demanda
Preparado (não aplicado): criar no plano do Açaí `ENTREGAS_TERCEIRIZADAS` (em Despesas comerciais) e a subcategoria
`ENTREGA_SOB_DEMANDA_IFOOD`; reclassificar os lançamentos existentes (`reclassificarLancamento`, histórico RECLASSIFICACAO).
Antes × depois: Comissões de plataforma → Entregas terceirizadas / Entrega Sob Demanda; receita líquida, resultado e quantidade
de entregas iguais; um único nó (sem dupla dedução). Competência aberta em produção (reclassificação permitida).

## 6. Redesenho (#295) — implementado × só documentado
| Item | Situação | Evidência |
|---|---|---|
| Visão Geral em três dimensões (desempenho, situação financeira, integridade) | implementado | capturas 1440/820/390 (sintéticas) |
| Resumo executivo calculado no servidor | implementado (#294, `resumoExecutivo.js`) | testes + capturas |
| DRE com abas (Demonstrativo, Comparativo, Evolução, Integridade) | implementado | capturas por aba |
| Análise vertical e horizontal | implementado (Comparativo mensal) | captura `dre-comparativo` |
| Evolução de 6 meses | implementado (`telasEvolucao.js`, geometria no servidor) | `financeiroV2Evolucao.test.js` + captura |
| Painel de integridade (5 situações) | implementado (#294, `integridadeDre.js`) | captura `dre-integridade` |
| Abas internas das centrais (SAIPOS, SWF, iFood, 99Food) | implementado | capturas |
| Tesouraria, Caixa Físico, Contas a Pagar no sistema visual da plataforma | implementado | capturas |
| Calendários (Caixa Físico, Tesouraria) | implementado | capturas |
| Menu | implementado (rota inexistente corrigida) | teste de interface |
| Comparação lado a lado com o Dashboard Operacional real | **não feita** | extensão do navegador desconectada nas duas tentativas; só houve comparação com o código da plataforma |
| Homologação visual logada com dados reais | **não feita** | depende da publicação (passo 13) |
