// Leitura dos ARQUIVOS de folha (camada de integração): PDF → itens de texto com posição; Excel/CSV/colado → matriz por aba.
// O núcleo recebe só a estrutura e os bytes (para o cofre e o SHA-256); nenhuma regra de folha mora aqui.
import XLSX from "xlsx";
import { CODIGO, ErroFinanceiro, importacaoFolha } from "../financeiro-v2/index.js";

const recusa = (mensagem, campo = "arquivoBase64") => new ErroFinanceiro(CODIGO.ENTRADA_INVALIDA, mensagem, { campo });
const comeca = (bytes, assinatura) => assinatura.every((b, i) => bytes[i] === b);

/** PDF → [[{ x, y, t }]] por página (mesma técnica do leitor de bonificação: preserva colunas). */
export async function paginasDoPdf(bytes) {
  if (!comeca(bytes, [0x25, 0x50, 0x44, 0x46])) throw recusa("O arquivo enviado não é um PDF.");
  const { default: pdfParse } = await import("pdf-parse/lib/pdf-parse.js");
  const paginas = [];
  await pdfParse(Buffer.from(bytes), { max: 60, pagerender: async (pg) => { const tc = await pg.getTextContent(); paginas.push(tc.items.map((i) => ({ x: i.transform[4], y: i.transform[5], t: i.str }))); return ""; } });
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
