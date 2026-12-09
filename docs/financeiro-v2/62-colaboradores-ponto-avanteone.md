# 62 — Colaboradores, fase 4: integração real com o ponto AvanteOne (Financeiro 3.0, migração 0042)

**Situação:** implementado e testado em ambiente **isolado** (PostgreSQL local, AvanteOne simulado, dados fictícios). Leitura real feita **só por consultas GET** aos endpoints documentados, para as três unidades autorizadas, com o resultado guardado **fora do repositório**. **Desligado** por padrão. Migração 0042 **não aplicada** em produção; depende da 0041 (fase 3, PR #337). Nada foi alterado no AvanteOne e nada foi lançado em produção.

> Repositório público: este documento não traz token, nome, matrícula, CPF, horário nem payload real. Os números da homologação real (contagens por ambiente, comparação com as folhas) estão no relatório privado entregue ao responsável.

## 1. Objetivo

Ligar cada unidade ao seu ambiente do AvanteOne e alimentar o Colaboradores (fases 1–3) com colaboradores, marcações e escalas reais, preservando a origem de cada dado, sem vínculo automático por nome e sem transformar horas em dinheiro sem regra trabalhista com fonte.

## 2. Endpoints usados (somente os documentados)

Base: `https://<ambiente>.avanteone.com/api/rh/integrations/v1/`, autenticação `Authorization: Bearer <token de leitura>`.

| Recurso | Caminho | Parâmetros enviados |
|---|---|---|
| Empresa | `company/` | — |
| Colaboradores | `employees/` | `status=active`, `unit_id`, `page_size=50` |
| Marcações | `time-records/` | `start_date`, `end_date`, `employee_id` |
| Escalas | `schedules/` | `start_date`, `end_date`, `employee_id` |

Observações da leitura real (para o fornecedor confirmar — ver §11):

- o servidor responde **301** do caminho sem barra para o caminho com barra; o cliente usa sempre o caminho canônico (com barra) e **nunca segue redirecionamento**;
- o `next` da paginação vem com `http://` no mesmo host; o cliente só aceita o `next` se for **o mesmo host e o mesmo endpoint**, e então o promove para `https://` (credencial nunca vai por http nem para outro domínio);
- `schedules/` **exige** `start_date`, `end_date` e `employee_id` (sem eles responde 400); são os mesmos parâmetros documentados para as marcações.

Nenhum outro endpoint, filtro ou parâmetro é usado. Não há endpoint de totais, de inativos ou de banco de horas na documentação — o sistema não os presume.

## 3. Credenciais e chaves (tudo desligado por padrão)

| Variável (servidor) | Efeito |
|---|---|
| `FV2_PONTO_HABILITADO=1` | liga o conector do ponto; sem ela nenhuma requisição sai |
| `FV2_AVANTEONE_AMBIENTES=amb=https://<ambiente>.avanteone.com[,…]` | ambientes autorizados e endereço fixo de cada um (item inválido desliga tudo) |
| `FV2_AVANTEONE_TOKEN_<AMB>` | token de LEITURA de cada ambiente (`AMB` em maiúsculas, hífen → `_`), no cofre de segredos do serviço |
| `FV2_PONTO_AGENDADOR=1` + `FV2_PONTO_AGENDADOR_UNIDADES=org:unidade:identidade[,…]` | sincronização horária (preparada; exige também `FV2_COLABORADORES`, `FV2_HABILITADO`, `FV2_ESCRITA_HABILITADA`, `FV2_AUTORIDADE_MODO=local` e a guarda de efeitos externos) |

Regras:

- o token **nunca** vai ao banco, ao frontend, a logs, a respostas, à documentação ou a fixtures; é lido do ambiente **a cada requisição** e só entra no cabeçalho do domínio daquele ambiente;
- a conexão gravada no banco guarda só fornecedor, ambiente e endereço; se o endereço do banco divergir do configurado no servidor, a credencial **não é enviada** (`ENDERECO_DIVERGENTE`);
- o banco recusa (CHECK) qualquer chave `token`, `credencial`, `authorization`, `segredo` ou `senha` nos extras da conexão;
- a tela recebe só `comCredencial: true/false`.

## 4. Identidade externa

A fonte inclui o ambiente: `AVANTEONE:<AMBIENTE>` (ex.: `AVANTEONE:LOJA-A`). O mesmo id numérico em dois ambientes são pessoas-fonte diferentes. O vínculo com o cadastro é um `IDENTIFICADOR_EXTERNO` do tipo `PONTO_EXTERNO`, criado **somente** por confirmação humana com justificativa.

## 5. Empresas e CNPJs

O teste de conexão grava na conexão o que o ponto informou: nome, CNPJ, fuso e unidades. O CNPJ é **informação da fonte**: aparece na tela ao lado do CNPJ do vínculo empregatício de cada colaborador vinculado e, se divergir, gera o indicador "vínculo(s) com CNPJ diferente". Nada altera CNPJ, vínculo ou lotação automaticamente.

## 6. Colaboradores — prévia classificada

`Sincronizar colaboradores` lê **todas as páginas** dos ativos e grava uma prévia (registro da sincronização), sem vincular ninguém:

| Classe | Quando |
|---|---|
| Confirmada | o id do ponto já está confirmado para um colaborador |
| Provável | mesma matrícula, nome idêntico ou nome semelhante — exige confirmação |
| Novo | sem correspondente no cadastro |
| Identificador conflitante | matrícula e nome apontam pessoas diferentes; candidato já tem outro id no mesmo ambiente; mesmo id em dois colaboradores |

Alertas: lotação divergente (o ambiente não é o da lotação esperada), vínculo empregatício pendente, presente em mais de um ambiente, possível conta técnica ou compartilhada. Cadastrados ativos ausentes da consulta aparecem como **não localizados** — ausência na consulta de ativos não é desligamento; nada é excluído.

## 7. Marcações

Cada marcação guarda, além do instante efetivo usado no cálculo: instante original, texto original (com microssegundos), ajuste na origem, fuso, origem (quiosque/manual), situação, validade e desabilitação.

- A API não tem número de revisão: a revisão é a **impressão do conteúdo** (`conteudo:` + sha256 dos campos de origem). Conteúdo diferente vira **versão nova** (histórico guarda a anterior); igual não grava nada.
- Inválida, desabilitada ou não confirmada é guardada e **fica fora** do cálculo.
- Marcação que some de uma consulta **não** é apagada (`removidas: 0`): ausência numa consulta parcial não é exclusão na origem.
- A API não diz entrada/saída: o pareamento é inferido e o dia leva o sinal `PAREAMENTO_INFERIDO`; marcação longe demais da anterior abre outro turno (dia ímpar → `MARCACOES_INCONSISTENTES`, sem excedente nem déficit conclusivo).

## 8. Escalas

Uma linha por fonte + funcionário externo + data, com tipo (trabalho, folga, sem escala), intervalos e pausas (início, fim, duração), segundos previstos e origem da escala. Escala recebida antes do vínculo fica guardada e é associada ao colaborador na confirmação. **Dia sem escala não é falta.**

## 9. Apuração (só tempo, nunca dinheiro)

Por dia: previsto, realizado, intervalo, pausa prevista, atraso (pela primeira faixa da escala), excedente e déficit (só em dia conclusivo), excedente por faixa (só com regra `HORA_EXTRA` vigente), noturno em hora de relógio e reduzida (só com regra `ADICIONAL_NOTURNO` vigente). Sinais: falta **a conferir**, trabalho em folga, trabalho sem escala, tipo de escala desconhecido, marcações inconsistentes, antes do início do uso do ponto. A resposta traz `homologado: false`; nenhum campo em centavos.

O consolidado da competência (fase 2) passa a usar a escala diária quando existe (trabalho → previsto do dia; folga → 0; sem escala → desconhecido) e, sem ela, a jornada semanal.

## 10. Integração com a fase 3

Depois de gravar marcações ou escalas, a competência afetada é reconsolidada e **só as provisões que já existem** são recalculadas (versão nova quando mudam). Nada vira conta a pagar; estimativas continuam estimativas.

## 11. Segurança da leitura

- endereço do ambiente: só `https://<nome>.avanteone.com`, sem caminho, porta, consulta ou credencial embutida;
- transporte: recusa URL de outra origem, não segue redirecionamento (3xx = erro), tempo limite por requisição, novas tentativas limitadas em 429/5xx (respeita `Retry-After`), nenhuma em 401/403;
- paginação: `next` validado (mesmo host e endpoint), cursor repetido interrompe (`PAGINACAO_REPETIDA`), limite de páginas, registro repetido entre páginas descartado e sinalizado, `count` conferido — leitura incompleta **não avança** a "última sincronização completa";
- execução: uma por conexão (trava no processo + trava gravada na conexão com prazo de 30 min), idempotência por chave, falha de um funcionário não derruba os outros, período máximo de 62 dias por pedido;
- banco: duas tabelas novas com RLS forçado por escopo e por ação (`colaboradores_ver` lê; `colaboradores_gerir` configura; `colaboradores_conferir` sincroniza), sem DELETE/TRUNCATE, histórico obrigatório, imutabilidade de fornecedor/ambiente/endereço e de fonte/funcionário/data da escala, um ambiente ativo por organização.

## 12. Interface (Colaboradores → Integrações)

Por conexão: fornecedor, endereço, situação (conectada / falha / não testada / sem credencial no servidor), empresa e CNPJ retornados, última consulta, última sincronização completa por recurso, indicadores (localizados, vinculados, marcações importadas e alteradas na origem, escalas, pendências, erros) e as ações **Testar conexão**, **Sincronizar colaboradores**, **Sincronizar ponto**, **Sincronizar escalas**, **Importar período histórico**, **Conferir correspondências** (vincular com justificativa) e **Visualizar logs**. Sem permissão de gerir/conferir, nenhuma ação aparece.

## 13. Arquivos

- `backend/src/modules/financeiro-v2/integracao/ponto/adaptadorAvanteOne.js` — adaptador (endpoints, tradução, `next`)
- `backend/src/modules/financeiro-v2/integracao/ponto/conector.js` e `contrato.js` — transporte, paginação, contrato de escalas e origem
- `backend/src/modules/financeiro-v2/dominio/apuracaoPonto.js` — apuração e correspondência (funções puras)
- `backend/src/modules/financeiro-v2/aplicacao/integracaoPonto.js` — conexão, sincronizações, prévia, confirmação, consultas
- `backend/src/modules/fv2-integracao/pontoAvanteOne.js` — credenciais e cliente (só servidor); `agendadorPonto.js` — rotina horária
- `backend/scripts/fv2/avanteoneDiagnostico.mjs` — diagnóstico só-GET; grava saídas apenas na pasta privada indicada
- `backend/scripts/fv2/reversao0042.mjs` — reversão para ensaios isolados
- `database/financeiro-v2/migracoes/0042_colaboradores_ponto_avanteone.sql`
- `frontend/financeiro-v2/telasColaboradores.js` — seção Integrações

## 14. Testes

- `colaboradores-fase4-avanteone.test.js` — endereço, identidade por ambiente, paginação com `next` http→https, domínio estranho, redirecionamento, laço, limite, `count`, 401/429/5xx/tempo esgotado, logs sem segredo, origem das marcações, revisão por conteúdo, escalas, apuração, correspondência, configuração do servidor;
- `colaboradores-fase4-integracao.test.js` — núcleo de ponta a ponta (memória e PostgreSQL): conexão, teste, prévia, confirmação, escalas antes do vínculo, marcações, alterações observadas, ausência ≠ exclusão, idempotência, trava, falha parcial, provisão atualizada, agendador; no PostgreSQL: um ambiente por organização, CHECK contra credencial, imutabilidade, sem DELETE, RLS por ação;
- `colaboradores-http.test.js` — rotas desligadas, ambiente não autorizado, endereço divergente, token fora da tela;
- `frontend/test/financeiroV2Colaboradores.test.js` — COL-F6/F7;
- integridade (63 tabelas com RLS), kits de reversão 0035/0036/0037/0039 com a 0042, pacote de produção conferido.

## 15. Ativação gradual (cada passo só com autorização)

1. Aplicar 0040 → 0041 → 0042 (pacote `atualizar.sql`) em produção.
2. Cadastrar os tokens no cofre do serviço e `FV2_AVANTEONE_AMBIENTES` com os três ambientes; `FV2_PONTO_HABILITADO=1` **sem** agendador.
3. Uma unidade por vez: conectar, testar, sincronizar colaboradores, conferir e confirmar correspondências com a gestão.
4. Importar o período histórico (novembro; dezembro até a data) e comparar com a folha da contabilidade antes de usar os números.
5. Só depois, se desejado, ligar o agendador horário com identidade técnica própria.
6. Cálculos monetários (HE, adicional noturno, faltas) continuam fora até haver regras trabalhistas com fonte cadastradas e homologadas.

## 16. Pendências com o fornecedor

Como consultar inativos/desligados; confirmar o `next` com http e o 301 sem barra; parâmetros obrigatórios de `schedules/`; limites de taxa; significado de `status` e da origem `manual`; formato oficial de intervalos/pausas; ausência de entrada/saída nas marcações; endpoint de totais; contas técnicas e compartilhadas; matrícula preenchida com texto que parece credencial (tratar no AvanteOne); data de início do uso do ponto em cada unidade.
