# Homologação integrada no projeto de teste e plano de publicação

Executado em 02/12/2026 no projeto de **teste** `wiqqsxnysbzhcrzrrean`, com Auth, banco e Storage reais do Supabase.
Produção não foi tocada.

## 1. Migrações 162 e 175 no teste (aplicadas manualmente pelo responsável)

Conferência só de leitura:

| Item | Resultado |
|---|---|
| Tabelas públicas | 166 (151 + 6 `mentoria_*` + 9 `site_*`) |
| RLS | ligado nas 15 tabelas novas, **0 policies** (só `service_role`) |
| Acesso de cliente (`anon`/`authenticated`) às tabelas novas | **0 grants** |
| Funções | 4: `mentoria_apresentacao_imutavel`, `mentoria_importar_historico`, `site_metrica_incrementar`, `site_somente_insercao` |
| Gatilhos / índices / constraints | 9 / 30 / 115 |
| Configurações iniciais | 3: Hotmart `habilitado=false`, formulário `externo`, retenção de 24 meses |
| Bucket `site-midias` | criado, **privado** |
| Catálogo existente | impressão digital (colunas, policies, grants, funções, buckets) **idêntica** à de antes |
| Aplicação parcial | nenhuma |
| Histórico de migrações | as duas **não** foram registradas (o registro era opcional). Nada foi reaplicado. |

**Observação:** `mentoria_apresentacao_imutavel` fica executável por `anon`/`authenticated`. É uma função de gatilho que
só levanta erro: não pode ser chamada diretamente nem pela API. Não há risco, e a 162 da `main` é igual.

## 2. Homologação integrada (roteiro automatizado, tokens reais)

**Ambiente:**
- 4310 = backend da branch em modo homologação, contra o projeto de teste;
- 4313 = camada pública em **modo produção** (`NODE_ENV=production`, flag ligada), lendo o mesmo banco.

**Contas descartáveis:** SuperAdmin, Editor, Revisor, Responsável comercial, conta sem permissão institucional e
mentorado comum. Todas com tag e removidas no fim.

**Resultado: 116 de 120 verificações OK na rodada completa** (uma primeira rodada parou no meio e foi limpa; ela revelou o defeito de concorrência abaixo). As 4 restantes estão explicadas abaixo; nenhuma
é defeito do sistema.

### Permissões (interface e API direta)

O SuperAdmin concedeu as permissões pela API, e permissões inventadas foram descartadas. Ninguém além dele concede.

| Rota | super | editor | revisor | comercial | sem permissão | mentorado | anônimo |
|---|---|---|---|---|---|---|---|
| `/eu` | 200 | 200 | 200 | 200 | 200 | 403 | 401 |
| `/permissoes` | 200 | 403 | 403 | 403 | 403 | 403 | 401 |
| `/conteudos`, `/midias` | 200 | 200 | 200 | 403 | 403 | 403 | 401 |
| `/inscricoes`, `/exportar`, `/visao-geral` | 200 | 403 | 403 | 200 | 403 | 403 | 401 |
| `/configuracoes` (leitura) | 200 | 200 | 200 | 403 | 403 | 403 | 401 |
| `PUT /configuracoes/hotmart` | — | 403 | 403 | 403 | 403 | 403 | 401 |

**Interface real** (login em `/entrar` → Painel Administrativo → Site Institucional):
- o Editor vê só as abas de conteúdo;
- o Comercial vê só Visão geral, Inscrições e Analytics;
- a conta sem permissão vê o aviso "Você ainda não tem permissões no Site Institucional";
- o mentorado comum entra no sistema normalmente e não tem o Painel.

**Isolamento no banco:** `anon` e um usuário autenticado comum lendo `site_*`/`mentoria_*` direto pela API do Supabase,
ou chamando `site_metrica_incrementar`, recebem **42501 (permissão negada)**.

### Fluxo editorial

O FAQ passou pelo ciclo completo:
1. rascunho, que não aparece no público;
2. envio para revisão;
3. o Editor e o Comercial **não** aprovam (403), e publicar antes de aprovar dá 409;
4. o Revisor aprova e publica;
5. o Editor altera o item publicado e o público continua com a versão congelada;
6. aprovar com versão desatualizada dá 409;
7. republicação, e o público passa a mostrar a versão 2;
8. retirada sem motivo é recusada; com motivo, o item sai do ar;
9. o histórico registra cada passo com o autor.

**Prévia temporária:**
- abre o rascunho e responde com `no-store` e `noindex`;
- o público não vê o rascunho;
- assinatura forjada dá 403, e link com mais de 15 minutos dá 403;
- **o link pode ser reaproveitado dentro dos 15 minutos** (risco aceito e documentado).

**Tempo até o público:**
- no processo que publica, publicação e retirada valem **na hora** (cerca de 1,6 s);
- num **segundo processo**, como uma segunda instância, a mudança aparece em **18–28 s** (cache de 30 s, como
  documentado). Hoje a produção roda com 1 instância.

**Defeito encontrado e corrigido (commit 10225f4):** duas ações simultâneas no mesmo item gravavam as duas, porque
mudar de status não incrementa a versão. O histórico ficava com "enviado_revisao" em dobro. Agora a gravação exige
também o status lido. Há um teste novo, que falha sem a correção. Na segunda rodada: **uma vence, a outra recebe 409**.

### Mídias, eventos e depoimentos

**Mídias:**
- o tipo é conferido pelos bytes; SVG disfarçado é recusado;
- o arquivo vai ao bucket privado;
- a mídia privada dá 404 ao público;
- tornar pública sem autorização dá **409 `MIDIA_SEM_AUTORIZACAO`**; com autorização e texto alternativo, é servida
  como `image/png` com `nosniff` e revalidação.

**Eventos e depoimentos:**
- o evento publicado aparece na landing com a capa;
- o depoimento sem autorização não é aprovado; com autorização, aparece sem os dados da autorização.

### Núcleo Mentorados → estudo de caso (dados sintéticos)

1. Empresa sintética como participante, com 12 meses importados pelo `mentoria_importar_historico`.
2. O mentorado aparece no construtor.
3. O Núcleo devolve 2025-12 … 2026-11, e a análise de 6 × 6 meses dá os 6 indicadores comparáveis.
4. Períodos de tamanhos diferentes e meses em aberto ou sobrepostos são recusados.
5. Os indicadores ficam gravados no estudo como retrato.
6. Sem autorização, o caso não é aprovado.
7. Revisor independente aprova e publica.

**Página pública** `/casos/:slug` (modo produção):
- abre;
- **não contém** o nome nem o ID da empresa de origem nem os dados da autorização;
- não mostra valores em reais quando não autorizados.

**Imutabilidade:** importamos um histórico novo no Núcleo depois da publicação. A análise nova enxerga os números
novos, mas a página do caso publicado **não mudou**.

**Retirada:** 404 imediato no processo que publicou e saída do modo produção após o cache. `formulario`, `sitemap` e
`robots` não expõem nada do Núcleo.

### Formulário interno e central comercial

**Em modo produção** o formulário interno responde **404** (leitura e envio) e `/aplicacao` vai ao **Google Forms**.
Confirmado com o tratador de erros real do app. A falha de verificação na rodada vinha do tratador simplificado do
meu servidor de teste.

**Em homologação:**
- 17 perguntas, em 6 etapas de resposta mais a revisão;
- envio rápido demais é recusado;
- o envio completo gera protocolo, e o reenvio com a mesma chave devolve o mesmo protocolo;
- o duplicado (mesmo restaurante + WhatsApp) **não** devolve protocolo;
- outro restaurante do mesmo dono é aceito;
- o campo isca é recusado;
- **limite por IP: o 7º envio em 30 minutos recebeu 429**.

Esse limite impediu 3 verificações da rodada (sem consentimento, respostas inválidas, abertura forjada). As três estão
cobertas pelo teste de banco `site-institucional-pg.test.js`.

**Central:**
- as 2 inscrições válidas chegaram, e nenhuma conta foi criada;
- kanban;
- status, responsável, prioridade e data de retorno; responsável sem Painel é recusado;
- registro manual de contato (nada é enviado);
- perfil com as 17 respostas;
- CSV com permissão própria;
- visão geral com números reais;
- anonimização;
- retenção;
- o Editor não vê a central.

**Métricas:** evento anônimo é aceito; a conclusão do formulário não pode ser forjada pelo navegador.

### Limpeza

Removido só o que foi criado: 5 conteúdos com histórico, 1 mídia com arquivo, 2 inscrições com eventos, as permissões
do site, o Núcleo sintético, 6 contas, 2 empresas e unidades, e as métricas de origem "homologacao".

**O banco voltou à linha de base:** 31 empresas, 42 unidades, 21 perfis, 26 contas, 0 linhas `site_*`/`mentoria_*`,
bucket vazio e nenhuma sessão órfã.

**Mantidos de propósito:**
- a **trilha de auditoria** (`plataforma_auditoria`) das contas de homologação: é registro de segurança;
- **1 contador anônimo** (2 visualizações em 02/12, gerado pela prévia aberta no navegador). A exclusão foi recusada
  pela confirmação do Supabase. Não tem dado pessoal e pode ser apagado à mão no teste.

## 3. Migração para produção

**Só a 175** (`database/migrations/175_site_institucional.sql`). A 162 já faz parte da `main`; conferir no registro de
produção se ela está aplicada antes de começar. A numeração 175 foi reconfirmada livre em todas as branches locais e
remotas.

## 4. Plano de publicação (cada passo depende da sua autorização)

1. **Aprovação do PR** da landing.
2. **Backup de produção:** snapshot do Supabase ou `pg_dump` do schema `public`.
3. **Migração 175 em produção.** Usar as mesmas consultas antes/depois do doc 06, trocando o projeto. Esperado: só
   objetos novos, impressão digital do catálogo existente inalterada.
4. **Merge e deploy com `SITE_PUBLICO_ATIVO` ausente.** `/` continua sendo o sistema exatamente como hoje;
   `/robots.txt`, `/aplicacao`, `/casos` e `/sitemap.xml` continuam inexistentes. O Painel ganha a tela "Site
   Institucional", vazia para quem não tem permissão.
5. **Homologação do Site Institucional em produção:**
   - SuperAdmin concede as permissões, uma a uma;
   - cria-se um conteúdo de teste, gera-se a prévia e o conteúdo é **retirado/arquivado** antes da ativação, sem ir ao
     público.
6. **TV do Checklist:** roteiro físico do doc 05, seção 6.
7. **`APP_URL_PUBLICA`:** conferir que vale `https://centralcrescercomdelivery.com.br`. Os convites já usam essa
   variável.
8. **Ativação:** `SITE_PUBLICO_ATIVO=1` e reinício do serviço.
9. **Validação pública:**
   - `/` mostra a landing;
   - quem tem sessão vai sozinho a `/entrar`;
   - "Seja mentorado" e "Quero crescer" abrem o Google Forms;
   - "Entrar" abre o login;
   - QR das fichas (`?ficha`), `#/painel-adm`, TV, `robots.txt` e `sitemap.xml`.
10. **Monitoramento nas primeiras 48 h:**
    - 4xx/5xx em `/`, `/entrar` e `/api/publico/site/*`;
    - 401 em `/sessao/encerrar` (precisa ficar baixo);
    - 429 das métricas;
    - Report-Only da CSP.

## 5. Plano de rollback

| Situação | Ação | Efeito |
|---|---|---|
| Problema na landing | remover `SITE_PUBLICO_ATIVO` e reiniciar | imediato; `/` volta a ser o sistema |
| Problema no código | deploy anterior no Render | imediato |
| Problema na 175 | `175_rollback.sql`, **com backup** | apaga os dados `site_*` (conteúdo, inscrições, métricas) |
| Correção de sessão (#291) | reverter o PR | sem migração |

## 6. Suítes (02/12, depois do merge da `main` cd0d449)

Mesma máquina, ambiente fictício sem `.env`, `--experimental-vm-modules` como no runner oficial.

| Suíte | ✔ | ✖ |
|---|---|---|
| Backend da branch | 6.591 | 20 |
| Backend da `main` cd0d449 | 6.528 | 21 |
| Frontend (branch) | 2.196 | 0 |
| Reais com Postgres local + Chrome (TV com landing, Site Institucional no banco, exibição) | 43 | 1 |

- **Backend, item a item:** as 15 entradas de falha da branch também aparecem na `main`. **Nenhuma é exclusiva da
  branch.** A `main` tem uma a mais (`dashboard-executivo-periodo-misto`, que depende do relógio).
- **Suítes reais:**
  - a única falha ("AVISO 'sem empresa'") é idêntica na `main`, com a mesma asserção;
  - a TV com a landing passa 8/8 sem ajuste, porque a correção de sessão já está na `main`.
