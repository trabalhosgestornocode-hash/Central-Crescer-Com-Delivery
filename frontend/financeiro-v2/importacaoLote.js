// Centro de Importação compartilhado (30/11/2026) — LÓGICA PURA (sem DOM, sem rede): reconhecimento seguro do relatório, validações,
// fila, estados, consolidação das prévias, progresso e retomada. UMA arquitetura para SAIPOS, SWF, iFood e 99Food.
// Regras: o reconhecimento só SUGERE (nome do arquivo); quem decide se o layout é aquele é o servidor na prévia; nada é confirmado
// nem aplicado sem a ação explícita do usuário; ausência de informação nunca vira zero; nenhum valor financeiro é calculado aqui.

export const LIMITE_ARQUIVO = 5 * 1024 * 1024; // mesmo limite do servidor para importação (cofre temporário: 5 MiB por arquivo)
export const ETAPA = Object.freeze({
  ESCOLHIDO: "ESCOLHIDO", ENVIANDO: "ENVIANDO", PREVIA: "PREVIA", REJEITADO: "REJEITADO", ERRO: "ERRO",
  CONFIRMANDO: "CONFIRMANDO", CONFIRMADO: "CONFIRMADO", GERANDO: "GERANDO", APLICANDO: "APLICANDO", CONCLUIDO: "CONCLUIDO", CONCLUIDO_COM_FALHAS: "CONCLUIDO_COM_FALHAS", INCOMPLETO: "INCOMPLETO", PENDENTE_DE_DECISAO: "PENDENTE_DE_DECISAO",
});
export const ROTULO_ETAPA = Object.freeze({
  ESCOLHIDO: "Na fila", ENVIANDO: "Enviando e lendo…", PREVIA: "Prévia pronta", REJEITADO: "Recusado pelo servidor", ERRO: "Falhou", CONFIRMANDO: "Confirmando…", CONFIRMADO: "Confirmado",
  GERANDO: "Gerando propostas…", APLICANDO: "Aplicando…", CONCLUIDO: "Aplicado", CONCLUIDO_COM_FALHAS: "Aplicado com falhas", INCOMPLETO: "Aplicação incompleta", PENDENTE_DE_DECISAO: "Aguardando decisão humana",
});
const FINAIS = new Set([ETAPA.CONCLUIDO, ETAPA.CONCLUIDO_COM_FALHAS, ETAPA.REJEITADO, ETAPA.PENDENTE_DE_DECISAO]);
export const ehFinal = (etapa) => FINAIS.has(etapa);

/** Relatórios cuja aplicação pede decisão humana específica (loja da 99Food, conferência do iFood): o centro prepara e confirma; a decisão fica na tela própria. */
export const APLICACAO_PROPRIA = Object.freeze({ IFOOD_CONCILIACAO: "conciliacao-ifood", NOVENTA_E_NOVE_FOOD_RELATORIO: "documento" });

// pistas do NOME do arquivo (sempre sugestão): [tipoRelatorio, [palavras que precisam aparecer]]. Ordem importa: a mais específica primeiro.
const PISTAS = Object.freeze([
  ["SWF_PAGAMENTOS", [/\b03\b|tipo.?de.?pagamento|faturamento.?pagamento|formas?.?de.?pagamento/i]],
  ["SWF_ANALISE_FATURAMENTO", [/\b45\b|an[aá]lise.?de.?faturamento|analise_faturamento/i]],
  ["SWF_CANAIS", [/\b76\b|vendas.?canais|canais.?lojas/i]],
  ["IFOOD_CONCILIACAO", [/concilia[cç][aã]o/i, /ifood/i]],
  ["NOVENTA_E_NOVE_FOOD_RELATORIO", [/99\s?food|dados.?da.?loja/i]],
]);
const DATA_ISO = /(20\d{2})[-_.](\d{2})[-_.](\d{2})/g;
const DATA_BR = /(\d{2})[-_.](\d{2})[-_.](20\d{2})/g;

/** Sugere tipo e período a partir do nome. `formatos` = os que o servidor aceita neste canal (só entram sugestões dentro deles). */
export function reconhecerPeloNome(nome, formatos = []) {
  const aceitos = formatos.filter((f) => f.aceitaArquivo && f.disponivel !== false);
  const base = String(nome ?? "");
  let tipo = null;
  for (const [t, regras] of PISTAS) if (aceitos.some((f) => f.tipoRelatorio === t) && regras.every((r) => r.test(base))) { tipo = t; break; }
  if (!tipo && aceitos.length === 1) tipo = aceitos[0].tipoRelatorio; // canal com um único formato aceito: não há outra opção segura
  const datas = [...base.matchAll(DATA_ISO)].map((m) => `${m[1]}-${m[2]}-${m[3]}`).concat([...base.matchAll(DATA_BR)].map((m) => `${m[3]}-${m[2]}-${m[1]}`)).filter((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`))).sort();
  return { tipoRelatorio: tipo, confianca: tipo ? (aceitos.length === 1 ? "UNICA_OPCAO" : "PELO_NOME") : "NENHUMA", periodoInicio: datas[0] ?? null, periodoFim: datas.at(-1) ?? null };
}

const extensaoDe = (nome) => String(nome ?? "").toLowerCase().split(".").pop();
const EXTENSOES = Object.freeze({ SAIPOS: [".xlsx", ".pdf", ".csv"], SWF: [".xlsx"], IFOOD: [".xlsx", ".pdf", ".csv"], NOVENTA_E_NOVE_FOOD: [".xlsx", ".zip"] });

/** Item novo da fila: nada é enviado ainda. */
export function novoItem({ arquivo, formatos, competencia, canal, indice }) {
  const r = reconhecerPeloNome(arquivo.name, formatos);
  const [a, m] = String(competencia ?? "").split("-").map(Number);
  const ultimo = a && m ? new Date(Date.UTC(a, m, 0)).getUTCDate() : 28;
  return {
    id: `i${indice}`, arquivo, nome: arquivo.name, tamanho: arquivo.size, tipoRelatorio: r.tipoRelatorio, confianca: r.confianca,
    periodoInicio: r.periodoInicio ?? `${competencia}-01`, periodoFim: r.periodoFim ?? `${competencia}-${String(ultimo).padStart(2, "0")}`, periodoSugerido: !!r.periodoInicio,
    canal, substitui: "", etapa: ETAPA.ESCOLHIDO, importacaoId: null, previa: null, impressaoPrevia: null, mensagem: "", aplicadas: 0, restantes: null, falhas: [], criadoEm: null,
  };
}

/** Validações ANTES de enviar. Erros bloqueiam o envio; avisos pedem atenção (o servidor ainda decide duplicidade e sobreposição). */
export function validarItem(item, { competencia, formatos = [], historico = [], fila = [] }) {
  const erros = [], avisos = [];
  const formato = formatos.find((f) => f.tipoRelatorio === item.tipoRelatorio);
  if (!item.tipoRelatorio) erros.push("Escolha o tipo de relatório: o nome do arquivo não permite reconhecer com segurança.");
  else if (!formato || !formato.aceitaArquivo || formato.disponivel === false) erros.push("Este canal não aceita esse tipo de relatório.");
  const ext = `.${extensaoDe(item.nome)}`;
  if (!(EXTENSOES[item.canal] ?? []).includes(ext)) erros.push(`Extensão ${ext} não é aceita nesta fonte (${(EXTENSOES[item.canal] ?? []).join(", ")}).`);
  if (item.tamanho > LIMITE_ARQUIVO) erros.push("Arquivo maior que 5 MiB: o servidor não aceita importações deste tamanho. Gere o relatório por loja ou por período menor (por exemplo, por quinzena).");
  if (!item.tamanho) erros.push("Arquivo vazio.");
  const dataOk = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? "") && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
  if (!dataOk(item.periodoInicio) || !dataOk(item.periodoFim)) erros.push("Informe o período do relatório (início e fim).");
  else {
    if (item.periodoFim < item.periodoInicio) erros.push("O fim do período é anterior ao início.");
    // Período de COBERTURA × competência: relatório oficial de novembro pode trazer linhas de 31/10 e 01/12 (fuso e fechamento do
    // ciclo). Basta o período tocar o mês aberto na tela; os dias de fora são avisados e cada um vai para a própria competência.
    const fora = [item.periodoInicio.slice(0, 7), item.periodoFim.slice(0, 7)].filter((m) => m !== competencia);
    if (!(item.periodoInicio.slice(0, 7) <= competencia && competencia <= item.periodoFim.slice(0, 7))) erros.push(`O período não inclui nenhum dia da competência ${competencia} aberta na tela: confira o mês antes de enviar.`);
    else if (fora.length) avisos.push(`O período também cobre dias de ${[...new Set(fora)].join(" e ")}: o servidor aplica cada dia na sua própria competência (nada de ${competencia} é deslocado).`);
    const mesmoTipo = (outro) => outro.tipoRelatorio === item.tipoRelatorio;
    const sobrepoe = (a, b) => a.periodoInicio <= b.periodoFim && b.periodoInicio <= a.periodoFim;
    for (const o of fila) if (o.id !== item.id && mesmoTipo(o) && sobrepoe(o, item)) {
      const igual = o.nome === item.nome && o.tamanho === item.tamanho && o.periodoInicio === item.periodoInicio && o.periodoFim === item.periodoFim;
      (igual ? erros : avisos).push(igual ? `Arquivo repetido na fila (${o.nome}).` : `Sobrepõe outro arquivo da fila (${o.nome}, ${o.periodoInicio} a ${o.periodoFim}).`);
    }
    if (!item.substitui) {
      const ja = historico.find((h) => h.tipoRelatorio === item.tipoRelatorio && ["IMPORTADO", "IMPORTADO_COM_PENDENCIAS", "PRONTO_PARA_IMPORTAR"].includes(h.estado) && sobrepoe(h, item));
      if (ja) avisos.push(`Já há importação deste relatório que sobrepõe ${ja.periodoInicio} a ${ja.periodoFim}. Sem marcar "substitui", o arquivo é complementar e o servidor recusa o que contradiz o que já entrou.`);
    }
  }
  return { erros, avisos, pronto: erros.length === 0 };
}

/** Consolidado das prévias (só contagens vindas do servidor; valores financeiros ficam por arquivo, como o servidor informou). */
export function consolidarPrevias(itens) {
  const com = itens.filter((i) => i.previa);
  const soma = (f) => com.reduce((s, i) => s + (Number.isSafeInteger(f(i)) ? f(i) : 0), 0); // contagem de linhas, nunca dinheiro
  return {
    arquivos: itens.length, comPrevia: com.length, aguardando: itens.filter((i) => i.etapa === ETAPA.ESCOLHIDO || i.etapa === ETAPA.ENVIANDO).length,
    recusados: itens.filter((i) => i.etapa === ETAPA.REJEITADO || i.etapa === ETAPA.ERRO).length,
    registros: soma((i) => i.previa.contagens?.registros), novos: soma((i) => i.previa.contagens?.novos), jaImportados: soma((i) => i.previa.contagens?.jaImportados),
    conflitos: soma((i) => i.previa.contagens?.conflitos), conflitosTecnicos: soma((i) => i.previa.contagens?.conflitosTecnicos), mudamDeDia: soma((i) => i.previa.contagens?.conflitosPorNatureza?.DATA_OPERACIONAL), erros: soma((i) => i.previa.totalErros), divergencias: soma((i) => i.previa.totalDivergencias),
    podeConfirmar: com.filter((i) => i.etapa === ETAPA.PREVIA && !(i.previa.totalErros > 0)).length,
  };
}

/** Progresso real da aplicação (propostas já aplicadas ÷ total conhecido). `restantes` vem do servidor a cada chamada. */
export function progressoDoItem(item) {
  if (item.etapa === ETAPA.CONCLUIDO || item.etapa === ETAPA.CONCLUIDO_COM_FALHAS) return 100; // INCOMPLETO nunca chega a 100: ainda há propostas aguardando
  if (item.restantes === null || item.restantes === undefined) return null; // total ainda desconhecido: barra indeterminada, nunca um número inventado
  const total = item.aplicadas + item.restantes + (item.falhas?.length ?? 0);
  return total > 0 ? Math.floor((100 * (item.aplicadas + (item.falhas?.length ?? 0))) / total) : 100;
}
export function duracao(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
}

// ---- retomada após falha de rede ou recarregar a página: só ids e etapas (o arquivo em si NÃO é guardado; o servidor já o leu)
export const chaveDeRetomada = (unidade, canal, competencia) => `fv2.centroImportacao:${unidade ?? "-"}:${canal}:${competencia}`;
export function serializarFila(itens) {
  return JSON.stringify(itens.filter((i) => i.importacaoId && !ehFinal(i.etapa)).map((i) => ({ importacaoId: i.importacaoId, nome: i.nome, tipoRelatorio: i.tipoRelatorio, periodoInicio: i.periodoInicio, periodoFim: i.periodoFim, etapa: i.etapa, aplicadas: i.aplicadas, restantes: i.restantes, impressaoPrevia: i.impressaoPrevia })));
}
export function restaurarFila(texto, canal) {
  try {
    const lista = JSON.parse(texto ?? "[]");
    if (!Array.isArray(lista)) return [];
    return lista.filter((x) => x && typeof x.importacaoId === "string").map((x, n) => ({
      id: `r${n}`, arquivo: null, nome: String(x.nome ?? "arquivo"), tamanho: 0, tipoRelatorio: x.tipoRelatorio, confianca: "RETOMADO", periodoInicio: x.periodoInicio, periodoFim: x.periodoFim, periodoSugerido: false, canal, substitui: "",
      etapa: ETAPA[x.etapa] && ![ETAPA.ENVIANDO, ETAPA.CONFIRMANDO, ETAPA.GERANDO].includes(x.etapa) ? x.etapa : ETAPA.PREVIA, importacaoId: x.importacaoId, previa: null, impressaoPrevia: x.impressaoPrevia ?? null,
      mensagem: "Retomado depois de recarregar: o servidor continua de onde parou.", aplicadas: Number.isSafeInteger(x.aplicadas) ? x.aplicadas : 0, restantes: Number.isSafeInteger(x.restantes) ? x.restantes : null, falhas: [], criadoEm: null, retomado: true,
    }));
  } catch { return []; }
}
