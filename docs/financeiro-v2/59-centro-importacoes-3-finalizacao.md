# 59 — Centro de Importações 3.0: finalização (05/12/2026)

## O que muda para quem opera

- **Pode sair da tela depois que o servidor confirmar o recebimento.** Cada arquivo mostra onde está:
  - "Só neste navegador": ainda não chegou ao servidor. Se sair, será preciso escolher o arquivo de novo. O navegador pergunta antes de fechar.
  - "Recebido pelo servidor · guardado por 7 dias: pode sair da tela".
- **Na volta**, o Centro mostra o que o servidor recebeu ("siga de onde parou"). O que não chegou a ser enviado aparece como **Cancelado: escolha este arquivo de novo**. Nada é prometido sem estar no servidor.
- **Estados:** Aguardando envio → Enviando → Na fila → Analisando → Recebido / Pronto para aplicar → Aplicando → Aplicado / Aplicado parcialmente. Também podem aparecer: Recebido para conferência, Requer atenção, Falha recuperável (com "Tentar de novo") e Cancelado.
- **Nomes comerciais das lojas** vêm da configuração existente da Central iFood (id oficial → nome). Sem nome configurado, aparece o nome impresso no relatório ou o início do id.
- **Sem "Aplicado" falso:**
  - um relatório que só serve de conferência (SWF 45 e 03) aparece como "Recebido para conferência";
  - as sangrias vão para a tela Sangrias do SWF, onde a pessoa escolhe quais lançar e em qual competência.
- **Um relatório não fica preso por inteiro quando o resto é seguro:**
  - **Sangria sem regra** (adiantamento, transferência, a classificar): é aviso. O arquivo é gravado e a classificação é feita na tela das Sangrias. Subtotal ou total que não confere continua bloqueando.
  - **99Food:** o repasse que não fecha com vendas − taxas − comissões − marketing é pendência do repasse. Gravar não lança nada. Na aplicação (tela da 99Food), a diferença continua exigindo aceite explícito e fica como pendência, sem lançamento compensatório. Linha de venda que não fecha continua bloqueando.
- **Celular:** cada arquivo vira um cartão, com rótulo e valor.

## Armazenamento do arquivo recebido

- **Onde:** bucket PRIVADO já existente da plataforma, `vendas-relatorios` (migração 013, criado para os relatórios originais de vendas), com prefixo próprio `fv2-importacoes/<organização>/<unidade>/<sha256>`.
  - O bucket das notas dos entregadores não serve: ele só aceita PDF e imagem.
  - Não há migração, bucket novo, variável de ambiente nova nem custo novo.
- **Privado:** o bucket é conferido como privado antes do primeiro uso. Se não for, nada é guardado e o Centro avisa que vale só 30 minutos. Nunca há link, e não existe rota que devolva o original ao navegador.
- **Por empresa e unidade:** uma unidade não lê a pasta de outra, mesmo com o mesmo arquivo.
- **Limites:** 5 MiB por arquivo (os mesmos do cofre de 30 minutos). A leitura confere o hash: um arquivo alterado no armazenamento é recusado.
- **Retenção de 7 dias** a partir do envio. Depois disso:
  - o arquivo não é mais lido;
  - ele é apagado na limpeza da própria unidade, que roda no envio seguinte, no máximo uma vez por hora;
  - reenviar o mesmo arquivo cai na mesma importação.
- **Caminho rápido:** a memória do processo continua sendo usada primeiro. A cópia durável só é lida quando a memória já não tem o arquivo (reinício ou mais de 30 minutos).
- **Falha no armazenamento não impede importar:** fica só o cofre de 30 minutos e a resposta diz isso.
- **Desligar:** `FV2_IMPORTACOES_DURAVEL=0`. Para outro bucket privado: `FV2_IMPORTACOES_BUCKET`.

## Correções encontradas na homologação visual

- **Retomada:**
  - o item retomado perdia a contagem de avisos do servidor, e a confirmação era recusada ("confirmar exige aceite explícito");
  - agora a contagem do servidor manda e também vai na retomada local (teste de regressão).
- **Nome de loja:** nome legível do relatório não é mais cortado.
- **Prévia do lote:** cartão de texto ("SWF, iFood, 99Food, Banco") quebra a linha em vez de cortar.
- **Contagens:** depois da retomada, não aparece mais "— novo(s)".

## Provas

- **`cofre-importacoes-duravel.test.js`** (CD-1 a CD-6):
  - sobrevive a reinício;
  - isolamento por unidade;
  - bucket público recusado;
  - retenção e limpeza;
  - limite de tamanho;
  - hash adulterado;
  - ponta a ponta: recebido → reinício → confirmação → reenvio idempotente.
- **`centro-importacoes-concorrencia.test.js`** (CC-1): duas empresas ao mesmo tempo, com a fila de pesados real e a mesma nova tentativa da tela:
  - nunca dois pesados juntos;
  - cada empresa vê só o que é dela;
  - reenvio não duplica.
- **`frontend/test/financeiroV2CentroUnificado.test.js`:**
  - estados;
  - nomes;
  - retomada honesta;
  - falha recuperável;
  - aviso de saída;
  - regressão da retomada;
  - avisos da sangria e da 99Food;
  - sem "Aplicado" falso.
- **`backend/scripts/fv2/navegadorCentro3.mjs`:** demonstração visual com Chrome real, núcleo real e dados sintéticos, em desktop, notebook e celular. Cobre:
  - os 8 arquivos;
  - reconhecimento;
  - fila;
  - prévia;
  - pendências;
  - aplicação segura;
  - resultado;
  - histórico;
  - retomada com reinício do servidor;
  - falha recuperável;
  - reenvio sem duplicar.

  Resultado: 36/36 verificações.
