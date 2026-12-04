# Financeiro 3.0 — nova Visão Geral, nova DRE e painel de integridade (03/12/2026)

> Telas conferidas no ambiente demonstrativo (dados sintéticos) a 1440, 820 e 390 px. Nenhuma fórmula homologada mudou:
> resumo, integridade e evolução ficam **fora da impressão** da apuração (versões homologadas não são afetadas).

## Visão Geral em três dimensões
1. **Desempenho econômico** — resumo executivo calculado no servidor (faturamento bruto, deduções, receita líquida, CMV, lucro
   bruto, despesas operacionais, resultado operacional, resultado líquido e margens), faturamento por canal, evolução de 6 meses
   (gráfico com geometria calculada no servidor) e comparativo com o mês anterior.
2. **Situação financeira** — Situação do dinheiro (Confirmado · Previsto · Declarado · Pendente, nunca somados), contas a pagar e a
   receber, bancos, caixa físico, envelopes, cofre, depósitos e sangrias pendentes.
3. **Integridade dos dados** — cobertura das importações por canal e Central de atenção (só itens a revisar, cada um com a origem).
Dado ausente nunca aparece como zero confirmado: o KPI diz "desconhecido"; mês sem registros não tem barra no gráfico.

## DRE
- Selo do estado: **provisória** (competência aberta), **em revisão** (fechamento preliminar ou versão homologada que não se
  reproduz) ou **homologada**.
- Abas: Demonstrativo (grupos expansíveis até o lançamento, CSV), Comparativo mensal (valor, análise vertical e horizontal por
  linha, margens), Evolução e Integridade.

## Painel de integridade
Por item, uma de cinco situações: **presente**, **não se aplica** (ausência esperada — ex.: royalties numa empresa sem franquia),
**ausência conferida** (mês homologado), **ainda indisponível** (mês em curso ou sem receita) e **revisar**. Itens: cobertura por
canal, CMV, despesas operacionais, pessoal, royalties e fundo de publicidade (só onde o plano de contas os tem; semanas com
receita e sem lançamento), tributos, taxas de plataforma, lançamentos inconsistentes (negativo sem reversão tipada, valor maior
que o faturamento), classificação pendente, conciliações e competências fora do mês. Cada item leva à central de origem (na
unidade com SWF, a origem da loja física é a central SWF).

## Centrais
SAIPOS, SWF, iFood e 99Food com abas internas (rolam no celular); Tesouraria, Caixa Físico e Contas a Pagar no mesmo sistema visual
da plataforma (cartões com borda superior, chips, faixas de estado). Rotas, permissões e ligações preservadas; a ligação para a
rota inexistente `#/importacoes` foi corrigida.

## Comparação com o Dashboard Operacional real
**Não feita nesta rodada**: o navegador não estava conectado para abrir a plataforma real. A unificação foi feita contra os
componentes da própria plataforma (`frontend/src/styles.css`). Para a comparação lado a lado: abrir o Dashboard Operacional e o
Financeiro na mesma unidade e resolução; as capturas com dados reais ficam fora do repositório.

## Observação documentada (sem mudança)
Na apuração homologada, a participação de uma linha com uma única parte arredonda para cima (uma linha zerada pode mostrar
"0,01%"). Mudar alteraria a impressão das versões homologadas; fica registrado para revisão formal.
