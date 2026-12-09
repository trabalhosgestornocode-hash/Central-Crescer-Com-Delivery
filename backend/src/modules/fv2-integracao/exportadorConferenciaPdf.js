// PDF da CONFERÊNCIA SALARIAL — dois documentos, mesmos números da tela (nenhuma conta é refeita aqui):
//   * RESUMO para a contabilidade (poucas páginas): totais, uma linha por colaborador, critérios pendentes.
//   * RELATÓRIO ANALÍTICO (separado): por colaborador, rubricas, memória de cálculo e jornadas.
// Sem dependência nova: PDF 1.4 escrito à mão, fonte Helvetica (WinAnsi). Largura do texto medida pelas métricas reais da Helvetica (não por
// estimativa), quebra de linha por palavra, codificação WinAnsi com troca segura dos símbolos que ela não tem, paginação com cabeçalho e rodapé.

// Larguras da Helvetica (AFM, milésimos de em) para ASCII 32..126; letras acentuadas usam a largura da letra-base.
const W = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const BASE = { á: "a", à: "a", â: "a", ã: "a", ä: "a", é: "e", ê: "e", è: "e", í: "i", ó: "o", ô: "o", õ: "o", ö: "o", ú: "u", ü: "u", ç: "c", Á: "A", À: "A", Â: "A", Ã: "A", É: "E", Ê: "E", Í: "I", Ó: "O", Ô: "O", Õ: "O", Ú: "U", Ü: "U", Ç: "C" };
// Símbolos fora do ASCII que a WinAnsi tem (código) e os que ela não tem (troca por ASCII legível).
const WIN = { á: 0xe1, à: 0xe0, â: 0xe2, ã: 0xe3, ä: 0xe4, é: 0xe9, ê: 0xea, è: 0xe8, í: 0xed, ó: 0xf3, ô: 0xf4, õ: 0xf5, ö: 0xf6, ú: 0xfa, ü: 0xfc, ç: 0xe7, Á: 0xc1, À: 0xc0, Â: 0xc2, Ã: 0xc3, É: 0xc9, Ê: 0xca, Í: 0xcd, Ó: 0xd3, Ô: 0xd4, Õ: 0xd5, Ú: 0xda, Ü: 0xdc, Ç: 0xc7, "º": 0xba, "ª": 0xaa, "·": 0xb7, "×": 0xd7, "÷": 0xf7, "¼": 0xbc, "½": 0xbd, "°": 0xb0, "§": 0xa7, "±": 0xb1, "—": 0x97, "–": 0x96, "•": 0x95, "…": 0x85, "“": 0x93, "”": 0x94, "‘": 0x91, "’": 0x92 };
const TROCA = { "−": "-", "→": "->", "←": "<-", "≤": "<=", "≥": ">=", "′": "'", "″": '"', "‑": "-", " ": " ", "​": "", "≈": "~", "✓": "ok", "×": "x" };
const limpar = (t) => String(t ?? "").replace(/[−→←≤≥′″‑ ​≈✓×]/g, (c) => TROCA[c] ?? c).replace(/[\r\n\t]+/g, " ");
const larguraCh = (ch) => { const b = BASE[ch] ?? ch; const c = b.codePointAt(0); if (c >= 32 && c <= 126) return W[c - 32]; return WIN[ch] ? 556 : 556; };
export const larguraTexto = (t, tam, neg = false) => [...limpar(t)].reduce((s, ch) => s + larguraCh(ch), 0) * tam * (neg ? 1.07 : 1) / 1000;
function escapar(t) {
  let s = "";
  for (const ch of limpar(t)) {
    const c = ch.codePointAt(0);
    if (ch === "(" || ch === ")" || ch === "\\") s += `\\${ch}`;
    else if (c >= 32 && c < 127) s += ch;
    else if (WIN[ch]) s += `\\${WIN[ch].toString(8).padStart(3, "0")}`;
    else s += "?";
  }
  return s;
}
/** Quebra por palavras dentro de `larg` pontos; palavra maior que a coluna é partida por caractere (nada é cortado nem sobreposto). */
export function quebrar(t, larg, tam, neg = false) {
  const linhas = []; let atual = "";
  for (const pal0 of limpar(t).split(" ")) {
    let pal = pal0;
    while (larguraTexto(pal, tam, neg) > larg && pal.length > 1) { // palavra maior que a coluna
      let k = pal.length - 1; while (k > 1 && larguraTexto(pal.slice(0, k), tam, neg) > larg) k -= 1;
      if (atual) { linhas.push(atual); atual = ""; }
      linhas.push(pal.slice(0, k)); pal = pal.slice(k);
    }
    const tent = atual ? `${atual} ${pal}` : pal;
    if (larguraTexto(tent, tam, neg) <= larg || !atual) atual = tent; else { linhas.push(atual); atual = pal; }
  }
  if (atual || !linhas.length) linhas.push(atual);
  return linhas;
}

export const brl = (c) => (c == null ? "—" : `${c < 0 ? "-" : ""}R$ ${Math.trunc(Math.abs(c) / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${String(Math.abs(c) % 100).padStart(2, "0")}`);
export const hhmm = (s) => (s == null ? "—" : `${Math.trunc(s / 3600)}h${String(Math.trunc((s % 3600) / 60)).padStart(2, "0")}`);
const mesAno = (c) => `${c.slice(5)}/${c.slice(0, 4)}`;

/** Documento: páginas A4 paisagem com cabeçalho/rodapé; `linhaTabela` mede, quebra e só então decide a quebra de página (linha nunca é partida). */
function criarDocumento({ titulo, subtitulo }) {
  const PW = 842; const PH = 595; const M = 30; const TOPO = 62; const RODAPE = 28;
  const paginas = []; let ops = null; let y = 0;
  const nova = () => { ops = []; paginas.push(ops); y = PH - TOPO; };
  const texto = (x, yy, s, tam, neg = false, alinhar = "e", larg = 0) => { const lw = alinhar === "d" ? larguraTexto(s, tam, neg) : 0; ops.push(`BT /${neg ? "F2" : "F1"} ${tam} Tf ${(x + (alinhar === "d" ? larg - lw : 0)).toFixed(2)} ${yy.toFixed(2)} Td (${escapar(s)}) Tj ET`); };
  const linha = (x1, y1, x2, y2, esp = 0.5) => ops.push(`${esp} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
  const fundo = (x, yy, w, h, g) => ops.push(`${g} g ${x.toFixed(2)} ${yy.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f 0 g`);
  const caber = (h) => y - h >= RODAPE + 6;
  const garantir = (h) => { if (!ops || !caber(h)) nova(); };
  const util = PW - 2 * M;
  nova();
  const api = {
    util, M, PW, PH,
    titulo(t, tam = 11) { garantir(tam + 8); y -= tam; texto(M, y, t, tam, true); y -= 6; },
    paragrafo(t, { tam = 8, neg = false, recuo = 0, cor = null } = {}) { for (const l of quebrar(t, util - recuo, tam, neg)) { garantir(tam + 3); y -= tam + 2; texto(M + recuo, y, l, tam, neg); } y -= 3; },
    espaco(h) { y -= h; },
    /** Tabela: colunas [{ titulo, larg (peso), alinhar }], linhas de texto; linha de total opcional (negrito, fundo). */
    tabela(colunas, linhas, { tam = 7.2, totais = null, repetirCabecalho = true } = {}) {
      const soma = colunas.reduce((s, c) => s + c.larg, 0); const lw = colunas.map((c) => (util * c.larg) / soma); const pad = 3;
      const cab = () => { const qs = colunas.map((c, k) => quebrar(c.titulo, lw[k] - 2 * pad, tam, true)); const h = Math.max(...qs.map((q) => q.length)) * (tam + 2) + 4; garantir(h + 14); fundo(M, y - h, util, h, 0.9); let x = M; colunas.forEach((c, k) => { qs[k].forEach((l, i) => texto(x + pad, y - 2 - (i + 1) * (tam + 2) + 2, l, tam, true, c.alinhar === "d" ? "d" : "e", lw[k] - 2 * pad)); x += lw[k]; }); y -= h; linha(M, y, M + util, y, 0.6); };
      cab();
      const desenhar = (r, neg, sombra) => {
        const qs = r.map((c, k) => quebrar(String(c ?? ""), lw[k] - 2 * pad, tam, neg)); const h = Math.max(...qs.map((q) => q.length)) * (tam + 2) + 3;
        if (!caber(h + 2)) { nova(); if (repetirCabecalho) cab(); }
        if (sombra) fundo(M, y - h, util, h, 0.94);
        let x = M; r.forEach((_, k) => { qs[k].forEach((l, i) => texto(x + pad, y - (i + 1) * (tam + 2) + 1, l, tam, neg, colunas[k].alinhar === "d" ? "d" : "e", lw[k] - 2 * pad)); x += lw[k]; });
        y -= h; linha(M, y, M + util, y, 0.25);
      };
      linhas.forEach((r) => desenhar(r, false, false));
      if (totais) desenhar(totais, true, true);
      y -= 6;
    },
    finalizar(rodapeTexto) {
      const total = paginas.length;
      const conteudos = paginas.map((p, i) => { const cab = []; const t = (x, yy, s, tam, neg = false) => cab.push(`BT /${neg ? "F2" : "F1"} ${tam} Tf ${x} ${yy} Td (${escapar(s)}) Tj ET`);
        t(M, PH - M + 4, titulo, 12, true); t(M, PH - M - 9, subtitulo, 7.5);
        cab.push(`0.8 w ${M} ${PH - M - 15} m ${PW - M} ${PH - M - 15} l S`);
        cab.push(`0.5 w ${M} ${RODAPE + 4} m ${PW - M} ${RODAPE + 4} l S`);
        t(M, RODAPE - 6, rodapeTexto, 6.5); const pg = `Página ${i + 1} de ${total}`; t(PW - M - larguraTexto(pg, 6.5), RODAPE - 6, pg, 6.5);
        return [...cab, ...p].join("\n"); });
      return montarPdf(conteudos, PW, PH);
    },
  };
  return api;
}

function montarPdf(conteudos, PW, PH) {
  const objs = []; const add = (s) => { objs.push(s); return objs.length; };
  const cat = add(null); const raiz = add(null);
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"); const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const kids = [];
  for (const c of conteudos) { const corpo = Buffer.from(c, "latin1"); const cs = add(`<< /Length ${corpo.length} >>\nstream\n${c}\nendstream`); kids.push(add(`<< /Type /Page /Parent ${raiz} 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${cs} 0 R >>`)); }
  objs[raiz - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`; objs[cat - 1] = `<< /Type /Catalog /Pages ${raiz} 0 R >>`;
  let saida = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"; const pos = [];
  objs.forEach((o, i) => { pos.push(Buffer.byteLength(saida, "latin1")); saida += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(saida, "latin1");
  saida += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(saida, "latin1"));
}

const CLASSE = { CONFERIVEL: "Conferível", ESTIMATIVA: "Estimativa", BLOQUEADO: "Bloqueado" };
const SIT = { PRONTO_PARA_CONTABILIDADE: "Pronto", COM_PENDENCIAS: "Com pendências", SEM_PONTO_NA_COMPETENCIA: "Sem ponto no mês", BLOQUEADO_SEM_SALARIO_OU_DIVISOR: "Sem salário/divisor" };
const ROT = { HORA_EXTRA_50: "HE 50%", HORA_EXTRA_100: "HE 100%", ADICIONAL_NOTURNO: "Adic. noturno", DSR: "DSR", ATRASOS: "Atrasos", INTERVALO_SUPRIMIDO: "Intervalo suprimido" };
const RUB4 = ["HORA_EXTRA_50", "HORA_EXTRA_100", "ADICIONAL_NOTURNO", "DSR"];
const valRub = (l, k) => l.calculo.rubricas.find((r) => r.rubrica === k)?.valorCentavos ?? null;
const origRub = (l, k) => l.comparacao.linhas.find((x) => x.rubrica === k)?.originalCentavos ?? null;
const AVISO = "Valores calculados pelo sistema a partir das marcações do ponto, escalas e contratos; a folha original da contabilidade e as marcações originais permanecem intactas. ESTIMATIVA = critério trabalhista ainda não validado (semana de borda, prorrogação noturna, DSR proporcional). Critério de feriados: orientação operacional da gestão (HE 100% = horas trabalhadas dentro da data civil do feriado nacional, inclusive em jornada iniciada na véspera; demais extras HE 50%), sujeita à validação contratual/coletiva. Nada foi pago, baixado ou contabilizado.";

/** RESUMO para a contabilidade. */
export function gerarPdfResumoContabilidade(conf) {
  const L = conf.linhas; const t = conf.totais;
  const doc = criarDocumento({ titulo: `Conferência salarial — ${mesAno(conf.competencia)} — Resumo para a contabilidade`, subtitulo: `${L.length} colaborador(es) · motor ${conf.geradoPeloMotor ?? "—"} · folha original: ${conf.folhaOriginal ? `${conf.folhaOriginal.empresaNome ?? "importada"} (versão ${conf.folhaOriginal.versao})` : "não importada nesta competência"}` });
  const somaN = (f) => { const xs = L.map(f).filter((x) => x != null); return xs.length ? xs.reduce((a, b) => a + b, 0) : null; };
  const cls = (k) => L.reduce((s, l) => s + (l.calculo.totalPorSituacao?.[k] ?? 0), 0);
  doc.titulo("Totais");
  doc.tabela([{ titulo: "Indicador", larg: 4 }, { titulo: "Valor", larg: 2, alinhar: "d" }, { titulo: "Observação", larg: 8 }], [
    ["Adicionais recalculados pelo sistema", brl(L.some((l) => l.calculo.totalAdicionaisCentavos != null) ? somaN((l) => l.calculo.totalAdicionaisCentavos) : null), "Soma de quem tem valor calculável (HE 50%, HE 100%, adicional noturno e DSR)."],
    ["Folha original (adicionais) — quem tem valor recalculado", brl(t?.originalCentavos ?? null), "Como veio da contabilidade, sem alteração; base da diferença abaixo."],
    ["Folha original (adicionais) — todos os colaboradores", brl(somaN((l) => l.comparacao.totalOriginalCentavos)), "Inclui quem ainda não tem valor recalculado (sem ponto ou sem salário/divisor)."],
    ["Diferença (recalculado − original)", brl(t?.diferencaCentavos ?? null), "Só entre quem tem valor recalculado."],
    ["Conferível", brl(cls("CONFERIVEL")), "Sem critério pendente."],
    ["Estimativa", brl(cls("ESTIMATIVA")), "Depende de critério trabalhista ainda não validado; não encaminhar como definitivo."],
    ["Bloqueado", brl(cls("BLOQUEADO")), "Falta salário, divisor ou ponto."],
    ["Sem valor calculável", String(t?.semValor ?? L.filter((l) => l.calculo.totalAdicionaisCentavos == null).length), "Pendente — não é zero."],
  ]);
  doc.titulo("Por colaborador");
  const linhas = L.map((l) => [l.nome, l.lotacao?.unidadeLotacaoNome ?? "", l.contrato.regime ? `${l.contrato.regime}${l.contrato.regimeInferido ? "*" : ""}` : "n/d", ...RUB4.map((k) => brl(valRub(l, k))), brl(l.calculo.totalAdicionaisCentavos), brl(l.comparacao.totalOriginalCentavos), brl(l.comparacao.diferencaTotalCentavos), SIT[l.situacao] ?? l.situacao]);
  const T = (f) => brl(somaN(f));
  doc.tabela([{ titulo: "Colaborador", larg: 4.2 }, { titulo: "Unidade", larg: 2.6 }, { titulo: "Regime", larg: 1 }, { titulo: "HE 50%", larg: 1.5, alinhar: "d" }, { titulo: "HE 100%", larg: 1.5, alinhar: "d" }, { titulo: "Adic. noturno", larg: 1.5, alinhar: "d" }, { titulo: "DSR", larg: 1.5, alinhar: "d" }, { titulo: "Total recalculado", larg: 1.8, alinhar: "d" }, { titulo: "Folha original", larg: 1.8, alinhar: "d" }, { titulo: "Diferença", larg: 1.6, alinhar: "d" }, { titulo: "Situação", larg: 2 }], linhas,
    { totais: ["TOTAL", "", "", ...RUB4.map((k) => T((l) => valRub(l, k))), T((l) => l.calculo.totalAdicionaisCentavos), T((l) => l.comparacao.totalOriginalCentavos), T((l) => l.comparacao.diferencaTotalCentavos), ""] });
  doc.paragrafo("* Regime inferido das escalas do ponto (o cadastro do contrato não o informa). Vazio (—) = valor desconhecido, não zero.", { tam: 7 });
  const res = conf.resumoResolucao;
  if (res?.criterios?.length) {
    doc.titulo("Critérios a validar com a contabilidade (valor em jogo)");
    doc.tabela([{ titulo: "Critério", larg: 8 }, { titulo: "Quem responde", larg: 2 }, { titulo: "Pessoas", larg: 1, alinhar: "d" }, { titulo: "Valor em jogo", larg: 2, alinhar: "d" }], res.criterios.map((c) => [c.pergunta, { CONTABILIDADE: "Contabilidade", GESTAO: "Gestão", CADASTRO: "Cadastro" }[c.categoria] ?? c.categoria, String(c.pessoas.length), brl(c.valorCentavos)]));
  }
  doc.paragrafo(AVISO, { tam: 7 });
  return doc.finalizar(`Resumo para a contabilidade · competência ${mesAno(conf.competencia)} · documento de conferência, não é folha`);
}

/** RELATÓRIO ANALÍTICO (separado): memória de cálculo por colaborador. */
export function gerarPdfAnalitico(conf) {
  const doc = criarDocumento({ titulo: `Conferência salarial — ${mesAno(conf.competencia)} — Relatório analítico (memória de cálculo)`, subtitulo: `${conf.linhas.length} colaborador(es) · motor ${conf.geradoPeloMotor ?? "—"} · cenário principal: ${conf.cenarios?.[0]?.nome ?? "—"}` });
  doc.paragrafo(AVISO, { tam: 7 });
  for (const l of conf.linhas) {
    doc.titulo(`${l.nome}${l.lotacao?.unidadeLotacaoNome ? ` — ${l.lotacao.unidadeLotacaoNome}` : ""}`, 10);
    doc.paragrafo(`Regime ${l.contrato.regime ?? "pendente"}${l.contrato.regimeInferido ? " (inferido das escalas)" : ""} · salário-base ${brl(l.contrato.salarioBaseCentavos)} · divisor ${l.contrato.divisor ?? "pendente"} · valor da hora ${brl(l.contrato.horaNormalCentavos)} · situação: ${SIT[l.situacao] ?? l.situacao}`, { tam: 7.5 });
    if (l.calculo.totalAdicionaisCentavos == null) { doc.paragrafo(`Sem valor calculável. ${l.diagnostico?.texto ?? (l.calculo.pendencias ?? []).map((p) => p.texto).join(" ")}`, { tam: 7.5 }); continue; }
    doc.tabela([{ titulo: "Rubrica", larg: 3 }, { titulo: "Quantidade", larg: 1.4, alinhar: "d" }, { titulo: "Recalculado", larg: 1.8, alinhar: "d" }, { titulo: "Original", larg: 1.8, alinhar: "d" }, { titulo: "Diferença", larg: 1.8, alinhar: "d" }, { titulo: "Classe", larg: 1.6 }, { titulo: "Motivos", larg: 7 }],
      l.calculo.rubricas.filter((r) => r.natureza === "PROVENTO" || r.quantidadeSeg).map((r) => { const o = origRub(l, r.rubrica); return [ROT[r.rubrica] ?? r.rubrica, hhmm(r.quantidadeSeg), brl(r.valorCentavos), brl(o), brl(r.valorCentavos == null || o == null ? null : r.valorCentavos - o), CLASSE[r.situacao] ?? r.situacao, (r.motivos ?? []).filter((m) => m !== "REGRAS_NAO_HOMOLOGADAS").join(", ") || "—"]; }),
      { totais: ["Total de adicionais", "", brl(l.calculo.totalAdicionaisCentavos), brl(l.comparacao.totalOriginalCentavos), brl(l.comparacao.diferencaTotalCentavos), "", ""] });
    const parcelas = l.calculo.rubricas.flatMap((r) => r.parcelas.map((p) => [ROT[r.rubrica] ?? r.rubrica, String(p.ref ?? ""), hhmm(p.seg), brl(p.valorCentavos), p.descricao ?? ""]));
    if (parcelas.length) doc.tabela([{ titulo: "Rubrica", larg: 2 }, { titulo: "Referência", larg: 1.6 }, { titulo: "Quantidade", larg: 1.2, alinhar: "d" }, { titulo: "Valor", larg: 1.5, alinhar: "d" }, { titulo: "Como foi calculado", larg: 12 }], parcelas, { tam: 6.8 });
    const jornadas = (l.calculo.memoria?.jornadas ?? []).filter((j) => j.dia.startsWith(conf.competencia));
    if (jornadas.length) doc.tabela([{ titulo: "Dia da entrada", larg: 1.6 }, { titulo: "Marcações", larg: 4.5 }, { titulo: "Trabalhado", larg: 1.3, alinhar: "d" }, { titulo: "Intervalo", larg: 1.2, alinhar: "d" }, { titulo: "Noturno (relógio)", larg: 1.5, alinhar: "d" }, { titulo: "Feriado (data civil)", larg: 2.2 }, { titulo: "Sinais", larg: 5 }],
      jornadas.map((j) => [j.dia.split("-").reverse().join("/"), (j.marcacoes ?? []).join("  "), hhmm(j.trabalhadoSeg), hhmm(j.intervaloSeg), hhmm(j.relogioNoturnoSeg), (j.segmentosFeriado ?? []).length ? j.segmentosFeriado.map((x) => `${x.data.split("-").reverse().join("/")} ${hhmm(x.seg)}`).join("; ") : "—", (j.sinais ?? []).join(", ") || "—"]), { tam: 6.8 });
  }
  return doc.finalizar(`Relatório analítico · competência ${mesAno(conf.competencia)} · memória de cálculo do sistema (não é folha)`);
}
