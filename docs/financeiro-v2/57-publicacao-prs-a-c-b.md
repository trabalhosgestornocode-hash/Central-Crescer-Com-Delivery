# Financeiro v2 — publicação em três PRs (30/11/2026)

Todos os dados usados nos testes e nas capturas são **sintéticos**. Nenhuma migration, nenhum deploy e nenhuma gravação financeira real fazem parte destes PRs.

## Ordem e dependências

| PR | Branch | Base | Conteúdo | Publicável sozinho? |
|---|---|---|---|---|
| A | `fv2/pr-a-motor-lote` | `main` | Motor de aplicação de propostas em lote (transação em lote, cache de leituras, falha isolada, reserva individual com aviso) | **Sim** — resolve a lentidão da importação de novembro sem esperar o redesenho |
| C | `fv2/pr-c-fontes-analise` | A | Centrais iFood, SWF, SAIPOS e 99Food: análise no servidor, comparação entre períodos, falha isolada por componente, caixa do SWF | Depende de A (usa o mesmo motor) |
| B | `fv2/pr-b-centro-importacao` | C | Centro de Importação compartilhado (várias planilhas, fila, prévia, progresso, retomada pelo servidor, "Aplicação incompleta") | Depende de C |

Publicar na ordem **A → C → B**. Cada PR do topo é aberto contra a branch do anterior.

## Mudanças de contrato (todas aditivas)

- Nova rota de consulta `GET /importacao-resultado` (resultado financeiro da importação calculado no servidor; só leitura).
- Nova rota de consulta `GET /comparacao-fonte` (comparação entre períodos calculada no servidor; só leitura).
- `GET /canal-plataforma` aceita período opcional; sem ele, o comportamento é o anterior.
- `GET /conferencia-swf` devolve o campo novo `caixa` (fundo fixo, dinheiro recebido, sangrias com cobertura; reforços e saldo declarados como "não informado").
- `POST /propostas/aprovar-e-aplicar-prontas` devolve `modo` (`lote` ou `reserva-individual`) e `reserva`; os campos anteriores não mudaram.
- Correção de dado derivado: a quebra por forma do relatório 03 do SWF passou a ler `formaPagamento`.

## Migrations

**Nenhuma.** Não há mudança de schema em A, B ou C.

## Riscos conhecidos

- O Centro de Importação **não aplica sozinho** iFood e 99Food: elas têm decisão humana própria e o Centro para em "pendente de decisão", com atalho para a gaveta existente.
- A prévia consolidada soma só contagens (nunca valores), por escolha.
- Se a conexão cair entre "confirmar" e "gerar propostas", o servidor não recupera essa janela; o usuário repete a etapa (idempotente).
- Preparo de uma importação grande é lento (ver "Desempenho"): não faz parte do motor em lote.
- Falhas conhecidas já existentes na `main` (não introduzidas aqui): 2 testes de `entregadores-proprios` em modo postgres (mensagem do gatilho do banco).

## Segurança financeira do lote (auditoria)

- Cada proposta roda a **mesma lógica** do caminho individual (`aprovarEAplicarNaTransacao`): competência fechada, concessão vigente, permissões, isolamento por empresa e unidade, conflito de granularidade, abertura e histórico.
- Falha de uma proposta desfaz só o que ela gravou; erro que não é de domínio derruba o lote e **nada fica pela metade**.
- Reaplicar uma proposta já aplicada devolve o resultado anterior (`repetido`): a reserva individual **não duplica** venda, lançamento nem recebível, inclusive quando o lote gravou e a resposta se perdeu (teste "resposta ambígua").
- Travas na mesma ordem do caminho individual (competência, dia), evitando impasse; dois lotes simultâneos não duplicam.
- Reimportação é idempotente (benchmark: segunda aplicação com 0 propostas e 12 consultas).

## Desempenho (medido, banco local isolado, 2.000 vendas, latência simulada de 60 ms por consulta)

| Etapa | Tempo |
|---|---|
| Aplicação (5 lotes de 400) | **61,9 s** (≈ 28–37 ms/venda; 0,3 consulta/venda) |
| Preparo (receber, confirmar, gerar propostas) | 534 s — fora do motor em lote, não otimizado neste PR |

Resultado financeiro: 2.000 vendas ativas, R$ 59.000,00, 0 duplicadas. O valor de ~95 s citado antes era projeção e **não** foi medido.

## Reversão

Sem migration, reverter é desfazer o deploy (voltar ao deploy anterior no Render) ou reverter o merge. Dados já aplicados permanecem corretos: o lote grava o mesmo que o caminho individual, com histórico.
