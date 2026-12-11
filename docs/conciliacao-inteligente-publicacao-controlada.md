# Central de Conciliação Bancária Inteligente 2.0 — plano de publicação controlada

Status: **preparado, nada publicado**. Sem merge, deploy ou migration em produção antes da autorização final do dono.
Este documento não contém dados financeiros reais.

## 1. O que muda e o que NÃO muda

- **Sem migration.** A rejeição de sugestões e a confirmação de transferência entre empresas ficam em campos novos da própria proposta da linha do extrato (`sugestoesRejeitadas`, `transferenciaConfirmada`), com histórico/auditoria do núcleo (`fv2_historico`), RLS e isolamento por unidade já existentes.
- Nenhuma tabela, política RLS, permissão ou função de banco é criada ou alterada. Nenhuma leitura entre empresas foi adicionada.
- As novas escritas **não** cancelam obrigação, **não** concilia, **não** baixam, **não** criam lançamento, empréstimo, receita ou despesa.
- O nível **Comprovada** e as regras de segurança da baixa (comprovante/evidência, soma exata, valor ≤ saldo/linha) permanecem intactos.

## 2. Chaves (todas DESLIGADAS por padrão)

| Variável | Efeito |
|---|---|
| `FV2_CONCILIACAO_INTELIGENTE=1` | Liga o recurso (sugestões explicadas, créditos por situação, rejeição, confirmação de transferência). |
| `FV2_CONCILIACAO_INTELIGENTE_USUARIOS=<id1,id2>` | Lista de usuários com acesso. **Obrigatória**: ligada sem lista = ninguém. `*` libera todos os usuários (só após a homologação em produção). |
| `FV2_CONCILIACAO_ESCRITAS=1` | Libera as 3 escritas novas (rejeitar sugestão, desfazer rejeição, confirmar transferência) para os usuários da lista. Desligada = Central SOMENTE LEITURA, bloqueada no servidor (rota direta também é recusada). |
| `FV2_CONCILIACAO_EXPERIMENTAL=1` | Composição aritmética de despesa dividida (hipótese matemática). Só vale com o recurso ligado. Mantida DESLIGADA no lançamento. |

Com o recurso desligado para a pessoa: as 3 escritas novas e a consulta de rejeições recusam com `RECURSO_DESLIGADO`; a lista deixa de trazer `creditos` e o detalhe da linha deixa de trazer `inteligencia` (a tela some com esses blocos). A "Próxima pendência" e a correção de candidatos obsoletos continuam (não gravam nada).

## 3. Sequência de publicação (cada passo com autorização expressa)

1. **Pré-voo (somente leitura)**: conferir `main` + checks do PR; `git diff` sem arquivos de dados; suíte financeiro-v2 igual à da `main` (6 falhas preexistentes conhecidas, listadas no relatório).
2. **Backup**: como não há migration, não há reversão de esquema; mesmo assim, guardar o backup lógico habitual do schema `financeiro_v2` antes do deploy (regra do projeto para qualquer publicação do Financeiro).
3. **Deploy com as chaves desligadas** (comportamento = recurso invisível). Conferir saúde do serviço e que `/conciliacao-bancaria` responde com `recursos.inteligente=false`.
4. **Ligar só para o dono**: `FV2_CONCILIACAO_INTELIGENTE=1` + `FV2_CONCILIACAO_INTELIGENTE_USUARIOS=<id do dono>`. Experimental continua desligado.
5. **1ª homologação em produção SOMENTE LEITURA**: abrir novembro/dezembro das duas unidades, conferir lista, créditos por situação, sugestões e "Próxima pendência". **Não** usar "Não é este", "Confirmar transferência", lote nem baixa nesta etapa.
6. **Escritas de baixo risco (rejeição / confirmação de transferência)** só depois do passo 5 aprovado e com autorização separada; uma linha por vez, conferindo o histórico.
7. **Ampliação** (outros usuários / `*`) só com nova autorização. O experimental exige decisão própria.

## 4. Monitoramento (primeiras 72 h)

- Erros 4xx/5xx em `/api/v1/financeiro-v2/api/conciliacao-bancaria*` e `/acoes/conciliacao-bancaria/*` (esperado: nenhum 5xx).
- Tempo de resposta da lista (referência da réplica: ~80–130 ms para um mês) e do detalhe (referência: mediana ~0,2 s, p95 ~0,3 s).
- Contagem de eventos `ACAO_FINANCEIRA` das 3 ações novas e de linhas com `sugestoesRejeitadas` (deve ser pequena e só do dono).
- Conferência manual: nenhuma obrigação/pagamento mudou por causa de rejeição ou confirmação de transferência.

## 5. Desativação / reversão

- **Imediata**: remover `FV2_CONCILIACAO_INTELIGENTE` (ou `=0`) e reiniciar. Efeito imediato: telas novas somem e as escritas novas são recusadas. Os dados já gravados (rejeições, confirmações) ficam inertes na proposta, com histórico, e voltam a valer se o recurso for religado.
- **Código**: reverter o merge do PR #313 (não há migration a desfazer). Os campos extras na proposta são ignorados pelo código anterior.
- **Experimental**: `FV2_CONCILIACAO_EXPERIMENTAL=0` basta.

## 6. Limitações conhecidas

- Espelho de transferências entre empresas continua sendo reconhecido por cada empresa a partir do que ela mesma enxerga; ver `docs/conciliacao-transferencias-entre-empresas-proposta.md`.
- Recebíveis oficiais das adquirentes/plataformas ainda não são importados; a Central os usará automaticamente quando existirem como recebível em aberto.
- Reimportar um extrato já importado é idempotente; as rejeições acompanham a linha.
