# 60 — Colaboradores: ponto eletrônico, adicionais e conferência da folha (Financeiro 3.0, migração 0040)

**Situação:** implementado localmente, **desligado** (`FV2_COLABORADORES` ausente). Migração 0040 **não aplicada** em produção. Nenhum pagamento, baixa ou conta a pagar é criado por este módulo nesta fase.

## 1. Por que existe

Divergências nos cálculos da folha das unidades Subway Saci, Subway North Shopping e Açaí no Grau Saci — principalmente adicional noturno e verbas variáveis. O objetivo desta fase é ter a base (dados, telas, contratos e testes) para receber o ponto eletrônico e conferir a folha **antes** de a API do fornecedor existir.

## 2. Onde fica (não é um sistema paralelo)

| Camada | Arquivo |
|---|---|
| Regras puras | `backend/src/modules/financeiro-v2/dominio/colaboradores.js` |
| Operações (núcleo de sempre: escopo, concessão, histórico) | `backend/src/modules/financeiro-v2/aplicacao/colaboradores.js` |
| Contrato interno do ponto | `backend/src/modules/financeiro-v2/integracao/ponto/contrato.js` |
| Conector + transporte HTTP (desligado) | `backend/src/modules/financeiro-v2/integracao/ponto/conector.js` |
| Fornecedor sintético (testes) | `backend/src/modules/financeiro-v2/integracao/ponto/adaptadorSintetico.js` |
| Cifra de dados pessoais | `backend/src/modules/financeiro-v2/infra/cifraDeDadosPessoais.js` |
| Persistência | `infra/postgres/esquema.js` (15 tipos novos) + `database/financeiro-v2/migracoes/0040_colaboradores.sql` |
| HTTP | `backend/src/modules/fv2-integracao/colaboradoresHttp.js`, `chaveColaboradores.js` |
| Tela | `frontend/financeiro-v2/telasColaboradores.js`, menu em `index.html`, rota `#/colaboradores` em `app.js` |

Usa as mesmas peças do Financeiro: `base.executar/consultar`, `fv2_concessao`, `fv2_historico`, RLS por organização+unidade, guarda contra exclusão. Contas a pagar continuam sendo `OBRIGACAO` do núcleo — este módulo só as **referencia**.

## 3. Modelo de dados

Escopo de todo registro = **empresa empregadora** (organização + unidade da sessão).

| Tipo | Tabela | O que guarda |
|---|---|---|
| COLABORADOR | `fv2_colaborador` | Vínculo com **id interno estável**. Nome, situação, admissão/desligamento, `retencao_ate`. CPF só **cifrado** (+ impressão HMAC para duplicidade) e mascarado. |
| IDENTIFICADOR_EXTERNO | `fv2_identificador_externo` | Id do ponto, matrícula do DP, PIS, eSocial — por fonte; único por tipo+fonte+valor. |
| CONTRATO_COLABORADOR | `fv2_contrato_colaborador` | Cargo, salário base, carga — **versão com vigência**; mudança no meio do mês = nova versão. |
| LOTACAO_COLABORADOR | `fv2_lotacao_colaborador` | Unidade de lotação, centro de custo, principal ou adicional (rateio). Transferência = nova principal. |
| JORNADA_PREVISTA | `fv2_jornada_prevista` | Minutos previstos de domingo a sábado, com vigência. |
| MARCACAO_PONTO | `fv2_marcacao_ponto` | Marcação **bruta**: uma linha por fonte+id externo, revisão, unidade onde a jornada ocorreu. Revisão na origem altera a linha (histórico guarda a anterior); remoção na origem muda a situação. |
| AJUSTE_PONTO | `fv2_ajuste_ponto` | Incluir / alterar horário / desconsiderar — sempre com justificativa; a bruta nunca muda. |
| CONSOLIDADO_HORAS | `fv2_consolidado_horas` | Totais por colaborador e competência, de origem MARCACOES (calculado) ou PONTO_EXTERNO (informado). |
| REGRA_TRABALHISTA | `fv2_regra_trabalhista` | Adicional noturno, hora extra, divisor, encargos… **com fonte e vigência**, sem valores padrão. |
| RUBRICA_FOLHA | `fv2_rubrica_folha` | Reservado para o de-para rubrica → categoria do plano de contas. |
| FOLHA_COMPETENCIA | `fv2_folha_competencia` | Folha (oficial ou verbas do DP) por competência, **com versões** e estados. |
| AJUSTE_RETROATIVO | `fv2_ajuste_retroativo` | Diferenças sobre folha já contabilizada. |
| BENEFICIO_COLABORADOR | `fv2_beneficio_colaborador` | VR, VA, VT, adiantamento… com `obrigacao_id` quando já lançado em Contas a Pagar. |
| SINCRONIZACAO_PONTO | `fv2_sincronizacao_ponto` | Cada execução do conector: modo, período, contagens, erros, marca incremental. |
| CONSULTA_SENSIVEL | `fv2_consulta_sensivel` | Auditoria de cada leitura de dado sensível (quem, quando, motivo, campos). |

Distinções guardadas explicitamente: empresa empregadora (escopo) · unidade de lotação (`unidade_lotacao_id`) · unidade onde a jornada ocorreu (`unidade_jornada_id` da marcação) · centro de custo (`centro_custo`).

## 4. Estados da folha

`IMPORTADA → PENDENTE_CONFERENCIA → DIVERGENTE ⇄ CONFERIDA → APROVADA → CONTABILIZADA` (+ `SUBSTITUIDA`).

- Reimportar o mesmo conteúdo: nada muda (idempotente).
- Reimportar com a folha ainda aberta: nova versão; a anterior vira SUBSTITUIDA.
- Reimportar com a folha APROVADA: exige justificativa; nasce a versão seguinte com as diferenças; a aprovada só é substituída quando a nova for aprovada.
- Folha CONTABILIZADA: nada é substituído; cada diferença vira um AJUSTE_RETROATIVO pendente.
- Aprovação: só por pessoa **diferente** de quem importou (no app e numa `check` do banco).
- Divergente → conferida: só com todas as divergências justificadas.
- No banco: folha fechada não muda itens; CONTABILIZADA/SUBSTITUIDA não mudam de estado.

## 5. Conferência

Fontes comparadas quando existirem, por colaborador e rubrica: **marcações efetivas** (minutos), **sistema de ponto** (minutos informados), **verbas do DP**, **folha oficial** e **o que já foi lançado no Financeiro** (contas com a chave da folha). A referência é a folha oficial (ou, na falta dela, a do DP). Cada divergência traz valor/minutos, origem, referência, competência e justificativa. Fonte ausente não vira divergência.

## 6. Regras de cálculo

Adicional noturno (janela, percentual, duração da hora noturna, prorrogação), horas extras por faixa, divisor de horas, encargos patronais por código; DSR, feriado, banco de horas e faltas aceitam parâmetros — sem fórmula fixa nesta fase. **Nenhum percentual de convenção está no código.** Sem regra vigente o sistema mostra horas, nunca valores. Estimativas sempre vêm marcadas `ESTIMATIVA` / `homologado: false`. Encargo patronal (`ENCARGO_PATRONAL`) e desconto do empregado (`DESCONTO`) são naturezas separadas e não se compensam. Jornada que atravessa a meia-noite pertence ao dia da entrada (inclusive na virada do mês).

## 7. Integração com o Financeiro

- **Prévia de obrigações** (só da folha APROVADA, sem gravar): líquido por colaborador e encargos por rubrica, com chave determinística `colaboradores:folha:<competência>:<grupo>:<ref>`. Resultado por item: `CRIAR`, `JA_EXISTE`, `ATUALIZAR_POR_AJUSTE`, `POSSIVEL_DUPLICIDADE` (conta manual parecida) ou `NADA_A_PAGAR`. Adiantamento já lançado e não descontado pela folha é abatido; VR/VT já vinculados aparecem como já lançados.
- `contabilizarFolha` existe e **recusa** (`FASE_SEM_LANCAMENTOS`) até a homologação.
- Benefício com `obrigacaoId` só **vincula** a conta existente; a mesma conta não serve a dois colaboradores (também por índice único no banco).

## 8. Segurança e LGPD

- Cinco ações novas, **nenhuma concessão existente as recebe**: `colaboradores_ver`, `colaboradores_sensivel`, `colaboradores_gerir`, `colaboradores_conferir`, `colaboradores_aprovar_folha`.
- No banco, ler qualquer tabela da 0040 exige `colaboradores_ver` (RLS restritiva), além da sessão operacional; gravar exige a ação da tabela.
- CPF, nascimento e dados bancários: AES-256-GCM com chave do servidor (`FV2_COLABORADORES_CHAVE_DADOS`, 32 bytes base64). Sem a chave, esses campos **não são aceitos**. Busca/duplicidade por HMAC.
- Sem `colaboradores_sensivel`: CPF mascarado, salário e valores por colaborador como `•••`. Com ela, revelar exige motivo e grava `CONSULTA_SENSIVEL`.
- Retenção (fase 2): **sem prazo genérico automático**. No desligamento, `retencao_ate` fica vazio e `retencao_situacao = A_DEFINIR` até a política jurídica definir prazos por tipo de dado. A rotina de anonimização é separada e **não está incluída**.
- Credenciais do ponto: só no servidor; o transporte não guarda nem loga cabeçalhos; `semSegredos` limpa logs.

## 9. Contrato do ponto (versão `ponto-v2`; `ponto-v1` ainda aceito)

Todo adaptador de fornecedor devolve páginas `{ itens, proximoCursor, marcaIncremental? }` para cada recurso; o conector normaliza para:

```text
COLABORADORES  { idExterno, nome, documento?, pis?, matricula?, unidadeExterna?, ativo, revisao? }
MARCACOES      { idExterno, colaboradorExterno, momento (ISO-8601 COM fuso), tipo? ENTRADA|SAIDA|INDEFINIDA,
                 unidadeExterna?, revisao (obrigatória), removida?, origemMarcacao?, motivoAlteracaoOrigem? }
JORNADAS       { idExterno, colaboradorExterno, vigenciaInicio, vigenciaFim?, minutosPorDiaSemana[7], revisao? }
EVENTOS        { idExterno, colaboradorExterno, data, tipo FALTA|ATRASO|SAIDA_ANTECIPADA|HORA_EXTRA|INTERVALO_IRREGULAR|ABONO,
                 minutos, revisao, removido? }
TOTAIS         { colaboradorExterno, competencia, trabalhadosMin?, noturnosMin?, noturnosReduzidosMin?, extrasMin?,
                 faltasDias?, valorInformadoCentavos? (só informativo), revisao }
```

**ponto-v2 (fase 2):** a documentação pública do fornecedor (SwaggerHub) usa **segundos inteiros**; o contrato guarda segundos sem perder precisão (`trabalhadosSeg`, `noturnosRelogioSeg`, `noturnosReduzidosSeg` — hora noturna real e reduzida separadas, arredondamento único —, `extras: [{ percentualBp, segundos }]` por percentual, sem percentual repetido). Campos em minutos do v1 são convertidos ×60. Marcação que cruza a meia-noite ou o mês conta no `diaDeReferencia` da entrada. A sincronização devolve `completo`; o cursor incremental **só avança** se a leitura foi completa e sem erro (`marcaLida` registra o que foi visto).

Registro inválido não derruba o lote: vira erro por registro na sincronização. Marcação de colaborador sem vínculo (`IDENTIFICADOR_EXTERNO` tipo `PONTO_EXTERNO` com a fonte = nome do fornecedor) é recusada e listada.

Infraestrutura pronta: HTTPS obrigatório, credencial por chamada (`credenciais()`), tempo-limite, retry com backoff exponencial em 429/5xx/rede com teto de tentativas e respeito a `Retry-After`, 401/403 sem retry, `idempotency-key`, paginação por cursor com limite de páginas e detecção de laço, sincronização idempotente pela chave, incremental pela marca da última execução.

## 10. O que depende do programador do ponto

1. Documentação da API: autenticação, endpoints, paginação, limites de taxa, formato de datas/fuso.
2. Como a API identifica colaborador (id estável? reaproveita id?) e como sinaliza **revisão** e **exclusão** de marcação.
3. Se há incremental (desde data/sequência) e webhooks.
4. Se e como entrega jornadas/escalas, eventos e totais; se os totais noturnos são em hora de relógio ou reduzida.
5. Ambiente de testes e credencial de homologação.

Com isso: escrever `integracao/ponto/adaptador<Fornecedor>.js` (só traduz para o contrato acima) e ligá-lo em `fv2-integracao/chaveColaboradores.js`.

## 11. Como acessar

Financeiro → Controle financeiro → **Colaboradores** (`#/colaboradores`), visível só com `colaboradores_ver`. Seções: Visão Geral, Cadastro, Ponto Eletrônico, Adicionais e Horas Extras, Folha de Pagamento, Benefícios, Integrações. Filtros: empresa (unidade da sessão), competência (cabeçalho), unidade de lotação, colaborador, busca.

## 12. Fase 2 — importação real, auditoria, multiunidade (08/12)

- **Importador Fortes Pessoal (PDF)**: leitura por coordenadas (colunas evento/referência/provento/desconto), cabeçalho (empresa, CNPJ, competência, emissão, versão), blocos por colaborador, ocorrências impressas acima do cabeçalho (pertencem ao colaborador seguinte), FGTS/líquido e Total Geral. Totalizadores **recalculados das linhas** e comparados com o impresso; diferença de horas ≤ 30 s por linha passa como *arredondamento de impressão*. Prévia → confirmação explícita (CNPJ e competência conferidos pela pessoa, correspondências confirmadas); idempotente pelo SHA-256 do arquivo; nova versão exige justificativa; o original vai para o cofre como documento.
- **Importador de eventos do DP (Excel/CSV/tabela colada)**: uma aba por empresa; **vazio ≠ zero**; horas em fração de dia convertidas para segundos; competência pedida quando o documento não traz; abas sem nomes ou fora do formato são listadas e não importadas; faltas citadas em observação com horas zeradas e atestado sem dias viram alerta; pedido de desligamento sem data efetiva **não** desliga ninguém.
- **Correspondências**: CONFIRMADA (identificador já vinculado), SUGERIDA/AMBÍGUA (por nome; exige confirmação), SEM_CADASTRO. Nada é criado sem confirmação; o vínculo confirmado vira `IDENTIFICADOR_EXTERNO` (`MATRICULA_DP` ou `NOME_NO_DOCUMENTO`). Matrícula/código de ponto nunca são inventados.
- **Auditoria referência × valor**: para HE e adicional noturno, valor esperado = salário/divisor × fator × referência, a partir das **regras cadastradas** (sem regra, sem fator, sem auditoria). Diferença acima de 2 centavos vira **alerta** com memória de cálculo e hipóteses de conversão (referência em minutos × centesimal; valor-hora exato × truncado) e lista de reflexos dependentes (DSR, férias, 13º, FGTS, INSS). **Nunca corrige sozinho.**
- **Distribuição por lotação**: custo da folha rateado pelas lotações vigentes (maior resto, centavo exato); sem lotação confirmada ou rateio ≠ 100% → pendência.
- **Financeiro**: nada lançado; DRE inalterada; geração de obrigações/pagamentos segue bloqueada (só prévia).

## 13. Para homologar

Feito em banco **isolado** (cluster local de testes, chave de cifra gerada só para o ambiente): 0040 aplicada pelo pacote, regressão PostgreSQL, e jornada no navegador (login com segundo fator → Colaboradores → Folha → prévia do Fortes e dos eventos com documentos reais mantidos fora do repositório; celular sem estouro horizontal). Pendente:

1. Revisar e aprovar a migração 0040; aplicar em ambiente de homologação; conceder as 5 ações a quem for testar.
2. Gerar `FV2_COLABORADORES_CHAVE_DADOS` no servidor (cofre de segredos) e ligar `FV2_COLABORADORES=1` só em homologação.
3. Cadastrar as regras trabalhistas **a partir dos documentos** (CCT de cada unidade, ofício do DP) — nenhuma vem pronta.
4. Importar uma folha real de uma competência fechada e conferir com o DP.
5. Adaptador do fornecedor + teste com credencial de homologação.
6. Decidir: de-para rubrica → categoria do plano de contas; quando liberar a geração de contas a pagar; rotina de anonimização.
