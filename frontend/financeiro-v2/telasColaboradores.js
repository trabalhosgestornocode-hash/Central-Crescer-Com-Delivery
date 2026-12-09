// 07/12 — COLABORADORES (Financeiro 3.0, migração 0040). Funções PURAS: dados da consulta → HTML escapado.
// Nada é calculado aqui: horas, divergências, estados e prévias chegam prontos do backend. Salários, CPF e valores por colaborador
// só aparecem pela leitura SENSÍVEL (ação própria + motivo + registro da consulta); sem ela, a tela mostra "•••".
import { competencia as nomeCompetencia, dataBR, esc, moeda } from "./formatar.js";

// Fase 3 (08/12): o acompanhamento salarial (gestão diária) vem primeiro; o perfil abre pela tabela (não fica na barra).
export const SECOES_COLABORADORES = Object.freeze([
  ["gestao", "Acompanhamento salarial"], ["painel", "Painel gerencial"], ["fechamento", "Fechamento mensal"],
  ["visao-geral", "Visão Geral"], ["cadastro", "Cadastro de Colaboradores"], ["ponto", "Ponto Eletrônico"], ["adicionais", "Adicionais e Horas Extras"],
  ["folha", "Folha de Pagamento"], ["beneficios", "Benefícios"], ["integracoes", "Integrações"],
]);
export const SECAO_PADRAO_COLABORADORES = "gestao";
/** Seção → endpoint de consulta (relativo a /api/fv2). */
export const ENDPOINT_COLABORADORES = Object.freeze({
  gestao: "colaboradores/gestao", perfil: "colaboradores/perfil", fechamento: "colaboradores/fechamento", painel: "colaboradores/painel",
  "visao-geral": "colaboradores", cadastro: "colaboradores", ponto: "colaboradores/ponto", adicionais: "colaboradores/adicionais",
  folha: "colaboradores/folha", beneficios: "colaboradores/beneficios", integracoes: "colaboradores/integracoes",
});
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

/** Barra de filtros (empresa = unidade da sessão; unidade de lotação, colaborador, busca). A competência é a do cabeçalho. */
function filtros(f, ctx, colaboradores = [], secao = "") {
  const opcoes = (lista, atual) => lista.map(([v, t]) => `<option value="${esc(v)}"${v === (atual ?? "") ? " selected" : ""}>${esc(t)}</option>`).join("");
  const unidades = [...new Map(colaboradores.flatMap((c) => [c.lotacao, ...(c.outrasLotacoes ?? [])]).filter(Boolean).map((l) => [l.unidadeLotacaoId, l.unidadeLotacaoNome ?? l.unidadeLotacaoId])).entries()];
  return `<form class="filtros" data-filtro-local="colaboradores" aria-label="Filtros de Colaboradores">
<p class="nota">Empresa empregadora: <strong>${esc(ctx.unidadeNome ?? "—")}</strong> · competência <strong>${esc(nomeCompetencia(ctx.competencia))}</strong></p>
<label>Unidade de lotação <select name="unidade"><option value="">Todas</option>${opcoes(unidades, f.unidade)}</select></label>
<label>Colaborador <select name="colaborador"><option value="">Todos</option>${opcoes(colaboradores.map((c) => [c.id, c.nome]), f.colaborador)}</select></label>
<label>Busca <input type="search" name="busca" value="${esc(f.busca ?? "")}" maxlength="80"></label>
${secao === "fechamento" ? `<label>Relatório <select name="escopo">${[["UNIDADE", "Por unidade operacional (lotação)"], ["CNPJ", "Por empresa empregadora (CNPJ)"], ["CONSOLIDADO", "Consolidado (todas)"], ["COLABORADOR", "Individual (colaborador do filtro)"]].map(([v, t]) => `<option value="${v}"${(f.escopo ?? "UNIDADE") === v ? " selected" : ""}>${t}</option>`).join("")}</select></label><label>CNPJ empregador <input name="cnpj" inputmode="numeric" maxlength="18" value="${esc(f.cnpj ?? "")}" placeholder="só no consolidado"></label>` : ""}
<button type="submit" class="botao">Filtrar</button></form>`;
}

function cabecalho(secao, ctx) {
  return `<header class="tela-cabecalho"><h2>Colaboradores</h2>
<p class="nota">Ponto, adicionais e folha conferidos com o Financeiro. A folha validada pelo departamento pessoal é a referência de fechamento; valores calculados aqui são estimativas.</p></header>
<nav class="abas abas--botoes" aria-label="Seções de Colaboradores">${SECOES_COLABORADORES.map(([k, t]) => `<button type="button" data-secao-colab="${k}"${k === secao ? ' aria-current="page"' : ""}>${esc(t)}</button>`).join("")}</nav>
${ctx.sensivelDisponivel === false ? '<p class="aviso aviso--info">Dados sensíveis (salários, CPF, dados bancários, valores por colaborador) estão mascarados para o seu perfil.</p>' : ""}`;
}

function visaoGeral(r) {
  const s = r.resumo ?? {};
  const f = s.folha;
  const card = (titulo, numero, nota = "") => `<article class="card card--sec"><h3>${esc(titulo)}</h3><p><span class="valor">${esc(String(numero))}</span></p>${nota ? `<p class="nota">${esc(nota)}</p>` : ""}</article>`;
  return `<section class="grade-cards">
${card("Ativos", s.ativos ?? 0, `${s.afastados ?? 0} afastado(s) · ${s.desligados ?? 0} desligado(s)`)}
${card("Sem lotação", s.semLotacao ?? 0, "Sem unidade de lotação não há centro de custo.")}
${card("Sem vínculo com o ponto", s.semVinculoPonto ?? 0, "Marcações desse colaborador não serão associadas.")}
${card("Com inconsistências de ponto", s.comInconsistencias ?? 0, "Marcação ímpar ou turno improvável.")}
<article class="card card--sec"><h3>Folha da competência</h3>${f ? `<p>${selo(ESTADO_FOLHA[f.estado] ?? [f.estado, "neutro"])} versão ${esc(String(f.versao))}</p><p class="nota">${esc(String(f.divergencias))} divergência(s), ${esc(String(f.pendentes))} sem justificativa.</p>` : '<p class="nota">Nenhuma folha importada.</p>'}<button type="button" class="botao-link" data-secao-colab="folha">Abrir folha</button></article>
<article class="card card--sec"><h3>Última sincronização do ponto</h3>${s.ultimaSincronizacao ? `<p>${esc(s.ultimaSincronizacao.situacao)} · ${esc(dataBR(s.ultimaSincronizacao.criadoEm))}</p>` : '<p class="nota">Nunca sincronizado (integração aguardando a documentação da API).</p>'}<button type="button" class="botao-link" data-secao-colab="integracoes">Ver integrações</button></article>
</section>`;
}

function cadastro(r, ctx) {
  const linhas = (r.colaboradores ?? []).map((c) => `<tr>${td("Colaborador", `<strong>${esc(c.nome)}</strong><br><span class="nota">${esc(c.documentoMascarado ?? "sem CPF")}</span>`, "esquerda")}${td("Situação", esc(c.situacao))}${td("Cargo", esc(c.cargo ?? "—"))}${td("Lotação", c.lotacao ? `${esc(c.lotacao.unidadeLotacaoNome ?? "—")}${c.lotacao.centroCusto ? `<br><span class="nota">CC ${esc(c.lotacao.centroCusto)}</span>` : ""}` : '<span class="selo selo--alerta">Sem lotação</span>')}${td("Outras unidades", (c.outrasLotacoes ?? []).map((o) => esc(o.unidadeLotacaoNome ?? "—")).join("<br>") || "—")}${td("Identificadores", (c.identificadores ?? []).map((i) => `${esc(i.tipo)} · ${esc(i.fonte)}: ${esc(i.valor)}`).join("<br>") || "—", "esquerda")}${td("Salário", valor(null))}</tr>`).join("");
  const acoes = pode(ctx, "colaboradores_gerir") ? [
    formAcao({ url: "/colaboradores/cadastrar", titulo: "Cadastrar colaborador", rotulo: "Cadastrar", aviso: "Conferi o nome e o CPF (o CPF é gravado cifrado).",
      campos: `${campo("Nome", "nome", { obrigatorio: true })}${campo("CPF (opcional)", "documento", { extra: 'inputmode="numeric" autocomplete="off"' })}${campo("Admissão", "admissao", { tipo: "date" })}${oculto("chave", chaveNova("col"))}` }),
    formAcao({ url: "/colaboradores/contrato", titulo: "Registrar contrato / alteração salarial", rotulo: "Registrar versão", aviso: "A versão anterior será encerrada no dia anterior; nada é reescrito.",
      campos: `${campo("Id do colaborador", "colaborador", { obrigatorio: true })}${campo("Cargo", "cargo", { obrigatorio: true })}${campo("Salário base (R$)", "salarioBase", { obrigatorio: true, extra: 'inputmode="decimal"' })}${campo("Vigência a partir de", "vigenciaInicio", { tipo: "date", obrigatorio: true })}${campo("Fonte (contrato, aditivo)", "fonte", { obrigatorio: true })}${campo("Justificativa", "justificativa", { obrigatorio: true })}` }),
    formAcao({ url: "/colaboradores/lotacao", titulo: "Lotação / transferência", rotulo: "Registrar lotação", aviso: "Transferência encerra a lotação principal anterior.",
      campos: `${campo("Id do colaborador", "colaborador", { obrigatorio: true })}${campo("Id da unidade de lotação", "unidadeLotacao", { obrigatorio: true })}${campo("Nome da unidade", "unidadeLotacaoNome")}${campo("Centro de custo", "centroCusto")}${campo("Vigência a partir de", "vigenciaInicio", { tipo: "date", obrigatorio: true })}${campo("Justificativa", "justificativa", { obrigatorio: true })}` }),
    formAcao({ url: "/colaboradores/identificador", titulo: "Vincular identificador do ponto / DP", rotulo: "Vincular", aviso: "Um identificador nunca aponta para dois colaboradores.",
      campos: `${campo("Id do colaborador", "colaborador", { obrigatorio: true })}<label>Tipo <select name="tipo"><option value="PONTO_EXTERNO">Id no sistema de ponto</option><option value="MATRICULA_DP">Matrícula no DP</option><option value="PIS">PIS</option><option value="ESOCIAL">eSocial</option></select></label>${campo("Fonte (ex.: nome do sistema)", "fonte", { obrigatorio: true })}${campo("Valor", "valor", { obrigatorio: true })}` }),
  ].join("") : "";
  return `<div class="tabela-rolagem"><table class="tabela"><caption>Colaboradores da empresa empregadora</caption><thead><tr><th>Colaborador</th><th>Situação</th><th>Cargo</th><th>Lotação</th><th>Outras unidades</th><th>Identificadores</th><th>Salário</th></tr></thead><tbody>${linhas || '<tr><td colspan="7">Nenhum colaborador cadastrado.</td></tr>'}</tbody></table></div>${acoes}`;
}

function ponto(r, ctx) {
  if (!r?.colaborador) return '<p class="nota">Escolha um colaborador no filtro para ver as marcações.</p>';
  const c = r.consolidado;
  const marc = (r.marcacoesBrutas ?? []).map((m) => `<tr>${td("Horário", esc(m.momento.replace("T", " ").slice(0, 16)) + " UTC")}${td("Tipo", esc(m.tipo))}${td("Origem", esc(m.fonte))}${td("Revisão", esc(m.revisao))}${td("Situação", m.situacao === "VALIDA" ? (m.alteradaNaOrigem ? selo(["Alterada na origem", "alerta"]) : "Válida") : selo(["Removida na origem", "neutro"]))}</tr>`).join("");
  const dias = (c.detalhe ?? []).map((d) => `<tr>${td("Dia", esc(dataBR(d.dia)))}${td("Trabalhado", horas(d.trabalhadosMin))}${td("Noturno (relógio)", horas(d.noturnosRelogioMin))}${td("Previsto", horas(d.previstaMin))}${td("Extra", horas(d.extrasMin))}</tr>`).join("");
  const inc = (c.inconsistencias ?? []).map((i) => `<li>${esc(dataBR(i.dia))}: ${esc(INCONSISTENCIA[i.codigo] ?? i.codigo)}</li>`).join("");
  const ajuste = pode(ctx, "colaboradores_gerir") ? formAcao({ url: "/colaboradores/ajuste-ponto", titulo: "Ajustar ponto (com justificativa)", rotulo: "Registrar ajuste", aviso: "O ajuste não apaga a marcação original e fica no histórico.",
    campos: `${oculto("colaborador", r.colaborador.id)}<label>Tipo <select name="tipo"><option value="INCLUIR">Incluir marcação</option><option value="ALTERAR_HORARIO">Alterar horário</option><option value="DESCONSIDERAR">Desconsiderar marcação</option></select></label>${campo("Id da marcação (alterar/desconsiderar)", "marcacao")}${campo("Novo horário (ISO com fuso)", "novoMomento", { extra: 'placeholder="2026-11-10T22:00:00-03:00"' })}<label>Entrada/saída <select name="tipoMarcacao"><option value="ENTRADA">Entrada</option><option value="SAIDA">Saída</option></select></label>${campo("Justificativa", "justificativa", { obrigatorio: true })}${oculto("chave", chaveNova("aj"))}` }) : "";
  return `<h3>${esc(r.colaborador.nome)}</h3>
<p class="nota">Total trabalhado ${horas(c.totais.trabalhadosMin)} · noturno ${horas(c.totais.noturnosRelogioMin)} (relógio)${c.totais.noturnosReduzidosSeg != null ? ` · ${horas(Math.round(c.totais.noturnosReduzidosSeg / 60))} em hora reduzida` : " · sem regra de adicional noturno cadastrada"} · extras ${horas(c.totais.extrasMin)} · ${c.totais.diasFalta} falta(s)</p>
${inc ? `<div class="aviso aviso--alerta"><p>Inconsistências</p><ul class="mini">${inc}</ul></div>` : ""}
<div class="tabela-rolagem"><table class="tabela"><caption>Jornadas por dia (a jornada que passa da meia-noite é do dia da entrada)</caption><thead><tr><th>Dia</th><th>Trabalhado</th><th>Noturno</th><th>Previsto</th><th>Extra</th></tr></thead><tbody>${dias || '<tr><td colspan="5">Sem jornadas.</td></tr>'}</tbody></table></div>
<details><summary>Marcações brutas (${(r.marcacoesBrutas ?? []).length})</summary><div class="tabela-rolagem"><table class="tabela"><thead><tr><th>Horário</th><th>Tipo</th><th>Origem</th><th>Revisão</th><th>Situação</th></tr></thead><tbody>${marc}</tbody></table></div></details>${ajuste}`;
}

function adicionais(r, ctx) {
  const linhas = (r.linhas ?? []).map((l) => `<tr>${td("Colaborador", esc(l.nome), "esquerda")}${td("Noturno (marcações, reduzida)", horas(l.marcacoes?.noturnosReduzidosSeg == null ? null : Math.round(l.marcacoes.noturnosReduzidosSeg / 60)))}${td("Noturno (ponto)", horas(l.pontoExterno?.noturnosReduzidosSeg == null ? null : Math.round(l.pontoExterno.noturnosReduzidosSeg / 60)))}${td("Extras (marcações)", horas(l.marcacoes?.extrasMin))}${td("Extras (ponto)", horas(l.pontoExterno?.extrasMin))}${td("Inconsistências", String(l.inconsistencias.length))}</tr>`).join("");
  const regras = (r.regrasVigentes ?? []).map((g) => `<li><strong>${esc(g.tipo)}</strong> · ${esc(g.fonte?.tipo)} — ${esc(g.fonte?.referencia)} · de ${esc(dataBR(g.vigenciaInicio))}${g.vigenciaFim ? ` a ${esc(dataBR(g.vigenciaFim))}` : ""}</li>`).join("");
  const consolidar = pode(ctx, "colaboradores_conferir") ? formAcao({ url: "/colaboradores/consolidar", titulo: "Reconsolidar horas da competência", rotulo: "Consolidar", aviso: "Recalcula horas pelas marcações e regras vigentes (não grava valores).", campos: oculto("competencia", ctx.competencia) }) : "";
  return `<p class="aviso aviso--info">${esc(r.avisoEstimativa ?? "")}</p>
<h3>Regras vigentes na competência</h3>${regras ? `<ul class="mini">${regras}</ul>` : '<p class="nota">Nenhuma regra cadastrada: sem documento (CCT, acordo, lei ou ofício do DP) não há percentual presumido.</p>'}
<div class="tabela-rolagem"><table class="tabela"><caption>Adicionais por colaborador — marcações × sistema de ponto</caption><thead><tr><th>Colaborador</th><th>Noturno (marcações)</th><th>Noturno (ponto)</th><th>Extras (marcações)</th><th>Extras (ponto)</th><th>Inconsistências</th></tr></thead><tbody>${linhas || '<tr><td colspan="6">Nada consolidado nesta competência.</td></tr>'}</tbody></table></div>${consolidar}`;
}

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

function folha(r, ctx) {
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
  return `${blocos || '<p class="nota">Nenhuma folha importada nesta competência.</p>'}${distribuir}${retro ? `<h3>Ajustes retroativos</h3><ul class="mini">${retro}</ul>` : ""}${conferir}`;
}

function beneficios(r, ctx) {
  const linhas = (r.beneficios ?? []).map((b) => `<tr>${td("Colaborador", esc(b.nome), "esquerda")}${td("Tipo", esc(b.tipo))}${td("Valor", valor(b.valorCentavos))}${td("Conta a pagar", b.obrigacaoId ? selo(["Vinculado a conta existente", "ok"]) : selo(["Sem conta", "neutro"]))}</tr>`).join("");
  const form = pode(ctx, "colaboradores_gerir") ? formAcao({ url: "/colaboradores/beneficio", titulo: "Registrar benefício ou adiantamento", rotulo: "Registrar", aviso: "Se o VR/VT já foi lançado em Contas a Pagar, informe o id da conta: ela é só vinculada, nunca duplicada.",
    campos: `${oculto("competencia", ctx.competencia)}${campo("Id do colaborador", "colaborador", { obrigatorio: true })}<label>Tipo <select name="tipo">${["VR", "VA", "VT", "ADIANTAMENTO", "PLANO_SAUDE", "OUTRO"].map((t) => `<option>${t}</option>`).join("")}</select></label>${campo("Valor (R$)", "valor", { obrigatorio: true, extra: 'inputmode="decimal"' })}${campo("Id da conta a pagar já lançada (opcional)", "obrigacao")}` }) : "";
  return `<div class="tabela-rolagem"><table class="tabela"><caption>Benefícios e adiantamentos da competência</caption><thead><tr><th>Colaborador</th><th>Tipo</th><th>Valor</th><th>Conta a pagar</th></tr></thead><tbody>${linhas || '<tr><td colspan="4">Nada registrado.</td></tr>'}</tbody></table></div>${form}`;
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
  const acoes = conferir && cx.situacao === "ATIVA" ? `<div class="grade-cards">
${formAcao({ url: "/colaboradores/integracoes/testar", titulo: "Testar conexão", rotulo: "Testar", aviso: "Só consulta (GET) a empresa e os funcionários ativos; nada é gravado no AvanteOne.", campos: `${oculto("conexao", cx.id)}${oculto("chave", chaveNova("teste"))}` })}
${formAcao({ url: "/colaboradores/integracoes/colaboradores", titulo: "Sincronizar colaboradores", rotulo: "Consultar e classificar", aviso: "Gera só a PRÉVIA de correspondências; ninguém é vinculado automaticamente.", campos: `${oculto("conexao", cx.id)}${oculto("chave", chaveNova("colab"))}` })}
${formAcao({ url: "/colaboradores/integracoes/ponto", titulo: "Sincronizar ponto", rotulo: "Sincronizar marcações", aviso: "Lê as marcações dos colaboradores vinculados (idempotente; nada é apagado).", campos: periodo("ponto") })}
${formAcao({ url: "/colaboradores/integracoes/escalas", titulo: "Sincronizar escalas", rotulo: "Sincronizar escalas", aviso: "Lê as escalas diárias (dia sem escala não é falta).", campos: periodo("escalas") })}
${formAcao({ url: "/colaboradores/integracoes/historico", titulo: "Importar período histórico", rotulo: "Importar período", aviso: "Escalas e marcações do período (até 62 dias por vez); reconsolida as horas e atualiza só as previsões existentes.", campos: periodo("hist") })}
</div>` : "";
  const corr = cx.correspondencias;
  const gerir = pode(ctx, "colaboradores_gerir");
  const linhas = (corr?.itens ?? []).map((it) => {
    const conf = gerir && !it.vinculadoA && it.classe !== "IDENTIFICADOR_CONFLITANTE" && (it.candidatos ?? []).length
      ? `<form class="acao acao--linha" data-acao="/api/fv2/acoes/colaboradores/integracoes/confirmar" data-recarregar="lista">${oculto("conexao", cx.id)}${oculto("idExterno", it.externo.idExterno)}
<label>Colaborador <select name="colaborador" required><option value="">— escolher —</option>${(it.candidatos ?? []).map((c) => `<option value="${esc(c.colaboradorId)}">${esc(c.nome)}</option>`).join("")}</select></label>
${campo("Justificativa", "justificativa", { obrigatorio: true, extra: 'maxlength="300" placeholder="ex.: conferido com a gestão"' })}<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> Confirmo que é a mesma pessoa</label><button type="submit" class="botao">Vincular</button><p class="resultado-acao" role="status" aria-live="polite"></p></form>`
      : it.vinculadoA ? selo(["Vinculado", "ok"]) : "—";
    return `<tr>${td("No ponto", `#${esc(it.externo.idExterno)} ${esc(it.externo.nome ?? "")}<br><span class="nota">matr. ${esc(it.externo.matricula ?? "—")} · ${esc(it.externo.setor ?? "")}</span>`, "esquerda")}${td("Classificação", `${selo(CLASSE_CORR[it.classe] ?? [it.classe, "neutro"])}<br><span class="nota">${esc(MOTIVO_CORR[it.motivo] ?? it.motivo ?? "")}</span>`)}${td("Candidatos", esc((it.candidatos ?? []).map((c) => c.nome).join(" · ") || "—"), "esquerda")}${td("Alertas", (it.alertas ?? []).map((a) => selo([ALERTA_CORR[a] ?? a, "alerta"])).join(" ") || "—")}${td("Vínculo", conf, "esquerda")}</tr>`;
  }).join("");
  const naoLoc = (corr?.naoLocalizados ?? []).map((x) => `<li>${esc(x.nome)}</li>`).join("");
  const execs = (cx.ultimasExecucoes ?? []).map((s) => `<tr>${td("Quando", quando(s.em))}${td("O quê", esc(RECURSO_SYNC[s.recurso] ?? s.recurso ?? "—"))}${td("Período", s.inicio ? `${esc(dataBR(s.inicio))} a ${esc(dataBR(s.fim))}` : "—")}${td("Situação", selo(SIT_SYNC[s.situacao] ?? [s.situacao, "neutro"]))}${td("Resumo", resumoDaExecucao(s), "esquerda")}</tr>`).join("");
  const div = (cx.divergenciasDeCnpj ?? []).length;
  return `<article class="card ponto-conexao" data-conexao="${esc(cx.id)}">
<h3>AvanteOne · ${esc(cx.ambiente)}</h3>
<dl class="ficha">
<dt>Fornecedor</dt><dd>AvanteOne (somente leitura)</dd>
<dt>Endereço</dt><dd>${esc(cx.baseUrl)}</dd>
<dt>Situação</dt><dd>${cx.situacao === "ATIVA" ? selo(t ? (t.ok ? ["Conectada", "ok"] : ["Falha no último teste", "erro"]) : ["Não testada", "neutro"]) : selo(["Desativada", "neutro"])} ${comCred === false ? selo(["Sem credencial no servidor", "erro"]) : ""}${t?.falha ? `<br><span class="nota">${esc(t.falha.mensagem)}</span>` : ""}</dd>
<dt>Empresa identificada</dt><dd>${esc(cx.empresa?.nome ?? "—")} <span class="nota">(fuso ${esc(cx.empresa?.fuso ?? "—")}; unidades: ${esc((cx.empresa?.unidades ?? []).map((u) => `${u.idExterno} ${u.nome}`).join(", ") || "—")})</span></dd>
<dt>CNPJ retornado</dt><dd>${cnpjTexto(cx.empresa?.cnpj)} <span class="nota">informação da fonte — não altera CNPJ nem vínculo de ninguém</span>${div ? ` ${selo([`${div} vínculo(s) com CNPJ diferente`, "alerta"])}` : ""}</dd>
<dt>Última consulta</dt><dd>${cx.ultimaConsulta ? `${quando(cx.ultimaConsulta.em)} · ${esc(RECURSO_SYNC[cx.ultimaConsulta.recurso] ?? cx.ultimaConsulta.recurso)}` : "—"}</dd>
<dt>Última sincronização completa</dt><dd>${Object.entries(cx.ultimaSincronizacaoCompleta ?? {}).map(([k, v]) => `${esc(RECURSO_SYNC[k] ?? k)}: ${quando(v.em)} (${esc(dataBR(v.inicio))} a ${esc(dataBR(v.fim))})`).join("<br>") || "—"}</dd>
</dl>
<div class="grade-indicadores">
<p><strong>${esc(String(i.colaboradoresLocalizados ?? "—"))}</strong> colaboradores localizados</p><p><strong>${esc(String(i.colaboradoresVinculados ?? 0))}</strong> vinculados</p>
<p><strong>${esc(String(i.marcacoesImportadas ?? 0))}</strong> marcações importadas</p><p><strong>${esc(String(i.marcacoesAlteradas ?? 0))}</strong> marcações alteradas na origem</p>
<p><strong>${esc(String(i.escalasImportadas ?? 0))}</strong> escalas importadas</p><p><strong>${esc(String(i.pendencias ?? 0))}</strong> pendências</p><p><strong>${esc(String(i.errosUltimaExecucao ?? 0))}</strong> erros na última execução</p>
</div>
${cx.emExecucao ? `<p>${selo(["Sincronização em andamento", "info"])} desde ${quando(cx.emExecucao.desde)}</p>` : ""}
${acoes}
<details class="card card--recolhivel" data-correspondencias><summary><h3>Conferir correspondências${corr?.contagem ? ` (${esc(String(corr.itens.length))})` : ""}</h3></summary>
${corr ? `<p class="nota">Prévia de ${quando(corr.em)}. Nome igual NÃO vincula sozinho: cada vínculo é uma decisão com justificativa.</p>
<div class="tabela-rolagem"><table class="tabela"><caption>Funcionários do ponto × cadastro</caption><thead><tr><th>No ponto</th><th>Classificação</th><th>Candidatos</th><th>Alertas</th><th>Vínculo</th></tr></thead><tbody>${linhas || '<tr><td colspan="5">Nenhum funcionário.</td></tr>'}</tbody></table></div>
${naoLoc ? `<h4>Cadastrados e não localizados no ponto (ativos)</h4><ul class="mini">${naoLoc}</ul><p class="nota">Ausência na consulta de ativos não significa desligamento — nada é excluído.</p>` : ""}` : '<p class="nota">Sincronize os colaboradores para gerar a prévia.</p>'}
</details>
<details class="card card--recolhivel" data-logs><summary><h3>Visualizar logs</h3></summary>
<div class="tabela-rolagem"><table class="tabela"><caption>Últimas execuções</caption><thead><tr><th>Quando</th><th>O quê</th><th>Período</th><th>Situação</th><th>Resumo</th></tr></thead><tbody>${execs || '<tr><td colspan="5">Nenhuma execução.</td></tr>'}</tbody></table></div>
</details>
</article>`;
}

function integracoes(r, ctx) {
  const ambientes = r.conector?.ambientes ?? [];
  const conexoes = r.conexoes ?? [];
  const livres = ambientes.filter((a) => !conexoes.some((c) => c.ambiente === a.ambiente && c.situacao === "ATIVA"));
  const nova = pode(ctx, "colaboradores_gerir") && r.conector?.habilitado && livres.length ? formAcao({ url: "/colaboradores/integracoes/conexao", titulo: "Conectar esta unidade a um ambiente do ponto", rotulo: "Conectar", aviso: "Um ambiente fica ligado a UMA unidade. A credencial já está no servidor e nunca aparece aqui.",
    campos: `<label>Ambiente <select name="ambiente" required>${livres.map((a) => `<option value="${esc(a.ambiente)}">${esc(a.ambiente)} — ${esc(a.baseUrl)}${a.comCredencial ? "" : " (sem credencial)"}</option>`).join("")}</select></label>${oculto("baseUrl", "")}` }) : "";
  return `<article class="card"><h3>Ponto eletrônico</h3>
<p>${r.conector?.habilitado ? selo(["Integração ligada no servidor", "ok"]) : selo(["Integração desligada", "neutro"])} ${esc(String(ambientes.length))} ambiente(s) autorizado(s) · contrato ${esc(r.versaoContrato ?? "—")}</p>
<p class="nota">Somente leitura no AvanteOne; a credencial fica no servidor e nenhuma credencial fica no navegador. Marcações inválidas, desabilitadas ou ajustadas são guardadas e distinguidas; ausência numa consulta não é exclusão na origem. Horas apuradas não viram valores sem regra trabalhista com fonte.</p></article>
${conexoes.length ? conexoes.map((cx) => conexaoDoPonto(cx, ctx, r)).join("") : '<article class="card"><p>Nenhuma conexão nesta unidade.</p></article>'}${nova}`;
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

function gestao(r, ctx) {
  const t = r.totais ?? {};
  const restrito = r.sensivelDisponivel === false;
  const v = r.vencimentoDaCompetencia;
  const he = (l) => (l.horasExtrasPorPercentual ?? []).length ? l.horasExtrasPorPercentual.map((x) => `${pct(x.percentualBp)}: ${esc(hseg(x.segundos))}`).join("<br>") : (l.horasExtrasPorPercentual === null ? '<span class="nota">sem ponto</span>' : "—");
  const linhas = (r.colaboradores ?? []).map((l) => `<tr>
${td("Colaborador", `<button type="button" class="botao-link" data-secao-colab="perfil" data-colaborador="${esc(l.colaboradorId)}">${esc(l.nome)}</button>`, "esquerda")}
${td("Unidade", l.unidade ? esc(l.unidade.nome ?? "—") : '<span class="selo selo--alerta">Sem lotação</span>')}${td("Empresa empregadora", empresaCelula(l.empresa), "esquerda")}${td("Cargo", esc(l.cargo ?? "—"))}${td("Situação", esc(l.situacao))}
${td("Salário contratual", dinheiro(l.salarioContratualCentavos, restrito))}${td("Carga mensal", l.cargaMensalHoras ? `${esc(String(l.cargaMensalHoras))} h` : '<span class="nota">pendente</span>')}
${td("Horas trabalhadas", horasOuPend(l.horasTrabalhadasSeg))}${td("Horas extras", he(l))}${td("Adicional noturno", l.noturnoReduzidoSeg == null ? '<span class="nota">pendente</span>' : `${esc(hseg(l.noturnoRelogioSeg))} relógio<br>${esc(hseg(l.noturnoReduzidoSeg))} reduzidas`)}
${td("Adicionais (estimado)", dinheiro(l.adicionaisEstimadosCentavos, restrito))}${td("Benefícios", dinheiro(l.beneficiosCentavos, restrito))}${td("Descontos e adiantamentos", dinheiro(l.descontosEAdiantamentosCentavos, restrito))}
${td("Bruto previsto", `${dinheiro(l.brutoPrevistoCentavos, restrito)}<br>${selo(SITUACAO_PROV[l.situacaoProvisao] ?? [l.situacaoProvisao, "neutro"])}`)}
${td("Líquido previsto", `${dinheiro(l.liquidoPrevistoCentavos, restrito)}${l.liquidoParcial ? '<br><span class="nota">sem INSS/IRRF (vêm da folha oficial)</span>' : ""}`)}
${td("Folha oficial", l.folhaOficialCentavos != null ? valor(l.folhaOficialCentavos) : l.folhaOficialEstado ? selo(ESTADO_FOLHA[l.folhaOficialEstado] ?? [l.folhaOficialEstado, "neutro"]) : (restrito && l.folhaOficialEstado ? valor(null) : '<span class="nota">não importada</span>'))}
${td("Próximo vencimento", l.proximoVencimento ? `${esc(dataBR(l.proximoVencimento))}${l.dataOperacional && l.dataOperacional !== l.proximoVencimento ? `<br><span class="nota">pagar em ${esc(dataBR(l.dataOperacional))}</span>` : ""}` : "—")}
${td("Status financeiro", selo(STATUS_FIN[l.statusFinanceiro] ?? [l.statusFinanceiro, "neutro"]))}</tr>`).join("");
  const atualizar = pode(ctx, "colaboradores_conferir") ? formAcao({ url: "/colaboradores/provisao/gerar", titulo: "Atualizar a provisão salarial agora", rotulo: "Atualizar provisão", aviso: "Recalcula a previsão de todos os vínculos da competência (a rotina automática faz o mesmo de hora em hora). Não cria conta a pagar.", campos: oculto("competencia", ctx.competencia) }) : "";
  const gerir = pode(ctx, "colaboradores_gerir") ? [
    formAcao({ url: "/colaboradores/evento", titulo: "Lançar evento do colaborador", rotulo: "Lançar evento", aviso: "Entra na previsão na hora e vai para o relatório de eventos da contabilidade.",
      campos: `${campo("Id do colaborador", "colaborador", { obrigatorio: true })}<label>Evento <select name="tipo">${Object.entries(TIPO_EVENTO).map(([k, t2]) => `<option value="${k}">${esc(t2)}</option>`).join("")}</select></label>${oculto("competencia", ctx.competencia)}${campo("Data (ou início)", "inicio", { tipo: "date" })}${campo("Fim (férias/afastamento)", "fim", { tipo: "date" })}${campo("Atraso (hh:mm)", "horas", { extra: 'placeholder="0:30"' })}${campo("Valor (R$) — quebra de caixa, gratificação, bonificação", "valor", { extra: 'inputmode="decimal"' })}${campo("Descrição / observação", "descricao")}${oculto("chave", chaveNova("ev"))}` }),
    formAcao({ url: "/colaboradores/vinculo/confirmar", titulo: "Confirmar empresa empregadora (documento individual)", rotulo: "Confirmar", aviso: "As informações das fontes continuam registradas; a divergência segue visível.",
      campos: `${campo("Id do colaborador", "colaborador", { obrigatorio: true })}${campo("CNPJ", "cnpj", { obrigatorio: true, extra: 'inputmode="numeric"' })}${campo("Razão social", "nome", { obrigatorio: true })}${campo("Vínculo desde", "vigenciaInicio", { tipo: "date", obrigatorio: true })}${campo("Documento conferido (contrato, CTPS digital, eSocial)", "documentoReferencia", { obrigatorio: true })}${campo("Justificativa", "justificativa", { obrigatorio: true })}` }),
  ].join("") : "";
  return `<p class="aviso aviso--info">Previsão de quanto cada colaborador está acumulando na competência. Valores com selo <strong>Pendente</strong> dependem de dado ou regra que ainda não existe — nunca são tratados como zero. A folha oficial do DP é a referência do fechamento.</p>
<section class="grade-cards" aria-label="Resumo da competência">
<article class="card card--sec"><h3>Colaboradores com vínculo</h3><p><span class="valor">${esc(String(t.colaboradores ?? 0))}</span></p><p class="nota">${esc(String(t.parciais ?? 0))} com previsão parcial · ${esc(String(t.semSalario ?? 0))} sem salário cadastrado</p></article>
<article class="card card--sec"><h3>Folha bruta prevista</h3><p>${dinheiro(t.brutoPrevistoCentavos, restrito)}</p><p class="nota">Acumulado até hoje: ${restrito ? "•••" : esc(moeda(t.acumuladoAteHojeCentavos ?? 0))}</p></article>
<article class="card card--sec"><h3>Líquido previsto</h3><p>${dinheiro(t.liquidoPrevistoCentavos, restrito)}</p><p class="nota">Antes de INSS/IRRF do empregado</p></article>
<article class="card card--sec"><h3>Vencimento do salário</h3><p><span class="valor">${v?.vencimentoLegal ? esc(dataBR(v.vencimentoLegal)) : "—"}</span></p><p class="nota">${esc(v?.memoria ?? "")}${v?.regra?.padraoDeLei ? " · padrão da CLT (art. 459)" : ""}</p></article>
<article class="card card--sec"><h3>Empresa empregadora</h3><p><span class="valor">${esc(String(t.empresaPendente ?? 0))}</span> a confirmar</p><p class="nota">${esc(String(t.empresaDivergente ?? 0))} com fontes divergentes (nenhuma substitui a outra)</p></article>
</section>
<p class="nota">Provisão gravada: ${esc(String(r.provisao?.gravadas ?? 0))} colaborador(es)${r.provisao?.ultimaAtualizacao ? ` · atualizada em ${esc(dataBR(r.provisao.ultimaAtualizacao))}` : " · ainda não gerada (a tabela abaixo é o cálculo ao vivo)"}.</p>
<div class="tabela-rolagem tabela-rolagem--larga"><table class="tabela tabela--gestao"><caption>Acompanhamento salarial — ${esc(nomeCompetencia(r.competencia ?? ctx.competencia))}</caption><thead><tr>
<th>Colaborador</th><th>Unidade</th><th>Empresa empregadora</th><th>Cargo</th><th>Situação</th><th>Salário contratual</th><th>Carga mensal</th><th>Horas trabalhadas</th><th>Horas extras</th><th>Adicional noturno</th><th>Adicionais (estimado)</th><th>Benefícios</th><th>Descontos e adiantamentos</th><th>Bruto previsto</th><th>Líquido previsto</th><th>Folha oficial</th><th>Próximo vencimento</th><th>Status financeiro</th>
</tr></thead><tbody>${linhas || '<tr><td colspan="18">Nenhum colaborador com vínculo nesta competência.</td></tr>'}</tbody></table></div>${atualizar}${gerir}`;
}

function perfil(r, ctx) {
  if (!r?.cadastro) return '<p class="nota">Escolha um colaborador na tabela do Acompanhamento salarial.</p>';
  const restrito = r.sensivelDisponivel === false;
  const p = r.provisao ?? {};
  const comps = (p.componentes ?? []).map((c) => `<tr>${td("Componente", esc(nomeComp(c.codigo)), "esquerda")}${td("Natureza", esc(c.natureza))}${td("Valor", dinheiro(c.valorCentavos, restrito && c.status !== "DESCONHECIDO"))}${td("Situação", selo(STATUS_COMP[c.status] ?? [c.status, "neutro"]))}${td("Memória / motivo", esc(c.memoria ?? c.motivo ?? ""), "esquerda")}</tr>`).join("");
  const cal = (r.calendario ?? []).map((d) => `<li class="cal-col__dia${d.eventos.length ? " cal-col__dia--evento" : ""}${d.marcacoes ? " cal-col__dia--ponto" : ""}" title="${esc(`${dataBR(d.dia)} · ${d.marcacoes} marcação(ões)${d.eventos.length ? ` · ${d.eventos.map((e) => TIPO_EVENTO[e] ?? e).join(", ")}` : ""}`)}"><span>${Number(d.dia.slice(8))}</span>${d.trabalhadosSeg != null ? `<small>${esc(hseg(d.trabalhadosSeg))}</small>` : ""}${d.extrasSeg ? `<small class="cal-col__he">+${esc(hseg(d.extrasSeg))}</small>` : ""}${d.eventos.length ? `<small>${esc(d.eventos.map((e) => TIPO_EVENTO[e] ?? e).join(", "))}</small>` : ""}</li>`).join("");
  const evol = r.evolucao ? r.evolucao.filter((x, i, a) => i === a.length - 1 || Number(x.dia.slice(8)) % 5 === 0).map((x) => `<li><span>${esc(dataBR(x.dia))}</span>${valor(x.acumuladoCentavos)}</li>`).join("") : "";
  const tabela = (cap, cab, linhas, vazio) => `<div class="tabela-rolagem"><table class="tabela"><caption>${esc(cap)}</caption><thead><tr>${cab.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${linhas || `<tr><td colspan="${cab.length}">${esc(vazio)}</td></tr>`}</tbody></table></div>`;
  return `<p><button type="button" class="botao-link" data-secao-colab="gestao">‹ Voltar ao acompanhamento</button></p>
<header class="perfil-cab"><h3>${esc(r.cadastro.nome)}</h3><p class="nota">${esc(r.cadastro.situacao)} · admissão ${r.cadastro.admissao ? esc(dataBR(r.cadastro.admissao)) : "não informada"}${r.cadastro.desligamento ? ` · desligamento ${esc(dataBR(r.cadastro.desligamento))}` : ""} · ${(r.cadastro.identificadores ?? []).map((i) => `${esc(i.tipo)} ${esc(i.valor)}`).join(" · ") || "sem identificadores"}</p></header>
<section class="grade-cards">
<article class="card card--sec"><h3>Acumulado no mês</h3><p>${dinheiro(p.acumuladoAteHojeCentavos, restrito)}</p><p class="nota">Bruto previsto: ${restrito ? "•••" : esc(moeda(p.brutoPrevistoCentavos ?? 0))} ${selo(SITUACAO_PROV[p.situacao] ?? [p.situacao ?? "—", "neutro"])}</p></article>
<article class="card card--sec"><h3>Líquido previsto</h3><p>${dinheiro(p.liquidoPrevistoCentavos, restrito)}</p><p class="nota">${p.oficial ? `Folha oficial: ${esc(moeda(p.oficial.liquidoCentavos))}` : "Folha oficial ainda não importada"}</p></article>
<article class="card card--sec"><h3>Vencimento</h3><p><span class="valor">${p.vencimento?.vencimentoLegal ? esc(dataBR(p.vencimento.vencimentoLegal)) : "—"}</span></p><p class="nota">${esc(p.vencimento?.memoria ?? "")}</p></article>
<article class="card card--sec"><h3>Empresa empregadora</h3>${empresaCelula(r.empresa)}</article>
</section>
${evol ? `<details open><summary>Evolução da remuneração no mês</summary><ul class="lista-simples">${evol}</ul></details>` : ""}
${tabela("Composição da previsão", ["Componente", "Natureza", "Valor", "Situação", "Memória / motivo"], comps, "Sem previsão.")}
<h3>Calendário individual</h3><ol class="cal-col" aria-label="Dias da competência">${cal}</ol>
${tabela("Contratos e histórico salarial", ["Vigência", "Cargo", "Salário", "Carga", "Fonte"], (r.contratos ?? []).map((k) => `<tr>${td("Vigência", `${esc(dataBR(k.vigenciaInicio))}${k.vigenciaFim ? ` a ${esc(dataBR(k.vigenciaFim))}` : " em diante"}`)}${td("Cargo", esc(k.cargo))}${td("Salário", dinheiro(k.salarioBaseCentavos, restrito))}${td("Carga", k.cargaMensalHoras ? `${esc(String(k.cargaMensalHoras))} h` : "—")}${td("Fonte", esc(k.fonte ?? ""), "esquerda")}</tr>`).join(""), "Sem contrato cadastrado.")}
${tabela("Lotação e centro de custo", ["Unidade", "Centro de custo", "Principal", "Vigência"], (r.lotacoes ?? []).map((l) => `<tr>${td("Unidade", esc(l.unidadeLotacaoNome ?? l.unidadeLotacaoId))}${td("Centro de custo", esc(l.centroCusto ?? "—"))}${td("Principal", l.principal ? "Sim" : `Não${l.percentualRateioBp != null ? ` (${pct(l.percentualRateioBp)})` : ""}`)}${td("Vigência", `${esc(dataBR(l.vigenciaInicio))}${l.vigenciaFim ? ` a ${esc(dataBR(l.vigenciaFim))}` : ""}`)}</tr>`).join(""), "Sem lotação.")}
${tabela("Jornadas e escalas", ["Vigência", "Horas por dia (dom→sáb)", "Escala"], (r.jornadas ?? []).map((j) => `<tr>${td("Vigência", `${esc(dataBR(j.vigenciaInicio))}${j.vigenciaFim ? ` a ${esc(dataBR(j.vigenciaFim))}` : ""}`)}${td("Horas", (j.minutosPorDiaSemana ?? []).map((m) => horas(m)).join(" · "))}${td("Escala", esc(j.escala ?? "—"))}</tr>`).join(""), "Sem jornada cadastrada.")}
<p class="nota">Ponto na competência: ${esc(String(r.ponto?.marcacoes ?? 0))} marcação(ões), ${esc(String(r.ponto?.ajustes ?? 0))} ajuste(s). ${(r.ponto?.consolidados ?? []).map((c) => `${esc(ORIGEM[c.origem] ?? c.origem)}: ${esc(hseg(c.totais?.trabalhadosSeg ?? 0))} trabalhadas, noturno ${esc(hseg(c.totais?.noturnosRelogioSeg))} relógio / ${esc(hseg(c.totais?.noturnosReduzidosSeg))} reduzidas`).join(" · ")}</p>
${tabela("Histórico mensal de remuneração", ["Competência", "Previsto (bruto)", "Previsto (líquido)", "Oficial (líquido)", "Estado"], (r.historicoMensal ?? []).map((h) => `<tr>${td("Competência", esc(nomeCompetencia(h.competencia)))}${td("Bruto", dinheiro(h.brutoPrevistoCentavos, restrito))}${td("Líquido", dinheiro(h.liquidoPrevistoCentavos, restrito))}${td("Oficial", h.oficialLiquidoCentavos != null ? valor(h.oficialLiquidoCentavos) : '<span class="nota">—</span>')}${td("Estado", esc(h.estado === "CONVERTIDA" ? "Virou conta a pagar" : h.estado === "PREVISTA" ? "Previsão" : h.estado))}</tr>`).join(""), "Nenhuma provisão gravada.")}
${tabela("Folhas originais e retificadas", ["Competência", "Origem", "Versão", "Estado", "Líquido"], (r.folhas ?? []).map((f) => `<tr>${td("Competência", esc(nomeCompetencia(f.competencia)))}${td("Origem", esc(ORIGEM[f.origem] ?? f.origem))}${td("Versão", `${esc(String(f.versaoFolha))}${f.retificada ? " (retificada)" : ""}`)}${td("Estado", selo(ESTADO_FOLHA[f.estado] ?? [f.estado, "neutro"]))}${td("Líquido", dinheiro(f.liquidoCentavos, restrito))}</tr>`).join(""), "Nenhuma folha com este colaborador.")}
${tabela("Benefícios e adiantamentos", ["Competência", "Tipo", "Valor", "Conta a pagar"], (r.beneficios ?? []).map((b) => `<tr>${td("Competência", esc(nomeCompetencia(b.competencia)))}${td("Tipo", esc(b.tipo))}${td("Valor", dinheiro(b.valorCentavos, restrito))}${td("Conta", b.obrigacaoId ? selo(["Vinculado", "ok"]) : "—")}</tr>`).join(""), "Nada registrado.")}
${tabela("Eventos", ["Evento", "Período", "Valor / horas", "Descrição", "Situação"], (r.eventos ?? []).map((e) => `<tr>${td("Evento", esc(TIPO_EVENTO[e.tipo] ?? e.tipo))}${td("Período", e.inicio ? `${esc(dataBR(e.inicio))}${e.fim ? ` a ${esc(dataBR(e.fim))}` : ""}` : esc(nomeCompetencia(e.competencia)))}${td("Valor / horas", e.segundos ? esc(hseg(e.segundos)) : e.valorCentavos !== undefined && (e.valorCentavos !== null || restrito) ? dinheiro(e.valorCentavos, restrito) : "—")}${td("Descrição", esc(e.descricao ?? ""), "esquerda")}${td("Situação", esc(e.situacao))}</tr>`).join(""), "Nenhum evento.")}
${tabela("Histórico de pagamentos", ["Data", "Competência", "Valor"], (r.pagamentos ?? []).map((g) => `<tr>${td("Data", esc(dataBR(g.data)))}${td("Competência", esc(g.competencia ? nomeCompetencia(g.competencia) : "—"))}${td("Valor", dinheiro(g.valorCentavos, restrito))}</tr>`).join(""), "Nenhum pagamento registrado pela folha.")}
${tabela("Divergências e regularizações", ["Competência", "Rubrica", "Origem", "Diferença", "Situação"], [...(r.divergencias ?? []).map((d) => `<tr>${td("Competência", esc(nomeCompetencia(d.competencia)))}${td("Rubrica", esc(d.rubrica))}${td("Origem", esc(d.origem === "AUDITORIA_DO_DOCUMENTO" ? "Auditoria do documento" : ORIGEM[d.origem] ?? d.origem))}${td("Diferença", d.diferencaMinutos != null ? `${esc(String(d.diferencaMinutos))} min` : dinheiro(d.diferencaCentavos, restrito))}${td("Situação", d.emRevisao ? selo(["Em revisão (sem correção automática)", "alerta"]) : d.justificativa ? esc(d.justificativa) : selo(["Sem justificativa", "alerta"]))}</tr>`), ...(r.regularizacoes ?? []).map((g) => `<tr>${td("Competência", esc(nomeCompetencia(g.competencia)))}${td("Rubrica", esc(g.rubrica))}${td("Origem", "Ajuste retroativo")}${td("Diferença", dinheiro(g.diferencaCentavos, restrito))}${td("Situação", esc(g.situacao))}</tr>`)].join(""), "Nada pendente.")}
${(r.vinculosInformados ?? []).length ? `<details><summary>Empresa empregadora — o que cada fonte informou (${r.vinculosInformados.length})</summary><ul class="mini">${r.vinculosInformados.map((x) => `<li>${esc(x.nome)} · ${cnpjFmt(x.cnpj)} · ${esc(FONTE_VINC[x.fonte] ?? x.fonte)} · ${esc(x.situacao)}${x.documentoReferencia ? ` · ${esc(x.documentoReferencia)}` : ""}</li>`).join("")}</ul></details>` : ""}`;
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

function painel(r, ctx) {
  const i = r.indicadores ?? {};
  const restrito = r.sensivelDisponivel === false;
  const ind = (titulo, x, extra = "") => `<article class="card card--sec"><h3>${esc(titulo)}</h3><p>${x?.valorCentavos === undefined ? "—" : dinheiro(x.valorCentavos, restrito)}</p><p class="nota">${selo(NATUREZA_IND[x?.natureza] ?? [x?.natureza ?? "—", "neutro"])} ${extra}</p></article>`;
  const cs = i.custoSobreFaturamento ?? {};
  const evol = (r.evolucao ?? []).map((e) => `<tr>${td("Competência", esc(nomeCompetencia(e.competencia)))}${td("Previsto", dinheiro(e.previstoCentavos, restrito))}${td("Oficial", e.oficialCentavos != null ? valor(e.oficialCentavos) : restrito ? valor(null) : '<span class="nota">—</span>')}${td("Custo da empresa", e.custoEmpresaCentavos != null ? valor(e.custoEmpresaCentavos) : restrito ? valor(null) : '<span class="nota">—</span>')}${td("Colaboradores", esc(String(e.colaboradores)))}</tr>`).join("");
  const rank = (r.rankingHorasExtras ?? []).map((x, k) => `<li><span>${k + 1}. ${esc(x.nome)} · ${esc(hseg(x.segundos))}</span>${dinheiro(x.valorCentavos, restrito)}</li>`).join("");
  const des = (r.desembolsoPrevisto ?? []).map((d) => `<li><span>${esc(dataBR(d.data))} · ${esc(String(d.colaboradores))} colaborador(es)${d.parcial ? " · parcial" : ""}</span>${dinheiro(d.liquidoPrevistoCentavos, restrito)}</li>`).join("");
  const dv = r.divergenciasPendentes ?? {};
  return `<section class="grade-cards" aria-label="Indicadores de pessoal">
${ind("Folha contratual", i.folhaContratual, "salários vigentes")}${ind("Folha prevista", i.folhaPrevista, `${esc(String(i.folhaPrevista?.parciais ?? 0))} parcial(is)`)}${ind("Folha oficial", i.folhaOficial, i.folhaOficial?.estado ? esc(ESTADO_FOLHA[i.folhaOficial.estado]?.[0] ?? i.folhaOficial.estado) : "")}
<article class="card card--sec"><h3>Horas extras</h3><p><span class="valor">${esc(hseg(i.horasExtras?.segundos ?? 0))}</span></p><p class="nota">${selo(NATUREZA_IND.APURADO)}</p></article>
${ind("Custo das horas extras", i.custoHorasExtras)}${ind("Adicional noturno", i.adicionalNoturno)}${ind("Benefícios", i.beneficios)}${ind("Encargos patronais", i.encargosPatronais)}${ind("Custo total de pessoal", i.custoTotalPessoal)}
<article class="card card--sec"><h3>Pessoal sobre faturamento</h3><p><span class="valor">${cs.pontosBase != null ? esc(pct(cs.pontosBase)) : "—"}</span></p><p class="nota">${selo(NATUREZA_IND[cs.natureza] ?? [cs.natureza ?? "—", "neutro"])} ${cs.motivo === "SEM_FATURAMENTO" ? "sem faturamento apurado na competência" : cs.motivo === "RESTRITO" ? "restrito ao seu perfil" : ""}</p></article>
</section>
<div class="aviso ${Object.values(dv).some((x) => x > 0) ? "aviso--alerta" : "aviso--info"}"><p>Divergências pendentes</p><ul class="mini"><li>Folha: ${esc(String(dv.folha ?? 0))} sem justificativa</li><li>Auditoria do documento (referência × valor): ${esc(String(dv.auditoriaDoDocumento ?? 0))} em revisão</li><li>Empresa empregadora: ${esc(String(dv.empresaNaoConfirmada ?? 0))} a confirmar, ${esc(String(dv.empresaEmpregadora ?? 0))} com fontes divergentes</li><li>Sem salário cadastrado: ${esc(String(dv.semSalario ?? 0))}</li></ul></div>
<div class="grade-2">
<section class="card"><h3>Ranking de horas extras</h3>${rank ? `<ol class="lista-simples">${rank}</ol>` : '<p class="nota">Sem horas extras apuradas.</p>'}</section>
<section class="card"><h3>Desembolso salarial previsto</h3>${des ? `<ul class="lista-simples">${des}</ul>` : '<p class="nota">Sem vencimentos previstos.</p>'}</section>
</div>
<div class="tabela-rolagem"><table class="tabela"><caption>Evolução mensal (estimado × realizado)</caption><thead><tr><th>Competência</th><th>Previsto</th><th>Oficial</th><th>Custo da empresa</th><th>Colaboradores</th></tr></thead><tbody>${evol}</tbody></table></div>`;
}

/** Tela #/colaboradores. `dados` = resposta da seção; `listaBase` = lista de colaboradores (para os filtros), quando já carregada. */
export function colaboradores(dados, f = {}, ctx = {}) {
  const secao = ENDPOINT_COLABORADORES[f.secao] ? f.secao : SECAO_PADRAO_COLABORADORES;
  if (dados?.desligado) return `${cabecalho(secao, ctx)}<p class="aviso aviso--info">${esc(dados.motivo)}</p>${["gestao", "painel", "fechamento", "perfil"].includes(secao) ? '<p><button type="button" class="botao" data-secao-colab="visao-geral">Abrir a Visão Geral</button></p>' : ""}`;
  const sensivel = (ctx.permissoes ?? []).includes("financeiro_v2.colaboradores_sensivel");
  if (!(ctx.permissoes ?? []).includes("financeiro_v2.colaboradores_ver")) return `${cabecalho(secao, ctx)}<p class="aviso aviso--alerta">Seu perfil não tem acesso a Colaboradores. Peça a permissão “Colaboradores — ver” ao administrador financeiro.</p>`;
  const corpo = { gestao, perfil, fechamento, painel, "visao-geral": visaoGeral, cadastro, ponto, adicionais, folha, beneficios, integracoes }[secao](dados ?? {}, ctx);
  const base = ctx.listaBase?.length ? ctx.listaBase : (dados?.colaboradores ?? []).map((c) => (c.id ? c : { id: c.colaboradorId, nome: c.nome, lotacao: c.unidade ? { unidadeLotacaoId: c.unidade.id, unidadeLotacaoNome: c.unidade.nome } : null }));
  return `${cabecalho(secao, { ...ctx, sensivelDisponivel: sensivel })}${secao === "perfil" ? "" : filtros(f, ctx, base, secao)}<section class="colaboradores-corpo">${corpo}</section>`;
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
