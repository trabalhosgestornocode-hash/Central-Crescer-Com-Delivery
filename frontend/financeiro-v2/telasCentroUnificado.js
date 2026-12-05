// Centro de Importações 3.0 — APRESENTAÇÃO. Desenha o estado que a lógica (centroUnificadoLogica.js) e o controlador
// (centroUnificado.js) mantêm. Nenhum valor financeiro é calculado aqui; contagens vêm do servidor.
import { dataBR, esc } from "./formatar.js";
import { ESTADO, emAndamento, fonteVisivel, nomeDaLoja, nomeDoRelatorio, pendenciasDoLote, precisaDePeriodo, resumoDoLote, rotuloDe, soNoNavegador, tomDe } from "./centroUnificadoLogica.js";

const ACEITA = ".xlsx,.csv,.pdf,.ofx,.zip";
const CLASSE_DO_TOM = Object.freeze({ alerta: "alerta", erro: "erro", ok: "ok", neutro: "neutro", andamento: "info", info: "info" });
const selo = (rotulo, classe) => `<span class="selo selo--${classe}">${esc(rotulo)}</span>`;
const kb = (n) => (n > 1 ? (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(n / 1024))} KB`) : "—");
const num = (n) => (Number.isSafeInteger(n) ? n.toLocaleString("pt-BR") : "—");
const periodo = (it) => (it.periodoInicio ? `${dataBR(it.periodoInicio)} a ${dataBR(it.periodoFim)}` : "—");
const ORIGEM = Object.freeze({ DOCUMENTO: "impresso no relatório", LINHAS: "pelas datas das linhas", DO_LOTE: "igual aos outros relatórios do SWF", SUGERIDO_PELO_45: "conferido com o faturamento por dia" });

/** Etapa atual do fluxo de três passos (para o indicador). */
export function etapaAtual(itens) {
  if (!itens.length) return 1;
  if (itens.some((i) => [ESTADO.NA_FILA, ESTADO.IDENTIFICANDO, ESTADO.IDENTIFICADO].includes(i.estado))) return 2;
  return 3;
}

export function casca(d) {
  return `<section class="cimp" data-centro-unificado aria-labelledby="cimp-titulo">
<header class="cimp-topo">
  <div><p class="cimp-sobre">Financeiro · ${esc(d.unidade?.nome ?? "Unidade")}</p><h2 id="cimp-titulo">Centro de Importações</h2>
  <p class="cimp-lead">Envie todos os relatórios do período de uma vez. O sistema reconhece cada arquivo, mostra o que muda e aplica só o que é seguro.</p></div>
</header>
<ol class="cimp-passos" data-passos aria-label="Etapas"></ol>
<div class="cimp-zona" data-zona tabindex="0" role="button" aria-label="Soltar os relatórios aqui ou escolher no computador">
  <span class="cimp-zona__icone" aria-hidden="true">⇪</span>
  <strong>Solte aqui os relatórios do período</strong>
  <span class="nota">iFood, 99Food, SWF, SAIPOS e extrato do banco — pode misturar. Não precisa renomear nem escolher o tipo.</span>
  <label class="botao botao--primario">Escolher arquivos<input type="file" multiple accept="${ACEITA}" data-arquivos class="sr"></label>
  <span class="nota">.xlsx, .csv, .pdf, .ofx ou .zip · até 5 MiB cada</span>
</div>
<div data-retomada></div>
<div data-progresso></div>
<div data-arquivos-lista></div>
<div data-previa></div>
<div data-acoes></div>
<p class="resultado-acao" role="status" aria-live="polite" data-resultado></p>
<div data-pendencias></div>
<div data-historico></div>
</section>`;
}

export function passos(itens) {
  const atual = etapaAtual(itens);
  const p = [["Selecionar", "Todos os relatórios de uma vez"], ["Analisar", "Reconhecimento e prévia automáticos"], ["Aplicar", "Só as atualizações seguras"]];
  return p.map(([t, s], n) => `<li class="cimp-passo${n + 1 === atual ? " cimp-passo--atual" : n + 1 < atual ? " cimp-passo--feito" : ""}"${n + 1 === atual ? ' aria-current="step"' : ""}><span class="cimp-passo__n">${n + 1}</span><span><strong>${t}</strong><small>${s}</small></span></li>`).join("");
}

export function progresso(s) {
  if (!s.executando && !s.ultimaEtapa) return "";
  const alvo = s.itens.filter((i) => i.etapaDoLote === s.etapa);
  const feitos = alvo.filter((i) => i.concluidoNaEtapa).length;
  const pct = alvo.length ? Math.floor((100 * feitos) / alvo.length) : 0;
  const atual = s.itens.find(emAndamento);
  const rotulo = { identificar: "Reconhecendo os arquivos", analisar: "Analisando", aplicar: "Aplicando as atualizações seguras" }[s.etapa] ?? "";
  if (!s.executando) return `<div class="cimp-progresso cimp-progresso--fim" role="status"><span>${esc(s.ultimaEtapa)}</span></div>`;
  return `<div class="cimp-progresso" role="status" aria-live="polite">
<div class="cimp-progresso__topo"><strong>${esc(rotulo)} — ${feitos} de ${alvo.length}</strong><span data-tempo class="nota"></span></div>
<div class="cimp-barra" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></div>
<div class="cimp-progresso__base"><span class="nota">${atual ? `Agora: ${esc(atual.nome)}` : ""} · um arquivo por vez, para não sobrecarregar o servidor</span>
${s.parar ? '<span class="nota">Parando depois do arquivo atual…</span>' : '<button type="button" class="botao botao--secundario botao--pequeno" data-parar>Parar depois deste arquivo</button>'}</div>
</div>`;
}

function linhaDoArquivo(it, ctx) {
  const ident = it.tipoRelatorio
    ? `<span class="cimp-fonte cimp-fonte--${esc(fonteVisivel(it.tipoRelatorio).toLowerCase().replace(/\W/g, ""))}">${esc(fonteVisivel(it.tipoRelatorio))}</span> ${esc(nomeDoRelatorio(it.tipoRelatorio))}`
    : it.estado === ESTADO.NAO_RECONHECIDO ? `<label class="cimp-manual">Tipo: <select data-tipo-manual="${esc(it.id)}"><option value="">Escolher…</option>${(ctx.relatorios ?? []).map((r) => `<option value="${esc(r.tipoRelatorio)}">${esc(nomeDoRelatorio(r.tipoRelatorio))}</option>`).join("")}</select></label>` : '<span class="nota">—</span>';
  const per = precisaDePeriodo(it)
    ? `<span class="cimp-periodo-manual"><input type="date" aria-label="Início do período" data-periodo="${esc(it.id)}" data-campo="periodoInicio" value="${esc(it.periodoInicio ?? "")}"> a <input type="date" aria-label="Fim do período" data-periodo="${esc(it.id)}" data-campo="periodoFim" value="${esc(it.periodoFim ?? "")}"></span>`
    : `${periodo(it)}${it.origemDoPeriodo && ORIGEM[it.origemDoPeriodo] ? `<small class="nota">${esc(ORIGEM[it.origemDoPeriodo])}</small>` : ""}`;
  const ct = it.previa?.contagens;
  const nums = ct && Number.isSafeInteger(ct.novos) ? `${num(ct.novos)} novo(s)<small class="nota">${num(ct.jaImportados)} já no sistema${ct.conflitosTecnicos ? ` · ${num(ct.conflitosTecnicos)} só anotação técnica` : ""}</small>` : it.jaRecebido?.length ? '<small class="nota">mesmo arquivo já recebido</small>' : "";
  const rot = [rotuloDe(it), CLASSE_DO_TOM[tomDe(it)] ?? "info"];
  // Onde o arquivo está: só no navegador (some se sair) ou recebido pelo servidor (durável ou por 30 min).
  const guarda = soNoNavegador(it) ? '<small class="cimp-guarda cimp-guarda--local">Só neste navegador: não saia da tela até ser recebido</small>'
    : it.importacaoId && it.guarda?.duravel ? `<small class="cimp-guarda cimp-guarda--ok">Recebido pelo servidor · guardado por ${esc(String(it.guarda.retencaoDias ?? 7))} dias: pode sair da tela</small>`
      : it.importacaoId && it.guarda && !it.guarda.duravel ? '<small class="cimp-guarda">Recebido pelo servidor por 30 min: aplique em seguida</small>' : "";
  return `<tr data-item="${esc(it.id)}">
<td data-rotulo="Arquivo"><strong class="cimp-nome">${esc(it.nome)}</strong><small class="nota">${kb(it.tamanho)}</small></td>
<td data-rotulo="Identificado como">${ident}${it.lojas?.length ? `<small class="nota">Loja: ${esc(it.lojas.map((l) => nomeDaLoja(l, ctx.nomesLojas)).join(", "))}</small>` : ""}</td>
<td data-rotulo="Período">${per}</td>
<td data-rotulo="Situação">${selo(rot[0], rot[1])}${it.mensagem ? `<small class="nota">${esc(it.mensagem)}</small>` : ""}${guarda}</td>
<td class="num" data-rotulo="Registros">${nums}</td>
<td class="cimp-acoes-item">${emAndamento(it) || ctx.executando ? "" : botoesDoItem(it)}</td>
</tr>`;
}

/** Ações por arquivo: tentar de novo (falha recuperável), cancelar (recebido e ainda não aplicado) ou tirar da lista. */
function botoesDoItem(it) {
  const b = [];
  if (it.estado === ESTADO.ERRO && (it.arquivo || it.importacaoId)) b.push(`<button type="button" class="botao-link" data-tentar="${esc(it.id)}">Tentar de novo</button>`);
  if (it.importacaoId && [ESTADO.ANALISADO, ESTADO.PENDENTE, ESTADO.ERRO].includes(it.estado)) b.push(`<button type="button" class="botao-link" data-cancelar="${esc(it.id)}" aria-label="Cancelar ${esc(it.nome)}">Cancelar</button>`);
  else if (!it.importacaoId || [ESTADO.APLICADO, ESTADO.JA_ESTAVA, ESTADO.CANCELADO].includes(it.estado)) b.push(`<button type="button" class="botao-link" data-remover="${esc(it.id)}" aria-label="Tirar ${esc(it.nome)} da lista">Tirar</button>`);
  return b.join(" ");
}

export function listaDeArquivos(itens, ctx) {
  if (!itens.length) return "";
  return `<div class="tabela-rolagem cimp-lista"><table class="tabela"><caption class="sr">Arquivos enviados</caption>
<thead><tr><th scope="col">Arquivo</th><th scope="col">Identificado como</th><th scope="col">Período</th><th scope="col">Situação</th><th scope="col" class="num">Registros</th><th scope="col"><span class="sr">Ações</span></th></tr></thead>
<tbody>${itens.map((i) => linhaDoArquivo(i, ctx)).join("")}</tbody></table></div>`;
}

export function previaUnificada(itens, nomes = {}) {
  const r = resumoDoLote(itens, nomes);
  if (!r.recebidos) return "";
  const k = (rotulo, valor, sub = "", classe = "") => `<div class="cimp-kpi${classe ? ` cimp-kpi--${classe}` : ""}"><span>${esc(rotulo)}</span><strong>${valor}</strong>${sub ? `<small>${sub}</small>` : ""}</div>`;
  return `<section class="cimp-previa" aria-labelledby="cimp-previa-t"><h3 id="cimp-previa-t">Prévia do lote</h3>
<div class="cimp-kpis">
${k("Arquivos", `${r.reconhecidos} de ${r.recebidos}`, r.naoReconhecidos ? `${r.naoReconhecidos} não reconhecido(s)` : "reconhecidos")}
${k("Fontes", esc(r.fontes.join(", ") || "—"), r.lojas.length ? esc(r.lojas.join(" · ")) : "", "texto")}
${k("Registros novos", num(r.novos), r.analisados ? `${num(r.jaExistentes)} já estavam no sistema` : "após a análise", r.novos ? "ok" : "")}
${k("Atualizações reais", num(r.atualizacoes), r.soAnotacaoTecnica ? `${num(r.soAnotacaoTecnica)} só anotação técnica (sem efeito)` : "dia, valor, classificação ou repasse", r.atualizacoes ? "alerta" : "")}
${k("Duplicidades no arquivo", num(r.duplicadosNoArquivo), "contadas uma vez só")}
${k("Pendências", num(r.pendencias), r.pendencias ? "não impedem o resto" : "nenhuma", r.pendencias ? "alerta" : "ok")}
</div>
${r.soNoNavegador ? `<p class="aviso" role="note">${r.soNoNavegador} arquivo(s) ainda só neste navegador: se sair da tela agora, será preciso escolhê-los de novo. Os já recebidos pelo servidor continuam.</p>` : ""}
${r.cobertura.length ? `<details class="cimp-cobertura" open><summary>Cobertura do lote</summary><ul>${r.cobertura.map((c) => `<li><strong>${esc(c.relatorio)}</strong> · ${esc(c.periodo.replace(/(\d{4})-(\d{2})-(\d{2})/g, "$3/$2/$1"))}</li>`).join("")}</ul></details>` : ""}
</section>`;
}

export function acoes(s, ctx) {
  const itens = s.itens;
  if (!itens.length) return "";
  const r = resumoDoLote(itens);
  const paraAnalisar = itens.filter((i) => i.estado === ESTADO.IDENTIFICADO && !precisaDePeriodo(i)).length;
  const seguros = r.seguros + itens.filter((i) => i.estado === ESTADO.PENDENTE && i.reaplicavel).length;
  const pode = ctx.acoes ?? {};
  if (!pode.importar) return '<p class="aviso">Seu perfil não tem permissão para importar relatórios nesta unidade.</p>';
  if (paraAnalisar) {
    return `<div class="cimp-acao"><div><strong>${paraAnalisar} arquivo(s) reconhecido(s).</strong><span class="nota">A análise lê cada arquivo no servidor e compara com o que já está gravado. Nada é gravado nesta etapa.</span></div>
<button type="button" class="botao botao--primario cimp-botao-grande" data-analisar ${s.executando ? "disabled" : ""}>Analisar ${paraAnalisar} arquivo(s)</button></div>`;
  }
  if (seguros) {
    return `<div class="cimp-acao cimp-acao--aplicar"><div><strong>${seguros} arquivo(s) com atualizações seguras.</strong>
<span class="nota">Entram só registros novos, sem mudar o que já está gravado. Os arquivos com pendência ficam de fora e não atrasam os demais.</span>
<label class="cimp-just">Motivo (fica no histórico de cada importação)<input type="text" data-justificativa maxlength="300" placeholder="Ex.: relatórios oficiais de novembro conferidos" value="${esc(s.justificativa ?? "")}"></label>
<label class="cimp-conf"><input type="checkbox" data-confirmo ${s.confirmo ? "checked" : ""}> Confirmo a aplicação das atualizações seguras.</label></div>
<button type="button" class="botao botao--primario cimp-botao-grande" data-aplicar ${s.executando || !s.confirmo || String(s.justificativa ?? "").trim().length < 5 ? "disabled" : ""}>Aplicar atualizações seguras</button></div>`;
  }
  return `<div class="cimp-acao cimp-acao--fim"><div><strong>${r.aplicados ? `${r.aplicados} arquivo(s) aplicado(s).` : "Nada mais a aplicar automaticamente."}</strong><span class="nota">${r.pendencias ? "Resolva as pendências abaixo; o resto já está no Financeiro." : "Tudo em dia."}</span></div>
<button type="button" class="botao botao--secundario" data-limpar ${s.executando ? "disabled" : ""}>Começar um novo lote</button></div>`;
}

export function centralDePendencias(itens, ctx = {}) {
  const grupos = pendenciasDoLote(itens, ctx.nomesLojas ?? {});
  if (!grupos.length) return "";
  const item = (p) => `<article class="cimp-pend">
<header><span class="selo selo--alerta">${esc({ NAO_RECONHECIDO: "Não reconhecido", PERIODO: "Falta o período", FALHA: "Falha recuperável", ERRO_NO_ARQUIVO: "Erro no arquivo", DIVERGENCIA: "Conferir divergência", RETIDO: "Retido até classificar", DECISAO_PROPRIA: "Decisão necessária" }[p.tipo] ?? "Atenção")}</span><strong>${esc(p.relatorio)}</strong><span class="nota">${esc(p.arquivo)}</span></header>
<dl>
<div><dt>O que aconteceu</dt><dd>${esc(p.oQueAconteceu)}</dd></div>
<div><dt>Período</dt><dd>${esc(String(p.periodo).replace(/(\d{4})-(\d{2})-(\d{2})/g, "$3/$2/$1"))}</dd></div>
${p.registro ? `<div><dt>Registro</dt><dd>${esc(p.registro)}</dd></div>` : ""}
<div><dt>O que fazer</dt><dd>${esc(p.oQueFazer)}</dd></div>
<div><dt>Os demais registros</dt><dd>${p.demaisSeguem ? "Seguem normalmente: esta pendência não impede aplicar os outros arquivos." : "Aguardam esta decisão."}</dd></div>
</dl>
<footer>${p.tentarDeNovo ? `<button type="button" class="botao botao--secundario" data-tentar="${esc(p.item)}" ${ctx.executando ? "disabled" : ""}>Tentar de novo</button>` : ""}${p.tipo === "DIVERGENCIA" && p.novos > 0 && ctx.acoes?.importar ? `<button type="button" class="botao botao--secundario" data-so-novos="${esc(p.item)}" ${ctx.executando || String(ctx.justificativa ?? "").trim().length < 5 ? "disabled" : ""}>Importar só os ${num(p.novos)} novo(s)</button><span class="nota">usa o motivo informado acima</span>` : ""}
${p.rota ? `<a class="botao botao--secundario" href="#/${esc(p.rota)}">${esc(p.oQueFazer)}</a>` : ""}
${p.tipo === "RETIDO" ? '<a class="botao botao--secundario" href="#/ifood">Abrir a Central iFood</a>' : ""}</footer>
</article>`;
  return `<section class="cimp-pendencias" aria-labelledby="cimp-pend-t"><h3 id="cimp-pend-t">Central de Pendências</h3>
<p class="nota">Cada pendência explica o que aconteceu e o que fazer. Divergências só de anotação técnica (fuso) não aparecem aqui: não mudam nada no Financeiro.</p>
${grupos.map((g) => `<div class="cimp-grupo"><h4>${esc(g.grupo)}</h4>${g.pendencias.map(item).join("")}</div>`).join("")}</section>`;
}

export function historico(lista = []) {
  if (!lista.length) return "";
  const ROT = { IMPORTADO: ["Importado", "ok"], IMPORTADO_COM_PENDENCIAS: ["Importado com pendências", "alerta"], PRONTO_PARA_IMPORTAR: ["Aguardando gravação", "info"], REJEITADO: ["Recusado", "erro"], SUBSTITUIDO: ["Substituído", "neutro"] };
  return `<details class="cimp-historico"><summary>Histórico de importações (todas as fontes)</summary>
<div class="tabela-rolagem"><table class="tabela"><thead><tr><th scope="col">Recebido</th><th scope="col">Relatório</th><th scope="col">Período</th><th scope="col">Situação</th></tr></thead>
<tbody>${lista.slice(0, 30).map((h) => `<tr><td>${dataBR(String(h.criadoEm ?? "").slice(0, 10))}</td><td><span class="cimp-fonte">${esc(fonteVisivel(h.tipoRelatorio))}</span> ${esc(nomeDoRelatorio(h.tipoRelatorio))}</td><td>${dataBR(h.periodoInicio)} a ${dataBR(h.periodoFim)}</td><td>${selo(...(ROT[h.estado] ?? [h.estado, "neutro"]))}</td></tr>`).join("")}</tbody></table></div></details>`;
}
