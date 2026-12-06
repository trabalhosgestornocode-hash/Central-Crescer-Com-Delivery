// 04/12/2026 — PAINEL DE FECHAMENTO MENSAL (por unidade = por empresa). Só leitura e sem regra nova de cálculo: compõe o que
// as consultas existentes já apuram (fechamento da competência, faturamento diário, contas a pagar e a receber, prestação de
// sangrias) e lê os extratos das contas bancárias. Cada área diz o estado, o porquê e para onde ir ver os registros.
// Regras:
//   - o mês só pode ser declarado fechado quando TODAS as áreas estão completas (ou não se aplicam) e o núcleo não aponta
//     impedimento; a tela nunca "fecha" nada — a decisão continua na Central de Conferências, com justificativa;
//   - ausência de dado nunca vira zero nem "completo": área sem fonte é PENDENTE; área sem como saber é EM_CONFERENCIA;
//   - tributos: só o que está lançado em categoria tributária; convênio bancário sem guia NÃO é tratado como tributo.
import { TIPO } from "../dominio/catalogos.js";
import { exigirCompetencia, primeiroDiaDe, ultimoDiaDe } from "../dominio/tempo.js";
import { semCamposDesconhecidos } from "../dominio/validacao.js";

export const ESTADO_AREA = Object.freeze({ COMPLETO: "COMPLETO", PARCIAL: "PARCIAL", PENDENTE: "PENDENTE", EM_CONFERENCIA: "EM_CONFERENCIA", NAO_APLICAVEL: "NAO_APLICAVEL" });
const ROTULO_ESTADO = Object.freeze({ COMPLETO: "Completo", PARCIAL: "Parcial", PENDENTE: "Pendente", EM_CONFERENCIA: "Em conferência", NAO_APLICAVEL: "Não aplicável" });
const TRIBUTARIA = /TRIBUT|IMPOST|SIMPLES|\bDAS\b|FGTS|INSS|\bISS\b|ICMS|PIS|COFINS|IRPJ|CSLL|PARCELAMENTO/i;
const FONTES_DE_EXTRATO = new Set(["UNICRED", "STONE", "BANCO", "EXTRATO", "OFX"]);

const area = (codigo, titulo, estado, resumo, { itens = [], destino = null, bloqueia = estado !== ESTADO_AREA.COMPLETO && estado !== ESTADO_AREA.NAO_APLICAVEL } = {}) =>
  ({ codigo, titulo, estado, rotuloEstado: ROTULO_ESTADO[estado], resumo, itens, destino, bloqueia });

/** Lê todas as páginas de uma consulta paginada (limite defensivo de 40 páginas de 100). */
async function todasAsPaginas(consulta, ctx, filtro) {
  const primeira = await consulta(ctx, { ...filtro, pagina: 1, tamanho: 100 });
  const itens = [...(primeira.itens ?? [])];
  for (let p = 2; p <= Math.min(primeira.paginas ?? 1, 40); p += 1) itens.push(...((await consulta(ctx, { ...filtro, pagina: p, tamanho: 100 })).itens ?? []));
  return { ...primeira, itens };
}

/** Situação dos extratos de cada conta bancária no mês: até onde o extrato cobre e o que falta conferir. */
async function extratosDoMes(b, ctx, { inicio, fim }) {
  return b.consultar(ctx, async (cx, tx) => {
    const contas = (await tx.listar(cx, TIPO.CONTA)).filter((c) => c.tipo === "BANCARIA" && c.situacao !== "INATIVA");
    const propostas = (await tx.listar(cx, TIPO.PROPOSTA, { onde: { operacao: "MOVIMENTACAO_BANCARIA" } }))
      .filter((p) => p.dataOperacao >= inicio && p.dataOperacao <= fim && ["PROPOSTA", "AGUARDANDO_EVIDENCIA", "AGUARDANDO_REVISAO", "APROVADA"].includes(p.estado));
    const saida = [];
    for (const conta of contas) {
      const movs = (await tx.listar(cx, TIPO.MOVIMENTACAO, { predicado: (m) => m.contaId === conta.id && m.situacao === "VALIDA" && m.dataEfetiva >= inicio && m.dataEfetiva <= fim }));
      const doExtrato = movs.filter((m) => FONTES_DE_EXTRATO.has(m.fonte?.sistema));
      const pendentes = propostas.filter((p) => p.comando?.contaId === conta.id);
      saida.push({
        contaId: conta.id, nome: conta.nome,
        extratoAte: doExtrato.reduce((x, m) => (m.dataEfetiva > x ? m.dataEfetiva : x), "") || pendentes.reduce((x, p) => (p.dataOperacao > x ? p.dataOperacao : x), "") || null,
        linhasAConferir: pendentes.length,
        movimentacoesNaoConciliadas: movs.filter((m) => m.situacaoConciliacao !== "CONCILIADA").length,
      });
    }
    return saida;
  });
}

export function operacoesDoPainelDeFechamento(b, nucleo) {
  return {
    /** Painel do fechamento do mês da unidade: uma linha por área, com estado, resumo e destino dos registros. */
    async consultarPainelDeFechamento(ctx, entrada = {}) {
      semCamposDesconhecidos(entrada, ["competencia"], "consulta");
      const competencia = exigirCompetencia(entrada.competencia, "competencia");
      const inicio = primeiroDiaDe(competencia);
      const fim = ultimoDiaDe(competencia);
      const fechamento = await nucleo.consultarFechamento(ctx, { competencia });
      const hoje = fechamento.dataBase;
      const mesEncerrado = fim < hoje;
      const secao = (c) => fechamento.secoes.find((s) => s.codigo === c);
      const areas = [];

      // 1. Faturamento: dias do mês com valor de todos os canais.
      const fd = await nucleo.consultarFaturamentoDiario(ctx, { mes: competencia, compararMesAnterior: false });
      const passados = fd.dias.filter((d) => d.cobertura !== "FUTURO" && d.cobertura !== "ANTES_DO_CONTROLE");
      const completos = passados.filter((d) => ["COMPLETO", "SEM_OPERACAO"].includes(d.cobertura));
      const semDados = passados.filter((d) => d.cobertura === "SEM_DADOS");
      const parciais = passados.filter((d) => d.cobertura === "PARCIAL");
      areas.push(area("FATURAMENTO", "Faturamento", !passados.length ? ESTADO_AREA.PENDENTE : completos.length === passados.length && mesEncerrado ? ESTADO_AREA.COMPLETO : completos.length || parciais.length ? ESTADO_AREA.PARCIAL : ESTADO_AREA.PENDENTE,
        `${completos.length} de ${passados.length} dia(s) com todos os canais; ${parciais.length} parcial(is); ${semDados.length} sem dados.${mesEncerrado ? "" : " O mês ainda não terminou."}`,
        { destino: { rota: "visao-geral" }, itens: [...semDados, ...parciais].sort((x, y) => x.data.localeCompare(y.data)).slice(0, 31).map((d) => ({ descricao: `${d.data}: ${d.cobertura === "SEM_DADOS" ? "sem dados" : `faltam ${d.faltando.map((f) => f.rotulo).join(", ")}`}`, data: d.data })) }));

      // 2. Despesas: classificações pendentes (despesas a classificar e saídas sem classificação).
      const cls = secao("CLASSIFICACOES");
      areas.push(area("DESPESAS", "Despesas e classificações", cls?.situacao === "CONFERIDO" ? ESTADO_AREA.COMPLETO : ESTADO_AREA.PENDENTE, cls?.resumo ?? "Sem informação.", { destino: { rota: "conferencias", filtro: { secao: "pendencias", grupo: "CLASSIFICACOES" } } }));

      // 3 e 4. Contas a pagar e a receber da competência: em aberto não bloqueia; vencido/atrasado fica em conferência.
      const pagar = await todasAsPaginas(nucleo.consultarContasAPagar, ctx, { competencia });
      const abertasP = pagar.itens.filter((t) => t.saldoCentavos > 0 && t.situacao !== "CANCELADO");
      const vencidas = abertasP.filter((t) => t.vencido);
      areas.push(area("CONTAS_A_PAGAR", "Contas a pagar", !abertasP.length ? ESTADO_AREA.COMPLETO : vencidas.length ? ESTADO_AREA.EM_CONFERENCIA : ESTADO_AREA.PARCIAL,
        `${abertasP.length} em aberto (${vencidas.length} vencida(s)); ${pagar.totais.semDocumento} sem documento. Conta em aberto é dívida, não erro.`,
        { destino: { rota: "contas-a-pagar" }, bloqueia: vencidas.length > 0, itens: vencidas.slice(0, 20).map((t) => ({ descricao: `${t.fornecedor?.nome ?? "Sem fornecedor"} · ${t.descricao ?? ""} · venceu ${t.vencimento}`, valorCentavos: t.saldoCentavos, detalhe: `pagar:${t.id}` })) }));
      const receber = await nucleo.consultarContasAReceber(ctx, { competencia, pagina: 1, tamanho: 1 });
      const t = receber.totais;
      areas.push(area("CONTAS_A_RECEBER", "Contas a receber", t.saldoCentavos === 0 ? ESTADO_AREA.COMPLETO : t.atrasadoCentavos > 0 || t.emDivergenciaCentavos > 0 ? ESTADO_AREA.EM_CONFERENCIA : ESTADO_AREA.PARCIAL,
        `${t.registros} recebível(is); saldo em aberto, atrasado e em divergência apurados pela tesouraria.`,
        { destino: { rota: "contas-a-receber" }, bloqueia: t.atrasadoCentavos > 0 || t.emDivergenciaCentavos > 0,
          itens: [["Em aberto", t.saldoCentavos], ["Atrasado", t.atrasadoCentavos], ["Em divergência", t.emDivergenciaCentavos], ["Sem previsão confiável", t.semPrevisaoCentavos]].filter(([, v]) => v > 0).map(([d, v]) => ({ descricao: d, valorCentavos: v })) }));

      // 5. Extratos: cada conta bancária precisa de extrato até o último dia do mês.
      const extratos = await extratosDoMes(b, ctx, { inicio, fim });
      const cobertas = extratos.filter((x) => x.extratoAte && x.extratoAte >= fim);
      areas.push(area("EXTRATOS", "Extratos bancários", !extratos.length ? ESTADO_AREA.NAO_APLICAVEL : cobertas.length === extratos.length ? ESTADO_AREA.COMPLETO : extratos.some((x) => x.extratoAte) ? ESTADO_AREA.PARCIAL : ESTADO_AREA.PENDENTE,
        !extratos.length ? "Nenhuma conta bancária cadastrada." : `${cobertas.length} de ${extratos.length} conta(s) com extrato até ${fim}.`,
        { destino: { rota: "caixa-e-bancos" }, itens: extratos.map((x) => ({ descricao: `${x.nome}: ${x.extratoAte ? `extrato até ${x.extratoAte}` : "sem extrato no mês"}`, contaId: x.contaId })) }));

      // 6. Conciliações: linhas do extrato a conferir e pendências de caixa e conciliação do núcleo.
      const linhas = extratos.reduce((s, x) => s + x.linhasAConferir, 0);
      const naoConc = extratos.reduce((s, x) => s + x.movimentacoesNaoConciliadas, 0);
      const conc = secao("CONCILIACAO_BANCARIA");
      areas.push(area("CONCILIACOES", "Conciliações", !extratos.length ? ESTADO_AREA.NAO_APLICAVEL : linhas === 0 && conc?.situacao === "CONFERIDO" ? ESTADO_AREA.COMPLETO : ESTADO_AREA.PENDENTE,
        `${linhas} linha(s) do extrato a conferir; ${naoConc} movimentação(ões) sem conciliação. ${conc?.resumo ?? ""}`.trim(),
        // 06/12: cada conta com linha a conferir leva DIRETO à lista dela na Central de Conciliação (mesma contagem, mesmo bloqueio).
        { destino: { rota: "conciliacao-bancaria", filtro: { situacao: "PENDENTES" } },
          itens: [
            ...extratos.filter((x) => x.linhasAConferir > 0).map((x) => ({ descricao: `${x.nome}: ${x.linhasAConferir} linha(s) do extrato a conferir`, contaId: x.contaId, rota: { rota: "conciliacao-bancaria", filtro: { conta: x.contaId, situacao: "PENDENTES" } } })),
            ...(conc && conc.situacao !== "CONFERIDO" ? [{ descricao: `Conferência das conciliações: ${conc.resumo ?? "pendente"}`, rota: { rota: "conferencias", filtro: { secao: "conciliacoes" } } }] : []),
          ] }));

      // 7. Sangrias: prestação de contas das retiradas do caixa.
      const sg = await nucleo.consultarPrestacaoDeSangrias(ctx, { inicio, fim });
      const pend = sg.itens.filter((i) => i.pendenteCentavos > 0);
      areas.push(area("SANGRIAS", "Sangrias", !sg.itens.length ? ESTADO_AREA.NAO_APLICAVEL : pend.length ? ESTADO_AREA.PENDENTE : ESTADO_AREA.COMPLETO,
        !sg.itens.length ? "Nenhuma retirada de caixa no mês." : `${sg.itens.length} retirada(s); ${pend.length} sem prestação de contas completa${sg.totais.atrasadas ? ` (${sg.totais.atrasadas} fora do prazo)` : ""}.`,
        { destino: { rota: "caixa-fisico" }, itens: pend.slice(0, 20).map((i) => ({ descricao: `${i.data}: retirada sem destino completo`, valorCentavos: i.pendenteCentavos })) }));

      // 8. Tributos: só o que está lançado em categoria tributária da competência.
      const tributos = pagar.itens.filter((x) => x.situacao !== "CANCELADO" && TRIBUTARIA.test(`${x.categoria?.codigo ?? ""} ${x.categoria?.nome ?? ""}`));
      const tribAbertos = tributos.filter((x) => x.saldoCentavos > 0);
      const tribSemGuia = tributos.filter((x) => x.pendencias?.includes("SEM_DOCUMENTO"));
      areas.push(area("TRIBUTOS", "Tributos", !tributos.length ? ESTADO_AREA.EM_CONFERENCIA : tribAbertos.length || tribSemGuia.length ? ESTADO_AREA.PENDENTE : ESTADO_AREA.COMPLETO,
        !tributos.length ? "Nenhum tributo lançado nesta competência. Conferir se há guia a lançar; pagamento de convênio sem guia não é classificado como tributo."
          : `${tributos.length} tributo(s) lançado(s); ${tribAbertos.length} em aberto; ${tribSemGuia.length} sem guia ou comprovante.`,
        { destino: { rota: "contas-a-pagar" }, itens: [...tribAbertos, ...tribSemGuia.filter((x) => !tribAbertos.includes(x))].slice(0, 20).map((x) => ({ descricao: `${x.categoria?.nome ?? "Tributo"} · ${x.descricao ?? ""}`, valorCentavos: x.saldoCentavos || x.valorOriginalCentavos, detalhe: `pagar:${x.id}` })) }));

      // 9. Documentos faltantes.
      const doc = secao("DOCUMENTACAO");
      areas.push(area("DOCUMENTOS", "Documentos faltantes", doc?.situacao === "CONFERIDO" ? ESTADO_AREA.COMPLETO : ESTADO_AREA.PENDENTE, doc?.resumo ?? "Sem informação.", { destino: { rota: "conferencias", filtro: { secao: "pendencias", grupo: "DOCUMENTAIS" } } }));

      // 10. Integridade da DRE: impedimentos do núcleo e situação das vendas.
      const vendas = secao("VENDAS");
      const imp = fechamento.impedimentos ?? [];
      areas.push(area("DRE", "Integridade da DRE", imp.length ? ESTADO_AREA.PENDENTE : vendas?.situacao === "CONFERIDO" ? ESTADO_AREA.COMPLETO : ESTADO_AREA.EM_CONFERENCIA,
        imp.length ? `${imp.length} impedimento(s) de homologação apontado(s) pelo núcleo.` : vendas?.resumo ?? "Sem informação.",
        { destino: { rota: "dre" }, itens: imp.slice(0, 20).map((x) => ({ descricao: x.mensagem ?? x.codigo })) }));

      const abertas = areas.filter((a) => a.bloqueia);
      return {
        competencia, dataBase: hoje, mesEncerrado, estadoDaCompetencia: fechamento.estado,
        podeDeclararFechado: mesEncerrado && abertas.length === 0 && !imp.length,
        motivo: !mesEncerrado ? `O mês ainda não terminou${abertas.length ? `; ${abertas.length} área(s) com pendência até agora` : ""}.` : abertas.length ? `${abertas.length} área(s) com pendência relevante: o mês não pode ser declarado fechado.` : imp.length ? "Há impedimento de homologação." : "Todas as áreas estão completas. A decisão de fechar continua na Central de Conferências, com justificativa.",
        contagem: Object.fromEntries(Object.values(ESTADO_AREA).map((e) => [e, areas.filter((a) => a.estado === e).length])),
        areas,
      };
    },
  };
}
