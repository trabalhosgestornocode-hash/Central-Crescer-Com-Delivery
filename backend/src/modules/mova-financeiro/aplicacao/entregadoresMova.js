// MOVA — Agente 2, Frente D INTEGRADA: o entregador no WhatsApp, ligado ao fechamento OFICIAL do Financeiro.
//
// Não é um segundo módulo de entregadores: fechamento, nota, conferência e liberação são de Financeiro v2 (entregadoresProprios).
// Aqui:
//   - conversa privada do entregador (lista fechada por unidade; identidade = número/LID cadastrado, nunca o nome digitado);
//   - ele vê SÓ o próprio fechamento (consulta pela chave cadastrada, nunca pelo que ele digitar);
//   - a NFS-e em PDF vira anexo OFICIAL (anexarDocumentoDoEntregador) pela identidade OPERACIONAL, se houver concessão; sem ela,
//     fica PENDENTE_ANEXO para o Centro Financeiro. A conferência/liberação continua sendo a do Financeiro (exige "conciliar",
//     que a porta operacional não leva);
//   - rotina: segunda-feira no horário configurado, a mensagem da semana fechada; depois, a cobrança da nota perto do prazo.
//     Cada envio tem chave única (nunca repete); automação ausente ou pausada não envia nada. A saída passa pelo enviador de
//     sempre (mova.controle, marco de envio, destinos permitidos).
import { reais, dataBr } from "./respostas.js";
import { relatorioSemanalNoGrupo, avisoDeDemonstrativo, avisoDeLiberacao, avisoDeNotaNoGrupo, mensagemNotaConferida, mensagemCompetenciaDivergente, notaRecusadaPorCompetencia, substituivelPorCompetencia, conferirNotaDoEntregador, escolherSemanaDaNota, perguntaDePeriodoDaNota, interpretarEscolhaDePeriodo, repeticaoDaPerguntaDePeriodo, EXTENSAO_DA_NOTA, MIMES_DA_NOTA, mensagemCobrancaNota, mensagemSemanal, pendenciaDeNota, perguntaDeEmpresaDaNota, precisaCobrarNota, relatorioDeQuarta, respostaDaConferencia } from "../dominio/entregadores.js";
import { ErroTransitorio } from "../gateway/fila.js";
import { ESTADOS_RECUPERAVEIS, ESTADOS_VIVOS, TEXTO_NOTA, classificarFalhaDeAnexo, podeComunicarLiberacao, proximaTentativa } from "../dominio/recuperacaoNota.js";
import { referenciaDoConteudo } from "../gateway/evidencias.js";
import { criarAuxiliaresDeUnidade } from "./unidadesDoMova.js";
import { enfileiramentoDoTipo } from "../dominio/politicaEnvio.js";
import { validarSaidaDaIa } from "../ia/contratos.js";
import { criarIdentidadeFiscal } from "./identidadeFiscalMova.js";
import { avaliarNota, avaliarPrimeiraNota, FONTE, mascararDocumento, normalizarLeitura, tipoDoDocumento } from "../dominio/identidadeFiscal.js";
import { lerNotaSemIa } from "../dominio/leituraNotaFiscal.js";
import { validarXmlSeguro } from "../dominio/xmlSeguro.js";
import { INTENCAO, INTENCOES_PARA_IA, TEXTO_FIXO, interpretarPergunta, nomesDeOutros, redigirConsulta, validarInterpretacao } from "../dominio/consultaEntregador.js";

// 23/11: RELATORIO = quarta-feira (horário da automação; 08:00 pela decisão do proprietário) no grupo financeiro da unidade;
// AVISO_GRUPO = aviso de cada obrigação LIBERADA no grupo da unidade (a 1ª passada só registra o que já estava liberado).
export const AUTOMACAO = Object.freeze({ SEMANAL: "ENTREGADORES_SEMANAL", COBRANCA: "ENTREGADORES_COBRANCA", RELATORIO: "ENTREGADORES_RELATORIO", AVISO_GRUPO: "ENTREGADORES_AVISO_GRUPO" });
const AGUARDANDO = ["AGUARDANDO_NF", "NF_REJEITADA"];
const FUSO_MS = -3 * 3600 * 1000; // America/Fortaleza (UTC−3, sem horário de verão; igual a Brasília desde 2019)
const naoEncontrado = (e) => e?.codigo === "FV2_NAO_ENCONTRADO";

export const RESPOSTA_ENTREGADOR = Object.freeze({
  semFechamento: () => "Ainda não há fechamento seu nesta unidade. Quando a semana for fechada, mando o resumo por aqui.",
  indisponivel: () => "Não consegui consultar seu fechamento agora. Tente de novo em alguns minutos.",
  notaAnexada: (f, situacao) => situacao === "LIBERADO_PAGAMENTO"
    ? `Recebi sua nota da semana ${dataBr(f.semanaInicio)} (${reais(f.valorCentavos)}): conferida e pagamento liberado.`
    : `Recebi sua nota da semana ${dataBr(f.semanaInicio)} (${reais(f.valorCentavos)}) e anexei ao seu fechamento. Ela está em conferência; aviso quando o pagamento for liberado.`,
  notaJaRecebida: () => "Essa nota já tinha sido recebida. Se precisar trocar, envie o PDF novo.",
  notaRecusadaNoFinanceiro: () => "Recebi o arquivo, mas ele não pôde ser anexado automaticamente. O financeiro vai conferir e te retorna por aqui.",
  notaRecusada: (motivo) => ({
    NOTA_PRECISA_SER_PDF: "Para a nota fiscal, envie o PDF da NFS-e, o arquivo XML ou uma foto/print legível da nota.",
    NOTA_XML_INVALIDA: "Não consegui aceitar esse XML (ele não é uma NFS-e íntegra e segura). Envie o PDF da nota ou o XML original da prefeitura.",
    PAGAMENTO_JA_LIBERADO: "O pagamento dessa semana já foi liberado; não é preciso enviar nota de novo.",
    SEMANA_COM_DUPLICIDADE: "Essa semana está em revisão pelo financeiro. Aguarde o retorno antes de enviar a nota.",
    SEMANA_JA_TEM_NOTA: "Essa semana já tem nota fiscal recebida e não está aguardando outra. Se for de outra semana, envie de novo dizendo o período (ex.: \"semana 16/11\").",
    SEMANA_NAO_ENCONTRADA: "Não encontrei essa semana entre os seus fechamentos. O financeiro confere e te retorna por aqui.",
  })[motivo] ?? "Não achei uma semana sua aguardando nota. O financeiro confere e te retorna por aqui.",
});

/** Data local (Brasília) e hora "HH:MM" de um instante. */
function local(agora) {
  const d = new Date(agora.getTime() + FUSO_MS);
  return { dia: d.toISOString().slice(0, 10), hora: d.toISOString().slice(11, 16), semana: d.getUTCDay() };
}
const somarDias = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/**
 * @param {{cfg:object, porta:object, armazenamento:object, operacional?:object|null, obterEvidencia:Function, relogio?:Function, registrar?:Function}} deps
 */
export function criarEntregadoresMova({ cfg, porta, armazenamento: a, operacional = null, extrator = null, interpretador = null, leitorDeNota = null, obterEvidencia, relogio = () => new Date(), registrar = () => {}, avisosNoGrupo = {} }) {
  const { unidadeDe, rotuloDe, cnpjDe, grupoDaUnidade, escopoDe } = criarAuxiliaresDeUnidade({ cfg, avisosNoGrupo });
  const identidadeFiscal = criarIdentidadeFiscal({ cfg, porta, armazenamento: a, escopoDe, cnpjDe, registrar });
  const lerFechamentos = async (ent) => {
    try { return (await porta.ler("consultarEntregador", escopoDe(ent.unidadeId), { entregador: ent.chave })).fechamentos.filter((f) => f.entregador?.chave === ent.chave); }
    catch (e) { if (naoEncontrado(e)) return []; throw e; }
  };

  /** Mensagem no privado do entregador (o motor já conferiu conversa e número). Devolve { decisao, motivo, resposta, escopo }. */
  async function atender(evento, grupo) {
    // 23/11: um vínculo por empresa (Açaí, Subway…). Cada um tem o seu fechamento, a sua obrigação e a sua nota.
    const vinculos = (grupo.entregadores?.length ? grupo.entregadores : [grupo.entregador]).filter((v) => unidadeDe(v.unidadeId));
    if (!vinculos.length) return { decisao: "BLOQUEADO", motivo: "ENTREGADOR_SEM_UNIDADE_ATENDIDA", resposta: RESPOSTA_ENTREGADOR.semFechamento(), escopo: null };
    const porVinculo = [];
    try { for (const v of vinculos) porVinculo.push({ ent: v, fechamentos: await lerFechamentos(v) }); } catch (e) {
      if (e instanceof ErroTransitorio) throw e; // a fila tenta de novo
      return { decisao: "CONSULTA", motivo: "FECHAMENTO_INDISPONIVEL", resposta: RESPOSTA_ENTREGADOR.indisponivel(), escopo: escopoDe(vinculos[0].unidadeId) };
    }
    if (!evento.midia) return (await retomarEscolhaDePeriodo(evento, grupo, porVinculo)) ?? consultar(evento, grupo, vinculos, porVinculo);
    return notaRecebida(evento, grupo, vinculos, porVinculo);
  }

  // 28/11 (PR #254): pendência "a qual semana é esta nota?" fica na memória da conversa, numa linha PRÓPRIA (não se mistura com a
  // continuidade das consultas): só o hash e o tipo do arquivo + as opções (prefixo da unidade|semana). Nada de valor ou texto.
  const conversaDaEscolha = (grupo) => ({ grupoId: grupo.grupoId, participanteId: "NOTA_PERIODO" });
  const VALIDADE_DA_ESCOLHA_MS = 72 * 3600 * 1000; // segunda 10h → quarta (recuperação)
  async function guardarEscolha(grupo, evento, opcoes) {
    if (typeof a.conversas?.registrar !== "function") return;
    const u = [...new Set(opcoes.map((o) => o.ent.unidadeId))]; // ≤ 512 bytes (0017): unidades distintas + "índice|semana" por opção
    await a.conversas.registrar({ ...conversaDaEscolha(grupo), unidadeId: opcoes[0].ent.unidadeId, consulta: "NOTA_PERIODO",
      contexto: { n: evento.midia.sha256, m: evento.midia.mime, u, o: opcoes.map((o) => `${u.indexOf(o.ent.unidadeId)}|${o.fechamento.semanaInicio}`) }, validadeMs: VALIDADE_DA_ESCOLHA_MS }).catch(() => {});
  }
  /**
   * Resposta de TEXTO a uma pergunta de período pendente: identificada a opção, a nota é processada DE NOVO do zero (fechamentos
   * relidos agora, duplicidade, identidade fiscal, conferência, anexo). Não é resposta (outra pergunta) ⇒ segue a consulta normal.
   */
  async function retomarEscolhaDePeriodo(evento, grupo, porVinculo) {
    const ctx = typeof a.conversas?.obter === "function" ? await a.conversas.obter(conversaDaEscolha(grupo)).catch(() => null) : null;
    if (ctx?.consulta !== "NOTA_PERIODO" || !/^[0-9a-f]{64}$/.test(ctx.contexto?.n ?? "") || !MIMES_DA_NOTA.includes(ctx.contexto?.m)) return null;
    const opcoes = (Array.isArray(ctx.contexto.o) ? ctx.contexto.o : []).map((s) => {
      const [i, semana] = String(s).split("|");
      const unidadeId = Array.isArray(ctx.contexto.u) ? ctx.contexto.u[Number(i)] : undefined;
      const vs = porVinculo.filter((x) => x.ent.unidadeId === unidadeId); // só empresa do PRÓPRIO entregador, relida agora
      if (vs.length !== 1 || !/^\d{4}-\d{2}-\d{2}$/.test(semana ?? "")) return null;
      return { ent: vs[0].ent, unidade: { ...unidadeDe(vs[0].ent.unidadeId) }, fechamento: vs[0].fechamentos.find((x) => x.semanaInicio === semana) ?? { semanaInicio: semana, valorCentavos: null } };
    });
    if (!opcoes.length || opcoes.some((o) => !o)) return null;
    const e = interpretarEscolhaDePeriodo(evento.texto ?? "", opcoes);
    if (e.naoE) return null;
    const escopo = escopoDe(opcoes[0].ent.unidadeId);
    if (e.ambigua) return { decisao: "PEDIR_INFORMACAO", motivo: "NOTA_PERIODO_RESPOSTA_AMBIGUA", resposta: repeticaoDaPerguntaDePeriodo(opcoes), escopo };
    const o = opcoes[e.indice];
    await a.conversas.registrar({ ...conversaDaEscolha(grupo), consulta: "NOTA_PERIODO_RESOLVIDA", contexto: null, validadeMs: 60_000 }).catch(() => {});
    await a.auditoria.registrar({ acao: "NOTA_ENTREGADOR_PERIODO_INFORMADO", atorTipo: "SISTEMA", alvo: o.ent.chave, dados: { unidade: o.ent.unidadeId, semana: o.fechamento.semanaInicio } }).catch(() => {});
    const midia = { sha256: ctx.contexto.n, mime: ctx.contexto.m, referencia: referenciaDoConteudo(ctx.contexto.n) };
    return notaRecebida({ ...evento, tipo: "DOCUMENTO", midia }, grupo, porVinculo.map((x) => x.ent), porVinculo, { unidadeId: o.ent.unidadeId, semanaInicio: o.fechamento.semanaInicio });
  }

  /** Nota (PDF, XML ou imagem) recebida no privado. `forcar` = { unidadeId, semanaInicio } informado pelo entregador na pergunta de período. */
  async function notaRecebida(evento, grupo, vinculos, porVinculo, forcar = null) {
    // ARQUIVO NÃO CONFIÁVEL: o XML é validado (sem DTD/entidade/instrução, tamanho) ANTES de qualquer leitura, gravação ou escolha de empresa
    const escopoBase = escopoDe(vinculos[0].unidadeId);
    if (evento.midia.mime === "application/xml") {
      const xml = await obterEvidencia(evento.midia.referencia).catch(() => null);
      const vx = validarXmlSeguro(xml);
      if (!vx.ok) { await a.auditoria.registrar({ acao: "NOTA_XML_RECUSADA", atorTipo: "SISTEMA", alvo: vinculos[0].chave, dados: { motivo: vx.motivo } }).catch(() => {}); return { decisao: "BLOQUEADO", motivo: vx.motivo, resposta: RESPOSTA_ENTREGADOR.notaRecusada("NOTA_XML_INVALIDA"), escopo: escopoBase }; }
    }
    // a MESMA nota já recebida em outro formato (PDF × XML × foto): nenhum registro novo, nenhum anexo, nenhuma obrigação
    if (MIMES_DA_NOTA.includes(evento.midia.mime) && /^[0-9a-f]{64}$/.test(evento.midia.sha256 ?? "") && typeof a.notasEntregador.porChave === "function") {
      const chaveLida = await chaveDaNota(evento);
      if (chaveLida) for (const v of vinculos) {
        const ja = await a.notasEntregador.porChave({ unidadeId: v.unidadeId, entregador: v.chave, chaveAcesso: chaveLida, sha256: evento.midia.sha256 });
        if (!ja) continue;
        await a.auditoria.registrar({ acao: "NOTA_DUPLICADA_OUTRO_FORMATO", atorTipo: "SISTEMA", alvo: ja.id, dados: { semana: ja.semanaInicio, formato: evento.midia.mime } }).catch(() => {});
        return { decisao: "DUPLICADO", motivo: "NOTA_FISCAL_JA_RECEBIDA", resposta: RESPOSTA_ENTREGADOR.notaJaRecebida(), escopo: escopoDe(v.unidadeId) };
      }
    }
    let ent = porVinculo[0].ent, alvo = null, leituraPronta = null, retomada = null;
    const notasDe = new Map();
    for (const { ent: v } of porVinculo) notasDe.set(v.unidadeId, (await a.notasEntregador.listar(escopoDe(v.unidadeId))).filter((n) => n.entregador === v.chave));
    // O MESMO arquivo já recebido (em qualquer semana e em qualquer empresa do entregador) ⇒ repetido, nada novo. Se tinha ficado
    // pendente de anexo, retoma exatamente a mesma semana/empresa (nunca escorrega para a semana seguinte).
    if (/^[0-9a-f]{64}$/.test(evento.midia.sha256 ?? "")) {
      for (const { ent: v, fechamentos } of porVinculo) {
        const ja = notasDe.get(v.unidadeId).find((n) => n.sha256 === evento.midia.sha256);
        if (!ja) continue;
        // 30/11: o MESMO arquivo já recusado por competência: repete a orientação (texto puro), sem nova auditoria nem novo aviso ao grupo
        if (notaRecusadaPorCompetencia(ja)) {
          const [, lida, esperada] = String(ja.motivo).match(/^COMPETENCIA_DIVERGENTE:(\S+)!=(\S+)$/) ?? [];
          const fr = fechamentos.find((x) => x.semanaInicio === ja.semanaInicio);
          return { decisao: "DUPLICADO", motivo: "COMPETENCIA_DIVERGENTE_JA_AVISADA", escopo: escopoDe(v.unidadeId),
            resposta: fr ? mensagemCompetenciaDivergente(fr, { lida, esperada: esperada?.split(","), empresa: rotuloDe(v.unidadeId).empresa ?? rotuloDe(v.unidadeId).unidade }) : RESPOSTA_ENTREGADOR.notaJaRecebida() };
        }
        // 01/12: nota guardada que o MOVA está recuperando (falha técnica): o entregador NÃO reenvia e não recebe texto contraditório
        if (ESTADOS_RECUPERAVEIS.includes(ja.estado)) {
          const fr = fechamentos.find((x) => x.semanaInicio === ja.semanaInicio);
          return { decisao: "DUPLICADO", motivo: "NOTA_EM_RECUPERACAO", escopo: escopoDe(v.unidadeId), resposta: fr ? TEXTO_NOTA.emProcessamento(fr, { empresa: rotuloDe(v.unidadeId).empresa ?? rotuloDe(v.unidadeId).unidade }) : RESPOSTA_ENTREGADOR.notaJaRecebida() };
        }
        if (ja.estado !== "PENDENTE_ANEXO") return { decisao: "DUPLICADO", motivo: "NOTA_JA_RECEBIDA", resposta: RESPOSTA_ENTREGADOR.notaJaRecebida(), escopo: escopoDe(v.unidadeId) };
        const f = fechamentos.find((x) => x.semanaInicio === ja.semanaInicio);
        if (f) { retomada = { ent: v, fechamento: f }; break; }
      }
    }
    if (retomada) { ent = retomada.ent; alvo = retomada.fechamento; }
    else {
      // 28/11 (PR #254): TODAS as semanas que aguardam nota, em todas as empresas do entregador (nunca presumida a mais antiga), menos as
      // que já têm outra nota recebida pelo MOVA. A semana é a que a nota comprova; ambígua ⇒ pergunta numerada (memória da conversa).
      // 30/11: NOTA SUBSTITUTIVA — semana que já recebeu (ou até aprovou) uma nota que o MOVA leu com divergência de competência/período,
      // ainda sem liberação nem pagamento, volta a ser candidata: a nota nova só entra se CONFERIR (ver abaixo); nunca depois de liberada/paga.
      const temOutraNota = (unidadeId, semana) => notasDe.get(unidadeId).some((n) => n.semanaInicio === semana && n.sha256 !== evento.midia.sha256 && ESTADOS_VIVOS.includes(n.estado));
      const substituivel = (unidadeId, f) => substituivelPorCompetencia(f, notasDe.get(unidadeId).filter((n) => n.semanaInicio === f.semanaInicio), evento.midia.sha256);
      const candidatos = porVinculo.flatMap(({ ent: v, fechamentos }) => fechamentos
        .filter((f) => !f.duplicidade && ((AGUARDANDO.includes(f.situacaoDocumental) && !temOutraNota(v.unidadeId, f.semanaInicio)) || substituivel(v.unidadeId, f)))
        .map((f) => ({ ent: v, fechamento: f, unidade: { ...unidadeDe(v.unidadeId) }, cnpj: cnpjDe(v.unidadeId) })));
      if (forcar) {
        const c = candidatos.find((x) => x.ent.unidadeId === forcar.unidadeId && x.fechamento.semanaInicio === forcar.semanaInicio);
        if (c) { ent = c.ent; alvo = c.fechamento; }
        else {
          // a semana informada deixou de aguardar nota entre a pergunta e a resposta: explica, nada é anexado
          const v = porVinculo.find((x) => x.ent.unidadeId === forcar.unidadeId);
          const f = v?.fechamentos.find((x) => x.semanaInicio === forcar.semanaInicio) ?? null;
          if (v) ent = v.ent;
          const motivo = f?.situacaoDocumental === "LIBERADO_PAGAMENTO" ? "PAGAMENTO_JA_LIBERADO" : f?.duplicidade ? "SEMANA_COM_DUPLICIDADE" : f ? "SEMANA_JA_TEM_NOTA" : "SEMANA_NAO_ENCONTRADA";
          return { decisao: "BLOQUEADO", motivo, resposta: RESPOSTA_ENTREGADOR.notaRecusada(motivo), escopo: escopoDe(ent.unidadeId) };
        }
      } else {
        const outras = porVinculo.flatMap(({ ent: v, fechamentos }) => fechamentos.filter((f) => !AGUARDANDO.includes(f.situacaoDocumental) && !substituivel(v.unidadeId, f)));
        let escolha = escolherSemanaDaNota({ candidatos, legenda: evento.texto ?? "", outras });
        if (escolha.precisaLeitura && (extrator || leitorDeNota || evento.midia.mime === "application/xml")) {
          leituraPronta = await lerNota(evento, [...new Set(candidatos.map((c) => c.unidade.nome))]);
          escolha = escolherSemanaDaNota({ candidatos, legenda: evento.texto ?? "", leitura: leituraPronta?.leitura ?? null, outras });
        }
        if (escolha.foraDasPendentes) {
          const f = escolha.foraDasPendentes;
          const motivo = f.situacaoDocumental === "LIBERADO_PAGAMENTO" ? "PAGAMENTO_JA_LIBERADO" : "SEMANA_JA_TEM_NOTA";
          await a.auditoria.registrar({ acao: "NOTA_ENTREGADOR_SEMANA_SEM_PENDENCIA", atorTipo: "SISTEMA", alvo: evento.eventoId ?? null, dados: { semana: f.semanaInicio, situacao: f.situacaoDocumental } }).catch(() => {});
          return { decisao: "BLOQUEADO", motivo, resposta: RESPOSTA_ENTREGADOR.notaRecusada(motivo), escopo: escopoDe(ent.unidadeId) };
        }
        if (escolha.ambigua) {
          const opcoes = escolha.opcoes.slice(0, 6);
          await guardarEscolha(grupo, evento, opcoes);
          const soEmpresa = vinculos.length > 1 && new Set(opcoes.map((o) => o.ent.unidadeId)).size === opcoes.length;
          if (soEmpresa) {
            // dúvida só de EMPRESA (uma semana em cada): pergunta da empresa, como antes (a resposta por texto também é aceita)
            await a.auditoria.registrar({ acao: "NOTA_ENTREGADOR_SEM_EMPRESA", atorTipo: "SISTEMA", alvo: evento.eventoId ?? null, dados: { unidades: opcoes.map((c) => c.ent.unidadeId), semanas: opcoes.map((c) => c.fechamento.semanaInicio) } });
            return { decisao: "BLOQUEADO", motivo: "NOTA_SEM_EMPRESA_IDENTIFICADA", resposta: perguntaDeEmpresaDaNota(opcoes), escopo: null };
          }
          await a.auditoria.registrar({ acao: "NOTA_ENTREGADOR_PERIODO_AMBIGUO", atorTipo: "SISTEMA", alvo: evento.eventoId ?? null, dados: { opcoes: opcoes.map((c) => `${c.ent.unidadeId}|${c.fechamento.semanaInicio}`) } }).catch(() => {});
          return { decisao: "PEDIR_INFORMACAO", motivo: "NOTA_PERIODO_A_CONFIRMAR", resposta: perguntaDePeriodoDaNota(opcoes, leituraPronta?.leitura ?? null), escopo: escopoDe(opcoes[0].ent.unidadeId) };
        }
        if (escolha.escolhida) { ent = escolha.escolhida.ent; alvo = escolha.escolhida.fechamento; }
        // nenhuma semana aguarda nota: com uma empresa, a mais recente explica a recusa (liberada, duplicidade…); com várias, a recusa padrão
        else alvo = vinculos.length > 1 ? null : porVinculo[0].fechamentos[0] ?? null;
      }
    }
    const escopo = escopoDe(ent.unidadeId);
    const pend = pendenciaDeNota({ entregador: { chave: ent.chave, unidadeId: ent.unidadeId }, fechamento: alvo, midia: evento.midia, recebidoEm: relogio().toISOString() });
    if (!pend.ok) return { decisao: "BLOQUEADO", motivo: pend.motivo, resposta: RESPOSTA_ENTREGADOR.notaRecusada(pend.motivo), escopo };
    // 30/11: semana que não aguarda nota só recebe uma SUBSTITUTIVA (nota anterior com divergência de competência/período, sem liberação nem pagamento)
    if (!AGUARDANDO.includes(alvo.situacaoDocumental) && !substituivelPorCompetencia(alvo, (await a.notasEntregador.listar(escopo)).filter((n) => n.entregador === ent.chave && n.semanaInicio === alvo.semanaInicio), evento.midia.sha256)) {
      const motivo = alvo.situacaoPagamento === "PAGO" ? "PAGAMENTO_JA_LIBERADO" : "SEMANA_JA_TEM_NOTA";
      return { decisao: "BLOQUEADO", motivo, resposta: RESPOSTA_ENTREGADOR.notaRecusada(motivo), escopo };
    }
    if (!/^[0-9a-f]{64}$/.test(evento.midia.sha256 ?? "")) return { decisao: "BLOQUEADO", motivo: "NOTA_SEM_INTEGRIDADE", resposta: RESPOSTA_ENTREGADOR.notaRecusadaNoFinanceiro(), escopo };
    const { nota, nova } = await a.notasEntregador.registrar({ organizacaoId: escopo.organizacaoId, unidadeId: ent.unidadeId, entregador: ent.chave, semanaInicio: alvo.semanaInicio, sha256: evento.midia.sha256, eventoId: evento.eventoId });
    if (!nova && nota.estado !== "PENDENTE_ANEXO") return { decisao: "DUPLICADO", motivo: "NOTA_JA_RECEBIDA", resposta: RESPOSTA_ENTREGADOR.notaJaRecebida(), escopo };
    const esc = { organizacaoId: escopo.organizacaoId, unidadeId: ent.unidadeId };
    // 23/11: leitura e conferência da nota (emitente, tomador, valor, período) — uma vez por nota; nunca libera nada sozinha.
    const conferencia = nota.conferencia ? { resultado: nota.conferencia, motivos: [] } : await lerEConferir(nota, alvo, evento, leituraPronta);
    // 29/11: UM aviso ao grupo por desfecho real da nota (sha + situação), depois que o desfecho existe: nunca "anexada" antes do anexo
    const noGrupo = (situacao) => avisarNoGrupo({ unidadeId: ent.unidadeId, tipo: "AVISO_NOTA_RECEBIDA", semanaInicio: alvo.semanaInicio, entregador: ent.chave, chave: `AVISO_NOTA|${ent.unidadeId}|${ent.chave}|${alvo.semanaInicio}|${evento.midia.sha256}|${situacao}`, texto: avisoDeNotaNoGrupo(alvo, situacao, rotuloDe(ent.unidadeId)) });
    // 30/11: competência de outro mês ⇒ a nota NÃO é anexada (não conta como recebida, nada é aprovado/liberado no Financeiro) e fica
    // RECUSADA com o motivo e a competência lida × esperada; a semana continua aguardando a nota correta (cobrança segue).
    const motivosLidos = conferencia?.motivos?.length ? conferencia.motivos : (nota.leitura?.motivos ?? []);
    if (motivosLidos.includes("COMPETENCIA_DIVERGENTE")) {
      const lida = conferencia?.competencia?.lida ?? nota.leitura?.competencia ?? "-";
      const esperada = conferencia?.competencia?.esperada ?? [...new Set([String(alvo.semanaInicio).slice(0, 7), String(alvo.semanaFim ?? alvo.semanaInicio).slice(0, 7)])];
      await a.notasEntregador.concluir(nota.id, { estado: "RECUSADA", motivo: `COMPETENCIA_DIVERGENTE:${lida}!=${esperada.join(",")}`.slice(0, 120) });
      await a.auditoria.registrar({ acao: "NOTA_ENTREGADOR_COMPETENCIA_DIVERGENTE", atorTipo: "SISTEMA", alvo: nota.id, dados: { semana: alvo.semanaInicio, competenciaLida: lida, competenciaEsperada: esperada, pagamentoLiberado: false } });
      await noGrupo("COMPETENCIA_DIVERGENTE");
      registrar({ tipo: "MOVA_NOTA_COMPETENCIA_DIVERGENTE" });
      return { decisao: "BLOQUEADO", motivo: "COMPETENCIA_DIVERGENTE", escopo,
        resposta: mensagemCompetenciaDivergente(alvo, { lida, esperada, empresa: rotuloDe(ent.unidadeId).empresa ?? rotuloDe(ent.unidadeId).unidade }) };
    }
    // 30/11: a nota nova é SUBSTITUTIVA (a semana não estava aguardando nota): só é anexada se CONFERE; senão nada muda e a anterior segue.
    const substitutiva = !AGUARDANDO.includes(alvo.situacaoDocumental);
    if (substitutiva && conferencia?.resultado !== "CONFERE") {
      await a.notasEntregador.concluir(nota.id, { estado: "RECUSADA", motivo: "SUBSTITUTIVA_NAO_CONFERE" });
      await a.auditoria.registrar({ acao: "NOTA_ENTREGADOR_SUBSTITUTIVA_RECUSADA", atorTipo: "SISTEMA", alvo: nota.id, dados: { semana: alvo.semanaInicio, resultado: conferencia?.resultado ?? null, motivos: conferencia?.motivos ?? [] } });
      return { decisao: "BLOQUEADO", motivo: "SUBSTITUTIVA_NAO_CONFERE", escopo, resposta: conferencia ? respostaDaConferencia(alvo, conferencia) : RESPOSTA_ENTREGADOR.notaRecusadaNoFinanceiro() };
    }
    if (substitutiva) await a.auditoria.registrar({ acao: "NOTA_ENTREGADOR_SUBSTITUTIVA", atorTipo: "SISTEMA", alvo: nota.id, dados: { semana: alvo.semanaInicio, situacaoAnterior: alvo.situacaoDocumental, anteriores: (notasDe.get(ent.unidadeId) ?? []).filter((n) => n.semanaInicio === alvo.semanaInicio && n.estado === "ANEXADA" && n.sha256 !== evento.midia.sha256).map((n) => n.id) } });
    const resultado = conferencia?.resultado ?? null;
    const respostaLida = conferencia ? respostaDaConferencia(alvo, conferencia) : null;
    if (!operacional || !(await operacional.pode("anexarDocumentoDoEntregador", esc))) {
      await a.auditoria.registrar({ acao: "NOTA_ENTREGADOR_PENDENTE", atorTipo: "SISTEMA", alvo: nota.id, dados: { semana: alvo.semanaInicio, conferencia: conferencia?.resultado ?? null, motivo: operacional ? "SEM_CONCESSAO_OPERACIONAL" : "SEM_IDENTIDADE_OPERACIONAL" } });
      await noGrupo(resultado === "CONFERE" ? "CONFERIDA_AGUARDANDO_ANEXO" : resultado === "DIVERGENTE" ? "DIVERGENTE" : "AGUARDANDO_REVISAO");
      return { decisao: "PROPOSTA", motivo: "NOTA_PENDENTE_ANEXO", resposta: respostaLida ?? pend.resposta, escopo };
    }
    const bytes = await obterEvidencia(evento.midia.referencia);
    if (!bytes) { await noGrupo("FALHA"); return { decisao: "BLOQUEADO", motivo: "SEM_EVIDENCIA", resposta: RESPOSTA_ENTREGADOR.notaRecusadaNoFinanceiro(), escopo }; }
    try {
      const r = await operacional.chamar("anexarDocumentoDoEntregador", esc, {
        inicio: alvo.semanaInicio, entregador: ent.chave, tipoAnexo: "NOTA_FISCAL",
        arquivo: { conteudo: bytes, nome: `nfse-${alvo.semanaInicio}.${EXTENSAO_DA_NOTA[evento.midia.mime] ?? "pdf"}`, tipoMime: evento.midia.mime },
      });
      const situacao = r.situacaoDocumental ?? r.fechamento?.situacaoDocumental ?? null;
      await a.notasEntregador.concluir(nota.id, { estado: "ANEXADA", documentoId: r.documento?.id ?? null, situacaoDocumental: situacao });
      await a.auditoria.registrar({ acao: "NOTA_ENTREGADOR_ANEXADA", atorTipo: "SISTEMA", atorRef: operacional.identidade, alvo: nota.id, dados: { semana: alvo.semanaInicio, situacao } });
      // 30/11: substitutiva anexada ⇒ a(s) nota(s) anterior(es) deixam de ser vigentes (histórico preservado): uma só nota vigente por obrigação
      if (substitutiva && typeof a.notasEntregador.substituir === "function") {
        for (const n of (notasDe.get(ent.unidadeId) ?? []).filter((x) => x.semanaInicio === alvo.semanaInicio && x.estado === "ANEXADA" && x.id !== nota.id)) {
          if (await a.notasEntregador.substituir(n.id, nota.id)) await a.auditoria.registrar({ acao: "NOTA_ENTREGADOR_SUBSTITUIDA", atorTipo: "SISTEMA", alvo: n.id, dados: { semana: alvo.semanaInicio, substitutiva: nota.id } }).catch(() => {});
        }
      }
      await noGrupo(resultado === "CONFERE" ? "CONFERIDA_ANEXADA" : resultado === "DIVERGENTE" ? "DIVERGENTE_ANEXADA" : "AGUARDANDO_REVISAO_ANEXADA");
      return { decisao: "EXECUTADO", motivo: "NOTA_ANEXADA", resposta: conferencia?.resultado === "CONFERE" ? mensagemNotaConferida({ ...alvo, vencimento: alvo.vencimento ?? null }, { empresa: rotuloDe(ent.unidadeId).empresa ?? rotuloDe(ent.unidadeId).unidade }) : conferencia?.resultado === "DIVERGENTE" && situacao !== "LIBERADO_PAGAMENTO" ? respostaLida : RESPOSTA_ENTREGADOR.notaAnexada(alvo, situacao), escopo };
    } catch (e) {
      // 01/12: falha TÉCNICA (cofre indisponível, 5xx, rede, fila) NUNCA recusa a nota: ela fica guardada (FALHA_TECNICA_TEMPORARIA) e o MOVA
      // tenta de novo sozinho (backoff). Só recusa definitiva quando o Financeiro rejeita o conteúdo. 30/11: COFRE_INDISPONIVEL virava RECUSADA.
      if (classificarFalhaDeAnexo(e) === "TECNICA") {
        const tentativas = (nota.tentativas ?? 0) + 1;
        await a.notasEntregador.marcarFalhaTecnica(nota.id, { tentativas, proximaEm: proximaTentativa(tentativas, relogio()), erro: e?.codigo ?? e?.code ?? e?.name });
        await a.auditoria.registrar({ acao: "NOTA_ENTREGADOR_FALHA_TECNICA", atorTipo: "SISTEMA", alvo: nota.id, dados: { semana: alvo.semanaInicio, codigo: String(e?.codigo ?? e?.code ?? e?.name ?? "ERRO").slice(0, 60), tentativas } }).catch(() => {});
        registrar({ tipo: "MOVA_NOTA_ENTREGADOR_FALHA_TECNICA", codigo: e?.codigo ?? "ERRO" });
        await noGrupo("FALHA");
        return { decisao: "PROPOSTA", motivo: "NOTA_EM_RECUPERACAO", escopo, resposta: TEXTO_NOTA.emProcessamento(alvo, { empresa: rotuloDe(ent.unidadeId).empresa ?? rotuloDe(ent.unidadeId).unidade }) };
      }
      await a.notasEntregador.concluir(nota.id, { estado: "RECUSADA", motivo: String(e?.detalhes?.motivo ?? e?.codigo ?? "RECUSADA").slice(0, 120) });
      registrar({ tipo: "MOVA_NOTA_ENTREGADOR_RECUSADA", codigo: e?.codigo ?? "ERRO" });
      await noGrupo("FALHA");
      return { decisao: "BLOQUEADO", motivo: "NOTA_RECUSADA_NO_FINANCEIRO", resposta: RESPOSTA_ENTREGADOR.notaRecusadaNoFinanceiro(), escopo };
    }
  }

  const registrarMetrica = (unidadeId, via, intencao, extra = {}) => (typeof a.metricas?.registrar === "function"
    ? a.metricas.registrar({ dia: local(relogio()).dia, unidadeId, via, intencao: /^[A-Z_]{2,40}$/.test(intencao) ? intencao : "DESCONHECIDA", ...extra }).catch(() => {}) : Promise.resolve());

  /**
   * 27/11 — pergunta de TEXTO no privado: regras determinísticas (sem IA) sobre os dados do PRÓPRIO entregador, por empresa.
   * Só leitura. Pedido de dado de terceiros ou de ação administrativa é recusado com texto fixo. Com `interpretador` injetado, a IA
   * só pode escolher uma intenção da lista fechada quando as regras não entendem (e só então).
   */
  async function consultar(evento, grupo, vinculos, porVinculo) {
    const hoje = local(relogio()).dia;
    const conversaId = { grupoId: grupo.grupoId, participanteId: grupo.grupoId };
    const ctxAnterior = await a.conversas?.obter?.(conversaId).catch(() => null);
    const anterior = ctxAnterior?.consulta ? { intencao: ctxAnterior.consulta, periodo: ctxAnterior.contexto?.p ?? null, empresa: ctxAnterior.contexto?.e ?? null } : null;
    const rotulados = porVinculo.map(({ ent, fechamentos }) => ({ unidadeId: ent.unidadeId, ent, fechamentos, rotulo: rotuloDe(ent.unidadeId) }));
    const meuNome = vinculos[0]?.nome ?? porVinculo[0]?.fechamentos[0]?.entregador?.nome ?? "";
    const outrosNomes = nomesDeOutros({ meuNome, lista: (cfg.entregadores ?? []).filter((e) => e.ativo && vinculos.some((v) => v.unidadeId === e.unidadeId) && !vinculos.some((v) => v.chave === e.chave && v.unidadeId === e.unidadeId)) });
    let it = interpretarPergunta(evento.texto ?? "", { hoje, vinculos: rotulados, outrosNomes, anterior });
    let via = "DETERMINISTICA";
    if (it.intencao === INTENCAO.DESCONHECIDA && interpretador) {
      try {
        const v = validarInterpretacao(await interpretador({ texto: evento.texto ?? "", intencoes: INTENCOES_PARA_IA, anterior: anterior?.intencao ?? null }));
        if (v.ok) { it = { ...it, intencao: v.intencao }; via = "IA"; }
      } catch (e) { if (e instanceof ErroTransitorio) throw e; via = "FALHA"; }
    }
    const primeira = vinculos[0].unidadeId;
    if (it.intencao === INTENCAO.TERCEIRO || it.intencao === INTENCAO.ACAO_ADMINISTRATIVA) {
      await registrarMetrica(primeira, "BLOQUEADA", it.intencao);
      await a.auditoria.registrar({ acao: it.intencao === INTENCAO.TERCEIRO ? "ENTREGADOR_PEDIU_DADO_DE_TERCEIRO" : "ENTREGADOR_PEDIU_ACAO_ADMINISTRATIVA", atorTipo: "SISTEMA", alvo: evento.eventoId ?? null, dados: { unidade: primeira } }).catch(() => {});
      return { decisao: "BLOQUEADO", motivo: it.intencao === INTENCAO.TERCEIRO ? "ENTREGADOR_PEDIU_DADO_DE_TERCEIRO" : "ENTREGADOR_PEDIU_ACAO_ADMINISTRATIVA", resposta: TEXTO_FIXO[it.intencao], escopo: escopoDe(primeira) };
    }
    if (it.intencao === INTENCAO.AJUDA) {
      await registrarMetrica(primeira, via, it.intencao);
      return { decisao: "CONSULTA", motivo: "ENTREGADOR_AJUDA", resposta: TEXTO_FIXO.AJUDA, escopo: escopoDe(primeira) };
    }
    const escolhidos = it.empresa ? rotulados.filter((v) => v.unidadeId === it.empresa) : rotulados;
    const legado = it.intencao === INTENCAO.DESCONHECIDA || (it.intencao === INTENCAO.VALOR && !it.periodo);
    let respostaTexto;
    try {
      if (legado) {
        // Comportamento anterior, preservado: uma seção por empresa, cada uma com o próprio fechamento (nunca somadas).
        const secoes = escolhidos.map(({ ent, fechamentos }) => fechamentos[0] && mensagemSemanal(fechamentos[0], vinculos.length > 1 ? rotuloDe(ent.unidadeId) : {})).filter(Boolean);
        respostaTexto = secoes.join("\n\n— — —\n\n") || null;
      } else {
        const precisaBaixas = [INTENCAO.PAGAMENTOS, INTENCAO.PREVISAO, INTENCAO.COMPROVANTE].includes(it.intencao);
        const precisaNotas = [INTENCAO.NOTA, INTENCAO.DIVERGENCIA].includes(it.intencao);
        const dados = [];
        for (const v of escolhidos) {
          const baixas = precisaBaixas ? ((await porta.ler("consultarBaixasDeEntregadores", escopoDe(v.unidadeId), { entregador: v.ent.chave }).catch((e) => { if (naoEncontrado(e)) return { itens: [] }; throw e; })).itens ?? []).filter((b) => b.entregador?.chave === v.ent.chave) : [];
          const notas = precisaNotas ? (await a.notasEntregador.listar(escopoDe(v.unidadeId))).filter((n) => n.entregador === v.ent.chave) : [];
          dados.push({ rotulo: v.rotulo, fechamentos: v.fechamentos, baixas, notas });
        }
        respostaTexto = redigirConsulta({ intencao: it.intencao, periodo: it.periodo, vinculos: dados, hoje });
      }
    } catch (e) {
      if (e instanceof ErroTransitorio) throw e;
      await registrarMetrica(primeira, "FALHA", it.intencao);
      return { decisao: "CONSULTA", motivo: "FECHAMENTO_INDISPONIVEL", resposta: RESPOSTA_ENTREGADOR.indisponivel(), escopo: escopoDe(primeira) };
    }
    await registrarMetrica(primeira, via === "FALHA" ? "DETERMINISTICA" : via, it.intencao);
    await a.conversas?.registrar?.({ ...conversaId, unidadeId: primeira, consulta: legado && it.intencao === INTENCAO.DESCONHECIDA ? INTENCAO.VALOR : it.intencao, contexto: { p: it.periodo, e: it.empresa }, validadeMs: 20 * 60 * 1000 }).catch(() => {});
    const motivo = legado ? (respostaTexto ? "FECHAMENTO_DO_ENTREGADOR" : "ENTREGADOR_SEM_FECHAMENTO") : `ENTREGADOR_CONSULTA_${it.intencao}`;
    return { decisao: "CONSULTA", motivo, resposta: respostaTexto ?? RESPOSTA_ENTREGADOR.semFechamento(), escopo: escopoDe(primeira) };
  }

  /**
   * 28/11 — Lê a nota na ORDEM que poupa tokens: (1) o que já foi lido para o MESMO arquivo (hash), (2) XML / texto do PDF (determinístico),
   * (3) IA em texto/visão — só se as anteriores não resolverem. Devolve { leitura, fonte, reaproveitada? } ou { erro }; nunca lança.
   */
  /** Chave de acesso da nota SEM IA (cache por hash, XML ou texto do PDF): serve só para reconhecer a mesma nota em outro formato. */
  async function chaveDaNota(evento) {
    const sha = evento.midia?.sha256;
    const cache = /^[0-9a-f]{64}$/.test(sha ?? "") && a.leiturasFiscais ? await a.leiturasFiscais.obter(sha).catch(() => null) : null;
    if (cache?.dados?.chaveAcesso) return cache.dados.chaveAcesso;
    const bytes = await obterEvidencia(evento.midia.referencia).catch(() => null);
    return bytes ? (lerNotaSemIa({ bytes, mime: evento.midia.mime, leitorPdf: leitorDeNota })?.leitura?.chaveAcesso ?? null) : null;
  }

  async function lerNota(evento, unidades) {
    const sha = evento.midia?.sha256;
    const temSha = /^[0-9a-f]{64}$/.test(sha ?? "");
    const cache = temSha && a.leiturasFiscais ? await a.leiturasFiscais.obter(sha).catch(() => null) : null;
    if (cache?.dados) return { leitura: cache.dados, fonte: cache.fonte, reaproveitada: true };
    if (leitorDeNota || /xml/i.test(String(evento.midia?.mime ?? ""))) {
      const bytes = await obterEvidencia(evento.midia.referencia).catch(() => null);
      const r = bytes ? lerNotaSemIa({ bytes, mime: evento.midia.mime, leitorPdf: leitorDeNota }) : null;
      if (r) {
        if (temSha && a.leiturasFiscais) await a.leiturasFiscais.gravar({ sha256: sha, fonte: r.fonte, dados: r.leitura }).catch(() => {});
        return { leitura: r.leitura, fonte: r.fonte };
      }
    }
    if (!extrator) return { erro: "LEITURA_INDISPONIVEL:SEM_EXTRATOR" };
    try {
      const bruta = await extrator.extrair({ texto: evento.texto ?? "", tipo: evento.tipo ?? "documento", midia: { mime: evento.midia.mime, referencia: evento.midia.referencia }, contexto: { unidades: unidades.filter(Boolean), mensagemCitada: null } });
      const v = validarSaidaDaIa(bruta);
      if (!v.ok) return { erro: `LEITURA_INVALIDA:${v.erro}` };
      const x = v.saida;
      const leitura = { tipoDocumento: x.tipoDocumento, legivel: x.legivel, valorCentavos: x.valorCentavos, competencia: x.competencia, dataEmissao: x.dataEmissao, favorecido: x.favorecido,
        pagador: x.pagador ?? null, documentoDestinatario: x.documentoDestinatario, identificadorDocumento: x.identificadorDocumento, confianca: x.confianca, fonte: FONTE.IA };
      if (temSha && a.leiturasFiscais) await a.leiturasFiscais.gravar({ sha256: sha, fonte: FONTE.IA, dados: leitura, chamadasIa: 1 }).catch(() => {});
      return { leitura, fonte: FONTE.IA };
    } catch (e) {
      return { erro: `LEITURA_INDISPONIVEL:${e?.codigo ?? "ERRO"}` };
    }
  }

  /**
   * 28/11 — O que o MOVA já sabe do prestador desta nota: identidade fiscal do entregador (aprendida do Financeiro), empresa tomadora da
   * unidade, chave de acesso repetida. A 1ª nota de quem ainda não tem histórico é candidata e consolida sozinha com evidência inequívoca.
   * Sem a migração 0029 devolve o "vazio" e a conferência segue só pelo nome, como antes.
   */
  async function contextoFiscal(nota, fechamento, leitura) {
    const vazio = { identidade: null, tomador: null, chaveDuplicada: false, concluir: async () => {} };
    if (!leitura || !(await identidadeFiscal.disponivel())) return vazio;
    const fiscal = a.identidadesFiscais, ent = { unidadeId: nota.unidadeId, entregador: nota.entregador };
    const esc = escopoDe(nota.unidadeId);
    let identidade = await fiscal.doEntregador(ent);
    if (!identidade) {
      await identidadeFiscal.aprender({ entregador: nota.entregador }).catch((e) => { if (e instanceof ErroTransitorio) throw e; });
      identidade = await fiscal.doEntregador(ent);
    }
    const tomador = cnpjDe(nota.unidadeId) ?? (await fiscal.tomadorDaUnidade(nota.unidadeId))?.documento ?? null;
    const norm = normalizarLeitura(leitura, leitura.fonte ?? FONTE.IA);
    const dup = norm?.chaveAcesso ? await fiscal.chaveJaVista({ chaveAcesso: norm.chaveAcesso, sha256: nota.sha256 }) : null;
    const obrigacao = { valorCentavos: fechamento.valorCentavos, semanaInicio: fechamento.semanaInicio, semanaFim: fechamento.semanaFim };
    const MOTIVOS_REAVALIAVEIS = ["TOMADOR_NAO_CONFIRMADO", "EVIDENCIA_INSUFICIENTE"];
    const reavalia = identidade?.situacao === "EM_REVISAO" && MOTIVOS_REAVALIAVEIS.includes(identidade.motivo);
    if ((!identidade || reavalia) && norm?.prestadorDocumento && !dup) {
      const usado = await fiscal.documentoUsadoPorOutro({ documento: norm.prestadorDocumento, entregador: nota.entregador });
      const p = avaliarPrimeiraNota({ leitura, obrigacao, tomadorDaUnidade: tomador, documentoJaUsadoPorOutro: usado });
      if (p.consolidar) {
        const vinculos = (cfg.entregadores ?? []).filter((e) => e.ativo && e.chave === nota.entregador);
        for (const v of vinculos.length ? vinculos : [{ unidadeId: nota.unidadeId }]) {
          const e2 = escopoDe(v.unidadeId);
          await fiscal.consolidar({ organizacaoId: e2.organizacaoId, unidadeId: v.unidadeId, entregador: nota.entregador, documento: norm.prestadorDocumento, tipo: tipoDoDocumento(norm.prestadorDocumento), nome: norm.prestadorNome, nomeFantasia: norm.nomeFantasia, municipio: norm.municipio, origem: reavalia ? "NOTA_RECEBIDA" : "PRIMEIRA_NOTA", motivo: p.motivo });
        }
        await identidadeFiscal.auditar("IDENTIDADE_FISCAL_CONSOLIDADA", nota.unidadeId, { entregador: nota.entregador, origem: "PRIMEIRA_NOTA", documento: mascararDocumento(norm.prestadorDocumento) });
        identidade = await fiscal.doEntregador(ent);
      } else if (!reavalia && ["DOCUMENTO_USADO_POR_OUTRO_ENTREGADOR", "TOMADOR_NAO_CONFIRMADO", "EVIDENCIA_INSUFICIENTE"].includes(p.motivo)) {
        await fiscal.marcarRevisao({ organizacaoId: esc.organizacaoId, unidadeId: nota.unidadeId, entregador: nota.entregador, motivo: p.motivo, candidatos: [norm.prestadorDocumento], origem: "PRIMEIRA_NOTA" });
        await identidadeFiscal.auditar("IDENTIDADE_FISCAL_EM_REVISAO", nota.unidadeId, { entregador: nota.entregador, motivo: p.motivo, candidato: mascararDocumento(norm.prestadorDocumento) });
        identidade = await fiscal.doEntregador(ent);
      }
    }
    return {
      identidade, tomador, chaveDuplicada: Boolean(dup),
      /** Depois da conferência: guarda a nota como evidência (FORTE só se confere, vigente e sem sinal contrário). */
      async concluir(conferencia) {
        if (!nota.sha256 || !norm) return;
        const av = avaliarNota({ nota: { leitura, situacao: conferencia.resultado === "CONFERE" ? "APROVADA" : "RECEBIDA", vigente: true }, obrigacao, tomadorDaUnidade: tomador });
        const forte = av.forca === "FORTE" && conferencia.resultado === "CONFERE" && !dup;
        await fiscal.registrarEvidencia({ organizacaoId: esc.organizacaoId, unidadeId: nota.unidadeId, entregador: nota.entregador, semanaInicio: fechamento.semanaInicio, sha256: nota.sha256, documentoId: null, numero: norm.numero, chaveAcesso: norm.chaveAcesso,
          prestadorDocumento: norm.prestadorDocumento, tomadorDocumento: norm.tomadorDocumento, valorCentavos: norm.valorCentavos, competencia: /^\d{4}-\d{2}-\d{2}$/.test(norm.competencia ?? "") ? norm.competencia : null,
          fonte: leitura.fonte ?? FONTE.IA, forca: forte ? "FORTE" : "FRACA", motivos: [...av.motivos, ...conferencia.motivos].slice(0, 12) }).catch(() => {});
      },
    };
  }

  /** Confere a nota lida com o fechamento. Falha ou orçamento esgotado ⇒ INCONCLUSIVA (revisão humana). */
  async function lerEConferir(nota, fechamento, evento, pronta = null) {
    if ((!extrator && !leitorDeNota) || typeof a.notasEntregador.registrarLeitura !== "function") return null;
    const lida = pronta ?? await lerNota(evento, [rotuloDe(nota.unidadeId).unidade]);
    const leitura = lida.leitura ?? null;
    const fisc = await contextoFiscal(nota, fechamento, leitura);
    const conferencia = leitura
      ? conferirNotaDoEntregador({ leitura, fechamento, ...rotuloDe(nota.unidadeId), cnpjTomador: cnpjDe(nota.unidadeId), identidade: fisc.identidade, tomadorAprendido: fisc.tomador, chaveDuplicada: fisc.chaveDuplicada })
      : { resultado: "INCONCLUSIVA", motivos: [lida.erro] };
    // o CPF/CNPJ completo fica só nas tabelas fiscais protegidas; a leitura gravada na nota leva o documento mascarado
    const gravada = leitura
      ? { ...leitura, prestadorDocumento: undefined, prestadorDocumentoFinal: leitura.prestadorDocumento ? mascararDocumento(leitura.prestadorDocumento) : null, motivos: conferencia.motivos, situacaoFiscal: "NAO_CONSULTADA", fonteDaLeitura: lida.fonte ?? null, reaproveitada: Boolean(lida.reaproveitada) }
      : { motivos: conferencia.motivos };
    await a.notasEntregador.registrarLeitura(nota.id, { leitura: gravada, conferencia: conferencia.resultado });
    await a.auditoria.registrar({ acao: "NOTA_ENTREGADOR_CONFERIDA", atorTipo: "SISTEMA", alvo: nota.id, dados: { semana: fechamento.semanaInicio, resultado: conferencia.resultado, motivos: conferencia.motivos, fonte: lida.fonte ?? null, reaproveitada: Boolean(lida.reaproveitada) } });
    if (leitura) await fisc.concluir(conferencia);
    // consumo: leitura determinística × IA (documentos analisados, reaproveitados, chamadas à IA)
    if (typeof a.metricas?.registrar === "function") {
      const via = lida.fonte === FONTE.IA ? "IA" : "DETERMINISTICA";
      await a.metricas.registrar({ dia: local(relogio()).dia, unidadeId: nota.unidadeId, via, intencao: lida.reaproveitada ? "NOTA_REAPROVEITADA" : "NOTA_LEITURA", ...(via === "IA" && !lida.reaproveitada ? { chamadasIa: 1 } : {}) }).catch(() => {});
    }
    return conferencia;
  }

  /**
   * 23/11: aviso à GERÊNCIA no grupo autorizado SÓ desta unidade, quando a automação de avisos dela está ligada (e não pausada).
   * Sem grupo da unidade ⇒ fica pendente (auditoria), nunca vai para o grupo de outra empresa. Cada aviso sai uma vez (chave).
   */
  async function avisarNoGrupo({ unidadeId, tipo, semanaInicio, entregador, chave, texto }) {
    const auto = await a.automacoes.obter(AUTOMACAO.AVISO_GRUPO, unidadeId);
    if (!auto || !auto.ativa || auto.pausadaEm) return false;
    const grupo = grupoDaUnidade(unidadeId);
    if (!grupo) {
      // Pendente UMA vez (marca sem mensagem); se o grupo da unidade for configurado, o aviso ainda sai pela chave original.
      try {
        if (await enviarUmaVez({ unidadeId, tipo, semanaInicio, entregador, chave: `PENDENTE|${chave}`.slice(0, 300), texto: null }))
          await a.auditoria.registrar({ acao: "AVISO_GRUPO_PENDENTE", atorTipo: "SISTEMA", alvo: unidadeId, dados: { tipo, semana: semanaInicio, motivo: "SEM_GRUPO_DA_UNIDADE" } });
      } catch (e) { registrar({ tipo: "MOVA_AVISO_GRUPO_FALHOU", codigo: e?.code ?? e?.codigo ?? "ERRO" }); }
      return false;
    }
    try {
      return await enviarUmaVez({ unidadeId, destino: grupo.grupoId, tipo, semanaInicio, entregador, chave, texto });
    } catch (e) {
      // O aviso nunca derruba o envio privado nem a nota (ex.: banco sem a migração 0016): fica pendente e registrado.
      registrar({ tipo: "MOVA_AVISO_GRUPO_FALHOU", codigo: e?.code ?? e?.codigo ?? "ERRO" });
      await a.auditoria.registrar({ acao: "AVISO_GRUPO_PENDENTE", atorTipo: "SISTEMA", alvo: unidadeId, dados: { tipo, semana: semanaInicio, motivo: "FALHA_AO_REGISTRAR" } }).catch(() => {});
      return false;
    }
  }

  /** Envia uma vez (chave única); destino = privado do entregador ou o grupo da unidade. Devolve true se entrou na fila agora. */
  async function enviarUmaVez({ ent = null, destino = null, unidadeId = null, tipo, semanaInicio, chave, texto, entregador = null }) {
    const u = unidadeDe(unidadeId ?? ent.unidadeId);
    if (!(await a.enviosEntregador.registrar({ chave, organizacaoId: u.organizacaoId, unidadeId: u.unidadeId, entregador: entregador ?? ent?.chave ?? "-", tipo, semanaInicio }))) return false;
    if (texto !== null) {
      // 28/11: cada tipo tem categoria, prioridade e validade próprias (fila priorizada do enviador; ver dominio/politicaEnvio.js).
      const respostaId = await a.saida.enfileirar({ grupoId: destino ?? ent.privado, respostaA: null, eventoId: null, texto, simulada: true,
        ...enfileiramentoDoTipo(tipo, { agora: relogio(), organizacaoId: u.organizacaoId, unidadeId: u.unidadeId }) });
      // 23/11: o aviso à gerência espera o retorno do WhatsApp desta mensagem (ENVIADA ou FALHOU) — ver confirmarEnvios.
      if (tipo === "SEMANAL" && respostaId && typeof a.enviosEntregador.vincularResposta === "function") await a.enviosEntregador.vincularResposta(chave, respostaId);
    }
    return true;
  }
  const notasDaUnidade = async (escopo) => new Map((await a.notasEntregador.listar(escopo)).filter((n) => !notaRecusadaPorCompetencia(n)).map((n) => [`${n.entregador}|${n.semanaInicio}`, n]));
  const fechamentosDaUnidade = async (unidadeId) => (await porta.ler("consultarEntregadoresProprios", escopoDe(unidadeId), {})).fechamentos ?? [];

  const ativa = (auto, hora) => auto && auto.ativa && !auto.pausadaEm && hora >= auto.horario;

  const tipoDoArquivo = (b) => (b[0] === 0x25 && b[1] === 0x50 ? "application/pdf" : b[0] === 0x89 && b[1] === 0x50 ? "image/png" : b[0] === 0xff && b[1] === 0xd8 ? "image/jpeg" : b[0] === 0x3c ? "application/xml" : null);

  /**
   * 01/12 — RECUPERAÇÃO das notas guardadas após falha técnica. Idempotente e segura em duas instâncias (reserva atômica por nota, nova
   * tentativa só vencida a data do backoff; `forcar` = reprocessamento manual pela equipe). O arquivo vem do MESMO armazenamento de evidências
   * da recepção (referência derivada do sha256): se ainda existe, o entregador NÃO precisa reenviar. Sem concessão operacional não gasta tentativa.
   */
  async function reprocessarNotas({ resumo = {}, forcar = false } = {}) {
    Object.assign(resumo, { notasTentadas: 0, notasRecuperadas: 0, notasEmEspera: 0, notasEsgotadas: 0 });
    if (typeof a.notasEntregador.recuperaveis !== "function" || !operacional) return resumo;
    for (const u of cfg.unidades) {
      const escopo = escopoDe(u.unidadeId);
      const ent = (chave) => (cfg.entregadores ?? []).find((e) => e.ativo && e.unidadeId === u.unidadeId && e.chave === chave) ?? null;
      for (const n of await a.notasEntregador.recuperaveis(escopo)) {
        const e = ent(n.entregador);
        if (!e || !(await operacional.pode("anexarDocumentoDoEntregador", { organizacaoId: escopo.organizacaoId, unidadeId: u.unidadeId }))) { resumo.notasEmEspera += 1; continue; }
        if (!(await a.notasEntregador.reservarReprocessamento(n.id, { agora: relogio(), forcar }))) continue; // ainda não venceu / outra instância pegou
        resumo.notasTentadas += 1;
        const tentativas = (n.tentativas ?? 0) + 1;
        const rot = rotuloDe(u.unidadeId); const empresa = rot.empresa ?? rot.unidade;
        const chaveMsg = (t) => `${t}|${u.unidadeId}|${e.chave}|${n.semanaInicio}|${n.sha256}`;
        const falhaTecnica = async (codigo) => {
          const proximaEm = proximaTentativa(tentativas, relogio());
          await a.notasEntregador.marcarFalhaTecnica(n.id, { tentativas, proximaEm, erro: codigo });
          await a.auditoria.registrar({ acao: "NOTA_ENTREGADOR_REPROCESSAMENTO_FALHOU", atorTipo: "SISTEMA", alvo: n.id, dados: { semana: n.semanaInicio, codigo: String(codigo).slice(0, 60), tentativas, proximaEm } }).catch(() => {});
          if (!proximaEm) { resumo.notasEsgotadas += 1; await enviarUmaVez({ ent: e, tipo: "NOTA_PROCESSAMENTO_ESGOTADO", semanaInicio: n.semanaInicio, chave: chaveMsg("NOTA_ESGOTADA"), texto: TEXTO_NOTA.esgotadas({ semanaInicio: n.semanaInicio, semanaFim: somarDias(n.semanaInicio, 6) }) }).catch(() => {}); }
        };
        let f;
        try { f = await porta.ler("detalharFechamentoDoEntregador", escopo, { inicio: n.semanaInicio, entregador: n.entregador }); }
        catch (erro) { if (naoEncontrado(erro)) { await a.notasEntregador.concluir(n.id, { estado: "RECUSADA", motivo: "FECHAMENTO_NAO_ENCONTRADO" }); continue; } await falhaTecnica(erro?.codigo ?? "LEITURA_FALHOU"); continue; }
        // Integração #269 x #279: nota SUBSTITUTIVA que falhou por causa técnica — a semana não "aguarda nota" (já tinha nota de competência errada),
        // mas a substitutiva já foi conferida (CONFERE) antes da falha e continua válida enquanto a semana ainda é substituível.
        const daSemanaNotas = (await a.notasEntregador.listar(escopo)).filter((x) => x.entregador === n.entregador && x.semanaInicio === n.semanaInicio);
        const substitutiva = !AGUARDANDO.includes(f.situacaoDocumental) && n.conferencia === "CONFERE" && substituivelPorCompetencia(f, daSemanaNotas, n.sha256);
        if (!AGUARDANDO.includes(f.situacaoDocumental) && !substitutiva) {
          // a semana já foi resolvida por outro caminho (ex.: anexo manual): esta nota não é mais necessária; nada é dito ao entregador
          await a.notasEntregador.concluir(n.id, { estado: "RECUSADA", motivo: "SEMANA_JA_RESOLVIDA" });
          await a.auditoria.registrar({ acao: "NOTA_ENTREGADOR_REPROCESSAMENTO_DISPENSADO", atorTipo: "SISTEMA", alvo: n.id, dados: { semana: n.semanaInicio, situacao: f.situacaoDocumental } }).catch(() => {});
          continue;
        }
        const bytes = await obterEvidencia(referenciaDoConteudo(n.sha256)).catch(() => null);
        const mime = bytes ? tipoDoArquivo(bytes) : null;
        if (!bytes || !mime) {
          // único caso em que se pede o reenvio: o arquivo realmente não está mais recuperável
          await a.notasEntregador.marcarFalhaTecnica(n.id, { tentativas, proximaEm: null, erro: "ARQUIVO_INDISPONIVEL" });
          await a.auditoria.registrar({ acao: "NOTA_ENTREGADOR_ARQUIVO_PERDIDO", atorTipo: "SISTEMA", alvo: n.id, dados: { semana: n.semanaInicio } }).catch(() => {});
          await enviarUmaVez({ ent: e, tipo: "NOTA_ARQUIVO_PERDIDO", semanaInicio: n.semanaInicio, chave: chaveMsg("NOTA_ARQUIVO_PERDIDO"), texto: TEXTO_NOTA.arquivoPerdido(f) }).catch(() => {});
          resumo.notasEsgotadas += 1; continue;
        }
        try {
          const r = await operacional.chamar("anexarDocumentoDoEntregador", { organizacaoId: escopo.organizacaoId, unidadeId: u.unidadeId }, {
            inicio: n.semanaInicio, entregador: n.entregador, tipoAnexo: "NOTA_FISCAL",
            arquivo: { conteudo: bytes, nome: `nfse-${n.semanaInicio}.${EXTENSAO_DA_NOTA[mime] ?? "pdf"}`, tipoMime: mime },
          });
          const situacao = r.situacaoDocumental ?? r.fechamento?.situacaoDocumental ?? null;
          await a.notasEntregador.concluir(n.id, { estado: "ANEXADA", documentoId: r.documento?.id ?? null, situacaoDocumental: situacao });
          await a.auditoria.registrar({ acao: "NOTA_ENTREGADOR_ANEXADA", atorTipo: "SISTEMA", atorRef: operacional.identidade, alvo: n.id, dados: { semana: n.semanaInicio, situacao, recuperada: true, tentativas } });
          resumo.notasRecuperadas += 1;
          if (substitutiva && typeof a.notasEntregador.substituir === "function") {
            for (const anterior of daSemanaNotas.filter((x) => x.estado === "ANEXADA" && x.id !== n.id)) {
              if (await a.notasEntregador.substituir(anterior.id, n.id)) await a.auditoria.registrar({ acao: "NOTA_ENTREGADOR_SUBSTITUIDA", atorTipo: "SISTEMA", alvo: anterior.id, dados: { semana: n.semanaInicio, substitutiva: n.id, recuperada: true } }).catch(() => {});
            }
          }
          await enviarUmaVez({ ent: e, tipo: "NOTA_RECUPERADA", semanaInicio: n.semanaInicio, chave: chaveMsg("NOTA_RECUPERADA"), texto: TEXTO_NOTA.processadaAposRecuperacao(f, { empresa }) });
        } catch (erro) {
          if (classificarFalhaDeAnexo(erro) === "TECNICA") { await falhaTecnica(erro?.codigo ?? erro?.code ?? erro?.name ?? "ERRO"); continue; }
          await a.notasEntregador.concluir(n.id, { estado: "RECUSADA", motivo: String(erro?.detalhes?.motivo ?? erro?.codigo ?? "RECUSADA").slice(0, 120) });
          await a.auditoria.registrar({ acao: "NOTA_ENTREGADOR_RECUSADA_NO_REPROCESSAMENTO", atorTipo: "SISTEMA", alvo: n.id, dados: { semana: n.semanaInicio, codigo: String(erro?.codigo ?? "ERRO").slice(0, 60) } }).catch(() => {});
          await enviarUmaVez({ ent: e, tipo: "NOTA_PROCESSAMENTO_ESGOTADO", semanaInicio: n.semanaInicio, chave: chaveMsg("NOTA_RECUSADA_NO_REPROCESSAMENTO"), texto: RESPOSTA_ENTREGADOR.notaRecusadaNoFinanceiro() }).catch(() => {});
        }
      }
    }
    return resumo;
  }

  /**
   * 01/12 — "Pagamento LIBERADO" ao entregador. Fonte OFICIAL: a situação documental LIBERADO_PAGAMENTO do fechamento no Financeiro v2
   * (relida na hora do envio). Liberado ≠ pago (o "pago" é o aviso de pagamento realizado, vindo da baixa). Nunca para duplicidade, semana
   * já paga ou nota com competência divergente. Só ao contato autorizado (privado cadastrado do entregador); uma vez por semana (chave).
   * Mesma automação do aviso de liberação à gerência; a 1ª passada só marca a base (nada retroativo).
   */
  async function avisarLiberacoes({ resumo }) {
    resumo.liberacoesAoEntregador = 0;
    const comConversa = new Set(cfg.gruposAutorizados.filter((g) => g.entregador).map((g) => g.grupoId));
    for (const u of cfg.unidades) {
      const aviso = await a.automacoes.obter(AUTOMACAO.AVISO_GRUPO, u.unidadeId);
      if (!aviso || !aviso.ativa || aviso.pausadaEm) continue;
      const base = !aviso.ultimaExecucao;
      let fechamentos;
      try { fechamentos = await fechamentosDaUnidade(u.unidadeId); } catch { continue; }
      const notas = await a.notasEntregador.listar(escopoDe(u.unidadeId));
      const rot = rotuloDe(u.unidadeId); const empresa = rot.empresa ?? rot.unidade;
      for (const f of fechamentos) {
        const ent = (cfg.entregadores ?? []).find((e) => e.ativo && e.unidadeId === u.unidadeId && e.chave === f.entregador?.chave);
        if (!ent || !comConversa.has(ent.privado)) continue;
        const daSemana = (x) => notas.filter((n) => n.entregador === ent.chave && n.semanaInicio === x.semanaInicio);
        if (!podeComunicarLiberacao(f, daSemana(f))) continue;
        const chave = `PAGAMENTO_LIBERADO|${u.unidadeId}|${ent.chave}|${f.semanaInicio}`;
        if (base) { await enviarUmaVez({ ent, tipo: "PAGAMENTO_LIBERADO", semanaInicio: f.semanaInicio, chave, texto: null }); continue; }
        let fresco;
        try { fresco = await porta.ler("detalharFechamentoDoEntregador", escopoDe(u.unidadeId), { inicio: f.semanaInicio, entregador: ent.chave }); } catch { continue; }
        if (fresco?.entregador?.chave !== ent.chave || !podeComunicarLiberacao(fresco, daSemana(f))) continue;
        if (await enviarUmaVez({ ent, tipo: "PAGAMENTO_LIBERADO", semanaInicio: f.semanaInicio, chave, texto: TEXTO_NOTA.liberado(fresco, { empresa, nome: ent.nome }) })) resumo.liberacoesAoEntregador += 1;
      }
    }
  }

  /**
   * Um passo da rotina (chamado periodicamente). Idempotente: pode rodar quantas vezes for; cada mensagem sai no máximo uma vez.
   * @returns {Promise<{semanais:number, cobrancas:number, pulados:string[]}>}
   */
  async function rotina() {
    const agora = relogio();
    const { dia, hora, semana } = local(agora);
    const resumo = { semanais: 0, cobrancas: 0, avisos: 0, pulados: [] };
    const porUnidade = new Map();
    for (const e of cfg.entregadores ?? []) if (e.ativo) porUnidade.set(e.unidadeId, [...(porUnidade.get(e.unidadeId) ?? []), e]);
    // Só entregadores com conversa válida (um número que é da equipe não recebe mensagem de entregador).
    const comConversa = new Set(cfg.gruposAutorizados.filter((g) => g.entregador).map((g) => g.grupoId));
    for (const [unidadeId, lista] of porUnidade) {
      const semanal = await a.automacoes.obter(AUTOMACAO.SEMANAL, unidadeId);
      const cobranca = await a.automacoes.obter(AUTOMACAO.COBRANCA, unidadeId);
      // 27/11: RETOMADA. A rotina é da segunda-feira, mas se o serviço ficou fora do ar na segunda (deploy/queda), terça e quarta
      // completam o que faltou — só se esta automação já rodou nos últimos 14 dias (religar depois NÃO dispara semana antiga) e
      // sem duplicar: a chave SEMANAL|unidade|entregador|semana é única, e quem já recebeu nem é relido.
      const retomada = [2, 3].includes(semana) && Boolean(semanal?.ultimaExecucao) && agora.getTime() - Date.parse(semanal.ultimaExecucao) <= 14 * 86400000;
      const fazSemanal = (semana === 1 || retomada) && ativa(semanal, hora);
      const fazCobranca = semana === 2 && ativa(cobranca, hora); // 23/11: lembrete dos pendentes só na TERÇA
      if (!fazSemanal && !fazCobranca) continue;
      const rotulo = rotuloDe(unidadeId);
      const inicioFechado = somarDias(dia, -7 - ((semana + 6) % 7)); // segunda-feira da semana anterior
      const jaRecebeu = fazSemanal ? new Set((await a.enviosEntregador.listar(escopoDe(unidadeId))).filter((e) => e.tipo === "SEMANAL" && e.semanaInicio === inicioFechado).map((e) => e.entregador)) : new Set();
      // 01/12: nota guardada em recuperação (falha técnica nossa) NUNCA é cobrada: seria mensagem contraditória
      const recuperando = fazCobranca ? new Set((await a.notasEntregador.listar(escopoDe(unidadeId))).filter((n) => ESTADOS_RECUPERAVEIS.includes(n.estado)).map((n) => `${n.entregador}|${n.semanaInicio}`)) : new Set();
      for (const ent of lista) {
        if (!comConversa.has(ent.privado)) { resumo.pulados.push("SEM_CONVERSA"); continue; }
        try {
          if (fazSemanal && !jaRecebeu.has(ent.chave)) {
            let f = null;
            try { f = await porta.ler("detalharFechamentoDoEntregador", escopoDe(unidadeId), { inicio: inicioFechado, entregador: ent.chave }); } catch (e) { if (!naoEncontrado(e)) throw e; }
            const texto = f && f.entregador?.chave === ent.chave ? mensagemSemanal(f, rotulo) : null;
            if (!texto) resumo.pulados.push("SEM_FECHAMENTO");
            else if (await enviarUmaVez({ ent, tipo: "SEMANAL", semanaInicio: inicioFechado, chave: `SEMANAL|${unidadeId}|${ent.chave}|${inicioFechado}`, texto })) resumo.semanais += 1;
          }
          if (fazCobranca) {
            for (const f of await lerFechamentos(ent)) {
              // 23/11: só a semana do ciclo atual (a encerrada mais recente). Ligar a automação depois NÃO cobra semanas
              // antigas de uma vez: as pendências anteriores ficam para a equipe, na Central.
              if (f.semanaInicio < inicioFechado) { if (precisaCobrarNota(f, dia)) resumo.pulados.push("COBRANCA_DE_SEMANA_ANTIGA"); continue; }
              if (!precisaCobrarNota(f, dia) || recuperando.has(`${ent.chave}|${f.semanaInicio}`)) continue;
              if (await enviarUmaVez({ ent, tipo: "COBRANCA_NOTA", semanaInicio: f.semanaInicio, chave: `COBRANCA|${unidadeId}|${ent.chave}|${f.semanaInicio}|${dia}`, texto: mensagemCobrancaNota(f, dia) })) resumo.cobrancas += 1;
            }
          }
        } catch (e) {
          resumo.pulados.push("FALHA_DE_LEITURA");
          registrar({ tipo: "MOVA_ROTINA_ENTREGADOR_FALHOU", codigo: e?.codigo ?? "ERRO" });
        }
      }
      if (fazSemanal) await a.automacoes.marcarExecucao(AUTOMACAO.SEMANAL, unidadeId, agora.toISOString());
      if (fazCobranca) await a.automacoes.marcarExecucao(AUTOMACAO.COBRANCA, unidadeId, agora.toISOString());
    }
    await reprocessarNotas({ resumo }).catch((e) => { resumo.pulados.push("REPROCESSAMENTO_FALHOU"); registrar({ tipo: "MOVA_REPROCESSAMENTO_NOTAS_FALHOU", codigo: e?.codigo ?? "ERRO" }); });
    await avisarLiberacoes({ resumo }).catch((e) => { resumo.pulados.push("AVISO_LIBERACAO_ENTREGADOR_FALHOU"); registrar({ tipo: "MOVA_LIBERACAO_ENTREGADOR_FALHOU", codigo: e?.codigo ?? "ERRO" }); });
    await confirmarEnvios({ dia, semana, resumo });
    await relatorioDaSemana({ dia, semana, resumo });
    await rotinaDoGrupo({ agora, dia, hora, semana, resumo });
    return resumo;
  }

  /**
   * 23/11: um aviso no grupo da gerência POR ENTREGADOR, só depois do retorno do WhatsApp da mensagem privada da semana
   * corrente (a que fechou na segunda): aceita ⇒ "enviado"; recusada ⇒ "não entregue". Cada aviso sai uma vez (chave);
   * semanas anteriores nunca são anunciadas. Envio sem vínculo (anterior à 0016) é achado pela mensagem ao mesmo destino
   * registrada no mesmo minuto — só quando há exatamente uma.
   */
  /** Envios SEMANAIS da unidade na semana, com a mensagem privada de cada um (vínculo ou, se anterior à 0016, a do mesmo minuto). */
  async function paresDaSemana(unidadeId, inicio, porChave) {
    const envios = (await a.enviosEntregador.listar(escopoDe(unidadeId))).filter((e) => e.tipo === "SEMANAL" && e.semanaInicio === inicio);
    const pares = [];
    for (const e of envios) {
      const ent = porChave.get(`${unidadeId}|${e.entregador}`);
      let id = e.respostaId ?? null;
      if (!id && ent && typeof a.saida.paraDestinoEntre === "function") {
        const t = Date.parse(e.criadoEm);
        const ids = await a.saida.paraDestinoEntre(ent.privado, new Date(t - 60_000).toISOString(), new Date(t + 60_000).toISOString());
        if (ids.length === 1) id = ids[0];
      }
      if (id) pares.push({ e, ent, id });
    }
    return { envios, pares };
  }

  /**
   * 23/11 (decisão do proprietário): UM relatório por grupo da gerência e por semana, quando TODOS os demonstrativos semanais
   * das unidades desse grupo (com avisos ligados) foram ACEITOS pelo WhatsApp. Faltando algum (na fila ou recusado), espera.
   * Grupo compartilhado (MOVA_AVISOS_NO_GRUPO) ⇒ as empresas saem juntas, cada uma na sua seção e com o seu total.
   */
  async function relatorioDaSemana({ dia, semana, resumo }) {
    if (typeof a.saida.situacoes !== "function") return;
    const inicio = somarDias(dia, -7 - ((semana + 6) % 7));
    const porChave = new Map((cfg.entregadores ?? []).filter((e) => e.ativo).map((e) => [`${e.unidadeId}|${e.chave}`, e]));
    const porGrupo = new Map();
    for (const u of cfg.unidades) {
      const auto = await a.automacoes.obter(AUTOMACAO.AVISO_GRUPO, u.unidadeId);
      if (!auto || !auto.ativa || auto.pausadaEm) continue;
      const grupo = grupoDaUnidade(u.unidadeId);
      if (!grupo) continue;
      const { envios, pares } = await paresDaSemana(u.unidadeId, inicio, porChave);
      if (!envios.length) continue; // unidade sem demonstrativo nesta semana não entra nem segura o relatório
      const sit = await a.saida.situacoes(pares.map((p) => p.id));
      const completa = pares.length === envios.length && pares.every((p) => sit.get(p.id)?.estado === "ENVIADA");
      porGrupo.set(grupo.grupoId, [...(porGrupo.get(grupo.grupoId) ?? []), { u, completa }]);
    }
    for (const [grupoId, unidades] of porGrupo) {
      if (!unidades.every((x) => x.completa)) { resumo.pulados.push("RELATORIO_AGUARDANDO_ENVIOS"); continue; }
      try {
        const secoes = [];
        for (const { u } of unidades) {
          const r = rotuloDe(u.unidadeId);
          secoes.push({ empresa: r.empresa ?? r.unidade ?? "Unidade", fechamentos: (await fechamentosDaUnidade(u.unidadeId)).filter((f) => f.semanaInicio === inicio) });
        }
        const texto = relatorioSemanalNoGrupo(secoes, { semanaInicio: inicio, semanaFim: somarDias(inicio, 6) });
        if (await enviarUmaVez({ unidadeId: unidades[0].u.unidadeId, destino: grupoId, tipo: "AVISO_DEMONSTRATIVO", semanaInicio: inicio, entregador: "RELATORIO",
          chave: `RELATORIO_SEMANA|${grupoId}|${inicio}`, texto })) resumo.relatorioSemana = (resumo.relatorioSemana ?? 0) + 1;
      } catch (e) {
        resumo.pulados.push("RELATORIO_FALHOU");
        registrar({ tipo: "MOVA_RELATORIO_SEMANA_FALHOU", codigo: e?.code ?? e?.codigo ?? "ERRO" });
      }
    }
  }

  async function confirmarEnvios({ dia, semana, resumo }) {
    if (typeof a.saida.situacoes !== "function") return;
    const inicio = somarDias(dia, -7 - ((semana + 6) % 7));
    const porChave = new Map((cfg.entregadores ?? []).filter((e) => e.ativo).map((e) => [`${e.unidadeId}|${e.chave}`, e]));
    for (const u of cfg.unidades) {
      const auto = await a.automacoes.obter(AUTOMACAO.AVISO_GRUPO, u.unidadeId);
      if (!auto || !auto.ativa || auto.pausadaEm) continue;
      const { pares } = await paresDaSemana(u.unidadeId, inicio, porChave);
      const sit = await a.saida.situacoes(pares.map((p) => p.id));
      for (const { e, ent, id } of pares) {
        const estado = sit.get(id)?.estado;
        if (estado !== "ENVIADA" && estado !== "FALHOU") continue; // ainda na fila: confere na próxima passada
        const f = { semanaInicio: e.semanaInicio, semanaFim: somarDias(e.semanaInicio, 6), entregador: { nome: ent?.nome ?? e.entregador } };
        const falhou = estado === "FALHOU";
        const chave = falhou ? `AVISO_DEMONSTRATIVO_FALHA|${u.unidadeId}|${e.entregador}|${e.semanaInicio}|${id}` : `AVISO_DEMONSTRATIVO|${u.unidadeId}|${e.entregador}|${e.semanaInicio}`;
        if (await avisarNoGrupo({ unidadeId: u.unidadeId, tipo: "AVISO_DEMONSTRATIVO", semanaInicio: e.semanaInicio, entregador: e.entregador, chave, texto: avisoDeDemonstrativo(f, rotuloDe(u.unidadeId), { falhou }) })) resumo.avisos += 1;
      }
    }
  }

  /** Aviso de liberação e relatório de quarta no GRUPO financeiro da unidade (só unidades com grupo exclusivo). */
  async function rotinaDoGrupo({ agora, dia, hora, semana, resumo }) {
    resumo.avisos = resumo.avisos ?? 0; resumo.relatorios = 0;
    for (const u of cfg.unidades) {
      const aviso = await a.automacoes.obter(AUTOMACAO.AVISO_GRUPO, u.unidadeId);
      const relatorio = await a.automacoes.obter(AUTOMACAO.RELATORIO, u.unidadeId);
      const fazAviso = ativa(aviso, hora), fazRelatorio = semana === 3 && ativa(relatorio, hora);
      if (!fazAviso && !fazRelatorio) continue;
      const grupo = grupoDaUnidade(u.unidadeId);
      if (!grupo) { resumo.pulados.push("SEM_GRUPO_DA_UNIDADE"); continue; }
      const rotulo = rotuloDe(u.unidadeId);
      let fechamentos;
      try { fechamentos = await fechamentosDaUnidade(u.unidadeId); } catch (e) {
        resumo.pulados.push("FALHA_DE_LEITURA"); registrar({ tipo: "MOVA_ROTINA_GRUPO_FALHOU", codigo: e?.codigo ?? "ERRO" }); continue;
      }
      if (fazAviso) {
        // 1ª passada: só registra o que JÁ estava liberado (nada retroativo vai para o grupo).
        const linhaDeBase = !aviso.ultimaExecucao;
        for (const f of fechamentos.filter((x) => x.situacaoDocumental === "LIBERADO_PAGAMENTO" && !x.duplicidade)) {
          const chave = `AVISO|${u.unidadeId}|${f.entregador?.chave}|${f.semanaInicio}`;
          if (await enviarUmaVez({ unidadeId: u.unidadeId, destino: grupo.grupoId, tipo: "AVISO_LIBERACAO", semanaInicio: f.semanaInicio, entregador: f.entregador?.chave, chave, texto: linhaDeBase ? null : avisoDeLiberacao(f, rotulo) }) && !linhaDeBase) resumo.avisos += 1;
        }
        await a.automacoes.marcarExecucao(AUTOMACAO.AVISO_GRUPO, u.unidadeId, agora.toISOString());
      }
      if (fazRelatorio) {
        // Considera as semanas com vencimento até hoje (+7) ainda abertas ou pagas recentemente: o que importa nesta quarta.
        const limite = somarDias(dia, 7), desde = somarDias(dia, -21);
        const alvo = fechamentos.filter((f) => f.vencimento <= limite && f.vencimento >= desde);
        const texto = relatorioDeQuarta({ ...rotulo, unidade: rotulo.unidade ?? u.nome, fechamentos: alvo, notas: await notasDaUnidade({ organizacaoId: u.organizacaoId, unidadeId: u.unidadeId }), hoje: dia });
        if (await enviarUmaVez({ unidadeId: u.unidadeId, destino: grupo.grupoId, tipo: "RELATORIO_QUARTA", semanaInicio: somarDias(dia, -9), chave: `RELATORIO|${u.unidadeId}|${dia}`, texto })) resumo.relatorios += 1;
        await a.automacoes.marcarExecucao(AUTOMACAO.RELATORIO, u.unidadeId, agora.toISOString());
      }
    }
  }

  return Object.freeze({ atender, rotina, reprocessarNotas, aprenderIdentidadesFiscais: (o) => identidadeFiscal.aprender(o) });
}
