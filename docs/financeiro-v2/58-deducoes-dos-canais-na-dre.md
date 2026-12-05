# 58 — Deduções dos canais de venda e meios de pagamento na DRE gerencial (05/12/2026)

## Regra

```
Receita bruta − Deduções dos canais e meios de pagamento = Receita líquida gerencial
Receita líquida gerencial − CMV = Lucro bruto gerencial
Lucro bruto gerencial − Despesas operacionais ± Financeiro ± Demais efeitos = Resultado (inalterado)
```

A **Receita líquida gerencial** é o faturamento efetivamente disponível depois dos custos das plataformas de venda, antes do CMV e das despesas da operação.

Ela **não** é a receita líquida da DRE contábil tradicional, nem lucro, nem depósito bancário.

## O que entra nas deduções

1. **Deduções comerciais.** São os lançamentos de natureza `DEDUCAO`, como antes: descontos e promoções custeados pela loja, cancelamentos e estornos, devoluções e tributos sobre vendas.
2. **Custos dos canais de venda.** São despesas com classificação `DESPESAS_COMERCIAIS`, `DESPESAS_RECEBIMENTO_PROCESSAMENTO`, `DESPESAS_PLATAFORMAS` ou `MARKETING` que estejam **ligadas a um canal de venda**:
   - pelo `canal` do lançamento;
   - ou pelo recebível do canal (doc 39: vínculo documental, nunca rateio).

   Exemplos: comissões, taxas de transação e de processamento, mensalidades, anúncios e demais serviços das plataformas.
3. **Taxas de processamento de pagamento sem canal comprovado** (maquininhas). Entram num grupo próprio, "Maquininhas e meios de pagamento", e nunca são empurradas para o Balcão.

## O que NÃO entra (fica onde estava)

- **Entrega Sob Demanda (iFood).** Continua nas despesas operacionais, como já decidido.
- **Entregadores próprios** e **entregas terceirizadas.**
- **Publicidade da loja sem canal** (ex.: panfletos). Continua sendo despesa operacional.
- **Royalties, Fundo de publicidade AFSB e qualquer categoria criada sob "Despesas de franquia"**, mesmo que o lançamento tenha canal. O grupo de franquia do plano usa a classificação `DESPESAS_COMERCIAIS`, então a exclusão é feita pela categoria e pela ascendência no plano de contas (teste DC-10).
- **Antecipação de recebíveis (juros).** Fica no resultado financeiro: `TAXAS_ANTECIPACAO` é despesa financeira, nunca taxa de processamento.
- **Ressarcimentos.** Ficam em demais efeitos.
- **Repasses, transferências, antecipações e saldos transportados.** Nunca foram resultado e continuam fora.

## Garantias

- **Só apresentação.** Categoria, classificação, natureza e valor de cada lançamento não mudam. A comissão continua sendo uma despesa no plano de contas e apenas aparece na linha de deduções.
- **Cada lançamento entra UMA vez em toda a DRE.** Os testes DC-2 e auditoria-cenario-integrado conferem isso.
- **O resultado gerencial é idêntico** antes e depois (DC-1 e os testes atualizados).
- **A impressão da apuração não muda**, porque depende só das entradas e da metodologia, que segue em `v1`. Por isso uma competência homologada continua reproduzindo o seu retrato. Esse retrato mantém a estrutura anterior e a tela avisa.
- **Na evolução mensal**, um mês na estrutura anterior não é comparado linha a linha com a estrutura atual nas linhas reorganizadas (deduções, receita líquida, lucro bruto e despesas). O resultado continua comparável.
- **A regra é global**, por classificação e vínculo de canal, sem regra por empresa.
- **Nenhuma escrita.** Nenhum lançamento, pagamento, recebível, repasse ou conciliação é criado ou alterado.

## Exportação e fechamento

- O CSV da DRE usa as linhas da apuração: a linha de deduções traz os componentes por canal e meio de pagamento (iFood, 99Food, Anota AI, "Maquininhas e meios de pagamento"), e os componentes somam a linha (DC-10).
- O fechamento mensal e a homologação usam a mesma apuração. A impressão não muda, então um mês já homologado continua reproduzindo o seu retrato, na estrutura anterior e com aviso na tela.

## Onde aparece

- **DRE:**
  - resumo executivo: Receita bruta, Deduções dos canais e Receita líquida gerencial, com % do bruto;
  - cartão "Deduções dos canais" por canal, com o iFood aberto por loja sob demanda (`/deducoes-ifood-por-loja`, consulta pesada);
  - linha de deduções expansível: canal → categoria → lançamento original.
- **Visão Geral:** cartão Receita Líquida Gerencial com as deduções por canal; contribuição por canal usando as deduções gerenciais do canal.
- **Cada R$ 100, evolução, comparativo e exportações** usam as mesmas linhas da apuração.

## iFood por loja

Os lançamentos do iFood são consolidados por unidade. A separação por loja vem do mesmo relatório oficial, lido por loja e só para os dias aplicados (`lojasDaConciliacaoIfood`).

A diferença entre a soma das lojas e o iFood da DRE aparece explícita e não é distribuída. Ela vem, por exemplo, de lançamento sem loja ou de valor classificado fora das deduções.

## Validação

Validada com uma reconstituição sintética que usa os totais de referência informados pelo dono para a Subway Saci de novembro. A divisão por canal é ilustrativa e os valores não estão no código.

| Linha | Antes | Depois |
|---|---:|---:|
| Deduções | 23.266,05 | 80.358,73 (17,46%) |
| Receita líquida gerencial | 436.933,54 | 379.840,86 (82,54%) |
| Lucro bruto gerencial | 330.732,75 | 273.640,07 |
| Despesas operacionais | 151.688,13 | 94.595,45 |
| Resultado | 175.975,45 | 175.975,45 |
