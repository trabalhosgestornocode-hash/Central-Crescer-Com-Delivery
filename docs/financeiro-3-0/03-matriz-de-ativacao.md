# Financeiro 3.0 — matriz final de ativação das importações incrementais (03/12/2026)

> Sem valores reais. Homologação com relatórios reais **em ambiente isolado** (memória e PostgreSQL): não é produção.
> Nada foi ativado. APIs iFood Order/Events e Financial fora deste escopo.

Legenda: **Ligar** = recomendado ligar quando autorizado · **Pode** = sem ganho hoje, sem risco encontrado · **Não** = manter desligado.

| Empresa × fonte | Cenários homologados | Limitações | Retroativo / reimportação / acumulado / antigo | Baixas e conciliações | Impacto na DRE | Recomendação |
|---|---|---|---|---|---|---|
| Açaí × SAIPOS formas de pagamento | inicial, reimportação, acumulado, novo download corrigido, antigo | períodos sobrepostos ficam os dois ativos (chave forma×dia não duplica) | corrigido = substituído com histórico (o atual mantém o antigo e acusa conflito) | dia com baixa/conciliação bloqueado | só os dias alterados | **Ligar primeiro**, depois de conferir as vendas regeneradas |
| Açaí × SAIPOS vendas | dia completo comprovado, ficha que saiu, dia bloqueado | ficha de balcão sem identificador | versão por dia completo; dia com baixa/proposta viva bloqueado | preservadas (bloqueio) | só dias comprovados | **Pode**, com o procedimento do dia bloqueado |
| Açaí × SAIPOS sangrias | relatório novo do período, retirada que sumiu | — | substitui o período (já era assim) + alerta de ausência | sangria classificada nunca muda sozinha | nenhum (sangria não é despesa) | **Não precisa** (comportamento já seguro); depende da 0038 |
| Açaí × iFood conciliação | inicial, reimportação, acumulado, desatualizado, outra loja | item sem regra bloqueia a aplicação até classificar | nenhum "modificado" nos arquivos reais | preservadas | igual ao atual | **Pode** (ganho nulo hoje); item ADJUSTMENT pendente de decisão |
| Açaí × 99Food oficial | acumulado, reimportação, dia alterado, antigo | — | dia alterado exige decisão (adotar/manter) | preservadas | só com decisão | **Pode** |
| Subway Saci × iFood conciliação | inicial, acumulado, desatualizado | — | nenhum modificado | preservadas | igual | **Pode** |
| Subway Saci × SWF 45 | identidade por dia, acumulado, unidade sem SWF | — | acumulado só acrescenta dias | preservadas | só dias novos | **Pode** |
| Subway Saci × SWF 03 / 76 | por período, acumulado provado pelo 45 | 76 acumulado entra só como complemento comprovado | mesmo período e valor = nada; menor ou não comprovado = recusa | preservadas | só complemento | **Pode** |
| Subway Saci × SWF sangrias | reimportação | — | não duplica | — | nenhum | **Não precisa**; depende da 0038 |
| Subway Saci × 99Food oficial | acumulado, reimportação | — | igual ao Açaí | preservadas | só com decisão | **Pode** |
| North × todas | nenhum arquivo | sem homologação | — | — | — | **Não** (resultado da Saci não vale para a North); não bloqueia a publicação |

Em todas as sequências: nenhuma violação de conservação (DRE, contas a receber/pagar e caixa). Detalhe por passo e tempos no
relatório privado.

## Ordem sugerida (cada passo com autorização própria)
1. Publicar #294/#295 com tudo desligado (doc 02).
2. SAIPOS formas de pagamento (Açaí).
3. iFood e 99Food (Açaí e Subway), após decidir o ADJUSTMENT.
4. SWF 45/03/76 (Subway).
5. SAIPOS vendas (Açaí), com o procedimento do dia bloqueado.
North: só depois de homologar com arquivos da própria North.
