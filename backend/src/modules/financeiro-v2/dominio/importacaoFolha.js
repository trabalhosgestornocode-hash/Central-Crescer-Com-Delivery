// COLABORADORES — FASE 2: leitura de documentos de folha (regras PURAS, sem banco e sem rede).
//
//   * lerFolhaFortes: folha analítica do Fortes Pessoal (PDF já convertido em itens de texto com posição x/y por página).
//   * lerEventosDp: relatório de EVENTOS enviado ao DP (planilha/CSV/tabela colada) — NÃO é folha contábil: horas e ocorrências.
//   * auditarReferencias: confronta referência em horas × valor lançado (salário contratual ÷ carga mensal × fator da regra).
//   * distribuirPorLotacao: distribui o consolidado da empregadora pelas unidades de lotação CONFIRMADAS, sem perder centavo.
//
// Princípios: dinheiro só em centavos inteiros (BigInt nas multiplicações); horas em SEGUNDOS inteiros; nenhum código de rubrica é
// universal (mapa por fornecedor, sugerido e confirmável); totalizadores validam a EXTRAÇÃO, não a correção trabalhista;
// campo vazio ≠ zero; nada é corrigido automaticamente — divergência vira alerta.
import { CODIGO, falhar } from "./erros.js";

const CEM = 10n ** 2n;
const CENTAVOS_POR_REAL = 10 ** 2;
export const FORNECEDOR_FORTES = "FORTES_PESSOAL";
export const FONTE_EVENTOS_DP = "EVENTOS_DP";

// ── Conversões ───────────────────────────────────────────────────────────────────────────────────────────────────────────
/** "1.675,00" → 167500. Exige exatamente duas casas (formato do relatório); outra coisa → null. */
export function centavosDoTexto(t) {
  const m = /^(-?)(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})$/.exec(String(t ?? "").trim());
  if (!m) return null;
  const v = Number(m[2].replaceAll(".", "")) * CENTAVOS_POR_REAL + Number(m[3]);
  return m[1] ? -v : v;
}
/** "142h41min" | "4h" | "52min" | "210:00" → segundos inteiros. */
export function segundosDoTexto(t) {
  const s = String(t ?? "").trim();
  let m = /^(\d+)h(?:(\d{1,2})min)?$/.exec(s);
  if (m) return (Number(m[1]) * 60 + Number(m[2] ?? 0)) * 60;
  m = /^(\d+)min$/.exec(s);
  if (m) return Number(m[1]) * 60;
  m = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (m) return (Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3] ?? 0);
  return null;
}
export const reais = (c) => { const n = Math.abs(c); return `${c < 0 ? "-" : ""}${Math.trunc(n / CENTAVOS_POR_REAL)},${String(n % CENTAVOS_POR_REAL).padStart(2, "0")}`; };
export const textoDeSegundos = (seg) => { const m = Math.round(seg / 60); return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}min`; };
/** Referência impressa → tipo + grandeza exata, sempre com o texto original. */
export function referenciaDoTexto(t) {
  const texto = String(t ?? "").trim();
  if (!texto) return null;
  let m = /^(\d+) dia\(s\)$/.exec(texto);
  if (m) return { texto, tipo: "DIAS", dias: Number(m[1]) };
  m = /^(\d+)(?:,(\d{1,2}))?%$/.exec(texto);
  if (m) return { texto, tipo: "PERCENTUAL", pontosBase: Number(m[1]) * CENTAVOS_POR_REAL + Number((m[2] ?? "0").padEnd(2, "0")) };
  const seg = segundosDoTexto(texto);
  if (seg != null) return { texto, tipo: "HORAS", segundos: seg };
  m = /^(\d+)\/(\d+)$/.exec(texto);
  if (m) return { texto, tipo: "PARCELA", parcela: Number(m[1]), de: Number(m[2]) };
  return { texto, tipo: "TEXTO" };
}
const dataIso = (t) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(t ?? "").trim()); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
const digitos = (t) => String(t ?? "").replace(/\D/g, "");
export const nomeNormalizado = (n) => String(n ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z ]/g, " ").replace(/\s+/g, " ").trim();

// ── Mapa de rubricas (POR FORNECEDOR; sugestão a confirmar por empresa) ─────────────────────────────────────────────────
/** Mapa SUGERIDO do Fortes Pessoal (códigos vistos na folha 11/2026 da AF). Código desconhecido vira FORTES_<código> + alerta. */
export const MAPA_RUBRICAS_FORTES = Object.freeze({
  "011": "SALARIO_BASE", "036": "CONTRIBUICAO_NEGOCIAL", "049": "DSR", "050": "ADICIONAL_NOTURNO", "060": "HORA_EXTRA_50",
  "061": "HORA_EXTRA_100", "068": "CONSIGNADO", "073": "ABONO_INDENIZADO", "076": "CONSIGNADO", "077": "CONSIGNADO", "078": "CONSIGNADO",
  "127": "CONSIGNADO", "310": "INSS", "311": "IRRF", "320": "VALE_TRANSPORTE",
});

// ── Fortes Pessoal ───────────────────────────────────────────────────────────────────────────────────────────────────────
// Colunas do relatório (pontos PDF): evento ≈228, referência 425–485, provento < 530 ≤ desconto. Rodapé do empregado:
// Admissão ≈36, Dep. ≈96, Filhos ≈132, Hr/mês ≈156, Sal. Cont. ≈206, BC-INSS ≈262–269, BC-FGTS ≈316–325.
const X_EVENTO = [215, 300];
const X_REFERENCIA = [420, 486];
const X_DESCONTO = 530;
const entre = (x, [a, z]) => x >= a && x < z;

function linhasDaPagina(itens) {
  const por = new Map();
  for (const it of itens) {
    const t = String(it.t ?? "").trim();
    if (!t) continue;
    const y = Math.round(it.y);
    (por.get(y) ?? por.set(y, []).get(y)).push({ x: Math.round(it.x), t });
  }
  return [...por.entries()].sort((a, b) => b[0] - a[0]).map(([y, l]) => ({ y, itens: l.sort((a, b) => a.x - b.x) }));
}

/**
 * Lê a folha analítica do Fortes. `paginas`: [[{x, y, t}]] (y cresce para cima, como no PDF). Devolve o documento estruturado
 * e os ALERTAS de leitura; não valida regra trabalhista.
 */
export function lerFolhaFortes(paginas, { mapaRubricas = MAPA_RUBRICAS_FORTES } = {}) {
  if (!Array.isArray(paginas) || !paginas.length) falhar(CODIGO.ENTRADA_INVALIDA, "Documento vazio.", { campo: "arquivo" });
  const doc = { fornecedor: FORNECEDOR_FORTES, versaoSistema: null, empresa: { nome: null, cnpj: null }, competencia: null, emissao: null, colaboradores: [], totalGeral: null, alertas: [] };
  const alertas = doc.alertas;
  let atual = null; let total = null; let esperandoRodape = false; let rodapeLido = false; let ocorrenciasPendentes = [];
  const novoBloco = (codigo, nome) => ({ codigo, nome, cargo: null, admissao: null, dependentes: null, filhos: null, cargaMensalSegundos: null, salarioContratualCentavos: null, baseInssCentavos: null, baseFgtsCentavos: null, fgtsCentavos: null, totalProventosCentavos: null, totalDescontosCentavos: null, liquidoCentavos: null, eventos: [], ocorrencias: [] });
  const fechar = () => { if (atual) doc.colaboradores.push(atual); atual = null; };

  paginas.forEach((pagina, np) => {
    for (const { itens } of linhasDaPagina(pagina)) {
      const primeiro = itens[0];
      const texto = itens.map((i) => i.t).join(" ");
      if (/^Pag\.:/.test(texto) || /^Folha de Pagamento/.test(texto) || /^C[óo]digo Empregado/.test(texto) || /^Continua/.test(texto) || texto === "Fim" || /^Data:/.test(texto) || /^\/( \/)?$/.test(texto)) {
        const v = /Fortes Pessoal ([\d.]+)/.exec(texto); if (v) doc.versaoSistema = v[1];
        continue;
      }
      let m = /^Empresa:\s*(.+?)\s*-\s*CNPJ:\s*([\d./-]+)/.exec(texto);
      if (m) {
        const cnpj = digitos(m[2]);
        if (doc.empresa.cnpj && doc.empresa.cnpj !== cnpj) alertas.push({ tipo: "EMPRESA_DIFERENTE_NA_PAGINA", pagina: np + 1, cnpj });
        doc.empresa = { nome: m[1].trim(), cnpj };
        const v = /Fortes Pessoal ([\d.]+)/.exec(texto); if (v) doc.versaoSistema = v[1];
        continue;
      }
      if ((m = /^M[êe]s\/Ano:\s*(\d{2})\/(\d{4})/.exec(texto))) { const c = `${m[2]}-${m[1]}`; if (doc.competencia && doc.competencia !== c) alertas.push({ tipo: "COMPETENCIA_DIFERENTE_NA_PAGINA", pagina: np + 1 }); doc.competencia = c; continue; }
      if ((m = /^Emiss[ãa]o:\s*(\d{2}\/\d{2}\/\d{4})/.exec(texto))) { doc.emissao = dataIso(m[1]); continue; }
      if ((m = /^Total Geral \((\d+) empregados\)/.exec(texto))) {
        fechar();
        if (!total) total = { empregadosDeclarados: Number(m[1]), eventos: [], totalProventosCentavos: null, totalDescontosCentavos: null, liquidoCentavos: null, fgtsCentavos: null, baseInssCentavos: null, baseFgtsCentavos: null };
        continue;
      }
      if (primeiro.x < 60 && /^\d{6}$/.test(primeiro.t) && itens[1]) { fechar(); esperandoRodape = false; rodapeLido = false; atual = novoBloco(primeiro.t, itens.slice(1).map((i) => i.t).join(" ")); atual.ocorrencias.push(...ocorrenciasPendentes); ocorrenciasPendentes = []; continue; }
      const alvo = total ?? atual;
      if (!alvo) { alertas.push({ tipo: "LINHA_FORA_DE_BLOCO", pagina: np + 1, texto: texto.slice(0, 120) }); continue; }
      if ((m = /^Cargo:\s*(.+)$/.exec(texto)) && atual && !total) { atual.cargo = m[1].trim(); continue; }
      if (/^Admiss[ãa]o/.test(texto)) { esperandoRodape = true; continue; }
      if (esperandoRodape && atual && !total) {
        esperandoRodape = false; rodapeLido = true;
        for (const it of itens) {
          if (it.x < 70) atual.admissao = dataIso(it.t);
          else if (it.x < 110) atual.dependentes = Number(it.t);
          else if (it.x < 145) atual.filhos = Number(it.t);
          else if (it.x < 190) atual.cargaMensalSegundos = segundosDoTexto(it.t);
          else if (it.x < 245) atual.salarioContratualCentavos = centavosDoTexto(it.t);
          else if (it.x < 300) atual.baseInssCentavos = centavosDoTexto(it.t);
          else atual.baseFgtsCentavos = centavosDoTexto(it.t);
        }
        continue;
      }
      if ((m = /^BC-INSS:\s*([\d.,]+)\s+BC-FGTS:\s*([\d.,]+)/.exec(texto)) && total) { total.baseInssCentavos = centavosDoTexto(m[1]); total.baseFgtsCentavos = centavosDoTexto(m[2]); continue; }
      if ((m = /^FGTS:\s*([\d.,]+)\s+L[íi]quido a receber:\s*([\d.,-]+)/.exec(texto))) { alvo.fgtsCentavos = centavosDoTexto(m[1]); alvo.liquidoCentavos = centavosDoTexto(m[2]); continue; }
      const ev = itens.find((i) => entre(i.x, X_EVENTO) && /^\d{3} \S/.test(i.t));
      if (ev) {
        const codigo = ev.t.slice(0, 3); const descricao = ev.t.slice(4).trim();
        const ref = itens.find((i) => entre(i.x, X_REFERENCIA) && i !== ev);
        const valores = itens.filter((i) => i.x > X_REFERENCIA[1] - 10 && i !== ref && centavosDoTexto(i.t) != null);
        const provento = valores.find((i) => i.x < X_DESCONTO); const desconto = valores.find((i) => i.x >= X_DESCONTO);
        const rubrica = mapaRubricas[codigo] ?? `${FORNECEDOR_FORTES}_${codigo}`;
        if (!mapaRubricas[codigo]) alertas.push({ tipo: "RUBRICA_SEM_MAPEAMENTO", codigo, descricao });
        alvo.eventos.push({ codigo, descricao, rubrica, referencia: ref ? referenciaDoTexto(ref.t) : null, proventoCentavos: provento ? centavosDoTexto(provento.t) : null, descontoCentavos: desconto ? centavosDoTexto(desconto.t) : null });
        continue;
      }
      // Linha só de valores, depois dos eventos: totais de proventos/descontos.
      if (itens.every((i) => centavosDoTexto(i.t) != null) && alvo.eventos.length) {
        for (const i of itens) { if (i.x < X_DESCONTO) alvo.totalProventosCentavos = centavosDoTexto(i.t); else alvo.totalDescontosCentavos = centavosDoTexto(i.t); }
        continue;
      }
      // Ocorrência (férias, afastamento): o Fortes a imprime ACIMA do cabeçalho do empregado a que pertence (depois do rodapé do
      // anterior). Conferido na folha 11/2026: "Férias 03/11–02/12" entre o rodapé de quem foi admitido em 24/11 e o próximo bloco,
      // que tem só 2 dias de salário. Antes do rodapé ela pertence ao bloco aberto.
      if (!total && primeiro.x < 60 && (m = /^([A-Za-zÀ-ú][^(]*?)\s*\((\d{2}\/\d{2}\/\d{4}) a (\d{2}\/\d{2}\/\d{4})\)/.exec(texto))) {
        const oc = { descricao: m[1].trim(), inicio: dataIso(m[2]), fim: dataIso(m[3]) };
        if (atual && !rodapeLido) atual.ocorrencias.push(oc); else ocorrenciasPendentes.push(oc);
        continue;
      }
      alertas.push({ tipo: "LINHA_NAO_RECONHECIDA", pagina: np + 1, texto: texto.slice(0, 120) });
    }
  });
  fechar();
  if (ocorrenciasPendentes.length) alertas.push({ tipo: "OCORRENCIA_SEM_EMPREGADO", ocorrencias: ocorrenciasPendentes });
  doc.totalGeral = total;
  if (!doc.competencia) alertas.push({ tipo: "COMPETENCIA_AUSENTE" });
  if (!doc.empresa.cnpj) alertas.push({ tipo: "EMPRESA_AUSENTE" });
  return doc;
}

const somar = (l, k) => l.reduce((s, e) => s + (e[k] ?? 0), 0);

/**
 * Recalcula do PRÓPRIO documento: (1) por colaborador, soma dos eventos × totais impressos e líquido; (2) Total Geral por rubrica
 * (valor e referência) × soma dos colaboradores; (3) contagem de empregados; (4) totais esperados informados pelo usuário (opcional).
 */
export function conferirTotalizadoresFortes(doc, esperados = null) {
  const checagens = [];
  const ok = (nome, obtido, esperado, extra = {}) => checagens.push({ nome, obtido, esperado, confere: obtido === esperado, ...extra });
  for (const c of doc.colaboradores) {
    const p = somar(c.eventos, "proventoCentavos"); const d = somar(c.eventos, "descontoCentavos");
    ok(`${c.codigo} proventos`, p, c.totalProventosCentavos, { codigo: c.codigo });
    ok(`${c.codigo} descontos`, d, c.totalDescontosCentavos ?? 0, { codigo: c.codigo });
    ok(`${c.codigo} líquido`, p - d, c.liquidoCentavos, { codigo: c.codigo });
  }
  const t = doc.totalGeral;
  const porCodigo = new Map();
  for (const c of doc.colaboradores) for (const e of c.eventos) {
    const a = porCodigo.get(e.codigo) ?? { codigo: e.codigo, descricao: e.descricao, rubrica: e.rubrica, provento: 0, desconto: 0, segundos: 0, dias: 0, linhasComHoras: 0, comHoras: false, comDias: false };
    a.provento += e.proventoCentavos ?? 0; a.desconto += e.descontoCentavos ?? 0;
    if (e.referencia?.tipo === "HORAS") { a.segundos += e.referencia.segundos; a.linhasComHoras += 1; a.comHoras = true; }
    if (e.referencia?.tipo === "DIAS") { a.dias += e.referencia.dias; a.comDias = true; }
    porCodigo.set(e.codigo, a);
  }
  const somaDoc = { proventos: somar(doc.colaboradores, "totalProventosCentavos"), descontos: somar(doc.colaboradores, "totalDescontosCentavos"), liquido: somar(doc.colaboradores, "liquidoCentavos"), fgts: somar(doc.colaboradores, "fgtsCentavos") };
  if (t) {
    ok("empregados", doc.colaboradores.length, t.empregadosDeclarados);
    for (const e of t.eventos) {
      const a = porCodigo.get(e.codigo);
      ok(`Total Geral ${e.codigo} valor`, a ? a.provento + a.desconto : 0, (e.proventoCentavos ?? 0) + (e.descontoCentavos ?? 0), { codigo: e.codigo });
      if (e.referencia?.tipo === "HORAS") {
        // Cada linha impressa é arredondada ao minuto; o Total Geral vem dos valores exatos do sistema. Diferença de até 30 s por
        // linha somada é ARREDONDAMENTO DE IMPRESSÃO (confere, com nota); acima disso não confere.
        const obtido = a?.segundos ?? 0; const linhas = a?.linhasComHoras ?? 0; const dif = Math.abs(obtido - e.referencia.segundos);
        if (dif && dif <= 30 * linhas) checagens.push({ nome: `Total Geral ${e.codigo} horas`, obtido, esperado: e.referencia.segundos, confere: true, nota: "ARREDONDAMENTO_DE_IMPRESSAO", diferencaSegundos: obtido - e.referencia.segundos, codigo: e.codigo });
        else ok(`Total Geral ${e.codigo} horas`, obtido, e.referencia.segundos, { codigo: e.codigo });
      }
      if (e.referencia?.tipo === "DIAS") ok(`Total Geral ${e.codigo} dias`, a?.dias ?? 0, e.referencia.dias, { codigo: e.codigo });
    }
    for (const codigo of porCodigo.keys()) if (!t.eventos.some((e) => e.codigo === codigo)) ok(`Total Geral ${codigo} presente`, true, false, { codigo });
    ok("Total Geral proventos", somaDoc.proventos, t.totalProventosCentavos);
    ok("Total Geral descontos", somaDoc.descontos, t.totalDescontosCentavos);
    ok("Total Geral líquido", somaDoc.liquido, t.liquidoCentavos);
    ok("Total Geral FGTS", somaDoc.fgts, t.fgtsCentavos);
  } else checagens.push({ nome: "Total Geral presente", obtido: false, esperado: true, confere: false });
  if (esperados) for (const [nome, v] of Object.entries(esperados)) {
    const obtido = nome === "empregados" ? doc.colaboradores.length
      : nome === "proventos" ? somaDoc.proventos : nome === "descontos" ? somaDoc.descontos : nome === "liquido" ? somaDoc.liquido : nome === "fgts" ? somaDoc.fgts
        : /^horas:(\w+)$/.test(nome) ? (t?.eventos ?? []).filter((e) => e.rubrica === nome.slice(6) && e.referencia?.tipo === "HORAS").reduce((s, e) => s + e.referencia.segundos, 0)
          : [...porCodigo.values()].filter((a) => a.rubrica === nome).reduce((s, a) => s + a.provento + a.desconto, 0);
    ok(`esperado ${nome}`, obtido, v);
  }
  return { confere: checagens.every((c) => c.confere), checagens, porRubrica: [...porCodigo.values()], somaDoc };
}

/** Itens da folha (contrato de importarFolha) a partir do documento lido, já com o colaborador interno resolvido. */
export function itensDaFolhaFortes(doc, colaboradorPorCodigo) {
  const itens = [];
  for (const c of doc.colaboradores) {
    const colaboradorId = colaboradorPorCodigo.get(c.codigo);
    if (!colaboradorId) continue;
    for (const e of c.eventos) {
      const ref = e.referencia ? { referencia: { ...e.referencia, codigoFornecedor: e.codigo, descricaoFornecedor: e.descricao } } : { referencia: { codigoFornecedor: e.codigo, descricaoFornecedor: e.descricao } };
      if (e.proventoCentavos != null) itens.push({ colaboradorId, rubrica: e.rubrica, natureza: "PROVENTO", valorCentavos: e.proventoCentavos, ...ref });
      if (e.descontoCentavos != null) itens.push({ colaboradorId, rubrica: e.rubrica, natureza: "DESCONTO", valorCentavos: e.descontoCentavos, ...ref });
    }
    if (c.fgtsCentavos != null) itens.push({ colaboradorId, rubrica: "FGTS", natureza: "ENCARGO_PATRONAL", valorCentavos: c.fgtsCentavos, referencia: { tipo: "TEXTO", texto: "FGTS do rodapé", baseCentavos: c.baseFgtsCentavos } });
  }
  return itens;
}

// ── Auditoria de referência × valor ──────────────────────────────────────────────────────────────────────────────────────
/**
 * Fatores das regras (PARAMETRIZADOS — vêm de regra trabalhista com fonte e vigência; nenhum percentual de CCT presumido aqui).
 * Ex.: { HORA_EXTRA_50: { numerador: 3, denominador: 2, fonte: "..." } }.
 */
const arred = (num, den) => { const q = num / den; return (num % den) * 2n >= den ? q + 1n : q; };
/** Valor esperado = salário × segundos × num ÷ (carga × den), arredondado ao centavo só no fim. */
export function valorPorReferencia({ salarioCentavos, cargaSegundos, segundos, numerador, denominador }) {
  return Number(arred(BigInt(salarioCentavos) * BigInt(segundos) * BigInt(numerador), BigInt(cargaSegundos) * BigInt(denominador)));
}
/** Hipóteses de erro de transmissão/conversão que reproduzem o valor lançado (nenhuma é aplicada; só explicam o número). */
export function hipotesesDeConversao({ salarioCentavos, cargaSegundos, segundos, numerador, denominador, lancadoCentavos }) {
  const S = BigInt(salarioCentavos); const C = BigInt(cargaSegundos); const N = BigInt(numerador); const D = BigInt(denominador);
  const horas = BigInt(segundos) / 3600n; const minutosResto = (BigInt(segundos) % 3600n) / 60n;
  // valor-hora truncado no centavo (alguns sistemas truncam o valor-hora antes de multiplicar)
  const horaTruncada = (S * 3600n) / C;
  const candidatas = [
    { codigo: "REFERENCIA_EM_MINUTOS", descricao: `referência lida como ${horas * 60n + minutosResto} minutos em vez de horas`, seg: (horas * 60n + minutosResto) },
    { codigo: "REFERENCIA_CENTESIMAL", descricao: `referência lida como ${horas} centésimos de hora (vírgula deslocada)`, seg: (horas * 3600n) / CEM, centesimal: true },
  ];
  const saida = [];
  for (const c of candidatas) {
    const exato = c.centesimal ? arred(S * horas * 3600n * N, C * D * CEM) : arred(S * c.seg * N, C * D);
    const comHoraTruncada = c.centesimal ? arred(horaTruncada * N * horas, D * CEM) : arred(horaTruncada * N * c.seg, D * 3600n);
    for (const [variante, v] of [["valor-hora exato", exato], ["valor-hora truncado no centavo", comHoraTruncada]]) {
      if (Number(v) === lancadoCentavos) saida.push({ codigo: c.codigo, descricao: `${c.descricao}, ${variante}`, reproduzCentavos: Number(v) });
    }
  }
  return saida;
}
/** Rubricas dependentes de uma verba horária: o que muda se ela for corrigida (lista para revisão, sem calcular regra de CCT). */
export const REFLEXOS = Object.freeze({
  HORA_EXTRA_50: ["DSR", "INSS", "FGTS", "IRRF", "LIQUIDO"], HORA_EXTRA_100: ["DSR", "INSS", "FGTS", "IRRF", "LIQUIDO"], ADICIONAL_NOTURNO: ["DSR", "INSS", "FGTS", "IRRF", "LIQUIDO"],
});

/**
 * Para cada evento com referência em HORAS de rubrica com fator configurado: esperado × lançado. Diferença acima da tolerância vira
 * ALERTA (REFERENCIA_INCOMPATIVEL_COM_VALOR), com memória de cálculo, hipóteses e reflexos. Sem salário/carga → PENDENCIA.
 */
export function auditarReferencias(doc, fatores, { toleranciaCentavos = 2 } = {}) {
  const alertas = []; const pendencias = []; const conferidos = [];
  for (const c of doc.colaboradores) for (const e of c.eventos) {
    const f = fatores?.[e.rubrica];
    if (!f || e.referencia?.tipo !== "HORAS") continue;
    const lancado = e.proventoCentavos ?? e.descontoCentavos;
    if (!c.salarioContratualCentavos || !c.cargaMensalSegundos) { pendencias.push({ codigo: c.codigo, nome: c.nome, rubrica: e.rubrica, motivo: "SEM_SALARIO_OU_CARGA" }); continue; }
    const base = { salarioCentavos: c.salarioContratualCentavos, cargaSegundos: c.cargaMensalSegundos, segundos: e.referencia.segundos, numerador: f.numerador, denominador: f.denominador };
    const esperado = valorPorReferencia(base);
    const diferenca = esperado - lancado;
    const memoria = `${reais(c.salarioContratualCentavos)} ÷ ${textoDeSegundos(c.cargaMensalSegundos)} × ${f.numerador}/${f.denominador} × ${e.referencia.texto} = ${reais(esperado)} (regra: ${f.fonte ?? "sem fonte"})`;
    const linha = { codigo: c.codigo, nome: c.nome, rubrica: e.rubrica, codigoFornecedor: e.codigo, referenciaOriginal: e.referencia.texto, valorOriginalCentavos: lancado, valorRecalculadoCentavos: esperado, diferencaCentavos: diferenca, memoria };
    if (Math.abs(diferenca) <= toleranciaCentavos) { conferidos.push(linha); continue; }
    alertas.push({ tipo: "REFERENCIA_INCOMPATIVEL_COM_VALOR", ...linha, hipoteses: hipotesesDeConversao({ ...base, lancadoCentavos: lancado }), reflexosARevisar: REFLEXOS[e.rubrica] ?? [], correcaoAutomatica: false });
  }
  return { alertas, pendencias, conferidos };
}

// ── Relatório de eventos do DP (Excel/CSV/colado) ────────────────────────────────────────────────────────────────────────
const MESES = { JANEIRO: "01", FEVEREIRO: "02", MARCO: "03", ABRIL: "04", MAIO: "05", JUNHO: "06", JULHO: "07", AGOSTO: "08", SETEMBRO: "09", OUTUBRO: "10", NOVEMBRO: "11", DEZEMBRO: "12" };
const vazio = (v) => v === null || v === undefined || (typeof v === "string" && (!v.trim() || v.trim() === "-"));
/** Hora em célula: fração de dia (Excel), "hh:mm", "hh:mm:ss" ou "XhYmin" → segundos; vazio → null; ilegível → NaN. */
export function segundosDaCelula(v) {
  if (vazio(v)) return null;
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? Math.round(v * 86400) : NaN;
  if (/^0+(?:[.,]0+)?$/.test(String(v).trim())) return 0; // zero EXPRESSO em texto
  const s = segundosDoTexto(v);
  return s ?? NaN; // outro número solto em texto é ambíguo (horas? fração?) → ilegível, com alerta
}
/** Dinheiro em célula: número (reais) ou texto "165,83" → centavos; vazio → null. Arredondado pelo texto de 2 casas, não por float. */
export function centavosDaCelula(v) {
  if (vazio(v)) return null;
  if (typeof v === "number") {
    // Pelo TEXTO decimal exato do número (String(165.83) === "165.83"), sem aritmética de ponto flutuante; mais de 2 casas → ilegível.
    const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(v));
    if (!m) return NaN;
    const c = Number(m[2]) * CENTAVOS_POR_REAL + Number((m[3] ?? "0").padEnd(2, "0"));
    return m[1] ? -c : c;
  }
  const c = centavosDoTexto(String(v).replace(/^R\$\s*/, "").trim());
  return c ?? NaN;
}
/** Tabela colada ou CSV (separador ; ou tabulação) → matriz. */
export function matrizDeTexto(texto) {
  const linhas = String(texto ?? "").split(/\r?\n/);
  const sep = linhas.some((l) => l.includes("\t")) ? "\t" : ";";
  return linhas.map((l) => l.split(sep).map((c) => { const t = c.trim().replace(/^"(.*)"$/, "$1"); return t === "" ? null : t; }));
}
const COLUNAS_EVENTOS = [
  { campo: "horasNormais", teste: (h) => /HORAS NORMAIS/.test(h), tipo: "HORAS" },
  { campo: "horasExtras50", teste: (h, n) => n === 5000 || /50 ?%/.test(h), tipo: "HORAS", percentualBp: 5000 },
  { campo: "horasExtras70", teste: (h, n) => n === 7000 || /70 ?%/.test(h), tipo: "HORAS", percentualBp: 7000 },
  { campo: "horasExtras100", teste: (h, n) => n === 10000 || h.includes("100%") || h.includes("100 %"), tipo: "HORAS", percentualBp: 10000 },
  { campo: "adicionalNoturno", teste: (h) => /A?D?ICIONAL NOTURNO|ADCIONAL NOTURNO/.test(h), tipo: "HORAS" },
  { campo: "gratificacaoFixa", teste: (h) => /GRATIFICA/.test(h), tipo: "DINHEIRO" },
  { campo: "quebraDeCaixa", teste: (h) => /QUEBRA DE CAIXA/.test(h), tipo: "DINHEIRO" },
  { campo: "horasFaltas", teste: (h) => /^HORAS DE FALTAS$/.test(h), tipo: "HORAS" },
  { campo: "diasAtestado", teste: (h) => /ATESTADO/.test(h), tipo: "DIAS" },
];
const datasDe = (t) => [...String(t).matchAll(/(\d{2})\/(\d{2})\/(\d{2,4})/g)].map((m) => `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[2]}-${m[1]}`);

/** Lê UMA aba/tabela de eventos. Devolve null se a aba não tem o cabeçalho do relatório (aba fora do formato). */
export function lerAbaDeEventos(nome, linhas) {
  const L = (linhas ?? []).map((l) => (Array.isArray(l) ? l : []));
  const iCab = L.findIndex((l) => l.some((c) => typeof c === "string" && /^NOMES?$/i.test(c.trim())));
  if (iCab < 0) return null;
  const aba = { aba: nome, empresa: null, cnpj: null, competenciaDetectada: null, colunas: {}, linhas: [], alertas: [] };
  for (const l of L.slice(0, iCab)) for (const c of l) {
    if (typeof c !== "string") continue;
    const s = c.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ");
    const m = /EVENTOS MES DE ([A-Z]+)\s*\/?\s*(\d{4})/.exec(s);
    if (m && MESES[m[1]]) aba.competenciaDetectada = `${m[2]}-${MESES[m[1]]}`;
    const cn = /CNPJ(?:\/CEI)?\s*:\s*([\d./-]+)/i.exec(c);
    if (cn) aba.cnpj = digitos(cn[1]);
    if (/LTDA|EIRELI|S\/A|\bME\b|\bMEI\b/i.test(c) && !/ENDERE/i.test(c) && !aba.empresa) aba.empresa = c.trim();
  }
  L[iCab].forEach((h, j) => {
    const n = typeof h === "number" ? Math.round(h * 10000) : null;
    const s = typeof h === "string" ? h.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim() : "";
    const col = COLUNAS_EVENTOS.find((k) => !(k.campo in aba.colunas) && k.teste(s, n));
    if (col) aba.colunas[col.campo] = j;
  });
  // Aba com "NOMES" mas sem as colunas de eventos (ex.: controle de folgas antigo) está fora do formato.
  if (!["horasExtras50", "horasExtras100", "adicionalNoturno"].some((k) => k in aba.colunas)) return null;
  const iNome = L[iCab].findIndex((c) => typeof c === "string" && /^NOMES?$/i.test(c.trim()));
  let i = iCab + 1;
  for (; i < L.length; i += 1) {
    const l = L[i];
    if (typeof l[iNome] === "string" && /^FUNCION[ÁA]RIO/i.test(l[iNome].trim())) break;
    const valores = {};
    let algum = false;
    for (const col of COLUNAS_EVENTOS) {
      const j = aba.colunas[col.campo];
      if (j === undefined) continue;
      const v = l[j];
      const lido = col.tipo === "HORAS" ? segundosDaCelula(v) : col.tipo === "DINHEIRO" ? centavosDaCelula(v) : vazio(v) ? null : Number(v);
      if (Number.isNaN(lido)) aba.alertas.push({ tipo: "CELULA_ILEGIVEL", linha: i + 1, campo: col.campo, valor: String(v).slice(0, 40) });
      valores[col.campo] = Number.isNaN(lido) ? null : lido; // null = VAZIO (não informado); 0 = zero EXPRESSO
      if (lido) algum = true;
    }
    const nome = typeof l[iNome] === "string" ? l[iNome].trim() : "";
    if (!nome) { if (algum) aba.alertas.push({ tipo: "LINHA_SEM_NOME_COM_VALORES", linha: i + 1 }); continue; }
    aba.linhas.push({ linha: i + 1, nome, nomeNormalizado: nomeNormalizado(nome), ...valores, observacao: null, ocorrencias: [] });
  }
  // Observações: bloco "FUNCIONÁRIO | OBSERVAÇÕES".
  for (i += 1; i < L.length; i += 1) {
    const l = L[i];
    const nome = typeof l[0] === "string" ? l[0].trim() : "";
    const obs = l.slice(1).find((c) => typeof c === "string" && c.trim());
    if (!nome || !obs) continue;
    const alvo = aba.linhas.find((x) => x.nomeNormalizado === nomeNormalizado(nome));
    if (!alvo) { aba.alertas.push({ tipo: "OBSERVACAO_SEM_COLABORADOR", linha: i + 1 }); continue; }
    alvo.observacao = obs.trim();
    const t = nomeNormalizado(obs);
    for (const parte of obs.split(/\be\s+(?=Atestado|Falta)/i)) {
      const p = nomeNormalizado(parte);
      if (/^FALTA/.test(p)) for (const d of datasDe(parte)) alvo.ocorrencias.push({ tipo: "FALTA", data: d });
      if (/ATESTADO/.test(p)) for (const d of datasDe(parte)) alvo.ocorrencias.push({ tipo: "ATESTADO", data: d });
    }
    if (/DESLIGAMENTO|DEMISSAO|RESCISAO/.test(t)) alvo.ocorrencias.push({ tipo: "PEDIDO_DE_DESLIGAMENTO", dataInformada: datasDe(obs)[0] ?? null, dataEfetivaConfirmada: false });
  }
  for (const x of aba.linhas) {
    const faltas = x.ocorrencias.filter((o) => o.tipo === "FALTA").length;
    const atestados = x.ocorrencias.filter((o) => o.tipo === "ATESTADO").length;
    if (faltas && !x.horasFaltas) aba.alertas.push({ tipo: "FALTA_NA_OBSERVACAO_SEM_HORAS", nome: x.nome, faltas, horasFaltas: x.horasFaltas, nota: "Não presumir desconto: confirmar com o DP se a falta foi abonada, compensada ou deve ser descontada." });
    if (atestados && x.diasAtestado == null) aba.alertas.push({ tipo: "ATESTADO_NA_OBSERVACAO_SEM_DIAS", nome: x.nome, atestados });
    if (x.ocorrencias.some((o) => o.tipo === "PEDIDO_DE_DESLIGAMENTO")) aba.alertas.push({ tipo: "PEDIDO_DE_DESLIGAMENTO_SEM_DATA_EFETIVA", nome: x.nome, nota: "Mantido no histórico da competência; a data efetiva depende do DP." });
  }
  return aba;
}

/** Totais recalculados das LINHAS (nunca de subtotal do documento). */
export function totaisDosEventos(linhas) {
  const t = {};
  for (const col of COLUNAS_EVENTOS) {
    const preenchidas = linhas.filter((l) => l[col.campo] != null);
    t[col.campo] = { soma: preenchidas.reduce((s, l) => s + l[col.campo], 0), linhasPreenchidas: preenchidas.length, linhasComValor: preenchidas.filter((l) => l[col.campo] > 0).length, linhasVazias: linhas.length - preenchidas.length };
  }
  return t;
}

/**
 * Lê o arquivo inteiro (várias abas). Só abas no formato com colaboradores NOMEADOS entram; abas sem nomes ou fora do formato
 * viram alertas (nada é importado delas). Competência: a detectada no documento ou a CONFIRMADA pelo usuário — se nenhuma, pede.
 */
export function lerEventosDp(abas, { competenciaConfirmada = null } = {}) {
  const lidas = []; const alertas = [];
  for (const { nome, linhas } of abas ?? []) {
    const a = lerAbaDeEventos(nome, linhas);
    if (!a) { alertas.push({ tipo: "ABA_FORA_DO_FORMATO", aba: nome }); continue; }
    if (!a.linhas.length) { alertas.push({ tipo: "ABA_SEM_COLABORADORES_NOMEADOS", aba: nome, empresa: a.empresa, cnpj: a.cnpj, linhasSemNome: a.alertas.filter((x) => x.tipo === "LINHA_SEM_NOME_COM_VALORES").length }); continue; }
    lidas.push({ ...a, totais: totaisDosEventos(a.linhas) });
  }
  const detectadas = [...new Set(lidas.map((a) => a.competenciaDetectada).filter(Boolean))];
  let competencia = competenciaConfirmada ?? null;
  if (competencia && detectadas.length && !detectadas.includes(competencia)) alertas.push({ tipo: "COMPETENCIA_CONFIRMADA_DIFERENTE_DA_DETECTADA", confirmada: competencia, detectadas });
  if (!competencia && detectadas.length === 1) competencia = detectadas[0];
  return { fonte: FONTE_EVENTOS_DP, competencia, competenciaDetectada: detectadas.length === 1 ? detectadas[0] : null, precisaConfirmarCompetencia: !competenciaConfirmada, abas: lidas, alertas };
}

/** Itens (contrato de importarFolha, origem DP) de UMA aba lida, com colaborador interno resolvido. Horas: INFORMATIVA, valor 0. */
export function itensDosEventosDp(aba, colaboradorPorNome) {
  const itens = [];
  for (const l of aba.linhas) {
    const colaboradorId = colaboradorPorNome.get(l.nomeNormalizado);
    if (!colaboradorId) continue;
    for (const col of COLUNAS_EVENTOS) {
      const v = l[col.campo];
      if (v == null) continue; // vazio NÃO vira zero
      const rubrica = { horasNormais: "HORAS_NORMAIS", horasExtras50: "HORA_EXTRA_50", horasExtras70: "HORA_EXTRA_70", horasExtras100: "HORA_EXTRA_100", adicionalNoturno: "ADICIONAL_NOTURNO", gratificacaoFixa: "GRATIFICACAO_FIXA", quebraDeCaixa: "QUEBRA_DE_CAIXA", horasFaltas: "FALTAS", diasAtestado: "ATESTADO" }[col.campo];
      if (col.tipo === "DINHEIRO") itens.push({ colaboradorId, rubrica, natureza: "PROVENTO", valorCentavos: v, referencia: { tipo: "INFORMADO_DP", linha: l.linha } });
      else itens.push({ colaboradorId, rubrica, natureza: "INFORMATIVA", valorCentavos: 0, referencia: col.tipo === "HORAS" ? { tipo: "HORAS", segundos: v, texto: textoDeSegundos(v), linha: l.linha } : { tipo: "DIAS", dias: v, linha: l.linha } });
    }
  }
  return itens;
}

// ── Correspondência de cadastro ──────────────────────────────────────────────────────────────────────────────────────────
/**
 * Sugere correspondência documento × cadastro: identificador externo exato (código do fornecedor) > nome normalizado exato.
 * NUNCA cria nem confirma: devolve CONFIRMADA (identificador), SUGERIDA (só nome — o usuário confirma) ou SEM_CADASTRO.
 */
export function correspondencias(pessoas, cadastro) {
  return pessoas.map((p) => {
    const porId = p.codigo ? cadastro.filter((c) => (c.identificadores ?? []).includes(p.codigo)) : [];
    if (porId.length === 1) return { ...p, colaboradorId: porId[0].id, situacao: "CONFIRMADA", motivo: "IDENTIFICADOR_EXTERNO" };
    const porNome = cadastro.filter((c) => nomeNormalizado(c.nome) === nomeNormalizado(p.nome));
    if (porNome.length === 1) return { ...p, colaboradorId: porNome[0].id, situacao: "SUGERIDA", motivo: "MESMO_NOME" };
    if (porNome.length > 1 || porId.length > 1) return { ...p, colaboradorId: null, situacao: "AMBIGUA", motivo: "MAIS_DE_UM_CADASTRO" };
    return { ...p, colaboradorId: null, situacao: "SEM_CADASTRO" };
  });
}

// ── Multiunidade: distribuição do consolidado pela lotação confirmada ───────────────────────────────────────────────────
/**
 * `custos`: [{ colaboradorId, centavos }] (custo do colaborador no consolidado). `lotacoes`: [{ colaboradorId, unidadeLotacaoId,
 * unidadeLotacaoNome?, percentualRateioBp }] VIGENTES e CONFIRMADAS. Rateio em pontos-base (10.000 = 100%), maior resto; um
 * colaborador sem lotação ou com rateio que não fecha 100% fica em PENDENTE (não é distribuído por igual). Soma das unidades +
 * pendentes = consolidado, sempre.
 */
export function distribuirPorLotacao(custos, lotacoes) {
  const unidades = new Map(); const pendentes = [];
  const add = (u, nome, cid, v) => { const x = unidades.get(u) ?? { unidadeLotacaoId: u, nome: nome ?? null, centavos: 0, colaboradores: new Set() }; x.centavos += v; x.colaboradores.add(cid); unidades.set(u, x); };
  for (const { colaboradorId, centavos } of custos) {
    const ls = lotacoes.filter((l) => l.colaboradorId === colaboradorId);
    const soma = ls.reduce((s, l) => s + (l.percentualRateioBp ?? (ls.length === 1 ? 10000 : 0)), 0);
    if (!ls.length || soma !== 10000) { pendentes.push({ colaboradorId, centavos, motivo: ls.length ? "RATEIO_NAO_FECHA_100" : "SEM_LOTACAO_CONFIRMADA" }); continue; }
    const partes = ls.map((l) => { const bp = l.percentualRateioBp ?? 10000; const bruto = BigInt(centavos) * BigInt(bp); return { l, v: Number(bruto / 10000n), resto: Number(bruto % 10000n) }; });
    let falta = centavos - partes.reduce((s, p) => s + p.v, 0);
    for (const p of [...partes].sort((a, b) => b.resto - a.resto)) { if (falta <= 0) break; p.v += 1; falta -= 1; }
    for (const p of partes) add(p.l.unidadeLotacaoId, p.l.unidadeLotacaoNome, colaboradorId, p.v);
  }
  const lista = [...unidades.values()].map((u) => ({ ...u, colaboradores: u.colaboradores.size }));
  const consolidado = custos.reduce((s, c) => s + c.centavos, 0);
  const distribuido = lista.reduce((s, u) => s + u.centavos, 0);
  const pendente = pendentes.reduce((s, p) => s + p.centavos, 0);
  if (distribuido + pendente !== consolidado) falhar(CODIGO.ERRO_INTERNO ?? CODIGO.OPERACAO_INVALIDA, "Distribuição não fecha com o consolidado.");
  return { unidades: lista, pendentes, consolidadoCentavos: consolidado, distribuidoCentavos: distribuido, pendenteCentavos: pendente, fecha: true };
}
