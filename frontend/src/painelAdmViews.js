// As telas do PAINEL ADMINISTRATIVO — central de acompanhamento cross-tenant.
//
// Telas reais consumindo /api/v1/administrativo/*. Nenhuma view opera sob
// contexto de empresa — não há req.tenant, não há Context Token. A navegação
// para o detalhe de uma empresa ou o calendário de uma unidade é interna ao
// painel (pilha em painelAdm.js), NÃO uma troca de contexto.
//
// PERÍODO ATIVO: todas as chamadas levam `mes=AAAA-MM` (o período escolhido no
// cabeçalho). O período atravessa a navegação interna — abrir uma empresa ou
// uma unidade não perde o mês que o gestor estava olhando.
//
// Padrão de cada tela: um CONSTRUTOR PURO `htmlX(dados)` -> string (testável
// sem DOM) + o orquestrador `renderViewPadm` que busca, injeta e liga eventos,
// tratando loading (skeleton) / erro / vazio. `null` do backend nunca vira
// número.

import { el, els, escapeHtml, normalizarBusca } from "./utils.js";
import { icon } from "./icons.js";
import { painelAdmApi } from "./painelAdmApi.js";
import { travarScroll, destravarScroll, resetScrollLock } from "./scrollLock.js";
import { renderPerformance } from './performance.js';
import { renderNucleoMentorados, sairNucleo } from './nucleoMentorados.js';
import { renderSiteInstitucional, sairSiteInstitucional } from './siteInstitucional.js';
import { renderGestaoCrescer, sairGestaoCrescer } from './gestaoCrescer.js';
import { renderDesenvolvimento, montarCardDesenvolvimento } from './desenvolvimento.js';
import { renderCentral, pararCentral, recarregarCentral } from './central/centralComunicacao.js';
import { ligarGrupoInterno } from './central/centralGrupoInterno.js';
import { SECOES_PDF, secoesPadrao, gerarPdf, previewPdf, nomeArquivoPdf } from "./painelAdmPdf.js";
import {
  card, cards, secao, carregando, erro, vazio, busca, metrica, barraSaude,
  chipCriticidade, chipCategoria, chip, notaHerdada,
  fmtPct, fmtConformidade, fmtNum, fmtData, fmtDataCurta, fmtMesLongo, fmtDiasPendentes,
  CATEGORIA_D1, CRITICIDADE, ORDEM_ACAO, EXPLICACAO_D1, estadoDiaCalendario, rotuloFinanceiroDia,
  realce, seloPendencia, blocoEmpresa, filtroSeveridade, filtrarEmpresas,
  contagensEmpresas, severidadeDe, qtdPendentes, linhaUnidadePendente,
  fmtDinheiro, fmtDinheiroCurto, fmtVariacao, fmtVariacaoPP,
  tomVariacao, seloProvisorio, textoCobertura, linhaRanking, barrasEvolucao,
} from "./painelAdmUi.js";
import {
  htmlStatusWhatsappEmpresa, htmlAlavancasEmpresa, htmlDestinatarios, htmlAlertasRecentes, htmlLimitesEmpresa, htmlResultadoDryRun, htmlSimulacaoEDiagnostico, grupo,
} from "./painelAdmEmpresaWhatsapp.js";
import {
  htmlCabecalhoCentral, htmlCardsSaude, htmlSaudeComunicacao, htmlFluxoComunicacao, htmlEmpresasCentral, htmlHistoricoCentral, htmlDetalheMensagem,
  htmlConfiguracoesCentral, htmlDisponibilidadeIfood, htmlResumoEmpresas, chipWhatsappEmpresa, htmlAbaTeste, htmlModalTeste, htmlAbasCentral, testeTerminou,
} from "./painelAdmCentral.js";
// Reaproveita a MESMA tabela/gráfico de Indicadores de Rentabilidade do
// Dashboard iFood do tenant — nunca uma segunda implementação paralela de
// metas/limite/status. `renderIndicadores` é puro no payload de
// /unidades/:id/dashboard (mesmo formato de `obterMes`). Vem de um módulo
// PRÓPRIO (sem a infra de realtime/agente/contexto do tenant) — nunca de
// dashboardExecutivo.js diretamente, que arrasta dependências tenant-only.
import { renderIndicadores } from "./dashboardExecutivoIndicadoresTabela.js";
import { fmtPctRentabilidade } from "./dashboardExecutivoRentabilidade.js";

/** Áreas gerenciais existentes e agenda oficial do desenvolvimento. */
export const TELAS_PADM = [
  { id: "visao-geral-rede", label: "Visão Geral da Rede", icone: "activity" },
  { id: "visao-geral", label: "Monitoramento Dashboard iFood", icone: "target" },
  { id: 'performance', label: 'Central de Performance', icone: 'target' },
  { id: "diario",      label: "Monitoramento Diário", icone: "calendar" },
  { id: "pendencias",  label: "Pendências",           icone: "alert-triangle" },
  { id: "empresas",    label: "Empresas",             icone: "building" },
  { id: "comunicacao", label: "Comunicação",          icone: "message-circle" },
  { id: "nucleo-mentorados", label: "Núcleo Mentorados", icone: "trending-up" },
  { id: "site-institucional", label: "Site Institucional", icone: "layers" },
  { id: "gestao-crescer", label: "Gestão Crescer", icone: "wallet" },
  { id: "mentorados",  label: "Rede de Associados",   icone: "users" },
  { id: "relatorios",  label: "Relatórios",           icone: "archive" },
  { id: 'desenvolvimento', label: 'Agenda de Demandas', icone: 'calendar' },
];

const view = () => el("#padm-view");

// Filtros server-side do Monitoramento Diário — persistem entre re-renders da
// própria tela; zeram ao trocar de aba (painelAdm.js). O período NÃO mora aqui:
// é global do painel e chega por `opts.mes`.
export const filtrosDiario = { data: "", organizacaoId: "", status: "", criticidade: "" };
export function resetFiltrosDiario() {
  filtrosDiario.data = ""; filtrosDiario.organizacaoId = "";
  filtrosDiario.status = ""; filtrosDiario.criticidade = "";
}

/**
 * Estado das telas de IDENTIFICAÇÃO (Empresas e Pendências). Vive aqui porque
 * é preferência de leitura do gestor, não dado do servidor: nenhuma dessas
 * escolhas refaz chamada de rede — tudo filtra/reagrupa o que já veio.
 */
/**
 * Filtros globais da VISÃO GERAL DA REDE — resolvidos no SERVIDOR (cada
 * indicador/gráfico/ranking da resposta já vem filtrado). Mudar qualquer um
 * refaz a chamada; `termo` é debatido antes de refazer (ver `ligarVisaoRede`).
 */
export const viewVisaoRede = { organizacaoId: "", unidadeId: "", modalidade: "", situacao: "", termo: "" };
export function resetFiltrosVisaoRede() {
  viewVisaoRede.organizacaoId = ""; viewVisaoRede.unidadeId = ""; viewVisaoRede.modalidade = "";
  viewVisaoRede.situacao = ""; viewVisaoRede.termo = "";
  ultimoDados.visaoRede = null;
}
export const viewEmpresas = { filtro: "todas", termo: "" };
export const viewPendencias = { agrupar: "empresa", filtro: "todas", termo: "" };
/** Busca (nome/e-mail) da tela "Rede de Associados" — preferência de leitura, não refaz rede.
 *  (nomes internos seguem `mentorados`: id da aba, rota /mentorados, funções.) */
export const viewMentorados = { termo: "" };
/** Estado interno da área Comunicação: aba ativa e busca/filtros de cada sub-lista. */
export const viewComunicacao = {
  filtro: "todos", // filtro da aba Empresas (resolvido no servidor)
  aba: "visao-geral", termo: "",
  filaPagina: 1, historicoPagina: 1, historicoStatus: "",
  /** Filtros do Histórico de Mensagens (Central, H.4-B.5). */
  hist: { organizacaoId: "", unidadeId: "", status: "", origem: "", desde: "", ate: "", busca: "" },
};
/**
 * Aba interna da área Relatórios + escopo dos rankings.
 * `semana`: dia de início do BLOCO semanal (AAAA-MM-DD) analisado nas abas
 * Lucratividade e Rentabilidade — bloco fixo do mês (1: 01–07 · 2: 08–14 ·
 * 3: 15–21 · 4: 22–fim). `null` = bloco que contém D-1 (o backend resolve). As
 * demais chaves são preferência de leitura das abas semanais — nenhuma refaz rede.
 */
export const viewRelatorios = {
  aba: "resumo", escopo: "empresas",
  semana: null,
  lucModelo: "todos", lucBusca: "",
  ordFat: { col: "faturamento", dir: "desc" },   // ranking de faturamento (unidades)
  ordDed: { col: "folgaLimitePp", dir: "desc" }, // eficiência de deduções (unidades)
  rentBusca: "", ordRent: { col: "rentabilidadePct", dir: "desc" },
};
/** Seções marcadas no modal do PDF — preferência de leitura, não dado. */
export const secoesPdf = secoesPadrao();
export function resetSecoesPdf() { Object.assign(secoesPdf, secoesPadrao()); }
export function resetFiltrosIdentificacao() {
  resetFiltrosVisaoRede();
  viewEmpresas.filtro = "todas"; viewEmpresas.termo = "";
  viewPendencias.agrupar = "empresa"; viewPendencias.filtro = "todas"; viewPendencias.termo = "";
  viewMentorados.termo = "";
  viewRelatorios.aba = "resumo"; viewRelatorios.escopo = "empresas";
  viewRelatorios.semana = null;
  viewRelatorios.lucModelo = "todos"; viewRelatorios.lucBusca = "";
  viewRelatorios.ordFat = { col: "faturamento", dir: "desc" };
  viewRelatorios.ordDed = { col: "folgaLimitePp", dir: "desc" };
  viewRelatorios.rentBusca = ""; viewRelatorios.ordRent = { col: "rentabilidadePct", dir: "desc" };
  ultimoDados.lucratividade = null; ultimoDados.semanaCarregada = null;
}

// ---------------------------------------------------------------------------
// Orquestrador
// ---------------------------------------------------------------------------

/** Ganchos injetados por painelAdm.js: navegação interna + acesso revogado. */
let nav = { abrirEmpresa() {}, abrirUnidade() {}, abrirCalendario() {}, irParaTela() {}, voltar() {}, mudarPeriodo() {}, recarregar() {}, aoAcessoRevogado: null };
export function ligarNavegacao(ganchos) { nav = { ...nav, ...ganchos }; }

/** Silhueta de carregamento por tipo de tela. */
const FORMA_SK = { calendario: "calendario", pendencias: "lista", empresas: "lista", diario: "lista", mentorados: "lista" };
const formaDe = (entrada) =>
  entrada.tipo === "calendario" ? "calendario" : (FORMA_SK[entrada.id] ?? "painel");

/**
 * Renderiza uma entrada da pilha de navegação do painel.
 * @param {{tipo: "tela"|"empresa"|"unidade"|"calendario", id?: string, empresaId?: string, empresaNome?: string, unidadeId?: string, unidadeNome?: string}} entrada
 * @param {{api?: typeof painelAdmApi, mes?: string}} [opts] `mes` = período ativo (AAAA-MM)
 */
export async function renderViewPadm(entrada = { tipo: "tela", id: "visao-geral" }, opts = {}) {
  const api = opts.api ?? painelAdmApi;
  const mes = opts.mes || undefined;
  const v = view();
  if (!v) return;
  // Toda troca de tela do painel passa por aqui — zera qualquer trava de
  // scroll deixada por um painel/sheet da tela anterior que não foi fechado
  // pelo próprio botão de fechar (ex.: o gestor clicou num item de dentro do
  // painel de cards pra ir direto pra empresa/unidade). Ver scrollLock.js.
  resetScrollLock();
  pararCentral();   // toda troca de tela encerra a Central (timers, assistente de conexão, listeners)
  if (entrada.id === 'comunicacao') return renderCentralComunicacao(v, api);
  sairNucleo();
  sairSiteInstitucional();
  sairGestaoCrescer();
  if (entrada.id === 'nucleo-mentorados') return renderNucleoMentorados(v, api, nav.aoAcessoRevogado);
  if (entrada.id === 'site-institucional') return renderSiteInstitucional(v, api, nav.aoAcessoRevogado);
  if (entrada.id === 'gestao-crescer') return renderGestaoCrescer(v, api, nav.aoAcessoRevogado);
  if (entrada.id === 'performance') return renderPerformance(v, api, mes, nav.aoAcessoRevogado);
  if (entrada.id === 'desenvolvimento') return renderDesenvolvimento(v, api, nav.aoAcessoRevogado);


  v.innerHTML = carregando(formaDe(entrada));
  try {
    if (entrada.tipo === "empresa") {
      const dados = await api.detalheEmpresa(entrada.empresaId, { mes });
      v.innerHTML = htmlDetalheEmpresa(dados);
      ligarDetalhe();
    } else if (entrada.tipo === "calendario") {
      const dados = await api.calendarioUnidade(entrada.unidadeId, mes);
      v.innerHTML = htmlCalendario(dados, entrada.unidadeNome);
      ligarCalendario({
        api,
        unidadeId: entrada.unidadeId,
        unidadeNome: entrada.unidadeNome ?? dados?.unidade?.unidadeNome,
        motivos: dados?.motivos,
      });
    } else if (entrada.tipo === "unidade") {
      const dados = await api.dashboardOperacaoUnidade(entrada.unidadeId, mes);
      v.innerHTML = htmlDetalheUnidade(dados, entrada);
      ligarDetalheUnidade(dados, entrada);
    } else if (entrada.id === "visao-geral-rede") {
      ultimoDados.apiAtual = api;
      ultimoDados.visaoRede = await api.visaoGeralRede({ mes, ...filtrosVisaoRedeParaApi() });
      ultimoDados.mesAtivo = mes ?? null;
      pintarVisaoRede();
    } else if (entrada.id === "diario") {
      const dados = await api.monitoramentoDiario(filtrosSemVazio(mes));
      v.innerHTML = htmlDiario(dados, filtrosDiario);
      ligarDiario(api, mes);
    } else if (entrada.id === "relatorios") {
      ultimoDados.apiAtual = api;
      ultimoDados.relatorio = await api.relatorioResumo({ mes });
      ultimoDados.evolucao = await api.relatorioEvolucao({ mes });
      ultimoDados.mesAtivo = mes ?? null;
      pintarRelatorios();
    } else if (entrada.id === "pendencias") {
      ultimoDados.pendencias = await api.pendencias({ mes });
      pintarPendencias();
    } else if (entrada.id === "empresas") {
      ultimoDados.empresas = await api.empresas({ mes });
      pintarEmpresas();
    } else if (entrada.id === "mentorados") {
      ultimoDados.mentorados = await api.mentorados();
      pintarMentorados();
    } else {
      v.innerHTML = htmlVisaoGeral(await api.visaoGeral({ mes }));
      ligarLista();
      montarCardDesenvolvimento(v, api, () => nav.irParaTela('desenvolvimento'));
    }
  } catch (e) {
    if (e && e.status === 403) {
      nav.aoAcessoRevogado?.(e.message || "Seu acesso ao Painel Administrativo não está mais disponível.");
      return;
    }
    v.innerHTML = erro(e);
  }
}

/**
 * Última resposta de cada tela de identificação. Trocar filtro, agrupamento ou
 * busca REPINTA a partir daqui — nenhuma dessas ações é uma pergunta nova ao
 * servidor, e o gestor não deve pagar latência para reordenar o que já viu.
 */
const ultimoDados = {
  visaoRede: null,
  empresas: null, pendencias: null, relatorio: null, evolucao: null, mesAtivo: null, apiAtual: null,
  lucratividade: null, semanaCarregada: null, mentorados: null,
  comunicacaoApi: null, comunicacaoEmpresas: null, comunicacaoDisponibilidade: null, comunicacaoAtivacao: null, comunicacaoResumo: null, comunicacaoOrgs: null, comunicacaoFila: null, comunicacaoHistorico: null, comunicacaoMensagens: null, comunicacaoConfig: null, comunicacaoTestes: null,
};

/** `true` para as abas semanais (Lucratividade / Rentabilidade). */
const abaSemanal = (aba) => aba === "lucratividade" || aba === "rentabilidade";

function pintarRelatorios() {
  const v = view();
  if (!v || !ultimoDados.relatorio) return;

  const semanal = abaSemanal(viewRelatorios.aba);
  const chaveSemana = viewRelatorios.semana ?? "corrente";

  // Aba semanal e o pacote em cache não é o da semana pedida -> skeleton + fetch.
  if (semanal && ultimoDados.semanaCarregada !== chaveSemana) {
    ultimoDados.lucratividade = null;
    v.innerHTML = htmlRelatorios(ultimoDados.relatorio, ultimoDados.evolucao, viewRelatorios, null);
    ligarRelatorios();
    carregarLucratividade();
    return;
  }

  v.innerHTML = htmlRelatorios(ultimoDados.relatorio, ultimoDados.evolucao, viewRelatorios, ultimoDados.lucratividade);
  ligarRelatorios();
}

/** Busca o pacote semanal e repinta. Sincroniza `viewRelatorios.semana` com o início do bloco que o backend resolveu. */
async function carregarLucratividade() {
  const api = ultimoDados.apiAtual ?? painelAdmApi;
  try {
    const pacote = await api.relatorioLucratividade({ semana: viewRelatorios.semana || undefined });
    // CONTRATO: o ranking é por unidade -> `unidades` é sempre um array. Se vier
    // outra coisa (ex.: backend desatualizado servindo o contrato antigo
    // `empresas`/`lojas`), falha ALTO em vez de renderizar tabelas vazias em
    // silêncio — foi exatamente esse silêncio que escondeu um servidor stale.
    if (!pacote || !Array.isArray(pacote.unidades)) {
      const err = new Error("Resposta inesperada do relatório semanal (sem `unidades`). O servidor pode estar desatualizado — recarregue a página ou reinicie o backend.");
      err.status = pacote ? 200 : 0;
      throw err;
    }
    ultimoDados.lucratividade = pacote;
    viewRelatorios.semana = pacote?.semana?.inicio ?? viewRelatorios.semana;
    ultimoDados.semanaCarregada = viewRelatorios.semana ?? "corrente";
    // se o gestor trocou de aba enquanto carregava, respeita a escolha atual
    if (abaSemanal(viewRelatorios.aba)) pintarRelatorios();
  } catch (e) {
    if (e && e.status === 403) {
      nav.aoAcessoRevogado?.(e.message || "Seu acesso ao Painel Administrativo não está mais disponível.");
      return;
    }
    const v = view();
    if (v) v.innerHTML = erro(e);
  }
}

function ligarRelatorios() {
  ligarNav();
  els("[data-padm-aba]").forEach((b) =>
    b.addEventListener("click", () => { viewRelatorios.aba = b.dataset.padmAba; pintarRelatorios(); }));
  els("[data-padm-escopo]").forEach((b) =>
    b.addEventListener("click", () => { viewRelatorios.escopo = b.dataset.padmEscopo; pintarRelatorios(); }));
  el('[data-padm-acao="csv"]')?.addEventListener("click", aoExportarCsv);
  el('[data-padm-acao="pdf"]')?.addEventListener("click", () => abrirModalPdf());

  // Navegação semanal — força recarga (a semana muda o pacote inteiro).
  els("[data-padm-semana]").forEach((b) => b.addEventListener("click", () => {
    if (b.disabled) return;
    const base = viewRelatorios.semana ?? semanaDe(hojeIsoLocal()).inicio;
    const acao = b.dataset.padmSemana;
    viewRelatorios.semana = acao === "atual" ? null
      : acao === "anterior" ? deslocarSemana(base, -1)
      : deslocarSemana(base, 1);
    pintarRelatorios();
  }));

  // Filtro de modelo / ordenação por coluna — só repintam do cache.
  els("[data-padm-luc-modelo]").forEach((b) => b.addEventListener("click", () => {
    viewRelatorios.lucModelo = b.dataset.padmLucModelo; pintarRelatorios();
  }));
  els("[data-padm-ord]").forEach((th) => th.addEventListener("click", () => {
    const [alvo, col] = th.dataset.padmOrd.split(":");
    const ord = { fat: viewRelatorios.ordFat, ded: viewRelatorios.ordDed, rent: viewRelatorios.ordRent }[alvo];
    if (!ord) return;
    ord.dir = ord.col === col && ord.dir === "desc" ? "asc" : "desc";
    ord.col = col;
    pintarRelatorios();
  }));
  ligarBuscaCampo("#padm-busca-luc", (val) => { viewRelatorios.lucBusca = val; });
  ligarBuscaCampo("#padm-busca-rent", (val) => { viewRelatorios.rentBusca = val; });
}

/** Exporta a aba corrente: as semanais têm CSV próprio; as demais, o relatório mensal. */
function aoExportarCsv() {
  if (viewRelatorios.aba === "lucratividade") return baixarCsvSemanal("lucratividade");
  if (viewRelatorios.aba === "rentabilidade") return baixarCsvSemanal("rentabilidade");
  return baixarCsv(ultimoDados.relatorio, viewRelatorios);
}

/** Busca com debounce que devolve o foco ao campo recriado (padrão da área). */
function ligarBuscaCampo(seletor, aplicar) {
  const inp = el(seletor);
  if (!inp) return;
  let t;
  inp.addEventListener("input", () => {
    clearTimeout(t);
    const valor = inp.value;
    t = setTimeout(() => {
      aplicar(valor);
      pintarRelatorios();
      const novo = el(seletor);
      if (novo) { novo.focus(); novo.setSelectionRange?.(valor.length, valor.length); }
    }, 160);
  });
}

function pintarEmpresas() {
  const v = view();
  if (!v || !ultimoDados.empresas) return;
  v.innerHTML = htmlEmpresas(ultimoDados.empresas, viewEmpresas);
  ligarNav();
  ligarBarraIdentificacao({
    estado: viewEmpresas, buscaId: "#padm-busca-empresas", repintar: pintarEmpresas,
  });
}

function pintarPendencias() {
  const v = view();
  if (!v || !ultimoDados.pendencias) return;
  v.innerHTML = htmlPendencias(ultimoDados.pendencias, viewPendencias);
  ligarNav();
  ligarBarraIdentificacao({
    estado: viewPendencias, buscaId: "#padm-busca-pendencias", repintar: pintarPendencias, comAgrupar: true,
  });
}

/** Filtros preenchidos + o período ativo. Chave ausente ≠ chave `undefined`. */
const filtrosSemVazio = (mes) => {
  const o = {};
  if (mes) o.mes = mes;
  for (const [k, val] of Object.entries(filtrosDiario)) if (val) o[k] = val;
  return o;
};

/** Faixa de contexto do período — repetida no topo de cada tela de dados. */
// ---------------------------------------------------------------------------
// VISÃO GERAL DA REDE — central de inteligência financeira cross-tenant.
// Reaproveita os MESMOS indicadores (faturamento/deduções) e a mesma meta por
// modelo logístico do Dashboard iFood; o motor mora em
// `administrativo.visaoRede.js` (backend). Aqui só o CONSTRUTOR PURO de HTML
// + a orquestração (buscar, filtrar no servidor, repintar).
// ---------------------------------------------------------------------------

/** 4 estados -> {classe, rotulo} dos chips já estilizados do painel. */
const SITUACAO_REDE_UI = {
  em_dia: { classe: "ok", rotulo: "Saudável" },
  atencao: { classe: "atencao", rotulo: "Atenção" },
  critica: { classe: "critico", rotulo: "Crítico" },
  sem_dados: { classe: "muted", rotulo: "Sem dados" },
};
const chipSituacaoRede = (sit) => `<span title="Situação financeira baseada em Total de deduções dos Indicadores de Rentabilidade">${chip(SITUACAO_REDE_UI[sit?.chave] ?? SITUACAO_REDE_UI.sem_dados)}</span>`;
const ROTULO_MODALIDADE = { marketplace: "Marketplace", full_service: "Full Service", misto: "Misto (Marketplace / Full Service)" };

function filtrosVisaoRedeParaApi() {
  const f = {};
  if (viewVisaoRede.organizacaoId) f.organizacaoId = viewVisaoRede.organizacaoId;
  if (viewVisaoRede.unidadeId) f.unidadeId = viewVisaoRede.unidadeId;
  if (viewVisaoRede.modalidade) f.modalidade = viewVisaoRede.modalidade;
  if (viewVisaoRede.situacao) f.situacao = viewVisaoRede.situacao;
  if (viewVisaoRede.termo) f.busca = viewVisaoRede.termo;
  return f;
}

/** Refaz a chamada ao servidor com os filtros atuais e repinta. Usado por todo select/busca da tela. */
async function recarregarVisaoRede() {
  const v = view();
  if (!v) return;
  const api = ultimoDados.apiAtual ?? painelAdmApi;
  v.innerHTML = carregando("painel");
  try {
    ultimoDados.visaoRede = await api.visaoGeralRede({ mes: ultimoDados.mesAtivo, ...filtrosVisaoRedeParaApi() });
    pintarVisaoRede();
  } catch (e) {
    if (e && e.status === 403) { nav.aoAcessoRevogado?.(e.message); return; }
    v.innerHTML = erro(e);
  }
}

function pintarVisaoRede() {
  const v = view();
  if (!v || !ultimoDados.visaoRede) return;
  v.innerHTML = htmlVisaoGeralRede(ultimoDados.visaoRede);
  ligarVisaoRede();
}

/** Explicação acessível de cada indicador do topo — exigência da Fase 2.1 (cada card explica o que mostra). */
const AJUDA_CARD_REDE = {
  faturamento: "Soma do faturamento de todas as unidades monitoradas no período (snapshot acumulado do mês).",
  taxas: "Taxas e comissões do iFood (inclui taxa de entregadores), somadas de todas as unidades.",
  servicos: "Serviços e promoções contratados/aplicados no período, somados de todas as unidades.",
  deducoes: "Taxas/comissões + serviços/promoções + outros ajustes — tudo que reduz o faturamento bruto.",
  percentual: "Deduções totais ÷ faturamento bruto da rede (nunca a média dos percentuais de cada loja).",
  receita: "Faturamento bruto menos as deduções totais, mais ajustes a favor da loja.",
  analisadas: "Unidades com módulo Dashboard iFood ativo e elegíveis no período selecionado.",
  atencao: "Unidades com Total de deduções acima da meta ideal e dentro do limite dos Indicadores de Rentabilidade.",
  criticas: "Unidades com Total de deduções acima do limite dos Indicadores de Rentabilidade.",
  evolucao: "Variação do faturamento da rede frente ao mesmo intervalo de dias do mês anterior.",
};

function htmlCardsRede(d) {
  const r = d.rede ?? {};
  const tomVar = tomVariacao(r.variacaoFaturamento);
  return cards([
    card({ label: "Faturamento bruto da rede", valor: fmtDinheiro(r.faturamento), icone: "banknote", nota: AJUDA_CARD_REDE.faturamento }),
    card({ label: "Taxas e comissões", valor: fmtDinheiro(r.taxasComissoes), icone: "credit-card", nota: AJUDA_CARD_REDE.taxas }),
    card({ label: "Serviços e promoções", valor: fmtDinheiro(r.servicosPromocoes), icone: "shopping-cart", nota: AJUDA_CARD_REDE.servicos }),
    card({ label: "Deduções totais", valor: fmtDinheiro(r.deducoes), icone: "trending-down", nota: AJUDA_CARD_REDE.deducoes }),
    card({ label: "% de deduções sobre faturamento", valor: fmtPct((r.deducoesPct ?? null) != null ? r.deducoesPct / 100 : null), icone: "pie-chart", nota: AJUDA_CARD_REDE.percentual }),
    card({ label: "Receita após deduções", valor: fmtDinheiro(r.receitaLiquida), icone: "trending-up", nota: AJUDA_CARD_REDE.receita }),
    card({ label: "Unidades analisadas", valor: fmtNum(r.unidadesMonitoradas), icone: "store", nota: AJUDA_CARD_REDE.analisadas }),
    card({ label: "Unidades em atenção", valor: fmtNum(r.unidadesEmAtencao), icone: "alert-triangle", tom: (r.unidadesEmAtencao ?? 0) > 0 ? "atencao" : "neutro", nota: AJUDA_CARD_REDE.atencao }),
    card({ label: "Unidades críticas", valor: fmtNum(r.unidadesCriticas), icone: "alert-triangle", tom: (r.unidadesCriticas ?? 0) > 0 ? "critico" : "neutro", nota: AJUDA_CARD_REDE.criticas }),
    card({
      label: "Evolução vs. mês anterior", valor: r.variacaoFaturamento != null ? `${tomVar.seta} ${fmtVariacao(r.variacaoFaturamento)}` : "—",
      icone: "activity", tom: tomVar.classe === "ok" ? "ok" : tomVar.classe === "critico" ? "critico" : "neutro", nota: AJUDA_CARD_REDE.evolucao,
    }),
  ].join(""));
}

function htmlFiltrosRede(d) {
  const empresasUnicas = [...new Map((d.unidades ?? []).map((u) => [u.organizacaoId, u.empresaNome])).entries()];
  const unidadesDaEmpresa = (d.unidades ?? []).filter((u) => !viewVisaoRede.organizacaoId || u.organizacaoId === viewVisaoRede.organizacaoId);
  const unidadesUnicas = [...new Map(unidadesDaEmpresa.map((u) => [u.unidadeId, u.nome])).entries()];
  const opt = (v, atual, rotulo) => `<option value="${escapeHtml(v)}" ${v === atual ? "selected" : ""}>${escapeHtml(rotulo)}</option>`;
  return `
    <div class="padm-filtros-rede" role="group" aria-label="Filtros da Visão Geral da Rede">
      <label>Empresa<select data-vr-filtro="organizacaoId">
        ${opt("", viewVisaoRede.organizacaoId, "Todas as empresas")}
        ${empresasUnicas.map(([id, nome]) => opt(id, viewVisaoRede.organizacaoId, nome ?? "—")).join("")}
      </select></label>
      <label>Unidade<select data-vr-filtro="unidadeId">
        ${opt("", viewVisaoRede.unidadeId, "Todas as unidades")}
        ${unidadesUnicas.map(([id, nome]) => opt(id, viewVisaoRede.unidadeId, nome ?? "—")).join("")}
      </select></label>
      <label>Modalidade<select data-vr-filtro="modalidade">
        ${opt("", viewVisaoRede.modalidade, "Todas")}
        ${opt("marketplace", viewVisaoRede.modalidade, "Marketplace")}
        ${opt("full_service", viewVisaoRede.modalidade, "Full Service")}
        ${opt("misto", viewVisaoRede.modalidade, "Misto (Marketplace / Full Service)")}
      </select></label>
      <label>Situação financeira<select data-vr-filtro="situacao">
        ${opt("", viewVisaoRede.situacao, "Todas")}
        ${opt("em_dia", viewVisaoRede.situacao, "Saudável")}
        ${opt("atencao", viewVisaoRede.situacao, "Atenção")}
        ${opt("critica", viewVisaoRede.situacao, "Crítico")}
        ${opt("sem_dados", viewVisaoRede.situacao, "Sem dados")}
      </select></label>
      ${busca("vr-busca", "Buscar empresa ou unidade…", viewVisaoRede.termo)}
    </div>`;
}

/** Barra de 4 segmentos (reaproveita a mesma ideia visual de `barraSaude`, com o 4º estado "sem dados"). */
function barraSituacoesRede(dist) {
  const total = (dist.em_dia ?? 0) + (dist.atencao ?? 0) + (dist.critica ?? 0) + (dist.sem_dados ?? 0);
  if (!total) return vazio("Sem unidades no recorte atual", "", { tom: "muted", icone: "pie-chart" });
  const p = (n) => `${((n / total) * 100).toFixed(2)}%`;
  return `<span class="padm-saude" role="img" aria-label="${dist.critica} críticas, ${dist.atencao} em atenção, ${dist.em_dia} saudáveis, ${dist.sem_dados} sem dados">
    ${dist.critica ? `<i class="padm-saude--critico" style="width:${p(dist.critica)}"></i>` : ""}
    ${dist.atencao ? `<i class="padm-saude--atencao" style="width:${p(dist.atencao)}"></i>` : ""}
    ${dist.em_dia ? `<i class="padm-saude--ok" style="width:${p(dist.em_dia)}"></i>` : ""}
    ${dist.sem_dados ? `<i style="width:${p(dist.sem_dados)};background:var(--padm-cinza,#bbb)"></i>` : ""}
  </span>`;
}

function graficoDistribuicaoSituacoes(dist) {
  return secao({
    titulo: "Distribuição de situações", icone: "pie-chart",
    sub: "Situação baseada em Total de deduções dos Indicadores de Rentabilidade. Quantas unidades estão saudáveis, em atenção, críticas ou sem dados — no recorte de empresa/unidade/modalidade atual (a situação não se filtra aqui, senão a barra sempre mostraria 100%).",
    corpo: `
      ${barraSituacoesRede(dist)}
      <div class="padm-legenda-situacoes">
        ${metrica(fmtNum(dist.em_dia), "saudáveis", "ok")}
        ${metrica(fmtNum(dist.atencao), "em atenção", dist.atencao ? "atencao" : "")}
        ${metrica(fmtNum(dist.critica), "críticas", dist.critica ? "critico" : "")}
        ${metrica(fmtNum(dist.sem_dados), "sem dados", "")}
      </div>`,
  });
}

function graficoComposicaoDeducoes(c) {
  const taxas = c.taxasComissoes ?? 0, servicos = c.servicosPromocoes ?? 0, outros = c.outrosAjustes ?? 0;
  const total = taxas + servicos + outros;
  if (!total) return secao({ titulo: "Composição das deduções", icone: "bar-chart", corpo: vazio("Dados insuficientes no período", "", { tom: "muted" }) });
  const p = (n) => `${Math.max(0, (n / total) * 100).toFixed(2)}%`;
  return secao({
    titulo: "Composição das deduções", icone: "bar-chart",
    sub: "Taxas/comissões e serviços/promoções, sem dupla contagem — a soma das partes é sempre igual ao total de deduções.",
    corpo: `
      <div class="padm-composicao-barra" role="img" aria-label="Taxas e comissões ${fmtDinheiro(taxas)}, serviços e promoções ${fmtDinheiro(servicos)}">
        <i style="width:${p(taxas)};background:#8a1f2b" title="Taxas e comissões"></i>
        <i style="width:${p(servicos)};background:#d98c2b" title="Serviços e promoções"></i>
        ${outros ? `<i style="width:${p(outros)};background:#9aa0a6" title="Outros ajustes"></i>` : ""}
      </div>
      <div class="padm-legenda-situacoes">
        ${metrica(fmtDinheiroCurto(taxas), "taxas e comissões", "")}
        ${metrica(fmtDinheiroCurto(servicos), "serviços e promoções", "")}
        ${outros ? metrica(fmtDinheiroCurto(outros), "outros ajustes", "") : ""}
      </div>`,
  });
}

/** Evolução mensal (até 6 meses) — barras de faturamento + tabela com os valores exatos (precisão que o SVG sozinho perderia). */
function graficoEvolucaoMensal(serie) {
  const pontos = (serie ?? []).filter((p) => p.unidadesComDado > 0);
  if (pontos.length < 2) {
    return secao({ titulo: "Evolução financeira", icone: "trending-up", corpo: vazio("Dados insuficientes para montar a evolução", "É preciso histórico de pelo menos 2 meses com lançamento.", { tom: "muted" }) });
  }
  const max = Math.max(...pontos.map((p) => p.faturamento ?? 0), 1);
  const L = 100 / pontos.length;
  const rotuloMes = (ym) => { const [, m] = ym.split("-"); return ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"][Number(m) - 1]; };
  const barras = pontos.map((p, i) => {
    const alt = Math.max(((p.faturamento ?? 0) / max) * 100, 2);
    return `<rect x="${(i * L).toFixed(3)}%" y="${(100 - alt).toFixed(3)}" width="${(L * 0.6).toFixed(3)}%" height="${alt.toFixed(3)}" rx="1" class="padm-barra"><title>${escapeHtml(rotuloMes(p.mes))} · ${escapeHtml(fmtDinheiro(p.faturamento))} · deduções ${escapeHtml(fmtPct((p.deducoesPct ?? null) != null ? p.deducoesPct / 100 : null))}</title></rect>`;
  }).join("");
  const eixo = pontos.map((p, i) => `<span style="left:${(i * L + L / 2).toFixed(3)}%">${escapeHtml(rotuloMes(p.mes))}</span>`).join("");
  const linhas = pontos.map((p) => `<tr><td>${escapeHtml(rotuloMes(p.mes))}</td><td>${escapeHtml(fmtDinheiro(p.faturamento))}</td><td>${escapeHtml(fmtDinheiro(p.deducoes))}</td><td>${escapeHtml(fmtPct((p.deducoesPct ?? null) != null ? p.deducoesPct / 100 : null))}</td></tr>`).join("");
  return secao({
    titulo: "Evolução financeira", icone: "trending-up",
    sub: "Comparativo mensal de faturamento e deduções da rede (unidades do recorte atual).",
    corpo: `
      <div class="padm-grafico"><svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Evolução mensal do faturamento">${barras}</svg>
        <div class="padm-grafico-eixo">${eixo}</div>
      </div>
      <table class="padm-tabela padm-tabela-compacta">
        <thead><tr><th>Mês</th><th>Faturamento</th><th>Deduções</th><th>% deduções</th></tr></thead>
        <tbody>${linhas}</tbody>
      </table>`,
  });
}

function linhaRankingRede(u) {
  return `
    <li class="padm-rank" data-padm-nav="unidade" data-id="${escapeHtml(u.unidadeId ?? "")}" data-nome="${escapeHtml(u.nome ?? "")}" tabindex="0" role="button">
      <span class="padm-rank-id">
        <b>${escapeHtml(u.nome ?? "—")}</b>
        <small>${escapeHtml(u.empresaNome ?? "—")}</small>
      </span>
      <span class="padm-rank-val">
        <b>${escapeHtml(fmtDinheiro(u.faturamento))}</b>
        <small>${escapeHtml(fmtPct(u.totalDeducoesIndicadorPct != null ? u.totalDeducoesIndicadorPct / 100 : null))} Total de deduções${u.meta ? ` · limite ${escapeHtml(fmtPct(u.meta.limite / 100))}` : ""}</small>
        ${u.impactoFinanceiroEstimado > 0 ? `<small class="padm-rank-cob">impacto estimado ${escapeHtml(fmtDinheiroCurto(u.impactoFinanceiroEstimado))}</small>` : ""}
      </span>
      ${chipSituacaoRede(u.situacaoFinanceira)}
      <span class="padm-item-ir" aria-hidden="true">›</span>
    </li>`;
}

function blocoRankingModalidade(modelo, bloco) {
  return `
    <div class="padm-ranking-modalidade">
      <h3>${escapeHtml(ROTULO_MODALIDADE[modelo] ?? modelo)}</h3>
      <div class="padm-ranking-duplo">
        <div>
          <h4>Melhores desempenhos</h4>
          ${bloco.melhores.length ? `<ul class="padm-rank-lista">${bloco.melhores.map(linhaRankingRede).join("")}</ul>` : vazio("Sem dados suficientes", "", { tom: "muted" })}
        </div>
        <div>
          <h4>Maior necessidade de atenção</h4>
          ${bloco.atencao.length ? `<ul class="padm-rank-lista">${bloco.atencao.map(linhaRankingRede).join("")}</ul>` : vazio("Nenhuma loja em atenção ou crítica", "Não há unidades classificadas em Atenção ou Crítico neste recorte.", { tom: "ok" })}
        </div>
      </div>
    </div>`;
}

function linhaTabelaEmpresaRede(e) {
  return `
    <tr data-padm-nav="empresa" data-id="${escapeHtml(e.organizacaoId ?? "")}" data-nome="${escapeHtml(e.empresaNome ?? "")}" tabindex="0" role="button">
      <td>${escapeHtml(e.empresaNome ?? "—")}</td>
      <td>${escapeHtml(ROTULO_MODALIDADE[e.modeloLogistico] ?? "—")}</td>
      <td>${escapeHtml(fmtNum(e.unidadesMonitoradas))}</td>
      <td>${escapeHtml(fmtDinheiro(e.faturamento))}</td>
      <td>${escapeHtml(fmtDinheiro(e.deducoes))}</td>
      <td>${escapeHtml(fmtPct((e.deducoesPct ?? null) != null ? e.deducoesPct / 100 : null))}</td>
      <td>${e.impactoFinanceiroEstimado > 0 ? escapeHtml(fmtDinheiro(e.impactoFinanceiroEstimado)) : "—"}</td>
      <td>${chipSituacaoRede(e.situacaoFinanceira)}</td>
      <td><span class="padm-item-ir" aria-hidden="true">›</span></td>
    </tr>`;
}

function linhaTabelaUnidadeRede(u) {
  return `
    <tr data-padm-nav="unidade" data-id="${escapeHtml(u.unidadeId ?? "")}" data-nome="${escapeHtml(u.nome ?? "")}" tabindex="0" role="button">
      <td>${escapeHtml(u.empresaNome ?? "—")}</td>
      <td>${escapeHtml(u.nome ?? "—")}</td>
      <td>${escapeHtml(ROTULO_MODALIDADE[u.modeloLogistico] ?? "—")}</td>
      <td>${escapeHtml(fmtDinheiro(u.faturamento))}${seloProvisorio({ incluiProvisorio: u.incluiProvisorio, provisorio: u.provisorio })}</td>
      <td>${escapeHtml(fmtDinheiro(u.composicaoDeducoes?.taxasComissoes))}</td>
      <td>${escapeHtml(fmtDinheiro(u.composicaoDeducoes?.servicosPromocoes))}</td>
      <td>${escapeHtml(fmtDinheiro(u.deducoes))}</td>
      <td>${escapeHtml(fmtPct((u.deducoesPct ?? null) != null ? u.deducoesPct / 100 : null))}</td>
      <td>${u.meta ? escapeHtml(fmtPct(u.meta.limite / 100)) : "—"}</td>
      <td>${u.folgaLimitePp != null ? escapeHtml(fmtVariacaoPP(u.folgaLimitePp / 100)) : "—"}</td>
      <td>${escapeHtml(fmtPct(u.totalDeducoesIndicadorPct != null ? u.totalDeducoesIndicadorPct / 100 : null))}</td>
      <td>${chipSituacaoRede(u.situacaoFinanceira)}</td>
      <td>${u.ultimaAtualizacao ? escapeHtml(fmtDataCurta(u.ultimaAtualizacao)) : "—"}</td>
      <td><span class="padm-item-ir" aria-hidden="true">›</span></td>
    </tr>`;
}

function htmlTabelaGerencialRede(d) {
  const empresas = d.empresas ?? [];
  const unidades = d.unidades ?? [];
  return secao({
    titulo: "Situação financeira por empresa e unidade", icone: "clipboard-list",
    sub: "Valores por empresa × modalidade consolidados pela soma das unidades. Situação da empresa: pior classificação financeira de suas unidades, baseada em Total de deduções. Clique numa linha para ver o detalhe.",
    corpo: `
      <div class="padm-tabela-wrap">
        <table class="padm-tabela">
          <thead><tr><th>Empresa</th><th>Modalidade</th><th>Unidades</th><th>Faturamento</th><th>Deduções</th><th>% deduções</th><th>Impacto estimado</th><th>Situação</th><th></th></tr></thead>
          <tbody>${empresas.length ? empresas.map(linhaTabelaEmpresaRede).join("") : `<tr><td colspan="9">${vazio("Nenhuma empresa no recorte atual")}</td></tr>`}</tbody>
        </table>
      </div>
      <h3 class="padm-tabela-subtit">Todas as unidades elegíveis (${fmtNum(unidades.length)})</h3>
      <div class="padm-tabela-wrap">
        <table class="padm-tabela">
          <thead><tr><th>Empresa</th><th>Unidade</th><th>Modalidade</th><th>Faturamento</th><th>Taxas/comissões</th><th>Serviços/promoções</th><th>Deduções totais</th><th>% total</th><th>Referência (limite)</th><th>Desvio</th><th>Total de deduções (%) do indicador</th><th>Situação financeira</th><th>Última atualização</th><th></th></tr></thead>
          <tbody>${unidades.length ? unidades.map(linhaTabelaUnidadeRede).join("") : `<tr><td colspan="14">${vazio("Nenhuma unidade no recorte atual", "Ajuste os filtros acima.")}</td></tr>`}</tbody>
        </table>
      </div>`,
  });
}

function explicacaoSituacaoFinanceiraRede() {
  const categorias = [
    { tom: "saudavel", nome: "Saudável", icone: "check-circle", descricao: "Dentro da Meta" },
    { tom: "atencao", nome: "Atenção", icone: "clock", descricao: "Acima da Meta e até o limite." },
    { tom: "critico", nome: "Crítico", icone: "alert-triangle", descricao: "Acima do Limite" },
    { tom: "sem-dados", nome: "Sem dados", icone: "info", descricao: "Dados insuficientes para classificar." },
  ];
  return `<section class="padm-finance-guide" aria-labelledby="padm-finance-guide-title" data-legenda-financeira>
    <header class="padm-finance-guide-head">
      <span class="padm-finance-guide-symbol" aria-hidden="true">${icon("activity", { size: 20 })}</span>
      <div><h3 id="padm-finance-guide-title">Entenda a situação financeira</h3>
      <p>Classificação baseada no <strong>Total de deduções</strong> dos Indicadores de Rentabilidade.</p></div>
    </header>
    <div class="padm-finance-guide-grid">${categorias.map((c) => `
      <div class="padm-finance-guide-item padm-finance-guide-item--${c.tom}">
        <span class="padm-finance-guide-icon" aria-hidden="true">${icon(c.icone, { size: 18 })}</span>
        <div><h4>${c.nome}</h4><p>${c.descricao}</p></div>
      </div>`).join("")}
    </div>
  </section>`;
}

export function htmlVisaoGeralRede(d) {
  if (!d || !d.rede || d.rede.unidadesMonitoradas === 0) {
    return `
      ${faixaPeriodo(d, "Rede analisada")}
    ${explicacaoSituacaoFinanceiraRede()}
      ${htmlFiltrosRede(d ?? { unidades: [] })}
      ${vazio("Nenhuma unidade monitorada neste recorte", "Verifique o período e os filtros selecionados — ou se há empresas com o módulo Dashboard iFood ativo.", { tom: "muted" })}`;
  }
  return `
    ${faixaPeriodo(d, "Rede analisada")}
    ${explicacaoSituacaoFinanceiraRede()}
    ${htmlFiltrosRede(d)}
    ${htmlCardsRede(d)}
    <div class="padm-rede-graficos">
      ${graficoDistribuicaoSituacoes(d.distribuicaoSituacoes ?? {})}
      ${graficoComposicaoDeducoes(d.composicaoDeducoes ?? {})}
    </div>
    ${graficoEvolucaoMensal(d.evolucaoMensal ?? [])}
    ${secao({
      titulo: "Ranking de lojas", icone: "target",
      sub: "Classificação financeira pelo Total de deduções: Saudável até a meta ideal; Atenção acima da meta ideal e até o limite; Crítico acima do limite. Rankings separados por modalidade.",
      corpo: Object.entries(d.rankingPorModalidade ?? {}).map(([modelo, bloco]) => blocoRankingModalidade(modelo, bloco)).join(""),
    })}
    ${htmlTabelaGerencialRede(d)}`;
}

/** Liga os filtros (selects + busca com pequeno debounce) e a navegação da Visão Geral da Rede. */
let debounceBuscaRede = null;
function ligarVisaoRede() {
  ligarNav();
  els("[data-vr-filtro]").forEach((sel) => sel.addEventListener("change", () => {
    const campo = sel.dataset.vrFiltro;
    viewVisaoRede[campo] = sel.value;
    if (campo === "organizacaoId") viewVisaoRede.unidadeId = ""; // unidade pertence à empresa selecionada
    recarregarVisaoRede();
  }));
  const inputBusca = el("#vr-busca");
  inputBusca?.addEventListener("input", () => {
    clearTimeout(debounceBuscaRede);
    debounceBuscaRede = setTimeout(() => {
      viewVisaoRede.termo = inputBusca.value;
      recarregarVisaoRede();
    }, 350);
  });
}

function faixaPeriodo(d, rotulo = "Fechamento monitorado") {
  const ref = d?.d1 ?? d?.referencia;
  const fechado = d?.mesCorrente === false;
  return `
    <div class="padm-faixa">
      <span class="padm-faixa-item"><b>${escapeHtml(fmtMesLongo(d?.periodo))}</b></span>
      <span class="padm-faixa-sep"></span>
      <span class="padm-faixa-item">${escapeHtml(rotulo)}: <b>${fmtData(ref)}</b></span>
      ${fechado ? `<span class="padm-faixa-tag">mês fechado</span>` : ""}
    </div>`;
}

// ===========================================================================
// 1. VISÃO GERAL
// ===========================================================================

/** @param {object} d saída de GET /administrativo/visao-geral */
export function htmlVisaoGeral(d) {
  const r = d?.resumo ?? {};
  const empresas = d?.empresas ?? [];
  const confD1 = fmtConformidade(r.conformidadeD1);
  const confMes = fmtConformidade(r.conformidadeMes, { semBase: "Sem dias esperados" });
  const elegiveisD1 = (r.concluidasD1 ?? 0) + (r.emPreenchimentoD1 ?? 0) + (r.naoRealizadasD1 ?? 0) + (r.sequenciaBloqueadaD1 ?? 0);

  // Contadores de pendência: o backend manda prontos; se vier de uma versão
  // antiga do contrato, derivam das empresas (nunca quebra a tela).
  const comPendencia = empresas.filter((e) => qtdPendentes(e) > 0);
  const nEmpresasPend = r.empresasComPendencia ?? comPendencia.length;
  const nUnidadesPend = r.unidadesComPendencia ?? comPendencia.reduce((n, e) => n + qtdPendentes(e), 0);
  const nSaudaveis = r.empresasSaudaveis ?? (empresas.length - comPendencia.length);

  const topo = cards([
    card({
      label: "Empresas com pendência", valor: fmtNum(nEmpresasPend), icone: "building",
      tom: nEmpresasPend > 0 ? "critico" : "ok", destaque: nEmpresasPend > 0,
      acao: "empresas-pendencia",
      nota: nEmpresasPend > 0
        ? `de ${fmtNum(r.empresasMonitoradas)} monitoradas · ${fmtNum(nSaudaveis)} sem pendência`
        : `todas as ${fmtNum(r.empresasMonitoradas)} empresas em dia`,
    }),
    card({
      label: "Unidades com pendência", valor: fmtNum(nUnidadesPend), icone: "store",
      tom: nUnidadesPend > 0 ? "critico" : "ok", destaque: nUnidadesPend > 0,
      acao: "unidades-pendencia",
      nota: `de ${fmtNum(r.unidadesMonitoradas)} unidades monitoradas`,
    }),
    card({
      label: "Críticas", valor: fmtNum(r.criticas), icone: "alert-triangle",
      tom: (r.criticas ?? 0) > 0 ? "critico" : "neutro",
      nota: (r.criticas ?? 0) > 0 ? "sequência travada ou pendência acumulada" : "nenhuma unidade travada",
    }),
    card({
      label: "Atenção", valor: fmtNum(r.atencao), icone: "clock",
      tom: (r.atencao ?? 0) > 0 ? "atencao" : "neutro",
      acao: "atencao",
      nota: (r.atencao ?? 0) > 0 ? "fechamento de ontem em aberto" : "nada em aberto",
    }),
    card({
      label: "Em dia", valor: fmtNum(r.emDia), icone: "check-circle", tom: "ok",
      acao: "em-dia",
      nota: "unidades sem pendência no período",
    }),
    card({
      label: "Conformidade D-1", valor: confD1.texto, icone: "target",
      progresso: confD1.fracao,
      nota: confD1.vazio ? confD1.nota : `${fmtNum(r.concluidasD1)} de ${fmtNum(elegiveisD1)} fecharam`,
    }),
    card({
      label: "Conformidade do mês", valor: confMes.texto, icone: "trending-up",
      progresso: confMes.fracao,
      nota: confMes.vazio ? confMes.nota : `${fmtNum(r.mesCompleto)} de ${fmtNum(r.mesEsperado)} dias`,
    }),
  ].join(""));

  return `
    ${faixaPeriodo(d)}
    ${topo}
    ${detalhesCardsVisao(empresas)}
    ${faixaFinanceira(d?.faturamento)}
    ${secaoAcaoNecessaria(d?.acaoNecessariaHoje ?? [], d)}
    ${secaoEmpresasComPendencia(empresas)}`;
}

function detalheCardVisao({ id, titulo, sub, corpo, tom = "" }) {
  return `
    <section class="padm-card-detalhe ${tom ? `padm-card-detalhe--${tom}` : ""}" id="padm-card-detalhe-${id}"
             data-padm-card-painel="${id}" aria-labelledby="padm-card-detalhe-titulo-${id}" hidden>
      <header class="padm-card-detalhe-head">
        <div>
          <h2 id="padm-card-detalhe-titulo-${id}">${escapeHtml(titulo)}</h2>
          <p>${escapeHtml(sub)}</p>
        </div>
        <button type="button" class="padm-card-detalhe-fechar" data-padm-card-fechar aria-label="Fechar lista">×</button>
      </header>
      <div class="padm-card-detalhe-corpo">${corpo}</div>
    </section>`;
}

/** Mini-badge numérico para o resumo de cada linha das listas dos cards. */
const miniBadge = (n, rotulo, tom) =>
  n > 0 ? `<span class="padm-mini padm-mini--${tom}">${fmtNum(n)} ${escapeHtml(rotulo)}</span>` : "";

function listaEmpresasCard(empresas) {
  if (!empresas.length) return vazio("Nenhuma empresa nesta situação", "Não há empresas com pendência no período selecionado.");
  return `<ul class="padm-card-lista">${empresas.map((e) => {
    const n = qtdPendentes(e);
    const meta = n
      ? [
          miniBadge(n, `pendente${n === 1 ? "" : "s"}`, e.criticas > 0 ? "critico" : "atencao"),
          miniBadge(e.criticas ?? 0, `crítica${(e.criticas ?? 0) === 1 ? "" : "s"}`, "critico"),
          miniBadge(e.atencao ?? 0, "em atenção", "atencao"),
        ].filter(Boolean).join("")
      : `<span class="padm-mini padm-mini--ok">sem pendência</span>`;
    return `<li>
      <button type="button" class="padm-card-lista-item" data-padm-nav="empresa" data-id="${escapeHtml(e.organizacaoId ?? "")}" data-nome="${escapeHtml(e.empresaNome ?? "")}">
        <span class="padm-card-lista-icone">${icon("building", { size: 14 })}</span>
        <span class="padm-card-lista-texto">
          <b>${escapeHtml(e.empresaNome ?? "—")}</b>
          <span class="padm-card-lista-meta">${meta}</span>
        </span>
        <span class="padm-item-ir" aria-hidden="true">›</span>
      </button>
    </li>`;
  }).join("")}</ul>`;
}

function gruposUnidadesCard(empresas, selecionar) {
  const grupos = empresas
    .map((e) => ({ empresa: e, unidades: selecionar(e) }))
    .filter((g) => g.unidades.length);
  if (!grupos.length) return vazio("Nenhuma unidade nesta situação", "Não há unidades correspondentes no período selecionado.");
  return `<div class="padm-card-grupos">${grupos.map(({ empresa, unidades }) => `
    <section class="padm-card-grupo">
      <header>
        <button type="button" data-padm-nav="empresa" data-id="${escapeHtml(empresa.organizacaoId ?? "")}" data-nome="${escapeHtml(empresa.empresaNome ?? "")}">
          ${icon("building", { size: 12 })}<b>${escapeHtml(empresa.empresaNome ?? "—")}</b>
        </button>
        <span>${unidades.length} unidade${unidades.length === 1 ? "" : "s"}</span>
      </header>
      <ul class="padm-card-lista">${unidades.map((u) => `
        <li>
          <button type="button" class="padm-card-lista-item padm-card-lista-item--${CRITICIDADE[u.criticidade]?.classe ?? "muted"}" data-padm-nav="unidade" data-id="${escapeHtml(u.unidadeId ?? "")}" data-nome="${escapeHtml(u.unidadeNome ?? "")}">
            <span class="padm-card-lista-icone">${icon("store", { size: 14 })}</span>
            <span class="padm-card-lista-texto">
              <b>${escapeHtml(u.unidadeNome ?? "—")}</b>
              <small>${escapeHtml(u.criticidade === "em_dia" ? "Em dia no período" : (CATEGORIA_D1[u.d1Status]?.rotulo ?? "Com pendência"))}${u.diasPendentes > 0 ? ` · ${escapeHtml(fmtDiasPendentes(u.diasPendentes))}` : ""}</small>
            </span>
            <span class="padm-item-ir" aria-hidden="true">›</span>
          </button>
        </li>`).join("")}</ul>
    </section>`).join("")}</div>`;
}

/** Listas abertas pelos quatro cards de identificação da Visão Geral. */
export function detalhesCardsVisao(empresas = []) {
  const comPendencia = empresas.filter((e) => qtdPendentes(e) > 0);
  return `<div class="padm-cards-detalhes">
    ${detalheCardVisao({
      id: "empresas-pendencia", titulo: "Empresas com pendência",
      sub: "Empresas que possuem ao menos uma unidade pendente no período.", tom: "critico",
      corpo: listaEmpresasCard(comPendencia),
    })}
    ${detalheCardVisao({
      id: "unidades-pendencia", titulo: "Unidades com pendência",
      sub: "Lista completa, agrupada por empresa e ordenada pela prioridade já calculada.", tom: "critico",
      corpo: gruposUnidadesCard(comPendencia, (e) => e.pendentes ?? []),
    })}
    ${detalheCardVisao({
      id: "atencao", titulo: "Unidades em atenção",
      sub: "Unidades com fechamento em aberto, agrupadas por empresa.", tom: "atencao",
      corpo: gruposUnidadesCard(empresas, (e) => (e.pendentes ?? []).filter((u) => u.criticidade === "atencao")),
    })}
    ${detalheCardVisao({
      id: "em-dia", titulo: "Unidades em dia",
      sub: "Unidades sem pendência no período selecionado, agrupadas por empresa.", tom: "ok",
      corpo: gruposUnidadesCard(empresas, (e) => e.emDiaLista ?? []),
    })}
  </div>`;
}

/**
 * Faixa financeira da home executiva: quanto a rede faturou no período, quanto
 * ainda é provisório, a cobertura e os líderes. Fica ABAIXO da pendência de
 * propósito — o painel é de monitoramento; o dinheiro é contexto, não a manchete.
 */
function faixaFinanceira(f) {
  if (!f || f.total == null) return "";
  return secao({
    titulo: "Faturamento da rede",
    icone: "banknote",
    sub: "Período selecionado",
    acoes: `<button class="btn btn-ghost btn-sm" data-padm-ir="relatorios">Ver relatórios ›</button>`,
    corpo: `
      <div class="padm-fin-faixa">
        <div class="padm-fin-total">
          <b class="padm-fin-valor">${escapeHtml(fmtDinheiro(f.total))}</b>
          <span class="padm-fin-linhas">
            ${textoCobertura(f.cobertura) ? `<span>Cobertura <b>${escapeHtml(textoCobertura(f.cobertura))}</b></span>` : ""}
            <span>Confirmado <b>${escapeHtml(fmtDinheiroCurto(f.confirmado))}</b></span>
          </span>
          ${seloProvisorio(f)}
        </div>
        <div class="padm-fin-lideres">
          ${f.liderEmpresa ? `<span class="padm-fin-lider" data-padm-nav="empresa" data-id="${escapeHtml(f.liderEmpresa.organizacaoId ?? "")}" data-nome="${escapeHtml(f.liderEmpresa.nome ?? "")}" tabindex="0" role="button"><small>Empresa líder</small><b>${escapeHtml(f.liderEmpresa.nome ?? "—")}</b><i>${escapeHtml(fmtDinheiroCurto(f.liderEmpresa.total))}</i></span>` : ""}
          ${f.liderUnidade ? `<span class="padm-fin-lider" data-padm-nav="unidade" data-id="${escapeHtml(f.liderUnidade.unidadeId ?? "")}" data-nome="${escapeHtml(f.liderUnidade.nome ?? "")}" tabindex="0" role="button"><small>Unidade líder</small><b>${escapeHtml(f.liderUnidade.nome ?? "—")}</b><i>${escapeHtml(fmtDinheiroCurto(f.liderUnidade.total))}</i></span>` : ""}
        </div>
      </div>`,
  });
}

function secaoAcaoNecessaria(itens, d) {
  const pendentes = itens.filter((it) => it.categoria !== "concluido");
  const concluidas = itens.length - pendentes.length;

  const grupos = ORDEM_ACAO
    .filter((cat) => cat !== "concluido")
    .map((cat) => ({ cat, meta: CATEGORIA_D1[cat], itens: itens.filter((it) => it.categoria === cat) }))
    .filter((g) => g.itens.length);

  const corpo = pendentes.length
    ? `<div class="padm-acao">${grupos.map(grupoAcao).join("")}</div>`
    : vazio(
        "Nada pendente neste fechamento",
        `Todas as ${fmtNum(concluidas)} unidade(s) elegíveis concluíram o fechamento de ${fmtData(d?.d1)}.`,
      );

  const selo = pendentes.length
    ? `<span class="padm-selo padm-selo--critico">${pendentes.length} a resolver</span>`
    : `<span class="padm-selo padm-selo--ok">tudo em dia</span>`;

  return secao({
    titulo: "Ação necessária",
    icone: "list-checks",
    sub: pendentes.length
      ? `Prioridade de cima para baixo${concluidas ? ` · ${concluidas} unidade(s) já concluíram` : ""}`
      : "",
    acoes: selo,
    corpo,
  });
}

function grupoAcao(g) {
  return `
    <div class="padm-grupo padm-grupo--${g.meta.classe}">
      <header class="padm-grupo-head">
        <span class="padm-grupo-ic">${icon(g.meta.icone, { size: 15 })}</span>
        <span class="padm-grupo-tit">${escapeHtml(g.meta.rotulo)}</span>
        <span class="padm-grupo-cont">${g.itens.length}</span>
      </header>
      <p class="padm-grupo-ajuda">${escapeHtml(EXPLICACAO_D1[g.cat] ?? "")}</p>
      <ul class="padm-grupo-lista">${g.itens.map((it, i) => itemAcao(it, i + 1)).join("")}</ul>
    </div>`;
}

/**
 * Item da Ação necessária — escaneável: EMPRESA em cima (é o que o gestor
 * cobra), unidade em destaque, e a métrica do período à direita.
 * `it.pendencia` é a contagem DO PERÍODO; `it.herdada` vira nota, nunca soma.
 */
function itemAcao(it, ordem) {
  const dias = fmtDiasPendentes(it.pendencia?.total);
  const desde = it.pendencia?.desde ? `desde ${fmtDataCurta(it.pendencia.desde)}` : "";
  return `
    <li class="padm-item" data-padm-nav="unidade" data-id="${escapeHtml(it.unidadeId ?? "")}" data-nome="${escapeHtml(it.unidadeNome ?? "")}" tabindex="0" role="button">
      <span class="padm-item-ordem">${ordem}</span>
      <span class="padm-item-txt">
        <span class="padm-item-emp">${icon("building", { size: 11 })}${escapeHtml(it.empresaNome ?? "—")}</span>
        <b>${escapeHtml(it.unidadeNome ?? "—")}</b>
        ${notaHerdada(it.herdada)}
      </span>
      ${dias
        ? `<span class="padm-item-pend"><b>${escapeHtml(dias)}</b>${desde ? `<small>${escapeHtml(desde)}</small>` : ""}</span>`
        : `<span class="padm-item-pend padm-item-pend--zero"><b>D-1</b><small>fechamento de ontem</small></span>`}
      <span class="padm-item-ir" aria-hidden="true">›</span>
    </li>`;
}

/**
 * A seção que responde "QUAIS empresas têm problema, e quais unidades delas".
 * Empresas com pendência vêm primeiro e JÁ ABERTAS (o painel não esconde
 * pendência); as saudáveis ficam recolhidas num bloco discreto no fim.
 */
function secaoEmpresasComPendencia(empresas) {
  if (!empresas.length) return "";
  const comPendencia = empresas.filter((e) => qtdPendentes(e) > 0);
  const saudaveis = empresas.filter((e) => qtdPendentes(e) === 0);

  const corpo = comPendencia.length
    ? `<div class="padm-emps">${comPendencia.map((e) => blocoEmpresa(e, { aberto: true })).join("")}</div>`
    : vazio("Nenhuma empresa com pendência", "Todas as empresas monitoradas estão em dia neste período.");

  const bloco = secao({
    titulo: "Empresas com pendência",
    icone: "building",
    sub: comPendencia.length ? "Da mais grave para a menos grave · as unidades pendentes já estão listadas" : "",
    acoes: comPendencia.length ? `<span class="padm-selo padm-selo--critico">${comPendencia.length} empresa(s)</span>` : "",
    corpo,
  });

  if (!saudaveis.length) return bloco;
  return bloco + `
    <details class="padm-saudaveis">
      <summary>
        <span class="padm-emp-seta" aria-hidden="true">›</span>
        ${icon("check-circle", { size: 14 })}
        <b>${saudaveis.length} empresa(s) sem pendência</b>
        <small>${escapeHtml(saudaveis.map((e) => e.empresaNome ?? "—").join(" · "))}</small>
      </summary>
      <div class="padm-emps">${saudaveis.map((e) => blocoEmpresa(e, { aberto: false })).join("")}</div>
    </details>`;
}

// ===========================================================================
// 2. MONITORAMENTO DIÁRIO
// ===========================================================================

export function htmlDiario(d, filtros = filtrosDiario) {
  const unidades = d?.unidades ?? [];
  const opcoesEmpresa = [...new Map(unidades.map((u) => [u.organizacaoId, u.empresaNome])).entries()]
    .filter(([id]) => id)
    .sort((a, b) => String(a[1] ?? "").localeCompare(String(b[1] ?? ""), "pt-BR"));

  const filtroBar = `
    <div class="padm-filtros">
      <label class="padm-f-campo">
        <span>Dia</span>
        <input type="date" id="padm-f-data" value="${escapeHtml(filtros.data || (d?.referencia ?? ""))}" max="${escapeHtml(d?.referencia ?? "")}" />
      </label>
      ${seletor("padm-f-empresa", "Empresa", filtros.organizacaoId, opcoesEmpresa.map(([id, nome]) => [id, nome ?? id]))}
      ${seletor("padm-f-status", "Status do dia", filtros.status, Object.entries(CATEGORIA_D1).filter(([k]) => k !== "nao_aplicavel").map(([k, v]) => [k, v.rotulo]))}
      ${seletor("padm-f-criticidade", "Criticidade", filtros.criticidade, Object.entries(CRITICIDADE).map(([k, v]) => [k, v.rotulo]))}
      <button class="btn btn-ghost btn-sm padm-f-limpar" data-padm-acao="limpar-filtros">Limpar</button>
    </div>`;

  const corpo = unidades.length
    ? `<ul class="padm-lista">${unidades.map(linhaDiario).join("")}</ul>`
    : vazio("Nenhuma unidade neste recorte", "Ajuste o dia ou os filtros acima.", { tom: "neutro", icone: "inbox" });

  return `
    ${faixaPeriodo(d, "Dia consultado")}
    ${filtroBar}
    ${busca("padm-busca-diario")}
    ${secao({ titulo: "Unidades", icone: "store", sub: `${unidades.length} no recorte`, corpo })}`;
}

function linhaDiario(u) {
  const dias = fmtDiasPendentes(u.diasPendentes);
  const antiga = u.pendenciaMaisAntiga ? `desde ${fmtDataCurta(u.pendenciaMaisAntiga)}` : "";
  return `
    <li class="padm-item padm-item--${CRITICIDADE[u.criticidade]?.classe ?? "muted"}" data-padm-nav="unidade" data-id="${escapeHtml(u.unidadeId ?? "")}" data-nome="${escapeHtml(u.unidadeNome ?? "")}" tabindex="0" role="button" data-busca="${escapeHtml(normalizarBusca(`${u.empresaNome} ${u.unidadeNome}`))}">
      <span class="padm-item-txt">
        <b>${escapeHtml(u.unidadeNome ?? "—")}</b>
        <small>${escapeHtml(u.empresaNome ?? "—")}</small>
        ${notaHerdada(u.pendenciaHerdada, u.pendenciaHerdadaDesde)}
      </span>
      <span class="padm-item-tags">
        ${chipCategoria(u.categoria, { comIcone: true })}
        ${chipCriticidade(u.criticidade)}
      </span>
      <span class="padm-item-dados">
        ${dias || antiga ? `<span class="padm-dado padm-dado--alerta"><small>no período</small><b>${escapeHtml([dias, antiga].filter(Boolean).join(" · "))}</b></span>` : ""}
        <span class="padm-dado"><small>mês</small><b>${fmtConformidade(u.conformidadeMes, { semBase: "—" }).texto}</b></span>
        <span class="padm-dado"><small>últ. fechamento</small><b>${fmtDataCurta(u.ultimoConcluido)}</b></span>
      </span>
      <span class="padm-item-ir" aria-hidden="true">›</span>
    </li>`;
}

function seletor(id, label, valor, pares) {
  return `
    <label class="padm-f-campo">
      <span>${escapeHtml(label)}</span>
      <select id="${id}">
        <option value="">Todos</option>
        ${pares.map(([v, r]) => `<option value="${escapeHtml(v)}" ${v === valor ? "selected" : ""}>${escapeHtml(r)}</option>`).join("")}
      </select>
    </label>`;
}

// ===========================================================================
// 3. PENDÊNCIAS — fila de trabalho prioritária
// ===========================================================================

export function htmlPendencias(d, estado = viewPendencias) {
  const todas = d?.unidades ?? [];
  if (!todas.length) {
    return `${faixaPeriodo(d, "Fechamento cobrado")}${vazio(
      "Nenhuma pendência",
      "Todas as unidades monitoradas estão em dia no fechamento deste período.",
    )}`;
  }

  const termo = normalizarBusca(estado.termo ?? "");
  const porFiltro = (u) => {
    if (estado.filtro === "criticas") return u.criticidade === "critico";
    if (estado.filtro === "atencao") return u.criticidade === "atencao";
    if (estado.filtro === "travadas") return !!u.sequenciaBloqueada;
    return true;
  };
  const visiveis = todas
    .filter(porFiltro)
    .filter((u) => !termo || normalizarBusca(`${u.empresaNome} ${u.unidadeNome}`).includes(termo));

  const contagens = {
    todas: todas.length,
    criticas: todas.filter((u) => u.criticidade === "critico").length,
    atencao: todas.filter((u) => u.criticidade === "atencao").length,
    travadas: todas.filter((u) => u.sequenciaBloqueada).length,
  };

  const corpo = visiveis.length
    ? (estado.agrupar === "status" ? agruparPorStatus(visiveis, termo) : agruparPorEmpresa(visiveis, termo))
    : vazio(
        termo ? `Nada encontrado para "${estado.termo}"` : "Nenhuma pendência neste filtro",
        termo ? "A busca cobre empresa e unidade." : "Troque o filtro acima.",
        { tom: "muted", icone: "inbox" },
      );

  const segFiltro = [
    ["todas", "Todas"], ["criticas", "Críticas"], ["atencao", "Atenção"], ["travadas", "Sequência travada"],
  ].map(([v, r]) => `<button class="padm-segm-btn ${v === estado.filtro ? "ativo" : ""}" data-padm-filtro="${v}">${r}<span class="padm-segm-n">${contagens[v]}</span></button>`).join("");

  const segAgrupar = [["empresa", "Por empresa"], ["status", "Por tipo de pendência"]]
    .map(([v, r]) => `<button class="padm-segm-btn ${v === estado.agrupar ? "ativo" : ""}" data-padm-agrupar="${v}">${r}</button>`).join("");

  return `
    ${faixaPeriodo(d, "Fechamento cobrado")}
    <div class="padm-barra-id">
      <div class="padm-segm">${segFiltro}</div>
      <div class="padm-segm padm-segm--alt">${segAgrupar}</div>
      ${busca("padm-busca-pendencias", "Buscar empresa ou unidade… (ex.: Piracicaba)", estado.termo)}
    </div>
    ${secao({
      titulo: "Fila de pendências",
      icone: "alert-triangle",
      sub: "Ordenada por gravidade — resolva de cima para baixo",
      acoes: `<span class="padm-selo padm-selo--critico">${visiveis.length} de ${todas.length}</span>`,
      corpo,
    })}`;
}

/**
 * Linha da fila de pendências — escaneável: empresa em cima, unidade em
 * destaque, tipo da pendência, dias NO PERÍODO e a nota de herança.
 */
function linhaPendencia(u, ordem, termo = "") {
  const dias = fmtDiasPendentes(u.diasPendentes);
  const desde = u.pendenciaMaisAntiga ? `desde ${fmtDataCurta(u.pendenciaMaisAntiga)}` : "";
  return `
    <li class="padm-item" data-padm-nav="unidade" data-id="${escapeHtml(u.unidadeId ?? "")}" data-nome="${escapeHtml(u.unidadeNome ?? "")}" tabindex="0" role="button">
      <span class="padm-item-ordem">${ordem}</span>
      <span class="padm-item-txt">
        <span class="padm-item-emp">${icon("building", { size: 11 })}${realce(u.empresaNome, termo)}</span>
        <b>${realce(u.unidadeNome, termo)}</b>
        ${notaHerdada(u.pendenciaHerdada, u.pendenciaHerdadaDesde)}
      </span>
      <span class="padm-item-tags">
        ${chipCategoria(u.d1Status, { comIcone: true })}
        ${chipCriticidade(u.criticidade)}
        ${u.sequenciaBloqueada ? `<span class="padm-chip padm-chip--critico">${icon("ban", { size: 12 })}travada</span>` : ""}
      </span>
      <span class="padm-item-pend">
        <b>${escapeHtml(dias || "D-1")}</b>
        <small>${escapeHtml(dias ? (desde || "no período") : "fechamento de ontem")}</small>
      </span>
      <span class="padm-item-ir" aria-hidden="true">›</span>
    </li>`;
}

/** Agrupa a fila por EMPRESA — responde "quais empresas têm mais pendência". */
function agruparPorEmpresa(unidades, termo) {
  const mapa = new Map();
  for (const u of unidades) {
    const k = u.organizacaoId ?? "sem_empresa";
    if (!mapa.has(k)) mapa.set(k, { organizacaoId: u.organizacaoId, empresaNome: u.empresaNome, itens: [] });
    mapa.get(k).itens.push(u);
  }
  // A ordem da fila já vem do backend; o grupo herda a posição do seu 1º item.
  return `<div class="padm-wa-grupos">${[...mapa.values()].map((g) => {
    const criticas = g.itens.filter((u) => u.criticidade === "critico").length;
    const tom = criticas > 0 ? "critico" : "atencao";
    return `
      <div class="padm-grupo padm-grupo--${tom}">
        <header class="padm-grupo-head">
          <span class="padm-grupo-ic">${icon("building", { size: 15 })}</span>
          <span class="padm-grupo-tit">${realce(g.empresaNome, termo)}</span>
          <span class="padm-grupo-cont">${g.itens.length}</span>
          <button class="padm-grupo-abrir" data-padm-nav="empresa" data-id="${escapeHtml(g.organizacaoId ?? "")}" data-nome="${escapeHtml(g.empresaNome ?? "")}">detalhe ›</button>
        </header>
        <p class="padm-grupo-ajuda">${criticas ? `${criticas} unidade(s) crítica(s)` : "unidades em atenção"} · ${g.itens.length} pendente(s)</p>
        <ul class="padm-grupo-lista">${g.itens.map((u, i) => linhaPendencia(u, i + 1, termo)).join("")}</ul>
      </div>`;
  }).join("")}</div>`;
}

/** Agrupa a fila por TIPO de pendência — responde "o que está acontecendo". */
function agruparPorStatus(unidades, termo) {
  const grupos = ORDEM_ACAO
    .map((cat) => ({ cat, meta: CATEGORIA_D1[cat], itens: unidades.filter((u) => u.d1Status === cat) }))
    .filter((g) => g.itens.length);
  const outras = unidades.filter((u) => !ORDEM_ACAO.includes(u.d1Status));
  if (outras.length) grupos.push({ cat: "outras", meta: { classe: "muted", rotulo: "Outras", icone: "inbox" }, itens: outras });

  return `<div class="padm-wa-grupos">${grupos.map((g) => `
    <div class="padm-grupo padm-grupo--${g.meta.classe}">
      <header class="padm-grupo-head">
        <span class="padm-grupo-ic">${icon(g.meta.icone, { size: 15 })}</span>
        <span class="padm-grupo-tit">${escapeHtml(g.meta.rotulo)}</span>
        <span class="padm-grupo-cont">${g.itens.length}</span>
      </header>
      <p class="padm-grupo-ajuda">${escapeHtml(EXPLICACAO_D1[g.cat] ?? "")}</p>
      <ul class="padm-grupo-lista">${g.itens.map((u, i) => linhaPendencia(u, i + 1, termo)).join("")}</ul>
    </div>`).join("")}</div>`;
}

// ===========================================================================
// 4. EMPRESAS
// ===========================================================================

export function htmlEmpresas(d, estado = viewEmpresas) {
  const todas = d?.empresas ?? [];
  if (!todas.length) {
    return `${faixaPeriodo(d)}${vazio(
      "Nenhuma empresa monitorada",
      "Nenhuma organização ativa tem o módulo Dashboard iFood habilitado.",
      { tom: "muted", icone: "building" },
    )}`;
  }

  const termo = normalizarBusca(estado.termo ?? "");
  const filtradas = filtrarEmpresas(todas, estado.filtro);
  const visiveis = termo
    ? filtradas.filter((e) => normalizarBusca([e.empresaNome, ...(e.pendentes ?? []).map((u) => u.unidadeNome)].join(" ")).includes(termo))
    : filtradas;

  const corpo = visiveis.length
    ? `<div class="padm-emps">${visiveis.map((e) => blocoEmpresa(e, { termo })).join("")}</div>`
    : vazio(
        termo ? `Nada encontrado para "${estado.termo}"` : "Nenhuma empresa neste filtro",
        termo ? "A busca cobre nome da empresa e das unidades pendentes." : "Troque o filtro acima.",
        { tom: "muted", icone: "inbox" },
      );

  return `
    ${faixaPeriodo(d)}
    <div class="padm-barra-id">
      ${filtroSeveridade(estado.filtro, contagensEmpresas(todas))}
      ${busca("padm-busca-empresas", "Buscar empresa ou unidade… (ex.: Mogi, Centro)", estado.termo)}
    </div>
    ${secao({
      titulo: "Empresas monitoradas",
      icone: "building",
      sub: "Expanda uma empresa para ver as unidades pendentes",
      acoes: `<span class="padm-selo padm-selo--${visiveis.some((e) => (e.criticas ?? 0) > 0) ? "critico" : "ok"}">${visiveis.length} de ${todas.length}</span>`,
      corpo,
    })}`;
}

// ===========================================================================
// 5. DETALHE DA EMPRESA
// ===========================================================================

export function htmlDetalheEmpresa(d) {
  const org = d?.organizacao ?? {};
  const c = d?.consolidado ?? {};
  const unidades = d?.unidades ?? [];
  const resumo = d?.resumo ?? null;
  const confD1 = fmtConformidade(c.conformidadeD1);
  const confMes = fmtConformidade(c.conformidadeMes, { semBase: "Sem dias esperados" });

  // A separação é a resposta visual a "quais unidades desta empresa estão
  // pendentes": o gestor não deve ter que ler status linha a linha.
  const pendentes = unidades.filter((u) => u.criticidade !== "em_dia");
  const emDia = unidades.filter((u) => u.criticidade === "em_dia");

  const topo = cards([
    card({ label: "Unidades", valor: fmtNum(unidades.length), icone: "store" }),
    card({
      label: "Com pendência", valor: fmtNum(pendentes.length), icone: "alert-triangle",
      tom: pendentes.length > 0 ? "critico" : "ok", destaque: pendentes.length > 0,
      nota: pendentes.length ? "listadas abaixo, da pior para a melhor" : "nenhuma unidade pendente",
    }),
    card({ label: "Críticas", valor: fmtNum(c.criticas), icone: "ban", tom: (c.criticas ?? 0) > 0 ? "critico" : "neutro" }),
    card({ label: "Atenção", valor: fmtNum(c.atencao), icone: "clock", tom: (c.atencao ?? 0) > 0 ? "atencao" : "neutro" }),
    card({ label: "Em dia", valor: fmtNum(c.emDia), icone: "check-circle", tom: "ok" }),
    card({ label: "Conformidade D-1", valor: confD1.texto, icone: "target", progresso: confD1.fracao, nota: confD1.vazio ? confD1.nota : "" }),
    card({ label: "Conformidade do mês", valor: confMes.texto, icone: "trending-up", progresso: confMes.fracao, nota: confMes.vazio ? confMes.nota : "" }),
  ].join(""));

  const pior = resumo?.piorUnidade
    ? `<div class="padm-prioridade">${icon("target", { size: 14 })}<span>Prioridade: <b>${escapeHtml(resumo.piorUnidade.unidadeNome ?? "—")}</b> — ${escapeHtml((CATEGORIA_D1[resumo.piorUnidade.d1Status] ?? {}).rotulo ?? "—")}</span></div>`
    : "";

  const secPendentes = pendentes.length
    ? secao({
        titulo: "Unidades com pendência",
        icone: "alert-triangle",
        sub: "Da mais grave para a menos grave · toque para o calendário",
        acoes: `<span class="padm-selo padm-selo--critico">${pendentes.length}</span>`,
        corpo: `<ul class="padm-lista">${pendentes.map((u, i) => linhaUnidadeDetalhe(u, i + 1)).join("")}</ul>`,
      })
    : secao({
        titulo: "Unidades com pendência",
        icone: "check-circle",
        corpo: vazio("Nenhuma unidade pendente", "Toda a empresa está em dia neste período."),
      });

  const secEmDia = emDia.length
    ? `<details class="padm-saudaveis">
         <summary>
           <span class="padm-emp-seta" aria-hidden="true">›</span>
           ${icon("check-circle", { size: 14 })}
           <b>${emDia.length} unidade(s) em dia</b>
           <small>${escapeHtml(emDia.map((u) => u.unidadeNome ?? "—").join(" · "))}</small>
         </summary>
         <ul class="padm-lista">${emDia.map((u, i) => linhaUnidadeDetalhe(u, i + 1)).join("")}</ul>
       </details>`
    : "";

  return `
    ${cabecalhoDetalhe({
      voltar: "Voltar",
      titulo: org.nome ?? "—",
      selo: chip({ classe: org.status === "ativa" ? "ok" : "muted", rotulo: rotuloStatusOrg(org.status) }),
      sub: `${fmtNum(unidades.length)} unidade(s) monitoradas · fechamento cobrado ${fmtData(d?.d1)}`,
    })}
    ${faixaPeriodo(d)}
    ${pior}
    ${topo}
    ${secFinanceiroEmpresa(d?.financeiro)}
    ${secPendentes}
    ${secEmDia}`;
}

/**
 * Bloco financeiro do detalhe de empresa — mesmos dados/fórmulas da Visão
 * Geral da Rede, só recortados por empresa (zero cálculo novo). Some quando
 * `financeiro` vem null (empresa fora do módulo financeiro) — nunca inventa
 * um número para preencher a seção.
 */
function secFinanceiroEmpresa(fin) {
  if (!fin) return "";
  const r = fin.rede ?? {};
  return secao({
    titulo: "Financeiro do mês", icone: "banknote",
    sub: "Mesmos dados e fórmulas da Visão Geral da Rede, recortados para esta empresa. Situação financeira baseada em Total de deduções dos Indicadores de Rentabilidade.",
    corpo: `
      ${cards([
        card({ label: "Faturamento bruto", valor: fmtDinheiro(r.faturamento), icone: "banknote" }),
        card({ label: "Deduções totais", valor: fmtDinheiro(r.deducoes), icone: "trending-down" }),
        card({ label: "% de deduções", valor: fmtPct((r.deducoesPct ?? null) != null ? r.deducoesPct / 100 : null), icone: "pie-chart" }),
        card({ label: "Receita após deduções", valor: fmtDinheiro(r.receitaLiquida), icone: "trending-up" }),
      ].join(""))}
      <ul class="padm-lista">${(fin.unidades ?? []).map(linhaUnidadeFinanceiraDetalhe).join("")}</ul>`,
  });
}

function linhaUnidadeFinanceiraDetalhe(u) {
  return `
    <li class="padm-item" data-padm-nav="unidade" data-id="${escapeHtml(u.unidadeId ?? "")}" data-nome="${escapeHtml(u.nome ?? "")}" tabindex="0" role="button">
      <span class="padm-item-txt">
        <b>${escapeHtml(u.nome ?? "—")}</b>
        <small>${escapeHtml(fmtDinheiro(u.faturamento))} · ${escapeHtml(fmtPct(u.totalDeducoesIndicadorPct != null ? u.totalDeducoesIndicadorPct / 100 : null))} Total de deduções</small>
        ${u.impactoFinanceiroEstimado > 0 ? `<small class="padm-rank-cob">impacto estimado ${escapeHtml(fmtDinheiroCurto(u.impactoFinanceiroEstimado))}</small>` : ""}
      </span>
      <span class="padm-item-tags">${chipSituacaoRede(u.situacaoFinanceira)}</span>
      <span class="padm-item-dados">
        <span class="padm-dado"><small>últ. atualização</small><b>${u.ultimaAtualizacao ? escapeHtml(fmtDataCurta(u.ultimaAtualizacao)) : "—"}</b></span>
      </span>
      <span class="padm-item-ir" aria-hidden="true">›</span>
    </li>`;
}

// ===========================================================================
// 5c. DETALHE DA UNIDADE — Dashboard iFood COMPLETO (admin, somente leitura)
// ===========================================================================
//
// Consome GET /unidades/:id/dashboard, que reaproveita por chamada direta de
// função o MESMO `dashboardExecutivo.service.js#obterMes` do tenant — os
// valores, metas, limites e status aqui são EXATAMENTE os que o franqueado
// vê no Dashboard iFood, nunca recalculados. A tabela de Indicadores de
// Rentabilidade reaproveita a função de apresentação do próprio Dashboard
// iFood (`renderIndicadores`, importada de
// dashboardExecutivoIndicadoresTabela.js) — zero marcação paralela. O
// calendário continua acessível como elemento AUXILIAR
// (botão abaixo), nunca a única coisa que o clique abre.

/** Mesmo mapeamento visual de `CLASSE_STATUS` (dashboardExecutivo.js), só
 * traduzido para o vocabulário de `tom` do card do Painel Administrativo
 * (ok/atencao/neutro) — é só COR por status, a classificação em si
 * (chave/label) é a mesma `statusIndicadorRentabilidade` do backend, nunca
 * recalculada aqui. `card()` escapa `nota` como texto puro (nunca HTML), por
 * isso o status aqui é só o rótulo — a cor fica a cargo de `tom`. */
const TOM_CARD_STATUS_INDICADOR = { dentro_da_meta: "ok", dentro_do_limite: "ok", atencao: "atencao", sem_dados: "neutro" };

function cardIndicadorOperacao({ label, valor, percentual, status, naoAplicavel, icone }) {
  if (naoAplicavel) return card({ label, valor: "Não se aplica", icone, tom: "" });
  const rotuloStatus = status?.label ?? "Dados insuficientes";
  const nota = percentual != null ? `${fmtPctRentabilidade(percentual)} do faturamento · ${rotuloStatus}` : rotuloStatus;
  return card({ label, valor, nota, tom: TOM_CARD_STATUS_INDICADOR[status?.chave] ?? "neutro", icone });
}

export function htmlDetalheUnidade(d, entrada = {}) {
  const u = d?.unidade ?? entrada ?? {};
  const dash = d?.dashboard ?? {};
  const cabecalho = cabecalhoDetalhe({
    voltar: "Voltar",
    titulo: u.unidadeNome ?? entrada.unidadeNome ?? "Unidade",
    selo: u.empresaNome ? chip({ classe: "muted", rotulo: u.empresaNome }) : "",
    sub: `Dashboard iFood completo · ${fmtMesLongo(d?.periodo?.ym)}${dash.modeloLogisticoRotulo ? ` · ${dash.modeloLogisticoRotulo}` : ""}`,
  });

  const auxiliares = `
    ${d?.situacaoFinanceira ? `<p>Classificação financeira da unidade: ${chipSituacaoRede(d.situacaoFinanceira)} · Situação baseada em Total de deduções dos Indicadores de Rentabilidade.</p>` : ""}
    <div class="padm-acoes-aux">
      <button type="button" class="btn btn-ghost btn-sm" data-padm-nav="calendario"
        data-id="${escapeHtml(u.unidadeId ?? "")}" data-nome="${escapeHtml(u.unidadeNome ?? "")}">
        ${icon("calendar", { size: 14 })} Ver calendário de lançamentos
      </button>
    </div>`;

  if (dash.agregado || !dash.cards) {
    return `${cabecalho}${auxiliares}${vazio(
      "Sem Dashboard iFood para esta unidade",
      "Esta unidade ainda não tem dados financeiros suficientes para o período selecionado.",
      { tom: "muted", icone: "info" },
    )}`;
  }

  const c = dash.cards;
  const cardsPrincipais = cards([
    card({ label: "Faturamento", valor: fmtDinheiro(c.faturamento?.valor), icone: "banknote" }),
    card({ label: "Receita líquida", valor: fmtDinheiro(c.receitaLiquida?.valor), nota: c.receitaLiquida?.percentual != null ? `${fmtPctRentabilidade(c.receitaLiquida.percentual)} do faturamento` : "", icone: "trending-up" }),
    card({ label: "Ticket médio", valor: fmtDinheiro(c.ticketMedio?.valor), icone: "receipt" }),
    card({ label: "Pedidos (iFood)", valor: fmtNum(dash.desempenhoOperacional?.acumuladoQtdVendas), icone: "shopping-cart" }),
    card({ label: "Novos clientes", valor: fmtNum(c.novosClientes?.valor), icone: "users" }),
  ].join(""));

  const cardsIndicadores = cards([
    cardIndicadorOperacao({ label: "Taxas e comissões", valor: fmtDinheiro(c.taxasComissoes?.valor), percentual: c.taxasComissoes?.percentual, status: c.taxasComissoes?.status, icone: "tag" }),
    cardIndicadorOperacao({ label: "Serviços e promoções", valor: fmtDinheiro(c.servicosPromocoes?.valor), percentual: c.servicosPromocoes?.percentual, status: c.servicosPromocoes?.status, icone: "tag" }),
    cardIndicadorOperacao({ label: "Taxas de entregadores", valor: fmtDinheiro(c.taxasEntregadores?.valor), percentual: c.taxasEntregadores?.percentual, status: c.taxasEntregadores?.status, naoAplicavel: c.taxasEntregadores?.naoAplicavel, icone: "truck" }),
    cardIndicadorOperacao({ label: "Total de deduções", valor: fmtDinheiro(c.totalDeducoes?.valor), percentual: c.totalDeducoes?.percentual, status: c.totalDeducoes?.status, icone: "trending-down" }),
  ].join(""));

  const projecao = dash.projecao ? secao({
    titulo: "Projeção do mês", icone: "trending-up",
    sub: `Confiabilidade: ${escapeHtml(dash.projecao.confiabilidade ?? "—")}${dash.projecao.parcial ? " · mês em andamento" : ""}`,
    corpo: cards([
      card({ label: "Projeção de faturamento", valor: fmtDinheiro(dash.projecao.projecaoMensal), icone: "trending-up" }),
      card({ label: "Média diária", valor: fmtDinheiro(dash.projecao.mediaDiaria), icone: "bar-chart" }),
      card({ label: "Dias resolvidos", valor: `${fmtNum(dash.projecao.diasResolvidos)} / ${fmtNum(dash.projecao.diasPrevistos)}`, icone: "calendar" }),
    ].join("")),
  }) : "";

  return `
    ${cabecalho}
    ${auxiliares}
    ${secao({ titulo: "Dashboard iFood do mês", icone: "banknote", corpo: cardsPrincipais })}
    ${secao({ titulo: "Composição das deduções", icone: "pie-chart", corpo: cardsIndicadores })}
    ${projecao}
    <div id="padm-unidade-indicadores"></div>`;
}

function ligarDetalheUnidade(d) {
  ligarNav();
  el('[data-padm-acao="voltar"]')?.addEventListener("click", () => nav.voltar?.());
  const box = el("#padm-unidade-indicadores");
  const dash = d?.dashboard;
  if (box && dash && !dash.agregado && dash.indicadoresRentabilidade) renderIndicadores(box, dash);
}

/** Linha de unidade no detalhe — mostra a frase operacional, não só o enum. */
function linhaUnidadeDetalhe(u, ordem) {
  const dias = fmtDiasPendentes(u.diasPendentes);
  const cat = CATEGORIA_D1[u.d1Status] ?? { classe: "muted", rotulo: u.d1Status ?? "—" };
  return `
    <li class="padm-item" data-padm-nav="unidade" data-id="${escapeHtml(u.unidadeId ?? "")}" data-nome="${escapeHtml(u.unidadeNome ?? "")}" tabindex="0" role="button">
      <span class="padm-item-ordem">${ordem}</span>
      <span class="padm-item-txt">
        <b>${escapeHtml(u.unidadeNome ?? "—")}</b>
        <small>${escapeHtml(EXPLICACAO_D1[u.d1Status] ?? cat.rotulo)}</small>
        ${notaHerdada(u.pendenciaHerdada, u.pendenciaHerdadaDesde)}
      </span>
      <span class="padm-item-tags">
        ${chipCategoria(u.d1Status, { comIcone: true })}
        ${chipCriticidade(u.criticidade)}
      </span>
      <span class="padm-item-dados">
        ${dias ? `<span class="padm-dado padm-dado--alerta"><small>no período</small><b>${escapeHtml(dias)}</b></span>` : ""}
        <span class="padm-dado"><small>conf. mês</small><b>${fmtConformidade(u.conformidadeMes, { semBase: "—" }).texto}</b></span>
      </span>
      <span class="padm-item-ir" aria-hidden="true">›</span>
    </li>`;
}

const rotuloStatusOrg = (s) => ({ ativa: "Ativa", teste: "Em teste", bloqueada: "Bloqueada", suspensa: "Suspensa", cancelada: "Cancelada" }[s] ?? (s ?? "—"));

function cabecalhoDetalhe({ voltar, titulo, selo = "", sub = "" }) {
  return `
    <div class="padm-detalhe-head">
      <button class="btn btn-ghost btn-sm padm-voltar" data-padm-acao="voltar">
        <span aria-hidden="true">‹</span> ${escapeHtml(voltar)}
      </button>
      <div class="padm-detalhe-titulo"><h2>${escapeHtml(titulo)}</h2>${selo}</div>
      ${sub ? `<p class="padm-detalhe-sub">${escapeHtml(sub)}</p>` : ""}
    </div>`;
}

// ===========================================================================
// 5b. REDE DE ASSOCIADOS — contas da plataforma + vínculos (somente leitura)
//     (nome interno: "mentorados" — id da aba, rota, funções e classes CSS)
// ===========================================================================
//
// Consome GET /administrativo/mentorados (mesma leitura do Painel SuperAdmin,
// exposta ao Painel Administrativo). NENHUMA ação administrativa aqui: só
// consulta. A busca (nome/e-mail) é client-side — são poucas contas e o gestor
// não deve pagar latência por filtrar o que já veio.

const contadorVinculos = (n) => `${fmtNum(n)} vínculo${Number(n) === 1 ? "" : "s"}`;
const plural = (n, singular, plur) => `${fmtNum(n)} ${Number(n) === 1 ? singular : plur}`;

function linhaMentorado(m, termo) {
  const n = m?.totalVinculos ?? 0;
  return `
    <li class="padm-ment-linha${m?.contaAtiva === false ? " padm-ment-linha--inativa" : ""}">
      <span class="padm-ment-id">
        <b>${realce(m?.nome ?? "—", termo)}</b>
        <small>${realce(m?.email ?? "—", termo)}</small>
        ${m?.multiPerfil ? `<span class="padm-ment-multi">${escapeHtml(String(m.perfis?.length ?? 0))} perfis nesta conta</span>` : ""}
      </span>
      <span class="padm-ment-vinc">
        <span class="padm-ment-contagem">${contadorVinculos(n)}</span>
        <small>${plural(m?.totalEmpresas ?? 0, "empresa", "empresas")}${(m?.totalUnidades ?? 0) > 0 ? ` · ${plural(m.totalUnidades, "unidade", "unidades")}` : ""}</small>
      </span>
      <span class="padm-ment-acao">
        <button type="button" class="btn btn-ghost btn-sm" data-padm-ment-ver="${escapeHtml(m?.id ?? "")}"
          ${n > 0 ? "" : "disabled"}>Ver vínculos</button>
      </span>
    </li>`;
}

/** @param {{mentorados: Array<object>, total: number}} d */
export function htmlMentorados(d, estado = viewMentorados) {
  const todos = d?.mentorados ?? [];
  const termoBruto = (estado.termo ?? "").trim();
  const termo = normalizarBusca(termoBruto);
  const visiveis = termo
    ? todos.filter((m) => normalizarBusca(`${m.nome ?? ""} ${m.email ?? ""}`).includes(termo))
    : todos;

  const cabecalho = `
    <header class="padm-ment-head">
      <div>
        <h2>Rede de Associados</h2>
        <p>Acompanhe os associados vinculados às empresas e unidades da Crescer com Delivery.</p>
      </div>
      <span class="padm-selo padm-selo--ok padm-ment-total">${fmtNum(todos.length)} ${todos.length === 1 ? "associado" : "associados"}</span>
    </header>`;

  if (!todos.length) {
    return `${cabecalho}${vazio(
      "Nenhum associado vinculado",
      "Assim que uma conta for associada a uma empresa ou unidade, ela aparece aqui.",
      { tom: "muted", icone: "users" },
    )}`;
  }

  const corpo = visiveis.length
    ? `<ul class="padm-ment-lista">${visiveis.map((m) => linhaMentorado(m, termo)).join("")}</ul>`
    : vazio(
        `Nada encontrado para "${escapeHtml(termoBruto)}"`,
        "A busca cobre nome e e-mail.",
        { tom: "muted", icone: "inbox" },
      );

  return `
    ${cabecalho}
    <div class="padm-barra-id">
      ${busca("padm-busca-mentorados", "Buscar por nome ou e-mail", estado.termo)}
      <span class="padm-ment-visiveis">${fmtNum(visiveis.length)} de ${fmtNum(todos.length)}</span>
    </div>
    ${secao({
      titulo: "Contas vinculadas",
      icone: "users",
      sub: "Toque em “Ver vínculos” para as empresas e unidades de cada conta",
      corpo,
    })}`;
}

function pintarMentorados() {
  const v = view();
  if (!v || !ultimoDados.mentorados) return;
  v.innerHTML = htmlMentorados(ultimoDados.mentorados, viewMentorados);
  ligarMentorados();
}

function ligarMentorados() {
  const inp = el("#padm-busca-mentorados");
  if (inp) {
    let t;
    inp.addEventListener("input", () => {
      clearTimeout(t);
      const valor = inp.value;
      t = setTimeout(() => {
        viewMentorados.termo = valor;
        pintarMentorados();
        const novo = el("#padm-busca-mentorados");
        if (novo) { novo.focus(); novo.setSelectionRange?.(valor.length, valor.length); }
      }, 160);
    });
  }
  els("[data-padm-ment-ver]").forEach((b) =>
    b.addEventListener("click", () => abrirDrawerVinculos(b.dataset.padmMentVer)));
}

// ---- Drawer lateral: "Vínculos de <nome>" ---------------------------------

/** Grupo de uma empresa dentro do drawer. */
function blocoVinculoEmpresa(g, multiPerfil) {
  const statusChip = g.empresaStatus && g.empresaStatus !== "ativa"
    ? chip({ classe: "muted", rotulo: rotuloStatusOrg(g.empresaStatus) })
    : "";
  const tags = multiPerfil && g.perfilNomes?.length
    ? `<span class="padm-vinc-perfis">${g.perfilNomes.map((p) => `<span class="padm-chip padm-chip--muted">perfil ${escapeHtml(p)}</span>`).join("")}</span>`
    : "";
  const papel = g.associacaoDireta
    ? `<span class="padm-vinc-papel">Acesso à empresa${g.papelRotulo ? ` · ${escapeHtml(g.papelRotulo)}` : ""}</span>`
    : `<span class="padm-vinc-papel padm-vinc-papel--indireta">Acesso apenas a unidades</span>`;
  const unidades = g.unidades?.length
    ? `<ul class="padm-vinc-unidades">${g.unidades.map((u) => `
        <li>
          <span>${escapeHtml(u.unidadeNome ?? "—")}</span>
          ${u.papelRotulo ? `<small>${escapeHtml(u.papelRotulo)}</small>` : ""}
          ${multiPerfil && u.perfilNome ? `<small class="padm-vinc-uperfil">perfil ${escapeHtml(u.perfilNome)}</small>` : ""}
        </li>`).join("")}</ul>`
    : `<p class="padm-vinc-semuni">Sem unidade específica — acesso no nível da empresa.</p>`;

  return `
    <section class="padm-vinc-grupo">
      <header>
        <span class="padm-vinc-emp">${icon("building", { size: 14 })}<b>${escapeHtml(g.empresaNome ?? "—")}</b>${statusChip}</span>
        ${papel}
      </header>
      ${tags}
      ${unidades}
    </section>`;
}

/** @param {object} m um item de `mentorados` */
export function htmlDrawerVinculos(m) {
  if (!m) return "";
  const multi = !!m.multiPerfil;
  const perfis = multi
    ? `<div class="padm-vinc-contaperfis">
         <span class="padm-vinc-rot">Perfis nesta conta</span>
         <span>${m.perfis.map((p) => `<span class="padm-chip padm-chip--${p.ativo === false ? "muted" : "ok"}">${escapeHtml(p.nome)}</span>`).join("")}</span>
       </div>`
    : "";
  const grupos = (m.vinculos ?? []).map((g) => blocoVinculoEmpresa(g, multi)).join("");

  return `
    <div class="padm-modal-fundo" data-padm-acao="fechar-vinculos"></div>
    <aside class="padm-drawer" role="dialog" aria-modal="true" aria-labelledby="padm-vinc-tit">
      <header class="padm-modal-head">
        <div>
          <h2 id="padm-vinc-tit">Vínculos de ${escapeHtml(m.nome ?? "—")}</h2>
          <p>${escapeHtml(m.email ?? "—")} · ${contadorVinculos(m.totalVinculos ?? 0)}</p>
        </div>
        <button class="padm-modal-x" data-padm-acao="fechar-vinculos" aria-label="Fechar">✕</button>
      </header>
      <div class="padm-drawer-corpo">
        ${perfis}
        ${grupos || vazio("Sem vínculos", "Esta conta não está associada a nenhuma empresa ou unidade.", { tom: "muted", icone: "inbox" })}
      </div>
    </aside>`;
}

let onEscVinculos = null;

export function abrirDrawerVinculos(id) {
  const m = (ultimoDados.mentorados?.mentorados ?? []).find((x) => x.id === id);
  if (!m) return;
  const cx = caixaModal();
  if (!cx) return;
  cx.hidden = false;
  cx.classList.add("padm-modal-wrap--drawer");
  cx.innerHTML = htmlDrawerVinculos(m);
  els('[data-padm-acao="fechar-vinculos"]').forEach((b) => b.addEventListener("click", fecharDrawerVinculos));
  onEscVinculos = (e) => { if (e.key === "Escape") fecharDrawerVinculos(); };
  try { document.addEventListener("keydown", onEscVinculos); } catch { /* fake DOM */ }
}

export function fecharDrawerVinculos() {
  const cx = caixaModal();
  if (!cx) return;
  cx.hidden = true;
  cx.classList.remove("padm-modal-wrap--drawer");
  cx.innerHTML = "";
  if (onEscVinculos) { try { document.removeEventListener("keydown", onEscVinculos); } catch { /* fake DOM */ } onEscVinculos = null; }
}

// ===========================================================================
// 5B. COMUNICAÇÃO / WHATSAPP  (Checkpoint H.3-A)
//
// Vocabulário de NEGÓCIO, nunca de engenharia — o gestor nunca vê
// offline_batch/marker/auth-state/lease/socketGeneration. Reaproveita 100%
// dos átomos visuais existentes (card/cards/chip/secao/busca/vazio/erro) —
// nenhuma classe CSS nova além de 2-3 utilitárias específicas da tabela de
// fila/histórico (ver styles.css, bloco "Comunicação").
//
// ESTE CHECKPOINT NÃO ENVIA WHATSAPP: não existe nenhum botão de envio, e o
// único formulário de escrita (drawer da empresa) nunca manda `habilitado`
// no corpo — o backend recusaria de qualquer forma.
// ===========================================================================

const ROTULO_STATUS_CONFIG = {
  NAO_CONFIGURADA: { classe: "muted", rotulo: "Não configurada" },
  CONFIGURACAO_INCOMPLETA: { classe: "atencao", rotulo: "Configuração incompleta" },
  PRONTA_PARA_HABILITAR: { classe: "ok", rotulo: "Pronta para habilitar" },
  PAUSADA: { classe: "muted", rotulo: "Pausada" },
  HABILITADA: { classe: "ok", rotulo: "Habilitada" },
};
const chipStatusConfig = (s) => chip(ROTULO_STATUS_CONFIG[s] ?? { classe: "muted", rotulo: s ?? "—" });

const ROTULO_GATEWAY = { conectado: "Conectado", desconectado: "Desconectado", instavel: "Instável", desconhecido: "Desconhecido" };
const ROTULO_WORKER = { habilitado: "Habilitado", desabilitado: "Desabilitado" };
const ROTULO_MODO = { NORMAL: "Ativa", REACTIVE_ONLY: "Somente reativa", DISABLED: "Pausada" };
const ROTULO_STATUS_MSG = {
  SCHEDULED: "Agendada", PROCESSING: "Processando", SENDING: "Enviando", DELIVERY_UNKNOWN: "Entrega incerta",
  FAILED: "Falhou", SENT: "Enviada", DELIVERED: "Entregue", READ: "Lida", CANCELLED: "Cancelada", BLOCKED: "Bloqueada",
};

/** Cards de saúde da Central (H.4-B.5): Automação, Gateway WhatsApp, Worker, Piloto, Organizações. */
export const htmlComunicacaoCards = htmlCardsSaude;

/** Lista de empresas da Central (contato mascarado, consentimento, número, opt-out, última mensagem, próxima ação). */
export const htmlComunicacaoEmpresas = htmlEmpresasCentral;
export const htmlComunicacaoConfiguracoes = htmlConfiguracoesCentral;
export { htmlResumoEmpresas };

function linhaFila(m, nomePorOrg) {
  return `<tr>
    <td>${escapeHtml(nomePorOrg.get(m.organizacao_id) ?? m.organizacao_id.slice(0, 8))}</td>
    <td>${escapeHtml(ROTULO_STATUS_MSG[m.status] ?? m.status)}</td>
    <td>${escapeHtml(fmtData(m.disponivel_em))}</td>
    <td>${m.tentativas}/${m.max_tentativas}</td>
  </tr>`;
}

function htmlPaginacao(pacote, prefixo) {
  if (!pacote || pacote.total <= pacote.porPagina) return "";
  const totalPaginas = Math.ceil(pacote.total / pacote.porPagina);
  return `<div class="padm-paginacao">
    <button type="button" class="btn btn-ghost btn-sm" data-padm-com-pag="${prefixo}:anterior" ${pacote.pagina <= 1 ? "disabled" : ""}>‹ Anterior</button>
    <span>Página ${pacote.pagina} de ${totalPaginas} · ${pacote.total} no total</span>
    <button type="button" class="btn btn-ghost btn-sm" data-padm-com-pag="${prefixo}:proximo" ${pacote.pagina >= totalPaginas ? "disabled" : ""}>Próxima ›</button>
  </div>`;
}

export function htmlComunicacaoFila(pacote, orgs) {
  if (!pacote) return carregando("lista");
  if (!pacote.itens.length) return vazio("Não há mensagens na fila.", "Nenhuma mensagem agendada, em processamento ou com entrega incerta no momento.", { tom: "ok" });
  const nomePorOrg = new Map((orgs ?? []).map((o) => [o.organizacaoId, o.nome]));
  return `
    <div class="padm-tabela-wrap">
      <table class="padm-tabela">
        <thead><tr><th>Empresa</th><th>Situação</th><th>Agendado para</th><th>Tentativas</th></tr></thead>
        <tbody>${pacote.itens.map((m) => linhaFila(m, nomePorOrg)).join("")}</tbody>
      </table>
    </div>
    ${htmlPaginacao(pacote, "fila")}`;
}

/** Histórico COMPLETO de mensagens da Central (todas as origens e status). */
export function htmlComunicacaoHistorico(pacote, orgs, filtros = viewComunicacao.hist) {
  return htmlHistoricoCentral(pacote, filtros, orgs ?? []);
}

function htmlComunicacao() {
  const r = ultimoDados.comunicacaoResumo;
  const orgs = ultimoDados.comunicacaoOrgs ?? [];
  const aba = viewComunicacao.aba;
  let corpo;
  if (aba === "empresas") {
    corpo = secao({ titulo: "Empresas e responsáveis", icone: "building", sub: "Uma linha por empresa: quem recebe os avisos, o status do WhatsApp e o próximo passo. O responsável é cadastrado por empresa — nunca inferido de usuário ou unidade.", corpo: htmlEmpresasCentral(ultimoDados.comunicacaoEmpresas ?? orgs, viewComunicacao.termo, viewComunicacao.filtro, r) });
  } else if (aba === "historico") {
    corpo = secao({ titulo: "Histórico de Mensagens", icone: "message-circle", sub: "Todas as mensagens — automação, reforço, aviso tardio e testes. Telefones sempre mascarados.", corpo: htmlComunicacaoHistorico(ultimoDados.comunicacaoMensagens, orgs) });
  } else if (aba === "fila") {
    corpo = secao({ titulo: "Fila", icone: "clock", sub: "Mensagens agendadas ou em processamento.", corpo: htmlComunicacaoFila(ultimoDados.comunicacaoFila, orgs) });
  } else if (aba === "configuracoes") {
    corpo = htmlConfiguracoesCentral(ultimoDados.comunicacaoConfig, ultimoDados.comunicacaoDisponibilidade);
  } else if (aba === "teste") {
    corpo = htmlAbaTeste({ resumo: r, orgs, testes: ultimoDados.comunicacaoTestes });
  } else {
    corpo = `${htmlSaudeComunicacao(r)}${htmlFluxoComunicacao()}${htmlAtivacaoComunicacao(ultimoDados.comunicacaoAtivacao)}`;
  }
  return `${htmlCabecalhoCentral()}${htmlCardsSaude(r)}${htmlAbasCentral(aba)}${corpo}`;
}

function pintarComunicacao() {
  const v = view();
  if (!v) return;
  v.innerHTML = htmlComunicacao();
  ligarComunicacao();
}

/** Filtros da tela (datas locais AAAA-MM-DD) -> parâmetros da API (ISO). */
function filtrosHistoricoParaApi() {
  const h = viewComunicacao.hist;
  const desde = h.desde ? new Date(`${h.desde}T00:00:00`).toISOString() : "";
  const ate = h.ate ? new Date(`${h.ate}T23:59:59.999`).toISOString() : "";
  return { organizacaoId: h.organizacaoId, unidadeId: h.unidadeId, status: h.status, origem: h.origem, busca: h.busca, desde, ate, pagina: viewComunicacao.historicoPagina };
}

async function carregarSubAbaComunicacao() {
  const api = ultimoDados.comunicacaoApi ?? painelAdmApi;
  const v = view();
  if (v) v.innerHTML = htmlComunicacao(); // mantém os cards, troca só o corpo pro skeleton na próxima pintura
  try {
    if (viewComunicacao.aba === "fila") {
      ultimoDados.comunicacaoFila = await api.comunicacaoFila({ pagina: viewComunicacao.filaPagina });
    } else if (viewComunicacao.aba === "historico") {
      ultimoDados.comunicacaoMensagens = await api.comunicacaoMensagens(filtrosHistoricoParaApi());
    } else if (viewComunicacao.aba === "empresas") {
      await recarregarEmpresasComunicacao(api);
    } else if (viewComunicacao.aba === "configuracoes") {
      [ultimoDados.comunicacaoConfig, ultimoDados.comunicacaoDisponibilidade] = await Promise.all([api.comunicacaoConfiguracaoOperacional(), api.comunicacaoDisponibilidade()]);
    } else if (viewComunicacao.aba === "teste") {
      ultimoDados.comunicacaoTestes = await api.comunicacaoMensagens({ origem: "teste_controlado", porPagina: 10 });
    }
    pintarComunicacao();
  } catch (e) {
    if (v) v.innerHTML = erro(e);
  }
}

/** Recarrega resumo + empresas + ativação depois de uma alavanca (habilitar/desabilitar/modo) e repinta. */
/** Busca/filtro da aba Empresas são resolvidos no SERVIDOR (o telefone completo nunca chega ao navegador). */
async function recarregarEmpresasComunicacao(api) {
  ultimoDados.comunicacaoEmpresas = await api.comunicacaoOrganizacoes({
    busca: viewComunicacao.termo || undefined, filtro: viewComunicacao.filtro === "todos" ? undefined : viewComunicacao.filtro,
  });
}

async function acaoEmpresaComunicacao(b) {
  const api = ultimoDados.comunicacaoApi ?? painelAdmApi;
  const org = b.dataset.padmComOrg;
  const acao = b.dataset.padmComAcao;
  if (acao === "gerenciar" || acao === "editar" || acao === "validar") {
    await abrirDrawerComunicacao(org, { foco: acao === "gerenciar" ? null : "responsavel" });
  } else if (acao === "historico") {
    viewComunicacao.aba = "historico"; viewComunicacao.hist.organizacaoId = org; viewComunicacao.historicoPagina = 1;
    carregarSubAbaComunicacao();
  } else if (acao === "alternar-ativo") {
    const ativar = b.dataset.padmComAtivo !== "1";
    if (!confirm(ativar ? "Reativar o recebimento de avisos deste responsável?" : "Desativar o recebimento de avisos deste responsável? Nenhuma mensagem será enviada a ele.")) return;
    b.disabled = true;
    try {
      await api.comunicacaoDefinirAtivoResponsavel(org, b.dataset.padmComContato, ativar);
      await recarregarComunicacaoAposAcao(api);
    } catch (err) {
      b.disabled = false;
      alert(err.message || "Não foi possível alterar o recebimento de avisos.");
    }
  }
}

/** Depois de uma ação no drawer da empresa: com a Central montada, recarrega SÓ a Central (nunca repinta a tela legada por cima dela). */
async function aposAcaoNaEmpresa(api) {
  if (recarregarCentral()) return;
  await recarregarComunicacaoAposAcao(api);
}

async function recarregarComunicacaoAposAcao(api) {
  const [resumoC, orgsC, ativC] = await Promise.all([
    api.comunicacaoResumo(), api.comunicacaoOrganizacoes({}),
    Promise.resolve().then(() => api.comunicacaoAtivacao?.()).catch(() => null),
  ]);
  ultimoDados.comunicacaoResumo = resumoC;
  ultimoDados.comunicacaoOrgs = orgsC;
  await recarregarEmpresasComunicacao(api);
  ultimoDados.comunicacaoAtivacao = ativC ?? null;
  pintarComunicacao();
}

// ---- Detalhe de UMA mensagem (modal lateral) ----

async function abrirDetalheMensagem(id) {
  const cx = caixaModal();
  if (!cx) return;
  const api = ultimoDados.comunicacaoApi ?? painelAdmApi;
  cx.hidden = false;
  cx.classList.add("padm-modal-wrap--drawer");
  cx.innerHTML = `<div class="padm-drawer">${carregando("lista")}</div>`;
  try {
    cx.innerHTML = htmlDetalheMensagem(await api.comunicacaoMensagem(id));
    el('[data-padm-acao="fechar-detalhe-mensagem"]')?.addEventListener("click", fecharDrawerComunicacao);
  } catch (e) {
    cx.innerHTML = `<div class="padm-drawer">${erro(e)}</div>`;
  }
  onEscComunicacao = (ev) => { if (ev.key === "Escape") fecharDrawerComunicacao(); };
  try { document.addEventListener("keydown", onEscComunicacao); } catch { /* fake DOM */ }
}

// ---- TESTE CONTROLADO (modal + acompanhamento) ----
// Nunca faz retry: o POST usa o MESMO testeId enquanto o modal está aberto (duplo clique = uma mensagem). O acompanhamento só LÊ o status.

const TESTE_INTERVALO_MS = 4000;
const TESTE_LIMITE_ACOMPANHAMENTO_MS = 10 * 60_000;
const estadoTeste = { timer: null, testeId: null, organizacaoId: null, mensagemId: null, preparo: null, status: null, iniciadoEm: 0, fase: "confirmar", erro: null };

function pararAcompanhamentoTeste() {
  if (estadoTeste.timer) { clearInterval(estadoTeste.timer); estadoTeste.timer = null; }
}

function pintarModalTeste() {
  const cx = caixaModal();
  if (!cx) return;
  cx.innerHTML = htmlModalTeste(estadoTeste.preparo, {
    fase: estadoTeste.fase, status: estadoTeste.status, erro: estadoTeste.erro, segundosAguardando: estadoTeste.status?.segundosDesdeEnvio ?? 0,
  });
  ligarModalTeste();
}

function fecharModalTeste() {
  pararAcompanhamentoTeste();
  const houveEnvio = !!estadoTeste.mensagemId;
  fecharDrawerComunicacao();
  if (houveEnvio) aoAtualizarCentral?.();
}

function ligarModalTeste() {
  const api = ultimoDados.comunicacaoApi ?? painelAdmApi;
  els('[data-padm-acao="fechar-teste"]').forEach((b) => b.addEventListener("click", fecharModalTeste));
  els("[data-padm-com-msg]").forEach((b) => b.addEventListener("click", () => abrirDetalheMensagem(b.dataset.padmComMsg)));
  const marca = el("#padm-teste-confirma");
  const botao = el('[data-padm-acao="confirmar-teste"]');
  if (marca && botao) marca.addEventListener("change", () => { botao.disabled = !marca.checked; });
  el("#padm-teste-unidade")?.addEventListener("change", async (e) => {
    try {
      estadoTeste.preparo = await api.comunicacaoTestePreparo({ organizacaoId: estadoTeste.organizacaoId, unidadeId: e.target.value });
      pintarModalTeste();
    } catch (err) { estadoTeste.fase = "erro"; estadoTeste.erro = err.message; pintarModalTeste(); }
  });
  botao?.addEventListener("click", async (e) => {
    if (!marca?.checked) return;
    e.target.disabled = true; // duplo clique: o botão some do fluxo e o testeId é o mesmo
    estadoTeste.fase = "enviando";
    pintarModalTeste();
    try {
      const r = await api.comunicacaoTesteEnviar({ organizacaoId: estadoTeste.organizacaoId, unidadeId: estadoTeste.preparo.unidade.unidadeId, testeId: estadoTeste.testeId });
      estadoTeste.mensagemId = r.mensagemId;
      estadoTeste.fase = "acompanhando";
      estadoTeste.iniciadoEm = Date.now();
      await atualizarStatusTeste(api);
      estadoTeste.timer = setInterval(() => { atualizarStatusTeste(api); }, TESTE_INTERVALO_MS);
    } catch (err) {
      estadoTeste.fase = "erro";
      estadoTeste.erro = err?.status ? err.message : "Não foi possível confirmar o envio. Verifique o histórico antes de tentar novamente — nada será reenviado automaticamente.";
      pintarModalTeste();
    }
  });
}

async function atualizarStatusTeste(api) {
  if (!estadoTeste.mensagemId) return;
  try {
    estadoTeste.status = await api.comunicacaoTesteStatus(estadoTeste.mensagemId);
    pintarModalTeste();
    if (testeTerminou(estadoTeste.status) || Date.now() - estadoTeste.iniciadoEm > TESTE_LIMITE_ACOMPANHAMENTO_MS) pararAcompanhamentoTeste();
  } catch { /* uma falha de leitura nunca vira falha do teste: tenta de novo no próximo intervalo */ }
}

async function abrirModalTeste() {
  const cx = caixaModal();
  const organizacaoId = el("#padm-teste-org")?.value;
  if (!cx || !organizacaoId) return;
  const api = ultimoDados.comunicacaoApi ?? painelAdmApi;
  pararAcompanhamentoTeste();
  Object.assign(estadoTeste, { testeId: globalThis.crypto?.randomUUID?.() ?? null, organizacaoId, mensagemId: null, preparo: null, status: null, iniciadoEm: 0, fase: "confirmar", erro: null });
  if (!estadoTeste.testeId) { alert("Este navegador não suporta o envio de teste."); return; }
  cx.hidden = false;
  cx.classList.add("padm-modal-wrap--drawer");
  cx.innerHTML = htmlModalTeste(null);
  onEscComunicacao = (ev) => { if (ev.key === "Escape") fecharModalTeste(); };
  try { document.addEventListener("keydown", onEscComunicacao); } catch { /* fake DOM */ }
  try {
    estadoTeste.preparo = await api.comunicacaoTestePreparo({ organizacaoId });
  } catch (err) { estadoTeste.fase = "erro"; estadoTeste.erro = err.message; estadoTeste.preparo = estadoTeste.preparo ?? { organizacao: {}, unidade: {}, contato: null }; }
  pintarModalTeste();
}

// ---- CENTRAL DE COMUNICAÇÃO (redesenho): a tela é montada por central/centralComunicacao.js; o que ficou aqui são as costuras com o que já existia ----
// (ativação global da comunicação, drawer de configuração da empresa, detalhe de mensagem e teste controlado), reaproveitados sem duplicar regra.

/** Repinta a aba que estiver aberta na Central depois de uma ação legada (ativação/teste). Definido por `ligarLegadoCentral`. */
let aoAtualizarCentral = null;

/** Liga os botões de ATIVAÇÃO e de TESTE que o HTML legado (htmlAtivacaoComunicacao/htmlAbaTeste) desenha dentro da Central. Escopo: só dentro de `host`. */
function ligarLegadoCentral(host, { aoAtualizar } = {}) {
  aoAtualizarCentral = aoAtualizar ?? null;
  const api = ultimoDados.comunicacaoApi ?? painelAdmApi;
  const q = (sel) => host.querySelector(sel);
  q('[data-padm-acao="pedir-ativar-comunicacao"]')?.addEventListener("click", (e) => {
    e.currentTarget.hidden = true;
    const painel = e.currentTarget.parentElement?.querySelector(".padm-ativacao-confirmar");
    if (painel) painel.hidden = false;
  });
  q('[data-padm-acao="cancelar-ativar-comunicacao"]')?.addEventListener("click", (e) => {
    const raiz = e.currentTarget.closest(".padm-ativacao-acao");
    raiz?.querySelector(".padm-ativacao-confirmar")?.setAttribute("hidden", "");
    const botao = raiz?.querySelector('[data-padm-acao="pedir-ativar-comunicacao"]');
    if (botao) botao.hidden = false;
  });
  q('[data-padm-acao="confirmar-ativar-comunicacao"]')?.addEventListener("click", async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { await api.comunicacaoDefinirModo("NORMAL"); aoAtualizarCentral?.(); } catch (err) { b.disabled = false; alert(err.message || "Não foi possível ativar a comunicação."); }
  });
  q('[data-padm-acao="desativar-comunicacao"]')?.addEventListener("click", async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { await api.comunicacaoDefinirModo("DISABLED"); aoAtualizarCentral?.(); } catch (err) { b.disabled = false; alert(err.message || "Não foi possível desativar a comunicação."); }
  });
  host.querySelectorAll("[data-padm-com-msg]").forEach((b) => b.addEventListener("click", () => abrirDetalheMensagem(b.dataset.padmComMsg)));
  q('[data-padm-acao="abrir-teste"]')?.addEventListener("click", () => abrirModalTeste());
  ligarGrupoInterno(host, api);
}

/** Monta a Central de Comunicação na tela (a costura entre o painel legado e o módulo novo). */
function renderCentralComunicacao(v, api) {
  ultimoDados.comunicacaoApi = api;
  return renderCentral(v, api, {
    abrirEmpresa: (organizacaoId, opcoes) => abrirDrawerComunicacao(organizacaoId, opcoes),
    abrirDetalheMensagem: (id) => abrirDetalheMensagem(id),
    irParaTela: (id) => nav.irParaTela(id),
    aoAcessoRevogado: nav.aoAcessoRevogado,
    operadorNome: () => (typeof document !== "undefined" ? document.getElementById("padm-nome")?.textContent?.trim() || null : null),
    htmlAtivacao: (a) => htmlAtivacaoComunicacao(a),
    htmlTeste: (dados) => htmlAbaTeste(dados),
    ligarLegado: (host, opcoes) => ligarLegadoCentral(host, opcoes),
  });
}

function ligarComunicacao() {
  const apiAtiv = ultimoDados.comunicacaoApi ?? painelAdmApi;
  el('[data-padm-acao="pedir-ativar-comunicacao"]')?.addEventListener("click", (e) => {
    e.target.hidden = true;
    const painel = e.target.parentElement?.querySelector(".padm-ativacao-confirmar");
    if (painel) painel.hidden = false;
  });
  el('[data-padm-acao="cancelar-ativar-comunicacao"]')?.addEventListener("click", (e) => {
    const raiz = e.target.closest(".padm-ativacao-acao");
    raiz?.querySelector(".padm-ativacao-confirmar")?.setAttribute("hidden", "");
    const botao = raiz?.querySelector('[data-padm-acao="pedir-ativar-comunicacao"]');
    if (botao) botao.hidden = false;
  });
  el('[data-padm-acao="confirmar-ativar-comunicacao"]')?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    try {
      await apiAtiv.comunicacaoDefinirModo("NORMAL");
      await recarregarComunicacaoAposAcao(apiAtiv);
    } catch (err) {
      e.target.disabled = false;
      alert(err.message || "Não foi possível ativar a comunicação.");
    }
  });
  el('[data-padm-acao="desativar-comunicacao"]')?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    try {
      await apiAtiv.comunicacaoDefinirModo("DISABLED");
      await recarregarComunicacaoAposAcao(apiAtiv);
    } catch (err) {
      e.target.disabled = false;
      alert(err.message || "Não foi possível desativar a comunicação.");
    }
  });
  els("[data-padm-com-aba]").forEach((b) => b.addEventListener("click", () => {
    viewComunicacao.aba = b.dataset.padmComAba;
    carregarSubAbaComunicacao();
  }));
  const inp = el("#padm-com-busca");
  if (inp) {
    let t;
    inp.addEventListener("input", () => {
      clearTimeout(t);
      const valor = inp.value;
      t = setTimeout(async () => {
        viewComunicacao.termo = valor;
        if (viewComunicacao.aba === "empresas") {
          try { await recarregarEmpresasComunicacao(ultimoDados.comunicacaoApi ?? painelAdmApi); } catch { /* mantém a lista anterior */ }
        }
        pintarComunicacao();
        const novo = el("#padm-com-busca");
        if (novo) { novo.focus(); novo.setSelectionRange?.(valor.length, valor.length); }
      }, 260);
    });
  }
  els("[data-padm-com-org]:not([data-padm-com-acao])").forEach((b) =>
    b.addEventListener("click", () => abrirDrawerComunicacao(b.dataset.padmComOrg)));
  els("[data-padm-com-acao]").forEach((b) => b.addEventListener("click", (ev) => { ev.stopPropagation(); acaoEmpresaComunicacao(b); }));
  els("[data-padm-com-filtro]").forEach((b) => b.addEventListener("click", () => {
    viewComunicacao.filtro = b.dataset.padmComFiltro;
    carregarSubAbaComunicacao();
  }));
  el("#padm-com-disp-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const api = ultimoDados.comunicacaoApi ?? painelAdmApi;
    try {
      ultimoDados.comunicacaoDisponibilidade = await api.comunicacaoAtualizarDisponibilidade({
        dadosDisponiveisApos: String(fd.get("dadosDisponiveisApos") ?? ""), enviosPermitidosApos: String(fd.get("enviosPermitidosApos") ?? ""),
      });
      pintarComunicacao();
    } catch (err) {
      alert(err.message || "Não foi possível salvar os horários.");
    }
  });
  els("[data-padm-com-msg]").forEach((b) =>
    b.addEventListener("click", () => abrirDetalheMensagem(b.dataset.padmComMsg)));
  els("[data-padm-com-pag]").forEach((b) => b.addEventListener("click", () => {
    const [alvo, dir] = b.dataset.padmComPag.split(":");
    const campo = alvo === "fila" ? "filaPagina" : "historicoPagina";
    viewComunicacao[campo] = Math.max(1, viewComunicacao[campo] + (dir === "proximo" ? 1 : -1));
    carregarSubAbaComunicacao();
  }));
  // Histórico: filtros (empresa/unidade/status/origem/período/busca por nome)
  el("#padm-com-filtros")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    for (const k of Object.keys(viewComunicacao.hist)) viewComunicacao.hist[k] = String(f.get(k) ?? "").trim();
    viewComunicacao.historicoPagina = 1;
    carregarSubAbaComunicacao();
  });
  el("#padm-com-filtros select[name=organizacaoId]")?.addEventListener("change", (e) => {
    // trocar a empresa zera a unidade (as opções mudam) e repinta sem consultar a rede
    const f = new FormData(e.target.form);
    for (const k of Object.keys(viewComunicacao.hist)) viewComunicacao.hist[k] = String(f.get(k) ?? "").trim();
    viewComunicacao.hist.unidadeId = "";
    pintarComunicacao();
  });
  el('[data-padm-acao="limpar-filtros-historico"]')?.addEventListener("click", () => {
    for (const k of Object.keys(viewComunicacao.hist)) viewComunicacao.hist[k] = "";
    viewComunicacao.historicoPagina = 1;
    carregarSubAbaComunicacao();
  });
  el('[data-padm-acao="abrir-teste"]')?.addEventListener("click", () => abrirModalTeste());
}

// ---- Drawer: detalhe da empresa + configuração segura (nunca habilita envio) ----

let onEscComunicacao = null;

// (Removido na migration 100: o seletor de PERFIL listava perfis com ACESSO à empresa como candidatos a destinatário. O responsável é cadastrado por nome + telefone.)

const ITENS_CHECKLIST_ATIVACAO = [
  ["responsavelDefinido", "Destinatário definido"],
  ["telefoneValido", "Telefone válido"],
  ["consentimento", "Consentimento"],
  ["telefoneVerificado", "WhatsApp validado"],
  ["timezone", "Timezone"],
  ["tipoAlerta", "Tipo de alerta"],
  ["organizacaoHabilitada", "Empresa habilitada"],
  ["envioAutomatico", "Envio automático"],
  ["comunicacaoGlobalAtiva", "Comunicação global ativa"],
];

/** Checklist de prontidão da empresa — 100% a partir do que o backend já devolveu, nunca calculado de novo aqui. */
export function htmlChecklistAtivacao(c) {
  if (!c) return "";
  return `<ul class="padm-checklist-piloto">${ITENS_CHECKLIST_ATIVACAO.map(([chave, rotulo]) =>
    `<li class="${c[chave] ? "padm-check-ok" : "padm-check-pendente"}">${icon(c[chave] ? "check-circle" : "minus-circle", { size: 13 })} ${escapeHtml(rotulo)} <span class="padm-check-estado">${c[chave] ? "(pronto)" : "(pendente)"}</span></li>`).join("")}</ul>`;
}

/**
 * Painel do KILL SWITCH GLOBAL. Mostra o que o SERVIDOR informa (modo, empresas habilitadas/com envio automático, pendências, WhatsApp) e as duas ações
 * globais: "Ativar comunicação" (com confirmação) e "Desativar comunicação" (sem fricção). DISABLED bloqueia TODO envio real. Nunca recebe/mostra telefone.
 */
export function htmlAtivacaoComunicacao(a) {
  if (!a) return "";
  const ativa = a.modo === "NORMAL";
  const pronto = a.gateway === "conectado";
  const lista = `<ul class="padm-ativacao-lista">
      <li>Empresas habilitadas: <strong>${Number(a.organizacoesHabilitadas ?? 0)}</strong> · com envio automático: <strong>${Number(a.organizacoesComEnvioAutomatico ?? 0)}</strong> · pendências D-1 dessas empresas: <strong>${Number(a.pendenciasElegiveis ?? 0)}</strong></li>
      <li>WhatsApp: <strong>${escapeHtml(ROTULO_GATEWAY[a.gateway] ?? "—")}</strong></li>
      ${a.pilotoLegado?.configurado ? `<li>Variáveis do piloto: <strong>${escapeHtml(a.pilotoLegado.rotulo)}</strong></li>` : ""}
    </ul>`;
  const corpo = ativa
    ? `<p>${chip({ classe: "ok", rotulo: "Comunicação automática ativa" })}</p>${lista}
       <button type="button" class="btn btn-perigo btn-sm" data-padm-acao="desativar-comunicacao">Desativar comunicação (kill switch)</button>`
    : `<p>${a.modo === "REACTIVE_ONLY"
         ? chip({ classe: "atencao", rotulo: "Somente respostas (REACTIVE_ONLY) — alertas automáticos não são enviados" })
         : chip({ classe: "muted", rotulo: a.modo === "DISABLED" ? "Comunicação desativada (DISABLED) — nenhum envio real" : "Modo desconhecido — envio bloqueado" })}</p>${lista}
       <div class="padm-ativacao-acao">
         <button type="button" class="btn btn-primary btn-sm" data-padm-acao="pedir-ativar-comunicacao" ${pronto ? "" : "disabled"} ${pronto ? "" : 'title="O WhatsApp precisa estar conectado."'}>Ativar comunicação</button>
         <div class="padm-ativacao-confirmar" hidden>
           <p>Você está prestes a ativar a comunicação. Existem ${Number(a.organizacoesComEnvioAutomatico ?? 0)} empresa(s) com envio automático e ${Number(a.pendenciasElegiveis ?? 0)} pendência(s) D-1 delas. Ao confirmar, o worker poderá criar e enviar mensagens conforme horário, jitter, limites, cooldown e idempotência.</p>
           <div>
             <button type="button" class="btn btn-ghost btn-sm" data-padm-acao="cancelar-ativar-comunicacao">Cancelar</button>
             <button type="button" class="btn btn-primary btn-sm" data-padm-acao="confirmar-ativar-comunicacao">Ativar comunicação</button>
           </div>
         </div>
       </div>`;
  return secao({ titulo: "Comunicação global (kill switch)", icone: "bell", sub: "Única alavanca global de envio — DISABLED bloqueia todo envio real, sempre com auditoria do operador.", corpo });
}

export function htmlDrawerComunicacao(d, painel = null) {
  const cfg = d.configuracao;
  const checklist = d.checklistAtivacao;
  const prontos = checklist ? ITENS_CHECKLIST_ATIVACAO.filter(([k]) => checklist[k]).length : 0;
  const pendentes = d.unidades?.length ?? 0;
  return `
    <div class="padm-drawer padm-drawer--wa">
      <header class="padm-drawer-head">
        <div class="padm-drawer-tit">
          <small>${icon("message-circle", { size: 12 })} Avisos pelo WhatsApp</small>
          <h2>${escapeHtml(d.organizacao.nome)}</h2>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" data-padm-acao="fechar-comunicacao" aria-label="Fechar">${icon("x", { size: 16 })}</button>
      </header>
      <div class="padm-drawer-corpo">
        <section class="padm-wa-controle">
          ${painel?.status ? htmlStatusWhatsappEmpresa(painel) : `<div class="padm-wa-situacao">${chipStatusConfig(cfg.status)}</div>`}
          ${htmlAlavancasEmpresa(painel)}
        </section>
        ${htmlDestinatarios(painel)}
        <div class="padm-wa-grupos">
          ${htmlAlertasRecentes(painel)}
          ${htmlSimulacaoEDiagnostico(painel)}
          ${grupo({
            titulo: "Prontidão", icone: "list-checks",
            resumo: checklist ? `${prontos} de ${ITENS_CHECKLIST_ATIVACAO.length}` : "",
            corpo: htmlChecklistAtivacao(checklist) || `<p class="padm-vazio">Sem checklist.</p>`,
          })}
          ${grupo({
            titulo: "Unidades pendentes", icone: "store",
            resumo: pendentes ? chip({ classe: "atencao", rotulo: `${pendentes}` }) : "nenhuma",
            corpo: pendentes
              ? `<ul class="padm-vinc-unidades">${d.unidades.map((u) => `<li>${escapeHtml(u.unidadeNome ?? u.unidadeId)} — ${escapeHtml(u.criticidade)} (${u.diasPendentes} dia(s))</li>`).join("")}</ul>`
              : `<p class="padm-vazio">Nenhuma pendência atual.</p>`,
          })}
          ${grupo({
            titulo: "Configuração operacional", icone: "settings",
            resumo: cfg.pausadoAte ? chip({ classe: "muted", rotulo: "Pausada" }) : escapeHtml(cfg.timezone ?? ""),
            corpo: `
              <form id="padm-com-form" class="padm-form">
                <label>Fuso horário (IANA)
                  <input type="text" name="timezone" value="${escapeHtml(cfg.timezone ?? "")}" placeholder="America/Sao_Paulo" />
                </label>
                <label class="padm-check">
                  <input type="checkbox" name="tipoDashboardIfoodD1" ${cfg.tiposPermitidos?.includes("dashboard_ifood_d1") ? "checked" : ""} />
                  Avisar lançamento iFood D-1 pendente
                </label>
                <label class="padm-check">
                  <input type="checkbox" name="pausar" ${cfg.pausadoAte ? "checked" : ""} />
                  Pausar comunicação desta empresa
                </label>
                <div class="padm-form-rodape"><button type="submit" class="btn btn-ghost btn-sm">Salvar configuração</button></div>
                <p class="padm-form-nota">Salvar a configuração nunca habilita a empresa nem liga o envio automático — são ações separadas, acima.</p>
              </form>
              ${htmlLimitesEmpresa(painel)}`,
          })}
        </div>
      </div>
    </div>`;
}

export async function abrirDrawerComunicacao(organizacaoId, { foco = null } = {}) {
  const cx = caixaModal();
  if (!cx) return;
  const api = ultimoDados.comunicacaoApi ?? painelAdmApi;
  cx.hidden = false;
  cx.classList.add("padm-modal-wrap--drawer");
  cx.innerHTML = `<div class="padm-drawer">${carregando("lista")}</div>`;
  try {
    const [detalhe, painel] = await Promise.all([
      api.comunicacaoDetalheOrganizacao(organizacaoId),
      Promise.resolve().then(() => api.comunicacaoPainelEmpresa?.(organizacaoId)).catch(() => null),
    ]);
    cx.innerHTML = htmlDrawerComunicacao(detalhe, painel);
    ligarDrawerComunicacao(organizacaoId, api);
    if (foco === "responsavel") {
      const novo = el('[data-padm-dest-form="novo"]');
      novo?.closest?.("details")?.setAttribute("open", "");
      novo?.scrollIntoView?.({ block: "center" });
    }
  } catch (e) {
    cx.innerHTML = `<div class="padm-drawer">${erro(e)}</div>`;
  }
  onEscComunicacao = (e) => { if (e.key === "Escape") fecharDrawerComunicacao(); };
  try { document.addEventListener("keydown", onEscComunicacao); } catch { /* fake DOM */ }
}

export function fecharDrawerComunicacao() {
  const cx = caixaModal();
  if (!cx) return;
  cx.hidden = true;
  cx.classList.remove("padm-modal-wrap--drawer");
  cx.innerHTML = "";
  if (onEscComunicacao) { try { document.removeEventListener("keydown", onEscComunicacao); } catch { /* fake DOM */ } onEscComunicacao = null; }
}

/** Telefone digitado no formulário -> E.164 ("+DDI"+dígitos), ou undefined se vazio. */
function telefoneDoForm(f) {
  const ddi = String(f.get("ddi") ?? "").replace(/\D/g, "") || "55";
  const digitos = String(f.get("telefone") ?? "").replace(/\D/g, "");
  return digitos ? `+${ddi}${digitos}` : undefined;
}

function ligarDrawerComunicacao(organizacaoId, api) {
  const reabrir = async () => { await abrirDrawerComunicacao(organizacaoId); await aposAcaoNaEmpresa(api); };
  const falha = (err, padrao) => alert(err?.message || padrao);
  el('[data-padm-acao="fechar-comunicacao"]')?.addEventListener("click", fecharDrawerComunicacao);
  el('[data-padm-acao="preview-comunicacao"]')?.addEventListener("click", async (e) => {
    const alvo = el("#padm-com-preview");
    if (!alvo) return;
    e.target.disabled = true;
    alvo.innerHTML = `<p class="padm-vazio" aria-busy="true">Carregando…</p>`;
    try {
      const r = await api.comunicacaoPreverMensagem(organizacaoId);
      alvo.innerHTML = r.disponivel
        ? `<p class="padm-preview-texto">${escapeHtml(r.texto)}</p>`
        : `<p class="padm-vazio">${escapeHtml(r.motivo ?? "Nenhuma pendência real disponível para pré-visualizar.")}</p>`;
    } catch (err) {
      alvo.innerHTML = erro(err);
    } finally {
      e.target.disabled = false;
    }
  });

  // ---- pares "pedir -> confirmar" (habilitar empresa / ligar envio automático) ----
  // O interruptor fica visível: clicar nele abre/fecha a confirmação logo abaixo da linha.
  const parConfirmacao = (pedir, cancelar) => {
    el(`[data-padm-acao="${pedir}"]`)?.addEventListener("click", (e) => {
      const painel = e.currentTarget.closest(".padm-habilitacao-acao")?.querySelector(".padm-habilitacao-confirmar");
      if (painel) painel.hidden = !painel.hidden;
    });
    el(`[data-padm-acao="${cancelar}"]`)?.addEventListener("click", (e) => {
      e.currentTarget.closest(".padm-habilitacao-acao")?.querySelector(".padm-habilitacao-confirmar")?.setAttribute("hidden", "");
    });
  };
  parConfirmacao("pedir-habilitar-comunicacao", "cancelar-habilitar-comunicacao");
  parConfirmacao("pedir-ligar-envio-automatico", "cancelar-ligar-envio-automatico");
  const acaoBotao = (seletor, fn, msgErro) => el(`[data-padm-acao="${seletor}"]`)?.addEventListener("click", async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { await fn(); await reabrir(); } catch (err) { b.disabled = false; falha(err, msgErro); }
  });
  acaoBotao("confirmar-habilitar-comunicacao", () => api.comunicacaoDefinirHabilitacao(organizacaoId, true), "Não foi possível ativar os avisos desta empresa.");
  acaoBotao("desabilitar-comunicacao-org", () => api.comunicacaoDefinirHabilitacao(organizacaoId, false), "Não foi possível desativar os avisos desta empresa.");
  acaoBotao("confirmar-ligar-envio-automatico", () => api.comunicacaoEnvioAutomatico(organizacaoId, true), "Não foi possível ligar o envio automático.");
  acaoBotao("desligar-envio-automatico", () => api.comunicacaoEnvioAutomatico(organizacaoId, false), "Não foi possível desligar o envio automático.");

  // ---- destinatários (VÁRIOS por empresa) ----
  els("[data-padm-dest-acao]").forEach((b) => b.addEventListener("click", async () => {
    const id = b.dataset.padmDestId;
    const acao = b.dataset.padmDestAcao;
    if (acao === "editar") {
      const form = el(`[data-padm-dest-form="editar"][data-padm-dest-id="${id}"]`);
      if (form) form.hidden = !form.hidden;
      return;
    }
    if (acao === "ativo") {
      const ativar = b.dataset.padmAtivo === "1";
      if (!confirm(ativar ? "Reativar o recebimento de avisos deste destinatário?" : "Desativar o recebimento de avisos deste destinatário? Nenhuma mensagem será enviada a ele.")) return;
    } else if (acao === "autorizar") {
      if (!confirm("Confirme SOMENTE se este destinatário autorizou receber avisos operacionais do Crescer com Delivery por WhatsApp e se o número foi validado.")) return;
    } else if (acao === "optout") {
      if (!confirm("Registrar que este destinatário pediu para NÃO receber mensagens? Nenhum envio será feito a este número, em nenhuma empresa.")) return;
    }
    b.disabled = true;
    try {
      if (acao === "ativo") await api.comunicacaoDestinatarioAtivo(organizacaoId, id, b.dataset.padmAtivo === "1");
      else if (acao === "autorizar") await api.comunicacaoDestinatarioAutorizar(organizacaoId, id);
      else if (acao === "optout") await api.comunicacaoDestinatarioOptOut(organizacaoId, id);
      await reabrir();
    } catch (err) { b.disabled = false; falha(err, "Não foi possível concluir a ação."); }
  }));
  els("[data-padm-dest-form]").forEach((form) => form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const categorias = f.getAll("categorias").map(String);
    try {
      if (form.dataset.padmDestForm === "novo") {
        await api.comunicacaoCriarDestinatario(organizacaoId, {
          nome: String(f.get("nome") ?? "").trim(), telefone: telefoneDoForm(f), tipo: String(f.get("tipo") ?? "secundario"),
          categorias, observacoes: String(f.get("observacoes") ?? "").trim() || null,
        });
      } else {
        const id = form.dataset.padmDestId;
        const dados = { nome: String(f.get("nome") ?? "").trim(), tipo: String(f.get("tipo") ?? "secundario") };
        const tel = String(f.get("telefone") ?? "").trim();
        if (tel) dados.telefone = tel;
        await api.comunicacaoAtualizarDestinatario(organizacaoId, id, dados);
        await api.comunicacaoDestinatarioCategorias(organizacaoId, id, categorias);
      }
      await reabrir();
    } catch (err) { falha(err, "Não foi possível salvar o destinatário."); }
  }));

  // ---- limites por empresa ----
  el("#padm-com-limites-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const num = (k) => { const v = String(f.get(k) ?? "").trim(); return v === "" ? null : Number(v); };
    try {
      await api.comunicacaoLimites(organizacaoId, { limiteDiarioOrg: num("limiteDiarioOrg"), cooldownMinutos: num("cooldownMinutos") });
      await reabrir();
    } catch (err) { falha(err, "Não foi possível salvar os limites."); }
  });

  // ---- simulação (dry-run): somente leitura ----
  el('[data-padm-acao="dry-run"]')?.addEventListener("click", async (e) => {
    const alvo = el("#padm-com-dryrun");
    if (!alvo) return;
    e.currentTarget.disabled = true;
    alvo.innerHTML = `<p class="padm-vazio" aria-busy="true">Simulando…</p>`;
    try { alvo.innerHTML = htmlResultadoDryRun(await api.comunicacaoDryRun(organizacaoId)); }
    catch (err) { alvo.innerHTML = erro(err); }
    finally { e.currentTarget.disabled = false; }
  });

  el("#padm-com-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const timezone = String(f.get("timezone") ?? "").trim();
    const dados = {
      timezone: timezone || undefined,
      tiposPermitidos: f.get("tipoDashboardIfoodD1") ? ["dashboard_ifood_d1"] : [],
      pausadoAte: f.get("pausar") ? new Date(Date.now() + 3650 * 24 * 60 * 60 * 1000).toISOString() : null,
    };
    try {
      await api.comunicacaoAtualizarConfiguracao(organizacaoId, dados);
      fecharDrawerComunicacao();
      await aposAcaoNaEmpresa(api);
    } catch (err) {
      falha(err, "Não foi possível salvar a configuração.");
    }
  });
}

// ===========================================================================
// 6. CALENDÁRIO DA UNIDADE
// ===========================================================================

const LEGENDA_CAL = [
  ["concluido", "Concluído"],
  ["regularizado", "Regularizado após liberação"],
  ["em-preenchimento", "Em preenchimento"],
  ["liberado", "Liberado administrativamente"],
  ["nao-realizado", "Não realizado"],
  ["bloqueado", "Bloqueado pela sequência"],
  ["hoje", "Hoje"],
  ["futuro", "Ainda não venceu"],
  ["na", "Não aplicável"],
];

/**
 * Lista dos dias que exigem atenção — a tabela do item 1 do pedido. Só entra
 * dia que o painel considera cobrável e que ainda não fechou (`NAO_LANCADO`)
 * ou que fechou por liberação (para mostrar a regularização).
 *
 * A ação "Desbloquear" aparece SÓ onde o backend disse `podeDesbloquear` —
 * nenhuma regra de disponibilidade é recalculada aqui (item 4 do pedido).
 * @param {Array<object>} dias
 */
export function htmlDiasPendentes(dias = []) {
  const relevantes = dias.filter((d) => d.painel === "NAO_LANCADO" || d.situacaoDesbloqueio);
  if (!relevantes.length) {
    return `<p class="padm-vazio">Nenhum dia pendente ou liberado neste mês.</p>`;
  }

  const linhas = relevantes.map((dia) => {
    const est = estadoDiaCalendario(dia);
    const lib = dia.liberacaoAtiva;
    const acao = dia.podeDesbloquear
      ? `<button type="button" class="btn btn-sm" data-padm-desbloquear="${escapeHtml(dia.data)}">Desbloquear financeiro</button>`
      : lib && dia.situacaoDesbloqueio === "aguardando_lancamento"
        ? `<button type="button" class="btn btn-ghost btn-sm" data-padm-revogar="${escapeHtml(lib.id)}" data-padm-data="${escapeHtml(dia.data)}">Revogar liberação</button>`
        : `<span class="padm-dia-acao-vazia">—</span>`;

    // Procedência: quem liberou e quando. Some depois da revogação, mas
    // continua no histórico do backend.
    const porQuem = lib
      ? `<small class="padm-dia-origem">Liberado por ${escapeHtml(lib.criadoPorNome ?? "—")} em ${escapeHtml(fmtDataHoraCurta(lib.criadoEm))}${lib.motivoRotulo ? ` · ${escapeHtml(lib.motivoRotulo)}` : ""}</small>`
      : "";

    return `
      <li class="padm-dia-item padm-dia-item--${est.classe}">
        <span class="padm-dia-data"><b>${escapeHtml(fmtDiaCurto(dia.data))}</b></span>
        <span class="padm-dia-estado">
          <span class="padm-dia-rotulo">${escapeHtml(rotuloFinanceiroDia(dia))}</span>
          ${porQuem}
        </span>
        <span class="padm-dia-acao">${acao}</span>
      </li>`;
  }).join("");

  return `<ul class="padm-dias-lista">${linhas}</ul>`;
}

/** "02 SET" — rótulo curto do dia na lista. */
function fmtDiaCurto(iso) {
  const MESES = ["JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ"];
  const [, m, d] = String(iso ?? "").split("-");
  return m && d ? `${d} ${MESES[Number(m) - 1] ?? ""}`.trim() : String(iso ?? "—");
}

/** "04/09/2026 10:32" a partir de um timestamptz; "—" quando ausente. */
function fmtDataHoraCurta(ts) {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function htmlCalendario(d, unidadeNome) {
  const dias = d?.dias ?? [];
  const nome = unidadeNome || d?.unidade?.unidadeNome || "Unidade";
  const podeAvancar = mesPodeAvancar(d?.mes, d?.dataReferencia);

  const primeiro = dias[0]?.data ? new Date(dias[0].data + "T12:00:00") : null;
  const offset = primeiro ? (primeiro.getDay() + 6) % 7 : 0; // semana começa segunda

  const celulas = [
    ...Array.from({ length: offset }, () => `<span class="padm-cal-dia padm-cal-dia--fora" aria-hidden="true"></span>`),
    ...dias.map((dia) => {
      const est = estadoDiaCalendario(dia);
      const n = Number(dia.data.slice(8, 10));
      return `<span class="padm-cal-dia padm-cal-dia--${est.classe}" title="${escapeHtml(fmtData(dia.data))} — ${escapeHtml(est.rotulo)}" aria-label="${escapeHtml(fmtData(dia.data))} — ${escapeHtml(est.rotulo)}"><i>${n}</i></span>`;
    }),
  ].join("");

  const contagem = dias.reduce((acc, dia) => {
    const c = estadoDiaCalendario(dia).classe;
    acc[c] = (acc[c] ?? 0) + 1;
    return acc;
  }, {});

  // Destaque de risco (item 12): liberado e ainda vazio continua cobrando.
  const aguardando = d?.liberacoes?.total ?? 0;

  return `
    ${cabecalhoDetalhe({
      voltar: "Voltar",
      titulo: nome,
      sub: d?.unidade?.empresaNome ? `${d.unidade.empresaNome} · ${fmtMesLongo(d?.mes)}` : fmtMesLongo(d?.mes),
    })}
    ${d?.sequenciaBloqueada ? `<div class="padm-aviso padm-aviso--critico">${icon("ban", { size: 15 })}<span><b>Sequência bloqueada.</b> Há dia(s) sem lançamento travando os seguintes — resolva o mais antigo primeiro.</span></div>` : ""}
    ${aguardando > 0 ? `<div class="padm-aviso padm-aviso--atencao">${icon("clock", { size: 15 })}<span><b>${aguardando} dia${aguardando > 1 ? "s" : ""} liberado${aguardando > 1 ? "s" : ""} administrativamente</b> aguardando a unidade lançar o financeiro.</span></div>` : ""}
    <div class="padm-cal-wrap">
      <div class="padm-cal">
        <header class="padm-cal-nav">
          <button class="btn btn-ghost btn-sm" data-padm-acao="mes-anterior" aria-label="Mês anterior">‹</button>
          <b class="padm-cal-mes">${escapeHtml(fmtMesLongo(d?.mes))}</b>
          <button class="btn btn-ghost btn-sm" data-padm-acao="mes-proximo" aria-label="Próximo mês" ${podeAvancar ? "" : "disabled"}>›</button>
        </header>
        <div class="padm-cal-semana">${["seg", "ter", "qua", "qui", "sex", "sáb", "dom"].map((x) => `<span>${x}</span>`).join("")}</div>
        <div class="padm-cal-grade">${celulas}</div>
      </div>
      <aside class="padm-cal-lado">
        <h3>Como ler</h3>
        <ul class="padm-cal-legenda">
          ${LEGENDA_CAL.map(([c, r]) => `
            <li><i class="padm-cal-dia--${c}"></i><span>${escapeHtml(r)}</span><b>${contagem[c] ? contagem[c] : ""}</b></li>`).join("")}
        </ul>
      </aside>
    </div>
    <section class="padm-dias">
      <h3>Dias pendentes</h3>
      <p class="padm-dias-ajuda">
        Liberar um dia apenas <b>permite</b> que a unidade lance o financeiro dele —
        não preenche nada nem conclui o dia. A unidade ainda precisa entrar no
        Dashboard iFood e preencher.
      </p>
      ${htmlDiasPendentes(dias)}
    </section>`;
}

/** "próximo mês" só até o mês corrente (dataReferencia). Sem futuro infinito. */
export function mesPodeAvancar(mesIso, hojeIso) {
  if (!mesIso || !hojeIso) return false;
  return mesIso < hojeIso.slice(0, 7);
}

/** Soma `delta` meses a "AAAA-MM". */
export function deslocarMes(mesIso, delta) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(mesIso ?? ""));
  if (!m) return mesIso;
  let ano = Number(m[1]);
  let mes = Number(m[2]) + delta;
  while (mes < 1) { mes += 12; ano -= 1; }
  while (mes > 12) { mes -= 12; ano += 1; }
  return `${ano}-${String(mes).padStart(2, "0")}`;
}

// ===========================================================================
// 7. RELATÓRIOS — resumo executivo, rankings e evolução
// ===========================================================================

/**
 * ÁREA RELATÓRIOS — uma tela, abas internas. Substituiu o "Histórico"
 * informativo: agora há dado real de período para relatar.
 *
 * @param {object} d saída de /relatorios/resumo
 * @param {object} ev saída de /relatorios/evolucao
 * @param {{aba: string, escopo: string}} estado
 * @param {object|null} luc saída de /relatorios/lucratividade (abas semanais)
 */
export function htmlRelatorios(d, ev, estado = viewRelatorios, luc = null) {
  const abas = [
    ["resumo", "Resumo executivo", "clipboard-list"],
    ["faturamento", "Faturamento", "banknote"],
    ["conformidade", "Conformidade", "target"],
    ["evolucao", "Evolução", "trending-up"],
    ["lucratividade", "Lucratividade", "wallet"],
    ["rentabilidade", "Rentabilidade", "trending-up"],
  ];
  const nav = `<div class="padm-abas" role="tablist">${abas.map(([id, rot, ic]) => `
    <button class="padm-aba ${id === estado.aba ? "ativo" : ""}" data-padm-aba="${id}" role="tab" aria-selected="${id === estado.aba}">
      ${icon(ic, { size: 14 })}${escapeHtml(rot)}
    </button>`).join("")}</div>`;

  const semanal = abaSemanal(estado.aba);
  const corpo =
    estado.aba === "faturamento" ? abaFaturamento(d, estado)
    : estado.aba === "conformidade" ? abaConformidade(d, estado)
    : estado.aba === "evolucao" ? abaEvolucao(d, ev)
    : estado.aba === "lucratividade" ? abaLucratividade(luc, estado)
    : estado.aba === "rentabilidade" ? abaRentabilidade(luc, estado)
    : abaResumo(d);

  return `
    ${semanal ? navegadorSemana(luc, estado) : faixaPeriodo(d)}
    <div class="padm-barra-id">
      ${nav}
      <span class="padm-exportar">
        <button class="btn btn-ghost btn-sm" data-padm-acao="csv">${icon("package", { size: 13 })}CSV</button>
        ${semanal ? "" : `<button class="btn btn-primary btn-sm" data-padm-acao="pdf">${icon("receipt", { size: 13 })}Gerar relatório PDF</button>`}
      </span>
    </div>
    ${corpo}`;
}

/** Cartão de comparação com o mês anterior (período equivalente). */
function cardComparacao(c, chave, { rotulo, atual, formata, maiorEhMelhor = true, modo = "pct" }) {
  const bloco = c?.[chave];
  if (!bloco) return card({ label: rotulo, valor: formata(atual), icone: "trending-up" });
  const varia = modo === "pp" ? bloco.variacaoPP : bloco.variacao;
  const t = tomVariacao(varia, { maiorEhMelhor });
  // `absoluto`: a variação de PENDÊNCIAS é uma contagem (−5 pendências), não
  // uma fração — formatá-la como percentual viraria "−500%".
  const txt = modo === "pp" ? fmtVariacaoPP(varia)
    : modo === "absoluto" ? (varia == null ? "" : `${varia > 0 ? "+" : ""}${fmtNum(varia)}`)
    : fmtVariacao(varia);
  return card({
    label: rotulo,
    valor: formata(atual),
    icone: "trending-up",
    tom: t.classe === "neutro" ? "" : t.classe,
    nota: txt ? `${t.seta} ${txt} vs ${fmtMesLongo(c.periodo)} (1–${String(c.diasEquivalentes).padStart(2, "0")})` : "sem base comparável",
  });
}

function abaResumo(d) {
  const o = d?.operacao ?? {};
  const cf = d?.conformidade ?? {};
  const f = d?.faturamento ?? {};
  const c = d?.comparacao;

  const operacao = cards([
    card({ label: "Empresas monitoradas", valor: fmtNum(o.empresasMonitoradas), icone: "building" }),
    card({ label: "Unidades monitoradas", valor: fmtNum(o.unidadesMonitoradas), icone: "store" }),
    card({ label: "Empresas com pendência", valor: fmtNum(o.empresasComPendencia), icone: "alert-triangle", tom: o.empresasComPendencia > 0 ? "critico" : "ok" }),
    card({ label: "Unidades com pendência", valor: fmtNum(o.unidadesComPendencia), icone: "alert-triangle", tom: o.unidadesComPendencia > 0 ? "critico" : "ok" }),
    card({ label: "Críticas", valor: fmtNum(o.criticas), icone: "ban", tom: o.criticas > 0 ? "critico" : "" }),
    card({ label: "Atenção", valor: fmtNum(o.atencao), icone: "clock", tom: o.atencao > 0 ? "atencao" : "" }),
    card({ label: "Em dia", valor: fmtNum(o.emDia), icone: "check-circle", tom: "ok" }),
  ].join(""));

  const saude = cards([
    cardComparacao(c, "conformidadeMes", {
      rotulo: "Conformidade do mês", atual: cf.mes, formata: fmtPct, modo: "pp",
    }),
    card({ label: "Conformidade D-1", valor: fmtPct(cf.d1), icone: "target", progresso: cf.d1 ?? null, nota: `${fmtNum(cf.mesCompleto)} de ${fmtNum(cf.mesEsperado)} dias no mês` }),
    cardComparacao(c, "pendencias", {
      rotulo: "Pendências", atual: (o.criticas ?? 0) + (o.atencao ?? 0), formata: fmtNum,
      maiorEhMelhor: false, modo: "absoluto",
    }),
  ].join(""));

  const financeiro = `
    <div class="padm-fin-destaque">
      <div class="padm-fin-total">
        <span class="padm-fin-rot">Faturamento do período</span>
        <b class="padm-fin-valor">${escapeHtml(fmtDinheiro(f.total))}</b>
        <span class="padm-fin-linhas">
          <span>Confirmado <b>${escapeHtml(fmtDinheiro(f.confirmado))}</b></span>
          <span>Provisório <b>${escapeHtml(fmtDinheiro(f.provisorio))}</b></span>
          ${textoCobertura(f.cobertura) ? `<span>Cobertura <b>${escapeHtml(textoCobertura(f.cobertura))}</b></span>` : ""}
        </span>
        ${seloProvisorio(f)}
      </div>
      ${c?.faturamento ? `<div class="padm-fin-comp padm-fin-comp--${tomVariacao(c.faturamento.variacao).classe}">
        <span class="padm-fin-comp-v">${tomVariacao(c.faturamento.variacao).seta} ${escapeHtml(fmtVariacao(c.faturamento.variacao) || "—")}</span>
        <small>vs ${escapeHtml(fmtMesLongo(c.periodo))} · mesmos ${c.diasEquivalentes} dias${c.faturamento.incluiProvisorio ? " · inclui dados não finalizados" : ""}</small>
      </div>` : ""}
      <div class="padm-fin-lideres">
        ${f.liderEmpresa ? `<span class="padm-fin-lider"><small>Empresa líder</small><b>${escapeHtml(f.liderEmpresa.nome ?? "—")}</b><i>${escapeHtml(fmtDinheiro(f.liderEmpresa.total))}</i></span>` : ""}
        ${f.liderUnidade ? `<span class="padm-fin-lider"><small>Unidade líder</small><b>${escapeHtml(f.liderUnidade.nome ?? "—")}</b><i>${escapeHtml(fmtDinheiro(f.liderUnidade.total))}</i></span>` : ""}
      </div>
    </div>`;

  const prio = d?.prioridades ?? {};
  const listaPrio = (prio.empresas ?? []).length
    ? `<ul class="padm-lista">${prio.empresas.map((e, i) => `
        <li class="padm-item" data-padm-nav="empresa" data-id="${escapeHtml(e.organizacaoId ?? "")}" data-nome="${escapeHtml(e.empresaNome ?? "")}" tabindex="0" role="button">
          <span class="padm-item-ordem">${i + 1}</span>
          <span class="padm-item-txt">
            <b>${escapeHtml(e.empresaNome ?? "—")}</b>
            <small>${e.unidadesPendentes} unidade(s) pendente(s)${e.piorUnidade ? ` · prioridade: ${escapeHtml(e.piorUnidade.unidadeNome ?? "—")}` : ""}</small>
          </span>
          <span class="padm-item-tags">
            ${e.criticas > 0 ? `<span class="padm-chip padm-chip--critico">${e.criticas} crítica(s)</span>` : ""}
            ${e.atencao > 0 ? `<span class="padm-chip padm-chip--atencao">${e.atencao} atenção</span>` : ""}
          </span>
          <span class="padm-item-ir" aria-hidden="true">›</span>
        </li>`).join("")}</ul>`
    : vazio("Nenhuma empresa com pendência", "A rede está em dia neste período.");

  const r = d?.rankings ?? {};
  const top = (titulo, itens, tipo, icone) => secao({
    titulo, icone,
    corpo: (itens ?? []).length
      ? `<ul class="padm-ranks">${itens.map((i) => linhaRanking(i, { tipo })).join("")}</ul>`
      : vazio("Sem dado no período", "", { tom: "muted", icone: "inbox" }),
  });

  return `
    ${secao({ titulo: "Operação", icone: "building", corpo: operacao })}
    ${secao({ titulo: "Financeiro", icone: "banknote", corpo: financeiro })}
    ${secao({ titulo: "Conformidade", icone: "target", corpo: saude })}
    ${secao({ titulo: "Prioridades", icone: "alert-triangle", sub: "Empresas que mais precisam de ação", corpo: listaPrio })}
    ${top("Top 5 — faturamento", r.faturamentoEmpresas, "faturamento", "banknote")}
    ${top("Top 5 — conformidade", r.conformidadeEmpresas, "conformidade", "target")}
    ${top("Maior atenção necessária", r.atencaoEmpresas, "conformidade", "clock")}`;
}

/** Alternador empresas | unidades, comum às abas de ranking. */
function segEscopo(estado) {
  return `<div class="padm-segm padm-segm--alt">${[["empresas", "Empresas"], ["unidades", "Unidades"]]
    .map(([v, r]) => `<button class="padm-segm-btn ${v === estado.escopo ? "ativo" : ""}" data-padm-escopo="${v}">${r}</button>`)
    .join("")}</div>`;
}

function abaFaturamento(d, estado) {
  const r = d?.rankings ?? {};
  const itens = estado.escopo === "unidades" ? r.faturamentoUnidades : r.faturamentoEmpresas;
  const f = d?.faturamento ?? {};
  return `
    ${segEscopo(estado)}
    ${secao({
      titulo: `Ranking de faturamento — ${estado.escopo === "unidades" ? "unidades" : "empresas"}`,
      icone: "banknote",
      sub: "Posição = faturamento absoluto do período. A cobertura mostra se o dado está completo.",
      acoes: `<span class="padm-selo padm-selo--ok">${escapeHtml(fmtDinheiro(f.total))} na rede</span>`,
      corpo: (itens ?? []).length
        ? `<ul class="padm-ranks">${itens.map((i) => linhaRanking(i, { tipo: "faturamento" })).join("")}</ul>`
        : vazio("Sem faturamento no período", "Nenhuma unidade monitorada lançou o financeiro.", { tom: "muted", icone: "inbox" }),
    })}`;
}

function abaConformidade(d, estado) {
  const r = d?.rankings ?? {};
  return `
    ${secao({
      titulo: "Melhores em conformidade",
      icone: "check-circle",
      sub: "Percentual real de dias lançados no período",
      corpo: (r.conformidadeEmpresas ?? []).length
        ? `<ul class="padm-ranks">${r.conformidadeEmpresas.map((i) => linhaRanking(i, { tipo: "conformidade" })).join("")}</ul>`
        : vazio("Sem base de conformidade", "", { tom: "muted", icone: "inbox" }),
    })}
    ${secao({
      titulo: "Maior atenção necessária",
      icone: "clock",
      sub: "As mesmas empresas, pela outra ponta — onde apoiar primeiro",
      corpo: (r.atencaoEmpresas ?? []).length
        ? `<ul class="padm-ranks">${r.atencaoEmpresas.map((i) => linhaRanking(i, { tipo: "conformidade" })).join("")}</ul>`
        : vazio("Sem base de conformidade", "", { tom: "muted", icone: "inbox" }),
    })}`;
}

function abaEvolucao(d, ev) {
  const serie = ev?.serie ?? [];
  const comDado = serie.filter((p) => p.valor != null);
  const total = comDado.reduce((s, p) => s + Number(p.valor), 0);
  const media = comDado.length ? total / comDado.length : null;
  const melhor = comDado.length ? comDado.reduce((m, p) => (Number(p.valor) > Number(m.valor) ? p : m)) : null;

  return `
    ${cards([
      card({ label: "Faturamento acumulado", valor: fmtDinheiro(d?.faturamento?.total), icone: "banknote" }),
      card({ label: "Média por dia lançado", valor: fmtDinheiro(media), icone: "trending-up", nota: `${comDado.length} dia(s) com lançamento` }),
      card({ label: "Melhor dia", valor: melhor ? fmtDinheiro(melhor.valor) : "—", icone: "target", nota: melhor ? fmtData(melhor.data) : "sem base" }),
    ].join(""))}
    ${secao({
      titulo: "Evolução do faturamento",
      icone: "bar-chart",
      sub: "Valor de cada dia (delta do acumulado). Dia sem lançamento fica vazio — nunca estimado.",
      corpo: barrasEvolucao(serie),
    })}`;
}

// ===========================================================================
// 7b. RELATÓRIOS — abas SEMANAIS (Lucratividade / Rentabilidade)
// ===========================================================================
//
// Duas perguntas gerenciais diferentes, duas abas:
//   Lucratividade — faturamento + eficiência das deduções (por modelo).
//   Rentabilidade — quanto sobra depois das deduções do iFood.
// As duas leem o MESMO pacote /relatorios/lucratividade e o MESMO bloco semanal.
// A semana é um BLOCO FIXO DO MÊS (1: 01–07 · 2: 08–14 · 3: 15–21 · 4: 22–fim):
// nunca cruza meses, nunca há Semana 5. Filtro/busca/ordenação repintam do
// cache — sem refetch.

/** Hoje no fuso local (aproximação — o backend é a autoridade da semana). */
function hojeIsoLocal() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
const _pad2 = (x) => String(x).padStart(2, "0");
const _ultimoDiaMes = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).getUTCDate();
const _DIA_INICIO_BLOCO = { 1: 1, 2: 8, 3: 15, 4: 22 };

/**
 * Bloco semanal fixo do mês que contém `iso` (1: 01–07 · 2: 08–14 · 3: 15–21 ·
 * 4: 22–último dia). Dias 22+ pertencem sempre à Semana 4 — nunca há Semana 5.
 */
export function semanaDe(iso) {
  const [ano, mes, dia] = String(iso).split("-").map(Number);
  const indice = dia <= 7 ? 1 : dia <= 14 ? 2 : dia <= 21 ? 3 : 4;
  const d0 = _DIA_INICIO_BLOCO[indice];
  const df = indice < 4 ? d0 + 6 : _ultimoDiaMes(ano, mes);
  return { ano, mes, indice, inicio: `${ano}-${_pad2(mes)}-${_pad2(d0)}`, fim: `${ano}-${_pad2(mes)}-${_pad2(df)}` };
}

/**
 * Desloca `n` blocos (±). Semana 4 -> Semana 1 do mês seguinte; Semana 1 ->
 * Semana 4 do mês anterior (inclusive virada de ano). Devolve o `inicio` do bloco alvo.
 */
export function deslocarSemana(inicioIso, n) {
  const b = semanaDe(inicioIso);
  const ord = ((b.ano * 12) + (b.mes - 1)) * 4 + (b.indice - 1) + Math.trunc(n);
  const indice = ((ord % 4) + 4) % 4 + 1;
  const meses = Math.floor(ord / 4);
  const ano = Math.floor(meses / 12);
  const mes = (((meses % 12) + 12) % 12) + 1;
  return semanaDe(`${ano}-${_pad2(mes)}-${_pad2(_DIA_INICIO_BLOCO[indice])}`).inicio;
}

/** "Semana 2 · 08/09 – 14/09/2026". */
function fmtIntervaloSemana(sem) {
  if (!sem?.inicio || !sem?.fim) return "—";
  const rot = sem.indice ? `Semana ${sem.indice} · ` : "";
  return `${rot}${fmtDataCurta(sem.inicio)} – ${fmtData(sem.fim)}`;
}

/** Percentual JÁ em escala 0–100 (convenção da rentabilidade/metas). */
function pctReal(v, casas = 1) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "—";
  return `${Number(v).toFixed(casas).replace(".", ",")}%`;
}
/** Pontos percentuais já em escala 0–100 (folga, delta de rentabilidade). */
function ppReal(v, { sinal = false } = {}) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "";
  const n = Number(v);
  return `${sinal && n >= 0 ? "+" : ""}${n.toFixed(1).replace(".", ",")} p.p.`;
}

/** Navegador de bloco semanal — substitui a faixa de período mensal nas abas semanais. */
function navegadorSemana(luc, estado) {
  // Antes do 1º fetch usamos o bloco calculado no cliente só para o rótulo.
  const local = semanaDe(estado?.semana ?? hojeIsoLocal());
  const sem = luc?.semana ?? local;
  const corrente = luc ? luc.semana?.ehSemanaCorrente : true;
  const podeAvancar = luc ? !!luc.podeAvancar : false;
  return `
    <div class="padm-faixa padm-faixa--semana" role="group" aria-label="Semana analisada">
      <button class="padm-per-seta" data-padm-semana="anterior" aria-label="Semana anterior">${icon("chevron-left", { size: 15 })}</button>
      <span class="padm-faixa-item padm-semana-rot">
        <b>${escapeHtml(fmtIntervaloSemana(sem))}</b>
        <small>${corrente ? "semana em curso · dados até D-1" : "semana fechada"}</small>
      </span>
      <button class="padm-per-seta" data-padm-semana="proxima" aria-label="Próxima semana" ${podeAvancar ? "" : "disabled"}>${icon("chevron-right", { size: 15 })}</button>
      <button class="padm-per-atual" data-padm-semana="atual" ${corrente ? "hidden" : ""}>Semana atual</button>
    </div>`;
}

const ROTULO_STATUS_DED = {
  dentro_da_meta: "Dentro do ideal",
  dentro_do_limite: "Dentro do limite",
  atencao: "Acima do limite",
  sem_dados: "Sem meta/modelo",
};
const TOM_STATUS_DED = { dentro_da_meta: "ok", dentro_do_limite: "ok", atencao: "critico", sem_dados: "muted" };
function chipStatusDed(status) {
  const chave = status?.chave ?? "sem_dados";
  return `<span class="padm-chip padm-chip--${TOM_STATUS_DED[chave] ?? "muted"}">${escapeHtml(ROTULO_STATUS_DED[chave] ?? "—")}</span>`;
}

/** Célula de variação (fração) com seta + tom. */
function celulaVar(frac, { maiorEhMelhor = true } = {}) {
  const t = tomVariacao(frac, { maiorEhMelhor });
  const txt = fmtVariacao(frac);
  return `<span class="padm-var padm-var--${t.classe}">${t.seta} ${escapeHtml(txt || "—")}</span>`;
}

/**
 * Tabela do relatório semanal. `cols`: [{ key, rot, cel(row), alinhar?, sortVal? }].
 * `alvo` = "fat" | "ded" | "rent" liga o cabeçalho ao estado de ordenação
 * (`viewRelatorios.ord*`); `alvo = "fix"` = recorte com ordem fixa (cabeçalho
 * não clicável).
 */
function tabelaOrd({ alvo, cols, linhas, ord, nav, vazioMsg }) {
  if (!linhas.length) return vazio(vazioMsg ?? "Sem dados na semana", "", { tom: "muted", icone: "inbox" });
  const dados = ordenarLinhas(linhas, ord, cols);
  const fixa = alvo === "fix";
  const th = cols.map((c) => {
    const ativo = !fixa && ord?.col === c.key;
    const seta = ativo ? (ord.dir === "desc" ? " ↓" : " ↑") : "";
    const attrs = fixa ? "" : ` data-padm-ord="${alvo}:${c.key}" role="button" tabindex="0"`;
    return `<th class="${c.alinhar === "num" ? "padm-td-num" : ""} ${ativo ? "padm-th-ativo" : ""}"${attrs}>${escapeHtml(c.rot)}${seta}</th>`;
  }).join("");
  const linhasHtml = dados.map((row, i) => {
    const navAttr = nav ? nav(row) : "";
    const tds = cols.map((c) => `<td class="${c.alinhar === "num" ? "padm-td-num" : ""}">${c.cel(row, i)}</td>`).join("");
    return `<tr ${navAttr} ${navAttr ? 'tabindex="0" role="button"' : ""}>${tds}</tr>`;
  }).join("");
  return `<div class="padm-tabela-wrap"><table class="padm-tabela"><thead><tr>${th}</tr></thead><tbody>${linhasHtml}</tbody></table></div>`;
}

function ordenarLinhas(linhas, ord, cols) {
  if (!ord?.col) return linhas;
  const col = cols.find((c) => c.key === ord.col);
  if (!col) return linhas;
  const val = col.sortVal ?? ((r) => r[ord.col]);
  const sinal = ord.dir === "asc" ? 1 : -1;
  return [...linhas].sort((a, b) => {
    const va = val(a), vb = val(b);
    const na = va == null, nb = vb == null;
    if (na && nb) return 0;
    if (na) return 1;           // "sem dado" sempre por último
    if (nb) return -1;
    if (typeof va === "string") return sinal * va.localeCompare(vb, "pt-BR");
    return sinal * (va - vb);
  });
}

// Toda linha das abas semanais navega para a UNIDADE (calendário). A empresa é
// só contexto visual — nunca um alvo de navegação nem de ranking.
const navLoja = (r) => `data-padm-nav="unidade" data-id="${escapeHtml(r.unidadeId ?? "")}" data-nome="${escapeHtml(r.nome ?? "")}"`;

const casaBusca = (termo, ...campos) =>
  !termo || normalizarBusca(campos.filter(Boolean).join(" ")).includes(normalizarBusca(termo));

/** Célula "Unidade / Empresa" — a empresa aparece só como contexto. */
const celUnidade = (r, termo) => `<b>${realce(r.nome, termo)}</b><small>${realce(r.empresaNome, termo)}</small>`;

// ---------------------------------------------------------------------------
// ABA LUCRATIVIDADE — faturamento + eficiência das deduções (sem rentabilidade)
// A UNIDADE é a entidade ranqueada; a empresa é só contexto.
// ---------------------------------------------------------------------------
function abaLucratividade(luc, estado) {
  if (!luc) return carregando("painel");
  const rede = luc.rede ?? {};
  const unidades = luc.unidades ?? [];
  const dst = luc.destaques ?? {};

  const cardEficiencia = (rotulo, un, icone) => {
    if (!un) return card({ label: rotulo, valor: "—", icone, nota: "sem unidade com meta de modelo definida" });
    return card({
      label: rotulo, valor: escapeHtml(un.nome), icone,
      nota: `${escapeHtml(un.empresaNome ?? "")} · ${pctReal(un.deducoesPct)} de deduções · limite ${un.modeloLogisticoRotulo ?? "—"} ${pctReal(un.meta?.limite)} · folga ${ppReal(un.folgaLimitePp, { sinal: true })}`,
    });
  };

  const liderFat = [...unidades].filter((u) => u.faturamento != null).sort((a, b) => b.faturamento - a.faturamento)[0];
  const resumo = cards([
    card({ label: "Faturamento total da rede", valor: fmtDinheiro(rede.faturamento), icone: "banknote",
      nota: rede.variacaoFaturamento != null ? `${fmtVariacao(rede.variacaoFaturamento)} vs semana anterior` : "sem base comparável" }),
    card({ label: "Maior faturamento da semana", valor: liderFat ? escapeHtml(liderFat.nome) : "—", icone: "award",
      nota: liderFat ? `${escapeHtml(liderFat.empresaNome ?? "")} · ${fmtDinheiro(liderFat.faturamento)}` : "sem faturamento na semana" }),
    cardEficiencia("Melhor eficiência de deduções", dst.melhorEficiencia, "trending-up"),
    cardEficiencia("Pior eficiência de deduções", dst.piorEficiencia, "trending-down"),
  ].join(""));

  // Ranking semanal de faturamento — TODAS as unidades elegíveis (sem Top N).
  const unidadesBusca = unidades.filter((u) => casaBusca(estado.lucBusca, u.nome, u.empresaNome));
  const colsFat = [
    { key: "nome", rot: "Unidade / Empresa", alinhar: "txt", cel: (r) => celUnidade(r, estado.lucBusca) },
    { key: "modeloLogisticoRotulo", rot: "Modelo", alinhar: "txt", cel: (r) => escapeHtml(r.modeloLogisticoRotulo ?? "—") },
    { key: "faturamento", rot: "Faturamento da semana", alinhar: "num", cel: (r) => `<b>${fmtDinheiro(r.faturamento)}</b>` },
    { key: "variacaoFaturamento", rot: "vs semana anterior", alinhar: "num", cel: (r) => celulaVar(r.variacaoFaturamento) },
  ];

  // Eficiência de deduções — TODAS as unidades, modelo-aware.
  const dedFiltradas = unidades
    .filter((u) => estado.lucModelo === "todos" || u.modeloLogistico === estado.lucModelo)
    .filter((u) => casaBusca(estado.lucBusca, u.nome, u.empresaNome));
  const colsDed = [
    { key: "nome", rot: "Unidade / Empresa", alinhar: "txt", cel: (r) => celUnidade(r, estado.lucBusca) },
    { key: "modeloLogisticoRotulo", rot: "Modelo", alinhar: "txt", cel: (r) => escapeHtml(r.modeloLogisticoRotulo ?? "—") },
    { key: "deducoesPct", rot: "% real", alinhar: "num", cel: (r) => pctReal(r.deducoesPct) },
    { key: "limite", rot: "Meta / limite do modelo", alinhar: "num", sortVal: (r) => r.meta?.limite ?? null,
      cel: (r) => r.meta ? `${pctReal(r.meta.metaIdeal)} / ${pctReal(r.meta.limite)}` : "—" },
    { key: "folgaLimitePp", rot: "Folga p/ limite", alinhar: "num",
      cel: (r) => r.folgaLimitePp == null ? "—" : `<span class="padm-var padm-var--${r.folgaLimitePp >= 0 ? "ok" : "critico"}">${ppReal(r.folgaLimitePp, { sinal: true })}</span>` },
    { key: "status", rot: "Status", alinhar: "txt", sortVal: (r) => r.folgaLimitePp ?? null, cel: (r) => chipStatusDed(r.status) },
  ];

  const segModelo = `<div class="padm-segm padm-segm--alt">${[["todos", "Todos"], ["marketplace", "Marketplace"], ["full_service", "Full Service"]]
    .map(([v, r]) => `<button class="padm-segm-btn ${v === estado.lucModelo ? "ativo" : ""}" data-padm-luc-modelo="${v}">${r}</button>`).join("")}</div>`;

  const menor = luc.atencao?.menorFaturamento ?? [];
  const colsMenor = [
    { key: "nome", rot: "Unidade / Empresa", alinhar: "txt", cel: (r) => celUnidade(r, "") },
    { key: "faturamento", rot: "Faturamento", alinhar: "num", cel: (r) => fmtDinheiro(r.faturamento) },
    { key: "variacaoFaturamento", rot: "vs semana anterior", alinhar: "num", cel: (r) => celulaVar(r.variacaoFaturamento) },
    { key: "posicaoGeral", rot: "Posição geral", alinhar: "num", cel: (r) => r.posicaoGeral ?? "—" },
  ];

  return `
    ${secao({ titulo: "Resumo da semana", icone: "wallet", corpo: resumo })}
    ${secao({
      titulo: "Ranking semanal de faturamento",
      icone: "banknote", sub: "Todas as unidades da frota iFood monitorada disputam individualmente. A empresa aparece só como contexto. Sem recorte de Top N.",
      acoes: busca("padm-busca-luc", "Buscar unidade ou empresa…", estado.lucBusca),
      corpo: tabelaOrd({ alvo: "fat", cols: colsFat, linhas: unidadesBusca, ord: estado.ordFat, nav: navLoja, vazioMsg: "Nenhuma unidade com faturamento na semana" }),
    })}
    ${secao({
      titulo: "Eficiência de descontos e deduções",
      icone: "target",
      sub: "Todas as unidades, cada uma medida frente ao limite do SEU modelo (Marketplace × Full Service) — nunca pelo percentual bruto.",
      acoes: segModelo,
      corpo: tabelaOrd({ alvo: "ded", cols: colsDed, linhas: dedFiltradas, ord: estado.ordDed, nav: navLoja, vazioMsg: "Nenhuma unidade no filtro atual" }),
    })}
    ${secao({
      titulo: "10 menores faturamentos",
      icone: "trending-down", sub: "Recorte das unidades que exigem atenção pelo faturamento da semana.",
      corpo: tabelaOrd({ alvo: "fix", cols: colsMenor, linhas: menor, ord: { col: "faturamento", dir: "asc" }, nav: navLoja, vazioMsg: "Sem base para o recorte" }),
    })}`;
}

// ---------------------------------------------------------------------------
// ABA RENTABILIDADE — quanto sobra depois das deduções do iFood
// A UNIDADE é a entidade ranqueada; a empresa é só contexto.
// ---------------------------------------------------------------------------
function abaRentabilidade(luc, estado) {
  if (!luc) return carregando("painel");
  const rede = luc.rede ?? {};
  const unidades = luc.unidades ?? [];
  const dst = luc.destaques ?? {};

  const liderPct = [...unidades].filter((u) => u.rentabilidadePct != null).sort((a, b) => b.rentabilidadePct - a.rentabilidadePct)[0];
  const liderRl = [...unidades].filter((u) => u.receitaLiquida != null).sort((a, b) => b.receitaLiquida - a.receitaLiquida)[0];

  const resumo = cards([
    card({ label: "Receita líquida total da rede", valor: fmtDinheiro(rede.receitaLiquida), icone: "banknote",
      nota: rede.variacaoReceitaLiquida != null ? `${fmtVariacao(rede.variacaoReceitaLiquida)} vs semana anterior` : "sem base comparável" }),
    card({ label: "Rentabilidade média da rede", valor: pctReal(rede.rentabilidadeMediaRede), icone: "trending-up",
      nota: rede.variacaoRentabilidadeMediaPp != null ? `${ppReal(rede.variacaoRentabilidadeMediaPp, { sinal: true })} vs semana anterior` : "média ponderada Σ receita ÷ Σ faturamento" }),
    card({ label: "Maior rentabilidade %", valor: liderPct ? escapeHtml(liderPct.nome) : "—", icone: "award",
      nota: liderPct ? `${escapeHtml(liderPct.empresaNome ?? "")} · ${pctReal(liderPct.rentabilidadePct)} · ${fmtDinheiro(liderPct.rentabilidadeReais)}` : "sem base na semana" }),
    card({ label: "Maior receita líquida R$", valor: liderRl ? escapeHtml(liderRl.nome) : "—", icone: "banknote",
      nota: liderRl ? `${escapeHtml(liderRl.empresaNome ?? "")} · ${fmtDinheiro(liderRl.receitaLiquida)}` : "sem base na semana" }),
  ].join(""));

  const dm = dst.maiorRentabilidade;
  const destaque = dm ? `
    <div class="padm-fin-destaque padm-destaque-rent">
      <div class="padm-fin-total">
        <span class="padm-fin-rot">Maior rentabilidade do período</span>
        <b class="padm-fin-valor">${escapeHtml(dm.nome)}</b>
        <span class="padm-fin-linhas">
          <span>Empresa <b>${escapeHtml(dm.empresaNome ?? "—")}</b></span>
          <span>Rentabilidade <b>${pctReal(dm.rentabilidadePct)}</b></span>
          <span>Em reais <b>${fmtDinheiro(dm.rentabilidadeReais)}</b></span>
          <span>Faturamento <b>${fmtDinheiro(dm.faturamento)}</b></span>
        </span>
      </div>
    </div>` : vazio("Sem rentabilidade calculável na semana", "", { tom: "muted", icone: "inbox" });

  const unidadesBusca = unidades.filter((u) => casaBusca(estado.rentBusca, u.nome, u.empresaNome));
  const cols = [
    { key: "nome", rot: "Unidade / Empresa", alinhar: "txt", cel: (r) => celUnidade(r, estado.rentBusca) },
    { key: "modeloLogisticoRotulo", rot: "Modelo", alinhar: "txt", cel: (r) => escapeHtml(r.modeloLogisticoRotulo ?? "—") },
    { key: "faturamento", rot: "Faturamento", alinhar: "num", cel: (r) => fmtDinheiro(r.faturamento) },
    { key: "deducoes", rot: "Deduções R$", alinhar: "num", cel: (r) => fmtDinheiro(r.deducoes) },
    { key: "deducoesPct", rot: "Deduções %", alinhar: "num", cel: (r) => pctReal(r.deducoesPct) },
    { key: "receitaLiquida", rot: "Receita líquida R$", alinhar: "num", cel: (r) => `<b>${fmtDinheiro(r.receitaLiquida)}</b>` },
    { key: "rentabilidadePct", rot: "Rentabilidade %", alinhar: "num", cel: (r) => `<b>${pctReal(r.rentabilidadePct)}</b>` },
    { key: "variacaoRentabilidadePp", rot: "vs semana anterior", alinhar: "num",
      cel: (r) => r.variacaoRentabilidadePp == null ? "—" : `<span class="padm-var padm-var--${r.variacaoRentabilidadePp >= 0 ? "ok" : "critico"}">${ppReal(r.variacaoRentabilidadePp, { sinal: true })}</span>` },
  ];

  const menorFat = luc.atencao?.menorFaturamento ?? [];
  const menorRent = luc.atencao?.menorRentabilidade ?? [];
  const colsMenorFat = [
    { key: "nome", rot: "Unidade / Empresa", alinhar: "txt", cel: (r) => celUnidade(r, "") },
    { key: "faturamento", rot: "Faturamento", alinhar: "num", cel: (r) => fmtDinheiro(r.faturamento) },
    { key: "rentabilidadePct", rot: "Rentabilidade %", alinhar: "num", cel: (r) => pctReal(r.rentabilidadePct) },
    { key: "variacaoFaturamento", rot: "vs semana anterior", alinhar: "num", cel: (r) => celulaVar(r.variacaoFaturamento) },
    { key: "posicaoGeral", rot: "Posição geral", alinhar: "num", cel: (r) => r.posicaoGeral ?? "—" },
  ];
  const colsMenorRent = [
    { key: "nome", rot: "Unidade / Empresa", alinhar: "txt", cel: (r) => celUnidade(r, "") },
    { key: "faturamento", rot: "Faturamento", alinhar: "num", cel: (r) => fmtDinheiro(r.faturamento) },
    { key: "receitaLiquida", rot: "Receita líquida R$", alinhar: "num", cel: (r) => fmtDinheiro(r.receitaLiquida) },
    { key: "rentabilidadePct", rot: "Rentabilidade %", alinhar: "num", cel: (r) => pctReal(r.rentabilidadePct) },
    { key: "posicaoGeral", rot: "Posição geral", alinhar: "num", cel: (r) => r.posicaoGeral ?? "—" },
  ];

  return `
    ${secao({ titulo: "Resumo da semana", icone: "trending-up", corpo: resumo })}
    ${secao({ titulo: "Maior rentabilidade do período", icone: "award", corpo: destaque })}
    ${secao({
      titulo: "Ranking de Rentabilidade",
      icone: "trending-up", sub: "Todas as unidades da frota iFood monitorada, da maior para a menor rentabilidade. A empresa aparece só como contexto. Receita líquida = faturamento − deduções do iFood.",
      acoes: busca("padm-busca-rent", "Buscar unidade ou empresa…", estado.rentBusca),
      corpo: tabelaOrd({ alvo: "rent", cols, linhas: unidadesBusca, ord: estado.ordRent, nav: navLoja, vazioMsg: "Nenhuma unidade com rentabilidade calculável na semana" }),
    })}
    ${secao({
      titulo: "Operações que exigem atenção",
      icone: "alert-triangle",
      sub: "Dois recortes independentes de UNIDADES — uma unidade pode aparecer nos dois.",
      corpo: `
        <h3 class="padm-sub-h">10 menores em faturamento</h3>
        ${tabelaOrd({ alvo: "fix", cols: colsMenorFat, linhas: menorFat, ord: { col: "faturamento", dir: "asc" }, nav: navLoja, vazioMsg: "Sem base para o recorte" })}
        <h3 class="padm-sub-h">10 menores em rentabilidade</h3>
        ${tabelaOrd({ alvo: "fix", cols: colsMenorRent, linhas: menorRent, ord: { col: "rentabilidadePct", dir: "asc" }, nav: navLoja, vazioMsg: "Sem base para o recorte" })}`,
    })}`;
}

// ---------------------------------------------------------------------------
// CSV — sem dependência: Blob + createObjectURL
// ---------------------------------------------------------------------------

/** Escapa um campo CSV (aspas duplicadas, campo entre aspas). */
export function csvCampo(v) {
  if (v === null || v === undefined) return "";
  const t = String(v);
  return /[";\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

/** Monta o CSV (`;` — o separador que o Excel pt-BR espera). */
export function montarCsv(linhas) {
  return (linhas ?? []).map((l) => l.map(csvCampo).join(";")).join("\r\n");
}

/**
 * CSV do relatório. Uma seção por bloco, na mesma ordem da tela — o arquivo é
 * o relatório, não um dump da API.
 */
export function csvDoRelatorio(d, estado = viewRelatorios) {
  const o = d?.operacao ?? {}, cf = d?.conformidade ?? {}, f = d?.faturamento ?? {};
  const L = [];
  L.push(["Painel Administrativo — Relatório Executivo"]);
  L.push(["Período", fmtMesLongo(d?.periodo)], ["Fechamento monitorado", fmtData(d?.d1)], []);

  L.push(["OPERAÇÃO"]);
  L.push(["Empresas monitoradas", o.empresasMonitoradas], ["Unidades monitoradas", o.unidadesMonitoradas]);
  L.push(["Empresas com pendência", o.empresasComPendencia], ["Unidades com pendência", o.unidadesComPendencia]);
  L.push(["Críticas", o.criticas], ["Atenção", o.atencao], ["Em dia", o.emDia], []);

  L.push(["CONFORMIDADE"]);
  L.push(["D-1", fmtPct(cf.d1)], ["Mês", fmtPct(cf.mes)], ["Dias completos", cf.mesCompleto], ["Dias esperados", cf.mesEsperado], []);

  L.push(["FINANCEIRO"]);
  L.push(["Faturamento total", fmtDinheiro(f.total)]);
  L.push(["Faturamento confirmado", fmtDinheiro(f.confirmado)]);
  L.push(["Faturamento provisório (não finalizado)", fmtDinheiro(f.provisorio)]);
  L.push(["Cobertura", textoCobertura(f.cobertura)]);
  if (d?.comparacao?.faturamento) {
    L.push([`Variação vs ${fmtMesLongo(d.comparacao.periodo)} (1–${d.comparacao.diasEquivalentes})`, fmtVariacao(d.comparacao.faturamento.variacao) || "sem base"]);
    if (d.comparacao.faturamento.incluiProvisorio) L.push(["Aviso", "A comparação inclui dados não finalizados"]);
  }
  L.push([]);

  const r = d?.rankings ?? {};
  const bloco = (titulo, itens, cols, linha) => {
    L.push([titulo]); L.push(cols);
    for (const i of itens ?? []) L.push(linha(i));
    L.push([]);
  };
  bloco("RANKING — FATURAMENTO (EMPRESAS)", r.faturamentoEmpresas,
    ["Posição", "Empresa", "Faturamento", "Confirmado", "Provisório", "Cobertura", "Conformidade"],
    (i) => [i.posicao, i.nome, fmtDinheiro(i.faturamento?.total), fmtDinheiro(i.faturamento?.confirmado),
            fmtDinheiro(i.faturamento?.provisorio), textoCobertura(i.cobertura), fmtPct(i.conformidadeMes)]);
  bloco("RANKING — FATURAMENTO (UNIDADES)", r.faturamentoUnidades,
    ["Posição", "Unidade", "Empresa", "Faturamento", "Cobertura", "Conformidade"],
    (i) => [i.posicao, i.nome, i.empresaNome, fmtDinheiro(i.faturamento?.total), textoCobertura(i.cobertura), fmtPct(i.conformidadeMes)]);
  bloco("RANKING — CONFORMIDADE", r.conformidadeEmpresas,
    ["Posição", "Empresa", "Conformidade", "Faturamento"],
    (i) => [i.posicao, i.nome, fmtPct(i.conformidadeMes), fmtDinheiro(i.faturamento?.total)]);
  bloco("MAIOR ATENÇÃO NECESSÁRIA", r.atencaoEmpresas,
    ["Posição", "Empresa", "Conformidade", "Faturamento"],
    (i) => [i.posicao, i.nome, fmtPct(i.conformidadeMes), fmtDinheiro(i.faturamento?.total)]);
  bloco("PRIORIDADES — EMPRESAS COM PENDÊNCIA", d?.prioridades?.empresas,
    ["Empresa", "Unidades pendentes", "Críticas", "Atenção", "Pendência mais antiga", "Prioridade"],
    (e) => [e.empresaNome, e.unidadesPendentes, e.criticas, e.atencao, fmtData(e.pendenciaMaisAntiga), e.piorUnidade?.unidadeNome ?? ""]);

  void estado;
  return montarCsv(L);
}

/** Dispara o download. `﻿` (BOM) faz o Excel abrir em UTF-8. */
function baixarArquivoCsv(texto, nome) {
  const blob = new Blob(["﻿" + texto], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function baixarCsv(d, estado) {
  baixarArquivoCsv(csvDoRelatorio(d, estado), `painel-administrativo-${d?.periodo ?? "periodo"}.csv`);
}

/** Número em escala 0–100 -> "12,34" (sem símbolo, para o Excel calcular). */
const csvPct = (v) => (v == null || !Number.isFinite(Number(v)) ? "" : Number(v).toFixed(2).replace(".", ","));
const csvFrac = (v) => (v == null || !Number.isFinite(Number(v)) ? "" : (Number(v) * 100).toFixed(2).replace(".", ","));

/** CSV das abas semanais — a aba corrente, na mesma ordem da tela. Uma linha por UNIDADE. */
export function csvDaLucratividade(luc) {
  const L = [];
  const s = luc?.semana ?? {};
  const un = luc?.unidades ?? [];
  L.push(["Painel Administrativo — Lucratividade semanal"]);
  L.push(["Semana", s.indice ? `Semana ${s.indice} (${fmtData(s.inicio)} a ${fmtData(s.fim)})` : `${fmtData(s.inicio)} a ${fmtData(s.fim)}`], ["Dados até", fmtData(s.ateData)], []);

  L.push(["RANKING SEMANAL DE FATURAMENTO (UNIDADES)"]);
  L.push(["Posição", "Unidade", "Empresa", "Modelo", "Faturamento", "Faturamento semana anterior", "Variação %"]);
  un.forEach((u, i) => L.push([
    i + 1, u.nome, u.empresaNome, u.modeloLogisticoRotulo ?? "", fmtDinheiro(u.faturamento),
    fmtDinheiro(u.faturamentoAnterior), csvFrac(u.variacaoFaturamento),
  ]));
  L.push([]);

  L.push(["EFICIÊNCIA DE DESCONTOS E DEDUÇÕES (UNIDADES)"]);
  L.push(["Unidade", "Empresa", "Modelo", "% real deduções", "Meta ideal %", "Limite %", "Folga p/ limite (p.p.)", "Status"]);
  un.forEach((u) => L.push([
    u.nome, u.empresaNome, u.modeloLogisticoRotulo ?? "",
    csvPct(u.deducoesPct), csvPct(u.meta?.metaIdeal), csvPct(u.meta?.limite),
    csvPct(u.folgaLimitePp), ROTULO_STATUS_DED[u.status?.chave ?? "sem_dados"],
  ]));
  L.push([]);

  L.push(["10 MENORES FATURAMENTOS (UNIDADES)"]);
  L.push(["Unidade", "Empresa", "Faturamento", "Variação %", "Posição geral"]);
  (luc?.atencao?.menorFaturamento ?? []).forEach((u) => L.push([
    u.nome, u.empresaNome, fmtDinheiro(u.faturamento), csvFrac(u.variacaoFaturamento), u.posicaoGeral ?? "",
  ]));
  return montarCsv(L);
}

export function csvDaRentabilidade(luc) {
  const L = [];
  const s = luc?.semana ?? {};
  const un = luc?.unidades ?? [];
  L.push(["Painel Administrativo — Rentabilidade semanal"]);
  L.push(["Semana", s.indice ? `Semana ${s.indice} (${fmtData(s.inicio)} a ${fmtData(s.fim)})` : `${fmtData(s.inicio)} a ${fmtData(s.fim)}`], ["Dados até", fmtData(s.ateData)], []);

  L.push(["RANKING DE RENTABILIDADE (UNIDADES)"]);
  L.push(["Posição", "Unidade", "Empresa", "Modelo", "Faturamento", "Deduções R$", "Deduções %", "Receita líquida R$", "Rentabilidade %", "Variação (p.p.)"]);
  un.forEach((u, i) => L.push([
    i + 1, u.nome, u.empresaNome, u.modeloLogisticoRotulo ?? "", fmtDinheiro(u.faturamento), fmtDinheiro(u.deducoes),
    csvPct(u.deducoesPct), fmtDinheiro(u.receitaLiquida), csvPct(u.rentabilidadePct), csvPct(u.variacaoRentabilidadePp),
  ]));
  L.push([]);

  L.push(["OPERAÇÕES QUE EXIGEM ATENÇÃO — 10 MENORES EM FATURAMENTO (UNIDADES)"]);
  L.push(["Unidade", "Empresa", "Faturamento", "Rentabilidade %", "Variação %", "Posição geral"]);
  (luc?.atencao?.menorFaturamento ?? []).forEach((u) => L.push([
    u.nome, u.empresaNome, fmtDinheiro(u.faturamento), csvPct(u.rentabilidadePct), csvFrac(u.variacaoFaturamento), u.posicaoGeral ?? "",
  ]));
  L.push([]);

  L.push(["OPERAÇÕES QUE EXIGEM ATENÇÃO — 10 MENORES EM RENTABILIDADE (UNIDADES)"]);
  L.push(["Unidade", "Empresa", "Faturamento", "Receita líquida R$", "Rentabilidade %", "Posição geral"]);
  (luc?.atencao?.menorRentabilidade ?? []).forEach((u) => L.push([
    u.nome, u.empresaNome, fmtDinheiro(u.faturamento), fmtDinheiro(u.receitaLiquida), csvPct(u.rentabilidadePct), u.posicaoGeral ?? "",
  ]));
  return montarCsv(L);
}

function baixarCsvSemanal(qual) {
  const luc = ultimoDados.lucratividade;
  if (!luc) return;
  const sem = luc.semana?.inicio ?? "semana";
  if (qual === "rentabilidade") return baixarArquivoCsv(csvDaRentabilidade(luc), `rentabilidade-semana-${sem}.csv`);
  return baixarArquivoCsv(csvDaLucratividade(luc), `lucratividade-semana-${sem}.csv`);
}

// ---------------------------------------------------------------------------
// Ligação de eventos (após cada render)
// ---------------------------------------------------------------------------

function ligarLista() {
  ligarNav();
  ligarCardsResumo();
  els("[data-padm-ir]").forEach((b) =>
    b.addEventListener("click", () => nav.irParaTela?.(b.dataset.padmIr)));
  ligarBuscaLocal();
}

function ligarCardsResumo() {
  const botoes = els("[data-padm-card]");
  const paineis = els("[data-padm-card-painel]");
  const caixa = el(".padm-cards-detalhes");
  // No mobile a lista abre como painel deslizante sobre a tela (CSS via :has);
  // travar o scroll do fundo mantém a leitura organizada. A trava é
  // centralizada em scrollLock.js: se o gestor navegar para outra tela por um
  // dos links de dentro do próprio painel (ir para a empresa/unidade) sem
  // passar por fecharTodos(), `renderViewPadm` zera a trava na próxima
  // renderização — nunca fica presa esperando um F5.
  const travar = (on) => { if (on) travarScroll(); else destravarScroll(); };

  const fecharTodos = () => {
    botoes.forEach((b) => { b.setAttribute("aria-expanded", "false"); b.classList.remove("padm-card--ativo"); });
    paineis.forEach((p) => { p.hidden = true; });
    travar(false);
  };
  botoes.forEach((b) => b.addEventListener("click", () => {
    const painel = el(`#padm-card-detalhe-${b.dataset.padmCard}`);
    const abrir = painel?.hidden ?? false;
    fecharTodos();
    if (!painel || !abrir) return;
    painel.hidden = false;
    b.setAttribute("aria-expanded", "true");
    b.classList.add("padm-card--ativo");
    travar(true);
    painel.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  }));
  els("[data-padm-card-fechar]").forEach((b) => b.addEventListener("click", fecharTodos));
  // toque fora do painel (no fundo escurecido do modo mobile) fecha
  caixa?.addEventListener?.("click", (e) => { if (e.target === caixa) fecharTodos(); });
}

function ligarNav() {
  els("[data-padm-nav]").forEach((n) => {
    const ir = () => {
      const tipo = n.dataset.padmNav;
      if (tipo === "empresa") nav.abrirEmpresa(n.dataset.id, n.dataset.nome);
      else if (tipo === "unidade") nav.abrirUnidade(n.dataset.id, n.dataset.nome);
      else if (tipo === "calendario") nav.abrirCalendario(n.dataset.id, n.dataset.nome);
    };
    n.addEventListener("click", ir);
    n.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ir(); } });
  });
}

/**
 * Liga os segmentos (filtro / agrupamento) e a busca das telas de
 * identificação. A busca repinta para poder DESTACAR o termo — esconder linhas
 * não mostraria onde bateu, e o gestor perderia o contexto da empresa.
 */
function ligarBarraIdentificacao({ estado, buscaId, repintar, comAgrupar = false }) {
  els("[data-padm-filtro]").forEach((b) =>
    b.addEventListener("click", () => { estado.filtro = b.dataset.padmFiltro; repintar(); }));
  if (comAgrupar) {
    els("[data-padm-agrupar]").forEach((b) =>
      b.addEventListener("click", () => { estado.agrupar = b.dataset.padmAgrupar; repintar(); }));
  }
  const inp = el(buscaId);
  if (!inp) return;
  let t;
  inp.addEventListener("input", () => {
    clearTimeout(t);
    const valor = inp.value;
    t = setTimeout(() => {
      estado.termo = valor;
      repintar();
      // devolve o foco/cursor ao campo recriado, senão o gestor perde a digitação
      const novo = el(buscaId);
      if (novo) { novo.focus(); novo.setSelectionRange?.(valor.length, valor.length); }
    }, 160);
  });
}

function ligarBuscaLocal() {
  els('input[type="search"][id^="padm-busca"]').forEach((inp) => {
    inp.addEventListener("input", () => {
      const termo = normalizarBusca(inp.value);
      els("[data-busca]").forEach((row) => {
        row.hidden = termo ? !row.dataset.busca.includes(termo) : false;
      });
    });
  });
}

function ligarDiario(api, mes) {
  ligarLista();
  const aplicar = () => renderViewPadm({ tipo: "tela", id: "diario" }, { api, mes });
  const bind = (sel, chave) => {
    const n = el(sel);
    if (n) n.addEventListener("change", () => { filtrosDiario[chave] = n.value; aplicar(); });
  };
  bind("#padm-f-data", "data");
  bind("#padm-f-empresa", "organizacaoId");
  bind("#padm-f-status", "status");
  bind("#padm-f-criticidade", "criticidade");
  el('[data-padm-acao="limpar-filtros"]')?.addEventListener("click", () => { resetFiltrosDiario(); aplicar(); });
}

function ligarDetalhe() {
  ligarNav();
  el('[data-padm-acao="voltar"]')?.addEventListener("click", () => nav.voltar?.());
}

/**
 * O calendário navega o PERÍODO GLOBAL — mudar o mês aqui move o painel
 * inteiro, para o gestor não voltar e encontrar outro mês.
 */
function ligarCalendario(ctx = {}) {
  el('[data-padm-acao="voltar"]')?.addEventListener("click", () => nav.voltar?.());
  el('[data-padm-acao="mes-anterior"]')?.addEventListener("click", () => nav.mudarPeriodo?.(-1));
  const prox = el('[data-padm-acao="mes-proximo"]');
  if (prox && !prox.disabled) prox.addEventListener("click", () => nav.mudarPeriodo?.(+1));

  els("[data-padm-desbloquear]").forEach((b) =>
    b.addEventListener("click", () => abrirModalDesbloqueio({
      ...ctx, data: b.dataset.padmDesbloquear,
    })));
  els("[data-padm-revogar]").forEach((b) =>
    b.addEventListener("click", () => confirmarRevogacao({
      ...ctx, desbloqueioId: b.dataset.padmRevogar, data: b.dataset.padmData,
    })));
}

// ===========================================================================
// 6.1 DESBLOQUEIO ADMINISTRATIVO DE UM DIA (migration 068)
//
// O painel NUNCA decide se um dia pode ser liberado — ele só oferece a ação
// onde o backend marcou `podeDesbloquear`. Aqui há apenas coleta de motivo,
// confirmação explícita e o recarregamento da tela.
// ===========================================================================

/** Motivos vindos do backend (fonte única); fallback só para o modal não vazar vazio. */
const MOTIVOS_FALLBACK = {
  dia_nao_lancado: "Dia não lançado pela unidade",
  falha_operacional: "Falha operacional",
  dados_posteriores: "Dados disponíveis posteriormente",
  correcao_administrativa: "Correção administrativa",
  outro: "Outro",
};

/**
 * HTML do modal de liberação. Construtor PURO — o teste monta e inspeciona
 * sem abrir nada (mesma disciplina de `htmlModalPdf`).
 * @param {{data: string, unidadeNome?: string, motivos?: Record<string,string>, erro?: string|null, salvando?: boolean}} ctx
 */
export function htmlModalDesbloqueio(ctx = {}) {
  const motivos = ctx.motivos ?? MOTIVOS_FALLBACK;
  const opcoes = Object.entries(motivos)
    .map(([v, r]) => `<option value="${escapeHtml(v)}">${escapeHtml(r)}</option>`).join("");

  return `
    <div class="padm-modal-fundo" data-padm-acao="fechar-desbloqueio"></div>
    <div class="padm-modal" role="dialog" aria-modal="true" aria-labelledby="padm-desb-tit">
      <header class="padm-modal-head">
        <h2 id="padm-desb-tit">Desbloquear financeiro</h2>
        <button class="padm-modal-x" data-padm-acao="fechar-desbloqueio" aria-label="Fechar">✕</button>
      </header>
      <div class="padm-modal-corpo">
        <p class="padm-desb-aviso">
          Este desbloqueio permitirá que a unidade lance manualmente o financeiro de
          <b>${escapeHtml(fmtData(ctx.data))}</b>${ctx.unidadeNome ? ` (${escapeHtml(ctx.unidadeNome)})` : ""}
          mesmo fora da sequência normal do Dashboard iFood.
        </p>
        <p class="padm-desb-nota">
          A liberação <b>não</b> preenche valores nem conclui o dia — a unidade
          ainda precisa lançar os dados normalmente.
        </p>
        <label class="padm-campo">
          <span>Motivo</span>
          <select data-padm-desb-motivo>${opcoes}</select>
        </label>
        <label class="padm-campo" data-padm-desb-obs-campo hidden>
          <span>Observação</span>
          <textarea data-padm-desb-obs rows="3" maxlength="500"
            placeholder="Descreva o motivo desta liberação."></textarea>
        </label>
        ${ctx.erro ? `<p class="padm-erro">${escapeHtml(ctx.erro)}</p>` : ""}
      </div>
      <footer class="padm-modal-pe">
        <button class="btn btn-ghost" data-padm-acao="fechar-desbloqueio">Cancelar</button>
        <button class="btn" data-padm-acao="desb-confirmar" ${ctx.salvando ? "disabled" : ""}>
          ${ctx.salvando ? "Liberando…" : "Confirmar desbloqueio"}
        </button>
      </footer>
    </div>`;
}

function pintarModalDesbloqueio(ctx) {
  const cx = caixaModal();
  if (!cx) return;
  cx.hidden = false;
  cx.innerHTML = htmlModalDesbloqueio(ctx);

  els('[data-padm-acao="fechar-desbloqueio"]').forEach((b) => b.addEventListener("click", fecharModalDesbloqueio));

  // "Outro" é o único motivo que exige texto — o backend recusa sem ele.
  const sel = el("[data-padm-desb-motivo]");
  const campoObs = el("[data-padm-desb-obs-campo]");
  const sincronizarObs = () => { if (campoObs) campoObs.hidden = sel?.value !== "outro"; };
  sel?.addEventListener("change", sincronizarObs);
  sincronizarObs();

  el('[data-padm-acao="desb-confirmar"]')?.addEventListener("click", () => confirmarDesbloqueio(ctx));
}

export function fecharModalDesbloqueio() {
  const cx = caixaModal();
  if (!cx) return;
  cx.hidden = true;
  cx.innerHTML = "";
}

/** @param {{unidadeId: string, unidadeNome?: string, data: string, api?: object, motivos?: object}} ctx */
export function abrirModalDesbloqueio(ctx = {}) {
  pintarModalDesbloqueio({ ...ctx, erro: null, salvando: false });
}

async function confirmarDesbloqueio(ctx) {
  const api = ctx.api ?? painelAdmApi;
  const motivo = el("[data-padm-desb-motivo]")?.value ?? "dia_nao_lancado";
  const observacao = el("[data-padm-desb-obs]")?.value?.trim() || undefined;

  if (motivo === "outro" && !observacao) {
    pintarModalDesbloqueio({ ...ctx, erro: "Descreva o motivo na observação." });
    return;
  }

  pintarModalDesbloqueio({ ...ctx, salvando: true, erro: null });
  try {
    await api.desbloquearDia(ctx.unidadeId, { data: ctx.data, motivo, observacao });
    fecharModalDesbloqueio();
    nav.recarregar?.();
  } catch (e) {
    if (e?.status === 403) {
      fecharModalDesbloqueio();
      nav.aoAcessoRevogado?.(e.message || "Seu acesso ao Painel Administrativo não está mais disponível.");
      return;
    }
    pintarModalDesbloqueio({ ...ctx, salvando: false, erro: e?.message ?? "Não foi possível liberar este dia." });
  }
}

/**
 * Revogar é destrutivo do ponto de vista do operador da loja (o dia volta a
 * travar), então confirma antes. Não usa modal próprio: é uma pergunta de
 * sim/não, sem dado a coletar.
 */
async function confirmarRevogacao(ctx = {}) {
  const api = ctx.api ?? painelAdmApi;
  const ok = globalThis.confirm?.(
    `Revogar a liberação de ${fmtData(ctx.data)}? O dia volta a seguir a regra normal do Dashboard iFood.`,
  );
  if (!ok) return;
  try {
    await api.revogarDesbloqueio(ctx.unidadeId, ctx.desbloqueioId);
    nav.recarregar?.();
  } catch (e) {
    if (e?.status === 403) {
      nav.aoAcessoRevogado?.(e.message || "Seu acesso ao Painel Administrativo não está mais disponível.");
      return;
    }
    globalThis.alert?.(e?.message ?? "Não foi possível revogar a liberação.");
  }
}

// ===========================================================================
// 8. RELATÓRIO EXECUTIVO EM PDF
// ===========================================================================

/** Estado do modal — a resposta do endpoint fica em cache enquanto ele vive. */
let pdfDados = null;

/**
 * HTML do modal de geração. Construtor PURO — o teste monta e inspeciona sem
 * abrir nada.
 * @param {{periodo?: string, carregando?: boolean, erro?: string|null}} ctx
 * @param {Record<string, boolean>} secoes
 */
export function htmlModalPdf(ctx = {}, secoes = secoesPdf) {
  const itens = SECOES_PDF.map((sec) => `
    <label class="padm-pdf-opt">
      <input type="checkbox" data-padm-secao="${sec.id}" ${secoes[sec.id] ? "checked" : ""} />
      <span>${escapeHtml(sec.label)}</span>
    </label>`).join("");

  return `
    <div class="padm-modal-fundo" data-padm-acao="fechar-pdf"></div>
    <div class="padm-modal" role="dialog" aria-modal="true" aria-labelledby="padm-pdf-tit">
      <header class="padm-modal-head">
        <div>
          <h2 id="padm-pdf-tit">Relatório executivo</h2>
          <p>Período: <b>${escapeHtml(fmtMesLongo(ctx.periodo))}</b></p>
        </div>
        <button class="padm-modal-x" data-padm-acao="fechar-pdf" aria-label="Fechar">✕</button>
      </header>

      <div class="padm-modal-corpo">
        <span class="padm-pdf-rot">Incluir no relatório</span>
        <div class="padm-pdf-opts">${itens}</div>
        ${ctx.erro ? `<p class="padm-pdf-erro">${escapeHtml(ctx.erro)}</p>` : ""}
        <p class="padm-pdf-nota">
          O arquivo é salvo pelo diálogo do navegador — escolha <b>Salvar como PDF</b>.
          Nome sugerido: <code>${escapeHtml(nomeArquivoPdf(ctx.periodo))}</code>
        </p>
      </div>

      <footer class="padm-modal-pe">
        <button class="btn btn-ghost btn-sm" data-padm-acao="fechar-pdf">Cancelar</button>
        <button class="btn btn-ghost btn-sm" data-padm-acao="pdf-preview" ${ctx.carregando ? "disabled" : ""}>Visualizar</button>
        <button class="btn btn-primary btn-sm" data-padm-acao="pdf-gerar" ${ctx.carregando ? "disabled" : ""}>
          ${ctx.carregando ? "Preparando…" : "Gerar PDF"}
        </button>
      </footer>
    </div>`;
}

const caixaModal = () => el("#padm-modal");

function pintarModalPdf(ctx) {
  const cx = caixaModal();
  if (!cx) return;
  cx.hidden = false;
  cx.innerHTML = htmlModalPdf(ctx, secoesPdf);

  els('[data-padm-acao="fechar-pdf"]').forEach((b) => b.addEventListener("click", fecharModalPdf));
  els("[data-padm-secao]").forEach((c) =>
    c.addEventListener("change", () => { secoesPdf[c.dataset.padmSecao] = !!c.checked; }));
  el('[data-padm-acao="pdf-gerar"]')?.addEventListener("click", () => {
    if (pdfDados) gerarPdf(pdfDados, secoesPdf);
  });
  el('[data-padm-acao="pdf-preview"]')?.addEventListener("click", () => {
    if (pdfDados) previewPdf(pdfDados, secoesPdf);
  });
}

export function fecharModalPdf() {
  const cx = caixaModal();
  if (!cx) return;
  cx.hidden = true;
  cx.innerHTML = "";
  pdfDados = null;
}

/**
 * Abre o modal e busca o pacote do relatório. O 403 segue a mesma regra do
 * resto do painel: volta para a seleção de ambiente.
 * @param {{api?: object, mes?: string}} [opts]
 */
export async function abrirModalPdf(opts = {}) {
  const api = opts.api ?? ultimoDados.apiAtual ?? painelAdmApi;
  const mes = opts.mes ?? ultimoDados.mesAtivo ?? undefined;

  pdfDados = null;
  pintarModalPdf({ periodo: mes ?? ultimoDados.relatorio?.periodo, carregando: true });
  try {
    pdfDados = await api.relatorioExecutivo({ mes });
    pintarModalPdf({ periodo: pdfDados.periodo, carregando: false });
  } catch (e) {
    if (e && e.status === 403) {
      fecharModalPdf();
      nav.aoAcessoRevogado?.(e.message || "Seu acesso ao Painel Administrativo não está mais disponível.");
      return;
    }
    pintarModalPdf({
      periodo: mes, carregando: true,
      erro: /failed to fetch|networkerror/i.test(e?.message ?? "")
        ? "Falha de conexão ao preparar o relatório. Tente novamente."
        : (e?.message ?? "Não foi possível preparar o relatório."),
    });
  }
}
