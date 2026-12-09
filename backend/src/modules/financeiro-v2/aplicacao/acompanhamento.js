// Colaboradores 3.0 — ACOMPANHAMENTO FINANCEIRO DIÁRIO e VR/VT. Não existe segundo motor: horas, HE 50/100, adicional noturno, DSR e atrasos vêm do MESMO
// motor da Conferência salarial (consultarConferenciaSalarial); aqui só se consolida por pessoa, se projeta o mês e se calcula VR/VT pela escala aprovada.
// Tudo é ESTIMATIVA até a folha oficial; a folha oficial nunca é pré-requisito. Sem salário/escala/regra = pendente (null), nunca zero.
import { CODIGO, falhar } from "../dominio/erros.js";
import { EVENTO_HISTORICO, TIPO } from "../dominio/catalogos.js";
import { ACAO, autorizar } from "../dominio/contexto.js";
import { presencaNaUnidade } from "../dominio/colaboradores.js";
import { diasDaCompetencia, ESTADO_ESCALA, TIPO_DIA } from "../dominio/escalasGestao.js";
import { calcularBeneficios, lancamentosManuais, periodoDe, resolverConfig, sugestaoDeValores } from "../dominio/beneficiosDiarios.js";
import { exigirTexto, exigirUuid } from "../dominio/validacao.js";
import { baseNaTransacao } from "./base.js";
import { operacoesEconomicas } from "./economico.js";

/** Permissões exigidas do contexto BRUTO (a derivada pode ser mais ampla): salário e dinheiro nunca por herança. */
const exigirDoContexto = (ctx, acoes) => { for (const a of acoes) if (!(ctx?.permissoes ?? []).includes(a)) falhar(CODIGO.PERMISSAO_INSUFICIENTE, "Permissão insuficiente para esta operação.", { acao: a }); };
const COMP = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
const comp = (v) => { if (!COMP.test(String(v ?? ""))) falhar(CODIGO.ENTRADA_INVALIDA, "Competência no formato AAAA-MM.", { campo: "competencia" }); return v; };
const hojeLocal = (agora) => new Date(new Date(agora ?? Date.now()).getTime() - 3 * 3600000).toISOString().slice(0, 10);
const rub = (calc, k) => calc?.rubricas?.find((r) => r.rubrica === k) ?? null;
const parcelaDoPeriodo = (p) => (p.tipo === "MENSAL" ? 1 : p.tipo === "QUINZENAL" ? p.codigo : p.tipo === "SEMANAL" ? 10 + p.codigo : 20 + Number(p.inicio.slice(8)));

const CENTAVOS_POR_REAL = 1_00;
export function operacoesDeAcompanhamento(b, { consultarConferenciaSalarial, registrarBeneficio, folhaAtual }) {
  const lista = (tx, c, tipo, onde) => tx.listar(c, tipo, onde ? { onde } : undefined);
  const pessoasDaUnidade = async (tx, c, cp) => {
    const [cols, lots] = await Promise.all([lista(tx, c, TIPO.COLABORADOR), lista(tx, c, TIPO.LOTACAO_COLABORADOR)]);
    const ativos = cols.filter((x) => (x.situacao === "ATIVO" || (x.desligamento ?? "") >= `${cp}-01`) && presencaNaUnidade(lots.filter((l) => l.colaboradorId === x.id), c.unidadeId, cp).aparece);
    const nome = lots.find((l) => l.unidadeLotacaoId === c.unidadeId && l.unidadeLotacaoNome)?.unidadeLotacaoNome ?? null;
    return { ativos, nomeUnidade: nome };
  };
  const configsDe = (tx, c) => lista(tx, c, TIPO.CONFIG_BENEFICIO);
  /** Valor diário da UNIDADE (configuração por ID) vigente no dia; null quando não configurado. */
  const valorUnidade = (configs, tipo, dia) => { const x = resolverConfig(configs.filter((k) => k.escopo === "UNIDADE"), { colaboradorId: null, tipo, dia }); return x ? { valorCentavos: x.valorCentavos, aplicaATodos: x.aplicaATodos === true, vigenciaInicio: x.vigenciaInicio } : null; };
  const manuaisDe = async (tx, c, cp, pessoas, ignorarIds = []) => lancamentosManuais({ obrigacoes: await lista(tx, c, TIPO.OBRIGACAO), pessoas, competencia: cp, ignorarIds });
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
      return { aprovada: await aprovadaDe(tx, c, cp), ausencias: await ausenciasDe(tx, c), eventos: await lista(tx, c, TIPO.EVENTO_COLABORADOR), regs: await lista(tx, c, TIPO.BENEFICIO_COLABORADOR), configs: await configsDe(tx, c), nomeUnidade, ids: new Set(ativos.map((x) => x.id)) };
    });
    const dias = diasDaCompetencia(cp); const hoje = hojeLocal(agora);
    const decorridos = hoje < dias[0] ? 0 : hoje > dias.at(-1) ? dias.length : Number(hoje.slice(8));
    const vu = (t) => valorUnidade(extra.configs, t, dias[0]);
    const valores = { vrCentavos: vu("VR")?.valorCentavos ?? null, vtCentavos: vu("VT")?.valorCentavos ?? null, atribuicao: vu("VR") || vu("VT") ? "CONFIGURADO_POR_UNIDADE" : "NAO_CONFIGURADO", sugestao: sugestaoDeValores(extra.nomeUnidade) };
    const configurado = Boolean(vu("VR") && vu("VT"));
    const grade = extra.aprovada?.grade ?? {};
    const pessoas = conf.linhas.map((l) => ({ id: l.colaboradorId, nome: l.nome }));
    const mensal = periodoDe({ tipo: "MENSAL", competencia: cp });
    const ate = decorridos ? periodoDe({ tipo: "PERSONALIZADO", competencia: cp, inicio: dias[0], fim: dias[decorridos - 1] }) : null;
    const prevMes = calcularBeneficios({ grade, periodo: mensal, configs: extra.configs, pessoas, ausencias: extra.ausencias, registrados: extra.regs.filter((r) => r.competencia === cp) });
    const prevAte = ate ? calcularBeneficios({ grade, periodo: ate, configs: extra.configs, pessoas, ausencias: extra.ausencias }) : null;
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
      const bruto = sal != null && salProp != null ? salProp + (adicionais ?? 0) - (atrasoV ?? 0) : null; // ACUMULADO até o dia (salário proporcional + adicionais − atrasos), não o salário mensal cheio
      const proj = temAdic && decorridos ? Math.round(adicionais * dias.length / decorridos) : temAdic ? 0 : null;
      const brutoProj = sal != null ? sal + (proj ?? 0) : null;
      const benAcum = configurado ? (ba ? ba.totalCentavos : 0) : null; const benMes = configurado ? (bm?.totalCentavos ?? 0) : null; // sem configuração: pendente, nunca zero
      return {
        colaboradorId: l.colaboradorId, nome: l.nome, situacaoColaborador: l.situacaoColaborador, situacao: l.situacao, regime: calc.regime, divisor: calc.divisor, salarioBaseCentavos: sal,
        horas: { trabalhadasSeg: h.trabalhadasSeg, he50Seg: h.he50Seg, he100Seg: h.he100Seg, noturnasReduzidasSeg: h.noturnasReduzidasSeg, atrasoSeg: h.atrasoSeg, jornadasIncompletas: h.jornadasIncompletas },
        valores: { he50Centavos: he50, he100Centavos: he100, adicionalNoturnoCentavos: an, dsrCentavos: dsr, atrasoDescontoCentavos: atrasoV, adicionaisCentavos: adicionais },
        faltas: { confirmadas: faltasConf, escaladoSemMarcacaoAteHoje: semMarcacao != null && semMarcacao > 0 ? semMarcacao : 0 },
        beneficios: { configurado, vrAcumuladoCentavos: configurado ? (ba?.vrCentavos ?? 0) : null, vtAcumuladoCentavos: configurado ? (ba?.vtCentavos ?? 0) : null, vrMesCentavos: configurado ? (bm?.vrCentavos ?? 0) : null, vtMesCentavos: configurado ? (bm?.vtCentavos ?? 0) : null, diasMes: bm?.diasContemplados ?? 0, registradoCentavos: bm?.registradoForaDoPeriodoCentavos ?? 0, semEscalaAprovada: !extra.aprovada },
        remuneracaoBrutaEstimadaCentavos: bruto, custoAcumuladoCentavos: salProp != null && benAcum != null ? salProp + (adicionais ?? 0) - (atrasoV ?? 0) + benAcum : null, projecaoMensalCentavos: brutoProj != null && benMes != null ? brutoProj + benMes : null,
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
        vrAcumuladoCentavos: configurado ? linhas.reduce((s, l) => s + l.beneficios.vrAcumuladoCentavos, 0) : null, vtAcumuladoCentavos: configurado ? linhas.reduce((s, l) => s + l.beneficios.vtAcumuladoCentavos, 0) : null, vrMesCentavos: configurado ? prevMes.totais.vrCentavos : null, vtMesCentavos: configurado ? prevMes.totais.vtCentavos : null,
        remuneracaoBrutaEstimadaCentavos: soma((l) => l.remuneracaoBrutaEstimadaCentavos), custoAcumuladoCentavos: soma((l) => l.custoAcumuladoCentavos), projecaoMensalCentavos: soma((l) => l.projecaoMensalCentavos),
      },
      linhas,
    };
  }

  /** Proposta de VR/VT pela escala aprovada (somente leitura). Dias contemplados, valores por pessoa e total da unidade; revisões marcadas. */
  async function calcularBeneficiosDiarios(ctx, { competencia, periodo, ajustes = [], agora = null }) {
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
      const configs = await configsDe(tx, c); const manuais = await manuaisDe(tx, c, cp, ativos.map((x) => ({ id: x.id, nome: x.nome })));
      const calc = calcularBeneficios({ grade: aprovada?.grade ?? {}, periodo: p, configs, cobertos: manuais.cobertos, pessoas: ativos.map((x) => ({ id: x.id, nome: x.nome })), ausencias: await ausenciasDe(tx, c), ajustes, registrados: regs, diasComMarcacaoAteAgora: { hoje, porPessoa } });
      const vr0 = valorUnidade(configs, "VR", p.inicio); const vt0 = valorUnidade(configs, "VT", p.inicio);
      const valoresUnidade = { vrCentavos: vr0?.valorCentavos ?? null, vtCentavos: vt0?.valorCentavos ?? null, vtParaTodos: vt0?.aplicaATodos === true, atribuicao: vr0 || vt0 ? "CONFIGURADO_POR_UNIDADE" : "NAO_CONFIGURADO", sugestao: sugestaoDeValores(nomeUnidade) };
      const configurado = Boolean(vr0 && vt0);
      const manuaisPeriodo = manuais.achadas.filter((a) => a.inicio <= p.fim && a.fim >= p.inicio);
      return { competencia: cp, escalaAprovadaId: aprovada?.id ?? null, ...calc, valores: valoresUnidade, configurado, manuais: { sobrepostos: manuaisPeriodo, semPeriodo: manuais.semPeriodo }, aviso: !configurado ? "Configure os valores de VR e VT desta unidade (por vigência) antes de aprovar: sem configuração o valor fica pendente, nunca presumido." : aprovada ? null : aprovada ? null : "Não há escala aprovada pela gestão neste mês: sem escala não há benefício calculado (nada é inferido).", regraInicial: "1 VR por dia/plantão escalado (inclusive feriado trabalhado); VT só para quem tem elegibilidade configurada (valor diário, vezes os deslocamentos previstos). Folga, férias e afastamento não geram benefício; faltas e trocas pedem revisão, sem desconto automático." };
    });
  }

  /** Aprova a proposta: registra VR/VT (registro interno do módulo, idempotente por pessoa/tipo/período). NÃO gera conta a pagar nem pagamento. */
  async function aprovarBeneficiosDiarios(ctx, { competencia, periodo, ajustes = [], justificativa }) {
    autorizar(ctx, ACAO.COLABORADORES_GERIR);
    const prop = await calcularBeneficiosDiarios(ctx, { competencia, periodo, ajustes });
    if (!prop.escalaAprovadaId) falhar(CODIGO.OPERACAO_INVALIDA, "Aprove a escala do mês antes de aprovar os benefícios.", { motivo: "SEM_ESCALA_APROVADA" });
    if (!prop.configurado) falhar(CODIGO.OPERACAO_INVALIDA, "Configure o VR e o VT desta unidade antes de aprovar.", { motivo: "BENEFICIO_NAO_CONFIGURADO" });
    if (prop.manuais?.semPeriodo?.length) falhar(CODIGO.POSSIVEL_DUPLICIDADE, `${prop.manuais.semPeriodo.length} lançamento(s) manual(is) de VR/VT na competência não informam o período na descrição: confira antes de aprovar para não duplicar.`, { motivo: "MANUAL_SEM_PERIODO", itens: prop.manuais.semPeriodo.slice(0, 20) });
    if (!String(justificativa ?? "").trim()) falhar(CODIGO.ENTRADA_INVALIDA, "Informe a justificativa da aprovação.", { campo: "justificativa" });
    const parcela = parcelaDoPeriodo(prop.periodo); const criados = []; const ignorados = [];
    for (const l of prop.linhas) for (const [tipo, valor] of [["VR", l.aGerarVrCentavos], ["VT", l.aGerarVtCentavos]]) {
      if (valor <= 0) { ignorados.push({ colaboradorId: l.colaboradorId, tipo, motivo: "Nada a gerar (zero, já registrado ou fora da escala)." }); continue; }
      const r = await registrarBeneficio(ctx, { colaboradorId: l.colaboradorId, tipo, competencia: prop.competencia, valorCentavos: valor, parcela, descricao: `${prop.periodo.marca} ${tipo} ${l.diasContemplados} dia(s) — ${String(justificativa).slice(0, 120)}`, dias: l.detalhe.filter((x) => (tipo === "VR" ? x.vr : x.vt) > 0).map((x) => x.data), valorDiarioCentavos: l.detalhe.find((x) => (tipo === "VR" ? x.vr : x.vt) > 0)?.[tipo === "VR" ? "vr" : "vt"] ?? null, periodoInicio: prop.periodo.inicio, periodoFim: prop.periodo.fim });
      criados.push({ colaboradorId: l.colaboradorId, tipo, valorCentavos: valor, beneficioId: r.id });
    }
    return { periodo: prop.periodo, criados, ignorados, totalCentavos: criados.reduce((s, x) => s + x.valorCentavos, 0), contaAPagar: { gerada: false, motivo: "Gerar as contas é a próxima etapa, por ação expressa e com permissão financeira." } };
  }

  // ── Configuração de VR/VT por ID da unidade (vigência, histórico, individual) ───────────────────────────────────
  async function consultarConfigBeneficios(ctx) {
    return b.consultar(ctx, async (c, tx) => {
      autorizar(c, ACAO.COLABORADORES_VER);
      const sens = (ctx.permissoes ?? []).includes(ACAO.COLABORADORES_SENSIVEL);
      const [configs, cols, lots] = await Promise.all([configsDe(tx, c), lista(tx, c, TIPO.COLABORADOR), lista(tx, c, TIPO.LOTACAO_COLABORADOR)]);
      const nomes = new Map(cols.map((x) => [x.id, x.nome]));
      const nomeUnidade = lots.find((l) => l.unidadeLotacaoId === c.unidadeId && l.unidadeLotacaoNome)?.unidadeLotacaoNome ?? null;
      const ord = [...configs].sort((a, z) => (a.vigenciaInicio < z.vigenciaInicio ? 1 : -1));
      return { unidadeId: c.unidadeId, sugestao: sugestaoDeValores(nomeUnidade), sensivel: sens,
        configuracoes: ord.map((x) => ({ id: x.id, escopo: x.escopo, colaboradorId: x.colaboradorId ?? null, nome: x.colaboradorId ? nomes.get(x.colaboradorId) ?? null : null, tipo: x.tipo, valorCentavos: sens ? x.valorCentavos : null, elegivel: x.elegivel, aplicaATodos: x.aplicaATodos, deslocamentosPorDia: x.deslocamentosPorDia, vigenciaInicio: x.vigenciaInicio, vigenciaFim: x.vigenciaFim ?? null })) };
    });
  }
  /** Cria uma vigência (a anterior em aberto do mesmo escopo/tipo é encerrada no dia anterior, com histórico). */
  async function configurarBeneficio(ctx, e) {
    exigirDoContexto(ctx, [ACAO.COLABORADORES_GERIR, ACAO.COLABORADORES_SENSIVEL]);
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const escopo = e.escopo === "COLABORADOR" ? "COLABORADOR" : "UNIDADE"; const tipo = e.tipo;
      if (!["VR", "VT"].includes(tipo)) falhar(CODIGO.ENTRADA_INVALIDA, "Tipo: VR ou VT.", { campo: "tipo" });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(e.vigenciaInicio ?? ""))) falhar(CODIGO.ENTRADA_INVALIDA, "Informe o início da vigência (AAAA-MM-DD).", { campo: "vigenciaInicio" });
      const elegivel = e.elegivel !== false;
      if (elegivel && !(Number.isInteger(e.valorCentavos) && e.valorCentavos > 0 && e.valorCentavos <= 100000)) falhar(CODIGO.ENTRADA_INVALIDA, "Valor diário em centavos inteiros (até R$ 1.000,00).", { campo: "valorCentavos" });
      const colaboradorId = escopo === "COLABORADOR" ? exigirUuid(e.colaboradorId, "colaboradorId") : null;
      if (colaboradorId) await b.obterOuFalhar(tx, c, TIPO.COLABORADOR, colaboradorId, "Colaborador");
      const just = exigirTexto(e.justificativa, "justificativa", { max: 300 });
      const todas = (await configsDe(tx, c)).filter((x) => x.tipo === tipo && x.escopo === escopo && (x.colaboradorId ?? null) === colaboradorId);
      const igual = todas.find((x) => x.vigenciaInicio === e.vigenciaInicio);
      if (igual) falhar(CODIGO.POSSIVEL_DUPLICIDADE, "Já existe uma configuração começando nesta data: use outra data de vigência.", { configId: igual.id });
      for (const x of todas.filter((k) => !k.vigenciaFim && k.vigenciaInicio < e.vigenciaInicio)) {
        const fim = new Date(Date.parse(`${e.vigenciaInicio}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
        await b.alterar(tx, c, TIPO.CONFIG_BENEFICIO, x, { vigenciaFim: fim }, EVENTO_HISTORICO.AJUSTE, `Encerrada pela nova vigência de ${e.vigenciaInicio}`);
      }
      return b.criar(tx, c, TIPO.CONFIG_BENEFICIO, { escopo, colaboradorId, tipo, valorCentavos: elegivel ? e.valorCentavos : (Number.isInteger(e.valorCentavos) ? e.valorCentavos : null), elegivel, aplicaATodos: escopo === "UNIDADE" && e.aplicaATodos === true, deslocamentosPorDia: Number.isInteger(e.deslocamentosPorDia) && e.deslocamentosPorDia >= 1 && e.deslocamentosPorDia <= 6 ? e.deslocamentosPorDia : 1, vigenciaInicio: e.vigenciaInicio, vigenciaFim: null }, just);
    });
  }

  // ── Contas a Pagar: prévia e geração (ação expressa, permissão financeira, sem duplicidade) ─────────────────────
  const GRUPO = { VR: { categoria: "VALE_REFEICAO", fornecedor: "Funcionários — Vale-refeição" }, VT: { categoria: "VALE_TRANSPORTE", fornecedor: "Funcionários — Vale-transporte" } };
  const dBR = (d) => `${d.slice(8)}/${d.slice(5, 7)}`;
  const descricaoDaObrigacao = (r, nome) => { const ds = [...(r.dias ?? [])].sort(); const [a, z] = [r.periodoInicio, r.periodoFim]; const diario = r.valorDiarioCentavos; const n = ds.length;
    return `${r.tipo} - ${nome} | Período: ${dBR(a)} a ${dBR(z)}/${z.slice(0, 4)} | Dias contemplados: ${ds.map((d) => d.slice(8)).join(", ")} | ${n} dia(s)${diario ? ` x R$ ${Math.trunc(diario / CENTAVOS_POR_REAL)},${String(diario % CENTAVOS_POR_REAL).padStart(2, "0")}` : ""}`.slice(0, 480); };
  async function montarPrevia(tx, c, { competencia, periodo }) {
    const cp = comp(competencia); const p = periodoDe({ competencia: cp, ...periodo }); const marca = p.marca;
    const [regs, cols, obrs] = await Promise.all([lista(tx, c, TIPO.BENEFICIO_COLABORADOR), lista(tx, c, TIPO.COLABORADOR), lista(tx, c, TIPO.OBRIGACAO)]);
    const obrPor = new Map(obrs.map((o) => [o.id, o]));
    const nomes = new Map(cols.map((x) => [x.id, x.nome]));
    const doPeriodo = regs.filter((r) => r.competencia === cp && ["VR", "VT"].includes(r.tipo) && String(r.descricao ?? "").includes(marca) && r.situacao !== "CANCELADO");
    const manuais = await manuaisDe(tx, c, cp, cols.map((x) => ({ id: x.id, nome: x.nome })), []);
    const itens = []; const pendencias = [];
    for (const r of doPeriodo) {
      const nome = nomes.get(r.colaboradorId) ?? "?";
      if (r.obrigacaoId) { itens.push({ beneficioId: r.id, colaboradorId: r.colaboradorId, nome, tipo: r.tipo, valorCentavos: r.valorCentavos, acao: "JA_GERADA", obrigacaoId: r.obrigacaoId, situacao: obrPor.get(r.obrigacaoId)?.situacao ?? null, saldoCentavos: obrPor.get(r.obrigacaoId)?.saldoCentavos ?? null, liquidadoCentavos: obrPor.get(r.obrigacaoId)?.liquidadoCentavos ?? null, vencimento: obrPor.get(r.obrigacaoId)?.vencimento ?? null }); continue; }
      if (!Array.isArray(r.dias) || !r.dias.length || !r.periodoInicio) { pendencias.push({ beneficioId: r.id, nome, tipo: r.tipo, motivo: "Benefício registrado sem os dias contemplados (registro antigo): não é possível descrever a obrigação." }); continue; }
      const conflito = manuais.achadas.find((a) => a.colaboradorId === r.colaboradorId && a.tipo === r.tipo && r.dias.some((d) => d >= a.inicio && d <= a.fim));
      if (conflito) { pendencias.push({ beneficioId: r.id, nome, tipo: r.tipo, motivo: `Já há conta a pagar de ${r.tipo} cobrindo dias deste benefício (${dBR(conflito.inicio)} a ${dBR(conflito.fim)}, ${conflito.descricao.slice(0, 80)}). Recalcule o período para excluir os dias já lançados.`, obrigacaoExistenteId: conflito.obrigacaoId }); continue; }
      const sem = manuais.semPeriodo.find((a) => a.colaboradorId === r.colaboradorId && a.tipo === r.tipo);
      if (sem) { pendencias.push({ beneficioId: r.id, nome, tipo: r.tipo, motivo: "Existe lançamento manual do mesmo benefício sem período na descrição: confira para não duplicar.", obrigacaoExistenteId: sem.obrigacaoId }); continue; }
      itens.push({ beneficioId: r.id, colaboradorId: r.colaboradorId, nome, tipo: r.tipo, valorCentavos: r.valorCentavos, acao: "CRIAR", descricao: descricaoDaObrigacao(r, nome), dias: r.dias, categoria: GRUPO[r.tipo].categoria, fornecedor: GRUPO[r.tipo].fornecedor, chave: `beneficio-obrigacao:${r.id}` });
    }
    const criar = itens.filter((i) => i.acao === "CRIAR");
    return { competencia: cp, periodo: p, itens, pendencias, totais: { aGerarCentavos: criar.reduce((s, i) => s + i.valorCentavos, 0), obrigacoesAGerar: criar.length, jaGeradas: itens.filter((i) => i.acao === "JA_GERADA").length, pendencias: pendencias.length } };
  }
  /** Prévia das obrigações (somente leitura): o que seria criado, o que já existe e o que impede. */
  async function previaObrigacoesBeneficios(ctx, { competencia, periodo }) {
    return b.consultar(ctx, async (c, tx) => {
      autorizar(c, ACAO.COLABORADORES_VER); autorizar(c, ACAO.COLABORADORES_SENSIVEL);
      return { ...(await montarPrevia(tx, c, { competencia, periodo })), geraRealmente: false, aviso: "Prévia: nada foi lançado. Gerar exige ação expressa e permissão financeira; pagamento e baixa continuam fora deste fluxo." };
    });
  }
  /** Gera as contas a pagar (VR e VT por colaborador). Tudo ou nada; idempotente por benefício; não paga nem baixa. */
  async function gerarObrigacoesBeneficios(ctx, { competencia, periodo, vencimento = null, justificativa }) {
    exigirDoContexto(ctx, [ACAO.COLABORADORES_GERIR, ACAO.REGISTRAR, ACAO.COLABORADORES_SENSIVEL]);
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const just = exigirTexto(justificativa, "justificativa", { max: 300 });
      const cp = comp(competencia); await tx.travar(c, `beneficios-obrigacoes:${cp}`, "EXCLUSIVA");
      const prev = await montarPrevia(tx, c, { competencia: cp, periodo });
      if (prev.pendencias.length) falhar(CODIGO.OPERACAO_INVALIDA, `${prev.pendencias.length} pendência(s) impedem gerar as contas (nada foi gravado).`, { motivo: "PENDENCIAS_DAS_OBRIGACOES", pendencias: prev.pendencias.slice(0, 50) });
      const criar = prev.itens.filter((i) => i.acao === "CRIAR");
      if (!criar.length) return { ...prev, criadas: [], idempotente: true };
      const venc = vencimento ?? b.hoje(); if (!/^\d{4}-\d{2}-\d{2}$/.test(String(venc))) falhar(CODIGO.ENTRADA_INVALIDA, "Vencimento AAAA-MM-DD.", { campo: "vencimento" });
      await b.exigirCompetenciaEditavel(tx, c, cp);
      const economico = operacoesEconomicas(baseNaTransacao(b, tx, c)); const criadas = [];
      for (const i of criar) {
        const cat = (await b.categoriaPorCodigo(tx, c, i.categoria)) ? i.categoria : (await b.categoriaPorCodigo(tx, c, "BENEFICIOS")) ? "BENEFICIOS" : null;
        if (!cat) falhar(CODIGO.CATEGORIA_INVALIDA, `A unidade não tem a categoria ${i.categoria} nem BENEFICIOS no plano de contas.`, { motivo: "SEM_CATEGORIA_DE_BENEFICIO" });
        const r = await economico.registrarObrigacao(c, { contraparteNova: { tipo: "OUTRO", nome: i.fornecedor }, valorOriginalCentavos: i.valorCentavos, categoria: cat, descricao: i.descricao, competencia: cp, dataEmissao: venc < b.hoje() ? venc : b.hoje(), vencimento: venc, fonte: { sistema: "OUTRO", idExterno: i.chave }, observacao: `Colaboradores 3.0 — ${just}` });
        const reg = await b.obterOuFalhar(tx, c, TIPO.BENEFICIO_COLABORADOR, i.beneficioId, "Benefício");
        await b.alterar(tx, c, TIPO.BENEFICIO_COLABORADOR, reg, { obrigacaoId: r.obrigacoes[0].id }, EVENTO_HISTORICO.AJUSTE, `Conta a pagar gerada: ${just}`);
        criadas.push({ beneficioId: i.beneficioId, colaboradorId: i.colaboradorId, tipo: i.tipo, valorCentavos: i.valorCentavos, obrigacaoId: r.obrigacoes[0].id });
      }
      return { ...prev, criadas, idempotente: false, aviso: "Contas criadas em aberto. Nenhum pagamento ou baixa foi feito." };
    });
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

  return { consultarConfigBeneficios, configurarBeneficio, previaObrigacoesBeneficios, gerarObrigacoesBeneficios, consultarFluxoDoFechamento, consultarAcompanhamentoFinanceiro, calcularBeneficiosDiarios, aprovarBeneficiosDiarios };
}
