// Leitura dos ARQUIVOS de folha (camada de integração): PDF → itens de texto com posição; Excel/CSV/colado → matriz por aba.
// O núcleo recebe só a estrutura e os bytes (para o cofre e o SHA-256); nenhuma regra de folha mora aqui.
import { Worker } from "node:worker_threads";
import XLSX from "xlsx";
import { CODIGO, ErroFinanceiro, importacaoFolha } from "../financeiro-v2/index.js";

const recusa = (mensagem, campo = "arquivoBase64") => new ErroFinanceiro(CODIGO.ENTRADA_INVALIDA, mensagem, { campo });
const comeca = (bytes, assinatura) => assinatura.every((b, i) => bytes[i] === b);

/**
 * PDF → [[{ x, y, t }]] por página (mesma técnica do leitor de bonificação: preserva colunas).
 * 09/12/2026: a leitura roda num WORKER descartável (leitorPdfWorker.js). A biblioteca (pdf.js 1.10) falha em produção a partir da
 * segunda leitura no mesmo processo; uma thread nova por leitura evita o estado compartilhado. Tempo-limite de 30 s.
 */
export async function paginasDoPdf(bytes) {
  if (!comeca(bytes, [0x25, 0x50, 0x44, 0x46])) throw recusa("O arquivo enviado não é um PDF.");
  const naoLeu = () => recusa("Não foi possível ler o PDF: confirme que é o relatório gerado pelo sistema.");
  // 1) worker descartável; 2) se o worker NÃO funcionar (ambiente), leitura no processo principal. A causa vai ao log (sem conteúdo do arquivo).
  const doWorker = () => new Promise((resolver, rejeitar) => {
    const w = new Worker(new URL("./leitorPdfWorker.js", import.meta.url), { workerData: Uint8Array.from(bytes) });
    const timer = setTimeout(() => { w.terminate(); rejeitar(new Error("tempo-limite")); }, 30_000);
    w.once("message", (m) => { clearTimeout(timer); w.terminate(); m?.ok ? resolver(m.paginas) : rejeitar(new Error(m?.erro ?? "falha")); });
    w.once("error", (e) => { clearTimeout(timer); rejeitar(e); });
  });
  const doPrincipal = async () => {
    const { default: pdfParse } = await import("pdf-parse/lib/pdf-parse.js");
    const paginas = [];
    await pdfParse(Buffer.from(bytes), { max: 60, pagerender: async (pg) => { const tc = await pg.getTextContent(); paginas.push(tc.items.map((i) => ({ x: i.transform[4], y: i.transform[5], t: i.str }))); return ""; } });
    return paginas;
  };
  const motivo = (e) => `${String(e?.name ?? "Erro")}: ${String(e?.message ?? "").replace(/[^\w .:/-]/g, "").slice(0, 120)}`;
  let paginas;
  try { paginas = await doWorker(); }
  catch (e1) {
    console.error(JSON.stringify({ evento: "fv2.leitor_pdf_worker_falhou", motivo: motivo(e1) }));
    try { paginas = await doPrincipal(); }
    catch (e2) { console.error(JSON.stringify({ evento: "fv2.leitor_pdf_principal_falhou", motivo: motivo(e2) })); throw naoLeu(); }
  }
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
