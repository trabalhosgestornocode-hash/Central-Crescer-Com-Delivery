// CONTRATO INTERNO do ponto eletrônico (Financeiro 3.0 — Colaboradores). Independente do fornecedor.
//
// O fornecedor real ainda não entregou a documentação: NENHUM endpoint, campo ou formato dele está presumido aqui. Cada fornecedor
// ganha um ADAPTADOR que traduz a API dele para estes registros; o resto do sistema só conhece este contrato.
//
// Versão do contrato: subir a versão quando um campo mudar de significado. Registros trazem `versaoContrato`.
//
// Valores monetários: o contrato NÃO espera que o ponto calcule dinheiro. Se o fornecedor mandar algum valor, ele entra como
// `valorInformadoCentavos` (informativo, origem PONTO_EXTERNO) e nunca substitui a folha do DP.
// ponto-v2 (08/12/2026): durações em SEGUNDOS inteiros (a especificação em preparação no Swagger pede segundos; ponto-v1 usava
// minutos e perdia segundos). Campos *Min do v1 continuam aceitos e são convertidos EXATAMENTE (×60) — nunca o contrário.
export const VERSAO_CONTRATO_PONTO = "ponto-v2";

export const RECURSO = Object.freeze({
  COLABORADORES: "COLABORADORES", MARCACOES: "MARCACOES", JORNADAS: "JORNADAS", EVENTOS: "EVENTOS", TOTAIS: "TOTAIS",
  ESCALAS: "ESCALAS", // escala DIÁRIA (data a data), como o AvanteOne entrega (fase 4)
});
export const TIPO_EVENTO_PONTO = Object.freeze(["FALTA", "ATRASO", "SAIDA_ANTECIPADA", "HORA_EXTRA", "INTERVALO_IRREGULAR", "ABONO"]);

const ISO_COM_FUSO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/; // AvanteOne manda microssegundos
const instanteOk = (v) => typeof v === "string" && ISO_COM_FUSO.test(v) && Number.isFinite(Date.parse(v));
const bool = (v) => (v === true || v === false ? v : null);
const jsonOuNulo = (v) => (v == null ? null : Array.isArray(v) || typeof v === "object" ? JSON.parse(JSON.stringify(v)) : null);
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const SEG_DIA = 86400;
const txt = (v, max = 200) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);
const int = (v, min = 0) => (Number.isInteger(v) && v >= min ? v : null);

function erro(recurso, idExterno, campo, motivo) { return { recurso, idExterno: idExterno ?? null, campo, motivo }; }

/**
 * Valida e normaliza UM registro do adaptador. Devolve { registro } ou { erro } — um registro ruim não derruba o lote.
 * Colaborador:  { idExterno, nome, documento?, pis?, matricula?, unidadeExterna?, ativo, revisao? }
 * Marcação:     { idExterno, colaboradorExterno, momento (ISO COM fuso), tipo? ENTRADA|SAIDA|INDEFINIDA, unidadeExterna?, revisao,
 *                 removida?, origemMarcacao? (REP, APP, WEB...), motivoAlteracaoOrigem? }
 * Jornada:      { idExterno, colaboradorExterno, vigenciaInicio, vigenciaFim?, segundosPorDiaSemana: [7 inteiros dom..sáb], revisao? }
 * Evento:       { idExterno, colaboradorExterno, data, tipo (TIPO_EVENTO_PONTO), segundos, revisao, removido? }
 * Totais:       { colaboradorExterno, competencia, diaDeReferencia? (ENTRADA|SAIDA|DIVISAO — regra do fornecedor), trabalhadosSeg?,
 *                 noturnosRelogioSeg?, noturnosReduzidosSeg? (reais e reduzidas SEPARADAS), extras?: [{ percentualBp, segundos }]
 *                 (discriminadas por percentual, nunca somadas), faltasDias?, valorInformadoCentavos?, revisao }
 * Legado ponto-v1 (aceito): minutosPorDiaSemana, minutos, trabalhadosMin, noturnosMin, noturnosReduzidosMin, extrasMin.
 */
export function normalizarRegistro(recurso, r) {
  if (!r || typeof r !== "object") return { erro: erro(recurso, null, "*", "REGISTRO_INVALIDO") };
  const id = txt(r.idExterno, 120);
  switch (recurso) {
    case RECURSO.COLABORADORES:
      if (!id) return { erro: erro(recurso, null, "idExterno", "OBRIGATORIO") };
      if (!txt(r.nome)) return { erro: erro(recurso, id, "nome", "OBRIGATORIO") };
      return { registro: { idExterno: id, nome: r.nome.trim(), documento: txt(r.documento, 20), pis: txt(r.pis, 20), matricula: txt(r.matricula, 40), unidadeExterna: txt(r.unidadeExterna, 120), ativo: r.ativo !== false, revisao: txt(String(r.revisao ?? ""), 120),
        setor: txt(r.setor, 120), setorId: txt(r.setorId, 60), unidadeNome: txt(r.unidadeNome, 200), unidadeCnpj: txt(r.unidadeCnpj, 20), contratos: jsonOuNulo(r.contratos) } };
    case RECURSO.MARCACOES: {
      if (!id) return { erro: erro(recurso, null, "idExterno", "OBRIGATORIO") };
      if (!txt(r.colaboradorExterno, 120)) return { erro: erro(recurso, id, "colaboradorExterno", "OBRIGATORIO") };
      if (!instanteOk(r.momento)) return { erro: erro(recurso, id, "momento", "SEM_FUSO_OU_INVALIDO") };
      if (r.momentoOriginal != null && !instanteOk(r.momentoOriginal)) return { erro: erro(recurso, id, "momentoOriginal", "SEM_FUSO_OU_INVALIDO") };
      if (!txt(String(r.revisao ?? ""), 120)) return { erro: erro(recurso, id, "revisao", "OBRIGATORIO") };
      const tipo = ["ENTRADA", "SAIDA", "INDEFINIDA"].includes(r.tipo) ? r.tipo : "INDEFINIDA";
      return { registro: { idExterno: id, colaboradorExterno: r.colaboradorExterno.trim(), momento: new Date(r.momento).toISOString(), tipo, unidadeExterna: txt(r.unidadeExterna, 120), revisao: String(r.revisao), removida: r.removida === true, origemMarcacao: txt(r.origemMarcacao, 40), motivoAlteracaoOrigem: txt(r.motivoAlteracaoOrigem, 300),
        // Campos da origem preservados (AvanteOne): horário original × efetivo, ajuste, situação, validade e desabilitação.
        ...(r.momentoOriginal !== undefined || r.validaNaOrigem !== undefined ? { origem: {
          momentoOriginal: r.momentoOriginal == null ? null : new Date(r.momentoOriginal).toISOString(), momentoEfetivoTexto: r.momento, momentoOriginalTexto: r.momentoOriginal ?? null,
          ajustada: bool(r.ajustadaNaOrigem), fuso: txt(r.fuso, 60), situacao: txt(r.situacaoNaOrigem, 40), valida: bool(r.validaNaOrigem), desabilitada: bool(r.desabilitadaNaOrigem),
        } } : {}) } };
    }
    case RECURSO.JORNADAS:
      if (!id || !txt(r.colaboradorExterno, 120)) return { erro: erro(recurso, id, "colaboradorExterno", "OBRIGATORIO") };
      if (!DATA.test(String(r.vigenciaInicio))) return { erro: erro(recurso, id, "vigenciaInicio", "INVALIDO") };
    {
      const seg = Array.isArray(r.segundosPorDiaSemana) ? r.segundosPorDiaSemana : Array.isArray(r.minutosPorDiaSemana) ? r.minutosPorDiaSemana.map((m) => (int(m) == null ? m : m * 60)) : null;
      if (!seg || seg.length !== 7 || seg.some((m) => int(m) == null || m > 86400)) return { erro: erro(recurso, id, "segundosPorDiaSemana", "INVALIDO") };
      return { registro: { idExterno: id, colaboradorExterno: r.colaboradorExterno.trim(), vigenciaInicio: r.vigenciaInicio, vigenciaFim: DATA.test(String(r.vigenciaFim)) ? r.vigenciaFim : null, segundosPorDiaSemana: [...seg], minutosPorDiaSemana: seg.every((x) => x % 60 === 0) ? seg.map((x) => x / 60) : null, revisao: txt(String(r.revisao ?? ""), 120) } };
    }
    case RECURSO.EVENTOS:
      if (!id || !txt(r.colaboradorExterno, 120)) return { erro: erro(recurso, id, "colaboradorExterno", "OBRIGATORIO") };
      if (!DATA.test(String(r.data))) return { erro: erro(recurso, id, "data", "INVALIDO") };
      if (!TIPO_EVENTO_PONTO.includes(r.tipo)) return { erro: erro(recurso, id, "tipo", "DESCONHECIDO") };
    {
      const segundos = r.segundos != null ? int(r.segundos) : int(r.minutos) == null ? null : r.minutos * 60;
      if (segundos == null) return { erro: erro(recurso, id, "segundos", "INVALIDO") };
      return { registro: { idExterno: id, colaboradorExterno: r.colaboradorExterno.trim(), data: r.data, tipo: r.tipo, segundos, revisao: String(r.revisao ?? ""), removido: r.removido === true } };
    }
    case RECURSO.TOTAIS: {
      if (!txt(r.colaboradorExterno, 120)) return { erro: erro(recurso, null, "colaboradorExterno", "OBRIGATORIO") };
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(r.competencia))) return { erro: erro(recurso, r.colaboradorExterno, "competencia", "INVALIDO") };
      for (const k of ["trabalhadosSeg", "noturnosRelogioSeg", "noturnosReduzidosSeg", "trabalhadosMin", "noturnosMin", "noturnosReduzidosMin", "extrasMin", "faltasDias"]) if (r[k] != null && int(r[k]) == null) return { erro: erro(recurso, r.colaboradorExterno, k, "INVALIDO") };
      const s = (seg, min) => (r[seg] != null ? r[seg] : r[min] != null ? r[min] * 60 : null);
      let extras = null;
      if (r.extras != null) {
        if (!Array.isArray(r.extras) || r.extras.some((x) => int(x?.percentualBp) == null || int(x?.segundos) == null)) return { erro: erro(recurso, r.colaboradorExterno, "extras", "INVALIDO") };
        if (new Set(r.extras.map((x) => x.percentualBp)).size !== r.extras.length) return { erro: erro(recurso, r.colaboradorExterno, "extras", "PERCENTUAL_REPETIDO") };
        extras = r.extras.map((x) => ({ percentualBp: x.percentualBp, segundos: x.segundos }));
      } else if (r.extrasMin != null) extras = [{ percentualBp: null, segundos: r.extrasMin * 60 }]; // v1: sem percentual (conferência fica pendente)
      const diaDeReferencia = ["ENTRADA", "SAIDA", "DIVISAO"].includes(r.diaDeReferencia) ? r.diaDeReferencia : null;
      return { registro: { colaboradorExterno: r.colaboradorExterno.trim(), competencia: r.competencia, diaDeReferencia, trabalhadosSeg: s("trabalhadosSeg", "trabalhadosMin"), noturnosRelogioSeg: s("noturnosRelogioSeg", "noturnosMin"), noturnosReduzidosSeg: s("noturnosReduzidosSeg", "noturnosReduzidosMin"), extras, faltasDias: r.faltasDias ?? null,
        valorInformadoCentavos: int(r.valorInformadoCentavos) ?? null, valorInformativo: true, revisao: String(r.revisao ?? "") } };
    }
    case RECURSO.ESCALAS: {
      const col = txt(r.colaboradorExterno, 120);
      const chave = col && DATA.test(String(r.data)) ? `${col}:${r.data}` : null;
      if (!col) return { erro: erro(recurso, null, "colaboradorExterno", "OBRIGATORIO") };
      if (!DATA.test(String(r.data))) return { erro: erro(recurso, col, "data", "INVALIDO") };
      for (const k of ["previstoSeg", "intervaloTrabalhoSeg"]) if (r[k] != null && (int(r[k]) == null || r[k] > 2 * SEG_DIA)) return { erro: erro(recurso, chave, k, "INVALIDO") };
      if (!txt(String(r.revisao ?? ""), 120)) return { erro: erro(recurso, chave, "revisao", "OBRIGATORIO") };
      return { registro: { colaboradorExterno: col, data: r.data, fuso: txt(r.fuso, 60), tipo: txt(r.tipo, 60), escalaId: txt(r.escalaId, 60), origemEscala: txt(r.origemEscala, 60),
        intervalos: jsonOuNulo(r.intervalos), pausas: jsonOuNulo(r.pausas), intervaloTrabalhoSeg: r.intervaloTrabalhoSeg ?? null, contaPausas: bool(r.contaPausas),
        previstoSeg: r.previstoSeg ?? null, revisao: String(r.revisao) } };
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
