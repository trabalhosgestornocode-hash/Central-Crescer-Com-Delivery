# Crescer com Delivery Experience 1.0 — Etapa A: auditoria e arquitetura

Data: 01/12/2026 · Branch: `feat/crescer-public-experience` (worktree `C:\dev\crescer-public`, base `main` 4726bfe).
Nada publicado, nenhum dado ou schema de produção tocado.

## 1. Arquitetura atual (o que existe de verdade)

| Item | Estado real |
|---|---|
| Hospedagem | Render, **serviço único** `subway-saci`: o backend Express serve a API **e** o frontend estático (`render.yaml`). |
| Frontend | SPA em **JavaScript puro com ES modules**, sem bundler, sem framework, sem build. `frontend/index.html` contém todas as telas (login, troca de senha, seleção de perfil/empresa/setor, app, painel ADM) e `src/app.js` decide qual mostrar. |
| Roteamento | **Não há rotas por URL**: a navegação interna é estado em memória (`router.js`, `irPara`). Tudo acontece em `/`. Páginas avulsas: `/convite-usuario.html`, `/notificacoes/*.html`, `/financeiro-v2/`. |
| Servir estático | `express.static(frontend/)` em `backend/src/app.js`; `.js/.html` com `Cache-Control: no-cache`; CSS versionado por `?v=`. |
| Dependências do frontend | Google Fonts (Inter + Archivo Black), Chart.js e supabase-js **via CDN jsdelivr**. Nenhum npm no frontend. |
| Segurança HTTP | `helmet` com CSP montada em `config/seguranca.js` (Report-Only até `CSP_ENFORCE=true`): `script-src` sem `unsafe-inline`, `style-src` com Google Fonts, `font-src` gstatic, `img-src https:`, `frame-ancestors 'none'`. |
| Rate limit | `shared/rateLimit.js`: janela deslizante em memória, por conta ou por IP (`req.ip` respeitando `trust proxy`). Já usado em rota **pública** (`/api/publico/notificacoes`, 40 req/10 min por IP), que é o modelo para o endpoint de inscrição. |
| Auditoria | `shared/auditoria.js` → `plataforma_auditoria`. |

## 2. Rotas públicas × privadas

| Rota | Tipo | Observação |
|---|---|---|
| `/` | pública (shell) | SPA inteira; a proteção real está na API. |
| `/api/config` | pública | URL e chave **anon** do Supabase (pública por design). |
| `/health`, `/health/mova` | pública | Estado do serviço, sem dados de negócio. |
| `/api/publico/notificacoes/*` | pública, POST + rate limit por IP | Titular sem conta. |
| `/convite-usuario.html` | pública | Aceite de convite (token no fragmento). |
| `/internal/*` | servidor-servidor (HMAC) | MOVA/Gateway; nunca JWT. |
| `/api/v1/*` | **privada** | `requireAuth` (JWT Supabase) + limite global por conta. |

Não existe `robots.txt`, `sitemap.xml`, `noindex` nem `X-Robots-Tag` em lugar nenhum: hoje o login e as páginas internas são indexáveis.

## 3. Login, sessão e senha

- **Login:** e-mail + senha no `#login-form` → `sessao.login()` → Supabase Auth (`signInWithPassword`). Depois `encaminhar()` decide entre troca de senha, perfil, empresa, setor, app ou painel ADM.
- **Sessão:** supabase-js com `persistSession: true` → token em **localStorage** (chave `sb-<ref>-auth-token`), renovação automática. O contexto empresa/unidade fica em `sessionStorage` e é revalidado no servidor a cada boot.
- **Boot:** splash `#boot-loading` → `restaurarSessao()` → `encaminhar()` ou `mostrarLogin()`. Usuário já logado que abre `/` vai direto para dentro do sistema.
- **Logout:** `scope: "local"` (não derruba outros dispositivos), sem navegação: a tela de login aparece no mesmo lugar.
- **Recuperação de senha:** **não existe fluxo self-service** ("esqueci minha senha"). Existem só (a) a troca obrigatória no primeiro acesso (`#senha-screen`), (b) a troca em Configurações → Minha senha e (c) redefinição pelo administrador. Fica registrado como lacuna, **fora do escopo** (o pedido proíbe reescrever a autenticação). A landing não promete esse fluxo.
- **Perfil de exibição (TV do Checklist):** é um computador que abre `/` e entra direto pela sessão persistida. **Qualquer mudança em `/` precisa preservar esse caminho.**

## 4. Identidade visual disponível

- **Logotipo oficial:** `assets/logo-crescercomdeliverylogin.png` (coroa vermelha sobre um "C" branco/vermelho, wordmark "Crescer com Delivery" e linha de luz vermelha, fundo preto) e `assets/logo-crescer-central.jpeg` (só o wordmark). O wordmark já é reproduzido em CSS puro (`.cd-marca` em `styles.css`), nítido em qualquer tamanho.
- **Cores da marca** (`styles.css :root`): `#D81324` (vermelho principal), `#F42433` (vermelho vivo), `#AE0D1A`, e vinhos `#3a070c`/`#24060a`/`#150407`. A tela de login já é escura com glow e partículas (`loginFx.js`).
- **Conclusão:** a direção Red Noir **é a própria marca**. A paleta preliminar será ajustada para a oficial: Accent Red `#F42433` (realces) e `#D81324` (superfícies e CTAs), com Deep Black `#050505`, Dark Wine `#110708`, Ice White `#F5F5F5` e Muted Gray `#A1A1AA`.
- **Fotografias, vídeos, fundadores, eventos (iFood Move):** **nenhum material no repositório.** Precisam ser enviados e autorizados.

## 5. Núcleo Mentorados (fonte futura dos estudos de caso)

- Aba do Painel Administrativo (`nucleoMentorados*.js`, `nucleoApresentacao*.js`), backend em `/api/v1/administrativo/nucleo-mentorados` (requer painel administrativo + MFA dormente + rate limit).
- Tabelas (migração 162): `mentoria_participantes`, `mentoria_historico_mensal`, `mentoria_importacoes`, `mentoria_registros`, `mentoria_escolhas_fonte`, `mentoria_apresentacoes` (versões imutáveis). Todas com RLS ligado **sem policy** e sem grant para `anon`/`authenticated`.
- **Decisão:** a landing **nunca** lê essas tabelas nem esses endpoints. Os estudos de caso públicos serão uma **camada própria** (`site_casos`, com estados rascunho → revisão → publicado → arquivado), preenchida por cópia **aprovada** de números já consolidados. Nada vira público automaticamente. A tabela só é criada quando a Etapa D/F for aprovada.

## 6. Hotmart e formulário atual (extraídos em 01/12 das páginas públicas)

**Hotmart:** produto "Crescer Com Delivery" (slug `desafio-crescer-com-delivery-turma-2`, código `Y87625328Y`), autor Caio José Almeida Silva ("8 anos Hotmarter").
- Preço exibido: **R$ 3.000,00**, ou 12× de R$ 310,27 no cartão. Garantia de **15 dias**.
- Descrição: "especialista em criar um delivery do zero e que hoje fatura mais de 1 milhão de reais por ano". Método de vendas em **4 fases**: Atração, Engajamento, Conversão e Retenção.
- Checkout oficial: `https://pay.hotmart.com/Y87625328Y` (a página usa os parâmetros `sck`/`off` próprios dela).
- No repositório: **nenhuma integração, webhook ou credencial da Hotmart.** O CTA será só um link configurável, sem nenhum dado privado.

**Formulário atual (Google Forms, "Formulário de Aplicação/Diagnóstico de Crescimento"):** 17 perguntas, todas obrigatórias. Regra "1 formulário = 1 restaurante". Suporte (86) 99843-1113.
1. Nome · 2. DDD + WhatsApp · 3. E-mail · 4. Nome do restaurante · 5. Endereço completo · 6. Quantos restaurantes · 7. Quantos têm delivery · 8. Instagram
9. Logística (próprios / iFood / terceirizada / própria + terceirizada / não faz entrega)
10. Faturamento do delivery no mês passado · 11. Faturamento do salão no mês passado · 12. Funcionários
13. Canais (iFood + venda direta / iFood + 99Food + venda direta / só iFood / só venda direta / outros)
14. DRE e fluxo de caixa (sim / acompanho mas não batem / pela conta bancária / não tenho)
15. Prioridade nº 1: três blocos (Operação: CMV, estoque, processos… · Gestão: indicadores, DRE, fluxo… · Vendas: cardápio, conversão, marketing…)
16. Principal desafio · 17. Principal objetivo

**Leitura comercial:** o processo atual é **aplicação antes da compra** (qualifica e depois vende). Pela regra do item 16, o CTA principal ("Quero crescer") vai para o **formulário de inscrição**. A Hotmart aparece como CTA secundário, ligado/desligado por configuração (**decisão institucional pendente**).

**Proposta de formulário no site (menos coleta):** obrigatórios: nome, WhatsApp, e-mail, nome do restaurante, cidade/UF, número de unidades, faixa de faturamento mensal do delivery **por faixas** (em vez do valor exato), principal desafio. Opcionais: Instagram, logística, canais, DRE/fluxo, prioridade, objetivo, preferência de contato. Ficam de fora o endereço completo, o faturamento exato do salão e o número de funcionários (podem ir para a reunião de qualificação).

## 7. Leads e gestão de conteúdo

- **Não existe** infraestrutura de leads nem de CMS no repositório. O mais próximo é o padrão das rotas públicas do titular (rate limit por IP, só POST) e a auditoria.
- Proposta para as Etapas E/F (dependem de aprovação para criar migração):
  - `POST /api/publico/site/inscricoes`, fora do `requireAuth`: validação no servidor, honeypot + tempo mínimo de preenchimento, rate limit por IP, chave de idempotência contra envio duplicado, UTMs e origem gravados, **sem criar conta**.
  - Tabelas novas e isoladas (`site_inscricoes`, `site_conteudos`, `site_casos`) com RLS ligado e sem grant público, escritas só pelo backend.
  - Aba "Site Institucional" no Painel Administrativo, com permissão própria e os status de lead pedidos.
- Na primeira entrega o formulário **não envia nada de mentira**: ou funciona de verdade (Etapa E aprovada) ou mostra claramente o link do formulário oficial atual.

## 8. Ecossistema tecnológico: o que pode ser divulgado

| Capacidade | Estado real (memória do projeto + código) | Pode aparecer como |
|---|---|---|
| Dashboard Executivo / Operacional 2.0 | em produção | disponível |
| Financeiro v2 (lançamentos, conciliação iFood/99Food, DRE, extrato) | em produção para unidades ativadas | disponível |
| Central de Conferências / conciliação | em produção | disponível |
| Produtos / CMV 2.0 e fichas técnicas | em produção | disponível |
| Núcleo Mentorados 2.0 (evolução e apresentações) | em produção (uso interno da mentoria) | disponível para mentorados |
| Checklist operacional | em produção | disponível |
| Indicadores e metas (Bonificação, Performance) | em produção | disponível |
| Agente de IA (módulo `agente_ia`) | em produção por módulo | disponível |
| MOVA (assistente financeiro pelo WhatsApp) | em homologação ou parcial | "em implantação" |
| Integrações iFood (pedidos e financeiro) | em produção | disponível |

A validação final dessa tabela é **institucional** (o que se vende × o que existe).

## 9. Arquitetura proposta para a camada pública

```
/            → landing pública (frontend/site/index.html)      [NOVO]
/entrar      → o sistema atual (o mesmo frontend/index.html)    [NOVO alias]
/casos/:slug → estudo de caso publicado                         [Etapa D]
/privacidade → política de privacidade do site                  [Etapa E]
/robots.txt, /sitemap.xml                                       [NOVO]
```

- **Login intacto:** `/entrar` entrega o mesmo `index.html` sem nenhuma alteração. Os assets são absolutos (`/src/...`), e localStorage/sessão valem na mesma origem.
- **Usuário já logado ou TV de exibição em `/`:** um script externo mínimo no `<head>` da landing (compatível com a CSP) vê se existe a chave `sb-*-auth-token` no localStorage e faz `location.replace("/entrar")` **antes da pintura**. Assim quem já usa o sistema nunca cai na landing. Exceção explícita: `/?site` mostra a landing mesmo logado.
- **Links que voltam para `/`:** o redirecionamento acima já cobre quem está logado. Só o link "Entrar na Crescer com Delivery" do aceite de convite passa a apontar para `/entrar` (o usuário ainda não tem sessão nesse momento).
- **Indexação:** `X-Robots-Tag: noindex` em `/entrar`, `/convite-usuario.html`, `/notificacoes/*`, `/financeiro-v2/*` e `/api/*`; `robots.txt` com `Disallow` e sitemap só com as páginas públicas.
- **Stack da landing:** HTML semântico + CSS próprio + um módulo JS pequeno. **Sem Tailwind e sem Iconify por CDN** (ícones em SVG inline), sem Chart.js (gráficos em SVG/CSS). Fontes: **Manrope + Inter** pelo Google Fonts, que a CSP já permite (auto-hospedar fica como melhoria futura).
- **Isolamento:** pasta própria `frontend/site/` e CSS com prefixo próprio. Nenhum arquivo de módulo operacional é editado além do `app.js` do backend (duas rotas) e do link do convite.

## 10. Pendências institucionais (não serão inventadas)

1. Texto da história, fundadores, datas e marcos reais.
2. Fotos e vídeos oficiais (equipe, eventos, iFood Move) e autorização de uso.
3. Natureza da presença no iFood Move (participação, palestra, estande?) **sem** sugerir parceria.
4. Metodologia oficial da mentoria: as 4 fases de vendas da Hotmart × os 5 pilares de gestão propostos.
5. Mentorados que autorizam aparecer (nome, foto, números) e o termo de autorização.
6. Depoimentos reais (texto e vídeo).
7. Domínio público definitivo (para canonical, Open Graph e sitemap).
8. Política comercial: o site mostra preço e checkout da Hotmart ou só aplicação? Turma atual?
9. Texto da política de privacidade e do uso de dados das inscrições (LGPD), e o responsável.
10. Ferramenta de analytics (se houver) e o banner de consentimento.

## 11. Plano das próximas etapas

- **B/C (sem dependências):** design system público + landing completa e navegável em `/`, alias `/entrar`, redirecionamento de quem está logado, SEO técnico. Conteúdo pendente aparece como **marcação explícita "conteúdo a confirmar"** apenas no ambiente local, nunca como fato. Dados das demonstrações sintéticos e rotulados.
- **D:** modelo de estudo de caso e página individual, alimentados por arquivo de conteúdo aprovado.
- **E:** endpoint real de inscrição + migração isolada (**aplicação só com aprovação**).
- **F:** aba Site Institucional + eventos de analytics sem dados pessoais.
- **G:** homologação nas 6 resoluções, Lighthouse/CWV medidos, login, sessão, TV de exibição e regressão.
