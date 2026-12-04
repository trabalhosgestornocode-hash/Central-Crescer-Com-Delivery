// HOMOLOGAÇÃO da importação incremental com RELATÓRIOS REAIS, em banco ISOLADO (Financeiro 3.0, 02/12/2026).
//
// Nenhum dado aqui: o MANIFESTO (caminhos, períodos, sequência de cenários) é um arquivo PRIVADO, fora do repositório, e a saída
// vai para a pasta privada que ele indicar. Cada sequência roda DUAS vezes, cada uma num banco novo:
//   · ANTERIOR    — o comportamento atual (a análise incremental só informa; só registros novos entram);
//   · INCREMENTAL — a fonte declara `incremental.aplicarModificados` (alteração sem efeito financeiro é aplicada; com efeito, bloqueada).
// Para cada passo: tempos (análise/prévia, confirmação, aplicação), contagens da prévia, registros inseridos/atualizados/preservados/
// bloqueados e um retrato da integridade (registros, lançamentos, DRE da competência, contas a receber/pagar, movimentos, sangrias).
//
// Uso (PostgreSQL isolado; os bancos criados são apagados ao fim pelo próprio ajudante de testes):
//   FV2_REPOSITORIO=postgres FV2_PG_DIR=<pasta do cluster isolado> FV2_PG_PORTA=<porta> FV2_HOMOLOGACAO_MANIFESTO=<manifesto.json> \
//     node --test --test-timeout=7200000 scripts/fv2/homologarIncremental.mjs
// Sem FV2_REPOSITORIO=postgres roda em memória (útil para conferir o manifesto).
//
// Manifesto: { saida, relogio?, sequencias: [{ nome, plano: "ACAITERIA"|"SUBWAY", tipoRelatorio, competencia, lojasSwf?, caixa?,
//   classificarIfood?: [{ descricao: regex, categoria }]  (decisões declaradas para valores sem regra; nunca automáticas)
//   passos: [{ cenario, arquivo, periodoInicio, periodoFim, unidade?: "B", variante?, aplicar?: "ifood"|"99food"|"propostas"|"mova-fechamento",
//              tipoRelatorio? (outro relatório de apoio, ex.: o 45 antes do 76), decisao99Food?: "ADOTAR"|"MANTER", aceitarDiferencaDeRepasse?, substituiAnterior?, leituraMova? }] }] }
// variante (gerada em memória a partir do arquivo real, nunca gravada): { coluna, ateDia?, deDia?, removerLinhas?: [i], alterar?: [{ linha, coluna, valor }] }.
import { test } from "node:test";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";
import { FONTES_PADRAO, criarRegistroDeFontes } from "../../src/modules/financeiro-v2/importacao/fontes/index.js";
import { lerXlsx } from "../../src/modules/financeiro-v2/importacao/formatos/xlsx.js";
import { ORG_A, UNI_A, UNI_A2, ctx, montar } from "../../test/financeiro-v2/helpers/cenario.js";
import { xlsx } from "../../test/financeiro-v2/helpers/formatos.js";

const MANIFESTO = process.env.FV2_HOMOLOGACAO_MANIFESTO;
const MODO_BANCO = process.env.FV2_REPOSITORIO === "postgres" ? "POSTGRES_ISOLADO" : "MEMORIA";
const JUST = "Homologação isolada com relatório real (nada vai para produção).";

/** Variante de um XLSX real, em memória: recorte por dia, linhas removidas, células alteradas (ex.: cancelamento). */
export function variante(bytes, v) {
  const wb = lerXlsx(bytes);
  const abas = wb.abas.map((aba) => {
    const linhas = aba.linhas.map((l) => l.map((c) => (c == null ? null : c.tipo === "numero" ? Number(c.texto) : c.texto ?? null)));
    const cab = linhas.findIndex((l) => l.some((x) => x === v.coluna));
    if (cab < 0) return { nome: aba.nome, linhas };
    const ci = (nome) => linhas[cab].indexOf(nome);
    const dados = linhas.slice(cab + 1);
    // dd/mm/aaaa (SAIPOS/SWF) ou aaaa-mm-dd (99Food).
    const dia = (l) => { const t = String(l[ci(v.coluna)] ?? ""); return Number(/^\d{4}-/.test(t) ? t.slice(8, 10) : t.slice(0, 2)); };
    for (const a of v.alterar ?? []) dados[a.linha][ci(a.coluna)] = a.valor;
    const remover = new Set(v.removerLinhas ?? []);
    const ficam = dados.filter((l, i) => !remover.has(i) && (v.ateDia == null || dia(l) <= v.ateDia) && (v.deDia == null || dia(l) >= v.deDia));
    return { nome: aba.nome, linhas: [...linhas.slice(0, cab + 1), ...ficam] };
  });
  return xlsx(abas);
}

const TIPOS_RETRATO = ["REGISTRO_FONTE", "LANCAMENTO", "RECEBIVEL", "OBRIGACAO", "MOVIMENTACAO", "LIQUIDACAO", "SANGRIA_CAIXA", "PROPOSTA", "FECHAMENTO_CAIXA"];
async function retrato(n, c, competencia) {
  const r = {};
  for (const tipo of TIPOS_RETRATO) {
    const lista = await n.consultarRegistros(c, { tipo }).catch(() => null);
    if (!lista) { r[tipo] = null; continue; }
    const ativos = lista.filter((x) => !["CANCELADO", "CANCELADA", "ESTORNADA", "SUBSTITUIDO", "REJEITADA"].includes(x.situacao ?? x.estado) && x.destino !== "CANCELADA");
    r[tipo] = { total: lista.length, ativos: ativos.length, valorAtivoCentavos: ativos.reduce((t, x) => t + (x.valorCentavos ?? x.valorBaseCentavos ?? 0), 0) };
    if (tipo === "REGISTRO_FONTE") r.registrosPorSituacao = Object.fromEntries([...new Set(lista.map((x) => x.situacao))].map((s) => [s, lista.filter((x) => x.situacao === s).length]));
    if (tipo === "LANCAMENTO") r.lancamentosPorNatureza = Object.fromEntries([...new Set(ativos.map((x) => x.natureza))].map((s) => [s, ativos.filter((x) => x.natureza === s).reduce((t, x) => t + x.valorCentavos, 0)]));
  }
  if (competencia) {
    const ap = await n.apurarCompetencia(c, { competencia }).catch((e) => ({ erro: e.message }));
    r.dre = ap.erro ? { erro: ap.erro.slice(0, 200) } : { faturamentoBruto: ap.indicadores?.FATURAMENTO_BRUTO_PROPRIO ?? null, faturamentoLiquido: ap.indicadores?.FATURAMENTO_LIQUIDO_GERENCIAL ?? null, resultado: ap.indicadores?.RESULTADO_GERENCIAL ?? null, pendencias: (ap.pendencias ?? []).length };
  }
  if (competencia) {
    const fim = new Date(Date.UTC(Number(competencia.slice(0, 4)), Number(competencia.slice(5, 7)), 0)).toISOString().slice(0, 10);
    const cf = await n.consultarCaixaFisico(c, { periodoInicio: `${competencia}-01`, periodoFim: fim }).catch(() => null);
    if (cf) r.caixaFisico = { sangriasPendentes: cf.sangriasPendentes, diasComPossivelDuplicidade: cf.dias.filter((d) => d.sangrias?.possivelDuplicidade).map((d) => d.data), envelopes: cf.dias.reduce((t, d) => t + d.envelopes.length, 0) };
  }
  const conserva = await n.verificarConservacao(c).catch(() => null);
  r.violacoesDeConservacao = conserva ? (Array.isArray(conserva) ? conserva.length : (conserva.violacoes ?? []).length) : null;
  return r;
}

const diferenca = (a, b) => Object.fromEntries(TIPOS_RETRATO.filter((t) => a[t] && b[t]).map((t) => [t, { ativos: b[t].ativos - a[t].ativos, total: b[t].total - a[t].total, valor: b[t].valorAtivoCentavos - a[t].valorAtivoCentavos }]));
const ms = async (fn) => { const t = performance.now(); const r = await fn(); return [r, Math.round(performance.now() - t)]; };

async function rodarSequencia(seq, modo, relogio) {
  const fontes = modo === "INCREMENTAL" ? criarRegistroDeFontes(FONTES_PADRAO.map((f) => (f.tipoRelatorio === seq.tipoRelatorio ? { ...f, incremental: { ...f.incremental, aplicarModificados: true } } : f))) : undefined;
  const { nucleo: n } = montar({ plano: seq.plano, relogio: () => new Date(relogio), ...(fontes ? { fontes } : {}) });
  const unidades = { A: ctx(ORG_A, UNI_A), B: ctx(ORG_A, UNI_A2) };
  for (const [k, c] of Object.entries(unidades)) {
    await ESCRITAS["/configuracoes/unidade"].fazer(n, c, { nomeExibicao: `Unidade ${k} (homologação)`, justificativa: JUST });
    if (seq.plano === "SUBWAY" && k === "A") await n.configurarFontesDeFaturamento(c, { fontes: ["SWF", "IFOOD", "NOVENTA_E_NOVE_FOOD"], lojasSwf: seq.lojasSwf ?? [], justificativa: JUST });
    if (seq.caixa !== false) await n.configurarContaFinanceira(c, { tipo: "CAIXA_FISICO", nome: "Caixa da loja" });
  }
  const passos = [];
  let anterior = await retrato(n, unidades.A, seq.competencia);
  const importadas = [];
  for (const p of seq.passos) {
    const c = unidades[p.unidade ?? "A"];
    const saida = { cenario: p.cenario, arquivo: p.rotulo ?? p.arquivo.split(/[\\/]/).pop().slice(0, 12) + "…", periodo: `${p.periodoInicio}..${p.periodoFim}`, unidade: p.unidade ?? "A" };
    try {
      if (p.aplicar === "mova-fechamento") {
        const [r, t] = await ms(() => n.registrarFechamentoPorImagem(c, { leituras: p.leiturasMova }));
        Object.assign(saida, { tempos: { aplicacaoMs: t }, mova: { envelope: r.envelope?.declaradoCentavos ?? null, sangria: r.sangria?.valorCentavos ?? null } });
      } else {
        let bytes = readFileSync(p.arquivo);
        if (p.variante) bytes = variante(bytes, p.variante);
        const [rec, tPrevia] = await ms(() => ESCRITAS["/importacao/receber"].fazer(n, c, {
          tipoRelatorio: p.tipoRelatorio ?? seq.tipoRelatorio, periodoInicio: p.periodoInicio, periodoFim: p.periodoFim, arquivoBase64: Buffer.from(bytes).toString("base64"), nomeArquivo: p.nomeArquivo ?? "relatorio.xlsx",
          ...(p.substituiAnterior && importadas.length ? { substitui: importadas.at(-1) } : {}),
        }));
        const pv = rec.previa;
        saida.previa = { reconhecido: pv.reconhecido, contagens: pv.contagens, erros: pv.totalErros, primeiroErro: pv.erros?.[0]?.mensagem?.slice(0, 200) ?? null,
          divergencias: Object.entries((pv.divergencias ?? []).reduce((m, d) => ({ ...m, [d.codigo]: (m[d.codigo] ?? 0) + 1 }), {})).map(([k, v]) => `${k}×${v}`).join(", "),
          incremental: pv.incremental ? { aplicaModificados: pv.incremental.aplicaModificados, contagens: pv.incremental.contagens, novas: pv.incremental.resumoDatas?.novas?.length ?? 0, alteradas: pv.incremental.resumoDatas?.alteradasRetroativamente ?? [], comBloqueio: pv.incremental.resumoDatas?.comBloqueio ?? [], impacto: pv.incremental.impacto, arquivo: pv.incremental.arquivo?.situacao } : null };
        saida.tempos = { analiseEPreviaMs: tPrevia };
        if (pv.totalErros) { saida.resultado = "RECUSADO_NA_PREVIA"; }
        else {
          const [conf, tConf] = await ms(() => ESCRITAS["/importacao/confirmar"].fazer(n, c, { importacao: rec.importacao.id, impressaoPrevia: rec.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST }));
          saida.tempos.confirmacaoMs = tConf;
          saida.resultado = conf.importacao?.estado ?? conf.estado;
          if (conf.retiradasLancadasComoPagas) saida.sangrias = conf.retiradasLancadasComoPagas;
          importadas.push(rec.importacao.id);
          if (p.aplicar === "ifood") {
            // Valores sem regra conhecida: só as classificações DECLARADAS no manifesto privado (descrição → categoria); o resto fica bloqueado.
            const pv = await n.previaDaConciliacaoIfood(c, { importacaoId: rec.importacao.id });
            saida.classificacoesIfood = [];
            for (const pend of pv.pendenciasDeClassificacao ?? []) {
              const achada = (seq.classificarIfood ?? []).find((r) => new RegExp(r.descricao, "i").test(pend.descricao ?? ""));
              // categoriaNoPlanoDeTeste: equivalente declarado quando a categoria real não existe no plano sintético (proxy, documentado).
              const regra = achada ? { ...achada, categoria: achada.categoriaNoPlanoDeTeste ?? achada.categoria } : null;
              if (!regra) continue;
              if (!(pv.categoriasPermitidas ?? []).some((x) => x.codigo === regra.categoria)) {
                saida.classificacoesIfood.push({ descricao: pend.descricao, categoria: regra.categoria, recusada: "CATEGORIA_FORA_DO_PLANO_DE_TESTE", permitidas: (pv.categoriasPermitidas ?? []).map((x) => x.codigo) });
                continue;
              }
              await ESCRITAS["/importacao/ifood-conciliacao/classificar"].fazer(n, c, { chave: pend.chave, categoria: regra.categoria, justificativa: "Homologação isolada: classificação declarada no manifesto." });
              saida.classificacoesIfood.push({ descricao: pend.descricao, categoria: regra.categoria, valorCentavos: pend.valorCentavos });
            }
          }
          if (p.aplicar === "ifood") { const [ap, t] = await ms(() => ESCRITAS["/importacao/ifood-conciliacao/aplicar"].fazer(n, c, { importacao: rec.importacao.id, justificativa: JUST })); saida.tempos.aplicacaoMs = t; saida.aplicacao = { lancamentos: ap.lancamentos?.length ?? ap.lancados ?? null, resumo: JSON.stringify(ap).slice(0, 300) }; }
          if (p.aplicar === "99food") {
            // 99Food: vincula a loja do relatório (uma só), decide as correções de dias JÁ aplicados conforme o manifesto
            // (decisao99Food: "ADOTAR" | "MANTER"; sem decisão declarada a aplicação fica bloqueada, como em produção) e aplica.
            const id99 = rec.importacao.id;
            let pv = await n.previaDoRelatorio99Food(c, { importacaoId: id99 });
            if (!pv.lojaVinculada && pv.loja?.id) await ESCRITAS["/importacao/99food/vincular-loja"].fazer(n, c, { importacao: id99, lojaId: pv.loja.id, justificativa: JUST });
            saida.correcoes99Food = [];
            for (const x of pv.correcoesPendentes ?? []) {
              if (!p.decisao99Food) { saida.correcoes99Food.push({ data: x.data, decisao: null }); continue; }
              await ESCRITAS["/importacao/99food/decidir-correcao"].fazer(n, c, { importacao: id99, data: x.data, decisao: p.decisao99Food, justificativa: JUST });
              saida.correcoes99Food.push({ data: x.data, decisao: p.decisao99Food });
            }
            pv = await n.previaDoRelatorio99Food(c, { importacaoId: id99 });
            saida.previa99Food = { bloqueios: (pv.bloqueios ?? []).map((x) => x.codigo), lancamentos: pv.lancamentos };
            const [ap, t] = await ms(() => ESCRITAS["/importacao/99food/aplicar"].fazer(n, c, { importacao: id99, justificativa: JUST, aceitarDiferencaDeRepasse: p.aceitarDiferencaDeRepasse === true }));
            saida.tempos.aplicacaoMs = t; saida.aplicacao = { resumo: JSON.stringify(ap).slice(0, 300) };
          }
          if (p.aplicar === "propostas") {
            const [g, t1] = await ms(() => ESCRITAS["/propostas/gerar"].fazer(n, c, { importacao: rec.importacao.id }));
            const [ap, t2] = await ms(() => ESCRITAS["/propostas/aprovar-e-aplicar-prontas"].fazer(n, c, { importacao: rec.importacao.id }));
            saida.tempos.aplicacaoMs = t1 + t2; saida.aplicacao = { propostasGeradas: g.propostas?.length ?? g.geradas ?? null, aplicadas: ap.aplicadas, falhas: (ap.falhas ?? []).length };
          }
        }
      }
    } catch (e) { saida.resultado = "FALHA"; saida.falha = `${e.codigo ?? ""} ${e.message}`.trim().slice(0, 300); }
    const agora = await retrato(n, unidades.A, seq.competencia);
    saida.efeito = diferenca(anterior, agora);
    saida.retrato = agora;
    anterior = agora;
    passos.push(saida);
  }
  return passos;
}

test("homologação incremental com relatórios reais (manifesto privado)", { skip: !MANIFESTO && "sem FV2_HOMOLOGACAO_MANIFESTO", timeout: 7_200_000 }, async () => {
  const m = JSON.parse(readFileSync(MANIFESTO, "utf8"));
  mkdirSync(m.saida, { recursive: true });
  const resultado = { geradoEm: new Date().toISOString(), banco: MODO_BANCO, aviso: "Ambiente isolado. Nada foi gravado em produção nem habilitado.", sequencias: [] };
  for (const seq of m.sequencias.filter((s) => !process.env.FV2_HOMOLOGACAO_SO || s.nome.includes(process.env.FV2_HOMOLOGACAO_SO))) {
    const r = { nome: seq.nome, tipoRelatorio: seq.tipoRelatorio, modos: {} };
    for (const modo of ["ANTERIOR", "INCREMENTAL"]) r.modos[modo] = await rodarSequencia(seq, modo, m.relogio ?? "2026-12-02T15:00:00.000Z");
    resultado.sequencias.push(r);
    writeFileSync(`${m.saida}/homologacao-incremental-${MODO_BANCO.toLowerCase()}.json`, JSON.stringify(resultado, null, 1));
    process.stdout.write(`# sequência ${seq.nome}: ok\n`);
  }
});
