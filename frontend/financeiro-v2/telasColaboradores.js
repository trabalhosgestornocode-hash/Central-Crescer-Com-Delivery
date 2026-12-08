// 07/12 — COLABORADORES (Financeiro 3.0, migração 0040). Funções PURAS: dados da consulta → HTML escapado.
// Nada é calculado aqui: horas, divergências, estados e prévias chegam prontos do backend. Salários, CPF e valores por colaborador
// só aparecem pela leitura SENSÍVEL (ação própria + motivo + registro da consulta); sem ela, a tela mostra "•••".
import { competencia as nomeCompetencia, dataBR, esc, moeda } from "./formatar.js";

export const SECOES_COLABORADORES = Object.freeze([
  ["visao-geral", "Visão Geral"], ["cadastro", "Cadastro de Colaboradores"], ["ponto", "Ponto Eletrônico"], ["adicionais", "Adicionais e Horas Extras"],
  ["folha", "Folha de Pagamento"], ["beneficios", "Benefícios"], ["integracoes", "Integrações"],
]);
/** Seção → endpoint de consulta (relativo a /api/fv2). */
export const ENDPOINT_COLABORADORES = Object.freeze({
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
const horas = (min) => (min === null || min === undefined ? "—" : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`);
const selo = ([rotulo, tom]) => `<span class="selo selo--${tom}">${esc(rotulo)}</span>`;
const chaveNova = (p) => `${p}-${Date.now().toString(36)}`;
const campo = (rotulo, nome, { tipo = "text", obrigatorio = false, extra = "" } = {}) => `<label>${esc(rotulo)} <input type="${tipo}" name="${esc(nome)}"${obrigatorio ? " required" : ""} ${extra}></label>`;
const oculto = (nome, v) => `<input type="hidden" name="${esc(nome)}" value="${esc(v ?? "")}">`;
const formAcao = ({ url, titulo, campos, aviso, rotulo }) => `<details class="card card--recolhivel"><summary><h3>${esc(titulo)}</h3></summary>
<form class="acao" data-acao="${esc(url)}" data-recarregar="lista">${campos}
<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> ${esc(aviso)}</label>
<button type="submit" class="botao botao--primario">${esc(rotulo)}</button><p class="resultado-acao" role="status" aria-live="polite"></p></form></details>`;

/** Barra de filtros (empresa = unidade da sessão; unidade de lotação, colaborador, busca). A competência é a do cabeçalho. */
function filtros(f, ctx, colaboradores = []) {
  const opcoes = (lista, atual) => lista.map(([v, t]) => `<option value="${esc(v)}"${v === (atual ?? "") ? " selected" : ""}>${esc(t)}</option>`).join("");
  const unidades = [...new Map(colaboradores.flatMap((c) => [c.lotacao, ...(c.outrasLotacoes ?? [])]).filter(Boolean).map((l) => [l.unidadeLotacaoId, l.unidadeLotacaoNome ?? l.unidadeLotacaoId])).entries()];
  return `<form class="filtros" data-filtro-local="colaboradores" aria-label="Filtros de Colaboradores">
<p class="nota">Empresa empregadora: <strong>${esc(ctx.unidadeNome ?? "—")}</strong> · competência <strong>${esc(nomeCompetencia(ctx.competencia))}</strong></p>
<label>Unidade de lotação <select name="unidade"><option value="">Todas</option>${opcoes(unidades, f.unidade)}</select></label>
<label>Colaborador <select name="colaborador"><option value="">Todos</option>${opcoes(colaboradores.map((c) => [c.id, c.nome]), f.colaborador)}</select></label>
<label>Busca <input type="search" name="busca" value="${esc(f.busca ?? "")}" maxlength="80"></label>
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

function folha(r, ctx) {
  const blocos = (r.folhas ?? []).map((f) => {
    const div = (f.divergencias ?? []).map((d) => `<tr>${td("Rubrica", esc(d.rubrica))}${td("Origem", esc(ORIGEM[d.origem] ?? d.origem))}${td("Referência", esc(ORIGEM[d.referencia] ?? d.referencia))}${td("Diferença", d.diferencaCentavos == null ? (d.diferencaMinutos == null ? "—" : `${d.diferencaMinutos > 0 ? "+" : ""}${esc(String(d.diferencaMinutos))} min`) : valor(d.diferencaCentavos))}${td("Justificativa", d.justificativa ? esc(d.justificativa) : (pode(ctx, "colaboradores_conferir") && ["DIVERGENTE", "PENDENTE_CONFERENCIA"].includes(f.estado) ? `<form class="acao acao--linha" data-acao="/colaboradores/folha/justificar" data-recarregar="lista">${oculto("folha", f.id)}${oculto("chave", d.chave)}<input name="justificativa" required aria-label="Justificativa" maxlength="500"><label class="caixa-marcar"><input type="checkbox" name="confirmar" required> confirmo</label><button class="botao" type="submit">Justificar</button><p class="resultado-acao" role="status" aria-live="polite"></p></form>` : '<span class="selo selo--alerta">Sem justificativa</span>'), "esquerda")}</tr>`).join("");
    const t = f.totais;
    const aprovar = pode(ctx, "colaboradores_aprovar_folha") && f.estado === "CONFERIDA" ? `<form class="acao" data-acao="/colaboradores/folha/aprovar" data-recarregar="lista">${oculto("folha", f.id)}<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> Aprovo esta versão (quem importou não pode aprovar).</label><button class="botao botao--primario" type="submit">Aprovar folha</button><p class="resultado-acao" role="status" aria-live="polite"></p></form>` : "";
    const previa = pode(ctx, "colaboradores_aprovar_folha") && f.estado === "APROVADA" ? `<form class="acao" data-acao="/colaboradores/folha/previa-obrigacoes">${oculto("folha", f.id)}<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> Gerar só a prévia (nenhuma conta é criada nesta fase).</label><button class="botao" type="submit">Prévia de obrigações</button><p class="resultado-acao" role="status" aria-live="polite"></p></form>` : "";
    return `<article class="card"><h3>${esc(ORIGEM[f.origem] ?? f.origem)} · versão ${esc(String(f.versaoFolha))} ${selo(ESTADO_FOLHA[f.estado] ?? [f.estado, "neutro"])}</h3>
<p class="nota">${esc(String(f.colaboradores))} colaborador(es)${f.arquivoNome ? ` · arquivo ${esc(f.arquivoNome)}` : ""}${f.diferencasDaVersaoAnterior ? ` · ${esc(String(f.diferencasDaVersaoAnterior))} diferença(s) da versão anterior` : ""}</p>
<dl class="cb-dc"><dt>Proventos</dt><dd>${valor(t?.proventosCentavos)}</dd><dt>Descontos do empregado</dt><dd>${valor(t?.descontosCentavos)}</dd><dt>Líquido</dt><dd>${valor(t?.liquidoCentavos)}</dd><dt>Encargos patronais (custo da empresa)</dt><dd>${valor(t?.encargosCentavos)}</dd><dt>Custo total</dt><dd>${valor(t?.custoEmpresaCentavos)}</dd></dl>
${div ? `<div class="tabela-rolagem"><table class="tabela"><caption>Divergências</caption><thead><tr><th>Rubrica</th><th>Origem</th><th>Referência</th><th>Diferença</th><th>Justificativa</th></tr></thead><tbody>${div}</tbody></table></div>` : ""}${aprovar}${previa}</article>`;
  }).join("");
  const retro = (r.ajustesRetroativos ?? []).map((a) => `<li>${esc(a.rubrica)} · ${valor(a.diferencaCentavos)} · ${esc(a.situacao)}</li>`).join("");
  const conferir = pode(ctx, "colaboradores_conferir") ? [
    formAcao({ url: "/colaboradores/folha/importar", titulo: "Importar folha (oficial ou verbas do DP)", rotulo: "Importar", aviso: "Mesmo conteúdo não cria versão nova; folha aprovada exige justificativa.",
      campos: `${oculto("competencia", ctx.competencia)}<label>Origem <select name="origem"><option value="FOLHA_OFICIAL">Folha oficial</option><option value="DP">Verbas informadas pelo DP</option></select></label><label>Itens (uma linha por item: id do colaborador;RUBRICA;PROVENTO|DESCONTO|ENCARGO_PATRONAL;valor) <textarea name="itensCsv" rows="6" required></textarea></label>${campo("Nome do arquivo de origem", "arquivoNome")}${campo("Justificativa (obrigatória se a folha já foi aprovada)", "justificativa")}` }),
    formAcao({ url: "/colaboradores/folha/conferir", titulo: "Conferir folha com as fontes", rotulo: "Conferir", aviso: "Compara marcações, ponto, DP, folha oficial e o já lançado no Financeiro.", campos: oculto("competencia", ctx.competencia) }),
  ].join("") : "";
  return `${blocos || '<p class="nota">Nenhuma folha importada nesta competência.</p>'}${retro ? `<h3>Ajustes retroativos</h3><ul class="mini">${retro}</ul>` : ""}${conferir}`;
}

function beneficios(r, ctx) {
  const linhas = (r.beneficios ?? []).map((b) => `<tr>${td("Colaborador", esc(b.nome), "esquerda")}${td("Tipo", esc(b.tipo))}${td("Valor", valor(b.valorCentavos))}${td("Conta a pagar", b.obrigacaoId ? selo(["Vinculado a conta existente", "ok"]) : selo(["Sem conta", "neutro"]))}</tr>`).join("");
  const form = pode(ctx, "colaboradores_gerir") ? formAcao({ url: "/colaboradores/beneficio", titulo: "Registrar benefício ou adiantamento", rotulo: "Registrar", aviso: "Se o VR/VT já foi lançado em Contas a Pagar, informe o id da conta: ela é só vinculada, nunca duplicada.",
    campos: `${oculto("competencia", ctx.competencia)}${campo("Id do colaborador", "colaborador", { obrigatorio: true })}<label>Tipo <select name="tipo">${["VR", "VA", "VT", "ADIANTAMENTO", "PLANO_SAUDE", "OUTRO"].map((t) => `<option>${t}</option>`).join("")}</select></label>${campo("Valor (R$)", "valor", { obrigatorio: true, extra: 'inputmode="decimal"' })}${campo("Id da conta a pagar já lançada (opcional)", "obrigacao")}` }) : "";
  return `<div class="tabela-rolagem"><table class="tabela"><caption>Benefícios e adiantamentos da competência</caption><thead><tr><th>Colaborador</th><th>Tipo</th><th>Valor</th><th>Conta a pagar</th></tr></thead><tbody>${linhas || '<tr><td colspan="4">Nada registrado.</td></tr>'}</tbody></table></div>${form}`;
}

function integracoes(r, ctx) {
  const syncs = (r.sincronizacoes ?? []).map((s) => `<tr>${td("Quando", esc(dataBR(s.criadoEm)))}${td("Fornecedor", esc(s.fornecedor))}${td("Modo", esc(s.modo))}${td("Período", `${esc(dataBR(s.inicio))} a ${esc(dataBR(s.fim))}`)}${td("Situação", esc(s.situacao))}${td("Resumo", s.falha ? esc(s.falha.mensagem) : `${esc(String(s.resumo?.novas ?? 0))} novas · ${esc(String(s.resumo?.revisadas ?? 0))} revisadas · ${esc(String(s.resumo?.removidas ?? 0))} removidas · ${esc(String((s.erros ?? []).length))} erro(s)`, "esquerda")}</tr>`).join("");
  const sinc = pode(ctx, "colaboradores_conferir") ? formAcao({ url: "/colaboradores/sincronizar", titulo: "Sincronizar ponto agora", rotulo: "Sincronizar", aviso: "Lê o sistema de ponto e grava só marcações (idempotente).",
    campos: `${campo("De", "inicio", { tipo: "date", obrigatorio: true })}${campo("Até", "fim", { tipo: "date", obrigatorio: true })}<label>Modo <select name="modo"><option value="MANUAL">Manual (período inteiro)</option><option value="INCREMENTAL">Incremental (desde a última)</option></select></label>${oculto("chave", chaveNova("sync"))}` }) : "";
  return `<article class="card"><h3>Sistema de ponto eletrônico</h3>
<p>${r.conector?.habilitado ? selo(["Conexão ligada", "ok"]) : selo(["Conexão desligada", "neutro"])} ${r.conector?.fornecedor ? `fornecedor ${esc(r.conector.fornecedor)}` : "nenhum adaptador de fornecedor instalado"}</p>
<p class="nota">Contrato interno ${esc(r.versaoContrato ?? "—")} · ${esc(String(r.identificadoresDoPonto ?? 0))} colaborador(es) vinculados ao id do ponto. Aguardando a documentação da API do fornecedor; nenhuma credencial fica no navegador.</p></article>
<div class="tabela-rolagem"><table class="tabela"><caption>Sincronizações</caption><thead><tr><th>Quando</th><th>Fornecedor</th><th>Modo</th><th>Período</th><th>Situação</th><th>Resumo</th></tr></thead><tbody>${syncs || '<tr><td colspan="6">Nenhuma sincronização.</td></tr>'}</tbody></table></div>${sinc}`;
}

/** Tela #/colaboradores. `dados` = resposta da seção; `listaBase` = lista de colaboradores (para os filtros), quando já carregada. */
export function colaboradores(dados, f = {}, ctx = {}) {
  const secao = ENDPOINT_COLABORADORES[f.secao] ? f.secao : "visao-geral";
  if (dados?.desligado) return `${cabecalho(secao, ctx)}<p class="aviso aviso--info">${esc(dados.motivo)}</p>`;
  const sensivel = (ctx.permissoes ?? []).includes("financeiro_v2.colaboradores_sensivel");
  if (!(ctx.permissoes ?? []).includes("financeiro_v2.colaboradores_ver")) return `${cabecalho(secao, ctx)}<p class="aviso aviso--alerta">Seu perfil não tem acesso a Colaboradores. Peça a permissão “Colaboradores — ver” ao administrador financeiro.</p>`;
  const corpo = { "visao-geral": visaoGeral, cadastro, ponto, adicionais, folha, beneficios, integracoes }[secao](dados ?? {}, ctx);
  return `${cabecalho(secao, { ...ctx, sensivelDisponivel: sensivel })}${filtros(f, ctx, ctx.listaBase ?? dados?.colaboradores ?? [])}<section class="colaboradores-corpo">${corpo}</section>`;
}
