// Núcleo Mentorados 2.0 — exportação do Histórico Financeiro em Excel (.xlsx).
// Construtor PURO: recebe o perfil já carregado e devolve as abas como matrizes (testável sem I/O).
// Regras: ausência de dado fica em BRANCO (nunca vira zero); percentuais são ponderados (Σ/Σ); só registros NÃO privados.
import XLSX from "xlsx";
import * as calc from "./calc.js";

const COLS_REAIS = ["valorVendas", "taxasComissoes", "servicosPromocoes", "taxasEntregadores"];
const NOME_FONTE = { importacao: "Planilha importada", dashboard_ifood: "Dashboard iFood" };

const r = (c) => (c == null ? null : c / 100);
const p = (v) => (v == null ? null : Number((v / 100).toFixed(6))); // % com 4 casas -> fração (formato % da planilha)
const fonteDoMes = (m) => NOME_FONTE[m?.fontes?.financeiro ?? m?.fonte] ?? "Sem dado";
const rotuloModelo = (v) => calc.ROTULO_MODELO[v] ?? v ?? "";

/** Normaliza o intervalo pedido ao que a série cobre; sem pedido, usa a série inteira. */
export function intervaloDoHistorico(serie, { inicio, fim } = {}) {
  const meses = serie.map((m) => m.mes).sort();
  if (!meses.length) return null;
  const i = inicio ? calc.ymDe(inicio) : meses[0];
  const f = fim ? calc.ymDe(fim) : meses[meses.length - 1];
  if (i > f) return null;
  return { inicio: i, fim: f };
}

export function montarAbasHistorico(perfil, { agrupamento = "mes", visao = "calendario", inicio, fim } = {}) {
  const tipo = calc.AGRUPAMENTOS[agrupamento] ? agrupamento : "mes";
  const iv = intervaloDoHistorico(perfil.serie ?? [], { inicio, fim });
  if (!iv) return null;
  // Mês em andamento (ainda aberto): só aparece no agrupamento por mês e na aba Mensal; fica fora de totais e agrupamentos maiores.
  const corrente = perfil.analise?.mesCorrente ? calc.ymDe(perfil.analise.mesCorrente) : null;
  const fechado = corrente ? calc.somarMeses(corrente, -1) : null;
  const ivTotal = fechado && iv.fim > fechado ? { inicio: iv.inicio, fim: fechado } : iv;
  if (ivTotal.inicio > ivTotal.fim) return null;
  const per = perfil.analise?.periodos;
  const total = calc.resumoAgregado(calc.agregar(perfil.serie, ivTotal.inicio, ivTotal.fim));
  const ciclos = visao === "ciclo" && per?.antes ? [per.antes, ...per.ciclos] : null;
  const grupos = ciclos
    // Ciclos recortados ao período pedido (e ao último mês fechado): o total do Excel sempre fecha com a soma dos grupos.
    ? ciclos.map((c) => {
      const i = c.inicio < ivTotal.inicio ? ivTotal.inicio : c.inicio, f = c.fim > ivTotal.fim ? ivTotal.fim : c.fim;
      return i > f ? null : { rotulo: c.rotulo, parcial: !!c.parcial || i !== c.inicio || f !== c.fim, agregado: calc.resumoAgregado(calc.agregar(perfil.serie, i, f)) };
    }).filter(Boolean)
    : calc.agruparSerie(perfil.serie, { ...(tipo === "mes" ? iv : ivTotal), tipo });
  

  const cab = ["Período", "Meses", "Cobertura", "Vendas no iFood (R$)", "Média mensal de vendas (R$)", "Taxas e comissões (R$)", "Serviços e promoções (R$)", "Taxas dos entregadores (R$)",
    "Taxas e comissões / vendas", "Serviços e promoções / vendas", "Taxas + serviços / vendas", "Entregadores / vendas", "Pedidos", "Ticket médio (R$)", "Novos clientes"];
  const linhaResumo = (rotulo, a, extra = "") => {
    const t = a.totais;
    const cob = t.valorVendas.completo ? "completa" : `${t.valorVendas.mesesComDado}/${t.valorVendas.mesesEsperados} meses`;
    return [rotulo + extra, a.mesesEsperados, cob, r(t.valorVendas.total), r(a.mediaMensalVendas), r(t.taxasComissoes.total), r(t.servicosPromocoes.total), r(t.taxasEntregadores.total),
      p(a.percentuais.taxasComissoes.pct), p(a.percentuais.servicosPromocoes.pct), p(a.percentuais.taxasMaisServicos.pct), p(a.percentuais.taxasEntregadores.pct),
      t.qtdPedidos.total, r(a.ticketMedio.valor), t.novosClientes.total];
  };
  const resumo = [
    ["Histórico financeiro — " + (perfil.empresa?.nome ?? "")],
    [`Período: ${calc.rotuloIntervalo(iv.inicio, iv.fim)}${ivTotal.fim !== iv.fim ? ` (total até ${calc.rotuloMes(ivTotal.fim)}; ${calc.rotuloMes(iv.fim)} está em andamento e fica fora de totais e agrupamentos maiores)` : ""} · ${ciclos ? "visão: ciclos da mentoria" : `agrupamento: ${calc.AGRUPAMENTOS[tipo]}`}`],
    ["Vendas no iFood não são o faturamento total da empresa. Campo em branco = informação não disponível (não é zero)."],
    [],
    cab,
    ...grupos.map((g) => linhaResumo(g.rotulo, g.agregado, g.parcial ? " (parcial)" : "")),
    linhaResumo("Total do período", total),
  ];

  const porMes = new Map(perfil.serie.map((m) => [m.mes, m]));
  const mensalCab = ["Mês", "Fonte", "Vendas no iFood (R$)", "Taxas e comissões (R$)", "Serviços e promoções (R$)", "Taxas dos entregadores (R$)", "Taxas e comissões / vendas", "Serviços e promoções / vendas", "Taxas + serviços / vendas", "Entregadores / vendas", "Pedidos", "Ticket médio (R$)", "Novos clientes"];
  const mensal = [mensalCab, ...calc.listaMeses(iv.inicio, iv.fim).map((ym) => {
    const m = porMes.get(ym);
    return [calc.rotuloMes(ym), corrente && ym >= corrente ? `${fonteDoMes(m)} (mês em andamento)` : m ? fonteDoMes(m) : "Sem dado", ...COLS_REAIS.map((c) => r(calc.valorDoMes(m, c))),
      p(calc.valorDoMes(m, "pctTaxasComissoes")), p(calc.valorDoMes(m, "pctServicosPromocoes")), p(calc.valorDoMes(m, "pctTaxasMaisServicos")), p(calc.valorDoMes(m, "pctTaxasEntregadores")),
      calc.valorDoMes(m, "qtdPedidos"), r(calc.valorDoMes(m, "ticketMedio")), calc.valorDoMes(m, "novosClientes")];
  })];

  const fontes = calc.fontesDoIntervalo(perfil.serie, iv.inicio, iv.fim);
  const fontesFormulas = [
    ["Fontes dos números"],
    ["Planilha importada (meses)", fontes.importacao], ["Dashboard iFood (meses)", fontes.dashboard_ifood], ["Sem dado (meses)", fontes.semDado],
    ["Fonte preferencial da empresa", NOME_FONTE[perfil.fontes?.preferencial] ?? perfil.fontes?.preferencial ?? ""],
    ...(perfil.divergencias?.some((d) => d.mes >= iv.inicio && d.mes <= iv.fim) ? [[], ["Divergências entre fontes"], ...perfil.divergencias.filter((d) => d.mes >= iv.inicio && d.mes <= iv.fim).map((d) => [calc.rotuloMes(d.mes), d.rotulo, `usado: ${NOME_FONTE[d.usado.fonte] ?? d.usado.fonte} = ${d.tipo === "reais" ? r(d.usado.valor) : d.usado.valor} · descartado: ${NOME_FONTE[d.descartado.fonte] ?? d.descartado.fonte} = ${d.tipo === "reais" ? r(d.descartado.valor) : d.descartado.valor}${d.resolvidaPor ? " · resolvida por escolha do administrador" : ""}`])] : []),
    [],
    ["Fórmulas"],
    ...Object.entries(calc.FORMULAS).map(([k, f]) => [calc.METRICAS[k]?.rotulo ?? (k === "mediaMensalVendas" ? "Média mensal de vendas" : k), f]),
    ["Percentuais", "Sempre ponderados (soma ÷ soma). Variação em % compara valores; variação de proporção é em pontos percentuais (p.p.)."],
  ];

  const part = perfil.participante ?? {};
  const marcos = [["Data", "Tipo", "Descrição"]];
  if (part.data_entrada) marcos.push([part.data_entrada, "Entrada na mentoria", ""]);
  if (part.data_renovacao) marcos.push([part.data_renovacao, "Renovação prevista", ""]);
  for (const m of perfil.analise?.mudancas ?? []) marcos.push([m.mes, "Mudança de modelo", m.texto ?? `${rotuloModelo(m.de)} → ${rotuloModelo(m.para)}`]);
  for (const g of perfil.registros ?? []) {
    if (g.privado) continue; // anotação privada do mentor nunca sai em exportação
    marcos.push([g.data_registro ?? g.data, g.tipo, [g.titulo, g.descricao].filter(Boolean).join(" — ")]);
  }
  marcos.splice(1, marcos.length - 1, ...marcos.slice(1).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));

  return { resumo, mensal, fontesFormulas, marcos, intervalo: iv, agrupamento: tipo };
}

/** Monta o .xlsx (Buffer). Percentuais viram formato % e valores em reais, formato monetário. */
export function gerarXlsxHistorico(perfil, opcoes) {
  const abas = montarAbasHistorico(perfil, opcoes);
  if (!abas) return null;
  const wb = XLSX.utils.book_new();
  const add = (nome, matriz, larguras, fmt) => {
    const ws = XLSX.utils.aoa_to_sheet(matriz);
    ws["!cols"] = larguras.map((w) => ({ wch: w }));
    if (fmt) {
      const ref = XLSX.utils.decode_range(ws["!ref"]);
      for (let L = fmt.desde; L <= ref.e.r; L++) for (let C = 0; C <= ref.e.c; C++) {
        const cel = ws[XLSX.utils.encode_cell({ r: L, c: C })];
        if (cel && cel.t === "n" && fmt.colunas[C]) cel.z = fmt.colunas[C];
      }
    }
    XLSX.utils.book_append_sheet(wb, ws, nome);
  };
  const BRL = '#,##0.00', PCT = '0.00%';
  add("Resumo por período", abas.resumo, [26, 7, 14, 18, 18, 16, 16, 16, 14, 14, 14, 14, 10, 14, 12],
    { desde: 5, colunas: { 3: BRL, 4: BRL, 5: BRL, 6: BRL, 7: BRL, 8: PCT, 9: PCT, 10: PCT, 11: PCT, 13: BRL } });
  add("Mensal", abas.mensal, [10, 18, 18, 16, 16, 16, 14, 14, 14, 14, 9, 14, 12],
    { desde: 1, colunas: { 2: BRL, 3: BRL, 4: BRL, 5: BRL, 6: PCT, 7: PCT, 8: PCT, 9: PCT, 11: BRL } });
  add("Fontes e fórmulas", abas.fontesFormulas, [36, 110]);
  add("Marcos", abas.marcos, [12, 22, 90]);
  return { buffer: XLSX.write(wb, { type: "buffer", bookType: "xlsx" }), abas };
}
