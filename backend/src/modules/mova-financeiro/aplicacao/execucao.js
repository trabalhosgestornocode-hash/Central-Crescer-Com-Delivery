import { createHash } from "node:crypto";
// EXECUÇÃO das operações do MOVA (Agente 2 — Frente C): comprovante → obrigação → EXTRATO → POLÍTICA → liquidação → conciliação.
//
// Fluxo (cada passo testado):
//   1. a proposta de BAIXA já identificou a conta a pagar (motor, tratarPagamento);
//   2. conferência com o EXTRATO (leitura, previaDoVinculoDoExtrato): valor exato, data ±2 dias, ID da transação desempata;
//      ambíguo nunca escolhe; a proposta é ANOTADA com o resultado (CONFERIDA / AMBIGUA / AGUARDANDO_EXTRATO);
//   3. política de autonomia (empresa, unidade, operação, valor): sem política ⇒ só propõe;
//   4. liquidação SÓ pelo serviço oficial vincularPagamentoDoExtrato (a saída JÁ existe no extrato: nenhuma saída nova, a DRE
//      não muda, o banco não muda), com o comprovante anexado ao cofre do Financeiro (enviarEvidencia) — nunca pagamento bancário;
//   5. idempotência em duas camadas: chave da operação no MOVA + chave do vínculo no Financeiro; trava condicional da proposta;
//   6. pagamento parcial: permitido (valor ≤ saldo); a conta continua com o saldo restante;
//   7. divergência (prévia com bloqueio, pagamento antecipado, juros/multa): NÃO executa — volta para revisão humana com o motivo;
//   8. auditoria de tudo; reversão pelo estorno oficial (aprovacao.reverterOperacao), por responsável autorizado.
//   Execução 17 — SEM saída no extrato ainda: com política BAIXA_DOCUMENTAL e comprovante avaliado como PIX_CONCLUIDO, a conta
//   é registrada como PAGA POR COMPROVANTE (registrarPagamentoPorComprovante: nenhuma saída inventada; conciliação PENDENTE).
//   Quando o extrato chega, conciliarPendentes LIGA a saída à mesma baixa (conciliarPagamentoPorComprovante) — nunca 2ª baixa.
import { reavaliarProposta, resumirReavaliacoes } from "../dominio/reavaliacao.js";
import { ErroTransitorio } from "../gateway/fila.js";
import { NIVEIS_ORDEM, NIVEL, OPERACAO, conferirComExtrato, decidirAutonomia, validarPolitica } from "../dominio/autonomia.js";
import { avaliarComprovante } from "../dominio/comprovante.js";
import { ErroDeExecucao } from "./portaOperacional.js";
import { revalidarUnidadeDaProposta } from "../dominio/unidade.js";
import { RESULTADO_PAGADOR, unidadePeloPagador } from "../dominio/pagador.js";

/** Janela (dias) em que pagamentos ao mesmo favorecido somam para o limite da baixa documental (anti-fracionamento). */
export const JANELA_FRACIONAMENTO_DIAS = 3;

const curto = (id) => String(id ?? "").slice(0, 8);
const EXTENSAO = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/**
 * @param {{armazenamento:object, porta:object, operacional?:object|null, obterEvidencia:Function, relogio?:Function, registrar?:Function}} deps
 */
/** 27/11 (0035): categoria do principal de empréstimos e financiamentos (fora da DRE). */
const CATEGORIA_EMPRESTIMO = "EMPRESTIMOS_E_FINANCIAMENTOS";
/** 28/11 (0036): correção cadastral — registrada nas EXECUÇÕES (idempotência/auditoria), fora das POLÍTICAS (sem limite monetário). */
export const OPERACAO_CORRECAO_DE_CONTA = "CORRECAO_DE_CONTA";
/** Operações do núcleo que o Operador Financeiro executa sobre conta a pagar existente (fase 1 + fase 2). */
export const OPERACOES_DE_CONTA = Object.freeze(["corrigirContaAPagar", "reclassificarContaAPagar", "ajustarValorDeContaAPagar", "moverCompetenciaDeContaAPagar", "cancelarContaAPagar"]);

export function criarExecucao({ armazenamento: a, porta, identidadeLeitura, operacional = null, pagamentoPorComprovante = false, criarDespesas = false, registrarJuros = false, criarContas = false, corrigirContas = false, operarContas = false, obterEvidencia, descartarEvidencia = null, relogio = () => new Date(), registrar = () => {}, cfg = null }) {
  /**
   * 27/11: a unidade da proposta é REVALIDADA com a configuração ATUAL (cadastro de lojas, regras de marca) antes de qualquer
   * execução — automática, retomada ou confirmada pelo participante. Sem confirmação: nada é gravado; fica como proposta.
   */
  /**
   * 28/11 (caso real: R$ 590,00 pago pela empresa de uma loja de FORA do MOVA, lançado no Subway Saci): comprovante cujo pagador
   * LIDO (nome ou CNPJ) não é pagador cadastrado de NENHUMA loja nunca é registrado automaticamente — vira proposta para a Central.
   * Só vale quando há cadastro de pagadores (sem cadastro, nada muda) e quando o pagador foi lido.
   */
  function pagadorForaDoCadastro(proposta) {
    if (!cfg?.unidades?.length) return false;
    const l = proposta.leitura ?? {};
    if (!l.pagador && !l.documentoPagador) return false;
    if (!cfg.unidades.some((u) => (u.pagadores?.nomes?.length ?? 0) + (u.pagadores?.documentos?.length ?? 0) > 0)) return false;
    return unidadePeloPagador({ unidades: cfg.unidades, pagador: l.pagador ?? null, documentoPagador: l.documentoPagador ?? null }).resultado === RESULTADO_PAGADOR.SEM_EVIDENCIA;
  }

  async function unidadeConfirmada(proposta) {
    if (!cfg) return { ok: true, motivo: null };
    const evento = proposta.eventoId ? await a.eventos.obter(proposta.eventoId) : null;
    const v = revalidarUnidadeDaProposta({ cfg, proposta, evento });
    if (!v.ok) {
      registrar({ tipo: "MOVA_UNIDADE_NAO_CONFIRMADA", motivo: v.motivo });
      await a.auditoria.registrar({ acao: "EXECUCAO_RECUSADA_UNIDADE", atorTipo: "SISTEMA", atorRef: "mova", alvo: proposta.id, dados: { motivo: v.motivo, contradiz: v.contradiz } });
    }
    return v;
  }
  // 24/11: conta a pagar NOVA a partir de boleto/nota (e o vínculo da nota com a conta existente) só com a chave própria.
  const contasLigadas = Boolean(criarContas);
  // 23/11: criar a conta a pagar (despesa sem conta prévia) só com as DUAS chaves: pagamento por comprovante e criação de despesas.
  const despesasLigadas = Boolean(pagamentoPorComprovante && criarDespesas);
  // 23/11: registrar juros/multa junto com o pagamento por comprovante só com as DUAS chaves (pagamento por comprovante + juros).
  const jurosLigados = Boolean(pagamentoPorComprovante && registrarJuros);
  const hoje = () => relogio().toISOString().slice(0, 10);
  // Leituras do Financeiro SEMPRE com a identidade de leitura do MOVA (o escopo pode vir da Central, sem usuário).
  const lendo = (escopo) => ({ organizacaoId: escopo.organizacaoId, unidadeId: escopo.unidadeId, usuarioId: identidadeLeitura });

  async function politicasDe(organizacaoId) {
    if (typeof a.politicas?.listar !== "function") return [];
    const validas = [];
    for (const p of await a.politicas.listar(organizacaoId)) {
      try { validas.push(validarPolitica(p)); } catch { registrar({ tipo: "MOVA_POLITICA_INVALIDA_IGNORADA", politica: curto(p.id) }); }
    }
    return validas;
  }

  /** Passo 2: confere a proposta de baixa com as saídas do extrato (só leitura). */
  async function conferir(proposta, escopo) {
    const e = proposta.comando?.entrada;
    if (!e?.obrigacaoId) return { situacao: "AGUARDANDO_EXTRATO", candidatas: 0, movimentacaoId: null };
    const previa = await porta.ler("previaDoVinculoDoExtrato", lendo(escopo), { obrigacaoId: e.obrigacaoId });
    const idTransacao = proposta.leitura?.idTransacao ?? null;
    const saidas = (previa.saidasElegiveis ?? []).filter((s) => s.competenciaAceitaBaixa !== false).map((s) => ({
      id: s.id, data: s.data, disponivelCentavos: s.disponivelCentavos,
      idExterno: idTransacao && String(s.descricao ?? "").includes(idTransacao) ? idTransacao : null,
    }));
    return conferirComExtrato({ valorCentavos: proposta.valorCentavos, dataPagamento: e.dataEfetiva, idTransacao }, saidas);
  }

  /**
   * Passos 4–8: liquida UMA proposta de baixa pela saída do extrato. `executor` = porta operacional (automático) ou a pessoa
   * que confirmou na Central (executorDaPessoa). Nunca lança erro de regra: devolve { ok:false, motivo } e a proposta volta.
   */
  async function liquidar({ proposta, escopo, movimentacaoId, nivel, politicaId = null, executor }) {
    const e = proposta.comando?.entrada;
    if (proposta.tipo !== "BAIXA_DE_OBRIGACAO" || !e?.obrigacaoId) return { ok: false, motivo: "PROPOSTA_NAO_E_BAIXA" };
    if (!movimentacaoId) return { ok: false, motivo: "SEM_SAIDA_CONFERIDA" };
    // Idempotência (camada 1): a mesma proposta nunca liquida duas vezes; falha anterior libera nova tentativa (nova chave).
    let reserva = null;
    for (let tentativa = 1; tentativa <= 5; tentativa++) {
      const r = await a.operacoes.reservar({ chave: `${OPERACAO.BAIXA_POR_EXTRATO}|${proposta.id}#${tentativa}`, propostaId: proposta.id, organizacaoId: escopo.organizacaoId,
        unidadeId: escopo.unidadeId, operacao: OPERACAO.BAIXA_POR_EXTRATO, nivel, politicaId, valorCentavos: proposta.valorCentavos, executadaPor: executor.identidade });
      if (r.nova) { reserva = r.operacao; break; }
      if (r.operacao.estado !== "FALHOU") return { ok: r.operacao.estado === "EXECUTADA", repetida: true, operacao: r.operacao, motivo: `OPERACAO_${r.operacao.estado}` };
    }
    if (!reserva) return { ok: false, motivo: "TENTATIVAS_ESGOTADAS" };
    const tomada = await a.propostas.transicionar(escopo, proposta.id, "AGUARDANDO_REVISAO", "APLICANDO");
    if (!tomada) { await a.operacoes.falhar(reserva.id, "PROPOSTA_JA_DECIDIDA"); return { ok: false, motivo: "PROPOSTA_JA_DECIDIDA" }; }
    try {
      // Divergência: a prévia oficial (com a saída escolhida) não pode ter bloqueio, antecipação nem sobra de juros/multa.
      const previa = await porta.ler("previaDoVinculoDoExtrato", lendo(escopo), { obrigacaoId: e.obrigacaoId, movimentacaoId, valorCentavos: proposta.valorCentavos });
      const esc = previa.escolhida;
      if (!esc) throw new ErroDeExecucao("SAIDA_NAO_ENCONTRADA");
      if (esc.bloqueios?.length) throw new ErroDeExecucao("PREVIA_COM_BLOQUEIO", { bloqueios: esc.bloqueios });
      if (esc.antecipacao) throw new ErroDeExecucao("PAGAMENTO_ANTECIPADO_EXIGE_REVISAO");
      if (esc.juros) throw new ErroDeExecucao("DIFERENCA_DE_JUROS_EXIGE_REVISAO");
      // 26/11 — o comprovante recebido NÃO é arquivado (só entregadores têm arquivo permanente): a evidência do vínculo é a saída do
      // extrato importado, conferida acima; os dados do comprovante (hash, identificador) ficam na proposta e na auditoria.
      const r = await executor.chamar("vincularPagamentoDoExtrato", escopo, {
        movimentacaoId, versaoMovimentacao: esc.versao, alocacoes: [{ obrigacaoId: e.obrigacaoId, valorCentavos: proposta.valorCentavos }], comprovanteSemArquivo: await dadosDoComprovante(proposta),
        justificativa: `Baixa pelo MOVA: comprovante conferido com a saída do extrato de ${esc.data} (${nivel === NIVEL.APLICAR_AUTOMATICO ? "política de autonomia" : "confirmada por responsável"}).`,
        confirmar: true,
      });
      const resultado = { obrigacaoId: e.obrigacaoId, movimentacaoId, documentoId: null, comprovanteArquivado: false, liquidacaoIds: (r.liquidacoes ?? []).map((l) => l.id), repetidoNoFinanceiro: Boolean(r.repetido),
        parcial: proposta.parcial === true, dataSaida: esc.data, saldoDepoisCentavos: esc.efeito?.obrigacao?.saldoDepoisCentavos ?? null };
      await a.propostas.transicionar(escopo, proposta.id, "APLICANDO", "APLICADA", resultado);
      await descartarArquivo(proposta, escopo);
      const operacao = await a.operacoes.concluir(reserva.id, resultado);
      await a.auditoria.registrar({ acao: "OPERACAO_EXECUTADA", atorTipo: nivel === NIVEL.APLICAR_AUTOMATICO ? "SISTEMA" : "USUARIO", atorRef: executor.identidade, alvo: proposta.id,
        dados: { operacao: OPERACAO.BAIXA_POR_EXTRATO, nivel, politicaId, valorCentavos: proposta.valorCentavos, movimentacaoId, liquidacoes: resultado.liquidacaoIds.length } });
      return { ok: true, operacao, resultado };
    } catch (erro) {
      const codigo = erro?.codigo ?? (erro instanceof ErroTransitorio ? "FINANCEIRO_INDISPONIVEL" : "FALHA_NA_EXECUCAO");
      await a.propostas.transicionar(escopo, proposta.id, "APLICANDO", "AGUARDANDO_REVISAO");
      await a.operacoes.falhar(reserva.id, codigo);
      await a.auditoria.registrar({ acao: "OPERACAO_FALHOU", atorTipo: nivel === NIVEL.APLICAR_AUTOMATICO ? "SISTEMA" : "USUARIO", atorRef: executor.identidade, alvo: proposta.id, dados: { codigo, detalhes: erro?.detalhes ?? null } });
      registrar({ tipo: "MOVA_OPERACAO_FALHOU", codigo });
      return { ok: false, motivo: codigo, detalhes: erro?.detalhes ?? null };
    }
  }

  /** Reserva idempotente da operação (camada 1): a mesma proposta nunca executa duas vezes; falha libera nova tentativa. */
  async function reservar(operacao, proposta, escopo, nivel, politicaId, executor) {
    for (let tentativa = 1; tentativa <= 5; tentativa++) {
      const r = await a.operacoes.reservar({ chave: `${operacao}|${proposta.id}#${tentativa}`, propostaId: proposta.id, organizacaoId: escopo.organizacaoId,
        unidadeId: escopo.unidadeId, operacao, nivel, politicaId, valorCentavos: proposta.valorCentavos, executadaPor: executor.identidade });
      if (r.nova) return { reserva: r.operacao };
      if (r.operacao.estado !== "FALHOU") return { repetida: { ok: r.operacao.estado === "EXECUTADA", repetida: true, operacao: r.operacao, motivo: `OPERACAO_${r.operacao.estado}` } };
    }
    return { repetida: { ok: false, motivo: "TENTATIVAS_ESGOTADAS" } };
  }

  /**
   * Execução 17 — PAGAMENTO POR COMPROVANTE (sem saída do extrato): anexa o comprovante ao cofre do Financeiro e registra o
   * pagamento da conta pelo serviço oficial. Nenhuma saída bancária é criada; a conciliação fica PENDENTE.
   */
  async function pagarPorComprovante({ proposta, escopo, nivel, politicaId = null, executor }) {
    const e = proposta.comando?.entrada;
    if (proposta.tipo !== "BAIXA_DE_OBRIGACAO" || !e?.obrigacaoId) return { ok: false, motivo: "PROPOSTA_NAO_E_BAIXA" };
    const { reserva, repetida } = await reservar(OPERACAO.BAIXA_DOCUMENTAL, proposta, escopo, nivel, politicaId, executor);
    if (repetida) return repetida;
    const tomada = await a.propostas.transicionar(escopo, proposta.id, "AGUARDANDO_REVISAO", "APLICANDO");
    if (!tomada) { await a.operacoes.falhar(reserva.id, "PROPOSTA_JA_DECIDIDA"); return { ok: false, motivo: "PROPOSTA_JA_DECIDIDA" }; }
    try {
      const resultado = await anexarEPagar({ proposta, escopo, obrigacaoId: e.obrigacaoId, dataPagamento: e.dataEfetiva, nivel, executor });
      await a.propostas.transicionar(escopo, proposta.id, "APLICANDO", "APLICADA", resultado);
      await descartarArquivo(proposta, escopo);
      const operacao = await a.operacoes.concluir(reserva.id, resultado);
      await a.auditoria.registrar({ acao: "OPERACAO_EXECUTADA", atorTipo: nivel === NIVEL.APLICAR_AUTOMATICO ? "SISTEMA" : "USUARIO", atorRef: executor.identidade, alvo: proposta.id,
        dados: { operacao: OPERACAO.BAIXA_DOCUMENTAL, nivel, politicaId, valorCentavos: proposta.valorCentavos, movimentacaoId: null, liquidacoes: 1, conciliacao: "PENDENTE" } });
      return { ok: true, operacao, resultado };
    } catch (erro) {
      const codigo = erro?.codigo ?? (erro instanceof ErroTransitorio ? "FINANCEIRO_INDISPONIVEL" : "FALHA_NA_EXECUCAO");
      await a.propostas.transicionar(escopo, proposta.id, "APLICANDO", "AGUARDANDO_REVISAO");
      await a.operacoes.falhar(reserva.id, codigo);
      await a.auditoria.registrar({ acao: "OPERACAO_FALHOU", atorTipo: nivel === NIVEL.APLICAR_AUTOMATICO ? "SISTEMA" : "USUARIO", atorRef: executor.identidade, alvo: proposta.id, dados: { operacao: OPERACAO.BAIXA_DOCUMENTAL, codigo, detalhes: erro?.detalhes ?? null } });
      registrar({ tipo: "MOVA_OPERACAO_FALHOU", codigo });
      return { ok: false, motivo: codigo, detalhes: erro?.detalhes ?? null };
    }
  }

  /**
   * Anexa o comprovante da proposta ao cofre do Financeiro (ligado à conta) e registra o PAGAMENTO POR COMPROVANTE da conta.
   * Usado pela baixa documental (automática ou confirmada) e pela aprovação humana da despesa paga com comprovante.
   */
  /**
   * 26/11 — comprovante COMUM: o arquivo recebido é conferido (existe e bate com o hash) e só os DADOS vão ao Financeiro
   * (hash, formato, tamanho). Nada é arquivado e nenhum anexo é simulado: só as notas dos entregadores têm arquivo permanente.
   */
  /**
   * 26/11 — RETENÇÃO TEMPORÁRIA: concluída a operação, o arquivo do comprovante comum é descartado (o conteúdo; ficam hash, dados
   * extraídos, identificador da transação e auditoria). Não descarta se outra proposta ainda aberta usa o mesmo arquivo. Uma falha
   * aqui nunca desfaz nem repete a operação financeira (o expurgo por validade recolhe o que sobrar).
   */
  async function descartarArquivo(proposta, escopo) {
    if (!descartarEvidencia || !proposta.evidencia?.referencia) return;
    try {
      const emUso = (await a.propostas.listar(escopo)).some((p) => p.id !== proposta.id && p.evidencia?.sha256 === proposta.evidencia.sha256 && ["AGUARDANDO_REVISAO", "APLICANDO"].includes(p.estado));
      if (emUso) return;
      if (await descartarEvidencia(proposta.evidencia.referencia)) await a.auditoria.registrar({ acao: "EVIDENCIA_DESCARTADA", atorTipo: "SISTEMA", atorRef: "retencao-temporaria", alvo: proposta.id, dados: { motivo: "OPERACAO_CONCLUIDA" } });
    } catch { registrar({ tipo: "MOVA_DESCARTE_FALHOU" }); }
  }

  async function dadosDoComprovante(proposta) {
    const bytes = proposta.evidencia?.referencia ? await obterEvidencia(proposta.evidencia.referencia) : null;
    if (!bytes) throw new ErroDeExecucao("SEM_EVIDENCIA_DO_COMPROVANTE");
    return { hashSha256: createHash("sha256").update(bytes).digest("hex"), tipoMime: proposta.evidencia.mime, tamanhoBytes: bytes.length };
  }

  async function anexarEPagar({ proposta, escopo, obrigacaoId, dataPagamento, nivel, executor }) {
    const r = await executor.chamar("registrarPagamentoPorComprovante", escopo, {
      obrigacaoId, valorCentavos: proposta.valorCentavos, dataPagamento, comprovanteSemArquivo: await dadosDoComprovante(proposta), idTransacao: proposta.leitura?.idTransacao ?? null,
      justificativa: `Pago por comprovante pelo MOVA (${nivel === NIVEL.APLICAR_AUTOMATICO ? "política de baixa documental" : "confirmado por responsável"}); conciliação com o extrato pendente.`,
      confirmar: true,
    });
    return { obrigacaoId, movimentacaoId: null, documentoId: null, comprovanteArquivado: false, liquidacaoIds: [r.liquidacao.id], repetidoNoFinanceiro: Boolean(r.repetido), favorecido: proposta.leitura?.favorecido ?? null,
      parcial: proposta.parcial === true, dataPagamento, saldoDepoisCentavos: r.titulo?.saldoCentavos ?? null, situacaoPagamento: "PAGO_POR_COMPROVANTE", conciliacao: "CONCILIACAO_PENDENTE" };
  }

  /**
   * 24/11 — compra NOVA já paga: a conta (despesa na competência), o comprovante e o pagamento por comprovante (data do pagamento,
   * sem saída bancária) numa ÚNICA operação atômica do Financeiro. Se qualquer parte falhar, nada fica gravado (antes, uma falha no
   * pagamento deixava a conta em aberto). Idempotente: mesma fonte (MOVA:<proposta>) e mesmo arquivo devolvem o que já existe.
   */
  async function registrarDespesaPaga({ proposta, escopo, entrada = proposta.comando.entrada, dataPagamento = proposta.comando.pagamento.dataEfetiva, nivel, executor, operacaoFinanceira = null }) {
    const bytes = proposta.evidencia?.referencia ? await obterEvidencia(proposta.evidencia.referencia) : null;
    if (!bytes) throw new ErroDeExecucao("SEM_EVIDENCIA_DO_COMPROVANTE");
    const mime = proposta.evidencia.mime;
    const encargos = proposta.comando?.encargos ?? null;
    const r = await executor.chamar(operacaoFinanceira ?? (encargos ? "registrarDespesaPagaComEncargo" : "registrarDespesaPagaPorComprovante"), escopo, {
      ...(encargos ? { encargos: { jurosCentavos: encargos.jurosCentavos, multaCentavos: encargos.multaCentavos } } : {}),
      obrigacao: { ...entrada, fonte: { sistema: "MANUAL", idExterno: `MOVA:${proposta.id}` } },
      comprovante: { arquivo: { conteudo: bytes, nome: `comprovante-mova-${curto(proposta.id)}.${EXTENSAO[mime] ?? "bin"}`, tipoMime: mime },
        descricao: `Comprovante recebido pelo MOVA (proposta ${curto(proposta.id)})`, competencia: proposta.datas?.competencia ?? null, arquivar: false },
      pagamento: { dataPagamento, idTransacao: proposta.leitura?.idTransacao ?? null, confirmar: true,
        justificativa: `Compra paga registrada pelo MOVA (${nivel === NIVEL.APLICAR_AUTOMATICO ? "política de despesa documental" : "confirmada por responsável"}); conciliação com o extrato pendente.` },
    });
    return { obrigacaoId: r.obrigacao.id, movimentacaoId: null, documentoId: r.documento?.id ?? null, comprovanteArquivado: Boolean(r.documento), liquidacaoIds: [r.liquidacao.id], repetidoNoFinanceiro: Boolean(r.repetido),
      favorecido: proposta.leitura?.favorecido ?? null, parcial: false, dataPagamento, saldoDepoisCentavos: r.obrigacao.saldoCentavos ?? 0, situacaoPagamento: "PAGO_POR_COMPROVANTE",
      conciliacao: "CONCILIACAO_PENDENTE", despesaCriada: r.efeito?.novasDespesas === 1, lancamentoId: r.lancamento?.id ?? null, categoria: entrada.categoria ?? null,
      ...(encargos ? { principalCentavos: r.efeito?.principalCentavos ?? encargos.principalCentavos, jurosCentavos: r.efeito?.jurosCentavos ?? encargos.jurosCentavos,
        multaCentavos: r.efeito?.multaCentavos ?? encargos.multaCentavos, encargoCentavos: r.efeito?.encargoCentavos ?? encargos.encargoCentavos, pagoCentavos: r.efeito?.pagoCentavos ?? null,
        vencimento: r.obrigacao?.vencimento ?? entrada.vencimento ?? null, situacaoConta: r.obrigacao?.situacao ?? null } : {}) };
  }

  /** Avaliação do comprovante guardada na proposta (ou refeita pela leitura, se a proposta é anterior à Execução 17). */
  const comprovanteDa = (proposta) => proposta.leitura?.comprovante ?? (proposta.evidencia ? avaliarComprovante(proposta.leitura, { hoje: hoje() }) : null);

  /**
   * Depois de criar a proposta de baixa (motor) ou numa reconferência (rotina): confere o extrato, decide pela política e,
   * se a política autorizar e houver identidade operacional com concessão, liquida. Falha de leitura NÃO derruba a mensagem:
   * a proposta fica aguardando extrato e é reconferida depois.
   * @returns {Promise<{situacao:"EXECUTADA"|"CONFERIDA"|"AMBIGUA"|"AGUARDANDO_EXTRATO", nivel:string, motivos:string[], resultado?:object, motivo?:string}>}
   */
  /**
   * 28/11 (0035, revisão) — a conta alvo de uma BAIXA é principal de EMPRÉSTIMO? Lida no Financeiro na hora (nunca da proposta).
   * Leitura que falha ⇒ "desconhecida" ⇒ tratada como empréstimo (nada automático). Baixa de empréstimo existente NUNCA é
   * automática (nem por comprovante, nem pelo extrato): a composição da parcela (principal × juros) e a confirmação humana são
   * exigidas ⇒ fica para a revisão no Centro Financeiro, dentro dos limites que a pessoa aprovar.
   * Mesmo defeito, outro fluxo: PARCELAMENTO TRIBUTÁRIO (principal, a parcela paga embute juros/SELIC) — mesma regra.
   */
  const PRINCIPAL_DE_DIVIDA = new Set([CATEGORIA_EMPRESTIMO, "PARCELAMENTO_TRIBUTARIO"]);
  async function baixaDeEmprestimo(proposta, escopo) {
    const id = proposta.comando?.entrada?.obrigacaoId;
    if (!id) return false;
    try {
      const d = await porta.ler("detalharContaAPagar", lendo(escopo), { id });
      return PRINCIPAL_DE_DIVIDA.has(d?.lancamento?.categoria ?? null) || !d?.lancamento;
    } catch { return true; }
  }
  const BAIXA_DE_EMPRESTIMO = "BAIXA_DE_EMPRESTIMO_EXIGE_REVISAO_HUMANA";

  async function aposBaixa(proposta, escopo) {
    const u = await unidadeConfirmada(proposta);
    if (!u.ok) return { situacao: "AGUARDANDO_EXTRATO", nivel: NIVEL.SOMENTE_PROPOR, motivos: [u.motivo] };
    if (await baixaDeEmprestimo(proposta, escopo)) {
      await a.propostas.anotar(escopo, proposta.id, { revisaoHumana: BAIXA_DE_EMPRESTIMO });
      return { situacao: "AGUARDANDO_EXTRATO", nivel: NIVEL.SOMENTE_PROPOR, motivos: [BAIXA_DE_EMPRESTIMO] };
    }
    let conciliacao;
    try { conciliacao = await conferir(proposta, escopo); } catch (e) {
      registrar({ tipo: "MOVA_CONFERENCIA_ADIADA", codigo: e?.codigo ?? "LEITURA_FALHOU" });
      return { situacao: "AGUARDANDO_EXTRATO", nivel: NIVEL.SOMENTE_PROPOR, motivos: ["CONFERENCIA_ADIADA"] };
    }
    const decisao = decidirAutonomia({ politicas: await politicasDe(escopo.organizacaoId), operacao: OPERACAO.BAIXA_POR_EXTRATO, organizacaoId: escopo.organizacaoId,
      unidadeId: escopo.unidadeId, valorCentavos: proposta.valorCentavos, hoje: hoje(), conciliacao });
    const anotada = await a.propostas.anotar(escopo, proposta.id, {
      conciliacao: { situacao: conciliacao.situacao, movimentacaoId: conciliacao.movimentacaoId, candidatas: conciliacao.candidatas, idTransacao: proposta.leitura?.idTransacao ?? null, conferidaEm: relogio().toISOString() },
      autonomia: decisao,
    });
    const base = { situacao: conciliacao.situacao, nivel: decisao.nivel, motivos: decisao.motivos, movimentacaoId: conciliacao.movimentacaoId };
    // Execução 17: sem a saída no extrato (ainda), a baixa DOCUMENTAL pode registrar o pagamento pelo comprovante.
    // Execução 17: pagamento por comprovante só com a chave própria (MOVA_OPERACAO_PAGAMENTO_POR_COMPROVANTE); desligada, fica como antes.
    if (pagamentoPorComprovante && conciliacao.situacao === "AGUARDANDO_EXTRATO" && proposta.evidencia) return documental(anotada ?? proposta, escopo, base);
    if (decisao.nivel !== NIVEL.APLICAR_AUTOMATICO) return base;
    if (!operacional) return { ...base, motivos: [...decisao.motivos, "SEM_IDENTIDADE_OPERACIONAL"] };
    if (!(await operacional.pode("vincularPagamentoDoExtrato", escopo))) return { ...base, motivos: [...decisao.motivos, "SEM_CONCESSAO_OPERACIONAL"] };
    const r = await liquidar({ proposta: anotada ?? proposta, escopo, movimentacaoId: conciliacao.movimentacaoId, nivel: NIVEL.APLICAR_AUTOMATICO, politicaId: decisao.politicaId, executor: operacional });
    return r.ok ? { ...base, situacao: "EXECUTADA", resultado: r.resultado } : { ...base, motivos: [...decisao.motivos, r.motivo], motivo: r.motivo };
  }

  /**
   * Anti-fracionamento: soma do que o MOVA já baixou por comprovante (operações executadas, não revertidas) na MESMA conta ou ao
   * MESMO favorecido com data de pagamento a até JANELA_FRACIONAMENTO_DIAS. Determinístico; não lê o Financeiro.
   */
  async function acumuladoDocumental(escopo, proposta) {
    if (!a.operacoes?.listar) return 0;
    const norm = (s) => (typeof s === "string" ? s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() : "");
    const dia = (d) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) ? Date.parse(`${d.slice(0, 10)}T00:00:00Z`) / 86400000 : null);
    const conta = proposta.comando?.entrada?.obrigacaoId ?? null; // despesa nova: sem conta; soma pelo favorecido
    const fav = norm(proposta.leitura?.favorecido);
    // Despesa nova: a data do pagamento fica em comando.pagamento (a entrada é a da conta a pagar).
    const data = dia(proposta.leitura?.dataPagamento ?? proposta.comando?.entrada?.dataEfetiva ?? proposta.comando?.pagamento?.dataEfetiva ?? proposta.datas?.caixa ?? null);
    return (await a.operacoes.listar(escopo))
      .filter((o) => [OPERACAO.BAIXA_DOCUMENTAL, OPERACAO.DESPESA_DOCUMENTAL].includes(o.operacao) && o.estado === "EXECUTADA" && o.propostaId !== proposta.id)
      .filter((o) => (conta && o.resultado?.obrigacaoId === conta)
        || (fav && norm(o.resultado?.favorecido) === fav && data !== null && dia(o.resultado?.dataPagamento) !== null && Math.abs(dia(o.resultado.dataPagamento) - data) <= JANELA_FRACIONAMENTO_DIAS))
      .reduce((s, o) => s + (Number.isSafeInteger(o.valorCentavos) ? o.valorCentavos : 0), 0);
  }

  async function documental(proposta, escopo, base) {
    const comprovante = comprovanteDa(proposta);
    const decisao = decidirAutonomia({ politicas: await politicasDe(escopo.organizacaoId), operacao: OPERACAO.BAIXA_DOCUMENTAL, organizacaoId: escopo.organizacaoId,
      unidadeId: escopo.unidadeId, valorCentavos: proposta.valorCentavos, hoje: hoje(), conciliacao: { situacao: base.situacao }, comprovante,
      acumuladoCentavos: await acumuladoDocumental(escopo, proposta) });
    await a.propostas.anotar(escopo, proposta.id, { autonomiaDocumental: decisao, comprovante });
    const doc = { ...base, nivelDocumental: decisao.nivel, motivosDocumentais: decisao.motivos, comprovante: comprovante?.situacao ?? null };
    if (decisao.nivel !== NIVEL.APLICAR_AUTOMATICO) return doc;
    // 28/11: pagador que não é de nenhuma loja cadastrada ⇒ nunca baixa automática (revisão na Central)
    if (pagadorForaDoCadastro(proposta)) return { ...doc, nivelDocumental: NIVEL.SOMENTE_PROPOR, motivosDocumentais: [...decisao.motivos, "PAGADOR_NAO_CADASTRADO"] };
    if (!operacional) return { ...doc, motivosDocumentais: [...decisao.motivos, "SEM_IDENTIDADE_OPERACIONAL"] };
    if (!(await operacional.pode("registrarPagamentoPorComprovante", escopo))) return { ...doc, motivosDocumentais: [...decisao.motivos, "SEM_CONCESSAO_OPERACIONAL"] };
    const r = await pagarPorComprovante({ proposta, escopo, nivel: NIVEL.APLICAR_AUTOMATICO, politicaId: decisao.politicaId, executor: operacional });
    return r.ok ? { ...doc, situacao: "PAGO_POR_COMPROVANTE", resultado: r.resultado } : { ...doc, motivosDocumentais: [...decisao.motivos, r.motivo], motivo: r.motivo };
  }

  /**
   * 23/11 — DESPESA SEM CONTA PRÉVIA paga por comprovante (proposta DESPESA_PAGA com arquivo). Com as duas chaves, a política
   * DESPESA_DOCUMENTAL automática e a identidade operacional com `registrar_obrigacao` + `baixar_por_comprovante` +
   * `enviar_documento`, a rotina: (1) registra a conta a pagar pelo serviço oficial (uma parcela, despesa, fonte MOVA:<proposta>
   * — idempotente), (2) anexa o comprovante a ela e (3) registra o pagamento POR COMPROVANTE (conciliação pendente). Qualquer
   * falha volta a proposta para revisão; a nova tentativa reaproveita o que já foi gravado (mesma fonte, mesmo arquivo).
   */
  async function aposDespesaNova(proposta, escopo, { confirmadoPor = null } = {}) {
    const base = { situacao: "PROPOSTA", nivel: NIVEL.SOMENTE_PROPOR, motivos: [] };
    // 27/11 (0035): pagamento de EMPRÉSTIMO (principal, fora da DRE) — só com a confirmação de um FINANCEIRO no WhatsApp, sem encargos,
    // pela política DESPESA_DOCUMENTAL vigente (limite da unidade) e com `registrar_emprestimo` concedida à identidade operacional.
    const emprestimo = proposta.comando?.entrada?.categoria === CATEGORIA_EMPRESTIMO;
    if (emprestimo && !confirmadoPor) return { ...base, motivos: ["EMPRESTIMO_EXIGE_CONFIRMACAO_NO_WHATSAPP"] };
    if (emprestimo && proposta.comando?.encargos) return { ...base, motivos: ["EMPRESTIMO_COM_ENCARGO_SO_NA_CENTRAL"] };
    // 28/11: sem juros LIDOS não quer dizer só principal — a composição precisa estar comprovada no documento ou declarada
    if (emprestimo && !proposta.comando?.composicaoEmprestimo) return { ...base, motivos: ["EMPRESTIMO_COMPOSICAO_DESCONHECIDA"] };
    const u = await unidadeConfirmada(proposta);
    if (!u.ok) return { ...base, motivos: [u.motivo] };
    if (pagadorForaDoCadastro(proposta)) {
      await a.auditoria.registrar({ acao: "EXECUCAO_RECUSADA_PAGADOR", atorTipo: "SISTEMA", atorRef: "mova", alvo: proposta.id, dados: { motivo: "PAGADOR_NAO_CADASTRADO" } });
      return { ...base, motivos: ["PAGADOR_NAO_CADASTRADO"] };
    }
    if (!despesasLigadas) return { ...base, motivos: ["CRIACAO_DE_DESPESAS_DESLIGADA"] };
    if (proposta.tipo !== "DESPESA_PAGA" || !proposta.evidencia) return { ...base, motivos: ["SEM_COMPROVANTE"] };
    if (proposta.competenciaPendente || !proposta.comando?.entrada?.competencia) return { ...base, motivos: ["COMPETENCIA_PENDENTE"] };
    const comprovante = comprovanteDa(proposta);
    const decisao = decidirAutonomia({ politicas: await politicasDe(escopo.organizacaoId), operacao: OPERACAO.DESPESA_DOCUMENTAL, organizacaoId: escopo.organizacaoId,
      unidadeId: escopo.unidadeId, valorCentavos: proposta.valorCentavos, hoje: hoje(), conciliacao: { situacao: "AGUARDANDO_EXTRATO" }, comprovante,
      acumuladoCentavos: await acumuladoDocumental(escopo, proposta) });
    await a.propostas.anotar(escopo, proposta.id, { autonomiaDocumental: decisao, comprovante });
    // 25/11: juros/multa comprovados no documento — o ENCARGO tem a sua política (JUROS_DOCUMENTAL) e exige `registrar_juros`.
    const encargos = proposta.comando?.encargos ?? null;
    const doEncargo = encargos ? decidirAutonomia({ politicas: await politicasDe(escopo.organizacaoId), operacao: OPERACAO.JUROS_DOCUMENTAL, organizacaoId: escopo.organizacaoId,
      unidadeId: escopo.unidadeId, valorCentavos: encargos.encargoCentavos, hoje: hoje(), conciliacao: { situacao: "AGUARDANDO_EXTRATO" }, comprovante }) : null;
    if (doEncargo) await a.propostas.anotar(escopo, proposta.id, { autonomiaJuros: doEncargo });
    const motivos0 = [...new Set([...decisao.motivos, ...(doEncargo?.motivos ?? [])])];
    const r0 = { ...base, nivel: decisao.nivel, nivelDocumental: decisao.nivel, motivos: motivos0, motivosDocumentais: motivos0, comprovante: comprovante?.situacao ?? null };
    const nivelAceito = emprestimo ? [NIVEL.APLICAR_AUTOMATICO, NIVEL.APLICAR_COM_CONFIRMACAO].includes(decisao.nivel) : decisao.nivel === NIVEL.APLICAR_AUTOMATICO;
    if (!nivelAceito || (doEncargo && doEncargo.nivel !== NIVEL.APLICAR_AUTOMATICO)) return r0;
    if (!operacional) return { ...r0, motivosDocumentais: [...motivos0, "SEM_IDENTIDADE_OPERACIONAL"] };
    const operacaoFinanceira = emprestimo ? "registrarPagamentoDeEmprestimoPorComprovante" : encargos ? "registrarDespesaPagaComEncargo" : "registrarDespesaPagaPorComprovante";
    if (!(await operacional.pode(operacaoFinanceira, escopo))) return { ...r0, motivosDocumentais: [...motivos0, "SEM_CONCESSAO_OPERACIONAL"] };
    const nivelEfetivo = emprestimo ? decisao.nivel : NIVEL.APLICAR_AUTOMATICO;
    const { reserva, repetida } = await reservar(OPERACAO.DESPESA_DOCUMENTAL, proposta, escopo, nivelEfetivo, decisao.politicaId, operacional);
    if (repetida) return { ...r0, ...(repetida.ok ? { situacao: "PAGO_POR_COMPROVANTE", resultado: repetida.operacao?.resultado } : { motivo: repetida.motivo }) };
    const tomada = await a.propostas.transicionar(escopo, proposta.id, "AGUARDANDO_REVISAO", "APLICANDO");
    if (!tomada) { await a.operacoes.falhar(reserva.id, "PROPOSTA_JA_DECIDIDA"); return { ...r0, motivo: "PROPOSTA_JA_DECIDIDA" }; }
    try {
      const resultado = { ...(await registrarDespesaPaga({ proposta, escopo, nivel: nivelEfetivo, executor: operacional, operacaoFinanceira })), ...(emprestimo ? { confirmadoPor } : {}) };
      const { obrigacaoId } = resultado;
      await a.propostas.transicionar(escopo, proposta.id, "APLICANDO", "APLICADA", resultado);
      await descartarArquivo(proposta, escopo);
      const operacao = await a.operacoes.concluir(reserva.id, resultado);
      await a.auditoria.registrar({ acao: "OPERACAO_EXECUTADA", atorTipo: "SISTEMA", atorRef: operacional.identidade, alvo: proposta.id,
        dados: { operacao: OPERACAO.DESPESA_DOCUMENTAL, nivel: nivelEfetivo, politicaId: decisao.politicaId, valorCentavos: proposta.valorCentavos, obrigacaoId, movimentacaoId: null, conciliacao: "PENDENTE",
          ...(emprestimo ? { categoria: CATEGORIA_EMPRESTIMO, confirmadoPor, composicao: proposta.comando.composicaoEmprestimo.fonte } : {}) } });
      return { ...r0, situacao: "PAGO_POR_COMPROVANTE", resultado, operacao };
    } catch (erro) {
      const codigo = erro?.codigo ?? (erro instanceof ErroTransitorio ? "FINANCEIRO_INDISPONIVEL" : "FALHA_NA_EXECUCAO");
      await a.propostas.transicionar(escopo, proposta.id, "APLICANDO", "AGUARDANDO_REVISAO");
      await a.operacoes.falhar(reserva.id, codigo);
      await a.auditoria.registrar({ acao: "OPERACAO_FALHOU", atorTipo: "SISTEMA", atorRef: operacional.identidade, alvo: proposta.id, dados: { operacao: OPERACAO.DESPESA_DOCUMENTAL, codigo, detalhes: erro?.detalhes ?? null } });
      registrar({ tipo: "MOVA_OPERACAO_FALHOU", codigo });
      return { ...r0, motivo: codigo, motivosDocumentais: [...decisao.motivos, codigo] };
    }
  }

  /**
   * 23/11 — PAGAMENTO COM JUROS/MULTA confirmados pela pessoa (proposta BAIXA com `comando.juros`): anexa o comprovante e registra, numa
   * só transação do Financeiro, o encargo (ajuste de juros e multas) e o pagamento por comprovante do TOTAL (conciliação pendente).
   * Exige as duas chaves, as DUAS políticas automáticas (JUROS_DOCUMENTAL: limite = encargo máximo; BAIXA_DOCUMENTAL: limite do
   * pagamento) e a identidade operacional com `registrar_juros`. Nunca cria segunda conta, saída ou segundo pagamento.
   */
  async function aposJuros(proposta, escopo) {
    const base = { situacao: "PROPOSTA", nivel: NIVEL.SOMENTE_PROPOR, motivos: [] };
    const u = await unidadeConfirmada(proposta);
    if (!u.ok) return { ...base, motivos: [u.motivo] };
    if (!jurosLigados) return { ...base, motivos: ["REGISTRO_DE_JUROS_DESLIGADO"] };
    const juros = proposta.comando?.juros;
    const e = proposta.comando?.entrada;
    if (proposta.tipo !== "BAIXA_DE_OBRIGACAO" || !proposta.evidencia || !(juros?.valorCentavos > 0) || !e?.obrigacaoId) return { ...base, motivos: ["SEM_COMPROVANTE_OU_ENCARGO"] };
    if (await baixaDeEmprestimo(proposta, escopo)) return { ...base, motivos: [BAIXA_DE_EMPRESTIMO] };
    const comprovante = comprovanteDa(proposta);
    const politicas = await politicasDe(escopo.organizacaoId);
    const comum = { politicas, organizacaoId: escopo.organizacaoId, unidadeId: escopo.unidadeId, hoje: hoje(), conciliacao: { situacao: "AGUARDANDO_EXTRATO" }, comprovante };
    const doEncargo = decidirAutonomia({ ...comum, operacao: OPERACAO.JUROS_DOCUMENTAL, valorCentavos: juros.valorCentavos });
    const doPagamento = decidirAutonomia({ ...comum, operacao: OPERACAO.BAIXA_DOCUMENTAL, valorCentavos: proposta.valorCentavos, acumuladoCentavos: await acumuladoDocumental(escopo, proposta) });
    await a.propostas.anotar(escopo, proposta.id, { autonomiaDocumental: doPagamento, autonomiaJuros: doEncargo, comprovante });
    const motivos = [...new Set([...doEncargo.motivos, ...doPagamento.motivos])];
    const r0 = { ...base, nivel: doEncargo.nivel, nivelDocumental: doPagamento.nivel, motivos, motivosDocumentais: motivos, comprovante: comprovante?.situacao ?? null };
    if (doEncargo.nivel !== NIVEL.APLICAR_AUTOMATICO || doPagamento.nivel !== NIVEL.APLICAR_AUTOMATICO) return r0;
    if (!operacional) return { ...r0, motivosDocumentais: [...motivos, "SEM_IDENTIDADE_OPERACIONAL"] };
    for (const op of ["registrarPagamentoComEncargo"]) {
      if (!(await operacional.pode(op, escopo))) return { ...r0, motivosDocumentais: [...motivos, "SEM_CONCESSAO_OPERACIONAL"] };
    }
    const { reserva, repetida } = await reservar(OPERACAO.JUROS_DOCUMENTAL, proposta, escopo, NIVEL.APLICAR_AUTOMATICO, doEncargo.politicaId, operacional);
    if (repetida) return { ...r0, ...(repetida.ok ? { situacao: "PAGO_POR_COMPROVANTE", resultado: repetida.operacao?.resultado } : { motivo: repetida.motivo }) };
    const tomada = await a.propostas.transicionar(escopo, proposta.id, "AGUARDANDO_REVISAO", "APLICANDO");
    if (!tomada) { await a.operacoes.falhar(reserva.id, "PROPOSTA_JA_DECIDIDA"); return { ...r0, motivo: "PROPOSTA_JA_DECIDIDA" }; }
    try {
      const r = await operacional.chamar("registrarPagamentoComEncargo", escopo, {
        obrigacaoId: e.obrigacaoId, valorCentavos: proposta.valorCentavos, encargoCentavos: juros.valorCentavos, tipoEncargo: juros.tipoEncargo ?? "JUROS", dataPagamento: e.dataEfetiva,
        comprovanteSemArquivo: await dadosDoComprovante(proposta), idTransacao: proposta.leitura?.idTransacao ?? null,
        justificativa: (juros.confirmadoPor === "COMPROVANTE" ? `Pago por comprovante pelo MOVA com encargos discriminados no comprovante (juros ${juros.jurosCentavos ?? 0} e multa ${juros.multaCentavos ?? 0} centavos; política de autonomia); conciliação com o extrato pendente.` : `Pago por comprovante pelo MOVA com juros/multa confirmados pelo remetente (política de autonomia); conciliação com o extrato pendente.`), confirmar: true,
      });
      const resultado = { obrigacaoId: e.obrigacaoId, movimentacaoId: null, documentoId: null, comprovanteArquivado: false, liquidacaoIds: [r.liquidacao.id], repetidoNoFinanceiro: Boolean(r.repetido),
        favorecido: proposta.leitura?.favorecido ?? null, parcial: false, dataPagamento: e.dataEfetiva, saldoDepoisCentavos: r.titulo?.saldoCentavos ?? null,
        situacaoPagamento: "PAGO_POR_COMPROVANTE", conciliacao: "CONCILIACAO_PENDENTE", encargoCentavos: juros.valorCentavos, principalCentavos: proposta.valorCentavos - juros.valorCentavos };
      await a.propostas.transicionar(escopo, proposta.id, "APLICANDO", "APLICADA", resultado);
      await descartarArquivo(proposta, escopo);
      const operacao = await a.operacoes.concluir(reserva.id, resultado);
      await a.auditoria.registrar({ acao: "OPERACAO_EXECUTADA", atorTipo: "SISTEMA", atorRef: operacional.identidade, alvo: proposta.id,
        dados: { operacao: OPERACAO.JUROS_DOCUMENTAL, nivel: NIVEL.APLICAR_AUTOMATICO, politicaId: doEncargo.politicaId, valorCentavos: proposta.valorCentavos, encargoCentavos: juros.valorCentavos, obrigacaoId: e.obrigacaoId, movimentacaoId: null, conciliacao: "PENDENTE" } });
      return { ...r0, situacao: "PAGO_POR_COMPROVANTE", resultado, operacao };
    } catch (erro) {
      const codigo = erro?.codigo ?? (erro instanceof ErroTransitorio ? "FINANCEIRO_INDISPONIVEL" : "FALHA_NA_EXECUCAO");
      await a.propostas.transicionar(escopo, proposta.id, "APLICANDO", "AGUARDANDO_REVISAO");
      await a.operacoes.falhar(reserva.id, codigo);
      await a.auditoria.registrar({ acao: "OPERACAO_FALHOU", atorTipo: "SISTEMA", atorRef: operacional.identidade, alvo: proposta.id, dados: { operacao: OPERACAO.JUROS_DOCUMENTAL, codigo, detalhes: erro?.detalhes ?? null } });
      registrar({ tipo: "MOVA_OPERACAO_FALHOU", codigo });
      return { ...r0, motivo: codigo, motivosDocumentais: [...motivos, codigo] };
    }
  }

  /**
   * Execução 17 — o extrato chegou: cada pagamento POR COMPROVANTE ainda pendente com UMA saída candidata (mesmo valor, data
   * na tolerância) é CONCILIADO com a mesma baixa, se a política BAIXA_POR_EXTRATO for automática e a identidade operacional
   * tiver a concessão. Ambíguo ou sem extrato: fica na Central para o financeiro. Nunca cria segunda baixa ou saída.
   */
  async function conciliarPendentes(escopo) {
    if (!pagamentoPorComprovante) return [];
    const r = await porta.ler("consultarPagamentosPorComprovanteAConciliar", lendo(escopo), {});
    const resultados = [];
    for (const item of r.itens ?? []) {
      if (item.situacao !== "CANDIDATA_UNICA") { resultados.push({ liquidacaoId: item.liquidacaoId, situacao: item.situacao }); continue; }
      const decisao = decidirAutonomia({ politicas: await politicasDe(escopo.organizacaoId), operacao: OPERACAO.BAIXA_POR_EXTRATO, organizacaoId: escopo.organizacaoId,
        unidadeId: escopo.unidadeId, valorCentavos: item.valorCentavos, hoje: hoje(), conciliacao: { situacao: "CONFERIDA" } });
      const [saida] = item.candidatas;
      if (decisao.nivel !== NIVEL.APLICAR_AUTOMATICO || !operacional || !(await operacional.pode("conciliarPagamentoPorComprovante", escopo))) {
        resultados.push({ liquidacaoId: item.liquidacaoId, situacao: "CONCILIACAO_A_CONFIRMAR", movimentacaoId: saida.movimentacaoId, motivos: decisao.motivos });
        continue;
      }
      try {
        const k = await operacional.chamar("conciliarPagamentoPorComprovante", escopo, { liquidacaoId: item.liquidacaoId, movimentacaoId: saida.movimentacaoId, versaoMovimentacao: saida.versao,
          justificativa: `Conciliado pelo MOVA: saída do extrato de ${saida.data} com o pagamento registrado por comprovante (política de autonomia).`, confirmar: true });
        await a.auditoria.registrar({ acao: "CONCILIACAO_EXECUTADA", atorTipo: "SISTEMA", atorRef: operacional.identidade, alvo: item.liquidacaoId,
          dados: { operacao: "CONCILIAR_PAGAMENTO_POR_COMPROVANTE", politicaId: decisao.politicaId, valorCentavos: item.valorCentavos, movimentacaoId: saida.movimentacaoId, repetida: Boolean(k.repetido) } });
        resultados.push({ liquidacaoId: item.liquidacaoId, situacao: "CONCILIADO_COM_EXTRATO", movimentacaoId: saida.movimentacaoId });
      } catch (erro) {
        registrar({ tipo: "MOVA_CONCILIACAO_FALHOU", codigo: erro?.codigo ?? "FALHA" });
        resultados.push({ liquidacaoId: item.liquidacaoId, situacao: "FALHOU", motivo: erro?.codigo ?? "FALHA" });
      }
    }
    return resultados;
  }

  /** Executa UMA operação de escrita da proposta com reserva idempotente, trava da proposta e auditoria (padrão das demais). */
  async function executarComReserva({ operacao, proposta, escopo, politicaId, passos, nivel, dadosDaAuditoria = null }) {
    // MOVA 3.0 (auditoria 06/12): o nível gravado em `operacao_executada` e na auditoria é SEMPRE o efetivamente decidido por quem
    // chama. Sem padrão implícito: antes, `nivel` omitido virava APLICAR_AUTOMATICO e uma operação confirmada por pessoa
    // (intercompany, conta relatada) ficava registrada como automática. Nível ausente ou que não executa é erro de programação.
    if (nivel !== NIVEL.APLICAR_AUTOMATICO && nivel !== NIVEL.APLICAR_COM_CONFIRMACAO) throw new Error(`executarComReserva: nível de autonomia ausente ou inválido (${String(nivel)}) para ${operacao}`);
    const { reserva, repetida } = await reservar(operacao, proposta, escopo, nivel, politicaId, operacional);
    if (repetida) return repetida.ok ? { ok: true, repetida: true, resultado: repetida.operacao?.resultado } : { ok: false, motivo: repetida.motivo };
    const tomada = await a.propostas.transicionar(escopo, proposta.id, "AGUARDANDO_REVISAO", "APLICANDO");
    if (!tomada) { await a.operacoes.falhar(reserva.id, "PROPOSTA_JA_DECIDIDA"); return { ok: false, motivo: "PROPOSTA_JA_DECIDIDA" }; }
    try {
      const resultado = await passos();
      await a.propostas.transicionar(escopo, proposta.id, "APLICANDO", "APLICADA", resultado);
      const op = await a.operacoes.concluir(reserva.id, resultado);
      await a.auditoria.registrar({ acao: "OPERACAO_EXECUTADA", atorTipo: "SISTEMA", atorRef: operacional.identidade, alvo: proposta.id,
        dados: { operacao, nivel, politicaId, valorCentavos: proposta.valorCentavos, obrigacaoId: resultado.obrigacaoId ?? null, movimentacaoId: null, ...(dadosDaAuditoria ? dadosDaAuditoria(resultado) : {}) } });
      return { ok: true, resultado, operacao: op };
    } catch (erro) {
      const codigo = erro?.codigo ?? (erro instanceof ErroTransitorio ? "FINANCEIRO_INDISPONIVEL" : "FALHA_NA_EXECUCAO");
      await a.propostas.transicionar(escopo, proposta.id, "APLICANDO", "AGUARDANDO_REVISAO");
      await a.operacoes.falhar(reserva.id, codigo);
      await a.auditoria.registrar({ acao: "OPERACAO_FALHOU", atorTipo: "SISTEMA", atorRef: operacional.identidade, alvo: proposta.id, dados: { operacao, codigo, detalhes: erro?.detalhes ?? null } });
      registrar({ tipo: "MOVA_OPERACAO_FALHOU", codigo });
      return { ok: false, motivo: codigo, detalhes: erro?.detalhes ?? null };
    }
  }

  /**
   * 28/11 (0036) — CORREÇÃO CADASTRAL de conta a pagar confirmada no WhatsApp (fornecedor, vencimento, descrição, observação, forma de
   * pagamento). Sem política nem limite monetário (só informação cadastral), mas SEMPRE com a confirmação de um FINANCEIRO da unidade
   * (`confirmadoPor`), a chave MOVA_OPERACAO_CORRIGIR_CONTAS e a ação estreita `corrigir_conta_a_pagar` na concessão. Uma execução
   * por proposta (reserva); o Financeiro revalida a conta NA HORA (aberta, sem pagamento, período editável, versão vista no resumo).
   * Depois de gravar, CONFERE pela leitura oficial que cada parcela alterada tem o valor novo (`conferido`).
   */
  async function aposCorrecaoDeConta(proposta, escopo, { confirmadoPor = null } = {}) {
    const base = { situacao: "PROPOSTA", nivel: NIVEL.APLICAR_COM_CONFIRMACAO, motivos: [] };
    const cmd = proposta.comando;
    const op = cmd?.operacao;
    if (proposta.tipo !== "CORRECAO_DE_CONTA" || !OPERACOES_DE_CONTA.includes(op) || !cmd.entrada?.obrigacaoId) return { ...base, motivos: ["PROPOSTA_INCOMPATIVEL"] };
    // fase 1 (cadastral) com a chave de correção; fase 2 (categoria, valor, competência, cancelamento) com a chave PRÓPRIA
    if (op === "corrigirContaAPagar" ? !corrigirContas : !operarContas) return { ...base, motivos: [op === "corrigirContaAPagar" ? "CORRECAO_DE_CONTAS_DESLIGADA" : "OPERACOES_DE_CONTAS_DESLIGADAS"] };
    if (!confirmadoPor) return { ...base, motivos: ["SEM_CONFIRMACAO"] };
    if (!operacional) return { ...base, motivos: ["SEM_IDENTIDADE_OPERACIONAL"] };
    if (!(await operacional.pode(op, escopo))) return { ...base, motivos: ["SEM_CONCESSAO_OPERACIONAL"] };
    if (op !== "corrigirContaAPagar") return operarConta(proposta, escopo, { confirmadoPor, base });
    const m = cmd.entrada.mudancas;
    const r = await executarComReserva({ operacao: OPERACAO_CORRECAO_DE_CONTA, proposta, escopo, politicaId: null, nivel: NIVEL.APLICAR_COM_CONFIRMACAO,
      dadosDaAuditoria: (x) => ({ campo: cmd.campo, abrangencia: cmd.entrada.abrangencia, obrigacaoIds: x.obrigacaoIds, antes: cmd.antes ?? null, depois: cmd.depois ?? null, confirmadoPor, conferido: x.conferido }),
      passos: async () => {
        const x = await operacional.chamar("corrigirContaAPagar", escopo, cmd.entrada);
        const ids = (x.obrigacoes ?? []).map((o) => o.id);
        // conferência pela leitura OFICIAL (o que o Dashboard mostra), parcela por parcela
        const confere = (t) => (!m.vencimento || t.vencimento === m.vencimento) && (!m.descricao || t.descricao === m.descricao)
          && (m.observacao === undefined || (t.observacao ?? null) === m.observacao) && (m.formaPagamento === undefined || (t.formaPagamentoInformada ?? null) === m.formaPagamento)
          && (!m.contraparteId || t.fornecedor?.id === m.contraparteId) && (!m.contraparteNova || String(t.fornecedor?.nome ?? "").trim().toLowerCase() === m.contraparteNova.nome.trim().toLowerCase());
        let conferido = true;
        for (const id of ids) { const d = await porta.ler("detalharContaAPagar", lendo(escopo), { id }); if (!confere(d.titulo)) conferido = false; }
        return { obrigacaoId: cmd.entrada.obrigacaoId, obrigacaoIds: ids, alteradas: ids.length, semMudanca: x.semMudanca === true, lancamentoAlterado: Boolean(x.lancamento),
          conferido, campo: cmd.campo, abrangencia: cmd.entrada.abrangencia, confirmadoPor };
      } });
    if (r.ok) return { ...base, situacao: "CORRIGIDA", repetida: r.repetida === true, resultado: r.resultado };
    return { ...base, motivos: [r.motivo], motivo: r.motivo, detalhes: r.detalhes ?? null };
  }

  /**
   * 28/11 (0037) — FASE 2: reclassificar a compra, ajustar o valor de uma parcela, mudar a competência da compra, cancelar parcela ou
   * compra. Mesma trilha da correção (reserva única, identidade estreita, conta revalidada NA HORA pelo núcleo) e conferência pela
   * leitura oficial depois de gravar: categoria do lançamento, valor da parcela, competência de lançamento e parcelas, situação.
   */
  async function operarConta(proposta, escopo, { confirmadoPor, base }) {
    const cmd = proposta.comando;
    const e = cmd.entrada;
    const r = await executarComReserva({ operacao: OPERACAO_CORRECAO_DE_CONTA, proposta, escopo, politicaId: null, nivel: NIVEL.APLICAR_COM_CONFIRMACAO,
      dadosDaAuditoria: (x) => ({ campo: cmd.campo, operacaoDaConta: cmd.operacao, abrangencia: e.abrangencia ?? null, obrigacaoIds: x.obrigacaoIds, antes: cmd.antes ?? null, depois: cmd.depois ?? null, confirmadoPor, conferido: x.conferido }),
      passos: async () => {
        const x = await operacional.chamar(cmd.operacao, escopo, e);
        const ids = cmd.operacao === "ajustarValorDeContaAPagar" ? [e.obrigacaoId] : (x.obrigacoes ?? []).map((o) => o.id);
        const det = await porta.ler("detalharContaAPagar", lendo(escopo), { id: e.obrigacaoId });
        const doGrupo = new Map((det.parcelas ?? []).map((t) => [t.id, t]));
        let conferido;
        if (cmd.operacao === "reclassificarContaAPagar") conferido = x.repetido === true || det.lancamento?.categoria === e.categoria;
        else if (cmd.operacao === "ajustarValorDeContaAPagar") conferido = x.semMudanca === true || (det.titulo.valorOriginalCentavos + det.titulo.ajustesCentavos === e.valorCorretoCentavos);
        else if (cmd.operacao === "moverCompetenciaDeContaAPagar") conferido = det.lancamento?.competencia === e.competencia && (det.parcelas ?? []).every((t) => t.competencia === e.competencia);
        else conferido = ids.length > 0 && ids.every((id) => doGrupo.get(id)?.situacao === "CANCELADO") && (e.abrangencia !== "GRUPO" || det.lancamento?.situacao === "CANCELADO");
        return { obrigacaoId: e.obrigacaoId, obrigacaoIds: ids, alteradas: ids.length, semMudanca: x.semMudanca === true || x.repetido === true, conferido, campo: cmd.campo, abrangencia: e.abrangencia ?? null, confirmadoPor };
      } });
    if (r.ok) return { ...base, situacao: "CORRIGIDA", repetida: r.repetida === true, resultado: r.resultado };
    return { ...base, motivos: [r.motivo], motivo: r.motivo, detalhes: r.detalhes ?? null };
  }

  /** 28/11 — confere o arquivo da proposta (boleto/nota) pelo hash, SEM guardá-lo no Financeiro. Nada é escrito aqui. */
  async function conferirDocumentoDaProposta(proposta) {
    const ev = proposta.evidencia;
    if (!ev?.referencia || !ev?.sha256) return { ok: false, motivo: "SEM_DOCUMENTO" };
    let bytes = null;
    try { bytes = await obterEvidencia(ev.referencia); } catch { bytes = null; }
    if (!bytes) return { ok: false, motivo: "SEM_EVIDENCIA_DO_DOCUMENTO" };
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (hash !== ev.sha256) return { ok: false, motivo: "DOCUMENTO_NAO_CONFERE" };
    const tipo = proposta.leitura?.tipoDocumento === "NOTA_FISCAL" ? "NOTA_FISCAL" : "BOLETO";
    return { ok: true, ficha: { tipo, sha256: hash, tipoMime: ev.mime ?? null, tamanhoBytes: bytes.length, identificador: proposta.leitura?.identificadorDocumento ?? null, guardadoNoFinanceiro: false } };
  }

  /** Anexa o documento da proposta (boleto/nota) ao cofre do Financeiro, ligado à conta a pagar (idempotente pelo conteúdo). */
  async function anexarDocumento({ proposta, escopo, obrigacaoId, executor = operacional }) {
    const bytes = proposta.evidencia?.referencia ? await obterEvidencia(proposta.evidencia.referencia) : null;
    if (!bytes) throw new ErroDeExecucao("SEM_EVIDENCIA_DO_DOCUMENTO");
    const mime = proposta.evidencia.mime;
    // 01/12 (Frente A): documento ÍNTEGRO — o arquivo guardado tem de ter o hash lido na recepção; senão nada é anexado
    if (proposta.evidencia.sha256 && createHash("sha256").update(bytes).digest("hex") !== proposta.evidencia.sha256) throw new ErroDeExecucao("DOCUMENTO_NAO_CONFERE");
    const tipo = proposta.leitura?.tipoDocumento === "NOTA_FISCAL" ? "NOTA_FISCAL" : proposta.leitura?.tipoDocumento === "COMPROVANTE_PAGAMENTO" ? "COMPROVANTE" : "BOLETO";
    return executor.chamar("enviarEvidencia", escopo, {
      arquivo: { conteudo: bytes, nome: `${tipo === "NOTA_FISCAL" ? "nota" : tipo === "COMPROVANTE" ? "comprovante" : "boleto"}-mova-${curto(proposta.id)}.${EXTENSAO[mime] ?? "bin"}`, tipoMime: mime }, tipo,
      descricao: `${tipo === "NOTA_FISCAL" ? "Nota fiscal" : tipo === "COMPROVANTE" ? "Comprovante" : "Boleto"} recebido pelo MOVA (proposta ${curto(proposta.id)})`, competencia: proposta.datas?.competencia ?? null,
      vinculo: { registroTipo: "OBRIGACAO", registroId: obrigacaoId },
    });
  }

  /**
   * 24/11 — CONTA A PAGAR NOVA a partir de BOLETO/NOTA (proposta NOVA_OBRIGACAO com arquivo). Com a chave MOVA_OPERACAO_CRIAR_CONTAS,
   * a política CONTA_A_PAGAR automática da unidade e a identidade operacional com `registrar_obrigacao` + `enviar_documento`:
   * registra a conta pelo serviço oficial (uma parcela, fonte MOVA:<proposta> — idempotente) e anexa o documento. A conta fica
   * EM ABERTO (aparece no Contas a Pagar e no calendário oficial); nenhuma baixa sem comprovante de pagamento.
   * Fica como PROPOSTA (encaminhada à Central) quando falta fornecedor, categoria definida, competência, vencimento ou documento.
   */
  // 28/11: política CONTA_A_PAGAR "com confirmação" ⇒ sem `confirmadoPor` devolve AGUARDANDO_CONFIRMACAO (o motor pergunta no WhatsApp);
  // com o "sim" de quem é FINANCEIRO na unidade (conferido pelo motor), registra no nível APLICAR_COM_CONFIRMACAO, com quem confirmou.
  async function aposContaNova(proposta, escopo, { confirmadoPor = null } = {}) {
    const base = { situacao: "PROPOSTA", nivel: NIVEL.SOMENTE_PROPOR, motivos: [] };
    const u = await unidadeConfirmada(proposta);
    if (!u.ok) return { ...base, motivos: [u.motivo] };
    if (!contasLigadas) return { ...base, motivos: ["CRIACAO_DE_CONTAS_DESLIGADA"] };
    if (proposta.tipo !== "NOVA_OBRIGACAO" || !proposta.evidencia) return { ...base, motivos: ["SEM_DOCUMENTO"] };
    const e = proposta.comando?.entrada;
    const faltas = [
      ...(proposta.competenciaPendente || !e?.competencia ? ["COMPETENCIA_PENDENTE"] : []),
      ...(!proposta.leitura?.favorecido ? ["FORNECEDOR_NAO_IDENTIFICADO"] : []),
      ...(proposta.categoriaDefinida !== true ? ["CATEGORIA_A_CLASSIFICAR"] : []),
      ...(!e?.vencimento ? ["VENCIMENTO_AUSENTE"] : []),
    ];
    if (faltas.length) return { ...base, motivos: faltas };
    const decisao = decidirAutonomia({ politicas: await politicasDe(escopo.organizacaoId), operacao: OPERACAO.CONTA_A_PAGAR, organizacaoId: escopo.organizacaoId,
      unidadeId: escopo.unidadeId, valorCentavos: proposta.valorCentavos, hoje: hoje() });
    await a.propostas.anotar(escopo, proposta.id, { autonomia: decisao });
    const r0 = { ...base, nivel: decisao.nivel, motivos: decisao.motivos };
    const comConfirmacao = decisao.nivel === NIVEL.APLICAR_COM_CONFIRMACAO;
    if (decisao.nivel !== NIVEL.APLICAR_AUTOMATICO && !comConfirmacao) return r0;
    if (!operacional) return { ...r0, motivos: [...decisao.motivos, "SEM_IDENTIDADE_OPERACIONAL"] };
    for (const op of ["registrarObrigacaoDocumental", "enviarEvidencia"]) if (!(await operacional.pode(op, escopo))) return { ...r0, motivos: [...decisao.motivos, "SEM_CONCESSAO_OPERACIONAL"] };
    if (comConfirmacao && !confirmadoPor) return { ...r0, situacao: "AGUARDANDO_CONFIRMACAO" };
    // 28/11 (produção): o núcleo operacional do MOVA não tem cofre de arquivos — anexar a nota DEPOIS de criar a conta falhava
    // (FV2_COFRE_INDISPONIVEL) e deixava a conta criada com a operação "falhou". Agora segue o padrão da despesa paga: o arquivo é
    // CONFERIDO pelo hash ANTES de qualquer escrita e a conta nasce num passo só, com o número do documento; o arquivo fica no MOVA
    // (impressão digital na proposta e no resultado), não é guardado no Financeiro.
    const documento = await conferirDocumentoDaProposta(proposta);
    if (!documento.ok) return { ...r0, motivos: [...decisao.motivos, documento.motivo] };
    const nivel = comConfirmacao ? NIVEL.APLICAR_COM_CONFIRMACAO : NIVEL.APLICAR_AUTOMATICO;
    const r = await executarComReserva({ operacao: OPERACAO.CONTA_A_PAGAR, proposta, escopo, politicaId: decisao.politicaId, nivel, passos: async () => {
      const ob = await operacional.chamar("registrarObrigacaoDocumental", escopo, { ...e, fonte: { sistema: "MANUAL", idExterno: `MOVA:${proposta.id}` } });
      const obrigacao = ob.obrigacoes[0];
      return { obrigacaoId: obrigacao.id, documentoId: null, documento: documento.ficha, contaCriada: !ob.repetido, lancamentoId: ob.lancamento?.id ?? null, categoria: e.categoria ?? null,
        vencimento: e.vencimento, competencia: e.competencia, favorecido: proposta.leitura?.favorecido ?? null, situacaoConta: "ABERTA", ...(comConfirmacao ? { confirmadoPor } : {}) };
    } });
    return r.ok ? { ...r0, situacao: "CONTA_REGISTRADA", resultado: r.resultado } : { ...r0, motivos: [...decisao.motivos, r.motivo], motivo: r.motivo };
  }

  /**
   * 26/11 — CONTA A PAGAR RELATADA POR TEXTO (proposta CONTA_RELATADA, já CONFIRMADA pela pessoa no WhatsApp). Com a chave
   * MOVA_OPERACAO_CRIAR_CONTAS, a política CONTA_A_PAGAR_RELATADA da unidade (própria: nem a de conta por documento nem a de despesa
   * paga a cobrem) e a identidade operacional com `registrar_conta_parcelada`: registra a conta EM ABERTO, com as parcelas ditas,
   * pelo serviço oficial (fonte MOVA:<proposta> — idempotente). Nunca registra como paga. Sem algum requisito, fica a PROPOSTA.
   */
  /** 27/11 (0035): a identidade operacional pode registrar empréstimo (conta a pagar ou pagamento) nesta unidade? */
  async function podeRegistrarEmprestimo(escopo, tipo) {
    return Boolean(operacional) && (await operacional.pode(tipo === "PAGAMENTO" ? "registrarPagamentoDeEmprestimoPorComprovante" : "registrarContaParceladaDeEmprestimo", escopo));
  }

  async function aposContaRelatada(proposta, escopo) {
    const base = { situacao: "PROPOSTA", nivel: NIVEL.SOMENTE_PROPOR, motivos: [] };
    const u = await unidadeConfirmada(proposta);
    if (!u.ok) return { ...base, motivos: [u.motivo] };
    if (!contasLigadas) return { ...base, motivos: ["CRIACAO_DE_CONTAS_DESLIGADA"] };
    const e = proposta.comando?.entrada;
    if (proposta.tipo !== "CONTA_RELATADA" || proposta.comando?.operacao !== "registrarContaParcelada" || !Array.isArray(e?.parcelas)) return { ...base, motivos: ["PROPOSTA_INCOMPATIVEL"] };
    const faltas = [...(!e.competencia ? ["COMPETENCIA_PENDENTE"] : []), ...(proposta.categoriaDefinida !== true ? ["CATEGORIA_A_CLASSIFICAR"] : [])];
    if (faltas.length) return { ...base, motivos: faltas };
    // 27/11: conta ÚNICA ⇒ CONTA_A_PAGAR_RELATADA; 2+ parcelas ⇒ CONTA_PARCELADA_RELATADA. O valor avaliado é o TOTAL da compra.
    const operacao = e.parcelas.length > 1 ? OPERACAO.CONTA_PARCELADA_RELATADA : OPERACAO.CONTA_A_PAGAR_RELATADA;
    const decisao = decidirAutonomia({ politicas: await politicasDe(escopo.organizacaoId), operacao, organizacaoId: escopo.organizacaoId,
      unidadeId: escopo.unidadeId, valorCentavos: proposta.valorCentavos, hoje: hoje() });
    await a.propostas.anotar(escopo, proposta.id, { autonomia: decisao });
    const r0 = { ...base, nivel: decisao.nivel, motivos: decisao.motivos };
    // A confirmação no WhatsApp já é a "confirmação de uma pessoa": APLICAR_COM_CONFIRMACAO e APLICAR_AUTOMATICO executam; sem política, só propõe.
    if (![NIVEL.APLICAR_AUTOMATICO, NIVEL.APLICAR_COM_CONFIRMACAO].includes(decisao.nivel) || !proposta.esclarecidoPor) return r0;
    if (!operacional) return { ...r0, motivos: [...decisao.motivos, "SEM_IDENTIDADE_OPERACIONAL"] };
    // 27/11 (0035): conta de EMPRÉSTIMO ainda a pagar — a mesma operação, só na categoria do principal (+ registrar_emprestimo)
    const opConta = e.categoria === CATEGORIA_EMPRESTIMO ? "registrarContaParceladaDeEmprestimo" : "registrarContaParcelada";
    if (e.categoria === CATEGORIA_EMPRESTIMO && !proposta.comando?.composicaoEmprestimo) return { ...r0, motivos: [...decisao.motivos, "EMPRESTIMO_COMPOSICAO_DESCONHECIDA"] };
    if (!(await operacional.pode(opConta, escopo))) return { ...r0, motivos: [...decisao.motivos, "SEM_CONCESSAO_OPERACIONAL"] };
    const r = await executarComReserva({ operacao, proposta, escopo, politicaId: decisao.politicaId, nivel: decisao.nivel, passos: async () => {
      const ob = await operacional.chamar(opConta, escopo, { ...e, fonte: { sistema: "MANUAL", idExterno: `MOVA:${proposta.id}` } });
      return { obrigacaoId: ob.obrigacoes[0].id, obrigacaoIds: ob.obrigacoes.map((o) => o.id), contaCriada: !ob.repetido, lancamentoId: ob.lancamento?.id ?? null,
        categoria: e.categoria, competencia: e.competencia, parcelas: e.parcelas.length, confirmadoPor: proposta.esclarecidoPor, situacaoConta: "ABERTA" };
    } });
    return r.ok ? { ...r0, situacao: "CONTA_REGISTRADA", resultado: r.resultado } : { ...r0, motivos: [...decisao.motivos, r.motivo], motivo: r.motivo };
  }

  /**
   * 27/11 (PR #236) — OPERAÇÃO ENTRE EMPRESAS confirmada no WhatsApp por quem é FINANCEIRO nas DUAS unidades. Executa sozinha só:
   *   - conta EXISTENTE da devedora (uma só candidata) — conta nova fica para a aprovação humana (exigiria registrar conta);
   *   - política OPERACAO_ENTRE_EMPRESAS em vigor nas DUAS unidades, ambas aceitando o valor (vale o MENOR limite das duas);
   *   - identidade operacional com `registrar_intercompany` nas duas (concessão gravada). Tudo numa transação; idempotente pela chave.
   */
  async function aposIntercompany(proposta, escopo) {
    const base = { situacao: "PROPOSTA", nivel: NIVEL.SOMENTE_PROPOR, motivos: [] };
    const u = await unidadeConfirmada(proposta);
    if (!u.ok) return { ...base, motivos: [u.motivo] };
    if (!contasLigadas) return { ...base, motivos: ["CRIACAO_DE_CONTAS_DESLIGADA"] };
    const cmd = proposta.comando;
    if (proposta.tipo !== "INTERCOMPANY" || cmd?.operacao !== "registrarPagamentoPorOutraEmpresa" || !cmd.devedora || !cmd.credora || !cmd.entrada) return { ...base, motivos: ["PROPOSTA_INCOMPATIVEL"] };
    if (!cmd.entrada.obrigacaoId || cmd.entrada.obrigacaoNova || cmd.escolherConta?.length) return { ...base, motivos: ["CONTA_NOVA_OU_A_ESCOLHER_EXIGE_APROVACAO_HUMANA"] };
    if (cmd.devedora.unidadeId !== escopo.unidadeId || cmd.devedora.organizacaoId !== escopo.organizacaoId) return { ...base, motivos: ["ESCOPO_DIVERGENTE"] };
    const decidir = async (e) => decidirAutonomia({ politicas: await politicasDe(e.organizacaoId), operacao: OPERACAO.OPERACAO_ENTRE_EMPRESAS, organizacaoId: e.organizacaoId,
      unidadeId: e.unidadeId, valorCentavos: proposta.valorCentavos, hoje: hoje() });
    const [dD, dC] = [await decidir(cmd.devedora), await decidir(cmd.credora)];
    const executa = (d) => [NIVEL.APLICAR_AUTOMATICO, NIVEL.APLICAR_COM_CONFIRMACAO].includes(d.nivel);
    // vale o nível MENOS permissivo das duas unidades (a que exige confirmação prevalece sobre a automática), nunca o da devedora sozinho
    const menosPermissivo = (x, y) => (NIVEIS_ORDEM.indexOf(x) <= NIVEIS_ORDEM.indexOf(y) ? x : y);
    const decisao = { nivel: executa(dD) && executa(dC) ? menosPermissivo(dD.nivel, dC.nivel) : NIVEL.SOMENTE_PROPOR, motivos: [...new Set([...dD.motivos, ...dC.motivos.map((m) => `CREDORA:${m}`)])],
      politicaId: dD.politicaId ?? null, politicaCredoraId: dC.politicaId ?? null };
    await a.propostas.anotar(escopo, proposta.id, { autonomia: decisao });
    const r0 = { ...base, nivel: decisao.nivel, motivos: decisao.motivos };
    if (!executa(dD) || !executa(dC) || !proposta.esclarecidoPor) return r0;
    if (!operacional || typeof operacional.chamarEntreEmpresas !== "function") return { ...r0, motivos: [...decisao.motivos, "SEM_IDENTIDADE_OPERACIONAL"] };
    if (!(await operacional.podeEntreEmpresas("registrarPagamentoPorOutraEmpresa", [cmd.devedora, cmd.credora]))) return { ...r0, motivos: [...decisao.motivos, "SEM_CONCESSAO_OPERACIONAL"] };
    const r = await executarComReserva({ operacao: OPERACAO.OPERACAO_ENTRE_EMPRESAS, proposta, escopo, politicaId: decisao.politicaId, nivel: decisao.nivel, passos: async () => {
      const x = await operacional.chamarEntreEmpresas("registrarPagamentoPorOutraEmpresa", [cmd.devedora, cmd.credora], cmd.entrada);
      return { obrigacaoId: x.titulo?.id ?? cmd.entrada.obrigacaoId, vinculoId: x.vinculoId, repetido: x.repetido === true, credora: cmd.credora.unidadeId,
        politicaCredoraId: decisao.politicaCredoraId, confirmadoPor: proposta.esclarecidoPor, movimentacaoId: null };
    } });
    return r.ok ? { ...r0, situacao: "ENTRE_EMPRESAS_REGISTRADA", resultado: r.resultado } : { ...r0, motivos: [...decisao.motivos, r.motivo], motivo: r.motivo };
  }

  /**
   * 24/11 — NOTA FISCAL de uma conta JÁ registrada (proposta VINCULO_DE_DOCUMENTO): só ANEXA a nota à conta (nenhum valor muda,
   * nenhuma despesa nova). Automática com a chave MOVA_OPERACAO_CRIAR_CONTAS, a política ANEXAR_DOCUMENTO e `enviar_documento`.
   */
  async function aposVinculoDeDocumento(proposta, escopo) {
    const base = { situacao: "PROPOSTA", nivel: NIVEL.SOMENTE_PROPOR, motivos: [] };
    const u = await unidadeConfirmada(proposta);
    if (!u.ok) return { ...base, motivos: [u.motivo] };
    if (!contasLigadas) return { ...base, motivos: ["CRIACAO_DE_CONTAS_DESLIGADA"] };
    const obrigacaoId = proposta.comando?.entrada?.obrigacaoId;
    if (proposta.tipo !== "VINCULO_DE_DOCUMENTO" || !proposta.evidencia || !obrigacaoId) return { ...base, motivos: ["SEM_DOCUMENTO"] };
    const decisao = decidirAutonomia({ politicas: await politicasDe(escopo.organizacaoId), operacao: OPERACAO.ANEXAR_DOCUMENTO, organizacaoId: escopo.organizacaoId,
      unidadeId: escopo.unidadeId, valorCentavos: proposta.valorCentavos, hoje: hoje() });
    await a.propostas.anotar(escopo, proposta.id, { autonomia: decisao });
    const r0 = { ...base, nivel: decisao.nivel, motivos: decisao.motivos };
    if (decisao.nivel !== NIVEL.APLICAR_AUTOMATICO) return r0;
    if (!operacional) return { ...r0, motivos: [...decisao.motivos, "SEM_IDENTIDADE_OPERACIONAL"] };
    if (!(await operacional.pode("enviarEvidencia", escopo))) return { ...r0, motivos: [...decisao.motivos, "SEM_CONCESSAO_OPERACIONAL"] };
    const r = await executarComReserva({ operacao: OPERACAO.ANEXAR_DOCUMENTO, proposta, escopo, politicaId: decisao.politicaId, nivel: decisao.nivel, passos: async () => {
      const doc = await anexarDocumento({ proposta, escopo, obrigacaoId });
      return { obrigacaoId, documentoId: doc.documento.id };
    } });
    return r.ok ? { ...r0, situacao: "DOCUMENTO_VINCULADO", resultado: r.resultado } : { ...r0, motivos: [...decisao.motivos, r.motivo], motivo: r.motivo };
  }

  /** Reconferência: propostas de baixa ainda sem extrato conferido (o extrato pode ter chegado depois do comprovante). */
  async function reconferirPendentes(escopo) {
    const pendentes = (await a.propostas.listar(escopo)).filter((p) => p.estado === "AGUARDANDO_REVISAO" && p.tipo === "BAIXA_DE_OBRIGACAO" && p.conciliacao?.situacao !== "CONFERIDA");
    const resultados = [];
    for (const p of pendentes) resultados.push({ propostaId: p.id, ...(await aposBaixa(p, escopo)) });
    return resultados;
  }

  /**
   * MOVA 3.0 · Frente B — REAVALIAÇÃO EM SIMULAÇÃO das propostas pendentes (inclui DESPESA_PAGA). SOMENTE LEITURA: não anota, não transiciona,
   * não reserva, não audita, não executa e não chama nenhuma operação do Financeiro (só `contasAPagarTodas`, leitura). Usa a política VIGENTE hoje e a
   * leitura documental atual guardada na proposta. O resultado diz o que MUDARIA e com que evidência; nada vira operação.
   */
  async function simularReavaliacao(escopo, { propostas = null } = {}) {
    const todas = await a.propostas.listar(escopo);
    const pendentes = (propostas ?? todas).filter((p) => p.estado === "AGUARDANDO_REVISAO" && ["DESPESA_PAGA", "BAIXA_DE_OBRIGACAO"].includes(p.tipo));
    const politicas = await politicasDe(escopo.organizacaoId);
    let contas = [];
    try { contas = await porta.contasAPagarTodas({ organizacaoId: escopo.organizacaoId, unidadeId: escopo.unidadeId, usuarioId: identidadeLeitura }); } catch (e) { if (!(e instanceof ErroTransitorio) && !/PERMISSAO|ESCOPO/.test(String(e?.codigo ?? ""))) throw e; }
    const resultados = [];
    // A proposta guarda só um recorte da leitura (sem a linha digitável, p.ex.); a leitura COMPLETA está no documento (sha256).
    const comLeituraCompleta = async (p) => {
      const doc = p.evidencia?.sha256 && typeof a.documentos?.leituraDe === "function" ? await a.documentos.leituraDe(p.evidencia.sha256) : null;
      const naoNulos = Object.fromEntries(Object.entries(p.leitura ?? {}).filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0)));
      return doc ? { ...p, leitura: { ...doc, ...naoNulos } } : p;
    };
    const completas = [];
    for (const p of todas) completas.push(p.estado === "AGUARDANDO_REVISAO" ? await comLeituraCompleta(p) : p);
    for (const proposta of pendentes) resultados.push(reavaliarProposta({ proposta: completas.find((c) => c.id === proposta.id) ?? proposta, hoje: hoje(), politicas, outras: completas, contas, acumuladoCentavos: await acumuladoDocumental(escopo, proposta) }));
    return Object.freeze({ simulacao: true, geradaEm: relogio().toISOString(), resultados: Object.freeze(resultados), resumo: resumirReavaliacoes(resultados) });
  }

  return Object.freeze({ simularReavaliacao, podeRegistrarEmprestimo, aposCorrecaoDeConta, corrigirContas: Boolean(corrigirContas), operarContas: Boolean(operarContas), descartarArquivo, pagamentoPorComprovante: Boolean(pagamentoPorComprovante), criarDespesas: despesasLigadas, registrarJuros: jurosLigados, conferir, liquidar, pagarPorComprovante, anexarEPagar, registrarDespesaPaga, aposBaixa, aposDespesaNova, aposJuros, aposContaNova, aposContaRelatada, aposIntercompany, aposVinculoDeDocumento, anexarDocumento, criarContas: contasLigadas, reconferirPendentes, conciliarPendentes, operacional });
}
