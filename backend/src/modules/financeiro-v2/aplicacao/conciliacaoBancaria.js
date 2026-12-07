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
    const registros = new Map();
    for (const p of vigentes) { const r = await tx.obter(cx, TIPO.REGISTRO_FONTE, p.registroIds[0]); if (r) registros.set(r.id, r); }
    const movs = (await tx.listar(cx, TIPO.MOVIMENTACAO, { predicado: (m) => m.contaId === conta.id })).filter((m) => m.situacao === "VALIDA");
    const movPorId = new Map(movs.map((m) => [m.id, m]));
    const ids = new Set(movs.map((m) => m.id));
    const liqs = await tx.listar(cx, TIPO.LIQUIDACAO, { predicado: (l) => ids.has(l.movimentacaoId) && l.situacao !== "ESTORNADA" });
    const pagamentosDe = new Map();
    for (const l of liqs) {
      const alvo = await tx.obter(cx, l.alvoTipo === "RECEBIVEL" ? TIPO.RECEBIVEL : TIPO.OBRIGACAO, l.alvoId);
      const cp = alvo?.contraparteId ? await tx.obter(cx, TIPO.CONTRAPARTE, alvo.contraparteId) : null;
      const lista = pagamentosDe.get(l.movimentacaoId) ?? [];
      lista.push({ alvoTipo: l.alvoTipo, alvoId: l.alvoId, valorCentavos: l.valorCentavos, contraparte: cp?.nome ?? null, descricao: alvo?.descricao ?? null, competencia: alvo?.competencia ?? null, categoria: alvo?.categoria ?? null, documentoIds: alvo?.documentoIds ?? [] });
      pagamentosDe.set(l.movimentacaoId, lista);
    }
    return { contas, conta, vigentes, registros, movs, movPorId, pagamentosDe };
  }

  function candidato(m, linha, pagamentosDe) {
    return {
      id: m.id, versao: m.versao, data: m.dataEfetiva, valorCentavos: m.valorCentavos, descricao: m.descricao ?? "", fonte: m.fonte?.sistema ?? "MANUAL",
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
        divergenciaRegistrada: p.divergenciaRegistrada ?? null, comprovanteDocumentoIds: p.comprovanteDocumentoIds ?? [], reabertaDe: p.reabertaDe ?? null,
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
        situacao = "PENDENTE_VINCULO";
        candidatos = (corr.movimentacaoIds ?? []).map((id) => movPorId.get(id)).filter(Boolean).map((m) => candidato(m, base, pagamentosDe));
      } else {
        situacao = "PENDENTE_REGISTRO";
      }
      const linha = { ...base, situacao, rotuloSituacao: SITUACAO_LINHA[situacao], movimentacao, candidatos, vinculo: dec?.tipo === "VINCULADA" && !dec.desfeita ? { correspondenciaId: dec.correspondenciaId, movimentacaoIds: dec.movimentacaoIds, em: dec.em } : null };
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
    const registradoFim = soma((m) => m.dataEfetiva <= fim);
    const oficialFim = ultima ? ultima.saldoAposCentavos : null;
    const oficialInicio = primeira ? primeira.saldoAposCentavos - sinal(primeira.sentido, primeira.valorCentavos) : null;
    return {
      inicialOficialCentavos: oficialInicio, finalOficialCentavos: oficialFim, dataFinalOficial: ultima?.data ?? null,
      inicialRegistradoCentavos: soma((m) => m.dataEfetiva < inicio), finalRegistradoCentavos: registradoFim,
      diferencaCentavos: oficialFim === null ? null : oficialFim - registradoFim,
      // A diferença é explicada pelo que falta registrar e pelo que está registrado sem linha; nunca por ajuste.
      explicacao: {
        aRegistrarCentavos: linhas.filter((l) => l.situacao === "PENDENTE_REGISTRO").reduce((s, l) => s + sinal(l.sentido, l.valorCentavos), 0),
      },
    };
  }

  const filtrar = (linhas, f) => linhas.filter((l) => (!f.situacao || l.situacao === f.situacao || (f.situacao === "CONCILIADAS" && ["CONCILIADA", "REGISTRADA_CONCILIADA"].includes(l.situacao)) || (f.situacao === "SEM_CLASSIFICACAO" && l.semClassificacao))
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

  return {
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
          saldos: saldos(d, linhas, per), resumo: resumir(linhas), linhas: filtrar(linhas, f), totalLinhas: linhas.length,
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
        const sugeridos = { obrigacoes: [], recebiveis: [] };
        const nomes = palavrasDoNome(linha.favorecido ?? linha.historico);
        const casa = (t) => palavrasDoNome(`${t.descricao ?? ""} ${t.contraparte ?? ""}`).some((w) => nomes.includes(w));
        const tipo = linha.sentido === "SAIDA" ? TIPO.OBRIGACAO : TIPO.RECEBIVEL;
        const abertos = (await tx.listar(cx, tipo)).filter((t) => [SITUACAO_TITULO.ABERTA, SITUACAO_TITULO.PARCIAL].includes(t.situacao));
        const lista = [];
        for (const t of abertos) {
          const cp = t.contraparteId ? await tx.obter(cx, TIPO.CONTRAPARTE, t.contraparteId) : null;
          lista.push({ id: t.id, descricao: t.descricao ?? null, contraparte: cp?.nome ?? null, valorCentavos: t.valorBaseCentavos, vencimento: t.vencimento ?? null, competencia: t.competencia ?? null, situacao: t.situacao, canal: t.canal ?? null });
        }
        const ordenados = lista.map((t) => ({ ...t, favorecidoCasa: casa(t), diferencaCentavos: linha.valorCentavos - t.valorCentavos }))
          .sort((a, b) => Number(b.favorecidoCasa) - Number(a.favorecidoCasa) || Math.abs(a.diferencaCentavos) - Math.abs(b.diferencaCentavos)).slice(0, 15);
        sugeridos[linha.sentido === "SAIDA" ? "obrigacoes" : "recebiveis"] = ordenados;
        const docs = (await tx.listar(cx, TIPO.DOCUMENTO)).filter((x) => x.situacao === "VIGENTE").slice(-60).map((x) => ({ id: x.id, tipo: x.tipo, descricao: x.descricao ?? null }));
        return { conta, linha, sugeridos, documentos: docs, classificacoes: CLASSIFICACAO_BANCARIA,
          // 0039: despesa compartilhada entre empresas — explicação da saída integral/antecipação ou sugestão (somente leitura).
          despesaCompartilhada: await blocoDespesaCompartilhadaDaLinha(b, tx, cx, linha) };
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
  };
}
