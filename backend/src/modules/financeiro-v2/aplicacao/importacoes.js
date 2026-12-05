// Importações financeiras: receber → validar → PRÉVIA → confirmação autorizada → gravar em transação → relatório.
//
// Princípios:
//   - receber um arquivo NÃO grava operação financeira nenhuma: guarda o original no cofre, registra a ficha do documento
//     e a importação com sua prévia. Só a confirmação (permissão financeiro_v2.importar + impressão da prévia revisada)
//     grava os registros de fonte — e mesmo eles NÃO são vendas, despesas nem saldos: importar ≠ confirmar ≠ conciliar.
//   - a confirmação RELÊ o arquivo do cofre (com conferência de hash) e refaz a análise: se algo mudou desde a prévia
//     (outra importação entrou, o arquivo foi adulterado), a confirmação é recusada;
//   - divergências nunca são "acertadas": ficam na prévia e no relatório; confirmar com pendências exige aceite e justificativa;
//   - a mesma origem não entra duas vezes (chave fonte + tipo + identificador, única por escopo no banco);
//   - versão corrigida de um relatório entra como SUBSTITUIÇÃO explícita: os registros anteriores ficam marcados como
//     substituídos (nunca apagados) e a nova importação passa a valer.
import { FUSO_PADRAO_DA_UNIDADE } from "../dominio/tempo.js";
import { sugerirPeriodoDo76 } from "../dominio/periodo76.js";
import { exigirFonteDaUnidade, fontesDaUnidade } from "./fontesDeFaturamento.js";
import { ehRelatorioSwf } from "../importacao/fontes/swf.js";
import { CODIGO, ErroFinanceiro, falhar } from "../dominio/erros.js";
import { CONFERENCIA_REGISTRO, ESTADO_IMPORTACAO as E, EVENTO_HISTORICO, SITUACAO_CORRESPONDENCIA, SITUACAO_REGISTRO_FONTE, TIPO } from "../dominio/catalogos.js";
import { ACAO, autorizar } from "../dominio/contexto.js";
import { somar, subtrair } from "../dominio/dinheiro.js";
import { exigirCofre } from "../contratos/cofre.js";
import {
  validarConfirmacaoDeImportacao, validarGeracaoDeCandidatas, validarLeituraDeDocumento, validarPeriodo, validarRecebimentoDeArquivo,
  validarReferenciaDeImportacao,
} from "../contratos/importacao.js";
import { DIVERGENCIA, analisarArquivoCedendo, canonico, sha256 } from "../importacao/motor.js";
import { PERIODO_AMPLO, identificarArquivo } from "../importacao/identificacao.js";
import { proporCandidatas } from "../importacao/correspondencias.js";
import { compararIncremental, datasDoPeriodo as datasEntre, efeitosPorRegistro, itemAlterado, naturezasDaAlteracao, registrosComEfeito, resolucaoDoDiaBloqueado, soTecnica } from "../importacao/incremental.js";

const CONCLUIDAS = [E.IMPORTADO, E.IMPORTADO_COM_PENDENCIAS];
const LIMITE_LISTA = 200;

/** Meses tocados pelo período (para a guarda de fechamento). */
function competenciasDoPeriodo(inicio, fim) {
  const lista = [];
  let [a, m] = inicio.slice(0, 7).split("-").map(Number);
  const [af, mf] = fim.slice(0, 7).split("-").map(Number);
  while (a < af || (a === af && m <= mf)) {
    lista.push(`${a}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) { m = 1; a += 1; }
  }
  return lista;
}

const somaDias = (data, dias) => new Date(Date.parse(`${data}T00:00:00Z`) + dias * 86400000).toISOString().slice(0, 10);

/**
 * @param {object} b base (aplicacao/base.js)
 * @param {object} deps
 * @param {object} [deps.cofre] porta do cofre de documentos (obrigatória para importar e ler originais)
 * @param {object} deps.fontes registro de adaptadores (importacao/fontes/index.js)
 * @param {(escopo, fonte) => string[]|null} [deps.estabelecimentosDaUnidade] identificadores de estabelecimento cadastrados
 * @param {{registrar: Function}} deps.acessosNegados registro de tentativas de acesso negadas (sem conteúdo de documento)
 */
/**
 * 04/12 — PARTIÇÃO da fonte (iFood: a loja oficial de cada linha). O arquivo só é comparado com o que já foi gravado da(s) mesma(s)
 * partição(ões): uma importação de uma loja nunca aponta ausentes, bloqueios ou contradições nos registros da outra loja do escopo.
 * Fonte sem partição: nada muda. Registro sem partição informada fica sempre no escopo da comparação (nunca é escondido).
 */
const particoesDe = (adaptador, registros) => (adaptador.particao ? [...new Set(registros.map(adaptador.particao).filter(Boolean))].sort() : []);
function daMesmaParticao(adaptador, registros) {
  if (!adaptador.particao) return () => true;
  const doArquivo = new Set(particoesDe(adaptador, registros));
  if (!doArquivo.size) return () => true;
  return (r) => { const p = adaptador.particao(r); return !p || doArquivo.has(p); };
}

const resumoDeImportacao = (x) => ({ id: x.id, estado: x.estado, periodoInicio: x.periodoInicio, periodoFim: x.periodoFim, criadoEm: x.criadoEm ?? null, descricao: x.descricao ?? null });

/** Onde o arquivo recebido ficou: durável (sobrevive a reinício, por `retencaoDias`) ou só na memória do processo (30 min). */
const guardaDe = (g) => (g?.duravel === true ? { duravel: true, retencaoDias: g.retencaoDias ?? null } : { duravel: false, validadeMinutos: g?.semGuarda ? 30 : null });
export function operacoesDeImportacao(b, { cofre, fontes, estabelecimentosDaUnidade, acessosNegados }) {
  const exigirOCofre = () => {
    if (!cofre) falhar(CODIGO.COFRE_INDISPONIVEL, "Importações exigem um cofre de documentos privado configurado.");
    return exigirCofre(cofre);
  };

  /** Analisa o arquivo e o confronta com o que já foi gravado no escopo (sem gravar nada). */
  async function montarPrevia(tx, cx, imp, adaptador, bytes) {
    // SWF: a loja que o SWF imprime precisa ser uma das lojas cadastradas nas fontes de faturamento da unidade.
    const configUnidade = await tx.buscarPorChave(cx, TIPO.CONFIGURACAO_UNIDADE, "unidade");
    const lojasSwf = ehRelatorioSwf(adaptador.tipoRelatorio) ? fontesDaUnidade(configUnidade).lojasSwf : [];
    const analise = await analisarArquivoCedendo({
      bytes, adaptador, periodo: { inicio: imp.periodoInicio, fim: imp.periodoFim },
      estabelecimentosDaUnidade: lojasSwf.length ? lojasSwf : estabelecimentosDaUnidade?.(cx, adaptador.fonte) ?? null,
      contexto: { fusoHorario: configUnidade?.fusoHorario || FUSO_PADRAO_DA_UNIDADE },
    });
    // Relatórios que sabem detectar contradição com importações anteriores (ex.: movimentações de caixa): divergência que exige aceite explícito;
    // as linhas anteriores ausentes neste arquivo só são substituídas na CONFIRMAÇÃO aceita, nunca antes (e nunca apagadas: ficam no histórico).
    let contradicoes = { divergencias: [], ausentes: [] };
    if (adaptador.conflitosComImportadas && analise.registros.length) {
      const anteriores = (await tx.listar(cx, TIPO.REGISTRO_FONTE, { onde: { fonte: imp.fonte, tipoRelatorio: imp.tipoRelatorio } }))
        .filter((r) => r.situacao === SITUACAO_REGISTRO_FONTE.ATIVO && r.importacaoId !== imp.id && r.importacaoId !== imp.substituiImportacaoId)
        .filter(daMesmaParticao(adaptador, analise.registros));
      contradicoes = adaptador.conflitosComImportadas({ registros: analise.registros, anteriores, periodo: { inicio: imp.periodoInicio, fim: imp.periodoFim } });
    }
    // 04/12 — fonte com várias lojas no mesmo escopo (iFood: Sanduíches e Saladas): a versão corrigida só substitui a MESMA loja.
    const particoesDoArquivo = particoesDe(adaptador, analise.registros);
    if (adaptador.particao && imp.substituiImportacaoId) {
      const daAnterior = new Set((await tx.listar(cx, TIPO.REGISTRO_FONTE, { onde: { importacaoId: imp.substituiImportacaoId } })).map(adaptador.particao).filter(Boolean));
      const faltam = [...daAnterior].filter((x) => !particoesDoArquivo.includes(x));
      if (faltam.length) analise.erros.push({ codigo: "VERSAO_DE_OUTRA_LOJA", mensagem: `A importação que esta versão substituiria é de outra loja (${faltam.join(", ")}). Uma loja nunca substitui a outra: importe este arquivo como importação própria.` });
    }
    const novos = [];
    const jaImportados = [];
    const conflitos = [];
    // Os registros ativos do período são lidos UMA vez e servem às duas comparações (por chave e incremental): antes a mesma massa
    // era carregada duas vezes. Só as chaves que não estão entre eles voltam ao banco, em lotes.
    const anterioresDoPeriodo = await anterioresNoPeriodo(tx, cx, imp, adaptador, analise.registros);
    const doPeriodo = new Map(anterioresDoPeriodo.map((r) => [r.chaveIdempotencia, r]));
    const foraDoPeriodo = analise.registros.filter((r) => !doPeriodo.has(r.chave)).map((r) => r.chave);
    const gravados = await tx.buscarPorChaves(cx, TIPO.REGISTRO_FONTE, foraDoPeriodo);
    for (const r of analise.registros) { const g = doPeriodo.get(r.chave); if (g) gravados.set(r.chave, g); }
    for (const r of analise.registros) {
      const existente = gravados.get(r.chave) ?? null;
      if (!existente || (imp.substituiImportacaoId && existente.importacaoId === imp.substituiImportacaoId)) novos.push(r);
      else if (existente.impressao === r.impressao) jaImportados.push(r);
      else conflitos.push(r);
    }
    // Financeiro 3.0 — análise INCREMENTAL (período inteiro, registro a registro e data a data). Para todas as fontes ela só INFORMA
    // (prévia e calendário de cobertura); a fonte que declara `incremental.aplicarModificados` passa a aplicar, registro a registro,
    // as alterações sem efeito financeiro (as com efeito ficam bloqueadas como pendência de revisão, como antes).
    const incremental = await analisarIncremental(tx, cx, imp, adaptador, analise.registros, gravados, anterioresDoPeriodo, conflitos.length > 0);
    const aplicaModificados = adaptador.incremental?.aplicarModificados === true && !imp.substituiImportacaoId;
    const modificar = aplicaModificados ? incremental.modificados : [];
    const chavesModificar = new Set(modificar.map((m) => m.registro.chave));
    const conflitosRestantes = conflitos.filter((r) => !chavesModificar.has(r.chave));
    // Natureza de cada conflito: o registro continua NÃO regravado (a versão gravada vale, como antes), mas só o que muda valor,
    // dia, mês, classificação ou repasse vira divergência. Anotação técnica (campo que a fonte declara) é contada à parte.
    const camposTecnicos = adaptador.camposTecnicos ?? [];
    const porNatureza = {};
    const mudancasDeDia = [];
    const conflitosReais = [];
    for (const r of conflitosRestantes) {
      const g = gravados.get(r.chave);
      const naturezas = naturezasDaAlteracao(g, r, camposTecnicos);
      for (const x of naturezas) porNatureza[x] = (porNatureza[x] ?? 0) + 1;
      if (soTecnica(naturezas)) continue;
      conflitosReais.push({ r, naturezas });
      if (naturezas.includes("DATA_OPERACIONAL") && mudancasDeDia.length < LIMITE_LISTA) mudancasDeDia.push({ linha: r.linha, antes: g?.dataReferencia ?? null, depois: r.data, mudaCompetencia: naturezas.includes("COMPETENCIA"), valorCentavos: r.valorCentavos, naturezas });
    }
    const NOME_NATUREZA = { DATA_OPERACIONAL: "dia operacional", COMPETENCIA: "competência", VALOR: "valor", CLASSIFICACAO: "classificação", REPASSE: "repasse", OUTROS_CAMPOS: "outros campos" };
    const ausentesComoDivergencia = aplicaModificados && !adaptador.conflitosComImportadas ? incremental.ausentes : [];
    const substituirDias = aplicaModificados ? incremental.substituicoesDeDia.filter((s) => !s.bloqueada) : [];
    const diasBloqueados = incremental.substituicoesDeDia.filter((s) => s.bloqueada);
    const divergencias = [
      ...analise.divergencias,
      ...conflitosReais.map(({ r, naturezas }) => ({ codigo: DIVERGENCIA.CONFLITO_COM_IMPORTADO, mensagem: `Linha ${r.linha}: esta origem já foi importada com conteúdo diferente — muda ${naturezas.map((x) => NOME_NATUREZA[x] ?? x).join(", ")} (envie como versão corrigida).`, linha: r.linha, naturezas })),
      ...contradicoes.divergencias,
      ...ausentesComoDivergencia.map((g) => ({ codigo: "REGISTRO_AUSENTE_NO_ARQUIVO", mensagem: `Registro de ${g.dataReferencia} gravado antes não aparece neste arquivo: confira se é cancelamento posterior ou arquivo incompleto (nada é apagado).`, linha: g.linha })),
      ...(aplicaModificados ? diasBloqueados : []).map((s) => ({ codigo: "DIA_ALTERADO_COM_EFEITO", mensagem: `Dia ${s.data}: o relatório mudou registros sem identificador estável e ${s.comEfeito.length} deles já têm efeito (venda, baixa, conciliação ou conferência). Nada foi trocado: mantenha a versão atual (confirme) ou desfaça os efeitos listados e importe de novo.`, data: s.data })),
    ];
    const impressao = sha256(canonico({
      importacao: imp.id, documento: imp.documentoId, erros: analise.erros, divergencias, substituir: contradicoes.ausentes.map((r) => r.id),
      novos: novos.map((r) => [r.chave, r.impressao]), jaImportados: jaImportados.map((r) => r.chave), conflitos: conflitosRestantes.map((r) => r.chave),
      ...(modificar.length ? { modificar: modificar.map((m) => [m.anterior.id, m.registro.chave, m.registro.impressao]) } : {}),
      ...(substituirDias.length ? { substituirDias: substituirDias.map((s) => [s.data, s.saem.map((g) => g.id).sort()]) } : {}),
    }));
    const resumo = {
      reconhecido: analise.reconhecido, compatibilidade: analise.compatibilidade, ...(adaptador.particao ? { lojasNoArquivo: particoesDoArquivo } : {}),
      erros: analise.erros.slice(0, LIMITE_LISTA), totalErros: analise.erros.length,
      divergencias: divergencias.slice(0, LIMITE_LISTA), totalDivergencias: divergencias.length,
      // Centro 3.0: contagem por código (a lista acima é limitada) — a tela separa aviso sem efeito de divergência que pede decisão.
      divergenciasPorCodigo: divergencias.reduce((m, d) => ({ ...m, [d.codigo]: (m[d.codigo] ?? 0) + 1 }), {}),
      controles: analise.controles,
      contagens: {
        linhasLidas: analise.controles.linhasLidas ?? 0, registros: analise.registros.length, novos: novos.length, jaImportados: jaImportados.length,
        conflitos: conflitosRestantes.length, conflitosTecnicos: porNatureza.TECNICA ?? 0, conflitosPorNatureza: porNatureza, duplicadosNoArquivo: analise.duplicadosNoArquivo.length, substituiriam: contradicoes.ausentes.length,
        modificados: modificar.length, diasSubstituidos: substituirDias.length,
      },
      incremental: {
        aplicaModificados, contagens: incremental.contagens, resumoDatas: incremental.resumoDatas, impacto: incremental.impacto, arquivo: incremental.arquivo,
        datas: incremental.datas.slice(0, 100),
        alterados: [...incremental.modificados, ...incremental.bloqueados].slice(0, LIMITE_LISTA).map((m) => itemAlterado(m, camposTecnicos)),
        mudancasDeDia,
        ausentes: incremental.ausentes.slice(0, 50).map((g) => ({ data: g.dataReferencia, tipoRegistro: g.tipoRegistro, idExterno: g.idExterno ?? null, valorCentavos: g.valorCentavos, importacaoId: g.importacaoId })),
        substituicoesDeDia: incremental.substituicoesDeDia.slice(0, 62).map((s) => ({ data: s.data, saem: s.saem.length, entram: s.entram.length, saemCentavos: s.saemCentavos, entramCentavos: s.entramCentavos, diferencaCentavos: s.entramCentavos - s.saemCentavos, bloqueada: s.bloqueada, aplicada: aplicaModificados && !s.bloqueada, ...(s.resolucao ? { resolucao: s.resolucao } : {}) })),
      },
      duplicadosNoArquivo: analise.duplicadosNoArquivo.slice(0, 50),
      amostra: analise.registros.slice(0, 10).map((r) => ({ linha: r.linha, tipoRegistro: r.tipoRegistro, idExterno: r.idExterno, data: r.data, valorCentavos: r.valorCentavos })),
    };
    // Financeiro 3.0 — o 76 do SWF não imprime o período: SUGESTÃO (nunca aplicada sozinha) a partir do 45, conferida pela loja.
    if (imp.tipoRelatorio === "SWF_CANAIS" && analise.controles?.swf) resumo.sugestaoDePeriodo76 = await sugestaoDePeriodo76(tx, cx, imp, analise.controles.swf);
    return { analise, novos, jaImportados, conflitos: conflitosRestantes, modificar, substituirDias, incremental, divergencias, erros: analise.erros, paraSubstituir: contradicoes.ausentes, impressao, resumo };
  }

  async function sugestaoDePeriodo76(tx, cx, imp, swf) {
    const dias45 = new Map();
    for (const x of await tx.listar(cx, TIPO.REGISTRO_FONTE, { onde: { tipoRegistro: "TOTAL_DIA_TODOS_CANAIS", situacao: SITUACAO_REGISTRO_FONTE.ATIVO } })) if (Number.isSafeInteger(x.dados?.totalCentavos)) dias45.set(x.dataReferencia, x.dados.totalCentavos);
    const lojas = (await tx.buscarPorChave(cx, TIPO.CONFIGURACAO_UNIDADE, "unidade"))?.lojasSwf ?? [];
    const norm = (t) => String(t ?? "").normalize("NFD").replace(/\p{M}/gu, "").replace(/^\d+\s*-\s*/, "").trim().toLowerCase();
    const lojaConfere = !lojas.length || !swf.lojas?.length ? null : swf.lojas.every((l) => lojas.some((c) => norm(c) === norm(l)));
    const s = sugerirPeriodoDo76({ totalCentavos: swf.totalCentavos, porCanal: swf.porCanal ?? {}, lojaConfere }, { dias45 });
    return { ...s, declarado: { inicio: imp.periodoInicio, fim: imp.periodoFim }, declaradoIgualAoSugerido: s.periodo ? s.periodo.inicio === imp.periodoInicio && s.periodo.fim === imp.periodoFim : null };
  }

  /** O que já está gravado e ativo no período do arquivo, só da(s) mesma(s) partição(ões) (nada na versão corrigida explícita). */
  async function anterioresNoPeriodo(tx, cx, imp, adaptador, registros) {
    if (!imp.periodoInicio || !imp.periodoFim || imp.substituiImportacaoId) return [];
    const daParticao = daMesmaParticao(adaptador, registros);
    return registrosAtivosNoPeriodo(tx, cx, imp.fonte, imp.tipoRelatorio, { inicio: imp.periodoInicio, fim: imp.periodoFim }, (r) => r.importacaoId !== imp.id && daParticao(r));
  }

  /** Registros ATIVOS da fonte/relatório com data no período — o intervalo vai para o banco (nunca o histórico inteiro), em páginas. */
  async function registrosAtivosNoPeriodo(tx, cx, fonte, tipoRelatorio, periodo, manter) {
    const saida = [];
    for (let deslocamento = 0; ; deslocamento += 500) {
      const { itens } = await tx.paginar(cx, TIPO.REGISTRO_FONTE, {
        onde: { fonte, tipoRelatorio, situacao: SITUACAO_REGISTRO_FONTE.ATIVO }, desde: { dataReferencia: periodo.inicio }, ate: { dataReferencia: periodo.fim },
        ordem: [{ campo: "dataReferencia" }, { campo: "id" }], limite: 500, deslocamento, contar: false,
      });
      for (const r of itens) if (manter(r)) saida.push(r); // o que é de outra loja não fica retido
      if (itens.length < 500) return saida;
    }
  }

  /** Lê o necessário para a comparação incremental, em poucas consultas (nunca uma por linha). */
  async function analisarIncremental(tx, cx, imp, adaptador, registros, gravados, anterioresDoPeriodo, temConflitos) {
    const periodo = imp.periodoInicio && imp.periodoFim ? { inicio: imp.periodoInicio, fim: imp.periodoFim } : null;
    let comEfeito = new Set();
    let efeitos = new Map();
    const importacoes = new Map();
    // Fonte com registros sem identidade estável: o efeito dos que podem sair precisa ser conhecido também sem conflito de chave.
    const semIdentidade = adaptador.incremental?.semIdentidade ?? null;
    if (temConflitos || (semIdentidade && anterioresDoPeriodo.some(semIdentidade))) {
      const fontesDeEfeito = {
        propostas: await tx.listar(cx, TIPO.PROPOSTA, { onde: { fonte: imp.fonte, tipoRelatorio: imp.tipoRelatorio } }),
        divergencias: await tx.listar(cx, TIPO.DIVERGENCIA_FONTE), correspondencias: await tx.listar(cx, TIPO.CORRESPONDENCIA),
      };
      comEfeito = registrosComEfeito(fontesDeEfeito);
      efeitos = efeitosPorRegistro(fontesDeEfeito);
      const ids = new Set(registros.map((r) => gravados.get(r.chave)?.importacaoId).filter(Boolean));
      for (const id of ids) { const i = await tx.obter(cx, TIPO.IMPORTACAO, id); if (i) importacoes.set(id, i); }
    }
    // Dia COMPROVADAMENTE completo: o arquivo foi recebido depois do fim do dia (horário de Brasília) e o total do arquivo confere.
    const recebidoNoDia = new Date(new Date(imp.criadoEm ?? b.agora()).getTime() - 3 * 3600_000).toISOString().slice(0, 10);
    const diasCompletos = new Set(periodo && semIdentidade ? datasEntre(periodo.inicio, periodo.fim).filter((d) => d < recebidoNoDia) : []);
    const comparacao = compararIncremental({ registros, gravados, anterioresDoPeriodo, comEfeito, importacoes, periodo, detectarAusentes: !adaptador.conflitosComImportadas, semIdentidade, diasCompletos });
    // Substituição explícita: o que a versão anterior tinha sai inteiro; a análise por data continua valendo como informação.
    // Dia bloqueado: o que prende cada registro e o procedimento seguro (manter a versão atual ou desfazer os efeitos e reimportar).
    for (const sd of comparacao.substituicoesDeDia ?? []) {
      if (!sd.bloqueada) continue;
      const conferidos = sd.saem.filter((g) => g.conferencia && g.conferencia !== "NAO_CONFERIDO" && !(efeitos.get(g.id)?.length)).map((g) => g.id);
      sd.resolucao = resolucaoDoDiaBloqueado(sd, efeitos, conferidos);
    }
    return comparacao;
  }

  // A 1ª tentativa mantém a chave de sempre (as já gravadas não mudam); as seguintes, só após uma tentativa rejeitada, levam o número.
  const chaveDaImportacao = (documentoId, tipoRelatorio, n) => `importacao:${documentoId}:${tipoRelatorio}${n > 1 ? `:t${n}` : ""}`;

  async function registrarNegado(ctx, documentoId, erro) {
    try {
      await acessosNegados.registrar({
        em: b.agora(), evento: "LEITURA_DE_DOCUMENTO_NEGADA", codigo: erro.codigo, documentoId: documentoId ?? null,
        usuarioId: ctx?.usuarioId ?? null, organizacaoId: ctx?.organizacaoId ?? null, unidadeId: ctx?.unidadeId ?? null,
      });
    } catch {
      // falha ao registrar não pode liberar o acesso: a negação continua valendo
    }
  }

  return {
    /**
     * Centro de Importações 3.0 — identifica UM arquivo pelo CONTEÚDO, SEM GRAVAR NADA (nem documento, nem importação, nem cofre):
     * fonte, relatório, período (impresso no documento ou deduzido das linhas), competências, lojas, se o MESMO arquivo já entrou
     * e quais importações anteriores do mesmo relatório cobrem o mesmo período. O operador não precisa conhecer SWF 03/45/76.
     * Exige a permissão de importar (é o primeiro passo de uma importação), embora só leia.
     */
    identificarArquivoParaImportacao(ctx, entrada) {
      const conteudo = entrada?.conteudo;
      if (!(conteudo instanceof Uint8Array) || !conteudo.byteLength) falhar(CODIGO.ENTRADA_INVALIDA, "Arquivo ausente ou vazio.", { campo: "conteudo" });
      const nome = String(entrada?.nome ?? "").slice(0, 200);
      // Só relatórios que o RECEBIMENTO aceita (a camada HTTP informa a lista fechada): nunca identifica algo que não daria para importar.
      const aceitos = Array.isArray(entrada?.relatoriosAceitos) ? new Set(entrada.relatoriosAceitos.map(String)) : null;
      return b.consultar(ctx, async (cx, tx) => {
        autorizar(cx, ACAO.IMPORTAR);
        await b.exigirConcessaoVigente(tx, cx, ACAO.IMPORTAR);
        const configUnidade = await tx.buscarPorChave(cx, TIPO.CONFIGURACAO_UNIDADE, "unidade");
        const permitido = (a) => { if (aceitos && !aceitos.has(a.tipoRelatorio)) return false; try { exigirFonteDaUnidade(configUnidade, a.fonte, a.tipoRelatorio); return true; } catch { return false; } };
        const lojasSwf = fontesDaUnidade(configUnidade).lojasSwf ?? [];
        const r = await identificarArquivo({
          bytes: conteudo, nome, fontes: fontes.listar(), permitido, contexto: { fusoHorario: configUnidade?.fusoHorario || FUSO_PADRAO_DA_UNIDADE },
          estabelecimentosDaUnidade: (a) => (ehRelatorioSwf(a.tipoRelatorio) && lojasSwf.length ? lojasSwf : estabelecimentosDaUnidade?.(cx, a.fonte) ?? null),
        });
        const i = r.identificado;
        if (!i) return { ...r, nome };
        // Datas do período largo (o 76 não imprime período e usa o declarado) não são período: ficam para o operador ou a sugestão.
        const real = (d) => (d && d !== PERIODO_AMPLO.inicio && d !== PERIODO_AMPLO.fim ? d : null);
        let periodoInicio = real(i.periodoInicio);
        let periodoFim = real(i.periodoFim);
        let origemDoPeriodo = i.periodoDeclaradoNoDocumento ? "DOCUMENTO" : periodoInicio ? "LINHAS" : "DESCONHECIDO";
        let sugestao76 = null;
        if (i.tipoRelatorio === "SWF_CANAIS" && !periodoInicio) {
          const analise = await analisarArquivoCedendo({ bytes: conteudo, adaptador: fontes.buscar(i.fonte, i.tipoRelatorio), periodo: PERIODO_AMPLO, contexto: {} });
          if (analise.controles?.swf) {
            sugestao76 = await sugestaoDePeriodo76(tx, cx, { periodoInicio: null, periodoFim: null }, analise.controles.swf);
            if (sugestao76?.periodo) { periodoInicio = sugestao76.periodo.inicio; periodoFim = sugestao76.periodo.fim; origemDoPeriodo = "SUGERIDO_PELO_45"; }
          }
        }
        const competencias = periodoInicio && periodoFim ? [...new Set(datasEntre(periodoInicio, periodoFim).map((d) => d.slice(0, 7)))] : i.competencias.filter((m) => real(`${m}-01`) && m !== PERIODO_AMPLO.fim.slice(0, 7));
        // O MESMO arquivo já recebido? (mesma impressão digital). E o que já cobre esse período no mesmo relatório.
        const documento = await tx.buscarPorChave(cx, TIPO.DOCUMENTO, `sha256:${sha256(conteudo)}`);
        const importacoes = (await tx.listar(cx, TIPO.IMPORTACAO, { onde: { tipoRelatorio: i.tipoRelatorio } })).filter((x) => x.estado !== E.REJEITADO);
        const mesmoArquivo = documento ? importacoes.filter((x) => x.documentoId === documento.id).map(resumoDeImportacao) : [];
        const sobrepostas = periodoInicio ? importacoes.filter((x) => x.periodoInicio <= periodoFim && periodoInicio <= x.periodoFim && x.documentoId !== documento?.id).map(resumoDeImportacao) : [];
        return {
          ...r, nome,
          identificado: { ...i, periodoInicio, periodoFim, origemDoPeriodo, competencias, ...(sugestao76 ? { sugestao76 } : {}), registros: i.periodoDeclaradoNoDocumento && !i.registros ? null : i.registros },
          jaRecebido: mesmoArquivo.length ? mesmoArquivo : null,
          importacoesNoPeriodo: sobrepostas,
        };
      });
    },

    /**
     * Passos 1–10: recebe o arquivo, guarda o original no cofre, registra documento + importação e devolve a PRÉVIA.
     * O mesmo arquivo (mesmo SHA-256) para o mesmo relatório devolve a importação já existente.
     */
    receberArquivoParaImportacao(ctx, entrada) {
      const c = validarRecebimentoDeArquivo(entrada);
      const adaptador = fontes.buscar(c.fonte, c.tipoRelatorio);
      return b.executar(ctx, ACAO.IMPORTAR, async (cx, tx) => {
        b.exigirNaoFutura(c.periodoFim, "periodoFim");
        // Fontes de faturamento da unidade: relatório de sistema que a unidade não usa é recusado antes de guardar qualquer coisa.
        exigirFonteDaUnidade(await tx.buscarPorChave(cx, TIPO.CONFIGURACAO_UNIDADE, "unidade"), c.fonte, c.tipoRelatorio);
        const guardado = await exigirOCofre().guardar(cx, { conteudo: c.conteudo, tipoMime: c.tipoMime });
        const chaveDoc = `sha256:${guardado.hashSha256}`;
        let anterior = null;
        let documentoAnterior = null;
        if (c.substituiImportacaoId) {
          anterior = await b.obterOuFalhar(tx, cx, TIPO.IMPORTACAO, c.substituiImportacaoId, "Importação anterior");
          if (anterior.fonte !== c.fonte || anterior.tipoRelatorio !== c.tipoRelatorio) falhar(CODIGO.IMPORTACAO_INVALIDA, "A versão corrigida precisa ser da mesma fonte e do mesmo relatório.");
          if (![...CONCLUIDAS, E.PRONTO_PARA_IMPORTAR].includes(anterior.estado)) falhar(CODIGO.IMPORTACAO_INVALIDA, "Só uma importação pronta ou importada pode ser substituída.", { estado: anterior.estado });
          documentoAnterior = await b.obterOuFalhar(tx, cx, TIPO.DOCUMENTO, anterior.documentoId, "Documento anterior");
        }
        let tentativa = 1;
        let documento = await tx.buscarPorChave(cx, TIPO.DOCUMENTO, chaveDoc);
        if (documento) {
          if (documento.origem !== c.fonte) falhar(CODIGO.IMPORTACAO_INVALIDA, "Este mesmo arquivo já está registrado como documento de outra fonte.");
          // Mesmo arquivo já recebido devolve a importação existente. EXCEÇÃO: uma tentativa REJEITADA não bloqueia o arquivo —
          // o erro costuma ser dos parâmetros (ex.: período declarado errado), e o arquivo é o mesmo. Nova tentativa = nova importação.
          for (let n = 1; ; n += 1) {
            const existente = await tx.buscarPorChave(cx, TIPO.IMPORTACAO, chaveDaImportacao(documento.id, c.tipoRelatorio, n));
            if (!existente) { tentativa = n; break; }
            if (existente.estado !== E.REJEITADO) return { importacao: existente, previa: existente.previa, repetido: true, guarda: guardaDe(guardado) };
          }
        } else {
          documento = await b.criar(tx, cx, TIPO.DOCUMENTO, {
            origem: c.fonte, arquivoId: guardado.arquivoId, hashSha256: guardado.hashSha256, tipo: adaptador.tipoDocumento,
            competencia: c.periodoInicio.slice(0, 7) === c.periodoFim.slice(0, 7) ? c.periodoInicio.slice(0, 7) : null,
            recebidoEm: b.hoje(), substituiId: documentoAnterior?.id ?? null, descricao: c.descricao,
            versaoDocumento: documentoAnterior ? documentoAnterior.versaoDocumento + 1 : 1, substituidoPorId: null, responsavelId: cx.usuarioId,
            chaveIdempotencia: chaveDoc, impressao: null,
          });
        }
        let imp = await b.criar(tx, cx, TIPO.IMPORTACAO, {
          fonte: c.fonte, tipoRelatorio: c.tipoRelatorio, formato: c.tipoMime, documentoId: documento.id, periodoInicio: c.periodoInicio,
          periodoFim: c.periodoFim, estado: E.RECEBIDO, compatibilidade: "SINTETICA", previa: null, impressaoPrevia: null, relatorio: null,
          substituiImportacaoId: anterior?.id ?? null, substituidaPorId: null, confirmadoPor: null, confirmadoEm: null, justificativa: null,
          chaveIdempotencia: chaveDaImportacao(documento.id, c.tipoRelatorio, tentativa), impressao: null,
        });
        imp = await b.alterar(tx, cx, TIPO.IMPORTACAO, imp, { estado: E.EM_VALIDACAO }, EVENTO_HISTORICO.IMPORTACAO);
        const previa = await montarPrevia(tx, cx, imp, adaptador, c.conteudo);
        imp = await b.alterar(tx, cx, TIPO.IMPORTACAO, imp, {
          estado: previa.erros.length ? E.REJEITADO : E.PRONTO_PARA_IMPORTAR, previa: previa.resumo, impressaoPrevia: previa.impressao,
          compatibilidade: previa.analise.compatibilidade,
        }, EVENTO_HISTORICO.IMPORTACAO);
        return { importacao: imp, previa: previa.resumo, repetido: false, guarda: guardaDe(guardado) };
      });
    },

    /** Refaz a prévia de uma importação ainda pronta (ex.: outra importação entrou depois da análise). */
    reavaliarImportacao(ctx, entrada) {
      const c = validarReferenciaDeImportacao(entrada);
      return b.executar(ctx, ACAO.IMPORTAR, async (cx, tx) => {
        const imp = await b.obterOuFalhar(tx, cx, TIPO.IMPORTACAO, c.importacaoId, "Importação");
        if (imp.estado !== E.PRONTO_PARA_IMPORTAR) falhar(CODIGO.TRANSICAO_INVALIDA, "Só uma importação pronta pode ser reavaliada.", { estado: imp.estado });
        const documento = await b.obterOuFalhar(tx, cx, TIPO.DOCUMENTO, imp.documentoId, "Documento");
        const arquivo = await exigirOCofre().ler(cx, documento.arquivoId);
        const previa = await montarPrevia(tx, cx, imp, fontes.buscar(imp.fonte, imp.tipoRelatorio), arquivo.conteudo);
        if (previa.impressao === imp.impressaoPrevia) return { importacao: imp, previa: imp.previa, mudou: false };
        const nova = await b.alterar(tx, cx, TIPO.IMPORTACAO, imp, { previa: previa.resumo, impressaoPrevia: previa.impressao }, EVENTO_HISTORICO.IMPORTACAO);
        return { importacao: nova, previa: previa.resumo, mudou: true };
      });
    },

    /** Passos 11–14: confirmação autorizada, gravação em UMA transação e relatório da importação. */
    confirmarImportacao(ctx, entrada) {
      const c = validarConfirmacaoDeImportacao(entrada);
      return b.executar(ctx, ACAO.CONFIRMAR_IMPORTACAO, async (cx, tx) => {
        let imp = await b.obterOuFalhar(tx, cx, TIPO.IMPORTACAO, c.importacaoId, "Importação");
        if (CONCLUIDAS.includes(imp.estado)) return { importacao: imp, relatorio: imp.relatorio, repetido: true };
        if (imp.estado !== E.PRONTO_PARA_IMPORTAR) falhar(CODIGO.TRANSICAO_INVALIDA, "Esta importação não está pronta para ser confirmada.", { estado: imp.estado });
        const adaptador = fontes.buscar(imp.fonte, imp.tipoRelatorio);
        // Uma confirmação por fonte+relatório de cada vez no escopo: a checagem de duplicidade contra o banco fica exata.
        await tx.travar(cx, `importacao:${imp.fonte}:${imp.tipoRelatorio}`, "EXCLUSIVA");
        for (const comp of competenciasDoPeriodo(imp.periodoInicio, imp.periodoFim)) await b.exigirCompetenciaEditavel(tx, cx, comp);
        const documento = await b.obterOuFalhar(tx, cx, TIPO.DOCUMENTO, imp.documentoId, "Documento");
        const arquivo = await exigirOCofre().ler(cx, documento.arquivoId);
        if (arquivo.hashSha256 !== documento.hashSha256) falhar(CODIGO.DOCUMENTO_INVALIDO, "O arquivo do cofre não confere com o documento registrado.");
        const previa = await montarPrevia(tx, cx, imp, adaptador, arquivo.conteudo);
        if (previa.impressao !== c.impressaoPrevia || previa.impressao !== imp.impressaoPrevia) {
          falhar(CODIGO.IMPORTACAO_INVALIDA, "A prévia mudou desde a revisão. Reavalie a importação e confirme a prévia nova.");
        }
        if (previa.erros.length) falhar(CODIGO.IMPORTACAO_INVALIDA, "A importação tem erros e não pode ser gravada.");
        const comPendencias = previa.divergencias.length > 0;
        if (comPendencias && !(c.aceitarPendencias && c.justificativa)) {
          falhar(CODIGO.IMPORTACAO_INVALIDA, "Há divergências: confirmar exige aceite explícito das pendências e justificativa.", { divergencias: previa.divergencias.length });
        }

        let substituidos = 0;
        if (imp.substituiImportacaoId) {
          const anterior = await b.obterOuFalhar(tx, cx, TIPO.IMPORTACAO, imp.substituiImportacaoId, "Importação anterior");
          if (adaptador.substituicaoCompleta) {
            const presentes = new Set(previa.analise.registros.map((r) => r.chave));
            const faltam = (await tx.listar(cx, TIPO.REGISTRO_FONTE, { onde: { importacaoId: anterior.id, situacao: SITUACAO_REGISTRO_FONTE.ATIVO } })).filter((r) => !presentes.has(r.chaveIdempotencia));
            if (faltam.length) falhar(CODIGO.IMPORTACAO_INVALIDA, `A versão corrigida não traz ${faltam.length} registro(s) da versão anterior: envie o relatório completo do período.`, { faltam: faltam.length });
          }
          if (anterior.estado === E.SUBSTITUIDO) falhar(CODIGO.IMPORTACAO_INVALIDA, "A importação anterior já foi substituída por outra versão.");
          const ativos = await tx.listar(cx, TIPO.REGISTRO_FONTE, { onde: { importacaoId: anterior.id, situacao: SITUACAO_REGISTRO_FONTE.ATIVO } });
          for (const r of ativos) {
            await b.alterar(tx, cx, TIPO.REGISTRO_FONTE, r, { situacao: SITUACAO_REGISTRO_FONTE.SUBSTITUIDO, substituidoPorImportacaoId: imp.id, chaveIdempotencia: `substituido:${r.id}` }, EVENTO_HISTORICO.SUBSTITUICAO);
            substituidos += 1;
          }
          await b.alterar(tx, cx, TIPO.IMPORTACAO, anterior, { estado: E.SUBSTITUIDO, substituidaPorId: imp.id }, EVENTO_HISTORICO.SUBSTITUICAO, c.justificativa);
          const docAnterior = await b.obterOuFalhar(tx, cx, TIPO.DOCUMENTO, anterior.documentoId, "Documento anterior");
          if (documento.substituiId === docAnterior.id && !docAnterior.substituidoPorId) {
            await b.alterar(tx, cx, TIPO.DOCUMENTO, docAnterior, { substituidoPorId: documento.id }, EVENTO_HISTORICO.SUBSTITUICAO);
          }
        }

        // Linhas anteriores que este arquivo contradiz (aceite explícito já exigido acima): ficam SUBSTITUÍDAS, preservadas no histórico, fora dos totais.
        for (const r of previa.paraSubstituir) {
          await b.alterar(tx, cx, TIPO.REGISTRO_FONTE, r, { situacao: SITUACAO_REGISTRO_FONTE.SUBSTITUIDO, substituidoPorImportacaoId: imp.id, chaveIdempotencia: `substituido:${r.id}` }, EVENTO_HISTORICO.SUBSTITUICAO, c.justificativa);
          substituidos += 1;
        }
        // Financeiro 3.0 — alterações sem efeito financeiro: SÓ o registro alterado é substituído (o anterior fica no histórico).
        for (const m of previa.modificar) {
          await b.alterar(tx, cx, TIPO.REGISTRO_FONTE, m.anterior, { situacao: SITUACAO_REGISTRO_FONTE.SUBSTITUIDO, substituidoPorImportacaoId: imp.id, chaveIdempotencia: `substituido:${m.anterior.id}` }, EVENTO_HISTORICO.SUBSTITUICAO, "Relatório posterior alterou este registro (sem efeito financeiro gravado).");
          substituidos += 1;
        }
        // Financeiro 3.0 — dia completo e comprovado de registros sem identidade estável: os que saíram do relatório são substituídos
        // pela versão do dia (histórico preservado; os que continuam iguais não são tocados; os novos entram logo abaixo).
        for (const s of previa.substituirDias ?? []) {
          for (const g of s.saem) {
            await b.alterar(tx, cx, TIPO.REGISTRO_FONTE, g, { situacao: SITUACAO_REGISTRO_FONTE.SUBSTITUIDO, substituidoPorImportacaoId: imp.id, chaveIdempotencia: `substituido:${g.id}` }, EVENTO_HISTORICO.SUBSTITUICAO, `Dia ${s.data} substituído pela versão completa do relatório (registro sem identificador estável, sem efeito financeiro).`);
            substituidos += 1;
          }
        }
        // Em lote, na MESMA transação: uma falha desfaz tudo (nada fica gravado pela metade) e a chave única barra duplicidade.
        await b.criarVarios(tx, cx, TIPO.REGISTRO_FONTE, [...previa.novos, ...previa.modificar.map((m) => m.registro)].map((r) => ({
            importacaoId: imp.id, documentoId: documento.id, fonte: imp.fonte, tipoRelatorio: imp.tipoRelatorio, tipoRegistro: r.tipoRegistro,
            idExterno: r.idExterno, identificacao: r.identificacao, linha: r.linha, dataReferencia: r.data, competencia: r.competencia,
            valorCentavos: r.valorCentavos, dados: r.dados, original: r.original, conferencia: CONFERENCIA_REGISTRO.NAO_CONFERIDO,
            situacao: SITUACAO_REGISTRO_FONTE.ATIVO, substituidoPorImportacaoId: null, chaveIdempotencia: r.chave, impressao: r.impressao,
          })));
        const relatorio = {
          inseridos: previa.novos.length, jaImportados: previa.jaImportados.length, conflitosNaoGravados: previa.conflitos.length, modificadosAplicados: previa.modificar.length,
          diasSubstituidos: (previa.substituirDias ?? []).map((s) => s.data),
          incremental: { datasNovas: previa.incremental.resumoDatas.novas, datasAlteradas: [...new Set([...previa.incremental.resumoDatas.alteradasRetroativamente, ...previa.modificar.map((m) => m.registro.data)])].sort(), datasComBloqueio: previa.incremental.resumoDatas.comBloqueio, impacto: previa.incremental.impacto },
          duplicadosNoArquivo: previa.analise.duplicadosNoArquivo.length, divergencias: previa.divergencias.length,
          registrosSubstituidos: substituidos, controles: previa.analise.controles,
          ...(adaptador.guardarConflitos ? { conflitos: previa.conflitos.map((r) => ({ chave: r.chave, impressao: r.impressao, data: r.data, valorCentavos: r.valorCentavos, tipoRegistro: r.tipoRegistro, idExterno: r.idExterno, identificacao: r.identificacao, linha: r.linha, dados: r.dados, original: r.original })) } : {}),
          observacao: "Importar não confirma, não concilia e não homologa: os registros entram como NÃO CONFERIDOS e sem efeito financeiro.",
        };
        imp = await b.alterar(tx, cx, TIPO.IMPORTACAO, imp, {
          estado: comPendencias ? E.IMPORTADO_COM_PENDENCIAS : E.IMPORTADO, relatorio, confirmadoPor: cx.usuarioId, confirmadoEm: b.agora(),
          justificativa: c.justificativa,
        }, EVENTO_HISTORICO.IMPORTACAO, c.justificativa);
        return { importacao: imp, relatorio, repetido: false };
        // Em LOTE (txEmLote): a substituição de milhares de registros e o histórico saem em poucos comandos, não 2 idas por registro.
      }, { lote: true });
    },

    rejeitarImportacao(ctx, entrada) {
      const c = validarReferenciaDeImportacao(entrada);
      return b.executar(ctx, ACAO.CONFIRMAR_IMPORTACAO, async (cx, tx) => {
        const imp = await b.obterOuFalhar(tx, cx, TIPO.IMPORTACAO, c.importacaoId, "Importação");
        if (imp.estado !== E.PRONTO_PARA_IMPORTAR) falhar(CODIGO.TRANSICAO_INVALIDA, "Só uma importação pronta pode ser rejeitada.", { estado: imp.estado });
        if (!c.justificativa) falhar(CODIGO.IMPORTACAO_INVALIDA, "Rejeitar exige justificativa.");
        return b.alterar(tx, cx, TIPO.IMPORTACAO, imp, { estado: E.REJEITADO }, EVENTO_HISTORICO.IMPORTACAO, c.justificativa);
      });
    },

    consultarImportacao(ctx, entrada) {
      const c = validarReferenciaDeImportacao(entrada);
      return b.consultar(ctx, async (cx, tx) => b.obterOuFalhar(tx, cx, TIPO.IMPORTACAO, c.importacaoId, "Importação"));
    },

    listarRegistrosImportados(ctx, entrada) {
      const c = validarReferenciaDeImportacao(entrada);
      return b.consultar(ctx, async (cx, tx) => {
        await b.obterOuFalhar(tx, cx, TIPO.IMPORTACAO, c.importacaoId, "Importação");
        return tx.listar(cx, TIPO.REGISTRO_FONTE, { onde: { importacaoId: c.importacaoId } });
      });
    },

    /** Original do documento, só para quem pode ver o escopo. Toda negativa fica registrada (sem conteúdo do arquivo). */
    async lerArquivoDoDocumento(ctx, entrada) {
      let documentoId = null;
      try {
        documentoId = validarLeituraDeDocumento(entrada).documentoId;
        return await b.consultar(ctx, async (cx, tx) => {
          const documento = await b.obterOuFalhar(tx, cx, TIPO.DOCUMENTO, documentoId, "Documento");
          const arquivo = await exigirOCofre().ler(cx, documento.arquivoId);
          if (arquivo.hashSha256 !== documento.hashSha256) falhar(CODIGO.DOCUMENTO_INVALIDO, "O arquivo do cofre não confere com o documento registrado.");
          return { documentoId, tipoMime: arquivo.tipoMime, tamanhoBytes: arquivo.tamanhoBytes, hashSha256: arquivo.hashSha256, conteudo: arquivo.conteudo };
        });
      } catch (e) {
        if (e instanceof ErroFinanceiro) await registrarNegado(ctx, documentoId, e);
        throw e;
      }
    },

    /**
     * Compara o faturamento do SAIPOS (vendas diárias, ou pedidos válidos) com o total do relatório de formas de pagamento.
     * Só DETECTA: nenhuma diferença vira ajuste, receita ou despesa.
     */
    compararRelatoriosSaipos(ctx, entrada) {
      const p = validarPeriodo(entrada);
      return b.consultar(ctx, async (cx, tx) => {
        const no = (r) => r.dataReferencia >= p.periodoInicio && r.dataReferencia <= p.periodoFim && r.situacao === SITUACAO_REGISTRO_FONTE.ATIVO;
        const saipos = await tx.listar(cx, TIPO.REGISTRO_FONTE, { onde: { fonte: "SAIPOS" }, predicado: no });
        const dias = saipos.filter((r) => r.tipoRegistro === "TOTAL_DIA");
        const pedidos = saipos.filter((r) => r.tipoRegistro === "PEDIDO" && !r.dados.cancelado);
        const formas = saipos.filter((r) => r.tipoRegistro === "TOTAL_FORMA");
        const soma = (l) => l.reduce((s, r) => somar(s, r.valorCentavos), 0);
        const fonteFaturamento = dias.length ? "FATURAMENTO_POR_DIA" : pedidos.length ? "PEDIDOS" : null;
        if (!fonteFaturamento || !formas.length) {
          return { comparavel: false, motivo: "Faltam relatórios do período: é preciso o faturamento e as formas de pagamento importados.", fonteFaturamento, faturamentoCentavos: null, formasDePagamentoCentavos: formas.length ? soma(formas) : null };
        }
        const faturamento = dias.length ? soma(dias) : soma(pedidos);
        const formasTotal = soma(formas);
        return {
          comparavel: true, fonteFaturamento, faturamentoCentavos: faturamento, formasDePagamentoCentavos: formasTotal,
          diferencaCentavos: subtrair(faturamento, formasTotal), divergente: faturamento !== formasTotal,
          observacao: "O total de formas de pagamento não é faturamento bruto. A diferença fica registrada para investigação; nenhum ajuste foi criado.",
        };
      });
    },

    /** Propõe candidatas de conciliação entre registros importados. Nada é confirmado aqui. */
    // (competenciaHomologada: ver o final do arquivo)
    gerarCandidatasDeConciliacao(ctx, entrada) {
      const c = validarGeracaoDeCandidatas(entrada);
      return b.executar(ctx, ACAO.CONCILIAR, async (cx, tx) => {
        const ate = somaDias(c.periodoFim, 10);
        const registros = await tx.listar(cx, TIPO.REGISTRO_FONTE, {
          onde: { situacao: SITUACAO_REGISTRO_FONTE.ATIVO }, predicado: (r) => r.dataReferencia >= c.periodoInicio && r.dataReferencia <= ate,
        });
        const { candidatas, semCandidato } = proporCandidatas(c.relacao, registros);
        const porId = new Map(registros.map((r) => [r.id, r]));
        let criadas = 0;
        let existentes = 0;
        let bloqueadasPorHomologacao = 0;
        for (const cand of candidatas) {
          const ids = [...cand.ladoA, ...cand.ladoB].map((r) => r.id).sort();
          const chave = `${c.relacao}|${sha256(ids.join(","))}`;
          if (await tx.buscarPorChave(cx, TIPO.CORRESPONDENCIA, chave)) { existentes += 1; continue; }
          // 06D: candidata cuja competência de conciliação (a mais recente dos registros) está homologada NÃO é criada.
          const comps = ids.map((id) => porId.get(id).competencia).filter(Boolean).sort();
          if (await competenciaHomologada(tx, cx, comps.at(-1))) { bloqueadasPorHomologacao += 1; continue; }
          const total = (l) => l.reduce((s, r) => somar(s, r.valorCentavos), 0);
          await b.criar(tx, cx, TIPO.CORRESPONDENCIA, {
            ladoA: cand.ladoA, ladoB: cand.ladoB, evidenciaDocumentoIds: [...new Set(ids.map((id) => porId.get(id).documentoId))],
            justificativa: `Proposta automática (${cand.regra}).`, diferencaCentavos: subtrair(total(cand.ladoA), total(cand.ladoB)),
            situacao: SITUACAO_CORRESPONDENCIA.CANDIDATA, responsavelId: null, decididoEm: null, justificativaDecisao: null,
            relacao: c.relacao, regra: cand.regra, forca: cand.forca, chaveIdempotencia: chave, impressao: null,
            competencia: comps[0] ?? null, competenciaDaConciliacao: comps.at(-1) ?? null,
          });
          criadas += 1;
        }
        return { relacao: c.relacao, criadas, existentes, bloqueadasPorHomologacao, ambiguas: candidatas.filter((x) => x.ambigua).length, semCandidato: semCandidato.length, registrosSemCandidato: semCandidato };
      });
    },
  };
}

/** 06D: trava compartilhada da competência (mesma transação) e diz se ela está homologada. */
export async function competenciaHomologada(tx, cx, competencia) {
  if (!competencia) return false;
  await tx.travar(cx, `competencia:${competencia}`, "COMPARTILHADA");
  const [c] = await tx.listar(cx, TIPO.COMPETENCIA, { onde: { competencia } });
  return c?.estado === "FECHAMENTO_HOMOLOGADO";
}
