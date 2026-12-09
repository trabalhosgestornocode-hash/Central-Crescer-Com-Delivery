// Adaptador POSTGRESQL da porta de persistência (contratos/repositorio.js).
//
// - Não importa driver: recebe um `pool` compatível com node-postgres ({ connect() → { query(texto, valores), release() } }).
//   Quem monta decide a conexão — e é obrigado a passar pela guarda de destino (destinoSeguro.js) antes.
// - Nenhuma fórmula financeira aqui: o adaptador grava o que o núcleo calculou; o banco confere (restrições e gatilhos).
// - Cada transação declara um TOKEN de sessão de banco emitido pela autoridade (07B). Organização, unidade e usuário vêm
//   do registro dessa sessão no banco — a aplicação não escolhe escopo por variável. O RLS isola organização + unidade.
// - Concorrência: `obter` dentro de transação reserva a linha (FOR UPDATE); toda alteração confere a versão; disputas
//   perdidas (linha alterada por outro, chave única já gravada, deadlock) fazem a operação inteira ser REEXECUTADA sobre
//   o estado novo — daí sai o resultado correto: registro repetido devolvido, saldo insuficiente recusado, etc.
// - Não existe método de exclusão, e o papel de banco da aplicação nem tem esse privilégio.
import { CODIGO, ErroFinanceiro, falhar } from "../../dominio/erros.js";
import { congelar } from "../../dominio/validacao.js";
import { ORDEM_DE_GRAVACAO, normalizarConsulta, normalizarFiltro } from "../../contratos/repositorio.js";
import { ESQUEMA, HISTORICO } from "./esquema.js";
import { criarTxEmLote } from "./txEmLote.js";

const INSTANTE = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;

/** Expressão SELECT de uma coluna, já no formato que o núcleo usa. */
function leituraDe(campo, { coluna, tipo }) {
  if (tipo === "centavos") return `${coluna}::text as "${campo}"`;
  if (tipo === "data") return `to_char(${coluna}, 'YYYY-MM-DD') as "${campo}"`;
  if (tipo === "instante") return `to_char(${coluna} at time zone 'UTC', ${INSTANTE}) as "${campo}"`;
  if (tipo === "uuids") return `${coluna}::text[] as "${campo}"`;
  if (tipo === "fonte") {
    return `case when ${coluna}_sistema is null then null else jsonb_build_object('sistema', ${coluna}_sistema, 'idExterno', ${coluna}_id_externo) end as "${campo}"`;
  }
  return `${coluna} as "${campo}"`;
}

const CONVERSAO = { centavos: "::bigint", data: "::date", instante: "::timestamptz", uuids: "::uuid[]", json: "::jsonb", uuid: "::uuid", inteiro: "::integer", bool: "::boolean", texto: "::text" };

function centavosParaBanco(v, campo) {
  if (!Number.isSafeInteger(v)) falhar(CODIGO.VALOR_INVALIDO, "Valor monetário deve ser um inteiro de centavos.", { campo });
  return String(v);
}

function centavosDoBanco(texto, campo) {
  const n = Number(texto);
  if (!/^-?\d+$/.test(texto) || !Number.isSafeInteger(n)) falhar(CODIGO.VALOR_INVALIDO, "Valor monetário gravado fora da faixa segura.", { campo });
  return n;
}

/** Pares coluna/valor de gravação para um registro. Campos fora do mapa vão para `extras`. */
const IMUTAVEIS = Object.freeze(["id", "organizacaoId", "unidadeId", "criadoEm", "criadoPor"]);

function gravacaoDe(def, registro, { comExtras, semImutaveis = false }) {
  const colunas = [];
  const marcas = [];
  const valores = [];
  const por = (coluna, valor, conversao) => {
    valores.push(valor);
    colunas.push(coluna);
    marcas.push(`$${valores.length}${conversao}`);
  };
  for (const [campo, { coluna, tipo }] of Object.entries(def.campos)) {
    if (semImutaveis && IMUTAVEIS.includes(campo)) continue;
    const v = registro[campo] ?? null;
    if (tipo === "fonte") {
      por(`${coluna}_sistema`, v?.sistema ?? null, "::text");
      por(`${coluna}_id_externo`, v?.idExterno ?? null, "::text");
    } else if (v === null) por(coluna, null, CONVERSAO[tipo]);
    else if (tipo === "centavos") por(coluna, centavosParaBanco(v, campo), CONVERSAO[tipo]);
    else if (tipo === "json") por(coluna, JSON.stringify(v), CONVERSAO[tipo]);
    else por(coluna, v, CONVERSAO[tipo]);
  }
  if (comExtras) {
    const extras = Object.fromEntries(Object.entries(registro).filter(([k, v]) => !(k in def.campos) && v !== undefined));
    por("extras", JSON.stringify(extras), "::jsonb");
  }
  return { colunas, marcas, valores };
}

function registroDe(def, linha, { comExtras }) {
  const { extras, seq, ...campos } = linha;
  const registro = comExtras ? { ...(extras ?? {}) } : {};
  for (const [campo, { tipo }] of Object.entries(def.campos)) {
    const v = campos[campo];
    registro[campo] = v === null || v === undefined ? null : tipo === "centavos" ? centavosDoBanco(v, campo) : v;
  }
  if (seq !== undefined && seq !== null) Object.defineProperty(registro, ORDEM_DE_GRAVACAO, { value: Number(seq) });
  return congelar(registro);
}

const selecao = (def, comExtras) => [...Object.entries(def.campos).map(([campo, col]) => leituraDe(campo, col)), ...(comExtras ? ["extras"] : []), "seq"].join(", ");

/** Condições SQL de escopo + igualdades simples (`onde`). Campo fora do mapa é procurado em `extras`. */
function condicoes(def, escopo, onde, comExtras) {
  const valores = [escopo.organizacaoId, escopo.unidadeId];
  const partes = ["organizacao_id = $1::uuid", "unidade_id = $2::uuid"];
  for (const [campo, valor] of Object.entries(onde)) {
    const col = def.campos[campo];
    if (valor === null || valor === undefined) {
      partes.push(col ? `${col.coluna} is null` : `extras->>'${campo.replace(/[^A-Za-z0-9_]/g, "")}' is null`);
      continue;
    }
    if (col && ["json", "uuids", "fonte"].includes(col.tipo)) falhar(CODIGO.REPOSITORIO_INVALIDO, "Filtro de igualdade não suportado para este campo.", { campo });
    valores.push(col?.tipo === "centavos" ? centavosParaBanco(valor, campo) : !col ? String(valor) : valor);
    partes.push(col ? `${col.coluna} = $${valores.length}${CONVERSAO[col.tipo]}` : `extras->>'${campo.replace(/[^A-Za-z0-9_]/g, "")}' = $${valores.length}::text`);
  }
  return { sql: partes.join(" and "), valores, comExtras };
}

/**
 * Condições de paginar/agregar: escopo + `onde` (como em listar) + faixas (`desde`/`ate`) e listas (`em`). Faixa e ordem só
 * em colunas mapeadas e comparáveis; `em` também aceita campo de `extras` (comparado como texto).
 */
function condicoesDaConsulta(def, escopo, q) {
  const base = condicoes(def, escopo, q.onde, true);
  const valores = [...base.valores];
  const partes = [base.sql];
  const marca = (v, conv) => { valores.push(v); return `$${valores.length}${conv}`; };
  const paraBanco = (col, v, campo) => (col.tipo === "centavos" ? centavosParaBanco(v, campo) : v);
  for (const [chave, op] of [["desde", ">="], ["ate", "<="]]) {
    for (const [campo, v] of Object.entries(q[chave])) {
      const col = colunaComparavel(def, campo);
      partes.push(`${col.coluna} ${op} ${marca(paraBanco(col, v, campo), CONVERSAO[col.tipo])}`);
    }
  }
  for (const [campo, lista] of Object.entries(q.em)) {
    // 08C: subcampo de coluna JSON (ex.: "origem.id"), comparado como texto — com índice de expressão na migração 0015.
    if (campo.includes(".")) {
      const [raiz, sub] = campo.split(".");
      const cj = def.campos[raiz];
      if (!cj || cj.tipo !== "json" || !/^[A-Za-z0-9_]+$/.test(sub ?? "")) falhar(CODIGO.REPOSITORIO_INVALIDO, "Subcampo só em coluna JSON mapeada.", { campo });
      partes.push(`${cj.coluna}->>'${sub}' = any(${marca(lista.map(String), "::text[]")})`);
      continue;
    }
    const col = def.campos[campo];
    if (!col) { partes.push(`extras->>'${campo.replace(/[^A-Za-z0-9_]/g, "")}' = any(${marca(lista.map(String), "::text[]")})`); continue; }
    const c = colunaComparavel(def, campo);
    partes.push(`${c.coluna} = any(${marca(lista.map((v) => paraBanco(c, v, campo)), `${CONVERSAO[c.tipo]}[]`)})`);
  }
  return { sql: partes.join(" and "), valores };
}

function colunaComparavel(def, campo) {
  const col = def.campos[campo];
  if (!col || ["json", "uuids", "fonte", "bool"].includes(col.tipo)) falhar(CODIGO.REPOSITORIO_INVALIDO, "Campo sem coluna comparável para faixa, lista ou ordem.", { campo });
  return col;
}

/** Registro de concessão como objeto coluna → valor, para a função guardada do banco (jsonb_populate_record). */
function concessaoParaBanco(def, registro) {
  const linha = {};
  for (const [campo, { coluna }] of Object.entries(def.campos)) linha[coluna] = registro[campo] ?? null;
  linha.extras = Object.fromEntries(Object.entries(registro).filter(([k, v]) => !(k in def.campos) && v !== undefined));
  return linha;
}

/** Erros do banco que significam "perdi uma disputa de concorrência": a operação pode ser refeita do zero. */
const DISPUTA = new Set(["23505", "40001", "40P01"]);
const SQLSTATE_DO_DOMINIO = { FV001: CODIGO.COMPETENCIA_HOMOLOGADA };
/** 07B: recusas de concessão e de sessão decididas NO BANCO. */
const RECUSAS_DE_ACESSO = {
  FV020: [CODIGO.PERMISSAO_INSUFICIENTE, "Sem concessão ativa do Financeiro v2 nesta unidade (conferido no banco)."],
  FV021: [CODIGO.PROVISIONAMENTO_RECUSADO, "O banco recusou o provisionamento inicial."],
  FV030: [CODIGO.PERMISSAO_INSUFICIENTE, "Ninguém concede nem revoga o próprio acesso (conferido no banco)."],
  FV031: [CODIGO.PERMISSAO_INSUFICIENTE, "A autoria da concessão precisa ser a do usuário da sessão."],
  FV032: [CODIGO.PERMISSAO_INSUFICIENTE, "Sem concessão para conceder nesta unidade (conferido no banco)."],
  FV034: [CODIGO.PERMISSAO_INSUFICIENTE, "Não é possível conceder uma ação que você não possui (conferido no banco)."],
  FV036: [CODIGO.PERMISSAO_INSUFICIENTE, "Sem concessão para revogar nesta unidade (conferido no banco)."],
  FV035: [CODIGO.PROVISIONAMENTO_RECUSADO, "O provisionamento só grava o que foi atestado, numa unidade sem administrador."],
  // 08C — regras da reclassificação conferidas no banco (gatilho de fv2_lancamento).
  FV037: [CODIGO.OPERACAO_INVALIDA, "A reclassificação muda só a categoria de um lançamento ativo (conferido no banco)."],
  FV038: [CODIGO.CATEGORIA_INVALIDA, "Categoria de destino incompatível com o lançamento (conferido no banco)."],
};

function traduzir(e) {
  if (e instanceof ErroFinanceiro || typeof e?.code !== "string") return e;
  const detalhes = { sqlstate: e.code, restricao: e.constraint ?? null, tabela: e.table ?? null };
  if (RECUSAS_DE_ACESSO[e.code]) return new ErroFinanceiro(RECUSAS_DE_ACESSO[e.code][0], RECUSAS_DE_ACESSO[e.code][1], detalhes);
  if (e.code === "23505") {
    const chave = /chave_uq$/.test(e.constraint ?? "");
    return Object.assign(new ErroFinanceiro(chave ? CODIGO.CONFLITO_IDEMPOTENCIA : CODIGO.INTEGRIDADE_VIOLADA, chave ? "Já existe um registro com a mesma origem externa." : "Registro duplicado recusado pelo banco.", detalhes), { repetivel: true });
  }
  if (e.code === "40001" || e.code === "40P01") {
    return Object.assign(new ErroFinanceiro(CODIGO.CONFLITO_VERSAO, "A operação concorreu com outra e não pôde ser concluída. Tente de novo.", detalhes), { repetivel: true });
  }
  if (SQLSTATE_DO_DOMINIO[e.code]) return new ErroFinanceiro(SQLSTATE_DO_DOMINIO[e.code], "A competência está homologada. Alterações exigem revisão formal com justificativa.", detalhes);
  // Classe 23 = violação de integridade; FV0xx = gatilhos do Financeiro v2; 42501 = privilégio/RLS.
  if (e.code.startsWith("23") || e.code.startsWith("FV") || e.code === "42501") {
    return new ErroFinanceiro(CODIGO.INTEGRIDADE_VIOLADA, "O banco recusou a gravação por violar uma regra de integridade do Financeiro v2.", detalhes);
  }
  return e;
}

/** Lotes: chaves por consulta e parâmetros por INSERT (o PostgreSQL aceita até 65.535 parâmetros por comando). */
const LOTE_DE_CHAVES = 1000;
const LIMITE_DE_PARAMETROS = 30000;

const esperar = (ms) => new Promise((resolver) => { setTimeout(resolver, ms); });

function criarTx(cliente, { somenteLeitura }) {
  const definicao = (tipo) => ESQUEMA[tipo] ?? falhar(CODIGO.REPOSITORIO_INVALIDO, "Tipo de registro sem tabela.", { tipo });
  const exigirEscrita = () => {
    if (somenteLeitura) falhar(CODIGO.REPOSITORIO_INVALIDO, "Escrita fora de transação.");
  };
  const exigirEscopoDoRegistro = (r) => {
    if (!r?.id || !r.organizacaoId || !r.unidadeId) falhar(CODIGO.REPOSITORIO_INVALIDO, "Registro sem id/organização/unidade.");
  };
  const consulta = async (texto, valores) => {
    try {
      return await cliente.query(texto, valores);
    } catch (e) {
      throw traduzir(e);
    }
  };

  async function selecionar(def, escopo, filtro, { comExtras, sufixo = "" }) {
    const f = normalizarFiltro(filtro);
    const cond = condicoes(def, escopo, f.onde, comExtras);
    // `omitir`: colunas pesadas que quem lê declara não usar (ex.: a cópia da linha original). SÓ em transação de leitura —
    // numa transação que grava, o registro vem sempre inteiro (um registro incompleto jamais volta ao banco).
    const lido = somenteLeitura && filtro?.omitir?.length ? { ...def, campos: Object.fromEntries(Object.entries(def.campos).filter(([campo]) => !filtro.omitir.includes(campo))) } : def;
    const { rows } = await consulta(`select ${selecao(lido, comExtras)} from ${def.tabela} where ${cond.sql} order by seq${sufixo}`, cond.valores);
    // Conversão no próprio vetor: a linha crua é liberada assim que vira registro (listas grandes não ficam em dobro na memória).
    for (let i = 0; i < rows.length; i += 1) rows[i] = registroDe(lido, rows[i], { comExtras });
    return rows.filter(f.predicado);
  }

  /** Um INSERT de várias linhas por lote, sem passar do limite de parâmetros do PostgreSQL. Todas as gravações têm as mesmas colunas. */
  async function inserirEmLotes(def, gravacoes) {
    if (!gravacoes.length) return;
    const colunas = gravacoes[0].colunas;
    const porLote = Math.max(1, Math.floor(LIMITE_DE_PARAMETROS / colunas.length));
    for (let i = 0; i < gravacoes.length; i += porLote) {
      const valores = [];
      const tuplas = gravacoes.slice(i, i + porLote).map((g) => {
        if (g.colunas.length !== colunas.length) falhar(CODIGO.REPOSITORIO_INVALIDO, "Lote com colunas diferentes.");
        const base = valores.length;
        valores.push(...g.valores);
        return `(${g.marcas.map((m, k) => m.replace(/^\$\d+/, `$${base + k + 1}`)).join(", ")})`;
      });
      await consulta(`insert into ${def.tabela} (${colunas.join(", ")}) values ${tuplas.join(", ")}`, valores);
    }
  }

  return {
    async inserir(tipo, registro) {
      exigirEscrita();
      exigirEscopoDoRegistro(registro);
      const def = definicao(tipo);
      // 07B: concessão só pela função guardada do banco (a aplicação não tem INSERT/UPDATE na tabela).
      if (tipo === "CONCESSAO") {
        await consulta("select fv2_gravar_concessao($1::jsonb, null) as n", [JSON.stringify(concessaoParaBanco(def, registro))]);
        return;
      }
      const g = gravacaoDe(def, registro, { comExtras: true });
      await consulta(`insert into ${def.tabela} (${g.colunas.join(", ")}) values (${g.marcas.join(", ")})`, g.valores);
    },

    async atualizar(tipo, registro, versaoEsperada) {
      exigirEscrita();
      exigirEscopoDoRegistro(registro);
      const def = definicao(tipo);
      if (registro.versao !== versaoEsperada + 1) falhar(CODIGO.CONFLITO_VERSAO, "O registro foi alterado por outra operação. Recarregue e tente de novo.", { tipo });
      let rowCount;
      if (tipo === "CONCESSAO") {
        const { rows: [r] } = await consulta("select fv2_gravar_concessao($1::jsonb, $2::integer) as n", [JSON.stringify(concessaoParaBanco(def, registro)), versaoEsperada]);
        rowCount = r.n;
      } else {
        const g = gravacaoDe(def, registro, { comExtras: true, semImutaveis: true });
        const n = g.valores.length;
        const atribuicoes = g.colunas.map((coluna, i) => `${coluna} = ${g.marcas[i]}`);
        ({ rowCount } = await consulta(
          `update ${def.tabela} set ${atribuicoes.join(", ")} where organizacao_id = $${n + 1}::uuid and unidade_id = $${n + 2}::uuid and id = $${n + 3}::uuid and versao = $${n + 4}::integer`,
          [...g.valores, registro.organizacaoId, registro.unidadeId, registro.id, versaoEsperada],
        ));
      }
      if (rowCount === 1) return;
      const { rows: vistos } = await consulta(`select versao from ${def.tabela} where organizacao_id = $1::uuid and unidade_id = $2::uuid and id = $3::uuid`, [registro.organizacaoId, registro.unidadeId, registro.id]);
      if (!vistos.length) falhar(CODIGO.NAO_ENCONTRADO, "Registro não encontrado.", { tipo });
      // 08B: a linha existe, é visível e está na versão esperada, mas o UPDATE não a alcançou → a autorização POR AÇÃO do
      // banco barrou (o RLS barra UPDATE em silêncio). Nunca é sucesso nem disputa a repetir: é acesso negado.
      if (Number(vistos[0].versao) === versaoEsperada) falhar(CODIGO.PERMISSAO_INSUFICIENTE, "O banco recusou a alteração: a sessão não tem a ação exigida para esta operação.", { tipo });
      throw Object.assign(new ErroFinanceiro(CODIGO.CONFLITO_VERSAO, "O registro foi alterado por outra operação. Recarregue e tente de novo.", { tipo }), { repetivel: true });
    },

    /**
     * Alteração em lote (usada pela transação em lote): UM UPDATE de várias linhas por tabela, com a MESMA conferência de versão
     * de `atualizar` e os mesmos gatilhos/RLS. O mesmo registro não pode aparecer duas vezes no mesmo comando (a versão cresce de 1
     * em 1). Se alguma linha não foi alcançada, o diagnóstico é o de `atualizar` (não encontrado / permissão / disputa).
     */
    async atualizarVarios(tipo, itens) {
      exigirEscrita();
      if (tipo === "CONCESSAO") falhar(CODIGO.REPOSITORIO_INVALIDO, "Concessão só é gravada uma a uma.");
      if (!itens.length) return;
      const def = definicao(tipo);
      const ids = new Set();
      const gravacoes = itens.map(({ registro, versaoEsperada }) => {
        exigirEscopoDoRegistro(registro);
        if (registro.versao !== versaoEsperada + 1) falhar(CODIGO.CONFLITO_VERSAO, "O registro foi alterado por outra operação. Recarregue e tente de novo.", { tipo });
        if (ids.has(registro.id)) falhar(CODIGO.REPOSITORIO_INVALIDO, "Registro repetido no mesmo comando de alteração.", { tipo });
        ids.add(registro.id);
        return { registro, versaoEsperada, g: gravacaoDe(def, registro, { comExtras: true, semImutaveis: true }) };
      });
      const colunas = gravacoes[0].g.colunas;
      const porLote = Math.max(1, Math.floor(LIMITE_DE_PARAMETROS / (colunas.length + 4)));
      for (let i = 0; i < gravacoes.length; i += porLote) {
        const parte = gravacoes.slice(i, i + porLote);
        const valores = [];
        const tuplas = parte.map(({ registro, versaoEsperada, g }) => {
          if (g.colunas.length !== colunas.length) falhar(CODIGO.REPOSITORIO_INVALIDO, "Lote com colunas diferentes.");
          const base = valores.length;
          valores.push(registro.organizacaoId, registro.unidadeId, registro.id, versaoEsperada, ...g.valores);
          const marcas = [`$${base + 1}::uuid`, `$${base + 2}::uuid`, `$${base + 3}::uuid`, `$${base + 4}::integer`, ...g.marcas.map((m) => m.replace(/^\$\d+/, (x) => `$${base + 4 + Number(x.slice(1))}`))];
          return `(${marcas.join(", ")})`;
        });
        const nomes = colunas.map((c, k) => `c${k}`);
        const { rowCount } = await consulta(
          `update ${def.tabela} t set ${colunas.map((c, k) => `${c} = v.${nomes[k]}`).join(", ")} from (values ${tuplas.join(", ")}) as v(org_, uni_, id_, esp_, ${nomes.join(", ")}) `
          + "where t.organizacao_id = v.org_ and t.unidade_id = v.uni_ and t.id = v.id_ and t.versao = v.esp_",
          valores,
        );
        if (rowCount === parte.length) continue;
        const { rows: vistos } = await consulta(
          `select id::text as id, versao from ${def.tabela} where organizacao_id = $1::uuid and unidade_id = $2::uuid and id = any($3::uuid[])`,
          [parte[0].registro.organizacaoId, parte[0].registro.unidadeId, parte.map((x) => x.registro.id)],
        );
        const versaoDe = new Map(vistos.map((v) => [v.id, Number(v.versao)]));
        // Depois do UPDATE, quem foi alcançado já está em versaoEsperada + 1; os demais mostram por que não foram.
        const faltou = parte.find((x) => versaoDe.get(x.registro.id) !== x.registro.versao);
        if (!faltou) continue;
        if (!versaoDe.has(faltou.registro.id)) falhar(CODIGO.NAO_ENCONTRADO, "Registro não encontrado.", { tipo });
        if (versaoDe.get(faltou.registro.id) === faltou.versaoEsperada) falhar(CODIGO.PERMISSAO_INSUFICIENTE, "O banco recusou a alteração: a sessão não tem a ação exigida para esta operação.", { tipo });
        throw Object.assign(new ErroFinanceiro(CODIGO.CONFLITO_VERSAO, "O registro foi alterado por outra operação. Recarregue e tente de novo.", { tipo }), { repetivel: true });
      }
    },

    /** SAVEPOINT da transação em lote (isolamento de falha de uma operação). Só existe em transação de escrita. */
    async abrirPontoDeRetorno() { exigirEscrita(); await consulta("savepoint fv2_lote"); },
    async voltarAoPontoDeRetorno() { exigirEscrita(); await consulta("rollback to savepoint fv2_lote"); await consulta("release savepoint fv2_lote"); },
    async liberarPontoDeRetorno() { exigirEscrita(); await consulta("release savepoint fv2_lote"); },

    async obter(escopo, tipo, id) {
      const [r] = await selecionar(definicao(tipo), escopo, { onde: { id } }, { comExtras: true, sufixo: somenteLeitura ? "" : " for update" });
      return r ?? null;
    },

    /** Vários registros por id numa só consulta (reservados até o fim da transação, como `obter`): lista na ordem de gravação. */
    async obterVarios(escopo, tipo, ids) {
      const def = definicao(tipo);
      const achados = [];
      const unicos = [...new Set(ids)];
      for (let i = 0; i < unicos.length; i += LOTE_DE_CHAVES) {
        const cond = condicoes(def, escopo, {}, true);
        const { rows } = await consulta(`select ${selecao(def, true)} from ${def.tabela} where ${cond.sql} and id = any($${cond.valores.length + 1}::uuid[]) order by seq${somenteLeitura ? "" : " for update"}`, [...cond.valores, unicos.slice(i, i + LOTE_DE_CHAVES)]);
        for (const linha of rows) achados.push(registroDe(def, linha, { comExtras: true }));
      }
      return achados;
    },

    /** 09/12 (0044): de quais unidades vêm pessoas lotadas nesta unidade (só ids; a RLS da tabela mostra só as linhas desta unidade). */
    async origensDeLotacao(escopo) {
      const r = await consulta("select origem_organizacao_id, origem_unidade_id from fv2_lotacao_externa where unidade_lotacao_id = $1::uuid", [escopo.unidadeId]);
      return r.rows.map((x) => ({ organizacaoId: x.origem_organizacao_id, unidadeId: x.origem_unidade_id }));
    },

    listar(escopo, tipo, filtro) {
      return selecionar(definicao(tipo), escopo, filtro, { comExtras: true });
    },

    async buscarPorChave(escopo, tipo, chave) {
      const [r] = await selecionar(definicao(tipo), escopo, { onde: { chaveIdempotencia: chave } }, { comExtras: true });
      return r ?? null;
    },

    /** Várias chaves numa só consulta por lote (em vez de uma ida ao banco por chave): Map chave → registro. */
    async buscarPorChaves(escopo, tipo, chaves) {
      const def = definicao(tipo);
      const coluna = def.campos.chaveIdempotencia?.coluna ?? falhar(CODIGO.REPOSITORIO_INVALIDO, "Tipo sem chave de idempotência.", { tipo });
      const achados = new Map();
      const unicas = [...new Set(chaves)];
      for (let i = 0; i < unicas.length; i += LOTE_DE_CHAVES) {
        const cond = condicoes(def, escopo, {}, true);
        const { rows } = await consulta(
          `select ${selecao(def, true)} from ${def.tabela} where ${cond.sql} and ${coluna} = any($${cond.valores.length + 1}::text[]) order by seq`,
          [...cond.valores, unicas.slice(i, i + LOTE_DE_CHAVES)],
        );
        for (const linha of rows) {
          const r = registroDe(def, linha, { comExtras: true });
          if (!achados.has(r.chaveIdempotencia)) achados.set(r.chaveIdempotencia, r);
        }
      }
      return achados;
    },

    /** Inserção em lote (INSERT de várias linhas): mesmas colunas, regras, gatilhos e RLS de `inserir`, com menos idas ao banco. */
    async inserirVarios(tipo, registros) {
      exigirEscrita();
      if (tipo === "CONCESSAO") falhar(CODIGO.REPOSITORIO_INVALIDO, "Concessão só é gravada uma a uma.");
      registros.forEach(exigirEscopoDoRegistro);
      const def = definicao(tipo);
      await inserirEmLotes(def, registros.map((r) => gravacaoDe(def, r, { comExtras: true })));
    },

    async anexarHistoricos(eventos) {
      exigirEscrita();
      eventos.forEach(exigirEscopoDoRegistro);
      await inserirEmLotes(HISTORICO, eventos.map((e) => gravacaoDe(HISTORICO, e, { comExtras: false })));
    },

    /** Trava consultiva do PostgreSQL, liberada sozinha no fim da transação. Em leitura não há o que travar. */
    async travar(escopo, recurso, modo) {
      if (somenteLeitura) return;
      const funcao = modo === "EXCLUSIVA" ? "pg_advisory_xact_lock" : "pg_advisory_xact_lock_shared";
      await consulta(`select ${funcao}(hashtextextended($1::text, 0))`, [`fv2|${escopo.organizacaoId}|${escopo.unidadeId}|${recurso}`]);
    },

    async anexarHistorico(evento) {
      exigirEscrita();
      exigirEscopoDoRegistro(evento);
      const g = gravacaoDe(HISTORICO, evento, { comExtras: false });
      await consulta(`insert into ${HISTORICO.tabela} (${g.colunas.join(", ")}) values (${g.marcas.join(", ")})`, g.valores);
    },

    listarHistorico(escopo, filtro) {
      return selecionar(HISTORICO, escopo, filtro, { comExtras: false });
    },

    /** Página + total, ambos calculados no banco (LIMIT/OFFSET e COUNT). */
    async paginar(escopo, tipo, pedido) {
      const def = definicao(tipo);
      const q = normalizarConsulta(pedido);
      const cond = condicoesDaConsulta(def, escopo, q);
      const ordem = [...q.ordem.map((o) => `${colunaComparavel(def, o.campo).coluna} ${o.desc ? "desc" : "asc"} nulls last`), "seq asc"].join(", ");
      const n = cond.valores.length;
      const { rows } = await consulta(`select ${selecao(def, true)} from ${def.tabela} where ${cond.sql} order by ${ordem} limit $${n + 1}::integer offset $${n + 2}::integer`, [...cond.valores, q.limite, q.deslocamento]);
      if (!q.contar) return { itens: rows.map((linha) => registroDe(def, linha, { comExtras: true })), total: null };
      const { rows: [contagem] } = await consulta(`select count(*)::int as total from ${def.tabela} where ${cond.sql}`, cond.valores);
      return { itens: rows.map((linha) => registroDe(def, linha, { comExtras: true })), total: contagem.total };
    },

    /** Contagem e soma agrupadas, no banco. Independem de qualquer paginação. */
    async agregar(escopo, tipo, pedido) {
      const def = definicao(tipo);
      const q = normalizarConsulta(pedido, { paginada: false });
      const cond = condicoesDaConsulta(def, escopo, q);
      let grupo = "null::text";
      if (q.agruparPor) {
        const col = def.campos[q.agruparPor];
        grupo = !col ? `extras->>'${q.agruparPor.replace(/[^A-Za-z0-9_]/g, "")}'` : col.tipo === "data" ? `to_char(${colunaComparavel(def, q.agruparPor).coluna}, 'YYYY-MM-DD')` : `${colunaComparavel(def, q.agruparPor).coluna}::text`;
      }
      let soma = "0";
      if (q.somar) {
        const col = def.campos[q.somar];
        if (col?.tipo !== "centavos") falhar(CODIGO.REPOSITORIO_INVALIDO, "Só campos de centavos podem ser somados.", { campo: q.somar });
        soma = `coalesce(sum(${col.coluna}), 0)`;
      }
      const { rows } = await consulta(`select ${grupo} as grupo, count(*)::int as quantidade, (${soma})::text as soma from ${def.tabela} where ${cond.sql} group by 1 order by 1 nulls first`, cond.valores);
      return rows.map((r) => ({ grupo: r.grupo, quantidade: r.quantidade, somaCentavos: q.somar ? centavosDoBanco(r.soma, q.somar) : null }));
    },
  };
}

/**
 * @param {object} deps
 * @param {{connect: () => Promise<{query: Function, release: Function}>}} deps.pool conexões JÁ conferidas pela guarda de destino
 * @param {{emitir: (escopo:{organizacaoId:string, unidadeId:string, usuarioId:string}) => Promise<string>,
 *          emitirProvisionamento?: (ato:object) => Promise<string>}} deps.sessoes
 *        AUTORIDADE de sessões (07B): emite o token de sessão de banco de um usuário numa unidade. Fica FORA da aplicação
 *        (credencial própria). Sem ela não há transação: a aplicação não escolhe escopo por variável.
 * @param {number} [deps.tentativas] quantas vezes uma transação é refeita ao perder uma disputa de concorrência
 * @param {number} [deps.reusoDoTokenMs] por quanto tempo um token emitido é reaproveitado antes de pedir outro
 * @param {number} [deps.margemDoTokenMs] 27/11: o token deixa de ser reaproveitado esta margem ANTES do fim do reuso (a sessão
 *        no banco vale o mesmo tempo; sem margem, o token reaproveitado no último segundo era recusado pelo banco)
 */
export function criarRepositorioPostgres({ pool, sessoes, tentativas = 5, reusoDoTokenMs = 5 * 60 * 1000, margemDoTokenMs = 60 * 1000, relogio = () => Date.now() }) {
  if (!pool || typeof pool.connect !== "function") falhar(CODIGO.REPOSITORIO_INVALIDO, "O adaptador PostgreSQL exige um pool de conexões.");
  if (!sessoes || typeof sessoes.emitir !== "function") falhar(CODIGO.REPOSITORIO_INVALIDO, "O adaptador PostgreSQL exige a autoridade de sessões de banco.");

  /** Tokens já emitidos, por usuário + unidade (só em memória do processo; o banco guarda apenas o hash). */
  const tokens = new Map();
  // 27/11: token VINCULADO a uma operação entre empresas (autorização vinculada) tem marca própria: nunca é reaproveitado por
  // outra operação nem por operações comuns na mesma unidade, e um token comum guardado nunca substitui o vinculado.
  const vinculoDe = (e) => { try { return typeof sessoes.vinculoPara === "function" ? sessoes.vinculoPara(e) ?? null : null; } catch { return null; } };
  // e o token é da SESSÃO DA PLATAFORMA que o pediu: um token emitido para a sessão de outra unidade nunca serve a esta.
  const sessaoDe = () => { try { return typeof sessoes.marcaDaSessao === "function" ? sessoes.marcaDaSessao() ?? null : null; } catch { return null; } };
  const chaveDoToken = (e) => {
    const v = vinculoDe(e); const s = sessaoDe();
    return `${e.usuarioId}|${e.organizacaoId}|${e.unidadeId}${s ? `|sessao:${s}` : ""}${v ? `|vinculo:${v}` : ""}`;
  };
  const REUSO_VINCULADO_MS = 60 * 1000; // a sessão vinculada vale ≤ 120 s no banco
  async function emitir(e) {
    try {
      return await sessoes.emitir({ organizacaoId: e.organizacaoId, unidadeId: e.unidadeId, usuarioId: e.usuarioId, permissoes: e.permissoes ?? [] });
    } catch (erro) {
      throw traduzir(erro);
    }
  }
  function tokenDe(e, { renovar = false } = {}) {
    const k = chaveDoToken(e);
    const guardado = tokens.get(k);
    if (!renovar && guardado && guardado.ate > relogio()) return guardado.promessa;
    const promessa = emitir(e);
    // 27/11 (#240): reaproveitamento com MARGEM antes da validade no banco; o vinculado (≤ 120 s no banco) fica em até 60 s.
    const reuso = Math.max(0, reusoDoTokenMs - margemDoTokenMs);
    tokens.set(k, { promessa, ate: relogio() + (vinculoDe(e) ? Math.min(REUSO_VINCULADO_MS, reuso) : reuso) });
    promessa.catch(() => { if (tokens.get(k)?.promessa === promessa) tokens.set(k, { promessa, ate: 0 }); }); // recusa não fica guardada
    return promessa;
  }

  /** Declara o token na transação e confere, NO BANCO, que ele é deste usuário nesta unidade. */
  async function assumir(cliente, e, token) {
    const { rows: [v] } = await cliente.query("select usuario_id::text as u, organizacao_id::text as o, unidade_id::text as n from fv2_assumir_sessao($1)", [token]);
    return v?.u === e.usuarioId && v?.o === e.organizacaoId && v?.n === e.unidadeId;
  }
  /**
   * 27/11: declara na transação o token obtido ANTES de pegar a conexão. Nunca emite token segurando a conexão: emitir usa
   * outra conexão do pool e, com uma só (leitor do MOVA), a espera travava até o tempo-limite (FINANCEIRO_INDISPONIVEL).
   * Token recusado (expirou ou foi revogado): sinaliza `sessaoRecusada`; quem chamou DEVOLVE a conexão, renova e tenta uma vez.
   */
  async function declararSessao(cliente, e, provisionamento, token) {
    if (provisionamento) {
      if (await assumir(cliente, e, await provisionamento())) return;
      falhar(CODIGO.PROVISIONAMENTO_RECUSADO, "A sessão de provisionamento não foi aceita pelo banco.");
    }
    if (await assumir(cliente, e, token)) return;
    throw Object.assign(new Error("Financeiro v2: sessão de banco recusada (expirada ou revogada)."), { sessaoRecusada: true });
  }

  /**
   * 27/11: token antes da conexão; se o banco recusar, a conexão já foi devolvida quando o token é renovado, e a operação é
   * refeita UMA vez (transação nova: a leitura em retrato fixo enxerga a sessão nova). Recusa de novo ⇒ permissão insuficiente.
   */
  async function comToken(escopo, executar) {
    try {
      return await executar(await tokenDe(escopo));
    } catch (e) {
      if (!e?.sessaoRecusada) throw e;
      const novo = await tokenDe(escopo, { renovar: true });
      try {
        return await executar(novo);
      } catch (e2) {
        if (e2?.sessaoRecusada) falhar(CODIGO.PERMISSAO_INSUFICIENTE, "Sessão de banco recusada para este usuário nesta unidade.");
        throw e2;
      }
    }
  }

  async function comCliente(fn) {
    const cliente = await pool.connect();
    // 08: conexão perdida no meio (servidor encerrou, rede caiu) NUNCA volta ao pool — é descartada. E o erro emitido
    // pela conexão enquanto estava conosco não derruba o processo.
    let perdida = false;
    const aoErro = () => { perdida = true; };
    cliente.on?.("error", aoErro);
    try {
      return await fn(cliente, () => { perdida = true; });
    } finally {
      cliente.removeListener?.("error", aoErro);
      cliente.release(perdida ? new Error("Financeiro v2: conexão perdida descartada do pool.") : undefined);
    }
  }

  function exigirEscopo(opcoes) {
    const e = opcoes?.escopo;
    // Sem escopo e usuário declarados não há transação: no banco, sem sessão válida, nada é visto nem gravado.
    if (!e?.organizacaoId || !e?.unidadeId || !e?.usuarioId) falhar(CODIGO.REPOSITORIO_INVALIDO, "Toda transação do Financeiro v2 declara organização, unidade e usuário.");
    return e;
  }

  /** Provisionamento inicial: UMA sessão especial por chamada (reaproveitada nas novas tentativas da mesma chamada). */
  function sessaoDeProvisionamento(ato) {
    if (!ato) return null;
    if (typeof sessoes.emitirProvisionamento !== "function") falhar(CODIGO.PROVISIONAMENTO_RECUSADO, "Não há autoridade de provisionamento no banco.");
    let promessa;
    return () => (promessa ??= sessoes.emitirProvisionamento(ato).catch((erro) => { throw traduzir(erro); }));
  }

  async function umaTentativa(fn, escopo, provisionamento, token, lote = false) {
    // 25/11: o token é emitido ANTES de pegar a conexão da transação. Emitir usa outra conexão do pool; com o pool cheio
    // (pool pequeno, leituras em paralelo), segurar a conexão esperando a emissão travava o pool inteiro.
    // 27/11: a sessão de provisionamento também é emitida antes (era emitida segurando a conexão).
    if (provisionamento) await provisionamento();
    return comCliente(async (cliente, descartar) => {
      await cliente.query("begin");
      try {
        await declararSessao(cliente, escopo, provisionamento, token);
        // Transação em LOTE (opt-in): leituras em cache e gravações agrupadas; a fila é descarregada antes do COMMIT.
        const tx = lote ? criarTxEmLote(criarTx(cliente, { somenteLeitura: false })) : criarTx(cliente, { somenteLeitura: false });
        const resultado = await fn(tx);
        await tx.descarregar?.();
        await cliente.query("commit"); // as conferências adiadas (integridade, conservação, histórico) rodam aqui
        return resultado;
      } catch (e) {
        try {
          await cliente.query("rollback");
        } catch {
          // a conexão já caiu; o banco desfaz a transação sozinho — e a conexão é descartada (não volta ao pool)
          descartar();
        }
        throw e?.sessaoRecusada ? e : traduzir(e);
      }
    });
  }

  async function transacao(fn, opcoes) {
    const escopo = exigirEscopo(opcoes);
    const provisionamento = sessaoDeProvisionamento(opcoes.provisionamento);
    for (let tentativa = 1; ; tentativa += 1) {
      try {
        return provisionamento ? await umaTentativa(fn, escopo, provisionamento, null) : await comToken(escopo, (token) => umaTentativa(fn, escopo, null, token, opcoes.lote === true));
      } catch (e) {
        if (!(e?.repetivel || DISPUTA.has(e?.code)) || tentativa >= tentativas) throw e;
        await esperar(5 * tentativa);
      }
    }
  }

  /**
   * 26/11 — UMA transação que grava em DOIS escopos (operação entre empresas: passivo numa, ativo na outra). Cada trecho roda com a
   * sessão de banco do SEU escopo (assumida no banco, com a concessão daquele usuário naquela unidade: o RLS continua decidindo).
   * Antes de trocar de escopo, as conferências adiadas (histórico, conservação) do trecho anterior rodam AGORA, ainda na sessão
   * dele (`set constraints all immediate`), e voltam a ficar adiadas para o próximo. Qualquer falha desfaz os dois lados.
   */
  async function umaTentativaEntreEscopos(fn, escopos, { renovar = false } = {}) {
    // 27/11 (#240): os tokens de TODOS os escopos são obtidos ANTES de pegar a conexão e passados à transação (nunca emitidos
    // segurando a conexão).
    const tokensDosEscopos = new Map();
    for (const e of escopos) tokensDosEscopos.set(chaveDoToken(e), await tokenDe(e, { renovar }));
    const permitidos = new Set(tokensDosEscopos.keys());
    return comCliente(async (cliente, descartar) => {
      await cliente.query("begin");
      try {
        const tx = criarTx(cliente, { somenteLeitura: false });
        let atual = null;
        const emEscopo = async (e, trecho) => {
          const k = chaveDoToken(e);
          if (!permitidos.has(k)) falhar(CODIGO.ESCOPO_NAO_AUTORIZADO, "Trecho fora dos escopos declarados na transação.");
          if (atual !== k) { await declararSessao(cliente, e, null, tokensDosEscopos.get(k)); atual = k; }
          const r = await trecho(tx);
          await cliente.query("set constraints all immediate");
          await cliente.query("set constraints all deferred");
          return r;
        };
        const resultado = await fn(emEscopo);
        await cliente.query("commit");
        return resultado;
      } catch (e) {
        try { await cliente.query("rollback"); } catch { descartar(); }
        throw e?.sessaoRecusada ? e : traduzir(e);
      }
    });
  }

  async function transacaoEntreEscopos(fn, opcoes) {
    const escopos = (opcoes?.escopos ?? []).map((e) => exigirEscopo({ escopo: e }));
    if (escopos.length < 2) falhar(CODIGO.REPOSITORIO_INVALIDO, "A transação entre escopos declara ao menos dois escopos.");
    // 27/11 (#240): token recusado ⇒ a conexão já foi devolvida; renova e refaz UMA vez. Com autorização VINCULADA não renova
    // (o vínculo é da operação autorizada; uma sessão nova exigiria nova autorização): recusa ⇒ permissão insuficiente.
    const comVinculo = escopos.some((e) => vinculoDe(e));
    let renovado = false;
    for (let tentativa = 1; ; tentativa += 1) {
      try {
        return await umaTentativaEntreEscopos(fn, escopos, { renovar: renovado });
      } catch (e) {
        if (e?.sessaoRecusada) {
          if (renovado || comVinculo) falhar(CODIGO.PERMISSAO_INSUFICIENTE, "Sessão de banco recusada para este usuário nesta unidade.");
          renovado = true;
          continue;
        }
        if (!(e?.repetivel || DISPUTA.has(e?.code)) || tentativa >= tentativas) throw e;
        await esperar(5 * tentativa);
      }
    }
  }

  async function leitura(fn, opcoes) {
    const escopo = exigirEscopo(opcoes);
    // 25/11: emitido antes de pegar a conexão (ver umaTentativa); 27/11: renovação também fora da conexão (comToken).
    return comToken(escopo, (token) => comCliente(async (cliente) => {
      await cliente.query("begin transaction isolation level repeatable read read only");
      try {
        await declararSessao(cliente, escopo, null, token);
        return await fn(criarTx(cliente, { somenteLeitura: true }));
      } catch (e) {
        throw e?.sessaoRecusada ? e : traduzir(e);
      } finally {
        await cliente.query("rollback");
      }
    }));
  }

  return Object.freeze({ transacao, transacaoEntreEscopos, leitura });
}
