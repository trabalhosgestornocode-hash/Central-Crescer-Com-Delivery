// Financeiro 3.0 (0040) — COLABORADORES: consultas e ações HTTP. Unidade (empresa empregadora) = a da SESSÃO, como sempre.
// Desligado sem FV2_COLABORADORES=1: consultas respondem `desligado` e ações recusam (nenhuma consulta às tabelas da 0040).
// Nenhuma ação aqui paga, baixa ou cria conta a pagar: obrigações da folha são só prévia nesta fase.
import { CODIGO, ErroFinanceiro } from "../financeiro-v2/index.js";
import { colaboradoresLigados, conectorDoAmbiente } from "./chaveColaboradores.js";
import { arquivoDoBase64 } from "./arquivoBase64.js";
import { abasDaPlanilha, paginasDoPdf } from "./leitorDocumentosFolha.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NENHUM = "00000000-0000-4000-8000-000000000000";
const id = (v) => (typeof v === "string" && UUID.test(v) ? v.toLowerCase() : NENHUM);
const centavos = (v) => { if (Number.isInteger(v)) return v; const t = String(v ?? "").trim().replace(/\./g, ""); const m = /^(\d{1,9})(?:,(\d{1,2}))?$/.exec(t); return m ? Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0")) : t; };
const opc = (v) => (v === undefined || v === null || String(v).trim() === "" ? undefined : v);
/** Itens digitados/colados na tela: "id;RUBRICA;NATUREZA;valor" por linha (valor em reais com vírgula). */
export const itensDoTexto = (t) => String(t ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => { const [colaboradorId, rubrica, natureza, v] = l.split(";").map((x) => x.trim()); return { colaboradorId, rubrica, natureza, valorCentavos: v }; });
const DESLIGADO = Object.freeze({ desligado: true, motivo: "Módulo Colaboradores ainda não ativo neste ambiente (migração 0040 pendente)." });
const exigirLigado = () => { if (!colaboradoresLigados()) throw new ErroFinanceiro(CODIGO.OPERACAO_INVALIDA, DESLIGADO.motivo, { motivo: "COLABORADORES_DESLIGADO" }); };
const comp = (p) => String(p.competencia ?? "");
const se = (fn) => (n, c, p) => (colaboradoresLigados() ? fn(n, c, p) : DESLIGADO);

export const CONSULTAS_COLABORADORES = Object.freeze({
  "/colaboradores": se((n, c, p) => n.consultarColaboradores(c, { competencia: comp(p), ...(opc(p.lotacao) ? { unidadeLotacaoId: id(p.lotacao) } : {}), ...(opc(p.busca) ? { busca: String(p.busca).slice(0, 80) } : {}), ...(opc(p.situacao) ? { situacao: p.situacao } : {}) })),
  "/colaboradores/ponto": se((n, c, p) => n.consultarPonto(c, { competencia: comp(p), colaboradorId: id(p.colaborador) })),
  "/colaboradores/adicionais": se((n, c, p) => n.consultarAdicionais(c, { competencia: comp(p) })),
  "/colaboradores/folha": se((n, c, p) => n.consultarFolhas(c, { competencia: comp(p) })),
  "/colaboradores/beneficios": se((n, c, p) => n.consultarBeneficios(c, { competencia: comp(p) })),
  "/colaboradores/integracoes": se((n, c) => n.consultarIntegracoesDoPonto(c, { conector: conectorDoAmbiente() })),
});

/** Arquivo da folha/eventos: base64 (até 5 MiB) ou, para eventos, tabela colada em texto. */
const nomeDe = (b) => { const v = opc(b.nomeArquivo) ?? opc(b.arquivoNome); return v ? String(v).slice(0, 200) : null; };
const bytesDe = (b) => (opc(b.texto) ? new Uint8Array(Buffer.from(String(b.texto).slice(0, 2_000_000), "utf8")) : arquivoDoBase64(b.arquivoBase64));
const confirmacoesDe = (v) => (Array.isArray(v) ? v.slice(0, 500).map((k) => ({ chave: String(k?.chave ?? "").slice(0, 200), colaboradorId: id(k?.colaboradorId) })) : []);
/** Totais esperados digitados pelo usuário (opcional): só inteiros (centavos/segundos). */
const esperadosDe = (v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).slice(0, 40).filter(([k, x]) => /^[\w:]{1,40}$/.test(k) && Number.isInteger(x))) : null);

const ligada = (fazer) => (n, c, b) => { exigirLigado(); return fazer(n, c, b); };
export const ESCRITAS_COLABORADORES = Object.freeze({
  "/colaboradores/cadastrar": { campos: ["nome", "nomeSocial", "documento", "admissao", "chave"], fazer: ligada((n, c, b) => n.cadastrarColaborador(c, { nome: b.nome, ...(opc(b.nomeSocial) ? { nomeSocial: b.nomeSocial } : {}), ...(opc(b.documento) ? { documento: b.documento } : {}), ...(opc(b.admissao) ? { admissao: b.admissao } : {}), chave: b.chave })) },
  "/colaboradores/situacao": { campos: ["colaborador", "situacao", "data", "justificativa"], fazer: ligada((n, c, b) => n.alterarSituacaoDoColaborador(c, { colaboradorId: id(b.colaborador), situacao: b.situacao, data: b.data, justificativa: b.justificativa })) },
  "/colaboradores/identificador": { campos: ["colaborador", "tipo", "fonte", "valor"], fazer: ligada((n, c, b) => n.vincularIdentificador(c, { colaboradorId: id(b.colaborador), tipo: b.tipo, fonte: b.fonte, valor: b.valor })) },
  "/colaboradores/contrato": { campos: ["colaborador", "cargo", "salarioBase", "vigenciaInicio", "vigenciaFim", "fonte", "justificativa"], fazer: ligada((n, c, b) => n.registrarContrato(c, { colaboradorId: id(b.colaborador), cargo: b.cargo, salarioBaseCentavos: centavos(b.salarioBase), vigenciaInicio: b.vigenciaInicio, ...(opc(b.vigenciaFim) ? { vigenciaFim: b.vigenciaFim } : {}), fonte: b.fonte, justificativa: b.justificativa })) },
  "/colaboradores/lotacao": { campos: ["colaborador", "unidadeLotacao", "unidadeLotacaoNome", "centroCusto", "principal", "percentualRateioBp", "vigenciaInicio", "vigenciaFim", "justificativa"], fazer: ligada((n, c, b) => n.registrarLotacao(c, { colaboradorId: id(b.colaborador), unidadeLotacaoId: id(b.unidadeLotacao), unidadeLotacaoNome: b.unidadeLotacaoNome ?? null, centroCusto: b.centroCusto ?? null, principal: b.principal !== false && b.principal !== "false", ...(Number.isInteger(b.percentualRateioBp) ? { percentualRateioBp: b.percentualRateioBp } : {}), vigenciaInicio: b.vigenciaInicio, ...(opc(b.vigenciaFim) ? { vigenciaFim: b.vigenciaFim } : {}), justificativa: b.justificativa })) },
  "/colaboradores/ajuste-ponto": { campos: ["colaborador", "tipo", "marcacao", "novoMomento", "tipoMarcacao", "justificativa", "chave"], fazer: ligada((n, c, b) => n.ajustarPonto(c, { colaboradorId: id(b.colaborador), tipo: b.tipo, ...(opc(b.marcacao) ? { marcacaoId: id(b.marcacao) } : {}), ...(opc(b.novoMomento) ? { novoMomento: b.novoMomento } : {}), ...(opc(b.tipoMarcacao) ? { tipoMarcacao: b.tipoMarcacao } : {}), justificativa: b.justificativa, chave: b.chave })) },
  "/colaboradores/sincronizar": { campos: ["inicio", "fim", "modo", "chave"], fazer: ligada((n, c, b) => n.sincronizarPonto(c, { conector: conectorDoAmbiente(), inicio: b.inicio, fim: b.fim, modo: b.modo === "INCREMENTAL" ? "INCREMENTAL" : "MANUAL", chave: b.chave })) },
  "/colaboradores/consolidar": { campos: ["competencia"], fazer: ligada((n, c, b) => n.consolidarCompetencia(c, { competencia: b.competencia })) },
  "/colaboradores/folha/importar": { campos: ["competencia", "origem", "itens", "itensCsv", "arquivoNome", "justificativa"], fazer: ligada((n, c, b) => n.importarFolha(c, { competencia: b.competencia, origem: b.origem, itens: (Array.isArray(b.itens) ? b.itens : itensDoTexto(b.itensCsv)).slice(0, 5000).map((i) => ({ ...i, colaboradorId: id(i?.colaboradorId), valorCentavos: centavos(i?.valorCentavos) })), ...(opc(b.arquivoNome) ? { arquivoNome: b.arquivoNome } : {}), ...(opc(b.justificativa) ? { justificativa: b.justificativa } : {}) })) },
  "/colaboradores/folha/conferir": { campos: ["competencia"], fazer: ligada((n, c, b) => n.conferirFolha(c, { competencia: b.competencia })) },
  "/colaboradores/folha/justificar": { campos: ["folha", "chave", "justificativa"], fazer: ligada((n, c, b) => n.justificarDivergencia(c, { folhaId: id(b.folha), chave: String(b.chave ?? "").slice(0, 300), justificativa: b.justificativa })) },
  "/colaboradores/folha/aprovar": { campos: ["folha", "justificativa"], fazer: ligada((n, c, b) => n.aprovarFolha(c, { folhaId: id(b.folha), ...(opc(b.justificativa) ? { justificativa: b.justificativa } : {}) })) },
  "/colaboradores/folha/previa-obrigacoes": { campos: ["folha"], fazer: ligada((n, c, b) => n.previaDeObrigacoesDaFolha(c, { folhaId: id(b.folha) })) },
  "/colaboradores/beneficio": { campos: ["colaborador", "tipo", "competencia", "valor", "obrigacao", "parcela", "descricao"], fazer: ligada((n, c, b) => n.registrarBeneficio(c, { colaboradorId: id(b.colaborador), tipo: b.tipo, competencia: b.competencia, valorCentavos: centavos(b.valor), ...(opc(b.obrigacao) ? { obrigacaoId: id(b.obrigacao) } : {}), ...(Number.isInteger(b.parcela) ? { parcela: b.parcela } : {}), ...(opc(b.descricao) ? { descricao: b.descricao } : {}) })) },
  "/colaboradores/folha/fortes/previa": { campos: ["arquivoBase64", "arquivoNome", "nomeArquivo", "tipoMime", "esperados"], fazer: ligada(async (n, c, b) => { const bytes = bytesDe(b); return n.previaFolhaFortes(c, { paginas: await paginasDoPdf(bytes), bytes, esperados: esperadosDe(b.esperados) }); }) },
  "/colaboradores/folha/fortes/confirmar": { campos: ["arquivoBase64", "arquivoNome", "nomeArquivo", "tipoMime", "cnpjConfirmado", "competenciaConfirmada", "confirmacoes", "justificativa", "esperados"], fazer: ligada(async (n, c, b) => { const bytes = bytesDe(b); return n.confirmarFolhaFortes(c, { paginas: await paginasDoPdf(bytes), bytes, arquivoNome: nomeDe(b), cnpjConfirmado: b.cnpjConfirmado, competenciaConfirmada: b.competenciaConfirmada, confirmacoes: confirmacoesDe(b.confirmacoes), ...(opc(b.justificativa) ? { justificativa: b.justificativa } : {}), esperados: esperadosDe(b.esperados) }); }) },
  "/colaboradores/eventos/previa": { campos: ["arquivoBase64", "texto", "arquivoNome", "nomeArquivo", "tipoMime", "competenciaConfirmada"], fazer: ligada((n, c, b) => { const bytes = bytesDe(b); return n.previaEventosDp(c, { abas: abasDaPlanilha(bytes, nomeDe(b) ?? ""), bytes, competenciaConfirmada: opc(b.competenciaConfirmada) ?? null }); }) },
  "/colaboradores/eventos/confirmar": { campos: ["arquivoBase64", "texto", "arquivoNome", "nomeArquivo", "tipoMime", "aba", "competenciaConfirmada", "cnpjConfirmado", "confirmacoes", "justificativa"], fazer: ligada((n, c, b) => { const bytes = bytesDe(b); return n.confirmarEventosDp(c, { abas: abasDaPlanilha(bytes, nomeDe(b) ?? ""), bytes, aba: opc(b.aba) ?? null, arquivoNome: nomeDe(b), competenciaConfirmada: b.competenciaConfirmada, cnpjConfirmado: b.cnpjConfirmado ?? null, confirmacoes: confirmacoesDe(b.confirmacoes), ...(opc(b.justificativa) ? { justificativa: b.justificativa } : {}) }); }) },
  "/colaboradores/folha/distribuicao": { campos: ["competencia"], fazer: ligada((n, c, b) => n.distribuicaoDaFolha(c, { competencia: b.competencia })) },
  "/colaboradores/revelar": { campos: ["colaborador", "competencia", "motivo"], fazer: ligada((n, c, b) => n.revelarDadosSensiveis(c, { colaboradorId: id(b.colaborador), ...(opc(b.competencia) ? { competencia: b.competencia } : {}), motivo: b.motivo })) },
});
