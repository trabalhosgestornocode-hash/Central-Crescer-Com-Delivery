# Estoque 2.0 — liberação para uso operacional (08/12/2026)

Branch `feat/estoque-2-liberacao`, a partir da `main` (e69ccfd). **Sem merge, sem deploy, sem migration em produção.**

## 1. O que já existia e foi reaproveitado

* Commit `35c9a91` da branch `feat/estoque-e1` (01/12): Estoque 2.0 completo, **nunca mergeado**. Os commits seguintes dessa branch são de demonstração (Produtos/CMV) e ficaram de fora.
  * Migrations 167 (razão imutável, locais, saldos, inventários), 168 (desliga o gatilho legado de baixa por venda), 169 (histórico de custo e versões de ficha) e 170 (CMV real), cada uma com rollback.
  * Backend `backend/src/modules/estoque/*`: 22 rotas atrás de `requireModulo(inventory_v2)` e de uma permissão por rota (`estoque.ver/movimentar/inventariar/aprovar/configurar`; valores em R$ também exigem `cmv.ver`).
  * Frontend `frontend/src/estoque.js`: 8 abas e um assistente de 7 etapas.
* PR #274 (migration 166, revoga o acesso direto às tabelas legadas): mergeado e mantido. A 167 aplica as mesmas restrições às tabelas novas (RLS ligada, sem grants para anon/authenticated).
* PRs #96 e #275 (fichas técnicas, rendimento, redesenho do CMV): reaproveitados pela explosão da ficha (168) e pelo custo (169).

**Por que o Estoque aparecia como "em breve":** na `main`, o item do menu é `tipo: "construcao"`, porque o código do Estoque 2.0 nunca foi mergeado. Com esta branch, a tela abre **apenas** quando a empresa tem o módulo `inventory_v2` ligado. As outras empresas continuam vendo "em breve".

## 2. O que foi feito nesta entrega

* Cherry-pick de `35c9a91` sobre a `main` atual. Houve um conflito no `index.html`, resolvido mantendo as folhas de estilo da main e acrescentando `estoque.css`.
* Correção do teste `backend/test/estoque-e1.test.js`. Os 20 subtestes passavam, mas o arquivo levava cerca de 9 minutos e estourava o tempo: as rotas autorizadas seguiam até o Supabase fictício, que no Windows não responde, e cada chamada esperava 4 s. O prazo dessas chamadas passou para 400 ms (a recusa 403 é síncrona, então a verificação continua válida). Os servidores de teste agora fecham as conexões.
* Este relatório.

Nenhuma regra de negócio foi reescrita: o que existia passou em todos os testes.

## 3. O que funciona com o módulo ligado

| Necessidade | Onde |
|---|---|
| Dashboard por unidade (insumos, não inventariados, abaixo do mínimo, indisponível) | aba Visão geral / `GET /estoque/resumo`, `/saldos` |
| Insumos | lidos da tabela `insumos` existente (mesmo cadastro de Produtos/CMV) |
| Entrada com fornecedor, quantidade, unidade, custo e documento | `POST /estoque/movimentacoes` tipo `entrada_fornecedor` (custo médio ponderado; sem custo → `custo_pendente`, nunca zero) |
| Saídas manuais, perdas e vencimentos (com justificativa obrigatória) | tipos `consumo_interno`, `perda`, `vencimento` |
| Transferência entre locais | `POST /estoque/transferencias` |
| Inventário físico inicial, completo ou parcial, com contagem cega, recontagem e aprovação que gera os ajustes | aba Inventário e assistente |
| Ajuste manual auditável e estorno (o razão é imutável) | `estornar` (exige `estoque.aprovar`) |
| Saldo e histórico de movimentações | abas Saldos e Movimentações |
| Alertas de estoque baixo e de falta de dados | situação `abaixo_minimo` / `nao_inventariado` / `indisponivel` |
| CMV real por período (prévia e fechamento) | `GET /estoque/cmv-real`; **não altera a DRE nem o Financeiro** |

Garantias no banco: tudo passa por `fn_estoque_movimentar` (atômica, com trava por unidade e insumo), há chave de idempotência por empresa, saldo negativo é recusado, unidades são convertidas dentro da mesma família (g↔kg, ml↔l), lançamentos em período fechado são recusados e empresa e unidade vêm sempre do contexto autenticado.

## 4. Testes executados (07/12, local)

| Suíte | Resultado |
|---|---|
| Postgres descartável `run167.sh` (cadeia 157→170, aplicada duas vezes, concorrência real com duas sessões, imutabilidade, isolamento entre empresas, rollback devolvendo a Subway intacta) | **114 ok, 0 falha** |
| Backend: estoque e mapeamento de vendas | 23/23 |
| Backend: subconjunto de permissões, módulos, catálogo, CMV e Produtos/CMV 2.x | 517 ok, 0 falha, 3 puladas |
| Backend: regressão completa (`test/*.test.js`) | 6.635 ok, 20 falhas + 1 cancelado, **todas pré-existentes na main** (conversas/visão, checklist-operacional-service, migrations 088/103, distribuições, selecionarPerfil, whatsapp-retry por ambiente, DT-02 de um arquivo do financeiro-v2, logout cenário 43 — este conferido rodando na main) |
| Frontend completo (`frontend/test/*.test.js`) | 2.303 ok, 0 falha, 42 puladas |
| Navegador (Playwright): assistente completo, perfil só de consulta, celular, sem módulo = "em construção" | 4/4 |

## 5. Baixa automática por venda: **não habilitada**

Motivos concretos:

1. Em produção, `vendas` e `vendas_itens` estão **vazias** (consulta só de leitura em 07/12). As vendas chegam pelo iFood, pela SAIPOS e pelo Parser, e nenhuma dessas fontes grava item por item nessas tabelas. Não há de onde baixar.
2. Não existe mapeamento validado de item vendido → produto/ficha. A ferramenta `scripts/estoque/mapeamentoVendas.mjs` só sugere e nunca confirma por nome.
3. O gatilho legado `trg_baixa_estoque_venda` ignora o rendimento e as linhas inativas, não tem limite de profundidade, aceita saldo negativo e não é idempotente. A 168 o desliga e mantém a baixa por venda **recusada** (`BAIXA_POR_VENDA_DESABILITADA`).
4. Cancelamentos e estornos de pedido não chegam como evento de item.

O que falta para automatizar: gravar itens de venda com quantidade e id externo único (para evitar duplicidade), mapear produto→ficha por loja, tratar cancelamento como estorno do lançamento e validar em homologação contra um inventário de fechamento.

## 6. Pendências e riscos

* O gatilho legado está **ligado** em produção (inofensivo hoje porque `vendas` está vazia). A 168 o desliga, e isso depende de autorização.
* A 167 se recusa a rodar se as tabelas legadas tiverem dados. Em 07/12 estavam vazias: conferir de novo no pré-voo.
* Custo médio: confirmar com a operação a regra para entrada sem custo.
* O inventário inicial pode levar dias. Se houver movimento durante a contagem, a aprovação exige confirmação com justificativa.
* Falta teste com usuário logado em produção.

## 7. Passos para produção (cada um depende de autorização)

1. Pré-voo só de leitura: tabelas legadas de estoque vazias.
2. Backup dos schemas de estoque, `insumos` e `fichas_tecnicas`.
3. Aplicar 167 → 168 → 169 → 170 e conferir: grants, RLS, gatilho legado desligado, funções sem EXECUTE público.
4. Merge do PR → deploy. As rotas ficam inertes enquanto o módulo estiver desligado.
5. Ligar `inventory_v2` **só** na empresa piloto e conferir que nenhuma outra empresa vê a tela.

Rollback: desligar o módulo (imediato). Os rollbacks 170→167 só se aplicam a uma base sem dados de estoque.

## 8. Checklist para o inventário físico de 08/12

- [ ] Passos 1–5 acima concluídos e o módulo ligado na unidade
- [ ] Usuários com o papel certo: quem conta (`operations`) e quem aprova (`unit_manager` ou `organization_admin`)
- [ ] Assistente → **Ativar** e cadastrar os locais (seco, refrigerado, congelado…)
- [ ] Conferir insumos: unidade de medida certa e estoque mínimo preenchido
- [ ] Criar o **inventário inicial** (contagem cega) e imprimir a folha ou usar o celular
- [ ] Contar tudo; usar **zero confirmado** para o que não existe (não deixar "não contado")
- [ ] Enviar para revisão → gestor confere as divergências → pedir recontagem do que for duvidoso
- [ ] **Aprovar**: o saldo passa a existir
- [ ] A partir daí: lançar cada recebimento como Entrada (fornecedor, nota, custo) e as perdas e vencimentos com justificativa
- [ ] Fim do dia: conferir Saldos e Movimentações
