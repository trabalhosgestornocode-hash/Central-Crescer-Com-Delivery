# Etapa G — Homologação integrada, estabilização e preparação para produção

Branch local `feat/crescer-public-experience` (worktree `C:\dev\crescer-public`). Correção de sessão em branch própria
`fix/sessao-expirada-reentrada` (worktree `C:\dev\crescer-fix-logout`). **Nada foi enviado, mesclado ou publicado.
Produção não foi tocada.**

## Resumo

| Frente | Situação |
|---|---|
| Landing pública (modo público, sem conteúdo aprovado) | **Homologada** (navegador, 6 resoluções, segurança, desempenho) |
| Encaminhamento `/` ↔ `/entrar` e preservação do sistema | **Homologada** |
| TV do Checklist com a landing ligada | **Homologada parcialmente**: testada no navegador com perfil de exibição real (pilha local); depende da correção de sessão; **aparelho físico pendente** |
| Correção do laço de logout (`fix/sessao-expirada-reentrada`) | **Homologada** no projeto de teste (Auth real) e na pilha local da TV |
| Site Institucional (Painel): permissões, fluxo editorial, mídias | **Homologada parcialmente**: completa em Postgres local real; **bloqueada** no projeto de teste (migration 175 não aplicada) |
| Estudos de caso (Núcleo → caso) | **Homologada parcialmente**: idem; nenhum caso real |
| Formulário interno | **Homologada parcialmente** (local); continua desligado; Google Forms segue oficial |
| Central comercial + Visão Geral | **Homologada parcialmente** (local) |
| Conteúdo institucional real | **Pendente de validação institucional** (lista na seção 12) |

Não declaro a entrega integralmente homologada: falta aplicar a 175 no projeto de teste para repetir o roteiro com
Auth real, e a TV precisa do teste no aparelho.

## 1. Migrações

- **162 (Núcleo Mentorados) e 175 (Site Institucional) — NÃO aplicadas no projeto de teste.** A aplicação pela
  ferramenta foi recusada pelo mecanismo de permissão três vezes (D/E/F e Etapa G). Não contornei: nada de DDL por
  outro caminho.
- **Pré-checagem feita no projeto de teste `wiqqsxnysbzhcrzrrean` (só leitura):**
  - não é produção (produção = `uqybgauuxcrqzquultfu`);
  - 24 migrações registradas, última `149_foody_conexao_administracao`;
  - nenhum objeto `mentoria_*` / `site_*` (sem aplicação parcial);
  - dependências presentes;
  - impressão digital do catálogo registrada para comparar depois:
    - colunas `b4b2f4a8…`
    - policies `0c48562b…`
    - grants `8a576aa9…`
    - funções `ccd26d4c…`
    - buckets `1a9ca436…`
    - 151 tabelas públicas.
- **Numeração:** a 167 conflitava com a `feat/estoque-e1` (167–170). Renomeada para **175** (commit 487bd1b), com
  rollback `175_rollback.sql`.
- **Revisão da 175:**
  - tabelas com RLS ligado e sem policies; `anon`/`authenticated` revogados; só o `service_role` acessa;
  - histórico só por inserção (gatilho);
  - bucket `site-midias` privado.
  - **Irreversível no rollback:** os dados das tabelas `site_*` (o rollback derruba as tabelas). Faça backup antes de
    reverter com conteúdo.
- **Como destravar:**
  1. aprovar a aplicação quando o aviso de permissão aparecer; ou
  2. aplicar você mesmo `database/migrations/162_*.sql` e `175_site_institucional.sql` no SQL Editor do projeto **de teste**.

  Depois disso, eu confiro o registro e a impressão digital (só os objetos novos podem aparecer) e repito o roteiro
  integrado com contas descartáveis.

## 2. Homologação integrada

- **No projeto de teste (Auth real):** autenticação e correção de sessão (seção 5), com contas descartáveis. Todas
  foram removidas no fim. Conferido depois: 31 empresas e 21 perfis, iguais ao início, e 0 registros `homolog-*`.
- **Site Institucional:** a homologação foi feita em **Postgres local real**, com a migration 175 real e o mesmo
  router do app (`scripts/homologacao/site-institucional-local.mjs`). Identidades: Editora, Revisor e SuperAdmin.
  Sem as tabelas no projeto de teste, não há como repetir lá.

### Permissões por perfil

Cobertura automática nas rotas HTTP e no Postgres, mais o roteiro no navegador.

| Perfil | Resultado |
|---|---|
| SuperAdmin | Todas as permissões. É o único que concede permissões. |
| Editor (`site.conteudo.editar`) | Cria e edita. **Não aprova** (403). |
| Revisor (`site.conteudo.revisar`) | Aprova e devolve. Não aprova o que ele mesmo editou por último (revisão independente). |
| Responsável comercial (`site.inscricoes.ver/gerir`) | Central comercial. Exportar exige `site.inscricoes.exportar`. |
| Sem permissão institucional | 403 em todas as áreas sensíveis. |
| Sem login / token inventado | 401 (sondado no app real, seção 7). |

O **mentorado comum** não tem o Painel Administrativo e não chega às rotas.

### Fluxo editorial e concorrência

- Ciclo testado: criar → rascunho → prévia assinada → revisão → aprovação por outra pessoa → publicar → editar o
  publicado (o público continua com o retrato congelado) → republicar → retirar → histórico.
- **Retirada medida nesta etapa:** o caso sumiu da página (404) e da landing em **663 ms**. Voltar ao ar exigiu
  restaurar → enviar → **aprovação do Revisor** (a Editora recebeu 403) → publicar.
- **Concorrência:**
  - aprovar ou publicar uma versão que mudou desde que a tela abriu → **409 `VERSAO_DESATUALIZADA`**;
  - corrida de duas publicações coberta em `site-institucional-pg.test.js`.

### Núcleo → estudos de caso (dados sintéticos)

| Situação | Resultado |
|---|---|
| Períodos equivalentes | comparável |
| Mês faltando | incompleto |
| Divergência de fonte | divergente |
| Mudança de modelo | não comparável |
| Base zero | `sem_base` (nunca divide por zero) |
| Valor negativo | `inconsistente` |
| Sem autorização | não aprova |
| Autoaprovação | recusada |
| Publicação simultânea | uma vence |
| Retirada | 404 imediato |
| Atualizar o Núcleo depois | o caso não muda (retrato) |

O pacote público não leva a empresa de origem, os dados da autorização, os valores em reais (quando ocultos) nem
rascunhos. Isso vale para HTML, API, metadados e parâmetros de URL; as mídias públicas revalidam a cada acesso.

### Formulário interno

- As **17 perguntas** foram conferidas de novo com o Google Forms oficial.
- Cenários testados:
  - envio completo;
  - navegação entre etapas;
  - campos inválidos e envio incompleto;
  - duplicidade;
  - **dois restaurantes do mesmo dono** (aceito);
  - envios simultâneos e idempotência;
  - **reenvio duplicado não devolve o protocolo de outra pessoa** (corrigido em 481e714);
  - campo isca;
  - limite por IP;
  - protocolo;
  - registro na central;
  - não cria conta;
  - celular.
- **Em produção continua desligado.** `/aplicacao` redireciona ao Google Forms (sondado no app real).

### Central comercial

- Lista, kanban, filtros, perfil, histórico, CSV com neutralização de fórmulas, anonimização e retenção.
- A Visão Geral usa só números reais. **Clique na Hotmart ≠ venda.**
- Nenhuma mensagem real é enviada.

## 3. TV do Checklist

- **Por que o projeto de teste não tem o perfil de exibição:** as migrações 112–115 (papel `display_operator`)
  nunca foram aplicadas lá. Aplicá-las não estava autorizado.
- **O que foi feito:** a pilha real local foi montada com `createApp` + Postgres descartável com as migrações 112/113
  reais + "Supabase" local + conta **com o papel de exibição de verdade** + Chrome. A sessão fica no localStorage,
  como no supabase-js, e é ela que a landing usa para encaminhar.

**Novo `test/checklist-tv-landing-real-pg.test.js`** (landing ligada):

| Cenário | Sem a correção de sessão | Com a correção (4f9abbc) |
|---|---|---|
| Primeiro acesso sem sessão: `/` = landing; `/entrar` = login; F5 continua no login | ✔ | ✔ |
| Sessão persistida, `/` direto → `/entrar` → Checklist → Modo TV com pedidos | ✔ | ✔ |
| Atalhos `/?checklist` e `#/…` vão ao sistema (mesmo sem sessão) | ✔ | ✔ |
| F5 no Modo TV: fica em `/entrar`, área do Checklist, sem 2ª sessão | ✔ | ✔ |
| Reinício do navegador (localStorage fica) abrindo `/` | ✔ | ✔ |
| Desligada por muito tempo (contexto vencido no servidor) → reentra pela política normal | ✔ | ✔ |
| **Login do Supabase vencido** → login em `/entrar`, sem laço, sessão local apagada | ✖ **759 chamadas** a `/sessao/encerrar` | ✔ |
| Falha de rede e reconexão: não sai do Checklist, não apaga a sessão, volta a mostrar pedidos | ✔ | ✔ |

**Conclusão:** a landing não quebra a TV, mas **a correção de sessão precisa ir para produção antes da landing**.

As suítes reais de exibição já existentes (expiração do contexto, painel do Operador de Exibição, expediente 11h–04h,
duas abas) passaram a abrir `/` como uma TV de verdade (sessão no localStorage): **21/22**. A única falha (aviso
"sem empresa") falha igual na `main` 4726bfe, com a mesma asserção. É **preexistente confirmada**.

**Classificação:**

| Nível | Situação |
|---|---|
| Testado no navegador | sim |
| Testado com perfil de exibição | sim (ambiente local emulado, papel real) |
| Testado no equipamento físico | **não** |
| Homologação operacional | **pendente** |

Roteiro para a loja:
1. Abrir `/` na TV com a sessão existente → deve cair no Checklist.
2. Desligar da tomada por uma noite e ligar de novo.
3. Tirar o Wi-Fi por 2 minutos e devolver.
4. Conferir que o Modo TV continua.

Recomendo deixar o favorito da TV em `/entrar`: funciona com a landing ligada ou desligada.

## 4. Regressão contra a `main`

- **Mesma máquina e mesmo ambiente fictício:**
  - `main` 4726bfe: 6.554 ✔ / 19 ✖
  - branch (481e714): 6.565 ✔ / 20 ✖
- **A falha a mais:** `dashboard-executivo-periodo-misto.test.js`.
  - Rodei 8× isolada em cada lado: falha **8/8 na main e 8/8 na branch** (depende do relógio).
  - A branch não toca no Dashboard Executivo.
  - É **preexistente confirmada**, não por suposição.
- **As 19 restantes:** os mesmos arquivos e as mesmas falhas na main e na branch.
- **Frontend:** 2.186 ✔ / 0 ✖ (feature); 2.172 ✔ / 0 ✖ (correção).
- **Rodada final depois dos commits desta etapa:** branch 6.592 ✔ / 19 ✖ × main 6.554 ✔ / 19 ✖, com as falhas idênticas item a item (ver o adendo).
- **Conflitos:**
  - a branch só toca em arquivos novos (`site-*`, `siteInstitucional*`), na montagem de rotas em `app.js` e
    `administrativo.routes.js`, em `painelAdm*` (uma tela a mais), `index.html` (um CSS) e `conviteUsuario.js`
    (link `/entrar`);
  - nada em Financeiro v2, MOVA, Núcleo (só leitura via `perfil()`), Produtos/CMV, Fichas, Estoque, Checklist,
    Dashboard, Agenda ou Auth.

## 5. Correção de sessão (`fix/sessao-expirada-reentrada`, 4f9abbc + cf3078b)

- **Mesmo roteiro Playwright no projeto de teste, original × correção:**
  - troca obrigatória de senha: **1.877 → 0** chamadas, e a pessoa segue logada;
  - redefinição pelo admin: **2.461 → 1**;
  - definir a nova senha: **1.960 e expulso → 0**;
  - sessão revogada: 2 → 1;
  - duas abas, rede e 403: iguais nos dois;
  - os tokens dos outros aparelhos continuam invalidados.
- **Nenhum token inválido é mantido.**
- **Testes:** 10/10. Detalhes em `docs/correcao-sessao-expirada-reentrada.md` (na branch da correção).
- **Entrega independente:** 3 arquivos mais o teste, sem migração.

## 6. Revisão de segurança da superfície pública

App real em processo, `NODE_ENV=production`, flag ligada, `CSP_ENFORCE=true`. **32/32 sondas OK**
(`capturas/etapa-g/seguranca-superficie.json`).

**Cabeçalhos em todas as respostas:**
- CSP;
- `nosniff`;
- `Referrer-Policy: strict-origin-when-cross-origin`;
- `X-Frame-Options: DENY` + `frame-ancestors 'none'`;
- COOP;
- Permissions-Policy;
- HSTS;
- sem `X-Powered-By`.

**Cache:**
- landing: `no-cache`;
- prévia, API pública e formulário: `no-store`;
- caminhos privados: `noindex`.

**Sondas:**

| Alvo | Resultado |
|---|---|
| Rotas administrativas sem login ou com token inventado | 401 (conteúdos, inscrições, exportar, permissões) |
| Prévia sem assinatura ou forjada | 403 (também a prévia de caso) |
| Formulário interno em produção | fora do ar; `/aplicacao` → Google Forms |
| Protocolo por URL | 404 (sem enumeração) |
| Injeção | slug com `<script>` → 404; query com `<script>`/`onerror` não reflete; `Host`/`X-Forwarded-Host` forjados não viram link |
| Travessia | `.env`, `.git/config`, `package.json`, `..%2f`, `%2e%2e` → 404 sem vazar nada |
| Modelos crus `/site/*.html` | 301 → `/` |
| Corpo de 70 KB nas métricas | 413 |
| `DELETE`/`TRACE` | 404 |
| Limite de taxa das métricas | 429 a partir do 241º evento |

**CSP de produção em bloqueio no navegador** (landing, caso, formulário interno, tela do Painel), com conteúdo
sintético publicado: **0 violações, 0 erros de console**.

**Uploads:**
- o tipo vem dos bytes (WebP, JPEG, PNG);
- SVG, HTML e GIF disfarçados são recusados;
- poliglota (PNG + script) é aceito como PNG e servido como `image/png` com `nosniff` (não executa);
- JPEG malformado não trava;
- limite de 4.000 px e 5 MB.
- **Corrigido:** a miniatura agora é servida com o tipo dela mesma, não com o do original (6e6e374). Há testes novos.

**Mídia:**
- privada, arquivada ou demonstrativa → 404 no modo público;
- a pública revalida a cada acesso (ETag), então a retirada vale na hora.

**Risco aceito: link de prévia.** É reutilizável por 15 minutos por quem o tiver. Ele é `no-store` e `noindex`, e o
Referrer-Policy não vaza o token para outros sites. **Não envie o link de prévia por canais abertos.**

**Várias instâncias:** o cache do pacote publicado é limpo na hora na instância que publicou. Se o serviço um dia
rodar com várias instâncias, as outras levam até 30 s para refletir.

## 7. Revisão visual final

- **Modo público, sem conteúdo aprovado:** a página fica equilibrada, com hero, metodologia, tecnologia, jornada,
  FAQ, CTA final e rodapé. Sem buracos, sem âncoras quebradas, **sem rolagem horizontal e sem erros nas 6
  resoluções**. Capturas em `capturas/etapa-g/publico/`.
- **Página de caso sintético (360 e 1920):** sem quebras. Capturas em `capturas/etapa-g/caso/`.
- **Favicon:** só o wordmark, sem a coroa.
- **Imagem de compartilhamento (`og:image`):** não existe arte aprovada. Não inventei uma (pendência 10).
- **Para decidir:** o bloco "Muito além de uma mentoria" usa **telas ilustrativas com números de exemplo**, com o
  aviso "Todos os itens abaixo usam dados fictícios". Foi aprovado nas Etapas B/C como ilustração. Se a regra "nada
  fictício no público" valer também para ilustração rotulada, troque por capturas reais anonimizadas antes de publicar.

## 8. Desempenho (laboratório)

Localhost, Chrome headless, mediana de 3 execuções, cache desligado. Móvel = 390×844, CPU 4× mais lenta, 4G lenta.
**Não são dados de campo:** depois da publicação, conferir com usuários reais (CrUX/RUM).

| Página | LCP móvel | LCP desktop | CLS | Maior interação | Peso | Requisições | Erros |
|---|---|---|---|---|---|---|---|
| Landing pública (sem conteúdo) | **1,22 s** | 0,42 s | 0 | 24–32 ms | **172 KB** | 10 | 0 |
| Landing com conteúdo sintético (prévia) | 1,33 s | 0,58 s | 0 | 24–40 ms | 178 KB | 10 | 0 |
| Caso sintético | 1,08 s | 0,50 s | 0 | — | 161 KB | 8 | 0 |
| Formulário interno | 0,88 s | 0,46 s | 0,001 | — | 150 KB | 8 | 0 |

- **Referência:** antes da otimização, 1,96 s e 202 KB; depois (Etapa C), 1,22 s e 172 KB. **Mantido.**
- **Por resolução** (landing pública, sem limitação de rede): LCP entre 384 ms (390×844) e 456 ms (1920×1080), CLS 0,
  172 KB, 10 requisições, 0 erros nas 6.
- **Acessibilidade:** `siteAcessibilidade.test.js` verde (auditor automático nos modos público e prévia, um único h1
  sem saltos de título, idioma, aviso de nova aba para leitor de tela, contraste 4,5:1 do texto secundário e do botão
  principal, nenhum script inline ou de CDN). Não substitui um teste com leitor de tela real.

## 9. Plano de publicação (não executado; cada passo exige sua autorização)

1. **Correção de sessão primeiro**, sozinha: PR dos 3 arquivos mais o teste → deploy normal → conferir o primeiro
   acesso de uma conta nova e a TV da loja.
2. **Atualizar a feature** com a `main` (rebase/merge local) e rodar de novo as suítes e a sonda de segurança.
3. **Banco:**
   - backup/snapshot de produção;
   - aplicar a **175** (e a 162, se o Núcleo ainda não a tiver em produção — conferir no registro);
   - conferir as tabelas, o RLS e os grants.
   - A 175 só cria objetos novos: o backend atual ignora as tabelas, e o novo backend sem a 175 responde 503 só no
     módulo do site.
4. **Deploy do app com `SITE_PUBLICO_ATIVO` ausente**: "/" continua o sistema exatamente como hoje. O Painel ganha a
   tela "Site Institucional" (só para quem recebeu a permissão).
5. Conceder as permissões e cadastrar e aprovar o conteúdo real (seção 12).
6. **Ativação controlada:**
   - `APP_URL_PUBLICA` com o domínio definitivo;
   - `SITE_PUBLICO_ATIVO=1`;
   - conferir `/`, `/entrar`, a TV, os QR das fichas (`?ficha`), `#/painel-adm`, o sitemap e o robots.
7. **Não ligar automaticamente:** formulário interno, Hotmart e casos reais. Cada um precisa de aprovação própria.
8. **Monitoramento nas primeiras 48 h:**
   - erros 4xx/5xx em `/`, `/entrar` e `/api/publico/site/*`;
   - volume de `/sessao/encerrar` (precisa ficar baixo);
   - o 429 das métricas;
   - a CSP em Report-Only.

**Rollback:**
- **Landing:** remover `SITE_PUBLICO_ATIVO` e reiniciar. É imediato, sem deploy, e "/" volta a ser o sistema.
- **App:** deploy anterior no Render.
- **Banco:** `175_rollback.sql`, só se necessário e com backup, porque apaga os dados `site_*`.
- **Correção de sessão:** reverter o commit (sem migração).

## 10. Commits desta etapa (locais, sem push)

| Commit | O quê |
|---|---|
| `487bd1b` | migration renumerada para 175 |
| `481e714` | estabilização: flag da landing, duplicidade sem protocolo alheio, cache de mídia, 409 por versão, casos sem divisão por zero |
| `60be708` | TV do Checklist com a landing + stubs fiéis nas suítes reais de exibição |
| `6e6e374` | tipo da miniatura + testes de upload + servidor local de modo público |
| `cf3078b` | (branch da correção) testes adicionais e documento |

## 11. Riscos

- Publicar a landing **antes** da correção de sessão expõe a TV ao laço de logout quando o login dela vencer.
- Sem a 175 aplicada no projeto de teste, o Site Institucional não foi exercitado com o Auth e o Storage reais do
  Supabase. A cobertura dele é local, com o mesmo SQL e o mesmo router.
- A TV ainda não foi testada no aparelho físico.
- As fontes continuam no Google Fonts (dependência externa).
- A escala da central é em memória até cerca de 5 mil inscrições.

## 12. Pendências institucionais

**Obrigatórias antes de publicar:**
1. Domínio definitivo (`APP_URL_PUBLICA`).
2. Quem recebe cada permissão do Site Institucional.
3. Decisão sobre as telas ilustrativas rotuladas como "dados fictícios" (seção 7).
4. Teste da TV no aparelho da loja.

**Necessárias só para a seção correspondente** (sem conteúdo aprovado, a seção fica fora do ar):

| Pendência | Seção |
|---|---|
| 5. História oficial, marcos e fundadores (textos e fotos autorizados) | História / Fundadores |
| 6. Casos reais: mentorados, termo de autorização, aprovador | Resultados / `/casos` |
| 7. Depoimentos autorizados | Depoimentos |
| 8. Registros do iFood Move e outros eventos | Eventos |
| 9. Como a mentoria trabalha cada fase | Metodologia (hoje com as descrições da Hotmart) |
| 10. Imagem de compartilhamento (1200×630) e favicon definitivo | SEO / redes |
| 11. Política de privacidade definitiva | Formulário interno |
| 12. Oferta vigente e condições aprovadas | Botão da Hotmart |

## Adendo — rodada final das suítes

Rodada de 02/12, depois de todos os commits desta etapa. Mesma máquina e mesmo ambiente fictício (sem `.env`), com
`--experimental-vm-modules` como no runner oficial `scripts/rodarTestes.mjs`. Branch e `main` rodaram em sequência.

| | Testes ✔ | Testes ✖ |
|---|---|---|
| `main` 4726bfe | 6.554 | 19 |
| branch (6e6e374) | **6.592** | **19** |
| frontend (branch) | 2.186 | 0 |

**Comparação item a item:** as 14 entradas de falha (19 testes) são **idênticas** nos dois lados. Nenhuma falha é
exclusiva da branch, e a branch soma 38 testes que passam.

`dashboard-executivo-periodo-misto` (depende do relógio) passou nos dois lados hoje. Ontem falhou 8/8 nos dois.

**Ressalva de método:** uma primeira rodada de hoje, feita sem `--experimental-vm-modules`, teve 28 falhas porque 15
arquivos nem carregaram (`node:vm` sem `SourceTextModule`). Foi descartada por usar um ambiente diferente do oficial.

**Suítes reais com Postgres local e Chrome (fora da rodada acima, que as pula sem banco):**
- exibição: 21/22, com 1 falha preexistente igual na `main`;
- TV com a landing: 8/8 com a correção de sessão.
