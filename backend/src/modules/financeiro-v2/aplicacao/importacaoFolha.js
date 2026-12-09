// COLABORADORES — FASE 2: importação de documentos de folha com PRÉVIA e CONFIRMAÇÃO EXPLÍCITA.
//
// Dois documentos, dois papéis (nunca misturados):
//   * Folha analítica do Fortes Pessoal (PDF)  → versão da folha de origem FOLHA_OFICIAL (contábil), estado IMPORTADA ("em revisão");
//   * Relatório de EVENTOS enviado ao DP (Excel/CSV/colado) → versão de origem DP (horas e ocorrências; não é folha contábil).
// A leitura do arquivo (PDF → itens com posição; planilha → matriz) acontece na camada de integração; aqui chegam os itens e os
// BYTES originais (guardados no cofre privado, pelo SHA-256). A confirmação RELÊ o documento — nada da prévia do cliente é confiado.
// Nada aqui gera obrigação, pagamento, baixa ou lançamento; a folha em revisão não toca a DRE.
import { createHash } from "node:crypto";
import { CODIGO, falhar } from "../dominio/erros.js";
import { TIPO } from "../dominio/catalogos.js";
import { ACAO, autorizar } from "../dominio/contexto.js";
import { exigirTexto, semCamposDesconhecidos } from "../dominio/validacao.js";
import { ORIGEM_VALOR, diasDaCompetencia, lotacaoEm } from "../dominio/colaboradores.js";
import {
  FONTE_EVENTOS_DP, FORNECEDOR_FORTES, auditarReferencias, conferirTotalizadoresFortes, correspondencias, itensDaFolhaFortes, itensDosEventosDp,
  lerEventosDp, lerFolhaFortes,
} from "../dominio/importacaoFolha.js";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const ultimoDia = (comp) => diasDaCompetencia(comp).at(-1);

/** Fatores das regras VIGENTES na competência (nenhum percentual presumido): sem regra → a rubrica fica sem auditoria (pendência). */
export function fatoresDasRegras(regras, data) {
  const vig = (tipo) => regras.filter((r) => r.tipo === tipo && r.vigenciaInicio <= data && (!r.vigenciaFim || r.vigenciaFim >= data)).sort((a, b) => b.vigenciaInicio.localeCompare(a.vigenciaInicio))[0];
  const fonte = (r) => `${r.fonte?.tipo ?? "?"}: ${r.fonte?.referencia ?? "?"}`;
  const f = {};
  const he = vig("HORA_EXTRA");
  for (const faixa of he?.parametros?.faixas ?? []) {
    const nome = `HORA_EXTRA_${String(faixa.percentualBp).slice(0, -2)}`;
    f[nome] = { numerador: 10000 + faixa.percentualBp, denominador: 10000, fonte: fonte(he) };
  }
  const an = vig("ADICIONAL_NOTURNO");
  if (an) f.ADICIONAL_NOTURNO = { numerador: an.parametros.percentualBp, denominador: 10000, fonte: fonte(an) };
  return f;
}

export function operacoesDeImportacaoDaFolha(b, { cofre, folhaAtual, gravarFolha, informarVinculo = null }) {
  const lista = (tx, c, tipo, onde) => tx.listar(c, tipo, onde ? { onde } : undefined);

  async function cadastroParaCorrespondencia(tx, c, fonte) {
    const [cols, ids] = await Promise.all([lista(tx, c, TIPO.COLABORADOR), lista(tx, c, TIPO.IDENTIFICADOR_EXTERNO)]);
    return cols.map((x) => ({ id: x.id, nome: x.nome, situacao: x.situacao, identificadores: ids.filter((i) => i.colaboradorId === x.id && i.fonte === fonte && i.situacao !== "INATIVO").map((i) => i.valor) }));
  }
  async function documentoJaImportado(tx, c, hash) {
    return (await lista(tx, c, TIPO.FOLHA_COMPETENCIA)).filter((f) => f.documento?.sha256 === hash).map((f) => ({ id: f.id, competencia: f.competencia, origem: f.origem, versaoFolha: f.versaoFolha, estado: f.estado }));
  }

  // ── Fortes Pessoal ─────────────────────────────────────────────────────────────────────────────────────────────────────
  function analisarFortes(paginas, esperados) {
    const doc = lerFolhaFortes(paginas);
    return { doc, totalizadores: conferirTotalizadoresFortes(doc, esperados ?? null) };
  }

  /** PRÉVIA (nada é gravado): empresa, competência, colaboradores × cadastro, totalizadores recalculados, auditoria, duplicidade. */
  async function previaFolhaFortes(ctx, { paginas, bytes, esperados = null }) {
    return b.consultar(ctx, async (c, tx) => {
      autorizar(c, ACAO.COLABORADORES_VER); autorizar(c, ACAO.COLABORADORES_CONFERIR);
      const { doc, totalizadores } = analisarFortes(paginas, esperados);
      const cad = await cadastroParaCorrespondencia(tx, c, FORNECEDOR_FORTES);
      const corr = correspondencias(doc.colaboradores.map((x) => ({ codigo: x.codigo, nome: x.nome, cargo: x.cargo, admissao: x.admissao })), cad);
      const regras = await lista(tx, c, TIPO.REGRA_TRABALHISTA);
      const auditoria = doc.competencia ? auditarReferencias(doc, fatoresDasRegras(regras, ultimoDia(doc.competencia))) : null;
      const hash = sha256(bytes);
      const atual = doc.competencia ? await folhaAtual(tx, c, doc.competencia, ORIGEM_VALOR.FOLHA_OFICIAL) : null;
      return {
        fornecedor: FORNECEDOR_FORTES, versaoSistema: doc.versaoSistema, empresa: doc.empresa, competencia: doc.competencia, emissao: doc.emissao,
        sha256: hash, jaImportado: await documentoJaImportado(tx, c, hash),
        versaoAtual: atual ? { id: atual.id, versaoFolha: atual.versaoFolha, estado: atual.estado, sha256: atual.documento?.sha256 ?? null } : null,
        colaboradores: doc.colaboradores.map((x) => ({ codigo: x.codigo, nome: x.nome, cargo: x.cargo, admissao: x.admissao, ocorrencias: x.ocorrencias, eventos: x.eventos.length, ...corr.find((k) => k.codigo === x.codigo) })),
        totalizadores, auditoria, alertasDeLeitura: doc.alertas,
        podeConfirmar: totalizadores.confere && doc.alertas.length === 0 && corr.every((k) => k.situacao === "CONFIRMADA"),
      };
    });
  }

  /**
   * CONFIRMAÇÃO EXPLÍCITA: relê o documento; exige totalizadores conferidos, CNPJ confirmado pelo usuário e TODOS os colaboradores
   * com correspondência confirmada (identificador externo FORTES ou confirmação explícita código→colaborador nesta chamada, que
   * vira identificador). Grava o PDF no cofre e a versão IMPORTADA (em revisão) da folha oficial. Mesmo arquivo → idempotente.
   */
  async function confirmarFolhaFortes(ctx, e) {
    semCamposDesconhecidos(e, ["paginas", "bytes", "arquivoNome", "cnpjConfirmado", "competenciaConfirmada", "confirmacoes", "justificativa", "esperados"], "importação Fortes");
    return b.executar(ctx, ACAO.COLABORADORES_CONFERIR, async (c, tx) => {
      const { doc, totalizadores } = analisarFortes(e.paginas, e.esperados);
      if (!totalizadores.confere) falhar(CODIGO.OPERACAO_INVALIDA, "Os totalizadores do documento não conferem com as linhas: a importação não é confirmada.", { motivo: "TOTALIZADORES_NAO_CONFEREM", falhas: totalizadores.checagens.filter((k) => !k.confere).slice(0, 20) });
      if (doc.alertas.length) falhar(CODIGO.OPERACAO_INVALIDA, "Há linhas do documento que não foram reconhecidas.", { motivo: "LEITURA_INCOMPLETA", alertas: doc.alertas.slice(0, 20) });
      if (String(e.cnpjConfirmado ?? "").replace(/\D/g, "") !== doc.empresa.cnpj) falhar(CODIGO.ENTRADA_INVALIDA, "Confirme o CNPJ da empresa do documento.", { campo: "cnpjConfirmado", motivo: "CNPJ_NAO_CONFIRMADO" });
      if (e.competenciaConfirmada !== doc.competencia) falhar(CODIGO.ENTRADA_INVALIDA, "Confirme a competência do documento.", { campo: "competenciaConfirmada", motivo: "COMPETENCIA_NAO_CONFIRMADA" });
      const hash = sha256(e.bytes);
      const ja = await documentoJaImportado(tx, c, hash);
      const atual = await folhaAtual(tx, c, doc.competencia, ORIGEM_VALOR.FOLHA_OFICIAL);
      if (ja.length && atual?.documento?.sha256 === hash) return { folha: atual, idempotente: true };
      const porCodigo = await resolverCorrespondencias(tx, c, FORNECEDOR_FORTES, doc.colaboradores.map((x) => ({ chave: x.codigo, codigo: x.codigo, nome: x.nome })), e.confirmacoes);
      const regras = await lista(tx, c, TIPO.REGRA_TRABALHISTA);
      const auditoria = auditarReferencias(doc, fatoresDasRegras(regras, ultimoDia(doc.competencia)));
      const documento = await guardarOriginal(tx, c, { bytes: e.bytes, hash, tipoMime: "application/pdf", origem: FORNECEDOR_FORTES, competencia: doc.competencia, descricao: `Folha de pagamento ${FORNECEDOR_FORTES} ${doc.competencia} (emissão ${doc.emissao})` });
      // 0041: o CNPJ da folha fica registrado como INFORMADO pela fonte FOLHA_FORTES (a confirmação é por documento individual).
      if (informarVinculo && doc.empresa?.cnpj) for (const id of new Set(porCodigo.values())) await informarVinculo(tx, c, { colaboradorId: id, cnpj: doc.empresa.cnpj, nome: doc.empresa.nome ?? "Empresa da folha", fonte: "FOLHA_FORTES", origem: { competencia: doc.competencia, sha256: hash } });
      return gravarFolha(tx, c, {
        competencia: doc.competencia, origem: ORIGEM_VALOR.FOLHA_OFICIAL, itens: itensDaFolhaFortes(doc, porCodigo), arquivoNome: e.arquivoNome ?? null,
        justificativa: atual ? exigirTexto(e.justificativa, "justificativa", { max: 500 }) : (e.justificativa ?? null),
        extras: {
          documento: { ...documento, sha256: hash, fornecedor: FORNECEDOR_FORTES, versaoSistema: doc.versaoSistema, emissao: doc.emissao, empresaNome: doc.empresa.nome, empresaCnpj: doc.empresa.cnpj },
          leitura: { colaboradores: doc.colaboradores.map((x) => ({ codigo: x.codigo, colaboradorId: porCodigo.get(x.codigo), cargo: x.cargo, admissao: x.admissao, cargaMensalSegundos: x.cargaMensalSegundos, salarioContratualCentavos: x.salarioContratualCentavos, baseInssCentavos: x.baseInssCentavos, baseFgtsCentavos: x.baseFgtsCentavos, liquidoCentavos: x.liquidoCentavos, ocorrencias: x.ocorrencias })) },
          totalizadores: { confere: true, checagens: totalizadores.checagens.filter((k) => !/^\d{6} /.test(k.nome)), somaDoc: totalizadores.somaDoc },
          auditoriaDocumento: { alertas: auditoria.alertas.map((a) => ({ ...a, colaboradorId: porCodigo.get(a.codigo) })), pendencias: auditoria.pendencias, conferidos: auditoria.conferidos.length },
        },
      });
    });
  }

  // ── Eventos do DP ──────────────────────────────────────────────────────────────────────────────────────────────────────
  function abaEscolhida(lido, aba) {
    const a = aba ? lido.abas.find((x) => x.aba === aba) : lido.abas.length === 1 ? lido.abas[0] : null;
    if (!a) falhar(CODIGO.ENTRADA_INVALIDA, "Escolha a aba (unidade) a importar.", { campo: "aba", abas: lido.abas.map((x) => x.aba) });
    return a;
  }

  async function previaEventosDp(ctx, { abas, bytes, competenciaConfirmada = null }) {
    return b.consultar(ctx, async (c, tx) => {
      autorizar(c, ACAO.COLABORADORES_VER); autorizar(c, ACAO.COLABORADORES_CONFERIR);
      const lido = lerEventosDp(abas, { competenciaConfirmada });
      const cad = await cadastroParaCorrespondencia(tx, c, FONTE_EVENTOS_DP);
      const hash = sha256(bytes);
      return {
        ...lido, sha256: hash, jaImportado: await documentoJaImportado(tx, c, hash),
        abas: lido.abas.map((a) => ({ ...a, linhas: a.linhas.map((l) => ({ ...l, ...correspondencias([{ nome: l.nome, codigo: null }], cad)[0] })) })),
      };
    });
  }

  async function confirmarEventosDp(ctx, e) {
    semCamposDesconhecidos(e, ["abas", "bytes", "aba", "arquivoNome", "competenciaConfirmada", "cnpjConfirmado", "confirmacoes", "justificativa"], "importação de eventos");
    return b.executar(ctx, ACAO.COLABORADORES_CONFERIR, async (c, tx) => {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(e.competenciaConfirmada ?? ""))) falhar(CODIGO.ENTRADA_INVALIDA, "Confirme a competência do relatório de eventos.", { campo: "competenciaConfirmada", motivo: "COMPETENCIA_NAO_CONFIRMADA" });
      const lido = lerEventosDp(e.abas, { competenciaConfirmada: e.competenciaConfirmada });
      if (lido.alertas.some((a) => a.tipo === "COMPETENCIA_CONFIRMADA_DIFERENTE_DA_DETECTADA")) falhar(CODIGO.ENTRADA_INVALIDA, "A competência confirmada difere da escrita no documento.", { motivo: "COMPETENCIA_DIVERGENTE" });
      const aba = abaEscolhida(lido, e.aba);
      if (aba.cnpj && String(e.cnpjConfirmado ?? "").replace(/\D/g, "") !== aba.cnpj) falhar(CODIGO.ENTRADA_INVALIDA, "Confirme o CNPJ da empresa da aba.", { campo: "cnpjConfirmado", motivo: "CNPJ_NAO_CONFIRMADO" });
      const hash = sha256(e.bytes);
      const atual = await folhaAtual(tx, c, e.competenciaConfirmada, ORIGEM_VALOR.DP);
      if (atual?.documento?.sha256 === hash && atual.documento?.aba === aba.aba) return { folha: atual, idempotente: true };
      const porNome = await resolverCorrespondencias(tx, c, FONTE_EVENTOS_DP, aba.linhas.map((l) => ({ chave: l.nomeNormalizado, codigo: null, nome: l.nome })), e.confirmacoes);
      const itens = itensDosEventosDp(aba, porNome);
      // 0041: o CNPJ da aba fica registrado como INFORMADO pela fonte RELATORIO_EVENTOS (nunca substitui o da folha).
      if (informarVinculo && aba.cnpj) for (const id of new Set(porNome.values())) await informarVinculo(tx, c, { colaboradorId: id, cnpj: aba.cnpj, nome: aba.empresa ?? "Empresa do relatório", fonte: "RELATORIO_EVENTOS", origem: { competencia: e.competenciaConfirmada, aba: aba.aba, sha256: hash } });
      const documento = await guardarOriginal(tx, c, { bytes: e.bytes, hash, tipoMime: e.arquivoNome?.toLowerCase().endsWith(".csv") ? "text/csv" : e.arquivoNome?.toLowerCase().endsWith(".txt") || !e.arquivoNome ? "text/plain" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", origem: FONTE_EVENTOS_DP, competencia: e.competenciaConfirmada, descricao: `Eventos enviados ao DP ${e.competenciaConfirmada} — ${aba.aba}` });
      return gravarFolha(tx, c, {
        competencia: e.competenciaConfirmada, origem: ORIGEM_VALOR.DP, itens, arquivoNome: e.arquivoNome ?? null,
        justificativa: atual ? exigirTexto(e.justificativa, "justificativa", { max: 500 }) : (e.justificativa ?? null),
        extras: {
          documento: { ...documento, sha256: hash, fornecedor: FONTE_EVENTOS_DP, aba: aba.aba, empresaNome: aba.empresa, empresaCnpj: aba.cnpj, competenciaDetectada: aba.competenciaDetectada },
          leitura: { linhas: aba.linhas.map((l) => ({ ...l, colaboradorId: porNome.get(l.nomeNormalizado) })), totais: aba.totais },
          auditoriaDocumento: { alertas: [...aba.alertas, ...lido.alertas], pendencias: [], conferidos: 0 },
        },
      });
    });
  }

  // ── Comum ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
  /**
   * Correspondência pessoa do documento → colaborador. Aceita: identificador externo já vinculado (fonte) ou confirmação EXPLÍCITA
   * nesta chamada ({ chave, colaboradorId }), que é gravada como identificador (com histórico). Faltou alguma → recusa, nada grava.
   */
  async function resolverCorrespondencias(tx, c, fonte, pessoas, confirmacoes = []) {
    const cad = await cadastroParaCorrespondencia(tx, c, fonte);
    const mapa = new Map();
    const faltam = [];
    const conf = new Map((Array.isArray(confirmacoes) ? confirmacoes : []).map((k) => [String(k.chave), String(k.colaboradorId)]));
    for (const p of pessoas) {
      const porId = cad.filter((x) => x.identificadores.includes(p.codigo ?? p.chave));
      if (porId.length === 1) { mapa.set(p.chave, porId[0].id); continue; }
      const escolhido = conf.get(String(p.chave));
      if (escolhido && cad.some((x) => x.id === escolhido)) {
        const valor = p.codigo ?? p.chave;
        const tipo = p.codigo ? "MATRICULA_DP" : "NOME_NO_DOCUMENTO";
        const chaveId = `ident:${tipo}:${fonte}:${valor}`;
        const ja = await tx.buscarPorChave(c, TIPO.IDENTIFICADOR_EXTERNO, chaveId);
        if (ja && ja.colaboradorId !== escolhido) falhar(CODIGO.POSSIVEL_DUPLICIDADE, "Este identificador já pertence a outro colaborador.", { motivo: "IDENTIFICADOR_EM_USO", chave: p.chave });
        if (!ja) await b.criar(tx, c, TIPO.IDENTIFICADOR_EXTERNO, { chaveIdempotencia: chaveId, colaboradorId: escolhido, tipo, fonte, valor, situacao: "ATIVO" }, `Correspondência confirmada na importação (${p.nome})`);
        mapa.set(p.chave, escolhido);
        continue;
      }
      faltam.push({ chave: p.chave, nome: p.nome });
    }
    if (faltam.length) falhar(CODIGO.OPERACAO_INVALIDA, `${faltam.length} pessoa(s) do documento sem correspondência confirmada no cadastro. Cadastre ou confirme antes de importar.`, { motivo: "CORRESPONDENCIA_PENDENTE", faltam: faltam.slice(0, 50) });
    return mapa;
  }

  /** Original no cofre privado (o mesmo arquivo reaproveita a ficha pelo SHA-256). Sem cofre configurado: só a impressão digital. */
  async function guardarOriginal(tx, c, { bytes, hash, tipoMime, origem, competencia, descricao }) {
    const chave = `sha256:${hash}`;
    const existente = await tx.buscarPorChave(c, TIPO.DOCUMENTO, chave);
    if (existente) return { documentoId: existente.id, noCofre: Boolean(existente.arquivoId) };
    if (!cofre) return { documentoId: null, noCofre: false };
    const g = await cofre.guardar(c, { conteudo: bytes, tipoMime });
    void origem;
    const d = await b.criar(tx, c, TIPO.DOCUMENTO, {
      origem: "OUTRO", arquivoId: g.arquivoId, hashSha256: g.hashSha256, tipo: "OUTRO", competencia, /* a origem do banco é fechada; o fornecedor vai na descrição */ recebidoEm: b.hoje(), substituiId: null, descricao,
      restricao: "SALARIAL", // 0041: documento da folha — oculto para quem não tem colaboradores_sensivel (privacidadeSalarial.js)
      versaoDocumento: 1, substituidoPorId: null, responsavelId: c.usuarioId, chaveIdempotencia: chave, impressao: null,
    });
    return { documentoId: d.id, noCofre: true };
  }

  /**
   * Multiunidade: distribuição do custo da folha oficial (empregadora) pelas lotações VIGENTES no último dia da competência.
   * Rateio só pelo percentual registrado; sem lotação ou com rateio incompleto → pendente (nunca dividido por igual).
   */
  async function distribuicaoDaFolha(ctx, { competencia }) {
    return b.executar(ctx, ACAO.COLABORADORES_SENSIVEL, async (c, tx) => {
      autorizar(c, ACAO.COLABORADORES_VER);
      const f = await folhaAtual(tx, c, competencia, ORIGEM_VALOR.FOLHA_OFICIAL);
      if (!f) return { competencia, folha: null };
      const { totaisDaFolha } = await import("../dominio/colaboradores.js");
      const { distribuirPorLotacao } = await import("../dominio/importacaoFolha.js");
      const dia = ultimoDia(competencia);
      const lots = await lista(tx, c, TIPO.LOTACAO_COLABORADOR);
      const t = totaisDaFolha(f.itens);
      const vigentes = [];
      for (const p of t.porColaborador) {
        const doCol = lots.filter((l) => l.colaboradorId === p.colaboradorId);
        const v = doCol.filter((l) => l.vigenciaInicio <= dia && (!l.vigenciaFim || l.vigenciaFim >= dia));
        vigentes.push(...(v.length ? v : (lotacaoEm(doCol, dia) ? [lotacaoEm(doCol, dia)] : [])));
      }
      const d = distribuirPorLotacao(t.porColaborador.map((p) => ({ colaboradorId: p.colaboradorId, centavos: p.custoEmpresaCentavos })), vigentes);
      await b.criar(tx, c, TIPO.CONSULTA_SENSIVEL, { colaboradorId: null, competencia, motivo: "Distribuição da folha por lotação", campos: ["custoEmpresa", "lotacao"] });
      return { competencia, folha: { id: f.id, versaoFolha: f.versaoFolha, estado: f.estado }, ...d };
    });
  }

  return { previaFolhaFortes, confirmarFolhaFortes, previaEventosDp, confirmarEventosDp, distribuicaoDaFolha };
}
