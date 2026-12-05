// Detecção de formato pelo CONTEÚDO (nunca pela extensão do nome) e conversão para tabelas de texto que o motor lê.
//   csv  → texto tabular; xlsx → uma tabela por aba; pdf/ofx → tabela montada pelo adaptador da fonte (layout próprio).
// Anomalias de planilha (fórmula sem resultado guardado, célula de erro) ficam visíveis na célula e numa lista de avisos —
// nunca viram valor válido em silêncio.
import { decodificar, lerTabela } from "../leitor.js";
import { lerOfx } from "./ofx.js";
import { lerPdf } from "./pdf.js";
import { lerXlsx, xlsxDentroDoZip } from "./xlsx.js";
import { CODIGO, falhar } from "../../dominio/erros.js";

/**
 * Maior aba que o processo importa com folga (backend de 512 MB; homologado com 40 mil linhas). O relatório mensal de uma loja
 * grande tem cerca de 25 mil. Acima disso a recusa acontece durante a leitura, antes de qualquer gravação.
 */
export const LIMITE_DE_LINHAS_POR_ABA = 40_000;
function exigirTamanho(indice) {
  if (indice <= LIMITE_DE_LINHAS_POR_ABA) return null; // índice 0 = cabeçalho
  return falhar(CODIGO.IMPORTACAO_INVALIDA, `O arquivo passa de ${LIMITE_DE_LINHAS_POR_ABA.toLocaleString("pt-BR")} linhas, o máximo que dá para processar com segurança. Nada foi gravado: gere o relatório por loja ou em períodos menores (por exemplo, por quinzena).`, { motivo: "ARQUIVO_GRANDE_DEMAIS" });
}

export const FORMATO = Object.freeze({ CSV: "csv", XLSX: "xlsx", PDF: "pdf", OFX: "ofx", DESCONHECIDO: "desconhecido" });
export const MARCA_FORMULA_SEM_VALOR = "#FORMULA_SEM_VALOR";

export function detectarFormato(bytes) {
  const b = bytes.subarray(0, 8);
  if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) return FORMATO.XLSX;
  if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) return FORMATO.DESCONHECIDO; // .xls binário antigo: não suportado
  const inicio = new TextDecoder("latin1").decode(bytes.subarray(0, 1024)).replace(/^﻿/, "").trimStart();
  if (inicio.startsWith("%PDF-")) return FORMATO.PDF;
  if (/^OFXHEADER|^<\?xml[\s\S]*<\?OFX|^<OFX>/i.test(inicio)) return FORMATO.OFX;
  if (bytes.subarray(0, 4096).includes(0)) return FORMATO.DESCONHECIDO; // binário que não é nenhum dos acima
  return FORMATO.CSV;
}

/** Célula XLSX → texto para o motor (datas no formato aaaa-mm-dd hh:mm:ss; números em decimal com ponto). */
function textoDaCelula(c) {
  if (!c) return "";
  if (c.tipo === "formula_sem_valor") return MARCA_FORMULA_SEM_VALOR;
  if (c.tipo === "erro") return `#ERRO:${c.texto}`;
  return c.texto;
}

/**
 * @returns {{formato:string, tabelas:Array<{nome:string, linhas:string[][]}>, avisos:Array<{codigo:string, mensagem:string}>, documento?:object}}
 */
export function paraTabelas(bytes, formato, adaptador, periodo) {
  const preparado = (r) => (adaptador?.prepararTabela ? { ...r, tabelas: r.tabelas.map((t) => ({ ...t, linhas: adaptador.prepararTabela(t.linhas) })) } : r);
  if (formato === FORMATO.CSV) {
    const linhas = lerTabela(decodificar(bytes)).linhas;
    // Mesmo limite do XLSX: o CSV também é recusado antes de qualquer gravação, com o motivo (nunca truncado em silêncio).
    exigirTamanho(linhas.length - 1);
    return preparado({ formato, tabelas: [{ nome: "csv", linhas }], avisos: [] });
  }
  if (formato === FORMATO.XLSX) {
    const avisos = [];
    // Cada linha vira texto assim que é lida: as células intermediárias não se acumulam (importação grande).
    const wb = lerXlsx(adaptador?.aceitaZip ? xlsxDentroDoZip(bytes) : bytes, {
      antesDeLer: (_nome, total) => exigirTamanho(total - 1), // total inclui o cabeçalho
      converterLinha: (l, i, nome) => exigirTamanho(i) ?? l.map((c, j) => {
        if (c?.tipo === "formula_sem_valor") avisos.push({ codigo: "FORMULA_SEM_VALOR", mensagem: `Aba "${nome}", linha ${i + 1}, coluna ${j + 1}: fórmula sem resultado armazenado.` });
        if (c?.tipo === "erro") avisos.push({ codigo: "CELULA_COM_ERRO", mensagem: `Aba "${nome}", linha ${i + 1}, coluna ${j + 1}: célula com erro (${c.texto}).` });
        return textoDaCelula(c);
      }),
    });
    return preparado({ formato, tabelas: wb.abas.map((aba) => ({ nome: aba.nome, linhas: aba.linhas })), avisos });
  }
  if (formato === FORMATO.PDF) {
    const documento = lerPdf(bytes);
    const montado = documento.digitalizado || !adaptador.tabelaDoPdf ? { linhas: [], avisos: [] } : adaptador.tabelaDoPdf(documento, periodo);
    return { formato, tabelas: [{ nome: "pdf", linhas: montado.linhas }], avisos: montado.avisos, documento, periodoDoDocumento: montado.periodoDoDocumento ?? null };
  }
  if (formato === FORMATO.OFX) {
    const ofx = lerOfx(decodificar(bytes));
    const montado = adaptador.tabelaDoOfx ? adaptador.tabelaDoOfx(ofx, periodo) : { linhas: [], avisos: [] };
    return { formato, tabelas: [{ nome: "ofx", linhas: montado.linhas }], avisos: montado.avisos, documento: { inicio: ofx.inicio, fim: ofx.fim } };
  }
  return { formato, tabelas: [], avisos: [] };
}
