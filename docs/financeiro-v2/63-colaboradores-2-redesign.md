# 63 — Colaboradores 2.0: redesign de interface (09/12)

Só interface. Nenhuma fórmula trabalhista, regra, migração, rota de backend ou permissão foi alterada.
Todos os dados de exemplo e capturas são **fictícios** (cenário `backend/scripts/fv2/cenarioColaboradores.mjs`).

## 1. Diagnóstico da tela anterior

| Problema | Efeito |
|---|---|
| 10 seções em duas fileiras de botões, sem hierarquia | Sem ponto de partida; Visão Geral, Painel e Acompanhamento disputavam o mesmo papel |
| Texto explicativo repetido no topo de cada seção | Ruído; a informação útil começava abaixo da dobra |
| Tabela de acompanhamento com 18 colunas, cortada | Rolagem horizontal obrigatória já em 1920 px |
| Formulários longos empilhados no fim das páginas | Leitura e ação misturadas; "Id do colaborador" digitado à mão |
| Perfil = pilha de ~12 tabelas com cabeçalhos desalinhados | Nada respondia "quanto essa pessoa recebe e por quê" |
| Ponto em horário UTC e sem pessoa escolhida mostrava "Colaborador não encontrado" **escondendo a navegação** | O usuário ficava preso na tela |
| Ranking de horas extras mostrava "R$ 0,00" para quem não tem salário | Desconhecido apresentado como zero |
| Calendário mínimo (contagem de marcações) | Não mostrava as quatro batidas nem o turno que passa da meia-noite |

## 2. Arquitetura de navegação

Cinco áreas (abas sublinhadas) e, dentro delas, visões (controle segmentado):

| Área | Visões | Consulta principal | Complementares (em paralelo) |
|---|---|---|---|
| Visão geral | — | painel | resumo, gestão, integrações |
| Equipe | lista (tabela/cartões) → perfil | colaboradores | gestão |
| Ponto e jornada | Calendário individual · Horas da equipe · AvanteOne × apuração | ponto · gestão · adicionais | perfil+jornada · adicionais+fechamento · integrações+gestão |
| Folha e benefícios | Acompanhamento salarial · Fechamento do mês · Folha oficial · Benefícios | gestão · fechamento · folha · benefícios | resumo · gestão+painel+folha+adicionais |
| Integrações | — | integrações | — |

- Endereço compartilhável: `#/colaboradores?secao=<visão>&colaborador=<id>`. Os nomes antigos (`gestao`, `painel`, `cadastro`, `ponto`, `adicionais`, `visao-geral`) continuam abrindo a visão equivalente.
- Perfil ou calendário sem pessoa escolhida mostra a lista para escolher (nunca erro). Falha de consulta mantém áreas e visões na tela.
- Todos os formulários foram para uma **gaveta lateral** aberta por um botão no topo da visão; sem permissão não há botão nem gaveta. A pessoa é escolhida numa lista.
- Troca de unidade zera a lista de pessoas usada nos seletores (antes podia sobrar a da unidade anterior).

## 3. Peças novas

- **Régua da jornada** (assinatura do módulo): o dia de 04h às 04h, faixa noturna 22h–05h sombreada, trabalho em blocos, marcação sem par como ponto de alerta. O turno que atravessa a meia-noite fica inteiro no dia da entrada (nova jornada só após descanso de mais de 4 h depois de uma saída, ou 16 h desde a entrada — mesma regra da apuração).
- **Quatro marcações**: Entrada · Saída para intervalo · Retorno · Saída; a que falta aparece como "não registrada".
- **Calendário inteligente**: completa, folga, férias, afastamento, feriado, incompleta, divergência, sem registro, falta (só com evento do DP), a acontecer. "Sem registro" nunca vira falta. Clique abre o painel do dia com escala prevista, marcações originais e ajustadas, fonte, apuração (50% e 100% separados, atraso separado) e o formulário de ajuste.
- **Fechamento guiado** em 8 etapas com progresso real (concluída / atenção / bloqueia / pendente). A competência só aparece como pronta sem nenhuma etapa bloqueando; a exportação para a contabilidade (inalterada) abre na gaveta.
- **Perfil** com cabeçalho (função, empresa empregadora, unidade, regime, admissão), navegação anterior/próximo, sete abas, faixa Previsto · Acumulado · Oficial · Aprovado · Pago · Pendente e a composição do salário como equação (base + extras + noturno + DSR + gratificações + demais − descontos), termo a termo com confirmado / estimado / pendente.
- **AvanteOne × apuração**: três fontes explicadas lado a lado; o relatório mensal do fornecedor (month-register) é consultado sob demanda por pessoa e mostra os brutos separados, com líquido e saldo marcados como **indicador**.

## 4. Preservação

Mantidos sem mudança de regra: herança de permissões, mascaramento sensível, isolamento por unidade, AvanteOne somente leitura, histórico, month-register, apuração independente, turnos noturnos, regras com fonte, provisões, importadores (prévias), conferência e aprovação da folha, contabilização (botões só com as mesmas permissões), exportações e auditoria. Nenhuma credencial ou endereço técnico de ambiente aparece na tela.

Correções de apresentação: sem salário cadastrado, adicionais/bruto/líquido previstos aparecem como **pendente** (antes, R$ 0,00); hora extra sem percentual cadastrado mostra "sem regra" (antes, "?").

## 5. Verificação

- `frontend/test/financeiroV2Colaboradores.test.js`: 26 testes (estrutura, escape, mascaramento, pendente ≠ zero, gavetas por permissão, calendário, month-register, fechamento).
- Suíte completa do frontend: sem falhas.
- Capturas reais (Chromium, plataforma simulada, cenário fictício) em 1920×1080, 1440×900, 1366×768, 820×1180 e 390×844: `node backend/scripts/fv2/capturarColaboradores.mjs frontend <saída> <plano.json> <largura> <altura> <prefixo>`.
