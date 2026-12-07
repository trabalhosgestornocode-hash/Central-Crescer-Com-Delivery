// GESTÃO CRESCER 2.0 — modelo financeiro puro (sem DOM): saldo pendente, carteira, resultado do período, central de
// atenção, despesas fixas/administrativas e DRE gerencial. Tudo em CENTAVOS por dentro; nada é gravado como total.
// Testado em frontend/test/gestaoCrescerFinanceiro.test.js.
//
// Regras (as mesmas em todas as telas, no Excel e na impressão):
//  * Parcela PAGA = valor_pago informado (pagamento parcial) OU, sem ele, situação informada da categoria "pago"
//    (BOLETO PAGO, PG PIX...) → valor integral. BOLETO ENVIADO e situação vazia NÃO são pagamento.
//  * Saldo pendente = valor − pago (nunca negativo; pagamento maior que a parcela é sinalizado, não descontado de outra).
//  * Pendente e vencida: "vencido" só quando há indício (ATRASADO, boleto enviado, pagamento parcial). Vencida SEM
//    situação informada é "situação desconhecida" — nunca inadimplência confirmada.
//  * Despesas canceladas saem de todos os totais (continuam no histórico). Fixas e administrativas são a MESMA tabela:
//    cada despesa entra uma única vez no DRE, pela categoria.
//  * Competência: despesa = mês de referência (gc_despesas.mes). Receita = mês do VENCIMENTO da parcela — regra
//    PROVISÓRIA, sinalizada na tela até a direção validar. Caixa = data de pagamento informada; pago sem data fica de
//    fora e é contado como "dado insuficiente".
import { categoriaSituacao, norm, indexar } from "./gestaoCrescerModelo.js";

const c = (v) => Math.round(Number(v || 0) * 100);
const r = (cent) => cent / 100;
const somaC = (l, f) => l.reduce((s, x) => s + f(x), 0);
const catP = (p) => p.categoria ?? categoriaSituacao(p.situacao);
const ymDe = (iso) => (iso ? String(iso).slice(0, 7) : null);
/**
 * Percentual com DUAS casas (análise vertical). Base zero, negativa ou indisponível → null (a tela mostra "—" com a
 * explicação; nunca NaN, Infinity ou percentual fictício). Parte negativa (ajuste/estorno) mantém o sinal.
 */
export const pct2 = (parte, base) => (Number.isFinite(parte) && Number.isFinite(base) && base > 0 ? Math.round((parte / base) * 10000) / 100 : null);
const pct = pct2;

// ---------------------------------------------------------------------------------------------------------------------
// Parcelas
// ---------------------------------------------------------------------------------------------------------------------
export const ESTADOS_PARCELA = Object.freeze({
  pago: "Paga", a_vencer: "A vencer", vencido: "Vencida", desconhecido: "Situação desconhecida",
});

/** Estado de UMA parcela na data de hoje. Valores em centavos. */
export function estadoParcela(p, hojeIso) {
  const valor = c(p.valor);
  const categoria = catP(p);
  const informado = p.valor_pago != null;
  const pago = informado ? c(p.valor_pago) : categoria === "pago" ? valor : 0;
  const pendente = Math.max(0, valor - pago);
  const excedente = Math.max(0, pago - valor);
  let estado;
  if (pendente === 0) estado = "pago";
  else if (p.vencimento && p.vencimento >= hojeIso) estado = "a_vencer";
  else if (!p.vencimento) estado = "desconhecido";
  else if (categoria === "atrasado" || categoria === "enviado" || pago > 0) estado = "vencido";
  else estado = "desconhecido";
  return { valor, pago, pendente, excedente, estado, parcial: pago > 0 && pendente > 0, categoria };
}

/** Consolidação de um conjunto de parcelas (empresa, contrato, cliente, carteira). Saída em reais. */
export function saldoDe(parcelas, hojeIso) {
  const t = { total: 0, pago: 0, pendente: 0, vencido: 0, aVencer: 0, desconhecido: 0, excedente: 0,
    qtd: 0, qtdPagas: 0, qtdPendentes: 0, qtdVencidas: 0, qtdAVencer: 0, qtdDesconhecidas: 0, qtdParciais: 0 };
  for (const p of parcelas) {
    const e = estadoParcela(p, hojeIso);
    t.qtd++; t.total += e.valor; t.pago += e.pago; t.pendente += e.pendente; t.excedente += e.excedente;
    if (e.parcial) t.qtdParciais++;
    if (e.estado === "pago") t.qtdPagas++;
    else {
      t.qtdPendentes++;
      if (e.estado === "vencido") { t.vencido += e.pendente; t.qtdVencidas++; }
      else if (e.estado === "a_vencer") { t.aVencer += e.pendente; t.qtdAVencer++; }
      else { t.desconhecido += e.pendente; t.qtdDesconhecidas++; }
    }
  }
  const out = { ...t };
  for (const k of ["total", "pago", "pendente", "vencido", "aVencer", "desconhecido", "excedente"]) out[k] = r(t[k]);
  out.pctRecebido = pct(t.pago - t.excedente, t.total);
  out.pctVencido = pct(t.vencido, t.total);
  return out;
}

const parcelasDoContrato = (idx, k) => (idx.empresasPorContrato.get(k.id) ?? []).flatMap((e) => idx.parcelasPorEmpresa.get(e.id) ?? []);
export const saldoEmpresa = (idx, empresaId, hojeIso) => saldoDe(idx.parcelasPorEmpresa.get(empresaId) ?? [], hojeIso);
export const saldoContrato = (idx, contrato, hojeIso) => saldoDe(parcelasDoContrato(idx, contrato), hojeIso);
export const saldoCliente = (idx, clienteId, hojeIso) => saldoDe((idx.contratosPorCliente.get(clienteId) ?? []).flatMap((k) => parcelasDoContrato(idx, k)), hojeIso);

// ---------------------------------------------------------------------------------------------------------------------
// A — Carteira (acumulada, todas as datas)
// ---------------------------------------------------------------------------------------------------------------------
export function carteira(dados, hojeIso, idx = indexar(dados)) {
  const contratos = dados?.contratos ?? [];
  const comValor = contratos.filter((k) => k.valor_contratado != null);
  const s = saldoDe(dados?.parcelas ?? [], hojeIso);
  return {
    ...s,
    valorContratado: r(somaC(comValor, (k) => c(k.valor_contratado))),
    contratosSemValor: contratos.length - comValor.length,
    somaParcelas: s.total,
    diferencaContratadoParcelas: r(somaC(comValor, (k) => c(k.valor_contratado)) - somaC(comValor, (k) => somaC(parcelasDoContrato(idx, k), (p) => c(p.valor)))),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// B — Indicadores comerciais
// ---------------------------------------------------------------------------------------------------------------------
export function indicadoresComerciais(dados, ym, hojeIso, idx = indexar(dados)) {
  const contratos = dados?.contratos ?? [];
  const parcelas = dados?.parcelas ?? [];
  const clientesComSaldo = [...idx.clientes.keys()].filter((id) => saldoCliente(idx, id, hojeIso).pendente > 0);
  const somaParc = somaC(parcelas, (p) => c(p.valor));
  const novos = contratos.filter((k) => ymDe(k.data_contrato) === ym);
  const divergentes = contratos.filter((k) => k.valor_contratado != null && somaC(parcelasDoContrato(idx, k), (p) => c(p.valor)) !== c(k.valor_contratado));
  const ativosNoMes = new Set(parcelas.filter((p) => ymDe(p.vencimento) === ym).map((p) => idx.empresas.get(p.empresa_id)?.contrato_id).filter(Boolean));
  const encerrando = contratos.filter((k) => {
    const ps = parcelasDoContrato(idx, k).filter((p) => p.vencimento);
    if (!ps.length) return false;
    const ult = ps.reduce((m, p) => (p.vencimento > m ? p.vencimento : m), "");
    return ult >= hojeIso && ult.slice(0, 7) <= deslocar(hojeIso.slice(0, 7), 2);
  });
  return {
    clientes: idx.clientes.size, clientesComSaldo: clientesComSaldo.length,
    contratos: contratos.length, empresas: idx.empresas.size, parcelas: parcelas.length,
    contratosAtivosNoMes: ativosNoMes.size,
    ticketMedioContrato: contratos.length ? r(Math.round(somaParc / contratos.length)) : 0,
    ticketMedioParcela: parcelas.length ? r(Math.round(somaParc / parcelas.length)) : 0,
    novosContratos: novos.length, novosContratosValor: r(somaC(novos, (k) => c(k.valor_contratado))),
    contratosDivergentes: divergentes.length, contratosEncerrando: encerrando.length,
  };
}
function deslocar(ym, d) {
  const [a, m] = ym.split("-").map(Number); const t = a * 12 + (m - 1) + d;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}
export function mesesEntre(de, ate) {
  const out = []; let m = de;
  for (let i = 0; m <= ate && i < 240; i++) { out.push(m); m = deslocar(m, 1); }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Despesas
// ---------------------------------------------------------------------------------------------------------------------
export const TIPOS_DESPESA = Object.freeze({ fixa: "Despesas fixas", administrativa: "Despesas administrativas" });
export const RECORRENCIAS = Object.freeze({ unica: "Única", mensal: "Mensal", trimestral: "Trimestral", semestral: "Semestral", anual: "Anual" });
export const ESTADOS_DESPESA = Object.freeze({
  paga: "Paga", parcial: "Paga em parte", paga_sem_valor: "Informada como paga (sem valor)", vencida: "Vencida",
  a_pagar: "A pagar", cancelada: "Cancelada",
});

/** Estado de uma despesa. "paga_sem_valor": situação diz PAGO mas ninguém informou quanto — não entra no caixa. */
export function estadoDespesa(d, hojeIso) {
  const previsto = c(d.valor_estimado);
  const pago = d.valor_pago == null ? 0 : c(d.valor_pago);
  if (d.cancelada_em) return { estado: "cancelada", previsto, pago, saldo: 0 };
  const saldo = Math.max(0, previsto - pago);
  if (d.valor_pago != null && saldo === 0) return { estado: "paga", previsto, pago, saldo };
  if (d.valor_pago == null && categoriaSituacao(d.situacao) === "pago") return { estado: "paga_sem_valor", previsto, pago, saldo: 0 };
  const venc = d.vencimento ?? null;
  const vencida = venc ? venc < hojeIso : false;
  if (pago > 0) return { estado: vencida ? "vencida" : "parcial", previsto, pago, saldo, parcial: true };
  return { estado: vencida ? "vencida" : "a_pagar", previsto, pago, saldo };
}

/**
 * Despesas de um tipo com filtros. filtros: { ym?, de?, ate?, categoria?, estado?, busca? }.
 * ym/de/ate filtram pela COMPETÊNCIA (mês de referência). categoria "__sem" = sem categoria.
 */
export function despesasFiltradas(dados, tipo, filtros = {}, hojeIso) {
  const termo = norm(filtros.busca);
  const linhas = (dados?.despesas ?? []).filter((d) => {
    if (tipo && (d.tipo ?? "fixa") !== tipo) return false;
    const ym = ymDe(d.mes);
    if (filtros.ym && ym !== filtros.ym) return false;
    if (filtros.de && ym < filtros.de) return false;
    if (filtros.ate && ym > filtros.ate) return false;
    if (filtros.categoria === "__sem" ? d.categoria : filtros.categoria && d.categoria !== filtros.categoria) return false;
    if (filtros.estado && estadoDespesa(d, hojeIso).estado !== filtros.estado) return false;
    if (termo && ![d.descricao, d.fornecedor, d.observacao, d.situacao].some((t) => norm(t).includes(termo))) return false;
    return true;
  });
  return { linhas, ...totaisDespesas(linhas, hojeIso) };
}

export function totaisDespesas(linhas, hojeIso) {
  const t = { previsto: 0, pago: 0, saldo: 0, vencido: 0, qtd: 0, qtdPagas: 0, qtdVencidas: 0, qtdCanceladas: 0, qtdSemCategoria: 0, qtdPagasSemValor: 0, canceladoPrevisto: 0 };
  for (const d of linhas) {
    const e = estadoDespesa(d, hojeIso);
    if (e.estado === "cancelada") { t.qtdCanceladas++; t.canceladoPrevisto += e.previsto; continue; }
    t.qtd++; t.previsto += e.previsto; t.pago += e.pago; t.saldo += e.saldo;
    if (e.estado === "paga" || e.estado === "paga_sem_valor") t.qtdPagas++;
    if (e.estado === "paga_sem_valor") t.qtdPagasSemValor++;
    if (e.estado === "vencida") { t.qtdVencidas++; t.vencido += e.saldo; }
    if (!d.categoria) t.qtdSemCategoria++;
  }
  return { ...t, previsto: r(t.previsto), pago: r(t.pago), saldo: r(t.saldo), vencido: r(t.vencido), canceladoPrevisto: r(t.canceladoPrevisto) };
}

/** Sugestão de categoria pela descrição — só SUGESTÃO; a equipe confirma. null = dúvida (fica pendente). */
const PALAVRAS = [
  ["tributos", /\b(DAS|SIMPLES|IMPOSTO|ISS|PIS|COFINS|IRPJ|CSLL|TRIBUT|DARF)\b/],
  ["pro_labore", /PRO.?LABORE/],
  ["encargos", /\b(INSS|FGTS|ENCARGO|GPS)\b/],
  ["pessoal", /\b(SALARIO|FOLHA|FUNCIONARI|COLABORADOR|VALE TRANSPORTE|VALE REFEICAO|BENEFICIO|FERIAS|13)\b/],
  ["contabilidade", /CONTAB|CONTADOR/],
  ["juridico", /JURIDIC|ADVOGAD|ADVOCACIA|CARTORIO/],
  ["tecnologia", /\b(SISTEMA|SOFTWARE|SAAS|HOSPEDAGEM|DOMINIO|SERVIDOR|INTERNET|GOOGLE|MICROSOFT|RENDER|SUPABASE|ASSINATURA|APP|TELEFONE|CELULAR)\b/],
  ["marketing", /MARKETING|TRAFEGO|ANUNCIO|PUBLICIDADE|META ADS|FACEBOOK|INSTAGRAM|DESIGN/],
  ["viagens", /VIAGEM|PASSAGEM|HOTEL|HOSPEDAGEM EM|UBER|COMBUSTIVEL|PEDAGIO|ESTACIONAMENTO/],
  ["alimentacao", /ALIMENTA|REFEICAO|LANCHE|RESTAURANTE|MERCADO/],
  ["aluguel", /ALUGUEL|CONDOMINIO|IPTU|COWORKING/],
  ["manutencao", /MANUTEN|REPARO|CONSERTO|LIMPEZA/],
  ["materiais", /MATERIA|PAPELARIA|ESCRITORIO|EQUIPAMENTO/],
  ["financeiras", /\b(JUROS|TARIFA|IOF|BANCO|EMPRESTIMO|FINANCIAMENTO|TAXA BANCARIA|MAQUININHA)\b/],
  ["prestadores", /PRESTADOR|CONSULTOR|FREELA|MENTOR|TERCEIR/],
];
export function sugerirCategoria(descricao) {
  const t = norm(descricao);
  if (!t) return null;
  const achadas = PALAVRAS.filter(([, re]) => re.test(t)).map(([k]) => k);
  return achadas.length === 1 ? achadas[0] : null;   // nenhuma ou mais de uma = dúvida
}

// ---------------------------------------------------------------------------------------------------------------------
// C — Resultado do período (um mês): competência × caixa, nunca misturados
// ---------------------------------------------------------------------------------------------------------------------
export function resultadoPeriodo(dados, ym, hojeIso) {
  const parcelas = dados?.parcelas ?? [];
  const desp = (dados?.despesas ?? []).filter((d) => !d.cancelada_em);
  const doMes = parcelas.filter((p) => ymDe(p.vencimento) === ym);
  const receitaPrevista = somaC(doMes, (p) => c(p.valor));
  const recebidoDoMes = somaC(doMes, (p) => estadoParcela(p, hojeIso).pago);
  // Caixa: pagamentos com data informada dentro do mês (qualquer vencimento).
  const pagasNoMes = parcelas.filter((p) => ymDe(p.data_pagamento) === ym);
  const recebidoCaixa = somaC(pagasNoMes, (p) => estadoParcela(p, hojeIso).pago);
  const pagasSemData = doMes.filter((p) => estadoParcela(p, hojeIso).pago > 0 && !p.data_pagamento);
  const dm = desp.filter((d) => ymDe(d.mes) === ym);
  const fixas = dm.filter((d) => (d.tipo ?? "fixa") === "fixa");
  const adm = dm.filter((d) => d.tipo === "administrativa");
  const fixasPrev = somaC(fixas, (d) => c(d.valor_estimado));
  const admPrev = somaC(adm, (d) => c(d.valor_estimado));
  const despPagasCompetencia = somaC(dm, (d) => c(d.valor_pago));
  const despCaixaL = desp.filter((d) => ymDe(d.data_pagamento) === ym);
  const despCaixa = somaC(despCaixaL, (d) => c(d.valor_pago));
  const despPagasSemData = dm.filter((d) => d.valor_pago != null && !d.data_pagamento).length;
  const resultadoProjetado = receitaPrevista - fixasPrev - admPrev;
  const resultadoCaixa = recebidoCaixa - despCaixa;
  return {
    receitaPrevista: r(receitaPrevista), recebidoDoMes: r(recebidoDoMes), recebidoCaixa: r(recebidoCaixa),
    parcelasPagasSemData: pagasSemData.length, valorPagoSemData: r(somaC(pagasSemData, (p) => estadoParcela(p, hojeIso).pago)),
    despesasFixas: r(fixasPrev), despesasAdministrativas: r(admPrev), despesasPrevistas: r(fixasPrev + admPrev),
    despesasPagasCompetencia: r(despPagasCompetencia), despesasPagasCaixa: r(despCaixa), despesasPagasSemData: despPagasSemData,
    resultadoProjetado: r(resultadoProjetado), margemProjetada: pct(resultadoProjetado, receitaPrevista),
    resultadoCaixa: r(resultadoCaixa), margemCaixa: pct(resultadoCaixa, recebidoCaixa),
    caixaIncompleto: pagasSemData.length > 0 || despPagasSemData > 0,
  };
}

/** Série mensal para os gráficos (n meses terminando em ym). */
export function serieMensal(dados, ym, n, hojeIso) {
  return mesesEntre(deslocar(ym, -(n - 1)), ym).map((m) => {
    const x = resultadoPeriodo(dados, m, hojeIso);
    return { ym: m, receita: x.receitaPrevista, recebido: x.recebidoDoMes, despesas: x.despesasPrevistas, resultado: x.resultadoProjetado };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// E — Central de atenção (cada item leva o destino do clique)
// ---------------------------------------------------------------------------------------------------------------------
export function centralAtencao(dados, ym, hojeIso, idx = indexar(dados)) {
  const itens = [];
  const ps = dados?.parcelas ?? [];
  const add = (chave, nivel, titulo, lista, valorF, destino, dica) => { if (lista.length) itens.push({ chave, nivel, titulo, qtd: lista.length, valor: valorF ? r(somaC(lista, valorF)) : null, destino, dica }); };
  const est = (p) => estadoParcela(p, hojeIso);
  add("vencidas_confirmadas", "alto", "Parcelas atrasadas (informado)", ps.filter((p) => est(p).estado === "vencido" && est(p).categoria === "atrasado"), (p) => est(p).pendente, { aba: "contratos", filtros: { estado: "vencido", categoria: "atrasado" } }, "Situação informada como atrasada e ainda não paga.");
  add("enviadas_vencidas", "medio", "Boletos enviados e vencidos", ps.filter((p) => est(p).estado === "vencido" && est(p).categoria === "enviado"), (p) => est(p).pendente, { aba: "contratos", filtros: { estado: "vencido", categoria: "enviado" } }, "Boleto enviado, vencimento passou, sem pagamento informado.");
  add("parciais", "medio", "Pagamentos parciais com saldo", ps.filter((p) => est(p).parcial), (p) => est(p).pendente, { aba: "contratos", filtros: { estado: "parcial" } });
  add("desconhecidas", "medio", "Vencidas sem situação informada", ps.filter((p) => est(p).estado === "desconhecido"), (p) => est(p).pendente, { aba: "contratos", filtros: { estado: "desconhecido" } }, "Não é inadimplência confirmada: falta a equipe informar a situação.");
  add("deduzidas", "baixo", "Datas de pagamento com ano deduzido", ps.filter((p) => p.data_pagamento_deduzida), null, { aba: "contratos", filtros: { categoria: "deduzida" } }, "Confirme ou corrija a data de cada uma.");
  const diverg = (dados?.contratos ?? []).filter((k) => k.valor_contratado != null && somaC(parcelasDoContrato(idx, k), (p) => c(p.valor)) !== c(k.valor_contratado));
  add("contratos_divergentes", "baixo", "Contratos: parcelas ≠ valor contratado", diverg, null, { aba: "contratos", filtros: { divergentes: "1" } });
  const desp = (dados?.despesas ?? []).filter((d) => !d.cancelada_em);
  add("desp_vencidas", "alto", "Despesas vencidas sem pagamento", desp.filter((d) => estadoDespesa(d, hojeIso).estado === "vencida"), (d) => estadoDespesa(d, hojeIso).saldo, { aba: "desp-fixa", filtros: { estado: "vencida" }, abaAlt: "desp-administrativa" });
  add("desp_sem_categoria", "baixo", "Despesas sem categoria gerencial", desp.filter((d) => !d.categoria), (d) => c(d.valor_estimado), { aba: "desp-fixa", filtros: { categoria: "__sem" }, abaAlt: "desp-administrativa" }, "Sem categoria, a despesa entra no DRE como “não classificada”.");
  add("desp_pagas_sem_valor", "baixo", "Despesas “pagas” sem valor informado", desp.filter((d) => estadoDespesa(d, hojeIso).estado === "paga_sem_valor"), (d) => c(d.valor_estimado), { aba: "desp-fixa", filtros: { estado: "paga_sem_valor" }, abaAlt: "desp-administrativa" }, "Ficam fora do caixa até o valor pago ser informado.");
  add("conferencias", "medio", "Pendências de conferência da importação", (dados?.conferencias ?? []).filter((x) => x.status === "pendente"), null, { aba: "mes" });
  const ordem = { alto: 0, medio: 1, baixo: 2 };
  return itens.sort((a, b) => ordem[a.nivel] - ordem[b.nivel] || (b.valor ?? 0) - (a.valor ?? 0));
}

// ---------------------------------------------------------------------------------------------------------------------
// D — DRE gerencial
// ---------------------------------------------------------------------------------------------------------------------
export const GRUPOS_DRE = Object.freeze({
  deducoes: "Deduções e tributos sobre a receita", custos: "Custos diretos", pessoal: "Despesas com pessoal",
  administrativas: "Despesas administrativas", comerciais: "Despesas comerciais", outras: "Outras despesas",
  sem_categoria: "Despesas não classificadas", financeiras: "Resultado financeiro",
});
export const MODOS_DRE = Object.freeze({
  projetado: "Projetado (competência)", realizado: "Realizado (competência)", caixa: "Caixa (data de pagamento)",
});

/** Intervalo de um período nomeado. tipo: mes | trimestre | semestre | ano | personalizado. */
export function periodo(tipo, ym, de = null, ate = null) {
  const [a, m] = ym.split("-").map(Number);
  const f = (ano, mes) => `${ano}-${String(mes).padStart(2, "0")}`;
  if (tipo === "trimestre") { const i = Math.floor((m - 1) / 3) * 3 + 1; return { de: f(a, i), ate: f(a, i + 2) }; }
  if (tipo === "semestre") { const i = m <= 6 ? 1 : 7; return { de: f(a, i), ate: f(a, i + 5) }; }
  if (tipo === "ano") return { de: f(a, 1), ate: f(a, 12) };
  if (tipo === "personalizado" && de && ate) return de <= ate ? { de, ate } : { de: ate, ate: de };
  return { de: ym, ate: ym };
}
/** Período imediatamente anterior, do mesmo tamanho (para a comparação). */
export function periodoAnterior({ de, ate }) {
  const n = mesesEntre(de, ate).length;
  return { de: deslocar(de, -n), ate: deslocar(de, -1) };
}

/**
 * DRE de um período. Devolve linhas na ordem de apresentação; cada linha tem valor (reais, despesas NEGATIVAS),
 * % da receita bruta e os itens de origem (para expandir). `avisos` diz quando o dado realizado é insuficiente.
 */
export function dre(dados, { de, ate, modo = "projetado" }, hojeIso, idx = indexar(dados)) {
  const dentro = (ym) => ym && ym >= de && ym <= ate;
  const catMap = new Map((dados?.categorias ?? []).map((k) => [k.chave, k]));
  const avisos = [];
  // Receita (a MESMA função que dá a base da análise vertical das despesas)
  const { itens: receitaItens, semData, semDataValor } = receitaDoPeriodo(dados, { de, ate, modo }, hojeIso, idx);
  if (modo === "caixa" && semData) avisos.push(`${semData} parcela(s) informadas como pagas sem data de pagamento (${fmt(semDataValor)}) ficaram FORA do caixa. Informe a data para entrarem.`);
  if (modo !== "caixa") avisos.push("Receita por competência usa o mês do VENCIMENTO da parcela (regra provisória, ainda não validada pela direção).");
  if (modo === "realizado") avisos.push("Realizado = parte já informada como paga das parcelas e das despesas da competência; sem conciliação bancária.");
  // Despesas
  const grupos = Object.fromEntries(Object.keys(GRUPOS_DRE).map((g) => [g, []]));
  let despSemData = 0;
  for (const d of dados?.despesas ?? []) {
    if (d.cancelada_em) continue;
    let v = 0;
    if (modo === "projetado") { if (dentro(ymDe(d.mes))) v = c(d.valor_estimado); }
    else if (modo === "realizado") { if (dentro(ymDe(d.mes))) v = c(d.valor_pago); }
    else if (dentro(ymDe(d.data_pagamento))) v = c(d.valor_pago);
    else if (d.valor_pago != null && !d.data_pagamento && dentro(ymDe(d.mes))) despSemData++;
    if (!v) continue;
    const g = d.categoria ? (catMap.get(d.categoria)?.grupo_dre ?? "outras") : "sem_categoria";
    grupos[g].push({ rotulo: `${d.descricao}${d.categoria ? ` · ${catMap.get(d.categoria)?.rotulo ?? d.categoria}` : ""} · ${d.tipo === "administrativa" ? "administrativa" : "fixa"}`, data: modo === "caixa" ? d.data_pagamento : d.mes, valor: -v, ref: { entidade: "despesa", id: d.id } });
  }
  if (modo === "caixa" && despSemData) avisos.push(`${despSemData} despesa(s) com valor pago mas sem data de pagamento ficaram FORA do caixa.`);
  // Meses do período com receita mas SEM nenhuma despesa cadastrada: o resultado fica superestimado — avisar.
  const mesesComDespesa = new Set((dados?.despesas ?? []).filter((d) => !d.cancelada_em).map((d) => ymDe(d.mes)));
  const mesesComReceita = new Set(receitaItens.map((x) => ymDe(x.data)));
  const semDespesa = mesesEntre(de, ate).filter((m) => mesesComReceita.has(m) && !mesesComDespesa.has(m));
  if (semDespesa.length) avisos.push(`${semDespesa.length} mês(es) do período têm receita mas nenhuma despesa cadastrada (${semDespesa.slice(0, 6).map((m) => `${m.slice(5, 7)}/${m.slice(0, 4)}`).join(", ")}${semDespesa.length > 6 ? "…" : ""}): o resultado desses meses está superestimado.`);
  const semCat = grupos.sem_categoria.length;
  if (semCat) avisos.push(`${semCat} despesa(s) sem categoria entram em “Despesas não classificadas”.`);

  const tot = (l) => somaC(l, (x) => x.valor);
  const receita = tot(receitaItens);
  const linhas = [];
  const linha = (chave, rotulo, valor, { itens = null, tipo = "conta", nivel = 0 } = {}) => linhas.push({ chave, rotulo, valor: r(valor), pct: pct2(valor, receita), itens: itens?.map((x) => ({ ...x, valor: r(x.valor) })) ?? null, tipo, nivel });
  const g = (k) => tot(grupos[k]);
  linha("receita_bruta", "Receita bruta", receita, { itens: receitaItens });
  linha("deducoes", `(−) ${GRUPOS_DRE.deducoes}`, g("deducoes"), { itens: grupos.deducoes, nivel: 1 });
  const liquida = receita + g("deducoes");
  linha("receita_liquida", "= Receita líquida", liquida, { tipo: "total" });
  linha("custos", `(−) ${GRUPOS_DRE.custos}`, g("custos"), { itens: grupos.custos, nivel: 1 });
  const bruto = liquida + g("custos");
  linha("lucro_bruto", "= Lucro bruto", bruto, { tipo: "total" });
  for (const k of ["pessoal", "administrativas", "comerciais", "outras", "sem_categoria"]) linha(k, `(−) ${GRUPOS_DRE[k]}`, g(k), { itens: grupos[k], nivel: 1 });
  const operacional = bruto + g("pessoal") + g("administrativas") + g("comerciais") + g("outras") + g("sem_categoria");
  linha("resultado_operacional", "= Resultado operacional", operacional, { tipo: "total" });
  linha("financeiras", `(±) ${GRUPOS_DRE.financeiras}`, g("financeiras"), { itens: grupos.financeiras, nivel: 1 });
  const gerencial = operacional + g("financeiras");
  linha("resultado_gerencial", "= Resultado gerencial", gerencial, { tipo: "resultado" });
  const despesasTotal = Object.keys(grupos).reduce((s, k) => s + g(k), 0);
  return {
    de, ate, modo, linhas, avisos, mesesSemDespesa: semDespesa,
    margens: { bruta: pct2(bruto, receita), operacional: pct2(operacional, receita), gerencial: pct2(gerencial, receita) },
    receita: r(receita), despesas: r(-despesasTotal), resultado: r(gerencial),
    qtdDespesas: Object.values(grupos).reduce((s, l) => s + l.length, 0),
    insuficiente: modo !== "projetado" && receita === 0 && despesasTotal === 0,
  };
}
const fmt = (cent) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cent / 100);

/** Comparação linha a linha de dois DREs (atual × anterior, ou projetado × realizado). */
export function compararDre(a, b) {
  const mb = new Map(b.linhas.map((l) => [l.chave, l]));
  return a.linhas.map((l) => {
    const o = mb.get(l.chave)?.valor ?? 0;
    const dif = Math.round((l.valor - o) * 100) / 100;
    return { chave: l.chave, rotulo: l.rotulo, tipo: l.tipo, nivel: l.nivel, a: l.valor, b: o, diferenca: dif, variacao: o ? Math.round((dif / Math.abs(o)) * 1000) / 10 : null };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// ANÁLISE VERTICAL — base única de faturamento bruto para Visão Geral, Despesas Fixas, Despesas Administrativas e DRE
// ---------------------------------------------------------------------------------------------------------------------
/**
 * Receita do período, item a item, pela mesma regra do DRE. modo: projetado | realizado | caixa.
 * Valores em CENTAVOS. Nunca usa a soma histórica dos contratos nem troca faturamento por recebido.
 */
export function receitaDoPeriodo(dados, { de, ate, modo = "projetado" }, hojeIso, idx = indexar(dados)) {
  const dentro = (ym) => ym && ym >= de && ym <= ate;
  const itens = [];
  let semData = 0; let semDataValor = 0;
  for (const p of dados?.parcelas ?? []) {
    const e = estadoParcela(p, hojeIso);
    let v = 0;
    if (modo === "projetado") { if (dentro(ymDe(p.vencimento))) v = e.valor; }
    else if (modo === "realizado") { if (dentro(ymDe(p.vencimento))) v = Math.min(e.pago, e.valor); }
    else if (dentro(ymDe(p.data_pagamento))) v = e.pago;
    else if (e.pago > 0 && !p.data_pagamento && dentro(ymDe(p.vencimento))) { semData++; semDataValor += e.pago; }
    if (v) {
      const emp = idx.empresas.get(p.empresa_id); const k = emp && idx.contratos.get(emp.contrato_id); const cli = k && idx.clientes.get(k.cliente_id);
      itens.push({ rotulo: `${cli?.nome ?? "—"} · ${emp?.razao_social ?? "—"} · parcela ${p.numero ?? "—"}/${p.total ?? "—"}`, data: modo === "caixa" ? p.data_pagamento : p.vencimento, valor: v, ref: { entidade: "parcela", id: p.id } });
    }
  }
  return { itens, total: somaC(itens, (x) => x.valor), semData, semDataValor };
}

export const PERSPECTIVAS = Object.freeze({
  projetado: { rotulo: "Projetado (competência)", base: "faturamento bruto previsto", despesa: "despesa prevista" },
  realizado: { rotulo: "Realizado (competência)", base: "faturamento bruto realizado", despesa: "despesa paga informada" },
});
const mesCurto = (ym) => `${ym.slice(5, 7)}/${ym.slice(0, 4)}`;
const rotPeriodo = ({ de, ate }) => (de === ate ? mesCurto(de) : `${mesCurto(de)} a ${mesCurto(ate)}`);

/** Base de faturamento bruto de um período numa perspectiva (projetado | realizado), com rótulo e explicação. */
export function baseFaturamento(dados, { de, ate, perspectiva = "projetado" }, hojeIso, idx = indexar(dados)) {
  const p = PERSPECTIVAS[perspectiva] ? perspectiva : "projetado";
  const rec = receitaDoPeriodo(dados, { de, ate, modo: p }, hojeIso, idx);
  const disponivel = rec.total > 0;
  return {
    perspectiva: p, de, ate, cent: rec.total, valor: r(rec.total), disponivel,
    rotulo: `${p === "projetado" ? "Faturamento bruto previsto" : "Faturamento bruto realizado"} · ${rotPeriodo({ de, ate })}`,
    regra: p === "projetado"
      ? "Mesma base do DRE projetado: parcelas com vencimento no período (competência = vencimento, regra provisória)."
      : "Mesma base do DRE realizado: parte já informada como paga das parcelas com vencimento no período.",
    motivo: disponivel ? null : p === "projetado"
      ? `Sem faturamento bruto previsto em ${rotPeriodo({ de, ate })} (nenhuma parcela vence no período) — percentual indisponível.`
      : `Nenhuma parcela de ${rotPeriodo({ de, ate })} foi informada como paga ainda — percentual realizado indisponível.`,
  };
}

/** Valor da despesa na perspectiva, em centavos: projetado = previsto; realizado = pago informado (como no DRE). */
export const valorNaPerspectiva = (d, perspectiva) => (d.cancelada_em ? 0 : perspectiva === "realizado" ? c(d.valor_pago) : c(d.valor_estimado));

/** Período das despesas conforme o filtro de competência (mes | intervalo | todos). */
export function periodoDespesas(escopo, ym, { de = "", ate = "" } = {}, despesas = []) {
  if (escopo === "intervalo" && de && ate) return de <= ate ? { de, ate } : { de: ate, ate: de };
  if (escopo === "intervalo" && (de || ate)) return { de: de || ate, ate: ate || de };
  if (escopo === "todos") {
    const ms = despesas.filter((d) => !d.cancelada_em && d.mes).map((d) => ymDe(d.mes)).sort();
    return ms.length ? { de: ms[0], ate: ms[ms.length - 1] } : { de: ym, ate: ym };
  }
  return { de: ym, ate: ym };
}

/**
 * Análise vertical das despesas de um período. `linhas` = despesas já filtradas da tela (tabela); o consolidado
 * (fixas × administrativas × total) usa TODAS as despesas do período, cada uma uma única vez (por id).
 * Percentuais sempre sobre a base da perspectiva; o pago em "projetado" é identificado como "% da receita prevista".
 */
export function analiseVertical(dados, { de, ate, perspectiva = "projetado", linhas = null }, hojeIso, idx = indexar(dados)) {
  const base = baseFaturamento(dados, { de, ate, perspectiva }, hojeIso, idx);
  const P = (v) => pct2(v, base.cent);
  const dentro = (d) => { const m = ymDe(d.mes); return m && m >= de && m <= ate; };
  const catMap = new Map((dados?.categorias ?? []).map((k) => [k.chave, k]));
  const vivas = (l) => [...new Map(l.filter((d) => !d.cancelada_em).map((d) => [d.id, d])).values()];
  const daTela = vivas(linhas ?? (dados?.despesas ?? []).filter(dentro));
  const item = (d) => {
    const e = estadoDespesa(d, hojeIso);
    const valor = valorNaPerspectiva(d, base.perspectiva);
    return { id: d.id, descricao: d.descricao, tipo: d.tipo ?? "fixa", categoria: d.categoria ?? null, rotuloCategoria: d.categoria ? (catMap.get(d.categoria)?.rotulo ?? d.categoria) : "Sem categoria",
      valor: r(valor), previsto: r(e.previsto), pago: r(e.pago), saldo: r(e.saldo), pct: P(valor), pctPrevisto: P(e.previsto), pctPago: P(e.pago), pctSaldo: P(e.saldo) };
  };
  const itens = daTela.map(item);
  const por = new Map(itens.map((x) => [x.id, x]));
  const t = totaisDespesas(daTela, hojeIso);
  const tc = { previsto: c(t.previsto), pago: c(t.pago), saldo: c(t.saldo), vencido: c(t.vencido) };
  const valorTela = somaC(daTela, (d) => valorNaPerspectiva(d, base.perspectiva));
  const cats = new Map();
  for (const x of itens) { const k = x.categoria ?? "__sem"; const a = cats.get(k) ?? { chave: k, rotulo: x.rotuloCategoria, cent: 0, qtd: 0 }; a.cent += c(x.valor); a.qtd++; cats.set(k, a); }
  const doPeriodo = vivas((dados?.despesas ?? []).filter(dentro));
  const somaTipo = (tp) => somaC(doPeriodo.filter((d) => (tp ? (d.tipo ?? "fixa") === tp : true)), (d) => valorNaPerspectiva(d, base.perspectiva));
  const fx = somaTipo("fixa"); const ad = somaTipo("administrativa"); const tot = fx + ad;
  return {
    base, perspectiva: base.perspectiva, de, ate,
    itens, pctDe: (id) => por.get(id)?.pct ?? null,
    totais: {
      valor: r(valorTela), pct: P(valorTela),
      previsto: t.previsto, pctPrevisto: P(tc.previsto), pago: t.pago, pctPago: P(tc.pago), saldo: t.saldo, pctSaldo: P(tc.saldo),
      vencido: t.vencido, pctVencido: P(tc.vencido), qtd: t.qtd, qtdVencidas: t.qtdVencidas,
    },
    ranking: [...itens].sort((a, b) => b.valor - a.valor || String(a.descricao).localeCompare(String(b.descricao))),
    porCategoria: [...cats.values()].map((a) => ({ chave: a.chave, rotulo: a.rotulo, qtd: a.qtd, valor: r(a.cent), pct: P(a.cent), participacao: valorTela > 0 ? pct2(a.cent, valorTela) : null })).sort((a, b) => b.valor - a.valor),
    consolidado: { fixas: { valor: r(fx), pct: P(fx) }, administrativas: { valor: r(ad), pct: P(ad) }, total: { valor: r(tot), pct: P(tot), qtd: doPeriodo.length } },
  };
}

/** Ordena as linhas da tabela de despesas. chave: padrao | valor | pct | vencimento | descricao; dir: asc | desc. */
export function ordenarDespesas(linhas, chave = "padrao", dir = "desc", pctDe = () => null) {
  const s = dir === "asc" ? 1 : -1;
  const nulo = (v) => v == null;
  const cmp = {
    valor: (a, b) => s * (c(a.valor_estimado) - c(b.valor_estimado)),
    pct: (a, b) => { const x = pctDe(a.id), y = pctDe(b.id); if (nulo(x) || nulo(y)) return nulo(x) - nulo(y); return s * (x - y); },
    vencimento: (a, b) => { if (!a.vencimento || !b.vencimento) return !a.vencimento - !b.vencimento; return s * String(a.vencimento).localeCompare(String(b.vencimento)); },
    descricao: (a, b) => s * String(a.descricao ?? "").localeCompare(String(b.descricao ?? ""), "pt-BR"),
  }[chave];
  const padrao = (a, b) => String(a.mes).localeCompare(String(b.mes)) || !!a.cancelada_em - !!b.cancelada_em || String(a.created_at).localeCompare(String(b.created_at));
  return [...linhas].sort((a, b) => (cmp ? cmp(a, b) : 0) || padrao(a, b));
}
