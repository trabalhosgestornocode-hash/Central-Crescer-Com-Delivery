// Leitura dos ARQUIVOS de folha (camada de integração): PDF → itens de texto com posição; Excel/CSV/colado → matriz por aba.
// O núcleo recebe só a estrutura e os bytes (para o cofre e o SHA-256); nenhuma regra de folha mora aqui.
import XLSX from "xlsx";
import { CODIGO, ErroFinanceiro, importacaoFolha } from "../financeiro-v2/index.js";

const recusa = (mensagem, campo = "arquivoBase64") => new ErroFinanceiro(CODIGO.ENTRADA_INVALIDA, mensagem, { campo });
const comeca = (bytes, assinatura) => assinatura.every((b, i) => bytes[i] === b);

/**
 * PDF → [[{ x, y, t }]] por página (preserva colunas: posição x/y de cada trecho de texto).
 * 09/12/2026: usa pdfjs-dist (build "legacy", compatível com o Node de produção, hoje 26). O leitor anterior (pdf-parse → pdf.js 1.10, de 2017)
 * falha no Node 26 ("Illegal character" / "bad XRef entry"), mesmo na primeira leitura. Itens só de espaço são descartados; o parser da folha
 * já ignora vazios e faz trim, e o resultado dele foi conferido idêntico ao do leitor antigo com o PDF real (14 colaboradores, mesmos totais).
 */
export async function paginasDoPdf(bytes) {
  if (!comeca(bytes, [0x25, 0x50, 0x44, 0x46])) throw recusa("O arquivo enviado não é um PDF.");
  let doc;
  const paginas = [];
  try {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    doc = await pdfjs.getDocument({ data: Uint8Array.from(bytes), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
    for (let n = 1; n <= Math.min(doc.numPages, 60); n++) {
      const tc = await (await doc.getPage(n)).getTextContent();
      paginas.push(tc.items.filter((i) => typeof i.str === "string" && i.str.trim() !== "").map((i) => ({ x: i.transform[4], y: i.transform[5], t: i.str })));
    }
  } catch (e) {
    console.error(JSON.stringify({ evento: "fv2.leitor_pdf_falhou", motivo: `${String(e?.name ?? "Erro")}: ${String(e?.message ?? "").replace(/[^\w .:/-]/g, "").slice(0, 120)}` }));
    throw recusa("Não foi possível ler o PDF: confirme que é o relatório gerado pelo sistema.");
  } finally { await doc?.destroy?.().catch(() => {}); }
  if (!paginas.length || paginas.every((p) => !p.length)) throw recusa("PDF sem texto (digitalizado como imagem?): a folha precisa ser o relatório gerado pelo sistema.");
  return paginas;
}

/** Excel (xlsx) ou CSV/texto → [{ nome, linhas }]. Fórmulas não são executadas; só os valores gravados no arquivo. */
export function abasDaPlanilha(bytes, nomeArquivo = "") {
  if (comeca(bytes, [0x50, 0x4b])) {
    const w = XLSX.read(Buffer.from(bytes), { type: "buffer", cellFormula: false, cellHTML: false, cellDates: false, sheetRows: 2000 });
    return w.SheetNames.slice(0, 20).map((nome) => ({ nome, linhas: XLSX.utils.sheet_to_json(w.Sheets[nome], { header: 1, raw: true, defval: null }) }));
  }
  const texto = Buffer.from(bytes).toString("utf8");
  if (/[\u0000-\u0008]/.test(texto)) throw recusa("Formato não reconhecido: envie Excel (.xlsx), CSV ou cole a tabela.");
  return [{ nome: nomeArquivo || "Tabela colada", linhas: importacaoFolha.matrizDeTexto(texto) }];
}
