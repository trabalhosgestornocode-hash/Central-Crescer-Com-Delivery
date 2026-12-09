// Colaboradores 3.0 — EDITOR DE ESCALAS. A regra (modelos, validação, cobertura, comparação) vive no servidor; aqui só se desenha a grade e se enviam os comandos.
// A escala APROVADA pela gestão é a referência operacional; a do AvanteOne aparece só como comparação. Dia sem registro = SEM ESCALA (nada é inferido).
import { competencia as nomeCompetencia, esc } from "./formatar.js";

const DIAS_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const ESTADO_TXT = { RASCUNHO: "Rascunho", APROVADA: "Aprovada", SUBSTITUIDA: "Substituída" };
const ORIGEM_TXT = { EDITOR: "Editor", IMPORTACAO: "Importada do AvanteOne", DUPLICACAO: "Duplicada" };
const dow = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
const curto = (h) => (h.endsWith(":00") ? String(Number(h.slice(0, 2))) : h);
const turnoDe = (h) => { const n = Number(h.slice(0, 2)); return n < 12 ? "M" : n < 18 ? "T" : "N"; };

function celula(d) {
  if (!d) return { t: "", c: "vazio", titulo: "Sem escala" };
  if (d.tipo === "FOLGA") return { t: "Folga", c: "folga", titulo: "Folga" };
  if (d.tipo === "FERIAS") return { t: "Férias", c: "ferias", titulo: "Férias" };
  if (d.tipo === "AFASTAMENTO") return { t: "Afast.", c: "afast", titulo: "Afastamento" };
  const iv = d.saidaIntervalo ? ` · intervalo ${d.saidaIntervalo}–${d.retornoIntervalo}` : "";
  return { t: `${curto(d.entrada)}–${curto(d.saida)}`, c: `trab turno-${turnoDe(d.entrada)}${d.troca ? " troca" : ""}`, titulo: `${d.entrada}–${d.saida}${iv}${d.troca ? ` · troca de plantão${d.troca.motivo ? ` (${d.troca.motivo})` : ""}` : ""}` };
}
const fmtMin = (m) => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;

function painelEdicao(editavel) {
  if (!editavel) return "";
  return `<form class="ea-painel" data-escala-form aria-label="Edição das células selecionadas" onsubmit="return false">
<p class="ea-sel" data-escala-sel role="status" aria-live="polite">Nenhuma célula selecionada. Clique em um dia (Shift = intervalo, Ctrl = somar), no nome da pessoa (linha) ou no número do dia (coluna).</p>
<div class="ea-campos">
<label>Tipo<select name="tipo"><option value="TRABALHO">Trabalho</option><option value="FOLGA">Folga</option><option value="FERIAS">Férias</option><option value="AFASTAMENTO">Afastamento</option></select></label>
<label>Entrada<input name="entrada" type="time" value="11:00"></label><label>Saída p/ intervalo<input name="saidaIntervalo" type="time"></label>
<label>Retorno<input name="retornoIntervalo" type="time"></label><label>Saída<input name="saida" type="time" value="20:00"></label>
<button type="button" class="botao botao--primario" data-escala-cmd="aplicar">Aplicar às selecionadas</button>
<button type="button" class="botao" data-escala-cmd="limpar">Limpar (sem escala)</button></div>
<details class="ea-modelo"><summary>Modelos de jornada (aplica às pessoas selecionadas, no mês todo)</summary>
<div class="ea-campos"><label>Modelo<select name="modelo"><option value="12X36">12x36</option><option value="6X1">6x1</option><option value="PERSONALIZADO">Personalizado (semana)</option></select></label>
<label>Primeiro plantão / 1ª folga<input name="inicioCiclo" type="date"></label><label>Folga fixa (6x1)<select name="folgaSemana"><option value="">— usar ciclo —</option>${DIAS_SEMANA.map((n, i) => `<option value="${i}">${n}</option>`).join("")}</select></label>
<label class="ea-pers">Dias de trabalho (personalizado)<span>${DIAS_SEMANA.map((n, i) => `<label class="ea-chk"><input type="checkbox" name="pers" value="${i}"${i > 0 && i < 6 ? " checked" : ""}> ${n}</label>`).join("")}</span></label>
<button type="button" class="botao" data-escala-cmd="modelo">Gerar com o horário acima</button></div></details>
<details class="ea-modelo"><summary>Troca de plantão (duas células de pessoas diferentes)</summary>
<div class="ea-campos"><label>Motivo<input name="motivoTroca" maxlength="200" placeholder="ex.: consulta médica"></label>
<button type="button" class="botao" data-escala-cmd="troca">Passar o plantão da 1ª célula para a pessoa da 2ª</button></div></details>
<p class="resultado-acao" data-escala-resultado role="status" aria-live="polite"></p></form>`;
}

/** Tela da área Escalas. `dados` = consultarEscalasGestao; `ctx.extras.lista` = lista de colaboradores. */
export function escalasDaGestao(dados, f = {}, ctx = {}) {
  const r = dados ?? {};
  const lista = ctx.extras?.lista?.dados?.colaboradores ?? ctx.listaBase ?? [];
  const nomes = new Map(lista.map((c) => [c.id, c]));
  const podeGerir = (ctx.permissoes ?? []).includes("financeiro_v2.colaboradores_gerir");
  const atual = r.atual;
  const editavel = podeGerir && atual?.estado === "RASCUNHO";
  const grade = Object.fromEntries((atual?.linhas ?? []).map((l) => [l.colaboradorId, l.dias]));
  const dias = r.dias ?? [];
  const ids = [...new Set([...lista.filter((c) => c.situacao !== "DESLIGADO").map((c) => c.id), ...Object.keys(grade)])];
  const nomeDe = (id) => nomes.get(id)?.nome ?? "Pessoa não listada";
  ids.sort((a, b) => nomeDe(a).localeCompare(nomeDe(b), "pt-BR"));
  const res = new Map((r.resumoPessoas ?? []).map((p) => [p.colaboradorId, p]));
  const cmp = r.comparacaoComPonto;
  const versoes = (r.versoes ?? []).map((v) => `<button type="button" class="ea-versao${v.id === atual?.id ? " ea-versao--sel" : ""}" data-escala-abrir="${esc(v.id)}">v${v.numero} · ${esc(ESTADO_TXT[v.estado])}${v.id === r.aprovadaId ? " ★" : ""}</button>`).join("");
  const cab = `<tr><th class="ea-nome" scope="col">Colaborador</th>${dias.map((d) => `<th scope="col" class="ea-dia ea-dia--${dow(d) === 0 || dow(d) === 6 ? "fds" : "util"}" data-dia="${d}"><button type="button" data-escala-coluna="${d}" title="Selecionar o dia ${d.slice(8)}"><small>${DIAS_SEMANA[dow(d)]}</small>${d.slice(8)}</button></th>`).join("")}<th scope="col" class="ea-tot">Dias</th><th scope="col" class="ea-tot">Folgas</th><th scope="col" class="ea-tot">Carga</th></tr>`;
  const linhas = ids.map((id) => {
    const p = res.get(id);
    return `<tr data-pessoa="${esc(id)}"><th scope="row" class="ea-nome"><button type="button" data-escala-linha="${esc(id)}" title="Selecionar a linha toda">${esc(nomeDe(id))}</button><small>${esc(nomes.get(id)?.cargo ?? "")}</small></th>${dias.map((d) => { const k = celula(grade[id]?.[d]); return `<td class="ea-cel ea-${k.c}" data-dia="${d}" data-pessoa="${esc(id)}" tabindex="0" title="${esc(k.titulo)}">${esc(k.t)}</td>`; }).join("")}<td class="ea-tot">${p?.diasTrabalho ?? 0}</td><td class="ea-tot">${p?.folgas ?? 0}</td><td class="ea-tot">${p ? fmtMin(p.previstoMin) : "—"}</td></tr>`;
  }).join("");
  const cobertura = (r.cobertura ?? []);
  const rodape = `<tr class="ea-cob"><th scope="row" class="ea-nome">Trabalhando no dia</th>${cobertura.map((c) => `<td data-dia="${c.data}" title="Manhã ${c.turnos.MANHA} · Tarde ${c.turnos.TARDE} · Noite ${c.turnos.NOITE} · Folga ${c.folga} · Férias ${c.ferias}"><strong>${c.trabalhando}</strong></td>`).join("")}<td colspan="3"></td></tr>
<tr class="ea-cob ea-cob--t"><th scope="row" class="ea-nome">Manhã · Tarde · Noite</th>${cobertura.map((c) => `<td data-dia="${c.data}"><small>${c.turnos.MANHA}·${c.turnos.TARDE}·${c.turnos.NOITE}</small></td>`).join("")}<td colspan="3"></td></tr>`;
  const aviso = !atual ? `<div class="cx-estado"><p><strong>Ainda não há escala da gestão para ${esc(nomeCompetencia(r.competencia ?? ""))}.</strong> Crie um rascunho em branco, importe a escala recebida do AvanteOne ou duplique outra competência. Nada é inferido: dia sem registro fica “sem escala”.</p></div>` : "";
  const banner = atual ? `<p class="ea-banner ea-banner--${atual.estado}">${atual.estado === "APROVADA" ? "Escala aprovada: é a referência operacional. Para alterar, duplique e aprove a nova versão (a anterior fica no histórico)." : atual.estado === "SUBSTITUIDA" ? "Versão substituída (somente leitura)." : "Rascunho: as alterações são salvas a cada comando e só valem como referência depois de aprovadas."} Origem: ${esc(ORIGEM_TXT[atual.origem] ?? atual.origem)}.</p>` : "";
  const comp = cmp && r.temEscalaDoPonto ? `<p class="ea-comp">Comparação com o AvanteOne (somente leitura): <strong>${cmp.IGUAL}</strong> dias iguais · <strong>${cmp.HORARIO_DIFERENTE}</strong> com horário diferente · <strong>${cmp.TIPO_DIFERENTE}</strong> com tipo diferente · <strong>${cmp.SO_NA_GESTAO}</strong> só na gestão · <strong>${cmp.SO_NO_PONTO}</strong> só no AvanteOne.</p>` : atual ? `<p class="ea-comp">O AvanteOne não enviou escala para esta competência: nada a comparar.</p>` : "";
  const barra = `<div class="ea-barra">
<div class="ea-versoes" role="group" aria-label="Versões da escala">${versoes || "<span>Sem versões</span>"}</div>
<div class="ea-vista" role="group" aria-label="Visualização"><button type="button" data-escala-vista="mes" aria-pressed="true">Mensal</button><button type="button" data-escala-vista="semana" aria-pressed="false">Semanal</button>
<span class="ea-semana" hidden><button type="button" data-escala-sem="-1" aria-label="Semana anterior">‹</button><output data-escala-sem-rot></output><button type="button" data-escala-sem="1" aria-label="Próxima semana">›</button></span></div>
<div class="ea-acoes">${podeGerir ? `<button type="button" class="botao" data-escala-novo>Nova escala</button><button type="button" class="botao" data-escala-importar>Importar do AvanteOne</button>${atual ? `<button type="button" class="botao" data-escala-duplicar>Duplicar</button>` : ""}${editavel ? `<button type="button" class="botao botao--primario" data-escala-aprovar>Aprovar escala</button>` : ""}` : ""}
${atual ? `<button type="button" class="botao" data-escala-exportar="xls">Excel</button><button type="button" class="botao" data-escala-exportar="pdf">PDF / Imprimir</button>` : ""}</div></div>`;
  const val = r.validacao;
  const lv = (arr, tom) => arr.slice(0, 30).map((x) => `<li class="ea-v ea-v--${tom}"><strong>${esc(x.data ? diaBR(x.data) : "")}</strong> ${esc(x.mensagem)}${x.colaboradorId ? ` — ${esc(nomeDe(x.colaboradorId))}` : ""}</li>`).join("");
  const validacao = val && (val.erros.length || val.avisos.length) ? `<details class="ea-modelo ea-valida"${val.erros.length ? " open" : ""}><summary>Validação: ${val.erros.length} conflito(s) · ${val.avisos.length} alerta(s)</summary><ul class="ea-vl">${lv(val.erros, "erro")}${lv(val.avisos, "alerta")}</ul><p class="ea-nota">Conflitos (sobreposição, fora da vigência) impedem a aprovação. Falta de cobertura é alerta operacional e não bloqueia. Alertas trabalhistas (menos de 11h entre turnos, 7 dias seguidos, jornada acima de 12h) exigem a ciência da gestão para aprovar.</p>${val.avisos.some((x) => x.natureza === "TRABALHISTA") ? '<label>Ciência dos alertas trabalhistas<input data-escala-ciencia maxlength="240" placeholder="ex.: plantão excepcional combinado com o colaborador"></label>' : ""}</details>` : (atual ? '<p class="ea-comp">Validação: nenhum conflito ou alerta.</p>' : "");
  const importar = podeGerir ? `<details class="ea-modelo ea-imp"><summary>Importar planilha da gestão (.xlsx) — entra como rascunho</summary><div class="ea-campos"><label>Arquivo Excel ou CSV<input type="file" data-escala-arquivo accept=".xlsx,.xls,.csv,text/csv"></label><button type="button" class="botao" data-escala-modelo-csv>Baixar modelo (CSV)</button></div><p class="ea-nota">Aceita colunas Colaborador, Data, Tipo, Entrada, Saída intervalo, Retorno, Saída, ou a matriz com nomes nas linhas e dias nas colunas (11:00-20:00, 11:00-15:00/16:00-20:00, Folga, Férias, Afastamento). Nomes são conferidos com o cadastro: nada é presumido.</p><div data-escala-previa></div></details>` : "";
  const corpo = `<div class="ea" data-escalas data-comp="${esc(r.competencia ?? "")}" data-escala-id="${esc(atual?.id ?? "")}" data-editavel="${editavel ? 1 : 0}" data-aprovada="${esc(r.aprovadaId ?? "")}">
${barra}${banner}${aviso}${importar}${painelEdicao(editavel)}${validacao}
${atual ? `<div class="ea-rolagem"><table class="ea-grade" data-escala-grade><caption class="ea-cap">${esc(atual.nome)} — ${esc(nomeCompetencia(r.competencia))}</caption><thead>${cab}</thead><tbody>${linhas || `<tr><td colspan="${dias.length + 4}">Nenhum colaborador ativo na equipe.</td></tr>`}</tbody><tfoot>${rodape}</tfoot></table></div>
<ul class="ea-legenda"><li class="ea-trab turno-M">Manhã</li><li class="ea-trab turno-T">Tarde</li><li class="ea-trab turno-N">Noite</li><li class="ea-folga">Folga</li><li class="ea-ferias">Férias</li><li class="ea-afast">Afastamento</li><li class="ea-vazio">Sem escala</li></ul>${comp}` : ""}
<p class="ea-nota">${esc(r.aviso ?? "")}</p></div>`;
  return { corpo };
}

// ── Interações ─────────────────────────────────────────────────────────────────────
const XLS = (n) => String(n).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
function exportarExcel(raiz) {
  const t = raiz.querySelector("[data-escala-grade]"); if (!t) return;
  const linhas = [...t.querySelectorAll("tr")].map((tr) => `<Row>${[...tr.children].map((c) => `<Cell><Data ss:Type="String">${XLS(c.textContent.replace(/\s+/g, " ").trim())}</Data></Cell>`).join("")}</Row>`).join("");
  const xml = `<?xml version="1.0" encoding="UTF-8"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Escala"><Table>${linhas}</Table></Worksheet></Workbook>`;
  const url = URL.createObjectURL(new Blob([xml], { type: "application/vnd.ms-excel" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `escala-${raiz.querySelector("[data-escalas]").dataset.comp}.xls` });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Liga o editor. `api` = { enviar(rota, corpo) → { ok, dados, ... }, recarregar(), mudarFiltro(chave, valor) }. */
export function ligarEscalas(raiz, api) {
  if (!raiz || raiz.dataset.escalasLigado === "1") return;
  raiz.dataset.escalasLigado = "1";
  const sel = new Set(); // "pessoa|data"
  let ancora = null; let semana = 0;
  const q = (s) => raiz.querySelector(s);
  const area = () => q("[data-escalas]");
  const msg = (t, erro = false) => { const o = q("[data-escala-resultado]"); if (o) { o.textContent = t; o.dataset.estado = erro ? "erro" : "ok"; } };
  const pintar = () => {
    raiz.querySelectorAll(".ea-cel").forEach((td) => td.classList.toggle("ea-sel", sel.has(`${td.dataset.pessoa}|${td.dataset.dia}`)));
    const el = q("[data-escala-sel]"); if (!el) return;
    const pessoas = new Set([...sel].map((k) => k.split("|")[0]));
    el.textContent = sel.size ? `${sel.size} célula(s) de ${pessoas.size} pessoa(s) selecionada(s).` : "Nenhuma célula selecionada. Clique em um dia (Shift = intervalo, Ctrl = somar), no nome da pessoa (linha) ou no número do dia (coluna).";
  };
  const comando = async (rota, corpo, ok) => {
    const a = area(); if (!a) return;
    msg("Enviando…");
    const r = await api.enviar(rota, { escala: a.dataset.escalaId, ...corpo });
    if (!r.ok) { msg(r.mensagem ?? r.erro?.mensagem ?? r.dados?.mensagem ?? "Não foi possível concluir. Nada foi alterado.", true); return; }
    sel.clear(); ancora = null; msg(ok ?? "Feito."); api.recarregar();
  };
  const datasDe = () => [...new Set([...sel].map((k) => k.split("|")[1]))].sort();
  const pessoasDe = () => [...new Set([...sel].map((k) => k.split("|")[0]))];
  const valor = (n) => q(`[data-escala-form] [name="${n}"]`)?.value ?? "";
  const diaDoForm = () => { const tipo = valor("tipo"); if (tipo !== "TRABALHO") return { tipo }; const d = { tipo, entrada: valor("entrada"), saida: valor("saida") }; if (valor("saidaIntervalo") || valor("retornoIntervalo")) { d.saidaIntervalo = valor("saidaIntervalo"); d.retornoIntervalo = valor("retornoIntervalo"); } return d; };
  const aplicarVista = () => {
    const mes = q('[data-escala-vista="mes"]')?.getAttribute("aria-pressed") === "true";
    const dias = [...raiz.querySelectorAll("thead [data-dia]")].map((th) => th.dataset.dia);
    const ini = semana * 7; const visiveis = new Set(mes ? dias : dias.slice(ini, ini + 7));
    raiz.querySelectorAll("[data-dia]").forEach((el) => { if (el.closest("table")) el.hidden = !visiveis.has(el.dataset.dia); });
    raiz.querySelector(".ea-grade")?.classList.toggle("ea-grade--semana", !mes);
    const rot = q("[data-escala-sem-rot]"); const sm = q(".ea-semana"); if (sm) sm.hidden = mes;
    if (rot && !mes) { const v = [...visiveis]; rot.textContent = v.length ? `${v[0].slice(8)}/${v[0].slice(5, 7)} a ${v.at(-1).slice(8)}/${v.at(-1).slice(5, 7)}` : ""; }
  };
  raiz.addEventListener("click", (e) => {
    const a = area(); if (!a) return;
    const cel = e.target.closest(".ea-cel");
    if (cel && a.dataset.editavel === "1") {
      const k = `${cel.dataset.pessoa}|${cel.dataset.dia}`;
      if (e.shiftKey && ancora && ancora.split("|")[0] === cel.dataset.pessoa) {
        const dias = [...raiz.querySelectorAll("thead [data-dia]")].map((t) => t.dataset.dia); const [x, y] = [dias.indexOf(ancora.split("|")[1]), dias.indexOf(cel.dataset.dia)].sort((m, n) => m - n);
        dias.slice(x, y + 1).forEach((d) => sel.add(`${cel.dataset.pessoa}|${d}`));
      } else if (e.ctrlKey || e.metaKey) { sel.has(k) ? sel.delete(k) : sel.add(k); ancora = k; }
      else { const era = sel.size === 1 && sel.has(k); sel.clear(); if (!era) sel.add(k); ancora = k; }
      pintar(); return;
    }
    const lin = e.target.closest("[data-escala-linha]");
    if (lin && a.dataset.editavel === "1") { if (!(e.ctrlKey || e.metaKey)) sel.clear(); raiz.querySelectorAll(`.ea-cel[data-pessoa="${CSS.escape(lin.dataset.escalaLinha)}"]`).forEach((td) => sel.add(`${td.dataset.pessoa}|${td.dataset.dia}`)); pintar(); return; }
    const col = e.target.closest("[data-escala-coluna]");
    if (col && a.dataset.editavel === "1") { if (!(e.ctrlKey || e.metaKey)) sel.clear(); raiz.querySelectorAll(`.ea-cel[data-dia="${col.dataset.escalaColuna}"]`).forEach((td) => sel.add(`${td.dataset.pessoa}|${td.dataset.dia}`)); pintar(); return; }
    const ab = e.target.closest("[data-escala-abrir]"); if (ab) { api.mudarFiltro("escala", ab.dataset.escalaAbrir); return; }
    const vi = e.target.closest("[data-escala-vista]"); if (vi) { raiz.querySelectorAll("[data-escala-vista]").forEach((b) => b.setAttribute("aria-pressed", String(b === vi))); semana = 0; aplicarVista(); return; }
    const sm = e.target.closest("[data-escala-sem]"); if (sm) { semana = Math.max(0, Math.min(4, semana + Number(sm.dataset.escalaSem))); aplicarVista(); return; }
    if (e.target.closest("[data-escala-exportar='xls']")) { exportarExcel(raiz); return; }
    if (e.target.closest("[data-escala-exportar='pdf']")) { window.print(); return; }
    if (e.target.closest("[data-escala-novo]")) { api.enviar("/api/fv2/acoes/colaboradores/escalas/criar", { competencia: a.dataset.comp }).then((r) => { if (r.ok) { api.mudarFiltro("escala", r.dados?.id ?? ""); } else msg(r.mensagem ?? "Não foi possível criar a escala.", true); }); return; }
    if (e.target.closest("[data-escala-importar]")) { api.enviar("/api/fv2/acoes/colaboradores/escalas/importar-ponto", { competencia: a.dataset.comp }).then((r) => { if (r.ok) api.mudarFiltro("escala", r.dados?.id ?? ""); else msg(r.mensagem ?? r.erro?.mensagem ?? "O AvanteOne não enviou escala para esta competência.", true); }); return; }
    if (e.target.closest("[data-escala-duplicar]")) { api.enviar("/api/fv2/acoes/colaboradores/escalas/duplicar", { escala: a.dataset.escalaId, competenciaDestino: a.dataset.comp }).then((r) => { if (r.ok) api.mudarFiltro("escala", r.dados?.id ?? ""); else msg(r.mensagem ?? "Não foi possível duplicar.", true); }); return; }
    if (e.target.closest("[data-escala-aprovar]")) { comando("/api/fv2/acoes/colaboradores/escalas/aprovar", { justificativa: "Aprovada pela gestão no editor de escalas", cienciaTrabalhista: q("[data-escala-ciencia]")?.value ?? "" }, "Escala aprovada: passa a ser a referência operacional."); return; }
    const cmd = e.target.closest("[data-escala-cmd]")?.dataset.escalaCmd; if (!cmd) return;
    if (cmd === "aplicar" || cmd === "limpar") {
      if (!sel.size) { msg("Selecione ao menos uma célula.", true); return; }
      comando("/api/fv2/acoes/colaboradores/escalas/editar", { acao: { tipo: "MASSA", colaboradores: pessoasDe(), datas: datasDe(), dia: cmd === "limpar" ? null : diaDoForm() } }, cmd === "limpar" ? "Células limpas." : "Alteração aplicada."); return;
    }
    if (cmd === "modelo") {
      const pessoas = pessoasDe(); if (!pessoas.length) { msg("Selecione ao menos uma pessoa (clique no nome).", true); return; }
      const modelo = valor("modelo"); const turno = { entrada: valor("entrada"), saida: valor("saida"), ...(valor("saidaIntervalo") ? { saidaIntervalo: valor("saidaIntervalo"), retornoIntervalo: valor("retornoIntervalo") } : {}) };
      const m = { modelo, turno };
      if (modelo === "12X36") m.primeiroTrabalho = valor("inicioCiclo");
      if (modelo === "6X1") { if (valor("folgaSemana") !== "") m.folgaSemana = Number(valor("folgaSemana")); else m.primeiraFolga = valor("inicioCiclo"); }
      if (modelo === "PERSONALIZADO") { const dias = new Set([...raiz.querySelectorAll('[name="pers"]:checked')].map((c) => Number(c.value))); m.padraoSemana = Array.from({ length: 7 }, (_, i) => (dias.has(i) ? turno : null)); }
      comando("/api/fv2/acoes/colaboradores/escalas/editar", { acao: { tipo: "MODELO", colaboradores: pessoas, modelo: m } }, "Modelo aplicado."); return;
    }
    if (cmd === "troca") {
      const ks = [...sel]; if (ks.length !== 2 || ks[0].split("|")[0] === ks[1].split("|")[0]) { msg("Selecione exatamente duas células de pessoas diferentes (1ª = plantão que sai).", true); return; }
      const [a1, a2] = ks.map((k) => k.split("|"));
      comando("/api/fv2/acoes/colaboradores/escalas/editar", { acao: { tipo: "TROCA", a: a1[0], b: a2[0], dataA: a1[1], dataB: a2[1], motivo: valor("motivoTroca") || null } }, "Troca registrada.");
    }
  });
  // ── importação de planilha ──
  let arquivo = null; let mapeamentos = {};
  const previaEl = () => q("[data-escala-previa]");
  const desenharPrevia = (p) => {
    const el = previaEl(); if (!el) return;
    const erros = (p.erros ?? []).slice(0, 40).map((e) => `<li class="ea-v ea-v--erro">${e.aba ? `${esc(e.aba)} l.${e.linha ?? ""} ` : ""}${esc(e.mensagem)}${e.mapeamentoSugerido ? ` <button type="button" class="cx-ir" data-escala-mapear="${esc(e.mapeamentoSugerido.nome)}|${esc(e.mapeamentoSugerido.colaboradorId)}">Confirmar este nome</button>` : ""}</li>`).join("");
    const avisos = (p.avisos ?? []).slice(0, 20).map((e) => `<li class="ea-v ea-v--alerta">${esc(e.mensagem)}</li>`).join("");
    el.innerHTML = `<p class="ea-comp"><strong>${p.pessoas}</strong> pessoa(s) · <strong>${p.dias}</strong> dia(s) lidos · <strong>${(p.erros ?? []).length}</strong> erro(s) · <strong>${(p.avisos ?? []).length}</strong> alerta(s).</p><ul class="ea-vl">${erros}${avisos}</ul><button type="button" class="botao botao--primario" data-escala-confirmar-planilha${p.podeImportar ? "" : " disabled"}>Importar como rascunho</button>`;
  };
  const rodarPrevia = async () => {
    if (!arquivo) return; const el = previaEl(); if (el) el.innerHTML = "<p class=\"ea-nota\">Lendo a planilha…</p>";
    const r = await api.enviar("/api/fv2/acoes/colaboradores/escalas/planilha/previa", { competencia: area().dataset.comp, arquivoBase64: arquivo.base64, nomeArquivo: arquivo.nome, mapeamentos });
    if (!r.ok) { if (el) el.innerHTML = `<p class="ea-v ea-v--erro">${esc(r.mensagem ?? r.erro?.mensagem ?? "Não foi possível ler a planilha. Nada foi enviado ao banco.")}</p>`; return; }
    desenharPrevia(r.dados);
  };
  raiz.addEventListener("change", async (e) => {
    const f = e.target.closest("[data-escala-arquivo]"); if (!f?.files?.[0]) return;
    const file = f.files[0]; if (file.size > 5 * 1024 * 1024) { const el = previaEl(); if (el) el.innerHTML = "<p class=\"ea-v ea-v--erro\">Arquivo maior que 5 MiB.</p>"; return; }
    arquivo = { base64: await api.arquivoEmBase64(file), nome: file.name }; mapeamentos = {}; rodarPrevia();
  });
  raiz.addEventListener("click", async (e) => {
    const m = e.target.closest("[data-escala-mapear]"); if (m) { const [nome, id] = m.dataset.escalaMapear.split("|"); mapeamentos[nome] = id; rodarPrevia(); return; }
    if (e.target.closest("[data-escala-modelo-csv]")) {
      const csv = "Colaborador;Data;Tipo;Entrada;Saída intervalo;Retorno;Saída\nNome do colaborador;2026-12-01;Trabalho;11:00;15:00;16:00;20:00\nNome do colaborador;2026-12-02;Folga;;;;\n";
      const url = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: "text/csv;charset=utf-8" })); const a = Object.assign(document.createElement("a"), { href: url, download: "modelo-escala.csv" }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10_000); return;
    }
    if (e.target.closest("[data-escala-confirmar-planilha]") && arquivo) {
      const r = await api.enviar("/api/fv2/acoes/colaboradores/escalas/planilha/importar", { competencia: area().dataset.comp, arquivoBase64: arquivo.base64, nomeArquivo: arquivo.nome, mapeamentos });
      if (!r.ok) { const el = previaEl(); if (el) el.insertAdjacentHTML("afterbegin", `<p class="ea-v ea-v--erro">${esc(r.mensagem ?? r.erro?.mensagem ?? "Não foi possível importar.")}</p>`); return; }
      api.mudarFiltro("escala", r.dados?.id ?? "");
    }
  });
  aplicarVista();
}

// ── Visão geral: HOJE NA OPERAÇÃO ───────────────────────────────────────────────────────────────────────────
const SIT = {
  EM_SERVICO: ["Em serviço", "ok"], NO_INTERVALO: ["No intervalo", "info"], FINALIZADO: ["Finalizado", "neutro"], AGUARDANDO: ["Aguardando entrada", "neutro"], SEM_MARCACAO: ["Marcação faltante", "erro"], MARCACAO_FALTANTE: ["Marcação faltante", "erro"], SEM_ENTRADA: ["Sem entrada (em andamento)", "alerta"],
  FOLGA: ["Folga", "neutro"], FERIAS: ["Férias", "neutro"], AFASTAMENTO: ["Afastado", "neutro"], SEM_ESCALA: ["Sem escala", "alerta"], MARCOU_SEM_ESCALA: ["Marcou sem escala", "alerta"],
};
const hm = (min) => `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`;
const diaBR = (d) => `${d.slice(8)}/${d.slice(5, 7)}`;
export function hojeNaOperacao(dados, { erro = null } = {}) {
  if (erro || !dados?.totais) return `<section class="ho ho--vazio"><h3>Hoje na operação</h3><p class="cx-vazio">${esc(erro ?? "Não foi possível carregar a operação do dia agora. Os demais números da tela continuam disponíveis.")}</p></section>`;
  const t = dados.totais;
  const k = (rot, v, nota = "", tom = "") => `<div class="ho-k${tom ? ` ho-k--${tom}` : ""}"><span>${esc(rot)}</span><strong>${esc(String(v))}</strong>${nota ? `<small>${esc(nota)}</small>` : ""}</div>`;
  const ordem = ["MARCACAO_FALTANTE", "SEM_MARCACAO", "SEM_ENTRADA", "MARCOU_SEM_ESCALA", "EM_SERVICO", "NO_INTERVALO", "AGUARDANDO", "FINALIZADO", "FOLGA", "FERIAS", "AFASTAMENTO", "SEM_ESCALA"];
  const linhas = [...dados.linhas].sort((a, b) => ordem.indexOf(a.situacao) - ordem.indexOf(b.situacao) || a.nome.localeCompare(b.nome, "pt-BR"));
  const tabela = linhas.length ? `<div class="ea-rolagem ho-rol"><table class="ho-tab"><thead><tr><th scope="col">Colaborador</th><th scope="col">Situação</th><th scope="col">Escala do dia</th><th scope="col">1ª marcação</th><th scope="col">Atraso</th><th scope="col">Trabalhado</th><th scope="col">Origem da escala</th></tr></thead><tbody>${linhas.map((l) => { const [txt, tom] = SIT[l.situacao] ?? [l.situacao, "neutro"]; return `<tr><th scope="row">${esc(l.nome)}</th><td><span class="ho-sel ho-sel--${tom}">${esc(txt)}</span>${l.aviso ? `<small class="ho-av">${esc(l.aviso)}</small>` : ""}</td><td>${l.entrada ? `${esc(l.entrada)}–${esc(l.saida)}${l.viraNoite ? " (+1)" : ""}` : "—"}</td><td>${esc(l.primeiraMarcacao ?? "—")}</td><td>${l.atrasoMin ? `${esc(String(l.atrasoMin))} min` : l.atrasoEmCursoMin > (dados.regras?.toleranciaOperacionalMin ?? 0) ? `${esc(String(l.atrasoEmCursoMin))} min (em curso)` : "—"}${l.alertaJornadaLonga ? '<small class="ho-av">jornada longa: alerta</small>' : ""}</td><td>${l.marcacoes ? esc(hm(l.trabalhadoMin)) : "—"}</td><td>${l.escalaFonte === "GESTAO" ? "Gestão" : l.escalaFonte === "AVANTEONE" ? "AvanteOne" : "—"}</td></tr>`; }).join("")}</tbody></table></div>` : '<p class="cx-vazio">Nenhum colaborador ativo nesta unidade.</p>';
  return `<section class="ho" aria-label="Hoje na operação"><div class="ho-topo"><h3>Hoje na operação <small>${esc(diaBR(dados.dia))}</small></h3>
<span class="ho-acoes"><button type="button" class="cx-ir" data-secao-colab="escalas">Escalas</button><button type="button" class="cx-ir" data-secao-colab="calendario">Ponto e jornada</button></span></div>
<div class="ho-kpis">${k("Ativos", t.ativos)}${k("Escalados hoje", t.escalados)}${k("Presentes", t.presentes, "com marcação")}${k("Em serviço", t.emServico, t.noIntervalo ? `${t.noIntervalo} no intervalo` : "")}${k("Folgas", t.folgas, t.ferias || t.afastamentos ? `${t.ferias} férias · ${t.afastamentos} afastados` : "")}${k("Atrasos operacionais", t.atrasos, dados.regras?.toleranciaOperacionalMin ? `acima de ${dados.regras.toleranciaOperacionalMin} min` : "sem tolerância fixa", t.atrasos ? "alerta" : "")}${k("Sem entrada", t.semEntrada ?? 0, "jornada ainda em andamento", t.semEntrada ? "alerta" : "")}${k("Marcação faltante", t.marcacaoFaltante ?? 0, "jornada encerrada sem marcação", t.marcacaoFaltante ? "erro" : "")}${k("Horas hoje", hm(t.trabalhadoMin), "somadas das marcações")}</div>
${t.semEscala || t.marcouSemEscala ? `<p class="ho-aviso">${t.semEscala ? `${t.semEscala} pessoa(s) sem escala hoje (nada é inferido). ` : ""}${t.marcouSemEscala ? `${t.marcouSemEscala} marcou(aram) sem escala.` : ""}</p>` : ""}
${dados.aviso ? `<p class="ho-aviso">${esc(dados.aviso)}</p>` : ""}<p class="ho-aviso">Atraso operacional é só acompanhamento; desconto trabalhista depende da regra configurada${dados.regras?.atrasoTrabalhista ? ` (${esc(String(dados.regras.atrasoTrabalhista))})` : " e do cálculo oficial"}. ${dados.ultimaSincronizacao?.ultimaConsultaEm ? `Última sincronização do AvanteOne: ${esc(new Date(dados.ultimaSincronizacao.ultimaConsultaEm).toLocaleString("pt-BR", { timeZone: "America/Fortaleza" }))}.` : "AvanteOne: nenhuma sincronização registrada."}</p>${tabela}</section>`;
}
