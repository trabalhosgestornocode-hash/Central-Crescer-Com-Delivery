import express from "express";
import { estadoGeral } from "./modules/fv2-integracao/movaSaude.js";
import helmet from "helmet";
import cors from "cors";
import morgan from "morgan";
import path from "path";
import { fileURLToPath } from "url";
import { config } from "./config/env.js";
import { titularRouter } from "./modules/notificacoes/notificacoes.routes.js";
import { montarWebhookWhatsapp } from "./modules/notificacoes/notificacoes.webhookWhatsapp.js";
import { requireAuth } from "./middlewares/auth.js";
import { notFound } from "./middlewares/notFound.js";
import { errorHandler } from "./middlewares/errorHandler.js";
import { router } from "./routes.js";
import { corsOptions, helmetOptions, headersComplementares, LIMITES_CORPO, emProducao, cspEmModoBloqueio } from "./config/seguranca.js";
import { limiteDeTaxa } from "./shared/rateLimit.js";
import { RATE_LIMIT } from "./config/limites.js";
import { montarWhatsappGatewayRouter } from "./modules/comunicacao/gateway/whatsappGateway.bootstrap.js";
import { criarRouterMovaIsolado, estadoMova } from "./modules/fv2-integracao/mova.js";
import { lerEstadoEvents } from "./modules/ifood/ifoodEventsEstado.js";
import { criarSitePublico } from "./modules/site-publico/sitePublico.js";
import { publicoRouter as publicoRouterSite, midiaRouter as midiaRouterSite, conferirPrevia } from "./modules/site-institucional/rotas.js";
import { conteudoDoSite } from "./modules/site-institucional/publicacao.js";
import { segredoDoSite } from "./modules/site-institucional/dependencias.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  // O Render fica atrás de proxy: sem isto, req.ip é sempre o do proxy.
  if (emProducao) app.set("trust proxy", 1);

  // CSP montada a partir do que o frontend realmente usa — inclusive o
  // frame-src do portal Martin Brower. Sobe em Report-Only até CSP_ENFORCE=true.
  app.use(helmet(helmetOptions));
  // Headers que o helmet 7 não cobre (Permissions-Policy).
  app.use(headersComplementares);
  // CORS restrito por allowlist. Sem CORS_ORIGINS = só mesma origem.
  app.use(cors(corsOptions));

  // Gateway WhatsApp (Checkpoint C1) — mundo à parte, como /internal/martin-
  // brower é para worker-martinbrower: servidor-servidor, autenticado só por
  // HMAC (nunca JWT de usuário), NUNCA sob /api/v1 (que exige requireAuth,
  // que o Gateway não tem nem deveria ter). Precisa vir ANTES do
  // express.json() global abaixo — o HMAC assina os BYTES crus do corpo, e
  // express.raw() só reivindica o corpo se rodar primeiro (mesmo princípio
  // já usado nos blocos de limite por rota logo abaixo). Só é montado se
  // WHATSAPP_GATEWAY_SECRET + WHATSAPP_GATEWAY_ORGANIZACAO_ID existirem —
  // hoje NÃO existem em produção, então isto ainda não expõe rota nenhuma
  // (ver whatsappGateway.bootstrap.js).
  // MOVA (homologação): canal ISOLADO com segredo próprio, só com MOVA_HABILITADO + MOVA_RECEBIMENTO_HABILITADO; senão null.
  const movaIsolado = criarRouterMovaIsolado(process.env);
  if (movaIsolado) app.use("/internal/mova", movaIsolado);
  const whatsappGateway = montarWhatsappGatewayRouter();
  if (whatsappGateway) app.use(whatsappGateway.path, whatsappGateway.router);
  // Webhook de status da Meta (Cloud API oficial): corpo CRU p/ a assinatura; só existe com WHATSAPP_CLOUD_APP_SECRET.
  const webhookWhatsapp = montarWebhookWhatsapp();
  if (webhookWhatsapp) app.use(webhookWhatsapp.path, webhookWhatsapp.router);

  // Limites de corpo POR ROTA. O teto de 30 MB existe apenas onde é
  // necessário (relatórios do SW em base64) em vez de valer para a API toda.
  // A primeira chamada que casar vence — express.json não reprocessa req.body.
  app.use("/api/v1/vendas/importar", express.json({ limit: LIMITES_CORPO.vendasImportacao }));
  // Cobre /importar/preview, /conciliar/preview e /conciliar/confirmar (todas
  // levam o relatório .xls/.xlsx inteiro em base64 no corpo) — sem isto caía
  // no limite `padrao` de 1 MB e falhava em qualquer relatório maior que uma
  // amostra pequena (achado real ao testar um relatório de ~3 MB/1578 pedidos).
  app.use("/api/v1/parser-food-delivery", express.json({ limit: LIMITES_CORPO.parserFoodDeliveryImportacao }));
  app.use("/api/v1/integracoes/martin-brower/import-manual", express.json({ limit: LIMITES_CORPO.martinBrowerImportacao }));
  // Financeiro v2: só o envio do relatório para a prévia (o resto do módulo segue no teto padrão).
  app.use("/api/v1/financeiro-v2/acoes/importacao/receber", express.json({ limit: LIMITES_CORPO.financeiroV2Importacao }));
  app.use("/api/v1/financeiro-v2/acoes/entregadores/documento", express.json({ limit: LIMITES_CORPO.financeiroV2Importacao }));
  // Bonificação Mensal — os 2 PDFs da Visio (Geral + Loja / Vendas + Produtos)
  // vão em base64 no mesmo corpo, tanto no LANÇAMENTO DIÁRIO (/importar,
  // /importar/preview) quanto no FECHAMENTO MENSAL (/fechamento-mensal,
  // /fechamento-mensal/preview). Sem o prefixo /fechamento-mensal aqui a F7
  // caía no limite `padrao` de 1 MB e todo "Analisar relatórios" com os 2 PDFs
  // devolvia 413 "Arquivo(s) grande(s) demais". /consolidar e /reabrir também
  // casam o prefixo — não levam PDF, então o teto maior é inofensivo.
  app.use(
    ["/api/v1/bonificacao-mensal/importar", "/api/v1/bonificacao-mensal/fechamento-mensal"],
    express.json({ limit: LIMITES_CORPO.bonificacaoMensalImportacao }),
  );
  // Núcleo Mentorados: só a planilha de histórico (.xlsx em base64) da prévia/confirmação de importação.
  app.use(/^\/api\/v1\/administrativo\/nucleo-mentorados\/[^/]+\/importacoes/, express.json({ limit: LIMITES_CORPO.nucleoMentoradosImportacao }));
  // Produtos / CMV 2.1: só o envio da foto da ficha técnica (imagem até 3 MB em base64).
  app.use(/^\/api\/v1\/produtos\/cmv\/fichas\/[^/]+\/fotos$/, express.json({ limit: LIMITES_CORPO.fichaFoto }));
  // Site Institucional: envio de imagem já otimizada no navegador (até 5 MB + miniatura, em base64) e o formulário público (pequeno).
  app.use("/api/v1/administrativo/site-institucional/midias", express.json({ limit: "8mb" }));
  app.use("/api/v1/administrativo/gestao-crescer/importacoes", express.json({ limit: LIMITES_CORPO.gestaoCrescerImportacao }));
  app.use("/api/publico/site", express.json({ limit: "64kb" }));
  app.use(/^\/api\/v1\/produtos\/cmv\/precos\//, express.json({ limit: "5mb" }));
  app.use(express.json({ limit: LIMITES_CORPO.padrao }));

  app.use(morgan(emProducao ? "combined" : "dev", {
    skip: (req) => req.path === "/health",   // não polui o log com o probe
  }));

  // Camada pública do site: "/" vira a landing e "/entrar" entrega o sistema (o mesmo index.html). Precisa vir ANTES do
  // static, que serviria frontend/index.html em "/". Também marca as páginas privadas com X-Robots-Tag: noindex.
  // O conteúdo PUBLICADO vem do Site Institucional (retratos aprovados); sem as tabelas (antes da 167), a landing segue igual.
  app.use(midiaRouterSite);
  const segredoSite = segredoDoSite();
  app.use(criarSitePublico({ frontendDir, conteudo: conteudoDoSite, conferirPrevia: (t) => conferirPrevia(segredoSite, t) }));

  // Frontend estático (shell público — a proteção real está na API de dados).
  // `.js`/`.html` nunca ficam em cache sem revalidar: os módulos do frontend
  // não têm nome versionado (sem hash no arquivo, ao contrário de um build
  // com bundler) — sem isso, o navegador pode continuar rodando uma versão
  // antiga de um arquivo já trocado no deploy até o cache expirar sozinho
  // (visto na prática: correção aplicada, usuário só via o comportamento
  // velho até dar um refresh "forçado"). Assets versionados por conteúdo
  // (imagens/fontes em /assets) continuam com o cache padrão do Express.
  app.use(express.static(frontendDir, {
    setHeaders(res, filePath) {
      if (filePath.endsWith(".js") || filePath.endsWith(".html")) {
        res.setHeader("Cache-Control", "no-cache");
      }
    },
  }));

  // Versão publicada: o Render injeta RENDER_GIT_COMMIT (sha público do repositório). Só os 7 primeiros hex; ausente fora do Render.
  const versaoPublicada = () => { const c = String(process.env.RENDER_GIT_COMMIT ?? "").trim().toLowerCase(); return /^[0-9a-f]{7,40}$/.test(c) ? { versao: c.slice(0, 7) } : {}; };

  // Saúde do WEB SERVICE: sempre 200 enquanto o processo responde. `ifoodEvents` é só o estado do subsistema
  // embarcado (disabled/starting/active/waiting_lease/degraded/stopping) — Events degradado NUNCA vira 5xx aqui.
  app.get("/health", (_req, res) =>
    res.json({ ok: true, service: "subway-saci", ts: new Date().toISOString(), csp: cspEmModoBloqueio ? "enforce" : "report-only", ifoodEvents: lerEstadoEvents().estado, mova: estadoMova().estado, ...versaoPublicada() })
  );

  // 24/11: saúde ESPECÍFICA do MOVA. O /health geral continua 200 (é o probe do Render: derrubá-lo reiniciaria o backend todo),
  // mas não afirma que o MOVA está operacional. 200 só com o MOVA ATIVO (ou desligado de propósito); 503 montando, re-tentando ou falho.
  // Sem segredo nem dado de negócio: só o estado, a categoria e o código da última falha.
  app.get("/health/mova", (_req, res) => {
    const e = estadoMova();
    res.status(e.estado === "ATIVO" || e.estado === "DESLIGADO" ? 200 : 503).json({ ok: e.estado === "ATIVO" && !e.degradado, estadoGeral: estadoGeral(e), ...e });
  });

  // Config pública para o frontend inicializar o Supabase Auth (chave anon é pública por design)
  app.get("/api/config", (_req, res) =>
    res.json({ supabaseUrl: config.supabaseUrl, supabaseAnonKey: config.supabaseAnonKey })
  );

  // 🔒 A PARTIR DAQUI: toda rota de dados exige autenticação real (JWT do Supabase).
  // Central de Notificações — rotas PÚBLICAS do titular (sem conta): fora do requireAuth, com limite por IP e só POST.
  app.use("/api/publico/notificacoes", titularRouter);
  // Site Institucional — formulário interno (só quando ativado) e métricas anônimas. Fora do requireAuth, com limite por IP.
  app.use("/api/publico/site", publicoRouterSite);

  app.use("/api/v1", requireAuth);
  // Teto grosseiro de requisições por CONTA autenticada — barra abuso/automação
  // sem atrapalhar uso normal (limite generoso, ajustável por env). Limites
  // mais apertados (PIN, senha, agente, importações) ficam nos routers.
  app.use("/api/v1", limiteDeTaxa({ escopo: "api:global", ...RATE_LIMIT.apiGlobal }));
  // Identidade do usuário — inclui `superadmin`, que é o que o frontend usa
  // para decidir entre o Painel SuperAdmin e a tela de seleção de empresa.
  // Não traz empresa alguma: isso é papel de /api/v1/sessao.
  app.get("/api/v1/me", (req, res) => res.json({ data: req.user }));
  app.use("/api/v1", router);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
