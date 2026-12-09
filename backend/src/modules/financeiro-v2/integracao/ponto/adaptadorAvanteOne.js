// ADAPTADOR AvanteOne (ponto eletrônico) — Financeiro 3.0, Colaboradores, fase 4.
//
// Só traduz a API DOCUMENTADA pelo fornecedor ("Resumo — Busca de dados na API de ponto", 08/12/2026) para o contrato interno
// (contrato.js). Somente LEITURA (GET). Nenhum endpoint, parâmetro ou filtro fora do documento é usado:
//   GET /api/rh/integrations/v1/company
//   GET /api/rh/integrations/v1/employees/?status=active&unit_id=<id>&page_size=50
//   GET /api/rh/integrations/v1/time-records?start_date=<AAAA-MM-DD>&end_date=<AAAA-MM-DD>&employee_id=<id>
//   GET /api/rh/integrations/v1/schedules
// Paginação: { count, next, previous, results }. `next` é uma URL completa: só é seguida se for do MESMO domínio do ambiente e do
// MESMO endpoint (o transporte recusa outro domínio e nunca manda a credencial para fora).
//
// Identidade externa = AMBIENTE + id numérico: os ids do AvanteOne se repetem entre ambientes (Açaí, Subway Saci, North), então a
// FONTE gravada é "AVANTEONE:<ambiente>" e nunca só o número.
//
// A API não tem número de revisão: a revisão gravada é a IMPRESSÃO DO CONTEÚDO (SHA-256 dos campos recebidos, em ordem fixa). Mesmo
// conteúdo ⇒ mesma revisão (nada muda); conteúdo diferente ⇒ alteração observada (o histórico local guarda a anterior). Nenhuma
// revisão é inventada como se viesse do fornecedor (o prefixo "conteudo:" deixa isso explícito).
import { createHash } from "node:crypto";
import { ErroDoConector, MOTIVO_CONECTOR } from "./conector.js";
import { RECURSO } from "./contrato.js";

export const FORNECEDOR_AVANTEONE = "AVANTEONE";
// Forma canônica COM barra final: o servidor responde 301 (mesmo domínio) de /company para /company/ etc. — e o `next` documentado já
// vem com barra (/time-records/?...). O transporte não segue redirecionamentos (a credencial não sai do pedido original).
export const CAMINHOS_AVANTEONE = Object.freeze({
  EMPRESA: "/api/rh/integrations/v1/company/",
  COLABORADORES: "/api/rh/integrations/v1/employees/",
  MARCACOES: "/api/rh/integrations/v1/time-records/",
  ESCALAS: "/api/rh/integrations/v1/schedules/",
  // Relatório "espelho do mês" do fornecedor (homologado em 08/12/2026: GET com employee_id, month e year; 400 sem eles; sem paginação).
  APURACAO_MENSAL: "/api/rh/reports/month-register/",
});
/** Tamanho de página documentado (só no endpoint de funcionários). */
export const PAGINA_DE_COLABORADORES = 50;
const AMBIENTE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

/** Fonte gravada nos identificadores, marcações e escalas: o ambiente faz parte da identidade. */
// Em MAIÚSCULAS: é o mesmo texto gravado nos identificadores (vincularIdentificador normaliza a fonte para maiúsculas).
export const fonteDoAmbiente = (ambiente) => `${FORNECEDOR_AVANTEONE}:${String(ambiente).toUpperCase()}`;

/** Endereço do ambiente: HTTPS, subdomínio de avanteone.com, sem caminho, consulta, porta ou credencial embutida. */
export function validarBaseUrlAvanteOne(baseUrl) {
  let u;
  try { u = new URL(String(baseUrl)); } catch { throw new ErroDoConector(MOTIVO_CONECTOR.DOMINIO, "Endereço do AvanteOne inválido."); }
  const ok = u.protocol === "https:" && /^[a-z0-9-]+\.avanteone\.com$/.test(u.hostname) && !u.port && !u.username && !u.password
    && (u.pathname === "/" || u.pathname === "") && !u.search && !u.hash;
  if (!ok) throw new ErroDoConector(MOTIVO_CONECTOR.DOMINIO, "O endereço do AvanteOne deve ser https://<ambiente>.avanteone.com/ (sem caminho nem consulta).");
  return u.origin;
}
export function validarAmbiente(ambiente) {
  if (!AMBIENTE.test(String(ambiente ?? ""))) throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, "Ambiente do AvanteOne inválido (letras minúsculas, números e hífen).");
  return ambiente;
}

/** JSON canônico (chaves em ordem) — base da impressão de conteúdo. */
export function canonico(v) {
  if (Array.isArray(v)) return `[${v.map(canonico).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonico(v[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}
export const impressaoDeConteudo = (v) => `conteudo:${createHash("sha256").update(canonico(v)).digest("hex").slice(0, 32)}`;
const txt = (v) => (v == null ? null : String(v));

// ── Tradução de cada registro (campos do fornecedor preservados) ───────────────────────────────────────────────────────────

export function traduzirEmpresa(c) {
  if (!c || typeof c !== "object" || c.id == null) throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, "Resposta de company sem empresa.");
  return {
    idExterno: txt(c.id), nome: txt(c.name), cnpj: txt(c.cnpj), fuso: txt(c.timezone),
    unidades: (Array.isArray(c.units) ? c.units : []).map((u) => ({ idExterno: txt(u?.id), nome: txt(u?.name), cnpj: txt(u?.cnpj), desabilitada: u?.disabled === true })),
  };
}

export function traduzirColaborador(e) {
  const origem = {
    id: e?.id ?? null, name: e?.name ?? null, registration_number: e?.registration_number ?? null, is_active: e?.is_active ?? null,
    sector: e?.sector ?? null, unit: e?.unit ?? null, contracts: Array.isArray(e?.contracts) ? e.contracts : e?.contracts ?? null,
  };
  return {
    idExterno: txt(e?.id), nome: e?.name, matricula: txt(e?.registration_number), ativo: e?.is_active !== false,
    unidadeExterna: txt(e?.unit?.id), unidadeNome: txt(e?.unit?.name), unidadeCnpj: txt(e?.unit?.cnpj),
    setor: txt(e?.sector?.name), setorId: txt(e?.sector?.id), contratos: origem.contracts,
    revisao: impressaoDeConteudo(origem),
  };
}

export function traduzirMarcacao(r) {
  const origem = {
    id: r?.id ?? null, employee_id: r?.employee_id ?? null, unit_id: r?.unit_id ?? null, original_at: r?.original_at ?? null,
    effective_at: r?.effective_at ?? null, is_adjusted: r?.is_adjusted ?? null, timezone: r?.timezone ?? null, source: r?.source ?? null,
    status: r?.status ?? null, is_valid: r?.is_valid ?? null, is_disabled: r?.is_disabled ?? null,
  };
  return {
    idExterno: txt(r?.id), colaboradorExterno: txt(r?.employee_id), unidadeExterna: txt(r?.unit_id),
    // O cálculo usa o horário EFETIVO; o ORIGINAL fica guardado (marcação ajustada no AvanteOne).
    momento: r?.effective_at, momentoOriginal: r?.original_at ?? null, ajustadaNaOrigem: r?.is_adjusted === true,
    fuso: txt(r?.timezone), origemMarcacao: txt(r?.source), situacaoNaOrigem: txt(r?.status),
    validaNaOrigem: r?.is_valid !== false, desabilitadaNaOrigem: r?.is_disabled === true,
    tipo: "INDEFINIDA", // a API não informa entrada/saída: o pareamento é inferido e sinalizado
    revisao: impressaoDeConteudo(origem),
  };
}

export function traduzirEscala(s) {
  const origem = {
    employee_id: s?.employee_id ?? null, date: s?.date ?? null, timezone: s?.timezone ?? null, type: s?.type ?? null, scale_id: s?.scale_id ?? null,
    scale_source: s?.scale_source ?? null, intervals: s?.intervals ?? null, breaks: s?.breaks ?? null, work_interval_seconds: s?.work_interval_seconds ?? null,
    counts_breaks: s?.counts_breaks ?? null, planned_seconds: s?.planned_seconds ?? null,
  };
  return {
    colaboradorExterno: txt(s?.employee_id), data: s?.date, fuso: txt(s?.timezone), tipo: txt(s?.type), escalaId: txt(s?.scale_id),
    origemEscala: txt(s?.scale_source), intervalos: origem.intervals, pausas: origem.breaks, intervaloTrabalhoSeg: s?.work_interval_seconds,
    contaPausas: s?.counts_breaks === true, previstoSeg: s?.planned_seconds, revisao: impressaoDeConteudo(origem),
  };
}

/**
 * Apuração mensal do FORNECEDOR (month-register), preservada como veio e marcada como REFERÊNCIA: não substitui o cálculo do
 * Financeiro nem os eventos da contabilidade. Achados da auditoria (nov/2026): total trabalhado inclui o intervalo, hora extra é
 * diária e sem tolerância, noturno só em hora de relógio, feriados dependem do cadastro do ambiente e dias anteriores ao uso do ponto
 * aparecem como falta. Por isso nada daqui é somado, descontado ou convertido em evento.
 */
export function traduzirApuracaoMensal(r, { ano, mes }) {
  if (!r || typeof r !== "object" || !Array.isArray(r.rows) || !r.period) throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, "Resposta do relatório mensal sem período ou linhas.");
  if (Number(r.period.year) !== ano || Number(r.period.month) !== mes) throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, "O relatório mensal devolveu outra competência.", { ano: r.period.year, mes: r.period.month });
  const legenda = (xs) => Object.fromEntries((Array.isArray(xs) ? xs : []).map((x) => [txt(x?.code), txt(x?.label)]));
  const escalas = legenda(r.schedule_items); const motivos = legenda(r.reason_items);
  return {
    natureza: "APURACAO_DO_FORNECEDOR", referencia: true,
    colaboradorExterno: txt(r.employee?.id), nomeNaOrigem: txt(r.employee?.name),
    periodo: { inicio: txt(r.period.start), fim: txt(r.period.end) }, noturnoCalculado: r.report_calculate_night_hours === true,
    dias: r.rows.map((x) => ({
      data: txt(x?.date), escala: escalas[txt(x?.schedule_code)] ?? null, entrada: txt(x?.entry), intervalo: txt(x?.interval), saida: txt(x?.exit),
      atrasoFalta: txt(x?.delay_absence), extra: txt(x?.extra), extraFeriado: txt(x?.extra_holiday), detalheFeriado: txt(x?.extra_holiday_breakdown ?? null),
      motivo: motivos[txt(x?.reason_code)] ?? txt(x?.reason_code) ?? null, noturno: txt(x?.night_worked ?? null), conferir: x?.record_review ? txt(x.record_review) : null,
    })),
    totais: Object.fromEntries(Object.entries(r.totals ?? {}).map(([k, v]) => [k, v == null ? null : String(v)])),
    // 08/12 (fornecedor, confirmado): extra_50_total = extras em dias comuns (BRUTO); net_extra_50_total = extra_50 − atrasos;
    // balance_total = extras 50% + 100% − atrasos; worked_total = horas trabalhadas do mês. À contabilidade vão SEPARADOS os brutos
    // (50%, 100%/feriado) e os atrasos. Líquido e saldo são só INDICADORES: nunca base de pagamento (senão o atraso desconta duas vezes).
    eventosBrutos: Object.fromEntries(Object.entries({ trabalhadas: "worked_total", extras50: "extra_50_total", atrasos: "delays_total", faltas: "absences_total", noturnas: "night_worked_total" })
      .map(([nosso, deles]) => [nosso, r.totals?.[deles] == null ? null : String(r.totals[deles])])),
    indicadoresAuxiliares: Object.fromEntries(Object.entries({ extras50Liquido: "net_extra_50_total", saldo: "balance_total" })
      .map(([nosso, deles]) => [nosso, r.totals?.[deles] == null ? null : String(r.totals[deles])])),
    pendenciasDoFornecedor: ["Significado e abrangência de extra_holiday em confirmação com o fornecedor.", "Intervalo aparentemente somado às horas trabalhadas (em análise pelo fornecedor).", "Feriados não cadastrados em alguns ambientes; plantões que atravessam feriados em análise."],
    revisao: impressaoDeConteudo(r),
  };
}

// ── Adaptador ────────────────────────────────────────────────────────────────────────────────────────────────────────────

function pagina(resposta, caminho) {
  if (!resposta || typeof resposta !== "object" || !Array.isArray(resposta.results)) throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, `Resposta de ${caminho} sem a lista results.`);
  if (resposta.count != null && !(Number.isInteger(resposta.count) && resposta.count >= 0)) throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, `count inválido em ${caminho}.`);
  if (resposta.next != null && typeof resposta.next !== "string") throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, `next inválido em ${caminho}.`);
  return resposta;
}

/** O `next` só é aceito se apontar para o MESMO endpoint (o domínio é conferido de novo pelo transporte). */
function proximo(next, baseUrl, caminho) {
  if (next == null) return null;
  let u;
  try { u = new URL(next); } catch { throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, "next com URL inválida."); }
  const semBarra = (p) => p.replace(/\/+$/, "");
  // Achado de 08/12/2026: a API devolve o `next` com http:// (mesmo host, atrás do proxy). A credencial NUNCA vai por http: o
  // mesmo host e o mesmo caminho são lidos por HTTPS. Outro host, porta ou credencial embutida continua recusado.
  if (u.protocol === "http:" && u.hostname === new URL(baseUrl).hostname && !u.port && !u.username && !u.password) u.protocol = "https:";
  if (u.origin !== new URL(baseUrl).origin) throw new ErroDoConector(MOTIVO_CONECTOR.DOMINIO, "A paginação apontou para outro domínio — interrompida (credencial não enviada).", { destino: u.hostname });
  if (semBarra(u.pathname) !== semBarra(caminho)) throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, "A paginação apontou para outro endpoint — interrompida.", { caminho: u.pathname });
  return u.href;
}

/**
 * Adaptador de UM ambiente AvanteOne. `listar` segue o contrato do conector: { itens, proximoCursor, total }.
 * Filtros aceitos (todos documentados): COLABORADORES { unidadeExterna } · MARCACOES { inicio, fim, colaboradorExterno } · ESCALAS {}.
 */
export function criarAdaptadorAvanteOne({ ambiente, baseUrl }) {
  validarAmbiente(ambiente);
  const origem = validarBaseUrlAvanteOne(baseUrl);
  const fonte = fonteDoAmbiente(ambiente);
  return Object.freeze({
    nome: fonte,
    fornecedor: FORNECEDOR_AVANTEONE,
    ambiente,
    baseUrl: origem,
    versaoApi: "rh/integrations/v1",
    async empresa(transporte) {
      return traduzirEmpresa(await transporte.requisitar(CAMINHOS_AVANTEONE.EMPRESA));
    },
    /** Relatório mensal do fornecedor de UM funcionário (só leitura; parâmetros documentados: employee_id, month, year). */
    async apuracaoMensal(transporte, { colaboradorExterno, ano, mes }) {
      if (colaboradorExterno == null || !/^[0-9A-Za-z-]{1,40}$/.test(String(colaboradorExterno))) throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, "Informe o funcionário do AvanteOne (employee_id).");
      if (!Number.isInteger(ano) || ano < 2020 || ano > 2100 || !Number.isInteger(mes) || mes < 1 || mes > 12) throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, "Competência inválida.");
      const r = await transporte.requisitar(CAMINHOS_AVANTEONE.APURACAO_MENSAL, { consulta: { employee_id: String(colaboradorExterno), month: mes, year: ano } });
      return traduzirApuracaoMensal(r, { ano, mes });
    },
    async listar(recurso, filtro = {}, transporte) {
      const { cursor = null } = filtro;
      let caminho; let consulta = {}; let traduzir;
      if (recurso === RECURSO.COLABORADORES) {
        caminho = CAMINHOS_AVANTEONE.COLABORADORES; traduzir = traduzirColaborador;
        if (filtro.unidadeExterna == null) throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, "Informe a unidade do AvanteOne (unit_id).");
        // Cobertura histórica (auditoria de novembro/2026): ativos E inativos. A elegibilidade na competência é decidida pela vigência
        // contratual (contratos), nunca pelo status de hoje — desligados no mês continuam com marcações e folha a conferir.
        consulta = { status: "all", unit_id: filtro.unidadeExterna, page_size: PAGINA_DE_COLABORADORES };
      } else if (recurso === RECURSO.MARCACOES) {
        caminho = CAMINHOS_AVANTEONE.MARCACOES; traduzir = traduzirMarcacao;
        if (!DATA.test(String(filtro.inicio)) || !DATA.test(String(filtro.fim))) throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, "Período das marcações inválido.");
        if (filtro.colaboradorExterno == null) throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, "Informe o funcionário do AvanteOne (employee_id).");
        consulta = { start_date: filtro.inicio, end_date: filtro.fim, employee_id: filtro.colaboradorExterno };
      } else if (recurso === RECURSO.ESCALAS) {
        // O resumo do fornecedor mostra o pedido sem parâmetros, mas a API responde 400 exigindo start_date, end_date e employee_id
        // ("Este campo é obrigatório") — os mesmos parâmetros documentados para as marcações. Nada além deles é enviado.
        caminho = CAMINHOS_AVANTEONE.ESCALAS; traduzir = traduzirEscala;
        if (!DATA.test(String(filtro.inicio)) || !DATA.test(String(filtro.fim))) throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, "Período das escalas inválido.");
        if (filtro.colaboradorExterno == null) throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, "Informe o funcionário do AvanteOne (employee_id).");
        consulta = { start_date: filtro.inicio, end_date: filtro.fim, employee_id: filtro.colaboradorExterno };
      } else {
        throw new ErroDoConector(MOTIVO_CONECTOR.RESPOSTA, `O AvanteOne não documenta o recurso ${recurso}.`);
      }
      const r = pagina(cursor ? await transporte.requisitar(cursor) : await transporte.requisitar(caminho, { consulta }), caminho);
      return { itens: r.results.map(traduzir), proximoCursor: proximo(r.next, origem, caminho), total: r.count ?? null };
    },
  });
}
