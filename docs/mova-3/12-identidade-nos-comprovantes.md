# MOVA 3.0 · Frente D — identidade empresarial confirmada aplicada aos comprovantes (PR A)

## O problema
O CNPJ que a Central confirma para uma unidade (PR #321, tabela existente `mova.identidade_fiscal_tomador`) só alimentava a conferência do tomador das notas dos entregadores. Comprovantes, boletos e operações entre empresas identificam a empresa pelo cadastro `pagadores` da unidade; sem o documento ali, um comprovante pago pela própria loja aparecia como "pagador que não é de nenhuma loja cadastrada" e a conversa parava numa pergunta.

## O que muda
- `comIdentidadeConfirmada(unidades, confirmados)` (puro, `dominio/identidadeEmpresarial.js`): devolve uma **cópia imutável** das unidades com o CNPJ confirmado acrescentado à **própria** unidade (`documentos` e `pagadores.documentos`).
- `criarIdentidadeConfirmada` (`aplicacao/identidadeConfirmadaMova.js`): lê o cadastro existente (`identidadesFiscais.tomadorDaUnidade`) com cache de 60 s e **falha fechada** (banco indisponível, migração ausente ou erro ⇒ o cadastro original, só com um registro técnico sem documento).
- O motor usa essa cópia ao identificar a empresa de um documento lido (comprovante/boleto/nota) e nos dois verificadores de "pagador fora do cadastro" (motor e execução). `cfg` original nunca é alterado.
- **Sem nova tabela, sem segunda fonte de identidade, sem migration, sem variável nova.**

## O que NÃO muda (testado)
- **Inerte sem confirmação**: hoje há 0 identidades confirmadas, então o comportamento em produção é idêntico até alguém confirmar (IC-6, IC-7).
- Identificar a empresa **não aprova nada**: duplicidade, política de autonomia, limites, identificador da transação e confirmação humana continuam valendo (IC-8).
- **Papéis**: o documento do EMITENTE/FORNECEDOR de um documento nunca identifica a unidade (IC-5). Nome isolado, marca genérica e sugestão da IA continuam sem identificar (IC-2).
- **Isolamento**: a confirmação de uma unidade nunca vale para outra. O mesmo CNPJ confirmado em duas unidades, ou já cadastrado em outra, deixa ambas ambíguas (IC-3).
- **Matriz × filial**: compara-se o CNPJ inteiro; mesma raiz não basta (IC-4).
- **Revogação**: some do motor em até 60 s, sem reinício (IC-6).

## Rollback
Reverter o PR, ou revogar a confirmação na Central (o motor volta ao cadastro original em até 1 minuto). Nenhum dado é alterado pelo PR.
