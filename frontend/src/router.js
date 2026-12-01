import { state } from "./state.js";
import { MENU, SECAO_MODULO } from "./config.js";
import { MENU_FINANCEIRO } from "./financeiroMenu.js";
import { renderPaginaFinanceira } from "./financeiroRoteador.js";
import { rotaDeEntrada } from "./financeiroAcesso.js";
import { el, els, toast } from "./utils.js";
import { temModulo } from "./sessao.js";
import * as views from "./views.js";
import { renderConfiguracoes } from "./configuracoes.js";
import { renderVendas } from "./vendas.js";
import { renderMartinBrower } from "./martinbrower.js";
import { renderIfood } from "./ifood.js";
import { renderInsumos } from "./insumos.js";
import { renderDashboardExecutivo } from "./dashboardExecutivo.js";
import { renderBonificacaoMensal } from "./bonificacaoMensal.js";
import { renderParserFoodDelivery } from "./parserFoodDelivery.js";
import { renderChecklistOperacional } from "./checklistOperacional.js";
import { renderAgente } from "./agente.js";
import { sincronizarContextoPainel } from "./agentePainel.js";
import { resetScrollLock } from "./scrollLock.js";
import { ehPerfilDedicado as ehPerfilExibicao, itemPermitidoAoPerfil, rotaInicialDoPerfil } from "./perfilExibicao.js";

/**
 * Um item da sidebar está liberado para a empresa do contexto atual?
 * Duas barreiras, nesta ordem:
 *   1. gate-pai da SEÇÃO (SECAO_MODULO) — ex.: sem `inteligencia`, nenhum item
 *      da seção "INTELIGÊNCIA" passa, mesmo que tenha módulo próprio;
 *   2. módulo do próprio item (ex.: `agente_ia`).
 *
 * Perfil de EXIBIÇÃO (computador da TV): só o Checklist, sempre. Quem decide o resto (módulo iFood, permissão) é
 * o backend; sem o módulo, a própria página do Checklist mostra "sem acesso". Isso também evita o laço de
 * redirecionamento: a rota de saída existe mesmo sem módulo.
 */
const noFinanceiro = () => state.sessao.setor === "financeiro";
/** Menu do setor em uso. O financeiro NUNCA se mistura com o operacional. */
const menuAtivo = () => (noFinanceiro() ? MENU_FINANCEIRO : MENU);

const acessivel = (item) => {
  if (item.tipo === "financeiro") return noFinanceiro(); // a autorização real é do backend (status checado a cada página)
  if (noFinanceiro()) return false;
  if (ehPerfilExibicao(state.sessao)) return itemPermitidoAoPerfil(item, state.sessao);
  const gateSecao = SECAO_MODULO[item.secao];
  if (gateSecao && !temModulo(gateSecao)) return false;
  return !item.modulo || temModulo(item.modulo) || Boolean(item.moduloTransicao && temModulo(item.moduloTransicao));
};

/**
 * Primeira rota que a empresa atual pode ver — usado como destino de entrada
 * (login) e como fallback quando a rota corrente perde o acesso (módulo
 * revogado). "configuracoes" nunca é gateado por módulo, então sempre existe
 * uma rota de saída: nunca cai num loop de redirecionamento.
 */
export function primeiraRotaAcessivel() {
  if (noFinanceiro()) return rotaDeEntrada(state.financeiroEstado, null) ?? MENU_FINANCEIRO[0].id; // 2.0 → painel; legado → 1ª do legado
  return rotaInicialDoPerfil(state.sessao) ?? MENU.find(acessivel)?.id ?? "configuracoes";
}

// Navega para uma rota da sidebar
export function irPara(rotaId) {
  const menu = menuAtivo();
  const alvo = menu.find((m) => m.id === rotaId) || menu[0];
  const item = acessivel(alvo) ? alvo : (menu.find((m) => m.id === primeiraRotaAcessivel()) ?? menu[0]);
  state.rota = item.id;
  el("#page-title").textContent = item.label;
  els("#menu li").forEach((li) => li.classList.toggle("ativo", li.dataset.rota === item.id));
  el("#app").classList.remove("menu-aberto"); // fecha sidebar no mobile
  renderRotaAtual();
}

// Renderiza a view da rota atual (chamado também após (re)carregar dados)
export function renderRotaAtual() {
  // Rede de segurança global: toda troca de rota do app do tenant zera
  // qualquer trava de scroll pendente (ver scrollLock.js) — mesmo que a tela
  // que travou não tenha passado pelo próprio fechar(). Sem isso, um overlay
  // esquecido travado deixava a rolagem presa até o F5.
  resetScrollLock();
  const item = menuAtivo().find((m) => m.id === state.rota) || menuAtivo()[0];

  // Defesa em profundidade: o menu já esconde o que a empresa não contratou
  // (montarMenu, em app.js), mas um estado inconsistente (módulo revogado com
  // a página já aberta, ou `state.rota` mexido por fora) não deve renderizar
  // dado nenhum — a API recusaria de qualquer forma. Redireciona em vez de
  // mostrar uma tela vazia sem explicação.
  if (!acessivel(item)) {
    toast(`Módulo "${item.label}" não disponível para esta empresa.`);
    irPara(primeiraRotaAcessivel());
    return;
  }

  // Telas 2.0 (Produtos/CMV, Produção) não usam o canal/tabela globais do CMV antigo: esconde esses controles
  // e o aviso "Tabela comercial não configurada", que ali só confundem (as telas antigas seguem iguais).
  document.body.dataset.tela2 = (item.id === "produtos" && temModulo("products_cmv_v2")) || item.id === "producao" ? "1" : "";

  switch (item.tipo) {
    case "financeiro":
      renderPaginaFinanceira(item.id, { aoPerderAcesso: () => document.dispatchEvent(new CustomEvent("app:setor-perdido")) });
      break;
    case "pagina":
      // Produtos / CMV 2.0: só para empresa/unidade com o módulo piloto; as demais seguem na tela atual.
      if (item.id === "produtos" && temModulo("products_cmv_v2")) import("./produtosCmv2.js").then((m) => m.renderProdutosCmv2());
      else if (item.id === "produtos") views.renderProdutos();
      else views.renderDashboard();
      break;
    case "integracoes":
      views.renderIntegracoes();
      break;
    case "integracao":
      views.renderIntegracaoDetalhe(item.integ, item.label);
      break;
    case "configuracoes":
      renderConfiguracoes();
      break;
    case "vendas":
      renderVendas();
      break;
    case "insumos":
      renderInsumos();
      break;
    case "dashboard-executivo":
      renderDashboardExecutivo();
      break;
    case "bonificacao-mensal":
      renderBonificacaoMensal();
      break;
    case "producao":
      import("./producao.js").then((m) => m.renderProducao());
      break;
    case "checklist-operacional":
      renderChecklistOperacional();
      break;
    case "parser-food-delivery":
      renderParserFoodDelivery();
      break;
    case "agente":
      renderAgente();
      break;
    case "martinbrower":
      renderMartinBrower();
      break;
    case "ifood":
      renderIfood();
      break;
    case "construcao":
      // Estoque 2.0: só com o módulo piloto `inventory_v2` (nasce desligado; piloto Caramelle). Sem ele, segue "em construção".
      if (item.id === "estoque" && temModulo("inventory_v2")) import("./estoque.js").then((m) => m.renderEstoque());
      else views.renderConstrucao(item.id, item.label);
      break;
    default:
      views.renderDashboard();
  }

  // Painel global do Agente Crescer (se montado/aberto): NUNCA recriado por
  // uma navegação — só atualiza o indicador de contexto/sugestões pra
  // refletir a tela nova (ver agentePainel.js). Chamado sempre, mesmo com o
  // painel fechado: é barato (só recalcula texto) e evita esquecer de
  // sincronizar quando o usuário abrir o painel depois.
  sincronizarContextoPainel();
}
