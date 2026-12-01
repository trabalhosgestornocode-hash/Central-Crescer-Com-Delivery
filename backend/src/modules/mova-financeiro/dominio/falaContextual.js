// FALAS CONTEXTUAIS SOBRE UMA OPERAÇÃO EM ABERTO (01/12) — confirmações e correções curtas ("Confirmo o lançamento e baixa", "É da
// Subway", "É referente ao mês de novembro", "Esse valor está errado", "Já foi pago", "Pode cancelar essa proposta", "Peça para ele
// corrigir a nota", "Preciso reenviar o documento?", "O pagamento foi parcial", "É o restante daquela conta").
//
// Só ENTENDE a fala (determinístico, sem IA, sem custo) e decide A QUE operação ela se refere. Quem executa continua sendo o motor,
// com as travas de sempre (quem pode, política, competência aberta, duplicidade). Princípios:
//   - a mensagem CITADA prevalece; sem citação, só vale com UMA operação compatível; com mais de uma, pergunta objetiva — uma
//     confirmação ambígua NUNCA aprova uma proposta arbitrária;
//   - a operação precisa ser da mesma conversa, de unidade que a pessoa pode tratar e estar dentro da validade temporal;
//   - se a operação só pode ser aprovada no Centro Financeiro, o texto diz QUAL é (id curto, empresa, valor) — nunca "não há proposta"
//     quando há uma pendente em outro fluxo.
import { normalizar } from "./configuracao.js";

export const FALA = Object.freeze({
  CONFIRMAR_LANCAMENTO_E_BAIXA: "CONFIRMAR_LANCAMENTO_E_BAIXA", CONFIRMAR: "CONFIRMAR", INFORMAR_EMPRESA: "INFORMAR_EMPRESA", INFORMAR_COMPETENCIA: "INFORMAR_COMPETENCIA",
  VALOR_ERRADO: "VALOR_ERRADO", JA_PAGO: "JA_PAGO", CANCELAR_PROPOSTA: "CANCELAR_PROPOSTA", CORRIGIR_NOTA_COM_EMISSOR: "CORRIGIR_NOTA_COM_EMISSOR",
  PERGUNTA_REENVIO: "PERGUNTA_REENVIO", PAGAMENTO_PARCIAL: "PAGAMENTO_PARCIAL", RESTANTE_DE_CONTA: "RESTANTE_DE_CONTA",
});
/** Validade da operação em aberto para uma fala SEM citação (a mesma janela das confirmações naturais já existentes). */
export const VALIDADE_DA_OPERACAO_MS = 60 * 60 * 1000;
const MESES = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const MAX = 70;

/** Competência AAAA-MM de "novembro"/"mês de novembro": o mês mais recente que não esteja no futuro (a partir de `hoje`). */
export function competenciaDoMes(nomeDoMes, hoje) {
  const i = MESES.indexOf(normalizar(nomeDoMes));
  if (i < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(hoje ?? "")) return null;
  const [ano, atual] = hoje.slice(0, 7).split("-").map(Number);
  return `${i + 1 > atual ? ano - 1 : ano}-${String(i + 1).padStart(2, "0")}`;
}

/**
 * @param {string} texto
 * @param {{hoje?:string}} [o]
 * @returns {{tipo:string, empresaTexto?:string, competencia?:string}|null}  null = não é uma fala contextual (segue o fluxo normal)
 */
export function interpretarFala(texto, { hoje = null } = {}) {
  const bruto = String(texto ?? "").trim();
  if (!bruto || bruto.length > MAX) return null;
  const t = normalizar(bruto.replace(/^\s*@?mova[\s,!.:-]*/i, "")).replace(/\s+/g, " ").trim();
  if (!t) return null;
  if (/^(eu )?confirmo( o)? (lancamento|registro|lancamento e( a)? baixa|registro e( a)? baixa)$/.test(t) || /^(pode )?(lancar|registrar) e (dar|da) baixa$/.test(t) || /^confirmo( tudo)?( e)? (lanca|lancar|registra|registrar) e (da|dar) baixa$/.test(t)) return { tipo: FALA.CONFIRMAR_LANCAMENTO_E_BAIXA };
  let m;
  if ((m = /^(e|eh) (da|do|de) ([a-z0-9 ]{2,40})$/.exec(t)) && !MESES.includes(m[3].trim())) return { tipo: FALA.INFORMAR_EMPRESA, empresaTexto: m[3].trim() };
  if ((m = /^(e|eh) referente (ao|a) (mes de )?([a-z]+)( de \d{4})?$/.exec(t)) || (m = /^(competencia|mes de referencia)( e| eh)? (de |do mes de )?([a-z]+)$/.exec(t))) {
    const comp = competenciaDoMes(m[4], hoje);
    if (comp) return { tipo: FALA.INFORMAR_COMPETENCIA, competencia: comp };
    return null;
  }
  if (/^(esse|este|o) valor (esta|ta) (errado|incorreto|trocado|diferente)$/.test(t) || /^valor (errado|incorreto)$/.test(t) || /^(o )?valor nao (esta|ta) certo$/.test(t)) return { tipo: FALA.VALOR_ERRADO };
  if (/^(isso |essa conta |esse boleto |essa nota )?ja (foi|esta|ta) pag[oa]$/.test(t) || /^ja paguei( isso| essa conta| esse boleto)?$/.test(t)) return { tipo: FALA.JA_PAGO };
  if (/^(pode )?(cancelar|cancela|cancele) (essa|esta|a) proposta$/.test(t)) return { tipo: FALA.CANCELAR_PROPOSTA };
  if (/^(pede|peca|pedir) (para|pra) (ele|ela|eles|o fornecedor|a loja|o emissor) (corrigir|arrumar|refazer|reemitir) (a |o )?(nota|documento|boleto)( fiscal)?$/.test(t)) return { tipo: FALA.CORRIGIR_NOTA_COM_EMISSOR };
  if (/^(eu )?preciso (reenviar|enviar de novo|mandar de novo|mandar outra vez) (o |a )?(documento|comprovante|nota|boleto)( fiscal)?$/.test(t)) return { tipo: FALA.PERGUNTA_REENVIO };
  if (/^(o )?pagamento (foi|esta|ta) parcial$/.test(t) || /^(foi|e) (um )?pagamento parcial$/.test(t) || /^foi parcial$/.test(t)) return { tipo: FALA.PAGAMENTO_PARCIAL };
  if (/^(e|eh) o (restante|resto) (daquela|dessa|da|de) conta$/.test(t) || /^(e|eh) o (restante|resto)$/.test(t)) return { tipo: FALA.RESTANTE_DE_CONTA };
  return null;
}

export const ehConfirmacaoContextual = (fala) => fala?.tipo === FALA.CONFIRMAR_LANCAMENTO_E_BAIXA || fala?.tipo === FALA.CONFIRMAR;

/**
 * Candidatas à fala. Cada uma: { id, origem:'PROPOSTA'|'PENDENCIA', tipo, unidadeId, valorCentavos, favorecido, criadaEm(ms), eventoId?, mensagemId? }.
 * `citadaId` = id/eventoId da mensagem que a pessoa citou (prevalece). `agora` em ms.
 * @returns {{resultado:'NENHUMA'|'UNICA'|'VARIAS', alvo:object|null, opcoes:object[]}}
 */
export function escolherOperacaoAlvo({ candidatas, citadaEventoId = null, agora = Date.now(), validadeMs = VALIDADE_DA_OPERACAO_MS, unidadesDaPessoa = null }) {
  const vivas = (candidatas ?? []).filter((c) => c && (unidadesDaPessoa === null || !c.unidadeId || unidadesDaPessoa.includes(c.unidadeId)));
  if (citadaEventoId) {
    const daCitada = vivas.filter((c) => c.eventoId === citadaEventoId);
    if (daCitada.length === 1) return { resultado: "UNICA", alvo: daCitada[0], opcoes: daCitada };
    if (daCitada.length > 1) return { resultado: "VARIAS", alvo: null, opcoes: daCitada };
    // citou uma mensagem que não é de nenhuma operação em aberto: não adivinha outra
    return { resultado: "NENHUMA", alvo: null, opcoes: [] };
  }
  const validas = vivas.filter((c) => Number.isFinite(c.criadaEm) && agora - c.criadaEm <= validadeMs && agora >= c.criadaEm - 60_000);
  if (validas.length === 1) return { resultado: "UNICA", alvo: validas[0], opcoes: validas };
  if (validas.length > 1) return { resultado: "VARIAS", alvo: null, opcoes: [...validas].sort((a, b) => b.criadaEm - a.criadaEm) };
  return { resultado: "NENHUMA", alvo: null, opcoes: [] };
}

const reais = (c) => (Number.isSafeInteger(c) ? `R$ ${(c / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "valor a confirmar");
/** "proposta 1a2b3c4d (Subway Saci · Fornecedor · R$ 50,00)" — o que a pessoa precisa para reconhecer a operação. */
export function descreverOperacao(c, nomeDaUnidade) {
  const id = String(c.id ?? "").slice(0, 8);
  const partes = [nomeDaUnidade ?? null, c.favorecido ? String(c.favorecido).slice(0, 40) : null, reais(c.valorCentavos)].filter(Boolean);
  return `${c.origem === "PENDENCIA" ? "pergunta pendente" : "proposta"} ${id} (${partes.join(" · ")})`;
}

/** Texto objetivo para "mais de uma compatível": lista curta e como escolher (citar a mensagem). Nunca aprova nenhuma. */
export function perguntaQualOperacao(opcoes, nomeDaUnidadeDe) {
  const linhas = opcoes.slice(0, 5).map((c, i) => `${i + 1}) ${descreverOperacao(c, nomeDaUnidadeDe(c.unidadeId))}`);
  return `Há ${opcoes.length} operações em aberto que combinam com isso e não vou escolher por você:\n${linhas.join("\n")}\nResponda citando a mensagem da operação certa. Nada foi lançado, baixado ou alterado.`;
}

/** Respostas determinísticas das falas que NÃO executam nada (explicam, identificando a operação). */
export function respostaDaFala(fala, alvo, { nomeDaUnidade = null, empresaCitada = null, exigeCentro = false, competenciaAtual = null, temDocumento = true } = {}) {
  const op = descreverOperacao(alvo, nomeDaUnidade);
  switch (fala.tipo) {
    case FALA.INFORMAR_EMPRESA:
      return empresaCitada && alvo.unidadeId && empresaCitada.unidadeId === alvo.unidadeId
        ? `A ${op} já é da ${nomeDaUnidade}, como você disse. Nada mudou.`
        : `A ${op} foi aberta para ${nomeDaUnidade ?? "outra empresa"}${empresaCitada ? ` e você disse que é da ${empresaCitada.nome}` : ""}. Não troco a empresa de uma operação existente por mensagem: peça a rejeição dela no Centro Financeiro e envie o documento de novo dizendo a empresa certa. Nada foi alterado.`;
    case FALA.VALOR_ERRADO:
      return `Entendi que o valor da ${op} está errado. Não altero o valor de uma proposta por mensagem: ${exigeCentro ? "a correção é feita no Centro Financeiro, por quem aprova" : "informe o valor certo citando esta mensagem (ex.: \"o valor correto é R$ 123,45\") ou corrija no Centro Financeiro"}. Nada foi lançado.`;
    case FALA.JA_PAGO:
      return `Para marcar a ${op} como paga eu preciso do comprovante do pagamento (foto ou PDF do Pix/TED), citando esta mensagem. Só a palavra \"já foi pago\" não baixa nada. Nada foi baixado.`;
    case FALA.CANCELAR_PROPOSTA:
      return `Cancelar ou rejeitar a ${op} é feito no Centro Financeiro, por quem aprova (pelo grupo eu não cancelo nem excluo operações). Ela continua em aberto e nada foi lançado.`;
    case FALA.CORRIGIR_NOTA_COM_EMISSOR:
      return `Eu não entro em contato com fornecedores. Para a ${op}, peça você mesmo ao emissor a correção e reenvie o documento aqui, citando esta mensagem: eu comparo com a proposta e não crio outra despesa. Nada foi lançado.`;
    case FALA.PERGUNTA_REENVIO:
      return temDocumento ? `Não precisa reenviar: o documento da ${op} já está anexado a ela. Só reenvie se o emissor corrigir a nota ou se eu avisar que a leitura não ficou boa. Nada foi alterado.`
        : `A ${op} ainda não tem documento anexado: envie o documento (foto ou PDF) citando esta mensagem. Nada foi alterado.`;
    case FALA.PAGAMENTO_PARCIAL:
    case FALA.RESTANTE_DE_CONTA:
      return `Para tratar como ${fala.tipo === FALA.PAGAMENTO_PARCIAL ? "pagamento parcial" : "restante da conta"}, envie o comprovante citando esta mensagem da ${op}: eu baixo só o valor pago e a conta fica com o saldo em aberto. Nada foi baixado ainda.`;
    case FALA.INFORMAR_COMPETENCIA:
      return `Entendi que a competência da ${op} é ${fala.competencia}${competenciaAtual && competenciaAtual !== fala.competencia ? ` (a proposta está com ${competenciaAtual})` : ""}. Não troco a competência de uma proposta por mensagem: ajuste no Centro Financeiro ao aprovar, ou, depois de registrada a conta, peça \"altere a competência da conta ... para ${fala.competencia}\". Nada foi alterado nem lançado.`;
    default:
      return `Entendi a mensagem sobre a ${op}, mas isso não é feito por aqui. Nada foi alterado.`;
  }
}
