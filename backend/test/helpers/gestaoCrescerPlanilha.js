// Planilha SINTÉTICA no formato do "Relatório Detalhado" da Crescer (blocos em A–D, quadro do mês em G–J, despesas
// estimadas abaixo). Nomes, CNPJs e valores são FICTÍCIOS — nenhum dado real entra em testes ou commits.
import XLSX from "xlsx";

const serial = (iso) => (Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86400000;
const d = (iso) => ({ t: "n", v: serial(iso), z: "dd/mm/yyyy" });

/**
 * Variações para testar a reimportação:
 *   cabecalho1   texto do cabeçalho do contrato 1 (padrão: o original)
 *   clienteNorte nome do cliente do contrato 1 no quadro mensal
 *   valorAlfa3 / vencAlfa3  valor e vencimento da parcela 3/3 da ALFA
 *   semContrato1 retira o bloco do contrato 1 (usado com renovacao: contrato substituído por outro parecido)
 *   renovacao    acrescenta um 2º contrato do MESMO cliente com as MESMAS empresas (renovação), datas e valores diferentes
 */
export function planilhaSintetica({ quadroDivergente = true, cabecalho1 = "LOJAS EXEMPLO NORTE - SR TESTE - Contrato 2 lojas: R$18.000,00", clienteNorte = "CLIENTE NORTE", valorAlfa3 = 3000, vencAlfa3 = "2026-12-10", renovacao = false, semContrato1 = false } = {}) {
  const ws = {};
  const put = (ref, cel) => { ws[ref] = typeof cel === "object" && cel !== null && "t" in cel ? cel : typeof cel === "number" ? { t: "n", v: cel } : { t: "s", v: String(cel) }; };
  const soma = (ref, faixa, v) => { ws[ref] = { t: "n", v, f: `SUM(${faixa})` }; };

  put("G1", d("2026-12-01"));
  put("G2", "DATA"); put("H2", "CLIENTE"); put("I2", "RAZÃO SOCIAL/ CNPJ"); put("J2", "VALOR");

  // Contrato 1 (sem data no cabeçalho), duas empresas, 3 parcelas cada.
  put("A3", cabecalho1);
  put("A4", "ALFA ALIMENTOS LTDA/ CNPJ: 11.222.333/0001-81");
  put("A5", "PARCELA 1/3"); put("B5", d("2026-10-10")); put("C5", 3000); put("D5", "PG PIX 12/10/26");
  put("A6", "PARCELA 2/3"); put("B6", d("2026-11-10")); put("C6", 3000); put("D6", "ATRASADO");
  put("A7", "PARCELA 3/3"); put("B7", d(vencAlfa3)); put("C7", valorAlfa3);
  soma("C8", "C5:C7", 6000 + valorAlfa3);
  put("A9", "BETA COMERCIO LTDA - FILIAL / 11.222.333/0002-62");
  put("A10", "PARCELA 1/3"); put("B10", "Entrada 15/10/2026"); put("C10", 3000); put("D10", " PAGO 20/10/2026");
  put("A11", "PARCELA 2/3"); put("B11", d("2026-11-15")); put("C11", 3000); put("D11", "PAGO EM 17/11");
  put("A12", "PARCELA 3/3"); put("B12", d("2026-12-15")); put("C12", 3000); put("D12", "BOLETO ENVIADO");
  soma("C13", "C10:C12", 9000);

  // Contrato 2 (com data), empresa sem CNPJ, soma ≠ contratado, subtotal da planilha errado de propósito.
  put("A15", "05/05/2026 - Fulano de Teste (Cidade Fictícia) - Contrato 1 Loja: R$ 10.000,00");
  put("A16", "GAMA LANCHES EIRELI -EPP");
  put("A17", "PARCELA 1/2"); put("B17", d("2026-11-20")); put("C17", 5000.5); put("D17", "BOLETO PAGO");
  put("A18", "PARCELA 2/2"); put("B18", d("2026-12-20")); put("C18", 5000); put("D18", "BOLETO ENVIADO");
  soma("C19", "C17:C18", 10000);

  // Quadro de dezembro: Alfa confere; Beta com valor divergente (ou certo); Gama confere; uma linha sem cronograma.
  put("G3", d("2026-12-10")); put("H3", clienteNorte); put("I3", "ALFA ALIMENTOS LTDA/ CNPJ: 11.222.333/0001-81"); put("J3", 3000);
  put("G4", d("2026-12-15")); put("H4", clienteNorte); put("I4", "BETA COMERCIO LTDA - FILIAL / 11.222.333/0002-62"); put("J4", quadroDivergente ? 3100 : 3000);
  put("G5", d("2026-12-20")); put("H5", "FULANO"); put("I5", "GAMA LANCHES EIRELI -EPP"); put("J5", 5000);
  if (quadroDivergente) { put("G6", d("2026-12-22")); put("H6", "DESCONHECIDO"); put("I6", "OMEGA LTDA - 99.888.777/0001-66"); put("J6", 700); }
  soma("J8", "J3:J7", quadroDivergente ? 11800 : 11000);

  put("G10", "DESPESAS ESTIMADAS");
  put("I11", "PROLABORE TESTE"); put("J11", 1500.25);
  put("I12", "CONTADOR"); put("J12", 400);
  put("I13", "SIMPLES"); put("J13", 999.99);
  soma("J15", "J11:J14", 2900.24);

  if (renovacao) {
    put("A21", "01/12/2026 - RENOVAÇÃO LOJAS EXEMPLO NORTE - Contrato 2 lojas: R$24.000,00");
    put("A22", "ALFA ALIMENTOS LTDA/ CNPJ: 11.222.333/0001-81");
    put("A23", "PARCELA 1/2"); put("B23", d("2027-01-10")); put("C23", 6000);
    put("A24", "PARCELA 2/2"); put("B24", d("2027-02-10")); put("C24", 6000);
    soma("C25", "C23:C24", 12000);
    put("A26", "BETA COMERCIO LTDA - FILIAL / 11.222.333/0002-62");
    put("A27", "PARCELA 1/2"); put("B27", d("2027-01-15")); put("C27", 6000);
    put("A28", "PARCELA 2/2"); put("B28", d("2027-02-15")); put("C28", 6000);
    soma("C29", "C27:C28", 12000);
  }
  if (semContrato1) for (let r = 3; r <= 13; r++) for (const c of "ABCD") delete ws[`${c}${r}`];
  ws["!ref"] = renovacao ? "A1:J29" : "A1:J19";
  ws["!merges"] = [XLSX.utils.decode_range("A3:D3"), XLSX.utils.decode_range("A4:D4"), XLSX.utils.decode_range("G1:J1")];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Planilha1");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
}
