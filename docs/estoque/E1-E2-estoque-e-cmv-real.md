# Estoque 2.0 — E1 (base de estoque) e E2 (CMV real)

> Situação: **somente local** (worktree `feat/estoque-e1`). Nada aplicado em produção, sem merge, sem deploy.
> Módulo `inventory_v2` nasce desligado para todas as empresas. Piloto previsto: Caramelle.

## 1. O que entra

| Peça | Arquivo | Resumo |
|---|---|---|
| Migration E1 | `database/migrations/167_estoque_e1.sql` (+ `167_rollback.sql`) | razão refatorado, locais, saldos por local, inventários, configuração, fornecedor ↔ contraparte FV2, travas de segurança |
| Gatilho legado | `168_estoque_gatilho_vendas.sql` (+ rollback) | desliga `trg_baixa_estoque_venda`; explosão correta da ficha (rendimento, só linhas ativas, profundidade 12); simulação; baixa por venda **recusada** (`BAIXA_POR_VENDA_DESABILITADA`) |
| Histórico/versões (2.2) | `169_custo_historico_versoes.sql` (+ rollback) | `insumo_custo_historico` (gatilho AFTER + carga inicial), `fn_custo_insumo_em`, `ficha_versoes` imutável com assinatura |
| E2 | `170_estoque_fechamento_cmv_real.sql` (+ rollback) | prévia e fechamento imutável do CMV real por período |
| Backend | `backend/src/modules/estoque/*` | 22 rotas atrás de `requireModulo(inventory_v2)` + permissão por rota |
| Frontend | `frontend/src/estoque.js`, `estoque.css` | 8 abas + assistente de 7 etapas; abre só com `inventory_v2` |
| Testes | `testes-seguros/catalogo-pg/60_estoque_e1.test.sql` + `run167.sh`; `backend/test/estoque-e1.test.js`; `frontend/test/estoque.test.js`; `frontend/test/estoque.browser.test.js` | PG descartável, sem banco, navegador |

## 2. Regras do razão (`movimentacoes_estoque`)

* **Imutável**: UPDATE/DELETE/TRUNCATE bloqueados por gatilho. Correção = **estorno** (novo lançamento ligado por `estorno_de`, no máximo um por lançamento, justificativa obrigatória). Transferência se desfaz com transferência inversa.
* **Atômico e concorrente**: tudo passa por `fn_estoque_movimentar` (SECURITY DEFINER, `search_path` fixo), com trava consultiva por unidade+insumo; saldo da unidade, saldo do local e razão mudam na mesma transação.
* **Idempotente**: `chave_idempotencia` única por empresa; reenvio igual devolve o mesmo lançamento, reenvio diferente com a mesma chave → `IDEMPOTENCIA_CONFLITO`.
* **Sem negativo**: saída que deixaria saldo < 0 é recusada (`ESTOQUE_NEGATIVO`), salvo configuração explícita (`permite_negativo`, padrão falso).
* **Unidades**: quantidade informada em qualquer unidade da mesma família (g↔kg, ml↔l); grava a informada e a convertida para a unidade do insumo. Famílias diferentes são recusadas.
* **Custo médio ponderado**: entrada com custo recalcula o médio; entrada sem custo marca `custo_pendente`; saídas valorizadas pelo médio vigente; estorno recompõe. Custo desconhecido **nunca vira zero**.
* **Justificativa obrigatória**: perda, vencimento, ajuste manual, consumo interno e estorno.
* **Período fechado**: lançamento datado dentro de período de CMV fechado é recusado.
* **Saldo indisponível** até o inventário inicial aprovado (a API e a tela mostram "Indisponível", nunca zero).

## 3. Inventário assistido

* Tipos: **inicial** (único por unidade), **completo**, **parcial** (por categoria, local, tipo ou lista de insumos). Um inventário aberto por unidade.
* Contagem **cega** por padrão: quem conta não vê o saldo do sistema; quem aprova vê na revisão.
* Situações: `nao_contado` ≠ `zero_confirmado` (botão próprio). Item não contado **fica fora** do ajuste (no inicial, segue "não inventariado").
* Rascunho e retomada (o inventário fica aberto), histórico de contagens por item (`contagens`), recontagem pedida pela gestão, controle de versão (`VERSAO_DESATUALIZADA`).
* Aprovação transacional: gera os lançamentos de ajuste; se houve movimento no insumo durante a contagem, exige confirmação explícita com justificativa (`INVENTARIO_SALDO_MUDOU`).
* Impressão da folha de contagem e uso no celular (campos ≥ 44 px, avanço automático para o próximo item).

## 4. CMV real (E2)

`CMV real = estoque inicial + compras + outras entradas − estoque final` (valores pelo custo médio do razão).
A prévia mostra também perdas, ajustes e a **diferença de conferência** contra o consumo registrado, e marca o período como **incompleto** com os motivos (ex.: baixa por vendas desligada, custo pendente, insumo sem inventário). O fechamento só vale para período já terminado, não se sobrepõe a outro, é idempotente e imutável. **Não toca a DRE nem o Financeiro 2.0.**

## 5. Segurança

* Todas as tabelas novas e alteradas: RLS ligada, **nenhum** privilégio para `anon`/`authenticated`; acesso só pelo backend (service role) e pelas funções.
* Achado no legado (corrigido na 167): `anon` e `authenticated` tinham **todos** os privilégios (inclusive TRUNCATE e TRIGGER) em estoque, movimentações, lotes, pedidos de compra, notas, divergências, fornecedores, vendas e vendas_itens. A 167 revoga TRUNCATE/TRIGGER/REFERENCES nas tabelas vizinhas e tudo de `anon`.
* Backend: empresa e unidade **sempre** do contexto autenticado; filtros por empresa **e** unidade em toda leitura; erros do banco traduzidos sem vazar detalhe técnico.
* Permissões: `estoque.ver`, `estoque.movimentar`, `estoque.inventariar`, `estoque.aprovar`, `estoque.configurar`; valores em R$ exigem também `cmv.ver`.

| Papel | ver | movimentar | inventariar | aprovar | configurar |
|---|---|---|---|---|---|
| organization_admin, unit_manager | ✓ | ✓ | ✓ | ✓ | ✓ |
| operations | ✓ | ✓ | ✓ | — | — |
| finance, viewer | ✓ | — | — | — | — |
| kitchen, kitchen_editor, display_operator | — | — | — | — | — |

## 6. Gatilho legado `trg_baixa_estoque_venda`

Problemas mapeados: não divide pelo rendimento, ignora linhas inativas, sem limite de profundidade, aceita negativo, não registra custo, não é idempotente, não é SECURITY DEFINER. Em produção ele **segue ligado** (as tabelas legadas estão vazias, então hoje não faz nada). A 168 o desliga e põe no lugar funções corretas mas **bloqueadas**; o rollback religa. Desligar em produção depende de autorização específica.

## 7. Riscos e pendências

1. **Sem baixa por vendas**, o CMV real depende de inventário de fechamento (EI/EF); o consumo teórico só virá quando a baixa for autorizada e o mapeamento venda→ficha estiver validado (estudo Subway).
2. Custo médio: validar com a Caramelle a regra para entrada sem custo e para custo informado em unidade diferente.
3. Inventário inicial longo: a contagem pode durar dias; movimentos no meio exigem confirmação na aprovação.
4. `vw_estoque_critico` é recriada (`security_invoker`); não tinha grants.
5. As migrations exigem as tabelas legadas **vazias** (conferido em produção na auditoria); se houver dados, a 167 se recusa.
6. Ambiente de teste do Financeiro v2 (porta 54329) hoje contém papéis de Supabase de outra frente, e a guarda dos testes recusa esse banco; não é efeito desta entrega (ver relatório).

## 8. Plano de implantação na Caramelle (cada passo depende de autorização)

1. Backup (schemas legados de estoque, `fornecedores`, `insumos`, `fichas_tecnicas`) e pré-voo só leitura: tabelas legadas vazias, nenhum gatilho customizado novo.
2. Aplicar 167 → 168 → 169 → 170 em produção; pós-verificação (grants, RLS, gatilho legado desligado, funções sem EXECUTE público, histórico de custo carregado sem alterar custos).
3. PR + merge + deploy do backend/frontend (rotas inertes: módulo desligado em todas as empresas).
4. Ligar `inventory_v2` **só** na Caramelle; conferir que nenhuma outra empresa vê a tela.
5. Assistente: ativar locais → conferir insumos → inventário inicial cego → revisão → aprovação com a gestora.
6. Duas semanas de operação com entradas/perdas/transferências; conciliação diária (`/conciliacao`).
7. Primeiro fechamento de CMV real (inventário de fechamento + prévia + fechamento).
8. Reavaliar: baixa por vendas (Subway como referência de mapeamento), expansão em lotes.

Rollback: desligar o módulo (imediato). Estruturas: rollbacks 170→167 só em base sem dados de estoque; com dados, manter as tabelas e apenas desligar o módulo.
