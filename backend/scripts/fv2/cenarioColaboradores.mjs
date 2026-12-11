// Cenário SINTÉTICO de Colaboradores (só em memória, só para a prévia e as capturas locais). Nenhum nome, valor ou documento real.
// Uso: `preparar` da plataforma simulada. Exige FV2_COLABORADORES=1 e FV2_COLABORADORES_PROVISAO=1 no processo.
// Monta: 10 pessoas em duas lojas fictícias, contratos com carga própria, jornadas (inclusive noturna que passa da meia-noite),
// quatro marcações por dia em novembro (com lacunas, sem registro e jornada incompleta), regras com fonte fictícia, eventos,
// benefícios e uma folha oficial EM CONFERÊNCIA (nada aprovado, nada contabilizado).
import { clienteDaConexao } from "../../src/modules/fv2-integracao/pontoAvanteOne.js";
import { AMBIENTE_FICTICIO, BASE_FICTICIA } from "./avanteoneSimulado.mjs";
const LOJA_1 = "bbbbbbbb-0000-4000-8000-0000000000c1";
const LOJA_2 = "bbbbbbbb-0000-4000-8000-0000000000c2";
const FONTE = "SINTETICO";

const PESSOAS = [
  { nome: "Ana Ribeiro (fictícia)", cargo: "Atendente", salario: 180000, carga: 220, loja: 1, turno: "dia", admissao: "2025-03-10" },
  { nome: "Bruno Matos (fictício)", cargo: "Atendente", salario: 180000, carga: 220, loja: 1, turno: "dia", admissao: "2025-07-01" },
  { nome: "Carla Nunes (fictícia)", cargo: "Líder de turno", salario: 240000, carga: 220, loja: 1, turno: "tarde", admissao: "2024-11-04" },
  { nome: "Diego Prado (fictício)", cargo: "Montador", salario: 175000, carga: 220, loja: 1, turno: "noite", admissao: "2026-02-02" },
  { nome: "Elisa Moura (fictícia)", cargo: "Caixa", salario: 185000, carga: 180, loja: 1, turno: "tarde", admissao: "2026-05-18" },
  { nome: "Fábio Lima (fictício)", cargo: "Montador", salario: 175000, carga: 220, loja: 2, turno: "noite", admissao: "2025-09-15" },
  { nome: "Gabriela Sá (fictícia)", cargo: "Atendente", salario: 180000, carga: 220, loja: 2, turno: "dia", admissao: "2026-01-12" },
  { nome: "Heitor Alves (fictício)", cargo: "Gerente", salario: 420000, carga: 220, loja: 2, turno: "dia", admissao: "2023-06-01" },
  { nome: "Isadora Reis (fictícia)", cargo: "Atendente", salario: null, carga: null, loja: 2, turno: "tarde", admissao: "2026-11-03" },
  { nome: "João Teles (fictício)", cargo: "Entregador interno", salario: 170000, carga: 220, loja: 1, turno: "dia", admissao: "2024-02-01", desligado: "2026-10-31" },
];
// Turno → [entrada, saída p/ intervalo, retorno, saída] em horas locais (a noite passa da meia-noite).
const TURNOS = { dia: ["08:00", "12:00", "13:00", "16:20"], tarde: ["14:00", "18:00", "19:00", "22:20"], noite: ["18:00", "22:00", "23:00", "02:20"] };
const pad = (n) => String(n).padStart(2, "0");
const somarDia = (dia, n) => { const d = new Date(`${dia}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const deslocar = (hhmm, min) => { const [h, m] = hhmm.split(":").map(Number); const t = h * 60 + m + min; return { hhmm: `${pad(Math.floor(((t % 1440) + 1440) % 1440 / 60))}:${pad(((t % 60) + 60) % 60)}`, viraDia: t >= 1440 }; };

export default async ({ nucleo: n, contexto, unidades }) => {
  const A = contexto(unidades[0].id);
  await n.configurarUnidade(A, { nomeExibicao: "Rede Demonstração (sintética)", justificativa: "cenário de colaboradores" }).catch(() => {});
  const lei = { tipo: "LEI", referencia: "CLT (referência fictícia de demonstração)" };
  const cct = { tipo: "CCT", referencia: "CCT fictícia de demonstração 2026" };
  const regras = [
    { tipo: "HORA_EXTRA", fonte: cct, vigenciaInicio: "2026-01-01", parametros: { faixas: [{ percentualBp: 5000 }], percentualDescansoBp: 10000 } },
    { tipo: "ADICIONAL_NOTURNO", fonte: cct, vigenciaInicio: "2026-01-01", parametros: { inicio: "22:00", fim: "05:00", percentualBp: 2000, segundosHoraNoturna: 3150, prorrogacao: false } },
    { tipo: "DIVISOR_HORAS", fonte: { tipo: "DP", referencia: "Ofício fictício do DP" }, vigenciaInicio: "2026-01-01", parametros: { divisor: 220 } },
    { tipo: "VENCIMENTO", fonte: lei, vigenciaInicio: "2020-01-01", parametros: { codigo: "INSS", modo: "DIA_FIXO", dia: 20, ajuste: "ANTECIPAR", sabadoUtil: false } },
    { tipo: "VENCIMENTO", fonte: lei, vigenciaInicio: "2020-01-01", parametros: { codigo: "FGTS", modo: "DIA_FIXO", dia: 20, ajuste: "ANTECIPAR", sabadoUtil: false } },
  ];
  for (const r of regras) await n.registrarRegraTrabalhista(A, r).catch((e) => console.error("regra", r.tipo, e.message));

  const ids = [];
  for (const [i, p] of PESSOAS.entries()) {
    const col = await n.cadastrarColaborador(A, { nome: p.nome, admissao: p.admissao, chave: `demo-col-${i}` });
    ids.push(col.id);
    if (p.salario) await n.registrarContrato(A, { colaboradorId: col.id, cargo: p.cargo, salarioBaseCentavos: p.salario, cargaMensalHoras: p.carga, vigenciaInicio: p.admissao, fonte: "Contrato fictício", justificativa: "Admissão" });
    const loja = p.loja === 1 ? { id: LOJA_1, nome: "Loja Centro (fictícia)" } : { id: LOJA_2, nome: "Loja Shopping (fictícia)" };
    await n.registrarLotacao(A, { colaboradorId: col.id, unidadeLotacaoId: loja.id, unidadeLotacaoNome: loja.nome, centroCusto: p.loja === 1 ? "CENTRO" : "SHOPPING", vigenciaInicio: p.admissao, justificativa: "Lotação informada pela gestão" });
    await n.vincularIdentificador(A, { colaboradorId: col.id, tipo: "PONTO_EXTERNO", fonte: FONTE, valor: `ext-${i}` });
    await n.vincularIdentificador(A, { colaboradorId: col.id, tipo: "MATRICULA_DP", fonte: "FORTES_PESSOAL", valor: String(900100 + i) });
    const carga = p.carga === 180 ? 360 : 440;
    await n.registrarJornada(A, { colaboradorId: col.id, minutosPorDiaSemana: [0, carga, carga, carga, carga, carga, p.carga === 180 ? 0 : 240], escala: p.turno === "noite" ? "6x1 noturna" : "6x1", vigenciaInicio: p.admissao }).catch((e) => console.error("jornada", e.message));
    if (p.desligado) await n.alterarSituacaoDoColaborador?.(A, { colaboradorId: col.id, situacao: "DESLIGADO", data: p.desligado, justificativa: "Pedido de demissão (fictício)" }).catch((e) => console.error("situação", e.message));
  }

  // Marcações de 01 a 24/11 (a prévia "hoje" é 25/11). Domingo é folga; lacunas deliberadas para mostrar os estados do calendário.
  const registros = [];
  for (const [i, p] of PESSOAS.entries()) {
    if (p.desligado) continue;
    for (let d = 1; d <= 24; d++) {
      const dia = `2026-11-${pad(d)}`;
      const semana = new Date(`${dia}T12:00:00Z`).getUTCDay();
      if (semana === 0) continue; // folga
      if (p.carga === 180 && semana === 6) continue;
      if (dia < p.admissao) continue;
      if ((i === 1 && d === 10) || (i === 6 && (d === 17 || d === 18))) continue; // sem registro (não é falta automática)
      const extra = (i === 2 && [5, 12, 19].includes(d)) ? 75 : (i === 3 && d % 4 === 0) ? 40 : (i === 7 && semana === 6) ? 120 : 0;
      const atraso = (i === 0 && [6, 13].includes(d)) ? 18 : (i === 4 && d === 11) ? 35 : 0;
      const base = TURNOS[p.turno];
      const horarios = [deslocar(base[0], atraso), deslocar(base[1], 0), deslocar(base[2], 0), deslocar(base[3], extra)];
      const tipos = ["ENTRADA", "SAIDA", "ENTRADA", "SAIDA"];
      const incompleta = i === 5 && d === 14; // esqueceu a saída final
      for (let k = 0; k < 4; k++) {
        if (incompleta && k === 3) continue;
        const h = horarios[k];
        const viraDia = p.turno === "noite" && k >= 2 && Number(h.hhmm.slice(0, 2)) < 12;
        const data = viraDia ? somarDia(dia, 1) : dia;
        registros.push({ idExterno: `m-${i}-${d}-${k}`, colaboradorExterno: `ext-${i}`, momento: `${data}T${h.hhmm}:00-03:00`, tipo: tipos[k], revisao: "1" });
      }
    }
  }
  await n.importarMarcacoes(A, { fonte: FONTE, registros }).catch((e) => console.error("marcações", e.message));
  await n.consolidarCompetencia?.(A, { competencia: "2026-11" }).catch((e) => console.error("consolidar", e.message));

  const ev = async (i, e) => n.registrarEventoColaborador(A, { colaboradorId: ids[i], competencia: "2026-11", chave: `demo-ev-${i}-${e.tipo}-${e.inicio ?? ""}`, ...e }).catch((x) => console.error("evento", e.tipo, x.message));
  await ev(0, { tipo: "ATRASO", inicio: "2026-11-06", segundos: 1080 });
  await ev(4, { tipo: "ATRASO", inicio: "2026-11-11", segundos: 2100 });
  await ev(2, { tipo: "GRATIFICACAO", valorCentavos: 20000, descricao: "Meta do mês (fictícia)" });
  await ev(4, { tipo: "QUEBRA_DE_CAIXA", valorCentavos: 9000 });
  await ev(7, { tipo: "FERIAS", inicio: "2026-11-23", fim: "2026-12-12" });
  await ev(1, { tipo: "ATESTADO", inicio: "2026-11-10", fim: "2026-11-10", descricao: "Atestado de 1 dia (fictício)" });

  const ben = async (i, tipo, valorCentavos) => n.registrarBeneficio(A, { colaboradorId: ids[i], tipo, competencia: "2026-11", valorCentavos }).catch((x) => console.error("benefício", x.message));
  for (const i of [0, 1, 2, 3, 4, 5, 6, 7]) { await ben(i, "VR", 26000); await ben(i, "VT", i % 2 ? 19800 : 0 || 17600); }
  await ben(3, "ADIANTAMENTO", 60000);

  // Folha oficial de NOVEMBRO importada e mantida EM CONFERÊNCIA (nada aprovado nem contabilizado).
  const itens = [];
  for (const [i, p] of PESSOAS.entries()) {
    if (p.desligado || !p.salario) continue;
    const he = i === 2 ? 12400 : i === 3 ? 6800 : i === 7 ? 15500 : 0;
    const not = p.turno === "noite" ? 9200 : p.turno === "tarde" ? 1500 : 0;
    itens.push({ colaboradorId: ids[i], rubrica: "SALARIO_BASE", natureza: "PROVENTO", valorCentavos: p.salario });
    if (he) itens.push({ colaboradorId: ids[i], rubrica: "HORA_EXTRA_50", natureza: "PROVENTO", valorCentavos: he });
    if (not) itens.push({ colaboradorId: ids[i], rubrica: "ADICIONAL_NOTURNO", natureza: "PROVENTO", valorCentavos: not });
    itens.push({ colaboradorId: ids[i], rubrica: "INSS", natureza: "DESCONTO", valorCentavos: Math.round(p.salario * 0.085) });
    itens.push({ colaboradorId: ids[i], rubrica: "FGTS", natureza: "ENCARGO_PATRONAL", valorCentavos: Math.round(p.salario * 0.08) });
  }
  await n.importarFolha(A, { competencia: "2026-11", origem: "FOLHA_OFICIAL", itens, arquivoNome: "folha-novembro-ficticia.pdf" }).catch((e) => console.error("folha", e.message));
  await n.conferirFolha?.(A, { competencia: "2026-11" }).catch((e) => console.error("conferir", e.message));
  await n.gerarProvisaoSalarial?.(A, { competencia: "2026-11" }).catch((e) => console.error("provisão", e.message));

  // Integração AvanteOne FICTÍCIA (só com avanteoneSimulado.mjs ligado neste processo): conexão "demonstracao-ficticia", teste,
  // prévia de correspondências, 3 vínculos confirmados (decisão humana simulada) e outubro importado. Novembro não muda.
  if (process.env.FV2_AVANTEONE_AMBIENTES?.startsWith(`${AMBIENTE_FICTICIO}=`)) {
    const cliente = (cx) => clienteDaConexao(cx, { env: process.env });
    const cx = await n.configurarConexaoDoPonto(A, { ambiente: AMBIENTE_FICTICIO, baseUrl: BASE_FICTICIA, mapaDeUnidades: { 1: LOJA_1, 2: LOJA_2 } });
    const passo = (nome, fn) => fn().catch((e) => console.error(`ponto fictício · ${nome}`, e.message));
    await passo("testar", () => n.testarConexaoDoPonto(A, { conexaoId: cx.id, cliente, chave: "demo-teste" }));
    await passo("colaboradores", () => n.sincronizarColaboradoresDoPonto(A, { conexaoId: cx.id, cliente, chave: "demo-colab" }));
    for (const [k, i] of [[101, 0], [102, 1], [103, 2]]) await passo(`confirmar ${k}`, () => n.confirmarCorrespondenciaDoPonto(A, { conexaoId: cx.id, idExterno: String(k), colaboradorId: ids[i], justificativa: "Conferido pelo gestor (demonstração fictícia)" }));
    await passo("histórico de outubro", () => n.importarPeriodoHistoricoDoPonto(A, { conexaoId: cx.id, cliente, inicio: "2026-10-01", fim: "2026-10-31", chave: "demo-historico" }));
    await passo("marcações", () => n.sincronizarMarcacoesDoPonto(A, { conexaoId: cx.id, cliente, inicio: "2026-10-01", fim: "2026-10-31", chave: "demo-marcacoes" }));
  }
};
