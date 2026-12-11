// Aplicação do Financeiro v2 (demonstração local): roteamento por hash, filtros, carregamento sem flash de dados antigos,
// expansões acessíveis, painel "Ver composição completa" e detalhes de títulos. Nenhum cálculo financeiro: só consome as
// consultas do motor. Datas de período (início/fim do mês, +30 dias) são só calendário, nunca valores.
import { aoInvalidarCache, criarConsultor, definirTransporte, enviar, invalidarCache, lerJson } from "./consulta.js";
import { ROTAS_PLATAFORMA, aquecerCredenciais, credenciaisDaPlataforma, criarTransportePlataforma, emModoPlataforma, estadoDoErro, renovarCredenciaisDaPlataforma } from "./plataforma.js";
import * as telas from "./telas.js";
import * as evo from "./telasEvolucao.js";
import * as ded from "./telasDeducoes.js";
import * as fdia from "./telasFaturamentoDiario.js";
import * as tes from "./telasTesouraria.js";
import * as fm from "./telasFechamentoMes.js";
import * as cb from "./telasConciliacaoBancaria.js"; import * as cc from "./telasCentralConciliacao.js"; import { guardarPreferencia, lerPreferencia } from "./preferenciasCentral.js";
import * as dc from "./telasDespesasCompartilhadas.js";
import * as ie from "./telasInterempresas.js";
import * as colab from "./telasColaboradores.js";
import { ligarEscalas } from "./telasEscalas.js";
import { ligarAcompanhamento } from "./telasAcompanhamento.js";
import * as cimp from "./telasCentroUnificado.js";
import { definirFontesDaUnidade, esc, sistemaDeLoja } from "./formatar.js";
import { iniciarMenuRecolhivel } from "./menu.js";
import { esquecerContaDaMensagem, filtroDeVizinhas, lerContaDaMensagem } from "./contaDaMensagem.js";

// Módulos das telas pesadas: baixados SOB DEMANDA (só o da tela aberta entra no caminho da primeira pintura) e aquecidos logo depois
// da primeira tela útil. Os nomes abaixo são os mesmos usados no resto do arquivo (adm, conf, ven, can, calCanais, impCanais, ent).
let adm, conf, ven, can, calCanais, impCanais, ent, mova, cf;
const CARREGADORES = {
  adm: () => import("./telasAdministracao.js").then((m) => { adm = m; return m; }),
  conf: () => import("./telasConferencias.js").then((m) => { conf = m; return m; }),
  ven: () => import("./telasVendas.js").then((m) => { ven = m; return m; }),
  can: () => import("./telasCanais.js").then((m) => { can = m; return m; }),
  calCanais: () => import("./telasCalendarioCanais.js").then((m) => { calCanais = m; return m; }),
  impCanais: () => import("./telasImportacoesCanais.js").then((m) => { impCanais = m; return m; }),
  ent: () => import("./telasEntregadores.js").then((m) => { ent = m; return m; }),
  // 28/11: o MOVA é uma seção do próprio Financeiro (#/mova/<seção>), com a mesma sessão — não mais uma página à parte.
  mova: () => import("./telasMova.js").then((m) => { mova = m; return m; }),
  // Financeiro 3.0: caixa físico (envelopes, cofre, depósitos) e calendário de cobertura das importações.
  cf: () => import("./telasCaixaFisico.js").then((m) => { cf = m; return m; }),
};
const importados = new Map();
/** Garante os módulos pedidos. Falha de rede NÃO fica guardada: a próxima tentativa baixa de novo. */
function garantir(...nomes) {
  return Promise.all(nomes.map((n) => {
    if (!importados.has(n)) importados.set(n, CARREGADORES[n]().catch((e) => { importados.delete(n); throw e; }));
    return importados.get(n);
  }));
}
const garantirTodos = () => garantir(...Object.keys(CARREGADORES));
const CANAIS_MODULOS = ["can", "calCanais", "impCanais", "cf"];
const MODULOS_DA_ROTA = { "entregadores-proprios": ["ent"], saipos: CANAIS_MODULOS, swf: CANAIS_MODULOS, ifood: CANAIS_MODULOS, "noventa-e-nove-food": CANAIS_MODULOS, "operadoras-taxas": ["can"], configuracoes: ["adm"], documentos: ["adm"], "vendas-e-recebimentos": ["ven"], conferencias: ["conf"], "caixa-fisico": ["cf"] };
let aquecido = false;
/** Depois da primeira tela útil, baixa o resto em tempo ocioso (a navegação entre abas fica instantânea). */
function aquecerModulos() {
  if (aquecido) return;
  aquecido = true;
  const f = () => garantirTodos().catch(() => { aquecido = false; });
  if (typeof requestIdleCallback === "function") requestIdleCallback(f, { timeout: 3000 }); else setTimeout(f, 1200);
}

const $ = (s) => document.querySelector(s);
/** Execução 10: dentro da Crescer (mesmo login, mesma unidade da sessão). Fora disso, é a demonstração local. */
const MODO_PLATAFORMA = emModoPlataforma();
if (MODO_PLATAFORMA) {
  definirTransporte(criarTransportePlataforma({ credenciais: credenciaisDaPlataforma, renovar: renovarCredenciaisDaPlataforma }));
  document.documentElement.dataset.modo = "plataforma";
  aquecerCredenciais(); // o token fica pronto enquanto os módulos terminam de carregar
  // Os links da plataforma existem desde a primeira pintura e não dependem da sessão financeira (funcionam também com ela vencida).
  for (const [id, href] of [["#link-operacional", ROTAS_PLATAFORMA.operacional], ["#link-plataforma", ROTAS_PLATAFORMA.inicio]]) {
    const a = document.querySelector(id);
    if (a) a.href = href;
  }
}
const consultor = criarConsultor();
const consultorPainel = criarConsultor();
const consultorCalendario = criarConsultor();
const consultorImportacoes = criarConsultor();
const consultorCobertura = criarConsultor();
const consultorComparacao = criarConsultor();
const consultorDeducoes = criarConsultor(); // 05/12: deduções do iFood por loja, só quando o operador abre
const consultorEvolucao = criarConsultor(); // rodada final: evolução mensal (Visão Geral e DRE), depois que a tela já apareceu
// 23/11: Entregadores Próprios → Informações dos entregadores. UM consultor POR consulta: o consultor descarta a anterior
// quando outra começa, e as duas são feitas ao mesmo tempo (contatos do MOVA + entregadores oficiais).
const consultorCadastro = criarConsultor();
const consultorOficiais = criarConsultor();
const consultorNotificacoes = criarConsultor();
// 09/12 (Colaboradores 2.0): UM consultor por consulta complementar da visão (saem juntas, em paralelo com a principal).
const consultoresColab = new Map();
const consultorColab = (nome) => { if (!consultoresColab.has(nome)) consultoresColab.set(nome, criarConsultor()); return consultoresColab.get(nome); };
// Consulta da tela adiantada na plataforma (sai junto com a da sessão): consultor próprio, para uma não abortar a outra.
const consultorAdiantado = criarConsultor();
// Fontes de faturamento da unidade (decidem menu e canais): consultor próprio, para sair junto com a sessão sem abortar nada.
const consultorFontes = criarConsultor();
let numeroDoCarregamento = 0;
/** A URL sem o parâmetro `unidade`: na plataforma o servidor a ignora (a unidade é a da sessão), então duas URLs que só diferem nela são a MESMA consulta. */
const semUnidade = (url) => String(url).replace(/([?&])unidade=[^&]*(&|$)/, (_, ini, fim) => (fim ? ini : "")).replace(/[?&]$/, "");
/** Mês de hoje em São Paulo ("2026-11"): o mesmo que o servidor usa como competência inicial (dataBase). */
const mesDeHojeEmSaoPaulo = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).format(new Date());
const estado = {
  rota: "visao-geral", competencia: "2026-09", unidade: null, sessao: "gestor", unidades: [], dataBase: null,
  // Filtros locais de cada tela (sobrevivem à troca de rota; são zerados ao trocar de unidade ou sessão).
  filtros: filtrosIniciais(),
  pagina: {}, calendario: null, diaSelecionado: null,
  // Fase 10: calendário de faturamento do canal da tela (dados do servidor) e o dia escolhido nele.
  calCanal: null, calDia: null,
  // Fase 11: importações do canal da tela (formatos, histórico, demonstrativos) — só quando a aba Importações está aberta.
  impCanal: null,
  // 30/11: comparação da fonte (período anterior, mês anterior, ano anterior) — calculada no servidor, só na Visão Geral.
  compFonte: null,
};
function filtrosIniciais() {
  return { saipos: { aba: "visao" }, swf: { aba: "visao" }, ifood: { aba: "resumo" }, "noventa-e-nove-food": { aba: "resumo" }, "contas-a-pagar": {}, "contas-a-receber": {}, "caixa-e-bancos": {}, "caixa-fisico": { visao: "mes" }, "fluxo-de-caixa": { preset: "competencia", granularidade: "SEMANA" }, "vendas-e-recebimentos": { aba: "vendas" }, conferencias: { secao: "resumo" }, configuracoes: { secao: "unidade" }, documentos: {}, "entregadores-proprios": { aba: "resumo" } };
}
let focoAntesDoPainel = null;
let recarregarAoFechar = false;
let revisarAoCarregar = null;
const ROTAS = ["mova", "centro-de-importacoes", "visao-geral", "dre", "fechamento-do-mes", "saipos", "swf", "ifood", "noventa-e-nove-food", "operadoras-taxas", "lancamentos", "contas-a-pagar", "calendario", "contas-entre-empresas", "despesas-compartilhadas", "colaboradores", "contas-a-receber", "caixa-e-bancos", "caixa-fisico", "fluxo-de-caixa", "tesouraria", "conciliacao-bancaria", "vendas-e-recebimentos", "entregadores-proprios", "conferencias", "configuracoes", "documentos"];
/** Filtros aceitos na URL da Central (ligações de outras telas). `revisar` abre o painel da pendência indicada. */
const FILTROS_URL_CONFERENCIAS = ["secao", "grupo", "situacao", "estado"];
const ENDPOINT_DA_SECAO = { resumo: "conferencias", pendencias: "conferencias/pendencias", documentos: "conferencias/documentos", propostas: "conferencias/propostas", conciliacoes: "conferencias/correspondencias", fechamento: "conferencias/fechamento" };
const permissoesDaUnidade = () => estado.unidades.find((u) => u.id === estado.unidade)?.permissoes ?? [];
/** Filtros aceitos na URL de Vendas e Recebimentos (ligação vinda de outras telas). Nada além disso é lido da URL. */
const FILTROS_URL_VENDAS = ["aba", "canal", "forma", "processador", "situacao", "recebimento", "codigo", "tipoComponente", "identificador"];
const ENDPOINT_DA_ABA = { vendas: "vendas", pagamentos: "vendas/pagamentos", taxas: "vendas/taxas", recebiveis: "vendas/recebiveis", divergencias: "vendas/divergencias" };

const cabecalhos = () => ({ "x-fv2-demo-sessao": estado.sessao });
/**
 * Execução 10 — modo plataforma: sem seletor de sessão nem de unidade (a unidade é a da sessão da Crescer); competência
 * inicial = mês da data-base do servidor; ações escondidas quando a escrita está desligada (o servidor recusa de todo jeito).
 */
function modoPlataforma(dados) {
  if (!estado.competenciaDaSessao && typeof dados.dataBase === "string") {
    estado.competenciaDaSessao = true;
    estado.competencia = dados.dataBase.slice(0, 7);
    const campo = document.querySelector("#filtro-competencia");
    if (campo) campo.value = estado.competencia;
  }
  document.documentElement.dataset.escrita = dados.escritaHabilitada ? "sim" : "nao";
  const quem = document.querySelector("#topo-usuario");
  if (quem) { quem.textContent = `Usuário: ${dados.usuario ?? "autenticado"}`; quem.hidden = false; }
}
/** 08B: homologação full stack — esconde o seletor de perfil da demonstração; mostra quem entrou e permite sair. */
function modoHomologacao(usuario) {
  const seletor = document.querySelector("#filtro-sessao");
  if (!seletor || seletor.dataset.homologacao) return;
  seletor.dataset.homologacao = "1";
  // Homologação NÃO é demonstração nem produção: o aviso diz exatamente isso.
  const faixa = document.querySelector(".faixa-demo");
  if (faixa) faixa.textContent = "Ambiente de homologação · dados de teste · não é a produção";
  const rotulo = seletor.closest("label") ?? seletor;
  rotulo.hidden = true;
  const quem = document.createElement("span");
  quem.className = "usuario-logado";
  quem.textContent = `Usuário: ${usuario ?? "autenticado"}`;
  const sair = document.createElement("button");
  sair.type = "button";
  sair.textContent = "Sair";
  sair.addEventListener("click", async () => {
    invalidarCache(); // ao encerrar a sessão, nada financeiro fica guardado na aba
    await fetch("/api/fv2/logout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}", credentials: "same-origin" });
    window.location.assign("/entrar");
  });
  rotulo.after(quem, sair);
}
const qs = (extra = {}) => new URLSearchParams(Object.fromEntries(Object.entries({ competencia: estado.competencia, unidade: MODO_PLATAFORMA ? undefined : (estado.unidade ?? ""), ...extra }).filter(([, v]) => v !== undefined && v !== null && v !== false))).toString();
const nomeUnidade = () => estado.unidades.find((u) => u.id === estado.unidade)?.nome ?? "";

// ---- datas de calendário (apresentação de período, sem valores)
const dataUTC = (iso) => new Date(`${iso}T00:00:00Z`);
const iso = (d) => d.toISOString().slice(0, 10);
const somarDias = (d, n) => { const x = dataUTC(d); x.setUTCDate(x.getUTCDate() + n); return iso(x); };
const inicioDoMes = (m) => `${m}-01`;
const fimDoMes = (m) => { const [a, mm] = m.split("-").map(Number); return iso(new Date(Date.UTC(a, mm, 0))); };
const somarMes = (m, n) => { const [a, mm] = m.split("-").map(Number); const d = new Date(Date.UTC(a, mm - 1 + n, 1)); return iso(d).slice(0, 7); };

const ehSessaoExpirada = (r) => !r?.ok && (MODO_PLATAFORMA ? estadoDoErro(r).tipo === "sem-sessao" : r?.status === 401);
const LINKS_DA_PLATAFORMA = [{ rotulo: "Voltar à plataforma", href: ROTAS_PLATAFORMA.inicio }, { rotulo: "Dashboard Operacional", href: ROTAS_PLATAFORMA.operacional }];
function mensagemDeErro(r, { compacto = false } = {}) {
  if (MODO_PLATAFORMA) {
    const e = estadoDoErro(r);
    if (e.tipo === "sem-sessao") return telas.estado("sem-sessao", e.mensagem, { titulo: "Sua sessão expirou", compacto, acoes: [{ rotulo: "Entrar novamente", href: ROTAS_PLATAFORMA.entrar, primario: true }, ...LINKS_DA_PLATAFORMA] });
    if (e.tipo === "sem-contexto") return telas.estado("sem-contexto", e.mensagem, { compacto, acoes: [{ rotulo: "Escolher a unidade", href: ROTAS_PLATAFORMA.inicio, primario: true }, LINKS_DA_PLATAFORMA[1]] });
    if (e.tipo === "negado") return telas.estado("negado", e.mensagem, { compacto, acoes: LINKS_DA_PLATAFORMA });
    return telas.estado(e.tipo, e.mensagem, { compacto });
  }
  if (r.status === 401) return telas.estado("sem-sessao", /expirad/i.test(r.mensagem ?? "") ? "Sua sessão expirou. Entre novamente: nada foi gravado." : "");
  if (r.status === 403) return telas.estado("negado", r.mensagem);
  return telas.estado("erro", r.mensagem);
}

// ---- Entrada em etapas. O menu e os canais só são montados quando a unidade é conhecida E as fontes dela foram carregadas.
//   identificando → configurando → carregando → pronto   (ou erro / sessao-expirada)
const BOOT = Object.freeze({ IDENTIFICANDO: "identificando", CONFIGURANDO: "configurando", CARREGANDO: "carregando", PRONTO: "pronto", ERRO: "erro", SESSAO_EXPIRADA: "sessao-expirada" });
function definirBoot(etapa) { estado.boot = etapa; document.documentElement.dataset.boot = etapa; }
const definirDados = (situacao) => { document.documentElement.dataset.dados = situacao; }; // carregando | disponivel | erro
const NOME_DA_FONTE = Object.freeze({ SAIPOS: "SAIPOS", SWF: "SWF", IFOOD: "iFood", NOVENTA_E_NOVE_FOOD: "99Food" });
/** Aplica as fontes da unidade: itens do menu, grupo vazio escondido, permissões e a linha de fontes do cabeçalho. */
function aplicarFontes(fontes) {
  definirFontesDaUnidade(fontes); // as telas leem daqui: nada do sistema de loja que a unidade não usa
  const usadas = new Set(fontes.fontes ?? []);
  for (const li of document.querySelectorAll("li[data-fonte]")) li.hidden = !usadas.has(li.dataset.fonte);
  const perm = permissoesDaUnidade();
  for (const li of document.querySelectorAll("li[data-exige]")) li.hidden = MODO_PLATAFORMA && !perm.includes(li.dataset.exige);
  for (const grupo of document.querySelectorAll(".nav-grupo")) grupo.hidden = ![...grupo.querySelectorAll("li")].some((li) => !li.hidden);
  const sub = $("#topo-fontes");
  if (sub) sub.textContent = `Faturamento: ${(fontes.fontes ?? []).map((f) => NOME_DA_FONTE[f] ?? f).join(" · ")}`;
}
/** Sessão vencida: some tudo que era financeiro (dados, unidade, painel, cache) e a tela passa a dizer só o que fazer. */
function sessaoExpirada(r) {
  numeroDoCarregamento += 1;
  for (const c of [consultor, consultorPainel, consultorCalendario, consultorImportacoes, consultorComparacao, consultorEvolucao, consultorAdiantado, consultorFontes]) c.cancelar();
  invalidarCache();
  definirFontesDaUnidade(null);
  Object.assign(estado, { unidades: [], unidade: null, fontesDaUnidade: null, calendario: null, calCanal: null, calDia: null, impCanal: null, compFonte: null, pessoas: null, configuracoes: null, pessoasDemo: [], csrf: null, diaSelecionado: null, dataBase: null });
  recarregarAoFechar = false; revisarAoCarregar = null;
  fecharPainel(false);
  const alvo = $("#painel .painel-conteudo");
  if (alvo) alvo.innerHTML = "";
  const nome = $("#topo-unidade"); if (nome) nome.textContent = "Sessão encerrada";
  const fontes = $("#topo-fontes"); if (fontes) fontes.textContent = "";
  const quem = $("#topo-usuario"); if (quem) { quem.textContent = ""; quem.hidden = true; }
  definirBoot(BOOT.SESSAO_EXPIRADA);
  definirDados("erro");
  const conteudo = $("#conteudo");
  conteudo.innerHTML = mensagemDeErro(r ?? { ok: false, status: 401, erro: "SEM_SESSAO", motivo: "SESSAO_EXPIRADA", mensagem: "" });
  conteudo.removeAttribute("aria-busy");
}

/** Aplica pesos da barra (CSP proíbe estilo inline no HTML). */
function aplicarPesos(raiz) {
  for (const el of raiz.querySelectorAll("[data-peso]")) el.style.flexGrow = el.dataset.peso;
}

/** Fase 10 — calendário de faturamento do canal da tela (SAIPOS Presencial/Anota Aí, iFood, 99Food): UMA consulta mensal consolidada. */
function consultaDoCalendario() {
  const canal = estado.rota === "saipos" ? (estado.filtros.saipos?.aba === "importacoes" ? "BALCAO" : null) : estado.rota === "swf" && ["presencial", "importacoes"].includes(estado.filtros.swf?.aba) ? "BALCAO" : estado.rota === "ifood" && estado.filtros.ifood?.aba === "importacoes" ? "IFOOD" : estado.rota === "noventa-e-nove-food" && estado.filtros["noventa-e-nove-food"]?.aba === "importacoes" ? "NOVENTA_E_NOVE_FOOD" : null;
  return canal ? `/api/fv2/calendario-faturamento?${qs({ competencia: undefined, canal, mes: estado.competencia })}` : null;
}
/** 30/11 — comparação com outros períodos: só na Visão Geral de uma fonte; o servidor calcula (dias pareados) e a tela só mostra. */
function consultaDaComparacao() {
  const fonte = { saipos: "SAIPOS", swf: "SWF", ifood: "IFOOD", "noventa-e-nove-food": "NOVENTA_E_NOVE_FOOD" }[estado.rota];
  const f = estado.filtros[estado.rota] ?? {};
  if (!fonte || (f.aba ?? "visao") !== "visao") return null;
  const dentro = (x) => (typeof x === "string" && x.slice(0, 7) === estado.competencia ? x : undefined);
  const inicio = dentro(f.inicio) ?? inicioDoMes(estado.competencia), fim = dentro(f.fim) ?? fimDoMes(estado.competencia);
  return `/api/fv2/comparacao-fonte?${qs({ competencia: undefined, fonte, periodoInicio: inicio, periodoFim: fim })}`;
}
/** 23/11 — Informações dos entregadores: só com a aba aberta. Mesma fonte de contatos do MOVA (duas leituras). */
function consultasDoCadastro() {
  if (estado.rota !== "entregadores-proprios" || estado.filtros["entregadores-proprios"]?.aba !== "informacoes") return null;
  return [`/api/fv2/mova/entregadores?${qs({ competencia: undefined })}`, `/api/fv2/mova/entregadores-oficiais?${qs({ competencia: undefined })}`, `/api/fv2/mova/notificacoes-pagamento?${qs({ competencia: undefined })}`];
}
/** Fase 11 — importações do canal da tela, só quando a aba "Importações" está aberta (SAIPOS, iFood ou 99Food). */
function consultaDasImportacoes() {
  const canal = { saipos: estado.filtros.saipos?.aba === "importacoes" ? "SAIPOS" : null, swf: estado.filtros.swf?.aba === "importacoes" ? "SWF" : null, ifood: estado.filtros.ifood?.aba === "importacoes" ? "IFOOD" : null,
    "noventa-e-nove-food": estado.filtros["noventa-e-nove-food"]?.aba === "importacoes" ? "NOVENTA_E_NOVE_FOOD" : null }[estado.rota] ?? null;
  return canal ? `/api/fv2/importacoes-canal?${qs({ competencia: undefined, canal })}` : null;
}
const contextoDaComparacao = () => ({ comparacao: estado.compFonte?.dados ?? null, comparacaoErro: estado.compFonte?.erro ?? null });
const contextoDasImportacoes = () => ({ importacoes: estado.impCanal?.dados ?? null, importacoesErro: estado.impCanal?.erro ?? null, cobertura: estado.cobFonte?.dados ?? null, coberturaErro: estado.cobFonte?.erro ?? null, cobDia: estado.cobDia ?? null, cobRelatorio: relatorioDaCobertura() });
/** Financeiro 3.0 — relatório cuja cobertura aparece na aba Importações de cada central (escolhível na própria aba). */
const RELATORIOS_DA_COBERTURA = Object.freeze({
  saipos: [["SAIPOS", "SAIPOS_VENDAS"], ["SAIPOS", "SAIPOS_FORMAS_PAGAMENTO"], ["SAIPOS", "SAIPOS_MOVIMENTOS_CAIXA"]],
  swf: [["OUTRO", "SWF_CANAIS"], ["OUTRO", "SWF_PAGAMENTOS"], ["OUTRO", "SWF_ANALISE_FATURAMENTO"], ["OUTRO", "SWF_SANGRIAS"]],
  ifood: [["IFOOD", "IFOOD_CONCILIACAO"]], "noventa-e-nove-food": [["OUTRO", "NOVENTA_E_NOVE_FOOD_RELATORIO"]],
});
function relatorioDaCobertura() {
  const opcoes = RELATORIOS_DA_COBERTURA[estado.rota];
  if (!opcoes) return null;
  const escolhido = estado.filtros[estado.rota]?.cobRelatorio;
  return { opcoes: opcoes.map(([, t]) => t), atual: (opcoes.find(([, t]) => t === escolhido) ?? opcoes[0]) };
}
function consultaDaCobertura() {
  if (!consultaDasImportacoes()) return null;
  const r = relatorioDaCobertura();
  return r ? `/api/fv2/cobertura-importacoes?${qs({ competencia: undefined, fonte: r.atual[0], tipoRelatorio: r.atual[1], periodoInicio: inicioDoMes(estado.competencia), periodoFim: fimDoMes(estado.competencia) })}` : null;
}
/** Contexto do calendário que as telas de canal recebem (só dados do servidor e o dia escolhido). */
const contextoDoCalendario = () => ({
  calendario: estado.calCanal?.dados ?? null, calendarioErro: estado.calCanal?.erro ?? null,
  calDia: estado.calDia && estado.calDia.startsWith(estado.competencia) ? estado.calDia : null,
  ...contextoDaComparacao(),
});

/** Contexto da casca de uma central de fonte (cabeçalho, abas e filtro): só estado da tela, nenhuma consulta. */
const ctxDaFonte = (comExtras = false) => {
  const f = estado.filtros[estado.rota] ?? {};
  return { aba: f.aba, periodo: { inicio: f.inicio, fim: f.fim }, competencia: estado.competencia, ...(comExtras ? { ...contextoDoCalendario(), ...contextoDasImportacoes() } : {}) };
};
/** Falha de uma consulta de fonte que NÃO é de sessão/permissão: fica contida na aba (a casca continua utilizável). */
const erroIsolavel = (r) => r.status !== 401 && r.status !== 403 && !(MODO_PLATAFORMA && ["sem-sessao", "sem-contexto", "negado"].includes(estadoDoErro(r).tipo));

/** Consulta de cada rota: caminho + parâmetros, montados SÓ a partir do estado da tela. */
function consultaDaRota() {
  const f = estado.filtros[estado.rota] ?? {};
  const pagina = estado.pagina[estado.rota] ?? 1;
  switch (estado.rota) {
    case "dre": return `/api/fv2/dre?${qs()}`;
    case "tesouraria": return `/api/fv2/tesouraria?${qs()}`;
    case "fechamento-do-mes": return `/api/fv2/fechamento-do-mes?${qs()}`; // 04/12: painel do fechamento da competência
    case "conciliacao-bancaria": {
      // 04/12: período padrão = o mês da competência escolhida; filtros vêm do formulário da própria tela.
      const ini = f.inicio || inicioDoMes(estado.competencia); const fim = f.fim || fimDoMes(estado.competencia);
      return `/api/fv2/conciliacao-bancaria?${qs({ competencia: undefined, conta: f.conta || undefined, inicio: ini, fim, situacao: f.situacao || undefined, classe: f.classe || undefined, sentido: f.sentido || undefined, favorecido: f.favorecido || undefined, classificacao: f.classificacao || undefined })}`;
    }
    case "entregadores-proprios": return `/api/fv2/entregadores?${qs({ competencia: undefined, semana: f.semana, selecao: f.semana ? undefined : "ULTIMA_FECHADA", mes: f.mes, entregador: f.entregador, situacao: f.situacao })}`;
    case "saipos": {
      // Período da área SAIPOS: o escolhido; senão o mês da competência (até a data-base, se for o mês corrente).
      if (f.competenciaBase !== estado.competencia || !f.inicio || !f.fim) {
        const fimMes = fimDoMes(estado.competencia);
        Object.assign(f, { competenciaBase: estado.competencia, inicio: inicioDoMes(estado.competencia), fim: estado.dataBase && estado.dataBase >= inicioDoMes(estado.competencia) && estado.dataBase < fimMes ? estado.dataBase : fimMes });
        estado.filtros.saipos = f;
      }
      const periodo = { competencia: undefined, periodoInicio: f.inicio, periodoFim: f.fim };
      return f.aba === "fechamento" ? `/api/fv2/fechamento-manual?${qs(periodo)}` : f.aba === "sangrias" ? `/api/fv2/movimentos-caixa?${qs(periodo)}` : `/api/fv2/saipos?${qs(periodo)}`;
    }
    case "operadoras-taxas": {
      // 18/11/2026: período do painel — o escolhido; senão o mês da competência (até a data-base, se for o mês corrente).
      if (f.competenciaBase !== estado.competencia || !f.inicio || !f.fim) {
        const fimMes = fimDoMes(estado.competencia);
        Object.assign(f, { competenciaBase: estado.competencia, inicio: inicioDoMes(estado.competencia), fim: estado.dataBase && estado.dataBase >= inicioDoMes(estado.competencia) && estado.dataBase < fimMes ? estado.dataBase : fimMes });
        estado.filtros["operadoras-taxas"] = f;
      }
      return `/api/fv2/operadoras?${qs({ competencia: undefined, periodoInicio: f.inicio, periodoFim: f.fim })}`;
    }
    case "swf": return f.aba === "sangrias" ? `/api/fv2/sangrias-swf?${qs({ competencia: undefined, periodoInicio: inicioDoMes(estado.competencia), periodoFim: fimDoMes(estado.competencia) })}` : `/api/fv2/conferencia-swf?${qs({ competencia: undefined, mes: estado.competencia })}`;
    case "ifood": case "noventa-e-nove-food": { // período do filtro (dentro da competência): os totais são calculados no servidor
      const dentro = (x) => (typeof x === "string" && x.slice(0, 7) === estado.competencia ? x : undefined);
      return `/api/fv2/canal-plataforma?${qs({ canal: estado.rota === "ifood" ? "IFOOD" : "NOVENTA_E_NOVE_FOOD", periodoInicio: dentro(f.inicio), periodoFim: dentro(f.fim) })}`;
    }
    case "configuracoes": return f.secao === "fontes" ? `/api/fv2/fontes-faturamento?${qs({ competencia: undefined })}` : f.secao === "plano" ? `/api/fv2/configuracoes/plano?${qs({ competencia: undefined })}` : f.secao === "permissoes" ? `/api/fv2/permissoes?${qs({ competencia: undefined })}` : f.secao === "abertura" ? `/api/fv2/abertura?${qs({ competencia: undefined })}` : f.secao === "taxas" ? `/api/fv2/taxas-contratadas?${qs({})}` : `/api/fv2/configuracoes?${qs({ competencia: undefined })}`;
    case "centro-de-importacoes": return `/api/fv2/centro-importacoes?${qs({ competencia: undefined })}`; // 3.0: todas as fontes, sem competência
    case "documentos": return `/api/fv2/documentos?${qs({ competencia: f.soCompetencia ? estado.competencia : "", situacao: f.situacao, pagina, tamanho: 25 })}`;
    case "contas-a-pagar": return `/api/fv2/contas-a-pagar?${qs({ competencia: f.soCompetencia ? estado.competencia : "", situacao: f.situacao, contraparteId: f.contraparteId, categoria: f.categoria, vencimentoDe: f.vencimentoDe, vencimentoAte: f.vencimentoAte, pagina, tamanho: 25 })}`;
    case "contas-a-receber": return `/api/fv2/contas-a-receber?${qs({ competencia: f.soCompetencia ? estado.competencia : "", situacao: f.situacao, tipo: f.tipo, processador: f.processador, pagina, tamanho: 25 })}`;
    case "lancamentos": return `/api/fv2/caixa-e-bancos?${qs({ competencia: undefined, inicio: inicioDoMes(estado.competencia), fim: fimDoMes(estado.competencia), pagina: 1, tamanho: 30 })}`;
    case "caixa-e-bancos": return `/api/fv2/caixa-e-bancos?${qs({ competencia: undefined, inicio: f.inicio || inicioDoMes(estado.competencia), fim: f.fim || fimDoMes(estado.competencia), contaId: f.contaId, pagina, tamanho: 30 })}`;
    case "caixa-fisico": return `/api/fv2/caixa-fisico?${qs({ competencia: undefined, periodoInicio: inicioDoMes(estado.competencia), periodoFim: fimDoMes(estado.competencia) })}`;
    case "calendario": return `/api/fv2/calendario?${qs({ competencia: undefined, mes: estado.competencia })}`;
    case "contas-entre-empresas": return `/api/fv2/interempresas?${qs({ competencia: undefined })}`;
    case "despesas-compartilhadas": return `/api/fv2/despesas-compartilhadas?${qs({ competencia: undefined })}`;
    case "colaboradores": {
      // 2.0 (09/12): consulta PRINCIPAL da visão; as complementares saem em paralelo (consultasDeColaboradores).
      const [endpoint, params] = colab.consultaPrincipalDeColaboradores(f);
      return `/api/fv2/${endpoint}?${qs(params)}`;
    }
    case "conferencias": {
      const secao = ENDPOINT_DA_SECAO[f.secao] ? f.secao : "resumo";
      const extra = { pendencias: { grupo: f.grupo, situacao: f.situacao, pagina, tamanho: 20 }, documentos: { estado: f.estado, pagina, tamanho: 20 }, propostas: { estado: f.estado, pagina, tamanho: 20 }, conciliacoes: { situacao: f.situacao, pagina, tamanho: 20 } }[secao] ?? {};
      return `/api/fv2/${ENDPOINT_DA_SECAO[secao]}?${qs(extra)}`;
    }
    case "vendas-e-recebimentos": {
      const aba = ENDPOINT_DA_ABA[f.aba] ? f.aba : "vendas";
      const comum = { canal: f.canal, forma: ["vendas", "pagamentos"].includes(aba) ? f.forma : undefined, processador: f.processador, pagina, tamanho: 25 };
      const especifico = {
        vendas: { situacao: f.situacao, identificador: f.identificador, valorMinimoCentavos: f.valorMinimoCentavos, valorMaximoCentavos: f.valorMaximoCentavos },
        taxas: { tipoComponente: f.tipoComponente }, recebiveis: { recebimento: f.recebimento }, divergencias: { codigo: f.codigo },
      }[aba] ?? {};
      return `/api/fv2/${ENDPOINT_DA_ABA[aba]}?${qs({ ...comum, ...especifico })}`;
    }
    case "fluxo-de-caixa": {
      const hoje = estado.dataBase ?? inicioDoMes(estado.competencia);
      const [inicio, fim] = f.preset === "30" ? [hoje, somarDias(hoje, 30)] : f.preset === "90" ? [hoje, somarDias(hoje, 90)] : f.preset === "personalizado" && f.inicio && f.fim ? [f.inicio, f.fim] : [inicioDoMes(estado.competencia), fimDoMes(estado.competencia)];
      return `/api/fv2/fluxo-de-caixa?${qs({ competencia: undefined, inicio, fim, granularidade: f.granularidade ?? "SEMANA" })}`;
    }
    default: return `/api/fv2/visao-geral?${qs()}`;
  }
}

/** Contexto das telas de Colaboradores (lista de pessoas da UNIDADE da sessão, complementares e o "hoje" do servidor). */
function ctxColab() {
  return { unidadeNome: nomeUnidade(), permissoes: permissoesDaUnidade(), competencia: estado.competencia, listaBase: estado.colaboradoresBase ?? [], extras: estado.colabExtras ?? {}, hoje: estado.dataBase ?? null };
}
/** Complementares da visão de Colaboradores: [[nome, url]] (a lista de pessoas entra quando ainda não há uma desta unidade). */
function consultasDeColaboradores() {
  if (estado.rota !== "colaboradores") return null;
  const extras = colab.consultasComplementaresDeColaboradores(estado.filtros.colaboradores ?? {}, estado.competencia);
  if (!estado.colaboradoresBase && !extras.resumo) extras.lista = ["colaboradores", {}];
  const itens = Object.entries(extras).map(([nome, [ep, params]]) => [nome, `/api/fv2/${ep}?${qs(params)}`]);
  return itens.length ? itens : null;
}

/** 2.0: troca a visão (e a pessoa) de Colaboradores; o endereço guarda a visão para recarregar ou compartilhar o link. */
function irParaColaboradores(secao, colaborador, origem = null) {
  document.body.classList.remove("cg-aberta");
  const s = colab.normalizarSecao(secao);
  // `origem` = unidade onde a pessoa está cadastrada (empregada por outra empresa); sem ela, a pessoa é desta unidade.
  const { origem: _o, ...resto } = estado.filtros.colaboradores ?? {};
  estado.filtros.colaboradores = { ...resto, secao: s, ...(colaborador ? { colaborador } : {}), ...(colaborador && origem ? { origem } : {}) };
  const f = estado.filtros.colaboradores;
  history.replaceState(null, "", `#/colaboradores?${new URLSearchParams({ secao: s, ...(f.colaborador && ["perfil", "calendario"].includes(s) ? { colaborador: f.colaborador, ...(f.origem ? { origem: f.origem } : {}) } : {}) })}`);
  carregar().then(() => (document.querySelector(`.cx-visoes [data-secao-colab="${s}"]`) ?? document.querySelector(`.cx-areas [aria-current="page"]`))?.focus());
}
/** Consulta SOB DEMANDA de um bloco (ex.: relatório mensal do fornecedor): só leitura; desenha no alvo indicado. */
/** Conferência salarial: o servidor gera o arquivo (mesmos números da tela) e a tela só baixa. Nada é gravado. */
async function exportarConferenciaSalarial(botao) {
  const saida = document.querySelector("[data-exportar-saida]");
  botao.disabled = true; if (saida) saida.textContent = "Gerando o arquivo…";
  const r = await criarConsultor().consultar(`/api/fv2/colaboradores/conferencia-salarial/exportar?${qs({ formato: botao.dataset.exportarConferencia, escopo: botao.dataset.escopo, colaborador: botao.dataset.colaboradorId })}`, cabecalhos());
  botao.disabled = false;
  if (r === null) return;
  if (!r.ok || !r.dados?.arquivoBase64) { if (saida) saida.textContent = r.mensagem || "Não foi possível gerar o arquivo."; return; }
  const bin = atob(r.dados.arquivoBase64); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: r.dados.tipoMime || "application/octet-stream" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: r.dados.nomeArquivo || "conferencia-salarial" });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
  if (saida) saida.textContent = `${r.dados.nomeArquivo} · ${r.dados.colaboradores} colaborador(es)${r.dados.valoresVisiveis ? "" : " · sem valores em reais (permissão sensível)"} · baixado.`;
}

async function carregarBlocoDeColaboradores(botao) {
  const alvo = document.getElementById(botao.dataset.colabAlvo);
  const desenhar2 = colab.BLOCOS_COLABORADORES[botao.dataset.colabBloco];
  if (!alvo || !desenhar2) return;
  const caminho = botao.dataset.colabConsulta;
  if (!/^colaboradores\/[a-z/-]+(\?[\w=&%.-]*)?$/.test(caminho)) return; // só consultas do próprio módulo
  botao.disabled = true; alvo.innerHTML = '<p class="nota">Consultando…</p>';
  const r = await criarConsultor().consultar(`/api/fv2/${caminho}${caminho.includes("?") ? "&" : "?"}${qs({})}`, cabecalhos());
  botao.disabled = false;
  if (r === null) return;
  alvo.innerHTML = r.ok ? desenhar2(r.dados) : `<p class="cx-vazio">${esc(r.mensagem || "Não foi possível consultar.")}</p>`;
}

function desenhar(dados) {
  const f = estado.filtros[estado.rota] ?? {};
  switch (estado.rota) {
    case "dre": return telas.dre(dados, { unidadeNome: nomeUnidade(), aba: estado.filtros.dre?.aba });
    case "tesouraria": return tes.tesouraria(dados, { unidadeNome: nomeUnidade() });
    case "fechamento-do-mes": return fm.fechamentoDoMes(dados, { unidadeNome: nomeUnidade() });
    case "conciliacao-bancaria": estado.cbDados = dados; return cc.desenharPagina(dados, f, appCentral);
    case "entregadores-proprios": return ent.entregadoresProprios(dados, f, { permissoes: permissoesDaUnidade(), unidadeNome: nomeUnidade(), cadastro: estado.cadEnt });
    case "saipos": estado.dadosDaFonte = dados; return can.saipos(dados, estado.filtros.saipos ?? {}, { competencia: estado.competencia, movimentos: estado.filtros.saipos?.aba === "sangrias" ? dados : null, permissoes: permissoesDaUnidade(), ...contextoDoCalendario(), ...contextoDasImportacoes(), abrirProvisorio: estado.filtros.saipos?.foco === "provisorio" });
    case "operadoras-taxas": return can.operadorasTaxas(dados, { permissoes: permissoesDaUnidade(), filtro: estado.filtros["operadoras-taxas"] ?? {} });
    case "swf": if (f.aba !== "sangrias") estado.dadosDaFonte = dados; return can.swf(dados, { permissoes: permissoesDaUnidade(), aba: f.aba, ...contextoDoCalendario(), ...contextoDasImportacoes() });
    case "ifood": case "noventa-e-nove-food": estado.dadosDaFonte = dados; return can.plataforma(dados, { permissoes: permissoesDaUnidade(), aba: f.aba, loja: estado.rota === "ifood" ? f.loja ?? null : null, periodo: { inicio: f.inicio, fim: f.fim }, semSaipos: sistemaDeLoja() === "SWF", ...contextoDoCalendario(), ...contextoDasImportacoes() });
    case "configuracoes": {
      const perm = permissoesDaUnidade();
      const ctx = { unidadeNome: nomeUnidade(), podeConfigurar: perm.includes("financeiro_v2.configurar"), pessoasDemo: estado.pessoasDemo ?? [], permissoes: perm };
      const corpo = f.secao === "plano" ? { plano: dados, configuracoes: estado.configuracoes } : f.secao === "permissoes" ? { permissoes: dados } : dados;
      if (!f.secao || !["plano", "permissoes", "abertura", "taxas", "fontes"].includes(f.secao)) estado.configuracoes = dados;
      if (f.secao === "abertura" && dados?.configuracoes) estado.configuracoes = dados.configuracoes;
      return adm.configuracoes(corpo, f, ctx);
    }
    case "centro-de-importacoes": return cimp.casca(dados);
    case "documentos": return adm.documentos(dados, f);
    case "contas-a-pagar": return tes.contasAPagar(dados, f, { permissoes: permissoesDaUnidade(), contaDaMensagem: estado.contaDaMensagem ?? null });
    case "contas-a-receber": return tes.contasAReceber(dados, f, { permissoes: permissoesDaUnidade(), competencia: estado.competencia });
    case "lancamentos": return tes.lancamentos(dados, f, { permissoes: permissoesDaUnidade() });
    case "caixa-fisico": estado.caixaFisico = dados; return cf.caixaFisico(dados, { selecionado: estado.cfDia?.startsWith(estado.competencia) ? estado.cfDia : null, permissoes: permissoesDaUnidade(), visao: f.visao });
    case "caixa-e-bancos": if (!f.contaId) f.contas = dados.contas.map((c) => ({ id: c.id, nome: c.nome })); return tes.caixaEBancos(dados, f, { permissoes: permissoesDaUnidade() });
    case "calendario": estado.calendario = dados; return tes.calendario(dados, { selecionado: estado.diaSelecionado?.startsWith(dados.mes) ? estado.diaSelecionado : null, ctx: ctxPainel() });
    case "contas-entre-empresas": return ie.interempresas(dados, { unidadeNome: nomeUnidade(), permissoes: permissoesDaUnidade() });
    case "colaboradores": if (Array.isArray(dados?.colaboradores) && dados.colaboradores[0]?.id) estado.colaboradoresBase = dados.colaboradores;
      return colab.colaboradores(dados, f, ctxColab());
    case "despesas-compartilhadas": return dc.despesasCompartilhadas(dados, { unidadeNome: nomeUnidade(), permissoes: permissoesDaUnidade(), competencia: estado.competencia });
    case "fluxo-de-caixa": return tes.fluxoDeCaixa(dados, f);
    case "vendas-e-recebimentos": return ven.vendasERecebimentos(dados, f);
    case "conferencias": return conf.central(dados, f, { competencia: estado.competencia, unidadeNome: nomeUnidade(), permissoes: permissoesDaUnidade() });
    default: return telas.visaoGeral(dados, { unidadeNome: nomeUnidade(), fontes: estado.fontesDaUnidade ?? null });
  }
}

async function carregar() {
  const meuCarregamento = (numeroDoCarregamento += 1);
  const conteudo = $("#conteudo");
  // Sem flash: a tela anterior some ANTES de qualquer consulta; nada de outra competência/unidade/filtro fica visível.
  conteudo.innerHTML = telas.estado("carregando");
  conteudo.setAttribute("aria-busy", "true");
  fecharPainel(false);
  definirDados("carregando");
  // Centrais de fonte: a casca (cabeçalho, abas, filtro) fica de pé enquanto a aba carrega; só o corpo mostra "carregando".
  if (can?.ehFonteDeFaturamento(estado.rota) && estado.unidade && estado.fontesDaUnidade?.unidade === estado.unidade) conteudo.innerHTML = can.cascaCarregando(estado.rota, ctxDaFonte());
  // Etapa da entrada: sem unidade conhecida = identificando; unidade conhecida mas sem as fontes dela = configurando. Nada de menu antes disso.
  if (!estado.unidade) definirBoot(BOOT.IDENTIFICANDO);
  else if (estado.fontesDaUnidade?.unidade !== estado.unidade) definirBoot(BOOT.CONFIGURANDO);
  else definirBoot(BOOT.CARREGANDO);
  // PLATAFORMA: a unidade é SEMPRE a da sessão (o servidor ignora a que vier daqui). Então a consulta da tela não precisa esperar a sessão:
  // sai JUNTO com ela. Só é aproveitada se a competência que a sessão escolher for a mesma que se supôs (mês de hoje); senão é descartada e refeita.
  let adiantada = null;
  if (MODO_PLATAFORMA && !estado.unidade && !estado.competenciaDaSessao && estado.rota !== "mova") {
    const original = estado.competencia;
    estado.competencia = mesDeHojeEmSaoPaulo();
    const url = consultaDaRota();
    adiantada = { competencia: estado.competencia, url, promessa: consultorAdiantado.consultar(url, cabecalhos()) };
    estado.competencia = original;
  }
  // As fontes também só dependem da sessão da plataforma (a unidade é a dela): saem JUNTO com a sessão, em paralelo.
  const urlDasFontes = () => `/api/fv2/fontes-faturamento?${qs({ competencia: undefined })}`;
  let fontesAdiantadas = null;
  if (MODO_PLATAFORMA && !estado.unidade) fontesAdiantadas = consultorFontes.consultar(urlDasFontes(), cabecalhos());
  if (!estado.unidade) {
    const s = await consultor.consultar("/api/fv2/sessao", cabecalhos());
    if (!s) return;
    // 08B: na homologação full stack, sem sessão autenticada o servidor pede login (nunca há perfil escolhido pelo cliente).
    if (!s.ok && s.erro === "LOGIN_EXIGIDO") { window.location.assign("/entrar"); return; }
    if (!s.ok) {
      if (ehSessaoExpirada(s)) { sessaoExpirada(s); return; }
      definirBoot(BOOT.ERRO); definirDados("erro");
      conteudo.innerHTML = mensagemDeErro(s); conteudo.removeAttribute("aria-busy"); return;
    }
    if (s.dados.modo === "HOMOLOGACAO") modoHomologacao(s.dados.usuario);
    if (s.dados.modo === "PLATAFORMA") modoPlataforma(s.dados);
    estado.unidades = s.dados.unidades;
    estado.dataBase = s.dados.dataBase ?? null;
    estado.csrf = s.dados.csrf ?? null;
    estado.escritaHabilitada = s.dados.escritaHabilitada === true;
    estado.pessoasDemo = s.dados.pessoasDemo ?? [];
    estado.pessoas = null;
    estado.unidade = s.dados.unidades[0]?.id ?? null;
    preencherUnidades();
    const nomeNoTopo = $("#topo-unidade"); if (nomeNoTopo) nomeNoTopo.textContent = nomeUnidade();
    if (!estado.unidade) { conteudo.innerHTML = telas.estado("negado", "Nenhuma unidade liberada para o Crescer Com Delivery Financeiro."); conteudo.removeAttribute("aria-busy"); return; }
  }
  if (await carregarFontes(meuCarregamento, fontesAdiantadas, urlDasFontes)) return; // erro, sessão vencida ou a rota mudou (SAIPOS ↔ SWF)
  contarPendentesDoMova();
  if (estado.rota === "mova") { await abrirMova(meuCarregamento, conteudo); return; }
  const urlDoCalendario = consultaDoCalendario();
  const doCalendario = urlDoCalendario ? consultorCalendario.consultar(urlDoCalendario, cabecalhos()) : null;
  const urlDaComparacao = consultaDaComparacao();
  const daComparacao = urlDaComparacao ? consultorComparacao.consultar(urlDaComparacao, cabecalhos()) : null;
  const urlDasImportacoes = consultaDasImportacoes();
  const dasImportacoes = urlDasImportacoes ? consultorImportacoes.consultar(urlDasImportacoes, cabecalhos()) : null;
  const urlDaCobertura = consultaDaCobertura();
  const daCobertura = urlDaCobertura ? consultorCobertura.consultar(urlDaCobertura, cabecalhos()) : null;
  const urlsDoCadastro = consultasDoCadastro();
  const doCadastro = urlsDoCadastro ? Promise.all([consultorCadastro.consultar(urlsDoCadastro[0], cabecalhos()), consultorOficiais.consultar(urlsDoCadastro[1], cabecalhos()), consultorNotificacoes.consultar(urlsDoCadastro[2], cabecalhos())]) : null;
  const urlsColab = consultasDeColaboradores();
  const doColab = urlsColab ? Promise.all(urlsColab.map(([n, u]) => consultorColab(n).consultar(u, cabecalhos()).then((x) => [n, x]))) : null;
  const urlDaRota = consultaDaRota();
  const modulosDaTela = garantir(...(MODULOS_DA_ROTA[estado.rota] ?? [])); // em paralelo com a consulta
  let r;
  if (adiantada && semUnidade(adiantada.url) === semUnidade(urlDaRota)) {
    r = await adiantada.promessa;
    if (meuCarregamento !== numeroDoCarregamento) return; // outra navegação mais nova já começou
    if (r === null) r = await consultor.consultar(urlDaRota, cabecalhos());
  } else {
    r = await consultor.consultar(urlDaRota, cabecalhos());
  }
  if (r === null) return; // resposta obsoleta: outra consulta mais nova já está em andamento
  conteudo.removeAttribute("aria-busy");
  if (!r.ok) {
    if (ehSessaoExpirada(r)) { sessaoExpirada(r); return; }
    definirBoot(BOOT.PRONTO); definirDados("erro"); // a unidade e o menu estão certos; só esta consulta falhou
    await modulosDaTela.catch(() => {}); // a casca precisa do módulo das telas (pode ainda estar chegando)
    if (can?.ehFonteDeFaturamento(estado.rota) && erroIsolavel(r)) {
      // Falha isolada: cabeçalho, filtros e abas continuam; o que as outras consultas trouxeram é preservado; só esta aba mostra o erro.
      estado.calCanal = null; estado.impCanal = null; estado.compFonte = null;
      if (daComparacao) { const rp = await daComparacao; if (rp === null) return; estado.compFonte = rp.ok ? { dados: rp.dados } : { erro: rp.mensagem || "Não foi possível calcular a comparação com outros períodos." }; }
      if (dasImportacoes) { const ri = await dasImportacoes; if (ri === null) return; estado.impCanal = ri.ok ? { dados: ri.dados } : { erro: ri.mensagem || "Não foi possível carregar as importações deste canal." }; }
      if (doCalendario) { const rc = await doCalendario; if (rc === null) return; estado.calCanal = rc.ok ? { dados: rc.dados } : { erro: rc.mensagem || "Não foi possível carregar o calendário deste canal." }; }
      if (meuCarregamento !== numeroDoCarregamento) return;
      conteudo.innerHTML = can.cascaDaFonte(estado.rota, ctxDaFonte(true), mensagemDeErro(r, { compacto: true }));
      return;
    }
    if (estado.rota === "colaboradores") {
      // 2.0: a casca (áreas e visões) fica de pé; só o corpo explica a falha — a navegação nunca some.
      conteudo.innerHTML = colab.colaboradoresComErro(estado.filtros.colaboradores ?? {}, ctxColab(), mensagemDeErro(r, { compacto: true }));
      colab.ligarColaboradores(conteudo);
      return;
    }
    conteudo.innerHTML = mensagemDeErro(r);
    return;
  }
  estado.calCanal = null;
  estado.impCanal = null;
  estado.compFonte = null;
  estado.cadEnt = null;
  if (daComparacao) { const rp = await daComparacao; if (rp === null) return; estado.compFonte = rp.ok ? { dados: rp.dados } : { erro: rp.mensagem || "Não foi possível calcular a comparação com outros períodos." }; }
  if (doCadastro) {
    const [rc, ro, rn] = await doCadastro;
    if (rc === null || ro === null || rn === null) return;
    // Sem a lista do servidor, a tela usa os entregadores que já vieram na consulta da semana (nunca some ninguém).
    estado.cadEnt = rc.ok ? { dados: rc.dados, oficiais: ro.ok ? ro.dados : null, notificacoes: rn.ok ? rn.dados : null }
      : { erro: rc.status === 503 ? "O MOVA não está ativo agora." : rc.mensagem || "Não foi possível consultar os contatos no MOVA.", oficiais: ro.ok ? ro.dados : null };
  }
  if (dasImportacoes) {
    const ri = await dasImportacoes;
    if (ri === null) return;
    estado.impCanal = ri.ok ? { dados: ri.dados } : { erro: ri.mensagem || "Não foi possível carregar as importações deste canal." };
  }
  estado.cobFonte = null;
  if (daCobertura) {
    const rc = await daCobertura;
    if (rc === null) return;
    estado.cobFonte = rc.ok ? { dados: rc.dados } : { erro: rc.mensagem || "Não foi possível carregar a cobertura das importações." };
  }
  if (doCalendario) {
    const rc = await doCalendario;
    if (rc === null) return; // outro calendário mais novo já foi pedido
    estado.calCanal = rc.ok ? { dados: rc.dados } : { erro: rc.mensagem || "Não foi possível carregar o calendário deste canal." };
  }
  try { await modulosDaTela; } catch {
    definirBoot(BOOT.PRONTO); definirDados("erro");
    conteudo.innerHTML = telas.estado("rede", "Não foi possível baixar esta tela. Confira a conexão e tente de novo; nada foi alterado.");
    return;
  }
  estado.colabExtras = {};
  if (doColab) {
    const rs = await doColab;
    if (rs.some(([, x]) => x === null)) return; // outra navegação mais nova já começou
    estado.colabExtras = Object.fromEntries(rs.map(([n, x]) => [n, x.ok ? { dados: x.dados } : { erro: x.mensagem || "não foi possível carregar" }]));
    const lista = estado.colabExtras.lista?.dados?.colaboradores ?? estado.colabExtras.resumo?.dados?.colaboradores;
    if (Array.isArray(lista)) estado.colaboradoresBase = lista;
  }
  if (meuCarregamento !== numeroDoCarregamento) return;
  conteudo.innerHTML = desenhar(r.dados);
  if (estado.rota === "colaboradores") {
    colab.ligarColaboradores(conteudo);
    const apiColab = {
      enviar: (url, corpo) => enviar(url, { ...corpo, confirmar: true, unidade: estado.unidade }, { ...cabecalhos(), "x-fv2-csrf": estado.csrf ?? "" }),
      recarregar: () => { invalidarCache(); carregar(); },
      filtrar: (secao, obj) => { estado.filtros.colaboradores = { ...(estado.filtros.colaboradores ?? {}), secao, ...obj }; invalidarCache(); carregar(); },
    };
    ligarAcompanhamento(conteudo, apiColab);
    ligarEscalas(conteudo, {
      arquivoEmBase64,
      enviar: (url, corpo) => enviar(url, { ...corpo, confirmar: true, unidade: estado.unidade }, { ...cabecalhos(), "x-fv2-csrf": estado.csrf ?? "" }),
      recarregar: () => { invalidarCache(); carregar(); },
      mudarFiltro: (chave, valor) => { estado.filtros.colaboradores = { ...(estado.filtros.colaboradores ?? {}), secao: "escalas", [chave]: valor }; history.replaceState(null, "", `#/colaboradores?${new URLSearchParams({ secao: "escalas", ...(valor ? { [chave]: valor } : {}) })}`); invalidarCache(); carregar(); },
    });
  }
  aquecerModulos();
  definirDados("disponivel");
  definirBoot(BOOT.PRONTO);
  aplicarPesos(conteudo);
  montarCentroDeImportacao();
  montarCentroUnificado(r.dados);
  carregarEvolucao(meuCarregamento, conteudo);
  ligarDeducoesPorLoja(meuCarregamento, conteudo);
  carregarFaturamentoDiario(meuCarregamento, conteudo);
  if (revisarAoCarregar && estado.rota === "conferencias") {
    // Ligação de outra tela (ex.: Caixa e Bancos → crédito não identificado): abre a pendência; se não existir, o painel diz.
    const chave = revisarAoCarregar;
    revisarAoCarregar = null;
    abrirDetalhe(`pendencia:${chave}`, conteudo);
  }
}

// ------------------------------------------------------------------ evolução mensal (rodada final, 03/12)
/** Visão Geral e DRE: os meses anteriores chegam DEPOIS da tela (não atrasam o mês atual). Falha = aviso no próprio bloco. */
async function carregarEvolucao(meuCarregamento, conteudo) {
  const alvos = [...conteudo.querySelectorAll("[data-evolucao-alvo]")];
  if (!alvos.length) return;
  const r = await consultorEvolucao.consultar(`/api/fv2/evolucao?${qs({ meses: 6 })}`, cabecalhos());
  if (r === null || meuCarregamento !== numeroDoCarregamento) return;
  for (const alvo of alvos) {
    if (!r.ok) { alvo.innerHTML = `<p class="nota">${esc(r.mensagem || "Não foi possível carregar os meses anteriores.")} O mês atual acima não é afetado.</p>`; continue; }
    const tipo = alvo.dataset.evolucaoAlvo;
    alvo.innerHTML = tipo === "comparativo" ? evo.comparativoMensal(r.dados) : tipo === "grafico" ? evo.graficoEvolucao(r.dados) : `${evo.graficoEvolucao(r.dados)}${evo.comparativoComAnterior(r.dados)}`;
  }
}

// ------------------------------------------------------------------ deduções do iFood por loja (05/12)
/** DRE: o iFood das deduções abre por loja; a consulta (pesada) só acontece quando o operador abre, uma vez por tela. */
function ligarDeducoesPorLoja(meuCarregamento, conteudo) {
  for (const det of conteudo.querySelectorAll("[data-deducoes-ifood]")) {
    det.addEventListener("toggle", async () => {
      if (!det.open || det.dataset.carregado) return;
      det.dataset.carregado = "1";
      const alvo = det.querySelector("[data-deducoes-ifood-lojas]");
      alvo.innerHTML = '<p class="nota">Carregando as lojas do iFood…</p>';
      const r = await consultorDeducoes.consultar(`/api/fv2/deducoes-ifood-por-loja?${qs()}`, cabecalhos());
      if (r === null || meuCarregamento !== numeroDoCarregamento) return;
      if (!r.ok) { delete det.dataset.carregado; alvo.innerHTML = `<p class="nota">${esc(r.mensagem || "Não foi possível carregar as lojas agora.")} Feche e abra de novo para tentar outra vez; a DRE acima não é afetada.</p>`; return; }
      alvo.innerHTML = ded.deducoesIfoodPorLoja(r.dados);
    });
  }
}

// ------------------------------------------------------------------ faturamento diário (04/12)
/** Visão Geral: o bruto do dia por canal e o calendário do mês. Trocar de dia não recarrega a tela; outro mês = uma consulta (guardada). */
const fdMeses = new Map();
aoInvalidarCache(() => fdMeses.clear()); // 06/12: nome de loja salvo ou relatório aplicado → a Visão Geral relê o mês
let fdDia = null;
const consultorFd = criarConsultor();
async function mesDoFaturamento(mes) {
  const chave = `${estado.unidade ?? ""}|${mes}`;
  if (fdMeses.has(chave)) return fdMeses.get(chave);
  const r = await consultorFd.consultar(`/api/fv2/faturamento-diario?${qs({ competencia: undefined, mes })}`, cabecalhos());
  if (r?.ok) fdMeses.set(chave, r.dados);
  return r;
}
function desenharFaturamentoDiario(conteudo, fd, dia) {
  const alvo = conteudo.querySelector("[data-faturamento-diario]");
  const cal = conteudo.querySelector("[data-faturamento-diario-cal]");
  if (!alvo) return;
  alvo.innerHTML = `${fdia.blocoDoDia(fd, dia)}${fdia.fontesDosCanais(fd)}`;
  if (cal) cal.innerHTML = fdia.calendarioDoMes(fd, dia);
  aplicarPesos(alvo);
}
async function irParaDiaDoFaturamento(conteudo, dia, meuCarregamento = numeroDoCarregamento) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia ?? "")) return;
  const r = await mesDoFaturamento(dia.slice(0, 7));
  if (meuCarregamento !== numeroDoCarregamento) return;
  const fd = r?.ok ? r.dados : fdMeses.get(`${estado.unidade ?? ""}|${dia.slice(0, 7)}`) ?? r;
  if (!fd || r?.ok === false) {
    const alvo = conteudo.querySelector("[data-faturamento-diario]");
    if (alvo) alvo.innerHTML = `<div class="card-topo"><h2 id="t-fd">Faturamento do dia</h2></div><p class="nota">${esc(r?.mensagem || "Não foi possível carregar o faturamento diário.")} O restante da Visão Geral não é afetado.</p>`;
    return;
  }
  fdDia = dia;
  desenharFaturamentoDiario(conteudo, fd, dia);
}
async function carregarFaturamentoDiario(meuCarregamento, conteudo) {
  const alvo = conteudo.querySelector("[data-faturamento-diario]");
  if (!alvo) return;
  const secoes = [alvo, conteudo.querySelector("[data-faturamento-diario-cal]")].filter(Boolean);
  for (const s of secoes) {
    s.addEventListener("click", (e) => { const b = e.target.closest("[data-fd-dia]"); if (b && !b.disabled) irParaDiaDoFaturamento(conteudo, b.dataset.fdDia); });
    s.addEventListener("change", (e) => { if (e.target.matches("[data-fd-escolher]")) irParaDiaDoFaturamento(conteudo, e.target.value); });
  }
  const mes = estado.competencia;
  const r = await mesDoFaturamento(mes);
  if (r === null || meuCarregamento !== numeroDoCarregamento) return;
  if (!r?.ok && !fdMeses.has(`${estado.unidade ?? ""}|${mes}`)) { await irParaDiaDoFaturamento(conteudo, `${mes}-01`, meuCarregamento); return; }
  const fd = fdMeses.get(`${estado.unidade ?? ""}|${mes}`);
  const dia = fdDia && fdDia.slice(0, 7) === mes ? fdDia : fdia.diaInicial(fd);
  if (dia) { fdDia = dia; desenharFaturamentoDiario(conteudo, fd, dia); }
}

// ------------------------------------------------------------------ MOVA (28/11)
let instanciaMova = null;
const sessaoDoMova = () => ({ permissoes: permissoesDaUnidade(), escritaHabilitada: estado.escritaHabilitada === true, unidadeNome: nomeUnidade(), unidadeId: estado.unidade });
const lerMova = (url) => lerJson(url, cabecalhos());
const enviarMova = (url, corpo) => enviar(url, corpo, { ...cabecalhos(), "x-fv2-csrf": estado.csrf ?? "" });
/** Monta a seção do MOVA no conteúdo (mesma sessão, unidade e permissões; nada simulado). */
async function abrirMova(meuCarregamento, conteudo) {
  try { await garantir("mova"); } catch {
    definirBoot(BOOT.PRONTO); definirDados("erro");
    conteudo.innerHTML = telas.estado("rede", "Não foi possível baixar esta tela. Confira a conexão e tente de novo; nada foi alterado.");
    return;
  }
  if (meuCarregamento !== numeroDoCarregamento) return;
  conteudo.removeAttribute("aria-busy");
  if (!permissoesDaUnidade().includes("financeiro_v2.ver") && MODO_PLATAFORMA) {
    definirBoot(BOOT.PRONTO); definirDados("erro");
    conteudo.innerHTML = telas.estado("negado", "Você não tem permissão para ver o MOVA nesta unidade.");
    return;
  }
  instanciaMova = mova.montarMova(conteudo, { secao: estado.movaSecao, ler: lerMova, enviar: enviarMova, sessao: sessaoDoMova() });
  definirDados("disponivel");
  definirBoot(BOOT.PRONTO);
  aquecerModulos();
}
/** Contador do menu (propostas aguardando revisão): uma leitura por unidade, fora da tela do MOVA também. */
let contadorDoMovaDa = null;
function contarPendentesDoMova() {
  if (contadorDoMovaDa === estado.unidade || !estado.unidade) return;
  if (MODO_PLATAFORMA && !permissoesDaUnidade().includes("financeiro_v2.ver")) return;
  contadorDoMovaDa = estado.unidade;
  lerMova("/api/fv2/mova/caixa").then((r) => {
    if (!r.ok || contadorDoMovaDa !== estado.unidade) return;
    const n = (r.dados?.itens ?? []).filter((i) => i.proposta?.estado === "AGUARDANDO_REVISAO").length;
    for (const c of document.querySelectorAll("[data-mova-contador]")) { c.textContent = String(n); c.hidden = n === 0; }
  });
}

/**
 * Doc 54 — o menu mostra o sistema de loja DA unidade (SAIPOS ou SWF) e só as plataformas que ela usa. Uma consulta por unidade.
 * Falha NUNCA vira "SAIPOS por padrão": sem as fontes, o menu não é montado e a tela mostra o erro (ou a sessão vencida).
 * Quem abrir a área do sistema que a unidade não usa é levado para a do sistema dela (o servidor recusa os arquivos de todo jeito).
 * @returns {Promise<boolean>} true = o carregamento deve parar aqui (erro, sessão vencida, obsoleto ou rota trocada)
 */
async function carregarFontes(meuCarregamento, adiantadas, urlDasFontes) {
  if (estado.fontesDaUnidade?.unidade !== estado.unidade) {
    const r = await (adiantadas ?? consultorFontes.consultar(urlDasFontes(), cabecalhos()));
    if (r === null || meuCarregamento !== numeroDoCarregamento) return true;
    if (!r.ok) {
      if (ehSessaoExpirada(r)) { sessaoExpirada(r); return true; }
      definirBoot(BOOT.ERRO); definirDados("erro");
      const conteudo = $("#conteudo");
      conteudo.innerHTML = mensagemDeErro(r);
      conteudo.removeAttribute("aria-busy");
      return true;
    }
    estado.fontesDaUnidade = { unidade: estado.unidade, ...r.dados };
  }
  aplicarFontes(estado.fontesDaUnidade);
  definirBoot(BOOT.CARREGANDO);
  const sistema = estado.fontesDaUnidade.sistemaDeLoja;
  const destino = sistema === "SWF" && estado.rota === "saipos" ? "swf" : sistema !== "SWF" && estado.rota === "swf" ? "saipos" : null;
  if (!destino) return false;
  window.location.hash = `#/${destino}`;
  return true;
}

function preencherUnidades() {
  const sel = $("#filtro-unidade");
  sel.innerHTML = estado.unidades.map((u) => `<option value="${esc(u.id)}">${esc(u.nome)}</option>`).join("");
  sel.value = estado.unidade ?? "";
}

async function abrirNoPainel(url, desenhar, origem) {
  const painel = $("#painel");
  // Navegar de um detalhe para outro (venda → recebível) troca o conteúdo do painel; ao fechar, o foco volta para o
  // ponto da TELA de onde o primeiro detalhe foi aberto (o botão dentro do painel deixa de existir).
  if (!painel.contains(origem) || !focoAntesDoPainel) focoAntesDoPainel = origem;
  const alvo = painel.querySelector(".painel-conteudo");
  painel.hidden = false;
  alvo.innerHTML = telas.estado("carregando", "", { compacto: true });
  alvo.focus();
  const r = await consultorPainel.consultar(url, cabecalhos());
  if (r === null) return;
  try { await garantirTodos(); } catch { alvo.innerHTML = telas.estado("rede", "Não foi possível baixar este detalhe. Confira a conexão e tente de novo.", { compacto: true }); return; }
  if (!r.ok && ehSessaoExpirada(r)) { sessaoExpirada(r); return; }
  alvo.innerHTML = r.ok ? desenhar(r.dados) : `<div class="painel-cabeca"><span></span><button type="button" class="botao-fechar" data-fechar-painel aria-label="Fechar">×</button></div>${mensagemDeErro(r, { compacto: true })}`;
  painel.querySelector("[data-fechar-painel]")?.focus();
}
const abrirPainel = (codigo, origem) => abrirNoPainel(`/api/fv2/composicao?${qs({ codigo })}`, (d) => telas.composicao(d, { unidadeNome: nomeUnidade() }), origem);
const ctxPainel = () => ({ permissoes: permissoesDaUnidade(), competencia: estado.competencia }); const appCentral = { estado, contexto: () => ({ permissoes: permissoesDaUnidade(), unidadeNome: nomeUnidade() }), rerender: () => { const c = $("#conteudo"); if (c && estado.cbDados && estado.rota === "conciliacao-bancaria") c.innerHTML = cc.desenharPagina(estado.cbDados, estado.filtros["conciliacao-bancaria"] ?? {}, appCentral); }, recarregar: () => { invalidarCache(); carregar(); }, guardar: guardarPreferencia, preferencia: lerPreferencia };
const DETALHES = {
  pagar: ["conta-a-pagar", (d) => tes.detalheAPagar(d, ctxPainel())], receber: ["conta-a-receber", (d) => tes.detalheAReceber(d)],
  venda: ["venda", (d) => ven.detalheDaVenda(d)], recebimento: ["recebimento", (d) => ven.detalheDoRecebimento(d)],
  "documento-cofre": ["documento", (d) => adm.detalheDocumentoCofre(d)],
  documento: ["conferencias/documento", (d) => conf.detalheDocumento(d, ctxPainel())], proposta: ["conferencias/proposta", (d) => conf.detalheProposta(d, ctxPainel())],
  correspondencia: ["conferencias/correspondencia", (d) => conf.detalheCorrespondencia(d, ctxPainel())],
  "cb-linha": ["conciliacao-bancaria/linha", (d) => `<div class="${d.recursos?.inteligente && d.recursos?.escritas === false ? "cb-somente-leitura" : "cb-escrita"}">${cb.detalheDaLinha(d, { ...ctxPainel(), assistente: cc.assistenteDaLinha, cabecaAssistente: cc.cabecaDoAssistente, rodape: cc.rodapeDoAssistente, contaNome: estado.cbDados?.conta?.nome, posicao: cb.posicaoNaFila(estado.cbDados, estado.filtros[estado.rota]?.ordem, d.linha?.propostaId) })}</div>`],
};
/** 08C — reclassificação: "reclassificacao:<lançamento>[|<categoria da prévia>]" e "reclassificacao-mov:<movimentação>". */
const DETALHE_RECLASSIFICACAO = (d) => conf.detalheReclassificacao(d);
/** URL e desenho do detalhe. A chave é "tipo:resto" — o resto pode conter ":" (chave de pendência). */
function detalheDe(chave) {
  const i = chave.indexOf(":");
  const [tipo, id] = [chave.slice(0, i), chave.slice(i + 1)];
  if (tipo === "pendencia") return [`/api/fv2/conferencias/pendencia?${qs({ chave: id })}`, (d) => conf.detalhePendencia(d, { pessoas: estado.pessoas ?? [], competencia: estado.competencia, permissoes: permissoesDaUnidade() })];
  if (tipo === "categoria") return [`/api/fv2/configuracoes/categoria?${qs({ competencia: undefined, codigo: id })}`, (d) => adm.detalheCategoria(d, { podeConfigurar: permissoesDaUnidade().includes("financeiro_v2.configurar") })];
  if (tipo === "reclassificacao") { const [lanc, categoria] = id.split("|"); return [`/api/fv2/reclassificacao?${qs({ competencia: undefined, id: lanc, categoria })}`, DETALHE_RECLASSIFICACAO]; }
  if (tipo === "reclassificacao-mov") return [`/api/fv2/reclassificacao?${qs({ competencia: undefined, movimentacao: id })}`, DETALHE_RECLASSIFICACAO];
  // 08E: prévia do vínculo de uma saída do extrato com a conta — "vinculo:<conta>|<saída>".
  // Baixa agrupada: "agrupada:<conta,conta,...>[|<saída>]" (prévia; só a ação confirma) e "pagamento:<saída>" (composição e reversão).
  if (tipo === "agrupada") { const [obrigacoes, movimentacao] = id.split("|"); return [`/api/fv2/baixa-agrupada?${qs({ competencia: undefined, obrigacoes, movimentacao })}`, (d) => tes.detalheBaixaAgrupada(d, ctxPainel())]; }
  // 04/12: lote de comprovadas da Central de Conciliação — "cb-lote:<conta>|<início>|<fim>" (prévia revalidada; só a ação grava).
  if (tipo === "cb-lote") { const [conta, inicio, fim] = id.split("|"); return [`/api/fv2/conciliacao-bancaria/previa-comprovadas?${qs({ competencia: undefined, conta, inicio, fim })}`, (d) => cb.loteDeComprovadas(d, { ...ctxPainel(), escritas: estado.cbDados?.recursos?.escritas })]; }
  if (tipo === "pagamento") return [`/api/fv2/pagamento-agrupado?${qs({ competencia: undefined, movimentacao: id })}`, (d) => { const h = tes.detalhePagamentoAgrupado(d, ctxPainel()); return estado.rota === "conciliacao-bancaria" && estado.cbDados?.recursos?.inteligente && estado.cbDados?.recursos?.escritas === false ? `<div class="cb-somente-leitura">${h}</div>` : h; }];
  if (tipo === "vinculo") { const [obrigacao, movimentacao] = id.split("|"); return [`/api/fv2/vinculo-extrato?${qs({ competencia: undefined, obrigacao, movimentacao })}`, (d) => `<div class="${estado.rota === "conciliacao-bancaria" && estado.cbDados?.recursos?.inteligente && estado.cbDados?.recursos?.escritas === false ? "cb-somente-leitura" : "cb-escrita"}">${tes.detalheVinculoExtrato(d, ctxPainel())}</div>`]; }
  // Fase 05: lançamentos que compõem um card — "card:<canal>|<modalidade>|<bandeira/operadora>|<início>|<fim>".
  if (tipo === "card") { const [canal, modalidade, chave, periodoInicio, periodoFim] = id.split("|"); return [`/api/fv2/vendas/liquido-esperado?${qs({ competencia: undefined, canal, modalidade, chave, periodoInicio, periodoFim })}`, (d) => can.detalheDoCard(d)]; }
  // Fase 11: prévia do demonstrativo oficial do iFood — "demonstrativo:<valores digitados, em query string>" (nada é gravado).
  if (tipo === "demonstrativo") { const params = Object.fromEntries(new URLSearchParams(id)); return [`/api/fv2/previa-demonstrativo-ifood?${qs({ competencia: undefined, ...params })}`, (d) => impCanais.previaDoDemonstrativo(d, { params, podeRegistrar: permissoesDaUnidade().includes("financeiro_v2.registrar") })]; }
  if (tipo === "relatorio-99food") return [`/api/fv2/previa-relatorio-99food?${qs({ competencia: undefined, importacao: id })}`, (d) => impCanais.previaDoRelatorio99Food(d, { podeAplicar: permissoesDaUnidade().includes("financeiro_v2.aplicar"), podeVincular: permissoesDaUnidade().includes("financeiro_v2.configurar"), podeDecidir: permissoesDaUnidade().includes("financeiro_v2.confirmar_importacao") })];
  if (tipo === "conciliacao-ifood") return [`/api/fv2/previa-conciliacao-ifood?${qs({ competencia: undefined, importacao: id })}`, (d) => impCanais.previaDaConciliacaoIfood(d, { podeAplicar: permissoesDaUnidade().includes("financeiro_v2.aplicar"), podeClassificar: permissoesDaUnidade().includes("financeiro_v2.configurar") })];
  if (tipo === "entregador") { const c = id.indexOf("|"); return [`/api/fv2/entregadores/fechamento?${qs({ competencia: undefined, inicio: id.slice(0, c), entregador: id.slice(c + 1) })}`, (d) => { estado.demonstrativo = d; return ent.detalheDoFechamento(d); }]; }
  if (tipo === "entregador-pessoa") return [`/api/fv2/entregadores/pessoa?${qs({ competencia: undefined, entregador: id })}`, (d) => ent.detalheDoEntregador(d)];
  if (tipo === "importar") return [`/api/fv2/conferencias/catalogo?${qs({ competencia: undefined })}`, (d) => conf.escolherArquivo(d)];
  const [rota, desenho] = DETALHES[tipo] ?? DETALHES.receber;
  return [`/api/fv2/${rota}?${qs({ competencia: undefined, id })}`, desenho];
}
async function abrirDetalhe(chave, origem) {
  // Linha aberta na Central: lembrada com a chave do conjunto (conta + período) e a posição, para a "Próxima pendência".
  if (chave.startsWith("cb-linha:") && estado.cbDados) {
    const id = chave.slice("cb-linha:".length);
    estado.cbAtual = { id, chave: cb.chaveDoConjunto(estado.cbDados), indice: cb.indiceNaLista(estado.cbDados, estado.filtros[estado.rota]?.ordem, id) };
  }
  // Pendência: a lista de pessoas com acesso (para escolher responsável) vem do servidor, uma vez por unidade.
  if (chave.startsWith("pendencia:") && estado.pessoas === null) {
    const r = await consultorPainel.consultar(`/api/fv2/pessoas?${qs({ competencia: undefined })}`, cabecalhos());
    estado.pessoas = r?.ok ? r.dados.pessoas : [];
  }
  const [url, desenho] = detalheDe(chave);
  return abrirNoPainel(url, desenho, origem);
}

/**
 * 06D — arquivo do cofre: pedido com a sessão (cabeçalho), revalidado no servidor. Visualizar: PDF limpo num quadro a
 * partir de um blob (a CSP da página só permite quadro de blob:); baixar: arquivo salvo com nome neutro. Nada de link
 * público: a URL do blob só existe nesta aba e é revogada em seguida.
 */
let urlDoVisualizador = null;
async function arquivoDoDocumento(id, finalidade, origem) {
  const area = document.getElementById("visualizador");
  if (area) area.textContent = "Carregando o arquivo…";
  let r;
  try {
    r = await fetch(`/api/fv2/documentos/arquivo?${qs({ competencia: undefined, id, finalidade })}`, { headers: cabecalhos(), credentials: "same-origin" });
  } catch {
    if (area) area.textContent = "Não foi possível obter o arquivo agora.";
    return;
  }
  if (!r.ok) {
    const corpo = await r.json().catch(() => ({}));
    if (area) area.innerHTML = `<p class="aviso aviso--alerta">${esc(corpo.mensagem ?? "Arquivo indisponível.")}</p>`;
    return;
  }
  const blob = await r.blob();
  if (urlDoVisualizador) URL.revokeObjectURL(urlDoVisualizador);
  urlDoVisualizador = URL.createObjectURL(blob);
  if (finalidade === "visualizar") {
    if (area) area.innerHTML = `<iframe class="quadro-pdf" title="Visualização do documento (somente leitura)" src="${esc(urlDoVisualizador)}"></iframe>`;
    return;
  }
  const a = document.createElement("a");
  a.href = urlDoVisualizador;
  a.download = (r.headers.get("content-disposition") ?? "").match(/filename="([^"]+)"/)?.[1] ?? "documento.bin";
  document.body.appendChild(a);
  a.click();
  a.remove();
  if (area) area.textContent = "Download iniciado.";
  origem?.focus();
}
/** Nota ou comprovante do entregador: o servidor revalida a permissão e confere que o arquivo pertence a este fechamento. */
async function baixarDocumentoDoEntregador(botao) {
  const r = await enviar("/api/fv2/acoes/entregadores/documento/abrir", { inicio: botao.dataset.inicio, entregador: botao.dataset.entregador, documento: botao.dataset.entregadorDoc, confirmar: true, unidade: estado.unidade }, { ...cabecalhos(), "x-fv2-csrf": estado.csrf ?? "" });
  if (!r.ok) { botao.textContent = r.mensagem ?? "Arquivo indisponível"; return; }
  const bytes = Uint8Array.from(atob(r.dados.conteudoBase64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url; a.download = r.dados.nome; document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}
/** Gaveta lateral de um dia da fonte (dados já carregados na tela: nenhuma nova consulta). */
function abrirGavetaDoDia(data, origem) {
  const painel = $("#painel");
  if (!painel.contains(origem) || !focoAntesDoPainel) focoAntesDoPainel = origem;
  painel.querySelector(".painel-conteudo").innerHTML = can.gavetaDiaFonte(estado.dadosDaFonte, data);
  painel.hidden = false;
  painel.querySelector("[data-fechar-painel]")?.focus();
}
function fecharPainel(restaurarFoco = true) {
  const painel = $("#painel");
  if (!painel || painel.hidden) return;
  painel.hidden = true;
  if (restaurarFoco && focoAntesDoPainel?.isConnected) focoAntesDoPainel?.focus(); // volta ao ponto exato de onde o usuário abriu
  // Depois de uma ação gravada no painel, a lista da tela é consultada de novo (nunca fica com dado velho). A lista é
  // redesenhada: o foco volta ao botão equivalente (mesmo destino) ou, se ele não existir mais, ao conteúdo.
  if (recarregarAoFechar) {
    recarregarAoFechar = false;
    const destino = restaurarFoco ? focoAntesDoPainel?.getAttribute?.("data-detalhe") ?? focoAntesDoPainel?.getAttribute?.("data-secao") : null;
    carregar().then(() => {
      if (!restaurarFoco) return;
      const alvo = destino ? [...document.querySelectorAll("#conteudo [data-detalhe], #conteudo [data-secao]")].find((x) => (x.dataset.detalhe ?? x.dataset.secao) === destino) : null;
      (alvo ?? $("#conteudo")).focus();
    });
  }
  focoAntesDoPainel = null;
}

/**
 * Executa uma AÇÃO da demonstração (formulário `data-acao`): exige a caixa de confirmação, envia o token CSRF e mostra o
 * resultado real. Botão desabilitado durante o envio (sem confirmação duplicada por clique repetido).
 */
/** 30/11 — Centro de Importação compartilhado (SAIPOS, SWF, iFood, 99Food): módulo baixado só quando a aba de importações está na tela. */
async function montarCentroDeImportacao() {
  const dados = estado.impCanal?.dados;
  if (!dados || !conteudo.querySelector("[data-centro-importacao]")) return;
  try {
    const m = await import("./centroImportacao.js");
    m.montarCentro(conteudo, {
      dados, competencia: estado.competencia, unidade: () => estado.unidade,
      // 04/12: área de UMA loja do iFood → o servidor confere a loja pelo conteúdo do arquivo; nomes para mostrar a loja identificada.
      lojaIfood: estado.rota === "ifood" ? estado.filtros.ifood?.loja ?? null : null,
      nomesLojasIfood: Object.fromEntries((estado.rota === "ifood" ? estado.dadosDaFonte?.lojas ?? [] : []).filter((l) => l.loja).map((l) => [l.loja, l.nome ?? l.loja])), cabecalhos, csrf: () => estado.csrf, enviar, lerJson,
      urlConsulta: (caminho, params = {}) => `${caminho}?${qs({ ...params })}`, arquivoEmBase64, ehSessaoExpirada, sessaoExpirada,
      recarregar: () => { invalidarCache(); carregar(); }, armazenamento: window.sessionStorage,
    });
  } catch { const a = conteudo.querySelector("[data-centro-importacao] [data-resultado]"); if (a) a.textContent = "Não foi possível carregar o Centro de Importação agora. Confira a conexão e recarregue a tela; nada foi enviado."; }
}
/** Centro de Importações 3.0 — uma área para todas as fontes (controlador baixado só nesta tela). */
async function montarCentroUnificado(dados) {
  if (estado.rota !== "centro-de-importacoes" || !conteudo.querySelector("[data-centro-unificado]")) return;
  try {
    const m = await import("./centroUnificado.js");
    m.montarCentroUnificado(conteudo, {
      dados, unidade: () => estado.unidade, cabecalhos, csrf: () => estado.csrf, enviar, lerJson,
      urlConsulta: (caminho, params = {}) => `${caminho}?${qs({ ...params })}`, arquivoEmBase64, ehSessaoExpirada, sessaoExpirada,
      armazenamento: window.localStorage, nomesLojas: dados?.nomesDasLojas ?? {}, janela: window,
    });
  } catch { const a = conteudo.querySelector("[data-centro-unificado] [data-resultado]"); if (a) a.textContent = "Não foi possível carregar o Centro de Importações agora. Confira a conexão e recarregue; nada foi enviado."; }
}
/** 08D: arquivo → base64 (o servidor decodifica; o núcleo confere formato, tamanho e conteúdo). */
const LIMITE_DE_EVIDENCIA = 10 * 1024 * 1024;
async function arquivoEmBase64(arquivo) {
  const bytes = new Uint8Array(await arquivo.arrayBuffer());
  let binario = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binario += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binario);
}
/** Quadro da conferência da nota, logo depois do anexo. Fecha no X, no botão, clicando fora do quadro ou com Esc. */
async function mostrarQuadroDaConferencia(fechamento) {
  try { await garantir("ent"); } catch { return; } // sem o módulo, a ficha recarregada já mostra a situação
  const html = ent.quadroDaConferencia(fechamento);
  if (!html) return;
  document.querySelector("dialog.conf-nota")?.remove();
  const d = document.createElement("dialog");
  d.className = "conf-nota";
  d.setAttribute("aria-labelledby", "conf-nota-titulo");
  d.innerHTML = html;
  d.addEventListener("click", (ev) => {
    if (ev.target.closest("[data-fechar-quadro]")) { d.close(); return; }
    const q = d.getBoundingClientRect(); // clique no fundo escurecido (fora da caixa) também fecha
    if (ev.target === d && (ev.clientX < q.left || ev.clientX > q.right || ev.clientY < q.top || ev.clientY > q.bottom)) d.close();
  });
  d.addEventListener("close", () => d.remove());
  document.body.append(d);
  if (typeof d.showModal === "function") d.showModal(); else d.setAttribute("open", "");
  d.querySelector(".conf-nota__rodape .botao")?.focus();
}

async function executarAcao(form) {
  const saida = form.querySelector(".resultado-acao");
  const botao = form.querySelector('button[type="submit"]');
  const entradas = [...new FormData(form).entries()].filter(([, v]) => typeof v === "string");
  // 18/11/2026: grade de taxas (campos "tx|MOD|BANDEIRA" e "tf|MOD|BANDEIRA") vira o texto que o servidor valida.
  const daGrade = (k) => k.startsWith("tx|") || k.startsWith("tf|");
  // Doc 54: competência escolhida por retirada ("comp|<id>") vira "id=AAAA-MM;…" (só as preenchidas).
  const daCompetencia = (k) => k.startsWith("comp|");
  const dados = Object.fromEntries(entradas.filter(([k]) => !daGrade(k) && !daCompetencia(k)));
  const competencias = entradas.filter(([k, v]) => daCompetencia(k) && v).map(([k, v]) => `${k.slice(5)}=${v}`).join(";");
  if (competencias) dados.competencias = competencias;
  // Colaboradores (fase 2): "corr|<chave>" marcados viram as confirmações de correspondência pessoa do documento → cadastro.
  const corr = entradas.filter(([k, v]) => k.startsWith("corr|") && v).map(([k, v]) => ({ chave: k.slice(5), colaboradorId: v }));
  for (const k of Object.keys(dados)) if (k.startsWith("corr|")) delete dados[k];
  if (corr.length) dados.confirmacoes = corr;
  // Caixas de marcar com o mesmo nome (data-multiplo): todos os valores marcados, separados por vírgula.
  for (const nome of new Set([...form.querySelectorAll("[data-multiplo]")].map((x) => x.name))) dados[nome] = new FormData(form).getAll(nome).join(",");
  if (!form.querySelector('[name="confirmar"]')?.checked) { saida.textContent = "Marque a confirmação para continuar."; return; }
  try { await garantir("conf", "can"); } catch { saida.textContent = "Não foi possível baixar a tela de confirmação. Confira a conexão: nada foi enviado."; return; }
  if (form.hasAttribute("data-grade-taxas")) {
    const g = can.textoDaGradeDeTaxas(entradas.filter(([k]) => daGrade(k)));
    if (g.erros.length) { saida.textContent = g.erros.join(" "); return; }
    dados.taxas = g.texto;
  }
  const corpo = { ...dados, confirmar: true, unidade: estado.unidade };
  if (form.hasAttribute("data-reusar-arquivo")) { // confirmação da prévia: o MESMO arquivo (ou texto colado) que gerou a prévia
    if (!estado.arquivoDaPrevia) { saida.textContent = "Gere a prévia de novo: o arquivo não está mais na tela."; return; }
    Object.assign(corpo, estado.arquivoDaPrevia);
  } else if (form.hasAttribute("data-envio-evidencia") && form.hasAttribute("data-arquivo-opcional") && String(dados.texto ?? "").trim() && !form.querySelector('input[type="file"]')?.files?.[0]) {
    // tabela colada no lugar do arquivo
  } else if (form.hasAttribute("data-envio-evidencia")) {
    const arquivo = form.querySelector('input[type="file"]')?.files?.[0];
    if (!arquivo) { saida.textContent = "Escolha um arquivo."; form.querySelector('input[type="file"]')?.focus(); return; }
    if (arquivo.size > LIMITE_DE_EVIDENCIA) { saida.textContent = "Arquivo maior que 10 MiB: nada foi enviado."; return; }
    Object.assign(corpo, { arquivoBase64: await arquivoEmBase64(arquivo), nomeArquivo: arquivo.name, tipoMime: arquivo.type });
  }
  if ("aceitarPendencias" in dados) corpo.aceitarPendencias = true;
  if (estado.rota === "conciliacao-bancaria" && /\/acoes\/obrigacoes\/(vincular-extrato(-agrupado)?|pagar(-agrupado)?|reverter-baixa-agrupada|estornar-baixa)$/.test(form.dataset.acao)) corpo.origem = "central-conciliacao"; // baixa feita de dentro da Central: o servidor aplica o modo somente leitura
  botao.disabled = true;
  saida.dataset.estado = "enviando";
  saida.textContent = "Enviando…";
  const r = await enviar(form.dataset.acao, corpo, { ...cabecalhos(), "x-fv2-csrf": estado.csrf ?? "" });
  if (ehSessaoExpirada(r)) { sessaoExpirada(r); return; } // nada foi gravado; a tela explica e oferece entrar de novo
  saida.innerHTML = conf.resultadoDaAcao(r);
  saida.dataset.estado = r.ok ? "ok" : "erro";
  if (!r.ok) { botao.disabled = false; return; }
  // 10/12: conta da mensagem do MOVA registrada ⇒ o formulário não volta preenchido (nunca um segundo registro igual sem querer).
  if (estado.contaDaMensagem && form.dataset.acao === "/api/fv2/acoes/obrigacoes/registrar") {
    estado.contaDaMensagem = null; esquecerContaDaMensagem(globalThis.sessionStorage);
    history.replaceState(null, "", "#/contas-a-pagar");
  }
  // Fase 3: arquivo gerado no servidor (relatório de eventos) vem em base64 — baixa aqui, sem outra ida ao servidor.
  if (form.hasAttribute("data-baixar-resultado") && r.dados?.arquivoBase64) {
    const bin = atob(r.dados.arquivoBase64); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: r.dados.tipoMime || "application/octet-stream" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: r.dados.nomeArquivo || "relatorio" });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
    saida.textContent = `Versão ${r.dados.versao}${r.dados.repetida ? " (mesmo arquivo da versão já registrada)" : ""} · ${r.dados.linhas} linha(s)${r.dados.pendencias ? ` · ${r.dados.pendencias} pendência(s)` : ""} · baixado.`;
    botao.disabled = false;
    return;
  }
  if (form.dataset.renderizar && colab.PREVIAS[form.dataset.renderizar]) { // prévia de importação/distribuição: desenha abaixo, nada recarrega
    if (corpo.arquivoBase64 || corpo.texto) estado.arquivoDaPrevia = Object.fromEntries(Object.entries({ arquivoBase64: corpo.arquivoBase64, nomeArquivo: corpo.nomeArquivo, texto: corpo.texto }).filter(([, v]) => v));
    const alvo = form.parentElement.querySelector("[data-previa]");
    if (alvo) { alvo.innerHTML = colab.PREVIAS[form.dataset.renderizar](r.dados, { permissoes: permissoesDaUnidade() }); alvo.querySelector("h4")?.setAttribute("tabindex", "-1"); alvo.querySelector("h4")?.focus(); }
    saida.textContent = "Prévia pronta logo abaixo.";
    botao.disabled = false;
    return;
  }
  recarregarAoFechar = true;
  if (r.dados?.leituraDaNota) mostrarQuadroDaConferencia(r.dados);
  const proximo = form.dataset.recarregar ?? "";
  if (proximo === "lista") { recarregarAoFechar = false; carregar(); return; }
  if (proximo === "resultado:documento" && r.dados.importacao?.id) { abrirDetalhe(`documento:${r.dados.importacao.id}`, form); return; }
  if (proximo.includes(":")) abrirDetalhe(proximo, form);
}

// ---- Fase 10: calendário de faturamento dos canais (só apresentação; os dados vêm do servidor)
function selecionarDiaDoCanal(data, botao) {
  const cal = estado.calCanal?.dados;
  if (!cal) return;
  estado.calDia = data;
  for (const b of document.querySelectorAll("[data-cal-dia]")) {
    const ativo = b === botao;
    b.classList.toggle("cal-dia--sel", ativo);
    b.setAttribute("aria-pressed", String(ativo));
    b.tabIndex = ativo ? 0 : -1;
  }
  const alvo = $("#cal-dia-detalhe");
  alvo.innerHTML = calCanais.diaDoCanal(cal.dias.find((d) => d.data === data), cal);
  alvo.scrollIntoView({ block: "nearest" });
}
/** Setas andam pelos dias (←→ um dia, ↑↓ uma semana), Home/End vão ao início/fim da semana. Enter e espaço já abrem o dia (é um botão). */
function navegarNoCalendario(e, atual) {
  const botoes = [...document.querySelectorAll("[data-cal-dia]")];
  const i = botoes.indexOf(atual);
  const passo = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
  let alvo = null;
  if (passo !== undefined) alvo = botoes[i + passo];
  else if (e.key === "Home" || e.key === "End") {
    const col = (new Date(`${atual.dataset.calDia}T00:00:00Z`).getUTCDay() + 6) % 7;
    alvo = botoes[e.key === "Home" ? i - col : Math.min(botoes.length - 1, i + (6 - col))];
  } else return;
  e.preventDefault();
  if (!alvo) return;
  for (const b of botoes) b.tabIndex = b === alvo ? 0 : -1;
  alvo.focus();
}
function irParaHojeNoCalendario() {
  const hoje = estado.dataBase;
  if (!hoje) return;
  estado.competencia = hoje.slice(0, 7);
  $("#filtro-competencia").value = estado.competencia;
  estado.calDia = hoje;
  carregar();
}
/** Ações de um dia do calendário: abrem a MESMA tela já existente (importações, fechamento, conferências) com o período do dia. */
function acaoDoDiaDoCanal(acao, data, origem) {
  const canal = estado.calCanal?.dados?.canal;
  if (acao === "vendas") {
    abrirNoPainel(`/api/fv2/vendas?${qs({ competencia: undefined, canal, inicio: data, fim: data, pagina: 1, tamanho: 25 })}`, (d) => calCanais.vendasDoDia(d, { canal, data }), origem);
    return;
  }
  const aba = { importacoes: "importacoes", fechamentos: "fechamento", provisorio: "fechamento", conferencias: "conciliacao" }[acao];
  if (!aba) return;
  estado.filtros.saipos = { ...(estado.filtros.saipos ?? {}), aba, inicio: data, fim: data, competenciaBase: estado.competencia, foco: acao === "provisorio" ? "provisorio" : undefined };
  carregar().then(() => { if (estado.filtros.saipos) estado.filtros.saipos.foco = undefined; });
}

function rotear() {
  const antes = estado.rota;
  aplicarFiltrosDaUrl({ comRevisao: true });
  marcarMenu();
  // Dentro do MOVA, trocar de seção não refaz a tela (as leituras já feitas são reaproveitadas).
  if (antes === "mova" && estado.rota === "mova" && instanciaMova?.raiz?.isConnected) { instanciaMova.irPara(estado.movaSecao, estado.movaBusca); return; }
  carregar();
}
function marcarMenu() {
  const atual = estado.rota === "mova" ? (estado.movaSecao && estado.movaSecao !== "visao" ? `mova/${estado.movaSecao}` : "mova") : estado.rota;
  // 04/12: Caixa Físico (mês) e Envelopes e Cofre (lista) são a MESMA rota em visões diferentes: o item marcado segue a visão.
  const visao = estado.filtros["caixa-fisico"]?.visao === "lista" ? "lista" : "mes";
  for (const a of document.querySelectorAll("[data-rota]")) {
    const marcado = a.dataset.rota === atual && (!a.dataset.visao || a.dataset.visao === visao);
    a.setAttribute("aria-current", marcado ? "page" : "false");
  }
  // Só a seção do menu que contém a tela atual fica aberta: o menu cabe na tela sem rolar (a pessoa ainda abre outra quando quiser).
  for (const d of document.querySelectorAll(".navegacao details[data-pai]")) {
    const contem = Boolean(d.querySelector('[aria-current="page"]'));
    d.toggleAttribute("data-ativo", contem);
    d.open = contem;
  }
  document.documentElement.dataset.rota = estado.rota;
}

/**
 * Filtros vindos da URL (ligações de outras telas). Reaplicados também depois de trocar sessão ou unidade, para a tela
 * nunca mostrar uma seção diferente da que a URL indica. `revisar` só vale na navegação (não reabre ao trocar de sessão).
 */
function aplicarFiltrosDaUrl({ comRevisao = false } = {}) {
  const [pedida, consulta = ""] = location.hash.replace(/^#\//, "").split("?");
  // MOVA: #/mova, #/mova/<seção>, #/mova/<seção>?filtro=…
  if (pedida === "mova" || pedida.startsWith("mova/")) { estado.rota = "mova"; estado.movaSecao = pedida.split("/")[1] || "visao"; estado.movaBusca = consulta; return; }
  estado.rota = ROTAS.includes(pedida) ? pedida : "visao-geral";
  // 10/12: "Registrar no calendário" (MOVA) → Contas a Pagar com o formulário preenchido e a lista nos vencimentos a até 5 dias.
  const contaDaMensagem = estado.rota === "contas-a-pagar" && new URLSearchParams(consulta).get("daMensagem") === "1" ? lerContaDaMensagem(globalThis.sessionStorage) : null;
  if (contaDaMensagem) {
    estado.filtros["contas-a-pagar"] = filtroDeVizinhas(contaDaMensagem);
    estado.pagina["contas-a-pagar"] = 1;
  } else esquecerContaDaMensagem(globalThis.sessionStorage);
  estado.contaDaMensagem = contaDaMensagem;
  // 04/12: o menu abre o Caixa Físico no mês (#/caixa-fisico) ou na lista de envelopes e cofre (#/caixa-fisico?visao=lista).
  if (estado.rota === "caixa-fisico") (estado.filtros["caixa-fisico"] ??= {}).visao = new URLSearchParams(consulta).get("visao") === "lista" ? "lista" : "mes";
  if (estado.rota === "vendas-e-recebimentos" && consulta) {
    // Ligação de outra tela (ex.: Visão Geral → Balcão): só filtros conhecidos; o resto é ignorado.
    const p = new URLSearchParams(consulta);
    estado.filtros[estado.rota] = { aba: "vendas", ...Object.fromEntries(FILTROS_URL_VENDAS.filter((k) => p.get(k)).map((k) => [k, p.get(k)])) };
    estado.pagina[estado.rota] = 1;
  }
  // Ligação para uma aba de central de fonte (ex.: painel de integridade → Importações do iFood): só abas conhecidas da própria central.
  if (["saipos", "swf", "ifood", "noventa-e-nove-food"].includes(estado.rota) && consulta) {
    const aba = new URLSearchParams(consulta).get("aba");
    if (/^[a-z]{3,20}$/.test(aba ?? "")) estado.filtros[estado.rota] = { ...(estado.filtros[estado.rota] ?? {}), aba };
  }
  if (estado.rota === "colaboradores" && consulta) {
    // 2.0: #/colaboradores?secao=<visão>&colaborador=<id> — só a visão e a pessoa; o resto é ignorado.
    const p = new URLSearchParams(consulta);
    const col = p.get("colaborador");
    estado.filtros.colaboradores = { secao: colab.normalizarSecao(p.get("secao") ?? ""), ...(/^[\w-]{1,64}$/.test(col ?? "") ? { colaborador: col } : {}), ...(/^[\w-]{1,64}$/.test(col ?? "") && /^[0-9a-f-]{36}$/i.test(p.get("origem") ?? "") ? { origem: p.get("origem") } : {}), ...(p.get("lotacao") === "todas" ? { lotacao: "todas" } : {}), ...(/^[0-9a-f-]{36}$/i.test(p.get("escala") ?? "") ? { escala: p.get("escala") } : {}) };
  }
  // 06/12: ligação do painel de fechamento (ou de outra tela) para uma lista da Central de Conciliação: só filtros conhecidos.
  if (estado.rota === "conciliacao-bancaria" && consulta) {
    const p = new URLSearchParams(consulta);
    const ok = (k, re) => (re.test(p.get(k) ?? "") ? [[k, p.get(k)]] : []);
    estado.filtros[estado.rota] = Object.fromEntries([
      ...ok("conta", /^[0-9a-f-]{36}$/i), ...ok("inicio", /^\d{4}-\d{2}-\d{2}$/), ...ok("fim", /^\d{4}-\d{2}-\d{2}$/),
      ...ok("situacao", /^[A-Z_]{3,30}$/), ...ok("classe", /^[A-Z_]{3,30}$/), ...ok("sentido", /^(ENTRADA|SAIDA)$/), ...ok("aba", /^[a-z-]{3,20}$/),
    ]);
  }
  if (estado.rota === "conferencias" && consulta) {
    const p = new URLSearchParams(consulta);
    estado.filtros.conferencias = { secao: "resumo", ...Object.fromEntries(FILTROS_URL_CONFERENCIAS.filter((k) => p.get(k)).map((k) => [k, p.get(k)])) };
    estado.pagina.conferencias = 1;
    // A ligação pode trazer a competência do registro (ex.: movimento de outro mês): a tela inteira passa a ela.
    if (/^\d{4}-\d{2}$/.test(p.get("competencia") ?? "")) { estado.competencia = p.get("competencia"); $("#filtro-competencia").value = estado.competencia; }
    const revisar = /^[A-Z_]+:[A-Za-z0-9_:.-]+$/.test(p.get("revisar") ?? "") ? p.get("revisar") : null;
    revisarAoCarregar = comRevisao ? revisar : null;
    if (revisar) estado.filtros.conferencias.secao = "pendencias";
  }
}

/** Lê o formulário de filtros locais da tela atual e recarrega (sempre da 1ª página). */
function aplicarFiltroLocal(form) {
  const rota = form.dataset.filtroLocal;
  const dados = Object.fromEntries(new FormData(form).entries());
  // Início depois do fim: avisa AQUI, sem recarregar. Recarregar trocaria a tela (e o próprio filtro) por um erro e a pessoa
  // não teria onde corrigir a data.
  let aviso = form.parentElement?.querySelector("[data-aviso-periodo]");
  if (dados.inicio && dados.fim && dados.fim < dados.inicio) {
    if (!aviso) {
      aviso = document.createElement("p");
      aviso.className = "aviso aviso--alerta";
      aviso.setAttribute("role", "alert");
      aviso.dataset.avisoPeriodo = "";
      form.after(aviso);
    }
    aviso.textContent = "A data inicial está depois da final. Corrija o período para atualizar a tela.";
    return;
  }
  aviso?.remove();
  const anterior = estado.filtros[rota] ?? {};
  if (rota === "entregadores-proprios" && dados.semanaLivre) { dados.semana = dados.semanaLivre; delete dados.semanaLivre; }
  estado.filtros[rota] = { ...dados, soCompetencia: form.querySelector('[name="soCompetencia"]')?.checked ?? false };
  if (rota === "colaboradores") estado.filtros[rota].secao = anterior.secao; // filtrar não troca a seção
  if (rota === "saipos") estado.filtros.saipos.competenciaBase = estado.competencia; // período escolhido vale para a competência atual
  if (rota === "operadoras-taxas") estado.filtros[rota].competenciaBase = estado.competencia;
  if (rota === "vendas-e-recebimentos") {
    // Valor digitado em reais → centavos por texto (sem ponto flutuante); inválido é ignorado.
    estado.filtros[rota].valorMinimoCentavos = ven.reaisParaCentavos(dados.valorMinimo);
    estado.filtros[rota].valorMaximoCentavos = ven.reaisParaCentavos(dados.valorMaximo);
  }
  if (rota === "fluxo-de-caixa") {
    // Editar as datas à mão vira "personalizado"; escolher um período pronto ignora as datas digitadas.
    const datasMudaram = dados.inicio !== anterior.inicioExibido || dados.fim !== anterior.fimExibido;
    if (dados.preset === anterior.preset && datasMudaram && anterior.inicioExibido !== undefined) estado.filtros[rota].preset = "personalizado";
    estado.filtros[rota].inicioExibido = dados.inicio;
    estado.filtros[rota].fimExibido = dados.fim;
  }
  estado.pagina[rota] = 1;
  carregar();
}

document.addEventListener("click", (e) => {
  // "Tentar novamente" (erro de LEITURA) e "Atualizar dados": relê só a tela atual, na mesma unidade, competência e filtros. Nunca reenvia gravação.
  // Em central de fonte, "Tentar novamente" refaz só a consulta que falhou (erro nunca entra no cache: o que já carregou é reaproveitado).
  if (e.target.closest("[data-tentar-novamente]") && !e.target.closest("#atualizar-dados") && can?.ehFonteDeFaturamento(estado.rota)) { carregar(); return; }
  if (e.target.closest("[data-tentar-novamente], #atualizar-dados")) { invalidarCache(); carregar(); return; }
  // Abas internas da DRE: troca no navegador (os quatro painéis já vieram); a escolha fica para a próxima visita à DRE.
  const abaDre = e.target.closest("button[data-dre-aba]");
  if (abaDre) {
    const k = abaDre.dataset.dreAba;
    estado.filtros.dre = { ...(estado.filtros.dre ?? {}), aba: k };
    for (const b of document.querySelectorAll("nav [data-dre-aba]")) { const sel = b.dataset.dreAba === k; b.setAttribute("aria-selected", String(sel)); if (sel) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); }
    for (const p of document.querySelectorAll("[data-dre-painel]")) p.hidden = p.dataset.drePainel !== k;
    document.querySelector(`nav [data-dre-aba="${k}"]`)?.focus();
    return;
  }
  // Ligação da Visão Geral para uma aba da DRE (comparativo, integridade): a navegação segue pelo href.
  const irDre = e.target.closest("a[data-dre-ir]");
  if (irDre) estado.filtros.dre = { ...(estado.filtros.dre ?? {}), aba: irDre.dataset.dreIr };
  // Âncoras internas da Visão Geral: rolam até a seção sem mexer na rota (o # da URL é a rota).
  const ancora = e.target.closest("a[data-ancora]");
  if (ancora) { e.preventDefault(); document.querySelector(ancora.getAttribute("href"))?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }); return; }
  const expandir = e.target.closest("[data-dre-expandir]");
  if (expandir) {
    const abrir = expandir.dataset.dreExpandir === "1";
    for (const b of document.querySelectorAll(".card--dre [data-alternar]")) { b.setAttribute("aria-expanded", String(abrir)); const alvo = document.getElementById(b.getAttribute("aria-controls")); if (alvo) alvo.hidden = !abrir; }
    return;
  }
  const alternar = e.target.closest("[data-alternar]");
  if (alternar) {
    const alvo = document.getElementById(alternar.getAttribute("aria-controls"));
    const aberto = alternar.getAttribute("aria-expanded") === "true";
    alternar.setAttribute("aria-expanded", String(!aberto));
    if (alvo) alvo.hidden = aberto;
    return;
  }
  const aba = e.target.closest("button[data-aba]");
  if (aba) {
    const anterior = estado.filtros["vendas-e-recebimentos"] ?? {};
    // Filtros comuns permanecem; os específicos de cada aba não vazam para a outra.
    estado.filtros["vendas-e-recebimentos"] = { aba: aba.dataset.aba, canal: anterior.canal, forma: anterior.forma, processador: anterior.processador };
    estado.pagina["vendas-e-recebimentos"] = 1;
    carregar().then(() => document.querySelector(`button[data-aba="${aba.dataset.aba}"]`)?.focus());
    return;
  }
  // 04/12 — Central iFood multiloja: Consolidado ou uma loja (a aba atual é preservada).
  const lojaIfood = e.target.closest("[data-loja-ifood]");
  if (lojaIfood) {
    estado.filtros.ifood = { ...(estado.filtros.ifood ?? {}), loja: lojaIfood.dataset.lojaIfood || null };
    carregar().then(() => document.querySelector(`nav [data-loja-ifood="${lojaIfood.dataset.lojaIfood}"]`)?.focus());
    return;
  }
  const abaCanal = e.target.closest("[data-aba-canal]");
  if (abaCanal) {
    estado.filtros[estado.rota] = { ...(estado.filtros[estado.rota] ?? {}), aba: abaCanal.dataset.abaCanal };
    carregar().then(() => document.querySelector(`nav [data-aba-canal="${abaCanal.dataset.abaCanal}"]`)?.focus());
    return;
  }
  const abaSaipos = e.target.closest("[data-aba-saipos]");
  if (abaSaipos) {
    estado.filtros.saipos = { ...(estado.filtros.saipos ?? {}), aba: abaSaipos.dataset.abaSaipos };
    carregar().then(() => document.querySelector(`nav [data-aba-saipos="${abaSaipos.dataset.abaSaipos}"]`)?.focus());
    return;
  }
  const secaoConfig = e.target.closest("[data-secao-config]");
  if (secaoConfig) {
    estado.filtros.configuracoes = { secao: secaoConfig.dataset.secaoConfig };
    carregar().then(() => document.querySelector(`[data-secao-config="${secaoConfig.dataset.secaoConfig}"]`)?.focus());
    return;
  }
  const docEntregador = e.target.closest("[data-entregador-doc]");
  if (docEntregador) { baixarDocumentoDoEntregador(docEntregador); return; }
  if (e.target.closest("[data-copiar-demonstrativo]") && estado.demonstrativo) { navigator.clipboard?.writeText(ent.textoDoDemonstrativo(estado.demonstrativo, nomeUnidade())); e.target.textContent = "Texto copiado"; return; }
  if (e.target.closest("[data-imprimir-demonstrativo]")) { window.print(); return; }
  const ver = e.target.closest("[data-documento-ver]");
  if (ver) { arquivoDoDocumento(ver.dataset.documentoVer, "visualizar", ver); return; }
  const baixar = e.target.closest("[data-documento-baixar]");
  if (baixar) { arquivoDoDocumento(baixar.dataset.documentoBaixar, "baixar", baixar); return; }
  const secaoColab = e.target.closest("[data-secao-colab]");
  if (secaoColab) {
    // Fase 3: a linha da tabela abre o PERFIL daquele colaborador (o filtro de colaborador vai junto).
    irParaColaboradores(secaoColab.dataset.secaoColab, secaoColab.dataset.colaborador, secaoColab.dataset.origem || (estado.filtros.colaboradores?.origem && secaoColab.dataset.colaborador === estado.filtros.colaboradores.colaborador ? estado.filtros.colaboradores.origem : null));
    return;
  }
  const exportarCs = e.target.closest("[data-exportar-conferencia]");
  if (exportarCs) { exportarConferenciaSalarial(exportarCs); return; }
  const consultaColab = e.target.closest("[data-colab-consulta]");
  if (consultaColab) { carregarBlocoDeColaboradores(consultaColab); return; }
  const secao = e.target.closest("[data-secao]");
  if (secao) {
    estado.filtros.conferencias = { secao: secao.dataset.secao };
    estado.pagina.conferencias = 1;
    carregar().then(() => document.querySelector(`nav [data-secao="${secao.dataset.secao}"]`)?.focus());
    return;
  }
  const comp = e.target.closest("[data-composicao]");
  if (comp) { abrirPainel(comp.dataset.composicao, comp); return; }
  const gavetaDia = e.target.closest("[data-gaveta-dia]");
  if (gavetaDia && estado.dadosDaFonte) { abrirGavetaDoDia(gavetaDia.dataset.gavetaDia, gavetaDia); return; }
  if (e.target.closest("[data-limpar-periodo]")) { const f = estado.filtros[estado.rota] ?? {}; estado.filtros[estado.rota] = { aba: f.aba }; carregar(); return; }
  const det = e.target.closest("[data-detalhe]");
  if (det) { abrirDetalhe(det.dataset.detalhe, det); return; }
  const agrupar = e.target.closest("[data-baixa-agrupada]");
  if (agrupar) {
    const ids = [...document.querySelectorAll("#conteudo [data-selecao-agrupada]:checked")].map((x) => x.value);
    if (ids.length >= 2) abrirDetalhe(`agrupada:${ids.join(",")}`, agrupar);
    return;
  }
  const pag = e.target.closest("[data-pagina]");
  if (pag && !pag.disabled) { estado.pagina[pag.dataset.alvo] = Number(pag.dataset.pagina); carregar(); return; }
  // Financeiro 3.0 — caixa físico (dia e visão) e cobertura das importações (dia e relatório). Calendários separados.
  const cfDia = e.target.closest("[data-cf-dia]");
  if (cfDia && estado.caixaFisico && cf) {
    estado.cfDia = cfDia.dataset.cfDia;
    for (const b of document.querySelectorAll("[data-cf-dia]")) { b.classList.toggle("cal-dia--sel", b === cfDia); if (b.getAttribute("role") === "gridcell") b.setAttribute("aria-pressed", String(b === cfDia)); }
    const alvo = $("#cf-dia-detalhe");
    if (alvo) { alvo.innerHTML = cf.diaDoCaixaFisico(estado.caixaFisico.dias.find((d) => d.data === estado.cfDia), { permissoes: permissoesDaUnidade() }); alvo.scrollIntoView({ block: "nearest" }); }
    return;
  }
  const cfVisao = e.target.closest("[data-cf-visao]");
  if (cfVisao) { (estado.filtros["caixa-fisico"] ??= {}).visao = cfVisao.dataset.cfVisao; marcarMenu(); conteudo.innerHTML = cf.caixaFisico(estado.caixaFisico, { selecionado: estado.cfDia, permissoes: permissoesDaUnidade(), visao: cfVisao.dataset.cfVisao }); return; }
  const cobDia = e.target.closest("[data-cob-dia]");
  if (cobDia && estado.cobFonte?.dados && cf) {
    estado.cobDia = cobDia.dataset.cobDia;
    const sec = cobDia.closest("[data-cobertura]");
    for (const b of sec.querySelectorAll("[data-cob-dia]")) { b.classList.toggle("cal-dia--sel", b === cobDia); b.setAttribute("aria-pressed", String(b === cobDia)); }
    const alvo = sec.querySelector(".cob-detalhe");
    if (alvo) alvo.innerHTML = cf.diaDaCobertura(estado.cobFonte.dados.dias.find((d) => d.data === estado.cobDia));
    return;
  }
  const cobRel = e.target.closest("[data-cob-relatorio]");
  if (cobRel) { (estado.filtros[estado.rota] ??= {}).cobRelatorio = cobRel.dataset.cobRelatorio; estado.cobDia = null; carregar(); return; }
  const diaDoCanal = e.target.closest("[data-cal-dia]");
  if (diaDoCanal && estado.calCanal?.dados) { selecionarDiaDoCanal(diaDoCanal.dataset.calDia, diaDoCanal); return; }
  const acaoDoDia = e.target.closest("[data-cal-acao]");
  if (acaoDoDia) { acaoDoDiaDoCanal(acaoDoDia.dataset.calAcao, acaoDoDia.dataset.calData, acaoDoDia); return; }
  if (e.target.closest("[data-cal-hoje]")) { irParaHojeNoCalendario(); return; }
  const mes = e.target.closest("[data-mes]");
  if (mes) { estado.competencia = somarMes(estado.competencia, Number(mes.dataset.mes)); $("#filtro-competencia").value = estado.competencia; estado.diaSelecionado = null; estado.calDia = null; carregar(); return; }
  const dia = e.target.closest("[data-dia]");
  if (dia && estado.calendario) {
    estado.diaSelecionado = dia.dataset.dia;
    for (const b of document.querySelectorAll("[data-dia]")) { b.classList.toggle("cal-dia--sel", b === dia); b.setAttribute("aria-pressed", String(b === dia)); }
    const detalhe = $("#dia-detalhe");
    detalhe.innerHTML = tes.diaDoCalendario(estado.calendario.dias.find((d) => d.data === estado.diaSelecionado), ctxPainel());
    detalhe.scrollIntoView({ block: "nearest" });
    return;
  }
  // 18/11/2026: "Aplicar a todas" — copia a taxa digitada para todas as bandeiras da modalidade (só preenche a tela).
  const replicar = e.target.closest("[data-replicar-taxa]");
  if (replicar) {
    const form = replicar.closest("form");
    const mod = replicar.dataset.replicarTaxa;
    const v = form.querySelector(`[data-replicar-valor="${mod}"]`)?.value.trim() ?? "";
    for (const campo of form.querySelectorAll(`input[name^="tx|${mod}|"]`)) campo.value = v;
    return;
  }
  if (e.target.closest("[data-fechar-painel]") || e.target.id === "painel") fecharPainel();
});
document.addEventListener("change", (e) => {
  // 08D: mostra (e anuncia) nome, tipo e tamanho do arquivo escolhido antes do envio.
  if (e.target.matches?.('[data-envio-evidencia] input[type="file"]')) {
    const a = e.target.files?.[0];
    const alvo = e.target.closest("form").querySelector("[data-arquivo-escolhido]");
    if (alvo) alvo.textContent = a ? `Escolhido: ${a.name} · ${a.type || "tipo desconhecido"} · ${Math.max(1, Math.round(a.size / 1024))} KB${a.size > LIMITE_DE_EVIDENCIA ? " — acima do limite de 10 MiB" : ""}` : "Nenhum arquivo escolhido.";
    return;
  }
  const form = e.target.closest("[data-filtro-local]");
  if (form) aplicarFiltroLocal(form);
});
// 23/11: ações do WhatsApp dos entregadores (rotas do MOVA: só os campos que cada uma aceita; sem "confirmar"/"unidade").
const CAMPOS_MOVA = Object.freeze({
  "/api/fv2/acoes/mova/entregador": ["entregador", "telefone", "nome", "observacoes"],
  "/api/fv2/acoes/mova/entregador-alterar": ["entregador", "telefone", "nome", "observacoes"],
  "/api/fv2/acoes/mova/entregador-revogar": ["entregador"],
  "/api/fv2/acoes/mova/entregador-reativar": ["entregador"],
  "/api/fv2/acoes/mova/notificacao-reenviar": ["eventoId"],
});
const VIGENCIA = { IMEDIATA: "Vale agora para o MOVA.", APOS_REINICIO_DO_MOVA: "Passa a valer quando o MOVA reiniciar.", NO_PROXIMO_MINUTO: "Passa a valer em até 1 minuto." };
async function executarAcaoMova(url, dados, saida, botao) {
  const campos = CAMPOS_MOVA[url];
  if (!campos) return;
  const corpo = Object.fromEntries(campos.filter((k) => k in dados && !(k === "telefone" && !String(dados[k]).trim() && url.endsWith("-alterar"))).map((k) => [k, String(dados[k])]));
  if (botao) botao.disabled = true;
  if (saida) { saida.dataset.estado = "enviando"; saida.textContent = "Salvando…"; }
  const r = await enviar(url, corpo, { ...cabecalhos(), "x-fv2-csrf": estado.csrf ?? "" });
  if (ehSessaoExpirada(r)) { sessaoExpirada(r); return; }
  if (!r.ok) { if (botao) botao.disabled = false; if (saida) { saida.dataset.estado = "erro"; saida.textContent = r.mensagem || "Não foi possível salvar."; } return; }
  if (saida) { saida.dataset.estado = "ok"; saida.textContent = r.dados?.alterado === false ? "Nada mudou." : `Salvo. ${VIGENCIA[r.dados?.vigencia] ?? ""}`; }
  invalidarCache();
  setTimeout(() => carregar(), 600);
}
document.addEventListener("submit", (e) => {
  const fm = e.target.closest?.("form[data-acao-mova]");
  if (fm) { e.preventDefault(); executarAcaoMova(fm.dataset.acaoMova, Object.fromEntries(new FormData(fm).entries()), fm.querySelector(".resultado-acao"), fm.querySelector('button[type="submit"]')); }
});
document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-acao-mova-botao]");
  if (!b) return;
  if (globalThis.confirm && !globalThis.confirm("Desativar este contato? O entregador deixa de receber mensagens; fechamentos, pagamentos e o histórico continuam.")) return;
  executarAcaoMova(b.dataset.acaoMovaBotao, { entregador: b.dataset.entregador }, b.closest("form")?.querySelector(".resultado-acao"), b);
});
/** Pesquisa e filtro das informações dos entregadores: só esconde linhas (os dados já estão na tela). */
function filtrarCadastro() {
  const busca = (document.querySelector("[data-cad-busca]")?.value ?? "").trim().toLowerCase();
  const sit = document.querySelector("[data-cad-situacao]")?.value ?? "";
  let vistos = 0;
  for (const tr of document.querySelectorAll("[data-cad-linha]")) {
    const ok = (!busca || tr.dataset.nome.includes(busca)) && (!sit || tr.dataset.situacao === sit);
    tr.hidden = !ok; if (ok) vistos += 1;
  }
  const vazio = document.querySelector("[data-cad-vazio]"); if (vazio) vazio.hidden = vistos > 0;
}
document.addEventListener("input", (e) => { if (e.target.matches?.("[data-cad-busca]")) filtrarCadastro(); });
document.addEventListener("change", (e) => { if (e.target.matches?.("[data-cad-situacao]")) filtrarCadastro(); });
document.addEventListener("change", (e) => { const t = e.target.closest?.("[data-colab-trocar]"); if (t && t.value) irParaColaboradores(t.dataset.colabTrocar, t.value, t.selectedOptions?.[0]?.dataset.origem || undefined); });
document.addEventListener("submit", (e) => {
  e.preventDefault();
  const acao = e.target.closest("[data-acao]");
  if (acao) { executarAcao(acao); return; }
  // 08C: a prévia da reclassificação é uma CONSULTA ao núcleo (nada é gravado); só a ação confirma.
  const previa = e.target.closest("[data-previa-reclassificacao]");
  if (previa) { const cat = new FormData(previa).get("categoria"); if (cat) abrirDetalhe(`reclassificacao:${previa.dataset.previaReclassificacao}|${cat}`, previa); return; }
  // Fase 11: prévia do demonstrativo oficial do iFood (consulta; só a confirmação dentro do painel registra).
  const previaDemonstrativo = e.target.closest("[data-previa-demonstrativo]");
  if (previaDemonstrativo) { abrirDetalhe(`demonstrativo:${new URLSearchParams(new FormData(previaDemonstrativo)).toString()}`, previaDemonstrativo); return; }
  // 08E: prévia do vínculo com a saída do extrato (consulta; só a ação confirma).
  const previaAgrupada = e.target.closest("[data-previa-agrupada]");
  if (previaAgrupada) { const mov = new FormData(previaAgrupada).get("movimentacao"); if (mov) abrirDetalhe(`agrupada:${previaAgrupada.dataset.previaAgrupada}|${mov}`, previaAgrupada); return; }
  const previaVinculo = e.target.closest("[data-previa-vinculo]");
  if (previaVinculo) { const mov = new FormData(previaVinculo).get("movimentacao"); if (mov) abrirDetalhe(`vinculo:${previaVinculo.dataset.previaVinculo}|${mov}`, previaVinculo); return; }
  const form = e.target.closest("[data-filtro-local]");
  if (form) aplicarFiltroLocal(form);
});
document.addEventListener("change", (e) => {
  if (!e.target.matches?.("[data-selecao-agrupada]")) return;
  const marcadas = [...document.querySelectorAll("#conteudo [data-selecao-agrupada]:checked")];
  for (const barra of document.querySelectorAll("#conteudo [data-barra-agrupada]")) {
    barra.hidden = marcadas.length === 0;
    barra.querySelector("[data-qtd-agrupada]").textContent = String(marcadas.length);
    barra.querySelector("[data-baixa-agrupada]").disabled = marcadas.length < 2;
  }
});
// 04/12: Central de Conciliação — atalhos do resumo (filtram a tabela) e prévia da baixa agrupada a partir de uma saída do extrato.
document.addEventListener("click", (e) => {
  const atalho = e.target.closest?.("[data-cb-filtrar]");
  if (atalho) {
    const atual = estado.filtros["conciliacao-bancaria"] ?? {};
    estado.filtros["conciliacao-bancaria"] = { conta: atual.conta, inicio: atual.inicio, fim: atual.fim, ...Object.fromEntries(new URLSearchParams(atalho.dataset.cbFiltrar)) };
    carregar();
    return;
  }
  // 06/12: abas internas da Central (os painéis já vieram; troca no navegador e a escolha fica para a próxima visita).
  const abaCb = e.target.closest?.("button[data-cb-aba]");
  if (abaCb) {
    const k = abaCb.dataset.cbAba;
    estado.filtros["conciliacao-bancaria"] = { ...(estado.filtros["conciliacao-bancaria"] ?? {}), aba: k };
    for (const b of document.querySelectorAll("[data-cb-aba]")) { const sel = b.dataset.cbAba === k; b.setAttribute("aria-selected", String(sel)); if (sel) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); }
    for (const p of document.querySelectorAll("[data-cb-painel]")) p.hidden = p.dataset.cbPainel !== k;
    return;
  }
  // Próxima pendência: a seguinte à linha aberta, no conjunto que a tela mostra (filtros, ordenação, empresa e competência).
  const prox = e.target.closest?.("[data-cb-proxima]");
  if (prox && estado.cbDados) {
    const ordem = estado.filtros[estado.rota]?.ordem;
    const r = cb.proximaPendencia(estado.cbDados, ordem, estado.cbAtual);
    const msg = document.querySelector("#painel:not([hidden]) [data-cb-proxima-msg]") ?? document.querySelector("[data-cb-proxima-msg]");
    if (r.linha) { if (msg) msg.textContent = `${r.restantes} pendência(s) neste conjunto.`; abrirDetalhe(`cb-linha:${r.linha.propostaId}`, prox); }
    else if (msg) { msg.textContent = r.mensagem; }
    return;
  }
  // Pendência anterior (só navegação; abre o painel da linha anterior do conjunto).
  const ant = e.target.closest?.("[data-cb-anterior]");
  if (ant && estado.cbDados) {
    const r = cb.pendenciaAnterior(estado.cbDados, estado.filtros[estado.rota]?.ordem, estado.cbAtual);
    const msg = document.querySelector("#painel:not([hidden]) [data-cb-proxima-msg]") ?? document.querySelector("[data-cb-proxima-msg]");
    if (r.linha) { if (msg) msg.textContent = ""; abrirDetalhe(`cb-linha:${r.linha.propostaId}`, ant); } else if (msg) msg.textContent = r.mensagem;
    return;
  }
  // Exportar as linhas que estão na tela (com os filtros aplicados) em CSV, gerado no navegador.
  if (e.target.closest?.("[data-cb-exportar]") && estado.cbDados) {
    const url = URL.createObjectURL(new Blob(["\ufeff", cb.csvDasLinhas(estado.cbDados)], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `conciliacao-${estado.cbDados.periodo?.inicio ?? ""}-${estado.cbDados.periodo?.fim ?? ""}.csv` });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  const agrupada = e.target.closest?.("[data-cb-previa-agrupada]");
  if (agrupada) {
    const ids = [...agrupada.closest("form").querySelectorAll("[data-cb-agrupar]:checked")].map((x) => x.value);
    if (ids.length) abrirDetalhe(`agrupada:${ids.join(",")}|${agrupada.dataset.cbPreviaAgrupada}`, agrupada);
  }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") fecharPainel(); });
document.addEventListener("keydown", (e) => { const dia = e.target.closest?.("[data-cal-dia]"); if (dia) navegarNoCalendario(e, dia); });
window.addEventListener("hashchange", rotear);
$("#filtro-competencia").addEventListener("change", (e) => { estado.competencia = e.target.value; estado.pagina = {}; estado.diaSelecionado = null; estado.calDia = null; carregar(); });
const reiniciarFiltros = () => { estado.colaboradoresBase = null; estado.colabExtras = {}; estado.filtros = filtrosIniciais(); estado.pagina = {}; estado.diaSelecionado = null; estado.calDia = null; estado.calCanal = null; estado.pessoas = null; estado.configuracoes = null; aplicarFiltrosDaUrl(); };
$("#filtro-unidade").addEventListener("change", (e) => { contadorDoMovaDa = null; estado.unidade = e.target.value; estado.fontesDaUnidade = null; reiniciarFiltros(); invalidarCache(); const nome = $("#topo-unidade"); if (nome) nome.textContent = nomeUnidade(); carregar(); });
$("#filtro-sessao").addEventListener("change", (e) => { invalidarCache(); estado.sessao = e.target.value; estado.unidade = null; estado.unidades = []; estado.fontesDaUnidade = null; reiniciarFiltros(); carregar(); });
iniciarMenuRecolhivel();
rotear();
