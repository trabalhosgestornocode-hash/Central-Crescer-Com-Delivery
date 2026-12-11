// 10/12/2026 — Reconhecimento de movimento entre empresas do grupo a partir do que a PRÓPRIA empresa enxerga (RLS preservada:
// nenhuma leitura da conta da outra empresa). Distingue transferência simples, reembolso, pagamento por outra empresa e repasse
// para terceiro; sem finalidade comprovada vira "movimento sem finalidade comprovada". Só explica: não cria empréstimo, receita,
// despesa nem obrigação, e não presume de quem é a dívida.
import { alvoDaLinha, diasEntre, sugerir } from "./correspondenciaInteligente.js";

const norm = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
const MARCA_DO_GRUPO = /SUBWAY SACI|GRAU SACI/;
const JANELA_SEQUENCIA_DIAS = 3;
export const FINALIDADE = Object.freeze({
  TRANSFERENCIA_SIMPLES: "Transferência simples entre empresas",
  ANTECIPACAO: "Antecipação",
  REEMBOLSO: "Reembolso de operação entre empresas",
  PAGAMENTO_POR_OUTRA_EMPRESA: "Pagamento feito por outra empresa",
  REPASSE_TERCEIRO: "Repasse para terceiro",
  SEM_FINALIDADE_COMPROVADA: "Movimento sem finalidade comprovada",
});
const AVISO_TITULARIDADE = "A titularidade da dívida não é presumida: pode ser de quem enviou, de quem recebeu ou das duas empresas. Nada é criado automaticamente (nem empréstimo, nem receita, nem despesa).";

/** Transferência direta (TED/transferência por internet banking): o texto traz o nome da outra ponta, mas NÃO prova que seja empresa do grupo. */
export const ehTransferenciaDireta = (historico) => /^(TRANSFERENCIA|RECEBIMENTO DE TED|ENVIO DE TED|TED )/.test(norm(historico));
const citaMarca = (historico, nomesDoGrupo) => {
  const h = norm(historico);
  return MARCA_DO_GRUPO.test(h) || nomesDoGrupo.some((n) => n && norm(n).length >= 6 && h.includes(norm(n)));
};
/** Pista de movimento entre empresas: nome do grupo no histórico OU transferência direta (a ponta a confirmar). */
const cita = (historico, nomesDoGrupo) => citaMarca(historico, nomesDoGrupo) || ehTransferenciaDireta(historico);
const resumo = (papel, l) => ({ papel, data: l.data, valorCentavos: Math.abs(l.valorCentavos), sentido: l.sentido, historico: String(l.historico ?? "").slice(0, 120), propostaId: l.propostaId ?? null });

/**
 * @param linha  linha do extrato (sentido, valorCentavos, data, historico)
 * @param vizinhas outras linhas da MESMA empresa (conta) dentro de ±3 dias
 * @param opcoes { nomesDoGrupo[], intercompanyAbertas[{id, papel, saldoCentavos, contraparteNome, descricao, vencimento}], titulosAbertos[candidatos de conta a pagar], alvo }
 */
export function reconhecerMovimentoEntreEmpresas(linha, vizinhas = [], opcoes = {}) {
  const { nomesDoGrupo = [], intercompanyAbertas = [], titulosAbertos = [], alvo = null } = opcoes;
  const valor = Math.abs(linha.valorCentavos);
  const outras = vizinhas.filter((v) => v.propostaId !== linha.propostaId && v.situacao !== "DESCARTADA");
  const citaGrupo = cita(linha.historico, nomesDoGrupo);
  const sequencia = []; const finalidades = []; const evidencias = [];
  const papelIc = linha.sentido === "ENTRADA" ? "CREDORA" : "DEVEDORA";
  const ic = intercompanyAbertas.filter((r) => r.papel === papelIc && (r.saldoCentavos ?? 0) === valor);

  if (linha.sentido === "ENTRADA" && citaGrupo) {
    sequencia.push(resumo("ENTRADA (esta linha)", linha));
    const repasses = outras.filter((v) => v.sentido === "SAIDA" && Math.abs(v.valorCentavos) === valor && !cita(v.historico, nomesDoGrupo)
      && diasEntre(linha.data, v.data) >= 0 && diasEntre(linha.data, v.data) <= JANELA_SEQUENCIA_DIAS);
    for (const r of repasses) sequencia.push(resumo("SAÍDA seguinte, mesmo valor", r));
    if (repasses.length) {
      evidencias.push(`Entrada por transferência e saída de mesmo valor em até ${JANELA_SEQUENCIA_DIAS} dias (${repasses.length} saída(s)): o dinheiro pode ter apenas passado por esta conta.`);
      const casados = [];
      for (const r of repasses) {
        const s = titulosAbertos.length ? sugerir(alvoDaLinha(r), titulosAbertos) : null;
        if (s?.sugestoes.length && s.sugestoes[0].valorIgual) casados.push({ saida: resumo("SAÍDA", r), conta: s.sugestoes[0].candidato.contraparteNome ?? s.sugestoes[0].candidato.descricao ?? null, nivel: s.rotulo });
      }
      if (casados.length) finalidades.push({ codigo: "PAGAMENTO_POR_OUTRA_EMPRESA", texto: FINALIDADE.PAGAMENTO_POR_OUTRA_EMPRESA, confianca: "PROVAVEL", detalhe: casados });
      else finalidades.push({ codigo: "REPASSE_TERCEIRO", texto: FINALIDADE.REPASSE_TERCEIRO, confianca: "PROVAVEL" });
    }
    if (ic.length) finalidades.push({ codigo: "REEMBOLSO", texto: FINALIDADE.REEMBOLSO, confianca: "PROVAVEL", detalhe: ic.map((r) => ({ operacaoId: r.id, contraparte: r.contraparteNome })) });
  } else if (linha.sentido === "SAIDA" && citaGrupo) {
    sequencia.push(resumo("SAÍDA (esta linha)", linha));
    if (ic.length) finalidades.push({ codigo: "REEMBOLSO", texto: FINALIDADE.REEMBOLSO, confianca: "PROVAVEL", detalhe: ic.map((r) => ({ operacaoId: r.id, contraparte: r.contraparteNome })) });
    evidencias.push(citaMarca(linha.historico, nomesDoGrupo) ? "O histórico cita empresa do grupo: o outro lado está na conta da outra empresa (só ela pode confirmá-lo)." : "Transferência direta: o texto traz o nome da outra ponta, mas não prova que seja empresa do grupo; o espelho só existe na conta da outra empresa.");
  } else if (linha.sentido === "SAIDA") {
    const antes = outras.filter((v) => v.sentido === "ENTRADA" && Math.abs(v.valorCentavos) === valor && cita(v.historico, nomesDoGrupo)
      && diasEntre(v.data, linha.data) >= 0 && diasEntre(v.data, linha.data) <= JANELA_SEQUENCIA_DIAS);
    if (antes.length) {
      sequencia.push(resumo("ENTRADA anterior do grupo", antes[0]), resumo("SAÍDA (esta linha)", linha));
      evidencias.push("Antes desta saída entrou, por transferência, o mesmo valor: o dinheiro pode ter apenas passado por esta conta.");
      const s = titulosAbertos.length ? sugerir(alvoDaLinha(linha), titulosAbertos) : null;
      if (s?.sugestoes.length && s.sugestoes[0].valorIgual) finalidades.push({ codigo: "PAGAMENTO_POR_OUTRA_EMPRESA", texto: FINALIDADE.PAGAMENTO_POR_OUTRA_EMPRESA, confianca: "PROVAVEL", detalhe: [{ conta: s.sugestoes[0].candidato.contraparteNome ?? s.sugestoes[0].candidato.descricao ?? null, nivel: s.rotulo }] });
      else finalidades.push({ codigo: "REPASSE_TERCEIRO", texto: FINALIDADE.REPASSE_TERCEIRO, confianca: "PROVAVEL" });
    }
  }
  if (!sequencia.length) return null;
  if (!finalidades.length) finalidades.push({ codigo: "SEM_FINALIDADE_COMPROVADA", texto: FINALIDADE.SEM_FINALIDADE_COMPROVADA, confianca: "NENHUMA" });
  return { citaGrupo, pista: citaMarca(linha.historico, nomesDoGrupo) ? "GRUPO_NOMEADO" : "TRANSFERENCIA_DIRETA", sequencia, finalidades, evidencias, titularidade: "NAO_PRESUMIDA", aviso: AVISO_TITULARIDADE };
}

/**
 * Espelho entre DUAS empresas (cada lista vem do escopo autorizado da própria empresa; esta função não lê nada, só compara).
 * Par = saída de A × entrada de B (ou o inverso), mesmo valor, datas a até 2 dias, ambas ainda sem finalidade comprovada.
 * Valor e data sozinhos formam par CANDIDATO: nunca comprovam a finalidade nem criam registro.
 */
export function parearTransferenciasEspelhadas(linhasA, linhasB, { janelaDias = 2 } = {}) {
  const pares = []; const usadasB = new Set();
  for (const a of linhasA.filter((x) => ehTransferenciaDireta(x.historico) || MARCA_DO_GRUPO.test(norm(x.historico)))) {
    const ladoB = a.sentido === "SAIDA" ? "ENTRADA" : "SAIDA";
    const cands = linhasB.filter((b) => b.sentido === ladoB && Math.abs(b.valorCentavos) === Math.abs(a.valorCentavos) && !usadasB.has(b.propostaId)
      && Math.abs(diasEntre(a.data, b.data)) <= janelaDias && (ehTransferenciaDireta(b.historico) || MARCA_DO_GRUPO.test(norm(b.historico))));
    if (cands.length === 1) { usadasB.add(cands[0].propostaId); pares.push({ a: resumo("A", a), b: resumo("B", cands[0]), nivel: "PROVAVEL" }); }
    else if (cands.length > 1) pares.push({ a: resumo("A", a), b: null, candidatosB: cands.length, nivel: "AMBIGUA" });
  }
  return { pares, aviso: "Par por valor, data e tipo de transferência: candidato, não comprovação. A finalidade (antecipação, reembolso, pagamento por outra empresa, repasse) precisa de evidência." };
}

const SOMA = (xs) => xs.reduce((s, x) => s + x, 0);
/**
 * Composição de uma SAÍDA integral (guia/conta paga por esta empresa) com o que as outras empresas devolveram/anteciparam:
 *   saída = parte própria (conta desta empresa) + entradas do grupo (antecipação/reembolso) + residual.
 * Só compara números que já estão nesta empresa (entradas por transferência e contas dela). O residual NUNCA é classificado.
 * @param saida linha SAIDA; @param entradas linhas ENTRADA por transferência (±30 dias); @param contas contas desta empresa [{id, valorCentavos, situacao, contraparteNome, descricao, identidade, pagamentos}]
 */
export function comporSaidaIntegral(saida, entradas = [], contas = [], { maxEntradas = 2, maxResultados = 3, divisorResidual = 33, divisorParteMinima = 50 } = {}) {
  const V = Math.abs(saida.valorCentavos);
  // entradas materiais (≥ 2% da saída), as mais próximas da data primeiro: migalhas não compõem nada.
  const pool = entradas.filter((e) => e.sentido === "ENTRADA" && Math.abs(e.valorCentavos) < V && Math.abs(e.valorCentavos) * divisorParteMinima >= V)
    .sort((x, y) => Math.abs(diasEntre(saida.data, x.data)) - Math.abs(diasEntre(saida.data, y.data)) || Math.abs(y.valorCentavos) - Math.abs(x.valorCentavos)).slice(0, 10);
  const subconjuntos = [[]];
  const gerar = (ini, atual) => { for (let i = ini; i < pool.length; i++) { const n = [...atual, pool[i]]; if (n.length <= maxEntradas && SOMA(n.map((x) => Math.abs(x.valorCentavos))) < V) { subconjuntos.push(n); gerar(i + 1, n); } } };
  gerar(0, []);
  const resultados = [];
  for (const sub of subconjuntos) {
    const recebido = SOMA(sub.map((x) => Math.abs(x.valorCentavos)));
    const restante = V - recebido;
    for (const c of contas) {
      if (c.valorCentavos > restante || c.valorCentavos <= 0) continue;
      const residual = restante - c.valorCentavos;
      if (!c.identidade) continue; // a parte própria precisa ser conta do MESMO favorecido da saída: soma sozinha é coincidência
      if (!(residual === 0 || residual * divisorResidual <= restante)) continue; // residual de até ~3% do que sobra (inteiros, sem ponto flutuante)
      if (!sub.length && residual !== 0) continue; // sem entrada do grupo, só a conta inteira explica a saída
      resultados.push({ integralCentavos: V, partePropria: c, recebidoDeOutrasEmpresas: sub.map((x) => resumo("ENTRADA", x)), recebidoCentavos: recebido, residualCentavos: residual,
        explicacao: residual === 0 ? "Fecha exatamente: saída = parte própria + o que as outras empresas devolveram/anteciparam." : "Sobra um residual sem explicação: nada é classificado sem documentação." });
    }
  }
  resultados.sort((a, b) => Number(b.residualCentavos === 0) - Number(a.residualCentavos === 0) || a.recebidoDeOutrasEmpresas.length - b.recebidoDeOutrasEmpresas.length || a.residualCentavos - b.residualCentavos);
  const vistos = new Set(); const unicos = [];
  for (const r of resultados) { const k = `${r.partePropria.id}|${r.recebidoDeOutrasEmpresas.map((x) => x.propostaId).sort().join(",")}`; if (!vistos.has(k)) { vistos.add(k); unicos.push(r); } }
  return { composicoes: unicos.filter((r) => r.recebidoCentavos > 0).slice(0, maxResultados), aviso: "Composição por soma exata (ou residual pequeno com a mesma identidade): hipótese para conferir com os documentos. Não registra despesa, receita nem empréstimo." };
}
