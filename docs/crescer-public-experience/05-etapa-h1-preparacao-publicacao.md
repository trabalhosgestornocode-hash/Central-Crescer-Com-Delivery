# Etapa H.1 — Desbloqueio da homologação e preparação para publicação

Atualizado em 02/12/2026. **Nada foi mesclado, publicado nem aplicado em produção.**

## 1. Migrações 162 e 175 no projeto de teste

### Pré-checagem (só leitura)

| Item | Resultado |
|---|---|
| Projeto | `teste-multiempresarial` (`wiqqsx…`), status `ACTIVE_HEALTHY`. Não é produção (`uqyb…`). |
| Histórico de migrações | 24 registros, o último é `149_foody_conexao_administracao`. Igual à Etapa G. |
| Impressão digital do catálogo | **Idêntica** à da Etapa G (colunas, policies, grants, funções, buckets e 151 tabelas). |
| Aplicação parcial | Nenhuma: 0 tabelas, 0 funções `mentoria_*`/`site_*` e nenhum bucket `site-midias`. |
| Dependências | `perfis`, `organizacoes`, `set_updated_at()` e `pgcrypto` presentes. |
| Numeração | Na `main` atual (3040623), a maior migração é a 166. A 175 está livre em todas as branches locais e remotas; a `feat/estoque-e1` usa 167–170. A 162 é idêntica à da `main`. |
| Recuperação | As duas migrações só **criam** objetos. `162_rollback.sql` e `175_rollback.sql` removem exatamente esses objetos, e a impressão digital guardada permite provar a volta ao estado anterior. Não consegui confirmar por ferramenta se o projeto de teste tem backup gerenciado da plataforma. |

### Tentativa

`apply_migration` da 162 → **"Migration was declined"** (4ª recusa, contando as etapas anteriores). Não contornei: nada
de DDL por `execute_sql` nem por outro caminho. A 175 depende do mesmo mecanismo e não foi tentada por cima.

**Para destravar:**
1. Quando o pedido de aplicação aparecer, aprove pelo próprio aviso. Se ele for recusado automaticamente, libere a
   ferramenta `apply_migration` do Supabase nas permissões do app.
2. Ou aplique você mesmo, no SQL Editor do projeto **de teste**, nesta ordem:
   - `database/migrations/162_nucleo_mentorados.sql`;
   - `database/migrations/175_site_institucional.sql`.

Depois disso, eu confiro o registro, comparo o catálogo antes e depois (só objetos novos), as tabelas, os índices, as
funções, as constraints, o RLS e os grants, e executo as frentes 3 a 5.

## 2. PR 1 — correção de sessão (prioridade crítica)

- **PR:** [#291](https://github.com/trabalhosgestornocode-hash/Central-Crescer-Com-Delivery/pull/291). CI verde, sem
  merge.
- **Branch:** `fix/sessao-expirada-reentrada`, rebaseada sobre a `main` 3040623.
- **Arquivos de produção:** só 3 (`sessao.js`, `app.js` e o tratador da tela de senha). O PR também traz testes e
  documento.
- **Endurecido nesta etapa:** se o novo login após a troca de senha falhar, a sessão derrubada é **apagada do
  navegador** e a pessoa vai ao login. Nenhum token inválido fica guardado.

### Comparativo de chamadas a `/sessao/encerrar`

**Auth real, projeto de teste.** O roteiro foi repetido hoje sobre o código rebaseado, com uma conta descartável que já
foi removida:

| Cenário | Antes | Depois |
|---|---|---|
| Troca obrigatória de senha | **1.877 em 6 s**, expulso | **0**, segue logado |
| Token do outro aparelho após a troca | invalidado | invalidado |
| Renovação de token | 0 | 0 |
| Duas abas | 1 / 0 | 1 / 0 |
| Redefinição pelo admin, sessão antiga | **2.461** | 1 → login |
| Definir a nova senha após a redefinição | **1.960**, expulso | 0, segue logado |
| Sessão revogada | 2 | 1 → login |
| Sem rede | 1 | 1 (sessão local apagada) |
| 403 conta inativa | 1 | 1 → login |

**TV do Checklist com perfil de exibição real** (`main`, sem landing): login vencido **675 → ≤ 1**. Os outros 5
cenários passam nos dois lados.

**Testes da branch:**
- frontend: 2.172 ✔ / 0 ✖;
- `sessaoLogoutReentrada`: 10/10;
- suítes reais de exibição: 21/22, com a mesma falha preexistente da `main`.

## 3–5. Homologação integrada (Site Institucional, Núcleo → casos, formulário e central)

**Bloqueada** pela recusa da seção 1: sem as tabelas no projeto de teste, não há como executar o roteiro com o Auth e
o Storage reais. Nada foi declarado homologado aqui.

O roteiro está pronto para rodar assim que as migrações forem aplicadas. Ele cobre:
- os 6 perfis por interface e por API direta;
- o ciclo editorial completo, com concorrência, prévia e expiração, e auditoria;
- Núcleo sintético → caso → landing;
- formulário (17 perguntas) → central;
- a remoção dos registros descartáveis no fim.

A cobertura local da Etapa G (Postgres real, mesmo SQL e mesmo router) continua valendo como evidência parcial.

## 6. TV do Checklist

**Situação:**

| Nível | Situação |
|---|---|
| Testado no navegador | sim |
| Testado com perfil de exibição | sim: 8/8 com a landing (exige o PR 1) e 6/6 na `main` com o PR 1 |
| Testado no equipamento físico | **não** |
| Homologação operacional | **pendente** |

### Roteiro de homologação física (uma TV por loja, cerca de 30 min)

**Antes de começar:**
- o PR 1 já está publicado;
- a TV mostra o Checklist em Modo TV;
- anote o endereço aberto no navegador da TV.

| # | Cenário | Como fazer | O que deve acontecer | Falhou se… |
|---|---|---|---|---|
| 1 | Acesso pelo endereço atual | Abrir o favorito/endereço que a TV já usa | Abre direto no Checklist da unidade, sem pedir login | Pede login, mostra a página institucional ou fica em branco |
| 2 | Reinício do navegador | Fechar o navegador por completo e abrir de novo | Volta ao Checklist sozinho. A tela cheia pode exigir um toque (é regra do navegador) | Pede login ou mostra outra unidade |
| 3 | Reinício do equipamento | Desligar a TV ou o computador pelo menu e ligar | Igual ao 2 | Igual ao 2 |
| 4 | Desligamento prolongado | Tirar da tomada no fim do expediente e ligar no dia seguinte | Volta ao Checklist. Se o login da conta de exibição venceu, aparece a tela de login **uma vez**, parada | A tela pisca, recarrega sozinha em sequência ou trava |
| 5 | Interrupção do Wi-Fi | Desligar o roteador ou o Wi-Fi da TV por 2 min | O Checklist continua na tela (pode indicar "sem conexão"). Não vai para o login | Vai para o login ou apaga a tela |
| 6 | Reconexão | Religar o Wi-Fi | Em até cerca de 1 min, os pedidos voltam a atualizar sem tocar em nada | Precisa recarregar à mão ou pede login |
| 7 | Sessão expirada | No Painel Administrativo, "Forçar logout" da conta de exibição | A TV sai do Checklist e mostra o login, sem dados da loja, **uma vez**, sem piscar | Continua mostrando pedidos ou fica piscando |
| 8 | Retomada da exibição | Entrar de novo com a conta de exibição | Volta ao Checklist da mesma unidade e ao Modo TV com um toque | Abre outra unidade ou pede permissões a mais |

**Registrar para cada loja:** data, aparelho e navegador, o resultado de cada número (ok / falhou + foto da tela) e
quem executou. Só depois de todas as lojas previstas a TV pode ser declarada homologada fisicamente.

**Recomendação:** deixar o favorito da TV em `/entrar`. Ele funciona com a landing ligada ou desligada.

## 7–9. Demonstrações, conteúdo e configurações comerciais

**Demonstrações do ecossistema:** a decisão foi aprovada. O bloco "Muito além de uma mentoria" já cumpre as condições:
- tem o aviso "Todos os itens abaixo usam dados fictícios";
- não traz nomes de empresas reais nem dados privados;
- não promete resultado;
- cada módulo tem o selo "Disponível", "Disponibilidade restrita" ou "Em implantação", e há a nota "Os módulos
  incluídos em cada mentoria são confirmados pela equipe comercial".

**Mantidos sem mudança:**
- o símbolo C com a coroa fica fora da experiência pública;
- o Google Forms segue como inscrição oficial;
- a Hotmart continua desligada;
- o formulário interno continua desligado em produção (só liga com `SITE_FORMULARIO_INTERNO_AUTORIZADO=1` **e** a
  configuração "interno");
- não há preços nem condições comerciais;
- as permissões são concedidas uma a uma pelo SuperAdmin;
- as seções sem conteúdo aprovado ficam ocultas no modo público.

**Nada novo de gestão de conteúdo foi criado.** A história, os fundadores, a equipe, a metodologia, os eventos (iFood
Move), as fotos, os vídeos, os depoimentos, os casos, o FAQ, as informações comerciais e a política de privacidade
entram pelas estruturas existentes.

## 10. Feature flags — comportamento medido em ambiente isolado

App real em processo, Supabase fictício, uma combinação por processo. Nada remoto.

| Configuração | `/` | `/entrar` | `/casos/*` | `/sitemap.xml` | `/robots.txt` | `/aplicacao` |
|---|---|---|---|---|---|---|
| Produção, `SITE_PUBLICO_ATIVO` ausente | **sistema (index.html), igual a hoje** | sistema | 404 | 404 | 404 (como hoje) | 404 (como hoje) |
| Produção, `SITE_PUBLICO_ATIVO=0` | sistema | sistema | 404 | 404 | 404 | 404 |
| Produção, `SITE_PUBLICO_ATIVO=1` | landing pública + encaminhamento | sistema | caso publicado ou 404 | 404 sem domínio | ativo | → Google Forms |
| idem + `APP_URL_PUBLICA` | landing | sistema | idem | **ativo** | ativo | → Google Forms |
| Desenvolvimento/teste (prévia) | landing com marcações | sistema | idem | 404 | ativo | formulário interno (homologação) |
| Desenvolvimento + `SITE_PUBLICO_ATIVO=0` | sistema | sistema | 404 | 404 | 404 | 404 |

**Ajuste desta etapa (a0f9631):** com a landing desligada, `/robots.txt` e `/aplicacao` passaram a não existir, como
hoje. A única rota nova que fica sempre ativa é `/entrar`, que é o mesmo `index.html` e é o destino do link do convite
de usuário.

**Controles independentes:**

| Recurso | Como liga |
|---|---|
| Landing | `SITE_PUBLICO_ATIVO` |
| Painel "Site Institucional" | As 9 permissões próprias. Sem a 175, responde 503 só no módulo. |
| Formulário interno | Autorização por variável **e** configuração. |
| Hotmart | Configuração com a oferta confirmada. Desligada por padrão. |

**Desligar a landing** = remover a variável e reiniciar o serviço. Não é preciso reverter nenhuma migração.

**Efeito para quem já usa o sistema:**
- mentorados e TVs não percebem nada com a flag desligada;
- com a flag ligada, quem tem sessão vai sozinho de `/` para `/entrar` (medido nos 8 cenários da TV).

## 11. Compatibilidade com a `main` (3040623)

- **Rebase limpo.** Os 2 commits novos da `main` (Financeiro v2/MOVA) não tocam em nenhum arquivo da landing.
- **Arquivos compartilhados que a landing altera:**
  - `backend/src/app.js` (montagem das rotas);
  - `administrativo.routes.js` (uma linha);
  - `frontend/index.html` (um CSS);
  - `painelAdm*` (uma tela a mais);
  - `conviteUsuario.js` (link `/entrar`);
  - os stubs das 3 suítes reais de exibição.
- **Sem sobreposição com o PR 1**: a landing não toca em `sessao.js` nem em `frontend/src/app.js`.
- **Núcleo Mentorados:** só leitura via `perfil()`/`consolidarSerie`.
- **Nada em:** Produtos/CMV, Estoque, Financeiro v2, MOVA, Agenda, Checklist (código), Auth ou permissões existentes.
- **Migração 175:** reconfirmada livre (seção 1).
- **Suítes:** resultado no adendo.

## 12. PR 2 — Crescer com Delivery Experience

A branch `feat/crescer-public-experience` foi enviada para revisão. **O PR não foi aberto**, porque a homologação
integrada (frentes 3–5) ainda não foi concluída. O texto do PR está pronto e é aberto quando as migrações forem
aplicadas e o roteiro integrado passar.

**Dependência declarada:** o teste `checklist-tv-landing-real-pg` só passa com o PR 1 na `main`. Isso é proposital,
para a landing não ir antes da correção.

## 13. Ordem de publicação (preparada, não executada)

1. Revisão e aprovação do PR 1.
2. Merge e deploy do PR 1 (com sua autorização).
3. Validação operacional: primeiro acesso de uma conta nova e volume de `/sessao/encerrar` nos logs.
4. Homologação física da TV (seção 6).
5. Backup de produção.
6. Conferência das migrações: 162 (já está em produção? conferir o registro) e 175.
7. Aplicação autorizada da 175 (e da 162, se faltar).
8. Deploy do PR 2 **com `SITE_PUBLICO_ATIVO` ausente**: nada muda para ninguém.
9. Homologação administrativa em produção: permissões dadas uma a uma, prévia.
10. Cadastro do conteúdo institucional, com aprovação por outra pessoa.
11. Revisão visual e comercial (prévia assinada).
12. Ativação autorizada: `APP_URL_PUBLICA` + `SITE_PUBLICO_ATIVO=1`.
13. Monitoramento nas primeiras 48 h:
    - 4xx/5xx em `/`, `/entrar` e `/api/publico/site/*`;
    - `/sessao/encerrar`;
    - 429 das métricas;
    - CSP em Report-Only.

**Rollback:**

| O quê | Como |
|---|---|
| Landing | Remover `SITE_PUBLICO_ATIVO` e reiniciar. Imediato. |
| App | Deploy anterior no Render. |
| PR 1 | Reverter. Não há migração. |
| 175 | `175_rollback.sql`, só com backup, porque apaga os dados `site_*`. |

## 14. Pendências institucionais

**Obrigatórias antes de ativar a landing:**
- domínio definitivo;
- quem recebe cada permissão;
- homologação física da TV.

**Por seção** (a seção fica oculta até haver conteúdo aprovado):
- história, fundadores e equipe;
- casos autorizados;
- depoimentos;
- eventos e iFood Move;
- como a mentoria trabalha cada fase;
- imagem de compartilhamento e favicon definitivo;
- política de privacidade (pré-requisito do formulário interno);
- oferta da Hotmart.

## 15. Riscos restantes

- **Homologação integrada sem Auth/Storage reais** enquanto a aplicação no teste continuar recusada.
- **TV sem teste físico.**
- **PR 2 depende do PR 1.** Publicar fora de ordem expõe a TV ao laço de logout.
- **Link de prévia:** reutilizável por 15 minutos por quem o tiver.
- **Várias instâncias:** se o serviço rodar com mais de uma, o cache de publicação leva até 30 s nas outras.

## Adendo — suítes depois do rebase

Mesma máquina, ambiente fictício sem `.env`, `--experimental-vm-modules` como no runner oficial; branch e `main` rodaram
em sequência.

| | ✔ | ✖ |
|---|---|---|
| Branch rebaseada (a0f9631) | 6.592 | 19 |
| `main` 3040623 | 6.543 | 20 |
| Frontend (branch) | 2.186 | 0 |

**Item a item:**
- 14 entradas de falha são comuns aos dois lados;
- **nenhuma é exclusiva da branch**;
- uma é exclusiva da `main` (`modelo-logistico-temporal`, arquivo que a branch não toca).

## 16. Primeira versão pública (decisão de 02/12: publicação progressiva)

O lançamento **não depende** de história completa, fotos, vídeos, depoimentos, casos ou resultados autorizados. O
design atual é preservado sem alteração.

**O que o público vê no primeiro dia** (modo produção, nenhum conteúdo publicado no Site Institucional), conferido no
HTML servido e no navegador:

- **Seções:** Início (hero), Metodologia (4 fases), Tecnologia (demonstrações identificadas), Jornada, Perguntas
  frequentes, Inscrição (CTA final) e rodapé.
- **Botões:** "Seja mentorado" e "Quero crescer" levam ao **Google Forms oficial** (nova aba). "Entrar" leva a
  `/entrar`.
- **Ocultas:** história, fundadores, resultados/casos, eventos e depoimentos (sem conteúdo aprovado). O botão da
  Hotmart nasce oculto.
- **Ausentes no HTML:** prévia, "teste", casos fictícios, marcações pendentes, preços, parcelas e garantias comerciais.
  A palavra "fictícios" só aparece no aviso das telas de demonstração tecnológica.
- **Rede e console:** 5 requisições, 0 erros de console. Os únicos destinos externos são o Google Forms e as fontes.

À medida que os materiais chegam, cada seção entra pelo Site Institucional (cadastro → revisão por outra pessoa →
publicação) e aparece sozinha. Retirar do ar vale na hora.

**Requisitos mínimos antes da ativação pública (`SITE_PUBLICO_ATIVO=1`):**
1. PR 1 publicado e validado (TV e primeiro acesso).
2. Homologação física da TV.
3. Domínio: **o atual do sistema** (decisão de 02/12), `centralcrescercomdelivery.com.br`. A landing usa
   `APP_URL_PUBLICA`, que os convites de usuário já usam; basta conferir que ela aponta para esse domínio.
4. **Privacidade:** a versão inicial não coleta dados pessoais (a inscrição é no Google Forms; as métricas são
   anônimas, sem cookie e sem IP guardado). Recomendo ter o link da política de privacidade da empresa no rodapé. Se
   não houver texto aprovado, ativar sem ele é aceitável **só** enquanto o formulário interno estiver desligado.
5. Confirmar os textos institucionais já presentes:
   - o hero;
   - as 4 fases (tiradas da página da Hotmart);
   - as respostas do FAQ;
   - o WhatsApp de suporte (86) 99843-1113, que é o mesmo informado no Google Forms oficial.
6. Destinos dos botões conferidos: Google Forms oficial e `/entrar`.
7. Segurança e desempenho: já medidos (32/32 sondas, LCP móvel 1,22 s).
8. Migração 175 aplicada em produção antes do deploy do PR 2. Sem ela, a landing funciona, mas o Painel do site
   responde 503.
