import { Router } from "express";
import { requireContexto, exigirSenhaDefinitiva, requireModulo, requireAlgumModulo } from "./middlewares/auth.js";
import { requireFinanceiro } from "./middlewares/financeiro.js";
import { gestaoFinanceiraRouter } from "./modules/gestao-financeira/index.js";
import { supabase } from "./config/supabase.js";
import { criarFinanceiroV2DaPlataforma } from "./modules/fv2-integracao/index.js";
import { restringirPerfilExibicao } from "./middlewares/perfilExibicao.js";
import { restringirPerfilCozinha } from "./middlewares/perfilCozinha.js";
import { MODULOS } from "./shared/modulos.js";
import { produtosRouter } from "./modules/produtos/produtos.routes.js";
import { estoqueRouter } from "./modules/estoque/estoque.routes.js";
import { insumosRouter } from "./modules/insumos/insumos.routes.js";
import { cmvRouter } from "./modules/cmv/cmv.routes.js";
import { dashboardRouter } from "./modules/dashboard/dashboard.routes.js";
import { dashboardExecutivoRouter } from "./modules/dashboard-executivo/dashboardExecutivo.routes.js";
import { bonificacaoMensalRouter } from "./modules/bonificacao-mensal/bonificacaoMensal.routes.js";
import { usuariosRouter, conviteUsuarioRouter } from "./modules/usuarios/usuarios.routes.js";
import { vendasRouter } from "./modules/vendas/vendas.routes.js";
import { contextoRouter } from "./modules/contexto/contexto.routes.js";
import { sessaoRouter } from "./modules/sessao/sessao.routes.js";
import { plataformaRouter } from "./modules/plataforma/plataforma.routes.js";
import { administrativoRouter } from "./modules/administrativo/administrativo.routes.js";
import { martinBrowerRouter } from "./modules/martinbrower/martinbrower.routes.js";
import { ifoodRouter } from "./modules/ifood/ifood.routes.js";
import { parserFoodDeliveryRouter } from "./modules/parser-food-delivery/parserFoodDelivery.routes.js";
import { agenteRouter } from "./modules/agente/agente.routes.js";
import { inteligenciaRouter } from "./modules/inteligencia/inteligencia.routes.js";
import { unidadeRouter } from "./modules/unidade/unidade.routes.js";
import { realtimeRouter } from "./modules/realtime/realtime.routes.js";
import { checklistOperacionalRouter } from "./modules/checklist-operacional/checklistOperacional.routes.js";
import { notificacoesRouter } from "./modules/notificacoes/notificacoes.routes.js";
import { foodyAdminRouter } from "./modules/foody-admin/foodyAdmin.routes.js";
import { foodySyncRouter } from "./modules/foody-admin/foodyAdmin.sync.routes.js";

// Todas as rotas daqui já passaram por `requireAuth` (aplicado em app.js).
// O que este arquivo decide é a SEGUNDA camada, e ela divide a API em mundos
// que não se encostam:
//
//   1. SESSÃO        — sem contexto. É onde o contexto é criado.
//   2. PLATAFORMA    — SuperAdmin (técnico). Nunca tem `req.tenant`.
//   2b. ADMINISTRATIVO — Painel Administrativo da Crescer (gerencial,
//        monitoramento cross-tenant). Nunca tem `req.tenant`. NÃO é SuperAdmin.
//   3. TENANT        — exige Context Token. Todo dado é escopado por ele.
//
// O `requireContexto` fica aqui, aplicado por router, e não dentro de cada
// módulo: assim o isolamento é visível em um único lugar e um módulo novo não
// entra na API sem passar por essa decisão explícita.

export const router = Router();

// --- 1. Sessão: escolher empresa, trocar unidade, sair, TROCAR A SENHA.
//     Montado ANTES do gate de senha provisória de propósito: é aqui que mora
//     a rota que TIRA o usuário desse estado (/sessao/senha) e a de logout.
//     As demais rotas de sessão se auto-bloqueiam internamente.
router.use("/sessao", sessaoRouter);

// --- Gate de senha provisória: daqui para baixo, nada funciona enquanto o
//     usuário não tiver definido uma senha própria. Cobre plataforma, tenant
//     e contexto de uma vez — inclusive o SuperAdmin precisa trocar a senha
//     provisória antes de administrar o que quer que seja.
router.use(exigirSenhaDefinitiva);

// --- 2. Painel SuperAdmin (o próprio router exige superadmin).
router.use("/plataforma", plataformaRouter);
router.use("/convites-usuario", conviteUsuarioRouter);   // D-14: aceite do convite (autenticado, sem contexto)

// --- 2b. Painel Administrativo da Crescer (GERENCIAL, cross-tenant). O próprio
//     router exige `requirePainelAdministrativo` (SuperAdmin passa por bypass).
//     Como /plataforma, NUNCA passa por `requireContexto`: não tem empresa. As
//     leituras cross-tenant vivem só dentro do módulo, com service_role — não
//     é bypass dos middlewares multi-tenant, é um mundo à parte, igual ao
//     Painel SuperAdmin.
router.use("/administrativo", administrativoRouter);

// --- 3. Rotas de tenant: a partir daqui, nada responde sem Context Token.
//     Cada sub-router de MÓDULO (não infraestrutura, como `usuarios`) leva
//     `requireModulo` na própria montagem — mesma filosofia do comentário
//     acima: o bloqueio fica visível num único lugar, e um módulo novo não
//     entra na API sem essa decisão explícita. `requireModulo` bypassa em
//     impersonação, igual a `requirePermissao`.
const tenant = Router();
tenant.use(requireContexto);
// Perfil de EXIBIÇÃO (computador da TV): só as rotas da lista do middleware respondem; o resto é 403 aqui, antes
// de qualquer módulo — mesmo uma rota futura que esqueça de exigir permissão. Os demais papéis passam direto.
tenant.use(restringirPerfilExibicao);
// Perfil COZINHA: só as fichas de produção (sem custo). Mesmo desenho da trava acima.
tenant.use(restringirPerfilCozinha);
tenant.use("/produtos", requireModulo(MODULOS.PRODUTOS_CMV), produtosRouter);
tenant.use("/insumos", requireModulo(MODULOS.INGREDIENTS), insumosRouter);
// Estoque 2.0 (piloto, 167–170): módulo próprio, nasce desligado. O item "Estoque" antigo (inventory) segue em construção.
tenant.use("/estoque", requireModulo(MODULOS.INVENTORY_V2), estoqueRouter);
tenant.use("/cmv", requireModulo(MODULOS.PRODUTOS_CMV), cmvRouter);
tenant.use("/dashboard", requireModulo(MODULOS.DASHBOARD), dashboardRouter);
tenant.use("/dashboard-executivo", requireModulo(MODULOS.IFOOD_DASHBOARD), dashboardExecutivoRouter);
tenant.use("/bonificacao-mensal", requireModulo(MODULOS.MONTHLY_BONUS), bonificacaoMensalRouter);
tenant.use("/usuarios", usuariosRouter);   // infraestrutura do tenant, não um módulo contratável
tenant.use("/unidade", unidadeRouter);     // idem — config real da unidade (tabelas comerciais)
tenant.use("/realtime", realtimeRouter);   // idem — credencial de canal Realtime do contexto atual
tenant.use("/notificacoes", notificacoesRouter);   // idem — Central de Notificações (D-3: recorte por unidade no service e no banco)
tenant.use("/vendas", requireModulo(MODULOS.SALES), vendasRouter);
tenant.use("/integracoes/martin-brower", requireModulo(MODULOS.MARTIN_BROWER), martinBrowerRouter);
tenant.use("/integracoes/ifood", requireModulo(MODULOS.IFOOD), ifoodRouter);
// Foody Delivery — ADMINISTRAÇÃO da conexão/compartilhamento/triagem (149). Sem módulo contratável de propósito: a titular
// (Subway) e o destino (Açaí) são empresas diferentes e as duas precisam abrir a tela; quem decide é a flag
// FOODY_CENTRAL_ADMIN_ENABLED + organization_admin (conferido de novo no banco). Não coleta pedidos (a sync é outra flag).
tenant.use("/integracoes/foody/sincronizacoes", foodySyncRouter);
tenant.use("/integracoes/foody", foodyAdminRouter);
// Checklist Operacional: módulo PRÓPRIO `checklist_operacional` (independe de ter integração iFood) e permissão
// `checklist.visualizar` (ou integracoes.ver, enquanto existirem sessões antigas — ver o router). O módulo `ifood`
// continua aceito SÓ na transição: a sessão congela os módulos por até 8 h, e as sessões abertas antes da migration 123
// ainda não trazem o módulo novo. A remoção do `MODULOS.IFOOD` NÃO é automática por tempo: só em etapa própria, depois de verificar acessos migrados,
// sessões (inclusive a TV) e rollback (docs/checklist-universal-e-tempos.md §8.5).
tenant.use("/checklist-operacional", requireAlgumModulo(MODULOS.CHECKLIST_OPERACIONAL, MODULOS.IFOOD), checklistOperacionalRouter);
// Dashboard Financeiro: gate PRÓPRIO (módulo empresa + módulo unidade + concessão explícita do perfil, relida a cada
// requisição; sem bypass de impersonação). NÃO usar requireModulo/requirePermissao aqui — ambos bypassam.
tenant.use("/gestao-financeira", requireFinanceiro(), gestaoFinanceiraRouter);
// Financeiro v2 (Execução 10): DESLIGADO por padrão (FV2_HABILITADO). Gate PRÓPRIO a cada requisição — adaptador do v2
// (sem bypass de impersonação, sem perfil de exibição, concessão própria, unidade liberada); somente leitura nesta fase.
tenant.use("/financeiro-v2", criarFinanceiroV2DaPlataforma({ supabase }));
// MOVA CORE F2 (§5): vínculo WhatsApp ↔ conta (o usuário gera o código; o administrador gerencia). DESLIGADO por padrão;
// exige a migração 0019. Os módulos só carregam com a chave ligada; a sessão vem de requireContexto (nunca do corpo).
if (process.env.MOVA_CORE_VINCULO_HABILITADO === "1") {
  const preguicoso = import("./modules/fv2-integracao/movaVinculo.js").then((m) => m.routerDoVinculoDaPlataforma(process.env));
  preguicoso.catch(() => {});
  tenant.use("/mova/vinculo", (req, res, next) => preguicoso.then((r) => r(req, res, next), () => res.status(503).json({ erro: "VINCULO_INDISPONIVEL", error: "O vínculo do WhatsApp está indisponível no momento." })));
}
tenant.use("/parser-food-delivery", requireModulo(MODULOS.PARSER_FOOD_DELIVERY), parserFoodDeliveryRouter);
// Seção "INTELIGÊNCIA" do menu (Agente Crescer · Relatórios · Integrações).
// `inteligencia` é o gate-pai: sem ele, NADA da área responde. O catálogo de
// integrações (antes constante no bundle do front) agora é servido aqui.
tenant.use("/inteligencia", requireModulo(MODULOS.INTELIGENCIA), inteligenciaRouter);
// Agente Crescer (assistente de IA, Fase 1 — só leitura). DUPLA autorização:
// `inteligencia` (a seção inteira) + `agente_ia` (o item específico). As tools
// do agente validam módulo/permissão de CADA módulo que consultam por conta
// própria (ver agenteAcesso.js) — estes requireModulo só garantem a área e o
// agente em si. Ordem: a seção antes do item, para o 403 apontar a causa raiz.
tenant.use("/agente", requireModulo(MODULOS.INTELIGENCIA), requireModulo(MODULOS.AGENTE_IA), agenteRouter);
router.use(tenant);

// `contexto` é legado: existia para o seletor de organização antes do Context
// Token, e o front novo usa /sessao. Fica no ar porque a rota de auditoria de
// acessos do superadmin (GET /contexto/acessos) ainda é útil e já é usada.
// Não exige contexto — é sobre o usuário, não sobre uma empresa.
router.use("/contexto", contextoRouter);
