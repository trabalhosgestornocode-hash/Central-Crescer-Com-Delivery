// 04/12/2026 — CENTRAL DE CONCILIAÇÃO BANCÁRIA (Tesouraria → Conciliação bancária).
// Quatro coisas DIFERENTES, que a tela mostra separadas e nunca mistura:
//   1. REGISTRO BANCÁRIO  — a linha do extrato existe na conta (movimentação). O saldo oficial é reproduzido só por elas.
//   2. CONCILIAÇÃO        — a linha é o MESMO dinheiro de um pagamento/recebimento já registrado (vínculo, nunca outra saída).
//   3. CLASSIFICAÇÃO      — o que a linha é para a gestão (repasse, cartão, transferência, estorno…). Gerencial: não lança nada.
//   4. DRE                — só lançamentos por competência. Nenhuma ação desta tela cria receita ou despesa.
// Valores e datas chegam do extrato importado; nenhuma diferença é "zerada" para fechar o saldo.
import { CODIGO, falhar } from "../dominio/erros.js";
import { ESTADO_PROPOSTA as E, EVENTO_HISTORICO, OPERACAO_PROPOSTA as OP, SITUACAO_CORRESPONDENCIA as SC, SITUACAO_TITULO, TIPO } from "../dominio/catalogos.js";
import { ACAO } from "../dominio/contexto.js";
import { CLASSES_COM_PAGAMENTO, CLASSE_EXTRATO, ROTULO_CLASSE_EXTRATO, classificarExtrato, palavrasDoNome, partesDoHistorico } from "../dominio/extratoXPagamentos.js";
import { competenciaDe, exigirData } from "../dominio/tempo.js";
import { exigirLista, exigirTexto, exigirUuid, semCamposDesconhecidos } from "../dominio/validacao.js";
import { pagamentosDaConta } from "./formacao.js";
import { blocoDespesaCompartilhadaDaLinha } from "./despesasCompartilhadas.js";
import { saldoNoFimDe, saldoNoInicioDe } from "../dominio/tesouraria.js";
import { saldoDe } from "../dominio/titulos.js";
import { NIVEL, TIPO_CANDIDATO, alvoDaLinha, alvoDoTitulo, avaliarCandidato, candidatoDaLinha, candidatoDeMovimentacao, combinacoesComSoma,
  documentosFiscaisDoTexto, memoriaDeFavorecidos, paresDeTransferenciaEEstorno, sugerir } from "../dominio/correspondenciaInteligente.js";
import { origemDoCredito, categoriaDoCredito, CATEGORIA_CREDITO } from "../dominio/origemCredito.js";
import { comporSaidaIntegral, ehTransferenciaDireta, reconhecerMovimentoEntreEmpresas } from "../dominio/transferenciaEntreEmpresas.js";

/** Classificação GERENCIAL de uma linha do extrato (não lança nada; só diz o que a linha é). */
export const CLASSIFICACAO_BANCARIA = Object.freeze({
  REPASSE_PLATAFORMA: "Repasse de plataforma (99Food, iFood…)",
  RECEBIMENTO_CARTAO: "Recebimento de cartões",
  ANTECIPACAO_CARTAO: "Antecipação de cartões",
  PIX_RECEBIDO: "Pix recebido",
  TRANSFERENCIA_PROPRIA: "Transferência entre contas da mesma empresa",
  ENTRE_EMPRESAS: "Transferência entre empresas do grupo",
  ESTORNO: "Estorno",
  DEVOLUCAO: "Devolução",
  REEMBOLSO: "Reembolso",
  PAGAMENTO: "Pagamento a fornecedor ou pessoa",
  TARIFA: "Tarifa bancária",
  EMPRESTIMO: "Empréstimo (principal e juros a separar)",
  SEGURO: "Seguro",
  CONVENIO_A_IDENTIFICAR: "Arrecadação de convênio (guia a identificar)",
  ORIGEM_NAO_IDENTIFICADA: "Origem não identificada",
});
const CLASSIFICACOES = Object.keys(CLASSIFICACAO_BANCARIA);

/** Sugestão pelo histórico do banco (sempre SUGESTÃO: só vale depois de a pessoa confirmar). Convênio nunca vira tributo sozinho. */
export function sugerirClassificacao(historico, sentido, categoriaBancaria = null) {
  const h = String(historico ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
  if (/ESTORNO/.test(h)) return "ESTORNO";
  if (/DEVOLUCAO|DEVPIX/.test(h)) return "DEVOLUCAO";
  if (/REEMBOLSO|\bREEM\b/.test(h)) return "REEMBOLSO";
  if (/99 ?FOOD|IFOOD\.COM|IFOOD COM/.test(h) && sentido === "ENTRADA") return "REPASSE_PLATAFORMA";
  if (/ANTECIPACAO/.test(h)) return "ANTECIPACAO_CARTAO";
  if (/ARRANJO|FIRSTDATA|CIELO|REDE |STONE|GETNET/.test(h) && sentido === "ENTRADA") return "RECEBIMENTO_CARTAO";
  if (/ENTRE CONTAS/.test(h)) return "TRANSFERENCIA_PROPRIA";
  if (/ARRECADACAO|CONVENIO/.test(h)) return "CONVENIO_A_IDENTIFICAR";
  if (categoriaBancaria === "TARIFA" || /TARIFA/.test(h)) return "TARIFA";
  if (categoriaBancaria === "EMPRESTIMO" || /EMPRESTIMO/.test(h)) return "EMPRESTIMO";
  if (categoriaBancaria === "SEGURO" || /SEGURO/.test(h)) return "SEGURO";
  if (sentido === "ENTRADA") return /PIX/.test(h) ? "PIX_RECEBIDO" : "ORIGEM_NAO_IDENTIFICADA";
  return "PAGAMENTO";
}

/** Situação da linha na conciliação (uma só por linha; a tela filtra por ela). */
export const SITUACAO_LINHA = Object.freeze({
  CONCILIADA: "Conciliada com pagamento existente",
  REGISTRADA_CONCILIADA: "Registrada e conciliada",
  REGISTRADA: "Registrada no banco, sem conciliação",
  PENDENTE_VINCULO: "Pagamento existente a conferir",
  PENDENTE_REGISTRO: "A registrar (movimentação nova)",
  DESCARTADA: "Descartada",
});

const sinal = (sentido, v) => (sentido === "ENTRADA" ? v : -v);
const diasEntre = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const decisaoDe = (p) => p.correspondenciaComPagamento?.decisao ?? null;
const desfeita = (p) => Boolean(decisaoDe(p)?.desfeita);

/** Escolhe, por linha do extrato, a proposta que vale (a reaberta substitui a que teve o vínculo desfeito). */
function propostaVigentePorRegistro(propostas) {
  const porRegistro = new Map();
  const peso = (p) => (p.estado === E.SUBSTITUIDA ? 0 : p.estado === E.REJEITADA && desfeita(p) ? 1 : 2);
  for (const p of propostas) {
    const r = p.registroIds?.[0];
    if (!r) continue;
    const atual = porRegistro.get(r);
    if (!atual || peso(p) > peso(atual) || (peso(p) === peso(atual) && String(p.criadoEm ?? "") > String(atual.criadoEm ?? ""))) porRegistro.set(r, p);
  }
  return porRegistro;
}

// ── 10/12: rejeição PERSISTENTE de sugestão (sem tabela nova: fica na proposta da linha, com histórico, RLS e auditoria do núcleo) ──
/** Assinatura do candidato no momento da rejeição: "as mesmas condições" = mesma versão, mesmo saldo/valor e mesmas evidências favoráveis. */
export function assinaturaDaSugestao(x) {
  const c = x.candidato ?? {};
  return { versao: c.versao ?? null, saldoCentavos: c.saldoCentavos ?? c.valorCentavos ?? null, valorCentavos: c.valorCentavos ?? null, evidencias: [...new Set((x.favoraveis ?? []).map((e) => e.codigo))].sort() };
}
/** Por que um candidato rejeitado voltou: só mudanças relevantes (versão, saldo, evidência nova). Vazio = mesmas condições. */
export function porqueVoltou(antes, agora) {
  const motivos = [];
  // Versão técnica NÃO reapresenta: só saldo/valor (estado financeiro) e evidências relevantes.
  if (antes.saldoCentavos !== agora.saldoCentavos) motivos.push("o saldo/valor mudou");
  const novas = agora.evidencias.filter((e) => !antes.evidencias.includes(e));
  if (novas.length) motivos.push(`nova evidência: ${novas.map((e) => (TEXTO_EVIDENCIA_VOLTOU[e] ?? e)).join(", ")}`);
  return motivos;
}
const TEXTO_EVIDENCIA_VOLTOU = Object.freeze({ IDENTIFICADOR: "identificador igual", DOCUMENTO_FISCAL: "CPF/CNPJ igual", FAVORECIDO: "favorecido confere", MEMORIA: "decisão anterior confirmada", VALOR_IGUAL: "valor igual", MESMA_DATA: "mesma data", DATA_NA_JANELA: "data na janela", MESMA_COMPETENCIA: "mesma competência" });
/** Dois operadores na mesma linha: o segundo recebe conflito de versão; refaz a leitura e grava em cima do estado novo (nenhum histórico se perde). */
async function comNovaTentativa(fn, tentativas = 4) {
  for (let i = 1; ; i += 1) { try { return await fn(); } catch (e) { if (e?.codigo !== CODIGO.CONFLITO_VERSAO || i >= tentativas) throw e; } }
}
/** Finalidades que a PESSOA pode confirmar para uma transferência entre empresas (a bancária é confirmada à parte). */
export const FINALIDADES_CONFIRMAVEIS = Object.freeze(["TRANSFERENCIA_SIMPLES", "ANTECIPACAO", "REEMBOLSO", "PAGAMENTO_POR_OUTRA_EMPRESA", "REPASSE_TERCEIRO", "DESPESA_COMPARTILHADA", "ENCARGO_TRABALHISTA", "SEM_FINALIDADE_COMPROVADA"]);
/**
 * Créditos do período por situação operacional. `universo` reconcilia os números: todos os créditos = conciliados + pendentes;
 * os pendentes sem candidato são os que pedem "conferir recebível/finalidade" (o conjunto que aparece como pendência de recebível).
 * Preparada para recebíveis oficiais: quando eles existirem como recebível em aberto, o crédito passa a RECEBIVEL_LOCALIZADO sozinho.
 */
export function resumirCreditos(linhas) {
  const creditos = linhas.filter((l) => l.sentido === "ENTRADA" && l.situacao !== "DESCARTADA" && !l.parDeEstorno);
  const grupos = {};
  const conciliada = (l) => ["CONCILIADA", "REGISTRADA_CONCILIADA"].includes(l.situacao);
  for (const l of creditos) {
    const cat = categoriaDoCredito(l.historico, { temCandidato: (l.candidatos?.length ?? 0) > 0, conciliado: conciliada(l) });
    const g = (grupos[cat] ??= { codigo: cat, rotulo: CATEGORIA_CREDITO[cat], quantidade: 0, valorCentavos: 0, pendentes: 0, porOrigem: {} });
    g.quantidade += 1; g.valorCentavos += l.valorCentavos; if (!conciliada(l)) g.pendentes += 1;
    const o = origemDoCredito(l.historico); g.porOrigem[o.codigo] = (g.porOrigem[o.codigo] ?? 0) + 1;
  }
  const pendentes = creditos.filter((l) => !conciliada(l));
  const semCandidato = pendentes.filter((l) => !(l.candidatos?.length));
  return {
    categorias: Object.values(grupos).sort((a, b) => b.valorCentavos - a.valorCentavos),
    universo: { creditos: creditos.length, conciliados: creditos.length - pendentes.length, pendentes: pendentes.length, pendentesComCandidato: pendentes.length - semCandidato.length,
      pendentesSemCandidato: semCandidato.length, pendentesSemCandidatoQuePedemRecebivel: semCandidato.filter((l) => !(ehTransferenciaDireta(l.historico) || origemDoCredito(l.historico).naoEFaturamento)).length },
    aviso: "Categorias organizam o trabalho a partir do texto do extrato e dos recebíveis cadastrados; não comprovam a origem nem criam recebível ou faturamento. Falta o relatório oficial da adquirente/plataforma para comprovar.",
  };
}
/** 11/12: a diferença decomposta SÓ com o que já existe (nada é ajustado): a registrar, pagamentos manuais sem linha no extrato, registros em dobro. */
export function composicaoDaDiferenca(s, semLinha = [], duplicados = []) {
  if (!s) return s;
  const semLinhaCentavos = semLinha.reduce((t, c) => t + (c.sentido === "ENTRADA" ? 1 : -1) * c.valorCentavos, 0);
  // Em cada grupo, o que excede as linhas do extrato é o possível excesso (um dos registros pode ser legítimo: conferir o comprovante).
  const duplicidadesCentavos = duplicados.reduce((t, g) => t + (g.sentido === "ENTRADA" ? 1 : -1) * g.valorCentavos * Math.max(0, g.registros.length - g.linhasNoExtrato), 0);
  return { ...s, explicacao: { ...s.explicacao, semLinhaCentavos, duplicidadesCentavos, quantidadeSemLinha: semLinha.length, quantidadeDuplicidades: duplicados.length } };
}
export const rejeicoesAtivasDe = (p) => (p?.sugestoesRejeitadas ?? []).filter((r) => !r.desfeita && !r.substituidaPor);
/**
 * Sugestões respeitando as rejeições ativas da linha: o candidato rejeitado nas MESMAS condições sai (e o nível é recalculado sem ele);
 * se algo relevante mudou, ele volta marcado com o motivo. Rejeição vale só para esta linha e este candidato (nunca bloqueia fornecedor).
 */
export function sugerirRespeitandoRejeicoes(alvo, candidatos, opcoes, rejeicoes = []) {
  const ativas = rejeicoes.filter((r) => !r.desfeita && !r.substituidaPor);
  if (!ativas.length) return { ...sugerir(alvo, candidatos, opcoes), rejeitadasOcultas: [] };
  const ocultar = new Set(); const voltou = new Map();
  for (const c of candidatos) {
    const r = ativas.find((a) => a.candidatoId === c.id && a.candidatoTipo === c.tipo);
    if (!r) continue;
    const ass = assinaturaDaSugestao({ candidato: c, favoraveis: avaliarCandidato(alvo, c, opcoes).favoraveis });
    const porque = porqueVoltou(r.assinatura, ass);
    if (porque.length) voltou.set(c.id, { rejeicaoId: r.id, porque, rejeitadaEm: r.em }); else ocultar.add(c.id);
  }
  const s = sugerir(alvo, candidatos.filter((c) => !ocultar.has(c.id)), opcoes);
  s.sugestoes = s.sugestoes.map((x) => (voltou.has(x.id) ? { ...x, reapresentada: voltou.get(x.id) } : x));
  return { ...s, rejeitadasOcultas: ativas.filter((a) => ocultar.has(a.candidatoId)).map((a) => ({ rejeicaoId: a.id, candidatoId: a.candidatoId, candidatoTipo: a.candidatoTipo, motivo: a.motivo ?? null, por: a.por, em: a.em })) };
}

export function operacoesDaConciliacaoBancaria(b, formacao) {
  function validarPeriodo(entrada, extras = []) {
    semCamposDesconhecidos(entrada, ["contaId", "inicio", "fim", ...extras], "consulta");
    const inicio = exigirData(entrada.inicio, "inicio");
    const fim = exigirData(entrada.fim, "fim");
    if (fim < inicio) falhar(CODIGO.ENTRADA_INVALIDA, "O fim do período é anterior ao início.", { campo: "fim" });
    if (diasEntre(inicio, fim) > 92) falhar(CODIGO.ENTRADA_INVALIDA, "Escolha um período de até 3 meses.", { campo: "fim" });
    return { inicio, fim, contaId: entrada.contaId ? exigirUuid(entrada.contaId, "contaId") : null };
  }

  /** Lê tudo de que a tela precisa numa transação de leitura: contas, linhas do extrato (propostas + registros), movimentos e pagamentos. */
  async function carregar(cx, tx, { inicio, fim, contaId: pedida }) {
    const contas = (await tx.listar(cx, TIPO.CONTA)).filter((c) => c.tipo === "BANCARIA");
    const conta = pedida ? contas.find((c) => c.id === pedida) : contas[0];
    if (pedida && !conta) falhar(CODIGO.NAO_ENCONTRADO, "Conta bancária não encontrada nesta unidade.");
    if (!conta) return { contas, conta: null };
    const todas = (await tx.listar(cx, TIPO.PROPOSTA, { onde: { operacao: OP.MOVIMENTACAO_BANCARIA } }))
      .filter((p) => p.comando?.contaId === conta.id && p.dataOperacao >= inicio && p.dataOperacao <= fim);
    const vigentes = [...propostaVigentePorRegistro(todas).values()].filter((p) => p.estado !== E.SUBSTITUIDA);
    // 06/12: leitura EM LOTE (antes, uma ida ao banco por linha do extrato — a tela levava minutos em produção).
    const idsRegistros = [...new Set(vigentes.map((p) => p.registroIds?.[0]).filter(Boolean))];
    const registros = new Map((idsRegistros.length ? await tx.obterVarios(cx, TIPO.REGISTRO_FONTE, idsRegistros) : []).map((r) => [r.id, r]));
    const movs = (await tx.listar(cx, TIPO.MOVIMENTACAO, { predicado: (m) => m.contaId === conta.id })).filter((m) => m.situacao === "VALIDA");
    const movPorId = new Map(movs.map((m) => [m.id, m]));
    const ids = new Set(movs.map((m) => m.id));
    const liqs = await tx.listar(cx, TIPO.LIQUIDACAO, { predicado: (l) => ids.has(l.movimentacaoId) && l.situacao !== "ESTORNADA" });
    const pagamentosDe = new Map();
    const idsDe = (tipo) => [...new Set(liqs.filter((l) => (l.alvoTipo === "RECEBIVEL") === (tipo === TIPO.RECEBIVEL)).map((l) => l.alvoId))];
    const alvos = new Map();
    for (const tipo of [TIPO.OBRIGACAO, TIPO.RECEBIVEL]) { const ids = idsDe(tipo); if (ids.length) for (const a of await tx.obterVarios(cx, tipo, ids)) alvos.set(a.id, a); }
    const idsCp = [...new Set([...alvos.values()].map((a) => a.contraparteId).filter(Boolean))];
    const contrapartes = new Map((idsCp.length ? await tx.obterVarios(cx, TIPO.CONTRAPARTE, idsCp) : []).map((c) => [c.id, c]));
    for (const l of liqs) {
      const alvo = alvos.get(l.alvoId) ?? null;
      const cp = alvo?.contraparteId ? contrapartes.get(alvo.contraparteId) ?? null : null;
      const lista = pagamentosDe.get(l.movimentacaoId) ?? [];
      lista.push({ alvoTipo: l.alvoTipo, alvoId: l.alvoId, valorCentavos: l.valorCentavos, contraparte: cp?.nome ?? null, contraparteId: cp?.id ?? null, descricao: alvo?.descricao ?? null, competencia: alvo?.competencia ?? null, categoria: alvo?.categoria ?? null, documentoIds: alvo?.documentoIds ?? [] });
      pagamentosDe.set(l.movimentacaoId, lista);
    }
    // Saldos INFORMADOS da conta (abertura, conferências): âncora do saldo registrado — o mesmo cálculo de Caixa e Bancos.
    const saldosConta = (await tx.listar(cx, TIPO.SALDO_CONTA)).filter((x) => x.contaId === conta.id);
    return { contas, conta, vigentes, registros, movs, movPorId, pagamentosDe, saldosConta };
  }

  function candidato(m, linha, pagamentosDe) {
    return {
      id: m.id, versao: m.versao, data: m.dataEfetiva, valorCentavos: m.valorCentavos, sentido: m.sentido ?? null, descricao: m.descricao ?? "", fonte: m.fonte?.sistema ?? "MANUAL",
      situacaoConciliacao: m.situacaoConciliacao ?? "NAO_CONCILIADA", pagamentos: pagamentosDe.get(m.id) ?? [],
      diferencaDias: linha ? diasEntre(m.dataEfetiva, linha.data) : null, diferencaCentavos: linha ? linha.valorCentavos - m.valorCentavos : null,
    };
  }

  function acaoSugerida(l) {
    if (l.situacao === "PENDENTE_VINCULO") {
      return {
        COMPROVADA: "Vincular ao pagamento existente (pode entrar no lote de comprovadas).",
        PROVAVEL: "Conferir o comprovante; se for o mesmo dinheiro, vincular com justificativa.",
        AMBIGUA: "Escolher qual dos pagamentos é este (ou se há registro duplicado) e vincular com justificativa.",
        AGRUPADA: "Conferir se a linha paga as contas somadas; vincular as movimentações com justificativa.",
        DIVERGENTE: "Mesmo favorecido com valor diferente: conferir o comprovante; registrar a divergência ou marcar como nova.",
      }[l.classe] ?? "Conferir.";
    }
    if (l.situacao === "PENDENTE_REGISTRO") return "Registrar a movimentação bancária (sem receita ou despesa) e classificar depois.";
    if (l.situacao === "REGISTRADA") return l.sentido === "SAIDA" ? "Dar baixa na(s) conta(s) a pagar com esta saída, ou classificar." : "Liquidar o(s) recebível(is) correspondente(s), ou classificar.";
    return null;
  }

  /** Monta as linhas, com situação, classe, candidatos lado a lado e o par de estorno. */
  function montarLinhas(d) {
    const { vigentes, registros, movPorId, pagamentosDe } = d;
    const porFonteId = new Map(d.movs.filter((m) => m.fonte?.sistema === "UNICRED").map((m) => [m.fonte.idExterno, m]));
    const linhas = [];
    for (const p of vigentes) {
      const r = registros.get(p.registroIds[0]);
      if (!r) continue;
      const corr = p.correspondenciaComPagamento ?? null;
      const dec = decisaoDe(p);
      const historico = p.historicoCompleto ?? r.dados?.historico ?? p.comando?.descricao ?? "";
      const partes = partesDoHistorico(historico);
      const base = {
        propostaId: p.id, registroId: r.id, ordem: r.linha ?? 0, data: p.dataOperacao, sentido: p.comando.sentido, valorCentavos: Math.abs(r.valorCentavos),
        historico, favorecido: partes.favorecido ?? null, saldoAposCentavos: p.saldoInformadoCentavos ?? r.dados?.saldoAposCentavos ?? null,
        estadoProposta: p.estado, classe: corr?.classe ?? null, rotuloClasse: corr?.classe ? ROTULO_CLASSE_EXTRATO[corr.classe] : null, evidencias: corr?.evidencias ?? [],
        classificacao: p.classificacaoBancaria ?? null, sugestaoClassificacao: sugerirClassificacao(historico, p.comando.sentido, p.categoriaBancaria),
        sugestoesRejeitadas: rejeicoesAtivasDe(p).length, divergenciaRegistrada: p.divergenciaRegistrada ?? null, comprovanteDocumentoIds: p.comprovanteDocumentoIds ?? [], reabertaDe: p.reabertaDe ?? null,
      };
      let situacao; let movimentacao = null; let candidatos = [];
      if (p.estado === E.APLICADA) {
        const mov = movPorId.get((p.efeitos ?? []).find((e) => e.tipo === TIPO.MOVIMENTACAO)?.id) ?? porFonteId.get(p.comando?.fonte?.idExterno);
        movimentacao = mov ? candidato(mov, null, pagamentosDe) : null;
        situacao = mov && (mov.situacaoConciliacao === "CONCILIADA" || (pagamentosDe.get(mov.id) ?? []).length) ? "REGISTRADA_CONCILIADA" : "REGISTRADA";
      } else if (p.estado === E.REJEITADA && dec?.tipo === "VINCULADA" && !dec.desfeita) {
        situacao = "CONCILIADA";
        candidatos = (dec.movimentacaoIds ?? []).map((id) => movPorId.get(id)).filter(Boolean).map((m) => candidato(m, base, pagamentosDe));
      } else if (p.estado === E.REJEITADA) {
        situacao = "DESCARTADA";
      } else if (corr && CLASSES_COM_PAGAMENTO.includes(corr.classe) && dec?.tipo !== "NOVA") {
        // 10/12: a correspondência foi gravada na importação; se o pagamento JÁ foi conciliado com outra linha depois disso, ele não
        // é mais candidato (antes, 13% das pendências de vínculo de novembro mostravam um pagamento já conciliado como sugestão).
        const rejeitadas = rejeicoesAtivasDe(p);
        candidatos = (corr.movimentacaoIds ?? []).map((id) => movPorId.get(id)).filter(Boolean).filter((m) => (m.situacaoConciliacao ?? "NAO_CONCILIADA") === "NAO_CONCILIADA")
          .filter((m) => !rejeitadas.some((r) => r.candidatoId === m.id && r.assinatura?.saldoCentavos === (m.saldoCentavos ?? m.valorCentavos))) // rejeitado nas mesmas condições: não volta
          .map((m) => candidato(m, base, pagamentosDe));
        situacao = candidatos.length ? "PENDENTE_VINCULO" : "PENDENTE_REGISTRO";
      } else {
        situacao = "PENDENTE_REGISTRO";
      }
      const linha = { ...base, situacao, rotuloSituacao: SITUACAO_LINHA[situacao], movimentacao, candidatos, vinculo: dec?.tipo === "VINCULADA" && !dec.desfeita ? { correspondenciaId: dec.correspondenciaId, movimentacaoIds: dec.movimentacaoIds, em: dec.em, por: dec.por ?? null } : null,
        desfeito: dec?.desfeita ? { em: dec.desfeita.em, por: dec.desfeita.por ?? null, justificativa: dec.desfeita.justificativa ?? null } : null };
      linha.acaoSugerida = acaoSugerida(linha);
      linha.semClassificacao = ["REGISTRADA", "PENDENTE_REGISTRO"].includes(situacao) && !linha.classificacao;
      linhas.push(linha);
    }
    linhas.sort((a, b) => a.data.localeCompare(b.data) || a.ordem - b.ordem);
    // Estorno do mesmo dia, mesmo valor e mesmo favorecido: as duas linhas formam um par com efeito líquido zero (nada a reconhecer).
    const usados = new Set();
    for (const e of linhas.filter((x) => x.sentido === "ENTRADA" && /ESTORNO/i.test(x.historico))) {
      const par = linhas.find((x) => x.sentido === "SAIDA" && !usados.has(x.propostaId) && x.data === e.data && x.valorCentavos === e.valorCentavos
        && palavrasDoNome(x.favorecido ?? "").some((w) => palavrasDoNome(e.favorecido ?? "").includes(w)));
      if (par) { usados.add(par.propostaId); e.parDeEstorno = par.propostaId; par.parDeEstorno = e.propostaId; }
    }
    // 11/12 (Central 3.0): situação operacional de cada CRÉDITO na própria linha (mesma regra do resumo de créditos; só organiza o trabalho).
    for (const l of linhas) {
      if (l.sentido !== "ENTRADA" || l.situacao === "DESCARTADA" || l.parDeEstorno) continue;
      const cat = categoriaDoCredito(l.historico, { temCandidato: l.candidatos.length > 0, conciliado: ["CONCILIADA", "REGISTRADA_CONCILIADA"].includes(l.situacao) });
      const o = origemDoCredito(l.historico);
      l.credito = { categoria: cat, rotulo: CATEGORIA_CREDITO[cat], origem: o.codigo, origemRotulo: o.rotulo, documentoNecessario: o.documentoNecessario ?? null, naoEFaturamento: Boolean(o.naoEFaturamento) };
    }
    return linhas;
  }

  /** Pagamentos registrados na conta, no período, que nenhuma linha do extrato explica — e registros possivelmente duplicados. */
  function pagamentosSemLinha(d, linhas, { inicio, fim }) {
    const citados = new Set(linhas.flatMap((l) => [...l.candidatos.map((c) => c.id), l.movimentacao?.id].filter(Boolean)));
    const manuais = d.movs.filter((m) => m.fonte?.sistema !== "UNICRED" && m.dataEfetiva >= inicio && m.dataEfetiva <= fim && (m.situacaoConciliacao ?? "NAO_CONCILIADA") === "NAO_CONCILIADA");
    const semLinha = manuais.filter((m) => !citados.has(m.id)).map((m) => candidato(m, null, d.pagamentosDe));
    // Dois registros do MESMO dinheiro (mesma conta, data, sentido e valor) para uma só linha do extrato: provável duplicidade.
    // (Conta também o registro já conciliado: o segundo lançamento do mesmo Pix continua sendo duplicidade depois do vínculo.)
    const grupos = new Map();
    for (const m of d.movs.filter((x) => x.fonte?.sistema !== "UNICRED" && x.dataEfetiva >= inicio && x.dataEfetiva <= fim)) { const k = `${m.dataEfetiva}|${m.sentido}|${m.valorCentavos}`; grupos.set(k, [...(grupos.get(k) ?? []), m]); }
    const duplicados = [];
    for (const [, lista] of grupos) {
      if (lista.length < 2) continue;
      const { dataEfetiva: data, sentido, valorCentavos } = lista[0];
      const linhasIguais = linhas.filter((l) => l.data === data && l.sentido === sentido && l.valorCentavos === valorCentavos).length;
      if (lista.length > linhasIguais) duplicados.push({ data, sentido, valorCentavos, registros: lista.map((m) => candidato(m, null, d.pagamentosDe)), linhasNoExtrato: linhasIguais });
    }
    return { semLinha, duplicados };
  }

  function resumir(linhas) {
    const conta = (f) => { const l = linhas.filter(f); return { quantidade: l.length, valorCentavos: l.reduce((s, x) => s + x.valorCentavos, 0) }; };
    const porClasse = Object.fromEntries(Object.keys(CLASSE_EXTRATO).filter((c) => c !== "NOVA").map((c) => [c, conta((l) => l.situacao === "PENDENTE_VINCULO" && l.classe === c)]));
    return {
      linhas: conta(() => true),
      conciliadas: conta((l) => ["CONCILIADA", "REGISTRADA_CONCILIADA"].includes(l.situacao)),
      registradasSemConciliacao: conta((l) => l.situacao === "REGISTRADA"),
      pendentesDeVinculo: conta((l) => l.situacao === "PENDENTE_VINCULO"),
      pendentesDeRegistro: conta((l) => l.situacao === "PENDENTE_REGISTRO"),
      porClasse,
      creditosSemClassificacao: conta((l) => l.semClassificacao && l.sentido === "ENTRADA"),
      debitosSemClassificacao: conta((l) => l.semClassificacao && l.sentido === "SAIDA"),
      paresDeEstorno: linhas.filter((l) => l.parDeEstorno && l.sentido === "ENTRADA").length,
      divergenciasRegistradas: conta((l) => Boolean(l.divergenciaRegistrada)),
    };
  }

  function saldos(d, linhas, { inicio, fim }) {
    const comSaldo = linhas.filter((l) => l.saldoAposCentavos !== null && l.saldoAposCentavos !== undefined);
    const primeira = comSaldo[0];
    const ultima = comSaldo.at(-1);
    const soma = (f) => d.movs.filter(f).reduce((s, m) => s + sinal(m.sentido, m.valorCentavos), 0);
    // 06/12: o saldo registrado parte do saldo INFORMADO (abertura/conferência), como em Caixa e Bancos. Antes a Central somava só
    // as movimentações e deixava de fora o saldo de abertura.
    const p = { saldos: d.saldosConta ?? [], movimentacoes: d.movs };
    const ancoradoInicio = saldoNoInicioDe(p, d.conta.id, inicio);
    const ancoradoFim = saldoNoFimDe(p, d.conta.id, fim);
    const registradoFim = ancoradoFim ?? soma((m) => m.dataEfetiva <= fim);
    const oficialFim = ultima ? ultima.saldoAposCentavos : null;
    const oficialInicio = primeira ? primeira.saldoAposCentavos - sinal(primeira.sentido, primeira.valorCentavos) : null;
    return {
      inicialOficialCentavos: oficialInicio, finalOficialCentavos: oficialFim, dataFinalOficial: ultima?.data ?? null,
      inicialRegistradoCentavos: ancoradoInicio ?? soma((m) => m.dataEfetiva < inicio), finalRegistradoCentavos: registradoFim,
      origemDoSaldoRegistrado: ancoradoFim !== null ? "SALDO_INFORMADO_MAIS_MOVIMENTACOES" : "SO_MOVIMENTACOES",
      diferencaCentavos: oficialFim === null ? null : oficialFim - registradoFim,
      // A diferença é explicada pelo que falta registrar e pelo que está registrado sem linha; nunca por ajuste.
      explicacao: {
        aRegistrarCentavos: linhas.filter((l) => l.situacao === "PENDENTE_REGISTRO").reduce((s, l) => s + sinal(l.sentido, l.valorCentavos), 0),
      },
    };
  }

  /** 06/12: indicadores da Central, cada um com UM conceito (nada de somar saldos de naturezas diferentes). */
  function indicadores(linhas) {
    const soma = (f) => linhas.filter(f).reduce((s, l) => s + l.valorCentavos, 0);
    const qtd = (f) => linhas.filter(f).length;
    const conciliada = (l) => ["CONCILIADA", "REGISTRADA_CONCILIADA"].includes(l.situacao);
    const pendente = (l) => ["PENDENTE_VINCULO", "PENDENTE_REGISTRO", "REGISTRADA"].includes(l.situacao) && !l.parDeEstorno;
    return {
      entradasCentavos: soma((l) => l.sentido === "ENTRADA"), saidasCentavos: soma((l) => l.sentido === "SAIDA"),
      conciliadas: { quantidade: qtd(conciliada), valorCentavos: soma(conciliada) },
      pendentes: { quantidade: qtd(pendente), valorCentavos: soma(pendente) },
      comprovadas: qtd((l) => l.situacao === "PENDENTE_VINCULO" && l.classe === CLASSE_EXTRATO.COMPROVADA),
      provaveis: qtd((l) => l.situacao === "PENDENTE_VINCULO" && l.classe === CLASSE_EXTRATO.PROVAVEL),
      definicoes: {
        conciliadas: "Linhas do extrato ligadas a um pagamento/recebimento já registrado (mesmo dinheiro), em valor absoluto.",
        pendentes: "Linhas que ainda pedem uma decisão: vincular, registrar ou baixar (pares de estorno ficam fora).",
      },
    };
  }
  const resumoDaLinha = (l) => ({ propostaId: l.propostaId, data: l.data, sentido: l.sentido, valorCentavos: l.valorCentavos, favorecido: l.favorecido, historico: l.historico, situacao: l.situacao });

  const filtrar = (linhas, f) => linhas.filter((l) => (!f.situacao || l.situacao === f.situacao || (f.situacao === "CONCILIADAS" && ["CONCILIADA", "REGISTRADA_CONCILIADA"].includes(l.situacao)) || (f.situacao === "SEM_CLASSIFICACAO" && l.semClassificacao)
    || (f.situacao === "PENDENTES" && ["PENDENTE_VINCULO", "PENDENTE_REGISTRO", "REGISTRADA"].includes(l.situacao) && !l.parDeEstorno))
    && (!f.classe || l.classe === f.classe) && (!f.sentido || l.sentido === f.sentido)
    && (!f.favorecido || `${l.favorecido ?? ""} ${l.historico}`.toLowerCase().includes(String(f.favorecido).toLowerCase()))
    && (!f.classificacao || (l.classificacao ?? l.sugestaoClassificacao) === f.classificacao));

  async function previaComprovadasNaTransacao(cx, tx, d) {
    const linhas = montarLinhas(d);
    const pendentes = linhas.filter((l) => l.situacao === "PENDENTE_VINCULO");
    // Revalida AGORA: classifica de novo todas as pendentes contra os pagamentos ainda não conciliados (disputas incluídas).
    const pagamentos = await pagamentosDaConta(tx, cx, d.conta.id);
    const atual = new Map(classificarExtrato(pendentes.map((l) => ({ id: l.propostaId, data: l.data, sentido: l.sentido, valorCentavos: l.valorCentavos, historico: l.historico })), pagamentos).map((x) => [x.linha.id, x]));
    return pendentes.filter((l) => l.classe === CLASSE_EXTRATO.COMPROVADA).map((l) => {
      const r = atual.get(l.propostaId);
      const mesma = r && r.classe === CLASSE_EXTRATO.COMPROVADA && r.movimentacaoIds.length === 1 && l.candidatos.length === 1 && r.movimentacaoIds[0] === l.candidatos[0].id;
      return { propostaId: l.propostaId, data: l.data, valorCentavos: l.valorCentavos, favorecido: l.favorecido, historico: l.historico, pagamento: l.candidatos[0] ?? null,
        apta: Boolean(mesma), motivo: mesma ? null : !r ? "Linha não encontrada na revalidação." : r.classe !== CLASSE_EXTRATO.COMPROVADA ? `Hoje a correspondência é ${ROTULO_CLASSE_EXTRATO[r.classe].toLowerCase()}: revisar individualmente.` : "O pagamento correspondente mudou: revisar individualmente." };
    });
  }

  const saldoSeguro = (t) => { try { return saldoDe(t); } catch { return t.valorBaseCentavos; } };
  /** Contas a pagar / recebíveis EM ABERTO, já no formato de candidato do motor (contrapartes lidas em lote). */
  async function titulosAbertos(cx, tx, tipo) {
    const abertos = (await tx.listar(cx, tipo)).filter((t) => [SITUACAO_TITULO.ABERTA, SITUACAO_TITULO.PARCIAL].includes(t.situacao));
    const idsCp = [...new Set(abertos.map((t) => t.contraparteId).filter(Boolean))];
    const cps = new Map((idsCp.length ? await tx.obterVarios(cx, TIPO.CONTRAPARTE, idsCp) : []).map((c) => [c.id, c]));
    return abertos.map((t) => {
      const cp = cps.get(t.contraparteId) ?? null;
      return {
        id: t.id, versao: t.versao, tipo: tipo === TIPO.OBRIGACAO ? TIPO_CANDIDATO.OBRIGACAO : TIPO_CANDIDATO.RECEBIVEL, sentido: tipo === TIPO.OBRIGACAO ? "SAIDA" : "ENTRADA",
        valorCentavos: t.valorBaseCentavos, saldoCentavos: saldoSeguro(t), data: t.vencimento ?? t.dataPrevista ?? null, competencia: t.competencia ?? null,
        descricao: t.descricao ?? "", contraparteId: t.contraparteId ?? null, contraparteNome: cp?.nome ?? null, nomes: [cp?.nome].filter(Boolean),
        documentos: [t.identificador].filter(Boolean), documentosFiscais: documentosFiscaisDoTexto(`${cp?.nome ?? ""} ${t.descricao ?? ""} ${t.identificador ?? ""}`),
        situacao: t.situacao, canal: t.canal ?? null, categoria: t.categoria ?? null,
      };
    });
  }

  /**
   * Memória operacional: favorecido do extrato → contraparte, DERIVADA de vínculos e baixas já confirmados por pessoas nesta
   * conta (últimos 120 dias até a data). Nada é gravado; desfazer o vínculo tira a decisão da memória.
   */
  async function memoriaDaConta(cx, tx, contaId, ate) {
    const inicio = new Date(Date.parse(`${ate}T00:00:00Z`) - 120 * 86400000).toISOString().slice(0, 10);
    const d = await carregar(cx, tx, { inicio, fim: ate, contaId });
    if (!d.conta) return new Map();
    const vinculos = [];
    for (const l of montarLinhas(d)) {
      const pags = l.situacao === "CONCILIADA" ? l.candidatos.flatMap((c) => c.pagamentos) : l.situacao === "REGISTRADA_CONCILIADA" ? l.movimentacao?.pagamentos ?? [] : [];
      for (const pg of pags) if (pg.contraparteId) vinculos.push({ favorecido: l.favorecido ?? l.historico, contraparteId: pg.contraparteId, origem: { linha: l.propostaId, data: l.data, por: l.vinculo?.por ?? null, em: l.vinculo?.em ?? null } });
    }
    return memoriaDeFavorecidos(vinculos);
  }

  /** Saída integral × o que outras empresas devolveram/anteciparam × conta da parte própria (existente, em qualquer situação). Só leitura. */
  async function composicaoDaSaida(cx, tx, contaId, linha, alvo) {
    if (b.conciliacaoExperimental !== true) return null; // experimental: só com a chave própria ligada
    if (linha.sentido !== "SAIDA" || Math.abs(linha.valorCentavos) < 80000 || ehTransferenciaDireta(linha.historico)) return null; // a saída que é transferência ao grupo se explica pelo espelho, não por composição
    const desloca = (n) => new Date(Date.parse(`${linha.data}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
    const dv = await carregar(cx, tx, { inicio: desloca(-30), fim: desloca(10), contaId });
    const entradas = dv.conta ? montarLinhas(dv).filter((l) => l.sentido === "ENTRADA" && l.situacao !== "DESCARTADA" && ehTransferenciaDireta(l.historico)) : [];
    if (!entradas.length) return null;
    const mesesDe = (iso) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7));
    const todas = (await tx.listar(cx, TIPO.OBRIGACAO)).filter((o) => o.situacao !== "CANCELADA" && o.valorBaseCentavos > 0 && o.valorBaseCentavos < Math.abs(linha.valorCentavos)
      && (!o.competencia || Math.abs(mesesDe(`${o.competencia}-01`) - mesesDe(linha.data)) <= 2)); // competência compatível (±2 meses)
    const idsCp = [...new Set(todas.map((t) => t.contraparteId).filter(Boolean))];
    const cps = new Map((idsCp.length ? await tx.obterVarios(cx, TIPO.CONTRAPARTE, idsCp) : []).map((c) => [c.id, c]));
    const liqs = (await tx.listar(cx, TIPO.LIQUIDACAO)).filter((l) => l.situacao !== "ESTORNADA");
    const contas = todas.map((o) => {
      const cp = cps.get(o.contraparteId) ?? null;
      const c = { id: o.id, tipo: TIPO_CANDIDATO.OBRIGACAO, sentido: "SAIDA", valorCentavos: o.valorBaseCentavos, saldoCentavos: o.valorBaseCentavos, data: o.vencimento ?? null, competencia: o.competencia ?? null, descricao: o.descricao ?? "", nomes: [cp?.nome].filter(Boolean), documentos: [], documentosFiscais: documentosFiscaisDoTexto(`${cp?.nome ?? ""} ${o.descricao ?? ""}`) };
      const ev = avaliarCandidato(alvo, c);
      const pagas = liqs.filter((l) => l.alvoId === o.id);
      return { id: o.id, valorCentavos: o.valorBaseCentavos, situacao: o.situacao, contraparteNome: cp?.nome ?? null, descricao: o.descricao ?? null, vencimento: o.vencimento ?? null, competencia: o.competencia ?? null,
        identidade: ev.identidade, pagamentosRegistrados: pagas.length, liquidadoCentavos: pagas.reduce((x, l) => x + (l.valorCentavos ?? 0), 0) };
    });
    const r = comporSaidaIntegral(linha, entradas, contas);
    return r.composicoes.length ? { ...r, natureza: "HIPOTESE_MATEMATICA", experimental: true } : null;
  }

  async function movimentoEntreEmpresasDaLinha(cx, tx, contaId, linha, alvo) {
    const desloca = (n) => new Date(Date.parse(`${linha.data}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
    const dv = await carregar(cx, tx, { inicio: desloca(-3), fim: desloca(3), contaId });
    const vizinhas = dv.conta ? montarLinhas(dv) : [];
    const ics = (await tx.listar(cx, TIPO.INTERCOMPANY)).filter((r) => r.situacao !== "LIQUIDADO");
    const titulos = linha.sentido === "ENTRADA" ? [] : [];
    const contasAPagar = vizinhas.some((v) => v.sentido === "SAIDA") ? await titulosAbertos(cx, tx, TIPO.OBRIGACAO) : [];
    return reconhecerMovimentoEntreEmpresas(linha, vizinhas, { nomesDoGrupo: ics.map((r) => r.contraparteNome).filter(Boolean), intercompanyAbertas: ics, titulosAbertos: contasAPagar.length ? contasAPagar : titulos, alvo });
  }

  /** Ações possíveis, cada uma mapeada a uma rota JÁ existente (nenhuma operação financeira nova). */
  /** Operações entre empresas em aberto que esta linha pode reembolsar (mesmo motor de evidências; valor e data sozinhos não comprovam). */
  async function sugestaoEntreEmpresas(cx, tx, linha, alvo, memoria, rejeicoes = []) {
    const papel = linha.sentido === "ENTRADA" ? "CREDORA" : "DEVEDORA";
    const abertas = (await tx.listar(cx, TIPO.INTERCOMPANY)).filter((r) => r.papel === papel && r.situacao !== "LIQUIDADO" && (r.saldoCentavos ?? 0) > 0);
    if (!abertas.length) return null;
    const candidatos = abertas.map((r) => ({
      id: r.id, versao: r.versao ?? null, tipo: linha.sentido === "ENTRADA" ? TIPO_CANDIDATO.RECEBIVEL : TIPO_CANDIDATO.OBRIGACAO, sentido: linha.sentido, valorCentavos: r.valorCentavos, saldoCentavos: r.saldoCentavos,
      data: r.vencimento ?? r.dataPagamento ?? null, competencia: null, descricao: r.descricao ?? "", contraparteNome: r.contraparteNome ?? null, nomes: [r.contraparteNome].filter(Boolean),
      documentos: [], documentosFiscais: documentosFiscaisDoTexto(`${r.contraparteNome ?? ""} ${r.descricao ?? ""}`), situacao: r.situacao,
    }));
    const s = sugerirRespeitandoRejeicoes(alvo, candidatos, { memoria }, rejeicoes);
    return s.sugestoes.length && [NIVEL.COMPROVADA, NIVEL.PROVAVEL, NIVEL.AMBIGUA].includes(s.nivel) ? s : null; // divergente (só o nome confere) é ruído: a marca do grupo aparece em quase toda descrição
  }

  // Candidato "sem correspondência" (nada confere) não é sugestão: a linha continua pedindo a conferência da origem (antes ficava sem ação).
  const temSugestaoUtil = (s) => Boolean(s?.sugestoes.length) && s.nivel !== NIVEL.SEM_CORRESPONDENCIA;
  function acoesPossiveis(l, sp, st, se) {
    const a = [];
    if (se?.sugestoes.length) a.push({ codigo: "CONFERIR_REEMBOLSO_ENTRE_EMPRESAS", rota: null, efeito: "Há operação entre empresas em aberto compatível com esta linha: conferir em Contas entre Empresas (o reembolso é registrado lá; nada é criado automaticamente, nem receita nem despesa)." });
    if (l.situacao === "PENDENTE_VINCULO" || (l.situacao === "PENDENTE_REGISTRO" && sp?.sugestoes.length)) a.push({ codigo: "VINCULAR_PAGAMENTO_EXISTENTE", rota: "propostas/vincular-pagamento", efeito: "Liga a linha ao pagamento já registrado. Não cria saída, despesa nem baixa." });
    if (l.situacao === "REGISTRADA" && l.sentido === "SAIDA" && st?.sugestoes.length) {
      a.push({ codigo: "BAIXAR_CONTA_ABERTA", rota: "obrigacoes/vincular-extrato", efeito: "Baixa a conta em aberto com esta saída (prévia e confirmação; parcial se o valor for menor)." });
      a.push({ codigo: "BAIXAR_AGRUPADO", rota: "obrigacoes/vincular-extrato-agrupado", efeito: "Baixa várias contas com esta saída, só com soma exata e confirmação." });
    }
    if (l.situacao === "PENDENTE_REGISTRO") a.push({ codigo: "REGISTRAR_LINHA", rota: "conciliacao-bancaria/registrar-linha", efeito: "Registra a movimentação como está no extrato, sem receita nem despesa." });
    if (["REGISTRADA", "PENDENTE_REGISTRO"].includes(l.situacao) && !temSugestaoUtil(st) && !temSugestaoUtil(sp) && !temSugestaoUtil(se)) a.push(l.sentido === "SAIDA"
      ? { codigo: "PREPARAR_CONTA", rota: null, efeito: "Nenhuma conta existe para esta saída: cadastrar a conta em Contas a Pagar (nada é criado automaticamente)." }
      : (ehTransferenciaDireta(l.historico) || origemDoCredito(l.historico).naoEFaturamento) ? { codigo: "CONFERIR_FINALIDADE_TRANSFERENCIA", rota: null, efeito: "Transferência recebida: não é venda. Conferir a finalidade (reembolso, antecipação, pagamento por outra empresa, repasse) com o comprovante; nada é criado automaticamente." }
      : { codigo: "CONFERIR_RECEBIVEL", rota: null, efeito: "Nenhum recebível em aberto corresponde a este crédito: conferir a origem em Contas a Receber ou classificar a linha (nada é criado automaticamente)." });
    if (["CONCILIADA"].includes(l.situacao)) a.push({ codigo: "DESFAZER", rota: "conciliacao-bancaria/desfazer", efeito: "Desfaz o vínculo com trilha; nada é apagado." });
    return a;
  }

  const ops = {
    /** Tela da Central: contas, período, saldos (oficial × registrado), resumo por situação/classe e as linhas (com filtros). */
    consultarConciliacaoBancaria(ctx, entrada = {}) {
      const per = validarPeriodo(entrada, ["situacao", "classe", "sentido", "favorecido", "classificacao"]);
      const f = { situacao: entrada.situacao || null, classe: entrada.classe || null, sentido: entrada.sentido || null, favorecido: entrada.favorecido ? String(entrada.favorecido).slice(0, 80) : null, classificacao: entrada.classificacao || null };
      return b.consultar(ctx, async (cx, tx) => {
        const d = await carregar(cx, tx, per);
        const contas = d.contas.map((c) => ({ id: c.id, nome: c.nome }));
        if (!d.conta) return { contas, conta: null, periodo: per, linhas: [], resumo: null, saldos: null, semLinha: [], duplicados: [], filtros: f, classificacoes: CLASSIFICACAO_BANCARIA, situacoes: SITUACAO_LINHA };
        const linhas = montarLinhas(d);
        const { semLinha, duplicados } = pagamentosSemLinha(d, linhas, per);
        return {
          contas, conta: { id: d.conta.id, nome: d.conta.nome }, periodo: { inicio: per.inicio, fim: per.fim }, filtros: f,
          saldos: composicaoDaDiferenca(saldos(d, linhas, per), semLinha, duplicados), resumo: resumir(linhas), indicadores: indicadores(linhas), creditos: resumirCreditos(linhas), linhas: filtrar(linhas, f), totalLinhas: linhas.length,
          transferenciasEEstornos: (() => { const t = paresDeTransferenciaEEstorno(linhas.filter((l) => l.situacao !== "DESCARTADA"));
            return { pares: t.pares.map((x) => ({ ...x, saida: resumoDaLinha(x.saida), entrada: resumoDaLinha(x.entrada) })), transferenciasSemPar: t.transferenciasSemPar.map((x) => ({ ...x, linha: resumoDaLinha(x.linha) })), aviso: t.aviso }; })(),
          atualizadoEm: b.agora?.() ?? null,
          semLinha, duplicados, classificacoes: CLASSIFICACAO_BANCARIA, situacoes: SITUACAO_LINHA,
          aviso: "Registrar a linha, conciliar, classificar e reconhecer na DRE são passos separados. Nenhuma ação desta tela cria receita ou despesa.",
        };
      });
    },

    /** Detalhe de UMA linha: lado a lado com o(s) pagamento(s), contas a pagar e recebíveis abertos que podem ser a mesma coisa. */
    detalharLinhaDoExtrato(ctx, entrada = {}) {
      semCamposDesconhecidos(entrada, ["propostaId"], "consulta");
      const propostaId = exigirUuid(entrada.propostaId, "propostaId");
      return b.consultar(ctx, async (cx, tx) => {
        const p = await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, propostaId, "Linha do extrato");
        if (p.operacao !== OP.MOVIMENTACAO_BANCARIA) falhar(CODIGO.OPERACAO_INVALIDA, "Não é linha de extrato bancário.");
        const d = await carregar(cx, tx, { inicio: p.dataOperacao, fim: p.dataOperacao, contaId: p.comando.contaId });
        const linha = montarLinhas(d).find((l) => l.propostaId === p.id) ?? null;
        if (!linha) falhar(CODIGO.NAO_ENCONTRADO, "Linha do extrato não encontrada.");
        const conta = { id: d.conta.id, nome: d.conta.nome };
        const memoria = await memoriaDaConta(cx, tx, d.conta.id, p.dataOperacao);
        const titulos = await titulosAbertos(cx, tx, linha.sentido === "SAIDA" ? TIPO.OBRIGACAO : TIPO.RECEBIVEL);
        const alvo = alvoDaLinha(linha);
        // 1) pagamentos já registrados (vínculo, sem baixa nova) · 2) contas/recebíveis em aberto (baixa) · 3) combinações exatas.
        const pagamentos = linha.situacao === "PENDENTE_VINCULO" || linha.situacao === "PENDENTE_REGISTRO"
          ? (await pagamentosDaConta(tx, cx, d.conta.id)).map((m) => ({ ...candidatoDeMovimentacao(m, { nomes: m.nomes }), versao: m.versao ?? null })) : [];
        const rej = p.sugestoesRejeitadas ?? [];
        const sugestaoPagamentos = pagamentos.length ? sugerirRespeitandoRejeicoes(alvo, pagamentos, { memoria }, rej) : null;
        const sugestaoTitulos = ["REGISTRADA", "PENDENTE_REGISTRO"].includes(linha.situacao) && titulos.length ? sugerirRespeitandoRejeicoes(alvo, titulos, { memoria }, rej) : null;
        // 10/12: a linha pode ser o reembolso de uma operação entre empresas em aberto (esta empresa credora recebe / devedora paga). Só sugestão.
        const entreEmpresas = ["REGISTRADA", "PENDENTE_REGISTRO", "PENDENTE_VINCULO"].includes(linha.situacao) ? await sugestaoEntreEmpresas(cx, tx, linha, alvo, memoria, rej) : null;
        // 10/12: movimento entre empresas reconhecido SÓ pelo que esta empresa enxerga (entrada do grupo + saída de mesmo valor, reembolso aberto). Sem leitura da outra empresa.
        const movimentoEntreEmpresas = await movimentoEntreEmpresasDaLinha(cx, tx, d.conta.id, linha, alvo);
        const despesaCompartilhada = await blocoDespesaCompartilhadaDaLinha(b, tx, cx, linha);
        // Relação cadastrada / cobrança confirmada manda; a hipótese aritmética só aparece sem elas (e com a chave experimental ligada).
        const composicaoDaSaidaIntegral = despesaCompartilhada ? null : await composicaoDaSaida(cx, tx, d.conta.id, linha, alvo);
        const combinacoes = linha.situacao === "REGISTRADA" && linha.sentido === "SAIDA"
          ? combinacoesComSoma(linha.valorCentavos, titulos.filter((t) => sugestaoTitulos?.sugestoes.some((x) => x.id === t.id) || avaliarCandidato(alvo, t, { memoria }).identidade)
            .map((t) => ({ id: t.id, valorCentavos: t.saldoCentavos, descricao: t.descricao, contraparteNome: t.contraparteNome, vencimento: t.data })))
          : null;
        // Compatibilidade com a tela anterior (lista simples de títulos), agora na ordem do motor.
        const ordenados = (sugestaoTitulos?.sugestoes ?? []).map((x) => ({ id: x.id, descricao: x.candidato.descricao, contraparte: x.candidato.contraparteNome, valorCentavos: x.candidato.saldoCentavos,
          vencimento: x.candidato.data, competencia: x.candidato.competencia, situacao: x.candidato.situacao, canal: x.candidato.canal ?? null, favorecidoCasa: x.identidade, diferencaCentavos: x.diferencaCentavos }));
        const sugeridos = { obrigacoes: linha.sentido === "SAIDA" ? ordenados : [], recebiveis: linha.sentido === "ENTRADA" ? ordenados : [] };
        const docs = (await tx.listar(cx, TIPO.DOCUMENTO)).filter((x) => x.situacao === "VIGENTE").slice(-60).map((x) => ({ id: x.id, tipo: x.tipo, descricao: x.descricao ?? null }));
        return {
          conta, linha, sugeridos, documentos: docs, classificacoes: CLASSIFICACAO_BANCARIA,
          inteligencia: { pagamentos: sugestaoPagamentos, titulos: sugestaoTitulos, combinacoes, entreEmpresas, rejeicoes: { ativas: rejeicoesAtivasDe(p), historico: (p.sugestoesRejeitadas ?? []).filter((r) => r.desfeita || r.substituidaPor) }, movimentoEntreEmpresas, transferenciaConfirmada: p.transferenciaConfirmada ?? { bancaria: null, finalidade: null }, finalidadesConfirmaveis: FINALIDADES_CONFIRMAVEIS, composicaoDaSaidaIntegral, origemCredito: linha.sentido === "ENTRADA" ? origemDoCredito(linha.historico) : null, acoes: acoesPossiveis(linha, sugestaoPagamentos, sugestaoTitulos, entreEmpresas) },
          // 0039: despesa compartilhada entre empresas — explicação da saída integral/antecipação ou sugestão (somente leitura).
          despesaCompartilhada: despesaCompartilhada ? { ...despesaCompartilhada, natureza: despesaCompartilhada.situacao === "LIGADA" ? "COBRANCA_COMPARTILHADA_CONFIRMADA" : "RELACAO_CADASTRADA_SUGERIDA" } : null,
        };
      });
    },

    /**
     * 06/12 — sentido FINANCEIRO → EXTRATO: para uma conta a pagar (ou recebível) em aberto, as linhas do extrato que podem ser
     * o pagamento dela, com evidências, diferenças e o nível. Janela limitada (60 dias antes a 15 depois do vencimento).
     */
    sugestoesDoTitulo(ctx, entrada = {}) {
      semCamposDesconhecidos(entrada, ["tipo", "id"], "consulta");
      const tipo = entrada.tipo === "RECEBIVEL" ? TIPO.RECEBIVEL : entrada.tipo === "OBRIGACAO" || entrada.tipo === undefined ? TIPO.OBRIGACAO : falhar(CODIGO.ENTRADA_INVALIDA, "tipo deve ser OBRIGACAO ou RECEBIVEL.", { campo: "tipo" });
      const id = exigirUuid(entrada.id, "id");
      return b.consultar(ctx, async (cx, tx) => {
        const t = await b.obterOuFalhar(tx, cx, tipo, id, tipo === TIPO.OBRIGACAO ? "Conta a pagar" : "Recebível");
        const cp = t.contraparteId ? await tx.obter(cx, TIPO.CONTRAPARTE, t.contraparteId) : null;
        const ref = t.vencimento ?? t.dataPrevista ?? t.competencia?.concat("-01") ?? null;
        if (!ref) falhar(CODIGO.ENTRADA_INVALIDA, "Título sem data de referência.");
        const desloca = (n) => new Date(Date.parse(`${ref}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
        const per = { inicio: desloca(-60), fim: desloca(15) };
        const contas = (await tx.listar(cx, TIPO.CONTA)).filter((c) => c.tipo === "BANCARIA");
        const memoria = new Map();
        const candidatos = [];
        for (const c of contas) {
          const d = await carregar(cx, tx, { ...per, contaId: c.id });
          for (const [k, v] of await memoriaDaConta(cx, tx, c.id, per.fim)) memoria.set(k, [...(memoria.get(k) ?? []), ...v]);
          for (const l of montarLinhas(d)) candidatos.push({ ...candidatoDaLinha(l), conta: { id: c.id, nome: c.nome }, movimentacaoId: l.movimentacao?.id ?? null, movimentacaoVersao: l.movimentacao?.versao ?? null, quitado: false });
        }
        const titulo = { id: t.id, tipo: tipo === TIPO.OBRIGACAO ? TIPO_CANDIDATO.OBRIGACAO : TIPO_CANDIDATO.RECEBIVEL, sentido: tipo === TIPO.OBRIGACAO ? "SAIDA" : "ENTRADA",
          valorCentavos: t.valorBaseCentavos, saldoCentavos: saldoSeguro(t), vencimento: ref, competencia: t.competencia ?? null, descricao: t.descricao ?? "", contraparteId: t.contraparteId ?? null, contraparteNome: cp?.nome ?? null, identificador: t.identificador ?? null, situacao: t.situacao };
        const quitado = ![SITUACAO_TITULO.ABERTA, SITUACAO_TITULO.PARCIAL].includes(t.situacao);
        const s = sugerir(alvoDoTitulo(titulo), candidatos, { memoria, alvoEhTitulo: true });
        return {
          titulo, periodo: per, quitado, ...s,
          aviso: quitado ? "Esta conta não está em aberto: só cabe VINCULAR a linha ao pagamento que já existe, nunca baixar de novo." : s.aviso,
        };
      });
    },

    /** Prévia do lote: cada comprovada REVALIDADA agora (nada é gravado). */
    previaDasComprovadas(ctx, entrada = {}) {
      const per = validarPeriodo(entrada);
      return b.consultar(ctx, async (cx, tx) => {
        const d = await carregar(cx, tx, per);
        if (!d.conta) return { itens: [], aptas: 0 };
        const itens = await previaComprovadasNaTransacao(cx, tx, d);
        return { conta: { id: d.conta.id, nome: d.conta.nome }, periodo: { inicio: per.inicio, fim: per.fim }, itens, aptas: itens.filter((i) => i.apta).length, valorAptoCentavos: itens.filter((i) => i.apta).reduce((s, i) => s + i.valorCentavos, 0) };
      });
    },

    /**
     * Lote das COMPROVADAS: revalida imediatamente antes e vincula UMA a UMA (cada uma na sua transação, com todas as
     * checagens do vínculo individual). Só entra o que ainda é comprovada com o MESMO pagamento. Prováveis, ambíguas,
     * agrupadas e divergentes nunca entram. Nenhuma saída, despesa ou baixa nova.
     */
    async vincularComprovadasEmLote(ctx, entrada = {}) {
      semCamposDesconhecidos(entrada, ["contaId", "inicio", "fim", "propostaIds"], "lote");
      const per = validarPeriodo({ contaId: entrada.contaId, inicio: entrada.inicio, fim: entrada.fim });
      const pedidas = new Set(exigirLista(entrada.propostaIds, "propostaIds", { min: 1, max: 200 }).map((x, i) => exigirUuid(x, `propostaIds[${i}]`)));
      b.autorizarContexto(ctx, ACAO.CONCILIAR);
      const previa = await b.consultar(ctx, async (cx, tx) => previaComprovadasNaTransacao(cx, tx, await carregar(cx, tx, per)));
      const resultado = { vinculadas: [], recusadas: [] };
      for (const id of pedidas) {
        const item = previa.find((x) => x.propostaId === id);
        if (!item?.apta) { resultado.recusadas.push({ propostaId: id, motivo: item?.motivo ?? "Não é comprovada nesta conta e período." }); continue; }
        try {
          const r = await formacao.vincularLinhaAoPagamento(ctx, { propostaId: id, movimentacaoIds: [item.pagamento.id] });
          resultado.vinculadas.push({ propostaId: id, correspondenciaId: r.correspondenciaId, valorCentavos: item.valorCentavos });
        } catch (e) {
          resultado.recusadas.push({ propostaId: id, motivo: e?.message ?? "Recusada." });
        }
      }
      return { ...resultado, valorVinculadoCentavos: resultado.vinculadas.reduce((s, x) => s + x.valorCentavos, 0) };
    },

    /**
     * DESFAZER um vínculo linha × pagamento, de forma auditável: a conciliação passa a REJEITADA (com quem, quando e por quê),
     * as movimentações voltam a "não conciliada" e a linha REABRE (nova proposta, com o histórico da decisão desfeita).
     * Nada é apagado; nenhum lançamento muda.
     */
    desfazerVinculoDaLinha(ctx, entrada = {}) {
      semCamposDesconhecidos(entrada, ["propostaId", "justificativa"], "desfazer");
      const propostaId = exigirUuid(entrada.propostaId, "propostaId");
      const justificativa = exigirTexto(entrada.justificativa, "justificativa", { max: 500 });
      return b.executar(ctx, ACAO.CONCILIAR, async (cx, tx) => {
        const p = await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, propostaId, "Linha do extrato");
        const dec = decisaoDe(p);
        if (p.operacao !== OP.MOVIMENTACAO_BANCARIA || p.estado !== E.REJEITADA || dec?.tipo !== "VINCULADA") falhar(CODIGO.OPERACAO_INVALIDA, "Só uma linha vinculada a pagamento existente pode ter o vínculo desfeito.");
        if (dec.desfeita) falhar(CODIGO.TRANSICAO_INVALIDA, "Este vínculo já foi desfeito.");
        const corr = await b.obterOuFalhar(tx, cx, TIPO.CORRESPONDENCIA, dec.correspondenciaId, "Conciliação");
        if (corr.situacao !== SC.CONFIRMADA) falhar(CODIGO.CONCILIACAO_INVALIDA, "A conciliação não está confirmada.", { situacao: corr.situacao });
        const refs = [...corr.ladoA, ...corr.ladoB];
        const comps = [];
        for (const r of refs) { const x = await tx.obter(cx, r.tipo, r.id); comps.push(x?.dataEfetiva ? competenciaDe(x.dataEfetiva) : x?.competencia ?? (x?.dataReferencia ? competenciaDe(x.dataReferencia) : null)); }
        const movRefs = corr.ladoB.filter((r) => r.tipo === TIPO.MOVIMENTACAO);
        const gravadas = [...new Set(comps.filter(Boolean))];
        await b.exigirCompetenciasDoVinculo(tx, cx, { gravadas, referenciadas: gravadas, motivo: "desfazer conciliação de linha do extrato" });
        const quando = b.agora();
        await b.alterar(tx, cx, TIPO.CORRESPONDENCIA, corr, { situacao: SC.REJEITADA, desfeita: { por: cx.usuarioId, em: quando, justificativa } }, EVENTO_HISTORICO.CONCILIACAO, `Conciliação desfeita: ${justificativa}`);
        // A movimentação volta à situação que as OUTRAS conciliações confirmadas lhe dão (pode seguir parcial).
        const confirmadas = await tx.listar(cx, TIPO.CORRESPONDENCIA, { onde: { situacao: SC.CONFIRMADA } });
        for (const r of movRefs) {
          const m = await b.obterOuFalhar(tx, cx, TIPO.MOVIMENTACAO, r.id, "Movimentação");
          const resto = confirmadas.filter((c) => c.id !== corr.id).flatMap((c) => [...c.ladoA, ...c.ladoB]).filter((x) => x.tipo === TIPO.MOVIMENTACAO && x.id === m.id).reduce((s, x) => s + x.valorCentavos, 0);
          await b.alterar(tx, cx, TIPO.MOVIMENTACAO, m, { situacaoConciliacao: resto === 0 ? "NAO_CONCILIADA" : resto >= m.valorCentavos ? "CONCILIADA" : "PARCIAL" }, EVENTO_HISTORICO.CONCILIACAO, `Conciliação desfeita: ${justificativa}`);
        }
        const marcada = await b.alterar(tx, cx, TIPO.PROPOSTA, p, { correspondenciaComPagamento: { ...p.correspondenciaComPagamento, decisao: { ...dec, desfeita: { por: cx.usuarioId, em: quando, justificativa } } } }, EVENTO_HISTORICO.CORRECAO, `Vínculo desfeito: ${justificativa}`);
        // Linha reaberta: nova proposta para o MESMO registro (a anterior é final e fica como histórico).
        const n = (p.reaberturas ?? 0) + 1;
        const { id: _i, versao: _v, estado: _e, decididoPor: _dp, decididoEm: _de, criadoEm: _c, atualizadoEm: _a, historico: _h, ...resto } = p;
        const reaberta = await b.criar(tx, cx, TIPO.PROPOSTA, {
          ...resto, estado: E.AGUARDANDO_REVISAO, efeitos: [], decididoPor: null, decididoEm: null, substituidaPorId: null, impressao: null,
          chaveIdempotencia: `${p.chaveIdempotencia}:reaberta:${n}`, reaberturas: n, reabertaDe: p.id,
          correspondenciaComPagamento: { ...p.correspondenciaComPagamento, decisao: null, decisoesAnteriores: [...(p.correspondenciaComPagamento?.decisoesAnteriores ?? []), { ...dec, desfeita: { por: cx.usuarioId, em: quando, justificativa } }] },
        });
        return { proposta: marcada, reaberta: { id: reaberta.id, estado: reaberta.estado }, correspondenciaId: corr.id };
      });
    },

    /** Classificação GERENCIAL da linha (o que ela é). Não cria lançamento, não mexe em saldo nem na DRE. */
    classificarLinhaDoExtrato(ctx, entrada = {}) {
      semCamposDesconhecidos(entrada, ["propostaId", "classificacao", "observacao"], "classificacao");
      const propostaId = exigirUuid(entrada.propostaId, "propostaId");
      const classificacao = String(entrada.classificacao ?? "");
      if (!CLASSIFICACOES.includes(classificacao)) falhar(CODIGO.ENTRADA_INVALIDA, "Classificação desconhecida.", { campo: "classificacao" });
      const observacao = exigirTexto(entrada.observacao, "observacao", { max: 300, opcional: true });
      return b.executar(ctx, ACAO.CONCILIAR, async (cx, tx) => {
        const p = await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, propostaId, "Linha do extrato");
        if (p.operacao !== OP.MOVIMENTACAO_BANCARIA || p.estado === E.SUBSTITUIDA) falhar(CODIGO.OPERACAO_INVALIDA, "Não é linha de extrato vigente.");
        const novo = { codigo: classificacao, observacao: observacao ?? null, por: cx.usuarioId, em: b.agora() };
        const r = await b.alterar(tx, cx, TIPO.PROPOSTA, p, { classificacaoBancaria: novo }, EVENTO_HISTORICO.RECLASSIFICACAO, `Classificação gerencial: ${CLASSIFICACAO_BANCARIA[classificacao]}${observacao ? ` — ${observacao}` : ""}`);
        return { propostaId: r.id, classificacao: novo };
      });
    },

    /** Divergência conhecida (ex.: mesmo favorecido, valor diferente) fica REGISTRADA com motivo — nunca "resolvida" por ajuste. */
    registrarDivergenciaDaLinha(ctx, entrada = {}) {
      semCamposDesconhecidos(entrada, ["propostaId", "motivo", "documentoFaltante"], "divergencia");
      const propostaId = exigirUuid(entrada.propostaId, "propostaId");
      const motivo = exigirTexto(entrada.motivo, "motivo", { max: 500 });
      const documentoFaltante = exigirTexto(entrada.documentoFaltante, "documentoFaltante", { max: 200, opcional: true });
      return b.executar(ctx, ACAO.CONCILIAR, async (cx, tx) => {
        const p = await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, propostaId, "Linha do extrato");
        if (p.operacao !== OP.MOVIMENTACAO_BANCARIA || p.estado === E.SUBSTITUIDA) falhar(CODIGO.OPERACAO_INVALIDA, "Não é linha de extrato vigente.");
        const reg = { motivo, documentoFaltante: documentoFaltante ?? null, por: cx.usuarioId, em: b.agora() };
        await b.alterar(tx, cx, TIPO.PROPOSTA, p, { divergenciaRegistrada: reg }, EVENTO_HISTORICO.CORRECAO, `Divergência registrada: ${motivo}`);
        return { propostaId, divergencia: reg };
      });
    },

    /** Associa à linha um comprovante JÁ guardado no sistema (o envio de arquivo novo segue pelo cofre documental). */
    associarComprovanteDaLinha(ctx, entrada = {}) {
      semCamposDesconhecidos(entrada, ["propostaId", "documentoId"], "comprovante");
      const propostaId = exigirUuid(entrada.propostaId, "propostaId");
      const documentoId = exigirUuid(entrada.documentoId, "documentoId");
      return b.executar(ctx, ACAO.CONCILIAR, async (cx, tx) => {
        const p = await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, propostaId, "Linha do extrato");
        if (p.operacao !== OP.MOVIMENTACAO_BANCARIA) falhar(CODIGO.OPERACAO_INVALIDA, "Não é linha de extrato bancário.");
        await b.obterOuFalhar(tx, cx, TIPO.DOCUMENTO, documentoId, "Comprovante");
        const ids = [...new Set([...(p.comprovanteDocumentoIds ?? []), documentoId])];
        await b.alterar(tx, cx, TIPO.PROPOSTA, p, { comprovanteDocumentoIds: ids }, EVENTO_HISTORICO.CORRECAO, "Comprovante associado à linha do extrato.");
        return { propostaId, comprovanteDocumentoIds: ids };
      });
    },

    /**
     * Registra a linha como MOVIMENTAÇÃO BANCÁRIA (o extrato representa a conta): aprova e aplica a proposta. Só para linha
     * sem pagamento correspondente (ou marcada como nova, com justificativa). Sem receita, despesa, venda ou baixa.
     */
    async registrarLinhaDoExtrato(ctx, entrada = {}) {
      semCamposDesconhecidos(entrada, ["propostaId", "justificativa"], "registro");
      const propostaId = exigirUuid(entrada.propostaId, "propostaId");
      const justificativa = exigirTexto(entrada.justificativa, "justificativa", { max: 500 });
      const p = await b.consultar(ctx, (cx, tx) => b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, propostaId, "Linha do extrato"));
      if (p.operacao !== OP.MOVIMENTACAO_BANCARIA) falhar(CODIGO.OPERACAO_INVALIDA, "Não é linha de extrato bancário.");
      if (p.estado !== E.APROVADA) await formacao.aprovarProposta(ctx, { propostaId, justificativa });
      return formacao.aplicarProposta(ctx, { propostaId, justificativa });
    },

    /**
     * REJEITA uma sugestão da linha (candidato = pagamento, conta a pagar/recebível ou operação entre empresas). Fica na proposta da linha,
     * com quem, quando, motivo, evidências e a versão do candidato. Vale só para esta linha e este candidato, nas mesmas condições.
     */
    async rejeitarSugestaoDaLinha(ctx, entrada = {}) {
      semCamposDesconhecidos(entrada, ["propostaId", "candidatoId", "candidatoTipo", "motivo"], "rejeicao");
      const propostaId = exigirUuid(entrada.propostaId, "propostaId");
      const candidatoId = exigirUuid(entrada.candidatoId, "candidatoId");
      const candidatoTipo = String(entrada.candidatoTipo ?? "");
      if (!Object.values(TIPO_CANDIDATO).includes(candidatoTipo)) falhar(CODIGO.ENTRADA_INVALIDA, "candidatoTipo desconhecido.", { campo: "candidatoTipo" });
      const motivo = exigirTexto(entrada.motivo, "motivo", { max: 300, opcional: true });
      const det = await ops.detalharLinhaDoExtrato(ctx, { propostaId });
      const visivel = [det.inteligencia?.pagamentos, det.inteligencia?.titulos, det.inteligencia?.entreEmpresas].filter(Boolean).flatMap((x) => x.sugestoes)
        .find((x) => x.id === candidatoId && x.tipo === candidatoTipo);
      return comNovaTentativa(() => b.executar(ctx, ACAO.CONCILIAR, async (cx, tx) => {
        const p = await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, propostaId, "Linha do extrato");
        if (p.operacao !== OP.MOVIMENTACAO_BANCARIA || p.estado === E.SUBSTITUIDA) falhar(CODIGO.OPERACAO_INVALIDA, "Não é linha de extrato vigente.");
        if (!["PENDENTE_VINCULO", "PENDENTE_REGISTRO", "REGISTRADA"].includes(det.linha.situacao)) falhar(CODIGO.OPERACAO_INVALIDA, "Só uma linha ainda sem conciliação tem sugestões a rejeitar.");
        const atuais = p.sugestoesRejeitadas ?? [];
        const ja = atuais.find((r) => !r.desfeita && !r.substituidaPor && r.candidatoId === candidatoId && r.candidatoTipo === candidatoTipo);
        if (ja && !visivel?.reapresentada) return { propostaId, rejeicao: ja, repetida: true }; // idempotente: já está rejeitada nas mesmas condições
        if (!visivel) falhar(CODIGO.OPERACAO_INVALIDA, "Este candidato não é uma sugestão atual desta linha.", { motivo: "NAO_E_SUGESTAO_ATUAL" });
        const quando = b.agora();
        const nova = {
          id: b.gerarId(), candidatoTipo, candidatoId, assinatura: assinaturaDaSugestao(visivel), nivelNaEpoca: det.inteligencia.titulos?.nivel ?? det.inteligencia.pagamentos?.nivel ?? null,
          candidato: { contraparte: visivel.candidato.contraparteNome ?? null, descricao: String(visivel.candidato.descricao ?? "").slice(0, 120), valorCentavos: visivel.candidato.valorCentavos ?? null, saldoCentavos: visivel.candidato.saldoCentavos ?? null, data: visivel.candidato.data ?? null },
          motivo: motivo ?? null, organizacaoId: cx.organizacaoId, unidadeId: cx.unidadeId, por: cx.usuarioId, em: quando, desfeita: null, substituidaPor: null,
        };
        const lista = atuais.map((r) => (r === ja ? { ...r, substituidaPor: nova.id } : r)); // reapresentada e rejeitada de novo: a anterior fica no histórico
        await b.alterar(tx, cx, TIPO.PROPOSTA, p, { sugestoesRejeitadas: [...lista, nova] }, EVENTO_HISTORICO.CORRECAO, `Sugestão rejeitada${motivo ? `: ${motivo}` : ""}`);
        return { propostaId, rejeicao: nova, repetida: false };
      }));
    },

    /** Desfaz a rejeição (a decisão fica no histórico; nada é apagado). A sugestão volta a aparecer se ainda for compatível. */
    desfazerRejeicaoDeSugestao(ctx, entrada = {}) {
      semCamposDesconhecidos(entrada, ["propostaId", "rejeicaoId", "justificativa"], "desfazer-rejeicao");
      const propostaId = exigirUuid(entrada.propostaId, "propostaId");
      const rejeicaoId = exigirUuid(entrada.rejeicaoId, "rejeicaoId");
      const justificativa = exigirTexto(entrada.justificativa, "justificativa", { max: 300, opcional: true });
      return comNovaTentativa(() => b.executar(ctx, ACAO.CONCILIAR, async (cx, tx) => {
        const p = await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, propostaId, "Linha do extrato");
        const r = (p.sugestoesRejeitadas ?? []).find((x) => x.id === rejeicaoId);
        if (!r) falhar(CODIGO.NAO_ENCONTRADO, "Rejeição não encontrada nesta linha.");
        if (r.desfeita) return { propostaId, rejeicao: r, repetida: true };
        if (r.substituidaPor) falhar(CODIGO.TRANSICAO_INVALIDA, "Esta rejeição já foi substituída por uma mais recente.");
        const feita = { ...r, desfeita: { por: cx.usuarioId, em: b.agora(), justificativa: justificativa ?? null } };
        await b.alterar(tx, cx, TIPO.PROPOSTA, p, { sugestoesRejeitadas: p.sugestoesRejeitadas.map((x) => (x.id === rejeicaoId ? feita : x)) }, EVENTO_HISTORICO.CORRECAO, `Rejeição de sugestão desfeita${justificativa ? `: ${justificativa}` : ""}`);
        return { propostaId, rejeicao: feita, repetida: false };
      }));
    },

    /**
     * Transferência entre empresas: DUAS confirmações independentes, ambas só no escopo desta empresa e sem efeito financeiro
     * (não cria empréstimo, receita, despesa, baixa nem conciliação; não lê nem grava na outra empresa).
     *  - etapa "BANCARIA": o dinheiro realmente saiu/entrou entre contas (par/comprovante conferido);
     *  - etapa "FINALIDADE": para que serviu (reembolso, despesa compartilhada, FGTS…). Uma não implica a outra.
     */
    confirmarTransferenciaDaLinha(ctx, entrada = {}) {
      semCamposDesconhecidos(entrada, ["propostaId", "etapa", "finalidade", "observacao"], "transferencia");
      const propostaId = exigirUuid(entrada.propostaId, "propostaId");
      const etapa = String(entrada.etapa ?? "");
      if (!["BANCARIA", "FINALIDADE"].includes(etapa)) falhar(CODIGO.ENTRADA_INVALIDA, "etapa deve ser BANCARIA ou FINALIDADE.", { campo: "etapa" });
      const finalidade = etapa === "FINALIDADE" ? String(entrada.finalidade ?? "") : null;
      if (etapa === "FINALIDADE" && !FINALIDADES_CONFIRMAVEIS.includes(finalidade)) falhar(CODIGO.ENTRADA_INVALIDA, "Finalidade desconhecida.", { campo: "finalidade" });
      const observacao = exigirTexto(entrada.observacao, "observacao", { max: 300, opcional: true });
      return comNovaTentativa(() => b.executar(ctx, ACAO.CONCILIAR, async (cx, tx) => {
        const p = await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, propostaId, "Linha do extrato");
        if (p.operacao !== OP.MOVIMENTACAO_BANCARIA || p.estado === E.SUBSTITUIDA) falhar(CODIGO.OPERACAO_INVALIDA, "Não é linha de extrato vigente.");
        const atual = p.transferenciaConfirmada ?? { bancaria: null, finalidade: null };
        const registro = { ...(etapa === "FINALIDADE" ? { codigo: finalidade } : {}), observacao: observacao ?? null, por: cx.usuarioId, em: b.agora() };
        const novo = { ...atual, [etapa === "BANCARIA" ? "bancaria" : "finalidade"]: registro, historico: [...(atual.historico ?? []), { etapa, ...registro }] };
        await b.alterar(tx, cx, TIPO.PROPOSTA, p, { transferenciaConfirmada: novo }, EVENTO_HISTORICO.CORRECAO, `Transferência entre empresas: ${etapa === "BANCARIA" ? "movimentação bancária confirmada" : `finalidade confirmada (${finalidade})`}`);
        return { propostaId, transferenciaConfirmada: novo };
      }));
    },

    /** Consulta as rejeições da linha (ativas e histórico). */
    consultarSugestoesRejeitadas(ctx, entrada = {}) {
      semCamposDesconhecidos(entrada, ["propostaId"], "consulta");
      const propostaId = exigirUuid(entrada.propostaId, "propostaId");
      return b.consultar(ctx, async (cx, tx) => {
        const p = await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, propostaId, "Linha do extrato");
        const todas = p.sugestoesRejeitadas ?? [];
        return { propostaId, ativas: todas.filter((r) => !r.desfeita && !r.substituidaPor), historico: todas.filter((r) => r.desfeita || r.substituidaPor) };
      });
    },
  };
  return ops;
}
