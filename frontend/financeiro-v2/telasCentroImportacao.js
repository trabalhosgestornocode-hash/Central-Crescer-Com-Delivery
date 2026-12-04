// Centro de Importação compartilhado — APRESENTAÇÃO (30/11/2026). Mesmo componente nas quatro fontes (SAIPOS, SWF, iFood, 99Food).
// Só desenha o estado da fila que a lógica (importacaoLote.js) e o controlador (centroImportacao.js) mantêm; nenhum valor é calculado aqui.
import { dataBR, esc, moeda } from "./formatar.js";
import { previaIncremental } from "./telasCaixaFisico.js";
import { ETAPA, ROTULO_ETAPA, APLICACAO_PROPRIA, consolidarPrevias, duracao, ehFinal, progressoDoItem, validarItem } from "./importacaoLote.js";

const NOME = Object.freeze({ SAIPOS: "SAIPOS", SWF: "SWF", IFOOD: "iFood", NOVENTA_E_NOVE_FOOD: "99Food" });
const ACEITA = Object.freeze({ SAIPOS: ".xlsx,.pdf,.csv", SWF: ".xlsx", IFOOD: ".xlsx,.pdf,.csv", NOVENTA_E_NOVE_FOOD: ".xlsx,.zip" });
const CLASSE = Object.freeze({ PREVIA: "info", REJEITADO: "erro", ERRO: "erro", CONFIRMADO: "ok", CONCLUIDO: "ok", CONCLUIDO_COM_FALHAS: "alerta", INCOMPLETO: "alerta", PENDENTE_DE_DECISAO: "alerta", ESCOLHIDO: "neutro" });
const selo = (rotulo, classe) => `<span class="selo selo--${classe}">${esc(rotulo)}</span>`;
const kb = (n) => (n ? `${Math.max(1, Math.round(n / 1024))} KB` : "—");

/** Casca do centro: zona de soltar + fila + consolidado + ações. O controlador preenche a fila. */
export function casca(d) {
  const nome = NOME[d.canal] ?? d.canal;
  return `<section class="card centro-imp" data-centro-importacao="${esc(d.canal)}" aria-labelledby="t-centro-${esc(d.canal)}">
<div class="card-topo"><h3 id="t-centro-${esc(d.canal)}">Centro de Importação — ${esc(nome)}</h3><span class="nota">Unidade: <strong>${esc(d.unidade?.nome ?? "—")}</strong></span></div>
<p class="nota">Arraste um ou vários relatórios. O nome do arquivo só <strong>sugere</strong> o tipo e o período; o servidor confere o layout na prévia e nada entra no Financeiro antes da sua confirmação.</p>
<div class="centro-zona" data-zona tabindex="0" role="button" aria-label="Soltar arquivos aqui ou escolher no computador">
  <strong>Solte os arquivos aqui</strong><span class="nota">ou</span>
  <label class="botao botao--primario centro-escolher">Escolher arquivos<input type="file" multiple accept="${ACEITA[d.canal] ?? ""}" data-arquivos class="sr"></label>
  <span class="nota">Aceita ${esc((ACEITA[d.canal] ?? "").replaceAll(",", ", "))} · até 5 MiB cada</span>
</div>
<div data-retomada></div>
<div data-fila></div>
<div data-consolidado></div>
<div data-acoes></div>
<p class="resultado-acao" role="status" aria-live="polite" data-resultado></p>
<p class="nota">Cada arquivo é lido e descartado: ficam só a impressão digital e as linhas extraídas. Se a página for recarregada, as importações já enviadas continuam no servidor e você retoma de onde parou.</p>
</section>`;
}

function celulaTipo(it, formatos, travado) {
  const aceitos = formatos.filter((f) => f.aceitaArquivo && f.disponivel !== false);
  const opcoes = `<option value="">Escolher…</option>${aceitos.map((f) => `<option value="${esc(f.tipoRelatorio)}"${f.tipoRelatorio === it.tipoRelatorio ? " selected" : ""}>${esc(f.nome)}</option>`).join("")}`;
  const conf = it.confianca === "PELO_NOME" ? selo("Sugerido pelo nome", "info") : it.confianca === "UNICA_OPCAO" ? "" : it.confianca === "RETOMADO" ? "" : it.tipoRelatorio ? "" : selo("Escolha o tipo", "alerta");
  return `<select data-campo="tipoRelatorio" aria-label="Tipo de relatório de ${esc(it.nome)}"${travado ? " disabled" : ""}>${opcoes}</select> ${conf}`;
}
function celulaPeriodo(it, travado) {
  return `<span class="centro-periodo"><input type="date" data-campo="periodoInicio" value="${esc(it.periodoInicio ?? "")}" aria-label="Início do período de ${esc(it.nome)}"${travado ? " disabled" : ""}> a <input type="date" data-campo="periodoFim" value="${esc(it.periodoFim ?? "")}" aria-label="Fim do período de ${esc(it.nome)}"${travado ? " disabled" : ""}></span>${it.periodoSugerido ? ` ${selo("Período do nome", "info")}` : ""}`;
}
function celulaSituacao(it, resultado) {
  const barra = (() => {
    if (![ETAPA.APLICANDO, ETAPA.GERANDO].includes(it.etapa) && ![ETAPA.CONCLUIDO, ETAPA.CONCLUIDO_COM_FALHAS, ETAPA.INCOMPLETO].includes(it.etapa)) return "";
    const p = progressoDoItem(it);
    return `<div class="centro-prog" role="progressbar" aria-label="Aplicação de ${esc(it.nome)}"${p === null ? "" : ` aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p}"`}><span class="centro-prog-barra${p === null ? " centro-prog-barra--indef" : ""}" data-peso="${p === null ? 100 : Math.max(p, 1)}"></span><span class="centro-prog-resto" data-peso="${p === null ? 0 : 100 - p}"></span></div><span class="nota">${it.aplicadas} aplicada(s)${it.restantes === null ? "" : ` · ${it.restantes} restante(s)`}${it.falhas.length ? ` · ${it.falhas.length} falha(s)` : ""}</span>`;
  })();
  const res = resultado && resultado.importacaoId === it.importacaoId ? `<br><span class="nota">Aplicado ao Financeiro: <strong>${esc(moeda(resultado.aplicadasCentavos))}</strong>${resultado.pendentes ? ` · ${resultado.pendentes} proposta(s) ainda não aplicada(s)` : ""}</span>` : "";
  return `${selo(ROTULO_ETAPA[it.etapa] ?? it.etapa, CLASSE[it.etapa] ?? "info")}${barra}${it.mensagem ? `<span class="nota">${esc(it.mensagem)}</span>` : ""}${res}`;
}
function celulaPrevia(it) {
  const p = it.previa;
  if (!p) return it.retomado ? '<span class="nota">Prévia já gerada no servidor</span>' : "—";
  const c = p.contagens ?? {};
  // Alterado só conta à parte quando a fonte aplica alterações sozinha; senão é o mesmo conjunto dos conflitos (não somar duas vezes).
  const alterados = p.incremental?.aplicaModificados && p.incremental?.contagens?.modificados ? `, ${p.incremental.contagens.modificados} alterado(s)` : "";
  return `<span class="nota">${c.registros ?? 0} registro(s): ${c.novos ?? 0} novo(s), ${c.jaImportados ?? 0} já importado(s)${c.conflitos ? `, ${conflitosPorNatureza(c)}` : ""}${p.totalErros ? `, <strong>${p.totalErros} erro(s)</strong>` : ""}${p.totalDivergencias ? `, ${p.totalDivergencias} divergência(s)` : ""}${alterados}</span>${mudancasDeDia(p.incremental?.mudancasDeDia)}${p.incremental ? `<details class="centro-incremental"><summary>O que esta importação muda</summary>${previaIncremental(p.incremental)}</details>` : ""}${p.sugestaoDePeriodo76 ? periodoSugerido76(p.sugestaoDePeriodo76) : ""}`;
}
/** Conflitos (já gravados com conteúdo diferente, que NÃO são regravados) separados pelo que de fato muda. */
export function conflitosPorNatureza(c) {
  const n = c.conflitosPorNatureza ?? {};
  const tecnicos = c.conflitosTecnicos ?? 0;
  const reais = [["DATA_OPERACIONAL", "mudam o dia"], ["COMPETENCIA", "mudam o mês"], ["VALOR", "mudam o valor"], ["CLASSIFICACAO", "mudam a classificação"], ["REPASSE", "mudam o repasse"], ["OUTROS_CAMPOS", "mudam outros campos"]]
    .filter(([k]) => n[k]).map(([k, t]) => `<strong>${n[k]} ${t}</strong>`);
  if (!reais.length && tecnicos === c.conflitos) return `${c.conflitos} já existente(s) só com anotação técnica (fuso), sem efeito financeiro: não são regravados`;
  return `${c.conflitos} já existente(s) com diferença${tecnicos ? ` (${tecnicos} só técnica)` : ""}${reais.length ? `: ${reais.join(", ")}` : ""}`;
}
function mudancasDeDia(lista) {
  if (!lista?.length) return "";
  return `<details class="centro-incremental"><summary>${lista.length} registro(s) mudam de dia${lista.some((m) => m.mudaCompetencia) ? " — alguns de mês" : ""} (não aplicados)</summary><ul>${lista.slice(0, 50).map((m) => `<li>Linha ${m.linha}: ${esc(dataBR(m.antes))} → ${esc(dataBR(m.depois))}${m.mudaCompetencia ? " <strong>(muda a competência)</strong>" : ""} · ${esc(moeda(m.valorCentavos))}</li>`).join("")}</ul><p class="nota">A versão gravada continua valendo. Corrigir o dia de registros já importados exige enviar a versão corrigida (substituição autorizada).</p></details>`;
}
/** 76 do SWF: o arquivo não imprime o período. Só mostra a sugestão do servidor; quem confirma é a pessoa (nada é trocado aqui). */
export function periodoSugerido76(s) {
  const per = (x) => `${dataBR(x.inicio)} a ${dataBR(x.fim)}`;
  const igual = s.declaradoIgualAoSugerido === true;
  const cls = s.periodo ? (igual ? "ok" : "alerta") : "info";
  const cand = s.candidatas?.length > 1 ? `<br>Candidatas: ${s.candidatas.map(per).map(esc).join("; ")}` : "";
  const aviso = s.periodo && !igual ? `<br><strong>O período informado (${esc(per(s.declarado))}) é diferente do sugerido.</strong> Confira antes de confirmar.` : "";
  return `<p class="nota periodo-76 periodo-76--${cls}" role="note">${esc(s.mensagem)}${cand}${aviso}</p>`;
}

/** Fila de arquivos (tabela em cartões no celular). */
export function fila(itens, { dados, competencia, resultados = {} }) {
  if (!itens.length) return "";
  const formatos = dados.formatos ?? [], historico = dados.historico ?? [];
  const substituiveis = (it) => historico.filter((h) => h.tipoRelatorio === it.tipoRelatorio && ["IMPORTADO", "IMPORTADO_COM_PENDENCIAS"].includes(h.estado));
  const linhas = itens.map((it) => {
    const travado = it.etapa !== ETAPA.ESCOLHIDO;
    const v = it.etapa === ETAPA.ESCOLHIDO ? validarItem(it, { competencia, formatos, historico, fila: itens }) : { erros: [], avisos: [] };
    const subs = it.etapa === ETAPA.ESCOLHIDO && substituiveis(it).length ? `<label class="centro-subs">Corrige outra importação? <select data-campo="substitui"><option value="">Não: relatório novo ou complementar</option>${substituiveis(it).map((h) => `<option value="${esc(h.id)}"${h.id === it.substitui ? " selected" : ""}>Substitui ${esc(dataBR(h.periodoInicio))} a ${esc(dataBR(h.periodoFim))}</option>`).join("")}</select></label>` : "";
    const msgs = [...v.erros.map((e) => `<li class="centro-erro">${esc(e)}</li>`), ...v.avisos.map((a) => `<li class="centro-aviso">${esc(a)}</li>`)].join("");
    const acoes = [
      it.etapa === ETAPA.ESCOLHIDO ? `<button type="button" class="botao-link" data-remover="${esc(it.id)}">Remover</button>` : "",
      it.importacaoId ? `<button type="button" class="botao-link" data-detalhe="documento:${esc(it.importacaoId)}">Ver prévia completa</button>` : "",
      it.etapa === ETAPA.PENDENTE_DE_DECISAO && it.importacaoId ? `<button type="button" class="botao-link" data-detalhe="${esc(APLICACAO_PROPRIA[it.tipoRelatorio] ?? "documento")}:${esc(it.importacaoId)}">Abrir conferência e aplicar</button>` : "",
      [ETAPA.ERRO].includes(it.etapa) && it.importacaoId ? `<button type="button" class="botao-link" data-retomar-item="${esc(it.id)}">Tentar de novo</button>` : "",
    ].join("");
    return `<tr data-item="${esc(it.id)}"><td data-rotulo="Arquivo" class="esquerda"><span class="cel"><strong>${esc(it.nome)}</strong><br><span class="nota">${kb(it.tamanho)}</span></span></td>
<td data-rotulo="Relatório" class="esquerda"><span class="cel">${celulaTipo(it, formatos, travado)}${subs}</span></td>
<td data-rotulo="Período" class="esquerda"><span class="cel">${celulaPeriodo(it, travado)}</span></td>
<td data-rotulo="Situação" class="esquerda"><span class="cel">${celulaSituacao(it, resultados[it.importacaoId])}${celulaPrevia(it) === "—" ? "" : `<br>${celulaPrevia(it)}`}${msgs ? `<ul class="centro-msgs">${msgs}</ul>` : ""}</span></td>
<td data-rotulo="Ações" class="esquerda"><span class="cel">${acoes}</span></td></tr>`;
  }).join("");
  return `<div class="tabela-rolavel"><table class="tabela tabela--cartoes tabela--analitica"><caption class="sr">Fila de importação</caption><thead><tr><th scope="col" class="esquerda">Arquivo</th><th scope="col" class="esquerda">Relatório</th><th scope="col" class="esquerda">Período</th><th scope="col" class="esquerda">Situação</th><th scope="col"><span class="sr">Ações</span></th></tr></thead><tbody>${linhas}</tbody></table></div>`;
}

/** Consolidado das prévias (só contagens do servidor). */
export function consolidado(itens) {
  const c = consolidarPrevias(itens);
  if (!c.comPrevia) return "";
  return `<section class="centro-cons" aria-label="Prévia consolidada"><h4>Prévia consolidada</h4><dl class="ficha ficha--compacta">
<dt>Arquivos</dt><dd>${c.comPrevia} de ${c.arquivos} com prévia${c.recusados ? ` · ${c.recusados} recusado(s)` : ""}</dd>
<dt>Registros lidos</dt><dd>${c.registros} (${c.novos} novo(s), ${c.jaImportados} já importado(s))</dd>
<dt>Conflitos com o que já entrou</dt><dd>${c.conflitos}${c.conflitosTecnicos ? ` <span class="nota">(${c.conflitosTecnicos} só anotação técnica, sem efeito)</span>` : ""}${c.mudamDeDia ? ` <strong>· ${c.mudamDeDia} mudam de dia</strong>` : ""}</dd><dt>Erros</dt><dd>${c.erros}</dd><dt>Divergências</dt><dd>${c.divergencias}</dd></dl>
<p class="nota">Valores em R$ ficam em cada arquivo (“Ver prévia completa”): o consolidado só soma contagens de linhas.</p></section>`;
}

/** Ações da fila conforme o estado: enviar → confirmar → aplicar. Cada passo é um clique do usuário. */
export function acoes(itens, { dados, competencia, executando, tempo = null }) {
  const pode = dados.acoes?.importar;
  const novos = itens.filter((i) => i.etapa === ETAPA.ESCOLHIDO);
  const validos = novos.filter((i) => validarItem(i, { competencia, formatos: dados.formatos ?? [], historico: dados.historico ?? [], fila: itens }).pronto);
  const c = consolidarPrevias(itens);
  const paraConfirmar = itens.filter((i) => i.etapa === ETAPA.PREVIA && i.importacaoId && !(i.previa?.totalErros > 0));
  const comPendencia = paraConfirmar.some((i) => (i.previa?.totalDivergencias ?? 0) > 0 || (i.previa?.contagens?.conflitos ?? 0) > 0);
  const paraAplicar = itens.filter((i) => (i.etapa === ETAPA.CONFIRMADO || i.etapa === ETAPA.INCOMPLETO) && !APLICACAO_PROPRIA[i.tipoRelatorio]);
  const partes = [];
  if (novos.length) partes.push(`<button type="button" class="botao botao--primario" data-enviar-fila${executando || !pode || !validos.length ? " disabled" : ""}>Enviar e gerar prévia${validos.length ? ` (${validos.length})` : ""}</button>`);
  if (paraConfirmar.length) {
    partes.push(`<fieldset class="centro-confirmar"><legend>Confirmar ${paraConfirmar.length} importação(ões) com prévia sem erros</legend>
<label class="caixa-marcar"><input type="checkbox" data-confirmo> Conferi as prévias. Confirmo que são os arquivos originais, do período informado, para esta unidade.</label>
${comPendencia ? '<label class="caixa-marcar"><input type="checkbox" data-aceito-pendencias> Há divergências ou conflitos nas prévias: aceito importar assim mesmo (nada aceito é apagado; fica no histórico).</label><label class="campo--largo">Justificativa <input type="text" data-justificativa maxlength="500" placeholder="Por que importar com divergência"></label>' : ""}
<button type="button" class="botao botao--primario" data-confirmar-fila disabled>Confirmar importação${paraConfirmar.length > 1 ? "s" : ""}</button></fieldset>`);
  }
  if (paraAplicar.length) partes.push(`<fieldset class="centro-confirmar"><legend>Aplicar ao Financeiro (${paraAplicar.length} importação(ões))</legend><p class="nota">Gera as propostas e aprova e aplica as prontas, em lotes e com as mesmas checagens de sempre. Propostas em revisão ficam para a Central de Conferências.</p>
<label class="caixa-marcar"><input type="checkbox" data-confirmo-aplicar> Autorizo aplicar essas propostas ao Financeiro.</label><button type="button" class="botao botao--primario" data-aplicar-fila disabled>Gerar e aplicar</button></fieldset>`);
  const fim = itens.length && itens.every((i) => ehFinal(i.etapa) || i.etapa === ETAPA.CONFIRMADO && APLICACAO_PROPRIA[i.tipoRelatorio]);
  if (itens.length) partes.push(`<div class="centro-rodape">${tempo ? `<span class="nota" data-tempo>Tempo decorrido: ${esc(duracao(tempo))}</span>` : ""}${fim || (!executando && c.comPrevia) ? '<button type="button" class="botao-link" data-atualizar-cobertura>Atualizar cobertura e histórico</button>' : ""}${itens.some((i) => !ehFinal(i.etapa) && i.etapa !== ETAPA.ESCOLHIDO) ? "" : '<button type="button" class="botao-link" data-limpar-fila>Limpar fila</button>'}</div>`);
  return partes.join("");
}
