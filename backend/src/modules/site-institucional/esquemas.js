// Validação e PROJEÇÃO PÚBLICA de todo conteúdo do site. Regras:
//   * Só texto simples: nada de HTML, script ou estilo. Tag (`<x`, `</x`, `<!`) é RECUSADA, não "limpa" — quem escreve vê o
//     erro. Na saída, o renderizador ainda escapa tudo (defesa em profundidade).
//   * Links só https (e só para os destinos internos conhecidos quando são CTAs).
//   * A projeção pública é uma LISTA FECHADA de campos por tipo: o que não está nela (origem interna do caso, autorização,
//     notas) nunca chega à API pública, nem por engano.
import { ApiError } from "../../shared/ApiError.js";

const CONTROLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g;
const TAG = /<\s*[a-zA-Z!\/?]/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function texto(v, rotulo, max, { obrigatorio = false, multilinha = false } = {}) {
  if (v == null || (typeof v === "string" && v.trim() === "")) {
    if (obrigatorio) throw ApiError.badRequest(`${rotulo}: obrigatório.`, { campo: rotulo });
    return null;
  }
  if (typeof v !== "string" && typeof v !== "number") throw ApiError.badRequest(`${rotulo}: valor inválido.`, { campo: rotulo });
  let s = String(v).replace(/\r\n?/g, "\n").replace(CONTROLE, "");
  s = multilinha ? s.split("\n").map((l) => l.replace(/\s+$/, "")).join("\n").replace(/\n{3,}/g, "\n\n").trim() : s.replace(/\s+/g, " ").trim();
  if (TAG.test(s)) throw ApiError.badRequest(`${rotulo}: use texto simples, sem HTML.`, { campo: rotulo, codigo: "HTML_NAO_PERMITIDO" });
  if (s.length > max) throw ApiError.badRequest(`${rotulo}: até ${max} caracteres.`, { campo: rotulo });
  return s;
}

export function urlHttps(v, rotulo, { obrigatorio = false, hosts = null } = {}) {
  const s = texto(v, rotulo, 500, { obrigatorio });
  if (s == null) return null;
  let u;
  try { u = new URL(s); } catch { throw ApiError.badRequest(`${rotulo}: endereço inválido.`, { campo: rotulo }); }
  if (u.protocol !== "https:" || u.username || u.password) throw ApiError.badRequest(`${rotulo}: use um endereço https.`, { campo: rotulo });
  if (hosts && !hosts.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))) throw ApiError.badRequest(`${rotulo}: domínio não permitido.`, { campo: rotulo });
  return u.toString();
}

export const uuidOuNulo = (v, rotulo) => {
  if (v == null || v === "") return null;
  if (typeof v !== "string" || !UUID.test(v)) throw ApiError.badRequest(`${rotulo}: identificador inválido.`, { campo: rotulo });
  return v.toLowerCase();
};
const listaUuids = (v, rotulo, max = 30) => {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > max) throw ApiError.badRequest(`${rotulo}: lista inválida.`);
  return [...new Set(v.map((x, i) => uuidOuNulo(x, `${rotulo} ${i + 1}`)).filter(Boolean))];
};
const bool = (v) => v === true;
const inteiro = (v, rotulo, min, max) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw ApiError.badRequest(`${rotulo}: número inválido.`, { campo: rotulo });
  return n;
};
const data = (v, rotulo) => {
  if (v == null || v === "") return null;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) throw ApiError.badRequest(`${rotulo}: data inválida.`, { campo: rotulo });
  return v;
};
const autorizacao = (v) => {
  if (!v || typeof v !== "object") return { registrada: false };
  const registrada = v.registrada === true;
  return {
    registrada,
    titular: texto(v.titular, "Autorização — quem autorizou", 120, { obrigatorio: registrada }),
    forma: texto(v.forma, "Autorização — como foi registrada", 300, { obrigatorio: registrada }),
    data: data(v.data, "Autorização — data") ?? (registrada ? (() => { throw ApiError.badRequest("Autorização — data: obrigatória."); })() : null),
    escopo: texto(v.escopo, "Autorização — o que foi autorizado", 500),
  };
};
const links = (v) => {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > 10) throw ApiError.badRequest("Links: lista inválida.");
  return v.map((l, i) => ({ rotulo: texto(l?.rotulo, `Link ${i + 1} — texto`, 80, { obrigatorio: true }), url: urlHttps(l?.url, `Link ${i + 1} — endereço`, { obrigatorio: true }) }));
};

/** Blocos de texto fixos da landing (chave = lugar na página). */
export const BLOCOS = Object.freeze({
  hero: "Primeira dobra", historia: "Nossa história (abertura)", resultados: "Resultados (abertura)", metodologia: "Metodologia (abertura)",
  eventos: "Eventos (abertura)", tecnologia: "Tecnologia (abertura)", depoimentos: "Depoimentos (abertura)", jornada: "Jornada (abertura)",
  cta_final: "Chamada final", contato: "Contato", redes: "Redes sociais", privacidade: "Aviso de privacidade",
});

export const TIPOS = Object.freeze({
  bloco: {
    rotulo: "Bloco de texto",
    validar(d, ctx) {
      if (!BLOCOS[ctx.chave]) throw ApiError.badRequest("Bloco desconhecido.");
      if (ctx.chave === "contato") return { whatsapp: texto(d.whatsapp, "WhatsApp", 30), email: texto(d.email, "E-mail", 160), endereco: texto(d.endereco, "Endereço", 300), horario: texto(d.horario, "Horário", 120) };
      if (ctx.chave === "redes") return { instagram: urlHttps(d.instagram, "Instagram", { hosts: ["instagram.com"] }), youtube: urlHttps(d.youtube, "YouTube", { hosts: ["youtube.com", "youtu.be"] }), linkedin: urlHttps(d.linkedin, "LinkedIn", { hosts: ["linkedin.com"] }), site: urlHttps(d.site, "Outro link") };
      return {
        titulo: texto(d.titulo, "Título", 160), subtitulo: texto(d.subtitulo, "Subtítulo", 300), texto: texto(d.texto, "Texto", 4000, { multilinha: true }),
        ctaRotulo: texto(d.ctaRotulo, "Texto do botão", 60),
      };
    },
    publico: (d) => d,
  },
  marco: {
    rotulo: "Marco da história",
    validar: (d) => ({ ano: texto(d.ano, "Ano ou período", 20, { obrigatorio: true }), titulo: texto(d.titulo, "Título", 120, { obrigatorio: true }), texto: texto(d.texto, "Texto", 1500, { multilinha: true }), midiaId: uuidOuNulo(d.midiaId, "Imagem") }),
    publico: (d) => ({ ano: d.ano, titulo: d.titulo, texto: d.texto, midiaId: d.midiaId }),
  },
  pessoa: {
    rotulo: "Fundador ou equipe",
    validar: (d) => ({ nome: texto(d.nome, "Nome", 120, { obrigatorio: true }), papel: texto(d.papel, "Papel", 120), bio: texto(d.bio, "Apresentação", 2000, { multilinha: true }), midiaId: uuidOuNulo(d.midiaId, "Foto"), fundador: bool(d.fundador), autorizacao: autorizacao(d.autorizacao) }),
    publico: (d) => ({ nome: d.nome, papel: d.papel, bio: d.bio, midiaId: d.midiaId, fundador: d.fundador }),
    exigeAutorizacao: true,
  },
  metodo_fase: {
    rotulo: "Fase da metodologia",
    validar: (d) => ({ numero: inteiro(d.numero, "Número da fase", 1, 9) ?? (() => { throw ApiError.badRequest("Número da fase: obrigatório."); })(), nome: texto(d.nome, "Nome", 60, { obrigatorio: true }), descricaoOficial: texto(d.descricaoOficial, "Descrição oficial", 300), fonte: texto(d.fonte, "Fonte da descrição", 160), descricao: texto(d.descricao, "Como a mentoria trabalha esta fase", 2000, { multilinha: true }) }),
    publico: (d) => ({ numero: d.numero, nome: d.nome, descricaoOficial: d.descricaoOficial, fonte: d.fonte, descricao: d.descricao }),
  },
  faq: {
    rotulo: "Pergunta frequente",
    validar: (d) => ({ pergunta: texto(d.pergunta, "Pergunta", 200, { obrigatorio: true }), resposta: texto(d.resposta, "Resposta", 2000, { obrigatorio: true, multilinha: true }) }),
    publico: (d) => ({ pergunta: d.pergunta, resposta: d.resposta }),
  },
  evento: {
    rotulo: "Evento",
    validar: (d) => ({
      nome: texto(d.nome, "Nome do evento", 120, { obrigatorio: true }), edicao: texto(d.edicao, "Edição", 60), data: data(d.data, "Data"),
      cidade: texto(d.cidade, "Cidade", 80), local: texto(d.local, "Local", 160), descricao: texto(d.descricao, "Descrição", 3000, { multilinha: true }),
      // Texto livre de quem cadastra: nada é presumido (participação, palestra, estande, parceria).
      participacao: texto(d.participacao, "Tipo de participação", 160),
      capaId: uuidOuNulo(d.capaId, "Imagem de capa"), midias: listaUuids(d.midias, "Fotografias e vídeos", 40),
      links: links(d.links),
    }),
    publico: (d) => ({ nome: d.nome, edicao: d.edicao, data: d.data, cidade: d.cidade, local: d.local, descricao: d.descricao, participacao: d.participacao, capaId: d.capaId, midias: d.midias, links: d.links }),
  },
  depoimento: {
    rotulo: "Depoimento",
    validar: (d) => ({
      nome: texto(d.nome, "Nome autorizado", 120, { obrigatorio: true }), empresa: texto(d.empresa, "Empresa", 120), cargo: texto(d.cargo, "Cargo", 80),
      fotoId: uuidOuNulo(d.fotoId, "Fotografia"), texto: texto(d.texto, "Depoimento escrito", 1500, { multilinha: true }), videoId: uuidOuNulo(d.videoId, "Vídeo"),
      data: data(d.data, "Data"), casoId: uuidOuNulo(d.casoId, "Estudo de caso"), autorizacao: autorizacao(d.autorizacao),
    }),
    publico: (d) => ({ nome: d.nome, empresa: d.empresa, cargo: d.cargo, fotoId: d.fotoId, texto: d.texto, videoId: d.videoId, data: d.data, casoId: d.casoId }),
    exigeAutorizacao: true,
  },
  caso: {
    rotulo: "Estudo de caso",
    // Os números vêm do construtor (casos.js), não do formulário livre: aqui só se valida a narrativa e as escolhas de exibição.
    validar: (d, ctx) => ({
      titulo: texto(d.titulo, "Título", 120, { obrigatorio: true }),
      identificacao: d.identificacao === "real" ? "real" : "anonimizada",
      empresaNome: texto(d.empresaNome, "Nome da empresa", 120), rotuloAnonimo: texto(d.rotuloAnonimo, "Identificação anonimizada", 120),
      segmento: texto(d.segmento, "Segmento", 80), cidade: texto(d.cidade, "Cidade", 80), uf: texto(d.uf, "UF", 2),
      resumo: texto(d.resumo, "Resumo", 400, { multilinha: true }), contexto: texto(d.contexto, "Contexto inicial", 3000, { multilinha: true }),
      desafios: texto(d.desafios, "Desafios", 3000, { multilinha: true }), estrategias: texto(d.estrategias, "Estratégias adotadas", 3000, { multilinha: true }),
      linhaTempo: (Array.isArray(d.linhaTempo) ? d.linhaTempo : []).slice(0, 12).map((m, i) => ({ quando: texto(m?.quando, `Linha do tempo ${i + 1} — quando`, 40, { obrigatorio: true }), texto: texto(m?.texto, `Linha do tempo ${i + 1} — texto`, 400, { obrigatorio: true }) })),
      exibir: { valoresAbsolutos: bool(d.exibir?.valoresAbsolutos), graficos: d.exibir?.graficos !== false, fotos: bool(d.exibir?.fotos), depoimentos: bool(d.exibir?.depoimentos) },
      midias: listaUuids(d.midias, "Fotografias", 20), videoId: uuidOuNulo(d.videoId, "Vídeo"), depoimentoIds: listaUuids(d.depoimentoIds, "Depoimentos", 6),
      autorizacao: autorizacao(d.autorizacao),
      // Retrato dos indicadores: só o construtor grava (ctx.indicadores); a edição de texto preserva o que já existe.
      indicadores: ctx.indicadores ?? d.indicadores ?? null,
    }),
    publico: (d) => publicoCaso(d),
    exigeAutorizacao: true,
    revisaoIndependente: true,
  },
});

/** Projeção pública do caso: respeita as escolhas de exibição e NUNCA inclui a empresa de origem nem a autorização. */
export function publicoCaso(d) {
  const ind = d.indicadores ?? null;
  const nome = d.identificacao === "real" && d.empresaNome ? d.empresaNome : (d.rotuloAnonimo || "Operação mentorada");
  const indicadores = ind ? {
    fonte: ind.fonte, periodoAntes: ind.periodoAntes, periodoDepois: ind.periodoDepois, meses: ind.meses, geradoEm: ind.geradoEm,
    metodo: ind.metodo,
    itens: (ind.itens ?? []).map((i) => ({
      chave: i.chave, rotulo: i.rotulo, unidade: i.unidade, variacaoPercentual: i.variacaoPercentual, pontosPercentuais: i.pontosPercentuais,
      menorMelhor: i.menorMelhor,
      ...(d.exibir?.valoresAbsolutos || i.unidade !== "reais" ? { antes: i.antes, depois: i.depois } : {}),
      ...(d.exibir?.graficos ? { serie: (i.serie ?? []).map((p) => ({ mes: p.mes, fase: p.fase, ...(d.exibir?.valoresAbsolutos || i.unidade !== "reais" ? { valor: p.valor } : { indice: p.indice }) })) } : {}),
    })),
  } : null;
  return {
    titulo: d.titulo, empresa: nome, identificacao: d.identificacao, segmento: d.segmento, cidade: d.cidade, uf: d.uf,
    resumo: d.resumo, contexto: d.contexto, desafios: d.desafios, estrategias: d.estrategias, linhaTempo: d.linhaTempo,
    indicadores, exibir: d.exibir, midias: d.exibir?.fotos ? d.midias : [], videoId: d.videoId, depoimentoIds: d.exibir?.depoimentos ? d.depoimentoIds : [],
  };
}

export function validarConteudo(tipo, dados, ctx = {}) {
  const t = TIPOS[tipo];
  if (!t) throw ApiError.badRequest("Tipo de conteúdo desconhecido.");
  if (dados == null || typeof dados !== "object" || Array.isArray(dados)) throw ApiError.badRequest("Dados inválidos.");
  if (JSON.stringify(dados).length > 60_000) throw ApiError.badRequest("Conteúdo grande demais.");
  return t.validar(dados, ctx);
}

export const slugDe = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
