# 61 — Colaboradores, fase 3: gestão salarial contínua e calendário de contas a pagar (Financeiro 3.0, migração 0041)

**Situação:** implementado e homologado em ambiente **isolado** (PostgreSQL local, dados sintéticos). **Desligado** por padrão. Migração 0041 **não aplicada** em produção; depende da 0040 (fases 1–2, PR #336). Nada foi lançado em produção.

## 1. Objetivo

O módulo deixa de ser só conferência de folha e passa a ser a central diária da remuneração:

- quanto cada colaborador está acumulando no mês (provisão viva);
- relatório mensal de eventos para a contabilidade (XLSX, CSV e PDF);
- folha no calendário de Contas a Pagar, no vencimento legal, e conversão da folha **aprovada** em contas reais pelo mecanismo existente.

Fluxo: gerar eventos → enviar à contabilidade → importar a folha oficial (Fortes, fase 2) → comparar previsto × oficial → resolver divergências → aprovar (outra pessoa) → contas a pagar → conciliar pagamentos → DRE.

## 2. Chaves (independentes, todas desligadas)

| Variável | Efeito |
|---|---|
| `FV2_COLABORADORES=1` | módulo (fases 1–2) |
| `FV2_COLABORADORES_PROVISAO=1` | provisão, tabela gerencial, perfil, fechamento, painel e o bloco da folha no calendário |
| `FV2_COLABORADORES_CONTABILIZACAO=1` | converter a folha APROVADA em contas a pagar reais (lançamento definitivo) |
| `FV2_COLABORADORES_PROVISAO_AGENDADOR=1` + `FV2_COLABORADORES_PROVISAO_UNIDADES=org:unidade:identidade[,…]` | rotina horária (competência corrente e anterior), identidade técnica com concessão própria (`ver`, `colaboradores_ver`, `colaboradores_conferir`) |

Ligar a provisão não libera a contabilização (há um teste que prova isso).

## 3. Onde fica

| Camada | Arquivo |
|---|---|
| Regras puras | `dominio/gestaoSalarial.js` (vencimento, feriados, provisão, empresa empregadora, agenda do calendário) |
| Operações | `aplicacao/gestaoSalarial.js` (provisão, eventos, vínculo, tabela, perfil, calendário, contabilização, fechamento, painel) |
| Persistência | `migracoes/0041_colaboradores_gestao_salarial.sql`, `infra/postgres/esquema.js` (4 tipos) |
| HTTP | `fv2-integracao/colaboradoresHttp.js`, `chaveColaboradores.js`, `exportadorEventos.js` (arquivos), `agendadorProvisao.js` (rotina) |
| Calendário | `fv2-integracao/consultas.js` (`/calendario` ganha `folhaDePagamento` por dia) |
| MOVA | `mova-financeiro/aplicacao/portaFinanceira.js` (filtra contas com `restricao: "SALARIAL"`) |
| Telas | `frontend/financeiro-v2/telasColaboradores.js` (Acompanhamento salarial, Perfil, Fechamento mensal, Painel), `telasTesouraria.js` (bloco da folha) |

## 4. Regras

**Vencimento** (regra `VENCIMENTO`, por código, com fonte e vigência; data legal ≠ data operacional):

- padrão só onde a lei fixa: salário = 5º dia útil do mês seguinte, sábado conta (CLT art. 459 §1º; IN MTb 1/1989); férias = 2 dias antes do início (art. 145); rescisão = 10 dias do término (art. 477 §6º);
- feriados nacionais calculados (Páscoa → Sexta-feira da Paixão; 20/11 desde 2024); municipais e estaduais só **cadastrados** (regra `FERIADO`). Carnaval e Corpus Christi não são presumidos;
- FGTS, INSS, IRRF e contribuições **não herdam** o prazo do salário: sem regra própria, a contabilização é recusada com a lista do que falta;
- `antecedenciaOperacionalDiasUteis` define o pagamento operacional (ex.: um dia útil antes).

**Provisão** (por colaborador e competência; recalculada pela rotina e por qualquer evento ou benefício do módulo quando a competência já tem provisão):

- salário pelo mês comercial de 30 dias (admissão de 24/11 = 7 dias; fevereiro inteiro = 30), dia a dia pelo contrato vigente;
- férias e afastamento saem do salário: férias como estimativa à parte (fora do vencimento do salário); afastamento é **pendente**, porque depende do tipo;
- horas do ponto por percentual (ponto-v2) ou pelas faixas da regra; adicional noturno sobre horas reduzidas; tudo exige divisor e regra cadastrados;
- DSR sobre variáveis, DSR perdido por falta, INSS e IRRF do empregado ficam **pendentes**, porque o sistema não presume tabela. O líquido previsto é marcado "parcial";
- quebra de caixa, gratificação e bonificação informadas são proventos confirmados; adiantamento é abatido; VR/VT ficam como benefício (conta própria);
- desconhecido nunca vira zero: o componente fica com `valorCentavos: null` e o motivo.

**Empresa empregadora:** cada fonte registra o CNPJ que informa (relatório de eventos, Fortes, gestão). As importações da fase 2 fazem isso automaticamente. A empresa só fica **confirmada** por documento individual (contrato, CTPS digital, eSocial), e as informações divergentes continuam visíveis. No consolidado por CNPJ, colaborador informado por uma só fonte entra com pendência; fontes divergentes ficam de fora até a confirmação.

**Contabilização** (folha oficial APROVADA → contas reais):

- usa `registrarObrigacao` (mesma validação, idempotência, calendário, DRE): líquido por colaborador no vencimento legal; descontos a recolher e encargos por rubrica, cada um com a sua regra;
- descrição e favorecido **sem o nome da pessoa** ("FOLHA DE PAGAMENTO — COMPETÊNCIA MM/AAAA — líquido", favorecido "Folha de pagamento"). A pessoa fica no módulo;
- conta lançada à mão para a mesma pessoa e valor é detectada: bloqueia até ser **vinculada**, sem criar segunda conta;
- vencimento já passado exige `historicoConciliado` (pagamentos conciliados antes);
- folha retificada depois de contabilizada vira ajuste retroativo (fase 1), nunca alteração silenciosa;
- a provisão vira `CONVERTIDA` (o banco impede voltar). Previsão nunca é conta: não aparece em Contas a Pagar, não entra nos totais do calendário e não aceita baixa.

## 5. Permissões e dados salariais

- Tabela, perfil, painel e calendário: sem `colaboradores_sensivel` mostram horas, contagens e estados; dinheiro por pessoa vira `•••`. Com ela, cada leitura deixa `CONSULTA_SENSIVEL`;
- fechamento e exportação exigem `colaboradores_sensivel`; cada arquivo gerado fica registrado (versão, SHA-256, cofre);
- quem não tem `colaboradores_ver` não recebe o bloco da folha no calendário;
- MOVA: nenhuma operação de Colaboradores na lista permitida, e as contas da folha (marcadas `restricao: "SALARIAL"`) são filtradas na porta do MOVA. Liberar isso exige autorização específica.

## 6. Migração 0041

4 tabelas, todas com escopo organização+unidade, RLS forçado, histórico obrigatório, sem exclusão: `fv2_vinculo_empregaticio`, `fv2_evento_colaborador`, `fv2_provisao_salarial` (única por colaborador+competência; obrigação única), `fv2_exportacao_eventos` (exportação imutável). Tipo de regra `VENCIMENTO`. Reversão para ensaios: `scripts/fv2/reversao0041.mjs` (recusa com dado gravado). Pacote de produção regenerado (`instalar.sql`/`atualizar.sql` incluem a 0041). **Nada aplicado.**

## 7. Testes e homologação

- Domínio (9): Páscoa, 5º dia útil com e sem sábado, feriado local, virada de ano, guias sem regra, férias e rescisão, mês comercial, fevereiro, mudança de salário, férias/faltas/adiantamento, horas por percentual (31 h a 50% = R$ 432,71, o mesmo do caso auditado), empresa divergente e agenda com e sem permissão.
- Aplicação (13, memória e PostgreSQL): rotina idempotente, salário desconhecido, admissão, desligamento, evento atualizando a provisão gravada, vínculos pelas importações, permissões, calendário, contabilização (guias sem regra bloqueiam, idempotente, sem nome em Contas a Pagar), duplicidade com conta manual, obrigação paga, vencimento passado, folha retificada, fechamento/exportação versionada, painel, isolamento por unidade, duas rotinas simultâneas sem duplicar e MOVA sem dado salarial.
- HTTP/arquivos/rotina (7): chaves independentes, CSV/XLSX (determinístico)/PDF, configuração estrita da rotina.
- Frontend (7 novos): tabela, mascaramento, perfil, fechamento, painel, calendário e botão de contabilização.
- Homologação no navegador (servidor isolado, Chromium): acompanhamento, perfil, painel, fechamento com download dos três formatos, aprovação por outra pessoa e "Gerar contas a pagar" pela tela, calendário de 05/12 e de 07/11 (uma conta de outubro paga pelo banco), Contas a Pagar sem nome, DRE de outubro com Salários e encargos, celular a 390 px sem rolagem horizontal, operador sem acesso recebendo 403. Prints em pasta privada (dados sintéticos).

## 8. Pendências e decisões do usuário

- Confirmar por documento individual o empregador de cada colaborador onde as fontes divergem (relatório de eventos × folha do Fortes). Nenhuma substituição automática foi feita.
- Alerta de referência × valor da competência 11/2026 (caso real fora do repositório): segue **em revisão**; a hipótese de conversão não é causa definitiva sem o fornecedor e o DP.
- Cadastrar, com fonte: divisor, percentuais de HE e de adicional noturno, DSR, feriados locais e vencimentos de FGTS/INSS/IRRF/contribuição negocial. Sem isso, a previsão fica parcial e a contabilização das guias é recusada.
- Folha no calendário de quem não tem Colaboradores: as contas reais da folha aparecem em Contas a Pagar com valor, mas sem nome. Se nem o valor puder aparecer, é preciso decidir uma regra de visualização.
- Aplicar 0040+0041, ligar as chaves e conceder a identidade técnica da rotina: só com autorização.
