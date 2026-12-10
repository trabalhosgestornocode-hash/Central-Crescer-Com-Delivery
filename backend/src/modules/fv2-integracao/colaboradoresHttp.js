// Financeiro 3.0 (0040) — COLABORADORES: consultas e ações HTTP. Unidade (empresa empregadora) = a da SESSÃO, como sempre.
// Desligado sem FV2_COLABORADORES=1: consultas respondem `desligado` e ações recusam (nenhuma consulta às tabelas da 0040).
// Nenhuma ação aqui paga ou baixa conta. Fase 3 (0041): a contabilização da folha APROVADA (contas a pagar reais) só existe com
// FV2_COLABORADORES_CONTABILIZACAO=1; provisão, tabela gerencial, perfil, fechamento e painel só com FV2_COLABORADORES_PROVISAO=1.
import { createHash } from "node:crypto";
import { CODIGO, ErroFinanceiro } from "../financeiro-v2/index.js";
import { ambienteDoPonto, colaboradoresLigados, conectorDoAmbiente, contabilizacaoLigada, provisaoLigada } from "./chaveColaboradores.js";
import { clienteDaConexao, lerAmbientesAvanteOne, umaPorConexao } from "./pontoAvanteOne.js";
import { gerarArquivoDoFechamento } from "./exportadorEventos.js";
import { arquivoDaConferencia } from "./exportadorConferenciaSalarial.js";
import { totaisDaConferencia } from "../financeiro-v2/dominio/conferenciaSalarial.js";
import { resumoDaResolucao } from "../financeiro-v2/dominio/resolucaoPendencias.js";
import { arquivoDoBase64 } from "./arquivoBase64.js";
import { abasDaPlanilha, paginasDoPdf } from "./leitorDocumentosFolha.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NENHUM = "00000000-0000-4000-8000-000000000000";
const id = (v) => (typeof v === "string" && UUID.test(v) ? v.toLowerCase() : NENHUM);
const centavos = (v) => { if (Number.isInteger(v)) return v; const t = String(v ?? "").trim().replace(/\./g, ""); const m = /^(\d{1,9})(?:,(\d{1,2}))?$/.exec(t); return m ? Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0")) : t; };
/** Horário local (UTC-3, o fuso das unidades) informado como dia + HH:MM; "diaSeguinte" para saída depois da meia-noite. Valida o formato: nada inventado. */
const momentoLocal = (dia, horario, diaSeguinte) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dia)) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(horario))) throw new ErroFinanceiro(CODIGO.ENTRADA_INVALIDA, "Informe o dia (AAAA-MM-DD) e o horário (HH:MM).", { campo: "horario" });
  const d = diaSeguinte === true || diaSeguinte === "true" || diaSeguinte === "on" ? new Date(Date.parse(`${dia}T00:00:00Z`) + 86400000).toISOString().slice(0, 10) : dia;
  return `${d}T${horario}:00-03:00`;
};
const opc = (v) => (v === undefined || v === null || String(v).trim() === "" ? undefined : v);
/** Itens digitados/colados na tela: "id;RUBRICA;NATUREZA;valor" por linha (valor em reais com vírgula). */
export const itensDoTexto = (t) => String(t ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => { const [colaboradorId, rubrica, natureza, v] = l.split(";").map((x) => x.trim()); return { colaboradorId, rubrica, natureza, valorCentavos: v }; });
const DESLIGADO = Object.freeze({ desligado: true, motivo: "Módulo Colaboradores ainda não ativo neste ambiente (migração 0040 pendente)." });
const exigirLigado = () => { if (!colaboradoresLigados()) throw new ErroFinanceiro(CODIGO.OPERACAO_INVALIDA, DESLIGADO.motivo, { motivo: "COLABORADORES_DESLIGADO" }); };
const comp = (p) => String(p.competencia ?? "");
/** Período de VR/VT vindo da consulta ou do corpo (a validação final é do domínio). */
const periodoDaConsulta = (p) => ({ tipo: String(p.tipo ?? "MENSAL"), ...(opc(p.referencia) ? { referencia: String(p.referencia) } : {}), ...(opc(p.quinzena) ? { quinzena: Number(p.quinzena) } : {}), ...(opc(p.inicio) ? { inicio: String(p.inicio) } : {}), ...(opc(p.fim) ? { fim: String(p.fim) } : {}) });
/** Mapeamentos nome-da-planilha → colaborador (ids opacos já traduzidos pela camada HTTP). */
const mapeamentosDe = (m) => Object.fromEntries(Object.entries(m && typeof m === "object" ? m : {}).slice(0, 200).map(([k, v]) => [String(k).slice(0, 120), id(v)]));
/** Ajustes de elegibilidade (JSON em texto na consulta, lista no corpo): só campos conhecidos, no máximo 500. */
const ajustesDe = (v) => { let l = v; if (typeof v === "string") { try { l = JSON.parse(v); } catch { l = []; } } return (Array.isArray(l) ? l : []).slice(0, 500).map((a) => ({ colaboradorId: id(a.colaboradorId), data: String(a.data ?? "").slice(0, 10), tipo: ["VR", "VT", "AMBOS"].includes(a.tipo) ? a.tipo : "AMBOS", elegivel: a.elegivel === true || a.elegivel === "true", motivo: String(a.motivo ?? "").slice(0, 200) })); };
const se = (fn) => (n, c, p, extra) => (colaboradoresLigados() ? fn(n, c, p, extra) : DESLIGADO);
const PROVISAO_DESLIGADA = Object.freeze({ desligado: true, motivo: "Gestão salarial (provisão, perfil, fechamento e painel) ainda não ativa neste ambiente (migração 0041 pendente)." });
const comProvisao = (fn) => (n, c, p, extra) => (provisaoLigada() ? fn(n, c, p, extra) : colaboradoresLigados() ? PROVISAO_DESLIGADA : DESLIGADO);
const exigirProvisao = () => { exigirLigado(); if (!provisaoLigada()) throw new ErroFinanceiro(CODIGO.OPERACAO_INVALIDA, PROVISAO_DESLIGADA.motivo, { motivo: "PROVISAO_DESLIGADA" }); };
const exigirContabilizacao = () => { exigirLigado(); if (!contabilizacaoLigada()) throw new ErroFinanceiro(CODIGO.OPERACAO_INVALIDA, "Gerar contas a pagar a partir da folha está desligado neste ambiente (chave própria da contabilização).", { motivo: "CONTABILIZACAO_DESLIGADA" }); };
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Recorte do relatório para a contabilidade: por unidade de lotação, por CNPJ empregador, consolidado ou de UM colaborador. */
const escopoDoFechamento = (p) => {
  const escopo = ["CNPJ", "CONSOLIDADO", "COLABORADOR"].includes(p.escopo) ? p.escopo : "UNIDADE";
  return { escopo, ...(escopo === "UNIDADE" && opc(p.lotacao) ? { lotacao: id(p.lotacao) } : {}), ...(escopo === "CNPJ" && opc(p.cnpj) ? { cnpj: String(p.cnpj).replace(/\D/g, "").slice(0, 14) } : {}), ...(escopo === "COLABORADOR" ? { colaboradorId: id(p.colaborador) } : {}) };
};
const inteiro = (v) => (Number.isInteger(v) ? v : /^\d{1,9}$/.test(String(v ?? "").trim()) ? Number(String(v).trim()) : v);
/** "hh:mm" (ou segundos inteiros) → segundos. */
const segundosDe = (v) => { if (Number.isInteger(v)) return v; const m = /^(\d{1,3}):([0-5]\d)$/.exec(String(v ?? "").trim()); return m ? (Number(m[1]) * 60 + Number(m[2])) * 60 : v; };
/** Faturamento bruto da competência (apuração da unidade) para o % de pessoal; falha ou ausência ⇒ null (o painel mostra pendente). */
const faturamentoDa = async (n, c, competencia) => (typeof n.apurarCompetencia === "function" ? n.apurarCompetencia(c, { competencia }).then((ap) => ap?.indicadores?.FATURAMENTO_BRUTO_PROPRIO?.valorCentavos ?? null).catch(() => null) : null);

/**
 * 09/12 (0044) — LEITURA POR LOTAÇÃO ENTRE ORGANIZAÇÕES. Quem tem o Financeiro desta unidade vê quem TRABALHA nela mesmo cadastrado
 * (empregado) em outra empresa do grupo. Para cada unidade de origem (índice do banco) abre uma sessão curta SÓ DE LEITURA — o banco
 * confere o Financeiro (ver) da MESMA pessoa nas duas — e roda a consulta no núcleo da origem com a trava de lotação nesta unidade.
 * Origem sem acesso para a pessoa = ignorada e contada (nunca exposta). Nada é copiado nem movido entre empresas.
 */
const chaveLeitura = (c, o) => `leitura-lotacao:${c.unidadeId}:${o.unidadeId}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`;
async function naOrigem(n, c, extra, fazer) {
  const { origens } = await n.consultarOrigensDeLotacao(c);
  const saida = []; let semAcesso = 0;
  for (const o of origens) {
    try {
      const v = await extra.lerDeOutraUnidade({ organizacaoId: o.organizacaoId, unidadeId: o.unidadeId, chave: chaveLeitura(c, o), finalidade: "LEITURA_LOTACAO" });
      saida.push({ origem: o, ...(await v.executar(() => fazer(v.nucleo, v.ctx, o))) });
    } catch (e) { if (e instanceof ErroFinanceiro || e?.codigo || e?.motivoGateway || e?.statusGateway) semAcesso += 1; else throw e; }
  }
  return { origens: saida, semAcesso };
}
/** Executa UMA consulta de pessoa (perfil, ponto, jornada) na origem indicada, com a trava de lotação nesta unidade. */
async function pessoaNaOrigem(n, c, extra, origemUnidadeId, fazer) {
  const { origens } = await n.consultarOrigensDeLotacao(c);
  const o = origens.find((x) => String(x.unidadeId).toLowerCase() === String(origemUnidadeId).toLowerCase());
  if (!o) throw new ErroFinanceiro(CODIGO.NAO_ENCONTRADO, "Colaborador não encontrado.", { tipo: "COLABORADOR" });
  const v = await extra.lerDeOutraUnidade({ organizacaoId: o.organizacaoId, unidadeId: o.unidadeId, chave: chaveLeitura(c, o), finalidade: "LEITURA_LOTACAO" });
  return v.executar(() => fazer(v.nucleo, v.ctx));
}
/**
 * Pessoas com LOTAÇÃO OPERACIONAL nesta unidade cujo cadastro está em outra unidade/empresa (ex.: AF lotada na Subway Saci). Lidas em sessão de
 * leitura por lotação (só leitura; a origem devolve apenas quem tem lotação aqui, com as vigências DESTA unidade). Sem acesso à origem → vazio.
 */
async function pessoasLotadasAqui(n, c, extra, competencia) {
  if (!extra?.lerDeOutraUnidade) return [];
  const r = await naOrigem(n, c, extra, (nO, cO) => nO.consultarColaboradores(cO, { competencia, unidadeLotacaoId: c.unidadeId }));
  const gente = r.origens.flatMap((o) => (o.colaboradores ?? []))  // a origem, em leitura por lotação, já devolve SÓ quem tem lotação nesta unidade
    .map((x) => ({ id: x.id, nome: x.nome, situacao: x.situacao, admissao: x.admissao ?? null, desligamento: x.desligamento ?? null, vigenciasDeLotacao: x.vigenciasDeLotacao ?? [] }));
  if (!gente.length) return gente;
  // VR/VT que a pessoa já recebeu na unidade de origem (mesmo dia não se concede duas vezes). Só leitura; o valor em si não é usado aqui.
  const bens = await naOrigem(n, c, extra, (nO, cO) => nO.consultarBeneficios(cO, { competencia, unidadeLotacaoId: c.unidadeId })).catch(() => ({ origens: [] }));
  const por = new Map(); for (const o of bens.origens) for (const bn of o.beneficios ?? []) { const l = por.get(bn.colaboradorId) ?? []; l.push({ tipo: bn.tipo, situacao: bn.situacao, origem: bn.origem, competencia: bn.competencia, dias: bn.dias }); por.set(bn.colaboradorId, l); }
  return gente.map((x) => ({ ...x, beneficiosOrigem: por.get(x.id) ?? [] }));
}
/** Lotados aqui (cadastro em outra unidade) + as marcações de ontem/hoje/amanhã lidas na origem (só leitura), para "Hoje na operação". */
async function lotadosComMarcacoes(n, c, extra, dia) {
  const pessoas = await pessoasLotadasAqui(n, c, extra, dia.slice(0, 7)); if (!pessoas.length) return [];
  const comps = [...new Set([-1, 0, 1].map((k) => new Date(Date.parse(`${dia}T00:00:00Z`) + k * 86400000).toISOString().slice(0, 7)))];
  const r = await naOrigem(n, c, extra, async (nO, cO) => { const saida = {}; for (const x of pessoas) for (const cp of comps) { try { const q = await nO.consultarPonto(cO, { competencia: cp, colaboradorId: x.id }); (saida[x.id] ??= []).push(...q.marcacoesBrutas.filter((m) => m.situacao !== "DESCARTADA").map((m) => m.momento)); } catch (e) { if (!(e instanceof ErroFinanceiro)) throw e; } } return { marcas: saida }; });
  const marcas = Object.assign({}, ...r.origens.map((o) => o.marcas));
  return pessoas.map((x) => ({ ...x, marcacoes: marcas[x.id] ?? [] }));
}
/** Grade da escala APROVADA desta unidade, para o motor de quem trabalha aqui com cadastro em outra unidade (a escala da origem nunca vale). */
const gradesAqui = async (n, c, competencia) => (await n.gradeAprovadaDaCompetencia(c, { competencia })).grade;
/**
 * ESCALA DA UNIDADE DE LOTAÇÃO para o processamento da EMPREGADORA (conferência, ponto, consolidado/fechamento): para cada unidade onde pessoas CADASTRADAS aqui estão
 * lotadas, lê a escala aprovada DELA com a autorização da própria pessoa nas duas unidades (acesso na plataforma, liberação, concessão e 2º fator recente — a mesma
 * da operação entre empresas), devolvendo SÓ as linhas das pessoas desta empregadora. Nada é gravado nem copiado; sem autorização ali, a unidade fica de fora e o motor
 * marca "escala da lotação indisponível" (a escala da empregadora nunca a substitui). Nenhuma permissão de leitura por lotação é ampliada (0044 intacta).
 */
async function gradesDeLotacaoDe(n, c, extra, competencia) {
  const autorizar = extra?.lerDeOutraUnidade ?? extra?.vinculada; const empresaDe = extra?.empresaDaUnidade;
  if (typeof autorizar !== "function" || typeof empresaDe !== "function") return null;
  const { destinos } = await n.consultarDestinosDeLotacao(c, { competencia });
  if (!destinos.length) return null;
  const saida = {};
  for (const d of destinos) {
    try {
      const organizacaoId = await empresaDe(d.unidadeLotacaoId);
      if (!organizacaoId) continue;
      const v = await autorizar({ organizacaoId, unidadeId: d.unidadeLotacaoId, chave: `escala-lotacao:${c.unidadeId}:${d.unidadeLotacaoId}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`, finalidade: "INTERCOMPANY" });
      const { grade } = await v.executar(() => v.nucleo.gradeAprovadaDaCompetencia(v.ctx, { competencia }));
      const meus = new Set(d.colaboradorIds.map((x) => String(x).toLowerCase()));
      saida[d.unidadeLotacaoId] = Object.fromEntries(Object.entries(grade ?? {}).filter(([id]) => meus.has(String(id).toLowerCase())));
    } catch (e) { if (!(e instanceof ErroFinanceiro || e?.codigo || e?.motivoGateway || e?.statusGateway)) throw e; }
  }
  return saida;
}
const competenciaDaEscala = async (n, c, escalaId) => (await n.competenciaDaEscalaGestao(c, { escalaId })).competencia;
const ORIGEM = (p) => (opc(p.origem) ? String(p.origem).toLowerCase() : null);


/**
 * CONFERÊNCIA SALARIAL (só leitura): a própria unidade + quem trabalha aqui e é empregado de outra empresa do grupo (leitura por lotação),
 * sem duplicar a pessoa. Nada é gravado, pago, baixado ou contabilizado.
 */
async function conferenciaCompleta(n, c, p, extra) {
  const opcoes = { competencia: comp(p), ...(opc(p.cenarios) ? { cenarios: String(p.cenarios).split(",").map((x) => x.trim()).slice(0, 8) } : {}), ...(opc(p.pacote) ? { pacote: String(p.pacote).slice(0, 40) } : {}) };
  const gradesDeLotacao = await gradesDeLotacaoDe(n, c, extra, opcoes.competencia);
  const propria = await n.consultarConferenciaSalarial(c, { ...opcoes, gradesDeLotacao });
  const grades = extra?.lerDeOutraUnidade ? await gradesAqui(n, c, opcoes.competencia) : null;
  const outras = extra?.lerDeOutraUnidade ? await naOrigem(n, c, extra, (nO, cO) => nO.consultarConferenciaSalarial(cO, { ...opcoes, unidadeLotacaoId: c.unidadeId, grades })) : { origens: [], semAcesso: 0 };
  const vistos = new Set(propria.linhas.map((l) => l.colaboradorId)); const linhas = [...propria.linhas];
  for (const o of outras.origens) for (const l of o.linhas ?? []) { if (vistos.has(l.colaboradorId)) continue; vistos.add(l.colaboradorId); linhas.push({ ...l, origemUnidadeId: o.origem.unidadeId }); }
  linhas.sort((x, y) => x.nome.localeCompare(y.nome, "pt-BR"));
  const visiveis = propria.valoresVisiveis && outras.origens.every((o) => o.valoresVisiveis);
  const base = totaisDaConferencia(linhas);
  // Folha original reconhecida em QUALQUER empresa do grupo com pessoas lotadas aqui (ex.: folha da AF na Subway Saci): identificada pela empresa, nunca como "sem folha".
  const folhasOriginais = [propria.folhaOriginal && { ...propria.folhaOriginal, deOutraEmpresa: false }, ...outras.origens.map((o) => o.folhaOriginal && { ...o.folhaOriginal, deOutraEmpresa: true, origemUnidadeId: o.origem.unidadeId })].filter(Boolean);
  return { ...propria, folhasOriginais, linhas, resumoResolucao: resumoDaResolucao(linhas), valoresVisiveis: visiveis, semAcessoOutrasEmpresas: outras.semAcesso, totais: visiveis ? base : { colaboradores: base.colaboradores, porSituacao: base.porSituacao } };
}

/**
 * UMA lista de pessoas para TODAS as telas: a própria unidade + quem trabalha aqui e é empregado de outra empresa do grupo (mesma lotação
 * operacional, vigência e permissão). Cada consulta abaixo passa por aqui, para a pessoa não aparecer numa tela e sumir noutra.
 * Linhas de outra empresa carregam deOutraEmpresa/origemUnidadeId e nunca duplicam a pessoa.
 */
async function comOutrasEmpresas(n, c, extra, propria, { fazer, chave, id: chaveId }) {
  if (!extra?.lerDeOutraUnidade) return { ...propria, incluiOutrasEmpresas: false, semAcessoOutrasEmpresas: 0 };
  const outras = await naOrigem(n, c, extra, fazer);
  const vistos = new Set((propria[chave] ?? []).map((l) => l[chaveId])); const linhas = [...(propria[chave] ?? [])];
  for (const o of outras.origens) for (const l of o[chave] ?? []) { if (vistos.has(l[chaveId])) continue; vistos.add(l[chaveId]); linhas.push({ ...l, deOutraEmpresa: true, origemUnidadeId: o.origem.unidadeId }); }
  return { ...propria, [chave]: linhas, incluiOutrasEmpresas: true, semAcessoOutrasEmpresas: outras.semAcesso, _origens: outras.origens };
}
/** Soma dos totais operacionais do acompanhamento (própria + outras): valor desconhecido em qualquer parte ⇒ total desconhecido (nunca 0). */
function somarTotaisGestao(base = {}, partes = []) {
  const ps = partes.filter(Boolean); if (!ps.length) return base;
  const soma = (k) => [base, ...ps].reduce((a, t) => (a == null || t[k] == null ? null : a + Number(t[k])), 0);
  const cont = (k) => [base, ...ps].reduce((a, t) => a + Number(t[k] ?? 0), 0);
  const pend = (k) => [base.distribuicaoPendente, ...ps.map((t) => t.distribuicaoPendente)].filter(Boolean).reduce((a, d) => (a == null || d[k] == null ? null : a + Number(d[k])), 0);
  return { ...base, colaboradores: cont("colaboradores"), brutoPrevistoCentavos: soma("brutoPrevistoCentavos"), liquidoPrevistoCentavos: soma("liquidoPrevistoCentavos"), acumuladoAteHojeCentavos: soma("acumuladoAteHojeCentavos"), adicionaisEstimadosCentavos: soma("adicionaisEstimadosCentavos"),
    distribuicaoPendente: { colaboradores: pend("colaboradores"), brutoPrevistoCentavos: pend("brutoPrevistoCentavos") }, parciais: cont("parciais"), semSalario: cont("semSalario"), empresaPendente: cont("empresaPendente"), empresaDivergente: cont("empresaDivergente") };
}
const semInterno = ({ _origens, ...resto }) => resto;

export const CONSULTAS_COLABORADORES = Object.freeze({
  "/colaboradores/de-outras-empresas": se(async (n, c, p, extra) => {
    const competencia = comp(p);
    const r = await naOrigem(n, c, extra, async (nO, cO) => ({
      equipe: await nO.consultarColaboradores(cO, { competencia, unidadeLotacaoId: c.unidadeId }),
      acompanhamento: provisaoLigada() ? await nO.consultarGestaoSalarial(cO, { competencia, lotacao: c.unidadeId }) : null,
    }));
    return { competencia, semAcesso: r.semAcesso, origens: r.origens.map((o) => ({ origemUnidadeId: o.origem.unidadeId, equipe: o.equipe, acompanhamento: o.acompanhamento })) };
  }),
  // 09/12: padrão = quem tem lotação operacional NESTA unidade na competência; "lotacao=todas" = visão da empregadora (mesma permissão).
  "/colaboradores": se(async (n, c, p, extra) => {
    const opcs = { competencia: comp(p), ...(p.lotacao === "todas" ? { todasAsLotacoes: true } : opc(p.lotacao) ? { unidadeLotacaoId: id(p.lotacao) } : {}), ...(opc(p.busca) ? { busca: String(p.busca).slice(0, 80) } : {}), ...(opc(p.situacao) ? { situacao: p.situacao } : {}) };
    const propria = await n.consultarColaboradores(c, opcs);
    if (p.lotacao === "todas" || opc(p.lotacao)) return propria; // visão da empregadora / filtro explícito: só esta empresa
    return semInterno(await comOutrasEmpresas(n, c, extra, propria, { chave: "colaboradores", id: "id", fazer: (nO, cO) => nO.consultarColaboradores(cO, { ...opcs, unidadeLotacaoId: c.unidadeId }) }));
  }),
  "/colaboradores/ponto": se((n, c, p, extra) => (ORIGEM(p) ? pessoaNaOrigem(n, c, extra, ORIGEM(p), async (nO, cO) => nO.consultarPonto(cO, { competencia: comp(p), colaboradorId: id(p.colaborador), exigirLotacaoEm: c.unidadeId, grades: await gradesAqui(n, c, comp(p)) })) : gradesDeLotacaoDe(n, c, extra, comp(p)).then((gradesDeLotacao) => n.consultarPonto(c, { competencia: comp(p), colaboradorId: id(p.colaborador), gradesDeLotacao })))),
  "/colaboradores/adicionais": se(async (n, c, p, extra) => {
    const propria = await n.consultarAdicionais(c, { competencia: comp(p) });
    const grades = extra?.lerDeOutraUnidade ? await gradesAqui(n, c, comp(p)) : null;
    return semInterno(await comOutrasEmpresas(n, c, extra, propria, { chave: "linhas", id: "colaboradorId", fazer: (nO, cO) => nO.consultarAdicionais(cO, { competencia: comp(p), unidadeLotacaoId: c.unidadeId, grades }) }));
  }),
  "/colaboradores/folha": se(async (n, c, p, extra) => {
    const propria = await n.consultarFolhas(c, { competencia: comp(p) });
    if (!extra?.lerDeOutraUnidade) return propria;
    const outras = await naOrigem(n, c, extra, (nO, cO) => nO.consultarFolhas(cO, { competencia: comp(p) }));
    // Folha original de OUTRA empresa com pessoas lotadas aqui (ex.: AF na Subway Saci): reconhecida e identificada pela empregadora, sem copiar documento nem valores.
    return { ...propria, incluiOutrasEmpresas: true, semAcessoOutrasEmpresas: outras.semAcesso, folhasDeOutrasEmpresas: outras.origens.flatMap((o) => (o.folhas ?? []).map((f) => ({ ...f, origemUnidadeId: o.origem.unidadeId, deOutraEmpresa: true }))) };
  }),
  "/colaboradores/conferencia-salarial": comProvisao((n, c, p, extra) => conferenciaCompleta(n, c, p, extra)),
  "/colaboradores/conferencia-salarial/exportar": comProvisao(async (n, c, p, extra) => {
    const conf = await conferenciaCompleta(n, c, p, extra);
    const formato = ["XLSX", "CSV", "PDF", "PDF_ANALITICO"].includes(p.formato) ? p.formato : "XLSX";
    const escopo = ["COLABORADOR", "EMPREGADOR"].includes(p.escopo) ? p.escopo : "UNIDADE";
    const arq = arquivoDaConferencia(conf, { formato, escopo, colaboradorId: id(p.colaborador), empregador: opc(p.empregador) ? String(p.empregador).slice(0, 200) : null });
    return { nomeArquivo: arq.nome, tipoMime: arq.tipoMime, sha256: createHash("sha256").update(arq.bytes).digest("hex"), arquivoBase64: Buffer.from(arq.bytes).toString("base64"), colaboradores: conf.linhas.length, valoresVisiveis: conf.valoresVisiveis };
  }),
  "/colaboradores/beneficios": se(async (n, c, p, extra) => {
    const propria = await n.consultarBeneficios(c, { competencia: comp(p) });
    const r = await comOutrasEmpresas(n, c, extra, propria, { chave: "beneficios", id: "id", fazer: (nO, cO) => nO.consultarBeneficios(cO, { competencia: comp(p), unidadeLotacaoId: c.unidadeId }) });
    const porTipo = { ...(propria.porTipo ?? {}) };
    for (const o of r._origens ?? []) for (const [t, v] of Object.entries(o.porTipo ?? {})) porTipo[t] = { quantidade: (porTipo[t]?.quantidade ?? 0) + v.quantidade, vinculadosAConta: (porTipo[t]?.vinculadosAConta ?? 0) + v.vinculadosAConta };
    const m = await n.consultarBeneficiosManuais(c, { competencia: comp(p), externas: await pessoasLotadasAqui(n, c, extra, comp(p)) }).catch(() => null);
    return { ...semInterno(r), porTipo, ...(m ? { beneficiosManuais: { itens: m.itens, sobreposicoes: m.sobreposicoes, pendentes: m.pendentes, conciliacao: m.conciliacao, resumo: m.resumo, pessoas: m.pessoas, aviso: m.aviso } } : {}) };
  }),
  // Colaboradores 3.0 (0045) — escala da gestão
  "/colaboradores/escalas": se(async (n, c, p, extra) => n.consultarEscalasGestao(c, { competencia: comp(p), ...(opc(p.escala) ? { escalaId: id(p.escala) } : {}), externas: await pessoasLotadasAqui(n, c, extra, comp(p)) })),
  "/colaboradores/config-beneficios": se((n, c) => n.consultarConfigBeneficios(c)),
  "/colaboradores/beneficios-diarios/obrigacoes": se(async (n, c, p, extra) => n.previaObrigacoesBeneficios(c, { competencia: comp(p), periodo: periodoDaConsulta(p), externas: await pessoasLotadasAqui(n, c, extra, comp(p)) })),
  // 10/12: VR/VT já lançados à mão no Contas a Pagar — prévia de vinculação (somente leitura; a obrigação original nunca é alterada).
  "/colaboradores/beneficios-manuais": se(async (n, c, p, extra) => n.consultarBeneficiosManuais(c, { competencia: comp(p), ...(opc(p.colaborador) ? { colaboradorId: id(p.colaborador) } : {}), externas: await pessoasLotadasAqui(n, c, extra, comp(p)) })),
  "/colaboradores/fluxo-fechamento": se(async (n, c, p, extra) => {
    const sens = (c.permissoes ?? []).includes("financeiro_v2.colaboradores_sensivel");
    const completa = sens && extra?.lerDeOutraUnidade ? await conferenciaCompleta(n, c, { competencia: comp(p), cenarios: "BASE" }, extra) : null;
    return n.consultarFluxoDoFechamento(c, { competencia: comp(p), linhasLotados: (completa?.linhas ?? []).filter((l) => l.origemUnidadeId) });
  }),
  "/colaboradores/acompanhamento-financeiro": se(async (n, c, p, extra) => {
    const sens = (c.permissoes ?? []).includes("financeiro_v2.colaboradores_sensivel");
    const completa = sens && extra?.lerDeOutraUnidade ? await conferenciaCompleta(n, c, { competencia: comp(p), cenarios: "BASE" }, extra) : null;
    return n.consultarAcompanhamentoFinanceiro(c, { competencia: comp(p), linhasLotados: (completa?.linhas ?? []).filter((l) => l.origemUnidadeId) });
  }),
  "/colaboradores/beneficios-diarios": se(async (n, c, p, extra) => n.calcularBeneficiosDiarios(c, { competencia: comp(p), periodo: periodoDaConsulta(p), ajustes: ajustesDe(p.ajustes), externas: await pessoasLotadasAqui(n, c, extra, comp(p)) })),
  "/colaboradores/operacao-dia": se(async (n, c, p, extra) => { const agora = new Date().toISOString(); const hojeLocal = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10); const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(p.dia ?? "")) ? p.dia : hojeLocal; const externas = await lotadosComMarcacoes(n, c, extra, dia); return n.consultarOperacaoDoDia(c, { dia, agora, externas, regras: { ...(opc(p.tolerancia) ? { toleranciaOperacionalMin: Math.max(0, Math.min(180, Number(p.tolerancia) || 0)) } : {}), ...(opc(p.margem) ? { margemEncerramentoMin: Math.max(0, Math.min(360, Number(p.margem) || 60)) } : {}) } }); }),
  "/colaboradores/escalas/validar": se(async (n, c, p, extra) => n.validarEscalaGestao(c, { escalaId: id(p.escala), coberturaMinima: Number(p.coberturaMinima) || 1, externas: await pessoasLotadasAqui(n, c, extra, await competenciaDaEscala(n, c, id(p.escala))) })),
  "/colaboradores/escalas/comparar": se((n, c, p) => n.compararEscalaGestao(c, { escalaId: id(p.escala) })),
  "/colaboradores/integracoes": se((n, c) => n.consultarIntegracoesDoPonto(c, { conector: conectorDoPontoParaTela() })),
  // Fase 4 (0042) — AvanteOne
  "/colaboradores/integracoes/correspondencias": se((n, c, p) => n.consultarCorrespondenciasDoPonto(c, { conexaoId: id(p.conexao) })),
  "/colaboradores/integracoes/logs": se((n, c, p) => n.consultarLogsDoPonto(c, { conexaoId: id(p.conexao) })),
  "/colaboradores/integracoes/apuracao-fornecedor": se((n, c, p) => { exigirPonto(); return n.consultarApuracaoDoFornecedor(c, { conexaoId: id(p.conexao), colaboradorId: id(p.colaborador), competencia: comp(p), cliente: clienteDoServidor }); }),
  "/colaboradores/jornada": se((n, c, p, extra) => (ORIGEM(p) ? pessoaNaOrigem(n, c, extra, ORIGEM(p), (nO, cO) => nO.consultarJornadaApurada(cO, { colaboradorId: id(p.colaborador), inicio: String(p.inicio ?? ""), fim: String(p.fim ?? ""), exigirLotacaoEm: c.unidadeId })) : n.consultarJornadaApurada(c, { colaboradorId: id(p.colaborador), inicio: String(p.inicio ?? ""), fim: String(p.fim ?? "") }))),
  // Fase 3 (0041)
  "/colaboradores/gestao": comProvisao(async (n, c, p, extra) => {
    const opcs = { competencia: comp(p), ...(opc(p.lotacao) ? { lotacao: id(p.lotacao) } : {}), ...(opc(p.busca) ? { busca: String(p.busca).slice(0, 80) } : {}) };
    const propria = await n.consultarGestaoSalarial(c, opcs);
    if (opc(p.lotacao)) return propria;
    const r = await comOutrasEmpresas(n, c, extra, propria, { chave: "colaboradores", id: "colaboradorId", fazer: (nO, cO) => nO.consultarGestaoSalarial(cO, { competencia: comp(p), lotacao: c.unidadeId, ...(opc(p.busca) ? { busca: String(p.busca).slice(0, 80) } : {}) }) });
    return { ...semInterno(r), totais: somarTotaisGestao(propria.totais, (r._origens ?? []).map((o) => o.totais)) };
  }),
  "/colaboradores/perfil": comProvisao(async (n, c, p, extra) => {
    const base = await (((n, c, p, extra) => (ORIGEM(p) ? pessoaNaOrigem(n, c, extra, ORIGEM(p), (nO, cO) => nO.consultarPerfilColaborador(cO, { colaboradorId: id(p.colaborador), competencia: comp(p), exigirLotacaoEm: c.unidadeId })) : n.consultarPerfilColaborador(c, { colaboradorId: id(p.colaborador), competencia: comp(p) })))(n, c, p, extra));
    // 10/12: VR/VT já lançados à mão que pertencem (ou podem pertencer) a esta pessoa, lidos das obrigações existentes (nada é recriado).
    const m = await n.consultarBeneficiosManuais(c, { competencia: comp(p), colaboradorId: id(p.colaborador), externas: await pessoasLotadasAqui(n, c, extra, comp(p)) }).catch(() => null);
    return m ? { ...base, beneficiosManuais: { itens: m.itens, sobreposicoes: m.sobreposicoes, resumo: m.resumo, aviso: m.aviso } } : base;
  }),
  "/colaboradores/fechamento": comProvisao((n, c, p) => n.montarFechamento(c, { competencia: comp(p), ...escopoDoFechamento(p) })),
  "/colaboradores/painel": comProvisao(async (n, c, p) => n.consultarPainelDeColaboradores(c, { competencia: comp(p), meses: inteiro(p.meses ?? 6), faturamentoCentavos: await faturamentoDa(n, c, comp(p)) })),
  "/colaboradores/calendario-folha": comProvisao((n, c, p) => n.agendaDaFolhaNoCalendario(c, { mes: String(p.mes ?? "") })),
});

/**
 * Folha no calendário de contas a pagar (usado por /calendario): só com a provisão ligada e para quem vê Colaboradores. Falha
 * aqui nunca derruba o calendário; não muda os totais (previsão não é conta).
 */
export async function folhaNoCalendario(n, c, mes) {
  if (!provisaoLigada() || !MES.test(String(mes)) || typeof n.agendaDaFolhaNoCalendario !== "function") return null;
  return n.agendaDaFolhaNoCalendario(c, { mes }).catch(() => null);
}

/** Arquivo da folha/eventos: base64 (até 5 MiB) ou, para eventos, tabela colada em texto. */
const nomeDe = (b) => { const v = opc(b.nomeArquivo) ?? opc(b.arquivoNome); return v ? String(v).slice(0, 200) : null; };
const bytesDe = (b) => (opc(b.texto) ? new Uint8Array(Buffer.from(String(b.texto).slice(0, 2_000_000), "utf8")) : arquivoDoBase64(b.arquivoBase64));
const confirmacoesDe = (v) => (Array.isArray(v) ? v.slice(0, 500).map((k) => ({ chave: String(k?.chave ?? "").slice(0, 200), colaboradorId: id(k?.colaboradorId) })) : []);
/** Totais esperados digitados pelo usuário (opcional): só inteiros (centavos/segundos). */
const esperadosDe = (v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).slice(0, 40).filter(([k, x]) => /^[\w:]{1,40}$/.test(k) && Number.isInteger(x))) : null);

const ligada = (fazer) => (n, c, b, x) => { exigirLigado(); return fazer(n, c, b, x); };

// ── Fase 4 (0042): ponto AvanteOne. Situação para a tela (sem token: só se existe) e execução com o cliente montado no servidor.
const conectorDoPontoParaTela = () => { const cfg = lerAmbientesAvanteOne(ambienteDoPonto()); return { habilitado: cfg.habilitado, fornecedor: "AVANTEONE", motivo: cfg.motivo, ambientes: cfg.ambientes }; };
const exigirPonto = () => {
  exigirLigado();
  const cfg = lerAmbientesAvanteOne(ambienteDoPonto());
  if (!cfg.habilitado) throw new ErroFinanceiro(CODIGO.OPERACAO_INVALIDA, "Integração com o ponto eletrônico desligada neste ambiente.", { motivo: cfg.motivo });
  return cfg;
};
const clienteDoServidor = (conexao) => clienteDaConexao(conexao, { env: ambienteDoPonto() });
const comPonto = (fazer) => (n, c, b) => { exigirPonto(); const conexaoId = id(b.conexao); return umaPorConexao(conexaoId, () => fazer(n, c, b, conexaoId)); };
const periodo = (b) => ({ inicio: String(b.inicio ?? ""), fim: String(b.fim ?? "") });
export const ESCRITAS_COLABORADORES = Object.freeze({
  // Fase 4 (0042) — conexão por unidade com o ponto AvanteOne (somente leitura no fornecedor; credencial só no servidor)
  "/colaboradores/integracoes/conexao": { campos: ["ambiente", "baseUrl", "mapaDeUnidades", "autorizados"], fazer: ligada((n, c, b) => {
    const cfg = exigirPonto();
    const a = cfg.ambientes.find((x) => x.ambiente === b.ambiente);
    if (!a || (opc(b.baseUrl) && a.baseUrl !== String(b.baseUrl).replace(/\/+$/, ""))) throw new ErroFinanceiro(CODIGO.ENTRADA_INVALIDA, "Ambiente ou endereço não autorizado no servidor.", { campo: "baseUrl" });
    const mapa = b.mapaDeUnidades && typeof b.mapaDeUnidades === "object" && !Array.isArray(b.mapaDeUnidades) ? Object.fromEntries(Object.entries(b.mapaDeUnidades).slice(0, 20).map(([k, v]) => [String(k).slice(0, 60), id(v)])) : {};
    // Com "autorizados" a conexão nasce com lista fechada (a primeira descoberta já não grava terceiros).
    return n.configurarConexaoDoPonto(c, { ambiente: a.ambiente, baseUrl: a.baseUrl, mapaDeUnidades: mapa, ...(opc(b.autorizados) ? { autorizados: String(b.autorizados).slice(0, 20000) } : {}) });
  }) },
  // 09/12/2026 — lista fechada: só os ids do ponto autorizados para ESTA organização são lidos, gravados e devolvidos.
  "/colaboradores/integracoes/escopo": { campos: ["conexao", "restrito", "autorizados", "justificativa"], fazer: ligada((n, c, b) => n.definirEscopoDoPonto(c, { conexaoId: id(b.conexao), restrito: b.restrito === true || b.restrito === "true", autorizados: String(b.autorizados ?? "").slice(0, 20000), justificativa: b.justificativa })) },
  "/colaboradores/integracoes/desativar": { campos: ["conexao", "justificativa"], fazer: ligada((n, c, b) => n.desativarConexaoDoPonto(c, { conexaoId: id(b.conexao), justificativa: b.justificativa })) },
  "/colaboradores/integracoes/testar": { campos: ["conexao", "chave"], fazer: comPonto((n, c, b, conexaoId) => n.testarConexaoDoPonto(c, { conexaoId, cliente: clienteDoServidor, chave: b.chave })) },
  "/colaboradores/integracoes/colaboradores": { campos: ["conexao", "chave"], fazer: comPonto((n, c, b, conexaoId) => n.sincronizarColaboradoresDoPonto(c, { conexaoId, cliente: clienteDoServidor, chave: b.chave })) },
  "/colaboradores/integracoes/confirmar": { campos: ["conexao", "idExterno", "colaborador", "justificativa"], fazer: ligada((n, c, b) => n.confirmarCorrespondenciaDoPonto(c, { conexaoId: id(b.conexao), idExterno: String(b.idExterno ?? "").slice(0, 120), colaboradorId: id(b.colaborador), justificativa: b.justificativa })) },
  "/colaboradores/integracoes/ponto": { campos: ["conexao", "inicio", "fim", "chave"], fazer: comPonto((n, c, b, conexaoId) => n.sincronizarMarcacoesDoPonto(c, { conexaoId, cliente: clienteDoServidor, ...periodo(b), chave: b.chave })) },
  "/colaboradores/integracoes/escalas": { campos: ["conexao", "inicio", "fim", "chave"], fazer: comPonto((n, c, b, conexaoId) => n.sincronizarEscalasDoPonto(c, { conexaoId, cliente: clienteDoServidor, ...periodo(b), chave: b.chave })) },
  "/colaboradores/integracoes/historico": { campos: ["conexao", "inicio", "fim", "chave"], fazer: comPonto((n, c, b, conexaoId) => n.importarPeriodoHistoricoDoPonto(c, { conexaoId, cliente: clienteDoServidor, ...periodo(b), chave: b.chave })) },
  "/colaboradores/config-beneficios/salvar": { campos: ["escopo", "colaboradorId", "tipo", "valorCentavos", "elegivel", "aplicaATodos", "deslocamentosPorDia", "vigenciaInicio", "justificativa"], entreEmpresas: true, fazer: ligada(async (n, c, b, x) => n.configurarBeneficio(c, { escopo: b.escopo === "COLABORADOR" ? "COLABORADOR" : "UNIDADE", ...(opc(b.colaboradorId) ? { colaboradorId: id(b.colaboradorId) } : {}), tipo: String(b.tipo ?? ""), valorCentavos: opc(b.valorCentavos) ? Number(b.valorCentavos) : null, elegivel: b.elegivel !== false && b.elegivel !== "false", aplicaATodos: b.aplicaATodos === true || b.aplicaATodos === "true", ...(opc(b.deslocamentosPorDia) ? { deslocamentosPorDia: Number(b.deslocamentosPorDia) } : {}), vigenciaInicio: String(b.vigenciaInicio ?? ""), justificativa: b.justificativa }, { externas: opc(b.colaboradorId) ? await pessoasLotadasAqui(n, c, { lerDeOutraUnidade: x?.vinculada }, String(b.vigenciaInicio ?? "").slice(0, 7)) : [] })) },
  "/colaboradores/beneficios-diarios/obrigacoes/gerar": { campos: ["competencia", "tipo", "referencia", "quinzena", "inicio", "fim", "vencimento", "justificativa"], entreEmpresas: true, fazer: ligada(async (n, c, b, x) => n.gerarObrigacoesBeneficios(c, { competencia: b.competencia, periodo: periodoDaConsulta(b), externas: await pessoasLotadasAqui(n, c, { lerDeOutraUnidade: x?.vinculada }, b.competencia), ...(opc(b.vencimento) ? { vencimento: String(b.vencimento) } : {}), justificativa: b.justificativa })) },
  "/colaboradores/beneficios-diarios/aprovar": { campos: ["competencia", "tipo", "referencia", "quinzena", "inicio", "fim", "ajustes", "justificativa"], entreEmpresas: true, fazer: ligada(async (n, c, b, x) => n.aprovarBeneficiosDiarios(c, { competencia: b.competencia, periodo: periodoDaConsulta(b), ajustes: ajustesDe(b.ajustes), externas: await pessoasLotadasAqui(n, c, { lerDeOutraUnidade: x?.vinculada }, b.competencia), justificativa: b.justificativa })) },
  "/colaboradores/beneficios-manuais/confirmar": { campos: ["competencia", "itens", "justificativa"], entreEmpresas: true, fazer: ligada(async (n, c, b, x) => n.confirmarVinculosBeneficiosManuais(c, { competencia: b.competencia, justificativa: b.justificativa,
    itens: (Array.isArray(b.itens) ? b.itens.slice(0, 200) : []).map((i) => ({ obrigacaoId: id(i?.obrigacaoId), colaboradorId: id(i?.colaboradorId), ...(Array.isArray(i?.dias) ? { dias: i.dias.slice(0, 31).map((d) => String(d).slice(0, 10)) } : {}) })),
    externas: await pessoasLotadasAqui(n, c, { lerDeOutraUnidade: x?.vinculada }, b.competencia) })) },
  "/colaboradores/escalas/planilha/previa": { campos: ["competencia", "arquivoBase64", "texto", "arquivoNome", "nomeArquivo", "tipoMime", "mapeamentos"], entreEmpresas: true, fazer: ligada(async (n, c, b, x) => { const bytes = bytesDe(b); return n.previaPlanilhaDeEscala(c, { competencia: b.competencia, abas: abasDaPlanilha(bytes, nomeDe(b) ?? ""), mapeamentos: mapeamentosDe(b.mapeamentos), externas: await pessoasLotadasAqui(n, c, { lerDeOutraUnidade: x?.vinculada }, b.competencia) }); }) },
  "/colaboradores/escalas/planilha/importar": { campos: ["competencia", "arquivoBase64", "texto", "arquivoNome", "nomeArquivo", "tipoMime", "mapeamentos", "nome"], entreEmpresas: true, fazer: ligada(async (n, c, b, x) => { const bytes = bytesDe(b); return n.importarPlanilhaDeEscala(c, { competencia: b.competencia, abas: abasDaPlanilha(bytes, nomeDe(b) ?? ""), mapeamentos: mapeamentosDe(b.mapeamentos), externas: await pessoasLotadasAqui(n, c, { lerDeOutraUnidade: x?.vinculada }, b.competencia), ...(opc(b.nome) ? { nome: String(b.nome).slice(0, 120) } : {}) }); }) },
  "/colaboradores/escalas/criar": { campos: ["competencia", "nome", "grade", "chave"], fazer: ligada((n, c, b) => n.criarEscalaGestao(c, { competencia: b.competencia, ...(opc(b.nome) ? { nome: b.nome } : {}), grade: b.grade ?? {}, ...(opc(b.chave) ? { chave: String(b.chave).slice(0, 200) } : {}) })) },
  "/colaboradores/escalas/importar-ponto": { campos: ["competencia", "nome"], fazer: ligada((n, c, b) => n.importarEscalaDoPonto(c, { competencia: b.competencia, ...(opc(b.nome) ? { nome: b.nome } : {}) })) },
  "/colaboradores/escalas/duplicar": { campos: ["escala", "competenciaDestino", "nome"], fazer: ligada((n, c, b) => n.duplicarEscalaGestao(c, { escalaId: id(b.escala), competenciaDestino: b.competenciaDestino, ...(opc(b.nome) ? { nome: b.nome } : {}) })) },
  "/colaboradores/escalas/editar": { campos: ["escala", "acao"], fazer: ligada((n, c, b) => n.editarEscalaGestao(c, { escalaId: id(b.escala), acao: b.acao })) },
  "/colaboradores/escalas/aprovar": { campos: ["escala", "justificativa", "cienciaTrabalhista"], entreEmpresas: true, fazer: ligada(async (n, c, b, x) => n.aprovarEscalaGestao(c, { escalaId: id(b.escala), estrito: true, externas: await pessoasLotadasAqui(n, c, { lerDeOutraUnidade: x?.vinculada }, await competenciaDaEscala(n, c, id(b.escala))), ...(opc(b.cienciaTrabalhista) ? { cienciaTrabalhista: String(b.cienciaTrabalhista).slice(0, 300) } : {}), ...(opc(b.justificativa) ? { justificativa: b.justificativa } : {}) })) },
  "/colaboradores/cadastrar": { campos: ["nome", "nomeSocial", "documento", "admissao", "chave"], fazer: ligada((n, c, b) => n.cadastrarColaborador(c, { nome: b.nome, ...(opc(b.nomeSocial) ? { nomeSocial: b.nomeSocial } : {}), ...(opc(b.documento) ? { documento: b.documento } : {}), ...(opc(b.admissao) ? { admissao: b.admissao } : {}), chave: b.chave })) },
  "/colaboradores/situacao": { campos: ["colaborador", "situacao", "data", "justificativa"], fazer: ligada((n, c, b) => n.alterarSituacaoDoColaborador(c, { colaboradorId: id(b.colaborador), situacao: b.situacao, data: b.data, justificativa: b.justificativa })) },
  "/colaboradores/identificador": { campos: ["colaborador", "tipo", "fonte", "valor"], fazer: ligada((n, c, b) => n.vincularIdentificador(c, { colaboradorId: id(b.colaborador), tipo: b.tipo, fonte: b.fonte, valor: b.valor })) },
  // 09/12: carga mensal (divisor salarial) INDIVIDUAL do documento; em branco = sem divisor individual (nunca o padrão da unidade gravado no contrato).
  "/colaboradores/contrato": { campos: ["colaborador", "cargo", "salarioBase", "cargaMensalHoras", "vigenciaInicio", "vigenciaFim", "fonte", "justificativa"], fazer: ligada((n, c, b) => n.registrarContrato(c, { colaboradorId: id(b.colaborador), cargo: b.cargo, salarioBaseCentavos: centavos(b.salarioBase), ...(opc(b.cargaMensalHoras) ? { cargaMensalHoras: inteiro(b.cargaMensalHoras) } : {}), vigenciaInicio: b.vigenciaInicio, ...(opc(b.vigenciaFim) ? { vigenciaFim: b.vigenciaFim } : {}), fonte: b.fonte, justificativa: b.justificativa })) },
  "/colaboradores/lotacao": { campos: ["colaborador", "unidadeLotacao", "unidadeLotacaoNome", "centroCusto", "principal", "percentualRateioBp", "vigenciaInicio", "vigenciaFim", "justificativa"], fazer: ligada((n, c, b) => n.registrarLotacao(c, { colaboradorId: id(b.colaborador), unidadeLotacaoId: id(b.unidadeLotacao), unidadeLotacaoNome: b.unidadeLotacaoNome ?? null, centroCusto: b.centroCusto ?? null, principal: b.principal !== false && b.principal !== "false", ...(Number.isInteger(b.percentualRateioBp) ? { percentualRateioBp: b.percentualRateioBp } : {}), vigenciaInicio: b.vigenciaInicio, ...(opc(b.vigenciaFim) ? { vigenciaFim: b.vigenciaFim } : {}), justificativa: b.justificativa })) },
  "/colaboradores/ajuste-ponto": { campos: ["colaborador", "tipo", "marcacao", "novoMomento", "horario", "dia", "diaSeguinte", "tipoMarcacao", "justificativa", "chave"], fazer: ligada((n, c, b) => n.ajustarPonto(c, { colaboradorId: id(b.colaborador), tipo: b.tipo, ...(opc(b.marcacao) ? { marcacaoId: id(b.marcacao) } : {}), ...(opc(b.novoMomento) ? { novoMomento: b.novoMomento } : opc(b.horario) ? { novoMomento: momentoLocal(b.dia, b.horario, b.diaSeguinte) } : {}), ...(opc(b.tipoMarcacao) ? { tipoMarcacao: b.tipoMarcacao } : {}), justificativa: b.justificativa, chave: b.chave })) },
  "/colaboradores/sincronizar": { campos: ["inicio", "fim", "modo", "chave"], fazer: ligada((n, c, b) => n.sincronizarPonto(c, { conector: conectorDoAmbiente(), inicio: b.inicio, fim: b.fim, modo: b.modo === "INCREMENTAL" ? "INCREMENTAL" : "MANUAL", chave: b.chave })) },
  "/colaboradores/consolidar": { campos: ["competencia"], entreEmpresas: true, fazer: ligada(async (n, c, b, x) => n.consolidarCompetencia(c, { competencia: b.competencia, gradesDeLotacao: await gradesDeLotacaoDe(n, c, x, b.competencia) })) },
  "/colaboradores/folha/importar": { campos: ["competencia", "origem", "itens", "itensCsv", "arquivoNome", "justificativa"], fazer: ligada((n, c, b) => n.importarFolha(c, { competencia: b.competencia, origem: b.origem, itens: (Array.isArray(b.itens) ? b.itens : itensDoTexto(b.itensCsv)).slice(0, 5000).map((i) => ({ ...i, colaboradorId: id(i?.colaboradorId), valorCentavos: centavos(i?.valorCentavos) })), ...(opc(b.arquivoNome) ? { arquivoNome: b.arquivoNome } : {}), ...(opc(b.justificativa) ? { justificativa: b.justificativa } : {}) })) },
  "/colaboradores/folha/conferir": { campos: ["competencia"], fazer: ligada((n, c, b) => n.conferirFolha(c, { competencia: b.competencia })) },
  "/colaboradores/folha/justificar": { campos: ["folha", "chave", "justificativa"], fazer: ligada((n, c, b) => n.justificarDivergencia(c, { folhaId: id(b.folha), chave: String(b.chave ?? "").slice(0, 300), justificativa: b.justificativa })) },
  // Fase 3: aprovada a folha oficial, a conversão em contas reais acontece na sequência SE a chave da contabilização estiver ligada e
  // quem aprova tiver as permissões (registrar + dados sensíveis). Pendência (regra, auditoria, conta manual) NÃO desfaz a aprovação:
  // volta explicada, e a conversão é refeita pelo botão quando resolvida.
  "/colaboradores/folha/aprovar": { campos: ["folha", "justificativa"], fazer: ligada(async (n, c, b) => {
    const r = await n.aprovarFolha(c, { folhaId: id(b.folha), ...(opc(b.justificativa) ? { justificativa: b.justificativa } : {}) });
    if (!contabilizacaoLigada() || r.origem !== "FOLHA_OFICIAL" || typeof n.contabilizarFolha !== "function") return r;
    const pode = ["financeiro_v2.registrar", "financeiro_v2.colaboradores_sensivel"].every((a) => (c.permissoes ?? []).includes(a));
    if (!pode) return { ...r, contabilizacao: { feita: false, motivo: "SEM_PERMISSAO_PARA_GERAR_CONTAS" } };
    try { const k = await n.contabilizarFolha(c, { folhaId: r.id, justificativa: "Conversão automática na aprovação da folha oficial" }); return { ...r, estado: k.folha.estado, contabilizacao: { feita: true, contas: k.contas.length, custos: k.custos.length } }; }
    catch (e) { return { ...r, contabilizacao: { feita: false, motivo: e?.detalhes?.motivo ?? e?.codigo ?? "ERRO", pendencias: (e?.detalhes?.pendencias ?? []).slice(0, 30) } }; }
  }) },
  "/colaboradores/folha/previa-obrigacoes": { campos: ["folha"], fazer: ligada((n, c, b) => n.previaDeObrigacoesDaFolha(c, { folhaId: id(b.folha) })) },
  "/colaboradores/beneficio": { campos: ["colaborador", "tipo", "competencia", "valor", "obrigacao", "parcela", "descricao"], fazer: ligada((n, c, b) => n.registrarBeneficio(c, { colaboradorId: id(b.colaborador), tipo: b.tipo, competencia: b.competencia, valorCentavos: centavos(b.valor), ...(opc(b.obrigacao) ? { obrigacaoId: id(b.obrigacao) } : {}), ...(Number.isInteger(b.parcela) ? { parcela: b.parcela } : {}), ...(opc(b.descricao) ? { descricao: b.descricao } : {}) })) },
  "/colaboradores/folha/fortes/previa": { campos: ["arquivoBase64", "arquivoNome", "nomeArquivo", "tipoMime", "esperados"], fazer: ligada(async (n, c, b) => { const bytes = bytesDe(b); return n.previaFolhaFortes(c, { paginas: await paginasDoPdf(bytes), bytes, esperados: esperadosDe(b.esperados) }); }) },
  "/colaboradores/folha/fortes/confirmar": { campos: ["arquivoBase64", "arquivoNome", "nomeArquivo", "tipoMime", "cnpjConfirmado", "competenciaConfirmada", "confirmacoes", "justificativa", "esperados"], fazer: ligada(async (n, c, b) => { const bytes = bytesDe(b); return n.confirmarFolhaFortes(c, { paginas: await paginasDoPdf(bytes), bytes, arquivoNome: nomeDe(b), cnpjConfirmado: b.cnpjConfirmado, competenciaConfirmada: b.competenciaConfirmada, confirmacoes: confirmacoesDe(b.confirmacoes), ...(opc(b.justificativa) ? { justificativa: b.justificativa } : {}), esperados: esperadosDe(b.esperados) }); }) },
  "/colaboradores/eventos/previa": { campos: ["arquivoBase64", "texto", "arquivoNome", "nomeArquivo", "tipoMime", "competenciaConfirmada"], fazer: ligada((n, c, b) => { const bytes = bytesDe(b); return n.previaEventosDp(c, { abas: abasDaPlanilha(bytes, nomeDe(b) ?? ""), bytes, competenciaConfirmada: opc(b.competenciaConfirmada) ?? null }); }) },
  "/colaboradores/eventos/confirmar": { campos: ["arquivoBase64", "texto", "arquivoNome", "nomeArquivo", "tipoMime", "aba", "competenciaConfirmada", "cnpjConfirmado", "confirmacoes", "justificativa"], fazer: ligada((n, c, b) => { const bytes = bytesDe(b); return n.confirmarEventosDp(c, { abas: abasDaPlanilha(bytes, nomeDe(b) ?? ""), bytes, aba: opc(b.aba) ?? null, arquivoNome: nomeDe(b), competenciaConfirmada: b.competenciaConfirmada, cnpjConfirmado: b.cnpjConfirmado ?? null, confirmacoes: confirmacoesDe(b.confirmacoes), ...(opc(b.justificativa) ? { justificativa: b.justificativa } : {}) }); }) },
  "/colaboradores/folha/distribuicao": { campos: ["competencia"], fazer: ligada((n, c, b) => n.distribuicaoDaFolha(c, { competencia: b.competencia })) },
  // Fase 3 (0041) — gestão salarial (chave da provisão)
  "/colaboradores/provisao/gerar": { campos: ["competencia"], fazer: (n, c, b) => { exigirProvisao(); return n.gerarProvisoes(c, { competencia: b.competencia }); } },
  "/colaboradores/evento": { campos: ["colaborador", "tipo", "competencia", "inicio", "fim", "horas", "valor", "descricao", "chave"], fazer: (n, c, b) => { exigirProvisao(); return n.registrarEventoColaborador(c, { colaboradorId: id(b.colaborador), tipo: b.tipo, ...(opc(b.competencia) ? { competencia: b.competencia } : {}), ...(opc(b.inicio) ? { inicio: b.inicio } : {}), ...(opc(b.fim) ? { fim: b.fim } : {}), ...(opc(b.horas) ? { segundos: segundosDe(b.horas) } : {}), ...(opc(b.valor) ? { valorCentavos: centavos(b.valor) } : {}), ...(opc(b.descricao) ? { descricao: b.descricao } : {}), chave: b.chave }); } },
  "/colaboradores/evento/cancelar": { campos: ["evento", "justificativa"], fazer: (n, c, b) => { exigirProvisao(); return n.cancelarEventoColaborador(c, { eventoId: id(b.evento), justificativa: b.justificativa }); } },
  "/colaboradores/vinculo/informar": { campos: ["colaborador", "cnpj", "nome", "fonte"], fazer: (n, c, b) => { exigirProvisao(); return n.registrarVinculoInformado(c, { colaboradorId: id(b.colaborador), cnpj: b.cnpj, nome: b.nome, fonte: b.fonte ?? "GESTAO" }); } },
  "/colaboradores/vinculo/confirmar": { campos: ["colaborador", "cnpj", "nome", "vigenciaInicio", "documentoReferencia", "justificativa"], fazer: (n, c, b) => { exigirProvisao(); return n.confirmarVinculoEmpregaticio(c, { colaboradorId: id(b.colaborador), cnpj: b.cnpj, nome: b.nome, vigenciaInicio: b.vigenciaInicio, documentoReferencia: b.documentoReferencia, justificativa: b.justificativa }); } },
  "/colaboradores/fechamento/modelo": { campos: ["nome", "colunas", "separadorCsv", "chave"], fazer: (n, c, b) => { exigirProvisao(); return n.salvarModeloDeExportacao(c, { nome: b.nome, colunas: Array.isArray(b.colunas) ? b.colunas.slice(0, 40).map((x) => ({ campo: String(x?.campo ?? ""), rotulo: String(x?.rotulo ?? "").slice(0, 60) })) : String(b.colunas ?? "").split(",").map((x) => x.trim()).filter(Boolean).map((campo) => ({ campo })), ...(opc(b.separadorCsv) ? { separadorCsv: b.separadorCsv } : {}), ...(opc(b.chave) ? { chave: b.chave } : {}) }); } },
  /** Gera o arquivo (XLSX/CSV/PDF), registra a versão (SHA-256 + cofre) e devolve os bytes em base64 para o download. */
  "/colaboradores/fechamento/exportar": { campos: ["competencia", "formato", "escopo", "lotacao", "cnpj", "colaborador", "modelo"], fazer: async (n, c, b) => {
    exigirProvisao();
    const formato = ["XLSX", "CSV", "PDF"].includes(b.formato) ? b.formato : "XLSX";
    const { escopo, ...filtro } = escopoDoFechamento(b);
    const f = await n.montarFechamento(c, { competencia: b.competencia, escopo, ...filtro });
    const arq = gerarArquivoDoFechamento(f, { formato, modeloId: opc(b.modelo) ? id(b.modelo) : null });
    const sha256 = createHash("sha256").update(arq.bytes).digest("hex");
    const r = await n.registrarExportacao(c, { competencia: b.competencia, formato, escopo, filtro, bytes: arq.bytes, linhas: f.linhas.length, sha256 });
    return { versao: r.exportacao.versaoExportacao, repetida: r.repetida, sha256, nomeArquivo: arq.nome, tipoMime: arq.tipoMime, arquivoBase64: Buffer.from(arq.bytes).toString("base64"), linhas: f.linhas.length, pendencias: f.pendencias.length };
  } },
  /** A versão EXATA já exportada (bytes do cofre, impressão conferida) — para comparar com a folha devolvida pela contabilidade. */
  "/colaboradores/fechamento/versao": { campos: ["exportacao"], fazer: async (n, c, b) => {
    exigirProvisao();
    const r = await n.baixarExportacao(c, { exportacaoId: id(b.exportacao) });
    const ext = r.exportacao.formato.toLowerCase();
    return { versao: r.exportacao.versao, sha256: r.exportacao.sha256, nomeArquivo: `eventos-${r.exportacao.competencia}-v${r.exportacao.versao}.${ext}`, tipoMime: r.tipoMime, arquivoBase64: Buffer.from(r.conteudo).toString("base64") };
  } },
  "/colaboradores/folha/contabilizacao/previa": { campos: ["folha"], fazer: (n, c, b) => { exigirProvisao(); return n.previaDaContabilizacao(c, { folhaId: id(b.folha) }); } },
  "/colaboradores/folha/auditoria/resolver": { campos: ["folha", "indice", "confirmacaoContabilidade", "confirmacaoPonto", "justificativa"], fazer: ligada((n, c, b) => n.resolverAlertaDeAuditoria(c, { folhaId: id(b.folha), indice: inteiro(b.indice), confirmacaoContabilidade: b.confirmacaoContabilidade, confirmacaoPonto: b.confirmacaoPonto, justificativa: b.justificativa })) },
  // Chave PRÓPRIA da contabilização (lançamento definitivo): independente da provisão.
  "/colaboradores/folha/contabilizar": { campos: ["folha", "vinculos", "historicoConciliado", "justificativa"], fazer: (n, c, b) => { exigirContabilizacao(); return n.contabilizarFolha(c, { folhaId: id(b.folha), vinculos: Array.isArray(b.vinculos) ? b.vinculos.slice(0, 500).map((x) => ({ colaboradorId: id(x?.colaboradorId), obrigacaoId: id(x?.obrigacaoId) })) : [], historicoConciliado: b.historicoConciliado === true || b.historicoConciliado === "on", ...(opc(b.justificativa) ? { justificativa: b.justificativa } : {}) }); } },
  "/colaboradores/revelar": { campos: ["colaborador", "competencia", "motivo"], fazer: ligada((n, c, b) => n.revelarDadosSensiveis(c, { colaboradorId: id(b.colaborador), ...(opc(b.competencia) ? { competencia: b.competencia } : {}), motivo: b.motivo })) },
});
