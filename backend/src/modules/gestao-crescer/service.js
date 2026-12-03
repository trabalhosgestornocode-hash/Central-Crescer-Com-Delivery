// Gestão Crescer — serviço. Toda escrita passa por uma função do banco (registro + histórico na MESMA transação,
// com controle de versão); aqui ficam a validação dos campos, o cronograma, a prévia/aplicação da planilha e o
// mapeamento de erros. Nada aqui toca organizações, unidades ou o financeiro das lojas mentoradas.

import { ApiError } from "../../shared/ApiError.js";
import { lerRelatorio } from "./leitor.js";
import { categoriaSituacao } from "./situacao.js";

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RE_DATA = /^\d{4}-\d{2}-\d{2}$/;
const MAX_ARQUIVO = 5 * 1024 * 1024;

export const ENTIDADES = Object.freeze(["cliente", "contrato", "empresa", "parcela", "despesa", "conferencia"]);

// ---------------------------------------------------------------------------------------------------------------------
// Erros do banco → mensagens para a equipe
// ---------------------------------------------------------------------------------------------------------------------
function falha(error) {
  const msg = String(error?.message ?? "");
  if (/GC_CONFLITO/.test(msg)) return new ApiError(409, "Este registro foi alterado por outra pessoa enquanto você editava. Os dados foram recarregados; confira e salve de novo.", { codigo: "GC_CONFLITO" });
  if (/GC_NAO_ENCONTRADO/.test(msg)) return ApiError.notFound("Registro não encontrado (pode ter sido excluído).", { codigo: "GC_NAO_ENCONTRADO" });
  if (/GC_CAMPO_INVALIDO|GC_CAMPOS_INVALIDOS|GC_ENTIDADE_INVALIDA/.test(msg)) return ApiError.badRequest("Campos inválidos para este registro.", { codigo: "GC_CAMPOS_INVALIDOS" });
  if (/GC_IMPORTACAO_INCONSISTENTE/.test(msg)) return ApiError.badRequest("A importação ficou inconsistente e nada foi gravado. Gere a prévia de novo.", { codigo: "GC_IMPORTACAO_INCONSISTENTE" });
  if (error?.code === "23503") return ApiError.badRequest("O registro de referência não existe mais.", { codigo: "GC_REFERENCIA" });
  if (error?.code === "23514" || error?.code === "22P02" || error?.code === "22007" || error?.code === "22008") return ApiError.badRequest("Algum valor está fora do formato aceito.", { codigo: "GC_VALOR_INVALIDO" });
  if (/does not exist|schema cache|could not find/i.test(msg)) return new ApiError(503, "A Gestão Crescer ainda não está instalada neste ambiente (migration 176 não aplicada).", { codigo: "GC_NAO_INSTALADO" });
  return ApiError.internal("Falha ao acessar a Gestão Crescer.");
}
const unico = (d) => (Array.isArray(d) && d.length === 1 && d[0] && typeof d[0] === "object" && !Array.isArray(d[0]) ? d[0] : d);
async function rpc(deps, nome, params) {
  const { data, error } = await deps.supabase.rpc(nome, params);
  if (error) throw falha(error);
  return unico(data);
}

// ---------------------------------------------------------------------------------------------------------------------
// Validação dos campos (o banco confere de novo com checks)
// ---------------------------------------------------------------------------------------------------------------------
const vazio = (v) => v == null || (typeof v === "string" && v.trim() === "");
function texto(v, nome, max, { obrigatorio = false, preservar = false } = {}) {
  if (vazio(v)) { if (obrigatorio) throw ApiError.badRequest(`${nome} é obrigatório.`); return null; }
  if (typeof v !== "string" && typeof v !== "number") throw ApiError.badRequest(`${nome} inválido.`);
  const s = preservar ? String(v) : String(v).trim();
  if (s.length > max) throw ApiError.badRequest(`${nome}: no máximo ${max} caracteres.`);
  return s;
}
function data(v, nome) {
  if (vazio(v)) return null;
  const s = String(v).trim();
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  const isoS = br ? `${br[3]}-${br[2].padStart(2, "0")}-${br[1].padStart(2, "0")}` : s;
  const dt = RE_DATA.test(isoS) ? new Date(`${isoS}T00:00:00Z`) : null;
  if (!dt || Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== isoS) throw ApiError.badRequest(`${nome} inválida (use DD/MM/AAAA).`);
  return isoS;
}
/** Aceita número ou texto brasileiro ("1.234,56", "R$ 2.000"). */
export function dinheiro(v, nome, { obrigatorio = false, negativo = false } = {}) {
  if (vazio(v)) { if (obrigatorio) throw ApiError.badRequest(`${nome} é obrigatório.`); return null; }
  let n;
  if (typeof v === "number") n = v;
  else {
    let s = String(v).replace(/R\$|\s/g, "");
    if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
    else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
    n = /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
  }
  if (!Number.isFinite(n) || Math.abs(n) >= 1e12) throw ApiError.badRequest(`${nome} inválido.`);
  if (n < 0 && !negativo) throw ApiError.badRequest(`${nome} não pode ser negativo.`);
  return Math.round(n * 100) / 100;
}
function inteiro(v, nome, min, max) {
  if (vazio(v)) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw ApiError.badRequest(`${nome} inválido.`);
  return n;
}
function uuid(v, nome) {
  if (typeof v !== "string" || !RE_UUID.test(v)) throw ApiError.badRequest(`${nome} inválido.`, { codigo: "ID_INVALIDO" });
  return v.toLowerCase();
}
function cnpj(v) {
  if (vazio(v)) return null;
  const d = String(v).replace(/\D/g, "");
  if (d.length !== 14) throw ApiError.badRequest("CNPJ deve ter 14 dígitos.");
  return d;
}
function mes(v, nome = "Mês de referência") {
  const m = /^(\d{4})-(\d{2})(?:-01)?$/.exec(String(v ?? "").trim());
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw ApiError.badRequest(`${nome} inválido (use AAAA-MM).`);
  return `${m[1]}-${m[2]}-01`;
}

const CAMPOS = {
  cliente: { nome: (v) => texto(v, "Nome do cliente", 200, { obrigatorio: true }), observacao: (v) => texto(v, "Observação", 2000) },
  contrato: {
    cliente_id: (v) => uuid(v, "Cliente"), descricao: (v) => texto(v, "Descrição do contrato", 500, { obrigatorio: true }),
    data_contrato: (v) => data(v, "Data do contrato"), qtd_lojas: (v) => inteiro(v, "Quantidade de lojas", 0, 1000),
    valor_contratado: (v) => dinheiro(v, "Valor contratado"), observacao: (v) => texto(v, "Observação", 2000),
  },
  empresa: {
    contrato_id: (v) => uuid(v, "Contrato"), razao_social: (v) => texto(v, "Razão social", 300, { obrigatorio: true }),
    cnpj, observacao: (v) => texto(v, "Observação", 2000), ordem: (v) => inteiro(v, "Ordem", 0, 10000) ?? 0,
  },
  parcela: {
    empresa_id: (v) => uuid(v, "Empresa"), numero: (v) => inteiro(v, "Número da parcela", 0, 600), total: (v) => inteiro(v, "Total de parcelas", 0, 600),
    vencimento: (v) => data(v, "Vencimento"), vencimento_texto: (v) => texto(v, "Vencimento (texto)", 200),
    valor: (v) => dinheiro(v, "Valor", { obrigatorio: true, negativo: true }), situacao: (v) => texto(v, "Situação", 200, { preservar: true }),
    data_pagamento: (v) => data(v, "Data de pagamento"), observacao: (v) => texto(v, "Observação", 2000),
  },
  despesa: {
    mes: (v) => mes(v), descricao: (v) => texto(v, "Descrição", 300, { obrigatorio: true }),
    valor_estimado: (v) => dinheiro(v, "Valor estimado", { obrigatorio: true }), valor_pago: (v) => dinheiro(v, "Valor pago"),
    situacao: (v) => texto(v, "Situação", 200, { preservar: true }), observacao: (v) => texto(v, "Observação", 2000),
  },
  conferencia: {
    status: (v) => { if (!["pendente", "conferida"].includes(v)) throw ApiError.badRequest("Status inválido."); return v; },
    observacao: (v) => texto(v, "Observação", 2000),
  },
};
const OBRIGATORIOS_CRIACAO = { cliente: ["nome"], contrato: ["cliente_id", "descricao"], empresa: ["contrato_id", "razao_social"], parcela: ["empresa_id", "valor"], despesa: ["mes", "descricao", "valor_estimado"] };

export function validarCampos(entidade, corpo, { criacao = false } = {}) {
  const regras = CAMPOS[entidade];
  if (!regras) throw ApiError.notFound("Tipo de registro desconhecido.");
  const campos = {};
  for (const [k, v] of Object.entries(corpo?.campos ?? {})) {
    if (!regras[k]) throw ApiError.badRequest(`Campo "${k}" não pode ser alterado aqui.`, { codigo: "GC_CAMPOS_INVALIDOS" });
    campos[k] = regras[k](v);
  }
  if (criacao) for (const k of OBRIGATORIOS_CRIACAO[entidade] ?? []) if (campos[k] == null) campos[k] = regras[k](undefined);
  if (!Object.keys(campos).length) throw ApiError.badRequest("Nada para salvar.");
  return campos;
}

/** Linha devolvida à tela: parcelas levam a categoria da situação informada. */
const enriquecer = (entidade, linha) => (entidade === "parcela" && linha ? { ...linha, categoria: categoriaSituacao(linha.situacao) } : linha);

// ---------------------------------------------------------------------------------------------------------------------
// Leitura e escrita
// ---------------------------------------------------------------------------------------------------------------------
export async function dados(deps) {
  const d = await rpc(deps, "gc_dados", {});
  return { ...d, parcelas: (d.parcelas ?? []).map((p) => enriquecer("parcela", p)) };
}

export async function salvar({ entidade, id = null, corpo, autor }, deps) {
  if (!ENTIDADES.includes(entidade)) throw ApiError.notFound("Tipo de registro desconhecido.");
  if (entidade === "conferencia" && !id) throw ApiError.badRequest("Conferências nascem da importação.");
  const criacao = !id;
  const campos = validarCampos(entidade, corpo, { criacao });
  const versao = criacao ? null : inteiro(corpo?.versao, "Versão", 1, 1e9);
  if (!criacao && versao == null) throw ApiError.badRequest("Versão obrigatória para editar.");
  const linha = await rpc(deps, "gc_salvar", { p_entidade: entidade, p_id: criacao ? null : uuid(id, "id"), p_campos: campos, p_versao: versao, p_ator: autor?.id ?? null, p_ator_nome: autor?.nome ?? autor?.email ?? null });
  return enriquecer(entidade, linha);
}

export async function excluir({ entidade, id, versao, autor }, deps) {
  if (!ENTIDADES.includes(entidade) || entidade === "conferencia") throw ApiError.notFound("Tipo de registro desconhecido.");
  const v = inteiro(versao, "Versão", 1, 1e9);
  if (v == null) throw ApiError.badRequest("Versão obrigatória para excluir.");
  return rpc(deps, "gc_excluir", { p_entidade: entidade, p_id: uuid(id, "id"), p_versao: v, p_ator: autor?.id ?? null, p_ator_nome: autor?.nome ?? autor?.email ?? null });
}

const somarMeses = (isoD, n, diaFixo) => {
  const [a, m, d] = isoD.split("-").map(Number);
  const alvoAno = a + Math.floor((m - 1 + n) / 12);
  const alvoMes = ((m - 1 + n) % 12) + 1;
  const ultimo = new Date(Date.UTC(alvoAno, alvoMes, 0)).getUTCDate();
  const dia = Math.min(diaFixo ?? d, ultimo);
  return `${alvoAno}-${String(alvoMes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
};

/**
 * Cronograma mensal: N parcelas a partir do 1º vencimento (mesmo dia nos meses seguintes; dia 31 vira o último dia do
 * mês). Valor por parcela OU valor total (dividido em centavos; a diferença de arredondamento vai na última parcela).
 */
export function cronogramaPrevisto(corpo) {
  const quantidade = inteiro(corpo?.quantidade, "Quantidade de parcelas", 1, 240);
  if (quantidade == null) throw ApiError.badRequest("Quantidade de parcelas é obrigatória.");
  const primeiro = data(corpo?.primeiroVencimento, "Primeiro vencimento");
  if (!primeiro) throw ApiError.badRequest("Primeiro vencimento é obrigatório.");
  const porParcela = dinheiro(corpo?.valorParcela, "Valor da parcela");
  const total = dinheiro(corpo?.valorTotal, "Valor total");
  if ((porParcela == null) === (total == null)) throw ApiError.badRequest("Informe o valor da parcela OU o valor total.");
  const inicio = inteiro(corpo?.numeroInicial, "Número inicial", 1, 600) ?? 1;
  const totalParcelas = inteiro(corpo?.totalParcelas, "Total de parcelas", 1, 600) ?? (inicio - 1 + quantidade);
  const diaFixo = Number(primeiro.slice(8, 10));
  const centTotal = total != null ? Math.round(total * 100) : null;
  const base = centTotal != null ? Math.floor(centTotal / quantidade) : Math.round(porParcela * 100);
  return Array.from({ length: quantidade }, (_, i) => ({
    numero: inicio + i, total: totalParcelas, vencimento: somarMeses(primeiro, i, diaFixo),
    valor: (i === quantidade - 1 && centTotal != null ? centTotal - base * (quantidade - 1) : base) / 100,
  }));
}

export async function inserirParcelas({ empresaId, corpo, autor }, deps) {
  const lista = corpo?.cronograma ? cronogramaPrevisto(corpo.cronograma) : Array.isArray(corpo?.parcelas) ? corpo.parcelas : null;
  if (!lista?.length) throw ApiError.badRequest("Nenhuma parcela informada.");
  if (lista.length > 240) throw ApiError.badRequest("No máximo 240 parcelas por vez.");
  const parcelas = lista.map((p) => { const { empresa_id: _e, ...c } = validarCampos("parcela", { campos: { ...p, empresa_id: empresaId } }, { criacao: true }); return c; });
  const r = await rpc(deps, "gc_inserir_parcelas", { p_empresa_id: uuid(empresaId, "Empresa"), p_parcelas: parcelas, p_ator: autor?.id ?? null, p_ator_nome: autor?.nome ?? autor?.email ?? null });
  return { parcelas: (r.parcelas ?? []).map((p) => enriquecer("parcela", p)) };
}

export async function copiarDespesas({ corpo, autor }, deps) {
  const de = mes(corpo?.de, "Mês de origem"); const para = mes(corpo?.para, "Mês de destino");
  if (de === para) throw ApiError.badRequest("Escolha meses diferentes.");
  return rpc(deps, "gc_copiar_despesas", { p_de: de, p_para: para, p_ator: autor?.id ?? null, p_ator_nome: autor?.nome ?? autor?.email ?? null });
}

export async function historico({ entidade, id }, deps) {
  if (![...ENTIDADES, "importacao"].includes(entidade)) throw ApiError.notFound("Tipo de registro desconhecido.");
  const { data: linhas, error } = await deps.supabase.from("gc_historico").select("id, entidade, entidade_id, acao, antes, depois, ator_nome, em")
    .eq("entidade", entidade).eq("entidade_id", uuid(id, "id")).order("id", { ascending: false }).limit(100);
  if (error) throw falha(error);
  return linhas ?? [];
}

// ---------------------------------------------------------------------------------------------------------------------
// Importação da planilha (prévia → aplicação)
// ---------------------------------------------------------------------------------------------------------------------
function decodificar(corpo) {
  const nome = texto(corpo?.arquivoNome, "Nome do arquivo", 255, { obrigatorio: true });
  if (!/\.xlsx$/i.test(nome)) throw ApiError.badRequest("Envie a planilha no formato .xlsx.");
  if (typeof corpo?.conteudoBase64 !== "string" || !corpo.conteudoBase64) throw ApiError.badRequest("Arquivo ausente.");
  const buffer = Buffer.from(corpo.conteudoBase64, "base64");
  if (!buffer.length || buffer.length > MAX_ARQUIVO) throw ApiError.badRequest("Arquivo vazio ou maior que 5 MB.");
  return { nome, buffer };
}
const mesOpcional = (v) => (vazio(v) ? null : mes(v).slice(0, 7));

export async function previaImportacao({ corpo }, deps) {
  const { nome, buffer } = decodificar(corpo);
  const lido = lerRelatorio(buffer, { arquivoNome: nome, mesDespesas: mesOpcional(corpo?.mesDespesas) });
  const atual = await rpc(deps, "gc_dados", {});
  const existentes = new Set(["clientes", "contratos", "empresas", "parcelas", "despesas", "conferencias"].flatMap((k) => (atual[k] ?? []).map((x) => x.origem_chave).filter(Boolean)));
  // (Registros importados e depois EXCLUÍDOS também não voltam na aplicação — ON CONFLICT no banco —, mas a prévia só
  //  enxerga os ativos; por isso "novos" pode superestimar nesse caso raro.)
  const novos = {};
  for (const k of ["clientes", "contratos", "empresas", "parcelas", "despesas", "conferencias"]) {
    novos[k] = lido[k].filter((x) => !existentes.has(x.chave)).length;
  }
  const jaImportado = (atual.importacoes ?? []).find((i) => i.arquivo_sha256 === lido.arquivo.sha256) ?? null;
  const contratos = lido.contratos.map((c) => {
    const emps = lido.empresas.filter((e) => e.contratoChave === c.chave);
    return {
      cliente: lido.clientes.find((x) => x.chave === c.clienteChave)?.nome, descricao: c.descricao, celula: c.origem.celula,
      dataContrato: c.data_contrato, lojas: c.qtd_lojas, valorContratado: c.valor_contratado,
      empresas: emps.map((e) => { const ps = lido.parcelas.filter((p) => p.empresaChave === e.chave); return { razaoSocial: e.razao_social, cnpj: e.cnpj, parcelas: ps.length, soma: Math.round(ps.reduce((s, p) => s + p.valor * 100, 0)) / 100 }; }),
    };
  });
  return {
    arquivo: lido.arquivo, leitorVersao: lido.leitorVersao, resumo: lido.resumo, avisos: lido.avisos,
    conferencias: lido.conferencias.map(({ chave: _c, ...x }) => x), contratos,
    despesas: lido.despesas.map((d) => ({ descricao: d.descricao, valor: d.valor_estimado, mes: d.mes.slice(0, 7), celula: d.origem.celula })),
    novos, jaImportado: jaImportado ? { em: jaImportado.created_at, por: jaImportado.ator_nome } : null,
  };
}

export async function aplicarImportacao({ corpo, autor, req }, deps) {
  const { nome, buffer } = decodificar(corpo);
  const lido = lerRelatorio(buffer, { arquivoNome: nome, mesDespesas: mesOpcional(corpo?.mesDespesas) });
  if (corpo?.arquivoSha256 !== lido.arquivo.sha256) throw ApiError.badRequest("O arquivo mudou desde a prévia. Gere a prévia novamente.", { codigo: "PREVIA_DESATUALIZADA" });
  const semCategoria = ({ categoria: _c, ...x }) => x;
  const r = await rpc(deps, "gc_aplicar_importacao", {
    p: {
      arquivo: { nome, sha256: lido.arquivo.sha256, leitorVersao: lido.leitorVersao },
      resumo: { contagens: lido.resumo.contagens, totais: lido.resumo.totais, conferenciaQuadro: lido.resumo.conferenciaQuadro, avisos: lido.avisos.length },
      clientes: lido.clientes, contratos: lido.contratos, empresas: lido.empresas, parcelas: lido.parcelas.map(semCategoria), despesas: lido.despesas, conferencias: lido.conferencias,
    },
    p_ator: autor?.id ?? null, p_ator_nome: autor?.nome ?? autor?.email ?? null,
  });
  await deps.auditar?.({ acao: "gestao_crescer.importacao_aplicada", atorId: autor?.id, atorEmail: autor?.email, perfilId: autor?.perfilId,
    entidade: "gc_importacoes", entidadeId: r.importacaoId, detalhes: { arquivo: nome, sha256: lido.arquivo.sha256, criados: r.criados, jaExistiam: r.jaExistiam }, ip: req?.ip });
  return r;
}
