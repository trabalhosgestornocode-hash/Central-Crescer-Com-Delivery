import { API_BASE } from "./config.js";
import { statusCmv } from "./utils.js";
import { tokenAtual } from "./supabaseClient.js";
import { contextTokenAtual, limparContexto } from "./sessao.js";
import { geracaoContexto, contextoMudou } from "./contextoEscopo.js";
import { ehContaInativa, avisarContaInativa } from "./contaInativa.js";

// Anexa as DUAS credenciais a cada requisição:
//   Authorization    -> quem sou eu (Access Token do Supabase)
//   x-context-token  -> em qual empresa estou (token assinado pelo servidor)
// Nenhum organizacao_id/unidade_id trafega mais em header ou corpo: o servidor
// extrai a empresa do Context Token e ignora qualquer id que o cliente informe.
async function comAuth(extra = {}) {
  const token = await tokenAtual();
  const ctx = contextTokenAtual();
  return {
    ...extra,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(ctx ? { "x-context-token": ctx } : {}),
  };
}

// 401 e 409 significam coisas diferentes e levam a lugares diferentes:
//   401 -> o login caiu; volta para a tela de login.
//   409 -> o login está bom, o contexto caiu; volta para a seleção de unidade.
//
// O parâmetro `g` (geração do contexto no momento do ENVIO) existe por causa
// de um bug real na troca de unidade: ao trocar, o contexto anterior é
// revogado no servidor, e qualquer requisição ainda em voo daquele contexto
// volta 409. Sem a checagem de geração, esse 409 atrasado chamava
// `limparContexto()` — apagando o token da unidade NOVA, que era válido — e
// jogava o usuário de volta para a tela de seleção com um "Contexto
// encerrado" que não fazia sentido nenhum. Um 409 só derruba a sessão se for
// do contexto que ainda está valendo.
async function tratar(r, g) {
  if (r.status === 401) {
    const c = await r.json().catch(() => ({}));
    if ((c?.codigo || c?.details?.codigo) === "MFA_REQUERIDA") {
      // Sessão válida, falta o 2º fator — não expulsa para o login.
      document.dispatchEvent(new CustomEvent("app:mfa-requerida", { detail: c.error }));
      const e = new Error(c.error || "Verificação em duas etapas necessária.");
      e.codigo = "MFA_REQUERIDA";
      throw e;
    }
    document.dispatchEvent(new CustomEvent("app:sessao-expirada"));
    throw new Error("Sessão expirada. Faça login novamente.");
  }
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    if (ehContaInativa(r.status, j)) avisarContaInativa(j.error); // conta bloqueada: sem reentrada (ver contaInativa.js)
    if (r.status === 409 && j?.details?.contexto === "invalido" && !contextoMudou(g)) {
      limparContexto();
      document.dispatchEvent(new CustomEvent("app:contexto-invalido", { detail: j.error }));
    }
    const erro = new Error(j.error || `${r.status} ${r.statusText}`);
    erro.status = r.status; // ex.: 403 do Checklist Operacional vira "Sem acesso", não "sem conexão"
    if (j.codigo) erro.codigo = j.codigo; // ex.: "TABELA_NAO_CONFIGURADA" — ver cmv.controller.js
    if (j.details) erro.details = j.details; // ex.: sinaisQuedaMaterial/confirmacaoReforcadaNecessaria — ver dashboardExecutivo.service.js
    throw erro;
  }
  return r.json();
}

async function getJson(url) {
  const g = geracaoContexto();
  return tratar(await fetch(API_BASE + url, { headers: await comAuth() }), g);
}

// Dashboard comum + Produtos/CMV — MESMO endpoint, mesma regra (ver
// cmv.service.js#listarMargensOficialOuComparacao no backend):
//   * `tabelaComparacao` ausente -> backend resolve a tabela OFICIAL da
//     unidade sozinho (nunca aceita uma tabela vinda daqui como se fosse a
//     oficial — só ele decide isso). Se a unidade não tiver tabela
//     configurada, a resposta é um erro com `err.codigo === "TABELA_NAO_CONFIGURADA"`
//     (ou "UNIDADE_NAO_SELECIONADA") — nunca cai pra "primeira tabela".
//   * `tabelaComparacao` informada -> `comparar=true` explícito na query, e
//     o backend usa exatamente essa tabela (modo de comparação).
// Retorno inclui `tabelaOficial`/`tabela`/`comparando` — quem chama usa isso
// pra atualizar `state.tabelasOficiais`, nunca inventa localmente.
export async function carregarCmv(canal, tabelaComparacao) {
  const params = new URLSearchParams({ canal });
  if (tabelaComparacao) { params.set("tabela", tabelaComparacao); params.set("comparar", "true"); }

  const [cmv, prods] = await Promise.all([
    getJson(`/api/v1/cmv?${params.toString()}`),
    getJson(`/api/v1/produtos?vendavel=true`).catch(() => ({ data: [] })),
  ]);
  const catPorId = {};
  for (const p of prods.data ?? []) catPorId[p.id] = p.tipo;
  const linhas = (cmv.data ?? []).map((r) => ({
    ...r,
    categoria: r.categoria ?? catPorId[r.produto_id] ?? null,
    _status: statusCmv(r.cmv_pct),
  }));
  return { linhas, canal: cmv.canal, tabela: cmv.tabela, tabelaOficial: cmv.tabelaOficial, comparando: !!cmv.comparando, exigeTabela: cmv.exigeTabela !== false };
}

// ---------- Configuração da unidade (ver backend/src/modules/unidade) ----------
// Tudo aqui é escopado no servidor por req.tenant.unidadeId (Context Token) —
// o frontend nunca envia unidade_id. Nada em localStorage.
export const obterTabelasComerciaisUnidade = () => getJson(`/api/v1/unidade/tabelas-comerciais`);
// Condições comerciais da EMPRESA (comissão por canal) para o Simulador — nunca um padrão embutido no front.
export const obterCondicoesComerciais = () => getJson(`/api/v1/cmv/condicoes-comerciais`);
export async function alterarTabelaComercialUnidade({ canal, novaTabela, motivo }) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}/api/v1/unidade/tabelas-comerciais`, {
    method: "PATCH", headers: await comAuth({ "Content-Type": "application/json" }), body: JSON.stringify({ canal, novaTabela, motivo }),
  });
  return tratar(r, g);
}

// Dados da Unidade (nome, cnpj, endereço, responsável, e-mail, telefone).
export const obterDadosUnidade = () => getJson(`/api/v1/unidade/dados`);
export async function atualizarDadosUnidade(patch) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}/api/v1/unidade/dados`, {
    method: "PATCH", headers: await comAuth({ "Content-Type": "application/json" }), body: JSON.stringify(patch ?? {}),
  });
  return tratar(r, g);
}

// Metas e Limites de CMV da unidade (unidade_config — migration 058).
export const obterMetasCmvUnidade = () => getJson(`/api/v1/unidade/metas-cmv`);
export async function salvarMetasCmvUnidade(patch) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}/api/v1/unidade/metas-cmv`, {
    method: "PATCH", headers: await comAuth({ "Content-Type": "application/json" }), body: JSON.stringify(patch ?? {}),
  });
  return tratar(r, g);
}

export async function obterProduto(id) {
  return getJson(`/api/v1/produtos/${id}`);
}

// ---------- Inteligência (seção do menu) ----------
// Catálogo de integrações do sistema. Servido só com o módulo `inteligencia`
// (403 sem ele) — não há cópia/fallback no bundle.
export const obterCatalogoIntegracoes = () => getJson(`/api/v1/inteligencia/integracoes`);

export async function obterHistoricoProduto(id) {
  return getJson(`/api/v1/produtos/${id}/historico`);
}

export async function obterHistoricoRecente(limite = 8) {
  return getJson(`/api/v1/produtos/historico/recentes?limite=${limite}`);
}

export async function excluirProduto(id) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}/api/v1/produtos/${id}`, { method: "DELETE", headers: await comAuth() });
  return tratar(r, g);
}

export async function atualizarProduto(id, dados) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}/api/v1/produtos/${id}`, {
    method: "PUT",
    headers: await comAuth({ "Content-Type": "application/json" }),
    body: JSON.stringify(dados),
  });
  return tratar(r, g);
}

// ---------- Catálogo de fichas técnicas / homologação (migrations 157–158) ----------
export const obterFichasCatalogo = () => getJson(`/api/v1/produtos/catalogo/fichas`);
export const obterPendenciasCatalogo = () => getJson(`/api/v1/produtos/catalogo/pendencias`);
export const definirHomologacaoFicha = (id, acao) => patchJson(`/api/v1/produtos/${id}/homologacao`, { acao });
export const homologarFichasEmLote = (ids) => postJson(`/api/v1/produtos/catalogo/homologar-lote`, { ids });
export const conferirPendenciasCargaFicha = (id) => postJson(`/api/v1/produtos/${encodeURIComponent(id)}/pendencias-carga/conferir`, {});

// ---------- Condições comerciais da empresa (canais_venda) ----------
export const salvarCondicaoComercial = async (dados) => {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}/api/v1/cmv/condicoes-comerciais`, {
    method: "PUT", headers: await comAuth({ "Content-Type": "application/json" }), body: JSON.stringify(dados),
  });
  return tratar(r, g);
};
export const obterHistoricoCondicoes = () => getJson(`/api/v1/cmv/condicoes-comerciais/historico`);

// ---------- CMV teórico do iFood (itens efetivamente vendidos) ----------

// ---------- Insumos ----------
function qsInsumos(f = {}) {
  const p = Object.entries(f).filter(([, v]) => v !== undefined && v !== null && v !== "" && v !== "todos")
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
  return p ? `?${p}` : "";
}
export const listarInsumos = (f) => getJson(`/api/v1/insumos${qsInsumos(f)}`);
export const obterInsumo = (id) => getJson(`/api/v1/insumos/${id}`);
export const insumoProdutos = (id) => getJson(`/api/v1/insumos/${id}/produtos`);
export const criarInsumo = (dados) => postJson(`/api/v1/insumos`, dados);
export async function atualizarInsumo(id, dados) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}/api/v1/insumos/${id}`, {
    method: "PUT", headers: await comAuth({ "Content-Type": "application/json" }), body: JSON.stringify(dados),
  });
  return tratar(r, g);
}
export async function excluirInsumo(id) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}/api/v1/insumos/${id}`, { method: "DELETE", headers: await comAuth() });
  return tratar(r, g);
}
export async function definirStatusInsumo(id, ativo) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}/api/v1/insumos/${id}/status`, {
    method: "PATCH", headers: await comAuth({ "Content-Type": "application/json" }), body: JSON.stringify({ ativo }),
  });
  return tratar(r, g);
}

// ---------- Ficha técnica (editor dentro do produto) ----------
export const adicionarComponente = (produtoId, dados) => postJson(`/api/v1/produtos/${produtoId}/ficha`, dados);
export async function atualizarComponente(produtoId, fichaId, dados) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}/api/v1/produtos/${produtoId}/ficha/${fichaId}`, {
    method: "PATCH", headers: await comAuth({ "Content-Type": "application/json" }), body: JSON.stringify(dados),
  });
  return tratar(r, g);
}
export async function removerComponente(produtoId, fichaId) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}/api/v1/produtos/${produtoId}/ficha/${fichaId}`, {
    method: "DELETE", headers: await comAuth(),
  });
  return tratar(r, g);
}

// ---------- Usuários (Configurações → Usuários) ----------
export async function obterUsuarios() {
  return getJson("/api/v1/usuarios");
}
export async function criarUsuario(dados) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}/api/v1/usuarios`, {
    method: "POST",
    headers: await comAuth({ "Content-Type": "application/json" }),
    body: JSON.stringify(dados),
  });
  return tratar(r, g);
}
export async function atualizarUsuario(id, dados) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}/api/v1/usuarios/${id}`, {
    method: "PATCH",
    headers: await comAuth({ "Content-Type": "application/json" }),
    body: JSON.stringify(dados),
  });
  return tratar(r, g);
}
export async function excluirUsuario(id) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}/api/v1/usuarios/${id}`, {
    method: "DELETE",
    headers: await comAuth(),
  });
  return tratar(r, g);
}

// ---------- Vendas (consolidação SW / PDV / iFood) ----------
function qs(params = {}) {
  const p = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "" && v !== "todos")
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
  return p ? `?${p}` : "";
}
export const vendasVisaoGeral   = (f) => getJson(`/api/v1/vendas/visao-geral${qs(f)}`);
export const vendasFaturamento  = (f) => getJson(`/api/v1/vendas/faturamento${qs(f)}`);
export const vendasProdutos     = (f) => getJson(`/api/v1/vendas/produtos${qs(f)}`);
export const vendasImportacoes  = () => getJson(`/api/v1/vendas/importacoes`);
export async function vendasExcluirImportacao(id) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}/api/v1/vendas/importacoes/${id}`, { method: "DELETE", headers: await comAuth() });
  return tratar(r, g);
}
export const vendasDivergencias = () => getJson(`/api/v1/vendas/divergencias`);
export const listarProdutosSistema = () => getJson(`/api/v1/produtos?vendavel=true`);
// Preparações intermediárias (não vendidas) da empresa — seletor de "Adicionar preparação" na ficha.
export const listarPreparacoes = () => getJson(`/api/v1/produtos?vendavel=false`);

async function postJson(url, body) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}${url}`, {
    method: "POST", headers: await comAuth({ "Content-Type": "application/json" }), body: JSON.stringify(body),
  });
  return tratar(r, g);
}
async function patchJson(url, body) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}${url}`, {
    method: "PATCH", headers: await comAuth({ "Content-Type": "application/json" }), body: JSON.stringify(body),
  });
  return tratar(r, g);
}
async function delJson(url, body) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}${url}`, {
    method: "DELETE", headers: await comAuth({ "Content-Type": "application/json" }), body: JSON.stringify(body || {}),
  });
  return tratar(r, g);
}
export const vendasPreview = (payload) => postJson(`/api/v1/vendas/importar/preview`, payload);
export const vendasImportar = (payload) => postJson(`/api/v1/vendas/importar`, payload);
export const vendasVincular = (dados) => postJson(`/api/v1/vendas/vincular`, dados);
export const vendasVincularLote = (itens) => postJson(`/api/v1/vendas/vincular-lote`, { itens });
export const vendasComponentesCombo = (codigo) => getJson(`/api/v1/vendas/combos/${encodeURIComponent(codigo)}/componentes`);
export const vendasArquivoOriginal = (id) => getJson(`/api/v1/vendas/importacoes/${id}/arquivo`);
export async function vendasResolverDivergencia(id, resolvida = true) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}/api/v1/vendas/divergencias/${id}`, {
    method: "PATCH", headers: await comAuth({ "Content-Type": "application/json" }), body: JSON.stringify({ resolvida }),
  });
  return tratar(r, g);
}

// ---------- Dashboard Executivo (lançamento financeiro diário) ----------
const DEX = "/api/v1/dashboard-executivo";
export const dashExecUnidades = () => getJson(`${DEX}/unidades`);
export const dashExecMes = (f) => getJson(`${DEX}/mes${qs(f)}`);
export const dashExecLancamento = (data, f) => getJson(`${DEX}/lancamentos/${encodeURIComponent(data)}${qs(f)}`);
export const dashExecHistorico = (f) => getJson(`${DEX}/historico${qs(f)}`);
export const dashExecSimuladorPreco = (f) => getJson(`${DEX}/simulador-preco${qs(f)}`);
export const dashExecExcluirLancamento = (id, dados) => postJson(`${DEX}/lancamentos/${id}/excluir`, dados);
export const dashExecCriarLancamento = (dados) => postJson(`${DEX}/lancamentos`, dados);
export async function dashExecAtualizarLancamento(id, dados) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}${DEX}/lancamentos/${id}`, {
    method: "PUT", headers: await comAuth({ "Content-Type": "application/json" }), body: JSON.stringify(dados),
  });
  return tratar(r, g);
}

// ---------- Modelo logístico do iFood (Marketplace x Full Service) ----------
// `data` (AAAA-MM-DD, opcional): o modelo VIGENTE naquele dia, não o atual.
export const dashExecModeloLogistico = (unidadeId, data) => getJson(`${DEX}/unidades/${unidadeId}/modelo-logistico${data ? `?data=${encodeURIComponent(data)}` : ""}`);
export const dashExecHistoricoModelo = (unidadeId) => getJson(`${DEX}/unidades/${unidadeId}/modelo-logistico/historico`);
export async function dashExecAtualizarModeloLogistico(unidadeId, dados) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}${DEX}/unidades/${unidadeId}/modelo-logistico`, {
    method: "PUT", headers: await comAuth({ "Content-Type": "application/json" }), body: JSON.stringify(dados),
  });
  return tratar(r, g);
}

// ---------- Lançamento de faturamento mensal (distribuição p/ meses históricos) ----------
export const dashExecPreviewLancamentoMensal = (dados) => postJson(`${DEX}/lancamentos-mensais`, { ...dados, confirmar: false });
export const dashExecConfirmarLancamentoMensal = (dados) => postJson(`${DEX}/lancamentos-mensais`, { ...dados, confirmar: true });
export const dashExecLancamentoMensal = (f) => getJson(`${DEX}/lancamentos-mensais${qs(f)}`);
export async function dashExecAtualizarLancamentoMensal(id, dados) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}${DEX}/lancamentos-mensais/${id}`, {
    method: "PUT", headers: await comAuth({ "Content-Type": "application/json" }), body: JSON.stringify(dados),
  });
  return tratar(r, g);
}
export const dashExecExcluirLancamentoMensal = (id, dados) => postJson(`${DEX}/lancamentos-mensais/${id}/excluir`, dados);

// ---------- Reset de dia (SÓ em unidade de teste) ----------
export const dashExecPreviewResetTeste = (unidadeId, data) => postJson(`${DEX}/unidades/${unidadeId}/reset-teste`, { data, confirmar: false });
export const dashExecConfirmarResetTeste = (unidadeId, data) => postJson(`${DEX}/unidades/${unidadeId}/reset-teste`, { data, confirmar: true });

// ---------- Bonificação Mensal (metas + lançamentos diários + importação Visio) ----------
const BM = "/api/v1/bonificacao-mensal";
export const bonifMes = (f) => getJson(`${BM}/mes${qs(f)}`);
export const bonifMetas = () => getJson(`${BM}/metas`);
export const bonifHistorico = (f) => getJson(`${BM}/historico${qs(f)}`);
export const bonifLancamento = (data) => getJson(`${BM}/lancamentos/${encodeURIComponent(data)}`);
export const bonifSalvarLancamento = (dados) => postJson(`${BM}/lancamentos`, dados);
export const bonifExcluirLancamento = (data, motivo) => postJson(`${BM}/lancamentos/${encodeURIComponent(data)}/excluir`, { motivo });
export const bonifImportacoes = () => getJson(`${BM}/importacoes`);
export const bonifArquivoImportacao = (id) => getJson(`${BM}/importacoes/${id}/arquivo`);
export const bonifImportarPreview = (payload) => postJson(`${BM}/importar/preview`, payload);
export const bonifImportarConfirmar = (payload) => postJson(`${BM}/importar`, payload);
export const bonifSalvarMeta = (indicador, dados) => postJson(`${BM}/metas/${encodeURIComponent(indicador)}`, dados);
// Indicadores manuais (REV/Pesquisas/Nota iFood/Pedidos com chamado) — calendário diário, igual à Visio.
export const bonifCalendarioIndicador = (indicador, f) => getJson(`${BM}/indicadores/${encodeURIComponent(indicador)}/calendario${qs(f)}`);
export const bonifHistoricoMensalIndicador = (indicador, f) => getJson(`${BM}/indicadores/${encodeURIComponent(indicador)}/historico${qs(f)}`);
export const bonifSalvarValorDiaIndicador = (indicador, dados) => postJson(`${BM}/indicadores/${encodeURIComponent(indicador)}`, dados);
// REV: 1 valor por unidade+mês (migration 052), não mais diário.
// Leitura vem embutida em bonifMes() (campo revMensal); esta é só a escrita.
export const bonifSalvarRevMensal = (dados) => postJson(`${BM}/rev`, dados);
// Fechamento mensal OFICIAL do Mix (migration 074): "Relatório de Produtos"
// mensal da Visio. Leitura vem embutida em bonifMes() (campo fechamentoMensal).
// Fechamento mensal Visio (arquitetura v3.1): F3 = só PRÉVIA (2 relatórios
// mensais). Confirmação/gravação + snapshot entram na F4. As rotas manual/
// excluir/arquivo foram removidas — o fechamento definitivo é sempre pelos
// dois relatórios da Visio, nunca digitado à mão.
export const bonifFechamentoMensalPreview = (payload) => postJson(`${BM}/fechamento-mensal/preview`, payload);
export const bonifFechamentoMensalConfirmar = (payload) => postJson(`${BM}/fechamento-mensal`, payload);
// Consolidar acompanhamento diário: fecha um mês acompanhado dia a dia
// congelando o cálculo ao vivo (snapshot origem 'acompanhamento_diario').
// Não recebe PDFs — só a competência.
export const bonifFechamentoMensalConsolidar = ({ ano, mes }) => postJson(`${BM}/fechamento-mensal/consolidar`, { ano, mes });
// Reabrir um fechamento mensal: volta a competência FECHADA ao cálculo ao vivo
// (nada é apagado — o snapshot da versão vigente continua no histórico). Motivo
// obrigatório (backend exige >= 3 caracteres). Permissão: bonificacao_mensal.excluir.
export const bonifFechamentoMensalReabrir = ({ ano, mes, motivo }) => postJson(`${BM}/fechamento-mensal/reabrir`, { ano, mes, motivo });

// ---------- Parser Food Delivery (importação + conciliação de taxas de entregador) ----------
const PFD = "/api/v1/parser-food-delivery";
export const pfdPeriodo = (dataInicio, dataFim) => getJson(`${PFD}/periodo${qs({ dataInicio, dataFim })}`);
export const pfdCobertura = (dataInicio, dataFim) => getJson(`${PFD}/cobertura${qs({ dataInicio, dataFim })}`);
export const pfdImportacoes = () => getJson(`${PFD}/importacoes`);
export const pfdImportacaoDetalhe = (id) => getJson(`${PFD}/importacoes/${id}`);
export const pfdArquivoImportacao = (id) => getJson(`${PFD}/importacoes/${id}/arquivo`);
export const pfdImportarPreview = (payload) => postJson(`${PFD}/importar/preview`, payload);
export const pfdConciliarPreview = (payload) => postJson(`${PFD}/conciliar/preview`, payload);
export const pfdConciliarConfirmar = (payload) => postJson(`${PFD}/conciliar/confirmar`, payload);
export const pfdEditarCodigos = (id, codigosSemTaxa) => postJson(`${PFD}/importacoes/${id}/codigos-sem-taxa`, { codigosSemTaxa });
export const pfdAlterarClassificacao = (id, pedidoId, { classificacaoFinal, motivo }) =>
  postJson(`${PFD}/importacoes/${id}/pedidos/${pedidoId}/classificacao`, { classificacaoFinal, motivo });
export const pfdExcluirImportacao = (id, motivo) => postJson(`${PFD}/importacoes/${id}/excluir`, { motivo });

// Camada de ajustes operacionais (migration 079): entregadores mestre + lançamentos.
export const pfdCatalogos = () => getJson(`${PFD}/catalogos`);
export const pfdEntregadores = (incluirInativos) => getJson(`${PFD}/entregadores${qs({ incluirInativos: incluirInativos ? "true" : "" })}`);
export const pfdEntregadorCriar = (nome) => postJson(`${PFD}/entregadores`, { nome });
export const pfdEntregadorEditar = (id, patch) => patchJson(`${PFD}/entregadores/${id}`, patch);
export const pfdEntregadoresSugestoes = () => getJson(`${PFD}/entregadores/sugestoes`);
export const pfdEntregadoresReconhecer = (nomes) => postJson(`${PFD}/entregadores/reconhecer`, { nomes });
export const pfdLancamentos = (f = {}) => getJson(`${PFD}/lancamentos${qs(f)}`);
export const pfdLancamentoCriar = (payload) => postJson(`${PFD}/lancamentos`, payload);
export const pfdLancamentoEditar = (id, payload) => patchJson(`${PFD}/lancamentos/${id}`, payload);
export const pfdLancamentoExcluir = (id, motivo) => postJson(`${PFD}/lancamentos/${id}/excluir`, { motivo });
export const pfdLancamentoRestaurar = (id) => postJson(`${PFD}/lancamentos/${id}/restaurar`, {});
export const pfdLancamentoHardDelete = (id, motivo) => delJson(`${PFD}/lancamentos/${id}`, { motivo });

// ---------- Martin Brower (integração com o portal da distribuidora) ----------
// Nenhuma credencial trafega aqui na fase atual: a sincronização automatizada
// depende de MB_PLAYWRIGHT_ENABLED no backend, e enquanto estiver desligada o
// formulário de senha nem é exibido.
const MB = "/api/v1/integracoes/martin-brower";

export const mbConfiguracao   = () => getJson(`${MB}/settings`);
export const mbProdutos       = (f) => getJson(`${MB}/products${qs(f)}`);
export const mbHistoricoPrecos = (f) => getJson(`${MB}/price-history${qs(f)}`);
export const mbHistoricoSincronizacoes = () => getJson(`${MB}/sync-history`);
export const mbSemVinculo     = () => getJson(`${MB}/unlinked`);
export const mbStatusSessao   = (sessionId) => getJson(`${MB}/${sessionId}/status`);

export async function mbSalvarConfiguracao(dados) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}${MB}/settings`, {
    method: "PUT", headers: await comAuth({ "Content-Type": "application/json" }), body: JSON.stringify(dados),
  });
  return tratar(r, g);
}
export const mbVincular = (dados) => postJson(`${MB}/links`, dados);
export async function mbDesvincular(mbProdutoId) {
  return tratar(await fetch(`${API_BASE}${MB}/links/${mbProdutoId}`, { method: "DELETE", headers: await comAuth() }));
}

// Importação manual do JSON de loadItens — ferramenta TEMPORÁRIA de teste,
// usada para validar normalização/filtros/upsert enquanto o worker não existe.
export const mbImportarManual = (payload) => postJson(`${MB}/import-manual`, payload);

// Sincronização automatizada (Fase 3). Só respondem com o worker habilitado.
export const mbIniciarSincronizacao = (credenciais) => postJson(`${MB}/start`, credenciais);
export const mbInformarCodigo = (sessionId, codigo) => postJson(`${MB}/${sessionId}/code`, { codigo });
export const mbCancelarSincronizacao = (sessionId) => postJson(`${MB}/${sessionId}/cancel`, {});

// ---------- iFood (integração oficial — OAuth distribuído + Merchant read-only) ----------
// Nenhum token/secret/verifier trafega aqui: o backend só devolve userCode +
// URLs + prazo (oauth/start), status sanitizado (status) e merchants
// sanitizados (merchants) — ver backend/src/modules/ifood/ifood.controller.js.
const IFOOD = "/api/v1/integracoes/ifood";

export const ifoodStatus = () => getJson(`${IFOOD}/status`);
// `alvo` (opcional) escolhe UMA loja adicional da unidade para a autorização independente (credencial própria): `lojaId` (id da lista do
// /status — o que a tela usa) ou `merchantId` (operações). Sem `alvo` o corpo é exatamente { appType }: o fluxo da conexão não muda.
export const ifoodOauthStart = (appType, { lojaId, merchantId } = {}) =>
  postJson(`${IFOOD}/oauth/start`, { appType, ...(lojaId ? { lojaId } : {}), ...(merchantId ? { merchantId } : {}) });
export const ifoodOauthComplete = (appType, sessionId, authorizationCode) =>
  postJson(`${IFOOD}/oauth/complete`, { appType, sessionId, authorizationCode });
export const ifoodMerchants = () => getJson(`${IFOOD}/merchants`);
export const ifoodMerchantDetalhe = (merchantId) => getJson(`${IFOOD}/merchants/${encodeURIComponent(merchantId)}`);
export const ifoodVincularMerchant = (merchantId) => postJson(`${IFOOD}/merchants/link`, { merchantId });
// Vínculo MANUAL da loja (unidade só com o app de pedidos): o gestor informa o ID do Portal do Parceiro e
// depois o confere. Nenhuma das duas chama o iFood; a validação final não é feita por esta tela.
// (Corrigir o ID = informar de novo: o servidor encerra o anterior.)
export const ifoodInformarLoja = (merchantId) => postJson(`${IFOOD}/merchants/manual`, { merchantId });
export const ifoodConferirLoja = (merchantId) => postJson(`${IFOOD}/merchants/manual/conferir`, { merchantId });
// Autoatendimento do app Order: verifica/ativa a loja provada pelo token desta unidade. `ref` (opcional) = loja escolhida (ref opaco do /status).
export const ifoodAtivarPedidos = (ref = null) => postJson(`${IFOOD}/pedidos/ativacao`, ref ? { ref } : {});
// Desconecta UMA conexão (`conexaoId` do /status). Sem `conexaoId` só vale para a unidade com uma conexão só (o servidor recusa se houver mais de uma).
export const ifoodDesconectar = (conexaoId = null) => delJson(`${IFOOD}/${conexaoId ? `?conexaoId=${encodeURIComponent(conexaoId)}` : ""}`);
// Pedidos iFood da unidade — leitura do banco local (estado oficial vindo dos eventos); não chama o iFood.
export const ifoodPedidos = () => getJson(`${IFOOD}/pedidos`);
// Checklist Operacional — resumo do dia da unidade do contexto (só leitura; tenant vem do Context Token).
export const obterResumoChecklist = () => getJson("/api/v1/checklist-operacional/resumo");
// Metas da unidade (fonte única no servidor). `versao` = a que a tela tinha: outra versão no servidor = 409 METAS_CONFLITO.
const CHECKLIST = "/api/v1/checklist-operacional";
export const obterMetasChecklist = () => getJson(`${CHECKLIST}/metas`);
export async function salvarMetasChecklist({ versao, metas, origem }) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}${CHECKLIST}/metas`, {
    method: "PUT", headers: await comAuth({ "Content-Type": "application/json" }), body: JSON.stringify({ versao, metas, ...(origem ? { origem } : {}) }),
  });
  return tratar(r, g);
}
export const obterHistoricoMetasChecklist = () => getJson(`${CHECKLIST}/metas/historico`);
// Dashboard Operacional: período/etapa são só FILTRO (a unidade vem do contexto). O Excel é o MESMO cálculo.
export const obterDashboardChecklist = (filtro) => getJson(`${CHECKLIST}/dashboard${qs(filtro)}`);
// Dashboard Operacional 2.0 — pedidos e Ficha 360° (chave OPACA; o orderId nunca sai do servidor), fechamento diário e
// WhatsApp SOMENTE simulado. A unidade continua vindo do contexto.
export const obterPedidosOperacionais = (filtro) => getJson(`${CHECKLIST}/pedidos${qs(filtro)}`);
export const obterFichaPedido = (chave) => getJson(`${CHECKLIST}/pedidos/${encodeURIComponent(chave)}`);
export const listarFechamentosOperacionais = (competencia) => getJson(`${CHECKLIST}/fechamentos${qs(competencia ? { competencia } : {})}`);
export const obterFechamentoOperacional = (id) => getJson(`${CHECKLIST}/fechamentos/${encodeURIComponent(id)}`);
export const gerarFechamentoOperacional = ({ competencia, motivo, reprocessar }) =>
  postJson(`${CHECKLIST}/fechamentos`, { competencia, ...(motivo ? { motivo } : {}), ...(reprocessar ? { reprocessar: true } : {}) });
export const obterPreviaWhatsappFechamento = (id) => getJson(`${CHECKLIST}/fechamentos/${encodeURIComponent(id)}/whatsapp`);
export const simularWhatsappFechamento = (id) => postJson(`${CHECKLIST}/fechamentos/${encodeURIComponent(id)}/whatsapp/simular`, {});
export async function exportarFechamentoExcel(id) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}${CHECKLIST}/fechamentos/${encodeURIComponent(id)}/exportar.xlsx`, { headers: await comAuth() });
  if (!r.ok) return tratar(r, g);
  const nomeArquivo = (r.headers.get("content-disposition") || "").match(/filename="([A-Za-z0-9._-]+)"/)?.[1] ?? "Fechamento-Operacional.xlsx";
  return { blob: await r.blob(), nomeArquivo };
}
export async function exportarDashboardChecklistExcel(filtro) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}${CHECKLIST}/dashboard/exportar.xlsx${qs(filtro)}`, { headers: await comAuth() });
  if (!r.ok) return tratar(r, g);
  const nomeArquivo = (r.headers.get("content-disposition") || "").match(/filename="([A-Za-z0-9._-]+)"/)?.[1] ?? "Checklist-Operacional.xlsx";
  return { blob: await r.blob(), nomeArquivo };
}

// Financial (Fase 2 — Homologação, só leitura). merchantId NUNCA é enviado
// daqui — o backend resolve sempre da conexão da unidade.
export const ifoodFinancialSales = (inicio, fim, page = 1) =>
  getJson(`${IFOOD}/financial/sales${qs({ inicio, fim, page })}`);
// inicio/fim são opcionais aqui (o backend usa "hoje" se nenhum for informado).
export const ifoodFinancialEvents = (inicio, fim, page = 1, size = 100) =>
  getJson(`${IFOOD}/financial/events${qs({ inicio, fim, page, size })}`);
// inicio/fim são SEMPRE obrigatórios aqui (sem default). `modo`: "calculo"
// (período de liquidação, padrão) ou "pagamento" (data de pagamento).
export const ifoodFinancialSettlements = (modo, inicio, fim) =>
  getJson(`${IFOOD}/financial/settlements${qs({ modo, inicio, fim })}`);

// Reconciliation (mês fechado, síncrona) x Reconciliation On Demand
// (assíncrona: solicita -> o backend registra o requestId -> a UI acompanha com
// polling + backoff). Contratos DIFERENTES — nunca misture as chamadas.
export const ifoodFinancialReconciliation = (competencia) =>
  getJson(`${IFOOD}/financial/reconciliation${qs({ competencia })}`);
export const ifoodFinancialReconciliationOnDemandSolicitar = (competencia) =>
  postJson(`${IFOOD}/financial/reconciliation/on-demand`, { competencia });
export const ifoodFinancialReconciliationOnDemandStatus = (requestId) =>
  getJson(`${IFOOD}/financial/reconciliation/on-demand/${encodeURIComponent(requestId)}`);
// Solicitação vigente (< 24h) da unidade para a competência — retoma o acompanhamento após reload. null = nenhuma.
export const ifoodFinancialReconciliationOnDemandAtual = (competencia) =>
  getJson(`${IFOOD}/financial/reconciliation/on-demand${qs({ competencia })}`);
// CSV de conciliação via proxy autenticado do backend — a URL assinada do iFood nunca chega ao navegador.
export const ifoodFinancialReconciliationOnDemandArquivo = async (requestId) => {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}${IFOOD}/financial/reconciliation/on-demand/${encodeURIComponent(requestId)}/arquivo`, { headers: await comAuth() });
  if (!r.ok) return tratar(r, g); // lança o erro do backend (mensagem + codigo)
  const nomeArquivo = (r.headers.get("content-disposition") || "").match(/filename="([A-Za-z0-9._-]+)"/)?.[1] ?? null;
  return { blob: await r.blob(), nomeArquivo };
};

// Anticipation — SOMENTE LEITURA (nenhuma função de solicitar antecipação
// existe aqui). `modo`: "calculo" (período de cálculo, padrão) ou
// "pagamento" (data do pagamento antecipado) — mesmo par mutuamente
// exclusivo de Settlements.
export const ifoodFinancialAnticipations = (modo, inicio, fim) =>
  getJson(`${IFOOD}/financial/anticipations${qs({ modo, inicio, fim })}`);

// Bloco H — Conciliação Financeira consolidada (Sales/Events/Settlements/
// Reconciliation/Anticipation). `competencia` opcional (o backend deriva de
// `inicio` quando ausente).
export const ifoodFinancialConciliation = (inicio, fim, competencia) =>
  getJson(`${IFOOD}/financial/conciliation${qs({ inicio, fim, competencia })}`);

// ---------- Agente Crescer (assistente de IA — Fase 1.5+, só consulta/análise) ----------
// Histórico curto DESTA conversa (ver agente.service.js) — conversationId
// null/ausente = inicia uma conversa nova; o servidor sempre devolve o id
// (novo ou reaproveitado) para a próxima chamada.
//
// `pageContext` (Etapa F) é opcional e SEMPRE derivado do estado real da UI
// (ver agentePageContext.js) — nunca digitado livremente pelo usuário, nunca
// carrega organizacaoId/unidadeId/permissões (o backend rejeitaria de todo
// jeito — ver agente.pageContext.js#sanitizarPageContext — mas o frontend
// nem tenta mandar).
export const agenteMensagem = (mensagem, conversationId, pageContext = null) =>
  postJson(`/api/v1/agente/mensagem`, { mensagem, conversationId: conversationId ?? null, pageContext: pageContext ?? undefined });
export const agenteHistorico = (conversationId) => getJson(`/api/v1/agente/conversas/${encodeURIComponent(conversationId)}`);

export async function health() {
  return getJson("/health");
}

// ---------- Central de Notificações (Configurações 2.0) ----------
// O recorte (empresa/unidade) vem SEMPRE da sessão no servidor (D-3); daqui só saem ids do alvo e as escolhas do gestor.
const NOTIF = "/api/v1/notificacoes";
export const notificacoesResumo = () => getJson(`${NOTIF}/resumo`);
export const notificacoesCategorias = () => getJson(`${NOTIF}/categorias`);
export const notificacoesDestinatarios = () => getJson(`${NOTIF}/destinatarios`);
export const notificacoesHistorico = (unidadeId = null) => getJson(`${NOTIF}/historico${unidadeId ? `?unidadeId=${encodeURIComponent(unidadeId)}` : ""}`);
export const notificacoesConsentimentos = () => getJson(`${NOTIF}/consentimentos`);
export const notificacoesAuditoria = () => getJson(`${NOTIF}/auditoria`);
export const notificacoesConvidar = (dados) => postJson(`${NOTIF}/convites`, dados);
export const notificacoesCancelarConvite = (id) => postJson(`${NOTIF}/convites/${encodeURIComponent(id)}/cancelar`, {});
export const notificacoesSuspender = (destinatarioId, dados) => postJson(`${NOTIF}/destinatarios/${encodeURIComponent(destinatarioId)}/suspensao`, dados);
export const notificacoesVincularLegado = (destinatarioId, dados) => postJson(`${NOTIF}/destinatarios/${encodeURIComponent(destinatarioId)}/vincular-unidade`, dados);
export const notificacoesPedidoRevogacao = (destinatarioId, dados) => postJson(`${NOTIF}/destinatarios/${encodeURIComponent(destinatarioId)}/pedido-revogacao`, dados);
export async function notificacoesPreferencias(destinatarioId, dados) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}${NOTIF}/destinatarios/${encodeURIComponent(destinatarioId)}/preferencias`, {
    method: "PUT", headers: await comAuth({ "Content-Type": "application/json" }), body: JSON.stringify(dados ?? {}),
  });
  return tratar(r, g);
}

// ---------- Usuários: convites por e-mail (D-14) ----------
export const listarConvitesUsuario = () => getJson(`/api/v1/usuarios/convites`);
export const revogarConviteUsuario = (id) => delJson(`/api/v1/usuarios/convites/${encodeURIComponent(id)}`);

// ---------- Foody Delivery: administração da integração (Configurações → Integrações) ----------
// Empresa/unidade vêm do Context Token. O token Foody só sai daqui no CORPO de um POST (nunca na URL) e nunca volta.
// Nenhuma destas chamadas coleta pedidos: a sincronização é outra flag, no servidor.
const FOODY = "/api/v1/integracoes/foody";
const idFoody = (v) => encodeURIComponent(String(v ?? ""));
export const foodyEstado = () => getJson(`${FOODY}/estado`);
export const foodyCadastrar = (token, pontoColetaEsperado = null) => postJson(`${FOODY}/conexao`, { token, pontoColetaEsperado });
export const foodySubstituirToken = (token, motivo = null) => postJson(`${FOODY}/conexao/token`, { token, motivo });
export const foodyAtivar = () => postJson(`${FOODY}/conexao/ativar`, {});
export const foodyPausar = (motivo = null) => postJson(`${FOODY}/conexao/pausar`, { motivo });
export const foodyRevogar = (motivo) => postJson(`${FOODY}/conexao/revogar`, { motivo });
export async function foodyPontoColeta(pontoColetaEsperado) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}${FOODY}/conexao/ponto-coleta`, {
    method: "PUT", headers: await comAuth({ "Content-Type": "application/json" }), body: JSON.stringify({ pontoColetaEsperado }),
  });
  return tratar(r, g);
}
export const foodyDestinosPossiveis = () => getJson(`${FOODY}/destinos-possiveis`);
export const foodyPropor = (dados) => postJson(`${FOODY}/compartilhamentos`, dados);
export const foodyAprovar = (id) => postJson(`${FOODY}/compartilhamentos/${idFoody(id)}/aprovar`, {});
export const foodyRevogarCompartilhamento = (id, motivo) => postJson(`${FOODY}/compartilhamentos/${idFoody(id)}/revogar`, { motivo });
export const foodyTriagemDias = (conexaoId) => getJson(`${FOODY}/conexoes/${idFoody(conexaoId)}/triagem/dias`);
export const foodyTriagem = (conexaoId, competencia) => getJson(`${FOODY}/conexoes/${idFoody(conexaoId)}/triagem?competencia=${encodeURIComponent(competencia)}`);
export const foodyTriagemDecisoes = (conexaoId) => getJson(`${FOODY}/conexoes/${idFoody(conexaoId)}/triagem/decisoes`);
// Sincronização MANUAL (piloto em sombra): só a titular; a chave de idempotência evita reenvio duplicado por clique repetido.
export const foodySincronizacoes = () => getJson(`${FOODY}/sincronizacoes`);
/** Prévia (somente leitura) da recuperação de um mês: AAAA-MM. */
export const foodyPreviaMes = (mes) => getJson(`${FOODY}/sincronizacoes/previa-mes${qs({ mes })}`);
export async function foodySincronizar({ competencias, motivo = null }, chave) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}${FOODY}/sincronizacoes`, {
    method: "POST", headers: await comAuth({ "Content-Type": "application/json", "Idempotency-Key": chave }), body: JSON.stringify({ competencias, motivo }),
  });
  return tratar(r, g);
}
export const foodyDecidir = (conexaoId, foodyUid, operacao, motivo) =>
  postJson(`${FOODY}/conexoes/${idFoody(conexaoId)}/triagem/${idFoody(foodyUid)}/decisao`, { operacao, motivo });

// MOVA CORE F2 — vínculo do WhatsApp com a conta (a rota só existe com MOVA_CORE_VINCULO_HABILITADO=1; desligada ⇒ 404 e a seção some).
const MOVA_VINCULO = "/api/v1/mova/vinculo";
export const movaVinculoMeu = () => getJson(`${MOVA_VINCULO}/meu`);
export const movaVinculoGerarCodigo = () => postJson(`${MOVA_VINCULO}/codigo`, {});
export const movaVinculoRevogar = (vinculoId, motivo = null) => postJson(`${MOVA_VINCULO}/revogar`, { vinculoId, motivo });
export const movaVinculoAdmin = () => getJson(`${MOVA_VINCULO}/admin`);
export const movaVinculoAprovar = (entradaId, perfilId) => postJson(`${MOVA_VINCULO}/admin/aprovar`, { entradaId, perfilId });

// ---------------------------------------------------------------- Produtos / CMV 2.0 (módulo products_cmv_v2)
async function putJson(url, body) {
  const g = geracaoContexto();
  const r = await fetch(`${API_BASE}${url}`, { method: "PUT", headers: await comAuth({ "Content-Type": "application/json" }), body: JSON.stringify(body) });
  return tratar(r, g);
}
const PC = "/api/v1/produtos/cmv";
const dd = async (p) => (await p)?.data;
export const cmv2Saude = () => dd(getJson(`${PC}/saude`));
export const cmv2Catalogo = () => dd(getJson(`${PC}/catalogo`));
export const cmv2Disponibilidade = (ids, status) => dd(putJson(`${PC}/disponibilidade`, { ids, status }));
export const cmv2PrecoEmpresas = () => dd(getJson(`${PC}/precos/empresas`));
export const cmv2PrecoPrevia = (corpo) => dd(postJson(`${PC}/precos/previa`, corpo));
export const cmv2PrecoAplicar = (corpo) => dd(postJson(`${PC}/precos/aplicar`, corpo));
export const cmv2Quantidades = () => dd(getJson(`${PC}/quantidades`));
export const cmv2PreviaQuantidades = (itens) => dd(postJson(`${PC}/quantidades/previa`, { itens }));
export const cmv2CorrigirQuantidades = (itens, justificativa) => dd(postJson(`${PC}/quantidades/corrigir`, { itens, justificativa }));
export const cmv2DesfazerQuantidades = (lote) => dd(postJson(`${PC}/quantidades/lotes/${encodeURIComponent(lote)}/desfazer`, {}));
export const cmv2DecidirQuantidade = (linha, decisao, justificativa) => dd(postJson(`${PC}/quantidades/${encodeURIComponent(linha)}/decisao`, { decisao, justificativa }));
export const cmv2Composicao = (id) => dd(getJson(`${PC}/fichas/${encodeURIComponent(id)}/composicao`));
export const cmv2Insumos = () => dd(getJson(`${PC}/insumos`));
export const cmv2Buffet = () => dd(getJson(`${PC}/buffet`));
export const cmv2Revisao = () => dd(getJson(`${PC}/revisao-comercial`));
export const cmv2ValidarCardapio = () => dd(postJson(`${PC}/revisao-comercial/validar`, {}));
export const cmv2Pendencias = () => dd(getJson(`${PC}/pendencias`));
export const cmv2PreviaRendimentos = (sobrescritas = {}) => dd(postJson(`${PC}/rendimentos/previa`, { sobrescritas }));
export const cmv2AplicarRendimentos = (itens) => dd(postJson(`${PC}/rendimentos/aplicar`, { itens }));
export const cmv2PreviaCustoZero = (insumoId) => dd(getJson(`${PC}/custo-zero/${encodeURIComponent(insumoId)}/previa`));
export const cmv2DefinirCustoZero = (insumoId, declarar, motivo) => dd(postJson(`${PC}/custo-zero/${encodeURIComponent(insumoId)}`, { declarar, motivo }));
export const cmv2ValidarAproveitamento = (insumo_id, entrada) => dd(postJson(`${PC}/aproveitamento/validar`, { insumo_id, entrada }));
export const cmv2Rascunhos = () => dd(getJson(`${PC}/rascunhos`));
export const cmv2Rascunho = (id) => dd(getJson(`${PC}/rascunhos/${encodeURIComponent(id)}`));
export const cmv2SalvarRascunho = (id, corpo) => dd(id ? putJson(`${PC}/rascunhos/${encodeURIComponent(id)}`, corpo) : postJson(`${PC}/rascunhos`, corpo));
export const cmv2ExcluirRascunho = (id) => dd(delJson(`${PC}/rascunhos/${encodeURIComponent(id)}`));
export const cmv2PreviaHomologacao = () => dd(getJson(`${PC}/homologacao/previa`));
export const cmv2HomologarLote = (ids, observacao) => dd(postJson(`${PC}/homologacao/lote`, { ids, observacao }));
export const cmv2Versoes = (id) => dd(getJson(`${PC}/fichas/${encodeURIComponent(id)}/versoes`));
export const cmv2CompararVersoes = (id, de, para) => dd(getJson(`${PC}/fichas/${encodeURIComponent(id)}/versoes/comparar?de=${encodeURIComponent(de)}&para=${encodeURIComponent(para)}`));
export const cmv2RestaurarVersao = (id, numero) => dd(postJson(`${PC}/fichas/${encodeURIComponent(id)}/versoes/${encodeURIComponent(numero)}/restaurar`, {}));
export const cmv2CriarFicha = (corpo) => dd(postJson(`${PC}/fichas`, corpo));
export const cmv2Recuperacao = (id) => dd(getJson(`${PC}/fichas/${encodeURIComponent(id)}/recuperacao`));
// Edição interativa: leitura do editor, prévias (não gravam) e salvamento da composição num único comando.
export const cmv2Editor = (id) => dd(getJson(`${PC}/fichas/${encodeURIComponent(id)}/editor`));
export const cmv2Previa = (id, corpo) => dd(postJson(`${PC}/fichas/${encodeURIComponent(id)}/previa`, corpo));
export const cmv2PreviaInsumo = (id, corpo) => dd(postJson(`${PC}/insumos/${encodeURIComponent(id)}/previa`, corpo));
export const cmv2SalvarComposicao = (id, corpo) => dd(putJson(`${PC}/fichas/${encodeURIComponent(id)}/composicao`, corpo));
export const cmv2SalvarRendimento = (id, corpo) => dd(putJson(`${PC}/fichas/${encodeURIComponent(id)}/rendimento`, corpo));
export const cmv2SalvarMaoDeObra = (id, corpo) => dd(putJson(`${PC}/fichas/${encodeURIComponent(id)}/mao-de-obra`, corpo));
export const cmv2Categorias = () => dd(getJson(`${PC}/categorias`));
export const cmv2SalvarCategoria = (id, nome) => dd(putJson(`${PC}/fichas/${encodeURIComponent(id)}/categoria`, { nome }));
export const cmv2Simular = (id, corpo) => dd(postJson(`${PC}/fichas/${encodeURIComponent(id)}/simular`, corpo));
export const cmv2DefinirPreco = (id, corpo) => dd(putJson(`${PC}/fichas/${encodeURIComponent(id)}/preco`, corpo));
// Ficha operacional (2.1)
export const cmv2Operacional = (id) => dd(getJson(`${PC}/fichas/${encodeURIComponent(id)}/operacional`));
export const cmv2SalvarOperacional = (id, corpo) => dd(putJson(`${PC}/fichas/${encodeURIComponent(id)}/operacional`, corpo));
export const cmv2EnviarFoto = (id, corpo) => dd(postJson(`${PC}/fichas/${encodeURIComponent(id)}/fotos`, corpo));
export const cmv2Producao = (id) => dd(getJson(`${PC}/fichas/${encodeURIComponent(id)}/producao`));
export const cmv2Escalar = (id, alvo) => dd(postJson(`${PC}/fichas/${encodeURIComponent(id)}/escalar`, alvo));

// Estoque 2.0 (piloto, módulo inventory_v2). Empresa/unidade vêm do contexto da sessão no backend.
const ES = "/api/v1/estoque";
const estQs = (o) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o ?? {})) if (v != null && v !== "") p.set(k, v); const t = p.toString(); return t ? `?${t}` : ""; };
const eid = (v) => encodeURIComponent(v);
export const estResumo = () => dd(getJson(`${ES}/resumo`));
export const estAtivar = (locais) => dd(postJson(`${ES}/ativar`, { locais }));
export const estCriarLocal = (b) => dd(postJson(`${ES}/locais`, b));
export const estEditarLocal = (id, b) => dd(patchJson(`${ES}/locais/${eid(id)}`, b));
export const estSaldos = () => dd(getJson(`${ES}/saldos`));
export const estMovimentacoes = (f) => dd(getJson(`${ES}/movimentacoes${estQs(f)}`));
export const estLancar = (b) => dd(postJson(`${ES}/movimentacoes`, b));
export const estEstornar = (id, b) => dd(postJson(`${ES}/movimentacoes/${eid(id)}/estorno`, b));
export const estTransferir = (b) => dd(postJson(`${ES}/transferencias`, b));
export const estFornecedores = () => dd(getJson(`${ES}/fornecedores`));
export const estInventarios = () => dd(getJson(`${ES}/inventarios`));
export const estCriarInventario = (b) => dd(postJson(`${ES}/inventarios`, b));
export const estInventario = (id) => dd(getJson(`${ES}/inventarios/${eid(id)}`));
export const estContar = (id, item, b) => dd(postJson(`${ES}/inventarios/${eid(id)}/itens/${eid(item)}/contagem`, b));
export const estEnviarRevisao = (id, versao) => dd(postJson(`${ES}/inventarios/${eid(id)}/revisao`, { versao }));
export const estRecontagem = (id, itens, motivo) => dd(postJson(`${ES}/inventarios/${eid(id)}/recontagem`, { itens, motivo }));
export const estAprovar = (id, b) => dd(postJson(`${ES}/inventarios/${eid(id)}/aprovar`, b));
export const estCancelarInventario = (id, motivo) => dd(postJson(`${ES}/inventarios/${eid(id)}/cancelar`, { motivo }));
export const estConciliar = () => dd(getJson(`${ES}/conciliacao`));
export const estCmvReal = (inicio, fim) => dd(getJson(`${ES}/cmv-real${estQs({ inicio, fim })}`));
export const estFechamentos = () => dd(getJson(`${ES}/fechamentos`));
export const estFechar = (b) => dd(postJson(`${ES}/fechamentos`, b));
// Página Produção (2.1): lista de fichas SEM custo (cozinha e gestão)
export const cmv2ListaProducao = () => dd(getJson(`${PC}/producao`));
