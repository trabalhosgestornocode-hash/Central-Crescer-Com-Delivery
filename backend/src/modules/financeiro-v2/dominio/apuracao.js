// MOTOR DE APURAÇÃO (Execução 04) — fonte ÚNICA dos indicadores, da DRE Gerencial e da futura Visão Geral.
// Puro: recebe os registros de UM escopo e UMA competência; devolve indicadores com valor, fórmula, composição
// hierárquica até o registro e o documento, situação de confiabilidade e pendências. Nenhuma tela calcula nada.
//
// Princípios:
//   - cada lançamento econômico ativo entra UMA vez, na linha da sua classificação (natureza vem da categoria);
//   - o líquido gerencial por canal é OUTRA LEITURA dos mesmos lançamentos: não cria lançamento nem volta a subtrair;
//   - recebimentos, pagamentos, transferências, recebíveis e saldos bancários NÃO são resultado;
//   - lançamentos PATRIMONIAIS (principal de empréstimo, aporte, imobilizado) ficam fora do resultado;
//   - desconhecido ≠ zero: sem registros, o valor é nulo e a situação explica o bloqueio;
//   - nada de CMV por estoque: o resultado é "Resultado Gerencial — Sem Ajuste de Estoque".
import { CLASSIFICACAO as K, NATUREZA_LANCAMENTO as N, SITUACAO_LANCAMENTO, SITUACAO_MOVIMENTACAO, TIPO } from "./catalogos.js";
import { somar, subtrair } from "./dinheiro.js";
import { competenciaDe } from "./tempo.js";
import { completudeDoMes } from "./completudeDre.js";
import { integridadeDaDre } from "./integridadeDre.js";

export const METODOLOGIA = Object.freeze({ nome: "DRE_GERENCIAL_SEM_AJUSTE_DE_ESTOQUE", versao: "v1" });

/**
 * Financeiro 3.0 (05/12/2026) — ESTRUTURA DE APRESENTAÇÃO da DRE gerencial: os custos diretamente ligados aos canais de venda
 * (comissões, taxas de transação e de processamento, mensalidades e anúncios das plataformas, promoções custeadas pela loja)
 * ficam nas DEDUÇÕES DA RECEITA, por canal, e a Receita Líquida Gerencial é o faturamento disponível depois deles.
 * É SÓ APRESENTAÇÃO: categoria, classificação, natureza e valor de cada lançamento não mudam; cada lançamento continua
 * entrando UMA vez; o resultado é o mesmo; a impressão da apuração (entradas + metodologia) não muda, então competência
 * homologada continua reproduzindo (e continua mostrando o retrato congelado dela).
 * Fica onde estava: Entrega Sob Demanda (até autorização específica), entregadores próprios, antecipação (financeira),
 * ressarcimentos e repasses/transferências/saldos (que nunca foram resultado).
 */
export const ESTRUTURA_DE_APRESENTACAO = Object.freeze({ nome: "DEDUCOES_DOS_CANAIS_DE_VENDA", versao: 1 });
/** Classificações de despesa que, LIGADAS A UM CANAL, são custo do canal (deduções gerenciais). */
export const CLASSIFICACOES_DE_CUSTO_DE_CANAL = Object.freeze([K.DESPESAS_COMERCIAIS, K.DESPESAS_RECEBIMENTO_PROCESSAMENTO, K.DESPESAS_PLATAFORMAS, K.MARKETING]);
/** Taxas de processamento de pagamento sem canal comprovado (maquininha): também deduzem a receita, num grupo próprio. */
export const MEIOS_DE_PAGAMENTO = "MEIOS_DE_PAGAMENTO";
export const NOME_DO_GRUPO_DE_DEDUCAO = Object.freeze({ BALCAO: "Balcão", ANOTA_AI: "Anota AI", IFOOD: "iFood", NOVENTA_E_NOVE_FOOD: "99Food", OUTRO: "Outros canais", NAO_IDENTIFICADO: "Sem canal identificado", MEIOS_DE_PAGAMENTO: "Maquininhas e meios de pagamento" });
/** Categorias que NUNCA viram dedução de canal (decisão do dono: Entrega Sob Demanda fica onde está; entregadores próprios são operação). */
// Despesas de franquia (Royalties, Fundo de publicidade AFSB e o que o dono criar sob esse grupo) também ficam: o grupo do plano
// usa a classificação DESPESAS_COMERCIAIS, e um royalty marcado com canal NÃO pode virar dedução do canal.
const FICAM_NAS_DESPESAS = new Set(["ENTREGA_SOB_DEMANDA_IFOOD", "ENTREGADORES_PROPRIOS", "ENTREGAS_TERCEIRIZADAS", "ROYALTIES", "FUNDO_DE_PUBLICIDADE_AFSB", "DESPESAS_DE_FRANQUIA"]);
const ficaNasDespesas = (l) => FICAM_NAS_DESPESAS.has(l.categoria) || /^ifood-conciliacao:[^:]+:ENTREGA_SOB_DEMANDA:/.test(String(l.fonte?.idExterno ?? ""));

export const SITUACAO_INDICADOR = Object.freeze({
  CONFIRMADO: "CONFIRMADO",
  CALCULADO_AGUARDANDO_CONFERENCIA: "CALCULADO_AGUARDANDO_CONFERENCIA",
  PRELIMINAR: "PRELIMINAR",
  PARCIAL: "PARCIAL",
  PENDENTE_DE_CLASSIFICACAO: "PENDENTE_DE_CLASSIFICACAO",
  BLOQUEADO_POR_EVIDENCIA_INSUFICIENTE: "BLOQUEADO_POR_EVIDENCIA_INSUFICIENTE",
});
const S = SITUACAO_INDICADOR;

// Fase 08: os quatro canais de faturamento sempre aparecem (ausência de registros = "sem dados", nunca zero confirmado).
export const CANAIS_PRINCIPAIS = Object.freeze(["BALCAO", "ANOTA_AI", "IFOOD", "NOVENTA_E_NOVE_FOOD"]);
export const SEM_CANAL = "NAO_IDENTIFICADO";

/**
 * Despesa "a classificar" (natureza econômica não comprovada) NÃO entra em nenhuma linha: fica fora do resultado,
 * listada à parte e como pendência, até ser reclassificada (auditoria A.2 da Execução 06B).
 */
export const CATEGORIA_FORA_ATE_CLASSIFICAR = "DESPESAS_A_CLASSIFICAR";
const naDre = (l) => l.categoria !== CATEGORIA_FORA_ATE_CLASSIFICAR;

/** Linhas da DRE: classificações (e natureza) que cada linha soma, e o sinal com que entram no resultado. */
const LINHAS_BASE = [
  { codigo: "FATURAMENTO_BRUTO_PROPRIO", nome: "(+) Faturamento Bruto Próprio", sinal: 1, filtro: (l) => l.natureza === N.RECEITA && l.classificacao === K.RECEITA_OPERACIONAL },
  { codigo: "DEDUCOES_COMERCIAIS", nome: "(−) Deduções — Canais de Venda e Meios de Pagamento", sinal: -1, filtro: (l) => l.natureza === N.DEDUCAO },
  { codigo: "CUSTOS_OPERACIONAIS", nome: "(−) Custos Operacionais Gerenciais", sinal: -1, filtro: (l) => l.natureza === N.DESPESA && l.classificacao === K.CUSTOS_OPERACIONAIS },
  {
    codigo: "DESPESAS_OPERACIONAIS", nome: "(−) Despesas Operacionais", sinal: -1,
    filtro: (l) => l.natureza === N.DESPESA && [K.DESPESAS_COMERCIAIS, K.DESPESAS_RECEBIMENTO_PROCESSAMENTO, K.DESPESAS_ADMINISTRATIVAS, K.PESSOAL, K.MARKETING, K.DESPESAS_PLATAFORMAS, K.TRIBUTOS].includes(l.classificacao),
  },
  { codigo: "RESULTADO_FINANCEIRO", nome: "(+/−) Resultado Financeiro", sinal: 1, filtro: (l) => l.classificacao === K.DESPESAS_FINANCEIRAS && [N.RECEITA, N.DESPESA].includes(l.natureza), assinado: true },
  { codigo: "DEMAIS_EFEITOS_GERENCIAIS", nome: "(+/−) Demais Efeitos Gerenciais", sinal: 1, filtro: (l) => l.classificacao === K.OUTROS_EFEITOS_GERENCIAIS && [N.RECEITA, N.DESPESA].includes(l.natureza), assinado: true },
];
const LINHAS = LINHAS_BASE.map((def) => ({ ...def, filtro: (l) => naDre(l) && def.filtro(l) }));
/** Valor do lançamento com o sinal da sua natureza (só para linhas "assinadas", que misturam receitas e despesas). */
const assinado = (l) => (l.natureza === N.RECEITA ? l.valorCentavos : -l.valorCentavos);

// ------------------------------------------------------------------------------------------- percentuais
/**
 * Participação de cada parte no total em CENTÉSIMOS DE PONTO PERCENTUAL (10000 = 100%), por maior resto: a soma das
 * partes é exatamente 10000 quando as partes somam o total. Partes negativas (prejuízo, resultado financeiro negativo)
 * entram com sinal — nada é forçado a ser positivo. Total ≤ 0 ou nulo: sem percentuais.
 */
/** Agrupamentos de apresentação na composição da DRE (não mudam valores, categorias nem a impressão). */
export const GRUPOS_DE_APRESENTACAO = Object.freeze([
  { codigo: "ENTREGA_SOB_DEMANDA", nome: "Entrega Sob Demanda (iFood)", casa: (l) => /^ifood-conciliacao:[^:]+:ENTREGA_SOB_DEMANDA:/.test(String(l.fonte?.idExterno ?? "")) },
]);

export function participacoes(partes, total) {
  if (!Number.isSafeInteger(total) || total <= 0) return null;
  const T = BigInt(total);
  const brutos = partes.map((v) => BigInt(v) * 10000n);
  const pisos = brutos.map((x) => (x >= 0n ? x / T : -((-x + T - 1n) / T)));
  const restos = brutos.map((x, i) => x - pisos[i] * T);
  let falta = 10000n - pisos.reduce((s, x) => s + x, 0n);
  const ordem = restos.map((r, i) => [r, i]).sort((a, b) => (b[0] > a[0] ? 1 : b[0] < a[0] ? -1 : a[1] - b[1]));
  const saida = [...pisos];
  for (const [, i] of ordem) { if (falta <= 0n) break; saida[i] += 1n; falta -= 1n; }
  return saida.map(Number);
}
/** Parte/total em centésimos de ponto, inteiro, arredondamento comum (meio para cima, pelo valor absoluto). Sem ponto flutuante. */
export function centesimosArredondados(parte, total) {
  const p = BigInt(parte) * 10000n, t = BigInt(total), neg = p < 0n, a = neg ? -p : p;
  const q = (a * 2n + t) / (2n * t);
  return Number(neg ? -q : q);
}
export function comoPercentual(pontos) {
  if (pontos === null || pontos === undefined) return null;
  const t = String(Math.abs(pontos)).padStart(3, "0");
  return `${pontos < 0 ? "-" : ""}${t.slice(0, -2)},${t.slice(-2)}%`;
}

// ------------------------------------------------------------------------------------------- apuração
/**
 * @param {object} d registros do escopo: lancamentos, categorias, vendas, propostas, obrigacoes, movimentacoes, recebiveis,
 *                   ajustes, competencias, registrosControle (registros de fonte agregados)
 * @param {{competencia:string, escopo:{organizacaoId:string, unidadeId:string}, apuradoEm:string}} p
 */
/** Dia (Brasília) da apuração; sem data válida, null (o esperado passa a ser o fim do mês). */
const diaDeBrasilia = (iso) => { const t = Date.parse(iso ?? ""); return Number.isFinite(t) ? new Date(t - 3 * 3600_000).toISOString().slice(0, 10) : null; };

export function apurar(d, p) {
  const comp = p.competencia;
  const ativos = d.lancamentos.filter((l) => l.situacao === SITUACAO_LANCAMENTO.ATIVO && l.competencia === comp);
  const categorias = new Map(d.categorias.map((c) => [c.id, c]));
  const porCodigo = new Map(d.categorias.map((c) => [c.codigo, c]));
  const propostaDoEfeito = new Map();
  for (const pr of d.propostas) for (const e of pr.efeitos ?? []) propostaDoEfeito.set(e.id, pr);
  const vendas = new Map(d.vendas.map((v) => [v.id, v]));
  const ajustes = new Map(d.ajustes.map((a) => [a.id, a]));
  const obrigacoesDoLancamento = new Map();
  for (const o of d.obrigacoes) obrigacoesDoLancamento.set(o.lancamentoId, [...(obrigacoesDoLancamento.get(o.lancamentoId) ?? []), o]);

  /** Documentos que sustentam um lançamento: da proposta que o criou, do ajuste, da obrigação ou do desconto. */
  function documentosDe(l) {
    const ids = new Set();
    for (const id of propostaDoEfeito.get(l.id)?.documentoIds ?? []) ids.add(id);
    if (l.origem?.tipo === TIPO.VENDA) for (const id of propostaDoEfeito.get(l.origem.id)?.documentoIds ?? []) ids.add(id);
    if (l.origem?.tipo === TIPO.AJUSTE && ajustes.get(l.origem.id)?.documentoId) ids.add(ajustes.get(l.origem.id).documentoId);
    if (l.origem?.documentoId) ids.add(l.origem.documentoId);
    for (const o of obrigacoesDoLancamento.get(l.id) ?? []) for (const id of o.documentoIds ?? []) ids.add(id);
    return [...ids].sort();
  }

  // ---------------------------------------------------------------- pendências (afetam a situação dos indicadores)
  const pendencias = [];
  for (const l of ativos.filter((x) => x.categoria === "DESCONTOS_A_CLASSIFICAR")) {
    pendencias.push({ tipo: "DESCONTO_A_CLASSIFICAR", gravidade: "CLASSIFICACAO", afeta: ["DEDUCOES_COMERCIAIS", "RESULTADO_GERENCIAL"], valorCentavos: l.valorCentavos, lancamentoId: l.id, financiador: l.origem?.financiador ?? null, mensagem: "Desconto com financiador não comprovado: dedução provisória (não prova que a loja suporta o desconto)." });
  }
  for (const l of ativos.filter((x) => !naDre(x))) {
    pendencias.push({ tipo: "DESPESA_A_CLASSIFICAR", gravidade: "CLASSIFICACAO", afeta: ["RESULTADO_GERENCIAL"], valorCentavos: l.valorCentavos, lancamentoId: l.id, mensagem: "Despesa com natureza econômica não comprovada: fica FORA do resultado até ser classificada (não é presumida despesa)." });
  }
  const abertas = ["PROPOSTA", "AGUARDANDO_EVIDENCIA", "AGUARDANDO_REVISAO", "APROVADA"];
  for (const pr of d.propostas.filter((x) => x.competencia === comp && abertas.includes(x.estado))) {
    const venda = ["VENDA", "VENDA_AGREGADA"].includes(pr.operacao);
    pendencias.push({ tipo: venda ? "VENDA_NAO_APLICADA" : `PROPOSTA_${pr.operacao}`, gravidade: "PARCIAL", afeta: venda ? ["FATURAMENTO_BRUTO_PROPRIO", "RESULTADO_GERENCIAL"] : ["RESULTADO_GERENCIAL"], valorCentavos: pr.valorCentavos, propostaId: pr.id, estado: pr.estado, mensagem: venda ? "Venda/agregado ainda não aplicado: o faturamento da competência está incompleto." : "Proposta financeira ainda não aplicada." });
  }
  for (const m of d.movimentacoes.filter((x) => x.situacao === SITUACAO_MOVIMENTACAO.VALIDA && competenciaDe(x.dataEfetiva) === comp && x.sentido === "SAIDA" && x.alocadoCentavos < x.valorCentavos && !x.transferenciaId && !x.estornoId && !x.pagamentoId)) {
    pendencias.push({ tipo: "SAIDA_SEM_CLASSIFICACAO", gravidade: "CLASSIFICACAO", afeta: ["RESULTADO_GERENCIAL"], valorCentavos: subtrair(m.valorCentavos, m.alocadoCentavos), movimentacaoId: m.id, mensagem: "Saída bancária sem obrigação vinculada: pode ser despesa ainda não reconhecida." });
  }
  // 99Food: cada dia confere sozinho o resultado calculado com o repasse informado. A diferença é só aviso: nunca vira lançamento.
  const dias99Food = ativos.filter((l) => l.relatorio99Food?.componente === "VENDAS" && l.relatorio99Food.diferencaRepasseCentavos !== undefined).map((l) => l.relatorio99Food);
  const divergentes99Food = dias99Food.filter((x) => x.diferencaRepasseCentavos !== 0);
  if (divergentes99Food.length) {
    const reais = (c) => { const t = String(Math.abs(c)).padStart(3, "0"); return `${c < 0 ? "−" : ""}R$ ${t.slice(0, -2).replace(/\B(?=(\d{3})+$)/g, ".")},${t.slice(-2)}`; };
    const total = (k) => dias99Food.reduce((s, x) => somar(s, x[k]), 0);
    const algebrica = total("diferencaRepasseCentavos");
    const absoluta = divergentes99Food.reduce((s, x) => somar(s, Math.abs(x.diferencaRepasseCentavos)), 0);
    pendencias.push({
      tipo: "REPASSE_99FOOD_EM_CONFERENCIA", gravidade: "PARCIAL", afeta: ["RESULTADO_GERENCIAL"], canal: "NOVENTA_E_NOVE_FOOD", valorCentavos: algebrica,
      resultadoPreliminarCentavos: total("resultadoPreliminarCentavos"), repasseInformadoCentavos: total("repasseInformadoCentavos"), diasDivergentes: divergentes99Food.length, somaAbsolutaCentavos: absoluta,
      mensagem: `99Food: resultado gerencial preliminar de ${reais(total("resultadoPreliminarCentavos"))} difere do repasse informado de ${reais(total("repasseInformadoCentavos"))} em ${divergentes99Food.length} dia(s). Diferença líquida de ${reais(algebrica)} (soma absoluta de ${reais(absoluta)}), pendente de conferência: não é receita nem despesa.`,
    });
  }
  // Sobreposição agregado × pedidos no mesmo dia: uma operação nunca pode contar duas vezes.
  const diasAgregados = new Set(ativos.filter((l) => l.natureza === N.RECEITA && !l.canal && l.origem?.tipo === TIPO.PROPOSTA).map((l) => l.dataOperacao));
  for (const dia of diasAgregados) {
    if (ativos.some((l) => l.natureza === N.RECEITA && l.origem?.tipo === TIPO.VENDA && l.dataOperacao === dia)) {
      pendencias.push({ tipo: "SOBREPOSICAO_AGREGADO_PEDIDOS", gravidade: "BLOQUEIO", afeta: ["FATURAMENTO_BRUTO_PROPRIO", "RESULTADO_GERENCIAL"], data: dia, mensagem: "Agregado e pedidos do mesmo dia com receita ativa: risco de contagem dupla." });
    }
  }

  const estadoComp = d.competencias.find((c) => c.competencia === comp)?.estado ?? "ABERTA";
  // Só lançamentos que PODEM entrar no resultado tornam a DRE conhecida. Um mês só com patrimoniais (ex.: títulos anteriores à
  // abertura, aporte) continua "sem registros" — nunca vira faturamento ou resultado R$ 0,00 confirmado.
  const temRegistros = ativos.some((l) => l.natureza !== N.PATRIMONIAL);
  function situacaoDe(codigo) {
    const minhas = pendencias.filter((x) => x.afeta.includes(codigo));
    if (!temRegistros || minhas.some((x) => x.gravidade === "BLOQUEIO")) return S.BLOQUEADO_POR_EVIDENCIA_INSUFICIENTE;
    if (minhas.some((x) => x.gravidade === "CLASSIFICACAO")) return S.PENDENTE_DE_CLASSIFICACAO;
    if (minhas.some((x) => x.gravidade === "PARCIAL")) return S.PARCIAL;
    if (estadoComp === "FECHAMENTO_HOMOLOGADO") return S.CONFIRMADO;
    if (estadoComp === "FECHAMENTO_COM_PENDENCIAS") return S.CALCULADO_AGUARDANDO_CONFERENCIA;
    return S.PRELIMINAR;
  }

  // ---------------------------------------------------------------- composição hierárquica: linha → categoria → subcategoria → lançamento → documento
  function folha(l, sinal, total) {
    const docs = documentosDe(l);
    const no = {
      id: `LANCAMENTO:${l.id}`, nome: l.descricao ?? l.categoria, natureza: l.natureza, valorCentavos: sinal * l.valorCentavos, sinal, origem: l.origem ?? null,
      situacao: l.categoria === "DESCONTOS_A_CLASSIFICAR" ? "PENDENTE_DE_CLASSIFICACAO" : "REGISTRADO", canal: l.canal ?? null, dataOperacao: l.dataOperacao,
      referencias: { registroTipo: TIPO.LANCAMENTO, registroId: l.id, fonte: l.fonte ?? null, documentoIds: docs, propostaId: propostaDoEfeito.get(l.id)?.id ?? null }, filhos: [],
    };
    const obrigacoes = obrigacoesDoLancamento.get(l.id) ?? [];
    if (obrigacoes.length) {
      no.detalhe = {
        obrigacoes: obrigacoes.map((o) => ({ obrigacaoId: o.id, contraparteId: o.contraparteId, valorReconhecidoCentavos: o.valorBaseCentavos, pagoCentavos: o.liquidadoCentavos, saldoCentavos: o.saldoCentavos, situacao: o.situacao, vencimento: o.vencimento })),
        ...(propostaDoEfeito.get(l.id)?.pedidos ? { pedidos: propostaDoEfeito.get(l.id).pedidos, taxasRejeitadas: propostaDoEfeito.get(l.id).taxasRejeitadas, canceladas: propostaDoEfeito.get(l.id).canceladas } : {}),
      };
    }
    if (l.origem?.tipo === TIPO.VENDA && vendas.get(l.origem.id)?.composicao && l.natureza === N.RECEITA) no.detalhe = { composicao: vendas.get(l.origem.id).composicao };
    no.percentualDoBruto = total > 0 ? participacoes([no.valorCentavos], total)?.[0] ?? null : null;
    return no;
  }

  /** Agrupa folhas por categoria e sobe a árvore do plano (subcategoria → categoria pai). Nenhum nó vazio. */
  function arvore(lancs, sinalDe, total) {
    const nos = new Map();
    const noDaCategoria = (cat) => {
      if (!cat) return null;
      const id = `CATEGORIA:${cat.codigo}`;
      if (!nos.has(id)) nos.set(id, { id, nome: cat.nome, natureza: cat.natureza, valorCentavos: 0, sinal: 0, origem: null, situacao: cat.codigo === "DESCONTOS_A_CLASSIFICAR" ? "PENDENTE_DE_CLASSIFICACAO" : "REGISTRADO", referencias: { categoria: cat.codigo }, filhos: [], pai: cat.paiId ? categorias.get(cat.paiId) : null });
      return nos.get(id);
    };
    for (const l of lancs) {
      const s = sinalDe(l);
      const f = folha(l, s, total);
      const cat = categorias.get(l.categoriaId) ?? porCodigo.get(l.categoria);
      // Só apresentação: as cobranças diárias de entrega sob demanda do iFood ficam num nó próprio, IRMÃO da categoria
      // (ex.: em Despesas comerciais, junto de Entregadores Próprios e Entregas terceirizadas), e não escondido dentro de
      // Comissões. Mesmo total da linha da DRE; a impressão da apuração depende só das entradas. A tela mostra ali a quantidade.
      const grupo = GRUPOS_DE_APRESENTACAO.find((g) => g.casa(l));
      if (grupo) {
        const paiDaCategoria = cat?.paiId ? categorias.get(cat.paiId) : null;
        const alvo = paiDaCategoria ? noDaCategoria(paiDaCategoria) : (noDaCategoria(cat) ?? noDaCategoria({ codigo: l.categoria, nome: l.categoria, natureza: l.natureza, paiId: null }));
        const id = `GRUPO:${grupo.codigo}:${alvo.id}`;
        if (!nos.has(id)) { const no = { id, nome: grupo.nome, natureza: l.natureza, valorCentavos: 0, sinal: 0, origem: null, situacao: "REGISTRADO", referencias: { grupo: grupo.codigo }, filhos: [], ligado: true }; nos.set(id, no); alvo.filhos.push(no); }
        nos.get(id).filhos.push(f);
        continue;
      }
      let atual = noDaCategoria(cat);
      if (!atual) { atual = noDaCategoria({ codigo: l.categoria, nome: l.categoria, natureza: l.natureza, paiId: null }); }
      atual.filhos.push(f);
    }
    // Sobe a hierarquia: cada categoria com valor vira filha da categoria pai (até a raiz da classificação).
    let mudou = true;
    while (mudou) {
      mudou = false;
      for (const no of [...nos.values()]) {
        if (no.pai && !no.ligado) {
          const pai = noDaCategoria(no.pai);
          pai.filhos.push(no);
          no.ligado = true;
          mudou = true;
        }
      }
    }
    const somarNo = (no) => { if (no.filhos.length && !no.id.startsWith("LANCAMENTO:")) no.valorCentavos = no.filhos.reduce((s, f) => somar(s, somarNo(f)), 0); return no.valorCentavos; };
    const raizes = [...nos.values()].filter((n) => !n.ligado);
    for (const r of raizes) somarNo(r);
    const limpar = (no) => {
      no.pai = undefined;
      no.ligado = undefined;
      no.filhos.forEach(limpar);
      no.filhos.sort((a, b) => Math.abs(b.valorCentavos) - Math.abs(a.valorCentavos) || (a.id < b.id ? -1 : 1));
      no.sinal = Math.sign(no.valorCentavos);
      if (!no.id.startsWith("LANCAMENTO:")) no.percentualDoBruto = total > 0 ? participacoes([no.valorCentavos], total)?.[0] ?? null : null;
      return no;
    };
    return raizes.map(limpar).sort((a, b) => Math.abs(b.valorCentavos) - Math.abs(a.valorCentavos));
  }

  // ---------------------------------------------------------------- DRE
  const bruto = ativos.filter(LINHAS[0].filtro).reduce((s, l) => somar(s, l.valorCentavos), 0);
  const indicador = (codigo, nome, descricao, formula, valor, componentes, extra = {}) => ({
    codigo, nome, descricao, competencia: comp, organizacaoId: p.escopo.organizacaoId, unidadeId: p.escopo.unidadeId, formula,
    valorCentavos: temRegistros ? valor : null, unidade: "BRL_CENTAVOS", componentes, metodologia: METODOLOGIA, situacao: situacaoDe(codigo),
    pendencias: pendencias.filter((x) => x.afeta.includes(codigo)), apuradoEm: p.apuradoEm,
    percentualDoBruto: temRegistros && bruto > 0 ? participacoes([valor], bruto)[0] : null, ...extra,
  });

  // Atribuição a canal (vínculo documental, nunca rateio) — usada nas deduções gerenciais e no líquido por canal.
  const doAgregadoOuVenda = (l) => l.origem?.tipo === TIPO.PROPOSTA || l.origem?.tipo === TIPO.VENDA;
  // doc 39: retenções/ajustes de um RECEBÍVEL cuja receita tem canal (ex.: demonstrativo oficial do iFood) pertencem a esse
  // canal — vínculo documental (o mesmo recebível), nunca rateio.
  const canalDoRecebivel = new Map(ativos.filter((l) => l.origem?.tipo === TIPO.RECEBIVEL && l.natureza === N.RECEITA && l.canal).map((l) => [l.origem.id, l.canal]));
  const canalDe = (l) => (l.canal ? l.canal : l.origem?.tipo === TIPO.RECEBIVEL && canalDoRecebivel.has(l.origem.id) ? canalDoRecebivel.get(l.origem.id)
    : (l.natureza === N.RECEITA && l.classificacao === K.RECEITA_OPERACIONAL) || (l.natureza === N.DEDUCAO && doAgregadoOuVenda(l)) ? SEM_CANAL : null);
  // Custo do canal (estrutura de apresentação): despesa comercial/de plataforma/de processamento/de marketing LIGADA a um canal
  // de venda, ou taxa de processamento de pagamento (maquininha, mesmo sem canal). Despesa geral (ex.: publicidade da loja sem
  // canal) continua em Despesas Operacionais. Entrega Sob Demanda e entregadores ficam onde estão.
  const sobGrupoQueFica = (l) => { // ascendência no plano de contas (categoria criada pela empresa sob "Despesas de franquia")
    for (let c = categorias.get(l.categoriaId) ?? porCodigo.get(l.categoria), n = 0; c && n < 8; c = c.paiId ? categorias.get(c.paiId) : null, n += 1) if (FICAM_NAS_DESPESAS.has(c.codigo)) return true;
    return false;
  };
  const ehCustoDeCanal = (l) => naDre(l) && l.natureza === N.DESPESA && CLASSIFICACOES_DE_CUSTO_DE_CANAL.includes(l.classificacao) && !ficaNasDespesas(l) && !sobGrupoQueFica(l)
    && ((canalDe(l) !== null && canalDe(l) !== SEM_CANAL) || l.classificacao === K.DESPESAS_RECEBIMENTO_PROCESSAMENTO);
  const grupoDeDeducao = (l) => { const c = canalDe(l); return c && c !== SEM_CANAL ? c : l.natureza === N.DESPESA ? MEIOS_DE_PAGAMENTO : SEM_CANAL; };
  const linhasDaApuracao = LINHAS.map((def) => (def.codigo === "DEDUCOES_COMERCIAIS" ? { ...def, filtro: (l) => def.filtro(l) || ehCustoDeCanal(l) }
    : def.codigo === "DESPESAS_OPERACIONAIS" ? { ...def, filtro: (l) => def.filtro(l) && !ehCustoDeCanal(l) } : def));
  /** Loja do lançamento do iFood (multi-loja): a chave oficial traz a loja quando não é a principal. */
  const lojaDe = (l) => l.loja ?? l.conciliacaoIfood?.loja ?? null;

  /** Deduções por canal → (loja, quando houver mais de uma) → categoria → lançamento. Cada lançamento aparece uma vez. */
  function arvoreDeDeducoes(lancs, total) {
    const pct = (v) => (total > 0 ? participacoes([v], total)?.[0] ?? null : null);
    const ordenar = (a, b) => Math.abs(b.valorCentavos) - Math.abs(a.valorCentavos) || (a.id < b.id ? -1 : 1);
    const porCategoria = (ls, prefixo) => {
      const cats = new Map();
      for (const l of ls) {
        const cat = categorias.get(l.categoriaId) ?? porCodigo.get(l.categoria);
        const k = cat?.codigo ?? l.categoria;
        if (!cats.has(k)) cats.set(k, { cat, ls: [] });
        cats.get(k).ls.push(l);
      }
      return [...cats.entries()].map(([k, { cat, ls: doGrupo }]) => {
        const folhas = doGrupo.map((l) => folha(l, -1, total)).sort(ordenar);
        const valor = folhas.reduce((s, f) => somar(s, f.valorCentavos), 0);
        return { id: `${prefixo}:CATEGORIA:${k}`, nome: cat?.nome ?? k, natureza: cat?.natureza ?? null, valorCentavos: valor, sinal: Math.sign(valor), origem: null,
          situacao: k === "DESCONTOS_A_CLASSIFICAR" ? "PENDENTE_DE_CLASSIFICACAO" : "REGISTRADO",
          referencias: { categoria: k, classificacaoOriginal: doGrupo[0]?.classificacao ?? null, naturezaOriginal: doGrupo[0]?.natureza ?? null }, filhos: folhas, percentualDoBruto: pct(valor) };
      }).sort(ordenar);
    };
    const grupos = new Map();
    for (const l of lancs) { const g = grupoDeDeducao(l); if (!grupos.has(g)) grupos.set(g, []); grupos.get(g).push(l); }
    return [...grupos.entries()].map(([g, ls]) => {
      const lojas = [...new Set(ls.map(lojaDe))];
      const filhos = lojas.length > 1
        ? lojas.map((loja) => {
          const daLoja = porCategoria(ls.filter((l) => lojaDe(l) === loja), `CANAL:${g}:LOJA:${loja ?? "PRINCIPAL"}`);
          const valor = daLoja.reduce((s, f) => somar(s, f.valorCentavos), 0);
          return { id: `CANAL:${g}:LOJA:${loja ?? "PRINCIPAL"}`, nome: loja ?? "Loja principal", natureza: null, valorCentavos: valor, sinal: Math.sign(valor), origem: null, situacao: "REGISTRADO", referencias: { canal: g, loja }, filhos: daLoja, percentualDoBruto: pct(valor) };
        }).sort(ordenar)
        : porCategoria(ls, `CANAL:${g}`);
      const valor = filhos.reduce((s, f) => somar(s, f.valorCentavos), 0);
      return { id: `CANAL:${g}`, nome: NOME_DO_GRUPO_DE_DEDUCAO[g] ?? g, natureza: null, valorCentavos: valor, sinal: Math.sign(valor), origem: null, situacao: "REGISTRADO", referencias: { canal: g }, filhos, percentualDoBruto: pct(valor) };
    }).sort(ordenar);
  }

  const linhas = {};
  for (const def of linhasDaApuracao) {
    const lancs = ativos.filter(def.filtro);
    const sinalDe = def.assinado ? (l) => (l.natureza === N.RECEITA ? 1 : -1) : () => def.sinal;
    const valor = lancs.reduce((s, l) => somar(s, def.assinado ? assinado(l) : def.sinal * l.valorCentavos), 0);
    const deducoes = def.codigo === "DEDUCOES_COMERCIAIS";
    linhas[def.codigo] = indicador(def.codigo, def.nome, deducoes
      ? "Deduções comerciais (descontos, promoções custeadas pela loja, devoluções, tributos sobre vendas) e custos diretamente ligados aos canais de venda (comissões, taxas de transação e de processamento, mensalidades e anúncios das plataformas), por canal. Apresentação gerencial: a classificação original de cada lançamento é preservada."
      : `Soma dos lançamentos ativos da competência em ${def.nome.replace(/^\([^)]*\)\s*/, "")}.`,
    deducoes ? "− Σ deduções comerciais − Σ custos dos canais de venda" : def.assinado ? "Σ receitas − Σ despesas da classificação" : `${def.sinal > 0 ? "+" : "−"} Σ lançamentos da classificação`,
    valor, deducoes ? arvoreDeDeducoes(lancs, bruto) : arvore(lancs, sinalDe, bruto));
    if (deducoes) {
      const comerciais = lancs.filter((l) => l.natureza === N.DEDUCAO).reduce((s, l) => somar(s, l.valorCentavos), 0);
      const custos = lancs.filter(ehCustoDeCanal).reduce((s, l) => somar(s, l.valorCentavos), 0);
      linhas[def.codigo].composicaoGerencial = {
        // Percentuais em centésimos de ponto, arredondamento comum (cada grupo isolado; a soma pode diferir 0,01 do total).
        estrutura: ESTRUTURA_DE_APRESENTACAO, deducoesComerciaisCentavos: comerciais, custosDosCanaisCentavos: custos,
        porGrupo: linhas[def.codigo].componentes.map((g) => ({ grupo: g.referencias.canal, nome: g.nome, valorCentavos: -g.valorCentavos, percentualDoBruto: bruto > 0 ? centesimosArredondados(-g.valorCentavos, bruto) : null })),
        observacao: "Receita líquida GERENCIAL (depois dos custos dos canais): não é a receita líquida da DRE contábil tradicional. Os custos dos canais continuam classificados como despesa no plano de contas; só a apresentação muda.",
      };
    }
  }
  const v = (c) => linhas[c].valorCentavos ?? 0;
  const receitaLiquida = somar(v("FATURAMENTO_BRUTO_PROPRIO"), v("DEDUCOES_COMERCIAIS"));
  const aposCustos = somar(receitaLiquida, v("CUSTOS_OPERACIONAIS"));
  const resultado = somar(aposCustos, v("DESPESAS_OPERACIONAIS"), v("RESULTADO_FINANCEIRO"), v("DEMAIS_EFEITOS_GERENCIAIS"));
  const subtotal = (codigo, nome, formula, valor, partes) => indicador(codigo, nome, formula, formula, valor, partes.map((c) => ({ id: `LINHA:${c}`, nome: linhas[c]?.nome ?? c, valorCentavos: linhas[c]?.valorCentavos ?? 0, sinal: Math.sign(linhas[c]?.valorCentavos ?? 0), referencias: { indicador: c }, filhos: [] })));
  linhas.RECEITA_LIQUIDA_COMERCIAL = subtotal("RECEITA_LIQUIDA_COMERCIAL", "(=) Receita Líquida Gerencial", "Faturamento Bruto Próprio − Deduções da Receita (comerciais e custos dos canais de venda)", receitaLiquida, ["FATURAMENTO_BRUTO_PROPRIO", "DEDUCOES_COMERCIAIS"]);
  linhas.RECEITA_LIQUIDA_COMERCIAL.observacao = "Faturamento efetivamente disponível depois dos custos das plataformas de venda, antes do CMV e das despesas da operação. Não é a receita líquida da DRE contábil tradicional.";
  linhas.RESULTADO_APOS_CUSTOS = subtotal("RESULTADO_APOS_CUSTOS", "(=) Lucro Bruto Gerencial", "Receita Líquida Gerencial − Custos Operacionais Gerenciais (CMV)", aposCustos, ["FATURAMENTO_BRUTO_PROPRIO", "DEDUCOES_COMERCIAIS", "CUSTOS_OPERACIONAIS"]);
  linhas.RESULTADO_GERENCIAL = subtotal("RESULTADO_GERENCIAL", "(=) Resultado Gerencial — Sem Ajuste de Estoque", "Resultado Após Custos − Despesas Operacionais ± Resultado Financeiro ± Demais Efeitos", resultado, ["FATURAMENTO_BRUTO_PROPRIO", "DEDUCOES_COMERCIAIS", "CUSTOS_OPERACIONAIS", "DESPESAS_OPERACIONAIS", "RESULTADO_FINANCEIRO", "DEMAIS_EFEITOS_GERENCIAIS"]);
  linhas.RESULTADO_GERENCIAL.observacao = "Resultado gerencial sem ajuste de estoque (compras de insumos pela competência da compra). Não é lucro contábil auditado.";

  // ---------------------------------------------------------------- faturamento bruto por canal (o indicador principal da Visão Geral)
  const receitas = ativos.filter(LINHAS[0].filtro);
  const canais = [...new Set([...CANAIS_PRINCIPAIS, ...receitas.map((l) => l.canal ?? SEM_CANAL)])];
  const componentesDaReceita = (lancs) => {
    const soma = { produtos: 0, acrescimos: 0, servicos: 0, agregadoSemDetalhe: 0, semComposicao: 0 };
    for (const l of lancs) {
      const comp2 = l.origem?.tipo === TIPO.VENDA ? vendas.get(l.origem.id)?.composicao : null;
      if (comp2) { soma.produtos = somar(soma.produtos, comp2.itensCentavos); soma.acrescimos = somar(soma.acrescimos, comp2.acrescimosCentavos); soma.servicos = somar(soma.servicos, comp2.servicosCentavos); }
      else if (l.origem?.tipo === TIPO.PROPOSTA) soma.agregadoSemDetalhe = somar(soma.agregadoSemDetalhe, l.valorCentavos);
      else soma.semComposicao = somar(soma.semComposicao, l.valorCentavos);
    }
    return soma;
  };
  const porCanal = canais.map((canal) => {
    const lancs = receitas.filter((l) => (l.canal ?? SEM_CANAL) === canal);
    const valor = lancs.reduce((s, l) => somar(s, l.valorCentavos), 0);
    return {
      canal, comprovado: canal !== SEM_CANAL, valorCentavos: temRegistros ? valor : null, percentualDoBruto: temRegistros && bruto > 0 ? participacoes([valor], bruto)[0] : null,
      componentes: componentesDaReceita(lancs), registros: lancs.map((l) => l.id).sort(),
      observacao: canal === SEM_CANAL ? "Receita de relatório agregado sem canal comprovado: nunca é atribuída a Balcão ou outro canal por exclusão." : null,
    };
  });
  const faturamentoBruto = { ...linhas.FATURAMENTO_BRUTO_PROPRIO, nome: "Faturamento Bruto Próprio", porCanal, componentesDaReceita: componentesDaReceita(receitas) };

  // ---------------------------------------------------------------- líquido gerencial por canal (leitura analítica, sem novos lançamentos)
  // Atribuição a canal: lançamento com canal → aquele canal. Sem canal: só a RECEITA agregada e as deduções ligadas a
  // ela (ou a venda sem canal) vão para NAO_IDENTIFICADO; o resto (custos, despesas gerais, financeiro, demais efeitos,
  // deduções avulsas) é NÃO ATRIBUÍDO — nunca é empurrado para um canal.
  const liquidoPorCanal = canais.map((canal) => {
    const doCanal = ativos.filter((l) => canalDe(l) === canal && l.natureza !== N.PATRIMONIAL && naDre(l));
    const brutoC = doCanal.filter(LINHAS[0].filtro).reduce((s, l) => somar(s, l.valorCentavos), 0);
    const deducoesC = doCanal.filter((l) => l.natureza === N.DEDUCAO).reduce((s, l) => somar(s, l.valorCentavos), 0);
    const despesasC = doCanal.filter((l) => l.natureza === N.DESPESA);
    const porNatureza = {};
    for (const l of despesasC) porNatureza[l.classificacao] = somar(porNatureza[l.classificacao] ?? 0, l.valorCentavos);
    const totalDespesas = despesasC.reduce((s, l) => somar(s, l.valorCentavos), 0);
    // Receitas do canal FORA do bruto (ressarcimentos e outros efeitos gerenciais, resultado financeiro): estão na DRE e pertencem ao canal por
    // vínculo documental; sem esta parcela a decomposição por canal ficava abaixo da DRE (ex.: ressarcimentos do iFood). As despesas desse tipo já
    // entram em `despesasC` (natureza DESPESA).
    const outrasReceitasC = doCanal.filter((l) => l.natureza === N.RECEITA && [K.OUTROS_EFEITOS_GERENCIAIS, K.DESPESAS_FINANCEIRAS].includes(l.classificacao)).reduce((s, l) => somar(s, l.valorCentavos), 0);
    // Estrutura gerencial: deduções do canal = comerciais + custos do canal; o resto das despesas atribuídas (ex.: entrega sob demanda) segue como despesa.
    const custosDoCanalC = despesasC.filter(ehCustoDeCanal).reduce((s, l) => somar(s, l.valorCentavos), 0);
    const deducoesGerenciaisC = somar(deducoesC, custosDoCanalC);
    return {
      canal, brutoCentavos: brutoC, deducoesCentavos: deducoesC, custosDoCanalCentavos: custosDoCanalC, deducoesGerenciaisCentavos: deducoesGerenciaisC,
      receitaLiquidaGerencialCentavos: temRegistros ? subtrair(brutoC, deducoesGerenciaisC) : null, outrasDespesasDoCanalCentavos: subtrair(totalDespesas, custosDoCanalC), despesasAtribuidasCentavos: totalDespesas, despesasPorClassificacao: porNatureza, outrasReceitasDoCanalCentavos: outrasReceitasC,
      liquidoGerencialCentavos: temRegistros ? somar(subtrair(subtrair(brutoC, deducoesC), totalDespesas), outrasReceitasC) : null,
      registros: doCanal.map((l) => l.id).sort(),
    };
  });
  const repassesPorProcessador = {};
  for (const r of d.recebiveis.filter((x) => x.competencia === comp && x.situacao !== "CANCELADA")) {
    const k = r.processador;
    const a = (repassesPorProcessador[k] ??= { brutoCentavos: 0, ajustesCentavos: 0, liquidadoCentavos: 0, saldoCentavos: 0, recebiveis: 0 });
    a.brutoCentavos = somar(a.brutoCentavos, r.valorBaseCentavos); a.ajustesCentavos = somar(a.ajustesCentavos, r.ajustesCentavos);
    a.liquidadoCentavos = somar(a.liquidadoCentavos, r.liquidadoCentavos); a.saldoCentavos = somar(a.saldoCentavos, r.saldoCentavos); a.recebiveis += 1;
  }
  // Reconciliação com a DRE: Σ líquidos por canal + componentes NÃO ATRIBUÍDOS (por linha da DRE) = resultado gerencial.
  const naoAtribuidos = {};
  for (const def of linhasDaApuracao) {
    const lancs = ativos.filter((l) => def.filtro(l) && canalDe(l) === null);
    const valor = lancs.reduce((s2, l) => somar(s2, def.assinado ? assinado(l) : def.sinal * l.valorCentavos), 0);
    if (lancs.length) naoAtribuidos[def.codigo] = { valorCentavos: valor, registros: lancs.map((l) => l.id).sort() };
  }
  const somaCanais = liquidoPorCanal.reduce((s2, x) => somar(s2, x.liquidoGerencialCentavos ?? 0), 0);
  const somaNaoAtribuidos = Object.values(naoAtribuidos).reduce((s2, x) => somar(s2, x.valorCentavos), 0);
  const reconciliacaoComDre = temRegistros ? {
    somaDosCanaisCentavos: somaCanais, naoAtribuidos, somaNaoAtribuidosCentavos: somaNaoAtribuidos,
    totalReconciliadoCentavos: somar(somaCanais, somaNaoAtribuidos), resultadoDaDreCentavos: resultado,
    reconcilia: somar(somaCanais, somaNaoAtribuidos) === resultado,
    observacao: "A DRE é a referência do resultado. A decomposição por canal reconcilia por canais identificados, sem canal e componentes não atribuídos.",
  } : null;
  const faturamentoLiquido = indicador("FATURAMENTO_LIQUIDO_GERENCIAL", "Faturamento Líquido Gerencial", "Por canal: bruto próprio − deduções do canal − despesas atribuídas ao canal. Leitura analítica: não é receita nem lançamento.",
    "Σ canal (bruto − deduções − despesas atribuídas)", liquidoPorCanal.reduce((s, c) => somar(s, c.liquidoGerencialCentavos ?? 0), 0), [], {
      porCanal: liquidoPorCanal, reconciliacaoComDre,
      reconciliacaoComRepasses: { porProcessador: repassesPorProcessador, observacao: "Recebíveis e repasses são apresentados à parte: o líquido gerencial não é o depósito bancário." },
    });

  // ---------------------------------------------------------------- cada R$ 100 faturados
  const grupos = [
    ["DEDUCOES_COMERCIAIS", -v("DEDUCOES_COMERCIAIS")], ["CUSTOS_OPERACIONAIS", -v("CUSTOS_OPERACIONAIS")], ["DESPESAS_OPERACIONAIS", -v("DESPESAS_OPERACIONAIS")],
    ["RESULTADO_FINANCEIRO", -v("RESULTADO_FINANCEIRO")], ["DEMAIS_EFEITOS_GERENCIAIS", -v("DEMAIS_EFEITOS_GERENCIAIS")], ["RESULTADO_GERENCIAL", resultado],
  ];
  const partes = temRegistros ? participacoes(grupos.map((g) => g[1]), bruto) : null;
  const cadaCem = {
    baseCentavos: temRegistros ? bruto : null,
    limitacao: !temRegistros ? "Sem registros na competência: valor desconhecido." : bruto <= 0 ? "Faturamento bruto zero: percentuais não se aplicam." : null,
    grupos: grupos.map(([codigo, valor], i) => {
      // Exato em milionésimos de ponto percentual (valor × 100.000.000 / bruto, truncado) para mostrar o arredondamento.
      const exato = partes ? Number((BigInt(valor) * 100000000n) / BigInt(bruto)) : null;
      return {
        codigo, valorCentavos: temRegistros ? valor : null, centesimosDePonto: partes ? partes[i] : null, percentual: partes ? comoPercentual(partes[i]) : null,
        exatoMilionesimosDePonto: exato, diferencaDeArredondamentoMilionesimos: partes ? partes[i] * 10000 - exato : null, acimaDeCem: partes ? Math.abs(partes[i]) > 10000 : false,
      };
    }),
    prejuizo: temRegistros && resultado < 0,
    regra: "Grupos = componentes econômicos (sem subtotais). Participação no faturamento bruto, exibida com 2 casas por maior resto (soma exatamente 100,00%); o exato e a diferença de arredondamento acompanham cada grupo. Prejuízo é parte negativa; nenhum valor é alterado para a barra fechar.",
  };

  const fora = ativos.filter((l) => l.natureza === N.PATRIMONIAL);
  const dre = {
    titulo: "DRE Gerencial — Resultado Gerencial Sem Ajuste de Estoque", competencia: comp, metodologia: METODOLOGIA, estrutura: ESTRUTURA_DE_APRESENTACAO, estadoDaCompetencia: estadoComp,
    linhas: ["FATURAMENTO_BRUTO_PROPRIO", "DEDUCOES_COMERCIAIS", "RECEITA_LIQUIDA_COMERCIAL", "CUSTOS_OPERACIONAIS", "RESULTADO_APOS_CUSTOS", "DESPESAS_OPERACIONAIS", "RESULTADO_FINANCEIRO", "DEMAIS_EFEITOS_GERENCIAIS", "RESULTADO_GERENCIAL"].map((c) => linhas[c]),
    foraDoResultado: {
      patrimoniais: fora.map((l) => ({ lancamentoId: l.id, categoria: l.categoria, valorCentavos: l.valorCentavos })),
      aClassificar: ativos.filter((l) => !naDre(l)).map((l) => ({ lancamentoId: l.id, categoria: l.categoria, descricao: l.descricao ?? null, valorCentavos: l.valorCentavos })),
      observacao: "Principal de empréstimo, aportes e imobilizado não entram no resultado. Despesas a classificar ficam fora até a natureza ser comprovada.",
    },
  };
  const entradas = [...ativos.map((l) => [TIPO.LANCAMENTO, l.id, l.versao, l.valorCentavos]), ...pendencias.map((x) => ["PENDENCIA", x.tipo, x.valorCentavos ?? null])].sort((a, b) => (`${a[0]}${a[1]}` < `${b[0]}${b[1]}` ? -1 : 1));
  const completude = completudeDoMes(ativos, comp, diaDeBrasilia(p.apuradoEm));
  return {
    competencia: comp, escopo: p.escopo, apuradoEm: p.apuradoEm, metodologia: METODOLOGIA,
    indicadores: { FATURAMENTO_BRUTO_PROPRIO: faturamentoBruto, FATURAMENTO_LIQUIDO_GERENCIAL: faturamentoLiquido, ...Object.fromEntries(Object.entries(linhas).filter(([k]) => k !== "FATURAMENTO_BRUTO_PROPRIO")) },
    dre, cadaCem, pendencias, entradas,
    // Fora da impressão (entradas): só informa lacunas; não muda número nem versão homologada.
    completude,
    // Painel de integridade (rodada final 03/12): o que falta por grupo, respeitando a empresa. Também fora da impressão.
    integridade: integridadeDaDre({ ativos, competencia: comp, completude, codigosDoPlano: new Set(porCodigo.keys()), estadoCompetencia: estadoComp, pendencias, brutoCentavos: bruto }),
  };
}
