// Centro de Importações 3.0 — IDENTIFICAÇÃO PELO CONTEÚDO (só leitura: nada é guardado nem gravado).
// O operador solta vários arquivos de uma vez; para cada um o servidor descobre fonte, relatório, período, lojas e competências
// conferindo o arquivo contra os contratos JÁ EXISTENTES dos adaptadores (o mesmo motor da prévia). O nome do arquivo só decide
// a ORDEM das tentativas (a mais provável primeiro, para ler o arquivo uma vez só no caso comum); quem decide é o conteúdo.
// Ambíguo (dois contratos aceitam o arquivo) ou não reconhecido → o operador escolhe; nunca se adivinha.
import { FORMATO, detectarFormato } from "./formatos/index.js";
import { ERRO, analisarArquivoCedendo } from "./motor.js";
import { decodificar } from "./leitor.js";

/** Período largo: a identificação não conhece o período; ele é DEDUZIDO das linhas (e do que o próprio documento declara). */
export const PERIODO_AMPLO = Object.freeze({ inicio: "2000-01-01", fim: "2099-12-31" });

/** Erros que significam "não é este contrato" (os demais são problemas de conteúdo de um arquivo que É deste contrato). */
const NAO_E_ESTE = new Set([ERRO.FORMATO_NAO_RECONHECIDO, ERRO.FORMATO_NAO_SUPORTADO]);

// Pistas do NOME (só ordenam as tentativas): [tipoRelatorio, regras que precisam casar].
const PISTAS = Object.freeze([
  ["SWF_SANGRIAS", [/sangria/i]],
  ["SWF_PAGAMENTOS", [/\b03\b|tipo.?de.?pagamento|formas?.?de.?pagamento/i]],
  ["SWF_ANALISE_FATURAMENTO", [/\b45\b|an[aá]lise.?de.?faturamento/i]],
  ["SWF_CANAIS", [/\b76\b|canais|\bsw\b/i]],
  ["IFOOD_CONCILIACAO", [/ifood/i]],
  ["NOVENTA_E_NOVE_FOOD_RELATORIO", [/99\s?food|dados.?da.?loja/i]],
  ["UNICRED_EXTRATO", [/extrato|unicred/i]],
  ["SAIPOS_MOVIMENTOS_CAIXA", [/movimento|financeiro|caixa/i]],
  ["SAIPOS_VENDAS", [/vendas/i]],
]);

const ehZipSemPlanilha = (bytes) => detectarFormato(bytes) === FORMATO.XLSX && !new TextDecoder("latin1").decode(bytes).includes("xl/workbook.xml");

/**
 * Ordem das tentativas: formato compatível; pistas do nome primeiro; ZIP sem planilha só para quem aceita ZIP.
 * @returns {object[]} adaptadores candidatos, na ordem
 */
export function candidatosDoArquivo({ bytes, nome, fontes, permitido = () => true }) {
  const formato = detectarFormato(bytes);
  const zip = ehZipSemPlanilha(bytes);
  const aceita = (f) => (f.formatos ?? [FORMATO.CSV, FORMATO.XLSX]).includes(formato) && (zip ? !!f.aceitaZip : true) && permitido(f);
  const peloNome = PISTAS.filter(([, regras]) => regras.every((r) => r.test(String(nome ?? "")))).map(([t]) => t);
  const pos = (f) => { const i = peloNome.indexOf(f.tipoRelatorio); return i < 0 ? peloNome.length : i; };
  // Sem pista, o contrato MAIS EXIGENTE (mais colunas obrigatórias) é tentado antes: quem aceita um arquivo com mais colunas é o mais específico.
  const exigencia = (f) => Object.keys(f.colunas ?? {}).length;
  return fontes.filter(aceita).sort((a, b) => pos(a) - pos(b) || exigencia(b) - exigencia(a));
}

function resumoDaAnalise(adaptador, analise) {
  const datas = analise.registros.map((r) => r.data).filter(Boolean).sort();
  const periodoDoDocumento = analise.controles?.periodoDoDocumento ?? null;
  const inicio = periodoDoDocumento?.inicio ?? datas[0] ?? null;
  const fim = periodoDoDocumento?.fim ?? datas.at(-1) ?? null;
  const competencias = [...new Set(datas.map((d) => d.slice(0, 7)))].sort();
  return {
    fonte: adaptador.fonte, tipoRelatorio: adaptador.tipoRelatorio, descricao: adaptador.descricao,
    periodoInicio: inicio, periodoFim: fim, periodoDeclaradoNoDocumento: !!periodoDoDocumento,
    competencias, registros: analise.registros.length,
    lojas: analise.estabelecimentos ?? [],
    errosDeConteudo: analise.erros.filter((e) => e.codigo !== ERRO.PERIODO_INCORRETO).slice(0, 5).map((e) => e.mensagem),
  };
}

/**
 * Identifica UM arquivo. Lê o arquivo uma vez por tentativa e para na primeira que o conteúdo confirma (no caso comum, uma
 * leitura só). Sem nenhum contrato que confira, devolve NAO_RECONHECIDO com os motivos; nunca adivinha.
 * @param {{bytes:Uint8Array, nome?:string, fontes:object[], permitido?:(adaptador)=>boolean, contexto?:object, estabelecimentosDaUnidade?:(fonte)=>string[]|null}} p
 * @returns {Promise<{situacao:"IDENTIFICADO"|"AMBIGUO"|"NAO_RECONHECIDO", formato:string, identificado:object|null, alternativas:object[], motivos:string[]}>}
 */
export async function identificarArquivo({ bytes, nome = "", fontes, permitido, contexto = {}, estabelecimentosDaUnidade = () => null }) {
  const formato = detectarFormato(bytes);
  if (!bytes?.byteLength || !decodificar(bytes.subarray(0, 4096)).trim()) return { situacao: "NAO_RECONHECIDO", formato, identificado: null, alternativas: [], motivos: ["Arquivo vazio."] };
  if (formato === FORMATO.DESCONHECIDO) {
    return { situacao: "NAO_RECONHECIDO", formato, identificado: null, alternativas: [], motivos: ["Formato não aceito (aceitos: planilha .xlsx, .csv, PDF digital, OFX e o .zip da 99Food). Planilha .xls antiga: salve como .xlsx."] };
  }
  const candidatos = candidatosDoArquivo({ bytes, nome, fontes, permitido });
  const reconhecidos = [];
  const motivos = [];
  for (const adaptador of candidatos) {
    const analise = await analisarArquivoCedendo({ bytes, adaptador, periodo: PERIODO_AMPLO, estabelecimentosDaUnidade: estabelecimentosDaUnidade(adaptador), contexto });
    const naoE = analise.erros.some((e) => NAO_E_ESTE.has(e.codigo)) || (!analise.registros.length && analise.erros.some((e) => e.codigo === ERRO.ARQUIVO_VAZIO));
    if (naoE) { motivos.push(`${adaptador.descricao}: ${analise.erros[0]?.mensagem ?? "não confere"}`); continue; }
    reconhecidos.push(resumoDaAnalise(adaptador, analise));
    break; // o primeiro que o conteúdo confirma (ordem: pista do nome, depois o contrato mais exigente) — não lê o arquivo de novo
  }
  if (!reconhecidos.length) return { situacao: "NAO_RECONHECIDO", formato, identificado: null, alternativas: [], motivos: motivos.length ? motivos.slice(0, 4) : ["Nenhum relatório aceito por esta unidade tem esse formato."] };
  if (reconhecidos.length > 1) return { situacao: "AMBIGUO", formato, identificado: null, alternativas: reconhecidos, motivos: ["Mais de um relatório confere com este arquivo: escolha qual é."] };
  return { situacao: "IDENTIFICADO", formato, identificado: reconhecidos[0], alternativas: [], motivos: [] };
}
