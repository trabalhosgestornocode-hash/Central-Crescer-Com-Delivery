# Crescer com Delivery Experience 1.0 — Refinamento visual e etapas D, E e F

Data: 01–02/12/2026 · Worktree `C:\dev\crescer-public` · branch local `feat/crescer-public-experience`.

**Não houve:** push, merge, deploy, migração em produção, escrita em dados reais, envio de mensagem a lead nem ativação da
Hotmart. O formulário oficial (Google Forms) continua sendo o destino em produção.

## 1. Correção visual — sem o C com a coroa (commit 741ce4b)

- **Removido de toda a experiência pública:** navbar, hero, favicon, `og:image` e pré-carregamento. Os arquivos
  `frontend/site/img/marca-*.jpg` foram apagados. Um teste impede a volta do símbolo.
- **Ficou só o wordmark oficial:** em CSS, o mesmo do sistema; o favicon e o `og:image` usam
  `assets/logo-crescer-central.jpeg`, também só o wordmark.
- **Hero refeito sem o símbolo:** tipografia em largura total ("Não basta vender mais." / "É preciso crescer.", uma
  linha cada no desktop) sobre o horizonte de luz vermelha.
- A 360 px o wordmark continua visível (reduzido).
- **Nenhum asset do sistema dos mentorados foi alterado.**

## 2. Homologação da autenticação (projeto de TESTE `wiqqsxnysbzhcrzrrean`; produção não tocada)

**Conta descartável:** criada pelo `backend/scripts/homologacao/conta-descartavel.mjs`.
- O script recusa qualquer projeto que não seja o de teste.
- Senhas geradas na hora e gravadas só num arquivo local temporário, fora do repositório.
- Criou: 2 empresas de teste, 1 unidade cada, conta principal com senha provisória e acesso ao Painel, conta convidada
  e um convite real.

| Cenário | Resultado |
|---|---|
| Login real | ✅ e-mail e senha no `/entrar` |
| Troca obrigatória de senha | ✅ tela exibida e senha trocada (ver o achado no §3) |
| Seleção de empresa | ✅ 2 empresas + "Acessar Painel Administrativo" |
| Sessão ativa em `/` | ✅ vai para `/entrar` |
| `/?site` com sessão | ✅ landing |
| `?setor=escolher` (atalho do Financeiro) | ✅ sistema |
| QR da ficha `?ficha=` com sessão | ✅ sistema, com o pedido da ficha guardado |
| Favorito `#/painel-adm/nucleo-mentorados` e `#/painel-adm/site-institucional` | ✅ abre o Painel direto na tela (regra nova: `#/…` sempre vai ao sistema) |
| Logout | ✅ 1 chamada de encerramento, sessão apagada; `/` volta a mostrar a landing |
| Sessão revogada (signOut global pelo Admin API) | ✅ `/` → `/entrar` → login, sessão apagada (com o laço do §3: 70 chamadas) |
| Sessão expirada/inválida | ✅ (entrega anterior) |
| Convite | ✅ link no formato do e-mail do Supabase → criar senha → convite consumido → "Entrar" leva a `/entrar` → entra na empresa do convite. Nenhum e-mail enviado. |
| TV do Checklist | ⚠️ o papel `display_operator` (migrações 112–115) não existe no banco de teste; não deu para criar uma conta de exibição real. O encaminhamento da TV é o mesmo de qualquer sessão persistida (validado com a conta real e por teste). Falta validar no aparelho. |

**Remoção:** concluída. A conferência no banco de teste deu 0 contas, 0 perfis, 0 vínculos, 0 acessos ao Painel,
0 empresas, 0 unidades e 0 convites. O convite saiu em cascata com a empresa: o service role não apaga
`usuarios_convites` diretamente, por desenho. A chave temporária de convite também foi apagada.

## 3. Diagnóstico: as chamadas repetidas de encerramento de sessão

**Causa raiz** (`frontend/src/app.js:1104` e `frontend/src/sessao.js`):

1. Toda resposta 401 dispara `app:sessao-expirada`.
2. O tratador desse evento chama `logout()`.
3. O `logout()` chama `POST /api/v1/sessao/encerrar`, que com a sessão já recusada também volta 401 e dispara o
   evento de novo.

É uma recursão sem trava. O tratador vizinho, de conta inativa, já tem a trava (`encerrandoContaInativa`); o 401 ficou
sem ela.

**O que foi medido no projeto de teste:**

| Situação | Chamadas de encerramento |
|---|---|
| Sessão revogada | 70, depois para |
| Sessão inválida | 69 |
| **Depois da troca obrigatória de senha** | **laço sem fim**: centenas de milhares de chamadas até a aba ser fechada |

O caso sem fim tem duas causas somadas. Primeiro, o backend troca a senha com `auth.admin.updateUserById`, que encerra
**todas** as sessões da conta (o Auth ficou com 0 sessões logo depois). Segundo, sem token, o `encerrar` recebe 401
instantâneo e o laço nunca acaba.

**Efeito para quem usa hoje:**
- toda pessoa que define a senha no primeiro acesso é expulsa para o login logo depois;
- a aba fica martelando o backend.

O comportamento já existe e independe da landing.

**Risco para a landing:** nenhum novo. A landing não carrega o sistema; ela só encaminha a `/entrar` quem tem sessão
guardada, como acontecia antes em `/`.

**Correção proposta:** frente isolada, branch local `fix/sessao-expirada-reentrada`, commit **4f9abbc**, worktree
`C:\dev\crescer-fix-logout`. Não foi mesclada nem publicada.
1. O `logout()` só chama `encerrar` com Access Token, e um 401 ali não dispara o evento.
2. O tratador de `app:sessao-expirada` ganha trava de reentrada.
3. `definirNovaSenha()` entra de novo com a senha recém-definida antes do `/me`, porque o Admin API derruba a sessão.

Teste novo `sessaoLogoutReentrada.test.js`: **falha no código atual (4 de 5) e passa com a correção (5 de 5)**.

## 4. Site Institucional — módulo do Painel Administrativo

- **Integração com o Painel:** item "Site Institucional" no menu, logo depois do Núcleo, com ícone `layers`. Usa a
  mesma rota `#/painel-adm/site-institucional`, a mesma API com Bearer (sem contexto de empresa) e o mesmo
  `requirePainelAdministrativo` + MFA quando exigido + limite de taxa.
- **Estilo:** prefixo `si-`, tokens do sistema, tema claro e escuro. Não é uma segunda plataforma.
- **Abas por permissão:**
  - Visão geral
  - História da Crescer
  - Equipe e fundadores
  - Metodologia
  - Estudos de caso
  - Eventos
  - Depoimentos
  - Galeria de mídias
  - Inscrições
  - Hotmart
  - Perguntas frequentes
  - Configurações (blocos da página, destino do formulário, retenção e permissões)
  - Analytics
- **Fluxo do conteúdo:**
  - `rascunho → em revisão → aprovado → publicado`, com devolver, retirar do ar, arquivar e restaurar.
  - O site recebe um **retrato congelado** da versão publicada: editar algo que está no ar cria nova versão em
    rascunho, e o que está no ar só muda ao republicar.
  - Histórico somente inserção (gatilho do banco) com responsável, versão e motivo; tudo também vai para a
    `plataforma_auditoria`.
  - "Prévia dos rascunhos" gera um link assinado de 15 min (`/site/previa?t=…`, noindex, sem cache).
- **Segurança do conteúdo:**
  - Só texto simples: HTML e script são recusados com mensagem clara, e a saída é sempre escapada.
  - Links só https; vídeos só YouTube ou Vimeo, como link externo.
- **No app real** (projeto de teste, conta real): o item do menu aparece, a rota restaura e, sem a 167 no banco, a tela
  avisa "ainda não está instalado neste ambiente (migration 167 não aplicada)". As demais telas do Painel continuam
  normais.

## 5. Estudos de caso (Etapa D)

**Construtor:**
1. Selecionar o mentorado (lista do Núcleo).
2. Escolher os períodos "antes" e "depois".
3. "Verificar consistência" mostra cada indicador como comparável, incompleto, divergente ou não comparável, com o
   motivo e a fonte de cada mês.
4. Marcar só os indicadores que podem ser divulgados.
5. "Gravar indicadores no estudo".

**Regras:**
- Períodos com o mesmo número de meses (1 a 24), sem sobreposição e só com meses encerrados.
- Mês sem dado → incompleto; divergência de fonte não resolvida no Núcleo → divergente; mudança de modelo operacional na
  janela → custos não comparáveis.
- Nenhum valor é inventado.
- "Vendas" é rotulado como **vendas no iFood**, não faturamento total.

**Indicadores disponíveis:**
- vendas no iFood (média mensal), com o crescimento %;
- pedidos;
- ticket médio;
- taxas e comissões (% das vendas);
- custos totais no iFood (% das vendas);
- novos clientes.

**Retrato:** cada caso guarda a fonte, os períodos, a data de geração, a fonte de cada mês, quem aprovou, a
autorização e a versão publicada. Atualizar o Núcleo **não muda** o caso.

**Antes de aprovar e publicar**, o caso exige: autorização registrada, indicadores gerados e **aprovação por outra
pessoa** que não fez a última edição.

**Opções de exibição:** nome real ou identificação anonimizada; valores absolutos ou só percentuais e índice (base 100
= média do período anterior); gráficos; fotos; depoimentos.

**O público nunca recebe** a empresa de origem nem os dados da autorização (projeção por lista fechada, coberta por
teste).

**Retirar do ar** tira o caso na hora (a página passa a responder 404) e preserva o histórico.

**Página `/casos/:slug`:**
- editorial e Red Noir: identificação, contexto, desafios, estratégias, linha do tempo, antes e depois, gráfico por
  indicador (SVG montado no servidor, troca por botão), fotos e vídeo autorizados, ressalva de metodologia e CTA;
- entra no sitemap quando há domínio configurado;
- sem casos publicados, a seção de resultados fica fora da versão pública.

**Dados sintéticos:** nenhum caso real foi publicado. O "Mentorado de demonstração (dados sintéticos)" só existe no
modo de homologação, e o conteúdo marcado como demonstração nunca entra no pacote público.

## 6. Eventos, depoimentos e mídias

- **Eventos:**
  - nome, edição, data, cidade, local, descrição, tipo de participação (texto livre: nada é presumido), capa,
    fotografias e vídeos, links, ordem e status;
  - suporta várias edições;
  - a seção pública traz a ressalva de que nada indica parceria.
- **Depoimentos:** nome autorizado, empresa, cargo, foto, texto, vídeo, data, caso relacionado, autorização, destaque e
  ordem. Sem autorização registrada não aprova.
- **Mídias:**
  - O navegador do Painel otimiza antes de enviar: até 2000 px em WebP, mais miniatura de 480 px.
  - O servidor confere o tipo **pelos bytes** (PNG, JPEG ou WebP; SVG, GIF e qualquer outro formato são recusados), as
    dimensões reais (até 4000 px) e o tamanho (até 5 MB; miniatura até 400 KB).
  - Duplicidade pelo SHA-256: o mesmo arquivo é reaproveitado.
  - Bucket **privado** `site-midias`: o público só recebe por `/site/midia/:id/…`, e só o que está marcado como público.
  - Marcar como pública exige autorização registrada e texto alternativo; o banco também exige.
  - O Painel vê as privadas só autenticado (`no-store`).
  - Legenda, finalidades (história, fundadores, equipe, eventos, casos, depoimentos, institucional), arquivar e
    reaproveitar pelo seletor de mídias.

## 7. Formulário interno (Etapa E) — só homologação

**Conferido de novo** no formulário oficial em 02/12: as **17 perguntas**, os mesmos textos e alternativas, **todas
obrigatórias**, regra 1 formulário = 1 restaurante. Nada foi removido, nenhum campo deixou de ser obrigatório e o
faturamento continua sendo o valor informado. A faixa existe só internamente.

**Experiência:**
- 7 etapas: Identificação, Restaurante, Operação e logística, Desempenho financeiro, Gestão e maturidade, Desafios e
  objetivos, Revisão e envio;
- indicador de progresso e navegação entre etapas;
- validação no contexto do campo e máscaras de WhatsApp e moeda;
- revisão com "Editar" por etapa;
- aviso de uso dos dados com consentimento;
- confirmação **real**, com protocolo (`CR-XXXXXX`);
- as respostas ficam só em memória (nada em localStorage, sessionStorage ou cookie).

**Segurança:**
- validação e normalização no servidor;
- abertura assinada com tempo mínimo de preenchimento;
- campo isca;
- limite de 6 envios por IP a cada 30 min;
- corpo limitado a 64 KB;
- idempotência pela chave do preenchimento (reenvio devolve o mesmo protocolo);
- duplicidade por restaurante + WhatsApp em 90 dias (outro restaurante do mesmo dono é aceito);
- sanitização de texto;
- IP guardado só como HMAC;
- auditoria só com o protocolo;
- **não cria conta**.

**Transição:**
- O destino dos CTAs é configurável (externo ou interno), e o servidor monta os links.
- **Em produção**, ativar o interno é recusado até a autorização (`SITE_FORMULARIO_INTERNO_AUTORIZADO=1`), e `/aplicacao`
  redireciona para o Google Forms.
- **Na homologação**, as inscrições do formulário interno são marcadas como teste.

## 8. Central comercial (Etapa F)

- **Funcionalidades:** lista, kanban (arrastar e soltar, ou "Mover para…" pelo teclado), busca, ordenação e paginação.
- **Filtros:** cidade, UF, faixa de faturamento (interna), número de restaurantes, canal, principal desafio, prioridade
  comercial, status, período e origem.
- **Perfil:** as 17 respostas organizadas por etapa, status, responsável (só quem tem o Painel), prioridade, próxima
  ação e data de retorno.
- **Histórico:** contatos e observações registrados à mão; **nada é enviado** ao interessado.
- **Exportação CSV:** respeita os filtros, exige permissão própria, é auditada e neutraliza fórmulas (`=`, `+`, `-`, `@`).
- **"Segmento":** o formulário oficial não pergunta, então não há filtro. Não foi inventado.
- **Visão geral:** só números reais.
  - Visualizações (não são pessoas únicas), inscrições, qualificadas, conclusão do formulário, conversão, reuniões
    agendadas, convertidos.
  - Origem, evolução semanal, desafios, UF e faixa de faturamento.
  - **Cliques na Hotmart ≠ vendas**: "Vendas na Hotmart: sem integração".
  - Sem dado, a métrica mostra "Sem dados".
- **LGPD:**
  - Anonimização por pedido do titular, com motivo e auditoria.
  - Retenção configurável (24 meses por padrão), com anonimização dos vencidos.
  - Dado financeiro nunca vai ao site, ao analytics nem à auditoria.

## 9. Hotmart

- **Configuração:** página oficial e checkout registrados (domínio só hotmart.com), texto do botão e destino (página ou
  checkout).
- **Ligar o botão exige** informar a **oferta vigente confirmada**.
- **Condições comerciais** só aparecem com o texto aprovado colado **e** "exibir" marcado.
- **Desligado por padrão.** Sem pagamento, webhook ou sincronização.

## 10. Landing integrada (Frente 6)

- **Montagem no servidor**, sem salto de layout e boa para SEO.
- **Seções com "slot":** história, resultados, eventos, depoimentos, fases da metodologia, FAQ, textos do hero, da
  tecnologia e da chamada final, contato e redes.
  - Com conteúdo publicado, o slot vira a seção real.
  - Sem conteúdo, fica a demonstração (removida no modo público).
  - O menu ganha ou perde os itens conforme as seções existem.
- **Pacote publicado:** cache de 30 s, invalidado a cada publicação.
- **Sem a migração 167** (produção hoje), a landing continua exatamente como está.
- **Medição anônima:** contadores por dia × evento × origem no próprio servidor. Sem cookie, sem IP, sem
  identificador. A conclusão do formulário só o servidor registra.

## 11. Permissões e regras de segurança

- **9 permissões**, concedidas por SuperAdmin na aba Configurações; ter o Painel não dá acesso ao site:
  - ver inscrições
  - gerir inscrições
  - exportar
  - editar conteúdo
  - revisar
  - publicar
  - mídias
  - indicadores
  - configurações comerciais
- **API pública só entrega:** conteúdo publicado e não demonstrativo, mídia pública, o formulário (quando ativo) e
  métricas da lista permitida.
- **Nunca expõe:** rascunhos, leads, dados do Núcleo, autorizações, tokens nem arquivos privados.
- **Banco:** tabelas com RLS ligado e **sem policy**, sem grant para anon/authenticated; só o backend (service role)
  acessa.

## 12. Migrações

| Migração | Situação |
|---|---|
| **167_site_institucional.sql** + 167_rollback.sql | Nova, isolada (prefixo `site_`). Testada no **Postgres local descartável**: aplica, reaplica (idempotente), rollback, checks, índices únicos e gatilhos de somente-inserção. |
| 162 (Núcleo, já existente na main) | Necessária no teste para o construtor ler mentorados reais. |
| **Projeto de teste** | 162 e 167 **não foram aplicadas**: a aplicação foi recusada duas vezes no aviso de permissão, mesmo depois da sua autorização em chat. Não insisti nem contornei. |
| **Produção** | Nada aplicado. |

Por isso a homologação completa do módulo foi feita em **ambiente local de ponta a ponta**
(`backend/scripts/homologacao/site-institucional-local.mjs`): o backend real do módulo sobre Postgres local com a 167
real, a mesma tela do Painel, a landing, `/casos` e `/aplicacao`.

## 13. Capturas (em `capturas/`, fora do Git)

| Pasta | Conteúdo |
|---|---|
| `r3/` | Hero sem o símbolo (1440, 390, 360) |
| `site-institucional/` | 26 capturas do roteiro de ponta a ponta (Painel, mídias, construtor, caso publicado, Hotmart, landing com conteúdo, página do caso, formulário em 7 etapas + validação + revisão + protocolo, celular, central lista/perfil/kanban, visão geral, analytics) |
| `publico-v3/` | 6 resoluções, modo público sem conteúdo |
| `com-conteudo/` | 6 resoluções com conteúdo publicado |

Em todas as resoluções: **sem rolagem horizontal**. Nos dois conjuntos de 6 resoluções, **nenhum erro de console**.

## 14. Testes

| Conjunto | Resultado |
|---|---|
| Site: rotas/SEO/encaminhamento/acessibilidade/contraste + HTTP do módulo | **58/58** |
| Integração com Postgres local + migração 167 real (fluxo editorial, retirar do ar, histórico imutável, HTML recusado, demo fora do público, caso com revisão independente e sem origem no público, construtor, inscrições, central, mídias, Hotmart, landing montada) | **13/13** |
| Roteiro de ponta a ponta no navegador (duas identidades, landing, caso, formulário, central, retirar do ar) | **aprovado** |
| Frontend completo | **2.186 passaram, 0 falhas** (o teste de `TELAS_PADM` foi atualizado com a tela nova) |
| Backend completo | **6.588 passaram, 19 falhas**: as **mesmas 19** da entrega anterior, todas anteriores à branch ou de ambiente. **Nenhuma nova.** |
| Correção isolada do laço de logout | 5/5, e 4/5 falhando sem a correção |

## 15. Performance (localhost, rede/CPU simuladas, mediana de 3)

| Página | Celular 4G lento (CPU 4×) | Desktop |
|---|---|---|
| Landing — entrega anterior (com o símbolo) | LCP 1,96 s · CLS 0 · 202 KB | LCP 0,49 s · CLS 0,029 |
| **Landing — agora, modo público** | **LCP 1,22 s · CLS 0 · 172 KB** | **LCP 0,46 s · CLS 0** |
| Landing com conteúdo publicado | LCP 1,27 s · CLS 0 · 178 KB | LCP 0,59 s · CLS 0 |
| Estudo de caso | LCP 1,02 s · CLS 0 · 161 KB | LCP 0,53 s · CLS 0 |
| Formulário de aplicação | LCP 0,85 s · CLS 0,001 · 150 KB | LCP 0,49 s · CLS 0,001 |

Maior interação medida: 24–40 ms. Imagens publicadas têm `loading="lazy"`, dimensões declaradas (sem CLS) e cache de
1 dia com ETag. Os números de campo só existem após a publicação.

## 16. Arquivos e commits locais

| Commit | Conteúdo |
|---|---|
| 741ce4b | Remove o símbolo da experiência pública |
| c7acd17 | Site Institucional (backend, migração 167, Painel, landing integrada, `/casos`, `/aplicacao`, testes) |
| *(commit desta entrega)* | Correções da homologação + homologação local + este documento |
| Branch `fix/sessao-expirada-reentrada`: 4f9abbc | Correção isolada do laço de logout |

**Arquivos principais:**
- `backend/src/modules/site-institucional/*`: esquemas, conteúdo, casos, mídias, inscrições, configurações, métricas,
  permissões, publicação, rotas, dependências, formulário.
- `backend/src/modules/site-publico/{sitePublico,modo}.js`
- `database/migrations/167_*`
- `frontend/src/siteInstitucional.{js,css}`
- `frontend/site/{landing,caso,aplicacao}.html`, `aplicacao.js`, `site.{js,css}`, `encaminhamento.js`

**Pequenas edições em arquivos do sistema:**
- `app.js` (montagem e limites de corpo);
- `administrativo.routes.js` (+1 sub-router);
- `painelAdmViews.js`/`painelAdm.js`/`painelAdmApi.js` (registro da tela);
- `index.html` (+1 folha de estilo);
- `conviteUsuario.js` (entrega anterior).

## 17. Pendências institucionais

1. História oficial, marcos e fundadores (textos e fotos autorizados).
2. Registros do iFood Move e natureza da participação.
3. Casos reais: escolha dos mentorados, termo de autorização, aprovador.
4. Depoimentos autorizados.
5. Como a mentoria trabalha cada fase do método.
6. Política comercial vigente; Hotmart: oferta vigente e condições aprovadas.
7. **Política de privacidade definitiva e bases de tratamento**, pré-requisito do formulário interno em produção.
8. Domínio definitivo (`APP_URL_PUBLICA`).
9. Quem recebe cada permissão do Site Institucional.

## 18. Riscos, limitações e próximos passos

- **Laço de logout já existente:** afeta todo primeiro acesso hoje. Recomendo revisar e publicar a correção isolada
  4f9abbc antes de divulgar a landing.
- **Migrações no projeto de teste:** 162 e 167 não aplicadas. A homologação do módulo foi local (Postgres real, sem
  Auth). É preciso aprovar a aplicação no aviso de permissão, ou aplicar você mesmo pelo painel do Supabase de teste,
  para repetir o roteiro com a conta real.
- **TV do Checklist:** validar no aparelho real (o banco de teste não tem o papel de exibição).
- **Vídeos:** são links externos (YouTube/Vimeo, abrem em nova aba). Incorporar o player exige liberar o `frame-src`
  na CSP, uma decisão à parte.
- **Fontes:** continuam no Google Fonts; auto-hospedar fica como melhoria.
- **Escala da central:** filtros e métricas em memória sobre até 5.000 inscrições e 20.000 linhas de métrica. Acima
  disso, mover para consultas no banco.
- **Publicação (com autorização):**
  1. revisar o PR;
  2. aplicar a 167 em produção;
  3. conceder as permissões;
  4. cadastrar e publicar os conteúdos reais;
  5. só depois, decidir o formulário interno.
