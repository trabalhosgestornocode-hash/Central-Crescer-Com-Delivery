// DRE gerencial — DEDUÇÕES DOS CANAIS DE VENDA (Financeiro 3.0, 05/12/2026). Motor puro, dados 100% SINTÉTICOS.
// Regra: Receita bruta − Deduções (comerciais + custos dos canais) = Receita líquida gerencial. Só apresentação: cada lançamento
// entra UMA vez, a classificação original não muda e o resultado final é o mesmo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apurar, ESTRUTURA_DE_APRESENTACAO } from "../../src/modules/financeiro-v2/dominio/apuracao.js";

const COMP = "2026-11";
const CATS = [
  ["VENDA_BALCAO", "RECEITA_OPERACIONAL", "RECEITA"], ["VENDA_IFOOD", "RECEITA_OPERACIONAL", "RECEITA"], ["VENDA_NOVENTA_E_NOVE_FOOD", "RECEITA_OPERACIONAL", "RECEITA"],
  ["VENDA_ANOTA_AI", "RECEITA_OPERACIONAL", "RECEITA"], ["VENDA_OUTRO", "RECEITA_OPERACIONAL", "RECEITA"],
  ["PROMOCOES_SUBSIDIADAS", "DEDUCOES_COMERCIAIS", "DEDUCAO"], ["AJUSTES_DE_CANCELAMENTOS_E_ESTORNOS", "DEDUCOES_COMERCIAIS", "DEDUCAO"],
  ["COMISSOES_IFOOD", "DESPESAS_COMERCIAIS", "DESPESA"], ["COMISSOES_DE_PLATAFORMA", "DESPESAS_COMERCIAIS", "DESPESA"], ["ENTREGA_SOB_DEMANDA_IFOOD", "DESPESAS_COMERCIAIS", "DESPESA"],
  ["ENTREGADORES_PROPRIOS", "DESPESAS_COMERCIAIS", "DESPESA"], ["TAXAS_DE_PROCESSAMENTO", "DESPESAS_RECEBIMENTO_PROCESSAMENTO", "DESPESA"], ["TAXAS_STONE", "DESPESAS_RECEBIMENTO_PROCESSAMENTO", "DESPESA"],
  ["MENSALIDADE_IFOOD", "DESPESAS_PLATAFORMAS", "DESPESA"], ["ANUNCIOS_IFOOD", "MARKETING", "DESPESA"], ["ANUNCIOS_99FOOD", "MARKETING", "DESPESA"], ["ANUNCIOS_E_DIVULGACAO", "MARKETING", "DESPESA"],
  ["INSUMOS", "CUSTOS_OPERACIONAIS", "DESPESA"], ["SALARIOS_E_ENCARGOS", "PESSOAL", "DESPESA"], ["ALUGUEL", "DESPESAS_ADMINISTRATIVAS", "DESPESA"],
  ["JUROS_E_TARIFAS_BANCARIAS", "DESPESAS_FINANCEIRAS", "DESPESA"], ["TAXAS_ANTECIPACAO", "DESPESAS_FINANCEIRAS", "DESPESA"],
  ["OUTRAS_DESPESAS", "OUTROS_EFEITOS_GERENCIAIS", "DESPESA"], ["DESPESAS_DE_FRANQUIA", "DESPESAS_COMERCIAIS", "DESPESA"], ["ROYALTIES", "DESPESAS_COMERCIAIS", "DESPESA", "DESPESAS_DE_FRANQUIA"], ["FUNDO_DE_PUBLICIDADE_AFSB", "DESPESAS_COMERCIAIS", "DESPESA", "DESPESAS_DE_FRANQUIA"], ["TAXA_TECNOLOGIA_FRANQUIA", "DESPESAS_COMERCIAIS", "DESPESA", "DESPESAS_DE_FRANQUIA"], ["RESSARCIMENTOS", "OUTROS_EFEITOS_GERENCIAIS", "RECEITA"], ["EMPRESTIMOS_E_FINANCIAMENTOS", "MOVIMENTACOES_PATRIMONIAIS", "PATRIMONIAL"],
].map(([codigo, classificacao, natureza, pai]) => ({ id: `cat-${codigo}`, codigo, nome: codigo, classificacao, natureza, paiId: pai ? `cat-${pai}` : null }));
const CAT = new Map(CATS.map((c) => [c.codigo, c]));

let seq = 0;
const l = (categoria, valorCentavos, extra = {}) => {
  const c = CAT.get(categoria);
  return { id: `L${String(++seq).padStart(3, "0")}`, versao: 1, situacao: "ATIVO", competencia: COMP, dataOperacao: `${COMP}-10`, categoria, categoriaId: c.id, classificacao: c.classificacao, natureza: c.natureza, valorCentavos, ...extra };
};
const vazio = { vendas: [], propostas: [], obrigacoes: [], movimentacoes: [], recebiveis: [], ajustes: [], competencias: [] };
const apurarCom = (lancamentos, extra = {}) => apurar({ ...vazio, lancamentos, categorias: CATS, ...extra }, { competencia: COMP, escopo: { organizacaoId: "O", unidadeId: "U" }, apuradoEm: "2026-12-05T12:00:00Z" });
const L = (ap) => Object.fromEntries(ap.dre.linhas.map((x) => [x.codigo, x.valorCentavos]));
const folhas = (nos) => nos.flatMap((x) => (x.id.startsWith("LANCAMENTO:") ? [x] : folhas(x.filhos ?? [])));
const SOMAS = ["FATURAMENTO_BRUTO_PROPRIO", "DEDUCOES_COMERCIAIS", "CUSTOS_OPERACIONAIS", "DESPESAS_OPERACIONAIS", "RESULTADO_FINANCEIRO", "DEMAIS_EFEITOS_GERENCIAIS"];

/** Cenário completo: iFood (duas lojas na origem do relatório, consolidado na unidade), 99Food, Anota AI, Balcão com maquininha, outro canal. */
function cenario({ sem99 = false } = {}) {
  seq = 0;
  const ifood = { canal: "IFOOD" };
  const x = [
    l("VENDA_BALCAO", 100000, { canal: "BALCAO" }), l("VENDA_IFOOD", 200000, ifood), l("VENDA_ANOTA_AI", 30000, { canal: "ANOTA_AI" }), l("VENDA_OUTRO", 10000, { canal: "OUTRO" }),
    l("PROMOCOES_SUBSIDIADAS", 8000, ifood), l("COMISSOES_IFOOD", 24000, ifood), l("TAXAS_DE_PROCESSAMENTO", 3000, ifood), l("ANUNCIOS_IFOOD", 2000, ifood), l("MENSALIDADE_IFOOD", 11000, ifood),
    l("ENTREGA_SOB_DEMANDA_IFOOD", 5000, { ...ifood, fonte: { sistema: "IFOOD", idExterno: `ifood-conciliacao:${COMP}-10:ENTREGA_SOB_DEMANDA:v1` } }),
    l("AJUSTES_DE_CANCELAMENTOS_E_ESTORNOS", 1500, ifood), l("RESSARCIMENTOS", 1200, ifood),
    l("COMISSOES_DE_PLATAFORMA", 1500, { canal: "ANOTA_AI" }), l("TAXAS_STONE", 2500), // maquininha sem canal comprovado
    l("INSUMOS", 90000), l("SALARIOS_E_ENCARGOS", 40000), l("ALUGUEL", 15000), l("ENTREGADORES_PROPRIOS", 6000), l("ANUNCIOS_E_DIVULGACAO", 1000), // publicidade da loja, sem canal
    l("TAXAS_ANTECIPACAO", 700), l("OUTRAS_DESPESAS", 900), l("EMPRESTIMOS_E_FINANCIAMENTOS", 50000),
  ];
  if (!sem99) x.push(l("VENDA_NOVENTA_E_NOVE_FOOD", 50000, { canal: "NOVENTA_E_NOVE_FOOD" }), l("TAXAS_DE_PROCESSAMENTO", 1000, { canal: "NOVENTA_E_NOVE_FOOD" }), l("COMISSOES_DE_PLATAFORMA", 6000, { canal: "NOVENTA_E_NOVE_FOOD" }), l("ANUNCIOS_99FOOD", 1500, { canal: "NOVENTA_E_NOVE_FOOD" }));
  return x;
}

test("DC-1 conta feita à mão: bruto − deduções (comerciais + custos dos canais) = receita líquida gerencial; resultado idêntico ao da soma direta", () => {
  const ap = apurarCom(cenario());
  const v = L(ap);
  const bruto = 100000 + 200000 + 30000 + 10000 + 50000;
  const ifood = 8000 + 1500 + 24000 + 3000 + 2000 + 11000; // promoções, cancelamentos, comissões, taxas, anúncios, mensalidade (sem entrega sob demanda)
  const noventa = 1000 + 6000 + 1500;
  const deducoes = ifood + noventa + 1500 /* Anota AI */ + 2500 /* maquininha */;
  assert.equal(v.FATURAMENTO_BRUTO_PROPRIO, bruto);
  assert.equal(v.DEDUCOES_COMERCIAIS, -deducoes);
  assert.equal(v.RECEITA_LIQUIDA_COMERCIAL, bruto - deducoes);
  assert.equal(v.CUSTOS_OPERACIONAIS, -90000);
  assert.equal(v.RESULTADO_APOS_CUSTOS, bruto - deducoes - 90000);
  // Despesas operacionais SEM os custos das plataformas; entrega sob demanda, entregadores, pessoal, aluguel e publicidade da loja ficam.
  assert.equal(v.DESPESAS_OPERACIONAIS, -(5000 + 6000 + 40000 + 15000 + 1000));
  assert.equal(v.RESULTADO_FINANCEIRO, -700, "antecipação continua financeira");
  assert.equal(v.DEMAIS_EFEITOS_GERENCIAIS, 1200 - 900, "ressarcimentos continuam em demais efeitos");
  // Resultado ANTES (todas as despesas juntas) = DEPOIS (reorganizado): mesma soma, independente da estrutura.
  const somaDireta = bruto - (8000 + 1500) - (24000 + 3000 + 2000 + 11000 + 5000 + noventa + 1500 + 2500 + 6000 + 40000 + 15000 + 1000) - 90000 - 700 + 1200 - 900;
  assert.equal(v.RESULTADO_GERENCIAL, somaDireta);
  assert.equal(v.RESULTADO_GERENCIAL, SOMAS.reduce((s, k) => s + v[k], 0));
  assert.deepEqual(ap.dre.estrutura, ESTRUTURA_DE_APRESENTACAO);
});

test("DC-2 sem contagem dupla: cada lançamento aparece UMA vez em toda a DRE; patrimonial fora; classificação original preservada", () => {
  const ls = cenario();
  const ap = apurarCom(ls);
  const ids = ap.dre.linhas.filter((x) => SOMAS.includes(x.codigo)).flatMap((x) => folhas(x.componentes).map((f) => f.referencias.registroId));
  assert.equal(new Set(ids).size, ids.length, "nenhum lançamento em duas linhas");
  const naDre = ls.filter((x) => x.natureza !== "PATRIMONIAL").map((x) => x.id).sort();
  assert.deepEqual([...ids].sort(), naDre, "todo lançamento de resultado está em exatamente uma linha");
  // Entrada da apuração (impressão) não depende da apresentação: as classificações dos lançamentos não mudaram.
  assert.deepEqual(ls.map((x) => [x.categoria, x.classificacao, x.natureza]), cenario().map((x) => [x.categoria, x.classificacao, x.natureza]));
  const ded = ap.dre.linhas.find((x) => x.codigo === "DEDUCOES_COMERCIAIS");
  const comissao = folhas(ded.componentes).find((f) => f.referencias.registroId === ls.find((x) => x.categoria === "COMISSOES_IFOOD").id);
  assert.equal(comissao.natureza, "DESPESA", "a comissão continua classificada como despesa; só aparece nas deduções");
});

test("DC-3 por canal: a árvore das deduções soma por canal e por categoria (iFood: promoções, comissões, taxas, anúncios, mensalidade, cancelamentos)", () => {
  const ap = apurarCom(cenario());
  const ded = ap.dre.linhas.find((x) => x.codigo === "DEDUCOES_COMERCIAIS");
  const porCanal = Object.fromEntries(ded.componentes.map((g) => [g.referencias.canal, -g.valorCentavos]));
  assert.deepEqual(porCanal, { IFOOD: 49500, NOVENTA_E_NOVE_FOOD: 8500, MEIOS_DE_PAGAMENTO: 2500, ANOTA_AI: 1500 });
  assert.equal(Object.values(porCanal).reduce((s, x) => s + x, 0), -ded.valorCentavos, "soma dos canais = linha da DRE");
  const ifood = ded.componentes.find((g) => g.referencias.canal === "IFOOD");
  assert.deepEqual(Object.fromEntries(ifood.filhos.map((c) => [c.referencias.categoria, -c.valorCentavos])),
    { COMISSOES_IFOOD: 24000, MENSALIDADE_IFOOD: 11000, PROMOCOES_SUBSIDIADAS: 8000, TAXAS_DE_PROCESSAMENTO: 3000, ANUNCIOS_IFOOD: 2000, AJUSTES_DE_CANCELAMENTOS_E_ESTORNOS: 1500 });
  for (const c of ifood.filhos) assert.equal(c.filhos.reduce((s, f) => s + f.valorCentavos, 0), c.valorCentavos, `folhas de ${c.referencias.categoria}`);
  // Detalhamento até o lançamento original (drill-down).
  assert.ok(folhas(ifood.filhos).every((f) => f.referencias.registroTipo && f.referencias.registroId));
  // Percentual de cada canal sobre o bruto (390.000): iFood 49.500 = 12,69%.
  assert.equal(ded.composicaoGerencial.porGrupo.find((g) => g.grupo === "IFOOD").percentualDoBruto, 1269);
  assert.deepEqual([ded.composicaoGerencial.deducoesComerciaisCentavos, ded.composicaoGerencial.custosDosCanaisCentavos], [9500, 52500]);
});

test("DC-4 líquido por canal: receita líquida gerencial do canal = bruto − deduções do canal; o líquido final do canal e a reconciliação não mudam", () => {
  const ap = apurarCom(cenario());
  const c = Object.fromEntries(ap.indicadores.FATURAMENTO_LIQUIDO_GERENCIAL.porCanal.map((x) => [x.canal, x]));
  assert.equal(c.IFOOD.deducoesGerenciaisCentavos, 49500);
  assert.equal(c.IFOOD.receitaLiquidaGerencialCentavos, 200000 - 49500);
  assert.equal(c.IFOOD.outrasDespesasDoCanalCentavos, 5000, "entrega sob demanda segue fora das deduções");
  assert.equal(c.IFOOD.liquidoGerencialCentavos, 200000 - 9500 - (40000 + 5000) + 1200, "mesmo líquido de antes");
  assert.equal(c.NOVENTA_E_NOVE_FOOD.receitaLiquidaGerencialCentavos, 50000 - 8500);
  assert.equal(c.BALCAO.receitaLiquidaGerencialCentavos, 100000, "maquininha sem canal comprovado não é empurrada para o Balcão");
  assert.equal(ap.indicadores.FATURAMENTO_LIQUIDO_GERENCIAL.reconciliacaoComDre.reconcilia, true);
});

test("DC-5 sem 99Food e outra empresa: o grupo some (não vira zero inventado); outros canais e canal sem custo continuam corretos", () => {
  const ap = apurarCom(cenario({ sem99: true }));
  const ded = ap.dre.linhas.find((x) => x.codigo === "DEDUCOES_COMERCIAIS");
  assert.equal(ded.componentes.some((g) => g.referencias.canal === "NOVENTA_E_NOVE_FOOD"), false);
  assert.equal(ded.componentes.some((g) => g.referencias.canal === "OUTRO"), false, "canal sem custo não aparece nas deduções");
  assert.equal(L(ap).DEDUCOES_COMERCIAIS, -(49500 + 1500 + 2500));
  // Empresa só com o plano genérico (sem categorias do iFood): comissão de plataforma ligada ao canal também é dedução.
  seq = 0;
  const g = apurarCom([l("VENDA_OUTRO", 5000, { canal: "OUTRO" }), l("COMISSOES_DE_PLATAFORMA", 600, { canal: "OUTRO" }), l("ANUNCIOS_E_DIVULGACAO", 200)]);
  assert.deepEqual([L(g).DEDUCOES_COMERCIAIS, L(g).DESPESAS_OPERACIONAIS, L(g).RESULTADO_GERENCIAL], [-600, -200, 4200]);
});

test("DC-6 lançamento cancelado e competência fechada: cancelado fica fora; homologada continua reproduzindo (a impressão não depende da apresentação)", () => {
  const ls = cenario();
  ls.find((x) => x.categoria === "MENSALIDADE_IFOOD").situacao = "CANCELADO";
  const ap = apurarCom(ls);
  assert.equal(L(ap).DEDUCOES_COMERCIAIS, -(49500 - 11000 + 8500 + 1500 + 2500));
  // As entradas da impressão são só [tipo, id, versão, valor] dos lançamentos + pendências: nenhuma linha da DRE entra nelas.
  assert.ok(ap.entradas.every((e) => !String(e[1]).startsWith("CANAL:") && e.length <= 4));
  // Histórico: competência de outro mês não é afetada.
  const outro = apurar({ ...vazio, lancamentos: ls, categorias: CATS }, { competencia: "2026-10", escopo: { organizacaoId: "O", unidadeId: "U" }, apuradoEm: "2026-12-05T12:00:00Z" });
  assert.equal(outro.indicadores.RESULTADO_GERENCIAL.valorCentavos, null);
});

test("DC-7 cada R$ 100: deduções maiores e despesas menores, soma exatamente 100,00%, resultado igual", () => {
  const ap = apurarCom(cenario());
  const g = Object.fromEntries(ap.cadaCem.grupos.map((x) => [x.codigo, x.valorCentavos]));
  assert.equal(ap.cadaCem.grupos.reduce((s, x) => s + x.centesimosDePonto, 0), 10000);
  assert.equal(g.DEDUCOES_COMERCIAIS, 62000);
  assert.equal(g.RESULTADO_GERENCIAL, L(ap).RESULTADO_GERENCIAL);
});

test("DC-8 iFood por loja (várias lojas, mesmo CNPJ): reorganiza os totais oficiais da loja; a diferença para a DRE fica explícita, nunca rateada", async () => {
  const { deducoesIfoodPorLoja } = await import("../../src/modules/financeiro-v2/dominio/deducoesCanais.js");
  const lojas = [
    { loja: "L-SANDUICHES", nome: "Loja A", principal: true, totais: { brutoCentavos: 150000, promocoesLojaCentavos: 6000, comissoesCentavos: 18000, taxasCentavos: 2200, anunciosCentavos: 1500, ajustesClassificadosCentavos: 11000, entregaSobDemandaCentavos: 4000 } },
    { loja: "L-SALADAS", nome: "Loja B", principal: false, totais: { brutoCentavos: 50000, promocoesLojaCentavos: 2000, comissoesCentavos: 6000, taxasCentavos: 800, anunciosCentavos: 500, ajustesClassificadosCentavos: 0, entregaSobDemandaCentavos: 1000 } },
    { loja: "L-SEM-DIAS", nome: "Loja C", totais: null },
  ];
  const r = deducoesIfoodPorLoja(lojas, 49500);
  assert.deepEqual(r.lojas.map((l) => [l.nome, l.totalCentavos, l.receitaLiquidaGerencialCentavos, l.centesimosDoBruto]), [["Loja A", 38700, 111300, 2580], ["Loja B", 9300, 40700, 1860]]);
  assert.equal(r.somaDasLojasCentavos, 48000);
  assert.equal(r.diferencaCentavos, 1500, "cancelamentos lançados sem loja: diferença explícita");
  assert.match(r.observacao, /não é distribuída/);
  assert.equal(r.lojas[0].entregaSobDemandaCentavos, 4000, "sob demanda só informativa, fora do total");
  assert.equal(deducoesIfoodPorLoja(lojas.slice(0, 2), 48000).diferencaCentavos, 0);
});

test("DC-9 evolução: mês homologado na estrutura anterior não é comparado linha a linha nas linhas reorganizadas; o resultado continua comparável", async () => {
  const { comAnaliseHorizontal } = await import("../../src/modules/financeiro-v2/dominio/evolucao.js");
  const linhas = (ded, desp, res) => [{ codigo: "DEDUCOES_COMERCIAIS", valorCentavos: ded }, { codigo: "DESPESAS_OPERACIONAIS", valorCentavos: desp }, { codigo: "RESULTADO_GERENCIAL", valorCentavos: res }];
  const [, b, c] = comAnaliseHorizontal([
    { competencia: "2026-09", estrutura: "ANTERIOR", linhas: linhas(-2000, -9000, 5000) },
    { competencia: "2026-10", estrutura: "DEDUCOES_DOS_CANAIS_DE_VENDA", linhas: linhas(-6000, -5000, 5500) },
    { competencia: "2026-11", estrutura: "DEDUCOES_DOS_CANAIS_DE_VENDA", linhas: linhas(-6600, -5000, 6000) },
  ]);
  const de = (m) => Object.fromEntries(m.linhas.map((l) => [l.codigo, l]));
  assert.equal(de(b).DEDUCOES_COMERCIAIS.variacao, null);
  assert.equal(de(b).DEDUCOES_COMERCIAIS.semComparacao, "ESTRUTURA_DIFERENTE");
  assert.equal(de(b).DESPESAS_OPERACIONAIS.semComparacao, "ESTRUTURA_DIFERENTE");
  assert.deepEqual(de(b).RESULTADO_GERENCIAL.variacao, { centavos: 500, centesimosDePonto: 1000 });
  assert.deepEqual(de(c).DEDUCOES_COMERCIAIS.variacao, { centavos: -600, centesimosDePonto: -1000 });
});

test("DC-10 ficam fora das deduções MESMO marcados com canal (classificação real DESPESAS_COMERCIAIS): royalties, fundo de publicidade AFSB, categoria criada sob Despesas de franquia, antecipação, juros, publicidade da loja sem canal, entregadores próprios, entrega sob demanda; maquininha sem canal entra", () => {
  seq = 0;
  const ifood = { canal: "IFOOD" };
  const base = [l("VENDA_IFOOD", 100000, ifood), l("VENDA_BALCAO", 50000, { canal: "BALCAO" })];
  const fora = [
    l("ROYALTIES", 9000, ifood), l("FUNDO_DE_PUBLICIDADE_AFSB", 3000, ifood), l("TAXA_TECNOLOGIA_FRANQUIA", 400, ifood), l("TAXAS_ANTECIPACAO", 700, ifood), l("JUROS_E_TARIFAS_BANCARIAS", 300, ifood),
    l("ANUNCIOS_E_DIVULGACAO", 1000), l("ENTREGADORES_PROPRIOS", 6000, ifood),
    l("ENTREGA_SOB_DEMANDA_IFOOD", 5000, { ...ifood, fonte: { sistema: "IFOOD", idExterno: `ifood-conciliacao:${COMP}-10:ENTREGA_SOB_DEMANDA:v1` } }),
  ];
  const dentro = [l("TAXAS_STONE", 2500), l("COMISSOES_IFOOD", 12000, ifood)];
  const ap = apurarCom([...base, ...fora, ...dentro]);
  const v = L(ap);
  assert.equal(v.DEDUCOES_COMERCIAIS, -(2500 + 12000), "só a maquininha e a comissão do iFood");
  const ids = new Set(folhas(ap.dre.linhas.find((x) => x.codigo === "DEDUCOES_COMERCIAIS").filhos ?? []).map((x) => x.id.replace("LANCAMENTO:", "")));
  for (const f of fora) assert.ok(!ids.has(f.id), `${f.categoria} não pode estar nas deduções`);
  assert.equal(v.RESULTADO_GERENCIAL, 150000 - [...fora, ...dentro].reduce((s, x) => s + x.valorCentavos, 0), "resultado = soma direta");
  const grupos = Object.fromEntries(ap.dre.linhas.find((x) => x.codigo === "DEDUCOES_COMERCIAIS").composicaoGerencial.porGrupo.map((g) => [g.grupo, g.valorCentavos]));
  assert.deepEqual(grupos, { IFOOD: 12000, MEIOS_DE_PAGAMENTO: 2500 });
  // Exportação (CSV da DRE usa linha.componentes): componentes de cada linha somam a linha; as deduções trazem as taxas e comissões.
  for (const linha of ap.dre.linhas.filter((x) => x.componentes?.length && !["RECEITA_LIQUIDA_COMERCIAL", "RESULTADO_APOS_CUSTOS", "RESULTADO_GERENCIAL"].includes(x.codigo))) {
    assert.equal(linha.componentes.reduce((s, c) => s + c.valorCentavos, 0), linha.valorCentavos, `componentes de ${linha.codigo}`);
  }
  const comp = ap.dre.linhas.find((x) => x.codigo === "DEDUCOES_COMERCIAIS").componentes.map((c) => c.nome).join("|");
  assert.equal(comp, "iFood|Maquininhas e meios de pagamento", "a exportação mostra as deduções por canal/meio de pagamento"); assert.doesNotMatch(comp, /ROYALTIES|AFSB/);
});
