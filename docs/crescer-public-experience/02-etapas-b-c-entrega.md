# Crescer com Delivery Experience 1.0 — Etapas B/C: design system e landing

Data: 01/12/2026 · Branch local `feat/crescer-public-experience` (worktree `C:\dev\crescer-public`) · sem push, merge,
deploy ou migração. Referência técnica: `01-auditoria-arquitetura.md`.

## 1. Ambiente de homologação (local)

| Endereço | O que é |
|---|---|
| `http://localhost:4310/` | Prévia completa: backend do worktree, Supabase **de teste**, `NODE_ENV=development`. Mostra as marcações "a confirmar". |
| `http://localhost:4310/entrar` | O sistema atual (login), servido pelo mesmo `index.html`. |
| `http://localhost:4312/` | Como a produção entregaria (modo público): sem marcações e sem as seções que ainda não têm conteúdo aprovado. |

Para subir de novo: no Claude, inicie o preview `crescer-public-site` (.claude/launch.json). Para o modo público, rode
`node scripts/site-publico-local.mjs` em `C:\dev\crescer-public\backend`.

## 2. Estratégia visual

- **Red Noir com a identidade oficial:** `#050505` (fundo), `#110708` (vinho), `#D81324` (CTA), `#F42433` (luz),
  `#AE0D1A` (profundidade), `#F5F5F5` (texto), `#A1A1AA` (texto secundário). O texto de apoio usa `#8A8A93`, porque o
  `#71717A` dava 4,2:1 no preto e ficava abaixo do AA.
- **Assinatura:** a **linha de luz vermelha do logotipo oficial** virou o "horizonte do crescimento". Ela se acende
  no hero (único momento orquestrado de entrada), vira o anel que percorre as quatro fases da metodologia conforme a
  rolagem, o fio de progresso na borda esquerda, a linha da jornada, o horizonte onde o botão do CTA final pousa e o
  rodapé.
- **Tipografia:** Manrope 800 nos títulos, com espaçamento negativo e escala de 2,4 a 6,4 rem; Inter no texto.
- **Símbolo:** a coroa + "C" foi recortada do logotipo oficial (`site/img/marca-96.jpg`, 3,8 KB; `marca-600.jpg`, 38 KB)
  e misturada ao fundo por `mix-blend-mode: screen`. O wordmark é o mesmo do sistema, em CSS.
- **Composição própria por seção:**
  - Editorial com linha do tempo (história).
  - Painel vinho com gráfico interativo (resultados).
  - Diagrama orbital fixo na tela com fases em rolagem (metodologia).
  - Filme horizontal em tela cheia (eventos).
  - Bento com mini-demonstrações (tecnologia).
  - Citação editorial com vídeo (depoimentos).
  - Trilho de passos (jornada).
  - Duas colunas com sanfona (FAQ).
  - Horizonte (CTA final).
  - Palavra gigante vazada (rodapé).
- **Da referência,** ficou a linguagem: glass, shiny CTA, bento, grão e brilho ambiente. Ficaram de fora Tailwind,
  Iconify e scripts por CDN (ícones em SVG inline), além de estrelas, faixa de logos e tabela de preços.

## 3. O que foi feito

- **Landing com 11 seções:** hero, história, Crescer Stories, metodologia em 4 fases, eventos, ecossistema,
  depoimentos, jornada, perguntas, CTA final e rodapé.
- **Navbar flutuante translúcida:** "Entrar" fica sempre visível, inclusive a 360 px. "Seja mentorado" some a 560 px
  ou menos e fica no menu. O menu do celular é acessível: `aria-expanded`, foco no primeiro link, Esc fecha e devolve
  o foco.
- **CTAs:** todos os CTAs principais (5) vão para o **Google Forms oficial**, com as 17 perguntas inalteradas, em nova
  aba com `rel=noopener` e aviso para leitor de tela.
- **Hotmart:** em `site/config.js` (`habilitado: false`). Se ligado, aparece só um link para a página oficial, nunca
  preço, parcelas ou garantia. O teste garante que "R$ 3.000", "310,27" e "garantia de 15" não aparecem.
- **Metodologia:** usa as **4 fases da Hotmart** com as descrições oficiais da oferta citadas e a fonte informada. As
  explicações de cada fase ficam como "a confirmar". Gestão financeira, inteligência de negócios, tecnologia e
  acompanhamento aparecem só como "o que sustenta o crescimento".
- **Crescer Stories:**
  - Componentes prontos: abas de casos, contexto (segmento, período, desafio, método de comparação), gráfico SVG
    antes × depois com marco de entrada e três indicadores (faturamento, taxas e despesas).
  - Indicadores com média do período, variação e contador animado, mais uma tabela equivalente para leitor de tela.
  - Os dois casos são **fictícios e rotulados**. Nada lê o Núcleo Mentorados.
- **Ecossistema:**
  - Bento com 10 módulos e dados fictícios rotulados, com status Disponível, Disponibilidade restrita ou Em implantação
    (MOVA).
  - Aviso: "os módulos incluídos em cada mentoria são confirmados pela equipe comercial".
- **Depoimentos:** vídeo carregado só no clique, sem autoplay, com legenda (`track`) quando houver. Sem material, o
  botão fica desabilitado e diz por quê.
- **Eventos de medição** (`crescer:evento` no navegador, nada é enviado): visualização da página, profundidade de
  rolagem 25/50/75/100, cliques em "Quero crescer", "Entrar" e Hotmart, visualização de estudo de caso e reprodução
  de vídeo.
- **Movimento:**
  - Uma entrada orquestrada no hero; gráficos, barras e contadores só quando ficam visíveis; brilho que segue o
    cursor no bento (só com mouse).
  - `prefers-reduced-motion` desliga tudo, e no celular a poeira e a borda girando ficam desligadas.

## 4. Rotas e arquivos

**Rotas** (`backend/src/modules/site-publico/sitePublico.js`, montado em `app.js` antes do `express.static`):

| Rota | Comportamento |
|---|---|
| `GET /` | Landing montada no servidor. No **modo público** (padrão, inclusive sem `NODE_ENV`), o servidor **remove** todo bloco `<!-- pendente:inicio/fim -->`. No **modo prévia** (só com `NODE_ENV=development/test` ou `SITE_PREVIA=1`), mantém as marcações e envia `noindex`. |
| `GET /entrar` | `frontend/index.html` **byte a byte**, `no-cache`, `noindex`. A query é preservada. |
| `/site/landing.html`, `/site/` | 301 → `/` (o modelo cru nunca sai pelo static). |
| `GET /robots.txt` | Bloqueia só `/api/` e `/internal/`. **Não** bloqueia páginas com noindex, senão o rastreador não leria o cabeçalho. Declara o sitemap só com domínio confirmado. |
| `GET /sitemap.xml` | Só no modo público **e** com `APP_URL_PUBLICA`; senão 404. |
| `X-Robots-Tag: noindex, nofollow` | `/entrar`, `/index.html`, `/convite-usuario.html`, `/notificacoes/*`, `/financeiro-v2*`, `/api/*`, `/internal/*`, `/health*`. |

Canonical, `og:url` e `og:image` absolutos só saem com `APP_URL_PUBLICA` (domínio nunca inventado). O noindex não é
segurança: a API segue protegida por `requireAuth`, sem nenhuma mudança.

**Arquivos criados:**
- `frontend/site/landing.html`, `site.css`, `site.js`, `config.js`, `encaminhamento.js`, `img/marca-96.jpg`,
  `img/marca-600.jpg`
- `backend/src/modules/site-publico/sitePublico.js`
- Testes: `backend/test/site-publico.test.js`, `frontend/test/siteEncaminhamento.test.js`,
  `frontend/test/siteAcessibilidade.test.js`

**Arquivos modificados:** `backend/src/app.js` (+4 linhas: import e montagem) e `frontend/src/conviteUsuario.js` (o
link "Entrar" após aceitar o convite vai para `/entrar`).

**Nenhum outro arquivo do sistema foi tocado:** autenticação, sessão, permissões, módulos, banco e migrations seguem
iguais.

## 5. Sessões e links que apontam para "/"

`encaminhamento.js` roda no `<head>`, síncrono e antes da pintura (arquivo externo, compatível com a CSP). A chave no
localStorage **não é tratada como prova**: ela só decide mandar ao sistema, que valida no servidor como sempre.

1. `?site` → fica na landing, mesmo logado.
2. `?ficha=` (QR **impresso** das fichas técnicas), `?setor=` (atalhos do Financeiro v2) e `?checklist=` → vão
   **sempre** a `/entrar`, com a query e o fragmento intactos.
3. Sessão do Supabase com formato válido (JWT com 3 partes, refresh token e `user.id`) → `/entrar`.
4. Qualquer outro caso → landing.

**Verificado no navegador** (Supabase de teste):

| Cenário | Resultado |
|---|---|
| Sem sessão | Landing. |
| Sessão corrompida | Landing. |
| Sessão inválida/revogada (token recusado) | `/entrar` → servidor responde 401 → login → a sessão guardada é **apagada** → a próxima visita a `/` mostra a landing. **Sem laço.** |
| Sessão expirada (access vencido, refresh recusado) | `/entrar` → login → sessão apagada. |
| `?site` com sessão | Landing. |
| QR de ficha sem login | `/entrar`, e o pedido da ficha fica guardado para depois do login (comportamento de antes). |
| `?setor=operacional` | `/entrar`. |
| Botão Entrar | `/entrar` com o login intacto (captura em `capturas/sistema/`). |
| Convite | `/convite-usuario.html` carrega sem erros e com noindex. |

**TV do Checklist:** a TV abre `/` com a sessão persistida (refresh token). Pela regra 3, vai direto ao sistema, inclusive
com o access token vencido após dias desligada (coberto por teste). Se a sessão de 8 h do perfil de exibição tiver
caído, o sistema mostra o mesmo login de antes.

**Links mapeados para "/":**

| Link | Tratamento |
|---|---|
| `financeiro-v2/index.html` (`/?setor=operacional`, `/?setor=escolher`) | Regra 2. |
| `financeiro-v2/ativacao.html` e `corporativo.html` (`/`) | Usuário logado → regra 3. |
| `financeiro-v2/entrar.js` | Homologação sintética, que já tem sessão; regra 3. |
| QR das fichas (`/?ficha=`) | Regra 2. |
| Convite aceito | Alterado para `/entrar`. |

Os e-mails e notificações usam `/convite-usuario.html` e `/notificacoes/*`, que não passam por `/`.

## 6. Testes e medições

| Conjunto | Resultado |
|---|---|
| Novos testes da landing (rotas, modos, SEO, encaminhamento, acessibilidade e contraste) | **46/46** |
| Frontend completo (`frontend/test/*.test.js`) | **2.174 passaram, 0 falhas** (33 ignorados) |
| Backend completo (env fictício, `test/*.test.js`) | **6.577 passaram, 19 falhas, 1 cancelado** |
| Testes que sobem o Express inteiro (cabeçalhos de segurança/CSP, health, uploads, isolamento) | **19/19** |

As 19 falhas do backend são **todas anteriores a esta branch ou de ambiente**:
- Central de conversas e visão (não lidas)
- Timeout do checklist-operacional-service
- Numeração das migrations 088/103
- "Distribuições recompõem mês"
- `selecionarPerfil` (Fase C)
- DT-02, por causa do `test/financeiro-v2/limpeza/filho-falha.mjs` de 8439a93, já na main
- whatsapp-retry, por falta do `node_modules` do gateway no worktree

**Capturas** (`capturas/`, fora do Git):
- `previa/` e `publico/`: as 6 resoluções (360×800, 390×844, 768×1024, 1366×768, 1440×900 e 1920×1080), cada seção e
  a página inteira.
- `movimento-reduzido/`.
- `sistema/`: login e convite em desktop e celular.

Em todas as resoluções: **sem erros de console e sem rolagem horizontal**.

**Desempenho** (modo público, localhost, 3 execuções, mediana):

| Perfil | LCP | FCP | CLS | Maior interação | Transferido |
|---|---|---|---|---|---|
| Celular 390×844, CPU 4× mais lenta, 4G lento (150 ms, 1,6 Mbps) | **1,96 s** | 1,61 s | **0,000** | **32 ms** | 202 KB |
| Desktop 1440×900 | **0,49 s** | 0,49 s | **0,029** | **40 ms** | 202 KB |

Limites da medição:
- É no localhost, com a rede simulada. As fontes vêm do Google Fonts real; o servidor é local, sem a latência do Render.
- A "maior interação" é a duração do evento ao abrir FAQ, trocar indicador e clicar em blocos. É a base do INP, não o
  INP de campo. Os números de campo só existem após a publicação.

**Acessibilidade:**
- O auditor do projeto não encontrou problemas nos dois modos.
- Um único h1 e nenhum salto de nível de título.
- Link para pular ao conteúdo e foco visível.
- Abas com setas, Home e End.
- Contraste AA verificado por teste.
- Nenhum script inline nem handler inline (compatível com CSP em modo de bloqueio).

## 7. Achados e limitações

- **Achado anterior à branch, fora do escopo:** com uma sessão inválida guardada, o sistema chama
  `POST /api/v1/sessao/encerrar` **69 vezes seguidas**. O `logout()` recebe 401, o 401 dispara `app:sessao-expirada`,
  que chama `logout()` de novo. Medido abrindo `/entrar` diretamente; acontecia igual quando o sistema estava em `/`.
  Não foi corrigido para não mexer na autenticação. Sugestão: um guarda de reentrada no `logout()`.
- **Login real e troca obrigatória de senha não foram exercitados com uma conta:** criar conta no projeto de teste
  exige sua autorização. A tela é servida pelo mesmo arquivo, sem nenhuma alteração (teste compara byte a byte), e o
  caminho de boot é o mesmo.
- **Recuperação de senha:** continua inexistente (ver auditoria); a landing não promete esse fluxo.
- **Fontes:** vêm do Google Fonts (já permitido pela CSP). Auto-hospedar fica como melhoria.
- **Capturas do painel do Claude:** o painel embutido às vezes registra a tela durante a animação de entrada. As
  evidências oficiais são as do Playwright.
- **Modo público local:** `backend/scripts/site-publico-local.mjs` (só o router público + o static, sem env nem
  banco).

## 8. Conteúdo pendente (marcado "a confirmar" na prévia, removido no modo público)

1. História oficial, propósito e marcos com datas (linha do tempo com 5 marcos).
2. Fundadores: nomes, papéis, texto e foto oficial.
3. Registros do iFood Move e de outros eventos (fotos e vídeos autorizados, e natureza da participação).
4. Como a mentoria trabalha cada uma das 4 fases.
5. Casos autorizados com números, período, fonte e termo de autorização (substituem os 2 fictícios).
6. Depoimentos escritos e em vídeo, com autorização.
7. Processo comercial: as etapas 2 a 4 da jornada foram escritas a partir do texto do formulário e precisam de
   confirmação.
8. Política comercial: plataforma inclusa? valor e condições? Hotmart ligada?
9. Política de privacidade (link do rodapé).
10. Validação da tabela de disponibilidade dos módulos.
11. Domínio definitivo (`APP_URL_PUBLICA`) para canonical, Open Graph e sitemap.

## 9. Próximas etapas recomendadas

1. **Homologação visual por vocês** nos endereços do §1, com a lista de ajustes.
2. **Teste com login real:** você entra em `/entrar` no ambiente local, ou autoriza uma conta descartável no projeto de
   teste. Validar também a troca obrigatória de senha e a TV do Checklist no aparelho real.
3. **Etapa D:** estudos de caso a partir de conteúdo aprovado (arquivo editorial versionado) e página individual
   `/casos/:slug`.
4. **Etapa E**, depois de validar o processo comercial: formulário próprio ou manter o Google Forms.
5. **Etapa F:** aba Site Institucional, analytics com consentimento e corrigir o laço do `logout()`.
6. **Publicação** (só com aprovação): push, PR, configurar `APP_URL_PUBLICA` e conferir o modo público no Render.
