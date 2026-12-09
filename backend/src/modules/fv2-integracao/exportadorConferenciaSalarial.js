// Exportação da CONFERÊNCIA SALARIAL para a contabilidade (XLSX, CSV, PDF). Usa o MESMO resultado que a tela recebe do servidor — mesmos
// números, mesmas pendências: nenhuma conta é refeita aqui. Valor desconhecido sai vazio (nunca 0,00). Separa o que é conferível, estimativa
// e bloqueado. Nenhuma dependência nova (o PDF é o mínimo de texto em tabela do exportador de eventos).
import XLSX from "xlsx";
import { caber, pdfTexto } from "./exportadorEventos.js";

const hhmm = (s) => (s == null ? "" : `${Math.trunc(s / 3600)}:${String(Math.trunc((s % 3600) / 60)).padStart(2, "0")}`);
const reais = (c) => (c == null ? "" : `${c < 0 ? "-" : ""}${Math.trunc(Math.abs(c) / 100)},${String(Math.abs(c) % 100).padStart(2, "0")}`);
const NOME_RUBRICA = { HORA_EXTRA_50: "Hora extra 50%", HORA_EXTRA_100: "Hora extra 100%", ADICIONAL_NOTURNO: "Adicional noturno", DSR: "DSR", ATRASOS: "Atrasos", INTERVALO_SUPRIMIDO: "Intervalo suprimido (indenizatório)" };
const CLASSE = { CONFERIVEL: "Conferível", ESTIMATIVA: "Estimativa", BLOQUEADO: "Bloqueado" };
const SITUACAO = { PRONTO_PARA_CONTABILIDADE: "Pronto para a contabilidade", COM_PENDENCIAS: "Com pendências", SEM_PONTO_NA_COMPETENCIA: "Sem ponto na competência", BLOQUEADO_SEM_SALARIO_OU_DIVISOR: "Bloqueado: sem salário ou divisor" };
const mes = (c) => `${c.slice(5)}/${c.slice(0, 4)}`;

/** Recorte: UNIDADE (tudo o que veio), EMPREGADOR (nome da folha), COLABORADOR. */
export function recorteDaConferencia(conf, { escopo = "UNIDADE", colaboradorId = null, empregador = null } = {}) {
  let linhas = conf.linhas;
  if (escopo === "COLABORADOR") linhas = linhas.filter((l) => l.colaboradorId === colaboradorId);
  if (escopo === "EMPREGADOR") linhas = linhas.filter((l) => (l.empregador?.nome ?? conf.folhaOriginal?.empresaNome ?? "—") === empregador);
  return { ...conf, linhas };
}

/** As tabelas (cabeçalho + linhas de TEXTO) — a mesma fonte do XLSX, do CSV e do PDF. */
export function tabelasDaConferencia(conf) {
  const L = conf.linhas;
  const resumo = { titulo: `Resumo por colaborador — ${mes(conf.competencia)}`, colunas: ["Colaborador", "Unidade", "Situação", "Regime", "Salário-base", "Divisor", "Valor da hora", "Original (adicionais)", "Recalculado (adicionais)", "Diferença", "Conferível", "Estimativa", "Bloqueado"],
    linhas: L.map((l) => [l.nome, l.lotacao?.unidadeLotacaoNome ?? "", SITUACAO[l.situacao] ?? l.situacao, l.contrato.regime ?? "pendente", reais(l.contrato.salarioBaseCentavos), l.contrato.divisor ?? "pendente", reais(l.contrato.horaNormalCentavos),
      reais(l.comparacao.totalOriginalCentavos), reais(l.calculo.totalAdicionaisCentavos), reais(l.comparacao.diferencaTotalCentavos), reais(l.calculo.totalPorSituacao?.CONFERIVEL ?? null), reais(l.calculo.totalPorSituacao?.ESTIMATIVA ?? null), reais(l.calculo.totalPorSituacao?.BLOQUEADO ?? null)]) };
  const rubricas = { titulo: "Rubricas: original × recalculado", colunas: ["Colaborador", "Rubrica", "Quantidade", "Original", "Recalculado", "Diferença", "Classe", "Motivos"],
    linhas: L.flatMap((l) => l.calculo.rubricas.map((r) => { const c = l.comparacao.linhas.find((x) => x.rubrica === r.rubrica); return [l.nome, NOME_RUBRICA[r.rubrica] ?? r.rubrica, hhmm(r.quantidadeSeg), reais(c?.originalCentavos ?? null), reais(r.valorCentavos), reais(c?.diferencaCentavos ?? null), CLASSE[r.situacao] ?? r.situacao, r.motivos.join("; ")]; })) };
  const memoria = { titulo: "Memória de cálculo (por dia e semana)", colunas: ["Colaborador", "Rubrica", "Referência", "Quantidade", "Valor", "Como foi calculado"],
    linhas: L.flatMap((l) => l.calculo.rubricas.flatMap((r) => r.parcelas.map((p) => [l.nome, NOME_RUBRICA[r.rubrica] ?? r.rubrica, p.ref, hhmm(p.seg), reais(p.valorCentavos), p.descricao]))) };
  const jornadas = { titulo: "Jornadas consideradas", colunas: ["Colaborador", "Dia de referência", "Marcações", "Trabalhado", "Intervalo", "Noturno (relógio)", "Noturno (reduzido)", "Feriado", "Sinais"],
    linhas: L.flatMap((l) => l.calculo.memoria.jornadas.map((j) => [l.nome, j.dia, j.marcacoes.join(" "), hhmm(j.trabalhadoSeg), hhmm(j.intervaloSeg), hhmm(j.relogioNoturnoSeg), hhmm(j.reduzidoNoturnoSeg), j.feriadoNome ?? "", j.sinais.join("; ")])) };
  const cenarios = { titulo: "Cenários lado a lado (total de adicionais)", colunas: ["Colaborador", ...conf.cenarios.map((c) => c.nome)],
    linhas: L.map((l) => [l.nome, ...conf.cenarios.map((c) => reais(l.cenarios.find((x) => x.id === c.id)?.totalAdicionaisCentavos ?? null))]) };
  const pendencias = { titulo: "Pendências", colunas: ["Colaborador", "Código", "Descrição"],
    linhas: L.flatMap((l) => [...l.calculo.pendencias.map((p) => [l.nome, p.codigo, p.texto]), ...l.jornadasIncompletas.map((j) => [l.nome, "JORNADA_INCOMPLETA", `Jornada de ${j.dia}: ${j.sinais.join(", ")}`])]) };
  const regras = { titulo: "Regras aplicadas (fonte, vigência, situação)", colunas: ["Pacote", "Regra", "Tema", "Fonte / referência", "Vigência", "Situação da fonte"],
    linhas: conf.pacotes.flatMap((p) => p.regras.map((r) => [`${p.id} ${p.versao}`, r.id, r.tema, r.referencia, `${r.vigenciaInicio ?? ""} a ${r.vigenciaFim ?? "em aberto"}`, r.situacaoFonte])) };
  // Eventos para a contabilidade: só o CONFERÍVEL é encaminhável; estimativa e bloqueado vão separados, com o motivo. Nada é pago, baixado ou contabilizado.
  const ROT = { CONFERIVEL: "Pronto para encaminhar", ESTIMATIVA: "Estimativa (não encaminhar como definitivo)", BLOQUEADO: "Bloqueado (sem valor)" };
  const encaminhamento = { titulo: "Eventos corrigidos para a contabilidade (separados por situação)", colunas: ["Situação", "Colaborador", "Rubrica", "Quantidade", "Valor recalculado", "Valor original", "Motivos / pendência"],
    linhas: ["CONFERIVEL", "ESTIMATIVA", "BLOQUEADO"].flatMap((s) => L.flatMap((l) => l.calculo.rubricas.filter((r) => r.natureza === "PROVENTO" && r.rubrica !== "ATRASOS" && r.situacao === s && (r.quantidadeSeg || r.valorCentavos != null || s === "BLOQUEADO")).map((r) => { const o = l.comparacao.linhas.find((x) => x.rubrica === r.rubrica); return [ROT[s], l.nome, NOME_RUBRICA[r.rubrica] ?? r.rubrica, hhmm(r.quantidadeSeg), reais(r.valorCentavos), reais(o?.originalCentavos ?? null), r.motivos.filter((m) => m !== "REGRAS_NAO_HOMOLOGADAS").join(", ")]; }))) };
  const PERGUNTA = {
    CRITERIO_DE_FERIADO_A_VALIDAR: "Feriado trabalhado: pagar em dobro (Lei 605/49 art. 9º, Súm. 146 TST, CCT) ou há folga compensatória no prazo da CCT? Qual o critério da folha original?",
    SEMANA_PENDENTE: "Semana que cruza o mês: pagar a HE no mês em que a semana fecha ou proporcional? (depende das marcações do mês vizinho)",
    PRORROGACAO_NOTURNA_A_VALIDAR: "Prorrogação do adicional noturno em jornada mista ou 12x36 (Súm. 60 II TST × CLT art. 59-A parágrafo único): a folha deve pagar?",
    DSR_PROPORCIONAL_A_VALIDAR: "DSR em mês de admissão, férias ou desligamento: proporcional ao vínculo (sistema) ou mês inteiro (folha original)?",
    JORNADA_COM_ASSOCIACAO_A_CONFERIR: "Jornada com batidas a associar (turno improvável ou ímpar): conferir com o ponto do AvanteOne.",
    HA_JORNADA_INCOMPLETA: "Jornada incompleta (batida faltando ou sobrando): ponto a regularizar antes de valorar.",
    REGRAS_NAO_HOMOLOGADAS: "Homologar o pacote de regras (fonte, vigência, abrangência) — enquadramento sindical da unidade.",
    SEM_SALARIO_OU_DIVISOR: "Informar salário contratual e divisor da pessoa.", SEM_MARCACOES: "Sem marcações no mês: ponto dispensado, ausência, férias ou falha de registro?",
    REGIME_NAO_DEFINIDO: "Definir o regime de jornada (44h, 12x36, 6x1) do contrato.",
  };
  const porMotivo = new Map();
  for (const l of L) for (const r of l.calculo.rubricas) for (const m of r.motivos) { if (!PERGUNTA[m]) continue; const o = porMotivo.get(m) ?? { pessoas: new Set(), valor: 0 }; o.pessoas.add(l.nome); if (r.valorCentavos != null) o.valor += r.valorCentavos; porMotivo.set(m, o); }
  const questoes = { titulo: "Questões a confirmar e documentos faltantes", colunas: ["Código", "Questão / documento necessário", "Pessoas", "Valor em jogo (rubricas afetadas)", "Quem"],
    linhas: [...porMotivo.entries()].map(([m, o]) => [m, PERGUNTA[m], String(o.pessoas.size), reais(o.valor), [...o.pessoas].join("; ")]).concat([
      ["COMPROVANTES_DE_PAGAMENTO", "Comprovantes e natureza dos PIX/pagamentos de novembro (salário, adiantamento, benefício): o complemento líquido segue PENDENTE.", "", "", ""],
      ["CONTROLE_DE_JORNADA", "Jornada dos sócios/supervisores sem ponto: documento que comprove a dispensa do controle (CLT 62) — não presumida.", "", "", ""],
      ["CCT_DA_UNIDADE", "Confirmar o enquadramento sindical de cada unidade (Teresina/PI e Fortaleza/CE — CE001512/2026 fast food) e o texto aplicável.", "", "", ""]]) };
  return [resumo, rubricas, memoria, jornadas, cenarios, pendencias, regras, encaminhamento, questoes];
}

export function gerarCsvDaConferencia(conf) {
  const esc = (t) => { const s = String(t ?? ""); return /[;"\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
  const t = tabelasDaConferencia(conf)[0];
  return new Uint8Array(Buffer.from(`\uFEFF${[t.colunas, ...t.linhas].map((r) => r.map(esc).join(";")).join("\r\n")}\r\n`, "utf8"));
}

export function gerarXlsxDaConferencia(conf) {
  const wb = XLSX.utils.book_new();
  wb.Props = { Title: `Conferência salarial ${mes(conf.competencia)}`, CreatedDate: new Date(`${conf.competencia}-01T00:00:00Z`), ModifiedDate: new Date(`${conf.competencia}-01T00:00:00Z`) };
  const nomes = ["Resumo", "Rubricas", "Memória", "Jornadas", "Cenários", "Pendências", "Regras", "Encaminhamento", "Questões"];
  tabelasDaConferencia(conf).forEach((t, i) => {
    const ws = XLSX.utils.aoa_to_sheet([[t.titulo], [], t.colunas, ...t.linhas]);
    ws["!cols"] = t.colunas.map((c, k) => ({ wch: k === 0 ? 34 : /Como foi|Descrição|Fonte|Motivos|Sinais/.test(c) ? 70 : 16 }));
    XLSX.utils.book_append_sheet(wb, ws, nomes[i]);
  });
  const aviso = XLSX.utils.aoa_to_sheet([["Aviso"], ...conf.avisos.map((a) => [a])]); XLSX.utils.book_append_sheet(wb, aviso, "Avisos");
  return new Uint8Array(XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true }));
}

export function gerarPdfDaConferencia(conf) {
  const W = 842; const H = 595; const M = 24; const tam = 6.5; const lh = 9.5;
  const paginas = [];
  for (const t of tabelasDaConferencia(conf)) {
    const pesos = t.colunas.map((c, k) => (k === 0 ? 3 : /Como foi|Descrição|Fonte|Motivos|Sinais|Regra$/.test(c) ? 6 : 1.4)); const tot = pesos.reduce((a, b) => a + b, 0); const larg = pesos.map((p) => ((W - 2 * M) * p) / tot);
    const porPag = Math.floor((H - 2 * M - 46) / lh);
    for (let i = 0; i < Math.max(1, t.linhas.length); i += porPag) paginas.push({ t, larg, linhas: t.linhas.slice(i, i + porPag), continua: i > 0 });
  }
  const conteudos = paginas.map((p, ip) => {
    const ops = []; const txt = (x, y, s, tm = tam, neg = false) => ops.push(`BT /${neg ? "F2" : "F1"} ${tm} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${pdfTexto(s)}) Tj ET`);
    txt(M, H - M, `Conferência salarial — ${mes(conf.competencia)} — ${p.t.titulo}${p.continua ? " (cont.)" : ""}`, 10, true);
    txt(M, H - M - 12, `Página ${ip + 1} de ${paginas.length} · motor ${conf.geradoPeloMotor ?? "—"} · regras não homologadas: valores com critério pendente são ESTIMATIVA · folha original intacta`, 6);
    let y = H - M - 30; let x = M; p.t.colunas.forEach((c, k) => { txt(x + 1, y, caber(c, p.larg[k] - 2, tam), tam, true); x += p.larg[k]; });
    ops.push(`${M} ${(y - 2.5).toFixed(2)} m ${W - M} ${(y - 2.5).toFixed(2)} l S`);
    for (const r of p.linhas) { y -= lh; x = M; r.forEach((s, k) => { txt(x + 1, y, caber(String(s ?? ""), p.larg[k] - 2, tam), tam); x += p.larg[k]; }); }
    return ops.join("\n");
  });
  const objs = []; const add = (s) => { objs.push(s); return objs.length; };
  const cat = add(null); const raiz = add(null);
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"); const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const kids = [];
  for (const c of conteudos) { const corpo = Buffer.from(c, "latin1"); const cs = add(`<< /Length ${corpo.length} >>\nstream\n${c}\nendstream`); kids.push(add(`<< /Type /Page /Parent ${raiz} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${cs} 0 R >>`)); }
  objs[raiz - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`; objs[cat - 1] = `<< /Type /Catalog /Pages ${raiz} 0 R >>`;
  let saida = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"; const pos = [];
  objs.forEach((o, i) => { pos.push(Buffer.byteLength(saida, "latin1")); saida += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(saida, "latin1");
  saida += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(saida, "latin1"));
}

export function arquivoDaConferencia(conf, { formato = "XLSX", escopo = "UNIDADE", colaboradorId = null, empregador = null } = {}) {
  const r = recorteDaConferencia(conf, { escopo, colaboradorId, empregador });
  const base = `conferencia-salarial-${conf.competencia}${escopo === "COLABORADOR" ? "-individual" : escopo === "EMPREGADOR" ? "-empregador" : "-unidade"}`;
  if (formato === "CSV") return { bytes: gerarCsvDaConferencia(r), nome: `${base}.csv`, tipoMime: "text/csv" };
  if (formato === "PDF") return { bytes: gerarPdfDaConferencia(r), nome: `${base}.pdf`, tipoMime: "application/pdf" };
  return { bytes: gerarXlsxDaConferencia(r), nome: `${base}.xlsx`, tipoMime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
}
