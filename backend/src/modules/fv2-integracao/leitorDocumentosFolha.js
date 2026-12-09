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
  const paginas = await new Promise((resolver, rejeitar) => {
    const w = new Worker(new URL("./leitorPdfWorker.js", import.meta.url), { workerData: Uint8Array.from(bytes) });
    const timer = setTimeout(() => { w.terminate(); rejeitar(recusa("A leitura do PDF demorou demais: tente de novo.")); }, 30_000);
    w.once("message", (m) => { clearTimeout(timer); w.terminate(); m?.ok ? resolver(m.paginas) : rejeitar(recusa("Não foi possível ler o PDF: confirme que é o relatório gerado pelo sistema.")); });
    w.once("error", () => { clearTimeout(timer); rejeitar(recusa("Não foi possível ler o PDF: confirme que é o relatório gerado pelo sistema.")); });
  });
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
