// Centro de Importações 3.0 — CONTROLADOR. Liga a lógica pura e a apresentação às ações do servidor.
// Um arquivo por vez (o servidor tem 512 MB e aceita UMA operação pesada por vez): o envio múltiplo vira uma fila sequencial.
// Selecionar → o sistema reconhece e analisa sozinho → o operador aplica as atualizações seguras com um clique.
import {
  CHAVE_DE_RETOMADA, ESTADO, aplicarIdentificacao, classificarPrevia, completarPeriodos, destinoDe, novoItem, ordemDeProcessamento, precisaDePeriodo,
  recusaLocal, restaurar, serializar, soNoNavegador,
} from "./centroUnificadoLogica.js";
import { acoes, centralDePendencias, historico, listaDeArquivos, passos, previaUnificada, progresso } from "./telasCentroUnificado.js";

const sessoes = new Map();
const MAX_LOTES = 400; // teto do laço de aplicação (cada chamada aplica até 400 propostas)
const TENTATIVAS_SE_OCUPADO = 10; // outra empresa importando ao mesmo tempo: espera a vez (3 s, 6 s, … até ~2 min e meio)
const RETOMADA_DO_SERVIDOR_DIAS = 7; // igual à retenção do armazenamento privado das importações

/**
 * deps = { dados (de /centro-importacoes), unidade(), cabecalhos(), csrf(), enviar(url, corpo, cab), lerJson(url, cab), urlConsulta(caminho, params),
 *          arquivoEmBase64(arquivo), ehSessaoExpirada(r), sessaoExpirada(r), armazenamento, nomesLojas?, esperar?(ms), agora?() }
 */
export function montarCentroUnificado(raiz, deps) {
  const el = raiz.querySelector("[data-centro-unificado]");
  if (!el) return null;
  const chave = CHAVE_DE_RETOMADA(deps.unidade());
  const esperar = deps.esperar ?? ((ms) => new Promise((ok) => setTimeout(ok, ms)));
  const agora = deps.agora ?? (() => Date.now());
  let s = sessoes.get(chave);
  if (!s) {
    s = { itens: restaurar(deps.armazenamento?.getItem(chave)), executando: false, etapa: null, ultimaEtapa: "", parar: false, confirmo: false, justificativa: "", contador: 0, inicio: null, timer: null };
    sessoes.set(chave, s);
  }
  const $ = (sel) => el.querySelector(sel);
  const cab = () => ({ ...deps.cabecalhos(), "x-fv2-csrf": deps.csrf() ?? "" });
  const saida = (t, estado = "") => { const r = $("[data-resultado]"); if (r) { r.textContent = t; r.dataset.estado = estado; } };
  const salvar = () => { try { const t = serializar(s.itens); if (t === "[]") deps.armazenamento?.removeItem(chave); else deps.armazenamento?.setItem(chave, t); } catch { /* sem armazenamento: só não retoma */ } };
  const ctx = () => ({ relatorios: deps.dados?.relatorios ?? [], nomesLojas: deps.nomesLojas ?? {}, acoes: deps.dados?.acoes ?? {}, executando: s.executando, justificativa: s.justificativa });

  function desenhar() {
    $("[data-passos]").innerHTML = passos(s.itens);
    $("[data-progresso]").innerHTML = progresso(s);
    $("[data-arquivos-lista]").innerHTML = listaDeArquivos(s.itens, ctx());
    $("[data-previa]").innerHTML = previaUnificada(s.itens, deps.nomesLojas ?? {});
    $("[data-acoes]").innerHTML = acoes(s, ctx());
    $("[data-pendencias]").innerHTML = centralDePendencias(s.itens, ctx());
    $("[data-historico]").innerHTML = historico(deps.dados?.historico ?? []);
    const ret = s.itens.filter((i) => i.retomado);
    $("[data-retomada]").innerHTML = ret.length ? `<p class="aviso" role="status">${ret.length} importação(ões) deste lote continuam no servidor: siga de onde parou.</p>` : "";
    atualizarTempo();
    salvar();
  }
  function atualizarTempo() { const t = $("[data-tempo]"); if (t && s.inicio) { const seg = Math.round((agora() - s.inicio) / 1000); t.textContent = seg < 60 ? `${seg} s` : `${Math.floor(seg / 60)} min ${String(seg % 60).padStart(2, "0")} s`; } }

  /** Chamada ao servidor com nova tentativa quando ele está ocupado com outra operação pesada (nada foi feito nesse caso). */
  async function post(acao, corpo) {
    for (let n = 1; ; n += 1) {
      const r = await deps.enviar(`/api/fv2/acoes${acao}`, { ...corpo, confirmar: true, unidade: deps.unidade() }, cab());
      if (r.ok || (r.erro ?? r.codigo) !== "SERVIDOR_OCUPADO" || n >= TENTATIVAS_SE_OCUPADO) return r;
      saida("O servidor está terminando outra operação pesada. Aguardando a vez…");
      await esperar(Math.min(3000 * n, 20000));
    }
  }
  const expirou = (r) => { if (deps.ehSessaoExpirada(r)) { encerrar("Sessão expirada: entre de novo; o que já foi feito continua no servidor."); deps.sessaoExpirada(r); return true; } return false; };

  async function etapa(nome, alvo, fn, fim) {
    s.executando = true; s.etapa = nome; s.parar = false; s.inicio ??= agora();
    for (const it of s.itens) { it.etapaDoLote = alvo.includes(it) ? nome : null; it.concluidoNaEtapa = false; }
    clearInterval(s.timer); s.timer = setInterval(atualizarTempo, 1000);
    desenhar();
    for (const it of alvo) {
      if (s.parar) break;
      const continuar = await fn(it);
      it.concluidoNaEtapa = true;
      desenhar();
      if (continuar === false) return; // sessão expirada
    }
    encerrar(s.parar ? "Parado a pedido: o que já foi feito continua; os demais arquivos esperam." : fim);
  }
  function encerrar(msg) { s.executando = false; s.ultimaEtapa = msg; s.inicio = null; clearInterval(s.timer); saida(msg, "ok"); desenhar(); }

  // ---- 1) reconhecer pelo conteúdo
  async function identificar() {
    if (s.executando) return; // uma sequência por vez: arquivos soltos durante o processamento entram no fim dela
    const alvo = s.itens.filter((i) => i.estado === ESTADO.NA_FILA);
    if (!alvo.length) return;
    await etapa("identificar", alvo, async (it) => {
      const recusa = recusaLocal(it);
      if (recusa) { it.estado = ESTADO.NAO_RECONHECIDO; it.mensagem = recusa; return true; }
      it.estado = ESTADO.IDENTIFICANDO; desenhar();
      let b64;
      try { b64 = await deps.arquivoEmBase64(it.arquivo); } catch { it.estado = ESTADO.ERRO; it.mensagem = "Não foi possível ler o arquivo no navegador: nada foi enviado."; return true; }
      const r = await post("/importacao/identificar", { arquivoBase64: b64, nomeArquivo: it.nome });
      if (expirou(r)) return false;
      if (!r.ok) { it.estado = ESTADO.ERRO; it.mensagem = `${r.mensagem || "O servidor não conseguiu ler o arquivo."} Nada foi gravado.`; return true; }
      aplicarIdentificacao(it, r.dados);
      return true;
    }, "Arquivos reconhecidos.");
    completarPeriodos(s.itens);
    desenhar();
    // Passo 2 automático: o que foi reconhecido (com período) já segue para a análise.
    if (s.itens.some((i) => i.estado === ESTADO.IDENTIFICADO && !precisaDePeriodo(i))) await analisar();
    if (s.itens.some((i) => i.estado === ESTADO.NA_FILA)) await identificar(); // soltos enquanto processava
  }

  // ---- 2) analisar (prévia de cada arquivo; nada é gravado no Financeiro)
  async function analisar() {
    if (s.executando) return;
    const alvo = ordemDeProcessamento(s.itens.filter((i) => i.estado === ESTADO.IDENTIFICADO && !precisaDePeriodo(i)));
    if (!alvo.length) return;
    await etapa("analisar", alvo, async (it) => {
      it.estado = ESTADO.ANALISANDO; it.mensagem = ""; desenhar();
      let b64;
      try { b64 = await deps.arquivoEmBase64(it.arquivo); } catch { it.estado = ESTADO.ERRO; it.mensagem = "Não foi possível ler o arquivo no navegador."; return true; }
      const r = await post("/importacao/receber", { tipoRelatorio: it.tipoRelatorio, periodoInicio: it.periodoInicio, periodoFim: it.periodoFim, arquivoBase64: b64, nomeArquivo: it.nome, tipoMime: it.arquivo?.type || "" });
      if (expirou(r)) return false;
      if (!r.ok) { it.estado = ESTADO.ERRO; it.mensagem = `${r.mensagem || "O servidor recusou o arquivo."} Nada foi gravado.`; return true; }
      const imp = r.dados.importacao ?? {};
      it.importacaoId = imp.id ?? null; it.impressaoPrevia = imp.impressaoPrevia ?? null; it.previa = r.dados.previa ?? imp.previa ?? null;
      it.guarda = r.dados.guarda ?? null; // onde o servidor guardou o arquivo (durável ou só 30 min)
      if (it.previa?.lojasNoArquivo?.length) it.lojas = it.previa.lojasNoArquivo;
      if (["IMPORTADO", "IMPORTADO_COM_PENDENCIAS"].includes(imp.estado)) { it.estado = ESTADO.JA_ESTAVA; it.mensagem = "Este arquivo já tinha sido gravado: nada foi duplicado."; return true; }
      it.decisao = classificarPrevia(it.previa, it.tipoRelatorio);
      if (imp.estado === "REJEITADO" || it.decisao.decisao === "ERRO") { it.estado = ESTADO.ANALISADO; it.decisao = { decisao: "ERRO", motivos: it.decisao.motivos ?? [] }; return true; }
      if (it.decisao.decisao === "JA_ESTAVA") { it.estado = ESTADO.JA_ESTAVA; it.mensagem = "Tudo deste arquivo já está no sistema."; return true; }
      it.estado = it.decisao.decisao === "DECISAO" ? ESTADO.PENDENTE : ESTADO.ANALISADO;
      return true;
    }, "Análise concluída. Confira a prévia e aplique as atualizações seguras.");
  }

  // ---- 3) aplicar o que é seguro
  async function confirmar(it, { aceitarDivergencias = false } = {}) {
    it.estado = ESTADO.CONFIRMANDO; desenhar();
    const comDivergencia = (it.previa?.totalDivergencias ?? 0) > 0 || aceitarDivergencias;
    const r = await post("/importacao/confirmar", { importacao: it.importacaoId, impressaoPrevia: it.impressaoPrevia, ...(comDivergencia ? { aceitarPendencias: true, justificativa: s.justificativa.trim() } : {}) });
    if (expirou(r)) return null;
    if (!r.ok) { it.estado = ESTADO.ERRO; it.falhouAo = "CONFIRMAR"; it.mensagem = `${r.mensagem || "A gravação foi recusada."} Nada deste arquivo entrou.`; return false; }
    return true;
  }
  async function aplicarPropostas(it) {
    it.estado = ESTADO.APLICANDO; desenhar();
    const g = await post("/propostas/gerar", { importacao: it.importacaoId });
    if (expirou(g)) return null;
    if (!g.ok) { it.estado = ESTADO.PENDENTE; it.mensagem = `Gravado, mas as propostas não foram geradas: ${g.mensagem || "erro"}. Use Gerar e aplicar na Central de Conferências.`; return true; }
    for (let volta = 0; volta < MAX_LOTES; volta += 1) {
      const r = await post("/propostas/aprovar-e-aplicar-prontas", { importacao: it.importacaoId });
      if (expirou(r)) return null;
      if (!r.ok) { it.estado = ESTADO.PENDENTE; it.mensagem = `${r.mensagem || "A aplicação parou."} O que já foi aplicado continua aplicado.`; return true; }
      it.aplicadas += r.dados?.aplicadas ?? 0; it.restantes = r.dados?.restantes ?? 0; desenhar();
      if (!(it.restantes > 0) || !(r.dados?.aplicadas > 0)) break;
    }
    const res = await deps.lerJson(deps.urlConsulta("/api/fv2/importacao-resultado", { importacao: it.importacaoId }), cab());
    const pendentes = res.ok ? res.dados?.pendentes ?? 0 : it.restantes;
    it.estado = res.ok && !(pendentes > 0) ? ESTADO.APLICADO : ESTADO.PENDENTE;
    // Nada gerado nem pendente: relatório de CONFERÊNCIA (ex.: SWF 45 e 03 comprovam o 76) — não diz "aplicado" sem ter lançado nada.
    if (it.estado === ESTADO.APLICADO && !(it.aplicadas > 0)) { it.aplicacao = { soConferencia: true }; it.mensagem = "Gravado: este relatório serve de conferência e não gera lançamento próprio."; return true; }
    it.mensagem = it.estado === ESTADO.APLICADO ? `${it.aplicadas} atualização(ões) aplicada(s).` : `${pendentes ?? "Algumas"} proposta(s) aguardam revisão na Central de Conferências; o restante foi aplicado.`;
    return true;
  }
  async function aplicarIfood(it) {
    it.estado = ESTADO.APLICANDO; desenhar();
    const p = await deps.lerJson(deps.urlConsulta("/api/fv2/previa-conciliacao-ifood", { importacao: it.importacaoId }), cab());
    if (!p.ok) { it.estado = ESTADO.PENDENTE; it.mensagem = "Gravado. Não foi possível montar a conferência do iFood agora: aplique pela Central iFood."; return true; }
    if (!p.dados?.podeAplicar) { it.estado = ESTADO.PENDENTE; it.mensagem = `Gravado. A aplicação ao Financeiro está bloqueada: ${p.dados?.bloqueios?.[0]?.mensagem ?? "confira na Central iFood"}.`; return true; }
    const r = await post("/importacao/ifood-conciliacao/aplicar", { importacao: it.importacaoId, justificativa: s.justificativa.trim() });
    if (expirou(r)) return null;
    if (!r.ok) { it.estado = ESTADO.PENDENTE; it.mensagem = `Gravado, mas a aplicação foi recusada: ${r.mensagem || "erro"}.`; return true; }
    it.aplicacao = { parcial: !!r.dados?.parcial, retidos: p.dados?.retidos ?? [] };
    it.estado = ESTADO.APLICADO;
    it.mensagem = r.dados?.repetido ? "A conciliação do iFood já estava aplicada." : it.aplicacao.parcial ? `Aplicado. ${it.aplicacao.retidos.length} lançamento(s) sem classificação ficaram retidos, só com o ciclo de repasse deles.` : "Conciliação do iFood aplicada.";
    return true;
  }
  async function aplicarItem(it) {
    const destino = destinoDe(it.tipoRelatorio);
    if (destino === "PROPOSTAS") return aplicarPropostas(it);
    if (destino === "IFOOD") return aplicarIfood(it);
    it.estado = ESTADO.PENDENTE;
    const aClassificar = (it.previa?.divergencias ?? []).filter((d) => d.codigo === "VALOR_A_CLASSIFICAR").length || (it.previa?.divergenciasPorCodigo?.VALOR_A_CLASSIFICAR ?? 0);
    if (it.tipoRelatorio === "SWF_SANGRIAS") { it.mensagem = `Sangrias gravadas. O lançamento é feito na tela Sangrias do SWF (você escolhe quais e em qual competência)${aClassificar ? `; ${aClassificar} retirada(s) sem regra aguardam a sua classificação lá` : ""}.`; return true; }
    it.mensagem = it.tipoRelatorio === "UNICRED_EXTRATO" ? "Extrato gravado. A conciliação com os lançamentos é feita na Conciliação bancária (sugestões, sem efeito automático)." : "Relatório gravado. Vincule a loja e aplique na tela da 99Food (decisão humana).";
    return true;
  }
  async function aplicar() {
    if (s.executando) return;
    if (String(s.justificativa ?? "").trim().length < 5 || !s.confirmo) return;
    const alvo = ordemDeProcessamento(s.itens.filter((i) => (i.estado === ESTADO.ANALISADO && i.decisao?.decisao === "SEGURO") || (i.estado === ESTADO.PENDENTE && i.reaplicavel)));
    // A conciliação do iFood é da unidade (todas as lojas): grava todos os arquivos do iFood e aplica UMA vez, no fim.
    let ultimoIfood = null;
    await etapa("aplicar", alvo, async (it) => {
      const ok = it.reaplicavel ? true : await confirmar(it);
      if (ok === null) return false;
      if (!ok) return true;
      it.reaplicavel = false;
      if (destinoDe(it.tipoRelatorio) === "IFOOD") { ultimoIfood = it; it.estado = ESTADO.CONFIRMANDO; it.mensagem = "Gravado. A conferência do iFood é aplicada depois de gravar todos os arquivos do iFood."; return true; }
      return (await aplicarItem(it)) !== null;
    }, "Atualizações seguras aplicadas.");
    if (ultimoIfood && !s.parar) {
      s.executando = true; s.etapa = "aplicar"; desenhar();
      const r = await aplicarIfood(ultimoIfood);
      for (const it of s.itens.filter((i) => destinoDe(i.tipoRelatorio) === "IFOOD" && i.estado === ESTADO.CONFIRMANDO && i !== ultimoIfood)) { it.estado = ultimoIfood.estado; it.mensagem = ultimoIfood.mensagem; it.aplicacao = null; }
      if (r !== null) encerrar("Atualizações seguras aplicadas.");
    }
    s.confirmo = false; desenhar();
  }
  /** Pendência de divergência: o operador aceita gravar só os registros novos (o que já está gravado não é regravado). */
  async function soNovos(id) {
    const it = s.itens.find((x) => x.id === id);
    if (!it || s.executando || String(s.justificativa ?? "").trim().length < 5) return;
    await etapa("aplicar", [it], async () => {
      const ok = await confirmar(it, { aceitarDivergencias: true });
      if (ok === null) return false;
      if (!ok) return true;
      it.decisao = { ...it.decisao, decisao: "SEGURO" };
      return (await aplicarItem(it)) !== null;
    }, "Registros novos gravados; os divergentes ficaram como estavam.");
  }

  /** Falha recuperável: refaz só o passo que falhou (o servidor é idempotente: o mesmo arquivo cai na mesma importação). */
  async function tentarDeNovo(id) {
    const it = s.itens.find((x) => x.id === id);
    if (!it || s.executando || it.estado !== ESTADO.ERRO) return;
    // Sem importação (ou o servidor não tem mais o arquivo): envia de novo, se o arquivo ainda estiver neste navegador.
    const reenviar = !it.importacaoId || /envie o mesmo arquivo|não está mais guardado|não fica guardado/i.test(it.mensagem ?? "");
    if (reenviar) {
      if (!it.arquivo) { it.mensagem = "O servidor não tem mais este arquivo e ele não está neste navegador: escolha o arquivo de novo."; desenhar(); return; }
      it.estado = it.tipoRelatorio ? ESTADO.IDENTIFICADO : ESTADO.NA_FILA; it.mensagem = ""; it.importacaoId = null; it.decisao = null;
      desenhar();
      if (it.estado === ESTADO.NA_FILA) await identificar(); else await analisar();
      return;
    }
    it.estado = ESTADO.ANALISADO; it.mensagem = "Pronto para tentar a aplicação de novo.";
    if (!it.decisao) it.decisao = { decisao: "SEGURO", motivos: [] };
    desenhar();
  }
  /** Cancelar: o arquivo recebido não é aplicado (a importação fica como estava no servidor, sem efeito no Financeiro). */
  function cancelar(id) {
    const it = s.itens.find((x) => x.id === id);
    if (!it || s.executando) return;
    it.estado = ESTADO.CANCELADO; it.mensagem = "Cancelado: nada deste arquivo foi aplicado ao Financeiro.";
    desenhar();
  }

  function adicionar(arquivos) {
    for (const a of arquivos) { s.contador += 1; s.itens.push(novoItem(a, `${agora().toString(36)}${s.contador}`)); }
    saida(`${arquivos.length} arquivo(s) recebido(s). Reconhecendo pelo conteúdo…`);
    desenhar();
    if (!s.executando) identificar();
  }

  // ---- eventos
  const zona = $("[data-zona]");
  zona.addEventListener("dragover", (e) => { e.preventDefault(); zona.classList.add("cimp-zona--sobre"); });
  zona.addEventListener("dragleave", () => zona.classList.remove("cimp-zona--sobre"));
  zona.addEventListener("drop", (e) => { e.preventDefault(); zona.classList.remove("cimp-zona--sobre"); if (e.dataTransfer?.files?.length) adicionar([...e.dataTransfer.files]); });
  zona.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target === zona) { e.preventDefault(); $("[data-arquivos]").click(); } });
  $("[data-arquivos]").addEventListener("change", (e) => { if (e.target.files?.length) adicionar([...e.target.files]); e.target.value = ""; });
  el.addEventListener("input", (e) => {
    if (e.target.matches("[data-justificativa]")) { s.justificativa = e.target.value; const b = $("[data-aplicar]"); if (b) b.disabled = s.executando || !s.confirmo || s.justificativa.trim().length < 5; el.querySelectorAll("[data-so-novos]").forEach((x) => { x.disabled = s.executando || s.justificativa.trim().length < 5; }); }
  });
  el.addEventListener("change", (e) => {
    if (e.target.matches("[data-confirmo]")) { s.confirmo = e.target.checked; const b = $("[data-aplicar]"); if (b) b.disabled = s.executando || !s.confirmo || String(s.justificativa).trim().length < 5; return; }
    const tipo = e.target.closest("[data-tipo-manual]");
    if (tipo && tipo.value) {
      const it = s.itens.find((x) => x.id === tipo.dataset.tipoManual);
      const rel = (deps.dados?.relatorios ?? []).find((r) => r.tipoRelatorio === tipo.value);
      if (it && rel) { Object.assign(it, { estado: ESTADO.IDENTIFICADO, tipoRelatorio: rel.tipoRelatorio, fonte: rel.fonte, origemDoPeriodo: null, mensagem: "Tipo escolhido manualmente: o servidor confere o layout na análise." }); completarPeriodos(s.itens); desenhar(); }
      return;
    }
    const per = e.target.closest("[data-periodo]");
    if (per) { const it = s.itens.find((x) => x.id === per.dataset.periodo); if (it) { it[per.dataset.campo] = per.value || null; if (it.periodoInicio && it.periodoFim) it.origemDoPeriodo = "INFORMADO"; desenhar(); } }
  });
  el.addEventListener("click", (e) => {
    const rem = e.target.closest("[data-remover]");
    if (rem && !s.executando) { s.itens = s.itens.filter((x) => x.id !== rem.dataset.remover); desenhar(); return; }
    if (e.target.closest("[data-parar]")) { s.parar = true; desenhar(); return; }
    if (e.target.closest("[data-analisar]") && !s.executando) { analisar(); return; }
    if (e.target.closest("[data-aplicar]") && !s.executando) { aplicar(); return; }
    const tn = e.target.closest("[data-tentar]");
    if (tn && !s.executando) { tentarDeNovo(tn.dataset.tentar); return; }
    const cn = e.target.closest("[data-cancelar]");
    if (cn && !s.executando) { cancelar(cn.dataset.cancelar); return; }
    const sn = e.target.closest("[data-so-novos]");
    if (sn && !s.executando) { soNovos(sn.dataset.soNovos); return; }
    if (e.target.closest("[data-limpar]") && !s.executando) { s.itens = []; s.ultimaEtapa = ""; s.confirmo = false; saida(""); desenhar(); }
  });

  // Retomada pelo SERVIDOR: importações deste centro analisadas e ainda não gravadas (outra aba, outro navegador, página fechada).
  function recuperarDoServidor() {
    const limite = new Date(agora() - RETOMADA_DO_SERVIDOR_DIAS * 86400000).toISOString();
    for (const h of deps.dados?.historico ?? []) {
      if (h.estado !== "PRONTO_PARA_IMPORTAR" || !h.impressaoPrevia || String(h.criadoEm) < limite) continue;
      const ja = s.itens.find((i) => i.importacaoId === h.id);
      // A contagem do SERVIDOR manda (a confirmação precisa saber se há aviso a aceitar), mesmo quando a decisão veio da retomada local.
      if (ja && ja.decisao) { ja.previa = { ...(ja.previa ?? { divergencias: [], contagens: {} }), totalErros: h.erros, totalDivergencias: h.divergencias }; continue; }
      const it = ja ?? restaurar(JSON.stringify([{ importacaoId: h.id, nome: h.relatorio ?? h.tipoRelatorio, tipoRelatorio: h.tipoRelatorio, fonte: h.fonte, periodoInicio: h.periodoInicio, periodoFim: h.periodoFim, estado: "ANALISADO", impressaoPrevia: h.impressaoPrevia }]))[0];
      if (!ja) it.id = `h${h.id}`;
      it.previa = { totalErros: h.erros, totalDivergencias: h.divergencias, divergencias: [], contagens: {} };
      it.decisao = h.erros > 0 ? { decisao: "ERRO", motivos: [] } : h.divergencias > 0 ? { decisao: "DECISAO", motivos: [`${h.divergencias} divergência(s) na análise anterior.`], novos: 0, conflitosReais: 0 } : { decisao: "SEGURO", motivos: [] };
      if (it.decisao.decisao === "DECISAO") it.estado = ESTADO.PENDENTE;
      it.mensagem = "Analisado antes e ainda não gravado: continua de onde parou.";
      if (!ja) s.itens.push(it);
    }
  }
  recuperarDoServidor();
  // Sair da tela com arquivo ainda só no navegador (ou no meio do processamento): o navegador pergunta antes.
  if (!s.avisoDeSaida && deps.janela?.addEventListener) {
    s.avisoDeSaida = (e) => { if (s.executando || s.itens.some(soNoNavegador)) { e.preventDefault(); e.returnValue = ""; } };
    deps.janela.addEventListener("beforeunload", s.avisoDeSaida);
  }
  desenhar();
  return { itens: () => s.itens, adicionar, identificar, analisar, aplicar, soNovos, tentarDeNovo, cancelar, estado: () => s };
}

/** Só para testes. */
export const _limparSessoes = () => sessoes.clear();
