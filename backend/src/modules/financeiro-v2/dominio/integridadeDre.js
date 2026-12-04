// Financeiro 3.0 (rodada final, 03/12/2026) — PAINEL DE INTEGRIDADE DA DRE.
//
// A auditoria mostrou que o maior problema da DRE é a INCOMPLETUDE: receita de parte do mês, royalties de só duas semanas,
// tributo ausente, lançamento gigante com contrapartida "erro de digitação". Este módulo diz O QUE falta e ONDE conferir —
// por grupo, respeitando a empresa (royalties e AFSB só se existem no plano da unidade). Puro e só informativo:
//   - não estima, não lança e não muda nenhum número;
//   - fica FORA da impressão da apuração (versões homologadas não mudam);
//   - categoria sem lançamento NÃO é automaticamente erro: cada item diz se a ausência é esperada (não se aplica),
//     comprovada (competência homologada), indisponível (mês em curso) ou se precisa de revisão.
import { CLASSIFICACAO as K, NATUREZA_LANCAMENTO as N } from "./catalogos.js";

export const SITUACAO_ITEM = Object.freeze({
  PRESENTE: "PRESENTE",
  AUSENCIA_ESPERADA: "AUSENCIA_ESPERADA",
  AUSENCIA_COMPROVADA: "AUSENCIA_COMPROVADA",
  INDISPONIVEL: "INDISPONIVEL",
  REVISAR: "REVISAR",
});
const I = SITUACAO_ITEM;
export const ESTADO_DRE = Object.freeze({ PROVISORIA: "PROVISORIA", EM_REVISAO: "EM_REVISAO", HOMOLOGADA: "HOMOLOGADA" });

const ROTULO_CANAL = { BALCAO: "Balcão", IFOOD: "iFood", NOVENTA_E_NOVE_FOOD: "99Food", ANOTA_AI: "Anota Aí", OUTRO: "Outros canais" };
// A tela troca #/saipos por #/swf na unidade com SWF (o domínio não conhece o sistema de loja).
const ORIGEM_DO_CANAL = { BALCAO: ["#/saipos?aba=importacoes", "Importações do sistema de loja"], ANOTA_AI: ["#/saipos?aba=importacoes", "Importações SAIPOS"], IFOOD: ["#/ifood?aba=importacoes", "Importações iFood"], NOVENTA_E_NOVE_FOOD: ["#/noventa-e-nove-food?aba=importacoes", "Importações 99Food"] };
const IMPORTACOES = ["#/conferencias", "Importações e Conferências"];
const ultimoDia = (comp) => { const [a, m] = comp.split("-").map(Number); return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); };
const br = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
/** Segunda-feira da semana do dia (as cobranças de franquia são semanais). */
const semanaDe = (iso) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
const soma = (lista) => lista.reduce((s, l) => s + l.valorCentavos, 0);
const amostra = (lista, max = 8) => lista.slice(0, max).map((l) => ({ lancamentoId: l.id, descricao: l.descricao ?? l.categoria, valorCentavos: l.valorCentavos, data: l.dataOperacao ?? null, categoria: l.categoria }));
const TAXAS = new Set([K.DESPESAS_RECEBIMENTO_PROCESSAMENTO, K.DESPESAS_PLATAFORMAS]);
const COMISSAO = /^COMISS/;

/**
 * @param {object} e
 * @param {object[]} e.ativos            lançamentos ativos da competência
 * @param {string}   e.competencia       AAAA-MM
 * @param {object}   e.completude        resultado de completudeDoMes
 * @param {Set<string>} e.codigosDoPlano códigos de categoria existentes no plano da unidade
 * @param {string}   e.estadoCompetencia ABERTA | FECHAMENTO_PRELIMINAR | FECHAMENTO_COM_PENDENCIAS | FECHAMENTO_HOMOLOGADO
 * @param {object[]} e.pendencias        pendências da apuração
 * @param {number}   e.brutoCentavos     faturamento bruto próprio do mês
 */
export function integridadeDaDre({ ativos, competencia, completude, codigosDoPlano, estadoCompetencia, pendencias = [], brutoCentavos = 0 }) {
  const homologada = estadoCompetencia === "FECHAMENTO_HOMOLOGADO";
  const fimDoMes = ultimoDia(competencia);
  const emCurso = Boolean(completude?.fimEsperado) && completude.fimEsperado < fimDoMes;
  const receita = ativos.filter((l) => l.natureza === N.RECEITA && l.classificacao === K.RECEITA_OPERACIONAL);
  const temReceita = receita.length > 0;
  const itens = [];
  /** Ausência de um grupo que a empresa TEM: comprovada (homologada), indisponível (mês em curso/sem receita) ou a revisar. */
  const ausencia = (mensagemRevisar, { mensal = true } = {}) => (homologada ? [I.AUSENCIA_COMPROVADA, "Sem lançamentos e competência homologada: ausência conferida no fechamento."]
    : mensal && emCurso ? [I.INDISPONIVEL, "O mês ainda não terminou: a cobrança pode não ter sido emitida."]
      : !temReceita ? [I.INDISPONIVEL, "Sem receita lançada no mês: não há base para conferir."]
        : [I.REVISAR, mensagemRevisar]);
  const item = (codigo, grupo, titulo, situacao, mensagem, origem, extra = {}) => itens.push({ codigo, grupo, titulo, situacao, mensagem, origem: origem ? { rota: origem[0], rotulo: origem[1] } : null, ...extra });

  // ---------------------------------------------------------------- 1. cobertura do faturamento por canal (relatórios)
  const lacunasCanal = new Map((completude?.lacunas ?? []).filter((x) => x.tipo === "RECEITA_DO_CANAL_ATE").map((x) => [x.canal, x]));
  const canais = [...new Set(receita.map((l) => l.canal ?? "OUTRO"))].sort();
  if (!canais.length) item("FATURAMENTO", "COBERTURA", "Faturamento do mês", homologada ? I.AUSENCIA_COMPROVADA : I.REVISAR, homologada ? "Competência homologada sem receita." : "Nenhuma receita lançada: importe os relatórios de vendas do mês.", IMPORTACOES);
  for (const canal of canais) {
    const doCanal = receita.filter((l) => (l.canal ?? "OUTRO") === canal);
    const lac = lacunasCanal.get(canal);
    const dias = new Set(doCanal.map((l) => l.dataOperacao).filter(Boolean));
    item(`FATURAMENTO_${canal}`, "COBERTURA", `Faturamento — ${ROTULO_CANAL[canal] ?? canal}`, lac ? I.REVISAR : I.PRESENTE,
      lac ? `Receita lançada só até ${br(lac.ate)}; o mês vai até ${br(completude.fimEsperado)}. Faltam os relatórios dos dias seguintes.` : `${dias.size} dia(s) com receita, cobertura até ${br(completude?.fimEsperado ?? fimDoMes)}.`,
      ORIGEM_DO_CANAL[canal] ?? IMPORTACOES, { valorCentavos: soma(doCanal), ate: lac?.ate ?? null });
  }

  // ---------------------------------------------------------------- 2. custos e despesas por grupo
  const custos = ativos.filter((l) => l.natureza === N.DESPESA && l.classificacao === K.CUSTOS_OPERACIONAIS);
  if (custos.length) item("CMV", "CUSTOS", "CMV (custos operacionais)", completude?.cmvConfiavel === false ? I.REVISAR : I.PRESENTE, completude?.cmvConfiavel === false ? "Há custos lançados, mas a receita do mês está incompleta: o CMV em % do bruto não é confiável." : `${custos.length} lançamento(s).`, ["#/contas-a-pagar", "Contas a Pagar"], { valorCentavos: soma(custos) });
  else { const [s, m] = ausencia("Há receita e nenhum custo de insumos/embalagens lançado: confira as notas de compra do mês.", { mensal: false }); item("CMV", "CUSTOS", "CMV (custos operacionais)", s, m, ["#/contas-a-pagar", "Contas a Pagar"]); }

  const operacionais = ativos.filter((l) => l.natureza === N.DESPESA && l.classificacao !== K.CUSTOS_OPERACIONAIS && l.classificacao !== K.MOVIMENTACOES_PATRIMONIAIS);
  if (operacionais.length) item("DESPESAS_OPERACIONAIS", "DESPESAS", "Despesas operacionais", I.PRESENTE, `${operacionais.length} lançamento(s).`, ["#/contas-a-pagar", "Contas a Pagar"], { valorCentavos: soma(operacionais) });
  else { const [s, m] = ausencia("Há receita e nenhuma despesa lançada: a margem do mês não é confiável.", { mensal: false }); item("DESPESAS_OPERACIONAIS", "DESPESAS", "Despesas operacionais", s, m, ["#/contas-a-pagar", "Contas a Pagar"]); }

  const pessoal = ativos.filter((l) => l.natureza === N.DESPESA && l.classificacao === K.PESSOAL);
  if (pessoal.length) item("PESSOAL", "DESPESAS", "Despesas com pessoal", I.PRESENTE, `${pessoal.length} lançamento(s).`, ["#/contas-a-pagar", "Contas a Pagar"], { valorCentavos: soma(pessoal) });
  else { const [s, m] = ausencia("Nenhuma despesa com pessoal (salários, benefícios, encargos) lançada: confirme a folha do mês."); item("PESSOAL", "DESPESAS", "Despesas com pessoal", s, m, ["#/contas-a-pagar", "Contas a Pagar"]); }

  // Franquia: só para a empresa que tem a obrigação (categoria no plano). Cobrança SEMANAL: compara as semanas cobertas com as semanas com receita.
  const semanasComReceita = new Set(receita.map((l) => l.dataOperacao).filter(Boolean).map(semanaDe));
  for (const [codigo, titulo] of [["ROYALTIES", "Royalties"], ["FUNDO_DE_PUBLICIDADE_AFSB", "Fundo de publicidade (AFSB)"]]) {
    if (!codigosDoPlano.has(codigo)) { item(codigo, "FRANQUIA", titulo, I.AUSENCIA_ESPERADA, "A empresa não tem esta obrigação (categoria fora do plano da unidade).", null); continue; }
    const lanc = ativos.filter((l) => l.categoria === codigo);
    if (!lanc.length) { const [s, m] = ausencia(`Nenhum lançamento de ${titulo.toLowerCase()} no mês: a cobrança da franqueadora (semanal) precisa ser lançada.`); item(codigo, "FRANQUIA", titulo, s, m, ["#/contas-a-pagar", "Contas a Pagar"]); continue; }
    const semanas = new Set(lanc.map((l) => l.dataOperacao).filter(Boolean).map(semanaDe));
    const faltam = [...semanasComReceita].filter((s) => !semanas.has(s)).sort();
    const pouco = faltam.length > 0 && !homologada;
    item(codigo, "FRANQUIA", titulo, pouco ? I.REVISAR : I.PRESENTE,
      pouco ? `Lançado em ${semanas.size} semana(s); há receita em ${semanasComReceita.size}. Semanas sem cobrança: ${faltam.map(br).join(", ")}.` : `${lanc.length} lançamento(s) em ${semanas.size} semana(s).`,
      ["#/contas-a-pagar", "Contas a Pagar"], { valorCentavos: soma(lanc), semanasSemLancamento: faltam });
  }

  const tributos = ativos.filter((l) => l.classificacao === K.TRIBUTOS || l.categoria === "TRIBUTOS_SOBRE_VENDAS");
  if (tributos.length) item("TRIBUTOS", "TRIBUTOS", "Tributos", I.PRESENTE, `${tributos.length} lançamento(s). Confirme se o período de apuração (DAS) é o desta competência.`, ["#/contas-a-pagar", "Contas a Pagar"], { valorCentavos: soma(tributos), detalhes: amostra(tributos) });
  else { const [s, m] = ausencia("Nenhum tributo lançado (DAS/Simples, ISS, ICMS): confirme o regime tributário e o período de apuração."); item("TRIBUTOS", "TRIBUTOS", "Tributos", s, m, ["#/contas-a-pagar", "Contas a Pagar"]); }

  // Taxas: canal de plataforma/adquirente com receita e nenhuma taxa ou comissão no MESMO canal.
  const taxas = ativos.filter((l) => (l.natureza === N.DESPESA || l.natureza === N.DEDUCAO) && (TAXAS.has(l.classificacao) || COMISSAO.test(l.categoria ?? "")));
  const semTaxa = canais.filter((c) => ["IFOOD", "NOVENTA_E_NOVE_FOOD"].includes(c) && !taxas.some((l) => l.canal === c));
  item("TAXAS", "TAXAS", "Taxas e comissões", semTaxa.length && !homologada ? I.REVISAR : taxas.length ? I.PRESENTE : I.AUSENCIA_ESPERADA,
    semTaxa.length && !homologada ? `Receita de ${semTaxa.map((c) => ROTULO_CANAL[c]).join(" e ")} sem nenhuma taxa ou comissão no canal: aplique a conciliação oficial da plataforma.` : taxas.length ? `${taxas.length} lançamento(s).` : "Sem canal de plataforma com receita: sem taxas a conferir.",
    semTaxa.length ? ORIGEM_DO_CANAL[semTaxa[0]] : ["#/operadoras-taxas", "Operadoras e Taxas"], { valorCentavos: taxas.length ? soma(taxas) : null });

  // ---------------------------------------------------------------- 3. lançamentos inconsistentes
  // Valor NEGATIVO numa despesa/dedução sem reversão tipada (contrapartida de correção), ou lançamento maior que o faturamento do mês.
  const negativos = ativos.filter((l) => (l.natureza === N.DESPESA || l.natureza === N.DEDUCAO) && l.valorCentavos < 0 && !l.reversao?.tipo);
  const desproporcionais = brutoCentavos > 0 ? ativos.filter((l) => l.natureza !== N.RECEITA && l.natureza !== N.PATRIMONIAL && Math.abs(l.valorCentavos) > brutoCentavos) : [];
  const inconsistentes = [...new Map([...negativos, ...desproporcionais].map((l) => [l.id, l])).values()];
  item("INCONSISTENCIAS", "QUALIDADE", "Lançamentos inconsistentes", inconsistentes.length ? I.REVISAR : I.PRESENTE,
    inconsistentes.length ? `${inconsistentes.length} lançamento(s): valor negativo em despesa sem reversão registrada ou valor maior que o faturamento do mês. Corrija por cancelamento/estorno auditável.` : "Nenhum valor negativo sem reversão nem lançamento desproporcional.",
    ["#/conferencias", "Central de Conferências"], { quantidade: inconsistentes.length, detalhes: amostra(inconsistentes) });

  // ---------------------------------------------------------------- 4. classificação, conciliação e competência
  const aClassificar = pendencias.filter((p) => p.gravidade === "CLASSIFICACAO");
  item("CLASSIFICACAO", "QUALIDADE", "Pendências de classificação", aClassificar.length ? I.REVISAR : I.PRESENTE,
    aClassificar.length ? `${aClassificar.length} item(ns) sem natureza comprovada (fora do resultado ou provisórios).` : "Nada a classificar.", ["#/conferencias", "Central de Conferências"], { quantidade: aClassificar.length, valorCentavos: aClassificar.length ? aClassificar.reduce((s, p) => s + (p.valorCentavos ?? 0), 0) : null });
  const conciliacao = pendencias.filter((p) => p.gravidade !== "CLASSIFICACAO");
  item("CONCILIACOES", "QUALIDADE", "Conciliações e propostas pendentes", conciliacao.length ? I.REVISAR : I.PRESENTE,
    conciliacao.length ? `${conciliacao.length} pendência(s): propostas não aplicadas, repasses em conferência ou sobreposições.` : "Sem conciliações pendentes na apuração.", ["#/conferencias", "Central de Conferências"], { quantidade: conciliacao.length });
  const foraDoMes = ativos.filter((l) => l.natureza !== N.RECEITA && l.dataOperacao && l.dataOperacao.slice(0, 7) < competencia);
  item("COMPETENCIAS", "QUALIDADE", "Competências", foraDoMes.length && !homologada ? I.REVISAR : I.PRESENTE,
    foraDoMes.length && !homologada ? `${foraDoMes.length} despesa(s) com data de operação anterior ao mês: confirme se pertencem a esta competência (ex.: tributo do mês anterior).` : "Datas de operação compatíveis com a competência.",
    ["#/lancamentos", "Lançamentos"], { quantidade: foraDoMes.length, detalhes: amostra(foraDoMes) });

  const contagem = Object.fromEntries(Object.values(I).map((s) => [s, itens.filter((x) => x.situacao === s).length]));
  const estado = homologada ? ESTADO_DRE.HOMOLOGADA : ["FECHAMENTO_PRELIMINAR", "FECHAMENTO_COM_PENDENCIAS"].includes(estadoCompetencia) ? ESTADO_DRE.EM_REVISAO : ESTADO_DRE.PROVISORIA;
  return {
    estado,
    motivoDoEstado: estado === ESTADO_DRE.HOMOLOGADA ? "Competência homologada: os números são os do fechamento." : estado === ESTADO_DRE.EM_REVISAO ? "Fechamento em andamento: os números podem mudar até a homologação." : `Competência aberta${contagem.REVISAR ? ` com ${contagem.REVISAR} item(ns) a revisar` : ""}: resultado provisório.`,
    itens, contagem,
    observacao: "Só aponta o que falta ou parece inconsistente; nenhum valor é estimado nem alterado. Categoria sem lançamento não é erro por si: veja a situação de cada item.",
  };
}
