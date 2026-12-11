// 04/12/2026 — Extrato bancário × pagamentos JÁ registrados (manuais, MOVA, baixas). Uma linha do extrato que corresponde a uma
// saída/entrada que já existe na conta NÃO vira outra movimentação: vira vínculo (conciliação) com a existente.
// Regras (determinísticas, sem IA):
//   • identificador forte (documento/EndToEndId do extrato igual ao do pagamento) e único  → COMPROVADA;
//   • mesmo sentido, mesmo valor, data na janela E favorecido igual (nome) e único          → COMPROVADA;
//   • mesmo sentido, mesmo valor, data na janela, sem favorecido que confirme, e único      → PROVAVEL (confirmação humana + comprovante);
//   • mais de um candidato possível                                                        → AMBIGUA (nunca vinculada sozinha);
//   • vários pagamentos do MESMO favorecido na janela cuja soma = valor da linha            → AGRUPADA (confirmação humana);
//   • favorecido igual, valor diferente                                                    → DIVERGENTE;
//   • nada                                                                                 → NOVA (movimentação nova, como antes).
// Valor e data sozinhos nunca comprovam identidade.

export const CLASSE_EXTRATO = Object.freeze({
  COMPROVADA: "COMPROVADA", PROVAVEL: "PROVAVEL", AMBIGUA: "AMBIGUA", AGRUPADA: "AGRUPADA", DIVERGENTE: "DIVERGENTE", NOVA: "NOVA",
});
export const ROTULO_CLASSE_EXTRATO = Object.freeze({
  COMPROVADA: "Correspondência comprovada", PROVAVEL: "Correspondência provável", AMBIGUA: "Correspondência ambígua",
  AGRUPADA: "Pagamento agrupado provável", DIVERGENTE: "Divergência", NOVA: "Movimentação nova",
});
/** Classes que BLOQUEIAM criar movimentação nova a partir da linha (existe pagamento que pode ser o mesmo dinheiro). */
export const CLASSES_COM_PAGAMENTO = Object.freeze([CLASSE_EXTRATO.COMPROVADA, CLASSE_EXTRATO.PROVAVEL, CLASSE_EXTRATO.AMBIGUA, CLASSE_EXTRATO.AGRUPADA, CLASSE_EXTRATO.DIVERGENTE]);

const PALAVRAS_VAZIAS = new Set(["ltda", "me", "epp", "eireli", "sa", "s", "a", "de", "da", "do", "das", "dos", "e", "pix", "pgto", "pagamento", "cred", "credito", "debito",
  "doc", "ted", "tev", "transf", "transferencia", "recebimento", "boleto", "titulo", "conta", "comercio", "servicos", "servico", "industria", "brasil", "cia", "com", "para"]);
const normalizar = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
/** Palavras que identificam um favorecido (4+ letras, sem termos genéricos de banco/sociedade). */
export function palavrasDoNome(texto) {
  return [...new Set(normalizar(texto).split(/[^a-z0-9]+/).filter((p) => p.length >= 4 && !PALAVRAS_VAZIAS.has(p) && !/^\d+$/.test(p)))];
}
/** "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / MATEUS SUPERMERCADOS S A )" → { documento: "PGTO PIX", favorecido: "MATEUS SUPERMERCADOS S A" }. */
export function partesDoHistorico(historico) {
  const t = String(historico ?? "");
  const m = /Doc\.:\s*([^/)]*?)\s*\/\s*([^)]*)\)/i.exec(t);
  const documento = m ? m[1].trim() : (/Doc\.:\s*([^\s)/]+)/i.exec(t)?.[1] ?? null);
  const favorecido = m ? m[2].trim() : null;
  const e2e = /\b(E\d{8}\d{12}[A-Za-z0-9]{11})\b/.exec(t)?.[1] ?? null; // EndToEndId Pix (32 caracteres)
  return { documento: documento || null, favorecido: favorecido || null, endToEndId: e2e };
}
const diasEntre = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
/** Nomes e sobrenomes muito comuns: sozinhos não identificam ninguém ("Santos" casaria metade dos Pix). Contam só junto de outra palavra. */
const COMUNS = new Set(["silva", "santos", "souza", "sousa", "oliveira", "lima", "pereira", "ferreira", "costa", "rodrigues", "almeida", "alves", "gomes",
  "ribeiro", "carvalho", "nascimento", "araujo", "martins", "barbosa", "rocha", "dias", "melo", "cardoso", "maria", "jose", "joao", "francisco", "antonio",
  "ana", "paulo", "carlos", "pagamento", "fornecimento", "funcionarios", "semana", "periodo", "proprio", "entregador", "mercadorias", "bebidas"]);
/** Exportado (06/12) para o motor de sugestões reaproveitar a MESMA regra de nome (sem segundo critério). */
export const casaNome = (palavrasLinha, c) => {
  if (!palavrasLinha.length) return false;
  const comuns = palavrasDoNome([c.descricao, ...(c.nomes ?? [])].join(" ")).filter((p) => palavrasLinha.includes(p));
  return comuns.some((p) => !COMUNS.has(p)) || comuns.length >= 2;
};
export const documentoForte = (d) => d && d.replace(/\D/g, "").length >= 6; // "PGTO PIX" não é identificador; número de documento/autenticação é

/**
 * @param {{data:string, sentido:"ENTRADA"|"SAIDA", valorCentavos:number, historico:string}} linha  (valor sempre positivo)
 * @param {Array<{id:string, dataEfetiva:string, sentido:string, valorCentavos:number, descricao?:string, nomes?:string[], documentos?:string[]}>} candidatos
 *   movimentações VÁLIDAS da MESMA conta, ainda não conciliadas com outra linha de extrato
 * @param {{antesDias?:number, depoisDias?:number}} [janela] o banco pode lançar dias depois do registro (fim de semana, compensação)
 */
export function classificarLinhaDoExtrato(linha, candidatos, { antesDias = 5, depoisDias = 2 } = {}) {
  const partes = partesDoHistorico(linha.historico);
  const palavras = palavrasDoNome(partes.favorecido ?? linha.historico);
  const naJanela = candidatos.filter((c) => c.sentido === linha.sentido && (() => { const d = diasEntre(c.dataEfetiva, linha.data); return d >= -depoisDias && d <= antesDias; })());
  const ids = [partes.endToEndId, documentoForte(partes.documento) ? partes.documento : null].filter(Boolean).map(normalizar);
  if (ids.length) {
    const porId = naJanela.filter((c) => (c.documentos ?? []).map(normalizar).some((d) => ids.includes(d)));
    if (porId.length === 1 && porId[0].valorCentavos === linha.valorCentavos) return resultado(CLASSE_EXTRATO.COMPROVADA, porId, ["IDENTIFICADOR"], partes);
    if (porId.length > 1) return resultado(CLASSE_EXTRATO.AMBIGUA, porId, ["IDENTIFICADOR_REPETIDO"], partes);
  }
  const mesmoValor = naJanela.filter((c) => c.valorCentavos === linha.valorCentavos);
  const comNome = mesmoValor.filter((c) => casaNome(palavras, c));
  if (comNome.length === 1) return resultado(CLASSE_EXTRATO.COMPROVADA, comNome, ["VALOR", "DATA_NA_JANELA", "FAVORECIDO"], partes);
  if (comNome.length > 1) return resultado(CLASSE_EXTRATO.AMBIGUA, comNome, ["VALOR", "FAVORECIDO", "VARIOS_CANDIDATOS"], partes);
  if (mesmoValor.length === 1) return resultado(CLASSE_EXTRATO.PROVAVEL, mesmoValor, mesmoValor[0].dataEfetiva === linha.data ? ["VALOR", "MESMA_DATA"] : ["VALOR", "DATA_NA_JANELA"], partes);
  if (mesmoValor.length > 1) return resultado(CLASSE_EXTRATO.AMBIGUA, mesmoValor, ["VALOR", "VARIOS_CANDIDATOS"], partes);
  // Agrupado: pagamentos do MESMO favorecido na janela que somam o valor da linha (até 6 itens; busca exata).
  const doFavorecido = naJanela.filter((c) => casaNome(palavras, c) && c.valorCentavos < linha.valorCentavos).slice(0, 12);
  const grupo = subconjuntoComSoma(doFavorecido, linha.valorCentavos, 6);
  if (grupo) return resultado(CLASSE_EXTRATO.AGRUPADA, grupo, ["FAVORECIDO", "SOMA_IGUAL"], partes);
  const divergente = naJanela.filter((c) => casaNome(palavras, c));
  if (divergente.length) return resultado(CLASSE_EXTRATO.DIVERGENTE, divergente, ["FAVORECIDO", "VALOR_DIFERENTE"], partes);
  return resultado(CLASSE_EXTRATO.NOVA, [], [], partes);
}

function resultado(classe, lista, evidencias, partes) {
  return { classe, movimentacaoIds: lista.map((c) => c.id), evidencias, favorecido: partes.favorecido, documento: partes.documento, endToEndId: partes.endToEndId };
}
function subconjuntoComSoma(itens, alvo, max) {
  const n = itens.length;
  let achado = null;
  const ir = (i, soma, escolhidos) => {
    if (achado) return;
    if (soma === alvo && escolhidos.length >= 2) { achado = [...escolhidos]; return; }
    if (i >= n || soma > alvo || escolhidos.length >= max) return;
    escolhidos.push(itens[i]); ir(i + 1, soma + itens[i].valorCentavos, escolhidos); escolhidos.pop();
    ir(i + 1, soma, escolhidos);
  };
  ir(0, 0, []);
  return achado;
}

/**
 * Classifica TODAS as linhas de um extrato; um pagamento disputado por mais de uma linha (comprovada/provável) rebaixa as
 * duas para AMBIGUA — nunca a "primeira que chegar" leva o pagamento.
 */
export function classificarExtrato(linhas, candidatos, janela) {
  const res = linhas.map((l) => ({ linha: l, ...classificarLinhaDoExtrato(l, candidatos, janela) }));
  const usos = new Map();
  for (const r of res) if ([CLASSE_EXTRATO.COMPROVADA, CLASSE_EXTRATO.PROVAVEL, CLASSE_EXTRATO.AGRUPADA].includes(r.classe)) for (const id of r.movimentacaoIds) usos.set(id, (usos.get(id) ?? 0) + 1);
  for (const r of res) if (r.movimentacaoIds.some((id) => (usos.get(id) ?? 0) > 1) && r.classe !== CLASSE_EXTRATO.AMBIGUA) { r.classe = CLASSE_EXTRATO.AMBIGUA; r.evidencias = [...r.evidencias, "PAGAMENTO_DISPUTADO"]; }
  return res;
}
