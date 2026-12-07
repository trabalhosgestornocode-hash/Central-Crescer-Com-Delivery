// MOVA — Agente 2, Frente D: ROTINA SEMANAL DOS ENTREGADORES pelo WhatsApp (ponte com o fechamento oficial do Financeiro).
//
// Reaproveita o fechamento semanal de Financeiro v2 (entregadoresProprios.js: semana seg–dom, prazo da nota = início + 8 dias,
// conferência de NF, liberação). Este módulo só COMPÕE mensagens e decide o encaminhamento; não escreve no Financeiro:
//   - o entregador é identificado pelo número CADASTRADO (lista fechada por unidade), nunca pelo nome digitado;
//   - ele só vê o PRÓPRIO fechamento (nunca o de outro entregador, nem total da unidade);
//   - a nota recebida vira PENDÊNCIA DE ANEXO para o Centro Financeiro (anexarDocumentoDoEntregador exige permissão de
//     escrita, que o MOVA não tem); a leitura/conferência automática da NFS-e continua sendo a do Financeiro;
//   - nenhuma mensagem sai sem o agendamento ligado e o envio liberado (mova.controle); nada de envio em teste.
import { reais, dataBr } from "../aplicacao/respostas.js";

const E164 = /^\+[1-9]\d{7,14}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRIVADO = /^[1-9]\d{7,14}@s\.whatsapp\.net$/;
const AGUARDANDO = ["AGUARDANDO_NF", "NF_REJEITADA"];
const LID = /^[0-9]{5,30}@lid$/;
/** 23/11: a nota pode chegar em PDF ou em imagem (foto/print legível); o anexo oficial do Financeiro aceita os três. */
export const MIMES_DA_NOTA = Object.freeze(["application/pdf", "image/jpeg", "image/png", "application/xml"]);
export const EXTENSAO_DA_NOTA = Object.freeze({ "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "application/xml": "xml" });
export const PERFIL_ENTREGADOR = "ENTREGADOR";

/** Lista fechada: { unidadeId, chave (do fechamento), telefoneE164, privado (jid), nome? }. Telefone único POR UNIDADE. */
export function validarEntregadores(lista = []) {
  const vistos = new Set();
  return Object.freeze(lista.map((x, i) => {
    if (!UUID.test(x?.unidadeId ?? "")) throw new TypeError(`entregadores[${i}].unidadeId`);
    if (typeof x.chave !== "string" || !x.chave.trim() || x.chave.length > 200) throw new TypeError(`entregadores[${i}].chave`);
    if (!E164.test(x.telefoneE164 ?? "")) throw new TypeError(`entregadores[${i}].telefoneE164`);
    if (!PRIVADO.test(x.privado ?? "")) throw new TypeError(`entregadores[${i}].privado`);
    const k = `${x.unidadeId.toLowerCase()}|${x.telefoneE164}`;
    if (vistos.has(k)) throw new TypeError(`entregadores[${i}]: telefone repetido na unidade`);
    vistos.add(k);
    const ids = Array.isArray(x.ids) ? x.ids : [];
    if (!ids.every((j) => LID.test(j))) throw new TypeError(`entregadores[${i}].ids`);
    if (x.organizacaoId != null && !UUID.test(x.organizacaoId)) throw new TypeError(`entregadores[${i}].organizacaoId`);
    return Object.freeze({ organizacaoId: x.organizacaoId?.toLowerCase() ?? null, unidadeId: x.unidadeId.toLowerCase(), chave: x.chave, telefoneE164: x.telefoneE164, privado: x.privado,
      ids: Object.freeze([...ids]), nome: x.nome ?? null, ativo: x.ativo !== false });
  }));
}

/**
 * Conversa privada de cada entregador ATIVO: só aquele número (PN + LIDs cadastrados), uma unidade, perfil ENTREGADOR, sem
 * consultas no grupo. O número que já é conversa de outra pessoa (equipe) não vira conversa de entregador (`ocupados`).
 */
export function conversasDosEntregadores(entregadores, { ocupados = new Set() } = {}) {
  const porJid = new Map();
  for (const e of entregadores) if (e.ativo) porJid.set(e.privado, [...(porJid.get(e.privado) ?? []), e]);
  // 23/11: o MESMO entregador (mesmo número) em DUAS empresas (ex.: Açaí e Subway) tem UMA conversa com as duas unidades e
  // um vínculo por unidade (`entregadores`). Antes a conversa era descartada e ele não recebia nada em nenhuma das duas.
  // Cada vínculo continua sendo da sua unidade: fechamento, obrigação, nota e envio nunca se misturam.
  const umaPorUnidade = (lista) => new Set(lista.map((e) => e.unidadeId)).size === lista.length && new Set(lista.map((e) => e.telefoneE164)).size === 1;
  return [...porJid.entries()].filter(([jid, lista]) => umaPorUnidade(lista) && !ocupados.has(jid)).map(([jid, lista]) => {
    const vinculos = Object.freeze(lista.map((e) => Object.freeze({ chave: e.chave, unidadeId: e.unidadeId, nome: e.nome })));
    const unidades = Object.freeze(lista.map((e) => e.unidadeId));
    const ids = [...new Set(lista.flatMap((e) => e.ids))];
    return Object.freeze({
      grupoId: jid, unidades, acesso: "LISTA", privada: true, derivada: true, consultasNoGrupo: Object.freeze([]),
      entregador: vinculos[0], entregadores: vinculos,
      participantes: Object.freeze([Object.freeze({ ids: Object.freeze([jid, ...ids]), telefones: Object.freeze([lista[0].telefoneE164]), perfil: PERFIL_ENTREGADOR, unidades, privado: jid, nome: lista[0].nome })]),
    });
  });
}

/** Quem é o entregador desta conversa privada (por JID ou telefone verificado). Ambíguo ou desconhecido ⇒ null. */
export function identificarEntregador(entregadores, { privado = null, telefoneE164 = null, unidadeId = null }) {
  const achados = entregadores.filter((x) => x.ativo && ((privado && x.privado === privado) || (telefoneE164 && x.telefoneE164 === telefoneE164)) && (!unidadeId || x.unidadeId === unidadeId));
  return achados.length === 1 ? achados[0] : null;
}

/** Frase obrigatória (decisão do proprietário, 23/11/2026): nenhuma mensagem de fechamento sai sem ela antes da liberação. */
export const FRASE_NOTA_FISCAL = "O pagamento somente será liberado após o recebimento e a validação da nota fiscal correspondente aos serviços prestados.";

const primeiroNome = (n) => String(n ?? "").trim().split(/\s+/)[0] || "";
const dia = (d) => Date.parse(`${d}T12:00:00Z`) / 86400000;

/**
 * Mensagem de segunda-feira: o fechamento da semana do PRÓPRIO entregador (visão `visaoDoFechamento` do Financeiro).
 * Sem fechamento ou com duplicidade em aberto ⇒ null (não envia número que ainda pode mudar).
 */
export function mensagemSemanal(fechamento, { unidade = null, empresa = null } = {}) {
  if (!fechamento || fechamento.duplicidade || !Number.isSafeInteger(fechamento.valorCentavos)) return null;
  const nome = primeiroNome(fechamento.entregador?.nome);
  const linhas = [
    `Olá${nome ? `, ${nome}` : ""}! Fechamento da semana ${dataBr(fechamento.semanaInicio)} a ${dataBr(fechamento.semanaFim)}:`,
    ...(empresa || unidade ? [`Empresa: ${empresa ?? unidade} — Unidade: ${unidade ?? empresa}`] : []),
    `• ${fechamento.entregas} entrega(s) — ${reais(fechamento.valorCentavos)}`,
  ];
  if (fechamento.ajustesCentavos) linhas.push(`• inclui ajustes de ${reais(fechamento.ajustesCentavos)}`);
  if (AGUARDANDO.includes(fechamento.situacaoDocumental)) {
    linhas.push(`Envie a nota fiscal (NFS-e em PDF) de ${reais(fechamento.valorCentavos)} por aqui até ${dataBr(fechamento.prazoDaNota)}.`);
    linhas.push(FRASE_NOTA_FISCAL);
    if (fechamento.vencimento) linhas.push(`Previsão de pagamento: ${dataBr(fechamento.vencimento)}, depois que a nota for conferida e aprovada.`);
  } else if (["NF_RECEBIDA", "NF_EM_CONFERENCIA", "NF_APROVADA"].includes(fechamento.situacaoDocumental)) {
    linhas.push("Sua nota já foi recebida e está em conferência.");
    linhas.push(FRASE_NOTA_FISCAL);
    if (fechamento.vencimento) linhas.push(`Previsão de pagamento: ${dataBr(fechamento.vencimento)}, depois da aprovação da nota.`);
  } else if (fechamento.situacaoDocumental === "LIBERADO_PAGAMENTO") {
    linhas.push(`Nota aprovada; pagamento liberado (vencimento ${dataBr(fechamento.vencimento)}).`);
  }
  linhas.push("Dúvidas sobre os valores: responda aqui que o financeiro confere.");
  return linhas.join("\n");
}

/** Cobrança da nota: só para quem ainda não mandou (ou teve a nota rejeitada), a partir de `diasAntes` do prazo. */
export function precisaCobrarNota(fechamento, hoje, { diasAntes = 2 } = {}) {
  if (!fechamento || fechamento.duplicidade || !AGUARDANDO.includes(fechamento.situacaoDocumental)) return false;
  return dia(hoje) >= dia(fechamento.prazoDaNota) - diasAntes;
}

export function mensagemCobrancaNota(f, hoje) {
  return hoje > f.prazoDaNota
    ? `Lembrete: a nota fiscal da semana ${dataBr(f.semanaInicio)} (${reais(f.valorCentavos)}) venceu o prazo em ${dataBr(f.prazoDaNota)}. Sem a nota o pagamento fica retido. Envie o PDF por aqui.`
    : `Lembrete: envie a nota fiscal da semana ${dataBr(f.semanaInicio)} (${reais(f.valorCentavos)}) até ${dataBr(f.prazoDaNota)}. Envie o PDF por aqui.`;
}

/** Aviso ao ENTREGADOR (privado) de que o pagamento da semana foi liberado. Só informa; a baixa continua sendo do Financeiro. */
export function mensagemLiberacaoAoEntregador(f, { empresa = null, unidade = null } = {}) {
  const nome = empresa ?? unidade;
  return `Seu pagamento da semana ${dataBr(f.semanaInicio)} a ${dataBr(f.semanaFim)}${nome ? ` (${nome})` : ""} foi liberado: ${reais(f.valorCentavos)}, com vencimento em ${dataBr(f.vencimento)}. A nota foi conferida; o pagamento sai na data do vencimento.`;
}

/**
 * Nota recebida no privado do entregador ⇒ pendência para o Centro Financeiro anexar pelo serviço oficial.
 * Só PDF; só para o fechamento do PRÓPRIO entregador que ainda aceite nota.
 */
export function pendenciaDeNota({ entregador, fechamento, midia, recebidoEm = null }) {
  if (String(midia?.mime ?? "").startsWith("audio/")) return { ok: false, motivo: "AUDIO_NAO_SUPORTADO" }; // 07/12: áudio não é nota nem pergunta legível
  if (!entregador || !fechamento) return { ok: false, motivo: "ENTREGADOR_OU_SEMANA_DESCONHECIDOS" };
  if (fechamento.entregador?.chave !== entregador.chave) return { ok: false, motivo: "FECHAMENTO_DE_OUTRO_ENTREGADOR" };
  if (!midia || !MIMES_DA_NOTA.includes(midia.mime)) return { ok: false, motivo: "NOTA_PRECISA_SER_PDF" };
  if (fechamento.situacaoDocumental === "LIBERADO_PAGAMENTO") return { ok: false, motivo: "PAGAMENTO_JA_LIBERADO" };
  if (fechamento.duplicidade) return { ok: false, motivo: "SEMANA_COM_DUPLICIDADE" };
  return {
    ok: true,
    pendencia: Object.freeze({
      tipo: "ANEXAR_NOTA_DO_ENTREGADOR", unidadeId: entregador.unidadeId, entregador: entregador.chave, inicio: fechamento.semanaInicio,
      evidencia: midia.referencia, sha256: midia.sha256 ?? null, recebidoEm,
      // Para a operação oficial anexarDocumentoDoEntregador({ inicio, entregador, arquivo, tipoAnexo: "NOTA_FISCAL" }), no Centro Financeiro.
      operacaoOficial: "anexarDocumentoDoEntregador",
    }),
    resposta: "Recebi sua nota. Ela vai para a conferência do financeiro; aviso quando o pagamento for liberado.",
  };
}

// ── 23/11/2026: cadastro pelo gestor, conferência da nota, aviso no grupo e relatório de quarta ───────────────────────────────

/**
 * Número informado pelo gestor → E.164 brasileiro e conversa privada. Aceita com ou sem +55, DDD, espaços e traços.
 * Celular com 11 dígitos (DDD + 9 + 8) ou fixo/legado com 10. Qualquer outra coisa ⇒ null (não cadastra).
 */
export function normalizarTelefoneBr(texto) {
  let d = String(texto ?? "").replace(/\D/g, "");
  if (d.length === 12 || d.length === 13) { if (!d.startsWith("55")) return null; d = d.slice(2); }
  if (d.length !== 10 && d.length !== 11) return null;
  if (!/^[1-9][1-9]/.test(d)) return null; // DDD válido
  if (d.length === 11 && d[2] !== "9") return null; // celular de 11 dígitos começa com 9
  return Object.freeze({ telefoneE164: `+55${d}`, privado: `55${d}@s.whatsapp.net` });
}

const normalizarNome = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z ]/g, " ").split(/\s+/).filter((p) => p.length > 2);
/** Mesma pessoa/empresa pelo nome: todos os termos do nome mais curto aparecem no outro (pelo menos 2, se houver). */
export function nomesConferem(a, b) {
  const x = normalizarNome(a), y = normalizarNome(b);
  if (!x.length || !y.length) return false;
  const [curto, longo] = x.length <= y.length ? [x, y] : [y, x];
  return curto.length >= Math.min(2, longo.length) && curto.every((p) => longo.includes(p));
}
const soDigitos = (s) => String(s ?? "").replace(/\D/g, "");

/**
 * Conferência da NFS-e lida contra o fechamento OFICIAL. Nunca libera nada: devolve CONFERE / DIVERGENTE / INCONCLUSIVA.
 *   valor: igual ao do fechamento; período: competência do mês da semana ou emissão a partir do início da semana;
 *   emitente: nome do entregador; tomador: CNPJ da unidade (quando cadastrado) ou nome da empresa/unidade.
 * A situação fiscal NÃO é consultada (sem fonte oficial integrada): o resultado diz isso, e a validação final é humana.
 */
export function conferirNotaDoEntregador({ leitura, fechamento, unidade = null, empresa = null, cnpjTomador = null, identidade = null, tomadorAprendido = null, chaveDuplicada = false }) {
  const motivos = [];
  const incertos = [];
  if (!leitura || leitura.legivel === false || leitura.tipoDocumento !== "NOTA_FISCAL") return Object.freeze({ resultado: "INCONCLUSIVA", motivos: Object.freeze(["NAO_E_NOTA_FISCAL_LEGIVEL"]), situacaoFiscal: "NAO_CONSULTADA" });
  if (leitura.confianca === "BAIXA") incertos.push("LEITURA_DE_BAIXA_CONFIANCA");
  if (!Number.isSafeInteger(leitura.valorCentavos)) incertos.push("VALOR_NAO_LIDO");
  else if (leitura.valorCentavos !== fechamento.valorCentavos) motivos.push("VALOR_DIFERENTE_DO_FECHAMENTO");
  const mesDaSemana = String(fechamento.semanaInicio).slice(0, 7), mesDoFim = String(fechamento.semanaFim ?? fechamento.semanaInicio).slice(0, 7);
  // 30/11: competência de OUTRO mês (ex.: nota de outubro para pagamento de novembro) tem motivo próprio: a nota é recusada (não anexada) e o entregador é avisado.
  if (leitura.competencia) { if (![mesDaSemana, mesDoFim].includes(leitura.competencia)) motivos.push("COMPETENCIA_DIVERGENTE"); }
  else if (leitura.dataEmissao) { if (leitura.dataEmissao < fechamento.semanaInicio) motivos.push("EMITIDA_ANTES_DA_SEMANA"); }
  else incertos.push("PERIODO_NAO_LIDO");
  // 28/11: com identidade fiscal, o CPF/CNPJ do prestador é a evidência principal; razão social/fantasia diferentes do nome operacional NÃO divergem.
  const emitente = leitura.favorecido ?? null, docPrestador = soDigitos(leitura.prestadorDocumento);
  const nomeConfere = (x) => nomesConferem(emitente, x);
  if (identidade?.situacao === "CONSOLIDADA" && docPrestador) { if (docPrestador !== soDigitos(identidade.documento)) motivos.push("PRESTADOR_DIFERENTE_DO_HISTORICO"); }
  else if (identidade?.situacao === "EM_REVISAO") incertos.push("IDENTIDADE_FISCAL_EM_REVISAO");
  else if (identidade?.situacao === "CONSOLIDADA") { if (!emitente) incertos.push("EMITENTE_NAO_LIDO"); else if (![fechamento.entregador?.nome, identidade.nome, identidade.nomeFantasia].some(nomeConfere)) incertos.push("EMITENTE_NAO_CONFIRMADO"); }
  else if (!emitente) incertos.push("EMITENTE_NAO_LIDO");
  else if (!nomeConfere(fechamento.entregador?.nome)) { if (docPrestador) incertos.push("EMITENTE_PENDENTE_DE_VALIDACAO"); else motivos.push("EMITENTE_NAO_E_O_ENTREGADOR"); }
  if (leitura.periodo?.inicio && fechamento.semanaFim && (leitura.periodo.inicio !== fechamento.semanaInicio || leitura.periodo.fim !== fechamento.semanaFim)) motivos.push("PERIODO_DIFERENTE");
  if (chaveDuplicada) motivos.push("NOTA_FISCAL_JA_RECEBIDA");
  const tomador = leitura.pagador ?? null, docTomador = soDigitos(leitura.documentoDestinatario);
  // MOVA 3.0 (Frente D): a unidade pode ter MAIS DE UM CNPJ cadastrado (documentos + titulares); `cnpjTomador` aceita texto ou lista. A nota do tomador cadastrado
  // confere; o tomador aprendido só vale na falta de cadastro (precedência de antes).
  const cadastrados = [].concat(cnpjTomador ?? []).map(soDigitos).filter((d) => d.length === 14);
  const cnpjsDoTomador = cadastrados.length ? cadastrados : [soDigitos(tomadorAprendido)].filter((d) => d.length === 14);
  if (cnpjsDoTomador.length && docTomador.length === 14) { if (!cnpjsDoTomador.includes(docTomador)) motivos.push("TOMADOR_DIFERENTE"); }
  else if (!tomador) incertos.push("TOMADOR_NAO_LIDO");
  else if (!nomesConferem(tomador, empresa) && !nomesConferem(tomador, unidade)) incertos.push("TOMADOR_NAO_CONFIRMADO");
  const resultado = motivos.length ? "DIVERGENTE" : incertos.length ? "INCONCLUSIVA" : "CONFERE";
  const divergeCompetencia = motivos.includes("COMPETENCIA_DIVERGENTE");
  return Object.freeze({ resultado, motivos: Object.freeze([...motivos, ...incertos]), situacaoFiscal: "NAO_CONSULTADA",
    ...(divergeCompetencia ? { competencia: Object.freeze({ lida: leitura.competencia, esperada: Object.freeze([...new Set([mesDaSemana, mesDoFim])]) }) } : {}) });
}

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
/** "2026-10" → "outubro/2026". */
export const mesPorExtenso = (aaaamm) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(aaaamm ?? "") ? `${MESES[Number(aaaamm.slice(5, 7)) - 1]}/${aaaamm.slice(0, 4)}` : String(aaaamm ?? "—"));
/** A nota foi recusada por competência diferente da do período a pagar (motivo gravado na nota, com a competência lida). */
export const notaRecusadaPorCompetencia = (n) => n?.estado === "RECUSADA" && String(n?.motivo ?? "").startsWith("COMPETENCIA_DIVERGENTE");
/**
 * 30/11: a semana aceita uma nota SUBSTITUTIVA? Só se já recebeu nota, ainda não foi liberada nem paga, não tem duplicidade e a nota
 * mais recente que o MOVA anexou foi lida com divergência de competência/período (nunca pagamento liberado/pago nem nota que conferia).
 */
export function substituivelPorCompetencia(fechamento, notasDaSemana, shaNovo = null) {
  if (!["NF_RECEBIDA", "NF_EM_CONFERENCIA", "NF_APROVADA"].includes(fechamento?.situacaoDocumental) || fechamento.situacaoPagamento === "PAGO" || fechamento.duplicidade) return false;
  if (notasDaSemana.some((n) => n.sha256 !== shaNovo && n.estado === "PENDENTE_ANEXO")) return false;
  const ultima = notasDaSemana.filter((n) => n.estado === "ANEXADA" && n.sha256 !== shaNovo).sort((x, y) => String(y.criadaEm).localeCompare(String(x.criadaEm)))[0];
  if (ultima && ultima.conferencia === "DIVERGENTE" && (ultima.leitura?.motivos ?? []).some((m) => ["COMPETENCIA_DIVERGENTE", "PERIODO_DIFERENTE"].includes(m))) return true;
  // MOVA 3.0 (Frente F): nota que o MOVA NÃO conseguiu ler/confirmar (foto ilegível, leitura inconclusiva) também pode ser substituída por uma nota que
  // CONFERE — antes ela travava a semana ("já tem nota recebida") e o entregador não conseguia mais enviar a nota correta. Só enquanto ninguém aprovou
  // (NF_RECEBIDA / NF_EM_CONFERENCIA); nunca depois de aprovada, liberada ou paga. A nota nova só entra se CONFERIR (regra da substitutiva).
  return Boolean(ultima && ultima.conferencia === "INCONCLUSIVA" && ["NF_RECEBIDA", "NF_EM_CONFERENCIA"].includes(fechamento.situacaoDocumental));
}

/**
 * 30/11: texto ao entregador (WhatsApp privado) quando a NFS-e veio com competência diferente da do período a pagar.
 * Diz o que foi lido × esperado, que a nota NÃO foi aceita, que o pagamento NÃO está liberado e o que enviar.
 */
export function mensagemCompetenciaDivergente(f, { lida, esperada, empresa = null, nome = null } = {}) {
  const n = primeiroNome(nome ?? f.entregador?.nome);
  const esp = (esperada ?? []).map(mesPorExtenso).join(" ou ");
  return [`Olá${n ? `, ${n}` : ""}! Recebi sua nota fiscal, mas a competência dela é ${mesPorExtenso(lida)} e o pagamento que estamos fazendo é de ${esp || "outro mês"}.`,
    `${empresa ? `🏢 ${empresa} — ` : ""}📅 Semana ${dataBr(f.semanaInicio)} a ${dataBr(f.semanaFim)} · 💰 ${reais(f.valorCentavos)}`,
    "Por isso essa nota NÃO foi aceita e o pagamento não está liberado.",
    `Envie por aqui uma nova NFS-e com a competência de ${esp || "o mês do pagamento"}. ${FRASE_NOTA_FISCAL}`].join(String.fromCharCode(10));
}

const MOTIVO_NOTA = Object.freeze({
  COMPETENCIA_DIVERGENTE: "competência diferente da do período a pagar", VALOR_DIFERENTE_DO_FECHAMENTO: "valor diferente do fechamento", PERIODO_DIFERENTE: "período diferente da semana", EMITIDA_ANTES_DA_SEMANA: "emitida antes da semana",
  EMITENTE_NAO_E_O_ENTREGADOR: "o emitente não é você", PRESTADOR_DIFERENTE_DO_HISTORICO: "o CPF/CNPJ do emitente é diferente do que consta no seu histórico de notas", NOTA_FISCAL_JA_RECEBIDA: "essa nota fiscal já foi recebida antes", TOMADOR_DIFERENTE: "o tomador não é a empresa", NAO_E_NOTA_FISCAL_LEGIVEL: "não deu para ler como nota fiscal",
});
/** Resposta ao entregador depois da leitura da nota (a liberação continua sendo do financeiro). */
export function respostaDaConferencia(f, conferencia) {
  const base = `nota da semana ${dataBr(f.semanaInicio)} (${reais(f.valorCentavos)})`;
  if (conferencia?.resultado === "DIVERGENTE") {
    const m = conferencia.motivos.map((x) => MOTIVO_NOTA[x]).filter(Boolean);
    return `Recebi sua ${base}, mas encontrei divergência: ${m.join("; ") || "dados diferentes do fechamento"}. O financeiro vai revisar; se precisar, envie a nota corrigida em PDF. ${FRASE_NOTA_FISCAL}`;
  }
  if (conferencia?.resultado === "CONFERE") return `Recebi sua ${base}: os dados conferem com o fechamento. Ela segue para a validação do financeiro; aviso quando o pagamento for liberado.`;
  return `Recebi sua ${base}. Ela ficou em análise pelo financeiro; aviso quando o pagamento for liberado. ${FRASE_NOTA_FISCAL}`;
}

/**
 * 28/11: confirmação ao entregador quando a nota foi RECEBIDA, CONFERIDA (dados compatíveis) e ANEXADA ao Financeiro. Modelo do proprietário.
 * Não afirma validação fiscal oficial: só que os dados conferem com o fechamento (a situação fiscal não é consultada).
 */
export function mensagemNotaConferida(f, { empresa, nome = null } = {}) {
  const n = primeiroNome(nome ?? f.entregador?.nome);
  // 29/11: se o pagamento desta semana JÁ está registrado, nunca manda "aguardar o pagamento"
  if (f.situacaoPagamento === "PAGO") return [`Olá${n ? `, ${n}` : ""}! 👋`, "✅ Sua nota fiscal foi recebida e conferida com sucesso!", `🏢 Empresa: ${empresa}`, `📅 Período: ${dataBr(f.semanaInicio)} a ${dataBr(f.semanaFim)}`,
    `🛵 Quantidade de entregas: ${f.entregas}`, `💰 Valor: ${reais(f.valorCentavos)}`, "📄 Nota fiscal: Conferida e anexada", "O pagamento desta semana já está registrado; nada mais a fazer por aqui.", "MOVA | Crescer com Delivery"].join(String.fromCharCode(10));
  return [`Olá${n ? `, ${n}` : ""}! 👋`, "✅ Sua nota fiscal foi recebida e conferida com sucesso!", `🏢 Empresa: ${empresa}`,
    `📅 Período: ${dataBr(f.semanaInicio)} a ${dataBr(f.semanaFim)}`, `🛵 Quantidade de entregas: ${f.entregas}`, `💰 Valor: ${reais(f.valorCentavos)}`,
    "📄 Nota fiscal: Conferida e anexada", ...(f.vencimento ? [`🗓️ Previsão de pagamento: ${dataBr(f.vencimento)}`] : []),
    "As informações estão de acordo com o fechamento. Agora, basta aguardar o pagamento.", "Assim que ele for registrado, você receberá uma notificação por aqui.", "MOVA | Crescer com Delivery"].join(String.fromCharCode(10));
}

/** Aviso no GRUPO financeiro da unidade quando a obrigação é LIBERADA (liberação documental não é pagamento bancário). */
export function avisoDeLiberacao(f, { unidade = null } = {}) {
  return [
    `Entregador liberado para pagamento${unidade ? ` — ${unidade}` : ""}:`,
    `• ${f.entregador?.nome ?? "Entregador"} — semana ${dataBr(f.semanaInicio)} a ${dataBr(f.semanaFim)} — ${reais(f.valorCentavos)}`,
    `Situação: nota validada, pagamento liberado (vencimento ${dataBr(f.vencimento)}). ${f.situacaoPagamento === "PAGO" ? "Pagamento bancário já registrado." : "Pagamento bancário ainda não registrado."}`,
  ].join("\n");
}

/** Classificação do relatório de quarta (por fechamento oficial e, se houver, pela nota recebida pelo MOVA). */
export function classeDoRelatorio(f, notaMova = null) {
  if (f.situacaoPagamento === "PAGO") return "PAGO";
  if (f.situacaoDocumental === "LIBERADO_PAGAMENTO") return "LIBERADO";
  if (f.situacaoDocumental === "NF_REJEITADA" || f.duplicidade || notaMova?.conferencia === "DIVERGENTE") return "DIVERGENCIA";
  if (["NF_RECEBIDA", "NF_EM_CONFERENCIA", "NF_APROVADA"].includes(f.situacaoDocumental) || notaMova) return "EM_ANALISE";
  return "SEM_NOTA";
}

/**
 * Relatório de quarta-feira de UMA unidade (o grupo só recebe a própria unidade). `fechamentos` = os oficiais considerados;
 * `notas` = notas recebidas pelo MOVA, por "entregador|semana".
 */
export function relatorioDeQuarta({ unidade, empresa = null, fechamentos, notas = new Map(), hoje }) {
  const grupos = { LIBERADO: [], SEM_NOTA: [], EM_ANALISE: [], DIVERGENCIA: [], PAGO: [] };
  for (const f of fechamentos) grupos[classeDoRelatorio(f, notas.get(`${f.entregador?.chave}|${f.semanaInicio}`))].push(f);
  const soma = (l) => l.reduce((s, f) => s + f.valorCentavos, 0);
  const linha = (f) => `  • ${f.entregador?.nome ?? "—"} (semana ${dataBr(f.semanaInicio)}) — ${reais(f.valorCentavos)}`;
  const bloco = (titulo, l) => [`${titulo}: ${l.length}`, ...l.map(linha)];
  const pendente = [...grupos.SEM_NOTA, ...grupos.EM_ANALISE, ...grupos.DIVERGENCIA];
  return [
    `Entregadores — situação em ${dataBr(hoje)}`,
    `Empresa: ${empresa ?? unidade} — Unidade: ${unidade}`,
    ...bloco("Liberados", grupos.LIBERADO), ...bloco("Sem nota", grupos.SEM_NOTA), ...bloco("Notas em análise", grupos.EM_ANALISE),
    ...bloco("Notas com divergência", grupos.DIVERGENCIA), ...bloco("Pagamentos realizados", grupos.PAGO),
    `Total liberado (a pagar): ${reais(soma(grupos.LIBERADO))}`,
    `Total pendente: ${reais(soma(pendente))}`,
    `Total pago: ${reais(soma(grupos.PAGO))}`,
  ].join("\n");
}

// ── 23/11/2026: entregador nas DUAS empresas — a nota vai para a obrigação certa, e a gerência de cada uma é avisada ────────

const termos = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
/** Palavras que identificam a unidade numa legenda: apelidos e a 1ª palavra própria do nome/empresa (ex.: "acai", "subway"). */
function marcasDaUnidade(u) {
  const marcas = new Set();
  for (const a of u?.apelidos ?? []) { const t = termos(a).join(" "); if (t.length >= 3) marcas.add(t); }
  for (const n of [u?.nome, u?.empresa]) { const t = termos(n).find((p) => p.length >= 4); if (t) marcas.add(t); }
  return marcas;
}
/** Unidades citadas no texto (legenda da nota). Só vale marca EXCLUSIVA de uma unidade, como palavra inteira ("saci" não decide). */
export function unidadesCitadas(texto, unidades) {
  const palavras = ` ${termos(texto).join(" ")} `;
  const tem = (m) => palavras.includes(` ${m} `);
  return unidades.filter((u) => [...marcasDaUnidade(u)].some((m) => tem(m) && !unidades.some((o) => o !== u && marcasDaUnidade(o).has(m))));
}

/**
 * Qual obrigação recebe a nota quando o entregador tem fechamento aguardando nota em MAIS DE UMA empresa.
 * `candidatos`: [{ unidade:{unidadeId,nome,empresa,apelidos}, cnpj, fechamento }] (só semanas aguardando nota, sem duplicidade).
 * Ordem de evidência (nunca "a primeira unidade"): 1) a legenda cita uma empresa; 2) só uma aguarda nota; 3) o tomador lido
 * (CNPJ, depois nome); 4) o valor lido igual a um único fechamento. Sem evidência suficiente ⇒ { ambigua: true } (perguntar).
 */
export function escolherObrigacaoDaNota({ candidatos, legenda = "", leitura = null }) {
  if (!candidatos.length) return Object.freeze({ nenhuma: true });
  const citadas = unidadesCitadas(legenda, candidatos.map((c) => c.unidade));
  if (citadas.length === 1) {
    const r = candidatos.filter((c) => c.unidade.unidadeId === citadas[0].unidadeId);
    return r.length === 1 ? Object.freeze({ escolhida: r[0], por: "LEGENDA" }) : Object.freeze({ nenhuma: true });
  }
  if (candidatos.length === 1) return Object.freeze({ escolhida: candidatos[0], por: "UNICA_AGUARDANDO_NOTA" });
  if (leitura) {
    const doc = soDigitos(leitura.documentoDestinatario);
    if (doc.length === 14) { const r = candidatos.filter((c) => c.cnpj && soDigitos(c.cnpj) === doc); if (r.length === 1) return Object.freeze({ escolhida: r[0], por: "CNPJ_DO_TOMADOR" }); }
    if (leitura.pagador) {
      const pelaMarca = unidadesCitadas(leitura.pagador, candidatos.map((c) => c.unidade)).map((u) => u.unidadeId);
      const r = candidatos.filter((c) => pelaMarca.includes(c.unidade.unidadeId) || nomesConferem(leitura.pagador, c.unidade.empresa) || nomesConferem(leitura.pagador, c.unidade.nome));
      if (r.length === 1) return Object.freeze({ escolhida: r[0], por: "NOME_DO_TOMADOR" });
    }
    if (Number.isSafeInteger(leitura.valorCentavos)) { const r = candidatos.filter((c) => c.fechamento.valorCentavos === leitura.valorCentavos); if (r.length === 1) return Object.freeze({ escolhida: r[0], por: "VALOR" }); }
  }
  return Object.freeze({ ambigua: true });
}

/** Pergunta ao entregador quando a nota pode ser de mais de uma empresa (nada é anexado até ele dizer). */
export function perguntaDeEmpresaDaNota(candidatos) {
  const nomes = candidatos.map((c) => `${c.unidade.empresa ?? c.unidade.nome} (semana ${dataBr(c.fechamento.semanaInicio)}, ${reais(c.fechamento.valorCentavos)})`);
  const exemplo = candidatos[candidatos.length - 1]?.unidade;
  return `Recebi o arquivo, mas você tem demonstrativos aguardando nota em mais de uma empresa: ${nomes.join(" e ")}. Envie a nota de novo escrevendo na mensagem de qual empresa ela é (por exemplo: "${exemplo?.apelidos?.[0] ?? exemplo?.nome ?? ""}").`;
}

// ── 28/11/2026 (PR #254): a nota vai para a SEMANA que ela comprova — não obrigatoriamente a mais antiga ──────────────────────

const fimDaSemana = (f) => f.semanaFim ?? new Date(Date.parse(`${f.semanaInicio}T12:00:00Z`) + 6 * 86400000).toISOString().slice(0, 10);
/** Datas citadas num texto ("09/11", "16-11-2026", "dia 9") no ano de referência. Sem dia/mês válidos ⇒ ignorada. */
export function datasCitadas(texto, anoPadrao) {
  const s = String(texto ?? "");
  const out = [];
  for (const m of s.matchAll(/(?<!\d)(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*(\d{2,4}))?(?!\d)/g)) {
    const d = Number(m[1]), me = Number(m[2]); let a = m[3] ? Number(m[3]) : anoPadrao; if (a < 100) a += 2000;
    if (d >= 1 && d <= 31 && me >= 1 && me <= 12) out.push(`${a}-${String(me).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  }
  return out;
}
/** Semanas (dos candidatos) que contêm TODAS as datas citadas. Sem data citada ⇒ null (nada a filtrar). */
function porDatasCitadas(texto, candidatos) {
  if (!candidatos.length) return null;
  const ano = Number(String(candidatos[0].fechamento.semanaInicio).slice(0, 4));
  const datas = datasCitadas(texto, ano);
  if (!datas.length) return null;
  return candidatos.filter((c) => datas.every((d) => d >= c.fechamento.semanaInicio && d <= fimDaSemana(c.fechamento)));
}
const estreitar = (lista, filtro) => { const r = lista.filter(filtro); return r.length ? r : lista; };

/**
 * Qual obrigação (empresa + semana) recebe a nota do entregador, entre TODAS as semanas dele que aguardam nota.
 * `candidatos`: [{ ent, unidade:{unidadeId,nome,empresa,apelidos}, cnpj, fechamento }] — só semanas aguardando nota, sem duplicidade e
 * sem outra nota já recebida. A semana mais antiga NUNCA é presumida. Evidências, nesta ordem, cada uma só ESTREITA (nunca força):
 *   empresa citada na legenda → período citado na legenda → CNPJ/nome do tomador lido → período de prestação lido →
 *   competência lida → emissão a partir do início da semana → valor lido igual ao do fechamento.
 * Uma só correspondência ⇒ { escolhida, por }. Mais de uma ⇒ { ambigua, opcoes } (perguntar). Sem leitura e ainda ambígua ⇒
 * { ambigua, precisaLeitura: true }. `outras`: semanas do entregador que NÃO aguardam nota — se o período lido apontar só para uma
 * delas, devolve { foraDasPendentes } (a resposta explica, nada é anexado).
 */
export function escolherSemanaDaNota({ candidatos, legenda = "", leitura = null, outras = [] }) {
  if (!candidatos.length) return Object.freeze({ nenhuma: true });
  let c = candidatos;
  const unidades = [...new Map(c.map((x) => [x.unidade.unidadeId, x.unidade])).values()];
  const citadas = unidadesCitadas(legenda, unidades);
  if (citadas.length === 1) { c = c.filter((x) => x.unidade.unidadeId === citadas[0].unidadeId); if (!c.length) return Object.freeze({ nenhuma: true }); }
  const peloTexto = porDatasCitadas(legenda, c);
  if (peloTexto?.length) c = peloTexto;
  if (c.length === 1) return Object.freeze({ escolhida: c[0], por: citadas.length === 1 || peloTexto?.length ? "LEGENDA" : "UNICA_AGUARDANDO_NOTA" });
  if (!leitura) return Object.freeze({ ambigua: true, precisaLeitura: true, opcoes: ordenar(c) });
  const por = [];
  const doc = soDigitos(leitura.documentoDestinatario);
  if (doc.length === 14) { const n = c.length; c = estreitar(c, (x) => x.cnpj && soDigitos(x.cnpj) === doc); if (c.length < n) por.push("CNPJ_DO_TOMADOR"); }
  else if (leitura.pagador) {
    const pelaMarca = unidadesCitadas(leitura.pagador, unidades).map((u) => u.unidadeId);
    const n = c.length; c = estreitar(c, (x) => pelaMarca.includes(x.unidade.unidadeId) || nomesConferem(leitura.pagador, x.unidade.empresa) || nomesConferem(leitura.pagador, x.unidade.nome));
    if (c.length < n) por.push("NOME_DO_TOMADOR");
  }
  const p = leitura.periodo;
  if (p?.inicio) {
    const exato = (f) => f.semanaInicio === p.inicio && (!p.fim || fimDaSemana(f) === p.fim);
    const n = c.length; c = estreitar(c, (x) => exato(x.fechamento)); if (c.length < n) por.push("PERIODO_LIDO");
    else if (!c.some((x) => exato(x.fechamento))) {
      const fora = outras.filter((f) => exato(f));
      if (fora.length === 1) return Object.freeze({ foraDasPendentes: fora[0] });
    }
  }
  if (/^\d{4}-\d{2}/.test(leitura.competencia ?? "")) {
    const mes = leitura.competencia.slice(0, 7);
    const n = c.length; c = estreitar(c, (x) => [String(x.fechamento.semanaInicio).slice(0, 7), fimDaSemana(x.fechamento).slice(0, 7)].includes(mes)); if (c.length < n) por.push("COMPETENCIA");
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(leitura.dataEmissao ?? "")) { const n = c.length; c = estreitar(c, (x) => x.fechamento.semanaInicio <= leitura.dataEmissao); if (c.length < n) por.push("EMISSAO"); }
  if (Number.isSafeInteger(leitura.valorCentavos)) { const n = c.length; c = estreitar(c, (x) => x.fechamento.valorCentavos === leitura.valorCentavos); if (c.length < n) por.push("VALOR"); }
  if (c.length === 1) return Object.freeze({ escolhida: c[0], por: por.join("+") || "LEITURA" });
  return Object.freeze({ ambigua: true, opcoes: ordenar(c) });
}
/** Opções da pergunta em ordem de semana (e de empresa na mesma semana). */
const ordenar = (c) => Object.freeze([...c].sort((a, b) => String(a.fechamento.semanaInicio).localeCompare(String(b.fechamento.semanaInicio)) || String(a.unidade.nome).localeCompare(String(b.unidade.nome))));

/** Rótulo de uma opção da pergunta: "09/11 a 15/11" (com a empresa quando há mais de uma). */
function rotuloDaOpcao(o, comEmpresa) {
  const periodo = `${dataBr(o.fechamento.semanaInicio).slice(0, 5)} a ${dataBr(fimDaSemana(o.fechamento)).slice(0, 5)}`;
  return comEmpresa ? `${o.unidade.empresa ?? o.unidade.nome} — ${periodo} (${reais(o.fechamento.valorCentavos)})` : periodo;
}
/** Pergunta ao entregador a qual período (e empresa, se houver mais de uma) a nota se refere. Nada é anexado até ele responder. */
export function perguntaDePeriodoDaNota(opcoes, leitura = null) {
  const comEmpresa = new Set(opcoes.map((o) => o.unidade.unidadeId)).size > 1;
  const valor = Number.isSafeInteger(leitura?.valorCentavos) ? leitura.valorCentavos : null;
  const mesmoValor = valor !== null && opcoes.every((o) => o.fechamento.valorCentavos === valor);
  return [
    `Recebi sua nota fiscal${valor !== null ? ` de ${reais(valor)}` : ""}. ${mesmoValor ? "Encontrei mais de um período compatível com esse valor." : "Encontrei mais de um período aguardando nota que pode corresponder a ela."}`,
    `Você poderia me informar a qual ${comEmpresa ? "empresa e semana" : "semana"} essa nota se refere?`,
    "",
    ...opcoes.map((o, i) => `${i + 1}. ${rotuloDaOpcao(o, comEmpresa)}`),
  ].join("\n");
}

/** Resposta que não identificou uma única opção: repete as opções, pedindo só o número. */
export function repeticaoDaPerguntaDePeriodo(opcoes) {
  const comEmpresa = new Set(opcoes.map((o) => o.unidade.unidadeId)).size > 1;
  return ["Não consegui identificar a semana pela sua resposta. Responda só com o número da opção:", "", ...opcoes.map((o, i) => `${i + 1}. ${rotuloDaOpcao(o, comEmpresa)}`)].join("\n");
}

const ORDINAIS = [["primeir"], ["segund"], ["terceir"], ["quart"], ["quint"], ["sext"]];
/**
 * Resposta do entregador à pergunta do período (memória da conversa). Aceita o número da opção ("2", "opção 2", "a segunda"),
 * a data/período ("16/11", "16/11 a 22/11", "dia 16") e a empresa, quando as opções são de empresas diferentes.
 * Devolve { indice } (uma única opção), { ambigua: true } (tentou responder, mas cabe em mais de uma / em nenhuma) ou { naoE: true }.
 */
export function interpretarEscolhaDePeriodo(texto, opcoes) {
  const t = ` ${termos(texto).join(" ")} `;
  if (!t.trim() || !opcoes.length) return Object.freeze({ naoE: true });
  let possiveis = opcoes.map((_, i) => i), tentou = false;
  const so = String(texto ?? "").trim().match(/^(?:op(?:c|ç)(?:a|ã)o\s*|n(?:u|ú)mero\s*|a\s+|o\s+)?(\d{1,2})[ºª.)]?$/i);
  if (so) { const i = Number(so[1]) - 1; if (i >= 0 && i < opcoes.length) return Object.freeze({ indice: i }); }
  const ord = ORDINAIS.findIndex((raizes) => raizes.some((r) => new RegExp(` (?:a |o )?${r}[ao]?(?: opcao| semana| periodo)? `).test(t) && !/ (?:feira|dia) /.test(t)));
  if (/ (?:ultim[ao]|mais recente|atual) /.test(t)) { possiveis = [opcoes.length - 1]; tentou = true; }
  else if (/ mais antig[ao] /.test(t)) { possiveis = [0]; tentou = true; }
  else if (ord >= 0) { possiveis = ord < opcoes.length ? [ord] : []; tentou = true; }
  const ano = Number(String(opcoes[0].fechamento.semanaInicio).slice(0, 4));
  // número solto fora da lista de opções ("16") = dia do mês
  const datas = [...datasCitadas(texto, ano), ...[...String(texto ?? "").matchAll(/\bdia\s+(\d{1,2})\b/gi)].map((m) => Number(m[1])), ...(so ? [Number(so[1])] : [])].filter((d) => typeof d !== "number" || (d >= 1 && d <= 31));
  if (datas.length) {
    tentou = true;
    possiveis = possiveis.filter((i) => datas.every((d) => {
      const f = opcoes[i].fechamento, fim = fimDaSemana(f);
      if (typeof d === "number") { const ini = Number(f.semanaInicio.slice(8, 10)), f2 = Number(fim.slice(8, 10)); return ini <= f2 ? d >= ini && d <= f2 : d >= ini || d <= f2; }
      return d >= f.semanaInicio && d <= fim;
    }));
  }
  const unidades = [...new Map(opcoes.map((o) => [o.unidade.unidadeId, o.unidade])).values()];
  if (unidades.length > 1) {
    const citadas = unidadesCitadas(texto, unidades).map((u) => u.unidadeId);
    if (citadas.length) { tentou = true; possiveis = possiveis.filter((i) => citadas.includes(opcoes[i].unidade.unidadeId)); }
  }
  if (!tentou) return Object.freeze({ naoE: true });
  return possiveis.length === 1 ? Object.freeze({ indice: possiveis[0] }) : Object.freeze({ ambigua: true });
}

/**
 * Avisos no GRUPO da gerência da unidade (sem valores e sem dados fiscais: só quem, a semana e a situação).
 * "Envio aceito" = a mensagem entrou na saída do MOVA rumo ao Gateway; a confirmação de entrega no aparelho não é medida.
 */
export function avisoDeDemonstrativo(f, { empresa = null, unidade = null } = {}, { falhou = false } = {}) {
  const quem = primeiroNome(f.entregador?.nome) || "entregador";
  const semana = `semana de ${dataBr(f.semanaInicio)} a ${dataBr(f.semanaFim)}`;
  // Só depois do retorno do WhatsApp: "aceito" = o WhatsApp recebeu a mensagem do MOVA (a leitura no aparelho não é medida).
  return falhou
    ? `⚠️ ${empresa ?? unidade ?? "Unidade"} — O demonstrativo de ${quem} (${semana}) NÃO foi entregue pelo WhatsApp. O financeiro precisa conferir o contato.`
    : `📨 ${empresa ?? unidade ?? "Unidade"} — Demonstrativo enviado para ${quem}, referente à ${semana} (aceito pelo WhatsApp). Aguardando nota fiscal.`;
}
const RESULTADO_NO_GRUPO = Object.freeze({
  CONFERE: "Conferência concluída: valor correspondente ao fechamento.",
  DIVERGENTE: "Conferência com divergência: pendente de revisão do financeiro.",
  INCONCLUSIVA: "Conferência inconclusiva: pendente de revisão do financeiro.",
});
/** 29/11: situação FINAL da nota no aviso ao grupo (só depois do desfecho real — "anexada" nunca é dito antes de o anexo existir). */
const SITUACAO_DA_NOTA = Object.freeze({
  CONFERIDA_ANEXADA: "Conferida e anexada ao Financeiro.",
  CONFERIDA_AGUARDANDO_ANEXO: "Conferida; aguardando o anexo ao Financeiro.",
  DIVERGENTE: "Divergência encontrada; pendente de revisão do financeiro.",
  DIVERGENTE_ANEXADA: "Anexada ao Financeiro com divergência; pendente de revisão do financeiro.",
  AGUARDANDO_REVISAO: "Recebida; aguardando revisão do financeiro.",
  AGUARDANDO_REVISAO_ANEXADA: "Anexada ao Financeiro; aguardando revisão do financeiro.",
  FALHA: "Falha ao processar ou anexar; o financeiro vai conferir.",
  COMPETENCIA_DIVERGENTE: "Recusada: competência diferente da do período a pagar. Pagamento NÃO liberado; aguardando nova nota do entregador.",
  DUPLICADA: "Nota já recebida antes (duplicada); nada novo foi registrado.",
});
export const SITUACOES_DA_NOTA = Object.freeze(Object.keys(SITUACAO_DA_NOTA));
export function avisoDeNotaNoGrupo(f, situacao, { empresa = null, unidade = null } = {}) {
  return [`📄 ${empresa ?? unidade ?? "Unidade"} — Nota fiscal recebida de ${primeiroNome(f.entregador?.nome) || "entregador"}, semana ${dataBr(f.semanaInicio)} a ${dataBr(f.semanaFim)}.`,
    `🛵 Entregas: ${f.entregas ?? 0} · 💰 Valor: ${reais(f.valorCentavos)}`, `Situação da nota: ${SITUACAO_DA_NOTA[situacao] ?? SITUACAO_DA_NOTA.AGUARDANDO_REVISAO}`].join(String.fromCharCode(10));
}
export function avisoDeNotaRecebida(f, resultado, { empresa = null, unidade = null } = {}) {
  return `📄 ${empresa ?? unidade ?? "Unidade"} — Nota fiscal recebida de ${primeiroNome(f.entregador?.nome) || "entregador"}, semana ${dataBr(f.semanaInicio)} a ${dataBr(f.semanaFim)}. ${RESULTADO_NO_GRUPO[resultado] ?? "Aguardando conferência do financeiro."}`;
}

/**
 * 23/11 (decisão do proprietário): RELATÓRIO da semana no grupo da gerência, depois que TODOS os demonstrativos foram aceitos
 * pelo WhatsApp — nome, valor e empresa de cada entregador, total por empresa e total geral (nunca soma o mesmo entregador
 * entre empresas numa linha só). `secoes`: [{ empresa, fechamentos }].
 */
export function relatorioSemanalNoGrupo(secoes, { semanaInicio, semanaFim }) {
  const linhas = [`📋 *Entregadores — semana ${dataBr(semanaInicio)} a ${dataBr(semanaFim)}*`];
  let total = 0, entregas = 0;
  const vencimentos = new Set();
  for (const { empresa, fechamentos } of secoes) {
    const validos = fechamentos.filter((f) => !f.duplicidade && Number.isSafeInteger(f.valorCentavos))
      .sort((x, y) => String(x.entregador?.nome ?? "").localeCompare(String(y.entregador?.nome ?? ""), "pt-BR"));
    if (!validos.length) continue;
    const soma = validos.reduce((n, f) => n + f.valorCentavos, 0), qtd = validos.reduce((n, f) => n + (f.entregas ?? 0), 0);
    linhas.push("", `*${empresa}*`, ...validos.map((f) => `• ${f.entregador?.nome ?? "entregador"} — ${reais(f.valorCentavos)}`), `*Total ${empresa}: ${reais(soma)}* (${qtd} entregas)`);
    total += soma; entregas += qtd;
    for (const f of validos) if (f.vencimento) vencimentos.add(f.vencimento);
  }
  if (secoes.length > 1) linhas.push("", `💰 *Total geral: ${reais(total)}* (${entregas} entregas)`);
  const venc = [...vencimentos].sort();
  linhas.push("", `✅ Todos os pagamentos já estão lançados no calendário do sistema${venc.length ? `, com vencimento em *${venc.map(dataBr).join(", ")}*` : ""}. Cada demonstrativo foi enviado ao entregador, e os pagamentos aguardam a nota fiscal de cada um.`);
  return linhas.join("\n");
}

/**
 * 07/12 — O entregador mandou uma imagem que NÃO é nota fiscal (print de valores, relatório): normalmente é uma DÚVIDA. A resposta compara o valor
 * lido com os fechamentos dele (por empresa e a soma) e explica, sem anexar nada. Só dados do próprio entregador; nunca afirma o que não confere.
 * @param {{ valorLido:number|null, secoes:Array<{empresa:string, f:object}> }} p  secoes = fechamento mais recente de cada empresa dele
 */
export function respostaDeImagemNaoFiscal({ valorLido, secoes }) {
  const lista = secoes.filter((s) => s.f && Number.isSafeInteger(s.f.valorCentavos));
  const linha = (s) => `• ${s.empresa}: ${reais(s.f.valorCentavos)} (${s.f.entregas} entrega(s), semana ${dataBr(s.f.semanaInicio)} a ${dataBr(s.f.semanaFim)})`;
  const abertura = "Recebi sua imagem. Ela não é uma nota fiscal, então não anexei nada.";
  if (!lista.length) return `${abertura} Ainda não há fechamento seu para comparar. Me diga qual é a sua dúvida que eu te ajudo.`;
  const soma = lista.reduce((t, s) => t + s.f.valorCentavos, 0);
  const igual = Number.isSafeInteger(valorLido) ? lista.find((s) => s.f.valorCentavos === valorLido) : null;
  const partes = [abertura];
  if (Number.isSafeInteger(valorLido) && lista.length > 1 && soma === valorLido) {
    partes.push(`O valor que aparece nela (${reais(valorLido)}) é a SOMA dos seus fechamentos nas duas empresas:`, ...lista.map(linha),
      "Cada empresa paga a sua parte separadamente, e cada uma precisa da sua própria nota fiscal, com o valor dela.");
  } else if (igual) {
    partes.push(`O valor que aparece nela (${reais(valorLido)}) confere com o seu fechamento:`, linha(igual));
  } else {
    if (Number.isSafeInteger(valorLido)) partes.push(`Ela mostra ${reais(valorLido)}. Pelo sistema, seus fechamentos mais recentes são:`); else partes.push("Pelo sistema, seus fechamentos mais recentes são:");
    partes.push(...lista.map(linha));
    if (Number.isSafeInteger(valorLido)) partes.push("Esses valores não batem com o da imagem. Me diga o que você está comparando (qual semana ou quais dias) que eu confiro com você e, se for o caso, passo para o financeiro.");
  }
  partes.push("Ficou alguma dúvida sobre esses valores?");
  return partes.join("\n");
}
