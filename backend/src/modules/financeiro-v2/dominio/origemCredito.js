// 10/12/2026 — Origem provável de um CRÉDITO no extrato (só leitura do texto do banco). Nunca comprova: o texto do extrato é
// uma pista, não prova. Diz o que a linha parece ser e QUAL documento falta para conciliar; não cria recebível nem faturamento.
const norm = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();

const REGRAS = [
  { codigo: "ANTECIPACAO_CARTAO", rotulo: "Antecipação de recebíveis de cartão", re: /\bCRED\b.*\bANTECIPACAO\b/, naoEFaturamento: true,
    documento: "Extrato/contrato de antecipação da adquirente com as vendas antecipadas e o custo (deságio). O crédito antecipa vendas já feitas: não é faturamento novo." },
  { codigo: "LIQUIDACAO_CARTAO", rotulo: "Liquidação de vendas em cartão (arranjo)", re: /\bCRED\b.*\b(DEBITO|CREDITO)\b/,
    documento: "Agenda de recebíveis ou relatório de vendas em cartão da adquirente (data de liquidação, bandeira e taxa)." },
  { codigo: "IFOOD_PAGO", rotulo: "iFood — pagamento online", re: /IFOOD ?PAGO|IFOOD\.COM/, documento: "Relatório financeiro do iFood (repasses do ciclo, com pedidos, comissão e taxas)." },
  { codigo: "IFOOD", rotulo: "iFood", re: /IFOOD/, documento: "Relatório financeiro do iFood (repasses do ciclo, com pedidos, comissão e taxas)." },
  { codigo: "99FOOD", rotulo: "99Food", re: /99 ?FOOD|99 ?TECNOLOGIA|\bDIDI\b/, documento: "Relatório de repasse da 99Food (período das vendas, valor previsto e taxas)." },
  { codigo: "FIRSTDATA", rotulo: "FirstData / Fiserv / Cielo", re: /FIRST ?DATA|FISERV|CIELO/, documento: "Extrato de recebíveis da adquirente (data de liquidação por lote de vendas)." },
  { codigo: "STONE", rotulo: "Stone", re: /\bSTONE\b|\bSTNE\b/, documento: "Extrato de recebíveis da Stone (data de liquidação por lote de vendas)." },
  { codigo: "VOUCHER", rotulo: "Voucher / vale-refeição", re: /ALELO|SODEXO|TICKET|PLUXEE|VR BENEF|FLASH BENEF|BEN VISA|VALE REFEI/, documento: "Relatório de repasse do emissor do voucher (período das vendas e taxa)." },
  { codigo: "GRUPO", rotulo: "Cita Subway Saci / Grau Saci (pode ser transferência entre empresas)", re: /SUBWAY SACI|GRAU SACI/, naoEFaturamento: true,
    documento: "Registro da transferência entre empresas (origem, destino e finalidade). Não é receita sem essa confirmação." },
  { codigo: "DEVOLUCAO", rotulo: "Devolução / estorno recebido", re: /DEVOLUCAO|ESTORNO/, naoEFaturamento: true, documento: "Débito original que está sendo devolvido." },
  { codigo: "TRANSFERENCIA", rotulo: "Transferência recebida (TED/transferência)", re: /RECEBIMENTO DE TED|^TRANSFERENCIA|\bTED\b/, documento: "Comprovante com origem e finalidade da transferência." },
  { codigo: "PIX_SEM_ORIGEM", rotulo: "Pix recebido — origem ainda não comprovada", re: /RECEBIMENTO DE PIX/,
    documento: "Relatório de vendas por forma de pagamento (Pix), por dia e com data prevista; ou a identificação do pagador." },
];

/** { codigo, rotulo, documentoNecessario, naoEFaturamento, aviso } — sempre origem NÃO comprovada. */
export function origemDoCredito(historico) {
  const h = norm(historico);
  const r = REGRAS.find((x) => x.re.test(h));
  if (!r) return { codigo: "DESCONHECIDA", rotulo: "Origem não identificada", documentoNecessario: "Identificação do pagador ou relatório da origem das vendas.", naoEFaturamento: false, comprovada: false, aviso: AVISO };
  return { codigo: r.codigo, rotulo: r.rotulo, documentoNecessario: r.documento, naoEFaturamento: Boolean(r.naoEFaturamento), comprovada: false, aviso: AVISO };
}
const AVISO = "Pista pelo texto do extrato: não comprova a origem nem cria recebível ou faturamento.";

/** Situação OPERACIONAL do crédito para a Central (organiza o trabalho; nunca comprova nem cria recebível). */
export const CATEGORIA_CREDITO = Object.freeze({
  RECEBIVEL_LOCALIZADO: "Recebível previsto e localizado",
  RECEBIVEL_NAO_CADASTRADO: "Recebível ainda não cadastrado (origem provável: plataforma/adquirente)",
  ANTECIPACAO: "Antecipação de recebíveis",
  REPASSE_PLATAFORMA: "Repasse de plataforma (conferir no relatório oficial)",
  CONTA_PROPRIA: "Transferência de conta própria / entre empresas",
  ORIGEM_PROVAVEL: "Crédito com origem provável (documento a conferir)",
  SEM_ORIGEM: "Crédito sem origem comprovada",
});
const PLATAFORMAS = new Set(["IFOOD_PAGO", "IFOOD", "99FOOD", "FIRSTDATA", "STONE", "LIQUIDACAO_CARTAO", "VOUCHER"]);
export function categoriaDoCredito(historico, { temCandidato = false, conciliado = false } = {}) {
  const o = origemDoCredito(historico);
  if (conciliado || temCandidato) return "RECEBIVEL_LOCALIZADO";
  if (o.codigo === "ANTECIPACAO_CARTAO") return "ANTECIPACAO";
  if (["GRUPO", "TRANSFERENCIA", "DEVOLUCAO"].includes(o.codigo)) return "CONTA_PROPRIA";
  if (PLATAFORMAS.has(o.codigo)) return "RECEBIVEL_NAO_CADASTRADO";
  return "SEM_ORIGEM";
}
