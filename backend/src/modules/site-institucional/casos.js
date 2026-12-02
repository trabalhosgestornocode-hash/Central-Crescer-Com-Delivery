// Construtor de ESTUDOS DE CASO a partir do Núcleo Mentorados — só no Painel Administrativo.
//
// A landing NUNCA lê o Núcleo: aqui os números são lidos pelo serviço do Núcleo (mesma consolidação de fontes que o
// Núcleo usa) e gravados como RETRATO dentro do caso (fonte, períodos, data de geração, fonte de cada mês). Atualizar o
// Núcleo depois não muda o caso: só um novo "gerar indicadores" (que volta o caso ao rascunho e exige nova aprovação).
//
// Regras de comparação (nada é inventado):
//   * períodos "antes" e "depois" com o MESMO número de meses (1–24), sem sobreposição, ambos já encerrados;
//   * um indicador só pode ser divulgado se TODOS os meses dos dois períodos tiverem o dado; senão fica "incompleto";
//   * divergência de fonte ainda não resolvida no Núcleo num mês dos períodos torna o indicador "divergente";
//   * mudança de modelo operacional dentro da janela torna os indicadores de CUSTO não comparáveis.
// "Vendas" = vendas no iFood (extrato), não o faturamento total da empresa — o rótulo diz isso.
import { ApiError } from "../../shared/ApiError.js";
import * as calc from "../nucleo-mentorados/calc.js";
import { uuidOuNulo } from "./esquemas.js";

export const INDICADORES = Object.freeze({
  vendas: { rotulo: "Vendas no iFood (média mensal)", unidade: "reais", menorMelhor: false, grupo: "financeiro", campos: ["valorVendas"], tipo: "media" },
  pedidos: { rotulo: "Pedidos (média mensal)", unidade: "quantidade", menorMelhor: false, grupo: "desempenho", campos: ["qtdPedidos"], tipo: "media" },
  ticket: { rotulo: "Ticket médio", unidade: "reais", menorMelhor: false, grupo: "desempenho", campos: ["valorVendasDesempenho", "qtdPedidos"], tipo: "razao", num: ["valorVendasDesempenho"], den: "qtdPedidos" },
  taxas: { rotulo: "Taxas e comissões do iFood (% das vendas)", unidade: "percentual", menorMelhor: true, grupo: "financeiro", campos: ["taxasComissoes", "valorVendas"], tipo: "pct", num: ["taxasComissoes"], den: "valorVendas", custo: true },
  custos_ifood: { rotulo: "Custos totais no iFood (% das vendas)", unidade: "percentual", menorMelhor: true, grupo: "financeiro", campos: ["taxasComissoes", "servicosPromocoes", "taxasEntregadores", "valorVendas"], tipo: "pct", num: ["taxasComissoes", "servicosPromocoes", "taxasEntregadores"], den: "valorVendas", custo: true },
  novos_clientes: { rotulo: "Novos clientes (média mensal)", unidade: "quantidade", menorMelhor: false, grupo: "desempenho", campos: ["novosClientes"], tipo: "media" },
});

const YM = /^\d{4}-(0[1-9]|1[0-2])$/;
function periodo(p, nome) {
  if (!p || !YM.test(String(p.de ?? "")) || !YM.test(String(p.ate ?? ""))) throw ApiError.badRequest(`Período "${nome}": informe mês inicial e final (AAAA-MM).`);
  const n = calc.distanciaMeses(p.de, p.ate);
  if (n < 1 || n > 24) throw ApiError.badRequest(`Período "${nome}": de 1 a 24 meses.`);
  return { de: p.de, ate: p.ate, meses: calc.listaMeses(p.de, p.ate) };
}

/** Indicador nos meses dados: valor do período, série mensal e o que falta. Unidades: reais (centavos → reais), %, quantidade. */
function medir(def, mesesSerie, lista) {
  const porMes = new Map(mesesSerie.map((m) => [m.mes, m]));
  const faltando = [], negativos = [];
  const serie = [];
  let soma = 0, num = 0, den = 0;
  for (const mes of lista) {
    const m = porMes.get(mes);
    const ok = m && def.campos.every((c) => m[c] != null);
    if (!ok) { faltando.push(mes); continue; }
    if (def.campos.some((c) => Number(m[c]) < 0)) negativos.push(mes);   // estorno/ajuste: não vira média nem razão
    if (def.tipo === "media") { soma += m[def.campos[0]]; serie.push({ mes, valor: def.unidade === "reais" ? m[def.campos[0]] / 100 : m[def.campos[0]] }); }
    else {
      const n = def.num.reduce((s, c) => s + m[c], 0), d = m[def.den];
      num += n; den += d;
      const v = d ? (def.tipo === "pct" ? calc.pct(n, d) : (n / 100) / d) : null;
      serie.push({ mes, valor: v == null ? null : Math.round(v * 100) / 100 });
    }
  }
  if (faltando.length) return { faltando, negativos, serie };
  const valor = def.tipo === "media" ? (def.unidade === "reais" ? soma / 100 / lista.length : soma / lista.length)
    : den > 0 ? (def.tipo === "pct" ? calc.pct(num, den) : (num / 100) / den) : null;   // base zero: sem divisão
  return { faltando: [], negativos, serie, valor: valor == null || !Number.isFinite(valor) ? null : Math.round(valor * 100) / 100 };
}

/** Análise completa (Painel): o que pode e o que não pode ser divulgado, e por quê. */
export function analisar({ serie, divergencias = [], mudancas = [], antes, depois, hojeYm }) {
  const A = periodo(antes, "antes"), D = periodo(depois, "depois");
  if (A.meses.length !== D.meses.length) throw ApiError.badRequest("Os dois períodos precisam ter o mesmo número de meses.", { codigo: "PERIODOS_DIFERENTES" });
  if (A.ate >= D.de) throw ApiError.badRequest("O período \"antes\" precisa terminar antes do período \"depois\".", { codigo: "PERIODOS_SOBREPOSTOS" });
  if (hojeYm && D.ate >= hojeYm) throw ApiError.badRequest("O período \"depois\" precisa estar encerrado (só meses fechados).", { codigo: "PERIODO_ABERTO" });
  const janela = new Set([...A.meses, ...D.meses]);
  const pendentes = divergencias.filter((d) => !d.resolvidaPor && janela.has(d.mes));
  const mudouModelo = mudancas.filter((m) => { const ym = calc.ymDe(m.mes); return ym > A.meses[0] && ym <= D.ate; });
  const itens = Object.entries(INDICADORES).map(([chave, def]) => {
    const a = medir(def, serie, A.meses), d = medir(def, serie, D.meses);
    const divergente = pendentes.some((p) => p.grupo === def.grupo && def.campos.includes(p.campo));
    let situacao = "disponivel", motivo = null;
    if (a.faltando.length || d.faltando.length) { situacao = "incompleto"; motivo = `Sem dado em ${[...a.faltando, ...d.faltando].map(calc.rotuloMes).join(", ")}.`; }
    else if (a.negativos.length || d.negativos.length) { situacao = "inconsistente"; motivo = `Valor negativo na fonte em ${[...a.negativos, ...d.negativos].map(calc.rotuloMes).join(", ")}: revise no Núcleo Mentorados.`; }
    else if (a.valor == null || d.valor == null || (def.unidade !== "percentual" && a.valor === 0)) { situacao = "sem_base"; motivo = "Base zero no período: a comparação dividiria por zero."; }
    else if (divergente) { situacao = "divergente"; motivo = "Há divergência de fonte não resolvida no Núcleo Mentorados nesses meses."; }
    else if (def.custo && mudouModelo.length) { situacao = "nao_comparavel"; motivo = "O modelo operacional mudou dentro da janela: a estrutura de custos não é a mesma."; }
    const base = situacao === "disponivel" ? a.valor : null;
    return {
      chave, rotulo: def.rotulo, unidade: def.unidade, menorMelhor: def.menorMelhor, situacao, motivo,
      antes: a.valor ?? null, depois: d.valor ?? null,
      variacaoPercentual: situacao === "disponivel" && def.unidade !== "percentual" && a.valor ? Math.round(((d.valor - a.valor) / Math.abs(a.valor)) * 10000) / 100 : null,
      pontosPercentuais: situacao === "disponivel" && def.unidade === "percentual" ? Math.round((d.valor - a.valor) * 100) / 100 : null,
      serie: [...a.serie.map((p) => ({ ...p, fase: "antes" })), ...d.serie.map((p) => ({ ...p, fase: "depois" }))]
        .map((p) => ({ ...p, indice: base && p.valor != null ? Math.round((p.valor / base) * 1000) / 10 : null })),
    };
  });
  const fontesPorMes = Object.fromEntries([...janela].sort().map((mes) => { const m = serie.find((x) => x.mes === mes); return [mes, m?.fontes ?? null]; }));
  return {
    periodoAntes: { de: A.de, ate: A.ate, rotulo: calc.rotuloIntervalo(A.de, A.ate) }, periodoDepois: { de: D.de, ate: D.ate, rotulo: calc.rotuloIntervalo(D.de, D.ate) },
    meses: A.meses.length, itens, fontesPorMes, divergenciasPendentes: pendentes.length,
    mudancasOperacionais: mudouModelo.map((m) => ({ mes: calc.ymDe(m.mes), de: m.de, para: m.para })),
  };
}

/** Retrato que vai para o caso: só os indicadores escolhidos E disponíveis. */
export function retrato(analise, escolhidos, { organizacaoId, demonstrativo = false, agora = new Date() } = {}) {
  const set = new Set(escolhidos ?? []);
  if (!set.size) throw ApiError.badRequest("Escolha ao menos um indicador para divulgar.");
  const itens = analise.itens.filter((i) => set.has(i.chave));
  const bloqueado = itens.find((i) => i.situacao !== "disponivel");
  if (bloqueado) throw new ApiError(409, `"${bloqueado.rotulo}" não pode ser divulgado: ${bloqueado.motivo}`, { codigo: "INDICADOR_INDISPONIVEL", chave: bloqueado.chave });
  return {
    fonte: demonstrativo ? "Dados sintéticos de demonstração (não representam nenhuma empresa)" : "Núcleo Mentorados — Dashboard iFood e históricos importados, com a fonte de cada mês registrada",
    metodo: `Comparação de ${analise.meses} ${analise.meses === 1 ? "mês" : "meses"} antes com ${analise.meses} ${analise.meses === 1 ? "mês" : "meses"} depois da entrada na mentoria. Médias mensais e percentuais calculados sobre os mesmos meses; só meses completos e encerrados.`,
    periodoAntes: analise.periodoAntes, periodoDepois: analise.periodoDepois, meses: analise.meses, fontesPorMes: analise.fontesPorMes,
    geradoEm: agora.toISOString(), demonstrativo,
    itens: itens.map(({ situacao: _s, motivo: _m, ...i }) => i),
    origem: { organizacaoId: organizacaoId ?? null },   // interno: a projeção pública não inclui
  };
}

// ---------------------------------------------------------------------------
// Fonte sintética (homologação): série determinística, claramente identificada. Só no modo prévia.
// ---------------------------------------------------------------------------
export const ID_DEMONSTRACAO = "demonstracao";
export function serieSintetica(hojeYm) {
  const fim = calc.somarMeses(hojeYm, -1);
  const meses = calc.listaMeses(calc.somarMeses(fim, -11), fim);
  const serie = meses.map((mes, i) => {
    const depois = i >= 6, k = depois ? i - 5 : 0;
    const vendas = Math.round((61000 + (i % 3) * 900 + k * 4300) * 100);
    const pedidos = Math.round(1450 + (i % 2) * 40 + k * 90);
    return {
      mes, fontes: { financeiro: "sintetico", desempenho: "sintetico" },
      valorVendas: vendas, taxasComissoes: Math.round(vendas * (depois ? 0.255 - k * 0.006 : 0.272)),
      servicosPromocoes: Math.round(vendas * (depois ? 0.06 - k * 0.003 : 0.064)), taxasEntregadores: Math.round(vendas * 0.05),
      qtdPedidos: pedidos, valorVendasDesempenho: Math.round(vendas * 1.03), novosClientes: 210 + k * 12,
    };
  });
  return { serie, divergencias: [], mudancas: [], meses, sugestao: { antes: { de: meses[0], ate: meses[5] }, depois: { de: meses[6], ate: meses[11] } } };
}

/** Lê a série consolidada de um participante do Núcleo (só Painel). */
export async function serieDoParticipante({ organizacaoId }, deps) {
  const org = uuidOuNulo(organizacaoId, "Mentorado");
  if (!org) throw ApiError.badRequest("Mentorado inválido.");
  const p = await deps.nucleo.perfil({ organizacaoId: org }, { supabase: deps.supabase });
  return { empresa: p.empresa, participante: p.participante, serie: p.serie, divergencias: p.divergencias, mudancas: p.analise?.mudancas ?? [] };
}
