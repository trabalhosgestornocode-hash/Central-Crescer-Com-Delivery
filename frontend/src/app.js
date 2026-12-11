// Entry-point da plataforma — amarra estado, sessão, navegação e eventos.
//
// O boot agora tem QUATRO telas possíveis, e a decisão entre elas é o coração
// do fluxo novo:
//
//   login    -> não autenticado
//   selecao  -> autenticado, com 2+ acessos e sem contexto escolhido
//   app      -> autenticado com contexto (tenant)
//   admin    -> autenticado como SuperAdmin da plataforma
//
// Regra que resolve os casos de borda: com UM único acesso, entra direto (não
// faz sentido pedir para escolher entre uma opção). Sem nenhum acesso e sem ser
// superadmin, a tela de seleção explica a situação em vez de mostrar uma lista
// vazia sem contexto.

import { state, tabelaAtiva, emComparacao } from "./state.js";
import { MENU, SECOES, SECAO_MODULO, INTEGRACOES_LOGOS } from "./config.js";
import { el, els, toast } from "./utils.js";
import { carregarCmv, obterTabelasComerciaisUnidade, obterMetasCmvUnidade } from "./api.js";
import { definirLimitesCmv } from "./cmvConfig.js";
import { comparacaoSalvaDaUnidade, salvarComparacao, limparComparacaoSalva } from "./comparacaoTabela.js";
import {
  login, logout, restaurarSessao, listarAcessos, selecionarContexto,
  restaurarContexto, encerrarContexto, aplicarContexto,
  precisaDefinirSenha, definirNovaSenha, temModulo,
  listarUnidadesContexto, trocarUnidadeDoContexto,
  carregarPerfis, selecionarPerfil, limparPerfilPendente, carregarSetores, http,
} from "./sessao.js";
import { capturarFichaPedida, fichaPedida } from "./fichaQr.js";
import { SETOR, SETOR_ROTULO, consumirSetorPedido, decidirSetor, chaveDoContexto, lerPreferencia, gravarPreferencia } from "./setores.js";
import { ESTADO_FINANCEIRO, CARREGAMENTO_NEUTRO, menuDoEstado, rotaDeEntrada, resolverAcessoFinanceiro, guardarStatusPreResolvido, resolverFinanceiroV2, ENDERECO_FINANCEIRO_V2, TRANSICAO_FINANCEIRO, gravarUltimoFinanceiro, lerUltimoFinanceiro } from "./financeiroAcesso.js";
import {
  montarSelecaoPerfil, abrirPinDoPerfil, setErroPin, setPinCarregando,
  fecharPinDoPerfil, mostrarSemPerfil,
} from "./selecaoPerfil.js";
import { irPara, renderRotaAtual, primeiraRotaAcessivel } from "./router.js";
import { resetarEscopoDeContexto, geracaoContexto, contextoMudou } from "./contextoEscopo.js";
import { acoes } from "./actions.js";
import { getLinha, contarAlertas } from "./views.js";
import { abrirProdutoModal, abrirProdutoPorNome } from "./produtoModal.js";
import { abrirInsumoPorNome } from "./insumoModal.js";
import { abrirParserCancelamentos, abrirParserPedidoPorNumero, aguardarCarregamentoParser } from "./parserFoodDelivery.js";
import { registrarResolverAcao } from "./agenteAcoesResolvedores.js";
import { iniciarEfeitosLogin, marcarCamposInvalidos, limparCamposInvalidos, bloquearCamposLogin } from "./loginFx.js";
import { aplicarTemaSalvo, abrirSecaoConfiguracoes } from "./configuracoes.js";
import { EVENTO_ABRIR_TABELAS_OFICIAIS } from "./dashboardExecutivoBloqueio.js";
import { abrirTabelasComerciaisDaUnidade } from "./abrirTabelasComerciais.js";
import { precisaDesafioMfa, abrirDesafioMfa } from "./mfa.js";
import { abrirPainelAdmin, fecharPainelAdmin } from "./admin.js";
import { abrirPainelAdministrativo } from "./painelAdm.js";
import { rotaAtual, limparRota, podeRestaurarPainel } from "./rotaPainelAdm.js";
import { rotaPosAcessos, botaoPainelAdmVisivel } from "./encaminhamento.js";
import { initTooltips } from "./tooltip.js";
import { icon } from "./icons.js";
import { montarPainelGlobal, alternarPainel } from "./agentePainel.js";
import { montarSelecao, registrarAcessoRecente } from "./selecaoAmbiente.js";
import { montarSeletorUnidade } from "./seletorUnidade.js";
import { iniciar as iniciarRealtime } from "./realtime/realtimeManager.js";
import { ehPerfilDedicado as ehPerfilExibicao, itemPermitidoAoPerfil, rotaInicialDoPerfil } from "./perfilExibicao.js";
import { iniciarRenovacaoAutomatica } from "./renovacaoContexto.js";
import { instalarMenuRetratil } from "./menuLateral.js";
import { iniciarVerificacaoVersao } from "./versaoApp.js";

// ---------- Ações de navegação do Agente Crescer (Etapa F.1) ----------
// Registradas UMA vez, aqui — app.js é o topo do grafo de imports (nada o
// importa de volta), então é o único lugar onde dá pra puxar router.js E as
// views de detalhe sem criar ciclo (ver agenteAcoesResolvedores.js). Cada
// resolver só chama código REAL do Crescer — nunca constrói URL/rota.
function registrarAcoesDoAgente() {
  registrarResolverAcao("dashboard_executivo", () => irPara("dashboard-executivo"));
  registrarResolverAcao("products_cmv", () => irPara("produtos"));
  registrarResolverAcao("product_detail", async (params) => { irPara("produtos"); await abrirProdutoPorNome(params.productName); });
  registrarResolverAcao("ingredients", () => irPara("insumos"));
  registrarResolverAcao("ingredient_detail", async (params) => { irPara("insumos"); await abrirInsumoPorNome(params.ingredientName); });
  registrarResolverAcao("parser", () => irPara("parser-food-delivery"));
  // parser_cancelamentos/parser_order esperam o carregamento terminar antes
  // de trocar de aba/procurar o pedido — irPara() nunca espera a view (é
  // fire-and-forget), então sem isto a busca quase sempre "não encontraria
  // nada" mesmo quando o pedido existe (ver parserFoodDelivery.js#aguardarCarregamentoParser).
  registrarResolverAcao("parser_cancelamentos", async () => {
    irPara("parser-food-delivery");
    await aguardarCarregamentoParser();
    abrirParserCancelamentos();
  });
  registrarResolverAcao("parser_order", async (params) => {
    irPara("parser-food-delivery");
    await aguardarCarregamentoParser();
    await abrirParserPedidoPorNumero(params.orderNumber);
  });
}

// ---------- sidebar ----------
function montarMenu() {
  // Setor FINANCEIRO: menu próprio (financeiroMenu.js). O operacional abaixo fica intacto.
  const noFinanceiro = state.sessao.setor === SETOR.FINANCEIRO;
  const filtros = document.querySelector(".global-filtros");
  if (filtros) filtros.style.display = noFinanceiro ? "none" : "";
  if (noFinanceiro) {
    // O menu sai do estado JÁ RESOLVIDO (financeiroAcesso.js). Em `loading`/`error`/`access_denied` fica vazio: nunca se
    // desenha o menu legado "por enquanto" para trocá-lo pelo 2.0 quando o flag responder (era a troca visual do bug).
    el("#menu").innerHTML = menuDoEstado(state.financeiroEstado).map((s) => `<li class="menu-secao">${s.secao}</li>` + s.itens.map((m) => `
      <li data-rota="${m.id}">
        <span class="m-icon">${icon(m.icon, { size: 18 })}</span>
        <span class="m-label">${m.label}</span>
      </li>`).join("")).join("");
    els("#menu li[data-rota]").forEach((li) => {
      li.addEventListener("click", () => irPara(li.dataset.rota));
      li.classList.toggle("ativo", li.dataset.rota === state.rota);
    });
    // Sem Agente Crescer, atualização de CMV nem alertas operacionais no setor financeiro.
    for (const id of ["#btn-agente", "#btn-refresh", "#btn-notif"]) { const n = el(id); if (n) n.hidden = true; }
    return;
  }
  el("#menu").innerHTML = SECOES.map((secao) => {
    // Gate-pai da seção: sem o módulo dela (ex.: `inteligencia`), a seção
    // inteira some — título e todos os itens — sem deixar divisor órfão.
    const gateSecao = SECAO_MODULO[secao];
    if (gateSecao && !temModulo(gateSecao)) return "";
    // Um item sem `modulo` é sempre visível; com `modulo`, só se a empresa do
    // contexto atual contratou (ver sessao.js#temModulo — bloqueio real está
    // na API, isto aqui é só não oferecer o que já sabemos que vai dar 403).
    // Perfil de EXIBIÇÃO (computador da TV): SÓ o Checklist, sem checar módulo aqui (se a empresa não tem o
    // módulo, a página do Checklist mostra "sem acesso" — nunca um menu vazio nem outra tela).
    const exibicao = ehPerfilExibicao(state.sessao);
    const itens = MENU.filter((m) => m.secao === secao
      && (exibicao ? itemPermitidoAoPerfil(m, state.sessao) : (!m.modulo || temModulo(m.modulo) || (m.moduloTransicao && temModulo(m.moduloTransicao)))));
    if (!itens.length) return "";
    return `<li class="menu-secao">${secao}</li>` + itens.map((m) => {
      const logo = (m.integ && INTEGRACOES_LOGOS[m.integ]) || m.logo;
      const icone = logo ? `<img src="${logo}" alt="" class="m-logo" />` : icon(m.icon, { size: 18 });
      return `
      <li data-rota="${m.id}">
        <span class="m-icon">${icone}</span>
        <span class="m-label">${m.label}</span>
        ${m.tipo === "construcao" && !(m.id === "estoque" && temModulo("inventory_v2")) ? '<span class="m-tag">em breve</span>' : ""}
      </li>`;
    }).join("");
  }).join("");
  els("#menu li[data-rota]").forEach((li) => li.addEventListener("click", () => irPara(li.dataset.rota)));

  // Entradas do Agente Crescer FORA do menu (botão da topbar; o painel global e
  // os botões "✦ Analisar" das telas são cobertos em agentePainel.js) — mesmo
  // gate DUPLO do item "ia": seção `inteligencia` + módulo `agente_ia`.
  const exibicaoTopo = ehPerfilExibicao(state.sessao);
  const btnAgente = el("#btn-agente");
  if (btnAgente) btnAgente.hidden = exibicaoTopo || !(temModulo("inteligencia") && temModulo("agente_ia"));
  // Perfil de exibição: sem atualizar dados do app (carga de CMV) nem alertas operacionais (levam ao Dashboard).
  // O painel do Checklist se atualiza sozinho. Para os demais papéis, voltam a aparecer (a página pode ser reaproveitada).
  for (const id of ["#btn-refresh", "#btn-notif"]) { const n = el(id); if (n) n.hidden = exibicaoTopo; }
}

// Relógio em tempo real (topbar)
let relogioIniciado = false;
function iniciarRelogio() {
  if (relogioIniciado) return;
  relogioIniciado = true;
  const upd = () => { const r = el("#relogio"); if (r) r.textContent = new Date().toLocaleTimeString("pt-BR"); };
  upd();
  setInterval(upd, 1000);
}

/** Produtos/CMV contratado? (impersonação enxerga tudo, como no backend). Sem o módulo, /cmv responde 403 e a tela não tem o que sincronizar. */
function empresaTemModuloCmv() {
  const s = state.sessao;
  return !s || s.impersonando || !Array.isArray(s.modulos) || !s.modulos.length || s.modulos.includes("products_cmv");
}

function setSync(estado, texto) {
  const box = el("#sync-status");
  if (box) { box.dataset.estado = estado; box.hidden = !state.moduloCmv; }
  const t = el("#sync-text");
  if (t) t.textContent = texto;
}

function atualizarNotif() {
  const badge = el("#notif-badge");
  if (!badge) return;
  const n = contarAlertas(state.linhas);
  badge.textContent = n;
  badge.hidden = n === 0;
}

// ---------- filtros globais (canal / comparar tabela) ----------
// O select #tabela NUNCA muda a configuração da unidade — é só "ver outra
// tabela pra comparar". A opção "Tabela oficial" (valor especial) volta pra
// ela. A tabela oficial em si só muda em Configurações → Tabelas Comerciais
// (ver configuracoes.js), com permissão própria.
const VALOR_OFICIAL = "__oficial__";
function popularTabelas() {
  // Sem o módulo Produtos/CMV some o bloco todo; empresa própria (sem tabela comercial) mantém o canal (Balcão/iFood) e só perde a tabela.
  const filtros = el(".global-filtros");
  if (filtros) filtros.hidden = !state.moduloCmv;
  const sel = el("#tabela");
  sel.hidden = !state.exigeTabela;
  const oficial = state.tabelasOficiais[state.canal];
  const rotuloOficial = oficial ? `★ Tabela oficial (${oficial})` : "★ Tabela oficial (não configurada)";
  // Opções vindas do catálogo REAL da empresa (state.tabelasDisponiveis) — o
  // que ela tem preço cadastrado. Sem hardcode global. A oficial entra na
  // lista mesmo se (ainda) não estiver no catálogo, pra nunca sumir.
  const doCanal = state.tabelasDisponiveis?.[state.canal] ?? [];
  const paraComparar = [...new Set([...doCanal, ...(oficial ? [oficial] : [])])]
    .sort((a, b) => String(a).localeCompare(String(b), "pt-BR"));
  const opcoes = [`<option value="${VALOR_OFICIAL}">${rotuloOficial}</option>`]
    .concat(paraComparar.map((t) => `<option value="${t}">Comparar: ${t}</option>`));
  sel.innerHTML = opcoes.join("");
  sel.value = state.tabelaComparacao ?? VALOR_OFICIAL;
}

/** Muda o canal, canal SÓ ele — nunca decide tabela sozinho (isso é sempre backend). */
function definirCanal(canal) {
  state.canal = canal === "ifood" ? "ifood" : "balcao";
  state.tabelaComparacao = null; // trocar de canal sai do modo de comparação — tabelas de canais diferentes não se comparam
  limparComparacaoSalva();
  popularTabelas();
  carregar();
}

/** Seleção no #tabela: ou volta pra oficial, ou entra em comparação (nunca grava na unidade). */
function definirComparacao(valorSelecionado) {
  const unidadeId = state.sessao?.unidade?.id;
  if (valorSelecionado === VALOR_OFICIAL) {
    state.tabelaComparacao = null;
    limparComparacaoSalva();
  } else {
    state.tabelaComparacao = valorSelecionado;
    if (unidadeId) salvarComparacao({ unidadeId, canal: state.canal, tabela: valorSelecionado });
  }
  carregar();
}

// ---------- carregamento de dados ----------
// Fase F (auditoria de race condition ao trocar de unidade): esta é a tabela
// PRINCIPAL do app (Dashboard/CMV) — a mais visível de todas, e a única que
// ainda não conferia a geração do contexto antes de aplicar a resposta.
// Sem isto: usuário na unidade A dispara `carregar()` (request lenta), troca
// pra unidade B pelo seletor global (`mostrarApp()` chama `carregar()` de
// novo, geração sobe), e se a request da unidade A responder DEPOIS da de B,
// `state.linhas` acabava sobrescrito com o CMV da unidade errada — a tela
// mostraria "Unidade B" no topbar com dados da Unidade A na tabela. Mesmo
// padrão de proteção que vendas.js#carregarSecao e api.js#chamar já usam.
async function carregar() {
  const g = geracaoContexto();
  if (!empresaTemModuloCmv()) { // nada a sincronizar: sem "Falha na sincronização" para quem não usa Produtos/CMV
    state.moduloCmv = false; state.carregando = false; state.erro = null; state.erroCodigo = null; state.linhas = [];
    setSync("ok", ""); popularTabelas(); atualizarNotif(); renderRotaAtual();
    return;
  }
  state.moduloCmv = true;
  state.carregando = true;
  state.erro = null;
  setSync("sync", "Sincronizando…");
  el("#btn-refresh")?.classList.add("girando");
  renderRotaAtual();
  try {
    const r = await carregarCmv(state.canal, state.tabelaComparacao);
    if (contextoMudou(g)) return; // resposta de uma unidade que já não é mais a atual — descarta
    state.linhas = r.linhas;
    // A resposta é a fonte de verdade da tabela oficial (nunca o que este
    // cliente supôs antes de perguntar) — mantém o seletor em sincronia
    // mesmo que outra aba/usuário tenha alterado a configuração da unidade.
    state.tabelasOficiais = { ...state.tabelasOficiais, [r.canal]: r.tabelaOficial };
    state.exigeTabela = r.exigeTabela;
    state.atualizadoEm = Date.now();
    setSync("ok", "Sincronizado " + new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }));
  } catch (e) {
    if (contextoMudou(g)) return;
    // "Tabela comercial não configurada" não é uma falha de rede — é um
    // estado real e esperado (unidade pendente de configurar). Mostra a
    // mensagem certa, sem o banner genérico de "falha na sincronização".
    if (e.status === 403 && /não contratado/i.test(e.message ?? "")) { // sessão antiga: o módulo saiu do plano
      state.moduloCmv = false; state.erro = null; state.erroCodigo = null; state.linhas = [];
      setSync("ok", ""); return;
    }
    state.erro = e.message;
    state.erroCodigo = e.codigo ?? null;
    state.linhas = [];
    setSync(e.codigo ? "aviso" : "erro", e.codigo ? "Tabela comercial não configurada" : "Falha na sincronização");
  } finally {
    if (contextoMudou(g)) return; // a chamada mais recente (unidade atual) já cuida do próprio ciclo
    state.carregando = false;
    el("#btn-refresh")?.classList.remove("girando");
    popularTabelas(); // reflete a tabela oficial atualizada (rótulo "★ Tabela oficial (E)")
    atualizarNotif();
    renderRotaAtual();
  }
}

// ---------- troca de telas ----------
const TELAS = { login: "#login-screen", senha: "#senha-screen", selecaoPerfil: "#selecao-perfil-screen", selecao: "#selecao-screen", setor: "#setor-screen", app: "#app", admin: "#admin", painelAdm: "#painel-adm-screen" };

/** Mostra uma tela e esconde as outras. Estado de tela é exclusivo por design. */
function mostrarTela(qual) {
  // A decisão de qual tela mostrar já foi tomada — o splash de boot (ver
  // index.html) não tem mais motivo pra existir, em nenhum dos caminhos
  // (login, seleção, senha, app ou admin).
  el("#boot-loading")?.remove();
  if (qual !== "app") removerTransicaoFinanceiro();
  for (const [nome, sel] of Object.entries(TELAS)) {
    const nodo = el(sel);
    if (nodo) nodo.hidden = nome !== qual;
  }
  fecharMenusUsuario();
  if (qual !== "admin") fecharPainelAdmin();
}

// Pinta a topbar + o menu do usuário a partir de state.sessao. Idempotente —
// chamado por mostrarApp (entrada no shell) e pelo evento
// `app:contexto-atualizado` (ex.: renomear a unidade em Configurações deve
// refletir no topbar/seletor sem novo login).
function atualizarCabecalho() {
  const { usuario, empresa, unidade, papelRotulo, impersonando } = state.sessao;
  const nome = usuario?.nome || usuario?.email || "usuário";

  el("#user-nome").textContent = nome;
  el("#user-avatar").textContent = (nome[0] || "U").toUpperCase();
  el("#user-empresa").textContent = unidade?.nome ? `${empresa?.nome} · ${unidade.nome}` : (empresa?.nome ?? "—");
  montarSeletorUnidade({ onTrocar: trocarUnidadeRapido });
  el("#um-nome").textContent = nome;
  el("#um-email").textContent = usuario?.email ?? "—";
  el("#um-papel").textContent = impersonando ? "SuperAdmin (suporte)" : (papelRotulo ?? "—");
  // "Painel SuperAdmin" só aparece para quem é superadmin — inclusive durante
  // uma impersonação, que é justamente quando o caminho de volta importa.
  el("#um-painel").hidden = !state.sessao.superadmin;
  // Trocar de unidade não faz sentido dentro de uma impersonação: o contexto
  // não veio de um vínculo do usuário, veio de um acesso de suporte.
  // Perfil de exibição: conta de UMA unidade — não há outra empresa/unidade para trocar (o backend também recusa).
  const exibicao = ehPerfilExibicao(state.sessao);
  el("#um-trocar").hidden = !!impersonando || exibicao;
  el("#um2-empresas").hidden = exibicao;

  const barra = el("#imp-barra");
  barra.hidden = !impersonando;
  if (impersonando) el("#imp-empresa").textContent = empresa?.nome ?? "—";
}

// ---------- tela: app (tenant) ----------
/**
 * @param {{rotaInicial?: string}} [opts] — rota de entrada no lugar da
 *   primeira acessível (ex.: CTA → Configurações depois de trocar a unidade).
 * @returns {Promise<void>|undefined} a carga inicial (`carregar()`) — quem
 *   precisa abrir algo só DEPOIS que o shell terminou de pintar aguarda isto.
 */
async function mostrarApp({ rotaInicial } = {}) {
  // FUNIL ÚNICO de entrada no shell do tenant (seleção de unidade,
  // restauração de sessão e impersonação passam todos por aqui) — e por isso
  // o único lugar certo para invalidar o contexto anterior. Tem que ser a
  // PRIMEIRA coisa: qualquer render abaixo desta linha precisa enxergar
  // memória limpa, senão mostra dado da unidade anterior por alguns
  // milissegundos (ver contextoEscopo.js).
  resetarEscopoDeContexto();
  const g = geracaoContexto();

  const { unidade } = state.sessao;

  // Unidades escolhíveis no seletor global do topbar — buscado FRESCO a cada
  // entrada no shell (nunca reaproveita o snapshot de login em
  // `state.sessao.acessos`). É isto que resolve o "contexto sem saída": sem
  // isso, um F5 ou uma entrada por impersonação chegavam aqui com a lista
  // vazia e o seletor ficava sem nenhuma opção pra oferecer (ver
  // seletorUnidade.js). Falha de rede não trava a tela — o chip só fica
  // informativo (listarUnidadesContexto já trata o próprio erro).
  await listarUnidadesContexto();
  if (contextoMudou(g)) return; // outra troca já aconteceu enquanto isto buscava (Fase F)

  // Empresa com exatamente 1 unidade acessível e nenhuma selecionada: entra
  // direto nela — não faz sentido obrigar a escolher algo sem alternativa
  // (item 6 do pedido). Vale também em impersonação: `entrarComoEmpresa`
  // começa consolidado de propósito (o suporte pode querer o Dashboard
  // Executivo primeiro), mas se a empresa só TEM uma unidade, ficar preso no
  // aviso "selecione uma unidade" sem nenhuma alternativa é exatamente o bug
  // relatado — `trocarUnidadeDoContexto` já sabe continuar a impersonação.
  if (!unidade && state.sessao.unidadesDaEmpresa.length === 1) {
    try {
      await trocarUnidadeDoContexto({ unidadeId: state.sessao.unidadesDaEmpresa[0].id });
      return mostrarApp({ rotaInicial });
    } catch {
      // Não foi possível entrar sozinho na única unidade — segue no modo
      // consolidado; o seletor (não interativo, com 1 unidade só) e os
      // avisos de módulo cobrem o que falta.
    }
  }

  // SETOR (Financeiro × Operacional). Consultado a cada entrada no shell — inclusive troca de unidade — porque a
  // autorização é recalculada no servidor. Aqui só decidimos a NAVEGAÇÃO; o backend recusa o que não for autorizado.
  const decisao = await resolverSetor();
  if (contextoMudou(g)) return;
  if (decisao.acao === "escolher" || decisao.acao === "bloqueado") { mostrarSetor(decisao); return; }
  state.sessao.setor = decisao.setor;
  state.sessao.setores = decisao.setores;
  state.sessao.setorContexto = chaveDoContexto(state.sessao);
  atualizarAlternadorDeSetor();

  // Setor FINANCEIRO: o carregamento neutro entra ANTES de o shell aparecer — nem o menu nem a tela anteriores (ou o
  // legado) ficam visíveis enquanto o acesso é resolvido.
  if (decisao.setor === SETOR.FINANCEIRO) mostrarCarregamentoFinanceiro();

  mostrarTela("app");
  atualizarCabecalho();

  // Setor FINANCEIRO: shell sem nenhuma carga operacional (tabelas, CMV, Agente). As telas vêm do roteador financeiro.
  if (decisao.setor === SETOR.FINANCEIRO) {
    limparComparacaoSalva();
    iniciarRelogio();
    return entrarNoFinanceiro(g, rotaInicial);
  }

  // Perfil de EXIBIÇÃO (computador da TV): shell mínimo, direto no Checklist. Nada de tabelas comerciais, metas de
  // CMV, carga de CMV nem painel do Agente — o backend recusaria (403) e não há tela para isso. A entrada vale para
  // TODO caminho que passa por aqui (login, reentrada depois do vencimento do contexto, reinício do navegador).
  if (ehPerfilExibicao(state.sessao)) {
    limparComparacaoSalva();
    montarMenu();
    iniciarRelogio();
    irPara(rotaInicialDoPerfil(state.sessao));
    return;
  }

  // Restaura o modo de comparação SÓ se for da MESMA unidade (sessionStorage
  // — sobrevive a um F5, nunca atravessa troca de unidade/empresa/logout;
  // ver comparacaoTabela.js). Unidade diferente (ou nenhuma comparação
  // salva): garante que não sobra nada de sessão anterior.
  const comparacaoSalva = unidade?.id ? comparacaoSalvaDaUnidade(unidade.id) : null;
  if (comparacaoSalva) {
    state.canal = comparacaoSalva.canal;
    state.tabelaComparacao = comparacaoSalva.tabela;
  } else {
    limparComparacaoSalva();
  }

  // Config da unidade NOVA, ANTES de desenhar o seletor / classificar CMV:
  //   * tabelas oficiais (rótulo "★ Tabela oficial (E)")
  //   * catálogo de tabelas da EMPRESA (opções do dropdown "Comparar")
  //   * limites de CMV da unidade (statusCmv em Dashboard/Produtos/CMV)
  // Uma chamada só para tabelas+catálogo; outra para as metas de CMV.
  try {
    const { data } = await obterTabelasComerciaisUnidade();
    state.tabelasOficiais = { balcao: data?.tabelaBalcao ?? null, ifood: data?.tabelaIfood ?? null };
    state.exigeTabela = data?.exigeTabela !== false;
    state.tabelasDisponiveis = {
      balcao: Array.isArray(data?.catalogo?.balcao) ? data.catalogo.balcao : [],
      ifood: Array.isArray(data?.catalogo?.ifood) ? data.catalogo.ifood : [],
    };
  } catch { /* sem unidade selecionada, ou falha pontual — carregar() tenta de novo a seguir */ }
  try {
    const { data } = await obterMetasCmvUnidade();
    definirLimitesCmv(data);
  } catch { /* sem unidade / falha: cmvConfig.js já está no default do sistema */ }
  if (contextoMudou(g)) return;

  montarMenu();
  iniciarRelogio();
  popularTabelas();
  // Painel global do Agente Crescer só é montado com o gate DUPLO satisfeito
  // (seção `inteligencia` + módulo `agente_ia`). Idempotente — sobrevive a
  // trocas de unidade/empresa, só reseta a conversa (ver agentePainel.js).
  if (temModulo("inteligencia") && temModulo("agente_ia")) montarPainelGlobal();
  // QR Code de ficha lido antes do login: entra direto na Produção (irPara cai na 1ª rota acessível se não houver módulo).
  irPara(rotaInicial ?? (fichaPedida() ? "producao" : primeiraRotaAcessivel()));
  return carregar();
}

// ---------- setor Financeiro: resolução do acesso ANTES de montar a interface ----------
/** Estado `loading`: menu vazio + indicador neutro. Nada do Financeiro legado nem do 2.0 é montado aqui. */
function mostrarTransicaoFinanceiro() {
  if (document.getElementById("fin-transicao")) return;
  document.body.insertAdjacentHTML("beforeend", TRANSICAO_FINANCEIRO);
}
function removerTransicaoFinanceiro() { document.getElementById("fin-transicao")?.remove(); }

function mostrarCarregamentoFinanceiro() {
  // Tela cheia no estilo do Financeiro v2 (a plataforma não aparece com um "Carregando…" próprio). Unidade que se sabe ser do
  // financeiro legado (última resolução, só um booleano neste navegador) não recebe essa transição.
  if (lerUltimoFinanceiro(chaveDoContexto(state.sessao)) !== false) mostrarTransicaoFinanceiro();
  state.financeiroEstado = ESTADO_FINANCEIRO.LOADING;
  state.rota = null;
  montarMenu();
  el("#page-title").textContent = "Dashboard Financeiro";
  el("#view").innerHTML = CARREGAMENTO_NEUTRO;
}

/**
 * Consulta o status UMA vez e só então monta a interface certa: 2.0 (flag ligado), legado (flag desligado),
 * recusa (sai do setor) ou erro (com nova tentativa — falha de rede NUNCA vira "flag desligado").
 */
async function entrarNoFinanceiro(g, rotaInicial) {
  mostrarCarregamentoFinanceiro();
  // Execução 10: unidade LIBERADA no Financeiro v2 → só o v2 (nunca os dois). Não liberada/desligado → segue igual.
  const v2 = await resolverFinanceiroV2(http);
  if (contextoMudou(g) || state.sessao.setor !== SETOR.FINANCEIRO) { removerTransicaoFinanceiro(); return; }
  if (v2.ok) gravarUltimoFinanceiro(chaveDoContexto(state.sessao), v2.liberado);
  // `replace`: o histórico não guarda a página de transição (o botão Voltar não cai num redirecionamento).
  if (v2.ok && v2.operavel) { window.location.replace(ENDERECO_FINANCEIRO_V2); return; } // a transição fica no ar até a página nova abrir
  if (!v2.ok || v2.liberado) {
    removerTransicaoFinanceiro();
    el("#view").innerHTML = v2.ok
      ? `<div class="fin-estado fin-estado--vazio" role="alert"><h3>Sem acesso ao Crescer Com Delivery Financeiro</h3><p>O financeiro desta unidade agora é o Crescer Com Delivery Financeiro e você ainda não tem permissão nele. Peça acesso ao administrador financeiro.</p></div>`
      : `<div class="fin-estado fin-estado--vazio" role="alert"><h3>Não foi possível abrir o Dashboard Financeiro agora</h3><p>Não conseguimos confirmar qual financeiro vale para esta unidade. Tente novamente.</p><p><button type="button" class="btn btn-primary" id="fin-tentar-novamente">Tentar novamente</button></p></div>`;
    el("#fin-tentar-novamente")?.addEventListener("click", () => { if (!contextoMudou(g)) entrarNoFinanceiro(g, rotaInicial); }, { once: true });
    return;
  }
  const acesso = await resolverAcessoFinanceiro(http);
  removerTransicaoFinanceiro(); // financeiro legado: a transição sai assim que o acesso está resolvido
  if (contextoMudou(g) || state.sessao.setor !== SETOR.FINANCEIRO) return; // trocou de unidade/empresa/setor no meio
  state.financeiroEstado = acesso.estado;
  if (acesso.estado === ESTADO_FINANCEIRO.NEGADO) {
    el("#view").innerHTML = `<div class="fin-estado fin-estado--vazio"><h3>Acesso financeiro indisponível</h3><p>Seu acesso ao Dashboard Financeiro não está mais disponível.</p></div>`;
    document.dispatchEvent(new CustomEvent("app:setor-perdido"));
    return;
  }
  if (acesso.estado === ESTADO_FINANCEIRO.ERRO) {
    el("#view").innerHTML = `<div class="fin-estado fin-estado--vazio" role="alert"><h3>Não foi possível abrir o Dashboard Financeiro agora</h3><p>Não conseguimos confirmar seu acesso. Verifique a conexão e tente novamente.</p><p><button type="button" class="btn btn-primary" id="fin-tentar-novamente">Tentar novamente</button></p></div>`;
    el("#fin-tentar-novamente")?.addEventListener("click", () => { if (!contextoMudou(g)) entrarNoFinanceiro(g, rotaInicial); }, { once: true });
    return;
  }
  guardarStatusPreResolvido(acesso.status, chaveDoContexto(state.sessao)); // a 1ª página reaproveita: sem 2ª consulta igual
  montarMenu();
  irPara(rotaDeEntrada(acesso.estado, rotaInicial && String(rotaInicial).startsWith("fin-") ? rotaInicial : null));
}

// ---------- setor: Financeiro × Operacional ----------
/** Consulta os setores autorizados e decide: entrar direto, perguntar ou bloquear. */
capturarFichaPedida(); // ?ficha= do QR Code interno: guardado na sessão do navegador até depois do login (fichaQr.js)
let setorPedido = consumirSetorPedido(); // ?setor= da URL, lido uma vez (os botões "Voltar à plataforma"/"Dashboard Operacional" do Financeiro)
async function resolverSetor() {
  const sessao = state.sessao;
  const exibicao = ehPerfilExibicao(sessao);
  const semConsulta = exibicao || sessao.impersonando;
  const setores = semConsulta ? null : await carregarSetores();
  const mesmoContexto = sessao.setorContexto === chaveDoContexto(sessao);
  const pedido = setorPedido;
  if (setores) setorPedido = null; // consumido só depois de o servidor responder (com a sessão vencida, vale após o novo login)
  return decidirSetor({
    setores, exibicao, impersonando: !!sessao.impersonando,
    setorAtual: mesmoContexto ? sessao.setor : null,
    setorPedido: pedido,
  });
}

/** Tela "Em qual setor você quer prosseguir?" (ou o aviso de nenhum setor autorizado). */
function mostrarSetor(decisao) {
  state.sessao.setor = null;
  state.sessao.setores = decisao.setores;
  mostrarTela("setor");
  const { usuario, empresa, unidade } = state.sessao;
  el("#setor-nome").textContent = usuario?.nome || usuario?.email || "—";
  el("#setor-contexto").textContent = unidade?.nome ? `${empresa?.nome} · ${unidade.nome}` : (empresa?.nome ?? "");
  const vazio = decisao.acao === "bloqueado";
  el("#setor-cards").hidden = vazio;
  el("#setor-vazio").hidden = !vazio;
  el("#setor-titulo").textContent = vazio ? "Nenhum setor disponível para você aqui" : "Em qual setor você quer prosseguir?";
  const preferido = lerPreferencia(usuario?.id);
  for (const card of els("#setor-cards .setor-card")) {
    card.hidden = !decisao.setores.includes(card.dataset.setor);
    card.classList.toggle("setor-card--sugerido", card.dataset.setor === preferido);
    card.disabled = false;
  }
  el("#setor-cards .setor-card:not([hidden])")?.focus({ preventScroll: true });
}

/** Registra a escolha (só navegação) e reentra no shell — que reconfere os setores no servidor. */
function escolherSetor(setor) {
  if (!state.sessao.setores.includes(setor)) return;
  if (setor === SETOR.FINANCEIRO) mostrarTransicaoFinanceiro(); // sem intervalo entre o clique e a tela do financeiro
  state.sessao.setor = setor;
  state.sessao.setorContexto = chaveDoContexto(state.sessao);
  gravarPreferencia(state.sessao.usuario?.id, setor);
  mostrarApp();
}

/** Alternador do topbar: só aparece quando os DOIS setores estão autorizados. */
function atualizarAlternadorDeSetor() {
  const btn = el("#btn-setor");
  if (!btn) return;
  const { setor, setores } = state.sessao;
  const outro = setor === SETOR.FINANCEIRO ? SETOR.OPERACIONAL : SETOR.FINANCEIRO;
  btn.hidden = !(setores.length > 1 && setores.includes(outro));
  btn.dataset.destino = outro;
  el("#btn-setor-rotulo").textContent = SETOR_ROTULO[outro] ?? "";
  btn.title = `Ir para o ${SETOR_ROTULO[outro] ?? ""}`;
}

let perdaDeSetorEmAndamento = false;
/** O backend negou o financeiro (revogação/expiração/módulo desligado): recalcula e sai do setor na hora. */
async function aoPerderAcessoFinanceiro() {
  if (perdaDeSetorEmAndamento) return;
  perdaDeSetorEmAndamento = true;
  try {
    state.sessao.setor = null;
    state.sessao.setorContexto = null;
    toast("Seu acesso ao Dashboard Financeiro não está mais disponível.");
    await mostrarApp();
  } finally {
    perdaDeSetorEmAndamento = false;
  }
}

function ligarSetores() {
  el("#setor-cards")?.addEventListener("click", (ev) => {
    const card = ev.target.closest(".setor-card");
    if (card && !card.hidden) { card.disabled = true; escolherSetor(card.dataset.setor); }
  });
  el("#btn-setor")?.addEventListener("click", () => escolherSetor(el("#btn-setor").dataset.destino));
  el("#setor-trocar")?.addEventListener("click", voltarParaSelecao);
  el("#setor-sair")?.addEventListener("click", sairDeTudo);
  document.addEventListener("app:setor-perdido", aoPerderAcessoFinanceiro);
}

// ---------- tela: seleção de unidade ----------
/** @param {{opcoes: Array<object>, superadmin: boolean}} dados */
function mostrarSelecao(dados) {
  mostrarTela("selecao");
  const nome = state.sessao.usuario?.nome || state.sessao.usuario?.email || "—";
  el("#sel-nome").textContent = nome;
  el("#sel-erro").hidden = true;
  el("#sel-admin").hidden = !dados.superadmin;
  // Botão do 3º ambiente (Painel Administrativo) — visível só para acesso
  // efetivo. Fica ANTES do early-return de "0 empresas": um usuário
  // administrativo pode ter 0 vínculos e ainda assim precisa deste botão.
  el("#sel-painel-adm").hidden = !botaoPainelAdmVisivel(dados);

  if (!dados.opcoes.length) {
    // Conta sem NENHUM vínculo de empresa. Se tem o Painel Administrativo, isso
    // é esperado (acesso global, não por empresa) — a mensagem muda e a tela
    // NÃO é um beco sem saída: o botão acima leva ao ambiente dele.
    el("#sel-busca-wrap").hidden = true;
    el("#sel-recentes").hidden = true;
    el("#sel-contagem").hidden = true;
    el("#sel-lista").innerHTML = `
      <div class="sel-vazio">
        <span class="sel-vazio-ic">${dados.painelAdministrativo ? "📊" : "🔒"}</span>
        <h3>${dados.painelAdministrativo
          ? "Sua conta não está vinculada a nenhuma empresa"
          : "Nenhuma empresa vinculada à sua conta"}</h3>
        <p>${dados.painelAdministrativo
          ? "Seu acesso é ao Painel Administrativo da Crescer — use o botão acima. Para acompanhar uma empresa específica pelo ambiente operacional, peça ao administrador da plataforma para associá-la à sua conta."
          : dados.superadmin
            ? "Como SuperAdmin, você administra a plataforma pelo painel — e pode associar acessos por lá."
            : "Seu acesso precisa ser liberado pelo administrador da plataforma. Fale com o responsável para ser associado a uma empresa."}</p>
      </div>`;
    return;
  }

  montarSelecao(dados, { usuarioId: state.sessao.usuario?.id, onEntrar: entrarNoContexto });
}

/**
 * Troca de unidade a partir do seletor global do topbar (item 12) — mesma
 * chamada de `entrarNoContexto`, sem passar pela tela de seleção nem por um
 * novo login. `mostrarApp()` já é o funil único que reseta o estado de cada
 * módulo e recarrega os dados para o contexto novo.
 * @param {object} opcao
 */
async function trocarUnidadeRapido(opcao) {
  await trocarUnidadeDoContexto({ unidadeId: opcao.unidadeId ?? null });
  // Impersonação não é um acesso pessoal do usuário — não faz sentido
  // aparecer nos "recentes" da tela de seleção (entrarPorImpersonacao já não
  // registrava; a troca rápida durante impersonação segue a mesma regra).
  if (!state.sessao.impersonando) registrarAcessoRecente(state.sessao.usuario?.id, opcao);
  mostrarApp();
}

/** @param {object} opcao @param {HTMLButtonElement} [botao] */
async function entrarNoContexto(opcao, botao) {
  if (!opcao?.acessivel) return;
  const erroBox = el("#sel-erro");
  erroBox.hidden = true;
  if (botao) { botao.disabled = true; botao.textContent = "Entrando…"; }
  try {
    await selecionarContexto({
      organizacaoId: opcao.organizacaoId,
      unidadeId: opcao.unidadeId ?? null,
      troca: true,
    });
    registrarAcessoRecente(state.sessao.usuario?.id, opcao);
    mostrarApp();
  } catch (e) {
    // Fase F/H — prova de PIN expirada / consumida / obrigatória: a seleção de
    // empresa não tem como resolver isso. Volta para a resolução de perfil
    // (que mostra a tela "Selecione seu usuário" de novo se a conta for multi).
    if (/^PROVA_PERFIL_|^PERFIL_OBRIGATORIO/.test(e?.codigo || "") || e?.details?.perfilObrigatorio) {
      limparPerfilPendente();
      toast(e.message || "Informe o PIN do seu usuário novamente.");
      try { await encaminhar(); } catch { mostrarLogin(); }
      return;
    }
    erroBox.textContent = e.message;
    erroBox.hidden = false;
    if (botao) { botao.disabled = false; botao.textContent = "Acessar"; }
  }
}

// ---------- tela: login ----------
function mostrarLogin() {
  mostrarTela("login");
  el("#login-pass").value = "";
  iniciarEfeitosLogin();
}

// ---------- tela: definir senha (primeiro acesso) ----------
function mostrarSenha() {
  mostrarTela("senha");
  const nome = state.sessao.usuario?.nome || state.sessao.usuario?.email || "—";
  el("#senha-nome").textContent = nome;
  el("#senha-nova").value = "";
  el("#senha-conf").value = "";
  el("#senha-erro").hidden = true;
  avaliarRequisitosSenha();
  el("#senha-nova").focus();
}

function mostrarErroSenha(msg) {
  const box = el("#senha-erro");
  box.textContent = msg;
  box.hidden = false;
}

/** Marca cada requisito como cumprido enquanto o usuário digita. */
function avaliarRequisitosSenha() {
  const s = el("#senha-nova")?.value ?? "";
  const c = el("#senha-conf")?.value ?? "";
  const regras = {
    tam: s.length >= 8,
    letra: /[a-zA-Z]/.test(s),
    numero: /\d/.test(s),
    igual: s.length > 0 && s === c,
  };
  for (const [chave, ok] of Object.entries(regras)) {
    el(`#senha-reqs li[data-req="${chave}"]`)?.classList.toggle("ok", ok);
  }
  return Object.values(regras).every(Boolean);
}

// ---------- roteador de sessão ----------
/**
 * Decide para qual tela ir depois de autenticar. É o ÚNICO lugar que toma essa
 * decisão — espalhá-la é o que tornaria o fluxo imprevisível.
 * @param {{preferirAdmin?: boolean}} [opcoes]
 */
async function encaminhar({ preferirAdmin = false } = {}) {
  state.sessao.superadmin = !!state.sessao.usuario?.superadmin;

  // Senha provisória vem ANTES de tudo: enquanto não for trocada, o backend
  // bloqueia a API inteira, então nem adianta tentar restaurar contexto ou
  // listar acessos. Vale para todos, inclusive o SuperAdmin.
  if (precisaDefinirSenha()) {
    mostrarSenha();
    return;
  }

  // Painel Administrativo no endereço (F5, link direto, outra aba): volta direto para lá. A conta precisa ter o
  // acesso (flag do /me) e o backend confirma no /administrativo/ping; sem acesso, a rota é descartada.
  const rotaAdm = rotaAtual();
  if (rotaAdm) {
    const u = state.sessao.usuario;
    if (podeRestaurarPainel(rotaAdm, u) && await abrirAmbienteAdministrativo({ rota: rotaAdm })) return;
    limparRota();
  }

  // Contexto ainda válido (recarregou a página) — volta direto para o trabalho.
  // NUNCA pede perfil/PIN aqui: o Context Token já é a autoridade da sessão.
  if (!preferirAdmin && await restaurarContexto()) {
    mostrarApp();
    return;
  }

  // ---- Fase F: resolução de PERFIL, entre a CONTA e o CONTEXTO ----
  // Pré-060 / erro em /sessao/perfis -> `perfis === null` -> fluxo LEGADO
  // (idêntico ao de antes desta fase). Nenhuma conta atual tem 2+ perfis.
  let perfis = null;
  try {
    perfis = await carregarPerfis();
  } catch { perfis = null; }

  if (perfis && perfis.length === 0) {
    mostrarSelecaoDePerfil({ perfis: [], semPerfil: true });
    return;
  }
  if (perfis && perfis.length >= 2) {
    // 2+ perfis ativos -> tela "Selecione seu usuário" (a única que pede PIN).
    mostrarSelecaoDePerfil({ perfis, preferirAdmin });
    return;
  }

  // 1 perfil (ou legado): fluxo automático — sem tela extra, sem PIN.
  const perfilUnicoId = perfis && perfis.length === 1 ? perfis[0].id : null;
  await entrarComAcessosDoPerfil({ perfilId: perfilUnicoId, preferirAdmin });
}

/**
 * Lista os acessos (do perfil ou legado) e decide o destino — o final do
 * `encaminhar` a partir do momento em que já sabemos QUEM é a pessoa.
 * @param {{ perfilId?: string|null, preferirAdmin?: boolean }} p
 */
async function entrarComAcessosDoPerfil({ perfilId = null, preferirAdmin = false } = {}) {
  const dados = await listarAcessos(perfilId);

  // Decisão de destino — pura e testável (ver encaminhamento.js#rotaPosAcessos):
  // cobre a matriz de casos A–F (1 empresa, N empresas, 0 empresas, com/sem
  // Painel Administrativo, com/sem SuperAdmin).
  const rota = rotaPosAcessos(dados, { preferirAdmin });

  if (rota.destino === "superadmin") {
    abrirPainelAdmin({
      mostrarTela,
      aoEntrarEmEmpresa: entrarPorImpersonacao,
      aoSair: sairDeTudo,
      usuario: state.sessao.usuario,
    });
    return;
  }

  if (rota.destino === "auto-tenant") {
    try {
      await selecionarContexto({
        organizacaoId: rota.opcao.organizacaoId,
        unidadeId: rota.opcao.unidadeId ?? null,
      });
      mostrarApp();
      return;
    } catch {
      // Se a entrada automática falhar, cai na seleção, que mostra o motivo.
    }
  }

  mostrarSelecao(dados);
}

// ---------- tela: Selecione seu usuário (Fase F) ----------
function contaLabel() {
  return state.sessao.usuario?.email || state.sessao.usuario?.nome || "—";
}

/**
 * Mostra a tela "Selecione seu usuário". Só chamada quando a conta tem 2+
 * perfis ativos (ou 0, para o estado tratado).
 * @param {{ perfis: Array, semPerfil?: boolean, preferirAdmin?: boolean }} p
 */
function mostrarSelecaoDePerfil({ perfis, semPerfil = false, preferirAdmin = false }) {
  mostrarTela("selecaoPerfil");
  limparPerfilPendente();
  if (semPerfil) { mostrarSemPerfil(contaLabel()); return; }

  const configIncompleta = perfis.some((p) => p.temPin === false);
  montarSelecaoPerfil({
    perfis,
    contaLabel: contaLabel(),
    configIncompleta,
    onEscolher: (perfil) => iniciarPinDoPerfil(perfil, { preferirAdmin }),
  });
}

/** Abre o painel de PIN de um perfil e liga o fluxo de validação. */
function iniciarPinDoPerfil(perfil, { preferirAdmin = false } = {}) {
  abrirPinDoPerfil({
    perfil,
    onVoltar: () => limparPerfilPendente(), // some com a prova/perfil pendente; a lista já reaparece
    onConfirmar: async (pin) => {
      setErroPin(null);
      setPinCarregando(true);
      try {
        const r = await selecionarPerfil({ perfilId: perfil.id, pin });
        if (r?.precisaPin || !r?.profileSelectionToken) {
          setErroPin("PIN inválido.");
          setPinCarregando(false);
          return;
        }
        // PIN ok — a prova está em state.sessao.profileSelectionToken.
        fecharPinDoPerfil();
        await entrarComAcessosDoPerfil({ perfilId: perfil.id, preferirAdmin });
      } catch (e) {
        setPinCarregando(false);
        const cod = e?.codigo;
        if (cod === "CONFIGURACAO_PIN_INCOMPLETA") {
          limparPerfilPendente();
          fecharPinDoPerfil();
          mostrarSelecaoDePerfil({ perfis: state.sessao.perfisDisponiveis, preferirAdmin });
          el("#selp-aviso").textContent = "Esta conta precisa ter os PINs dos usuários configurados pelo administrador.";
          el("#selp-aviso").hidden = false;
          return;
        }
        if (cod === "PIN_TEMPORARIAMENTE_BLOQUEADO") {
          setErroPin(e.message || "Muitas tentativas. Tente novamente mais tarde.");
          return;
        }
        if (e?.status === 404 || e?.status === 403) {
          // perfil sumiu/foi desativado no meio do fluxo -> recarrega a lista
          setErroPin(e.message || "Este usuário não está mais disponível.");
          try {
            const novos = await carregarPerfis();
            if (novos.length < 2) { await encaminhar({ preferirAdmin }); return; }
            mostrarSelecaoDePerfil({ perfis: novos, preferirAdmin });
          } catch { /* mantém o painel com o erro */ }
          return;
        }
        setErroPin(e?.message || "PIN inválido.");
      }
    },
  });
}

/** Recebe o contexto de impersonação vindo do painel e entra no shell tenant. */
function entrarPorImpersonacao(contexto) {
  aplicarContexto(contexto);
  mostrarApp();
  toast(`Você entrou em ${contexto.empresa?.nome ?? "a empresa"} como SuperAdmin.`);
}

async function sairDeTudo() {
  limparRota();
  await logout();
  mostrarLogin();
}

// ---------- ambiente: Painel Administrativo (monitoramento gerencial) ----------
/**
 * Entrada no Painel Administrativo a partir da tela de seleção. O
 * `abrirPainelAdministrativo` valida o acesso REAL em /administrativo/ping
 * antes de trocar de shell — se o acesso foi revogado, cai em
 * `aoAcessoRevogado`. Nenhum Context Token é criado; nenhuma empresa é
 * selecionada.
 */
async function abrirAmbienteAdministrativo({ rota = null } = {}) {
  return abrirPainelAdministrativo({
    rota,
    mostrarTela,
    usuario: state.sessao.usuario,
    aoTrocarAmbiente: voltarParaSelecao,
    aoAcessoRevogado: (msg) => {
      limparRota();
      state.sessao.painelAdministrativo = false;
      el("#sel-painel-adm").hidden = true;
      toast(msg);
      voltarParaSelecao();
    },
  });
}

/**
 * "Trocar ambiente" — volta para a seleção SEM entrar automaticamente em
 * nenhum contexto tenant salvo (por isso não passa por `encaminhar`, que
 * restauraria o contexto). Login e acessos permanecem intactos.
 */
async function voltarParaSelecao() {
  limparRota();
  try {
    const dados = await listarAcessos();
    mostrarSelecao(dados);
  } catch (e) {
    // Sessão caiu de verdade -> login. Contexto/seleção nunca expulsam do sistema.
    if (/sess/i.test(e.message)) { mostrarLogin(); return; }
    toast("Não foi possível carregar seus ambientes: " + e.message);
    mostrarLogin();
  }
}

// ---------- menus de usuário ----------
function fecharMenusUsuario() {
  for (const [chip, menu] of [
    ["#user-chip", "#user-menu"], ["#adm-user-chip", "#adm-user-menu"], ["#chip-unidade", "#unidade-menu"],
  ]) {
    const m = el(menu);
    if (m) m.hidden = true;
    el(chip)?.setAttribute("aria-expanded", "false");
  }
}

function ligarMenuUsuario(chipSel, menuSel) {
  const chip = el(chipSel);
  const menu = el(menuSel);
  if (!chip || !menu) return;
  chip.addEventListener("click", (e) => {
    e.stopPropagation();
    const abrir = menu.hidden;
    fecharMenusUsuario();
    menu.hidden = !abrir;
    chip.setAttribute("aria-expanded", String(abrir));
  });
  menu.addEventListener("click", (e) => e.stopPropagation());
}

// ---------- eventos globais ----------
function wireEventos() {
  ligarSetores();
  el("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const erroBox = el("#login-erro");
    const btn = e.currentTarget.querySelector('button[type="submit"]');
    try {
      erroBox.hidden = true;
      limparCamposInvalidos();
      btn?.classList.add("carregando");
      if (btn) btn.disabled = true;
      bloquearCamposLogin(true);
      await login(el("#login-user").value, el("#login-pass").value);
      // 2º fator: se a conta tem autenticador cadastrado, a sessão está em
      // AAL1 e precisa subir para AAL2 antes de seguir. O backend é a
      // autoridade (gate exige AAL2 onde configurado); isto é só a UX.
      if (await precisaDesafioMfa()) {
        const ok = await abrirDesafioMfa();
        if (!ok) { await logout(); mostrarLogin(); return; }
      }
      await encaminhar();
    } catch (err) {
      erroBox.textContent = err.message;
      erroBox.hidden = false;
      marcarCamposInvalidos();
    } finally {
      btn?.classList.remove("carregando");
      if (btn) btn.disabled = false;
      bloquearCamposLogin(false);
    }
  });

  el("#btn-logout").addEventListener("click", sairDeTudo);
  el("#adm-logout").addEventListener("click", sairDeTudo);
  el("#sel-sair").addEventListener("click", sairDeTudo);
  el("#selp-sair")?.addEventListener("click", sairDeTudo);
  el("#senha-sair").addEventListener("click", sairDeTudo);

  // Definir senha (primeiro acesso): valida, envia, e segue o fluxo normal.
  ["#senha-nova", "#senha-conf"].forEach((sel) =>
    el(sel).addEventListener("input", avaliarRequisitosSenha));

  el("#senha-olho").addEventListener("click", () => {
    const inp = el("#senha-nova");
    const mostrar = inp.type === "password";
    inp.type = mostrar ? "text" : "password";
    el("#senha-olho").classList.toggle("ativo", mostrar);
    el("#senha-olho").setAttribute("aria-label", mostrar ? "Ocultar senha" : "Mostrar senha");
  });

  el("#senha-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const erroBox = el("#senha-erro");
    const btn = el("#senha-btn");
    erroBox.hidden = true;

    const nova = el("#senha-nova").value;
    const conf = el("#senha-conf").value;
    // Barreira local antes de bater no servidor — o backend revalida de todo jeito.
    if (nova.length < 8) return mostrarErroSenha("A senha deve ter ao menos 8 caracteres.");
    if (nova !== conf) return mostrarErroSenha("As senhas não coincidem.");

    try {
      btn.classList.add("carregando");
      btn.disabled = true;
      await definirNovaSenha(nova);
      toast("Senha definida. Bem-vindo!");
      await encaminhar();   // a flag caiu → segue para seleção/painel/app
    } catch (err) {
      if (err.voltarAoLogin) { mostrarLogin(); toast(err.message); return; }
      mostrarErroSenha(err.message);
    } finally {
      btn.classList.remove("carregando");
      btn.disabled = false;
    }
  });

  // Trocar unidade / trocar de empresa: encerra só o CONTEXTO e volta para a
  // seleção (login continua de pé). O botão do menu do usuário e o "Trocar de
  // empresa" do seletor global do topbar levam ao mesmo lugar — trocar
  // unidade DENTRO da empresa atual tem um caminho mais rápido, direto no
  // seletor global (ver trocarUnidadeRapido), que não passa por aqui.
  const trocarDeEmpresa = async () => {
    fecharMenusUsuario();
    await encerrarContexto();
    await encaminhar();
  };
  el("#um-trocar").addEventListener("click", trocarDeEmpresa);
  el("#um2-empresas").addEventListener("click", trocarDeEmpresa);

  el("#um-conta").addEventListener("click", () => {
    fecharMenusUsuario();
    irPara("configuracoes");
  });

  el("#um-painel").addEventListener("click", async () => {
    fecharMenusUsuario();
    await encaminhar({ preferirAdmin: true });
  });

  el("#sel-admin").addEventListener("click", () => encaminhar({ preferirAdmin: true }));
  el("#sel-painel-adm").addEventListener("click", abrirAmbienteAdministrativo);

  el("#adm-um-empresas").addEventListener("click", async () => {
    fecharMenusUsuario();
    await encerrarContexto();
    mostrarSelecao(await listarAcessos());
  });

  // Sair da empresa (fim da impersonação) — volta ao painel da plataforma.
  el("#imp-sair").addEventListener("click", async () => {
    await encerrarContexto();
    await encaminhar({ preferirAdmin: true });
    toast("Você saiu da empresa e voltou ao painel da plataforma.");
  });

  ligarMenuUsuario("#user-chip", "#user-menu");
  ligarMenuUsuario("#adm-user-chip", "#adm-user-menu");
  ligarMenuUsuario("#chip-unidade", "#unidade-menu");
  document.addEventListener("click", fecharMenusUsuario);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") fecharMenusUsuario(); });

  // Sessão expirada (401): o login caiu, volta para o login.
  // Trava de reentrada (mesmo princípio da conta inativa logo abaixo): vários 401 em voo, ou um 401 durante o próprio
  // encerramento, disparam o evento de novo — sem a trava, cada um abria outro logout.
  let encerrandoSessao = false;
  document.addEventListener("app:sessao-expirada", async () => {
    if (encerrandoSessao) return;
    encerrandoSessao = true;
    try { await logout(); mostrarLogin(); } finally { encerrandoSessao = false; }
  });

  // Conta BLOQUEADA no meio do uso (403 CONTA_INATIVA): nada de reentrada automática. Encerra o contexto (app:logout fecha o
  // Modo TV e tira os dados da tela; o servidor revoga o que ainda der), derruba o login local e mostra o login com o motivo.
  // Trava contra repetição: o próprio encerramento chama a API e receberia o mesmo 403.
  let encerrandoContaInativa = false;
  document.addEventListener("app:conta-inativa", async (e) => {
    if (encerrandoContaInativa) return;
    encerrandoContaInativa = true;
    try { await logout(); } finally { encerrandoContaInativa = false; }
    mostrarLogin();
    const caixa = el("#login-erro");
    if (caixa) { caixa.textContent = e.detail || "Usuário inativo. Contate o administrador."; caixa.hidden = false; }
  });
  // MFA exigida pelo backend numa rota protegida (enforcement ligado): a sessão
  // é válida, só falta o 2º fator. Pede o código e, se verificar, recarrega.
  document.addEventListener("app:mfa-requerida", async () => {
    const ok = await abrirDesafioMfa();
    if (ok) document.dispatchEvent(new CustomEvent("app:reload"));
  });

  // Contexto inválido (409): o login está bom, só o contexto caiu. Volta para
  // a seleção — expulsar o usuário do sistema aqui seria desproporcional.
  document.addEventListener("app:contexto-invalido", async (e) => {
    toast(e.detail || "Contexto encerrado. Escolha a unidade novamente.");
    try { await encaminhar(); } catch { mostrarLogin(); }
  });

  // Configurações mudou algo do contexto (ex.: nome da unidade) — repinta a
  // topbar e o seletor SEM novo login. O detalhe traz a unidade já
  // atualizada; a lista do seletor é rebuscada fresca (tolerante a falha).
  document.addEventListener("app:contexto-atualizado", async (e) => {
    const u = e.detail?.unidade;
    if (u?.id && state.sessao.unidade?.id === u.id) {
      state.sessao.unidade = { ...state.sessao.unidade, ...u };
    }
    try { await listarUnidadesContexto(); } catch { /* chip fica informativo */ }
    atualizarCabecalho();
  });

  // Atalhos de Configurações → módulo dono da configuração. irPara já recusa rota sem acesso (cai na primeira acessível).
  document.addEventListener("app:navegar", (e) => { if (typeof e.detail?.rota === "string") irPara(e.detail.rota); });

  // "Selecionar unidade" dentro do aviso de um módulo bloqueado (item 11) —
  // abre o MESMO seletor global do topbar, nunca um fluxo paralelo (item 10).
  // Se não houver outra unidade pra oferecer (chip desabilitado), avisa em
  // vez de não fazer nada silenciosamente.
  document.addEventListener("app:abrir-seletor-unidade", () => {
    const chip = el("#chip-unidade");
    if (!chip || chip.disabled) { toast("Nenhuma outra unidade disponível para selecionar."); return; }
    chip.click();
  });

  // CTA "Selecionar tabelas oficiais" (Indicadores de Rentabilidade bloqueados
  // no Dashboard iFood) — reaproveita a tela EXISTENTE de Configurações →
  // Tabelas Comerciais, DA UNIDADE ANALISADA (`detail.unidadeId`): se ela não
  // for a da sessão, troca o contexto pelo mesmo caminho autorizado do seletor
  // do topbar antes de abrir (ver abrirTabelasComerciais.js). Ao voltar ao
  // Dashboard iFood, renderDashboardExecutivo rebusca o mês e reavalia o bloqueio.
  document.addEventListener(EVENTO_ABRIR_TABELAS_OFICIAIS, (e) => abrirTabelasComerciaisDaUnidade(e.detail ?? {}, {
    unidadeDaSessao: () => state.sessao.unidade?.id ?? null,
    trocarUnidade: (unidadeId) => trocarUnidadeDoContexto({ unidadeId }),
    recarregarApp: () => mostrarApp({ rotaInicial: "configuracoes" }),
    irPara,
    rotaAtual: () => state.rota,
    abrirSecao: abrirSecaoConfiguracoes,
    avisar: toast,
  }));

  // Mostrar/ocultar senha (UI apenas — não altera a lógica de login)
  const toggleSenha = el("#toggle-senha");
  if (toggleSenha) {
    toggleSenha.addEventListener("click", () => {
      const inp = el("#login-pass");
      const mostrar = inp.type === "password";
      inp.type = mostrar ? "text" : "password";
      toggleSenha.classList.toggle("ativo", mostrar);
      toggleSenha.setAttribute("aria-label", mostrar ? "Ocultar senha" : "Mostrar senha");
    });
  }

  el("#canal").addEventListener("change", (e) => definirCanal(e.target.value));
  el("#tabela").addEventListener("change", (e) => definirComparacao(e.target.value));

  document.addEventListener("app:reload", carregar);
  document.addEventListener("app:voltar-tabela-oficial", () => definirComparacao(VALOR_OFICIAL));

  // topbar: refresh manual + sino de notificações + Agente Crescer
  el("#btn-refresh")?.addEventListener("click", carregar);
  el("#btn-notif")?.addEventListener("click", () => irPara("dashboard"));
  el("#btn-agente")?.addEventListener("click", alternarPainel);

  // menu mobile
  el("#btn-menu").addEventListener("click", () => el("#app").classList.toggle("menu-aberto"));
  el("#backdrop").addEventListener("click", () => el("#app").classList.remove("menu-aberto"));
  // menu lateral retrátil (desktop/tablet ≥ 901 px; abaixo continua a gaveta acima)
  instalarMenuRetratil({ shell: el("#app"), sidebar: el("#sidebar"), menu: el("#menu"), ancora: el("#sidebar .sidebar-footer"), desktopMin: 901 });

  // ações da tabela + clique no nome (delegação — funciona após re-render)
  el("#view").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-acao]");
    if (btn) {
      const row = getLinha(btn.dataset.idx);
      const fn = acoes[btn.dataset.acao];
      if (row && fn) fn(row);
      return;
    }
    const link = e.target.closest(".prod-link");
    if (link) {
      const row = getLinha(link.dataset.idx);
      if (row?.produto_id) abrirProdutoModal(row.produto_id);
    }
  });
}

// ---------- boot ----------
async function boot() {
  aplicarTemaSalvo();
  wireEventos();
  initTooltips();
  // Independe de login: mesmo a tela de login pode estar rodando um deploy já superado.
  iniciarVerificacaoVersao();
  // Só liga os gatilhos (troca de contexto/logout) — a conexão de verdade só
  // acontece quando resetarEscopoDeContexto() disparar pela 1ª vez (dentro de
  // mostrarApp/encaminhar, mais abaixo). Ver realtime/realtimeManager.js.
  iniciarRealtime();
  // Renovação automática do contexto: só age para o perfil de exibição (computador da TV); para os demais é inerte.
  iniciarRenovacaoAutomatica();
  try {
    if (await restaurarSessao()) await encaminhar();
    else mostrarLogin();
  } catch {
    mostrarLogin();
  }
}
boot();
