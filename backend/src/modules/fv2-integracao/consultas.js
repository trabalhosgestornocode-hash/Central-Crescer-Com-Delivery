// CONSULTAS do Financeiro v2 expostas pela plataforma (Execução 10) — SOMENTE LEITURA nesta fase.
// Cada consulta recebe o núcleo, o contexto verificado e os parâmetros da URL; os contratos do núcleo validam os filtros
// (campo desconhecido, data e competência inválidas, tamanho de página). Escritas, documentos (arquivos), concessões,
// homologação e reabertura NÃO estão aqui: só entram quando as dependências (cofre com antimalware, MFA comprovado em
// login real, matriz aprovada) estiverem comprovadas.

import { centavos } from "./escritas.js"; // mesma leitura de "1.234,56" da ação de registro (a prévia e o registro não podem divergir)
import { comRecursos, exigirCentralInteligente } from "./recursosConciliacao.js";
import { complementarSaipos, resumirFormasSaipos } from "../financeiro-v2/aplicacao/analiseFontes.js";
import { comAnaliseHorizontal, comEscalaDoGrafico, mesesAte } from "../financeiro-v2/dominio/evolucao.js";
import { resumoExecutivo } from "../financeiro-v2/dominio/resumoExecutivo.js";
import { deducoesIfoodPorLoja } from "../financeiro-v2/dominio/deducoesCanais.js";
import { CONSULTAS_DESPESAS_COMPARTILHADAS } from "./despesasCompartilhadasHttp.js";
import { CONSULTAS_INTEREMPRESAS } from "./interempresasHttp.js";
import { CONSULTAS_COLABORADORES, folhaNoCalendario } from "./colaboradoresHttp.js";
import { despesasCompartilhadasLigadas } from "./chaveDespesasCompartilhadas.js";

const INDICADORES = new Set(["FATURAMENTO_BRUTO_PROPRIO", "FATURAMENTO_LIQUIDO_GERENCIAL", "DEDUCOES_COMERCIAIS", "RECEITA_LIQUIDA_COMERCIAL", "CUSTOS_OPERACIONAIS", "RESULTADO_APOS_CUSTOS", "DESPESAS_OPERACIONAIS", "RESULTADO_FINANCEIRO", "DEMAIS_EFEITOS_GERENCIAIS", "RESULTADO_GERENCIAL"]);
const NUMERO = /^\d{1,9}$/;
const NENHUM = "00000000-0000-4000-8000-000000000000";

/** Parâmetros de texto → filtro do núcleo: só os campos permitidos, vazios fora, números convertidos. */
export function filtro(params, campos, numeros = []) {
  return Object.fromEntries(campos.filter((k) => typeof params[k] === "string" && params[k] !== "").map((k) => [k, numeros.includes(k) && NUMERO.test(params[k]) ? Number(params[k]) : params[k]]));
}
const PAGINA = ["pagina", "tamanho"];
const VENDAS = ["competencia", "inicio", "fim", "canal", "forma", "processador", "situacao", "valorMinimoCentavos", "valorMaximoCentavos", "identificador", "pagina", "tamanho"];
const VENDAS_N = ["pagina", "tamanho", "valorMinimoCentavos", "valorMaximoCentavos"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidOu = (v) => (typeof v === "string" && UUID.test(v) ? v.toLowerCase() : NENHUM);
const id = (p) => uuidOu(p.id);
const competencia = (p) => ({ competencia: typeof p.competencia === "string" ? p.competencia : "" });

/** caminho → (núcleo, contexto, parâmetros) → resultado */
/** doc 37: relatórios aceitos na importação pela plataforma (rótulo para a tela). */
const RELATORIOS_DA_PLATAFORMA = Object.freeze([
  { tipoRelatorio: "SAIPOS_DESEMPENHO_POR_ATENDENTE", nome: "SAIPOS — Canais de venda (desempenho por atendente, XLSX)" },
  { tipoRelatorio: "UNICRED_EXTRATO", nome: "Unicred — Extrato (PDF)" },
  { tipoRelatorio: "STONE_VENDAS", nome: "Stone — Vendas (XLSX)" },
  { tipoRelatorio: "SAIPOS_VENDAS", nome: "SAIPOS — Vendas por período (XLSX, por pedido: Presencial e Anota Aí)" },
  { tipoRelatorio: "SAIPOS_FORMAS_PAGAMENTO", nome: "SAIPOS — Formas de pagamento (XLSX)" },
  { tipoRelatorio: "SAIPOS_FATURAMENTO_POR_DIA", nome: "SAIPOS — Faturamento por dia (PDF)" },
  { tipoRelatorio: "SAIPOS_MOVIMENTOS_CAIXA", nome: "SAIPOS — Movimentações de Frente de Caixa (XLSX do Financeiro)" },
]);

/** Só para exibir: acrescenta o NOME do fornecedor às contas a pagar da composição (a apuração em si não muda). */
async function comFornecedores(n, c, resultado) {
  const nomes = new Map((await n.consultarRegistros(c, { tipo: "CONTRAPARTE" })).map((x) => [x.id, x.nome]));
  const ajustes = new Map((await n.consultarRegistros(c, { tipo: "AJUSTE" })).map((x) => [x.id, x]));
  const obrig = new Map((await n.consultarRegistros(c, { tipo: "OBRIGACAO" })).map((x) => [x.id, x]));
  // Ajuste de valor de uma conta a pagar entra na linha da própria conta (uma linha por pessoa); o total do grupo não muda.
  const fundirAjustes = (lista) => {
    const dono = new Map();
    for (const f of lista) for (const o of f.detalhe?.obrigacoes ?? []) dono.set(o.obrigacaoId, f);
    return lista.filter((f) => {
      if (f.origem?.tipo !== "AJUSTE") return true;
      const aj = ajustes.get(f.origem.id);
      const alvo = dono.get(aj?.alvoId);
      if (!alvo || typeof aj.valorCentavos !== "number") return true;
      alvo.valorCentavos += f.valorCentavos;
      if (typeof alvo.percentualDoBruto === "number" && typeof f.percentualDoBruto === "number") alvo.percentualDoBruto += f.percentualDoBruto;
      for (const o of alvo.detalhe.obrigacoes) if (o.obrigacaoId === aj.alvoId) o.valorReconhecidoCentavos += aj.valorCentavos;
      return false;
    });
  };
  const nomear = (no) => {
    if (Array.isArray(no)) { no.forEach(nomear); return; }
    if (!no || typeof no !== "object") return;
    if (Array.isArray(no.filhos)) no.filhos = fundirAjustes(no.filhos);
    if (no.origem?.tipo === "AJUSTE" && typeof no.nome === "string" && !no.nome.includes("·")) {
      const f = nomes.get(obrig.get(ajustes.get(no.origem.id)?.alvoId)?.contraparteId);
      if (f) no.nome = `${f} · ajuste de valor · ${no.nome}`;
    }
    for (const o of no.detalhe?.obrigacoes ?? []) {
      if (o.contraparteId && nomes.has(o.contraparteId)) o.fornecedor = nomes.get(o.contraparteId);
      const juros = [...ajustes.values()].filter((a) => a.alvoId === o.obrigacaoId && /^Juros\/multa/.test(a.motivo ?? "")).reduce((t, a) => t + (a.valorCentavos ?? 0), 0);
      if (juros) o.jurosCentavos = juros;
    }
    Object.values(no).forEach(nomear);
  };
  nomear(resultado);
  return resultado;
}
/** Resumo do Caixa Físico do período (sem dias nem listas): o que foi declarado, conferido, depositado e o que está pendente. */
async function resumoDoCaixaFisico(n, c, periodoInicio, periodoFim) {
  if (typeof n.consultarCaixaFisico !== "function") return null;
  return n.consultarCaixaFisico(c, { periodoInicio, periodoFim }).then((cf) => ({
    periodo: { inicio: periodoInicio, fim: periodoFim }, cofre: cf.cofre, sangriasPendentes: cf.sangriasPendentes, contagem: cf.contagem ?? null,
    emTransito: (cf.movimentos ?? []).filter((m) => m.situacao === "EM_TRANSITO").length,
    fundoFixoConfigurado: Boolean((cf.fundosFixos?.vigentes ?? []).length || Number.isInteger(cf.fundosFixos?.legadoCentavos)),
  })).catch(() => null);
}
export const CONSULTAS = Object.freeze({
  // 06/12 (0039): despesas compartilhadas entre empresas do grupo (unidade da sessão).
  ...CONSULTAS_DESPESAS_COMPARTILHADAS,
  ...CONSULTAS_INTEREMPRESAS,
  // 07/12 (0040): Colaboradores — só com FV2_COLABORADORES=1.
  ...CONSULTAS_COLABORADORES,
  "/visao-geral": async (n, c, p) => {
    const vg = await n.apurarVisaoGeral(c, competencia(p));
    const situacao = await n.consultarCompetencia(c, competencia(p));
    // Sangrias do PDV (SWF) por destino: só em unidade com SWF; em qualquer outra (ou falha) o painel some, a Visão Geral abre igual.
    const [ano, mes] = competencia(p).competencia.split("-").map(Number);
    const fimDoMes = `${ano}-${String(mes).padStart(2, "0")}-${String(new Date(Date.UTC(ano, mes, 0)).getUTCDate()).padStart(2, "0")}`;
    const sangriasPdv = typeof n.previaSangriasSwf === "function"
      ? await n.previaSangriasSwf(c, { periodoInicio: `${ano}-${String(mes).padStart(2, "0")}-01`, periodoFim: fimDoMes }).then((r) => (r.painelPdv?.registradasNoPdv?.quantidade ? r.painelPdv : null)).catch(() => null) : null;
    // Financeiro 3.0: o dinheiro físico do mês (declarado × conferido × depositado). Falha ⇒ a Visão Geral abre igual, sem o bloco.
    const caixaFisico = await resumoDoCaixaFisico(n, c, `${ano}-${String(mes).padStart(2, "0")}-01`, fimDoMes);
    return { ...vg, financeiro: { ...(await n.consultarResumoFinanceiro(c, competencia(p))), sangriasPdv }, caixaFisico, fechamento: { estado: situacao.estado, revisoes: situacao.revisoes } };
  },
  // Financeiro 3.0: central da Tesouraria (bancos, caixa físico, contas e fluxo num só lugar; cada tela continua na sua rota).
  "/tesouraria": async (n, c, p) => {
    const comp = competencia(p);
    const [ano, mes] = comp.competencia.split("-").map(Number);
    const fimDoMes = `${ano}-${String(mes).padStart(2, "0")}-${String(new Date(Date.UTC(ano, mes, 0)).getUTCDate()).padStart(2, "0")}`;
    return { competencia: comp.competencia, financeiro: await n.consultarResumoFinanceiro(c, comp), caixaFisico: await resumoDoCaixaFisico(n, c, `${ano}-${String(mes).padStart(2, "0")}-01`, fimDoMes) };
  },
  "/dre": async (n, c, p) => {
    const ap = await n.apurarCompetencia(c, competencia(p));
    return { competencia: p.competencia, impressao: ap.impressao, versaoHomologada: ap.versaoHomologada, dre: await comFornecedores(n, c, structuredClone(ap.dre)), cadaCem: ap.cadaCem, pendencias: ap.pendencias, completude: ap.completude ?? null, integridade: ap.integridade ?? null, resumo: resumoExecutivo(ap.dre.linhas, ap.completude ?? null),
      faturamentoBruto: ap.indicadores.FATURAMENTO_BRUTO_PROPRIO, resultadoGerencial: ap.indicadores.RESULTADO_GERENCIAL, faturamentoLiquidoGerencial: ap.indicadores.FATURAMENTO_LIQUIDO_GERENCIAL,
      // Quantidade de entregas nas linhas de entrega: informativa; se a fonte falhar, a DRE abre igual (sem a quantidade).
      entregas: typeof n.quantidadesDeEntregas === "function" ? await n.quantidadesDeEntregas(c, competencia(p)).catch(() => null) : null };
  },
  // Rodada final (03/12): EVOLUÇÃO MENSAL da DRE (2 a 12 meses até a competência), com análise vertical (% do bruto, da apuração)
  // e horizontal (variação contra o mês anterior, calculada no servidor). Cada mês sai da MESMA apuração da DRE; mês que falhar
  // vem como indisponível (nunca zero).
  "/evolucao": async (n, c, p) => {
    const ate = competencia(p).competencia;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ate)) throw Object.assign(new Error("Competência inválida."), { codigoHttp: 400, codigo: "ENTRADA_INVALIDA" });
    const quantidade = Math.min(12, Math.max(2, NUMERO.test(p.meses ?? "") ? Number(p.meses) : 6));
    const meses = [];
    for (const comp of mesesAte(ate, quantidade)) {
      const ap = await n.apurarCompetencia(c, { competencia: comp }).catch(() => null);
      if (!ap) { meses.push({ competencia: comp, indisponivel: true, linhas: [] }); continue; }
      const fb = ap.indicadores.FATURAMENTO_BRUTO_PROPRIO;
      meses.push({
        competencia: comp, estadoDaCompetencia: ap.dre.estadoDaCompetencia, semRegistros: ap.cadaCem?.baseCentavos === null, estrutura: ap.dre.estrutura?.nome ?? "ANTERIOR",
        linhas: ap.dre.linhas.map((l) => ({ codigo: l.codigo, nome: l.nome, valorCentavos: l.valorCentavos ?? null, percentualDoBruto: l.percentualDoBruto ?? null, situacao: l.situacao })),
        canais: (fb?.porCanal ?? []).filter((x) => (x.registros ?? []).length).map((x) => ({ canal: x.canal, valorCentavos: x.valorCentavos, percentualDoBruto: x.percentualDoBruto ?? null })),
        integridade: ap.integridade ? { estado: ap.integridade.estado, revisar: ap.integridade.contagem?.REVISAR ?? 0 } : null,
        completude: ap.completude ? { situacao: ap.completude.situacao, margemConfiavel: ap.completude.margemConfiavel } : null,
        resumo: resumoExecutivo(ap.dre.linhas, ap.completude ?? null),
      });
    }
    return { ate, quantidade, meses: comEscalaDoGrafico(comAnaliseHorizontal(meses)), observacao: "Valores de cada mês pela mesma apuração da DRE. Variação = mês contra o anterior; base zero ou desconhecida não tem variação. Mês homologado na estrutura anterior (custos dos canais nas despesas) não é comparado linha a linha com a estrutura atual nas deduções, receita líquida, lucro bruto e despesas; o resultado continua comparável." };
  },
  // 05/12: deduções do iFood da DRE separadas por loja (mesmo relatório oficial, só os dias aplicados). Leitura sob demanda.
  "/deducoes-ifood-por-loja": async (n, c, p) => {
    const comp = competencia(p);
    const ap = await n.apurarCompetencia(c, comp);
    const grupo = (ap.dre.linhas.find((l) => l.codigo === "DEDUCOES_COMERCIAIS")?.componentes ?? []).find((g) => g.referencias?.canal === "IFOOD");
    const canal = await n.consultarCanalPlataforma(c, { canal: "IFOOD", competencia: comp.competencia });
    return { competencia: comp.competencia, ...deducoesIfoodPorLoja(canal?.lojas ?? [], grupo ? -grupo.valorCentavos : 0) };
  },
  "/composicao": async (n, c, p) => {
    if (!INDICADORES.has(p.codigo)) throw Object.assign(new Error("Indicador desconhecido."), { codigoHttp: 400, codigo: "INDICADOR_DESCONHECIDO" });
    return comFornecedores(n, c, structuredClone(await n.composicaoDoIndicador(c, { ...competencia(p), codigo: p.codigo })));
  },
  "/contas-a-pagar": async (n, c, p) => {
    const r = await n.consultarContasAPagar(c, filtro(p, ["competencia", "vencimentoDe", "vencimentoAte", "contraparteId", "categoria", "situacao", ...PAGINA], PAGINA));
    const cats = (await n.consultarRegistros(c, { tipo: "CATEGORIA" })).filter((x) => x.aceitaLancamento && x.ativa !== false && x.natureza !== "RECEITA").map((x) => ({ codigo: x.codigo, nome: x.nome })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
    const fornecedores = (await n.consultarRegistros(c, { tipo: "CONTRAPARTE" })).map((x) => ({ id: x.id, nome: x.nome })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
    // 08/12 (0041): conta salarial identificada pelo NOME só para quem vê Colaboradores com dados sensíveis (os demais recebem o
    // total consolidado — a conta individual nem chega aqui; privacidadeSalarial.js).
    const nomes = r.itens?.some((t) => t.colaboradorId) && typeof n.nomesDosColaboradores === "function" ? await n.nomesDosColaboradores(c).catch(() => ({})) : {};
    const itens = Object.keys(nomes).length ? r.itens.map((t) => (t.colaboradorId && nomes[t.colaboradorId] ? { ...t, colaborador: { id: t.colaboradorId, nome: nomes[t.colaboradorId] } } : t)) : r.itens;
    return { ...r, itens, opcoesDeRegistro: { categorias: cats, fornecedores } };
  },
  // 26/11: contas ENTRE EMPRESAS do grupo (passivo × ativo) da unidade da sessão — fora das despesas e dos totais por fornecedor.
  "/contas-entre-empresas": (n, c, p) => n.consultarContasEntreEmpresas(c, { incluirLiquidadas: p.incluirLiquidadas !== "0" }),
  "/conta-a-pagar": async (n, c, p) => ({
    ...(await n.detalharContaAPagar(c, { id: id(p) })),
    entregadorProprio: await n.resumoDoEntregadorDaConta(c, { obrigacaoId: id(p) }),
    contasParaPagar: (await n.consultarRegistros(c, { tipo: "CONTA" })).filter((x) => x.ativa).map((x) => ({ id: x.id, nome: x.nome, tipo: x.tipo })),
    vinculoExtrato: await n.previaDoVinculoDoExtrato(c, { obrigacaoId: id(p) }),
    // 0039: a conta é a parte de uma despesa compartilhada? (só com a chave ligada: a tabela não existe antes da migração)
    despesaCompartilhada: despesasCompartilhadasLigadas() ? await n.consultarCobrancaCompartilhada(c, { obrigacaoId: id(p) }) : null,
    fornecedores: (await n.consultarRegistros(c, { tipo: "CONTRAPARTE" })).map((x) => ({ id: x.id, nome: x.nome })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
  }),
  // Entregadores Próprios: painel único da área, prévia sem efeito, demonstrativo da semana e histórico do entregador.
  "/entregadores": (n, c, p) => n.consultarEntregadoresProprios(c, filtro(p, ["semana", "selecao", "mes", "entregador", "situacao"])),
  "/entregadores/previa": (n, c, p) => n.previaDoFechamentoSemanal(c, { inicio: p.inicio }),
  "/entregadores/fechamento": (n, c, p) => n.detalharFechamentoDoEntregador(c, { inicio: p.inicio, entregador: p.entregador }),
  "/entregadores/pessoa": (n, c, p) => n.consultarEntregador(c, { entregador: p.entregador }),
  "/contas-a-receber": (n, c, p) => n.consultarContasAReceber(c, filtro(p, ["competencia", "previstoDe", "previstoAte", "processador", "canal", "tipo", "situacao", ...PAGINA], PAGINA)),
  "/posicao-a-receber": (n, c, p) => n.consultarPosicaoAReceber(c, filtro(p, ["competencia", ...PAGINA], PAGINA)),
  "/conta-a-receber": (n, c, p) => n.detalharContaAReceber(c, { id: id(p) }),
  "/caixa-e-bancos": (n, c, p) => n.consultarCaixaEBancos(c, filtro(p, ["inicio", "fim", "contaId", ...PAGINA], PAGINA)),
  "/fluxo-de-caixa": (n, c, p) => n.consultarFluxoDeCaixa(c, filtro(p, ["inicio", "fim", "granularidade"])),
  "/calendario": async (n, c, p) => {
    const cal0 = await n.consultarCalendarioFinanceiro(c, filtro(p, ["mes"]));
    // 08/12 (0041): bloco "FOLHA DE PAGAMENTO — COMPETÊNCIA MM/AAAA" no vencimento (por empresa e unidade), só com a provisão ligada
    // e para quem vê Colaboradores; valores por pessoa só com a ação sensível. Não muda os totais do mês (previsão não é conta).
    const folha = await folhaNoCalendario(n, c, cal0.mes);
    const cal = folha?.dias?.length ? { ...cal0, folha: { valoresVisiveis: folha.valoresVisiveis }, dias: cal0.dias.map((d) => { const f = folha.dias.find((x) => x.data === d.data); return f ? { ...d, folhaDePagamento: f } : d; }) } : cal0;
    // 26/11: marcador das contas entre empresas em aberto (pelo vencimento REGISTRADO do reembolso; sem vencimento, não marca).
    // Separado das contas a pagar: não muda os totais do mês. Falha aqui não derruba o calendário.
    const ic = typeof n.consultarContasEntreEmpresas === "function" ? await n.consultarContasEntreEmpresas(c, { incluirLiquidadas: false }).catch(() => null) : null;
    if (!ic?.itens?.length) return cal;
    const porDia = new Map();
    for (const i of ic.itens) if (i.vencimento && i.saldoCentavos > 0) { const x = porDia.get(i.vencimento) ?? { quantidade: 0, saldoCentavos: 0 }; porDia.set(i.vencimento, { quantidade: x.quantidade + 1, saldoCentavos: x.saldoCentavos + i.saldoCentavos }); }
    return { ...cal, dias: cal.dias.map((d) => (porDia.has(d.data) ? { ...d, entreEmpresas: porDia.get(d.data) } : d)) };
  },
  "/vendas": (n, c, p) => n.consultarVendas(c, filtro(p, VENDAS, VENDAS_N)),
  "/vendas/pagamentos": (n, c, p) => n.consultarPagamentosDeVendas(c, filtro(p, VENDAS, VENDAS_N)),
  "/vendas/taxas": (n, c, p) => n.consultarTaxasEDescontos(c, filtro(p, [...VENDAS, "tipoComponente"], VENDAS_N)),
  "/vendas/recebiveis": (n, c, p) => n.consultarRecebiveisERepasses(c, filtro(p, [...VENDAS, "recebimento"], VENDAS_N)),
  "/vendas/divergencias": (n, c, p) => n.consultarDivergenciasDeVendas(c, filtro(p, [...VENDAS, "codigo"], VENDAS_N)),
  "/venda": (n, c, p) => n.detalharVenda(c, { id: id(p) }),
  "/recebimento": (n, c, p) => n.detalharRecebimento(c, { id: id(p) }),
  "/conferencias": (n, c, p) => n.consultarCentralDeConferencias(c, filtro(p, ["competencia"])),
  "/conferencias/documentos": (n, c, p) => n.consultarDocumentosImportados(c, filtro(p, ["competencia", "fonte", "estado", ...PAGINA], PAGINA)),
  "/conferencias/propostas": (n, c, p) => n.consultarPropostasParaRevisao(c, filtro(p, ["competencia", "estado", "operacao", ...PAGINA], PAGINA)),
  "/conferencias/correspondencias": (n, c, p) => n.consultarCorrespondencias(c, filtro(p, ["competencia", "situacao", "relacao", ...PAGINA], PAGINA)),
  "/conferencias/pendencias": (n, c, p) => n.consultarPendencias(c, filtro(p, ["competencia", "grupo", "situacao", ...PAGINA], PAGINA)),
  "/fechamento": (n, c, p) => n.consultarFechamento(c, filtro(p, ["competencia"])),
  "/configuracoes": (n, c) => n.consultarConfiguracoes(c),
  "/fontes-faturamento": (n, c) => n.consultarFontesDeFaturamento(c),
  "/conferencia-swf": (n, c, p) => n.consultarConferenciaSwf(c, { mes: p.mes }),
  "/sangrias-swf": (n, c, p) => n.previaSangriasSwf(c, { periodoInicio: p.periodoInicio, periodoFim: p.periodoFim }),
  // Abertura + o necessário do roteiro (contas, plano): uma consulta por tela, como as demais.
  // doc 35: taxas contratadas × cobradas (Stone), por modalidade e bandeira, transação a transação.
  "/taxas-contratadas": (n, c, p) => n.consultarTaxasContratadas(c, { competencia: p.competencia, ...(p.processador ? { processador: p.processador } : {}) }),
  // Fase 02 (doc 40): operadoras e o líquido esperado (ESTIMATIVA) por modalidade × bandeira do período.
  // 18/11/2026: com período, traz também o painel (bruto, taxa estimada e líquido por operadora e modalidade).
  "/operadoras": async (n, c, p) => ({ ...(await n.consultarOperadoras(c)), ...(p.periodoInicio && p.periodoFim ? { painel: await n.consultarTaxasPorOperadora(c, { periodoInicio: p.periodoInicio, periodoFim: p.periodoFim }) } : {}) }),
  "/vendas/liquido-esperado": (n, c, p) => n.consultarLiquidoEsperado(c, { periodoInicio: p.periodoInicio, periodoFim: p.periodoFim, ...(p.canal ? { canal: p.canal } : {}), ...(p.modalidade ? { modalidade: p.modalidade } : {}), ...(p.chave ? { chave: p.chave } : {}) }),
  // Fases 04/05 (docs 42/43): área SAIPOS (resumo + cards de Presencial e Anota Aí) e fechamento manual com a comparação diária.
  "/saipos": async (n, c, p) => {
    const periodo = { periodoInicio: p.periodoInicio, periodoFim: p.periodoFim };
    const cards = Object.fromEntries(await Promise.all(["BALCAO", "ANOTA_AI"].map(async (canal) => { const r = await n.consultarLiquidoEsperado(c, { ...periodo, canal }); return [canal, { modalidades: r.modalidades, total: r.total }]; })));
    return { ...complementarSaipos(await n.consultarCanalSaipos(c, periodo)), cards, formas: resumirFormasSaipos(cards) };
  },
  // Fase 07 (doc 44): iFood e 99Food só pela fonte oficial (demonstrativo iFood; 99Food aguarda o relatório real).
  // 30/11: comparação entre períodos (anterior, mês anterior, ano anterior) calculada no servidor por dias pareados.
  "/comparacao-fonte": (n, c, p) => n.consultarComparacaoDeFonte(c, { fonte: p.fonte, periodoInicio: p.periodoInicio, periodoFim: p.periodoFim }),
  "/canal-plataforma": (n, c, p) => n.consultarCanalPlataforma(c, { canal: p.canal, competencia: p.competencia, periodoInicio: p.periodoInicio, periodoFim: p.periodoFim }),
  // Fase 10 (doc 47): calendário de controle de faturamento — UMA consulta mensal consolidada por canal.
  "/calendario-faturamento": (n, c, p) => n.consultarCalendarioDeFaturamento(c, { canal: p.canal, mes: p.mes }),
  // 04/12: faturamento bruto diário por canal (Visão Geral) — só leitura, mesmas fontes do calendário.
  // 04/12: painel de fechamento mensal da unidade (só leitura).
  "/fechamento-do-mes": (n, c, p) => n.consultarPainelDeFechamento(c, { competencia: p.competencia }),
  "/faturamento-diario": (n, c, p) => n.consultarFaturamentoDiario(c, { mes: p.mes, ...(p.comparar === "0" ? { compararMesAnterior: false } : {}) }),
  // Sangrias, reforços e transferências em dinheiro importados da SAIPOS (nunca faturamento): totais por dia e a lista que os compõe.
  // Financeiro 3.0: calendário do dinheiro físico (vermelho/amarelo/verde) e calendário de COBERTURA das importações (cinza/verde/azul/amarelo/vermelho).
  "/caixa-fisico": (n, c, p) => n.consultarCaixaFisico(c, { periodoInicio: p.periodoInicio, periodoFim: p.periodoFim }),
  "/cobertura-importacoes": (n, c, p) => n.consultarCoberturaDeImportacoes(c, { fonte: p.fonte, tipoRelatorio: p.tipoRelatorio, periodoInicio: p.periodoInicio, periodoFim: p.periodoFim }),
  "/movimentos-caixa": (n, c, p) => n.consultarMovimentosDeCaixa(c, { periodoInicio: p.periodoInicio, periodoFim: p.periodoFim }),
  // Prévia do lançamento das retiradas como despesas pagas em dinheiro (o que é NOVO × o que já foi lançado à mão ou pela importação).
  "/sangrias-despesa": (n, c, p) => n.previaSangriasComoDespesa(c, { periodoInicio: p.periodoInicio, periodoFim: p.periodoFim }),
  // Fase 11 (doc 48): importações por canal (formatos, estado de cada um e histórico) e a PRÉVIA do demonstrativo oficial do iFood.
  "/importacoes-canal": (n, c, p) => n.consultarImportacoesDoCanal(c, { canal: p.canal }),
  // Centro de Importações 3.0: uma área para todas as fontes (permissões, relatórios aceitos, histórico de todas as fontes).
  "/centro-importacoes": (n, c) => n.consultarCentroDeImportacoes(c, {}),
  // 30/11: resultado aplicado de uma importação (contagens por estado e valor aplicado, somados no servidor) — Centro de Importação.
  "/importacao-resultado": (n, c, p) => n.consultarResultadoDaImportacao(c, { importacaoId: p.importacao }),
  "/versoes-relatorio-99food": (n, c, p) => n.listarVersoesDoDia99Food(c, { data: p.data }),
  "/previa-relatorio-99food": (n, c, p) => n.previaDoRelatorio99Food(c, { importacaoId: p.importacao }),
  "/previa-conciliacao-ifood": (n, c, p) => n.previaDaConciliacaoIfood(c, { importacaoId: p.importacao }),
  "/movimentos-conciliacao-ifood": (n, c, p) => n.listarMovimentosDaConciliacaoIfood(c, { data: p.data }),
  "/previa-demonstrativo-ifood": (n, c, p) => n.previaDoDemonstrativoIfood(c, {
    periodoInicio: p.periodoInicio, periodoFim: p.periodoFim, vendasCentavos: centavos(p.vendas), comissoesCentavos: centavos(p.comissoes || "0,00"), taxaPagamentoCentavos: centavos(p.taxaPagamento || "0,00"),
    mensalidadeCentavos: centavos(p.mensalidade || "0,00"), servicosEPromocoesCentavos: centavos(p.servicosEPromocoes || "0,00"), ajustesCentavos: centavos(p.ajustes || "0,00"),
    liquidoInformadoCentavos: centavos(p.liquido), origem: p.origem, justificativa: p.justificativa || "Prévia: justificativa informada na confirmação.",
  }),
  "/fechamento-manual": async (n, c, p) => ({ ...(await n.consultarFechamentoManual(c, { periodoInicio: p.periodoInicio, periodoFim: p.periodoFim })), operadoras: (await n.consultarOperadoras(c)).operadoras.map((o) => ({ codigo: o.codigo, nome: o.nome, processador: o.processador, modalidades: o.modalidades, situacao: o.situacao ?? "ATIVA" })) }),
  "/abertura": async (n, c) => ({ ...(await n.consultarAbertura(c)), configuracoes: await n.consultarConfiguracoes(c) }),
  "/configuracoes/plano": (n, c) => n.consultarPlanoDeContas(c),
  "/configuracoes/categoria": (n, c, p) => n.consultarCategoria(c, { codigo: String(p.codigo ?? "") }),
  "/permissoes": (n, c) => n.consultarPermissoes(c),
  // Detalhes usados pelos painéis (somente leitura; ids são UUIDs conferidos no escopo pelo núcleo/RLS)
  "/conferencias/documento": (n, c, p) => n.detalharImportacao(c, { id: id(p) }),
  "/conferencias/proposta": (n, c, p) => n.detalharProposta(c, { id: id(p) }),
  "/conferencias/correspondencia": (n, c, p) => n.detalharCorrespondencia(c, { id: id(p) }),
  "/conferencias/pendencia": async (n, c, p) => {
    const d = await n.detalharPendencia(c, { competencia: p.competencia, chave: String(p.chave ?? "").slice(0, 400) });
    const f = await n.consultarFechamento(c, { competencia: d.pendencia.competencia ?? p.competencia });
    const a = f.avaliacaoDasPendencias;
    const item = [...a.ressalvas, ...a.bloqueantes, ...a.naoDocumentadas, ...a.semEvidencia].find((x) => x.chave === p.chave) ?? null;
    return { ...d, fechamentoDaPendencia: { estado: f.estado, competencia: f.competencia, item, documentavel: ["FECHAMENTO_PRELIMINAR", "FECHAMENTO_COM_PENDENCIAS"].includes(f.estado) && d.pendencia.efeitoNoFechamento === "EXIGE_DOCUMENTACAO" && d.pendencia.situacao !== "INFORMATIVA" } };
  },
  "/conferencias/fechamento": async (n, c, p) => {
    const f = await n.consultarFechamento(c, filtro(p, ["competencia"]));
    const destinos = { ABERTA: ["FECHAMENTO_PRELIMINAR"], FECHAMENTO_PRELIMINAR: ["FECHAMENTO_COM_PENDENCIAS", "FECHAMENTO_HOMOLOGADO", "ABERTA"], FECHAMENTO_COM_PENDENCIAS: ["FECHAMENTO_HOMOLOGADO", "FECHAMENTO_PRELIMINAR", "ABERTA"], FECHAMENTO_HOMOLOGADO: ["ABERTA"] }[f.estado] ?? [];
    const acoes = [];
    for (const novoEstado of destinos) acoes.push(await n.previaDaMudancaDeEstado(c, { competencia: f.competencia, novoEstado }));
    return { ...f, acoes, versoes: (await n.consultarVersoesDeFechamento(c, { competencia: f.competencia })).versoes };
  },
  // doc 37: na plataforma o envio é REAL e sem guarda do arquivo (lido, conferido e descartado).
  "/conferencias/catalogo": () => ({ arquivos: [], envioReal: true, relatorios: RELATORIOS_DA_PLATAFORMA,
    observacao: "O arquivo é lido e descartado: ficam só a impressão digital (SHA-256) e as linhas extraídas. Revise a prévia e confirme em até 30 minutos; depois disso, envie o mesmo arquivo de novo (é a mesma importação)." }),
  "/documentos": (n, c, p) => n.consultarDocumentos(c, filtro(p, ["competencia", "situacao", ...PAGINA], PAGINA)),
  "/documento": (n, c, p) => n.detalharDocumento(c, { id: id(p) }),
  "/reclassificacao": (n, c, p) => n.consultarReclassificacao(c, p.movimentacao ? { movimentacaoId: uuidOu(p.movimentacao) } : { lancamentoId: id(p), ...(p.categoria ? { categoria: String(p.categoria) } : {}) }),
  "/baixa-agrupada": (n, c, p) => n.previaDaBaixaAgrupada(c, { obrigacaoIds: String(p.obrigacoes ?? "").split(",").filter(Boolean).slice(0, 50).map(uuidOu), ...(p.movimentacao ? { movimentacaoId: uuidOu(p.movimentacao) } : {}) }),
  "/pagamento-agrupado": (n, c, p) => n.consultarPagamentoAgrupado(c, { movimentacaoId: uuidOu(p.movimentacao) }),
  // 04/12 — Central de Conciliação Bancária (só leitura).
  "/conciliacao-bancaria": async (n, c, p) => comRecursos(c, await n.consultarConciliacaoBancaria(c, { ...(p.conta ? { contaId: uuidOu(p.conta) } : {}), inicio: p.inicio, fim: p.fim,
    ...Object.fromEntries(["situacao", "classe", "sentido", "favorecido", "classificacao"].filter((k) => p[k]).map((k) => [k, String(p[k])])) }), ["creditos"]),
  "/conciliacao-bancaria/rejeicoes": async (n, c, p) => (exigirCentralInteligente(c), n.consultarSugestoesRejeitadas(c, { propostaId: uuidOu(p.id) })),
  "/conciliacao-bancaria/linha": async (n, c, p) => comRecursos(c, await n.detalharLinhaDoExtrato(c, { propostaId: uuidOu(p.id) }), ["inteligencia"]),
  "/conciliacao-bancaria/previa-comprovadas": (n, c, p) => n.previaDasComprovadas(c, { ...(p.conta ? { contaId: uuidOu(p.conta) } : {}), inicio: p.inicio, fim: p.fim }),
  "/conciliacao-bancaria/titulo": (n, c, p) => n.sugestoesDoTitulo(c, { tipo: p.tipo === "RECEBIVEL" ? "RECEBIVEL" : "OBRIGACAO", id: uuidOu(p.id) }),
  "/vinculo-extrato": async (n, c, p) => {
    const r = await n.previaDoVinculoDoExtrato(c, { obrigacaoId: uuidOu(p.obrigacao), ...(p.movimentacao ? { movimentacaoId: uuidOu(p.movimentacao) } : {}) });
    if (!r?.escolhida) return r;
    // Documentos que podem comprovar a baixa: o extrato de onde a saída veio vem primeiro (a tela não os listava e a baixa ficava sem como confirmar).
    let docs = [];
    try { docs = (await n.consultarDocumentos(c, { situacao: "VIGENTE", tamanho: 100 })).itens ?? []; } catch { docs = []; }
    const da = new Set(r.escolhida.evidencia?.documentosDaSaida ?? []);
    const lista = docs.map((d) => ({ id: d.id, tipo: d.tipo, descricao: d.descricao ?? "" })).sort((a, b) => Number(da.has(b.id)) - Number(da.has(a.id)));
    return { ...r, escolhida: { ...r.escolhida, documentosDisponiveis: lista } };
  },
});

/** Pessoas com concessão ATIVA nesta unidade (para escolher responsável/conceder), com o nome da plataforma. */
export async function pessoasDaUnidade(n, c, nomeDe) {
  const { itens } = await n.consultarPermissoes(c);
  const ativas = itens.filter((i) => i.situacao === "ATIVA");
  const nomes = await nomeDe(ativas.map((i) => i.usuarioId));
  return { pessoas: ativas.map((i) => ({ perfil: i.usuarioId, nome: nomes.get(i.usuarioId) ?? "Pessoa sem nome cadastrado" })) };
}
