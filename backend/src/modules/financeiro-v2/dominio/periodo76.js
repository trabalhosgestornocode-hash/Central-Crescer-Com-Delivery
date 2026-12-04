// Financeiro 3.0 — SUGESTÃO de período do relatório 76 do SWF (o arquivo não imprime o período).
//
// Regras (03/12/2026):
//   · a correspondência de totais NÃO é prova: é só o ponto de partida. Nada é aplicado com o período sugerido sem confirmação;
//   · candidata = janela de dias CONSECUTIVOS, toda coberta pela análise de faturamento (45), cuja soma é igual ao total do 76;
//   · mais de uma janela, ou nenhuma → sem sugestão (pede confirmação, listando o que foi encontrado);
//   · janela única → conferida por evidências INDEPENDENTES quando existirem: o canal iFood do 76 × relatório oficial do iFood
//     e o canal 99Food × relatório oficial da 99Food nos mesmos dias; uma evidência contrária derruba a sugestão;
//   · loja do 76 diferente da unidade → nunca sugere.
// Só aritmética de inteiros (centavos).

const proximo = (d) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); };

/**
 * @param {{ totalCentavos:number, porCanal:Record<string,number>, lojaConfere:boolean|null }} arq   o 76
 * @param {{ dias45: Map<string,number>, diasIfood?: Map<string,number>|null, dias99Food?: Map<string,number>|null, maxCandidatas?: number }} ev
 * @returns {{ situacao: "SUGERIDO"|"SUGERIDO_SEM_CONFIRMACAO_INDEPENDENTE"|"AMBIGUO"|"SEM_CORRESPONDENCIA"|"CONTRADITO"|"LOJA_DIFERENTE"|"SEM_45",
 *            periodo: {inicio:string,fim:string}|null, candidatas: {inicio:string,fim:string}[], evidencias: object[], mensagem: string }}
 */
export function sugerirPeriodoDo76(arq, { dias45, diasIfood = null, dias99Food = null, maxCandidatas = 5 }) {
  const vazio = (situacao, mensagem, extra = {}) => ({ situacao, periodo: null, candidatas: [], evidencias: [], mensagem, ...extra });
  if (arq.lojaConfere === false) return vazio("LOJA_DIFERENTE", "A loja do 76 não é a desta unidade: nenhum período é sugerido.");
  const dias = [...dias45.keys()].sort();
  if (!dias.length) return vazio("SEM_45", "Sem a análise de faturamento (45) importada: informe o período do 76.");
  // Blocos de dias consecutivos (um buraco no 45 interrompe a janela: nunca se presume o dia que falta).
  const blocos = [];
  for (const d of dias) { const b = blocos.at(-1); if (b && proximo(b.at(-1)) === d) b.push(d); else blocos.push([d]); }
  const candidatas = [];
  for (const b of blocos) {
    for (let i = 0; i < b.length; i++) {
      let soma = 0;
      for (let j = i; j < b.length; j++) {
        soma += dias45.get(b[j]);
        if (soma === arq.totalCentavos) candidatas.push({ inicio: b[i], fim: b[j] });
      }
    }
  }
  if (!candidatas.length) return vazio("SEM_CORRESPONDENCIA", "Nenhuma sequência de dias do 45 soma o total do 76: informe o período (o arquivo pode cobrir dias sem 45 importado).");
  if (candidatas.length > 1) return vazio("AMBIGUO", `${candidatas.length} sequências de dias do 45 somam o total do 76: escolha o período certo.`, { candidatas: candidatas.slice(0, maxCandidatas) });
  const [periodo] = candidatas;
  const evidencias = [];
  const conferir = (nome, canal, mapa) => {
    if (!mapa || arq.porCanal?.[canal] == null) return;
    let soma = 0;
    for (let d = periodo.inicio; d <= periodo.fim; d = proximo(d)) { if (!mapa.has(d)) return evidencias.push({ fonte: nome, situacao: "INCOMPLETA" }); soma += mapa.get(d); }
    evidencias.push({ fonte: nome, situacao: soma === arq.porCanal[canal] ? "CONFERE" : "DIVERGE", oficialCentavos: soma, no76Centavos: arq.porCanal[canal] });
  };
  conferir("IFOOD_OFICIAL", "IFOOD", diasIfood);
  conferir("NOVENTA_E_NOVE_FOOD_OFICIAL", "NOVENTA_E_NOVE_FOOD", dias99Food);
  if (evidencias.some((e) => e.situacao === "DIVERGE")) {
    return { situacao: "CONTRADITO", periodo: null, candidatas, evidencias, mensagem: `O total confere com ${periodo.inicio} a ${periodo.fim}, mas um canal diverge do relatório oficial nesses dias: informe o período.` };
  }
  const confirmada = evidencias.some((e) => e.situacao === "CONFERE");
  return {
    situacao: confirmada ? "SUGERIDO" : "SUGERIDO_SEM_CONFIRMACAO_INDEPENDENTE", periodo, candidatas, evidencias,
    mensagem: confirmada
      ? `Período sugerido: ${periodo.inicio} a ${periodo.fim} (único que soma o total e confere com o relatório oficial de outro canal). Confirme antes de importar.`
      : `Período provável: ${periodo.inicio} a ${periodo.fim} (único que soma o total), sem outra fonte que confirme. Confirme antes de importar.`,
  };
}
