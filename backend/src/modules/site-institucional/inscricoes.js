// Inscrições (aplicações) do formulário INTERNO e a central comercial.
//
// Uma inscrição é uma aplicação comercial: NÃO cria conta, perfil nem vínculo com empresa. Os dados pessoais e
// financeiros ficam só aqui (tabela sem acesso público) e nunca vão para o site, analytics ou auditoria (a auditoria
// guarda só o protocolo). Proteções do envio público: assinatura de abertura (tempo mínimo de preenchimento), campo
// isca, limite por IP (na rota), idempotência pela chave do formulário, duplicidade por restaurante + WhatsApp (um
// proprietário pode inscrever restaurantes DIFERENTES), validação e normalização de cada resposta, limites de tamanho.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { ApiError } from "../../shared/ApiError.js";
import { PERGUNTAS, ETAPAS, FORMULARIO_VERSAO, faixaFaturamento, FAIXAS, PRIORIDADE_CURTA } from "./formulario.js";
import { texto, uuidOuNulo } from "./esquemas.js";

export const STATUS = Object.freeze({
  nova: "Nova inscrição", em_analise: "Em análise", contato_iniciado: "Contato iniciado", qualificado: "Qualificado",
  reuniao_agendada: "Reunião agendada", proposta_apresentada: "Proposta apresentada", aguardando_decisao: "Aguardando decisão",
  convertido: "Convertido", nao_convertido: "Não convertido", arquivado: "Arquivado",
});
const QUALIFICADAS = new Set(["qualificado", "reuniao_agendada", "proposta_apresentada", "aguardando_decisao", "convertido"]);
const UFS = new Set("AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" "));
const ACAO = { RECEBIDA: "site.inscricao.recebida", ALTERADA: "site.inscricao.alterada", EXPORTADA: "site.inscricao.exportada", ANONIMIZADA: "site.inscricao.anonimizada", EXCLUIDA: "site.inscricao.excluida" };
const JANELA_DUPLICIDADE_DIAS = 90;
export const AVISO_PRIVACIDADE_VERSAO = "rascunho-2026-12-02";

// ---------------------------------------------------------------------------
// Abertura assinada (tempo mínimo de preenchimento, sem cookie e sem guardar nada)
// ---------------------------------------------------------------------------
const assinar = (segredo, s) => createHmac("sha256", segredo).update(s).digest("base64url");
export function emitirAbertura(segredo, agora = Date.now()) {
  const corpo = `${agora}.${randomBytes(6).toString("base64url")}`;
  return `${corpo}.${assinar(segredo, corpo)}`;
}
export function conferirAbertura(segredo, token, agora = Date.now(), { minimoMs = 4000, maximoMs = 6 * 3600_000 } = {}) {
  const p = String(token ?? "").split(".");
  if (p.length !== 3) return "invalida";
  const esperado = Buffer.from(assinar(segredo, `${p[0]}.${p[1]}`)), recebido = Buffer.from(p[2]);
  if (esperado.length !== recebido.length || !timingSafeEqual(esperado, recebido)) return "invalida";
  const idade = agora - Number(p[0]);
  if (!Number.isFinite(idade) || idade < 0) return "invalida";
  if (idade < minimoMs) return "rapida";
  if (idade > maximoMs) return "expirada";
  return "ok";
}

// ---------------------------------------------------------------------------
// Validação e normalização das respostas
// ---------------------------------------------------------------------------
export function moedaParaCentavos(s) {
  const limpo = String(s ?? "").replace(/R\$|\s/gi, "");
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$|^\d+(\.\d{1,2})?$/.test(limpo)) return null;
  const n = /,\d{1,2}$/.test(limpo) || limpo.includes(",") ? Number(limpo.replace(/\./g, "").replace(",", ".")) : Number(limpo.replace(/\.(?=\d{3}(\D|$))/g, ""));
  if (!Number.isFinite(n) || n < 0 || n > 100_000_000) return null;
  return Math.round(n * 100);
}
const reais = (c) => `R$ ${(c / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function validarRespostas(entrada) {
  if (!entrada || typeof entrada !== "object" || Array.isArray(entrada)) throw ApiError.badRequest("Respostas inválidas.");
  const saida = {}, erros = {};
  for (const p of PERGUNTAS) {
    const v = entrada[p.id];
    try {
      if (p.tipo === "escolha") {
        if (!p.opcoes.includes(v)) throw ApiError.badRequest("Escolha uma das opções.");
        saida[p.id] = v;
      } else if (p.tipo === "telefone") {
        let d = String(v ?? "").replace(/\D/g, "");
        if (d.length === 12 || d.length === 13) d = d.replace(/^55/, "");
        if (!/^[1-9]{2}9?\d{8}$/.test(d)) throw ApiError.badRequest("Informe DDD + número, por exemplo (86) 98877-6655.");
        saida[p.id] = `(${d.slice(0, 2)}) ${d.length === 11 ? `${d.slice(2, 7)}-${d.slice(7)}` : `${d.slice(2, 6)}-${d.slice(6)}`}`;
      } else if (p.tipo === "email") {
        const s = texto(v, p.rotulo, p.max, { obrigatorio: true }).toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) throw ApiError.badRequest("E-mail inválido.");
        saida[p.id] = s;
      } else if (p.tipo === "inteiro") {
        const s = String(v ?? "").trim();
        if (!/^\d{1,5}$/.test(s)) throw ApiError.badRequest("Informe um número.");
        const n = Number(s);
        if (n < p.min || n > p.maxValor) throw ApiError.badRequest(`Informe um número entre ${p.min} e ${p.maxValor}.`);
        saida[p.id] = n;
      } else if (p.tipo === "moeda") {
        const c = moedaParaCentavos(v);
        if (c == null) throw ApiError.badRequest("Informe o valor em reais, por exemplo R$ 234.895,05.");
        saida[p.id] = reais(c);
        saida[`${p.id}Centavos`] = c;
      } else if (p.tipo === "instagram") {
        let s = texto(v, p.rotulo, p.max, { obrigatorio: true });
        const m = /instagram\.com\/([A-Za-z0-9._]{1,30})/i.exec(s);
        if (m) s = `@${m[1]}`; else if (/^@?[A-Za-z0-9._]{1,30}$/.test(s)) s = `@${s.replace(/^@/, "")}`;
        saida[p.id] = s;
      } else {
        saida[p.id] = texto(v, p.rotulo, p.max, { obrigatorio: true, multilinha: p.tipo === "paragrafo" });
      }
    } catch (e) {
      erros[p.id] = e.message?.replace(/^.*?: /, "") || "Resposta inválida.";
    }
  }
  if (!erros.qtdComDelivery && !erros.qtdRestaurantes && saida.qtdComDelivery > saida.qtdRestaurantes) erros.qtdComDelivery = "Não pode ser maior que o total de restaurantes.";
  if (Object.keys(erros).length) throw ApiError.badRequest("Revise as respostas destacadas.", { codigo: "RESPOSTAS_INVALIDAS", erros });
  return saida;
}

/** Cidade/UF do endereço, quando dá para reconhecer ("Teresina - PI", "Teresina/PI", "..., PI"). Senão, null. */
export function cidadeUfDoEndereco(endereco) {
  const s = String(endereco ?? "");
  const m = /([A-Za-zÀ-ÿ' .]{2,60}?)\s*(?:[-/,–]\s*)([A-Z]{2})\b(?!.*\b[A-Z]{2}\b)/.exec(s);
  if (m && UFS.has(m[2])) return { cidade: m[1].split(",").pop().trim() || null, uf: m[2] };
  const u = /\b([A-Z]{2})\s*(?:,?\s*\d{5}-?\d{3})?\s*$/.exec(s.trim());
  return u && UFS.has(u[1]) ? { cidade: null, uf: u[1] } : { cidade: null, uf: null };
}

const normalizar = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export const dedupeHash = (restaurante, whatsapp) => createHash("sha256").update(`${normalizar(restaurante)}|${String(whatsapp).replace(/\D/g, "")}`).digest("hex");
const protocoloNovo = () => `CR-${Array.from(randomBytes(6), (b) => "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"[b % 32]).join("")}`;
const ORIGEM_CAMPOS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
function origemSegura(o) {
  const saida = {};
  if (o && typeof o === "object") {
    for (const k of ORIGEM_CAMPOS) { const v = typeof o[k] === "string" ? o[k].trim().toLowerCase().replace(/[^a-z0-9_.\-]/g, "").slice(0, 60) : ""; if (v) saida[k] = v; }
    if (typeof o.referencia === "string") { try { saida.referencia = new URL(o.referencia).hostname.slice(0, 120); } catch { /* ignora */ } }
    if (typeof o.pagina === "string" && /^\/[a-z0-9/_-]{0,80}$/i.test(o.pagina)) saida.pagina = o.pagina;
  }
  return saida;
}

// ---------------------------------------------------------------------------
// Envio público
// ---------------------------------------------------------------------------
export async function receber({ corpo = {}, ip, agora = new Date() }, deps) {
  if (corpo.website) throw ApiError.badRequest("Não foi possível enviar.", { codigo: "ENVIO_RECUSADO" });   // campo isca preenchido
  const abertura = conferirAbertura(deps.segredo, corpo.abertura, agora.getTime(), deps.limitesAbertura);
  if (abertura !== "ok") throw ApiError.badRequest(abertura === "expirada" ? "O formulário ficou aberto por muito tempo. Recarregue a página e envie de novo." : "Não foi possível validar o envio. Recarregue a página e tente de novo.", { codigo: `ABERTURA_${abertura.toUpperCase()}` });
  const chave = uuidOuNulo(corpo.chaveIdempotencia, "Chave do envio");
  if (!chave) throw ApiError.badRequest("Chave do envio ausente.");
  if (corpo.consentimento?.aceito !== true) throw ApiError.badRequest("Confirme que leu o aviso sobre o uso dos dados.", { codigo: "SEM_CONSENTIMENTO" });

  const db = deps.supabase;
  // Idempotência: o mesmo envio (reenvio por rede, duplo clique) devolve o MESMO protocolo, sem gravar de novo.
  const repetido = (await db.from("site_inscricoes").select("protocolo").eq("chave_idempotencia", chave).maybeSingle()).data;
  if (repetido) return { protocolo: repetido.protocolo, repetido: true };

  const r = validarRespostas(corpo.respostas);
  const hash = dedupeHash(r.restaurante, r.whatsapp);
  const desde = new Date(agora.getTime() - JANELA_DUPLICIDADE_DIAS * 864e5).toISOString();
  const anteriores = (await db.from("site_inscricoes").select("protocolo, created_at, anonimizada_em").eq("dedupe_hash", hash).order("created_at", { ascending: false }).limit(5)).data ?? [];
  const recente = anteriores.find((a) => !a.anonimizada_em && a.created_at >= desde);
  // Não devolve o protocolo existente: quem soubesse o restaurante e o WhatsApp de outra pessoa descobriria a aplicação dela.
  if (recente) return { duplicada: true };

  const { cidade, uf } = cidadeUfDoEndereco(r.endereco);
  const retencaoMeses = Number(deps.retencaoMeses ?? 24);
  const retencao = new Date(agora); retencao.setMonth(retencao.getMonth() + retencaoMeses);
  const linha = {
    protocolo: protocoloNovo(), chave_idempotencia: chave, respostas: r, formulario_versao: FORMULARIO_VERSAO,
    nome: r.nome, whatsapp: r.whatsapp, email: r.email, restaurante: r.restaurante, cidade, uf,
    qtd_restaurantes: r.qtdRestaurantes, faturamento_delivery_centavos: r.faturamentoDeliveryCentavos, faixa_faturamento: faixaFaturamento(r.faturamentoDeliveryCentavos),
    canal: r.canais, logistica: r.logistica, dre: r.dre, prioridade: r.prioridade,
    origem: origemSegura(corpo.origem), dedupe_hash: hash, ip_hmac: ip ? createHmac("sha256", deps.segredo).update(String(ip)).digest("hex") : null,
    consentimento: { aceito: true, versao: AVISO_PRIVACIDADE_VERSAO, em: agora.toISOString() },
    retencao_ate: retencao.toISOString().slice(0, 10), demonstrativa: deps.modo === "previa",
  };
  let gravada = await db.from("site_inscricoes").insert(linha).select("id, protocolo").single();
  if (gravada.error && /protocolo/.test(gravada.error.message ?? "")) { linha.protocolo = protocoloNovo(); gravada = await db.from("site_inscricoes").insert(linha).select("id, protocolo").single(); }
  if (gravada.error) {
    if (/chave_idempotencia|duplicate|23505/i.test(gravada.error.message ?? "")) {
      const ja = (await db.from("site_inscricoes").select("protocolo").eq("chave_idempotencia", chave).maybeSingle()).data;
      if (ja) return { protocolo: ja.protocolo, repetido: true };
    }
    throw ApiError.internal("Não foi possível registrar a inscrição agora. Tente de novo em instantes.");
  }
  await db.from("site_inscricoes_eventos").insert({ inscricao_id: gravada.data.id, tipo: "recebida", dados: { origem: linha.origem.utm_source ?? "direto" } });
  await deps.auditar({ acao: ACAO.RECEBIDA, atorTipo: "sistema", entidade: "site_inscricoes", entidadeId: gravada.data.id, detalhes: { protocolo: gravada.data.protocolo } });
  await deps.metricas?.registrar("conclusao_formulario", linha.origem.utm_source);
  return { protocolo: gravada.data.protocolo };
}

// ---------------------------------------------------------------------------
// Central comercial (Painel)
// ---------------------------------------------------------------------------
const COLS = "id, protocolo, nome, whatsapp, email, restaurante, cidade, uf, qtd_restaurantes, faturamento_delivery_centavos, faixa_faturamento, canal, logistica, dre, prioridade, prioridade_comercial, origem, status, responsavel_id, responsavel_nome, proxima_acao, data_retorno, anonimizada_em, demonstrativa, created_at, updated_at";
async function carregarTodas(db, { incluirDemonstrativas }) {
  const r = await db.from("site_inscricoes").select(COLS).order("created_at", { ascending: false }).limit(5000);
  if (r.error) throw ApiError.internal("Falha ao listar as inscrições.");
  return (r.data ?? []).filter((i) => incluirDemonstrativas || !i.demonstrativa);
}
const faixaUnidades = (n) => (n == null ? null : n <= 1 ? "1" : n <= 3 ? "2-3" : n <= 10 ? "4-10" : "10+");

export function filtrar(lista, f = {}) {
  const busca = normalizar(f.busca);
  const de = f.de ? `${f.de}T00:00:00` : null, ate = f.ate ? `${f.ate}T23:59:59.999` : null;
  let out = lista.filter((i) =>
    (!f.status || i.status === f.status) && (!f.uf || i.uf === f.uf) && (!f.cidade || normalizar(i.cidade) === normalizar(f.cidade))
    && (!f.faixa || i.faixa_faturamento === f.faixa) && (!f.unidades || faixaUnidades(i.qtd_restaurantes) === f.unidades)
    && (!f.canal || i.canal === f.canal) && (!f.desafio || PRIORIDADE_CURTA[i.prioridade] === f.desafio)
    && (!f.prioridade || i.prioridade_comercial === f.prioridade) && (!f.origem || (i.origem?.utm_source ?? "direto") === f.origem)
    && (!f.responsavel || i.responsavel_id === f.responsavel)
    && (!de || i.created_at >= de) && (!ate || i.created_at <= ate)
    && (!busca || normalizar(`${i.nome} ${i.restaurante} ${i.email} ${i.protocolo} ${i.cidade ?? ""}`).includes(busca)));
  const ordens = {
    recentes: (a, b) => b.created_at.localeCompare(a.created_at), antigas: (a, b) => a.created_at.localeCompare(b.created_at),
    faturamento: (a, b) => (b.faturamento_delivery_centavos ?? -1) - (a.faturamento_delivery_centavos ?? -1),
    retorno: (a, b) => String(a.data_retorno ?? "9999").localeCompare(String(b.data_retorno ?? "9999")),
    nome: (a, b) => a.nome.localeCompare(b.nome, "pt-BR"),
  };
  out = out.sort(ordens[f.ordem] ?? ordens.recentes);
  return out;
}

export async function listar({ filtros = {}, pagina = 1, porPagina = 50 }, deps) {
  const todas = await carregarTodas(deps.supabase, { incluirDemonstrativas: deps.modo === "previa" });
  const lista = filtrar(todas, filtros);
  const p = Math.max(1, Number(pagina) || 1), n = Math.min(200, Math.max(10, Number(porPagina) || 50));
  return {
    total: lista.length, pagina: p, porPagina: n, itens: lista.slice((p - 1) * n, p * n).map(resumo),
    opcoes: {
      status: STATUS, faixas: FAIXAS, desafios: [...new Set(Object.values(PRIORIDADE_CURTA))],
      ufs: [...new Set(todas.map((i) => i.uf).filter(Boolean))].sort(), cidades: [...new Set(todas.map((i) => i.cidade).filter(Boolean))].sort(),
      canais: [...new Set(todas.map((i) => i.canal).filter(Boolean))], origens: [...new Set(todas.map((i) => i.origem?.utm_source ?? "direto"))].sort(),
      unidades: ["1", "2-3", "4-10", "10+"],
    },
  };
}
const resumo = (i) => ({
  id: i.id, protocolo: i.protocolo, nome: i.nome, restaurante: i.restaurante, cidade: i.cidade, uf: i.uf, status: i.status,
  faixa: i.faixa_faturamento, unidades: i.qtd_restaurantes, canal: i.canal, desafio: PRIORIDADE_CURTA[i.prioridade] ?? null,
  prioridade: i.prioridade_comercial, origem: i.origem?.utm_source ?? "direto", responsavel: i.responsavel_nome, responsavelId: i.responsavel_id,
  proximaAcao: i.proxima_acao, dataRetorno: i.data_retorno, recebidaEm: i.created_at, anonimizada: !!i.anonimizada_em, demonstrativa: i.demonstrativa,
});

export async function kanban({ filtros = {} }, deps) {
  const lista = filtrar(await carregarTodas(deps.supabase, { incluirDemonstrativas: deps.modo === "previa" }), { ...filtros, status: undefined });
  return { colunas: Object.entries(STATUS).map(([id, rotulo]) => { const itens = lista.filter((i) => i.status === id); return { id, rotulo, total: itens.length, itens: itens.slice(0, 50).map(resumo) }; }) };
}

export async function obter({ id }, deps) {
  const iid = uuidOuNulo(id, "Inscrição");
  const r = (await deps.supabase.from("site_inscricoes").select("*").eq("id", iid).maybeSingle()).data;
  if (!r || (r.demonstrativa && deps.modo !== "previa")) throw ApiError.notFound("Inscrição não encontrada.");
  const ev = (await deps.supabase.from("site_inscricoes_eventos").select("id, tipo, dados, ator_nome, em").eq("inscricao_id", iid).order("id", { ascending: false }).limit(200)).data ?? [];
  const tituloEtapa = Object.fromEntries(ETAPAS.map((e) => [e.id, e.titulo]));
  const respostas = PERGUNTAS.map((p) => ({ id: p.id, etapa: tituloEtapa[p.etapa] ?? p.etapa, pergunta: p.rotulo, resposta: r.respostas?.[p.id] ?? null }));
  const { respostas: _bruto, ip_hmac: _ip, dedupe_hash: _h, chave_idempotencia: _k, ...resto } = r;
  return { ...resto, faixaRotulo: FAIXAS[r.faixa_faturamento] ?? null, desafioRotulo: PRIORIDADE_CURTA[r.prioridade] ?? null, respostas, eventos: ev, statusRotulo: STATUS[r.status] };
}

export async function atualizar({ id, corpo = {}, autor, req }, deps) {
  const atual = await obter({ id }, deps);
  if (atual.anonimizada_em) throw new ApiError(409, "Inscrição anonimizada: não pode mais ser alterada.");
  const mud = {}, eventos = [];
  if (corpo.status !== undefined) {
    if (!STATUS[corpo.status]) throw ApiError.badRequest("Status inválido.");
    if (corpo.status !== atual.status) { mud.status = corpo.status; eventos.push({ tipo: "status", dados: { de: atual.status, para: corpo.status } }); }
  }
  if (corpo.responsavelId !== undefined) {
    const rid = uuidOuNulo(corpo.responsavelId, "Responsável");
    let nome = null;
    if (rid) {
      const ok = (await deps.supabase.from("painel_administrativo_usuarios").select("usuario_id").eq("usuario_id", rid).eq("ativo", true).maybeSingle()).data;
      if (!ok) throw ApiError.badRequest("O responsável precisa ter acesso ao Painel Administrativo.");
      nome = (await deps.supabase.from("perfis").select("nome, email").eq("id", rid).maybeSingle()).data?.nome ?? null;
    }
    if (rid !== atual.responsavel_id) { Object.assign(mud, { responsavel_id: rid, responsavel_nome: nome }); eventos.push({ tipo: "responsavel", dados: { para: nome } }); }
  }
  if (corpo.proximaAcao !== undefined || corpo.dataRetorno !== undefined) {
    const acao = corpo.proximaAcao !== undefined ? texto(corpo.proximaAcao, "Próxima ação", 300) : atual.proxima_acao;
    const data = corpo.dataRetorno !== undefined ? (corpo.dataRetorno ? (/^\d{4}-\d{2}-\d{2}$/.test(corpo.dataRetorno) ? corpo.dataRetorno : (() => { throw ApiError.badRequest("Data de retorno inválida."); })()) : null) : atual.data_retorno;
    if (acao !== atual.proxima_acao || data !== atual.data_retorno) { Object.assign(mud, { proxima_acao: acao, data_retorno: data }); eventos.push({ tipo: "proxima_acao", dados: { acao, data } }); }
  }
  if (corpo.prioridade !== undefined) {
    const p = corpo.prioridade || null;
    if (p && !["alta", "media", "baixa"].includes(p)) throw ApiError.badRequest("Prioridade inválida.");
    if (p !== atual.prioridade_comercial) { mud.prioridade_comercial = p; eventos.push({ tipo: "status", dados: { prioridade: p } }); }
  }
  if (!Object.keys(mud).length) return atual;
  const r = await deps.supabase.from("site_inscricoes").update(mud).eq("id", atual.id).select("id");
  if (r.error) throw ApiError.internal("Falha ao salvar a inscrição.");
  for (const e of eventos) await deps.supabase.from("site_inscricoes_eventos").insert({ inscricao_id: atual.id, ...e, ator_id: autor?.id ?? null, ator_nome: autor?.nome ?? null });
  await deps.auditar({ acao: ACAO.ALTERADA, atorId: autor?.id, atorEmail: autor?.email, entidade: "site_inscricoes", entidadeId: atual.id, detalhes: { protocolo: atual.protocolo, campos: Object.keys(mud) }, ip: req?.ip });
  return obter({ id }, deps);
}

/** Contato registrado À MÃO pela equipe (nada é enviado ao interessado por aqui). */
export async function registrar({ id, corpo = {}, autor }, deps) {
  const atual = await obter({ id }, deps);
  if (atual.anonimizada_em) throw new ApiError(409, "Inscrição anonimizada.");
  const tipo = corpo.tipo === "contato" ? "contato" : "observacao";
  const dados = tipo === "contato"
    ? { canal: ["whatsapp", "telefone", "email", "reuniao", "outro"].includes(corpo.canal) ? corpo.canal : "outro", resumo: texto(corpo.texto, "Resumo do contato", 1000, { obrigatorio: true, multilinha: true }), quando: /^\d{4}-\d{2}-\d{2}/.test(corpo.quando ?? "") ? corpo.quando.slice(0, 16) : null }
    : { texto: texto(corpo.texto, "Observação", 2000, { obrigatorio: true, multilinha: true }) };
  await deps.supabase.from("site_inscricoes_eventos").insert({ inscricao_id: atual.id, tipo, dados, ator_id: autor?.id ?? null, ator_nome: autor?.nome ?? null });
  return obter({ id }, deps);
}

const celula = (v) => { const s = String(v ?? "").replace(/"/g, '""'); return `"${/^[=+\-@\t\r]/.test(s) ? `'${s}` : s}"`; };
export async function exportar({ filtros = {}, autor, req }, deps) {
  const lista = filtrar(await carregarTodas(deps.supabase, { incluirDemonstrativas: deps.modo === "previa" }), filtros).filter((i) => !i.anonimizada_em);
  const cab = ["Protocolo", "Recebida em", "Status", "Nome", "WhatsApp", "E-mail", "Restaurante", "Cidade", "UF", "Restaurantes", "Faixa de faturamento", "Canais", "Logística", "DRE e fluxo", "Desafio principal", "Prioridade", "Responsável", "Próxima ação", "Retorno", "Origem"];
  const linhas = lista.map((i) => [i.protocolo, i.created_at, STATUS[i.status], i.nome, i.whatsapp, i.email, i.restaurante, i.cidade, i.uf, i.qtd_restaurantes, FAIXAS[i.faixa_faturamento], i.canal, i.logistica, i.dre, PRIORIDADE_CURTA[i.prioridade], i.prioridade_comercial, i.responsavel_nome, i.proxima_acao, i.data_retorno, i.origem?.utm_source ?? "direto"].map(celula).join(";"));
  await deps.auditar({ acao: ACAO.EXPORTADA, atorId: autor?.id, atorEmail: autor?.email, entidade: "site_inscricoes", entidadeId: null, detalhes: { quantidade: lista.length, filtros }, ip: req?.ip });
  return { nome: `inscricoes-${new Date().toISOString().slice(0, 10)}.csv`, conteudo: `﻿${cab.map(celula).join(";")}\n${linhas.join("\n")}\n`, quantidade: lista.length };
}

/** Direitos do titular / retenção: tira os dados pessoais e o texto livre, mantém só o que serve à estatística. */
export async function anonimizar({ id, corpo = {}, autor, req }, deps) {
  const atual = await obter({ id }, deps);
  if (atual.anonimizada_em) return atual;
  const motivo = texto(corpo.motivo, "Motivo", 300, { obrigatorio: true });
  const mantidas = { logistica: atual.logistica, canais: atual.canal, dre: atual.dre, prioridade: atual.prioridade };
  const r = await deps.supabase.from("site_inscricoes").update({
    nome: "[anonimizado]", whatsapp: "[anonimizado]", email: "[anonimizado]", restaurante: "[anonimizado]", cidade: null,
    respostas: mantidas, ip_hmac: null, proxima_acao: null, anonimizada_em: new Date().toISOString(),
  }).eq("id", atual.id).select("id");
  if (r.error) throw ApiError.internal("Falha ao anonimizar.");
  await deps.supabase.from("site_inscricoes_eventos").insert({ inscricao_id: atual.id, tipo: "anonimizacao", dados: { motivo }, ator_id: autor?.id ?? null, ator_nome: autor?.nome ?? null });
  await deps.auditar({ acao: ACAO.ANONIMIZADA, atorId: autor?.id, atorEmail: autor?.email, entidade: "site_inscricoes", entidadeId: atual.id, detalhes: { protocolo: atual.protocolo, motivo }, ip: req?.ip });
  return obter({ id }, deps);
}

/** Aplica a retenção: anonimiza o que passou de `retencao_ate`. */
export async function aplicarRetencao({ autor, req, hoje = new Date().toISOString().slice(0, 10) }, deps) {
  const lista = await carregarTodas(deps.supabase, { incluirDemonstrativas: true });
  const r = await deps.supabase.from("site_inscricoes").select("id, retencao_ate, anonimizada_em").order("created_at").limit(5000);
  const vencidas = (r.data ?? []).filter((i) => !i.anonimizada_em && i.retencao_ate < hoje);
  for (const v of vencidas) await anonimizar({ id: v.id, corpo: { motivo: "Prazo de retenção encerrado" }, autor, req }, { ...deps, modo: "previa" });
  return { anonimizadas: vencidas.length, avaliadas: lista.length };
}

/** Visão geral comercial — só o que existe de verdade; o que depende de integração inexistente volta null. */
export async function visaoGeral({ de, ate } = {}, deps) {
  const todas = await carregarTodas(deps.supabase, { incluirDemonstrativas: deps.modo === "previa" });
  const lista = filtrar(todas, { de, ate });
  const ids = new Set(lista.map((i) => i.id));
  const ev = (await deps.supabase.from("site_inscricoes_eventos").select("inscricao_id, tipo, dados").eq("tipo", "status").limit(20000)).data ?? [];
  const reunioes = new Set(ev.filter((e) => ids.has(e.inscricao_id) && e.dados?.para === "reuniao_agendada").map((e) => e.inscricao_id));
  const m = await deps.metricas.totais({ de, ate });
  const contar = (f) => lista.reduce((acc, i) => { const k = f(i) ?? "Não informado"; acc[k] = (acc[k] ?? 0) + 1; return acc; }, {});
  const semana = (iso) => { const d = new Date(iso); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
  const convertidos = lista.filter((i) => i.status === "convertido").length;
  return {
    periodo: { de: de ?? null, ate: ate ?? null },
    visualizacoes: m.visualizacao_pagina ?? 0,
    inscricoes: lista.length,
    qualificadas: lista.filter((i) => QUALIFICADAS.has(i.status)).length,
    taxaConclusao: m.inicio_formulario ? Math.round((m.conclusao_formulario / m.inicio_formulario) * 1000) / 10 : null,
    taxaConversao: lista.length ? Math.round((convertidos / lista.length) * 1000) / 10 : null,
    reunioesAgendadas: reunioes.size, convertidos,
    cliquesHotmart: m.clique_hotmart ?? 0, vendasHotmart: null,   // sem integração: nunca estimado
    cliquesQueroCrescer: m.clique_quero_crescer ?? 0,
    origem: contar((i) => i.origem?.utm_source ?? "direto"),
    evolucao: Object.entries(contar((i) => semana(i.created_at))).sort(([a], [b]) => a.localeCompare(b)).map(([semanaDe, total]) => ({ semanaDe, total })),
    desafios: contar((i) => PRIORIDADE_CURTA[i.prioridade]),
    regiao: contar((i) => i.uf),
    faixas: Object.fromEntries(Object.entries(contar((i) => i.faixa_faturamento)).map(([k, v]) => [FAIXAS[k] ?? k, v])),
    status: Object.fromEntries(Object.keys(STATUS).map((s) => [s, lista.filter((i) => i.status === s).length])),
  };
}
