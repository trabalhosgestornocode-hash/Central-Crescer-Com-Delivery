// Financeiro 3.0 — Frente B: DINHEIRO FÍSICO (envelope diário, conferência da gerência, cofre, depósitos e pagamentos em espécie).
//
// Regras PURAS (sem gravação). O ciclo de um envelope:
//   1. o fechamento do caixa (manual ou lido das imagens do MOVA) chega ao Financeiro;
//   2. nasce o ENVELOPE DECLARADO = dinheiro contado − fundo fixo (o fundo fica no caixa; nunca é receita nem sai das vendas) → VERMELHO;
//   3. a gerência CONFERE fisicamente: o valor conferido (e só ele) entra no saldo CONFIRMADO do cofre → AMARELO;
//   4. depósitos (agrupados e/ou parciais, com comprovante) e pagamentos em espécie consomem o conferido, cada um registrado à parte;
//   5. VERDE só quando TODO o valor destinado ao depósito (conferido − pago em espécie) tem depósito COMPROVADO. Conferido ≠ depositado.
// Dinheiro usado integralmente em pagamentos NÃO vira depósito inventado: o envelope fica "Utilizado em pagamentos" (amarelo, saldo 0).
// Nada daqui entra na DRE: fundo fixo, envelope, cofre e depósito são movimentações PATRIMONIAIS (dinheiro mudando de lugar).
// Dinheiro sempre em centavos inteiros. Desconhecido é `null`, nunca zero.
import { CODIGO, falhar } from "./erros.js";

const enumerar = (...v) => Object.freeze(Object.fromEntries(v.map((x) => [x, x])));

export const SITUACAO_ENVELOPE = enumerar("A_CONFERIR", "CONFERIDO", "UTILIZADO_EM_PAGAMENTOS", "DEPOSITADO", "CANCELADO");
export const COR_ENVELOPE = Object.freeze({
  A_CONFERIR: "VERMELHO", CONFERIDO: "AMARELO", UTILIZADO_EM_PAGAMENTOS: "AMARELO", DEPOSITADO: "VERDE", CANCELADO: "NEUTRO",
});
export const ROTULO_ENVELOPE = Object.freeze({
  A_CONFERIR: "À conferir", CONFERIDO: "Conferido", UTILIZADO_EM_PAGAMENTOS: "Conferido — utilizado em pagamentos", DEPOSITADO: "Depositado", CANCELADO: "Cancelado",
});
export const TIPO_MOVIMENTO_COFRE = enumerar("DEPOSITO", "PAGAMENTO_EM_ESPECIE");
export const SITUACAO_MOVIMENTO_COFRE = enumerar("EM_TRANSITO", "COMPROVADO", "ESTORNADO");
/** Destino de uma retirada (sangria) da frente de caixa. Toda retirada nasce SANGRIA_DESTINO_NAO_IDENTIFICADO — nunca despesa presumida. */
export const DESTINO_SANGRIA = enumerar(
  "SANGRIA_DESTINO_NAO_IDENTIFICADO", "ENVELOPE", "COFRE", "PAGAMENTO_DE_DESPESA", "PAGAMENTO_DE_OBRIGACAO_EXISTENTE", "RETIRADA_PATRIMONIAL", "AJUSTE",
);
/** Destinos que são só dinheiro mudando de lugar (nunca DRE). */
export const DESTINOS_PATRIMONIAIS = Object.freeze(["ENVELOPE", "COFRE", "RETIRADA_PATRIMONIAL"]);

export const LIMITE_CENTAVOS = 100_000_000_00;
const exigirCentavos = (v, campo, { min = 0 } = {}) => {
  if (!Number.isInteger(v) || v < min || v > LIMITE_CENTAVOS) falhar(CODIGO.VALOR_INVALIDO, `${campo}: valor em centavos, inteiro${min > 0 ? " e positivo" : ""}.`, { campo });
  return v;
};

// ─────────────────────────────── fundo fixo por empresa × frente de caixa, com vigência ───────────────────────────────

/**
 * Fundos fixos com vigência. `fundos` = [{ caixa: string|null (null = todas as frentes da unidade), valorCentavos, vigenteDesde }].
 * Vale o MAIS ESPECÍFICO (frente antes da unidade) com a maior vigência ≤ data. Sem configuração vigente ⇒ null (nunca presumido).
 * `legado` = o fundo único antigo (`fundoFixoCaixaCentavos`), usado só quando não há nenhuma vigência cadastrada.
 */
export function fundoFixoVigente({ fundos = [], legado = null }, { caixa, data }) {
  const validos = fundos.filter((f) => f.vigenteDesde <= data);
  const melhor = (lista) => lista.sort((a, b) => b.vigenteDesde.localeCompare(a.vigenteDesde))[0] ?? null;
  const daFrente = caixa ? melhor(validos.filter((f) => f.caixa === caixa)) : null;
  const daUnidade = melhor(validos.filter((f) => f.caixa === null));
  const escolhido = daFrente ?? daUnidade;
  if (escolhido) return { valorCentavos: escolhido.valorCentavos, origem: daFrente ? "FRENTE_DE_CAIXA" : "UNIDADE", vigenteDesde: escolhido.vigenteDesde };
  if (!fundos.length && Number.isInteger(legado)) return { valorCentavos: legado, origem: "CONFIGURACAO_ANTERIOR", vigenteDesde: null };
  return { valorCentavos: null, origem: null, vigenteDesde: null };
}

/** Nova vigência de fundo fixo (append-only: a anterior continua valendo para as datas antigas). */
export function validarNovoFundoFixo(e, fundosAtuais = []) {
  const caixa = e.caixa === undefined || e.caixa === null || e.caixa === "" ? null : String(e.caixa).trim().slice(0, 40);
  const valorCentavos = exigirCentavos(e.valorCentavos, "valorCentavos");
  if (typeof e.vigenteDesde !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(e.vigenteDesde)) falhar(CODIGO.ENTRADA_INVALIDA, "vigenteDesde: AAAA-MM-DD.", { campo: "vigenteDesde" });
  if (fundosAtuais.some((f) => f.caixa === caixa && f.vigenteDesde === e.vigenteDesde)) falhar(CODIGO.OPERACAO_INVALIDA, "Já existe fundo fixo para esta frente nesta mesma data de vigência.", { motivo: "VIGENCIA_REPETIDA" });
  return { caixa, valorCentavos, vigenteDesde: e.vigenteDesde };
}

// ─────────────────────────────────────────── estado do envelope ───────────────────────────────────────────

/** Soma das alocações VÁLIDAS (não estornadas) dos movimentos do cofre em UM envelope, por tipo e situação. */
export function alocadoNoEnvelope(envelopeId, movimentos) {
  const r = { pagoCentavos: 0, depositoComprovadoCentavos: 0, depositoEmTransitoCentavos: 0 };
  for (const m of movimentos) {
    if (m.situacao === SITUACAO_MOVIMENTO_COFRE.ESTORNADO) continue;
    for (const a of m.alocacoes ?? []) {
      if (a.envelopeId !== envelopeId) continue;
      if (m.tipo === TIPO_MOVIMENTO_COFRE.PAGAMENTO_EM_ESPECIE) r.pagoCentavos += a.valorCentavos;
      else if (m.situacao === SITUACAO_MOVIMENTO_COFRE.COMPROVADO) r.depositoComprovadoCentavos += a.valorCentavos;
      else r.depositoEmTransitoCentavos += a.valorCentavos;
    }
  }
  return r;
}

/**
 * Estado DERIVADO do envelope (nunca gravado como verdade: é recalculado das conferências e dos movimentos).
 * `disponivelCentavos` = o que ainda está no cofre e pode ser depositado ou usado num pagamento.
 */
export function estadoDoEnvelope(envelope, movimentos) {
  if (envelope.situacao === SITUACAO_ENVELOPE.CANCELADO) return { situacao: "CANCELADO", cor: "NEUTRO", rotulo: ROTULO_ENVELOPE.CANCELADO, disponivelCentavos: 0, pagoCentavos: 0, depositadoCentavos: 0, emTransitoCentavos: 0, destinadoADepositoCentavos: 0 };
  const a = alocadoNoEnvelope(envelope.id, movimentos);
  const conferido = envelope.conferidoCentavos;
  if (conferido === null || conferido === undefined) {
    return { situacao: "A_CONFERIR", cor: "VERMELHO", rotulo: ROTULO_ENVELOPE.A_CONFERIR, disponivelCentavos: 0, pagoCentavos: 0, depositadoCentavos: 0, emTransitoCentavos: 0, destinadoADepositoCentavos: null };
  }
  const destinado = conferido - a.pagoCentavos;
  const disponivel = conferido - a.pagoCentavos - a.depositoComprovadoCentavos - a.depositoEmTransitoCentavos;
  const situacao = destinado > 0 && a.depositoComprovadoCentavos >= destinado ? "DEPOSITADO"
    : destinado <= 0 && a.pagoCentavos > 0 ? "UTILIZADO_EM_PAGAMENTOS"
    : "CONFERIDO";
  return {
    situacao, cor: COR_ENVELOPE[situacao], rotulo: ROTULO_ENVELOPE[situacao], disponivelCentavos: disponivel, pagoCentavos: a.pagoCentavos,
    depositadoCentavos: a.depositoComprovadoCentavos, emTransitoCentavos: a.depositoEmTransitoCentavos, destinadoADepositoCentavos: Math.max(destinado, 0),
  };
}

/**
 * Conferência física pela gerência. Diferença entre o contado e o declarado EXIGE justificativa (vira divergência registrada).
 * Conferir de novo (recontagem) só antes de qualquer depósito/pagamento usar o envelope, e também com justificativa.
 */
export function validarConferencia(envelope, { valorConferidoCentavos, justificativa = null }, movimentos = []) {
  if (envelope.situacao === SITUACAO_ENVELOPE.CANCELADO) falhar(CODIGO.OPERACAO_INVALIDA, "Envelope cancelado.", { motivo: "ENVELOPE_CANCELADO" });
  const valor = exigirCentavos(valorConferidoCentavos, "valorConferidoCentavos");
  const j = typeof justificativa === "string" && justificativa.trim() ? justificativa.trim().slice(0, 500) : null;
  const jaConferido = envelope.conferidoCentavos !== null && envelope.conferidoCentavos !== undefined;
  if (jaConferido) {
    const usado = alocadoNoEnvelope(envelope.id, movimentos);
    if (usado.pagoCentavos + usado.depositoComprovadoCentavos + usado.depositoEmTransitoCentavos > 0) falhar(CODIGO.OPERACAO_INVALIDA, "O envelope já foi usado em depósito ou pagamento: estorne esses movimentos antes de refazer a conferência.", { motivo: "ENVELOPE_EM_USO" });
    if (!j) falhar(CODIGO.ENTRADA_INVALIDA, "Envelope já conferido: para refazer a conferência, informe a justificativa.", { campo: "justificativa" });
  }
  const declarado = envelope.declaradoCentavos;
  const diferenca = declarado === null || declarado === undefined ? null : valor - declarado;
  if (diferenca !== null && diferenca !== 0 && !j) falhar(CODIGO.ENTRADA_INVALIDA, `O valor conferido difere do declarado em ${diferenca} centavos: informe a justificativa.`, { campo: "justificativa", diferencaCentavos: diferenca });
  return { valorConferidoCentavos: valor, diferencaCentavos: diferenca, justificativa: j, recontagem: jaConferido };
}

/**
 * Distribui um valor (depósito ou pagamento) pelos envelopes escolhidos. Só envelopes CONFERIDOS com saldo disponível no cofre
 * (dinheiro não conferido não está no cofre). Sem alocação explícita: do envelope mais antigo para o mais novo (parcial permitido).
 * `estados` = Map(envelopeId → estadoDoEnvelope); `envelopes` = os registros escolhidos.
 */
export function planejarAlocacao({ valorCentavos, envelopes, estados, alocacoesExplicitas = null }) {
  exigirCentavos(valorCentavos, "valorCentavos", { min: 1 });
  if (!envelopes.length) falhar(CODIGO.ENTRADA_INVALIDA, "Escolha ao menos um envelope.", { campo: "envelopeIds" });
  const ids = new Set();
  for (const e of envelopes) {
    if (ids.has(e.id)) falhar(CODIGO.ENTRADA_INVALIDA, "Envelope repetido na seleção.", { campo: "envelopeIds" });
    ids.add(e.id);
    const s = estados.get(e.id);
    if (!s || s.situacao === "A_CONFERIR") falhar(CODIGO.OPERACAO_INVALIDA, `Envelope de ${e.data} (frente ${e.caixa}) ainda não foi conferido: o dinheiro só sai do cofre depois da conferência física.`, { motivo: "ENVELOPE_NAO_CONFERIDO", envelopeId: e.id });
    if (s.situacao === "CANCELADO") falhar(CODIGO.OPERACAO_INVALIDA, "Envelope cancelado.", { motivo: "ENVELOPE_CANCELADO", envelopeId: e.id });
  }
  let alocacoes;
  if (alocacoesExplicitas) {
    alocacoes = alocacoesExplicitas.map((a, i) => {
      if (!ids.has(a.envelopeId)) falhar(CODIGO.ENTRADA_INVALIDA, `alocacoes[${i}]: envelope fora da seleção.`, { campo: `alocacoes[${i}]` });
      return { envelopeId: a.envelopeId, valorCentavos: exigirCentavos(a.valorCentavos, `alocacoes[${i}].valorCentavos`, { min: 1 }) };
    });
    if (new Set(alocacoes.map((a) => a.envelopeId)).size !== alocacoes.length) falhar(CODIGO.ENTRADA_INVALIDA, "Um envelope aparece duas vezes nas alocações.", { campo: "alocacoes" });
    if (alocacoes.reduce((s, a) => s + a.valorCentavos, 0) !== valorCentavos) falhar(CODIGO.VALOR_INVALIDO, "A soma das alocações precisa ser igual ao valor total.", { campo: "alocacoes" });
  } else {
    let resto = valorCentavos;
    alocacoes = [];
    for (const e of [...envelopes].sort((a, b) => a.data.localeCompare(b.data) || a.caixa.localeCompare(b.caixa))) {
      if (!resto) break;
      const v = Math.min(resto, estados.get(e.id).disponivelCentavos);
      if (v > 0) { alocacoes.push({ envelopeId: e.id, valorCentavos: v }); resto -= v; }
    }
    if (resto > 0) falhar(CODIGO.VALOR_INVALIDO, `O valor passa do disponível nos envelopes escolhidos em ${resto} centavos.`, { motivo: "ACIMA_DO_DISPONIVEL", excedenteCentavos: resto });
  }
  for (const a of alocacoes) {
    const disp = estados.get(a.envelopeId).disponivelCentavos;
    if (a.valorCentavos > disp) falhar(CODIGO.VALOR_INVALIDO, `Alocação acima do disponível no envelope (${disp} centavos).`, { motivo: "ACIMA_DO_DISPONIVEL", envelopeId: a.envelopeId });
  }
  return alocacoes;
}

// ─────────────────────────────────────────── cofre e calendário ───────────────────────────────────────────

/**
 * Posição do dinheiro físico. Envelopes não conferidos ficam EM TRÂNSITO (declarados, não confirmados) — nunca no saldo do cofre.
 * Saldo confirmado do cofre = Σ conferido − Σ pago em espécie − Σ depositado (comprovado ou em trânsito para o banco).
 */
export function posicaoDoCofre(envelopes, movimentos) {
  const r = { envelopesEmTransitoCentavos: 0, envelopesEmTransitoQuantidade: 0, conferidoCentavos: 0, pagoEmEspecieCentavos: 0, depositosEmTransitoCentavos: 0, depositadoCentavos: 0, saldoConfirmadoCentavos: 0, divergenciasConferenciaCentavos: 0 };
  for (const e of envelopes) {
    if (e.situacao === SITUACAO_ENVELOPE.CANCELADO) continue;
    if (e.conferidoCentavos === null || e.conferidoCentavos === undefined) { r.envelopesEmTransitoCentavos += e.declaradoCentavos ?? 0; r.envelopesEmTransitoQuantidade += 1; continue; }
    r.conferidoCentavos += e.conferidoCentavos;
    r.divergenciasConferenciaCentavos += (e.dados?.conferencia ?? e.conferencia)?.diferencaCentavos ?? 0;
  }
  for (const m of movimentos) {
    if (m.situacao === SITUACAO_MOVIMENTO_COFRE.ESTORNADO) continue;
    if (m.tipo === TIPO_MOVIMENTO_COFRE.PAGAMENTO_EM_ESPECIE) r.pagoEmEspecieCentavos += m.valorCentavos;
    else if (m.situacao === SITUACAO_MOVIMENTO_COFRE.COMPROVADO) r.depositadoCentavos += m.valorCentavos;
    else r.depositosEmTransitoCentavos += m.valorCentavos;
  }
  r.saldoConfirmadoCentavos = r.conferidoCentavos - r.pagoEmEspecieCentavos - r.depositadoCentavos - r.depositosEmTransitoCentavos;
  return r;
}

const PRIORIDADE_COR = { VERMELHO: 3, AMARELO: 2, VERDE: 1, NEUTRO: 0 };

/**
 * Calendário do DINHEIRO FÍSICO (não é calendário de abertura/fechamento). Cor do dia = a pior entre os envelopes do dia
 * (vermelho > amarelo > verde). Dia sem envelope fica NEUTRO, mesmo com venda em dinheiro (aparece o aviso "sem envelope").
 * `porDia` = Map(data → { vendasEmDinheiroCentavos, sangriasCentavos, reforcosCentavos }) — informativo, nunca muda a cor.
 */
export function calendarioDoCaixaFisico({ inicio, fim, envelopes, movimentos, porDia = new Map() }) {
  const estados = new Map(envelopes.map((e) => [e.id, estadoDoEnvelope(e, movimentos)]));
  const dias = [];
  for (let d = new Date(`${inicio}T12:00:00Z`); d.toISOString().slice(0, 10) <= fim; d.setUTCDate(d.getUTCDate() + 1)) {
    const data = d.toISOString().slice(0, 10);
    const doDia = envelopes.filter((e) => e.data === data && e.situacao !== SITUACAO_ENVELOPE.CANCELADO);
    const info = porDia.get(data) ?? null;
    const cores = doDia.map((e) => estados.get(e.id).cor);
    const cor = cores.reduce((pior, c) => (PRIORIDADE_COR[c] > PRIORIDADE_COR[pior] ? c : pior), "NEUTRO");
    const total = (k) => doDia.reduce((s, e) => s + (estados.get(e.id)[k] ?? 0), 0);
    dias.push({
      data, cor, situacao: doDia.length ? (cor === "VERMELHO" ? "A_CONFERIR" : cor === "AMARELO" ? "CONFERIDO" : "DEPOSITADO") : "SEM_ENVELOPE",
      envelopes: doDia.map((e) => ({ id: e.id, caixa: e.caixa, origem: e.origem, declaradoCentavos: e.declaradoCentavos, conferidoCentavos: e.conferidoCentavos ?? null, ...estados.get(e.id) })),
      declaradoCentavos: doDia.reduce((s, e) => s + (e.declaradoCentavos ?? 0), 0),
      conferidoCentavos: doDia.some((e) => e.conferidoCentavos !== null && e.conferidoCentavos !== undefined) ? doDia.reduce((s, e) => s + (e.conferidoCentavos ?? 0), 0) : null,
      pagoCentavos: total("pagoCentavos"), depositadoCentavos: total("depositadoCentavos"), emTransitoCentavos: total("emTransitoCentavos"), disponivelCentavos: total("disponivelCentavos"),
      vendasEmDinheiroCentavos: info?.vendasEmDinheiroCentavos ?? null, sangriasCentavos: info?.sangriasCentavos ?? null, reforcosCentavos: info?.reforcosCentavos ?? null,
      aviso: !doDia.length && (info?.vendasEmDinheiroCentavos ?? 0) > 0 ? "Venda em dinheiro sem envelope registrado." : null,
    });
  }
  const contar = (c) => dias.filter((x) => x.cor === c).length;
  return { inicio, fim, dias, legenda: { VERMELHO: "À conferir", AMARELO: "Conferido", VERDE: "Depositado", NEUTRO: "Sem envelope" }, contagem: { vermelho: contar("VERMELHO"), amarelo: contar("AMARELO"), verde: contar("VERDE"), neutro: contar("NEUTRO") } };
}

/**
 * Sangria com destino. Retiradas de tela SAIPOS nascem SANGRIA_DESTINO_NAO_IDENTIFICADO. Pagamento de obrigação existente exige
 * a liquidação feita pelo motor oficial de baixa (nunca nova despesa); despesa nova exige a conta criada pelo fluxo de prestação.
 */
export function validarDestinoDeSangria({ destino, liquidacaoId = null, obrigacaoId = null, envelopeId = null, justificativa = null }) {
  if (!DESTINO_SANGRIA[destino]) falhar(CODIGO.ENTRADA_INVALIDA, `destino: use ${Object.keys(DESTINO_SANGRIA).join(", ")}.`, { campo: "destino" });
  if (destino === "PAGAMENTO_DE_OBRIGACAO_EXISTENTE" && (!obrigacaoId || !liquidacaoId)) falhar(CODIGO.ENTRADA_INVALIDA, "Pagamento de conta existente: informe a conta e a baixa feita pelo motor oficial (nunca uma despesa nova).", { campo: "liquidacaoId" });
  if (destino === "ENVELOPE" && !envelopeId) falhar(CODIGO.ENTRADA_INVALIDA, "Sangria para envelope: informe o envelope.", { campo: "envelopeId" });
  if (["AJUSTE", "RETIRADA_PATRIMONIAL"].includes(destino) && !(typeof justificativa === "string" && justificativa.trim())) falhar(CODIGO.ENTRADA_INVALIDA, "Ajuste e retirada patrimonial exigem justificativa.", { campo: "justificativa" });
  return { destino, liquidacaoId, obrigacaoId, envelopeId, justificativa: justificativa?.trim() || null, entraNaDre: false, patrimonial: DESTINOS_PATRIMONIAIS.includes(destino) };
}
