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
  ESTADO_ESCALA, ORIGEM_ESCALA, aplicarEmMassa, localDe, situacaoDoDia, compararComPonto, coberturaPorDia, diasDaCompetencia, duplicarGrade, gerarModelo, resumoPorPessoa, trocarPlantao, validarGrade,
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
      const just = exigirTexto(justificativa, "justificativa", { max: 500 });
      for (const a of (await daCompetencia(tx, c, e.competencia)).filter((x) => x.estado === ESTADO_ESCALA.APROVADA)) await b.alterar(tx, c, TIPO.ESCALA_GESTAO, a, { estado: ESTADO_ESCALA.SUBSTITUIDA }, EVENTO_HISTORICO.SUBSTITUICAO, `Substituída pela v${e.numero}`);
      return resumo(await b.alterar(tx, c, TIPO.ESCALA_GESTAO, e, { estado: ESTADO_ESCALA.APROVADA }, EVENTO_HISTORICO.MUDANCA_ESTADO, just));
    });
  }

  /** Quem está escalado, presente, em serviço, atrasado ou sem marcação no dia (escala APROVADA; sem ela, a do AvanteOne, sinalizada). */
  async function consultarOperacaoDoDia(ctx, { dia, agora }) {
    return ler(ctx, async (c, tx) => {
      if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(String(dia ?? ""))) falhar(CODIGO.ENTRADA_INVALIDA, "Dia no formato AAAA-MM-DD.", { campo: "dia" });
      const cp = dia.slice(0, 7);
      const [cols, lots, escalasG, escalasP] = await Promise.all([lista(tx, c, TIPO.COLABORADOR), lista(tx, c, TIPO.LOTACAO_COLABORADOR), daCompetencia(tx, c, cp), lista(tx, c, TIPO.ESCALA_PONTO)]);
      const aprovada = escalasG.find((x) => x.estado === ESTADO_ESCALA.APROVADA) ?? null;
      const ativos = cols.filter((x) => x.situacao === "ATIVO" && presencaNaUnidade(lots.filter((l) => l.colaboradorId === x.id), c.unidadeId, cp).aparece);
      const pessoas = [];
      for (const col of ativos) {
        const doG = aprovada?.grade?.[col.id]?.[dia] ?? null;
        const doP = doG ? null : escalasP.find((e) => e.colaboradorId === col.id && e.data === dia);
        const pontoDia = doP ? diaDoPonto(doP) : null;
        const escala = doG ?? (pontoDia?.tipo === "work" && pontoDia.entrada ? { tipo: "TRABALHO", entrada: pontoDia.entrada, saida: pontoDia.saida, saidaIntervalo: pontoDia.saidaIntervalo ?? undefined, retornoIntervalo: pontoDia.retornoIntervalo ?? undefined } : pontoDia?.tipo === "day_off" ? { tipo: "FOLGA" } : null);
        const marcas = (await lista(tx, c, TIPO.MARCACAO_PONTO, { colaboradorId: col.id })).filter((m) => m.situacao !== "DESCARTADA" && [localDe(m.momento).data].includes(dia)).map((m) => m.momento);
        pessoas.push({ id: col.id, nome: col.nome, escala, escalaFonte: doG ? "GESTAO" : escala ? "AVANTEONE" : null, marcacoes: marcas });
      }
      return { ...situacaoDoDia({ dia, agora: agora ?? new Date().toISOString(), pessoas }), escalaAprovadaId: aprovada?.id ?? null, aviso: aprovada ? null : "Sem escala aprovada pela gestão neste mês: quando existe, usa-se a escala recebida do AvanteOne (sinalizada em cada pessoa)." };
    });
  }

  return { consultarEscalasGestao, consultarOperacaoDoDia, compararEscalaGestao, criarEscalaGestao, importarEscalaDoPonto, duplicarEscalaGestao, editarEscalaGestao, aprovarEscalaGestao };
}
