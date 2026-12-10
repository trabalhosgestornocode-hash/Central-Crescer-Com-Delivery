// MOTOR DE FORMAÇÃO FINANCEIRA (Execução 03)
//   documento → registro importado → interpretação → PROPOSTA → revisão/aprovação → APLICAÇÃO autorizada → operação.
//
// Princípios:
//   - importar nunca cria efeito financeiro; gerar proposta também não. Só `aplicarProposta` (proposta APROVADA, permissão
//     financeiro_v2.revisar + a permissão da operação) cria a operação — numa ÚNICA transação com a marca "aplicada";
//   - a mesma origem gera no máximo uma proposta por operação; proposta aplicada não gera a operação de novo;
//   - fonte retificada: proposta não aplicada é SUBSTITUÍDA; proposta já aplicada gera nova proposta AGUARDANDO_REVISAO —
//     nada é sobrescrito; o efeito anterior precisa ser revertido antes;
//   - nada é inventado: relatório agregado vira receita AGREGADA (sem canal, pedido ou forma); Stone sem pedido
//     correspondente fica AGUARDANDO_EVIDENCIA; extrato vira movimentação sem receita nem despesa.
import { CLASSES_COM_PAGAMENTO, CLASSE_EXTRATO, ROTULO_CLASSE_EXTRATO, classificarExtrato } from "../dominio/extratoXPagamentos.js";
import { createHash } from "node:crypto";
import { CODIGO, ErroFinanceiro, falhar } from "../dominio/erros.js";
import {
  CONFIANCA, ESTADO_DIVERGENCIA_FONTE, ESTADO_PROPOSTA as E, EVENTO_HISTORICO, OPERACAO_PROPOSTA as OP, RELACAO_CORRESPONDENCIA,
  SITUACAO_CORRESPONDENCIA, SITUACAO_MOVIMENTACAO, SITUACAO_REGISTRO_FONTE, SITUACAO_TITULO, SITUACAO_VENDA, TIPO,
} from "../dominio/catalogos.js";
import { ACAO } from "../dominio/contexto.js";
import { somar, subtrair, formatarBRL } from "../dominio/dinheiro.js";
import { CATEGORIA_DE_VENDA, CATEGORIA_DESCONTO_A_CLASSIFICAR, CATEGORIA_VENDA_AGREGADA } from "../dominio/planoDeContas.js";
import { exigirCentavos } from "../dominio/dinheiro.js";
import { exigirData } from "../dominio/tempo.js";
const proximoDia = (d) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
import { exigirLista, exigirTexto, exigirUuid, semCamposDesconhecidos, uuidOpcional } from "../dominio/validacao.js";
import { baseNaTransacao } from "./base.js";
import { operacoesDeConciliacao } from "./conciliacao.js";
import { operacoesDeCaixa } from "./caixa.js";
import { operacoesEconomicas } from "./economico.js";
import { operacoesDeVendas } from "./vendas.js";
import { taxasDoPeriodo } from "./taxasContratadas.js";
import { demonstrativoIfoodQueCobre } from "./demonstrativoIfood.js";
import { CATEGORIA_TITULOS_ANTERIORES } from "../dominio/planoDeContas.js";
import { deParaFormaSaipos, pagamentoDaDescricaoSaipos } from "../importacao/fontes/saipos.js";
import { operadoraNaData } from "../dominio/operadoras.js";
import { rotulo } from "../importacao/leitor.js";
import { SWF_CANAIS, ehRelatorioSwf } from "../importacao/fontes/swf.js";

const hash = (s) => createHash("sha256").update(s).digest("hex").slice(0, 40);
/** Pagamentos JÁ registrados numa conta bancária (manuais, MOVA, baixas), ainda não conciliados com linha de extrato. */
export async function pagamentosDaConta(tx, cx, contaId) {
  const movs = (await tx.listar(cx, TIPO.MOVIMENTACAO, { predicado: (m) => m.contaId === contaId })).filter((m) => m.situacao === "VALIDA" && (m.situacaoConciliacao ?? "NAO_CONCILIADA") === "NAO_CONCILIADA" && m.fonte?.sistema !== "UNICRED");
  if (!movs.length) return [];
  const ids = new Set(movs.map((m) => m.id));
  const liqs = await tx.listar(cx, TIPO.LIQUIDACAO, { predicado: (l) => ids.has(l.movimentacaoId) && l.situacao !== "ESTORNADA" });
  // 06/12: leitura em lote (antes, duas idas ao banco por liquidação).
  const alvos = new Map();
  for (const [tipo, rec] of [[TIPO.OBRIGACAO, false], [TIPO.RECEBIVEL, true]]) {
    const idsAlvo = [...new Set(liqs.filter((l) => (l.alvoTipo === "RECEBIVEL") === rec).map((l) => l.alvoId))];
    if (idsAlvo.length) for (const a of await tx.obterVarios(cx, tipo, idsAlvo)) alvos.set(a.id, a);
  }
  const idsCp = [...new Set([...alvos.values()].map((a) => a.contraparteId).filter(Boolean))];
  const cps = new Map((idsCp.length ? await tx.obterVarios(cx, TIPO.CONTRAPARTE, idsCp) : []).map((c) => [c.id, c]));
  const nomes = new Map();
  for (const l of liqs) {
    const alvo = alvos.get(l.alvoId) ?? null;
    const cp = alvo?.contraparteId ? cps.get(alvo.contraparteId) ?? null : null;
    nomes.set(l.movimentacaoId, [...(nomes.get(l.movimentacaoId) ?? []), cp?.nome, alvo?.descricao].filter(Boolean));
  }
  return movs.map((m) => ({ id: m.id, versao: m.versao ?? null, dataEfetiva: m.dataEfetiva, sentido: m.sentido, valorCentavos: m.valorCentavos, descricao: m.descricao ?? "", nomes: nomes.get(m.id) ?? [], documentos: [m.fonte?.idExterno].filter(Boolean), fonte: m.fonte?.sistema ?? "MANUAL" }));
}

/** Venda formada do relatório de formas de pagamento (total do dia por forma), não de pedido. */
export const GRANULARIDADE_DIA_POR_FORMA = "DIA_POR_FORMA";
/** Canais cujo faturamento vem SÓ da fonte oficial da plataforma (doc 38/39): o pedido da SAIPOS fica só para conferência. */
export const CANAIS_SO_PELA_FONTE_OFICIAL = Object.freeze(["IFOOD", "NOVENTA_E_NOVE_FOOD"]);
const CONCLUIDAS = ["IMPORTADO", "IMPORTADO_COM_PENDENCIAS"];
const FINAIS = [E.APLICADA, E.REJEITADA, E.SUBSTITUIDA];
const arredondar = (micros) => { const n = micros < 0; const a = BigInt(Math.abs(micros)); const c = Number((a + 5000n) / 10000n); return n ? -c : c; };
const produtoParaForma = { CREDITO: "CREDITO", DEBITO: "DEBITO", PIX: "PIX", VALE: "VALE" };

// ---------------------------------------------------------------------------------- barreira da ABERTURA (doc 32)
// Operações que criam efeito ECONÔMICO (receita, despesa, recebível de venda, taxa, obrigação). A movimentação bancária
// do extrato NÃO entra aqui: ela é necessária para conciliar e nunca cria receita nem despesa.
export const ECONOMICAS = Object.freeze([OP.VENDA, OP.VENDA_AGREGADA, OP.PAGAMENTO_STONE, OP.OBRIGACAO_ENTREGADOR]);
/** Data que decide o lado do corte: obrigação de entregadores usa o INÍCIO do período (qualquer entrega até o corte). */
export const dataDeCorteDaProposta = (p) => (p.operacao === OP.OBRIGACAO_ENTREGADOR ? (p.periodo?.[0] ?? p.extras?.periodo?.[0] ?? p.dataOperacao) : p.dataOperacao);
export const anteriorAoCorte = (abertura, p) => Boolean(abertura) && ECONOMICAS.includes(p.operacao) && dataDeCorteDaProposta(p) <= abertura.dataDeCorte;
export const CORRESPONDENCIA_ABERTURA = Object.freeze({ COBERTO: "COBERTO_POR_TITULO_ANTERIOR", POSSIVEL: "CORRESPONDENCIA_POSSIVEL", SEM: "SEM_CORRESPONDENCIA" });
const normalizarId = (v) => String(v ?? "").replace(/\s+/g, "").toUpperCase();
const normalizarNome = (t) => String(t ?? "").normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim().toLowerCase();

function validarGeracao(e) {
  semCamposDesconhecidos(e, ["importacaoId", "contaBancariaId", "contaCaixaId"], "geracao");
  return { importacaoId: exigirUuid(e.importacaoId, "importacaoId"), contaBancariaId: uuidOpcional(e.contaBancariaId, "contaBancariaId"), contaCaixaId: uuidOpcional(e.contaCaixaId, "contaCaixaId") };
}
function validarDecisao(e, { justificativaObrigatoria = false } = {}) {
  semCamposDesconhecidos(e, ["propostaId", "justificativa"], "decisao");
  return { propostaId: exigirUuid(e.propostaId, "propostaId"), justificativa: exigirTexto(e.justificativa, "justificativa", { max: 500, opcional: !justificativaObrigatoria }) };
}
function validarPeriodo(e, extras = []) {
  semCamposDesconhecidos(e, ["periodoInicio", "periodoFim", ...extras], "periodo");
  const periodoInicio = exigirData(e.periodoInicio, "periodoInicio");
  const periodoFim = exigirData(e.periodoFim, "periodoFim");
  if (periodoFim < periodoInicio) falhar(CODIGO.ENTRADA_INVALIDA, "Período invertido.");
  return { periodoInicio, periodoFim };
}

export function operacoesDeFormacao(b) {
  /** Operações aprovadas instanciadas DENTRO da transação corrente (composição atômica). */
  const nucleoNa = (tx, cx) => {
    const bt = baseNaTransacao(b, tx, cx);
    return { ...operacoesDeVendas(bt), ...operacoesEconomicas(bt), ...operacoesDeCaixa(bt) };
  };

  // ------------------------------------------------------------------------------------- interpretação por fonte
  async function propostasDeVendas(tx, cx, registros, g) {
    const saida = [];
    const config = await tx.buscarPorChave(cx, TIPO.CONFIGURACAO_UNIDADE, "unidade");
    for (const r of registros.filter((x) => x.tipoRegistro === "PEDIDO")) {
      const d = r.dados;
      if (d.cancelado) continue; // cancelado não forma venda; permanece no registro de origem
      // Doc 38/39: iFood e 99Food têm faturamento SÓ pelas fontes oficiais. O pedido fica no registro (conferência), sem venda.
      if (CANAIS_SO_PELA_FONTE_OFICIAL.includes(d.canal)) continue;
      const divergencias = [];
      const pagamentos = [];
      const descricoes = d.pagamentosOriginais ?? [d.formaOriginal].filter(Boolean);
      const dp = descricoes.length === 1 ? pagamentoDaDescricaoSaipos(descricoes[0]) : null;
      if (d.pagamentosOriginais && descricoes.length > 1) {
        divergencias.push({ codigo: "PAGAMENTO_MULTIPLO_SEM_VALOR", mensagem: `Pagamento com ${descricoes.length} formas ("${d.formaOriginal}") e sem o valor de cada uma: nada é dividido por suposição; o pagamento fica a conferir.` });
      } else if (dp && (!dp.canais || dp.canais.includes(d.canal))) {
        const base = { forma: dp.forma, valorCentavos: r.valorCentavos, descricaoOriginal: descricoes[0] };
        if (dp.caixa) pagamentos.push({ ...base, ...(g.contaCaixaId ? { contaId: g.contaCaixaId } : {}) });
        else if (dp.adquirente) {
          // Operadora pela DATA da venda: única ativa decide; duas ativas → conferência; nenhuma operadora de CARTÃO cadastrada → Stone (de-para da loja).
          const op = operadoraNaData({ config, data: r.dataReferencia, forma: dp.forma, processadores: ["STONE", "PAGBANK", "MAQUINA_TERCEIROS"] });
          const cadastradas = (Array.isArray(config?.operadoras) ? config.operadoras : []).some((o) => ["STONE", "PAGBANK", "MAQUINA_TERCEIROS"].includes(o.processador));
          if (op.operadora) pagamentos.push({ ...base, processador: op.processador, operadora: op.operadora, bandeira: dp.bandeira });
          else if (!cadastradas && op.situacao === "SEM_OPERADORA") pagamentos.push({ ...base, processador: "STONE", bandeira: dp.bandeira });
          else divergencias.push({ codigo: op.situacao, mensagem: `"${descricoes[0]}" em ${r.dataReferencia}: ${op.candidatas.length ? `operadoras ativas ao mesmo tempo (${op.candidatas.join(", ")})` : "nenhuma operadora ativa"} — o pagamento fica a conferir.` });
        } else pagamentos.push({ ...base, processador: dp.processador });
      } else if (d.formaPagamento === "DINHEIRO") pagamentos.push({ forma: "DINHEIRO", valorCentavos: r.valorCentavos, ...(g.contaCaixaId ? { contaId: g.contaCaixaId } : {}) });
      else if (d.formaPagamento === "ONLINE_PLATAFORMA" && d.canal === "ANOTA_AI") pagamentos.push({ forma: "OUTRA", processador: "ANOTA_AI", valorCentavos: r.valorCentavos });
      else divergencias.push({ codigo: "PAGAMENTO_A_EVIDENCIAR", mensagem: `Forma "${d.formaOriginal}" sem processador identificado: o pagamento entra quando houver evidência (ex.: transação Stone).` });
      if (!d.canal) divergencias.push({ codigo: "CANAL_NAO_RECONHECIDO", mensagem: `Canal "${d.canalOriginal}" não reconhecido.` });
      if (d.descontoCentavos) divergencias.push({ codigo: "FINANCIADOR_DO_DESCONTO_NAO_COMPROVADO", mensagem: "A fonte não informa quem financia o desconto: dedução a classificar (nunca presumida da loja)." });
      if (d.canal === "IFOOD" && d.taxaEntregaCentavos) divergencias.push({ codigo: "TITULARIDADE_DA_TAXA_DE_ENTREGA_A_CONFIRMAR", mensagem: "Taxa de entrega em pedido iFood: confirmar se pertence à loja ou ao iFood antes de tratá-la como receita." });
      const receitaPropria = somar(d.itensCentavos, d.acrescimoCentavos, d.taxaEntregaCentavos);
      const composicao = {
        itensCentavos: d.itensCentavos, acrescimosCentavos: d.acrescimoCentavos, servicosCentavos: d.taxaEntregaCentavos,
        descontos: d.descontoCentavos ? [{ valorCentavos: d.descontoCentavos, financiador: "PENDENTE", descricao: "Desconto do pedido (financiador não informado pela fonte)" }] : [],
      };
      saida.push({
        operacao: OP.VENDA, registro: r, competencia: r.competencia, dataOperacao: r.dataReferencia, natureza: "RECEITA", valorCentavos: receitaPropria,
        categoriaSugerida: d.canal ? CATEGORIA_DE_VENDA[d.canal] : null,
        comando: {
          canal: d.canal, dataVenda: r.dataReferencia, brutoCentavos: receitaPropria, composicao, pagamentos, ...(pagamentos.length ? {} : { pagamentoParcial: true }),
          fonte: { sistema: "SAIPOS", idExterno: r.idExterno ?? r.chaveIdempotencia },
          descricao: r.idExterno ? `Pedido ${d.pedidoOriginal && d.idParceiro ? `${d.pedidoOriginal} (${d.canalOriginal})` : r.idExterno}` : `Ficha ${r.dataReferencia.split("-").reverse().join("/")} ${(d.hora ?? "").slice(0, 5)}`.trim(),
        },
        extras: { autorizacao: d.autorizacao ?? null }, divergencias,
        confianca: d.canal && pagamentos.length ? CONFIANCA.ALTA : CONFIANCA.MEDIA,
        estado: d.canal && !(d.canal === "IFOOD" && d.taxaEntregaCentavos) ? E.PROPOSTA : E.AGUARDANDO_REVISAO,
        justificativa: "Pedido do relatório de vendas por pedido: uma venda, um canal, uma receita.",
      });
    }
    // Relatório de FORMAS DE PAGAMENTO por dia: uma venda por dia × forma, com o canal, a forma e o processador do de-para
    // (deParaFormaSaipos). Valor = o que o consumidor pagou naquela forma. Forma fora do de-para (ex.: voucher de desconto)
    // não vira venda: fica pendência na importação. Nunca convive com pedidos nem agregado do mesmo dia (conflitoDeGranularidade).
    // O dia de HOJE ainda não fechou (o relatório traz um parcial): não vira venda; entra quando o relatório for reimportado.
    const hoje = b.hoje();
    for (const r of registros.filter((x) => x.tipoRegistro === "TOTAL_FORMA")) {
      const dp = deParaFormaSaipos(r.dados.formaOriginal);
      if (!dp) continue;
      for (const [dia, valor] of Object.entries(r.dados.porDia ?? {}).sort()) {
        if (!(valor > 0) || dia >= hoje) continue;
        const chaveForma = `forma-dia:${rotulo(r.dados.formaOriginal)}:${dia}`;
        const pagamentos = dp.forma ? [{ forma: dp.forma, valorCentavos: valor, ...(dp.processador ? { processador: dp.processador } : {}), ...(dp.caixa && g.contaCaixaId ? { contaId: g.contaCaixaId } : {}) }] : [];
        const divergencias = [];
        if (dp.revisar) divergencias.push({ codigo: "PAGAMENTO_A_IDENTIFICAR", mensagem: `Forma "${r.dados.formaOriginal}": venda sem forma de pagamento conhecida (fica a receber até ser identificada).` });
        if (dp.caixa && !g.contaCaixaId) divergencias.push({ codigo: "CAIXA_NAO_INFORMADO", mensagem: "Dinheiro sem caixa físico cadastrado: o recebimento fica pendente." });
        saida.push({
          operacao: OP.VENDA, registro: r, competencia: dia.slice(0, 7), dataOperacao: dia, natureza: "RECEITA", valorCentavos: valor,
          categoriaSugerida: CATEGORIA_DE_VENDA[dp.canal],
          comando: {
            canal: dp.canal, dataVenda: dia, brutoCentavos: valor, pagamentos, ...(pagamentos.length ? {} : { pagamentoParcial: true }),
            fonte: { sistema: "SAIPOS", idExterno: chaveForma }, descricao: `SAIPOS ${dia.split("-").reverse().join("/")}: ${r.dados.formaOriginal}${dp.descricao ? ` (${dp.descricao})` : ""}`,
          },
          origemChave: chaveForma, conteudo: hash(`${chaveForma}:${valor}`),
          extras: { granularidade: GRANULARIDADE_DIA_POR_FORMA, formaOriginal: r.dados.formaOriginal }, divergencias,
          confianca: dp.revisar ? CONFIANCA.BAIXA : CONFIANCA.ALTA, estado: dp.revisar ? E.AGUARDANDO_REVISAO : E.PROPOSTA,
          justificativa: "Relatório de formas de pagamento por dia: uma venda por dia e forma, com canal e processador do de-para da loja.",
        });
      }
    }
    for (const r of registros.filter((x) => x.tipoRegistro === "TOTAL_DIA")) {
      const d = r.dados;
      // METODOLOGIA: o valor do dia é LÍQUIDO de descontos quando itens + entrega + serviço + acréscimos − descontos = valor
      // (comprovado na exportação real). Só então a receita bruta é recuperável. Sem os componentes, ou se não fecha, o
      // significado do valor não está comprovado: o registro fica como CONTROLE, sem efeito econômico.
      const temComponentes = [d.itensCentavos, d.taxaEntregaCentavos, d.taxaServicoCentavos, d.acrescimosCentavos, d.descontosCentavos].every((v) => Number.isSafeInteger(v));
      const bruto = temComponentes ? somar(d.itensCentavos, d.taxaEntregaCentavos, d.taxaServicoCentavos, d.acrescimosCentavos) : null;
      const metodologia = temComponentes && subtrair(bruto, d.descontosCentavos) === r.valorCentavos ? "VALOR_LIQUIDO_COMPOSICAO_COMPROVADA" : "DESCONHECIDA";
      const divergencias = [];
      if (metodologia === "DESCONHECIDA") divergencias.push({ codigo: "METODOLOGIA_DESCONHECIDA", mensagem: "Não se comprova se o valor do dia é bruto ou líquido: registro mantido só como controle agregado, sem efeito econômico." });
      if (temComponentes && d.descontosCentavos) divergencias.push({ codigo: "FINANCIADOR_DO_DESCONTO_NAO_COMPROVADO", mensagem: "Descontos do dia sem financiador informado: dedução a classificar." });
      saida.push({
        operacao: OP.VENDA_AGREGADA, registro: r, competencia: r.competencia, dataOperacao: r.dataReferencia, natureza: "RECEITA", valorCentavos: r.valorCentavos,
        categoriaSugerida: CATEGORIA_VENDA_AGREGADA,
        comando: { data: r.dataReferencia, metodologia, receitaBrutaCentavos: bruto, descontosCentavos: d.descontosCentavos ?? null, valorCentavos: r.valorCentavos, quantidadeVendas: d.quantidadeVendas ?? null },
        extras: {}, divergencias, confianca: metodologia === "DESCONHECIDA" ? CONFIANCA.BAIXA : CONFIANCA.MEDIA, estado: metodologia === "DESCONHECIDA" ? E.AGUARDANDO_EVIDENCIA : E.PROPOSTA,
        justificativa: "Relatório AGREGADO por dia: vira receita agregada sem canal, pedido ou forma de pagamento; nada é distribuído por suposição.",
      });
    }
    // doc 34: TOTAL DO PERÍODO POR CANAL (relatório de canais / desempenho por atendente). Uma receita agregada por canal,
    // datada no último dia do período, sem pedido nem forma de pagamento inventados. Nunca convive com pedidos do mesmo
    // canal nem com o agregado diário (sem canal) no período — a aplicação recusa (conflitoDeGranularidade).
    const totaisPorCanal = registros.filter((x) => x.tipoRegistro === "TOTAL_CANAL");
    // Financeiro 3.0 (02/12): o 76 do SWF NÃO imprime o período — vale o período declarado na importação. Prova pelo 45
    // (análise de faturamento POR DIA, todos os canais): Σ "Total" do 45 nos dias declarados = total do arquivo 76.
    const prova76 = totaisPorCanal.some((x) => x.dados?.sistema === "SWF") ? await provaDoPeriodo76(tx, cx, totaisPorCanal.filter((x) => x.dados?.sistema === "SWF")) : null;
    const aplicadasPorPeriodo = prova76 ? (await tx.listar(cx, TIPO.PROPOSTA, { onde: { operacao: OP.VENDA_AGREGADA, estado: E.APLICADA } }))
      .filter((x) => x.comando?.metodologia === "TOTAL_DO_PERIODO_POR_CANAL" && x.tipoRelatorio === SWF_CANAIS) : [];
    for (const r of totaisPorCanal) {
      if (CANAIS_SO_PELA_FONTE_OFICIAL.includes(r.dados.canal)) continue; // iFood/99Food: só pela fonte oficial (doc 38/39)
      const d = r.dados;
      let inicio = d.periodoInicio ?? r.dataReferencia;
      const fim = d.periodoFim ?? r.dataReferencia;
      let valor = r.valorCentavos;
      const divergencias = [{ codigo: "TOTAL_DO_PERIODO_SEM_PEDIDOS", mensagem: `Total de ${inicio} a ${fim} por canal: valor como informado pela fonte (líquido de descontos quando a fonte assim o apura); sem pedidos, formas ou descontos por canal.` }];
      if (d.canalDeduzidoDoAtendente) divergencias.push({ codigo: "CANAL_DEDUZIDO_DO_ATENDENTE", mensagem: `Atendente "${d.canalOriginal}" sem integração: tratado como Balcão.` });
      if (!d.canal) divergencias.push({ codigo: "CANAL_NAO_RECONHECIDO", mensagem: `Canal "${d.canalOriginal}" não reconhecido.` });
      let revisar = !d.canal;
      let complementoDe = null;
      if (prova76 && d.sistema === "SWF") {
        if (prova76.situacao === "NAO_CONFERE") { revisar = true; divergencias.push({ codigo: "PERIODO_DECLARADO_NAO_CONFERE", mensagem: prova76.mensagem }); }
        else if (prova76.situacao === "NAO_COMPROVADO") divergencias.push({ codigo: "PERIODO_DECLARADO_NAO_COMPROVADO", mensagem: prova76.mensagem });
        // Relatório ACUMULADO: o mesmo canal já tem receita aplicada de períodos contíguos começando no mesmo dia → só a diferença
        // entra, como complemento dos dias novos. Nada é cancelado (baixas, conciliações e documentos da receita anterior ficam).
        const cadeia = cadeiaAplicada(aplicadasPorPeriodo.filter((x) => x.comando.canal === d.canal), inicio);
        if (cadeia) {
          if (cadeia.ate >= fim) {
            if (cadeia.ate === fim && cadeia.valorCentavos === valor) continue; // mesmo período e mesmo valor: já reconhecido
            revisar = true;
            divergencias.push({ codigo: cadeia.ate === fim ? "ALTERACAO_RETROATIVA" : "RELATORIO_DESATUALIZADO", mensagem: cadeia.ate === fim
              ? `O período ${inicio} a ${fim} já tem ${formatarBRL(cadeia.valorCentavos)} reconhecidos e o relatório traz ${formatarBRL(valor)}: alteração retroativa — decidir antes de aplicar.`
              : `Já há receita reconhecida até ${cadeia.ate}: este relatório (até ${fim}) é mais antigo e não altera nada sem decisão.` });
          } else {
            complementoDe = { periodoInicio: inicio, periodoFim: cadeia.ate, valorReconhecidoCentavos: cadeia.valorCentavos, propostas: cadeia.ids };
            valor = valor - cadeia.valorCentavos;
            inicio = proximoDia(cadeia.ate);
            if (valor < 0) { revisar = true; divergencias.push({ codigo: "ALTERACAO_RETROATIVA", mensagem: `O acumulado é menor que o já reconhecido até ${cadeia.ate}: houve alteração retroativa — decidir antes de aplicar.` }); }
            const anterior = prova76.anteriorAte?.(cadeia.ate);
            if (anterior === false) { revisar = true; divergencias.push({ codigo: "ALTERACAO_RETROATIVA", mensagem: `Os dias ${complementoDe.periodoInicio} a ${cadeia.ate} mudaram na análise de faturamento (45) depois de reconhecidos: decidir antes de aplicar o complemento.` }); }
            divergencias.push({ codigo: "COMPLEMENTO_DE_PERIODO_ACUMULADO", mensagem: `Relatório acumulado ${complementoDe.periodoInicio} a ${fim}: entra só a diferença dos dias ${inicio} a ${fim} (já reconhecido até ${cadeia.ate}).` });
          }
        }
      }
      if (valor === 0 && complementoDe) continue;
      saida.push({
        operacao: OP.VENDA_AGREGADA, registro: r, competencia: r.competencia, dataOperacao: fim, natureza: "RECEITA", valorCentavos: valor,
        categoriaSugerida: d.canal ? CATEGORIA_DE_VENDA[d.canal] : CATEGORIA_VENDA_AGREGADA,
        comando: { data: fim, periodoInicio: inicio, periodoFim: fim, canal: d.canal ?? null, metodologia: "TOTAL_DO_PERIODO_POR_CANAL", receitaBrutaCentavos: valor, descontosCentavos: 0, valorCentavos: valor, quantidadeVendas: complementoDe ? null : d.quantidade ?? null, ...(complementoDe ? { complementoDe } : {}) },
        extras: {}, divergencias, confianca: d.canal && !revisar ? CONFIANCA.MEDIA : CONFIANCA.BAIXA, estado: revisar ? E.AGUARDANDO_REVISAO : E.PROPOSTA,
        justificativa: complementoDe
          ? "Relatório ACUMULADO de totais por canal: só a diferença sobre o período já reconhecido vira receita (dias novos); a receita anterior fica como está."
          : "Relatório de TOTAIS POR CANAL do período: uma receita agregada por canal, sem pedidos; substituível pelos pedidos quando houver o relatório detalhado.",
      });
    }
    return saida;
  }

  /** Receita já aplicada do canal em períodos CONTÍGUOS a partir de `inicio` → { ate, valorCentavos, ids } ou null. */
  function cadeiaAplicada(aplicadas, inicio) {
    const porInicio = new Map();
    for (const x of aplicadas) { const k = x.comando.periodoInicio; (porInicio.get(k) ?? porInicio.set(k, []).get(k)).push(x); }
    let dia = inicio; let ate = null; let valor = 0; const ids = [];
    for (;;) {
      const lista = porInicio.get(dia);
      if (!lista?.length) break;
      if (lista.length > 1) return null; // dois reconhecimentos começando no mesmo dia: ambíguo, nada é presumido
      const x = lista[0];
      ate = x.comando.periodoFim; valor += x.comando.receitaBrutaCentavos; ids.push(x.id);
      dia = proximoDia(ate);
    }
    return ate ? { ate, valorCentavos: valor, ids } : null;
  }

  /**
   * Prova do período declarado do 76 (o arquivo não traz datas): Σ "Total" do 45 ativo nos dias declarados × Σ do 76 (todos os canais).
   * COMPROVADO (confere ao centavo) · NAO_CONFERE (bloqueia: período declarado errado ou relatório de outra loja/período) ·
   * NAO_COMPROVADO (falta o 45 de algum dia — segue como hoje, com o aviso). anteriorAte(dia): o 76 do período já reconhecido
   * ainda confere com o 45 até `dia`? (false = os dias antigos mudaram depois do reconhecimento).
   */
  async function provaDoPeriodo76(tx, cx, regs) {
    const inicio = regs[0].dados.periodoInicio; const fim = regs[0].dados.periodoFim;
    const total76 = regs.reduce((t, x) => t + x.valorCentavos, 0);
    const dias45 = new Map();
    for (const x of await tx.listar(cx, TIPO.REGISTRO_FONTE, { onde: { tipoRegistro: "TOTAL_DIA_TODOS_CANAIS", situacao: SITUACAO_REGISTRO_FONTE.ATIVO } })) {
      if (x.dados?.totalCentavos != null) dias45.set(x.dataReferencia, x.dados.totalCentavos);
    }
    const soma45 = (de, ate) => { let t = 0; for (let d = de; d <= ate; d = proximoDia(d)) { if (!dias45.has(d)) return null; t += dias45.get(d); } return t; };
    const s = soma45(inicio, fim);
    const brl = formatarBRL;
    const anteriores = await tx.listar(cx, TIPO.REGISTRO_FONTE, { onde: { tipoRegistro: "TOTAL_CANAL", situacao: SITUACAO_REGISTRO_FONTE.ATIVO } });
    const anteriorAte = (ate) => {
      const doPeriodo = anteriores.filter((x) => x.dados?.sistema === "SWF" && x.dados.periodoInicio === inicio && x.dados.periodoFim === ate);
      const s45 = soma45(inicio, ate);
      return !doPeriodo.length || s45 === null ? null : doPeriodo.reduce((t, x) => t + x.valorCentavos, 0) === s45;
    };
    if (s === null) return { situacao: "NAO_COMPROVADO", total76, anteriorAte, mensagem: `Sem a análise de faturamento (45) de todos os dias de ${inicio} a ${fim}: o período declarado do 76 não pôde ser comprovado.` };
    if (s !== total76) return { situacao: "NAO_CONFERE", total76, soma45: s, anteriorAte, mensagem: `O 76 soma ${brl(total76)} e a análise de faturamento (45) de ${inicio} a ${fim} soma ${brl(s)}: o período declarado não confere com o arquivo (confira as datas informadas na importação).` };
    return { situacao: "COMPROVADO", total76, soma45: s, anteriorAte, mensagem: null };
  }

  async function propostasStone(tx, cx, registros) {
    const vendasPropostas = await tx.listar(cx, TIPO.PROPOSTA, { onde: { operacao: OP.VENDA, estado: E.APLICADA } });
    const saida = [];
    for (const r of registros.filter((x) => x.tipoRegistro === "TRANSACAO" && x.dados.situacao === "APROVADA")) {
      const d = r.dados;
      const candidatas = [];
      for (const p of vendasPropostas.filter((v) => v.dataOperacao === r.dataReferencia)) {
        const vendaId = p.efeitos.find((e) => e.tipo === TIPO.VENDA)?.id;
        const venda = vendaId ? await tx.obter(cx, TIPO.VENDA, vendaId) : null;
        if (!venda || venda.situacao !== SITUACAO_VENDA.ATIVA) continue;
        const pendente = subtrair(subtrair(subtrair(venda.brutoCentavos, venda.descontosCentavos ?? 0), venda.devolvidoCentavos), venda.pagoCentavos);
        const porAutorizacao = d.autorizacao && p.autorizacao && p.autorizacao === d.autorizacao;
        if (porAutorizacao && pendente >= r.valorCentavos) candidatas.push({ vendaId, criterio: "AUTORIZACAO", forte: true });
        else if (pendente === r.valorCentavos) candidatas.push({ vendaId, criterio: "VALOR_PENDENTE_IGUAL_MESMO_DIA", forte: false });
      }
      const fortes = candidatas.filter((c) => c.forte);
      const escolhidas = fortes.length ? fortes : candidatas;
      const taxaMicros = Math.abs(d.mdrMicros ?? 0) + Math.abs(d.unificadoMicros ?? 0);
      const antecipacaoMicros = Math.abs(d.antecipacaoMicros ?? 0);
      const taxas = [];
      if (taxaMicros) taxas.push({ categoria: "TAXAS_STONE", valorCentavos: arredondar(taxaMicros), micros: taxaMicros });
      if (antecipacaoMicros) taxas.push({ categoria: "TAXAS_ANTECIPACAO", valorCentavos: arredondar(antecipacaoMicros), micros: antecipacaoMicros });
      const divergencias = taxas.filter((t) => t.micros % 10000 !== 0).map((t) => ({ codigo: "ARREDONDAMENTO_DE_TAXA", mensagem: `Taxa ${t.categoria} com fração de centavo: ${t.micros} milionésimos → ${t.valorCentavos} centavos (meio para cima).` }));
      let estado = E.PROPOSTA;
      let confianca = CONFIANCA.ALTA;
      if (!escolhidas.length) { estado = E.AGUARDANDO_EVIDENCIA; confianca = CONFIANCA.BAIXA; divergencias.push({ codigo: "SEM_PEDIDO_CORRESPONDENTE", mensagem: "Transação preservada sem venda correspondente: nenhuma venda é criada a partir da Stone." }); }
      else if (escolhidas.length > 1) { estado = E.AGUARDANDO_REVISAO; confianca = CONFIANCA.BAIXA; divergencias.push({ codigo: "VINCULO_AMBIGUO", mensagem: `${escolhidas.length} vendas possíveis: escolha manual exigida.` }); }
      else if (!escolhidas[0].forte) confianca = CONFIANCA.MEDIA;
      saida.push({
        operacao: OP.PAGAMENTO_STONE, registro: r, competencia: r.competencia, dataOperacao: r.dataReferencia, natureza: "RECEBIVEL_E_TAXAS", valorCentavos: r.valorCentavos,
        categoriaSugerida: "TAXAS_STONE",
        comando: { vendaId: escolhidas.length === 1 ? escolhidas[0].vendaId : null, forma: produtoParaForma[d.produto] ?? "OUTRA", processador: "STONE", valorCentavos: r.valorCentavos, dataPagamento: r.dataReferencia, fonte: { sistema: "STONE", idExterno: r.idExterno }, taxas, documentoId: r.documentoId },
        extras: { candidatas: escolhidas }, duplicidades: escolhidas.length > 1 ? escolhidas.map((c) => ({ tipo: "VENDA", id: c.vendaId, criterio: c.criterio })) : [],
        divergencias, confianca, estado,
        justificativa: "Transação Stone é evidência de PAGAMENTO de venda já existente: gera o recebível (bruto) e as taxas informadas como despesa de recebimento; não cria venda nem prova depósito.",
      });
    }
    return saida;
  }

  function propostasFoody(registros, imp) {
    const porEntregador = new Map();
    for (const r of registros.filter((x) => x.tipoRegistro === "ENTREGA")) porEntregador.set(r.dados.entregador, [...(porEntregador.get(r.dados.entregador) ?? []), r]);
    return [...porEntregador].map(([entregador, lista]) => {
      const devidas = lista.filter((r) => r.dados.devido);
      const rejeitadas = lista.filter((r) => r.dados.situacao === "TAXA_REJEITADA");
      const valor = devidas.reduce((s, r) => somar(s, r.valorCentavos), 0);
      return {
        operacao: OP.OBRIGACAO_ENTREGADOR, registro: lista[0], registros: lista, competencia: imp.periodoFim.slice(0, 7), dataOperacao: imp.periodoFim, natureza: "DESPESA", valorCentavos: valor,
        categoriaSugerida: "ENTREGADORES_PROPRIOS",
        comando: { entregador, valorOriginalCentavos: valor, categoria: "ENTREGADORES_PROPRIOS", competencia: imp.periodoFim.slice(0, 7), dataEmissao: imp.periodoFim, vencimento: imp.periodoFim, descricao: `Entregas de ${imp.periodoInicio} a ${imp.periodoFim}` },
        extras: { entregador, pedidos: devidas.map((r) => r.idExterno), taxasRejeitadas: rejeitadas.map((r) => r.idExterno), canceladas: lista.filter((r) => r.dados.situacao === "CANCELADA").map((r) => r.idExterno), periodo: [imp.periodoInicio, imp.periodoFim] },
        divergencias: [{ codigo: "VENCIMENTO_A_CONFIRMAR", mensagem: "Vencimento adotado = fim do período apurado (regra de pagamento dos entregadores a confirmar)." }],
        confianca: imp.compatibilidade === "AMOSTRA_REAL" ? CONFIANCA.ALTA : CONFIANCA.MEDIA, estado: valor > 0 ? E.PROPOSTA : E.AGUARDANDO_REVISAO,
        justificativa: "Valor DEVIDO ao entregador pelas entregas válidas do período (canceladas e taxas rejeitadas fora). O relatório não prova pagamento.",
      };
    });
  }

  /**
   * 04/12 — pagamentos e recebimentos JÁ registrados na conta do extrato (manuais, do MOVA, baixas), ainda não conciliados com
   * outra linha de extrato, com os nomes dos favorecidos das contas que pagaram. Base da correspondência extrato × pagamento.
   */
  async function propostasUnicredComPagamentos(tx, cx, registros, g, imp) {
    const linhas = registros.filter((x) => x.tipoRegistro === "LANCAMENTO_BANCARIO");
    const classes = new Map();
    if (g.contaBancariaId && linhas.length) {
      const pagamentos = await pagamentosDaConta(tx, cx, g.contaBancariaId);
      const r = classificarExtrato(linhas.map((l) => ({ id: l.id, data: l.dataReferencia, sentido: l.dados.sentido, valorCentavos: Math.abs(l.valorCentavos), historico: l.dados.historico })), pagamentos);
      for (const x of r) classes.set(x.linha.id, x);
    }
    return propostasUnicred(linhas, g, imp, classes);
  }

  function propostasUnicred(registros, g, imp, classes = new Map()) {
    return registros.filter((x) => x.tipoRegistro === "LANCAMENTO_BANCARIO").map((r) => {
      const d = r.dados;
      const divergencias = [];
      const corr = classes.get(r.id);
      const comPagamento = corr && CLASSES_COM_PAGAMENTO.includes(corr.classe);
      if (comPagamento) divergencias.push({ codigo: `PAGAMENTO_EXISTENTE_${corr.classe}`, mensagem: `${ROTULO_CLASSE_EXTRATO[corr.classe]} com ${corr.movimentacaoIds.length} movimentação(ões) já registrada(s) nesta conta: vincule ao pagamento existente em vez de criar outra ${d.sentido === "SAIDA" ? "saída" : "entrada"}.` });
      if (d.categoriaSugerida === "EMPRESTIMO") divergencias.push({ codigo: "PRINCIPAL_E_JUROS_NAO_SEPARADOS", mensagem: "Parcela de empréstimo: principal (patrimonial) e juros (despesa financeira) exigem o contrato/demonstrativo; nada é classificado como despesa." });
      if (!g.contaBancariaId) divergencias.push({ codigo: "CONTA_NAO_INFORMADA", mensagem: "Informe a conta bancária do extrato para formar a movimentação." });
      return {
        operacao: OP.MOVIMENTACAO_BANCARIA, registro: r, competencia: r.competencia, dataOperacao: r.dataReferencia, natureza: "MOVIMENTACAO", valorCentavos: r.valorCentavos,
        categoriaSugerida: d.categoriaSugerida,
        comando: {
          contaId: g.contaBancariaId, dataEfetiva: r.dataReferencia, sentido: d.sentido, valorCentavos: r.valorCentavos,
          natureza: d.sentido === "ENTRADA" ? "RECEBIMENTO" : "PAGAMENTO", descricao: d.historico.slice(0, 200), documentoId: r.documentoId,
          fonte: { sistema: "UNICRED", idExterno: hash(r.chaveIdempotencia) },
        },
        extras: { categoriaBancaria: d.categoriaSugerida, saldoInformadoCentavos: d.saldoAposCentavos, historicoCompleto: d.historico, pagina: d.pagina ?? null,
          correspondenciaComPagamento: corr ? { classe: corr.classe, movimentacaoIds: corr.movimentacaoIds, evidencias: corr.evidencias, favorecido: corr.favorecido, documento: corr.documento } : null },
        divergencias, confianca: comPagamento ? CONFIANCA.BAIXA : imp.compatibilidade === "AMOSTRA_REAL" ? CONFIANCA.ALTA : CONFIANCA.MEDIA, estado: g.contaBancariaId && !comPagamento ? E.PROPOSTA : E.AGUARDANDO_REVISAO,
        justificativa: "Movimentação da conta conforme o extrato: sem receita, despesa, venda ou obrigação automáticas; classificação é posterior.",
      };
    });
  }

  /**
   * Regra DETERMINÍSTICA de correspondência entre um efeito importado anterior ao corte e as posições de abertura:
   *   1. mesmo devedor/credor (processador; entregador pelo nome) E identificador igual (pedido, Stone ID, autorização,
   *      ID do repasse ou documento) → COBERTO_POR_TITULO_ANTERIOR;
   *   2. mesmo devedor/credor E mesmo valor → CORRESPONDENCIA_POSSIVEL (confirmação humana);
   *   3. nada disso → SEM_CORRESPONDENCIA.
   * Em qualquer caso a proposta vai para a conferência e NUNCA é aplicada (o título já é, ou deveria ser, posição de
   * abertura); a resolução é rejeitá-la com justificativa, ou registrar o título anterior que faltou.
   */
  async function correspondenciaComAbertura(tx, cx, r) {
    const ids = new Set([r.registro?.idExterno, r.extras?.autorizacao, r.registro?.dados?.autorizacao, ...(r.extras?.pedidos ?? [])].filter(Boolean).map(normalizarId));
    let candidatos = [];
    if (r.operacao === OP.OBRIGACAO_ENTREGADOR) {
      const lancs = (await tx.listar(cx, TIPO.LANCAMENTO, { onde: { categoria: CATEGORIA_TITULOS_ANTERIORES } })).filter((l) => l.situacao === "ATIVO");
      for (const l of lancs) {
        for (const o of await tx.listar(cx, TIPO.OBRIGACAO, { onde: { lancamentoId: l.id } })) {
          const credor = o.contraparteId ? await tx.obter(cx, TIPO.CONTRAPARTE, o.contraparteId) : null;
          if (normalizarNome(credor?.nome) === normalizarNome(r.comando.entregador)) candidatos.push({ tipo: TIPO.OBRIGACAO, id: o.id, identificador: o.identificador ?? null, valorCentavos: o.valorBaseCentavos });
        }
      }
    } else {
      const processador = r.operacao === OP.PAGAMENTO_STONE ? "STONE" : (r.comando.pagamentos ?? []).find((x) => x.processador)?.processador ?? null;
      if (processador) {
        candidatos = (await tx.listar(cx, TIPO.RECEBIVEL)).filter((x) => x.anteriorAAbertura && x.processador === processador && x.situacao !== SITUACAO_TITULO.CANCELADA)
          .map((x) => ({ tipo: TIPO.RECEBIVEL, id: x.id, identificador: x.identificador ?? null, valorCentavos: x.valorBaseCentavos }));
      }
    }
    const cobertos = candidatos.filter((x) => x.identificador && ids.has(normalizarId(x.identificador)));
    const possiveis = cobertos.length ? [] : candidatos.filter((x) => x.valorCentavos === r.valorCentavos);
    const classificacao = cobertos.length ? CORRESPONDENCIA_ABERTURA.COBERTO : possiveis.length ? CORRESPONDENCIA_ABERTURA.POSSIVEL : CORRESPONDENCIA_ABERTURA.SEM;
    return { classificacao, titulos: (cobertos.length ? cobertos : possiveis).map(({ tipo, id }) => ({ tipo, id })) };
  }

  /** Aplica a barreira ao rascunho: anterior ao corte → conferência, com a correspondência calculada. */
  async function barreiraDaAbertura(tx, cx, abertura, r) {
    if (!anteriorAoCorte(abertura, r)) return r;
    const correspondencia = await correspondenciaComAbertura(tx, cx, r);
    const mensagem = {
      [CORRESPONDENCIA_ABERTURA.COBERTO]: "Já representado por título anterior à abertura (mesmo identificador): rejeite esta proposta; o título de abertura segue valendo.",
      [CORRESPONDENCIA_ABERTURA.POSSIVEL]: "Possível título anterior à abertura (mesmo devedor e valor): confira o documento e rejeite esta proposta se for o mesmo.",
      [CORRESPONDENCIA_ABERTURA.SEM]: "Nenhum título de abertura correspondente: se o valor estava em aberto na data de corte, registre-o como título anterior; se já estava liquidado, rejeite.",
    }[correspondencia.classificacao];
    return {
      ...r, estado: E.AGUARDANDO_REVISAO, confianca: CONFIANCA.BAIXA,
      divergencias: [...r.divergencias, { codigo: "ANTERIOR_A_ABERTURA", mensagem: `Data até o corte da abertura (${abertura.dataDeCorte}). ${mensagem}` }],
      extras: { ...r.extras, correspondenciaAbertura: correspondencia },
    };
  }
  const recusarAnteriorAoCorte = async (tx, cx, p) => {
    const abertura = await tx.buscarPorChave(cx, TIPO.ABERTURA, "abertura");
    if (anteriorAoCorte(abertura, p)) {
      falhar(CODIGO.OPERACAO_INVALIDA, `Efeito anterior ao corte da abertura (${abertura.dataDeCorte}): já é posição de abertura. Rejeite a proposta ou registre o título anterior.`, { motivo: "ANTERIOR_A_ABERTURA" });
    }
  };

  // ------------------------------------------------------------------------------------- persistência das propostas
  /** Origem e chave de idempotência da proposta: só do rascunho (a barreira da abertura não os altera) — por isso podem ser calculadas antes. */
  function identidadeDaProposta(imp, rascunho) {
    const registros = rascunho.registros ?? [rascunho.registro];
    const origemChave = rascunho.origemChave ?? (rascunho.operacao === OP.OBRIGACAO_ENTREGADOR ? `entregador:${rascunho.comando.entregador}:${imp.periodoInicio}:${imp.periodoFim}` : rascunho.registro.chaveIdempotencia);
    const conteudo = rascunho.conteudo ?? hash(registros.map((r) => r.impressao).join("|"));
    return { registros, origemChave, chave: `proposta:${rascunho.operacao}:${hash(origemChave)}:${conteudo}` };
  }

  /**
   * #267 — pré-carrega, em poucas consultas, o que `persistir` procuraria uma proposta por vez: as chaves de idempotência (uma
   * consulta) e as propostas anteriores de cada origem ainda sem proposta (uma consulta por operação, em lotes). Só otimização de
   * leitura: as regras e o resultado são os mesmos; sem o recurso (transação comum) cada proposta lê como antes.
   */
  async function precarregarParaPersistir(tx, cx, imp, rascunhos) {
    if (!tx.carregarPorChaves || !tx.precarregarListasPorLista || !rascunhos.length) return;
    const ident = rascunhos.map((r) => identidadeDaProposta(imp, r));
    await tx.carregarPorChaves(cx, TIPO.PROPOSTA, ident.map((i) => i.chave));
    const novas = new Map();
    for (let i = 0; i < rascunhos.length; i += 1) {
      if (await tx.buscarPorChave(cx, TIPO.PROPOSTA, ident[i].chave)) continue; // já existe: não precisa das anteriores
      const lista = novas.get(rascunhos[i].operacao) ?? new Set();
      lista.add(ident[i].origemChave);
      novas.set(rascunhos[i].operacao, lista);
    }
    for (const [operacao, origens] of novas) await tx.precarregarListasPorLista(cx, TIPO.PROPOSTA, { operacao }, "origemChave", [...origens]);
  }

  async function persistir(tx, cx, imp, rascunho, contagem) {
    const { registros, origemChave, chave } = identidadeDaProposta(imp, rascunho);
    const mesma = await tx.buscarPorChave(cx, TIPO.PROPOSTA, chave);
    if (mesma) {
      // REAVALIAÇÃO: proposta ainda não decidida acompanha evidência nova (ex.: venda que passou a casar com a transação).
      // Aprovada/aplicada/final não muda de conteúdo.
      const novo = { comando: rascunho.comando, estado: rascunho.estado, confianca: rascunho.confianca, divergencias: rascunho.divergencias, duplicidades: rascunho.duplicidades ?? [], candidatas: rascunho.extras?.candidatas ?? mesma.candidatas ?? null };
      const atual = { comando: mesma.comando, estado: mesma.estado, confianca: mesma.confianca, divergencias: mesma.divergencias, duplicidades: mesma.duplicidades, candidatas: mesma.candidatas ?? null };
      if ([E.PROPOSTA, E.AGUARDANDO_EVIDENCIA, E.AGUARDANDO_REVISAO].includes(mesma.estado) && JSON.stringify(novo) !== JSON.stringify(atual)) {
        await b.alterar(tx, cx, TIPO.PROPOSTA, mesma, novo, EVENTO_HISTORICO.CORRECAO, "Proposta reavaliada com a evidência disponível.");
        contagem.reavaliadas += 1;
      } else contagem.existentes += 1;
      return;
    }
    // Só as propostas da MESMA origem (filtro resolvido no banco; antes da 06C eram lidas todas as da operação a cada proposta).
    const anteriores = (await tx.listar(cx, TIPO.PROPOSTA, { onde: { operacao: rascunho.operacao, origemChave } })).filter((p) => p.estado !== E.SUBSTITUIDA && p.estado !== E.REJEITADA);
    const duplicidades = [...(rascunho.duplicidades ?? [])];
    let estado = rascunho.estado;
    for (const a of anteriores.filter((x) => x.estado === E.APLICADA)) {
      duplicidades.push({ tipo: "EFEITO_ANTERIOR_APLICADO", propostaId: a.id, mensagem: "A fonte foi retificada: reveja e reverta o efeito anterior antes de aplicar." });
      estado = E.AGUARDANDO_REVISAO;
    }
    const nova = await b.criar(tx, cx, TIPO.PROPOSTA, {
      operacao: rascunho.operacao, estado, fonte: imp.fonte, tipoRelatorio: imp.tipoRelatorio, importacaoId: imp.id,
      documentoIds: [...new Set(registros.map((r) => r.documentoId))], registroIds: registros.map((r) => r.id), competencia: rascunho.competencia,
      dataOperacao: rascunho.dataOperacao, natureza: rascunho.natureza, valorCentavos: rascunho.valorCentavos, categoriaSugerida: rascunho.categoriaSugerida,
      comando: rascunho.comando, duplicidades, divergencias: rascunho.divergencias, confianca: rascunho.confianca, justificativa: rascunho.justificativa,
      efeitos: [], decididoPor: null, decididoEm: null, substituidaPorId: null, chaveIdempotencia: chave, impressao: null,
      ...rascunho.extras, origemChave,
    });
    for (const a of anteriores.filter((x) => x.estado !== E.APLICADA)) {
      await b.alterar(tx, cx, TIPO.PROPOSTA, a, { estado: E.SUBSTITUIDA, substituidaPorId: nova.id }, EVENTO_HISTORICO.SUBSTITUICAO, "Fonte retificada.");
      contagem.substituidas += 1;
    }
    contagem.criadas += 1;
    contagem.porEstado[estado] = (contagem.porEstado[estado] ?? 0) + 1;
  }

  /**
   * Conflito de granularidade: nunca duas receitas do mesmo fato. Agregado × por pedido do MESMO dia (como antes) e, doc 34,
   * TOTAL DO PERÍODO POR CANAL × (pedidos daquele canal no período | agregado diário sem canal no período | outro total do
   * mesmo canal com período sobreposto).
   */
  /**
   * Proposta de VENDA cuja venda foi CANCELADA não bloqueia mais nada: o faturamento que ela representava saiu (cancelamento
   * lógico, com histórico). É o que permite corrigir uma importação por forma de pagamento reimportando por pedido (doc 45 §7).
   * Proposta sem venda própria (agregada, total do período) continua valendo como antes.
   */
  /** `lida`: a proposta já lida NESTA transação, depois das travas (evita reler o mesmo registro). */
  async function aprovarNaTransacao(cx, tx, c, lida = null) {
    const p = lida ?? await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, c.propostaId, "Proposta");
    if (p.estado === E.APROVADA) return p;
    if (FINAIS.includes(p.estado)) falhar(CODIGO.TRANSICAO_INVALIDA, "Proposta já decidida.", { estado: p.estado });
    if (p.estado === E.AGUARDANDO_EVIDENCIA) falhar(CODIGO.TRANSICAO_INVALIDA, "Falta evidência: a proposta não pode ser aprovada assim.");
    if (p.estado === E.AGUARDANDO_REVISAO && !c.justificativa) falhar(CODIGO.TRANSICAO_INVALIDA, "Proposta em revisão exige justificativa para aprovar.");
    for (const d of p.duplicidades.filter((x) => x.tipo === "EFEITO_ANTERIOR_APLICADO")) {
      const anterior = await tx.obter(cx, TIPO.PROPOSTA, d.propostaId);
      if (anterior?.estado === E.APLICADA) falhar(CODIGO.TRANSICAO_INVALIDA, "Reverta o efeito da proposta anterior (fonte retificada) antes de aprovar esta.");
    }
    if (p.operacao === OP.PAGAMENTO_STONE && !p.comando.vendaId) falhar(CODIGO.TRANSICAO_INVALIDA, "Vínculo ambíguo ou ausente: a proposta não indica uma venda.");
    await recusarAnteriorAoCorte(tx, cx, p);
    return b.alterar(tx, cx, TIPO.PROPOSTA, p, { estado: E.APROVADA, decididoPor: cx.usuarioId, decididoEm: b.agora() }, EVENTO_HISTORICO.MUDANCA_ESTADO, c.justificativa);
  }

  /** doc 34: receitas de venda da competência em fila (o total do período cobre vários dias), depois a do dia. */
  async function travarParaAplicar(cx, tx, propostaId) {
    const previa = await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, propostaId, "Proposta");
    if ([OP.VENDA, OP.VENDA_AGREGADA, OP.PAGAMENTO_STONE].includes(previa.operacao)) await tx.travar(cx, `formacao-competencia:${previa.competencia}`, "EXCLUSIVA");
    await tx.travar(cx, `formacao-dia:${previa.dataOperacao}`, "EXCLUSIVA");
  }

  /** `lida`: a proposta já lida/atualizada NESTA transação; `corteConferido`: a barreira de corte já foi conferida nela. */
  async function aplicarNaTransacao(cx, tx, c, { lida = null, corteConferido = false } = {}) {
    const p = lida ?? await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, c.propostaId, "Proposta");
    if (p.estado === E.APLICADA) return { proposta: p, efeitos: p.efeitos, repetido: true };
    if (p.estado !== E.APROVADA) falhar(CODIGO.TRANSICAO_INVALIDA, "Só proposta aprovada pode ser aplicada.", { estado: p.estado });
    if (!corteConferido) await recusarAnteriorAoCorte(tx, cx, p); // aprovada ANTES de a abertura existir: a barreira vale na aplicação
    // A 99Food só fatura pelo relatório oficial: proposta antiga da SAIPOS nunca vira receita, em qualquer ordem de importação.
    if ([OP.VENDA, OP.VENDA_AGREGADA].includes(p.operacao) && p.comando?.canal === "NOVENTA_E_NOVE_FOOD") falhar(CODIGO.OPERACAO_INVALIDA, "Venda 99Food da SAIPOS é só conferência: o faturamento deste canal vem do relatório oficial da 99Food.", { propostaId: p.id });
    const conflito = await conflitoDeGranularidade(tx, cx, p);
    if (conflito?.motivo === "FATURAMENTO_PROVISORIO") falhar(CODIGO.CONFLITO_IDEMPOTENCIA, "Há faturamento manual provisório deste dia e canal: substitua-o (operação auditada) antes de aplicar a venda importada — nunca duas receitas do mesmo fato.", { vendaId: conflito.id, motivo: conflito.motivo });
    if (conflito) falhar(CODIGO.CONFLITO_IDEMPOTENCIA, "Já existe receita do mesmo dia pela outra granularidade (agregado × por pedido): reverta uma antes de aplicar a outra.", { propostaId: conflito.id });
    const efeitos = await aplicar(tx, cx, p);
    const aplicada = await b.alterar(tx, cx, TIPO.PROPOSTA, p, { estado: E.APLICADA, efeitos }, EVENTO_HISTORICO.MUDANCA_ESTADO, c.justificativa);
    return { proposta: aplicada, efeitos, repetido: false };
  }

  // 17/11/2026: as vendas das propostas são lidas numa consulta por lote de ids (antes, uma por proposta: em produção cada
  // leitura é uma ida ao banco e o conflito do dia chegava a ~55 leituras por proposta aplicada). Mesma regra.
  async function semVendaCancelada(tx, cx, lista) {
    const vendaDe = (x) => (x.operacao === OP.VENDA ? (x.efeitos ?? []).find((e) => e.tipo === TIPO.VENDA)?.id ?? null : null);
    const ids = [...new Set(lista.map(vendaDe).filter(Boolean))];
    const canceladas = new Set();
    for (let i = 0; i < ids.length; i += 500) {
      const lote = ids.slice(i, i + 500);
      const { itens } = await tx.paginar(cx, TIPO.VENDA, { em: { id: lote }, onde: { situacao: "CANCELADA" }, limite: lote.length });
      for (const v of itens) canceladas.add(v.id);
    }
    return lista.filter((x) => !canceladas.has(vendaDe(x)));
  }

  async function conflitoDeGranularidade(tx, cx, proposta) {
    if (![OP.VENDA, OP.VENDA_AGREGADA].includes(proposta.operacao)) return null;
    const outra = proposta.operacao === OP.VENDA ? OP.VENDA_AGREGADA : OP.VENDA;
    const aplicadas = await tx.listar(cx, TIPO.PROPOSTA, { onde: { operacao: outra, estado: E.APLICADA, dataOperacao: proposta.dataOperacao } });
    if (aplicadas[0]) return aplicadas[0];
    // Venda do dia por FORMA (relatório de formas) × venda por PEDIDO do mesmo dia: o mesmo faturamento por dois caminhos.
    // Doc 44: faturamento manual PROVISÓRIO do mesmo dia × canal bloqueia a venda importada até a substituição auditada.
    if (proposta.operacao === OP.VENDA && proposta.comando?.fonte?.sistema === "SAIPOS") {
      const provisoria = (await tx.listar(cx, TIPO.VENDA, { onde: { situacao: "ATIVA", canal: proposta.comando.canal, dataVenda: proposta.dataOperacao } }))
        .find((v) => v.dataVenda === proposta.dataOperacao && v.fonte?.sistema === "MANUAL" && String(v.fonte.idExterno ?? "").startsWith("faturamento-manual:"));
      if (provisoria) return { id: provisoria.id, motivo: "FATURAMENTO_PROVISORIO" };
    }
    if (proposta.operacao === OP.VENDA) {
      const porForma = (p) => p.granularidade === GRANULARIDADE_DIA_POR_FORMA;
      const mesmoDia = await semVendaCancelada(tx, cx, await tx.listar(cx, TIPO.PROPOSTA, { onde: { operacao: OP.VENDA, estado: E.APLICADA, dataOperacao: proposta.dataOperacao } }));
      const outraGranularidade = mesmoDia.find((x) => x.id !== proposta.id && porForma(x) !== porForma(proposta));
      if (outraGranularidade) return outraGranularidade;
    }
    // doc 38: o demonstrativo oficial do iFood cobre o canal iFood no período — nenhuma venda/agregado iFood convive com ele.
    if (proposta.comando?.canal === "IFOOD") {
      const dem = await demonstrativoIfoodQueCobre(tx, cx, proposta.comando.periodoInicio ?? proposta.dataOperacao) ?? await demonstrativoIfoodQueCobre(tx, cx, proposta.comando.periodoFim ?? proposta.dataOperacao);
      if (dem) return { id: dem.id };
    }
    const periodo = (p) => (p.operacao === OP.VENDA_AGREGADA && p.comando?.periodoInicio ? p.comando : null);
    const canalDe = (p) => (p.operacao === OP.VENDA ? p.comando?.canal ?? null : p.comando?.canal ?? null);
    const cobre = (per, data) => data >= per.periodoInicio && data <= per.periodoFim;
    // Desempenho (validação de 17/11/2026): sem período próprio (venda por pedido ou agregado do dia), só um TOTAL DO
    // PERÍODO já aplicado pode cobrir esta data — lista só os agregados aplicados (poucos) em vez de todas as vendas
    // aplicadas (crescia com o volume: 825 pedidos levavam minutos). Com período próprio, a busca completa continua.
    const meuPeriodo = periodo(proposta);
    const candidatos = meuPeriodo
      ? [...await tx.listar(cx, TIPO.PROPOSTA, { onde: { operacao: OP.VENDA, estado: E.APLICADA } }), ...await tx.listar(cx, TIPO.PROPOSTA, { onde: { operacao: OP.VENDA_AGREGADA, estado: E.APLICADA } })]
      : await tx.listar(cx, TIPO.PROPOSTA, { onde: { operacao: OP.VENDA_AGREGADA, estado: E.APLICADA } });
    const vendas = await semVendaCancelada(tx, cx, candidatos.filter((x) => x.id !== proposta.id && x.competencia === proposta.competencia));
    const meu = periodo(proposta);
    for (const x of vendas) {
      const dele = periodo(x);
      if (meu && dele) { if (canalDe(x) === canalDe(proposta) && dele.periodoInicio <= meu.periodoFim && meu.periodoInicio <= dele.periodoFim) return x; continue; }
      if (meu && cobre(meu, x.dataOperacao) && (x.operacao === OP.VENDA_AGREGADA || canalDe(x) === canalDe(proposta))) return x;
      if (dele && cobre(dele, proposta.dataOperacao) && (proposta.operacao === OP.VENDA_AGREGADA || canalDe(x) === canalDe(proposta))) return x;
    }
    return null;
  }

  /** Aprovar + aplicar UMA proposta dentro da transação corrente (travas, leitura, aprovação e aplicação). Usada pela operação individual e pelo lote. */
  async function aprovarEAplicarNaTransacao(cx, tx, c) {
    await travarParaAplicar(cx, tx, c.propostaId);
    const atual = await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, c.propostaId, "Proposta");
    if (atual.estado === E.APLICADA || atual.estado === E.APROVADA) return aplicarNaTransacao(cx, tx, { ...c, justificativa: null }, { lida: atual });
    // Aprovada agora, nesta transação: a barreira de corte acabou de ser conferida e o registro devolvido é o atual.
    const aprovada = await aprovarNaTransacao(cx, tx, c, atual);
    return aplicarNaTransacao(cx, tx, { ...c, justificativa: null }, { lida: aprovada, corteConferido: true });
  }

  async function aplicar(tx, cx, p) {
    const n = nucleoNa(tx, cx);
    const c = p.comando;
    const efeitos = [];
    if (p.operacao === OP.VENDA) {
      const r = await n.registrarVenda(cx, c);
      efeitos.push({ tipo: TIPO.VENDA, id: r.venda.id }, { tipo: TIPO.LANCAMENTO, id: r.lancamento.id }, ...r.recebiveis.map((x) => ({ tipo: TIPO.RECEBIVEL, id: x.id })), ...r.movimentacoes.map((x) => ({ tipo: TIPO.MOVIMENTACAO, id: x.id })));
    } else if (p.operacao === OP.VENDA_AGREGADA && c.metodologia === "TOTAL_DO_PERIODO_POR_CANAL") {
      // doc 34: total do período por canal — receita do canal, uma vez, rastreável à proposta e ao relatório.
      await b.exigirCompetenciaEditavel(tx, cx, p.competencia);
      if (!c.canal) falhar(CODIGO.OPERACAO_INVALIDA, "Total sem canal reconhecido não gera receita por canal.");
      const receita = await b.lancar(tx, cx, await b.categoriaDoSistema(tx, cx, CATEGORIA_DE_VENDA[c.canal]), {
        valorCentavos: c.receitaBrutaCentavos, moeda: "BRL", descricao: `Vendas ${c.canal} de ${c.periodoInicio} a ${c.periodoFim} (total do período, fonte agregada)`, dataOperacao: c.data, competencia: p.competencia,
        fonte: { sistema: ehRelatorioSwf(p.tipoRelatorio) ? "SWF" : p.fonte, idExterno: `periodo:${c.periodoInicio}:${c.periodoFim}:${c.canal}` }, canal: c.canal, origem: { tipo: TIPO.PROPOSTA, id: p.id },
      });
      efeitos.push({ tipo: TIPO.LANCAMENTO, id: receita.id });
    } else if (p.operacao === OP.VENDA_AGREGADA) {
      await b.exigirCompetenciaEditavel(tx, cx, p.competencia);
      const receita = await b.lancar(tx, cx, await b.categoriaDoSistema(tx, cx, CATEGORIA_VENDA_AGREGADA), {
        valorCentavos: c.receitaBrutaCentavos, moeda: "BRL", descricao: `Vendas agregadas do dia ${c.data} (fonte agregada)`, dataOperacao: c.data, competencia: p.competencia,
        fonte: { sistema: p.fonte, idExterno: `dia:${c.data}` }, canal: null, origem: { tipo: TIPO.PROPOSTA, id: p.id },
      });
      efeitos.push({ tipo: TIPO.LANCAMENTO, id: receita.id });
      if (c.metodologia !== "VALOR_LIQUIDO_COMPOSICAO_COMPROVADA") falhar(CODIGO.OPERACAO_INVALIDA, "Agregado com metodologia não comprovada não gera efeito econômico.");
      if (c.descontosCentavos > 0) {
        // Financiador dos descontos do dia não é informado: dedução A CLASSIFICAR (nunca presumida da loja). Uma única vez:
        // a receita é o bruto recuperado, então o valor líquido do relatório não sofre nova dedução.
        const deducao = await b.lancar(tx, cx, await b.categoriaDoSistema(tx, cx, CATEGORIA_DESCONTO_A_CLASSIFICAR), {
          valorCentavos: c.descontosCentavos, moeda: "BRL", descricao: `Descontos do dia ${c.data} (fonte agregada)`, dataOperacao: c.data, competencia: p.competencia,
          fonte: { sistema: p.fonte, idExterno: `dia:${c.data}:descontos` }, canal: null, origem: { tipo: TIPO.PROPOSTA, id: p.id },
        });
        efeitos.push({ tipo: TIPO.LANCAMENTO, id: deducao.id });
      }
    } else if (p.operacao === OP.PAGAMENTO_STONE) {
      if (!c.vendaId) falhar(CODIGO.OPERACAO_INVALIDA, "Transação sem venda vinculada: não há o que aplicar.");
      // doc 36: taxas desta importação já reconhecidas pelo total do período → aplicar por venda contaria a tarifa duas vezes.
      const doPeriodo = (await taxasDoPeriodo(tx, cx, p.importacaoId, p.competencia)).ativa;
      if (doPeriodo) falhar(CODIGO.CONFLITO_IDEMPOTENCIA, "As taxas Stone desta importação já estão na DRE pelo total do período: estorne-as (com justificativa) antes de aplicar por venda.", { lancamentoId: doPeriodo.id });
      const r = await n.registrarPagamentoDeVenda(cx, { vendaId: c.vendaId, forma: c.forma, processador: c.processador, valorCentavos: c.valorCentavos, dataPagamento: c.dataPagamento, fonte: c.fonte });
      efeitos.push({ tipo: TIPO.PAGAMENTO_VENDA, id: r.pagamento.id }, { tipo: TIPO.RECEBIVEL, id: r.recebivel.id });
      for (const t of c.taxas) {
        const a = await n.registrarAjuste(cx, { alvoTipo: "RECEBIVEL", alvoId: r.recebivel.id, valorCentavos: -t.valorCentavos, motivo: `Taxa informada pela Stone (${t.micros} milionésimos de real)`, categoria: t.categoria, documentoId: c.documentoId });
        efeitos.push({ tipo: TIPO.AJUSTE, id: a.ajuste.id }, { tipo: TIPO.LANCAMENTO, id: a.lancamento.id });
      }
    } else if (p.operacao === OP.OBRIGACAO_ENTREGADOR) {
      const chave = `contraparte:entregador:${hash(c.entregador.trim().toLowerCase())}`;
      let contraparte = await tx.buscarPorChave(cx, TIPO.CONTRAPARTE, chave);
      if (!contraparte) contraparte = await b.criar(tx, cx, TIPO.CONTRAPARTE, { tipo: "PRESTADOR", nome: c.entregador.slice(0, 120), chaveIdempotencia: chave, impressao: null });
      const r = await n.registrarObrigacao(cx, {
        contraparteId: contraparte.id, valorOriginalCentavos: c.valorOriginalCentavos, categoria: c.categoria, descricao: c.descricao, competencia: c.competencia,
        dataEmissao: c.dataEmissao, vencimento: c.vencimento, documentoIds: p.documentoIds, fonte: { sistema: p.fonte, idExterno: hash(p.origemChave) },
      });
      efeitos.push({ tipo: TIPO.CONTRAPARTE, id: contraparte.id }, ...r.obrigacoes.map((o) => ({ tipo: TIPO.OBRIGACAO, id: o.id })), { tipo: TIPO.LANCAMENTO, id: r.lancamento.id });
    } else if (p.operacao === OP.MOVIMENTACAO_BANCARIA) {
      if (!c.contaId) falhar(CODIGO.OPERACAO_INVALIDA, "Conta bancária não informada na proposta.");
      // 04/12: linha com pagamento correspondente já registrado nunca vira outra movimentação (seria o mesmo dinheiro duas vezes).
      const corr = p.correspondenciaComPagamento;
      if (corr && CLASSES_COM_PAGAMENTO.includes(corr.classe) && corr.decisao?.tipo !== "NOVA") {
        falhar(CODIGO.OPERACAO_INVALIDA, "Esta linha do extrato corresponde a pagamento já registrado: vincule ao pagamento existente (ou marque como movimentação nova, com justificativa).", { motivo: "PAGAMENTO_JA_REGISTRADO", classe: corr.classe });
      }
      const m = await n.registrarMovimentacao(cx, c);
      efeitos.push({ tipo: TIPO.MOVIMENTACAO, id: (m.movimentacao ?? m).id });
    }
    return efeitos;
  }

  return {
    /** Interpreta os registros de UMA importação concluída e cria propostas (sem nenhum efeito financeiro). */
    gerarPropostas(ctx, entrada) {
      const g = validarGeracao(entrada);
      // Transação em lote (#267): leituras em cache e gravações agrupadas; sem isolamento por proposta (falhou, falha tudo, como antes).
      return b.executarEmLote(ctx, ACAO.REGISTRAR, async (cx, tx) => {
        const imp = await b.obterOuFalhar(tx, cx, TIPO.IMPORTACAO, g.importacaoId, "Importação");
        if (!CONCLUIDAS.includes(imp.estado)) falhar(CODIGO.OPERACAO_INVALIDA, "Só uma importação concluída gera propostas.", { estado: imp.estado });
        await tx.travar(cx, `formacao:${imp.fonte}`, "EXCLUSIVA");
        const registros = await tx.listar(cx, TIPO.REGISTRO_FONTE, { onde: { importacaoId: imp.id, situacao: SITUACAO_REGISTRO_FONTE.ATIVO } });
        const porFonte = {
          SAIPOS: () => propostasDeVendas(tx, cx, registros, g), STONE: () => propostasStone(tx, cx, registros),
          FOODY: () => propostasFoody(registros, imp), UNICRED: () => propostasUnicredComPagamentos(tx, cx, registros, g, imp),
          // SWF (fonte OUTRO): só o relatório 76 forma propostas — e só do Balcão (iFood/99Food ficam de fora pela regra das
          // fontes oficiais). Os relatórios 03 e 45 são controle: nenhuma proposta.
          OUTRO: () => (imp.tipoRelatorio === SWF_CANAIS ? propostasDeVendas(tx, cx, registros.filter((r) => r.tipoRegistro === "TOTAL_CANAL"), g) : []),
        };
        const rascunhos = porFonte[imp.fonte] ? await porFonte[imp.fonte]() : [];
        const contagem = { criadas: 0, existentes: 0, reavaliadas: 0, substituidas: 0, porEstado: {} };
        const abertura = await tx.buscarPorChave(cx, TIPO.ABERTURA, "abertura");
        await precarregarParaPersistir(tx, cx, imp, rascunhos);
        for (const r of rascunhos) await persistir(tx, cx, imp, await barreiraDaAbertura(tx, cx, abertura, r), contagem);
        return { importacaoId: imp.id, ...contagem, semProposta: registros.length - new Set(rascunhos.flatMap((r) => (r.registros ?? [r.registro]).map((x) => x.id))).size };
      });
    },

    aprovarProposta(ctx, entrada) {
      const c = validarDecisao(entrada);
      return b.executar(ctx, ACAO.APROVAR, (cx, tx) => aprovarNaTransacao(cx, tx, c));
    },

    /**
     * 04/12 — linha do extrato × pagamento JÁ registrado: em vez de criar outra movimentação, concilia a linha (registro do
     * extrato) com a(s) movimentação(ões) existente(s) — 1:1 ou agrupado (1:N) — e encerra a proposta como REJEITADA (a
     * movimentação nova não é criada). Tudo numa transação. A pessoa escolhe as movimentações (nunca a máquina sozinha em
     * caso ambíguo); a soma precisa fechar com a linha. Nenhuma despesa, baixa ou saída nova.
     */
    vincularLinhaAoPagamento(ctx, entrada) {
      semCamposDesconhecidos(entrada, ["propostaId", "movimentacaoIds", "justificativa"], "vinculo");
      const propostaId = exigirUuid(entrada.propostaId, "propostaId");
      const movimentacaoIds = [...new Set(exigirLista(entrada.movimentacaoIds, "movimentacaoIds", { min: 1, max: 20 }).map((x, i) => exigirUuid(x, `movimentacaoIds[${i}]`)))];
      const justificativa = exigirTexto(entrada.justificativa, "justificativa", { max: 500, opcional: true });
      b.autorizarContexto(ctx, ACAO.CONCILIAR);
      return b.executar(ctx, ACAO.APROVAR, async (cx, tx) => {
        await b.exigirConcessaoVigente?.(tx, cx, ACAO.CONCILIAR);
        const p = await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, propostaId, "Proposta");
        if (p.operacao !== OP.MOVIMENTACAO_BANCARIA) falhar(CODIGO.OPERACAO_INVALIDA, "Só linha de extrato bancário se vincula a pagamento existente.");
        if (FINAIS.includes(p.estado)) falhar(CODIGO.TRANSICAO_INVALIDA, "Proposta já decidida.", { estado: p.estado });
        const corr = p.correspondenciaComPagamento;
        const classe = corr?.classe ?? CLASSE_EXTRATO.NOVA;
        const sugeridas = new Set(corr?.movimentacaoIds ?? []);
        const fora = movimentacaoIds.filter((id) => !sugeridas.has(id));
        if (fora.length && !justificativa) falhar(CODIGO.OPERACAO_INVALIDA, "Movimentação fora das sugeridas: informe a justificativa.", { fora });
        if (classe !== CLASSE_EXTRATO.COMPROVADA && !justificativa) falhar(CODIGO.OPERACAO_INVALIDA, `${ROTULO_CLASSE_EXTRATO[classe]}: vincular exige justificativa (o que comprova ser o mesmo dinheiro).`, { classe });
        const registro = await b.obterOuFalhar(tx, cx, TIPO.REGISTRO_FONTE, p.registroIds?.[0], "Linha do extrato");
        const contaId = p.comando?.contaId;
        const lados = [];
        for (const id of movimentacaoIds) {
          const m = await b.obterOuFalhar(tx, cx, TIPO.MOVIMENTACAO, id, "Movimentação");
          if (m.contaId !== contaId) falhar(CODIGO.OPERACAO_INVALIDA, "A movimentação é de outra conta.", { movimentacaoId: id });
          if (m.sentido !== p.comando.sentido) falhar(CODIGO.OPERACAO_INVALIDA, "A movimentação tem sentido diferente da linha do extrato.", { movimentacaoId: id });
          lados.push({ tipo: TIPO.MOVIMENTACAO, id, valorCentavos: m.valorCentavos });
        }
        const conc = operacoesDeConciliacao(baseNaTransacao(b, tx, cx));
        const motivo = justificativa ?? `Extrato × pagamento já registrado (${(corr?.evidencias ?? []).join(", ") || "manual"}).`;
        const candidata = await conc.criarCorrespondenciaCandidata(cx, { ladoA: [{ tipo: TIPO.REGISTRO_FONTE, id: registro.id, valorCentavos: Math.abs(registro.valorCentavos) }], ladoB: lados, justificativa: motivo });
        const confirmada = await conc.confirmarConciliacao(cx, { correspondenciaId: candidata.id, justificativa: motivo });
        const encerrada = await b.alterar(tx, cx, TIPO.PROPOSTA, p, {
          estado: E.REJEITADA, decididoPor: cx.usuarioId, decididoEm: b.agora(),
          correspondenciaComPagamento: { ...(corr ?? { classe }), decisao: { tipo: "VINCULADA", movimentacaoIds, correspondenciaId: candidata.id, por: cx.usuarioId, em: b.agora() } },
        }, EVENTO_HISTORICO.CANCELAMENTO, `Vinculada a pagamento já registrado: ${motivo}`);
        return { proposta: encerrada, correspondenciaId: candidata.id, situacao: confirmada.situacao, movimentacaoIds };
      });
    },

    /** 04/12 — a pessoa conferiu que a linha NÃO é pagamento já registrado: libera a proposta para criar a movimentação (com justificativa). */
    marcarLinhaComoNova(ctx, entrada) {
      semCamposDesconhecidos(entrada, ["propostaId", "justificativa"], "decisao");
      const propostaId = exigirUuid(entrada.propostaId, "propostaId");
      const justificativa = exigirTexto(entrada.justificativa, "justificativa", { max: 500 });
      return b.executar(ctx, ACAO.APROVAR, async (cx, tx) => {
        const p = await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, propostaId, "Proposta");
        if (p.operacao !== OP.MOVIMENTACAO_BANCARIA) falhar(CODIGO.OPERACAO_INVALIDA, "Só linha de extrato bancário.");
        if (FINAIS.includes(p.estado)) falhar(CODIGO.TRANSICAO_INVALIDA, "Proposta já decidida.", { estado: p.estado });
        const corr = p.correspondenciaComPagamento;
        if (!corr || !CLASSES_COM_PAGAMENTO.includes(corr.classe)) falhar(CODIGO.OPERACAO_INVALIDA, "A linha não tem pagamento correspondente: siga pela aprovação normal.");
        return b.alterar(tx, cx, TIPO.PROPOSTA, p, {
          estado: p.comando?.contaId ? E.PROPOSTA : E.AGUARDANDO_REVISAO,
          correspondenciaComPagamento: { ...corr, decisao: { tipo: "NOVA", justificativa, por: cx.usuarioId, em: b.agora() } },
        }, EVENTO_HISTORICO.MUDANCA_ESTADO, `Movimentação nova (não é pagamento já registrado): ${justificativa}`);
      });
    },

    rejeitarProposta(ctx, entrada) {
      const c = validarDecisao(entrada, { justificativaObrigatoria: true });
      return b.executar(ctx, ACAO.APROVAR, async (cx, tx) => {
        const p = await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, c.propostaId, "Proposta");
        if (FINAIS.includes(p.estado)) falhar(CODIGO.TRANSICAO_INVALIDA, "Proposta já decidida.", { estado: p.estado });
        return b.alterar(tx, cx, TIPO.PROPOSTA, p, { estado: E.REJEITADA, decididoPor: cx.usuarioId, decididoEm: b.agora() }, EVENTO_HISTORICO.CANCELAMENTO, c.justificativa);
      });
    },

    /** Cria a operação e marca a proposta como aplicada NA MESMA transação. Reaplicar devolve o resultado anterior. */
    aplicarProposta(ctx, entrada) {
      const c = validarDecisao(entrada);
      return b.executar(ctx, ACAO.APLICAR, async (cx, tx) => {
        await travarParaAplicar(cx, tx, c.propostaId);
        return aplicarNaTransacao(cx, tx, c);
      });
    },

    /**
     * 17/11/2026 — aprovar E aplicar UMA proposta na MESMA transação (lote de propostas prontas). Mesmas regras, travas e
     * histórico das duas operações separadas; exige as ações APROVAR e APLICAR. Em produção cada transação custa idas ao banco
     * (sessão, travas, releituras): juntar as duas corta o custo por proposta. Se a aplicação falhar, a aprovação também é
     * desfeita (a proposta continua pronta para a próxima tentativa).
     */
    aprovarEAplicarProposta(ctx, entrada) {
      const c = validarDecisao(entrada);
      b.autorizarContexto(ctx, ACAO.APROVAR);
      return b.executar(ctx, ACAO.APLICAR, async (cx, tx) => {
        await b.exigirConcessaoVigente(tx, cx, ACAO.APROVAR);
        return aprovarEAplicarNaTransacao(cx, tx, c);
      });
    },

    /**
     * 30/11/2026 — o MESMO que `aprovarEAplicarProposta`, para uma lista de propostas, numa transação EM LOTE: leituras em cache,
     * travas não repetidas e gravações agrupadas (ver infra/postgres/txEmLote.js). Cada proposta roda com a MESMA lógica da
     * operação individual (`aprovarEAplicarNaTransacao`) e com a falha ISOLADA: se uma falha, o que ela gravou é desfeito e as
     * demais seguem. Devolve, por proposta, o resultado ou o erro de domínio. Erro que não é de domínio (ou disputa de
     * concorrência) derruba o lote inteiro e o chamador refaz pelo caminho individual — nada fica pela metade.
     */
    aprovarEAplicarPropostasEmLote(ctx, entrada) {
      semCamposDesconhecidos(entrada, ["propostaIds", "justificativa"], "lote de propostas");
      if (!Array.isArray(entrada.propostaIds) || !entrada.propostaIds.length || entrada.propostaIds.length > 500) falhar(CODIGO.ENTRADA_INVALIDA, "O lote aceita de 1 a 500 propostas.");
      const decisoes = entrada.propostaIds.map((propostaId) => validarDecisao({ propostaId, ...(entrada.justificativa ? { justificativa: entrada.justificativa } : {}) }));
      b.autorizarContexto(ctx, ACAO.APROVAR);
      return b.executarEmLote(ctx, ACAO.APLICAR, async (cx, tx, isolada) => {
        await b.exigirConcessaoVigente(tx, cx, ACAO.APROVAR);
        // Preparação do lote: as propostas numa consulta, TODAS as travas na mesma ordem das operações individuais (competências,
        // depois dias, ambas crescentes) e as chaves de venda que serão procuradas — tudo antes do laço, para que o cache não seja
        // descartado a cada trava nova.
        const lidas = await tx.obterVarios(cx, TIPO.PROPOSTA, decisoes.map((d) => d.propostaId));
        const competencias = new Set();
        const dias = new Set();
        for (const p of lidas) {
          if ([OP.VENDA, OP.VENDA_AGREGADA, OP.PAGAMENTO_STONE].includes(p.operacao)) competencias.add(p.competencia);
          dias.add(p.dataOperacao);
        }
        for (const comp of [...competencias].sort()) await tx.travar(cx, `formacao-competencia:${comp}`, "EXCLUSIVA");
        for (const dia of [...dias].sort()) await tx.travar(cx, `formacao-dia:${dia}`, "EXCLUSIVA");
        // trava compartilhada da competência (a que exigirCompetenciaEditavel toma): também antes, pela mesma razão
        for (const comp of new Set(lidas.map((p) => p.competencia).filter(Boolean))) await tx.travar(cx, `competencia:${comp}`, "COMPARTILHADA");
        // as travas descartam o cache: relê as propostas já com todas as travas tomadas
        await tx.obterVarios(cx, TIPO.PROPOSTA, decisoes.map((d) => d.propostaId));
        await tx.carregarPorChaves?.(cx, TIPO.VENDA, lidas.filter((p) => p.operacao === OP.VENDA && p.comando?.fonte?.idExterno).map((p) => b.chaveDe(p.comando.fonte)));
        const resultados = [];
        for (const c of decisoes) {
          try {
            const r = await isolada(() => aprovarEAplicarNaTransacao(cx, tx, c));
            resultados.push({ propostaId: c.propostaId, aplicada: true, repetido: r.repetido === true, proposta: r.proposta });
          } catch (e) {
            if (!(e instanceof ErroFinanceiro) || e.repetivel) throw e;
            resultados.push({ propostaId: c.propostaId, aplicada: false, erro: e });
          }
        }
        return resultados;
      });
    },

    /**
     * Política agregado → por pedido: o efeito AGREGADO de um dia é revertido (lançamentos cancelados, nunca apagados) e a
     * proposta fica SUBSTITUÍDA — só então as vendas por pedido do mesmo dia podem ser aplicadas.
     */
    reverterPropostaAgregada(ctx, entrada) {
      const c = validarDecisao(entrada, { justificativaObrigatoria: true });
      return b.executar(ctx, ACAO.CANCELAR, async (cx, tx) => {
        const p = await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, c.propostaId, "Proposta");
        if (p.operacao !== OP.VENDA_AGREGADA || p.estado !== E.APLICADA) falhar(CODIGO.TRANSICAO_INVALIDA, "Só uma venda agregada aplicada pode ser revertida por aqui.");
        for (const e of p.efeitos.filter((x) => x.tipo === TIPO.LANCAMENTO)) await b.cancelarLancamento(tx, cx, e.id, c.justificativa);
        return b.alterar(tx, cx, TIPO.PROPOSTA, p, { estado: E.SUBSTITUIDA }, EVENTO_HISTORICO.SUBSTITUICAO, c.justificativa);
      });
    },

    /**
     * Substituição ATÔMICA do agregado de um dia pelos pedidos do mesmo dia: numa só transação (trava exclusiva do dia),
     * o efeito agregado é cancelado (não apagado), a proposta agregada fica SUBSTITUÍDA e cada pedido aprovado é aplicado.
     * Qualquer falha desfaz tudo; uma segunda substituição concorrente encontra o agregado já substituído e é recusada.
     */
    substituirAgregadoPorPedidos(ctx, entrada) {
      semCamposDesconhecidos(entrada, ["propostaAgregadaId", "propostaIds", "justificativa"], "substituicao");
      const c = {
        propostaAgregadaId: exigirUuid(entrada.propostaAgregadaId, "propostaAgregadaId"),
        propostaIds: [...new Set(exigirLista(entrada.propostaIds, "propostaIds", { min: 1, max: 2000 }).map((id, i) => exigirUuid(id, `propostaIds[${i}]`)))],
        justificativa: exigirTexto(entrada.justificativa, "justificativa", { max: 500 }),
      };
      return b.executar(ctx, ACAO.REVISAR, async (cx, tx) => {
        const previa = await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, c.propostaAgregadaId, "Proposta agregada");
        await tx.travar(cx, `formacao-dia:${previa.dataOperacao}`, "EXCLUSIVA");
        const agregada = await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, c.propostaAgregadaId, "Proposta agregada");
        if (agregada.operacao !== OP.VENDA_AGREGADA || agregada.estado !== E.APLICADA) falhar(CODIGO.TRANSICAO_INVALIDA, "O agregado não está aplicado (já substituído ou nunca aplicado).", { estado: agregada.estado });
        const pedidos = [];
        for (const id of c.propostaIds) {
          const p = await b.obterOuFalhar(tx, cx, TIPO.PROPOSTA, id, "Proposta de pedido");
          if (p.operacao !== OP.VENDA || p.dataOperacao !== agregada.dataOperacao || p.estado !== E.APROVADA) falhar(CODIGO.TRANSICAO_INVALIDA, "Só propostas de venda APROVADAS do mesmo dia substituem o agregado.", { propostaId: id });
          pedidos.push(p);
        }
        for (const e of agregada.efeitos.filter((x) => x.tipo === TIPO.LANCAMENTO)) await b.cancelarLancamento(tx, cx, e.id, c.justificativa);
        const substituida = await b.alterar(tx, cx, TIPO.PROPOSTA, agregada, { estado: E.SUBSTITUIDA }, EVENTO_HISTORICO.SUBSTITUICAO, c.justificativa);
        const aplicadas = [];
        for (const p of pedidos) {
          const efeitos = await aplicar(tx, cx, p);
          aplicadas.push(await b.alterar(tx, cx, TIPO.PROPOSTA, p, { estado: E.APLICADA, efeitos }, EVENTO_HISTORICO.MUDANCA_ESTADO, c.justificativa));
        }
        return { agregada: substituida, pedidos: aplicadas };
      });
    },

    listarPropostas(ctx, entrada = {}) {
      semCamposDesconhecidos(entrada, ["operacao", "estado", "importacaoId"], "consulta");
      return b.consultar(ctx, (cx, tx) => tx.listar(cx, TIPO.PROPOSTA, { onde: Object.fromEntries(Object.entries(entrada).filter(([, v]) => v !== undefined)) }));
    },

    /** Faturamento por dia × formas de pagamento (SAIPOS): totais, diferença POR DIA e formas atípicas — sem ajuste. */
    registrarDivergenciaEntreFontes(ctx, entrada) {
      const p = validarPeriodo(entrada);
      return b.executar(ctx, ACAO.REGISTRAR, async (cx, tx) => {
        const no = (r) => r.situacao === SITUACAO_REGISTRO_FONTE.ATIVO && r.dataReferencia >= p.periodoInicio && r.dataReferencia <= p.periodoFim;
        const saipos = await tx.listar(cx, TIPO.REGISTRO_FONTE, { onde: { fonte: "SAIPOS" }, predicado: no });
        const dias = saipos.filter((r) => r.tipoRegistro === "TOTAL_DIA");
        const formas = saipos.filter((r) => r.tipoRegistro === "TOTAL_FORMA");
        if (!dias.length || !formas.length) falhar(CODIGO.OPERACAO_INVALIDA, "Faltam relatórios do período (faturamento por dia e formas de pagamento).");
        const porDia = {};
        for (const r of dias) porDia[r.dataReferencia] = { faturamentoCentavos: r.valorCentavos, formasCentavos: 0 };
        for (const f of formas) for (const [d, v] of Object.entries(f.dados.porDia ?? {})) if (d >= p.periodoInicio && d <= p.periodoFim) (porDia[d] ??= { faturamentoCentavos: 0, formasCentavos: 0 }).formasCentavos = somar(porDia[d].formasCentavos, v);
        for (const d of Object.values(porDia)) d.diferencaCentavos = subtrair(d.faturamentoCentavos, d.formasCentavos);
        const faturamento = dias.reduce((s, r) => somar(s, r.valorCentavos), 0);
        const formasTotal = formas.reduce((s, r) => somar(s, r.valorCentavos), 0);
        const registroIds = [...dias, ...formas].map((r) => r.id).sort();
        const chave = `divergencia:SAIPOS_FATURAMENTO_X_FORMAS:${p.periodoInicio}:${p.periodoFim}:${hash(registroIds.join(","))}`;
        const existente = await tx.buscarPorChave(cx, TIPO.DIVERGENCIA_FONTE, chave);
        if (existente) return existente;
        const diferenca = subtrair(faturamento, formasTotal);
        return b.criar(tx, cx, TIPO.DIVERGENCIA_FONTE, {
          tipo: "SAIPOS_FATURAMENTO_X_FORMAS", periodoInicio: p.periodoInicio, periodoFim: p.periodoFim,
          totais: { faturamentoCentavos: faturamento, formasCentavos: formasTotal, diasComDiferenca: Object.values(porDia).filter((d) => d.diferencaCentavos !== 0).length },
          diferencaCentavos: diferenca, porDia,
          atipicos: formas.filter((f) => f.dados.anomalia).map((f) => ({ registroId: f.id, forma: f.dados.formaOriginal, anomalia: f.dados.anomalia, valorCentavos: f.valorCentavos })),
          explicacoes: [], estado: diferenca === 0 ? ESTADO_DIVERGENCIA_FONTE.RESOLVIDA : ESTADO_DIVERGENCIA_FONTE.ABERTA, registroIds, chaveIdempotencia: chave, impressao: null,
        });
      });
    },

    /** Explicação com evidência. Só explicações CONFIRMADAS somam; a divergência só se resolve quando elas cobrem a diferença inteira. */
    explicarDivergencia(ctx, entrada) {
      semCamposDesconhecidos(entrada, ["divergenciaId", "data", "valorCentavos", "explicacao", "evidenciaDocumentoIds", "confirmada"], "explicacao");
      const c = {
        divergenciaId: exigirUuid(entrada.divergenciaId, "divergenciaId"), data: entrada.data ? exigirData(entrada.data, "data") : null,
        valorCentavos: exigirCentavos(entrada.valorCentavos, "valorCentavos"), explicacao: exigirTexto(entrada.explicacao, "explicacao", { max: 1000 }),
        evidenciaDocumentoIds: exigirLista(entrada.evidenciaDocumentoIds ?? [], "evidenciaDocumentoIds", { min: 0, max: 20 }).map((id, i) => exigirUuid(id, `evidenciaDocumentoIds[${i}]`)),
        confirmada: entrada.confirmada === true,
      };
      if (c.confirmada && !c.evidenciaDocumentoIds.length) falhar(CODIGO.ENTRADA_INVALIDA, "Explicação confirmada exige documento de evidência.");
      return b.executar(ctx, ACAO.REVISAR, async (cx, tx) => {
        const d = await b.obterOuFalhar(tx, cx, TIPO.DIVERGENCIA_FONTE, c.divergenciaId, "Divergência");
        for (const id of c.evidenciaDocumentoIds) await b.obterOuFalhar(tx, cx, TIPO.DOCUMENTO, id, "Documento de evidência");
        const explicacoes = [...d.explicacoes, { ...c, divergenciaId: undefined, registradaPor: cx.usuarioId, em: b.agora() }];
        const confirmado = explicacoes.filter((x) => x.confirmada).reduce((s, x) => somar(s, x.valorCentavos), 0);
        const estado = confirmado === d.diferencaCentavos ? ESTADO_DIVERGENCIA_FONTE.RESOLVIDA : explicacoes.length ? ESTADO_DIVERGENCIA_FONTE.EXPLICADA_PARCIALMENTE : ESTADO_DIVERGENCIA_FONTE.ABERTA;
        return b.alterar(tx, cx, TIPO.DIVERGENCIA_FONTE, d, { explicacoes, estado }, EVENTO_HISTORICO.CORRECAO, c.explicacao);
      });
    },

    /** Movimentações sem vínculo: saída sem obrigação = "pagamento a classificar"; entrada sem origem = "crédito a classificar". */
    listarPendenciasDeClassificacao(ctx, entrada) {
      const p = validarPeriodo(entrada);
      return b.consultar(ctx, async (cx, tx) => {
        const movs = await tx.listar(cx, TIPO.MOVIMENTACAO, { predicado: (m) => m.situacao === SITUACAO_MOVIMENTACAO.VALIDA && m.dataEfetiva >= p.periodoInicio && m.dataEfetiva <= p.periodoFim && m.alocadoCentavos < m.valorCentavos && !m.transferenciaId && !m.pagamentoId });
        const emprestimos = await tx.listar(cx, TIPO.PROPOSTA, { onde: { operacao: OP.MOVIMENTACAO_BANCARIA }, predicado: (x) => x.divergencias.some((d) => d.codigo === "PRINCIPAL_E_JUROS_NAO_SEPARADOS") });
        return {
          movimentacoes: movs.map((m) => ({ movimentacaoId: m.id, sentido: m.sentido, dataEfetiva: m.dataEfetiva, valorCentavos: m.valorCentavos, pendenteCentavos: subtrair(m.valorCentavos, m.alocadoCentavos), motivo: m.sentido === "SAIDA" ? "PAGAMENTO_SEM_OBRIGACAO" : "CREDITO_SEM_ORIGEM" })),
          emprestimosSemDetalhamento: emprestimos.map((x) => ({ propostaId: x.id, valorCentavos: x.valorCentavos, dataOperacao: x.dataOperacao })),
        };
      });
    },

    /**
     * Candidatas conta a pagar × saída bancária (valor igual ao saldo, saída depois da emissão). FRACA por padrão.
     * doc 33: FORTE só quando o par é INEQUÍVOCO — a saída casa com uma única conta, a conta com uma única saída — E o
     * histórico do extrato traz o identificador da conta (NF, boleto) ou o nome completo do beneficiário. Forte não é
     * automática: continua exigindo a confirmação (que pode dar a baixa na mesma transação).
     */
    gerarCandidatasObrigacaoMovimentacao(ctx, entrada) {
      const p = validarPeriodo(entrada);
      return b.executar(ctx, ACAO.CONCILIAR, async (cx, tx) => {
        const saidas = await tx.listar(cx, TIPO.MOVIMENTACAO, { predicado: (m) => m.situacao === SITUACAO_MOVIMENTACAO.VALIDA && m.sentido === "SAIDA" && m.alocadoCentavos === 0 && !m.transferenciaId && m.dataEfetiva >= p.periodoInicio && m.dataEfetiva <= p.periodoFim && m.documentoId });
        const abertas = await tx.listar(cx, TIPO.OBRIGACAO, { predicado: (o) => [SITUACAO_TITULO.ABERTA, SITUACAO_TITULO.PARCIAL].includes(o.situacao) });
        const nomes = new Map((await tx.listar(cx, TIPO.CONTRAPARTE)).map((x) => [x.id, x.nome]));
        const norm = (t) => String(t ?? "").normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
        const casa = (m, o) => o.saldoCentavos === m.valorCentavos && o.dataEmissao <= m.dataEfetiva;
        const evidenciaNoHistorico = (m, o) => {
          const h = norm(m.descricao);
          const ident = norm(o.identificador).replace(/ /g, "");
          if (ident.length >= 3 && h.replace(/ /g, "").includes(ident)) return "IDENTIFICADOR_NO_HISTORICO";
          const palavras = norm(nomes.get(o.contraparteId)).split(" ").filter((x) => x.length >= 3);
          const doHistorico = new Set(h.split(" "));
          return palavras.length && palavras.every((x) => doHistorico.has(x)) ? "BENEFICIARIO_NO_HISTORICO" : null;
        };
        let criadas = 0;
        for (const m of saidas) {
          const daSaida = abertas.filter((x) => casa(m, x));
          for (const o of daSaida) {
            const evidencia = evidenciaNoHistorico(m, o);
            const inequivoca = daSaida.length === 1 && saidas.filter((y) => casa(y, o)).length === 1;
            const forte = Boolean(evidencia) && inequivoca;
            const chave = `${RELACAO_CORRESPONDENCIA.OBRIGACAO_X_MOVIMENTACAO}|${o.id}|${m.id}`;
            if (await tx.buscarPorChave(cx, TIPO.CORRESPONDENCIA, chave)) continue;
            // 06D: a competência da conciliação é a mais recente; se homologada, a candidata não nasce.
            const comps = [o.competencia, m.dataEfetiva.slice(0, 7)].sort();
            await tx.travar(cx, `competencia:${comps[1]}`, "COMPARTILHADA");
            if ((await b.competenciaAtual(tx, cx, comps[1]))?.estado === "FECHAMENTO_HOMOLOGADO") continue;
            await b.criar(tx, cx, TIPO.CORRESPONDENCIA, {
              ladoA: [{ tipo: TIPO.OBRIGACAO, id: o.id, valorCentavos: m.valorCentavos }], ladoB: [{ tipo: TIPO.MOVIMENTACAO, id: m.id, valorCentavos: m.valorCentavos }],
              evidenciaDocumentoIds: [...new Set([m.documentoId, ...(o.documentoIds ?? [])])], justificativa: forte ? `Proposta automática inequívoca (saldo igual à saída; ${evidencia === "IDENTIFICADOR_NO_HISTORICO" ? "identificador da conta" : "beneficiário"} no histórico do extrato).` : "Proposta automática (SALDO_IGUAL_A_SAIDA).",
              diferencaCentavos: 0, situacao: SITUACAO_CORRESPONDENCIA.CANDIDATA, responsavelId: null, decididoEm: null, justificativaDecisao: null,
              relacao: RELACAO_CORRESPONDENCIA.OBRIGACAO_X_MOVIMENTACAO, regra: forte ? `SALDO_IGUAL_E_${evidencia}` : "SALDO_IGUAL_A_SAIDA", forca: forte ? "FORTE" : "FRACA", chaveIdempotencia: chave, impressao: null,
              competencia: comps[0], competenciaDaConciliacao: comps[1],
            });
            criadas += 1;
          }
        }
        return { criadas };
      });
    },
  };
}
