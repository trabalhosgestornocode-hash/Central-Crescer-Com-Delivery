// INTEGRAÇÃO COM O PONTO ELETRÔNICO (AvanteOne) — aplicação (Colaboradores, fase 4, migração 0042).
//
// Cada UNIDADE do Financeiro liga-se a UM ambiente do fornecedor (conexão sem credencial: o token fica no servidor). A leitura externa
// acontece FORA das transações (rede não segura trava) por um CLIENTE injetado { fonte, empresa(), buscar(recurso, filtro) } — a
// aplicação nunca vê o token. Tudo é idempotente, versionado e auditável:
//   * correspondência de colaboradores: só PRÉVIA classificada; o vínculo exige confirmação humana com justificativa (nunca por nome);
//   * marcações: gravadas pela mesma rotina da fase 2 (fonte = "AVANTEONE:<AMBIENTE>"), com os campos de origem preservados;
//   * escalas diárias: uma linha por fonte+funcionário+data; mudança observada → nova versão (histórico guarda a anterior);
//   * ausência numa consulta NÃO é exclusão na origem; nada se apaga;
//   * estado só avança quando a leitura foi completa; uma execução por conexão de cada vez (trava gravada na conexão);
//   * ao concluir: reconsolida as horas e atualiza SÓ as provisões existentes (nada vira conta a pagar).
import { CODIGO, falhar } from "../dominio/erros.js";
import { EVENTO_HISTORICO, TIPO } from "../dominio/catalogos.js";
import { ACAO, autorizar } from "../dominio/contexto.js";
import { exigirTexto, exigirUuid } from "../dominio/validacao.js";
import { diasDaCompetencia, exigirVigencia, FOLHA_FECHADA, lotacaoEm, lotadoNaUnidadeNoPeriodo, SITUACAO_SINCRONIZACAO } from "../dominio/colaboradores.js";
import { apurarJornada, classificarCorrespondencias, deslocamentoDoFuso } from "../dominio/apuracaoPonto.js";
import { fonteDoAmbiente, validarAmbiente, validarBaseUrlAvanteOne, FORNECEDOR_AVANTEONE } from "../integracao/ponto/adaptadorAvanteOne.js";
import { RECURSO, VERSAO_CONTRATO_PONTO } from "../integracao/ponto/contrato.js";

export const TRAVA_DA_SINCRONIZACAO_MS = 30 * 60_000;
export const PERIODO_MAXIMO_DIAS = 62;
const RECURSO_SINC = Object.freeze({ TESTE: "TESTE", COLABORADORES: "COLABORADORES", MARCACOES: "MARCACOES", ESCALAS: "ESCALAS", HISTORICO: "HISTORICO" });
const competenciasDoPeriodo = (inicio, fim) => { const s = new Set(); for (let t = Date.parse(`${inicio}T12:00:00Z`); t <= Date.parse(`${fim}T12:00:00Z`); t += 86400000) s.add(new Date(t).toISOString().slice(0, 7)); return [...s]; };
const falhaDe = (e) => ({ motivo: e?.motivo ?? e?.codigo ?? "ERRO", mensagem: String(e?.message ?? e).slice(0, 300), status: e?.detalhes?.status ?? null });

export function operacoesDeIntegracaoDoPonto(b, { gravarMarcacoes, mapaDeIdentificadores, folhaAtual, consolidarCompetencia, atualizarProvisoesExistentes }) {
  const lista = (tx, c, tipo, onde) => tx.listar(c, tipo, onde ? { onde } : undefined);
  // 09/12 (0044): no modo de LEITURA POR LOTAÇÃO só as consultas marcadas (`permitirLeituraPorLotacao`) funcionam; as demais falham fechadas.
  const ler = (ctx, fn, permitirLeituraPorLotacao = false) => b.consultar(ctx, (c, tx) => {
    if (c.leituraPorLotacaoDe && !permitirLeituraPorLotacao) falhar(CODIGO.PERMISSAO_INSUFICIENTE, "A leitura por lotação só consulta equipe, perfil, ponto e jornada.", { motivo: "LEITURA_POR_LOTACAO" });
    autorizar(c, ACAO.COLABORADORES_VER); return fn(c, tx);
  });
  const conexaoOuFalhar = (tx, c, id) => b.obterOuFalhar(tx, c, TIPO.CONEXAO_PONTO, exigirUuid(id, "conexaoId"), "Conexão do ponto");
  const fonteDe = (cx) => fonteDoAmbiente(cx.ambiente);
  // 09/12/2026 — LISTA FECHADA (escopo da conexão). Com `escopo.restrito`, SÓ os ids do ponto autorizados para esta organização
  // são lidos, gravados ou devolvidos: a prévia de descoberta, as escalas, as marcações e o relatório mensal descartam os demais
  // ANTES de persistir (nada de terceiros fica no banco, em logs ou em respostas). Sem escopo restrito vale o comportamento aberto,
  // mas escalas passam a ser lidas só de quem está VINCULADO (antes eram as de todos os da prévia).
  const escopoDe = (cx) => ({ restrito: cx.escopo?.restrito === true, autorizados: new Set((cx.escopo?.autorizados ?? []).map(String)) });
  const permitido = (cx, idExterno) => { const e = escopoDe(cx); return !e.restrito || e.autorizados.has(String(idExterno)); };
  const ID_EXTERNO = /^[0-9A-Za-z-]{1,40}$/;
  const normalizarAutorizados = (lista) => {
    const brutos = Array.isArray(lista) ? lista : String(lista ?? "").split(/[\s,;]+/);
    const ids = [...new Set(brutos.map((x) => String(x).trim()).filter(Boolean))];
    if (ids.length > 500) falhar(CODIGO.ENTRADA_INVALIDA, "No máximo 500 ids autorizados por conexão.", { campo: "autorizados" });
    for (const x of ids) if (!ID_EXTERNO.test(x)) falhar(CODIGO.ENTRADA_INVALIDA, `Id do ponto inválido na lista: ${x.slice(0, 40)}`, { campo: "autorizados" });
    return ids.sort((a, b2) => a.localeCompare(b2, "pt-BR", { numeric: true }));
  };
  /** Visão pública da conexão (nunca há credencial gravada; nada de segredo sai daqui). */
  const publica = (cx) => ({
    id: cx.id, versao: cx.versao, fornecedor: cx.fornecedor, ambiente: cx.ambiente, baseUrl: cx.baseUrl, situacao: cx.situacao, fonte: fonteDe(cx),
    empresa: cx.empresa ?? null, ultimoTeste: cx.ultimoTeste ?? null, ultimaSincronizacaoCompleta: cx.ultimaSincronizacaoCompleta ?? null,
    ultimaConsulta: cx.ultimaConsulta ?? null, mapaDeUnidades: cx.mapaDeUnidades ?? {},
    escopo: { restrito: cx.escopo?.restrito === true, autorizados: cx.escopo?.autorizados ?? [], em: cx.escopo?.em ?? null }, emExecucao: cx.execucao ? { recurso: cx.execucao.recurso, desde: cx.execucao.desde } : null,
  });

  // ── Configuração ───────────────────────────────────────────────────────────────────────────────────────────────────────

  async function configurarConexaoDoPonto(ctx, { fornecedor = FORNECEDOR_AVANTEONE, ambiente, baseUrl, mapaDeUnidades = {}, autorizados = undefined }) {
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      if (fornecedor !== FORNECEDOR_AVANTEONE) falhar(CODIGO.ENTRADA_INVALIDA, "Fornecedor de ponto não suportado.", { campo: "fornecedor" });
      let amb; let url;
      try { amb = validarAmbiente(ambiente); url = validarBaseUrlAvanteOne(baseUrl); } catch (e) { falhar(CODIGO.ENTRADA_INVALIDA, e.message, { campo: "baseUrl" }); }
      for (const [k, v] of Object.entries(mapaDeUnidades ?? {})) { exigirTexto(k, "unidadeExterna", { max: 60 }); exigirUuid(v, "unidadeLotacaoId"); }
      const chave = `conexao-ponto:${fornecedor}:${amb}`;
      const ja = await tx.buscarPorChave(c, TIPO.CONEXAO_PONTO, chave);
      if (ja) {
        if (ja.baseUrl !== url) falhar(CODIGO.OPERACAO_INVALIDA, "Esta conexão já existe com outro endereço — desative-a e crie outra.", { motivo: "ENDERECO_DIFERENTE" });
        return publica(ja.situacao === "ATIVA" && JSON.stringify(ja.mapaDeUnidades ?? {}) === JSON.stringify(mapaDeUnidades) ? ja
          : await b.alterar(tx, c, TIPO.CONEXAO_PONTO, ja, { situacao: "ATIVA", mapaDeUnidades }, EVENTO_HISTORICO.CORRECAO, "Conexão do ponto reconfigurada"));
      }
      // Com `autorizados` a conexão já NASCE restrita: a primeira descoberta nunca grava quem está fora da lista.
      const escopo = autorizados === undefined ? undefined : { restrito: true, autorizados: normalizarAutorizados(autorizados), em: b.agora() };
      return publica(await b.criar(tx, c, TIPO.CONEXAO_PONTO, { chaveIdempotencia: chave, fornecedor, ambiente: amb, baseUrl: url, situacao: "ATIVA", mapaDeUnidades, ...(escopo ? { escopo } : {}) }, `Conexão ${fornecedor} ${amb}${escopo ? " (lista fechada)" : ""}`));
    });
  }

  /**
   * Define (ou revoga) a lista fechada da conexão. Restrito = só os ids listados são lidos/gravados/devolvidos daqui em diante.
   * Revogar um id: tirá-lo da lista (as próximas leituras o ignoram; o vínculo confirmado fica no histórico, sem novos dados).
   * Não pode ser trocada durante uma sincronização em andamento (evita uma execução com metade do escopo antigo).
   */
  async function definirEscopoDoPonto(ctx, { conexaoId, restrito, autorizados = [], justificativa }) {
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const cx = await conexaoOuFalhar(tx, c, conexaoId);
      const just = exigirTexto(justificativa, "justificativa", { max: 300 });
      if (cx.execucao && Date.parse(b.agora()) - Date.parse(cx.execucao.desde) < TRAVA_DA_SINCRONIZACAO_MS) falhar(CODIGO.OPERACAO_INVALIDA, "Há uma sincronização em andamento — aguarde terminar para mudar a lista.", { motivo: "SINCRONIZACAO_EM_ANDAMENTO" });
      const novo = { restrito: restrito === true || restrito === "true", autorizados: normalizarAutorizados(autorizados), em: b.agora() };
      if (!novo.restrito && novo.autorizados.length) falhar(CODIGO.ENTRADA_INVALIDA, "Lista de autorizados só vale com a conexão restrita.", { campo: "restrito" });
      const atual = cx.escopo ?? { restrito: false, autorizados: [] };
      if (atual.restrito === novo.restrito && JSON.stringify(atual.autorizados ?? []) === JSON.stringify(novo.autorizados)) return publica(cx);
      return publica(await b.alterar(tx, c, TIPO.CONEXAO_PONTO, cx, { escopo: novo }, EVENTO_HISTORICO.CORRECAO, `Lista fechada: ${novo.restrito ? `${novo.autorizados.length} autorizado(s)` : "aberta"} — ${just}`));
    });
  }

  async function desativarConexaoDoPonto(ctx, { conexaoId, justificativa }) {
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const cx = await conexaoOuFalhar(tx, c, conexaoId);
      if (cx.situacao === "INATIVA") return publica(cx);
      return publica(await b.alterar(tx, c, TIPO.CONEXAO_PONTO, cx, { situacao: "INATIVA", execucao: null }, EVENTO_HISTORICO.MUDANCA_ESTADO, exigirTexto(justificativa, "justificativa", { max: 300 })));
    });
  }

  // ── Trava de execução (uma por conexão) e registro da sincronização ──────────────────────────────────────────────────────

  async function travar(ctx, conexaoId, recurso, chave) {
    return b.executar(ctx, ACAO.COLABORADORES_CONFERIR, async (c, tx) => {
      const cx = await conexaoOuFalhar(tx, c, conexaoId);
      if (cx.situacao !== "ATIVA") falhar(CODIGO.OPERACAO_INVALIDA, "Conexão desativada.", { motivo: "CONEXAO_INATIVA" });
      const agora = b.agora();
      if (cx.execucao && Date.parse(agora) - Date.parse(cx.execucao.desde) < TRAVA_DA_SINCRONIZACAO_MS && cx.execucao.chave !== chave) {
        falhar(CODIGO.OPERACAO_INVALIDA, "Já há uma sincronização desta conexão em andamento — aguarde terminar.", { motivo: "SINCRONIZACAO_EM_ANDAMENTO", recurso: cx.execucao.recurso, desde: cx.execucao.desde });
      }
      return b.alterar(tx, c, TIPO.CONEXAO_PONTO, cx, { execucao: { chave, recurso, desde: agora } }, EVENTO_HISTORICO.MUDANCA_ESTADO, `Início: ${recurso}`);
    });
  }

  /** Grava o registro da execução e solta a trava numa só transação (idempotente pela chave). */
  async function concluir(ctx, conexaoId, { chave, recurso, modo = "MANUAL", inicio = null, fim = null, falha = null, resumo = {}, erros = [], completo = false, extrasConexao = {}, gravar = null }) {
    return b.executar(ctx, ACAO.COLABORADORES_CONFERIR, async (c, tx) => {
      const ja = await tx.buscarPorChave(c, TIPO.SINCRONIZACAO_PONTO, `sync:${chave}`);
      const cx = await conexaoOuFalhar(tx, c, conexaoId);
      if (ja) return { registro: ja, conexao: publica(cx), repetida: true };
      const gravado = !falha && gravar ? await gravar(c, tx, cx) : {};
      const errosTodos = [...erros, ...(gravado.erros ?? [])];
      const situacao = falha ? SITUACAO_SINCRONIZACAO.FALHOU : errosTodos.length || !completo ? SITUACAO_SINCRONIZACAO.CONCLUIDA_COM_ERROS : SITUACAO_SINCRONIZACAO.CONCLUIDA;
      const registro = await b.criar(tx, c, TIPO.SINCRONIZACAO_PONTO, {
        chaveIdempotencia: `sync:${chave}`, fornecedor: fonteDe(cx), modo, situacao, versaoContrato: VERSAO_CONTRATO_PONTO, conexaoId: cx.id, recurso, inicio, fim,
        falha, resumo: { ...resumo, ...(gravado.resumo ?? {}) }, erros: errosTodos.slice(0, 500), completo: !falha && completo && !errosTodos.length, marcaIncremental: null,
        ...(gravado.extras ?? {}),
      }, `${recurso} ${situacao}`);
      const agora = b.agora();
      const mudancas = { execucao: null, ultimaConsulta: { em: agora, recurso, situacao }, ...extrasConexao };
      if (situacao === SITUACAO_SINCRONIZACAO.CONCLUIDA && [RECURSO_SINC.MARCACOES, RECURSO_SINC.HISTORICO, RECURSO_SINC.ESCALAS].includes(recurso)) {
        mudancas.ultimaSincronizacaoCompleta = { ...(cx.ultimaSincronizacaoCompleta ?? {}), [recurso]: { em: agora, inicio, fim } };
      }
      const novaCx = await b.alterar(tx, c, TIPO.CONEXAO_PONTO, cx, mudancas, EVENTO_HISTORICO.MUDANCA_ESTADO, `Fim: ${recurso} ${situacao}`);
      return { registro, conexao: publica(novaCx), repetida: false, ...(gravado.retorno ?? {}) };
    });
  }

  async function comTrava(ctx, conexaoId, recurso, chave, fn) {
    const k = exigirTexto(chave, "chave", { max: 120 });
    const repetida = await b.consultar(ctx, (c, tx) => tx.buscarPorChave(c, TIPO.SINCRONIZACAO_PONTO, `sync:${k}`));
    if (repetida) return { registro: repetida, repetida: true };
    await travar(ctx, conexaoId, recurso, k);
    try { return await fn(k); } catch (e) {
      // erro inesperado: registra a falha e solta a trava (o estado não avança)
      return concluir(ctx, conexaoId, { chave: k, recurso, falha: falhaDe(e) });
    }
  }
  const conexaoAtual = (ctx, conexaoId) => ler(ctx, (c, tx) => conexaoOuFalhar(tx, c, conexaoId));
  /** `cliente` pode ser o próprio cliente ou uma fábrica (conexão pública → cliente), montada no SERVIDOR com a credencial. */
  const resolverCliente = async (ctx, conexaoId, cliente) => (typeof cliente === "function" ? cliente(publica(await conexaoAtual(ctx, conexaoId))) : cliente);

  // ── Testar conexão ─────────────────────────────────────────────────────────────────────────────────────────────────────

  async function testarConexaoDoPonto(ctx, { conexaoId, cliente, chave }) {
    b.autorizarContexto(ctx, ACAO.COLABORADORES_CONFERIR);
    return comTrava(ctx, conexaoId, RECURSO_SINC.TESTE, chave, async (k) => {
      let empresa = null; let falha = null; const colaboradoresPorUnidade = {};
      try {
        const cli = await resolverCliente(ctx, conexaoId, cliente);
        empresa = await cli.empresa();
        for (const u of empresa.unidades.filter((x) => !x.desabilitada)) {
          const l = await cli.buscar(RECURSO.COLABORADORES, { unidadeExterna: u.idExterno });
          colaboradoresPorUnidade[u.idExterno] = l.total ?? l.registros.length;
        }
      } catch (e) { falha = falhaDe(e); }
      const agora = b.agora();
      const ultimoTeste = { em: agora, ok: !falha, falha, colaboradoresPorUnidade };
      return concluir(ctx, conexaoId, {
        chave: k, recurso: RECURSO_SINC.TESTE, falha, completo: !falha, resumo: { colaboradoresPorUnidade },
        // O CNPJ é INFORMAÇÃO DA FONTE: não altera CNPJ nem vínculo de ninguém.
        extrasConexao: { ultimoTeste, ...(empresa ? { empresa: { idExterno: empresa.idExterno, nome: empresa.nome, cnpj: empresa.cnpj, fuso: empresa.fuso, unidades: empresa.unidades } } : {}) },
      });
    });
  }

  // ── Colaboradores: prévia de correspondência e confirmação ─────────────────────────────────────────────────────────────

  async function internosParaCorrespondencia(tx, c, cx) {
    const [cols, ids, lots, vincs] = await Promise.all([lista(tx, c, TIPO.COLABORADOR), lista(tx, c, TIPO.IDENTIFICADOR_EXTERNO), lista(tx, c, TIPO.LOTACAO_COLABORADOR), lista(tx, c, TIPO.VINCULO_EMPREGATICIO)]);
    const hoje = b.hoje();
    const mapa = cx.mapaDeUnidades ?? {};
    const unidadesMapeadas = new Set(Object.values(mapa));
    return cols.map((col) => {
      const meus = ids.filter((i) => i.colaboradorId === col.id && i.situacao === "ATIVO");
      const lot = lotacaoEm(lots.filter((l) => l.colaboradorId === col.id), hoje).principal;
      // Lotação esperada: só quando a conexão tem mapa de unidades e o colaborador tem lotação vigente.
      const fonteEsperada = lot && unidadesMapeadas.size ? (unidadesMapeadas.has(lot.unidadeLotacaoId) ? fonteDe(cx) : "OUTRA_UNIDADE") : undefined;
      return {
        colaboradorId: col.id, nome: col.nome, situacao: col.situacao, matriculas: meus.filter((i) => i.tipo === "MATRICULA_DP").map((i) => i.valor),
        identificadores: meus.filter((i) => i.tipo === "PONTO_EXTERNO").map((i) => ({ fonte: i.fonte, valor: i.valor })), fonteEsperada,
        vinculoConfirmado: vincs.some((v) => v.colaboradorId === col.id && v.situacao === "CONFIRMADO"),
      };
    }).filter((i) => i.situacao !== "DESLIGADO" || i.identificadores.length);
  }

  /** Lê TODOS os funcionários ativos (todas as páginas, todas as unidades) e grava a PRÉVIA classificada. Nada é vinculado. */
  async function sincronizarColaboradoresDoPonto(ctx, { conexaoId, cliente, chave }) {
    b.autorizarContexto(ctx, ACAO.COLABORADORES_CONFERIR);
    return comTrava(ctx, conexaoId, RECURSO_SINC.COLABORADORES, chave, async (k) => {
      const cx = await conexaoAtual(ctx, conexaoId);
      let falha = null; const externos = []; const erros = []; let completo = true; let paginas = 0; let descartados = 0;
      try {
        const cli = await resolverCliente(ctx, conexaoId, cliente);
        const empresa = await cli.empresa();
        for (const u of empresa.unidades) {
          const l = await cli.buscar(RECURSO.COLABORADORES, { unidadeExterna: u.idExterno });
          paginas += l.paginas; erros.push(...l.erros.filter((e) => e?.idExterno == null || permitido(cx, e.idExterno))); completo &&= l.completo !== false;
          descartados += l.registros.filter((r) => !permitido(cx, r.idExterno)).length;
          externos.push(...l.registros.filter((r) => permitido(cx, r.idExterno)).map((r) => ({ fonte: fonteDe(cx), idExterno: r.idExterno, nome: r.nome, matricula: r.matricula, unidadeExterna: r.unidadeExterna, unidadeNome: r.unidadeNome, setor: r.setor, ativo: r.ativo, contratos: r.contratos })));
        }
      } catch (e) { falha = falhaDe(e); }
      return concluir(ctx, conexaoId, {
        chave: k, recurso: RECURSO_SINC.COLABORADORES, falha, erros, completo,
        gravar: async (c, tx, conexao) => {
          const corr = classificarCorrespondencias({ externos, internos: await internosParaCorrespondencia(tx, c, conexao) });
          const previa = corr.itens.map((i) => ({ externo: i.externo, classe: i.classe, motivo: i.motivo, ambiguo: i.ambiguo, candidatos: i.candidatos, alertas: i.alertas }));
          return {
            resumo: { paginas, localizados: externos.length, contagem: corr.contagem, ...(escopoDe(conexao).restrito ? { foraDaListaFechada: descartados } : {}) },
            extras: { previa, naoLocalizados: corr.naoLocalizados.map((x) => ({ colaboradorId: x.colaboradorId, nome: x.nome })) },
            retorno: { contagem: corr.contagem, previa, naoLocalizados: corr.naoLocalizados.map((x) => ({ colaboradorId: x.colaboradorId, nome: x.nome })) },
          };
        },
      });
    });
  }

  async function ultimaPrevia(tx, c, cx) {
    return (await lista(tx, c, TIPO.SINCRONIZACAO_PONTO, { fornecedor: fonteDe(cx) }))
      .filter((s) => s.recurso === RECURSO_SINC.COLABORADORES && s.situacao !== SITUACAO_SINCRONIZACAO.FALHOU && Array.isArray(s.previa))
      .sort((x, y) => y.criadoEm.localeCompare(x.criadoEm))[0] ?? null;
  }

  /**
   * Confirma UMA correspondência (decisão humana com justificativa): grava o identificador PONTO_EXTERNO com a fonte do ambiente e
   * associa as escalas já recebidas desse funcionário. Recusa se o funcionário não estiver na última prévia, se o colaborador já tiver
   * outro id nesta fonte ou se o id já for de outro colaborador.
   */
  async function confirmarCorrespondenciaDoPonto(ctx, { conexaoId, idExterno, colaboradorId, justificativa }) {
    return b.executar(ctx, ACAO.COLABORADORES_GERIR, async (c, tx) => {
      const cx = await conexaoOuFalhar(tx, c, conexaoId);
      const just = exigirTexto(justificativa, "justificativa", { max: 300 });
      if (!permitido(cx, idExterno)) falhar(CODIGO.OPERACAO_INVALIDA, "Este id do ponto não está na lista fechada desta conexão.", { motivo: "FORA_DA_LISTA_FECHADA" });
      const col = await b.obterOuFalhar(tx, c, TIPO.COLABORADOR, exigirUuid(colaboradorId, "colaboradorId"), "Colaborador");
      const id = exigirTexto(String(idExterno ?? ""), "idExterno", { max: 120 });
      const previa = await ultimaPrevia(tx, c, cx);
      const item = previa?.previa?.find((p) => p.externo.idExterno === id);
      if (!item) falhar(CODIGO.OPERACAO_INVALIDA, "Este funcionário não está na última consulta do ponto — sincronize os colaboradores antes.", { motivo: "FORA_DA_PREVIA" });
      const fonte = fonteDe(cx);
      const ids = (await lista(tx, c, TIPO.IDENTIFICADOR_EXTERNO, { tipo: "PONTO_EXTERNO" })).filter((i) => i.fonte === fonte && i.situacao === "ATIVO");
      const doId = ids.find((i) => i.valor === id);
      if (doId && doId.colaboradorId !== col.id) falhar(CODIGO.POSSIVEL_DUPLICIDADE, "Este id do ponto já está vinculado a outro colaborador.", { motivo: "IDENTIFICADOR_EM_USO" });
      if (doId) return { identificador: doId, repetida: true };
      const outro = ids.find((i) => i.colaboradorId === col.id && i.valor !== id);
      if (outro) falhar(CODIGO.POSSIVEL_DUPLICIDADE, "Este colaborador já tem outro id neste ambiente do ponto — confira antes (identificador conflitante).", { motivo: "IDENTIFICADOR_CONFLITANTE", valorAtual: outro.valor });
      const ident = await b.criar(tx, c, TIPO.IDENTIFICADOR_EXTERNO, {
        chaveIdempotencia: `ident:PONTO_EXTERNO:${fonte}:${id}`, colaboradorId: col.id, tipo: "PONTO_EXTERNO", fonte, valor: id, situacao: "ATIVO",
        nomeNaOrigem: item.externo.nome, classeNaPrevia: item.classe, alertasNaPrevia: item.alertas, previaId: previa.id, conexaoId: cx.id,
      }, `Correspondência confirmada: ${just}`);
      let escalas = 0;
      for (const e of await lista(tx, c, TIPO.ESCALA_PONTO, { fonte, colaboradorExterno: id })) {
        if (e.colaboradorId) continue;
        await b.alterar(tx, c, TIPO.ESCALA_PONTO, e, { colaboradorId: col.id }, EVENTO_HISTORICO.CORRECAO, "Escala associada ao colaborador confirmado"); escalas += 1;
      }
      return { identificador: ident, escalasAssociadas: escalas, repetida: false };
    });
  }

  // ── Marcações e escalas ────────────────────────────────────────────────────────────────────────────────────────────────

  function exigirPeriodo(inicio, fim) {
    exigirVigencia(inicio, fim);
    if (!fim) falhar(CODIGO.ENTRADA_INVALIDA, "Informe o fim do período.", { campo: "fim" });
    const dias = (Date.parse(fim) - Date.parse(inicio)) / 86400000 + 1;
    if (dias > PERIODO_MAXIMO_DIAS) falhar(CODIGO.ENTRADA_INVALIDA, `Período de até ${PERIODO_MAXIMO_DIAS} dias por execução.`, { campo: "fim" });
    if (fim > b.hoje()) falhar(CODIGO.ENTRADA_INVALIDA, "O período não pode passar de hoje.", { campo: "fim" });
  }

  /**
   * Funcionários a consultar: só os VINCULADOS (e, com lista fechada, só os autorizados) — marcações E escalas.
   * 09/12/2026: antes as escalas eram lidas de todos os da prévia "para associar depois", o que gravava escalas de pessoas sem
   * vínculo (inclusive de outra organização). Ao confirmar um vínculo novo, a próxima sincronização traz as escalas dele.
   */
  async function funcionarios(ctx, cx) {
    return ler(ctx, async (c, tx) => {
      const fonte = fonteDe(cx);
      return (await lista(tx, c, TIPO.IDENTIFICADOR_EXTERNO, { tipo: "PONTO_EXTERNO" })).filter((i) => i.fonte === fonte && i.situacao === "ATIVO" && permitido(cx, i.valor)).map((i) => i.valor);
    });
  }

  async function lerPorFuncionario(cliente, recurso, ids, inicio, fim) {
    const registros = []; const erros = []; const falhas = []; let paginas = 0; let completo = true;
    for (const id of ids) {
      try {
        const l = await cliente.buscar(recurso, { inicio, fim, colaboradorExterno: id });
        registros.push(...l.registros); erros.push(...l.erros); paginas += l.paginas; completo &&= l.completo !== false;
      } catch (e) { falhas.push({ funcionario: id, ...falhaDe(e) }); completo = false; }
    }
    return { registros, erros, falhas, paginas, completo };
  }

  async function gravarEscalas(tx, c, fonte, registros) {
    const vinculos = await mapaDeIdentificadores(tx, c, fonte);
    const saida = { novas: 0, alteradas: 0, iguais: 0 };
    for (const r of registros) {
      const chave = `escala:${fonte}:${r.colaboradorExterno}:${r.data}`;
      const atual = await tx.buscarPorChave(c, TIPO.ESCALA_PONTO, chave);
      const dados = { colaboradorId: vinculos.get(r.colaboradorExterno) ?? atual?.colaboradorId ?? null, fonte, colaboradorExterno: r.colaboradorExterno, data: r.data, tipo: r.tipo, previstoSeg: r.previstoSeg, revisao: r.revisao, situacao: "RECEBIDA",
        fuso: r.fuso, escalaId: r.escalaId, origemEscala: r.origemEscala, intervalos: r.intervalos, pausas: r.pausas, intervaloTrabalhoSeg: r.intervaloTrabalhoSeg, contaPausas: r.contaPausas };
      if (!atual) { await b.criar(tx, c, TIPO.ESCALA_PONTO, { chaveIdempotencia: chave, ...dados }); saida.novas += 1; continue; }
      if (atual.revisao === r.revisao && atual.colaboradorId === dados.colaboradorId) { saida.iguais += 1; continue; }
      await b.alterar(tx, c, TIPO.ESCALA_PONTO, atual, dados, EVENTO_HISTORICO.CORRECAO, atual.revisao === r.revisao ? "Escala associada ao colaborador" : "Escala alterada no ponto (conteúdo diferente do recebido antes)");
      saida.alteradas += 1;
    }
    return saida;
  }

  /** Depois de gravar: reconsolida as competências tocadas e atualiza as provisões que já existem. Falha aqui não desfaz a gravação. */
  async function aposGravar(ctx, inicio, fim) {
    const out = [];
    for (const comp of competenciasDoPeriodo(inicio, fim)) {
      try {
        const cons = await consolidarCompetencia(ctx, { competencia: comp });
        let prov = null;
        try { prov = await atualizarProvisoesExistentes(ctx, { competencia: comp }); } catch (e) { prov = { erro: falhaDe(e).motivo }; }
        out.push({ competencia: comp, consolidados: cons.colaboradores, provisoes: prov });
      } catch (e) { out.push({ competencia: comp, erro: falhaDe(e).motivo }); }
    }
    return out;
  }

  async function sincronizar(ctx, { conexaoId, cliente, inicio, fim, chave, marcacoes = true, escalas = true, recurso, modo = "MANUAL" }) {
    b.autorizarContexto(ctx, ACAO.COLABORADORES_CONFERIR);
    exigirPeriodo(inicio, fim);
    const r = await comTrava(ctx, conexaoId, recurso, chave, async (k) => {
      const cx = await conexaoAtual(ctx, conexaoId);
      const fonte = fonteDe(cx);
      let cli;
      try { cli = await resolverCliente(ctx, conexaoId, cliente); } catch (e) { return concluir(ctx, conexaoId, { chave: k, recurso, modo, inicio, fim, falha: falhaDe(e) }); }
      const quem = await funcionarios(ctx, cx);
      // Defesa em profundidade: mesmo que o fornecedor devolva registros de outra pessoa, só os de quem foi pedido são gravados.
      const soDeQuem = (lido) => (lido ? { ...lido, registros: lido.registros.filter((r) => quem.includes(String(r.colaboradorExterno))) } : null);
      const lidoE = soDeQuem(escalas ? await lerPorFuncionario(cli, RECURSO.ESCALAS, quem, inicio, fim) : null);
      const lidoM = soDeQuem(marcacoes ? await lerPorFuncionario(cli, RECURSO.MARCACOES, quem, inicio, fim) : null);
      const falhas = [...(lidoE?.falhas ?? []), ...(lidoM?.falhas ?? [])];
      const completo = (lidoE?.completo ?? true) && (lidoM?.completo ?? true);
      return concluir(ctx, conexaoId, {
        chave: k, recurso, modo, inicio, fim, completo, erros: [...(lidoE?.erros ?? []), ...(lidoM?.erros ?? []), ...falhas.map((f) => ({ ...f, motivo: f.motivo }))],
        resumo: { paginas: (lidoE?.paginas ?? 0) + (lidoM?.paginas ?? 0), funcionariosComFalha: falhas.length },
        gravar: async (c, tx) => {
          const resumo = {}; const erros = [];
          if (lidoE) resumo.escalas = { lidas: lidoE.registros.length, ...(await gravarEscalas(tx, c, fonte, lidoE.registros)) };
          if (lidoM) {
            const g = await gravarMarcacoes(tx, c, fonte, lidoM.registros, await mapaDeIdentificadores(tx, c, fonte), cx.mapaDeUnidades ?? {});
            resumo.marcacoes = { lidas: lidoM.registros.length, novas: g.novas, alteradas: g.revisadas, removidas: g.removidas, iguais: g.iguais, emFolhaFechada: g.emFolhaFechada.length };
            erros.push(...g.semVinculo.map((s) => ({ ...s, motivo: "COLABORADOR_NAO_VINCULADO" })), ...g.emFolhaFechada.map((s) => ({ ...s, motivo: "FOLHA_FECHADA_VIRA_PENDENCIA_RETROATIVA" })));
          }
          return { resumo, erros };
        },
      });
    });
    if (r.repetida || r.registro?.situacao === SITUACAO_SINCRONIZACAO.FALHOU) return r;
    return { ...r, atualizacao: await aposGravar(ctx, inicio, fim) };
  }

  const sincronizarMarcacoesDoPonto = (ctx, e) => sincronizar(ctx, { ...e, escalas: false, recurso: RECURSO_SINC.MARCACOES });
  const sincronizarEscalasDoPonto = (ctx, e) => sincronizar(ctx, { ...e, marcacoes: false, recurso: RECURSO_SINC.ESCALAS });
  const importarPeriodoHistoricoDoPonto = (ctx, e) => sincronizar(ctx, { ...e, recurso: RECURSO_SINC.HISTORICO });

  /**
   * Janelas da sincronização automática: competência corrente até hoje e a anterior inteira enquanto a folha dela não estiver fechada
   * (reconsulta de competência aberta para capturar correções feitas no ponto).
   */
  async function janelasAbertas(ctx, { hoje = b.hoje() } = {}) {
    return ler(ctx, async (c, tx) => {
      const atual = hoje.slice(0, 7);
      const [a, m] = atual.split("-").map(Number);
      const anterior = m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
      const out = [];
      const fAnt = await folhaAtual(tx, c, anterior);
      if (!(fAnt && FOLHA_FECHADA.includes(fAnt.estado))) out.push({ inicio: `${anterior}-01`, fim: diasDaCompetencia(anterior).at(-1) });
      out.push({ inicio: `${atual}-01`, fim: hoje });
      return out;
    });
  }

  // ── Leituras ───────────────────────────────────────────────────────────────────────────────────────────────────────────

  async function consultarIntegracoesDoPonto(ctx, { conector = null } = {}) {
    return ler(ctx, async (c, tx) => {
      const [conexoes, ids, sincs, escalas, vincs] = await Promise.all([lista(tx, c, TIPO.CONEXAO_PONTO), lista(tx, c, TIPO.IDENTIFICADOR_EXTERNO, { tipo: "PONTO_EXTERNO" }), lista(tx, c, TIPO.SINCRONIZACAO_PONTO), lista(tx, c, TIPO.ESCALA_PONTO), lista(tx, c, TIPO.VINCULO_EMPREGATICIO)]);
      const porConexao = [];
      for (const cx of conexoes) {
        const fonte = fonteDe(cx);
        const minhas = sincs.filter((s) => s.fornecedor === fonte).sort((x, y) => y.criadoEm.localeCompare(x.criadoEm));
        const vinculados = ids.filter((i) => i.fonte === fonte && i.situacao === "ATIVO");
        const marc = (await lista(tx, c, TIPO.MARCACAO_PONTO, { fonte }));
        const previaBruta = minhas.find((s) => s.recurso === RECURSO_SINC.COLABORADORES && Array.isArray(s.previa));
        const previa = previaBruta ? { ...previaBruta, previa: previaBruta.previa.filter((i) => permitido(cx, i.externo.idExterno)) } : null;
        const cnpjFonte = String(cx.empresa?.cnpj ?? "").replace(/\D/g, "");
        const vinculadosIds = new Set(vinculados.map((v) => v.colaboradorId));
        // CNPJ da fonte × empresa empregadora conhecida dos vinculados (informada ou confirmada) — só sinaliza; nada muda.
        const divergenciasDeCnpj = cnpjFonte ? vincs.filter((v) => vinculadosIds.has(v.colaboradorId) && v.situacao !== "DESCARTADO" && v.cnpj !== cnpjFonte).map((v) => ({ colaboradorId: v.colaboradorId, cnpjInterno: v.cnpj, fonte: v.fonte, situacao: v.situacao })) : [];
        porConexao.push({
          ...publica(cx),
          indicadores: {
            colaboradoresLocalizados: previa?.resumo?.localizados ?? null, colaboradoresVinculados: vinculados.length,
            marcacoesImportadas: marc.length, marcacoesAlteradas: marc.filter((m) => m.alteradaNaOrigem).length,
            marcacoesIgnoradasNaOrigem: marc.filter((m) => m.origem && (m.origem.valida === false || m.origem.desabilitada === true || (m.origem.situacao && m.origem.situacao !== "confirmed"))).length,
            escalasImportadas: escalas.filter((e) => e.fonte === fonte && permitido(cx, e.colaboradorExterno)).length, escalasSemColaborador: escalas.filter((e) => e.fonte === fonte && !e.colaboradorId && permitido(cx, e.colaboradorExterno)).length,
            pendencias: (previa?.previa ?? []).filter((p) => p.classe !== "CONFIRMADA" || p.alertas.length).length + (previa?.naoLocalizados?.length ?? 0),
            errosUltimaExecucao: minhas[0]?.erros?.length ?? 0, divergenciasDeCnpj: divergenciasDeCnpj.length,
          },
          divergenciasDeCnpj,
          correspondencias: previa ? {
            em: previa.criadoEm, contagem: previa.resumo?.contagem ?? null, naoLocalizados: previa.naoLocalizados ?? [],
            itens: previa.previa.slice(0, 300).map((i) => ({ ...i, vinculadoA: vinculados.find((x) => x.valor === i.externo.idExterno)?.colaboradorId ?? null })),
          } : null,
          ultimasExecucoes: minhas.slice(0, 10).map((s) => ({ id: s.id, recurso: s.recurso, situacao: s.situacao, modo: s.modo, inicio: s.inicio, fim: s.fim, em: s.criadoEm, resumo: s.resumo, erros: (s.erros ?? []).length, falha: s.falha })),
        });
      }
      return {
        versaoContrato: VERSAO_CONTRATO_PONTO, conector: { habilitado: conector?.habilitado === true, fornecedor: conector?.fornecedor ?? null, motivo: conector?.motivo ?? null, ambientes: (conector?.ambientes ?? []).map((a) => ({ ambiente: String(a.ambiente), baseUrl: String(a.baseUrl), comCredencial: a.comCredencial === true })) },
        conexoes: porConexao,
        // legado (fase 2): visão geral
        sincronizacoes: sincs.sort((x, y) => y.criadoEm.localeCompare(x.criadoEm)).slice(0, 50).map((s) => ({ ...s, previa: undefined, naoLocalizados: undefined })),
        identificadoresDoPonto: ids.length,
      };
    });
  }

  async function consultarCorrespondenciasDoPonto(ctx, { conexaoId }) {
    return ler(ctx, async (c, tx) => {
      const cx = await conexaoOuFalhar(tx, c, conexaoId);
      const p = await ultimaPrevia(tx, c, cx);
      const fonte = fonteDe(cx);
      const ids = (await lista(tx, c, TIPO.IDENTIFICADOR_EXTERNO, { tipo: "PONTO_EXTERNO" })).filter((i) => i.fonte === fonte && i.situacao === "ATIVO");
      return { conexao: publica(cx), previaId: p?.id ?? null, em: p?.criadoEm ?? null, contagem: p?.resumo?.contagem ?? null,
        itens: (p?.previa ?? []).filter((i) => permitido(cx, i.externo.idExterno)).map((i) => ({ ...i, vinculadoA: ids.find((x) => x.valor === i.externo.idExterno)?.colaboradorId ?? null })), naoLocalizados: p?.naoLocalizados ?? [] };
    });
  }

  async function consultarLogsDoPonto(ctx, { conexaoId }) {
    return ler(ctx, async (c, tx) => {
      const cx = await conexaoOuFalhar(tx, c, conexaoId);
      return (await lista(tx, c, TIPO.SINCRONIZACAO_PONTO, { fornecedor: fonteDe(cx) })).sort((x, y) => y.criadoEm.localeCompare(x.criadoEm)).slice(0, 100)
        .map((s) => ({ id: s.id, recurso: s.recurso ?? "MARCACOES", modo: s.modo, situacao: s.situacao, inicio: s.inicio, fim: s.fim, em: s.criadoEm, por: s.criadoPor, resumo: s.resumo, completo: s.completo ?? null, falha: s.falha, erros: (s.erros ?? []).slice(0, 50) }));
    });
  }

  /** Jornada apurada (só tempo) de um colaborador no período: previsto × realizado, intervalos, noturno (com regra), excedente, faltas. */
  async function consultarJornadaApurada(ctx, { colaboradorId, inicio, fim, exigirLotacaoEm = null }) {
    exigirVigencia(inicio, fim);
    return ler(ctx, async (c, tx) => {
      const id = exigirUuid(colaboradorId, "colaboradorId");
      if (c.leituraPorLotacaoDe) exigirLotacaoEm = c.leituraPorLotacaoDe;
      if (exigirLotacaoEm && !lotadoNaUnidadeNoPeriodo(await lista(tx, c, TIPO.LOTACAO_COLABORADOR, { colaboradorId: id }), exigirLotacaoEm, inicio, fim ?? inicio)) falhar(CODIGO.NAO_ENCONTRADO, "Colaborador não encontrado.", { tipo: "COLABORADOR" });
      const [marc, esc, regras] = await Promise.all([lista(tx, c, TIPO.MARCACAO_PONTO, { colaboradorId: id }), lista(tx, c, TIPO.ESCALA_PONTO, { colaboradorId: id }), lista(tx, c, TIPO.REGRA_TRABALHISTA)]);
      const fuso = esc.find((e) => e.fuso)?.fuso ?? marc.find((m) => m.origem?.fuso)?.origem?.fuso ?? "America/Fortaleza";
      const desloc = deslocamentoDoFuso(fuso, `${inicio}T12:00:00Z`) ?? -180;
      const margem = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
      const ap = apurarJornada({
        marcacoes: marc.filter((m) => m.momento.slice(0, 10) >= margem(inicio, -1) && m.momento.slice(0, 10) <= margem(fim, 1)), escalas: esc.filter((e) => e.data >= inicio && e.data <= fim), regras, inicio, fim, deslocamentoMin: desloc,
      });
      return { colaboradorId: id, fuso, deslocamentoMin: desloc, natureza: "APURACAO_DE_TEMPO", homologado: false, ...ap };
    }, true);
  }

  /**
   * Apuração mensal do FORNECEDOR (month-register) de um colaborador já vinculado nesta conexão — leitura AO VIVO, nada é gravado nem
   * somado: fica ao lado do cálculo independente (consultarJornadaApurada) e dos eventos da contabilidade, rotulada como referência.
   */
  async function consultarApuracaoDoFornecedor(ctx, { conexaoId, colaboradorId, competencia, cliente }) {
    b.autorizarContexto(ctx, ACAO.COLABORADORES_CONFERIR);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(competencia ?? ""))) falhar(CODIGO.ENTRADA_INVALIDA, "Competência inválida (AAAA-MM).", { campo: "competencia" });
    const { cx, idExterno } = await ler(ctx, async (c, tx) => {
      const conexao = await conexaoOuFalhar(tx, c, conexaoId);
      const id = exigirUuid(colaboradorId, "colaboradorId");
      const ident = (await lista(tx, c, TIPO.IDENTIFICADOR_EXTERNO, { tipo: "PONTO_EXTERNO" })).find((i) => i.fonte === fonteDe(conexao) && i.situacao === "ATIVO" && i.colaboradorId === id);
      if (!ident) falhar(CODIGO.OPERACAO_INVALIDA, "Colaborador sem vínculo confirmado neste ambiente do ponto.", { motivo: "SEM_VINCULO_NO_PONTO" });
      if (!permitido(conexao, ident.valor)) falhar(CODIGO.OPERACAO_INVALIDA, "Este id do ponto não está na lista fechada desta conexão.", { motivo: "FORA_DA_LISTA_FECHADA" });
      return { cx: conexao, idExterno: ident.valor };
    });
    const cli = await resolverCliente(ctx, cx.id, cliente);
    if (typeof cli.apuracaoMensal !== "function") falhar(CODIGO.OPERACAO_INVALIDA, "O conector não oferece a apuração mensal.", { motivo: "SEM_APURACAO_MENSAL" });
    const [ano, mes] = competencia.split("-").map(Number);
    const r = await cli.apuracaoMensal({ colaboradorExterno: idExterno, ano, mes });
    return { ...r, colaboradorId, competencia, fonte: fonteDe(cx), avisos: [
      "Referência do fornecedor: não substitui o cálculo do Financeiro nem os eventos da contabilidade.",
      "O total trabalhado do fornecedor inclui o intervalo; hora extra diária e sem tolerância; noturno só em hora de relógio.",
      "Feriados dependem do cadastro do ambiente; dias anteriores ao uso do ponto podem aparecer como falta.",
    ] };
  }

  return {
    consultarApuracaoDoFornecedor,
    configurarConexaoDoPonto, definirEscopoDoPonto, desativarConexaoDoPonto, testarConexaoDoPonto, sincronizarColaboradoresDoPonto, confirmarCorrespondenciaDoPonto,
    sincronizarMarcacoesDoPonto, sincronizarEscalasDoPonto, importarPeriodoHistoricoDoPonto, janelasAbertas,
    consultarIntegracoesDoPonto, consultarCorrespondenciasDoPonto, consultarLogsDoPonto, consultarJornadaApurada,
  };
}
