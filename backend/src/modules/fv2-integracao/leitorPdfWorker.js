// Worker de leitura de PDF (09/12/2026): CADA leitura roda numa thread nova, com o módulo pdf-parse (pdf.js 1.10) recém-carregado.
// Em produção a biblioteca falha (UnknownErrorException) a partir da SEGUNDA leitura no mesmo processo — guarda estado interno.
// Receber: workerData = Uint8Array do PDF. Responder: { ok: true, paginas: [[{x,y,t}]] } ou { ok: false, erro }.
import { parentPort, workerData } from "node:worker_threads";

try {
  const { default: pdfParse } = await import("pdf-parse/lib/pdf-parse.js");
  const paginas = [];
  await pdfParse(Buffer.from(workerData), {
    max: 60,
    pagerender: async (pg) => { const tc = await pg.getTextContent(); paginas.push(tc.items.map((i) => ({ x: i.transform[4], y: i.transform[5], t: i.str }))); return ""; },
  });
  parentPort.postMessage({ ok: true, paginas });
} catch (e) {
  parentPort.postMessage({ ok: false, erro: `${String(e?.name ?? "Erro")}: ${String(e?.message ?? "").replace(/[^\w .:/-]/g, "").slice(0, 120)}` });
}
