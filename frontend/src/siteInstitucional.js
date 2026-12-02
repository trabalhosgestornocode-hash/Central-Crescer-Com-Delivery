// SITE INSTITUCIONAL — aba do Painel Administrativo (mesmo shell, mesma API com Bearer, sem contexto de empresa).
// Gerencia o conteúdo da landing pública (rascunho → revisão → aprovado → publicado), os estudos de caso a partir do
// Núcleo Mentorados, mídias, a central comercial das inscrições, a Hotmart e os indicadores. Cada aba e cada ação
// aparecem conforme as permissões do Site Institucional (o servidor confere tudo de novo).
import { API_BASE } from "./config.js";
import { tokenAtual } from "./supabaseClient.js";

let host = null, api = null, revogado = null;
const st = {
  eu: null, aba: "visao", conteudos: [], selecionado: null, editor: null, midias: null, miniaturas: new Map(),
  inscricoes: { filtros: { ordem: "recentes" }, pagina: 1, vista: "lista", dados: null, kanban: null, detalhe: null, responsaveis: null },
  analise: null, participantes: null, aviso: null,
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pode = (...p) => p.some((x) => st.eu?.permissoes?.includes(x));
const CONTEUDO = ["site.conteudo.editar", "site.conteudo.revisar", "site.conteudo.publicar"];
const fmtData = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");
const fmtValor = (v, unidade) => v == null ? "—" : unidade === "reais" ? `R$ ${Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : unidade === "percentual" ? `${Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%` : Math.round(v).toLocaleString("pt-BR");
const fmtDia = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T12:00:00Z`).toLocaleDateString("pt-BR", { timeZone: "UTC" }) : "—");

async function chamar(rota, opcoes = {}) {
  try { return await api.site(rota, opcoes); }
  catch (e) {
    if (e.status === 403 && /Painel/i.test(e.message)) revogado?.();
    throw e;
  }
}
async function bruto(rota) {
  if (api?.siteBruto) return api.siteBruto(rota);   // homologação local injeta o transporte
  const token = await tokenAtual();
  const r = await fetch(`${API_BASE}/api/v1/administrativo/site-institucional${rota}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!r.ok) throw new Error(`${r.status}`);
  return r;
}
function avisar(texto, tom = "ok") { st.aviso = { texto, tom }; }
const avisoHtml = () => (st.aviso ? `<p class="si-aviso si-aviso--${st.aviso.tom}" role="${st.aviso.tom === "erro" ? "alert" : "status"}">${esc(st.aviso.texto)}</p>` : "");

// ---------------------------------------------------------------------------
// Estrutura
// ---------------------------------------------------------------------------
const SECOES = [
  { id: "visao", rotulo: "Visão geral", perm: ["site.indicadores.ver"] },
  { id: "historia", rotulo: "História da Crescer", tipos: [["bloco", "historia"], ["marco"]], perm: CONTEUDO },
  { id: "equipe", rotulo: "Equipe e fundadores", tipos: [["pessoa"]], perm: CONTEUDO },
  { id: "metodologia", rotulo: "Metodologia", tipos: [["bloco", "metodologia"], ["metodo_fase"]], perm: CONTEUDO },
  { id: "casos", rotulo: "Estudos de caso", tipos: [["bloco", "resultados"], ["caso"]], perm: CONTEUDO },
  { id: "eventos", rotulo: "Eventos", tipos: [["bloco", "eventos"], ["evento"]], perm: CONTEUDO },
  { id: "depoimentos", rotulo: "Depoimentos", tipos: [["bloco", "depoimentos"], ["depoimento"]], perm: CONTEUDO },
  { id: "midias", rotulo: "Galeria de mídias", perm: ["site.midias.gerir"] },
  { id: "inscricoes", rotulo: "Inscrições", perm: ["site.inscricoes.ver", "site.inscricoes.gerir"] },
  { id: "hotmart", rotulo: "Hotmart", perm: ["site.comercial.configurar"] },
  { id: "faq", rotulo: "Perguntas frequentes", tipos: [["faq"]], perm: CONTEUDO },
  { id: "config", rotulo: "Configurações", tipos: [["bloco", "hero"], ["bloco", "tecnologia"], ["bloco", "jornada"], ["bloco", "cta_final"], ["bloco", "contato"], ["bloco", "redes"], ["bloco", "privacidade"]], perm: [...CONTEUDO, "site.comercial.configurar"] },
  { id: "analytics", rotulo: "Analytics", perm: ["site.indicadores.ver"] },
];
const STATUS_C = { rascunho: "Rascunho", revisao: "Em revisão", aprovado: "Aprovado", publicado: "Publicado", arquivado: "Arquivado" };
const ACOES_C = {
  enviar_revisao: { rotulo: "Enviar para revisão", de: ["rascunho"], perm: "site.conteudo.editar" },
  aprovar: { rotulo: "Aprovar", de: ["revisao"], perm: "site.conteudo.revisar", primario: true },
  devolver: { rotulo: "Devolver ao rascunho", de: ["revisao", "aprovado"], perm: "site.conteudo.revisar", motivo: true },
  publicar: { rotulo: "Publicar", de: ["aprovado"], perm: "site.conteudo.publicar", primario: true },
  retirar: { rotulo: "Retirar do ar", de: ["publicado", "rascunho", "revisao", "aprovado"], perm: "site.conteudo.publicar", motivo: true, perigo: true, exigePublicado: true },
  arquivar: { rotulo: "Arquivar", de: ["rascunho", "revisao", "aprovado"], perm: "site.conteudo.editar", perigo: true },
  restaurar: { rotulo: "Restaurar", de: ["arquivado"], perm: "site.conteudo.editar" },
};

// Campos do editor por tipo. t: texto | area | num | data | check | select | midia | midias | video | caso | depos | aut | links | linhas | exibir
const AUT = { k: "autorizacao", t: "aut", r: "Autorização de divulgação" };
const CAMPOS = {
  bloco: (chave) => chave === "contato" ? [{ k: "whatsapp", t: "texto", r: "WhatsApp" }, { k: "email", t: "texto", r: "E-mail" }, { k: "endereco", t: "texto", r: "Endereço" }, { k: "horario", t: "texto", r: "Horário de atendimento" }]
    : chave === "redes" ? [{ k: "instagram", t: "texto", r: "Instagram (https://…)" }, { k: "youtube", t: "texto", r: "YouTube (https://…)" }, { k: "linkedin", t: "texto", r: "LinkedIn (https://…)" }, { k: "site", t: "texto", r: "Outro link (https://…)" }]
      : [{ k: "titulo", t: "texto", r: "Título" }, { k: "subtitulo", t: "area", r: "Subtítulo" }, { k: "texto", t: "area", r: "Texto (parágrafos separados por linha em branco)" }],
  marco: () => [{ k: "ano", t: "texto", r: "Ano ou período" }, { k: "titulo", t: "texto", r: "Título" }, { k: "texto", t: "area", r: "Texto" }, { k: "midiaId", t: "midia", r: "Imagem" }],
  pessoa: () => [{ k: "nome", t: "texto", r: "Nome" }, { k: "papel", t: "texto", r: "Papel" }, { k: "bio", t: "area", r: "Apresentação" }, { k: "midiaId", t: "midia", r: "Foto" }, { k: "fundador", t: "check", r: "Fundador" }, AUT],
  metodo_fase: () => [{ k: "numero", t: "num", r: "Número da fase" }, { k: "nome", t: "texto", r: "Nome" }, { k: "descricaoOficial", t: "area", r: "Descrição oficial" }, { k: "fonte", t: "texto", r: "Fonte da descrição" }, { k: "descricao", t: "area", r: "Como a mentoria trabalha esta fase" }],
  faq: () => [{ k: "pergunta", t: "texto", r: "Pergunta" }, { k: "resposta", t: "area", r: "Resposta" }],
  evento: () => [{ k: "nome", t: "texto", r: "Nome do evento" }, { k: "edicao", t: "texto", r: "Edição" }, { k: "data", t: "data", r: "Data" }, { k: "cidade", t: "texto", r: "Cidade" }, { k: "local", t: "texto", r: "Local" }, { k: "participacao", t: "texto", r: "Tipo de participação (como foi, sem presumir parceria)" }, { k: "descricao", t: "area", r: "Descrição" }, { k: "capaId", t: "midia", r: "Imagem de capa" }, { k: "midias", t: "midias", r: "Fotografias e vídeos" }, { k: "links", t: "links", r: "Links relacionados" }],
  depoimento: () => [{ k: "nome", t: "texto", r: "Nome autorizado" }, { k: "empresa", t: "texto", r: "Empresa" }, { k: "cargo", t: "texto", r: "Cargo" }, { k: "fotoId", t: "midia", r: "Fotografia" }, { k: "texto", t: "area", r: "Depoimento escrito" }, { k: "videoId", t: "video", r: "Vídeo" }, { k: "data", t: "data", r: "Data" }, { k: "casoId", t: "caso", r: "Estudo de caso relacionado" }, AUT],
  caso: () => [{ k: "titulo", t: "texto", r: "Título" }, { k: "identificacao", t: "select", r: "Identificação", opcoes: [["anonimizada", "Anonimizada"], ["real", "Nome real da empresa"]] }, { k: "empresaNome", t: "texto", r: "Nome da empresa (se real)" }, { k: "rotuloAnonimo", t: "texto", r: "Identificação anonimizada (ex.: Hamburgueria em Teresina)" },
    { k: "segmento", t: "texto", r: "Segmento" }, { k: "cidade", t: "texto", r: "Cidade" }, { k: "uf", t: "texto", r: "UF" }, { k: "resumo", t: "area", r: "Resumo" }, { k: "contexto", t: "area", r: "Contexto inicial" }, { k: "desafios", t: "area", r: "Desafios" }, { k: "estrategias", t: "area", r: "Estratégias adotadas" },
    { k: "linhaTempo", t: "linhas", r: "Linha do tempo" }, { k: "exibir", t: "exibir", r: "O que exibir" }, { k: "midias", t: "midias", r: "Fotografias autorizadas" }, { k: "videoId", t: "video", r: "Vídeo" }, { k: "depoimentoIds", t: "depos", r: "Depoimentos" }, AUT],
};
const ROTULO_TIPO = { bloco: "Texto da seção", marco: "Marco", pessoa: "Pessoa", metodo_fase: "Fase", faq: "Pergunta", evento: "Evento", depoimento: "Depoimento", caso: "Estudo de caso" };
const tituloItem = (c) => c.tipo === "bloco" ? (st.eu?.blocos?.[c.chave] ?? c.chave) : (c.dados?.titulo || c.dados?.nome || c.dados?.pergunta || (c.dados?.numero ? `${c.dados.numero}. ${c.dados.nome ?? ""}` : "") || ROTULO_TIPO[c.tipo]);

// ---------------------------------------------------------------------------
// Entrada / saída
// ---------------------------------------------------------------------------
export async function renderSiteInstitucional(alvo, apiPainel, aoAcessoRevogado) {
  host = alvo; api = apiPainel; revogado = aoAcessoRevogado;
  host.onclick = aoClicar; host.onsubmit = aoEnviar; host.onchange = aoMudar;
  host.ondragstart = aoArrastar; host.ondragover = (e) => { if (e.target.closest(".si-coluna")) { e.preventDefault(); e.target.closest(".si-coluna").classList.add("alvo"); } };
  host.ondragleave = (e) => e.target.closest(".si-coluna")?.classList.remove("alvo"); host.ondrop = aoSoltar;
  host.innerHTML = `<div class="si"><p class="si-muted">Carregando o Site Institucional…</p></div>`;
  try { st.eu = await chamar("/eu"); }
  catch (e) { host.innerHTML = `<div class="si"><p class="si-aviso si-aviso--erro" role="alert">${esc(e.message)}</p></div>`; return; }
  const visiveis = SECOES.filter((s) => pode(...s.perm));
  if (!visiveis.some((s) => s.id === st.aba)) st.aba = visiveis[0]?.id ?? null;
  return desenhar();
}
export function sairSiteInstitucional() {
  if (!host) return;
  host.onclick = host.onsubmit = host.onchange = host.ondragstart = host.ondragover = host.ondragleave = host.ondrop = null;
  for (const url of st.miniaturas.values()) URL.revokeObjectURL(url);
  st.miniaturas.clear();
  document.querySelectorAll(".si-modal, .si-gaveta, .si-gaveta-fundo").forEach((n) => n.remove());
  host = null;
}

async function desenhar() {
  if (!host) return;
  const visiveis = SECOES.filter((s) => pode(...s.perm));
  const cab = `<header class="si-cab"><div><h1 class="si-h1" tabindex="-1">Site Institucional</h1><p class="si-lead">Conteúdo da página pública, estudos de caso, mídias e a central comercial das inscrições. Nada vai ao ar sem passar por revisão e publicação.</p></div>
    <div class="si-acoes">${st.eu.modo === "previa" ? '<span class="si-modo">Ambiente de homologação</span>' : ""}${pode(...CONTEUDO) ? '<button type="button" class="si-btn" data-acao="previa">Prévia dos rascunhos</button>' : ""}<a class="si-btn si-btn--quieto" href="/?site" target="_blank" rel="noopener">Ver o site<span class="si-sr"> (nova aba)</span></a></div></header>`;
  if (!visiveis.length) {
    host.innerHTML = `<div class="si">${cab}<div class="si-vazio"><p><strong>Você ainda não tem permissões no Site Institucional.</strong></p><p>Um SuperAdmin concede as permissões em Site Institucional → Configurações.</p></div></div>`;
    return;
  }
  const abas = `<nav class="si-abas" aria-label="Seções do Site Institucional">${visiveis.map((s) => `<button type="button" class="si-aba" data-aba="${s.id}"${s.id === st.aba ? ' aria-current="page"' : ""}>${esc(s.rotulo)}</button>`).join("")}</nav>`;
  host.innerHTML = `<div class="si">${cab}${abas}${avisoHtml()}<div id="si-corpo"><p class="si-muted">Carregando…</p></div></div>`;
  st.aviso = null;
  const corpo = host.querySelector("#si-corpo");
  try {
    const secao = SECOES.find((s) => s.id === st.aba);
    if (secao.tipos) await telaConteudo(corpo, secao);
    else if (st.aba === "visao") await telaVisao(corpo);
    else if (st.aba === "midias") await telaMidias(corpo);
    else if (st.aba === "inscricoes") await telaInscricoes(corpo);
    else if (st.aba === "hotmart") await telaHotmart(corpo);
    else if (st.aba === "analytics") await telaAnalytics(corpo);
    if (st.aba === "config") await telaConfigExtra(corpo);
  } catch (e) {
    corpo.innerHTML = `<p class="si-aviso si-aviso--erro" role="alert">${esc(e.message)}</p>`;
  }
}

// ---------------------------------------------------------------------------
// Conteúdo (lista + editor + fluxo)
// ---------------------------------------------------------------------------
async function telaConteudo(corpo, secao) {
  st.conteudos = await chamar("/conteudos");
  const doTipo = (tipo, chave) => st.conteudos.filter((c) => c.tipo === tipo && (!chave || c.chave === chave));
  const grupos = secao.tipos.map(([tipo, chave]) => {
    const itens = doTipo(tipo, chave);
    const podeCriar = pode("site.conteudo.editar") && (tipo !== "bloco" || !itens.length);
    return `<div class="si-grupo"><span>${esc(chave ? `Texto: ${st.eu.blocos[chave]}` : `${ROTULO_TIPO[tipo]}s`)}</span>${podeCriar ? `<button type="button" class="si-btn si-btn--sm" data-novo="${tipo}"${chave ? ` data-chave="${chave}"` : ""}>${tipo === "bloco" ? "Criar" : "Novo"}</button>` : ""}</div>
      ${itens.length ? `<ul class="si-lista">${itens.map((c) => `<li><button type="button" class="si-item" data-item="${c.id}"${st.selecionado === c.id ? ' aria-current="true"' : ""}><strong>${esc(tituloItem(c))}</strong><span class="si-acoes"><span class="si-chip si-chip--${c.status}">${STATUS_C[c.status]}</span>${c.publicado_versao ? `<span class="si-chip si-chip--ok">No ar: v${c.publicado_versao}</span>` : ""}${c.demonstrativo ? '<span class="si-chip si-chip--demo">Demonstração</span>' : ""}</span></button></li>`).join("")}</ul>` : '<p class="si-sub">Nada cadastrado.</p>'}`;
  }).join("");
  corpo.innerHTML = `<div class="si-grade"><div class="si-bloco">${grupos}</div><div id="si-editor">${st.editor ? "" : '<div class="si-vazio">Escolha um item na lista ou crie um novo.</div>'}</div></div>`;
  if (st.editor) await desenharEditor();
}

function campoHtml(f, v, ctx) {
  const nome = `f-${f.k}`;
  const lab = (inner) => `<label class="si-campo"><span>${esc(f.r)}</span>${inner}</label>`;
  switch (f.t) {
    case "area": return lab(`<textarea name="${nome}">${esc(v ?? "")}</textarea>`);
    case "num": return lab(`<input type="number" name="${nome}" value="${esc(v ?? "")}" min="1" max="9" />`);
    case "data": return lab(`<input type="date" name="${nome}" value="${esc(v ?? "")}" />`);
    case "check": return `<label class="si-check"><input type="checkbox" name="${nome}"${v ? " checked" : ""} /><span>${esc(f.r)}</span></label>`;
    case "select": return lab(`<select name="${nome}">${f.opcoes.map(([val, rot]) => `<option value="${val}"${v === val ? " selected" : ""}>${esc(rot)}</option>`).join("")}</select>`);
    case "midia": return `<div class="si-campo"><span>${esc(f.r)}</span><div class="si-midia-campo" data-midia-campo="${f.k}"><input type="hidden" name="${nome}" value="${esc(v ?? "")}" />${miniaturaHtml(v)}<button type="button" class="si-btn si-btn--sm" data-escolher-midia="${f.k}">Escolher</button>${v ? `<button type="button" class="si-btn si-btn--sm si-btn--quieto" data-limpar-midia="${f.k}">Remover</button>` : ""}</div></div>`;
    case "midias": return `<div class="si-campo"><span>${esc(f.r)}</span><div class="si-midia-campo" data-midias-campo="${f.k}"><input type="hidden" name="${nome}" value="${esc((v ?? []).join(","))}" />${(v ?? []).map(miniaturaHtml).join("")}<button type="button" class="si-btn si-btn--sm" data-escolher-midias="${f.k}">Escolher</button></div></div>`;
    case "video": return lab(`<select name="${nome}"><option value="">Nenhum</option>${(st.midias ?? []).filter((m) => m.tipo === "video_externo").map((m) => `<option value="${m.id}"${v === m.id ? " selected" : ""}>${esc(m.alt)}</option>`).join("")}</select>`);
    case "caso": return lab(`<select name="${nome}"><option value="">Nenhum</option>${st.conteudos.filter((c) => c.tipo === "caso").map((c) => `<option value="${c.id}"${v === c.id ? " selected" : ""}>${esc(tituloItem(c))}</option>`).join("")}</select>`);
    case "depos": return `<fieldset class="si-fieldset"><legend>${esc(f.r)}</legend>${st.conteudos.filter((c) => c.tipo === "depoimento").map((c) => `<label class="si-check"><input type="checkbox" name="${nome}" value="${c.id}"${(v ?? []).includes(c.id) ? " checked" : ""} /><span>${esc(tituloItem(c))}</span></label>`).join("") || '<span class="si-sub">Nenhum depoimento cadastrado.</span>'}</fieldset>`;
    case "exibir": { const e = v ?? { graficos: true }; return `<fieldset class="si-fieldset"><legend>${esc(f.r)}</legend>${[["valoresAbsolutos", "Valores financeiros absolutos (senão, só percentuais e índices)"], ["graficos", "Gráficos"], ["fotos", "Fotografias"], ["depoimentos", "Depoimentos"]].map(([k, r]) => `<label class="si-check"><input type="checkbox" name="f-exibir-${k}"${e[k] ? " checked" : ""} /><span>${r}</span></label>`).join("")}</fieldset>`; }
    case "aut": { const a = v ?? {}; return `<fieldset class="si-fieldset"><legend>${esc(f.r)}</legend><label class="si-check"><input type="checkbox" name="f-aut-registrada"${a.registrada ? " checked" : ""} /><span>A autorização de uso foi registrada</span></label>
      <div class="si-duas"><label class="si-campo"><span>Quem autorizou</span><input type="text" name="f-aut-titular" value="${esc(a.titular ?? "")}" /></label><label class="si-campo"><span>Data</span><input type="date" name="f-aut-data" value="${esc(a.data ?? "")}" /></label></div>
      <label class="si-campo"><span>Como foi registrada (ex.: termo assinado em …)</span><input type="text" name="f-aut-forma" value="${esc(a.forma ?? "")}" /></label><label class="si-campo"><span>O que foi autorizado</span><input type="text" name="f-aut-escopo" value="${esc(a.escopo ?? "")}" /></label></fieldset>`; }
    case "links": return `<fieldset class="si-fieldset" data-repetivel="links"><legend>${esc(f.r)}</legend>${[...(v ?? []), {}].map((l, i) => `<div class="si-linha-rep"><label class="si-campo"><span>Texto</span><input type="text" name="f-links-rotulo-${i}" value="${esc(l.rotulo ?? "")}" /></label><label class="si-campo"><span>Endereço (https://)</span><input type="text" name="f-links-url-${i}" value="${esc(l.url ?? "")}" /></label><span></span></div>`).join("")}</fieldset>`;
    case "linhas": return `<fieldset class="si-fieldset"><legend>${esc(f.r)}</legend>${[...(v ?? []), {}].map((l, i) => `<div class="si-linha-rep"><label class="si-campo"><span>Quando</span><input type="text" name="f-lt-quando-${i}" value="${esc(l.quando ?? "")}" /></label><label class="si-campo"><span>O que aconteceu</span><input type="text" name="f-lt-texto-${i}" value="${esc(l.texto ?? "")}" /></label><span></span></div>`).join("")}<span class="si-sub">Uma linha vazia aparece para acrescentar. Linhas vazias são ignoradas.</span></fieldset>`;
    default: return lab(`<input type="text" name="${nome}" value="${esc(v ?? "")}" />`);
  }
}
function miniaturaHtml(id) {
  if (!id) return '<span class="si-thumb">sem mídia</span>';
  const m = (st.midias ?? []).find((x) => x.id === id);
  if (m?.tipo === "video_externo") return `<span class="si-thumb" title="${esc(m.alt)}">vídeo</span>`;
  return `<img class="si-thumb" data-miniatura="${esc(id)}" alt="${esc(m?.alt ?? "")}" />`;
}

function lerDados(form, campos) {
  const fd = new FormData(form), d = {};
  for (const f of campos) {
    const n = `f-${f.k}`;
    if (f.t === "check") d[f.k] = fd.get(n) === "on";
    else if (f.t === "num") d[f.k] = fd.get(n) ? Number(fd.get(n)) : null;
    else if (f.t === "midias") d[f.k] = String(fd.get(n) ?? "").split(",").filter(Boolean);
    else if (f.t === "depos") d[f.k] = fd.getAll(n);
    else if (f.t === "exibir") d[f.k] = Object.fromEntries(["valoresAbsolutos", "graficos", "fotos", "depoimentos"].map((k) => [k, fd.get(`f-exibir-${k}`) === "on"]));
    else if (f.t === "aut") d[f.k] = { registrada: fd.get("f-aut-registrada") === "on", titular: fd.get("f-aut-titular") || null, forma: fd.get("f-aut-forma") || null, data: fd.get("f-aut-data") || null, escopo: fd.get("f-aut-escopo") || null };
    else if (f.t === "links") d[f.k] = [...Array(20).keys()].map((i) => ({ rotulo: fd.get(`f-links-rotulo-${i}`), url: fd.get(`f-links-url-${i}`) })).filter((l) => l.rotulo || l.url);
    else if (f.t === "linhas") d[f.k] = [...Array(20).keys()].map((i) => ({ quando: fd.get(`f-lt-quando-${i}`), texto: fd.get(`f-lt-texto-${i}`) })).filter((l) => l.quando || l.texto);
    else d[f.k] = fd.get(n) || null;
  }
  return d;
}

async function desenharEditor() {
  const alvo = host?.querySelector("#si-editor");
  if (!alvo) return;
  if (!st.midias) st.midias = await chamar("/midias").catch(() => []);
  const ed = st.editor;
  const item = ed.id ? await chamar(`/conteudos/${ed.id}`) : { tipo: ed.tipo, chave: ed.chave, dados: {}, status: "rascunho", versao: 0 };
  ed.item = item;
  const campos = CAMPOS[item.tipo](item.chave);
  const acoes = item.id ? Object.entries(ACOES_C).filter(([, a]) => a.de.includes(item.status) && pode(a.perm) && (!a.exigePublicado || item.publicado)).map(([k, a]) => `<button type="button" class="si-btn${a.primario ? " si-btn--primario" : ""}${a.perigo ? " si-btn--perigo" : ""}" data-transicao="${k}">${a.rotulo}</button>`).join("") : "";
  const somenteLeitura = !pode("site.conteudo.editar") || item.status === "arquivado";
  alvo.innerHTML = `<div class="si-bloco"><div class="si-cab" style="margin-bottom:8px"><div><h2>${esc(item.id ? tituloItem(item) : `Novo: ${ROTULO_TIPO[item.tipo]}`)}</h2>
      ${item.id ? `<span class="si-sub">Versão ${item.versao} · <span class="si-chip si-chip--${item.status}">${STATUS_C[item.status]}</span>${item.publicado_versao ? ` · No ar: versão ${item.publicado_versao} (${fmtData(item.publicado_em)}, por ${esc(item.publicado_por_nome ?? "—")})` : " · Não está no ar"}${item.aprovado_por_nome ? ` · Aprovado por ${esc(item.aprovado_por_nome)}` : ""}</span>` : ""}</div>
      <div class="si-acoes">${acoes}</div></div>
    ${item.status === "publicado" || item.publicado ? '<p class="si-aviso si-aviso--info">Editar este item cria uma nova versão em rascunho. O que está no ar só muda depois de revisar e publicar de novo.</p>' : ""}
    ${item.tipo === "caso" ? '<p class="si-aviso">Estudos de caso exigem autorização registrada, indicadores gerados pelo construtor e aprovação por outra pessoa que não fez a última edição.</p>' : ""}
    ${item.demonstrativo ? '<p class="si-aviso">Conteúdo de demonstração: nunca aparece na versão pública.</p>' : ""}
    <form class="si-form" data-form-conteudo>${campos.map((f) => campoHtml(f, item.dados?.[f.k], item)).join("")}
      ${!item.id && st.eu.modo === "previa" ? '<label class="si-check"><input type="checkbox" name="demonstrativo" /><span>Conteúdo de demonstração (dados sintéticos, só homologação)</span></label>' : ""}
      <div class="si-acoes">${somenteLeitura ? '<span class="si-sub">Somente leitura.</span>' : `<button type="submit" class="si-btn si-btn--primario">${item.id ? "Salvar nova versão" : "Criar rascunho"}</button>`}<button type="button" class="si-btn si-btn--quieto" data-acao="fechar-editor">Fechar</button></div></form></div>
    ${item.tipo === "caso" && item.id ? construtorHtml(item) : ""}
    ${item.historico ? `<div class="si-bloco"><h3>Histórico</h3><ul class="si-historico">${item.historico.map((h) => `<li><strong>${esc(h.acao.replace("_", " "))}</strong> · v${h.versao} · ${fmtData(h.em)} · ${esc(h.ator_nome ?? "—")}${h.motivo ? `<br /><span class="si-sub">${esc(h.motivo)}</span>` : ""}</li>`).join("")}</ul></div>` : ""}`;
  carregarMiniaturas(alvo);
}

function construtorHtml(item) {
  const ind = item.dados?.indicadores;
  const atual = ind ? `<p class="si-sub">Indicadores gravados: ${esc(ind.periodoAntes?.rotulo)} → ${esc(ind.periodoDepois?.rotulo)} · gerado em ${fmtData(ind.geradoEm)} · ${esc(ind.fonte)}</p><table class="si-ind"><tr><th>Indicador</th><th>Antes</th><th>Depois</th><th>Variação</th></tr>${ind.itens.map((i) => `<tr><td>${esc(i.rotulo)}</td><td class="si-num">${esc(fmtValor(i.antes, i.unidade))}</td><td class="si-num">${esc(fmtValor(i.depois, i.unidade))}</td><td class="si-num">${esc(i.variacaoPercentual != null ? `${i.variacaoPercentual.toLocaleString("pt-BR")}%` : `${i.pontosPercentuais.toLocaleString("pt-BR")} p.p.`)}</td></tr>`).join("")}</table>` : '<p class="si-sub">Ainda sem indicadores.</p>';
  const a = st.analise;
  const opcoes = (st.participantes?.itens ?? []).map((p) => `<option value="${esc(p.organizacaoId)}"${a?.org === p.organizacaoId ? " selected" : ""}>${esc(p.empresa)}${p.dataEntrada ? ` · entrada ${fmtDia(p.dataEntrada)}` : ""}</option>`).join("");
  const tabela = a?.resultado?.analise ? `<table class="si-ind"><tr><th>Divulgar</th><th>Indicador</th><th>Antes</th><th>Depois</th><th>Situação</th></tr>${a.resultado.analise.itens.map((i) => `<tr><td><input type="checkbox" name="ind" value="${i.chave}"${i.situacao !== "disponivel" ? " disabled" : ""} aria-label="Divulgar ${esc(i.rotulo)}" /></td><td>${esc(i.rotulo)}</td><td class="si-num">${esc(fmtValor(i.antes, i.unidade))}</td><td class="si-num">${esc(fmtValor(i.depois, i.unidade))}</td><td>${i.situacao === "disponivel" ? '<span class="si-chip si-chip--ok">Comparável</span>' : `<span class="si-chip si-chip--arquivado">${esc(i.situacao.replace("_", " "))}</span><br /><span class="si-sub">${esc(i.motivo)}</span>`}</td></tr>`).join("")}</table>
    <p class="si-sub">Fonte por mês: ${Object.entries(a.resultado.analise.fontesPorMes).map(([m, f]) => `${m}: ${f ? `${f.financeiro ?? "—"}/${f.desempenho ?? "—"}` : "sem dado"}`).join(" · ")}</p>
    ${a.resultado.analise.divergenciasPendentes ? `<p class="si-aviso">${a.resultado.analise.divergenciasPendentes} divergência(s) de fonte não resolvida(s) no Núcleo Mentorados nesses meses.</p>` : ""}
    <button type="button" class="si-btn si-btn--primario" data-acao="gravar-indicadores">Gravar indicadores no estudo</button>` : "";
  return `<div class="si-bloco"><h3>Indicadores do estudo (Núcleo Mentorados)</h3>${atual}
    <p class="si-sub">Os números são lidos do Núcleo Mentorados e gravados como retrato. Mudanças posteriores no Núcleo não alteram o estudo; gerar de novo volta o estudo ao rascunho.</p>
    ${st.participantes?.indisponivel ? `<p class="si-aviso">${esc(st.participantes.indisponivel)}</p>` : ""}
    <form class="si-form" data-form-analise><label class="si-campo"><span>Mentorado</span><select name="org" required><option value="">Selecione…</option>${opcoes}</select></label>
      <div class="si-duas"><label class="si-campo"><span>Antes: de</span><input type="month" name="antesDe" value="${esc(a?.antes?.de ?? "")}" /></label><label class="si-campo"><span>Antes: até</span><input type="month" name="antesAte" value="${esc(a?.antes?.ate ?? "")}" /></label>
      <label class="si-campo"><span>Depois: de</span><input type="month" name="depoisDe" value="${esc(a?.depois?.de ?? "")}" /></label><label class="si-campo"><span>Depois: até</span><input type="month" name="depoisAte" value="${esc(a?.depois?.ate ?? "")}" /></label></div>
      <div class="si-acoes"><button type="submit" class="si-btn">Verificar consistência</button>${st.participantes ? "" : '<button type="button" class="si-btn si-btn--quieto" data-acao="carregar-participantes">Carregar mentorados</button>'}</div></form>
    ${a?.erro ? `<p class="si-aviso si-aviso--erro" role="alert">${esc(a.erro)}</p>` : ""}${tabela}</div>`;
}

async function carregarMiniaturas(raiz) {
  for (const img of raiz.querySelectorAll("img[data-miniatura]")) {
    const id = img.dataset.miniatura;
    if (!st.miniaturas.has(id)) {
      try { const r = await bruto(`/midias/${id}/arquivo?variante=miniatura`); st.miniaturas.set(id, URL.createObjectURL(await r.blob())); }
      catch { continue; }
    }
    img.src = st.miniaturas.get(id);
  }
}

// ---------------------------------------------------------------------------
// Mídias
// ---------------------------------------------------------------------------
async function telaMidias(corpo) {
  st.midias = await chamar("/midias?arquivadas=1");
  const sel = st.midiaSel ? st.midias.find((m) => m.id === st.midiaSel) : null;
  corpo.innerHTML = `<div class="si-grade"><div class="si-bloco"><h2>Enviar</h2>
      <form class="si-form" data-form-upload><label class="si-campo"><span>Imagem (JPEG, PNG ou WebP; o navegador reduz para até 2000 px e WebP)</span><input type="file" name="arquivo" accept="image/jpeg,image/png,image/webp" required /></label>
        <label class="si-campo"><span>Texto alternativo (descreve a imagem)</span><input type="text" name="alt" maxlength="300" /></label>
        ${st.eu.modo === "previa" ? '<label class="si-check"><input type="checkbox" name="demonstrativa" /><span>Mídia de demonstração</span></label>' : ""}
        <button type="submit" class="si-btn si-btn--primario">Enviar imagem</button></form>
      <form class="si-form" data-form-video style="margin-top:16px"><label class="si-campo"><span>Vídeo do YouTube ou Vimeo (endereço https://)</span><input type="text" name="url" /></label><label class="si-campo"><span>Título do vídeo</span><input type="text" name="alt" /></label><button type="submit" class="si-btn">Registrar vídeo</button></form></div>
    <div><div class="si-bloco"><h2>Biblioteca</h2>${st.midias.length ? `<div class="si-midias-grade">${st.midias.map((m) => `<button type="button" class="si-midia" data-midia-sel="${m.id}"${st.midiaSel === m.id ? ' aria-current="true"' : ""}>${m.tipo === "imagem" ? `<img data-miniatura="${m.id}" alt="" />` : '<span class="si-midia-ph">vídeo externo</span>'}<span><strong>${esc(m.alt || "(sem texto alternativo)")}</strong><span class="si-acoes">${m.publica ? '<span class="si-chip si-chip--ok">Pública</span>' : '<span class="si-chip">Privada</span>'}${m.autorizacao?.registrada ? '<span class="si-chip si-chip--ok">Autorizada</span>' : ""}${m.arquivada ? '<span class="si-chip si-chip--arquivado">Arquivada</span>' : ""}${m.demonstrativa ? '<span class="si-chip si-chip--demo">Demo</span>' : ""}</span></span></button>`).join("")}</div>` : '<div class="si-vazio">Nenhuma mídia ainda.</div>'}</div>
    ${sel ? editorMidiaHtml(sel) : ""}</div></div>`;
  carregarMiniaturas(corpo);
}
function editorMidiaHtml(m) {
  const a = m.autorizacao ?? {};
  const fins = ["historia", "fundadores", "equipe", "eventos", "casos", "depoimentos", "institucional"];
  return `<div class="si-bloco"><h2>Detalhes da mídia</h2><p class="si-sub">${m.tipo === "imagem" ? `${m.largura}×${m.altura} px · ${Math.round(m.bytes / 1024)} KB · ${esc(m.mime)}` : esc(m.url_externa)}</p>
    <form class="si-form" data-form-midia="${m.id}"><label class="si-campo"><span>Texto alternativo</span><input type="text" name="alt" value="${esc(m.alt ?? "")}" /></label><label class="si-campo"><span>Legenda</span><input type="text" name="legenda" value="${esc(m.legenda ?? "")}" /></label>
      <fieldset class="si-fieldset"><legend>Uso</legend>${fins.map((f) => `<label class="si-check"><input type="checkbox" name="fin" value="${f}"${(m.finalidades ?? []).includes(f) ? " checked" : ""} /><span>${f}</span></label>`).join("")}</fieldset>
      <fieldset class="si-fieldset"><legend>Autorização de uso</legend><label class="si-check"><input type="checkbox" name="autReg"${a.registrada ? " checked" : ""} /><span>Autorização registrada</span></label><div class="si-duas"><label class="si-campo"><span>Quem autorizou</span><input type="text" name="autTit" value="${esc(a.titular ?? "")}" /></label><label class="si-campo"><span>Data</span><input type="date" name="autData" value="${esc(a.data ?? "")}" /></label></div><label class="si-campo"><span>Como foi registrada</span><input type="text" name="autForma" value="${esc(a.forma ?? "")}" /></label></fieldset>
      <label class="si-check"><input type="checkbox" name="publica"${m.publica ? " checked" : ""} /><span>Pode aparecer no site público (exige autorização e texto alternativo)</span></label>
      <label class="si-check"><input type="checkbox" name="arquivada"${m.arquivada ? " checked" : ""} /><span>Arquivada</span></label>
      <button type="submit" class="si-btn si-btn--primario">Salvar mídia</button></form></div>`;
}
/** Otimização no navegador: até 2000 px em WebP + miniatura de 480 px. O servidor confere tudo de novo. */
async function otimizar(arquivo) {
  const bmp = await createImageBitmap(arquivo);
  const gerar = async (max, q) => {
    const esc_ = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width * esc_); c.height = Math.round(bmp.height * esc_);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((ok) => c.toBlob(ok, "image/webp", q));
    const b64 = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(",")[1]); fr.readAsDataURL(blob); });
    return b64;
  };
  return { arquivo: await gerar(2000, 0.85), miniatura: await gerar(480, 0.8) };
}

// ---------------------------------------------------------------------------
// Inscrições (lista, kanban, perfil)
// ---------------------------------------------------------------------------
const qs = (o) => { const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ""); return p.length ? `?${p.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&")}` : ""; };
async function telaInscricoes(corpo) {
  const ins = st.inscricoes;
  ins.dados = await chamar(`/inscricoes${qs({ ...ins.filtros, pagina: ins.pagina })}`);
  if (ins.vista === "kanban") ins.kanban = await chamar(`/inscricoes/kanban${qs(ins.filtros)}`);
  const o = ins.dados.opcoes, f = ins.filtros;
  const sel = (nome, rot, lista) => `<label>${rot}<select name="${nome}"><option value="">Todos</option>${lista.map(([v, r]) => `<option value="${esc(v)}"${f[nome] === v ? " selected" : ""}>${esc(r)}</option>`).join("")}</select></label>`;
  const filtros = `<form class="si-filtros" data-form-filtros>
    <label>Busca<input type="search" name="busca" value="${esc(f.busca ?? "")}" placeholder="nome, restaurante, protocolo" /></label>
    ${ins.vista === "lista" ? sel("status", "Status", Object.entries(o.status)) : ""}${sel("uf", "UF", o.ufs.map((u) => [u, u]))}${sel("cidade", "Cidade", o.cidades.map((c) => [c, c]))}
    ${sel("faixa", "Faturamento (interno)", Object.entries(o.faixas))}${sel("unidades", "Restaurantes", o.unidades.map((u) => [u, u]))}${sel("canal", "Canal de vendas", o.canais.map((c) => [c, c]))}
    ${sel("desafio", "Principal desafio", o.desafios.map((d) => [d, d]))}${sel("prioridade", "Prioridade", [["alta", "Alta"], ["media", "Média"], ["baixa", "Baixa"]])}${sel("origem", "Origem", o.origens.map((x) => [x, x]))}
    <label>De<input type="date" name="de" value="${esc(f.de ?? "")}" /></label><label>Até<input type="date" name="ate" value="${esc(f.ate ?? "")}" /></label>
    ${sel("ordem", "Ordenar", [["recentes", "Mais recentes"], ["antigas", "Mais antigas"], ["faturamento", "Maior faturamento"], ["retorno", "Próximo retorno"], ["nome", "Nome"]])}
    <label><span class="si-sr">Aplicar</span><button type="submit" class="si-btn">Filtrar</button></label></form>`;
  const cab = `<div class="si-cab"><div class="si-acoes"><button type="button" class="si-btn${ins.vista === "lista" ? " si-btn--primario" : ""}" data-vista="lista">Lista</button><button type="button" class="si-btn${ins.vista === "kanban" ? " si-btn--primario" : ""}" data-vista="kanban">Kanban</button></div>
    <div class="si-acoes">${pode("site.inscricoes.exportar") ? '<button type="button" class="si-btn" data-acao="exportar">Exportar CSV (filtros atuais)</button>' : ""}${pode("site.inscricoes.gerir") ? '<button type="button" class="si-btn si-btn--quieto" data-acao="retencao">Aplicar retenção</button>' : ""}</div></div>`;
  const nota = '<p class="si-sub">Inscrições são aplicações comerciais: não criam conta. Dados pessoais e de faturamento são privados da equipe comercial. Nenhuma mensagem é enviada por aqui.</p>';
  let lista;
  if (ins.vista === "kanban") {
    lista = `<div class="si-kanban">${ins.kanban.colunas.map((c) => `<section class="si-coluna" data-coluna="${c.id}" aria-label="${esc(c.rotulo)}"><h3><span>${esc(c.rotulo)}</span><span class="si-num">${c.total}</span></h3>
      ${c.itens.map((i) => `<article class="si-cartao" draggable="${pode("site.inscricoes.gerir")}" data-cartao="${i.id}"><button type="button" class="si-btn si-btn--quieto si-btn--sm" data-abrir="${i.id}"><strong>${esc(i.restaurante)}</strong></button><span>${esc(i.nome)} · ${esc([i.cidade, i.uf].filter(Boolean).join("/"))}</span><span class="si-sub">${esc(i.protocolo)} · ${fmtDia(i.recebidaEm)}${i.dataRetorno ? ` · retorno ${fmtDia(i.dataRetorno)}` : ""}</span>
      ${pode("site.inscricoes.gerir") ? `<label class="si-sr" for="mv-${i.id}">Mover ${esc(i.restaurante)}</label><select id="mv-${i.id}" data-mover="${i.id}"><option value="">Mover para…</option>${Object.entries(o.status).filter(([s]) => s !== c.id).map(([s, r]) => `<option value="${s}">${esc(r)}</option>`).join("")}</select>` : ""}</article>`).join("")}</section>`).join("")}</div>`;
  } else {
    const d = ins.dados;
    lista = d.itens.length ? `<div class="si-tabela-wrap"><table class="si-tabela"><caption class="si-sr">Inscrições</caption><thead><tr><th scope="col">Recebida</th><th scope="col">Restaurante</th><th scope="col">Nome</th><th scope="col">Cidade</th><th scope="col">Faturamento</th><th scope="col">Desafio</th><th scope="col">Status</th><th scope="col">Responsável</th><th scope="col">Retorno</th><th scope="col">Origem</th></tr></thead><tbody>
      ${d.itens.map((i) => `<tr data-inscricao="${i.id}"><td class="si-num">${fmtDia(i.recebidaEm)}</td><td><button type="button" class="si-btn si-btn--quieto si-btn--sm" data-abrir="${i.id}">${esc(i.restaurante)}</button>${i.demonstrativa ? ' <span class="si-chip si-chip--demo">Teste</span>' : ""}</td><td>${esc(i.nome)}</td><td>${esc([i.cidade, i.uf].filter(Boolean).join("/") || "—")}</td><td>${esc(o.faixas[i.faixa] ?? "—")}</td><td>${esc(i.desafio ?? "—")}</td><td><span class="si-chip">${esc(o.status[i.status])}</span></td><td>${esc(i.responsavel ?? "—")}</td><td class="si-num">${fmtDia(i.dataRetorno)}</td><td>${esc(i.origem)}</td></tr>`).join("")}</tbody></table></div>
      <div class="si-acoes" style="margin-top:10px"><span class="si-sub">${d.total} inscrição(ões)</span>${d.pagina > 1 ? '<button type="button" class="si-btn si-btn--sm" data-pagina="-1">Anterior</button>' : ""}${d.pagina * d.porPagina < d.total ? '<button type="button" class="si-btn si-btn--sm" data-pagina="1">Próxima</button>' : ""}</div>`
      : '<div class="si-vazio">Nenhuma inscrição com estes filtros. O formulário interno só recebe aplicações quando ativado em Configurações.</div>';
  }
  corpo.innerHTML = `<div class="si-bloco">${cab}${nota}${filtros}${lista}</div>`;
  if (ins.detalhe) await abrirDetalhe(ins.detalhe);
}

async function abrirDetalhe(id) {
  const ins = st.inscricoes;
  ins.detalhe = id;
  const d = await chamar(`/inscricoes/${id}`);
  if (pode("site.inscricoes.gerir") && !ins.responsaveis) ins.responsaveis = await chamar("/inscricoes/responsaveis").catch(() => []);
  document.querySelectorAll(".si-gaveta, .si-gaveta-fundo").forEach((n) => n.remove());
  const gerir = pode("site.inscricoes.gerir") && !d.anonimizada_em;
  const etapas = [...new Set(d.respostas.map((r) => r.etapa))];
  const fundo = document.createElement("div"); fundo.className = "si-gaveta-fundo"; fundo.dataset.fecharGaveta = "1";
  const g = document.createElement("aside"); g.className = "si-gaveta"; g.setAttribute("role", "dialog"); g.setAttribute("aria-modal", "true"); g.setAttribute("aria-labelledby", "si-gaveta-t");
  g.innerHTML = `<div class="si-cab"><div><h2 id="si-gaveta-t" tabindex="-1">${esc(d.restaurante)}</h2><span class="si-sub">${esc(d.protocolo)} · recebida em ${fmtData(d.created_at)} · ${esc(d.statusRotulo)}${d.demonstrativa ? " · teste" : ""}</span></div><button type="button" class="si-btn" data-fechar-gaveta="1">Fechar</button></div>
    ${d.anonimizada_em ? `<p class="si-aviso">Anonimizada em ${fmtData(d.anonimizada_em)}.</p>` : ""}
    ${gerir ? `<form class="si-bloco si-form" data-form-gestao="${d.id}"><h3>Atendimento</h3><div class="si-duas">
      <label class="si-campo"><span>Status</span><select name="status">${Object.entries(st.inscricoes.dados?.opcoes?.status ?? {}).map(([s, r]) => `<option value="${s}"${d.status === s ? " selected" : ""}>${esc(r)}</option>`).join("")}</select></label>
      <label class="si-campo"><span>Responsável</span><select name="responsavelId"><option value="">Ninguém</option>${(ins.responsaveis ?? []).map((p) => `<option value="${p.id}"${d.responsavel_id === p.id ? " selected" : ""}>${esc(p.nome)}</option>`).join("")}</select></label>
      <label class="si-campo"><span>Prioridade</span><select name="prioridade"><option value="">—</option>${[["alta", "Alta"], ["media", "Média"], ["baixa", "Baixa"]].map(([v, r]) => `<option value="${v}"${d.prioridade_comercial === v ? " selected" : ""}>${r}</option>`).join("")}</select></label>
      <label class="si-campo"><span>Data de retorno</span><input type="date" name="dataRetorno" value="${esc(d.data_retorno ?? "")}" /></label></div>
      <label class="si-campo"><span>Próxima ação</span><input type="text" name="proximaAcao" value="${esc(d.proxima_acao ?? "")}" maxlength="300" /></label><button type="submit" class="si-btn si-btn--primario">Salvar atendimento</button></form>
    <form class="si-bloco si-form" data-form-registro="${d.id}"><h3>Registrar contato ou observação</h3><div class="si-duas"><label class="si-campo"><span>Tipo</span><select name="tipo"><option value="contato">Contato realizado</option><option value="observacao">Observação interna</option></select></label><label class="si-campo"><span>Canal</span><select name="canal"><option value="whatsapp">WhatsApp</option><option value="telefone">Telefone</option><option value="email">E-mail</option><option value="reuniao">Reunião</option><option value="outro">Outro</option></select></label></div>
      <label class="si-campo"><span>Resumo</span><textarea name="texto" maxlength="2000"></textarea></label><button type="submit" class="si-btn">Registrar</button></form>` : ""}
    <div class="si-bloco"><h3>Respostas do formulário</h3>${etapas.map((e) => `<h4 class="si-grupo">${esc(e)}</h4><dl class="si-respostas">${d.respostas.filter((r) => r.etapa === e).map((r) => `<div><dt>${esc(r.pergunta)}</dt><dd>${esc(r.resposta ?? "—")}</dd></div>`).join("")}</dl>`).join("")}
      <p class="si-sub">Faixa interna: ${esc(d.faixaRotulo ?? "—")} · Origem: ${esc(d.origem?.utm_source ?? "direto")}${d.origem?.utm_campaign ? ` / ${esc(d.origem.utm_campaign)}` : ""} · Aviso de privacidade aceito: ${esc(d.consentimento?.versao ?? "—")} · Retenção até ${fmtDia(d.retencao_ate)}</p></div>
    <div class="si-bloco"><h3>Histórico</h3><ul class="si-historico">${d.eventos.map((e) => `<li><strong>${esc(e.tipo)}</strong> · ${fmtData(e.em)} · ${esc(e.ator_nome ?? "sistema")}<br /><span class="si-sub">${esc(Object.entries(e.dados ?? {}).map(([k, v]) => `${k}: ${v}`).join(" · "))}</span></li>`).join("")}</ul></div>
    ${gerir ? `<div class="si-bloco"><h3>Direitos do titular</h3><p class="si-sub">Anonimizar remove nome, contatos, restaurante, cidade e textos livres; mantém só os dados de qualificação para estatística. Não pode ser desfeito.</p><button type="button" class="si-btn si-btn--perigo" data-anonimizar="${d.id}">Anonimizar inscrição</button></div>` : ""}`;
  document.body.append(fundo, g);
  g.onclick = aoClicar; g.onsubmit = aoEnviar;
  fundo.onclick = () => fecharGaveta();
  g.onkeydown = (e) => { if (e.key === "Escape") fecharGaveta(); };
  g.querySelector("#si-gaveta-t").focus();
}
function fecharGaveta() { st.inscricoes.detalhe = null; document.querySelectorAll(".si-gaveta, .si-gaveta-fundo").forEach((n) => n.remove()); }

// ---------------------------------------------------------------------------
// Visão geral, Hotmart, configurações, analytics
// ---------------------------------------------------------------------------
const barras = (obj) => { const e = Object.entries(obj ?? {}).sort(([, a], [, b]) => b - a); const max = Math.max(1, ...e.map(([, v]) => v)); return e.length ? `<div class="si-barras">${e.map(([k, v]) => `<div class="si-barra"><span>${esc(k)}</span><i style="--v:${(v / max) * 100}%"></i><span class="si-num">${v}</span></div>`).join("")}</div>` : '<p class="si-sub">Sem dados no período.</p>'; };
async function telaVisao(corpo) {
  const f = st.periodo ?? {};
  const v = await chamar(`/visao-geral${qs(f)}`);
  const kpi = (rot, val, nota = "", sem = false) => `<div class="si-kpi${sem ? " si-kpi--sem" : ""}"><b>${esc(val)}</b><span>${esc(rot)}${nota ? ` · ${esc(nota)}` : ""}</span></div>`;
  const maxSem = Math.max(1, ...v.evolucao.map((e) => e.total));
  corpo.innerHTML = `<form class="si-filtros" data-form-periodo><label>De<input type="date" name="de" value="${esc(f.de ?? "")}" /></label><label>Até<input type="date" name="ate" value="${esc(f.ate ?? "")}" /></label><label><span class="si-sr">Aplicar</span><button type="submit" class="si-btn">Aplicar período</button></label></form>
    <div class="si-kpis">${kpi("Visualizações da landing", v.visualizacoes, "não são pessoas únicas")}${kpi("Inscrições recebidas", v.inscricoes)}${kpi("Qualificadas", v.qualificadas)}${kpi("Conclusão do formulário", v.taxaConclusao == null ? "Sem dados" : `${v.taxaConclusao}%`, "formulário interno", v.taxaConclusao == null)}${kpi("Conversão", v.taxaConversao == null ? "Sem dados" : `${v.taxaConversao}%`, "convertidos ÷ inscrições", v.taxaConversao == null)}${kpi("Reuniões agendadas", v.reunioesAgendadas)}${kpi("Mentorados convertidos", v.convertidos)}${kpi("Cliques no botão da Hotmart", v.cliquesHotmart, "não são vendas")}${kpi("Vendas na Hotmart", "Sem integração", "não estimado", true)}</div>
    <div class="si-duas-col"><div class="si-bloco"><h3>Evolução das aplicações (por semana)</h3>${v.evolucao.length ? `<div class="si-colunas">${v.evolucao.map((e) => `<div title="${esc(e.semanaDe)}: ${e.total}"><span class="si-num">${e.total}</span><i style="height:${Math.max(2, Math.round((e.total / maxSem) * 96))}px"></i><span>${esc(fmtDia(e.semanaDe).slice(0, 5))}</span></div>`).join("")}</div>` : '<p class="si-sub">Sem dados no período.</p>'}</div>
      <div class="si-bloco"><h3>Origem das inscrições</h3>${barras(v.origem)}</div><div class="si-bloco"><h3>Principais desafios</h3>${barras(v.desafios)}</div>
      <div class="si-bloco"><h3>Distribuição por região (UF)</h3>${barras(v.regiao)}</div><div class="si-bloco"><h3>Faixa de faturamento (calculada internamente)</h3>${barras(v.faixas)}</div>
      <div class="si-bloco"><h3>Funil por status</h3>${barras(Object.fromEntries(Object.entries(v.status).filter(([, n]) => n).map(([s, n]) => [st.eu.status?.[s] ?? s, n])))}</div></div>`;
}

async function telaHotmart(corpo) {
  const cfg = await chamar("/configuracoes");
  const h = cfg.hotmart;
  corpo.innerHTML = `<div class="si-bloco"><h2>Botão da Hotmart</h2><p class="si-aviso">O botão nasce desligado. Ligue só depois de confirmar que a oferta continua vigente. Preço, parcelas e garantia só aparecem se você colar o texto aprovado e marcar "exibir". Não há pagamento, webhook ou sincronização de vendas.</p>
    <form class="si-form" data-form-config="hotmart"><input type="hidden" name="_versao" value="${h._versao}" />
      <label class="si-check"><input type="checkbox" name="habilitado"${h.habilitado ? " checked" : ""} /><span>Exibir o botão da Hotmart no site</span></label>
      <label class="si-campo"><span>Oferta vigente (o que foi confirmado e quando)</span><input type="text" name="ofertaVigente" value="${esc(h.ofertaVigente ?? "")}" placeholder="Ex.: Turma 3, confirmada com a equipe em 10/12/2026" /></label>
      <div class="si-duas"><label class="si-campo"><span>Texto do botão</span><input type="text" name="rotulo" value="${esc(h.rotulo)}" /></label><label class="si-campo"><span>Destino</span><select name="destino"><option value="pagina"${h.destino !== "checkout" ? " selected" : ""}>Página oficial do produto</option><option value="checkout"${h.destino === "checkout" ? " selected" : ""}>Checkout</option></select></label></div>
      <label class="si-campo"><span>Página oficial</span><input type="text" name="paginaOficial" value="${esc(h.paginaOficial)}" /></label><label class="si-campo"><span>Checkout</span><input type="text" name="checkout" value="${esc(h.checkout)}" /></label>
      <label class="si-check"><input type="checkbox" name="exibirCondicoes"${h.exibirCondicoes ? " checked" : ""} /><span>Exibir condições comerciais aprovadas</span></label>
      <label class="si-campo"><span>Condições comerciais aprovadas (texto exato)</span><textarea name="condicoesAprovadas">${esc(h.condicoesAprovadas ?? "")}</textarea></label>
      <p class="si-sub">Versão ${h._versao}${h._por ? ` · alterada por ${esc(h._por)} em ${fmtData(h._em)}` : ""}</p><button type="submit" class="si-btn si-btn--primario">Salvar</button></form></div>`;
}

async function telaConfigExtra(corpo) {
  const extra = document.createElement("div");
  extra.style.marginTop = "16px";
  const partes = [];
  if (pode("site.comercial.configurar")) {
    const cfg = await chamar("/configuracoes");
    partes.push(`<div class="si-bloco"><h2>Formulário de inscrição</h2><form class="si-form" data-form-config="formulario"><input type="hidden" name="_versao" value="${cfg.formulario._versao}" />
      <label class="si-campo"><span>Destino dos botões "Quero crescer" e "Seja mentorado"</span><select name="destino"><option value="externo"${cfg.formulario.destino !== "interno" ? " selected" : ""}>Formulário oficial (Google Forms)</option><option value="interno"${cfg.formulario.destino === "interno" ? " selected" : ""}>Formulário interno da Crescer</option></select></label>
      <label class="si-campo"><span>Endereço do formulário oficial</span><input type="text" name="urlExterna" value="${esc(cfg.formulario.urlExterna)}" /></label>
      <p class="si-aviso">O formulário interno só pode ser ativado em produção depois da autorização e da política de privacidade definitiva. Neste ambiente, use para homologar.</p><button type="submit" class="si-btn si-btn--primario">Salvar destino</button></form></div>
      <div class="si-bloco"><h2>Retenção das inscrições</h2><form class="si-form" data-form-config="retencao"><input type="hidden" name="_versao" value="${cfg.retencao._versao}" /><label class="si-campo"><span>Meses até anonimizar</span><input type="number" name="mesesInscricao" min="1" max="120" value="${esc(cfg.retencao.mesesInscricao)}" /></label><button type="submit" class="si-btn">Salvar retenção</button></form></div>`);
  }
  if (st.eu.superadmin) {
    const p = await chamar("/permissoes");
    partes.push(`<div class="si-bloco"><h2>Permissões do Site Institucional</h2><p class="si-sub">Só quem tem acesso ao Painel Administrativo aparece aqui. Ter o Painel não dá acesso ao site: marque o que cada pessoa pode fazer.</p>
      <div class="si-tabela-wrap"><table class="si-tabela"><thead><tr><th scope="col">Pessoa</th>${Object.values(p.catalogo).map((r) => `<th scope="col">${esc(r)}</th>`).join("")}<th scope="col"><span class="si-sr">Salvar</span></th></tr></thead><tbody>
      ${p.usuarios.map((u) => `<tr><td>${esc(u.nome)}<span class="si-sub">${esc(u.email ?? "")}</span></td>${Object.keys(p.catalogo).map((k) => `<td><input type="checkbox" data-perm-usuario="${u.id}" value="${k}"${u.permissoes.includes(k) ? " checked" : ""} aria-label="${esc(`${p.catalogo[k]} — ${u.nome}`)}" /></td>`).join("")}<td><button type="button" class="si-btn si-btn--sm" data-salvar-perm="${u.id}">Salvar</button></td></tr>`).join("")}</tbody></table></div></div>`);
  }
  extra.innerHTML = partes.join("");
  corpo.append(extra);
}

async function telaAnalytics(corpo) {
  const a = await chamar("/analytics");
  const nomes = { visualizacao_pagina: "Visualizações da landing", visualizacao_caso: "Visualizações de estudos de caso", clique_quero_crescer: "Cliques em Quero crescer", clique_entrar: "Cliques em Entrar", clique_hotmart: "Cliques no botão da Hotmart", inicio_formulario: "Formulários iniciados", conclusao_formulario: "Formulários concluídos", reproducao_video: "Vídeos abertos" };
  const porDia = {};
  for (const l of a.serie) { porDia[l.dia] ??= {}; porDia[l.dia][l.evento] = (porDia[l.dia][l.evento] ?? 0) + l.total; }
  const dias = Object.keys(porDia).sort().reverse().slice(0, 31);
  corpo.innerHTML = `<div class="si-bloco"><h2>Medição anônima do site</h2><p class="si-sub">Contadores por dia, evento e origem (utm_source), no próprio servidor. Sem cookies, sem IP e sem identificar pessoas; nenhum dado do formulário ou dos mentorados entra aqui.</p>
    <div class="si-kpis">${Object.entries(nomes).map(([k, r]) => `<div class="si-kpi"><b>${a.totais[k] ?? 0}</b><span>${esc(r)}</span></div>`).join("")}</div>
    ${dias.length ? `<div class="si-tabela-wrap"><table class="si-tabela"><caption class="si-sr">Eventos por dia</caption><thead><tr><th scope="col">Dia</th>${Object.values(nomes).map((r) => `<th scope="col">${esc(r)}</th>`).join("")}</tr></thead><tbody>${dias.map((d) => `<tr><td class="si-num">${fmtDia(d)}</td>${Object.keys(nomes).map((k) => `<td class="si-num">${porDia[d][k] ?? 0}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : '<div class="si-vazio">Nenhum evento registrado ainda.</div>'}</div>`;
}

// ---------------------------------------------------------------------------
// Eventos de interface
// ---------------------------------------------------------------------------
async function seguro(fn, sucesso) {
  try { await fn(); if (sucesso) avisar(sucesso); }
  catch (e) {
    const detalhes = e.details?.erros ? ` ${Object.values(e.details.erros).join(" ")}` : "";
    avisar(`${e.message}${detalhes}`, "erro");
  }
  await desenhar();
}

async function aoClicar(e) {
  const t = e.target.closest("button, [data-fechar-gaveta]");
  if (!t) return;
  const ds = t.dataset;
  if (ds.aba) { st.aba = ds.aba; st.editor = null; st.selecionado = null; st.analise = null; fecharGaveta(); return desenhar(); }
  if (ds.fecharGaveta) return fecharGaveta();
  if (ds.item) { st.selecionado = ds.item; st.editor = { id: ds.item }; st.analise = null; return desenhar(); }
  if (ds.novo) { st.selecionado = null; st.editor = { tipo: ds.novo, chave: ds.chave ?? null }; return desenhar(); }
  if (ds.acao === "fechar-editor") { st.editor = null; st.selecionado = null; return desenhar(); }
  if (ds.acao === "previa") { try { const r = await chamar("/previa", { method: "POST", json: {} }); window.open(r.url, "_blank", "noopener"); } catch (er) { avisar(er.message, "erro"); desenhar(); } return; }
  if (ds.transicao) {
    const a = ACOES_C[ds.transicao];
    let motivo = null;
    if (a.motivo) { motivo = window.prompt(`Motivo para "${a.rotulo}":`); if (!motivo) return; }
    if (ds.transicao === "publicar" && !window.confirm("Publicar esta versão no site? Ela substitui a versão que está no ar.")) return;
    return seguro(() => chamar(`/conteudos/${st.editor.id}/acoes/${ds.transicao}`, { method: "POST", json: { motivo, versao: st.editor.item?.versao } }), `${a.rotulo}: feito.`);
  }
  if (ds.acao === "carregar-participantes") { return seguro(async () => { st.participantes = await chamar("/casos/participantes"); }); }
  if (ds.acao === "gravar-indicadores") {
    const marcados = [...host.querySelectorAll('input[name="ind"]:checked')].map((i) => i.value);
    const a = st.analise;
    return seguro(() => chamar(`/casos/${st.editor.id}/indicadores`, { method: "POST", json: { organizacaoId: a.org, antes: a.antes, depois: a.depois, indicadores: marcados, versao: st.editor.item?.versao } }), "Indicadores gravados. O estudo voltou ao rascunho para nova revisão.");
  }
  if (ds.escolherMidia || ds.escolherMidias) return escolherMidia(ds.escolherMidia || ds.escolherMidias, !!ds.escolherMidias);
  if (ds.limparMidia) { const c = host.querySelector(`[data-midia-campo="${ds.limparMidia}"]`); c.querySelector("input").value = ""; c.querySelector(".si-thumb")?.replaceWith(Object.assign(document.createElement("span"), { className: "si-thumb", textContent: "sem mídia" })); return; }
  if (ds.midiaSel) { st.midiaSel = ds.midiaSel; return desenhar(); }
  if (ds.vista) { st.inscricoes.vista = ds.vista; return desenhar(); }
  if (ds.pagina) { st.inscricoes.pagina = Math.max(1, st.inscricoes.pagina + Number(ds.pagina)); return desenhar(); }
  if (ds.abrir) { e.stopPropagation(); return abrirDetalhe(ds.abrir).catch((er) => { avisar(er.message, "erro"); desenhar(); }); }
  if (ds.acao === "exportar") {
    try {
      const r = await bruto(`/inscricoes/exportar${qs(st.inscricoes.filtros)}`);
      const url = URL.createObjectURL(await r.blob());
      const a = Object.assign(document.createElement("a"), { href: url, download: `inscricoes-${new Date().toISOString().slice(0, 10)}.csv` });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (er) { avisar(`Falha ao exportar (${er.message}).`, "erro"); desenhar(); }
    return;
  }
  if (ds.acao === "retencao") { if (!window.confirm("Anonimizar as inscrições que passaram do prazo de retenção?")) return; return seguro(async () => { const r = await chamar("/inscricoes/retencao", { method: "POST", json: {} }); avisar(`${r.anonimizadas} inscrição(ões) anonimizada(s).`); }); }
  if (ds.anonimizar) {
    const motivo = window.prompt("Motivo da anonimização (ex.: pedido do titular em 02/12/2026):");
    if (!motivo) return;
    try { await chamar(`/inscricoes/${ds.anonimizar}/anonimizar`, { method: "POST", json: { motivo } }); await abrirDetalhe(ds.anonimizar); } catch (er) { window.alert(er.message); }
    return;
  }
  if (ds.salvarPerm) {
    const lista = [...host.querySelectorAll(`[data-perm-usuario="${ds.salvarPerm}"]:checked`)].map((i) => i.value);
    return seguro(() => chamar(`/permissoes/${ds.salvarPerm}`, { method: "PUT", json: { permissoes: lista } }), "Permissões salvas.");
  }
}

function escolherMidia(campo, multiplo) {
  const imagens = (st.midias ?? []).filter((m) => !m.arquivada);
  const atual = host.querySelector(`[data-${multiplo ? "midias" : "midia"}-campo="${campo}"] input`);
  const escolhidas = new Set(String(atual.value).split(",").filter(Boolean));
  const modal = document.createElement("div");
  modal.className = "si-modal";
  modal.innerHTML = `<div class="si-modal-caixa" role="dialog" aria-modal="true" aria-labelledby="si-modal-t"><div class="si-modal-cab"><h2 id="si-modal-t">Escolher ${multiplo ? "mídias" : "mídia"}</h2><button type="button" class="si-btn" data-fechar>Fechar</button></div>
    ${imagens.length ? `<div class="si-midias-grade">${imagens.map((m) => `<button type="button" class="si-midia" data-escolha="${m.id}" aria-pressed="${escolhidas.has(m.id)}">${m.tipo === "imagem" ? `<img data-miniatura="${m.id}" alt="" />` : '<span class="si-midia-ph">vídeo</span>'}<span>${esc(m.alt || "(sem texto alternativo)")}${m.publica ? "" : " · privada"}</span></button>`).join("")}</div>` : '<div class="si-vazio">Envie mídias em "Galeria de mídias".</div>'}
    <div class="si-acoes" style="margin-top:14px"><button type="button" class="si-btn si-btn--primario" data-confirmar>Usar seleção</button></div></div>`;
  document.body.append(modal);
  carregarMiniaturas(modal);
  modal.querySelector("[data-fechar]").focus();
  const fechar = () => modal.remove();
  modal.onkeydown = (ev) => { if (ev.key === "Escape") fechar(); };
  modal.onclick = (ev) => {
    const b = ev.target.closest("button");
    if (!b) { if (ev.target === modal) fechar(); return; }
    if (b.dataset.fechar !== undefined) return fechar();
    if (b.dataset.escolha) {
      if (!multiplo) { modal.querySelectorAll("[data-escolha]").forEach((x) => x.setAttribute("aria-pressed", "false")); escolhidas.clear(); }
      const on = b.getAttribute("aria-pressed") !== "true";
      b.setAttribute("aria-pressed", String(on));
      if (on) escolhidas.add(b.dataset.escolha); else escolhidas.delete(b.dataset.escolha);
      return;
    }
    if (b.dataset.confirmar !== undefined) {
      const caixa = host.querySelector(`[data-${multiplo ? "midias" : "midia"}-campo="${campo}"]`);
      caixa.querySelector("input").value = [...escolhidas].join(",");
      caixa.querySelectorAll(".si-thumb").forEach((x) => x.remove());
      const botao = caixa.querySelector("button");
      for (const id of (escolhidas.size ? escolhidas : [""])) botao.insertAdjacentHTML("beforebegin", miniaturaHtml(id));
      carregarMiniaturas(caixa);
      fechar();
    }
  };
}

async function aoEnviar(e) {
  const f = e.target;
  e.preventDefault();
  const fd = new FormData(f);
  if (f.matches("[data-form-conteudo]")) {
    const item = st.editor.item;
    const dados = lerDados(f, CAMPOS[item.tipo](item.chave));
    if (item.tipo === "caso") dados.indicadores = item.dados?.indicadores ?? null;
    return seguro(async () => {
      if (item.id) await chamar(`/conteudos/${item.id}`, { method: "PUT", json: { dados, versao: item.versao } });
      else { const novo = await chamar("/conteudos", { method: "POST", json: { tipo: item.tipo, chave: item.chave, dados, demonstrativo: fd.get("demonstrativo") === "on" } }); st.editor = { id: novo.id }; st.selecionado = novo.id; }
    }, item.id ? "Nova versão salva como rascunho." : "Rascunho criado.");
  }
  if (f.matches("[data-form-analise]")) {
    const a = { org: fd.get("org"), antes: { de: fd.get("antesDe"), ate: fd.get("antesAte") }, depois: { de: fd.get("depoisDe"), ate: fd.get("depoisAte") } };
    try {
      const tem = a.antes.de && a.antes.ate && a.depois.de && a.depois.ate;
      const r = await chamar("/casos/analise", { method: "POST", json: { organizacaoId: a.org, ...(tem ? { antes: a.antes, depois: a.depois } : {}) } });
      if (!tem && r.sugestao) { a.antes = r.sugestao.antes; a.depois = r.sugestao.depois; }
      st.analise = { ...a, resultado: r };
    } catch (er) { st.analise = { ...a, erro: er.message }; }
    return desenhar();
  }
  if (f.matches("[data-form-upload]")) {
    const arq = fd.get("arquivo");
    return seguro(async () => {
      const { arquivo, miniatura } = await otimizar(arq);
      const m = await chamar("/midias", { method: "POST", json: { arquivo, miniatura, alt: fd.get("alt") || null, demonstrativa: fd.get("demonstrativa") === "on" } });
      st.midiaSel = m.id;
      if (m.duplicada) avisar("Esta imagem já estava na biblioteca: a existente foi reaproveitada.");
    }, "Imagem enviada (privada até ser marcada como pública).");
  }
  if (f.matches("[data-form-video]")) return seguro(() => chamar("/midias/video", { method: "POST", json: { url: fd.get("url"), alt: fd.get("alt") } }), "Vídeo registrado (privado até ser marcado como público).");
  if (f.dataset.formMidia) {
    return seguro(() => chamar(`/midias/${f.dataset.formMidia}`, { method: "PUT", json: {
      alt: fd.get("alt") || null, legenda: fd.get("legenda") || null, finalidades: fd.getAll("fin"), publica: fd.get("publica") === "on", arquivada: fd.get("arquivada") === "on",
      autorizacao: fd.get("autReg") === "on" ? { registrada: true, titular: fd.get("autTit"), forma: fd.get("autForma"), data: fd.get("autData") } : null,
    } }), "Mídia salva.");
  }
  if (f.matches("[data-form-filtros]")) { st.inscricoes.filtros = Object.fromEntries([...fd.entries()].filter(([, v]) => v)); st.inscricoes.pagina = 1; return desenhar(); }
  if (f.matches("[data-form-periodo]")) { st.periodo = Object.fromEntries([...fd.entries()].filter(([, v]) => v)); return desenhar(); }
  if (f.dataset.formGestao) {
    const id = f.dataset.formGestao;
    try { await chamar(`/inscricoes/${id}`, { method: "PUT", json: { status: fd.get("status"), responsavelId: fd.get("responsavelId") || null, prioridade: fd.get("prioridade") || null, dataRetorno: fd.get("dataRetorno") || null, proximaAcao: fd.get("proximaAcao") || null } }); await desenharSemPerderGaveta(); }
    catch (er) { window.alert(er.message); }
    return;
  }
  if (f.dataset.formRegistro) {
    const id = f.dataset.formRegistro;
    try { await chamar(`/inscricoes/${id}/registros`, { method: "POST", json: { tipo: fd.get("tipo"), canal: fd.get("canal"), texto: fd.get("texto") } }); await abrirDetalhe(id); }
    catch (er) { window.alert(er.message); }
    return;
  }
  if (f.dataset.formConfig) {
    const chave = f.dataset.formConfig;
    const corpo = Object.fromEntries(fd.entries());
    for (const k of ["habilitado", "exibirCondicoes"]) if (chave === "hotmart") corpo[k] = fd.get(k) === "on";
    return seguro(() => chamar(`/configuracoes/${chave}`, { method: "PUT", json: corpo }), "Configuração salva.");
  }
}
async function desenharSemPerderGaveta() { const id = st.inscricoes.detalhe; await desenhar(); if (id && !document.querySelector(".si-gaveta")) await abrirDetalhe(id); }

async function aoMudar(e) {
  const s = e.target;
  if (s.dataset.mover && s.value) return seguro(() => chamar(`/inscricoes/${s.dataset.mover}`, { method: "PUT", json: { status: s.value } }), "Inscrição movida.");
}
function aoArrastar(e) { const c = e.target.closest("[data-cartao]"); if (c) e.dataTransfer.setData("text/plain", c.dataset.cartao); }
function aoSoltar(e) {
  const col = e.target.closest("[data-coluna]");
  if (!col) return;
  e.preventDefault();
  col.classList.remove("alvo");
  const id = e.dataTransfer.getData("text/plain");
  if (id) seguro(() => chamar(`/inscricoes/${id}`, { method: "PUT", json: { status: col.dataset.coluna } }), "Inscrição movida.");
}
