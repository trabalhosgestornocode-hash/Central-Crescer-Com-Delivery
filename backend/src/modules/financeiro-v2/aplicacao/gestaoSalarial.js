// COLABORADORES — FASE 3: gestão salarial contínua (aplicação). Espelho de dominio/gestaoSalarial.js; migração 0041.
//
//   * Provisão por colaborador e competência, recalculada pela rotina (agendador) e a cada alteração do próprio módulo (contrato,
//     evento, benefício) quando a competência já tem provisão. Previsão NUNCA é conta a pagar: não aceita baixa.
//   * Contabilização da folha APROVADA: converte a previsão em obrigação REAL pelo mecanismo existente (registrarObrigacao: mesma
//     validação, idempotência, calendário e DRE). Nunca cria segunda conta quando há lançamento manual correspondente; competências
//     com vencimento passado exigem a conciliação dos pagamentos históricos antes.
//   * Valores por colaborador só com colaboradores_sensivel (e cada leitura com valores deixa CONSULTA_SENSIVEL). Sem ela: horas,
//     contagens e estados, nunca dinheiro por pessoa.
import { CODIGO, falhar } from "../dominio/erros.js";
import { EVENTO_HISTORICO, TIPO } from "../dominio/catalogos.js";
import { ACAO, autorizar } from "../dominio/contexto.js";
import { exigirTexto, exigirUuid, semCamposDesconhecidos } from "../dominio/validacao.js";
import {
  ESTADO_FOLHA, FOLHA_FECHADA, GRUPO_OBRIGACAO, agruparPor, chaveDaObrigacaoDaFolha, diasDaCompetencia, lotacaoEm, mascararColaborador, lotadoNaUnidadeNoPeriodo, presencaNaUnidade, previaDeObrigacoes, totaisDaFolha, vigenteEm,
} from "../dominio/colaboradores.js";
import {
  CATEGORIA_OBRIGACOES_TRABALHISTAS, EVENTO_COM_PERIODO, EVENTO_COM_VALOR, STATUS_FINANCEIRO, TIPO_EVENTO_COLABORADOR, agendaDaFolha, destinoDoDesconto, empregadorDe, impressaoDaProvisao,
  planoContabilDaFolha, provisaoDoColaborador, statusFinanceiro, tituloDaFolha, vencimento,
} from "../dominio/gestaoSalarial.js";
import { somarMeses } from "../dominio/tempo.js";
import { baseNaTransacao, chaveDaCategoria } from "./base.js";
import { operacoesEconomicas } from "./economico.js";

const FONTES_INFORMADAS = Object.freeze(["RELATORIO_EVENTOS", "FOLHA_FORTES", "GESTAO"]);
const ANTERIOR = (data) => new Date(Date.parse(`${data}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
const cnpjDe = (v) => { const d = String(v ?? "").replace(/\D/g, ""); if (d.length !== 14) falhar(CODIGO.ENTRADA_INVALIDA, "CNPJ com 14 dígitos.", { campo: "cnpj" }); return d; };
const compOk = (c) => { diasDaCompetencia(c); return c; };
const mesAnterior = (comp) => somarMeses(`${comp}-01`, -1).slice(0, 7);
/** Obrigação da folha gerada por este módulo (fonte OUTRO + id externo determinístico). */
const idDaFolha = (o) => (String(o.fonte?.idExterno ?? "").startsWith("colaboradores:folha:") ? o.fonte.idExterno : null);

/** Fração de um valor em CENTAVOS por pontos-base (10.000 = inteiro), em aritmética INTEIRA (nada de ponto flutuante), arredondada à metade. */
const fracaoDe = (centavos, bp) => {
  if (bp === 10000) return centavos;
  const n = BigInt(centavos) * BigInt(bp); const q = n / 10000n; const r = n % 10000n;
  return Number(q + (2n * (r < 0n ? -r : r) >= 10000n ? (n < 0n ? -1n : 1n) : 0n));
};

export function operacoesDeGestaoSalarial(b, { folhaAtual }) {
  const lista = (tx, c, tipo, onde) => tx.listar(c, tipo, onde ? { onde } : undefined);
  const podeSensivel = (c) => c.permissoes.includes(ACAO.COLABORADORES_SENSIVEL);
  // 09/12 (0044): no modo de LEITURA POR LOTAÇÃO só as consultas marcadas (`permitirLeituraPorLotacao`) funcionam; as demais falham fechadas.
  const ler = (ctx, fn, permitirLeituraPorLotacao = false) => b.consultar(ctx, (c, tx) => {
    if (c.leituraPorLotacaoDe && !permitirLeituraPorLotacao) falhar(CODIGO.PERMISSAO_INSUFICIENTE, "A leitura por lotação só consulta equipe, perfil, ponto e jornada.", { motivo: "LEITURA_POR_LOTACAO" });
    autorizar(c, ACAO.COLABORADORES_VER); return fn(c, tx);
  });
  /** Leitura que pode trazer valores: com a ação sensível, abre transação de escrita só para registrar a consulta. */
  function lerComValores(ctx, motivo, fn, permitirLeituraPorLotacao = false) {
    const sens = Array.isArray(ctx?.permissoes) && ctx.permissoes.includes(ACAO.COLABORADORES_SENSIVEL);
    // Leitura por lotação: nada é gravado na origem (sessão só de leitura); o acesso fica na auditoria da própria sessão
    // (fv2_leitura_lotacao_auditoria). O salário só aparece para quem já o vê na unidade que consulta (herança).
    if (ctx?.leituraPorLotacaoDe) return ler(ctx, (c, tx) => fn(c, tx, sens), permitirLeituraPorLotacao);
    if (!sens) return ler(ctx, (c, tx) => fn(c, tx, false));
    return b.executar(ctx, ACAO.COLABORADORES_SENSIVEL, async (c, tx) => {
      autorizar(c, ACAO.COLABORADORES_VER);
      const r = await fn(c, tx, true);
      await b.criar(tx, c, TIPO.CONSULTA_SENSIVEL, { colaboradorId: r?.colaboradorIdDaConsulta ?? null, competencia: r?.competencia ?? null, motivo, campos: ["salarios", "provisao"] });
      return r;
    });
  }
  async function colaboradorOuFalhar(tx, c, id) { return b.obterOuFalhar(tx, c, TIPO.COLABORADOR, exigirUuid(id, "colaboradorId"), "Colaborador"); }

  // ── Empresa empregadora ────────────────────────────────────────────────────────────────────────────────────────────────

  /** Registra o CNPJ que uma FONTE informa para o colaborador (idempotente). Usado também pelas importações (fase 2). */
  async function informarVinculo(tx, c, { colaboradorId, cnpj, nome, fonte, origem = null }) {
    if (!FONTES_INFORMADAS.includes(fonte)) falhar(CODIGO.ENTRADA_INVALIDA, "Fonte: RELATORIO_EVENTOS, FOLHA_FORTES ou GESTAO.", { campo: "fonte" });
    const d = cnpjDe(cnpj);
    const chave = `vinculo:${colaboradorId}:${fonte}:${d}`;
    const ja = await tx.buscarPorChave(c, TIPO.VINCULO_EMPREGATICIO, chave);
    if (ja) return ja;
    return b.criar(tx, c, TIPO.VINCULO_EMPREGATICIO, { chaveIdempotencia: chave, colaboradorId, cnpj: d, nome: exigirTexto(nome, "nome", { max: 200 }), fonte, situacao: "INFORMADO", vigenciaInicio: null, vigenciaFim: null, origem }, `CNPJ informado por ${fonte}`);
  }

  async function registrarVinculoInformado(ctx, e) {
    semCamposDesconhecidos(e, ["colaboradorId", "cnpj", "nome", "fonte"], "vínculo informado");
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const col = await colaboradorOuFalhar(tx, c, e.colaboradorId);
      return informarVinculo(tx, c, { colaboradorId: col.id, cnpj: e.cnpj, nome: e.nome, fonte: e.fonte ?? "GESTAO" });
    });
  }

  /**
   * Confirmação por DOCUMENTO INDIVIDUAL (contrato de trabalho, CTPS digital, eSocial). Encerra a confirmação anterior na véspera; as
   * informações das fontes continuam registradas (a divergência segue visível, nada é substituído).
   */
  async function confirmarVinculoEmpregaticio(ctx, e) {
    semCamposDesconhecidos(e, ["colaboradorId", "cnpj", "nome", "vigenciaInicio", "documentoReferencia", "justificativa"], "confirmação de vínculo");
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const col = await colaboradorOuFalhar(tx, c, e.colaboradorId);
      const d = cnpjDe(e.cnpj);
      const just = exigirTexto(e.justificativa, "justificativa", { max: 500 });
      const doc = exigirTexto(e.documentoReferencia, "documentoReferencia", { max: 200 });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(e.vigenciaInicio ?? ""))) falhar(CODIGO.ENTRADA_INVALIDA, "Informe o início do vínculo (AAAA-MM-DD).", { campo: "vigenciaInicio" });
      await tx.travar(c, `vinculo-empregaticio:${col.id}`, "EXCLUSIVA");
      const atuais = (await lista(tx, c, TIPO.VINCULO_EMPREGATICIO, { colaboradorId: col.id })).filter((v) => v.situacao === "CONFIRMADO" && !v.vigenciaFim);
      for (const v of atuais) {
        if (v.vigenciaInicio >= e.vigenciaInicio) falhar(CODIGO.OPERACAO_INVALIDA, "Já existe confirmação a partir desta data: corrija pela seguinte.", { motivo: "VIGENCIA_SOBREPOSTA" });
        await b.alterar(tx, c, TIPO.VINCULO_EMPREGATICIO, v, { vigenciaFim: ANTERIOR(e.vigenciaInicio) }, EVENTO_HISTORICO.SUBSTITUICAO, just);
      }
      return b.criar(tx, c, TIPO.VINCULO_EMPREGATICIO, { chaveIdempotencia: `vinculo:${col.id}:DOCUMENTO_INDIVIDUAL:${d}:${e.vigenciaInicio}`, colaboradorId: col.id, cnpj: d, nome: exigirTexto(e.nome, "nome", { max: 200 }), fonte: "DOCUMENTO_INDIVIDUAL", situacao: "CONFIRMADO", vigenciaInicio: e.vigenciaInicio, vigenciaFim: null, documentoReferencia: doc }, just);
    });
  }

  // ── Eventos do colaborador ─────────────────────────────────────────────────────────────────────────────────────────────

  async function registrarEventoColaborador(ctx, e) {
    semCamposDesconhecidos(e, ["colaboradorId", "tipo", "competencia", "inicio", "fim", "segundos", "valorCentavos", "descricao", "chave"], "evento do colaborador");
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const col = await colaboradorOuFalhar(tx, c, e.colaboradorId);
      if (!TIPO_EVENTO_COLABORADOR[e.tipo]) falhar(CODIGO.ENTRADA_INVALIDA, "Tipo de evento inválido.", { campo: "tipo" });
      const comp = compOk(e.competencia ?? String(e.inicio ?? "").slice(0, 7));
      const data = (v, campo) => { if (v == null || v === "") return null; if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) falhar(CODIGO.ENTRADA_INVALIDA, "Data AAAA-MM-DD.", { campo }); return v; };
      const inicio = data(e.inicio, "inicio"); const fim = data(e.fim, "fim");
      if (EVENTO_COM_PERIODO.includes(e.tipo) && !inicio) falhar(CODIGO.ENTRADA_INVALIDA, "Informe a data (ou o início do período).", { campo: "inicio" });
      if (fim && fim < inicio) falhar(CODIGO.ENTRADA_INVALIDA, "O fim não pode ser anterior ao início.", { campo: "fim" });
      if (EVENTO_COM_VALOR.includes(e.tipo) && (!Number.isInteger(e.valorCentavos) || e.valorCentavos <= 0)) falhar(CODIGO.ENTRADA_INVALIDA, "Valor em centavos inteiros e positivo.", { campo: "valorCentavos" });
      if (e.tipo === "ATRASO" && (!Number.isInteger(e.segundos) || e.segundos <= 0)) falhar(CODIGO.ENTRADA_INVALIDA, "Atraso em segundos inteiros.", { campo: "segundos" });
      if (e.tipo === "OBSERVACAO") exigirTexto(e.descricao, "descricao", { max: 500 });
      const f = await folhaAtual(tx, c, comp);
      if (f && FOLHA_FECHADA.includes(f.estado)) falhar(CODIGO.OPERACAO_INVALIDA, `A folha de ${comp} já está ${f.estado}: o evento vira ajuste na competência seguinte.`, { motivo: "FOLHA_FECHADA" });
      const chave = `evento-colaborador:${exigirTexto(e.chave, "chave", { max: 120 })}`;
      const ja = await tx.buscarPorChave(c, TIPO.EVENTO_COLABORADOR, chave);
      if (ja) return ja;
      const r = await b.criar(tx, c, TIPO.EVENTO_COLABORADOR, { chaveIdempotencia: chave, colaboradorId: col.id, tipo: e.tipo, competencia: comp, inicio, fim, segundos: e.tipo === "ATRASO" ? e.segundos : null, valorCentavos: EVENTO_COM_VALOR.includes(e.tipo) ? e.valorCentavos : null, descricao: e.descricao ? String(e.descricao).slice(0, 500) : null, situacao: "ATIVO" });
      await reprovisionarSeExistir(tx, c, col.id, comp);
      return r;
    });
  }

  async function cancelarEventoColaborador(ctx, { eventoId, justificativa }) {
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const ev = await b.obterOuFalhar(tx, c, TIPO.EVENTO_COLABORADOR, exigirUuid(eventoId, "eventoId"), "Evento");
      const just = exigirTexto(justificativa, "justificativa", { max: 500 });
      if (ev.situacao === "CANCELADO") return ev;
      const f = await folhaAtual(tx, c, ev.competencia);
      if (f && FOLHA_FECHADA.includes(f.estado)) falhar(CODIGO.OPERACAO_INVALIDA, "Folha fechada: o evento não é cancelado (vira ajuste).", { motivo: "FOLHA_FECHADA" });
      const r = await b.alterar(tx, c, TIPO.EVENTO_COLABORADOR, ev, { situacao: "CANCELADO" }, EVENTO_HISTORICO.CANCELAMENTO, just);
      await reprovisionarSeExistir(tx, c, ev.colaboradorId, ev.competencia);
      return r;
    });
  }

  // ── Provisão ───────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Tudo o que a provisão de uma competência lê, numa ida por tipo. */
  async function dadosDaCompetencia(tx, c, competencia) {
    const [cols, conts, lots, vincs, evs, bens, cons, regras, folhas, provs] = await Promise.all([
      lista(tx, c, TIPO.COLABORADOR), lista(tx, c, TIPO.CONTRATO_COLABORADOR), lista(tx, c, TIPO.LOTACAO_COLABORADOR), lista(tx, c, TIPO.VINCULO_EMPREGATICIO),
      lista(tx, c, TIPO.EVENTO_COLABORADOR), lista(tx, c, TIPO.BENEFICIO_COLABORADOR, { competencia }), lista(tx, c, TIPO.CONSOLIDADO_HORAS, { competencia }),
      lista(tx, c, TIPO.REGRA_TRABALHISTA), lista(tx, c, TIPO.FOLHA_COMPETENCIA, { competencia }), lista(tx, c, TIPO.PROVISAO_SALARIAL, { competencia }),
    ]);
    const oficial = folhas.filter((f) => f.origem === "FOLHA_OFICIAL" && f.estado !== ESTADO_FOLHA.SUBSTITUIDA).sort((x, y) => y.versaoFolha - x.versaoFolha)[0] ?? null;
    return { cols, conts, lots, vincs, evs, bens, cons, regras, oficial, provs };
  }

  function calcular(d, col, competencia, hoje) {
    const ultimo = diasDaCompetencia(competencia).at(-1);
    const totOf = d.oficial ? totaisDaFolha(d.oficial.itens).porColaborador.find((t) => t.colaboradorId === col.id) ?? null : null;
    const p = provisaoDoColaborador({
      competencia, hoje, colaborador: col, contratos: d.conts.filter((k) => k.colaboradorId === col.id), eventos: d.evs, beneficios: d.bens.filter((x) => x.origem !== "MANUAL_CONFIRMADO"), consolidados: d.cons, regras: d.regras, folhaOficial: totOf,
    });
    const v = vencimento({ competencia, codigo: col.desligamento && col.desligamento.slice(0, 7) === competencia ? "RESCISAO" : "SALARIO", regras: d.regras, dataDoEvento: col.desligamento ?? null });
    const lot = lotacaoEm(d.lots.filter((l) => l.colaboradorId === col.id), ultimo).principal;
    return { ...p, vencimento: v, empregador: empregadorDe(d.vincs.filter((x) => x.colaboradorId === col.id), ultimo), lotacao: lot ? { unidadeLotacaoId: lot.unidadeLotacaoId, unidadeLotacaoNome: lot.unidadeLotacaoNome ?? null, centroCusto: lot.centroCusto ?? null } : null };
  }

  /** Grava (ou atualiza com versão) a provisão de um colaborador. Convertida: só acompanha os números; nunca volta a ser previsão. */
  async function gravarProvisao(tx, c, p, atual) {
    const impressao = impressaoDaProvisao(p);
    const dados = {
      colaboradorId: p.colaboradorId, competencia: p.competencia, situacao: p.situacao, estado: atual?.estado ?? "PREVISTA",
      brutoPrevistoCentavos: p.brutoPrevistoCentavos, liquidoPrevistoCentavos: p.liquidoPrevistoCentavos,
      vencimentoLegal: p.vencimento?.vencimentoLegal ?? null, dataOperacional: p.vencimento?.dataOperacional ?? null, obrigacaoId: atual?.obrigacaoId ?? null,
      componentes: p.componentes, desconhecidos: p.desconhecidos, brutoDesconhecido: p.brutoDesconhecido, liquidoParcial: p.liquidoParcial, encargosEstimadosCentavos: p.encargosEstimadosCentavos,
      beneficiosCentavos: p.beneficiosCentavos, adicionaisEstimadosCentavos: p.adicionaisEstimadosCentavos, acumuladoAteHojeCentavos: p.acumuladoAteHojeCentavos,
      oficial: p.oficial, vencimento: p.vencimento, empregador: p.empregador, lotacao: p.lotacao, impressaoCalculo: impressao,
    };
    if (!atual) return { r: await b.criar(tx, c, TIPO.PROVISAO_SALARIAL, { chaveIdempotencia: `provisao:${p.competencia}:${p.colaboradorId}`, ...dados }, "Provisão salarial"), mudou: true };
    if (atual.impressaoCalculo === impressao && atual.acumuladoAteHojeCentavos === p.acumuladoAteHojeCentavos) return { r: atual, mudou: false };
    return { r: await b.alterar(tx, c, TIPO.PROVISAO_SALARIAL, atual, dados, EVENTO_HISTORICO.CORRECAO, "Provisão recalculada"), mudou: true };
  }

  async function reprovisionarSeExistir(tx, c, colaboradorId, competencia) {
    const atual = await tx.buscarPorChave(c, TIPO.PROVISAO_SALARIAL, `provisao:${competencia}:${colaboradorId}`);
    if (!atual) return null;
    const d = await dadosDaCompetencia(tx, c, competencia);
    const col = d.cols.find((x) => x.id === colaboradorId);
    return col ? (await gravarProvisao(tx, c, calcular(d, col, competencia, b.hoje()), atual)).r : null;
  }

  /**
   * ROTINA da competência: identifica os vínculos vigentes e gera/atualiza a provisão de cada um (idempotente; versão só quando
   * muda). Não depende do ponto para o salário contratual; o que falta fica como componente desconhecido.
   */
  async function gerarProvisoes(ctx, { competencia }) {
    return b.executar(ctx, ACAO.COLABORADORES_CONFERIR, async (c, tx) => {
      const comp = compOk(competencia);
      await tx.travar(c, `provisao-salarial:${comp}`, "EXCLUSIVA");
      const d = await dadosDaCompetencia(tx, c, comp);
      const hoje = b.hoje();
      const atual = new Map(d.provs.map((p) => [p.colaboradorId, p]));
      const saida = { competencia: comp, criadas: 0, atualizadas: 0, iguais: 0, encerradas: 0, semVinculo: 0, parciais: 0, semSalario: 0 };
      for (const col of d.cols) {
        const p = calcular(d, col, comp, hoje);
        const a = atual.get(col.id);
        if (p.situacao === "SEM_VINCULO") {
          saida.semVinculo += 1;
          if (a && a.estado === "PREVISTA") { await b.alterar(tx, c, TIPO.PROVISAO_SALARIAL, a, { estado: "ENCERRADA", situacao: "SEM_VINCULO" }, EVENTO_HISTORICO.MUDANCA_ESTADO, "Sem vínculo na competência"); saida.encerradas += 1; }
          continue;
        }
        const { mudou } = await gravarProvisao(tx, c, p, a);
        if (!a) saida.criadas += 1; else if (mudou) saida.atualizadas += 1; else saida.iguais += 1;
        if (p.situacao === "PARCIAL") saida.parciais += 1;
        if (p.situacao === "SEM_SALARIO") saida.semSalario += 1;
      }
      return saida;
    });
  }

  /** Fase 4: depois de sincronizar o ponto, recalcula SÓ as provisões que já existem (nunca cria nem converte nada). */
  async function atualizarProvisoesExistentes(ctx, { competencia, colaboradorIds = null }) {
    return b.executar(ctx, ACAO.COLABORADORES_CONFERIR, async (c, tx) => {
      const comp = compOk(competencia);
      await tx.travar(c, `provisao-salarial:${comp}`, "EXCLUSIVA");
      const provs = (await lista(tx, c, TIPO.PROVISAO_SALARIAL, { competencia: comp })).filter((p) => !colaboradorIds || colaboradorIds.includes(p.colaboradorId));
      let atualizadas = 0;
      for (const p of provs) { const r = await reprovisionarSeExistir(tx, c, p.colaboradorId, comp); if (r && r.versao !== p.versao) atualizadas += 1; }
      return { competencia: comp, provisoes: provs.length, atualizadas };
    });
  }

  // ── Leituras: tabela principal e perfil ────────────────────────────────────────────────────────────────────────────────

  async function obrigacoesDaFolha(tx, c) {
    return (await lista(tx, c, TIPO.OBRIGACAO)).filter((o) => idDaFolha(o) && o.situacao !== "CANCELADA");
  }
  /** Conta de cada colaborador na competência: a ligada à provisão (inclusive a lançada à mão e vinculada) ou a gerada pela folha. */
  async function contasDosColaboradores(tx, c, provs) {
    const todas = (await lista(tx, c, TIPO.OBRIGACAO)).filter((o) => o.situacao !== "CANCELADA");
    const porId = new Map(todas.map((o) => [o.id, o]));
    const porChave = mapaObrigacoes(todas.filter((o) => idDaFolha(o)));
    return (competencia, colaboradorId) => {
      const p = provs.find((x) => x.competencia === competencia && x.colaboradorId === colaboradorId);
      return (p?.obrigacaoId ? porId.get(p.obrigacaoId) : null) ?? porChave.get(chaveDaObrigacaoDaFolha(competencia, "LIQUIDO", colaboradorId)) ?? null;
    };
  }
  const mapaObrigacoes = (obrs) => new Map(obrs.map((o) => [idDaFolha(o), o]));
  const resumoObrigacao = (o) => (o ? { id: o.id, vencimento: o.vencimento, valorCentavos: o.valorBaseCentavos + (o.ajustesCentavos ?? 0), pagoCentavos: o.liquidadoCentavos ?? 0, saldoCentavos: o.saldoCentavos } : null);

  /** Linha da tabela principal (valores só com `sensivel`). */
  function linhaDaTabela(col, p, d, obr, competencia, hoje, sensivel) {
    const ultimo = diasDaCompetencia(competencia).at(-1);
    const k = vigenteEm(d.conts.filter((x) => x.colaboradorId === col.id), ultimo);
    const cons = d.cons.filter((x) => x.colaboradorId === col.id);
    const t = (cons.find((x) => x.origem === "PONTO_EXTERNO") ?? cons.find((x) => x.origem === "MARCACOES"))?.totais ?? null;
    const extrasPorPercentual = t ? (Array.isArray(t.extras) && t.extras.length ? t.extras.map((e) => ({ percentualBp: e.percentualBp ?? null, segundos: e.segundos })) : (p.componentes.filter((x) => /^HORA_EXTRA/.test(x.codigo) && x.segundos != null).map((x) => ({ percentualBp: x.percentualBp ?? null, segundos: x.segundos })))) : null;
    const totOf = p.oficial;
    const folhaEstado = d.oficial ? d.oficial.estado : null;
    const status = statusFinanceiro({ provisao: p, folha: d.oficial && totOf ? d.oficial : null, obrigacao: resumoObrigacao(obr), hoje });
    const desc = p.componentes.filter((x) => x.natureza === "DESCONTO" && x.valorCentavos != null).reduce((s, x) => s + x.valorCentavos, 0);
    const v = (x) => (sensivel ? x : null);
    return {
      colaboradorId: col.id, nome: col.nome, situacao: col.situacao, cargo: k?.cargo ?? null,
      unidade: p.lotacao ? { id: p.lotacao.unidadeLotacaoId, nome: p.lotacao.unidadeLotacaoNome } : null, empresa: p.empregador,
      salarioContratualCentavos: v(k?.salarioBaseCentavos ?? null), cargaMensalHoras: k?.cargaMensalHoras ?? null,
      horasTrabalhadasSeg: t?.trabalhadosSeg ?? null, horasExtrasPorPercentual: extrasPorPercentual, noturnoRelogioSeg: t?.noturnosRelogioSeg ?? null, noturnoReduzidoSeg: t?.noturnosReduzidosSeg ?? null,
      adicionaisEstimadosCentavos: v(p.adicionaisEstimadosCentavos), beneficiosCentavos: v(p.beneficiosCentavos), descontosEAdiantamentosCentavos: v(desc),
      brutoPrevistoCentavos: v(p.situacao === "SEM_SALARIO" ? null : p.brutoPrevistoCentavos), liquidoPrevistoCentavos: v(p.situacao === "SEM_SALARIO" ? null : p.liquidoPrevistoCentavos), acumuladoAteHojeCentavos: v(p.acumuladoAteHojeCentavos),
      folhaOficialCentavos: v(totOf?.liquidoCentavos ?? null), folhaOficialEstado: folhaEstado,
      proximoVencimento: obr?.vencimento ?? p.vencimento?.vencimentoLegal ?? null, dataOperacional: p.vencimento?.dataOperacional ?? null, regraVencimento: p.vencimento?.regra ?? null,
      statusFinanceiro: status, situacaoProvisao: p.situacao, desconhecidos: p.desconhecidos, liquidoParcial: p.liquidoParcial,
      valoresRestritos: !sensivel,
    };
  }

  /**
   * Tabela principal de Colaboradores (acompanhamento gerencial diário). Calcula AO VIVO (o mesmo cálculo da rotina) e informa a
   * provisão gravada; dado ausente vem como null + motivo, nunca como zero.
   */
  async function consultarGestaoSalarial(ctx, { competencia, lotacao = null, busca = null } = {}) {
    return lerComValores(ctx, "Gestão salarial — tabela da competência", async (c, tx, sensivel) => {
      if (c.leituraPorLotacaoDe) lotacao = c.leituraPorLotacaoDe;
      const comp = compOk(competencia);
      const d = await dadosDaCompetencia(tx, c, comp);
      const hoje = b.hoje();
      const contaDe = await contasDosColaboradores(tx, c, d.provs);
      const termo = String(busca ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().trim();
      const linhas = [];
      for (const col of d.cols) {
        const p = calcular(d, col, comp, hoje);
        if (p.situacao === "SEM_VINCULO") continue;
        const l = linhaDaTabela(col, p, d, contaDe(comp, col.id), comp, hoje, sensivel);
        // 09/12: quem aparece = lotação operacional na competência (nunca a empregadora); lotação escolhida no filtro = regra de antes.
        // `lotacao` = unidade de REFERÊNCIA (a desta sessão ou, na leitura entre organizações, a que consulta): mesma regra por lotação.
        const pres = presencaNaUnidade(d.lots.filter((x) => x.colaboradorId === col.id), lotacao ?? c.unidadeId, comp);
        // Unidade de referência de OUTRA unidade (leitura entre organizações): quem não tem lotação NÃO pertence a ela.
        if (!pres.aparece || (lotacao && lotacao !== c.unidadeId && pres.semLotacao)) continue;
        l.presenca = { custoNestaUnidade: pres.custoAqui, fracaoBp: pres.fracaoBp, distribuicaoPendente: pres.distribuicaoPendente, compartilhado: pres.compartilhado, semLotacao: pres.semLotacao,
          lotacoes: d.lots.filter((x) => x.colaboradorId === col.id && x.situacao !== "CANCELADA").map((x) => ({ unidadeLotacaoId: x.unidadeLotacaoId, unidadeLotacaoNome: x.unidadeLotacaoNome ?? null, principal: x.principal === true, percentualRateioBp: x.percentualRateioBp ?? null, vigenciaInicio: x.vigenciaInicio, vigenciaFim: x.vigenciaFim ?? null })) };
        if (termo && !String(col.nomeNormalizado ?? col.nome).includes(termo)) continue;
        linhas.push(l);
      }
      linhas.sort((a, b2) => String(a.nome).localeCompare(String(b2.nome)));
      // Totais OPERACIONAIS da unidade: fração de cada pessoa aqui (10.000 = toda; rateio registrado = a fração; compartilhado sem
      // rateio = 0 e entra em "distribuição pendente"). Nada é atribuído automaticamente à lotação principal.
      const fr = (l) => (l.presenca?.fracaoBp ?? 10000);
      const soma = (k) => (sensivel ? linhas.reduce((s, l) => s + fracaoDe(l[k] ?? 0, fr(l)), 0) : null);
      const pendentes = linhas.filter((l) => l.presenca?.distribuicaoPendente);
      const gravadas = d.provs.filter((p) => p.estado !== "ENCERRADA");
      return {
        competencia: comp, hoje, sensivelDisponivel: sensivel, colaboradores: linhas,
        totais: { colaboradores: linhas.length, brutoPrevistoCentavos: soma("brutoPrevistoCentavos"), liquidoPrevistoCentavos: soma("liquidoPrevistoCentavos"), acumuladoAteHojeCentavos: soma("acumuladoAteHojeCentavos"), adicionaisEstimadosCentavos: soma("adicionaisEstimadosCentavos"),
          distribuicaoPendente: { colaboradores: pendentes.length, brutoPrevistoCentavos: sensivel ? pendentes.reduce((s, l) => s + (l.brutoPrevistoCentavos ?? 0), 0) : null },
          parciais: linhas.filter((l) => l.situacaoProvisao === "PARCIAL").length, semSalario: linhas.filter((l) => l.situacaoProvisao === "SEM_SALARIO").length, empresaPendente: linhas.filter((l) => l.empresa?.situacao !== "CONFIRMADO").length, empresaDivergente: linhas.filter((l) => l.empresa?.divergente).length },
        provisao: { gravadas: gravadas.length, ultimaAtualizacao: gravadas.map((p) => p.atualizadoEm).sort().at(-1) ?? null },
        vencimentoDaCompetencia: vencimento({ competencia: comp, regras: d.regras }),
      };
    }, true);
  }

  /** Perfil financeiro do colaborador: cadastro, contratos, lotação, jornadas, ponto, calendário, histórico, folhas, pagamentos. */
  async function consultarPerfilColaborador(ctx, { colaboradorId, competencia, exigirLotacaoEm = null }) {
    return lerComValores(ctx, "Perfil financeiro do colaborador", async (c, tx, sensivel) => {
      const comp = compOk(competencia);
      const col = await colaboradorOuFalhar(tx, c, colaboradorId);
      const d = await dadosDaCompetencia(tx, c, comp);
      if (c.leituraPorLotacaoDe) exigirLotacaoEm = c.leituraPorLotacaoDe;
      // Leitura entre organizações: só quem TEM lotação na unidade que consulta (nunca um cadastro qualquer da origem).
      if (exigirLotacaoEm) { const dias = diasDaCompetencia(comp); if (!lotadoNaUnidadeNoPeriodo(d.lots.filter((l) => l.colaboradorId === col.id), exigirLotacaoEm, dias[0], dias.at(-1))) falhar(CODIGO.NAO_ENCONTRADO, "Colaborador não encontrado.", { tipo: "COLABORADOR" }); }
      const hoje = b.hoje();
      const p = calcular(d, col, comp, hoje);
      const v = (x) => (sensivel ? x : null);
      const [jornadas, marcacoes, ajustes, ids, todasProvs, todasFolhas, retro, obrs, liquidacoes] = await Promise.all([
        lista(tx, c, TIPO.JORNADA_PREVISTA, { colaboradorId: col.id }), lista(tx, c, TIPO.MARCACAO_PONTO, { colaboradorId: col.id }), lista(tx, c, TIPO.AJUSTE_PONTO, { colaboradorId: col.id }),
        lista(tx, c, TIPO.IDENTIFICADOR_EXTERNO, { colaboradorId: col.id }), lista(tx, c, TIPO.PROVISAO_SALARIAL, { colaboradorId: col.id }), lista(tx, c, TIPO.FOLHA_COMPETENCIA),
        lista(tx, c, TIPO.AJUSTE_RETROATIVO, { colaboradorId: col.id }), obrigacoesDaFolha(tx, c), lista(tx, c, TIPO.LIQUIDACAO),
      ]);
      const minhas = obrs.filter((o) => String(idDaFolha(o)).endsWith(`:${col.id}`));
      const pagamentos = liquidacoes.filter((q) => q.alvoTipo === "OBRIGACAO" && minhas.some((o) => o.id === q.alvoId)).map((q) => ({ data: q.dataEfetiva, valorCentavos: v(q.valorCentavos), obrigacaoId: q.alvoId, competencia: minhas.find((o) => o.id === q.alvoId)?.competencia ?? null }));
      const cons = d.cons.filter((x) => x.colaboradorId === col.id);
      const marc = cons.find((x) => x.origem === "MARCACOES");
      const evsCol = d.evs.filter((e) => e.colaboradorId === col.id);
      // Calendário individual da competência: marcações, eventos e horas por dia.
      const dias = diasDaCompetencia(comp).map((dia) => ({
        dia, marcacoes: marcacoes.filter((m) => m.situacao === "VALIDA" && String(m.momento).slice(0, 10) === dia).length,
        eventos: evsCol.filter((e) => e.situacao !== "CANCELADO" && ((e.inicio && e.inicio <= dia && (e.fim ?? e.inicio) >= dia))).map((e) => e.tipo),
        trabalhadosSeg: marc?.detalhe?.find((x) => x.dia === dia)?.trabalhadosSeg ?? null, extrasSeg: marc?.detalhe?.find((x) => x.dia === dia)?.extrasSeg ?? null,
        noturnoRelogioSeg: marc?.detalhe?.find((x) => x.dia === dia)?.noturnosRelogioSeg ?? null, noturnoReduzidoSeg: marc?.detalhe?.find((x) => x.dia === dia)?.noturnosReduzidosSeg ?? null,
      }));
      // Evolução da remuneração no mês: acumulado até cada dia (mesmo cálculo, com "hoje" = o dia).
      const evolucao = sensivel ? diasDaCompetencia(comp).filter((dia) => dia <= (hoje < diasDaCompetencia(comp).at(-1) ? hoje : diasDaCompetencia(comp).at(-1))).map((dia) => ({ dia, acumuladoCentavos: calcular(d, col, comp, dia).acumuladoAteHojeCentavos })) : null;
      const folhasCol = todasFolhas.filter((f) => f.itens.some((i) => i.colaboradorId === col.id)).sort((x, y) => y.competencia.localeCompare(x.competencia) || y.versaoFolha - x.versaoFolha);
      // Documentos reais ligados à pessoa: folha oficial (cofre) e comprovantes vinculados às contas dela. Só metadados; o arquivo continua no cofre.
      const obrIds = new Set([...minhas.map((o) => o.id), ...d.bens.filter((x) => x.colaboradorId === col.id && x.obrigacaoId).map((x) => x.obrigacaoId)]);
      const vincs = obrIds.size ? (await lista(tx, c, TIPO.VINCULO_DOCUMENTAL, { registroTipo: TIPO.OBRIGACAO })).filter((x) => obrIds.has(x.registroId)) : [];
      const docIdsFolha = new Map(folhasCol.filter((f) => f.documento?.documentoId).map((f) => [f.documento.documentoId, f]));
      const todosDocs = docIdsFolha.size || vincs.length ? await lista(tx, c, TIPO.DOCUMENTO) : [];
      const documentos = [
        ...todosDocs.filter((x) => docIdsFolha.has(x.id)).map((x) => { const f = docIdsFolha.get(x.id); return { id: x.id, origem: "FOLHA_OFICIAL", competencia: f.competencia, versao: f.versaoFolha, tipo: x.tipo, descricao: x.descricao ?? null, recebidoEm: x.recebidoEm ?? null, hashCurto: String(x.hashSha256 ?? "").slice(0, 8) }; }),
        ...vincs.map((vc) => { const x = todosDocs.find((k) => k.id === vc.documentoId); if (!x) return null; const o = obrs.find((k) => k.id === vc.registroId) ?? null; return { id: x.id, origem: "COMPROVANTE", competencia: x.competencia ?? o?.competencia ?? null, versao: x.versaoDocumento ?? 1, tipo: x.tipo, descricao: x.descricao ?? null, recebidoEm: x.recebidoEm ?? null, hashCurto: String(x.hashSha256 ?? "").slice(0, 8), obrigacaoId: vc.registroId }; }).filter(Boolean),
      ];
      return {
        colaboradorIdDaConsulta: col.id, competencia: comp, sensivelDisponivel: sensivel, documentos,
        cadastro: { ...mascararColaborador(col, false), identificadores: ids.map((i) => ({ tipo: i.tipo, fonte: i.fonte, valor: i.tipo === "PIS" ? "•••" : i.valor })) },
        empresa: p.empregador,
        vinculosInformados: d.vincs.filter((x) => x.colaboradorId === col.id).map((x) => ({ id: x.id, cnpj: x.cnpj, nome: x.nome, fonte: x.fonte, situacao: x.situacao, vigenciaInicio: x.vigenciaInicio, vigenciaFim: x.vigenciaFim, documentoReferencia: x.documentoReferencia ?? null })),
        contratos: d.conts.filter((k) => k.colaboradorId === col.id).sort((x, y) => y.vigenciaInicio.localeCompare(x.vigenciaInicio)).map((k) => ({ id: k.id, cargo: k.cargo, salarioBaseCentavos: v(k.salarioBaseCentavos), tipoSalario: k.tipoSalario, cargaMensalHoras: k.cargaMensalHoras, vigenciaInicio: k.vigenciaInicio, vigenciaFim: k.vigenciaFim, fonte: k.fonte, retroativo: k.retroativo === true })),
        lotacoes: d.lots.filter((l) => l.colaboradorId === col.id).map((l) => ({ unidadeLotacaoId: l.unidadeLotacaoId, unidadeLotacaoNome: l.unidadeLotacaoNome, centroCusto: l.centroCusto, principal: l.principal, percentualRateioBp: l.percentualRateioBp, vigenciaInicio: l.vigenciaInicio, vigenciaFim: l.vigenciaFim })),
        jornadas: jornadas.map((j) => ({ minutosPorDiaSemana: j.minutosPorDiaSemana, escala: j.escala, vigenciaInicio: j.vigenciaInicio, vigenciaFim: j.vigenciaFim })),
        ponto: { marcacoes: marcacoes.filter((m) => m.competencia === comp).length, ajustes: ajustes.filter((a) => a.competencia === comp).length, consolidados: cons.map((x) => ({ origem: x.origem, totais: x.totais, inconsistencias: (x.inconsistencias ?? []).length })) },
        calendario: dias,
        provisao: { situacao: p.situacao, componentes: p.componentes.map((x) => ({ ...x, valorCentavos: v(x.valorCentavos), memoria: sensivel ? x.memoria ?? null : null })), brutoPrevistoCentavos: v(p.situacao === "SEM_SALARIO" ? null : p.brutoPrevistoCentavos), liquidoPrevistoCentavos: v(p.situacao === "SEM_SALARIO" ? null : p.liquidoPrevistoCentavos), acumuladoAteHojeCentavos: v(p.acumuladoAteHojeCentavos), desconhecidos: p.desconhecidos, liquidoParcial: p.liquidoParcial, vencimento: p.vencimento, oficial: sensivel ? p.oficial : null },
        evolucao,
        historicoMensal: todasProvs.sort((x, y) => y.competencia.localeCompare(x.competencia)).map((x) => ({ competencia: x.competencia, estado: x.estado, situacao: x.situacao, brutoPrevistoCentavos: v(x.brutoPrevistoCentavos), liquidoPrevistoCentavos: v(x.liquidoPrevistoCentavos), oficialLiquidoCentavos: v(x.oficial?.liquidoCentavos ?? null), obrigacaoId: x.obrigacaoId })),
        folhas: folhasCol.map((f) => { const t = totaisDaFolha(f.itens.filter((i) => i.colaboradorId === col.id)).porColaborador[0]; return { id: f.id, competencia: f.competencia, origem: f.origem, versaoFolha: f.versaoFolha, estado: f.estado, retificada: f.versaoFolha > 1, liquidoCentavos: v(t?.liquidoCentavos ?? null), proventosCentavos: v(t?.proventosCentavos ?? null) }; }),
        beneficios: d.bens.filter((x) => x.colaboradorId === col.id).map((x) => ({ tipo: x.tipo, competencia: x.competencia, valorCentavos: v(x.valorCentavos), obrigacaoId: x.obrigacaoId })),
        eventos: evsCol.map((e) => ({ id: e.id, tipo: e.tipo, competencia: e.competencia, inicio: e.inicio, fim: e.fim, segundos: e.segundos, valorCentavos: v(e.valorCentavos), descricao: e.descricao, situacao: e.situacao })),
        pagamentos, obrigacoes: minhas.map((o) => ({ ...resumoObrigacao(o), competencia: o.competencia, valorCentavos: v(o.valorBaseCentavos + (o.ajustesCentavos ?? 0)), pagoCentavos: v(o.liquidadoCentavos ?? 0), saldoCentavos: v(o.saldoCentavos) })),
        divergencias: folhasCol.flatMap((f) => (f.divergencias ?? []).filter((x) => x.colaboradorId === col.id).map((x) => ({ competencia: f.competencia, rubrica: x.rubrica, origem: x.origem, diferencaCentavos: v(x.diferencaCentavos), diferencaMinutos: x.diferencaMinutos, justificativa: x.justificativa ?? null })))
          .concat(folhasCol.flatMap((f) => (f.auditoriaDocumento?.alertas ?? []).filter((a) => a.colaboradorId === col.id).map((a) => ({ competencia: f.competencia, rubrica: a.rubrica, origem: "AUDITORIA_DO_DOCUMENTO", diferencaCentavos: v(a.diferencaCentavos), diferencaMinutos: null, justificativa: null, emRevisao: true })))),
        regularizacoes: retro.map((r) => ({ competencia: r.competencia, rubrica: r.rubrica, diferencaCentavos: v(r.diferencaCentavos), situacao: r.situacao })),
      };
    }, true);
  }

  /** Nomes dos colaboradores para identificar contas salariais nas telas AUTORIZADAS (ver + dados sensíveis); senão, nada. */
  async function nomesDosColaboradores(ctx) {
    const p = Array.isArray(ctx?.permissoes) ? ctx.permissoes : [];
    if (!p.includes(ACAO.COLABORADORES_VER) || !p.includes(ACAO.COLABORADORES_SENSIVEL)) return {};
    return ler(ctx, async (c, tx) => Object.fromEntries((await lista(tx, c, TIPO.COLABORADOR)).map((x) => [x.id, x.nome])));
  }

  // ── Calendário de contas a pagar ───────────────────────────────────────────────────────────────────────────────────────

  /** Linhas da agenda (provisões gravadas + obrigações reais da folha) com vencimento no mês. */
  async function linhasDaAgenda(tx, c, mes, hoje) {
    const [provs, cols, conts] = await Promise.all([lista(tx, c, TIPO.PROVISAO_SALARIAL), lista(tx, c, TIPO.COLABORADOR), lista(tx, c, TIPO.CONTRATO_COLABORADOR)]);
    const nome = new Map(cols.map((x) => [x.id, x.nome]));
    const contaDe = await contasDosColaboradores(tx, c, provs);
    const linhas = [];
    for (const p of provs.filter((x) => x.estado !== "ENCERRADA")) {
      const o = contaDe(p.competencia, p.colaboradorId);
      const venc = o?.vencimento ?? p.vencimentoLegal;
      if (!venc || venc.slice(0, 7) !== mes) continue;
      const folha = await folhaAtual(tx, c, p.competencia);
      linhas.push({
        colaboradorId: p.colaboradorId, nome: nome.get(p.colaboradorId) ?? "?", competencia: p.competencia, vencimento: venc, dataOperacional: p.dataOperacional,
        salarioContratualCentavos: vigenteEm(conts.filter((k) => k.colaboradorId === p.colaboradorId), diasDaCompetencia(p.competencia).at(-1))?.salarioBaseCentavos ?? null,
        status: statusFinanceiro({ provisao: p, folha, obrigacao: resumoObrigacao(o), hoje }), previstoCentavos: p.liquidoPrevistoCentavos, oficialCentavos: p.oficial?.liquidoCentavos ?? null,
        aprovadoCentavos: folha && FOLHA_FECHADA.includes(folha.estado) ? totaisDaFolha(folha.itens).porColaborador.find((t) => t.colaboradorId === p.colaboradorId)?.liquidoCentavos ?? null : null,
        obrigacao: resumoObrigacao(o), parcial: p.liquidoParcial === true,
        empresa: p.empregador ? { cnpj: p.empregador.cnpj, nome: p.empregador.nome, situacao: p.empregador.situacao } : null,
        unidade: p.lotacao ? { id: p.lotacao.unidadeLotacaoId, nome: p.lotacao.unidadeLotacaoNome } : null,
      });
    }
    return linhas;
  }

  /**
   * Bloco da folha no calendário do mês: "FOLHA DE PAGAMENTO — COMPETÊNCIA MM/AAAA" no vencimento, por empresa e unidade. Só para
   * quem vê Colaboradores; valores só com a ação sensível. Não altera os totais do calendário (previsão não é conta).
   */
  async function agendaDaFolhaNoCalendario(ctx, { mes }) {
    if (!Array.isArray(ctx?.permissoes) || !ctx.permissoes.includes(ACAO.COLABORADORES_VER)) return null;
    return ler(ctx, async (c, tx) => {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(mes))) falhar(CODIGO.ENTRADA_INVALIDA, "Mês AAAA-MM.", { campo: "mes" });
      const sensivel = podeSensivel(c);
      return { mes, valoresVisiveis: sensivel, dias: agendaDaFolha({ linhas: await linhasDaAgenda(tx, c, mes, b.hoje()), sensivel }) };
    });
  }

  // ── Contabilização: previsão → obrigação real ──────────────────────────────────────────────────────────────────────────

  /** Categoria de PASSIVO das contas da folha (criada sob demanda, uma vez, sob "Movimentações patrimoniais"). Fora do resultado. */
  async function categoriaDoPassivoTrabalhista(tx, c) {
    const ja = await b.categoriaPorCodigo(tx, c, CATEGORIA_OBRIGACOES_TRABALHISTAS);
    if (ja) return ja;
    const pai = await b.categoriaPorCodigo(tx, c, "MOVIMENTACOES_PATRIMONIAIS");
    if (!pai) falhar(CODIGO.CATEGORIA_INVALIDA, "O plano de contas da unidade não tem o grupo de movimentações patrimoniais.", { motivo: "SEM_GRUPO_PATRIMONIAL" });
    return b.criar(tx, c, TIPO.CATEGORIA, { codigo: CATEGORIA_OBRIGACOES_TRABALHISTAS, nome: "Obrigações trabalhistas a pagar (folha)", classificacao: pai.classificacao, natureza: "PATRIMONIAL", paiId: pai.id,
      aceitaLancamento: true, exigeDocumento: false, ativa: true, doSistema: true, chaveIdempotencia: chaveDaCategoria(CATEGORIA_OBRIGACOES_TRABALHISTAS), impressao: null }, "Passivo da folha (Colaboradores)");
  }

  /**
   * PRÉVIA/DIAGNÓSTICO da contabilização (nada é gravado): custo por natureza, obrigações, conciliação e TODAS as pendências.
   * A contabilização usa exatamente o mesmo cálculo.
   */
  async function planoDaContabilizacao(tx, c, f, { vinculos = new Map() } = {}) {
    const [obrigacoes, beneficios, cols, regras, categorias, lancamentos] = await Promise.all([lista(tx, c, TIPO.OBRIGACAO), lista(tx, c, TIPO.BENEFICIO_COLABORADOR, { competencia: f.competencia }), lista(tx, c, TIPO.COLABORADOR), lista(tx, c, TIPO.REGRA_TRABALHISTA), lista(tx, c, TIPO.CATEGORIA), lista(tx, c, TIPO.LANCAMENTO, { competencia: f.competencia })]);
    const pendencias = [];
    // Auditoria do documento (fase 2): alerta de referência × valor sem resolução confirmada impede gerar contas (ex.: evento 060).
    for (const a of (f.auditoriaDocumento?.alertas ?? []).filter((x) => !x.resolucao)) pendencias.push({ motivo: "AUDITORIA_EM_REVISAO", rubrica: a.rubrica, colaboradorId: a.colaboradorId ?? null, codigoFornecedor: a.codigoFornecedor ?? null, mensagem: `Alerta da auditoria em revisão (${a.rubrica}${a.codigoFornecedor ? `, evento ${a.codigoFornecedor}` : ""}): só gera conta depois da confirmação da contabilidade e do ponto.` });
    // Adiantamentos descontados: a conta própria do adiantamento já pode ter entrado como DESPESA (não reconhecer duas vezes).
    const lancPorId = new Map((await lista(tx, c, TIPO.LANCAMENTO)).map((l) => [l.id, l]));
    const obrPorId = new Map(obrigacoes.map((o) => [o.id, o]));
    let reconhecidos = 0;
    const descontadoPor = new Map();
    for (const i of f.itens.filter((x) => x.natureza === "DESCONTO" && destinoDoDesconto(x.rubrica, regras).destino === "ADIANTAMENTO")) descontadoPor.set(i.colaboradorId, (descontadoPor.get(i.colaboradorId) ?? 0) + i.valorCentavos);
    for (const [colId, valor] of descontadoPor) {
      const vinc = beneficios.filter((x) => x.colaboradorId === colId && x.tipo === "ADIANTAMENTO" && x.situacao !== "CANCELADO" && x.obrigacaoId);
      const soma = vinc.reduce((s, x) => s + x.valorCentavos, 0);
      if (soma !== valor) { pendencias.push({ motivo: "ADIANTAMENTO_SEM_CONTA_VINCULADA", colaboradorId: colId, mensagem: "Adiantamento descontado na folha sem a conta a pagar do adiantamento vinculada (Benefícios): não dá para saber se já entrou como despesa." }); continue; }
      for (const x of vinc) { const l = lancPorId.get(obrPorId.get(x.obrigacaoId)?.lancamentoId); if (l?.natureza === "DESPESA") reconhecidos += x.valorCentavos; }
    }
    const categoriasDaUnidade = new Set(categorias.filter((x) => x.ativa !== false && x.aceitaLancamento).map((x) => x.codigo));
    const plano = planoContabilDaFolha({ itens: f.itens, regras, categoriasDaUnidade, adiantamentosReconhecidos: reconhecidos });
    pendencias.push(...plano.pendencias);
    // Vencimentos (nunca inventados): líquido pelo salário (ou rescisão); cada guia pelo próprio código.
    const nomes = Object.fromEntries(cols.map((x) => [x.id, x.nome]));
    const existentes = obrigacoes.map((o) => ({ ...o, chaveIdempotencia: idDaFolha(o) ?? o.chaveIdempotencia, contraparteNome: o.descricao }));
    // Só para detectar conta lançada à mão (a prévia também serve à folha ainda CONFERIDA; nada é gravado aqui).
    const previa = previaDeObrigacoes({ folha: { ...f, estado: ESTADO_FOLHA.APROVADA }, itens: f.itens, beneficios, obrigacoesExistentes: existentes, nomes });
    const vencDe = (codigo, dataDoEvento = null) => vencimento({ competencia: f.competencia, codigo, regras, dataDoEvento });
    const obrigacoesPlano = [];
    for (const o of plano.obrigacoes) {
      if (o.grupo === "LIQUIDO") {
        const col = cols.find((x) => x.id === o.colaboradorId);
        const rescisao = col?.desligamento && col.desligamento.slice(0, 7) === f.competencia;
        const v = vencDe(rescisao ? "RESCISAO" : "SALARIO", col?.desligamento ?? null);
        const chave = chaveDaObrigacaoDaFolha(f.competencia, "LIQUIDO", o.colaboradorId);
        const pv = previa.propostas.find((x) => x.chave === chave);
        let acao = o.valorCentavos === 0 ? "NADA_A_PAGAR" : "CRIAR"; let obrigacaoId = null;
        const ja = obrigacoes.find((x) => idDaFolha(x) === chave);
        if (ja) { acao = ja.valorBaseCentavos + (ja.ajustesCentavos ?? 0) === o.valorCentavos ? "JA_EXISTE" : "ATUALIZAR_POR_AJUSTE"; obrigacaoId = ja.id; }
        else if (pv?.acao === "POSSIVEL_DUPLICIDADE") { acao = vinculos.get(String(o.colaboradorId)) === String(pv.obrigacaoId) ? "VINCULAR" : "POSSIVEL_DUPLICIDADE"; obrigacaoId = pv.obrigacaoId; }
        if (acao === "ATUALIZAR_POR_AJUSTE") pendencias.push({ motivo: "VALOR_DIFERENTE_DA_CONTA_JA_GERADA", colaboradorId: o.colaboradorId, mensagem: "A conta já gerada tem outro valor: a diferença vira ajuste retroativo." });
        if (acao === "POSSIVEL_DUPLICIDADE") pendencias.push({ motivo: "CONTA_MANUAL_CORRESPONDENTE", colaboradorId: o.colaboradorId, obrigacaoId, mensagem: `Há conta lançada à mão para ${nomes[o.colaboradorId] ?? "o colaborador"} com o mesmo valor: vincule-a (não será criada outra).` });
        if (acao === "CRIAR" && !v.vencimentoLegal) pendencias.push({ motivo: v.pendente, codigo: rescisao ? "RESCISAO" : "SALARIO", colaboradorId: o.colaboradorId, mensagem: `Líquido de ${nomes[o.colaboradorId] ?? "colaborador"}: falta a data do evento ou a regra de vencimento.` });
        obrigacoesPlano.push({ ...o, chave, acao, obrigacaoId, v });
      } else {
        const chave = chaveDaObrigacaoDaFolha(f.competencia, "RECOLHER", o.codigo);
        const ja = obrigacoes.find((x) => idDaFolha(x) === chave);
        const v = vencDe(o.codigo);
        if (!ja && !v.vencimentoLegal) pendencias.push({ motivo: v.pendente, codigo: o.codigo, rubricas: o.rubricas, mensagem: `Conta ${o.codigo} (rubricas ${o.rubricas.join(", ")}): cadastre a regra de vencimento deste código — o sistema não presume a data.` });
        obrigacoesPlano.push({ ...o, chave, acao: ja ? "JA_EXISTE" : "CRIAR", obrigacaoId: ja?.id ?? null, v });
      }
    }
    for (const [colId, oId] of vinculos) if (!obrigacoesPlano.some((p) => p.acao === "VINCULAR" && String(p.colaboradorId) === colId && String(p.obrigacaoId) === oId)) pendencias.push({ motivo: "VINCULO_SEM_CORRESPONDENCIA", colaboradorId: colId, obrigacaoId: oId, mensagem: "A conta indicada não é a correspondente detectada." });
    // Custo já reconhecido para esta folha (idempotência dos lançamentos por natureza).
    const custoJaLancado = lancamentos.filter((l) => l.situacao === "ATIVO" && l.origem?.tipo === TIPO.FOLHA_COMPETENCIA && l.origem?.folhaId === f.id);
    return { custos: plano.custos, obrigacoes: obrigacoesPlano, conciliacao: plano.conciliacao, pendencias, custoJaLancado, nomes };
  }

  /** Prévia da contabilização (sem gravar): o que vai para a DRE (por natureza), as contas, a conciliação e as pendências. */
  async function previaDaContabilizacao(ctx, { folhaId }) {
    return b.executar(ctx, ACAO.COLABORADORES_SENSIVEL, async (c, tx) => {
      autorizar(c, ACAO.COLABORADORES_VER);
      const f = await b.obterOuFalhar(tx, c, TIPO.FOLHA_COMPETENCIA, exigirUuid(folhaId, "folhaId"), "Folha");
      const p = await planoDaContabilizacao(tx, c, f);
      await b.criar(tx, c, TIPO.CONSULTA_SENSIVEL, { colaboradorId: null, competencia: f.competencia, motivo: "Prévia da contabilização da folha", campos: ["folha", "obrigacoes"] });
      return { folhaId: f.id, competencia: f.competencia, estado: f.estado, gravaNada: true, custos: p.custos, obrigacoes: p.obrigacoes.map((o) => ({ grupo: o.grupo, codigo: o.codigo ?? null, colaboradorId: o.colaboradorId ?? null, colaborador: o.colaboradorId ? p.nomes[o.colaboradorId] ?? null : null, valorCentavos: o.valorCentavos, acao: o.acao, obrigacaoId: o.obrigacaoId, vencimento: o.v?.vencimentoLegal ?? null, dataOperacional: o.v?.dataOperacional ?? null, memoria: o.v?.memoria ?? null })), conciliacao: p.conciliacao, pendencias: p.pendencias };
    });
  }

  /**
   * Converte a folha APROVADA em registros DEFINITIVOS (lançamento em vez de estimativa):
   *   * CUSTO na DRE: um lançamento por NATUREZA (salário, HE, noturno, DSR, bonificação, gratificação, quebra de caixa, férias, 13º,
   *     rescisão, benefício, FGTS, INSS patronal, outros), na categoria da unidade (regra ou padrão), competência da folha, ligado à
   *     folha e ao documento; soma de todos os colaboradores — nenhum salário individual na DRE;
   *   * CONTAS A PAGAR pelo mecanismo existente (registrarObrigacao), na categoria de PASSIVO (fora do resultado — o custo já entrou
   *     pela natureza): líquido por colaborador (id externo com o colaborador) e uma por código de recolhimento;
   *   * conta lançada à mão correspondente é VINCULADA (nunca uma segunda); vencimento passado exige o histórico conciliado;
   *   * nada é gravado se houver qualquer pendência ou se a conciliação não fechar centavo a centavo.
   * Exige aprovar folha + registrar + dados sensíveis (quem gera as contas vê os valores que está gerando).
   */
  async function contabilizarFolha(ctx, e) {
    semCamposDesconhecidos(e, ["folhaId", "vinculos", "historicoConciliado", "justificativa"], "contabilização da folha");
    const pre = b.autorizarContexto(ctx, ACAO.COLABORADORES_APROVAR_FOLHA);
    autorizar(pre, ACAO.REGISTRAR); autorizar(pre, ACAO.COLABORADORES_SENSIVEL);
    return b.executar(ctx, ACAO.COLABORADORES_APROVAR_FOLHA, async (c, tx) => {
      autorizar(c, ACAO.REGISTRAR); autorizar(c, ACAO.COLABORADORES_SENSIVEL);
      const f = await b.obterOuFalhar(tx, c, TIPO.FOLHA_COMPETENCIA, exigirUuid(e.folhaId, "folhaId"), "Folha");
      if (f.origem !== "FOLHA_OFICIAL") falhar(CODIGO.OPERACAO_INVALIDA, "Só a folha oficial gera contas a pagar.", { motivo: "ORIGEM_NAO_OFICIAL" });
      if (f.estado === ESTADO_FOLHA.CONTABILIZADA) return { folha: f, idempotente: true, contas: f.contas ?? [], custos: f.custosLancados ?? [] };
      if (f.estado !== ESTADO_FOLHA.APROVADA) falhar(CODIGO.OPERACAO_INVALIDA, "Só a folha APROVADA é contabilizada.", { motivo: "FOLHA_NAO_APROVADA", estado: f.estado });
      await tx.travar(c, `contabilizar-folha:${f.competencia}`, "EXCLUSIVA");
      const vincs = new Map((Array.isArray(e.vinculos) ? e.vinculos : []).map((x) => [String(x.colaboradorId), String(x.obrigacaoId)]));
      const p = await planoDaContabilizacao(tx, c, f, { vinculos: vincs });
      if (p.pendencias.length) falhar(CODIGO.OPERACAO_INVALIDA, `${p.pendencias.length} pendência(s) impedem a contabilização: resolva-as (nada foi gravado).`, { motivo: "PENDENCIAS_DA_CONTABILIZACAO", pendencias: p.pendencias.slice(0, 100) });
      if (!p.conciliacao.fechado) falhar(CODIGO.OPERACAO_INVALIDA, "A conciliação da folha não fecha (custo × contas × folha aprovada): nada foi gravado.", { motivo: "CONCILIACAO_NAO_FECHA", conciliacao: p.conciliacao });
      const hoje = b.hoje();
      if (p.obrigacoes.some((o) => o.acao === "CRIAR" && o.v?.vencimentoLegal < hoje) && e.historicoConciliado !== true) {
        falhar(CODIGO.OPERACAO_INVALIDA, "Há vencimentos já passados nesta competência: concilie os pagamentos históricos (extrato) antes de gerar as contas.", { motivo: "CONCILIAR_HISTORICO_ANTES" });
      }
      await b.exigirCompetenciaEditavel(tx, c, f.competencia);
      const ultimo = diasDaCompetencia(f.competencia).at(-1);
      // 1) Custo por natureza (DRE).
      const custosLancados = [];
      if (!p.custoJaLancado.length) {
        for (const k of p.custos) {
          const cat = await b.categoriaLancavel(tx, c, k.categoria);
          const l = await b.lancar(tx, c, cat, {
            valorCentavos: k.valorCentavos, moeda: "BRL", descricao: `${tituloDaFolha(f.competencia)} — ${k.classe.replaceAll("_", " ").toLowerCase()} (${k.colaboradores || "—"} colaborador(es))`,
            dataOperacao: ultimo, competencia: f.competencia, origem: { tipo: TIPO.FOLHA_COMPETENCIA, id: f.id, folhaId: f.id, classe: k.classe, rubricas: k.rubricas, ...(f.documento?.documentoId ? { documentoId: f.documento.documentoId } : {}) },
          }, { documentado: Boolean(f.documento?.documentoId) });
          custosLancados.push({ classe: k.classe, categoria: k.categoria, lancamentoId: l.id, valorCentavos: k.valorCentavos });
        }
      }
      // 2) Contas a pagar (passivo) pelo mecanismo existente.
      const passivo = await categoriaDoPassivoTrabalhista(tx, c);
      const economico = operacoesEconomicas(baseNaTransacao(b, tx, c));
      const lot = await lista(tx, c, TIPO.LOTACAO_COLABORADOR);
      const vincEmp = await lista(tx, c, TIPO.VINCULO_EMPREGATICIO);
      const provs = await lista(tx, c, TIPO.PROVISAO_SALARIAL, { competencia: f.competencia });
      const contas = [];
      for (const o of p.obrigacoes) {
        const ref = o.colaboradorId ? { colaboradorId: o.colaboradorId, vinculo: empregadorDe(vincEmp.filter((x) => x.colaboradorId === o.colaboradorId), ultimo), unidadeLotacaoId: lotacaoEm(lot.filter((x) => x.colaboradorId === o.colaboradorId), ultimo).principal?.unidadeLotacaoId ?? null } : { codigo: o.codigo, rubricas: o.rubricas };
        if (o.acao === "CRIAR") {
          const r = await economico.registrarObrigacao(c, {
            // Favorecido único da folha (sem cadastro de fornecedor por pessoa); a pessoa fica no vínculo estruturado (id externo + provisão).
            contraparteNova: { tipo: "OUTRO", nome: "Folha de pagamento" }, valorOriginalCentavos: o.valorCentavos, categoria: passivo.codigo,
            descricao: `${tituloDaFolha(f.competencia)} — ${o.grupo === "LIQUIDO" ? "líquido" : `recolhimento ${o.codigo}`}`,
            competencia: f.competencia, dataEmissao: hoje < o.v.vencimentoLegal ? hoje : o.v.vencimentoLegal, vencimento: o.v.vencimentoLegal, fonte: { sistema: "OUTRO", idExterno: o.chave },
            observacao: `Folha versão ${f.versaoFolha}; vencimento: ${o.v.memoria}${o.v.dataOperacional !== o.v.vencimentoLegal ? `; pagamento operacional ${o.v.dataOperacional}` : ""}`,
          });
          contas.push({ chave: o.chave, grupo: o.grupo, ...ref, obrigacaoId: r.obrigacoes[0].id, valorCentavos: o.valorCentavos, vencimento: o.v.vencimentoLegal, dataOperacional: o.v.dataOperacional });
          if (o.colaboradorId) await converterProvisao(tx, c, provs, o.colaboradorId, r.obrigacoes[0].id, "Folha aprovada contabilizada");
        } else if (o.acao === "VINCULAR" || o.acao === "JA_EXISTE") {
          contas.push({ chave: o.chave, grupo: o.grupo, ...ref, obrigacaoId: o.obrigacaoId, valorCentavos: o.valorCentavos, vinculada: o.acao === "VINCULAR", jaExistia: o.acao === "JA_EXISTE" });
          if (o.colaboradorId) await converterProvisao(tx, c, provs, o.colaboradorId, o.obrigacaoId, o.acao === "VINCULAR" ? "Vinculada à conta lançada manualmente (sem segunda conta)" : "Conta já gerada");
        }
      }
      const nova = await b.alterar(tx, c, TIPO.FOLHA_COMPETENCIA, f, { estado: ESTADO_FOLHA.CONTABILIZADA, contabilizadaEm: b.agora(), contabilizadaPor: c.usuarioId, contas, custosLancados, conciliacaoContabil: p.conciliacao }, EVENTO_HISTORICO.MUDANCA_ESTADO, exigirTexto(e.justificativa ?? "Folha aprovada contabilizada", "justificativa", { max: 500 }));
      return { folha: nova, idempotente: false, contas, custos: custosLancados, conciliacao: p.conciliacao };
    });
  }

  /**
   * Resolve um alerta da auditoria do documento (ex.: evento 060) SÓ com a confirmação da contabilidade e dos dados do ponto
   * (referências obrigatórias). Não corrige valor nem gera ajuste: só libera a contabilização daquela versão da folha.
   */
  async function resolverAlertaDeAuditoria(ctx, { folhaId, indice, confirmacaoContabilidade, confirmacaoPonto, justificativa }) {
    return b.executar(ctx, ACAO.COLABORADORES_APROVAR_FOLHA, async (c, tx) => {
      autorizar(c, ACAO.COLABORADORES_SENSIVEL);
      const f = await b.obterOuFalhar(tx, c, TIPO.FOLHA_COMPETENCIA, exigirUuid(folhaId, "folhaId"), "Folha");
      const alertas = f.auditoriaDocumento?.alertas ?? [];
      if (!Number.isInteger(indice) || !alertas[indice]) falhar(CODIGO.NAO_ENCONTRADO, "Alerta não encontrado.");
      if (alertas[indice].resolucao) return f;
      const resolucao = { confirmacaoContabilidade: exigirTexto(confirmacaoContabilidade, "confirmacaoContabilidade", { max: 300 }), confirmacaoPonto: exigirTexto(confirmacaoPonto, "confirmacaoPonto", { max: 300 }), justificativa: exigirTexto(justificativa, "justificativa", { max: 500 }), por: c.usuarioId, em: b.agora() };
      return b.alterar(tx, c, TIPO.FOLHA_COMPETENCIA, f, { auditoriaDocumento: { ...f.auditoriaDocumento, alertas: alertas.map((a, k) => (k === indice ? { ...a, resolucao } : a)) } }, EVENTO_HISTORICO.AJUSTE, resolucao.justificativa);
    });
  }

  async function converterProvisao(tx, c, provs, colaboradorId, obrigacaoId, motivo) {
    const p = provs.find((x) => x.colaboradorId === colaboradorId);
    if (!p || p.estado === "CONVERTIDA") return;
    await b.alterar(tx, c, TIPO.PROVISAO_SALARIAL, p, { estado: "CONVERTIDA", obrigacaoId }, EVENTO_HISTORICO.MUDANCA_ESTADO, motivo);
  }

  // ── Fechamento mensal (relatório de eventos para a contabilidade) ──────────────────────────────────────────────────────

  /** Campos do relatório (ordem e rótulos padrão = modelo North Shopping, ampliado). O modelo salvo pode reordenar/renomear. */
  const CAMPOS_FECHAMENTO = Object.freeze([
    ["nome", "Nome"], ["matricula", "Matrícula"], ["cargo", "Cargo"], ["salarioContratual", "Salário contratual"], ["horasNormais", "Horas normais"],
    ["horasExtras50", "Horas extras 50%"], ["horasExtras70", "Horas extras 70%"], ["horasExtras100", "Horas extras 100%"], ["horasExtrasOutras", "Horas extras (outros %)"],
    ["adicionalNoturno", "Adicional noturno (h reduzidas)"], ["quebraDeCaixa", "Quebra de caixa"], ["gratificacoes", "Gratificações"], ["bonificacoes", "Bonificações"],
    ["faltas", "Faltas (dias)"], ["atrasos", "Atrasos"], ["atestados", "Atestados (dias)"], ["beneficios", "Benefícios"], ["adiantamentos", "Adiantamentos"], ["observacoes", "Observações"],
  ]);

  /**
   * Linhas do fechamento da competência por UNIDADE de lotação ou consolidado por CNPJ empregador. Horas em segundos (o arquivo
   * formata); dinheiro em centavos. Pendência (empresa não confirmada, sem ponto) vai em `pendencias`, nunca some.
   */
  async function montarFechamento(ctx, { competencia, escopo = "UNIDADE", lotacao = null, cnpj = null, colaboradorId = null }) {
    return lerComValores(ctx, "Fechamento mensal — relatório de eventos", async (c, tx, sensivel) => {
      if (!sensivel) falhar(CODIGO.PERMISSAO_INSUFICIENTE, "O relatório para a contabilidade traz salários: exige acesso a dados sensíveis.", { acao: ACAO.COLABORADORES_SENSIVEL });
      const comp = compOk(competencia);
      if (!["UNIDADE", "CNPJ", "CONSOLIDADO", "COLABORADOR"].includes(escopo)) falhar(CODIGO.ENTRADA_INVALIDA, "Escopo: UNIDADE (lotação), CNPJ (empresa empregadora), CONSOLIDADO ou COLABORADOR.", { campo: "escopo" });
      if (escopo === "COLABORADOR") exigirUuid(colaboradorId, "colaboradorId");
      const d = await dadosDaCompetencia(tx, c, comp);
      const ids = await lista(tx, c, TIPO.IDENTIFICADOR_EXTERNO);
      const hoje = b.hoje();
      const ultimo = diasDaCompetencia(comp).at(-1);
      const linhas = []; const pendencias = [];
      for (const col of d.cols) {
        const p = calcular(d, col, comp, hoje);
        if (p.situacao === "SEM_VINCULO") continue;
        if (escopo === "COLABORADOR" && col.id !== colaboradorId) continue;
        if (escopo === "UNIDADE" && lotacao && p.lotacao?.unidadeLotacaoId !== lotacao) continue;
        if (escopo === "CNPJ" && cnpj && p.empregador?.cnpj !== String(cnpj).replace(/\D/g, "")) { if (p.empregador?.situacao !== "CONFIRMADO" && p.empregador?.informados?.some((i) => i.cnpj === String(cnpj).replace(/\D/g, ""))) pendencias.push({ colaboradorId: col.id, nome: col.nome, motivo: "EMPRESA_EMPREGADORA_DIVERGENTE" }); continue; }
        const k = vigenteEm(d.conts.filter((x) => x.colaboradorId === col.id), ultimo);
        const cons = d.cons.filter((x) => x.colaboradorId === col.id);
        const t = (cons.find((x) => x.origem === "PONTO_EXTERNO") ?? cons.find((x) => x.origem === "MARCACOES"))?.totais ?? null;
        const he = (bp) => p.componentes.filter((x) => /^HORA_EXTRA/.test(x.codigo) && x.percentualBp === bp).reduce((s, x) => s + (x.segundos ?? 0), 0) || null;
        const heOutras = p.componentes.filter((x) => /^HORA_EXTRA/.test(x.codigo) && ![5000, 7000, 10000].includes(x.percentualBp) && x.segundos).reduce((s, x) => s + x.segundos, 0) || null;
        const evs = d.evs.filter((x) => x.colaboradorId === col.id && x.situacao !== "CANCELADO" && (x.competencia === comp || (x.inicio && x.inicio.slice(0, 7) === comp)));
        const somaV = (tipo) => evs.filter((x) => x.tipo === tipo).reduce((s, x) => s + (x.valorCentavos ?? 0), 0) || null;
        const diasDe = (tipo) => evs.filter((x) => x.tipo === tipo).reduce((s, x) => s + diasDaCompetencia(comp).filter((dia) => dia >= x.inicio && dia <= (x.fim ?? x.inicio)).length, 0) || null;
        const bens = d.bens.filter((x) => x.colaboradorId === col.id && x.situacao !== "CANCELADO" && x.origem !== "MANUAL_CONFIRMADO");
        const matricula = ids.find((i) => i.colaboradorId === col.id && i.tipo === "MATRICULA_DP" && i.situacao !== "INATIVO")?.valor ?? null;
        if (!matricula) pendencias.push({ colaboradorId: col.id, nome: col.nome, motivo: "SEM_MATRICULA" });
        if (!t) pendencias.push({ colaboradorId: col.id, nome: col.nome, motivo: "SEM_PONTO_IMPORTADO" });
        if (p.empregador?.situacao !== "CONFIRMADO") pendencias.push({ colaboradorId: col.id, nome: col.nome, motivo: p.empregador?.divergente ? "EMPRESA_EMPREGADORA_DIVERGENTE" : "EMPRESA_EMPREGADORA_PENDENTE" });
        linhas.push({
          colaboradorId: col.id, unidade: p.lotacao?.unidadeLotacaoNome ?? null, empresa: p.empregador?.nome ?? null, cnpj: p.empregador?.cnpj ?? null,
          nome: col.nome, matricula, cargo: k?.cargo ?? null, salarioContratual: k?.salarioBaseCentavos ?? null,
          horasNormais: t ? Math.max(0, (t.trabalhadosSeg ?? 0) - (Array.isArray(t.extras) ? t.extras.reduce((s, x) => s + x.segundos, 0) : t.extrasSeg ?? 0)) : null,
          horasExtras50: he(5000), horasExtras70: he(7000), horasExtras100: he(10000), horasExtrasOutras: heOutras, adicionalNoturno: t?.noturnosReduzidosSeg ?? null,
          quebraDeCaixa: somaV("QUEBRA_DE_CAIXA"), gratificacoes: somaV("GRATIFICACAO"), bonificacoes: somaV("BONIFICACAO"),
          faltas: diasDe("FALTA"), atrasos: evs.filter((x) => x.tipo === "ATRASO").reduce((s, x) => s + x.segundos, 0) || null, atestados: diasDe("ATESTADO"),
          beneficios: bens.filter((x) => x.tipo !== "ADIANTAMENTO").reduce((s, x) => s + x.valorCentavos, 0) || null, adiantamentos: bens.filter((x) => x.tipo === "ADIANTAMENTO").reduce((s, x) => s + x.valorCentavos, 0) || null,
          observacoes: [...evs.filter((x) => x.tipo === "OBSERVACAO").map((x) => x.descricao), ...evs.filter((x) => ["FERIAS", "AFASTAMENTO"].includes(x.tipo)).map((x) => `${x.tipo === "FERIAS" ? "Férias" : "Afastamento"} ${x.inicio} a ${x.fim ?? x.inicio}`)].filter(Boolean).join("; ") || null,
        });
      }
      linhas.sort((a, b2) => String(a.unidade ?? "").localeCompare(String(b2.unidade ?? "")) || String(a.nome).localeCompare(String(b2.nome)));
      const exportacoes = (await lista(tx, c, TIPO.EXPORTACAO_EVENTOS, { competencia: comp })).filter((x) => x.tipo === "EXPORTACAO").sort((x, y) => y.versaoExportacao - x.versaoExportacao)
        .map((x) => ({ id: x.id, versao: x.versaoExportacao, formato: x.formato, escopo: x.escopo, filtro: x.filtro, sha256: x.sha256, linhas: x.linhas, geradaEm: x.criadoEm, geradaPor: x.criadoPor, noCofre: Boolean(x.arquivoId) }));
      const modelos = (await lista(tx, c, TIPO.EXPORTACAO_EVENTOS, { tipo: "MODELO" })).filter((x) => x.situacao === "ATIVO").map((x) => ({ id: x.id, nome: x.nome, colunas: x.colunas, separadorCsv: x.separadorCsv }));
      return { competencia: comp, escopo, lotacao, cnpj, colaboradorId, campos: CAMPOS_FECHAMENTO.map(([campo, rotulo]) => ({ campo, rotulo })), linhas, pendencias, exportacoes, modelos };
    });
  }

  /** Modelo de exportação configurado para a contabilidade (colunas escolhidas, ordem e rótulos). */
  async function salvarModeloDeExportacao(ctx, e) {
    semCamposDesconhecidos(e, ["nome", "colunas", "separadorCsv", "chave"], "modelo de exportação");
    return b.executar(ctx, ACAO.COLABORADORES_CONFERIR, async (c, tx) => {
      const nome = exigirTexto(e.nome, "nome", { max: 80 });
      const validos = new Set(CAMPOS_FECHAMENTO.map(([k]) => k));
      if (!Array.isArray(e.colunas) || !e.colunas.length || e.colunas.length > 40 || e.colunas.some((x) => !validos.has(x?.campo))) falhar(CODIGO.ENTRADA_INVALIDA, "Colunas: lista de { campo, rotulo } com campos conhecidos.", { campo: "colunas" });
      const colunas = e.colunas.map((x) => ({ campo: x.campo, rotulo: String(x.rotulo ?? CAMPOS_FECHAMENTO.find(([k]) => k === x.campo)[1]).slice(0, 60) }));
      const sep = e.separadorCsv === "," ? "," : ";";
      const chave = `modelo-exportacao:${exigirTexto(e.chave ?? nome, "chave", { max: 120 })}`;
      const ja = await tx.buscarPorChave(c, TIPO.EXPORTACAO_EVENTOS, chave);
      if (ja) return b.alterar(tx, c, TIPO.EXPORTACAO_EVENTOS, ja, { nome, colunas, separadorCsv: sep }, EVENTO_HISTORICO.CORRECAO, "Modelo de exportação atualizado");
      return b.criar(tx, c, TIPO.EXPORTACAO_EVENTOS, { chaveIdempotencia: chave, tipo: "MODELO", competencia: null, formato: null, versaoExportacao: null, sha256: null, situacao: "ATIVO", nome, colunas, separadorCsv: sep });
    });
  }

  /**
   * Registra uma EXPORTAÇÃO gerada (arquivo montado na camada de integração a partir de `montarFechamento`): versão seguinte da
   * competência, SHA-256 dos bytes e o arquivo no cofre privado (quando configurado). Mesmo arquivo de novo = mesma versão.
   */
  function operacoesDeExportacao(cofre) {
    /** A versão EXATA de uma exportação (bytes do cofre), para comparar com a folha devolvida pela contabilidade. */
    async function baixarExportacao(ctx, { exportacaoId }) {
      return b.executar(ctx, ACAO.COLABORADORES_SENSIVEL, async (c, tx) => {
        autorizar(c, ACAO.COLABORADORES_VER);
        const x = await b.obterOuFalhar(tx, c, TIPO.EXPORTACAO_EVENTOS, exigirUuid(exportacaoId, "exportacaoId"), "Exportação");
        if (x.tipo !== "EXPORTACAO" || !x.arquivoId || !cofre) falhar(CODIGO.OPERACAO_INVALIDA, "Esta exportação não tem arquivo guardado no cofre.", { motivo: "SEM_ARQUIVO_NO_COFRE" });
        const a = await cofre.ler(c, x.arquivoId);
        if (a.hashSha256 !== x.sha256) falhar(CODIGO.OPERACAO_INVALIDA, "O arquivo do cofre não confere com a impressão digital registrada.", { motivo: "IMPRESSAO_NAO_CONFERE" });
        await b.criar(tx, c, TIPO.CONSULTA_SENSIVEL, { colaboradorId: null, competencia: x.competencia, motivo: `Download da exportação v${x.versaoExportacao} (${x.formato})`, campos: ["salarios", "eventos"] });
        return { exportacao: { id: x.id, versao: x.versaoExportacao, formato: x.formato, sha256: x.sha256, competencia: x.competencia }, conteudo: a.conteudo, tipoMime: a.tipoMime };
      });
    }
    registrarExportacaoDe.baixar = baixarExportacao;
    return registrarExportacaoDe;
    async function registrarExportacaoDe(ctx, { competencia, formato, escopo, filtro = {}, bytes, linhas, sha256 }) {
      return b.executar(ctx, ACAO.COLABORADORES_CONFERIR, async (c, tx) => {
        autorizar(c, ACAO.COLABORADORES_SENSIVEL);
        const comp = compOk(competencia);
        if (!["XLSX", "CSV", "PDF"].includes(formato)) falhar(CODIGO.ENTRADA_INVALIDA, "Formato XLSX, CSV ou PDF.", { campo: "formato" });
        if (!/^[0-9a-f]{64}$/.test(String(sha256))) falhar(CODIGO.ENTRADA_INVALIDA, "Impressão digital inválida.", { campo: "sha256" });
        await tx.travar(c, `exportacao-eventos:${comp}`, "EXCLUSIVA");
        const todas = (await lista(tx, c, TIPO.EXPORTACAO_EVENTOS, { competencia: comp })).filter((x) => x.tipo === "EXPORTACAO");
        const mesma = todas.find((x) => x.sha256 === sha256);
        if (mesma) return { exportacao: mesma, repetida: true };
        let arquivoId = null;
        if (cofre && bytes) arquivoId = (await cofre.guardar(c, { conteudo: bytes, tipoMime: formato === "PDF" ? "application/pdf" : formato === "CSV" ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })).arquivoId;
        const versao = todas.reduce((m, x) => Math.max(m, x.versaoExportacao), 0) + 1;
        const r = await b.criar(tx, c, TIPO.EXPORTACAO_EVENTOS, { chaveIdempotencia: `exportacao:${comp}:${sha256}`, tipo: "EXPORTACAO", competencia: comp, formato, versaoExportacao: versao, sha256, situacao: "ATIVO", escopo, filtro, linhas, arquivoId }, `Exportação ${formato} v${versao}`);
        await b.criar(tx, c, TIPO.CONSULTA_SENSIVEL, { colaboradorId: null, competencia: comp, motivo: `Exportação do relatório de eventos (${formato} v${versao})`, campos: ["salarios", "eventos"] });
        return { exportacao: r, repetida: false };
      });
    }
  }

  // ── Painel gerencial ───────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Indicadores da competência e evolução dos últimos meses. Cada número diz se é ESTIMADO (provisão/regra) ou REALIZADO (folha
   * oficial / pago). `faturamentoCentavos` vem da camada de integração (apuração da unidade); sem ele, o percentual fica pendente.
   */
  async function consultarPainelDeColaboradores(ctx, { competencia, meses = 6, faturamentoCentavos = null }) {
    return lerComValores(ctx, "Painel gerencial de Colaboradores", async (c, tx, sensivel) => {
      const comp = compOk(competencia);
      const hoje = b.hoje();
      const n = Math.min(Math.max(Number.isInteger(meses) ? meses : 6, 1), 12);
      const comps = [comp]; for (let i = 1; i < n; i += 1) comps.unshift(mesAnterior(comps[0]));
      const d = await dadosDaCompetencia(tx, c, comp);
      // 09/12: indicadores da UNIDADE — custo de quem tem a lotação principal aqui na competência (nunca pela empregadora).
      const presDe = (colId, k = comp) => presencaNaUnidade(d.lots.filter((x) => x.colaboradorId === colId), c.unidadeId, k);
      const custoAqui = (colId, k = comp) => presDe(colId, k).custoAqui;
      const fracao = (colId, k = comp) => presDe(colId, k).fracaoBp;
      const todosProvs = d.cols.map((col) => ({ col, p: calcular(d, col, comp, hoje) })).filter((x) => x.p.situacao !== "SEM_VINCULO");
      // Indicadores operacionais: só a parte de cada pessoa que é DESTA unidade (fração); compartilhado sem rateio fica fora e pendente.
      const provs = todosProvs.filter((x) => custoAqui(x.col.id)).map((x) => { const f = fracao(x.col.id); if (f === 10000) return x;
        const k2 = (v) => (v == null ? v : fracaoDe(v, f));
        return { col: x.col, p: { ...x.p, brutoPrevistoCentavos: k2(x.p.brutoPrevistoCentavos), encargosEstimadosCentavos: k2(x.p.encargosEstimadosCentavos), beneficiosCentavos: k2(x.p.beneficiosCentavos), componentes: x.p.componentes.map((c2) => ({ ...c2, valorCentavos: k2(c2.valorCentavos) })) } }; });
      const ultimo = diasDaCompetencia(comp).at(-1);
      const v = (x) => (sensivel ? x : null);
      // Desconhecido NUNCA vira zero: se ninguém tem valor, o indicador fica null (Pendente); com valores parciais, soma só o que se sabe (a tela marca parcial).
      const somaN = (l) => { const k = l.filter((y) => y != null); return k.length ? k.reduce((s, y) => s + y, 0) : null; };
      const soma = (fn) => somaN(provs.map((x) => fn(x)));
      const sabe = (x, v) => (x.p.situacao === "SEM_SALARIO" ? null : v); // pessoa sem salário conhecido: o valor é desconhecido, não zero
      // Folha oficial na unidade = as linhas da folha das pessoas desta unidade, na fração delas (o documento não é alterado).
      const itensAqui = d.oficial ? d.oficial.itens.filter((i) => custoAqui(i.colaboradorId)).map((i) => { const f = fracao(i.colaboradorId); return f === 10000 ? i : { ...i, valorCentavos: fracaoDe(i.valorCentavos, f) }; }) : null;
      const tot = d.oficial ? totaisDaFolha(itensAqui) : null;
      const heComp = (x) => x.p.componentes.filter((k) => /^HORA_EXTRA/.test(k.codigo));
      const heSeg = soma((x) => heComp(x).reduce((s, k) => s + (k.segundos ?? 0), 0));
      const heValor = soma((x) => sabe(x, somaN(heComp(x).map((k) => k.valorCentavos))));
      const anValor = soma((x) => sabe(x, somaN(x.p.componentes.filter((k) => k.codigo === "ADICIONAL_NOTURNO").map((k) => k.valorCentavos))));
      const oficialRub = (re) => (tot ? itensAqui.filter((i) => i.natureza === "PROVENTO" && re.test(i.rubrica)).reduce((s, i) => s + i.valorCentavos, 0) : null);
      const custoTotal = tot ? tot.custoEmpresaCentavos : soma((x) => (sabe(x, x.p.brutoPrevistoCentavos) == null ? null : x.p.brutoPrevistoCentavos + (x.p.encargosEstimadosCentavos ?? 0)));
      const contratual = soma((x) => vigenteEm(d.conts.filter((k) => k.colaboradorId === x.col.id), ultimo)?.salarioBaseCentavos ?? null);
      const ind = (valor, natureza, extra = {}) => ({ valorCentavos: v(valor), natureza, ...extra });
      const indicadores = {
        folhaContratual: ind(contratual, "CADASTRO"), folhaPrevista: ind(soma((x) => sabe(x, x.p.brutoPrevistoCentavos)), "ESTIMADO", { parciais: provs.filter((x) => x.p.situacao !== "COMPLETA").length }),
        folhaOficial: tot ? ind(tot.proventosCentavos, "REALIZADO", { estado: d.oficial.estado }) : ind(null, "PENDENTE", { motivo: "SEM_FOLHA_OFICIAL" }),
        horasExtras: { segundos: heSeg, natureza: "APURADO" }, custoHorasExtras: tot ? ind(oficialRub(/^HORA_EXTRA/), "REALIZADO") : ind(heValor, "ESTIMADO"),
        adicionalNoturno: tot ? ind(oficialRub(/^ADICIONAL_NOTURNO/), "REALIZADO") : ind(anValor, "ESTIMADO"),
        beneficios: ind(soma((x) => sabe(x, x.p.beneficiosCentavos)), "CADASTRO"),
        encargosPatronais: tot ? ind(tot.encargosCentavos, "REALIZADO") : ind(soma((x) => sabe(x, x.p.encargosEstimadosCentavos)), "ESTIMADO"),
        custoTotalPessoal: ind(custoTotal, tot ? "REALIZADO" : "ESTIMADO"),
        custoSobreFaturamento: faturamentoCentavos && sensivel && custoTotal != null ? { pontosBase: Number((BigInt(custoTotal) * 10000n) / BigInt(faturamentoCentavos)), natureza: tot ? "REALIZADO" : "ESTIMADO", faturamentoCentavos } : { pontosBase: null, natureza: "PENDENTE", motivo: !faturamentoCentavos ? "SEM_FATURAMENTO" : !sensivel ? "RESTRITO" : "CUSTO_INCOMPLETO" },
      };
      // Evolução mensal (provisões gravadas + folhas oficiais).
      const [todasProvs, todasFolhas] = await Promise.all([lista(tx, c, TIPO.PROVISAO_SALARIAL), lista(tx, c, TIPO.FOLHA_COMPETENCIA)]);
      const evolucao = comps.map((k) => {
        const ps = todasProvs.filter((p) => p.competencia === k && p.estado !== "ENCERRADA" && custoAqui(p.colaboradorId, k)).map((p) => ({ ...p, brutoPrevistoCentavos: fracaoDe(p.brutoPrevistoCentavos, fracao(p.colaboradorId, k)) }));
        const f = todasFolhas.filter((x) => x.competencia === k && x.origem === "FOLHA_OFICIAL" && x.estado !== ESTADO_FOLHA.SUBSTITUIDA).sort((x, y) => y.versaoFolha - x.versaoFolha)[0];
        const t = f ? totaisDaFolha(f.itens.filter((i) => custoAqui(i.colaboradorId, k)).map((i) => ({ ...i, valorCentavos: fracaoDe(i.valorCentavos, fracao(i.colaboradorId, k)) }))) : null;
        return { competencia: k, previstoCentavos: v(ps.length ? ps.reduce((s, p) => s + p.brutoPrevistoCentavos, 0) : null), oficialCentavos: v(t?.proventosCentavos ?? null), custoEmpresaCentavos: v(t?.custoEmpresaCentavos ?? null), colaboradores: ps.length || (t?.porColaborador.length ?? 0) };
      });
      const ranking = provs.map((x) => ({ colaboradorId: x.col.id, nome: x.col.nome, segundos: heComp(x).reduce((s, k) => s + (k.segundos ?? 0), 0), valorCentavos: v(heComp(x).reduce((s, k) => s + (k.valorCentavos ?? 0), 0)) })).filter((x) => x.segundos > 0).sort((a, b2) => b2.segundos - a.segundos).slice(0, 10);
      const desembolso = Object.entries(agruparPor(provs.filter((x) => x.p.vencimento?.vencimentoLegal), (x) => x.p.vencimento.vencimentoLegal)).map(([data, l]) => ({ data, colaboradores: l.length, liquidoPrevistoCentavos: v(l.reduce((s, x) => s + x.p.liquidoPrevistoCentavos, 0)), parcial: l.some((x) => x.p.liquidoParcial) })).sort((a, b2) => a.data.localeCompare(b2.data));
      const divergencias = {
        folha: d.oficial ? (d.oficial.divergencias ?? []).filter((x) => !x.justificativa).length : 0,
        auditoriaDoDocumento: d.oficial ? (d.oficial.auditoriaDocumento?.alertas ?? []).length : 0,
        empresaEmpregadora: provs.filter((x) => x.p.empregador?.divergente && x.p.empregador?.situacao !== "CONFIRMADO").length,
        empresaNaoConfirmada: provs.filter((x) => x.p.empregador?.situacao !== "CONFIRMADO").length,
        semSalario: provs.filter((x) => x.p.situacao === "SEM_SALARIO").length,
      };
      // Reconciliação com a EMPREGADORA (origem contábil desta unidade, intacta): total = operacional aqui + pendente + outras unidades.
      const custoPessoa = (x) => (d.oficial ? (totaisDaFolha(d.oficial.itens.filter((i) => i.colaboradorId === x.col.id)).custoEmpresaCentavos) : x.p.brutoPrevistoCentavos + x.p.encargosEstimadosCentavos);
      const rec = { empregadora: 0, operacional: 0, distribuicaoPendente: 0, outrasUnidades: 0 };
      for (const x of todosProvs) {
        const total = custoPessoa(x) ?? 0; const p = presDe(x.col.id); const aqui = fracaoDe(total, p.fracaoBp);
        rec.empregadora += total; rec.operacional += aqui;
        if (p.distribuicaoPendente) rec.distribuicaoPendente += total; else rec.outrasUnidades += total - aqui;
      }
      const reconciliacao = {
        natureza: d.oficial ? "REALIZADO" : "ESTIMADO", fecha: rec.empregadora === rec.operacional + rec.distribuicaoPendente + rec.outrasUnidades,
        empregadoraCentavos: v(rec.empregadora), operacionalDaUnidadeCentavos: v(rec.operacional), distribuicaoPendenteCentavos: v(rec.distribuicaoPendente), emOutrasUnidadesCentavos: v(rec.outrasUnidades),
        colaboradoresDistribuicaoPendente: todosProvs.filter((x) => presDe(x.col.id).distribuicaoPendente).map((x) => ({ colaboradorId: x.col.id, nome: x.col.nome })),
      };
      return { competencia: comp, sensivelDisponivel: sensivel, colaboradores: provs.length, indicadores, reconciliacao, evolucao, rankingHorasExtras: ranking, desembolsoPrevisto: desembolso, divergenciasPendentes: divergencias };
    });
  }

  return {
    informarVinculo, operacoesDeExportacao,
    publicas: {
      registrarVinculoInformado, confirmarVinculoEmpregaticio, registrarEventoColaborador, cancelarEventoColaborador, gerarProvisoes, atualizarProvisoesExistentes, consultarGestaoSalarial,
      consultarPerfilColaborador, agendaDaFolhaNoCalendario, nomesDosColaboradores, contabilizarFolha, previaDaContabilizacao, resolverAlertaDeAuditoria, montarFechamento, salvarModeloDeExportacao, consultarPainelDeColaboradores,
    },
  };
}

export { STATUS_FINANCEIRO };
