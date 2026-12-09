// Colaboradores 3.0 — ACOMPANHAMENTO FINANCEIRO DIÁRIO e VR/VT. Não existe segundo motor: horas, HE 50/100, adicional noturno, DSR e atrasos vêm do MESMO
// motor da Conferência salarial (consultarConferenciaSalarial); aqui só se consolida por pessoa, se projeta o mês e se calcula VR/VT pela escala aprovada.
// Tudo é ESTIMATIVA até a folha oficial; a folha oficial nunca é pré-requisito. Sem salário/escala/regra = pendente (null), nunca zero.
import { CODIGO, falhar } from "../dominio/erros.js";
import { TIPO } from "../dominio/catalogos.js";
import { ACAO, autorizar } from "../dominio/contexto.js";
import { presencaNaUnidade } from "../dominio/colaboradores.js";
import { diasDaCompetencia, ESTADO_ESCALA, TIPO_DIA } from "../dominio/escalasGestao.js";
import { calcularBeneficios, periodoDe, valoresDaUnidade } from "../dominio/beneficiosDiarios.js";

const COMP = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
const comp = (v) => { if (!COMP.test(String(v ?? ""))) falhar(CODIGO.ENTRADA_INVALIDA, "Competência no formato AAAA-MM.", { campo: "competencia" }); return v; };
const hojeLocal = (agora) => new Date(new Date(agora ?? Date.now()).getTime() - 3 * 3600000).toISOString().slice(0, 10);
const rub = (calc, k) => calc?.rubricas?.find((r) => r.rubrica === k) ?? null;
const parcelaDoPeriodo = (p) => (p.tipo === "MENSAL" ? 1 : p.tipo === "QUINZENAL" ? p.codigo : p.tipo === "SEMANAL" ? 10 + p.codigo : 20 + Number(p.inicio.slice(8)));

export function operacoesDeAcompanhamento(b, { consultarConferenciaSalarial, registrarBeneficio, folhaAtual }) {
  const lista = (tx, c, tipo, onde) => tx.listar(c, tipo, onde ? { onde } : undefined);
  const pessoasDaUnidade = async (tx, c, cp) => {
    const [cols, lots] = await Promise.all([lista(tx, c, TIPO.COLABORADOR), lista(tx, c, TIPO.LOTACAO_COLABORADOR)]);
    const ativos = cols.filter((x) => (x.situacao === "ATIVO" || (x.desligamento ?? "") >= `${cp}-01`) && presencaNaUnidade(lots.filter((l) => l.colaboradorId === x.id), c.unidadeId, cp).aparece);
    const nome = lots.find((l) => l.unidadeLotacaoId === c.unidadeId && l.unidadeLotacaoNome)?.unidadeLotacaoNome ?? null;
    return { ativos, nomeUnidade: nome };
  };
  const aprovadaDe = async (tx, c, cp) => (await lista(tx, c, TIPO.ESCALA_GESTAO, { competencia: cp })).find((e) => e.estado === ESTADO_ESCALA.APROVADA) ?? null;
  const ausenciasDe = async (tx, c) => (await lista(tx, c, TIPO.EVENTO_COLABORADOR)).filter((e) => ["FERIAS", "AFASTAMENTO", "ATESTADO"].includes(e.tipo) && e.inicio).map((e) => ({ colaboradorId: e.colaboradorId, inicio: e.inicio, fim: e.fim ?? e.inicio, tipo: e.tipo === "FERIAS" ? "FERIAS" : "AFASTAMENTO" }));

  /** Consolidado por colaborador da competência: salário-base, horas, HE/AN/DSR (R$ e horas), atrasos, faltas, VR/VT, bruto estimado, custo acumulado e projeção. */
  async function consultarAcompanhamentoFinanceiro(ctx, { competencia, agora = null }) {
    const cp = comp(competencia);
    if (!(ctx?.permissoes ?? []).includes(ACAO.COLABORADORES_SENSIVEL)) falhar(CODIGO.PERMISSAO_INSUFICIENTE, "O acompanhamento financeiro traz salários e valores por pessoa: exige acesso a dados sensíveis.", { acao: ACAO.COLABORADORES_SENSIVEL });
    const conf = await consultarConferenciaSalarial(ctx, { competencia: cp, cenarios: ["BASE"] });
    const extra = await b.consultar(ctx, async (c, tx) => {
      autorizar(c, ACAO.COLABORADORES_VER);
      const { ativos, nomeUnidade } = await pessoasDaUnidade(tx, c, cp);
      return { aprovada: await aprovadaDe(tx, c, cp), ausencias: await ausenciasDe(tx, c), eventos: await lista(tx, c, TIPO.EVENTO_COLABORADOR), regs: await lista(tx, c, TIPO.BENEFICIO_COLABORADOR), nomeUnidade, ids: new Set(ativos.map((x) => x.id)) };
    });
    const dias = diasDaCompetencia(cp); const hoje = hojeLocal(agora);
    const decorridos = hoje < dias[0] ? 0 : hoje > dias.at(-1) ? dias.length : Number(hoje.slice(8));
    const valores = valoresDaUnidade(extra.nomeUnidade);
    const grade = extra.aprovada?.grade ?? {};
    const pessoas = conf.linhas.map((l) => ({ id: l.colaboradorId, nome: l.nome }));
    const mensal = periodoDe({ tipo: "MENSAL", competencia: cp });
    const ate = decorridos ? periodoDe({ tipo: "PERSONALIZADO", competencia: cp, inicio: dias[0], fim: dias[decorridos - 1] }) : null;
    const prevMes = calcularBeneficios({ grade, periodo: mensal, valores, pessoas, ausencias: extra.ausencias, registrados: extra.regs.filter((r) => r.competencia === cp) });
    const prevAte = ate ? calcularBeneficios({ grade, periodo: ate, valores, pessoas, ausencias: extra.ausencias }) : null;
    const linhas = conf.linhas.map((l) => {
      const calc = l.calculo; const sal = calc.salarioBaseCentavos; const h = calc.horas;
      const v = (k) => rub(calc, k)?.valorCentavos ?? null; const q = (k) => rub(calc, k)?.quantidadeSeg ?? 0;
      const he50 = v("HORA_EXTRA_50"); const he100 = v("HORA_EXTRA_100"); const an = v("ADICIONAL_NOTURNO"); const dsr = v("DSR"); const atrasoV = v("ATRASOS");
      const temAdic = calc.totalAdicionaisCentavos != null;
      const adicionais = temAdic ? calc.totalAdicionaisCentavos : null;
      const bm = prevMes.linhas.find((x) => x.colaboradorId === l.colaboradorId); const ba = prevAte?.linhas.find((x) => x.colaboradorId === l.colaboradorId);
      const faltasConf = extra.eventos.filter((e) => e.colaboradorId === l.colaboradorId && e.tipo === "FALTA" && e.inicio && e.inicio.startsWith(cp)).length;
      const semMarcacao = grade[l.colaboradorId] ? Object.entries(grade[l.colaboradorId]).filter(([d, x]) => x.tipo === TIPO_DIA.TRABALHO && d < hoje).length - calc.memoria.jornadas.filter((j) => j.dia < hoje && j.dia.startsWith(cp)).length : null;
      const salProp = sal != null && decorridos ? Math.round(sal * decorridos / dias.length) : null;
      const bruto = sal != null ? sal + (adicionais ?? 0) - (atrasoV ?? 0) : null;
      const proj = temAdic && decorridos ? Math.round(adicionais * dias.length / decorridos) : temAdic ? 0 : null;
      const brutoProj = sal != null ? sal + (proj ?? 0) : null;
      const benAcum = ba ? ba.totalCentavos : 0; const benMes = bm?.totalCentavos ?? 0;
      return {
        colaboradorId: l.colaboradorId, nome: l.nome, situacaoColaborador: l.situacaoColaborador, situacao: l.situacao, regime: calc.regime, divisor: calc.divisor, salarioBaseCentavos: sal,
        horas: { trabalhadasSeg: h.trabalhadasSeg, he50Seg: h.he50Seg, he100Seg: h.he100Seg, noturnasReduzidasSeg: h.noturnasReduzidasSeg, atrasoSeg: h.atrasoSeg, jornadasIncompletas: h.jornadasIncompletas },
        valores: { he50Centavos: he50, he100Centavos: he100, adicionalNoturnoCentavos: an, dsrCentavos: dsr, atrasoDescontoCentavos: atrasoV, adicionaisCentavos: adicionais },
        faltas: { confirmadas: faltasConf, escaladoSemMarcacaoAteHoje: semMarcacao != null && semMarcacao > 0 ? semMarcacao : 0 },
        beneficios: { vrAcumuladoCentavos: ba?.vrCentavos ?? 0, vtAcumuladoCentavos: ba?.vtCentavos ?? 0, vrMesCentavos: bm?.vrCentavos ?? 0, vtMesCentavos: bm?.vtCentavos ?? 0, diasMes: bm?.diasContemplados ?? 0, registradoCentavos: bm?.registradoForaDoPeriodoCentavos ?? 0, semEscalaAprovada: !extra.aprovada },
        remuneracaoBrutaEstimadaCentavos: bruto, custoAcumuladoCentavos: salProp != null ? salProp + (adicionais ?? 0) - (atrasoV ?? 0) + benAcum : null, projecaoMensalCentavos: brutoProj != null ? brutoProj - 0 + benMes : null,
        pagamentos: { comprovadosCentavos: null, motivo: "COMPROVANTES_NAO_INFORMADOS" }, pendencias: calc.pendencias, rubricas: calc.rubricas.map((r) => ({ rubrica: r.rubrica, natureza: r.natureza, quantidadeSeg: r.quantidadeSeg, valorCentavos: r.valorCentavos, situacao: r.situacao, motivos: r.motivos, parcelas: r.parcelas, regras: r.regras })),
        dsr: calc.dsr, memoriaJornadas: calc.memoria.jornadas.filter((j) => j.dia.startsWith(cp)).map((j) => ({ dia: j.dia, trabalhadoSeg: j.trabalhadoSeg, he50Seg: j.he50Seg ?? 0, feriadoSeg: j.feriadoSeg ?? 0, reduzidoNoturnoSeg: j.reduzidoNoturnoSeg ?? 0, atrasoSeg: j.atrasoSeg ?? 0, sinais: j.sinais, marcacoes: (j.marcacoes ?? []).map((m) => m.hora ?? m.momento) })), detalheBeneficios: bm?.detalhe ?? [],
      };
    });
    const soma = (f) => { const x = linhas.map(f).filter((n) => n != null); return x.length ? x.reduce((s, n) => s + n, 0) : null; };
    return {
      competencia: cp, diasDecorridos: decorridos, diasNoMes: dias.length, ateODia: decorridos ? dias[decorridos - 1] : null, estimativa: true,
      aviso: "Estimativa calculada pelo mesmo motor da Conferência salarial, sem depender da folha oficial. Encargos, INSS/IRRF e descontos legais não estão incluídos.",
      escalaAprovadaId: extra.aprovada?.id ?? null, valoresBeneficio: valores,
      totais: {
        colaboradores: linhas.length, comSalario: linhas.filter((l) => l.salarioBaseCentavos != null).length, semSalario: linhas.filter((l) => l.salarioBaseCentavos == null).length,
        salariosBaseCentavos: soma((l) => l.salarioBaseCentavos), trabalhadasSeg: linhas.reduce((s, l) => s + l.horas.trabalhadasSeg, 0), he50Seg: linhas.reduce((s, l) => s + l.horas.he50Seg, 0), he100Seg: linhas.reduce((s, l) => s + l.horas.he100Seg, 0),
        noturnasSeg: linhas.reduce((s, l) => s + (l.horas.noturnasReduzidasSeg ?? 0), 0), atrasoSeg: linhas.reduce((s, l) => s + l.horas.atrasoSeg, 0),
        he50Centavos: soma((l) => l.valores.he50Centavos), he100Centavos: soma((l) => l.valores.he100Centavos), adicionalNoturnoCentavos: soma((l) => l.valores.adicionalNoturnoCentavos), dsrCentavos: soma((l) => l.valores.dsrCentavos),
        faltasConfirmadas: linhas.reduce((s, l) => s + l.faltas.confirmadas, 0), escaladoSemMarcacao: linhas.reduce((s, l) => s + l.faltas.escaladoSemMarcacaoAteHoje, 0),
        vrAcumuladoCentavos: linhas.reduce((s, l) => s + l.beneficios.vrAcumuladoCentavos, 0), vtAcumuladoCentavos: linhas.reduce((s, l) => s + l.beneficios.vtAcumuladoCentavos, 0), vrMesCentavos: prevMes.totais.vrCentavos, vtMesCentavos: prevMes.totais.vtCentavos,
        remuneracaoBrutaEstimadaCentavos: soma((l) => l.remuneracaoBrutaEstimadaCentavos), custoAcumuladoCentavos: soma((l) => l.custoAcumuladoCentavos), projecaoMensalCentavos: soma((l) => l.projecaoMensalCentavos),
      },
      linhas,
    };
  }

  /** Proposta de VR/VT pela escala aprovada (somente leitura). Dias contemplados, valores por pessoa e total da unidade; revisões marcadas. */
  async function calcularBeneficiosDiarios(ctx, { competencia, periodo, ajustes = [], valores = null, agora = null }) {
    const cp = comp(competencia);
    return b.consultar(ctx, async (c, tx) => {
      autorizar(c, ACAO.COLABORADORES_VER);
      const sens = (c.permissoes ?? []).includes(ACAO.COLABORADORES_SENSIVEL);
      if (!sens) falhar(CODIGO.PERMISSAO_INSUFICIENTE, "VR/VT por pessoa exige acesso a dados sensíveis.", { acao: ACAO.COLABORADORES_SENSIVEL });
      let p; try { p = periodoDe({ competencia: cp, ...periodo }); } catch (e) { falhar(CODIGO.ENTRADA_INVALIDA, String(e.message), { campo: "periodo" }); }
      const { ativos, nomeUnidade } = await pessoasDaUnidade(tx, c, cp);
      const aprovada = await aprovadaDe(tx, c, cp);
      const regs = (await lista(tx, c, TIPO.BENEFICIO_COLABORADOR)).filter((r) => r.competencia === cp && ["VR", "VT"].includes(r.tipo));
      const hoje = hojeLocal(agora); const porPessoa = {};
      const marcas = await Promise.all(ativos.map(async (x) => [x.id, (await lista(tx, c, TIPO.MARCACAO_PONTO, { colaboradorId: x.id })).filter((m) => String(m.momento).length >= 10).map((m) => new Date(new Date(m.momento).getTime() - 3 * 3600000).toISOString().slice(0, 10))]));
      for (const [id, ds] of marcas) porPessoa[id] = [...new Set(ds)];
      const calc = calcularBeneficios({ grade: aprovada?.grade ?? {}, periodo: p, valores: valoresDaUnidade(nomeUnidade, valores), pessoas: ativos.map((x) => ({ id: x.id, nome: x.nome })), ausencias: await ausenciasDe(tx, c), ajustes, registrados: regs, diasComMarcacaoAteAgora: { hoje, porPessoa } });
      return { competencia: cp, escalaAprovadaId: aprovada?.id ?? null, ...calc, aviso: aprovada ? null : "Não há escala aprovada pela gestão neste mês: sem escala não há benefício calculado (nada é inferido).", regraInicial: "1 VR por dia/plantão escalado (inclusive feriado trabalhado); VT por dia de deslocamento elegível (valor diário). Folga, férias e afastamento não geram benefício; faltas e trocas pedem revisão, sem desconto automático." };
    });
  }

  /** Aprova a proposta: registra VR/VT (registro interno do módulo, idempotente por pessoa/tipo/período). NÃO gera conta a pagar nem pagamento. */
  async function aprovarBeneficiosDiarios(ctx, { competencia, periodo, ajustes = [], valores = null, justificativa }) {
    autorizar(ctx, ACAO.COLABORADORES_GERIR);
    const prop = await calcularBeneficiosDiarios(ctx, { competencia, periodo, ajustes, valores });
    if (!prop.escalaAprovadaId) falhar(CODIGO.OPERACAO_INVALIDA, "Aprove a escala do mês antes de aprovar os benefícios.", { motivo: "SEM_ESCALA_APROVADA" });
    if (!String(justificativa ?? "").trim()) falhar(CODIGO.ENTRADA_INVALIDA, "Informe a justificativa da aprovação.", { campo: "justificativa" });
    const parcela = parcelaDoPeriodo(prop.periodo); const criados = []; const ignorados = [];
    for (const l of prop.linhas) for (const [tipo, valor] of [["VR", l.aGerarVrCentavos], ["VT", l.aGerarVtCentavos]]) {
      if (valor <= 0) { ignorados.push({ colaboradorId: l.colaboradorId, tipo, motivo: "Nada a gerar (zero, já registrado ou fora da escala)." }); continue; }
      const r = await registrarBeneficio(ctx, { colaboradorId: l.colaboradorId, tipo, competencia: prop.competencia, valorCentavos: valor, parcela, descricao: `${prop.periodo.marca} ${tipo} ${l.diasContemplados} dia(s) — ${String(justificativa).slice(0, 120)}` });
      criados.push({ colaboradorId: l.colaboradorId, tipo, valorCentavos: valor, beneficioId: r.id });
    }
    return { periodo: prop.periodo, criados, ignorados, totalCentavos: criados.reduce((s, x) => s + x.valorCentavos, 0), contaAPagar: { gerada: false, motivo: "A integração com Contas a Pagar depende de autorização expressa da gestão." } };
  }

  /**
   * Fluxo do fechamento mensal INDEPENDENTE da folha: apuração diária → resolução de pendências → conferência da gestão → exportação dos eventos →
   * contabilidade → recebimento e conferência da folha oficial → pagamento e conciliação. A falta da folha oficial nunca trava as etapas anteriores.
   */
  async function consultarFluxoDoFechamento(ctx, { competencia, agora = null }) {
    const cp = comp(competencia);
    const conf = await consultarConferenciaSalarial(ctx, { competencia: cp, cenarios: ["BASE"] });
    const extra = await b.consultar(ctx, async (c, tx) => {
      autorizar(c, ACAO.COLABORADORES_VER);
      const exps = (await lista(tx, c, TIPO.EXPORTACAO_EVENTOS)).filter((x) => x.competencia === cp && x.situacao !== "CANCELADA");
      const folha = await folhaAtual(tx, c, cp);
      const marcas = (await lista(tx, c, TIPO.MARCACAO_PONTO)).filter((m) => m.competencia === cp);
      return { exps, folha, marcas: marcas.length, ultimaMarcacao: marcas.map((m) => m.momento).sort().at(-1) ?? null };
    });
    const dias = diasDaCompetencia(cp); const hoje = hojeLocal(agora);
    const decorridos = hoje < dias[0] ? 0 : hoje > dias.at(-1) ? dias.length : Number(hoje.slice(8));
    const pend = conf.linhas.reduce((s, l) => s + (l.resolucao?.questoes?.length ?? 0), 0);
    const todasProntas = conf.linhas.length > 0 && conf.linhas.every((l) => l.situacao === "PRONTO");
    const folhaEstado = extra.folha?.estado ?? null; const exportou = extra.exps.length > 0;
    const etapa = (id, titulo, estado, detalhe, extras = {}) => ({ id, titulo, estado, detalhe, ...extras });
    const etapas = [
      etapa("APURACAO", "Apuração diária", extra.marcas ? (decorridos >= dias.length ? "CONCLUIDA" : "EM_ANDAMENTO") : "SEM_DADOS", extra.marcas ? `${decorridos} de ${dias.length} dias apurados · ${extra.marcas} marcação(ões) do AvanteOne (originais preservadas).` : "Nenhuma marcação recebida nesta competência.", { ultimaMarcacao: extra.ultimaMarcacao }),
      etapa("PENDENCIAS", "Resolução de pendências", !extra.marcas ? "SEM_DADOS" : pend === 0 ? "CONCLUIDA" : "PENDENTE", pend === 0 ? "Nenhuma pergunta aberta." : `${pend} pergunta(s) objetiva(s) aguardando a gestão.`, { quantidade: pend }),
      etapa("CONFERENCIA", "Conferência da gestão", !extra.marcas ? "SEM_DADOS" : todasProntas ? "CONCLUIDA" : "PENDENTE", todasProntas ? "Todas as pessoas estão prontas para exportar." : `${conf.linhas.filter((l) => l.situacao !== "PRONTO").length} de ${conf.linhas.length} pessoa(s) ainda não estão prontas (pendência, sem salário/divisor ou sem ponto).`),
      etapa("EXPORTACAO", "Exportação dos eventos", exportou ? "CONCLUIDA" : todasProntas ? "PRONTA_PARA_EXPORTAR" : "BLOQUEADA", exportou ? `${extra.exps.length} exportação(ões) registrada(s) (a última: versão ${Math.max(...extra.exps.map((x) => x.versaoExportacao ?? 1))}).` : todasProntas ? "Pronta: gere o relatório de eventos para a contabilidade." : "Resolva as etapas anteriores para exportar sem pendência (ou exporte com ressalvas, se a gestão decidir)."),
      etapa("CONTABILIDADE", "Contabilidade", folhaEstado ? "CONCLUIDA" : exportou ? "AGUARDANDO_RETORNO" : "AGUARDANDO_EXPORTACAO", folhaEstado ? "Retorno da contabilidade recebido." : exportou ? "Aguardando a folha oficial da contabilidade." : "Depende da exportação."),
      etapa("FOLHA_OFICIAL", "Recebimento e conferência da folha oficial", !folhaEstado ? "AGUARDANDO_FOLHA" : ["CONFERIDA", "APROVADA", "CONTABILIZADA"].includes(folhaEstado) ? "CONCLUIDA" : "EM_CONFERENCIA", !folhaEstado ? "Folha oficial ainda não recebida: o acompanhamento segue normalmente com o cálculo do sistema." : `Folha oficial: ${folhaEstado.toLowerCase().replace("_", " ")}.`, { folhaEstado }),
      etapa("PAGAMENTO", "Pagamento e conciliação", folhaEstado === "CONTABILIZADA" ? "A_CONFERIR" : "AGUARDANDO_FOLHA", folhaEstado === "CONTABILIZADA" ? "Contas geradas: confira os comprovantes e a conciliação em Contas a Pagar." : "Só depois da folha oficial contabilizada. Nenhum pagamento é feito por este fluxo."),
    ];
    const atual = etapas.findIndex((e) => !["CONCLUIDA"].includes(e.estado));
    return { competencia: cp, etapaAtual: atual < 0 ? null : etapas[atual].id, etapas, independenteDaFolhaOficial: true, aviso: "Nenhuma etapa é executada automaticamente: exportar, contabilizar e pagar exigem ação e autorização próprias." };
  }

  return { consultarFluxoDoFechamento, consultarAcompanhamentoFinanceiro, calcularBeneficiosDiarios, aprovarBeneficiosDiarios };
}
