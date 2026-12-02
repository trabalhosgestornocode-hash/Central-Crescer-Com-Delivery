// Financeiro 3.0 — Frente A: FECHAMENTO DE CAIXA SAIPOS LIDO DAS IMAGENS (prints enviados pela equipe ao grupo do MOVA).
//
// Este módulo é PURO e DETERMINÍSTICO: recebe o que o leitor de imagens extraiu (um objeto por imagem) e decide, sem IA:
//   - a SESSÃO de caixa a que cada imagem pertence (ID da frente de caixa da SAIPOS; sem ID ⇒ não agrupa, fica pendente);
//   - a DEDUPLICAÇÃO (mesma mensagem ou mesmo hash de imagem ⇒ ignorada, nunca soma de novo);
//   - a CONSOLIDAÇÃO de imagens complementares (cada imagem traz parte das modalidades) em UM registro;
//   - a CORREÇÃO (imagem mais nova com valor diferente ⇒ nova versão; a anterior fica em `substituicoes`, nunca some);
//   - a VALIDAÇÃO matemática (dinheiro esperado, sobra/falta, Σ modalidades × totalizadores da tela);
//   - os CAMPOS AUSENTES e a CONFIANÇA por campo (o que não foi lido fica null — nunca zero, nunca inventado);
//   - quando a sessão está PRONTA para UMA confirmação consolidada no grupo (sem respostas repetidas).
//
// O que este módulo NÃO faz: não grava, não cria receita, não presume que o caixa foi fechado em definitivo (prints tirados antes da
// confirmação final ficam PRELIMINAR) e não presume que o dinheiro do envelope chegou à gerência (isso é a conferência física).
// O total da tela de fechamento NÃO é faturamento: ele inclui o fundo fixo e exclui as sangrias, e mistura iFood/online (só conferência).
import { CODIGO, falhar } from "./erros.js";
import { GRUPO_FECHAMENTO } from "./fechamentoManual.js";
import { bandeiraNormalizada } from "./taxasContratadas.js";

export const VERSAO_REGRAS_IMAGEM = 1;
/** Abaixo disso (em %, inteiro) o campo é marcado como de baixa confiança (o leitor informa 0..100 por campo). */
export const CONFIANCA_MINIMA = 90;
/** Quanto esperar por imagens complementares depois da última, antes de confirmar mesmo incompleta (ms). */
export const JANELA_COMPLEMENTO_MS = 10 * 60 * 1000;

export const SITUACAO_EXTRACAO = Object.freeze({
  COMPLETA: "COMPLETA",                       // todos os campos obrigatórios + todas as contas fecham
  INCOMPLETA: "INCOMPLETA",                   // falta campo ou modalidade (Σ não bate com o totalizador)
  DIVERGENTE: "DIVERGENTE",                   // os números lidos se contradizem (erro de leitura ou tela inconsistente)
});
export const SITUACAO_SESSAO = Object.freeze({ PRELIMINAR: "PRELIMINAR", FECHAMENTO_CONFIRMADO: "FECHAMENTO_CONFIRMADO" });

const CAMPOS_DINHEIRO = ["aberturaCentavos", "vendasCentavos", "sangriasCentavos", "reforcosCentavos", "transferenciasCentavos", "esperadoCentavos", "contadoCentavos", "diferencaCentavos"];
const CAMPOS_TOTAIS = ["esperadoCentavos", "informadoCentavos", "diferencaCentavos"];
const CAMPOS_CABECALHO = ["idFrenteCaixa", "data", "horaAbertura", "horaFechamento", "observacaoAbertura", "observacaoFechamento"];
const OBRIGATORIOS_DINHEIRO = ["aberturaCentavos", "vendasCentavos", "sangriasCentavos", "reforcosCentavos", "transferenciasCentavos", "contadoCentavos"];

/** Texto comparável: sem acento, minúsculas, espaços simples. */
export const normalizarNome = (t) => String(t ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const BANDEIRAS = ["elo", "master", "mastercard", "visa", "amex", "hipercard", "hiper", "cabal", "diners", "banescard", "sorocred"];
const VALES = ["alelo", "sodexo", "pluxee", "ticket", "vr", "ben", "verocard", "up", "greencard", "vale"];

/**
 * Modalidade como a SAIPOS escreveu → classificação financeira NORMALIZADA. O nome original é sempre preservado.
 * `pendente` = a modalidade não tem destino financeiro seguro e precisa de decisão (nunca é presumida).
 */
export function classificarModalidade(nomeOriginal) {
  const n = normalizarNome(nomeOriginal);
  const comBandeira = (grupo, resto) => {
    const b = BANDEIRAS.find((x) => resto === x || resto.startsWith(`${x} `) || resto.endsWith(` ${x}`));
    return b ? { grupo, bandeira: bandeiraNormalizada(b), pendente: null } : { grupo, bandeira: "NAO_INFORMADA", pendente: "Bandeira não identificada no nome da modalidade." };
  };
  if (n === "dinheiro") return { grupo: "DINHEIRO", bandeira: null, pendente: null };
  if (/^credito\b/.test(n)) return comBandeira("CREDITO", n.replace(/^credito\s*/, ""));
  if (/^debito\b/.test(n)) return comBandeira("DEBITO", n.replace(/^debito\s*/, ""));
  if (/\bifood\b/.test(n)) return { grupo: "IFOOD_CONFERENCIA", bandeira: null, pendente: null };
  if (/\b99 ?food\b/.test(n)) return { grupo: "NOVENTA_E_NOVE_FOOD_CONFERENCIA", bandeira: null, pendente: null };
  if (/\banota ?ai\b/.test(n)) return { grupo: "ANOTA_AI", bandeira: null, pendente: null };
  if (n === "pix") return { grupo: "PIX", bandeira: null, pendente: null };
  if (/^(voucher|vale|refeicao|alimentacao)\b/.test(n)) {
    const v = VALES.find((x) => n.split(" ").includes(x) && x !== "vale");
    if (v) return { grupo: "VOUCHER", bandeira: bandeiraNormalizada(v), pendente: null };
  }
  // Sem regra segura: fica à parte, com o motivo (as que já apareceram em fechamentos reais têm o motivo próprio).
  const motivos = {
    "maquina subway": "Pago na máquina de cartão de OUTRA empresa (Subway): o dinheiro entra na conta da outra empresa — decidir o tratamento entre empresas.",
    "pagamento nao cadastrado": "Forma de pagamento não cadastrada na SAIPOS: não há como saber o meio nem a conta de destino.",
    "pago online": "Pagamento online (canal digital): confirmar o canal e o recebedor antes de tratar como faturamento.",
    "pago online via pix": "Pix online: confirmar o recebedor (conta da loja ou intermediador) antes de conciliar.",
    "voucher parceiro desconto": "Voucher de DESCONTO de parceiro: pode ser abatimento (não é dinheiro recebido) — confirmar com o parceiro.",
  };
  return { grupo: "OUTRA", bandeira: null, pendente: motivos[n] ?? "Modalidade sem classificação segura." };
}

const centavosOuNulo = (v, campo) => {
  if (v === undefined || v === null || v === "") return null;
  if (!Number.isInteger(v) || Math.abs(v) > 100_000_000_00) falhar(CODIGO.ENTRADA_INVALIDA, `${campo}: valor em centavos inteiros.`, { campo });
  return v;
};
const confiancaDe = (x) => (Number.isInteger(x) && x >= 0 && x <= 100 ? x : null);

/**
 * Valida UMA leitura de imagem. Formato:
 * { mensagemId, hashImagem, recebidoEm (ISO), empresa?, cabecalho: { idFrenteCaixa, data, horaAbertura, ... },
 *   dinheiro: { aberturaCentavos, ... }, modalidades: [{ nome, esperadoCentavos, informadoCentavos }], totais: { ... },
 *   confianca: { "<caminho do campo>": 0..100 }, fechamentoConfirmado?: boolean }
 */
export function validarLeitura(l) {
  if (!l || typeof l !== "object") falhar(CODIGO.ENTRADA_INVALIDA, "Leitura inválida.");
  for (const k of ["mensagemId", "hashImagem", "recebidoEm"]) if (typeof l[k] !== "string" || !l[k].trim()) falhar(CODIGO.ENTRADA_INVALIDA, `${k}: obrigatório.`, { campo: k });
  if (Number.isNaN(Date.parse(l.recebidoEm))) falhar(CODIGO.ENTRADA_INVALIDA, "recebidoEm: data/hora ISO.", { campo: "recebidoEm" });
  const cab = l.cabecalho ?? {};
  const cabecalho = Object.fromEntries(CAMPOS_CABECALHO.map((k) => [k, cab[k] == null || cab[k] === "" ? null : String(cab[k]).trim()]));
  if (cabecalho.data !== null && !/^\d{4}-\d{2}-\d{2}$/.test(cabecalho.data)) falhar(CODIGO.ENTRADA_INVALIDA, "cabecalho.data: AAAA-MM-DD.", { campo: "cabecalho.data" });
  const d = l.dinheiro ?? {};
  const t = l.totais ?? {};
  const modalidades = (Array.isArray(l.modalidades) ? l.modalidades : []).map((m, i) => {
    if (!m || typeof m.nome !== "string" || !m.nome.trim()) falhar(CODIGO.ENTRADA_INVALIDA, `modalidades[${i}].nome: obrigatório.`);
    return { nome: m.nome.trim(), chave: normalizarNome(m.nome), esperadoCentavos: centavosOuNulo(m.esperadoCentavos, `modalidades[${i}].esperadoCentavos`), informadoCentavos: centavosOuNulo(m.informadoCentavos, `modalidades[${i}].informadoCentavos`) };
  });
  if (modalidades.some((m) => m.chave === "dinheiro")) falhar(CODIGO.ENTRADA_INVALIDA, "Dinheiro vai no bloco `dinheiro`, não nas modalidades.");
  return {
    mensagemId: l.mensagemId, hashImagem: l.hashImagem, recebidoEm: new Date(l.recebidoEm).toISOString(), empresa: l.empresa ?? null,
    cabecalho, dinheiro: Object.fromEntries(CAMPOS_DINHEIRO.map((k) => [k, centavosOuNulo(d[k], `dinheiro.${k}`)])),
    totais: Object.fromEntries(CAMPOS_TOTAIS.map((k) => [k, centavosOuNulo(t[k], `totais.${k}`)])),
    modalidades, confianca: Object.fromEntries(Object.entries(l.confianca ?? {}).map(([k, v]) => [k, confiancaDe(v)]).filter(([, v]) => v !== null)),
    fechamentoConfirmado: l.fechamentoConfirmado === true,
  };
}

/** Chave da sessão: empresa + ID da frente de caixa. Sem ID não há agrupamento seguro (dois caixas no mesmo dia existem). */
export const chaveDaSessao = (empresa, idFrenteCaixa) => (idFrenteCaixa ? `${empresa ?? "?"}|${idFrenteCaixa}` : null);

/**
 * Consolida as leituras de UMA sessão. `leituras` em qualquer ordem; a ordem de chegada (recebidoEm, depois mensagemId) decide.
 * Devolve { sessao, ignoradas } — `ignoradas` = duplicadas (mesma mensagem ou mesmo hash), que nunca entram nas contas.
 */
export function consolidarSessao(leiturasBrutas) {
  const ordenadas = leiturasBrutas.map(validarLeitura).sort((a, b) => a.recebidoEm.localeCompare(b.recebidoEm) || a.mensagemId.localeCompare(b.mensagemId));
  const vistasMsg = new Set();
  const vistosHash = new Set();
  const usadas = [];
  const ignoradas = [];
  for (const l of ordenadas) {
    if (vistasMsg.has(l.mensagemId)) { ignoradas.push({ mensagemId: l.mensagemId, motivo: "MENSAGEM_REPETIDA" }); continue; }
    if (vistosHash.has(l.hashImagem)) { ignoradas.push({ mensagemId: l.mensagemId, motivo: "IMAGEM_REPETIDA" }); continue; }
    vistasMsg.add(l.mensagemId); vistosHash.add(l.hashImagem); usadas.push(l);
  }
  if (!usadas.length) falhar(CODIGO.ENTRADA_INVALIDA, "Nenhuma leitura nova para consolidar.");
  const ids = new Set(usadas.map((l) => l.cabecalho.idFrenteCaixa).filter(Boolean));
  if (ids.size > 1) falhar(CODIGO.OPERACAO_INVALIDA, "Leituras de frentes de caixa diferentes não podem ser consolidadas juntas.", { motivo: "SESSOES_DIFERENTES", ids: [...ids] });
  const empresas = new Set(usadas.map((l) => l.empresa).filter(Boolean));
  if (empresas.size > 1) falhar(CODIGO.OPERACAO_INVALIDA, "Leituras de empresas diferentes não podem ser consolidadas juntas.", { motivo: "EMPRESAS_DIFERENTES" });

  const substituicoes = [];
  const origem = {};
  const confianca = {};
  const valorDe = (alvo, caminho, valor, l) => {
    if (valor === null) return;
    const anterior = alvo.get(caminho);
    if (anterior !== undefined && anterior.valor !== valor) substituicoes.push({ campo: caminho, anterior: anterior.valor, novo: valor, deMensagem: anterior.mensagemId, porMensagem: l.mensagemId });
    alvo.set(caminho, { valor, mensagemId: l.mensagemId });
    origem[caminho] = l.mensagemId;
    if (l.confianca[caminho] !== undefined) confianca[caminho] = l.confianca[caminho];
  };
  const campos = new Map();
  const nomesOriginais = new Map();
  for (const l of usadas) {
    for (const k of CAMPOS_CABECALHO) valorDe(campos, `cabecalho.${k}`, l.cabecalho[k], l);
    for (const k of CAMPOS_DINHEIRO) valorDe(campos, `dinheiro.${k}`, l.dinheiro[k], l);
    for (const k of CAMPOS_TOTAIS) valorDe(campos, `totais.${k}`, l.totais[k], l);
    for (const m of l.modalidades) {
      nomesOriginais.set(m.chave, m.nome);
      valorDe(campos, `modalidades.${m.chave}.esperadoCentavos`, m.esperadoCentavos, l);
      valorDe(campos, `modalidades.${m.chave}.informadoCentavos`, m.informadoCentavos, l);
    }
  }
  const v = (caminho) => campos.get(caminho)?.valor ?? null;
  const cabecalho = Object.fromEntries(CAMPOS_CABECALHO.map((k) => [k, v(`cabecalho.${k}`)]));
  const dinheiro = Object.fromEntries(CAMPOS_DINHEIRO.map((k) => [k, v(`dinheiro.${k}`)]));
  const totais = Object.fromEntries(CAMPOS_TOTAIS.map((k) => [k, v(`totais.${k}`)]));
  const modalidades = [...nomesOriginais.entries()].map(([chave, nome]) => ({
    nome, chave, ...classificarModalidade(nome),
    esperadoCentavos: v(`modalidades.${chave}.esperadoCentavos`), informadoCentavos: v(`modalidades.${chave}.informadoCentavos`),
  })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  const sessao = {
    regras: VERSAO_REGRAS_IMAGEM, empresa: [...empresas][0] ?? null, chave: chaveDaSessao([...empresas][0] ?? null, cabecalho.idFrenteCaixa),
    cabecalho, dinheiro, totais, modalidades,
    mensagens: usadas.map((l) => ({ mensagemId: l.mensagemId, hashImagem: l.hashImagem, recebidoEm: l.recebidoEm })),
    ultimaImagemEm: usadas.at(-1).recebidoEm, substituicoes, origemDosCampos: origem, confianca,
    situacaoSessao: usadas.some((l) => l.fechamentoConfirmado) ? SITUACAO_SESSAO.FECHAMENTO_CONFIRMADO : SITUACAO_SESSAO.PRELIMINAR,
  };
  return { sessao: { ...sessao, validacao: validarSessao(sessao) }, ignoradas };
}

const soma = (lista) => lista.reduce((s, x) => s + x, 0);

/**
 * As contas que a tela da SAIPOS tem de fechar. Cada verificação: { codigo, ok, esperado, encontrado, diferenca }.
 * ok = null quando falta algum número (a verificação não pôde ser feita — isso NUNCA conta como "confere").
 */
export function validarSessao(s) {
  const d = s.dinheiro;
  const verif = [];
  const conferir = (codigo, descricao, calculado, lido) => {
    const ok = calculado === null || lido === null ? null : calculado === lido;
    verif.push({ codigo, descricao, calculadoCentavos: calculado, lidoCentavos: lido, diferencaCentavos: ok === null ? null : lido - calculado, ok });
  };
  const todos = (...xs) => (xs.some((x) => x === null) ? null : xs);
  const esp = todos(d.aberturaCentavos, d.vendasCentavos, d.reforcosCentavos, d.sangriasCentavos, d.transferenciasCentavos);
  const dinheiroEsperado = esp ? d.aberturaCentavos + d.vendasCentavos + d.reforcosCentavos - d.sangriasCentavos - d.transferenciasCentavos : null;
  conferir("DINHEIRO_ESPERADO", "Fundo + vendas em dinheiro + reforços − sangrias − transferências = dinheiro esperado", dinheiroEsperado, d.esperadoCentavos);
  const esperadoUsado = d.esperadoCentavos ?? dinheiroEsperado;
  conferir("DIFERENCA_DINHEIRO", "Contado − esperado = sobra/falta do dinheiro", esperadoUsado !== null && d.contadoCentavos !== null ? d.contadoCentavos - esperadoUsado : null, d.diferencaCentavos);
  const inf = s.modalidades.map((m) => m.informadoCentavos);
  const espM = s.modalidades.map((m) => m.esperadoCentavos);
  const somaInf = inf.some((x) => x === null) || d.contadoCentavos === null ? null : soma(inf) + d.contadoCentavos;
  const somaEsp = espM.some((x) => x === null) || esperadoUsado === null ? null : soma(espM) + esperadoUsado;
  conferir("TOTAL_INFORMADO", "Dinheiro contado + Σ modalidades informadas = total informado", somaInf, s.totais.informadoCentavos);
  conferir("TOTAL_ESPERADO", "Dinheiro esperado + Σ modalidades esperadas = total esperado", somaEsp, s.totais.esperadoCentavos);
  conferir("DIVERGENCIA_TOTAL", "Total informado − total esperado = divergência exibida", s.totais.informadoCentavos !== null && s.totais.esperadoCentavos !== null ? s.totais.informadoCentavos - s.totais.esperadoCentavos : null, s.totais.diferencaCentavos);

  const ausentes = [];
  if (!s.cabecalho.idFrenteCaixa) ausentes.push("cabecalho.idFrenteCaixa");
  if (!s.cabecalho.data) ausentes.push("cabecalho.data");
  for (const k of OBRIGATORIOS_DINHEIRO) if (d[k] === null) ausentes.push(`dinheiro.${k}`);
  for (const k of ["esperadoCentavos", "informadoCentavos"]) if (s.totais[k] === null) ausentes.push(`totais.${k}`);
  for (const m of s.modalidades) if (m.informadoCentavos === null) ausentes.push(`modalidades.${m.chave}.informadoCentavos`);

  // Modalidade invisível: as contas do total só fecham se TODAS as modalidades foram lidas. Se faltam exatamente X, a diferença
  // aparece aqui — e a extração não é considerada completa (nunca se inventa a modalidade que falta).
  const tot = verif.find((x) => x.codigo === "TOTAL_INFORMADO");
  const totEsp = verif.find((x) => x.codigo === "TOTAL_ESPERADO");
  const naoVisivelCentavos = tot.ok === false ? tot.diferencaCentavos : null;
  // Tela real (homologação 02/12): linha fora da imagem com ESPERADO e nada EM CAIXA — o total informado fecha, o esperado não.
  // Também é modalidade não visível (falta a parte da tela), nunca "leitura errada" nem valor a inventar.
  const naoVisivelEsperadoCentavos = totEsp.ok === false ? totEsp.diferencaCentavos : null;
  const baixaConfianca = Object.entries(s.confianca ?? {}).filter(([, c]) => c < CONFIANCA_MINIMA).map(([campo, c]) => ({ campo, confianca: c }));
  const algumaFalhou = verif.some((x) => x.ok === false);
  const algumaNaoFeita = verif.some((x) => x.ok === null);
  // Uma divergência só de leitura (contas que se contradizem) ≠ falta de modalidade: se o total informado não fecha mas as demais
  // fecham, o mais provável é modalidade fora da imagem (INCOMPLETA); se o dinheiro não fecha, é leitura errada (DIVERGENTE).
  const dinheiroFalhou = verif.filter((x) => x.codigo.startsWith("DINHEIRO") || x.codigo === "DIFERENCA_DINHEIRO").some((x) => x.ok === false);
  const situacao = dinheiroFalhou ? SITUACAO_EXTRACAO.DIVERGENTE
    : ausentes.length || algumaNaoFeita || naoVisivelCentavos !== null || naoVisivelEsperadoCentavos !== null ? SITUACAO_EXTRACAO.INCOMPLETA
    : algumaFalhou ? SITUACAO_EXTRACAO.DIVERGENTE : SITUACAO_EXTRACAO.COMPLETA;

  const porGrupo = (g) => soma(s.modalidades.filter((m) => m.grupo === g).map((m) => m.informadoCentavos ?? 0));
  return {
    situacao, verificacoes: verif, ausentes, baixaConfianca, modalidadeNaoVisivelCentavos: naoVisivelCentavos, modalidadeNaoVisivelEsperadoCentavos: naoVisivelEsperadoCentavos,
    pendencias: s.modalidades.filter((m) => m.pendente).map((m) => ({ modalidade: m.nome, valorCentavos: m.informadoCentavos, motivo: m.pendente })),
    resumo: {
      dinheiroEsperadoCentavos: esperadoUsado, dinheiroContadoCentavos: d.contadoCentavos,
      creditoCentavos: porGrupo("CREDITO"), debitoCentavos: porGrupo("DEBITO"), cartoesPorBandeiraCentavos: porGrupo("CREDITO") + porGrupo("DEBITO"),
      pixCentavos: porGrupo("PIX"), voucherCentavos: porGrupo("VOUCHER"), ifoodSoConferenciaCentavos: porGrupo("IFOOD_CONFERENCIA"),
      noventaENoveSoConferenciaCentavos: porGrupo("NOVENTA_E_NOVE_FOOD_CONFERENCIA"), anotaAiCentavos: porGrupo("ANOTA_AI"), aClassificarCentavos: porGrupo("OUTRA"),
    },
  };
}

/**
 * Envelope DECLARADO pela tela (antes da conferência física): o que sobra do dinheiro depois de preservar o fundo fixo.
 * O fundo fixo NUNCA é receita e NUNCA é descontado das vendas (ele já estava no caixa na abertura).
 */
export function envelopeDeclarado(sessao, fundoFixoCentavos) {
  const d = sessao.dinheiro;
  if (!Number.isInteger(fundoFixoCentavos)) return { situacao: "SEM_FUNDO_FIXO_CONFIGURADO", esperadoCentavos: null, pelaContagemCentavos: null, recomposicaoCentavos: null };
  const esperado = sessao.validacao.resumo.dinheiroEsperadoCentavos;
  const aberturaDiferente = d.aberturaCentavos !== null && d.aberturaCentavos !== fundoFixoCentavos;
  const pelaContagem = d.contadoCentavos === null ? null : d.contadoCentavos - fundoFixoCentavos;
  return {
    situacao: pelaContagem === null ? "SEM_CONTAGEM" : pelaContagem < 0 ? "RECOMPOR_FUNDO" : "DECLARADO",
    esperadoCentavos: esperado === null ? null : Math.max(esperado - fundoFixoCentavos, 0),
    pelaContagemCentavos: pelaContagem === null ? null : Math.max(pelaContagem, 0),
    recomposicaoCentavos: pelaContagem !== null && pelaContagem < 0 ? -pelaContagem : 0,
    alerta: aberturaDiferente ? `A abertura lida (${d.aberturaCentavos}) difere do fundo fixo configurado (${fundoFixoCentavos}): confira a configuração ou a abertura.` : null,
  };
}

/**
 * A sessão está pronta para UMA confirmação no grupo? COMPLETA ⇒ já; senão, só depois da janela sem novas imagens.
 * `ultimaVersaoRespondida`: versão já confirmada no grupo; mesma versão ⇒ nunca responde de novo.
 */
export function prontaParaConfirmar(sessao, { agora, versaoAtual, ultimaVersaoRespondida = null, janelaMs = JANELA_COMPLEMENTO_MS }) {
  if (ultimaVersaoRespondida !== null && versaoAtual <= ultimaVersaoRespondida) return { pronta: false, motivo: "JA_RESPONDIDA" };
  if (sessao.validacao.situacao === SITUACAO_EXTRACAO.COMPLETA) return { pronta: true, motivo: "COMPLETA" };
  const desde = Date.parse(agora) - Date.parse(sessao.ultimaImagemEm);
  return desde >= janelaMs ? { pronta: true, motivo: "JANELA_ENCERRADA_INCOMPLETA" } : { pronta: false, motivo: "AGUARDANDO_COMPLEMENTO", restanteMs: janelaMs - desde };
}

/**
 * Sessão consolidada → entrada do fechamento manual EXISTENTE (fv2_fechamento_caixa; um por dia × caixa — nunca dois registros).
 * Modalidades sem grupo seguro (OUTRA) entram somadas numa forma OUTRA (o fechamento aceita uma por grupo/bandeira); o detalhe com o
 * nome original de cada uma vai em `extraido` (gravado junto, em `dados`).
 */
export function paraFechamentoManual(sessao) {
  if (!sessao.cabecalho.data || !sessao.cabecalho.idFrenteCaixa) falhar(CODIGO.OPERACAO_INVALIDA, "Sem data ou ID da frente de caixa: o fechamento não pode ser registrado.", { motivo: "SESSAO_SEM_IDENTIFICACAO" });
  const d = sessao.dinheiro;
  const formas = new Map();
  for (const m of sessao.modalidades) {
    if (m.informadoCentavos === null) continue;
    const grupo = GRUPO_FECHAMENTO[m.grupo] ? m.grupo : "OUTRA";
    const chave = `${grupo}|${m.bandeira ?? ""}`;
    const atual = formas.get(chave) ?? { grupo, ...(m.bandeira ? { bandeira: m.bandeira } : {}), esperadoCentavos: 0, informadoCentavos: 0, nomes: [] };
    atual.informadoCentavos += m.informadoCentavos;
    atual.esperadoCentavos = atual.esperadoCentavos === null || m.esperadoCentavos === null ? null : atual.esperadoCentavos + m.esperadoCentavos;
    atual.nomes.push(m.nome);
    formas.set(chave, atual);
  }
  return {
    data: sessao.cabecalho.data, caixa: sessao.cabecalho.idFrenteCaixa,
    ...(sessao.cabecalho.observacaoAbertura ? { responsavelAbertura: sessao.cabecalho.observacaoAbertura.slice(0, 80) } : {}),
    ...(sessao.cabecalho.observacaoFechamento ? { responsavelFechamento: sessao.cabecalho.observacaoFechamento.slice(0, 80) } : {}),
    ...(sessao.cabecalho.horaAbertura ? { horaAbertura: sessao.cabecalho.horaAbertura } : {}),
    ...(sessao.cabecalho.horaFechamento ? { horaFechamento: sessao.cabecalho.horaFechamento } : {}),
    dinheiro: {
      aberturaCentavos: d.aberturaCentavos, vendasCentavos: d.vendasCentavos, retiradasCentavos: d.sangriasCentavos,
      reforcosCentavos: d.reforcosCentavos, transferenciasCentavos: d.transferenciasCentavos, informadoCentavos: d.contadoCentavos,
    },
    formas: [...formas.values()].map(({ nomes, ...f }) => ({ ...f, ...(nomes.length > 1 || f.grupo === "OUTRA" ? { observacao: nomes.join(" + ").slice(0, 200) } : {}) })),
    observacao: `Lido de ${sessao.mensagens.length} imagem(ns) do grupo (${sessao.situacaoSessao === SITUACAO_SESSAO.PRELIMINAR ? "fechamento ainda não confirmado na SAIPOS" : "fechamento confirmado"}).`,
  };
}
