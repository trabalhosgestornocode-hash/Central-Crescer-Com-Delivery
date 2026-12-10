// OPERAÇÕES ENTRE EMPRESAS (intercompany) — 26/11/2026. Espelho da migração 0034.
//
// Uma empresa do grupo PAGA uma conta que é de OUTRA (ex.: a Subway Saci pagou R$ 6.495,60 à distribuidora pelo Açaí no Grau Saci).
// Pagadora e beneficiária são dimensões diferentes; os dois lados ficam ligados por UM vínculo e gravados na MESMA transação:
//   DEVEDORA (beneficiária): a conta do fornecedor é LIQUIDADA "paga por outra empresa" (liquidação sem saída bancária nesta
//     empresa) — se a conta não existia, ela é criada antes, na mesma transação (despesa reconhecida UMA vez) — e nasce o PASSIVO
//     com a credora;
//   CREDORA (pagadora): nasce o ATIVO (a receber da devedora). A saída real é a do EXTRATO, só LIGADA quando já foi importada
//     (nunca criada aqui): não é despesa operacional da credora e não duplica a saída.
// REEMBOLSO (parcial ou integral) liquida os DOIS lados; não é receita nem despesa (nenhum lançamento). Sem compensação automática.
// Vencimento do reembolso é opcional (nunca inventado). Permissão: `registrar_intercompany` NAS DUAS empresas (cada lado confere a
// concessão gravada no seu escopo); criar a conta que faltava exige também `registrar_obrigacao` (ou `registrar`) na devedora.
import { CODIGO, falhar } from "../dominio/erros.js";
import { ALVO_LIQUIDACAO, EVENTO_HISTORICO, SENTIDO, SITUACAO_LIQUIDACAO, SITUACAO_TITULO, TIPO } from "../dominio/catalogos.js";
import { ACAO } from "../dominio/contexto.js";
import { exigirCentavos, somar, subtrair } from "../dominio/dinheiro.js";
import { competenciaDe, exigirData } from "../dominio/tempo.js";
import { aplicarLiquidacao } from "../dominio/titulos.js";
import { exigirTexto, exigirUuid, semCamposDesconhecidos } from "../dominio/validacao.js";
import { baseNaTransacao } from "./base.js";
import { operacoesEconomicas } from "./economico.js";

export const CATEGORIA_ENTRE_EMPRESAS = "OPERACOES_ENTRE_EMPRESAS";
export const ORIGEM_INTERCOMPANY = "INTERCOMPANY";
export const PAPEL = Object.freeze({ DEVEDORA: "DEVEDORA", CREDORA: "CREDORA" });
const situacaoDe = (valor, reembolsado) => (reembolsado === 0 ? "ABERTO" : reembolsado === valor ? "LIQUIDADO" : "PARCIAL");
const textoOpcional = (v, campo, max = 300) => (v === undefined || v === null || v === "" ? null : exigirTexto(v, campo, { max }));
const uuidOpcional = (v, campo) => (v === undefined || v === null ? null : exigirUuid(v, campo));
const dataOpcional = (v, campo) => (v === undefined || v === null ? null : exigirData(v, campo));

function validarPagamento(e) {
  semCamposDesconhecidos(e, ["obrigacaoId", "obrigacaoNova", "valorCentavos", "dataPagamento", "descricao", "vencimentoReembolso", "movimentacaoCredoraId", "nomeDevedora", "nomeCredora", "chave"], "intercompany");
  if ((e.obrigacaoId === undefined || e.obrigacaoId === null) === (e.obrigacaoNova === undefined || e.obrigacaoNova === null)) {
    falhar(CODIGO.ENTRADA_INVALIDA, "Informe a conta existente da devedora OU os dados da conta nova (exatamente um).", { campo: "obrigacaoId" });
  }
  const dataPagamento = exigirData(e.dataPagamento, "dataPagamento");
  const vencimentoReembolso = dataOpcional(e.vencimentoReembolso, "vencimentoReembolso");
  if (vencimentoReembolso && vencimentoReembolso < dataPagamento) falhar(CODIGO.DATA_INVALIDA, "O vencimento do reembolso não pode ser anterior ao pagamento.", { campo: "vencimentoReembolso" });
  return {
    obrigacaoId: uuidOpcional(e.obrigacaoId, "obrigacaoId"),
    obrigacaoNova: e.obrigacaoNova ?? null,
    valorCentavos: exigirCentavos(e.valorCentavos, "valorCentavos", { positivo: true }),
    dataPagamento,
    descricao: exigirTexto(e.descricao, "descricao", { max: 300 }),
    vencimentoReembolso,
    movimentacaoCredoraId: uuidOpcional(e.movimentacaoCredoraId, "movimentacaoCredoraId"),
    nomeDevedora: exigirTexto(e.nomeDevedora, "nomeDevedora", { max: 200 }),
    nomeCredora: exigirTexto(e.nomeCredora, "nomeCredora", { max: 200 }),
    chave: exigirTexto(e.chave, "chave", { max: 300 }),
  };
}

/** Saída do EXTRATO da credora que sustenta o ativo: já importada, válida, de saída, do mesmo valor, ainda não ligada a outro ativo. */
async function exigirSaidaDaCredora(tx, cx, movimentacaoId, valorCentavos) {
  const m = await tx.obter(cx, TIPO.MOVIMENTACAO, movimentacaoId);
  if (!m) falhar(CODIGO.NAO_ENCONTRADO, "Saída do extrato não encontrada na empresa pagadora.");
  if (m.sentido !== "SAIDA" || m.situacao !== "VALIDA" || m.valorCentavos !== valorCentavos) falhar(CODIGO.OPERACAO_INVALIDA, "A saída do extrato precisa ser válida e do mesmo valor do pagamento.", { motivo: "SAIDA_INCOMPATIVEL" });
  const ligada = (await tx.listar(cx, TIPO.INTERCOMPANY, { onde: { movimentacaoId } }))[0]
    ?? (await tx.listar(cx, TIPO.INTERCOMPANY)).find((r) => r.saidaDoGrupo === movimentacaoId);
  if (ligada) falhar(CODIGO.CONFLITO_IDEMPOTENCIA, "Esta saída do extrato já sustenta outra operação entre empresas.", { motivo: "SAIDA_JA_LIGADA", intercompanyId: ligada.id });
  // 10/12: a saída precisa estar LIVRE — se já baixou uma conta (ou parte), ligá-la aqui pagaria duas vezes a mesma saída.
  if ((m.alocadoCentavos ?? 0) !== 0) falhar(CODIGO.LIQUIDACAO_EXCEDE_MOVIMENTACAO, "Esta saída do extrato já está vinculada a outro pagamento.", { motivo: "SAIDA_JA_ALOCADA", alocadoCentavos: m.alocadoCentavos });
  return m;
}

/**
 * 10/12 — a movimentação ligada a uma operação entre empresas fica CONSUMIDA (alocada): conciliada, fora das pendências "sem vínculo"
 * e indisponível para baixa de conta, despesa ou receita. É assim que o extrato concilia sem duplicar pagamento nem virar faturamento.
 */
const consumirMovimento = (b, tx, cx, mov, valor, texto) => b.alterar(tx, cx, TIPO.MOVIMENTACAO, mov, {
  alocadoCentavos: somar(mov.alocadoCentavos ?? 0, valor), entreEmpresasCentavos: somar(mov.entreEmpresasCentavos ?? 0, valor), // 0047: o banco soma esta parte ao conferir o alocado
}, EVENTO_HISTORICO.CONCILIACAO, texto.slice(0, 500));

function saldosPorEmpresa(itens) {
  const m = new Map();
  for (const i of itens) {
    const k = i.contraparteUnidadeId ?? "?";
    const e = m.get(k) ?? { contraparteUnidadeId: i.contraparteUnidadeId ?? null, contraparteNome: i.contraparteNome ?? null, aPagarCentavos: 0, aReceberCentavos: 0, abertos: 0 };
    if (i.papel === PAPEL.DEVEDORA) e.aPagarCentavos += i.saldoCentavos; else e.aReceberCentavos += i.saldoCentavos;
    if (i.saldoCentavos > 0) e.abertos += 1;
    m.set(k, e);
  }
  return [...m.values()].map((e) => ({ ...e, liquidoCentavos: e.aReceberCentavos - e.aPagarCentavos }));
}
const divergenciasDe = (itens) => itens.flatMap((i) => i.divergencias.map((d) => ({ ...d, vinculoId: i.vinculoId, contraparteNome: i.contraparteNome })));
const movimentoDoReembolso = (r, l) => (r.movimentosDoReembolso ?? []).find((x) => chaveDoLote(l, x.chave)) ?? null;
const chaveDoLote = (l, chave) => l.chave === chave || String(l.chave).startsWith(`${chave}#`);

export function operacoesEntreEmpresas(b) {
  const lado = (ctx, papel, v, contra, extra) => ({
    vinculoId: extra.vinculoId, papel, contraparteOrganizacaoId: contra.organizacaoId, contraparteUnidadeId: contra.unidadeId,
    contraparteNome: papel === PAPEL.DEVEDORA ? v.nomeCredora : v.nomeDevedora, descricao: v.descricao, dataPagamento: v.dataPagamento,
    valorCentavos: v.valorCentavos, reembolsadoCentavos: 0, saldoCentavos: v.valorCentavos, vencimento: v.vencimentoReembolso, situacao: "ABERTO",
    obrigacaoId: papel === PAPEL.DEVEDORA ? extra.obrigacaoId : null, movimentacaoId: papel === PAPEL.CREDORA ? (v.movimentacaoCredoraId ?? null) : null,
    documentoIds: [], liquidacoes: [], categoria: CATEGORIA_ENTRE_EMPRESAS, chaveIdempotencia: `intercompany:${v.chave}:${papel}`, impressao: extra.impressao,
  });

  async function pagarUm(emEscopo, ctxDevedora, ctxCredora, v, impressao, grupo) {
    const vinculoId = b.gerarId();
    // 1) DEVEDORA: conta do fornecedor (existente ou criada agora), passivo e liquidação "paga por outra empresa"
    const devedora = await emEscopo(ctxDevedora, async (cx, tx) => {
      await tx.travar(cx, `intercompany:${v.chave}`, "EXCLUSIVA");
      const ja = await b.jaRegistrado(tx, cx, TIPO.INTERCOMPANY, `intercompany:${v.chave}:${PAPEL.DEVEDORA}`, impressao);
      if (ja) return { repetido: true, registro: ja };
      let obrigacaoId = v.obrigacaoId;
      let contaCriada = false;
      if (!obrigacaoId) {
        const n = operacoesEconomicas(baseNaTransacao(b, tx, cx));
        const permissoes = ctxDevedora.permissoes ?? [];
        const ob = permissoes.includes(ACAO.REGISTRAR) ? await n.registrarObrigacao({ ...ctxDevedora }, v.obrigacaoNova)
          : permissoes.includes(ACAO.REGISTRAR_OBRIGACAO) ? await n.registrarObrigacaoDocumental({ ...ctxDevedora }, v.obrigacaoNova)
          : falhar(CODIGO.PERMISSAO_INSUFICIENTE, "Criar a conta do fornecedor exige permissão de registrar conta a pagar na empresa beneficiária.", { acao: ACAO.REGISTRAR_OBRIGACAO });
        if (ob.obrigacoes.length !== 1) falhar(CODIGO.ENTRADA_INVALIDA, "A conta paga por outra empresa tem uma parcela.");
        obrigacaoId = ob.obrigacoes[0].id;
        contaCriada = !ob.repetido;
      }
      await tx.travar(cx, `obrigacao:${obrigacaoId}`, "EXCLUSIVA");
      const o = await b.obterOuFalhar(tx, cx, TIPO.OBRIGACAO, obrigacaoId, "Conta a pagar");
      if (o.situacao === SITUACAO_TITULO.CANCELADA || o.situacao === SITUACAO_TITULO.QUITADA) falhar(CODIGO.LIQUIDACAO_INCOMPATIVEL, "A conta já está quitada ou cancelada: nada a pagar por outra empresa.", { motivo: "CONTA_SEM_SALDO" });
      if (v.valorCentavos > o.saldoCentavos) falhar(CODIGO.LIQUIDACAO_INCOMPATIVEL, "O valor pago pela outra empresa é maior que o saldo da conta.", { motivo: "VALOR_MAIOR_QUE_SALDO", saldoCentavos: o.saldoCentavos });
      await b.exigirCompetenciasDoVinculo(tx, cx, { gravadas: [competenciaDe(v.dataPagamento)], referenciadas: [o.competencia], motivo: "conta paga por outra empresa do grupo" });
      const registro = await b.criar(tx, cx, TIPO.INTERCOMPANY, { ...lado(cx, PAPEL.DEVEDORA, v, ctxCredora, { vinculoId, obrigacaoId, impressao }), ...(grupo ? { pagamentoAgrupado: grupo } : {}) }, "Conta paga por outra empresa do grupo");
      const liquidacao = await b.criar(tx, cx, TIPO.LIQUIDACAO, {
        movimentacaoId: null, alvoTipo: ALVO_LIQUIDACAO.OBRIGACAO, alvoId: o.id, valorCentavos: v.valorCentavos, estornadoCentavos: 0, dataEfetiva: v.dataPagamento,
        situacao: SITUACAO_LIQUIDACAO.VALIDA, chaveIdempotencia: `intercompany:${v.chave}:liquidacao`, origemDoVinculo: ORIGEM_INTERCOMPANY, intercompanyId: registro.id,
        pagaPor: { organizacaoId: ctxCredora.organizacaoId, unidadeId: ctxCredora.unidadeId, nome: v.nomeCredora },
      }, `Paga por ${v.nomeCredora} (operação entre empresas)`);
      const titulo = await b.alterar(tx, cx, TIPO.OBRIGACAO, o, aplicarLiquidacao(o, v.valorCentavos), EVENTO_HISTORICO.LIQUIDACAO, `Paga por ${v.nomeCredora} (operação entre empresas)`.slice(0, 500));
      return { repetido: false, registro, liquidacao, titulo, contaCriada };
    });
    // 2) CREDORA: ativo (a receber da devedora), ligado à saída do extrato quando ela já existe
    const credora = await emEscopo(ctxCredora, async (cx, tx) => {
      const ja = await b.jaRegistrado(tx, cx, TIPO.INTERCOMPANY, `intercompany:${v.chave}:${PAPEL.CREDORA}`, impressao);
      if (ja) return { repetido: true, registro: ja };
      if (devedora.repetido) falhar(CODIGO.CONFLITO_IDEMPOTENCIA, "Operação entre empresas registrada só de um lado: revisar.", { motivo: "VINCULO_INCOMPLETO" });
      const saida = v.movimentacaoCredoraId ? (await tx.travar(cx, `movimentacao:${v.movimentacaoCredoraId}`, "EXCLUSIVA"), await exigirSaidaDaCredora(tx, cx, v.movimentacaoCredoraId, v.valorCentavos)) : null;
      const registro = await b.criar(tx, cx, TIPO.INTERCOMPANY, { ...lado(cx, PAPEL.CREDORA, v, ctxDevedora, { vinculoId, impressao }), ...(grupo ? { pagamentoAgrupado: grupo } : {}) }, "Pagamento feito por esta empresa pela outra empresa do grupo");
      if (saida) await consumirMovimento(b, tx, cx, saida, v.valorCentavos, "Saída ligada à operação entre empresas");
      return { repetido: false, registro };
    });
    if (devedora.repetido !== credora.repetido || devedora.registro.vinculoId !== credora.registro.vinculoId) falhar(CODIGO.CONFLITO_IDEMPOTENCIA, "Operação entre empresas inconsistente entre os dois lados: revisar.", { motivo: "VINCULO_INCOMPLETO" });
    return {
      repetido: devedora.repetido, vinculoId: devedora.registro.vinculoId, devedora: devedora.registro, credora: credora.registro,
      liquidacao: devedora.liquidacao ?? null, titulo: devedora.titulo ?? null, contaCriada: devedora.contaCriada ?? false,
      efeito: { novasSaidas: 0, despesasNaCredora: 0, despesasNaDevedora: devedora.contaCriada ? 1 : 0 },
    };
  }

  /** Liga UMA saída do extrato da credora a TODO o pagamento agrupado (o total do grupo = valor da saída). Uma vez só. */
  async function ligarSaidaAoGrupo(tx, cx, grupoChave, movimentacaoId) {
    await tx.travar(cx, `movimentacao:${movimentacaoId}`, "EXCLUSIVA");
    await tx.travar(cx, `intercompany-grupo:${grupoChave}`, "EXCLUSIVA");
    const doGrupo = (await tx.listar(cx, TIPO.INTERCOMPANY)).filter((r) => r.papel === PAPEL.CREDORA && r.pagamentoAgrupado?.chave === grupoChave);
    if (!doGrupo.length) falhar(CODIGO.NAO_ENCONTRADO, "Pagamento agrupado não encontrado nesta empresa (a saída fica na empresa pagadora).");
    if (doGrupo.every((r) => r.saidaDoGrupo === movimentacaoId)) return { repetido: true, registros: doGrupo };
    if (doGrupo.some((r) => r.saidaDoGrupo || r.movimentacaoId)) falhar(CODIGO.OPERACAO_INVALIDA, "Este pagamento agrupado já está ligado a outra saída do extrato.", { motivo: "JA_LIGADA" });
    const total = doGrupo.reduce((s, r) => s + r.valorCentavos, 0);
    if (total !== doGrupo[0].pagamentoAgrupado.totalCentavos) falhar(CODIGO.OPERACAO_INVALIDA, "O grupo está incompleto nesta empresa: revisar antes de ligar a saída.", { motivo: "GRUPO_INCOMPLETO" });
    const mov = await exigirSaidaDaCredora(tx, cx, movimentacaoId, total);
    const registros = [];
    for (const r of doGrupo) registros.push(await b.alterar(tx, cx, TIPO.INTERCOMPANY, r, { saidaDoGrupo: movimentacaoId }, EVENTO_HISTORICO.CONCILIACAO, "Saída do extrato do pagamento agrupado"));
    await consumirMovimento(b, tx, cx, mov, total, `Saída ligada ao pagamento agrupado (${doGrupo.length} contas da outra empresa)`);
    return { repetido: false, registros };
  }

  /**
   * Liga o movimento do REEMBOLSO ao(s) vínculo(s) desta empresa: na DEVEDORA a SAÍDA que devolveu, na CREDORA a ENTRADA que recebeu.
   * O movimento pode ser MAIOR que o reembolsado (ex.: devolveu centavos a mais): a diferença NÃO é ajustada nem vira receita —
   * fica registrada como divergência residual, com justificativa obrigatória, e o movimento fica parcialmente conciliado (visível).
   */
  async function ligarMovimentoAoReembolso(tx, cx, { chave, movimentacaoId, justificativaDiferenca }) {
    await tx.travar(cx, `movimentacao:${movimentacaoId}`, "EXCLUSIVA");
    const recs = (await tx.listar(cx, TIPO.INTERCOMPANY)).filter((r) => (r.liquidacoes ?? []).some((l) => chaveDoLote(l, chave)));
    if (!recs.length) falhar(CODIGO.NAO_ENCONTRADO, "Reembolso não encontrado nesta empresa.");
    const papeis = new Set(recs.map((r) => r.papel));
    if (papeis.size !== 1) falhar(CODIGO.OPERACAO_INVALIDA, "O reembolso mistura papéis nesta empresa: revisar.", { motivo: "PAPEIS_MISTURADOS" });
    const entradas = recs.flatMap((r) => r.liquidacoes.filter((l) => chaveDoLote(l, chave)));
    // O histórico de liquidações só cresce (regra do banco): a ligação fica à parte, em `movimentosDoReembolso`.
    const ligadas = recs.flatMap((r) => (r.movimentosDoReembolso ?? []).filter((x) => x.chave === chave));
    if (ligadas.length && ligadas.every((x) => x.movimentacaoId === movimentacaoId)) return { repetido: true, registros: recs };
    if (ligadas.length) falhar(CODIGO.OPERACAO_INVALIDA, "Este reembolso já está ligado a outro movimento do extrato.", { motivo: "JA_LIGADA" });
    const total = entradas.reduce((s, l) => s + l.valorCentavos, 0);
    const sentido = recs[0].papel === PAPEL.DEVEDORA ? SENTIDO.SAIDA : SENTIDO.ENTRADA;
    const mov = await tx.obter(cx, TIPO.MOVIMENTACAO, movimentacaoId);
    if (!mov) falhar(CODIGO.NAO_ENCONTRADO, "Movimento do extrato não encontrado nesta empresa.");
    if (mov.sentido !== sentido || mov.situacao !== "VALIDA") falhar(CODIGO.OPERACAO_INVALIDA, sentido === SENTIDO.SAIDA ? "Na empresa que devolve, o reembolso se liga a uma SAÍDA válida do extrato." : "Na empresa que recebe, o reembolso se liga a uma ENTRADA válida do extrato.", { motivo: "MOVIMENTO_INCOMPATIVEL" });
    if ((mov.alocadoCentavos ?? 0) !== 0) falhar(CODIGO.LIQUIDACAO_EXCEDE_MOVIMENTACAO, "Este movimento do extrato já está vinculado a outro registro.", { motivo: "MOVIMENTO_JA_ALOCADO", alocadoCentavos: mov.alocadoCentavos });
    if (mov.valorCentavos < total) falhar(CODIGO.LIQUIDACAO_INCOMPATIVEL, "O movimento do extrato é menor que o reembolso registrado.", { motivo: "MOVIMENTO_MENOR_QUE_REEMBOLSO", movimentoCentavos: mov.valorCentavos, reembolsoCentavos: total });
    const residual = subtrair(mov.valorCentavos, total);
    const justificativa = textoOpcional(justificativaDiferenca, "justificativaDiferenca", 500);
    if (residual > 0 && !justificativa) falhar(CODIGO.ENTRADA_INVALIDA, "O movimento tem diferença em relação ao reembolso. Ela NÃO será ajustada: explique a diferença para registrá-la como divergência.", { motivo: "DIFERENCA_RESIDUAL", residualCentavos: residual, campo: "justificativaDiferenca" });
    const registros = [];
    for (const [i, r] of recs.entries()) {
      const valorDeste = r.liquidacoes.filter((l) => chaveDoLote(l, chave)).reduce((t, l) => t + l.valorCentavos, 0);
      const movimentosDoReembolso = [...(r.movimentosDoReembolso ?? []), { chave, movimentacaoId, valorCentavos: valorDeste, movimentoCentavos: mov.valorCentavos, registradoPor: cx.usuarioId, registradoEm: b.agora() }];
      const divergencias = i === 0 && residual > 0
        ? [...(r.divergencias ?? []), { tipo: "DIFERENCA_RESIDUAL", movimentacaoId, chave, valorCentavos: residual, justificativa, ajustada: false, registradoPor: cx.usuarioId, registradoEm: b.agora() }]
        : r.divergencias ?? [];
      registros.push(await b.alterar(tx, cx, TIPO.INTERCOMPANY, r, { movimentosDoReembolso, ...(divergencias.length ? { divergencias } : {}) }, EVENTO_HISTORICO.CONCILIACAO, `Movimento do extrato do reembolso${residual ? ` (diferença residual não ajustada: ${residual} centavos)` : ""}`));
    }
    await consumirMovimento(b, tx, cx, mov, total, "Reembolso entre empresas (não é receita nem despesa)");
    return { repetido: false, registros, residualCentavos: residual };
  }

  async function reembolsarUm(emEscopo, ctxDevedora, ctxCredora, { vinculoId, valor, data, observacao, chave }) {
    const um = (ctx, papel) => emEscopo(ctx, async (cx, tx) => {
      await tx.travar(cx, `intercompany-vinculo:${vinculoId}`, "EXCLUSIVA");
      const r = (await tx.listar(cx, TIPO.INTERCOMPANY, { onde: { vinculoId } }))[0];
      if (!r || r.papel !== papel) falhar(CODIGO.NAO_ENCONTRADO, "Operação entre empresas não encontrada nesta empresa.");
      if ((r.liquidacoes ?? []).some((l) => l.chave === chave)) return { repetido: true, registro: r };
      if (valor > r.saldoCentavos) falhar(CODIGO.LIQUIDACAO_INCOMPATIVEL, "O reembolso é maior que o saldo entre as empresas.", { motivo: "REEMBOLSO_MAIOR_QUE_SALDO", saldoCentavos: r.saldoCentavos });
      if (data < r.dataPagamento) falhar(CODIGO.DATA_INVALIDA, "O reembolso não pode ser anterior ao pagamento original.", { campo: "data" });
      await b.exigirCompetenciasDoVinculo(tx, cx, { gravadas: [competenciaDe(data)], referenciadas: [], motivo: "reembolso entre empresas" });
      const reembolsado = r.reembolsadoCentavos + valor;
      const liquidacoes = [...(r.liquidacoes ?? []), { chave, valorCentavos: valor, data, observacao, registradoPor: cx.usuarioId, registradoEm: b.agora() }];
      const registro = await b.alterar(tx, cx, TIPO.INTERCOMPANY, r, { reembolsadoCentavos: reembolsado, saldoCentavos: subtrair(r.valorCentavos, reembolsado), situacao: situacaoDe(r.valorCentavos, reembolsado), liquidacoes },
        EVENTO_HISTORICO.LIQUIDACAO, `Reembolso entre empresas${observacao ? `: ${observacao}` : ""}`.slice(0, 500));
      return { repetido: false, registro };
    });
    const devedora = await um(ctxDevedora, PAPEL.DEVEDORA);
    const credora = await um(ctxCredora, PAPEL.CREDORA);
    if (devedora.repetido !== credora.repetido || devedora.registro.saldoCentavos !== credora.registro.saldoCentavos) falhar(CODIGO.CONFLITO_IDEMPOTENCIA, "Os dois lados da operação entre empresas divergem: revisar.", { motivo: "LADOS_DIVERGENTES" });
    return { repetido: devedora.repetido, devedora: devedora.registro, credora: credora.registro };
  }

  const movimentosDoReembolso = (e) => ({
    devedora: uuidOpcional(e.movimentacaoDevedoraId, "movimentacaoDevedoraId"), credora: uuidOpcional(e.movimentacaoCredoraId, "movimentacaoCredoraId"),
    justificativaDiferenca: textoOpcional(e.justificativaDiferenca, "justificativaDiferenca", 500),
  });
  async function ligarMovimentosDoReembolso(emEscopo, ctxDevedora, ctxCredora, chave, movs) {
    const fora = { residualDevedoraCentavos: 0, residualCredoraCentavos: 0 };
    if (movs.devedora) fora.residualDevedoraCentavos = (await emEscopo(ctxDevedora, (cx, tx) => ligarMovimentoAoReembolso(tx, cx, { chave, movimentacaoId: movs.devedora, justificativaDiferenca: movs.justificativaDiferenca }))).residualCentavos ?? 0;
    if (movs.credora) fora.residualCredoraCentavos = (await emEscopo(ctxCredora, (cx, tx) => ligarMovimentoAoReembolso(tx, cx, { chave, movimentacaoId: movs.credora, justificativaDiferenca: movs.justificativaDiferenca }))).residualCentavos ?? 0;
    return { movimentosLigados: { devedora: Boolean(movs.devedora), credora: Boolean(movs.credora) }, ...fora };
  }

  return {
    /**
     * Pagamento feito por OUTRA empresa do grupo. `ctxDevedora` = empresa beneficiária (a conta é dela); `ctxCredora` = pagadora.
     * Idempotente pela `chave` (ex.: MOVA:<proposta>): repetir devolve o mesmo vínculo; conteúdo diferente é conflito.
     */
    registrarPagamentoPorOutraEmpresa(ctxDevedora, ctxCredora, entrada) {
      const v = validarPagamento(entrada);
      const impressao = JSON.stringify({ ...v, devedora: [ctxDevedora?.organizacaoId, ctxDevedora?.unidadeId], credora: [ctxCredora?.organizacaoId, ctxCredora?.unidadeId] });
      return b.executarEntreEscopos([ctxDevedora, ctxCredora], ACAO.REGISTRAR_INTERCOMPANY, (emEscopo) => pagarUm(emEscopo, ctxDevedora, ctxCredora, v, impressao, null));
    },

    /**
     * 10/12 — PAGAMENTO AGRUPADO: UM pagamento da credora (ex.: uma recarga de cartões de benefício) quita VÁRIAS contas da devedora.
     * Cada conta ganha o SEU vínculo (despesa reconhecida uma vez, conta a conta; reembolso conta a conta), todos na MESMA transação
     * (tudo ou nada) e marcados com o mesmo grupo. O total dos itens precisa bater com o valor do comprovante informado (`totalCentavos`):
     * o total coincidente é conferência, não prova — cada item aponta a conta exata. A saída do extrato de um grupo NÃO é ligada aqui
     * (uma saída sustenta um único ativo); a conciliação do grupo com o extrato fica registrada no grupo, sem saída inventada.
     * Idempotente pela `chave` do grupo: repetir devolve os mesmos vínculos; itens diferentes com a mesma chave são conflito.
     */
    registrarPagamentoAgrupadoPorOutraEmpresa(ctxDevedora, ctxCredora, entrada) {
      semCamposDesconhecidos(entrada, ["itens", "totalCentavos", "dataPagamento", "descricao", "vencimentoReembolso", "nomeDevedora", "nomeCredora", "chave", "comprovante", "movimentacaoCredoraId"], "pagamentoAgrupado");
      const saidaDoGrupo = uuidOpcional(entrada.movimentacaoCredoraId, "movimentacaoCredoraId");
      const itens = Array.isArray(entrada?.itens) ? entrada.itens : falhar(CODIGO.ENTRADA_INVALIDA, "Informe as contas pagas no grupo.", { campo: "itens" });
      if (itens.length < 1 || itens.length > 60) falhar(CODIGO.ENTRADA_INVALIDA, "O pagamento agrupado tem de 1 a 60 contas.", { campo: "itens" });
      const totalCentavos = exigirCentavos(entrada.totalCentavos, "totalCentavos", { positivo: true });
      const chave = exigirTexto(entrada.chave, "chave", { max: 200 });
      const comprovante = textoOpcional(entrada.comprovante, "comprovante", 200);
      const vistos = new Set();
      const vs = itens.map((it, i) => {
        semCamposDesconhecidos(it, ["obrigacaoId", "valorCentavos", "descricao"], `itens[${i}]`);
        const obrigacaoId = exigirUuid(it.obrigacaoId, `itens[${i}].obrigacaoId`);
        if (vistos.has(obrigacaoId)) falhar(CODIGO.ENTRADA_INVALIDA, "A mesma conta aparece duas vezes no grupo.", { campo: `itens[${i}].obrigacaoId`, motivo: "CONTA_REPETIDA_NO_GRUPO" });
        vistos.add(obrigacaoId);
        return validarPagamento({ obrigacaoId, valorCentavos: it.valorCentavos, dataPagamento: entrada.dataPagamento, descricao: it.descricao ?? entrada.descricao,
          vencimentoReembolso: entrada.vencimentoReembolso, nomeDevedora: entrada.nomeDevedora, nomeCredora: entrada.nomeCredora, chave: `${chave}#${obrigacaoId}` });
      });
      const soma = vs.reduce((s, v) => s + v.valorCentavos, 0);
      if (soma !== totalCentavos) falhar(CODIGO.ENTRADA_INVALIDA, "A soma das contas do grupo não bate com o valor do pagamento.", { motivo: "TOTAL_DO_GRUPO_DIVERGENTE", somaCentavos: soma, totalCentavos });
      const grupo = { chave, totalCentavos, quantidade: vs.length, comprovante };
      return b.executarEntreEscopos([ctxDevedora, ctxCredora], ACAO.REGISTRAR_INTERCOMPANY, async (emEscopo) => {
        const resultados = [];
        for (const v of vs) {
          const impressao = JSON.stringify({ ...v, grupo, devedora: [ctxDevedora?.organizacaoId, ctxDevedora?.unidadeId], credora: [ctxCredora?.organizacaoId, ctxCredora?.unidadeId] });
          resultados.push(await pagarUm(emEscopo, ctxDevedora, ctxCredora, v, impressao, grupo));
        }
        const repetidos = resultados.filter((r) => r.repetido).length;
        if (repetidos && repetidos !== resultados.length) falhar(CODIGO.CONFLITO_IDEMPOTENCIA, "Parte do grupo já estava registrada e parte não: revisar.", { motivo: "GRUPO_PARCIAL" });
        const saida = saidaDoGrupo ? await emEscopo(ctxCredora, (cx, tx) => ligarSaidaAoGrupo(tx, cx, chave, saidaDoGrupo)) : null;
        return {
          repetido: repetidos === resultados.length, grupo, saidaDoExtratoLigada: Boolean(saida), vinculos: resultados.map((r) => ({ vinculoId: r.vinculoId, obrigacaoId: r.devedora.obrigacaoId, valorCentavos: r.devedora.valorCentavos })),
          efeito: { novasSaidas: 0, despesasNaCredora: 0, despesasNaDevedora: 0, contasLiquidadas: resultados.filter((r) => !r.repetido).length },
        };
      });
    },

    /**
     * 10/12 — REEMBOLSO EM LOTE: uma transferência da devedora quita (total ou parcialmente) vários vínculos, com o valor de CADA
     * vínculo informado (nunca rateado por palpite). Tudo ou nada; cada vínculo segue as regras do reembolso individual.
     */
    registrarReembolsoEntreEmpresasEmLote(ctxDevedora, ctxCredora, entrada) {
      semCamposDesconhecidos(entrada, ["itens", "totalCentavos", "data", "observacao", "chave", "movimentacaoDevedoraId", "movimentacaoCredoraId", "justificativaDiferenca"], "reembolsoEmLote");
      const movs = movimentosDoReembolso(entrada);
      const itens = Array.isArray(entrada?.itens) && entrada.itens.length ? entrada.itens : falhar(CODIGO.ENTRADA_INVALIDA, "Informe os vínculos reembolsados.", { campo: "itens" });
      const totalCentavos = exigirCentavos(entrada.totalCentavos, "totalCentavos", { positivo: true });
      const chave = exigirTexto(entrada.chave, "chave", { max: 200 });
      const vistos = new Set();
      const lista = itens.map((it, i) => {
        semCamposDesconhecidos(it, ["vinculoId", "valorCentavos"], `itens[${i}]`);
        const vinculoId = exigirUuid(it.vinculoId, `itens[${i}].vinculoId`);
        if (vistos.has(vinculoId)) falhar(CODIGO.ENTRADA_INVALIDA, "O mesmo vínculo aparece duas vezes.", { motivo: "VINCULO_REPETIDO_NO_LOTE" });
        vistos.add(vinculoId);
        return { vinculoId, valor: exigirCentavos(it.valorCentavos, `itens[${i}].valorCentavos`, { positivo: true }) };
      });
      const soma = lista.reduce((s, x) => s + x.valor, 0);
      if (soma !== totalCentavos) falhar(CODIGO.ENTRADA_INVALIDA, "A soma dos reembolsos não bate com o valor transferido.", { motivo: "TOTAL_DO_LOTE_DIVERGENTE", somaCentavos: soma, totalCentavos });
      const data = exigirData(entrada.data, "data");
      const observacao = textoOpcional(entrada.observacao, "observacao");
      return b.executarEntreEscopos([ctxDevedora, ctxCredora], ACAO.REGISTRAR_INTERCOMPANY, async (emEscopo) => {
        const resultados = [];
        for (const x of lista) resultados.push(await reembolsarUm(emEscopo, ctxDevedora, ctxCredora, { vinculoId: x.vinculoId, valor: x.valor, data, observacao, chave: `${chave}#${x.vinculoId}` }));
        const repetidos = resultados.filter((r) => r.repetido).length;
        if (repetidos && repetidos !== resultados.length) falhar(CODIGO.CONFLITO_IDEMPOTENCIA, "Parte do lote já estava registrada e parte não: revisar.", { motivo: "LOTE_PARCIAL" });
        const ligacoes = await ligarMovimentosDoReembolso(emEscopo, ctxDevedora, ctxCredora, chave, movs);
        return { repetido: repetidos === resultados.length, ...ligacoes, itens: resultados.map((r) => ({ vinculoId: r.devedora.vinculoId, saldoCentavos: r.devedora.saldoCentavos, situacao: r.devedora.situacao })) };
      });
    },

    /** REEMBOLSO (parcial ou integral): liquida os DOIS lados do mesmo vínculo. Não é receita nem despesa; nenhuma saída é criada. */
    registrarReembolsoEntreEmpresas(ctxDevedora, ctxCredora, entrada) {
      semCamposDesconhecidos(entrada, ["vinculoId", "valorCentavos", "data", "observacao", "chave", "movimentacaoDevedoraId", "movimentacaoCredoraId", "justificativaDiferenca"], "reembolso");
      const movs = movimentosDoReembolso(entrada);
      const vinculoId = exigirUuid(entrada.vinculoId, "vinculoId");
      const valor = exigirCentavos(entrada.valorCentavos, "valorCentavos", { positivo: true });
      const data = exigirData(entrada.data, "data");
      const chave = exigirTexto(entrada.chave, "chave", { max: 200 });
      const observacao = textoOpcional(entrada.observacao, "observacao");
      return b.executarEntreEscopos([ctxDevedora, ctxCredora], ACAO.REGISTRAR_INTERCOMPANY, async (emEscopo) => {
        const r = await reembolsarUm(emEscopo, ctxDevedora, ctxCredora, { vinculoId, valor, data, observacao, chave });
        return { ...r, ...(await ligarMovimentosDoReembolso(emEscopo, ctxDevedora, ctxCredora, chave, movs)) };
      });
    },

    /** Liga a saída do EXTRATO (já importada) ao ativo da credora, uma única vez. Só na credora. */
    vincularSaidaDaOperacaoEntreEmpresas(ctx, entrada) {
      semCamposDesconhecidos(entrada, ["intercompanyId", "movimentacaoId"], "vinculoSaida");
      const id = exigirUuid(entrada.intercompanyId, "intercompanyId");
      const movimentacaoId = exigirUuid(entrada.movimentacaoId, "movimentacaoId");
      return b.executar(ctx, ACAO.REGISTRAR_INTERCOMPANY, async (cx, tx) => {
        await tx.travar(cx, `movimentacao:${movimentacaoId}`, "EXCLUSIVA");
        const r = await b.obterOuFalhar(tx, cx, TIPO.INTERCOMPANY, id, "Operação entre empresas");
        if (r.papel !== PAPEL.CREDORA) falhar(CODIGO.OPERACAO_INVALIDA, "Só o lado da empresa pagadora recebe a saída do extrato.");
        if (r.movimentacaoId === movimentacaoId) return { repetido: true, registro: r };
        if (r.movimentacaoId || r.saidaDoGrupo) falhar(CODIGO.OPERACAO_INVALIDA, "Esta operação já está ligada a outra saída do extrato.", { motivo: "JA_LIGADA" });
        if (r.pagamentoAgrupado) falhar(CODIGO.OPERACAO_INVALIDA, "Esta conta faz parte de um pagamento agrupado: ligue a saída ao grupo inteiro.", { motivo: "USAR_VINCULO_DO_GRUPO", grupoChave: r.pagamentoAgrupado.chave });
        const mov = await exigirSaidaDaCredora(tx, cx, movimentacaoId, r.valorCentavos);
        const registro = await b.alterar(tx, cx, TIPO.INTERCOMPANY, r, { movimentacaoId }, EVENTO_HISTORICO.CONCILIACAO, "Saída do extrato da empresa pagadora");
        await consumirMovimento(b, tx, cx, mov, r.valorCentavos, "Saída ligada à operação entre empresas");
        return { repetido: false, registro };
      });
    },

    /**
     * "Contas entre Empresas" de UMA unidade (a visão junta as unidades que a pessoa vê). Nunca entra no total de contas a pagar a
     * fornecedores nem nas despesas: é patrimonial. `aReceber` = esta empresa é credora; `aPagar` = devedora.
     */
    consultarContasEntreEmpresas(ctx, { incluirLiquidadas = true } = {}) {
      return b.consultar(ctx, async (cx, tx) => {
        const todos = (await tx.listar(cx, TIPO.INTERCOMPANY)).filter((r) => incluirLiquidadas || r.situacao !== "LIQUIDADO");
        const itens = todos.map((r) => ({
          id: r.id, vinculoId: r.vinculoId, papel: r.papel, devedora: r.papel === PAPEL.DEVEDORA ? { organizacaoId: cx.organizacaoId, unidadeId: cx.unidadeId } : { organizacaoId: r.contraparteOrganizacaoId, unidadeId: r.contraparteUnidadeId, nome: r.contraparteNome },
          credora: r.papel === PAPEL.CREDORA ? { organizacaoId: cx.organizacaoId, unidadeId: cx.unidadeId } : { organizacaoId: r.contraparteOrganizacaoId, unidadeId: r.contraparteUnidadeId, nome: r.contraparteNome },
          contraparteNome: r.contraparteNome, descricao: r.descricao, dataPagamento: r.dataPagamento, valorCentavos: r.valorCentavos, reembolsadoCentavos: r.reembolsadoCentavos,
          saldoCentavos: r.saldoCentavos, vencimento: r.vencimento ?? null, situacao: r.situacao, obrigacaoId: r.obrigacaoId ?? null,
          liquidacoes: (r.liquidacoes ?? []).map((l) => ({ ...l, movimentoDoExtratoLigado: movimentoDoReembolso(r, l)?.movimentacaoId ?? null })),
          saidaDoExtratoLigada: Boolean(r.movimentacaoId || r.saidaDoGrupo), movimentacaoId: r.movimentacaoId ?? r.saidaDoGrupo ?? null,
          pagamentoAgrupado: r.pagamentoAgrupado ?? null, divergencias: r.divergencias ?? [], contraparteUnidadeId: r.contraparteUnidadeId, contraparteOrganizacaoId: r.contraparteOrganizacaoId,
        })).sort((x, y) => String(y.dataPagamento).localeCompare(String(x.dataPagamento)));
        const soma = (papel) => itens.filter((i) => i.papel === papel).reduce((s, i) => s + i.saldoCentavos, 0);
        return { itens, totais: { aPagarCentavos: soma(PAPEL.DEVEDORA), aReceberCentavos: soma(PAPEL.CREDORA) }, porEmpresa: saldosPorEmpresa(itens), divergencias: divergenciasDe(itens) };
      });
    },

    /** Liga depois a saída do extrato da pagadora a TODO um pagamento agrupado (só na credora). */
    vincularSaidaAoPagamentoAgrupado(ctx, entrada) {
      semCamposDesconhecidos(entrada, ["grupoChave", "movimentacaoId"], "vinculoSaidaGrupo");
      const grupoChave = exigirTexto(entrada.grupoChave, "grupoChave", { max: 200 });
      const movimentacaoId = exigirUuid(entrada.movimentacaoId, "movimentacaoId");
      return b.executar(ctx, ACAO.REGISTRAR_INTERCOMPANY, (cx, tx) => ligarSaidaAoGrupo(tx, cx, grupoChave, movimentacaoId));
    },

    /** Liga depois o movimento do extrato de um reembolso já registrado (saída na devedora, entrada na credora). Só a empresa da sessão. */
    vincularMovimentoDoReembolso(ctx, entrada) {
      semCamposDesconhecidos(entrada, ["chave", "movimentacaoId", "justificativaDiferenca"], "vinculoReembolso");
      const chave = exigirTexto(entrada.chave, "chave", { max: 200 });
      const movimentacaoId = exigirUuid(entrada.movimentacaoId, "movimentacaoId");
      return b.executar(ctx, ACAO.REGISTRAR_INTERCOMPANY, (cx, tx) => ligarMovimentoAoReembolso(tx, cx, { chave, movimentacaoId, justificativaDiferenca: entrada.justificativaDiferenca }));
    },

    /** Movimentos do extrato desta empresa ainda livres (nada alocado), para escolher a saída/entrada de uma operação entre empresas. */
    movimentosLivresParaEntreEmpresas(ctx, { sentido = SENTIDO.SAIDA, valorCentavos = null } = {}) {
      if (![SENTIDO.SAIDA, SENTIDO.ENTRADA].includes(sentido)) falhar(CODIGO.ENTRADA_INVALIDA, "sentido: SAIDA ou ENTRADA.", { campo: "sentido" });
      return b.consultar(ctx, async (cx, tx) => {
        const movs = (await tx.listar(cx, TIPO.MOVIMENTACAO, { onde: { sentido } }))
          .filter((m) => m.situacao === "VALIDA" && !m.transferenciaId && !m.estornoId && (m.alocadoCentavos ?? 0) === 0 && (valorCentavos === null || m.valorCentavos === valorCentavos))
          .sort((x, y) => String(y.dataEfetiva).localeCompare(String(x.dataEfetiva))).slice(0, 200);
        return { itens: movs.map((m) => ({ id: m.id, data: m.dataEfetiva, contaId: m.contaId, descricao: m.descricao ?? m.fonte?.idExterno ?? null, valorCentavos: m.valorCentavos, sentido: m.sentido })) };
      });
    },

    /**
     * DEMONSTRATIVO entre empresas desta unidade: cada pagamento (aumenta o saldo entre as empresas) e cada reembolso (reduz), em ordem,
     * com saldo acumulado por empresa e as divergências residuais (nunca ajustadas). Só leitura; o arquivo é montado por quem exporta.
     */
    demonstrativoEntreEmpresas(ctx, { inicio = null, fim = null, contraparteUnidadeId = null } = {}) {
      if (inicio) exigirData(inicio, "inicio");
      if (fim) exigirData(fim, "fim");
      return b.consultar(ctx, async (cx, tx) => {
        const recs = (await tx.listar(cx, TIPO.INTERCOMPANY)).filter((r) => !contraparteUnidadeId || r.contraparteUnidadeId === contraparteUnidadeId);
        const eventos = [];
        for (const r of recs) {
          const sinal = r.papel === PAPEL.CREDORA ? 1 : -1; // + a receber da outra empresa; − a pagar à outra empresa
          eventos.push({ data: r.dataPagamento, tipo: "PAGAMENTO_PELA_OUTRA_EMPRESA", papel: r.papel, contraparteUnidadeId: r.contraparteUnidadeId, contraparteNome: r.contraparteNome, descricao: r.descricao, valorCentavos: r.valorCentavos, efeitoCentavos: sinal * r.valorCentavos, vinculoId: r.vinculoId, grupo: r.pagamentoAgrupado?.chave ?? null, comprovante: r.pagamentoAgrupado?.comprovante ?? null, saidaDoExtratoLigada: Boolean(r.movimentacaoId || r.saidaDoGrupo) });
          for (const l of r.liquidacoes ?? []) eventos.push({ data: l.data, tipo: "REEMBOLSO", papel: r.papel, contraparteUnidadeId: r.contraparteUnidadeId, contraparteNome: r.contraparteNome, descricao: l.observacao ?? "Reembolso", valorCentavos: l.valorCentavos, efeitoCentavos: -sinal * l.valorCentavos, vinculoId: r.vinculoId, grupo: null, comprovante: null, saidaDoExtratoLigada: Boolean(movimentoDoReembolso(r, l)) });
        }
        eventos.sort((x, y) => String(x.data).localeCompare(String(y.data)) || (x.tipo === y.tipo ? 0 : x.tipo === "REEMBOLSO" ? 1 : -1));
        const acumulado = new Map();
        const linhas = [];
        for (const e of eventos) {
          const saldo = (acumulado.get(e.contraparteUnidadeId) ?? 0) + e.efeitoCentavos;
          acumulado.set(e.contraparteUnidadeId, saldo);
          if ((!inicio || e.data >= inicio) && (!fim || e.data <= fim)) linhas.push({ ...e, saldoComAEmpresaCentavos: saldo });
        }
        const nomes = new Map(recs.map((r) => [r.contraparteUnidadeId, r.contraparteNome]));
        return {
          periodo: { inicio, fim }, linhas,
          saldosFinais: [...acumulado.entries()].map(([unidadeId, saldo]) => ({ contraparteUnidadeId: unidadeId, contraparteNome: nomes.get(unidadeId) ?? null, saldoCentavos: saldo, leitura: saldo > 0 ? "A_RECEBER" : saldo < 0 ? "A_PAGAR" : "QUITADO" })),
          divergencias: recs.flatMap((r) => (r.divergencias ?? []).map((d) => ({ ...d, vinculoId: r.vinculoId, contraparteNome: r.contraparteNome }))),
          observacao: "Pagamentos e reembolsos entre empresas são patrimoniais: não entram no faturamento nem nas despesas operacionais. Diferenças não são ajustadas.",
        };
      });
    },
  };
}
