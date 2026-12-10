// 07/12 — COLABORADORES (Financeiro 3.0, migração 0040). Funções PURAS: dados da consulta → HTML escapado.
// Nada é calculado aqui: horas, divergências, estados e prévias chegam prontos do backend. Salários, CPF e valores por colaborador
// só aparecem pela leitura SENSÍVEL (ação própria + motivo + registro da consulta); sem ela, a tela mostra "•••".
import { competencia as nomeCompetencia, dataBR, esc, moeda } from "./formatar.js";
import { escalasDaGestao, hojeNaOperacao } from "./telasEscalas.js";
import { acompanhamentoFinanceiro, beneficiosDiarios, fluxoDoFechamento } from "./telasAcompanhamento.js";
import { barraSegmentada, barrasHorizontais, colunasMensais, hhmm, iniciais, jornadasDoServidor, linhaAcumulada, quatroMarcacoes, reguaDaJornada } from "./colaboradoresVisual.js";

// 09/12 — COLABORADORES 2.0: CINCO áreas (Visão geral, Equipe, Ponto e jornada, Folha e benefícios, Integrações). Cada visão
// usa UMA consulta principal e, em paralelo, consultas COMPLEMENTARES já existentes (nenhuma rota nova no servidor). Uma
// complementar que falha não derruba a tela: o bloco dela explica.
export const AREAS_COLABORADORES = Object.freeze([
  ["visao", "Visão geral"], ["equipe", "Equipe"], ["escalas", "Escalas"], ["ponto", "Ponto e jornada"], ["beneficios", "Benefícios"], ["fechamento", "Fechamento mensal"], ["integracoes", "Integrações"],
]);
/** Visões de cada área (a primeira é a padrão da área). */
export const VISOES_COLABORADORES = Object.freeze({
  visao: [["visao", "Painel"]],
  equipe: [["equipe", "Equipe"]],
  escalas: [["escalas", "Editor de escalas"]],
  ponto: [["calendario", "Calendário individual"], ["horas", "Horas da equipe"], ["comparativo", "AvanteOne × apuração"]],
  beneficios: [["vrvt", "VR/VT automático"], ["beneficios", "Benefícios registrados"]],
  fechamento: [["fluxo", "Fluxo do fechamento"], ["conferencia", "Conferência salarial"], ["fechamento", "Fechamento do mês"], ["acompanhamento", "Acompanhamento salarial"], ["folha", "Folha oficial"]],
  integracoes: [["integracoes", "AvanteOne"]],
});
export const SECAO_PADRAO_COLABORADORES = "visao";
/** Seção → endpoint PRINCIPAL (relativo a /api/fv2). */
export const ENDPOINT_COLABORADORES = Object.freeze({
  visao: "colaboradores/painel", equipe: "colaboradores", perfil: "colaboradores/perfil", calendario: "colaboradores/ponto", horas: "colaboradores/gestao",
  comparativo: "colaboradores/adicionais", acompanhamento: "colaboradores/gestao", conferencia: "colaboradores/conferencia-salarial", fechamento: "colaboradores/fechamento", folha: "colaboradores/folha",
  beneficios: "colaboradores/beneficios", integracoes: "colaboradores/integracoes", escalas: "colaboradores/escalas", vrvt: "colaboradores/beneficios-diarios", fluxo: "colaboradores/fluxo-fechamento",
});
/** Endereços de antes do 2.0 → visão nova (ligações e filtros guardados continuam funcionando). */
const SECAO_ANTIGA = Object.freeze({ gestao: "acompanhamento", painel: "visao", "visao-geral": "visao", cadastro: "equipe", ponto: "calendario", adicionais: "horas" });
export const normalizarSecao = (s) => { const x = SECAO_ANTIGA[s] ?? s; return ENDPOINT_COLABORADORES[x] ? x : SECAO_PADRAO_COLABORADORES; };
export const areaDaSecao = (s) => (s === "perfil" ? "equipe" : Object.entries(VISOES_COLABORADORES).find(([, v]) => v.some(([k]) => k === s))?.[0] ?? "visao");
const PRECISA_DE_PESSOA = new Set(["perfil", "calendario"]);

/** Consulta principal: [endpoint, parâmetros]. Perfil e calendário sem pessoa escolhida → a lista (para escolher). */
export function consultaPrincipalDeColaboradores(f = {}) {
  const secao = normalizarSecao(f.secao);
  if (PRECISA_DE_PESSOA.has(secao) && !f.colaborador) return ["colaboradores", {}];
  const comPessoa = PRECISA_DE_PESSOA.has(secao) ? { colaborador: f.colaborador, ...(f.origem ? { origem: f.origem } : {}) } : {};
  const escopo = secao === "fechamento" ? { escopo: f.escopo, cnpj: f.cnpj, lotacao: f.unidade } : secao === "equipe" && f.lotacao === "todas" ? { lotacao: "todas" } : {};
  const escala = secao === "escalas" && f.escala ? { escala: f.escala } : {};
  const vrvt = secao === "vrvt" ? Object.fromEntries(["tipo", "referencia", "quinzena", "inicio", "fim", "ajustes"].filter((n) => f[n]).map((n) => [n, f[n]])) : {};
  return [ENDPOINT_COLABORADORES[secao], { ...comPessoa, ...escopo, ...escala, ...vrvt }];
}

/** Consultas complementares da visão: { nome: [endpoint, parâmetros] } (todas já existentes e só de leitura). */
export function consultasComplementaresDeColaboradores(f = {}, competencia = "") {
  const secao = normalizarSecao(f.secao);
  const col = f.colaborador || null;
  const org = f.origem ? { origem: f.origem } : {}; // pessoa de OUTRA empresa: a leitura vai à unidade de origem (trava de lotação no servidor)
  const [a, m] = String(competencia ?? "").split("-").map(Number);
  const fim = a && m ? `${competencia}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, "0")}` : null;
  const jornada = col && fim ? { jornada: ["colaboradores/jornada", { colaborador: col, inicio: `${competencia}-01`, fim, ...org }] } : {};
  switch (secao) {
    case "visao": return { hoje: ["colaboradores/operacao-dia", {}], financeiro: ["colaboradores/acompanhamento-financeiro", {}], resumo: ["colaboradores", {}], gestao: ["colaboradores/gestao", {}], integracoes: ["colaboradores/integracoes", {}], externas: ["colaboradores/de-outras-empresas", {}], conferencia: ["colaboradores/conferencia-salarial", {}] };
    case "escalas": return { lista: ["colaboradores", {}] };
    case "vrvt": return { config: ["colaboradores/config-beneficios", {}], manuais: ["colaboradores/beneficios-manuais", {}], obrigacoes: ["colaboradores/beneficios-diarios/obrigacoes", Object.fromEntries(["tipo", "referencia", "quinzena", "inicio", "fim"].filter((n) => f[n]).map((n) => [n, f[n]]))] };
    case "fluxo": return {};
    case "equipe": return { gestao: ["colaboradores/gestao", {}], externas: ["colaboradores/de-outras-empresas", {}] };
    case "perfil": return col ? { ponto: ["colaboradores/ponto", { colaborador: col, ...org }], financeiro: ["colaboradores/acompanhamento-financeiro", {}], escala: ["colaboradores/escalas", {}], ...jornada } : {};
    case "calendario": return col ? { perfil: ["colaboradores/perfil", { colaborador: col, ...org }], ...jornada } : {};
    case "horas": return { adicionais: ["colaboradores/adicionais", {}], fechamento: ["colaboradores/fechamento", {}] };
    case "comparativo": return { integracoes: ["colaboradores/integracoes", {}], gestao: ["colaboradores/gestao", {}] };
    case "fechamento": return { gestao: ["colaboradores/gestao", {}], painel: ["colaboradores/painel", {}], folha: ["colaboradores/folha", {}], adicionais: ["colaboradores/adicionais", {}] };
    case "acompanhamento": return { resumo: ["colaboradores", {}], externas: ["colaboradores/de-outras-empresas", {}] };
    default: return {};
  }
}
const ESTADO_FOLHA = {
  IMPORTADA: ["Importada", "info"], PENDENTE_CONFERENCIA: ["Pendente de conferência", "alerta"], DIVERGENTE: ["Divergente", "erro"],
  CONFERIDA: ["Conferida", "ok"], APROVADA: ["Aprovada", "ok"], CONTABILIZADA: ["Contabilizada", "ok"], SUBSTITUIDA: ["Substituída", "neutro"],
};
const ORIGEM = { MARCACOES: "Marcações efetivas", PONTO_EXTERNO: "Sistema de ponto", DP: "Verbas do DP", FOLHA_OFICIAL: "Folha oficial", FINANCEIRO: "Lançado no Financeiro", ESTIMATIVA_SISTEMA: "Estimativa" };
const INCONSISTENCIA = { ENTRADA_SEM_SAIDA: "Entrada sem saída", SAIDA_SEM_ENTRADA: "Saída sem entrada", TURNO_IMPROVAVEL: "Turno improvável (mais de 16 h)" };
const ACAO_PREVIA = { CRIAR: ["Criaria conta nova", "info"], JA_EXISTE: ["Já existe (nada a fazer)", "ok"], ATUALIZAR_POR_AJUSTE: ["Valor mudou: ajuste", "alerta"], POSSIVEL_DUPLICIDADE: ["Possível duplicidade", "erro"], NADA_A_PAGAR: ["Nada a pagar", "neutro"] };

const pode = (ctx, p) => (ctx?.permissoes ?? []).includes(`financeiro_v2.${p}`);
const td = (rotulo, conteudo, classe = "") => `<td data-rotulo="${esc(rotulo)}"${classe ? ` class="${classe}"` : ""}>${conteudo}</td>`;
const valor = (c) => (c === null || c === undefined ? '<span class="valor valor--desconhecido" title="Visível só com a permissão de dados sensíveis">•••</span>' : `<span class="valor">${esc(moeda(c))}</span>`);
/** Valor de uma checagem de totais: horas chegam em SEGUNDOS, dias e empregados são contagens, o resto é dinheiro em centavos. */
export const valorDaChecagem = (nome, v) => {
  if (v === null || v === undefined) return "—";
  if (/horas$/i.test(nome)) { const seg = Math.abs(Number(v)); const h = Math.floor(seg / 3600); const m = Math.floor((seg % 3600) / 60); const s = seg % 60; return `${Number(v) < 0 ? "−" : ""}${h}h${String(m).padStart(2, "0")}${s ? `min${String(s).padStart(2, "0")}s` : ""}`; }
  if (/(dias|empregados)$/i.test(nome)) return String(v);
  return moeda(v);
};
const horas = (min) => (min === null || min === undefined ? "—" : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`);
const hseg = (seg) => (seg === null || seg === undefined ? "—" : `${Math.floor(seg / 3600)}h${String(Math.floor((seg % 3600) / 60)).padStart(2, "0")}${seg % 60 ? `min${String(seg % 60).padStart(2, "0")}s` : ""}`);
const cnpjFmt = (c) => (/^\d{14}$/.test(String(c ?? "")) ? String(c).replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : esc(c ?? "—"));
const ALERTA = {
  REFERENCIA_INCOMPATIVEL_COM_VALOR: "Referência em horas incompatível com o valor lançado", FALTA_NA_OBSERVACAO_SEM_HORAS: "Falta na observação com horas de falta zeradas",
  ATESTADO_NA_OBSERVACAO_SEM_DIAS: "Atestado na observação sem dias informados", PEDIDO_DE_DESLIGAMENTO_SEM_DATA_EFETIVA: "Pedido de desligamento sem data efetiva confirmada",
  LINHA_SEM_NOME_COM_VALORES: "Linha com valores e sem nome (não importada)", ABA_SEM_COLABORADORES_NOMEADOS: "Aba sem colaboradores nomeados (não importada)",
  ABA_FORA_DO_FORMATO: "Aba fora do formato do relatório (ignorada)", RUBRICA_SEM_MAPEAMENTO: "Rubrica do fornecedor sem mapeamento", CELULA_ILEGIVEL: "Célula ilegível",
  COMPETENCIA_CONFIRMADA_DIFERENTE_DA_DETECTADA: "Competência confirmada diferente da escrita no documento", OBSERVACAO_SEM_COLABORADOR: "Observação de pessoa fora da tabela",
};
const SITUACAO_CORR = { CONFIRMADA: ["Vinculado pelo identificador", "ok"], SUGERIDA: ["Mesmo nome — confirme", "alerta"], AMBIGUA: ["Mais de um cadastro", "erro"], SEM_CADASTRO: ["Sem cadastro", "erro"] };
const descricaoAlerta = (a) => `${esc(ALERTA[a.tipo] ?? a.tipo)}${a.nome ? ` — ${esc(a.nome)}` : ""}${a.aba ? ` — aba ${esc(a.aba)}` : ""}${a.codigo && !a.nome ? ` — código ${esc(a.codigo)}` : ""}${a.nota ? `<br><span class="nota">${esc(a.nota)}</span>` : ""}`;
const selo = ([rotulo, tom]) => `<span class="selo selo--${tom}">${esc(rotulo)}</span>`;
const chaveNova = (p) => `${p}-${Date.now().toString(36)}`;
const campo = (rotulo, nome, { tipo = "text", obrigatorio = false, extra = "" } = {}) => `<label>${esc(rotulo)} <input type="${tipo}" name="${esc(nome)}"${obrigatorio ? " required" : ""} ${extra}></label>`;
const oculto = (nome, v) => `<input type="hidden" name="${esc(nome)}" value="${esc(v ?? "")}">`;
const formAcao = ({ url, titulo, campos, aviso, rotulo }) => `<details class="card card--recolhivel"><summary><h3>${esc(titulo)}</h3></summary>
<form class="acao" data-acao="${esc(`/api/fv2/acoes${url}`)}" data-recarregar="lista">${campos}
<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> ${esc(aviso)}</label>
<button type="submit" class="botao botao--primario">${esc(rotulo)}</button><p class="resultado-acao" role="status" aria-live="polite"></p></form></details>`;

/** Auditoria do documento: referência original × recálculo pela regra cadastrada, com memória de cálculo. Nada é corrigido sozinho. */
function auditoriaDaFolha(f, ctx = {}) {
  const a = f.auditoria;
  if (!a) return "";
  // Fase 3: alerta em revisão bloqueia a geração das contas; só se resolve com a confirmação da contabilidade E do ponto.
  const resolver = (x) => (x.resolucao ? `<p class="nota">${selo(["Resolvido", "ok"])} contabilidade: ${esc(x.resolucao.confirmacaoContabilidade)} · ponto: ${esc(x.resolucao.confirmacaoPonto)}</p>`
    : pode(ctx, "colaboradores_aprovar_folha") && pode(ctx, "colaboradores_sensivel") && x.indice != null ? `<details><summary>${selo(["Em revisão — bloqueia as contas", "alerta"])} Registrar a confirmação</summary><form class="acao" data-acao="/api/fv2/acoes/colaboradores/folha/auditoria/resolver" data-recarregar="lista">${oculto("folha", f.id)}${oculto("indice", String(x.indice))}
${campo("Confirmação da contabilidade (e-mail, protocolo)", "confirmacaoContabilidade", { obrigatorio: true })}${campo("Confirmação dos dados do ponto (relatório, período)", "confirmacaoPonto", { obrigatorio: true })}${campo("Justificativa", "justificativa", { obrigatorio: true })}
<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> Nada é corrigido: só libera esta versão da folha para gerar as contas.</label><button class="botao" type="submit">Registrar confirmação</button><p class="resultado-acao" role="status" aria-live="polite"></p></form></details>` : selo(["Em revisão", "alerta"]));
  const linhas = a.alertas.filter((x) => x.tipo === "REFERENCIA_INCOMPATIVEL_COM_VALOR").map((x) => `<tr>${td("Colaborador", `${esc(x.nomeColaborador ?? x.nome ?? "—")}<br><span class="nota">${esc(x.codigo ?? "")}</span>`, "esquerda")}${td("Rubrica", `${esc(x.rubrica)}<br><span class="nota">código ${esc(x.codigoFornecedor ?? "")}</span>`)}${td("Referência original", esc(x.referenciaOriginal ?? "—"))}${td("Valor original", valor(x.valorOriginalCentavos))}${td("Recalculado", valor(x.valorRecalculadoCentavos))}${td("Diferença", valor(x.diferencaCentavos))}${td("Memória de cálculo", `${x.memoria ? esc(x.memoria) : '<span class="valor valor--desconhecido">•••</span>'}${(x.hipoteses ?? []).length ? `<br><span class="nota">Hipótese que reproduz o valor lançado: ${x.hipoteses.map((h) => esc(h.descricao)).join("; ")}</span>` : ""}${(x.reflexosARevisar ?? []).length ? `<br><span class="nota">Revisar reflexos: ${esc(x.reflexosARevisar.join(", "))}</span>` : ""}`, "esquerda")}${td("Status", selo(["Pendente de regularização", "alerta"]))}${td("Situação", resolver(x), "esquerda")}</tr>`).join("");
  const outros = a.alertas.filter((x) => x.tipo !== "REFERENCIA_INCOMPATIVEL_COM_VALOR").map((x) => `<li>${descricaoAlerta(x)}</li>`).join("");
  const pend = (a.pendencias ?? []).map((p) => `<li>${esc(p.nome ?? p.codigo)} · ${esc(p.rubrica)}: sem salário contratual ou carga mensal no documento — conferência pendente.</li>`).join("");
  return `<section class="auditoria-folha" aria-label="Auditoria do documento">
<h4>Auditoria do documento</h4>
<p class="nota">${esc(String(a.conferidos))} referência(s) conferem com a regra cadastrada. Só referências com regra vigente (com fonte) são auditadas — sem regra, nada é presumido.</p>
${linhas ? `<div class="tabela-rolagem"><table class="tabela"><caption>Referência × valor — alertas (sem correção automática)</caption><thead><tr><th>Colaborador</th><th>Rubrica</th><th>Referência</th><th>Valor original</th><th>Recalculado</th><th>Diferença</th><th>Memória de cálculo</th><th>Status</th><th>Situação</th></tr></thead><tbody>${linhas}</tbody></table></div>` : ""}
${outros ? `<div class="aviso aviso--alerta"><p>Alertas do documento</p><ul class="mini">${outros}</ul></div>` : ""}
${pend ? `<div class="aviso aviso--info"><p>Pendências por ausência de informação</p><ul class="mini">${pend}</ul></div>` : ""}</section>`;
}

/** Formulário de ARQUIVO (prévia): o resultado é desenhado em [data-previa], logo abaixo, com o formulário de confirmação. */
const formArquivo = ({ url, titulo, renderizar, aceita, ajuda, extra = "" }) => `<details class="card card--recolhivel"><summary><h3>${esc(titulo)}</h3></summary>
<form class="acao" data-acao="${esc(`/api/fv2/acoes${url}`)}" data-envio-evidencia data-renderizar="${esc(renderizar)}"${extra.includes('name="texto"') ? " data-arquivo-opcional" : ""}>
<p class="nota">${esc(ajuda)}</p>
<label>Arquivo <input type="file" name="arquivo" accept="${esc(aceita)}"></label>${extra}
<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> Gerar a prévia (nada é gravado nesta etapa).</label>
<button type="submit" class="botao botao--primario">Ver prévia</button><p class="resultado-acao" role="status" aria-live="polite"></p></form>
<div class="previa-importacao" data-previa aria-live="polite"></div></details>`;

function folhaOficial(r, ctx) {
  const blocos = (r.folhas ?? []).map((f) => {
    const div = (f.divergencias ?? []).map((d) => `<tr>${td("Rubrica", esc(d.rubrica))}${td("Origem", esc(ORIGEM[d.origem] ?? d.origem))}${td("Referência", esc(ORIGEM[d.referencia] ?? d.referencia))}${td("Diferença", d.diferencaCentavos == null ? (d.diferencaMinutos == null ? "—" : `${d.diferencaMinutos > 0 ? "+" : ""}${esc(String(d.diferencaMinutos))} min`) : valor(d.diferencaCentavos))}${td("Justificativa", d.justificativa ? esc(d.justificativa) : (pode(ctx, "colaboradores_conferir") && ["DIVERGENTE", "PENDENTE_CONFERENCIA"].includes(f.estado) ? `<form class="acao acao--linha" data-acao="/api/fv2/acoes/colaboradores/folha/justificar" data-recarregar="lista">${oculto("folha", f.id)}${oculto("chave", d.chave)}<input name="justificativa" required aria-label="Justificativa" maxlength="500"><label class="caixa-marcar"><input type="checkbox" name="confirmar" required> confirmo</label><button class="botao" type="submit">Justificar</button><p class="resultado-acao" role="status" aria-live="polite"></p></form>` : '<span class="selo selo--alerta">Sem justificativa</span>'), "esquerda")}</tr>`).join("");
    const t = f.totais;
    const aprovar = pode(ctx, "colaboradores_aprovar_folha") && f.estado === "CONFERIDA" ? `<form class="acao" data-acao="/api/fv2/acoes/colaboradores/folha/aprovar" data-recarregar="lista">${oculto("folha", f.id)}<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> Aprovo esta versão (quem importou não pode aprovar).</label><button class="botao botao--primario" type="submit">Aprovar folha</button><p class="resultado-acao" role="status" aria-live="polite"></p></form>` : "";
    const previa = pode(ctx, "colaboradores_aprovar_folha") && f.estado === "APROVADA" ? `<form class="acao" data-acao="/api/fv2/acoes/colaboradores/folha/previa-obrigacoes">${oculto("folha", f.id)}<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> Gerar só a prévia (nada é gravado).</label><button class="botao" type="submit">Prévia de obrigações</button><p class="resultado-acao" role="status" aria-live="polite"></p></form>` : "";
    // Fase 3: prévia (nada grava) e conversão da folha APROVADA em registros definitivos (chave própria da contabilização).
    const previaCont = pode(ctx, "colaboradores_sensivel") && ["APROVADA", "CONFERIDA"].includes(f.estado) && f.origem === "FOLHA_OFICIAL" ? `<details class="card card--recolhivel"><summary><h3>Prévia da contabilização (custo por natureza × contas × conciliação)</h3></summary><form class="acao" data-acao="/api/fv2/acoes/colaboradores/folha/contabilizacao/previa" data-renderizar="contabilizacao">${oculto("folha", f.id)}<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> Ver a prévia (nada é gravado; a consulta a dado sensível fica registrada).</label><button class="botao" type="submit">Ver prévia</button><p class="resultado-acao" role="status" aria-live="polite"></p></form><div data-previa></div></details>` : "";
    const contabilizar = pode(ctx, "colaboradores_aprovar_folha") && pode(ctx, "registrar") && pode(ctx, "colaboradores_sensivel") && f.estado === "APROVADA" && f.origem === "FOLHA_OFICIAL" ? `<form class="acao" data-acao="/api/fv2/acoes/colaboradores/folha/contabilizar" data-recarregar="lista">${oculto("folha", f.id)}
<p class="nota">Lança o CUSTO por natureza na DRE (salário, horas extras, adicional noturno, DSR, FGTS, INSS patronal…, nas categorias da unidade) e cria as CONTAS A PAGAR (líquido por colaborador no vencimento legal e uma guia por código de recolhimento, cada uma com a sua regra) como obrigação trabalhista, fora do resultado. Conta lançada à mão para a mesma pessoa e valor é vinculada, nunca duplicada. Nada é gravado se a conciliação não fechar.</p>
<label class="caixa-marcar"><input type="checkbox" name="historicoConciliado"> Os pagamentos já feitos desta competência estão conciliados no extrato (exigido quando o vencimento já passou).</label>
<label>Justificativa <input name="justificativa" maxlength="500" value="Folha oficial aprovada"></label>
<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> Gerar as contas a pagar desta folha (lançamento definitivo).</label><button class="botao botao--primario" type="submit">Gerar contas a pagar</button><p class="resultado-acao" role="status" aria-live="polite"></p></form>` : "";
    return `<article class="card"><h3>${esc(ORIGEM[f.origem] ?? f.origem)} · versão ${esc(String(f.versaoFolha))} ${selo(ESTADO_FOLHA[f.estado] ?? [f.estado, "neutro"])}</h3>
<p class="nota">${esc(String(f.colaboradores))} colaborador(es)${f.arquivoNome ? ` · arquivo ${esc(f.arquivoNome)}` : ""}${f.diferencasDaVersaoAnterior ? ` · ${esc(String(f.diferencasDaVersaoAnterior))} diferença(s) da versão anterior` : ""}</p>
<dl class="cb-dc"><dt>Proventos</dt><dd>${valor(t?.proventosCentavos)}</dd><dt>Descontos do empregado</dt><dd>${valor(t?.descontosCentavos)}</dd><dt>Líquido</dt><dd>${valor(t?.liquidoCentavos)}</dd><dt>Encargos patronais (custo da empresa)</dt><dd>${valor(t?.encargosCentavos)}</dd><dt>Custo total</dt><dd>${valor(t?.custoEmpresaCentavos)}</dd></dl>
${f.documento ? `<p class="nota">Documento: ${esc(f.documento.fornecedor)}${f.documento.versaoSistema ? ` ${esc(f.documento.versaoSistema)}` : ""} · ${esc(f.documento.empresaNome ?? "")} ${f.documento.empresaCnpj ? `CNPJ ${cnpjFmt(f.documento.empresaCnpj)}` : ""}${f.documento.emissao ? ` · emissão ${esc(dataBR(f.documento.emissao))}` : ""}${f.documento.aba ? ` · aba ${esc(f.documento.aba)}` : ""} · impressão ${esc(f.documento.sha256)}…</p>` : ""}
${f.totalizadores ? `<p>${f.totalizadores.confere ? selo(["Totalizadores conferidos com as linhas", "ok"]) : selo(["Totalizadores não conferem", "erro"])} <span class="nota">Os totalizadores validam a leitura do documento, não a correção dos cálculos trabalhistas.</span></p>` : ""}
${auditoriaDaFolha(f, ctx)}
${(f.ocorrencias ?? []).length ? `<details><summary>Ocorrências registradas no documento (${f.ocorrencias.length})</summary><ul class="mini">${f.ocorrencias.map((o) => `<li><strong>${esc(o.nome)}</strong>: ${o.ocorrencias.map((x) => esc(x.descricao ?? x.tipo) + (x.inicio ? ` ${esc(dataBR(x.inicio))} a ${esc(dataBR(x.fim))}` : x.data ? ` ${esc(dataBR(x.data))}` : x.dataInformada ? ` (informado ${esc(dataBR(x.dataInformada))}; data efetiva não confirmada)` : "")).join("; ")}</li>`).join("")}</ul></details>` : ""}
${div ? `<div class="tabela-rolagem"><table class="tabela"><caption>Divergências</caption><thead><tr><th>Rubrica</th><th>Origem</th><th>Referência</th><th>Diferença</th><th>Justificativa</th></tr></thead><tbody>${div}</tbody></table></div>` : ""}${aprovar}${previa}${previaCont}${contabilizar}${f.estado === "CONTABILIZADA" ? `<p>${selo(["Contas a pagar geradas", "ok"])} <span class="nota">${esc(String(f.contabilizacao?.contas ?? ""))} conta(s). A baixa é feita em cada conta, em Contas a Pagar ou pelo extrato.</span></p>${(f.contabilizacao?.custos ?? []).length ? `<div class="tabela-rolagem"><table class="tabela"><caption>Custo lançado na DRE por natureza${f.contabilizacao.conciliacao?.fechado ? " — conciliação fechada com a folha aprovada" : ""}</caption><thead><tr><th>Natureza</th><th>Categoria</th><th>Valor</th></tr></thead><tbody>${f.contabilizacao.custos.map((k) => `<tr>${td("Natureza", esc(NATUREZA_CUSTO[k.classe] ?? k.classe))}${td("Categoria", esc(k.categoria))}${td("Valor", valor(k.valorCentavos))}</tr>`).join("")}</tbody></table></div>` : ""}` : ""}</article>`;
  }).join("");
  const retro = (r.ajustesRetroativos ?? []).map((a) => `<li>${esc(a.rubrica)} · ${valor(a.diferencaCentavos)} · ${esc(a.situacao)}</li>`).join("");
  const conferir = pode(ctx, "colaboradores_conferir") ? [
    formArquivo({ url: "/colaboradores/folha/fortes/previa", titulo: "Importar folha do Fortes Pessoal (PDF)", renderizar: "fortes", aceita: "application/pdf,.pdf",
      ajuda: "Relatório Folha de Pagamento gerado pelo Fortes (PDF com texto). A prévia confere empresa, competência, colaboradores e totalizadores; a importação só acontece depois da sua confirmação." }),
    formArquivo({ url: "/colaboradores/eventos/previa", titulo: "Importar relatório de eventos enviado ao DP (Excel, CSV ou tabela colada)", renderizar: "eventos", aceita: ".xlsx,.csv,.txt",
      ajuda: "Horas extras por percentual, adicional noturno, quebra de caixa, faltas, atestados e observações. Não é folha contábil: nenhum valor é presumido.",
      extra: `<label>Ou cole a tabela (com o cabeçalho NOMES…) <textarea name="texto" rows="4"></textarea></label>${campo("Competência (se o documento não trouxer)", "competenciaConfirmada", { tipo: "month" })}` }),
    formAcao({ url: "/colaboradores/folha/importar", titulo: "Importar folha (oficial ou verbas do DP)", rotulo: "Importar", aviso: "Mesmo conteúdo não cria versão nova; folha aprovada exige justificativa.",
      campos: `${oculto("competencia", ctx.competencia)}<label>Origem <select name="origem"><option value="FOLHA_OFICIAL">Folha oficial</option><option value="DP">Verbas informadas pelo DP</option></select></label><label>Itens (uma linha por item: id do colaborador;RUBRICA;PROVENTO|DESCONTO|ENCARGO_PATRONAL;valor) <textarea name="itensCsv" rows="6" required></textarea></label>${campo("Nome do arquivo de origem", "arquivoNome")}${campo("Justificativa (obrigatória se a folha já foi aprovada)", "justificativa")}` }),
    formAcao({ url: "/colaboradores/folha/conferir", titulo: "Conferir folha com as fontes", rotulo: "Conferir", aviso: "Compara marcações, ponto, DP, folha oficial e o já lançado no Financeiro.", campos: oculto("competencia", ctx.competencia) }),
  ].join("") : "";
  const distribuir = pode(ctx, "colaboradores_sensivel") && (r.folhas ?? []).some((f) => f.origem === "FOLHA_OFICIAL") ? `<details class="card card--recolhivel"><summary><h3>Distribuição por unidade de lotação</h3></summary>
<form class="acao" data-acao="/api/fv2/acoes/colaboradores/folha/distribuicao" data-renderizar="distribuicao">${oculto("competencia", ctx.competencia)}
<p class="nota">O custo da folha da empresa empregadora é distribuído pelas lotações vigentes e pelos rateios registrados. Sem lotação, fica pendente (nunca dividido por igual).</p>
<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> Abrir (fica registrado como consulta a dado sensível).</label>
<button type="submit" class="botao">Ver distribuição</button><p class="resultado-acao" role="status" aria-live="polite"></p></form><div data-previa></div></details>` : "";
  const acoes = acoesDaVisao("folha", "Importar e conferir a folha", conferir, "Importar ou conferir");
  const deOutras = (r.folhasDeOutrasEmpresas ?? []).map((f) => `<li><strong>Folha ${esc(ORIGEM[f.origem] ?? f.origem)} de ${esc(f.empresaNome ?? "outra empresa")}</strong> ${selo([String(f.estado ?? "").toLowerCase(), "info"])}<span>versão ${esc(String(f.versaoFolha))} · ${esc(String(f.divergenciasEmAberto))} divergência(s) em aberto de ${esc(String(f.divergenciasTotal))}</span></li>`).join("");
  const blocoOutras = deOutras ? bloco("Folha original de outra empresa do grupo", `<ul class="cx-lista">${deOutras}</ul><p class="nota">Pessoas desta unidade empregadas por outra empresa: a folha original é a da empregadora (documento e valores ficam lá, intactos). A conferência dos valores está na Conferência salarial, identificada como folha original com divergências.</p>`) : "";
  return { acoes: acoes.botao, corpo: `${blocoOutras}${blocos || (deOutras ? "" : '<div class="cx-estado"><p>Nenhuma folha importada nesta competência.</p><p class="nota">Importe a folha do Fortes (PDF) ou o relatório de eventos do DP em “Importar ou conferir”.</p></div>')}${distribuir}${retro ? bloco("Ajustes retroativos", `<ul class="cx-lista">${retro}</ul>`) : ""}${acoes.gaveta}` };
}

function beneficiosArea(r, ctx) {
  const restrito = ctx.sensivelDisponivel === false;
  const itens = r.beneficios ?? [];
  const tipos = [...new Set(itens.map((b) => b.tipo))];
  // Quadro pessoa × tipo (apresentação). Um valor oculto ou desconhecido deixa o total do tipo "parcial", nunca zero.
  const porPessoa = new Map();
  for (const b of itens) { const p = porPessoa.get(b.nome) ?? {}; (p[b.tipo] ??= []).push(b); porPessoa.set(b.nome, p); }
  const total = (xs) => (xs.some((b) => b.valorCentavos == null) ? null : xs.reduce((s2, b) => s2 + Number(b.valorCentavos), 0));
  const resumo = tipos.map((t) => { const xs = itens.filter((b) => b.tipo === t); return kpi(ROTULO_BENEFICIO[t] ?? t, restrito ? valor(null) : total(xs) == null ? '<span class="selo selo--alerta">Parcial</span>' : esc(moeda(total(xs))), { nota: `${xs.length} lançamento(s) · ${xs.filter((b) => b.obrigacaoId).length} com conta a pagar` }); }).join("");
  const linhas = [...porPessoa.entries()].sort(([a], [b2]) => String(a).localeCompare(String(b2))).map(([nome, p]) => `<tr><td class="ce-pessoa">${avatar(nome)}<span><strong>${esc(nome)}</strong></span></td>${tipos.map((t) => td(ROTULO_BENEFICIO[t] ?? t, p[t] ? `${dinheiro(total(p[t]), restrito)}${p[t].some((b) => b.obrigacaoId) ? '<small class="cx-sub-num">vinculado a conta</small>' : ""}` : '<span class="cx-zero">—</span>', "num")).join("")}</tr>`).join("");
  const form = pode(ctx, "colaboradores_gerir") ? formAcao({ url: "/colaboradores/beneficio", titulo: "Registrar benefício ou adiantamento", rotulo: "Registrar", aviso: "Se o VR/VT já foi lançado em Contas a Pagar, informe o id da conta: ela é só vinculada, nunca duplicada.",
    campos: `${oculto("competencia", ctx.competencia)}${seletorColaborador(ctx)}<label>Tipo <select name="tipo">${["VR", "VA", "VT", "ADIANTAMENTO", "PLANO_SAUDE", "OUTRO"].map((t) => `<option value="${t}">${esc(ROTULO_BENEFICIO[t])}</option>`).join("")}</select></label>${campo("Valor (R$)", "valor", { obrigatorio: true, extra: 'inputmode="decimal"' })}${campo("Id da conta a pagar já lançada (opcional)", "obrigacao")}` }) : "";
  const acoes = acoesDaVisao("beneficios", "Benefícios e adiantamentos", form, "Registrar benefício");
  return { acoes: acoes.botao, corpo: `${resumo ? `<div class="ck-faixa">${resumo}</div>` : ""}<p class="cx-explica">Benefícios têm conta a pagar própria e não entram no líquido do salário. Conta já lançada em Contas a Pagar é só vinculada, nunca duplicada.</p>
<div class="tabela-rolagem"><table class="tabela tabela--beneficios"><caption class="sr">Benefícios e adiantamentos da competência</caption><thead><tr><th>Pessoa</th>${tipos.map((t) => `<th class="num">${esc(ROTULO_BENEFICIO[t] ?? t)}</th>`).join("")}</tr></thead><tbody>${linhas || '<tr><td colspan="2" class="cx-vazio">Nada registrado nesta competência.</td></tr>'}</tbody></table></div>${acoes.gaveta}` };
}

// Fase 4 (0042): conexão com o ponto AvanteOne POR UNIDADE. A tela nunca recebe credencial — só se o servidor tem uma.
const CLASSE_CORR = {
  CONFIRMADA: ["Confirmada", "ok"], PROVAVEL: ["Provável — confirmar", "alerta"], NOVO: ["Novo no ponto", "info"], IDENTIFICADOR_CONFLITANTE: ["Identificador conflitante", "erro"],
};
const ALERTA_CORR = {
  LOTACAO_DIVERGENTE: "lotação divergente", VINCULO_PENDENTE: "vínculo empregatício pendente", PRESENTE_EM_MAIS_DE_UM_AMBIENTE: "aparece em mais de um ambiente",
  POSSIVEL_CONTA_TECNICA_OU_COMPARTILHADA: "possível conta técnica/compartilhada",
};
const MOTIVO_CORR = {
  IDENTIFICADOR_CONFIRMADO: "id do ponto já confirmado", MATRICULA_IGUAL: "mesma matrícula", NOME_IDENTICO: "mesmo nome (não basta para vincular)", NOME_SEMELHANTE: "nome parecido (não basta para vincular)",
  SEM_CORRESPONDENTE_INTERNO: "sem cadastro correspondente", MATRICULA_E_NOME_DIVERGEM: "matrícula e nome apontam pessoas diferentes", CANDIDATO_JA_TEM_OUTRO_ID_NESTA_FONTE: "candidato já tem outro id neste ambiente",
  MESMO_ID_EXTERNO_EM_MAIS_DE_UM_COLABORADOR: "mesmo id em mais de um colaborador", DOIS_IDS_EXTERNOS_NO_MESMO_AMBIENTE: "dois ids do ponto para a mesma pessoa",
};
const SIT_SYNC = { CONCLUIDA: ["Concluída", "ok"], CONCLUIDA_COM_ERROS: ["Concluída com pendências", "alerta"], FALHOU: ["Falhou", "erro"], EXECUTANDO: ["Em andamento", "info"] };
const RECURSO_SYNC = { TESTE: "Teste de conexão", COLABORADORES: "Colaboradores", MARCACOES: "Marcações", ESCALAS: "Escalas", HISTORICO: "Período histórico" };
const quando = (iso) => (iso ? `${esc(dataBR(iso.slice(0, 10)))} ${esc(iso.slice(11, 16))} UTC` : "—");
const cnpjTexto = (c) => (c ? esc(String(c)) : "—");

function resumoDaExecucao(s) {
  if (s.falha) return esc(s.falha.mensagem ?? s.falha.motivo ?? "falha");
  const r = s.resumo ?? {};
  const partes = [];
  if (r.localizados != null) partes.push(`${r.localizados} colaborador(es) no ponto`);
  if (r.marcacoes) partes.push(`marcações: ${r.marcacoes.novas} novas, ${r.marcacoes.alteradas} alteradas, ${r.marcacoes.iguais} iguais`);
  if (r.escalas) partes.push(`escalas: ${r.escalas.novas} novas, ${r.escalas.alteradas} alteradas, ${r.escalas.iguais} iguais`);
  if (r.colaboradoresPorUnidade) partes.push(`ativos por unidade: ${Object.entries(r.colaboradoresPorUnidade).map(([u, n]) => `${u}=${n}`).join(", ")}`);
  if (s.erros) partes.push(`${s.erros} pendência(s)`);
  return esc(partes.join(" · ") || "—");
}

function conexaoDoPonto(cx, ctx, r) {
  const i = cx.indicadores ?? {};
  const t = cx.ultimoTeste;
  const conferir = pode(ctx, "colaboradores_conferir");
  const comCred = (r.conector?.ambientes ?? []).find((a) => a.ambiente === cx.ambiente)?.comCredencial;
  const periodo = (prefixo) => `${campo("De", "inicio", { tipo: "date", obrigatorio: true })}${campo("Até", "fim", { tipo: "date", obrigatorio: true })}${oculto("conexao", cx.id)}${oculto("chave", chaveNova(prefixo))}`;
  const acoes = conferir && cx.situacao === "ATIVA" ? `
${formAcao({ url: "/colaboradores/integracoes/testar", titulo: "Testar conexão", rotulo: "Testar", aviso: "Só consulta (GET) a empresa e os funcionários ativos; nada é gravado no AvanteOne.", campos: `${oculto("conexao", cx.id)}${oculto("chave", chaveNova("teste"))}` })}
${formAcao({ url: "/colaboradores/integracoes/colaboradores", titulo: "Sincronizar colaboradores", rotulo: "Consultar e classificar", aviso: "Gera só a PRÉVIA de correspondências; ninguém é vinculado automaticamente.", campos: `${oculto("conexao", cx.id)}${oculto("chave", chaveNova("colab"))}` })}
${formAcao({ url: "/colaboradores/integracoes/ponto", titulo: "Sincronizar ponto", rotulo: "Sincronizar marcações", aviso: "Lê as marcações dos colaboradores vinculados (idempotente; nada é apagado).", campos: periodo("ponto") })}
${formAcao({ url: "/colaboradores/integracoes/escalas", titulo: "Sincronizar escalas", rotulo: "Sincronizar escalas", aviso: "Lê as escalas diárias (dia sem escala não é falta).", campos: periodo("escalas") })}
${pode(ctx, "colaboradores_gerir") ? formAcao({ url: "/colaboradores/integracoes/escopo", titulo: "Lista fechada (quem esta organização pode ver)", rotulo: "Salvar lista", aviso: "Com a lista fechada, só os ids do ponto listados são lidos, gravados e exibidos aqui; os demais são descartados no servidor antes de gravar.",
  campos: `${oculto("conexao", cx.id)}<label class="caixa-marcar"><input type="checkbox" name="restrito" value="true"${cx.escopo?.restrito ? " checked" : ""}> Restringir a esta lista</label><label>Ids do ponto autorizados (separados por vírgula) <textarea name="autorizados" rows="3">${esc((cx.escopo?.autorizados ?? []).join(", "))}</textarea></label>${campo("Justificativa", "justificativa", { obrigatorio: true, extra: 'maxlength="300"' })}` }) : ""}
${formAcao({ url: "/colaboradores/integracoes/historico", titulo: "Importar período histórico", rotulo: "Importar período", aviso: "Escalas e marcações do período (até 62 dias por vez); reconsolida as horas e atualiza só as previsões existentes.", campos: periodo("hist") })}
` : "";
  const corr = cx.correspondencias;
  const gerir = pode(ctx, "colaboradores_gerir");
  const linhas = (corr?.itens ?? []).map((it) => {
    const conf = gerir && !it.vinculadoA && it.classe !== "IDENTIFICADOR_CONFLITANTE" && (it.candidatos ?? []).length
      ? `<details class="ci-vinc"><summary class="botao">Vincular…</summary><form class="acao acao--linha" data-acao="/api/fv2/acoes/colaboradores/integracoes/confirmar" data-recarregar="lista">${oculto("conexao", cx.id)}${oculto("idExterno", it.externo.idExterno)}
<label>Colaborador <select name="colaborador" required><option value="">— escolher —</option>${(it.candidatos ?? []).map((c) => `<option value="${esc(c.colaboradorId)}">${esc(c.nome)}</option>`).join("")}</select></label>
${campo("Justificativa", "justificativa", { obrigatorio: true, extra: 'maxlength="300" placeholder="ex.: conferido com a gestão"' })}<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> Confirmo que é a mesma pessoa</label><button type="submit" class="botao">Vincular</button><p class="resultado-acao" role="status" aria-live="polite"></p></form></details>`
      : it.vinculadoA ? selo(["Vinculado", "ok"]) : "—";
    return `<tr>${td("No ponto", `#${esc(it.externo.idExterno)} ${esc(it.externo.nome ?? "")}<br><span class="nota">matr. ${esc(it.externo.matricula ?? "—")} · ${esc(it.externo.setor ?? "")}</span>`, "esquerda")}${td("Classificação", `${selo(CLASSE_CORR[it.classe] ?? [it.classe, "neutro"])}<br><span class="nota">${esc(MOTIVO_CORR[it.motivo] ?? it.motivo ?? "")}</span>`)}${td("Candidatos", esc((it.candidatos ?? []).map((c) => c.nome).join(" · ") || "—"), "esquerda")}${td("Alertas", (it.alertas ?? []).map((a) => selo([ALERTA_CORR[a] ?? a, "alerta"])).join(" ") || "—")}${td("Vínculo", conf, "esquerda")}</tr>`;
  }).join("");
  const naoLoc = (corr?.naoLocalizados ?? []).map((x) => `<li>${esc(x.nome)}</li>`).join("");
  const execs = (cx.ultimasExecucoes ?? []).map((s) => `<tr>${td("Quando", quando(s.em))}${td("O quê", esc(RECURSO_SYNC[s.recurso] ?? s.recurso ?? "—"))}${td("Período", s.inicio ? `${esc(dataBR(s.inicio))} a ${esc(dataBR(s.fim))}` : "—")}${td("Situação", selo(SIT_SYNC[s.situacao] ?? [s.situacao, "neutro"]))}${td("Resumo", resumoDaExecucao(s), "esquerda")}</tr>`).join("");
  const div = (cx.divergenciasDeCnpj ?? []).length;
  const cobertura = Object.entries(cx.ultimaSincronizacaoCompleta ?? {});
  const ind = (n, rot, tom = "") => `<div class="ci-ind${tom ? ` ci-ind--${tom}` : ""}"><b>${esc(String(n ?? "—"))}</b><span>${esc(rot)}</span></div>`;
  const pendCorr = (corr?.itens ?? []).filter((it) => !it.vinculadoA).length;
  return `<article class="ci" data-conexao="${esc(cx.id)}">
<header class="ci-cab"><div><h3>${esc(cx.empresa?.nome ?? cx.ambiente)}</h3><p class="ci-sub">Ambiente ${esc(cx.ambiente)} · somente leitura · ${cx.escopo?.restrito ? `lista fechada: ${esc(String((cx.escopo.autorizados ?? []).length))} autorizado(s)` : "lista aberta"}${cx.empresa?.cnpj ? ` · CNPJ informado pela fonte ${cnpjTexto(cx.empresa.cnpj)}` : ""}</p></div>
<div class="ci-estado">${seloConexao(cx)}${comCred === false ? selo(["Sem credencial no servidor", "erro"]) : ""}${cx.emExecucao ? selo(["Sincronizando", "info"]) : ""}${acoes ? botaoGaveta(`con-${cx.id}`, "Sincronizar ou testar") : ""}</div></header>
${t?.falha ? `<p class="cx-aviso-suave">Último teste: ${esc(t.falha.mensagem)}</p>` : ""}${div ? `<p class="cx-aviso-suave">${esc(String(div))} vínculo(s) com CNPJ diferente do informado pela fonte (só informação: nada é alterado).</p>` : ""}
<div class="ci-inds">${ind(i.colaboradoresLocalizados, "funcionários encontrados")}${ind(i.colaboradoresVinculados ?? 0, "vinculados")}${ind(i.marcacoesImportadas ?? 0, "marcações importadas")}${ind(i.marcacoesAlteradas ?? 0, "alteradas na origem", i.marcacoesAlteradas ? "alerta" : "")}${ind(i.escalasImportadas ?? 0, "escalas")}${ind(i.pendencias ?? 0, "pendências", i.pendencias ? "alerta" : "")}${ind(i.errosUltimaExecucao ?? 0, "erros na última execução", i.errosUltimaExecucao ? "erro" : "")}</div>
<div class="ci-grade"><section><h4>Última sincronização</h4><p>${cx.ultimaConsulta ? `${quando(cx.ultimaConsulta.em)} · ${esc(RECURSO_SYNC[cx.ultimaConsulta.recurso] ?? cx.ultimaConsulta.recurso)}` : "Nunca sincronizado."}</p></section>
<section><h4>Cobertura histórica</h4>${cobertura.length ? `<ul class="ci-cob">${cobertura.map(([k2, v]) => `<li><span>${esc(RECURSO_SYNC[k2] ?? k2)}</span><b>${esc(dataBR(v.inicio))} a ${esc(dataBR(v.fim))}</b></li>`).join("")}</ul>` : '<p class="cx-vazio">Nenhum período importado ainda.</p>'}</section></div>
<details class="ci-det" data-correspondencias${pendCorr ? " open" : ""}><summary>Correspondências ${pendCorr ? `<span class="selo selo--alerta">${esc(String(pendCorr))} a conferir</span>` : corr ? '<span class="selo selo--ok">em dia</span>' : ""}</summary>
${corr ? `<p class="nota">Prévia de ${quando(corr.em)}. Nome igual NÃO vincula sozinho: cada vínculo é uma decisão com justificativa.</p>
<div class="tabela-rolagem"><table class="tabela"><caption class="sr">Funcionários do ponto × cadastro</caption><thead><tr><th>No ponto</th><th>Classificação</th><th>Candidatos</th><th>Alertas</th><th>Vínculo</th></tr></thead><tbody>${linhas || '<tr><td colspan="5">Nenhum funcionário.</td></tr>'}</tbody></table></div>
${naoLoc ? `<h4>Cadastrados e não localizados no ponto (ativos)</h4><ul class="mini">${naoLoc}</ul><p class="nota">Ausência na consulta de ativos não significa desligamento — nada é excluído.</p>` : ""}` : '<p class="nota">Sincronize os colaboradores para gerar a prévia.</p>'}
</details>
<details class="ci-det" data-logs><summary>Histórico de sincronizações <span class="nota">${esc(String((cx.ultimasExecucoes ?? []).length))}</span></summary>
<div class="tabela-rolagem"><table class="tabela"><caption class="sr">Últimas execuções</caption><thead><tr><th>Quando</th><th>O quê</th><th>Período</th><th>Situação</th><th>Resumo</th></tr></thead><tbody>${execs || '<tr><td colspan="5">Nenhuma execução.</td></tr>'}</tbody></table></div>
</details>${acoes ? gaveta(`con-${cx.id}`, `Ações manuais · ${cx.ambiente}`, `<p class="cx-explica">Todas as ações só LEEM o AvanteOne. Nada é gravado lá.</p><div class="cg-acoes">${acoes}</div>`) : ""}
</article>`;
}


function integracoesArea(r, ctx) {
  const ambientes = r.conector?.ambientes ?? [];
  const conexoes = r.conexoes ?? [];
  const livres = ambientes.filter((a) => !conexoes.some((c) => c.ambiente === a.ambiente && c.situacao === "ATIVA"));
  const nova = pode(ctx, "colaboradores_gerir") && r.conector?.habilitado && livres.length ? formAcao({ url: "/colaboradores/integracoes/conexao", titulo: "Conectar esta unidade a um ambiente do ponto", rotulo: "Conectar", aviso: "Um ambiente fica ligado a UMA unidade. A credencial já está no servidor e nunca aparece aqui.",
    campos: `<label>Ambiente <select name="ambiente" required>${livres.map((a) => `<option value="${esc(a.ambiente)}">${esc(a.ambiente)}${a.comCredencial ? "" : " (sem credencial)"}</option>`).join("")}</select></label>${oculto("baseUrl", "")}<label>Lista fechada (opcional): ids do ponto autorizados, separados por vírgula <textarea name="autorizados" rows="2" placeholder="Em branco = lista aberta"></textarea></label>` }) : "";
  const acoes = acoesDaVisao("conectar", "Conectar ao ponto", nova, "Conectar unidade");
  return { acoes: acoes.botao, corpo: `<div class="ci-topo"><p>${r.conector?.habilitado ? selo(["Integração ligada", "ok"]) : selo(["Integração desligada neste ambiente", "neutro"])} <span class="nota">${esc(String(ambientes.length))} ambiente(s) autorizado(s) no servidor</span></p>
<p class="cx-explica">Somente leitura no AvanteOne; a credencial fica no servidor e nunca aparece aqui. Marcações alteradas ou removidas na origem são guardadas e distinguidas; ausência numa consulta não é exclusão. Horas apuradas não viram valores sem regra trabalhista com fonte.</p></div>
${conexoes.length ? conexoes.map((cx) => conexaoDoPonto(cx, ctx, r)).join("") : `<div class="cx-estado"><p>Nenhuma conexão nesta unidade.</p>${nova ? '<p class="nota">Use “Conectar unidade” para ligar esta unidade a um ambiente do ponto.</p>' : ""}</div>`}${acoes.gaveta}` };
}

// ── Fase 3 (0041): gestão salarial contínua ─────────────────────────────────────────────────────────────────────────────
const NATUREZA_CUSTO = { SALARIO: "Salários", HORA_EXTRA: "Horas extras", ADICIONAL_NOTURNO: "Adicional noturno", DSR_E_REFLEXOS: "DSR e reflexos", BONIFICACAO: "Bonificações", GRATIFICACAO: "Gratificações", QUEBRA_DE_CAIXA: "Quebra de caixa", FERIAS: "Férias", DECIMO_TERCEIRO: "Décimo terceiro", RESCISAO: "Rescisões", BENEFICIO: "Benefícios", OUTROS_PROVENTOS: "Outros proventos", FGTS: "FGTS", INSS_PATRONAL: "INSS patronal", OUTROS_ENCARGOS: "Outros encargos" };
const MOTIVO_CONT = { AUDITORIA_EM_REVISAO: "Auditoria em revisão", SEM_REGRA_DE_VENCIMENTO: "Sem regra de vencimento", DESCONTO_SEM_CLASSIFICACAO: "Desconto sem classificação", ADIANTAMENTO_SEM_CONTA_VINCULADA: "Adiantamento sem conta vinculada", CONTA_MANUAL_CORRESPONDENTE: "Conta lançada à mão correspondente", VALOR_DIFERENTE_DA_CONTA_JA_GERADA: "Valor diferente da conta já gerada", SEM_CATEGORIA_DE_PESSOAL: "Sem categoria de pessoal", LIQUIDO_NEGATIVO: "Líquido negativo", VINCULO_SEM_CORRESPONDENCIA: "Vínculo sem correspondência", SEM_DATA_DO_EVENTO: "Sem data do evento" };
const STATUS_FIN = {
  SEM_PREVISAO: ["Sem previsão", "neutro"], PREVISTO: ["Previsto", "info"], AGUARDANDO_FOLHA_OFICIAL: ["Aguardando folha oficial", "alerta"],
  FOLHA_EM_CONFERENCIA: ["Folha em conferência", "alerta"], FOLHA_APROVADA: ["Folha aprovada", "ok"], OBRIGACAO_GERADA: ["Conta gerada", "info"],
  PAGO_PARCIAL: ["Pago em parte", "alerta"], PAGO: ["Pago", "ok"], VENCIDO: ["Vencido", "erro"],
};
const SITUACAO_PROV = { COMPLETA: ["Completa", "ok"], PARCIAL: ["Parcial", "alerta"], SEM_SALARIO: ["Sem salário", "erro"], SEM_VINCULO: ["Sem vínculo", "neutro"] };
const STATUS_COMP = { CONFIRMADO: ["Confirmado", "ok"], ESTIMADO: ["Estimado", "info"], DESCONHECIDO: ["Pendente", "alerta"] };
const NATUREZA_IND = { ESTIMADO: ["Estimado", "info"], REALIZADO: ["Realizado", "ok"], CADASTRO: ["Cadastro", "neutro"], PENDENTE: ["Pendente", "alerta"], APURADO: ["Apurado no ponto", "info"] };
const FONTE_VINC = { RELATORIO_EVENTOS: "relatório de eventos", FOLHA_FORTES: "folha do Fortes", GESTAO: "informado pela gestão", DOCUMENTO_INDIVIDUAL: "documento individual" };
const TIPO_EVENTO = { FERIAS: "Férias", AFASTAMENTO: "Afastamento", ATESTADO: "Atestado", FALTA: "Falta", ATRASO: "Atraso", QUEBRA_DE_CAIXA: "Quebra de caixa", GRATIFICACAO: "Gratificação", BONIFICACAO: "Bonificação", OBSERVACAO: "Observação" };
const MOTIVO_PEND = { SEM_PONTO_IMPORTADO: "sem ponto importado", SEM_MATRICULA: "sem matrícula do DP", EMPRESA_EMPREGADORA_PENDENTE: "empresa empregadora não confirmada", EMPRESA_EMPREGADORA_DIVERGENTE: "empresas divergentes entre as fontes" };
const COMPONENTE = { SALARIO: "Salário", HORAS_VARIAVEIS: "Horas extras e adicional noturno", HORA_EXTRA_DESCANSO_FERIADO: "Horas extras em folga ou feriado (percentual pendente)", TRABALHO_EM_FERIADO: "Trabalho em feriado dentro da jornada (a conferir)", DSR_SOBRE_VARIAVEIS: "DSR sobre variáveis", DSR_SOBRE_FALTAS: "DSR perdido pelas faltas", INSS_IRRF_EMPREGADO: "INSS e IRRF do empregado", ENCARGOS_PATRONAIS: "Encargos patronais", ADICIONAL_NOTURNO: "Adicional noturno", FALTAS: "Faltas", ATRASOS: "Atrasos", ADIANTAMENTO: "Adiantamento", FERIAS: "Férias (pagas à parte)", AFASTAMENTO: "Afastamento", ...TIPO_EVENTO };
const nomeComp = (c) => COMPONENTE[c] ?? (String(c).startsWith("HORA_EXTRA_") ? `Hora extra ${String(c).slice(11).replace("_", ",")}%` : String(c).startsWith("ENCARGO_") ? `Encargo ${String(c).slice(8)}` : c);
/** Dinheiro: restrito (•••) quando a pessoa não tem a ação sensível; dado que falta aparece como PENDENTE, nunca zero. */
const dinheiro = (v, restrito) => (v === null || v === undefined ? (restrito ? valor(null) : '<span class="selo selo--alerta">Pendente</span>') : valor(v));
const horasOuPend = (seg) => (seg === null || seg === undefined ? '<span class="nota">pendente</span>' : esc(hseg(seg)));
const pct = (bp) => (bp == null ? "?" : `${String(bp).slice(0, -2) || "0"}${bp % 100 ? `,${String(bp % 100).padStart(2, "0")}` : ""}%`);

function empresaCelula(e) {
  if (!e || e.situacao === "NAO_INFORMADO") return '<span class="selo selo--alerta">Não informada</span>';
  if (e.situacao === "CONFIRMADO") return `${esc(e.nome ?? "")}<br><span class="nota">${cnpjFmt(e.cnpj)}</span>${e.divergente ? `<br>${selo(["Outra fonte diverge", "alerta"])}` : ""}`;
  const inf = (e.informados ?? []).map((i) => `<li>${esc(i.nome)} · ${cnpjFmt(i.cnpj)} <span class="nota">(${esc(i.fontes.map((f) => FONTE_VINC[f] ?? f).join(", "))})</span></li>`).join("");
  return `${selo([e.divergente ? "Divergente — confirmar" : "A confirmar", e.divergente ? "erro" : "alerta"])}<ul class="mini">${inf}</ul>`;
}

function fechamento(r, ctx) {
  const campos = r.campos ?? [];
  const HORA = new Set(["horasNormais", "horasExtras50", "horasExtras70", "horasExtras100", "horasExtrasOutras", "adicionalNoturno", "atrasos"]);
  const DIN = new Set(["salarioContratual", "quebraDeCaixa", "gratificacoes", "bonificacoes", "beneficios", "adiantamentos"]);
  const cel = (c, v) => (v === null || v === undefined ? "—" : HORA.has(c) ? esc(hseg(v)) : DIN.has(c) ? esc(moeda(v)) : esc(String(v)));
  const linhas = (r.linhas ?? []).map((l) => `<tr>${td("Unidade", esc(l.unidade ?? "—"))}${campos.map((c) => td(c.rotulo, cel(c.campo, l[c.campo]), c.campo === "nome" || c.campo === "observacoes" ? "esquerda" : "")).join("")}</tr>`).join("");
  const pend = (r.pendencias ?? []).map((p) => `<li>${esc(p.nome ?? "")}: ${esc(MOTIVO_PEND[p.motivo] ?? p.motivo)}</li>`).join("");
  const modelos = r.modelos ?? [];
  const exportar = pode(ctx, "colaboradores_conferir") ? `<form class="acao" data-acao="/api/fv2/acoes/colaboradores/fechamento/exportar" data-baixar-resultado>
${oculto("competencia", r.competencia)}${oculto("escopo", r.escopo)}${oculto("lotacao", r.lotacao ?? "")}${oculto("cnpj", r.cnpj ?? "")}${oculto("colaborador", r.colaboradorId ?? "")}
<label>Formato <select name="formato"><option value="XLSX">Excel (.xlsx)</option><option value="CSV">CSV</option><option value="PDF">PDF</option></select></label>
<label>Modelo <select name="modelo"><option value="">Padrão (modelo North Shopping, ampliado)</option>${modelos.map((m) => `<option value="${esc(m.id)}">${esc(m.nome)}</option>`).join("")}</select></label>
<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> Gerar o arquivo (fica registrado: versão, impressão digital e quem gerou).</label>
<button type="submit" class="botao botao--primario">Gerar e baixar</button><p class="resultado-acao" role="status" aria-live="polite"></p></form>` : "";
  const modelo = pode(ctx, "colaboradores_conferir") ? formAcao({ url: "/colaboradores/fechamento/modelo", titulo: "Configurar modelo de exportação da contabilidade", rotulo: "Salvar modelo", aviso: "O modelo escolhe as colunas e a ordem; os valores vêm sempre do sistema.",
    campos: `${campo("Nome do modelo", "nome", { obrigatorio: true })}<label>Colunas (separadas por vírgula, na ordem) <input name="colunas" required value="${esc(campos.map((c) => c.campo).join(","))}"></label><label>Separador do CSV <select name="separadorCsv"><option value=";">Ponto e vírgula (;)</option><option value=",">Vírgula (,)</option></select></label><p class="nota">Campos: ${esc(campos.map((c) => `${c.campo} (${c.rotulo})`).join(", "))}</p>` }) : "";
  const baixarVersao = (x) => (x.noCofre ? `<form class="acao acao--linha" data-acao="/api/fv2/acoes/colaboradores/fechamento/versao" data-baixar-resultado>${oculto("exportacao", x.id)}<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> registrar</label><button class="botao" type="submit">Baixar esta versão</button><p class="resultado-acao" role="status" aria-live="polite"></p></form>` : '<span class="nota">sem cofre</span>');
  const hist = (r.exportacoes ?? []).map((x) => `<tr>${td("Versão", esc(String(x.versao)))}${td("Formato", esc(x.formato))}${td("Relatório", esc(x.escopo === "CNPJ" ? `CNPJ ${x.filtro?.cnpj ?? "todos"}` : x.escopo === "COLABORADOR" ? "individual" : x.escopo === "CONSOLIDADO" || !x.filtro?.lotacao ? "consolidado" : "unidade"))}${td("Linhas", esc(String(x.linhas ?? "—")))}${td("Gerado em", esc(dataBR(x.geradaEm)))}${td("Impressão digital", `<code>${esc(String(x.sha256).slice(0, 12))}…</code>`)}${td("Arquivo exato", baixarVersao(x))}</tr>`).join("");
  return `<p class="aviso aviso--info">Relatório mensal de eventos para a contabilidade: gerar → enviar → importar a folha oficial (Fortes) → conferir → aprovar → contas a pagar → conciliar → DRE. Pendências aparecem antes do envio.</p>
${pend ? `<div class="aviso aviso--alerta"><p>${esc(String(r.pendencias.length))} pendência(s) antes de enviar</p><ul class="mini">${pend}</ul></div>` : ""}
<div class="tabela-rolagem tabela-rolagem--larga"><table class="tabela"><caption>Prévia do relatório de ${esc(nomeCompetencia(r.competencia ?? ctx.competencia))} — ${r.escopo === "CNPJ" ? `empresa empregadora ${r.cnpj ? cnpjFmt(r.cnpj) : "(informe o CNPJ)"}` : r.escopo === "COLABORADOR" ? "individual" : r.escopo === "CONSOLIDADO" ? "consolidado" : "por unidade operacional"} (é exatamente o que vai no arquivo)</caption><thead><tr><th>Unidade</th>${campos.map((c) => `<th>${esc(c.rotulo)}</th>`).join("")}</tr></thead><tbody>${linhas || `<tr><td colspan="${campos.length + 1}">Nenhum colaborador neste recorte.</td></tr>`}</tbody></table></div>
${exportar}${modelo}
<div class="tabela-rolagem"><table class="tabela"><caption>Histórico de exportações (a versão exata fica guardada para comparar com a folha devolvida)</caption><thead><tr><th>Versão</th><th>Formato</th><th>Relatório</th><th>Linhas</th><th>Gerado em</th><th>Impressão digital</th><th>Arquivo exato</th></tr></thead><tbody>${hist || '<tr><td colspan="7">Nenhum arquivo gerado nesta competência.</td></tr>'}</tbody></table></div>`;
}

// ── 2.0: peças de interface compartilhadas ───────────────────────────────────────────────────────────────────────────────
const SITUACAO_PESSOA = { ATIVO: ["Ativo", "ok"], AFASTADO: ["Afastado", "alerta"], DESLIGADO: ["Desligado", "neutro"], FERIAS: ["Férias", "info"], INATIVO: ["Inativo", "neutro"] };
const seloPessoa = (s) => selo(SITUACAO_PESSOA[s] ?? [s ?? "—", "neutro"]);
const avatar = (nome, tom = "") => `<span class="cx-avatar${tom ? ` cx-avatar--${tom}` : ""}" aria-hidden="true">${esc(iniciais(nome))}</span>`;
const kpi = (rotulo, valorHtml, { nota = "", tom = "", dica = "" } = {}) => `<article class="ck${tom ? ` ck--${tom}` : ""}"${dica ? ` title="${esc(dica)}"` : ""}><p class="ck-rot">${esc(rotulo)}</p><p class="ck-val">${valorHtml}</p>${nota ? `<p class="ck-nota">${nota}</p>` : ""}</article>`;
const bloco = (titulo, corpo, { acao = "", classe = "", sub = "" } = {}) => `<section class="cb${classe ? ` ${classe}` : ""}"><header class="cb-cab"><div><h3>${esc(titulo)}</h3>${sub ? `<p class="cb-sub">${sub}</p>` : ""}</div>${acao}</header><div class="cb-corpo">${corpo}</div></section>`;
const irPara = (secao, rotulo, extra = "") => `<button type="button" class="cx-ir" data-secao-colab="${esc(secao)}"${extra}>${esc(rotulo)}</button>`;
const naturezaDe = (n) => selo(NATUREZA_IND[n] ?? [n ?? "—", "neutro"]);
const complementar = (x, nome) => (x?.[nome]?.dados ?? null);
const erroComplementar = (x, nome, oque) => (x?.[nome]?.erro ? `<p class="cx-vazio">${esc(oque)}: ${esc(x[nome].erro)}</p>` : "");

/** Seletor de colaborador para os formulários (no lugar de digitar o id). */
function seletorColaborador(ctx, { nome = "colaborador", atual = "" } = {}) {
  const lista = ctx.listaBase ?? [];
  if (!lista.length) return campo("Id do colaborador", nome, { obrigatorio: true });
  return `<label>Colaborador <select name="${esc(nome)}" required><option value="">Escolha…</option>${lista.map((c) => `<option value="${esc(c.id)}"${c.origemUnidadeId ? ` data-origem="${esc(c.origemUnidadeId)}"` : ""}${c.id === atual ? " selected" : ""}>${esc(c.nome)}</option>`).join("")}</select></label>`;
}

/** Gaveta lateral: formulários e detalhes saem da página principal. Abre por [data-colab-gaveta="id"]. */
export function gaveta(id, titulo, conteudo, { largura = "" } = {}) {
  return `<div class="cg" id="cg-${esc(id)}" data-colab-gaveta-painel hidden><div class="cg-fundo" data-colab-fechar></div>
<aside class="cg-painel${largura ? ` cg-painel--${largura}` : ""}" role="dialog" aria-modal="true" aria-labelledby="cg-${esc(id)}-t" tabindex="-1">
<header class="cg-cab"><h2 id="cg-${esc(id)}-t">${esc(titulo)}</h2><button type="button" class="cg-fechar" data-colab-fechar aria-label="Fechar">×</button></header>
<div class="cg-corpo">${conteudo}</div></aside></div>`;
}
const botaoGaveta = (id, rotulo, primario = false) => `<button type="button" class="botao${primario ? " botao--primario" : ""}" data-colab-gaveta="${esc(id)}">${esc(rotulo)}</button>`;
/** Ações da visão: um botão + gaveta com os formulários (vazio sem permissão). */
const acoesDaVisao = (id, titulo, formularios, rotulo = "Ações") => (formularios ? { botao: botaoGaveta(id, rotulo), gaveta: gaveta(id, titulo, `<div class="cg-acoes">${formularios}</div>`) } : { botao: "", gaveta: "" });

function cabecalho(secao, ctx, { acoes = "" } = {}) {
  const area = areaDaSecao(secao);
  const visoes = VISOES_COLABORADORES[area];
  const rotArea = AREAS_COLABORADORES.find(([k]) => k === area)?.[1] ?? "";
  return `<header class="cx-cab"><div class="cx-titulo"><h2>Colaboradores</h2>${acoes ? `<div class="cx-acoes">${acoes}</div>` : ""}</div>
<nav class="cx-areas" aria-label="Áreas de Colaboradores">${AREAS_COLABORADORES.map(([k, t]) => `<button type="button" data-secao-colab="${VISOES_COLABORADORES[k][0][0]}"${k === area ? ' aria-current="page"' : ""}>${esc(t)}</button>`).join("")}</nav>
${visoes.length > 1 && secao !== "perfil" ? `<nav class="cx-visoes" aria-label="${esc(rotArea)}">${visoes.map(([k, t]) => `<button type="button" data-secao-colab="${k}"${k === secao ? ' aria-current="true"' : ""}>${esc(t)}</button>`).join("")}</nav>` : ""}
</header>
${ctx.sensivelDisponivel === false ? '<p class="cx-faixa">Salários, CPF, dados bancários e valores individuais estão mascarados para o seu perfil. Horas e situações aparecem normalmente.</p>' : ""}`;
}

// ── Visão geral ─────────────────────────────────────────────────────────────────────────────────────────────────────────
function visao(r, ctx, x) {
  const i = r.indicadores ?? {};
  const restrito = r.sensivelDisponivel === false;
  const res = complementar(x, "resumo")?.resumo ?? null;
  const gest = complementar(x, "gestao");
  const integ = complementar(x, "integracoes");
  const linhasG = gest?.colaboradores ?? [];
  const externasAtivas = (complementar(x, "externas")?.origens ?? []).flatMap((o) => o.equipe?.colaboradores ?? []).filter((c) => c.situacao === "ATIVO").length;
  const pagos = linhasG.filter((l) => l.statusFinanceiro === "PAGO").length;
  // Custo contado UMA vez: cada pessoa entra com a fração que é desta unidade (rateio registrado); compartilhada sem rateio fica fora e aparece como "a apropriar".
  const fracaoDe = (l) => Number(l.presenca?.fracaoBp ?? 10000);
  const pendenteApropriar = linhasG.filter((l) => l.presenca?.distribuicaoPendente);
  const comValorPrev = linhasG.filter((l) => l.brutoPrevistoCentavos != null && !l.presenca?.distribuicaoPendente); const semValorPrev = linhasG.length - comValorPrev.length - pendenteApropriar.length;
  const previstoParcial = comValorPrev.reduce((s0, l) => s0 + Math.round((Number(l.brutoPrevistoCentavos) * fracaoDe(l)) / 10000), 0);
  const folhasOrig = complementar(x, "conferencia")?.folhasOriginais ?? [];
  const semFolhaPropria = i.folhaOficial?.valorCentavos === undefined || i.folhaOficial?.natureza === "PENDENTE";
  const folhaDeOutra = semFolhaPropria ? folhasOrig.find((f) => f.deOutraEmpresa) ?? null : null;
  const semConciliar = linhasG.filter((l) => l.statusFinanceiro !== "PAGO").length;
  const aPagar = (r.desembolsoPrevisto ?? []).reduce((s, d) => (d.liquidoPrevistoCentavos == null || s == null ? null : s + Number(d.liquidoPrevistoCentavos)), 0);
  const kpis = `<div class="ck-faixa">
${kpi("Ativos", `${esc(String(res ? res.ativos + externasAtivas : "—"))}`, { nota: res ? `${externasAtivas ? `${esc(String(externasAtivas))} de outra empresa · ` : ""}${esc(String(res.desligados ?? 0))} desligado(s) · ${esc(String(res.afastados ?? 0))} afastado(s)` : erroComplementar(x, "resumo", "Equipe indisponível") || "—" })}
${kpi("Custo salarial previsto", restrito ? dinheiro(null, true) : comValorPrev.length ? `${esc(moeda(previstoParcial))}${semValorPrev || pendenteApropriar.length ? '<small class="cx-sub-num"> parcial</small>' : ""}` : dinheiro(i.folhaPrevista?.valorCentavos, restrito), { nota: comValorPrev.length ? `${esc(String(comValorPrev.length))} de ${esc(String(linhasG.length))} com valor${semValorPrev ? ` · ${esc(String(semValorPrev))} sem salário cadastrado (não é zero)` : ""}${pendenteApropriar.length ? ` · ${esc(String(pendenteApropriar.length))} com custo compartilhado, a apropriar (contado uma vez no consolidado)` : ""}` : `${naturezaDe(i.folhaPrevista?.natureza)}`, dica: "Soma das previsões individuais da competência (salário proporcional, horas extras e adicionais com regra cadastrada)." })}
${kpi("Folha oficial", (folhaDeOutra || i.folhaOficial?.valorCentavos === undefined) ? (folhaDeOutra ? `<span class="cx-nd">Folha de ${esc(folhaDeOutra.empresaNome ?? "outra empresa")}</span>` : '<span class="cx-nd">Não importada</span>') : dinheiro(i.folhaOficial.valorCentavos, restrito), { nota: i.folhaOficial?.estado ? selo(ESTADO_FOLHA[i.folhaOficial.estado] ?? [i.folhaOficial.estado, "neutro"]) : folhaDeOutra ? `folha original da empresa empregadora (${esc(String(folhaDeOutra.estado ?? "").toLowerCase())}) reconhecida; divergências na Conferência salarial` : "Aguardando o DP" })}
${kpi("Pagamentos", linhasG.length ? `${esc(String(pagos))}<small> de ${esc(String(linhasG.length))}</small>` : "—", { nota: "colaboradores com salário pago", dica: "Situação financeira de cada vínculo (conta gerada e baixa no extrato)." })}
${kpi("A pagar (previsto)", restrito ? valor(null) : aPagar == null || (semConciliar && !(r.desembolsoPrevisto ?? []).length) || (aPagar === 0 && semConciliar) ? '<span class="selo selo--alerta">Pendente</span>' : (r.desembolsoPrevisto ?? []).length ? esc(moeda(aPagar)) : '<span class="cx-nd">—</span>', { nota: semConciliar && !(r.desembolsoPrevisto ?? []).length ? `${esc(String(semConciliar))} sem pagamento conciliado: valor a pagar ainda não apurado (não é R$ 0,00)` : (r.desembolsoPrevisto ?? []).length ? `vencimento ${esc(dataBR(r.desembolsoPrevisto[0].data))}` : "sem vencimento previsto" })}
${kpi("Custo total de pessoal", dinheiro(i.custoTotalPessoal?.valorCentavos, restrito), { nota: `${naturezaDe(i.custoTotalPessoal?.natureza)}${i.custoSobreFaturamento?.pontosBase != null && i.custoSobreFaturamento.pontosBase < 10000 ? ` ${esc(pct(i.custoSobreFaturamento.pontosBase))} do faturamento` : ""}` })}
</div>`;
  // Composição e custos de adicionais saem do MESMO resultado da Conferência salarial (todas as pessoas lotadas na unidade, de qualquer empresa do grupo).
  const cfC = complementar(x, "conferencia");
  const rubCf = (...ks) => { if (!cfC?.valoresVisiveis) return null; const vs = (cfC.linhas ?? []).flatMap((l) => (l.calculo?.rubricas ?? []).filter((r) => ks.includes(r.rubrica)).map((r) => r.valorCentavos)).filter((v) => v != null); return vs.length ? vs.reduce((t, v) => t + v, 0) : null; };
  const composicao = barraSegmentada([
    { rotulo: "Salários", valor: i.folhaContratual?.valorCentavos ?? null }, { rotulo: "Horas extras (recalculado)", valor: rubCf("HORA_EXTRA_50", "HORA_EXTRA_100") ?? i.custoHorasExtras?.valorCentavos ?? null },
    { rotulo: "Adicional noturno (recalculado)", valor: rubCf("ADICIONAL_NOTURNO") ?? i.adicionalNoturno?.valorCentavos ?? null }, { rotulo: "DSR (recalculado)", valor: rubCf("DSR") }, { rotulo: "Benefícios", valor: i.beneficios?.valorCentavos ?? null },
    { rotulo: "Encargos", valor: i.encargosPatronais?.valorCentavos ?? null },
  ], { titulo: "Composição do custo com pessoal", restrito });
  const evolucao = colunasMensais((r.evolucao ?? []).map((e) => ({ rotulo: nomeCompetencia(e.competencia).slice(0, 3), valores: [e.previstoCentavos ?? null, e.oficialCentavos ?? null] })), { series: ["Previsto", "Folha oficial"], titulo: "Evolução mensal do custo com pessoal", restrito });
  // Comparativo por unidade: soma APRESENTADA das previsões individuais; com qualquer previsão pendente, a unidade fica marcada "parcial".
  const porUnidade = new Map();
  for (const l of linhasG) {
    const k = l.unidade?.nome ?? "Sem lotação";
    const u = porUnidade.get(k) ?? { rotulo: k, valor: 0, pessoas: 0, parcial: false };
    u.pessoas += 1;
    if (l.brutoPrevistoCentavos == null) u.parcial = true; else u.valor += Number(l.brutoPrevistoCentavos);
    porUnidade.set(k, u);
  }
  const unidades = barrasHorizontais([...porUnidade.values()].sort((a, b2) => b2.valor - a.valor).map((u) => ({ rotulo: u.rotulo, valor: u.valor, nota: `${u.pessoas} pessoa(s)${u.parcial ? " · parcial" : ""}` })), { restrito, vazio: gest ? "Sem colaboradores com vínculo." : "Acompanhamento indisponível." });
  const dv = r.divergenciasPendentes ?? {};
  const inconsist = res?.comInconsistencias ?? 0;
  const pend = [
    [dv.folha, "divergência(s) da folha sem justificativa", "folha", "erro"], [dv.auditoriaDoDocumento, "alerta(s) da auditoria do documento em revisão", "folha", "erro"],
    [dv.empresaEmpregadora, "colaborador(es) com empresas divergentes entre as fontes", "acompanhamento", "erro"], [dv.empresaNaoConfirmada, "empresa empregadora a confirmar", "acompanhamento", "alerta"],
    [dv.semSalario, "sem salário cadastrado", "equipe", "alerta"], [res?.semLotacao, "sem unidade de lotação", "equipe", "alerta"],
    [res?.semVinculoPonto, "sem vínculo com o ponto", "integracoes", "alerta"], [inconsist, "com marcação ímpar ou turno improvável", "horas", "alerta"],
  ].filter(([n]) => Number(n) > 0);
  const pendencias = pend.length ? `<ul class="cx-pend">${pend.map(([n, t, s, tom]) => `<li class="cx-pend-item cx-pend-item--${tom}"><span class="cx-pend-n">${esc(String(n))}</span><span class="cx-pend-t">${esc(t)}</span>${irPara(s, "Resolver")}</li>`).join("")}</ul>` : '<p class="cx-ok">Nenhuma pendência aberta nesta competência.</p>';
  const conexoes = integ?.conexoes ?? [];
  const integracao = !integ ? erroComplementar(x, "integracoes", "Integrações indisponíveis") || '<p class="cx-vazio">—</p>'
    : !integ.conector?.habilitado ? '<p class="cx-vazio">Integração com o ponto desligada neste ambiente.</p>'
      : conexoes.length ? `<ul class="cx-conexoes">${conexoes.map((cx) => `<li>${seloConexao(cx)}<span class="cx-con-nome">${esc(cx.ambiente)}</span><span class="cx-con-nota">${cx.ultimaConsulta ? `última consulta ${quando(cx.ultimaConsulta.em)}` : "nunca sincronizado"} · ${esc(String(cx.indicadores?.marcacoesImportadas ?? 0))} marcações</span></li>`).join("")}</ul>`
        : `<p class="cx-vazio">Nenhuma conexão nesta unidade. ${irPara("integracoes", "Conectar")}</p>`;
  const rank = (r.rankingHorasExtras ?? []).slice(0, 6).map((h) => {
    const g = linhasG.find((l) => (h.colaboradorId ? l.colaboradorId === h.colaboradorId : l.nome === h.nome));
    return { rotulo: h.nome, valor: h.segundos, nota: g && g.salarioContratualCentavos == null && !restrito ? "valor pendente (sem salário)" : restrito ? "" : moeda(h.valorCentavos) };
  });
  // Mesmos dados e resultados da Conferência salarial (motor único): adicionais recalculados × folha original, por situação.
  const cf = complementar(x, "conferencia"); const tt = cf?.totais; const restritoCf = cf ? !cf.valoresVisiveis : true;
  const blocoMotor = cf && tt ? `<section class="cs-resumo" aria-label="Adicionais recalculados pelo sistema"><h3 class="cs-resumo-t">Adicionais recalculados pelo sistema <small>(horas extras, adicional noturno e DSR — mesmos números da Conferência salarial)</small></h3><div class="ck-faixa">
${kpi("Folha original (adicionais)", dinheiro(tt.comValor ? tt.originalCentavos : null, restritoCf), { nota: "da folha oficial, só de quem o sistema conseguiu calcular" })}
${kpi("Recalculado pelo sistema", dinheiro(tt.comValor ? tt.recalculadoCentavos : null, restritoCf), { nota: `${esc(String(tt.comValor))} de ${esc(String(tt.colaboradores))} colaborador(es)` })}
${kpi("Conferível", dinheiro(tt.comValor ? tt.porClasse?.CONFERIVEL : null, restritoCf), { nota: "sem pendência de critério" })}
${kpi("Estimativa", dinheiro(tt.comValor ? tt.porClasse?.ESTIMATIVA : null, restritoCf), { nota: "depende de critério ou conferência de batidas", tom: "alerta" })}
${kpi("Sem valor calculável", `${esc(String(tt.semValor))}`, { nota: "sem marcações, salário ou divisor: pendente, não é zero" })}
</div><p class="cs-resumo-a">${irPara("conferencia", "Abrir a Conferência salarial")}</p></section>` : "";
  return `<div class="cx-painel">
${hojeNaOperacao(complementar(x, "hoje"), { erro: x?.hoje?.erro ?? null })}
${acompanhamentoFinanceiro(complementar(x, "financeiro"), { erro: x?.financeiro?.erro ?? null, semPermissao: ctx.sensivelDisponivel === false })}
${kpis}
${blocoMotor}
<div class="cx-grade cx-grade--2-1">${bloco("Composição do custo com pessoal", composicao, { sub: "Componentes da competência; o que ainda não tem regra ou dado aparece como pendente." })}${bloco("Central de pendências", pendencias, { classe: "cb--pend" })}</div>
<div class="cx-grade cx-grade--2-1">${bloco("Evolução mensal", evolucao, { sub: "Previsto (provisão gravada) × folha oficial do DP. Mês sem provisão gravada aparece como sem dado." })}${bloco("Por unidade", unidades, { sub: "Bruto previsto da competência" })}</div>
<div class="cx-grade cx-grade--3">${bloco("Horas extras", barrasHorizontais(rank, { formato: hhmm, vazio: "Sem horas extras apuradas." }), { acao: irPara("horas", "Ver horas") })}${bloco("Integração AvanteOne", integracao, { acao: irPara("integracoes", "Abrir") })}${bloco("Desembolso previsto", (r.desembolsoPrevisto ?? []).length ? `<ul class="cx-lista">${r.desembolsoPrevisto.map((d) => `<li><span>${esc(dataBR(d.data))}<small>${esc(String(d.colaboradores))} pessoa(s)${d.parcial ? " · parcial" : ""}</small></span>${dinheiro(d.liquidoPrevistoCentavos, restrito)}</li>`).join("")}</ul>` : '<p class="cx-vazio">Sem vencimentos previstos.</p>', { acao: irPara("acompanhamento", "Detalhar") })}</div>
</div>`;
}
const seloConexao = (cx) => (cx.situacao !== "ATIVA" ? selo(["Desativada", "neutro"]) : cx.ultimoTeste ? (cx.ultimoTeste.ok ? selo(["Conectada", "ok"]) : selo(["Falha", "erro"])) : selo(["Não testada", "neutro"]));

// ── Equipe ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** 09/12: a equipe é a da LOTAÇÃO operacional; quem esta empresa emprega lotado em outra unidade fica na visão da empregadora. */
function avisoDeLotacao(resumo) {
  if (resumo?.visao === "EMPREGADORA") return `<p class="cx-aviso-suave">Visão da empregadora: inclui quem esta empresa emprega com lotação em outra unidade. <a href="#/colaboradores?secao=equipe">Ver só a equipe desta unidade</a></p>`;
  const n = resumo?.lotadosEmOutrasUnidades ?? 0;
  return n ? `<p class="cx-aviso-suave">${esc(String(n))} pessoa(s) empregada(s) por esta empresa trabalham em outra unidade e não aparecem aqui (a unidade mostra a equipe pela lotação). <a href="#/colaboradores?secao=equipe&amp;lotacao=todas">Ver visão da empregadora</a></p>` : "";
}

function equipe(r, ctx, x) {
  const restrito = ctx.sensivelDisponivel === false;
  const gest = new Map((complementar(x, "gestao")?.colaboradores ?? []).map((l) => [l.colaboradorId, l]));
  const ordem = { ATIVO: 0, AFASTADO: 1, FERIAS: 1, DESLIGADO: 2 };
  // 09/12: quem TRABALHA nesta unidade mas é empregado por outra empresa do grupo (leitura por lotação, sem copiar nada).
  const origens = complementar(x, "externas")?.origens ?? [];
  const jaNoServidor = new Set((r.colaboradores ?? []).map((c) => c.id));
  const deOutras = r.incluiOutrasEmpresas ? [] : origens.flatMap((o) => (o.equipe?.colaboradores ?? []).map((c) => ({ ...c, deOutraEmpresa: true, origemUnidadeId: o.origemUnidadeId }))).filter((c) => !jaNoServidor.has(c.id));
  for (const o of origens) for (const l of (o.acompanhamento?.colaboradores ?? [])) if (!gest.has(l.colaboradorId)) gest.set(l.colaboradorId, l);
  const pessoas = [...(r.colaboradores ?? []), ...deOutras].sort((a, b2) => (ordem[a.situacao] ?? 3) - (ordem[b2.situacao] ?? 3) || String(a.nome).localeCompare(String(b2.nome)));
  const opc = (vals) => [...new Set(vals.filter(Boolean))].sort().map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
  const linhas = pessoas.map((c) => {
    const g = gest.get(c.id);
    const unidade = c.lotacao?.unidadeLotacaoNome ?? null;
    const carga = g?.cargaMensalHoras ? `${g.cargaMensalHoras} h/mês` : null;
    const pend = [
      !c.lotacao && "Sem unidade de lotação", g && g.salarioContratualCentavos === null && !restrito && "Sem salário cadastrado",
      !(c.identificadores ?? []).some((i) => i.tipo === "PONTO_EXTERNO") && c.situacao !== "DESLIGADO" && "Sem vínculo com o ponto",
      g?.empresa && g.empresa.situacao !== "CONFIRMADO" && "Empresa empregadora a confirmar",
    ].filter(Boolean);
    const dados = `data-busca="${esc(`${c.nome} ${c.cargo ?? ""} ${unidade ?? ""}`.toLowerCase())}" data-unidade="${esc(unidade ?? "")}" data-cargo="${esc(c.cargo ?? "")}" data-situacao="${esc(c.situacao ?? "")}" data-carga="${esc(carga ?? "")}"`;
    const salario = restrito ? dinheiro(null, true) : g ? dinheiro(g.salarioContratualCentavos, false) : '<span class="cx-nd">—</span>';
    const abrir = `data-secao-colab="perfil" data-colaborador="${esc(c.id)}"${c.origemUnidadeId ? ` data-origem="${esc(c.origemUnidadeId)}"` : ""}`;
    const empregadora = c.deOutraEmpresa ? selo([`Empregada por ${g?.empresa?.nome ?? "outra empresa"}`, "info"]) : "";
    const compartilhada = g?.presenca?.distribuicaoPendente ? selo(["Distribuição operacional pendente", "alerta"]) : "";
    return {
      linha: `<tr class="ce-linha${c.situacao === "DESLIGADO" ? " ce-linha--desligado" : ""}" ${dados}>
<td class="ce-pessoa"><button type="button" class="ce-abrir" ${abrir}>${avatar(c.nome, c.situacao === "DESLIGADO" ? "neutro" : "")}<span><strong>${esc(c.nome)}</strong><small>${esc(c.documentoMascarado ?? "sem CPF")}</small>${empregadora}${compartilhada}</span></button></td>
<td data-rotulo="Função">${esc(c.cargo ?? "—")}</td><td data-rotulo="Unidade">${unidade ? esc(unidade) : '<span class="selo selo--alerta">Sem lotação</span>'}</td>
<td data-rotulo="Situação">${seloPessoa(c.situacao)}</td><td data-rotulo="Salário" class="num">${salario}</td><td data-rotulo="Jornada">${carga ? esc(carga) : '<span class="cx-nd">pendente</span>'}</td>
<td data-rotulo="Pendências">${pend.length ? `<span class="ce-pend" title="${esc(pend.join(" · "))}">${esc(String(pend.length))}</span>` : '<span class="ce-pend ce-pend--zero" title="Sem pendências">✓</span>'}</td></tr>`,
      card: `<li class="ce-card${c.situacao === "DESLIGADO" ? " ce-card--desligado" : ""}" ${dados}><button type="button" class="ce-card-btn" ${abrir}>${avatar(c.nome, c.situacao === "DESLIGADO" ? "neutro" : "")}
<span class="ce-card-nome"><strong>${esc(c.nome)}</strong><small>${esc(c.cargo ?? "—")} · ${esc(unidade ?? "sem lotação")}</small></span>${seloPessoa(c.situacao)}
<span class="ce-card-dados"><span><small>Salário</small>${salario}</span><span><small>Jornada</small>${carga ? esc(carga) : '<span class="cx-nd">pendente</span>'}</span></span>${pend.length ? `<span class="ce-card-pend">${esc(pend.join(" · "))}</span>` : ""}</button></li>`,
    };
  });
  const ativos = pessoas.filter((c) => c.situacao !== "DESLIGADO").length;
  const barra = `<form class="ce-filtros" data-colab-filtros role="search" onsubmit="return false">
<label class="ce-busca"><span class="sr">Pesquisar</span><input type="search" data-colab-filtro="busca" placeholder="Pesquisar por nome, função ou unidade" autocomplete="off"></label>
<label><span class="sr">Unidade</span><select data-colab-filtro="unidade"><option value="">Todas as unidades</option>${opc(pessoas.map((c) => c.lotacao?.unidadeLotacaoNome))}</select></label>
<label><span class="sr">Função</span><select data-colab-filtro="cargo"><option value="">Todas as funções</option>${opc(pessoas.map((c) => c.cargo))}</select></label>
<label><span class="sr">Situação</span><select data-colab-filtro="situacao"><option value="">Ativos e desligados</option>${opc(pessoas.map((c) => c.situacao)).replace(/>ATIVO</g, ">Ativos<").replace(/>DESLIGADO</g, ">Desligados<").replace(/>AFASTADO</g, ">Afastados<")}</select></label>
<label><span class="sr">Jornada</span><select data-colab-filtro="carga"><option value="">Todas as jornadas</option>${opc(pessoas.map((c) => (gest.get(c.id)?.cargaMensalHoras ? `${gest.get(c.id).cargaMensalHoras} h/mês` : null)))}</select></label>
<div class="ce-vistas" role="group" aria-label="Forma de exibição"><button type="button" data-colab-vista="tabela" aria-pressed="true">Tabela</button><button type="button" data-colab-vista="cards" aria-pressed="false">Cartões</button></div></form>`;
  const acoes = acoesDaVisao("equipe", "Cadastro e vínculos", pode(ctx, "colaboradores_gerir") ? formulariosDeCadastro(ctx) : "", "Cadastrar ou alterar");
  return {
    acoes: acoes.botao,
    corpo: `<p class="ce-contagem" data-colab-contagem aria-live="polite"><strong>${esc(String(pessoas.length))}</strong> pessoas · ${esc(String(ativos))} em atividade</p>${avisoDeLotacao(r.resumo)}${barra}
<div class="ce-lista" data-colab-lista data-vista="tabela"><div class="tabela-rolagem ce-tabela"><table class="tabela tabela--equipe"><caption class="sr">Equipe da empresa empregadora</caption><thead><tr><th>Pessoa</th><th>Função</th><th>Unidade</th><th>Situação</th><th class="num">Salário</th><th>Jornada</th><th>Pendências</th></tr></thead>
<tbody>${linhas.map((l) => l.linha).join("") || '<tr><td colspan="7" class="cx-vazio">Nenhum colaborador cadastrado. Use “Cadastrar ou alterar” para incluir o primeiro.</td></tr>'}</tbody></table></div>
<ul class="ce-cards">${linhas.map((l) => l.card).join("")}</ul><p class="cx-vazio" data-colab-nada hidden>Ninguém corresponde aos filtros.</p></div>${acoes.gaveta}`,
  };
}

function formulariosDeCadastro(ctx) {
  return [
    formAcao({ url: "/colaboradores/cadastrar", titulo: "Cadastrar colaborador", rotulo: "Cadastrar", aviso: "Conferi o nome e o CPF (o CPF é gravado cifrado).",
      campos: `${campo("Nome", "nome", { obrigatorio: true })}${campo("CPF (opcional)", "documento", { extra: 'inputmode="numeric" autocomplete="off"' })}${campo("Admissão", "admissao", { tipo: "date" })}${oculto("chave", chaveNova("col"))}` }),
    formAcao({ url: "/colaboradores/contrato", titulo: "Contrato ou alteração salarial", rotulo: "Registrar versão", aviso: "A versão anterior será encerrada no dia anterior; nada é reescrito.",
      campos: `${seletorColaborador(ctx)}${campo("Cargo", "cargo", { obrigatorio: true })}${campo("Salário base (R$)", "salarioBase", { obrigatorio: true, extra: 'inputmode="decimal"' })}${campo("Carga mensal / divisor (horas, do documento)", "cargaMensalHoras", { extra: 'inputmode="numeric" placeholder="ex.: 220, 210, 180"' })}${campo("Vigência a partir de", "vigenciaInicio", { tipo: "date", obrigatorio: true })}${campo("Fonte (contrato, aditivo)", "fonte", { obrigatorio: true })}${campo("Justificativa", "justificativa", { obrigatorio: true })}` }),
    formAcao({ url: "/colaboradores/lotacao", titulo: "Lotação ou transferência", rotulo: "Registrar lotação", aviso: "Transferência encerra a lotação principal anterior.",
      campos: `${seletorColaborador(ctx)}${campo("Id da unidade de lotação", "unidadeLotacao", { obrigatorio: true })}${campo("Nome da unidade", "unidadeLotacaoNome")}${campo("Centro de custo", "centroCusto")}${campo("Vigência a partir de", "vigenciaInicio", { tipo: "date", obrigatorio: true })}${campo("Justificativa", "justificativa", { obrigatorio: true })}` }),
    formAcao({ url: "/colaboradores/identificador", titulo: "Vincular identificador do ponto ou do DP", rotulo: "Vincular", aviso: "Um identificador nunca aponta para dois colaboradores.",
      campos: `${seletorColaborador(ctx)}<label>Tipo <select name="tipo"><option value="PONTO_EXTERNO">Id no sistema de ponto</option><option value="MATRICULA_DP">Matrícula no DP</option><option value="PIS">PIS</option><option value="ESOCIAL">eSocial</option></select></label>${campo("Fonte (ex.: nome do sistema)", "fonte", { obrigatorio: true })}${campo("Valor", "valor", { obrigatorio: true })}` }),
  ].join("");
}

// ── Ponto e jornada: calendário inteligente ──────────────────────────────────────────────────────────────────────────────
const ESTADO_DIA = {
  completa: ["Jornada completa", "ok"], folga: ["Folga", "neutro"], ferias: ["Férias", "info"], afastamento: ["Afastamento", "info"], feriado: ["Feriado", "info"],
  incompleta: ["Jornada incompleta", "alerta"], divergencia: ["Divergência", "erro"], "sem-registro": ["Sem registro", "alerta"], falta: ["Falta registrada", "erro"], futuro: ["A acontecer", "neutro"],
};
const SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const SEMANA_LONGA = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const SINAL = { ASSOCIACAO_A_CONFERIR: "Associação das marcações a conferir (intervalo longo ou folga curta)", INTERVALO_ACIMA_DE_2H: "Intervalo acima de 2 h", ALERTA_JORNADA_EXCESSIVA: "Alerta: jornada acima de 12 h (quatro marcações coerentes; calculada normalmente, acompanhar a jornada máxima)", SEPARADA_POR_FOLGA_DE_4H_A_6H: "Separada da jornada vizinha por 4 a 6 h", MARCACAO_SEM_PAR: "Marcação sem par (nada foi inventado)", TRABALHO_SEM_ESCALA: "Trabalho sem escala recebida do ponto", TRABALHO_EM_FOLGA: "Trabalho em dia de folga", TRABALHO_EM_FERIADO: "Trabalho em feriado", INTERVALO_CURTO: "Intervalo menor que o previsto", SEM_INTERVALO: "Jornada sem intervalo" };

function diasDaCompetenciaLocal(comp) {
  const [a, m] = String(comp).split("-").map(Number);
  if (!a || !m) return [];
  const n = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, k) => `${comp}-${String(k + 1).padStart(2, "0")}`);
}
const diaSemana = (dia) => new Date(`${dia}T12:00:00Z`).getUTCDay();

/** Junta as três fontes (marcações, apuração por dia, calendário do perfil) num estado por dia. Nunca transforma "sem registro" em falta. */
export function diasDoCalendario({ comp, ponto, jornada, perfil, hoje }) {
  const jd = new Map((jornada?.dias ?? []).map((d) => [d.dia, d]));
  const cal = new Map((perfil?.calendario ?? []).map((d) => [d.dia, d]));
  const det = new Map((ponto?.consolidado?.detalhe ?? []).map((d) => [d.dia, d]));
  const jornadas = jornadasDoServidor(ponto?.jornadas ?? []); // motor único: o servidor reconstrói as jornadas (meia-noite, intervalo, soltas)
  const jp = (perfil?.jornadas ?? []);
  const prevista = (dia) => { const v = jp.filter((j) => j.vigenciaInicio <= dia && (!j.vigenciaFim || j.vigenciaFim >= dia)).at(-1); return v ? (v.minutosPorDiaSemana ?? [])[diaSemana(dia)] ?? null : null; };
  return diasDaCompetenciaLocal(comp).map((dia) => {
    const j = jd.get(dia) ?? null; const c = cal.get(dia) ?? null; const d = det.get(dia) ?? null;
    const js = jornadas.get(dia) ?? [];
    const marcas = js.reduce((s, x) => s + x.marcas.length, 0);
    const eventos = c?.eventos ?? [];
    const prevMin = j?.previstoSeg != null ? Math.round(j.previstoSeg / 60) : prevista(dia);
    let estado;
    if (eventos.includes("FERIAS")) estado = "ferias";
    else if (eventos.some((e) => ["AFASTAMENTO", "ATESTADO"].includes(e))) estado = "afastamento";
    else if (eventos.includes("FALTA")) estado = "falta";
    else if (/FERIADO/i.test(j?.tipoNaOrigem ?? "") && !marcas) estado = "feriado";
    // 09/12: folga só quando a escala (ou a jornada contratada) diz que o dia não tem trabalho previsto (0). Sem escala conhecida
    // (null) o dia é "sem registro" — nunca se presume folga nem falta.
    else if (!marcas) estado = hoje && dia >= hoje ? "futuro" : prevMin === 0 ? "folga" : "sem-registro";
    else if ((j?.inconsistencias ?? []).length || js.some((x) => x.incompleta)) estado = "incompleta";
    else if ((j?.atrasoSeg ?? 0) > 0 || js.some((x) => x.sinais.includes("ASSOCIACAO_A_CONFERIR")) || (j?.sinais ?? []).some((s) => s !== "TRABALHO_SEM_ESCALA") || eventos.includes("ATRASO")) estado = "divergencia";
    else estado = "completa";
    return { dia, estado, jornadas: js, marcas, apuracao: j, consolidado: d, eventos, previstoMin: prevMin,
      trabalhadoSeg: j?.realizadoSeg ?? (d?.trabalhadosMin != null ? d.trabalhadosMin * 60 : null), extrasSeg: d?.extrasMin != null ? d.extrasMin * 60 : (c?.extrasSeg ?? null) };
  });
}

function calendarioMensal(dias, { prefixo = "dia" } = {}) {
  if (!dias.length) return "";
  const vazios = diaSemana(dias[0].dia);
  const celulas = dias.map((d) => {
    const [rot, tom] = ESTADO_DIA[d.estado];
    return `<li class="cm-dia cm-dia--${d.estado}"><button type="button" class="cm-btn" data-colab-gaveta="${esc(`${prefixo}-${d.dia}`)}" aria-label="${esc(`${Number(d.dia.slice(8))} de ${SEMANA_LONGA[diaSemana(d.dia)]}: ${rot}`)}">
<span class="cm-num">${Number(d.dia.slice(8))}</span><span class="cm-estado cm-estado--${tom}">${esc(rot)}</span>
${d.marcas ? reguaDaJornada(d.jornadas, { compacta: true }) : '<span class="rj rj--compacta rj--vazia"></span>'}
<span class="cm-horas">${d.trabalhadoSeg ? esc(hhmm(d.trabalhadoSeg)) : ""}${d.extrasSeg ? `<b>+${esc(hhmm(d.extrasSeg))}</b>` : ""}</span></button></li>`;
  }).join("");
  return `<div class="cm"><ol class="cm-semana" aria-hidden="true">${SEMANA.map((s) => `<li>${s}</li>`).join("")}</ol>
<ol class="cm-grade" aria-label="Dias da competência">${"<li class=\"cm-dia cm-dia--fora\" aria-hidden=\"true\"></li>".repeat(vazios)}${celulas}</ol></div>`;
}

function legendaDosDias(dias) {
  const n = (e) => dias.filter((d) => d.estado === e).length;
  return `<ul class="cm-legenda">${Object.entries(ESTADO_DIA).filter(([k]) => k !== "futuro" && (n(k) || ["completa", "folga", "sem-registro"].includes(k))).map(([k, [t]]) => `<li class="cm-leg cm-leg--${k}"><span></span>${esc(t)} <b>${n(k)}</b></li>`).join("")}</ul>`;
}

/** Painel lateral do dia: escala, as quatro marcações, totais e a origem de cada informação. */
function painelDoDia(d, { ctx, colaboradorId, fonteMarcacoes }) {
  const [rot, tom] = ESTADO_DIA[d.estado];
  const j = d.apuracao;
  const quando2 = `${SEMANA_LONGA[diaSemana(d.dia)]}, ${dataBR(d.dia)}`;
  const linha = (t, v) => `<div class="pd-linha"><dt>${esc(t)}</dt><dd>${v}</dd></div>`;
  const faixas = (j?.excedentePorFaixa ?? []).map((f) => `${esc(pct(f.percentualBp))}: ${esc(hhmm(f.segundos))}`).join(" · ");
  const brutas = d.jornadas.flatMap((x) => x.marcas);
  const ajuste = pode(ctx, "colaboradores_gerir") ? formAcao({ url: "/colaboradores/ajuste-ponto", titulo: "Ajustar ponto deste dia", rotulo: "Registrar ajuste", aviso: "O ajuste não apaga a marcação original e fica no histórico.",
    campos: `${oculto("colaborador", colaboradorId)}<label>Tipo <select name="tipo"><option value="INCLUIR">Incluir marcação</option><option value="ALTERAR_HORARIO">Alterar horário</option><option value="DESCONSIDERAR">Desconsiderar marcação</option></select></label>${campo("Id da marcação (alterar/desconsiderar)", "marcacao")}${campo("Novo horário", "novoMomento", { extra: `placeholder="${esc(d.dia)}T22:00:00-03:00"` })}<label>Entrada/saída <select name="tipoMarcacao"><option value="ENTRADA">Entrada</option><option value="SAIDA">Saída</option></select></label>${campo("Justificativa", "justificativa", { obrigatorio: true })}${oculto("chave", chaveNova("aj"))}` }) : "";
  const corpo = `<p class="pd-estado">${selo([rot, tom])}${d.eventos.length ? ` ${d.eventos.map((e) => selo([TIPO_EVENTO[e] ?? e, "info"])).join(" ")}` : ""}</p>
${d.estado === "sem-registro" ? '<p class="cx-aviso-suave">Sem marcação neste dia com jornada prevista. Isso <strong>não</strong> é falta: só vira falta com registro do DP ou da gestão.</p>' : ""}
<section class="pd-sec"><h4>Escala prevista</h4><p>${d.previstoMin ? `${esc(hhmm(d.previstoMin * 60))} previstas` : d.previstoMin === 0 ? "Folga prevista" : "Sem escala para o dia"}${j?.escala && j.escala !== "SEM_ESCALA_RECEBIDA" ? ` · ${esc(j.escala)}` : j?.escala === "SEM_ESCALA_RECEBIDA" ? ' · <span class="cx-nd">escala do ponto não recebida (usada a jornada do contrato)</span>' : ""}</p></section>
${d.jornadas.length ? d.jornadas.map((x, k) => `<section class="pd-sec"><h4>${d.jornadas.length > 1 ? `Jornada ${k + 1}` : "Marcações"}</h4>${quatroMarcacoes(x)}${reguaDaJornada([x])}</section>`).join("") : '<section class="pd-sec"><h4>Marcações</h4><p class="cx-vazio">Nenhuma marcação registrada.</p></section>'}
<section class="pd-sec"><h4>Apuração do dia</h4><dl class="pd-dl">
${linha("Total trabalhado", d.trabalhadoSeg != null ? esc(hhmm(d.trabalhadoSeg)) : "—")}${linha("Intervalo", j?.intervaloSeg ? esc(hhmm(j.intervaloSeg)) : "—")}
${linha("Horas extras", faixas || (d.extrasSeg ? esc(hhmm(d.extrasSeg)) : "—"))}${linha("Noturnas (relógio)", j?.noturnoRelogioSeg ? esc(hhmm(j.noturnoRelogioSeg)) : "—")}
${linha("Noturnas (reduzidas)", j?.noturnoReduzidoSeg ? esc(hhmm(j.noturnoReduzidoSeg)) : "—")}${linha("Atraso", j?.atrasoSeg ? esc(hhmm(j.atrasoSeg)) : "—")}
${(j?.inconsistencias ?? []).length ? linha("Inconsistências", j.inconsistencias.map((i) => esc(INCONSISTENCIA[i.codigo ?? i] ?? i.codigo ?? i)).join("<br>")) : ""}
${(j?.sinais ?? []).filter((s) => s !== "TRABALHO_SEM_ESCALA").length ? linha("Sinais", j.sinais.filter((s) => s !== "TRABALHO_SEM_ESCALA").map((s) => esc(SINAL[s] ?? s)).join("<br>")) : ""}</dl></section>
${brutas.length ? `<section class="pd-sec"><h4>Marcações originais e ajustadas</h4><ul class="pd-brutas">${brutas.map((m) => `<li><span>${esc(m.hora)}${m.mais1 ? " (+1)" : ""}</span><span>${m.tipo === "ENTRADA" ? "Entrada" : "Saída"}</span><span>${m.alterada ? selo(["Alterada na origem", "alerta"]) : "Original"}</span><small>${esc(m.fonte ?? "")} · revisão ${esc(m.revisao ?? "—")}</small></li>`).join("")}</ul></section>` : ""}
<p class="pd-fonte">Fontes: marcações ${esc(fonteMarcacoes || "do ponto")}; apuração independente do sistema (não homologada); eventos registrados pela gestão ou pelo DP.</p>${ajuste}`;
  return gaveta(`dia-${d.dia}`, quando2.charAt(0).toUpperCase() + quando2.slice(1), corpo);
}

function escolherPessoa(r, destino, titulo) {
  // Desligado DENTRO da competência continua na lista (teve ponto e valores no mês): a pessoa não some de uma tela e aparece em outra.
  const pessoas = (r.colaboradores ?? []).filter((c) => c.situacao !== "DESLIGADO" || (c.desligamento && r.competencia && String(c.desligamento) >= `${r.competencia}-01`));
  return `<div class="cx-escolher"><p class="cx-escolher-t">${esc(titulo)}</p><ul class="cx-escolher-lista">${pessoas.map((c) => `<li><button type="button" data-secao-colab="${esc(destino)}" data-colaborador="${esc(c.id)}"${c.origemUnidadeId ? ` data-origem="${esc(c.origemUnidadeId)}"` : ""}>${avatar(c.nome)}<span><strong>${esc(c.nome)}</strong><small>${esc(c.cargo ?? "—")} · ${esc(c.lotacao?.unidadeLotacaoNome ?? "sem lotação")}${c.situacao === "DESLIGADO" ? " · desligado" : ""}</small></span></button></li>`).join("") || '<li class="cx-vazio">Nenhum colaborador ativo.</li>'}</ul></div>`;
}

function trocarPessoa(ctx, atual, destino) {
  const lista = ctx.listaBase ?? [];
  const k = lista.findIndex((c) => c.id === atual);
  const ant = k > 0 ? lista[k - 1] : null; const prox = k >= 0 && k < lista.length - 1 ? lista[k + 1] : null;
  return `<div class="cx-trocar">${ant ? `<button type="button" class="cx-seta" data-secao-colab="${destino}" data-colaborador="${esc(ant.id)}"${ant.origemUnidadeId ? ` data-origem="${esc(ant.origemUnidadeId)}"` : ""} aria-label="Anterior: ${esc(ant.nome)}">‹</button>` : '<span class="cx-seta cx-seta--off">‹</span>'}
<label><span class="sr">Colaborador</span><select data-colab-trocar="${esc(destino)}">${lista.map((c) => `<option value="${esc(c.id)}"${c.origemUnidadeId ? ` data-origem="${esc(c.origemUnidadeId)}"` : ""}${c.id === atual ? " selected" : ""}>${esc(c.nome)}</option>`).join("")}</select></label>
${prox ? `<button type="button" class="cx-seta" data-secao-colab="${destino}" data-colaborador="${esc(prox.id)}"${prox.origemUnidadeId ? ` data-origem="${esc(prox.origemUnidadeId)}"` : ""} aria-label="Próximo: ${esc(prox.nome)}">›</button>` : '<span class="cx-seta cx-seta--off">›</span>'}</div>`;
}

function totaisDoMes(dias, extras = {}) {
  const soma = (f) => dias.reduce((s, d) => s + (f(d) ?? 0), 0);
  const he = {};
  for (const d of dias) for (const f of d.apuracao?.excedentePorFaixa ?? []) he[f.percentualBp] = (he[f.percentualBp] ?? 0) + f.segundos;
  const heTxt = Object.keys(he).length ? Object.entries(he).map(([bp, s]) => `<span class="ct-he">${esc(pct(Number(bp)))} <b>${esc(hhmm(s))}</b></span>`).join("") : null;
  return `<div class="ct">
<div class="ct-item"><small>Trabalhado</small><b>${esc(hhmm(soma((d) => d.trabalhadoSeg)))}</b></div>
<div class="ct-item"><small>Horas extras</small>${heTxt ?? (extras.heGestao ?? `<b>${esc(hhmm(soma((d) => d.extrasSeg)))}</b>`)}</div>
<div class="ct-item"><small>Noturnas (reduzidas)</small><b>${esc(hhmm(soma((d) => d.apuracao?.noturnoReduzidoSeg)))}</b></div>
<div class="ct-item"><small>Atrasos</small><b>${esc(hhmm(soma((d) => d.apuracao?.atrasoSeg)))}</b></div>
<div class="ct-item"><small>Sem registro</small><b>${esc(String(dias.filter((d) => d.estado === "sem-registro").length))}</b><span class="ct-nota">dias (não é falta)</span></div>
<div class="ct-item"><small>Incompletas</small><b>${esc(String(dias.filter((d) => d.estado === "incompleta").length))}</b></div></div>`;
}

function calendario(r, ctx, x) {
  if (!r.colaborador) return { corpo: escolherPessoa(r, "calendario", "Escolha um colaborador para ver o calendário de ponto do mês.") };
  const perfil = complementar(x, "perfil");
  const jornada = complementar(x, "jornada");
  const dias = diasDoCalendario({ comp: ctx.competencia, ponto: r, jornada, perfil, hoje: ctx.hoje });
  const fonte = (r.marcacoesBrutas ?? [])[0]?.fonte ?? "";
  return {
    corpo: `<div class="cc-topo">${trocarPessoa(ctx, r.colaborador.id, "calendario")}<button type="button" class="cx-ir" data-secao-colab="perfil" data-colaborador="${esc(r.colaborador.id)}">Abrir perfil</button></div>
${erroComplementar(x, "jornada", "Apuração por dia indisponível")}${erroComplementar(x, "perfil", "Escala e eventos indisponíveis")}
${totaisDoMes(dias)}
<div class="cc-cal">${legendaDosDias(dias)}${calendarioMensal(dias)}</div>
<p class="cx-nota-rodape">A jornada que passa da meia-noite aparece inteira no dia da entrada. Toque num dia para ver as quatro marcações e a origem de cada informação.</p>
${dias.map((d) => painelDoDia(d, { ctx, colaboradorId: r.colaborador.id, fonteMarcacoes: fonte })).join("")}`,
  };
}

// ── Ponto e jornada: horas da equipe (50% × 100% × atrasos separados) ───────────────────────────────────────────────────
function horasDaEquipe(r, ctx, x) {
  const ad = complementar(x, "adicionais");
  const fe = complementar(x, "fechamento");
  const porNomeAd = new Map((ad?.linhas ?? []).map((l) => [l.nome, l]));
  const porIdFe = new Map((fe?.linhas ?? []).map((l) => [l.colaboradorId, l]));
  const he = (l, bp) => { const f = (l.horasExtrasPorPercentual ?? []).find((h) => h.percentualBp === bp); return l.horasExtrasPorPercentual === null ? null : f ? f.segundos : 0; };
  const outras = (l) => (l.horasExtrasPorPercentual ?? []).filter((h) => ![5000, 10000].includes(h.percentualBp));
  const cel = (seg, pendente = false) => (seg === null || seg === undefined ? `<span class="cx-nd">${pendente ? "pendente" : "—"}</span>` : seg === 0 ? '<span class="cx-zero">0h00</span>' : esc(hhmm(seg)));
  const linhas = (r.colaboradores ?? []).map((l) => {
    const a = porNomeAd.get(l.nome); const f = porIdFe.get(l.colaboradorId);
    const inc = a?.inconsistencias?.length ?? 0;
    return `<tr><td class="ce-pessoa"><button type="button" class="ce-abrir" data-secao-colab="calendario" data-colaborador="${esc(l.colaboradorId)}">${avatar(l.nome)}<span><strong>${esc(l.nome)}</strong><small>${esc(l.unidade?.nome ?? "sem lotação")}</small></span></button></td>
<td class="num" data-rotulo="Trabalhadas">${cel(l.horasTrabalhadasSeg, true)}</td><td class="num" data-rotulo="Extras 50%">${cel(he(l, 5000), true)}</td><td class="num" data-rotulo="Extras 100%">${cel(he(l, 10000), true)}</td>
<td class="num" data-rotulo="Outros %">${outras(l).length ? outras(l).map((h) => `${h.percentualBp == null ? "sem regra" : esc(pct(h.percentualBp))} ${esc(hhmm(h.segundos))}`).join("<br>") : '<span class="cx-zero">—</span>'}</td>
<td class="num" data-rotulo="Noturno">${l.noturnoReduzidoSeg == null ? '<span class="cx-nd">pendente</span>' : `${esc(hhmm(l.noturnoReduzidoSeg))}<small class="cx-sub-num">${esc(hhmm(l.noturnoRelogioSeg))} relógio</small>`}</td>
<td class="num" data-rotulo="Atrasos">${fe ? cel(f?.atrasos ?? null) : '<span class="cx-nd" title="Atrasos vêm do relatório de eventos (exige acesso a dados sensíveis)">•••</span>'}</td>
<td class="num" data-rotulo="Faltas (dias)">${fe ? (f?.faltas ? esc(String(f.faltas)) : '<span class="cx-zero">—</span>') : "•••"}</td>
<td data-rotulo="Inconsistências">${inc ? `<span class="selo selo--alerta">${esc(String(inc))}</span>` : '<span class="cx-zero">—</span>'}</td></tr>`;
  }).join("");
  const regras = (ad?.regrasVigentes ?? []).map((g) => `<li><strong>${esc(ROTULO_REGRA[g.tipo] ?? g.tipo)}</strong><span>${esc(g.fonte?.referencia ?? "")}</span><small>desde ${esc(dataBR(g.vigenciaInicio))}${g.vigenciaFim ? ` até ${esc(dataBR(g.vigenciaFim))}` : ""}</small></li>`).join("");
  const consolidar = pode(ctx, "colaboradores_conferir") ? formAcao({ url: "/colaboradores/consolidar", titulo: "Reconsolidar horas da competência", rotulo: "Consolidar", aviso: "Recalcula horas pelas marcações e regras vigentes (não grava valores).", campos: oculto("competencia", ctx.competencia) }) : "";
  const evento = pode(ctx, "colaboradores_gerir") ? formularioDeEvento(ctx) : "";
  const acoes = acoesDaVisao("horas", "Ações de ponto", `${consolidar}${evento}`);
  return {
    acoes: acoes.botao,
    corpo: `<p class="cx-explica">Horas extras 50%, horas extras 100% e atrasos são eventos <strong>separados</strong>: nenhum é abatido do outro aqui. O saldo do fornecedor fica em “AvanteOne × apuração”, como indicador.</p>
<div class="tabela-rolagem"><table class="tabela tabela--horas"><caption class="sr">Horas da equipe na competência</caption><thead><tr><th>Pessoa</th><th class="num">Trabalhadas</th><th class="num">Extras 50%</th><th class="num">Extras 100%</th><th class="num">Outros %</th><th class="num">Adicional noturno</th><th class="num">Atrasos</th><th class="num">Faltas</th><th>Inconsistências</th></tr></thead>
<tbody>${linhas || '<tr><td colspan="9" class="cx-vazio">Nenhum colaborador com vínculo nesta competência.</td></tr>'}</tbody></table></div>
${erroComplementar(x, "adicionais", "Inconsistências e regras indisponíveis")}
${bloco("Regras aplicadas", `${regrasDoMotorHtml(ad?.regrasDoMotor)}${regras ? `<h4 class="cx-sub">Cadastradas no banco</h4><ul class="cx-regras">${regras}</ul>` : '<p class="cx-vazio">Nenhuma regra cadastrada no banco; o cálculo usa o pacote do motor acima (com fonte), e nada é presumido fora dele.</p>'}`, { sub: "Uma só lista, a mesma da Conferência salarial: o que é aplicado no cálculo, o que é inferido, o que aguarda homologação e o que já está cadastrado." })}${acoes.gaveta}`,
  };
}
const ESTADO_REGRA = { APLICADA_NO_CALCULO: "aplicada no cálculo", INFERIDA: "inferida (fonte não conferida ou aplicabilidade a confirmar)", HOMOLOGADA: "homologada", AGUARDANDO_HOMOLOGACAO: "aguardando homologação", CADASTRADA_NO_BANCO: "cadastrada no banco", SO_NO_PACOTE_DO_MOTOR: "só no pacote do motor" };
function regrasDoMotorHtml(regras) {
  if (!Array.isArray(regras) || !regras.length) return "";
  const porPacote = regras.reduce((o, g) => { (o[g.pacote] ??= { cidade: g.cidade, versao: g.pacoteVersao, itens: [] }).itens.push(g); return o; }, {});
  return Object.values(porPacote).map((p) => `<h4 class="cx-sub">${esc(p.cidade ?? "")} · pacote ${esc(p.versao)}</h4><ul class="cx-regras">${p.itens.map((g) => `<li><strong>${esc(g.tema)}</strong><span>${esc(g.referencia ?? "")}</span><small>${esc(g.vigenciaInicio ? dataBR(g.vigenciaInicio) : "—")}${g.vigenciaFim ? ` a ${esc(dataBR(g.vigenciaFim))}` : " em aberto"} · ${g.estados.map((e) => esc(ESTADO_REGRA[e] ?? e)).join(" · ")}</small></li>`).join("")}</ul>`).join("");
}
const ROTULO_REGRA = { HORA_EXTRA: "Horas extras", ADICIONAL_NOTURNO: "Adicional noturno", DIVISOR_HORAS: "Divisor de horas", VENCIMENTO: "Vencimento", FERIADO: "Feriados", ENCARGO_PATRONAL: "Encargo patronal", PROPORCIONALIDADE: "Proporcionalidade", DSR: "DSR" };

function formularioDeEvento(ctx) {
  return formAcao({ url: "/colaboradores/evento", titulo: "Lançar evento do colaborador", rotulo: "Lançar evento", aviso: "Entra na previsão na hora e vai para o relatório de eventos da contabilidade.",
    campos: `${seletorColaborador(ctx)}<label>Evento <select name="tipo">${Object.entries(TIPO_EVENTO).map(([k, t2]) => `<option value="${k}">${esc(t2)}</option>`).join("")}</select></label>${oculto("competencia", ctx.competencia)}${campo("Data (ou início)", "inicio", { tipo: "date" })}${campo("Fim (férias/afastamento)", "fim", { tipo: "date" })}${campo("Atraso (hh:mm)", "horas", { extra: 'placeholder="0:30"' })}${campo("Valor (R$) — quebra de caixa, gratificação, bonificação", "valor", { extra: 'inputmode="decimal"' })}${campo("Descrição", "descricao")}${oculto("chave", chaveNova("ev"))}` });
}

// ── Ponto e jornada: AvanteOne × apuração independente ───────────────────────────────────────────────────────────────────
function comparativo(r, ctx, x) {
  const integ = complementar(x, "integracoes");
  const gest = complementar(x, "gestao");
  const conexoes = (integ?.conexoes ?? []).filter((c) => c.situacao === "ATIVA");
  const pessoas = gest?.colaboradores ?? [];
  const porNome = new Map((r.linhas ?? []).map((l) => [l.nome, l]));
  const linhas = pessoas.map((l) => {
    const a = porNome.get(l.nome);
    const nossa = a?.marcacoes; const deles = a?.pontoExterno;
    const botoes = conexoes.length && pode(ctx, "colaboradores_conferir") ? conexoes.map((cx) => `<button type="button" class="cx-ir" data-colab-consulta="${esc(`colaboradores/integracoes/apuracao-fornecedor?conexao=${encodeURIComponent(cx.id)}&colaborador=${encodeURIComponent(l.colaboradorId)}`)}" data-colab-bloco="apuracao" data-colab-alvo="mr-${esc(l.colaboradorId)}">Consultar ${conexoes.length > 1 ? esc(cx.ambiente) : "o fornecedor"}</button>`).join("") : '<span class="cx-nd">sem conexão ativa</span>';
    return `<tr><td class="ce-pessoa">${avatar(l.nome)}<span><strong>${esc(l.nome)}</strong></span></td>
<td class="num" data-rotulo="Extras (apuração)">${nossa?.extrasMin != null ? esc(hhmm(nossa.extrasMin * 60)) : '<span class="cx-nd">—</span>'}</td><td class="num" data-rotulo="Extras (fornecedor)">${deles?.extrasMin != null ? esc(hhmm(deles.extrasMin * 60)) : '<span class="cx-nd">—</span>'}</td>
<td class="num" data-rotulo="Noturno (apuração)">${nossa?.noturnosReduzidosSeg != null ? esc(hhmm(nossa.noturnosReduzidosSeg)) : '<span class="cx-nd">—</span>'}</td><td class="num" data-rotulo="Noturno (fornecedor)">${deles?.noturnosReduzidosSeg != null ? esc(hhmm(deles.noturnosReduzidosSeg)) : '<span class="cx-nd">—</span>'}</td>
<td data-rotulo="Relatório mensal">${botoes}</td></tr><tr class="cmp-alvo"><td colspan="6"><div id="mr-${esc(l.colaboradorId)}" aria-live="polite"></div></td></tr>`;
  }).join("");
  return {
    corpo: `<div class="cmp-fontes"><article><h4>Apuração independente</h4><p>Calculada pelo sistema a partir das marcações e das regras com fonte. Não é homologada.</p></article>
<article><h4>Sistema de ponto</h4><p>Totais lidos do AvanteOne (somente leitura). Referência para comparação, nunca substitui automaticamente.</p></article>
<article><h4>Relatório mensal do fornecedor</h4><p>Consulta ao vivo do month-register, por pessoa. Líquido e saldo são <strong>indicadores</strong>, não base de pagamento.</p></article></div>
${erroComplementar(x, "integracoes", "Conexões indisponíveis")}
<div class="tabela-rolagem"><table class="tabela tabela--cmp"><caption class="sr">AvanteOne × apuração independente</caption><thead><tr><th>Pessoa</th><th class="num">Extras · apuração</th><th class="num">Extras · fornecedor</th><th class="num">Noturno · apuração</th><th class="num">Noturno · fornecedor</th><th>Relatório mensal</th></tr></thead><tbody>${linhas || '<tr><td colspan="6" class="cx-vazio">Sem colaboradores com vínculo.</td></tr>'}</tbody></table></div>`,
  };
}

/** Bloco do month-register (carregado sob demanda). Brutos separados; líquido e saldo como indicadores auxiliares. */
export function blocoApuracaoDoFornecedor(d) {
  const b = d.eventosBrutos ?? {}; const a = d.indicadoresAuxiliares ?? {};
  const v = (s) => (s == null ? '<span class="cx-nd">não informado</span>' : esc(s));
  return `<div class="mr"><p class="mr-cab">${selo(["Referência do fornecedor", "info"])} ${esc(d.nomeNaOrigem ?? "")} · ${esc(dataBR(d.periodo?.inicio))} a ${esc(dataBR(d.periodo?.fim))}</p>
<dl class="mr-brutos"><div><dt>Trabalhadas</dt><dd>${v(b.trabalhadas)}</dd></div><div><dt>Extras 50% (bruto)</dt><dd>${v(b.extras50)}</dd></div><div><dt>Atrasos</dt><dd>${v(b.atrasos)}</dd></div><div><dt>Faltas</dt><dd>${v(b.faltas)}</dd></div><div><dt>Noturnas</dt><dd>${v(b.noturnas)}</dd></div></dl>
<dl class="mr-aux"><div><dt>Extras 50% líquidas <small>indicador</small></dt><dd>${v(a.extras50Liquido)}</dd></div><div><dt>Saldo <small>indicador</small></dt><dd>${v(a.saldo)}</dd></div></dl>
<p class="mr-nota">Líquido = extras 50% − atrasos; saldo = extras 50% + 100% − atrasos. Usados como base, descontariam o atraso duas vezes.</p>
${(d.pendenciasDoFornecedor ?? []).length ? `<ul class="mr-pend">${d.pendenciasDoFornecedor.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}</div>`;
}
export const BLOCOS_COLABORADORES = Object.freeze({ apuracao: blocoApuracaoDoFornecedor });

/**
 * 09/12: totais OPERACIONAIS da unidade = os da própria unidade + os de cada empregadora de origem (cada origem já devolve seus
 * totais na fração DESTA unidade, com a mesma regra do servidor). Valor nulo em qualquer parcela deixa o total nulo (pendente),
 * nunca zero; contagens somam. Sem origens, devolve os totais originais.
 */
export function somarTotaisOperacionais(base = {}, origens = []) {
  const partes = origens.map((o) => o.acompanhamento?.totais).filter(Boolean);
  if (!partes.length) return base;
  const soma = (k) => [base, ...partes].reduce((s, t) => (s == null || t[k] == null ? null : s + Number(t[k])), 0);
  const cont = (k) => [base, ...partes].reduce((s, t) => s + Number(t[k] ?? 0), 0);
  const pend = (k) => [base.distribuicaoPendente, ...partes.map((t) => t.distribuicaoPendente)].filter(Boolean).reduce((s, d) => (s == null || d[k] == null ? null : s + Number(d[k])), 0);
  return { ...base, colaboradores: cont("colaboradores"), brutoPrevistoCentavos: soma("brutoPrevistoCentavos"), liquidoPrevistoCentavos: soma("liquidoPrevistoCentavos"),
    acumuladoAteHojeCentavos: soma("acumuladoAteHojeCentavos"), adicionaisEstimadosCentavos: soma("adicionaisEstimadosCentavos"),
    distribuicaoPendente: { colaboradores: pend("colaboradores"), brutoPrevistoCentavos: pend("brutoPrevistoCentavos") },
    parciais: cont("parciais"), semSalario: cont("semSalario"), empresaPendente: cont("empresaPendente"), empresaDivergente: cont("empresaDivergente") };
}

// ── Folha e benefícios: acompanhamento salarial ──────────────────────────────────────────────────────────────────────────
function acompanhamento(r0, ctx, x) {
  // 09/12: linhas de quem trabalha aqui e é empregado por outra empresa (já na fração DESTA unidade; sem rateio presumido).
  const origens = complementar(x, "externas")?.origens ?? [];
  const deOutras = r0.incluiOutrasEmpresas ? [] : origens.flatMap((o) => (o.acompanhamento?.colaboradores ?? []).map((l) => ({ ...l, origemUnidadeId: o.origemUnidadeId, deOutraEmpresa: true })));
  const r = deOutras.length ? { ...r0, colaboradores: [...(r0.colaboradores ?? []), ...deOutras], totais: somarTotaisOperacionais(r0.totais ?? {}, origens) } : r0;
  const t = r.totais ?? {};
  const restrito = r.sensivelDisponivel === false;
  const v = r.vencimentoDaCompetencia;
  const he = (l) => (l.horasExtrasPorPercentual ?? []).length ? l.horasExtrasPorPercentual.map((x2) => `<span class="ca-he"><small>${x2.percentualBp == null ? "sem regra" : esc(pct(x2.percentualBp))}</small>${esc(hhmm(x2.segundos))}</span>`).join("") : (l.horasExtrasPorPercentual === null ? '<span class="cx-nd">sem ponto</span>' : '<span class="cx-zero">—</span>');
  const linhas = (r.colaboradores ?? []).map((l0) => {
    // Sem salário cadastrado, o que deriva dele é DESCONHECIDO (o cálculo devolve 0 por falta de base): mostra pendente, nunca zero.
    const semBase = l0.salarioContratualCentavos === null && !restrito;
    const l = semBase ? { ...l0, adicionaisEstimadosCentavos: null, brutoPrevistoCentavos: null, liquidoPrevistoCentavos: null } : l0;
    return `<tr>
<td class="ce-pessoa"><button type="button" class="ce-abrir" data-secao-colab="perfil" data-colaborador="${esc(l.colaboradorId)}"${l.origemUnidadeId ? ` data-origem="${esc(l.origemUnidadeId)}"` : ""}>${avatar(l.nome)}<span><strong>${esc(l.nome)}</strong>${l.deOutraEmpresa ? selo([`Empregada por ${l.empresa?.nome ?? "outra empresa"}`, "info"]) : ""}${l.presenca?.distribuicaoPendente ? selo(["Distribuição operacional pendente", "alerta"]) : ""}<small>${esc(l.cargo ?? "sem função")} · ${esc(l.unidade?.nome ?? "sem lotação")}</small></span></button>${l.empresa && l.empresa.situacao !== "CONFIRMADO" ? `<span class="ca-empresa" title="Empresa empregadora ${l.empresa.divergente ? "divergente entre as fontes" : "a confirmar"}">${l.empresa.divergente ? "empresa divergente" : "empresa a confirmar"}</span>` : ""}</td>
<td class="num" data-rotulo="Salário">${dinheiro(l.salarioContratualCentavos, restrito)}<small class="cx-sub-num">${l.cargaMensalHoras ? `${esc(String(l.cargaMensalHoras))} h/mês` : "carga pendente"}</small></td>
<td class="num" data-rotulo="Trabalhadas">${l.horasTrabalhadasSeg == null ? '<span class="cx-nd">pendente</span>' : esc(hhmm(l.horasTrabalhadasSeg))}</td><td class="num" data-rotulo="Horas extras">${he(l)}</td>
<td class="num" data-rotulo="Noturno">${l.noturnoReduzidoSeg == null ? '<span class="cx-nd">pendente</span>' : esc(hhmm(l.noturnoReduzidoSeg))}</td>
<td class="num" data-rotulo="Adicionais">${dinheiro(l.adicionaisEstimadosCentavos, restrito)}</td><td class="num" data-rotulo="Benefícios">${dinheiro(l.beneficiosCentavos, restrito)}</td><td class="num" data-rotulo="Descontos">${dinheiro(l.descontosEAdiantamentosCentavos, restrito)}</td>
<td class="num ca-destaque" data-rotulo="Bruto previsto">${dinheiro(l.brutoPrevistoCentavos, restrito)}<small class="cx-sub-num">${esc((SITUACAO_PROV[l.situacaoProvisao] ?? [l.situacaoProvisao])[0] ?? "")}</small></td>
<td class="num" data-rotulo="Líquido previsto">${dinheiro(l.liquidoPrevistoCentavos, restrito)}${l.liquidoParcial ? '<small class="cx-sub-num">sem INSS/IRRF</small>' : ""}</td>
<td class="num" data-rotulo="Folha oficial">${l.folhaOficialCentavos != null ? valor(l.folhaOficialCentavos) : l.folhaOficialEstado ? selo(ESTADO_FOLHA[l.folhaOficialEstado] ?? [l.folhaOficialEstado, "neutro"]) : '<span class="cx-nd">não importada</span>'}</td>
<td data-rotulo="Vencimento">${l.proximoVencimento ? esc(dataBR(l.proximoVencimento)) : "—"}${l.dataOperacional && l.dataOperacional !== l.proximoVencimento ? `<small class="cx-sub-num">pagar ${esc(dataBR(l.dataOperacional))}</small>` : ""}</td>
<td data-rotulo="Situação">${selo(STATUS_FIN[l.statusFinanceiro] ?? [l.statusFinanceiro, "neutro"])}</td></tr>`;
  }).join("");
  const formularios = [
    pode(ctx, "colaboradores_conferir") ? formAcao({ url: "/colaboradores/provisao/gerar", titulo: "Atualizar a provisão salarial agora", rotulo: "Atualizar provisão", aviso: "Recalcula a previsão de todos os vínculos da competência. Não cria conta a pagar.", campos: oculto("competencia", ctx.competencia) }) : "",
    pode(ctx, "colaboradores_gerir") ? formularioDeEvento(ctx) : "",
    pode(ctx, "colaboradores_gerir") ? formAcao({ url: "/colaboradores/vinculo/confirmar", titulo: "Confirmar empresa empregadora", rotulo: "Confirmar", aviso: "As informações das fontes continuam registradas; a divergência segue visível.",
      campos: `${seletorColaborador(ctx)}${campo("CNPJ", "cnpj", { obrigatorio: true, extra: 'inputmode="numeric"' })}${campo("Razão social", "nome", { obrigatorio: true })}${campo("Vínculo desde", "vigenciaInicio", { tipo: "date", obrigatorio: true })}${campo("Documento conferido (contrato, CTPS digital, eSocial)", "documentoReferencia", { obrigatorio: true })}${campo("Justificativa", "justificativa", { obrigatorio: true })}` }) : "",
  ].join("");
  const acoes = acoesDaVisao("acompanhamento", "Acompanhamento salarial", formularios);
  return {
    acoes: acoes.botao,
    corpo: `<div class="ck-faixa ck-faixa--5">
${kpi("Com vínculo", esc(String(t.colaboradores ?? 0)), { nota: `${esc(String(t.parciais ?? 0))} parcial(is) · ${esc(String(t.semSalario ?? 0))} sem salário${t.distribuicaoPendente?.colaboradores ? ` · ${esc(String(t.distribuicaoPendente.colaboradores))} com distribuição pendente` : ""}` })}
${kpi("Bruto previsto", dinheiro(t.brutoPrevistoCentavos, restrito), { nota: `acumulado até hoje ${restrito ? "•••" : t.acumuladoAteHojeCentavos == null ? "pendente" : esc(moeda(t.acumuladoAteHojeCentavos))}` })}
${kpi("Líquido previsto", dinheiro(t.liquidoPrevistoCentavos, restrito), { nota: "antes de INSS e IRRF do empregado" })}
${kpi("Vencimento do salário", v?.vencimentoLegal ? esc(dataBR(v.vencimentoLegal)) : "—", { nota: esc(v?.memoria ?? ""), dica: v?.regra?.padraoDeLei ? "Padrão da CLT (art. 459)" : "" })}
${kpi("Empresa empregadora", `${esc(String(t.empresaPendente ?? 0))}<small> a confirmar</small>`, { nota: `${esc(String(t.empresaDivergente ?? 0))} com fontes divergentes`, tom: t.empresaDivergente ? "alerta" : "" })}</div>
<p class="cx-explica">${restrito ? "" : "Valores com selo <strong>Pendente</strong> dependem de dado ou regra que ainda não existe e nunca são tratados como zero. "}A folha do DP é a referência do fechamento. Provisão gravada: ${esc(String(r.provisao?.gravadas ?? 0))} pessoa(s)${r.provisao?.ultimaAtualizacao ? `, atualizada em ${esc(dataBR(r.provisao.ultimaAtualizacao))}` : " (a tabela mostra o cálculo ao vivo)"}.</p>
<div class="tabela-rolagem tabela-rolagem--fixa"><table class="tabela tabela--acompanhamento"><caption class="sr">Acompanhamento salarial — ${esc(nomeCompetencia(r.competencia ?? ctx.competencia))}</caption><thead><tr>
<th>Pessoa</th><th class="num">Salário</th><th class="num">Trabalhadas</th><th class="num">Horas extras</th><th class="num">Noturno</th><th class="num">Adicionais</th><th class="num">Benefícios</th><th class="num">Descontos</th><th class="num">Bruto previsto</th><th class="num">Líquido previsto</th><th class="num">Folha oficial</th><th>Vencimento</th><th>Situação</th>
</tr></thead><tbody>${linhas || '<tr><td colspan="13" class="cx-vazio">Nenhum colaborador com vínculo nesta competência.</td></tr>'}</tbody></table></div>${acoes.gaveta}`,
  };
}

// ── Folha e benefícios: fechamento guiado ────────────────────────────────────────────────────────────────────────────────
const ETAPA = { ok: ["Concluída", "ok"], atencao: ["Atenção", "alerta"], bloqueio: ["Bloqueia o fechamento", "erro"], pendente: ["Pendente", "neutro"] };
function fechamentoGuiado(r, ctx, x) {
  const gest = complementar(x, "gestao"); const pain = complementar(x, "painel"); const fol = complementar(x, "folha"); const ad = complementar(x, "adicionais");
  const pend = r.pendencias ?? [];
  const contar = (m) => pend.filter((p) => p.motivo === m).length;
  const pessoas = gest?.colaboradores ?? [];
  const inc = (ad?.linhas ?? []).reduce((s, l) => s + (l.inconsistencias?.length ?? 0), 0);
  const dv = pain?.divergenciasPendentes ?? null;
  const bloqDiv = dv ? Number(dv.folha ?? 0) + Number(dv.auditoriaDoDocumento ?? 0) : null;
  const oficial = (fol?.folhas ?? []).filter((f) => f.origem === "FOLHA_OFICIAL" && f.estado !== "SUBSTITUIDA").sort((a, b2) => b2.versaoFolha - a.versaoFolha)[0] ?? null;
  const st = (k) => pessoas.filter((p) => p.statusFinanceiro === k).length;
  const etapas = [
    { t: "Competência", s: "ok", d: `${esc(nomeCompetencia(r.competencia ?? ctx.competencia))} selecionada.` },
    { t: "Cobertura dos colaboradores", s: !gest ? "pendente" : contar("SEM_PONTO_IMPORTADO") || (gest.totais?.semSalario ?? 0) ? "atencao" : "ok",
      d: gest ? `${esc(String(pessoas.length))} com vínculo · ${esc(String(contar("SEM_PONTO_IMPORTADO")))} sem ponto importado · ${esc(String(gest.totais?.semSalario ?? 0))} sem salário · ${esc(String(contar("SEM_MATRICULA")))} sem matrícula do DP` : "Acompanhamento indisponível.", ir: ["equipe", "Ver equipe"] },
    { t: "Ponto e adicionais", s: !ad ? "pendente" : inc ? "atencao" : "ok", d: ad ? `${esc(String(inc))} inconsistência(s) de marcação · ${esc(String((ad.regrasVigentes ?? []).length))} regra(s) com fonte vigentes` : "Consulta de adicionais indisponível.", ir: ["horas", "Conferir horas"] },
    { t: "Divergências", s: bloqDiv == null ? "pendente" : bloqDiv ? "bloqueio" : Number(dv.empresaNaoConfirmada ?? 0) + Number(dv.empresaEmpregadora ?? 0) ? "atencao" : "ok",
      d: dv ? `${esc(String(dv.folha ?? 0))} da folha sem justificativa · ${esc(String(dv.auditoriaDoDocumento ?? 0))} da auditoria em revisão · ${esc(String(Number(dv.empresaNaoConfirmada ?? 0) + Number(dv.empresaEmpregadora ?? 0)))} empresa(s) empregadora(s) a confirmar` : "Painel indisponível.", ir: ["folha", "Resolver"] },
    { t: "Folha oficial importada", s: !fol ? "pendente" : oficial ? "ok" : "pendente", d: oficial ? `Versão ${esc(String(oficial.versaoFolha))} · ${esc(String(oficial.colaboradores))} colaborador(es) · ${selo(ESTADO_FOLHA[oficial.estado] ?? [oficial.estado, "neutro"])}` : "Aguardando a folha do DP (Fortes).", ir: ["folha", "Importar folha"] },
    { t: "Comparar valores", s: !oficial ? "pendente" : oficial.estado === "DIVERGENTE" ? "bloqueio" : ["CONFERIDA", "APROVADA", "CONTABILIZADA"].includes(oficial.estado) ? "ok" : "atencao",
      d: oficial ? `Previsto ${pain?.indicadores?.folhaPrevista ? dinheiro(pain.indicadores.folhaPrevista.valorCentavos, pain.sensivelDisponivel === false) : "—"} · oficial ${pain?.indicadores?.folhaOficial?.valorCentavos !== undefined ? dinheiro(pain.indicadores.folhaOficial.valorCentavos, pain.sensivelDisponivel === false) : "—"} · ${["IMPORTADA", "PENDENTE_CONFERENCIA"].includes(oficial.estado) ? "conferência ainda não executada" : esc((ESTADO_FOLHA[oficial.estado] ?? [oficial.estado])[0])}` : "Depende da folha oficial.", ir: ["folha", "Conferir"] },
    { t: "Exportar para a contabilidade", s: (r.exportacoes ?? []).length ? "ok" : pend.length ? "atencao" : "pendente", d: (r.exportacoes ?? []).length ? `Versão ${esc(String(r.exportacoes[0].versao))} gerada em ${esc(dataBR(r.exportacoes[0].geradaEm))} (${esc(r.exportacoes[0].formato)})` : `Nenhum arquivo gerado${pend.length ? ` · ${esc(String(pend.length))} pendência(s) antes do envio` : ""}.`, abrir: "exportar" },
    { t: "Situação dos pagamentos", s: !pessoas.length ? "pendente" : st("VENCIDO") ? "bloqueio" : st("PAGO") === pessoas.length ? "ok" : "pendente", d: pessoas.length ? `${esc(String(st("PAGO")))} pago(s) · ${esc(String(st("PAGO_PARCIAL")))} em parte · ${esc(String(st("VENCIDO")))} vencido(s) · ${esc(String(pessoas.length - st("PAGO") - st("PAGO_PARCIAL") - st("VENCIDO")))} a pagar` : "—", ir: ["acompanhamento", "Ver pagamentos"] },
  ];
  const feitas = etapas.filter((e) => e.s === "ok").length;
  const bloqueios = etapas.filter((e) => e.s === "bloqueio").length;
  const geral = bloqueios ? ["Em conferência — há bloqueios", "erro"] : feitas === etapas.length ? ["Pronta para fechar", "ok"] : ["Em conferência", "alerta"];
  return {
    corpo: `<section class="fg-topo"><div><p class="fg-rot">Fechamento de ${esc(nomeCompetencia(r.competencia ?? ctx.competencia))}</p><p class="fg-estado">${selo(geral)}</p></div>
<div class="fg-progresso" role="progressbar" aria-valuemin="0" aria-valuemax="${etapas.length}" aria-valuenow="${feitas}" aria-label="Etapas concluídas"><span style="width:${(feitas / etapas.length) * 100}%"></span></div><p class="fg-conta"><b>${feitas}</b> de ${etapas.length} etapas${bloqueios ? ` · <b class="fg-bloq">${bloqueios}</b> bloqueio(s)` : ""}</p></section>
<ol class="fg-etapas">${etapas.map((e, k) => `<li class="fg-etapa fg-etapa--${e.s}"><span class="fg-n" aria-hidden="true">${e.s === "ok" ? "✓" : k + 1}</span><div class="fg-texto"><h4>${esc(e.t)}</h4><p>${e.d}</p></div><div class="fg-lado">${selo(ETAPA[e.s])}${e.ir ? irPara(e.ir[0], e.ir[1]) : e.abrir ? botaoGaveta("exportar", "Abrir exportação") : ""}</div></li>`).join("")}</ol>
<p class="cx-nota-rodape">A competência só é dada como pronta quando nenhuma etapa bloqueia. Nada aqui gera contas, pagamentos ou lançamentos.</p>
${gaveta("exportar", "Exportação para a contabilidade", `${filtroDoRelatorio(r)}${fechamento(r, ctx)}`, { largura: "larga" })}`,
  };
}
function filtroDoRelatorio(r) {
  return `<form class="filtros fg-filtro" data-filtro-local="colaboradores" aria-label="Relatório"><label>Relatório <select name="escopo">${[["UNIDADE", "Por unidade operacional (lotação)"], ["CNPJ", "Por empresa empregadora (CNPJ)"], ["CONSOLIDADO", "Consolidado (todas)"], ["COLABORADOR", "Individual (colaborador do filtro)"]].map(([v, t]) => `<option value="${v}"${(r.escopo ?? "UNIDADE") === v ? " selected" : ""}>${t}</option>`).join("")}</select></label><label>CNPJ empregador <input name="cnpj" inputmode="numeric" maxlength="18" value="${esc(r.cnpj ?? "")}" placeholder="só no consolidado"></label><button type="submit" class="botao">Atualizar prévia</button></form>`;
}

// ── Perfil individual ───────────────────────────────────────────────────────────────────────────────────────────────────

// ── Conferência salarial (Folha e benefícios) ─────────────────────────────────────────────────────────────────
// O servidor recalcula (motor de cálculo trabalhista) a partir das marcações, escalas, contratos e regras; aqui só se desenha. Valor
// desconhecido NUNCA aparece como R$ 0,00. A folha original da contabilidade fica intacta ao lado do recalculado.
const NOME_RUBRICA_CS = Object.freeze({ HORA_EXTRA_50: "Hora extra 50%", HORA_EXTRA_100: "Hora extra 100%", ADICIONAL_NOTURNO: "Adicional noturno", DSR: "DSR", ATRASOS: "Atrasos", INTERVALO_SUPRIMIDO: "Intervalo suprimido (indenizatório)" });
const SITUACAO_CS = Object.freeze({ PRONTO_PARA_CONTABILIDADE: ["Pronto para a contabilidade", "ok"], COM_PENDENCIAS: ["Com pendências", "alerta"], SEM_PONTO_NA_COMPETENCIA: ["Sem ponto na competência", "neutro"], BLOQUEADO_SEM_SALARIO_OU_DIVISOR: ["Sem salário ou divisor", "erro"] });
const CLASSE_CS = Object.freeze({ CONFERIVEL: ["Conferível", "ok"], ESTIMATIVA: ["Estimativa", "alerta"], BLOQUEADO: ["Bloqueado", "erro"] });
const MOTIVO_CS = Object.freeze({
  SEM_SALARIO_OU_DIVISOR: "sem salário ou divisor documentado", SEM_MARCACOES: "sem marcações na competência", HA_JORNADA_INCOMPLETA: "há jornada incompleta (batida faltante)", JORNADA_COM_ASSOCIACAO_A_CONFERIR: "jornada com associação de batidas a conferir",
  SEMANA_PENDENTE: "semana pendente (borda da competência ou incompleta)", REGIME_NAO_DEFINIDO: "regime de trabalho não definido", REGIME_INFERIDO_DAS_ESCALAS: "regime inferido das escalas (confirmar no contrato)", SEM_REGRA_VIGENTE: "sem regra vigente no pacote",
  REGRA_NAO_CONFERIDA_NA_FONTE: "regra ainda não conferida na fonte", REGRAS_NAO_HOMOLOGADAS: "regras ainda não homologadas", CRITERIO_DE_FERIADO_A_VALIDAR: "critério de feriado a validar com a contabilidade",
});
const PEND_CS = Object.freeze({ SEM_SALARIO: "Sem salário-base documentado", SEM_DIVISOR: "Sem divisor documentado", JORNADA_INCOMPLETA: "Jornada incompleta", SEMANA_DE_BORDA: "Semana que atravessa a competência", SEMANA_COM_JORNADA_INCOMPLETA: "Semana com jornada incompleta", SEMANA_INCOMPLETA_NA_JANELA: "Semana fora da janela carregada",
  SEM_MARCACOES_NA_COMPETENCIA: "Sem marcações na competência", REGIME_NAO_DEFINIDO: "Regime não definido", FERIADO_COMPENSADO: "Feriado tratado como compensado", SEM_REGRA_AN: "Sem regra de adicional noturno", SEM_REGRA_HE50: "Sem regra de hora extra", SEM_PREVISTO_NA_ESCALA: "Dia sem jornada prevista" });
const horasPendCs = (s) => (s == null ? '<span class="cx-nd">pendente</span>' : esc(hhmm(s)));

function memoriaDaConferencia(l, restrito) {
  const c = l.calculo;
  const rubricas = c.rubricas.filter((r) => r.parcelas.length || r.quantidadeSeg).map((r) => {
    const cmp = l.comparacao.linhas.find((x) => x.rubrica === r.rubrica);
    const parcelas = r.parcelas.map((p) => `<tr>${td("Referência", esc(String(p.ref)))}${td("Quantidade", p.seg == null ? "—" : esc(hhmm(p.seg)), "num")}${td("Valor", dinheiro(p.valorCentavos, restrito), "num")}${td("Como foi calculado", esc(p.descricao))}</tr>`).join("");
    const regras = r.regras.map((g) => `<li><strong>${esc(g.id)}</strong> — ${esc(g.referencia)} <small>(${esc(g.situacaoFonte === "CONFERIDA_NA_FONTE" ? "conferida na fonte" : g.situacaoFonte === "INFORMADA_NAO_CONFERIDA" ? "informada, não conferida" : g.situacaoFonte)})</small></li>`).join("");
    return `<details class="cs-rubrica"><summary><strong>${esc(NOME_RUBRICA_CS[r.rubrica] ?? r.rubrica)}</strong> · ${r.quantidadeSeg == null ? "" : `${esc(hhmm(r.quantidadeSeg))} · `}recalculado ${dinheiro(r.valorCentavos, restrito)} · original ${dinheiro(cmp?.originalCentavos ?? null, restrito)} · diferença ${dinheiro(cmp?.diferencaCentavos ?? null, restrito)} ${selo(CLASSE_CS[r.situacao] ?? [r.situacao, "neutro"])}</summary>
${r.motivos.length ? `<p class="nota">Por que não é definitivo: ${r.motivos.map((m) => esc(MOTIVO_CS[m] ?? m)).join("; ")}.</p>` : ""}
${tabela(`Parcelas de ${NOME_RUBRICA_CS[r.rubrica] ?? r.rubrica} (a soma das parcelas é o total da rubrica)`, ["Referência", "Quantidade", "Valor", "Como foi calculado"], parcelas, "Sem parcelas.")}
${regras ? `<p class="nota">Regras e documentos que fundamentam:</p><ul>${regras}</ul>` : ""}</details>`;
  }).join("");
  const jornadas = c.memoria.jornadas.map((j) => `<tr>${td("Dia", esc(dataBR(j.dia)))}${td("Marcações", esc(j.marcacoes.join(" · ")))}${td("Trabalhado", esc(hhmm(j.trabalhadoSeg)), "num")}${td("Intervalo", esc(hhmm(j.intervaloSeg)), "num")}${td("Noturno (relógio → reduzido)", j.relogioNoturnoSeg == null ? "—" : `${esc(hhmm(j.relogioNoturnoSeg))} → ${esc(hhmm(j.reduzidoNoturnoSeg))}`, "num")}${td("Feriado", esc(j.feriadoNome ?? ""))}${td("Sinais", esc((j.sinais ?? []).join(", ")))}</tr>`).join("");
  const semanas = c.memoria.semanas.map((w) => `<tr>${td("Semana", esc(`${dataBR(w.semanaInicio)} a ${dataBR(w.semanaFim)}`))}${td("Dias úteis", esc(String(w.diasUteis)), "num")}${td("Limite", esc(hhmm(w.limiteSeg)), "num")}${td("Trabalhado (sem feriado)", esc(hhmm(w.trabalhadoSeg)), "num")}${td("Excedente", esc(hhmm(w.excedenteSeg)), "num")}${td("Situação", esc(w.status))}</tr>`).join("");
  const cen = l.cenarios.map((k) => `<tr>${td("Cenário", esc(k.nome))}${td("Total de adicionais", dinheiro(k.totalAdicionaisCentavos, restrito), "num")}</tr>`).join("");
  const pend = [...c.pendencias.map((p) => `<li><strong>${esc(PEND_CS[p.codigo] ?? p.codigo)}</strong>: ${esc(p.texto)}</li>`), ...l.jornadasIncompletas.map((j) => `<li><strong>Jornada incompleta</strong> em ${esc(dataBR(j.dia))}: ${esc(j.sinais.join(", "))}</li>`)].join("");
  return `<div class="cs-memoria">
<p class="nota">Base do cálculo: ${l.contrato.salarioBaseCentavos == null && !restrito ? "salário pendente" : `salário ${dinheiro(l.contrato.salarioBaseCentavos, restrito)}`} ÷ divisor ${l.contrato.divisor ?? "pendente"}${l.contrato.divisor ? ` (${esc(l.contrato.origemDivisor === "CADASTRO" ? "do cadastro" : "da folha original — confirmar no contrato")})` : ""} = valor da hora ${dinheiro(l.contrato.horaNormalCentavos, restrito)} · regime ${esc(l.contrato.regime ?? "pendente")}${l.contrato.regimeInferido ? " (inferido das escalas)" : ""} · pacote ${esc(l.pacote?.versao ?? "—")} (${esc(l.pacote?.atribuicao === "INFORMADO" ? "informado" : "atribuído pelo nome da unidade — confirmar")}).</p>
<p class="nota">Horas: ${esc(hhmm(c.horas.trabalhadasSeg))} trabalhadas · ${esc(hhmm(c.horas.normaisSeg))} normais · HE 50% ${esc(hhmm(c.horas.he50Seg))} · HE 100% ${esc(hhmm(c.horas.he100Seg))} · noturnas ${c.horas.noturnasRelogioSeg == null ? "pendente" : `${esc(hhmm(c.horas.noturnasRelogioSeg))} de relógio / ${esc(hhmm(c.horas.noturnasReduzidasSeg))} reduzidas`} · atrasos ${esc(hhmm(c.horas.atrasoSeg))} · ${c.horas.jornadasCompletas} jornada(s) completa(s), ${c.horas.jornadasIncompletas} incompleta(s), ${c.horas.jornadasAConferir} a conferir.</p>
${rubricas || '<p class="nota">Nenhuma rubrica com horas ou valor nesta competência.</p>'}
<p class="nota">DSR: ${c.dsr.diasDeDsrNoVinculo.length} dia(s) (domingos e feriados no vínculo) sobre ${c.dsr.diasUteisMes} dias úteis.</p>
${tabela("Jornadas consideradas (dia de referência = dia da entrada)", ["Dia", "Marcações", "Trabalhado", "Intervalo", "Noturno (relógio → reduzido)", "Feriado", "Sinais"], jornadas, "Nenhuma jornada completa.")}
${semanas ? tabela("Semanas (hora extra 50% pelo regime de 44 h)", ["Semana", "Dias úteis", "Limite", "Trabalhado (sem feriado)", "Excedente", "Situação"], semanas, "") : ""}
${tabela("Cenários lado a lado — nada vira definitivo sem a decisão trabalhista", ["Cenário", "Total de adicionais"], cen, "")}
${pend ? `<p class="nota">Pendências:</p><ul>${pend}</ul>` : ""}
<p class="nota">Pagamentos comprovados: <span class="cx-nd">não informados</span> · complemento líquido: ${selo(["Pendente de validação", "alerta"])} <small>${esc(l.complemento.observacao)}</small></p></div>`;
}


const chaveR = (p) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const TIPO_QUESTAO_CS = { MARCACAO_ISOLADA: "Marcação isolada", BATIDA_FALTANTE: "Marcação faltando ou sobrando", JORNADA_LONGA: "Jornada acima de 12 h", INTERVALO_LONGO: "Intervalo acima de 2 h", ASSOCIACAO_DUVIDOSA: "Associação de jornadas a confirmar" };
const ROTULO_RUBRICA_CS = { HORA_EXTRA_50: "HE 50%", HORA_EXTRA_100: "HE 100%", ADICIONAL_NOTURNO: "Adic. noturno", DSR: "DSR", INTERVALO_SUPRIMIDO: "Intervalo suprimido", ATRASO: "Atraso" };
const dataCurta = (d) => String(d ?? "").split("-").reverse().join("/");

/** Uma ação da Central de Resolução = um AJUSTE DE PONTO (nunca altera a marcação original): confirmar, corrigir horário, desconsiderar ou incluir. */
function formResolucao(q, a, colaboradorId) {
  const base = oculto("colaborador", colaboradorId) + oculto("chave", chaveR("res"));
  const just = (padrao) => `<label>Justificativa <input type="text" name="justificativa" required maxlength="500" value="${esc(padrao ?? "")}"></label>`;
  let campos; let titulo;
  if (a.acao === "CONFIRMAR") { titulo = a.rotulo; campos = base + oculto("tipo", "ALTERAR_HORARIO") + oculto("marcacao", a.marcacaoId) + oculto("novoMomento", a.momento) + just("Marcações conferidas e confirmadas pela gestão"); }
  else if (a.acao === "DESCONSIDERAR") { titulo = a.rotulo; campos = base + oculto("tipo", "DESCONSIDERAR") + oculto("marcacao", a.marcacaoId) + just(""); }
  else if (a.acao === "ALTERAR_HORARIO") { const m = q.marcacoes.find((x) => x.id === a.marcacaoId); titulo = a.rotulo; campos = base + oculto("tipo", "ALTERAR_HORARIO") + oculto("marcacao", a.marcacaoId) + oculto("dia", m?.dia ?? q.dia) + `<label>Horário efetivo (HH:MM) <input type="time" name="horario" required value="${esc(a.horaAtual ?? "")}"></label>` + just(""); }
  else { titulo = a.rotulo; campos = base + oculto("tipo", "INCLUIR") + oculto("dia", a.dia) + `<label>Horário (HH:MM) <input type="time" name="horario" required value="${esc(a.sugestaoHora ?? "")}"></label><label class="caixa-marcar"><input type="checkbox" name="diaSeguinte" value="true"> depois da meia-noite (dia seguinte)</label>` + (a.tipoMarcacao ? oculto("tipoMarcacao", a.tipoMarcacao) : `<label>Tipo <select name="tipoMarcacao"><option value="ENTRADA">Entrada ou retorno</option><option value="SAIDA">Saída</option></select></label>`) + just(""); }
  return `<details class="cs-acao"><summary>${esc(titulo)}</summary><form class="acao" data-acao="/api/fv2/acoes/colaboradores/ajuste-ponto" data-recarregar="lista">${campos}
<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> Registrar como ajuste de ponto (a marcação original fica preservada, com histórico).</label>
<button type="submit" class="botao botao--primario">Registrar e recalcular</button><p class="resultado-acao" role="status" aria-live="polite"></p></form></details>`;
}


const CATEGORIA_CS = { CONTABILIDADE: "Contabilidade", GESTAO: "Gestão", CADASTRO: "Cadastro" };
const CLASSE_EVENTO_CS = { CONFERIVEL: "Eventos conferíveis (podem seguir para a sua conferência)", ESTIMATIVA: "Eventos estimados (dependem de resposta; não são definitivos)", BLOQUEADO: "Eventos bloqueados" };

/** Perguntas à contabilidade (com pessoas e valores), quem está sem apuração (evidências e documentos) e eventos por classe: tudo vem do cálculo do sistema. */
function paineisDaResolucao(r, restrito) {
  const res = r.resumoResolucao; if (!res) return "";
  const r$ = (v) => dinheiro(restrito ? null : (v ?? null), restrito);
  const crit = res.criterios.map((c) => `<details class="cs-questao"><summary><strong>${esc(c.titulo)}</strong> · ${esc(CATEGORIA_CS[c.categoria] ?? c.categoria)}<span class="cs-valor">Em jogo ${r$(c.valorCentavos)} · ${c.pessoas.length} pessoa(s)</span></summary>
<p class="cs-pergunta">${esc(c.pergunta)}</p><ul>${c.pessoas.map((p) => `<li>${esc(p.nome)} · ${r$(p.valorCentavos)}${p.rubricas.length ? ` <small>(${p.rubricas.map((x) => esc(ROTULO_RUBRICA_CS[x.rubrica] ?? x.rubrica)).join(", ")})</small>` : ""}</li>`).join("")}</ul>
<p class="nota">Os valores dos critérios se sobrepõem (a mesma rubrica pode depender de mais de um): não some as linhas. Ao responder, o critério é cadastrado com fonte e vigência e os eventos são recalculados.</p></details>`).join("");
  const sem = res.semApuracao.map((p) => `<details class="cs-questao"><summary><strong>${esc(p.nome)}</strong> · sem valor calculado</summary><p class="cs-pergunta">${esc(p.texto)}</p>
<h4>Evidências disponíveis</h4><ul>${(p.evidencias ?? []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
<h4>Documentos ou confirmações que faltam</h4><ul>${(p.documentosFaltantes ?? []).map((x) => `<li>${esc(x)}</li>`).join("") || "<li>—</li>"}</ul>
<p class="nota">Ausência de marcação não é tratada como ausência de trabalho, e a dispensa de controle de jornada não é presumida.</p></details>`).join("");
  const eventos = ["CONFERIVEL", "ESTIMATIVA", "BLOQUEADO"].map((k) => { const xs = res.eventos[k] ?? []; if (!xs.length) return ""; return `<details class="cs-questao"${k === "CONFERIVEL" ? " open" : ""}><summary><strong>${esc(CLASSE_EVENTO_CS[k])}</strong><span class="cs-valor">${xs.length} evento(s) · ${r$(res.totaisPorClasse[k])}</span></summary>
<div class="tabela-rolagem"><table class="tabela"><thead><tr><th>Colaborador</th><th>Rubrica</th><th>Valor recalculado</th><th>Valor original</th>${k === "CONFERIVEL" ? "" : "<th>Motivos</th>"}</tr></thead><tbody>${xs.map((x) => `<tr><td>${esc(x.nome)}</td><td>${esc(ROTULO_RUBRICA_CS[x.rubrica] ?? x.rubrica)}</td><td class="num">${r$(x.valorCentavos)}</td><td class="num">${r$(x.originalCentavos)}</td>${k === "CONFERIVEL" ? "" : `<td><small>${esc((x.motivos ?? []).join(", "))}</small></td>`}</tr>`).join("")}</tbody></table></div></details>`; }).join("");
  const semDados = (res.eventos.SEM_DADOS ?? []).length ? `<p class="nota">${res.eventos.SEM_DADOS.length} evento(s) sem dados suficientes (sem valor): ${[...new Set(res.eventos.SEM_DADOS.map((x) => x.nome))].map(esc).join(", ")}.</p>` : "";
  return `<section class="cs-central" aria-labelledby="cs-ev-t"><h3 id="cs-ev-t">Eventos para a contabilidade</h3>${eventos}${semDados}</section>
<section class="cs-central" aria-labelledby="cs-crit-t"><h3 id="cs-crit-t">Perguntas à contabilidade</h3>${crit || '<p class="nota">Nenhum critério pendente.</p>'}</section>
<section class="cs-central" aria-labelledby="cs-sem-t"><h3 id="cs-sem-t">Colaboradores sem apuração</h3>${sem || '<p class="nota">Todos os colaboradores têm valor calculado.</p>'}</section>`;
}

function centralDeResolucao(r, ctx, restrito) {
  const linhas = r.linhas ?? [];
  const itens = linhas.flatMap((l) => (l.resolucao?.questoes ?? []).map((q) => ({ ...q, colaboradorId: l.colaboradorId })));
  const auto = linhas.flatMap((l) => (l.resolucao?.inferidasPorHabitualidade ?? []).map((x) => ({ nome: l.nome, colaboradorId: l.colaboradorId, ...x })));
  const hist = linhas.flatMap((l) => (l.resolucao?.historico ?? []).map((x) => ({ nome: l.nome, ...x })));
  const podeResolver = pode(ctx, "colaboradores_gerir");
  const r$ = (v) => dinheiro(restrito ? null : (v ?? null), restrito);
  const rubricas = (xs) => (xs ?? []).map((x) => `${esc(ROTULO_RUBRICA_CS[x.rubrica] ?? x.rubrica)} ${r$(x.valorCentavos)}`).join(" · ") || "—";
  const cartoes = itens.map((q) => `<details class="cs-questao"><summary><strong>${esc(q.nome)}</strong> · ${esc(dataCurta(q.dia))} · ${esc(TIPO_QUESTAO_CS[q.tipo] ?? q.tipo)}<span class="cs-valor">Valor do dia ${r$(q.valorDoDiaCentavos)}</span></summary>
<dl class="cs-detalhe-lista"><dt>Colaborador</dt><dd>${esc(q.nome)}</dd><dt>Unidade</dt><dd>${esc(q.unidade ?? "—")}</dd><dt>Data</dt><dd>${esc(dataCurta(q.dia))}</dd>
<dt>Jornada</dt><dd>${q.marcacoes.map((m) => `<span class="cs-marca">${esc(m.hora)}${m.mais1 ? " (+1 dia)" : ""}</span>`).join(" ")}</dd>
<dt>Valor do dia</dt><dd>${rubricas(q.rubricasDoDia)}</dd>
<dt>Rubricas que ficam em estimativa por esta pendência</dt><dd>${rubricas(q.valorBloqueadoPorEsta)}</dd>
<dt>Motivo</dt><dd>${esc(TIPO_QUESTAO_CS[q.tipo] ?? q.tipo)} <small>(${esc((q.motivos ?? []).join(", "))})</small></dd>
<dt>Evidências</dt><dd><ul>${q.evidencias.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></dd>
<dt>Informação necessária</dt><dd>${esc(q.informacaoNecessaria)}</dd></dl>
<p class="cs-pergunta">${esc(q.pergunta)}</p>
${podeResolver ? q.acoes.map((a) => formResolucao(q, a, q.colaboradorId)).join("") : '<p class="nota">Registrar a resolução exige a permissão de gerir colaboradores.</p>'}</details>`).join("");
  const autoHtml = auto.length ? `<details class="cs-auto" open><summary><strong>${auto.length} jornada(s) inferida(s) pelo padrão da pessoa — NÃO são marcações comprovadas</strong></summary>
<p class="nota">O sistema aceitou estas jornadas só porque início, fim e duração seguem o padrão habitual da própria pessoa. É uma evidência auxiliar: o valor que depende delas fica em <strong>estimativa</strong> até a gestão confirmar.</p>
<ul>${auto.map((x) => `<li><strong>${esc(x.nome)}</strong> · ${esc(dataCurta(x.dia))} · ${x.marcacoes.map((m) => `<span class="cs-marca">${esc(m.hora)}${m.mais1 ? " (+1 dia)" : ""}</span>`).join(" ")} · ${esc(x.duracao)} trabalhadas (padrão dela: ${esc(x.entrada)}–${esc(x.saida)}, ${esc(x.duracaoPadrao ?? "—")}, em ${esc(String(x.referencias))} outras jornadas)
${podeResolver ? formResolucao({ marcacoes: x.marcacoes, dia: x.dia }, { acao: "CONFIRMAR", rotulo: "Confirmar esta jornada (deixa de ser inferência)", marcacaoId: x.marcacoes[0].id, momento: x.marcacoes[0].momento }, x.colaboradorId) : ""}</li>`).join("")}</ul></details>` : "";
  const histHtml = hist.length ? `<details class="cs-hist"><summary>Histórico de resoluções (${hist.length})</summary><ul>${hist.map((x) => `<li><strong>${esc(x.nome)}</strong> · ${esc(x.tipo)} · ${esc(x.justificativa)}${x.momento ? ` · ${esc(x.momento)}` : ""}</li>`).join("")}</ul></details>` : "";
  return `<section class="cs-central" aria-labelledby="cs-central-t"><h3 id="cs-central-t">Central de resolução</h3>
<p class="nota">${itens.length ? `${itens.length} pendência(s) de jornada aguardam a gestão. Cada resposta vira um ajuste de ponto com justificativa (a marcação original nunca é alterada) e os valores são recalculados na hora.` : "Nenhuma pendência de jornada aguardando a gestão nesta competência."}</p>
${cartoes}${autoHtml}${histHtml}</section>`;
}

function conferenciaSalarial(r, ctx) {
  const restrito = r.valoresVisiveis === false;
  const t = r.totais ?? {};
  const linhas = (r.linhas ?? []).map((l) => {
    const q = (k) => l.calculo.rubricas.find((x) => x.rubrica === k);
    const cel = (k, rot) => { const x = q(k); return td(rot, `${horasPendCs(x?.quantidadeSeg)}<small class="cx-sub-num">${dinheiro(x?.valorCentavos ?? null, restrito)}</small>`, "num"); };
    return `<tr>
<td class="ce-pessoa" data-rotulo="Colaborador"><strong>${esc(l.nome)}</strong><small class="cx-sub-num">${esc(l.lotacao?.unidadeLotacaoNome ?? "")}${l.situacaoColaborador === "DESLIGADO" ? " · desligado" : ""}${l.empregador?.nome ? ` · ${esc(l.empregador.nome)}` : ""}</small></td>
${td("Situação", selo(SITUACAO_CS[l.situacao] ?? [l.situacao, "neutro"]))}
${cel("HORA_EXTRA_50", "HE 50%")}${cel("HORA_EXTRA_100", "HE 100%")}${cel("ADICIONAL_NOTURNO", "Adic. noturno (reduzido)")}${td("DSR", dinheiro(q("DSR")?.valorCentavos ?? null, restrito), "num")}
${td("Original (adicionais)", dinheiro(l.comparacao.totalOriginalCentavos, restrito), "num")}${td("Recalculado", dinheiro(l.calculo.totalAdicionaisCentavos, restrito), "num ca-destaque")}${td("Diferença", dinheiro(l.comparacao.diferencaTotalCentavos, restrito), "num")}
${td("Exportar", `<button type="button" class="btn btn--sec" data-exportar-conferencia="XLSX" data-escopo="COLABORADOR" data-colaborador-id="${esc(l.colaboradorId)}">Excel</button> <button type="button" class="btn btn--sec" data-exportar-conferencia="PDF" data-escopo="COLABORADOR" data-colaborador-id="${esc(l.colaboradorId)}">PDF</button>`)}
</tr><tr class="cs-detalhe"><td colspan="10"><details><summary>Memória de cálculo de ${esc(l.nome)}</summary>${memoriaDaConferencia(l, restrito)}</details></td></tr>`;
  }).join("");
  const sit = Object.entries(t.porSituacao ?? {}).map(([k, n]) => `${selo(SITUACAO_CS[k] ?? [k, "neutro"])} ${esc(String(n))}`).join(" · ");
  const cards = restrito ? "" : `<div class="cx-cartoes"><div class="cx-cartao"><span>Folha original (adicionais)</span><strong>${valor(t.originalCentavos ?? null)}</strong></div><div class="cx-cartao"><span>Recalculado pelo sistema</span><strong>${valor(t.recalculadoCentavos ?? null)}</strong></div><div class="cx-cartao"><span>Diferença</span><strong>${valor(t.diferencaCentavos ?? null)}</strong></div>
<div class="cx-cartao"><span>Conferível · Estimativa · Bloqueado</span><strong>${valor(t.porClasse?.CONFERIVEL ?? null)} · ${valor(t.porClasse?.ESTIMATIVA ?? null)} · ${valor(t.porClasse?.BLOQUEADO ?? null)}</strong></div><div class="cx-cartao"><span>Sem valor calculável (pendente, não é zero)</span><strong>${esc(String(t.semValor ?? 0))}</strong></div></div>`;
  const exportar = `<div class="cx-acoes">${["XLSX", "PDF", "PDF_ANALITICO", "CSV"].map((f) => `<button type="button" class="btn" data-exportar-conferencia="${f}" data-escopo="UNIDADE">Exportar ${f === "XLSX" ? "Excel" : f === "PDF" ? "PDF resumo" : f === "PDF_ANALITICO" ? "PDF analítico" : f} (contabilidade)</button>`).join(" ")}<span class="nota" data-exportar-saida role="status"></span></div>`;
  const corpo = `<div class="cx-estado cx-estado--aviso"><ul>${(r.avisos ?? []).map((a) => `<li>${esc(a)}</li>`).join("")}</ul>${r.folhaOriginal ? `<p class="nota">Folha original: versão ${esc(String(r.folhaOriginal.versao))} (${esc(r.folhaOriginal.estado)}) — permanece intacta.</p>` : (t.comValor && (t.originalCentavos ?? 0) > 0 ? '<p class="nota">A folha original desta unidade não está importada; os valores originais vêm da folha da empresa empregadora, lida na unidade de origem de cada pessoa.</p>' : '<p class="nota">Sem folha original importada nesta competência: não há valor original para comparar.</p>')}${r.semAcessoOutrasEmpresas ? `<p class="nota">${esc(String(r.semAcessoOutrasEmpresas))} empresa(s) do grupo sem acesso para você: não aparecem aqui.</p>` : ""}</div>
${restrito ? '<p class="nota">Valores em reais exigem a permissão de dados sensíveis; as horas e as situações aparecem normalmente.</p>' : ""}
${centralDeResolucao(r, ctx, restrito)}${paineisDaResolucao(r, restrito)}${cards}<p class="nota">${esc(String(t.colaboradores ?? (r.linhas ?? []).length))} colaborador(es) pela lotação na competência (inclui desligados no mês) · ${sit}</p>${exportar}
${tabela(`Conferência salarial — ${nomeCompetencia(r.competencia)}`, ["Colaborador", "Situação", "HE 50%", "HE 100%", "Adic. noturno (reduzido)", "DSR", "Original (adicionais)", "Recalculado", "Diferença", "Exportar"], linhas, "Nenhum colaborador lotado nesta unidade na competência.", "tabela--cs")}`;
  return { corpo };
}

const NOME_VERBA = { HORA_EXTRA_50: "Horas extras 50%", HORA_EXTRA_100: "Horas extras 100%", ADICIONAL_NOTURNO: "Adicional noturno", DSR: "DSR (estimado)", ATRASOS: "Atrasos (desconto)", INTERVALO_SUPRIMIDO: "Intervalo suprimido" };
const ABAS_PERFIL = [["resumo", "Resumo"], ["contrato", "Contrato"], ["salarial", "Acompanhamento salarial"], ["ponto", "Ponto e escala"], ["beneficios", "Benefícios"], ["folhas", "Folhas e pagamentos"], ["adicionais", "Adicionais do mês"], ["ausencias", "Férias e afastamentos"], ["justificativas", "Justificativas e documentos"], ["historico", "Histórico"]];
const tabela = (cap, cab, linhas, vazio, classe = "") => `<div class="tabela-rolagem"><table class="tabela${classe ? ` ${classe}` : ""}"><caption>${esc(cap)}</caption><thead><tr>${cab.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${linhas || `<tr><td colspan="${cab.length}" class="cx-vazio">${esc(vazio)}</td></tr>`}</tbody></table></div>`;

/** Composição do salário como EQUAÇÃO: base + extras + noturno + DSR + gratificações + demais − descontos. Termo sem valor = pendente. */
function equacaoDoSalario(componentes, restrito) {
  const soma = (f) => { const xs = componentes.filter(f); if (!xs.length) return { n: 0, v: 0 }; return xs.some((c) => c.valorCentavos == null) ? { n: xs.length, v: null, st: xs } : { n: xs.length, v: xs.reduce((s, c) => s + Number(c.valorCentavos), 0), st: xs }; };
  const prov = (c) => c.natureza === "PROVENTO";
  const termos = [
    ["Salário-base", soma((c) => c.codigo === "SALARIO")], ["Horas extras", soma((c) => prov(c) && /^HORA_EXTRA|HORAS_VARIAVEIS/.test(c.codigo))],
    ["Adicional noturno", soma((c) => prov(c) && c.codigo === "ADICIONAL_NOTURNO")], ["DSR", soma((c) => prov(c) && /^DSR/.test(c.codigo))],
    ["Gratificações", soma((c) => prov(c) && /GRATIFICACAO|BONIFICACAO|QUEBRA/.test(c.codigo))],
    ["Demais proventos", soma((c) => prov(c) && !/^SALARIO$|^HORA_EXTRA|HORAS_VARIAVEIS|^ADICIONAL_NOTURNO$|^DSR|GRATIFICACAO|BONIFICACAO|QUEBRA/.test(c.codigo))],
    ["Descontos", soma((c) => c.natureza === "DESCONTO")],
  ];
  const fmt = (t) => (restrito ? "•••" : t.v == null ? '<span class="cx-pend">pendente</span>' : esc(moeda(t.v)));
  const st = (t) => (t.st ?? []).some((c) => c.status === "DESCONHECIDO") ? "pendente" : (t.st ?? []).some((c) => c.status === "ESTIMADO") ? "estimado" : t.n ? "confirmado" : "";
  return `<ol class="eq">${termos.map(([rot, t], k) => `<li class="eq-termo${t.n ? "" : " eq-termo--vazio"}${k === termos.length - 1 ? " eq-termo--menos" : ""}"><span class="eq-op" aria-hidden="true">${k === 0 ? "" : k === termos.length - 1 ? "−" : "+"}</span><span class="eq-rot">${esc(rot)}</span><span class="eq-val">${t.n ? fmt(t) : '<span class="cx-zero">—</span>'}</span>${st(t) ? `<span class="eq-st eq-st--${st(t)}">${esc(st(t))}</span>` : ""}</li>`).join("")}</ol>`;
}

/** Tudo que é "do período" respeita a competência escolhida; contratos, vínculos e lotações (histórico contratual) nunca são filtrados. */
export function perfilDaCompetencia(r, cp) {
  if (!cp) return r;
  const noMes = (e) => e.competencia === cp || (e.inicio && e.inicio.slice(0, 7) <= cp && (e.fim ?? e.inicio).slice(0, 7) >= cp);
  return { ...r,
    beneficios: (r.beneficios ?? []).filter((b2) => b2.competencia === cp), folhas: (r.folhas ?? []).filter((f) => f.competencia === cp), pagamentos: (r.pagamentos ?? []).filter((g) => g.competencia === cp),
    eventos: (r.eventos ?? []).filter(noMes), divergencias: (r.divergencias ?? []).filter((d) => d.competencia === cp), documentos: (r.documentos ?? []).filter((d) => d.competencia === cp),
    obrigacoes: (r.obrigacoes ?? []).filter((o) => o.competencia === cp), historicoMensal: (r.historicoMensal ?? []).filter((h) => h.competencia <= cp), regularizacoes: (r.regularizacoes ?? []).filter((g) => g.competencia === cp) };
}

function perfilPessoa(r0, ctx, x) {
  const r = perfilDaCompetencia(r0, ctx.competencia);
  if (!r.cadastro) return { corpo: escolherPessoa(r, "perfil", "Escolha um colaborador para abrir o perfil.") };
  const restrito = r.sensivelDisponivel === false;
  const p = r.provisao ?? {};
  const cad = r.cadastro;
  const hoje = ctx.hoje ?? null;
  const vig = (xs) => (xs ?? []).filter((k) => !hoje || (k.vigenciaInicio <= hoje && (!k.vigenciaFim || k.vigenciaFim >= hoje))).at(-1) ?? (xs ?? []).at(-1) ?? null;
  const contrato = vig(r.contratos); const lot = vig((r.lotacoes ?? []).filter((l) => l.principal !== false)); const jor = vig(r.jornadas);
  const regime = jor ? `${jor.escala ?? "jornada"}${contrato?.cargaMensalHoras ? ` · ${contrato.cargaMensalHoras} h/mês` : ""}` : contrato?.cargaMensalHoras ? `${contrato.cargaMensalHoras} h/mês` : null;
  const comps = p.componentes ?? [];
  const seletorCompetencia = `<div class="pf-comp" role="group" aria-label="Competência do perfil"><button type="button" class="cx-ir" data-mes="-1" aria-label="Competência anterior">‹</button><strong>${esc(nomeCompetencia(ctx.competencia))}</strong><button type="button" class="cx-ir" data-mes="1" aria-label="Próxima competência">›</button><small>Todas as abas respeitam esta competência; o histórico contratual não é filtrado.</small></div>`;
  const cab = `<header class="pf-cab">${trocarPessoa(ctx, cad.id ?? ctx.colaboradorId, "perfil")}${seletorCompetencia}
<div class="pf-id">${avatar(cad.nome, cad.situacao === "DESLIGADO" ? "neutro" : "")}<div><h3>${esc(cad.nome)}</h3><p>${esc(contrato?.cargo ?? "Função não cadastrada")} ${seloPessoa(cad.situacao)}</p></div></div>
<dl class="pf-ficha"><div><dt>Empresa empregadora</dt><dd>${empresaCurta(r.empresa)}</dd></div><div><dt>Unidade</dt><dd>${lot ? esc(lot.unidadeLotacaoNome ?? lot.unidadeLotacaoId) : '<span class="selo selo--alerta">Sem lotação</span>'}</dd></div>
<div><dt>Regime</dt><dd>${regime ? esc(regime) : '<span class="cx-nd">pendente</span>'}</dd></div><div><dt>Admissão</dt><dd>${cad.admissao ? esc(dataBR(cad.admissao)) : '<span class="cx-nd">não informada</span>'}${cad.desligamento ? `<small>desligamento ${esc(dataBR(cad.desligamento))}</small>` : ""}</dd></div></dl></header>`;
  const status = (rot, v, tom, nota) => `<article class="pf-valor pf-valor--${tom}"><p class="pf-valor-rot">${esc(rot)}</p><p class="pf-valor-num">${v}</p><p class="pf-valor-nota">${nota}</p></article>`;
  const ultimaFolha = (r.folhas ?? []).filter((f) => f.competencia === ctx.competencia && f.origem === "FOLHA_OFICIAL").sort((a, b2) => b2.versaoFolha - a.versaoFolha)[0] ?? null;
  const pagoMes = (r.pagamentos ?? []).filter((g) => g.competencia === ctx.competencia);
  const pago = pagoMes.length ? (pagoMes.some((g) => g.valorCentavos == null) ? null : pagoMes.reduce((s, g) => s + Number(g.valorCentavos), 0)) : undefined;
  const valores = `<div class="pf-valores">
${status("Previsto", dinheiro(p.brutoPrevistoCentavos, restrito), "previsto", `bruto · ${esc((SITUACAO_PROV[p.situacao] ?? [p.situacao ?? "sem previsão"])[0])}`)}
${status("Acumulado até hoje", dinheiro(p.acumuladoAteHojeCentavos, restrito), "previsto", "pela proporção dos dias")}
${status("Oficial", p.oficial ? valor(p.oficial.liquidoCentavos) : '<span class="cx-nd">não importada</span>', "oficial", ultimaFolha ? `líquido · ${esc((ESTADO_FOLHA[ultimaFolha.estado] ?? [ultimaFolha.estado])[0])}` : "folha do DP")}
${status("Aprovado", ultimaFolha && ["APROVADA", "CONTABILIZADA"].includes(ultimaFolha.estado) ? dinheiro(ultimaFolha.liquidoCentavos, restrito) : '<span class="cx-nd">—</span>', "aprovado", ultimaFolha && ["APROVADA", "CONTABILIZADA"].includes(ultimaFolha.estado) ? "folha aprovada" : "folha ainda não aprovada")}
${status("Pago", pago === undefined ? '<span class="cx-nd">—</span>' : dinheiro(pago, restrito), "pago", pago === undefined ? "nenhum pagamento identificado" : "pagamentos identificados")}
${status("Pendente", p.vencimento?.vencimentoLegal ? esc(dataBR(p.vencimento.vencimentoLegal)) : "—", "pendente", "vencimento do salário")}</div>`;
  const hist = r.historicoMensal ?? [];
  const resumo = `${valores}
<div class="cx-grade cx-grade--2-1">${bloco("Composição do salário", equacaoDoSalario(comps, restrito), { sub: `Competência de ${esc(nomeCompetencia(ctx.competencia))}. Confirmado, estimado ou pendente, termo a termo.` })}
${bloco("Evolução no mês", linhaAcumulada((r.evolucao ?? []).map((e) => ({ dia: e.dia, valor: e.acumuladoCentavos })), { restrito }), { sub: "Remuneração acumulada dia a dia" })}</div>
${bloco("Evolução mensal", colunasMensais(hist.map((h) => ({ rotulo: nomeCompetencia(h.competencia).slice(0, 3), valores: [h.liquidoPrevistoCentavos ?? null, h.oficialLiquidoCentavos ?? null] })), { series: ["Previsto (líquido)", "Oficial (líquido)"], titulo: "Evolução mensal da remuneração", restrito }), { sub: "Previsto pelo sistema × folha oficial" })}`;
  const contratoAba = `${tabela("Contratos e histórico salarial", ["Vigência", "Cargo", "Salário", "Carga", "Fonte"], (r.contratos ?? []).map((k) => `<tr>${td("Vigência", `${esc(dataBR(k.vigenciaInicio))}${k.vigenciaFim ? ` a ${esc(dataBR(k.vigenciaFim))}` : " em diante"}`)}${td("Cargo", esc(k.cargo))}${td("Salário", dinheiro(k.salarioBaseCentavos, restrito), "num")}${td("Carga", k.cargaMensalHoras ? `${esc(String(k.cargaMensalHoras))} h` : "—")}${td("Fonte", esc(k.fonte ?? ""), "esquerda")}</tr>`).join(""), "Sem contrato cadastrado.")}
${tabela("Lotação e centro de custo", ["Unidade", "Centro de custo", "Principal", "Vigência"], (r.lotacoes ?? []).map((l) => `<tr>${td("Unidade", esc(l.unidadeLotacaoNome ?? l.unidadeLotacaoId))}${td("Centro de custo", esc(l.centroCusto ?? "—"))}${td("Principal", l.principal ? "Sim" : `Não${l.percentualRateioBp != null ? ` (${pct(l.percentualRateioBp)})` : ""}`)}${td("Vigência", `${esc(dataBR(l.vigenciaInicio))}${l.vigenciaFim ? ` a ${esc(dataBR(l.vigenciaFim))}` : ""}`)}</tr>`).join(""), "Sem lotação.")}
${tabela("Jornada contratada", ["Vigência", "Horas por dia (dom → sáb)", "Escala"], (r.jornadas ?? []).map((j) => `<tr>${td("Vigência", `${esc(dataBR(j.vigenciaInicio))}${j.vigenciaFim ? ` a ${esc(dataBR(j.vigenciaFim))}` : ""}`)}${td("Horas", `<span class="pf-semana">${(j.minutosPorDiaSemana ?? []).map((m, k) => `<span${m ? "" : ' class="pf-folga"'}><small>${SEMANA[k]}</small>${horas(m)}</span>`).join("")}</span>`)}${td("Escala", esc(j.escala ?? "—"))}</tr>`).join(""), "Sem jornada cadastrada.")}
<dl class="pf-ids">${(cad.identificadores ?? []).map((i) => `<div><dt>${esc(ROTULO_ID[i.tipo] ?? i.tipo)}</dt><dd>${esc(i.valor)}</dd></div>`).join("") || '<p class="cx-vazio">Sem identificadores (ponto, DP, PIS, eSocial).</p>'}</dl>
${(r.vinculosInformados ?? []).length ? bloco("Empresa empregadora: o que cada fonte informou", `<ul class="cx-lista">${r.vinculosInformados.map((v2) => `<li><span>${esc(v2.nome)}<small>${cnpjFmt(v2.cnpj)} · ${esc(FONTE_VINC[v2.fonte] ?? v2.fonte)}</small></span>${esc(v2.situacao)}</li>`).join("")}</ul>`) : ""}`;
  const salarial = tabela("Composição da previsão", ["Componente", "Natureza", "Valor", "Situação", "Memória de cálculo"], comps.map((c) => `<tr>${td("Componente", esc(nomeComp(c.codigo)), "esquerda")}${td("Natureza", esc(NATUREZA_ROT[c.natureza] ?? c.natureza))}${td("Valor", dinheiro(c.valorCentavos, restrito && c.status !== "DESCONHECIDO"), "num")}${td("Situação", selo(STATUS_COMP[c.status] ?? [c.status, "neutro"]))}${td("Memória de cálculo", esc(c.memoria ?? c.motivo ?? ""), "esquerda pf-memoria")}</tr>`).join(""), "Sem previsão para a competência.");
  const pontoX = complementar(x, "ponto"); const jornX = complementar(x, "jornada");
  const dias = pontoX ? diasDoCalendario({ comp: ctx.competencia, ponto: pontoX, jornada: jornX, perfil: r, hoje }) : [];
  const escLinha = complementar(x, "escala")?.aprovada?.linhas?.find((l2) => l2.colaboradorId === cad.id) ?? null;
  const escalaDoMes = tabela(`Escala aprovada pela gestão — ${nomeCompetencia(ctx.competencia)}`, ["Dia", "Tipo", "Entrada", "Saída"], Object.entries(escLinha?.dias ?? {}).sort(([a], [z]) => a.localeCompare(z)).map(([dia2, dd]) => `<tr>${td("Dia", esc(dataBR(dia2)))}${td("Tipo", esc({ TRABALHO: "Trabalho", FOLGA: "Folga", FERIAS: "Férias", AFASTAMENTO: "Afastamento" }[dd.tipo] ?? dd.tipo))}${td("Entrada", esc(dd.entrada ?? "—"))}${td("Saída", esc(dd.saida ?? "—"))}</tr>`), "Sem escala aprovada para esta pessoa nesta competência.");
  const pontoAba = pontoX ? `${escalaDoMes}${totaisDoMes(dias)}<div class="cc-cal">${legendaDosDias(dias)}${calendarioMensal(dias, { prefixo: "pdia" })}</div>${dias.map((d) => painelDoDia(d, { ctx, colaboradorId: cad.id, fonteMarcacoes: (pontoX.marcacoesBrutas ?? [])[0]?.fonte }).replace(`id="cg-dia-${d.dia}"`, `id="cg-pdia-${d.dia}"`).replace(`id="cg-dia-${d.dia}-t"`, `id="cg-pdia-${d.dia}-t"`).replace(`aria-labelledby="cg-dia-${d.dia}-t"`, `aria-labelledby="cg-pdia-${d.dia}-t"`)).join("")}`
    : `${escalaDoMes}${erroComplementar(x, "ponto", "Marcações indisponíveis") || '<p class="cx-vazio">Sem marcações para a competência.</p>'}`;
  const beneficiosAba = tabela("Benefícios e adiantamentos", ["Competência", "Tipo", "Valor", "Conta a pagar"], (r.beneficios ?? []).map((b2) => `<tr>${td("Competência", esc(nomeCompetencia(b2.competencia)))}${td("Tipo", esc(ROTULO_BENEFICIO[b2.tipo] ?? b2.tipo))}${td("Valor", dinheiro(b2.valorCentavos, restrito), "num")}${td("Conta", b2.obrigacaoId ? selo(["Vinculado", "ok"]) : '<span class="cx-nd">sem conta</span>')}</tr>`).join(""), "Nada registrado.");
  const folhasAba = `${tabela("Folhas originais e retificadas", ["Competência", "Origem", "Versão", "Estado", "Líquido"], (r.folhas ?? []).map((f) => `<tr>${td("Competência", esc(nomeCompetencia(f.competencia)))}${td("Origem", esc(ORIGEM[f.origem] ?? f.origem))}${td("Versão", `${esc(String(f.versaoFolha))}${f.retificada ? " (retificada)" : ""}`)}${td("Estado", selo(ESTADO_FOLHA[f.estado] ?? [f.estado, "neutro"]))}${td("Líquido", dinheiro(f.liquidoCentavos, restrito), "num")}</tr>`).join(""), "Nenhuma folha com este colaborador.")}
${tabela("Pagamentos identificados", ["Data", "Competência", "Valor"], (r.pagamentos ?? []).map((g) => `<tr>${td("Data", esc(dataBR(g.data)))}${td("Competência", esc(g.competencia ? nomeCompetencia(g.competencia) : "—"))}${td("Valor", dinheiro(g.valorCentavos, restrito), "num")}</tr>`).join(""), "Nenhum pagamento identificado pela folha.")}`;
  const historicoAba = `${tabela("Histórico mensal de remuneração", ["Competência", "Previsto (bruto)", "Previsto (líquido)", "Oficial (líquido)", "Estado"], hist.map((h) => `<tr>${td("Competência", esc(nomeCompetencia(h.competencia)))}${td("Bruto", dinheiro(h.brutoPrevistoCentavos, restrito), "num")}${td("Líquido", dinheiro(h.liquidoPrevistoCentavos, restrito), "num")}${td("Oficial", h.oficialLiquidoCentavos != null ? valor(h.oficialLiquidoCentavos) : '<span class="cx-nd">—</span>', "num")}${td("Estado", esc(h.estado === "CONVERTIDA" ? "Virou conta a pagar" : h.estado === "PREVISTA" ? "Previsão" : h.estado ?? "—"))}</tr>`).join(""), "Nenhuma provisão gravada.")}
${tabela("Eventos", ["Evento", "Período", "Valor ou horas", "Descrição", "Situação"], (r.eventos ?? []).map((e) => `<tr>${td("Evento", esc(TIPO_EVENTO[e.tipo] ?? e.tipo))}${td("Período", e.inicio ? `${esc(dataBR(e.inicio))}${e.fim ? ` a ${esc(dataBR(e.fim))}` : ""}` : esc(nomeCompetencia(e.competencia)))}${td("Valor ou horas", e.segundos ? esc(hseg(e.segundos)) : e.valorCentavos !== undefined && (e.valorCentavos !== null || restrito) ? dinheiro(e.valorCentavos, restrito) : "—")}${td("Descrição", esc(e.descricao ?? ""), "esquerda")}${td("Situação", esc(e.situacao === "ATIVO" ? "Válido" : e.situacao ?? "—"))}</tr>`).join(""), "Nenhum evento registrado.")}
${tabela("Divergências e regularizações", ["Competência", "Rubrica", "Origem", "Diferença", "Situação"], (r.divergencias ?? []).map((d) => `<tr>${td("Competência", esc(nomeCompetencia(d.competencia)))}${td("Rubrica", esc(d.rubrica))}${td("Origem", esc(d.origem === "AUDITORIA_DO_DOCUMENTO" ? "Auditoria do documento" : ORIGEM[d.origem] ?? d.origem))}${td("Diferença", d.diferencaMinutos != null ? `${esc(String(d.diferencaMinutos))} min` : dinheiro(d.diferencaCentavos, restrito))}${td("Situação", d.emRevisao ? selo(["Em revisão (sem correção automática)", "alerta"]) : d.justificativa ? `Justificada: ${esc(d.justificativa)}` : selo(["Sem justificativa", "alerta"]))}</tr>`).join(""), "Nada pendente.")}`;
  const fin = complementar(x, "financeiro")?.linhas?.find((l2) => l2.colaboradorId === cad.id);
  const adicionaisAba = fin ? `<p class="ho-aviso">Competência ${esc(nomeCompetencia(ctx.competencia))} — estimativa do motor trabalhista único (não depende da folha oficial). Memória de cálculo por verba na Visão geral.</p>${tabela("Adicionais acumulados", ["Verba", "Horas", "Valor", "Situação"], (fin.rubricas ?? []).map((q) => `<tr>${td("Verba", esc(NOME_VERBA[q.rubrica] ?? q.rubrica))}${td("Horas", esc(hseg(q.quantidadeSeg)))}${td("Valor", dinheiro(q.valorCentavos, restrito))}${td("Situação", esc(q.situacao ?? "—"))}</tr>`))}${tabela("Resumo", ["Item", "Valor"], [["Salário-base", fin.salarioBaseCentavos], ["VR acumulado", fin.beneficios?.vrAcumuladoCentavos], ["VT acumulado", fin.beneficios?.vtAcumuladoCentavos], ["Remuneração bruta estimada", fin.remuneracaoBrutaEstimadaCentavos], ["Custo acumulado", fin.custoAcumuladoCentavos], ["Projeção do mês", fin.projecaoMensalCentavos]].map(([n2, v2]) => `<tr>${td("Item", esc(n2))}${td("Valor", dinheiro(v2, restrito))}</tr>`))}` : '<p class="cx-vazio">Adicionais indisponíveis para esta pessoa agora (sem permissão a valores sensíveis ou sem dados na competência).</p>';
  const ausencias = (r.eventos ?? []).filter((e) => ["FERIAS", "AFASTAMENTO", "ATESTADO", "FALTA"].includes(e.tipo));
  const ausenciasAba = tabela("Férias, afastamentos, atestados e faltas", ["Tipo", "Período", "Descrição", "Situação"], ausencias.map((e) => `<tr>${td("Tipo", esc(TIPO_EVENTO[e.tipo] ?? e.tipo))}${td("Período", e.inicio ? `${esc(dataBR(e.inicio))}${e.fim ? ` a ${esc(dataBR(e.fim))}` : ""}` : "—")}${td("Descrição", esc(e.descricao ?? "—"))}${td("Situação", esc(e.situacao ?? "—"))}</tr>`));
  const justificativasAba = `${tabela("Justificativas registradas", ["Evento", "Justificativa"], (r.eventos ?? []).filter((e) => e.justificativa).map((e) => `<tr>${td("Evento", esc(TIPO_EVENTO[e.tipo] ?? e.tipo))}${td("Justificativa", esc(e.justificativa))}</tr>`))}${tabela("Documentos do período (folha oficial e comprovantes das contas desta pessoa)", ["Documento", "Origem", "Competência", "Recebido em", "Versão", "Impressão"], (r.documentos ?? []).map((d2) => `<tr>${td("Documento", esc(d2.descricao ?? d2.tipo ?? "Documento"))}${td("Origem", esc(d2.origem === "FOLHA_OFICIAL" ? "Folha oficial" : "Comprovante de conta"))}${td("Competência", esc(d2.competencia ? nomeCompetencia(d2.competencia) : "—"))}${td("Recebido em", esc(d2.recebidoEm ? dataBR(d2.recebidoEm) : "—"))}${td("Versão", esc(String(d2.versao ?? 1)))}${td("Impressão", esc(d2.hashCurto ?? "—"))}</tr>`), "Nenhum documento vinculado a esta pessoa na competência. Os arquivos ficam no cofre; aqui aparecem só os vinculados.")}`;
  const paineis = { adicionais: adicionaisAba, ausencias: ausenciasAba, justificativas: justificativasAba, resumo, contrato: contratoAba, salarial, ponto: pontoAba, beneficios: beneficiosAba, folhas: folhasAba, historico: historicoAba };
  return {
    corpo: `${cab}<nav class="pf-abas" role="tablist" aria-label="Seções do perfil">${ABAS_PERFIL.map(([k, t], i) => `<button type="button" role="tab" id="pf-aba-${k}" aria-controls="pf-${k}" aria-selected="${i === 0}" data-colab-aba="${k}"${i ? ' tabindex="-1"' : ""}>${esc(t)}</button>`).join("")}</nav>
${ABAS_PERFIL.map(([k], i) => `<section class="pf-painel" role="tabpanel" id="pf-${k}" aria-labelledby="pf-aba-${k}"${i ? " hidden" : ""}>${paineis[k]}</section>`).join("")}`,
  };
}
const ROTULO_ID = { PONTO_EXTERNO: "Id no ponto", MATRICULA_DP: "Matrícula no DP", PIS: "PIS", ESOCIAL: "eSocial" };
const ROTULO_BENEFICIO = { VR: "Vale-refeição", VA: "Vale-alimentação", VT: "Vale-transporte", ADIANTAMENTO: "Adiantamento", PLANO_SAUDE: "Plano de saúde", OUTRO: "Outro" };
const NATUREZA_ROT = { PROVENTO: "Provento", DESCONTO: "Desconto", BENEFICIO: "Benefício", ENCARGO_PATRONAL: "Encargo patronal" };
const empresaCurta = (e) => (!e || e.situacao === "NAO_INFORMADO" ? '<span class="selo selo--alerta">Não informada</span>' : e.situacao === "CONFIRMADO" ? `${esc(e.nome ?? "")}${e.divergente ? ` ${selo(["Outra fonte diverge", "alerta"])}` : ""}` : selo([e.divergente ? "Divergente — confirmar" : "A confirmar", e.divergente ? "erro" : "alerta"]));

// ── Despacho ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Tela #/colaboradores. `dados` = consulta principal; `ctx.extras` = { nome: { dados } | { erro } } das complementares. */
export function colaboradores(dados, f = {}, ctx = {}) {
  const secao = normalizarSecao(f.secao);
  const sensivel = (ctx.permissoes ?? []).includes("financeiro_v2.colaboradores_sensivel");
  const c = { ...ctx, sensivelDisponivel: sensivel, colaboradorId: f.colaborador ?? null };
  if (dados?.desligado) return `<div class="cx">${cabecalho(secao, c)}<div class="cx-estado"><p>${esc(dados.motivo)}</p>${secao !== "equipe" ? irPara("equipe", "Abrir a equipe") : ""}</div></div>`;
  if (!(ctx.permissoes ?? []).includes("financeiro_v2.colaboradores_ver")) return `<div class="cx">${cabecalho(secao, c)}<div class="cx-estado cx-estado--alerta"><p>Seu perfil não tem acesso a Colaboradores nesta unidade. O acesso vem junto com o acesso ao Financeiro da unidade.</p></div></div>`;
  const x = ctx.extras ?? {};
  const r = dados ?? {};
  const semPessoa = (secao === "perfil" || secao === "calendario") && !f.colaborador;
  const mapa = {
    visao: () => ({ corpo: visao(r, c, x) }), equipe: () => equipe(r, c, x), perfil: () => perfilPessoa(semPessoa ? {} : r, c, x),
    calendario: () => (semPessoa ? { corpo: escolherPessoa(r, "calendario", "Escolha um colaborador para ver o calendário de ponto do mês.") } : calendario(r, c, x)),
    escalas: () => escalasDaGestao(r, f, c), vrvt: () => ({ corpo: beneficiosDiarios(r, f, { permissoes: ctx.permissoes ?? [], config: complementar(x, "config"), obrigacoes: complementar(x, "obrigacoes"), manuais: complementar(x, "manuais"), erroObrigacoes: x?.obrigacoes?.erro ?? null }) }), fluxo: () => ({ corpo: fluxoDoFechamento(r) }), horas: () => horasDaEquipe(r, c, x), comparativo: () => comparativo(r, c, x), acompanhamento: () => acompanhamento(r, c, x), conferencia: () => conferenciaSalarial(r, c), fechamento: () => fechamentoGuiado(r, c, x),
    folha: () => folhaOficial(r, c), beneficios: () => beneficiosArea(r, c), integracoes: () => integracoesArea(r, c),
  };
  const v = (semPessoa && secao === "perfil") ? { corpo: escolherPessoa(r, "perfil", "Escolha um colaborador para abrir o perfil.") } : mapa[secao]();
  return `<div class="cx cx--${secao}">${cabecalho(secao, c, { acoes: v.acoes ?? "" })}<section class="cx-corpo">${v.corpo}</section></div>`;
}

/** Falha da consulta principal: a casca (título, áreas e visões) fica de pé; só o corpo explica. */
export function colaboradoresComErro(f = {}, ctx = {}, mensagemHtml = "") {
  const secao = normalizarSecao(f.secao);
  return `<div class="cx cx--${secao}">${cabecalho(secao, ctx)}<section class="cx-corpo"><div class="cx-estado cx-estado--erro">${mensagemHtml}</div></section></div>`;
}

/** Interações locais (sem nova consulta): gavetas, abas do perfil, filtros e vista da equipe. Chamado após cada desenho. */
export function ligarColaboradores(raiz) {
  if (!raiz || raiz.dataset.colabLigado === "1") return;
  raiz.dataset.colabLigado = "1";
  let ultimoGatilho = null;
  const fecharTudo = () => { raiz.querySelectorAll("[data-colab-gaveta-painel]:not([hidden])").forEach((g) => { g.hidden = true; }); document.body.classList.remove("cg-aberta"); ultimoGatilho?.focus?.(); };
  raiz.addEventListener("click", (e) => {
    const abrir = e.target.closest("[data-colab-gaveta]");
    if (abrir) {
      const g = raiz.querySelector(`#cg-${CSS.escape(abrir.dataset.colabGaveta)}`);
      if (g) { fecharTudo(); ultimoGatilho = abrir; g.hidden = false; document.body.classList.add("cg-aberta"); g.querySelector(".cg-painel")?.focus(); }
      return;
    }
    if (e.target.closest("[data-colab-fechar]")) { fecharTudo(); return; }
    const aba = e.target.closest("[data-colab-aba]");
    if (aba) {
      raiz.querySelectorAll("[data-colab-aba]").forEach((b) => { const sel = b === aba; b.setAttribute("aria-selected", String(sel)); b.tabIndex = sel ? 0 : -1; });
      raiz.querySelectorAll(".pf-painel").forEach((p) => { p.hidden = p.id !== `pf-${aba.dataset.colabAba}`; });
      return;
    }
    const vista = e.target.closest("[data-colab-vista]");
    if (vista) {
      raiz.querySelectorAll("[data-colab-vista]").forEach((b) => b.setAttribute("aria-pressed", String(b === vista)));
      const lista = raiz.querySelector("[data-colab-lista]"); if (lista) lista.dataset.vista = vista.dataset.colabVista;
    }
  });
  raiz.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && raiz.querySelector("[data-colab-gaveta-painel]:not([hidden])")) { fecharTudo(); return; }
    const aba = e.target.closest?.("[data-colab-aba]");
    if (aba && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
      const todas = [...raiz.querySelectorAll("[data-colab-aba]")];
      const prox = todas[(todas.indexOf(aba) + (e.key === "ArrowRight" ? 1 : todas.length - 1)) % todas.length];
      prox.focus(); prox.click();
    }
  });
  const filtrar = () => {
    const vals = Object.fromEntries([...raiz.querySelectorAll("[data-colab-filtro]")].map((el) => [el.dataset.colabFiltro, el.value.trim().toLowerCase()]));
    let n = 0;
    raiz.querySelectorAll("[data-colab-lista] [data-busca]").forEach((el) => {
      const ok = (!vals.busca || el.dataset.busca.includes(vals.busca)) && ["unidade", "cargo", "situacao", "carga"].every((k) => !vals[k] || (el.dataset[k] ?? "").toLowerCase() === vals[k]);
      el.hidden = !ok; if (ok && el.tagName === "TR") n += 1;
    });
    const nada = raiz.querySelector("[data-colab-nada]"); if (nada) nada.hidden = n > 0;
    const cont = raiz.querySelector("[data-colab-contagem]"); if (cont) cont.innerHTML = `<strong>${n}</strong> ${n === 1 ? "pessoa" : "pessoas"} nos filtros`;
  };
  raiz.addEventListener("input", (e) => { if (e.target.closest("[data-colab-filtro]")) filtrar(); });
  raiz.addEventListener("change", (e) => { if (e.target.closest("[data-colab-filtro]")) filtrar(); });
}

/** Prévia da folha do Fortes + formulário de confirmação (reusa o MESMO arquivo; nada é gravado até confirmar). */
export function previaFortes(d, ctx = {}) {
  const tot = d.totalizadores ?? { checagens: [] };
  const linhasTot = tot.checagens.filter((k) => !/^\d{6} /.test(k.nome)).map((k) => `<tr>${td("Checagem", esc(k.nome), "esquerda")}${td("Das linhas", esc(valorDaChecagem(k.nome, k.obtido)))}${td("Impresso/esperado", esc(valorDaChecagem(k.nome, k.esperado)))}${td("Resultado", k.confere ? selo([k.nota === "ARREDONDAMENTO_DE_IMPRESSAO" ? "Confere (arredondamento de impressão)" : "Confere", "ok"]) : selo(["Não confere", "erro"]))}</tr>`).join("");
  const falhasInd = tot.checagens.filter((k) => /^\d{6} /.test(k.nome) && !k.confere).length;
  const cols = (d.colaboradores ?? []).map((c) => `<tr>${td("Código", esc(c.codigo))}${td("Nome", esc(c.nome), "esquerda")}${td("Cargo", esc(c.cargo ?? "—"))}${td("Admissão", esc(dataBR(c.admissao)))}${td("Ocorrências", (c.ocorrencias ?? []).map((o) => `${esc(o.descricao)} ${esc(dataBR(o.inicio))}–${esc(dataBR(o.fim))}`).join("<br>") || "—")}${td("Cadastro", `${selo(SITUACAO_CORR[c.situacao] ?? [c.situacao, "neutro"])}${c.situacao === "SUGERIDA" ? `<br><label class="caixa-marcar"><input type="checkbox" name="corr|${esc(c.codigo)}" value="${esc(c.colaboradorId)}"> é a mesma pessoa</label>` : ""}`, "esquerda")}</tr>`).join("");
  const semCadastro = (d.colaboradores ?? []).filter((c) => ["SEM_CADASTRO", "AMBIGUA"].includes(c.situacao));
  const aud = d.auditoria ? auditoriaDaFolha({ auditoria: { ...d.auditoria, alertas: d.auditoria.alertas.map((a) => ({ ...a, nomeColaborador: a.nome })) } }) : "";
  return `<article class="card card--sec previa">
<h4>Prévia — ${esc(d.fornecedor)} ${esc(d.versaoSistema ?? "")}</h4>
<dl class="cb-dc"><dt>Empresa</dt><dd>${esc(d.empresa?.nome ?? "—")} · CNPJ ${cnpjFmt(d.empresa?.cnpj)}</dd><dt>Competência</dt><dd>${esc(nomeCompetencia(d.competencia))}</dd><dt>Emissão</dt><dd>${esc(dataBR(d.emissao))}</dd><dt>Colaboradores</dt><dd>${esc(String((d.colaboradores ?? []).length))}</dd></dl>
${(d.jaImportado ?? []).length ? '<p class="aviso aviso--info">Este mesmo arquivo já foi importado: confirmar não cria nada novo.</p>' : ""}
${d.versaoAtual ? `<p class="aviso aviso--alerta">Já existe a versão ${esc(String(d.versaoAtual.versaoFolha))} (${esc(d.versaoAtual.estado)}) desta competência: este documento vira a versão seguinte e exige justificativa.</p>` : ""}
${(d.alertasDeLeitura ?? []).length ? `<div class="aviso aviso--erro"><p>Leitura incompleta</p><ul class="mini">${d.alertasDeLeitura.map((a) => `<li>${descricaoAlerta(a)}</li>`).join("")}</ul></div>` : ""}
<div class="tabela-rolagem"><table class="tabela"><caption>Totalizadores recalculados das linhas do documento${falhasInd ? ` — ${falhasInd} total(is) individual(is) não conferem` : " — totais individuais conferem"}</caption><thead><tr><th>Checagem</th><th>Das linhas</th><th>Impresso</th><th>Resultado</th></tr></thead><tbody>${linhasTot}</tbody></table></div>
${aud}
<form class="acao" data-acao="/api/fv2/acoes/colaboradores/folha/fortes/confirmar" data-reusar-arquivo data-recarregar="lista">
<div class="tabela-rolagem"><table class="tabela"><caption>Colaboradores do documento × cadastro</caption><thead><tr><th>Código</th><th>Nome</th><th>Cargo</th><th>Admissão</th><th>Ocorrências</th><th>Cadastro</th></tr></thead><tbody>${cols}</tbody></table></div>
${semCadastro.length ? `<p class="aviso aviso--alerta">${esc(String(semCadastro.length))} pessoa(s) sem cadastro correspondente: cadastre-as em “Cadastro de Colaboradores” (com o código do Fortes como matrícula do DP) antes de confirmar. Nada é criado automaticamente.</p>` : ""}
${campo("CNPJ da empresa do documento (confirme)", "cnpjConfirmado", { obrigatorio: true, extra: `value="${esc(d.empresa?.cnpj ?? "")}" inputmode="numeric"` })}
${campo("Competência (confirme)", "competenciaConfirmada", { tipo: "month", obrigatorio: true, extra: `value="${esc(d.competencia ?? "")}"` })}
${d.versaoAtual ? campo("Justificativa da nova versão", "justificativa", { obrigatorio: true }) : ""}
<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> Confirmo a importação como versão EM REVISÃO (não aprova a folha, não lança nada no Financeiro nem altera a DRE).</label>
<button type="submit" class="botao botao--primario"${d.totalizadores?.confere ? "" : " disabled"}>Confirmar importação</button><p class="resultado-acao" role="status" aria-live="polite"></p></form></article>`;
}

/** Prévia do relatório de eventos do DP + confirmação por aba. */
export function previaEventos(d) {
  const abas = (d.abas ?? []).map((a) => {
    const t = a.totais ?? {};
    const linhas = a.linhas.map((l) => `<tr>${td("Nome", esc(l.nome), "esquerda")}${td("HE 50%", hseg(l.horasExtras50))}${td("HE 70%", hseg(l.horasExtras70))}${td("HE 100%", hseg(l.horasExtras100))}${td("Ad. noturno", hseg(l.adicionalNoturno))}${td("Quebra de caixa", l.quebraDeCaixa == null ? "—" : esc(moeda(l.quebraDeCaixa)))}${td("Faltas (h)", hseg(l.horasFaltas))}${td("Atestado (dias)", l.diasAtestado == null ? "—" : esc(String(l.diasAtestado)))}${td("Observação", esc(l.observacao ?? "—"), "esquerda")}${td("Cadastro", `${selo(SITUACAO_CORR[l.situacao] ?? [l.situacao, "neutro"])}${l.situacao === "SUGERIDA" ? `<br><label class="caixa-marcar"><input type="checkbox" name="corr|${esc(l.nomeNormalizado)}" value="${esc(l.colaboradorId)}"> é a mesma pessoa</label>` : ""}`, "esquerda")}</tr>`).join("");
    const totais = `<tr class="total">${td("Nome", "<strong>Total (das linhas)</strong>")}${td("HE 50%", hseg(t.horasExtras50?.soma))}${td("HE 70%", t.horasExtras70?.linhasPreenchidas ? hseg(t.horasExtras70.soma) : "vazio")}${td("HE 100%", hseg(t.horasExtras100?.soma))}${td("Ad. noturno", hseg(t.adicionalNoturno?.soma))}${td("Quebra de caixa", `${esc(moeda(t.quebraDeCaixa?.soma ?? 0))} (${esc(String(t.quebraDeCaixa?.linhasComValor ?? 0))})`)}${td("Faltas (h)", hseg(t.horasFaltas?.soma))}${td("Atestado (dias)", t.diasAtestado?.linhasPreenchidas ? esc(String(t.diasAtestado.soma)) : "vazio")}${td("Observação", "")}${td("Cadastro", "")}</tr>`;
    return `<section><h5>Aba ${esc(a.aba)} · ${esc(a.empresa ?? "")} ${a.cnpj ? `CNPJ ${cnpjFmt(a.cnpj)}` : ""}</h5>
<div class="tabela-rolagem"><table class="tabela"><caption>${esc(String(a.linhas.length))} colaborador(es) — vazio (—) é diferente de zero (0h00)</caption><thead><tr><th>Nome</th><th>HE 50%</th><th>HE 70%</th><th>HE 100%</th><th>Ad. noturno</th><th>Quebra</th><th>Faltas</th><th>Atestado</th><th>Observação</th><th>Cadastro</th></tr></thead><tbody>${linhas}${totais}</tbody></table></div>
${a.alertas.length ? `<div class="aviso aviso--alerta"><ul class="mini">${a.alertas.map((x) => `<li>${descricaoAlerta(x)}</li>`).join("")}</ul></div>` : ""}</section>`;
  }).join("");
  const unica = (d.abas ?? []).length === 1 ? d.abas[0] : null;
  return `<article class="card card--sec previa"><h4>Prévia — relatório de eventos ${d.competenciaDetectada ? `de ${esc(nomeCompetencia(d.competenciaDetectada))}` : "(competência não escrita no documento)"}</h4>
${(d.jaImportado ?? []).length ? '<p class="aviso aviso--info">Este mesmo arquivo já foi importado.</p>' : ""}
${(d.alertas ?? []).length ? `<div class="aviso aviso--info"><ul class="mini">${d.alertas.map((a) => `<li>${descricaoAlerta(a)}</li>`).join("")}</ul></div>` : ""}
<form class="acao" data-acao="/api/fv2/acoes/colaboradores/eventos/confirmar" data-reusar-arquivo data-recarregar="lista">
${abas || '<p class="nota">Nenhuma aba com colaboradores nomeados.</p>'}
${unica ? oculto("aba", unica.aba) : `<label>Aba (unidade) a importar <select name="aba" required>${(d.abas ?? []).map((a) => `<option>${esc(a.aba)}</option>`).join("")}</select></label>`}
${campo("Competência (confirme)", "competenciaConfirmada", { tipo: "month", obrigatorio: true, extra: `value="${esc(d.competencia ?? "")}"` })}
${campo("CNPJ da empresa da aba (confirme)", "cnpjConfirmado", { extra: `value="${esc(unica?.cnpj ?? "")}" inputmode="numeric"` })}
${campo("Justificativa (obrigatória se já houver versão)", "justificativa")}
<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> Confirmo: as horas entram como eventos informados ao DP (sem valor monetário presumido).</label>
<button type="submit" class="botao botao--primario">Confirmar importação</button><p class="resultado-acao" role="status" aria-live="polite"></p></form></article>`;
}

/** Distribuição do custo por unidade de lotação (já calculada no servidor). */
export function previaDistribuicao(d) {
  if (!d?.folha) return '<p class="nota">Sem folha oficial na competência.</p>';
  const u = (d.unidades ?? []).map((x) => `<tr>${td("Unidade", esc(x.nome ?? x.unidadeLotacaoId), "esquerda")}${td("Colaboradores", esc(String(x.colaboradores)))}${td("Custo", valor(x.centavos))}</tr>`).join("");
  return `<div class="tabela-rolagem"><table class="tabela"><caption>Folha versão ${esc(String(d.folha.versaoFolha))} — consolidado ${esc(moeda(d.consolidadoCentavos))}</caption><thead><tr><th>Unidade</th><th>Colaboradores</th><th>Custo</th></tr></thead><tbody>${u}
<tr class="total">${td("Unidade", "<strong>Pendente (sem lotação ou rateio incompleto)</strong>", "esquerda")}${td("Colaboradores", esc(String((d.pendentes ?? []).length)))}${td("Custo", valor(d.pendenteCentavos))}</tr></tbody></table></div>
<p class="nota">Distribuído + pendente = consolidado (${esc(moeda(d.distribuidoCentavos))} + ${esc(moeda(d.pendenteCentavos))}).</p>`;
}
/** Prévia da contabilização (nada gravado): DRE por natureza, contas, conciliação e pendências objetivas. */
export function previaContabilizacao(d) {
  const c = d.conciliacao ?? {};
  const ACAO = { CRIAR: "Criar", JA_EXISTE: "Já existe", VINCULAR: "Vincular à conta manual", POSSIVEL_DUPLICIDADE: "Conta manual correspondente", ATUALIZAR_POR_AJUSTE: "Valor diferente", NADA_A_PAGAR: "Nada a pagar" };
  return `<article class="card card--sec previa"><h4>Prévia da contabilização — ${esc(nomeCompetencia(d.competencia))} (nada foi gravado)</h4>
${(d.pendencias ?? []).length ? `<div class="aviso aviso--erro"><p>${esc(String(d.pendencias.length))} pendência(s) — a contabilização é recusada até resolver</p><ul class="mini">${d.pendencias.map((p) => `<li><strong>${esc(MOTIVO_CONT[p.motivo] ?? p.motivo)}</strong>: ${esc(p.mensagem ?? "")}</li>`).join("")}</ul></div>` : '<p class="aviso aviso--info">Sem pendências.</p>'}
<div class="tabela-rolagem"><table class="tabela"><caption>Custo na DRE por natureza (soma de todos os colaboradores)</caption><thead><tr><th>Natureza</th><th>Categoria</th><th>Rubricas</th><th>Valor</th></tr></thead><tbody>${(d.custos ?? []).map((k) => `<tr>${td("Natureza", esc(NATUREZA_CUSTO[k.classe] ?? k.classe))}${td("Categoria", k.categoria ? esc(k.categoria) : '<span class="selo selo--alerta">sem categoria</span>')}${td("Rubricas", esc(k.rubricas.join(", ")), "esquerda")}${td("Valor", valor(k.valorCentavos))}</tr>`).join("")}</tbody></table></div>
<div class="tabela-rolagem"><table class="tabela"><caption>Contas a pagar (obrigação trabalhista, fora do resultado)</caption><thead><tr><th>Conta</th><th>Valor</th><th>Vencimento</th><th>O que acontece</th></tr></thead><tbody>${(d.obrigacoes ?? []).map((o) => `<tr>${td("Conta", o.grupo === "LIQUIDO" ? `Líquido — ${esc(o.colaborador ?? "colaborador")}` : `Recolhimento ${esc(o.codigo)}`, "esquerda")}${td("Valor", valor(o.valorCentavos))}${td("Vencimento", o.vencimento ? `${esc(dataBR(o.vencimento))}${o.dataOperacional && o.dataOperacional !== o.vencimento ? `<br><span class="nota">pagar ${esc(dataBR(o.dataOperacional))}</span>` : ""}` : '<span class="selo selo--alerta">sem regra</span>')}${td("O que acontece", esc(ACAO[o.acao] ?? o.acao))}</tr>`).join("")}</tbody></table></div>
<dl class="cb-dc"><dt>Proventos + encargos da folha</dt><dd>${valor((c.proventosCentavos ?? 0) + (c.encargosCentavos ?? 0))}</dd><dt>Custo na DRE</dt><dd>${valor(c.custoNaDreCentavos)}</dd><dt>Contas a pagar</dt><dd>${valor(c.obrigacoesCentavos)}</dd><dt>Adiantamentos já pagos</dt><dd>${valor(c.adiantamentosCentavos)}</dd><dt>Conciliação</dt><dd>${c.custoBate && c.obrigacoesBatem ? selo(["Fecha centavo a centavo", "ok"]) : selo(["Não fecha", "erro"])}</dd></dl></article>`;
}

export const PREVIAS = Object.freeze({ fortes: previaFortes, eventos: previaEventos, distribuicao: previaDistribuicao, contabilizacao: previaContabilizacao });
