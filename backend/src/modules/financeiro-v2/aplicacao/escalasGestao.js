// Colaboradores 3.0 — ESCALA DA GESTÃO (aplicação). Espelho de dominio/escalasGestao.js; migração 0045.
//
//   * Uma escala por (unidade, competência, número): RASCUNHO (editável) → APROVADA (referência operacional) → SUBSTITUIDA.
//   * Aprovar não apaga nada: a aprovada anterior vira SUBSTITUIDA com histórico. Nunca altera marcações, contratos nem fechamentos.
//   * A escala do ponto (AvanteOne, fv2_escala_ponto) é só fonte externa de comparação: nunca é sobrescrita nem sobrescreve a da gestão.
//   * Edições (modelo 12x36/6x1/personalizado, edição em massa, troca de plantão, limpar) são aplicadas AQUI, numa fonte única de regra.
import { CODIGO, falhar } from "../dominio/erros.js";
import { EVENTO_HISTORICO, TIPO } from "../dominio/catalogos.js";
import { ACAO, autorizar } from "../dominio/contexto.js";
import { presencaNaUnidade } from "../dominio/colaboradores.js";
import { exigirTexto, exigirUuid } from "../dominio/validacao.js";
import {
  ESTADO_ESCALA, ORIGEM_ESCALA, aplicarEmMassa, lerPlanilhaDeEscala, localDe, situacaoDoDia, validarEscala, compararComPonto, coberturaPorDia, diasDaCompetencia, duplicarGrade, gerarModelo, resumoPorPessoa, trocarPlantao, validarGrade,
} from "../dominio/escalasGestao.js";

const COMP = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
const comp = (v) => { if (!COMP.test(String(v ?? ""))) falhar(CODIGO.ENTRADA_INVALIDA, "Competência no formato AAAA-MM.", { campo: "competencia" }); return v; };
/** A grade sai como LISTA (o id da pessoa é valor, não chave de objeto): a camada HTTP troca ids por referências opacas só em valores. */
const linhasDe = (grade) => Object.entries(grade ?? {}).map(([colaboradorId, dias]) => ({ colaboradorId, dias }));
const hh = (iso) => String(iso ?? "").slice(11, 16);

/** Converte a escala do ponto (AvanteOne) de um dia para o formato de comparação (horários locais já vêm com fuso do próprio ponto). */
function diaDoPonto(e) {
  const iv = e.extras?.intervalos ?? e.intervalos ?? []; const pa = e.extras?.pausas ?? e.pausas ?? [];
  if (e.tipo !== "work" || !iv.length) return { tipo: e.tipo };
  return { tipo: "work", entrada: hh(iv[0].start_at), saida: hh(iv.at(-1).end_at), saidaIntervalo: pa.length ? hh(pa[0].start_at) : null, retornoIntervalo: pa.length ? hh(pa.at(-1).end_at) : null };
}

export function operacoesDeEscalasGestao(b) {
  const lista = (tx, c, tipo, onde) => tx.listar(c, tipo, onde ? { onde } : undefined);
  const ler = (ctx, fn) => b.consultar(ctx, (c, tx) => {
    if (c.leituraPorLotacaoDe) falhar(CODIGO.PERMISSAO_INSUFICIENTE, "A escala da gestão não é lida por lotação.", { motivo: "LEITURA_POR_LOTACAO_RESTRITA" });
    autorizar(c, ACAO.COLABORADORES_VER); return fn(c, tx);
  });
  const resumo = (e) => ({ id: e.id, numero: e.numero, nome: e.nome, estado: e.estado, origem: e.origem, competencia: e.competencia, atualizadoEm: e.atualizadoEm ?? null, versaoRegistro: e.versao ?? null });
  const daCompetencia = async (tx, c, competencia) => (await lista(tx, c, TIPO.ESCALA_GESTAO, { competencia })).sort((x, y) => x.numero - y.numero);
  const rascunhoOuFalhar = async (tx, c, escalaId) => {
    const e = await b.obterOuFalhar(tx, c, TIPO.ESCALA_GESTAO, exigirUuid(escalaId, "escalaId"), "Escala");
    if (e.estado !== ESTADO_ESCALA.RASCUNHO) falhar(CODIGO.OPERACAO_INVALIDA, "Só o rascunho pode ser editado: duplique a escala aprovada para criar uma nova versão.", { motivo: "ESCALA_NAO_EDITAVEL", estado: e.estado });
    return e;
  };
  const nova = async (tx, c, { competencia, nome, grade, origem, chave }) => {
    const todas = await daCompetencia(tx, c, competencia);
    const numero = todas.reduce((m, x) => Math.max(m, x.numero), 0) + 1;
    return b.criar(tx, c, TIPO.ESCALA_GESTAO, { ...(chave ? { chaveIdempotencia: chave } : {}), competencia, numero, nome: exigirTexto(nome ?? `Escala ${competencia} v${numero}`, "nome", { max: 120 }), estado: ESTADO_ESCALA.RASCUNHO, origem, grade: validarGrade(grade ?? {}, competencia) }, `Escala ${competencia} v${numero} criada (${origem})`);
  };

  async function consultarEscalasGestao(ctx, { competencia, escalaId = null }) {
    return ler(ctx, async (c, tx) => {
      const cp = comp(competencia);
      const todas = await daCompetencia(tx, c, cp);
      const aprovada = todas.find((x) => x.estado === ESTADO_ESCALA.APROVADA) ?? null;
      const rascunhos = todas.filter((x) => x.estado === ESTADO_ESCALA.RASCUNHO);
      const alvo = (escalaId ? todas.find((x) => x.id === escalaId) : null) ?? rascunhos.at(-1) ?? aprovada ?? todas.at(-1) ?? null;
      const doPonto = (await lista(tx, c, TIPO.ESCALA_PONTO)).filter((e) => String(e.data).startsWith(cp));
      const ponto = {};
      for (const e of doPonto) if (e.colaboradorId) (ponto[e.colaboradorId] ??= {})[e.data] = diaDoPonto(e);
      const grade = alvo?.grade ?? {};
      const vc = alvo ? await contextoDeValidacao(tx, c, cp) : null;
      return {
        competencia: cp, dias: diasDaCompetencia(cp), versoes: todas.map(resumo), aprovadaId: aprovada?.id ?? null, atual: alvo ? { ...resumo(alvo), linhas: linhasDe(grade) } : null,
        cobertura: coberturaPorDia(grade, cp), resumoPessoas: resumoPorPessoa(grade, cp),
        validacao: alvo ? validarEscala(grade, cp, { vigencias: vc.vigencias, ausencias: vc.ausencias, ativos: vc.ativos.map((x) => x.id) }) : null,
        comparacaoComPonto: alvo ? compararComPonto(grade, ponto, cp).total : null, temEscalaDoPonto: doPonto.length > 0,
        aviso: "A escala aprovada pela gestão é a referência operacional. A escala do AvanteOne é só comparação; dia sem registro é SEM ESCALA (nada é inferido).",
      };
    });
  }

  async function compararEscalaGestao(ctx, { escalaId }) {
    return ler(ctx, async (c, tx) => {
      const e = await b.obterOuFalhar(tx, c, TIPO.ESCALA_GESTAO, exigirUuid(escalaId, "escalaId"), "Escala");
      const doPonto = (await lista(tx, c, TIPO.ESCALA_PONTO)).filter((x) => String(x.data).startsWith(e.competencia));
      const ponto = {};
      for (const x of doPonto) if (x.colaboradorId) (ponto[x.colaboradorId] ??= {})[x.data] = diaDoPonto(x);
      return { escalaId: e.id, competencia: e.competencia, ...compararComPonto(e.grade, ponto, e.competencia) };
    });
  }

  async function criarEscalaGestao(ctx, { competencia, nome = null, grade = {}, chave = null }) {
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => resumo(await nova(tx, c, { competencia: comp(competencia), nome, grade, origem: ORIGEM_ESCALA.EDITOR, chave })));
  }

  /** Importa a escala do ponto (AvanteOne) da competência como RASCUNHO da gestão (origem registrada). Dia sem escala continua sem escala. */
  async function importarEscalaDoPonto(ctx, { competencia, nome = null }) {
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const cp = comp(competencia);
      const doPonto = (await lista(tx, c, TIPO.ESCALA_PONTO)).filter((e) => String(e.data).startsWith(cp) && e.colaboradorId);
      if (!doPonto.length) falhar(CODIGO.OPERACAO_INVALIDA, "Não há escala do ponto recebida para esta competência.", { motivo: "SEM_ESCALA_DO_PONTO" });
      const grade = {};
      for (const e of doPonto) {
        const d = diaDoPonto(e);
        if (d.tipo === "work" && d.entrada && d.saida) (grade[e.colaboradorId] ??= {})[e.data] = { tipo: "TRABALHO", entrada: d.entrada, saida: d.saida, ...(d.saidaIntervalo && d.retornoIntervalo ? { saidaIntervalo: d.saidaIntervalo, retornoIntervalo: d.retornoIntervalo } : {}) };
        else if (d.tipo === "day_off") (grade[e.colaboradorId] ??= {})[e.data] = { tipo: "FOLGA" };
      }
      return resumo(await nova(tx, c, { competencia: cp, nome: nome ?? `Importada do ponto (${cp})`, grade, origem: ORIGEM_ESCALA.IMPORTACAO }));
    });
  }

  async function duplicarEscalaGestao(ctx, { escalaId, competenciaDestino, nome = null }) {
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const o = await b.obterOuFalhar(tx, c, TIPO.ESCALA_GESTAO, exigirUuid(escalaId, "escalaId"), "Escala");
      const destino = comp(competenciaDestino);
      const grade = destino === o.competencia ? structuredClone(o.grade) : duplicarGrade(o.grade, { de: o.competencia, para: destino });
      return resumo(await nova(tx, c, { competencia: destino, nome: nome ?? `Cópia de ${o.nome}`, grade, origem: ORIGEM_ESCALA.DUPLICACAO }));
    });
  }

  /** Edição do rascunho: { tipo: MODELO|MASSA|TROCA|LIMPAR_PESSOA|NOME, ... }. Devolve o rascunho atualizado. */
  async function editarEscalaGestao(ctx, { escalaId, acao }) {
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const e = await rascunhoOuFalhar(tx, c, escalaId);
      let grade = structuredClone(e.grade ?? {}); const patch = {}; let texto;
      try {
        if (acao?.tipo === "MODELO") {
          const dias = gerarModelo({ ...acao.modelo, competencia: e.competencia });
          for (const col of acao.colaboradores ?? []) { const ant = grade[col] ?? {}; grade[col] = { ...ant, ...structuredClone(dias) }; }
          texto = `Modelo ${acao.modelo?.modelo} aplicado a ${(acao.colaboradores ?? []).length} pessoa(s)`;
        } else if (acao?.tipo === "MASSA") { grade = aplicarEmMassa(grade, { colaboradores: acao.colaboradores ?? [], datas: acao.datas ?? [], dia: acao.dia ?? null }); texto = "Edição em massa"; }
        else if (acao?.tipo === "TROCA") { grade = trocarPlantao(grade, { a: acao.a, b: acao.b, dataA: acao.dataA, dataB: acao.dataB ?? null, motivo: acao.motivo ?? null }); texto = "Troca de plantão"; }
        else if (acao?.tipo === "LIMPAR_PESSOA") { for (const col of acao.colaboradores ?? []) delete grade[col]; texto = "Escala da pessoa removida do rascunho"; }
        else if (acao?.tipo === "NOME") { patch.nome = exigirTexto(acao.nome, "nome", { max: 120 }); texto = "Nome alterado"; }
        else falhar(CODIGO.ENTRADA_INVALIDA, "Ação de edição inválida.", { campo: "acao" });
        if (acao.tipo !== "NOME") patch.grade = validarGrade(grade, e.competencia);
      } catch (erro) { if (erro?.codigo) throw erro; falhar(CODIGO.ENTRADA_INVALIDA, String(erro.message ?? erro), { campo: "acao" }); }
      return { ...resumo(await b.alterar(tx, c, TIPO.ESCALA_GESTAO, e, patch, EVENTO_HISTORICO.CORRECAO, texto)), linhas: linhasDe(patch.grade ?? e.grade) };
    });
  }

  async function aprovarEscalaGestao(ctx, { escalaId, justificativa = "Aprovada pela gestão" }) {
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const e = await rascunhoOuFalhar(tx, c, escalaId);
      if (!Object.keys(e.grade ?? {}).length) falhar(CODIGO.OPERACAO_INVALIDA, "A escala está vazia: não há o que aprovar.", { motivo: "ESCALA_VAZIA" });
      const vv = await contextoDeValidacao(tx, c, e.competencia); const val = validarEscala(e.grade, e.competencia, { vigencias: vv.vigencias, ausencias: vv.ausencias });
      if (val.erros.length) falhar(CODIGO.OPERACAO_INVALIDA, `A escala tem ${val.erros.length} conflito(s) que impedem a aprovação (ex.: ${val.erros[0].mensagem})`, { motivo: "ESCALA_COM_CONFLITOS", erros: val.erros.slice(0, 20) });
      const just = exigirTexto(justificativa, "justificativa", { max: 500 });
      for (const a of (await daCompetencia(tx, c, e.competencia)).filter((x) => x.estado === ESTADO_ESCALA.APROVADA)) await b.alterar(tx, c, TIPO.ESCALA_GESTAO, a, { estado: ESTADO_ESCALA.SUBSTITUIDA }, EVENTO_HISTORICO.SUBSTITUICAO, `Substituída pela v${e.numero}`);
      return resumo(await b.alterar(tx, c, TIPO.ESCALA_GESTAO, e, { estado: ESTADO_ESCALA.APROVADA }, EVENTO_HISTORICO.MUDANCA_ESTADO, just));
    });
  }

  /** Quem está escalado, presente, em serviço, atrasado ou com marcação faltante no dia (escala APROVADA; sem ela, a do AvanteOne, sinalizada). Mostra a última sincronização do ponto. */
  async function consultarOperacaoDoDia(ctx, { dia, agora, regras = {} }) {
    return ler(ctx, async (c, tx) => {
      if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(String(dia ?? ""))) falhar(CODIGO.ENTRADA_INVALIDA, "Dia no formato AAAA-MM-DD.", { campo: "dia" });
      const soma = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
      const ontem = soma(dia, -1); const amanha = soma(dia, 1);
      const cp = dia.slice(0, 7);
      const [cols, lots, escalasP, conexoes] = await Promise.all([lista(tx, c, TIPO.COLABORADOR), lista(tx, c, TIPO.LOTACAO_COLABORADOR), lista(tx, c, TIPO.ESCALA_PONTO), lista(tx, c, TIPO.CONEXAO_PONTO)]);
      const aprovadas = new Map();
      for (const k of new Set([cp, ontem.slice(0, 7)])) aprovadas.set(k, (await daCompetencia(tx, c, k)).find((x) => x.estado === ESTADO_ESCALA.APROVADA) ?? null);
      const aprovada = aprovadas.get(cp);
      const ativos = cols.filter((x) => x.situacao === "ATIVO" && presencaNaUnidade(lots.filter((l) => l.colaboradorId === x.id), c.unidadeId, cp).aparece);
      const escalaDe = (colId, d) => {
        const doG = aprovadas.get(d.slice(0, 7))?.grade?.[colId]?.[d] ?? null; if (doG) return { escala: doG, fonte: "GESTAO" };
        const doP = escalasP.find((e) => e.colaboradorId === colId && e.data === d); const pd = doP ? diaDoPonto(doP) : null;
        if (pd?.tipo === "work" && pd.entrada) return { escala: { tipo: "TRABALHO", entrada: pd.entrada, saida: pd.saida, saidaIntervalo: pd.saidaIntervalo ?? undefined, retornoIntervalo: pd.retornoIntervalo ?? undefined }, fonte: "AVANTEONE" };
        return pd?.tipo === "day_off" ? { escala: { tipo: "FOLGA" }, fonte: "AVANTEONE" } : { escala: null, fonte: null };
      };
      const pessoas = [];
      for (const col of ativos) {
        const hoje = escalaDe(col.id, dia); const ant = escalaDe(col.id, ontem);
        const marcas = (await lista(tx, c, TIPO.MARCACAO_PONTO, { colaboradorId: col.id })).filter((m) => m.situacao !== "DESCARTADA" && [ontem, dia, amanha].includes(localDe(m.momento).data)).map((m) => m.momento);
        pessoas.push({ id: col.id, nome: col.nome, escala: hoje.escala, escalaFonte: hoje.fonte, escalaAnterior: ant.escala, marcacoes: marcas });
      }
      const ems = conexoes.flatMap((x) => [x.ultimaConsulta?.em, ...Object.values(x.ultimaSincronizacaoCompleta ?? {}).map((v) => v?.em)]).filter(Boolean).sort();
      return {
        ...situacaoDoDia({ dia, agora: agora ?? new Date().toISOString(), pessoas, regras }), escalaAprovadaId: aprovada?.id ?? null,
        ultimaSincronizacao: { conexoes: conexoes.length, ultimaConsultaEm: ems.at(-1) ?? null, porRecurso: Object.assign({}, ...conexoes.map((x) => x.ultimaSincronizacaoCompleta ?? {})) },
        aviso: aprovada ? null : "Sem escala aprovada pela gestão neste mês: quando existe, usa-se a escala recebida do AvanteOne (sinalizada em cada pessoa).",
      };
    });
  }

  async function consultarEscalasGestao(ctx, { competencia, escalaId = null }) {
    return ler(ctx, async (c, tx) => {
      const cp = comp(competencia);
      const todas = await daCompetencia(tx, c, cp);
      const aprovada = todas.find((x) => x.estado === ESTADO_ESCALA.APROVADA) ?? null;
      const rascunhos = todas.filter((x) => x.estado === ESTADO_ESCALA.RASCUNHO);
      const alvo = (escalaId ? todas.find((x) => x.id === escalaId) : null) ?? rascunhos.at(-1) ?? aprovada ?? todas.at(-1) ?? null;
      const doPonto = (await lista(tx, c, TIPO.ESCALA_PONTO)).filter((e) => String(e.data).startsWith(cp));
      const ponto = {};
      for (const e of doPonto) if (e.colaboradorId) (ponto[e.colaboradorId] ??= {})[e.data] = diaDoPonto(e);
      const grade = alvo?.grade ?? {};
      return {
        competencia: cp, dias: diasDaCompetencia(cp), versoes: todas.map(resumo), aprovadaId: aprovada?.id ?? null, atual: alvo ? { ...resumo(alvo), linhas: linhasDe(grade) } : null,
        cobertura: coberturaPorDia(grade, cp), resumoPessoas: resumoPorPessoa(grade, cp),
        comparacaoComPonto: alvo ? compararComPonto(grade, ponto, cp).total : null, temEscalaDoPonto: doPonto.length > 0,
        aviso: "A escala aprovada pela gestão é a referência operacional. A escala do AvanteOne é só comparação; dia sem registro é SEM ESCALA (nada é inferido).",
      };
    });
  }

  async function compararEscalaGestao(ctx, { escalaId }) {
    return ler(ctx, async (c, tx) => {
      const e = await b.obterOuFalhar(tx, c, TIPO.ESCALA_GESTAO, exigirUuid(escalaId, "escalaId"), "Escala");
      const doPonto = (await lista(tx, c, TIPO.ESCALA_PONTO)).filter((x) => String(x.data).startsWith(e.competencia));
      const ponto = {};
      for (const x of doPonto) if (x.colaboradorId) (ponto[x.colaboradorId] ??= {})[x.data] = diaDoPonto(x);
      return { escalaId: e.id, competencia: e.competencia, ...compararComPonto(e.grade, ponto, e.competencia) };
    });
  }

  async function criarEscalaGestao(ctx, { competencia, nome = null, grade = {}, chave = null }) {
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => resumo(await nova(tx, c, { competencia: comp(competencia), nome, grade, origem: ORIGEM_ESCALA.EDITOR, chave })));
  }

  /** Importa a escala do ponto (AvanteOne) da competência como RASCUNHO da gestão (origem registrada). Dia sem escala continua sem escala. */
  async function importarEscalaDoPonto(ctx, { competencia, nome = null }) {
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const cp = comp(competencia);
      const doPonto = (await lista(tx, c, TIPO.ESCALA_PONTO)).filter((e) => String(e.data).startsWith(cp) && e.colaboradorId);
      if (!doPonto.length) falhar(CODIGO.OPERACAO_INVALIDA, "Não há escala do ponto recebida para esta competência.", { motivo: "SEM_ESCALA_DO_PONTO" });
      const grade = {};
      for (const e of doPonto) {
        const d = diaDoPonto(e);
        if (d.tipo === "work" && d.entrada && d.saida) (grade[e.colaboradorId] ??= {})[e.data] = { tipo: "TRABALHO", entrada: d.entrada, saida: d.saida, ...(d.saidaIntervalo && d.retornoIntervalo ? { saidaIntervalo: d.saidaIntervalo, retornoIntervalo: d.retornoIntervalo } : {}) };
        else if (d.tipo === "day_off") (grade[e.colaboradorId] ??= {})[e.data] = { tipo: "FOLGA" };
      }
      return resumo(await nova(tx, c, { competencia: cp, nome: nome ?? `Importada do ponto (${cp})`, grade, origem: ORIGEM_ESCALA.IMPORTACAO }));
    });
  }

  async function duplicarEscalaGestao(ctx, { escalaId, competenciaDestino, nome = null }) {
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const o = await b.obterOuFalhar(tx, c, TIPO.ESCALA_GESTAO, exigirUuid(escalaId, "escalaId"), "Escala");
      const destino = comp(competenciaDestino);
      const grade = destino === o.competencia ? structuredClone(o.grade) : duplicarGrade(o.grade, { de: o.competencia, para: destino });
      return resumo(await nova(tx, c, { competencia: destino, nome: nome ?? `Cópia de ${o.nome}`, grade, origem: ORIGEM_ESCALA.DUPLICACAO }));
    });
  }

  /** Edição do rascunho: { tipo: MODELO|MASSA|TROCA|LIMPAR_PESSOA|NOME, ... }. Devolve o rascunho atualizado. */
  async function editarEscalaGestao(ctx, { escalaId, acao }) {
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const e = await rascunhoOuFalhar(tx, c, escalaId);
      let grade = structuredClone(e.grade ?? {}); const patch = {}; let texto;
      try {
        if (acao?.tipo === "MODELO") {
          const dias = gerarModelo({ ...acao.modelo, competencia: e.competencia });
          for (const col of acao.colaboradores ?? []) { const ant = grade[col] ?? {}; grade[col] = { ...ant, ...structuredClone(dias) }; }
          texto = `Modelo ${acao.modelo?.modelo} aplicado a ${(acao.colaboradores ?? []).length} pessoa(s)`;
        } else if (acao?.tipo === "MASSA") { grade = aplicarEmMassa(grade, { colaboradores: acao.colaboradores ?? [], datas: acao.datas ?? [], dia: acao.dia ?? null }); texto = "Edição em massa"; }
        else if (acao?.tipo === "TROCA") { grade = trocarPlantao(grade, { a: acao.a, b: acao.b, dataA: acao.dataA, dataB: acao.dataB ?? null, motivo: acao.motivo ?? null }); texto = "Troca de plantão"; }
        else if (acao?.tipo === "LIMPAR_PESSOA") { for (const col of acao.colaboradores ?? []) delete grade[col]; texto = "Escala da pessoa removida do rascunho"; }
        else if (acao?.tipo === "NOME") { patch.nome = exigirTexto(acao.nome, "nome", { max: 120 }); texto = "Nome alterado"; }
        else falhar(CODIGO.ENTRADA_INVALIDA, "Ação de edição inválida.", { campo: "acao" });
        if (acao.tipo !== "NOME") patch.grade = validarGrade(grade, e.competencia);
      } catch (erro) { if (erro?.codigo) throw erro; falhar(CODIGO.ENTRADA_INVALIDA, String(erro.message ?? erro), { campo: "acao" }); }
      return { ...resumo(await b.alterar(tx, c, TIPO.ESCALA_GESTAO, e, patch, EVENTO_HISTORICO.CORRECAO, texto)), linhas: linhasDe(patch.grade ?? e.grade) };
    });
  }

  async function aprovarEscalaGestao(ctx, { escalaId, justificativa = "Aprovada pela gestão" }) {
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const e = await rascunhoOuFalhar(tx, c, escalaId);
      if (!Object.keys(e.grade ?? {}).length) falhar(CODIGO.OPERACAO_INVALIDA, "A escala está vazia: não há o que aprovar.", { motivo: "ESCALA_VAZIA" });
      const vv = await contextoDeValidacao(tx, c, e.competencia); const val = validarEscala(e.grade, e.competencia, { vigencias: vv.vigencias, ausencias: vv.ausencias });
      if (val.erros.length) falhar(CODIGO.OPERACAO_INVALIDA, `A escala tem ${val.erros.length} conflito(s) que impedem a aprovação (ex.: ${val.erros[0].mensagem})`, { motivo: "ESCALA_COM_CONFLITOS", erros: val.erros.slice(0, 20) });
      const just = exigirTexto(justificativa, "justificativa", { max: 500 });
      for (const a of (await daCompetencia(tx, c, e.competencia)).filter((x) => x.estado === ESTADO_ESCALA.APROVADA)) await b.alterar(tx, c, TIPO.ESCALA_GESTAO, a, { estado: ESTADO_ESCALA.SUBSTITUIDA }, EVENTO_HISTORICO.SUBSTITUICAO, `Substituída pela v${e.numero}`);
      return resumo(await b.alterar(tx, c, TIPO.ESCALA_GESTAO, e, { estado: ESTADO_ESCALA.APROVADA }, EVENTO_HISTORICO.MUDANCA_ESTADO, just));
    });
  }

  const contextoDeValidacao = async (tx, c, cp) => {
    const [cols, lots, evs] = await Promise.all([lista(tx, c, TIPO.COLABORADOR), lista(tx, c, TIPO.LOTACAO_COLABORADOR), lista(tx, c, TIPO.EVENTO_COLABORADOR)]);
    const ativos = cols.filter((x) => (x.situacao === "ATIVO" || (x.desligamento ?? "") >= `${cp}-01`) && presencaNaUnidade(lots.filter((l) => l.colaboradorId === x.id), c.unidadeId, cp).aparece);
    return { ativos, vigencias: Object.fromEntries(cols.map((x) => [x.id, { admissao: x.admissao ?? null, desligamento: x.desligamento ?? null }])), ausencias: evs.filter((e) => ["FERIAS", "AFASTAMENTO", "ATESTADO"].includes(e.tipo) && e.inicio).map((e) => ({ colaboradorId: e.colaboradorId, inicio: e.inicio, fim: e.fim ?? e.inicio, tipo: e.tipo === "FERIAS" ? "FERIAS" : "AFASTAMENTO" })) };
  };
  /** Validação da escala (conflitos, vigências, noturnas, cobertura). Somente leitura. */
  async function validarEscalaGestao(ctx, { escalaId, coberturaMinima = 1 }) {
    return ler(ctx, async (c, tx) => {
      const e = await b.obterOuFalhar(tx, c, TIPO.ESCALA_GESTAO, exigirUuid(escalaId, "escalaId"), "Escala");
      const v = await contextoDeValidacao(tx, c, e.competencia);
      return { escalaId: e.id, competencia: e.competencia, ...validarEscala(e.grade, e.competencia, { vigencias: v.vigencias, ausencias: v.ausencias, coberturaMinima: Math.max(0, Math.min(50, Number(coberturaMinima) || 1)), ativos: v.ativos.map((x) => x.id) }) };
    });
  }
  const lerPlanilha = async (c, tx, { competencia, abas, mapeamentos }) => {
    const cp = comp(competencia); const v = await contextoDeValidacao(tx, c, cp);
    const lido = lerPlanilhaDeEscala({ abas, competencia: cp, colaboradores: v.ativos.map((x) => ({ id: x.id, nome: x.nome })), mapeamentos: mapeamentos ?? {} });
    const val = validarEscala(lido.grade, cp, { vigencias: v.vigencias, ausencias: v.ausencias, ativos: v.ativos.map((x) => x.id) });
    const nomes = new Map(v.ativos.map((x) => [x.id, x.nome]));
    return { cp, lido, val, nomes, v };
  };
  /** Prévia da planilha da gestão (.xlsx/.csv): nada é gravado. Mostra o que foi entendido, erros e avisos por linha. */
  async function previaPlanilhaDeEscala(ctx, { competencia, abas, mapeamentos = {} }) {
    return ler(ctx, async (c, tx) => {
      const { cp, lido, val, nomes } = await lerPlanilha(c, tx, { competencia, abas, mapeamentos });
      const erros = [...lido.erros, ...val.erros];
      return { competencia: cp, linhasLidas: lido.linhasLidas, pessoas: lido.pessoas, dias: lido.dias, erros, avisos: [...lido.avisos, ...val.avisos].slice(0, 200), sugestoes: lido.sugestoes, podeImportar: erros.length === 0 && lido.pessoas > 0,
        resumoPessoas: resumoPorPessoa(lido.grade, cp).map((r) => ({ ...r, nome: nomes.get(r.colaboradorId) ?? null })), cobertura: coberturaPorDia(lido.grade, cp), aviso: "A escala importada entra como RASCUNHO; só vale como referência depois de aprovada." };
    });
  }
  /** Importa a planilha como RASCUNHO (origem IMPORTACAO). Com erros, nada é criado. */
  async function importarPlanilhaDeEscala(ctx, { competencia, abas, mapeamentos = {}, nome = null }) {
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const { cp, lido, val } = await lerPlanilha(c, tx, { competencia, abas, mapeamentos });
      const erros = [...lido.erros, ...val.erros];
      if (erros.length || !lido.pessoas) falhar(CODIGO.OPERACAO_INVALIDA, erros.length ? `A planilha tem ${erros.length} erro(s): corrija e envie de novo (nada foi criado).` : "A planilha não trouxe nenhuma escala.", { motivo: "PLANILHA_COM_ERROS", erros: erros.slice(0, 30) });
      return { ...resumo(await nova(tx, c, { competencia: cp, nome: nome ?? `Planilha da gestão (${cp})`, grade: lido.grade, origem: ORIGEM_ESCALA.IMPORTACAO })), avisos: val.avisos.length };
    });
  }

  return { validarEscalaGestao, previaPlanilhaDeEscala, importarPlanilhaDeEscala, consultarEscalasGestao, consultarOperacaoDoDia, compararEscalaGestao, criarEscalaGestao, importarEscalaDoPonto, duplicarEscalaGestao, editarEscalaGestao, aprovarEscalaGestao };
}
