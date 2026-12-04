# Financeiro 3.0 — branch integrada e checklist de publicação (04/12/2026)

Branch `integ/fin3-completo`: junta os sete PRs abertos do Financeiro 3.0 e do MOVA sobre a `main` atual, para provar que
convivem. **Não é um PR** e não substitui os sete: cada PR continua sendo revisado e mesclado por si. Nada foi publicado,
migrado, importado ou conciliado em produção.

## Conteúdo (pontas conferidas em 04/12)
| PR | Branch | Ponta | O que traz |
|---|---|---|---|
| #294 | feat/fin3-tesouraria-caixa-fisico | 9c1de05 | Caixa físico, fechamento por imagem, importação incremental, iFood no fuso da unidade, migração FV2 0038, pacote de produção com base 0037 |
| #295 | feat/fin3-redesign-financeiro | 95fe9f7 | Menu em nove entradas e sistema visual |
| #296 | feat/mova-fechamento-saipos-persistente | 740ff95 | Fechamento SAIPOS por imagens com estado persistente, migração MOVA 0032 |
| #298 | feat/fin3-sangria-despesa-para-pendente | 5dd8c15 | Converter despesa antiga de sangria em sangria pendente |
| #299 | feat/fin3-ifood-datas-e-ajustes | 019f25d | Datas do iFood e decisão de ADJUSTMENT por registro |
| #300 | feat/fin3-unicred-conciliacao-manual | 3c8deef | Conciliação Bancária (Tesouraria): extrato × pagamentos, lote de comprovadas, desfazer |
| #301 | feat/fin3-faturamento-diario | 24dc00d | Faturamento diário, iFood por loja, Fechamento do Mês |

A integrada também tem um commit só de fins de linha (13 arquivos iguais aos da `main`, sem mudança de conteúdo).

## Testes na integrada
| Conjunto | Resultado |
|---|---|
| Frontend (`node --test test/*.test.js`) | 2.227 passam, 0 falham |
| Backend FV2 em memória | 1.019 passam, 1 falha antiga (`isolamento-estatico` 10: `site-publico` na `main`) |
| Backend FV2 em PostgreSQL | 1.018 passam; 3 falhas antigas: `isolamento-estatico` 10 e `entregadores-proprios` 37/38 (também falham na `main`) |
| Pacote/kits (0035, 0036, 0037, atualização de produção, pacote) | 13/13 |
| MOVA | 949 passam; 4 falham igualmente no #296 sozinho (H1, A2-E1, ES-2, SIM-30/11: dependem de dia/horário) |

## Migrações
| Esquema | Em produção (leitura de 04/12) | Nova nesta entrega | Guarda |
|---|---|---|---|
| financeiro_v2 | 37 (até 0037; hash igual ao do Git) | 0038 caixa físico / envelopes / cofre | `atualizar.sql` exige exatamente 37 registradas, confere nome+hash de cada uma e só então aplica a 0038; termina exigindo 38 |
| mova | até 0029 (27 registros) | 0032 fechamento SAIPOS persistente | exige 0015–0029 com hash; recusa se a 0032 já existir; aditiva, reversível (`recuperacao/reverter-0032.sql`) |
| public | 176 (Gestão Crescer) já aplicada | — | — |

Atenção: as migrações MOVA 0030/0031 existem em outra branch (não nesta entrega). Se forem mescladas depois da 0032, o
atualizador delas precisa aceitar a 0032 já presente.

## Checklist de publicação (cada passo exige autorização própria)
1. Revisar e mesclar, nesta ordem: #294 → #295 → #298 → #299 → #300 → #301 → #296. Depois de cada merge, rodar a suíte
   do frontend e a do FV2 em memória.
2. Antes do deploy do #294: backup lógico do schema `financeiro_v2`; aplicar `database/financeiro-v2/producao/atualizar.sql`
   como `postgres` (não superusuário), numa transação; conferir 38 migrações.
3. Antes do deploy do #296: aplicar `database/mova-financeiro/producao/atualizar.sql`; conferir a 0032.
4. Deploy do backend e do frontend (o frontend do Render não publica sozinho: deploy manual).
5. Conferência logada, por unidade: Visão Geral (faturamento diário e por loja), Tesouraria → Conciliação Bancária,
   Fechamento do Mês, Caixa Físico.
6. Só depois, e com autorização específica: importações reais, reaplicação do iFood no fuso da unidade (dias bloqueados
   resolvidos um a um), conversão de sangrias antigas e vínculos de conciliação.

## Reversão
- Código: novo deploy do commit anterior no Render.
- FV2 0038: `backend/scripts/fv2/reversao0038.mjs` (ensaiada nos testes dos kits).
- MOVA 0032: `database/mova-financeiro/recuperacao/reverter-0032.sql`.
