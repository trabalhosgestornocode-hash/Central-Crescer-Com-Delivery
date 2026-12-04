// Centro de Importação compartilhado — CONTROLADOR (30/11/2026). Liga a lógica pura (importacaoLote.js) e a apresentação
// (telasCentroImportacao.js) aos eventos da página e às ações do servidor. UMA implementação para SAIPOS, SWF, iFood e 99Food.
// Cada passo (enviar → confirmar → aplicar) é um clique do usuário; o servidor decide duplicidade, sobreposição e aplicação.
import { ETAPA, APLICACAO_PROPRIA, chaveDeRetomada, ehFinal, novoItem, restaurarFila, serializarFila, validarItem } from "./importacaoLote.js";
import { acoes, consolidado, fila } from "./telasCentroImportacao.js";

// A sessão de cada fonte/unidade/competência sobrevive às recargas da tela (os arquivos escolhidos continuam na fila).
const sessoes = new Map();
const MAX_LOTES = 400; // teto de segurança do laço de aplicação (cada chamada aplica até 400 propostas)

/**
 * deps = { dados, competencia, unidade(), cabecalhos(), csrf(), enviar, lerJson, urlConsulta(caminho, params), arquivoEmBase64,
 *          ehSessaoExpirada, sessaoExpirada, recarregar, abrirDetalhe, armazenamento }
 */
export function montarCentro(raiz, deps) {
  const el = raiz.querySelector("[data-centro-importacao]");
  if (!el) return null;
  const { dados, competencia } = deps;
  const canal = dados.canal;
  const chave = chaveDeRetomada(deps.unidade(), canal, competencia);
  let s = sessoes.get(chave);
  if (!s) {
    s = { itens: restaurarFila(deps.armazenamento?.getItem(chave), canal), executando: false, iniciouEm: null, fimEm: null, resultados: {}, contador: 0, timer: null, flags: {} };
    sessoes.set(chave, s);
  }
  const $ = (seletor) => el.querySelector(seletor);
  const saida = (texto, estado = "") => { const r = $("[data-resultado]"); if (r) { r.textContent = texto; r.dataset.estado = estado; } };
  const salvar = () => { try { const t = serializarFila(s.itens); if (t === "[]") deps.armazenamento?.removeItem(chave); else deps.armazenamento?.setItem(chave, t); } catch { /* sem armazenamento: só não retoma */ } };
  const cab = () => ({ ...deps.cabecalhos(), "x-fv2-csrf": deps.csrf() ?? "" });
  const post = (acao, corpo) => deps.enviar(`/api/fv2/acoes${acao}`, { ...corpo, confirmar: true, unidade: deps.unidade() }, cab());
  const decorrido = () => (s.iniciouEm ? (s.executando ? Date.now() : s.fimEm ?? Date.now()) - s.iniciouEm : null);

  function desenhar() {
    const ctx = { dados, competencia, resultados: s.resultados };
    $("[data-fila]").innerHTML = fila(s.itens, ctx);
    $("[data-consolidado]").innerHTML = consolidado(s.itens);
    $("[data-acoes]").innerHTML = acoes(s.itens, { dados, competencia, executando: s.executando, tempo: decorrido() });
    const f = s.flags;
    const marcar = (seletor, v) => { const c = $(seletor); if (c) c.checked = !!v; };
    marcar("[data-confirmo]", f.confirmo); marcar("[data-aceito-pendencias]", f.aceitoPend); marcar("[data-confirmo-aplicar]", f.confirmoAplicar);
    const j = $("[data-justificativa]"); if (j) j.value = f.justificativa ?? "";
    atualizarBotoes();
    const ret = s.itens.filter((i) => i.retomado && !ehFinal(i.etapa));
    $("[data-retomada]").innerHTML = ret.length ? `<p class="aviso" role="status">Há ${ret.length} importação(ões) em andamento recuperada(s) desta sessão. Elas já estão no servidor: continue de onde parou, abaixo.</p>` : "";
    salvar();
  }
  function atualizarBotoes() {
    const f = s.flags;
    const c = $("[data-confirmar-fila]");
    if (c) c.disabled = s.executando || !f.confirmo || (!!$("[data-aceito-pendencias]") && (!f.aceitoPend || String(f.justificativa ?? "").trim().length < 5));
    const a = $("[data-aplicar-fila]"); if (a) a.disabled = s.executando || !f.confirmoAplicar;
    const e = $("[data-enviar-fila]"); if (e) e.disabled = s.executando || !deps.dados.acoes?.importar || !s.itens.some((i) => i.etapa === ETAPA.ESCOLHIDO && validarItem(i, { competencia, formatos: dados.formatos ?? [], historico: dados.historico ?? [], fila: s.itens }).pronto);
  }
  function iniciarTempo() {
    s.executando = true; s.iniciouEm ??= Date.now(); s.fimEm = null;
    clearInterval(s.timer);
    s.timer = setInterval(() => { const t = document.querySelector("[data-tempo]"); if (t) t.textContent = `Tempo decorrido: ${rotuloTempo(Date.now() - s.iniciouEm)}`; }, 1000);
  }
  function pararTempo() { s.executando = false; s.fimEm = Date.now(); clearInterval(s.timer); }
  const rotuloTempo = (ms) => { const seg = Math.max(0, Math.round(ms / 1000)); return seg < 60 ? `${seg} s` : `${Math.floor(seg / 60)} min ${String(seg % 60).padStart(2, "0")} s`; };
  const expirou = (r) => { if (deps.ehSessaoExpirada(r)) { pararTempo(); deps.sessaoExpirada(r); return true; } return false; };

  function adicionar(arquivos) {
    for (const arquivo of arquivos) {
      s.contador += 1;
      s.itens.push(novoItem({ arquivo, formatos: dados.formatos ?? [], competencia, canal, indice: `${Date.now().toString(36)}${s.contador}` }));
    }
    saida(`${arquivos.length} arquivo(s) na fila. Confira o tipo e o período de cada um antes de enviar.`);
    desenhar();
  }

  async function enviarFila() {
    iniciarTempo(); saida("Enviando e lendo os arquivos…");
    const alvo = s.itens.filter((i) => i.etapa === ETAPA.ESCOLHIDO && validarItem(i, { competencia, formatos: dados.formatos ?? [], historico: dados.historico ?? [], fila: s.itens }).pronto);
    for (const it of alvo) {
      it.etapa = ETAPA.ENVIANDO; it.mensagem = ""; desenhar();
      let corpo;
      try { corpo = { tipoRelatorio: it.tipoRelatorio, periodoInicio: it.periodoInicio, periodoFim: it.periodoFim, arquivoBase64: await deps.arquivoEmBase64(it.arquivo), nomeArquivo: it.nome, tipoMime: it.arquivo.type || "", ...(it.substitui ? { substitui: it.substitui } : {}) }; }
      catch { it.etapa = ETAPA.ERRO; it.mensagem = "Não foi possível ler o arquivo no navegador: nada foi enviado."; continue; }
      if (deps.lojaIfood && it.tipoRelatorio === "IFOOD_CONCILIACAO") corpo.lojaIfood = deps.lojaIfood;
      const r = await post("/importacao/receber", corpo);
      if (expirou(r)) return;
      if (!r.ok) { it.etapa = ETAPA.ERRO; it.mensagem = `${r.mensagem || "O servidor recusou o envio."} Nada foi gravado.`; desenhar(); continue; }
      const imp = r.dados.importacao ?? {};
      it.importacaoId = imp.id ?? null; it.impressaoPrevia = imp.impressaoPrevia ?? null; it.previa = r.dados.previa ?? imp.previa ?? null;
      if (imp.estado === "REJEITADO" || it.previa?.reconhecido === false) { it.etapa = ETAPA.REJEITADO; it.mensagem = it.previa?.erros?.[0]?.mensagem ?? "O servidor não reconheceu este arquivo como o relatório escolhido. Confira o tipo e o período."; }
      else if (["IMPORTADO", "IMPORTADO_COM_PENDENCIAS"].includes(imp.estado)) { it.etapa = APLICACAO_PROPRIA[it.tipoRelatorio] ? ETAPA.PENDENTE_DE_DECISAO : ETAPA.CONFIRMADO; it.mensagem = "Este arquivo já tinha sido importado: nada foi duplicado."; }
      else { it.etapa = ETAPA.PREVIA; if (r.dados.repetido) it.mensagem = "Este mesmo arquivo já havia sido enviado: usando a importação existente."; }
      // 04/12 — loja do iFood identificada pelo CONTEÚDO; arquivo de outra loja nunca é confirmado nesta área.
      const lojas = it.previa?.lojasNoArquivo ?? [];
      const nomeLoja = (k) => deps.nomesLojasIfood?.[k] ?? k;
      if (lojas.length) it.mensagem = `${it.mensagem ? `${it.mensagem} ` : ""}Loja identificada no arquivo: ${lojas.map(nomeLoja).join(", ")}.`;
      const conf = r.dados.conferenciaDaLoja;
      if (conf && !conf.confere) { it.lojaErrada = true; it.etapa = ETAPA.REJEITADO; it.mensagem = `${conf.lojaSugerida ? `Este arquivo é da loja ${nomeLoja(conf.lojaSugerida)}, não da loja desta aba. Abra a aba ${nomeLoja(conf.lojaSugerida)} e envie por lá.` : conf.mensagem} Nada foi importado.`; }
      desenhar();
    }
    pararTempo(); saida("Prévias prontas. Confira, marque a confirmação e siga para o próximo passo.", "ok"); desenhar();
  }

  async function confirmarFila() {
    iniciarTempo(); saida("Confirmando as importações…");
    const f = s.flags;
    for (const it of s.itens.filter((i) => i.etapa === ETAPA.PREVIA && i.importacaoId && !(i.previa?.totalErros > 0))) {
      it.etapa = ETAPA.CONFIRMANDO; desenhar();
      const pend = (it.previa?.totalDivergencias ?? 0) > 0 || (it.previa?.contagens?.conflitos ?? 0) > 0;
      const r = await post("/importacao/confirmar", { importacao: it.importacaoId, impressaoPrevia: it.impressaoPrevia, ...(deps.lojaIfood && it.tipoRelatorio === "IFOOD_CONCILIACAO" ? { lojaIfood: deps.lojaIfood } : {}), ...(pend && f.aceitoPend ? { aceitarPendencias: true, justificativa: String(f.justificativa ?? "").trim() } : {}) });
      if (expirou(r)) return;
      if (!r.ok) { it.etapa = ETAPA.PREVIA; it.mensagem = `${r.mensagem || "A confirmação foi recusada."} Nada entrou no Financeiro.`; desenhar(); continue; }
      it.etapa = APLICACAO_PROPRIA[it.tipoRelatorio] ? ETAPA.PENDENTE_DE_DECISAO : ETAPA.CONFIRMADO;
      it.mensagem = APLICACAO_PROPRIA[it.tipoRelatorio] ? "Importação confirmada. A aplicação deste relatório pede a conferência própria (decisão humana)." : "Importação confirmada. Falta aplicar ao Financeiro.";
      desenhar();
    }
    s.flags = { ...s.flags, confirmo: false }; pararTempo(); saida("Confirmação concluída.", "ok"); desenhar();
  }

  async function aplicarFila() {
    iniciarTempo(); saida("Gerando e aplicando as propostas…");
    for (const it of s.itens.filter((i) => (i.etapa === ETAPA.CONFIRMADO || i.etapa === ETAPA.INCOMPLETO) && !APLICACAO_PROPRIA[i.tipoRelatorio])) {
      const retomando = it.etapa === ETAPA.INCOMPLETO; // propostas já existem no servidor: só continua a aplicar (gerar é idempotente, mas não é preciso)
      it.etapa = ETAPA.GERANDO; it.mensagem = ""; desenhar();
      const g = retomando ? { ok: true } : await post("/propostas/gerar", { importacao: it.importacaoId });
      if (expirou(g)) return;
      if (!g.ok) { it.etapa = ETAPA.ERRO; it.mensagem = `${g.mensagem || "Não foi possível gerar as propostas."} Nada foi aplicado.`; desenhar(); continue; }
      it.etapa = ETAPA.APLICANDO; desenhar();
      let modoReserva = false;
      for (let volta = 0; volta < MAX_LOTES; volta += 1) {
        const r = await post("/propostas/aprovar-e-aplicar-prontas", { importacao: it.importacaoId });
        if (expirou(r)) return;
        if (!r.ok) { it.etapa = ETAPA.INCOMPLETO; it.mensagem = `${r.mensagem || "A aplicação parou."} O que já foi aplicado continua aplicado; você pode tentar de novo.`; break; }
        const x = r.dados ?? {};
        it.aplicadas += x.aplicadas ?? 0; it.restantes = x.restantes ?? 0; it.falhas.push(...(x.falhas ?? []).slice(0, 50 - it.falhas.length));
        if (x.modo === "reserva-individual") modoReserva = true;
        desenhar();
        if (!(x.restantes > 0) || !(x.aplicadas > 0)) break; // terminou, ou nada mais pôde ser aplicado nesta rodada
      }
      if (it.etapa === ETAPA.APLICANDO) {
        const res = await deps.lerJson(deps.urlConsulta("/api/fv2/importacao-resultado", { importacao: it.importacaoId }), cab());
        if (res.ok) s.resultados[it.importacaoId] = res.dados;
        const pendentes = res.ok ? res.dados.pendentes : it.restantes;
        // só é "Aplicado" quando o SERVIDOR confirma que não resta proposta aguardando; qualquer pendência mantém a importação retomável
        it.etapa = res.ok && !(pendentes > 0) && !it.falhas.length ? ETAPA.CONCLUIDO : ETAPA.INCOMPLETO;
        it.restantes = pendentes ?? it.restantes;
        it.mensagem = [modoReserva ? "Parte do lote caiu para o processamento individual (mais lento, mesmo resultado)." : "", it.falhas.length ? "Há propostas que o servidor não aplicou: veja a Central de Conferências." : "", pendentes > 0 ? `${pendentes} proposta(s) ainda aguardando aplicação (revisão ou falha): a importação NÃO está concluída. Revise na Central de Conferências e use Gerar e aplicar de novo.` : "", !res.ok ? "Não foi possível conferir o resultado no servidor: tratada como incompleta." : ""].filter(Boolean).join(" ");
      }
      desenhar();
    }
    s.flags = { ...s.flags, confirmoAplicar: false }; pararTempo(); saida("Aplicação concluída. Atualize a cobertura para ver o calendário e o histórico.", "ok"); desenhar();
  }

  // ---- eventos
  const zona = $("[data-zona]");
  zona.addEventListener("dragover", (e) => { e.preventDefault(); zona.classList.add("centro-zona--sobre"); });
  zona.addEventListener("dragleave", () => zona.classList.remove("centro-zona--sobre"));
  zona.addEventListener("drop", (e) => { e.preventDefault(); zona.classList.remove("centro-zona--sobre"); if (e.dataTransfer?.files?.length) adicionar([...e.dataTransfer.files]); });
  zona.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target === zona) { e.preventDefault(); $("[data-arquivos]").click(); } });
  $("[data-arquivos]").addEventListener("change", (e) => { if (e.target.files?.length) adicionar([...e.target.files]); e.target.value = ""; });
  el.addEventListener("change", (e) => {
    const campo = e.target.closest?.("[data-campo]");
    if (campo) {
      const it = s.itens.find((x) => x.id === campo.closest("[data-item]")?.dataset.item);
      if (!it) return;
      it[campo.dataset.campo] = campo.value;
      if (campo.dataset.campo === "tipoRelatorio") { it.confianca = "MANUAL"; it.substitui = ""; }
      if (campo.dataset.campo.startsWith("periodo")) it.periodoSugerido = false;
      desenhar();
      return;
    }
    const f = s.flags;
    if (e.target.matches("[data-confirmo]")) f.confirmo = e.target.checked;
    else if (e.target.matches("[data-aceito-pendencias]")) f.aceitoPend = e.target.checked;
    else if (e.target.matches("[data-confirmo-aplicar]")) f.confirmoAplicar = e.target.checked;
    else return;
    atualizarBotoes();
  });
  el.addEventListener("input", (e) => { if (e.target.matches("[data-justificativa]")) { s.flags.justificativa = e.target.value; atualizarBotoes(); } });
  el.addEventListener("click", (e) => {
    const rem = e.target.closest("[data-remover]");
    if (rem) { s.itens = s.itens.filter((x) => x.id !== rem.dataset.remover); desenhar(); return; }
    if (e.target.closest("[data-enviar-fila]") && !s.executando) { enviarFila(); return; }
    if (e.target.closest("[data-confirmar-fila]") && !s.executando) { confirmarFila(); return; }
    if (e.target.closest("[data-aplicar-fila]") && !s.executando) { aplicarFila(); return; }
    if (e.target.closest("[data-limpar-fila]")) { s.itens = []; s.resultados = {}; s.iniciouEm = null; s.flags = {}; saida(""); desenhar(); return; }
    if (e.target.closest("[data-atualizar-cobertura]")) { deps.recarregar(); return; }
    const novo = e.target.closest("[data-retomar-item]");
    if (novo) { const it = s.itens.find((x) => x.id === novo.dataset.retomarItem); if (it) { it.etapa = ETAPA.CONFIRMADO; it.mensagem = ""; it.falhas = []; desenhar(); } }
  });
  // RETOMADA PELO SERVIDOR (não só pelo navegador): importações já confirmadas desta fonte cujas propostas ainda aguardam aplicação
  // voltam à fila como "Aplicação incompleta", mesmo em outro navegador, aba ou depois de fechar a página.
  async function recuperarDoServidor() {
    if (s.recuperado) return; s.recuperado = true;
    const candidatas = (dados.historico ?? []).filter((h) => ["IMPORTADO", "IMPORTADO_COM_PENDENCIAS"].includes(h.estado) && !APLICACAO_PROPRIA[h.tipoRelatorio] && !s.itens.some((i) => i.importacaoId === h.id)).slice(0, 15);
    let mudou = false;
    for (const h of candidatas) {
      const res = await deps.lerJson(deps.urlConsulta("/api/fv2/importacao-resultado", { importacao: h.id }), cab());
      if (!res.ok || !(res.dados.propostas?.total > 0) || !(res.dados.pendentes > 0)) continue;
      const aplicadas = res.dados.propostas.porEstado?.APLICADA ?? 0;
      s.itens.push({ ...restaurarFila(JSON.stringify([{ importacaoId: h.id, nome: h.relatorio, tipoRelatorio: h.tipoRelatorio, periodoInicio: h.periodoInicio, periodoFim: h.periodoFim, etapa: ETAPA.INCOMPLETO, aplicadas, restantes: res.dados.pendentes }]), canal)[0], mensagem: `Recuperada do servidor: ${res.dados.pendentes} proposta(s) ainda aguardando aplicação. Use Gerar e aplicar para continuar.` });
      s.resultados[h.id] = res.dados; mudou = true;
    }
    if (mudou) desenhar();
  }
  desenhar();
  recuperarDoServidor();
  return { itens: () => s.itens, recuperado: () => recuperarDoServidor(), adicionar, enviarFila, confirmarFila, aplicarFila };
}

/** Só para testes: descarta as sessões guardadas em memória. */
export const _limparSessoes = () => sessoes.clear();
