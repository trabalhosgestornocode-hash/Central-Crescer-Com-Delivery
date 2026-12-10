// 10/12 — INTEREMPRESAS (Tesouraria): consultas e ações HTTP das operações entre empresas do grupo.
// Leituras e as ligações com o extrato são da unidade da SESSÃO (cada empresa vê e liga só o próprio banco).
// Registrar pagamento feito pela outra empresa (um ou agrupado) e o ressarcimento gravam nas DUAS empresas, pela AUTORIZAÇÃO
// VINCULADA (finalidade INTERCOMPANY: mesma pessoa com aprovar + aplicar + registrar_intercompany nas duas, segundo fator recente,
// sessão de até 120 s presa à chave da operação, auditoria no banco). Tudo numa transação: ou grava nas duas, ou em nenhuma.
// O que estas ações NUNCA fazem: criar movimentação bancária, receita ou faturamento (o ressarcimento não é venda), ajustar
// diferença sozinhas (diferença residual exige justificativa e continua visível) ou ligar um movimento do extrato duas vezes.
import { ACAO, CODIGO, ErroFinanceiro } from "../financeiro-v2/index.js";

// Mesmas conversões de despesasCompartilhadasHttp.js (cópia local: evita importação circular com o mapa de ações).
const NENHUM = "00000000-0000-4000-8000-000000000000";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (v) => (typeof v === "string" && UUID.test(v) ? v.toLowerCase() : NENHUM);
const recusar = (mensagem, campo) => { throw new ErroFinanceiro(CODIGO.ENTRADA_INVALIDA, mensagem, campo ? { campo } : {}); };
/** Valor em REAIS como texto ("1.234,56"). Número cru é recusado: 1000 poderia ser lido como R$ 1.000 ou R$ 10,00. */
const centavos = (v, campo) => {
  if (typeof v !== "string") recusar("Envie o valor como texto em reais (ex.: 1.234,56).", campo);
  const t = v.trim().replace(/\./g, ""); const m = /^(\d{1,9})(?:,(\d{1,2}))?$/.exec(t);
  return m ? Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0")) : recusar("Valor inválido (use o formato 1.234,56).", campo);
};
const opcional = (v) => (v === undefined || v === null || String(v).trim() === "" ? undefined : v);
const lista = (v, campo, max) => (Array.isArray(v) && v.length >= 1 && v.length <= max ? v : recusar(`Informe de 1 a ${max} itens.`, campo));
/**
 * Itens marcados na tela (caixas de marcar): "id:centavos,id:centavos". Os centavos vêm do SALDO que o servidor mostrou
 * (não são digitados); o total do banco é digitado à parte e o núcleo confere que fecha com a soma.
 */
const marcados = (v, campo, max = 60) => {
  if (typeof v !== "string" || !v.trim()) recusar("Marque ao menos um item.", campo);
  const partes = v.split(",").map((x) => x.trim()).filter(Boolean);
  if (partes.length > max) recusar(`No máximo ${max} itens.`, campo);
  return partes.map((x) => { const m = /^([0-9a-f-]{36}):(\d{1,12})$/i.exec(x); return m && UUID.test(m[1]) ? { id: m[1].toLowerCase(), centavos: Number(m[2]) } : recusar("Item marcado inválido.", campo); });
};

/** A outra empresa (escolhida entre as que a pessoa acessa; a autoridade do banco confere) — nunca a própria sessão. */
function outraEmpresa(c, b) {
  const outra = { organizacaoId: id(b.outraOrganizacao), unidadeId: id(b.outraUnidade) };
  if (outra.organizacaoId === NENHUM || outra.unidadeId === NENHUM) recusar("Escolha a outra empresa.", "outraUnidade");
  if (outra.unidadeId === c.unidadeId) recusar("A outra empresa não pode ser a própria unidade da sessão.", "outraUnidade");
  return outra;
}
const chaveDe = (b) => (typeof b.chave === "string" && b.chave.trim().length >= 8 && b.chave.length <= 180 ? b.chave.trim() : recusar("Chave da operação ausente ou inválida (gerada pelo formulário).", "chave"));

/**
 * Executa nas duas empresas pela autorização vinculada. `estaDeve` diz o papel da empresa da SESSÃO:
 * true → ela é a DEVEDORA (a outra pagou por ela / ela devolve); false → ela é a CREDORA (pagou pela outra / recebe).
 */
async function nasDuas(extra, c, outra, chave, estaDeve, fn) {
  if (!extra?.vinculada) throw new ErroFinanceiro(CODIGO.PERMISSAO_INSUFICIENTE, "Gravar nas duas empresas exige a autorização vinculada.", { motivo: "SEM_AUTORIZACAO_VINCULADA" });
  const v = await extra.vinculada({ ...outra, chave, finalidade: "INTERCOMPANY" });
  return v.executar(() => (estaDeve ? fn(v.nucleo, c, v.ctx) : fn(v.nucleo, v.ctx, c)));
}
const papelDe = (b, devedora, credora) => (b.papel === devedora ? true : b.papel === credora ? false : recusar(`Papel inválido: use ${devedora} ou ${credora}.`, "papel"));
const nomes = (b, estaDeve) => {
  const esta = String(b.nomeEsta ?? "").trim(); const outra = String(b.nomeOutra ?? "").trim();
  return estaDeve ? { nomeDevedora: esta, nomeCredora: outra } : { nomeDevedora: outra, nomeCredora: esta };
};

const CAMPOS_EMPRESAS = ["papel", "outraOrganizacao", "outraUnidade", "nomeEsta", "nomeOutra", "chave"];

export const CONSULTAS_INTEREMPRESAS = Object.freeze({
  /** Painel: quanto cada empresa deve à outra (por empresa), origem de cada dívida, divergências residuais e histórico. */
  // + contas a pagar EM ABERTO desta empresa (para registrar "a outra empresa pagou estas contas"; a privacidade salarial é a da consulta de
  // contas a pagar: conta de colaborador sem nome para quem não vê Colaboradores). Até 500 contas (5 páginas).
  "/interempresas": async (n, c, p) => {
    const painel = await n.consultarContasEntreEmpresas(c, { incluirLiquidadas: p.incluirLiquidadas !== "0" });
    const abertas = [];
    for (let pagina = 1; pagina <= 5; pagina += 1) {
      const r = await n.consultarContasAPagar(c, { pagina, tamanho: 100 });
      abertas.push(...(r.itens ?? []).filter((t) => (t.saldoCentavos ?? 0) > 0 && !["QUITADA", "CANCELADA"].includes(t.situacao)));
      if (pagina >= (r.paginas ?? 1)) break;
    }
    const contasAbertas = abertas.map((t) => ({ id: t.id, descricao: t.descricao ?? null, fornecedor: t.fornecedor?.nome ?? null, vencimento: t.vencimento ?? null, saldoCentavos: t.saldoCentavos, competencia: t.competencia ?? null }));
    // movimentos do extrato DESTA empresa ainda livres (para ligar sem duplicar) e o demonstrativo do período (exportado em CSV na tela)
    const saidasLivres = await n.movimentosLivresParaEntreEmpresas(c, { sentido: "SAIDA" });
    const entradasLivres = await n.movimentosLivresParaEntreEmpresas(c, { sentido: "ENTRADA" });
    const demonstrativo = await n.demonstrativoEntreEmpresas(c, { ...(opcional(p.inicio) ? { inicio: p.inicio } : {}), ...(opcional(p.fim) ? { fim: p.fim } : {}) });
    return { ...painel, contasAbertas, saidasLivres: saidasLivres.itens, entradasLivres: entradasLivres.itens, demonstrativo };
  },
  /** Demonstrativo por período e contraparte, com saldo corrente; o navegador exporta em CSV. */
  "/interempresas/demonstrativo": (n, c, p) => n.demonstrativoEntreEmpresas(c, {
    ...(opcional(p.inicio) ? { inicio: p.inicio } : {}), ...(opcional(p.fim) ? { fim: p.fim } : {}), ...(opcional(p.contraparte) ? { contraparteUnidadeId: id(p.contraparte) } : {}),
  }),
  /** Movimentos do extrato DESTA empresa ainda livres (não alocados), para ligar sem duplicar pagamento. */
  "/interempresas/movimentos-livres": (n, c, p) => n.movimentosLivresParaEntreEmpresas(c, {
    sentido: p.sentido === "ENTRADA" ? "ENTRADA" : "SAIDA", ...(opcional(p.valor) ? { valorCentavos: centavos(p.valor, "valor") } : {}),
  }),
});

export const ESCRITAS_INTEREMPRESAS = Object.freeze({
  // Uma conta paga pela outra empresa. papel: ESTA_DEVE (a conta é desta empresa; a outra pagou) | ESTA_PAGOU (esta pagou a conta da outra).
  "/interempresas/pagamento": { campos: [...CAMPOS_EMPRESAS, "conta", "valor", "dataPagamento", "descricao", "vencimentoReembolso", "saidaDoExtrato"],
    entreEmpresas: true, sensivel: () => ACAO.REGISTRAR_INTERCOMPANY,
    fazer: (n, c, b, extra) => {
      const estaDeve = papelDe(b, "ESTA_DEVE", "ESTA_PAGOU"); const outra = outraEmpresa(c, b); const chave = chaveDe(b);
      const entrada = { obrigacaoId: id(b.conta), valorCentavos: centavos(b.valor, "valor"), dataPagamento: b.dataPagamento, descricao: b.descricao,
        ...(opcional(b.vencimentoReembolso) ? { vencimentoReembolso: b.vencimentoReembolso } : {}), ...nomes(b, estaDeve), chave,
        ...(opcional(b.saidaDoExtrato) ? { movimentacaoCredoraId: id(b.saidaDoExtrato) } : {}) };
      return nasDuas(extra, c, outra, chave, estaDeve, (nv, cD, cC) => nv.registrarPagamentoPorOutraEmpresa(cD, cC, entrada));
    } },
  // Um único pagamento (uma saída do banco) quitando várias contas da outra empresa.
  "/interempresas/pagamento-agrupado": { campos: [...CAMPOS_EMPRESAS, "itens", "contasMarcadas", "total", "dataPagamento", "descricao", "vencimentoReembolso", "comprovante", "saidaDoExtrato"],
    entreEmpresas: true, sensivel: () => ACAO.REGISTRAR_INTERCOMPANY,
    fazer: (n, c, b, extra) => {
      const estaDeve = papelDe(b, "ESTA_DEVE", "ESTA_PAGOU"); const outra = outraEmpresa(c, b); const chave = chaveDe(b);
      const itens = b.itens === undefined && b.contasMarcadas !== undefined
        ? marcados(b.contasMarcadas, "contasMarcadas").map((x) => ({ obrigacaoId: x.id, valorCentavos: x.centavos }))
        : lista(b.itens, "itens", 60).map((it, i) => {
          if (!it || typeof it !== "object" || Object.keys(it).some((k) => !["conta", "valor", "descricao"].includes(k))) recusar("Item com campos que não são aceitos.", `itens[${i}]`);
          return { obrigacaoId: id(it.conta), valorCentavos: centavos(it.valor, `itens[${i}].valor`), ...(opcional(it.descricao) ? { descricao: it.descricao } : {}) };
        });
      const entrada = { itens, totalCentavos: centavos(b.total, "total"), dataPagamento: b.dataPagamento, descricao: b.descricao, ...nomes(b, estaDeve), chave,
        ...(opcional(b.vencimentoReembolso) ? { vencimentoReembolso: b.vencimentoReembolso } : {}), ...(opcional(b.comprovante) ? { comprovante: b.comprovante } : {}),
        ...(opcional(b.saidaDoExtrato) ? { movimentacaoCredoraId: id(b.saidaDoExtrato) } : {}) };
      return nasDuas(extra, c, outra, chave, estaDeve, (nv, cD, cC) => nv.registrarPagamentoAgrupadoPorOutraEmpresa(cD, cC, entrada));
    } },
  // Ressarcimento (integral ou parcial) de um ou vários vínculos. papel: ESTA_DEVOLVE (devedora) | ESTA_RECEBE (credora).
  // Os movimentos do extrato são opcionais; se o valor do banco for maior que o devido, a diferença exige justificativa e NÃO é ajustada.
  "/interempresas/reembolso": { campos: [...CAMPOS_EMPRESAS, "itens", "vinculosMarcados", "vinculo", "valor", "total", "data", "observacao", "movimentoDevedora", "movimentoCredora", "justificativaDiferenca"],
    entreEmpresas: true, sensivel: () => ACAO.REGISTRAR_INTERCOMPANY,
    fazer: (n, c, b, extra) => {
      const estaDeve = papelDe(b, "ESTA_DEVOLVE", "ESTA_RECEBE"); const outra = outraEmpresa(c, b); const chave = chaveDe(b);
      // Três formas (uma só por pedido): itens (API), vínculos marcados pelo saldo (ressarcimento integral) ou um vínculo com valor digitado (parcial).
      const formas = [b.itens, b.vinculosMarcados, b.vinculo].filter((x) => opcional(x) !== undefined).length;
      if (formas !== 1) recusar("Informe os itens de UMA forma: lista, vínculos marcados ou um vínculo com valor.", "itens");
      const itens = opcional(b.vinculo) !== undefined ? [{ vinculoId: id(b.vinculo), valorCentavos: centavos(b.valor, "valor") }]
        : b.vinculosMarcados !== undefined ? marcados(b.vinculosMarcados, "vinculosMarcados").map((x) => ({ vinculoId: x.id, valorCentavos: x.centavos }))
        : lista(b.itens, "itens", 60).map((it, i) => {
          if (!it || typeof it !== "object" || Object.keys(it).some((k) => !["vinculo", "valor"].includes(k))) recusar("Item com campos que não são aceitos.", `itens[${i}]`);
          return { vinculoId: id(it.vinculo), valorCentavos: centavos(it.valor, `itens[${i}].valor`) };
        });
      // parcial de um vínculo: o total é o próprio valor (se vier, tem de ser igual — o núcleo confere)
      const total = opcional(b.vinculo) !== undefined && opcional(b.total) === undefined ? itens[0].valorCentavos : centavos(b.total, "total");
      const entrada = { itens, totalCentavos: total, data: b.data, chave, ...(opcional(b.observacao) ? { observacao: b.observacao } : {}),
        ...(opcional(b.movimentoDevedora) ? { movimentacaoDevedoraId: id(b.movimentoDevedora) } : {}), ...(opcional(b.movimentoCredora) ? { movimentacaoCredoraId: id(b.movimentoCredora) } : {}),
        ...(opcional(b.justificativaDiferenca) ? { justificativaDiferenca: b.justificativaDiferenca } : {}) };
      return nasDuas(extra, c, outra, chave, estaDeve, (nv, cD, cC) => nv.registrarReembolsoEntreEmpresasEmLote(cD, cC, entrada));
    } },
  // Ligações com o extrato DESTA empresa (depois do registro): só a unidade da sessão; o movimento é consumido e não serve para outra baixa.
  "/interempresas/vincular-saida": { campos: ["operacao", "movimentacao"], sensivel: () => ACAO.REGISTRAR_INTERCOMPANY,
    fazer: (n, c, b) => n.vincularSaidaDaOperacaoEntreEmpresas(c, { intercompanyId: id(b.operacao), movimentacaoId: id(b.movimentacao) }) },
  "/interempresas/vincular-saida-grupo": { campos: ["grupo", "movimentacao"], sensivel: () => ACAO.REGISTRAR_INTERCOMPANY,
    fazer: (n, c, b) => n.vincularSaidaAoPagamentoAgrupado(c, { grupoChave: String(b.grupo ?? ""), movimentacaoId: id(b.movimentacao) }) },
  "/interempresas/vincular-movimento-reembolso": { campos: ["chaveReembolso", "movimentacao", "justificativaDiferenca"], sensivel: () => ACAO.REGISTRAR_INTERCOMPANY,
    fazer: (n, c, b) => n.vincularMovimentoDoReembolso(c, { chave: String(b.chaveReembolso ?? ""), movimentacaoId: id(b.movimentacao), ...(opcional(b.justificativaDiferenca) ? { justificativaDiferenca: b.justificativaDiferenca } : {}) }) },
});
