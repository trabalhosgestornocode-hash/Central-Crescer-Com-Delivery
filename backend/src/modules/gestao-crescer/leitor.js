// Leitor da planilha "Relatório Detalhado" da Crescer (estrutura em BLOCOS, não uma tabela única).
//
// Colunas A–D: blocos de contrato.
//   linha de CONTRATO  → texto em A com "Contrato N loja(s)" (data, cliente, lojas, valor contratado no próprio texto)
//   linha de EMPRESA   → texto em A sem B/C/D (razão social + CNPJ)
//   linha de PARCELA   → A "PARCELA n/t", B vencimento (data ou texto como "Entrada 22/01/2026"), C valor, D situação
//   linha de SUBTOTAL  → só C (fórmula SUM) — usada para CONFERIR, nunca como dado
// Colunas G–J: quadro de cobranças do mês (G1 = mês; data, cliente, razão social/CNPJ, valor; total em SUM) e, abaixo de
// "DESPESAS ESTIMADAS", as despesas (I descrição, J valor; total em SUM).
//
// Nada é "corrigido": textos (situação, vencimento em texto, rótulos) são preservados exatamente; divergências viram
// conferências com o dado original. Cada registro leva a origem (aba, célula) e uma CHAVE SEMÂNTICA estável, usada para
// reimportar sem duplicar.

import { createHash } from "node:crypto";
import XLSX from "xlsx";
import { ApiError } from "../../shared/ApiError.js";
import { categoriaSituacao, dataPagamentoDaSituacao, norm } from "./situacao.js";

export const LEITOR_VERSAO = "gestao-crescer-relatorio-v1";

const hash = (s) => createHash("sha256").update(String(s)).digest("hex").slice(0, 20);
const chaveTexto = (s) => norm(s).replace(/[^A-Z0-9]+/g, " ").trim();
const cent = (v) => Math.round(Number(v) * 100);
const reais = (c) => Math.round(c) / 100;
const serialParaIso = (n) => new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(n)) * 86400000).toISOString().slice(0, 10);

function dataDeTexto(s) {
  const m = /(\d{1,2})\s*[/.]\s*(\d{1,2})\s*[/.]+\s*(\d{4}|\d{2})(?!\d)/.exec(String(s ?? ""));
  if (!m) return null;
  const ano = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const dt = new Date(Date.UTC(ano, Number(m[2]) - 1, Number(m[1])));
  if (dt.getUTCDate() !== Number(m[1]) || dt.getUTCMonth() !== Number(m[2]) - 1) return null;
  return dt.toISOString().slice(0, 10);
}

/** "R$ 66.000,00" | "R$ 36.000" | "R$ 20.145,85" → número; null se não houver valor. */
export function valorBr(s) {
  const m = /R\$\s*([\d.]+(?:,\d{1,2})?)/i.exec(String(s ?? ""));
  if (!m) return null;
  const n = Number(m[1].replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

const RE_CNPJ = /(\d{2}\.?\d{3}\.?\d{3}\s*\/?\s*\d{4}\s*-?\s*\d{2})/;
const RE_CONTRATO = /contrato\s*(\d+)\s*loj/i;
const RE_PARCELA = /^\s*PARCELA\s+(\d+)\s*\/\s*(\d+)\s*$/i;

/** Rótulo de empresa → razão social + CNPJ (14 dígitos ou null). O rótulo original é guardado à parte. */
export function empresaDoRotulo(rotulo) {
  const original = String(rotulo ?? "");
  const m = RE_CNPJ.exec(original);
  const cnpj = m ? m[1].replace(/\D/g, "") : null;
  let razao = m ? original.replace(m[1], " ") : original;
  razao = razao.replace(/CNPJ\s*:?/gi, " ").replace(/\s+/g, " ")
    .replace(/(\s*[-/]\s*)+(?=\()/g, " ")
    .replace(/^[\s\-/:]+|[\s\-/:]+$/g, "").replace(/\s+/g, " ").trim();
  return { razaoSocial: razao || original.trim(), cnpj: cnpj && cnpj.length === 14 ? cnpj : null };
}

/** Linha de contrato → data, lojas, valor e um nome de cliente (usado só se o quadro mensal não nomear o cliente). */
export function contratoDoCabecalho(texto) {
  const t = String(texto ?? "");
  const data = (() => { const m = /^\s*(\d{1,2})[/.](\d{1,2})[/.]+(\d{4})/.exec(t); return m ? dataDeTexto(`${m[1]}/${m[2]}/${m[3]}`) : null; })();
  const lojas = RE_CONTRATO.exec(t);
  let cliente = t.replace(/^\s*\d{1,2}[/.]\d{1,2}[/.]+\d{4}\s*-?\s*/, "").replace(/\s*-?\s*Contrato\s*\d+.*$/i, "").replace(/ /g, " ").replace(/\s+/g, " ").trim();
  cliente = cliente.replace(/^[\s\-]+|[\s\-]+$/g, "");
  return { dataContrato: data, qtdLojas: lojas ? Number(lojas[1]) : null, valorContratado: valorBr(t.slice(lojas ? lojas.index : 0)), clienteDoTexto: cliente || t.trim() };
}

function lerPasta(buffer) {
  // .xlsx é um ZIP ("PK"): qualquer outra coisa (CSV, texto, .xls antigo) é recusada antes de chegar ao SheetJS.
  if (!Buffer.isBuffer(buffer) || buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) throw ApiError.badRequest("Não foi possível ler o arquivo. Envie a planilha .xlsx original.");
  let wb;
  try { wb = XLSX.read(buffer, { type: "buffer", cellDates: false, cellFormula: true, cellHTML: false, cellStyles: false }); }
  catch { throw ApiError.badRequest("Não foi possível ler o arquivo. Envie a planilha .xlsx original."); }
  const nome = wb.SheetNames[0];
  const ws = nome ? wb.Sheets[nome] : null;
  if (!ws || !ws["!ref"]) throw ApiError.badRequest("A planilha está vazia.");
  return { ws, aba: nome };
}

/**
 * Lê a planilha e devolve os registros + a conferência. Não grava nada.
 * @param {Buffer} buffer
 * @param {{arquivoNome?: string, mesDespesas?: string}} [opcoes] `mesDespesas` = "AAAA-MM" (padrão: o mês do quadro, G1)
 */
export function lerRelatorio(buffer, { arquivoNome = "planilha.xlsx", mesDespesas = null } = {}) {
  const sha256 = createHash("sha256").update(buffer).digest("hex");
  const { ws, aba } = lerPasta(buffer);
  const faixa = XLSX.utils.decode_range(ws["!ref"]);
  const celula = (r, c) => ws[XLSX.utils.encode_cell({ r, c })] ?? null;
  const val = (r, c) => { const x = celula(r, c); return x == null || x.v === "" ? null : x.v; };
  const formula = (r, c) => !!celula(r, c)?.f;
  const ref = (r, c) => XLSX.utils.encode_cell({ r, c });
  const origem = (r, c = 0) => ({ arquivo: arquivoNome, aba, celula: ref(r, c), linha: r + 1 });

  const contratos = []; const empresas = []; const parcelas = []; const conferencias = []; const avisos = [];
  const chavesUsadas = new Map();
  const unica = (base) => { const n = (chavesUsadas.get(base) ?? 0) + 1; chavesUsadas.set(base, n); return n === 1 ? base : `${base}#${n}`; };

  // ---------------- Blocos A–D ----------------
  let contrato = null; let empresa = null;
  for (let r = faixa.s.r; r <= faixa.e.r; r++) {
    const [a, b, c, d] = [0, 1, 2, 3].map((k) => val(r, k));
    if (a == null && b == null && c == null && d == null) continue;
    const textoA = typeof a === "string" ? a : a == null ? null : String(a);

    if (textoA && RE_PARCELA.test(textoA)) {
      if (!empresa) { conferencias.push(linhaNaoReconhecida(r, "Parcela antes de qualquer empresa", { A: a, B: b, C: c, D: d })); continue; }
      const [, num, tot] = RE_PARCELA.exec(textoA);
      let vencimento = null; let vencimentoTexto = null;
      if (typeof b === "number") vencimento = serialParaIso(b);
      else if (b != null) { vencimentoTexto = String(b); vencimento = dataDeTexto(b); }
      if (typeof c !== "number") { conferencias.push(linhaNaoReconhecida(r, "Parcela sem valor numérico", { A: a, B: b, C: c, D: d })); continue; }
      const situacao = d == null ? null : String(d);
      const cat = categoriaSituacao(situacao);
      const pg = cat === "pago" ? dataPagamentoDaSituacao(situacao, vencimento) : null;
      parcelas.push({
        chave: unica(`${empresa.chave}|p${Number(num)}/${Number(tot)}`), empresaChave: empresa.chave,
        numero: Number(num), total: Number(tot), vencimento, vencimento_texto: vencimentoTexto,
        valor: reais(cent(c)), situacao, categoria: cat, data_pagamento: pg?.data ?? null, data_pagamento_deduzida: !!pg?.inferida,
        origem: { ...origem(r), ...(pg?.inferida ? { dataPagamentoInferida: true } : {}), ...(vencimentoTexto ? { vencimentoOriginal: vencimentoTexto } : {}) },
      });
      empresa.parcelas.push(parcelas[parcelas.length - 1]);
      continue;
    }

    if (a == null && b == null && typeof c === "number" && d == null) {          // subtotal da empresa
      if (empresa) {
        const calc = empresa.parcelas.reduce((s, p) => s + cent(p.valor), 0);
        empresa.subtotalPlanilha = reais(cent(c));
        if (cent(c) !== calc) {
          conferencias.push({ chave: `conf:subtotal:${empresa.chave}`, tipo: "subtotal_divergente", mes: null,
            descricao: `Subtotal da planilha (${ref(r, 2)}) diferente da soma das parcelas de ${empresa.razao_social}.`,
            dados: { celula: ref(r, 2), subtotalPlanilha: reais(cent(c)), somaParcelas: reais(calc) } });
        }
      }
      continue;
    }

    if (textoA && b == null && c == null && d == null) {
      if (RE_CONTRATO.test(textoA)) {
        const cab = contratoDoCabecalho(textoA);
        contrato = { chave: unica(`contrato:${hash(chaveTexto(textoA))}`), descricao: textoA.replace(/ /g, " ").trim(), data_contrato: cab.dataContrato,
          qtd_lojas: cab.qtdLojas, valor_contratado: cab.valorContratado, clienteDoTexto: cab.clienteDoTexto, origem: { ...origem(r), textoOriginal: textoA }, empresas: [] };
        contratos.push(contrato);
        empresa = null;
        continue;
      }
      if (!contrato) { conferencias.push(linhaNaoReconhecida(r, "Empresa antes de qualquer contrato", { A: a })); continue; }
      const emp = empresaDoRotulo(textoA);
      empresa = { chave: unica(`${contrato.chave}|${emp.cnpj ?? hash(chaveTexto(emp.razaoSocial))}`), contratoChave: contrato.chave,
        razao_social: emp.razaoSocial, cnpj: emp.cnpj, rotulo_original: textoA, ordem: contrato.empresas.length, origem: origem(r), parcelas: [] };
      if (!emp.cnpj) avisos.push(`${ref(r, 0)}: empresa sem CNPJ no rótulo ("${textoA.trim()}") — importada só com a razão social.`);
      contrato.empresas.push(empresa);
      empresas.push(empresa);
      continue;
    }
    conferencias.push(linhaNaoReconhecida(r, "Linha fora do padrão dos blocos", { A: a, B: b, C: c, D: d }));
  }

  // ---------------- Quadro do mês (G–J) e despesas ----------------
  const g1 = val(0, 6);
  const mesQuadro = typeof g1 === "number" ? serialParaIso(g1).slice(0, 7) : (dataDeTexto(g1)?.slice(0, 7) ?? null);
  if (!mesQuadro) avisos.push("G1 não tem o mês do quadro de cobranças; o quadro mensal não foi conferido.");
  const quadro = []; let totalQuadroPlanilha = null;
  let linhaDespesas = null;
  for (let r = faixa.s.r + 1; r <= faixa.e.r; r++) {
    const g = val(r, 6);
    if (typeof g === "string" && /DESPESAS ESTIMADAS/.test(norm(g))) { linhaDespesas = r; break; }
    const [h, i, j] = [val(r, 7), val(r, 8), val(r, 9)];
    if (formula(r, 9)) { if (totalQuadroPlanilha == null) totalQuadroPlanilha = typeof j === "number" ? reais(cent(j)) : null; continue; }
    if (typeof g === "number" && typeof j === "number") {
      const emp = empresaDoRotulo(i);
      quadro.push({ linha: r + 1, celula: ref(r, 6), vencimento: serialParaIso(g), cliente: h == null ? null : String(h), rotulo: i == null ? null : String(i), cnpj: emp.cnpj, razaoSocial: emp.razaoSocial, valor: reais(cent(j)) });
    }
  }

  const despesas = []; let totalDespesasPlanilha = null;
  const mesDesp = /^\d{4}-\d{2}$/.test(String(mesDespesas ?? "")) ? mesDespesas : mesQuadro;
  if (linhaDespesas != null) {
    for (let r = linhaDespesas + 1; r <= faixa.e.r; r++) {
      const [i, j] = [val(r, 8), val(r, 9)];
      if (formula(r, 9)) { totalDespesasPlanilha = typeof j === "number" ? reais(cent(j)) : null; break; }
      if (i == null && j == null) continue;
      if (typeof j !== "number" || i == null) { conferencias.push(linhaNaoReconhecida(r, "Despesa sem descrição ou valor", { I: i, J: j })); continue; }
      despesas.push({ chave: unica(`despesa:${mesDesp}:${hash(chaveTexto(i))}`), mes: `${mesDesp}-01`, descricao: String(i), valor_estimado: reais(cent(j)), valor_pago: null, situacao: null, origem: origem(r, 8) });
    }
  } else avisos.push('Não encontrei o título "DESPESAS ESTIMADAS" na coluna G.');
  if (despesas.length && !mesDesp) throw ApiError.badRequest("Informe o mês de referência das despesas (a planilha não tem o mês em G1).");

  // ---------------- Clientes: o nome usado pela equipe no quadro mensal, senão o do cabeçalho ----------------
  const idEmpresa = (cnpj, razao) => cnpj ?? `R:${chaveTexto(razao)}`;
  // Mesma empresa em mais de um contrato (renovação): o quadro do mês confere contra a de parcela no mês.
  const empresaPorId = new Map();
  for (const e of empresas) { const id = idEmpresa(e.cnpj, e.razao_social); if (!empresaPorId.has(id) || (mesQuadro && e.parcelas.some((p) => p.vencimento?.startsWith(mesQuadro)))) empresaPorId.set(id, e); }
  const nomeQuadro = new Map();
  // O nome do cliente vem do quadro mensal, por EMPRESA (CNPJ): vale para todos os contratos da mesma empresa (ex.: renovação).
  const nomePorEmpresa = new Map();
  for (const q of quadro) { const id = idEmpresa(q.cnpj, q.razaoSocial); if (q.cliente && !nomePorEmpresa.has(id)) nomePorEmpresa.set(id, q.cliente.trim()); }
  for (const e of empresas) { const n = nomePorEmpresa.get(idEmpresa(e.cnpj, e.razao_social)); if (n) nomeQuadro.set(e.chave, n); }
  const clientes = new Map();
  for (const c of contratos) {
    const nomes = [...new Set(c.empresas.map((e) => nomeQuadro.get(e.chave)).filter(Boolean))];
    if (nomes.length > 1) avisos.push(`Contrato "${c.descricao}": o quadro mensal usa mais de um nome de cliente (${nomes.join(", ")}); usei "${nomes[0]}".`);
    const nome = nomes[0] ?? c.clienteDoTexto;
    const chave = `cliente:${hash(chaveTexto(nome))}`;
    if (!clientes.has(chave)) clientes.set(chave, { chave, nome, origem: { arquivo: arquivoNome, aba, fonte: nomes[0] ? "quadro mensal (coluna H)" : `cabeçalho do contrato (${c.origem.celula})` } });
    c.clienteChave = chave;
  }

  // ---------------- Conferência do quadro × cronogramas ----------------
  const doMes = mesQuadro ? parcelas.filter((p) => p.vencimento?.startsWith(mesQuadro)) : [];
  const casadas = new Set();
  let conferidas = 0;
  for (const q of quadro) {
    const e = empresaPorId.get(idEmpresa(q.cnpj, q.razaoSocial));
    const candidatas = e ? doMes.filter((p) => p.empresaChave === e.chave && !casadas.has(p.chave)) : [];
    const exata = candidatas.find((p) => p.vencimento === q.vencimento && cent(p.valor) === cent(q.valor));
    const base = `conf:quadro:${mesQuadro}:${q.cnpj ?? hash(chaveTexto(q.razaoSocial))}:${q.vencimento}:${cent(q.valor)}`;
    const original = { celula: q.celula, linha: q.linha, vencimento: q.vencimento, cliente: q.cliente, razaoSocialCnpj: q.rotulo, valor: q.valor };
    if (exata) { casadas.add(exata.chave); conferidas++; continue; }
    if (candidatas.length) {
      const p = candidatas[0]; casadas.add(p.chave);
      conferencias.push({ chave: base, tipo: "quadro_divergente", mes: `${mesQuadro}-01`, parcelaChave: p.chave,
        descricao: `Quadro mensal (${q.celula}) diverge do cronograma de ${e.razao_social}: ${[p.vencimento !== q.vencimento ? `vencimento ${q.vencimento} × ${p.vencimento}` : null, cent(p.valor) !== cent(q.valor) ? `valor ${q.valor} × ${p.valor}` : null].filter(Boolean).join("; ")}.`,
        dados: { quadro: original, cronograma: { parcela: `${p.numero}/${p.total}`, vencimento: p.vencimento, valor: p.valor, celula: p.origem.celula } } });
    } else {
      conferencias.push({ chave: base, tipo: "quadro_sem_cronograma", mes: `${mesQuadro}-01`,
        descricao: e ? `Quadro mensal (${q.celula}) cita ${e.razao_social}, mas o cronograma não tem parcela neste mês.` : `Quadro mensal (${q.celula}) cita uma empresa que não está em nenhum contrato.`,
        dados: { quadro: original } });
    }
  }
  for (const p of doMes) {
    if (casadas.has(p.chave)) continue;
    const e = empresas.find((x) => x.chave === p.empresaChave);
    conferencias.push({ chave: `conf:fora:${p.chave}`, tipo: "cronograma_fora_do_quadro", mes: `${mesQuadro}-01`, parcelaChave: p.chave,
      descricao: `Parcela ${p.numero}/${p.total} de ${e?.razao_social} vence em ${p.vencimento}, mas não está no quadro mensal da planilha.`,
      dados: { cronograma: { parcela: `${p.numero}/${p.total}`, vencimento: p.vencimento, valor: p.valor, celula: p.origem.celula } } });
  }

  // ---------------- Totais (recalculados do arquivo) ----------------
  const somaC = (l, f) => l.reduce((s, x) => s + cent(f(x)), 0);
  const quadroValor = reais(somaC(quadro, (q) => q.valor));
  const cronogramaMesValor = reais(somaC(doMes, (p) => p.valor));
  const despesasValor = reais(somaC(despesas, (d) => d.valor_estimado));
  if (totalQuadroPlanilha != null && cent(totalQuadroPlanilha) !== cent(quadroValor)) {
    conferencias.push({ chave: `conf:total-quadro:${mesQuadro}`, tipo: "subtotal_divergente", mes: mesQuadro ? `${mesQuadro}-01` : null,
      descricao: "Total do quadro mensal na planilha diferente da soma das linhas.", dados: { totalPlanilha: totalQuadroPlanilha, somaLinhas: quadroValor } });
  }
  if (totalDespesasPlanilha != null && cent(totalDespesasPlanilha) !== cent(despesasValor)) {
    conferencias.push({ chave: `conf:total-despesas:${mesDesp}`, tipo: "subtotal_divergente", mes: mesDesp ? `${mesDesp}-01` : null,
      descricao: "Total das despesas estimadas na planilha diferente da soma das linhas.", dados: { totalPlanilha: totalDespesasPlanilha, somaLinhas: despesasValor } });
  }
  const contratosDiferenca = contratos.map((c) => {
    const soma = c.empresas.reduce((s, e) => s + somaC(e.parcelas, (p) => p.valor), 0);
    return { descricao: c.descricao, celula: c.origem.celula, valorContratado: c.valor_contratado, somaParcelas: reais(soma), diferenca: c.valor_contratado == null ? null : reais(soma - cent(c.valor_contratado)), lojas: c.qtd_lojas, empresas: c.empresas.length };
  }).filter((x) => x.valorContratado == null || x.diferenca !== 0 || (x.lojas != null && x.lojas !== x.empresas));

  const porCategoria = {};
  for (const p of parcelas) { const k = p.categoria; porCategoria[k] ??= { qtd: 0, valor: 0 }; porCategoria[k].qtd++; porCategoria[k].valor = reais(cent(porCategoria[k].valor) + cent(p.valor)); }
  const situacoesDistintas = [...new Set(parcelas.map((p) => p.situacao).filter((s) => s != null))].length;

  const resumo = {
    contagens: { clientes: clientes.size, contratos: contratos.length, empresas: empresas.length, parcelas: parcelas.length, despesas: despesas.length, linhasQuadro: quadro.length, conferencias: conferencias.length },
    totais: {
      parcelasValor: reais(somaC(parcelas, (p) => p.valor)),
      mesQuadro, quadroQtd: quadro.length, quadroValor, totalQuadroPlanilha,
      cronogramaMesQtd: doMes.length, cronogramaMesValor,
      mesDespesas: mesDesp, despesasValor, totalDespesasPlanilha,
      diferencaProjetada: reais(cent(cronogramaMesValor) - cent(despesasValor)),
    },
    conferenciaQuadro: { conferidas, divergentes: conferencias.filter((c) => c.tipo === "quadro_divergente").length, semCronograma: conferencias.filter((c) => c.tipo === "quadro_sem_cronograma").length, foraDoQuadro: conferencias.filter((c) => c.tipo === "cronograma_fora_do_quadro").length },
    porCategoria, situacoesDistintas,
    datasPagamento: { extraidas: parcelas.filter((p) => p.data_pagamento).length, inferidasSemAno: parcelas.filter((p) => p.origem.dataPagamentoInferida).length },
    vencimentosEmTexto: parcelas.filter((p) => p.vencimento_texto).length,
    contratosDiferenca,
  };

  const limpar = ({ parcelas: _p, empresas: _e, clienteDoTexto: _c, categoria: _k, ...x }) => x;
  return {
    leitorVersao: LEITOR_VERSAO, arquivo: { nome: arquivoNome, sha256 },
    clientes: [...clientes.values()],
    contratos: contratos.map(limpar), empresas: empresas.map(limpar), parcelas: parcelas.map(limpar),
    despesas, conferencias, avisos, resumo,
  };

  function linhaNaoReconhecida(r, motivo, dados) {
    avisos.push(`${ref(r, 0)} (linha ${r + 1}): ${motivo}.`);
    return { chave: `conf:linha:${hash(JSON.stringify(dados))}:${r + 1}`, tipo: "linha_nao_reconhecida", mes: null, descricao: `Linha ${r + 1}: ${motivo}. Conteúdo original preservado.`, dados: { linha: r + 1, ...dados } };
  }
}
