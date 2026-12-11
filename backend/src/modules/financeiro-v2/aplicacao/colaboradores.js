// COLABORADORES — aplicação (Financeiro 3.0, migração 0040). Espelho de dominio/colaboradores.js.
//
// Dentro do Financeiro de sempre (mesmo núcleo, escopo, concessões, histórico, RLS) — não é um sistema paralelo:
//   * a empresa EMPREGADORA é o escopo do registro (organização+unidade da sessão); a lotação, a unidade onde a jornada ocorreu e o
//     centro de custo são CAMPOS, não escopos — trabalho em outra unidade não move o vínculo;
//   * toda alteração é versionada no histórico do núcleo; nada se apaga;
//   * obrigações da folha: só PRÉVIA nesta fase (nenhuma conta a pagar, baixa ou lançamento é gravado);
//   * dados sensíveis (CPF, dados bancários) só cifrados, com impressão para busca; salários só aparecem pela leitura SENSÍVEL,
//     que exige a ação própria e deixa registro de cada consulta (CONSULTA_SENSIVEL).
import { CODIGO, falhar } from "../dominio/erros.js";
import { EVENTO_HISTORICO, TIPO } from "../dominio/catalogos.js";
import { ACAO, autorizar } from "../dominio/contexto.js";
import { exigirTexto, exigirUuid, semCamposDesconhecidos, uuidOpcional } from "../dominio/validacao.js";
import {
  ESTADO_FOLHA, FOLHA_EDITAVEL, FOLHA_FECHADA, ORIGEM_VALOR, SITUACAO_MARCACAO, SITUACAO_SINCRONIZACAO, TIPO_AJUSTE_PONTO, TIPO_BENEFICIO,
  TIPO_IDENTIFICADOR, agruparPor, conferirFontes, consolidarHoras, cpfValido, diasDaCompetencia, diferencasEntreVersoes, estimarVerbas, exigirTransicaoDaFolha,
  exigirVigencia, impressaoDosItens, lotacaoEm, lotadoNaUnidadeNoPeriodo, marcacoesEfetivas, presencaNaUnidade, mascararColaborador, mascararContrato, mascararCpf, normalizarNome,
  parearMarcacoes, previaDeObrigacoes, reconstruirJornadas, somenteDigitos, totaisDaFolha, validarItensDaFolha, validarRegra, vigenteEm,
} from "../dominio/colaboradores.js";
import { conferirColaborador, pacoteDaUnidade, totaisDaConferencia } from "../dominio/conferenciaSalarial.js";
import { resumoDaResolucao } from "../dominio/resolucaoPendencias.js";
import { CENARIOS, PACOTES, regrasUnificadas } from "../dominio/pacoteRegrasTrabalhistas.js";
import { RECURSO, VERSAO_CONTRATO_PONTO } from "../integracao/ponto/contrato.js";
import { operacoesDeImportacaoDaFolha } from "./importacaoFolha.js";
import { operacoesDeGestaoSalarial } from "./gestaoSalarial.js";
import { operacoesDeEscalasGestao } from "./escalasGestao.js";
import { escalasDoMotor } from "../dominio/escalasGestao.js";
import { operacoesDeAcompanhamento } from "./acompanhamento.js";
import { operacoesDeIntegracaoDoPonto } from "./integracaoPonto.js";

/**
 * Retenção (LGPD): NÃO há prazo genérico automático. O prazo depende das obrigações aplicáveis a cada dado (trabalhistas,
 * previdenciárias, FGTS, fiscais) e precisa ser validado com o contador/jurídico. Até lá, o desligado fica com retenção
 * "A_DEFINIR" e nenhuma anonimização é agendada.
 */
export const RETENCAO_ANOS_APOS_DESLIGAMENTO = null;
const ANTERIOR = (data) => new Date(Date.parse(`${data}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
const competenciaDe = (data) => String(data).slice(0, 7);
const exigirCompetencia = (c) => { diasDaCompetencia(c); return c; };

export function operacoesDeColaboradores(b, { cifra = null, cofre = null } = {}) {
  const lista = (tx, c, tipo, onde) => tx.listar(c, tipo, onde ? { onde } : undefined);
  const podeSensivel = (c) => c.permissoes.includes(ACAO.COLABORADORES_SENSIVEL);

  /** Leitura do módulo: financeiro_v2.ver + colaboradores_ver. */
  // 09/12 (0044): no modo de LEITURA POR LOTAÇÃO só as consultas marcadas (`permitirLeituraPorLotacao`) funcionam; as demais falham fechadas.
  const ler = (ctx, fn, permitirLeituraPorLotacao = false) => b.consultar(ctx, (c, tx) => {
    if (c.leituraPorLotacaoDe && !permitirLeituraPorLotacao) falhar(CODIGO.PERMISSAO_INSUFICIENTE, "A leitura por lotação só consulta equipe, perfil, ponto e jornada.", { motivo: "LEITURA_POR_LOTACAO" });
    autorizar(c, ACAO.COLABORADORES_VER); return fn(c, tx);
  });

  async function colaboradorOuFalhar(tx, c, id) { return b.obterOuFalhar(tx, c, TIPO.COLABORADOR, exigirUuid(id, "colaboradorId"), "Colaborador"); }

  /** Folha mais recente (não substituída) da competência e origem. */
  async function folhaAtual(tx, c, competencia, origem = ORIGEM_VALOR.FOLHA_OFICIAL) {
    const fs = (await lista(tx, c, TIPO.FOLHA_COMPETENCIA, { competencia })).filter((f) => f.origem === origem && f.estado !== ESTADO_FOLHA.SUBSTITUIDA);
    return fs.sort((x, y) => y.versaoFolha - x.versaoFolha)[0] ?? null;
  }
  async function exigirCompetenciaDePontoAberta(tx, c, competencia) {
    const f = await folhaAtual(tx, c, competencia);
    if (f && FOLHA_FECHADA.includes(f.estado)) {
      falhar(CODIGO.OPERACAO_INVALIDA, `A folha de ${competencia} já está ${f.estado}: a correção vira ajuste retroativo (nunca alteração silenciosa).`, { motivo: "FOLHA_FECHADA", competencia });
    }
  }

  // ── Cadastro ───────────────────────────────────────────────────────────────────────────────────────────────────────────

  async function cadastrarColaborador(ctx, entrada) {
    semCamposDesconhecidos(entrada, ["nome", "nomeSocial", "documento", "admissao", "cargoInicial", "dadosBancarios", "nascimento", "chave"], "colaborador");
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const nome = exigirTexto(entrada.nome, "nome", { max: 160 });
      const chave = exigirTexto(entrada.chave, "chave", { max: 120 });
      const existente = await tx.buscarPorChave(c, TIPO.COLABORADOR, `colaborador:${chave}`);
      if (existente) return mascararColaborador(existente, podeSensivel(c));
      let doc = {};
      if (entrada.documento != null || entrada.dadosBancarios != null || entrada.nascimento != null) {
        if (!cifra) falhar(CODIGO.OPERACAO_INVALIDA, "O cofre de dados pessoais não está configurado neste ambiente: CPF, nascimento e dados bancários não são gravados em claro.", { motivo: "SEM_CIFRA_DE_DADOS_PESSOAIS" });
        if (entrada.documento != null) {
          if (!cpfValido(entrada.documento)) falhar(CODIGO.ENTRADA_INVALIDA, "CPF inválido.", { campo: "documento" });
          const impressao = cifra.impressao(somenteDigitos(entrada.documento));
          const mesmo = (await lista(tx, c, TIPO.COLABORADOR, { documentoImpressao: impressao }))[0];
          if (mesmo) falhar(CODIGO.POSSIVEL_DUPLICIDADE, "Já existe colaborador com este CPF nesta empresa. Readmissão é um vínculo novo: informe outra chave e confirme no DP.", { colaboradorId: mesmo.id, motivo: "CPF_JA_CADASTRADO" });
          doc = { documentoImpressao: impressao, documentoCifrado: cifra.cifrar(somenteDigitos(entrada.documento)), documentoMascarado: mascararCpf(entrada.documento) };
        }
        if (entrada.dadosBancarios != null) doc.dadosBancariosCifrados = cifra.cifrar(JSON.stringify(entrada.dadosBancarios));
        if (entrada.nascimento != null) doc.nascimentoCifrado = cifra.cifrar(String(entrada.nascimento));
      }
      const admissao = entrada.admissao ?? null;
      if (admissao) exigirVigencia(admissao, null);
      const r = await b.criar(tx, c, TIPO.COLABORADOR, {
        chaveIdempotencia: `colaborador:${chave}`, nome, nomeNormalizado: normalizarNome(nome), nomeSocial: entrada.nomeSocial ?? null,
        situacao: "ATIVO", admissao, desligamento: null, retencaoAte: null, ...doc,
      });
      return mascararColaborador(r, podeSensivel(c));
    });
  }

  async function alterarSituacaoDoColaborador(ctx, { colaboradorId, situacao, data, justificativa }) {
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const col = await colaboradorOuFalhar(tx, c, colaboradorId);
      if (!["ATIVO", "AFASTADO", "DESLIGADO"].includes(situacao)) falhar(CODIGO.ENTRADA_INVALIDA, "Situação inválida.", { campo: "situacao" });
      exigirTexto(justificativa, "justificativa", { max: 500 });
      exigirVigencia(data, null);
      const extra = situacao === "DESLIGADO" ? { desligamento: data, retencaoAte: null, retencaoSituacao: "A_DEFINIR" } : {};
      return mascararColaborador(await b.alterar(tx, c, TIPO.COLABORADOR, col, { situacao, ...extra }, EVENTO_HISTORICO.MUDANCA_ESTADO, justificativa), podeSensivel(c));
    });
  }

  /** Identificador externo (ponto, DP, eSocial). Único por tipo+fonte+valor na empresa; nunca aponta para dois vínculos. */
  async function vincularIdentificador(ctx, { colaboradorId, tipo, fonte, valor }) {
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const col = await colaboradorOuFalhar(tx, c, colaboradorId);
      if (!TIPO_IDENTIFICADOR[tipo] || tipo === "CPF") falhar(CODIGO.ENTRADA_INVALIDA, "Tipo de identificador inválido (CPF fica no cadastro, cifrado).", { campo: "tipo" });
      const f = exigirTexto(fonte, "fonte", { max: 60 }).toUpperCase();
      const v = exigirTexto(valor, "valor", { max: 120 });
      const chave = `ident:${tipo}:${f}:${v}`;
      const ja = await tx.buscarPorChave(c, TIPO.IDENTIFICADOR_EXTERNO, chave);
      if (ja && ja.colaboradorId !== col.id) falhar(CODIGO.POSSIVEL_DUPLICIDADE, "Este identificador já pertence a outro colaborador.", { motivo: "IDENTIFICADOR_EM_USO", colaboradorId: ja.colaboradorId });
      if (ja) return ja;
      return b.criar(tx, c, TIPO.IDENTIFICADOR_EXTERNO, { chaveIdempotencia: chave, colaboradorId: col.id, tipo, fonte: f, valor: v, situacao: "ATIVO" });
    });
  }

  /** Versão nova com vigência; a versão aberta anterior (do mesmo agrupamento) é encerrada no dia anterior. Nada é reescrito. */
  async function novaVersao(tx, c, tipo, onde, dados, justificativa, agrupar = () => true) {
    exigirVigencia(dados.vigenciaInicio, dados.vigenciaFim ?? null);
    const versoes = (await lista(tx, c, tipo, onde)).filter((v) => v.situacao === "ATIVA" && agrupar(v));
    for (const v of versoes) {
      if (v.vigenciaInicio >= dados.vigenciaInicio) {
        falhar(CODIGO.OPERACAO_INVALIDA, "Já existe versão vigente a partir desta data ou depois: corrija pela versão seguinte (com justificativa), não por cima.", { motivo: "VIGENCIA_SOBREPOSTA", versaoId: v.id });
      }
      if (v.vigenciaFim == null || v.vigenciaFim >= dados.vigenciaInicio) await b.alterar(tx, c, tipo, v, { vigenciaFim: ANTERIOR(dados.vigenciaInicio) }, EVENTO_HISTORICO.SUBSTITUICAO, justificativa);
    }
    const versaoRegistro = versoes.reduce((m, v) => Math.max(m, v.versaoRegistro ?? 0), 0) + 1;
    return b.criar(tx, c, tipo, { ...dados, situacao: "ATIVA", versaoRegistro }, justificativa);
  }

  /** Contrato: cargo, salário e carga com vigência. Mudança no meio do mês = nova versão a partir do dia (a estimativa usa cada dia). */
  async function registrarContrato(ctx, e) {
    semCamposDesconhecidos(e, ["colaboradorId", "cargo", "salarioBaseCentavos", "tipoSalario", "cargaMensalHoras", "vigenciaInicio", "vigenciaFim", "fonte", "justificativa"], "contrato");
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const col = await colaboradorOuFalhar(tx, c, e.colaboradorId);
      if (!Number.isInteger(e.salarioBaseCentavos) || e.salarioBaseCentavos <= 0) falhar(CODIGO.ENTRADA_INVALIDA, "Salário base em centavos inteiros.", { campo: "salarioBaseCentavos" });
      if (e.cargaMensalHoras != null && !(Number.isInteger(e.cargaMensalHoras) && e.cargaMensalHoras >= 1 && e.cargaMensalHoras <= 440)) falhar(CODIGO.ENTRADA_INVALIDA, "Carga mensal em horas inteiras (1 a 440), conforme o documento.", { campo: "cargaMensalHoras" });
      const folha = await folhaAtual(tx, c, competenciaDe(e.vigenciaInicio));
      const retroativo = Boolean(folha && FOLHA_FECHADA.includes(folha.estado));
      const r = await novaVersao(tx, c, TIPO.CONTRATO_COLABORADOR, { colaboradorId: col.id }, {
        colaboradorId: col.id, cargo: exigirTexto(e.cargo, "cargo", { max: 120 }), salarioBaseCentavos: e.salarioBaseCentavos,
        tipoSalario: e.tipoSalario ?? "MENSAL", cargaMensalHoras: e.cargaMensalHoras ?? null, vigenciaInicio: e.vigenciaInicio, vigenciaFim: e.vigenciaFim ?? null,
        fonte: exigirTexto(e.fonte, "fonte", { max: 200 }), retroativo,
      }, exigirTexto(e.justificativa, "justificativa", { max: 500 }));
      return { ...mascararContrato(r, podeSensivel(c)), retroativo, ...(retroativo ? { aviso: "A folha desta competência já está fechada: a diferença aparece na conferência e vira ajuste retroativo." } : {}) };
    });
  }

  /**
   * Lotação: unidade de lotação + centro de custo, com vigência. `principal` = lotação de referência; outras lotações simultâneas
   * (trabalho em mais de uma unidade) aceitam `percentualRateioBp`. Transferência = nova principal (a anterior é encerrada).
   */
  async function registrarLotacao(ctx, e) {
    semCamposDesconhecidos(e, ["colaboradorId", "unidadeLotacaoId", "unidadeLotacaoNome", "centroCusto", "principal", "percentualRateioBp", "vigenciaInicio", "vigenciaFim", "justificativa"], "lotacao");
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const col = await colaboradorOuFalhar(tx, c, e.colaboradorId);
      const principal = e.principal !== false;
      const unidadeLotacaoId = exigirUuid(e.unidadeLotacaoId, "unidadeLotacaoId");
      return novaVersao(tx, c, TIPO.LOTACAO_COLABORADOR, { colaboradorId: col.id }, {
        colaboradorId: col.id, unidadeLotacaoId, unidadeLotacaoNome: e.unidadeLotacaoNome ?? null, centroCusto: e.centroCusto ?? null, principal,
        percentualRateioBp: e.percentualRateioBp ?? null, vigenciaInicio: e.vigenciaInicio, vigenciaFim: e.vigenciaFim ?? null,
      }, exigirTexto(e.justificativa, "justificativa", { max: 500 }), (v) => (principal ? v.principal : v.unidadeLotacaoId === unidadeLotacaoId && !v.principal));
    });
  }

  async function registrarJornada(ctx, e) {
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const col = await colaboradorOuFalhar(tx, c, e.colaboradorId);
      if (!Array.isArray(e.minutosPorDiaSemana) || e.minutosPorDiaSemana.length !== 7 || e.minutosPorDiaSemana.some((m) => !Number.isInteger(m) || m < 0 || m > 1440)) falhar(CODIGO.ENTRADA_INVALIDA, "Jornada prevista: 7 inteiros (minutos de domingo a sábado).", { campo: "minutosPorDiaSemana" });
      return novaVersao(tx, c, TIPO.JORNADA_PREVISTA, { colaboradorId: col.id }, { colaboradorId: col.id, minutosPorDiaSemana: [...e.minutosPorDiaSemana], escala: e.escala ?? null, origem: e.origem ?? "MANUAL", vigenciaInicio: e.vigenciaInicio, vigenciaFim: e.vigenciaFim ?? null }, e.justificativa ?? "Jornada prevista");
    });
  }

  // ── Regras trabalhistas ────────────────────────────────────────────────────────────────────────────────────────────────

  async function registrarRegraTrabalhista(ctx, regra) {
    return b.executar(ctx, ACAO.COLABORADORES_APROVAR_FOLHA, async (c, tx) => {
      const r = validarRegra(regra);
      const codigo = ["ENCARGO_PATRONAL", "VENCIMENTO"].includes(r.tipo) ? r.parametros.codigo
        : r.tipo === "CLASSIFICACAO_CONTABIL" ? (r.parametros.alvo === "CLASSE" ? `CLASSE:${r.parametros.classe}` : `DESCONTO:${String(r.parametros.rubrica).toUpperCase()}`) : null;
      return novaVersao(tx, c, TIPO.REGRA_TRABALHISTA, { tipo: r.tipo }, {
        tipo: r.tipo, codigo, descricao: r.descricao ?? null, fonte: r.fonte, parametros: r.parametros, vigenciaInicio: r.vigenciaInicio, vigenciaFim: r.vigenciaFim ?? null,
      }, exigirTexto(r.justificativa ?? `Regra ${r.tipo} — ${r.fonte.referencia}`, "justificativa", { max: 500 }), (v) => v.codigo === codigo);
    });
  }

  // ── Ponto ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

  async function mapaDeIdentificadores(tx, c, fonte) {
    const ids = (await lista(tx, c, TIPO.IDENTIFICADOR_EXTERNO, { tipo: "PONTO_EXTERNO" })).filter((i) => i.fonte === fonte && i.situacao === "ATIVO");
    return new Map(ids.map((i) => [i.valor, i.colaboradorId]));
  }

  /**
   * Grava marcações BRUTAS (do conector ou de arquivo), idempotente por fonte+id externo:
   *   nova → cria; mesma revisão → nada; revisão nova → ALTERA a mesma linha (o histórico guarda a anterior) e marca `alteradaNaOrigem`;
   *   removida na origem → REMOVIDA_NA_ORIGEM (a linha fica). Em competência com folha fechada, nada muda: vira pendência retroativa.
   */
  async function gravarMarcacoes(tx, c, fonte, registros, mapa, unidadesExternas = {}) {
    const saida = { novas: 0, revisadas: 0, removidas: 0, iguais: 0, semVinculo: [], emFolhaFechada: [] };
    const fechadas = new Map();
    for (const r of registros) {
      const colaboradorId = mapa.get(r.colaboradorExterno);
      if (!colaboradorId) { saida.semVinculo.push({ idExterno: r.idExterno, colaboradorExterno: r.colaboradorExterno }); continue; }
      const comp = competenciaDe(r.momento);
      if (!fechadas.has(comp)) { const f = await folhaAtual(tx, c, comp); fechadas.set(comp, Boolean(f && FOLHA_FECHADA.includes(f.estado))); }
      const chave = `ponto:${fonte}:${r.idExterno}`;
      const atual = await tx.buscarPorChave(c, TIPO.MARCACAO_PONTO, chave);
      const situacao = r.removida ? SITUACAO_MARCACAO.REMOVIDA_NA_ORIGEM : SITUACAO_MARCACAO.VALIDA;
      if (atual && atual.revisao === r.revisao && atual.situacao === situacao) { saida.iguais += 1; continue; }
      if (fechadas.get(comp)) { saida.emFolhaFechada.push({ idExterno: r.idExterno, competencia: comp }); continue; }
      const dados = { colaboradorId, momento: r.momento, tipo: r.tipo, unidadeJornadaId: unidadesExternas[r.unidadeExterna] ?? null, unidadeExterna: r.unidadeExterna, fonte, idExterno: r.idExterno, revisao: r.revisao, situacao, origemMarcacao: r.origemMarcacao, motivoAlteracaoOrigem: r.motivoAlteracaoOrigem, competencia: comp,
        // fase 4: campos da origem (horário original × efetivo, ajuste, situação, validade, desabilitação) — preservados, nunca descartados
        ...(r.origem ? { origem: r.origem } : {}) };
      if (!atual) { await b.criar(tx, c, TIPO.MARCACAO_PONTO, { chaveIdempotencia: chave, ...dados, alteradaNaOrigem: false }); saida.novas += 1; continue; }
      await b.alterar(tx, c, TIPO.MARCACAO_PONTO, atual, { ...dados, alteradaNaOrigem: true }, EVENTO_HISTORICO.CORRECAO, r.removida ? "Removida no sistema de ponto" : `Revisão ${r.revisao} no sistema de ponto`);
      if (r.removida) saida.removidas += 1; else saida.revisadas += 1;
    }
    return saida;
  }

  /** Importação manual de marcações já no contrato interno (arquivo do fornecedor convertido). */
  async function importarMarcacoes(ctx, { fonte, registros, unidadesExternas = {} }) {
    return b.executar(ctx, ACAO.COLABORADORES_CONFERIR, async (c, tx) => {
      const f = exigirTexto(fonte, "fonte", { max: 60 }).toUpperCase();
      const { normalizarPagina } = await import("../integracao/ponto/contrato.js");
      const n = normalizarPagina(RECURSO.MARCACOES, registros);
      const r = await gravarMarcacoes(tx, c, f, n.registros, await mapaDeIdentificadores(tx, c, f), unidadesExternas);
      return { ...r, errosDeRegistro: n.erros };
    });
  }

  /**
   * Sincronização pelo CONECTOR (manual ou incremental). A leitura externa acontece FORA da transação (rede não segura trava);
   * a gravação é atômica e idempotente. Cada execução vira um registro SINCRONIZACAO_PONTO (contagens, erros, marca incremental).
   */
  async function sincronizarPonto(ctx, { conector, inicio, fim, modo = "MANUAL", chave, unidadesExternas = {} }) {
    b.autorizarContexto(ctx, ACAO.COLABORADORES_CONFERIR);
    exigirVigencia(inicio, fim);
    const k = exigirTexto(chave, "chave", { max: 120 });
    let lido; let falha = null;
    try {
      const anterior = modo === "INCREMENTAL" ? await b.consultar(ctx, async (c, tx) => (await lista(tx, c, TIPO.SINCRONIZACAO_PONTO, { fornecedor: conector?.fornecedor ?? "?" })).filter((s) => s.marcaIncremental).sort((x, y) => y.criadoEm.localeCompare(x.criadoEm))[0] ?? null) : null;
      lido = await conector.buscar(RECURSO.MARCACOES, { inicio, fim, ...(anterior ? { desde: anterior.marcaIncremental } : {}) });
    } catch (e) { falha = { motivo: e.motivo ?? "ERRO", mensagem: String(e.message).slice(0, 300) }; }
    return b.executar(ctx, ACAO.COLABORADORES_CONFERIR, async (c, tx) => {
      const ja = await tx.buscarPorChave(c, TIPO.SINCRONIZACAO_PONTO, `sync:${k}`);
      if (ja) return ja;
      const fornecedor = conector?.fornecedor ?? "DESCONHECIDO";
      if (falha) return b.criar(tx, c, TIPO.SINCRONIZACAO_PONTO, { chaveIdempotencia: `sync:${k}`, fornecedor, modo, inicio, fim, situacao: SITUACAO_SINCRONIZACAO.FALHOU, versaoContrato: VERSAO_CONTRATO_PONTO, falha, resumo: {}, erros: [], marcaIncremental: null });
      const r = await gravarMarcacoes(tx, c, fornecedor, lido.registros, await mapaDeIdentificadores(tx, c, fornecedor), unidadesExternas);
      const erros = [...lido.erros, ...r.semVinculo.map((s) => ({ ...s, motivo: "COLABORADOR_NAO_VINCULADO" }))];
      return b.criar(tx, c, TIPO.SINCRONIZACAO_PONTO, {
        chaveIdempotencia: `sync:${k}`, fornecedor, modo, inicio, fim, versaoContrato: VERSAO_CONTRATO_PONTO,
        situacao: erros.length ? SITUACAO_SINCRONIZACAO.CONCLUIDA_COM_ERROS : SITUACAO_SINCRONIZACAO.CONCLUIDA,
        resumo: { paginas: lido.paginas, lidos: lido.registros.length, novas: r.novas, revisadas: r.revisadas, removidas: r.removidas, iguais: r.iguais, emFolhaFechada: r.emFolhaFechada.length },
        // O cursor incremental SÓ avança quando a leitura foi completa e sem erro de registro/vínculo; parcial guarda a marca lida
        // à parte (marcaLida), para diagnóstico, e a próxima incremental recomeça da última marca boa.
        erros: erros.slice(0, 500), marcaIncremental: !erros.length && lido.completo !== false ? lido.marcaIncremental ?? null : null, marcaLida: lido.marcaIncremental ?? null, falha: null,
      });
    });
  }

  /** Ajuste de ponto: nunca apaga a marcação bruta; exige justificativa; bloqueado em competência com folha fechada. */
  async function ajustarPonto(ctx, e) {
    semCamposDesconhecidos(e, ["colaboradorId", "tipo", "marcacaoId", "novoMomento", "tipoMarcacao", "unidadeJornadaId", "justificativa", "evidencia", "chave"], "ajuste");
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const col = await colaboradorOuFalhar(tx, c, e.colaboradorId);
      if (!TIPO_AJUSTE_PONTO[e.tipo]) falhar(CODIGO.ENTRADA_INVALIDA, "Tipo de ajuste inválido.", { campo: "tipo" });
      const justificativa = exigirTexto(e.justificativa, "justificativa", { max: 500 });
      let marcacao = null;
      if (e.tipo !== "INCLUIR") {
        marcacao = await b.obterOuFalhar(tx, c, TIPO.MARCACAO_PONTO, exigirUuid(e.marcacaoId, "marcacaoId"), "Marcação");
        if (marcacao.colaboradorId !== col.id) falhar(CODIGO.ENTRADA_INVALIDA, "A marcação é de outro colaborador.", { campo: "marcacaoId" });
      }
      if (["INCLUIR", "ALTERAR_HORARIO"].includes(e.tipo) && !Number.isFinite(Date.parse(e.novoMomento))) falhar(CODIGO.ENTRADA_INVALIDA, "Informe o novo horário (ISO com fuso).", { campo: "novoMomento" });
      const momento = e.novoMomento ? new Date(e.novoMomento).toISOString() : marcacao.momento;
      await exigirCompetenciaDePontoAberta(tx, c, competenciaDe(momento));
      const chave = `ajuste-ponto:${exigirTexto(e.chave, "chave", { max: 120 })}`;
      const ja = await tx.buscarPorChave(c, TIPO.AJUSTE_PONTO, chave);
      if (ja) return ja;
      return b.criar(tx, c, TIPO.AJUSTE_PONTO, {
        chaveIdempotencia: chave, colaboradorId: col.id, tipo: e.tipo, marcacaoId: marcacao?.id ?? null, novoMomento: e.novoMomento ? momento : null,
        tipoMarcacao: e.tipoMarcacao ?? null, unidadeJornadaId: uuidOpcional(e.unidadeJornadaId, "unidadeJornadaId") ?? null, competencia: competenciaDe(momento),
        justificativa, evidencia: e.evidencia ?? null, situacao: "ATIVO",
      }, justificativa);
    });
  }

  /**
   * Escala da gestão que alimenta o motor: a da unidade onde a pessoa TRABALHA. Em leitura por lotação (cadastro em outra unidade/empresa) a escala
   * da origem NUNCA é usada — vale a da unidade que consulta, passada pela camada de integração (`grades`: { colaboradorId → grade }); sem ela, só o ponto.
   */
  /**
   * ESCALA ÚNICA DO MOTOR por pessoa e por DIA: a da unidade onde a pessoa está LOTADA naquele dia.
   *  - Leitura por lotação (consulta da unidade de lotação): a escala da unidade que consulta (`grades`, passada pela camada de integração); a da origem NUNCA vale.
   *  - Escopo da empregadora: dia com lotação vigente em OUTRA unidade usa a escala aprovada DESSA unidade (`gradesDeLotacao`: { unidadeId → { colaboradorId → grade } },
   *    obtida pela camada de integração com a autorização da própria pessoa nas duas unidades — nada é gravado nem copiado). A escala da empregadora NUNCA substitui
   *    a da lotação: sem a escala da outra unidade, o dia fica sem escala da gestão (fica o ponto) e a ausência é sinalizada (`indisponivelEm`).
   *  - Dia sem lotação em outra unidade (ou lotada aqui): a escala aprovada desta unidade.
   * Várias lotações no mesmo dia: vale a principal; sem principal, só se houver uma (senão o dia fica sem escala — pendência, nada é presumido).
   */
  const gradeEfetiva = async (tx, c, competencia, colaboradorId, { grades = null, gradesDeLotacao = null, lotacoes = null } = {}) => {
    if (c.leituraPorLotacaoDe) return { grade: grades?.[colaboradorId] ?? null, indisponivelEm: [] };
    const propria = (await lista(tx, c, TIPO.ESCALA_GESTAO, { competencia })).find((e) => e.estado === "APROVADA")?.grade?.[colaboradorId] ?? null;
    const ls = (lotacoes ?? await lista(tx, c, TIPO.LOTACAO_COLABORADOR, { colaboradorId })).filter((l) => l.situacao !== "CANCELADA" && l.unidadeLotacaoId);
    if (!ls.some((l) => l.unidadeLotacaoId !== c.unidadeId)) return { grade: propria, indisponivelEm: [] };
    const dias = diasDaCompetencia(competencia);
    const grade = {}; const faltando = new Map();
    for (const dia of dias) {
      const cobre = ls.filter((l) => l.vigenciaInicio <= dia && (l.vigenciaFim == null || l.vigenciaFim >= dia));
      const escolhida = cobre.length === 1 ? cobre[0] : cobre.find((l) => l.principal) ?? null;
      if (!cobre.length) { if (propria?.[dia]) grade[dia] = propria[dia]; continue; }
      if (!escolhida) continue;
      if (escolhida.unidadeLotacaoId === c.unidadeId) { if (propria?.[dia]) grade[dia] = propria[dia]; continue; }
      const daUnidade = gradesDeLotacao?.[escolhida.unidadeLotacaoId];
      if (!daUnidade) { faltando.set(escolhida.unidadeLotacaoId, (faltando.get(escolhida.unidadeLotacaoId) ?? 0) + 1); continue; }
      const d = daUnidade[colaboradorId]?.[dia]; if (d) grade[dia] = d;
    }
    return { grade, indisponivelEm: [...faltando].map(([unidadeLotacaoId, nDias]) => ({ unidadeLotacaoId, dias: nDias })) };
  };
  async function dadosDePonto(tx, c, competencia, colaboradorId, opcoes = {}) {
    const [marcacoes, ajustes, jornadas, escalas] = await Promise.all([
      lista(tx, c, TIPO.MARCACAO_PONTO, { colaboradorId }), lista(tx, c, TIPO.AJUSTE_PONTO, { colaboradorId }), lista(tx, c, TIPO.JORNADA_PREVISTA, { colaboradorId }),
      lista(tx, c, TIPO.ESCALA_PONTO, { colaboradorId }),
    ]);
    // Inclui o último dia do mês anterior e o primeiro do seguinte: jornada que atravessa a meia-noite é do dia da ENTRADA.
    const [a, m] = competencia.split("-").map(Number);
    const ini = new Date(Date.UTC(a, m - 1, 0)).toISOString().slice(0, 10); const fim = new Date(Date.UTC(a, m, 2)).toISOString().slice(0, 10);
    const { grade, indisponivelEm } = await gradeEfetiva(tx, c, competencia, colaboradorId, opcoes); // escala aprovada pela gestão (da unidade onde trabalha) alimenta o motor
    return { marcacoes: marcacoes.filter((x) => x.momento.slice(0, 10) >= ini && x.momento.slice(0, 10) <= fim), ajustes, jornadas, escalas: escalasDoMotor({ gestao: grade, ponto: escalas.filter((e) => e.data.slice(0, 7) === competencia) }), indisponivelEm };
  }

  /** Consolida horas da competência (por colaborador) e grava/atualiza CONSOLIDADO_HORAS — sempre recalculável, com versão. */
  async function consolidarCompetencia(ctx, { competencia, gradesDeLotacao = null }) {
    return b.executar(ctx, ACAO.COLABORADORES_CONFERIR, async (c, tx) => {
      exigirCompetencia(competencia);
      const regras = await lista(tx, c, TIPO.REGRA_TRABALHISTA);
      const cols = (await lista(tx, c, TIPO.COLABORADOR)).filter((x) => x.situacao !== "DESLIGADO" || (x.desligamento ?? "") >= `${competencia}-01`);
      const saida = [];
      for (const col of cols) {
        const { indisponivelEm, ...d } = await dadosDePonto(tx, c, competencia, col.id, { gradesDeLotacao });
        const cons = consolidarHoras({ competencia, ...d, regras });
        // Escala da unidade de lotação não disponível a este processamento: a escala da empregadora NÃO a substitui; fica registrado para refazer com a autorização das duas unidades.
        for (const f of indisponivelEm) cons.inconsistencias = [...(cons.inconsistencias ?? []), { tipo: "ESCALA_DA_LOTACAO_INDISPONIVEL", unidadeLotacaoId: f.unidadeLotacaoId, dias: f.dias }];
        const chave = `consolidado:${competencia}:${col.id}:${ORIGEM_VALOR.MARCACOES}`;
        const atual = await tx.buscarPorChave(c, TIPO.CONSOLIDADO_HORAS, chave);
        const dados = { colaboradorId: col.id, competencia, origem: ORIGEM_VALOR.MARCACOES, totais: cons.totais, detalhe: cons.detalhe, inconsistencias: cons.inconsistencias, completo: cons.completo };
        saida.push(atual ? (JSON.stringify(atual.totais) === JSON.stringify(cons.totais) && JSON.stringify(atual.inconsistencias) === JSON.stringify(cons.inconsistencias) ? atual : await b.alterar(tx, c, TIPO.CONSOLIDADO_HORAS, atual, dados, EVENTO_HISTORICO.CORRECAO, "Reconsolidação"))
          : await b.criar(tx, c, TIPO.CONSOLIDADO_HORAS, { chaveIdempotencia: chave, ...dados }));
      }
      return { competencia, colaboradores: saida.length, consolidados: saida };
    });
  }

  /** Totais informados pelo sistema de ponto (minutos; valores só informativos), gravados como CONSOLIDADO_HORAS de origem PONTO_EXTERNO. */
  async function registrarTotaisDoPonto(ctx, { fonte, registros }) {
    return b.executar(ctx, ACAO.COLABORADORES_CONFERIR, async (c, tx) => {
      const f = exigirTexto(fonte, "fonte", { max: 60 }).toUpperCase();
      const { normalizarPagina } = await import("../integracao/ponto/contrato.js");
      const n = normalizarPagina(RECURSO.TOTAIS, registros);
      const mapa = await mapaDeIdentificadores(tx, c, f);
      const gravados = []; const erros = [...n.erros];
      for (const r of n.registros) {
        const colaboradorId = mapa.get(r.colaboradorExterno);
        if (!colaboradorId) { erros.push({ recurso: "TOTAIS", idExterno: r.colaboradorExterno, motivo: "COLABORADOR_NAO_VINCULADO" }); continue; }
        const chave = `consolidado:${r.competencia}:${colaboradorId}:${ORIGEM_VALOR.PONTO_EXTERNO}`;
        const atual = await tx.buscarPorChave(c, TIPO.CONSOLIDADO_HORAS, chave);
        const somaExtras = r.extras ? r.extras.reduce((t, x) => t + x.segundos, 0) : null;
        const totais = {
          trabalhadosSeg: r.trabalhadosSeg, noturnosRelogioSeg: r.noturnosRelogioSeg, noturnosReduzidosSeg: r.noturnosReduzidosSeg, extras: r.extras, extrasSeg: somaExtras, diaDeReferencia: r.diaDeReferencia,
          trabalhadosMin: r.trabalhadosSeg == null ? null : Math.floor(r.trabalhadosSeg / 60), noturnosRelogioMin: r.noturnosRelogioSeg == null ? null : Math.floor(r.noturnosRelogioSeg / 60), extrasMin: somaExtras == null ? null : Math.floor(somaExtras / 60), diasFalta: r.faltasDias,
        };
        const dados = { colaboradorId, competencia: r.competencia, origem: ORIGEM_VALOR.PONTO_EXTERNO, totais, detalhe: [], inconsistencias: [], completo: true, revisaoOrigem: r.revisao, valorInformadoCentavos: r.valorInformadoCentavos };
        if (atual && atual.revisaoOrigem === r.revisao) { gravados.push(atual); continue; }
        gravados.push(atual ? await b.alterar(tx, c, TIPO.CONSOLIDADO_HORAS, atual, dados, EVENTO_HISTORICO.CORRECAO, `Revisão ${r.revisao} do ponto`) : await b.criar(tx, c, TIPO.CONSOLIDADO_HORAS, { chaveIdempotencia: chave, ...dados }));
      }
      return { gravados: gravados.length, erros };
    });
  }

  // ── Folha ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Importa uma folha (oficial do DP ou verbas informadas pelo DP) da competência:
   *   * mesma impressão da versão atual → idempotente (nada muda);
   *   * versão atual ainda editável → nova versão substitui (a anterior fica SUBSTITUIDA, com histórico);
   *   * versão atual APROVADA → exige justificativa; nasce a versão seguinte com as diferenças (a aprovada só é substituída quando a nova
   *     for aprovada);
   *   * versão atual CONTABILIZADA → nada é substituído: as diferenças viram AJUSTES RETROATIVOS pendentes.
   */
  async function importarFolha(ctx, e) {
    semCamposDesconhecidos(e, ["competencia", "origem", "itens", "arquivoNome", "justificativa"], "folha");
    return b.executar(ctx, ACAO.COLABORADORES_CONFERIR, (c, tx) => gravarFolha(tx, c, e));
  }

  /** Núcleo da importação (mesma regra de versão para a digitação, o PDF do Fortes e o relatório de eventos). `extras`: documento etc. */
  async function gravarFolha(tx, c, e) {
    {
      const competencia = exigirCompetencia(e.competencia);
      const origem = e.origem ?? ORIGEM_VALOR.FOLHA_OFICIAL;
      if (![ORIGEM_VALOR.FOLHA_OFICIAL, ORIGEM_VALOR.DP].includes(origem)) falhar(CODIGO.ENTRADA_INVALIDA, "Origem da folha: FOLHA_OFICIAL ou DP.", { campo: "origem" });
      const itens = validarItensDaFolha(e.itens);
      for (const id of new Set(itens.map((i) => i.colaboradorId))) await colaboradorOuFalhar(tx, c, id);
      const impressao = impressaoDosItens(itens);
      const atual = await folhaAtual(tx, c, competencia, origem);
      if (atual && atual.impressaoItens === impressao) return { folha: atual, idempotente: true };
      const diferencas = atual ? diferencasEntreVersoes(atual.itens, itens) : [];
      if (atual?.estado === ESTADO_FOLHA.CONTABILIZADA) {
        const justificativa = exigirTexto(e.justificativa, "justificativa", { max: 500 });
        const ajustes = [];
        for (const d of diferencas) {
          const chave = `retroativo:${atual.id}:${d.colaboradorId}:${d.rubrica}:${d.natureza}:${impressao.length}:${d.diferencaCentavos}`;
          ajustes.push((await tx.buscarPorChave(c, TIPO.AJUSTE_RETROATIVO, chave)) ?? await b.criar(tx, c, TIPO.AJUSTE_RETROATIVO, { chaveIdempotencia: chave, folhaId: atual.id, competencia, competenciaPagamento: null, ...d, situacao: "PENDENTE", justificativa }, justificativa));
        }
        return { folha: atual, ajustesRetroativos: ajustes };
      }
      if (atual && FOLHA_FECHADA.includes(atual.estado)) exigirTexto(e.justificativa, "justificativa", { max: 500 });
      if (atual && FOLHA_EDITAVEL.includes(atual.estado)) await b.alterar(tx, c, TIPO.FOLHA_COMPETENCIA, atual, { estado: ESTADO_FOLHA.SUBSTITUIDA }, EVENTO_HISTORICO.SUBSTITUICAO, e.justificativa ?? "Reimportação");
      const nova = await b.criar(tx, c, TIPO.FOLHA_COMPETENCIA, {
        competencia, origem, versaoFolha: (atual?.versaoFolha ?? 0) + 1, versaoAnteriorId: atual?.id ?? null, estado: ESTADO_FOLHA.IMPORTADA,
        itens, impressaoItens: impressao, totais: totaisDaFolha(itens), arquivoNome: e.arquivoNome ?? null, importadaPor: c.usuarioId,
        diferencasDaVersaoAnterior: diferencas, divergencias: [], aprovadaPor: null, aprovadaEm: null, ...(e.extras ?? {}),
      }, e.justificativa ?? null);
      return { folha: nova, idempotente: false, diferencas };
    }
  }

  async function folhaOuFalhar(tx, c, id) { return b.obterOuFalhar(tx, c, TIPO.FOLHA_COMPETENCIA, exigirUuid(id, "folhaId"), "Folha"); }

  /** Itens de comparação de cada fonte disponível para a competência. */
  async function fontesDaCompetencia(tx, c, competencia) {
    const fontes = [];
    const oficial = await folhaAtual(tx, c, competencia, ORIGEM_VALOR.FOLHA_OFICIAL);
    const dp = await folhaAtual(tx, c, competencia, ORIGEM_VALOR.DP);
    const comoItens = (f) => f.itens.filter((i) => i.natureza === "PROVENTO" || i.natureza === "DESCONTO").map((i) => ({ colaboradorId: i.colaboradorId, rubrica: i.rubrica, valorCentavos: i.valorCentavos, minutos: i.referencia?.minutos ?? null }));
    if (oficial) fontes.push({ origem: ORIGEM_VALOR.FOLHA_OFICIAL, itens: comoItens(oficial) });
    if (dp) fontes.push({ origem: ORIGEM_VALOR.DP, itens: comoItens(dp) });
    const cons = await lista(tx, c, TIPO.CONSOLIDADO_HORAS, { competencia });
    for (const origem of [ORIGEM_VALOR.MARCACOES, ORIGEM_VALOR.PONTO_EXTERNO]) {
      const doTipo = cons.filter((x) => x.origem === origem);
      if (!doTipo.length) continue;
      fontes.push({ origem, itens: doTipo.flatMap((x) => [
        ...(x.totais.noturnosReduzidosSeg != null ? [{ colaboradorId: x.colaboradorId, rubrica: "ADICIONAL_NOTURNO", minutos: Math.round(x.totais.noturnosReduzidosSeg / 60) }] : []),
        ...(x.totais.extras?.length ? x.totais.extras.filter((e) => e.percentualBp != null).map((e) => ({ colaboradorId: x.colaboradorId, rubrica: `HORA_EXTRA_${String(e.percentualBp).slice(0, -2)}`, minutos: Math.round(e.segundos / 60) }))
          : x.totais.extrasMin != null ? [{ colaboradorId: x.colaboradorId, rubrica: "HORA_EXTRA", minutos: x.totais.extrasMin }] : []),
      ]) });
    }
    // Financeiro: o que já foi lançado como obrigação da folha (pela chave determinística) — salário líquido por colaborador.
    // 0041: a conta gerada pela contabilização é identificada pelo id externo da fonte (colaboradores:folha:<comp>:LIQUIDO:<id>).
    const idFolha = (o) => String(o.fonte?.idExterno ?? o.chaveIdempotencia ?? "");
    const obrig = (await lista(tx, c, TIPO.OBRIGACAO)).filter((o) => o.situacao !== "CANCELADA" && idFolha(o).startsWith(`colaboradores:folha:${competencia}:LIQUIDO:`));
    if (obrig.length) fontes.push({ origem: ORIGEM_VALOR.FINANCEIRO, itens: obrig.map((o) => ({ colaboradorId: idFolha(o).split(":").pop(), rubrica: "LIQUIDO", valorCentavos: o.valorBaseCentavos })) });
    if (oficial && obrig.length) fontes[0].itens.push(...totaisDaFolha(oficial.itens).porColaborador.map((t) => ({ colaboradorId: t.colaboradorId, rubrica: "LIQUIDO", valorCentavos: t.liquidoCentavos })));
    return { fontes, oficial };
  }

  /** Conferência: compara as fontes disponíveis e grava as divergências NA folha oficial (estado DIVERGENTE ou CONFERIDA). */
  async function conferirFolha(ctx, { competencia, toleranciaCentavos = 0, toleranciaMinutos = 0 }) {
    return b.executar(ctx, ACAO.COLABORADORES_CONFERIR, async (c, tx) => {
      exigirCompetencia(competencia);
      const { fontes, oficial } = await fontesDaCompetencia(tx, c, competencia);
      if (!oficial) falhar(CODIGO.OPERACAO_INVALIDA, "Importe a folha oficial da competência antes de conferir.", { motivo: "SEM_FOLHA_OFICIAL" });
      if (!FOLHA_EDITAVEL.includes(oficial.estado)) falhar(CODIGO.OPERACAO_INVALIDA, `Folha ${oficial.estado}: a conferência é refeita numa nova versão.`, { motivo: "FOLHA_FECHADA" });
      const r = conferirFontes({ competencia, fontes, toleranciaCentavos, toleranciaMinutos });
      const justificadas = new Map((oficial.divergencias ?? []).filter((d) => d.justificativa).map((d) => [d.chave + "|" + d.diferencaCentavos + "|" + d.diferencaMinutos, d]));
      const divergencias = r.divergencias.map((d) => { const j = justificadas.get(d.chave + "|" + d.diferencaCentavos + "|" + d.diferencaMinutos); return j ? { ...d, justificativa: j.justificativa, justificadaPor: j.justificadaPor, justificadaEm: j.justificadaEm } : { ...d, justificativa: null }; });
      let f = oficial;
      if (f.estado === ESTADO_FOLHA.IMPORTADA) f = await b.alterar(tx, c, TIPO.FOLHA_COMPETENCIA, f, { estado: ESTADO_FOLHA.PENDENTE_CONFERENCIA }, EVENTO_HISTORICO.MUDANCA_ESTADO, "Conferência iniciada");
      const estado = divergencias.some((d) => !d.justificativa) ? ESTADO_FOLHA.DIVERGENTE : ESTADO_FOLHA.CONFERIDA;
      if (f.estado !== estado) exigirTransicaoDaFolha(f.estado, estado);
      f = await b.alterar(tx, c, TIPO.FOLHA_COMPETENCIA, f, { estado, divergencias, fontesConferidas: r.fontes, referenciaConferencia: r.referencia, conferidaPor: c.usuarioId }, EVENTO_HISTORICO.MUDANCA_ESTADO, `Conferência: ${divergencias.length} divergência(s)`);
      return { folha: f, comparacoes: r.comparacoes, divergencias };
    });
  }

  async function justificarDivergencia(ctx, { folhaId, chave, justificativa }) {
    return b.executar(ctx, ACAO.COLABORADORES_CONFERIR, async (c, tx) => {
      const f = await folhaOuFalhar(tx, c, folhaId);
      if (!FOLHA_EDITAVEL.includes(f.estado)) falhar(CODIGO.OPERACAO_INVALIDA, "Folha fechada.", { motivo: "FOLHA_FECHADA" });
      const j = exigirTexto(justificativa, "justificativa", { max: 500 });
      if (!(f.divergencias ?? []).some((d) => d.chave === chave)) falhar(CODIGO.NAO_ENCONTRADO, "Divergência não encontrada.");
      const divergencias = f.divergencias.map((d) => (d.chave === chave ? { ...d, justificativa: j, justificadaPor: c.usuarioId, justificadaEm: b.agora() } : d));
      const estado = divergencias.some((d) => !d.justificativa) ? ESTADO_FOLHA.DIVERGENTE : ESTADO_FOLHA.CONFERIDA;
      if (estado !== f.estado) exigirTransicaoDaFolha(f.estado, estado);
      return b.alterar(tx, c, TIPO.FOLHA_COMPETENCIA, f, { divergencias, estado }, EVENTO_HISTORICO.AJUSTE, j);
    });
  }

  /** Aprovação: só folha CONFERIDA, por pessoa DIFERENTE de quem importou (segregação). A versão aprovada anterior vira SUBSTITUIDA. */
  async function aprovarFolha(ctx, { folhaId, justificativa }) {
    return b.executar(ctx, ACAO.COLABORADORES_APROVAR_FOLHA, async (c, tx) => {
      const f = await folhaOuFalhar(tx, c, folhaId);
      exigirTransicaoDaFolha(f.estado, ESTADO_FOLHA.APROVADA);
      if (f.importadaPor === c.usuarioId) falhar(CODIGO.PERMISSAO_INSUFICIENTE, "Quem importou a folha não a aprova (segregação de funções).", { motivo: "SEGREGACAO" });
      if (f.versaoAnteriorId) {
        const ant = await tx.obter(c, TIPO.FOLHA_COMPETENCIA, f.versaoAnteriorId);
        if (ant?.estado === ESTADO_FOLHA.CONTABILIZADA) falhar(CODIGO.OPERACAO_INVALIDA, "A versão anterior já foi contabilizada: use ajustes retroativos.", { motivo: "ANTERIOR_CONTABILIZADA" });
        if (ant && ant.estado === ESTADO_FOLHA.APROVADA) await b.alterar(tx, c, TIPO.FOLHA_COMPETENCIA, ant, { estado: ESTADO_FOLHA.SUBSTITUIDA }, EVENTO_HISTORICO.SUBSTITUICAO, `Substituída pela versão ${f.versaoFolha}`);
      }
      return b.alterar(tx, c, TIPO.FOLHA_COMPETENCIA, f, { estado: ESTADO_FOLHA.APROVADA, aprovadaPor: c.usuarioId, aprovadaEm: b.agora() }, EVENTO_HISTORICO.MUDANCA_ESTADO, justificativa ?? "Folha aprovada");
    });
  }

  // Fase 3 (0041): contabilizar a folha APROVADA = converter a previsão em contas a pagar reais (aplicacao/gestaoSalarial.js). A rota
  // HTTP só existe com FV2_COLABORADORES_CONTABILIZACAO=1 (desligada por padrão), independente da provisão.

  // ── Benefícios e adiantamentos ─────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Benefício/adiantamento por colaborador e competência. Se já existe conta a pagar (ex.: VR/VT lançado pelo formulário de sempre),
   * só VINCULA a ela (`obrigacaoId`) — nunca cria outra. Uma linha por tipo+competência+colaborador (+ `parcela` para adiantamentos).
   */
  async function registrarBeneficio(ctx, e, { lotadosAqui = null } = {}) {
    semCamposDesconhecidos(e, ["colaboradorId", "tipo", "competencia", "valorCentavos", "obrigacaoId", "parcela", "descricao", "justificativa", "dias", "valorDiarioCentavos", "periodoInicio", "periodoFim"], "beneficio");
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      // Lotação operacional: quem trabalha nesta unidade com cadastro em OUTRA (ids lidos pela integração em leitura por lotação, nunca do corpo da requisição).
      const idBen = String(e.colaboradorId ?? "").toLowerCase();
      const col = lotadosAqui?.has(idBen) ? ((await tx.obter(c, TIPO.COLABORADOR, idBen)) ?? { id: idBen }) : await colaboradorOuFalhar(tx, c, e.colaboradorId);
      if (!TIPO_BENEFICIO[e.tipo]) falhar(CODIGO.ENTRADA_INVALIDA, "Tipo de benefício inválido.", { campo: "tipo" });
      exigirCompetencia(e.competencia);
      if (!Number.isInteger(e.valorCentavos) || e.valorCentavos <= 0) falhar(CODIGO.ENTRADA_INVALIDA, "Valor em centavos inteiros.", { campo: "valorCentavos" });
      const obrigacaoId = uuidOpcional(e.obrigacaoId, "obrigacaoId") ?? null;
      if (obrigacaoId) {
        await b.obterOuFalhar(tx, c, TIPO.OBRIGACAO, obrigacaoId, "Conta a pagar");
        const outro = (await lista(tx, c, TIPO.BENEFICIO_COLABORADOR, { obrigacaoId }))[0];
        if (outro && outro.colaboradorId !== col.id) falhar(CODIGO.POSSIVEL_DUPLICIDADE, "Esta conta a pagar já está vinculada a outro benefício.", { beneficioId: outro.id });
      }
      const chave = `beneficio:${e.tipo}:${e.competencia}:${col.id}:${e.parcela ?? 1}`;
      const ja = await tx.buscarPorChave(c, TIPO.BENEFICIO_COLABORADOR, chave);
      if (ja) {
        if (ja.valorCentavos !== e.valorCentavos) falhar(CODIGO.POSSIVEL_DUPLICIDADE, "Já existe este benefício na competência com outro valor: corrija o existente (com justificativa).", { beneficioId: ja.id });
        return ja;
      }
      return b.criar(tx, c, TIPO.BENEFICIO_COLABORADOR, { chaveIdempotencia: chave, colaboradorId: col.id, tipo: e.tipo, competencia: e.competencia, valorCentavos: e.valorCentavos, obrigacaoId, parcela: e.parcela ?? 1, descricao: e.descricao ?? null, ...(Array.isArray(e.dias) ? { dias: e.dias.slice(0, 31).map(String), valorDiarioCentavos: e.valorDiarioCentavos ?? null, periodoInicio: e.periodoInicio ?? null, periodoFim: e.periodoFim ?? null } : {}), situacao: "ATIVO" }, e.justificativa ?? null);
    });
  }

  // ── Leituras ───────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Cadastro + visão geral. Sem a ação sensível, CPF mascarado e salários omitidos. Filtros: unidade de lotação, busca, situação. */
  /** 09/12: `todasAsLotacoes` = visão da EMPREGADORA (inclui quem esta empresa emprega lotado em outra unidade); padrão = só a unidade. */
  async function consultarColaboradores(ctx, { competencia, unidadeLotacaoId, busca, situacao, todasAsLotacoes = false } = {}) {
    return ler(ctx, async (c, tx) => {
      // Leitura por lotação: a unidade que consulta é IMPOSTA (nunca vem do chamador) e o modo da empregadora fica desligado.
      if (c.leituraPorLotacaoDe) { unidadeLotacaoId = c.leituraPorLotacaoDe; todasAsLotacoes = false; }
      const comp = exigirCompetencia(competencia);
      const ref = diasDaCompetencia(comp).at(-1);
      const [cols, lots, conts, ids, folhas, cons, syncs] = await Promise.all([
        lista(tx, c, TIPO.COLABORADOR), lista(tx, c, TIPO.LOTACAO_COLABORADOR), lista(tx, c, TIPO.CONTRATO_COLABORADOR), lista(tx, c, TIPO.IDENTIFICADOR_EXTERNO),
        lista(tx, c, TIPO.FOLHA_COMPETENCIA, { competencia: comp }), lista(tx, c, TIPO.CONSOLIDADO_HORAS, { competencia: comp }), lista(tx, c, TIPO.SINCRONIZACAO_PONTO),
      ]);
      const termo = normalizarNome(busca ?? "");
      const todas = cols.map((col) => {
        const lot = lotacaoEm(lots.filter((l) => l.colaboradorId === col.id), ref);
        const presenca = presencaNaUnidade(lots.filter((l) => l.colaboradorId === col.id), c.unidadeId, comp);
        const k = vigenteEm(conts.filter((x) => x.colaboradorId === col.id), ref);
        const consMarc = cons.find((x) => x.colaboradorId === col.id && x.origem === ORIGEM_VALOR.MARCACOES);
        return {
          ...mascararColaborador(col, false), cargo: k?.cargo ?? null, lotacao: lot.principal ? { unidadeLotacaoId: lot.principal.unidadeLotacaoId, unidadeLotacaoNome: lot.principal.unidadeLotacaoNome, centroCusto: lot.principal.centroCusto } : null,
          vigenciasDeLotacao: lots.filter((l) => l.colaboradorId === col.id && l.situacao !== "CANCELADA" && (!c.leituraPorLotacaoDe || l.unidadeLotacaoId === c.leituraPorLotacaoDe)).map((l) => ({ unidadeLotacaoId: l.unidadeLotacaoId, vigenciaInicio: l.vigenciaInicio, vigenciaFim: l.vigenciaFim ?? null })),
          outrasLotacoes: lot.todas.filter((l) => l !== lot.principal).map((l) => ({ unidadeLotacaoId: l.unidadeLotacaoId, unidadeLotacaoNome: l.unidadeLotacaoNome, percentualRateioBp: l.percentualRateioBp })),
          identificadores: ids.filter((i) => i.colaboradorId === col.id).map((i) => ({ tipo: i.tipo, fonte: i.fonte, valor: i.tipo === "PIS" ? "•••" : i.valor })),
          horas: consMarc?.totais ?? null, inconsistencias: consMarc?.inconsistencias?.length ?? 0,
          presenca: { nestaUnidade: presenca.aparece, custoNestaUnidade: presenca.custoAqui, fracaoBp: presenca.fracaoBp, distribuicaoPendente: presenca.distribuicaoPendente, compartilhado: presenca.compartilhado, semLotacao: presenca.semLotacao },
        };
      });
      // Quem aparece: pela lotação operacional na competência (nunca pela empregadora). Unidade explícita no filtro = a de antes.
      const daUnidade = todas.filter((l) => (unidadeLotacaoId
        ? l.lotacao?.unidadeLotacaoId === unidadeLotacaoId || l.outrasLotacoes.some((o) => o.unidadeLotacaoId === unidadeLotacaoId)
        : todasAsLotacoes || l.presenca.nestaUnidade));
      const linhas = daUnidade.filter((l) => (!termo || l.nomeNormalizado.includes(termo)) && (!situacao || l.situacao === situacao));
      const visiveis = new Set(daUnidade.map((l) => l.id));
      const oficial = folhas.filter((f) => f.origem === ORIGEM_VALOR.FOLHA_OFICIAL && f.estado !== ESTADO_FOLHA.SUBSTITUIDA).sort((x, y) => y.versaoFolha - x.versaoFolha)[0] ?? null;
      return {
        competencia: comp, sensivelDisponivel: podeSensivel(c), colaboradores: linhas,
        resumo: {
          ativos: daUnidade.filter((x) => x.situacao === "ATIVO").length, afastados: daUnidade.filter((x) => x.situacao === "AFASTADO").length, desligados: daUnidade.filter((x) => x.situacao === "DESLIGADO").length,
          lotadosEmOutrasUnidades: todas.filter((l) => !l.presenca.nestaUnidade).length, visao: unidadeLotacaoId ? "LOTACAO_ESCOLHIDA" : todasAsLotacoes ? "EMPREGADORA" : "UNIDADE",
          semLotacao: linhas.filter((l) => !l.lotacao).length, semVinculoPonto: linhas.filter((l) => !l.identificadores.some((i) => i.tipo === "PONTO_EXTERNO")).length,
          comInconsistencias: linhas.filter((l) => l.inconsistencias > 0).length,
          folha: oficial ? { id: oficial.id, estado: oficial.estado, versao: oficial.versaoFolha, divergencias: (oficial.divergencias ?? []).length, pendentes: (oficial.divergencias ?? []).filter((d) => !d.justificativa).length } : null,
          ultimaSincronizacao: syncs.sort((x, y) => y.criadoEm.localeCompare(x.criadoEm))[0] ?? null,
        },
      };
    }, true);
  }

  /**
   * 09/12 (0044): de quais unidades vêm pessoas LOTADAS nesta unidade (só ids de organização e unidade). Quem consulta decide, na
   * camada HTTP, abrir a leitura de cada origem pela autorização de leitura por lotação (o banco confere o Financeiro nas duas).
   */
  async function consultarOrigensDeLotacao(ctx) {
    return ler(ctx, async (c, tx) => ({ origens: typeof tx.origensDeLotacao === "function" ? await tx.origensDeLotacao(c) : [] }));
  }

  /** Para onde as pessoas CADASTRADAS aqui têm lotação em OUTRA unidade na competência (só ids): a camada de integração busca lá a escala aprovada, com a autorização da própria pessoa. */
  async function consultarDestinosDeLotacao(ctx, { competencia }) {
    return ler(ctx, async (c, tx) => {
      const comp = exigirCompetencia(competencia); const dias = diasDaCompetencia(comp);
      if (c.leituraPorLotacaoDe) falhar(CODIGO.PERMISSAO_INSUFICIENTE, "Consulta só da unidade empregadora.");
      const lots = (await lista(tx, c, TIPO.LOTACAO_COLABORADOR)).filter((l) => l.situacao !== "CANCELADA" && l.unidadeLotacaoId && l.unidadeLotacaoId !== c.unidadeId && l.vigenciaInicio <= dias.at(-1) && (l.vigenciaFim == null || l.vigenciaFim >= dias[0]));
      const porUnidade = new Map();
      for (const l of lots) { if (!porUnidade.has(l.unidadeLotacaoId)) porUnidade.set(l.unidadeLotacaoId, new Set()); porUnidade.get(l.unidadeLotacaoId).add(l.colaboradorId); }
      return { destinos: [...porUnidade].map(([unidadeLotacaoId, ids]) => ({ unidadeLotacaoId, colaboradorIds: [...ids] })) };
    }, true);
  }

  async function consultarPonto(ctx, { competencia, colaboradorId, exigirLotacaoEm = null, grades = null, gradesDeLotacao = null }) {
    return ler(ctx, async (c, tx) => {
      const comp = exigirCompetencia(competencia);
      const col = await colaboradorOuFalhar(tx, c, colaboradorId);
      if (c.leituraPorLotacaoDe) exigirLotacaoEm = c.leituraPorLotacaoDe;
      if (exigirLotacaoEm) { const dias = diasDaCompetencia(comp); if (!lotadoNaUnidadeNoPeriodo(await lista(tx, c, TIPO.LOTACAO_COLABORADOR, { colaboradorId: col.id }), exigirLotacaoEm, dias[0], dias.at(-1))) falhar(CODIGO.NAO_ENCONTRADO, "Colaborador não encontrado.", { tipo: "COLABORADOR" }); }
      const { indisponivelEm, ...d } = await dadosDePonto(tx, c, comp, col.id, { grades, gradesDeLotacao });
      const efetivas = marcacoesEfetivas(d.marcacoes, d.ajustes);
      const regras = await lista(tx, c, TIPO.REGRA_TRABALHISTA);
      const cons = consolidarHoras({ competencia: comp, ...d, regras });
      return { competencia: comp, colaborador: mascararColaborador(col, false), marcacoesBrutas: d.marcacoes, ajustes: d.ajustes.filter((a) => a.competencia === comp), efetivas, pares: parearMarcacoes(efetivas).pares, jornadas: reconstruirJornadas(efetivas).jornadas.map(({ pares: _p, ...j }) => j), consolidado: cons, escalaDaLotacaoIndisponivel: indisponivelEm };
    }, true);
  }

  async function consultarAdicionais(ctx, { competencia, unidadeLotacaoId = null, grades = null }) {
    return ler(ctx, async (c, tx) => {
      const comp = exigirCompetencia(competencia);
      const [cons0, regras, cols, lotsA] = await Promise.all([lista(tx, c, TIPO.CONSOLIDADO_HORAS, { competencia: comp }), lista(tx, c, TIPO.REGRA_TRABALHISTA), lista(tx, c, TIPO.COLABORADOR), lista(tx, c, TIPO.LOTACAO_COLABORADOR)]);
      let cons = cons0.filter((x) => presencaNaUnidade(lotsA.filter((l) => l.colaboradorId === x.colaboradorId), c.leituraPorLotacaoDe ?? unidadeLotacaoId ?? c.unidadeId, comp).aparece);
      // Leitura por lotação: o consolidado gravado na origem usou a escala DA ORIGEM. Para quem trabalha na unidade que consulta, recalcula com a escala aprovada DELA
      // (mesmas regras e mesmo motor; nada é gravado) — sem duplicar: a linha recalculada substitui a gravada da mesma pessoa.
      if (c.leituraPorLotacaoDe) {
        const refeitos = [];
        const alvoLot = c.leituraPorLotacaoDe;
        for (const colId of cols.filter((x) => presencaNaUnidade(lotsA.filter((l) => l.colaboradorId === x.id), alvoLot, comp).aparece && (x.situacao !== "DESLIGADO" || (x.desligamento ?? "") >= `${comp}-01`)).map((x) => x.id)) { const { indisponivelEm: _i, ...d } = await dadosDePonto(tx, c, comp, colId, { grades }); const cs = consolidarHoras({ competencia: comp, ...d, regras }); refeitos.push({ colaboradorId: colId, origem: ORIGEM_VALOR.MARCACOES, totais: cs.totais, inconsistencias: cs.inconsistencias }); }
        cons = [...cons.filter((x) => x.origem !== ORIGEM_VALOR.MARCACOES), ...refeitos];
      }
      const nome = new Map(cols.map((x) => [x.id, x.nome]));
      const linhas = Object.values(agruparPor(cons, (x) => x.colaboradorId)).map((g) => ({
        colaboradorId: g[0].colaboradorId, nome: nome.get(g[0].colaboradorId) ?? "?",
        marcacoes: g.find((x) => x.origem === ORIGEM_VALOR.MARCACOES)?.totais ?? null, pontoExterno: g.find((x) => x.origem === ORIGEM_VALOR.PONTO_EXTERNO)?.totais ?? null,
        inconsistencias: g.find((x) => x.origem === ORIGEM_VALOR.MARCACOES)?.inconsistencias ?? [],
      }));
      return { competencia: comp, linhas, regrasDoMotor: regrasUnificadas(regras), regrasVigentes: regras.filter((r) => r.situacao === "ATIVA" && r.vigenciaInicio <= `${comp}-31` && (r.vigenciaFim == null || r.vigenciaFim >= `${comp}-01`)), avisoEstimativa: "Horas apuradas pelas marcações e pelas regras cadastradas. Valores, quando exibidos, são estimativas — a folha validada pelo DP é a referência." };
    }, true);
  }

  /** Folhas da competência. Valores por colaborador só na leitura sensível (auditada); aqui, só totais agregados e estados. */
  async function consultarFolhas(ctx, { competencia }) {
    return ler(ctx, async (c, tx) => {
      const comp = exigirCompetencia(competencia);
      if (c.leituraPorLotacaoDe) { // outra empresa lendo por lotação: só o RESUMO da folha (empresa, estado, versão, nº de divergências) — nada de nomes, valores ou documento
        const fs0 = await lista(tx, c, TIPO.FOLHA_COMPETENCIA, { competencia: comp });
        return { competencia: comp, folhas: fs0.filter((f) => f.estado !== ESTADO_FOLHA.SUBSTITUIDA).sort((x, y) => x.origem.localeCompare(y.origem) || y.versaoFolha - x.versaoFolha).map((f) => ({ id: f.id, origem: f.origem, versaoFolha: f.versaoFolha, estado: f.estado, empresaNome: f.documento?.empresaNome ?? null, empresaCnpj: f.documento?.empresaCnpj ?? null, divergenciasEmAberto: (f.divergencias ?? []).filter((d) => !d.justificativa).length, divergenciasTotal: (f.divergencias ?? []).length })), ajustesRetroativos: [] };
      }
      const [folhas, retro, cols] = await Promise.all([lista(tx, c, TIPO.FOLHA_COMPETENCIA, { competencia: comp }), lista(tx, c, TIPO.AJUSTE_RETROATIVO, { competencia: comp }), lista(tx, c, TIPO.COLABORADOR)]);
      const nome = new Map(cols.map((x) => [x.id, x.nome]));
      const resumo = (f) => ({ id: f.id, origem: f.origem, versaoFolha: f.versaoFolha, estado: f.estado, arquivoNome: f.arquivoNome, criadoEm: f.criadoEm, aprovadaEm: f.aprovadaEm,
        colaboradores: f.totais.porColaborador.length, totais: podeSensivel(c) ? { proventosCentavos: f.totais.proventosCentavos, descontosCentavos: f.totais.descontosCentavos, liquidoCentavos: f.totais.liquidoCentavos, encargosCentavos: f.totais.encargosCentavos, custoEmpresaCentavos: f.totais.custoEmpresaCentavos } : null,
        divergencias: (f.divergencias ?? []).map((d) => (podeSensivel(c) ? d : { ...d, valorCentavos: null, referenciaCentavos: null })), diferencasDaVersaoAnterior: (f.diferencasDaVersaoAnterior ?? []).length,
        documento: f.documento ? { fornecedor: f.documento.fornecedor, versaoSistema: f.documento.versaoSistema ?? null, emissao: f.documento.emissao ?? null, empresaNome: f.documento.empresaNome ?? null, empresaCnpj: f.documento.empresaCnpj ?? null, aba: f.documento.aba ?? null, sha256: String(f.documento.sha256 ?? "").slice(0, 12), noCofre: f.documento.noCofre === true } : null,
        totalizadores: f.totalizadores ? { confere: f.totalizadores.confere, checagens: f.totalizadores.checagens.map((k) => (podeSensivel(c) || /horas|empregados|presente/.test(k.nome) ? k : { ...k, obtido: null, esperado: null })) } : null,
        auditoria: f.auditoriaDocumento ? {
          alertas: f.auditoriaDocumento.alertas.map((a, indice) => ({ ...a, indice, nomeColaborador: nome.get(a.colaboradorId) ?? a.nome ?? null, ...(podeSensivel(c) ? {} : { valorOriginalCentavos: null, valorRecalculadoCentavos: null, diferencaCentavos: null, memoria: null, hipoteses: (a.hipoteses ?? []).map((h) => ({ codigo: h.codigo, descricao: h.descricao })) }) })),
          pendencias: f.auditoriaDocumento.pendencias ?? [], conferidos: f.auditoriaDocumento.conferidos ?? 0,
        } : null,
        ocorrencias: (f.leitura?.colaboradores ?? f.leitura?.linhas ?? []).filter((x) => (x.ocorrencias ?? []).length).map((x) => ({ nome: nome.get(x.colaboradorId) ?? x.nome ?? x.codigo, ocorrencias: x.ocorrencias })),
        totaisDoDocumento: f.leitura?.totais ?? null,
        contabilizacao: f.estado === ESTADO_FOLHA.CONTABILIZADA ? { contas: (f.contas ?? []).length, custos: (f.custosLancados ?? []).map((k) => ({ classe: k.classe, categoria: k.categoria, valorCentavos: podeSensivel(c) ? k.valorCentavos : null })), conciliacao: podeSensivel(c) ? f.conciliacaoContabil ?? null : (f.conciliacaoContabil ? { fechado: f.conciliacaoContabil.fechado } : null) } : null });
      return { competencia: comp, folhas: folhas.sort((x, y) => x.origem.localeCompare(y.origem) || y.versaoFolha - x.versaoFolha).map(resumo), ajustesRetroativos: retro.map((r) => (podeSensivel(c) ? r : { ...r, antesCentavos: null, depoisCentavos: null, diferencaCentavos: null })) };
    }, true);
  }

  async function consultarBeneficios(ctx, { competencia, unidadeLotacaoId = null }) {
    return ler(ctx, async (c, tx) => {
      const comp = exigirCompetencia(competencia);
      const [bs0, cols, lotsB] = await Promise.all([lista(tx, c, TIPO.BENEFICIO_COLABORADOR, { competencia: comp }), lista(tx, c, TIPO.COLABORADOR), lista(tx, c, TIPO.LOTACAO_COLABORADOR)]);
      // 09/12: benefícios de quem trabalha na unidade (lotação); compartilhado sem rateio aparece com a distribuição PENDENTE.
      const presB = (colId) => presencaNaUnidade(lotsB.filter((l) => l.colaboradorId === colId), c.leituraPorLotacaoDe ?? unidadeLotacaoId ?? c.unidadeId, comp);
      const bs = bs0.filter((x) => presB(x.colaboradorId).aparece).map((x) => { const p = presB(x.colaboradorId); return { ...x, fracaoBp: p.fracaoBp, distribuicaoPendente: p.distribuicaoPendente }; });
      const nome = new Map(cols.map((x) => [x.id, x.nome]));
      return { competencia: comp, beneficios: bs.map((x) => ({ ...x, nome: nome.get(x.colaboradorId) ?? "?", valorCentavos: podeSensivel(c) ? x.valorCentavos : null })), porTipo: Object.fromEntries(Object.entries(agruparPor(bs, (x) => x.tipo)).map(([t, l]) => [t, { quantidade: l.length, vinculadosAConta: l.filter((x) => x.obrigacaoId).length }])) };
    }, true);
  }


  /**
   * Leitura SENSÍVEL (salários, CPF, dados bancários, valores da folha por colaborador). Exige `colaboradores_sensivel` e um MOTIVO;
   * roda numa transação de escrita só para deixar o registro CONSULTA_SENSIVEL (quem, quando, o quê, por quê) — auditoria de consulta.
   */
  async function revelarDadosSensiveis(ctx, { colaboradorId, competencia, motivo }) {
    return b.executar(ctx, ACAO.COLABORADORES_SENSIVEL, async (c, tx) => {
      autorizar(c, ACAO.COLABORADORES_VER);
      autorizar(c, ACAO.COLABORADORES_GERIR); // 08/12: CPF e dados bancários só para quem gere o cadastro (leitura comum não revela)
      const m = exigirTexto(motivo, "motivo", { max: 300 });
      const col = await colaboradorOuFalhar(tx, c, colaboradorId);
      const contratos = await lista(tx, c, TIPO.CONTRATO_COLABORADOR, { colaboradorId: col.id });
      let folha = null;
      if (competencia) {
        const f = await folhaAtual(tx, c, exigirCompetencia(competencia));
        if (f) folha = { estado: f.estado, versao: f.versaoFolha, itens: f.itens.filter((i) => i.colaboradorId === col.id), totais: f.totais.porColaborador.find((t) => t.colaboradorId === col.id) ?? null };
      }
      let estimativa = null;
      if (competencia) {
        const { indisponivelEm: _i, ...d } = await dadosDePonto(tx, c, competencia, col.id);
        const regras = await lista(tx, c, TIPO.REGRA_TRABALHISTA);
        estimativa = estimarVerbas({ consolidado: consolidarHoras({ competencia, ...d, regras }), contratos, regras });
      }
      await b.criar(tx, c, TIPO.CONSULTA_SENSIVEL, { colaboradorId: col.id, competencia: competencia ?? null, motivo: m, campos: ["documento", "dadosBancarios", "salarios", ...(folha ? ["folha"] : [])] }, m);
      const dec = (v) => (v && cifra ? cifra.decifrar(v) : null);
      return {
        colaborador: { ...col, documentoCifrado: undefined, dadosBancariosCifrados: undefined, nascimentoCifrado: undefined, documento: dec(col.documentoCifrado), dadosBancarios: col.dadosBancariosCifrados && cifra ? JSON.parse(cifra.decifrar(col.dadosBancariosCifrados)) : null, nascimento: dec(col.nascimentoCifrado) },
        contratos, folha, estimativa,
      };
    });
  }

  /** Prévia das obrigações da folha aprovada (nada é gravado; nem a leitura das contas sai do escopo). */
  async function previaDeObrigacoesDaFolha(ctx, { folhaId }) {
    return b.executar(ctx, ACAO.COLABORADORES_APROVAR_FOLHA, async (c, tx) => {
      autorizar(c, ACAO.COLABORADORES_VER);
      const f = await folhaOuFalhar(tx, c, folhaId);
      const [obrigacoes, beneficios, cols] = await Promise.all([lista(tx, c, TIPO.OBRIGACAO), lista(tx, c, TIPO.BENEFICIO_COLABORADOR, { competencia: f.competencia }), lista(tx, c, TIPO.COLABORADOR)]);
      const p = previaDeObrigacoes({ folha: f, itens: f.itens, beneficios, obrigacoesExistentes: obrigacoes.map((o) => ({ ...o, chaveIdempotencia: String(o.fonte?.idExterno ?? "").startsWith("colaboradores:folha:") ? o.fonte.idExterno : o.chaveIdempotencia, contraparteNome: o.descricao })), nomes: Object.fromEntries(cols.map((x) => [x.id, x.nome])) });
      await b.criar(tx, c, TIPO.CONSULTA_SENSIVEL, { colaboradorId: null, competencia: f.competencia, motivo: "Prévia de obrigações da folha", campos: ["folha", "obrigacoes"] });
      return p;
    });
  }

  const gestao = operacoesDeGestaoSalarial(b, { folhaAtual });
  const importacaoDeDocumentos = operacoesDeImportacaoDaFolha(b, { cofre, folhaAtual, gravarFolha, informarVinculo: gestao.informarVinculo });
  // fase 4 (0042): conexão com o ponto AvanteOne por unidade, correspondência, marcações, escalas e apuração
  const integracaoDoPonto = operacoesDeIntegracaoDoPonto(b, { gravarMarcacoes, mapaDeIdentificadores, folhaAtual, consolidarCompetencia, atualizarProvisoesExistentes: gestao.publicas.atualizarProvisoesExistentes });

  /**
   * CONFERÊNCIA SALARIAL — recalculo independente do sistema (motor de cálculo trabalhista) ao lado da folha original. Só leitura: não grava nada,
   * não altera a folha, não paga nem baixa. Quem aparece: pela LOTAÇÃO operacional na competência (inclusive desligados no mês), sem duplicar.
   * Marcações e escalas vêm da janela da competência ± 7 dias (semanas de borda). Valores em reais só com a leitura sensível.
   */
  async function consultarConferenciaSalarial(ctx, { competencia, unidadeLotacaoId = null, colaboradorId = null, cenarios = null, pacote = null, todasAsLotacoes = false, grades = null, gradesDeLotacao = null }) {
    return ler(ctx, async (c, tx) => {
      const comp = exigirCompetencia(competencia);
      if (c.leituraPorLotacaoDe) { unidadeLotacaoId = c.leituraPorLotacaoDe; todasAsLotacoes = false; }
      const dias = diasDaCompetencia(comp); const ref = dias.at(-1);
      const [a, m] = comp.split("-").map(Number);
      const ini = new Date(Date.UTC(a, m - 1, 1 - 7)).toISOString().slice(0, 10); const fim = new Date(Date.UTC(a, m, 7)).toISOString().slice(0, 10);
      const ids = (Array.isArray(cenarios) ? cenarios : ["BASE", "FERIADO_ADICIONAL_100", "FERIADO_12X36_COMPENSADO", "SEMANAL_SEM_DUPLICAR", "SEMANA_DE_BORDA_NO_FECHAMENTO", "PRORROGACAO_SEMPRE"]).filter((x) => CENARIOS[x]);
      if (!ids.length) ids.push("BASE");
      const [cols, lots, conts, evs] = await Promise.all([lista(tx, c, TIPO.COLABORADOR), lista(tx, c, TIPO.LOTACAO_COLABORADOR), lista(tx, c, TIPO.CONTRATO_COLABORADOR), lista(tx, c, TIPO.EVENTO_COLABORADOR)]);
      const folha = await folhaAtual(tx, c, comp);
      const alvo = unidadeLotacaoId ?? c.unidadeId;
      const doMes = cols.filter((x) => (x.situacao !== "DESLIGADO" || (x.desligamento ?? "") >= `${comp}-01`) && (!colaboradorId || x.id === colaboradorId));
      const gradeAprovada = c.leituraPorLotacaoDe ? grades ?? null : (await lista(tx, c, TIPO.ESCALA_GESTAO, { competencia: comp })).find((e) => e.estado === "APROVADA")?.grade ?? null; // por lotação: a da unidade que consulta
      const linhas = []; const vistos = new Set();
      for (const col of doMes) {
        const ls = lots.filter((l) => l.colaboradorId === col.id);
        if (!todasAsLotacoes && !presencaNaUnidade(ls, alvo, comp).aparece) continue;
        if (vistos.has(col.id)) continue; vistos.add(col.id);
        const lot = lotacaoEm(ls, ref);
        const [marcacoes, ajustes, escalas] = await Promise.all([lista(tx, c, TIPO.MARCACAO_PONTO, { colaboradorId: col.id }), lista(tx, c, TIPO.AJUSTE_PONTO, { colaboradorId: col.id }), lista(tx, c, TIPO.ESCALA_PONTO, { colaboradorId: col.id })]);
        const { pacote: pk, atribuicao } = pacoteDaUnidade(lot.principal?.unidadeLotacaoNome, pacote);
        const l = conferirColaborador({
          competencia: comp, colaborador: { id: col.id, nome: col.nome, situacao: col.situacao, admissao: col.admissao ?? null, desligamento: col.desligamento ?? null },
          contrato: vigenteEm(conts.filter((x) => x.colaboradorId === col.id), ref), folhaLeitura: (folha?.leitura?.colaboradores ?? folha?.leitura?.linhas ?? []).find((x) => x.colaboradorId === col.id) ?? null,
          marcacoes: marcacoes.filter((x) => x.momento.slice(0, 10) >= ini && x.momento.slice(0, 10) <= fim), ajustes, escalas: escalasDoMotor({ gestao: (c.leituraPorLotacaoDe ? gradeAprovada?.[col.id] ?? null : (await gradeEfetiva(tx, c, comp, col.id, { gradesDeLotacao, lotacoes: ls })).grade), ponto: escalas.filter((e) => e.data >= ini && e.data <= fim) }),
          eventos: evs.filter((x) => x.colaboradorId === col.id), folhaItens: folha ? folha.itens.filter((i) => i.colaboradorId === col.id) : null, pacote: pk, cenarios: ids, podeVerValores: podeSensivel(c), unidadeNome: lot.principal?.unidadeLotacaoNome ?? null,
          marcacoesIntervalo: marcacoes.length ? { primeira: marcacoes.reduce((a, b) => (a < b.momento ? a : b.momento), marcacoes[0].momento), ultima: marcacoes.reduce((a, b) => (a > b.momento ? a : b.momento), marcacoes[0].momento) } : null,
          marcacoesPorMes: marcacoes.reduce((o, m) => { const k = String(m.momento).slice(0, 7); o[k] = (o[k] ?? 0) + 1; return o; }, {}),
        });
        linhas.push({ ...l, empregador: { nome: folha?.documento?.empresaNome ?? null, cnpj: folha?.documento?.empresaCnpj ?? null }, lotacao: lot.principal ? { unidadeLotacaoId: lot.principal.unidadeLotacaoId, unidadeLotacaoNome: lot.principal.unidadeLotacaoNome } : null, pacote: { id: pk.id, versao: pk.versao, atribuicao, homologacao: pk.homologacao } });
      }
      linhas.sort((x, y) => x.nome.localeCompare(y.nome, "pt-BR"));
      return {
        resumoResolucao: resumoDaResolucao(linhas),
        competencia: comp, geradoPeloMotor: linhas[0]?.calculo.versaoMotor ?? null, cenarios: ids.map((id) => ({ id, nome: CENARIOS[id].nome })), pacotes: Object.values(PACOTES).map((x) => ({ id: x.id, versao: x.versao, abrangencia: x.abrangencia, homologacao: x.homologacao, regras: x.regras })),
        folhaOriginal: folha ? { id: folha.id, estado: folha.estado, versao: folha.versaoFolha, origem: folha.origem, empresaNome: folha.documento?.empresaNome ?? null, empresaCnpj: folha.documento?.empresaCnpj ?? null } : null, valoresVisiveis: podeSensivel(c), linhas, totais: podeSensivel(c) ? totaisDaConferencia(linhas) : { colaboradores: linhas.length, porSituacao: totaisDaConferencia(linhas).porSituacao },
        avisos: ["O sistema recalcula a partir das marcações, escalas, contratos e regras do pacote; a folha original da contabilidade permanece intacta.", "Regras ainda não homologadas: valores com critério pendente aparecem como ESTIMATIVA, com cenários lado a lado.", "Pagamentos comprovados e complemento líquido dependem de comprovantes e da validação da contabilidade."],
      };
    }, true);
  }

  return {
    ...importacaoDeDocumentos,
    ...gestao.publicas, registrarExportacao: gestao.operacoesDeExportacao(cofre), baixarExportacao: gestao.operacoesDeExportacao(cofre).baixar,
    cadastrarColaborador, alterarSituacaoDoColaborador, vincularIdentificador, registrarContrato, registrarLotacao, registrarJornada, registrarRegraTrabalhista,
    importarMarcacoes, sincronizarPonto, ajustarPonto, consolidarCompetencia, consultarDestinosDeLotacao, registrarTotaisDoPonto,
    importarFolha, conferirFolha, justificarDivergencia, aprovarFolha, registrarBeneficio,
    consultarColaboradores, consultarOrigensDeLotacao, consultarPonto, consultarAdicionais, consultarFolhas, consultarBeneficios, consultarConferenciaSalarial,
    ...integracaoDoPonto,
    ...operacoesDeEscalasGestao(b),
    ...operacoesDeAcompanhamento(b, { consultarConferenciaSalarial, registrarBeneficio, folhaAtual }),
    revelarDadosSensiveis, previaDeObrigacoesDaFolha,
  };
}
