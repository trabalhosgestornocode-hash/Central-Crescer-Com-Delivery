// TIPO DE OPERAÇÃO (01/12) — o que a mensagem DIZ que aconteceu, para nunca tratar tudo como despesa.
//
// Determinístico (sem IA, sem custo), por frases e não por palavra solta: "transferência para Vanessa referente à compra de bebidas"
// é DESPESA (o dinheiro saiu para pagar uma compra), enquanto "transferi do Itaú para a conta da empresa" é TRANSFERÊNCIA INTERNA.
// Só CLASSIFICA e informa o efeito esperado; quem grava é sempre o fluxo existente com as suas travas.
//
// REGRA DURA: movimentação PATRIMONIAL (depósito bancário, recolhimento ao cofre, transferência interna, sangria, empréstimo entre
// empresas, adiantamento, reembolso) NUNCA vira despesa da DRE automaticamente (`impactaDre: false`).
//
// Fundo fixo (mesma regra do Financeiro v2, movimentosDeCaixa/sangriasSwf): R$ 106,00 por frente de caixa fica na gaveta; só o que
// passa disso é recolhido ao cofre; contagem abaixo do fundo é RECOMPOSIÇÃO (nunca recolhimento negativo).
import { normalizar } from "./configuracao.js";

export const FUNDO_FIXO_PADRAO_CENTAVOS = 10600;
export const TIPO_DE_OPERACAO = Object.freeze({
  CONSULTA: "CONSULTA", COBRANCA_EM_TEXTO: "COBRANCA_EM_TEXTO", SANGRIA: "SANGRIA", RECOLHIMENTO_AO_COFRE: "RECOLHIMENTO_AO_COFRE",
  DEPOSITO_BANCARIO: "DEPOSITO_BANCARIO", TRANSFERENCIA_INTERNA: "TRANSFERENCIA_INTERNA", EMPRESTIMO_ENTRE_EMPRESAS: "EMPRESTIMO_ENTRE_EMPRESAS",
  PAGAMENTO_PARCIAL: "PAGAMENTO_PARCIAL", REEMBOLSO: "REEMBOLSO", ADIANTAMENTO: "ADIANTAMENTO", BAIXA: "BAIXA",
  NOVA_OBRIGACAO: "NOVA_OBRIGACAO", DESPESA_OPERACIONAL: "DESPESA_OPERACIONAL", DESCONHECIDA: "DESCONHECIDA",
});
const T = TIPO_DE_OPERACAO;
/** Tipos que movimentam patrimônio (nunca entram na DRE como despesa). */
export const TIPOS_PATRIMONIAIS = Object.freeze([T.SANGRIA, T.RECOLHIMENTO_AO_COFRE, T.DEPOSITO_BANCARIO, T.TRANSFERENCIA_INTERNA, T.EMPRESTIMO_ENTRE_EMPRESAS, T.ADIANTAMENTO, T.REEMBOLSO]);
/** Tipos que o fluxo de despesa NUNCA deve tratar (a mensagem é bloqueada com orientação, sem proposta de despesa). */
export const TIPOS_BLOQUEADOS_COMO_DESPESA = Object.freeze([T.SANGRIA, T.RECOLHIMENTO_AO_COFRE, T.DEPOSITO_BANCARIO]);
/** Tipos que pedem pessoa (revisão): o efeito depende de uma conta/pessoa que o texto não identifica sozinho. */
export const TIPOS_QUE_PEDEM_REVISAO = Object.freeze([T.REEMBOLSO, T.ADIANTAMENTO, T.COBRANCA_EM_TEXTO]);

const NOME = Object.freeze({
  SANGRIA: "sangria do caixa", RECOLHIMENTO_AO_COFRE: "recolhimento ao cofre", DEPOSITO_BANCARIO: "depósito bancário", TRANSFERENCIA_INTERNA: "transferência entre contas da empresa",
  EMPRESTIMO_ENTRE_EMPRESAS: "empréstimo entre empresas", ADIANTAMENTO: "adiantamento", REEMBOLSO: "reembolso", PAGAMENTO_PARCIAL: "pagamento parcial", BAIXA: "baixa de conta",
  NOVA_OBRIGACAO: "nova conta a pagar", DESPESA_OPERACIONAL: "despesa", COBRANCA_EM_TEXTO: "cobrança", CONSULTA: "consulta", DESCONHECIDA: "operação não identificada",
});
export const nomeDoTipo = (tipo) => NOME[tipo] ?? NOME.DESCONHECIDA;

const VALOR = /(r\$\s*\d|\b\d{1,3}(\.\d{3})*,\d{2}\b|\b\d+\s*(reais|real)\b)/i;
const sem = (t) => ` ${normalizar(t)} `;

/** "Dinheiro em espécie", "no pix", "no cartão"...: só a FORMA citada (não decide nada). */
export function formaCitada(texto) {
  const t = sem(texto);
  const f = [["DINHEIRO", /\b(dinheiro|especie|em maos|do caixa)\b/], ["PIX", /\bpix\b/], ["CARTAO", /\b(cartao|credito|debito)\b/], ["BOLETO", /\bboleto\b/], ["TRANSFERENCIA", /\b(ted|doc|transferencia)\b/]]
    .filter(([, re]) => re.test(t)).map(([k]) => k);
  return f.length === 1 ? f[0] : null;
}

/**
 * Cobrança colada em TEXTO (fornecedor cobrando, com valor e vencimento/forma de pagar). Pode trazer chave Pix ou conta do
 * fornecedor: isso é conteúdo da cobrança, NÃO um pedido de dado restrito do MOVA. Pergunta ("qual a chave pix?"), pedido de
 * dado ("me passa a conta") ou qualquer outro dado restrito (senha, CPF, salário) nunca contam como cobrança.
 */
export function ehCobrancaEmTexto(texto) {
  const bruto = String(texto ?? "");
  const t = sem(bruto);
  if (/[?]/.test(bruto) || /\b(qual|quais|me (passa|passe|diga|envia|envie|manda|mande|fale)|mostr\w+|passa a|informe)\b/.test(t)) return false;
  if (/\b(senha|token|login|credencia\w*|api key|cpf|rg|cnh|salario|holerite|folha|extrato)\b/.test(t)) return false;
  return /\b(cobranca|cobrando|cobrar|fatura|duplicata|boleto)\b/.test(t) && VALOR.test(bruto) && /\b(vence|vencimento|pagar|pague|pagamento|ate o dia|ate dia)\b/.test(t);
}

/**
 * Relato de movimentação patrimonial COM valor ("recolhi R$ 500,00 ao cofre", "sangria do caixa R$ 500,00"): decidido só pelo texto,
 * antes da IA — a resposta não depende de empresa nem de leitura, então nenhuma chamada paga é necessária.
 * @returns {string|null} o tipo (SANGRIA | RECOLHIMENTO_AO_COFRE | DEPOSITO_BANCARIO) ou null
 */
export function movimentacaoPatrimonialRelatada(texto) {
  if (!VALOR.test(String(texto ?? ""))) return null;
  const c = classificarOperacao(texto);
  return TIPOS_BLOQUEADOS_COMO_DESPESA.includes(c.tipo) ? c.tipo : null;
}

/** Pedido de dado restrito de verdade: o filtro de privacidade, salvo cobrança colada em texto (conteúdo, não pedido). */
export const pedidoRestritoReal = (texto, pedidoRestrito) => pedidoRestrito(texto) && !ehCobrancaEmTexto(texto);

/**
 * @param {string} texto  legenda/mensagem
 * @param {{marcas?:string[], temDocumento?:boolean}} [o]  marcas = apelidos das empresas do grupo (empréstimo entre empresas)
 * @returns {{tipo:string, impactaDre:boolean, patrimonial:boolean, exigeRevisao:boolean, forma:string|null, motivo:string}}
 */
export function classificarOperacao(texto, { marcas = [], temDocumento = false } = {}) {
  const bruto = String(texto ?? "");
  const t = sem(bruto);
  const forma = formaCitada(bruto);
  const r = (tipo, motivo) => ({ tipo, impactaDre: [T.DESPESA_OPERACIONAL, T.NOVA_OBRIGACAO].includes(tipo), patrimonial: TIPOS_PATRIMONIAIS.includes(tipo), exigeRevisao: TIPOS_QUE_PEDEM_REVISAO.includes(tipo), forma, motivo });
  if (!t.trim()) return r(T.DESCONHECIDA, "SEM_TEXTO");
  const verboDeMovimento = /\b(paguei|pagamos|pago|pagou|comprei|compramos|transferi|transferimos|depositei|recolhi|recolhemos|lancar|lance|registr\w+|baix\w+|quit\w+|emprestei|emprestou|repassei|adiantei|reembols\w+|devolv\w+)\b/;
  // consulta: pergunta sem verbo de movimento
  if ((/[?]/.test(bruto) || /^ (quanto|quantos|qual|quais|quando|como|quem|onde|tem|ha|existe|mostr\w+|me (diga|mostre|fale|passa)|lista\w*)\b/.test(t)) && !verboDeMovimento.test(t)) return r(T.CONSULTA, "PERGUNTA");
  if (ehCobrancaEmTexto(bruto) && /\b(cobranca|cobrando|cobrar)\b/.test(t)) return r(T.COBRANCA_EM_TEXTO, "COBRANCA_COM_VALOR_E_VENCIMENTO");

  // "sangrias pendentes", "prestação da sangria", "total de sangria" são CONSULTAS/rotina da prestação — não relato de uma sangria feita
  if (/\bsangrias?\b/.test(t) && !/\b(pendent\w*|prestac\w*|prestar|quanto|quais|qual|lista\w*|total|resumo)\b/.test(t)) return r(T.SANGRIA, "PALAVRA_SANGRIA");
  if (/\bcofre\b/.test(t) && /\b(recolh\w*|guard\w*|levei|levamos|enviei|enviamos|mandei|deixei|coloquei|retirada|retirei|saque|sacar|do caixa|para o cofre|ao cofre|no cofre)\b/.test(t)) return r(T.RECOLHIMENTO_AO_COFRE, "DINHEIRO_VAI_AO_COFRE");
  // depósito do dinheiro da PRÓPRIA empresa no banco (1ª pessoa / "depósito do caixa"); "paguei por depósito ao fornecedor" não entra aqui
  if (/\b(depositei|depositamos|fiz (um )?deposito|deposito (bancario|do caixa|do dinheiro|da venda|em dinheiro|na conta))\b/.test(t) && /\b(banco|conta|itau|bradesco|santander|caixa economica|nubank|inter|sicoob|unicred|stone|bb|brasil)\b/.test(t)
    && !/\b(fornecedor|cliente|garantia|caucao|para o|pra o)\b/.test(t)) return r(T.DEPOSITO_BANCARIO, "DEPOSITO_NO_BANCO");
  if (/\bentre (as )?(contas|bancos)\b/.test(t) || /\b(da|de) (minha |nossa |propria )?conta (da empresa )?(para|pra) (a )?(outra )?conta (da empresa|propria|do (itau|bradesco|santander|inter|nubank|sicoob|unicred))/.test(t)
    || /\btransfer\w+ .*\b(propria conta|conta propria|conta da empresa|mesma empresa)\b/.test(t)) return r(T.TRANSFERENCIA_INTERNA, "ENTRE_CONTAS_DA_EMPRESA");

  // empréstimo/repasse/"pago pela" entre empresas: precisa de DUAS empresas citadas (nunca por uma só)
  const citadas = marcas.filter((m) => m && t.includes(` ${normalizar(m)} `));
  if (new Set(citadas.map((m) => normalizar(m))).size >= 2 && /\b(emprest\w*|repass\w*|pago pel[ao]|paga pel[ao]|pagou pel[ao]|pela conta d[aeo]|devolv\w+ para)\b/.test(t)) return r(T.EMPRESTIMO_ENTRE_EMPRESAS, "DUAS_EMPRESAS_CITADAS");

  if (/\b(reembols\w+|ressarc\w+|devolv\w+ (o )?(valor|dinheiro)|devolucao do (valor|dinheiro))\b/.test(t)) return r(T.REEMBOLSO, "REEMBOLSO");
  if (/\b(adiant\w+|vale (para|pro|pra|de) |antecipa\w* (de )?(salario|pagamento|vale))\b/.test(t)) return r(T.ADIANTAMENTO, "ADIANTAMENTO");
  if (/\b(pagamento parcial|parcial(mente)?|pagou (so )?(uma )?parte|paguei (so )?(uma )?parte|restante (da|daquela|dessa|de)|resto (da|daquela|dessa)|falta pagar|faltou pagar)\b/.test(t)) return r(T.PAGAMENTO_PARCIAL, "PARCIAL_OU_RESTANTE");
  if (/\b(ja (foi|esta) pag[oa]|ja paguei|quitei|quitad[oa]|dar baixa|da baixa|baixa (d[aeo]|na)s? (conta|boleto|nota|fatura))\b/.test(t)) return r(T.BAIXA, "CONTA_JA_PAGA");
  if (/\b(boleto|fatura|duplicata|a pagar|vence|vencimento|vencendo)\b/.test(t) && !/\b(paguei|pagamos|ja pag\w+)\b/.test(t)) return r(T.NOVA_OBRIGACAO, "CONTA_A_VENCER");
  if (/\b(paguei|pagamos|pagou|pago|comprei|compramos|compra|despesa|pagamento|transfer\w+|pix|dinheiro|especie)\b/.test(t) && (VALOR.test(bruto) || temDocumento || /\b(compra|referente|despesa)\b/.test(t))) return r(T.DESPESA_OPERACIONAL, "PAGAMENTO_DE_COMPRA_OU_SERVICO");
  return r(T.DESCONHECIDA, "SEM_PADRAO");
}

/**
 * Recolhimento ao cofre pela regra do fundo fixo: fica o fundo na gaveta; o excedente vai ao cofre; abaixo do fundo, recompõe.
 * @returns {{recolherCentavos:number, recomposicaoCentavos:number, fundoFixoCentavos:number}}
 */
export function recolhimentoPeloFundoFixo({ dinheiroNaFrenteCentavos, fundoFixoCentavos = FUNDO_FIXO_PADRAO_CENTAVOS }) {
  if (!Number.isSafeInteger(dinheiroNaFrenteCentavos) || dinheiroNaFrenteCentavos < 0) throw new TypeError("dinheiro na frente de caixa deve ser inteiro (centavos) não negativo");
  if (!Number.isSafeInteger(fundoFixoCentavos) || fundoFixoCentavos < 0) throw new TypeError("fundo fixo deve ser inteiro (centavos) não negativo");
  return { recolherCentavos: Math.max(0, dinheiroNaFrenteCentavos - fundoFixoCentavos), recomposicaoCentavos: Math.max(0, fundoFixoCentavos - dinheiroNaFrenteCentavos), fundoFixoCentavos };
}
