// Conferência Salarial: aplicação (núcleo) + exportação. Dados 100% FICTÍCIOS (nenhum nome, salário ou horário real).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ACAO, criarCifraDeDadosPessoais } from "../../src/modules/financeiro-v2/index.js";
import { ORG_A, TODAS, UNI_A, UNI_B, ctx, montar } from "./helpers/cenario.js";
import { arquivoDaConferencia, tabelasDaConferencia } from "../../src/modules/fv2-integracao/exportadorConferenciaSalarial.js";
import { totaisDaConferencia } from "../../src/modules/financeiro-v2/dominio/conferenciaSalarial.js";

const A = ctx();
const SEM_SENSIVEL = { ...ctx(ORG_A, UNI_A, TODAS.filter((a) => a !== ACAO.COLABORADORES_SENSIVEL)), semHerancaDeColaboradores: true };
const cifra = criarCifraDeDadosPessoais(randomBytes(32));
const reg = (n, ext, ts) => n.importarMarcacoes(A, { fonte: "SINTETICO", registros: ts.map((t, i) => ({ idExterno: `${ext}-${i}`, colaboradorExterno: ext, momento: t, tipo: "INDEFINIDA", revisao: "1" })) });

async function cenario() {
  const m = montar({ cifraDeDadosPessoais: cifra }); const n = m.nucleo;
  const mk = async (nome, ext, extra = {}) => {
    const p = await n.cadastrarColaborador(A, { nome, chave: ext, ...(extra.admissao ? { admissao: extra.admissao } : {}) });
    await n.vincularIdentificador(A, { colaboradorId: p.id, tipo: "PONTO_EXTERNO", fonte: "SINTETICO", valor: ext });
    await n.registrarLotacao(A, { colaboradorId: p.id, unidadeLotacaoId: extra.lot ?? UNI_A, unidadeLotacaoNome: extra.lotNome ?? "Loja Fictícia A", vigenciaInicio: "2026-01-01", justificativa: "Lotação fictícia" });
    if (extra.salario) await n.registrarContrato(A, { colaboradorId: p.id, cargo: "Atendente", salarioBaseCentavos: extra.salario, cargaMensalHoras: extra.divisor ?? 220, vigenciaInicio: "2026-01-01", fonte: "Contrato sintético", justificativa: "Admissão" });
    return p;
  };
  const ana = await mk("Ana Fictícia", "e1", { salario: 167500 });
  const bia = await mk("Bia Fictícia Sem Contrato", "e2");
  const cris = await mk("Cris Fictícia Noutra Loja", "e3", { salario: 167500, lot: UNI_B, lotNome: "Loja Fictícia B" });
  // Ana: feriado 20/11 (8 h) + jornada noturna com intervalo depois da meia-noite
  await reg(n, "e1", ["2026-11-20T10:00:00-03:00", "2026-11-20T18:00:00-03:00", "2026-11-10T22:00:00-03:00", "2026-11-11T06:00:00-03:00"]);
  await reg(n, "e2", ["2026-11-10T08:00:00-03:00", "2026-11-10T16:00:00-03:00"]);
  return { n, ana, bia, cris };
}

test("recalculo independente: horas e valores por rubrica a partir das marcações, contrato e pacote; sem gravar nada", async () => {
  const { n, ana } = await cenario();
  const antes = (await n.consultarColaboradores(A, { competencia: "2026-11" })).colaboradores.length;
  const r = await n.consultarConferenciaSalarial(A, { competencia: "2026-11" });
  const l = r.linhas.find((x) => x.colaboradorId === ana.id);
  assert.equal(l.calculo.horas.feriadoSeg, 8 * 3600);
  const he100 = l.calculo.rubricas.find((x) => x.rubrica === "HORA_EXTRA_100");
  assert.equal(he100.valorCentavos, 12182); assert.equal(he100.situacao, "ESTIMATIVA");
  assert.equal(l.contrato.origemSalario, "CADASTRO"); assert.equal(l.contrato.divisor, 220);
  assert.equal(l.pacote.id, "teresina"); assert.equal(l.pacote.homologacao, "PENDENTE");
  assert.equal(l.original, null, "sem folha original importada, não há original (nunca zero)"); assert.equal(l.comparacao.totalOriginalCentavos, null);
  assert.ok(l.cenarios.length >= 2, "cenários lado a lado");
  for (const x of l.calculo.rubricas) if (x.valorCentavos != null && x.parcelas.length) assert.equal(x.valorCentavos, x.parcelas.reduce((t, p) => t + p.valorCentavos, 0));
  assert.equal((await n.consultarColaboradores(A, { competencia: "2026-11" })).colaboradores.length, antes, "leitura pura");
});

test("sem contrato/salário: horas apuradas e valores PENDENTES (null); sem marcações: pendente, não zero", async () => {
  const { n, bia } = await cenario();
  const r = await n.consultarConferenciaSalarial(A, { competencia: "2026-11" });
  const l = r.linhas.find((x) => x.colaboradorId === bia.id);
  assert.equal(l.calculo.horas.trabalhadasSeg, 8 * 3600); assert.equal(l.calculo.totalAdicionaisCentavos, null);
  assert.equal(l.situacao, "BLOQUEADO_SEM_SALARIO_OU_DIVISOR"); assert.ok(l.calculo.pendencias.some((p) => p.codigo === "SEM_SALARIO"));
  const vazia = await n.consultarConferenciaSalarial(A, { competencia: "2026-09" });
  assert.ok(vazia.linhas.every((x) => x.situacao === "SEM_PONTO_NA_COMPETENCIA" || x.situacao === "BLOQUEADO_SEM_SALARIO_OU_DIVISOR"));
  assert.ok(vazia.linhas.filter((x) => x.contrato.salarioBaseCentavos).every((x) => x.calculo.totalAdicionaisCentavos === null));
});

test("lotação manda: só aparece quem trabalha na unidade; pessoa de outra loja aparece na loja dela; sem duplicar", async () => {
  const { n, cris, ana } = await cenario();
  const a = await n.consultarConferenciaSalarial(A, { competencia: "2026-11" });
  assert.ok(!a.linhas.some((x) => x.colaboradorId === cris.id)); assert.equal(new Set(a.linhas.map((x) => x.colaboradorId)).size, a.linhas.length);
  const b = await n.consultarConferenciaSalarial(A, { competencia: "2026-11", unidadeLotacaoId: UNI_B });
  assert.deepEqual(b.linhas.map((x) => x.colaboradorId), [cris.id]);
  const todas = await n.consultarConferenciaSalarial(A, { competencia: "2026-11", todasAsLotacoes: true });
  assert.equal(todas.linhas.length, 3); assert.ok(todas.linhas.some((x) => x.colaboradorId === ana.id));
});

test("sem a permissão sensível valores viram null e as horas continuam", async () => {
  const { n, ana } = await cenario();
  const sem = await n.consultarConferenciaSalarial(SEM_SENSIVEL, { competencia: "2026-11" });
  assert.equal(sem.valoresVisiveis, false); const l = sem.linhas.find((x) => x.colaboradorId === ana.id);
  assert.equal(l.calculo.horas.feriadoSeg, 8 * 3600); assert.equal(l.contrato.salarioBaseCentavos, null); assert.equal(l.calculo.totalAdicionaisCentavos, null);
  assert.ok(l.calculo.rubricas.every((r) => r.valorCentavos === null && r.parcelas.every((p) => p.valorCentavos === null)));
  assert.equal(JSON.stringify(sem).includes("167500"), false, "o salário não vaza em nenhum campo");
  assert.equal(sem.totais.recalculadoCentavos, undefined);
});

test("exportação: mesmos números da tela, valor desconhecido vazio, separando conferível/estimativa/bloqueado; XLSX, CSV e PDF válidos", async () => {
  const { n, ana } = await cenario();
  const conf = await n.consultarConferenciaSalarial(A, { competencia: "2026-11" }); conf.totais = totaisDaConferencia(conf.linhas);
  const t = tabelasDaConferencia(conf);
  const resumo = t[0]; const iNome = resumo.colunas.indexOf("Colaborador"); const iRec = resumo.colunas.indexOf("Recalculado (adicionais)");
  const linhaAna = resumo.linhas.find((r) => r[iNome] === "Ana Fictícia"); const l = conf.linhas.find((x) => x.colaboradorId === ana.id);
  assert.equal(linhaAna[iRec], `${Math.trunc(l.calculo.totalAdicionaisCentavos / 100)},${String(l.calculo.totalAdicionaisCentavos % 100).padStart(2, "0")}`);
  assert.equal(resumo.linhas.find((r) => r[iNome].startsWith("Bia"))[iRec], "", "pendente sai vazio, nunca 0,00");
  assert.ok(t.some((x) => x.titulo.startsWith("Memória")) && t.some((x) => x.titulo.startsWith("Pendências")) && t.some((x) => x.titulo.startsWith("Regras aplicadas")));
  const enc = t.find((x) => x.titulo.startsWith("Eventos corrigidos para a contabilidade")); const qs = t.find((x) => x.titulo.startsWith("Questões a confirmar"));
  assert.ok(enc && qs, "abas de encaminhamento e de questões/documentos");
  assert.ok(enc.linhas.every((r) => /^(Pronto para encaminhar|Estimativa|Bloqueado)/.test(r[0])));
  assert.ok(enc.linhas.filter((r) => r[0].startsWith("Pronto")).every((r) => !r[6].includes("CRITERIO_DE_FERIADO_A_VALIDAR")), "o que tem critério pendente nunca sai como pronto");
  assert.ok(qs.linhas.some((r) => r[0] === "COMPROVANTES_DE_PAGAMENTO") && qs.linhas.some((r) => r[0] === "REGRAS_NAO_HOMOLOGADAS") && qs.linhas.some((r) => r[0] === "SEM_APURACAO"));
  const xlsx = arquivoDaConferencia(conf, { formato: "XLSX" }); assert.equal(Buffer.from(xlsx.bytes.slice(0, 2)).toString(), "PK");
  const pdf = arquivoDaConferencia(conf, { formato: "PDF" }); assert.equal(Buffer.from(pdf.bytes.slice(0, 5)).toString(), "%PDF-");
  const ana2 = arquivoDaConferencia(conf, { formato: "PDF_ANALITICO" }); assert.equal(Buffer.from(ana2.bytes.slice(0, 5)).toString(), "%PDF-"); assert.ok(ana2.nome.endsWith("-analitico.pdf") && pdf.nome.endsWith("-resumo.pdf"));
  if (process.env.PDF_AMOSTRA) { (await import("node:fs")).writeFileSync(process.env.PDF_AMOSTRA + "-resumo.pdf", pdf.bytes); (await import("node:fs")).writeFileSync(process.env.PDF_AMOSTRA + "-analitico.pdf", ana2.bytes); }
  const csv = Buffer.from(arquivoDaConferencia(conf, { formato: "CSV" }).bytes).toString("utf8"); assert.ok(csv.includes("Ana Fictícia"));
  const ind = arquivoDaConferencia(conf, { formato: "CSV", escopo: "COLABORADOR", colaboradorId: ana.id }); assert.ok(Buffer.from(ind.bytes).toString("utf8").split("\n").filter((x) => x.includes("Fictícia")).length === 1);
  assert.deepEqual(arquivoDaConferencia(conf, { formato: "XLSX" }).bytes, xlsx.bytes, "determinístico");
});

test("PDF: quebra por palavra sem cortar nem estourar a coluna; moeda pt-BR; símbolos fora da WinAnsi não viram lixo", async () => {
  const { quebrar, larguraTexto, brl } = await import("../../src/modules/fv2-integracao/exportadorConferenciaPdf.js");
  const ls = quebrar("Fabrícia Cristina da Conceição Albuquerque de Sousa Neto — diferença −R$ 155,68", 90, 7);
  assert.ok(ls.length > 1 && ls.every((l) => larguraTexto(l, 7) <= 90 + 0.01), "nenhuma linha passa da coluna");
  assert.equal(ls.join(" ").replace(/\s+/g, " ").includes("Albuquerque"), true, "nada é cortado");
  assert.equal(brl(702883), "R$ 7.028,83"); assert.equal(brl(-15568), "-R$ 155,68"); assert.equal(brl(null), "—"); assert.equal(brl(0), "R$ 0,00");
  const longa = quebrar("X".repeat(80), 40, 7); assert.ok(longa.every((l) => larguraTexto(l, 7) <= 40.01));
});
