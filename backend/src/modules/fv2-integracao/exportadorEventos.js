// FECHAMENTO MENSAL — arquivos do relatório de eventos para a contabilidade (camada de integração: formato de arquivo não é regra
// de negócio). Entrada: o resultado de `montarFechamento` (linhas em centavos/segundos) + o modelo de colunas. Saída: bytes.
//   XLSX — horas como tempo do Excel ([h]:mm, como o modelo North Shopping) e dinheiro como número com 2 casas;
//   CSV  — UTF-8 com BOM (abre direto no Excel), separador do modelo (";" padrão), horas "hh:mm", dinheiro "1234,56";
//   PDF  — tabela simples (A4 paisagem, Helvetica), sem dependência nova; gerado aqui mesmo.
import XLSX from "xlsx";

const HORAS = new Set(["horasNormais", "horasExtras50", "horasExtras70", "horasExtras100", "horasExtrasOutras", "adicionalNoturno", "atrasos"]);
const DINHEIRO = new Set(["salarioContratual", "quebraDeCaixa", "gratificacoes", "bonificacoes", "beneficios", "adiantamentos"]);
const DIAS = new Set(["faltas", "atestados"]);

const hhmm = (seg) => (seg == null ? "" : `${Math.trunc(seg / 3600)}:${String(Math.trunc((seg % 3600) / 60)).padStart(2, "0")}`);
const reaisTexto = (c) => (c == null ? "" : `${c < 0 ? "-" : ""}${Math.trunc(Math.abs(c) / 100)},${String(Math.abs(c) % 100).padStart(2, "0")}`);
const textoDe = (campo, v) => (v == null ? "" : HORAS.has(campo) ? hhmm(v) : DINHEIRO.has(campo) ? reaisTexto(v) : String(v));

export function colunasDoModelo(fechamento, modeloId = null) {
  const m = modeloId ? (fechamento.modelos ?? []).find((x) => x.id === modeloId) : null;
  return m ? m.colunas : fechamento.campos;
}

const tituloDe = (f) => `Relatório de eventos — competência ${f.competencia.slice(5)}/${f.competencia.slice(0, 4)}${f.escopo === "CNPJ" && f.cnpj ? ` — CNPJ ${f.cnpj}` : f.lotacaoNome ? ` — ${f.lotacaoNome}` : ""}`;

export function gerarCsv(f, colunas, separador = ";") {
  // Aspas só quando o campo contém o separador, aspas ou quebra de linha ("1675,00" com ";" continua número para o Excel).
  const esc = (t) => (t.includes(separador) || /["\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t);
  const linhas = [colunas.map((c) => esc(c.rotulo)).join(separador), ...f.linhas.map((l) => colunas.map((c) => esc(textoDe(c.campo, l[c.campo]))).join(separador))];
  return new Uint8Array(Buffer.from(`﻿${linhas.join("\r\n")}\r\n`, "utf8"));
}

export function gerarXlsx(f, colunas) {
  const aoa = [[tituloDe(f)], [], colunas.map((c) => c.rotulo)];
  for (const l of f.linhas) {
    aoa.push(colunas.map((c) => {
      const v = l[c.campo];
      if (v == null) return null;
      if (HORAS.has(c.campo)) return { t: "n", v: v / 86400, z: "[h]:mm" };
      if (DINHEIRO.has(c.campo)) return { t: "n", v: v / 100, z: "#,##0.00" };
      if (DIAS.has(c.campo)) return { t: "n", v };
      return { t: "s", v: String(v) };
    }));
  }
  if (f.pendencias?.length) { aoa.push([], ["Pendências (conferir antes de enviar)"]); for (const p of f.pendencias) aoa.push([p.nome ?? "", p.motivo]); }
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = colunas.map((c) => ({ wch: c.campo === "nome" ? 34 : c.campo === "observacoes" ? 40 : 14 }));
  const wb = XLSX.utils.book_new();
  // Datas fixas nas propriedades: o mesmo conteúdo gera o mesmo arquivo (a mesma impressão digital, a mesma versão no histórico).
  wb.Props = { Title: tituloDe(f), CreatedDate: new Date(`${f.competencia}-01T00:00:00Z`), ModifiedDate: new Date(`${f.competencia}-01T00:00:00Z`) };
  XLSX.utils.book_append_sheet(wb, ws, `Eventos ${f.competencia}`);
  return new Uint8Array(XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true }));
}

// ── PDF mínimo (texto em tabela). WinAnsi: acentos do português mapeados; o resto vira "?" (nunca quebra o arquivo). ──────
const WIN = { "á": 0xe1, "à": 0xe0, "â": 0xe2, "ã": 0xe3, "é": 0xe9, "ê": 0xea, "í": 0xed, "ó": 0xf3, "ô": 0xf4, "õ": 0xf5, "ú": 0xfa, "ü": 0xfc, "ç": 0xe7,
  "Á": 0xc1, "À": 0xc0, "Â": 0xc2, "Ã": 0xc3, "É": 0xc9, "Ê": 0xca, "Í": 0xcd, "Ó": 0xd3, "Ô": 0xd4, "Õ": 0xd5, "Ú": 0xda, "Ü": 0xdc, "Ç": 0xc7, "—": 0x97, "–": 0x96, "º": 0xba, "ª": 0xaa, "•": 0x95 };
export function pdfTexto(t) {
  let s = "";
  for (const ch of String(t)) {
    const c = ch.codePointAt(0);
    if (ch === "(" || ch === ")" || ch === "\\") s += `\\${ch}`;
    else if (c >= 32 && c < 127) s += ch;
    else if (WIN[ch]) s += `\\${WIN[ch].toString(8)}`;
    else s += "?";
  }
  return s;
}
/** Largura aproximada (Helvetica ~0,5 em por caractere) para cortar o texto na coluna. */
export const caber = (t, larguraPt, tam) => { const max = Math.max(1, Math.floor(larguraPt / (tam * 0.5))); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };

export function gerarPdf(f, colunas) {
  const W = 842; const H = 595; const M = 28; const tam = 7; const lh = 11;
  const pesos = colunas.map((c) => (c.campo === "nome" ? 3 : c.campo === "observacoes" ? 3 : c.campo === "cargo" ? 2 : 1));
  const total = pesos.reduce((s, p) => s + p, 0);
  const larg = pesos.map((p) => ((W - 2 * M) * p) / total);
  const linhas = f.linhas.map((l) => colunas.map((c) => textoDe(c.campo, l[c.campo])));
  const porPagina = Math.floor((H - 2 * M - 40) / lh);
  const paginas = [];
  for (let i = 0; i < Math.max(1, linhas.length); i += porPagina) paginas.push(linhas.slice(i, i + porPagina));
  const conteudos = paginas.map((pg, ip) => {
    const ops = [];
    const txt = (x, y, t, tamanho = tam, negrito = false) => ops.push(`BT /${negrito ? "F2" : "F1"} ${tamanho} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${pdfTexto(t)}) Tj ET`);
    txt(M, H - M, tituloDe(f), 11, true);
    txt(M, H - M - 14, `Página ${ip + 1} de ${paginas.length} · ${f.linhas.length} colaborador(es) · gerado pelo Financeiro (conferir antes de enviar)`, 7);
    let y = H - M - 34; let x = M;
    colunas.forEach((c, k) => { txt(x + 2, y, caber(c.rotulo, larg[k] - 4, tam), tam, true); x += larg[k]; });
    ops.push(`${M} ${(y - 3).toFixed(2)} m ${W - M} ${(y - 3).toFixed(2)} l S`);
    for (const r of pg) { y -= lh; x = M; r.forEach((t, k) => { txt(x + 2, y, caber(t, larg[k] - 4, tam), tam); x += larg[k]; }); }
    if (ip === paginas.length - 1 && f.pendencias?.length) { y -= lh * 2; txt(M, y, `Pendências: ${f.pendencias.length} (empresa não confirmada, sem ponto, sem matrícula) — ver o sistema.`, 7, true); }
    return ops.join("\n");
  });
  const objs = [];
  const add = (s) => { objs.push(s); return objs.length; };
  const catalogo = add(null); const raiz = add(null);
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const kids = [];
  for (const c of conteudos) {
    const corpo = Buffer.from(c, "latin1");
    const cs = add(`<< /Length ${corpo.length} >>\nstream\n${c}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${raiz} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${cs} 0 R >>`));
  }
  objs[raiz - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  objs[catalogo - 1] = `<< /Type /Catalog /Pages ${raiz} 0 R >>`;
  let saida = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const pos = [];
  objs.forEach((o, i) => { pos.push(Buffer.byteLength(saida, "latin1")); saida += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(saida, "latin1");
  saida += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root ${catalogo} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(saida, "latin1"));
}

export function gerarArquivoDoFechamento(f, { formato, modeloId = null, separadorCsv = null }) {
  const colunas = colunasDoModelo(f, modeloId);
  const modelo = modeloId ? (f.modelos ?? []).find((x) => x.id === modeloId) : null;
  const base = `eventos-${f.competencia}${f.escopo === "CNPJ" && f.cnpj ? `-cnpj-${f.cnpj}` : f.lotacao ? "-unidade" : ""}`;
  if (formato === "CSV") return { bytes: gerarCsv(f, colunas, separadorCsv ?? modelo?.separadorCsv ?? ";"), nome: `${base}.csv`, tipoMime: "text/csv" };
  if (formato === "PDF") return { bytes: gerarPdf(f, colunas), nome: `${base}.pdf`, tipoMime: "application/pdf" };
  return { bytes: gerarXlsx(f, colunas), nome: `${base}.xlsx`, tipoMime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
}
