// CONTRATO INTERNO do ponto eletrônico (Financeiro 3.0 — Colaboradores). Independente do fornecedor.
//
// O fornecedor real ainda não entregou a documentação: NENHUM endpoint, campo ou formato dele está presumido aqui. Cada fornecedor
// ganha um ADAPTADOR que traduz a API dele para estes registros; o resto do sistema só conhece este contrato.
//
// Versão do contrato: subir a versão quando um campo mudar de significado. Registros trazem `versaoContrato`.
//
// Valores monetários: o contrato NÃO espera que o ponto calcule dinheiro. Se o fornecedor mandar algum valor, ele entra como
// `valorInformadoCentavos` (informativo, origem PONTO_EXTERNO) e nunca substitui a folha do DP.
export const VERSAO_CONTRATO_PONTO = "ponto-v1";

export const RECURSO = Object.freeze({
  COLABORADORES: "COLABORADORES", MARCACOES: "MARCACOES", JORNADAS: "JORNADAS", EVENTOS: "EVENTOS", TOTAIS: "TOTAIS",
});
export const TIPO_EVENTO_PONTO = Object.freeze(["FALTA", "ATRASO", "SAIDA_ANTECIPADA", "HORA_EXTRA", "INTERVALO_IRREGULAR", "ABONO"]);

const ISO_COM_FUSO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const txt = (v, max = 200) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);
const int = (v, min = 0) => (Number.isInteger(v) && v >= min ? v : null);

function erro(recurso, idExterno, campo, motivo) { return { recurso, idExterno: idExterno ?? null, campo, motivo }; }

/**
 * Valida e normaliza UM registro do adaptador. Devolve { registro } ou { erro } — um registro ruim não derruba o lote.
 * Colaborador:  { idExterno, nome, documento?, pis?, matricula?, unidadeExterna?, ativo, revisao? }
 * Marcação:     { idExterno, colaboradorExterno, momento (ISO COM fuso), tipo? ENTRADA|SAIDA|INDEFINIDA, unidadeExterna?, revisao,
 *                 removida?, origemMarcacao? (REP, APP, WEB...), motivoAlteracaoOrigem? }
 * Jornada:      { idExterno, colaboradorExterno, vigenciaInicio, vigenciaFim?, minutosPorDiaSemana: [7 inteiros dom..sáb], revisao? }
 * Evento:       { idExterno, colaboradorExterno, data, tipo (TIPO_EVENTO_PONTO), minutos, revisao, removido? }
 * Totais:       { colaboradorExterno, competencia, trabalhadosMin?, noturnosMin?, noturnosReduzidosMin?, extrasMin?, faltasDias?,
 *                 valorInformadoCentavos?, revisao }
 */
export function normalizarRegistro(recurso, r) {
  if (!r || typeof r !== "object") return { erro: erro(recurso, null, "*", "REGISTRO_INVALIDO") };
  const id = txt(r.idExterno, 120);
  switch (recurso) {
    case RECURSO.COLABORADORES:
      if (!id) return { erro: erro(recurso, null, "idExterno", "OBRIGATORIO") };
      if (!txt(r.nome)) return { erro: erro(recurso, id, "nome", "OBRIGATORIO") };
      return { registro: { idExterno: id, nome: r.nome.trim(), documento: txt(r.documento, 20), pis: txt(r.pis, 20), matricula: txt(r.matricula, 40), unidadeExterna: txt(r.unidadeExterna, 120), ativo: r.ativo !== false, revisao: txt(String(r.revisao ?? ""), 120) } };
    case RECURSO.MARCACOES: {
      if (!id) return { erro: erro(recurso, null, "idExterno", "OBRIGATORIO") };
      if (!txt(r.colaboradorExterno, 120)) return { erro: erro(recurso, id, "colaboradorExterno", "OBRIGATORIO") };
      if (typeof r.momento !== "string" || !ISO_COM_FUSO.test(r.momento) || !Number.isFinite(Date.parse(r.momento))) return { erro: erro(recurso, id, "momento", "SEM_FUSO_OU_INVALIDO") };
      if (!txt(String(r.revisao ?? ""), 120)) return { erro: erro(recurso, id, "revisao", "OBRIGATORIO") };
      const tipo = ["ENTRADA", "SAIDA", "INDEFINIDA"].includes(r.tipo) ? r.tipo : "INDEFINIDA";
      return { registro: { idExterno: id, colaboradorExterno: r.colaboradorExterno.trim(), momento: new Date(r.momento).toISOString(), tipo, unidadeExterna: txt(r.unidadeExterna, 120), revisao: String(r.revisao), removida: r.removida === true, origemMarcacao: txt(r.origemMarcacao, 40), motivoAlteracaoOrigem: txt(r.motivoAlteracaoOrigem, 300) } };
    }
    case RECURSO.JORNADAS:
      if (!id || !txt(r.colaboradorExterno, 120)) return { erro: erro(recurso, id, "colaboradorExterno", "OBRIGATORIO") };
      if (!DATA.test(String(r.vigenciaInicio))) return { erro: erro(recurso, id, "vigenciaInicio", "INVALIDO") };
      if (!Array.isArray(r.minutosPorDiaSemana) || r.minutosPorDiaSemana.length !== 7 || r.minutosPorDiaSemana.some((m) => int(m) == null || m > 1440)) return { erro: erro(recurso, id, "minutosPorDiaSemana", "INVALIDO") };
      return { registro: { idExterno: id, colaboradorExterno: r.colaboradorExterno.trim(), vigenciaInicio: r.vigenciaInicio, vigenciaFim: DATA.test(String(r.vigenciaFim)) ? r.vigenciaFim : null, minutosPorDiaSemana: [...r.minutosPorDiaSemana], revisao: txt(String(r.revisao ?? ""), 120) } };
    case RECURSO.EVENTOS:
      if (!id || !txt(r.colaboradorExterno, 120)) return { erro: erro(recurso, id, "colaboradorExterno", "OBRIGATORIO") };
      if (!DATA.test(String(r.data))) return { erro: erro(recurso, id, "data", "INVALIDO") };
      if (!TIPO_EVENTO_PONTO.includes(r.tipo)) return { erro: erro(recurso, id, "tipo", "DESCONHECIDO") };
      if (int(r.minutos) == null) return { erro: erro(recurso, id, "minutos", "INVALIDO") };
      return { registro: { idExterno: id, colaboradorExterno: r.colaboradorExterno.trim(), data: r.data, tipo: r.tipo, minutos: r.minutos, revisao: String(r.revisao ?? ""), removido: r.removido === true } };
    case RECURSO.TOTAIS: {
      if (!txt(r.colaboradorExterno, 120)) return { erro: erro(recurso, null, "colaboradorExterno", "OBRIGATORIO") };
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(r.competencia))) return { erro: erro(recurso, r.colaboradorExterno, "competencia", "INVALIDO") };
      const m = (k) => (r[k] == null ? null : int(r[k]));
      for (const k of ["trabalhadosMin", "noturnosMin", "noturnosReduzidosMin", "extrasMin", "faltasDias"]) if (r[k] != null && m(k) == null) return { erro: erro(recurso, r.colaboradorExterno, k, "INVALIDO") };
      return { registro: { colaboradorExterno: r.colaboradorExterno.trim(), competencia: r.competencia, trabalhadosMin: m("trabalhadosMin"), noturnosMin: m("noturnosMin"), noturnosReduzidosMin: m("noturnosReduzidosMin"), extrasMin: m("extrasMin"), faltasDias: m("faltasDias"),
        valorInformadoCentavos: int(r.valorInformadoCentavos) ?? null, valorInformativo: true, revisao: String(r.revisao ?? "") } };
    }
    default: return { erro: erro(recurso, id, "recurso", "DESCONHECIDO") };
  }
}

export function normalizarPagina(recurso, itens) {
  const registros = []; const erros = [];
  for (const r of Array.isArray(itens) ? itens : []) { const n = normalizarRegistro(recurso, r); if (n.erro) erros.push(n.erro); else registros.push(n.registro); }
  return { registros, erros };
}

/**
 * Interface que todo ADAPTADOR de fornecedor cumpre (cada método é opcional — o que a API não oferecer fica ausente):
 *   nome, versaoApi
 *   listar(recurso, { inicio?, fim?, desde?, cursor? }, transporte) → { itens, proximoCursor|null, marcaIncremental? }
 * O adaptador usa o TRANSPORTE (abaixo) para falar HTTP; nunca lê credencial direto.
 */
export const METODOS_DO_ADAPTADOR = Object.freeze(["nome", "listar"]);
