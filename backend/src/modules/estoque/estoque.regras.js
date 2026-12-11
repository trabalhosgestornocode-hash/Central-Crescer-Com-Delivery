// Estoque 2.0 — regras PURAS (sem banco): validação de entrada, tradução dos erros do PostgreSQL, contagem cega e
// resumo de inventário. Quem garante consistência é o banco (167–170); aqui só se recusa cedo e se explica bem.
import { ApiError } from "../../shared/ApiError.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ehUuid = (v) => typeof v === "string" && UUID.test(v);

/** Tipos de lançamento que a API aceita (saida_venda NÃO: baixa por vendas está desligada nesta entrega). */
export const TIPOS_MOVIMENTO = Object.freeze({
  entrada_fornecedor: { rotulo: "Entrada de compra", sinal: 1, origem: "compra", justificativa: false, aprovar: false },
  entrada_manual: { rotulo: "Entrada avulsa", sinal: 1, origem: "manual", justificativa: false, aprovar: false },
  perda: { rotulo: "Perda", sinal: -1, origem: "perda", justificativa: true, aprovar: false },
  vencimento: { rotulo: "Vencimento", sinal: -1, origem: "perda", justificativa: true, aprovar: false },
  consumo_interno: { rotulo: "Consumo interno", sinal: -1, origem: "manual", justificativa: true, aprovar: false },
  ajuste_manual: { rotulo: "Ajuste manual", sinal: 0, origem: "ajuste", justificativa: true, aprovar: true },
});
export const UNIDADES = Object.freeze(["g", "kg", "ml", "l", "un", "fatia", "porcao", "folha"]);
const FAMILIA = { g: "massa", kg: "massa", ml: "volume", l: "volume" };

/** A unidade informada converte para a do insumo? (mesma regra de fn_estoque_converter) */
export function unidadeCompativel(informada, doInsumo) {
  const a = String(informada ?? "").toLowerCase(); const b = String(doInsumo ?? "").toLowerCase();
  if (!a || !b) return false;
  if (a === b) return true;
  return !!FAMILIA[a] && FAMILIA[a] === FAMILIA[b];
}

/** Número em formato brasileiro ou JS ("1.234,5" | "0,125" | 2.5). NaN quando inválido. */
export function numero(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : NaN;
  const t = String(v ?? "").trim();
  if (!t) return NaN;
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) ? n : NaN;
}

/** Chave de idempotência vinda do cliente (o formulário gera uma por envio; reenvio usa a mesma). */
export function chaveValida(c) {
  return typeof c === "string" && /^[A-Za-z0-9:_.-]{8,120}$/.test(c);
}

/**
 * Valida e normaliza um lançamento manual. Lança ApiError 400/403. Retorna o payload para fn_estoque_movimentar.
 * @param {object} body
 * @param {{ podeAprovar: boolean }} ctx
 */
export function validarMovimento(body, { podeAprovar }) {
  const b = body ?? {};
  const tipo = String(b.tipo ?? "");
  const def = TIPOS_MOVIMENTO[tipo];
  if (!def) throw ApiError.badRequest("Tipo de lançamento inválido.", { tipos: Object.keys(TIPOS_MOVIMENTO) });
  if (def.aprovar && !podeAprovar) throw ApiError.forbidden("Ajuste manual exige a permissão de aprovar no estoque.");
  if (!ehUuid(b.insumo_id)) throw ApiError.badRequest("Escolha o insumo.");
  if (!ehUuid(b.local_id)) throw ApiError.badRequest("Escolha o local.");
  const q = numero(b.quantidade);
  if (!Number.isFinite(q) || q === 0) throw ApiError.badRequest("Informe a quantidade.");
  if (def.sinal !== 0 && q < 0) throw ApiError.badRequest("A quantidade é sempre positiva; o tipo define se entra ou sai.");
  const unidade = b.unidade == null || b.unidade === "" ? null : String(b.unidade).toLowerCase();
  if (unidade && !UNIDADES.includes(unidade)) throw ApiError.badRequest("Unidade de medida inválida.");
  let custo = null;
  if (b.custo_unitario != null && b.custo_unitario !== "") {
    custo = numero(b.custo_unitario);
    if (!Number.isFinite(custo) || custo < 0) throw ApiError.badRequest("Custo unitário inválido.");
    if (def.sinal < 0) throw ApiError.badRequest("Saídas são valorizadas pelo custo médio; não informe custo.");
  }
  const justificativa = String(b.justificativa ?? "").trim();
  if (def.justificativa && justificativa.length < 3) throw ApiError.badRequest("Informe a justificativa.");
  if (!chaveValida(b.chave)) throw ApiError.badRequest("Envio sem identificador. Recarregue a tela e tente de novo.");
  let dataEvento = null;
  if (b.data_evento) {
    const d = new Date(b.data_evento);
    if (Number.isNaN(d.getTime())) throw ApiError.badRequest("Data do evento inválida.");
    if (d.getTime() > Date.now() + 5 * 60e3) throw ApiError.badRequest("A data do evento não pode estar no futuro.");
    dataEvento = d.toISOString();
  }
  if (b.fornecedor_id != null && b.fornecedor_id !== "" && !ehUuid(b.fornecedor_id)) throw ApiError.badRequest("Fornecedor inválido.");
  return {
    tipo, origem: def.origem, insumo_id: b.insumo_id, local_id: b.local_id, quantidade: q, unidade, custo_unitario: custo,
    justificativa: justificativa || null, chave: b.chave, data_evento: dataEvento,
    fornecedor_id: b.fornecedor_id || null, documento: b.documento ? String(b.documento).trim().slice(0, 120) : null,
  };
}

// Erros levantados pelas funções do banco ("CODIGO: detalhe") -> status HTTP + mensagem para a pessoa.
const ERROS = {
  ESTOQUE_NAO_ATIVADO: [409, "O estoque ainda não foi ativado nesta unidade."],
  ESTOQUE_SEM_LOCAL: [400, "Cadastre ao menos um local de armazenamento."],
  ESTOQUE_SEM_INVENTARIO_INICIAL: [409, "O saldo só fica disponível depois do inventário inicial aprovado."],
  INVENTARIO_INICIAL_JA_APLICADO: [409, "O inventário inicial desta unidade já existe."],
  INVENTARIO_EM_ANDAMENTO: [409, "Já há um inventário aberto nesta unidade. Retome-o ou cancele-o."],
  INVENTARIO_SALDO_MUDOU: [409, "Houve movimento durante a contagem. Confira os itens e confirme para aplicar."],
  INVENTARIO_SEM_ITENS: [400, "O escopo escolhido não tem insumos ativos."],
  INVENTARIO_NAO_ACEITA_CONTAGEM: [409, "Este inventário não aceita contagem agora."],
  HA_RECONTAGEM_PENDENTE: [409, "Ainda há itens aguardando recontagem."],
  NADA_CONTADO: [400, "Conte ao menos um item antes de enviar para revisão."],
  ESCOPO_OBRIGATORIO: [400, "Inventário parcial precisa de categoria, local ou lista de insumos."],
  CUSTO_SO_NO_INVENTARIO_INICIAL: [400, "Custo só é informado no inventário inicial."],
  VERSAO_DESATUALIZADA: [409, "Alguém alterou este inventário. Recarregue para ver a versão atual."],
  STATUS_INVALIDO: [409, "Esta ação não vale para a situação atual do inventário."],
  ESTOQUE_NEGATIVO: [422, "O saldo ficaria negativo. Confira a quantidade ou registre a entrada antes."],
  IDEMPOTENCIA_CONFLITO: [409, "Este envio já foi registrado com outro conteúdo. Recarregue a tela."],
  JA_ESTORNADA: [409, "Este lançamento já foi estornado."],
  ESTORNO_DE_ESTORNO: [409, "Um estorno não pode ser estornado."],
  ESTORNE_A_TRANSFERENCIA_PELO_PAR: [409, "Transferências são desfeitas com uma nova transferência no sentido contrário."],
  TRANSFERENCIA_MESMO_LOCAL: [400, "Origem e destino precisam ser locais diferentes."],
  UNIDADE_INCOMPATIVEL: [400, "Essa unidade de medida não converte para a do insumo."],
  UNIDADE_OBRIGATORIA: [400, "Informe a unidade de medida."],
  QUANTIDADE_INVALIDA: [400, "Quantidade inválida."],
  QUANTIDADE_DEVE_SER_POSITIVA: [400, "A quantidade é sempre positiva."],
  JUSTIFICATIVA_OBRIGATORIA: [400, "Informe a justificativa."],
  CUSTO_INVALIDO: [400, "Custo inválido."],
  LOCAL_INVALIDO: [403, "Local não pertence a esta unidade."],
  LOCAL_INATIVO: [409, "Local inativo não recebe entradas."],
  INSUMO_DE_OUTRA_EMPRESA: [403, "Insumo não pertence a esta empresa."],
  FORNECEDOR_DE_OUTRA_EMPRESA: [403, "Fornecedor não pertence a esta empresa."],
  UNIDADE_DE_OUTRA_EMPRESA: [403, "Unidade não pertence a esta empresa."],
  MOVIMENTACAO_NAO_ENCONTRADA: [404, "Lançamento não encontrado."],
  INVENTARIO_NAO_ENCONTRADO: [404, "Inventário não encontrado."],
  ITEM_NAO_ENCONTRADO: [404, "Item não encontrado."],
  PERIODO_FECHADO: [409, "A data cai num período de CMV já fechado."],
  PERIODO_SOBREPOSTO: [409, "Já existe período fechado que cobre essas datas."],
  PERIODO_NAO_ENCERRADO: [400, "Só é possível fechar períodos já terminados."],
  PERIODO_INVALIDO: [400, "Período inválido."],
  BAIXA_POR_VENDA_DESABILITADA: [409, "A baixa de estoque por vendas não está habilitada."],
  CHAVE_IDEMPOTENCIA_OBRIGATORIA: [400, "Envio sem identificador. Recarregue a tela."],
  TIPO_INVALIDO: [400, "Tipo inválido."],
};

/** Converte o erro do Supabase/PostgREST em ApiError. Erro desconhecido NÃO vaza detalhe técnico. */
export function traduzirErroPg(error) {
  const msg = String(error?.message ?? "");
  const codigo = msg.match(/^([A-Z][A-Z0-9_]{3,})(?::|$)/)?.[1];
  if (codigo && ERROS[codigo]) {
    const [status, texto] = ERROS[codigo];
    return new ApiError(status, texto, { codigo });
  }
  if (error?.code === "42883" || error?.code === "42P01" || /does not exist|não existe|schema cache/i.test(msg)) {
    return new ApiError(503, "Estoque 2.0 indisponível neste ambiente (migrations 167–170 não aplicadas).", { codigo: "ESTOQUE_INDISPONIVEL" });
  }
  return new ApiError(500, "Não foi possível concluir a operação de estoque.", { codigo: "ERRO_ESTOQUE" });
}

/**
 * Contagem cega: enquanto o inventário está EM CONTAGEM e é cego, quem conta não vê o saldo do sistema nem a
 * divergência. Quem aprova vê tudo na revisão. Retorna NOVOS objetos (não muta).
 */
export function aplicarContagemCega(inventario, itens, { podeAprovar }) {
  const ocultar = inventario.contagem_cega && (inventario.status === "em_contagem" || !podeAprovar);
  return itens.map((i) => {
    const divergencia = i.quantidade_contada == null || i.saldo_sistema == null ? null : Number(i.quantidade_contada) - Number(i.saldo_sistema);
    return ocultar ? { ...i, saldo_sistema: null, divergencia: null, saldo_oculto: true } : { ...i, divergencia, saldo_oculto: false };
  });
}

/** Resumo do inventário para a tela: progresso, não contados × zero confirmado, divergências. */
export function resumoInventario(itens) {
  const r = { total: itens.length, contados: 0, zero_confirmado: 0, nao_contados: 0, recontagem: 0, com_divergencia: 0 };
  for (const i of itens) {
    if (i.situacao === "contado") r.contados += 1;
    else if (i.situacao === "zero_confirmado") r.zero_confirmado += 1;
    else if (i.situacao === "recontagem") r.recontagem += 1;
    else r.nao_contados += 1;
    if (i.divergencia != null && Math.abs(i.divergencia) > 1e-9) r.com_divergencia += 1;
  }
  r.progresso_pct = r.total ? Math.round(((r.contados + r.zero_confirmado) / r.total) * 100) : 0;
  return r;
}

/** Etapas do assistente de implantação (7). `etapa_onboarding` vem de estoque_config. */
export const ETAPAS_ONBOARDING = Object.freeze([
  { n: 1, chave: "ativar", titulo: "Ativar o estoque na unidade" },
  { n: 2, chave: "locais", titulo: "Cadastrar os locais de armazenamento" },
  { n: 3, chave: "insumos", titulo: "Conferir insumos e unidades de medida" },
  { n: 4, chave: "abrir_inventario", titulo: "Abrir o inventário inicial" },
  { n: 5, chave: "contar", titulo: "Contar (zero confirmado ≠ não contado)" },
  { n: 6, chave: "aprovar", titulo: "Revisar e aprovar: o saldo passa a valer" },
  { n: 7, chave: "operar", titulo: "Registrar entradas, perdas e transferências" },
]);

/** Remove valores monetários quando a pessoa não tem `cmv.ver`. */
export function semValores(obj) {
  if (Array.isArray(obj)) return obj.map(semValores);
  if (!obj || typeof obj !== "object") return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (/custo|valor|preco|cmv/i.test(k)) continue;
    out[k] = v && typeof v === "object" ? semValores(v) : v;
  }
  return out;
}
