// DESPESAS COMPARTILHADAS ENTRE EMPRESAS DO GRUPO — regras PURAS (Financeiro 3.0, 06/12/2026).
//
// Duas ou mais empresas dividem a MESMA cobrança de um fornecedor (aluguel, água, energia do mesmo ponto comercial).
// Princípios:
//   * Cada empresa reconhece na DRE só a SUA parte (uma conta a pagar por empresa, da sua parte). O valor integral da
//     cobrança é um fato da cobrança, não despesa de quem pagou.
//   * Regra por relação autorizada nas empresas participantes: percentual fixo, valor fixo ou VARIÁVEL POR COBRANÇA (as
//     partes vêm da evidência de cada cobrança). Nada de percentual inventado: sem regra fixa, a divisão é informada.
//   * Três modalidades de acerto: cada empresa paga a sua parte; uma paga tudo e RECEBE ANTES a parte da outra (antecipação,
//     sem obrigação entre empresas); uma paga tudo e é REEMBOLSADA DEPOIS (pelo Contas entre Empresas, que já existe).
//   * Diferença residual (cobrança × soma das partes, ou banco × cobrança) fica SEPARADA e pendente: nunca é absorvida,
//     nunca vira juros/multa presumidos.
//   * Percentuais em PONTOS-BASE inteiros (7500 = 75,00%): sem ponto flutuante.
import { CODIGO, falhar } from "./erros.js";
import { exigirCentavos, ratear, somarLista, subtrair } from "./dinheiro.js";
import { exigirData, competenciaDe } from "./tempo.js";
import { exigirTexto, exigirUuid, semCamposDesconhecidos } from "./validacao.js";
import { palavrasDoNome } from "./extratoXPagamentos.js";

export const CEM_POR_CENTO_BP = 10000;
export const TIPO_DIVISAO = Object.freeze({ PERCENTUAL_FIXO: "PERCENTUAL_FIXO", VALOR_FIXO: "VALOR_FIXO", VARIAVEL_POR_COBRANCA: "VARIAVEL_POR_COBRANCA" });
export const ROTULO_DIVISAO = Object.freeze({ PERCENTUAL_FIXO: "Percentual fixo", VALOR_FIXO: "Valor fixo", VARIAVEL_POR_COBRANCA: "Variável por cobrança (pela evidência)" });
export const MODALIDADE = Object.freeze({ CADA_UM_PAGA: "CADA_UM_PAGA", ANTECIPACAO: "ANTECIPACAO", REEMBOLSO_POSTERIOR: "REEMBOLSO_POSTERIOR" });
export const ROTULO_MODALIDADE = Object.freeze({
  CADA_UM_PAGA: "Cada empresa paga a sua parte",
  ANTECIPACAO: "Uma paga tudo e recebe ANTES a parte da outra",
  REEMBOLSO_POSTERIOR: "Uma paga tudo e é reembolsada DEPOIS (Contas entre Empresas)",
});
export const FORMA_PAGAMENTO = Object.freeze(["PIX", "BOLETO", "CONVENIO", "DINHEIRO", "TRANSFERENCIA", "CARTAO", "OUTRA"]);
/** Diferença por parte aceita como ARREDONDAMENTO de percentual fixo (o centavo que sobra numa divisão). */
export const TOLERANCIA_ARREDONDAMENTO_CENTAVOS = 1;
export const MAX_PARTICIPANTES = 5;

export const chaveDoEscopo = (e) => `${String(e?.organizacaoId ?? "").toLowerCase()}|${String(e?.unidadeId ?? "").toLowerCase()}`;
const mesmoEscopo = (a, b) => chaveDoEscopo(a) === chaveDoEscopo(b);
/** Palavras do fornecedor (para reconhecer a linha do extrato). Ordenadas: a chave não depende da ordem digitada. */
export const chaveDoFornecedor = (nome) => [...new Set(palavrasDoNome(nome ?? ""))].sort().join(" ");

/** Percentual observado de uma parte em pontos-base (metade para cima). */
export function percentualObservadoBp(parteCentavos, integralCentavos) {
  if (!(integralCentavos > 0)) return null;
  const n = BigInt(parteCentavos) * BigInt(CEM_POR_CENTO_BP);
  const d = BigInt(integralCentavos);
  const q = n / d; const r = n % d;
  return Number(r * 2n >= d ? q + 1n : q);
}
export const formatarBp = (bp) => { if (bp === null || bp === undefined) return "—"; const t = String(bp).padStart(3, "0"); return `${t.slice(0, -2)},${t.slice(-2)}%`; };

function participante(p, i, tipoDivisao) {
  semCamposDesconhecidos(p ?? {}, ["organizacaoId", "unidadeId", "nome", "percentualBp", "valorFixoCentavos"], `participantes[${i}]`);
  const r = { organizacaoId: exigirUuid(p.organizacaoId, `participantes[${i}].organizacaoId`), unidadeId: exigirUuid(p.unidadeId, `participantes[${i}].unidadeId`), nome: exigirTexto(p.nome, `participantes[${i}].nome`, { max: 200 }), percentualBp: null, valorFixoCentavos: null };
  if (tipoDivisao === TIPO_DIVISAO.PERCENTUAL_FIXO) {
    if (!Number.isSafeInteger(p.percentualBp) || p.percentualBp <= 0 || p.percentualBp >= CEM_POR_CENTO_BP) falhar(CODIGO.ENTRADA_INVALIDA, "Percentual de cada empresa entre 0,01% e 99,99% (em pontos-base).", { campo: `participantes[${i}].percentualBp` });
    r.percentualBp = p.percentualBp;
  } else if (p.percentualBp !== undefined && p.percentualBp !== null) {
    falhar(CODIGO.ENTRADA_INVALIDA, "Percentual só se informa na divisão por percentual fixo (nunca se aplica percentual por fora da regra).", { campo: `participantes[${i}].percentualBp` });
  }
  if (tipoDivisao === TIPO_DIVISAO.VALOR_FIXO) r.valorFixoCentavos = exigirCentavos(p.valorFixoCentavos, `participantes[${i}].valorFixoCentavos`, { positivo: true });
  else if (p.valorFixoCentavos !== undefined && p.valorFixoCentavos !== null) falhar(CODIGO.ENTRADA_INVALIDA, "Valor fixo só na divisão por valor fixo.", { campo: `participantes[${i}].valorFixoCentavos` });
  return r;
}

/**
 * Regra da relação compartilhada (uma versão, com vigência). Devolve a forma normalizada: participantes em ordem estável,
 * a pagadora habitual entre os participantes e o acerto coerente com a pagadora.
 */
export function validarRegra(e) {
  semCamposDesconhecidos(e ?? {}, ["participantes", "categoria", "fornecedorNome", "tipoDivisao", "pagadora", "formaPagamento", "formaAcerto", "vigenciaInicio", "vigenciaFim", "evidencias", "observacao", "chave"], "regra");
  const tipoDivisao = String(e.tipoDivisao ?? "");
  if (!Object.hasOwn(TIPO_DIVISAO, tipoDivisao)) falhar(CODIGO.ENTRADA_INVALIDA, "Tipo de divisão: percentual fixo, valor fixo ou variável por cobrança.", { campo: "tipoDivisao" });
  if (!Array.isArray(e.participantes) || e.participantes.length < 2 || e.participantes.length > MAX_PARTICIPANTES) falhar(CODIGO.ENTRADA_INVALIDA, `Uma despesa compartilhada tem de 2 a ${MAX_PARTICIPANTES} empresas participantes.`, { campo: "participantes" });
  const participantes = e.participantes.map((p, i) => participante(p, i, tipoDivisao)).sort((a, b) => chaveDoEscopo(a).localeCompare(chaveDoEscopo(b)));
  if (new Set(participantes.map(chaveDoEscopo)).size !== participantes.length) falhar(CODIGO.ENTRADA_INVALIDA, "A mesma empresa aparece duas vezes.", { campo: "participantes" });
  if (tipoDivisao === TIPO_DIVISAO.PERCENTUAL_FIXO && somarLista(participantes, (p) => p.percentualBp) !== CEM_POR_CENTO_BP) falhar(CODIGO.ENTRADA_INVALIDA, "Os percentuais precisam somar exatamente 100,00%.", { campo: "participantes" });
  const formaAcerto = String(e.formaAcerto ?? "");
  if (!Object.hasOwn(MODALIDADE, formaAcerto)) falhar(CODIGO.ENTRADA_INVALIDA, "Forma de acerto: cada uma paga a sua parte, antecipação ou reembolso posterior.", { campo: "formaAcerto" });
  let pagadora = null;
  if (e.pagadora !== undefined && e.pagadora !== null) {
    pagadora = participantes.find((p) => mesmoEscopo(p, e.pagadora));
    if (!pagadora) falhar(CODIGO.ENTRADA_INVALIDA, "A empresa pagadora habitual precisa ser uma das participantes.", { campo: "pagadora" });
  }
  if (formaAcerto !== MODALIDADE.CADA_UM_PAGA && !pagadora) falhar(CODIGO.ENTRADA_INVALIDA, "Antecipação ou reembolso exigem a empresa que paga a cobrança inteira.", { campo: "pagadora" });
  const formaPagamento = String(e.formaPagamento ?? "");
  if (!FORMA_PAGAMENTO.includes(formaPagamento)) falhar(CODIGO.ENTRADA_INVALIDA, `Forma de pagamento: ${FORMA_PAGAMENTO.join(", ")}.`, { campo: "formaPagamento" });
  const vigenciaInicio = exigirData(e.vigenciaInicio, "vigenciaInicio");
  const vigenciaFim = e.vigenciaFim === undefined || e.vigenciaFim === null ? null : exigirData(e.vigenciaFim, "vigenciaFim");
  if (vigenciaFim && vigenciaFim < vigenciaInicio) falhar(CODIGO.ENTRADA_INVALIDA, "O fim da vigência é anterior ao início.", { campo: "vigenciaFim" });
  const fornecedorNome = exigirTexto(e.fornecedorNome, "fornecedorNome", { max: 200 });
  const fornecedorChave = chaveDoFornecedor(fornecedorNome);
  if (!fornecedorChave) falhar(CODIGO.ENTRADA_INVALIDA, "O nome do fornecedor precisa ter ao menos uma palavra que o identifique.", { campo: "fornecedorNome" });
  const evidencias = (Array.isArray(e.evidencias) ? e.evidencias : []).slice(0, 20).map((x, i) => {
    semCamposDesconhecidos(x ?? {}, ["descricao", "documentoId"], `evidencias[${i}]`);
    return { descricao: exigirTexto(x.descricao, `evidencias[${i}].descricao`, { max: 300 }), documentoId: x.documentoId ? exigirUuid(x.documentoId, `evidencias[${i}].documentoId`) : null };
  });
  if (tipoDivisao !== TIPO_DIVISAO.VARIAVEL_POR_COBRANCA && !evidencias.length) falhar(CODIGO.EVIDENCIA_EXIGIDA, "Percentual ou valor fixo precisa de evidência (contrato, acordo ou histórico conferido): sem ela, use variável por cobrança.", { campo: "evidencias" });
  return {
    participantes, categoria: exigirTexto(e.categoria, "categoria", { max: 80 }), fornecedorNome, fornecedorChave, tipoDivisao,
    pagadora: pagadora ? { organizacaoId: pagadora.organizacaoId, unidadeId: pagadora.unidadeId, nome: pagadora.nome } : null,
    formaPagamento, formaAcerto, vigenciaInicio, vigenciaFim, evidencias, observacao: exigirTexto(e.observacao, "observacao", { max: 500, opcional: true }),
  };
}

/** A versão da regra vigente numa data (início ≤ data ≤ fim). Sobreposição é erro de cadastro (nunca escolhida ao acaso). */
export function regraVigente(regras, data) {
  const d = exigirData(data, "data");
  const vigentes = (regras ?? []).filter((r) => r.situacao !== "CANCELADA" && r.vigenciaInicio <= d && (!r.vigenciaFim || r.vigenciaFim >= d));
  if (vigentes.length > 1) falhar(CODIGO.ENTRADA_INVALIDA, "Duas versões da regra valem na mesma data: revise a vigência.", { motivo: "VIGENCIAS_SOBREPOSTAS" });
  return vigentes[0] ?? null;
}

/**
 * Divisão CALCULADA pela regra. Percentual fixo: `ratear` (nenhum centavo criado ou perdido; o centavo que sobra vai ao maior
 * resto). Valor fixo: os valores da regra (a diferença para o integral é RESIDUAL, nunca empurrada para alguém).
 * Variável por cobrança: não há divisão calculada (null) — as partes vêm da evidência.
 */
export function dividirPelaRegra(regra, valorIntegralCentavos) {
  const total = exigirCentavos(valorIntegralCentavos, "valorIntegralCentavos", { positivo: true });
  if (regra.tipoDivisao === TIPO_DIVISAO.VARIAVEL_POR_COBRANCA) return null;
  const valores = regra.tipoDivisao === TIPO_DIVISAO.PERCENTUAL_FIXO ? ratear(total, regra.participantes.map((p) => p.percentualBp)) : regra.participantes.map((p) => p.valorFixoCentavos);
  const partes = regra.participantes.map((p, i) => ({ organizacaoId: p.organizacaoId, unidadeId: p.unidadeId, nome: p.nome, valorCentavos: valores[i] }));
  const soma = somarLista(partes, (p) => p.valorCentavos);
  if (soma > total) falhar(CODIGO.ENTRADA_INVALIDA, "Os valores fixos da regra passam do valor integral da cobrança: revise a cobrança ou a regra.", { campo: "valorIntegralCentavos", somaCentavos: soma });
  return { partes, residualCentavos: subtrair(total, soma) };
}

/**
 * Cobrança compartilhada (uma cobrança do fornecedor, dividida). Confere as partes informadas contra a regra:
 *   - todas as participantes, cada parte ≥ 0, soma ≤ integral (o que falta é RESIDUAL pendente, nunca rateado sozinho);
 *   - percentual/valor fixo: cada parte igual à calculada, com tolerância de 1 centavo de arredondamento; acima disso só com
 *     justificativa (a divergência fica registrada na cobrança);
 *   - variável: as partes são as da evidência (obrigatória).
 */
export function validarCobranca(regra, e) {
  semCamposDesconhecidos(e ?? {}, ["relacaoId", "descricao", "competencia", "dataEmissao", "vencimento", "valorIntegralCentavos", "partes", "modalidade", "pagadora", "evidencias", "justificativaDivergencia", "chave", "documentoId"], "cobranca");
  const valorIntegralCentavos = exigirCentavos(e.valorIntegralCentavos, "valorIntegralCentavos", { positivo: true });
  const competencia = String(e.competencia ?? "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(competencia)) falhar(CODIGO.ENTRADA_INVALIDA, "Competência no formato AAAA-MM.", { campo: "competencia" });
  const vencimento = exigirData(e.vencimento, "vencimento");
  const dataEmissao = e.dataEmissao ? exigirData(e.dataEmissao, "dataEmissao") : null;
  if (!Array.isArray(e.partes)) falhar(CODIGO.ENTRADA_INVALIDA, "Informe a parte de cada empresa.", { campo: "partes" });
  const informadas = e.partes.map((p, i) => {
    semCamposDesconhecidos(p ?? {}, ["organizacaoId", "unidadeId", "valorCentavos", "obrigacaoId"], `partes[${i}]`);
    return { organizacaoId: exigirUuid(p.organizacaoId, `partes[${i}].organizacaoId`), unidadeId: exigirUuid(p.unidadeId, `partes[${i}].unidadeId`), valorCentavos: exigirCentavos(p.valorCentavos, `partes[${i}].valorCentavos`, { naoNegativo: true }), obrigacaoId: p.obrigacaoId ? exigirUuid(p.obrigacaoId, `partes[${i}].obrigacaoId`) : null };
  });
  if (informadas.length !== regra.participantes.length || regra.participantes.some((r) => informadas.filter((p) => mesmoEscopo(p, r)).length !== 1)) {
    falhar(CODIGO.ENTRADA_INVALIDA, "Informe exatamente uma parte para cada empresa participante da regra.", { campo: "partes" });
  }
  const partes = regra.participantes.map((r) => ({ ...informadas.find((p) => mesmoEscopo(p, r)), nome: r.nome }));
  const soma = somarLista(partes, (p) => p.valorCentavos);
  if (soma > valorIntegralCentavos) falhar(CODIGO.ENTRADA_INVALIDA, "A soma das partes passa do valor integral da cobrança.", { campo: "partes", somaCentavos: soma });
  if (soma === 0) falhar(CODIGO.ENTRADA_INVALIDA, "A cobrança precisa de ao menos uma parte maior que zero.", { campo: "partes" });
  const residualCentavos = subtrair(valorIntegralCentavos, soma);
  const calculada = dividirPelaRegra(regra, valorIntegralCentavos);
  const justificativaDivergencia = exigirTexto(e.justificativaDivergencia, "justificativaDivergencia", { max: 500, opcional: true });
  const divergencias = [];
  if (calculada) {
    for (const p of partes) {
      const c = calculada.partes.find((x) => mesmoEscopo(x, p)).valorCentavos;
      const dif = p.valorCentavos - c;
      if (Math.abs(dif) > TOLERANCIA_ARREDONDAMENTO_CENTAVOS) divergencias.push({ organizacaoId: p.organizacaoId, unidadeId: p.unidadeId, nome: p.nome, informadoCentavos: p.valorCentavos, calculadoCentavos: c, diferencaCentavos: dif });
    }
    if (residualCentavos !== calculada.residualCentavos && regra.tipoDivisao === TIPO_DIVISAO.PERCENTUAL_FIXO && residualCentavos > 0 && !justificativaDivergencia) {
      falhar(CODIGO.ENTRADA_INVALIDA, "Na divisão por percentual fixo, deixar parte do valor sem dono exige justificativa (diferença residual).", { campo: "justificativaDivergencia", residualCentavos });
    }
    if (divergencias.length && (!justificativaDivergencia || justificativaDivergencia.length < 20)) {
      falhar(CODIGO.ENTRADA_INVALIDA, "As partes informadas fogem da regra fixa: confira, ou justifique a divergência (mínimo 20 caracteres).", { campo: "partes", divergencias });
    }
  }
  const evidencias = (Array.isArray(e.evidencias) ? e.evidencias : []).slice(0, 20).map((x, i) => {
    semCamposDesconhecidos(x ?? {}, ["descricao", "documentoId"], `evidencias[${i}]`);
    return { descricao: exigirTexto(x.descricao, `evidencias[${i}].descricao`, { max: 300 }), documentoId: x.documentoId ? exigirUuid(x.documentoId, `evidencias[${i}].documentoId`) : null };
  });
  if (regra.tipoDivisao === TIPO_DIVISAO.VARIAVEL_POR_COBRANCA && !evidencias.length) falhar(CODIGO.EVIDENCIA_EXIGIDA, "Divisão variável: informe a evidência de cada parte (fatura por unidade, recibo, comprovante).", { campo: "evidencias" });
  const modalidade = String(e.modalidade ?? regra.formaAcerto);
  if (!Object.hasOwn(MODALIDADE, modalidade)) falhar(CODIGO.ENTRADA_INVALIDA, "Modalidade de acerto desconhecida.", { campo: "modalidade" });
  let pagadora = null;
  if (modalidade !== MODALIDADE.CADA_UM_PAGA) {
    const quem = e.pagadora ?? regra.pagadora;
    pagadora = quem ? partes.find((p) => mesmoEscopo(p, quem)) : null;
    if (!pagadora) falhar(CODIGO.ENTRADA_INVALIDA, "Antecipação ou reembolso exigem a empresa que pagou a cobrança inteira (uma das participantes).", { campo: "pagadora" });
    pagadora = { organizacaoId: pagadora.organizacaoId, unidadeId: pagadora.unidadeId, nome: pagadora.nome };
  }
  return {
    descricao: exigirTexto(e.descricao, "descricao", { max: 300 }), competencia, dataEmissao, vencimento, valorIntegralCentavos,
    partes: partes.map((p) => ({ ...p, percentualObservadoBp: percentualObservadoBp(p.valorCentavos, valorIntegralCentavos) })),
    residualCentavos, modalidade, pagadora, evidencias, divergencias, justificativaDivergencia: justificativaDivergencia ?? null,
    competenciaDoVencimento: competenciaDe(vencimento),
  };
}

/**
 * EXPLICAÇÃO de uma saída bancária que paga uma cobrança compartilhada (lado da empresa PAGADORA). Pura: recebe o que a
 * empresa vê no próprio escopo. Nunca transforma a saída inteira em despesa: a parte da própria empresa é a conta dela; a das
 * outras é coberta por antecipação recebida, por reembolso (Contas entre Empresas) ou fica PENDENTE; o que sobra é residual.
 *
 * @param {object} p
 * @param {object} p.cobranca          cobrança normalizada (partes, pagadora, modalidade, valorIntegralCentavos, residualCentavos)
 * @param {object} p.escopo            empresa que está olhando
 * @param {number} p.saidaCentavos     valor da saída bancária
 * @param {Array}  [p.antecipacoes]    entradas desta empresa vindas das outras, já ligadas à cobrança [{ valorCentavos, de: escopo }]
 * @param {Array}  [p.reembolsos]      operações entre empresas ligadas [{ devedora: escopo, valorCentavos, saldoCentavos }]
 * @param {object} [p.minhaConta]      a conta da própria parte { saldoCentavos, pagaPor: "ESTA_SAIDA"|"OUTRO_PAGAMENTO"|null }
 * @param {object} [p.pagamentoManual] pagamento manual da mesma conta SEM linha de extrato (duplicidade de efeito bancário)
 */
export function explicarSaidaCompartilhada({ cobranca, escopo, saidaCentavos, antecipacoes = [], reembolsos = [], minhaConta = null, pagamentoManual = null }) {
  const minha = cobranca.partes.find((x) => mesmoEscopo(x, escopo)) ?? null;
  const pagadoraAqui = cobranca.pagadora ? mesmoEscopo(cobranca.pagadora, escopo) : false;
  const somaPartes = somarLista(cobranca.partes, (x) => x.valorCentavos);
  const outras = cobranca.partes.filter((x) => !mesmoEscopo(x, escopo)).map((x) => {
    const antecipado = somarLista(antecipacoes.filter((a) => mesmoEscopo(a.de, x)), (a) => a.valorCentavos);
    const ic = reembolsos.filter((r) => mesmoEscopo(r.devedora, x));
    const reembolsoRegistrado = somarLista(ic, (r) => r.valorCentavos);
    const reembolsoEmAberto = somarLista(ic, (r) => r.saldoCentavos);
    const coberto = Math.min(x.valorCentavos, antecipado + reembolsoRegistrado);
    return { organizacaoId: x.organizacaoId, unidadeId: x.unidadeId, nome: x.nome, valorCentavos: x.valorCentavos, percentualObservadoBp: x.percentualObservadoBp ?? percentualObservadoBp(x.valorCentavos, cobranca.valorIntegralCentavos),
      antecipadoCentavos: antecipado, reembolsoRegistradoCentavos: reembolsoRegistrado, reembolsoEmAbertoCentavos: reembolsoEmAberto,
      pendenteCentavos: subtrair(x.valorCentavos, coberto), excessoCentavos: Math.max(0, antecipado + reembolsoRegistrado - x.valorCentavos) };
  });
  // Saída × cobrança: se o banco pagou mais (ou menos) que o integral, a diferença é um fato a explicar (nunca rateado).
  const diferencaBancoCobrancaCentavos = subtrair(saidaCentavos, cobranca.valorIntegralCentavos);
  const residualCentavos = cobranca.residualCentavos + (pagadoraAqui ? diferencaBancoCobrancaCentavos : 0);
  const pendencias = [];
  for (const o of outras) {
    if (o.pendenteCentavos > 0) pendencias.push({ codigo: cobranca.modalidade === "ANTECIPACAO" ? "ANTECIPACAO_PENDENTE" : "REEMBOLSO_PENDENTE", empresa: o.nome, valorCentavos: o.pendenteCentavos });
    if (o.excessoCentavos > 0) pendencias.push({ codigo: "RECEBIDO_A_MAIS", empresa: o.nome, valorCentavos: o.excessoCentavos });
    if (o.reembolsoEmAbertoCentavos > 0) pendencias.push({ codigo: "REEMBOLSO_EM_ABERTO", empresa: o.nome, valorCentavos: o.reembolsoEmAbertoCentavos });
  }
  if (residualCentavos !== 0) pendencias.push({ codigo: "DIFERENCA_RESIDUAL", valorCentavos: residualCentavos, texto: "Diferença sem dono comprovado: fica pendente (não é juro, multa nem parte de ninguém até a evidência)." });
  if (pagamentoManual) pendencias.push({ codigo: "PAGAMENTO_MANUAL_DUPLICADO", valorCentavos: pagamentoManual.valorCentavos, texto: "A parte desta empresa também foi lançada como pagamento manual sem linha do extrato: o efeito bancário está em dobro." });
  if (minha && minhaConta && minhaConta.saldoCentavos > 0 && !pagamentoManual) pendencias.push({ codigo: "PARTE_PROPRIA_EM_ABERTO", valorCentavos: minhaConta.saldoCentavos });
  const acoes = [];
  if (pagamentoManual) acoes.push({ codigo: "SUBSTITUIR_PAGAMENTO_MANUAL", texto: "Transferir a baixa da parte desta empresa para a saída do extrato e anular a saída manual (a despesa fica; só o efeito bancário em dobro sai)." });
  else if (minha && minhaConta?.saldoCentavos > 0 && pagadoraAqui) acoes.push({ codigo: "BAIXAR_PARTE_PROPRIA", texto: "Dar baixa na conta da parte desta empresa com esta saída." });
  for (const o of outras) {
    if (o.pendenteCentavos <= 0) continue;
    if (cobranca.modalidade === "ANTECIPACAO") acoes.push({ codigo: "LIGAR_ANTECIPACAO", texto: `Ligar a entrada vinda de ${o.nome} (antecipação da parte dela). Não cria obrigação entre empresas.` });
    else if (cobranca.modalidade === "REEMBOLSO_POSTERIOR") acoes.push({ codigo: "REGISTRAR_PAGAMENTO_POR_OUTRA_EMPRESA", texto: `Registrar no Contas entre Empresas que esta empresa pagou a parte de ${o.nome} (a receber até o reembolso).` });
  }
  if (residualCentavos !== 0) acoes.push({ codigo: "MANTER_RESIDUAL_PENDENTE", texto: "Manter a diferença residual pendente até a fatura/comprovante explicar." });
  return {
    valorIntegralCentavos: cobranca.valorIntegralCentavos, saidaCentavos, pagadora: cobranca.pagadora, pagadoraAqui, modalidade: cobranca.modalidade,
    minhaParte: minha ? { valorCentavos: minha.valorCentavos, percentualObservadoBp: minha.percentualObservadoBp ?? percentualObservadoBp(minha.valorCentavos, cobranca.valorIntegralCentavos) } : null,
    outras, somaPartesCentavos: somaPartes, residualCentavos, diferencaBancoCobrancaCentavos, pendencias, acoes,
    // O que da saída NÃO é despesa desta empresa (parte das outras + residual): nunca entra na DRE da pagadora.
    foraDaDreDestaEmpresaCentavos: pagadoraAqui ? subtrair(saidaCentavos, minha?.valorCentavos ?? 0) : 0,
  };
}

/** Linha do extrato que PODE ser de uma relação compartilhada: mesmo fornecedor (palavras) e valor compatível. */
export function linhaCasaComRelacao(linha, relacao) {
  const palavras = palavrasDoNome(`${linha.favorecido ?? ""} ${linha.historico ?? ""}`);
  const chave = (relacao.fornecedorChave ?? "").split(" ").filter(Boolean);
  return chave.length > 0 && chave.some((w) => w.length >= 3 && palavras.includes(w));
}
