// CONECTOR do ponto eletrônico: transporte HTTP genérico (autenticação, tempo-limite, retry limitado, paginação, idempotência,
// logs sem segredo) + execução de um ADAPTADOR de fornecedor. DESLIGADO por padrão: sem `habilitado: true` E sem adaptador real,
// nenhuma chamada sai. Nada aqui sabe endpoints de fornecedor — quem sabe é o adaptador, que ainda não existe (aguarda documentação).
import { normalizarPagina, RECURSO } from "./contrato.js";

export const MOTIVO_CONECTOR = Object.freeze({
  DESLIGADO: "INTEGRACAO_PONTO_DESLIGADA", SEM_ADAPTADOR: "SEM_ADAPTADOR_DE_FORNECEDOR", SEM_CREDENCIAL: "SEM_CREDENCIAL",
  AUTENTICACAO: "FALHA_DE_AUTENTICACAO", LIMITE: "LIMITE_DE_TENTATIVAS", PAGINAS: "LIMITE_DE_PAGINAS", RESPOSTA: "RESPOSTA_INVALIDA",
});
export class ErroDoConector extends Error {
  constructor(motivo, mensagem, detalhes = {}) { super(mensagem); this.name = "ErroDoConector"; this.motivo = motivo; this.detalhes = detalhes; }
}

const SEGREDO = /(authorization|token|senha|password|secret|segredo|api[-_]?key|cookie|credencial)/i;
/** Remove segredos de qualquer objeto antes de logar (chaves suspeitas viram "[protegido]"; strings longas com Bearer também). */
export function semSegredos(v, profundidade = 0) {
  if (profundidade > 6) return "[…]";
  if (typeof v === "string") return v.replace(/(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/g, "$1 [protegido]");
  if (Array.isArray(v)) return v.map((x) => semSegredos(x, profundidade + 1));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SEGREDO.test(k) ? "[protegido]" : semSegredos(x, profundidade + 1)]));
  return v;
}

/**
 * Transporte HTTP. `credenciais()` é chamada a cada requisição (cofre/variável do servidor; nunca o frontend) e devolve
 * { cabecalhos } — o conector não guarda nem loga o conteúdo. `fetch` injetável (testes).
 */
export function criarTransporte({ baseUrl, credenciais, fetch: f = globalThis.fetch, tempoLimiteMs = 15000, maxTentativas = 4, esperaBaseMs = 500, esperar = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {} }) {
  if (!baseUrl || !/^https:\/\//.test(baseUrl)) throw new ErroDoConector(MOTIVO_CONECTOR.SEM_ADAPTADOR, "Endereço do fornecedor ausente ou sem HTTPS.");
  if (typeof credenciais !== "function") throw new ErroDoConector(MOTIVO_CONECTOR.SEM_CREDENCIAL, "Credencial do ponto não configurada no servidor.");
  async function requisitar(caminho, { metodo = "GET", consulta = {}, corpo, chaveIdempotencia } = {}) {
    const url = new URL(caminho, baseUrl);
    for (const [k, v] of Object.entries(consulta)) if (v != null) url.searchParams.set(k, String(v));
    for (let tentativa = 1; ; tentativa += 1) {
      const { cabecalhos = {} } = (await credenciais()) ?? {};
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), tempoLimiteMs);
      let resp; let falhaRede = null;
      try {
        resp = await f(url, { method: metodo, signal: ctl.signal, headers: { accept: "application/json", ...(corpo ? { "content-type": "application/json" } : {}), ...(chaveIdempotencia ? { "idempotency-key": chaveIdempotencia } : {}), ...cabecalhos }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) });
      } catch (e) { falhaRede = e; } finally { clearTimeout(timer); }
      const status = resp?.status ?? 0;
      log({ evento: "ponto.requisicao", metodo, caminho: url.pathname, tentativa, status, falhaRede: falhaRede ? String(falhaRede.name) : null });
      if (status === 401 || status === 403) throw new ErroDoConector(MOTIVO_CONECTOR.AUTENTICACAO, "O fornecedor do ponto recusou a credencial.", { status });
      const repetivel = falhaRede || status === 429 || status >= 500;
      if (!repetivel) {
        if (status < 200 || status >= 300) throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, `Resposta ${status} do fornecedor do ponto.`, { status });
        try { return await resp.json(); } catch { throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, "Resposta do ponto não é JSON.", { status }); }
      }
      if (tentativa >= maxTentativas) throw new ErroDoConector(MOTIVO_CONECTOR.LIMITE, "O fornecedor do ponto não respondeu dentro do limite de tentativas.", { status, tentativas: tentativa });
      const retryAfter = Number(resp?.headers?.get?.("retry-after"));
      await esperar(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 60000) : esperaBaseMs * 2 ** (tentativa - 1));
    }
  }
  return Object.freeze({ requisitar });
}

/**
 * Conector: lê um recurso página a página pelo ADAPTADOR, normaliza no contrato interno e devolve registros + erros por registro.
 * `habilitado` vem da configuração do servidor (FV2_PONTO_HABILITADO=1) — falso por padrão.
 */
export function criarConectorDePonto({ habilitado = false, adaptador = null, transporte = null, maxPaginas = 200, log = () => {} } = {}) {
  async function buscar(recurso, filtro = {}) {
    if (!habilitado) throw new ErroDoConector(MOTIVO_CONECTOR.DESLIGADO, "A integração com o ponto eletrônico está desligada (aguarda a documentação da API).");
    if (!adaptador || typeof adaptador.listar !== "function") throw new ErroDoConector(MOTIVO_CONECTOR.SEM_ADAPTADOR, "Nenhum adaptador de fornecedor configurado.");
    if (!RECURSO[recurso]) throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, "Recurso desconhecido.");
    const registros = []; const erros = []; const cursoresVistos = new Set();
    let cursor = filtro.cursor ?? null; let marcaIncremental = null; let paginas = 0;
    do {
      if (++paginas > maxPaginas) throw new ErroDoConector(MOTIVO_CONECTOR.PAGINAS, "Paginação passou do limite de páginas.", { paginas });
      const pg = await adaptador.listar(recurso, { ...filtro, cursor }, transporte);
      if (!pg || !Array.isArray(pg.itens)) throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, "Página sem lista de itens.");
      const n = normalizarPagina(recurso, pg.itens);
      registros.push(...n.registros); erros.push(...n.erros);
      marcaIncremental = pg.marcaIncremental ?? marcaIncremental;
      cursor = pg.proximoCursor ?? null;
      if (cursor != null && cursoresVistos.has(cursor)) throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, "Cursor de paginação repetido (laço).", { cursor: String(cursor).slice(0, 40) });
      if (cursor != null) cursoresVistos.add(cursor);
    } while (cursor != null);
    log(semSegredos({ evento: "ponto.leitura", recurso, fornecedor: adaptador.nome, paginas, registros: registros.length, erros: erros.length }));
    return { fornecedor: adaptador.nome, recurso, registros, erros, marcaIncremental, paginas, completo: true };
  }
  return Object.freeze({ habilitado: habilitado === true, fornecedor: adaptador?.nome ?? null, buscar });
}
