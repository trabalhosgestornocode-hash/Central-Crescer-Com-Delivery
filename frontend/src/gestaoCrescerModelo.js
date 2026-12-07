// GESTÃO CRESCER — modelo puro (sem DOM): categorias de situação, formatação, árvore Cliente → Contrato → Empresa →
// Parcelas, quadro do mês, despesas e indicadores da Visão Geral. Tudo é calculado a partir dos registros carregados;
// nada é guardado como total. Testado em frontend/test/gestaoCrescerModelo.test.js.

// ---- Situação informada (cópia idêntica de backend/src/modules/gestao-crescer/situacao.js) ----
export const CATEGORIAS = Object.freeze({
  pago: "Pago (informado)",
  enviado: "Boleto enviado",
  atrasado: "Atrasado",
  nao_informado: "Não informado",
  outro: "Outra observação",
});
export const norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
export function categoriaSituacao(texto) {
  const t = norm(texto);
  if (!t) return "nao_informado";
  if (/ATRASAD/.test(t)) return "atrasado";
  if (/\b(PAGO|PAGA|PG|PAG|PAGAMENTO|QUITAD[OA])\b/.test(t)) return "pago";
  if (/ENVIAD/.test(t)) return "enviado";
  return "outro";
}
export const SITUACOES_SUGERIDAS = ["BOLETO PAGO", "BOLETO ENVIADO", "PG PIX", "ATRASADO"];

// ---- Formatação ----
const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const num2 = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmtBRL = (v) => (v == null || v === "" ? "—" : brl.format(Number(v)));
export const fmtNum = (v) => (v == null || v === "" ? "" : num2.format(Number(v)));
export const fmtData = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "—");
export const fmtCnpj = (d) => (d && /^\d{14}$/.test(d) ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}` : d || "");
export const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
export const fmtMes = (ym) => (ym ? `${MESES[Number(ym.slice(5, 7)) - 1]} de ${ym.slice(0, 4)}` : "");
export function deslocarMes(ym, delta) {
  const [a, m] = ym.split("-").map(Number);
  const t = a * 12 + (m - 1) + delta;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}
/** "1.234,56" | "1234.56" | "R$ 2.000" → número; null se vazio; NaN se inválido. */
export function parseDinheiro(s) {
  if (s == null || String(s).trim() === "") return null;
  if (typeof s === "number") return s;
  let t = String(s).replace(/R\$|\s/g, "");
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}
const c = (v) => Math.round(Number(v || 0) * 100);
const r = (cent) => cent / 100;
const soma = (lista, f) => r(lista.reduce((s, x) => s + c(f(x)), 0));

// ---- Índices ----
export function indexar(dados) {
  const clientes = new Map((dados?.clientes ?? []).map((x) => [x.id, x]));
  const contratos = new Map((dados?.contratos ?? []).map((x) => [x.id, x]));
  const empresas = new Map((dados?.empresas ?? []).map((x) => [x.id, x]));
  const parcelasPorEmpresa = new Map();
  for (const p of dados?.parcelas ?? []) {
    if (!parcelasPorEmpresa.has(p.empresa_id)) parcelasPorEmpresa.set(p.empresa_id, []);
    parcelasPorEmpresa.get(p.empresa_id).push(p);
  }
  for (const l of parcelasPorEmpresa.values()) l.sort((a, b) => (a.numero ?? 1e9) - (b.numero ?? 1e9) || String(a.vencimento ?? "9").localeCompare(String(b.vencimento ?? "9")));
  const empresasPorContrato = new Map();
  for (const e of empresas.values()) {
    if (!empresasPorContrato.has(e.contrato_id)) empresasPorContrato.set(e.contrato_id, []);
    empresasPorContrato.get(e.contrato_id).push(e);
  }
  for (const l of empresasPorContrato.values()) l.sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0) || String(a.created_at).localeCompare(String(b.created_at)));
  const contratosPorCliente = new Map();
  for (const k of contratos.values()) {
    if (!contratosPorCliente.has(k.cliente_id)) contratosPorCliente.set(k.cliente_id, []);
    contratosPorCliente.get(k.cliente_id).push(k);
  }
  return { clientes, contratos, empresas, parcelasPorEmpresa, empresasPorContrato, contratosPorCliente };
}
const cat = (p) => p.categoria ?? categoriaSituacao(p.situacao);
export const categoriaDe = cat;

/** Subtotais e conferência de um contrato (soma das parcelas × valor contratado; lojas × empresas). Nunca corrige. */
export function totaisContrato(idx, contrato) {
  const emps = idx.empresasPorContrato.get(contrato.id) ?? [];
  const parcelas = emps.flatMap((e) => idx.parcelasPorEmpresa.get(e.id) ?? []);
  const somaParcelas = soma(parcelas, (p) => p.valor);
  const valorContratado = contrato.valor_contratado == null ? null : Number(contrato.valor_contratado);
  return {
    empresas: emps.length, parcelas: parcelas.length, somaParcelas,
    pagoInformado: soma(parcelas.filter((p) => cat(p) === "pago"), (p) => p.valor),
    atrasado: soma(parcelas.filter((p) => cat(p) === "atrasado"), (p) => p.valor),
    diferenca: valorContratado == null ? null : r(c(somaParcelas) - c(valorContratado)),
    lojasDivergem: contrato.qtd_lojas != null && contrato.qtd_lojas !== emps.length,
  };
}
export const subtotalEmpresa = (idx, empresaId) => soma(idx.parcelasPorEmpresa.get(empresaId) ?? [], (p) => p.valor);

/**
 * Árvore filtrada para "Contratos e Parcelas".
 * filtros: { busca, categoria, de: "AAAA-MM", ate: "AAAA-MM" }. Busca em cliente, contrato, razão social e CNPJ.
 * Com filtro de situação/período, só aparecem as parcelas que passam (e as empresas/contratos que têm alguma).
 */
export function arvore(dados, filtros = {}, idx = indexar(dados)) {
  const termo = norm(filtros.busca);
  const digitos = String(filtros.busca ?? "").replace(/\D/g, "");
  const filtraParcela = !!(filtros.categoria || filtros.de || filtros.ate || filtros.predicado);
  const passaParcela = (p) => {
    if (filtros.predicado && !filtros.predicado(p)) return false;
    if (filtros.categoria === "deduzida") { if (!p.data_pagamento_deduzida) return false; }
    else if (filtros.categoria && cat(p) !== filtros.categoria) return false;
    const ym = p.vencimento ? p.vencimento.slice(0, 7) : null;
    if (filtros.de && (!ym || ym < filtros.de)) return false;
    if (filtros.ate && (!ym || ym > filtros.ate)) return false;
    return true;
  };
  const casa = (...textos) => !termo || textos.some((t) => norm(t).includes(termo));
  const casaCnpj = (cnpj) => digitos.length >= 3 && String(cnpj ?? "").includes(digitos);
  const saida = [];
  const clientes = [...idx.clientes.values()].sort((a, b) => norm(a.nome).localeCompare(norm(b.nome)));
  for (const cli of clientes) {
    const contratos = [];
    for (const k of idx.contratosPorCliente.get(cli.id) ?? []) {
      if (filtros.contratoPredicado && !filtros.contratoPredicado(k)) continue;
      const ctxCasa = casa(cli.nome, k.descricao);
      const empresas = [];
      for (const e of idx.empresasPorContrato.get(k.id) ?? []) {
        const empCasa = ctxCasa || casa(e.razao_social, e.rotulo_original) || casaCnpj(e.cnpj);
        if (!empCasa) continue;
        const todas = idx.parcelasPorEmpresa.get(e.id) ?? [];
        const parcelas = filtraParcela ? todas.filter(passaParcela) : todas;
        if (filtraParcela && !parcelas.length) continue;
        empresas.push({ empresa: e, parcelas, subtotal: soma(todas, (p) => p.valor), subtotalFiltrado: soma(parcelas, (p) => p.valor) });
      }
      const semEmpresas = !(idx.empresasPorContrato.get(k.id) ?? []).length;
      if (!empresas.length && !(semEmpresas && ctxCasa && !filtraParcela)) continue;
      contratos.push({ contrato: k, empresas, totais: totaisContrato(idx, k) });
    }
    const clienteSemContrato = !(idx.contratosPorCliente.get(cli.id) ?? []).length;
    if (contratos.length || (clienteSemContrato && casa(cli.nome) && !filtraParcela)) saida.push({ cliente: cli, contratos });
  }
  return saida;
}

/** Quadro do mês: parcelas com vencimento no mês, a partir dos cronogramas (nunca cadastradas de novo). */
export function cobrancasDoMes(dados, ym, filtros = {}, idx = indexar(dados)) {
  const termoCli = norm(filtros.cliente); const termoEmp = norm(filtros.empresa);
  const dEmp = String(filtros.empresa ?? "").replace(/\D/g, "");
  const linhas = [];
  for (const p of dados?.parcelas ?? []) {
    if (!p.vencimento || p.vencimento.slice(0, 7) !== ym) continue;
    const e = idx.empresas.get(p.empresa_id); const k = e && idx.contratos.get(e.contrato_id); const cli = k && idx.clientes.get(k.cliente_id);
    if (!e || !k || !cli) continue;
    if (termoCli && !norm(cli.nome).includes(termoCli)) continue;
    if (termoEmp && !(norm(e.razao_social).includes(termoEmp) || (dEmp.length >= 3 && String(e.cnpj ?? "").includes(dEmp)))) continue;
    if (filtros.categoria && cat(p) !== filtros.categoria) continue;
    const dia = Number(p.vencimento.slice(8, 10));
    if (filtros.diaDe && dia < Number(filtros.diaDe)) continue;
    if (filtros.diaAte && dia > Number(filtros.diaAte)) continue;
    linhas.push({ parcela: p, empresa: e, contrato: k, cliente: cli });
  }
  linhas.sort((a, b) => a.parcela.vencimento.localeCompare(b.parcela.vencimento) || norm(a.cliente.nome).localeCompare(norm(b.cliente.nome)) || norm(a.empresa.razao_social).localeCompare(norm(b.empresa.razao_social)));
  return { linhas, total: soma(linhas, (l) => l.parcela.valor), qtd: linhas.length };
}

/** Despesas do mês (competência), sem as canceladas. tipo: "fixa" | "administrativa" | null (todas, cada uma uma vez). */
export function despesasDoMes(dados, ym, tipo = null) {
  const linhas = (dados?.despesas ?? []).filter((d) => String(d.mes).slice(0, 7) === ym && !d.cancelada_em && (!tipo || (d.tipo ?? "fixa") === tipo));
  return { linhas, estimado: soma(linhas, (d) => d.valor_estimado), pago: soma(linhas, (d) => d.valor_pago ?? 0), qtdPagas: linhas.filter((d) => d.valor_pago != null).length };
}

/** Indicadores da Visão Geral. A "diferença projetada" é recebimentos previstos − despesas estimadas do mês: não é lucro nem saldo. */
export function visaoGeral(dados, ym, hojeIso, idx = indexar(dados)) {
  const mes = cobrancasDoMes(dados, ym, {}, idx);
  const desp = despesasDoMes(dados, ym);
  const pagasMes = mes.linhas.filter((l) => cat(l.parcela) === "pago");
  const porCategoria = {};
  for (const k of Object.keys(CATEGORIAS)) {
    const ls = mes.linhas.filter((l) => cat(l.parcela) === k);
    porCategoria[k] = { qtd: ls.length, valor: soma(ls, (l) => l.parcela.valor) };
  }
  const contexto = (p) => { const e = idx.empresas.get(p.empresa_id); const k = e && idx.contratos.get(e.contrato_id); return { parcela: p, empresa: e, contrato: k, cliente: k && idx.clientes.get(k.cliente_id) }; };
  const atrasadas = (dados?.parcelas ?? []).filter((p) => cat(p) === "atrasado").map(contexto).filter((x) => x.cliente)
    .sort((a, b) => String(a.parcela.vencimento ?? "").localeCompare(String(b.parcela.vencimento ?? "")));
  const proximas = (dados?.parcelas ?? []).filter((p) => p.vencimento && p.vencimento >= hojeIso && cat(p) !== "pago").map(contexto).filter((x) => x.cliente)
    .sort((a, b) => a.parcela.vencimento.localeCompare(b.parcela.vencimento)).slice(0, 12);
  const resumoClientes = [...idx.clientes.values()].map((cli) => {
    const contratos = idx.contratosPorCliente.get(cli.id) ?? [];
    const parcelas = contratos.flatMap((k) => (idx.empresasPorContrato.get(k.id) ?? []).flatMap((e) => idx.parcelasPorEmpresa.get(e.id) ?? []));
    return {
      cliente: cli, contratos: contratos.length,
      contratado: soma(contratos, (k) => k.valor_contratado ?? 0),
      parcelas: soma(parcelas, (p) => p.valor),
      pagoInformado: soma(parcelas.filter((p) => cat(p) === "pago"), (p) => p.valor),
      atrasado: soma(parcelas.filter((p) => cat(p) === "atrasado"), (p) => p.valor),
      previstoMes: soma(parcelas.filter((p) => p.vencimento?.slice(0, 7) === ym), (p) => p.valor),
    };
  }).filter((x) => x.contratos).sort((a, b) => b.previstoMes - a.previstoMes || norm(a.cliente.nome).localeCompare(norm(b.cliente.nome)));
  return {
    recebimentosPrevistos: mes.total, cobrancasMes: mes.qtd,
    pagamentosInformados: soma(pagasMes, (l) => l.parcela.valor), qtdPagamentosInformados: pagasMes.length,
    atrasoQtd: atrasadas.length, atrasoValor: soma(atrasadas, (x) => x.parcela.valor),
    despesasEstimadas: desp.estimado, despesasPagas: desp.pago,
    diferencaProjetada: r(c(mes.total) - c(desp.estimado)),
    porCategoria, atrasadas, proximas, resumoClientes,
  };
}

/** Pendências de conferência (da importação) abertas para o mês, ou todas sem mês. */
export const pendencias = (dados, ym = null) => (dados?.conferencias ?? []).filter((x) => x.status === "pendente" && (!ym || !x.mes || String(x.mes).slice(0, 7) === ym));

/** Situações já usadas (para sugerir na digitação), mais frequentes primeiro. */
export function situacoesUsadas(dados, limite = 30) {
  const cont = new Map();
  for (const p of dados?.parcelas ?? []) if (p.situacao) cont.set(p.situacao.trim(), (cont.get(p.situacao.trim()) ?? 0) + 1);
  for (const s of SITUACOES_SUGERIDAS) if (!cont.has(s)) cont.set(s, 0);
  return [...cont.entries()].sort((a, b) => b[1] - a[1]).slice(0, limite).map(([s]) => s);
}
