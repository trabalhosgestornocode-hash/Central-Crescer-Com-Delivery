# Financeiro 3.0 — homologação isolada, decisões e pendências (02/12/2026)

> Repositório público: este documento **não** tem valores, contagens, nomes de arquivos, lojas ou pessoas reais. O relatório
> completo fica fora do repositório. **Nada aqui foi ligado, migrado ou gravado em produção.**

## Decisões do dono (02/12/2026)
- **Sangria não é despesa automática.** Ao importar o relatório do PDV (SAIPOS ou SWF), cada retirada vira uma *sangria com
  destino pendente*. O destino é classificado depois: cofre, envelope, pagamento de conta existente, despesa realizada,
  retirada patrimonial, outra movimentação ou pendente. Lançar como despesa continua possível, só por ação explícita.
- **Envelope usado em pagamentos** fica amarelo, com o detalhe. Envelope todo usado não conta como pendente de depósito.
- **Fundo fixo** por empresa e frente de caixa, com vigência e histórico. Valores de cada empresa são configuração, não código.

## O que este PR entrega
- **Caixa Físico** completo na interface: fundo fixo com vigência, comprovante de depósito (anexar, ver e confirmar o depósito em
  trânsito), estorno auditado, sangrias (classificar, anexar, cancelar), dia completo da frente de caixa (as sangrias já
  descontadas pelo PDV não são descontadas de novo), envelope por dia.
- **Possível duplicidade** sinalizada quando a mesma frente/dia tem a sangria do fechamento e linhas do relatório do PDV.
- **Retirada que some** do relatório mais novo do mesmo período: a sangria nunca é cancelada sozinha; ganha alerta.
- **Tesouraria central** no menu (Caixa e Bancos, Caixa Físico, Fluxo de Caixa) e **Situação do dinheiro** na Visão Geral:
  Confirmado · Previsto · Declarado · Pendente, em colunas que nunca se somam.
- **Rotina do fechamento SAIPOS por imagens (MOVA)**, só para o grupo marcado com a rotina, **desligada**: nada a monta em
  produção. Sem comando para a equipe; imagens agrupadas por frente e data; repetidas ignoradas; leitura só transcreve (o que
  não está legível fica vazio); registro preliminar (fechamento, envelope à conferir, sangria pendente); uma mensagem
  consolidada por versão, sem valores quando os membros do grupo não estão comprovados. O grupo de Contas a Pagar não muda.
- **Harness de homologação incremental** (`backend/scripts/fv2/homologarIncremental.mjs`): compara o comportamento atual e o
  incremental com relatórios reais num manifesto privado, em memória ou em PostgreSQL isolado.

## Homologação isolada (relatórios reais, ambiente isolado — não é produção)
| Fonte | Resultado | Recomendação |
|---|---|---|
| SAIPOS formas de pagamento | O incremental atualiza um novo download corrigido do mesmo período (o atual mantém o antigo e acusa conflito). | Candidata a ligar primeiro, depois de conferir as vendas regeneradas. |
| iFood | Comportamento idêntico; os arquivos reais nunca trouxeram registro "modificado". Item novo sem regra bloqueia a aplicação até ser classificado. | Pode ligar; ganho nulo hoje. |
| SAIPOS vendas | Ficha de balcão sem identificador: agora a versão é por **dia completo comprovado** (a ficha que saiu é substituída, com histórico; dia com baixa, conciliação ou proposta viva fica bloqueado; dia aberto não substitui; nenhum pareamento por valor e data). Rehomologado com o relatório real: a duplicidade anterior desapareceu. | Candidata depois das formas. |
| Sangrias (SAIPOS/SWF) | Relatório mais novo substitui o período (já era assim); agora com alerta de retirada ausente. | Não precisa. |
| SWF 03 e 76 | O 76 acumulado agora é **provado** pelo total do 45 do mesmo período e entra só como **complemento** do período novo; mesmo período e valor = nada; valor menor, período não comprovado ou arquivo antigo vão para revisão (nunca substituem). Com relatório real: o período inicial foi provado e aplicado; a reimportação não muda nada. (O "balcão recusado" da rodada anterior vinha de um período declarado errado no manifesto de teste.) | Falta um acumulado real para provar o caminho do complemento. |
| 99Food | Homologado com relatórios oficiais reais de duas empresas: acumulado não duplica; reimportação não muda nada; dia alterado exige decisão (adotar/manter) ou é aplicado pelo incremental; arquivo antigo não muda nada; loja diferente é bloqueada. | Pode ligar depois das formas. |
| North | Sem arquivos (só a configuração da unidade). Resultado da Saci não vale para a North. | Sem homologação. |

Em todas as sequências: nenhuma violação de conservação (DRE, contas a receber/pagar e caixa).

## Auditorias só de leitura em produção (detalhe fora do repositório)
- **Dinheiro físico:** sem vigências de fundo fixo; uma empresa com fundo fixo antigo diferente da decisão de 02/12; uma sem
  fundo fixo; uma empresa com o caixa da loja só com saídas (vendas em dinheiro nunca entraram). Conclusão: o histórico **não**
  vira envelopes; o caixa físico começa numa data de corte com contagem real.
- **DRE:** vendas em dinheiro estão na receita; itens patrimoniais estão fora da DRE; nenhuma despesa dupla vinda de contas.
  Há lançamentos que parecem repetidos e meses incompletos — listados no relatório privado para revisão.
- **Redação:** "fora da DRE" vale só para o dinheiro mudando de lugar (frente de caixa → envelope → cofre → banco, reforço,
  fundo fixo); a venda em dinheiro entra no faturamento normalmente. A tela já diz isso.

## Bloqueado por falta de material
- **Leitor de imagens e comparação de 7 dias (prints × relatórios oficiais):** nenhuma imagem real recebida. Necessário: pelo
  menos 7 dias de prints da tela de fechamento da SAIPOS do Açaí (todas as páginas de cada sessão) e os relatórios oficiais
  dos mesmos dias.
- 99Food oficial e arquivos da North.

## Não feito neste PR
- Redesenho completo da DRE no estilo do Dashboard Operacional (só auditoria e redação).
- Ativação de qualquer fonte incremental, da rotina do MOVA ou da migração 0038 — exigem autorização expressa.
