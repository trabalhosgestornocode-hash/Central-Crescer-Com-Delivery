// Mapa registro do núcleo ⇄ tabela PostgreSQL (migração database/financeiro-v2/migracoes/0001_fundacao.sql).
// Cada campo relevante tem coluna TIPADA; o que não está mapeado vai para `extras` (jsonb) sem se perder.
//
// Tipos de coluna:
//   texto | uuid | inteiro | bool → como estão
//   centavos → BIGINT (trafega como texto e volta como inteiro seguro; nunca passa por ponto flutuante)
//   data     → DATE  ("AAAA-MM-DD")
//   instante → TIMESTAMPTZ (ISO-8601 UTC com milissegundos)
//   json     → JSONB
//   uuids    → UUID[]
//   fonte    → duas colunas: <coluna>_sistema e <coluna>_id_externo
import { TIPO } from "../../dominio/catalogos.js";

const c = (coluna, tipo = "texto") => Object.freeze({ coluna, tipo });

const COMUNS = Object.freeze({
  id: c("id", "uuid"),
  organizacaoId: c("organizacao_id", "uuid"),
  unidadeId: c("unidade_id", "uuid"),
  versao: c("versao", "inteiro"),
  criadoEm: c("criado_em", "instante"),
  criadoPor: c("criado_por", "uuid"),
  atualizadoEm: c("atualizado_em", "instante"),
  atualizadoPor: c("atualizado_por", "uuid"),
  chaveIdempotencia: c("chave_idempotencia"),
  impressao: c("impressao"),
});

const TITULO = {
  valorBaseCentavos: c("valor_base_centavos", "centavos"),
  liquidadoCentavos: c("liquidado_centavos", "centavos"),
  ajustesCentavos: c("ajustes_centavos", "centavos"),
  saldoCentavos: c("saldo_centavos", "centavos"),
  situacao: c("situacao"),
};

const tabela = (nome, campos) => Object.freeze({ tabela: nome, campos: Object.freeze({ ...COMUNS, ...campos }) });

export const ESQUEMA = Object.freeze({
  [TIPO.CONTA]: tabela("fv2_conta", { tipo: c("tipo"), nome: c("nome"), instituicao: c("instituicao"), ativa: c("ativa", "bool") }),
  [TIPO.CONTRAPARTE]: tabela("fv2_contraparte", { tipo: c("tipo"), nome: c("nome") }),
  [TIPO.CATEGORIA]: tabela("fv2_categoria", {
    codigo: c("codigo"), nome: c("nome"), classificacao: c("classificacao"), natureza: c("natureza"), paiId: c("pai_id", "uuid"),
    aceitaLancamento: c("aceita_lancamento", "bool"), exigeDocumento: c("exige_documento", "bool"), ativa: c("ativa", "bool"), doSistema: c("do_sistema", "bool"),
  }),
  [TIPO.DOCUMENTO]: tabela("fv2_documento", {
    origem: c("origem"), arquivoId: c("arquivo_id"), hashSha256: c("hash_sha256"), tipo: c("tipo"), competencia: c("competencia"),
    recebidoEm: c("recebido_em", "data"), substituiId: c("substitui_id", "uuid"), descricao: c("descricao"),
    versaoDocumento: c("versao_documento", "inteiro"), substituidoPorId: c("substituido_por_id", "uuid"), responsavelId: c("responsavel_id", "uuid"),
  }),
  [TIPO.LANCAMENTO]: tabela("fv2_lancamento", {
    situacao: c("situacao"), natureza: c("natureza"), valorCentavos: c("valor_centavos", "centavos"), moeda: c("moeda"),
    categoriaId: c("categoria_id", "uuid"), categoria: c("categoria_codigo"), classificacao: c("classificacao"), descricao: c("descricao"),
    dataOperacao: c("data_operacao", "data"), competencia: c("competencia"), fonte: c("fonte", "fonte"), canal: c("canal"),
    retidoNoRepasse: c("retido_no_repasse", "bool"), origem: c("origem", "json"),
  }),
  [TIPO.VENDA]: tabela("fv2_venda", {
    canal: c("canal"), dataVenda: c("data_venda", "data"), competencia: c("competencia"), brutoCentavos: c("bruto_centavos", "centavos"),
    pagoCentavos: c("pago_centavos", "centavos"), devolvidoCentavos: c("devolvido_centavos", "centavos"), moeda: c("moeda"),
    fonte: c("fonte", "fonte"), descricao: c("descricao"), lancamentoId: c("lancamento_id", "uuid"), situacao: c("situacao"),
    pagamentoParcial: c("pagamento_parcial", "bool"), pagamentos: c("pagamentos", "json"), pagamentoIds: c("pagamento_ids", "uuids"),
    descontosCentavos: c("descontos_centavos", "centavos"), composicao: c("composicao", "json"),
  }),
  [TIPO.PAGAMENTO_VENDA]: tabela("fv2_pagamento_venda", {
    vendaId: c("venda_id", "uuid"), indice: c("indice", "inteiro"), forma: c("forma"), processador: c("processador"),
    valorCentavos: c("valor_centavos", "centavos"), estornadoCentavos: c("estornado_centavos", "centavos"), moeda: c("moeda"),
    dataPagamento: c("data_pagamento", "data"), contaId: c("conta_id", "uuid"), recebivelId: c("recebivel_id", "uuid"),
    movimentacaoId: c("movimentacao_id", "uuid"), situacao: c("situacao"),
  }),
  [TIPO.OBRIGACAO]: tabela("fv2_obrigacao", {
    grupoId: c("grupo_id", "uuid"), lancamentoId: c("lancamento_id", "uuid"), contraparteId: c("contraparte_id", "uuid"), descricao: c("descricao"),
    moeda: c("moeda"), competencia: c("competencia"), dataEmissao: c("data_emissao", "data"), vencimento: c("vencimento", "data"),
    parcela: c("parcela", "json"), recorrencia: c("recorrencia", "json"), documentoIds: c("documento_ids", "uuids"), fonte: c("fonte", "fonte"), ...TITULO,
  }),
  [TIPO.RECEBIVEL]: tabela("fv2_recebivel", {
    processador: c("processador"), contraparteId: c("contraparte_id", "uuid"), canal: c("canal"), vendaId: c("venda_id", "uuid"),
    pagamentoId: c("pagamento_id", "uuid"), pagamentoIndice: c("pagamento_indice", "inteiro"), forma: c("forma"),
    brutoCentavos: c("bruto_centavos", "centavos"), moeda: c("moeda"), retencoes: c("retencoes", "json"), dataPrevista: c("data_prevista", "data"),
    competencia: c("competencia"), descricao: c("descricao"), documentoIds: c("documento_ids", "uuids"), fonte: c("fonte", "fonte"), ...TITULO,
  }),
  [TIPO.MOVIMENTACAO]: tabela("fv2_movimentacao", {
    contaId: c("conta_id", "uuid"), dataEfetiva: c("data_efetiva", "data"), sentido: c("sentido"), valorCentavos: c("valor_centavos", "centavos"),
    moeda: c("moeda"), natureza: c("natureza"), descricao: c("descricao"), documentoId: c("documento_id", "uuid"), fonte: c("fonte", "fonte"),
    transferenciaId: c("transferencia_id", "uuid"), pagamentoId: c("pagamento_id", "uuid"), estornoId: c("estorno_id", "uuid"),
    alocadoCentavos: c("alocado_centavos", "centavos"), situacao: c("situacao"), situacaoConciliacao: c("situacao_conciliacao"),
  }),
  [TIPO.LIQUIDACAO]: tabela("fv2_liquidacao", {
    movimentacaoId: c("movimentacao_id", "uuid"), alvoTipo: c("alvo_tipo"), alvoId: c("alvo_id", "uuid"), valorCentavos: c("valor_centavos", "centavos"),
    estornadoCentavos: c("estornado_centavos", "centavos"), dataEfetiva: c("data_efetiva", "data"), situacao: c("situacao"),
  }),
  [TIPO.TRANSFERENCIA]: tabela("fv2_transferencia", {
    contaOrigemId: c("conta_origem_id", "uuid"), contaDestinoId: c("conta_destino_id", "uuid"), valorCentavos: c("valor_centavos", "centavos"),
    moeda: c("moeda"), dataEfetiva: c("data_efetiva", "data"), descricao: c("descricao"), saidaId: c("saida_id", "uuid"),
    entradaId: c("entrada_id", "uuid"), fonte: c("fonte", "fonte"), situacao: c("situacao"),
  }),
  [TIPO.AJUSTE]: tabela("fv2_ajuste", {
    alvoTipo: c("alvo_tipo"), alvoId: c("alvo_id", "uuid"), valorCentavos: c("valor_centavos", "centavos"), motivo: c("motivo"),
    competencia: c("competencia"), documentoId: c("documento_id", "uuid"), lancamentoId: c("lancamento_id", "uuid"), estornoId: c("estorno_id", "uuid"),
  }),
  [TIPO.ESTORNO]: tabela("fv2_estorno", {
    alvoTipo: c("alvo_tipo"), alvoId: c("alvo_id", "uuid"), valorCentavos: c("valor_centavos", "centavos"), motivo: c("motivo"),
    justificativa: c("justificativa"), dataEfetiva: c("data_efetiva", "data"), documentoId: c("documento_id", "uuid"),
    lancamentoId: c("lancamento_id", "uuid"), movimentacaoId: c("movimentacao_id", "uuid"),
  }),
  [TIPO.VINCULO_DOCUMENTAL]: tabela("fv2_vinculo_documental", { documentoId: c("documento_id", "uuid"), registroTipo: c("registro_tipo"), registroId: c("registro_id", "uuid") }),
  [TIPO.CORRESPONDENCIA]: tabela("fv2_correspondencia", {
    ladoA: c("lado_a", "json"), ladoB: c("lado_b", "json"), evidenciaDocumentoIds: c("evidencia_documento_ids", "uuids"), justificativa: c("justificativa"),
    diferencaCentavos: c("diferenca_centavos", "centavos"), situacao: c("situacao"), responsavelId: c("responsavel_id", "uuid"),
    decididoEm: c("decidido_em", "instante"), justificativaDecisao: c("justificativa_decisao"),
    relacao: c("relacao"), regra: c("regra"), forca: c("forca"),
  }),
  [TIPO.IMPORTACAO]: tabela("fv2_importacao", {
    fonte: c("fonte"), tipoRelatorio: c("tipo_relatorio"), formato: c("formato"), documentoId: c("documento_id", "uuid"),
    periodoInicio: c("periodo_inicio", "data"), periodoFim: c("periodo_fim", "data"), estado: c("estado"), compatibilidade: c("compatibilidade"),
    previa: c("previa", "json"), impressaoPrevia: c("impressao_previa"), relatorio: c("relatorio", "json"),
    substituiImportacaoId: c("substitui_importacao_id", "uuid"), substituidaPorId: c("substituida_por_id", "uuid"),
    confirmadoPor: c("confirmado_por", "uuid"), confirmadoEm: c("confirmado_em", "instante"), justificativa: c("justificativa"),
  }),
  [TIPO.REGISTRO_FONTE]: tabela("fv2_registro_fonte", {
    importacaoId: c("importacao_id", "uuid"), documentoId: c("documento_id", "uuid"), fonte: c("fonte"), tipoRelatorio: c("tipo_relatorio"),
    tipoRegistro: c("tipo_registro"), idExterno: c("id_externo"), identificacao: c("identificacao"), linha: c("linha", "inteiro"),
    dataReferencia: c("data_referencia", "data"), competencia: c("competencia"), valorCentavos: c("valor_centavos", "centavos"),
    dados: c("dados", "json"), original: c("original", "json"), conferencia: c("conferencia"), situacao: c("situacao"),
    substituidoPorImportacaoId: c("substituido_por_importacao_id", "uuid"),
  }),
  [TIPO.PROPOSTA]: tabela("fv2_proposta", {
    operacao: c("operacao"), estado: c("estado"), fonte: c("fonte"), tipoRelatorio: c("tipo_relatorio"), importacaoId: c("importacao_id", "uuid"),
    documentoIds: c("documento_ids", "uuids"), registroIds: c("registro_ids", "uuids"), competencia: c("competencia"), dataOperacao: c("data_operacao", "data"),
    natureza: c("natureza"), valorCentavos: c("valor_centavos", "centavos"), categoriaSugerida: c("categoria_sugerida"), comando: c("comando", "json"),
    duplicidades: c("duplicidades", "json"), divergencias: c("divergencias", "json"), confianca: c("confianca"), justificativa: c("justificativa"),
    efeitos: c("efeitos", "json"), decididoPor: c("decidido_por", "uuid"), decididoEm: c("decidido_em", "instante"), substituidaPorId: c("substituida_por_id", "uuid"),
  }),
  [TIPO.DIVERGENCIA_FONTE]: tabela("fv2_divergencia_fonte", {
    tipo: c("tipo"), periodoInicio: c("periodo_inicio", "data"), periodoFim: c("periodo_fim", "data"), totais: c("totais", "json"),
    diferencaCentavos: c("diferenca_centavos", "centavos"), porDia: c("por_dia", "json"), atipicos: c("atipicos", "json"), explicacoes: c("explicacoes", "json"),
    estado: c("estado"), registroIds: c("registro_ids", "uuids"),
  }),
  [TIPO.CONCESSAO]: tabela("fv2_concessao", {
    usuarioId: c("usuario_id", "uuid"), acoes: c("acoes", "json"), situacao: c("situacao"), concedidoPor: c("concedido_por", "uuid"),
    justificativa: c("justificativa"),
  }),
  [TIPO.SALDO_CONTA]: tabela("fv2_saldo_conta", {
    contaId: c("conta_id", "uuid"), data: c("data", "data"), referencia: c("referencia"), valorCentavos: c("valor_centavos", "centavos"), documentoId: c("documento_id", "uuid"), observacao: c("observacao"),
  }),
  [TIPO.SESSAO_CAIXA]: tabela("fv2_sessao_caixa", {
    contaId: c("conta_id", "uuid"), situacao: c("situacao"), dataAbertura: c("data_abertura", "data"), saldoAberturaCentavos: c("saldo_abertura_centavos", "centavos"),
    observacao: c("observacao"), operacoes: c("operacoes", "json"), dataFechamento: c("data_fechamento", "data"), entradasCentavos: c("entradas_centavos", "centavos"),
    saidasCentavos: c("saidas_centavos", "centavos"), teoricoCentavos: c("teorico_centavos", "centavos"), contadoCentavos: c("contado_centavos", "centavos"),
    diferencaCentavos: c("diferenca_centavos", "centavos"), justificativa: c("justificativa"), fechadoPor: c("fechado_por", "uuid"), fechadoEm: c("fechado_em", "instante"),
  }),
  [TIPO.VERSAO_FECHAMENTO]: tabela("fv2_versao_fechamento", {
    competencia: c("competencia"), tipo: c("tipo"), numero: c("numero", "inteiro"), revisao: c("revisao", "inteiro"), metodologia: c("metodologia"),
    metodologiaVersao: c("metodologia_versao"), apuracao: c("apuracao", "json"), pendencias: c("pendencias", "json"), verificacoes: c("verificacoes", "json"),
    decididoPor: c("decidido_por", "uuid"), decididoEm: c("decidido_em", "instante"), justificativa: c("justificativa"),
  }),
  [TIPO.ATRIBUICAO_PENDENCIA]: tabela("fv2_atribuicao_pendencia", {
    competencia: c("competencia"), chave: c("chave"), responsavelId: c("responsavel_id", "uuid"), situacao: c("situacao"), dataRevisao: c("data_revisao", "data"),
    comentarios: c("comentarios", "json"), atribuidoPor: c("atribuido_por", "uuid"),
  }),
  [TIPO.CANAL_PROCESSADOR]: tabela("fv2_canal_processador", {
    papel: c("papel"), codigo: c("codigo"), codigoBase: c("codigo_base"), nome: c("nome"), situacao: c("situacao"), observacao: c("observacao"),
  }),
  [TIPO.CONFIGURACAO_UNIDADE]: tabela("fv2_configuracao_unidade", {
    nomeExibicao: c("nome_exibicao"), identificacaoEmpresa: c("identificacao_empresa"), situacao: c("situacao"), observacao: c("observacao"),
  }),
  // 0022: abertura financeira da unidade (competência de início e data de corte persistidas; uma por unidade).
  // 0025: fechamento manual de caixa (um por dia × caixa; conferência, sem efeito financeiro).
  [TIPO.FECHAMENTO_CAIXA]: tabela("fv2_fechamento_caixa", {
    data: c("data", "data"), caixa: c("caixa"), situacao: c("situacao"), dados: c("dados", "json"), observacao: c("observacao"),
  }),
  // 0026: entregadores próprios — estado da semana e retrato do fechamento por entregador.
  [TIPO.SEMANA_ENTREGADORES]: tabela("fv2_semana_entregadores", {
    semanaInicio: c("semana_inicio", "data"), semanaFim: c("semana_fim", "data"), situacao: c("situacao"), dados: c("dados", "json"),
  }),
  [TIPO.FECHAMENTO_ENTREGADOR]: tabela("fv2_fechamento_entregador", {
    semanaInicio: c("semana_inicio", "data"), semanaFim: c("semana_fim", "data"), vencimento: c("vencimento", "data"), entregadorChave: c("entregador_chave"),
    entregadorNome: c("entregador_nome"), obrigacaoId: c("obrigacao_id", "uuid"), valorCentavos: c("valor_centavos", "centavos"), entregas: c("entregas", "inteiro"),
    situacaoDocumental: c("situacao_documental"), dados: c("dados", "json"),
  }),
  [TIPO.EXTRA_ENTREGADOR]: tabela("fv2_extra_entregador", {
    entregadorChave: c("entregador_chave"), entregadorNome: c("entregador_nome"), dataServico: c("data_servico", "data"), semanaInicio: c("semana_inicio", "data"), descricao: c("descricao"),
    valorCentavos: c("valor_centavos", "centavos"), situacao: c("situacao"), obrigacaoId: c("obrigacao_id", "uuid"), movimentacaoId: c("movimentacao_id", "uuid"), dados: c("dados", "json"),
  }),
  // 0034: operação entre empresas — um registro por lado (DEVEDORA/CREDORA), ligados pelo vínculo.
  [TIPO.INTERCOMPANY]: tabela("fv2_intercompany", {
    vinculoId: c("vinculo_id", "uuid"), papel: c("papel"), contraparteOrganizacaoId: c("contraparte_organizacao_id", "uuid"), contraparteUnidadeId: c("contraparte_unidade_id", "uuid"),
    contraparteNome: c("contraparte_nome"), descricao: c("descricao"), dataPagamento: c("data_pagamento", "data"), valorCentavos: c("valor_centavos", "centavos"),
    reembolsadoCentavos: c("reembolsado_centavos", "centavos"), saldoCentavos: c("saldo_centavos", "centavos"), vencimento: c("vencimento", "data"), situacao: c("situacao"),
    obrigacaoId: c("obrigacao_id", "uuid"), movimentacaoId: c("movimentacao_id", "uuid"), documentoIds: c("documento_ids", "uuids"), liquidacoes: c("liquidacoes", "json"),
  }),
  // 0038 (Financeiro 3.0): envelope diário por dia × frente de caixa e movimentos do cofre (depósito / pagamento em espécie).
  [TIPO.ENVELOPE_CAIXA]: tabela("fv2_envelope_caixa", {
    data: c("data", "data"), caixa: c("caixa"), origem: c("origem"), fechamentoId: c("fechamento_id", "uuid"), declaradoCentavos: c("declarado_centavos", "centavos"),
    esperadoCentavos: c("esperado_centavos", "centavos"), conferidoCentavos: c("conferido_centavos", "centavos"), situacao: c("situacao"), dados: c("dados", "json"),
  }),
  [TIPO.MOVIMENTO_COFRE]: tabela("fv2_movimento_cofre", {
    tipo: c("tipo"), data: c("data", "data"), valorCentavos: c("valor_centavos", "centavos"), situacao: c("situacao"), alocacoes: c("alocacoes", "json"),
    documentoIds: c("documento_ids", "uuids"), contaDestinoId: c("conta_destino_id", "uuid"), liquidacaoId: c("liquidacao_id", "uuid"), obrigacaoId: c("obrigacao_id", "uuid"),
    descricao: c("descricao"), dados: c("dados", "json"),
  }),
  [TIPO.SANGRIA_CAIXA]: tabela("fv2_sangria_caixa", {
    data: c("data", "data"), caixa: c("caixa"), valorCentavos: c("valor_centavos", "centavos"), origem: c("origem"), destino: c("destino"),
    registroFonteId: c("registro_fonte_id", "uuid"), envelopeId: c("envelope_id", "uuid"), lancamentoId: c("lancamento_id", "uuid"),
    liquidacaoId: c("liquidacao_id", "uuid"), obrigacaoId: c("obrigacao_id", "uuid"), documentoIds: c("documento_ids", "uuids"), descricao: c("descricao"), dados: c("dados", "json"),
  }),
  // 0039 (Financeiro 3.0): despesa compartilhada — regra versionada e cobrança dividida (um registro por empresa participante).
  [TIPO.RELACAO_COMPARTILHADA]: tabela("fv2_relacao_compartilhada", {
    relacaoId: c("relacao_id", "uuid"), versaoRegra: c("versao_regra", "inteiro"), regraAnteriorId: c("regra_anterior_id", "uuid"), participantes: c("participantes", "json"),
    categoria: c("categoria"), fornecedorNome: c("fornecedor_nome"), fornecedorChave: c("fornecedor_chave"), tipoDivisao: c("tipo_divisao"), pagadora: c("pagadora", "json"),
    formaPagamento: c("forma_pagamento"), formaAcerto: c("forma_acerto"), vigenciaInicio: c("vigencia_inicio", "data"), vigenciaFim: c("vigencia_fim", "data"),
    situacao: c("situacao"), evidencias: c("evidencias", "json"), observacao: c("observacao"),
  }),
  [TIPO.COBRANCA_COMPARTILHADA]: tabela("fv2_cobranca_compartilhada", {
    cobrancaId: c("cobranca_id", "uuid"), relacaoId: c("relacao_id", "uuid"), regraId: c("regra_id", "uuid"), descricao: c("descricao"), categoria: c("categoria"),
    fornecedorNome: c("fornecedor_nome"), competencia: c("competencia"), dataEmissao: c("data_emissao", "data"), vencimento: c("vencimento", "data"),
    valorIntegralCentavos: c("valor_integral_centavos", "centavos"), partes: c("partes", "json"), residualCentavos: c("residual_centavos", "centavos"), modalidade: c("modalidade"),
    pagadora: c("pagadora", "json"), obrigacaoId: c("obrigacao_id", "uuid"), parteCentavos: c("parte_centavos", "centavos"), movimentacaoIntegralId: c("movimentacao_integral_id", "uuid"),
    antecipacaoIds: c("antecipacao_ids", "uuids"), intercompanyVinculoIds: c("intercompany_vinculo_ids", "uuids"), situacao: c("situacao"), evidencias: c("evidencias", "json"),
    divergencias: c("divergencias", "json"), conciliacoes: c("conciliacoes", "json"),
  }),
  // 0040 (Financeiro 3.0): COLABORADORES — o que não tem coluna própria vai para `extras` (jsonb).
  [TIPO.COLABORADOR]: tabela("fv2_colaborador", { nome: c("nome", "texto"), situacao: c("situacao", "texto"), documentoImpressao: c("documento_impressao", "texto"), admissao: c("admissao", "data"), desligamento: c("desligamento", "data"), retencaoAte: c("retencao_ate", "data") }),
  [TIPO.IDENTIFICADOR_EXTERNO]: tabela("fv2_identificador_externo", { colaboradorId: c("colaborador_id", "uuid"), tipo: c("tipo", "texto"), fonte: c("fonte", "texto"), valor: c("valor", "texto"), situacao: c("situacao", "texto") }),
  [TIPO.CONTRATO_COLABORADOR]: tabela("fv2_contrato_colaborador", { colaboradorId: c("colaborador_id", "uuid"), salarioBaseCentavos: c("salario_base_centavos", "centavos"), vigenciaInicio: c("vigencia_inicio", "data"), vigenciaFim: c("vigencia_fim", "data"), situacao: c("situacao", "texto") }),
  [TIPO.LOTACAO_COLABORADOR]: tabela("fv2_lotacao_colaborador", { colaboradorId: c("colaborador_id", "uuid"), unidadeLotacaoId: c("unidade_lotacao_id", "uuid"), centroCusto: c("centro_custo", "texto"), principal: c("principal", "bool"), vigenciaInicio: c("vigencia_inicio", "data"), vigenciaFim: c("vigencia_fim", "data"), situacao: c("situacao", "texto") }),
  [TIPO.JORNADA_PREVISTA]: tabela("fv2_jornada_prevista", { colaboradorId: c("colaborador_id", "uuid"), minutosPorDiaSemana: c("minutos_por_dia_semana", "json"), vigenciaInicio: c("vigencia_inicio", "data"), vigenciaFim: c("vigencia_fim", "data"), situacao: c("situacao", "texto") }),
  [TIPO.MARCACAO_PONTO]: tabela("fv2_marcacao_ponto", { colaboradorId: c("colaborador_id", "uuid"), momento: c("momento", "instante"), competencia: c("competencia", "texto"), fonte: c("fonte", "texto"), idExterno: c("id_externo", "texto"), revisao: c("revisao", "texto"), situacao: c("situacao", "texto"), unidadeJornadaId: c("unidade_jornada_id", "uuid") }),
  [TIPO.AJUSTE_PONTO]: tabela("fv2_ajuste_ponto", { colaboradorId: c("colaborador_id", "uuid"), tipo: c("tipo", "texto"), marcacaoId: c("marcacao_id", "uuid"), competencia: c("competencia", "texto"), justificativa: c("justificativa", "texto"), situacao: c("situacao", "texto") }),
  [TIPO.CONSOLIDADO_HORAS]: tabela("fv2_consolidado_horas", { colaboradorId: c("colaborador_id", "uuid"), competencia: c("competencia", "texto"), origem: c("origem", "texto"), totais: c("totais", "json") }),
  [TIPO.REGRA_TRABALHISTA]: tabela("fv2_regra_trabalhista", { tipo: c("tipo", "texto"), codigo: c("codigo", "texto"), fonte: c("fonte", "json"), parametros: c("parametros", "json"), vigenciaInicio: c("vigencia_inicio", "data"), vigenciaFim: c("vigencia_fim", "data"), situacao: c("situacao", "texto") }),
  [TIPO.RUBRICA_FOLHA]: tabela("fv2_rubrica_folha", { codigo: c("codigo", "texto"), natureza: c("natureza", "texto"), categoriaCodigo: c("categoria_codigo", "texto") }),
  [TIPO.FOLHA_COMPETENCIA]: tabela("fv2_folha_competencia", { competencia: c("competencia", "texto"), origem: c("origem", "texto"), versaoFolha: c("versao_folha", "inteiro"), versaoAnteriorId: c("versao_anterior_id", "uuid"), estado: c("estado", "texto"), itens: c("itens", "json"), importadaPor: c("importada_por", "uuid"), aprovadaPor: c("aprovada_por", "uuid") }),
  [TIPO.AJUSTE_RETROATIVO]: tabela("fv2_ajuste_retroativo", { folhaId: c("folha_id", "uuid"), competencia: c("competencia", "texto"), colaboradorId: c("colaborador_id", "uuid"), diferencaCentavos: c("diferenca_centavos", "centavos"), situacao: c("situacao", "texto") }),
  [TIPO.BENEFICIO_COLABORADOR]: tabela("fv2_beneficio_colaborador", { colaboradorId: c("colaborador_id", "uuid"), tipo: c("tipo", "texto"), competencia: c("competencia", "texto"), valorCentavos: c("valor_centavos", "centavos"), obrigacaoId: c("obrigacao_id", "uuid"), situacao: c("situacao", "texto") }),
  [TIPO.SINCRONIZACAO_PONTO]: tabela("fv2_sincronizacao_ponto", { fornecedor: c("fornecedor", "texto"), modo: c("modo", "texto"), situacao: c("situacao", "texto") }),
  [TIPO.CONSULTA_SENSIVEL]: tabela("fv2_consulta_sensivel", { colaboradorId: c("colaborador_id", "uuid"), competencia: c("competencia", "texto"), motivo: c("motivo", "texto") }),
  // 0041 (Financeiro 3.0, fase 3): gestão salarial contínua.
  [TIPO.VINCULO_EMPREGATICIO]: tabela("fv2_vinculo_empregaticio", { colaboradorId: c("colaborador_id", "uuid"), cnpj: c("cnpj", "texto"), nome: c("nome", "texto"), fonte: c("fonte", "texto"), situacao: c("situacao", "texto"), vigenciaInicio: c("vigencia_inicio", "data"), vigenciaFim: c("vigencia_fim", "data") }),
  [TIPO.EVENTO_COLABORADOR]: tabela("fv2_evento_colaborador", { colaboradorId: c("colaborador_id", "uuid"), tipo: c("tipo", "texto"), competencia: c("competencia", "texto"), inicio: c("inicio", "data"), fim: c("fim", "data"), segundos: c("segundos", "inteiro"), valorCentavos: c("valor_centavos", "centavos"), situacao: c("situacao", "texto") }),
  [TIPO.PROVISAO_SALARIAL]: tabela("fv2_provisao_salarial", { colaboradorId: c("colaborador_id", "uuid"), competencia: c("competencia", "texto"), situacao: c("situacao", "texto"), estado: c("estado", "texto"), brutoPrevistoCentavos: c("bruto_previsto_centavos", "centavos"), liquidoPrevistoCentavos: c("liquido_previsto_centavos", "centavos"), vencimentoLegal: c("vencimento_legal", "data"), dataOperacional: c("data_operacional", "data"), obrigacaoId: c("obrigacao_id", "uuid") }),
  [TIPO.EXPORTACAO_EVENTOS]: tabela("fv2_exportacao_eventos", { tipo: c("tipo", "texto"), competencia: c("competencia", "texto"), formato: c("formato", "texto"), versaoExportacao: c("versao_exportacao", "inteiro"), sha256: c("sha256", "texto"), situacao: c("situacao", "texto") }),
  [TIPO.CONEXAO_PONTO]: tabela("fv2_conexao_ponto", { fornecedor: c("fornecedor", "texto"), ambiente: c("ambiente", "texto"), baseUrl: c("base_url", "texto"), situacao: c("situacao", "texto") }),
  [TIPO.ESCALA_PONTO]: tabela("fv2_escala_ponto", { colaboradorId: c("colaborador_id", "uuid"), fonte: c("fonte", "texto"), colaboradorExterno: c("colaborador_externo", "texto"), data: c("data", "data"), tipo: c("tipo", "texto"), previstoSeg: c("previsto_segundos", "inteiro"), revisao: c("revisao", "texto"), situacao: c("situacao", "texto") }),
  [TIPO.CONFIG_BENEFICIO]: tabela("fv2_config_beneficio", { escopo: c("escopo", "texto"), colaboradorId: c("colaborador_id", "uuid"), tipo: c("tipo", "texto"), valorCentavos: c("valor_centavos", "centavos"), elegivel: c("elegivel", "bool"), aplicaATodos: c("aplica_a_todos", "bool"), deslocamentosPorDia: c("deslocamentos_por_dia", "inteiro"), vigenciaInicio: c("vigencia_inicio", "data"), vigenciaFim: c("vigencia_fim", "data") }),
  [TIPO.ESCALA_GESTAO]: tabela("fv2_escala_gestao", { competencia: c("competencia", "texto"), numero: c("numero", "inteiro"), nome: c("nome", "texto"), estado: c("estado", "texto"), origem: c("origem", "texto"), grade: c("grade", "json") }),
  [TIPO.ABERTURA]: tabela("fv2_abertura", {
    competenciaInicio: c("competencia_inicio"), dataDeCorte: c("data_de_corte", "data"), situacao: c("situacao"), observacao: c("observacao"),
  }),
  [TIPO.COMPETENCIA]: tabela("fv2_competencia", {
    competencia: c("competencia"), estado: c("estado"), metodologia: c("metodologia"), pendencias: c("pendencias", "json"),
    revisoes: c("revisoes", "inteiro"), decididoPor: c("decidido_por", "uuid"), decididoEm: c("decidido_em", "instante"),
  }),
});

export const HISTORICO = Object.freeze({
  tabela: "fv2_historico",
  campos: Object.freeze({
    id: c("id", "uuid"), organizacaoId: c("organizacao_id", "uuid"), unidadeId: c("unidade_id", "uuid"), registroTipo: c("registro_tipo"),
    registroId: c("registro_id", "uuid"), evento: c("evento"), antes: c("antes", "json"), depois: c("depois", "json"),
    justificativa: c("justificativa"), usuarioId: c("usuario_id", "uuid"), em: c("em", "instante"),
  }),
});
