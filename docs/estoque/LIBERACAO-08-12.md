# Estoque 2.0 — liberação para uso operacional (08/12/2026)

* PR: https://github.com/trabalhosgestornocode-hash/Central-Crescer-Com-Delivery/pull/335 (rascunho)
* Branch `feat/estoque-2-liberacao`, a partir da `main` (e69ccfd)
* **Nada foi feito em produção:** sem merge, sem deploy, sem migration aplicada, `inventory_v2` desligado em todas as empresas.

## 0. GO / NO-GO

| Item | Situação |
|---|---|
| Código (backend, frontend, migrations) | **GO** — testes verdes; as falhas que sobram existem também na `main` |
| Experiência no celular | **GO** — 10 larguras sem rolagem horizontal, toques ≥ 44 px, fluxos completos em navegador real (Chromium emulado) |
| Baixa automática por venda | **NO-GO** — fica desligada (seção 7) |
| Dispositivo físico (Android, iPhone/Safari) | **Não testado** — só emulação em Chromium; recomendo conferir num aparelho antes da contagem |
| Produção | **Pendente de autorização:** migrations 167–170 → merge → deploy → ligar o módulo na unidade piloto (seção 9) |

**Recomendação:** GO para o inventário físico manual em 08/12 na unidade piloto, depois dos passos da seção 9.

## 1. Commits enviados

| Commit | O quê | Pode reverter sozinho? |
|---|---|---|
| d1d3459 | Estoque 2.0 recuperado de `35c9a91` (167–170, 22 rotas, tela, testes) | base |
| 7bbb44e, bfabf33 | teste de permissões sem esperar o banco fictício + relatório | sim |
| b3e2961 | **mobile:** contagem rápida, filtros, rascunho local, estado zerado ao trocar de unidade | sim |
| 210c758 | **mobile:** recebimento com vários insumos + saídas por motivo | sim |
| edd7210 | topo global sem rolagem horizontal em 320 px (afeta todas as telas, só CSS) | sim |
| 6627380 | **mobile:** barra inferior, ações rápidas, listas rotuladas, aviso de conexão, testes de homologação | sim |
| 27ba605, 77421cb | servidor recusa custo sem `cmv.ver` (antes só a tela escondia o campo) | sim |
| (este) | capturas e relatório | sim |

## 2. O que já existia e foi reaproveitado

* Commit `35c9a91` da `feat/estoque-e1` (01/12), **nunca mergeado**. Era por isso que o menu mostrava "em breve": na `main` o item do menu é `tipo: "construcao"`.
* Migrations 167 (razão imutável, locais, saldos, inventários), 168 (desliga o gatilho legado de baixa por venda), 169 (histórico de custo, versões de ficha) e 170 (CMV real), cada uma com rollback. **A numeração 167–170 continua livre na `main`** (conferido em 07/12; a main vai até 178 e não tem 167–174).
* As 22 rotas atrás de `requireModulo(inventory_v2)` e da permissão de cada rota estão preservadas. As restrições da 166 (PR #274) também.
* Nenhuma regra de negócio foi reescrita. As mudanças desta etapa são de tela, mais uma guarda de servidor (custo exige `cmv.ver`).

## 3. Kit AI Atlaz

**Não encontrado** nesta máquina: não há plugin, skill, pasta nem instruções com esse nome, e a busca no catálogo de plugins não retornou nada. Em seu lugar usei o que está instalado: o fluxo do plugin superpowers (investigar antes, testar, verificar antes de afirmar) e as diretrizes de interface (`web-design-guidelines` e `frontend-design`), aplicadas a toques ≥ 44 px, foco visível, rótulos acessíveis e `inputmode`/`enterkeyhint`.

## 4. Auditoria das oito abas e do assistente (antes da mudança, 390 px)

| Ponto | Antes | Agora |
|---|---|---|
| Contagem | ~280 px por item (Quantidade, Unidade, Custo, Salvar, Zero empilhados), 2,5 itens por tela | linha compacta com −/+, Salvar e Zero; custo recolhido; Enter salva e pula para o próximo não contado |
| Navegação | abas no topo, cortadas e fora do alcance do polegar | barra inferior fixa (Início, Contar, Receber, Saída, Mais), com safe area |
| Tabelas | viravam uma pilha de números sem rótulo | listas rotuladas ("Saldo", "Mínimo", "Por local"…) |
| Entrada | um insumo por envio | vários insumos no mesmo recebimento, com revisão antes de confirmar |
| Saídas | "Perda / Vencimento / Consumo" + justificativa livre | 7 motivos em botões; o motivo vai escrito na justificativa |
| Início | só números | ações rápidas (Receber, Saída, Contar/Retomar, Saldos) + empresa · unidade |
| Já adequado | — | campos ≥ 44 px na contagem, chave anti-duplicidade, contagem cega, "não contado ≠ zero", sem diálogos nativos |
| Rolagem horizontal | 320 px: o topo global passava para 368 px | corrigido no CSS do topo (edd7210) |

## 5. Melhorias mobile

* **Inventário (prioridade):** linha por item, sem modal. Tem −/+ (decimal brasileiro, nunca negativo), teclado decimal, unidade por item (g↔kg, ml↔l), botão "Zero" separado de "não contado", busca, filtros com contagem (Todos / Não contados / Contados / Recontar), agrupamento por local, progresso fixo no topo, recontagem pedida na revisão, conferência gerencial e aprovação.
* **Rascunho e retomada:** o que foi digitado e ainda não confirmado fica guardado no aparelho, isolado por conta, perfil, empresa e unidade. Sobrevive a recarregar a página. O item aparece como "não enviado", e um aviso traz o botão "Enviar agora".
* **Recebimento:** Fornecedor → Insumos (vários) → Quantidades → Custo (só para quem tem `cmv.ver`) → Documento → Revisão → Confirmação. Cada linha leva uma chave estável (`<recebimento>.<n>`): se a conexão cair no meio, "Reenviar pendentes" manda só o que faltou, sem duplicar.
* **Saídas:** Consumo interno, Desperdício, Avaria, Vencimento, Consumo da equipe, Teste operacional e Outra retirada (detalhe obrigatório). Todos usam os tipos que já existem no razão (`consumo_interno`, `perda`, `vencimento`); não foi criado tipo novo. Validação de saldo e estorno sem mudança. O ajuste manual de gestão fica recolhido.
* **Conexão instável:** faixa "Sem conexão" e mensagens que separam falha de rede de recusa do servidor. Nada é dado como feito sem resposta OK do servidor. Não há fila offline automática.
* **Troca de unidade:** o estado da tela é zerado quando a empresa ou a unidade mudam. Antes, um inventário aberto da unidade anterior podia continuar na tela.
* **Desktop preservado:** abas laterais como antes; a barra inferior só aparece até 760 px.
* **Foto do recebimento:** não existe hoje armazenamento de anexos para o Estoque (nem rota, nem bucket). Fica como próxima evolução, junto com OCR, código de barras e PWA.

## 6. Permissões (RBAC existente, sem papel novo)

| Papel | ver | movimentar | inventariar | aprovar/estornar | configurar | ver custos (`cmv.ver`) |
|---|---|---|---|---|---|---|
| organization_admin (administrador) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| unit_manager (gerente) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| operations (operador de estoque) | ✓ | ✓ | ✓ | — | — | ✓ |
| finance, viewer (consulta) | ✓ | — | — | — | — | ✓ |
| kitchen, kitchen_editor, display_operator (cozinha) | — | — | — | — | — | — |

* Movimentar, inventariar, aprovar inventário e estornar ficam separados (estorno exige `estoque.aprovar`).
* **Custos:** valores em R$ só saem com `cmv.ver`, e agora o servidor também **recusa custo informado** por quem não tem essa permissão.
* **Lacuna:** nenhum papel atual separa "ver quantidades" de "ver custos", porque operations e viewer já têm `cmv.ver`. Para um operador que conta sem ver custo, seria preciso um papel sem `cmv.ver`. Não criei papel global (conforme pedido); fica para decisão.

## 7. Baixa automática por venda: **continua desligada**

1. Em produção, `vendas` e `vendas_itens` estão vazias (leitura de 07/12). iFood, SAIPOS e Parser não gravam item a item ali.
2. Não existe mapeamento validado de item vendido → ficha.
3. O gatilho legado ignora rendimento e linhas inativas, aceita saldo negativo e não é idempotente; a 168 o desliga.
4. Cancelamentos e estornos de pedido não chegam como evento de item.

## 8. Testes (07/12, local)

| Suíte | Resultado |
|---|---|
| Postgres descartável `run167.sh` (cadeia 157→170 duas vezes, concorrência, imutabilidade, isolamento entre empresas, rollback) | 114 ok (SQL sem mudança nesta etapa) |
| Backend estoque (regras, matriz papel × rota, portão do módulo, custo sem `cmv.ver`) | 24/24 |
| Backend regressão completa | 6.635 ok; 20 falhas + 1 cancelado, **idênticas às da main** |
| Frontend estoque (unitário) | 12/12 |
| Navegador real, Chromium/Playwright, simulador com dados sintéticos | **8/8**, detalhados abaixo |
| Frontend completo | sem novas falhas; os 5 testes de navegador de outros módulos que falham (Checklist, Configurações 2.0, Foody, Inicialização do Financeiro, Checklist modos) falham **igual na main** |

Os 8 testes de navegador:
* módulo desligado = "em breve";
* assistente completo;
* contagem no celular;
* perfil só de consulta;
* contagem com Enter/−/+ → revisão → recontagem → aprovação → recebimento → estorno → histórico;
* queda de conexão na contagem (rascunho sobrevive ao recarregar e é enviado depois) e no recebimento (2ª linha cai; o reenvio grava uma vez só);
* troca de unidade (o rascunho não vaza);
* 10 larguras: 320, 360, 375, 390, 414, 430, 768, 1024, 1366 e 1920.

Nas larguras, cada uma das 8 abas foi conferida sem rolagem horizontal e com controles ≥ 36 px até 430 px (botões 44–52 px).

**Comparação das falhas pré-existentes do backend** (iguais às da main e69ccfd):
* conversas e visão "naoLidas";
* checklist-operacional-service;
* migrations 088/103 contra a numeração nova;
* DT-02 (arquivo `.mjs` do financeiro-v2);
* distribuições;
* logout cenário 43;
* selecionarPerfil;
* whatsapp-retry (ambiente).

Uma falha nova foi achada e corrigida nesta etapa: a guarda estática da Central proibia o nome `exigirPermissao…`, e a função foi renomeada em 77421cb.

**Dispositivos:** todos os testes rodaram em **emulação** (Chromium, viewport e toque). **Nenhum teste em Android ou iPhone/Safari físicos.** Teclado virtual: os campos usam `inputmode="decimal"` e `enterkeyhint`, e a rolagem centraliza o campo focado, mas o comportamento real do teclado precisa ser conferido num aparelho.

**Capturas** (`docs/estoque/capturas/`, dados sintéticos):
* as 8 abas em 390 px (`w390-*`) e em 1366 px (`w1366-*`);
* `20` início com ações rápidas;
* `21` recontagem;
* `22` histórico com estorno;
* `23` contagem sem conexão;
* `24` recebimento com pendente.

Nas capturas de página inteira, a barra inferior e o botão fixo aparecem no meio da imagem; é efeito da captura, porque na tela eles ficam presos embaixo.

**Próximas melhorias, sem bloquear a liberação:** histórico mais compacto no celular (hoje ~8 linhas por lançamento), foto do documento, código de barras, PWA, papel "operador sem custo".

## 9. Migrations, impacto e rollback

* **Situação:** 167–170 **não aplicadas** em produção. Pré-condição conferida em 07/12: tabelas legadas de estoque vazias.
* **Impacto em produção depois de aplicar:**
  * tabelas novas com RLS e sem grants;
  * gatilho legado de baixa por venda desligado (hoje ele não age, porque `vendas` está vazia);
  * histórico de custo carregado **sem alterar custos**;
  * DRE e Financeiro intocados.
* **Rollback:**
  1. Desligar `inventory_v2` na empresa (imediato; a tela volta a "em breve" e as rotas respondem 403).
  2. Reverter o merge (frontend/backend).
  3. Rollbacks 170→167 **só** em base sem dados de estoque; com dados, manter as tabelas e só desligar o módulo.
* O CSS do topo global (edd7210) pode ser revertido sozinho.

## 10. Ativação por empresa/unidade (cada passo com autorização)

1. Pré-voo só de leitura (tabelas legadas vazias) e backup.
2. Aplicar 167 → 168 → 169 → 170 e conferir grants, RLS, gatilho desligado, funções sem EXECUTE público.
3. Tirar o PR do rascunho → merge → deploy (rotas inertes enquanto o módulo estiver desligado).
4. Ligar `inventory_v2` **só** na empresa piloto e conferir que as outras empresas continuam vendo "em breve".
5. Conceder os papéis certos (operations para quem conta, unit_manager para quem aprova).

## 11. Checklist do primeiro inventário (08/12)

- [ ] Passos 1–5 da seção 10 concluídos
- [ ] Testar o login de quem vai contar **no próprio celular** (Android/iPhone) e abrir Estoque → Contar
- [ ] Assistente → Ativar e cadastrar os locais (seco, câmara fria, freezer…)
- [ ] Conferir insumos: unidade de medida e estoque mínimo
- [ ] Gerente abre o **inventário inicial** (contagem cega)
- [ ] Contar por local: digitar → **Enter** (pula para o próximo); usar **Zero** para o que não existe; nunca deixar "não contado" o que foi visto
- [ ] Usar o filtro "Não contados" para achar o que falta; se a conexão cair, seguir contando e tocar **Enviar agora** quando voltar
- [ ] Enviar para revisão → gerente confere as divergências → pede recontagem do que for duvidoso
- [ ] **Aprovar**: o saldo passa a valer
- [ ] A partir daí: cada recebimento em **Receber** (todos os itens da nota de uma vez) e cada retirada em **Saída**, com o motivo
- [ ] Fim do dia: Início → Ver saldos; gerente usa "Conferir razão × saldo"
