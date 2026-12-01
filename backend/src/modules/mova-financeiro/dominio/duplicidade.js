// MOTOR CENTRAL DE PREVENÇÃO DE DUPLICIDADE do MOVA (Frente A, 01/12) — regras PURAS, sem I/O.
//
// Uma única consulta sobre as obrigações do Financeiro (abertas, parciais, pagas; nunca as canceladas) responde, ANTES de criar
// conta/despesa/baixa e DE NOVO na aprovação/execução: "isto já existe?". Reaproveita o que o MOVA já tinha (fornecedorCompativel,
// identificador de transação, hash do documento marcado no evento) — não é um segundo motor de casamento.
//
// Evidência (da mais forte para a mais fraca):
//   FORTE  — identificador de transação (Pix E2E), código de barras/linha digitável ou número do documento IGUAIS aos da obrigação;
//   COMBINADA — favorecido compatível (nome ou CPF/CNPJ) + valor + competência REAL + vencimento (os que ambos os lados trazem);
//   SINAL  — só valor, ou valor + data: NUNCA prova identidade (o chamador pergunta; nunca presume duplicidade nem cria sozinho).
// Contra-evidência: identificadores de transação AMBOS conhecidos e DIFERENTES ⇒ são pagamentos distintos. Competência diferente
// (ambas conhecidas) ⇒ despesas distintas (mensalidade de outubro × novembro não são a mesma conta só pela data).

export const VEREDITO = Object.freeze({
  NENHUMA: "NENHUMA",             // nada parecido: pode criar
  JA_PAGA: "JA_PAGA",             // UMA obrigação equivalente já quitada ⇒ nada novo (vincula o documento a ela)
  ABERTA: "ABERTA",               // UMA obrigação equivalente ainda em aberto/parcial ⇒ baixar/vincular a ela, nunca criar outra
  VARIAS: "VARIAS",               // mais de uma equivalente ⇒ pergunta objetiva / revisão humana
  SO_SINAL: "SO_SINAL",           // só sinais fracos (valor/data) ⇒ pergunta; nunca bloqueia nem cria calado
});

/** Classe do veredito (o que o motor FAZ com ele). Só DUPLICIDADE_CONFIRMADA (identificador documental inequívoco) é definitiva. */
export const CLASSE = Object.freeze({
  DUPLICIDADE_CONFIRMADA: "DUPLICIDADE_CONFIRMADA",   // identificador inequívoco + obrigação paga ⇒ vincula o documento, nada novo
  POSSIVEL_DUPLICIDADE: "POSSIVEL_DUPLICIDADE",       // favorecido+valor+competência+vencimento SEM identificador ⇒ pergunta objetiva (nunca rejeita)
  CONTA_EXISTENTE_ABERTA: "CONTA_EXISTENTE_ABERTA",   // baixar/vincular a ela, nunca criar outra ⇒ pergunta
  CONTA_EXISTENTE_PAGA: "CONTA_EXISTENTE_PAGA",       // (nome da resposta ao usuário para POSSIVEL/CONFIRMADA com conta paga)
  PROPOSTA_EXISTENTE: "PROPOSTA_EXISTENTE",           // já há proposta pendente equivalente
  NOVA_OPERACAO_LEGITIMA: "NOVA_OPERACAO_LEGITIMA",   // nada equivalente (ou só sinal fraco): segue o fluxo
  CONFLITO_DE_IDENTIDADE: "CONFLITO_DE_IDENTIDADE",   // identificador aponta várias obrigações ou uma que não confere ⇒ revisão humana
});

/**
 * COBERTURA por tipo de operação do MOVA — proteção compatível com a natureza de cada uma (sem regra única indiscriminada).
 * Documentada aqui e verificada por teste (todos os tipos têm entrada).
 */
export const PROTECAO_POR_OPERACAO = Object.freeze({
  DESPESA_PAGA: "consulta de duplicidade (identificador/hash/favorecido+valor+competência+vencimento) + trava por operação + reserva idempotente + revalidação na aprovação",
  NOVA_OBRIGACAO: "OBRIGACAO_JA_REGISTRADA (valor+vencimento+fornecedor) + trava por operação + revalidação (identificador/hash) + semDuplicata na aprovação",
  BAIXA_DE_OBRIGACAO: "saldo da obrigação relido na aprovação (baixa manual no meio ⇒ JA_RESOLVIDA) + reserva idempotente da operação + vínculo do Financeiro por chave",
  BAIXA_PARCIAL: "mesma da baixa: valor ≤ saldo relido; segunda baixa parcial igual só com identificador de transação distinto (TRANSACAO_JA_RECEBIDA)",
  INTERCOMPANY: "chave MOVA:<evento> no Financeiro (idempotente) + obrigação-alvo quitada ⇒ JA_RESOLVIDA + exige as duas empresas",
  CONTA_RELATADA: "parcelas valor+vencimento+fornecedor já registradas ⇒ OBRIGACAO_JA_REGISTRADA + trava por operação + confirmação com impressão dos dados",
  VINCULO_DE_DOCUMENTO: "vínculo idempotente pelo conteúdo e pela obrigação (enviarEvidencia) — repetir não duplica nem anexa duas vezes",
  CORRECAO_DE_CONTA: "versão da conta (campos) conferida na confirmação: conta alterada ⇒ pergunta desatualizada; execução com reserva idempotente",
  PRESTACAO_DE_SANGRIA: "tratada no Financeiro v2 (sangriasSwf: duplicidade por data/valor/fonte) — fora do motor do MOVA",
  SUBSTITUICAO_DE_DOCUMENTO: "hash do documento (documentos.marcar) e nota substituída (chave de acesso) — sem consulta de valor",
  TRANSFERENCIA_ENTRE_CONTAS: "não vira despesa (decisão ORIENTACAO); nada é criado",
  REEMBOLSO: "tratado como DESPESA_PAGA/CONTA_RELATADA (sem tipo próprio no MOVA)",
  EMPRESTIMO: "CATEGORIA EMPRESTIMOS_E_FINANCIAMENTOS: DESPESA_PAGA com confirmação humana obrigatória + mesma consulta de duplicidade",
});

const norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const digitos = (s) => String(s ?? "").replace(/\D+/g, "");
const cancelada = (t) => t?.situacao === "CANCELADA" || t?.situacao === "CANCELADO";
export const obrigacaoQuitada = (t) => t?.situacao === "QUITADA" || t?.situacao === "QUITADO" || t?.situacao === "PAGA" || t?.situacao === "PAGO" || (Number.isInteger(t?.saldoCentavos) && t.saldoCentavos === 0 && !cancelada(t));
const competenciaDe = (t) => String(t?.competencia ?? "").slice(0, 7) || null;
const dia = (d) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : null);
const idTx = (t) => norm(t?.idTransacao ?? t?.pagamento?.idTransacao ?? t?.comprovante?.idTransacao ?? t?.identificadorTransacao ?? "").replace(/ /g, "") || null;
const codBarras = (t) => digitos(t?.codigoBarras ?? t?.linhaDigitavel ?? t?.boleto?.codigoBarras ?? "") || null;
const numDoc = (t) => norm(t?.numeroDocumento ?? t?.numeroNota ?? "").replace(/ /g, "") || null;
const docFav = (t) => digitos(t?.fornecedor?.documento ?? t?.fornecedor?.cpfCnpj ?? t?.favorecidoDocumento ?? "") || null;
const nomeFav = (t) => t?.fornecedor?.nome ?? t?.fornecedor ?? t?.favorecido ?? "";
const hashes = (t) => [t?.documentoSha256, ...(t?.documentos ?? []).map((d) => d?.sha256)].filter(Boolean);

/** Favorecido: CPF/CNPJ igual (quando os dois têm) ⇒ sim; senão o compativel() do chamador (nome). Documentos diferentes ⇒ não. */
function mesmoFavorecido(c, t, compativel) {
  const dc = digitos(c.documentoFavorecido); const dt = docFav(t);
  if (dc && dt) return dc === dt;
  return Boolean(compativel?.(t));
}

/**
 * Compara UM candidato (o que o MOVA está prestes a criar/baixar) com UMA obrigação existente.
 * @returns {{nivel:"FORTE"|"COMBINADA"|"SINAL"|null, motivos:string[]}}
 */
export function compararComObrigacao(c, t, { compativel } = {}) {
  const motivos = [];
  // contra-evidência: transações distintas (ambas conhecidas)
  const ci = norm(c.idTransacao).replace(/ /g, "") || null; const ti = idTx(t);
  if (ci && ti && ci !== ti) return { nivel: null, motivos: ["TRANSACOES_DIFERENTES"] };
  if (ci && ti && ci === ti) motivos.push("IDENTIFICADOR_DE_TRANSACAO");
  const cb = digitos(c.codigoBarras) || null; const tb = codBarras(t);
  if (cb && tb && cb === tb) motivos.push("CODIGO_DE_BARRAS");
  const cn = norm(c.numeroDocumento).replace(/ /g, "") || null; const tn = numDoc(t);
  if (cn && tn && cn === tn && mesmoFavorecido(c, t, compativel)) motivos.push("NUMERO_DO_DOCUMENTO");
  if (c.hashDocumento && hashes(t).includes(c.hashDocumento)) motivos.push("HASH_DO_DOCUMENTO");
  if (motivos.length) return { nivel: "FORTE", motivos };
  const valorIgual = Number.isInteger(c.valorCentavos) && (t.valorOriginalCentavos === c.valorCentavos || t.saldoCentavos === c.valorCentavos);
  if (!valorIgual) return { nivel: null, motivos: [] };
  const comp = c.competencia ? String(c.competencia).slice(0, 7) : null; const tcomp = competenciaDe(t);
  if (comp && tcomp && comp !== tcomp) return { nivel: null, motivos: ["COMPETENCIA_DIFERENTE"] };
  const venc = dia(c.vencimento); const tvenc = dia(t.vencimento);
  const fav = mesmoFavorecido(c, t, compativel);
  // combinada: favorecido + valor + competência E vencimento. Sem vencimento impresso no documento, a DATA DO PAGAMENTO faz o papel
  // dele (o MOVA vence a despesa paga nessa data): bate quando a obrigação existente vence no dia em que este pagamento foi feito.
  const compBate = Boolean(comp && tcomp && comp === tcomp);
  const vencBate = Boolean(tvenc && ((venc && venc === tvenc) || (!venc && dia(c.dataPagamento) === tvenc)));
  if (fav && compBate && vencBate) return { nivel: "COMBINADA", motivos: ["FAVORECIDO", "VALOR", ...(compBate ? ["COMPETENCIA"] : []), ...(vencBate ? ["VENCIMENTO"] : [])] };
  return { nivel: "SINAL", motivos: ["VALOR", ...(fav ? ["FAVORECIDO"] : [])] };
}

/**
 * CONSULTA UNIFICADA. `candidato`: { valorCentavos, favorecido, documentoFavorecido, competencia, vencimento, descricao,
 * idTransacao, codigoBarras, numeroDocumento, hashDocumento }. `todas`: obrigações do Financeiro (qualquer situação).
 * `propostasPendentes`: propostas AGUARDANDO_REVISAO do MOVA (mesmo formato: valorCentavos/datas/leitura) — também contam.
 * @returns {{veredito:string, contas:object[], propostas:object[], motivos:string[]}}
 */
export function avaliarDuplicidade({ candidato, todas = [], propostasPendentes = [], compativel = null } = {}) {
  const fortes = []; const combinadas = []; const sinais = [];
  for (const t of todas) {
    if (cancelada(t)) continue;
    const r = compararComObrigacao(candidato, t, { compativel });
    if (r.nivel === "FORTE") fortes.push({ conta: t, motivos: r.motivos });
    else if (r.nivel === "COMBINADA") combinadas.push({ conta: t, motivos: r.motivos });
    else if (r.nivel === "SINAL") sinais.push({ conta: t, motivos: r.motivos });
  }
  const certas = fortes.length ? fortes : combinadas;
  if (certas.length) {
    const nivel = fortes.length ? "FORTE" : "COMBINADA";
    const quitadas = certas.filter((x) => obrigacaoQuitada(x.conta)); const abertas = certas.filter((x) => !obrigacaoQuitada(x.conta));
    const contas = certas.map((x) => x.conta); const motivos = [...new Set(certas.flatMap((x) => x.motivos))];
    // CONFLITO DE IDENTIDADE: o identificador documental aponta mais de uma obrigação, ou aponta uma obrigação cujo valor/favorecido não confere
    if (nivel === "FORTE" && (certas.length > 1 || certas.some((x) => !(x.conta.valorOriginalCentavos === candidato.valorCentavos || x.conta.saldoCentavos === candidato.valorCentavos)))) {
      return { veredito: VEREDITO.VARIAS, classe: CLASSE.CONFLITO_DE_IDENTIDADE, nivel, contas, propostas: [], motivos };
    }
    if (certas.length > 1 && !(quitadas.length === 1 && abertas.length === 0)) {
      return { veredito: abertas.length ? VEREDITO.VARIAS : VEREDITO.JA_PAGA, classe: abertas.length ? CLASSE.CONTA_EXISTENTE_ABERTA : CLASSE.POSSIVEL_DUPLICIDADE, nivel, contas, propostas: [], motivos };
    }
    // FORTE e paga ⇒ confirmada (vincula o documento); COMBINADA (sem identificador inequívoco) ⇒ só POSSÍVEL: pergunta/revisão, nunca rejeição definitiva
    const classe = quitadas.length ? (nivel === "FORTE" ? CLASSE.DUPLICIDADE_CONFIRMADA : CLASSE.POSSIVEL_DUPLICIDADE) : CLASSE.CONTA_EXISTENTE_ABERTA;
    return { veredito: quitadas.length ? VEREDITO.JA_PAGA : VEREDITO.ABERTA, classe, nivel, contas, propostas: [], motivos };
  }
  // proposta pendente equivalente (mesmo valor + competência/vencimento + mesmo favorecido) = reenvio/duplo caminho
  const props = (propostasPendentes ?? []).filter((p) => {
    if (p.valorCentavos !== candidato.valorCentavos) return false;
    const pc = String(p.datas?.competencia ?? p.competenciaRevisada ?? "").slice(0, 7) || null;
    const cc = candidato.competencia ? String(candidato.competencia).slice(0, 7) : null;
    if (pc && cc && pc !== cc) return false;
    const pi = norm(p.leitura?.idTransacao).replace(/ /g, "") || null; const ci = norm(candidato.idTransacao).replace(/ /g, "") || null;
    if (pi && ci) return pi === ci;
    return Boolean(compativel?.({ fornecedor: { nome: p.leitura?.favorecido ?? "" } })) && Boolean(pc && cc && pc === cc);
  });
  if (props.length) return { veredito: VEREDITO.ABERTA, classe: CLASSE.PROPOSTA_EXISTENTE, nivel: null, contas: [], propostas: props, motivos: ["PROPOSTA_PENDENTE_EQUIVALENTE"] };
  if (sinais.length) return { veredito: VEREDITO.SO_SINAL, classe: CLASSE.NOVA_OPERACAO_LEGITIMA, nivel: "SINAL", contas: sinais.map((x) => x.conta), propostas: [], motivos: [...new Set(sinais.flatMap((x) => x.motivos))] };
  return { veredito: VEREDITO.NENHUMA, classe: CLASSE.NOVA_OPERACAO_LEGITIMA, nivel: null, contas: [], propostas: [], motivos: [] };
}

/**
 * REVALIDAÇÃO na aprovação/execução: a proposta (já aceita pela pessoa) ainda faz sentido?
 * - BAIXA: a obrigação alvo já está quitada/saldo menor que o valor ⇒ JA_RESOLVIDA (baixa manual feita no meio do caminho);
 * - criação (DESPESA_PAGA/NOVA_OBRIGACAO/CONTA_RELATADA): equivalente FORTE/COMBINADA já existente ⇒ JA_RESOLVIDA com a conta.
 * @returns {{ok:true}|{ok:false, motivo:"JA_RESOLVIDA", detalhe:string, obrigacaoId:string|null}}
 */
export function revalidarProposta({ proposta, todas = [], compativel = null }) {
  const cmd = proposta?.comando ?? {};
  if (proposta?.tipo === "BAIXA_DE_OBRIGACAO") {
    const alvo = todas.find((t) => t.id === cmd.entrada?.obrigacaoId);
    if (alvo && !cancelada(alvo) && (obrigacaoQuitada(alvo) || (Number.isInteger(alvo.saldoCentavos) && cmd.entrada?.valorCentavos > alvo.saldoCentavos))) {
      return { ok: false, motivo: "JA_RESOLVIDA", detalhe: obrigacaoQuitada(alvo) ? "OBRIGACAO_JA_PAGA" : "SALDO_MENOR_QUE_O_VALOR", obrigacaoId: alvo.id };
    }
    return { ok: true };
  }
  if (proposta?.tipo === "INTERCOMPANY") {
    const alvo = todas.find((t) => t.id === (cmd.entrada?.obrigacaoId ?? null));
    if (alvo && !cancelada(alvo) && obrigacaoQuitada(alvo)) return { ok: false, motivo: "JA_RESOLVIDA", detalhe: "OBRIGACAO_JA_PAGA", obrigacaoId: alvo.id };
    return { ok: true };
  }
  if (!["DESPESA_PAGA", "NOVA_OBRIGACAO", "CONTA_RELATADA"].includes(proposta?.tipo)) return { ok: true };
  const e = cmd.entrada ?? {};
  const parcelas = Array.isArray(e.parcelas) && e.parcelas.length ? e.parcelas : [{ valorCentavos: e.valorOriginalCentavos ?? proposta.valorCentavos, vencimento: e.vencimento }];
  const proprias = (t) => String(t.fonte?.idExterno ?? t.idExternoFonte ?? "") === `MOVA:${proposta.id}`; // a própria aplicação anterior (idempotência)
  for (const p of parcelas) {
    const v = avaliarDuplicidade({
      candidato: { valorCentavos: p.valorCentavos, favorecido: e.contraparteNova?.nome ?? proposta.leitura?.favorecido, competencia: proposta.competenciaRevisada ?? e.competencia ?? proposta.datas?.competencia,
        vencimento: p.vencimento, idTransacao: proposta.leitura?.idTransacao, codigoBarras: proposta.leitura?.codigoBarras, numeroDocumento: proposta.leitura?.numeroDocumento,
        hashDocumento: proposta.evidencia?.sha256, dataPagamento: proposta.comando?.pagamento?.dataEfetiva ?? proposta.datas?.caixa ?? null },
      todas: todas.filter((t) => !proprias(t)), compativel,
    });
    // só identificador documental INEQUÍVOCO (FORTE) torna a proposta obsoleta; coincidência combinada fica para o humano que aprova
    if (v.nivel === "FORTE" && (v.veredito === VEREDITO.JA_PAGA || v.veredito === VEREDITO.ABERTA || v.veredito === VEREDITO.VARIAS)) {
      return { ok: false, motivo: "JA_RESOLVIDA", detalhe: v.veredito === VEREDITO.JA_PAGA ? "OBRIGACAO_EQUIVALENTE_JA_PAGA" : "OBRIGACAO_EQUIVALENTE_JA_EXISTE", obrigacaoId: v.contas[0]?.id ?? null };
    }
  }
  return { ok: true };
}

/**
 * O título do Financeiro não expõe o identificador da transação (ele fica na liquidação). Para as obrigações que o PRÓPRIO MOVA
 * aplicou, o identificador vem da proposta aplicada (resultado.obrigacaoId ⇒ leitura.idTransacao): dois comprovantes com
 * identificadores DIFERENTES são pagamentos distintos (contra-evidência); obrigações de outra origem (boleto, lançamento manual)
 * seguem comparadas por favorecido+valor+competência+vencimento.
 */
export function enriquecerComIdentificadores(todas, propostas) {
  const porObrigacao = new Map();
  for (const p of propostas ?? []) {
    const id = p.leitura?.idTransacao; const ob = p.resultado?.obrigacaoId;
    if (p.estado === "APLICADA" && id && ob) porObrigacao.set(ob, id);
  }
  return (todas ?? []).map((t) => (porObrigacao.has(t.id) && !t.idTransacao ? { ...t, idTransacao: porObrigacao.get(t.id) } : t));
}
