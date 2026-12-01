// NÚCLEO MENTORADOS 2.0 — configurador da apresentação executiva.
//
// O mentor escolhe período, slides, ordem, indicadores, ações executadas, explicações e notas privadas e vê, ao vivo,
// EXATAMENTE o slide que será gerado (mesmo código dos slides, alimentado por um espelho do snapshot do servidor).
// Salvar sempre cria uma NOVA VERSÃO (o snapshot guardado é imutável); nada sai da plataforma (sem link externo).
// As funções puras no topo são testáveis sem DOM; a interface (<dialog>) fica em `abrirConfigurador`.

import { escapeHtml as esc } from "./utils.js";
import * as V from "./nucleoMentoradosViews.js";
import { presetsDoComparativo, resolverComparativo } from "./nucleoHistoricoComparativo.js";
import { htmlSlide } from "./nucleoApresentacao.js";

// ---------------------------------------------------------------------------
// Núcleo puro
// ---------------------------------------------------------------------------

/** Espelho do `montarSnapshot` do servidor, a partir do perfil carregado (para a prévia). Mantenha os dois alinhados. */
export function snapshotDePerfil(p) {
  const part = p.participante ?? {};
  return {
    versaoSnapshot: 1,
    geradoEm: new Date().toISOString(),
    hojeIso: p.hojeIso,
    empresa: { id: p.empresa?.id, nome: p.empresa?.nome },
    participante: { dataEntrada: part.data_entrada, dataRenovacao: part.data_renovacao, mentor: part.mentor_nome, cidade: part.cidade, uf: part.uf, modeloOperacao: part.modelo_operacao, fontePreferencial: part.fonte_preferencial },
    serie: p.serie, divergencias: p.divergencias, metas: p.metas, analise: p.analise,
    registros: (p.registros ?? []).map((r) => ({ id: r.id, tipo: r.tipo, data: r.data_registro, titulo: r.titulo, descricao: r.descricao, indicadores: r.indicadores, privado: r.privado, metaIndicador: r.meta_indicador, metaValor: r.meta_valor, metaUnidade: r.meta_unidade, modeloAnterior: r.modelo_anterior, modeloNovo: r.modelo_novo })),
    fontes: {
      importacoes: (p.importacoes ?? []).map((i) => ({ id: i.id, arquivo: i.arquivo_nome, sha256: i.arquivo_sha256, leitor: i.leitor_versao, em: i.created_at, inicio: i.mes_inicio, fim: i.mes_fim })),
      dashboardIfood: { meses: p.fontes?.dashboard, regra: "snapshot mensal oficial do Dashboard iFood (somente leitura)" },
      preferencial: p.fontes?.preferencial,
      escolhas: (p.escolhasFonte ?? []).filter((e) => !e.revogada_em).map((e) => ({ id: e.id, inicio: e.mes_inicio, fim: e.mes_fim, grupo: e.grupo, fonte: e.fonte, justificativa: e.justificativa, em: e.created_at, por: e.criado_por_nome })),
    },
  };
}

/** Estado inicial do configurador (de uma configuração salva, quando houver). */
export function estadoInicial(perfil, config = null) {
  const ids = V.IDS_SLIDES;
  const c = config ?? {};
  const ordem = [...(c.ordem ?? []).filter((id) => ids.includes(id)), ...ids.filter((id) => !(c.ordem ?? []).includes(id))];
  return {
    titulo: `Resultados da mentoria — ${perfil.empresa?.nome ?? ""}`.slice(0, 160),
    ordem,
    ocultos: new Set(c.slidesOcultos ?? []),
    explicacoes: { ...(c.explicacoes ?? {}) },
    notas: { ...(c.notas ?? {}) },
    acoes: (c.acoes ?? []).map((a) => ({ ...a })),
    indicadores: new Set(c.indicadoresResumo ?? []),
    periodo: c.periodos ? { modo: "personalizado", atualInicio: c.periodos.atual.inicio, atualFim: c.periodos.atual.fim, refInicio: c.periodos.referencia.inicio, refFim: c.periodos.referencia.fim } : { modo: "padrao", preset: null },
    observacoes: c.observacoes ?? "", oportunidades: c.oportunidades ?? "", plano: c.plano ?? "",
    ocultarIndisponiveis: c.ocultarIndisponiveis !== false,
    selecionado: ordem[0],
  };
}

/** Resolve o período escolhido no estado: { periodos, rotulo } | { erro } | { padrao: true }. */
export function resolverPeriodoDoEstado(perfil, est) {
  const p = est.periodo;
  if (p.modo === "padrao") return { padrao: true };
  const presets = presetsDoComparativo(perfil);
  const r = p.modo === "preset"
    ? resolverComparativo(perfil, { personalizado: false, preset: p.preset }, presets)
    : resolverComparativo(perfil, { personalizado: true, atualInicio: p.atualInicio, atualFim: p.atualFim, refInicio: p.refInicio, refFim: p.refFim }, presets);
  if (r.erro) return { erro: r.erro };
  return { periodos: { atual: { inicio: r.atual.inicio, fim: r.atual.fim }, referencia: { inicio: r.referencia.inicio, fim: r.referencia.fim } }, rotulo: r.rotulo };
}

/** Configuração enviada ao servidor (e usada na prévia). Só inclui o que o mentor realmente definiu. */
export function configuracaoDoEstado(perfil, est) {
  const per = resolverPeriodoDoEstado(perfil, est);
  const limpa = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => String(v ?? "").trim()));
  return {
    ordem: est.ordem,
    slidesOcultos: [...est.ocultos],
    ocultarIndisponiveis: est.ocultarIndisponiveis,
    explicacoes: limpa(est.explicacoes), notas: limpa(est.notas),
    acoes: est.acoes.filter((a) => (a.titulo ?? "").trim()).map((a) => ({ data: a.data || null, titulo: a.titulo.trim(), descricao: (a.descricao ?? "").trim() || null })),
    indicadoresResumo: [...est.indicadores],
    ...(per.periodos ? { periodos: per.periodos } : {}),
    observacoes: est.observacoes.trim() || null, oportunidades: est.oportunidades.trim() || null, plano: est.plano.trim() || null,
  };
}

/** Move um slide na ordem (−1 sobe, +1 desce). Devolve a nova ordem (a original, se não der). */
export function moverSlide(ordem, id, delta) {
  const i = ordem.indexOf(id), j = i + delta;
  if (i < 0 || j < 0 || j >= ordem.length) return ordem;
  const n = [...ordem]; [n[i], n[j]] = [n[j], n[i]]; return n;
}

/** Posição (1-based) do slide dentro do que será apresentado; 1 se ele não aparecer. */
export function posicaoNaApresentacao(snapshot, configuracao, id) {
  const i = V.slides(snapshot, configuracao).findIndex((s) => s.id === id);
  return i < 0 ? 1 : i + 1;
}

// ---------------------------------------------------------------------------
// Interface
// ---------------------------------------------------------------------------
const rotuloSlide = (id) => V.SLIDES.find(([s]) => s === id);

/**
 * @param {{perfil: object, configuracao?: object, versoes?: object[], aoCarregarVersao?: (id: string) => Promise<object>,
 *   aoSalvar: (corpo: {titulo: string, configuracao: object}, opcoes: {slide: number, pdf: boolean}) => Promise<void>}} p
 * Resolve quando o configurador fecha.
 */
export function abrirConfigurador({ perfil, configuracao = null, versoes = [], aoCarregarVersao = null, aoSalvar }) {
  return new Promise((resolve) => {
    const snap = snapshotDePerfil(perfil);
    let est = estadoInicial(perfil, configuracao);
    const presets = presetsDoComparativo(perfil);
    const dlg = document.createElement("dialog");
    dlg.className = "nm-conf";
    dlg.setAttribute("aria-labelledby", "nm-conf-titulo");
    document.body.appendChild(dlg);
    const origem = document.activeElement;
    let tempo = null, ocupado = false, sujo = false;

    const catalogo = () => V.catalogoDisponivel(snap, configuracaoDoEstado(perfil, est));
    const desc = (id) => rotuloSlide(id)?.[2] ?? "";

    const htmlPeriodo = () => {
      const p = est.periodo, per = resolverPeriodoDoEstado(perfil, est);
      const opts = [["padrao", "Padrão (ciclo em curso × período anterior equivalente)"], ...presets.map((x) => [`preset:${x.id}`, x.rotulo]), ["personalizado", "Personalizado…"]];
      const atual = p.modo === "padrao" ? "padrao" : p.modo === "preset" ? `preset:${p.preset}` : "personalizado";
      return `<label class="nm-campo"><span class="nm-rotulo">Período comparado</span>
          <select data-cf="periodo">${opts.map(([v, r]) => `<option value="${esc(v)}"${v === atual ? " selected" : ""}>${esc(r)}</option>`).join("")}</select></label>
        ${p.modo === "personalizado" ? `<div class="nm-grade2">
          <label class="nm-campo"><span class="nm-rotulo">Atual: de</span><input type="month" data-cf="pm" data-k="atualInicio" value="${esc(p.atualInicio ?? "")}" /></label>
          <label class="nm-campo"><span class="nm-rotulo">Atual: até</span><input type="month" data-cf="pm" data-k="atualFim" value="${esc(p.atualFim ?? "")}" /></label>
          <label class="nm-campo"><span class="nm-rotulo">Referência: de</span><input type="month" data-cf="pm" data-k="refInicio" value="${esc(p.refInicio ?? "")}" /></label>
          <label class="nm-campo"><span class="nm-rotulo">Referência: até</span><input type="month" data-cf="pm" data-k="refFim" value="${esc(p.refFim ?? "")}" /></label></div>
          <p class="nm-ajuda">Os dois períodos precisam ter o mesmo número de meses e a referência termina antes do período atual.</p>` : ""}
        ${per.erro ? `<p class="nm-conf__erro" role="alert">${esc(per.erro)}</p>` : ""}`;
    };

    const htmlSlidesLista = () => {
      const cat = new Map(catalogo().map((s) => [s.id, s]));
      return est.ordem.map((id, i) => {
        const s = cat.get(id), incl = !est.ocultos.has(id), sem = s && !s.disponivel, sel = est.selecionado === id;
        return `<li class="nm-conf__slide${sel ? " is-sel" : ""}${incl ? "" : " is-off"}" data-id="${id}">
          <div class="nm-conf__slide-linha">
            <input type="checkbox" data-cf="incluir" data-id="${id}" id="cf-inc-${id}"${incl ? " checked" : ""} aria-label="Incluir o slide ${esc(rotuloSlide(id)?.[1] ?? id)}" />
            <button type="button" class="nm-conf__nome" data-cf="ver" data-id="${id}" aria-current="${sel}"><span class="nm-num">${i + 1}</span> ${esc(rotuloSlide(id)?.[1] ?? id)}</button>
            ${sem ? `<span class="nm-selo nm-selo--warn" title="${esc(est.ocultarIndisponiveis ? "Sem dados suficientes: não aparecerá." : "Sem dados suficientes: aparecerá como indisponível.")}">sem dados</span>` : ""}
            <span class="nm-conf__mover">
              <button type="button" data-cf="subir" data-id="${id}" aria-label="Mover ${esc(rotuloSlide(id)?.[1] ?? id)} para cima"${i === 0 ? " disabled" : ""}>↑</button>
              <button type="button" data-cf="descer" data-id="${id}" aria-label="Mover ${esc(rotuloSlide(id)?.[1] ?? id)} para baixo"${i === est.ordem.length - 1 ? " disabled" : ""}>↓</button></span>
          </div>
          ${sel ? `<p class="nm-ajuda">Pergunta do slide: ${esc(desc(id))}</p>
            <label class="nm-campo"><span class="nm-rotulo">Explicação complementar (aparece no slide)</span><textarea autocomplete="off" rows="2" maxlength="1200" data-cf="txt" data-grupo="explicacoes" data-id="${id}">${esc(est.explicacoes[id] ?? "")}</textarea></label>
            <label class="nm-campo"><span class="nm-rotulo">Nota privada do mentor (nunca vai ao PDF)</span><textarea autocomplete="off" rows="2" maxlength="2000" data-cf="txt" data-grupo="notas" data-id="${id}">${esc(est.notas[id] ?? "")}</textarea></label>` : ""}
        </li>`;
      }).join("");
    };

    const htmlAcoes = () => est.acoes.map((a, i) => `<li class="nm-conf__acao" data-i="${i}">
        <input type="date" data-cf="acao" data-i="${i}" data-k="data" value="${esc(a.data ?? "")}" aria-label="Data da ação ${i + 1}" />
        <input type="text" data-cf="acao" data-i="${i}" data-k="titulo" maxlength="140" value="${esc(a.titulo ?? "")}" placeholder="O que foi feito…" autocomplete="off" aria-label="Título da ação ${i + 1}" />
        <textarea autocomplete="off" rows="2" data-cf="acao" data-i="${i}" data-k="descricao" maxlength="600" placeholder="Resultado ou contexto (opcional)…" autocomplete="off" aria-label="Descrição da ação ${i + 1}">${esc(a.descricao ?? "")}</textarea>
        <button type="button" class="nm-btn nm-btn--quieto" data-cf="remover-acao" data-i="${i}" aria-label="Remover a ação ${i + 1}">Remover</button></li>`).join("");

    const html = () => `<form method="dialog" novalidate class="nm-conf__form">
      <header class="nm-conf__cab"><h2 id="nm-conf-titulo">Configurar apresentação</h2>
        <label class="nm-conf__titulo"><span class="nm-sr">Título da apresentação</span><input type="text" name="titulo" autocomplete="off" data-cf="titulo" maxlength="160" value="${esc(est.titulo)}" /></label>
        ${versoes.length && aoCarregarVersao ? `<label class="nm-conf__versao"><span class="nm-sr">Partir de uma versão salva</span><select data-cf="versao"><option value="">Partir de uma versão salva…</option>${versoes.map((v) => `<option value="${esc(v.id)}">v${v.versao} — ${esc(v.titulo)}</option>`).join("")}</select></label>` : ""}
        <button type="button" class="nm-fechar" data-cf="fechar" aria-label="Fechar o configurador">×</button></header>
      <div class="nm-conf__corpo">
        <div class="nm-conf__controles">
          <details open><summary>Período</summary>${`<div data-reg="periodo">${htmlPeriodo()}</div>`}</details>
          <details open><summary>Slides e ordem <span class="nm-muted">(${est.ordem.length - est.ocultos.size} incluídos)</span></summary>
            <label class="nm-check"><input type="checkbox" data-cf="ocultar" ${est.ocultarIndisponiveis ? "checked" : ""} /> Ocultar slides sem dados</label>
            <ol class="nm-conf__slides" data-reg="slides">${htmlSlidesLista()}</ol></details>
          <details><summary>Indicadores do resumo executivo</summary>
            <p class="nm-ajuda">Até 5 aparecem no resumo; sem escolha, usamos o conjunto padrão.</p>
            <div class="nm-checks">${V.INDICADORES_RESUMO.map(([k, r]) => `<label class="nm-check"><input type="checkbox" data-cf="indicador" data-k="${k}"${est.indicadores.has(k) ? " checked" : ""} /> ${esc(r)}</label>`).join("")}</div></details>
          <details ${est.acoes.length ? "open" : ""}><summary>Ações executadas <span class="nm-muted">(entram no slide “O que foi feito?”)</span></summary>
            <ul class="nm-conf__acoes" data-reg="acoes">${htmlAcoes()}</ul>
            <button type="button" class="nm-btn" data-cf="nova-acao">Adicionar ação</button></details>
          <details><summary>Textos do mentor</summary>
            <label class="nm-campo"><span class="nm-rotulo">Observações (leitura do resumo e conclusão)</span><textarea autocomplete="off" rows="3" maxlength="3000" data-cf="campo" data-k="observacoes">${esc(est.observacoes)}</textarea></label>
            <label class="nm-campo"><span class="nm-rotulo">Oportunidades de melhoria</span><textarea autocomplete="off" rows="3" maxlength="3000" data-cf="campo" data-k="oportunidades">${esc(est.oportunidades)}</textarea></label>
            <label class="nm-campo"><span class="nm-rotulo">Plano do próximo ciclo (um passo por linha)</span><textarea autocomplete="off" rows="4" maxlength="3000" data-cf="campo" data-k="plano">${esc(est.plano)}</textarea></label></details>
        </div>
        <section class="nm-conf__previa" aria-label="Prévia do slide selecionado" aria-live="polite"><div data-reg="previa"></div>
          <p class="nm-conf__nota">A prévia usa os números atuais; ao salvar, eles ficam congelados nesta versão. Estimativas e comparações não provam causa: a mentoria não é apresentada como única explicação.</p></section>
      </div>
      <p class="nm-dialogo__erro" role="alert" hidden data-reg="erro"></p>
      <footer class="nm-conf__rodape">
        <button type="button" class="nm-btn nm-btn--quieto" data-cf="fechar">Cancelar</button>
        <button type="button" class="nm-btn" data-cf="salvar" data-pdf="1">Salvar versão e exportar PDF</button>
        <button type="button" class="nm-btn nm-btn--primario" data-cf="salvar">Salvar nova versão e apresentar</button></footer></form>`;

    const reg = (n) => dlg.querySelector(`[data-reg="${n}"]`);
    const pintarPrevia = () => {
      const lista = catalogo();
      const s = lista.find((x) => x.id === est.selecionado) ?? lista[0];
      const fora = est.ocultos.has(s.id);
      const palco = reg("previa");
      palco.innerHTML = `<div class="ap ap--previa"><div class="ap-palco-wrap"><div class="ap-palco">${htmlSlide(s, Math.max(0, est.ordem.indexOf(s.id)), est.ordem.length, snap.empresa?.nome ?? "", "prévia")}</div></div></div>
        ${fora ? '<p class="nm-conf__aviso">Este slide está desmarcado: não será apresentado.</p>' : !s.disponivel ? `<p class="nm-conf__aviso">Sem dados suficientes: ${est.ocultarIndisponiveis ? "o slide será omitido." : "aparecerá como indisponível."}</p>` : ""}`;
    };
    const pintarListaSlides = () => { reg("slides").innerHTML = htmlSlidesLista(); };
    const repintarTudo = () => { dlg.innerHTML = html(); pintarPrevia(); };
    const agendarPrevia = () => { clearTimeout(tempo); tempo = setTimeout(pintarPrevia, 220); };
    const erro = (m) => { const p = reg("erro"); p.textContent = m ?? ""; p.hidden = !m; };
    const fim = () => { clearTimeout(tempo); dlg.close(); dlg.remove(); origem?.focus?.(); resolve(); };

    const salvar = async (pdf) => {
      if (ocupado) return;
      const per = resolverPeriodoDoEstado(perfil, est);
      if (per.erro) return erro(`Período: ${per.erro}`);
      const cfg = configuracaoDoEstado(perfil, est);
      if (cfg.slidesOcultos.length >= est.ordem.length) return erro("Inclua ao menos um slide.");
      ocupado = true; erro("");
      dlg.querySelectorAll("[data-cf=salvar]").forEach((b) => { b.disabled = true; b.setAttribute("aria-busy", "true"); });
      try {
        await aoSalvar({ titulo: est.titulo.trim() || undefined, configuracao: cfg }, { slide: posicaoNaApresentacao(snap, cfg, est.selecionado), pdf });
        fim();
      } catch (e) {
        ocupado = false; erro(e?.message ?? "Não foi possível salvar a apresentação.");
        dlg.querySelectorAll("[data-cf=salvar]").forEach((b) => { b.disabled = false; b.removeAttribute("aria-busy"); });
      }
    };

    dlg.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-cf]"); if (!b) return;
      const a = b.dataset.cf, id = b.dataset.id;
      if (a === "fechar") return pedirFechar();
      if (a === "salvar") return salvar(b.dataset.pdf === "1");
      if (a === "ver") { est.selecionado = id; pintarListaSlides(); pintarPrevia(); reg("slides").querySelector(`[data-cf=ver][data-id="${id}"]`)?.focus(); return; }
      if (a === "subir" || a === "descer" || a === "nova-acao" || a === "remover-acao") sujo = true;
      if (a === "subir" || a === "descer") { est.ordem = moverSlide(est.ordem, id, a === "subir" ? -1 : 1); est.selecionado = id; pintarListaSlides(); pintarPrevia();
        (reg("slides").querySelector(`[data-cf=${a}][data-id="${id}"]:not([disabled])`) ?? reg("slides").querySelector(`[data-cf=ver][data-id="${id}"]`))?.focus(); return; }
      if (a === "nova-acao") { est.acoes.push({ data: "", titulo: "", descricao: "" }); reg("acoes").innerHTML = htmlAcoes(); reg("acoes").querySelector("li:last-child input[type=text]")?.focus(); return; }
      if (a === "remover-acao") { est.acoes.splice(Number(b.dataset.i), 1); reg("acoes").innerHTML = htmlAcoes(); pintarPrevia(); }
    });
    dlg.addEventListener("change", async (e) => {
      const t = e.target, a = t.dataset?.cf; if (!a) return;
      if (a !== "versao") sujo = true;
      if (a === "incluir") { if (t.checked) est.ocultos.delete(t.dataset.id); else est.ocultos.add(t.dataset.id); est.selecionado = t.dataset.id; pintarListaSlides(); pintarPrevia(); }
      else if (a === "ocultar") { est.ocultarIndisponiveis = t.checked; pintarListaSlides(); pintarPrevia(); }
      else if (a === "indicador") { if (t.checked) est.indicadores.add(t.dataset.k); else est.indicadores.delete(t.dataset.k); if (est.indicadores.size > 5) { est.indicadores.delete(t.dataset.k); t.checked = false; erro("Escolha no máximo 5 indicadores."); } else erro(""); est.selecionado = "resumo"; pintarListaSlides(); pintarPrevia(); }
      else if (a === "periodo") {
        const v = t.value;
        est.periodo = v === "padrao" ? { modo: "padrao" } : v === "personalizado" ? { modo: "personalizado", atualInicio: "", atualFim: "", refInicio: "", refFim: "" } : { modo: "preset", preset: v.slice(7) };
        reg("periodo").innerHTML = htmlPeriodo(); pintarListaSlides(); pintarPrevia();
      } else if (a === "pm") { est.periodo[t.dataset.k] = t.value; reg("periodo").innerHTML = htmlPeriodo(); pintarListaSlides(); pintarPrevia(); }
      else if (a === "versao" && t.value && aoCarregarVersao) {
        try { const cfg = await aoCarregarVersao(t.value); const titulo = est.titulo; est = { ...estadoInicial(perfil, cfg), titulo }; repintarTudo(); erro(""); }
        catch (x) { erro(x?.message ?? "Não foi possível carregar a versão."); }
      }
    });
    dlg.addEventListener("input", (e) => {
      const t = e.target, a = t.dataset?.cf; if (!a) return;
      sujo = true;
      if (a === "titulo") est.titulo = t.value;
      else if (a === "txt") { est[t.dataset.grupo][t.dataset.id] = t.value; if (t.dataset.grupo === "explicacoes") agendarPrevia(); }
      else if (a === "campo") { est[t.dataset.k] = t.value; agendarPrevia(); }
      else if (a === "acao") { est.acoes[Number(t.dataset.i)][t.dataset.k] = t.value; est.selecionado = "estrategias"; agendarPrevia(); }
    });
    // Alterações não salvas: pede confirmação antes de descartar (Esc e Cancelar passam pelo mesmo caminho).
    const pedirFechar = () => { if (!sujo || window.confirm("Descartar as alterações desta apresentação? Nada foi salvo ainda.")) fim(); };
    dlg.addEventListener("cancel", (e) => { e.preventDefault(); pedirFechar(); });
    repintarTudo();
    dlg.showModal();
    dlg.querySelector("[data-cf=titulo]")?.focus();
  });
}
